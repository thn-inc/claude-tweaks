'use strict';
// review-notes (#7024): a review note made a plan task, and the decisions about notes the engine and the replay harness share.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const shapes = require(path.join(LIB, 'shapes'));
const door = require(path.join(LIB, 'door'));
const { noteTask, noteTaskNumbers, noteFinding, notesHold, passedPatch, fixMaterial, fixRouting } = require(path.join(LIB, 'review-notes'));

const plan = { v: 1, tasks: [1, 2, 3].map((n) => ({ n, title: `t${n}`, files: [`src/t${n}.js`], doneWhen: [1], tests: [], after: [], needs: [] })) };
const has = (...ok) => (rel) => ok.includes(rel);
// the door the plan check asks: the real pathReason, over a card with a screen path and a release with a no-write name
const DOOR = { pathReason: door.pathReason, card: { screens: ['src/ui/**'], conventions: [] }, release: { protectedNames: ['.github/workflows'], stamps: { ok: false } } };

test('AC3.1: a note naming src/a.js:12 and a missing file, with src/b.js in its text', () => {
  const finding = { where: 'src/a.js:12', text: 'Guard the empty case. See `src/b.js` and `src/missing.js`.' };
  assert.deepStrictEqual(noteTask(finding, plan, { ...DOOR, workDir: '/w', built: [2, 1], fileExists: has('src/a.js', 'src/b.js') }),
    { n: 4, title: 'Guard the empty case.', files: ['src/a.js', 'src/b.js'], doneWhen: [], tests: [], after: [1, 2], needs: [] });
});

test('AC3.2: a note naming no existing file gets the last task\'s files', () => {
  const task = noteTask({ where: 'nowhere.js', text: 'Fix it.' }, plan, { ...DOOR, workDir: '/w', fileExists: () => false });
  assert.deepStrictEqual(task.files, plan.tasks[2].files);
});

test('a where outside the repository is never a task file', () => {
  const task = noteTask({ where: '../x.js', text: 'See `/etc/passwd`.' }, plan, { ...DOOR, workDir: '/w', fileExists: () => true });
  assert.ok(!task.files.includes('../x.js') && !task.files.includes('/etc/passwd'));
});

test('a title is the first sentence, at most 120 characters', () => {
  const task = noteTask({ where: 'src/a.js', text: 'W'.repeat(300) + '. Second.' }, plan, { ...DOOR, workDir: '/w', fileExists: has('src/a.js') });
  assert.strictEqual(task.title.length, 120);
  assert.strictEqual(shapes.validatePlan({ v: 1, tasks: [...plan.tasks, task] }, { doneWhenCount: 5 }).ok, true);
});

test('a note on a plan with no tasks and no existing file has no files and does not throw', () => {
  const task = noteTask({ where: 'x.js', text: 'Fix.' }, { v: 1, tasks: [] }, { ...DOOR, workDir: '/w', fileExists: () => false });
  assert.deepStrictEqual({ n: task.n, files: task.files }, { n: 1, files: [] });
});

test('a where with a :N-M suffix names the bare path', () => {
  const task = noteTask({ where: 'src/a.js:12-20', text: 'Fix.' }, plan, { ...DOOR, workDir: '/w', fileExists: has('src/a.js') });
  assert.deepStrictEqual(task.files, ['src/a.js']);
});

test('the default fileExists is a file check under workDir', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-size-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'real.js'), 'x');
    const task = noteTask({ where: 'src/real.js', text: 'See `src/missing.js` and `src`.' }, plan, { ...DOOR, workDir: dir });
    assert.deepStrictEqual(task.files, ['src/real.js']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a note\'s file the door refuses is never a task file; with none left, the last task\'s files', () => {
  const finding = { where: '.github/workflows/ci.yml:3', text: 'See `src/ui/page.js` and `src/b.js`.' };
  const all = has('.github/workflows/ci.yml', 'src/ui/page.js', 'src/b.js');
  assert.deepStrictEqual(noteTask(finding, plan, { ...DOOR, workDir: '/w', fileExists: all }).files, ['src/b.js']);
  const refusedOnly = { where: './.github/workflows/ci.yml', text: 'See `src/ui/page.js`.' };
  assert.deepStrictEqual(noteTask(refusedOnly, plan, { ...DOOR, workDir: '/w', fileExists: () => true }).files, plan.tasks[2].files);
});

test('a noteTask call with no pathReason is refused, never a task whose files skipped the door', () => {
  assert.throws(() => noteTask({ where: 'src/a.js', text: 'Fix.' }, plan, { workDir: '/w', fileExists: () => true }), TypeError);
});

test('noteTaskNumbers: each note\'s n to last, and while a split waits, numbered as its renumbering will number them', () => {
  const fix = { base: 'b', sent: 2, notes: [{ id: 'f1', n: 6 }, { id: 'f2', n: 7, last: 8 }] };
  assert.deepStrictEqual(noteTaskNumbers(fix, undefined, 8), [6, 7, 8]);
  assert.deepStrictEqual(noteTaskNumbers(undefined, undefined, 5), []);
  // task 6 of 8 split into three: f1 covers 6..8, f2 shifts to 9..10
  assert.deepStrictEqual(noteTaskNumbers(fix, { n: 6, of: 8 }, 10), [6, 7, 8, 9, 10]);
  // a planner's task 2 of 8 split into two: the notes shift by one, the planner's new task is not theirs
  assert.deepStrictEqual(noteTaskNumbers(fix, { n: 2, of: 8 }, 9), [7, 8, 9]);
});

test('notesHold: all or nothing against tripsPerItem, with the third-trip-back hold\'s words', () => {
  assert.strictEqual(notesHold(2, 4, 6), null);
  assert.deepStrictEqual(notesHold(1, 6, 6), {
    found: '1 review note would each need a trip back to build (finding); no note is made a task, and it takes a decision from you',
    checked: 'the item has made 6 of its 6 trips back (1 more would pass it)',
  });
  assert.strictEqual(notesHold(2, 5, 6).found, '2 review notes would each need a trip back to build (finding); no note is made a task, and it takes a decision from you');
});

test('passedPatch: the last task records the fix, an earlier split part its files, a recorded fix moves its end', () => {
  let cards = 0;
  const readCard = () => { cards += 1; return 'the card'; };
  const split = { id: 'f1', n: 6, last: 7, start: 'c0', files: undefined };
  assert.deepStrictEqual(passedPatch(split, 6, { changed: ['src/b.js'], commit: 'c1', readCard }), { partFiles: ['src/b.js'] });
  assert.strictEqual(cards, 0, 'an earlier part reads no card');
  assert.deepStrictEqual(passedPatch({ ...split, partFiles: ['src/b.js'] }, 7, { changed: ['src/a.js'], commit: 'c2', readCard }),
    { from: 'c0', to: 'c2', files: ['src/a.js', 'src/b.js'], card: 'the card', partFiles: undefined });
  const recorded = { id: 'f1', n: 6, last: 7, start: 'c0', from: 'c0', to: 'c2', files: ['src/a.js'], card: 'old' };
  assert.deepStrictEqual(passedPatch(recorded, 6, { changed: ['src/c.js'], commit: 'c3', readCard }), { to: 'c3', files: ['src/a.js', 'src/c.js'] });
  assert.deepStrictEqual(passedPatch(recorded, 7, { changed: [], commit: 'c4', readCard: () => null }), { to: 'c4', files: ['src/a.js'], card: '' });
});

const finding = (id, state = 'open') => ({ id, inside: true, ship: false, where: 'src/a.js:1', text: `note ${id}.`, state });

test('fixRouting: the notes still to be read stay open, every other open finding is listed; fixReads 1 lists the read note', () => {
  const doc = { findings: [finding('f1'), finding('f2'), finding('f3')] };
  const notes = [{ id: 'f1', n: 6 }, { id: 'f2', n: 7 }];
  const one = fixRouting(doc, notes, 'f1', { fixReads: 1 });
  assert.deepStrictEqual([[...one.waiting], one.listed.map((f) => f.id)], [['f2'], ['f1', 'f3']]);
  // fixReads 2: the read note waits for its second read; after it, it is listed
  const two = fixRouting(doc, notes, 'f1', { fixReads: 2 });
  assert.deepStrictEqual([[...two.waiting], two.listed.map((f) => f.id)], [['f1', 'f2'], ['f3']]);
  const again = fixRouting(doc, [{ id: 'f1', n: 6, reads: 1 }, { id: 'f2', n: 7 }], 'f1', { fixReads: 2 });
  assert.deepStrictEqual([[...again.waiting], again.listed.map((f) => f.id)], [['f2'], ['f1', 'f3']]);
  // the harness counts reads apart from the notes
  const counted = fixRouting(doc, notes, 'f2', { fixReads: 1, readsOf: (x) => ({ f1: 1 })[x.id] || 0 });
  assert.deepStrictEqual([[...counted.waiting], counted.listed.map((f) => f.id)], [[], ['f1', 'f2', 'f3']]);
});

test('fixMaterial: an open note is sent as its finding and asked about; a closed one is sent neither', () => {
  const doc = { findings: [finding('f1'), finding('f2', 'fixed')] };
  assert.deepStrictEqual(fixMaterial(doc, 'f1'), { finding: noteFinding(doc, 'f1'), openIds: ['f1'] });
  assert.deepStrictEqual(fixMaterial(doc, 'f2'), { finding: undefined, openIds: [] });
});

test('noteFinding: a note that is not an open finding is a damaged checkpoint', () => {
  assert.throws(() => noteFinding({ findings: [finding('f1', 'listed')] }, 'f1'), (err) => err.code === 'CHECKPOINT_INVALID');
});
