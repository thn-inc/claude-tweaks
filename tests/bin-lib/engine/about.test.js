'use strict';
// The about reader (#6954): what a held event carries beside its question block.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const checkpoint = require(path.join(LIB, 'checkpoint'));
const about = require(path.join(LIB, 'about'));
const { completeEvent } = require(path.join(LIB, 'events'));
const { cardSections, cardReading, aboutOf, passageLines, withAbout, ENVELOPE_ROOM, LINE_MAX } = about;

const SCRUB_TO = '<here>';
function fixture(t, { title = 'Do a thing', card = null, admit = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'about-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const itemDir = path.join(dir, 'item');
  fs.mkdirSync(itemDir);
  if (admit) checkpoint.writeAdmit(itemDir, { issue: { title } });
  if (card !== null) checkpoint.writeCard(itemDir, card);
  const s = { itemDir, scrub: (x) => String(x).split(dir).join(SCRUB_TO), proc: { handoffCard: 4000 } };
  return { s, dir, itemDir };
}
const CARD = (o = {}) => ['CARD 1', 'Item: r/x#7 — Do a thing', `Did: ${o.did ?? 'one'}`, '  two', 'Changed: src/a.js (1 line)', `Decided: ${o.decided ?? 'the smallest one.'}`,
  'For the next step: nothing.', `Open: ${o.open ?? 'a'}`, 'b', ...(o.reading ? [`Reading: ${o.reading}`] : []), `STATUS: ${o.status ?? 'partial'}`, ''].join('\n');

test('cardSections ends Open: at a Needs: line', () => {
  const s = cardSections('CARD 1\nDid: x\nOpen: which one?\nmore\nNeeds: other needs jq\nSTATUS: gap\n');
  assert.strictEqual(s.open, 'which one?\nmore');
  assert.strictEqual(s.status, 'gap');
});

test('AC1.1 AC1.2 AC1.3: cardSections reads each label to the next label, line breaks kept', () => {
  const s = cardSections(CARD());
  assert.strictEqual(s.did, 'one\n  two');
  assert.strictEqual(s.open, 'a\nb');
  assert.strictEqual(s.decided, 'the smallest one.');
  assert.strictEqual(s.status, 'partial');
  assert.strictEqual(cardSections('CARD 1\nSTATUS: done\nSTATUS: gap\n').status, 'gap');
});

test('AC1.4: a label the card does not carry is left out of card', (t) => {
  const { s } = fixture(t, { card: 'CARD 1\nDid: x\nOpen: y\nSTATUS: done\n' });
  const a = aboutOf(s);
  assert.ok(!('decided' in a.card));
  assert.deepStrictEqual(a.card, { did: 'x', open: 'y', status: 'done' });
});

test('AC1.1: aboutOf after a valid card holds the admitted title and the four texts', (t) => {
  const { s } = fixture(t, { card: CARD() });
  assert.deepStrictEqual(aboutOf(s), { title: 'Do a thing', card: { did: 'one\n  two', decided: 'the smallest one.', open: 'a\nb', status: 'partial' } });
});

test('AC2.1: no card writes card: null', (t) => {
  const { s } = fixture(t);
  assert.deepStrictEqual(aboutOf(s), { title: 'Do a thing', card: null });
});

test('AC3.1 AC3.2 AC3.3: a gap reading is read whole from the saved card, one line, cut at 2,000', (t) => {
  const long = [`${'x'.repeat(900)}`, `  ${'y'.repeat(900)}`, `  ${'z'.repeat(700)}`].join('\n');
  const { s } = fixture(t, { card: CARD({ reading: long, status: 'gap' }) });
  const a = aboutOf(s, { gap: true });
  assert.strictEqual(a.reading.length, 2000);
  assert.ok(!a.reading.includes('\n'));
  assert.ok(!('reading' in aboutOf(s)));
  const plain = fixture(t, { card: CARD({ status: 'gap' }) });
  assert.ok(!('reading' in aboutOf(plain.s, { gap: true })));
  assert.strictEqual(cardReading(CARD({ reading: 'a\n  b' })), 'a b');
});

test('a path the scrubber rewrites across character 2,000 of a gap reading leaves no raw prefix', (t) => {
  const f = fixture(t);
  const reading = `${'word '.repeat(396)}${path.join(f.dir, 'f'.repeat(30))} after`;
  assert.ok(reading.indexOf(f.dir) < 2000 && reading.indexOf(f.dir) + f.dir.length > 2000);
  checkpoint.writeCard(f.itemDir, CARD({ reading, status: 'gap' }));
  const a = aboutOf(f.s, { gap: true });
  assert.ok(a.reading.includes(SCRUB_TO), a.reading);
  assert.ok(!a.reading.includes(f.dir.slice(0, 15)), a.reading);
  assert.ok(a.reading.length <= 2000);
});

test('AC4.1 AC4.2 AC4.3 AC4.4: notes fit whole, openNotes counts every note, a first note over 2,000 is cut alone, no notes no keys', (t) => {
  const { s } = fixture(t);
  assert.deepStrictEqual(aboutOf(s, { notes: ['one\nline', 'two'] }), { title: 'Do a thing', card: null, reviewerNote: 'one line\ntwo', openNotes: 2 });
  const fit = aboutOf(s, { notes: ['a'.repeat(1500), 'b'.repeat(600), 'c'] });
  assert.strictEqual(fit.reviewerNote, 'a'.repeat(1500));
  assert.strictEqual(fit.openNotes, 3);
  const big = aboutOf(s, { notes: ['a'.repeat(2500), 'b'] });
  assert.strictEqual(big.reviewerNote, 'a'.repeat(2000));
  assert.strictEqual(big.openNotes, 2);
  for (const n of [null, []]) { const a = aboutOf(s, { notes: n }); assert.ok(!('reviewerNote' in a) && !('openNotes' in a)); }
});

test('AC8.1 AC8.2: the event texts are path-scrubbed and otherwise as written', (t) => {
  const f = fixture(t);
  const did = `Fixes #12 @someone <!-- [x](http://e.example) ${path.join(f.dir, 'f')}`;
  checkpoint.writeCard(f.itemDir, CARD({ did }));
  const a = aboutOf(f.s);
  assert.ok(a.card.did.includes('Fixes #12 @someone <!-- [x](http://e.example) '));
  assert.ok(a.card.did.includes(path.join(SCRUB_TO, 'f')));
  assert.ok(!a.card.did.includes(f.dir));
});

const eventAt = (extra = {}) => ({ v: 1, key: 'k', at: 'now', repo: 'o/n', item: 7, order: null, account: 'a', kind: 'held', station: 'build', step: 'work', reason: 'gap', question: { block: 'x' }, ...extra });
test('AC11.1 AC11.2 AC11.3 AC11.4 AC11.5: withAbout leaves about out when the line would pass 60,000 bytes', (t) => {
  const mk = (ch) => ({ title: ch.repeat(256), card: { did: ch.repeat(1334), decided: ch.repeat(1333), open: ch.repeat(1333), status: 'done' }, reading: ch.repeat(2000), reviewerNote: ch.repeat(2000), openNotes: 3 });
  const heavy = eventAt({ text: '\u0001'.repeat(4000) });
  const out = withAbout(heavy, mk('\u0001'));
  assert.ok(!('about' in out));
  assert.ok(Buffer.byteLength(JSON.stringify(out)) < LINE_MAX);
  const plain = withAbout(eventAt({ text: 'a'.repeat(4000) }), mk('a'));
  assert.ok('about' in plain);
  const { s } = fixture(t, { title: 'T'.repeat(400) });
  assert.strictEqual(aboutOf(s).title.length, 256);
  assert.strictEqual(withAbout(heavy, { unreadable: true }), heavy);
});

test('a secret-shaped title is redacted like the card texts', (t) => {
  const secret = 'ghp_' + 'a1B2c3D4e5'.repeat(4);
  const { s } = fixture(t, { title: `Rotate ${secret} now`, card: CARD() });
  assert.ok(!aboutOf(s).title.includes(secret), aboutOf(s).title);
});

test('AC3: a cut never ends on half an astral character', (t) => {
  const astral = '\u{1F600}';
  const { s } = fixture(t, { title: `${'t'.repeat(255)}${astral}`, card: CARD({ reading: `${'x'.repeat(1999)}${astral}y`, status: 'gap' }) });
  const a = aboutOf(s, { gap: true });
  assert.strictEqual(a.reading, 'x'.repeat(1999));
  assert.strictEqual(a.title, 't'.repeat(255));
  const n = aboutOf(s, { notes: [`${'n'.repeat(1999)}${astral}`] });
  assert.strictEqual(n.reviewerNote, 'n'.repeat(1999));
});

test('envelope: what the write path adds to an event, filled with the longest values, stays under ENVELOPE_ROOM', () => {
  const bare = { kind: 'held', station: 'build', step: 'implement', reason: 'gap' };
  // item-state's ev adds repo and item; events.completeEvent adds v, key, at, order and account (the config folder's name, up to 255 bytes)
  const filled = completeEvent({
    event: { repo: `${'o'.repeat(69)}/${'n'.repeat(70)}`, item: 9999999999999999, ...bare, v: 9999, key: 'f'.repeat(16), at: '2026-12-11T08:20:45.168Z', order: -9999999999999999 },
    now: Date.now(),
    account: 'a'.repeat(255),
  });
  assert.deepStrictEqual(Object.keys(filled).filter((k) => !(k in bare)).sort(), ['account', 'at', 'item', 'key', 'order', 'repo', 'v']);
  const added = Buffer.byteLength(JSON.stringify(filled)) - Buffer.byteLength(JSON.stringify(bare));
  assert.ok(added < ENVELOPE_ROOM, String(added));
});

test('AC6.1 AC6.2 AC6.3: passageLines orders the lines, drops a missing one, says no card, ends with the reading', () => {
  assert.deepStrictEqual(passageLines({ title: 't', card: { did: 'd', decided: 'e', open: 'o', status: 'gap' }, reading: 'r' }), [
    'What the worker left (its own words, not checked):', '  Did: d', '  Decided: e', '  Open: o', '  Status: gap', "  The worker's reading: r"]);
  assert.deepStrictEqual(passageLines({ title: 't', card: { open: 'o', did: 'd' } }), ['What the worker left (its own words, not checked):', '  Did: d', '  Open: o']);
  assert.deepStrictEqual(passageLines({ title: 't', card: null }), ['The worker left no card.']);
  assert.deepStrictEqual(passageLines({ unreadable: true }), ["The worker's card could not be read."]);
});

test('a card with no readable label says so under the heading', (t) => {
  const { s } = fixture(t, { card: 'CARD 1\nItem: r/x#7\nChanged: src/a.js\nSTATUS: unsure\n' });
  const a = aboutOf(s);
  assert.deepStrictEqual(a.card, {});
  assert.deepStrictEqual(passageLines(a), ['What the worker left (its own words, not checked):', '  (the card holds none of Did, Decided, Open or Status)']);
});

test('a repeated label line ends the section there', () => {
  const s = cardSections('CARD 1\nOpen: a\nb\nOpen: c\nSTATUS: done\n');
  assert.strictEqual(s.open, 'a\nb');
});

test('an unreadable card gives the marker', (t) => {
  const { s } = fixture(t, { card: CARD() });
  t.mock.method(checkpoint, 'readCard', () => { throw new Error('EIO'); });
  assert.deepStrictEqual(aboutOf(s), { unreadable: true });
});

test('a card with no admit.json gives title empty and the card; a bad admit too', (t) => {
  const { s } = fixture(t, { card: CARD(), admit: false });
  const a = aboutOf(s);
  assert.strictEqual(a.title, '');
  assert.strictEqual(a.card.did, 'one\n  two');
  t.mock.method(checkpoint, 'readAdmit', () => { throw new Error('bad'); });
  assert.strictEqual(aboutOf(s).title, '');
});

test('a CRLF card reads as its LF form', (t) => {
  const { s } = fixture(t, { card: CARD().replace(/\n/g, '\r\n') });
  assert.deepStrictEqual(aboutOf(s).card, { did: 'one\n  two', decided: 'the smallest one.', open: 'a\nb', status: 'partial' });
});

test('a title with a line break becomes one line', (t) => {
  const { s } = fixture(t, { title: 'a\n  b' });
  assert.strictEqual(aboutOf(s).title, 'a b');
});

test('a card text cut at the card limit never ends on half an astral character', (t) => {
  const { s } = fixture(t, { card: 'CARD 1\nDid: ' + 'x'.repeat(49) + '\u{1F600}tail\nOpen: y\nSTATUS: done\n' });
  s.proc.handoffCard = 50;
  const did = aboutOf(s).card.did;
  assert.strictEqual(did.length, 49);
  assert.strictEqual(did, 'x'.repeat(49));
  assert.ok(!/[\uD800-\uDBFF]$/.test(did));
});
