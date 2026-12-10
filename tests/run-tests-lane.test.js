'use strict';
// #6860 AC12: tools/run-tests.js under the machine-wide heavy-run lane. A repository that set no limit, run under a
// call the lane already holds, takes no slot and says so in one line when it ignores a slot-count variable; a set
// limit, mode off and a copied runner without the lane module take the slot as today. Lane state is a private
// laneFixture; laneChildEnv deletes CI and CLAUDE_CODE_REMOTE, which force the lane off. POSIX only.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { slotEnv } = require('./helpers/suite-slot-env');
const { laneFixture, laneChildEnv } = require('./helpers/lane-fixture');
const { scratchDir } = require('./helpers/tmp-dir');

const POSIX = { skip: process.platform === 'win32' };
const ROOT = path.join(__dirname, '..');
const RUNNER = path.join(ROOT, 'tools', 'run-tests.js');
const IGNORED = /ignored: this machine's lane/;

function fixtureRoot() {
  const root = scratchDir('run-tests-lane-', { realpath: true });
  fs.mkdirSync(path.join(root, 'tests'));
  fs.writeFileSync(path.join(root, 'tests', 'one.test.js'), "require('node:test')('one', () => {});\n");
  return root;
}

// Runs the runner (or a copy at `runner`) over a fixture root; the lane holds this test process's call unless `mode` is off.
function run({ root = fixtureRoot(), mode = 'holding', extra = {}, runner = RUNNER } = {}) {
  const slotDir = scratchDir('run-tests-lane-slots-', { realpath: true });
  // The inner runner's own run root (ct-test-runs) goes in a private TMPDIR, never the outer runner's.
  const tmp = scratchDir('run-tests-lane-tmp-', { realpath: true });
  const lane = laneFixture({ mode });
  lane.holdCall({ shellPid: process.pid });
  const env = laneChildEnv(slotEnv(slotDir, { CT_RUN_TESTS_REPO_ROOT: root, TMPDIR: tmp, TMP: tmp, TEMP: tmp, ...lane.env, ...extra }));
  const result = spawnSync(process.execPath, [runner, 'tests/one.test.js'], { cwd: root, env, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' });
  return { result, slotDir, root, ignored: result.stderr.split('\n').filter((l) => IGNORED.test(l)) };
}

test('AC12.1: CT_TEST_SUITE_SLOTS=3 under a lane-held call prints exactly one ignored line, takes no slot and writes no wait-log line', POSIX, () => {
  const { result, slotDir, ignored } = run({ extra: { CT_TEST_SUITE_SLOTS: '3' } });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  assert.deepStrictEqual(ignored, ["run-tests.js: CT_TEST_SUITE_SLOTS ignored: this machine's lane holds this run, so it takes no suite slot."]);
  assert.strictEqual(fs.existsSync(path.join(slotDir, 'waits')), false);
});

test('AC12.1: all three variables set are named in one line, in order', POSIX, () => {
  const { result, ignored } = run({ extra: { CT_TEST_QUICK_SLOTS: '2', CT_TEST_SUBSET_SLOTS: '2', CT_TEST_SUITE_SLOTS: '2' } });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  assert.deepStrictEqual(ignored, ["run-tests.js: CT_TEST_SUITE_SLOTS, CT_TEST_SUBSET_SLOTS, CT_TEST_QUICK_SLOTS ignored: this machine's lane holds this run, so it takes no suite slot."]);
});

test('AC12.1: none set under a lane-held call prints no line and takes no slot', POSIX, () => {
  const { result, slotDir, ignored } = run();
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  assert.deepStrictEqual(ignored, []);
  assert.strictEqual(fs.existsSync(path.join(slotDir, 'waits')), false);
});

test('AC12.2: with the lane not holding, the same command takes its quick-lane slot as today and prints no ignored line', POSIX, () => {
  const { result, slotDir, ignored } = run({ mode: 'off', extra: { CT_TEST_QUICK_SLOTS: '2' } });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  assert.deepStrictEqual(ignored, []);
  const waits = path.join(slotDir, 'waits');
  const lines = fs.readdirSync(waits).flatMap((f) => fs.readFileSync(path.join(waits, f), 'utf8').split('\n').filter(Boolean)).map((l) => JSON.parse(l));
  assert.ok(lines.some((l) => l.event === 'queued' && l.lane === 'quick'), JSON.stringify(lines));
  assert.ok(lines.some((l) => l.event === 'acquired' && l.lane === 'quick'), JSON.stringify(lines));
});

test('a policy.yml verify-suite-slots: 1 in the fixture root takes the slot under a lane-held call', POSIX, () => {
  const root = fixtureRoot();
  fs.mkdirSync(path.join(root, '.claude-tweaks'));
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'policy.yml'), 'verify-suite-slots: 1\n');
  const { result, slotDir, ignored } = run({ root, extra: { CT_TEST_SUITE_SLOTS: '3' } });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  assert.deepStrictEqual(ignored, []);
  assert.strictEqual(fs.existsSync(path.join(slotDir, 'waits')), true);
});

test('a copied runner without the lane module takes its slot as today', POSIX, () => {
  const root = fixtureRoot();
  const lib = path.join(root, 'plugin', 'bin', 'lib');
  fs.mkdirSync(lib, { recursive: true });
  fs.mkdirSync(path.join(root, 'tools'));
  fs.copyFileSync(path.join(ROOT, 'plugin', 'bin', 'lib', 'suite-slot.js'), path.join(lib, 'suite-slot.js'));
  fs.copyFileSync(RUNNER, path.join(root, 'tools', 'run-tests.js'));
  const { result, slotDir, ignored } = run({ root, runner: path.join(root, 'tools', 'run-tests.js'), extra: { CT_TEST_SUITE_SLOTS: '3' } });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  assert.deepStrictEqual(ignored, []);
  assert.strictEqual(fs.existsSync(path.join(slotDir, 'waits')), true);
});
