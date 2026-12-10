'use strict';
// #6860 AC9: the gate's suite slot under the machine-wide heavy-run lane. A repository that set no limit, run
// under a call the lane already holds, takes no slot; a set limit (verify-suite-slots in policy.yml) and mode off
// take it as today. Lane state is a private laneFixture; laneChildEnv deletes CI and CLAUDE_CODE_REMOTE, which force
// the lane off. POSIX only: effectiveMode answers off on win32.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { slotEnv } = require('../../helpers/suite-slot-env');
const { laneFixture, laneChildEnv } = require('../../helpers/lane-fixture');
const {
  CLI, tmpDir, runCli, tmpGitRepo, nodeCmd, reportAt, withoutWait, waitForText, pause, flakyRepo, baselineRepo, headCommit, SUITE, PER_FILE,
} = require('./cli-helpers');

const POSIX = { skip: process.platform === 'win32' };
const BOUND = { timeout: 60000, killSignal: 'SIGKILL' };

function writeClaudeTweaksFile(repo, name, contents) {
  fs.mkdirSync(path.join(repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude-tweaks', name), contents);
}

// A slot dir, a lane in `mode`, and the child env for both. Its `run` spawns the gate and holds the lane under the
// child's own pid (runHeld) — no `ps` needed to find the call, which the engine sandbox refuses.
function laneHeld(mode = 'holding') {
  const dir = tmpDir();
  const lane = laneFixture({ mode });
  const env = laneChildEnv(slotEnv(dir, lane.env));
  const run = (args, cwd) => lane.runHeld(process.execPath, [CLI, ...args], { cwd, env, timeout: 60000 });
  return { dir, lane, env, run };
}

// The same lane with this test process's call held, for the tests that run the gate through runCli.
function laneHeldOwn(mode = 'holding') {
  // In every caller the gate runs with a set limit or inherited HELD=1, so laneHoldsCall returns before it looks and the process.pid hold is never looked up (it only seeds the live ['call'] entry those tests assert).
  const held = laneHeld(mode);
  held.lane.holdCall({ shellPid: process.pid });
  return held;
}

test('AC9.1: no limit, holding, lane-held: the checks take no slot — report.json has no slot and waits/ gains no line', POSIX, async () => {
  const r = tmpGitRepo();
  const { dir, run: runGate } = laneHeld();
  const run = await runGate(['--cmd', `tests=${nodeCmd('0')}`], r.repo);
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.ok(!('slot' in reportAt(r)), JSON.stringify(reportAt(r).slot));
  assert.strictEqual(fs.existsSync(path.join(dir, 'waits')), false);
});

test('AC9.3: verify-suite-slots unset and --default-suite-slots 1 count as no limit: no slot under a lane-held call', POSIX, async () => {
  const r = tmpGitRepo();
  const { dir, run: runGate } = laneHeld();
  const run = await runGate(['--cmd', `tests=${nodeCmd('0')}`, '--default-suite-slots', '1'], r.repo);
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.ok(!('slot' in reportAt(r)), JSON.stringify(reportAt(r).slot));
  assert.strictEqual(fs.existsSync(path.join(dir, 'waits')), false);
});

test('AC9.3: verify-suite-slots: 1 in policy.yml with --default-suite-slots 1 takes the slot as today', POSIX, async () => {
  const r = tmpGitRepo();
  writeClaudeTweaksFile(r.repo, 'policy.yml', 'verify-suite-slots: 1\n');
  const { run: runGate } = laneHeld();
  const run = await runGate(['--cmd', `tests=${nodeCmd('0')}`, '--default-suite-slots', '1'], r.repo);
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.deepStrictEqual(withoutWait(reportAt(r).slot), { lane: 'full', index: 0, slots: 1, source: 'flag' });
});

test('AC9.3: concurrency.suiteSlots: 1 in verify-scope.json takes the slot under a lane-held call', POSIX, async () => {
  const r = tmpGitRepo();
  writeClaudeTweaksFile(r.repo, 'verify-scope.json', JSON.stringify({ checks: { tests: { unit: 'placeholder' } }, rules: [], concurrency: { suiteSlots: 1 } }));
  const { run: runGate } = laneHeld();
  const run = await runGate(['--cmd', `tests=${nodeCmd('0')}`], r.repo);
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.doesNotMatch(run.stderr, /concurrency ignored/);
  const { slot } = reportAt(r);
  assert.ok(slot, 'the declared limit takes the slot');
  assert.deepStrictEqual({ lane: slot.lane, index: slot.index, slots: slot.slots }, { lane: 'full', index: 0, slots: 1 });
});

// A declaration that exists but does not parse may carry a limit, so it counts as one — as test-run.js and
// tools/run-tests.js read it (lane.js readDeclaredSlots).
test('AC9.3: a verify-scope.json that does not parse counts as a set limit: the slot is taken under a lane-held call', POSIX, async () => {
  const r = tmpGitRepo();
  writeClaudeTweaksFile(r.repo, 'verify-scope.json', '{ "checks": { "tests": { "unit": "placeholder" } }, "rules": [], "concurrency": { "suiteSlots": 1');
  const { run: runGate } = laneHeld();
  const run = await runGate(['--cmd', `tests=${nodeCmd('0')}`], r.repo);
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.match(run.stderr, /concurrency ignored/);
  const { slot } = reportAt(r);
  assert.ok(slot, 'the unreadable declaration takes the slot');
  assert.deepStrictEqual({ lane: slot.lane, index: slot.index, slots: slot.slots }, { lane: 'full', index: 0, slots: 1 });
});

test('AC9.1: mode off takes the slot as today', POSIX, async () => {
  const r = tmpGitRepo();
  const { run: runGate } = laneHeld('off');
  const run = await runGate(['--cmd', `tests=${nodeCmd('0')}`], r.repo);
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.deepStrictEqual(withoutWait(reportAt(r).slot), { lane: 'full', index: 0, slots: 1, source: 'default' });
});

// A lane-held hold registers no signal handler of its own (holdSlot), so verify.js keeps the slot hold's interrupt
// cleanup itself: the checks stay tracked and a signal stops their trees before verify.js exits with 128 + n.
test('AC9.1: a SIGTERM mid-check under a lane-held call still kills the check\'s process tree and exits 143', POSIX, async () => {
  const r = tmpGitRepo();
  const { dir, lane, env } = laneHeld();
  const out = path.join(tmpDir(), 'pid.txt');
  const cmd = nodeCmd("require('fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 30000)", out);
  const child = spawn(process.execPath, [CLI, '--cmd', `tests=${cmd}`], { cwd: r.repo, env, stdio: 'ignore', ...BOUND });
  lane.holdCall({ shellPid: child.pid });
  const exited = new Promise((resolve) => { child.on('exit', (c, s) => resolve([c, s])); });
  const fixturePid = Number(await waitForText(out, /^\d+$/));
  child.kill('SIGTERM');
  const [code, signal] = await exited;
  let gone = false;
  for (const deadline = Date.now() + 5000; Date.now() < deadline && !gone;) {
    try { process.kill(fixturePid, 0); await pause(50); } catch (err) { gone = err.code === 'ESRCH'; }
  }
  if (!gone) { try { process.kill(fixturePid, 'SIGKILL'); } catch { /* already gone */ } }
  assert.strictEqual(signal, null, 'verify.js exits through its own handler, never killed outright by the signal');
  assert.strictEqual(code, 143);
  assert.ok(gone, `the check (pid ${fixturePid}) was killed, not orphaned`);
  assert.strictEqual(fs.existsSync(path.join(dir, 'waits')), false, 'no slot was taken');
});

// ---- #6860 Task 8: the gate takes the lane after its slot, writes its row and prints its notices ----
const { readTable, writeDeclared } = require('../../../plugin/bin/lib/lane/table');
const { readLines: laneLines, appendLine } = require('../../../plugin/bin/lib/lane/log');
const { readEntries } = require('../../../plugin/bin/lib/lane/entries');
const { entriesDir, repositoryOf } = require('../../../plugin/bin/lib/lane/paths');
const { ownCallName, FIRST_HOLD_NOTICE } = require('../../../plugin/bin/lib/test-runs/lane');
const { workerCap } = require('../../../plugin/bin/lib/verify/slot');
const { coreCount } = require('../../../plugin/bin/lib/core-count');
const { readLines: costLines } = require('../../../plugin/bin/lib/test-cost/log');

const BUSY = nodeCmd('const e=Date.now()+300;while(Date.now()<e);');
const DECLARED = '. · ct-test-run -- npm test';
const COLLISION = /^verify: these tests failed while another suite of this repository was running \(flow-record-907, \d\d:\d\d to \d\d:\d\d\)\. This repository set no limit, so its suites run side by side on this machine\. If they share a database or a port, set concurrency\.suiteSlots: 1 in \.claude-tweaks\/verify-scope\.json\.$/m;
const ALL_DAYS = { from: '1970-01-01', to: '2999-12-31' };
const runLines = (home) => laneLines(home, ALL_DAYS).filter((l) => l.event === 'run');
const gateNameOf = (repo, args) => ownCallName({ cwd: repo, words: ['node', CLI, ...args] });
const costOf = (c) => (c.cost && !c.cost.unavailable ? c.cost.cpuUserMs + c.cost.cpuSystemMs : 0);
// report.json keys its checks by name.
const sumCost = (checks) => Object.values(checks).reduce((n, c) => n + costOf(c), 0);
const waitLines = (dir) => fs.readdirSync(path.join(dir, 'waits'))
  .flatMap((n) => fs.readFileSync(path.join(dir, 'waits', n), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
// A lane in mode with no held call: the gate's own lane decisions alone.
function laneOnly(mode = 'holding', extra = {}) {
  const dir = tmpDir();
  const lane = laneFixture({ mode });
  return { dir, lane, env: laneChildEnv(slotEnv(dir, { ...lane.env, ...extra })) };
}
const policyLimit = (repo) => writeClaudeTweaksFile(repo, 'policy.yml', 'verify-suite-slots: 1\n');
// A declared row and an overlapping run line from another worktree of the same repository.
function otherWorktreeRun(lane, repo, over = {}) {
  const r = repositoryOf(repo);
  writeDeclared(lane.home, r.key, r.repository, DECLARED, { source: 'declared', workers: 3, wallMs: 1000, cpuMs: 1000, exitCode: 0, takesLaneItself: false });
  appendLine(lane.home, {
    event: 'run', askedAt: new Date(Date.now() - 60000).toISOString(), waitedMs: 0, wallMs: 600000, repositoryKey: r.key,
    worktree: 'flow-record-907', commands: [DECLARED], mode: 'holding', ...over,
  }, { now: Date.now });
}

test('AC8.1 AC8.2 AC8.3: a recording run writes one gate row with the checks\' weight and cost, and a second run updates it', POSIX, async () => {
  const r = tmpGitRepo();
  const { lane, env } = laneOnly('recording');
  const args = ['--cmd', 'types=' + BUSY, '--cmd', 'lint=' + BUSY, '--cmd', 'tests=' + BUSY];
  const run = await runCli(args, { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  const key = repositoryOf(r.repo).key;
  const name = gateNameOf(r.repo, args);
  assert.ok(name, 'the gate has a lane name');
  const { rows } = readTable(lane.home, key);
  assert.deepStrictEqual(Object.keys(rows), [name]);
  assert.strictEqual(rows[name].source, 'gate');
  const checks = reportAt(r).checks;
  const cores = (n) => (checks[n].cost.cpuUserMs + checks[n].cost.cpuSystemMs) / checks[n].durationMs;
  assert.strictEqual(rows[name].weight, Math.max(1, Math.round(Math.max(cores('types') + cores('lint'), cores('tests')))));
  assert.strictEqual(rows[name].runs[0].cpuMs, sumCost(checks));
  const again = await runCli(args, { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(again.code, 0, again.stdout + again.stderr);
  const t = readTable(lane.home, key);
  assert.deepStrictEqual(Object.keys(t.rows), [name]);
  assert.strictEqual(t.rows[name].runs.length, 2);
});

test('AC8.4: mode off writes no row', POSIX, async () => {
  const r = tmpGitRepo();
  const { lane, env } = laneOnly('off');
  const run = await runCli(['--cmd', 'tests=' + nodeCmd('0')], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.strictEqual(fs.existsSync(path.join(lane.home, 'weights')), false);
});

async function assertOneSelfRunLine({ r, args, dir, lane, env }) {
  const run = await runCli(args, { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  const report = reportAt(r);
  assert.ok(report.slot, 'the limit takes the slot');
  const runs = runLines(lane.home);
  assert.strictEqual(runs.length, 1, JSON.stringify(runs));
  const line = runs[0];
  assert.deepStrictEqual(line.commands, [gateNameOf(r.repo, args)]);
  assert.strictEqual(line.weight, workerCap(coreCount(), 1));
  assert.strictEqual(line.asker, null);
  const acquired = waitLines(dir).find((l) => l.event === 'acquired');
  assert.ok(Date.parse(line.askedAt) >= Date.parse(acquired.at), line.askedAt + ' before ' + acquired.at);
  assert.strictEqual(typeof line.cpuMs, 'number');
  assert.strictEqual(line.cpuMs, sumCost(report.checks));
  const live = readEntries(entriesDir(lane.tmp)).map((e) => e.entry.kind);
  assert.deepStrictEqual(live, ['call'], 'the self entry is gone, the held call stays');
  return report;
}

test('AC9.2 AC9.4: with concurrency.suiteSlots: 1 the slot is in report.json and a kind self lane run line follows it', POSIX, async () => {
  const r = tmpGitRepo();
  writeClaudeTweaksFile(r.repo, 'verify-scope.json', JSON.stringify({ checks: { tests: { unit: 'placeholder' } }, rules: [], concurrency: { suiteSlots: 1 } }));
  const held = laneHeldOwn();
  await assertOneSelfRunLine({ r, args: ['--cmd', 'types=' + BUSY, '--cmd', 'tests=' + nodeCmd('0')], ...held });

  const p = tmpGitRepo();
  policyLimit(p.repo);
  await assertOneSelfRunLine({ r: p, args: ['--cmd', 'tests=' + nodeCmd('0'), '--default-suite-slots', '1'], ...laneHeldOwn() });
});

test('AC9.2: in a limit repository the lane run line carries the weight of the gate\'s existing row, not the worker cap', POSIX, async () => {
  const r = tmpGitRepo();
  policyLimit(r.repo);
  const held = laneHeldOwn();
  const args = ['--cmd', 'tests=' + nodeCmd('0'), '--default-suite-slots', '1'];
  const key = repositoryOf(r.repo).key;
  const name = gateNameOf(r.repo, args);
  writeDeclared(held.lane.home, key, repositoryOf(r.repo).repository, name,
    { source: 'gate', workers: workerCap(coreCount(), 1) + 3, wallMs: 1000, cpuMs: 1000, exitCode: 0, takesLaneItself: false });
  const rowWeight = readTable(held.lane.home, key).rows[name].weight;
  assert.notStrictEqual(rowWeight, workerCap(coreCount(), 1));
  const run = await runCli(args, { cwd: r.repo, env: held.env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  const runs = runLines(held.lane.home);
  assert.strictEqual(runs.length, 1, JSON.stringify(runs));
  assert.strictEqual(runs[0].weight, rowWeight);
});

test('AC9.4: a failing local retry or a --baseline run in a limit repository adds no second lane run line', POSIX, async () => {
  const f = flakyRepo({ extraDecl: { concurrency: { suiteSlots: 1 } } });
  const fh = laneHeldOwn();
  const report = await assertOneSelfRunLine({ r: f, args: f.args, ...fh });
  assert.ok(fs.existsSync(f.marker), 'the retry ran');
  assert.ok(report.checks.tests.retryDecision.retry);

  const b = baselineRepo();
  headCommit(b);
  policyLimit(b.repo);
  const bh = laneHeldOwn();
  const t = tmpDir();
  const env = { ...bh.env, TMPDIR: t, TMP: t, TEMP: t };
  const args = ['--cmd', SUITE, '--baseline', b.baseSha, '--baseline-cmd', PER_FILE];
  const run = await runCli(args, { cwd: b.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  const adj = reportAt(b).baselineAdjudicated;
  assert.ok(adj.slot, 'adjudication took its own slot: ' + JSON.stringify(adj));
  assert.strictEqual(runLines(bh.lane.home).length, 1);
});

test('AC10.1 AC10.2: the first no-limit run on a holding machine prints the notice; a run in a second worktree does not', POSIX, async () => {
  const r = tmpGitRepo();
  const wt = path.join(tmpDir(), 'second');
  r.git('worktree', 'add', '-q', '-b', 'second', wt);
  const { env } = laneOnly('holding');
  const first = await runCli(['--cmd', 'tests=' + nodeCmd('0')], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(first.code, 0, first.stdout + first.stderr);
  assert.ok(first.stdout.split('\n').includes(FIRST_HOLD_NOTICE), first.stdout);
  const second = await runCli(['--cmd', 'tests=' + nodeCmd('0')], { cwd: wt, env, ...BOUND });
  assert.strictEqual(second.code, 0, second.stdout + second.stderr);
  assert.ok(!second.stdout.includes(FIRST_HOLD_NOTICE), second.stdout);
});

test('AC10.3: no notice in a limit repository, or in recording or off', POSIX, async () => {
  const limited = tmpGitRepo();
  policyLimit(limited.repo);
  const cases = [[limited, laneOnly('holding').env], [tmpGitRepo(), laneOnly('recording').env], [tmpGitRepo(), laneOnly('off').env]];
  for (const [r, env] of cases) {
    const run = await runCli(['--cmd', 'tests=' + nodeCmd('0')], { cwd: r.repo, env, ...BOUND });
    assert.strictEqual(run.code, 0, run.stdout + run.stderr);
    assert.ok(!run.stdout.includes(FIRST_HOLD_NOTICE), run.stdout);
  }
});

test('AC11.1: a failing tests check overlapped by another worktree\'s declared run prints the collision notice', POSIX, async () => {
  const r = tmpGitRepo();
  const { lane, env } = laneOnly('holding');
  otherWorktreeRun(lane, r.repo);
  const run = await runCli(['--cmd', 'tests=' + nodeCmd('process.exit(1)')], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 1, run.stdout + run.stderr);
  assert.match(run.stdout, COLLISION);
});

test('AC11.1: a timed-out tests check (exitCode null) overlapped by another worktree\'s declared run prints the collision notice', POSIX, async () => {
  const r = tmpGitRepo();
  const { lane, env } = laneOnly('holding');
  otherWorktreeRun(lane, r.repo);
  const run = await runCli(['--cmd', 'tests=' + nodeCmd('setTimeout(() => {}, 5000)'), '--cmd-timeout', 'tests=300'], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 1, run.stdout + run.stderr);
  assert.strictEqual(reportAt(r).checks.tests.exitCode, null);
  assert.match(run.stdout, COLLISION);
});

test('AC11.1: when the first failed suite was not overlapped but the second was, the collision notice is printed', POSIX, async () => {
  const r = tmpGitRepo();
  writeClaudeTweaksFile(r.repo, 'verify-scope.json', JSON.stringify({ checks: { tests: { unit: 'placeholder', integ: 'placeholder' } }, rules: [] }));
  r.git('add', '.');
  r.git('commit', '-q', '-m', 'declaration');
  const base = r.git('rev-parse', 'HEAD').trim();
  const branch = r.git('symbolic-ref', '--short', 'HEAD').trim();
  const { lane, env } = laneOnly('holding');
  const rep = repositoryOf(r.repo);
  writeDeclared(lane.home, rep.key, rep.repository, DECLARED, { source: 'declared', workers: 3, wallMs: 1000, cpuMs: 1000, exitCode: 0, takesLaneItself: false });
  // integ writes another worktree's run line as it starts, then fails: the line overlaps integ, never unit before it.
  const script = path.join(tmpDir(), 'other-run.js');
  fs.writeFileSync(script, [
    'const { appendLine } = require(process.argv[2]);',
    "appendLine(process.env.CT_LANE_HOME, { event: 'run', askedAt: new Date().toISOString(), waitedMs: 0, wallMs: 600000, repositoryKey: process.argv[3], worktree: 'flow-record-907', commands: [process.argv[4]], mode: 'holding' }, { now: Date.now });",
    'process.exit(1);',
  ].join('\n'));
  const logJs = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'lane', 'log.js');
  const integ = 'node "' + script + '" "' + logJs + '" "' + rep.key + '" "' + DECLARED + '"';
  // --baseline keeps the suites running after unit fails, so both run and both fail.
  const args = ['--scope', '.claude-tweaks/verify-scope.json', '--integration-branch', branch, '--cmd', 'unit=' + nodeCmd('process.exit(1)'), '--cmd', 'integ=' + integ,
    '--baseline', base, '--baseline-cmd', 'unit=node -e 0 {file}', '--baseline-cmd', 'integ=node -e 0 {file}'];
  const run = await runCli(args, { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 1, run.stdout + run.stderr);
  const { checks } = reportAt(r);
  assert.deepStrictEqual([checks.unit.exitCode, checks.integ.exitCode], [1, 1]);
  assert.strictEqual(runLines(lane.home).length, 1, 'the integ script wrote its line');
  assert.match(run.stdout, COLLISION);
});

test('AC11.2 AC18.1: a run that overlapped only the types/lint stage, not the failing tests check, prints no notice', POSIX, async () => {
  const script = path.join(tmpDir(), 'other-run.js');
  fs.writeFileSync(script, [
    'const { appendLine } = require(process.argv[2]);',
    'const start = Date.now();',
    "appendLine(process.env.CT_LANE_HOME, { event: 'run', askedAt: new Date(start).toISOString(), waitedMs: 0, wallMs: Number(process.argv[4]), repositoryKey: process.argv[3], worktree: 'flow-record-907', commands: [process.argv[5]], mode: 'holding' }, { now: Date.now });",
    'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);',
  ].join('\n'));
  const logJs = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'lane', 'log.js');
  const attempt = async (wallMs) => {
    const r = tmpGitRepo();
    const { lane, env } = laneOnly('holding');
    const rep = repositoryOf(r.repo);
    writeDeclared(lane.home, rep.key, rep.repository, DECLARED, { source: 'declared', workers: 3, wallMs: 1000, cpuMs: 1000, exitCode: 0, takesLaneItself: false });
    const types = 'node "' + script + '" "' + logJs + '" "' + rep.key + '" ' + wallMs + ' "' + DECLARED + '"';
    const run = await runCli(['--cmd', 'types=' + types, '--cmd', 'tests=' + nodeCmd('process.exit(1)')], { cwd: r.repo, env, ...BOUND });
    assert.strictEqual(run.code, 1, run.stdout + run.stderr);
    assert.strictEqual(runLines(lane.home).length, 1, 'the types script wrote its line');
    return run.stdout;
  };
  assert.doesNotMatch(await attempt(300), COLLISION);
  assert.match(await attempt(600000), COLLISION, 'control: a line that does overlap the tests check is read');
});

test('AC11.2: no collision notice when the check passed, or in a limit repository', POSIX, async () => {
  const passed = tmpGitRepo();
  const p = laneOnly('holding');
  otherWorktreeRun(p.lane, passed.repo);
  const ok = await runCli(['--cmd', 'tests=' + nodeCmd('0')], { cwd: passed.repo, env: p.env, ...BOUND });
  assert.strictEqual(ok.code, 0, ok.stdout + ok.stderr);
  assert.doesNotMatch(ok.stdout, COLLISION);

  const limited = tmpGitRepo();
  policyLimit(limited.repo);
  const l = laneOnly('holding');
  otherWorktreeRun(l.lane, limited.repo);
  const bad = await runCli(['--cmd', 'tests=' + nodeCmd('process.exit(1)')], { cwd: limited.repo, env: l.env, ...BOUND });
  assert.strictEqual(bad.code, 1, bad.stdout + bad.stderr);
  assert.doesNotMatch(bad.stdout, COLLISION);
});

test('AC13.1: a failing gate check leaves its non-zero exitCode on its cost line, a timed-out one null', POSIX, async () => {
  const exitOf = async (args) => {
    const r = tmpGitRepo();
    const run = await runCli(args, { cwd: r.repo, env: slotEnv(tmpDir()), ...BOUND });
    assert.strictEqual(run.code, 1, run.stdout + run.stderr);
    const lines = costLines(r.gitDir, ALL_DAYS);
    assert.strictEqual(lines.length, 1, JSON.stringify(lines));
    return lines[0].exitCode;
  };
  assert.strictEqual(await exitOf(['--cmd', 'tests=' + nodeCmd('process.exit(3)')]), 3);
  assert.strictEqual(await exitOf(['--cmd', 'tests=' + nodeCmd('setTimeout(() => {}, 5000)'), '--cmd-timeout', 'tests=300']), null);
});

test('AC16.1: a nested gate (HELD=1) in a limit repository on a holding machine takes no slot, writes no waits line, no lane entry, no run line and no row', POSIX, async () => {
  const r = tmpGitRepo();
  policyLimit(r.repo);
  const { dir, lane, env } = laneHeldOwn();
  const run = await runCli(['--cmd', 'tests=' + nodeCmd('process.exit(1)')], { cwd: r.repo, env: { ...env, CT_TEST_SUITE_SLOT_HELD: '1' }, ...BOUND });
  assert.strictEqual(run.code, 1, run.stdout + run.stderr);
  assert.ok(!('slot' in reportAt(r)));
  assert.strictEqual(fs.existsSync(path.join(dir, 'waits')), false);
  assert.deepStrictEqual(readEntries(entriesDir(lane.tmp)).map((e) => e.entry.kind), ['call']);
  assert.deepStrictEqual(runLines(lane.home), []);
  assert.strictEqual(fs.existsSync(path.join(lane.home, 'weights')), false);
  assert.ok(!run.stdout.includes('verify: this machine'), run.stdout);
});

test('a lane home whose weights folder is a file changes neither the gate\'s exit code nor its report lines', POSIX, async () => {
  const shape = (run) => run.stdout.split(run.repo).join('REPO').replace(/\d+(\.\d+)?/g, 'N');
  const runIn = async (broken) => {
    const r = tmpGitRepo();
    const { lane, env } = laneOnly('recording');
    if (broken) fs.writeFileSync(path.join(lane.home, 'weights'), 'x');
    const run = await runCli(['--cmd', 'tests=' + nodeCmd('process.exit(1)')], { cwd: r.repo, env, ...BOUND });
    if (!broken) assert.ok(fs.statSync(path.join(lane.home, 'weights')).isDirectory(), 'the control wrote its row');
    return { ...run, repo: r.repo };
  };
  const good = await runIn(false);
  const bad = await runIn(true);
  assert.strictEqual(bad.code, 1, bad.stdout + bad.stderr);
  assert.strictEqual(bad.code, good.code);
  assert.strictEqual(shape(bad), shape(good));
});
