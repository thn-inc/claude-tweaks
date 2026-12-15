'use strict';
// review-read (#7024): the sizing failure that is not a material over its limit is a SizingError, whatever was thrown.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const shapes = require(path.join(LIB, 'shapes'));
const { sizeRead, SizingError, changePieces } = require(path.join(LIB, 'review-read'));
const review = require(path.join(LIB, 'review'));
const { readText } = require('../../helpers/read-skill');

const proc = shapes.loadProcess();
const change = { pieces: [{ path: 'a.js', text: 'diff --git a/a.js b/a.js\n' }], over: [], files: 1 };

test('a brief that cannot be read is a SizingError with the failure as its message', () => {
  const noBrief = JSON.parse(JSON.stringify(proc));
  noBrief.stations.review.find((st) => st.step === 'read').brief = 'no-such-brief';
  assert.throws(() => sizeRead({ proc: noBrief, plan: '{}', slot: '#1 t', change }), (err) => err instanceof SizingError && /no-such-brief/.test(err.message));
});

test('a thrown value that is not an object is a SizingError too, never propagated raw', () => {
  const real = fs.readFileSync;
  fs.readFileSync = () => { throw 'plain string'; };
  try {
    assert.throws(() => sizeRead({ proc, plan: '{}', slot: '#1 t', change }), (err) => err instanceof SizingError && err.message === 'plain string' && err.cause === 'plain string');
  } finally { fs.readFileSync = real; }
});

test('a fix read\'s path that the range does not change is no piece and no file, so "k of n files" counts changed files only', () => {
  const workDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'review-read-')), 'work');
  fs.mkdirSync(workDir);
  try {
    // git as a fake: a.js and c.js have a diff in the range, b.js none
    const asked = [];
    const exec = (cmd, argv) => {
      const file = argv[argv.length - 1].replace(':(literal)', '');
      asked.push(file);
      return { code: 0, stdout: file === 'b.js' ? '' : `diff --git a/${file} b/${file}\n` };
    };
    const got = changePieces({ exec, github: { gitEnv: () => ({}) }, workDir }, { base: 'a'.repeat(40), commit: 'b'.repeat(40), paths: ['c.js', 'b.js', 'a.js'] });
    assert.deepStrictEqual(asked, ['a.js', 'b.js', 'c.js'], 'every path is asked, in path order');
    assert.deepStrictEqual(got.pieces.map((p) => p.path), ['a.js', 'c.js']);
    assert.deepStrictEqual([got.over, got.files], [[], 2]);
    // an unchanged path before the first file git cannot hand back: not counted; every path from that file on is left, counted
    const over = (cmd, argv) => {
      const file = argv[argv.length - 1].replace(':(literal)', '');
      return file === 'c.js' ? { code: null, error: 'ENOBUFS', stdout: '' } : { code: 0, stdout: file === 'b.js' ? '' : `diff --git a/${file} b/${file}\n` };
    };
    const cut = changePieces({ exec: over, github: { gitEnv: () => ({}) }, workDir }, { base: 'a'.repeat(40), commit: 'b'.repeat(40), paths: ['a.js', 'b.js', 'c.js', 'd.js'] });
    assert.deepStrictEqual([cut.pieces.map((p) => p.path), cut.over, cut.files], [['a.js'], ['c.js', 'd.js'], 3]);
  } finally { fs.rmSync(path.dirname(workDir), { recursive: true, force: true }); }
});

test('an empty paths list reads the whole change, as null does: never an empty diff', () => {
  const workDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'review-read-')), 'work');
  fs.mkdirSync(workDir);
  try {
    const whole = 'diff --git a/a.js b/a.js\n+x\ndiff --git a/b.js b/b.js\n+y\n';
    const asked = [];
    // git as a fake: the whole diff (nothing after its `--`) holds both files
    const exec = (cmd, argv) => { asked.push(argv[argv.length - 1]); return { code: 0, stdout: argv[argv.length - 1] === '--' ? whole : '' }; };
    const where = { exec, github: { gitEnv: () => ({}) }, workDir };
    const range = { base: 'a'.repeat(40), commit: 'b'.repeat(40) };
    const got = changePieces(where, { ...range, paths: [] });
    assert.deepStrictEqual(asked, ['--'], 'one read of the whole change');
    assert.deepStrictEqual([got.pieces.map((p) => p.path), got.over, got.files], [['a.js', 'b.js'], [], 2]);
    assert.deepStrictEqual(got, changePieces(where, { ...range, paths: null }));
  } finally { fs.rmSync(path.dirname(workDir), { recursive: true, force: true }); }
});

test('the plan is sent as the planner measured it (compact JSON): a plan over limits.medium.plan only when pretty-printed is sized, not refused', () => {
  const limit = proc.limits.medium.plan;
  const task = (n) => ({ n, title: `task ${n}`, files: ['a.js', 'b.js'], doneWhen: [], tests: [], after: [], needs: [] });
  const doc = { tasks: [] };
  while (JSON.stringify(doc, null, 2).length <= limit) doc.tasks.push(task(doc.tasks.length + 1));
  const compact = JSON.stringify(doc);
  assert.ok(compact.length <= limit, 'the compact plan fits the limit');
  const got = sizeRead({ proc, plan: JSON.stringify(doc, null, 2), slot: '#1 t', change });
  assert.strictEqual(got.material.plan, compact);
  assert.strictEqual(review.reviewInput({ proc, brief: readText(path.join(shapes.BRIEFS_DIR, 'review.md')), card: '#1 t', material: got.material, route: 'medium' }).sizes.material.plan, compact.length);
});
