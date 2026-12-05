#!/usr/bin/env node
// tools/local-run-counts.js
//
// #6656: counts, per pipeline run, how many verify events ran a suite on this machine instead of taking
// CI's verdict — the before/after measurement for the CI-verdict gates. Reads
// <root>/.claude-tweaks/pipelines/**/events.jsonl with fs only (no git, no gh); malformed lines are
// skipped and counted, never fatal.
//
//   node tools/local-run-counts.js --root <repo> [--root <repo> ...] --since <ISO date>
//
// Definitions (verify event fields: suitesRun, ci[{suite,used,fallback}], impact, ts):
//   - local static run: `types` or `lint` in suitesRun with no ci[] entry {used:true} for it.
//   - local whole-suite run: the event ran at least one non-static suite locally (in suitesRun, no
//     ci[] entry with used:true) with its full command — i.e. not an impact subset
//     (impact.suite === that suite, impact.fallback null, impact.superseded false, selected set).
//   - suites in the root's verify-scope.json subsetLaneSuites (their own small local lane) are never
//     whole-suite runs.
//   - pipeline run: one run dir; archive/ runs included; spec-* children count under their parent.
//     `runs` counts runs with at least one in-window verify event.
'use strict';
const fs = require('fs');
const path = require('path');

const STATIC = new Set(['types', 'lint']);

function ciUsed(ev, suite) {
  return Array.isArray(ev.ci) && ev.ci.some((c) => c && c.suite === suite && c.used === true);
}

function ciEntry(ev, suite) {
  return Array.isArray(ev.ci) ? ev.ci.find((c) => c && c.suite === suite) || null : null;
}

function isSubsetRun(ev, suite) {
  const i = ev.impact;
  return Boolean(i && i.suite === suite && !i.fallback && !i.superseded && i.selected != null);
}

// A fallback reason carries free text for gh-error (the gh message, request ids); fold it to a
// stable key so counts group: gh-error:rate-limit, gh-error:timeout, gh-error, or the bare reason.
function normalizeFallback(reason) {
  const s = String(reason);
  if (/^gh-error/.test(s)) {
    if (/rate limit/i.test(s)) return 'gh-error:rate-limit';
    if (/ETIMEDOUT|timed out/i.test(s)) return 'gh-error:timeout';
    return 'gh-error';
  }
  return s;
}

// Why a locally-run whole suite ran here: the ci[] fallback reason, or "no-ci-recorded" when the
// event carries no ci[] entry for the suite (no declaration was consulted).
function causeOf(ev, suite) {
  const e = ciEntry(ev, suite);
  if (!e) return 'no-ci-recorded';
  return e.fallback ? normalizeFallback(e.fallback) : 'no-fallback-recorded';
}

function classify(ev, laneSuites = []) {
  const suites = Array.isArray(ev.suitesRun) ? ev.suitesRun : [];
  const localStatic = suites.filter((s) => STATIC.has(s) && !ciUsed(ev, s)).length;
  const wholeSuites = suites.filter((s) => !STATIC.has(s) && !laneSuites.includes(s) && !ciUsed(ev, s) && !isSubsetRun(ev, s));
  return { localStatic, wholeSuites };
}

function inc(map, key, n = 1) { map[key] = (map[key] || 0) + n; }

function round2(n) { return Math.round(n * 100) / 100; }

function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// events: verify events, each optionally carrying `_run` (the run it belongs to).
function countLocalRuns(events, { since, laneSuites = [] } = {}) {
  const sinceMs = since ? Date.parse(since) : null;
  const byRun = new Map();
  const out = {
    runs: 0, verifyEvents: 0, localWholeSuite: 0, localStatic: 0,
    perRun: { localWholeSuite: 0, localStatic: 0 },
    perRunMedian: { localWholeSuite: 0, localStatic: 0 },
    byFallback: {}, wholeSuiteByCause: {}, staticByFallback: {}, byRun: [],
  };
  for (const ev of events) {
    if (!ev || ev.type !== 'verify') continue;
    if (sinceMs != null) {
      const t = Date.parse(ev.ts);
      if (!(t >= sinceMs)) continue;
    }
    out.verifyEvents += 1;
    const { localStatic, wholeSuites } = classify(ev, laneSuites);
    const run = ev._run || 'all';
    if (!byRun.has(run)) byRun.set(run, { run, localWholeSuite: 0, localStatic: 0 });
    const r = byRun.get(run);
    r.localStatic += localStatic;
    out.localStatic += localStatic;
    // Static runs grouped by the first unanswered ci[] fallback on the same event ("none" when CI
    // answered every declared suite): a persisting fallback keeps static checks local even once
    // types/lint are declared, so the projection must not zero those.
    if (localStatic) {
      const un = (Array.isArray(ev.ci) ? ev.ci : []).find((c) => c && c.used !== true && c.fallback);
      inc(out.staticByFallback, un ? normalizeFallback(un.fallback) : 'none', localStatic);
    }
    if (wholeSuites.length) {
      r.localWholeSuite += 1;
      out.localWholeSuite += 1;
      inc(out.wholeSuiteByCause, causeOf(ev, wholeSuites[0]));
    }
    for (const c of Array.isArray(ev.ci) ? ev.ci : []) {
      if (c && c.used !== true && c.fallback) inc(out.byFallback, normalizeFallback(c.fallback));
    }
  }
  out.byRun = [...byRun.values()].sort((a, b) => (a.run < b.run ? -1 : 1));
  out.runs = out.byRun.length;
  if (out.runs) {
    out.perRun = {
      localWholeSuite: round2(out.localWholeSuite / out.runs),
      localStatic: round2(out.localStatic / out.runs),
    };
    out.perRunMedian = {
      localWholeSuite: median(out.byRun.map((r) => r.localWholeSuite)),
      localStatic: median(out.byRun.map((r) => r.localStatic)),
    };
  }
  return out;
}

// Reads one events.jsonl; returns {events, malformed}.
function readEvents(file, runId, deps = fs) {
  const events = [];
  let malformed = 0;
  let text;
  try { text = deps.readFileSync(file, 'utf8'); } catch { return { events, malformed }; }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line);
      if (ev && typeof ev === 'object') { ev._run = runId; events.push(ev); } else malformed += 1;
    } catch { malformed += 1; }
  }
  return { events, malformed };
}

function dirs(dir, deps) {
  try {
    return deps.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch { return []; }
}

// Run dirs under pipelines/ and pipelines/archive/; a run's events are its own events.jsonl plus
// each spec-* child's. Deeper events.jsonl files (scratch, fixtures) are never read.
function collectEvents(root, deps = fs) {
  const base = path.join(root, '.claude-tweaks', 'pipelines');
  const events = [];
  let malformed = 0;
  const visit = (dir, runId) => {
    const own = readEvents(path.join(dir, 'events.jsonl'), runId, deps);
    events.push(...own.events); malformed += own.malformed;
    for (const child of dirs(dir, deps).filter((n) => n.startsWith('spec-'))) {
      const c = readEvents(path.join(dir, child, 'events.jsonl'), runId, deps);
      events.push(...c.events); malformed += c.malformed;
    }
  };
  for (const name of dirs(base, deps)) {
    if (name === 'archive') {
      for (const a of dirs(path.join(base, name), deps)) visit(path.join(base, name, a), `archive/${a}`);
    } else visit(path.join(base, name), name);
  }
  return { events, malformed };
}

// The suites the root's declaration runs as their own small local lane (subsetLaneSuites) — a
// fixed short command, never the whole suite, so they are not counted as whole-suite runs.
function readLaneSuites(root, deps = fs) {
  try {
    const d = JSON.parse(deps.readFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), 'utf8'));
    return Array.isArray(d.subsetLaneSuites) ? d.subsetLaneSuites.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}

function run({ argv, deps = {} }) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  const fsDeps = deps.fs || fs;
  const roots = [];
  let since = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') roots.push(argv[++i]);
    else if (argv[i] === '--since') since = argv[++i];
    else { err(`local-run-counts: unknown argument ${argv[i]}`); return 2; }
  }
  if (!roots.length || !roots.every(Boolean) || !since || Number.isNaN(Date.parse(since))) {
    err('usage: local-run-counts.js --root <repo> [--root <repo> ...] --since <ISO date>');
    return 2;
  }
  const result = roots.map((root) => {
    const { events, malformed } = collectEvents(root, fsDeps);
    const laneSuites = readLaneSuites(root, fsDeps);
    return { root, laneSuites, ...countLocalRuns(events, { since, laneSuites }), malformedLines: malformed };
  });
  log(JSON.stringify({ since, roots: result }, null, 2));
  return 0;
}

if (require.main === module) {
  process.exitCode = run({ argv: process.argv.slice(2) });
}

module.exports = { countLocalRuns, collectEvents, run, classify };
