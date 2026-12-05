// tests/run-tests-exclude.test.js
//
// #6453: `tools/run-tests.js --exclude-from <list>` leaves the listed test files out of whatever file set
// the run would otherwise run — impact-selected, whole (roots, `--full`), `--files-from`, file operands, a
// shard. The engine runs this repository's test command as `npm test -- --exclude-from <list>`, so the flag
// has to reach every mode. The pure helpers are tested directly; the spawn tests run the real runner over two
// tiny fixture test files in a directory under the checkout root (a file operand must be inside the checkout,
// and the directory sits outside the suite's own roots, so a real run never walks it).
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { slotEnv } = require('./helpers/suite-slot-env');
const { scratchDir, removeScratchDir } = require('./helpers/tmp-dir');

const ROOT = path.join(__dirname, '..');
const RUNNER = path.join(ROOT, 'tools', 'run-tests.js');
const {
  extractRunFlags, resolveRunMode, applyExclusion, readExcludeList, excludeRunFiles, testArgRoots, buildTestArgs,
  applyDefaultSelection, excludingArgsTooLong, WIN32_COMMAND_LINE_MAX,
} = require(RUNNER);

test('--exclude-from= with an empty value needs a value, like the space form', () => {
  assert.throws(() => extractRunFlags(['--exclude-from=']), /--exclude-from needs a value/);
});

test('--exclude-from=<v> is accepted like --shard=<v>', () => {
  assert.deepStrictEqual(
    extractRunFlags(['--exclude-from=l.txt', 'tests']),
    { rest: ['tests'], shard: null, recordDurations: null, full: false, excludeFrom: ['l.txt'], macos: false },
  );
});

test('--exclude-from is repeatable: the lists come back in the order given, in either flag form', () => {
  assert.deepStrictEqual(extractRunFlags(['--exclude-from', 'a.txt', '--exclude-from=b.txt']).excludeFrom, ['a.txt', 'b.txt']);
  assert.deepStrictEqual(extractRunFlags(['--exclude-from=b.txt', 'tests', '--exclude-from', 'a.txt']).excludeFrom, ['b.txt', 'a.txt']);
  assert.strictEqual(extractRunFlags(['tests']).excludeFrom, null);
  assert.throws(() => extractRunFlags(['--exclude-from', 'a.txt', '--exclude-from=']), /--exclude-from needs a value/);
  assert.throws(() => extractRunFlags(['--exclude-from', 'a.txt', '--exclude-from']), /--exclude-from needs a value/);
});

test('win32 whole-suite excluding run: a 1534-file command line is refused with the reason, never run as the full suite', () => {
  const files = Array.from({ length: 1534 }, (_, i) => `tests/some-long-suite-name-${i}.test.js`);
  const args = buildTestArgs(files, testArgRoots({ roots: ['tests'], shard: null, excluding: true }), { platform: 'win32', nodeMajor: 22, concurrency: 1 });
  const refusal = excludingArgsTooLong('node', args, { platform: 'win32', excludeFrom: 'l.txt' });
  assert.match(refusal, /^--exclude-from l\.txt: a 1534-file subset needs a \d+-character command line, over the Windows limit of 32767; /);
  assert.ok(refusal.includes(String(WIN32_COMMAND_LINE_MAX)));
  assert.match(refusal, /node --test cannot exclude files from root globs, and the engine runs test commands only on darwin \(plugin\/bin\/lib\/engine\/sandbox\.js PROBED_PLATFORMS\), so Windows is never its platform — an excluding run on Windows needs a smaller set \(file operands or --files-from\)$/);
  assert.ok(!refusal.includes('\n'), 'one line');
});

test('darwin excluding run: the same long argument list is not refused', () => {
  const files = Array.from({ length: 1534 }, (_, i) => `tests/some-long-suite-name-${i}.test.js`);
  const args = buildTestArgs(files, null, { platform: 'darwin', nodeMajor: 22, concurrency: 1 });
  assert.strictEqual(excludingArgsTooLong('node', args, { platform: 'darwin', excludeFrom: 'l.txt' }), null);
  assert.strictEqual(excludingArgsTooLong('node', ['--test', 'tests/a.test.js'], { platform: 'win32', excludeFrom: 'l.txt' }), null);
});

test('AC3.1 mode-unchanged: --exclude-from is a run flag and leaves the run mode alone', () => {
  const flags = extractRunFlags(['--exclude-from', 'l.txt']);
  assert.deepStrictEqual(flags, { rest: [], shard: null, recordDurations: null, full: false, excludeFrom: ['l.txt'], macos: false });
  assert.strictEqual(resolveRunMode({ ...flags, env: {} }), 'select');
  assert.throws(() => extractRunFlags(['--exclude-from']), /--exclude-from needs a value/);
});

test('AC3.1: applyExclusion drops every listed file and counts them', () => {
  const files = ['tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js'];
  assert.deepStrictEqual(applyExclusion(files, ['tests/b.test.js']), { files: ['tests/a.test.js', 'tests/c.test.js'], left: 1 });
  assert.deepStrictEqual(applyExclusion(files, ['tests/zzz.test.js']), { files, left: 0 });
});

test('AC3.1 win32: a backslash list entry matches a posix file path', () => {
  assert.strictEqual(applyExclusion(['tests/a.test.js'], ['tests\\a.test.js']).left, 1);
  assert.strictEqual(applyExclusion(['tests\\a.test.js'], ['tests/a.test.js']).left, 1);
});

test('AC3.1: a ./-prefixed or absolute operand for a listed file is left out and counted', () => {
  const listed = ['tests/b.test.js'];
  const dotted = applyExclusion(['./tests/a.test.js', './tests/b.test.js'], listed);
  assert.deepStrictEqual(dotted, { files: ['./tests/a.test.js'], left: 1 });
  const abs = path.join(ROOT, 'tests', 'b.test.js');
  assert.deepStrictEqual(applyExclusion([abs], listed), { files: [], left: 1 });
});

test('AC4.1: readExcludeList refuses a missing, non-test or out-of-checkout entry, naming it', () => {
  const missing = (e) => e !== 'tests/missing.test.js';
  assert.throws(() => readExcludeList('tests/missing.test.js\n', { exists: () => false }), /"tests\/missing\.test\.js"/);
  assert.throws(() => readExcludeList('tests/a.js\n', { exists: () => true }), /"tests\/a\.js" is not a \*\.test\.js file/);
  assert.throws(() => readExcludeList('../out/a.test.js\n', { exists: () => true }), /"\.\.\/out\/a\.test\.js" is not a repo-relative path/);
  assert.throws(() => readExcludeList('tests/ok.test.js\ntests/missing.test.js\n', { exists: missing }), /"tests\/missing\.test\.js"/);
});

test('crlf-list: comments, blank lines and CRLF endings read like the LF list', () => {
  assert.deepStrictEqual(readExcludeList('# why\r\ntests/a.test.js\r\n\r\n', { exists: () => true }), ['tests/a.test.js']);
  assert.deepStrictEqual(readExcludeList('  # indented comment\n# x.js\ntests/a.test.js\n', { exists: () => true }), ['tests/a.test.js']);
  assert.throws(() => readExcludeList('# only a comment\n', { exists: () => true }), /names no test files/);
});

test('AC3.3: excludeRunFiles is a no-op with no list', () => {
  const lines = [];
  const out = excludeRunFiles({ files: ['x.test.js'], excludeFrom: null, readList: () => { throw new Error('read'); }, log: (l) => lines.push(l) });
  assert.deepStrictEqual(out, { files: ['x.test.js'], empty: false });
  assert.deepStrictEqual(lines, []);
});

test('excludeRunFiles: reports the count, flags an empty remainder, and lets a list error propagate', () => {
  const lines = [];
  const log = (l) => lines.push(l);
  const all = excludeRunFiles({ files: ['a.test.js'], excludeFrom: 'l.txt', readList: () => ['a.test.js'], log });
  assert.deepStrictEqual(all, { files: [], empty: true });
  assert.deepStrictEqual(lines, ['run-tests.js: --exclude-from l.txt left out 1 of 1 test files — nothing left to run']);
  assert.throws(() => excludeRunFiles({ files: ['a.test.js'], excludeFrom: 'l.txt', readList: () => { throw new Error('boom'); }, log }), /boom/);
});

test('AC3.1 AC3.2 impact-selected mode: a selected subset passes through the same exclusion step', () => {
  const lines = [];
  const log = (l) => lines.push(l);
  const subset = applyDefaultSelection({
    select: () => ({ files: ['tests/a.test.js', 'tests/b.test.js'], reason: null, base: 'a'.repeat(40), total: 9, otherSuites: [] }),
    log,
    exit: () => { throw new Error('exit'); },
  });
  lines.length = 0;
  const out = excludeRunFiles({ files: subset, excludeFrom: 'l.txt', readList: () => ['tests/b.test.js'], log });
  assert.deepStrictEqual(out.files, ['tests/a.test.js']);
  assert.strictEqual(out.empty, false);
  assert.deepStrictEqual(lines, ['run-tests.js: --exclude-from l.txt left out 1 of 2 test files']);
});

test('win32-whole-run-passes-explicit-list', () => {
  const opts = { platform: 'win32', nodeMajor: 22, concurrency: 1 };
  assert.strictEqual(testArgRoots({ roots: ['tests'], shard: null, excluding: true }), null);
  assert.strictEqual(testArgRoots({ roots: ['tests'], shard: { index: 1, total: 2 }, excluding: false }), null);
  assert.deepStrictEqual(testArgRoots({ roots: ['tests'], shard: null, excluding: false }), ['tests']);
  const args = buildTestArgs(['tests/a.test.js'], testArgRoots({ roots: ['tests'], shard: null, excluding: true }), opts);
  assert.strictEqual(args[args.length - 1], 'tests/a.test.js');
  assert.ok(!args.some((a) => a.includes('**')), `no root glob in ${JSON.stringify(args)}`);
  // Without the exclusion the same whole run on win32 passes the root globs, which is what an excluding run must avoid.
  const globbed = buildTestArgs(['tests/a.test.js'], testArgRoots({ roots: ['tests'], shard: null, excluding: false }), opts);
  assert.ok(globbed.some((a) => a.includes('**')), `root glob expected in ${JSON.stringify(globbed)}`);
});

// --- real runs ---------------------------------------------------------------------------------------

let fixtureRoot;
let fixtureDir;
let fixtureRel;
let slotDir;
let listDir;
let childTmp;

before(() => {
  childTmp = scratchDir('ct-exclude-childtmp-');
  fixtureRoot = scratchDir('ct-exclude-root-', { realpath: true });
  fixtureDir = scratchDir('.ct-exclude-fixture-', { parent: fixtureRoot, realpath: true });
  fixtureRel = path.basename(fixtureDir);
  for (const [file, name] of [['keep.test.js', 'fixture-kept-case'], ['drop.test.js', 'fixture-dropped-case'], ['drop2.test.js', 'fixture-dropped-two-case']]) {
    fs.writeFileSync(
      path.join(fixtureDir, file),
      `'use strict';\nrequire('node:test').test(${JSON.stringify(name)}, () => {});\n`,
    );
  }
  slotDir = scratchDir('ct-exclude-slots-');
  listDir = scratchDir('ct-exclude-lists-');
});

after(() => {
  for (const dir of [fixtureDir, fixtureRoot, slotDir, listDir, childTmp]) if (dir) removeScratchDir(dir);
});

const posix = (rel) => rel.split(path.sep).join('/');
const fixtureFile = (name) => posix(path.join(fixtureRel, name));

function writeList(name, lines) {
  const file = path.join(listDir, name);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  return file;
}

// The runner's own env contract (suite-slot-test-env): HELD and the slot-count knobs stripped, a private
// slot dir, and CI cleared so a bare run could never fall into the impact path by accident. The child gets a
// private TMPDIR too: the runner leaves its `ct-test-runs` entry in the TMPDIR it ran under, and the parent's
// would collect one per spawn (and trip the runner's own leftover-entries warning).
function run(args) {
  const env = slotEnv(slotDir, { TMPDIR: childTmp, TMP: childTmp, TEMP: childTmp, CT_RUN_TESTS_REPO_ROOT: fixtureRoot });
  delete env.CI;
  return spawnSync(process.execPath, [RUNNER, ...args], { cwd: fixtureRoot, env, encoding: 'utf8', timeout: 120000, killSignal: 'SIGKILL' });
}

const excludeLines = (stderr) => stderr.split('\n').filter((l) => /--exclude-from .* left out/.test(l));

test('AC3.2 AC3.3 AC3.1: a real run with file operands leaves the listed file out', () => {
  const list = writeList('operands.txt', ['# fixture', fixtureFile('drop.test.js')]);
  const r = run(['--exclude-from', list, fixtureFile('keep.test.js'), fixtureFile('drop.test.js')]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /fixture-kept-case/);
  assert.doesNotMatch(r.stdout, /fixture-dropped-case/);
  assert.strictEqual(excludeLines(r.stderr).length, 1, r.stderr);
  assert.match(excludeLines(r.stderr)[0], /--exclude-from .* left out 1 of 2 test files/);
});

test('AC3.2 AC3.3 AC3.1: a real run with --files-from leaves the listed file out', () => {
  const subset = writeList('subset.txt', [fixtureFile('keep.test.js'), fixtureFile('drop.test.js')]);
  const list = writeList('from.txt', [fixtureFile('drop.test.js')]);
  const r = run(['--files-from', subset, '--exclude-from', list]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /fixture-kept-case/);
  assert.doesNotMatch(r.stdout, /fixture-dropped-case/);
  assert.strictEqual(excludeLines(r.stderr).length, 1, r.stderr);
  assert.match(excludeLines(r.stderr)[0], /--exclude-from .* left out 1 of 2 test files/);
});

test('AC3.1 AC3.2 whole mode: a root-operand run over a fixture directory leaves the listed file out', () => {
  const list = writeList('whole.txt', [fixtureFile('drop.test.js')]);
  const r = run(['--exclude-from', list, fixtureRel]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /fixture-kept-case/);
  assert.doesNotMatch(r.stdout, /fixture-dropped-case/);
  assert.strictEqual(excludeLines(r.stderr).length, 1, r.stderr);
  assert.match(excludeLines(r.stderr)[0], /left out 1 of 3 test files/);
});

test('AC4.1: a bad list exits 1 before any test runs', () => {
  const list = writeList('bad.txt', ['tests/does-not-exist.test.js']);
  const r = run(['--exclude-from', list, fixtureFile('keep.test.js')]);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /tests\/does-not-exist\.test\.js/);
  assert.doesNotMatch(r.stdout, /^1\.\.\d+/m);
  assert.doesNotMatch(r.stdout, /fixture-kept-case/);
});

test('two lists: both listed files are left out and one line names both lists', () => {
  const a = writeList('two-a.txt', [fixtureFile('drop.test.js')]);
  const b = writeList('two-b.txt', [fixtureFile('drop2.test.js')]);
  const r = run(['--exclude-from', a, '--exclude-from=' + b, fixtureRel]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /fixture-kept-case/);
  assert.doesNotMatch(r.stdout, /fixture-dropped-case/);
  assert.doesNotMatch(r.stdout, /fixture-dropped-two-case/);
  assert.deepStrictEqual(excludeLines(r.stderr), ['run-tests.js: --exclude-from ' + a + ', ' + b + ' left out 2 of 3 test files']);
});

test('two lists that leave nothing exit 0 without running a test', () => {
  const a = writeList('empty-a.txt', [fixtureFile('drop.test.js')]);
  const b = writeList('empty-b.txt', [fixtureFile('drop2.test.js')]);
  const r = run(['--exclude-from', a, '--exclude-from', b, fixtureFile('drop.test.js'), fixtureFile('drop2.test.js')]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stderr, /left out 2 of 2 test files — nothing left to run/);
  assert.doesNotMatch(r.stdout, /fixture-dropped/);
});

test('a missing second list exits 1 and names that list only', () => {
  const a = writeList('ok-first.txt', [fixtureFile('drop.test.js')]);
  const absent = path.join(listDir, 'absent-second.txt');
  const r = run(['--exclude-from', a, '--exclude-from', absent, fixtureFile('keep.test.js')]);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /--exclude-from .*absent-second\.txt: /);
  assert.doesNotMatch(r.stderr, /ok-first/);
  assert.doesNotMatch(r.stdout, /fixture-kept-case/);
});

test('a bad entry in the second list exits 1 naming that list and the entry', () => {
  const a = writeList('good-first.txt', [fixtureFile('drop.test.js')]);
  const b = writeList('bad-second.txt', ['tests/does-not-exist.test.js']);
  const r = run(['--exclude-from', a, '--exclude-from', b, fixtureFile('keep.test.js')]);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /--exclude-from .*bad-second\.txt: .*"tests\/does-not-exist\.test\.js"/);
  assert.doesNotMatch(r.stderr, /good-first/);
});

test('a single list prints the same one line as before, naming only that list', () => {
  const a = writeList('single.txt', [fixtureFile('drop.test.js')]);
  const r = run(['--exclude-from', a, fixtureFile('keep.test.js'), fixtureFile('drop.test.js')]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.deepStrictEqual(excludeLines(r.stderr), ['run-tests.js: --exclude-from ' + a + ' left out 1 of 2 test files']);
});

test('a broken single list: exit 1, one stderr line naming the list, no test runs', () => {
  const a = writeList('broken-single.txt', ['tests/does-not-exist.test.js']);
  const r = run(['--exclude-from', a, fixtureFile('keep.test.js')]);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.deepStrictEqual(r.stderr.split('\n').filter(Boolean).length, 1, r.stderr);
  assert.ok(r.stderr.startsWith('run-tests.js: --exclude-from ' + a + ': '), r.stderr);
});

test('AC4.1: a missing list file exits 1 naming the list', () => {
  const r = run(['--exclude-from', path.join(listDir, 'absent.txt'), fixtureFile('keep.test.js')]);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /--exclude-from .*absent\.txt/);
});

test('excluded-to-empty: a run whose every file is excluded exits 0 and says so', () => {
  const list = writeList('all.txt', [fixtureFile('drop.test.js')]);
  const r = run(['--exclude-from', list, fixtureFile('drop.test.js')]);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stderr, /left out 1 of 1 test files — nothing left to run/);
  assert.doesNotMatch(r.stdout, /fixture-dropped-case/);
});

test('AC4.1 bare run: a bad list exits 1 naming the entry before impact selection runs', () => {
  const list = writeList('bare-bad.txt', ['tests/does-not-exist.test.js']);
  const r = run(['--exclude-from', list]);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /--exclude-from .*bare-bad\.txt: .*"tests\/does-not-exist\.test\.js"/);
  assert.doesNotMatch(r.stderr, /impact|selected/i);
  assert.doesNotMatch(r.stdout, /^1\.\.\d+/m);
});

test('--record-durations with either of two lists exits 1', () => {
  const a = writeList('rd-a.txt', [fixtureFile('drop.test.js')]);
  const b = writeList('rd-b.txt', [fixtureFile('drop2.test.js')]);
  const out = path.join(listDir, 'durations-two.json');
  for (const args of [['--exclude-from', a, '--exclude-from', b], ['--exclude-from', a, '--record-durations', out, '--exclude-from', b]]) {
    const r = run(args.includes('--record-durations') ? args : [...args, '--record-durations', out]);
    assert.strictEqual(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /--record-durations needs the whole root set, so it cannot be combined with --exclude-from/);
  }
  assert.ok(!fs.existsSync(out), 'no durations file written');
});

test('--record-durations with --exclude-from exits 1: a durations file must cover the whole root set', () => {
  const list = writeList('durations.txt', [fixtureFile('drop.test.js')]);
  const out = path.join(listDir, 'durations.json');
  const r = run(['--exclude-from', list, '--record-durations', out]);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /--record-durations needs the whole root set, so it cannot be combined with --exclude-from/);
  assert.ok(!fs.existsSync(out), 'no durations file written');
  assert.doesNotMatch(r.stdout, /^1\.\.\d+/m);
});

test('zero-files root: an excluding run over a directory with no test files exits 1 before the exclusion step', () => {
  const emptyDir = scratchDir('.ct-exclude-empty-', { parent: fixtureRoot, realpath: true });
  try {
    const list = writeList('zero.txt', [fixtureFile('drop.test.js')]);
    const r = run(['--exclude-from', list, path.basename(emptyDir)]);
    assert.strictEqual(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /found zero/);
    assert.strictEqual(excludeLines(r.stderr).length, 0, r.stderr);
  } finally {
    removeScratchDir(emptyDir);
  }
});
