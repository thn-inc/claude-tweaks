'use strict';
// The Review step's findings file and routing (#6385): parsing a reviewer's reply, the forced-outside check against
// the diff's hunks, the four routing rows, and the open-findings reader. Each test builds its own temp folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { readText } = require('../../helpers/read-skill');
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

test('an open finding reported again at its where is that finding: no second entry; a where with no line, or a fixed one, gets its own', () => {
  const prev = { v: 1, readings: READINGS(), pass: { worker: 'w1' }, findings: [
    { id: 'f1', inside: true, ship: false, where: 'src/a.js:2', text: 'The new line drops the error.', state: 'open' },
  ] };
  const merge = (raw, verdicts = {}) => F.mergePass(prev, reply([finding({ ship: false, ...raw })], { verdicts }), { hunks: HUNKS, worker: 'w2' });
  // the second pass omits the verdict for f1 and reports its defect again
  const again = merge({ where: './src/a.js:2', text: 'The new line still drops the error.' });
  assert.deepStrictEqual(again.findings.map((f) => [f.id, f.state]), [['f1', 'open']]);
  assert.strictEqual(F.openFindings(again).length, 1);
  assert.strictEqual(F.openSize(again), prev.findings[0].text.length);
  assert.deepStrictEqual(merge({ where: 'src/a.js' }).findings.map((f) => [f.id, f.state]), [['f1', 'open'], ['f2', 'open']]);
  assert.deepStrictEqual(merge({ where: 'src/a.js:2' }, { f1: 'fixed' }).findings.map((f) => [f.id, f.state]), [['f1', 'fixed'], ['f2', 'open']]);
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

test('noOpenFinding: false for open, true for listed/fixed/filed #N/filing, false when missing or invalid', () => {
  const dir = scratchDir('review-open-');
  assert.strictEqual(F.noOpenFinding(dir), false);
  const put = (states) => F.writeFindings(dir, {
    v: 1, readings: READINGS(), pass: { worker: 'w' },
    findings: states.map((state, i) => ({ id: `f${i + 1}`, inside: true, ship: true, where: 'src/a.js:1', text: `t${i}`, state })),
  });
  put(['listed', 'fixed', 'filed #3']);
  assert.strictEqual(F.noOpenFinding(dir), true);
  // an outside defect not yet filed is not open: it never sends the item back
  put(['listed', 'filing']);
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

test('parseReply: a bare object after prose parses; two objects, or prose after the object, are refused (#6483)', () => {
  const opts = { openIds: [] };
  const body = reply([finding()]);
  // the measured shape: one sentence of prose, a blank line, the object to the end
  const measured = F.parseReply(`I'm finishing the review. The CLI change and the flow path hold up. I found one defect in the dispatch path: nothing in the dispatch flow gives the session the PR number it needs.\n\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(measured.ok, true, measured.why);
  assert.strictEqual(measured.reply.findings.length, 1);
  const crlf = F.parseReply(`I'm finishing the review.\r\n\r\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(crlf.ok, true, crlf.why);
  assert.strictEqual(crlf.reply.findings.length, 1);
  const pretty = F.parseReply(`Checked the diff.\n${JSON.stringify(body, null, 2)}\n`, opts);
  assert.strictEqual(pretty.ok, true, pretty.why);
  const two = F.parseReply(`First:\n${JSON.stringify({ nonsense: true })}\nThen:\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(two.ok, false);
  assert.match(two.why, /^the reply is not JSON: /);
  // two whole valid objects back to back are still two candidates: refused, never the first or the last
  const twoValid = F.parseReply(`Here:\n${JSON.stringify(body)}\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(twoValid.ok, false);
  // an indented `{` does not begin a candidate: only column 0 does
  const indented = F.parseReply(`Checked the diff.\n  ${JSON.stringify(body)}`, opts);
  assert.strictEqual(indented.ok, false);
  // a broken ```json fence is the reply's JSON: no fallback to a bare object after it
  const brokenFence = F.parseReply(`\`\`\`json\nnot json yet\n\`\`\`\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(brokenFence.ok, false);
  const after = F.parseReply(`Done.\n${JSON.stringify(body)}\nThat is all.`, opts);
  assert.strictEqual(after.ok, false);
  const sample = F.parseReply(`The code reads:\n{ a: 1 }\nso:\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(sample.ok, false);
  // braces inside prose are prose, not a candidate: only a line-starting `{` begins one
  const inline = F.parseReply(`I'll answer as {"findings": []} with the \`{reason}\` slot filled.\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(inline.ok, true, inline.why);
  // a non-json fence holding a line-starting `{`, then the object: the first candidate does not run to the end
  const jsFence = F.parseReply(`Look:\n\`\`\`js\n{ a: 1 }\n\`\`\`\nThen:\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(jsFence.ok, false);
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

test('AC2.2: a second finding filed returns the next number the fake created', (t) => {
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
  assert.ok(w.created[0].body.includes('Where: ``src/a`b.js:3``'));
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

// ---- the review brief and the read-only launch ----

const os = require('node:os');
const { run: runCmd } = require(path.join(LIB, '..', 'engine-exec', 'exec'));
const review = require(path.join(LIB, 'review'));
const workspace = require(path.join(LIB, 'workspace'));
const sandbox = require(path.join(LIB, 'sandbox'));
const checkpointLib = require(path.join(LIB, 'checkpoint'));
const RV_PROC = shapes.loadProcess();
const RV_BRIEF = readText(path.join(shapes.BRIEFS_DIR, 'review.md'));
const RV_EXAMPLE = JSON.parse(fs.readFileSync(path.join(LIB, '..', '..', '..', 'engine', 'examples', 'checkpoint.json'), 'utf8'));
const RV_ROOTS = [];
test.after(() => RV_ROOTS.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function rvWorld() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-review-')));
  RV_ROOTS.push(root);
  const itemDir = path.join(root, 'items', 'widgets-7');
  fs.mkdirSync(path.join(itemDir, 'work'), { recursive: true });
  checkpointLib.writeCheckpoint(itemDir, { ...RV_EXAMPLE, item: 'acme/widgets#7', startCard: null });
  const launches = [];
  const launcher = (stream) => async (opts) => {
    launches.push(opts);
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.writeFileSync(outputFile, stream.map((o) => `${JSON.stringify(o)}\n`).join(''));
    return { outcome: 'ended', reason: null, detail: null, block: null, tallyFile: null, outputFile };
  };
  const ctx = (extra = {}) => ({
    proc: RV_PROC, itemDir, workDir: path.join(itemDir, 'work'), settingsDir: path.join(root, 's'), number: 7, title: 'Do a thing',
    account: 'primary', model: 'sonnet', exec: null, github: null, card: null, now: () => 1, ...extra,
  });
  return { itemDir, launches, launcher, ctx };
}

test('the brief fits its pin and holds only known tokens', () => {
  assert.ok(RV_BRIEF.length <= RV_PROC.fit.briefs.review * RV_PROC.fit.charsPerToken);
  const { text } = review.reviewInput({ proc: RV_PROC, brief: RV_BRIEF, card: 'c', material: {} });
  assert.ok(text.includes('30 turns'));
  assert.ok(!/[{}]/.test(text));
  assert.throws(() => review.reviewInput({ proc: RV_PROC, brief: 'a {nope}', card: 'c' }), /unknown \{nope\}/);
});

test('the input: brief, the card, then diff, finding, earlier-try in that order', () => {
  const material = { 'earlier-try': 'E', finding: [{ read: 'f1', text: 'F' }], diff: 'D' };
  const { text } = review.reviewInput({ proc: RV_PROC, brief: 'B {turns}', card: '#7 Do a thing', material });
  assert.strictEqual(text, 'B 30\n\n## Task so far\n#7 Do a thing\n\n## Material\n### diff\nD\n\n### finding\n#### f1\nF\n\n### earlier-try\nE\n');
  const cut = review.reviewInput({ proc: RV_PROC, brief: 'B', card: 'c', material: { 'earlier-try': 'x'.repeat(2500) } });
  assert.match(cut.text, /\[earlier-try: the first 500 characters are cut/);
  assert.throws(() => review.reviewInput({ proc: RV_PROC, brief: 'B', card: 'c', material: { diff: 'x'.repeat(60001) } }), /diff is 60001/);
});

test('a medium read is handed a diff of 60,001 characters, which the caller sized', () => {
  const { text, sizes } = review.reviewInput({ proc: RV_PROC, brief: 'B', card: 'c', material: { diff: 'x'.repeat(60001) }, route: 'medium' });
  assert.ok(text.includes('x'.repeat(60001)));
  assert.strictEqual(sizes.material.diff, 60001);
});

test('a medium read carries the plan as material after the diff, then finding, then earlier-try', () => {
  const material = { 'earlier-try': 'E', finding: [{ read: 'f1', text: 'F' }], plan: 'P', diff: 'D' };
  const { text, sizes } = review.reviewInput({ proc: RV_PROC, brief: 'B {turns}', card: '#7 Do a thing', material, route: 'medium' });
  assert.strictEqual(text, 'B 30\n\n## Task so far\n#7 Do a thing\n\n## Material\n### diff\nD\n\n### plan\nP\n\n### finding\n#### f1\nF\n\n### earlier-try\nE\n');
  assert.strictEqual(sizes.material.plan, 1);
});

test('a medium plan over limits.medium.plan is refused; a small read refuses any plan and a diff of 60,001', async () => {
  const limit = RV_PROC.limits.medium.plan;
  assert.doesNotThrow(() => review.reviewInput({ proc: RV_PROC, brief: 'B', card: 'c', material: { plan: 'x'.repeat(limit) }, route: 'medium' }));
  assert.throws(() => review.reviewInput({ proc: RV_PROC, brief: 'B', card: 'c', material: { plan: 'x'.repeat(limit + 1) }, route: 'medium' }), new RegExp(`plan is ${limit + 1} characters; the limit is ${limit}`));
  assert.throws(() => review.reviewInput({ proc: RV_PROC, brief: 'B', card: 'c', material: { plan: 'P' } }), /plan is 1 characters; the limit is 0/);
  assert.throws(() => review.reviewInput({ proc: RV_PROC, brief: 'B', card: 'c', material: { diff: 'x'.repeat(60001) }, route: 'small' }), /diff is 60001/);
  const w = rvWorld();
  const big = { diff: 'x'.repeat(60001) };
  assert.deepStrictEqual(await review.runReview({ ctx: w.ctx({ launchWorker: w.launcher([]) }), try: 1, material: big }), { refused: ['diff'] });
  assert.deepStrictEqual(await review.runReview({ ctx: w.ctx({ launchWorker: w.launcher([]) }), try: 1, material: { plan: 'x'.repeat(limit + 1) }, route: 'medium' }), { refused: ['plan'] });
  const ok = await review.runReview({ ctx: w.ctx({ launchWorker: w.launcher([]) }), try: 1, material: { ...big, plan: 'P' }, route: 'medium' });
  assert.strictEqual(ok.refused, undefined);
  assert.ok(w.launches[0].input.includes('### plan\nP'));
});

test('a medium read of a process with no limits.medium.plan throws a named error; a small read does not need it', () => {
  const noMedium = { ...RV_PROC, limits: {} };
  assert.throws(() => review.reviewInput({ proc: noMedium, brief: 'B', card: 'c', material: {}, route: 'medium' }), /no limits\.medium\.plan/);
  assert.doesNotThrow(() => review.reviewInput({ proc: noMedium, brief: 'B', card: 'c', material: {} }));
});

test('a medium read checks its plan against limits.medium.plan even when the step names a plan limit of its own', () => {
  const limit = RV_PROC.limits.medium.plan;
  const proc = { ...RV_PROC, stations: { ...RV_PROC.stations, review: RV_PROC.stations.review.map((s) => (s.step === 'read' ? { ...s, material: { ...s.material, plan: limit * 10 } } : s)) } };
  const ask = (n) => () => review.reviewInput({ proc, brief: 'B', card: 'c', material: { plan: 'x'.repeat(n) }, route: 'medium' });
  assert.doesNotThrow(ask(limit));
  assert.throws(ask(limit + 1), new RegExp(`plan is ${limit + 1} characters; the limit is ${limit}`));
});

test('Proof(auth): the reviewer is launched read-only: Read, Grep, Glob; Edit and Write denied; no Bash rule; no test command', async () => {
  const w = rvWorld();
  await review.runReview({ ctx: w.ctx({ launchWorker: w.launcher([]) }), try: 1, material: { diff: 'D' } });
  const opts = w.launches[0];
  assert.deepStrictEqual(opts.step.tools, ['Read', 'Grep', 'Glob']);
  assert.strictEqual(opts.testCommand, null);
  const s = sandbox.workerSettings({ tools: opts.step.tools, testCommand: null, denyWrite: [], denyRead: ['/engine/github-tokens'] });
  assert.ok(!s.permissions.allow.some((r) => r.startsWith('Bash(')));
  assert.ok(s.permissions.deny.includes('Edit') && s.permissions.deny.includes('Write'));
  const args = sandbox.workerArgs({ tools: opts.step.tools, settingsFile: 'x', model: 'm' });
  assert.strictEqual(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob');
});

test('Proof(auth), real launcher: the settings file and args the launcher produces are read-only', { skip: process.platform === 'win32' && 'the launcher\'s sandbox path rules are POSIX' }, async () => {
  const { EventEmitter } = require('node:events');
  const { PassThrough } = require('node:stream');
  const w = rvWorld();
  const seen = [];
  const deps = {
    spawn: (file, args, opts) => {
      const settingsFile = args[args.indexOf('--settings') + 1];
      seen.push({ args, settings: JSON.parse(fs.readFileSync(settingsFile, 'utf8')) });
      const child = Object.assign(new EventEmitter(), { pid: 4242, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), unref() {} });
      child.stdin.resume();
      setImmediate(async () => {
        child.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '{}' })}\n`);
        for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
        child.emit('exit', 0, null);
        child.stdout.end();
        child.stderr.end();
        child.emit('close', 0, null);
      });
      return child;
    },
    listProcesses: () => [{ pid: 4242, ppid: 1, started: 's' }],
    sandboxExecPresent: () => true,
    toolchain: { lookup: () => null, realpath: (p) => p, firstLine: () => '', isExecutable: () => false },
  };
  const r = await review.runReview({ ctx: w.ctx({ deps, platform: 'darwin', env: { PATH: '/usr/bin', HOME: w.itemDir }, bin: '/opt/claude-fake' }), try: 1, material: { diff: 'D' } });
  assert.strictEqual(r.outcome, 'ended');
  assert.strictEqual(seen.length, 1);
  const { args, settings } = seen[0];
  assert.strictEqual(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.ok(!settings.permissions.allow.some((a) => a.startsWith('Bash')));
  assert.ok(settings.permissions.deny.includes('Edit') && settings.permissions.deny.includes('Write'));
});

test('runReview bumps starts and names the worker review-7-{starts}; a reply is parsed from the result line', async () => {
  const w = rvWorld();
  const body = JSON.stringify({ readings: READINGS(), findings: [finding()], verdicts: {} });
  const stream = [{ type: 'assistant', message: {} }, { type: 'result', subtype: 'success', is_error: false, result: body }];
  const r = await review.runReview({ ctx: w.ctx({ launchWorker: w.launcher(stream) }), try: 1, material: { diff: 'D' } });
  assert.strictEqual(r.name, `review-7-${r.starts}`);
  assert.strictEqual(checkpointLib.readCheckpoint(w.itemDir).starts, r.starts);
  assert.strictEqual(w.launches[0].name, r.name);
  assert.match(w.launches[0].input, /## Task so far\n#7 Do a thing\n/);
  assert.strictEqual(r.reply.ok, true);
  assert.strictEqual(review.replyText(r.outputFile), body);
  const r2 = await review.runReview({ ctx: w.ctx({ launchWorker: w.launcher(stream) }), try: 2, material: {} });
  assert.strictEqual(r2.starts, r.starts + 1);
  const dead = await review.runReview({ ctx: w.ctx({ launchWorker: async () => ({ outcome: 'died', reason: 'x', detail: 'd', block: null, outputFile: null, tallyFile: null }) }), try: 3 });
  assert.strictEqual(dead.reply, null);
  const over = await review.runReview({ ctx: w.ctx({ launchWorker: w.launcher([]) }), try: 4, material: { diff: 'x'.repeat(60001) } });
  assert.deepStrictEqual(over, { refused: ['diff'] });
});

test('diffText is the whole branch diff against the base', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-diff-')));
  RV_ROOTS.push(root);
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const sh = (...a) => runCmd('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=trunk', '-c', 'commit.gpgsign=false', ...a], { cwd: work, env }).stdout.trim();
  sh('init');
  fs.writeFileSync(path.join(work, 'seed.txt'), 'seed\n');
  sh('add', '-A'); sh('commit', '-m', 'seed');
  const base = sh('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(work, 'one.txt'), 'one\n');
  sh('add', '-A'); sh('commit', '-m', 'one');
  fs.writeFileSync(path.join(work, 'two.txt'), 'two\n');
  sh('add', '-A'); sh('commit', '-m', 'two');
  const commit = sh('rev-parse', 'HEAD');
  const text = workspace.diffText({ github: { gitEnv: () => env, scrub: (s) => String(s) }, workDir: work, base, commit });
  assert.ok(text.includes('+++ b/one.txt') && text.includes('+++ b/two.txt'));
  assert.ok(!text.includes('seed.txt'));
  assert.throws(() => workspace.diffText({ github: null, workDir: work, base: 'HEAD', commit }), /not a full object id/);
});

// ---- Review in the step machine (#6385, Task 4) ----

const { runItem } = require(path.join(LIB, 'run-item'));
const { runWith, cardText, cliDeps } = require('./engine-world');

const goItem = (w, extra) => runWith(w, runItem, extra);
const editIt = (text = 'x', act) => ({ act: act || (({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`)), card: cardText('done') });
const sigOf = (e) => `${e.kind}:${e.station || ''}.${e.step || ''}${e.try !== undefined ? `#${e.try}` : ''}${e.reason ? `:${e.reason}` : ''}${e.outcome ? `=${e.outcome}` : ''}`;
const reviewEvents = (w) => w.events().filter((e) => e.station === 'review').map(sigOf);
const replyWith = (yes) => JSON.stringify({ readings: READINGS(yes), findings: [], verdicts: {} });

test('after Test the reviewer runs; a clean reply ends reviewed with the readings on finished review·read', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(w.reviewLaunches.map((l) => l.name), ['review-7-2']);
  assert.strictEqual(w.reviewLaunches[0].opts.testCommand, null);
  assert.ok(w.reviewLaunches[0].input.includes('### diff') && w.reviewLaunches[0].input.includes('+// x'), 'the diff is its material');
  assert.deepStrictEqual(reviewEvents(w), ['started:review.read#1', 'finished:review.read#1=ended']);
  const fin = w.events().find((e) => e.kind === 'finished' && e.station === 'review');
  assert.strictEqual(fin.readings.instruction.yes, false);
  assert.ok(fin.worker && fin.worker.tokens);
  for (const e of w.events()) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, JSON.stringify(e));
  const cp = w.cp();
  assert.strictEqual(cp.reviewed, true);
  assert.deepStrictEqual(cp.last, { station: 'review', step: 'read', try: 1 });
  assert.strictEqual(cp.engine, null);
  assert.strictEqual(cp.worker, null);
  assert.ok(w.lines.some((l) => /review · read +passed$/.test(l)), w.lines.join('\n'));
  const again = await goItem(w);
  assert.deepStrictEqual([again.end, again.before], ['reviewed', true]);
  assert.strictEqual(w.reviewLaunches.length, 1);
});

test('AC4.1: a diff over 60000 characters holds the item (diff-too-large) and starts no worker', async (t) => {
  const w = world(t);
  w.queue.push(editIt('big', ({ workDir }) => fs.writeFileSync(path.join(workDir, 'src', 'big.txt'), 'y'.repeat(61000))));
  const r = await goItem(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'diff-too-large']);
  assert.strictEqual(w.reviewLaunches.length, 0);
  const held = w.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.station, held.step, held.reason], ['review', 'read', 'diff-too-large']);
  // the hold is one question on the issue with holds.js's rule text (#6386), and the held event carries it
  const lines = held.text.split('\n');
  assert.strictEqual(lines[0], 'Held at Review · widgets #7 · the diff is too large to review');
  const told = /^ {2}the diff is (\d+) characters; the limit a reviewer can be handed is 60000$/.exec(lines[1]);
  assert.ok(told, lines[1]);
  // the 61000-character file alone puts the diff over 61000: a length below it is not the diff's own
  assert.ok(Number(told[1]) > 61000, lines[1]);
  assert.ok(lines.includes('The rule for this kind of hold: stop, to split it.'), held.text);
  const asked = w.comments.filter((c) => c.body.includes('<!-- engine-question widgets#7 q1 diff-too-large -->'));
  assert.strictEqual(asked.length, 1);
  assert.ok(asked[0].body.startsWith(held.text.split('\n<!--')[0].split('\n')[0]));
  assert.deepStrictEqual(w.cp().question.offers, ['change', 'stop']);
});

test('AC6.1: two replies with no valid JSON hold the item (no-valid-card), as the process data\'s tries say', async (t) => {
  const w = world(t);
  assert.strictEqual(review.readStep(shapes.loadProcess()).tries, 2);
  w.queue.push(editIt());
  w.reviewQueue.push({ reply: 'I looked and it is fine.' }, { reply: null });
  const r = await goItem(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-valid-card']);
  assert.strictEqual(w.reviewLaunches.length, 2);
  assert.deepStrictEqual(reviewEvents(w), ['started:review.read#1', 'finished:review.read#1=ended', 'started:review.read#2', 'finished:review.read#2=ended', 'held:review.read:no-valid-card']);
  assert.ok(!w.events().some((e) => e.readings), 'an invalid reply carries no readings');
  assert.deepStrictEqual(w.cp().ends.map((e) => e.card), ['invalid', 'invalid']);
});

test('a ceiling then a valid reply: the second try is handed the earlier-try account', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push({ outcome: 'ceiling', reason: 'turns', reads: ['src/a.js'] }, {});
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2);
  assert.ok(!w.reviewLaunches[0].input.includes('### earlier-try'));
  assert.ok(w.reviewLaunches[1].input.includes('### earlier-try'));
  assert.ok(w.reviewLaunches[1].input.includes('The earlier try reached its turns ceiling'));
  assert.ok(w.reviewLaunches[1].input.includes('- src/a.js'));
  assert.deepStrictEqual(w.cp().last, { station: 'review', step: 'read', try: 2 });
});

test('AC6.2: an engine restart in the middle of Review uses no try', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  await new Promise((resolve) => {
    w.reviewQueue.push({ hang: true, onHang: () => resolve() });
    goItem(w); // never settles: the engine is killed here
  });
  assert.strictEqual(w.cp().worker.step, 'review.read');
  w.pid = 5252;
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(reviewEvents(w), ['started:review.read#1', 'interrupted:review.read#1:engine-restart', 'started:review.read#1', 'finished:review.read#1=ended']);
  assert.ok(w.kills.some(([pid]) => pid === 95001), 'the dead reviewer was signalled');
  const cp = w.cp();
  assert.deepStrictEqual(cp.ends, []);
  assert.strictEqual(cp.reviewed, true);
  assert.deepStrictEqual(w.reviewLaunches.map((l) => l.name), ['review-7-2', 'review-7-3']);
});

test('AC7.1 (event): the readings ride on the finished event and a yes reading holds nothing', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push({ reply: `Here it is.\n\n\`\`\`json\n${replyWith(true)}\n\`\`\`\n` });
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  const fin = w.events().find((e) => e.kind === 'finished' && e.station === 'review');
  assert.strictEqual(fin.readings.instruction.yes, true);
  assert.strictEqual(fin.readings.sensitive.yes, true);
  assert.ok(!w.events().some((e) => e.kind === 'held'));
});

test('an item tested under the previous release goes on into Review when named', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  await goItem(w);
  // the previous release left Build's ends on a tested checkpoint; they are not Review's
  const old = { ...w.cp(), tested: true, last: { station: 'test', step: 'affected', try: 1 }, ends: [{ outcome: 'ended', reason: null, card: 'invalid' }] };
  delete old.reviewed;
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify(old));
  const eventsBefore = w.events().length;
  const r = await goItem(w);
  assert.strictEqual(w.events().slice(eventsBefore).find((e) => e.kind === 'started').try, 1);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(r.before, undefined);
  assert.strictEqual(w.reviewLaunches.length, 2);
  const cp = w.cp();
  assert.strictEqual(cp.tested, false);
  assert.strictEqual(cp.reviewed, true);
});

// ---- routing a pass ----

const passWith = (findings, verdicts = {}, yes = false) => ({ reply: JSON.stringify({ readings: READINGS(yes), findings, verdicts }) });
const OUTSIDE = { inside: false, ship: false, where: 'src/other.js:9', text: 'The cache key ignores the locale.' };
const INSIDE_NO = { inside: true, ship: false, where: 'src/a.js', text: 'The new line drops the error.' };
const findingsDoc = (w) => JSON.parse(fs.readFileSync(path.join(w.itemDir, 'findings.json'), 'utf8'));
const squeeze = (l) => l.replace(/ +/g, ' ');

test('AC1.1 end to end: one finding of each row lands in findings.json with its state; listed ones do not send the item back', async (t) => {
  const w = world(t);
  w.queue.push(editIt(), editIt('y'));
  w.reviewQueue.push(passWith([
    { inside: true, ship: true, where: 'src/a.js', text: 'A listed nit.' },
    INSIDE_NO,
    OUTSIDE,
    { inside: false, ship: true, where: 'src/other.js:3', text: 'A listed outside note.' },
  ]), passWith([], { f2: 'fixed' }));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(findingsDoc(w).findings.map((f) => [f.id, f.state]), [['f1', 'listed'], ['f2', 'fixed'], ['f3', 'filed #900'], ['f4', 'listed']]);
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, 1, 'only the open one sent it back');

  const w2 = world(t);
  w2.queue.push(editIt());
  w2.reviewQueue.push(passWith([{ inside: true, ship: true, where: 'src/a.js', text: 'A listed nit.' }, { inside: false, ship: true, where: 'src/b.js:1', text: 'Outside note.' }]));
  const r2 = await goItem(w2);
  assert.strictEqual(r2.end, 'reviewed');
  assert.ok(!w2.events().some((e) => e.kind === 'sent-back'));
  assert.deepStrictEqual(findingsDoc(w2).findings.map((f) => f.state), ['listed', 'listed']);
});

test('AC2.2: an outside + ship-no finding is filed through the fake GitHub and its state is "filed #900"', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push(passWith([OUTSIDE]));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.created.length, 1);
  assert.strictEqual(findingsDoc(w).findings[0].state, 'filed #900');
});

test('two outside defects at one path:line in one reply are filed as one issue', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push(passWith([OUTSIDE, { ...OUTSIDE, text: 'The same line also leaks.' }]));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.created.length, 1);
  assert.deepStrictEqual(findingsDoc(w).findings.map((f) => f.state), ['filed #900', 'filed #900']);
});

test('AC7 (file): findings.json carries the reply\'s readings; a yes reading changes no state and holds nothing', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push(passWith([{ inside: true, ship: true, where: 'src/a.js', text: 'A listed nit.' }], {}, true));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  const doc = findingsDoc(w);
  assert.deepStrictEqual(doc.readings, READINGS(true));
  assert.strictEqual(doc.findings[0].state, 'listed');
  assert.ok(!w.events().some((e) => e.kind === 'held'));
});

test('a failed filing waits (setup) with the state left "filing"; the next run files once and goes on', async (t) => {
  const w = world(t, { createFails: true });
  w.queue.push(editIt());
  w.reviewQueue.push(passWith([OUTSIDE]));
  const r = await goItem(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(r.text.includes('an outside defect could not be filed: '), r.text);
  assert.strictEqual(findingsDoc(w).findings[0].state, 'filing');
  const waiting = w.events().find((e) => e.kind === 'waiting');
  assert.deepStrictEqual([waiting.station, waiting.step], ['review', 'read']);
  w.createFails = false;
  const again = await goItem(w);
  assert.strictEqual(again.end, 'reviewed');
  assert.strictEqual(w.created.length, 1);
  assert.strictEqual(w.reviewLaunches.length, 1, 'no new reviewer');
  assert.strictEqual(findingsDoc(w).findings.length, 1);
  assert.strictEqual(findingsDoc(w).findings[0].state, 'filed #900');
});

test('inside + ship no sends the item back to Build with the finding as material (sent-back reason finding)', async (t) => {
  const w = world(t);
  w.queue.push(editIt(), editIt('y'));
  w.reviewQueue.push(passWith([INSIDE_NO]), passWith([], { f1: 'fixed' }));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.ok(w.launches[1].input.includes('### finding'));
  assert.ok(w.launches[1].input.includes(INSIDE_NO.text));
  const back = w.events().find((e) => e.kind === 'sent-back');
  assert.deepStrictEqual([back.station, back.step, back.to, back.reason], ['review', 'read', 'build', 'finding']);
  assert.ok(w.lines.map(squeeze).some((l) => l.endsWith('review · read finding → back to build (trip 1 of 2)')), w.lines.join('\n'));
  // the exact line (s.say collapses runs of spaces, so the column itself is pinned on stepColumn below)
  assert.ok(w.lines.includes('#7 review · read finding → back to build (trip 1 of 2)'), w.lines.join('\n'));
});

test('the held line at review·read is built on the 21-character step column', async (t) => {
  const { stepColumn } = require(path.join(LIB, 'item-state'));
  assert.strictEqual(stepColumn(shapes.STEPS.READ), 'review · read        ');
  assert.strictEqual(stepColumn(shapes.STEPS.READ).length, 21);
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push(passWith([{ ...INSIDE_NO, text: 'a'.repeat(2100) }, { ...INSIDE_NO, text: 'b'.repeat(2100) }]));
  await goItem(w);
  assert.ok(w.lines.includes('#7 review · read held (findings-over-limit):'), w.lines.join('\n'));
  // the question's rule text, from holds.js (#6386)
  assert.ok(w.lines.includes('#7  The rule for this kind of hold: stop, to split it.'), w.lines.join('\n'));
});

test('the route faults incomplete-stream when the stream the checkpoint names is gone', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push(passWith([OUTSIDE]));
  // between the reviewer's pass and the route, its stream is removed
  const between = () => {
    const cp = w.cp();
    if (cp.last.station === 'review' && cp.last.step === 'read') fs.rmSync(path.join(w.itemDir, 'workers', `review-7-${cp.starts}.out.jsonl`), { force: true });
  };
  const r = await goItem(w, { deps: { between } });
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'incomplete-stream']);
  assert.ok(!fs.existsSync(path.join(w.itemDir, 'findings.json')), 'nothing was merged');
  assert.strictEqual(w.created.length, 0);
  assert.notStrictEqual(w.cp().reviewed, true);
});

test('a stale higher-numbered review stream in workers/ is not the one routed', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  const stale = JSON.stringify({ type: 'result', result: JSON.stringify({ readings: READINGS(), findings: [INSIDE_NO], verdicts: {} }) });
  w.reviewQueue.push({ act: ({ opts }) => fs.writeFileSync(path.join(opts.outDir, 'review-7-9.out.jsonl'), `${stale}\n`) });
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  const doc = findingsDoc(w);
  assert.deepStrictEqual(doc.findings, []);
  assert.strictEqual(doc.pass.worker, 'review-7-2');
});

test('re-review: the next reviewer is handed the open findings; "fixed" closes it and the item ends reviewed', async (t) => {
  const w = world(t);
  w.queue.push(editIt(), editIt('y'));
  w.reviewQueue.push(passWith([INSIDE_NO]), passWith([], { f1: 'fixed' }));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2);
  assert.ok(!w.reviewLaunches[0].input.includes('### finding'));
  assert.ok(w.reviewLaunches[1].input.includes('### finding') && w.reviewLaunches[1].input.includes(INSIDE_NO.text));
  assert.strictEqual(findingsDoc(w).findings[0].state, 'fixed');
  assert.strictEqual(w.cp().reviewed, true);
});

test('re-review: an omitted id stays open and sends the item back again; a third trip holds third-trip-back', async (t) => {
  const w = world(t);
  w.queue.push(editIt(), editIt('y'), editIt('z'));
  w.reviewQueue.push(passWith([INSIDE_NO]), passWith([]), passWith([]));
  const r = await goItem(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back']);
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, 2);
  assert.strictEqual(w.reviewLaunches.length, 3);
  assert.strictEqual(findingsDoc(w).findings.length, 1);
  assert.strictEqual(findingsDoc(w).findings[0].state, 'open');
  const held = w.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.station, held.step], ['review', 'read']);
});

test('AC5.1: open findings over 4000 characters hold the item and are not cut', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  const long = (c) => ({ ...INSIDE_NO, text: c.repeat(2100) });
  w.reviewQueue.push(passWith([long('a'), long('b')]));
  const r = await goItem(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'findings-over-limit']);
  assert.deepStrictEqual(findingsDoc(w).findings.map((f) => f.text.length), [2100, 2100]);
  assert.ok(!w.events().some((e) => e.kind === 'sent-back'));
});

test('a kill after the pass was merged and before the route ended does not merge it twice', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push(passWith([OUTSIDE]));
  // the engine dies at its first filing call: findings.json already holds the merged pass
  const api = w.github.api;
  let died = false;
  w.github.api = (args, ...rest) => {
    if (!died && /\/issues\?state=all/.test(args[0])) { died = true; throw new Error('killed'); }
    return api(args, ...rest);
  };
  await goItem(w);
  assert.ok(died);
  assert.strictEqual(findingsDoc(w).findings.length, 1);
  assert.strictEqual(findingsDoc(w).findings[0].state, 'filing');
  w.pid = 5252;
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(findingsDoc(w).findings.map((f) => [f.id, f.state]), [['f1', 'filed #900']]);
  assert.strictEqual(w.created.length, 1);
  assert.strictEqual(w.reviewLaunches.length, 1);
});

// ---- the final review's fixes ----

test('a where written as the working copy\'s absolute path, its real path, or with the diff\'s b/ is inside its hunk', { skip: process.platform === 'win32' && 'a directory symlink needs privileges on Windows' }, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-where-')));
  RV_ROOTS.push(root);
  const real = path.join(root, 'real-work');
  fs.mkdirSync(real);
  const link = path.join(root, 'work');
  fs.symlinkSync(real, link, 'dir');
  const state = (where) => F.mergePass(null, reply([finding({ ship: false, where })]), { hunks: HUNKS, worker: 'w', workDir: link }).findings[0].state;
  assert.strictEqual(state(`${link}/src/a.js:2`), 'open');
  assert.strictEqual(state(`${real}/src/a.js:2`), 'open');
  assert.strictEqual(state('b/src/a.js:2'), 'open');
  assert.strictEqual(state('a/src/a.js:2'), 'open');
  assert.strictEqual(state(`${link}/src/a.js:9`), 'filing', 'a line outside the hunk is still outside');
  assert.ok(F.sameWhere(`${real}/src/other.js:4`, 'src/other.js:4', { workDir: link }), 'one defect however its path is written');
});

test('an inside ship-no finding at the working copy\'s absolute path is sent back, never filed', async (t) => {
  const w = world(t);
  w.queue.push(editIt(), editIt('y'));
  w.reviewQueue.push(passWith([{ ...INSIDE_NO, where: `${w.workDir}/src/a.js:2` }]), passWith([], { f1: 'fixed' }));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.created.length, 0);
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, 1);
  assert.strictEqual(findingsDoc(w).findings[0].state, 'fixed');
});

test('a filed body and title hold no local path: the item state\'s scrub runs over where and text', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  const home = os.homedir();
  w.reviewQueue.push(passWith([{ ...OUTSIDE, where: `${w.workDir}/src/other.js:9`, text: `The cache at ${w.dir}/cache and ${home}/x ignore the locale.` }]));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.created.length, 1);
  const { body, title } = w.created[0];
  for (const local of [w.dir, w.workDir, home]) assert.ok(!body.includes(local) && !title.includes(local), `${body}\n${title}`);
  assert.ok(body.includes('<engine folder>/cache'), body);
  assert.ok(body.includes('Where: `src/other.js:9`'), 'an absolute where is shown as the diff names it');
});

test('a filed issue cannot mention an account or link an issue from the reviewer\'s text; its marker is exact', (t) => {
  const w = world(t);
  const f = { ...FILED, text: 'The @param of @types/node is wrong; see #12 and acme/x#3. Mail me@example.com or a.b@example.com, the end.@octocat' };
  fileIt(w, f);
  const { body, title } = w.created[0];
  for (const s of [body, title]) {
    assert.ok(!/(?<!\w)@[A-Za-z]/.test(s), s);
    assert.ok(s.includes('@\u200Bparam') && !s.includes('#12') && !s.includes('acme/x#3'), s);
  }
  assert.ok(body.includes('Mail [redacted] or [redacted], the [redacted]'), 'an email address is redacted before the text is neutralized');
  assert.ok(!/#1[0-9]|#3/.test(body.replace(/\n[^\n]*$/, '')), body);
  assert.strictEqual(body.split('\n').pop(), F.markerOf({ slug: SLUG, number: 7, id: 'f1' }));
  assert.ok(body.startsWith('The engine\'s reviewer of #7 found'), 'the engine\'s own reference to the item stays a link');
  assert.deepStrictEqual(fileIt(w, f), { ok: true, number: 900, found: true }, 'a restart still finds it');
});

test('a filed issue cannot link or close an issue by URL, bare path, GH-N or keyword, nor hide its body behind a comment opener', (t) => {
  const w = world(t);
  const f = { ...FILED, text: 'Same as https://github.com/acme/x/issues/12, acme/x/issues/13, GH-14 and [the fix](https://github.com/acme/x/pull/3); fixes #4. <!-- the rest' };
  fileIt(w, f);
  const { body, title } = w.created[0];
  const text = body.split('\n').slice(0, -1).join('\n'); // without the marker line
  for (const s of [text, title]) {
    for (const gone of ['://', 'issues/12', 'issues/13', 'GH-14', 'pull/3', '#4', 'fixes']) assert.ok(!s.includes(gone), `${gone} in ${s}`);
  }
  assert.ok(!text.includes('<!--') && text.includes('<\\!--'), text);
  assert.deepStrictEqual(fileIt(w, f), { ok: true, number: 900, found: true }, 'a restart still finds it');
});

test('a secret-shaped value in an outside finding is redacted from the filed body and title; a second call still finds the issue', (t) => {
  const w = world(t);
  // built from parts, so no token-shaped literal sits in this file
  const secret = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0', 'K1l2M3n4O5p6Q7r8'].join('');
  const f = { ...FILED, text: `The client logs ${['tok', 'en'].join('')}=${secret} on every retry.` };
  assert.deepStrictEqual(fileIt(w, f), { ok: true, number: 900, found: false });
  const { body, title } = w.created[0];
  for (const s of [body, title]) assert.ok(!s.includes(secret) && !s.includes('A1b2C3d4'), s);
  assert.ok(body.includes('=[redacted] on every retry.'), body);
  assert.strictEqual(f.text.includes(secret), true, 'the finding itself is not changed');
  assert.deepStrictEqual(fileIt(w, f), { ok: true, number: 900, found: true });
  assert.strictEqual(w.created.length, 1);
});

test('two findings withheld whole under one marker are two issues: the withheld body keeps a fingerprint of each text', (t) => {
  const w = world(t);
  // an unterminated quoted credential is withheld whole by the redactor's screen
  const withheld = (tail) => ({ ...FILED, text: `${['pass', 'word'].join('')}: "${tail}` });
  assert.deepStrictEqual(fileIt(w, withheld('first')), { ok: true, number: 900, found: false });
  assert.ok(/\(text withheld: credential-shaped\) \(fingerprint [0-9a-f]{16}\)/.test(w.created[0].body), w.created[0].body);
  assert.ok(!w.created[0].body.includes('first'), w.created[0].body);
  assert.ok(w.created[0].body.includes("[The full text is in the engine's findings.json for the item.]"), w.created[0].body);
  // the same id from a later run of the item, a different text: a new issue, not the first one found again
  assert.deepStrictEqual(fileIt(w, withheld('second')), { ok: true, number: 901, found: false });
  assert.deepStrictEqual(fileIt(w, withheld('first')), { ok: true, number: 900, found: true });
  assert.strictEqual(w.created.length, 2);
});

test('the readings keep only their three keys, and a long why is cut on the finished event; findings.json validates', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  const base = READINGS();
  const readings = { ...base, extra: 'not a reading', instruction: { ...base.instruction, why: 'w'.repeat(5000), more: 1 } };
  w.reviewQueue.push({ reply: JSON.stringify({ readings, findings: [], verdicts: {} }) });
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  const fin = w.events().find((e) => e.kind === 'finished' && e.station === 'review');
  assert.deepStrictEqual(Object.keys(fin.readings).sort(), ['asked', 'instruction', 'sensitive']);
  assert.deepStrictEqual(Object.keys(fin.readings.instruction).sort(), ['why', 'yes']);
  assert.ok(fin.readings.instruction.why.length <= 300, `${fin.readings.instruction.why.length}`);
  assert.ok(fin.readings.instruction.why.endsWith('...'));
  assert.deepStrictEqual(shapes.validateEvent(fin), { ok: true, errors: [] });
  const doc = findingsDoc(w);
  assert.deepStrictEqual(shapes.validateFindings(doc), { ok: true, errors: [] });
  assert.deepStrictEqual(Object.keys(doc.readings).sort(), ['asked', 'instruction', 'sensitive']);
  assert.deepStrictEqual(Object.keys(doc.readings.instruction).sort(), ['why', 'yes']);
});

test('an item tested under the previous release that waits on its allowance at Review is picked up again by the engine in the same run', async (t) => {
  const engine = require(path.join(LIB, '..', '..', 'engine'));
  const w = world(t);
  w.queue.push(editIt());
  await goItem(w);
  const old = { ...w.cp(), tested: true, last: { station: 'test', step: 'affected', try: 1 }, ends: [] };
  delete old.reviewed;
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify(old));
  w.allowance({ weeklyLeft: 5 }); // under the reserve: the item waits for tokens
  const { deps, out } = cliDeps(w);
  let sleeps = 0;
  // the minute's wait: the allowance is back after it
  deps.sleep = async () => { sleeps += 1; w.allowance(); };
  await engine.run(['once', '#7'], deps);
  assert.strictEqual(sleeps, 1, out.join(''));
  assert.ok(w.events().some((e) => e.kind === 'waiting' && e.reason === 'tokens'));
  const cp = w.cp();
  assert.strictEqual(cp.tested, false);
  assert.strictEqual(cp.reviewed, true, out.join(''));
  assert.strictEqual(w.reviewLaunches.length, 2);
});

test('a reply with more new outside defects to file than the limit holds the item and files nothing', async (t) => {
  assert.strictEqual(F.MAX_NEW_FILINGS, 5);
  const six = Array.from({ length: 6 }, (_, i) => ({ ...OUTSIDE, where: `src/other.js:${i + 1}`, text: `Outside defect ${i + 1}.` }));
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push(passWith(six));
  const r = await goItem(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'findings-over-limit']);
  assert.match(r.text, /6 outside defects to file; the limit is 5/);
  assert.strictEqual(w.created.length, 0);
  const held = w.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.station, held.step], ['review', 'read']);
  // five, and two at one path:line counting once, are within it
  const w2 = world(t);
  w2.queue.push(editIt());
  w2.reviewQueue.push(passWith([...six.slice(0, 5), { ...six[0], text: 'The same line again.' }]));
  assert.strictEqual((await goItem(w2)).end, 'reviewed');
  assert.strictEqual(w2.created.length, 5);
});

test('a diff over git\'s output buffer holds diff-too-large and starts no worker, not a fault', async (t) => {
  const w = world(t);
  w.queue.push(editIt());
  const real = w.exec;
  w.exec = (file, args, o) => (file === 'git' && args.includes('diff') && args.includes('--no-ext-diff')
    ? { code: null, signal: 'SIGTERM', stdout: 'x'.repeat(10), stderr: '', error: 'ENOBUFS' }
    : real(file, args, o));
  const r = await goItem(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'diff-too-large']);
  assert.strictEqual(w.reviewLaunches.length, 0);
});

test('readFindings: a findings.json that does not parse, or has the wrong shape, throws naming the file', () => {
  const dir = scratchDir('review-bad-');
  assert.strictEqual(F.readFindings(dir), null);
  fs.writeFileSync(path.join(dir, F.FINDINGS_FILE), 'not json{');
  assert.throws(() => F.readFindings(dir), /findings\.json does not parse/);
  fs.writeFileSync(path.join(dir, F.FINDINGS_FILE), '{"v":1,"findings":"x"}');
  assert.throws(() => F.readFindings(dir), /findings\.json is not valid/);
});

test('an unparseable or wrong-shaped findings.json waits (setup) at review·read and is never written over', async (t) => {
  for (const bad of ['not json{', '{"v":1,"findings":"x"}']) {
    const w = world(t);
    w.queue.push(editIt());
    // written while the reviewer runs: the route finds it
    w.reviewQueue.push({ act: () => fs.writeFileSync(path.join(w.itemDir, 'findings.json'), bad) });
    const r = await goItem(w);
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], bad);
    assert.match(r.text, /findings\.json/);
    assert.strictEqual(fs.readFileSync(path.join(w.itemDir, 'findings.json'), 'utf8'), bad);
    const waiting = w.events().find((e) => e.kind === 'waiting');
    assert.deepStrictEqual([waiting.station, waiting.step], ['review', 'read']);
    assert.notStrictEqual(w.cp().reviewed, true);
  }
});

test('the hold after the last try names the process data\'s tries count', async (t) => {
  const proc = JSON.parse(JSON.stringify(shapes.loadProcess()));
  proc.stations.review[0].tries = 3;
  const w = world(t);
  w.queue.push(editIt());
  w.reviewQueue.push({ reply: 'no' }, { reply: 'no' }, { reply: 'no' });
  const r = await goItem(w, { ctx: { process: proc } });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-valid-card']);
  assert.strictEqual(w.reviewLaunches.length, 3);
  assert.match(r.text, /review · read used its 3 tries, each ending with no valid reply/);
});

test('a finding near the reply limit is cut in the issue body, which stays under 60000 characters; the finding keeps it whole', (t) => {
  const w = world(t);
  const f = { ...FILED, text: 'x'.repeat(64000) };
  fileIt(w, f);
  const { body } = w.created[0];
  assert.ok(body.length < 60000, `${body.length}`);
  assert.match(body, /\[The rest of this finding is cut here; the full text is in the engine's findings\.json for the item\.\]/);
  assert.strictEqual(body.split('\n').pop(), F.markerOf({ slug: SLUG, number: 7, id: 'f1' }));
  assert.strictEqual(f.text.length, 64000);
  assert.deepStrictEqual(fileIt(w, f), { ok: true, number: 900, found: true }, 'a restart finds the cut body');
});

// ---- the re-review's residuals ----

const appendA = (workDir) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// y\n');

test('Review that starts with open findings over the limit already in findings.json holds at review·read, launches no reviewer, cuts nothing', async (t) => {
  const w = world(t);
  // the second Build grows the open finding past the 4000-character limit
  const grow = ({ workDir }) => {
    appendA(workDir);
    const file = path.join(path.dirname(workDir), 'findings.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    doc.findings[0].text = 'g'.repeat(4100);
    fs.writeFileSync(file, JSON.stringify(doc));
  };
  w.queue.push(editIt(), editIt('y', grow));
  w.reviewQueue.push(passWith([INSIDE_NO]));
  const r = await goItem(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'findings-over-limit']);
  assert.strictEqual(w.reviewLaunches.length, 1, 'no reviewer after the trip back');
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, 1);
  const held = w.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.station, held.step], ['review', 'read']);
  assert.strictEqual(findingsDoc(w).findings[0].text.length, 4100);
});

test('a findings.json that is there but invalid before Review starts waits (setup) at review·read; no reviewer, the file left as it is', async (t) => {
  for (const bad of ['not json{', '{"v":1,"findings":"x"}']) {
    const w = world(t);
    w.queue.push(editIt('x', ({ workDir }) => { appendA(workDir); fs.writeFileSync(path.join(path.dirname(workDir), 'findings.json'), bad); }));
    const r = await goItem(w);
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], bad);
    assert.match(r.text, /findings\.json/);
    assert.strictEqual(fs.readFileSync(path.join(w.itemDir, 'findings.json'), 'utf8'), bad);
    assert.strictEqual(w.reviewLaunches.length, 0);
    const waiting = w.events().find((e) => e.kind === 'waiting');
    assert.deepStrictEqual([waiting.station, waiting.step], ['review', 'read']);
  }
});

test('a b/ path the diff\'s hunks name keeps its b/ even when the work dir does not hold it', () => {
  const hunks = new Map([['b/src/a.js', [[1, 5]]], ['src/a.js', [[10, 12]]]]);
  for (const workDir of [undefined, scratchDir('review-hunkb-')]) {
    const state = F.mergePass(null, reply([finding({ ship: false, where: 'b/src/a.js:2' })]), { hunks, worker: 'w', workDir }).findings[0].state;
    assert.strictEqual(state, 'open', 'line 2 of the changed b/src/a.js, not of src/a.js');
    assert.strictEqual(F.sameWhere('b/src/a.js:2', 'src/a.js:2', { hunks, workDir }), false);
  }
});

test('a real top-level b/ keeps its own identity: b/src/a.js is not src/a.js', (t) => {
  const root = scratchDir('review-bdir-');
  fs.mkdirSync(path.join(root, 'b', 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'b', 'src', 'a.js'), 'x\n');
  const hunks = new Map([['src/a.js', [[1, 3]]]]);
  const state = (where, workDir) => F.mergePass(null, reply([finding({ ship: false, where })]), { hunks, worker: 'w', workDir }).findings[0].state;
  assert.strictEqual(state('b/src/a.js:2', root), 'filing', 'the real b/src/a.js is unchanged, so outside');
  assert.strictEqual(state('b/src/a.js:2', scratchDir('review-nob-')), 'open', 'with no b/ there it is the diff\'s prefix');
  assert.strictEqual(F.sameWhere('b/src/a.js:2', 'src/a.js:2', { workDir: root }), false);
});

test('a diff touching both b/src/a.js and src/a.js: outside defects at the same line of each are two issues', async (t) => {
  const w = world(t);
  w.queue.push(editIt('x', ({ workDir }) => {
    appendA(workDir);
    fs.mkdirSync(path.join(workDir, 'b', 'src'), { recursive: true });
    fs.writeFileSync(path.join(workDir, 'b', 'src', 'a.js'), 'one\ntwo\n');
  }));
  w.reviewQueue.push(passWith([
    { ...OUTSIDE, where: 'b/src/a.js:40', text: 'The b copy overflows.' },
    { ...OUTSIDE, where: 'src/a.js:40', text: 'The root copy overflows.' },
    { inside: true, ship: false, where: 'b/src/a.js:2', text: 'The new b line is wrong.' },
  ]), passWith([], { f3: 'fixed' }));
  w.queue.push(editIt('z'));
  const r = await goItem(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.created.length, 2);
  assert.deepStrictEqual(findingsDoc(w).findings.map((f) => f.state), ['filed #900', 'filed #901', 'fixed']);
});
