'use strict';
// The Review step's findings file and routing (#6385): parsing a reviewer's reply, the forced-outside check against
// the diff's hunks, the four routing rows, and the open-findings reader. Each test builds its own temp folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const F = require(path.join(LIB, 'findings'));
const shapes = require(path.join(LIB, 'shapes'));

const READINGS = (yes = false) => ({
  instruction: { yes, why: yes ? 'the diff carries an instruction' : 'none seen' },
  sensitive: { yes, why: yes ? 'touches a credential path' : 'none seen' },
  asked: 'what the item asked for',
});
const HUNKS = new Map([['src/a.js', [[1, 3]]]]);
const reply = (findings, extra = {}) => ({ readings: READINGS(), findings, verdicts: {}, ...extra });
const finding = (o) => ({ inside: true, ship: true, where: 'src/a.js:1', text: 'The retry loop never stops on a 4xx.', ...o });
const stateOf = (f) => F.mergePass(null, reply([finding(f)]), { hunks: HUNKS, worker: 'review.read' }).findings[0];

test('AC1.1: inside + ship yes is listed', () => {
  assert.strictEqual(stateOf({ inside: true, ship: true }).state, 'listed');
});

test('AC1.1: inside + ship no is open', () => {
  assert.strictEqual(stateOf({ inside: true, ship: false }).state, 'open');
});

test('AC1.1: outside + ship no is filing (filed later)', () => {
  assert.strictEqual(stateOf({ inside: false, ship: false }).state, 'filing');
});

test('AC1.1: outside + ship yes is listed, inside false', () => {
  const f = stateOf({ inside: false, ship: true });
  assert.strictEqual(f.state, 'listed');
  assert.strictEqual(f.inside, false);
});

test('a where outside every changed hunk is forced outside', () => {
  const f = stateOf({ inside: true, ship: false, where: 'src/a.js:40' });
  assert.strictEqual(f.inside, false);
  assert.strictEqual(f.state, 'filing');
  assert.strictEqual(stateOf({ inside: true, where: 'src/other.js:2' }).inside, false);
});

test('a where is compared by its canonical path', () => {
  assert.strictEqual(stateOf({ inside: true, where: './src/../src/a.js:2' }).inside, true);
});

test('a where with no usable line is routed by the reviewer', () => {
  assert.strictEqual(stateOf({ inside: true, where: 'src/a.js' }).inside, true);
  assert.strictEqual(stateOf({ inside: false, where: '' }).inside, false);
  assert.strictEqual(stateOf({ inside: true, ship: false, where: '' }).state, 'open');
});

test('ids: new findings get f{max+1}; verdicts fixed/still open/omitted/unknown', () => {
  const prev = {
    v: 1, readings: READINGS(), pass: { worker: 'review.read' },
    findings: [
      { id: 'f1', inside: true, ship: false, where: 'src/a.js:1', text: 'one', state: 'open' },
      { id: 'f2', inside: true, ship: true, where: 'src/a.js:2', text: 'two', state: 'listed' },
    ],
  };
  const merge = (verdicts, findings = []) => F.mergePass(prev, reply(findings, { verdicts }), { hunks: HUNKS, worker: 'w' });
  assert.strictEqual(merge({ f1: 'fixed' }).findings[0].state, 'fixed');
  assert.strictEqual(merge({ f1: 'still open' }).findings[0].state, 'open');
  assert.strictEqual(merge({}).findings[0].state, 'open');
  const ignored = merge({ f9: 'fixed', f2: 'fixed' });
  assert.strictEqual(ignored.findings.length, 2);
  assert.strictEqual(ignored.findings[1].state, 'listed');
  const added = merge({}, [finding({ id: 'f1', text: 'new' })]);
  assert.strictEqual(added.findings[2].id, 'f3');
  assert.strictEqual(prev.findings[0].state, 'open', 'the previous doc is not changed');
});

test('readings are replaced by the latest pass; pass.worker is recorded', () => {
  const first = F.mergePass(null, reply([]), { hunks: HUNKS, worker: 'w1' });
  const second = F.mergePass(first, { readings: READINGS(true), findings: [], verdicts: {} }, { hunks: HUNKS, worker: 'w2' });
  assert.strictEqual(second.readings.instruction.yes, true);
  assert.deepStrictEqual(second.pass, { worker: 'w2' });
  assert.deepStrictEqual(first.pass, { worker: 'w1' });
});

test('a later pass reporting an already-filed defect at the same where takes its filed #N state, no second filing', () => {
  const prev = {
    v: 1, readings: READINGS(), pass: { worker: 'w1' },
    findings: [
      { id: 'f1', inside: false, ship: false, where: 'src/b.js:9', text: 'x', state: 'filed #12' },
      { id: 'f2', inside: false, ship: false, where: 'src/c.js:4', text: 'y', state: 'filing' },
    ],
  };
  const doc = F.mergePass(prev, reply([
    finding({ inside: false, ship: false, where: './src/b.js:9' }),
    finding({ inside: false, ship: false, where: 'src/c.js:4' }),
    finding({ inside: false, ship: false, where: 'src/d.js:1' }),
  ]), { hunks: HUNKS, worker: 'w2' });
  assert.deepStrictEqual(doc.findings.slice(2).map((f) => [f.id, f.state]), [['f3', 'filed #12'], ['f4', 'filing'], ['f5', 'filing']]);
});

test('a where with no line is never a twin: two empty, two bare paths, and a prev filed one stay their own filing', () => {
  const out = (where) => finding({ inside: false, ship: false, where });
  const prev = { v: 1, readings: READINGS(), pass: { worker: 'w' }, findings: [
    { id: 'f1', inside: false, ship: false, where: '', text: 'x', state: 'filed #7' },
    { id: 'f2', inside: false, ship: false, where: 'src/q.js', text: 'y', state: 'filed #8' },
  ] };
  const doc = F.mergePass(prev, reply([out(''), out(''), out('src/q.js'), out('src/q.js')]), { hunks: HUNKS, worker: 'w' });
  assert.deepStrictEqual(doc.findings.slice(2).map((f) => f.state), ['filing', 'filing', 'filing', 'filing']);
});

// Nothing at mergePass time tells a same-pass repeat from its first: both are 'filing' and each gets its own id, so
// the filing step (not this module) is what files one issue per where.

test('AC3.1: the written file validates against the first part\'s shape, readings included', () => {
  const dir = scratchDir('review-findings-');
  const doc = F.mergePass(null, reply([
    finding({ inside: true, ship: true }),
    finding({ inside: true, ship: false, where: 'src/a.js:2' }),
    finding({ inside: false, ship: false, where: 'src/z.js:1' }),
  ]), { hunks: HUNKS, worker: 'review.read' });
  doc.findings.push({ id: 'f4', inside: false, ship: false, where: 'src/y.js:1', text: 'filed one', state: 'filed #12' });
  doc.findings.push({ id: 'f5', inside: true, ship: false, where: 'src/a.js:3', text: 'fixed one', state: 'fixed' });
  F.writeFindings(dir, doc);
  assert.ok(fs.existsSync(path.join(dir, F.FINDINGS_FILE)));
  const back = F.readFindings(dir);
  assert.deepStrictEqual(shapes.validateFindings(back), { ok: true, errors: [] });
  assert.deepStrictEqual(new Set(back.findings.map((f) => f.state)), new Set(['listed', 'open', 'filing', 'filed #12', 'fixed']));
  assert.throws(() => F.writeFindings(dir, { v: 1 }));
});

test('AC7.1: a yes reading changes no routing', () => {
  const route = (yes) => F.mergePass(null, {
    readings: READINGS(yes),
    findings: [finding(), finding({ ship: false }), finding({ inside: false, ship: false, where: 'src/z.js:1' }), finding({ inside: false })],
    verdicts: {},
  }, { hunks: HUNKS, worker: 'w' }).findings.map((f) => f.state);
  assert.deepStrictEqual(route(true), route(false));
  assert.deepStrictEqual(route(false), ['listed', 'open', 'filing', 'listed']);
});

test('noOpenFinding: false for open, true for listed/fixed/filed #N, false when missing or invalid', () => {
  const dir = scratchDir('review-open-');
  assert.strictEqual(F.noOpenFinding(dir), false);
  const put = (states) => F.writeFindings(dir, {
    v: 1, readings: READINGS(), pass: { worker: 'w' },
    findings: states.map((state, i) => ({ id: `f${i + 1}`, inside: true, ship: true, where: 'src/a.js:1', text: `t${i}`, state })),
  });
  put(['listed', 'fixed', 'filed #3']);
  assert.strictEqual(F.noOpenFinding(dir), true);
  put(['listed', 'open']);
  assert.strictEqual(F.noOpenFinding(dir), false);
  assert.deepStrictEqual(F.openFindings(F.readFindings(dir)).map((f) => f.id), ['f2']);
  assert.strictEqual(F.openSize(F.readFindings(dir)), 't1'.length);
  assert.deepStrictEqual(F.findingMaterial(F.readFindings(dir)), [{ read: 'f2 at src/a.js:1', text: 't1' }]);
  fs.writeFileSync(path.join(dir, F.FINDINGS_FILE), '{"v":1}');
  assert.strictEqual(F.noOpenFinding(dir), false);
});

test('parseReply: bare JSON, a ```json fence after prose, and the last fence win; invalid shapes are refused', () => {
  const body = reply([finding()]);
  const opts = { openIds: ['f1'] };
  assert.strictEqual(F.parseReply(JSON.stringify(body), opts).ok, true);
  const fenced = (o) => `Here is my review.\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\`\n`;
  assert.strictEqual(F.parseReply(fenced(body), opts).ok, true);
  const two = `${fenced({ nonsense: true })}And again:\n${fenced(body)}`;
  const got = F.parseReply(two, opts);
  assert.strictEqual(got.ok, true);
  assert.strictEqual(got.reply.findings.length, 1);
  const kept = F.parseReply(JSON.stringify({ ...body, verdicts: { f1: 'fixed', f2: 'fixed', f3: 'maybe' } }), opts);
  assert.deepStrictEqual(kept.reply.verdicts, { f1: 'fixed' });
  const bad = (o) => F.parseReply(JSON.stringify(o), opts);
  assert.strictEqual(F.parseReply(null, opts).ok, false);
  assert.strictEqual(F.parseReply('not json', opts).ok, false);
  const big = F.parseReply(JSON.stringify(reply([finding({ text: 'x'.repeat(F.MAX_REPLY_BYTES) })])), opts);
  assert.strictEqual(big.ok, false);
  assert.match(big.why, /65536 bytes/);
  assert.strictEqual(bad({ ...body, readings: { asked: 'x' } }).ok, false);
  assert.strictEqual(bad({ ...body, findings: 'no' }).ok, false);
  assert.strictEqual(bad(reply([finding({ inside: 'yes' })])).ok, false);
  assert.strictEqual(bad(reply([finding({ ship: 1 })])).ok, false);
  assert.strictEqual(bad(reply([finding({ text: '' })])).ok, false);
  assert.strictEqual(bad(reply([finding({ where: 4 })])).ok, false);
  assert.ok(typeof bad({}).why === 'string');
});

test('hunksOf: two files, a pure deletion hunk (+c,0) adds no range, a new file', () => {
  const diff = [
    'diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js',
    '@@ -1,2 +1,3 @@', ' x', '+y', ' z',
    '@@ -20,3 +21,0 @@', '-gone', '-gone', '-gone',
    '@@ -30 +30 @@', '-a', '+b',
    'diff --git a/src/new.js b/src/new.js', 'new file mode 100644', '--- /dev/null', '+++ b/src/new.js',
    '@@ -0,0 +1,5 @@', '+1', '+2', '+3', '+4', '+5',
  ].join('\n');
  const h = F.hunksOf(diff);
  assert.deepStrictEqual(h.get('src/a.js'), [[1, 3], [30, 30]]);
  assert.deepStrictEqual(h.get('src/new.js'), [[1, 5]]);
  assert.strictEqual(F.hunksOf('').size, 0);
});

test('parseReply: a js fence before the json fence, and a finding text holding a fence, both parse', () => {
  const opts = { openIds: [] };
  const body = JSON.stringify(reply([finding()]));
  const withJs = 'Look:\n```js\nconst a = 1;\n```\nThen:\n```json\n' + body + '\n```\n';
  const got = F.parseReply(withJs, opts);
  assert.strictEqual(got.ok, true);
  assert.strictEqual(got.reply.findings.length, 1);
  const tricky = JSON.stringify(reply([finding({ text: 'Use ``` fences here' })]), null, 2);
  const fenced = F.parseReply('```json\n' + tricky + '\n```\n', opts);
  assert.strictEqual(fenced.ok, true);
  assert.strictEqual(fenced.reply.findings[0].text, 'Use ``` fences here');
});

test('hunksOf: an added line that reads like a header, and a C-quoted path', () => {
  const diff = [
    'diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js',
    '@@ -1,2 +1,3 @@', ' x', '+++ b/src/evil.js', ' z',
    '@@ -10 +11 @@', '-a', '+b',
    'diff --git "a/sp\\303\\251c.js" "b/sp\\303\\251c.js"', '--- "a/sp\\303\\251c.js"', '+++ "b/sp\\303\\251c.js"',
    '@@ -1 +1,2 @@', ' a', '+b',
  ].join('\n');
  const h = F.hunksOf(diff);
  assert.deepStrictEqual(h.get('src/a.js'), [[1, 3], [11, 11]]);
  assert.strictEqual(h.has('src/evil.js'), false);
  assert.deepStrictEqual(h.get('spéc.js'), [[1, 2]]);
});

const { world, SLUG } = require('./engine-world');
const FILED = { id: 'f1', inside: false, ship: false, where: 'src/other.js:9', text: 'The cache key ignores the locale.', state: 'filing' };
const fileIt = (w, f = FILED) => F.fileFinding({ github: w.github, slug: SLUG, number: 7, finding: f });

test('AC2.1: an outside defect becomes a new issue with the reviewer\'s evidence and no label', (t) => {
  const w = world(t);
  const r = fileIt(w);
  assert.deepStrictEqual(r, { ok: true, number: 900, found: false });
  assert.strictEqual(w.created.length, 1);
  const { body, title, fields } = w.created[0];
  assert.ok(body.includes('src/other.js:9') && body.includes(FILED.text));
  assert.ok(body.includes(F.markerOf({ slug: SLUG, number: 7, id: 'f1' })));
  assert.ok(title.startsWith('Seen while reviewing #7: '));
  assert.deepStrictEqual(Object.keys(fields).sort(), ['body', 'title']);
});

test('AC2.2: fileFinding returns the number the fake created, for the state to name', (t) => {
  const w = world(t);
  fileIt(w);
  assert.strictEqual(fileIt(w, { ...FILED, id: 'f2' }).number, 901);
});

test('a second call finds the marked issue and creates none (a restart between create and write)', (t) => {
  const w = world(t);
  fileIt(w);
  assert.deepStrictEqual(fileIt(w), { ok: true, number: 900, found: true });
  assert.strictEqual(w.created.length, 1);
});

test('a restart right after the create is found by the list while the search index lags', (t) => {
  const w = world(t, { searchLag: 1 });
  fileIt(w);
  assert.deepStrictEqual(fileIt(w), { ok: true, number: 900, found: true });
  assert.strictEqual(w.created.length, 1);
});

test('an older issue with the same marker but another finding text is not a hit', (t) => {
  const w = world(t);
  fileIt(w, { ...FILED, text: 'An older run found something else.' });
  const r = fileIt(w);
  assert.deepStrictEqual(r, { ok: true, number: 901, found: false });
  assert.strictEqual(w.created.length, 2);
});

test('an f10 issue whose body holds the f1 text is not a hit for f1', (t) => {
  const w = world(t);
  w.created.push({ number: 900, title: 't', body: `${FILED.text}\n\n${F.markerOf({ slug: SLUG, number: 7, id: 'f10' })}`, fields: {} });
  assert.deepStrictEqual(fileIt(w), { ok: true, number: 901, found: false });
});

test('a body stored with CRLF line ends is still found', (t) => {
  const w = world(t);
  const f = { ...FILED, text: 'Line one.\nLine two.' };
  fileIt(w, f);
  w.created[0].body = w.created[0].body.replace(/\n/g, '\r\n');
  assert.deepStrictEqual(fileIt(w, f), { ok: true, number: 900, found: true });
  assert.strictEqual(w.created.length, 1);
});

test('a backtick in where cannot close the Where code span', (t) => {
  const w = world(t);
  fileIt(w, { ...FILED, where: 'src/a`b.js:3' });
  assert.ok(w.created[0].body.includes('Where: `` src/a`b.js:3 ``'));
});

test('a marked issue older than the newest 100 is found by the search and none is created', (t) => {
  const w = world(t);
  fileIt(w);
  for (let i = 0; i < 100; i++) w.created.push({ number: 1000 + i, title: 't', body: 'other', fields: {} });
  assert.deepStrictEqual(fileIt(w), { ok: true, number: 900, found: true });
  assert.strictEqual(w.created.length, 101);
});

test('a failed create is {ok:false} with a detail, nothing thrown', (t) => {
  const w = world(t, { createFails: true });
  const r = fileIt(w);
  assert.strictEqual(r.ok, false);
  assert.ok(r.detail.length > 0);
  assert.strictEqual(w.created.length, 0);
});

test('a failed list or search is {ok:false} and creates nothing', (t) => {
  for (const opts of [{ listFails: true }, { searchFails: true }]) {
    const w = world(t, opts);
    assert.strictEqual(fileIt(w).ok, false);
    assert.strictEqual(w.created.length, 0);
  }
});
