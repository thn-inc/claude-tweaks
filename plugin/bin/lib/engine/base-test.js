'use strict';
// The helpers behind the Test step's base comparison (#6572): which command measures the base, which lines name a failure,
// and the per-engine-folder cache of base verdicts. It starts no process of its own (only worker.js runs commands; the base run
// goes through runTest), but compareWithBase does move the working copy through git and writes base-test.out and the cache.
const path = require('node:path');
const files = require('./files');
const workspace = require('./workspace');
const { runTest } = require('./test-step');
const { ensureCopy } = require('./step-start');
const { at } = require('./item-state');
const { FAILURE_SEP } = require('./base-verdict');

const MAX_PER_REPO = 20;
const CACHE = 'base-tests.json';
const OUT = 'base-test.out';
const FAILING = /^(not ok |✖ )/;
const SUMMARY_HEADER = /^✖\s+failing tests:$/;
const LINE_MAX = 160;
// A line under a failing one that is itself a test's line (a nested test, the runner's summary), never its message
const TEST_LINE = /^(?:not ok |ok |✖ |✔ |▶ |﹣ |ℹ |# )/;
// The spec reporter's lead before an error's message: `Error: `, `AssertionError [ERR_ASSERTION]: `
const ERROR_LEAD = /^[A-Za-z]*Error(?: \[[^\]]*\])?: /;

// The command run on the base: the card's tests.baseline, else its tests.affected.
const baselineCommand = (card) => {
  const tests = (card && card.tests) || {};
  return typeof tests.baseline === 'string' && tests.baseline ? tests.baseline : tests.affected;
};

// The first `max` failure lines of a test run's output, each trimmed and collapsed to one short line.
// `scrub` runs before the cut: a cut through a long path leaves a partial root the scrubber cannot keep.
function failingLines(output, max = 3, scrub = (text) => text) {
  const out = [];
  for (const raw of String(output).split('\n')) {
    const line = raw.trim();
    // the spec reporter's summary header `✖ failing tests:` is not a failing test
    if (FAILING.test(line) && !SUMMARY_HEADER.test(line)) out.push(files.collapse(scrub(line), LINE_MAX));
    if (out.length >= max) break;
  }
  return out;
}

const indentOf = (raw) => raw.length - raw.trimStart().length;
// A YAML scalar as TAP's diagnostic block writes it: single-quoted ('' for a quote), double-quoted, or plain.
function unquote(v) {
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  if (/^".*"$/.test(v)) { try { return String(JSON.parse(v)); } catch { return v.slice(1, -1); } }
  return v;
}

// The first message line of the failure whose line is rows[i], or null: TAP's diagnostic block under it (its `error:` value, or
// the first line of an `error: |-` block), or the spec reporter's first indented line under it, without its `Error: ` lead.
function messageAfter(rows, i) {
  const depth = indentOf(rows[i]);
  let block = -1; // the indent of the diagnostic block's keys, once its `---` is read
  for (let j = i + 1; j < rows.length; j++) {
    const line = rows[j].trim();
    if (line === '') continue;
    const at = indentOf(rows[j]);
    if (at <= depth) return null;
    if (block < 0) {
      if (line === '---') { block = at; continue; }
      return TEST_LINE.test(line) ? null : line.replace(ERROR_LEAD, '') || null;
    }
    if (at !== block) continue;
    if (line === '...') return null;
    const m = /^error:\s*(.*)$/.exec(line);
    if (!m) continue;
    if (!/^[|>][-+]?\d*$/.test(m[1])) return unquote(m[1]) || null;
    const next = rows.slice(j + 1).find((r) => r.trim() !== '');
    return next !== undefined && indentOf(next) > at ? next.trim() : null;
  }
  return null;
}

// The failing state's lines (#7001): failingLines' lines, each followed by FAILURE_SEP and its failure's first message line, so the
// issue can say what failed. The message goes through the same scrub, and the whole line stays within failingLines' cut; a failure
// with no readable message, or no room left beside its name, keeps the bare line. The test id is everything before FAILURE_SEP
// (base-verdict's testIdOf), so the verdict key never changes with the message; failingLines and the verdict cache are unchanged.
function failingLinesWithText(output, max = Infinity, scrub = (text) => text) {
  const rows = String(output).split('\n');
  const out = [];
  for (let i = 0; i < rows.length && out.length < max; i++) {
    const line = rows[i].trim();
    if (!FAILING.test(line) || SUMMARY_HEADER.test(line)) continue;
    const name = files.collapse(scrub(line), LINE_MAX);
    const message = messageAfter(rows, i);
    const text = message === null ? '' : files.collapse(scrub(message), LINE_MAX);
    const room = LINE_MAX - name.length - FAILURE_SEP.length;
    if (text === '' || room < 4) out.push(name);
    else out.push(name + FAILURE_SEP + (text.length > room ? text.slice(0, room - 3) + '...' : text));
  }
  return out;
}

const cacheFile = (dir) => path.join(dir, CACHE);
const outFile = (itemDir) => path.join(itemDir, OUT);

function readCache(dir) {
  try {
    const parsed = JSON.parse(files.readText(cacheFile(dir)));
    if (parsed && parsed.v === 1 && Array.isArray(parsed.entries)) return parsed;
  } catch { /* missing or unparseable: start again */ }
  return { v: 1, entries: [] };
}

const same = (e, key) => e.repo === key.repo && e.base === key.base && e.command === key.command && e.version === key.version;

// The recorded verdict for the whole key {repo, base, command, version}, or null.
function lookup(dir, key) {
  const hit = readCache(dir).entries.find((e) => e && same(e, key));
  if (!hit || (hit.outcome !== 'passed' && hit.outcome !== 'failed')) return null;
  if (!Array.isArray(hit.lines) || !hit.lines.every((l) => typeof l === 'string')) return null;
  return { outcome: hit.outcome, lines: hit.lines };
}

// Record a verdict; the same key is replaced, and only the last MAX_PER_REPO entries of key.repo are kept.
function record(dir, key, { outcome, lines }, nowMs) {
  const entries = readCache(dir).entries.filter((e) => e && !same(e, key));
  entries.push({ repo: key.repo, base: key.base, command: key.command, version: key.version, outcome, lines, at: files.isoOf(nowMs) });
  const ofRepo = entries.filter((e) => e.repo === key.repo);
  const drop = new Set(ofRepo.slice(0, Math.max(0, ofRepo.length - MAX_PER_REPO)));
  files.writeJsonAtomic(cacheFile(dir), { v: 1, entries: entries.filter((e) => !drop.has(e)) });
}

// Run `command` on the item's base in the item's own working copy, folder and sandbox, and answer what it says (#6572).
// -> { verdict: 'red'|'green'|'setup'|'interrupted', lines, all, cached, detail, reason, ran, endedAt } (a setup verdict adds `treeMoved` and
// `faultStep`, the step that faulted). `lines` is the first 3 failing lines, `all` every one with its failure's first message line
// (failingLinesWithText: the failing state's lines; a cached verdict's `all` is its bare `lines`), `endedAt` the
// clock in ms right after the run, null when none ran. A verdict already recorded for the
// whole key starts nothing. A setup fault or an interrupted run is never recorded. Whatever happens, the working copy ends on
// the item's branch, commit and `tree` again (ensureCopy, restoreTree), a throw included.
async function compareWithBase(s, cp, { tree, command, version, testCtx, runTestCommand, runInstallCommand, openPackages }) {
  // a known limit: the key leaves out the item folder and the copy's ignored files, so every item of the repository on this base
  // shares the verdict; the wait's text names base-tests.json so the maintainer can see where it is kept
  const key = { repo: s.slug, base: cp.base, command, version };
  const hit = lookup(s.dir, key);
  if (hit) return { verdict: hit.outcome === 'failed' ? 'red' : 'green', lines: hit.lines, all: hit.lines, cached: true, detail: null, reason: null, ran: false, endedAt: null };
  const putBack = () => {
    ensureCopy(s, cp, { routine: true });
    workspace.restoreTree({ ...at(s), tree });
  };
  let r;
  try {
    workspace.detachAt({ ...at(s), commit: cp.base });
    r = await runTest({ ctx: testCtx, tree: workspace.headTree(at(s)), command, signal: s.signal, runTestCommand, runInstallCommand, openPackages });
  } catch (err) {
    // the error that stopped the base run is the one that matters: a failed restore is said, never allowed to replace it
    try { putBack(); } catch (again) { s.say(`the working copy could not be put back after the base run failed: ${s.sayScrub(files.faultText(again))}`); }
    throw err;
  }
  putBack();
  const endedAt = s.now();
  if (r.setupFault) return { verdict: 'setup', lines: [], all: [], cached: false, detail: r.detail || 'the test command could not be run on the base', reason: null, ran: true, treeMoved: r.treeMoved === true, faultStep: r.faultStep || 'test', installTail: r.installTail || [], endedAt };
  if (r.outcome === 'interrupted') return { verdict: 'interrupted', lines: [], all: [], cached: false, detail: null, reason: r.reason, ran: true, endedAt };
  // scrubbed before the cut, so the terminal shows these lines' paths named; the paths beside them stay real
  const all = failingLinesWithText(r.output, Infinity, s.scrub);
  const lines = failingLines(r.output, 3, s.scrub);
  files.writeAtomic(outFile(s.itemDir), r.output);
  record(s.dir, key, { outcome: r.outcome, lines }, endedAt);
  return { verdict: r.outcome === 'failed' ? 'red' : 'green', lines, all, cached: false, detail: null, reason: null, ran: true, endedAt };
}

module.exports = { compareWithBase, baselineCommand, failingLines, failingLinesWithText, cacheFile, lookup, record, outFile, MAX_PER_REPO };
