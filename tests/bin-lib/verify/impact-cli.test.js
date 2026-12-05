'use strict';
// verify.js --scope with an impact declaration (#4024), end to end: a temp git
// repo, a map written into its git common dir, and verify.js spawned as a
// child. The suite's full and subset commands are tiny committed scripts that
// write a marker inside .git/ (never the working tree, so the pass stamp stays
// clean) — scripts rather than `node -e` one-liners because substituteFile
// refuses a quote-bearing template once the list path needs quoting (the
// space-in-path test below).
const { test, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFile, execFileSync, spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'verify.js');
const { encodeImpactMap, DEFAULT_MAP_NAME } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'impact.js'));
const { substituteFile } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'file-template.js'));
const { derivePhases } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'timing', 'derive.js'));
const { slotEnv } = require('../../helpers/suite-slot-env');
const { readGitCalls } = require('../../helpers/git-call-recorder');
const { initRepo } = require('../../helpers/git-fixtures');

const TMP_DIRS = [];
after(() => { for (const d of TMP_DIRS) fs.rmSync(d, { recursive: true, force: true }); });

function tmpDir(prefix = 'verify-impact-cli-') {
  // realpath: macOS's os.tmpdir() is a symlink the child sees resolved.
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  TMP_DIRS.push(dir);
  return dir;
}

// With no `opts.env`, the child skips the machine-wide suite slot exactly as under
// tools/run-tests.js (#5119), so a direct `node --test` of this file never queues on the real lock.
function runCli(args, cwd, opts = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], {
      maxBuffer: 10 * 1024 * 1024, cwd, env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }, ...opts,
    },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
}

// The command verify.js records for the subset run, derived from the list path
// the report names — so the expectation tracks the platform's quoting.
function expectedSubsetCommand(listPath) {
  const sub = substituteFile('node scripts/subset.js {files}', listPath, { token: '{files}' });
  assert.ok(sub.ok, `substituteFile refused the list path: ${sub.reason}`);
  return sub.command;
}

const TAP = (n) => `console.log("TAP version 13\\nok 1 - x\\n1..${n}\\n# tests ${n}\\n# pass ${n}\\n# fail 0");`;
const SCRIPTS = {
  'scripts/full.js': `require("fs").writeFileSync(".git/impact-marker", "FULL");\n${TAP(2)}\n`,
  'scripts/subset.js': `const fs = require("fs");\nfs.writeFileSync(".git/impact-marker", fs.readFileSync(process.argv[2], "utf8"));\n${TAP(1)}\n`,
  'scripts/fetch.js': 'const fs = require("fs");\nfs.appendFileSync(".git/fetch-count", "x");\n'
    + `fs.copyFileSync(".git/ready-map.json", ".git/${DEFAULT_MAP_NAME}");\n`,
  'scripts/fail-fetch.js': 'require("fs").appendFileSync(".git/fetch-count", "x");\nprocess.exit(3);\n',
};

const RULES = [
  { match: 'src/**', impact: true, static: false },
  { match: 'tests/**', impact: true, static: false },
  { match: 'scripts/**', suites: '*', static: false },
  { match: '.claude-tweaks/**', suites: '*', static: false },
];

function declOf(impact = {}, overrides = {}) {
  return {
    checks: { tests: { tests: 'node scripts/full.js' } },
    impact: { suite: 'tests', command: 'node scripts/subset.js {files}', tests: ['tests/**/*.test.js'], ...impact },
    rules: RULES,
    ...overrides,
  };
}

// The base commit on `main` carries everything; the work happens on `feature`.
function impactRepo(decl = declOf(), extraFiles = {}) {
  const repo = tmpDir();
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  initRepo(repo, { name: 'verify test', email: 'verify-test@example.invalid', cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('symbolic-ref', 'HEAD', 'refs/heads/main');
  const files = {
    ...SCRIPTS,
    'src/x.js': 'x\n',
    'src/y.js': 'y\n',
    'tests/a.test.js': 'a\n',
    'tests/b.test.js': 'b\n',
    '.claude-tweaks/verify-scope.json': JSON.stringify(decl),
    ...extraFiles,
  };
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), content);
  }
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD').trim();
  git('checkout', '-q', '-b', 'feature');
  const gitDir = path.join(repo, '.git');
  return {
    repo, git, base, gitDir,
    marker: () => fs.readFileSync(path.join(gitDir, 'impact-marker'), 'utf8'),
    report: () => JSON.parse(fs.readFileSync(path.join(gitDir, 'claude-tweaks-verify', 'report.json'), 'utf8')),
    stamp: () => JSON.parse(fs.readFileSync(path.join(gitDir, 'claude-tweaks-verify-pass.json'), 'utf8')),
  };
}

function mapJson(commit, extra = {}) {
  return JSON.stringify(encodeImpactMap({
    commit, tracedAt: '2026-10-24T00:00:00Z', exitCode: 0, node: process.version,
    tests: { 'tests/a.test.js': { f: ['src/x.js'] }, 'tests/b.test.js': { f: ['src/y.js'] } },
    ...extra,
  }));
}

function writeMap(r, commit = r.base, name = DEFAULT_MAP_NAME) {
  fs.writeFileSync(path.join(r.gitDir, name), mapJson(commit));
}

function commitFile(r, rel, content) {
  fs.writeFileSync(path.join(r.repo, rel), content);
  r.git('add', rel);
  r.git('commit', '-q', '-m', `edit ${rel}`);
}

const ARGS = ['--scope', '.claude-tweaks/verify-scope.json', '--integration-branch', 'main'];

// A run dir for --run (#4321). Its parent is excluded in the temp repo so the
// dir never reads as a changed path under the `.claude-tweaks/**` fixture rule.
function runDirOf(r) {
  const runDir = path.join(r.repo, '.claude-tweaks', 'pipelines', '2026-11-02T000000-record-1');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(path.join(r.gitDir, 'info'), { recursive: true });
  fs.appendFileSync(path.join(r.gitDir, 'info', 'exclude'), '.claude-tweaks/pipelines/\n');
  return runDir;
}

function readEvents(runDir) {
  return fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
}

// The test-phase verify entry timing.json would hold for the run, derived from
// the real writer's events.jsonl behind a synthetic /test invocation.
function timingEntry(runDir) {
  const events = [{ type: 'skill_invoked', skill: 'claude-tweaks:test', ts: '2000-01-01T00:00:00.000Z' }, ...readEvents(runDir)];
  const out = derivePhases({ events, now: new Date(Date.now() + 60000) });
  return out.phases.find((p) => p.phase === 'test').verify[0];
}

test('selects the subset (AC1.1 report shape)', async () => {
  const r = impactRepo();
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n');
  const report = r.report();
  const imp = report.scope.impact;
  assert.strictEqual(imp.selected, 1);
  assert.strictEqual(imp.fallback, null);
  assert.deepStrictEqual(imp.files, ['tests/a.test.js']);
  assert.deepStrictEqual(imp.selectedFiles, ['tests/a.test.js']);
  assert.strictEqual(imp.listPath, path.join(r.gitDir, 'claude-tweaks-verify', 'impact-files.txt'));
  assert.strictEqual(imp.mapPath, path.join(r.gitDir, DEFAULT_MAP_NAME));
  assert.strictEqual(imp.mapCommit, r.base);
  assert.strictEqual(imp.mapAgeCommits, 1);
  assert.strictEqual(imp.mapDirty, false);
  assert.strictEqual(imp.fetch, null);
  assert.deepStrictEqual(imp.driftTests, []);
  assert.strictEqual(imp.driftSelected, 0);
  assert.strictEqual(typeof report.durationMs, 'number');
  assert.strictEqual(report.scope.mode, 'scoped');
  assert.strictEqual(report.checks.tests.command, expectedSubsetCommand(imp.listPath), 'the recorded command is the substituted subset command');
  assert.match(run.stdout, /^Impact: 1 of 2 test file\(s\) selected/m);
  assert.match(run.stdout, new RegExp(`^Scope: [^\\n]*\\nImpact: 1 of 2 test file\\(s\\) selected \\(map ${r.base.slice(0, 9)}, 1 commit\\(s\\) old\\)$`, 'm'), 'printed right after the Scope: line');
  const stamp = r.stamp();
  assert.strictEqual(stamp.scope, 'scoped');
  assert.strictEqual(stamp.fullSha, r.base, 'the merge-base anchors the stamp');
});

test('AC4.1: a run whose only suite runs a 1-file impact subset takes the quick lane and never waits behind a held full-lane slot (#5119, #5761)', async () => {
  const r = impactRepo();
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  // Held by this live test process for the whole run: a full-lane waiter would never get it.
  const slotDir = tmpDir('verify-impact-slots-');
  const fullLock = path.join(slotDir, 'slot-0.lock');
  fs.writeFileSync(fullLock, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), cwd: '/holder-cwd' }));
  const run = await runCli(ARGS, r.repo, { env: slotEnv(slotDir), timeout: 60000 });
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n', 'the subset command ran');
  const { waitedMs, ...slot } = r.report().slot;
  assert.deepStrictEqual(slot, { lane: 'quick', index: 0, slots: 1, source: 'default' });
  assert.ok(Number.isInteger(waitedMs));
  assert.doesNotMatch(run.stderr, /waiting for a test-suite slot/);
  assert.ok(fs.existsSync(fullLock), 'the full-lane holder is untouched');
});

test('AC2.1: a 1-file impact subset plus a listed declared suite takes the quick lane (#5368, #5761)', async () => {
  const smallMarker = path.join(tmpDir('verify-impact-small-'), 'small');
  const small = `node -e "require('fs').writeFileSync(process.argv[1], '1')" "${smallMarker}"`;
  const r = impactRepo(declOf({}, {
    checks: { tests: { tests: 'node scripts/full.js', small } },
    subsetLaneSuites: ['small'],
    rules: [{ match: 'docs/**', suites: ['small'], static: false }, ...RULES],
  }));
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  fs.mkdirSync(path.join(r.repo, 'docs'));
  commitFile(r, 'docs/n.md', 'n\n');
  const slotDir = tmpDir('verify-impact-slots-');
  const run = await runCli(ARGS, r.repo, { env: slotEnv(slotDir), timeout: 60000 });
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n', 'the impact subset ran');
  assert.ok(fs.existsSync(smallMarker), 'the listed suite ran its own command');
  assert.strictEqual(r.report().slot.lane, 'quick');
});

// #5761: a repo whose map has `n` tests reading src/x.js, beside a listed `small` suite that
// docs/** selects. Returns the repo and the marker the listed suite writes.
function quickLaneRepo(n) {
  const smallMarker = path.join(tmpDir('verify-impact-small-'), 'small');
  const small = `node -e "require('fs').writeFileSync(process.argv[1], '1')" "${smallMarker}"`;
  const testFiles = Array.from({ length: n }, (_, i) => `tests/t${i}.test.js`);
  const r = impactRepo(declOf({}, {
    checks: { tests: { tests: 'node scripts/full.js', small } },
    subsetLaneSuites: ['small'],
    rules: [{ match: 'docs/**', suites: ['small'], static: false }, ...RULES],
  }), Object.fromEntries(testFiles.map((f) => [f, `${f}\n`])));
  fs.writeFileSync(path.join(r.gitDir, DEFAULT_MAP_NAME), mapJson(r.base, {
    tests: {
      'tests/a.test.js': { f: ['src/y.js'] }, 'tests/b.test.js': { f: ['src/y.js'] },
      ...Object.fromEntries(testFiles.map((f) => [f, { f: ['src/x.js'] }])),
    },
  }));
  return { r, smallMarker, testFiles };
}
// The wait log's lines under the slot dir, parsed, in file order.
function waitLines(slotDir) {
  const waits = path.join(slotDir, 'waits');
  return fs.readdirSync(waits).sort().flatMap((name) => fs.readFileSync(path.join(waits, name), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
}
function queuedLine(slotDir) {
  const queued = waitLines(slotDir).filter((l) => l.event === 'queued');
  assert.strictEqual(queued.length, 1, JSON.stringify(queued));
  return queued[0];
}
async function quickLaneRun(n, { docs, src }) {
  const { r, smallMarker } = quickLaneRepo(n);
  if (src) commitFile(r, 'src/x.js', 'x2\n');
  if (docs) {
    fs.mkdirSync(path.join(r.repo, 'docs'));
    commitFile(r, 'docs/n.md', 'n\n');
  }
  const slotDir = tmpDir('verify-impact-slots-');
  const run = await runCli(ARGS, r.repo, { env: slotEnv(slotDir), timeout: 60000, killSignal: 'SIGKILL' });
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  return { r, run, slotDir, smallMarker };
}

test('#5761 AC10.1: a run whose only local check is a listed suite\'s declared command reports quick', async () => {
  const { r, slotDir, smallMarker } = await quickLaneRun(4, { docs: true, src: false });
  assert.ok(fs.existsSync(smallMarker), 'the listed suite ran');
  assert.strictEqual(fs.existsSync(path.join(r.gitDir, 'impact-marker')), false, 'no tests suite ran');
  assert.strictEqual(r.report().slot.lane, 'quick');
  const queued = queuedLine(slotDir);
  assert.strictEqual(queued.lane, 'quick');
  assert.strictEqual(queued.files, null, 'a listed suite carries no file count');
  assert.strictEqual(queued.tool, 'verify.js');
});

test('#5761 AC10.2: an impact subset of 4 files reports quick', async () => {
  const { r, slotDir, smallMarker } = await quickLaneRun(4, { docs: false, src: true });
  assert.strictEqual(fs.existsSync(smallMarker), false, 'the listed suite did not run');
  assert.strictEqual(r.report().scope.impact.selected, 4);
  assert.strictEqual(r.report().slot.lane, 'quick');
  const queued = queuedLine(slotDir);
  assert.strictEqual(queued.files, 4);
  assert.strictEqual(queued.tool, 'verify.js');
  assert.strictEqual(queued.lane, 'quick');
});

test('#5761 AC10.3: a listed suite plus a 4-file impact subset reports quick', async () => {
  const { r, slotDir, smallMarker } = await quickLaneRun(4, { docs: true, src: true });
  assert.ok(fs.existsSync(smallMarker), 'the listed suite ran');
  assert.strictEqual(r.report().scope.impact.selected, 4);
  assert.strictEqual(r.report().slot.lane, 'quick');
  assert.strictEqual(queuedLine(slotDir).files, null, 'two local checks: no single file count');
});

test('#5761 AC11.1: an impact subset of 5 files reports subset', async () => {
  const { r, slotDir } = await quickLaneRun(5, { docs: false, src: true });
  assert.strictEqual(r.report().scope.impact.selected, 5);
  assert.strictEqual(r.report().slot.lane, 'subset');
  const queued = queuedLine(slotDir);
  assert.strictEqual(queued.lane, 'subset');
  assert.strictEqual(queued.files, 5);
});

test('#5761 AC11.4: a listed suite beside a 5-file impact subset reports subset', async () => {
  const { r, smallMarker } = await quickLaneRun(5, { docs: true, src: true });
  assert.ok(fs.existsSync(smallMarker), 'the listed suite ran');
  assert.strictEqual(r.report().scope.impact.selected, 5);
  assert.strictEqual(r.report().slot.lane, 'subset');
});

test('a test edited after the map commit to read src/x.js is selected when src/x.js changes, map older than the base (#4132)', async () => {
  const r = impactRepo();
  writeMap(r); // map at the original base M: b reads only src/y.js
  r.git('checkout', '-q', 'main');
  commitFile(r, 'tests/b.test.js', 'b now reads src/x.js\n');
  r.git('checkout', '-q', '-B', 'feature', 'main'); // base B = main's new tip, M is older
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\ntests/b.test.js\n');
  const imp = r.report().scope.impact;
  assert.deepStrictEqual(imp.files, ['tests/a.test.js', 'tests/b.test.js']);
  assert.deepStrictEqual(imp.driftTests, ['tests/b.test.js']);
  assert.strictEqual(imp.driftSelected, 1);
  assert.strictEqual(imp.fallback, null);
  assert.match(run.stdout, /^Impact: 2 of 2 test file\(s\) selected \(map [0-9a-f]{9}, \d+ commit\(s\) old, 1 drift\)$/m, 'the stdout line names the drift count');
});

test('a test the branch itself edited is a changed test, not drift, with the map at the base (#4132)', async () => {
  const r = impactRepo();
  writeMap(r); // map at the base: the only drift is the branch's own committed test edit
  commitFile(r, 'tests/a.test.js', 'a edited\n');
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n');
  const imp = r.report().scope.impact;
  assert.deepStrictEqual(imp.files, ['tests/a.test.js']);
  assert.deepStrictEqual(imp.changedTests, ['tests/a.test.js']);
  assert.deepStrictEqual(imp.driftTests, []);
  assert.strictEqual(imp.driftSelected, 0);
  assert.strictEqual(imp.fallback, null);
  assert.doesNotMatch(run.stdout, /drift/, 'a run with no drift prints the Impact line as before');
});

test('a subset run leaves the count stamp untouched', async () => {
  const r = impactRepo();
  writeMap(r);
  const countPath = path.join(r.gitDir, 'claude-tweaks-test-count.json');
  const before = `${JSON.stringify({ tests: 99, sha: r.base, recordedAt: '2026-10-24T00:00:00Z' })}\n`;
  fs.writeFileSync(countPath, before);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n');
  assert.strictEqual(r.report().checks.tests.counts.tests, 1, 'the subset count parsed — the guard, not a parse miss, keeps the stamp');
  assert.strictEqual(fs.readFileSync(countPath, 'utf8'), before);
  assert.doesNotMatch(run.stdout, /CAVEAT: .*count/i);
  assert.strictEqual(r.report().testCountRegression, undefined);
});

test('missing map runs full and names it (AC5.1)', async () => {
  const r = impactRepo();
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  const imp = r.report().scope.impact;
  assert.strictEqual(imp.fallback, 'map-missing');
  assert.strictEqual(imp.mapDirty, null);
  assert.strictEqual(imp.files, null);
  assert.strictEqual(imp.listPath, null);
  assert.strictEqual(imp.selectedFiles, null);
  assert.strictEqual(r.report().checks.tests.command, 'node scripts/full.js');
  assert.match(run.stdout, /^Impact: full tests — map-missing$/m);
});

test('stale map (AC5.1)', async () => {
  const r = impactRepo(declOf({ maxAgeCommits: 1 }));
  writeMap(r);
  commitFile(r, 'src/y.js', 'y2\n');
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  assert.strictEqual(r.report().scope.impact.fallback, 'map-stale: 2 commits > 1');
  assert.strictEqual(r.report().scope.impact.mapAgeCommits, 2);
});

test('AC3.1: a map traced from a dirty tree runs full as map-dirty and reports mapDirty', async () => {
  const r = impactRepo();
  fs.writeFileSync(path.join(r.gitDir, DEFAULT_MAP_NAME), mapJson(r.base, { dirty: true }));
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  const imp = r.report().scope.impact;
  assert.strictEqual(imp.fallback, 'map-dirty');
  assert.strictEqual(imp.mapDirty, true);
  assert.strictEqual(imp.mapCommit, r.base);
  assert.match(run.stdout, /^Impact: full tests — map-dirty$/m);
});

test('non-ancestor map', async () => {
  const r = impactRepo();
  const orphan = r.git('commit-tree', 'HEAD^{tree}', '-m', 'orphan').trim();
  writeMap(r, orphan);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  assert.strictEqual(r.report().scope.impact.fallback, 'map-not-ancestor');
  assert.strictEqual(r.report().scope.impact.mapCommit, orphan);
  assert.match(run.stdout, /^Impact: full tests — map-not-ancestor$/m);
});

test('fetch runs once on a problem', async () => {
  const r = impactRepo(declOf({ fetch: 'node scripts/fetch.js' }));
  fs.writeFileSync(path.join(r.gitDir, 'ready-map.json'), mapJson(r.base));
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n');
  const imp = r.report().scope.impact;
  assert.strictEqual(imp.fetch.ran, true);
  assert.strictEqual(imp.fetch.exitCode, 0);
  assert.strictEqual(typeof imp.fetch.durationMs, 'number');
  assert.strictEqual(imp.selected, 1);
  assert.strictEqual(fs.readFileSync(path.join(r.gitDir, 'fetch-count'), 'utf8'), 'x', 'exactly one fetch');
});

test('a failed fetch keeps the original problem and reports the fetch', async () => {
  const r = impactRepo(declOf({ fetch: 'node scripts/fail-fetch.js' }));
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  const imp = r.report().scope.impact;
  assert.strictEqual(imp.fallback, 'map-missing');
  assert.strictEqual(imp.fetch.exitCode, 3);
  assert.strictEqual(imp.fetch.timedOut, false);
  assert.strictEqual(imp.fetch.signal, null);
  assert.strictEqual(fs.readFileSync(path.join(r.gitDir, 'fetch-count'), 'utf8'), 'x');
});

test('no stamp and an explicit --base (no --integration-branch) runs full: --base never anchors an impact run', async () => {
  const r = impactRepo();
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(['--scope', '.claude-tweaks/verify-scope.json', '--base', r.base], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  const report = r.report();
  assert.strictEqual(report.scope.mode, 'full');
  assert.strictEqual(report.scope.impact.fallback, 'no-anchor');
  assert.strictEqual(report.scope.impact.files, null);
});

test('a fresh map never fetches', async () => {
  const r = impactRepo(declOf({ fetch: 'node scripts/fetch.js' }));
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.report().scope.impact.fetch, null);
  assert.strictEqual(fs.existsSync(path.join(r.gitDir, 'fetch-count')), false);
});

test('{files} path with a space is quoted', async () => {
  const r = impactRepo();
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const logDir = path.join(tmpDir(), 'dir with space', 'logs');
  const run = await runCli([...ARGS, '--log-dir', logDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n');
  const report = JSON.parse(fs.readFileSync(path.join(logDir, 'report.json'), 'utf8'));
  assert.strictEqual(report.scope.impact.selected, 1);
  assert.strictEqual(report.scope.impact.listPath, path.join(logDir, 'impact-files.txt'));
  assert.strictEqual(report.checks.tests.command, expectedSubsetCommand(report.scope.impact.listPath), 'the recorded command is the substituted subset command, quoted');
});

test('an impact.command with quotes of its own cannot take a path that needs quoting: full, files-list-unquotable', async () => {
  const r = impactRepo(declOf({ command: 'node scripts/subset.js {files} --label "a b"' }));
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const logDir = path.join(tmpDir(), 'dir with space', 'logs');
  const run = await runCli([...ARGS, '--log-dir', logDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  const imp = JSON.parse(fs.readFileSync(path.join(logDir, 'report.json'), 'utf8')).scope.impact;
  assert.strictEqual(imp.fallback, 'files-list-unquotable: template-quotes');
  assert.strictEqual(imp.files, null);
  assert.strictEqual(fs.existsSync(path.join(logDir, 'impact-files.txt')), false, 'no list is written for a refused hand-over');
  assert.match(run.stdout, /^Impact: full tests — files-list-unquotable: template-quotes$/m);
});

test('a selected test path holding a line break cannot be listed: full, files-list-unwritable', { skip: process.platform === 'win32' }, async () => {
  const odd = 'tests/we\nird.test.js';
  const r = impactRepo(declOf(), { [odd]: 'odd\n' });
  fs.writeFileSync(path.join(r.gitDir, DEFAULT_MAP_NAME), mapJson(r.base, {
    tests: { 'tests/a.test.js': { f: ['src/y.js'] }, [odd]: { f: ['src/x.js'] } },
  }));
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  const imp = r.report().scope.impact;
  assert.strictEqual(imp.fallback, 'files-list-unwritable: line break in tests/we\\x0aird.test.js');
  assert.strictEqual(fs.existsSync(path.join(r.gitDir, 'claude-tweaks-verify', 'impact-files.txt')), false);
});

test('a single-string checks.tests needs no --cmd in subset mode, but does on fallback', async () => {
  const decl = declOf({}, { checks: { tests: 'node scripts/full.js' } });
  const r = impactRepo(decl);
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const subset = await runCli(ARGS, r.repo);
  assert.strictEqual(subset.code, 0, subset.stderr + subset.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n');
  fs.rmSync(path.join(r.gitDir, DEFAULT_MAP_NAME));
  const full = await runCli(ARGS, r.repo);
  assert.strictEqual(full.code, 2);
  assert.match(full.stderr, /requires --cmd for: tests/);
  const withCmd = await runCli([...ARGS, '--cmd', 'tests=node scripts/full.js'], r.repo);
  assert.strictEqual(withCmd.code, 0, withCmd.stderr + withCmd.stdout);
  assert.strictEqual(r.marker(), 'FULL');
});

test('a --cmd for the impact suite is the full command on fallback, and gives way to the subset', async () => {
  const r = impactRepo();
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const args = [...ARGS, '--cmd', 'tests=node scripts/full.js --override'];
  const run = await runCli(args, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n');
  fs.rmSync(path.join(r.gitDir, DEFAULT_MAP_NAME));
  const fallback = await runCli(args, r.repo);
  assert.strictEqual(fallback.code, 0, fallback.stderr + fallback.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  assert.strictEqual(r.report().checks.tests.command, 'node scripts/full.js --override');
});

test('a full-suite rule supersedes the subset', async () => {
  const r = impactRepo();
  writeMap(r);
  fs.writeFileSync(path.join(r.repo, 'scripts', 'extra.js'), '\n');
  r.git('add', 'scripts/extra.js');
  r.git('commit', '-q', '-m', 'extra');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  assert.strictEqual(r.report().scope.impact.superseded, true);
  assert.match(run.stdout, /^Impact: full tests — superseded by a full-suite rule$/m);
});

test('a change no impact rule matches never reads the map or runs the declared fetch', async () => {
  const r = impactRepo(declOf({ fetch: 'node scripts/fetch.js' }));
  // No map at all: an eager load would run the fetch (and report map-missing) before the full-suite rule won.
  commitFile(r, 'scripts/extra.js', '\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  const imp = r.report().scope.impact;
  assert.strictEqual(imp.superseded, true);
  assert.strictEqual(imp.mapPath, null);
  assert.strictEqual(imp.mapCommit, null);
  assert.strictEqual(imp.fetch, null);
  assert.strictEqual(fs.existsSync(path.join(r.gitDir, 'fetch-count')), false, 'the fetch never ran');
});

test('no impact block → no scope.impact key', async () => {
  const decl = {
    checks: { tests: { tests: 'node scripts/full.js' } },
    rules: [{ match: '**', suites: ['tests'], static: false }],
  };
  const r = impactRepo(decl);
  // Without an impact block the first run is full (no anchor), then scoped.
  const first = await runCli(ARGS, r.repo);
  assert.strictEqual(first.code, 0, first.stderr + first.stdout);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  const report = r.report();
  assert.strictEqual(report.scope.mode, 'scoped');
  assert.strictEqual(Object.hasOwn(report.scope, 'impact'), false);
  assert.doesNotMatch(run.stdout, /^Impact:/m);
  assert.strictEqual(fs.existsSync(path.join(r.gitDir, 'claude-tweaks-verify', 'impact-files.txt')), false);
});

// #4638 round 2, Reading A: "any narrowing" means merge narrowing only. Deleting a
// test file no other test reads gives an empty impact subset with no merge
// involved; the suite drops, nothing runs, and the run still stamps `none`.
test('#4638 round-2 Reading A: an empty impact subset with no merge narrowing still stamps none', async () => {
  const r = impactRepo();
  writeMap(r);
  r.git('rm', '-q', 'tests/b.test.js');
  r.git('commit', '-q', '-m', 'delete b');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(fs.existsSync(path.join(r.gitDir, 'impact-marker')), false, 'no test command ran');
  const report = r.report();
  assert.strictEqual(report.scope.mode, 'none');
  assert.deepStrictEqual(report.scope.suites, []);
  assert.deepStrictEqual(report.scope.changedFiles, ['tests/b.test.js']);
  assert.strictEqual(report.scope.mergeNarrowing, null);
  assert.deepStrictEqual(report.scope.impact.files, []);
  const stamp = r.stamp();
  assert.strictEqual(stamp.scope, 'none');
  assert.deepStrictEqual(stamp.suitesRun, []);
});

// #4638: the outcome guard drops a narrowing that selects no suite and
// re-selects over the full set; under an impact declaration it must restore
// each path's A/M/D status too, or a restored M path reads as A and also
// reaches tests that only stat it.
test('#4638: a merge narrowing the zero-suite guard drops restores each path\'s status for impact selection', async () => {
  const r = impactRepo(declOf({}, { rules: [...RULES, { match: 'docs/**', suites: [], static: false }] }));
  fs.writeFileSync(path.join(r.gitDir, DEFAULT_MAP_NAME), mapJson(r.base, {
    tests: { 'tests/a.test.js': { f: ['src/x.js'] }, 'tests/b.test.js': { f: ['src/y.js'], s: ['src/x.js'] } },
  }));
  // Anchor: a first run on the unchanged branch is a `none` run whose stamp
  // carries fullSha = the merge-base, so the second run is anchored there.
  const first = await runCli(ARGS, r.repo);
  assert.strictEqual(first.code, 0, first.stderr + first.stdout);
  assert.strictEqual(r.stamp().fullSha, r.base, 'fixture: the first run anchors at the base');
  r.git('checkout', '-q', 'main');
  commitFile(r, 'src/x.js', 'x2\n');
  r.git('checkout', '-q', 'feature');
  r.git('merge', '-q', '--no-ff', '--no-edit', 'main');
  fs.mkdirSync(path.join(r.repo, 'docs'), { recursive: true });
  commitFile(r, 'docs/a.md', 'docs\n');
  const run = await runCli(ARGS, r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.doesNotMatch(run.stdout, /merge-narrowed/);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n', 'M status reaches only the content reader');
  const report = r.report();
  assert.strictEqual(report.scope.mergeNarrowing, null);
  assert.deepStrictEqual(report.scope.changedFiles, ['docs/a.md', 'src/x.js']);
  assert.deepStrictEqual(report.scope.impact.files, ['tests/a.test.js']);
});

test('AC1.1 AC1.2: a subset run records its selected count in the timing entry (#4321)', async () => {
  const r = impactRepo();
  const runDir = runDirOf(r);
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli([...ARGS, '--run', runDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.deepStrictEqual(timingEntry(runDir).impact, { suite: 'tests', fallback: null, superseded: false, selected: 1, supersedingPaths: [] });
});

test('AC1.1 AC1.2: a fallback records its reason in the timing entry (#4321)', async () => {
  const r = impactRepo();
  const runDir = runDirOf(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli([...ARGS, '--run', runDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.deepStrictEqual(timingEntry(runDir).impact, { suite: 'tests', fallback: 'map-missing', superseded: false, selected: null, supersedingPaths: [] });
});

test('AC1.1 AC1.2: a superseded run records its paths in the timing entry (#4321)', async () => {
  const r = impactRepo();
  const runDir = runDirOf(r);
  writeMap(r);
  fs.mkdirSync(path.join(r.repo, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(r.repo, 'scripts', 'extra.js'), '\n');
  fs.writeFileSync(path.join(r.repo, 'notes', 'u.txt'), 'u\n');
  r.git('add', 'scripts/extra.js', 'notes/u.txt');
  r.git('commit', '-q', '-m', 'extra and unmatched');
  const run = await runCli([...ARGS, '--run', runDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.deepStrictEqual(timingEntry(runDir).impact, { suite: 'tests', fallback: null, superseded: true, selected: null, supersedingPaths: ['notes/u.txt', 'scripts/extra.js'] });
});

test('an unanchored run records no-anchor in the timing entry (#4321)', async () => {
  const r = impactRepo();
  const runDir = runDirOf(r);
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli(['--scope', '.claude-tweaks/verify-scope.json', '--base', r.base, '--run', runDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(timingEntry(runDir).impact.fallback, 'no-anchor');
});

test('a list-file problem records the re-selected fallback in the timing entry (#4321)', { skip: process.platform === 'win32' }, async () => {
  const odd = 'tests/we\nird.test.js';
  const r = impactRepo(declOf(), { [odd]: 'odd\n' });
  const runDir = runDirOf(r);
  fs.writeFileSync(path.join(r.gitDir, DEFAULT_MAP_NAME), mapJson(r.base, {
    tests: { 'tests/a.test.js': { f: ['src/y.js'] }, [odd]: { f: ['src/x.js'] } },
  }));
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli([...ARGS, '--run', runDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.match(timingEntry(runDir).impact.fallback, /^files-list-unwritable: /);
});

test('no impact block leaves the impact field off the event and the timing entry (#4321)', async () => {
  const decl = {
    checks: { tests: { tests: 'node scripts/full.js' } },
    rules: [{ match: '**', suites: ['tests'], static: false }],
  };
  const r = impactRepo(decl);
  const runDir = runDirOf(r);
  const first = await runCli(ARGS, r.repo);
  assert.strictEqual(first.code, 0, first.stderr + first.stdout);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli([...ARGS, '--run', runDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(Object.hasOwn(timingEntry(runDir), 'impact'), false);
  const verifyEvents = readEvents(runDir).filter((e) => e.type === 'verify');
  assert.strictEqual(verifyEvents.length, 1, 'only the --run invocation wrote an event');
  assert.strictEqual(Object.hasOwn(verifyEvents[0], 'impact'), false, 'the event itself carries no impact key');
});

test('an untraced changed path records its named reason in the timing entry (#4321)', async () => {
  const r = impactRepo();
  const runDir = runDirOf(r);
  writeMap(r);
  commitFile(r, 'src/z.js', 'z\n');
  const run = await runCli([...ARGS, '--run', runDir], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.deepStrictEqual(timingEntry(runDir).impact, { suite: 'tests', fallback: 'untraced-path: src/z.js', superseded: false, selected: null, supersedingPaths: [] });
});

// #5369: --local under localRuns "on-request" never spawns gh, so these run on every platform.
const KEYED = () => declOf({}, { ci: { tests: { workflow: 'test.yml', job: 'test', waitSeconds: 5, pollSeconds: 1 } }, localRuns: 'on-request' });

test('AC2.1: under the key --local runs the impact subset here and never consults CI (#5369)', async () => {
  const r = impactRepo(KEYED());
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli([...ARGS, '--local'], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'tests/a.test.js\n');
  assert.deepStrictEqual(r.report().ci, [{
    suite: 'tests', workflow: 'test.yml', job: 'test', used: false, fallback: 'local-requested',
    prNumber: null, runId: null, runUrl: null, jobId: null, conclusion: null, waitedMs: 0, dirtyExempt: null,
  }]);
});

test('AC2.2: under the key --local runs the full command here when selection falls back (#5369)', async () => {
  const r = impactRepo(KEYED());
  commitFile(r, 'src/x.js', 'x2\n');
  const run = await runCli([...ARGS, '--local'], r.repo);
  assert.strictEqual(run.code, 0, run.stderr + run.stdout);
  assert.strictEqual(r.marker(), 'FULL');
  assert.strictEqual(r.report().scope.impact.fallback, 'map-missing');
});

// #5773: with an impact declaration impact.fetch and the list write can change the tree between the changed-file read and the
// generated-path read, so that read still asks git: changed files, start exemption, end.
test('an impact-declared run with a generated glob and a dirty tree still reads the working tree for the exemption at the start, as well as for the changed files and after the suites (#5773)', () => {
  const r = impactRepo(declOf({}, { generated: ['dist/**'], rules: [...RULES, { match: 'dist/**', suites: '*', static: false }] }), { 'dist/bundle.js': 'v1' });
  writeMap(r);
  commitFile(r, 'src/x.js', 'x2\n');
  fs.writeFileSync(path.join(r.repo, 'dist', 'bundle.js'), 'v2-regenerated');
  const traceDir = tmpDir('verify-impact-trace-');
  const run = spawnSync(process.execPath, ['--require', path.join(__dirname, '..', '..', 'helpers', 'git-call-recorder.js'), CLI, ...ARGS], {
    cwd: r.repo, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1', CT_TEST_GIT_CALL_LOG: traceDir },
  });
  assert.strictEqual(run.status, 0, run.stderr + run.stdout);
  assert.ok(r.report().scope.impact, 'the run went through impact selection');
  const zStatus = readGitCalls(traceDir).flatMap((p) => p.events).filter((e) => e.kind === 'git' && e.args.includes('status') && e.args.includes('-z'));
  assert.strictEqual(zStatus.length, 3, JSON.stringify(zStatus.map((e) => e.args)));
});

// #5773: the stamp anchor is proved an ancestor of HEAD before selection; a map pinned to that same commit reuses the answer
// (only git reads run in between), so the ancestry question for that commit is asked once per run.
test('a map pinned to the stamp anchor asks whether the anchor is an ancestor of HEAD once (#5773)', async () => {
  const r = impactRepo();
  const first = await runCli([...ARGS, '--local'], r.repo);
  assert.strictEqual(first.code, 0, first.stderr + first.stdout);
  const anchor = r.stamp().fullSha;
  assert.match(anchor, /^[0-9a-f]{40}$/, 'the first full run left an anchor');
  writeMap(r, anchor);
  commitFile(r, 'src/x.js', 'x2\n');
  const traceDir = tmpDir('verify-impact-trace-');
  const run = spawnSync(process.execPath, ['--require', path.join(__dirname, '..', '..', 'helpers', 'git-call-recorder.js'), CLI, ...ARGS, '--local'], {
    cwd: r.repo, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1', CT_TEST_GIT_CALL_LOG: traceDir },
  });
  assert.strictEqual(run.status, 0, run.stderr + run.stdout);
  assert.strictEqual(r.report().scope.impact.fallback, null, 'the map was read and trusted');
  const asked = readGitCalls(traceDir).flatMap((p) => p.events)
    .filter((e) => e.kind === 'git' && e.args.includes('--is-ancestor') && e.args.includes(anchor));
  assert.strictEqual(asked.length, 1, JSON.stringify(asked.map((e) => e.args)));
});
