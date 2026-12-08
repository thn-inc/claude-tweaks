'use strict';
// carryVerdict's two optional parameters (#6813): a caller's checkpoint `patch` and its own `event`, for an acceptance
// with no question on the checkpoint.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const { asked, decideds } = require('./accept-fixture');

const carry = (w, args) => {
  const s = makeState({ ctx: w.ctx(), deps: w.deps() });
  return accept.carryVerdict(s, w.cp(), { verdict: 'accept', byLabel: true, replied: () => {}, ...args });
};
const noQuestion = (w) => {
  const file = path.join(w.itemDir, 'checkpoint.json');
  fs.writeFileSync(file, JSON.stringify({ ...w.cp(), question: null }));
};

test('carryVerdict patch and event: an accept with no question writes the patch, keeps its own keys and appends the custom event once', async (t) => {
  const { w } = await asked(t);
  noQuestion(w);
  const before = w.events().length;
  const standIn = { by: 'clean-accepts', answer: true, rule: 1, day: '2026-12-08', count: 1 };
  carry(w, { patch: { asked: 3, standIn, verdict: 'x', afterAccept: null }, event: { kind: 'decided', station: 'accept', step: 'ask', decision: 'accept', by: 'clean-accepts' } });
  const cp = w.cp();
  assert.strictEqual(cp.asked, 3);
  assert.deepStrictEqual(cp.standIn, standIn);
  assert.strictEqual(cp.verdict, 'accept', 'the patch does not override the verdict');
  assert.ok(cp.afterAccept && cp.afterAccept.until && Array.isArray(cp.afterAccept.offers), 'nor the window');
  assert.strictEqual(cp.question, null);
  const added = w.events().slice(before).filter((e) => e.kind === 'decided');
  assert.strictEqual(added.length, 1);
  assert.strictEqual(added[0].by, 'clean-accepts');
  assert.strictEqual(added[0].openUntil, cp.afterAccept.until);
  assert.deepStrictEqual(added[0].openTo, cp.afterAccept.offers);
});

test('carryVerdict patch and event: with neither, the decided event is the usual one', async (t) => {
  const { w } = await asked(t);
  const before = decideds(w).length;
  carry(w, {});
  const added = decideds(w).slice(before);
  assert.strictEqual(added.length, 1);
  assert.deepStrictEqual([added[0].by, added[0].station, added[0].decision], ['maintainer', 'accept', 'accept']);
  assert.strictEqual(w.cp().verdict, 'accept');
});

test('carryVerdict patch and event: on the other verdict a patch lastAnswer never moves the move\'s own lastAnswer', async (t) => {
  const { w } = await asked(t);
  noQuestion(w);
  let seen = null;
  const keep = workspace.keepBuildStreams;
  t.mock.method(workspace, 'keepBuildStreams', (...a) => { seen = w.cp(); return keep(...a); });
  const s = makeState({ ctx: w.ctx(), deps: w.deps() });
  accept.carryVerdict(s, w.cp(), { verdict: 'changes-requested', byLabel: true, replied: () => {}, patch: { lastAnswer: 99, asked: 4 } });
  assert.notStrictEqual(seen.lastAnswer, 99, 'the patch does not set it');
  assert.strictEqual(seen.asked, 4, 'the rest of the patch is written');
  assert.strictEqual(seen.verdict, 'changes-requested');
});
