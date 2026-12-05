'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { classify, laneOf, slowFileMs, demoteSlow } = require('../../../plugin/bin/lib/test-runs/classify');
const { appendRunLine, readLines, dayOf } = require('../../../plugin/bin/lib/test-cost/log');

const TESTS = [
  'tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js', 'tests/d.test.js', 'tests/e.test.js',
  'tests/sub/f.test.js', 'tests/sub/g.test.js', 'tests/pattern-one.test.js', 'tests/pattern-two.test.js', 'tests/h.test.js',
];
const existsOf = (map) => (p) => map[p] || null;
const EXISTS = existsOf({
  'tests/a.test.js': 'file', 'tests/b.test.js': 'file', 'tests/c.test.js': 'file', 'tests/d.test.js': 'file',
  'tests/e.test.js': 'file', 'tests/h.test.js': 'file', 'tests/sub': 'dir', tests: 'dir', '': 'dir',
  'a.test.js': 'file',
});
const run = (words, over = {}) => classify({
  words, entry: over.entry || {}, testFiles: over.testFiles || TESTS, exists: over.exists || EXISTS, cwdRel: over.cwdRel || '', root: over.root,
});

test('AC5.1: one named file is quick', () => {
  assert.deepEqual(run(['tests/a.test.js']), { scope: 'quick', files: ['tests/a.test.js'], reason: null });
});
test('AC5.2: four named files is quick', () => {
  const r = run(['tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js', 'tests/d.test.js']);
  assert.equal(r.scope, 'quick');
  assert.equal(r.files.length, 4);
});
test('AC5.3: five of ten is subset', () => {
  const r = run(['tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js', 'tests/d.test.js', 'tests/e.test.js']);
  assert.equal(r.scope, 'subset');
  assert.equal(r.reason, 'test-run: subset lane: the arguments name 5 test files, more than 4 for the quick lane.');
});
test('AC5.4: all files is whole', () => {
  const r = run(['tests']);
  assert.equal(r.scope, 'whole');
  assert.equal(r.files.length, 10);
  assert.equal(r.reason, null);
});
test('AC5.5: a filter option with its value beside one file is quick', () => {
  const r = run(['-t', 'pattern', 'a.test.js'], { testFiles: ['a.test.js', 'tests/pattern-one.test.js', 'tests/pattern-two.test.js', 'x', 'y', 'z'] });
  assert.equal(r.scope, 'quick');
  assert.deepEqual(r.files, ['a.test.js']);
});
test('AC5.6: a bare picksFiles command is unknown', () => {
  assert.deepEqual(run([], { entry: { picksFiles: true } }), { scope: 'unknown', files: [], reason: null });
});
test('AC5.7: a bare other command is whole', () => {
  assert.deepEqual(run([]), { scope: 'whole', files: [], reason: null });
});
test('AC5.8: a word naming no declared test file is unknown', () => {
  assert.deepEqual(run(['nope.js']), {
    scope: 'unknown', files: [], reason: 'test-run: subset lane: nope.js is not a test file of this repository (testRuns.files).',
  });
});
test('AC5.9: a directory names the files under it', () => {
  const r = run(['tests/sub']);
  assert.deepEqual(r.files, ['tests/sub/f.test.js', 'tests/sub/g.test.js']);
  assert.equal(r.scope, 'quick');
});
test('--opt=val with a file is quick', () => {
  assert.equal(run(['--opt=val', 'tests/a.test.js']).scope, 'quick');
});
test('a boolean option then an existing file is quick', () => {
  assert.deepEqual(run(['--bail', 'tests/a.test.js']).files, ['tests/a.test.js']);
});
test('picksFiles with options only is unknown; other command with options only is whole', () => {
  assert.equal(run(['--bail'], { entry: { picksFiles: true } }).scope, 'unknown');
  assert.equal(run(['--bail']).scope, 'whole');
});
test('a substring word names every file containing it', () => {
  assert.deepEqual(run(['pattern']).files, ['tests/pattern-one.test.js', 'tests/pattern-two.test.js']);
});
test('from folder resolves an existing path root-relatively', () => {
  const r = run(['a.test.js'], { entry: { from: 'tests' } });
  assert.deepEqual(r.files, ['tests/a.test.js']);
});
test('the call folder resolves when from is unset', () => {
  assert.deepEqual(run(['a.test.js'], { cwdRel: 'tests' }).files, ['tests/a.test.js']);
});
test('-t with a value alone is unknown with the option-value reason', () => {
  assert.deepEqual(run(['-t', 'adds tax']), {
    scope: 'unknown', files: [],
    reason: 'test-run: subset lane: -t adds tax names no test file. Name the test file as well for the quick lane.',
  });
});
test('an absolute path inside root maps to its root-relative file', () => {
  const r = run(['/repo/tests/a.test.js'], { root: '/repo' });
  assert.deepEqual(r, { scope: 'quick', files: ['tests/a.test.js'], reason: null });
});
test('a win32 absolute path inside root maps to its root-relative file', () => {
  const r = run(['C:\\repo\\tests\\a.test.js'], { root: 'C:\\repo' });
  assert.deepEqual(r.files, ['tests/a.test.js']);
  assert.equal(r.scope, 'quick');
});
test('an absolute path outside root is an unmatched word named as typed', () => {
  assert.deepEqual(run(['/other/tests/a.test.js'], { root: '/repo' }), {
    scope: 'unknown', files: [],
    reason: 'test-run: subset lane: /other/tests/a.test.js is not a test file of this repository (testRuns.files).',
  });
});
test('a bare -- is a separator: the next word is classified normally', () => {
  const r = run(['--', 'a.test']);
  assert.deepEqual(r.files, ['tests/a.test.js']);
  assert.equal(r.scope, 'quick');
});
test('npm pass-through: -- then an option is still an option', () => {
  assert.deepEqual(run(['--', '--full']), { scope: 'whole', files: [], reason: null });
});
test('an option after -- keeps its value out of the substring match', () => {
  const r = run(['--', '-t', 'pattern', 'tests/a.test.js']);
  assert.equal(r.scope, 'quick');
  assert.deepEqual(r.files, ['tests/a.test.js']);
});
test('an absolute directory under root names the files under it', () => {
  const r = run(['/repo/tests/sub'], { root: '/repo' });
  assert.deepEqual(r.files, ['tests/sub/f.test.js', 'tests/sub/g.test.js']);
  assert.equal(r.scope, 'quick');
});
test('a backslash path is normalized', () => {
  assert.deepEqual(run(['tests\\a.test.js']).files, ['tests/a.test.js']);
});
test('naming every file of a repo of four or fewer is quick, not whole', () => {
  const small = ['tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js'];
  const r = run(['tests'], { testFiles: small });
  assert.equal(r.scope, 'quick');
  assert.deepEqual(r.files, small);
});
test('laneOf maps scopes to lanes', () => {
  assert.equal(laneOf('quick'), 'quick');
  assert.equal(laneOf('subset'), 'subset');
  assert.equal(laneOf('unknown'), 'subset');
  assert.equal(laneOf('whole'), 'full');
});

// Slow-file rule, with lines made by the real writer and read back by the real reader.
const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const HOUR = 3600000;
function logOf(runs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classify-slow-'));
  for (const r of runs) {
    const entry = {
      tool: 'test-run', event: 'run', wallMs: r.wallMs, scope: 'quick', fileCount: r.fileCount ?? 1,
      files: r.files || ['tests/a.test.js'],
    };
    if (r.noFiles) delete entry.files;
    appendRunLine(dir, entry, { worktree: 'w', now: () => NOW - r.agoMs });
  }
  const lines = readLines(dir, { from: dayOf(new Date(NOW - 2 * 86400000).toISOString()), to: dayOf(new Date(NOW).toISOString()) });
  fs.rmSync(dir, { recursive: true, force: true });
  return lines;
}
const quickA = { scope: 'quick', files: ['tests/a.test.js'], reason: null };
const secs = (arr) => arr.map((s, i) => ({ wallMs: s * 1000, agoMs: (arr.length - i) * HOUR }));

test('AC6.1: runs of 40, 45 and 50 s demote to subset and give the reason', () => {
  const r = demoteSlow({ result: quickA, lines: logOf(secs([40, 45, 50])), nowMs: NOW });
  assert.deepEqual(r, {
    scope: 'subset', files: ['tests/a.test.js'], reason: 'test-run: subset lane: tests/a.test.js runs 45 s, too long for the quick lane.',
  });
});
test('AC6.2: runs of 5, 6 and 50 s stay quick', () => {
  assert.equal(demoteSlow({ result: quickA, lines: logOf(secs([5, 6, 50])), nowMs: NOW }).scope, 'quick');
});
test('lines older than two days are ignored', () => {
  const lines = logOf([{ wallMs: 99000, agoMs: 2 * 86400000 + HOUR }]);
  assert.equal(slowFileMs('tests/a.test.js', lines, NOW), null);
  assert.equal(demoteSlow({ result: quickA, lines, nowMs: NOW }).scope, 'quick');
});
test('only the last five runs count', () => {
  // Last five (oldest first: 90,90,90,90,90,1,1,1 -> 90,90,1,1,1) have median 1 s; all eight would give 90 s.
  const lines = logOf(secs([90, 90, 90, 90, 90, 1, 1, 1]));
  assert.equal(slowFileMs('tests/a.test.js', lines, NOW), 1000);
  assert.equal(demoteSlow({ result: quickA, lines, nowMs: NOW }).scope, 'quick');
});
test('a line with a null wallMs is ignored', () => {
  const lines = logOf([{ wallMs: null, agoMs: 3 * HOUR }, { wallMs: null, agoMs: 2 * HOUR }, { wallMs: 90000, agoMs: HOUR }]);
  assert.equal(slowFileMs('tests/a.test.js', lines, NOW), 90000);
});
test('a fileCount 1 line without files is ignored, not a throw', () => {
  const lines = logOf([{ wallMs: 90000, agoMs: HOUR, noFiles: true }]);
  assert.equal(slowFileMs('tests/a.test.js', lines, NOW), null);
});
test('a fileCount 2 line is ignored', () => {
  const lines = logOf([{ wallMs: 99000, agoMs: HOUR, fileCount: 2, files: ['tests/a.test.js', 'tests/b.test.js'] }]);
  assert.equal(slowFileMs('tests/a.test.js', lines, NOW), null);
  assert.equal(demoteSlow({ result: quickA, lines, nowMs: NOW }).scope, 'quick');
});
test('null lines stay quick', () => {
  assert.equal(demoteSlow({ result: quickA, lines: null, nowMs: NOW }), quickA);
});
test('an even count takes the mean of the middle two', () => {
  assert.equal(slowFileMs('tests/a.test.js', logOf(secs([10, 20, 40, 100])), NOW), 30000);
});
test('a non-quick result is unchanged and one slow file demotes a multi-file run', () => {
  const sub = { scope: 'subset', files: ['tests/a.test.js'], reason: 'r' };
  assert.equal(demoteSlow({ result: sub, lines: logOf(secs([90])), nowMs: NOW }), sub);
  const two = { scope: 'quick', files: ['tests/b.test.js', 'tests/a.test.js'], reason: null };
  assert.equal(demoteSlow({ result: two, lines: logOf(secs([90])), nowMs: NOW }).scope, 'subset');
});
