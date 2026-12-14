'use strict';
// The helpers behind the Test step's base comparison (#6572): the command, the failing lines and the verdict cache.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const bt = require(path.join(LIB, 'base-test'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-bt-')); dirs.push(d); return d; };
const KEY = { repo: 'a/b', base: 'c1', command: 't', version: '1' };
const VERDICT = { outcome: 'failed', lines: ['not ok 1'] };

test('baselineCommand prefers tests.baseline and falls back to tests.affected', () => {
  assert.strictEqual(bt.baselineCommand({ tests: { affected: 'a', baseline: 'b' } }), 'b');
  assert.strictEqual(bt.baselineCommand({ tests: { affected: 'a' } }), 'a');
  assert.strictEqual(bt.baselineCommand({ tests: { affected: 'a', baseline: '' } }), 'a');
});

test('failingLines picks not ok and ✖ lines, trimmed, at most max', () => {
  assert.deepStrictEqual(bt.failingLines('ok 1\nnot ok 2 - x\n  ✖ y (3ms)\nnot ok 4\nnot ok 5\n'), ['not ok 2 - x', '✖ y (3ms)', 'not ok 4']);
  assert.deepStrictEqual(bt.failingLines(''), []);
  assert.deepStrictEqual(bt.failingLines('not okay x\n✖x\nnot ok-1\n  not ok 7\n'), ['not ok 7']);
  assert.deepStrictEqual(bt.failingLines('not ok 1\nnot ok 2\n', 1), ['not ok 1']);
  assert.strictEqual(bt.failingLines(`not ok ${'x'.repeat(400)}`)[0].length, 160);
  // the spec reporter's summary header is not a failing test (a trailing space or indent does not hide it)
  assert.deepStrictEqual(bt.failingLines('✖ failing tests:\n\n  ✖ a test (2ms)\n'), ['✖ a test (2ms)']);
  assert.deepStrictEqual(bt.failingLines('  ✖ failing tests: \n'), []);
  // only that header is skipped: a failing line that merely ends in a colon is kept
  assert.deepStrictEqual(bt.failingLines('not ok 4 - parses key:\n✖ parses key:\n'), ['not ok 4 - parses key:', '✖ parses key:']);
});

// Real runner output (node --test), trimmed of stack lines: TAP with a nested subtest, and the spec reporter's summary.
const TAP = [
  'TAP version 13',
  '# Subtest: tests/a.test.js',
  '    # Subtest: a live pid reads as live',
  '    not ok 1 - a live pid reads as live',
  '      ---',
  '      duration_ms: 0.368583',
  "      location: '/x/tests/a.test.js:3:1'",
  "      failureType: 'testCodeFailure'",
  "      error: 'ps: operation not permitted'",
  "      code: 'ERR_TEST_FAILURE'",
  '      stack: |-',
  '        TestContext.<anonymous> (/x/tests/a.test.js:3:48)',
  '      ...',
  '    # Subtest: equal',
  '    not ok 2 - equal',
  '      ---',
  '      duration_ms: 0.416208',
  "      failureType: 'testCodeFailure'",
  '      error: |-',
  '        Expected values to be strictly equal:',
  '        ',
  '        1 !== 2',
  '        ',
  "      code: 'ERR_ASSERTION'",
  '      ...',
  '    # Subtest: bare',
  '    not ok 3 - bare',
  '      ---',
  '      duration_ms: 0.1',
  '      ...',
  '    1..3',
  'not ok 1 - tests/a.test.js',
  '  ---',
  "  error: '3 subtests failed'",
  '  ...',
].join('\n');
const SPEC = [
  '✖ a live pid reads as live (0.379083ms)',
  '✔ passes (0.075959ms)',
  'ℹ tests 2',
  '',
  '✖ failing tests:',
  '',
  'test at tests/a.test.js:3:1',
  '✖ a live pid reads as live (0.379083ms)',
  '  Error: ps: operation not permitted',
  '      at TestContext.<anonymous> (/x/tests/a.test.js:3:48)',
  '',
  'test at tests/a.test.js:4:1',
  '✖ equal (0.443209ms)',
  '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
  '  ',
  '  1 !== 2',
].join('\n');
const SEP = ' '.repeat(8);

test('failingLinesWithText adds each failure\'s first message line from real TAP and spec-reporter output', () => {
  assert.deepStrictEqual(bt.failingLinesWithText(TAP), [
    'not ok 1 - a live pid reads as live' + SEP + 'ps: operation not permitted',
    'not ok 2 - equal' + SEP + 'Expected values to be strictly equal:',
    'not ok 3 - bare',
    'not ok 1 - tests/a.test.js' + SEP + '3 subtests failed',
  ]);
  assert.deepStrictEqual(bt.failingLinesWithText(SPEC), [
    '✖ a live pid reads as live (0.379083ms)',
    '✖ a live pid reads as live (0.379083ms)' + SEP + 'ps: operation not permitted',
    '✖ equal (0.443209ms)' + SEP + 'Expected values to be strictly equal:',
  ]);
  // failingLines is unchanged: the names alone
  assert.deepStrictEqual(bt.failingLines(TAP, Infinity), ['not ok 1 - a live pid reads as live', 'not ok 2 - equal', 'not ok 3 - bare', 'not ok 1 - tests/a.test.js']);
});

test('the message is scrubbed as the name is, the line stays within 160, and the test id and verdict key ignore it', () => {
  const bv = require(path.join(LIB, 'base-verdict'));
  const scrub = (t) => t.split('/home/me').join('~');
  const out = 'not ok 1 - reads /home/me/a\n  ---\n  error: \'cannot open /home/me/' + 'b'.repeat(300) + '\'\n  ...\n';
  const [line] = bt.failingLinesWithText(out, Infinity, scrub);
  assert.ok(line.startsWith('not ok 1 - reads ~/a' + SEP + 'cannot open ~/b'), line);
  assert.ok(line.length <= 160 && line.endsWith('...'), line);
  assert.strictEqual(bv.testIdOf(line), 'reads ~/a');
  for (const l of [...bt.failingLinesWithText(TAP), ...bt.failingLinesWithText(SPEC)]) assert.strictEqual(bv.testIdOf(l), bv.testIdOf(l.split(SEP)[0]));
  assert.strictEqual(bv.verdictKey('tests', bt.failingLinesWithText(TAP)), bv.verdictKey('tests', bt.failingLines(TAP, Infinity)));
  // a name with no room left beside it keeps the bare line
  const long = 'not ok 1 - ' + 'x'.repeat(200);
  assert.deepStrictEqual(bt.failingLinesWithText(long + '\n  ---\n  error: \'boom\'\n  ...\n'), bt.failingLines(long));
});

test('record and lookup round trip by the whole key; any part changed misses', () => {
  const dir = tmp();
  assert.strictEqual(bt.lookup(dir, KEY), null);
  bt.record(dir, KEY, VERDICT, 1000);
  assert.deepStrictEqual(bt.lookup(dir, KEY), VERDICT);
  for (const field of ['repo', 'base', 'command', 'version']) {
    assert.strictEqual(bt.lookup(dir, { ...KEY, [field]: 'other' }), null, field);
  }
});

test('record keeps at most 20 per repository, the oldest dropped', () => {
  const dir = tmp();
  bt.record(dir, { ...KEY, repo: 'c/d' }, VERDICT, 1);
  for (let n = 1; n <= 21; n += 1) bt.record(dir, { ...KEY, base: `b${n}` }, VERDICT, n);
  assert.strictEqual(bt.MAX_PER_REPO, 20);
  assert.strictEqual(bt.lookup(dir, { ...KEY, base: 'b1' }), null);
  assert.deepStrictEqual(bt.lookup(dir, { ...KEY, base: 'b2' }), VERDICT);
  assert.deepStrictEqual(bt.lookup(dir, { ...KEY, base: 'b21' }), VERDICT);
  assert.deepStrictEqual(bt.lookup(dir, { ...KEY, repo: 'c/d' }), VERDICT);
});

test('recording the same key again replaces it', () => {
  const dir = tmp();
  bt.record(dir, KEY, VERDICT, 1);
  bt.record(dir, KEY, { outcome: 'passed', lines: [] }, 2);
  assert.deepStrictEqual(bt.lookup(dir, KEY), { outcome: 'passed', lines: [] });
  assert.strictEqual(JSON.parse(fs.readFileSync(bt.cacheFile(dir), 'utf8')).entries.length, 1);
});

test('an unparseable base-tests.json is replaced, not thrown', () => {
  const dir = tmp();
  fs.writeFileSync(bt.cacheFile(dir), '{');
  assert.strictEqual(bt.lookup(dir, KEY), null);
  bt.record(dir, KEY, VERDICT, 1);
  assert.deepStrictEqual(bt.lookup(dir, KEY), VERDICT);
});

test('engineVersion is the version in plugin/.claude-plugin/plugin.json', () => {
  const want = JSON.parse(fs.readFileSync(path.join(LIB, '..', '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
  assert.strictEqual(require(path.join(LIB, 'files')).engineVersion(), want);
});

test('engineVersion is unknown unless the file holds a non-empty string version', () => {
  const { engineVersion } = require(path.join(LIB, 'files'));
  const dir = tmp();
  const at = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
  assert.strictEqual(engineVersion(at('ok.json', '{"version":"1.2.3"}')), '1.2.3');
  for (const text of ['{}', '{"version":""}', '{"version":5}', '{"version":null}', '{']) assert.strictEqual(engineVersion(at('bad.json', text)), 'unknown', text);
  assert.strictEqual(engineVersion(path.join(dir, 'missing.json')), 'unknown');
});

test('lookup returns null for a matching entry of the wrong shape', () => {
  const dir = tmp();
  for (const bad of [{ outcome: 'weird', lines: [] }, { outcome: 'failed', lines: 'x' }, { outcome: 'failed', lines: [1] }, { outcome: 'failed' }]) {
    fs.writeFileSync(bt.cacheFile(dir), JSON.stringify({ v: 1, entries: [{ ...KEY, ...bad, at: 'x' }] }));
    assert.strictEqual(bt.lookup(dir, KEY), null, JSON.stringify(bad));
  }
});

test('cacheFile and outFile name base-tests.json under the engine folder and base-test.out under the item', () => {
  assert.strictEqual(path.basename(bt.cacheFile('/e')), 'base-tests.json');
  assert.strictEqual(path.basename(bt.outFile('/e/items/x-1')), 'base-test.out');
});
