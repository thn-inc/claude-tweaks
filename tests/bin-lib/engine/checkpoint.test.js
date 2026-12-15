'use strict';
// The item's checkpoint, moves and files (#6384).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const cp = require(path.join(LIB, 'engine', 'checkpoint'));
const { validateCheckpoint } = require(path.join(LIB, 'engine', 'shapes'));
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'), 'utf8'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-cp-')); dirs.push(d); return d; };
const NOW = () => new Date('2026-12-01T10:00:00.000Z');
const item = () => { const dir = tmp(); const i = cp.itemDir(dir, 'claude-tweaks', 7001); fs.mkdirSync(i, { recursive: true }); return { dir, i }; };
const eventLines = (dir) => {
  const f = path.join(dir, 'events.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const started = { repo: 'thn-inc/claude-tweaks', item: 7001, kind: 'started', station: 'build', step: 'implement', try: 2, due: '2026-12-01T10:20:00Z' };

test('round trip equals the example in plugin/engine/examples/checkpoint.json after validation', () => {
  const { i } = item();
  assert.strictEqual(validateCheckpoint(EXAMPLE).ok, true);
  cp.writeCheckpoint(i, EXAMPLE, () => new Date(EXAMPLE.at));
  assert.deepStrictEqual(cp.readCheckpoint(i), EXAMPLE);
});

test('an absent checkpoint reads as null; itemDir refuses a path-shaped name', () => {
  const { dir, i } = item();
  assert.strictEqual(cp.readCheckpoint(i), null);
  assert.strictEqual(cp.itemDir(dir, 'claude-tweaks', 7001), path.join(dir, 'items', 'claude-tweaks-7001'));
  assert.throws(() => cp.itemDir(dir, '../x', 1), (e) => e.code === 'CHECKPOINT_BAD_ITEM');
  assert.throws(() => cp.itemDir(dir, 'ok', 0), (e) => e.code === 'CHECKPOINT_BAD_ITEM');
});

test('a checkpoint missing a required field is refused on read with the field named', () => {
  const { i } = item();
  const { commit, ...rest } = EXAMPLE;
  fs.writeFileSync(path.join(i, 'checkpoint.json'), JSON.stringify(rest));
  assert.throws(() => cp.readCheckpoint(i), (e) => e.name === 'CheckpointError' && /commit is required/.test(e.message));
  assert.throws(() => cp.writeCheckpoint(i, rest, NOW), /commit is required/);
});

test('write leaves no temporary file and sets at', () => {
  const { i } = item();
  const written = cp.writeCheckpoint(i, EXAMPLE, NOW);
  assert.strictEqual(written.at, '2026-12-01T10:00:00.000Z');
  assert.deepStrictEqual(fs.readdirSync(i), ['checkpoint.json']);
});

test('restarts is a map of "station.step" to count, plus an additive silences count that survives a write and read back', () => {
  const { i } = item();
  const c = cp.bump(EXAMPLE, { restarts: { 'build.implement': 2, silences: 1 } });
  cp.writeCheckpoint(i, c, NOW);
  assert.deepStrictEqual(cp.readCheckpoint(i).restarts, { 'build.implement': 2, silences: 1 });
  assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { restarts: { silences: -1 } }), NOW), /restarts\.silences/);
  assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { restarts: { 'a.b': 'x' } }), NOW), /restarts\.a\.b/);
});

test('the additive keys round trip and a wrong type is refused with the key named', () => {
  const { i } = item();
  const extra = {
    base: 'abc', visit: 1, starts: 2, startTree: 'tree1', startCard: 'CARD 1\nSTATUS: partial\n', ends: [{ outcome: 'ended', reason: null, card: 'done' }],
    engine: { pid: 5, bootId: 'b' }, committing: { tree: 't', parent: 'p' }, held: { reason: 'gap', text: 'why' },
    tested: true, reviewed: true, pending: null,
  };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, extra), NOW);
  assert.deepStrictEqual({ ...cp.readCheckpoint(i), at: undefined }, { ...EXAMPLE, ...extra, at: undefined });
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { startCard: null }), NOW);
  assert.strictEqual(cp.readCheckpoint(i).startCard, null, 'a null startCard is a value: the try started with no card');
  for (const [key, bad] of [['visit', 'x'], ['starts', -1], ['startCard', 5], ['startTree', 5], ['engine', { pid: 'x' }], ['ends', [1]], ['tested', 'yes'], ['reviewed', 'yes'], ['held', { reason: 1 }]]) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { [key]: bad }), NOW), new RegExp(`${key} must be`));
  }
});

const WINDOW_UNTIL = '2026-12-14T10:00:00.000Z';
const refuses = (key, value) => { const { i } = item(); assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { [key]: value }), NOW), new RegExp(`${key} must be`)); };

test('AC13.1: round-trips changedAfterMerge 2 and afterAccept', () => {
  const { i } = item();
  const extra = { changedAfterMerge: 2, afterAccept: { until: WINDOW_UNTIL, offers: ['take-out'] } };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, extra), NOW);
  assert.deepStrictEqual({ ...cp.readCheckpoint(i), at: undefined }, { ...EXAMPLE, ...extra, at: undefined });
});
test('AC13.2: refuses changedAfterMerge: -1', () => refuses('changedAfterMerge', -1));
test('AC13.3: refuses afterAccept with until: 5', () => refuses('afterAccept', { until: 5, offers: ['take-out'] }));
test('AC13.4: refuses afterAccept with until: \'not a time\'', () => refuses('afterAccept', { until: 'not a time', offers: ['take-out'] }));
test('AC13.5: refuses afterAccept with offers: []', () => refuses('afterAccept', { until: WINDOW_UNTIL, offers: [] }));
test('AC13.6: refuses afterAccept with offers: [\'accept\']', () => refuses('afterAccept', { until: WINDOW_UNTIL, offers: ['accept'] }));
test('AC13.7: refuses afterAccept with offers: [\'take-out\', \'take-out\']', () => refuses('afterAccept', { until: WINDOW_UNTIL, offers: ['take-out', 'take-out'] }));

test('the merge keys round trip: ciOnMain, question, lastAnswer, mergeCommit, allowed, asked', () => {
  const { i } = item();
  const extra = {
    ciOnMain: 'abc', question: { id: 12, kind: 'guarded-file', offers: ['merge', 'change', 'stop'] }, lastAnswer: 13, mergeCommit: 'def',
    allowed: { reasons: ['guarded-file'], hashes: { 'guarded-file': 'h' } }, asked: 2,
  };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, extra), NOW);
  assert.deepStrictEqual({ ...cp.readCheckpoint(i), at: undefined }, { ...EXAMPLE, ...extra, at: undefined });
  const cleared = { ciOnMain: null, question: null, lastAnswer: null, mergeCommit: null, allowed: null };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, cleared), NOW);
  assert.deepStrictEqual({ ...cp.readCheckpoint(i), at: undefined }, { ...EXAMPLE, ...cleared, at: undefined });
});

test('a wrong merge key is refused with the key named', () => {
  const { i } = item();
  const refused = [
    ['question', { id: 'x' }, /question must be/],
    ['question', { id: 0, kind: 'guarded-file', offers: [] }, /question must be/],
    ['question', { id: 1, kind: 'nope', offers: [] }, /question must be/],
    ['question', { id: 1, kind: 'guarded-file', offers: ['maybe'] }, /question must be/],
    ['lastAnswer', -1, /lastAnswer must be/],
    ['allowed', { reasons: ['nope'], hashes: {} }, /allowed must be/],
    ['allowed', { reasons: [], hashes: { 'guarded-file': 5 } }, /allowed must be/],
    ['allowed', { reasons: [] }, /allowed must be/],
    ['allowed', { reasons: [], hashes: 'x' }, /allowed must be/],
    ['allowed', { reasons: [], hashes: null }, /allowed must be/],
    ['ending', 'quit', /ending must be/],
    ['asked', -1, /asked must be/],
    ['asked', null, /asked must be/],
    ['ciOnMain', 5, /ciOnMain must be/],
    ['mergeCommit', 5, /mergeCommit must be/],
  ];
  for (const [key, bad, re] of refused) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { [key]: bad }), NOW), re, `${key} ${JSON.stringify(bad)}`);
  }
});

test('an old checkpoint without the merge keys loads', () => {
  const { i } = item();
  cp.writeCheckpoint(i, EXAMPLE, NOW);
  const read = cp.readCheckpoint(i);
  for (const key of ['ciOnMain', 'question', 'lastAnswer', 'mergeCommit', 'allowed', 'asked', 'updating', 'asking']) assert.ok(!(key in read), key);
  // a question written before it named its step loads as it is
  const old = { id: 12, kind: 'gap', offers: ['change', 'stop'] };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { question: old }), NOW);
  assert.deepStrictEqual(cp.readCheckpoint(i).question, old);
  // #6809: a question may offer run-again
  const ran = { id: 12, kind: 'third-trip-back', offers: ['run-again', 'change', 'stop'] };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { question: ran }), NOW);
  assert.deepStrictEqual(cp.readCheckpoint(i).question, ran);
});

test('updating, asking, a question\'s where and an ending\'s eventDue and superseded round trip; a wrong one is refused with the key named', () => {
  const { i } = item();
  const extra = { updating: 'abc', ending: { reason: 'stop', commented: true, eventDue: true, superseded: true }, asking: { ask: 2, reason: 'guarded-file' }, question: { id: 12, kind: 'guarded-file', offers: ['merge', 'change', 'stop'], where: { station: 'merge', step: 'facts' } } };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, extra), NOW);
  assert.deepStrictEqual({ ...cp.readCheckpoint(i), at: undefined }, { ...EXAMPLE, ...extra, at: undefined });
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { updating: null, asking: null }), NOW);
  assert.deepStrictEqual([cp.readCheckpoint(i).updating, cp.readCheckpoint(i).asking], [null, null]);
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { ending: { reason: 'stop', commented: false, eventDue: true, setAside: true } }), NOW);
  assert.strictEqual(cp.readCheckpoint(i).ending.setAside, true);
  const refused = [
    ['updating', 5, /updating must be/],
    ['ending', { reason: 'stop', commented: false, eventDue: false }, /ending must be/],
    ['ending', { reason: 'stop', commented: true, superseded: false }, /ending must be/],
    ['ending', 'stop', /ending must be/],
    ['ending', { reason: 'stop', commented: false, setAside: 'true' }, /ending must be/],
    ['ending', { reason: 'stop', commented: false, setAside: 1 }, /ending must be/],
    ['asking', { ask: 0, reason: 'gap' }, /asking must be/],
    ['asking', { ask: 1, reason: 'nope' }, /asking must be/],
    ['asking', 'q1', /asking must be/],
    ['question', { id: 1, kind: 'gap', offers: [], where: { station: 'merge' } }, /question must be/],
    ['question', { id: 1, kind: 'gap', offers: [], where: 'merge · facts' }, /question must be/],
  ];
  for (const [key, bad, re] of refused) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { [key]: bad }), NOW), re, `${key} ${JSON.stringify(bad)}`);
  }
});

test('a given-back ending round trips with its fields; a bad need, station, points or closed is refused with the key named', () => {
  const { i } = item();
  const ending = { reason: 'given-back', commented: false, where: 'plan', need: 'network', words: null, built: 'the parser', points: 0.08 };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { ending }), NOW);
  assert.deepStrictEqual(cp.readCheckpoint(i).ending, ending);
  for (const bad of [{ need: 'other' }, { need: undefined }, { where: 'merge' }, { points: -1 }, { words: 5 }, { closed: false }]) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { ending: { ...ending, ...bad } }), NOW), /ending must be/, JSON.stringify(bad));
  }
});

test('branchRemoved round trips as true; false and a string are refused with the key named', () => {
  const { i } = item();
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { branchRemoved: true }), NOW);
  assert.strictEqual(cp.readCheckpoint(i).branchRemoved, true);
  for (const bad of [false, 'yes']) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { branchRemoved: bad }), NOW), /branchRemoved must be/, JSON.stringify(bad));
  }
});

test('baseRed round trips as {base, command} or null; a wrong one is refused with the key named', () => {
  const { i } = item();
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { baseRed: { base: 'a', command: 'b' } }), NOW);
  assert.deepStrictEqual(cp.readCheckpoint(i).baseRed, { base: 'a', command: 'b' });
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { baseRed: null }), NOW);
  assert.strictEqual(cp.readCheckpoint(i).baseRed, null);
  for (const bad of [5, { base: 'a' }, { command: 'b' }, { base: 1, command: 'b' }, 'a']) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { baseRed: bad }), NOW), /baseRed must be/, JSON.stringify(bad));
  }
});

test('ciSeen round trips as {commit, runs} or null; a wrong one is refused with the key named', () => {
  const { i } = item();
  const seen = { commit: 'a'.repeat(40), runs: [11, 12] };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { ciSeen: seen }), NOW);
  assert.deepStrictEqual(cp.readCheckpoint(i).ciSeen, seen);
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { ciSeen: null }), NOW);
  assert.strictEqual(cp.readCheckpoint(i).ciSeen, null);
  for (const bad of [{ commit: 5, runs: [] }, { commit: 'a'.repeat(40), runs: ['x'] }, 'a'.repeat(40)]) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { ciSeen: bad }), NOW), /ciSeen must be/, JSON.stringify(bad));
  }
});

test('engine takes a null boot id (unreadable) and refuses a missing or non-string one', () => {
  const { i } = item();
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { engine: { pid: 5, bootId: null } }), NOW);
  assert.deepStrictEqual(cp.readCheckpoint(i).engine, { pid: 5, bootId: null });
  for (const bad of [{ pid: 5 }, { pid: 5, bootId: 7 }]) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { engine: bad }), NOW), /engine must be/);
  }
});

test('move on a damaged on-disk checkpoint throws CHECKPOINT_DAMAGED before writing anything; writeCheckpoint can replace it', () => {
  for (const [text, reason] of [['{bad', 'CHECKPOINT_UNPARSEABLE'], [JSON.stringify({ v: 1 }), 'CHECKPOINT_INVALID']]) {
    const { dir, i } = item();
    fs.writeFileSync(path.join(i, 'checkpoint.json'), text);
    assert.throws(() => cp.move({ dir, itemDir: i, checkpoint: EXAMPLE, event: started, now: NOW, account: 'a1' }), (e) => e.name === 'CheckpointError' && e.code === 'CHECKPOINT_DAMAGED' && e.reason === reason && e.cause.code === reason);
    assert.strictEqual(readText(path.join(i, 'checkpoint.json')), text);
    assert.deepStrictEqual(eventLines(dir), []);
    cp.writeCheckpoint(i, EXAMPLE, NOW);
    assert.deepStrictEqual(cp.readCheckpoint(i).item, EXAMPLE.item);
  }
});

test('bump returns a new object and removes a key set to undefined', () => {
  const c = cp.bump(EXAMPLE, { pr: 5, pending: { a: 1 } });
  assert.notStrictEqual(c, EXAMPLE);
  assert.strictEqual(EXAMPLE.pr, null);
  assert.strictEqual('pending' in cp.bump(c, { pending: undefined }), false);
});

test('move writes the event, the patch, and leaves no pending', () => {
  const { dir, i } = item();
  const r = cp.move({ dir, itemDir: i, checkpoint: EXAMPLE, patch: { last: { station: 'build', step: 'implement', try: 2 } }, event: started, now: NOW, account: 'a1' });
  assert.strictEqual(r.written, true);
  assert.strictEqual(eventLines(dir).length, 1);
  const read = cp.readCheckpoint(i);
  assert.strictEqual(read.last.try, 2);
  assert.strictEqual('pending' in read, false);
});

test('move validates the event before writing anything', () => {
  const { dir, i } = item();
  assert.throws(() => cp.move({ dir, itemDir: i, checkpoint: EXAMPLE, event: { ...started, kind: 'nope' }, now: NOW, account: 'a1' }), (e) => e.code === 'EVENT_INVALID');
  assert.deepStrictEqual(fs.readdirSync(i), []);
  assert.deepStrictEqual(eventLines(dir), []);
});

test('a crash before the append and a crash after it both end in exactly one line', () => {
  for (const crashAfterAppend of [false, true]) {
    const { dir, i } = item();
    const full = require(path.join(LIB, 'engine', 'events')).completeEvent({ event: started, now: NOW, account: 'a1' });
    // The state move leaves when the engine dies after its first write.
    cp.writeCheckpoint(i, cp.bump(EXAMPLE, { pending: full }), NOW);
    if (crashAfterAppend) {
      fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(full)}\n`);
    }
    const r = cp.replayPending({ dir, itemDir: i, now: NOW, account: 'a1' });
    assert.strictEqual(r.replayed, true);
    assert.strictEqual(r.written, !crashAfterAppend);
    assert.strictEqual(eventLines(dir).length, 1);
    assert.strictEqual('pending' in cp.readCheckpoint(i), false);
    assert.deepStrictEqual(cp.replayPending({ dir, itemDir: i, now: NOW, account: 'a1' }).replayed, false);
    assert.strictEqual(eventLines(dir).length, 1);
  }
});

test('replayPending on an item without a checkpoint does nothing', () => {
  const { dir, i } = item();
  assert.deepStrictEqual(cp.replayPending({ dir, itemDir: i, now: NOW, account: 'a1' }), { replayed: false, written: false, checkpoint: null });
});

test('removeCard deletes the card (a restore to a try that started with none), is fine when it is absent, and refuses a link', () => {
  const { i } = item();
  cp.removeCard(i);
  cp.writeCard(i, 'CARD 1\n');
  cp.removeCard(i);
  assert.strictEqual(cp.readCard(i), null);
  fs.writeFileSync(path.join(i, 'elsewhere'), 'x');
  fs.symlinkSync(path.join(i, 'elsewhere'), path.join(i, 'handoff-card.txt'));
  assert.throws(() => cp.removeCard(i), (e) => e.code === 'ENGINE_FILE_IS_LINK');
  assert.ok(fs.existsSync(path.join(i, 'elsewhere')));
});

test('card, admit and material round trip; absent reads as null; no temporary file stays', () => {
  const { i } = item();
  assert.deepStrictEqual([cp.readCard(i), cp.readAdmit(i), cp.readMaterial(i)], [null, null, null]);
  cp.writeCard(i, 'CARD 1\nItem: x\n');
  cp.writeAdmit(i, { title: 't', body: 'b' });
  cp.writeMaterial(i, { kind: 'brief' });
  assert.strictEqual(cp.readCard(i), 'CARD 1\nItem: x\n');
  assert.deepStrictEqual(cp.readAdmit(i), { title: 't', body: 'b' });
  assert.deepStrictEqual(cp.readMaterial(i), { kind: 'brief' });
  assert.deepStrictEqual(fs.readdirSync(i).sort(), ['admit.json', 'handoff-card.txt', 'material.json']);
  fs.writeFileSync(path.join(i, 'admit.json'), '{bad');
  assert.throws(() => cp.readAdmit(i), (e) => e.code === 'CHECKPOINT_UNPARSEABLE');
});

test('a checkpoint that is a link is not written through', () => {
  const { i } = item();
  const target = path.join(tmp(), 'elsewhere');
  fs.writeFileSync(target, 'keep');
  fs.symlinkSync(target, path.join(i, 'checkpoint.json'));
  assert.throws(() => cp.writeCheckpoint(i, EXAMPLE, NOW), /link/);
  assert.throws(() => cp.readCheckpoint(i), /link/);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep');
});

test('assertItemFolder accepts an items/{name} folder and refuses any other, items/.. included; the engine has no in-place folder delete', () => {
  const { dir, i } = item();
  assert.throws(() => cp.assertItemFolder(`${dir}${path.sep}items${path.sep}..`, 'x'), (e) => e.code === 'CHECKPOINT_BAD_ITEM' && /^x takes/.test(e.message));
  assert.throws(() => cp.assertItemFolder(dir), (e) => e.code === 'CHECKPOINT_BAD_ITEM');
  assert.strictEqual(cp.assertItemFolder(i), path.resolve(i));
  assert.strictEqual(cp.removeItem, undefined, 'workspace.remove is the one way an item folder goes (it takes the folder away by rename first)');
});

test('move stopped before its append leaves the patch and pending on disk, and replay ends in one line', () => {
  const { dir, i } = item();
  let calls = 0;
  const validate = (e) => { if (++calls === 2) throw new Error('stopped before the append'); return require(path.join(LIB, 'engine', 'shapes')).validateEvent(e); };
  const patch = { last: { station: 'build', step: 'implement', try: 2 } };
  assert.throws(() => cp.move({ dir, itemDir: i, checkpoint: EXAMPLE, patch, event: started, now: NOW, account: 'a1', validate }), /stopped before/);
  const onDisk = cp.readCheckpoint(i);
  assert.strictEqual(onDisk.last.try, 2);
  assert.strictEqual(onDisk.pending.kind, 'started');
  assert.deepStrictEqual(eventLines(dir), []);
  const r = cp.replayPending({ dir, itemDir: i, now: NOW, account: 'a1' });
  assert.deepStrictEqual([r.replayed, r.written, eventLines(dir).length], [true, true, 1]);
});

test('move whose final write fails leaves the event appended and pending set, and replay does not double it', () => {
  const { dir, i } = item();
  const real = fs.renameSync;
  let renames = 0;
  fs.renameSync = (...a) => { if (++renames === 2) throw new Error('EIO on the second checkpoint write'); return real(...a); };
  try { assert.throws(() => cp.move({ dir, itemDir: i, checkpoint: EXAMPLE, event: started, now: NOW, account: 'a1' }), /EIO/); } finally { fs.renameSync = real; }
  assert.strictEqual(eventLines(dir).length, 1);
  assert.ok(cp.readCheckpoint(i).pending);
  const r = cp.replayPending({ dir, itemDir: i, now: NOW, account: 'a1' });
  assert.deepStrictEqual([r.replayed, r.written, eventLines(dir).length], [true, false, 1]);
});

test('move appends an unreplayed pending first, even when the passed checkpoint is a stale copy', () => {
  const { dir, i } = item();
  let calls = 0;
  const shapes = require(path.join(LIB, 'engine', 'shapes'));
  const validate = (e) => { if (++calls === 2) throw new Error('stopped'); return shapes.validateEvent(e); };
  assert.throws(() => cp.move({ dir, itemDir: i, checkpoint: EXAMPLE, event: started, now: NOW, account: 'a1', validate }), /stopped/);
  cp.move({ dir, itemDir: i, checkpoint: EXAMPLE, event: { ...started, try: 3 }, now: NOW, account: 'a1' });
  assert.deepStrictEqual(eventLines(dir).map((l) => l.try), [2, 3]);
});

test('additive fields are checked inside: ends reason and card, held question, pending key', () => {
  const { i } = item();
  for (const [key, bad] of [['ends', [{ outcome: 'ended', reason: 5 }]], ['ends', [{ outcome: 'ended', card: 5 }]], ['held', { reason: 'gap', text: 't', question: 5 }], ['pending', {}]]) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { [key]: bad }), NOW), new RegExp(`${key} must be`));
  }
});

test('waitsForYou: held, a question, neither, and null', () => {
  assert.strictEqual(cp.waitsForYou({ held: { reason: 'gap', text: 't' } }), true);
  assert.strictEqual(cp.waitsForYou({ question: { id: 1, kind: 'gap', offers: ['change'] } }), true);
  assert.strictEqual(cp.waitsForYou({ held: null, question: null }), false);
  assert.strictEqual(cp.waitsForYou(null), false);
});

test('the Accept keys round trip; a wrong one is refused with the key named', () => {
  const { i } = item();
  const takeOut = { step: 'pushing', branch: 'b', commit: 'c', answer: 5 };
  const ok = (patch) => { cp.writeCheckpoint(i, cp.bump(EXAMPLE, patch), NOW); return cp.readCheckpoint(i); };
  assert.deepStrictEqual(ok({ question: { id: 3, kind: 'accept', offers: ['accept', 'change', 'take-out'] } }).question.offers, ['accept', 'change', 'take-out']);
  for (const step of cp.TAKE_OUT_STEPS) assert.strictEqual(ok({ takeOut: { ...takeOut, step, note: 'n', pr: 9, mergeCommit: 'm', probed: 'p' } }).takeOut.step, step);
  assert.strictEqual(ok({ takeOut: null }).takeOut, null);
  assert.deepStrictEqual(ok({ takeOut }).takeOut, takeOut, 'a bare take-out round trips as written');
  assert.strictEqual(ok({ verdict: 'accept' }).verdict, 'accept');
  assert.strictEqual(ok({ verdict: 'changes-requested' }).verdict, 'changes-requested');
  assert.deepStrictEqual(ok({ guardedTouched: ['a.js'] }).guardedTouched, ['a.js']);
  assert.strictEqual(ok({ guardedTouched: null }).guardedTouched, null);
  assert.deepStrictEqual(ok({ screenTouched: ['a.js'] }).screenTouched, ['a.js']);
  assert.strictEqual(ok({ screenTouched: null }).screenTouched, null);
  for (const v of [true, false, null]) assert.strictEqual(ok({ squashedByEngine: v }).squashedByEngine, v);
  const { answer, ...noAnswer } = takeOut;
  for (const [key, bad] of [['takeOut', { ...takeOut, step: 'later' }], ['takeOut', noAnswer], ['takeOut', { ...takeOut, probed: 7 }], ['takeOut', { ...takeOut, pr: '9' }], ['verdict', 'yes'], ['guardedTouched', 'a.js'], ['screenTouched', 'a.js'], ['squashedByEngine', 'yes']]) {
    assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { [key]: bad }), NOW), new RegExp(`${key} must be`));
  }
});

test('atAccept and waitsForYou: an item at merge · clean-up waits for you until its verdict, and not while a take-out runs with no question', () => {
  const last = { station: 'merge', step: 'clean-up', try: 1 };
  const takeOut = (step) => ({ step, branch: 'b', commit: 'c', answer: 5 });
  const question = { id: 3, kind: 'accept', offers: ['accept', 'change', 'take-out'] };
  assert.strictEqual(cp.atAccept({ last }), true);
  assert.strictEqual(cp.waitsForYou({ last }), true);
  assert.strictEqual(cp.atAccept({ last, verdict: 'accept' }), false);
  assert.strictEqual(cp.waitsForYou({ last, verdict: 'accept' }), false);
  assert.strictEqual(cp.waitsForYou({ last, takeOut: takeOut('merged'), question: null }), false);
  assert.strictEqual(cp.waitsForYou({ last, takeOut: takeOut('red'), question }), true);
  assert.strictEqual(cp.atAccept({ last, takeOut: takeOut('red'), question }), true);
  assert.strictEqual(cp.atAccept({ last, takeOut: takeOut('merged'), question: null }), false);
  // a take-out at `pushing` keeps the question until the revert is opened: it is the engine's work, not a question
  for (const step of cp.TAKE_OUT_STEPS.filter((x) => x !== 'red')) {
    assert.strictEqual(cp.atAccept({ last, takeOut: takeOut(step), question }), false, step);
    assert.strictEqual(cp.waitsForYou({ last, takeOut: takeOut(step), question }), false, step);
    assert.strictEqual(cp.takingOut({ takeOut: takeOut(step) }), true, step);
  }
  assert.strictEqual(cp.takingOut({ takeOut: takeOut('red') }), false);
  assert.strictEqual(cp.takingOut({ takeOut: null }), false);
  assert.strictEqual(cp.atAccept({ question: false, held: false }), false);
  assert.strictEqual(cp.waitsForYou({ question: false, held: false }), false);
});

test('sweepTemps removes stranded temporary files older than the minimum age, from the engine folder, requests and items', () => {
  const files = require(path.join(LIB, 'engine', 'files'));
  const { dir, i } = item();
  fs.mkdirSync(path.join(dir, 'requests'));
  const strays = [path.join(dir, '.lock.tmp-1-abcd1234'), path.join(dir, 'requests', '.1-ab.json.tmp-2-abcd1234'), path.join(i, '.checkpoint.json.tmp-3-abcd1234')];
  for (const f of strays) fs.writeFileSync(f, 'x');
  fs.writeFileSync(path.join(i, 'checkpoint.json'), '{}');
  assert.strictEqual(files.sweepEngine(dir).removed, 0); // too young
  assert.strictEqual(files.sweepEngine(dir, { minAgeMs: 60000, now: Date.now() + 120000 }).removed, 3);
  assert.ok(strays.every((f) => !fs.existsSync(f)));
  assert.ok(fs.existsSync(path.join(i, 'checkpoint.json')));
});

test('sweepEngine removes the items/.gone-* folders a removal left behind, and leaves an item folder alone', () => {
  const files = require(path.join(LIB, 'engine', 'files'));
  const { dir, i } = item();
  fs.writeFileSync(path.join(i, 'checkpoint.json'), '{}');
  const gone = path.join(dir, 'items', '.gone-0123abcd');
  fs.mkdirSync(path.join(gone, 'work', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(gone, 'work', 'sub', 'f'), 'x');
  const lookalike = path.join(dir, 'items', 'gone-0123abcd');
  fs.mkdirSync(lookalike);
  assert.deepStrictEqual(files.sweepEngine(dir), { removed: 1, failed: [] });
  assert.strictEqual(fs.existsSync(gone), false);
  assert.ok(fs.existsSync(lookalike) && fs.existsSync(path.join(i, 'checkpoint.json')));
  assert.deepStrictEqual(files.sweepEngine(dir), { removed: 0, failed: [] });
});

test('sweepEngine returns the .gone-* folders it could not delete, by path, and counts only what it removed', (t) => {
  const files = require(path.join(LIB, 'engine', 'files'));
  const { dir } = item();
  const stuck = path.join(dir, 'items', '.gone-0123abcd');
  const fine = path.join(dir, 'items', '.gone-4567abcd');
  fs.mkdirSync(stuck);
  fs.mkdirSync(fine);
  const real = fs.rmSync;
  t.after(() => { fs.rmSync = real; });
  fs.rmSync = (p, o) => { if (String(p) === stuck) throw Object.assign(new Error('locked'), { code: 'EPERM' }); return real(p, o); };
  assert.deepStrictEqual(files.sweepEngine(dir), { removed: 1, failed: [stuck] });
  assert.ok(fs.existsSync(stuck) && !fs.existsSync(fine));
});

test('AC4.1: sweepEngine leaves kept-streams byte-identical', () => {
  // resume.sweepLeftovers and the clone sweep act only inside one item folder; sweepEngine walks items/ and the engine folder's own temps.
  const files = require(path.join(LIB, 'engine', 'files'));
  const { dir } = item();
  const kept = path.join(dir, 'kept-streams', 'widgets-7-1');
  fs.mkdirSync(kept, { recursive: true });
  const stream = path.join(kept, 'build-1-1.out.jsonl');
  const stray = path.join(kept, '.x.tmp-1-ab');
  fs.writeFileSync(stream, Buffer.from('{"a":"å"}\n{"b":2}'));
  fs.writeFileSync(stray, 'x');
  const before = [stream, stray].map((f) => fs.readFileSync(f));
  files.sweepEngine(dir, { minAgeMs: 0, now: Date.now() + 120000 });
  assert.deepStrictEqual(fs.readdirSync(kept).sort(), ['.x.tmp-1-ab', 'build-1-1.out.jsonl']);
  assert.ok([stream, stray].every((f, k) => fs.readFileSync(f).equals(before[k])));
});

test('readAll lists the readable checkpoints in folder order, skips hidden and empty folders, names the damaged ones and applies the caller filter', () => {
  const dir = tmp();
  const write = (name, body) => { const i = path.join(dir, 'items', name); fs.mkdirSync(i, { recursive: true }); if (body !== null) fs.writeFileSync(path.join(i, 'checkpoint.json'), body); };
  cp.writeCheckpoint(cp.itemDir(dir, 'a', 2), EXAMPLE, () => new Date(EXAMPLE.at));
  cp.writeCheckpoint(cp.itemDir(dir, 'b', 1), { ...EXAMPLE, item: 'acme/b#1' }, () => new Date(EXAMPLE.at));
  write('c', '{ nope');
  write('d', null);
  write('.hidden', JSON.stringify(EXAMPLE));
  const damaged = new Set();
  assert.deepStrictEqual(cp.readAll(dir, { damaged }).map((c) => c.item), [EXAMPLE.item, 'acme/b#1']);
  assert.deepStrictEqual([...damaged], ['c']);
  assert.deepStrictEqual(cp.readAll(dir, { accept: (c) => c.item === 'acme/b#1' }).map((c) => c.item), ['acme/b#1']);
  assert.deepStrictEqual(cp.readAll(path.join(dir, 'none')), []);
});

test('deputyCall and deputyAnswered validate, including step refused and posted true; wrong types and steps fail; question id null only beside step decided', () => {
  const call = { ask: 2, hold: 'no-ci-run', step: 'passed', standIn: null, tally: 't', points: 1, reading: 'r', failing: ['a'] };
  const round = (extra) => { const { i } = item(); cp.writeCheckpoint(i, cp.bump(EXAMPLE, extra), NOW); return cp.readCheckpoint(i); };
  assert.deepStrictEqual(round({ deputyCall: call }).deputyCall, call);
  for (const step of ['calling', 'failed', 'decided', 'commented', 'refused']) round({ deputyCall: { ...call, step } });
  round({ deputyCall: { ...call, step: 'refused', standIn: 'not-sure', answer: 'run-again', posted: true } });
  round({ deputyCall: null, deputyAnswered: null });
  assert.deepStrictEqual(round({ deputyAnswered: { ask: 2, hold: 'no-ci-run', decision: 'change' } }).deputyAnswered, { ask: 2, hold: 'no-ci-run', decision: 'change' });
  for (const bad of [{ ...call, step: 'later' }, { ...call, ask: 0 }, { ...call, hold: 'nope' }, { ...call, standIn: 'sleepy' }, { ...call, failing: ['a', 'b', 'c', 'd'] }, { ...call, posted: false }, { ...call, answer: 'merge' }, 'x']) refuses('deputyCall', bad);
  for (const bad of [{ ask: 2, hold: 'no-ci-run', decision: 'merge' }, { ask: 0, hold: 'no-ci-run', decision: 'change' }, { ask: 2, hold: 'x', decision: 'change' }]) refuses('deputyAnswered', bad);
  const q = { id: null, kind: 'no-ci-run', offers: ['run-again'] };
  round({ question: q, deputyCall: { ...call, step: 'decided' } });
  assert.throws(() => cp.writeCheckpoint(item().i, cp.bump(EXAMPLE, { question: q }), NOW), /question.id may be null/);
  assert.throws(() => cp.writeCheckpoint(item().i, cp.bump(EXAMPLE, { question: q, deputyCall: { ...call, step: 'commented' } }), NOW), /question.id/);
  assert.throws(() => cp.writeCheckpoint(item().i, cp.bump(EXAMPLE, { question: { ...q, id: 0 }, deputyCall: { ...call, step: 'decided' } }), NOW), /question must be/);
});

test('#6956 AC21.4: deputyDrafted, draftSent, a drafted deputyCall with day, and pickup.draftUse validate; wrong shapes fail', () => {
  const call = { ask: 2, hold: 'ceiling', step: 'drafted', standIn: 'drafted', cause: 'drafted', answer: 'change', note: 'n', quotes: ['q'], day: { date: '2026-12-11', used: 0, limit: 0.1 } };
  const round = (extra) => { const { i } = item(); cp.writeCheckpoint(i, cp.bump(EXAMPLE, extra), NOW); return cp.readCheckpoint(i); };
  const drafted = { ask: 2, hold: 'ceiling', answer: 'change' };
  const got = round({ deputyDrafted: drafted, draftSent: true, deputyCall: call, pickup: { answer: 5, draftUse: 'edited' } });
  assert.deepStrictEqual([got.deputyDrafted, got.draftSent, got.deputyCall, got.pickup], [drafted, true, call, { answer: 5, draftUse: 'edited' }]);
  round({ deputyDrafted: null, draftSent: null });
  for (const draftUse of ['as-written', 'not-used']) round({ pickup: { answer: 5, draftUse } });
  assert.deepStrictEqual(round({ deputyDrafted: { ...drafted, answer: 'run-again', hold: 'no-ci-run' } }).deputyDrafted, { ask: 2, hold: 'no-ci-run', answer: 'run-again' });
  for (const bad of [{ ...drafted, ask: 0 }, { ...drafted, answer: 'merge' }, { ...drafted, hold: 'nope' }, 'x']) refuses('deputyDrafted', bad);
  refuses('draftSent', false);
  refuses('pickup', { answer: 5, draftUse: 'kept' });
  for (const day of [{ ...call.day, used: -1 }, { ...call.day, limit: -0.1 }, { ...call.day, date: '12/11/2026' }, { date: '2026-12-11', used: 0 }, 'x']) refuses('deputyCall', { ...call, day });
});

test('#6956 AC14.1: draftAsked is true only while the drafted question is the pending one', () => {
  const base = { asked: 2, held: { reason: 'ceiling', text: '' }, question: { id: 9, kind: 'ceiling', offers: ['change', 'stop'] }, deputyDrafted: { ask: 2, hold: 'ceiling', answer: 'change' } };
  assert.strictEqual(cp.draftAsked(base), true);
  for (const bad of [{ asked: 3 }, { held: null }, { question: null }, { held: { reason: 'gap', text: '' } }, { deputyDrafted: undefined }, { deputyDrafted: null }]) {
    assert.strictEqual(cp.draftAsked({ ...base, ...bad }), false, JSON.stringify(bad));
  }
});

test('#6956: draftOwed gives the patch and the event part of a sent draft\'s outcome, both empty when none is owed', () => {
  for (const outcome of ['merged', 'held-again', 'stopped']) {
    assert.deepStrictEqual(cp.draftOwed({ draftSent: true }, outcome), { patch: { draftSent: null }, event: { draftOutcome: outcome } }, outcome);
  }
  for (const none of [{ draftSent: null }, {}, null]) assert.deepStrictEqual(cp.draftOwed(none, 'merged'), { patch: {}, event: {} }, JSON.stringify(none));
  assert.throws(() => cp.draftOwed({ draftSent: true }, 'kept'), /kept is not a draft outcome/);
});

test('#7021: phaseOf sends a medium item to the plan station after the workspace, a small one to implement', () => {
  const cpAt = (route, last, extra = {}) => ({ ...EXAMPLE, route, last, ...extra });
  const ws = { station: 'schedule', step: 'workspace', try: 0 };
  assert.strictEqual(cp.phaseOf(cpAt('medium', ws)), 'plan');
  assert.strictEqual(cp.phaseOf(cpAt('small', ws)), 'implement');
  assert.strictEqual(cp.phaseOf(cpAt(undefined, ws)), 'implement', 'a checkpoint with no route is the small route');
  const pw = { station: 'plan', step: 'write', try: 1 };
  assert.strictEqual(cp.phaseOf(cpAt('medium', pw)), 'plan');
  assert.strictEqual(cp.phaseOf(cpAt('medium', pw, { planState: 'written' })), 'plan-check');
  assert.strictEqual(cp.phaseOf(cpAt('medium', pw, { planState: 'ceiling' })), 'plan-check');
  assert.strictEqual(cp.phaseOf(cpAt('medium', pw, { planState: 'too-large' })), 'plan-check');
});

test('#7021: planState, planInput and planSize are checked when present', () => {
  const { i } = item();
  const bad = (patch, re) => assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, patch), NOW), re);
  bad({ planState: 'bogus' }, /planState/);
  bad({ planInput: 'abc' }, /planInput/);
  bad({ planSize: { tokens: -1, may: 0, parts: [] } }, /planSize/);
  bad({ planSize: { tokens: 1, may: 0, parts: [{ kind: 'x', tokens: 1.5 }] } }, /planSize/);
  const ok = { planState: 'written', planInput: 'a'.repeat(64), planSize: { tokens: 10, may: 20, parts: [{ kind: 'brief', tokens: 4 }, { kind: 'file', name: 'a.js', tokens: 6 }] } };
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, ok), NOW);
  assert.strictEqual(cp.readCheckpoint(i).planState, 'written');
});

test('#7023: tasksOf gives the defaults of a medium checkpoint with no tasks and never mutates it', () => {
  const c = { ...EXAMPLE, route: 'medium' };
  assert.deepStrictEqual(cp.tasksOf(c), { current: null, built: [], trips: {}, itemTrips: 0, from: null });
  assert.strictEqual('tasks' in c, false);
  const t = { current: 2, built: [1], trips: { 1: 1 }, itemTrips: 1, from: 'abc', split: { n: 2, of: 5 } };
  const out = cp.tasksOf({ ...c, tasks: t });
  assert.deepStrictEqual(out, t);
  out.built.push(9);
  assert.deepStrictEqual(t.built, [1]);
});

test('#7023: phaseOf on the medium route: plan.check, build.task, build.commit and test.affected; the small route is unchanged', () => {
  const at = (route, station, step, tryN, extra = {}) => ({ ...EXAMPLE, route, last: { station, step, try: tryN }, ...extra });
  assert.strictEqual(cp.phaseOf(at('medium', 'plan', 'check', 0)), 'task');
  assert.strictEqual(cp.phaseOf(at('medium', 'build', 'task', 0, { ends: [] })), 'task');
  assert.strictEqual(cp.phaseOf(at('medium', 'build', 'task', 1, { ends: [] })), 'task-checks');
  assert.strictEqual(cp.phaseOf(at('medium', 'build', 'task', 1, { ends: [{}] })), 'task');
  assert.strictEqual(cp.phaseOf(at('medium', 'build', 'commit', 0)), 'task-test');
  assert.strictEqual(cp.phaseOf(at('medium', 'test', 'affected', 0)), 'whole-test');
  assert.strictEqual(cp.phaseOf(at('medium', 'test', 'affected', 1)), 'review');
  assert.strictEqual(cp.phaseOf(at('small', 'build', 'commit', 0)), 'test');
  assert.strictEqual(cp.phaseOf(at('small', 'test', 'affected', 0)), 'review');
  assert.strictEqual(cp.phaseOf(at(undefined, 'test', 'affected', 0)), 'review');
  assert.strictEqual(cp.phaseOf(at('small', 'build', 'implement', 1, { ends: [] })), 'checks');
  for (const tryN of [0, 1]) assert.strictEqual(cp.phaseOf(at('small', 'build', 'task', tryN, { ends: [] })), 'unknown', 'a small checkpoint has no task phase');
  assert.strictEqual(cp.phaseOf(at('small', 'test', 'affected', 1)), 'review');
});

test('#7023: renumberAfterSplit shifts later tasks, drops the split task, keeps itemTrips and clears current and split', () => {
  const split2of5 = cp.renumberAfterSplit({ current: 2, built: [1], trips: {}, itemTrips: 0, from: null, split: { n: 2, of: 5 } }, { n: 2, of: 5, newOf: 6 });
  assert.deepStrictEqual(split2of5, { current: null, built: [1], trips: {}, itemTrips: 0, from: null });
  const t3 = cp.renumberAfterSplit({ current: 3, built: [1, 2, 4], trips: { 4: 1, 3: 2, 1: 1 }, itemTrips: 4, from: 'x', split: { n: 3, of: 5 } }, { n: 3, of: 5, newOf: 6 });
  assert.deepStrictEqual(t3, { current: null, built: [1, 2, 5], trips: { 1: 1, 5: 1 }, itemTrips: 4, from: 'x' });
  const zero = cp.renumberAfterSplit({ current: 2, built: [1, 3], trips: { 3: 1 }, itemTrips: 1, from: null }, { n: 2, of: 3, newOf: 3 });
  assert.deepStrictEqual(zero, { current: null, built: [1, 3], trips: { 3: 1 }, itemTrips: 1, from: null });
  const neg = cp.renumberAfterSplit({ current: 2, built: [1, 3], trips: { 3: 1 }, itemTrips: 0, from: null }, { n: 2, of: 3, newOf: 2 });
  assert.deepStrictEqual(neg, { current: null, built: [1, 2], trips: { 2: 1 }, itemTrips: 0, from: null });
});

test('#7024: renumberNotesAfterSplit numbers the review notes as renumberAfterSplit numbers the tasks', () => {
  const fix = { base: 'b', sent: 3, notes: [{ id: 'a', n: 4 }, { id: 'b', n: 6, start: 's' }, { id: 'c', n: 7, last: 8 }] };
  // the split note keeps its n and covers the tasks the split made; a later note shifts; an earlier one stays
  assert.deepStrictEqual(cp.renumberNotesAfterSplit(fix, { n: 6, of: 8, newOf: 10 }), { ...fix, notes: [{ id: 'a', n: 4 }, { id: 'b', n: 6, last: 8, start: 's' }, { id: 'c', n: 9, last: 10 }] });
  // a task that is no note's shifts the notes after it
  assert.deepStrictEqual(cp.renumberNotesAfterSplit(fix, { n: 2, of: 8, newOf: 9 }).notes.map((x) => [x.n, x.last]), [[5, undefined], [7, undefined], [8, 9]]);
  // a middle task of a split note split again: the note keeps its n, its last grows
  const three = { base: 'b', sent: 1, notes: [{ id: 'm', n: 6, last: 8, partFiles: ['x.js'] }, { id: 'z', n: 9 }] };
  assert.deepStrictEqual(cp.renumberNotesAfterSplit(three, { n: 7, of: 9, newOf: 11 }).notes, [{ id: 'm', n: 6, last: 10, partFiles: ['x.js'] }, { id: 'z', n: 11 }]);
  // a split note's last task split again: its last grows
  assert.deepStrictEqual(cp.renumberNotesAfterSplit(fix, { n: 8, of: 8, newOf: 10 }).notes.map((x) => [x.n, x.last]), [[4, undefined], [6, undefined], [7, 10]]);
  assert.deepStrictEqual(cp.renumberNotesAfterSplit(fix, { n: 6, of: 8, newOf: 8 }), fix);
  assert.strictEqual(cp.renumberNotesAfterSplit(undefined, { n: 1, of: 1, newOf: 2 }), undefined);
});

test('#7023: a tasks value of the wrong shape is refused with the key named', () => {
  const { i } = item();
  const good = { current: null, built: [1], trips: { 1: 1 }, itemTrips: 1, from: null };
  const bad = (tasks) => assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, { tasks }), NOW), /tasks/);
  bad('x'); bad({ ...good, current: 0 }); bad({ ...good, built: ['1'] }); bad({ ...good, trips: { a: 1 } }); bad({ ...good, trips: { 1: -1 } });
  bad({ ...good, itemTrips: 1.5 }); bad({ ...good, from: 5 }); bad({ ...good, split: { n: 1 } }); bad({ ...good, split: { n: 5, of: 4 } }); bad({ ...good, split: { n: 0, of: 4 } }); bad({ ...good, built: [1, 1] });
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { tasks: { ...good, current: 2, split: { n: 2, of: 4 } } }), NOW);
  assert.deepStrictEqual(cp.readCheckpoint(i).tasks.built, [1]);
});

test('#7024: the review keys round-trip in their shapes and a wrong shape is refused with the key named', () => {
  const { i } = item();
  const note = { id: 'f1', n: 2, last: 3, start: 'abc', from: 'a1', to: 'b2', files: ['x.js'], card: 'text', reads: 1 };
  const fix = { base: 'abc', notes: [note, { id: 'f2', n: 1 }], sent: 2 };
  const put = (over) => cp.writeCheckpoint(i, cp.bump(EXAMPLE, over), NOW);
  const bad = (key, v) => assert.throws(() => put({ [key]: v }), new RegExp(key));
  put({ reviewLeft: ['a.js'], reviewFiles: 4, reviewReads: { change: 1, fix: 0 }, reviewFix: fix });
  const got = cp.readCheckpoint(i);
  assert.deepStrictEqual([got.reviewLeft, got.reviewFiles, got.reviewReads, got.reviewFix], [['a.js'], 4, { change: 1, fix: 0 }, fix]);
  put({});
  assert.strictEqual('reviewFix' in cp.readCheckpoint(i), false);
  bad('reviewLeft', 'x'); bad('reviewLeft', [1]);
  bad('reviewFiles', -1); bad('reviewFiles', 1.5);
  bad('reviewReads', { change: -1, fix: 0 }); bad('reviewReads', { change: 1 }); bad('reviewReads', 3);
  bad('reviewFix', { ...fix, sent: 3 });
  bad('reviewFix', { ...fix, sent: -1 });
  bad('reviewFix', { ...fix, base: 5 });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, from: 'a' }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, from: 'a', to: 'b', files: [] }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, from: 'a', to: 'b', files: [], card: null }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 3, last: 2 }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 0 }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, reads: -1 }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, start: 5 }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ n: 1 }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, partFiles: [1] }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, partFiles: 'x.js' }] });
  put({ reviewFix: { ...fix, sent: 1, notes: [{ id: 'f', n: 1, partFiles: ['x.js'] }] } });
  // what a fix read left unread: readFiles and readLeft come together
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, readFiles: 2 }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, readLeft: ['x.js'] }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, readFiles: -1, readLeft: ['x.js'] }] });
  bad('reviewFix', { ...fix, sent: 1, notes: [{ id: 'f', n: 1, readFiles: 2, readLeft: [1] }] });
  put({ reviewFix: { ...fix, sent: 1, notes: [{ id: 'f', n: 1, readFiles: 2, readLeft: ['x.js'] }] } });
  put({ reviewFix: { base: 'a', notes: [{ id: 'f', n: 1, from: 'a', to: 'b', files: ['x'], card: 'c' }], sent: 0 } });
});

test('AC8.2 phaseOf: plan.check leads to task', () => {
  const last = { station: 'plan', step: 'check', try: 0 };
  assert.strictEqual(cp.phaseOf({ ...EXAMPLE, route: 'medium', last }), 'task');
});

test('phaseOf: plan.split at try 0 or a used try leads to split, a passed split back to plan-check', () => {
  const at = (n, ends) => ({ ...EXAMPLE, route: 'medium', ends, last: { station: 'plan', step: 'split', try: n } });
  assert.strictEqual(cp.phaseOf(at(0, [])), 'split');
  assert.strictEqual(cp.phaseOf(at(1, [{ outcome: 'failed' }])), 'split');
  assert.strictEqual(cp.phaseOf(at(1, [])), 'plan-check');
  assert.strictEqual(cp.phaseOf(at(2, [{ outcome: 'failed' }])), 'plan-check');
});

test('splits, splitting and planEnds validate when present and are refused when malformed', () => {
  const { i } = item();
  const bad = (patch, re) => assert.throws(() => cp.writeCheckpoint(i, cp.bump(EXAMPLE, patch), NOW), re);
  bad({ splits: -1 }, /splits/);
  bad({ splitting: 0 }, /splitting/);
  bad({ planEnds: 'x' }, /planEnds/);
  bad({ planEnds: [{ reason: 'x' }] }, /planEnds/);
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { splits: 0, splitting: 2, planEnds: [{ outcome: 'failed', reason: null }] }), NOW);
  const back = cp.readCheckpoint(i);
  assert.strictEqual(back.splitting, 2);
  assert.strictEqual(back.splits, 0);
  assert.strictEqual(back.planEnds.length, 1);
});

test('#7019: editLeft round-trips with each step and with step null; a wrong shape is refused with the key named', () => {
  assert.deepStrictEqual(cp.EDIT_LEFT_STEPS, ['labelled', 'reopened', 'released', 'replied']);
  const { i } = item();
  for (const step of [null, ...cp.EDIT_LEFT_STEPS]) {
    const editLeft = { edits: ['mark the digest entry #1426 as done by this item'], step };
    cp.writeCheckpoint(i, cp.bump(EXAMPLE, { editLeft }), NOW);
    assert.deepStrictEqual(cp.readCheckpoint(i).editLeft, editLeft, String(step));
  }
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { editLeft: null }), NOW);
  assert.strictEqual(cp.readCheckpoint(i).editLeft, null);
  for (const bad of [{ edits: [], step: null }, { edits: ['x'], step: 'closed' }, { edits: [5], step: null }, { edits: ['x'] }, 'x']) refuses('editLeft', bad);
});

test('#7019: askedEdits round-trips as a list of strings, empty included, and null; anything else is refused with the key named', () => {
  const { i } = item();
  for (const askedEdits of [[], ['close #13 as done'], null]) {
    cp.writeCheckpoint(i, cp.bump(EXAMPLE, { askedEdits }), NOW);
    assert.deepStrictEqual(cp.readCheckpoint(i).askedEdits, askedEdits);
  }
  for (const bad of ['x', [5], {}]) refuses('askedEdits', bad);
});
