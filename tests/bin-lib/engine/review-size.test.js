'use strict';
// review-size (#7024): the medium Review read sized by code, cut at whole files, and a note made a plan task.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const shapes = require(path.join(LIB, 'shapes'));
const { sizeReviewRead, splitDiff, cutDiff, noteTask } = require(path.join(LIB, 'review-size'));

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

const plan = { v: 1, tasks: [1, 2, 3].map((n) => ({ n, title: `t${n}`, files: [`src/t${n}.js`], doneWhen: [1], tests: [], after: [], needs: [] })) };
const has = (...ok) => (rel) => ok.includes(rel);

test('AC3.1: a note naming src/a.js:12 and a missing file, with src/b.js in its text', () => {
  const finding = { where: 'src/a.js:12', text: 'Guard the empty case. See `src/b.js` and `src/missing.js`.' };
  assert.deepStrictEqual(noteTask(finding, plan, { workDir: '/w', built: [2, 1], fileExists: has('src/a.js', 'src/b.js') }),
    { n: 4, title: 'Guard the empty case.', files: ['src/a.js', 'src/b.js'], doneWhen: [], tests: [], after: [1, 2], needs: [] });
});

test('AC3.2: a note naming no existing file gets the last task\'s files', () => {
  const task = noteTask({ where: 'nowhere.js', text: 'Fix it.' }, plan, { workDir: '/w', fileExists: () => false });
  assert.deepStrictEqual(task.files, plan.tasks[2].files);
});

test('a where outside the repository is never a task file', () => {
  const task = noteTask({ where: '../x.js', text: 'See `/etc/passwd`.' }, plan, { workDir: '/w', fileExists: () => true });
  assert.ok(!task.files.includes('../x.js') && !task.files.includes('/etc/passwd'));
});

test('a title is the first sentence, at most 120 characters', () => {
  const task = noteTask({ where: 'src/a.js', text: 'W'.repeat(300) + '. Second.' }, plan, { workDir: '/w', fileExists: has('src/a.js') });
  assert.strictEqual(task.title.length, 120);
  assert.strictEqual(shapes.validatePlan({ v: 1, tasks: [...plan.tasks, task] }, { doneWhenCount: 5 }).ok, true);
});

test('a piece with no readable path is left under its header text, never null', () => {
  const pieces = [{ path: 'a.js', text: 'aaaa' }, { path: null, text: 'diff --git weird header \n+x\n' }, { path: null, text: 'no header at all' }];
  assert.deepStrictEqual(cutDiff('', () => true).left, []);
  const { kept, left } = require(path.join(LIB, 'review-size')).cutPieces(pieces, (c) => c <= 4);
  assert.strictEqual(kept, 'aaaa');
  assert.deepStrictEqual(left, ['weird header', 'no header at all']);
});

test('a note on a plan with no tasks and no existing file has no files and does not throw', () => {
  const task = noteTask({ where: 'x.js', text: 'Fix.' }, { v: 1, tasks: [] }, { workDir: '/w', fileExists: () => false });
  assert.deepStrictEqual({ n: task.n, files: task.files }, { n: 1, files: [] });
});

test('a where with a :N-M suffix names the bare path', () => {
  const task = noteTask({ where: 'src/a.js:12-20', text: 'Fix.' }, plan, { workDir: '/w', fileExists: has('src/a.js') });
  assert.deepStrictEqual(task.files, ['src/a.js']);
});

test('the default fileExists is a file check under workDir', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-size-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'real.js'), 'x');
    const task = noteTask({ where: 'src/real.js', text: 'See `src/missing.js` and `src`.' }, plan, { workDir: dir });
    assert.deepStrictEqual(task.files, ['src/real.js']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a preamble before the first diff --git stays in the first piece and round-trips', () => {
  const text = 'From abc\nSubject: x\n\ndiff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n-q\n+r\n';
  const pieces = splitDiff(text);
  assert.deepStrictEqual(pieces.map((p) => p.path), ['a.js', 'b.js']);
  assert.ok(pieces[0].text.startsWith('From abc\n'));
  assert.strictEqual(pieces.map((p) => p.text).join(''), text);
});
