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

const MAX_PER_REPO = 20;
const CACHE = 'base-tests.json';
const OUT = 'base-test.out';
const FAILING = /^(not ok |✖ )/;
const SUMMARY_HEADER = /^✖\s+failing tests:$/;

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
    if (FAILING.test(line) && !SUMMARY_HEADER.test(line)) out.push(files.collapse(scrub(line), 160));
    if (out.length >= max) break;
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
// `faultStep`, the step that faulted). `lines` is the first 3 failing lines, `all` every one (a cached verdict's `all` is its `lines`), `endedAt` the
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
  const all = failingLines(r.output, Infinity, s.scrub);
  const lines = all.slice(0, 3);
  files.writeAtomic(outFile(s.itemDir), r.output);
  record(s.dir, key, { outcome: r.outcome, lines }, endedAt);
  return { verdict: r.outcome === 'failed' ? 'red' : 'green', lines, all, cached: false, detail: null, reason: null, ran: true, endedAt };
}

module.exports = { compareWithBase, baselineCommand, failingLines, cacheFile, lookup, record, outFile, MAX_PER_REPO };
