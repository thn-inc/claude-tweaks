'use strict';
// Edit left for the maintainer (#7019): the Left-for-you lines at Accept, and the steps after an accept, over the engine world
// (real git, fake GitHub).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const { cardText } = require('./engine-world');
const { toAccept, toAcceptWithEdit, needsCard, EDIT_WORDS, run, questions, helds, writeCp } = require('./accept-fixture');

const EXPLAIN = '  No done-when line depends on it. After accept this issue stays open, labelled `edit-left`, until you close it.';

test('AC1.1: with the setting line on at admission and a card naming a github edit no done-when line depends on, the question carries the two lines after the Review line', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  const review = lines.findIndex((l) => l.startsWith('Review: '));
  assert.ok(review > 0, lines.join('\n'));
  assert.deepStrictEqual(lines.slice(review + 1, review + 3), [
    'Left for you, which no worker may do: mark the digest entry #1426 as done by this item (an edit on GitHub).',
    EXPLAIN,
  ]);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS], 'the question records the edits it showed');
  assert.ok(!w.cp().editLeft, 'nothing is carried out before the accept');
});

test('AC2.1: the same item with the setting line absent at admission gets today\'s question, byte for byte', async (t) => {
  const plain = await toAccept(t);
  await run(plain.w);
  const off = await toAcceptWithEdit(t, { wider: false });
  await run(off.w);
  // the two worlds differ only in the merge commit their own git made
  const body = (got) => questions(got.w)[0].body.split(got.sha7).join('<sha>');
  assert.strictEqual(body(off), body(plain));
  assert.ok(!body(off).includes('Left for you'));
  assert.deepStrictEqual(off.w.cp().askedEdits, []);
});

test('the Left-for-you words keep their issue references and make an @ mention inert, in the question and in the record', async (t) => {
  const { w } = await toAcceptWithEdit(t, { words: 'tell @someone that #1426 is done' });
  await run(w);
  const line = questions(w)[0].body.split('\n').find((l) => l.startsWith('Left for you'));
  assert.ok(line.includes('#1426'), line);
  assert.ok(line.includes('@\u200Bsomeone') && !line.includes('@someone'), line);
  // the record is the helper's own output (holds.quiet only runs over the posted question)
  assert.ok(w.cp().askedEdits[0].includes('#1426') && w.cp().askedEdits[0].includes('@\u200Bsomeone'), JSON.stringify(w.cp().askedEdits));
});

test('a failed read of the edits at ask time shows no Left-for-you line, records none and marks the question as needing a reading', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  // editsLeftOf's first read; the question's other reads of admit.json (about.js) already tolerate a throw, so only the edits read fails
  const m = t.mock.method(checkpoint, 'readAdmit', () => { throw new Error('unreadable'); });
  await run(w);
  m.mock.restore();
  const body = questions(w)[0].body;
  assert.ok(!body.includes('Left for you'), body);
  assert.deepStrictEqual(w.cp().askedEdits, []);
  assert.strictEqual(helds(w).pop().question.needsReading, true);
});

test('AC3.1: two different github edits, one named twice, give two Left-for-you lines and one explanation line; other needs give none', () => {
  const a = needsCard('add the label docs to #12');
  const b = needsCard('close #13 as done');
  const edits = accept.collectEdits([a, b, a, cardText('done'), needsCard('label #14', 'yes'), null]);
  assert.deepStrictEqual(edits, ['add the label docs to #12', 'close #13 as done']);
  assert.deepStrictEqual(accept.leftForYouLines(edits), [
    'Left for you, which no worker may do: add the label docs to #12 (an edit on GitHub).',
    'Left for you, which no worker may do: close #13 as done (an edit on GitHub).',
    EXPLAIN,
  ]);
  assert.deepStrictEqual(accept.leftForYouLines([]), []);
  const network = cardText('done').replace('\nSTATUS: done', '\nNeeds: network to add the package `yaml`\nSTATUS: done');
  assert.deepStrictEqual(accept.collectEdits([network]), []);
  assert.deepStrictEqual(accept.leftForYouOf(['x', ...accept.leftForYouLines(edits), 'Left for you, which no worker may do: no tail'].join('\r\n')), edits);
});

test('the edit\'s words pass the model-words path: a path of the engine folder shows as <engine folder>, never the path', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  checkpoint.writeCard(w.itemDir, needsCard(`attach ${path.join(w.dir, 'allowance.json')} to #9`));
  await run(w);
  const line = questions(w)[0].body.split('\n').find((l) => l.startsWith('Left for you'));
  assert.ok(line.includes('engine folder'), line); // the scrubber's <engine folder>, its < escaped as every < of a model's text
  assert.ok(!line.includes(w.dir), line);
});

test('a long edit is cut whole: an escape or an astral character at the 200 boundary is never split', async (t) => {
  const escape = await toAcceptWithEdit(t, { words: `${'a'.repeat(198)}<b>` });
  await run(escape.w);
  const [shown] = escape.w.cp().askedEdits;
  assert.ok(!/&[#\w]*$/.test(shown), shown); // no half of the &lt; escape
  const astral = await toAcceptWithEdit(t, { words: `${'a'.repeat(199)}\u{1F600}b` });
  await run(astral.w);
  const [words] = astral.w.cp().askedEdits;
  assert.ok(words.isWellFormed(), 'no lone surrogate');
  assert.ok(words.endsWith('\u{1F600}'), words.slice(-4));
});

test('a resume that finds its question posted records the edits that question shows, not a fresh read', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  await run(w);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS]);
  // a kill after the post, before the move: the checkpoint is as before the question, and the card has changed since
  writeCp(w, { question: null, asked: 0, askedEdits: null });
  checkpoint.writeCard(w.itemDir, needsCard('close #99 as done'));
  await run(w);
  assert.strictEqual(questions(w).length, 1, 'the posted question is found, not posted again');
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS]);
});
