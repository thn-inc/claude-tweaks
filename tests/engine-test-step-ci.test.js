'use strict';
// tools/engine-test-step-ci.js (#6946). Nothing here starts a process: every seam is injected.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scratchDir } = require('./helpers/tmp-dir');
const { readText } = require('./helpers/read-skill');
const {
  ITEM_FOLDER_MIN, engineDirFor, defaultDeps, run,
} = require('../tools/engine-test-step-ci');
const { itemDir } = require('../plugin/bin/lib/engine/checkpoint');

const card = (baseline) => `engine: on\ntests:\n  affected: x\n  baseline: ${baseline}\n  full: ci\n`;
const BASELINE = 'npm test -- --full --exclude-from x.txt';

function fakeDeps(over = {}) {
  const calls = { git: [], runs: [], out: [], err: [], roots: [], cardReads: 0 };
  const deps = {
    runTestCommand: async (opts) => { calls.runs.push(opts); return { outcome: 'passed', reason: null, code: 0, signal: null, output: 'ok 1 - x\n', cut: null, detail: null }; },
    git: async (args) => { calls.git.push(args); return args.includes('rev-parse') ? 'abc123\n' : ''; },
    readCard: () => { calls.cardReads += 1; return card(BASELINE); },
    mkdtemp: () => { const dir = scratchDir('ets-test-', { realpath: true }); calls.roots.push(dir); return dir; },
    rm: (dir) => fs.rmSync(dir, { recursive: true, force: true }),
    now: () => 0,
    stdout: (t) => calls.out.push(t),
    stderr: (t) => calls.err.push(t),
    source: '/the/source',
    env: {},
    signal: undefined,
    ...over,
  };
  return { deps, calls };
}
const result = (over) => async () => ({ outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: null, detail: null, ...over });
const exitOf = async (over, argv = []) => {
  const { deps, calls } = fakeDeps({ runTestCommand: result(over) });
  const code = await run(argv, deps);
  return { code, calls };
};

test("AC1.3: the tool's code names no profile", () => {
  const code = readText(path.join(__dirname, '..', 'tools', 'engine-test-step-ci.js'))
    .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.doesNotMatch(code, /seatbeltProfile|sandbox-exec/);
});

test("AC1.2: the default runner is worker.js's runTestCommand", () => {
  assert.equal(defaultDeps().runTestCommand, require('../plugin/bin/lib/engine/worker').runTestCommand);
});

test("AC2.1 AC2.2: with no --command the card's tests.baseline runs", async () => {
  const first = fakeDeps();
  assert.equal(await run([], first.deps), 0);
  assert.equal(first.calls.runs[0].command, BASELINE);
  const second = fakeDeps({ readCard: () => card('echo other') });
  await run([], second.deps);
  assert.equal(second.calls.runs[0].command, 'echo other');
});

test('--command overrides the card', async () => {
  const { deps, calls } = fakeDeps();
  assert.equal(await run(['--command', 'echo hi'], deps), 0);
  assert.equal(calls.runs[0].command, 'echo hi');
  assert.equal(calls.cardReads, 0);
});

test('AC3.1 AC3.2 AC3.3: the working copy is <itemDir>/work and the item folder reaches ITEM_FOLDER_MIN', async () => {
  const { deps, calls } = fakeDeps();
  await run([], deps);
  const opts = calls.runs[0];
  const item = itemDir(opts.engineDir, 'claude-tweaks', 1000);
  assert.equal(opts.workingCopy, path.join(item, 'work'));
  assert.equal(opts.outDir, path.join(item, 'workers'));
  assert.ok(item.length >= ITEM_FOLDER_MIN);
  assert.ok(calls.out.at(-1).includes(`item folder ${item.length} characters`));
  assert.ok(calls.out.at(-1).endsWith(', head abc123'));
});

test('engineDirFor pads the /tmp root the real run uses (22 characters) to exactly the engine length', () => {
  assert.equal(engineDirFor('/private/tmp/etsabcdef').item.length, ITEM_FOLDER_MIN);
});

test('the default temp root is made under /tmp and resolved', () => {
  const dir = defaultDeps().mkdtemp();
  try {
    assert.equal(dir, fs.realpathSync(dir));
    assert.match(path.basename(dir), /^ets/);
    // /tmp when it is writable; inside the engine's test sandbox it is not, and the root falls back to os.tmpdir().
    let tmpWritable = false;
    try { fs.rmSync(fs.mkdtempSync('/tmp/ets-probe-'), { recursive: true, force: true }); tmpWritable = true; } catch { /* not writable */ }
    const expected = tmpWritable ? fs.realpathSync('/tmp') : fs.realpathSync(os.tmpdir());
    if (process.platform !== 'win32') assert.equal(path.dirname(dir), expected);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the start line is printed before the command runs', async () => {
  const { deps, calls } = fakeDeps();
  let printedFirst = null;
  deps.runTestCommand = async () => { printedFirst = calls.out.slice(); return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: null, detail: null }; };
  await run(['--command', 'echo hi'], deps);
  assert.equal(printedFirst.length, 1);
  assert.match(printedFirst[0], /^engine-test-step: running "echo hi", item folder \d+ characters, head abc123$/);
});

test('engineDirFor pads a short root and leaves a long one', () => {
  assert.equal(ITEM_FOLDER_MIN, 71);
  const short = engineDirFor('/t');
  assert.equal(short.item.length, 71);
  assert.equal(short.item, itemDir(short.engineDir, 'claude-tweaks', 1000));
  const fixed = itemDir(path.join('x', '.claude-tweaks', 'engine'), 'claude-tweaks', 1000).length - 1;
  const oneShort = engineDirFor('x'.repeat(ITEM_FOLDER_MIN - fixed - 1));
  assert.equal(oneShort.item.length, 72);
  const long = '/' + 'r'.repeat(99);
  assert.equal(engineDirFor(long).engineDir, path.join(long, '.claude-tweaks', 'engine'));
});

test('AC3.1: the clone is standalone and detached at the source HEAD', async () => {
  const { deps, calls } = fakeDeps();
  await run([], deps);
  const item = path.dirname(calls.runs[0].outDir);
  assert.deepEqual(calls.git, [
    ['clone', '--quiet', '--no-hardlinks', '/the/source', path.join(item, 'work')],
    ['-C', '/the/source', 'rev-parse', 'HEAD'],
    ['-C', path.join(item, 'work'), 'checkout', '--quiet', '--detach', 'abc123'],
  ]);
});

test('AC6.1: passed exits 0', async () => {
  assert.equal((await exitOf({})).code, 0);
});
test('AC6.2: failed exits 1 and says why', async () => {
  const { code, calls } = await exitOf({ outcome: 'failed', code: 1 });
  assert.equal(code, 1);
  assert.deepEqual(calls.err, ['engine-test-step-ci.js: failed']);
});
test('AC6.2: interrupted exits 1', async () => {
  const { code, calls } = await exitOf({ outcome: 'interrupted', reason: 'engine-restart' });
  assert.equal(code, 1);
  assert.deepEqual(calls.err, ['engine-test-step-ci.js: interrupted (engine-restart)']);
});
test('AC6.2: ceiling exits 1', async () => {
  const { code, calls } = await exitOf({ outcome: 'ceiling' });
  assert.equal(code, 1);
  assert.deepEqual(calls.err, ['engine-test-step-ci.js: ceiling']);
});
test('AC6.3: a launch-error exits 2', async () => {
  const { code, calls } = await exitOf({ outcome: 'failed', reason: 'launch-error' });
  assert.equal(code, 2);
  assert.deepEqual(calls.err, ['engine-test-step-ci.js: failed (launch-error)']);
});
test('AC6.4: a pass whose TAP totals say fail 3 exits 1', async () => {
  const { code, calls } = await exitOf({ output: 'x\n# pass 4\n# fail 3\n' });
  assert.equal(code, 1);
  assert.deepEqual(calls.err, ['engine-test-step-ci.js: the command passed but its output reports failing tests']);
});
test('AC6.4: a pass whose spec totals say fail 2 exits 1', async () => {
  const spec = await exitOf({ output: 'ℹ tests 4\nℹ fail 2\n' });
  assert.equal(spec.code, 1);
  assert.deepEqual(spec.calls.err, ['engine-test-step-ci.js: the command passed but its output reports failing tests']);
});
test('AC6.4: a pass with fail 0 exits 0', async () => {
  assert.equal((await exitOf({ output: '# fail 0\nℹ fail 0\n' })).code, 0);
});

test('a passed run whose --log cannot be written exits 2, a failed one still exits 1', async () => {
  const log = path.join(scratchDir('ets-log-'), 'missing-dir', 'out.log');
  const passed = fakeDeps({ writeFile: (f, t) => fs.writeFileSync(f, t) });
  assert.equal(await run(['--log', log], passed.deps), 2);
  assert.ok(passed.calls.err.length > 0);
  const failed = fakeDeps({ writeFile: (f, t) => fs.writeFileSync(f, t), runTestCommand: result({ outcome: 'failed', code: 1 }) });
  assert.equal(await run(['--log', log], failed.deps), 1);
  assert.ok(failed.calls.err.length > 0);
});

test('a runner that throws SANDBOX_UNAVAILABLE exits 2', async () => {
  const { deps, calls } = fakeDeps({
    runTestCommand: async () => { throw Object.assign(new Error('x'), { code: 'SANDBOX_UNAVAILABLE' }); },
  });
  assert.equal(await run([], deps), 2);
  assert.match(calls.err.join('\n'), /sandbox is not available/);
});

test('a clone that fails exits 2 and the runner is never called', async () => {
  const { deps, calls } = fakeDeps({ git: async () => { throw new Error('clone failed'); } });
  assert.equal(await run([], deps), 2);
  assert.equal(calls.runs.length, 0);
  assert.ok(calls.err.length > 0);
});

test('a card that cannot be read exits 2', async () => {
  const { deps, calls } = fakeDeps({ readCard: () => { throw new Error('gone'); } });
  assert.equal(await run([], deps), 2);
  assert.equal(calls.runs.length, 0);
  assert.ok(calls.err.length > 0);
});

test('--bogus exits 2 and --help exits 0 with usage on stdout', async () => {
  const bad = fakeDeps();
  assert.equal(await run(['--bogus'], bad.deps), 2);
  assert.ok(bad.calls.err.length > 0);
  const help = fakeDeps();
  assert.equal(await run(['--help'], help.deps), 0);
  assert.match(help.calls.out.join('\n'), /^usage: /);
});

test('output is printed before the closing line and --log writes both', async () => {
  const log = path.join(scratchDir('ets-log-'), 'out.log');
  const { deps, calls } = fakeDeps({
    writeFile: (f, t) => fs.writeFileSync(f, t),
    runTestCommand: result({ output: 'not ok 1 - x\n# fail 1\n' }),
  });
  await run(['--log', log], deps);
  assert.match(calls.out[0], /^engine-test-step: running "npm test -- --full --exclude-from x\.txt", item folder \d+ characters, head abc123$/);
  assert.equal(calls.out[1], 'not ok 1 - x\n# fail 1\n');
  assert.match(calls.out.at(-1), /^engine-test-step: passed /);
  const text = fs.readFileSync(log, 'utf8');
  assert.ok(text.includes('not ok 1 - x'));
  assert.ok(text.includes(calls.out.at(-1)));
});

test('the temp tree is removed on success and on a thrown error', async () => {
  const ok = fakeDeps();
  await run([], ok.deps);
  assert.equal(fs.existsSync(ok.calls.roots[0]), false);
  const thrown = fakeDeps({ runTestCommand: async () => { throw new Error('boom'); } });
  assert.equal(await run([], thrown.deps), 2);
  assert.equal(fs.existsSync(thrown.calls.roots[0]), false);
});

test('the default card reader reads the source checkout, not the repo root', async () => {
  const source = scratchDir('ets-source-');
  fs.mkdirSync(path.join(source, '.claude-tweaks'));
  fs.writeFileSync(path.join(source, '.claude-tweaks', 'project-card.yml'), card('echo from-source'));
  const { deps, calls } = fakeDeps({ source });
  delete deps.readCard;
  assert.equal(await run([], deps), 0);
  assert.equal(calls.runs[0].command, 'echo from-source');
});

test('a temp tree that cannot be removed turns a pass into exit 2 and says so', async () => {
  const { deps, calls } = fakeDeps({ rm: () => { throw new Error('busy'); } });
  assert.equal(await run([], deps), 2);
  assert.match(calls.err.join('\n'), /temp tree could not be removed/);
});

test('empty output prints no blank line before the closing line', async () => {
  const logs = [];
  const { deps, calls } = fakeDeps({ runTestCommand: result({ output: '' }), writeFile: (f, t) => logs.push(t) });
  await run(['--log', 'x.log'], deps);
  assert.equal(calls.out.length, 2);
  assert.match(calls.out[1], /^engine-test-step: passed /);
  assert.match(logs[0], /^engine-test-step: /);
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
