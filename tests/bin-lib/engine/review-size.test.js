'use strict';
// review-size (#7024): the medium Review read sized by code and cut at whole files.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const shapes = require(path.join(LIB, 'shapes'));
const { sizeReviewRead, splitDiff, cutDiff } = require(path.join(LIB, 'review-size'));

const proc = shapes.loadProcess();
const FIXED = [{ kind: 'brief', chars: 3000 }, { kind: 'card', chars: 3000 }, { kind: 'plan', chars: 30000 }, { kind: 'finding', chars: 6000 }];

test('AC1.1: 60,000 diff characters and 42,000 fixed are 20,000 + 14,000 = 34,000 tokens, whole under may 40,000', () => {
  const got = sizeReviewRead({ proc, diff: 60000, fixed: FIXED });
  assert.deepStrictEqual({ diff: got.diff, total: got.total, may: got.may, verdict: got.verdict }, { diff: 20000, total: 34000, may: 40000, verdict: 'whole' });
});

test('a read over may is cut', () => {
  const got = sizeReviewRead({ proc, diff: 90000, fixed: FIXED });
  assert.strictEqual(got.verdict, 'cut');
  assert.strictEqual(got.room(78000), true);
  assert.strictEqual(got.room(78003), false);
});

test('a diff given as text is sized by its length', () => {
  assert.strictEqual(sizeReviewRead({ proc, diff: 'x'.repeat(300), fixed: [] }).diff, 100);
});

test('AC6.1/AC6.2: cutDiff keeps whole files in order until the next would not fit', () => {
  const piece = (name, n) => `diff --git a/${name} b/${name}\n`.padEnd(n - 1, '+') + '\n';
  const a = piece('a.js', 30);
  const diff = a + piece('b.js', 50) + piece('c.js', 20);
  const out = cutDiff(diff, (c) => c <= 75);
  assert.strictEqual(out.kept, a);
  assert.deepStrictEqual(out.left, ['b.js', 'c.js']);
});

test('splitDiff round-trips and names deleted, binary and quoted paths', () => {
  const text = [
    'diff --git a/src/a.js b/src/a.js', 'index 1..2 100644', '--- a/src/a.js', '+++ b/src/a.js', '@@ -1 +1 @@', '-x', '+y',
    'diff --git a/src/gone.js b/src/gone.js', 'deleted file mode 100644', '--- a/src/gone.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-z',
    'diff --git a/img/x.png b/img/x.png', 'Binary files a/img/x.png and b/img/x.png differ',
    'diff --git "a/sp\\303\\251c.js" "b/sp\\303\\251c.js"', '--- "a/sp\\303\\251c.js"', '+++ "b/sp\\303\\251c.js"', '@@ -1 +1 @@', '-q', '+r', '',
  ].join('\n');
  const pieces = splitDiff(text);
  assert.deepStrictEqual(pieces.map((p) => p.path), ['src/a.js', 'src/gone.js', 'img/x.png', 'spéc.js']);
  assert.strictEqual(pieces.map((p) => p.text).join(''), text);
});

test('a piece with no readable path is left under its header text, never null', () => {
  const pieces = [{ path: 'a.js', text: 'aaaa' }, { path: null, text: 'diff --git weird header \n+x\n' }, { path: null, text: 'no header at all' }];
  assert.deepStrictEqual(cutDiff('', () => true).left, []);
  const { kept, left } = require(path.join(LIB, 'review-size')).cutPieces(pieces, (c) => c <= 4);
  assert.strictEqual(kept, 'aaaa');
  assert.deepStrictEqual(left, ['weird header', 'no header at all']);
});

test('a preamble before the first diff --git stays in the first piece and round-trips', () => {
  const text = 'From abc\nSubject: x\n\ndiff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n-q\n+r\n';
  const pieces = splitDiff(text);
  assert.deepStrictEqual(pieces.map((p) => p.path), ['a.js', 'b.js']);
  assert.ok(pieces[0].text.startsWith('From abc\n'));
  assert.strictEqual(pieces.map((p) => p.text).join(''), text);
});
