'use strict';

// The macOS-only suite's runner helpers (#6643): the `.macos.test.js` suffix, the pure planning rules
// that decide which runs run such files, the exact printed lines, the win32 root-glob form that leaves
// them out, and `--macos` flag parsing.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  isMacosOnly, planMacosRule, planMacosRun, leftOutLine, leftOutAfterFallback, NOTHING_TO_RUN_LINE, buildTestArgs, extractRunFlags, resolveRunMode,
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

test('--macos accepts node test flags, with or without a value, and refuses a file operand after them (#5547)', () => {
  const base = { shard: null, recordDurations: null, full: false, macos: true, env: {} };
  assert.strictEqual(resolveRunMode({ ...base, rest: ['--test-name-pattern=x'] }), 'macos');
  assert.strictEqual(resolveRunMode({ ...base, rest: ['--test-name-pattern', 'x', '--test-only'] }), 'macos');
  assert.throws(() => resolveRunMode({ ...base, rest: ['--test-name-pattern', 'x', 'tests/a.test.js'] }), /--macos takes no other operands/);
});

test('--macos with several conflicting flags refuses in the order --full, --shard, --record-durations', () => {
  const base = { rest: [], shard: null, recordDurations: null, full: false, macos: true, env: {} };
  const flags = extractRunFlags(['--macos', '--full', '--shard', '1/2', '--record-durations', 'o.json']);
  assert.throws(() => resolveRunMode({ ...flags, env: {} }), /--macos cannot be combined with --full/);
  const noFull = extractRunFlags(['--macos', '--shard', '1/2', '--record-durations', 'o.json']);
  assert.throws(() => resolveRunMode({ ...noFull, env: {} }), /--macos cannot be combined with --shard/);
  const onlyRec = extractRunFlags(['--macos', '--record-durations', 'o.json']);
  assert.throws(() => resolveRunMode({ ...onlyRec, env: {} }), /--macos cannot be combined with --record-durations/);
  assert.strictEqual(resolveRunMode({ ...base }), 'macos');
});

test('--macos with --exclude-from is refused with the no-other-operands usage error', () => {
  const flags = extractRunFlags(['--macos', '--exclude-from', 'list.txt']);
  assert.throws(() => resolveRunMode({ ...flags, env: {} }), /--macos takes no other operands/);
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

test('AC4.1: the win32 exclusion glob selects no *.macos.test.js file', { skip: typeof fs.globSync !== 'function' && 'fs.globSync needs Node >= 22' }, () => {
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

test("AC2.1: planMacosRun with platform 'linux' returns nothing with no files, on every host", () => {
  for (const platform of ['linux', 'win32']) {
    assert.deepStrictEqual(planMacosRun({ platform, files: MAC }), { action: 'nothing', files: [] });
  }
});

test('planMacosRun on darwin with zero files returns refuse', () => {
  assert.strictEqual(planMacosRun({ platform: 'darwin', files: [] }).action, 'refuse');
});

// ---- Spawned runs over fixture trees (#6643): nothing is written inside the checkout. ----

const { spawnSync } = require('node:child_process');
const { slotEnv } = require('./helpers/suite-slot-env');
const { removeScratchDir } = require('./helpers/tmp-dir');
const { readDeclaration } = require('../plugin/bin/lib/verify/declaration.js');
const { globToRegExp } = require('../plugin/bin/lib/issues/blast-radius.js');
const { selectImpactTests } = require('../plugin/bin/lib/verify/impact.js');

const RUNNER = path.join(__dirname, '..', 'tools', 'run-tests.js');
const LEFT_2 = 'left out 2 macOS-only files — `npm run test:macos` runs the macos suite';
const LEFT_1 = 'left out 1 macOS-only file — `npm run test:macos` runs the macos suite';
const DARWIN = process.platform === 'darwin';

let childTmp;
let slotDir;
const made = [];

test.before(() => {
  childTmp = scratchDir('ct-macos-childtmp-');
  slotDir = scratchDir('ct-macos-slots-');
});

test.after(() => {
  for (const dir of [...made, slotDir, childTmp]) if (dir) removeScratchDir(dir);
});

// Entries are { rel, name, fail, marker }: a test file under {root}/tests/ named `name`; `fail` makes its body
// throw; `marker` makes it write {root}/marker/{marker} first, so a test can prove the file never ran.
function makeRoot(entries) {
  const root = scratchDir('ct-macos-root-', { realpath: true });
  made.push(root);
  for (const { rel, name, fail, marker } of entries) {
    const file = path.join(root, 'tests', rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const body = [
      marker ? `require('node:fs').mkdirSync(${JSON.stringify(path.join(root, 'marker'))}, { recursive: true });` : '',
      marker ? `require('node:fs').writeFileSync(${JSON.stringify(path.join(root, 'marker', marker))}, 'ran');` : '',
      fail ? "throw new Error('fixture failure');" : '',
    ].join('\n');
    fs.writeFileSync(file, `'use strict';\nrequire('node:test').test(${JSON.stringify(name)}, () => {\n${body}\n});\n`);
  }
  return root;
}

function run(root, args, extraEnv = {}) {
  const env = slotEnv(slotDir, { TMPDIR: childTmp, TMP: childTmp, TEMP: childTmp, CT_RUN_TESTS_REPO_ROOT: root, ...extraEnv });
  delete env.CI;
  // A CT_RUN_TESTS_PLATFORM exported in the caller's shell would flip every darwin-arm case; only extraEnv may set it.
  if (!('CT_RUN_TESTS_PLATFORM' in extraEnv)) delete env.CT_RUN_TESTS_PLATFORM;
  return spawnSync(process.execPath, [RUNNER, ...args], { cwd: root, env, encoding: 'utf8', timeout: 120000, killSignal: 'SIGKILL' });
}

const count = (text, needle) => text.split(needle).length - 1;
const ran = (root, marker) => fs.existsSync(path.join(root, 'marker', marker));
const noTestOutput = (r) => assert.ok(!/TAP version|# tests/.test(r.stdout), r.stdout);

function writeList(lines) {
  const dir = scratchDir('ct-macos-list-', { realpath: true });
  made.push(dir);
  const file = path.join(dir, 'list.txt');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  return file;
}

test("AC3.1: spawned: an ordinary file plus a macOS-only file runs only the ordinary file, prints the left-out line with \"1 macOS-only file\", and exits with the ordinary file's code", () => {
  const root = makeRoot([{ rel: 'a.test.js', name: 'ord-case' }, { rel: 'b.macos.test.js', name: 'mac-case' }]);
  const r = run(root, ['tests/a.test.js', 'tests/b.macos.test.js']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /ord-case/);
  assert.doesNotMatch(r.stdout, /mac-case/);
  assert.strictEqual(count(r.stderr, LEFT_1), 1, r.stderr);
  const failing = makeRoot([{ rel: 'a.test.js', name: 'ord-case', fail: true }, { rel: 'b.macos.test.js', name: 'mac-case' }]);
  const f = run(failing, ['tests/a.test.js', 'tests/b.macos.test.js']);
  assert.strictEqual(f.status, 1, f.stderr + f.stdout);
  assert.strictEqual(count(f.stderr, LEFT_1), 1, f.stderr);
});

test('AC5.1: spawned: a macOS-only file named alone runs it on darwin and prints nothing-to-run with exit 0 elsewhere', () => {
  const root = makeRoot([{ rel: 'b.macos.test.js', name: 'mac-case' }]);
  const r = run(root, ['tests/b.macos.test.js']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  if (DARWIN) {
    assert.match(r.stdout, /mac-case/);
    assert.ok(!r.stderr.includes(NOTHING_TO_RUN_LINE), r.stderr);
  } else {
    assert.ok(r.stderr.includes(NOTHING_TO_RUN_LINE), r.stderr);
    assert.doesNotMatch(r.stdout, /mac-case/);
    noTestOutput(r);
  }
});

test('AC2.1: spawned: a macOS-only file named alone, with CT_RUN_TESTS_PLATFORM=linux, prints the nothing-to-run line, starts no child and exits 0, on every host', () => {
  const root = makeRoot([{ rel: 'b.macos.test.js', name: 'mac-case', marker: 'mac' }]);
  const r = run(root, ['tests/b.macos.test.js'], { CT_RUN_TESTS_PLATFORM: 'linux' });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.ok(!ran(root, 'mac'));
  noTestOutput(r);
  assert.ok(r.stderr.includes(NOTHING_TO_RUN_LINE), r.stderr);
});

test('spawned: a --files-from list holding only macOS-only files prints the left-out line, starts no child and exits 0, on every platform', () => {
  const root = makeRoot([{ rel: 'b.macos.test.js', name: 'b-case', marker: 'b' }, { rel: 'c.macos.test.js', name: 'c-case', marker: 'c' }]);
  const list = writeList(['tests/b.macos.test.js', 'tests/c.macos.test.js']);
  for (const extra of [{}, { CT_RUN_TESTS_PLATFORM: 'darwin' }]) {
    const r = run(root, ['--files-from', list], extra);
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.strictEqual(count(r.stderr, LEFT_2), 1, r.stderr);
    assert.ok(!ran(root, 'b') && !ran(root, 'c'));
    noTestOutput(r);
    assert.doesNotMatch(r.stderr, /found zero/);
  }
});

test('spawned: a --files-from list of one ordinary and one macOS-only file runs the ordinary file and prints the left-out line with "1 macOS-only file"', () => {
  const root = makeRoot([{ rel: 'a.test.js', name: 'ord-case' }, { rel: 'b.macos.test.js', name: 'mac-case' }]);
  const list = writeList(['tests/a.test.js', 'tests/b.macos.test.js']);
  const r = run(root, ['--files-from', list]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /ord-case/);
  assert.doesNotMatch(r.stdout, /mac-case/);
  assert.strictEqual(count(r.stderr, LEFT_1), 1, r.stderr);
});

test('AC4.1: spawned: --full over a fixture tree passes no *.macos.test.js file to node --test and prints the left-out line with the count', () => {
  const root = makeRoot([
    { rel: 'a.test.js', name: 'ord-one' }, { rel: 'sub/b.test.js', name: 'ord-two' },
    { rel: 'c.macos.test.js', name: 'mac-one' }, { rel: 'sub/d.macos.test.js', name: 'mac-two' },
  ]);
  const r = run(root, ['--full']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /ord-one/);
  assert.match(r.stdout, /ord-two/);
  assert.doesNotMatch(r.stdout, /mac-one|mac-two/);
  assert.strictEqual(count(r.stderr, LEFT_2), 1, r.stderr);
});

test('AC1.1 AC1.2: spawned: --macos runs exactly the *.macos.test.js files and exits with their code', () => {
  const root = makeRoot([
    { rel: 'a.test.js', name: 'ord-case' }, { rel: 'b.macos.test.js', name: 'mac-one' }, { rel: 'c.macos.test.js', name: 'mac-two', fail: true },
  ]);
  const r = run(root, ['--macos']);
  if (DARWIN) {
    assert.strictEqual(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stdout, /mac-one/);
    assert.match(r.stdout, /mac-two/);
    assert.doesNotMatch(r.stdout, /ord-case/);
  } else {
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.ok(r.stderr.includes(NOTHING_TO_RUN_LINE), r.stderr);
    noTestOutput(r);
  }
});

test('--macos on darwin over a fixture tree with no *.macos.test.js file refuses with exit 1 and "found zero *.macos.test.js files"', () => {
  const root = makeRoot([{ rel: 'a.test.js', name: 'ord-case' }]);
  const r = run(root, ['--macos']);
  if (DARWIN) {
    assert.strictEqual(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /found zero \*\.macos\.test\.js files/);
  } else {
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.ok(r.stderr.includes(NOTHING_TO_RUN_LINE), r.stderr);
  }
});

test('AC2.1: spawned: --macos with CT_RUN_TESTS_PLATFORM=linux over a fixture tree holding macOS-only files starts no node --test child, prints the nothing-to-run line and exits 0, on every host', () => {
  const root = makeRoot([{ rel: 'a.test.js', name: 'ord-case', marker: 'ord' }, { rel: 'b.macos.test.js', name: 'mac-case', marker: 'mac' }]);
  const r = run(root, ['--macos'], { CT_RUN_TESTS_PLATFORM: 'linux' });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.ok(!ran(root, 'ord') && !ran(root, 'mac'));
  noTestOutput(r);
  assert.ok(r.stderr.includes(NOTHING_TO_RUN_LINE), r.stderr);
});

test('spawned: --macos with --exclude-from is refused with exit 1 and the no-other-operands usage error', () => {
  const root = makeRoot([{ rel: 'a.test.js', name: 'ord-case' }, { rel: 'b.macos.test.js', name: 'mac-case', marker: 'mac' }]);
  const list = writeList(['tests/a.test.js']);
  const r = run(root, ['--macos', '--exclude-from', list]);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /--macos takes no other operands/);
  assert.ok(!ran(root, 'mac'));
});

test('spawned: the macOS rule runs before --exclude-from, so the left-out count sees the whole set', () => {
  const root = makeRoot([
    { rel: 'a.test.js', name: 'ord-one' }, { rel: 'b.test.js', name: 'ord-two' },
    { rel: 'c.macos.test.js', name: 'mac-one' }, { rel: 'd.macos.test.js', name: 'mac-two' },
  ]);
  const list = writeList(['tests/a.test.js', 'tests/c.macos.test.js']);
  const r = run(root, ['--full', '--exclude-from', list]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.strictEqual(count(r.stderr, LEFT_2), 1, r.stderr);
  assert.match(r.stderr, /--exclude-from .* left out 1 of 2 test files/);
  assert.match(r.stdout, /ord-two/);
  assert.doesNotMatch(r.stdout, /ord-one|mac-one|mac-two/);
});

test('buildTestArgs with roots null on win32 passes the explicit macOS-only list and no glob', () => {
  const args = buildTestArgs(['tests/b.macos.test.js'], null, { platform: 'win32', nodeMajor: 22, concurrency: 2 });
  assert.deepStrictEqual(args.slice(-1), ['tests/b.macos.test.js']);
  assert.ok(!args.some((a) => a.includes('**')));
});

test('leftOutAfterFallback names the first verdict\'s count without a fallback and the full set\'s count after one', () => {
  assert.strictEqual(leftOutAfterFallback({ firstLeft: 2, fellBack: false, fullLeft: 0 }), 2);
  assert.strictEqual(leftOutAfterFallback({ firstLeft: 1, fellBack: true, fullLeft: 5 }), 5);
  assert.strictEqual(leftOutAfterFallback({ firstLeft: 0, fellBack: true, fullLeft: 3 }), 3);
  assert.strictEqual(leftOutAfterFallback({ firstLeft: 0, fellBack: false, fullLeft: 0 }), 0);
});

test('impact selection treats a never-traced *.macos.test.js as untraced and the declared impact globs match it', () => {
  const read = readDeclaration(path.join(__dirname, '..', '.claude-tweaks', 'verify-scope.json'));
  assert.strictEqual(read.ok, true);
  const patterns = read.decl.impact.tests.map((g) => globToRegExp(g));
  assert.ok(patterns.some((re) => re.test('tests/lib.macos.test.js')), 'a declared impact.tests glob matches a macOS-only file');
  const map = { tests: { 'tests/a.test.js': { f: ['plugin/bin/x.js'] } } };
  const isTestFile = (p) => patterns.some((re) => re.test(p));
  const sel = selectImpactTests({ map, changed: [], headTests: ['tests/a.test.js', 'tests/b.macos.test.js'], isTestFile });
  assert.deepStrictEqual(sel.untracedTests, ['tests/b.macos.test.js']);
});
