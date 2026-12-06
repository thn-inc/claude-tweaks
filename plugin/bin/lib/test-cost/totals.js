'use strict';

// Test-cost totals for one closed pipeline run (#6631): five numbers summed from the cost log
// #6627 writes, set on timing.json's `totals`.
//
// Consumed cost-log fields: v (readLines drops v !== 1), at, tool, event, worktree, check,
// cpuUserMs, cpuSystemMs, processStarts, build.
//
// Counted lines: `event: 'run'` with tool `test-run` or `whole-suite`, and tool `verify` whose
// `check` is one of the declaration's `checks.tests` suites; `worktree` is the run's (canonical
// path both sides); `at` falls in the run window, inclusive at both ends. Verify lines for
// types/lint are never counted. Suites come from the run's worktree declaration, else the main
// checkout's, else ['tests'].
//
// Overlap: attribution is worktree plus time, so two runs overlapping in one checkout each count
// the other's lines. That cannot happen under `worktree-always`.
//
// Nothing here throws: no log, no repository, a null window or any failure gives zeroTotals().

const path = require('node:path');
const { readLines: defaultReadLines, dayOf } = require('./log');
const { lstatType, canonicalRealpath, resolveTarget } = require('../path-guard');
const { mainCheckoutRoot } = require('../hooks/worktree-detect');
const { readDeclaration, resolveScopePath, DECLARATION_PATH } = require('../verify/declaration');
const { priorWorktree } = require('../run-state-worktree');

const TOTAL_KEYS = ['testRuns', 'testCoreSeconds', 'testProcessStarts', 'unroutedTestCalls', 'testBuilds'];
const DAY_MS = 86400000;
const UNBOUNDED_LOOKBACK_DAYS = 30;
const DEFAULT_SUITES = ['tests'];

function zeroTotals() {
  return { testRuns: 0, testCoreSeconds: 0, testProcessStarts: null, unroutedTestCalls: 0, testBuilds: [] };
}

function commonDirFor(p) {
  const root = mainCheckoutRoot(p);
  if (!root) return null;
  const gitDir = path.join(root, '.git');
  return lstatType(gitDir).type === 'directory' ? gitDir : null;
}

function testSuitesFor(roots) {
  for (const root of roots || []) {
    if (!root) continue;
    let read;
    try {
      read = readDeclaration(resolveScopePath(DECLARATION_PATH, root, root));
    } catch (_) {
      continue;
    }
    if (read && read.ok && read.decl && Array.isArray(read.decl.suites)) return read.decl.suites;
  }
  return DEFAULT_SUITES.slice();
}

function canon(p) {
  const real = canonicalRealpath(p);
  if (real) return real;
  // A worktree already removed (teardown precedes the close's totals): resolve its deepest existing
  // ancestor and re-append the rest, so a symlinked or differently cased recorded path still matches.
  const abs = path.resolve(p);
  const target = resolveTarget(abs);
  return target.state === 'resolved' ? target.path : abs;
}

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function deriveTestTotals({ lines, worktree, window, suites }) {
  const out = zeroTotals();
  if (!window || !Array.isArray(lines) || typeof worktree !== 'string' || !worktree) return out;
  const want = canon(worktree);
  const suiteSet = new Set(suites || []);
  const canonCache = new Map();
  const same = (w) => {
    if (typeof w !== 'string' || !w) return false;
    if (!canonCache.has(w)) canonCache.set(w, canon(w) === want);
    return canonCache.get(w);
  };
  let coreMs = 0;
  let starts = null;
  const builds = [];
  for (const l of lines) {
    if (!l || typeof l !== 'object' || !same(l.worktree)) continue;
    const t = Date.parse(l.at);
    if (!(t >= window.start && t <= window.end)) continue;
    if (l.event === 'unrouted') {
      out.unroutedTestCalls += 1;
      continue;
    }
    if (l.event !== 'run') continue;
    const counted = l.tool === 'test-run' || l.tool === 'whole-suite'
      || (l.tool === 'verify' && typeof l.check === 'string' && suiteSet.has(l.check));
    if (!counted) continue;
    out.testRuns += 1;
    if (isNum(l.cpuUserMs)) coreMs += l.cpuUserMs;
    if (isNum(l.cpuSystemMs)) coreMs += l.cpuSystemMs;
    if (isNum(l.processStarts)) starts = (starts || 0) + l.processStarts;
    if (typeof l.build === 'string' && !builds.includes(l.build)) builds.push(l.build);
  }
  out.testCoreSeconds = Math.round(coreMs / 100) / 10;
  out.testProcessStarts = starts;
  out.testBuilds = builds;
  return out;
}

function addTestTotals(timing, { runDir, runState, events, readLines } = {}) {
  let totals = zeroTotals();
  try {
    const worktree = priorWorktree(runState);
    const commonDir = commonDirFor(runDir);
    // Lazy: run-timing requires run-integrity, and at-close.js requires this module.
    const win = require('../timing/run-timing').runWindow(runDir, events || [], runState);
    if (worktree && commonDir && win) {
      const end = win.end === Infinity ? Date.now() : win.end;
      const start = win.start === -Infinity ? end - UNBOUNDED_LOOKBACK_DAYS * DAY_MS : win.start;
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end) {
        const read = readLines || defaultReadLines;
        const lines = read(commonDir, {
          from: dayOf(new Date(start).toISOString()),
          to: dayOf(new Date(end).toISOString()),
        });
        const suites = testSuitesFor([worktree, mainCheckoutRoot(runDir)]);
        totals = deriveTestTotals({ lines, worktree, window: { start, end }, suites });
      }
    }
  } catch (_) {
    totals = zeroTotals();
  }
  try {
    if (!timing.totals || typeof timing.totals !== 'object') timing.totals = {};
    for (const k of TOTAL_KEYS) timing.totals[k] = totals[k];
  } catch (_) {
    // best effort: a frozen timing object keeps its shape
  }
}

module.exports = { TOTAL_KEYS, zeroTotals, commonDirFor, testSuitesFor, deriveTestTotals, addTestTotals };
