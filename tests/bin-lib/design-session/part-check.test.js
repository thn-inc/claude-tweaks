'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readText } = require('../../helpers/read-skill');
const {
  composePartCheckBrief, parsePartCheckReply, storyboardHeadings, designSections,
} = require('../../../plugin/bin/lib/design-session/part-check');

const FIXTURES = path.resolve(__dirname, '..', '..', 'fixtures', 'design-session', 'part-check');
const BRIEFS = readText(path.resolve(__dirname, '..', '..', '..', 'plugin', 'skills', 'design', 'reader-briefs.md'));
const fixture = (name) => readText(path.join(FIXTURES, name));
const units = (name) => JSON.parse(fixture(name));

const STORYBOARD = fixture('storyboard.md');
const CTX = {
  parts: ['Event log', 'Writer', 'Reader', 'Old'],
  filedParts: ['Old'],
  storyboard: { headings: storyboardHeadings(STORYBOARD) },
  designSections: designSections(fixture('design.md')),
};
const parse = (text, ctx = CTX) => parsePartCheckReply(text, ctx);

function finding({ part = 'Event log', against = 'storyboard', where = 'Interrupted run', settle = 'source' } = {}) {
  return ['FINDING', `PART: ${part}`, `AGAINST: ${against}`, `WHERE: ${where}`, 'PART-SAYS: x', 'SOURCE-SAYS: y', `SETTLE: ${settle}`].join('\n');
}
const reply = (...blocks) => `${blocks.join('\n\n')}\n\nSTATUS: DONE`;

function folderWith(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'part-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const all = { 'design.md': fixture('design.md'), 'storyboard.md': STORYBOARD, ...files };
  for (const [name, text] of Object.entries(all)) {
    if (text !== null) fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const compose = (folder, us) => composePartCheckBrief({ folder, units: us, briefsText: BRIEFS });

test('AC1.1: the brief carries the storyboard section and the disagreeing part body', (t) => {
  const r = compose(folderWith(t, {}), units('units-disagree.json'));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  for (const s of ['## Interrupted run', 'outcome: interrupted', '### Part: Event log', 'sent-back']) {
    assert.ok(r.text.includes(s), s);
  }
  assert.ok(!r.text.includes('SENTINEL-DECISION-5521'));
});

test('AC1.1: the disagreement is reported naming the storyboard section', () => {
  const r = parse(fixture('reply-disagree.txt'));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.findings.length, 2);
  for (const f of r.findings) {
    const { part, against, where, whereChecked } = f;
    assert.deepStrictEqual({ part, against, where, whereChecked }, { part: 'Event log', against: 'storyboard', where: 'Interrupted run', whereChecked: true });
  }
});

test('AC2.1: an agreeing part produces no finding', () => {
  const r = parse('NO FINDINGS\n\nSTATUS: DONE');
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.findings, []);
  assert.strictEqual(r.status, 'DONE');
});

test('AC3.1: two parts pinning one shape differently are a cross-part finding', () => {
  const r = parse(fixture('reply-cross.txt'));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.findings.length, 1);
  const { part, against, where } = r.findings[0];
  assert.deepStrictEqual({ part, against, where }, { part: 'Reader', against: 'part', where: 'Writer' });
});

test('storyboardHeadings ignores a fenced heading', () => {
  const h = storyboardHeadings(STORYBOARD);
  assert.deepStrictEqual(h, ['Storyboard', 'A run that finishes', 'Interrupted run']);
  const r = parse(reply(finding({ where: 'Not a heading' })));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.malformed.length, 1);
});

test('storyboardHeadings strips closing hashes; designSections lists ## headings outside fences', () => {
  assert.deepStrictEqual(storyboardHeadings('### Step ###\n\n```\n# no\n```\n'), ['Step']);
  assert.deepStrictEqual(storyboardHeadings('## Using C#\n\n## ###\n'), ['Using C#', '']);
  assert.strictEqual(parse(reply(finding({ where: '## Using C#' })), { ...CTX, storyboard: { headings: ['Using C#'] } }).ok, true);
  assert.deepStrictEqual(designSections(fixture('design.md')), ['Frame', 'Storyboard', 'Perspectives', 'Decisions']);
});

test('WHERE matches a heading case-insensitively with whitespace collapsed and leading # stripped', () => {
  const r = parse(reply(finding({ where: '## interrupted   RUN' })));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
});

test('non-markdown storyboard: WHERE is accepted unchecked', () => {
  const r = parse(reply(finding({ where: 'frame 3 of the mock' })), { ...CTX, storyboard: { headings: null } });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.malformed, []);
  assert.strictEqual(r.findings[0].whereChecked, false);
});

test('AGAINST design: WHERE must be a design.md section', () => {
  assert.strictEqual(parse(reply(finding({ against: 'design', where: 'Frame' }))).ok, true);
  assert.strictEqual(parse(reply(finding({ against: 'design', where: 'Nope' }))).ok, false);
});

test('NO FINDINGS beside a finding is malformed', () => {
  const r = parse(`NO FINDINGS\n\n${finding()}\n\nSTATUS: DONE`);
  assert.strictEqual(r.ok, false);
  assert.ok(r.malformed.length >= 1);
});

test('a reply holding only a STATUS line is malformed, never a clean pass', () => {
  const r = parse('STATUS: DONE\n');
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.malformed, ['the reply holds neither findings nor NO FINDINGS']);
});

test('a finding block with a line after SETTLE is malformed', () => {
  const r = parse(reply(`${finding()}\nNOTE: extra`));
  assert.strictEqual(r.ok, false);
  assert.match(r.malformed[0], /text after SETTLE/);
});

test('a reply with no STATUS line is malformed (ok false, status null)', () => {
  const r = parse(finding());
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, null);
});

test('a finding on a filed part is malformed', () => {
  assert.strictEqual(parse(reply(finding({ part: 'Old' }))).ok, false);
});

test('AGAINST part naming itself is malformed', () => {
  assert.strictEqual(parse(reply(finding({ part: 'Reader', against: 'part', where: 'Reader' }))).ok, false);
});

test('unknown AGAINST value is malformed', () => {
  assert.strictEqual(parse(reply(finding({ against: 'vibes' }))).ok, false);
});

test('unknown SETTLE value, misordered keys and stray text are malformed', () => {
  assert.strictEqual(parse(reply(finding({ settle: 'maybe' }))).ok, false);
  const swapped = finding().replace('AGAINST: storyboard\nWHERE: Interrupted run', 'WHERE: Interrupted run\nAGAINST: storyboard');
  assert.strictEqual(parse(reply(swapped)).ok, false);
  assert.strictEqual(parse(`Here you go.\n\n${finding()}\n\nSTATUS: DONE`).ok, false);
});

test('a part name is compared exactly (case-sensitive)', () => {
  assert.strictEqual(parse(reply(finding({ part: 'event log' }))).ok, false);
});

test('a filed unit is shown read-only and allowed as WHERE', (t) => {
  const r = compose(folderWith(t, {}), units('units-cross.json'));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(r.text.includes('### Part: Old (filed as acme/tool#12 — read-only)'));
  assert.ok(r.text.includes('### Part: Writer\n'));
  assert.strictEqual(parse(reply(finding({ part: 'Reader', against: 'part', where: 'Old' }))).ok, true);
});

test('a symlinked design.md refuses symlink', (t) => {
  const dir = folderWith(t, { 'design.md': null });
  const target = path.join(dir, 'real-design.md');
  fs.writeFileSync(target, fixture('design.md'));
  fs.symlinkSync(target, path.join(dir, 'design.md'));
  const r = compose(dir, units('units-agree.json'));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'symlink');
});

test('no non-filed unit refuses no-parts', (t) => {
  const r = compose(folderWith(t, {}), [{ name: 'Old', body: 'x', filed: 'acme/tool#12' }]);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'no-parts');
});

test('a missing storyboard refuses no-storyboard; a missing design refuses no-frame', (t) => {
  const r = compose(folderWith(t, { 'storyboard.md': null }), units('units-agree.json'));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'no-storyboard');
  const r2 = compose(folderWith(t, { 'design.md': null }), units('units-agree.json'));
  assert.strictEqual(r2.reason, 'no-frame');
});
