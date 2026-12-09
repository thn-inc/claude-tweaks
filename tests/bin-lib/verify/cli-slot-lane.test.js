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
  CLI, tmpDir, runCli, tmpGitRepo, nodeCmd, reportAt, withoutWait, waitForText, pause,
} = require('./cli-helpers');

const POSIX = { skip: process.platform === 'win32' };
const BOUND = { timeout: 60000, killSignal: 'SIGKILL' };

// A slot dir, a lane in `mode` whose entry holds this test process's call, and the child env for both.
function laneHeld(mode = 'holding') {
  const dir = tmpDir();
  const lane = laneFixture({ mode });
  lane.holdCall({ shellPid: process.pid });
  return { dir, env: laneChildEnv(slotEnv(dir, lane.env)) };
}

test('AC9.1: no limit, holding, lane-held: the checks take no slot — report.json has no slot and waits/ gains no line', POSIX, async () => {
  const r = tmpGitRepo();
  const { dir, env } = laneHeld();
  const run = await runCli(['--cmd', `tests=${nodeCmd('0')}`], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.ok(!('slot' in reportAt(r)), JSON.stringify(reportAt(r).slot));
  assert.strictEqual(fs.existsSync(path.join(dir, 'waits')), false);
});

test('AC9.3: verify-suite-slots unset and --default-suite-slots 1 count as no limit: no slot under a lane-held call', POSIX, async () => {
  const r = tmpGitRepo();
  const { dir, env } = laneHeld();
  const run = await runCli(['--cmd', `tests=${nodeCmd('0')}`, '--default-suite-slots', '1'], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.ok(!('slot' in reportAt(r)), JSON.stringify(reportAt(r).slot));
  assert.strictEqual(fs.existsSync(path.join(dir, 'waits')), false);
});

test('AC9.3: verify-suite-slots: 1 in policy.yml with --default-suite-slots 1 takes the slot as today', POSIX, async () => {
  const r = tmpGitRepo();
  fs.mkdirSync(path.join(r.repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(r.repo, '.claude-tweaks', 'policy.yml'), 'verify-suite-slots: 1\n');
  const { env } = laneHeld();
  const run = await runCli(['--cmd', `tests=${nodeCmd('0')}`, '--default-suite-slots', '1'], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.deepStrictEqual(withoutWait(reportAt(r).slot), { lane: 'full', index: 0, slots: 1, source: 'flag' });
});

test('AC9.3: concurrency.suiteSlots: 1 in verify-scope.json takes the slot under a lane-held call', POSIX, async () => {
  const r = tmpGitRepo();
  fs.mkdirSync(path.join(r.repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(r.repo, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({ checks: { tests: { unit: 'placeholder' } }, rules: [], concurrency: { suiteSlots: 1 } }));
  const { env } = laneHeld();
  const run = await runCli(['--cmd', `tests=${nodeCmd('0')}`], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.doesNotMatch(run.stderr, /concurrency ignored/);
  const { slot } = reportAt(r);
  assert.ok(slot, 'the declared limit takes the slot');
  assert.deepStrictEqual({ lane: slot.lane, index: slot.index, slots: slot.slots }, { lane: 'full', index: 0, slots: 1 });
});

test('AC9.1: mode off takes the slot as today', POSIX, async () => {
  const r = tmpGitRepo();
  const { env } = laneHeld('off');
  const run = await runCli(['--cmd', `tests=${nodeCmd('0')}`], { cwd: r.repo, env, ...BOUND });
  assert.strictEqual(run.code, 0, run.stdout + run.stderr);
  assert.deepStrictEqual(withoutWait(reportAt(r).slot), { lane: 'full', index: 0, slots: 1, source: 'default' });
});

// A lane-held hold registers no signal handler of its own (holdSlot), so verify.js keeps the slot hold's interrupt
// cleanup itself: the checks stay tracked and a signal stops their trees before verify.js exits with 128 + n.
test('AC9.1: a SIGTERM mid-check under a lane-held call still kills the check\'s process tree and exits 143', POSIX, async () => {
  const r = tmpGitRepo();
  const { dir, env } = laneHeld();
  const out = path.join(tmpDir(), 'pid.txt');
  const cmd = nodeCmd("require('fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 30000)", out);
  const child = spawn(process.execPath, [CLI, '--cmd', `tests=${cmd}`], { cwd: r.repo, env, stdio: 'ignore', ...BOUND });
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
