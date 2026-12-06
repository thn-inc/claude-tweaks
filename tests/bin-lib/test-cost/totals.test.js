'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const lib = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { LOG_DIR, appendRunLine } = require(path.join(lib, 'test-cost', 'log.js'));
const { TOTAL_KEYS, zeroTotals, commonDirFor, testSuitesFor, deriveTestTotals, addTestTotals } = require(path.join(lib, 'test-cost', 'totals.js'));

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const ZERO = { testRuns: 0, testCoreSeconds: 0, testProcessStarts: null, unroutedTestCalls: 0, testBuilds: [] };
const iso = (s) => Date.parse(s);
const T0 = '2026-12-05T10:00:00.000Z';
const T1 = '2026-12-05T10:30:00.000Z';

// A repository with a .git directory, a worktree directory beside it and a run dir inside it.
function fixture() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-totals-')));
  made.push(base);
  const repo = path.join(base, 'repo');
  const wt = path.join(base, 'wt');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(wt, { recursive: true });
  const runDir = path.join(repo, '.claude-tweaks', 'pipelines', '2026-12-05T100000-record-1');
  fs.mkdirSync(runDir, { recursive: true });
  return { base, repo, wt, runDir, commonDir: path.join(repo, '.git') };
}

function put(commonDir, at, worktree, entry) {
  const r = appendRunLine(commonDir, entry, { now: () => iso(at), worktree });
  assert.deepEqual(r, { written: true });
}

const cost = (over) => ({ tool: 'test-run', event: 'run', check: null, command: 'node --test', wallMs: 10, cpuUserMs: 1000, cpuSystemMs: 500, processStarts: null, exitCode: 0, ...over });
const WINDOW = { start: iso(T0), end: iso(T1) };

function derive(f, over) {
  const lines = require(path.join(lib, 'test-cost', 'log.js')).readLines(f.commonDir, { from: '2026-12-04', to: '2026-12-06' });
  return deriveTestTotals({ lines, worktree: f.wt, window: WINDOW, suites: ['tests'], ...over });
}

test('constants and zero value', () => {
  assert.deepEqual(TOTAL_KEYS, ['testRuns', 'testCoreSeconds', 'testProcessStarts', 'unroutedTestCalls', 'testBuilds']);
  assert.deepEqual(zeroTotals(), ZERO);
});

test('AC1.1: three test-run, one whole-suite and one tests-check verify line give testRuns 5 and the summed cpu in seconds', () => {
  const f = fixture();
  put(f.commonDir, '2026-12-05T10:01:00.000Z', f.wt, cost({ cpuUserMs: 1000, cpuSystemMs: 500 }));
  put(f.commonDir, '2026-12-05T10:02:00.000Z', f.wt, cost({ cpuUserMs: 2000, cpuSystemMs: 100 }));
  put(f.commonDir, '2026-12-05T10:03:00.000Z', f.wt, cost({ cpuUserMs: 300, cpuSystemMs: 50 }));
  put(f.commonDir, '2026-12-05T10:04:00.000Z', f.wt, cost({ tool: 'whole-suite', cpuUserMs: 4000, cpuSystemMs: 250 }));
  put(f.commonDir, '2026-12-05T10:05:00.000Z', f.wt, cost({ tool: 'verify', check: 'tests', cpuUserMs: 900, cpuSystemMs: 40 }));
  const t = derive(f);
  assert.equal(t.testRuns, 5);
  // (1500 + 2100 + 350 + 4250 + 940) ms = 9140 ms
  assert.equal(t.testCoreSeconds, 9.1);
});

test('AC2.1: other worktrees, a line before start and after close are out; exact start and close and a symlinked alias are in', () => {
  const f = fixture();
  const alias = path.join(f.base, 'alias');
  fs.symlinkSync(f.wt, alias);
  const other = path.join(f.base, 'other');
  fs.mkdirSync(other);
  put(f.commonDir, '2026-12-05T10:15:00.000Z', other, cost());
  put(f.commonDir, '2026-12-05T09:59:59.999Z', f.wt, cost());
  put(f.commonDir, '2026-12-05T10:30:00.001Z', f.wt, cost());
  put(f.commonDir, T0, f.wt, cost());
  put(f.commonDir, T1, f.wt, cost());
  put(f.commonDir, '2026-12-05T10:10:00.000Z', alias, cost());
  assert.equal(derive(f).testRuns, 3);
});

test('AC3.1: testProcessStarts sums the numeric lines and is null when every counted line carries null', () => {
  const f = fixture();
  put(f.commonDir, '2026-12-05T10:01:00.000Z', f.wt, cost({ processStarts: 7 }));
  put(f.commonDir, '2026-12-05T10:02:00.000Z', f.wt, cost({ processStarts: null }));
  put(f.commonDir, '2026-12-05T10:03:00.000Z', f.wt, cost({ processStarts: 5 }));
  assert.equal(derive(f).testProcessStarts, 12);
  const g = fixture();
  put(g.commonDir, '2026-12-05T10:01:00.000Z', g.wt, cost({ processStarts: null }));
  assert.equal(derive(g).testProcessStarts, null);
});

test('a counted line with both cpu fields null contributes 0 seconds but still counts as a run', () => {
  const f = fixture();
  put(f.commonDir, '2026-12-05T10:01:00.000Z', f.wt, cost({ cpuUserMs: null, cpuSystemMs: null }));
  put(f.commonDir, '2026-12-05T10:02:00.000Z', f.wt, cost({ cpuUserMs: 2000, cpuSystemMs: 0 }));
  const t = derive(f);
  assert.equal(t.testRuns, 2);
  assert.equal(t.testCoreSeconds, 2);
});

test('a counted line with one numeric cpu field and one null contributes the numeric part', () => {
  const f = fixture();
  put(f.commonDir, '2026-12-05T10:01:00.000Z', f.wt, cost({ cpuUserMs: 800, cpuSystemMs: null }));
  const t = derive(f);
  assert.equal(t.testRuns, 1);
  assert.equal(t.testCoreSeconds, 0.8);
});

test('AC4.1: unroutedTestCalls counts the window\'s unrouted lines for the worktree; testBuilds lists each distinct build once', () => {
  const f = fixture();
  const other = path.join(f.base, 'other');
  fs.mkdirSync(other);
  const unrouted = (over) => ({ tool: 'hook', event: 'unrouted', reason: 'no-declaration', spelling: 'npx jest', ...over });
  put(f.commonDir, '2026-12-05T10:01:00.000Z', f.wt, unrouted());
  put(f.commonDir, '2026-12-05T10:02:00.000Z', f.wt, unrouted({ tool: 'other-tool' }));
  put(f.commonDir, '2026-12-05T10:03:00.000Z', other, unrouted());
  put(f.commonDir, '2026-12-05T09:00:00.000Z', f.wt, unrouted());
  put(f.commonDir, '2026-12-05T10:04:00.000Z', f.wt, cost({ build: 'b1' }));
  put(f.commonDir, '2026-12-05T10:05:00.000Z', f.wt, cost({ build: 'b2' }));
  put(f.commonDir, '2026-12-05T10:06:00.000Z', f.wt, cost({ build: 'b1' }));
  put(f.commonDir, '2026-12-05T10:07:00.000Z', f.wt, cost());
  const t = derive(f);
  assert.equal(t.unroutedTestCalls, 2);
  assert.equal(t.testRuns, 4);
  assert.deepEqual(t.testBuilds, ['b1', 'b2']);
});

test('a verify line for types or lint is not counted; a map-form checks.tests suite name is', () => {
  const f = fixture();
  put(f.commonDir, '2026-12-05T10:01:00.000Z', f.wt, cost({ tool: 'verify', check: 'types' }));
  put(f.commonDir, '2026-12-05T10:02:00.000Z', f.wt, cost({ tool: 'verify', check: 'lint' }));
  put(f.commonDir, '2026-12-05T10:03:00.000Z', f.wt, cost({ tool: 'verify', check: 'unit' }));
  assert.equal(derive(f, { suites: ['unit', 'e2e'] }).testRuns, 1);
  assert.equal(derive(f, { suites: ['tests'] }).testRuns, 0);
});

test('suites come from the run\'s worktree declaration, and from the main checkout\'s when the worktree is gone', () => {
  const f = fixture();
  const write = (root, tests) => {
    fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({ checks: { tests }, rules: [] }));
  };
  write(f.repo, { mainsuite: 'echo m' });
  write(f.wt, { wtsuite: 'echo w' });
  assert.deepEqual(testSuitesFor([f.wt, f.repo]), ['wtsuite']);
  fs.rmSync(path.join(f.wt, '.claude-tweaks'), { recursive: true });
  assert.deepEqual(testSuitesFor([f.wt, f.repo]), ['mainsuite']);
  assert.deepEqual(testSuitesFor([path.join(f.base, 'gone'), f.repo]), ['mainsuite']);
  assert.deepEqual(testSuitesFor([null, path.join(f.base, 'none')]), ['tests']);
  write(f.wt, 'echo string-form');
  assert.deepEqual(testSuitesFor([f.wt]), ['tests']);
});

test('commonDirFor is the main checkout\'s .git directory, null outside a repository', () => {
  const f = fixture();
  assert.equal(commonDirFor(f.runDir), path.join(f.repo, '.git'));
  const bare = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-totals-norepo-')));
  made.push(bare);
  assert.equal(commonDirFor(bare), null);
});

test('a window spanning two UTC days reads both day files', () => {
  const f = fixture();
  put(f.commonDir, '2026-12-05T23:50:00.000Z', f.wt, cost());
  put(f.commonDir, '2026-12-06T00:10:00.000Z', f.wt, cost());
  const timing = { totals: {} };
  const runState = { worktree: f.wt, createdAt: '2026-12-05T23:40:00.000Z', updatedAt: '2026-12-06T00:20:00.000Z' };
  addTestTotals(timing, { runDir: f.runDir, runState, events: [] });
  assert.equal(timing.totals.testRuns, 2);
});

test('a malformed line is skipped and the rest counted', () => {
  const f = fixture();
  put(f.commonDir, '2026-12-05T10:01:00.000Z', f.wt, cost());
  fs.appendFileSync(path.join(f.commonDir, LOG_DIR, '2026-12-05.jsonl'), '{"v":1,"at":"2026-12-05T10:02:00.0\n');
  put(f.commonDir, '2026-12-05T10:03:00.000Z', f.wt, cost());
  assert.equal(derive(f).testRuns, 2);
});

test('AC5.1: no cost log, a run dir outside a repository, a null window and a throwing reader each give zeros and do not throw', () => {
  const f = fixture();
  const runState = { worktree: f.wt, createdAt: T0, updatedAt: T1 };
  const check = (opts) => {
    const timing = { totals: { minutes: 3 } };
    assert.doesNotThrow(() => addTestTotals(timing, opts));
    assert.deepEqual(timing.totals, { minutes: 3, ...ZERO });
    assert.deepEqual(Object.keys(timing.totals), ['minutes', ...TOTAL_KEYS]);
  };
  check({ runDir: f.runDir, runState, events: [] });
  const bare = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-totals-norepo-')));
  made.push(bare);
  const bareRun = path.join(bare, 'x', '2026-12-05T100000-r');
  fs.mkdirSync(bareRun, { recursive: true });
  check({ runDir: bareRun, runState, events: [] });
  check({ runDir: path.join(f.repo, '.claude-tweaks', 'pipelines', 'no-timestamp'), runState: {}, events: [] });
  put(f.commonDir, '2026-12-05T10:01:00.000Z', f.wt, cost());
  // A real worktree but nothing bounding the run: no run-id timestamp, no createdAt/updatedAt, no events.
  check({ runDir: path.join(f.repo, '.claude-tweaks', 'pipelines', 'no-timestamp'), runState: { worktree: f.wt }, events: [] });
  check({ runDir: f.runDir, runState, events: [], readLines: () => { throw new Error('boom'); } });
  assert.deepEqual(deriveTestTotals({ lines: [], worktree: f.wt, window: null, suites: ['tests'] }), ZERO);
});

test('addTestTotals resolves the window from runDir: events bounding a window that holds two counted lines give testRuns 2', () => {
  const f = fixture();
  put(f.commonDir, '2026-12-05T10:10:00.000Z', f.wt, cost());
  put(f.commonDir, '2026-12-05T10:20:00.000Z', f.wt, cost());
  put(f.commonDir, '2026-12-05T11:00:00.000Z', f.wt, cost());
  put(f.commonDir, '2026-12-05T09:00:00.000Z', f.wt, cost());
  const events = [{ type: 'phase', ts: '2026-12-05T10:11:00.000Z' },{ type: 'phase', ts: '2026-12-05T10:25:00.000Z' }];
  const timing = { totals: {} };
  addTestTotals(timing, { runDir: f.runDir, runState: { worktree: f.wt }, events });
  assert.equal(timing.totals.testRuns, 2);
});

test('a removed worktree whose recorded path goes through a symlink still counts its lines', () => {
  const f = fixture();
  const parent = path.join(f.base, 'real-parent');
  const wt = path.join(parent, 'wt');
  fs.mkdirSync(wt, { recursive: true });
  const alias = path.join(f.base, 'alias-parent');
  fs.symlinkSync(parent, alias);
  put(f.commonDir, '2026-12-05T10:10:00.000Z', wt, cost());
  fs.rmSync(wt, { recursive: true });
  const t = deriveTestTotals({
    lines: require(path.join(lib, 'test-cost', 'log.js')).readLines(f.commonDir, { from: '2026-12-04', to: '2026-12-06' }),
    worktree: path.join(alias, 'wt'),
    window: WINDOW,
    suites: ['tests'],
  });
  assert.equal(t.testRuns, 1);
});
