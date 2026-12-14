'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const engine = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const fixRun = require(path.join(engine, 'fix-run'));
const { pathScrubber } = require(path.join(engine, 'item-state'));

const CARD = { tests: {
  affected: 'npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt',
  baseline: 'npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt',
} };
const HEAD = '4be0c11aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const made = [];
const scratch = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; };
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const MARKER = '<!-- engine-fix-run claude-tweaks#45 4be0c11 -->';

function workDir(files = ['tests/bin-lib/run-liveness.test.js', 'tests/bin-lib/ps-tree.test.js']) {
  const dir = scratch('fix-run-');
  fs.mkdirSync(path.join(dir, 'tests', 'bin-lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tests', 'loopback-suites.txt'), '# loopback\n\ntests/bin-lib/listens.test.js\n');
  fs.writeFileSync(path.join(dir, 'tests', 'sandbox-refused-suites.txt'), '# refused\ntests/bin-lib/ps-refused.test.js\n');
  for (const f of files) fs.writeFileSync(path.join(dir, f), '');
  return dir;
}
const failing = (...ids) => ({ failure: 'tests', tests: ids.map((id, i) => 'not ok ' + (i + 1) + ' - ' + id) });
const row = (extra) => ({ issue: 44, pr: 45, head: HEAD, outcome: 'failed', notRun: [], at: '2026-12-14T08:00:00.000Z', failing: [], n: 11, k: 0, install: false, detail: '', ...extra });
const opts = { repoName: 'claude-tweaks', scrub: (text) => text };

test('AC8.1: the command is tests.affected followed by the failing test files', () => {
  const dir = workDir();
  const r = fixRun.commandFor(CARD, failing('tests/bin-lib/run-liveness.test.js › a', 'tests/bin-lib/ps-tree.test.js › b'), dir);
  assert.deepStrictEqual(r, {
    command: 'npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt tests/bin-lib/run-liveness.test.js tests/bin-lib/ps-tree.test.js',
    notRun: [], whole: false,
  });
});

test('AC8.2: with failure install the command is the card\'s base command alone', () => {
  const r = fixRun.commandFor(CARD, { failure: 'install', tests: [], installTail: ['npm ERR!'] }, workDir());
  assert.deepStrictEqual(r, { command: CARD.tests.baseline, notRun: [], whole: true });
});

test('failing lines that name no file run the card\'s base command whole', () => {
  const r = fixRun.commandFor(CARD, { failure: 'tests', tests: ['not ok 1 - inner fails', '✖ inner fails (0.65ms)'] }, workDir());
  assert.deepStrictEqual(r, { command: CARD.tests.baseline, notRun: [], whole: true });
});

test('AC11.1: a file starting with -, holding .., or absent at the head is not passed and is listed as not run', () => {
  const dir = workDir(['tests/bin-lib/run-liveness.test.js', 'tests/bin-lib/with space.test.js', 'tests/bin-lib/real.test.js']);
  fs.symlinkSync(path.join(dir, 'tests', 'bin-lib', 'real.test.js'), path.join(dir, 'tests', 'bin-lib', 'linked.test.js'));
  const r = fixRun.commandFor(CARD, failing(
    'tests/bin-lib/run-liveness.test.js › ok', '-x/dash.test.js › a', 'tests/../etc/up.test.js › b', 'tests/bin-lib/gone.test.js › c',
    'tests/bin-lib/linked.test.js › d',
  ), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/run-liveness.test.js'));
  assert.deepStrictEqual(r.notRun, ['-x/dash.test.js', 'tests/../etc/up.test.js', 'tests/bin-lib/gone.test.js', 'tests/bin-lib/linked.test.js']);
  assert.ok(!r.command.includes('-x/dash'));
});

test('AC11.1: a present file whose operand holds a .. segment is refused by that rule alone', () => {
  const dir = workDir(['tests/bin-lib/run-liveness.test.js']);
  const dotted = 'tests/bin-lib/../bin-lib/run-liveness.test.js';
  assert.ok(fs.lstatSync(path.join(dir, dotted)).isFile());
  const r = fixRun.commandFor(CARD, failing(dotted + ' › a', 'tests/bin-lib/run-liveness.test.js › b'), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/run-liveness.test.js'));
  assert.ok(!r.command.includes('..'));
  assert.deepStrictEqual(r.notRun, [dotted]);
});

test('AC11.1: a present file whose operand starts with - is refused by that rule alone', () => {
  const dir = workDir(['tests/bin-lib/run-liveness.test.js']);
  fs.mkdirSync(path.join(dir, '-x'));
  fs.writeFileSync(path.join(dir, '-x', 'dash.test.js'), '');
  const r = fixRun.commandFor(CARD, failing('-x/dash.test.js › a', 'tests/bin-lib/run-liveness.test.js › b'), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/run-liveness.test.js'));
  assert.ok(!r.command.includes('-x/dash'));
  assert.deepStrictEqual(r.notRun, ['-x/dash.test.js']);
});

test('a name with a space is never passed: keyFiles reads only its leading token, which is no test file', () => {
  const dir = workDir(['tests/bin-lib/with space.test.js']);
  const r = fixRun.chooseFiles(failing('tests/bin-lib/with space.test.js › a'), dir, new Set());
  assert.deepStrictEqual(r.files, []);
});

test('a file an --exclude-from list names is not passed and is listed as not run', () => {
  const dir = workDir(['tests/bin-lib/ps-refused.test.js', 'tests/bin-lib/ps-tree.test.js']);
  const r = fixRun.commandFor(CARD, failing('tests/bin-lib/ps-refused.test.js › a', 'tests/bin-lib/ps-tree.test.js › b'), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/ps-tree.test.js'));
  assert.deepStrictEqual(r.notRun, ['tests/bin-lib/ps-refused.test.js']);
  const none = fixRun.commandFor(CARD, failing('tests/bin-lib/ps-refused.test.js › a'), dir);
  assert.deepStrictEqual(none, { command: null, notRun: ['tests/bin-lib/ps-refused.test.js'], whole: false });
});

test('an unreadable --exclude-from list throws', () => {
  const dir = workDir();
  fs.rmSync(path.join(dir, 'tests', 'loopback-suites.txt'));
  assert.throws(() => fixRun.commandFor(CARD, failing('tests/bin-lib/ps-tree.test.js › b'), dir), /the exclude list tests\/loopback-suites\.txt cannot be read/);
  assert.throws(() => fixRun.excludedFiles({ tests: { affected: 'x --exclude-from ../outside.txt' } }, dir), /cannot be read/);
});

test('AC1.1: all pass reads exactly "On the engine\'s machine at 4be0c11: the 11 tests pass" before the marker', () => {
  const text = fixRun.commentOf(row({ outcome: 'passed' }), opts);
  assert.strictEqual(text, 'On the engine\'s machine at 4be0c11: the 11 tests pass\n\n' + MARKER);
});

test('AC2.1: some still fail: first line, one line per failing test with its first failure line, at most 10 then "... 2 more", scrubbed', () => {
  const dir = scratch('fix-run-dir-');
  const home = os.homedir();
  const lines = Array.from({ length: 12 }, (_, i) => 'not ok ' + (i + 1) + ' - ' + (i === 0 ? dir + '/x' : i === 1 ? home + '/y' : 'tests/t' + i + '.test.js › c'));
  const text = fixRun.commentOf(row({ failing: lines, k: 12, n: 12 }), { ...opts, scrub: pathScrubber(dir) });
  const out = text.split('\n');
  assert.strictEqual(out[0], 'On the engine\'s machine at 4be0c11: 12 of the 12 tests still fail');
  assert.strictEqual(out.filter((l) => l.startsWith('  `')).length, 10);
  assert.strictEqual(out[11], '  ... 2 more');
  assert.ok(text.includes('<engine folder>'));
  assert.ok(text.includes('~'));
  assert.ok(!text.includes(dir) && !text.includes(home));
  assert.strictEqual(out[out.length - 1], MARKER);
});

test('a failing line carries its first failure line', () => {
  const sep = ' '.repeat(8);
  const text = fixRun.commentOf(row({ failing: ['not ok 1 - tests/a.test.js › x' + sep + 'ps: operation not permitted'], k: 1 }), opts);
  assert.ok(text.includes('  `tests/a.test.js › x' + sep + 'ps: operation not permitted`'));
});

test('AC3.1: could not be run: first line and the Test step\'s one-line detail', () => {
  const text = fixRun.commentOf(row({ outcome: 'setup', detail: 'no test command to run' }), opts);
  assert.strictEqual(text, 'On the engine\'s machine at 4be0c11: the tests could not be run\n  `no test command to run`\n\n' + MARKER);
});

test('a setup detail is scrubbed of the engine folder, redacted and cut', () => {
  const dir = scratch('fix-run-dir-');
  const text = fixRun.commentOf(row({ outcome: 'setup', detail: 'cannot write ' + dir + '/x ' + 'y'.repeat(400) }), { ...opts, scrub: pathScrubber(dir) });
  assert.ok(text.includes('<engine folder>') && !text.includes(dir));
  assert.ok(text.split('\n')[1].length < 330);
});

test('a passed run with a file left out is the failing form with its not-run line', () => {
  const text = fixRun.commentOf(row({ outcome: 'passed', k: 0, notRun: ['tests/bin-lib/ps-refused.test.js'] }), opts);
  assert.strictEqual(text, 'On the engine\'s machine at 4be0c11: 0 of the 11 tests still fail\n  not run here: `tests/bin-lib/ps-refused.test.js`\n\n' + MARKER);
});

test('install forms: passes, still fails with its last line redacted, passes with tests failing', () => {
  assert.strictEqual(fixRun.commentOf(row({ install: true, outcome: 'passed', n: 1 }), opts).split('\n')[0], 'On the engine\'s machine at 4be0c11: the install step and the tests pass');
  const failed = fixRun.commentOf(row({ install: true, outcome: 'failed', detail: 'token ghp_' + 'a'.repeat(36) + ' refused' }), opts).split('\n');
  assert.strictEqual(failed[0], 'On the engine\'s machine at 4be0c11: the install step still fails');
  assert.ok(!failed[1].includes('ghp_' + 'a'.repeat(36)));
  const tests = fixRun.commentOf(row({ install: true, outcome: 'failed', failing: ['not ok 1 - tests/a.test.js › x'], k: 1 }), opts).split('\n');
  assert.strictEqual(tests[0], 'On the engine\'s machine at 4be0c11: the install step passes and the tests fail');
  assert.strictEqual(tests[1], '  `tests/a.test.js › x`');
});

test('every comment ends with the marker, and a run still going has no comment', () => {
  for (const outcome of ['passed', 'failed', 'setup']) {
    assert.strictEqual(fixRun.commentOf(row({ outcome, detail: 'd' }), opts).split('\n').pop(), MARKER);
  }
  assert.strictEqual(fixRun.markerOf('claude-tweaks', 45, HEAD), MARKER);
  assert.throws(() => fixRun.commentOf(row({ outcome: 'running' }), opts), TypeError);
});

test('countAgain counts each issue id once, whatever the runner\'s marker and duration', () => {
  const issue = ['not ok 1 - tests/a.test.js › x', 'not ok 2 - tests/b.test.js › y', 'not ok 3 - tests/c.test.js › z'];
  const run = ['✖ tests/a.test.js › x (0.5ms)', 'not ok 7 - tests/a.test.js › x', 'not ok 8 - tests/b.test.js › y # TODO later', 'not ok 9 - tests/other.test.js › w'];
  assert.strictEqual(fixRun.countAgain(issue, run), 2);
  assert.strictEqual(fixRun.countAgain(issue, []), 0);
});

test('a comment cannot be composed without a scrubber', () => {
  assert.throws(() => fixRun.commentOf(row({ outcome: 'passed' }), { repoName: 'claude-tweaks' }), TypeError);
  assert.throws(() => fixRun.commentOf(row({ outcome: 'passed' }), { repoName: 'claude-tweaks', scrub: 'no' }), TypeError);
});

test('a file under a directory that links outside the checkout is not passed and is listed as not run', () => {
  const dir = workDir();
  const outside = scratch('fix-run-out-');
  fs.writeFileSync(path.join(outside, 'x.test.js'), '');
  fs.symlinkSync(outside, path.join(dir, 'tests', 'linkdir'));
  const r = fixRun.commandFor(CARD, failing('tests/linkdir/x.test.js › a', 'tests/bin-lib/ps-tree.test.js › b'), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/ps-tree.test.js'));
  assert.deepStrictEqual(r.notRun, ['tests/linkdir/x.test.js']);
});

test('one long failing line is cut so it cannot inflate the comment', () => {
  const sep = ' '.repeat(8);
  const text = fixRun.commentOf(row({ failing: ['not ok 1 - tests/a.test.js › x' + sep + 'z'.repeat(2000)], k: 1 }), opts);
  assert.ok(text.split('\n')[1].length <= 310);
  assert.ok(text.split('\n')[1].includes('...'));
});

test('--exclude-from=path is read like --exclude-from path', () => {
  const dir = workDir(['tests/bin-lib/ps-refused.test.js', 'tests/bin-lib/ps-tree.test.js']);
  const card = { tests: { affected: 'npm test -- --exclude-from=tests/sandbox-refused-suites.txt' } };
  assert.deepStrictEqual([...fixRun.excludedFiles(card, dir)], ['tests/bin-lib/ps-refused.test.js']);
  const r = fixRun.commandFor(card, failing('tests/bin-lib/ps-refused.test.js › a', 'tests/bin-lib/ps-tree.test.js › b'), dir);
  assert.deepStrictEqual(r.notRun, ['tests/bin-lib/ps-refused.test.js']);
  assert.throws(() => fixRun.excludedFiles({ tests: { affected: 'x --exclude-from=tests/none.txt' } }, dir), /cannot be read/);
});

test('base-issue exports nameOf', () => {
  assert.strictEqual(require(path.join(engine, 'base-issue')).nameOf('thn-inc/claude-tweaks'), 'claude-tweaks');
});
