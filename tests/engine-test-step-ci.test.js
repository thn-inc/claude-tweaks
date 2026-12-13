'use strict';
// tools/engine-test-step-ci.js (#6946), a thin wrapper over engine sandbox's module since #7003: the clone and the run are
// tested where they live, tests/bin-lib/engine/sandbox-check.test.js. Nothing here starts a process: the module is a fake.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const tool = require('../tools/engine-test-step-ci');
const sandbox = require('../plugin/bin/lib/engine/sandbox-check');

const TOOL_FILE = path.join(__dirname, '..', 'tools', 'engine-test-step-ci.js');

// A stand-in for runSandboxCheck: records its call, calls onClone, prints `lines` and answers `code`.
function fakeCheck({ code = 0, lines = ['engine sandbox (macOS) · engine 6.201.0 - passed', '  main has no earlier green run of this check'] } = {}) {
  const calls = [];
  const fn = async (opts, deps) => {
    calls.push({ opts, deps });
    deps.onClone('/tmp/etsX/p/.claude-tweaks/engine/items/claude-tweaks-1000/work');
    for (const l of lines) deps.stdout(`${l}\n`);
    return code;
  };
  fn.calls = calls;
  return fn;
}
function capture(over = {}) {
  const out = [];
  const err = [];
  return { out, err, deps: { stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...over } };
}

test("AC1.3: the tool's code names no profile", () => {
  const code = readText(TOOL_FILE).split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.doesNotMatch(code, /seatbeltProfile|sandbox-exec/);
});

test('AC16.1: the tool prints its usage on --help, exits 2 on --bogus', async () => {
  const check = fakeCheck();
  const help = capture({ runSandboxCheck: check });
  assert.equal(await tool.run(['--help'], help.deps), 0);
  assert.deepEqual(help.out, [tool.USAGE]);
  assert.equal(tool.USAGE, 'usage: node tools/engine-test-step-ci.js [--command <cmd>] [--log <file>]');
  for (const argv of [['--bogus'], ['--command'], ['--log', '--command', 'x'], ['--last-green', '6.200.0']]) {
    const bad = capture({ runSandboxCheck: check });
    assert.equal(await tool.run(argv, bad.deps), 2);
    assert.deepEqual(bad.err, [tool.USAGE]);
    assert.deepEqual(bad.out, []);
  }
  assert.equal(check.calls.length, 0);
});

test('AC16.2: --command and --log reach runSandboxCheck', async () => {
  const check = fakeCheck();
  const signal = new AbortController().signal;
  const { deps } = capture({ runSandboxCheck: check, signal });
  await tool.run(['--command', 'echo hi', '--log', 'out.log'], deps);
  assert.equal(check.calls.length, 1);
  assert.deepEqual(check.calls[0].opts, { lastGreen: null, command: 'echo hi', log: 'out.log' });
  assert.equal(check.calls[0].deps.source, path.join(__dirname, '..'));
  assert.equal(check.calls[0].deps.signal, signal);
  const none = fakeCheck();
  await tool.run([], capture({ runSandboxCheck: none }).deps);
  assert.deepEqual(none.calls[0].opts, { lastGreen: null, command: null, log: null });
});

test("AC16.4: the tool prints exactly one line of its own, engine-test-step: running engine sandbox in {working copy}, before the command's lines and nothing after them", async () => {
  const lines = ['engine sandbox (macOS) · engine 6.201.0 - failed', "  main's last green run of this check used engine 6.200.0: the release changed since, and may be the cause"];
  const { out, err, deps } = capture({ runSandboxCheck: fakeCheck({ code: 1, lines }) });
  assert.equal(await tool.run([], deps), 1);
  assert.deepEqual(out, [
    'engine-test-step: running engine sandbox in /tmp/etsX/p/.claude-tweaks/engine/items/claude-tweaks-1000/work',
    `${lines[0]}\n`,
    `${lines[1]}\n`,
  ]);
  assert.deepEqual(err, []);
});

test("AC16.5: the tool exits with the command's exit code 0, 1 and 2", async () => {
  for (const code of [0, 1, 2]) {
    const { err, deps } = capture({ runSandboxCheck: fakeCheck({ code }) });
    assert.equal(await tool.run([], deps), code);
    assert.deepEqual(err, []);
  }
});

// The pre-change tool's own clone and process start (#6946), kept as the control for the assertion below.
const PRE_CHANGE = [
  "const cp = require('node:child_process');",
  "    await deps.git(['clone', '--quiet', '--no-hardlinks', deps.source, workingCopy]);",
].join('\n');
const holdsCloneOrChildProcess = (text) => /child_process/.test(text) || /['"]clone['"]/.test(text);

test("AC16.3: the tool's source holds no clone call and no child_process require", () => {
  assert.equal(holdsCloneOrChildProcess(PRE_CHANGE), true, 'the control: the pre-change source text is caught');
  assert.equal(holdsCloneOrChildProcess(readText(TOOL_FILE)), false);
});

test("the re-exported engineDirFor and ITEM_FOLDER_MIN are the module's", () => {
  assert.equal(tool.engineDirFor, sandbox.engineDirFor);
  assert.equal(tool.ITEM_FOLDER_MIN, sandbox.ITEM_FOLDER_MIN);
  assert.equal(tool.REPO_NAME, sandbox.REPO_NAME);
  assert.equal(tool.ITEM_NUMBER, sandbox.ITEM_NUMBER);
  assert.equal(tool.COMMAND_OUTPUT, sandbox.COMMAND_OUTPUT);
});

const read = (rel) => readText(path.join(__dirname, '..', rel));
const WORKFLOW = '.github/workflows/engine-test-step.yml';

test('AC1.1: the job runs the tool on macos-latest', () => {
  const text = read(WORKFLOW);
  assert.match(text, /^  engine-test-step:$/m);
  assert.match(text, /runs-on: macos-latest/);
  assert.match(text, /node tools\/engine-test-step-ci\.js --log "\$RUNNER_TEMP\/engine-test-step\.log"/);
  assert.match(text, /node-version: 22/);
  assert.match(text, /timeout-minutes: 120/);
});

test('AC4.1: it runs on every pull request', () => {
  const text = read(WORKFLOW);
  assert.match(text, /^  pull_request:/m);
  assert.match(text, /workflow_dispatch/);
  assert.doesNotMatch(text, /^\s*paths(-ignore)?:/m);
});

test('its token is read-only', () => {
  const text = read(WORKFLOW);
  assert.equal(text.match(/^\s*permissions:/gm).length, 1);
  assert.match(text, /^permissions:\n  contents: read\n(?!  )/m);
  assert.match(text, /persist-credentials: false/);
  assert.match(text, /fetch-depth: 0/);
  assert.doesNotMatch(text, /GH_TOKEN/);
});

test('it uploads the log whatever the outcome', () => {
  const text = read(WORKFLOW);
  assert.match(text, /^      - uses: actions\/upload-artifact@v\d+\n        if: always\(\)$/m);
  assert.match(text, /^concurrency:\n(?:  .*\n)*?  cancel-in-progress: true$/m);
});

test('AC9.1: the docs name the tool', () => {
  assert.match(read('docs/plugin-structure.md'), /engine-test-step-ci\.js \(#6946/);
  assert.match(read('docs/engine-setup.md'), /engine-test-step/);
  const row = read('docs/REGISTRY.md').split('\n').find((l) => l.startsWith('| docs/engine-setup.md'));
  assert.ok(row.includes('tools/engine-test-step-ci.js'));
  assert.ok(row.includes('.github/workflows/engine-test-step.yml'));
});
