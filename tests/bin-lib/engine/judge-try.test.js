'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const build = require('../../../plugin/bin/lib/engine/build');
const judgeTry = require('../../../plugin/bin/lib/engine/judge-try');
const { cardText } = require('./engine-world');

// A card text holding the six labels plus a Needs: line between Open: and STATUS:.
function cardWith({ status = 'partial', needs = 'Needs: network to add the package yaml', open = 'nothing.', did = 'Did: a change.', changed = 'Changed: src/a.js (1 line)' } = {}) {
  const lines = ['CARD 1', 'Item: x#7 — Do a thing', did, changed, 'Decided: the smallest one.', 'For the next step: nothing.', `Open: ${open}`];
  if (needs) lines.push(needs);
  lines.push(`STATUS: ${status}`);
  return `${lines.join('\n')}\n`;
}
const endedWith = (text, outcome = 'ended') => ({ outcome, card: build.cardResult({ kind: 'text', text }, 4000) });

test('AC1.1-wider: a partial card with Needs: network gives back with the word, the words and the built text', () => {
  const r = endedWith(cardWith());
  assert.deepEqual(judgeTry.givesBackAtBuild(r, { wider: true }), { need: 'network', words: 'to add the package yaml', built: 'a change. Changed: src/a.js (1 line)' });
});

for (const need of ['network', 'tool', 'remove', 'rename', 'protected', 'sandbox']) {
  for (const status of ['done', 'partial', 'gap']) {
    test(`Needs: ${need} on a ${status} card gives back`, () => {
      const r = endedWith(cardWith({ status, needs: `Needs: ${need} some words`, open: status === 'gap' ? 'which one?' : 'nothing.' }));
      assert.equal(judgeTry.givesBackAtBuild(r, { wider: true }).need, need);
    });
  }
}

test('AC5.1: Needs: github with done-when: no gives nothing back; with done-when: yes gives back without the tail', () => {
  assert.equal(judgeTry.givesBackAtBuild(endedWith(cardWith({ needs: 'Needs: github open the issue; done-when: no' })), { wider: true }), null);
  const got = judgeTry.givesBackAtBuild(endedWith(cardWith({ needs: 'Needs: github open the issue; done-when: yes' })), { wider: true });
  assert.equal(got.need, 'github');
  assert.equal(got.words, 'open the issue');
});

test('AC3.1: Needs: other gives nothing back', () => {
  assert.equal(judgeTry.givesBackAtBuild(endedWith(cardWith({ needs: 'Needs: other something' })), { wider: true }), null);
});

test('wider false, undefined or the string "true" gives nothing back', () => {
  const r = endedWith(cardWith());
  for (const wider of [false, undefined, 'true']) assert.equal(judgeTry.givesBackAtBuild(r, { wider }), null);
  assert.equal(judgeTry.givesBackAtBuild(r), null);
});

test('a died or interrupted try gives nothing back; a ceiling with a valid card does', () => {
  const text = cardWith();
  assert.equal(judgeTry.givesBackAtBuild(endedWith(text, 'died'), { wider: true }), null);
  assert.equal(judgeTry.givesBackAtBuild(endedWith(text, 'interrupted'), { wider: true }), null);
  assert.equal(judgeTry.givesBackAtBuild(endedWith(text, 'ceiling'), { wider: true }).need, 'network');
});

test('an invalid, missing or too-long card, or a card with no Needs: line, gives nothing back', () => {
  const wider = true;
  assert.equal(judgeTry.givesBackAtBuild({ outcome: 'ended', card: build.cardResult({ kind: 'invalid', why: 'x' }, 4000) }, { wider }), null);
  assert.equal(judgeTry.givesBackAtBuild({ outcome: 'ended', card: build.cardResult({ kind: 'none' }, 4000) }, { wider }), null);
  assert.equal(judgeTry.givesBackAtBuild({ outcome: 'ended', card: build.cardResult({ kind: 'text', text: cardWith() }, 10) }, { wider }), null);
  assert.equal(judgeTry.givesBackAtBuild(endedWith(cardWith({ needs: null })), { wider }), null);
  assert.equal(judgeTry.givesBackAtBuild({ outcome: 'ended' }, { wider }), null);
});

test('built is the Did and Changed sections whole, whitespace collapsed; null when both are empty', () => {
  assert.equal(judgeTry.givesBackAtBuild(endedWith(cardText('partial').replace('Open: nothing.\n', 'Open: nothing.\nNeeds: tool a thing\n')), { wider: true }).built, 'a change. Changed: src/a.js (1 line)');
  const wrapped = cardWith({ did: 'Did: first\n  second   line', changed: 'Changed: a.js\n  b.js' });
  assert.equal(judgeTry.givesBackAtBuild(endedWith(wrapped), { wider: true }).built, 'first second line Changed: a.js b.js');
  const changedOnly = cardWith({ did: 'Did:', changed: 'Changed: src/a.js (1 line)' });
  assert.equal(judgeTry.givesBackAtBuild(endedWith(changedOnly), { wider: true }).built, 'Changed: src/a.js (1 line)');
  const empty = cardWith({ did: 'Did:', changed: 'Changed:' });
  assert.equal(judgeTry.givesBackAtBuild(endedWith(empty), { wider: true }).built, null);
});

// ---- #7216: a partial card's Open: text, and the shared split decision ----

const partialEntry = (opts) => judgeTry.buildEnd(endedWith(cardWith({ status: 'partial', needs: '', ...opts })), () => ({})).entry;

test("buildEnd keeps a partial card's Open: text on its entry", () => {
  const entry = partialEntry({ open: 'AC2 merge variant untested.\nAC14 a/b not tested.' });
  assert.equal(entry.card, 'partial');
  assert.equal(entry.open, 'AC2 merge variant untested.\nAC14 a/b not tested.');
});

test('buildEnd cuts the Open: text at WORK_LEFT_MAX', () => {
  const entry = partialEntry({ open: 'x'.repeat(3000) }); // the whole card must stay under cardResult's 4000
  assert.equal(judgeTry.WORK_LEFT_MAX, 2000);
  assert.equal(entry.open.length, judgeTry.WORK_LEFT_MAX);
});

test("WORK_LEFT_MAX is plan.split's work-left material limit, so a cut Open text never throws in splitInput", () => {
  const { splitStep } = require('../../../plugin/bin/lib/engine/plan');
  const { loadProcess } = require('../../../plugin/bin/lib/engine/shapes');
  assert.equal(judgeTry.WORK_LEFT_MAX, splitStep(loadProcess()).material['work-left']);
});

test('a partial card with no Open text gets no open key', () => {
  assert.equal('open' in partialEntry({ open: '' }), false);
});

const P = { outcome: 'ended', reason: null, card: 'partial', open: 'left' };
const CEIL = { outcome: 'ceiling', reason: 'turns', card: 'none' };
const SIL = { outcome: 'interrupted', reason: 'silence', card: null };

test('partialSplitEnd: the deciding end is the last non-silence end, and it must be a partial card', () => {
  assert.equal(judgeTry.partialSplitEnd([CEIL, P]), P);
  const P2 = { ...P, open: 'right' };
  assert.equal(judgeTry.partialSplitEnd([P, P2]), P2);
  assert.equal(judgeTry.partialSplitEnd([P, CEIL]), null);
  assert.equal(judgeTry.partialSplitEnd([P, { outcome: 'ended', card: 'none' }]), null);
  assert.equal(judgeTry.partialSplitEnd([P, SIL]), P);
  assert.equal(judgeTry.partialSplitEnd([]), null);
  assert.equal(judgeTry.partialSplitEnd([{ outcome: 'died', reason: 'x', card: null }, { outcome: 'died', reason: 'x', card: null }]), null);
});
