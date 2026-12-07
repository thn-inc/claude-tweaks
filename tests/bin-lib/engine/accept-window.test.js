'use strict';
// Kills inside the window after an acceptance (#6810): the change's `decided` event, and the closing pass's one reply.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const checkpoint = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine', 'checkpoint'));
const { accepted, asked, untilOf, decideds, replies, runOn, run, answer } = require('./accept-fixture');

const isoAt = (w, ms) => new Date(untilOf(w) + ms).toISOString();
const closedReplies = (w) => replies(w).filter((c) => c.body.startsWith('Change and Take out were open until'));
const isReplyTo = (c) => (x) => x.body.includes(`c${c.id} -->`);
const changeDecideds = (w) => decideds(w).filter((e) => e.decision === 'change');

// The first `decided` change move is killed: the trip back is written, its event is not.
function killAtDecided(t) {
  const real = checkpoint.move;
  const state = { kills: 0 };
  const mock = t.mock.method(checkpoint, 'move', (a) => {
    if (a.event && a.event.kind === 'decided' && a.event.decision === 'change' && state.kills++ === 0) throw new Error('killed before decided');
    return real(a);
  });
  return { state, restore: () => mock.mock.restore() };
}

for (const where of ['window', 'question']) {
  test(`AC6.1: a kill between the trip back and the decided event of a change (${where}) leaves exactly one decided event after the next run`, async (t) => {
    const { w } = where === 'window' ? await accepted(t) : await asked(t);
    answer(w, '/answer change fix it');
    const k = killAtDecided(t);
    await runOn(w).catch(() => null);
    k.restore();
    assert.strictEqual(k.state.kills, 1, 'the kill happened');
    assert.strictEqual(changeDecideds(w).length, 0);
    assert.strictEqual((await runOn(w)).end, 'at-build');
    assert.strictEqual(changeDecideds(w).length, 1);
    assert.deepStrictEqual(changeDecideds(w).map((e) => [e.station, e.step]), [['accept', 'ask']], 'recorded where the question was asked, not where the trip back left the item');
    assert.strictEqual(w.cp().question ?? null, null, 'the stand-in question is cleared with the event');
    assert.strictEqual(w.cp().changedAfterMerge, 1);
  });
}

test('AC10.13: a kill between the windowClosed reply and the write of lastAnswer posts no second reply when the next pass reads the late comment again', async (t) => {
  const { w } = await accepted(t);
  const c = answer(w, '/answer change late', { createdAt: isoAt(w, 1000) });
  w.now = untilOf(w) + 10000;
  const state = { kills: 0 };
  const real = checkpoint.writeCheckpoint;
  const posted = () => closedReplies(w).filter(isReplyTo(c)).length;
  t.mock.method(checkpoint, 'writeCheckpoint', (item, cp, now) => {
    if (cp.lastAnswer === c.id && posted() === 1 && state.kills++ === 0) throw new Error('killed before lastAnswer');
    return real(item, cp, now);
  });
  await assert.rejects(run(w), /killed before lastAnswer/);
  assert.strictEqual(state.kills, 1, 'the kill happened');
  assert.strictEqual(posted(), 1);
  assert.ok((w.cp().lastAnswer || 0) < c.id, 'the late comment is still unread');
  assert.deepStrictEqual(await run(w), { end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });
  assert.strictEqual(posted(), 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});
