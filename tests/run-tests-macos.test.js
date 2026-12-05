'use strict';

// The macOS-only suite's runner helpers (#6643): the `.macos.test.js` suffix, the pure planning rules
// that decide which runs run such files, the exact printed lines, the win32 root-glob form that leaves
// them out, and `--macos` flag parsing.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  isMacosOnly, planMacosRule, planMacosRun, leftOutLine, NOTHING_TO_RUN_LINE, buildTestArgs, extractRunFlags, resolveRunMode,
} = require('../tools/run-tests.js');
const { scratchDir } = require('./helpers/tmp-dir.js');

const ORD = ['tests/a.test.js', 'tests/b.test.js'];
const MAC = ['tests/x.macos.test.js', 'tests/y.macos.test.js'];

test('isMacosOnly matches the .macos.test.js suffix after normalising separators', () => {
  assert.strictEqual(isMacosOnly('tests/a.macos.test.js'), true);
  assert.strictEqual(isMacosOnly('tests/a.test.js'), false);
  assert.strictEqual(isMacosOnly('tests\\a.macos.test.js'), true);
  assert.strictEqual(isMacosOnly('tests/macos.test.js'), false);
});

test("--macos is a run flag and resolveRunMode returns 'macos'", () => {
  const flags = extractRunFlags(['--macos']);
  assert.deepStrictEqual(flags, { rest: [], shard: null, recordDurations: null, full: false, excludeFrom: null, macos: true });
  assert.strictEqual(resolveRunMode({ ...flags, env: {} }), 'macos');
  assert.strictEqual(extractRunFlags([]).macos, false);
});

test('--macos with --full, --shard or --record-durations throws its own usage error', () => {
  const base = { rest: [], shard: null, recordDurations: null, full: false, macos: true, env: {} };
  assert.throws(() => resolveRunMode({ ...base, full: true }), /--macos cannot be combined with --full/);
  assert.throws(() => resolveRunMode({ ...base, shard: '1/2' }), /--macos cannot be combined with --shard/);
  assert.throws(() => resolveRunMode({ ...base, recordDurations: 'o.json' }), /--macos cannot be combined with --record-durations/);
  assert.throws(() => resolveRunMode({ ...base, rest: ['--files-from', 'l.txt'] }), /--macos takes no other operands/);
  assert.throws(() => resolveRunMode({ ...base, rest: ['tests'] }), /--macos takes no other operands/);
  assert.throws(() => resolveRunMode({ ...base, rest: ['tests/a.test.js'] }), /--macos takes no other operands/);
});

test('AC3.1: planMacosRule mixed drops the macOS-only files and counts them', () => {
  for (const named of [true, false]) {
    const plan = planMacosRule({ files: [...ORD, ...MAC], platform: 'darwin', named });
    assert.deepStrictEqual(plan, { action: 'leave-out', files: ORD, left: 2 });
  }
});

test('planMacosRule with no macOS-only file is unchanged', () => {
  assert.deepStrictEqual(planMacosRule({ files: ORD, platform: 'linux', named: true }), { action: 'unchanged', files: ORD, left: 0 });
});

test('AC4.1: planMacosRule on --full-shaped input (every file plus N macOS-only, named false) leaves none in files', () => {
  const plan = planMacosRule({ files: [...ORD, ...MAC, 'tests/z.macos.test.js'], platform: 'darwin', named: false });
  assert.strictEqual(plan.action, 'leave-out');
  assert.deepStrictEqual(plan.files, ORD);
  assert.strictEqual(plan.left, 3);
  assert.ok(!plan.files.some(isMacosOnly));
});

test("AC5.1: planMacosRule all macOS-only and named, on darwin, is 'run' with the same files", () => {
  const plan = planMacosRule({ files: MAC, platform: 'darwin', named: true });
  assert.strictEqual(plan.action, 'run');
  assert.deepStrictEqual(plan.files, MAC);
});

test("AC2.1: planMacosRule all macOS-only and named, on linux and on win32, is 'nothing'", () => {
  for (const platform of ['linux', 'win32']) {
    const plan = planMacosRule({ files: MAC, platform, named: true });
    assert.strictEqual(plan.action, 'nothing');
    assert.deepStrictEqual(plan.files, []);
  }
});

test("planMacosRule all macOS-only with named false (a --files-from list or a selection) is 'leave-out' with files [] and left N, on darwin and on linux", () => {
  for (const platform of ['darwin', 'linux']) {
    assert.deepStrictEqual(planMacosRule({ files: MAC, platform, named: false }), { action: 'leave-out', files: [], left: 2 });
  }
});

test('leftOutLine(1) says "1 macOS-only file" and leftOutLine(3) says "3 macOS-only files"', () => {
  assert.strictEqual(leftOutLine(1), 'run-tests.js: left out 1 macOS-only file — `npm run test:macos` runs the macos suite');
  assert.strictEqual(leftOutLine(3), 'run-tests.js: left out 3 macOS-only files — `npm run test:macos` runs the macos suite');
  assert.strictEqual(NOTHING_TO_RUN_LINE, 'run-tests.js: the macos suite runs only on macOS — nothing to run');
});

test('AC4.1: buildTestArgs on win32 with root globs emits the macOS-excluding glob form and no bare *.test.js glob', () => {
  const roots = ['tests', 'tools/upstream-drift/tests'];
  const args = buildTestArgs(['x.test.js'], roots, { platform: 'win32', nodeMajor: 22, concurrency: 2 });
  assert.deepStrictEqual(args.slice(-2), ['tests/**/!(*.macos).test.js', 'tools/upstream-drift/tests/**/!(*.macos).test.js']);
  assert.ok(!args.some((a) => a.endsWith('/**/*.test.js')));
  const list = buildTestArgs(['a.test.js', 'b.test.js'], null, { platform: 'win32', nodeMajor: 22, concurrency: 2 });
  assert.deepStrictEqual(list.slice(-2), ['a.test.js', 'b.test.js']);
});

test('AC4.1: the win32 exclusion glob selects no *.macos.test.js file', { skip: typeof fs.globSync !== 'function' }, () => {
  const root = scratchDir('ct-macos-glob-', { realpath: true });
  for (const rel of ['a.test.js', 'b.macos.test.js', 'sub/c.test.js', 'sub/d.macos.test.js']) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), '');
  }
  const [glob] = buildTestArgs([], ['.'], { platform: 'win32', nodeMajor: 22, concurrency: 1 }).slice(-1);
  const found = fs.globSync(glob, { cwd: root }).map((p) => p.split(path.sep).join('/')).sort();
  assert.deepStrictEqual(found, ['a.test.js', 'sub/c.test.js']);
});

test('AC1.1: planMacosRun on darwin with files returns run and those files', () => {
  assert.deepStrictEqual(planMacosRun({ platform: 'darwin', files: MAC }), { action: 'run', files: MAC });
});

test('AC2.1: planMacosRun with platform linux returns nothing with no files, on every host', () => {
  for (const platform of ['linux', 'win32']) {
    assert.deepStrictEqual(planMacosRun({ platform, files: MAC }), { action: 'nothing', files: [] });
  }
});

test('planMacosRun on darwin with zero files returns refuse', () => {
  assert.strictEqual(planMacosRun({ platform: 'darwin', files: [] }).action, 'refuse');
});
