'use strict';
// The engine report's event reader and item states (#6394).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const report = require(path.join(LIB, 'engine', 'report'));
const events = require(path.join(LIB, 'engine', 'events'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { loadProcess } = shapes;

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-report-')); dirs.push(d); return d; };
const proc = loadProcess();
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();

let n = 0;
const KIND_FIELDS = {
  planned: { process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop' },
  held: { station: 'merge', text: 'held' },
  decided: { station: 'merge', decision: 'merge', by: 'maintainer' },
  stopped: {},
  finished: { station: 'merge', step: 'land', try: 1, outcome: 'passed' },
};
const ev = (kind, fields = {}) => ({
  v: 2, key: `k${++n}`, at: iso(T0), repo: 'o/r', item: 1, order: null, account: 'a1', kind, ...KIND_FIELDS[kind], ...fields,
});
const text = (list) => list.map((e) => JSON.stringify(e)).join('\n') + '\n';
const read = (list) => report.readEvents(text(list), { process: proc });
const facts = (list) => report.itemFacts(read(list).events);
const planned = (item, minutes, mode = 'loop') => ev('planned', { item, mode, at: iso(T0 + minutes * MIN) });

test('AC7.1: a malformed line is counted and named', () => {
  const bad = { ...ev('finished'), outcome: undefined };
  const out = report.readEvents(`${JSON.stringify(ev('planned'))}\nnot json\n${JSON.stringify(bad)}\n`, { process: proc });
  assert.strictEqual(out.malformed.length, 2);
  assert.deepStrictEqual(out.malformed.map((m) => m.line), [2, 3]);
  for (const m of out.malformed) assert.strictEqual(typeof m.error, 'string');
  assert.strictEqual(out.events.length, 1);
  assert.strictEqual(out.read, 3);
});

test('a planned event whose mode is neither loop nor named is malformed', () => {
  const out = read([planned(1, 0, 'Loop'), planned(2, 0, 'bogus'), planned(3, 0, 'named'), planned(4, 0, 'loop')]);
  assert.strictEqual(out.malformed.length, 2);
  assert.match(out.malformed[0].error, /planned mode "Loop" is neither loop nor named/);
  assert.match(out.malformed[1].error, /planned mode "bogus" is neither loop nor named/);
  const f = report.itemFacts(out.events);
  assert.deepStrictEqual(f.named.map((x) => x.number), [3]);
  assert.deepStrictEqual(f.loop.map((x) => x.number), [4]);
});

test('a non-object line is malformed, and a known kind that fails validation is not unknown', () => {
  const noOutcome = { ...ev('finished'), outcome: undefined };
  const out = report.readEvents(`42\nnull\n${JSON.stringify(noOutcome)}\n`, { process: proc });
  assert.strictEqual(out.malformed.length, 3);
  assert.deepStrictEqual(out.unknown, []);
});

test('an object with no string kind is malformed, not unknown', () => {
  const noKind = { ...ev('planned'), kind: undefined };
  const numKind = { ...ev('planned'), kind: 5 };
  const out = report.readEvents(`${JSON.stringify(noKind)}\n${JSON.stringify(numKind)}\n`, { process: proc });
  assert.strictEqual(out.malformed.length, 2);
  assert.deepStrictEqual(out.unknown, []);
});

test('an at that is not a date is malformed and cannot crash itemFacts', () => {
  const out = read([ev('planned', { at: 'not-a-date' }), planned(2, 0)]);
  assert.strictEqual(out.malformed.length, 1);
  assert.strictEqual(out.malformed[0].error, 'at is not a date');
  assert.strictEqual(out.events.length, 1);
  assert.doesNotThrow(() => report.itemFacts(out.events));
});

test('a merge hold stays held when a later accept hold follows without a decision', () => {
  const f = facts([planned(1, 0), ev('held', { at: iso(T0 + MIN) }), ev('held', { station: 'accept', at: iso(T0 + 2 * MIN) })]);
  const it = f.items.get('o/r#1');
  assert.strictEqual(it.heldNow, true);
  assert.strictEqual(it.waitingAccept, true);
});

test('the 20th and 21st loop items planned in the same millisecond: the 20th stays in the period', () => {
  const list = [];
  for (let i = 0; i < 19; i++) list.push(planned(i + 1, i));
  list.push(planned(20, 19), planned(21, 19));
  const f = facts(list);
  assert.strictEqual(f.loop[19].inPeriod, true);
  assert.strictEqual(f.loop[20].inPeriod, false);
});

test('an unknown kind is counted and named apart', () => {
  const out = report.readEvents(`${JSON.stringify({ ...ev('planned'), kind: 'nudged' })}\n`, { process: proc });
  assert.deepStrictEqual(out.unknown, [{ line: 1, kind: 'nudged' }]);
  assert.deepStrictEqual(out.malformed, []);
  assert.deepStrictEqual(out.events, []);
});

test('events are put in time order', () => {
  const newer = ev('planned', { item: 2, at: iso(T0 + MIN) });
  const older = ev('planned', { item: 1, at: iso(T0) });
  const out = read([newer, older]);
  assert.deepStrictEqual(out.events.map((e) => e.item), [1, 2]);
  assert.deepStrictEqual(out.events.map((e) => e.fileLine), [2, 1]);
});

test('a read line event keeps its own line array; the file line is under fileLine', () => {
  const lineEvent = ev('line', { item: null, orderBy: 'grant', line: [], waiting: [], setAside: [], larger: 0 });
  const out = read([ev('planned'), lineEvent]);
  assert.deepStrictEqual(out.malformed, []);
  const got = out.events.find((e) => e.kind === 'line');
  assert.deepStrictEqual(got.line, [], 'the line array is not the file line number');
  assert.strictEqual(got.fileLine, 2);
});

test('real writer: events written by appendEvent read back valid', () => {
  const dir = tmp();
  const now = () => new Date(T0);
  events.appendEvent({ dir, event: { repo: 'o/r', item: 5, kind: 'started', station: 'build', step: 'implement', try: 1, due: iso(T0 + MIN) }, now, account: 'a1' });
  events.appendEvent({ dir, event: { repo: 'o/r', item: 5, kind: 'stopped' }, now: () => new Date(T0 + MIN), account: 'a1' });
  const out = report.readEvents(fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8'), { process: proc });
  assert.deepStrictEqual(out.malformed, []);
  assert.strictEqual(out.events.length, 2);
  assert.strictEqual(report.itemFacts(out.events).now, iso(T0 + MIN));
});

const wordEv = (minutes, fields = {}) => ev('word', { repo: null, item: null, version: '6.200.0', knows: [], at: at(minutes), ...fields });
const wordApart = () => [
  ev('waiting', { repo: null, item: null, reason: 'no-allowance', at: at(0) }),
  ev('started', { station: 'build', step: 'implement', try: 1, due: at(20), at: at(10) }),
];

test('AC12.1: word events stay out of readEvents events', () => {
  const base = wordApart();
  const plain = read(base);
  const withWords = read([...base, wordEv(1), wordEv(2), wordEv(3)]);
  assert.deepStrictEqual(withWords.events, plain.events);
  assert.strictEqual(withWords.words, 3);
  assert.strictEqual(plain.words, 0);
  assert.deepStrictEqual(withWords.unknown, []);
  assert.deepStrictEqual(withWords.malformed, []);
  assert.strictEqual(withWords.read, 5);
});

test('AC12.1: a word with no version is malformed, not counted as a word', () => {
  const out = read([wordEv(1, { version: undefined })]);
  assert.strictEqual(out.words, 0);
  assert.strictEqual(out.malformed.length, 1);
  assert.deepStrictEqual(out.events, []);
});

test('AC12.2: the time split, now and the unknown-kind line are unchanged by words', async () => {
  const lines = (list) => runOnce(exampleFolder({ 'events.jsonl': text(list) })).then((r) => r.text.split('\n'));
  const plain = await lines(wordApart());
  const withWords = await lines([...wordApart(), wordEv(1), wordEv(2), wordEv(3)]);
  const readLine = (l) => l.startsWith('events read ');
  assert.deepStrictEqual(withWords.filter((l) => !readLine(l)), plain.filter((l) => !readLine(l)));
  assert.ok(withWords.some((l) => l.includes('of an unknown kind 0')), withWords.join('\n'));
  assert.ok(withWords.includes('events read 5 · malformed 0 · of an unknown kind 0'));
});

test('CRLF reads as LF', () => {
  const lf = fs.readFileSync(path.join(ROOT, 'plugin', 'engine', 'examples', 'events.jsonl'), 'utf8');
  const a = report.readEvents(lf, { process: proc });
  const b = report.readEvents(lf.replace(/\n/g, '\r\n'), { process: proc });
  assert.ok(a.events.length > 0);
  assert.deepStrictEqual(b.events.map((e) => e.key), a.events.map((e) => e.key));
  assert.deepStrictEqual(b.malformed, a.malformed);
  // A malformed CRLF line is named without its carriage return.
  const bad = report.readEvents('not json\r\n', { process: proc }).malformed;
  assert.deepStrictEqual(bad, report.readEvents('not json\n', { process: proc }).malformed);
  assert.ok(!bad[0].error.includes('\r'), JSON.stringify(bad[0].error));
});

test('the period counts from the first loop item and named items are apart', () => {
  const f = facts([planned(10, 0, 'named'), planned(1, 5), planned(2, 6), planned(3, 7)]);
  assert.strictEqual(f.period.start, iso(T0 + 5 * MIN));
  assert.strictEqual(f.loop.length, 3);
  assert.strictEqual(f.named.length, 1);
  assert.strictEqual(f.named[0].mode, 'named');
  assert.strictEqual(f.named[0].inPeriod, false);
  assert.strictEqual(f.now, iso(T0 + 7 * MIN));
});

test('the period ends at the 21st loop item', () => {
  const list = [];
  for (let i = 0; i < 21; i++) list.push(planned(i + 1, i));
  const f = facts(list);
  assert.strictEqual(f.loop.length, 21);
  assert.strictEqual(f.loop.filter((x) => x.inPeriod).length, report.PERIOD_ITEMS);
  assert.strictEqual(f.loop[20].inPeriod, false);
  assert.ok(f.loop.slice(0, 20).every((x) => x.inPeriod));
  assert.strictEqual(f.period.end, iso(T0 + 20 * MIN));
});

test('AC18.1: a held item whose hold a run-again decided is not held now', () => {
  const list = [planned(1, 0), ev('held', { item: 1, station: 'merge', step: 'ci', at: iso(T0 + MIN) }), ev('decided', { item: 1, station: 'merge', step: 'ci', decision: 'run-again', at: iso(T0 + 2 * MIN) })];
  assert.strictEqual(facts(list).items.get('o/r#1').heldNow, false);
  assert.strictEqual(facts(list.slice(0, 2)).items.get('o/r#1').heldNow, true);
});

test('the period ends at 28 days', () => {
  const f = facts([planned(1, 0), planned(2, 29 * 24 * 60)]);
  assert.strictEqual(f.period.end, iso(T0 + report.PERIOD_DAYS * report.DAY_MS));
  assert.strictEqual(f.loop[0].inPeriod, true);
  assert.strictEqual(f.loop[1].inPeriod, false);
});

test('item states follow the spec\'s words', () => {
  const list = [
    planned(1, 0), planned(2, 0), planned(3, 0), planned(4, 0), planned(5, 0), planned(6, 0), planned(7, 0),
    ev('finished', { item: 1, at: iso(T0 + MIN) }),
    ev('held', { item: 2, at: iso(T0 + MIN) }),
    ev('held', { item: 3, at: iso(T0 + MIN) }), ev('decided', { item: 3, at: iso(T0 + 2 * MIN) }),
    ev('held', { item: 4, station: 'accept', at: iso(T0 + MIN) }),
    ev('stopped', { item: 5, at: iso(T0 + MIN) }), ev('decided', { item: 5, decision: 'stop', at: iso(T0 + 2 * MIN) }),
    ev('decided', { item: 6, decision: 'take-out', at: iso(T0 + MIN) }),
    ev('finished', { item: 7, station: 'build', step: 'implement', at: iso(T0 + MIN) }),
  ];
  const it = facts(list).items;
  const get = (i) => it.get(`o/r#${i}`);
  assert.strictEqual(get(1).merged, true);
  assert.strictEqual(get(7).merged, false);
  assert.strictEqual(get(2).heldNow, true);
  assert.strictEqual(get(3).heldNow, false);
  assert.strictEqual(get(4).waitingAccept, true);
  assert.strictEqual(get(4).heldNow, false);
  assert.strictEqual(get(5).stopped, true);
  assert.strictEqual(get(6).takenOut, true);
  assert.strictEqual(get(6).stopped, false);
  assert.strictEqual(get(2).repo, 'o/r');
  assert.strictEqual(get(2).number, 2);
});

test('held then decided is judged in time order, not file order', () => {
  const decided = ev('decided', { at: iso(T0 + 2 * MIN) });
  const held = ev('held', { at: iso(T0 + MIN) });
  const f = facts([planned(1, 0), decided, held]);
  assert.strictEqual(f.items.get('o/r#1').heldNow, false);
});

test('an item with no planned event is not taken but keeps its events', () => {
  const f = facts([ev('held', { item: 9 })]);
  assert.strictEqual(f.loop.length + f.named.length, 0);
  assert.strictEqual(f.items.get('o/r#9').takenAt, null);
  assert.strictEqual(f.items.get('o/r#9').events.length, 1);
});

test('no loop item yet', () => {
  const f = facts([planned(10, 0, 'named')]);
  assert.strictEqual(f.period, null);
  assert.deepStrictEqual(f.loop, []);
  assert.strictEqual(f.named.length, 1);
  assert.strictEqual(report.itemFacts(read([]).events).now, null);
  assert.strictEqual(report.itemFacts([]).now, null);
});

// ---- Task 2: points come from one function; the inputs are read from the folder ----
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');
const EXAMPLE_WEIGHTS = JSON.parse(readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'weights.json')));
const worker = (fields) => ({ model: 'sonnet', effort: 'medium', turns: 1, firstTurn: 1, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, ...fields });
const withWorker = (fields) => ev('finished', { worker: worker(fields) });
const M = 1e6;

test('points come from pointsOf: a sonnet block with 1,000,000 output tokens weighs 0.8', () => {
  const e = withWorker({ tokens: { input: 0, output: M, cacheWrite: 0, cacheRead: 0 } });
  const out = report.weigh([e], EXAMPLE_WEIGHTS);
  assert.ok(Math.abs(out.perEvent.get(e).points - 0.8) < 1e-9);
  assert.strictEqual(out.perEvent.get(e).tokens, M);
  assert.ok(Math.abs(out.perEvent.get(e).byKind.output - 0.8) < 1e-9);
  assert.deepStrictEqual(out.unweighted, []);
});

test('byModel keys are weighed by family', () => {
  const e = withWorker({ byModel: { 'claude-opus-4-1': { input: 0, output: M, cacheWrite: 0, cacheRead: 0 } } });
  const out = report.weigh([e], EXAMPLE_WEIGHTS);
  assert.ok(Math.abs(out.perEvent.get(e).points - 1.35) < 1e-9);
});

test('a model with no full weight entry adds no points and is named', () => {
  const e = withWorker({ byModel: { 'claude-haiku-4': { input: 10, output: 0, cacheWrite: 0, cacheRead: 5 } } });
  const out = report.weigh([e], EXAMPLE_WEIGHTS);
  assert.strictEqual(out.perEvent.get(e).points, 0);
  assert.deepStrictEqual(out.unweighted, ['haiku/cacheRead', 'haiku/input']);
});

test('no weights: tokens only', () => {
  const e = withWorker({ tokens: { input: 3, output: 4, cacheWrite: 0, cacheRead: 5 } });
  const row = report.weigh([e, ev('held')], null).perEvent.get(e);
  assert.strictEqual(row.points, null);
  assert.deepStrictEqual(row.byKind, { input: 3, output: 4, cacheWrite: 0, cacheRead: 5 });
  assert.strictEqual(row.tokens, 12);
  assert.deepStrictEqual(report.weigh([e], null).unweighted, []);
});

test('an event with no worker block is not weighed', () => {
  const held = ev('held');
  assert.strictEqual(report.weigh([held], EXAMPLE_WEIGHTS).perEvent.has(held), false);
});

test('inputs: missing, invalid and valid files', () => {
  const dir = tmp();
  const none = report.readInputs(dir);
  assert.deepStrictEqual(none.weights, { missing: true });
  assert.deepStrictEqual(none.baseline, { missing: true });
  assert.strictEqual(none.eventsText, '');
  fs.writeFileSync(path.join(dir, 'weights.json'), '{}');
  fs.writeFileSync(path.join(dir, 'baseline.json'), 'not json');
  fs.writeFileSync(path.join(dir, 'events.jsonl'), 'x\n');
  const bad = report.readInputs(dir);
  assert.match(bad.weights.invalid, /required/);
  assert.ok(typeof bad.baseline.invalid === 'string' && bad.baseline.invalid.length > 0);
  assert.strictEqual(bad.eventsText, 'x\n');
  fs.writeFileSync(path.join(dir, 'weights.json'), JSON.stringify(EXAMPLE_WEIGHTS));
  assert.deepStrictEqual(report.readInputs(dir).weights, { ok: EXAMPLE_WEIGHTS });
});

const twoWorkers = () => [
  withWorker({ tokens: { input: 0, output: M, cacheWrite: 0, cacheRead: 0 } }),
  withWorker({ tokens: { input: M, output: 2 * M, cacheWrite: 0, cacheRead: 0 } }),
];

test('AC15.1: itemPoints equals weigh\'s sum over the same events', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'weights.json'), JSON.stringify(EXAMPLE_WEIGHTS));
  const evs = twoWorkers();
  const sum = [...report.weigh(evs, EXAMPLE_WEIGHTS).perEvent.values()].reduce((s, r) => s + r.points, 0);
  assert.ok(sum > 0);
  near(report.itemPoints({ dir, events: evs }), sum);
});

test('AC15.1: itemPoints is null with no weights file', () => {
  assert.strictEqual(report.itemPoints({ dir: tmp(), events: twoWorkers() }), null);
});

test('AC15.1: itemPoints is null with an invalid weights file', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'weights.json'), '{}');
  assert.strictEqual(report.itemPoints({ dir, events: twoWorkers() }), null);
});

// AC5.1. Scope (spec Planning Decisions): plugin/bin/ and tools/. Recall limits: a name reached through a computed
// property or a string-built require is not seen; the scan reads the names as words in stripped text.
const WEIGHTS_READERS = new Set(['plugin/bin/lib/engine/report.js', 'plugin/bin/lib/engine/shapes.js', 'plugin/bin/lib/engine/deputy-day.js']);
const POINTS_USERS = new Set(['plugin/bin/lib/engine/report.js', 'plugin/bin/lib/engine/baseline.js', 'plugin/bin/lib/engine/deputy-day.js', 'tools/engine-replay-score/score-item.js']);
const ALLOWED = {
  'tools/engine-baseline.js': 'computes the baseline with the same weights (storyboard 15); its points still come from baseline.js pointsOf',
};
// A file that is not CommonJS cannot be judged by the stripper's compile oracle; it is scanned as raw text instead
// (comments included, so the scan only over-reports). Removal condition: the file stops being an ES module.
const RAW_SCANNED = new Set(['tools/review-replay/replay.workflow.js']);
const walkJs = (dir, out = []) => {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) { if (d.name !== 'node_modules') walkJs(p, out); } else if (d.name.endsWith('.js')) out.push(p);
  }
  return out;
};
function scanPoints(name, raw) {
  let stripped = stripComments(raw);
  const offenders = [];
  const verdict = stripperVerdict(raw, stripped);
  if (verdict === 'unparseable' && RAW_SCANNED.has(name)) stripped = raw;
  else if (verdict !== 'ok') offenders.push(`${name}: ${STRIPPER_VERDICT_MESSAGES[verdict]}`);
  if (/\bvalidateWeights\b/.test(stripped) && !WEIGHTS_READERS.has(name) && !Object.hasOwn(ALLOWED, name)) offenders.push(`${name}: names validateWeights`);
  if (/\bpointsOf\b/.test(stripped) && !POINTS_USERS.has(name)) offenders.push(`${name}: names pointsOf`);
  return offenders;
}

test('AC5.1: points are computed in one function only', () => {
  const binFiles = walkJs(path.join(ROOT, 'plugin', 'bin'));
  const toolFiles = walkJs(path.join(ROOT, 'tools'));
  const files = [...binFiles, ...toolFiles];
  // Floors sit just under today's counts (748 and 55); raise them when files are added, never lower them.
  assert.ok(binFiles.length >= 740, `only ${binFiles.length} plugin/bin files walked; the walk stopped finding the tree`);
  assert.ok(toolFiles.length >= 50, `only ${toolFiles.length} tools files walked; the walk stopped finding the tree`);
  const offenders = [];
  const texts = new Map();
  for (const file of files) {
    const name = path.relative(ROOT, file).split(path.sep).join('/');
    const raw = readText(file);
    texts.set(name, raw);
    offenders.push(...scanPoints(name, raw));
  }
  assert.deepStrictEqual(offenders, []);
  for (const name of RAW_SCANNED) {
    assert.ok(texts.has(name), `${name} is raw-scanned but the walk did not read it`);
    assert.strictEqual(stripperVerdict(texts.get(name), stripComments(texts.get(name))), 'unparseable', `${name} no longer needs the raw-scan carve-out`);
  }
  const mine = stripComments(texts.get('plugin/bin/lib/engine/report.js'));
  assert.match(mine, /\bvalidateWeights\b/);
  assert.match(mine, /\bpointsOf\b/);
  for (const name of Object.keys(ALLOWED)) assert.ok(texts.has(name), `${name} is allowed by name but does not exist`);
});

test('AC5.1 go-red: the matcher flags a planted weights import and ignores a comment', () => {
  assert.strictEqual(scanPoints('plugin/bin/lib/engine/status.js', "const { validateWeights } = require('./shapes');").length, 1);
  assert.strictEqual(scanPoints('plugin/bin/lib/engine/status.js', '/* validateWeights */').length, 0);
  assert.strictEqual(scanPoints('plugin/bin/lib/engine/status.js', 'const p = pointsOf(t, w);').length, 1);
  // An unparseable file outside RAW_SCANNED is an offender; inside it, it is scanned as raw text instead.
  assert.strictEqual(scanPoints('plugin/bin/lib/engine/status.js', 'export const x = 1;').length, 1);
  assert.strictEqual(scanPoints('tools/review-replay/replay.workflow.js', 'export const x = 1;').length, 0);
  assert.strictEqual(scanPoints('tools/review-replay/replay.workflow.js', 'export const x = pointsOf;').length, 1);
});

// #6815 AC14: the deputy's day count is the one other reader of the weights and user of pointsOf; the scan above passes with it
// added to both sets and nothing else.
test('AC14.1: only report.js, shapes.js and deputy-day.js read the weights, and only report.js, baseline.js and deputy-day.js name pointsOf', () => {
  const raw = readText(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'deputy-day.js'));
  assert.deepStrictEqual(scanPoints('plugin/bin/lib/engine/deputy-day.js', raw), []);
  const mine = stripComments(raw);
  assert.match(mine, /\bvalidateWeights\b/);
  assert.match(mine, /\bpointsOf\b/);
});

test('AC14.2: a pointsOf call planted in deputy.js fails the scan', () => {
  const raw = readText(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'deputy.js'));
  assert.deepStrictEqual(scanPoints('plugin/bin/lib/engine/deputy.js', raw), []);
  const planted = `${raw}\nconst planted = baseline.pointsOf(tokens, weights);\n`;
  assert.deepStrictEqual(scanPoints('plugin/bin/lib/engine/deputy.js', planted), ['plugin/bin/lib/engine/deputy.js: names pointsOf']);
});

// ---- Task 3: the measure and the guards ----
const { median: medianOf, THIN_BELOW, validateBaseline, RULE } = require(path.join(LIB, 'engine', 'baseline'));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const at = (minutes) => iso(T0 + minutes * MIN);
// A worker block of `points` weekly points: sonnet output weighs 0.8 per million tokens.
const work = (item, points, minutes = 1, fields = {}) => ev('finished', {
  item, station: 'build', step: 'implement', at: at(minutes),
  worker: worker({ tokens: { input: 0, output: Math.round((points / 0.8) * M), cacheWrite: 0, cacheRead: 0 }, rewritten: 0 }), ...fields,
});
const land = (item, minutes = 2) => ev('finished', { item, at: at(minutes) });
// `count` merged items of `points` each, numbered from `from`.
const mergedItems = (count, points, { from = 1, mode = 'loop' } = {}) => {
  const out = [];
  for (let i = from; i < from + count; i++) out.push(planned(i, 0, mode), work(i, points), land(i));
  return out;
};
const baselineOf = (points, weightsDate = EXAMPLE_WEIGHTS.measured) => {
  const obj = {
    v: 1, median: medianOf(points), date: '2026-11-30', rule: RULE, weights: weightsDate,
    thin: points.length < THIN_BELOW, skipped: [],
    records: points.map((p, i) => ({
      record: i + 1, pr: i + 1, mergedAt: at(0), runId: `r${i}`, sessionId: `s${i}`, points: p,
      tokens: { sonnet: { input: 0, output: 1, cacheWrite: 0, cacheRead: 0 } }, unattributedTokens: {},
      sessionRuns: 1, attributedPoints: p, unattributedPoints: 0, unweighted: [],
    })),
  };
  assert.deepStrictEqual(validateBaseline(obj).errors || [], []);
  return { ok: obj };
};
const tenAt = (v) => Array(10).fill(v);
const fig = (list, { weights = { ok: EXAMPLE_WEIGHTS }, base = baselineOf(tenAt(1.0)) } = {}) => {
  const evs = read(list).events;
  return report.figures({
    facts: report.itemFacts(evs), weighed: report.weigh(evs, weights.ok || null), weights, baseline: base, process: proc,
  });
};

// Ten merged loop items with a median of 0.2: counting one more item of 5.0 among them would make it 0.3.
const tenSplit = () => [...mergedItems(5, 0.1), ...mergedItems(5, 0.3, { from: 6 })];

test('AC2.1: named items are not in the median', () => {
  const f = fig([...tenSplit(), ...mergedItems(2, 5, { from: 50, mode: 'named' })]);
  near(f.measure.median, 0.2);
});

test('AC2.2: named items are printed apart, and the engine count is loop items only', () => {
  const f = fig([...mergedItems(10, 0.1), ...mergedItems(2, 5, { from: 50, mode: 'named' })]);
  assert.strictEqual(f.named.count, 2);
  near(f.named.median, 5);
  assert.strictEqual(f.engineLoopMerged, 10);
  assert.strictEqual(f.engineMerged.size, 12);
  assert.ok(f.engineMerged.has('o/r#50') && f.engineMerged.has('o/r#51'));
});

for (const [name, end] of [['held', ev('held', { item: 99, at: at(3) })], ['stopped', ev('stopped', { item: 99, at: at(3) })]]) {
  test(`AC3.1: a ${name} item is in the total spend`, () => {
    const f = fig([...mergedItems(10, 0.1), planned(99, 0), work(99, 1.0), end]);
    near(f.guards.totalSpend, 0.2);
  });
  test(`AC3.2: a ${name} item is not in the median`, () => {
    const f = fig([...tenSplit(), planned(99, 0), work(99, 5.0), end]);
    near(f.measure.median, 0.2);
  });
}

test('AC4.1: too few items', () => {
  const few = fig(mergedItems(9, 0.1));
  assert.ok(few.measure.notices.includes('too few items to read the bar'));
  assert.strictEqual(few.measure.verdict, null);
  const enough = fig(mergedItems(10, 0.1));
  assert.ok(!enough.measure.notices.includes('too few items to read the bar'));
  assert.strictEqual(enough.measure.verdict, 'met');
});

test('AC4.2: thin baseline', () => {
  const thin = fig(mergedItems(10, 0.1), { base: baselineOf(Array(9).fill(1.0)) });
  assert.ok(thin.measure.notices.includes('the baseline is thin: 9 records; the bar is not readable'));
  assert.strictEqual(thin.measure.verdict, null);
  const full = fig(mergedItems(10, 0.1));
  assert.ok(!full.measure.notices.some((n) => /thin/.test(n)));
  assert.strictEqual(full.measure.verdict, 'met');
});

test('AC4.3: tokens only', () => {
  const none = fig(mergedItems(10, 0.1), { weights: { missing: true } });
  assert.ok(none.measure.notices.includes('no weights file: tokens only'));
  assert.strictEqual(none.measure.unit, 'tokens');
  assert.strictEqual(none.measure.median, 125000);
  assert.strictEqual(none.measure.verdict, null);
  const weighed = fig(mergedItems(10, 0.1));
  assert.deepStrictEqual(weighed.measure.notices, []);
  assert.strictEqual(weighed.measure.unit, 'points');
  const bad = fig(mergedItems(10, 0.1), { weights: { invalid: 'v is required' } });
  assert.deepStrictEqual(bad.measure.notices, ['weights.json is not valid (v is required): tokens only']);
});

test('notices print in order', () => {
  const f = fig(mergedItems(9, 0.1), { weights: { missing: true }, base: baselineOf(Array(9).fill(1.0)) });
  assert.deepStrictEqual(f.measure.notices, [
    'no weights file: tokens only', 'too few items to read the bar', 'the baseline is thin: 9 records; the bar is not readable',
  ]);
});

test('a baseline weighed with other weights is not read', () => {
  const other = fig(mergedItems(10, 0.1), { base: baselineOf(tenAt(1.0), '2026-11-01') });
  assert.deepStrictEqual(other.measure.notices, ['the baseline was weighed with other weights (2026-11-01 against 2026-11-28); the bar is not readable']);
  assert.strictEqual(other.measure.verdict, null);
  assert.strictEqual(other.guards.verdict, null);
  const same = fig(mergedItems(10, 0.1));
  assert.deepStrictEqual(same.measure.notices, []);
});

test('the bar: met and missed', () => {
  const met = fig(mergedItems(10, 0.1));
  near(met.measure.bar, 0.2);
  assert.strictEqual(met.measure.verdict, 'met');
  assert.strictEqual(met.guards.verdict, 'met');
  const missed = fig(mergedItems(10, 0.3));
  assert.strictEqual(missed.measure.verdict, 'missed');
  assert.strictEqual(missed.guards.verdict, 'missed');
});

test('the loop\'s time is split by the rule', () => {
  const f = fig([
    planned(1, 0),
    ev('paused', { item: null, by: 'maintainer', text: 'p', at: at(0) }),
    ev('resumed', { item: null, by: 'maintainer', text: 'r', at: at(10) }),
    ev('started', { item: 1, station: 'build', step: 'implement', try: 1, due: at(50), at: at(10) }),
    ev('held', { item: 2, at: at(20) }),
    work(1, 0.1, 40),
    ev('decided', { item: 2, at: at(60) }),
    ev('waiting', { item: 3, reason: 'tokens', at: at(60) }),
    ev('interrupted', { item: 3, at: at(70) }),
    land(1, 100),
  ]);
  assert.deepStrictEqual(f.guards.time, { working: 30, waitingForYou: 20, waitingForTokens: 10, paused: 10, nothingToTake: 30 });
});

test('a zero-length loop gives no time split', () => {
  const f = fig([planned(1, 0)]);
  assert.deepStrictEqual(f.guards.time, { working: null, waitingForYou: null, waitingForTokens: null, paused: null, nothingToTake: null });
});

test('refused at admit counts each item once under its latest reason', () => {
  const f = fig([
    planned(3, 0),
    ev('refused', { item: 1, reason: 'blocked', at: at(1) }), ev('refused', { item: 1, reason: 'not-small', at: at(2) }),
    ev('refused', { item: 2, reason: 'blocked', at: at(3) }),
  ]);
  assert.deepStrictEqual(f.guards.refused, { count: 2, of: 3, byReason: [['blocked', 1], ['not-small', 1]] });
});

test('trips back by reason, in the report\'s order, zeros left out', () => {
  const back = (reason, minutes) => ev('sent-back', { item: 1, to: 'build', reason, at: at(minutes) });
  const f = fig([planned(1, 0), back('conflict', 1), back('finding', 2), back('tests-failed', 3), back('finding', 4)]);
  assert.deepStrictEqual(f.guards.tripsBack, [['tests-failed', 1], ['finding', 2], ['conflict', 1]]);
  assert.strictEqual(f.guards.dearestItem.tripsBack, 4);
});

test('a change at a Plan hold (sent-back to plan) restarts the plan visit and is no trip back, as the checkpoint counts none', () => {
  const back = (reason, minutes, to = 'build') => ev('sent-back', { item: 1, station: 'plan', step: 'write', to, reason, at: at(minutes) });
  const f = fig([planned(1, 0), back('change', 1, 'plan'), back('finding', 2)]);
  assert.deepStrictEqual(f.guards.tripsBack, [['finding', 1]]);
  assert.strictEqual(f.guards.dearestItem.tripsBack, 1);
});

test('accepted without a change', () => {
  const decide = (item, decision, minutes) => ev('decided', { item, station: 'accept', decision, at: at(minutes) });
  const f = fig([
    planned(1, 0), planned(2, 0), planned(3, 0),
    decide(1, 'accept', 1),
    decide(2, 'change', 1), decide(2, 'accept', 2),
    ev('held', { item: 3, station: 'accept', at: at(1) }),
  ]);
  assert.deepStrictEqual(f.guards.accepted, { withoutChange: 1, answered: 2, waiting: 1 });
});

test('rewritten share and first turn', () => {
  const block = (item, firstTurn, minutes) => ev('finished', {
    item, station: 'build', step: 'implement', at: at(minutes),
    worker: worker({ firstTurn, rewritten: 50, tokens: { input: 1000, output: 7, cacheWrite: 1000, cacheRead: 3000 } }),
  });
  const f = fig([planned(1, 0), block(1, 4, 1), block(1, 8, 2)]);
  near(f.guards.rewritten.pct, 1);
  assert.strictEqual(f.guards.rewritten.trialPct, proc.fit.trialRewrittenShare * 100);
  assert.deepStrictEqual(f.guards.firstTurn, [['build.implement', 6], ['review.read', null]]);
  assert.strictEqual(f.guards.fixedLoad, proc.fit.fixedLoad);
});

// ---- Task 3 fix round 1 ----
const twentyOneLoop = (first = 0) => Array.from({ length: 21 }, (_, i) => planned(i + 1, first + i));

test('dearest step is one step of one item summed over its tries', () => {
  const f = fig([
    planned(1, 0), work(1, 0.1, 1), work(1, 0.2, 2), work(1, 0.25, 3, { station: 'review', step: 'read' }),
  ]);
  near(f.guards.dearestStep, 0.3);
});

test('named items taken after the period end are left out', () => {
  const f = fig([...twentyOneLoop(), ...mergedItems(1, 5, { from: 50, mode: 'named' }), planned(51, 30, 'named'), work(51, 9, 31), land(51, 32)]);
  assert.strictEqual(f.named.count, 1);
  near(f.named.median, 5);
});

test('with no period, every named item is counted', () => {
  const f = fig([...mergedItems(2, 5, { from: 50, mode: 'named' })]);
  assert.strictEqual(f.named.count, 2);
});

test('time split: paused wins over working', () => {
  const f = fig([
    planned(1, 0),
    ev('paused', { item: null, by: 'maintainer', text: 'p', at: at(0) }),
    ev('started', { item: 1, station: 'build', step: 'implement', try: 1, due: at(50), at: at(10) }),
    ev('resumed', { item: null, by: 'maintainer', text: 'r', at: at(20) }),
    work(1, 0.1, 30), land(1, 40),
  ]);
  assert.deepStrictEqual(f.guards.time, { working: 25, waitingForYou: 0, waitingForTokens: 0, paused: 50, nothingToTake: 25 });
});

test('time split: waiting for tokens wins over waiting for you', () => {
  const f = fig([
    planned(1, 0), ev('held', { item: 2, at: at(0) }), ev('decided', { item: 2, at: at(20) }),
    ev('waiting', { item: 3, reason: 'tokens', at: at(10) }), ev('interrupted', { item: 3, at: at(30) }), land(1, 40),
  ]);
  assert.deepStrictEqual(f.guards.time, { working: 0, waitingForYou: 25, waitingForTokens: 50, paused: 0, nothingToTake: 25 });
});

test('time split: a repo-scope token wait ends at the next non-waiting event of that repo', () => {
  const f = fig([
    planned(1, 0), ev('waiting', { item: null, reason: 'no-allowance', at: at(0) }),
    ev('refused', { repo: 'x/y', item: 5, reason: 'blocked', at: at(10) }),
    ev('waiting', { item: 7, reason: 'setup', at: at(15) }),
    ev('refused', { item: 6, reason: 'blocked', at: at(20) }), land(1, 40),
  ]);
  assert.strictEqual(f.guards.time.waitingForTokens, 50);
  assert.strictEqual(f.guards.time.nothingToTake, 50);
});

test('time split: a machine-scope token wait ends at the next non-waiting event of any scope', () => {
  const f = fig([
    planned(1, 0), ev('waiting', { repo: null, item: null, reason: 'tokens', at: at(0) }),
    ev('waiting', { item: 7, reason: 'setup', at: at(10) }),
    ev('refused', { repo: 'x/y', item: 5, reason: 'blocked', at: at(20) }), land(1, 40),
  ]);
  assert.strictEqual(f.guards.time.waitingForTokens, 50);
  assert.strictEqual(f.guards.time.nothingToTake, 50);
});

test('AC14.1: a decided set event in a repository does not end that repository\'s token wait', () => {
  const f = fig([
    planned(1, 0), ev('waiting', { item: null, reason: 'tokens', at: at(0) }),
    ev('decided', { item: null, decision: 'set', by: 'maintainer', setting: 'deputy', value: 'off', settingsIssue: 7, settingsComment: 9, at: at(10) }),
    ev('refused', { item: 5, reason: 'blocked', at: at(20) }), land(1, 40),
  ]);
  assert.strictEqual(f.guards.time.waitingForTokens, 50);
  assert.strictEqual(f.guards.time.nothingToTake, 50);
});

test('header day counts from period start, capped at 28', () => {
  assert.strictEqual(fig([planned(1, 0), land(1, 2 * 24 * 60 + 60)]).header.day, 3);
  assert.strictEqual(fig([planned(1, 0)]).header.day, 1);
  assert.strictEqual(fig([planned(1, 0), land(1, 40 * 24 * 60)]).header.day, 28);
});

test('header models and whether they changed', () => {
  const same = fig([ev('planned', { item: 1, models: { implement: 'sonnet' } }), ev('planned', { item: 2, models: { implement: 'sonnet' } })]);
  assert.deepStrictEqual(same.header.models, [['implement', 'sonnet']]);
  assert.strictEqual(same.header.modelsUnchanged, true);
  const changed = fig([ev('planned', { item: 1, models: { implement: 'sonnet' } }), ev('planned', { item: 2, models: { implement: 'opus' } })]);
  assert.strictEqual(changed.header.modelsUnchanged, false);
});

test('questions per merged item count held events, accept holds included', () => {
  const f = fig([...mergedItems(10, 0.1), ev('held', { item: 1, at: at(3) }), ev('held', { item: 2, at: at(3) }),
    ev('held', { item: 3, station: 'accept', at: at(3) })]);
  near(f.guards.questions, 0.3);
});

test('worker starts per merged item: median and most', () => {
  const start = (item, step = 'implement', station = 'build') => ev('started', { item, station, step, try: 1, due: at(9), at: at(1) });
  const f = fig([...mergedItems(3, 0.1), start(1), start(2), start(2), start(2, 'read', 'review'), start(1, 'land', 'merge'),
    planned(4, 0), start(4), start(4), start(4), start(4)]);
  assert.deepStrictEqual(f.guards.starts, { median: 1, most: 3 });
});

test('held for a gap', () => {
  const f = fig([planned(1, 0), planned(2, 0), planned(3, 0), ev('held', { item: 1, reason: 'gap', at: at(1) }),
    ev('held', { item: 2, reason: 'ceiling', at: at(1) })]);
  assert.deepStrictEqual(f.guards.gap, { held: 1, of: 3 });
});

test('engine merges count only inside the period window', () => {
  const f = fig([
    ...twentyOneLoop(10), land(1, 25), land(2, 35),
    planned(50, 0, 'named'), land(50, 5),
  ]);
  assert.deepStrictEqual([...f.engineMerged], ['o/r#1']);
});

test('a loop item taken before the period\'s since but merged inside the new window is an engine merge', () => {
  const evs = read([planned(1, 0), planned(2, 10), work(2, 0.1, 11), land(2, 12), land(1, 13)]).events;
  const f = report.figures({
    facts: report.itemFacts(evs, { since: at(5) }), weighed: report.weigh(evs, EXAMPLE_WEIGHTS), weights: { ok: EXAMPLE_WEIGHTS }, baseline: baselineOf(tenAt(1.0)), process: proc,
  });
  assert.ok(f.engineMerged.has('o/r#1') && f.engineMerged.has('o/r#2'));
  assert.strictEqual(f.engineLoopMerged, 2);
});

test('the period end is exclusive for named items and engine merges, as for the loop items', () => {
  // The 21st loop item is taken at minute 20, so the period ends there; a later event puts now past the end.
  const f = fig([...twentyOneLoop(), planned(50, 20, 'named'), land(1, 20), land(2, 19), land(3, 30)]);
  assert.strictEqual(f.named.count, 0);
  assert.deepStrictEqual([...f.engineMerged], ['o/r#2']);
  assert.strictEqual(f.engineLoopMerged, 1);
});

// ---- Task 4: the render, the lane count and `engine report` ----
const engineCli = require(path.join(ROOT, 'plugin', 'bin', 'engine.js'));
const EXAMPLES = path.join(ROOT, 'plugin', 'engine', 'examples');
const EXPECTED = path.join(__dirname, 'fixtures', 'report-expected.txt');
const TEN_RECORDS = Array.from({ length: 10 }, (_, i) => Number((0.4 + i * 0.02).toFixed(2)));
const baselineText = (points = TEN_RECORDS) => JSON.stringify({ ...baselineOf(points).ok, date: '2026-12-08' });
// An engine folder; `files` maps a file name to its text.
const engineFolder = (files = {}) => {
  const dir = tmp();
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
  return dir;
};
const exampleFolder = (extra = {}) => engineFolder({
  'events.jsonl': readText(path.join(EXAMPLES, 'events.jsonl')),
  'weights.json': readText(path.join(EXAMPLES, 'weights.json')),
  'baseline.json': baselineText(),
  ...extra,
});
const listing = (dir) => fs.readdirSync(dir).sort().map((f) => [f, readText(path.join(dir, f))]);
const issueLine = (number, closedAt, reason = 'completed') => JSON.stringify({ number, closed_at: closedAt, state_reason: reason });
// the setting line is on no repository's main: a commit history with no `engine-takes-wider` in it
const NO_SETTING_HISTORY = { stdout: JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { history: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } } }), failure: null, status: null };
const reportDeps = (dir, github) => {
  const out = [];
  const calls = [];
  const api = typeof github === 'function' ? github : () => github;
  return {
    out, calls,
    deps: {
      env: { CLAUDE_TWEAKS_ENGINE_DIR: dir }, stdout: (s) => out.push(s), now: () => new Date('2026-12-31T00:00:00.000Z'),
      createGithub: ({ host }) => { calls.push({ host }); return { api: (args, call) => { calls.push({ args, call }); return call === 'read the history of a file on main' ? NO_SETTING_HISTORY : api(args); } }; },
    },
  };
};
const twoIssues = { stdout: `${issueLine(11, '2026-12-09T10:00:00Z')}\n${issueLine(12, '2026-12-09T12:00:00Z')}\n`, failure: null, status: null };
const runOnce = async (dir, github = twoIssues) => {
  const r = reportDeps(dir, github);
  const code = await report.runReport([], r.deps);
  return { code, text: r.out.join(''), calls: r.calls };
};

test('AC1.1: the report computed from the example events matches the checked-in output', async () => {
  const r = await runOnce(exampleFolder());
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.text, readText(EXPECTED));
});

// ---- Task 5 (#6816): the order-change lines and the time split ----
const lineEv = (repo, orderBy, minutes) => ({ repo, item: null, kind: 'line', orderBy, line: [], waiting: [], setAside: [], larger: 0, minutes });
// A folder whose events.jsonl the real writer wrote; each entry's `minutes` (from T0) is its time.
const writtenFolder = (list) => {
  const dir = engineFolder();
  for (const { minutes, ...event } of list) events.appendEvent({ dir, event, now: () => new Date(T0 + minutes * MIN), account: 'a1' });
  return dir;
};
const startedAt = (item, minutes) => ({ repo: 'o/r', item, kind: 'started', station: 'build', step: 'implement', try: 1, due: iso(T0 + 60 * MIN), minutes });
const planAt = (item, minutes) => ({ repo: 'o/r', item, kind: 'planned', ...KIND_FIELDS.planned, minutes });
const orderLines = (t) => t.split('\n').filter((l) => / the line takes /.test(l));

test('AC17.1: one line per change of orderBy, naming the repository, the new order and the UTC date of its first event', async () => {
  const r = await runOnce(writtenFolder([
    planAt(1, 0), lineEv('o/r', 'grant', 1), lineEv('o/r', 'priority', 2), lineEv('o/r', 'priority', 3),
    { ...lineEv('o/r', 'grant', 4), minutes: 24 * 60 + 5 }, lineEv('x/y', 'grant', 6), { ...lineEv('x/y', 'priority', 7), minutes: 2 * 24 * 60 },
  ]));
  assert.deepStrictEqual(orderLines(r.text), [
    'o/r: the line takes priority first since 2026-12-01',
    'o/r: the line takes the oldest grant first again since 2026-12-02',
    'x/y: the line takes priority first since 2026-12-03',
  ]);
  const all = r.text.split('\n');
  assert.ok(all[all.indexOf(orderLines(r.text)[2]) + 1].startsWith('events read '));
});

test('AC17.2: a first line event with priority prints a line', async () => {
  const r = await runOnce(writtenFolder([planAt(1, 0), lineEv('o/r', 'priority', 1)]));
  assert.deepStrictEqual(orderLines(r.text), ['o/r: the line takes priority first since 2026-12-01']);
});

test('AC17.3: a first line event with grant prints none', async () => {
  const r = await runOnce(writtenFolder([planAt(1, 0), lineEv('o/r', 'grant', 1), lineEv('o/r', 'grant', 2)]));
  assert.deepStrictEqual(orderLines(r.text), []);
});

test('AC17.4: no line events, no such line', async () => {
  const r = await runOnce(writtenFolder([planAt(1, 0), startedAt(1, 5)]));
  assert.deepStrictEqual(orderLines(r.text), []);
});

test('AC17.5: line events do not end a repository-level tokens wait: same split as without them, none of an unknown kind', async () => {
  const base = [planAt(1, 0), { repo: 'o/r', item: null, kind: 'waiting', reason: 'tokens', minutes: 10 }];
  const tail = [startedAt(1, 40), { repo: 'o/r', item: 1, kind: 'stopped', minutes: 50 }];
  const withLines = await runOnce(writtenFolder([...base, lineEv('o/r', 'grant', 15), lineEv('o/r', 'grant', 20), ...tail]));
  const without = await runOnce(writtenFolder([...base, ...tail]));
  const split = (t) => t.split('\n').find((l) => l.startsWith("  the loop's time"));
  assert.ok(split(without.text).includes('waiting for tokens'));
  assert.strictEqual(split(withLines.text), split(without.text));
  assert.ok(withLines.text.includes('of an unknown kind 0'));
});

test('AC6.1: the report writes nothing to GitHub', async () => {
  const r = await runOnce(exampleFolder());
  const argvs = r.calls.filter((c) => c.args).map((c) => c.args);
  assert.ok(argvs.length > 0);
  for (const a of argvs) {
    const method = a.indexOf('--method');
    assert.ok(method === -1 || a[method + 1] === 'GET', a.join(' '));
    // a GraphQL query (the route window's history read) carries its variables with -f; it is a read when it holds no mutation
    const query = a[0] === 'graphql' && !a.some((x) => /\bmutation\b/.test(x));
    for (const flag of query ? ['-F', '--field', '--raw-field', '--input'] : ['-f', '-F', '--field', '--raw-field', '--input']) assert.ok(!a.includes(flag), `${flag} in ${a.join(' ')}`);
  }
});

test('AC6.2: the report writes nothing to the events file', async () => {
  const dir = exampleFolder();
  const before = listing(dir);
  await runOnce(dir);
  assert.deepStrictEqual(listing(dir), before);
});

test('the lane count takes completed closes in the period that the engine did not merge', () => {
  const lines = [issueLine(1, '2026-12-09T10:00:00Z'), issueLine(2, '2026-12-09T10:00:00Z', 'not_planned'), issueLine(3, '2026-12-30T10:00:00Z'), issueLine(4, '2026-12-09T10:00:00Z')];
  const github = { api: () => ({ stdout: lines.join('\n'), failure: null, status: null }) };
  const got = report.laneCount({ github, repos: ['o/r'], since: '2026-12-09T00:00:00.000Z', until: '2026-12-10T00:00:00.000Z', engineMerged: new Set(['o/r#4']) });
  assert.deepStrictEqual(got, { v6: 1 });
});

test('GitHub unread: the lane line says so', async () => {
  const lane = (r) => r.text.split('\n').find((l) => l.startsWith('small items merged'));
  const thrown = await runOnce(exampleFolder(), () => { throw new Error('no credential'); });
  assert.match(lane(thrown), /engine 0 · v6 session lane not read \(no credential\)$/);
  assert.strictEqual(thrown.code, 0);
  for (const bad of [{ stdout: null, failure: 'x', status: null }, { stdout: '', failure: null, status: 403 }, { stdout: 'not json\n', failure: null, status: null }]) {
    const r = await runOnce(exampleFolder(), bad);
    assert.match(lane(r), /engine 0 · v6 session lane not read \(.+\)$/);
  }
});

test('GitHub unread: the reason is named, collapsed, and a fault in the report propagates', async () => {
  const lane = (r) => r.text.split('\n').find((l) => l.startsWith('small items merged'));
  const noCred = reportDeps(exampleFolder(), twoIssues);
  noCred.deps.createGithub = () => { throw new Error('no credential'); };
  await report.runReport([], noCred.deps);
  assert.match(noCred.out.join('').split('\n').find((l) => l.startsWith('small items merged')), /not read \(no credential\)$/);
  assert.match(lane(await runOnce(exampleFolder(), { stdout: null, failure: 'x', status: null })), /not read \(x\)$/);
  assert.match(lane(await runOnce(exampleFolder(), { stdout: '', failure: null, status: 502 })), /not read \(HTTP 502\)$/);
  const long = lane(await runOnce(exampleFolder(), () => { throw new Error('y'.repeat(300)); }));
  assert.ok(long.length < 200, String(long.length));
  const fault = reportDeps(exampleFolder(), () => { throw new TypeError('bug'); });
  await assert.rejects(report.runReport([], fault.deps), TypeError);
  const faultCreate = reportDeps(exampleFolder(), twoIssues);
  faultCreate.deps.createGithub = () => { throw new ReferenceError('bug'); };
  await assert.rejects(report.runReport([], faultCreate.deps), ReferenceError);
});

test('AC4.4: each notice line appears only under its condition', async () => {
  const count = (t, s) => t.split(s).length - 1;
  const base = await runOnce(exampleFolder());
  assert.strictEqual(count(base.text, 'too few items to read the bar'), 1);
  assert.match(base.text, /^ {2}the bar: .*0\.098 {4}too few items to read the bar$/m);
  assert.ok(!/^ {2}too few items to read the bar$/m.test(base.text));
  assert.ok(!/the bar: .*not read/.test(base.text));
  assert.strictEqual(count(base.text, 'no weights file: tokens only'), 0);
  assert.strictEqual(count(base.text, 'the baseline is thin'), 0);
  const noWeights = exampleFolder();
  fs.rmSync(path.join(noWeights, 'weights.json'));
  assert.strictEqual(count((await runOnce(noWeights)).text, 'no weights file: tokens only'), 1);
  const thin = await runOnce(exampleFolder({ 'baseline.json': baselineText(TEN_RECORDS.slice(0, 9)) }));
  assert.strictEqual(count(thin.text, 'the baseline is thin'), 1);
  const full = await runOnce(engineFolder({
    'events.jsonl': text(mergedItems(10, 0.05)), 'weights.json': readText(path.join(EXAMPLES, 'weights.json')), 'baseline.json': baselineText(),
  }));
  for (const s of ['no weights file: tokens only', 'too few items to read the bar', 'the baseline is thin']) assert.strictEqual(count(full.text, s), 0, s);
  assert.match(full.text, /met so far/);
});

test('too few items with another reason keeps not read and prints every notice once', async () => {
  const thin = await runOnce(exampleFolder({ 'baseline.json': baselineText(TEN_RECORDS.slice(0, 9)) }));
  assert.match(thin.text, /^ {2}the bar: .*not read$/m);
  assert.strictEqual(thin.text.split('too few items to read the bar').length - 1, 1);
  assert.ok(/^ {2}too few items to read the bar$/m.test(thin.text));
});

test('held and stopped spend is named in the total spend line only when there is some', async () => {
  const line = (s) => s.split('\n').find((l) => l.startsWith('  total spend'));
  const heldEvents = [...mergedItems(10, 0.1), planned(99, 0), work(99, 1.0), ev('held', { item: 99, at: at(3) })];
  near(fig(heldEvents).guards.heldStoppedSpend, 1.0);
  const stopped = fig([...mergedItems(10, 0.1), planned(99, 0), work(99, 0.5), ev('stopped', { item: 99, at: at(3) })]);
  near(stopped.guards.heldStoppedSpend, 0.5);
  assert.strictEqual(fig(mergedItems(10, 0.1)).guards.heldStoppedSpend, null);
  const dir = (list, withWeights = true) => engineFolder({
    'events.jsonl': text(list), 'baseline.json': baselineText(),
    ...(withWeights ? { 'weights.json': readText(path.join(EXAMPLES, 'weights.json')) } : {}),
  });
  const held = await runOnce(dir(heldEvents));
  assert.match(line(held.text), /held and stopped items included · held and stopped items' 1\.000 included/);
  const none = await runOnce(dir(mergedItems(10, 0.1)));
  assert.ok(!line(none.text).includes("held and stopped items'"));
  const tokens = await runOnce(dir(heldEvents, false));
  assert.match(line(tokens.text), /held and stopped items' 1,250,000 included/);
});

test('no loop item yet renders without throwing', async () => {
  const r = await runOnce(engineFolder());
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.text.split('\n')[0], 'the loop has taken no item yet');
  assert.ok(r.text.includes('baseline: no baseline.json yet; the bar is not readable'));
  assert.ok(r.text.includes('events read 0 · malformed 0 · of an unknown kind 0'));
});

test('an invalid baseline, a malformed line and an unknown kind are named', async () => {
  const dir = engineFolder({ 'events.jsonl': `not json\n${JSON.stringify({ ...ev('planned'), kind: 'dance' })}\n`, 'baseline.json': '{"v":2}' });
  const r = await runOnce(dir);
  assert.match(r.text, /baseline: baseline\.json is not valid \(.+\); the bar is not readable/);
  assert.match(r.text, /events read 2 · malformed 1 · of an unknown kind 1/);
  assert.match(r.text, /^ {2}line 1: .+$/m);
  assert.ok(r.text.includes('  line 2: kind dance is not one the report knows'));
});

test('engine report takes no argument', async () => {
  const out = [];
  const code = await engineCli.run(['report', 'x'], { stdout: (s) => out.push(s), guardOutput: null });
  assert.strictEqual(code, 2);
  assert.strictEqual(out.join(''), 'usage: engine report\n');
});

test('the example run makes one lane read, with the period start encoded', async () => {
  const r = await runOnce(exampleFolder());
  // the route window's own read (the setting line's history, one paged call per repository) is counted apart
  assert.strictEqual(r.calls.filter((c) => c.call === 'read the history of a file on main').length, 1);
  const argvs = r.calls.filter((c) => c.args && c.call !== 'read the history of a file on main').map((c) => c.args);
  assert.deepStrictEqual(argvs, [[
    '--paginate',
    `repos/thn-inc/claude-tweaks/issues?state=closed&labels=size:low&since=${encodeURIComponent('2026-12-09T09:08:01.120Z')}&per_page=100`,
    '--jq', '.[] | select(.pull_request == null) | {number, closed_at, state_reason}',
  ]]);
});

test('laneCount encodes a since with an offset', () => {
  const seen = [];
  const github = { api: (a) => { seen.push(a); return { stdout: '', failure: null, status: null }; } };
  report.laneCount({ github, repos: ['o/r'], since: '2026-12-09T09:00:00+01:00', until: '2026-12-10T00:00:00Z', engineMerged: new Set() });
  assert.ok(seen[0][1].includes('since=2026-12-09T09%3A00%3A00%2B01%3A00&'), seen[0][1]);
});

test('an invalid weights file notice is collapsed to 160 characters', async () => {
  const dir = exampleFolder({ 'weights.json': JSON.stringify({ v: 1, junk: 'x'.repeat(400) }) });
  const r = await runOnce(dir);
  const line = r.text.split('\n').find((l) => l.includes('weights.json is not valid'));
  assert.ok(line, r.text);
  assert.ok(line.length < 260, String(line.length));
});

// ---- review fixes ----
const laneLine = (t) => t.split('\n').find((l) => l.startsWith('small items merged'));
const weightsFile = () => readText(path.join(EXAMPLES, 'weights.json'));

test('text from the events file reaches the terminal with no control character', async () => {
  const list = [
    ev('planned', { repo: 'o/r\u001b[2J', item: 1, models: { implement: 'son\u001b[31mnet' } }),
    { ...ev('planned', { item: 2 }), kind: 'da\u001b]0;xnce' },
  ];
  const r = await runOnce(engineFolder({ 'events.jsonl': text(list) }));
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(r.text), JSON.stringify(r.text));
  assert.ok(r.text.includes('  line 2: kind da ]0;xnce is not one the report knows'), r.text);
  assert.ok(r.text.includes('  models: implement son [31mnet'), r.text);
});

test('a model weights.json has no entry for is printed as no weight for it', async () => {
  const haiku = ev('finished', {
    item: 1, station: 'build', step: 'implement', at: at(1),
    worker: worker({ byModel: { 'claude-haiku-4': { input: 10, output: 0, cacheWrite: 0, cacheRead: 5 } }, rewritten: 0 }),
  });
  const r = await runOnce(engineFolder({ 'events.jsonl': text([planned(1, 0), haiku]), 'weights.json': weightsFile() }));
  const lines = r.text.split('\n');
  assert.ok(lines.includes('  no weight for haiku/cacheRead'), r.text);
  assert.ok(lines.includes('  no weight for haiku/input'), r.text);
});

test('a repository that is not owner/name is not sent to GitHub', async () => {
  for (const slug of ['../x', 'o/..', 'o/.', '.o/r', 'o/r?state=open', 'o/r/x', 'o', 'o/r x']) {
    let called = false;
    const got = report.laneCount({
      githubFor: () => { called = true; return { api: () => ({ stdout: '', failure: null, status: null }) }; },
      repos: [slug], since: at(0), until: at(10), engineMerged: new Set(),
    });
    assert.strictEqual(got.v6, null, slug);
    assert.match(got.reason, /is not an owner\/name repository$/, slug);
    assert.strictEqual(called, false, slug);
  }
  const ok = report.laneCount({ github: { api: () => ({ stdout: '', failure: null, status: null }) }, repos: ['my-org/.github'], since: at(0), until: at(10), engineMerged: new Set() });
  assert.deepStrictEqual(ok, { v6: 0 });
  const r = await runOnce(engineFolder({ 'events.jsonl': text([ev('planned', { repo: '../x', item: 1 })]) }));
  assert.match(laneLine(r.text), /v6 session lane not read \(\.\.\/x is not an owner\/name repository\)$/);
  assert.deepStrictEqual(r.calls.filter((c) => c.args), []);
});

test('each repository is read on its own host: the checkout\'s, else the one it was named on, else github.com', async () => {
  const named = JSON.stringify([{ repo: 'thn-inc/claude-tweaks', number: 1, unchecked: false, taken: true, host: 'ghe.example.com' }]);
  const fromNamed = await runOnce(exampleFolder({ 'named-items.json': named }));
  assert.deepStrictEqual(fromNamed.calls.filter((c) => c.host), [{ host: 'ghe.example.com' }]);
  const plain = await runOnce(exampleFolder());
  assert.deepStrictEqual(plain.calls.filter((c) => c.host), [{ host: 'github.com' }]);
  const r = reportDeps(exampleFolder({ 'named-items.json': named }), twoIssues);
  r.deps.checkoutOrigin = () => ({ spec: { owner: 'thn-inc', repo: 'claude-tweaks', host: 'git.example.org' }, refusal: null });
  await report.runReport([], r.deps);
  assert.deepStrictEqual(r.calls.filter((c) => c.host), [{ host: 'git.example.org' }]);
  const bad = await runOnce(exampleFolder({ 'named-items.json': '{' }));
  assert.match(laneLine(bad.text), /v6 session lane not read \(named-items\.json does not parse/);
});

test('a named item the engine merged is counted neither as engine nor as v6 session lane', async () => {
  const list = [...mergedItems(1, 0.1), ...mergedItems(1, 5, { from: 50, mode: 'named' })];
  const closes = { stdout: `${issueLine(50, at(1))}\n${issueLine(77, at(1))}\n`, failure: null, status: null };
  const r = await runOnce(engineFolder({ 'events.jsonl': text(list) }), closes);
  assert.match(laneLine(r.text), /engine 1 · v6 session lane 1$/);
  assert.match(r.text, /^named by the maintainer, not counted above +1 items,/m);
});

// ---- Task 5: the report reads the verdicts ----
const DAYMS = 24 * 60 * MIN;
const verdictEntry = (item, wouldSendToHuman, repo = 'o/r') => ({ repo, item, pr: item + 1, wouldSendToHuman, reason: 'r', at: iso(T0 + 5 * MIN) });
const verdictFile = (entries) => JSON.stringify({ v: 1, entries });
const reviewRead = (item, readings) => ev('finished', { item, station: 'review', step: 'read', readings, worker: worker({ rewritten: 0 }), at: iso(T0 + MIN) });
const rowOf = (out, label) => out.split('\n').find((l) => l.startsWith(label));
const OLD = '  old merge check on the merged diffs';
const NOT_RAISED = '    of those, not raised by Review';
const readingsOf = (sensitive) => ({ instruction: { yes: false, why: 'w' }, sensitive: { yes: sensitive, why: 'w' }, asked: 'q' });
const verdictRun = async (entries, evs = [planned(7001, 0)], extra = {}) => runOnce(engineFolder({
  'events.jsonl': text(evs), 'merge-check-verdicts.json': verdictFile(entries), ...extra,
}));

test('AC1.1: the report reads the verdict file and prints the human-send count and the count Review had not raised', async () => {
  const entries = [verdictEntry(7003, true), verdictEntry(7011, true), verdictEntry(7005, true), verdictEntry(7006, false), verdictEntry(7007, false)];
  const evs = [planned(7001, 0), reviewRead(7005, readingsOf(true)), reviewRead(7003, readingsOf(false)), reviewRead(7011, readingsOf(false))];
  const r = await verdictRun(entries, evs);
  assert.strictEqual(rowOf(r.text, OLD), `${OLD.padEnd(46)}3 of 5 would have gone to you`);
  assert.strictEqual(rowOf(r.text, NOT_RAISED), `${NOT_RAISED.padEnd(46)}2: #7003, #7011`);
});

test('report: no verdict file keeps the not-run-yet row byte-for-byte', async () => {
  const r = await runOnce(exampleFolder());
  assert.strictEqual(rowOf(r.text, OLD), `${OLD.padEnd(46)}not run yet: it is run once, when the period ends`);
  assert.strictEqual(r.text, readText(EXPECTED));
});

test('report: a not-judged verdict is counted apart', async () => {
  const r = await verdictRun([verdictEntry(7003, true), verdictEntry(7004, null)]);
  assert.strictEqual(rowOf(r.text, OLD), `${OLD.padEnd(46)}1 of 1 would have gone to you · 1 not judged`);
});

test('report: none raised -> none; a Review reading that is yes leaves nothing', async () => {
  const r = await verdictRun([verdictEntry(7003, true)], [planned(7001, 0), reviewRead(7003, readingsOf(true))]);
  assert.strictEqual(rowOf(r.text, NOT_RAISED), `${NOT_RAISED.padEnd(46)}none`);
});

test('report: items from two repositories print with the repository', async () => {
  const r = await verdictRun([verdictEntry(7003, true), verdictEntry(7004, true, 'o/other')]);
  assert.strictEqual(rowOf(r.text, NOT_RAISED), `${NOT_RAISED.padEnd(46)}2: o/other#7004, o/r#7003`);
});

test('report: an invalid verdict file is named, not hidden', async () => {
  const r = await runOnce(engineFolder({ 'events.jsonl': text([planned(7001, 0)]), 'merge-check-verdicts.json': '{}' }));
  assert.match(rowOf(r.text, OLD), /merge-check-verdicts\.json is not valid/);
});

test('report: a comparison with items the engine would not take prints the driver-stays row', async () => {
  const comparison = JSON.stringify({ v: 1, at: iso(T0), repositories: [{ repo: 'o/r', driverAdmits: [7020, 7021, 7022], engineWouldNotTake: [7020, 7021] }] });
  const r = await runOnce(engineFolder({ 'events.jsonl': text([planned(7001, 0)]), 'admission-comparison.json': comparison }));
  const label = '  the driver stays: the engine would not take';
  assert.strictEqual(rowOf(r.text, label), `${label.padEnd(46)}#7020, #7021`);
  const none = await runOnce(engineFolder({ 'events.jsonl': text([planned(7001, 0)]) }));
  assert.ok(!none.text.includes('the driver stays'));
});

test('report: after an another answer the header counts the new period', async () => {
  const evs = [planned(7001, 0), planned(7002, 3 * 24 * 60), planned(7003, 4 * 24 * 60)];
  const answer = { answer: 'another', at: iso(T0 + 2 * DAYMS), carriedOut: true };
  const period = JSON.stringify({ v: 1, answers: [answer], phase: 0 });
  const r = await runOnce(engineFolder({ 'events.jsonl': text(evs), 'period.json': period }));
  assert.match(r.text, /^items the loop took since its first on 2026-12-04 · 2 of 20/m);
});

test('itemFacts: a since that is not a date is refused, never read as an empty period', () => {
  const list = [planned(1, 0), planned(2, 1)];
  for (const since of ['not a date', '', 'yesterday']) assert.throws(() => report.itemFacts(read(list).events, { since }), /since .* is not a date/, since);
  assert.deepStrictEqual(report.itemFacts(read(list).events, { since: null }).loop.map((f) => f.number), [1, 2]);
});

test('report: an invalid comparison file or period file is named, not hidden', async () => {
  const evs = text([planned(7001, 0)]);
  const bad = await runOnce(engineFolder({ 'events.jsonl': evs, 'admission-comparison.json': '{"v":1}' }));
  const label = '  the two admissions compared';
  assert.match(rowOf(bad.text, label), /^ {2}the two admissions compared +admission-comparison\.json is not valid \(/);
  assert.ok(!bad.text.includes('the driver stays'));
  const badPeriod = await runOnce(engineFolder({ 'events.jsonl': evs, 'period.json': '{"v":1,"answers":[],"phase":9}' }));
  assert.match(badPeriod.text, /^ {2}period\.json is not valid \(phase must be 0, 1 or 2\): no another answer is read, so the items count from the loop's first$/m);
  // missing or valid files print neither row
  const fine = await runOnce(engineFolder({ 'events.jsonl': evs, 'period.json': JSON.stringify({ v: 1, answers: [], phase: 0 }) }));
  assert.ok(!/is not valid/.test(fine.text), fine.text);
});

test('report: the driver-stays row prints #n when the items it lists are from one repository, whatever else the file holds', async () => {
  const comparison = JSON.stringify({ v: 1, at: iso(T0), repositories: [
    { repo: 'o/r', driverAdmits: [7020], engineWouldNotTake: [7020] }, { repo: 'o/other', driverAdmits: [5], engineWouldNotTake: [] },
  ] });
  const r = await runOnce(engineFolder({ 'events.jsonl': text([planned(7001, 0)]), 'admission-comparison.json': comparison }));
  const label = '  the driver stays: the engine would not take';
  assert.strictEqual(rowOf(r.text, label), `${label.padEnd(46)}#7020`);
});

test('report: a verdict item with no events reads as not raised', async () => {
  const r = await verdictRun([verdictEntry(7050, true)], [planned(7001, 0)]);
  assert.strictEqual(rowOf(r.text, NOT_RAISED), `${NOT_RAISED.padEnd(46)}1: #7050`);
});

test('report still writes nothing and makes GET calls only, with the new files present', async () => {
  const comparison = JSON.stringify({ v: 1, at: iso(T0), repositories: [{ repo: 'o/r', driverAdmits: [1], engineWouldNotTake: [1] }] });
  const dir = exampleFolder({
    'merge-check-verdicts.json': verdictFile([verdictEntry(7003, true)]), 'admission-comparison.json': comparison,
    'period.json': JSON.stringify({ v: 1, answers: [], phase: 0 }),
  });
  const before = listing(dir);
  const r = await runOnce(dir);
  assert.deepStrictEqual(listing(dir), before);
  for (const c of r.calls.filter((x) => x.args)) {
    const method = c.args.indexOf('--method');
    assert.ok(method === -1 || c.args[method + 1] === 'GET');
  }
});

// ---- the credential-wait measure (#6457) ----
const CRED_ROW = (r, g, k) => `credential waits with the hub reachable: ${r} (with the hub unreachable: ${g}; items the loop took under the hub's identity: ${k})`;
const NOT_MEASURED = "credential waits: not measured, the loop took no item under the hub's identity";
const credWait = (minutes, agent, fields = {}) => ev('waiting', { item: 1, reason: 'setup', cause: 'credential', ...(agent ? { agent } : {}), at: at(minutes), ...fields });
const identityAt = (minutes) => ({ 'github-identity.json': JSON.stringify({ v: 1, source: 'hub', chosenAt: at(minutes) }) });

test('AC13.1: engine report counts credential waits by the agent\'s word and the loop\'s items after chosenAt, within the period', async () => {
  const DAY = 24 * 60;
  // Hand count, chosenAt at minute 10: items taken at 0 (before chosenAt), 20 and 30 are in the period, so K is 2.
  // Credential waits: 5 ok (before chosenAt), 15 ok and 16 silent (reachable: 2), 25 and 26 hub-unreachable
  // (unreachable: 2), 29 days ok (after the period's end). The setup wait at 27 names no cause.
  const events = [
    planned(1, 0), planned(2, 20), planned(3, 30),
    credWait(5, 'ok'), credWait(15, 'ok'), credWait(16, 'silent'), credWait(25, 'hub-unreachable'), credWait(26, 'hub-unreachable'),
    ev('waiting', { item: 1, reason: 'setup', at: at(27) }),
    credWait(29 * DAY, 'ok'),
  ];
  const r = await runOnce(engineFolder({ 'events.jsonl': text(events), ...identityAt(10) }));
  assert.strictEqual(r.code, 0);
  const lines = r.text.split('\n');
  assert.strictEqual(lines[lines.findIndex((l) => l.startsWith('named by the maintainer, not counted above')) + 1], CRED_ROW(2, 2, 2));
});

test('credential measure: a wait after chosenAt but before the period\'s first loop item is not counted (the later of the two)', async () => {
  // chosenAt at minute 0, the period starts at the first loop item (10): the wait at 5 is outside, the wait at 15 inside
  const events = [planned(1, 10), planned(2, 20), credWait(5, 'ok'), credWait(15, 'ok')];
  const r = await runOnce(engineFolder({ 'events.jsonl': text(events), ...identityAt(0) }));
  assert.strictEqual(r.code, 0);
  const lines = r.text.split('\n');
  assert.strictEqual(lines[lines.findIndex((l) => l.startsWith('named by the maintainer, not counted above')) + 1], CRED_ROW(1, 0, 2));
});

test('AC13.1 (K is 0): with no item taken under the hub\'s identity the line is not measured', async () => {
  const events = [planned(1, 0), credWait(15, 'ok')];
  const r = await runOnce(engineFolder({ 'events.jsonl': text(events), ...identityAt(10) }));
  assert.ok(r.text.includes(NOT_MEASURED), r.text);
  assert.ok(!r.text.includes('credential waits with the hub reachable'));
});

test('credential measure: the keychain identity (no chosenAt) measures nothing', async () => {
  const events = [planned(1, 0), planned(2, 20), credWait(15, 'ok')];
  const r = await runOnce(engineFolder({ 'events.jsonl': text(events) }));
  assert.ok(r.text.includes(NOT_MEASURED), r.text);
});

// ---- #6815: the deputy in the report ----
const deputyDay = require(path.join(LIB, 'engine', 'deputy-day'));
// A worker block of `points` weekly points, as cache reads (sonnet cache reads weigh 0.004 per million; `work`'s are output tokens).
const cacheWorker = (points) => worker({ tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: Math.round((points / 0.004) * M) }, rewritten: 0 });
const DEPUTY_HELD = (item, minutes, fields = {}) => ev('held', {
  item, at: at(minutes), station: 'build', step: 'implement', reason: 'ceiling',
  deputy: { rule: 1, outcome: 'passed', cause: 'no-quote', reading: null, points: 0.05, failing: [] }, ...fields,
});
const DEPUTY_DECIDED = (item, minutes, fields = {}) => ev('decided', {
  item, at: at(minutes), station: 'build', step: 'implement', decision: 'change', by: 'deputy', hold: 'ceiling', failing: [], ...fields,
});

test('a held event with a deputy object and a worker block, and an interrupted event at deputy · call, change neither itemFacts nor timeSplit', () => {
  const plain = [planned(1, 0), ev('started', { item: 1, station: 'build', step: 'implement', try: 1, due: at(30), at: at(1) }), work(1, 0.1, 5), ev('held', { item: 1, at: at(10), station: 'build', step: 'implement', reason: 'ceiling' }), ev('decided', { item: 1, at: at(20), station: 'build', step: 'implement', decision: 'change', by: 'maintainer' })];
  const withDeputy = [
    plain[0], plain[1], plain[2],
    ev('interrupted', { item: 1, at: at(8), station: 'deputy', step: 'call', worker: cacheWorker(0.2) }),
    DEPUTY_HELD(1, 10, { worker: cacheWorker(0.1) }), plain[4],
  ];
  assert.deepStrictEqual(read(withDeputy).malformed, []);
  const [a, b] = [plain, withDeputy].map((list) => facts(list));
  const shape = (f) => [...f.items.values()].map(({ events: _events, ...rest }) => rest);
  assert.deepStrictEqual(shape(b), shape(a));
  assert.deepStrictEqual([b.period, b.now], [a.period, a.now]);
  const split = (f) => report.timeSplit(f.events, Date.parse(f.period.start), Date.parse(at(40)));
  assert.deepStrictEqual(split(b), split(a));
});

test('the same events stay out of dearestStep and every byKind row and stay in totalSpend and dearestItem', () => {
  const calls = [DEPUTY_HELD(1, 3, { worker: cacheWorker(0.5) }), DEPUTY_DECIDED(1, 4, { worker: cacheWorker(0.25) }), ev('interrupted', { item: 1, at: at(5), station: 'deputy', step: 'call', worker: cacheWorker(0.125) })];
  const list = [planned(1, 0), work(1, 0.3, 1), ...calls, land(1, 6)];
  assert.deepStrictEqual(read(list).malformed, []);
  const withCalls = fig(list);
  const without = fig([planned(1, 0), work(1, 0.3, 1), land(1, 6)]);
  const spent = 0.5 + 0.25 + 0.125;
  near(withCalls.guards.dearestStep, 0.3);
  assert.deepStrictEqual(withCalls.guards.byKind, without.guards.byKind);
  near(withCalls.guards.totalSpend, 0.3 + spent);
  near(withCalls.guards.dearestItem.points, 0.3 + spent);
  // a worker event of a step that is not a call is still counted by its step: the calls are the only thing left out
  const both = fig([planned(1, 0), work(1, 0.3, 1), work(1, 0.2, 2), DEPUTY_DECIDED(1, 3, { worker: cacheWorker(9) }), land(1, 6)]);
  near(both.guards.dearestStep, 0.5);
});

const limitRow = (name, value) => `${`    limit in ${name}`.padEnd(46)}${value}`; // the row's label column is 46 wide
const deputyBlock = (t) => { const lines = t.split('\n'); const i = lines.indexOf('deputy · last 7 days'); return i < 0 ? null : lines.slice(i, lines.indexOf('', i)); };
const DAY_AT = (day, hh = '10') => `2026-12-${day}T${hh}:00:00.000Z`;
const deputyRun = (list, files = {}) => runOnce(engineFolder({
  'events.jsonl': text(list), 'weights.json': readText(path.join(EXAMPLES, 'weights.json')), 'baseline.json': baselineText(), ...files,
}));

test('the Deputy section prints after the answered-for-you block, before the lane line, with both warnings when they hold', async () => {
  const answers = [11, 12, 13].map((item) => DEPUTY_DECIDED(item, 0, { at: DAY_AT(30), failing: ['not ok 1 - same test'] }));
  const r = await deputyRun([planned(1, 0), work(1, 0.1, 1), land(1, 2), ...answers, DEPUTY_HELD(14, 0, { at: DAY_AT(30, '11'), reason: 'no-ci-run' })]);
  const block = deputyBlock(r.text);
  assert.deepStrictEqual(block, [
    'deputy · last 7 days',
    '  answered and passed, by kind of hold',
    '    ceiling: answered 3 items · passed 0 items',
    '    no-ci-run: answered 0 items · passed 1 item',
    '  by first failing line',
    '    not ok 1 - same test: 3 items',
    '  points today',
    '    own calls 0.000 · trips 0.000 · total 0.000',
    limitRow('r', '0.10 (default)'),
    '  ! the same kind of hold in 3 or more items: look for one cause before more are answered',
    '  ! the same failing test in 3 or more items: likely a defect in the setup, not in the items',
  ]);
  const lines = r.text.split('\n');
  const at = (prefix) => lines.findIndex((l) => l.startsWith(prefix));
  assert.ok(at('answered for you') < at('deputy · last 7 days') && at('deputy · last 7 days') < at('small items merged in the period'));
  assert.strictEqual(lines[at('small items merged in the period') - 1], '');
});

test('the Deputy section says none, and prints no warning, when the deputy did nothing in the last 7 days', async () => {
  const r = await deputyRun([planned(1, 0), work(1, 0.1, 1), land(1, 2), DEPUTY_DECIDED(11, 0, { at: DAY_AT(22) })]);
  assert.deepStrictEqual(deputyBlock(r.text), [
    'deputy · last 7 days', '  answered and passed, by kind of hold', '    none', '  by first failing line', '    none', '  points today',
    '    own calls 0.000 · trips 0.000 · total 0.000',
  ]);
});

test('points today are this machine\'s own: calls and trips across every repository, and one limit row per repository', async () => {
  const today = '2026-12-31T00:00:00.000Z';
  const list = [
    planned(1, 0), work(1, 0.1, 1), land(1, 2),
    DEPUTY_DECIDED(11, 0, { at: today, worker: cacheWorker(0.5) }),
    ev('finished', { item: 11, at: today, station: 'build', step: 'implement', try: 1, outcome: 'passed', worker: cacheWorker(0.25) }),
    ev('held', { item: 7, repo: 'o/other', at: today, station: 'build', step: 'implement', reason: 'ceiling', deputy: { rule: 1, outcome: 'passed', cause: 'no-quote', reading: null, points: 0.125, failing: [] }, worker: cacheWorker(0.125) }),
    ev('decided', { item: null, at: DAY_AT(30), decision: 'set', by: 'maintainer', setting: 'deputy-points', value: '0.25', settingsIssue: 1, settingsComment: 2 }),
    ev('decided', { item: null, repo: 'o/other', at: DAY_AT(29), decision: 'set', by: 'maintainer', setting: 'deputy-points', value: '0.5', settingsIssue: 1, settingsComment: 2 }),
    ev('decided', { item: null, repo: 'o/other', at: DAY_AT(30), decision: 'set', by: 'maintainer', setting: 'deputy-points', value: '0.75', settingsIssue: 1, settingsComment: 2 }),
    ev('line', { item: null, repo: 'o/third', at: DAY_AT(30), orderBy: 'grant', line: [], waiting: [], setAside: [], larger: 0 }),
  ];
  const block = deputyBlock((await deputyRun(list)).text);
  assert.ok(block.includes('    own calls 0.625 · trips 0.250 · total 0.875'), block.join('\n'));
  const limits = block.filter((l) => l.startsWith('    limit in '));
  assert.deepStrictEqual(limits.map((l) => l.trim().replace(/\s+/g, ' ')), ['limit in other 0.75', 'limit in r 0.25', 'limit in third 0.10 (default)']);
});

test('with no weights file the Deputy section counts tokens and says so', async () => {
  const today = '2026-12-31T00:00:00.000Z';
  const list = [planned(1, 0), work(1, 0.1, 1), land(1, 2), DEPUTY_HELD(11, 0, { at: today, worker: worker({ tokens: { input: 1000, output: 200, cacheWrite: 0, cacheRead: 30 } }) })];
  const r = await runOnce(engineFolder({ 'events.jsonl': text(list), 'baseline.json': baselineText() }));
  const block = deputyBlock(r.text);
  assert.deepStrictEqual(block.slice(-4), ['  tokens today', '    own calls 1,230 · trips 0 · total 1,230', limitRow('r', '0.10 (default)'), '  tokens only: no weights file']);
});

test('a deputy-points setting dated after the report\'s now is not the limit in force', async () => {
  const set = (value, at) => ev('decided', { item: null, at, decision: 'set', by: 'maintainer', setting: 'deputy-points', value, settingsIssue: 1, settingsComment: 2 });
  const base = [planned(1, 0), work(1, 0.1, 1), land(1, 2), DEPUTY_DECIDED(11, 0, { at: DAY_AT(30) })];
  const limitOf = async (list) => deputyBlock((await deputyRun(list)).text).find((l) => l.startsWith('    limit in '));
  assert.strictEqual(await limitOf([...base, set('0.25', DAY_AT(29)), set('0.9', '2027-01-05T10:00:00.000Z')]), limitRow('r', '0.25'));
  assert.strictEqual(await limitOf([...base, set('0.9', '2027-01-05T10:00:00.000Z')]), limitRow('r', '0.10 (default)'));
});

// ---- the branch figures (#6957) ----
const branchOf = (kind, state, minutes, extra = {}) => ({
  v: 2, key: `bk${++n}`, at: iso(T0 + minutes * MIN), repo: 'o/r', item: 1, order: null, account: 'a1', kind, branchState: state,
  ...(kind === 'started' ? { station: 'build', step: 'implement', try: 1, due: iso(T0 + 60 * MIN) } : { station: 'test', step: 'run', try: 1, outcome: 'passed' }), ...extra,
});
const branchLines = (list) => {
  const r = read([planned(1, 0), ...list]);
  const out = report.render({ figures: report.figures({ facts: report.itemFacts(r.events), weighed: report.weigh(r.events, null), weights: null, baseline: null, process: proc }), readResult: r, lanes: { v6: 0 } });
  return { r, out };
};

test('AC16.1: the report prints visits that started behind main', () => {
  const { r, out } = branchLines([branchOf('started', 'behind', 1), branchOf('started', 'current', 2), branchOf('finished', 'unread', 3, { cause: 'error' })]);
  assert.deepStrictEqual(r.malformed, []);
  assert.match(out, /^ {2}visits that started behind main: 1 of 3$/m);
});

test('AC16.2: when the setting acted, the act line', () => {
  const { out } = branchLines([branchOf('started', 'brought-up-to-date', 1), branchOf('started', 'conflict', 2, { conflictFiles: 2 }), branchOf('started', 'update-failed', 3, { cause: 'moved' })]);
  assert.match(out, /^ {2}brought up to date before 1 visit · left as it was, a conflict: 1 · not updated: 1$/m);
  assert.match(out, /visits that started behind main: 3 of 3/);
});

test('AC16.2: the act line says 1 visit and 2 visits', () => {
  const one = branchLines([branchOf('started', 'brought-up-to-date', 1)]).out;
  assert.match(one, /^ {2}brought up to date before 1 visit · left as it was, a conflict: 0 · not updated: 0$/m);
  const two = branchLines([branchOf('started', 'brought-up-to-date', 1), branchOf('finished', 'brought-up-to-date', 2)]).out;
  assert.match(two, /^ {2}brought up to date before 2 visits · left as it was, a conflict: 0 · not updated: 0$/m);
});

test('AC16.1: a visit before the period began is not counted', () => {
  const { out } = branchLines([branchOf('started', 'behind', -24 * 60), branchOf('started', 'current', 1)]);
  assert.match(out, /^ {2}visits that started behind main: 0 of 1$/m);
});

test('AC16.4: a visit an older engine wrote is in neither number', () => {
  const old = { ...branchOf('started', 'current', 1) };
  delete old.branchState;
  const { out } = branchLines([old]);
  assert.match(out, /^ {2}visits that started behind main: 0 of 0$/m);
  assert.doesNotMatch(out, /brought up to date before/);
});

// ---- #7018: the door block counts the given-back items ----
const givenBackAt = (where, need, points, minutes, item = 7) => ({ repo: 'o/r', item, kind: 'given-back', where, need, points, minutes });
const DOOR_NEEDS = ['network', 'tool', 'sandbox', 'large', 'remove or rename', 'protected', 'github'];
const doorEvents = () => [
  givenBackAt('plan', 'network', 0.1, 1), givenBackAt('plan', 'network', 0.1, 2),
  givenBackAt('build', 'tool', 0.08, 3), givenBackAt('build', 'sandbox', 0.08, 4), givenBackAt('build', 'large', 0.08, 5),
];

test('AC6.1: the door block prints the given-back counts by need and by where', async () => {
  const r = await runOnce(writtenFolder([planAt(1, 0), ...doorEvents()]));
  assert.ok(r.text.includes([
    'the door · same period',
    '  given back, by need                   network 2 · tool 1 · sandbox 1 · large 1 · remove or rename 0 · protected 0 · github 0',
    '    at Plan 2 · at Build 3              spent 0.44 on them',
  ].join('\n')), r.text);
});

test('AC6.2: remove and rename are counted together', () => {
  const c = report.givenBackCounts([
    { kind: 'given-back', where: 'plan', need: 'remove', points: 0 }, { kind: 'given-back', where: 'build', need: 'rename', points: 0 },
  ]);
  assert.strictEqual(c.byNeed['remove or rename'], 2);
  assert.deepStrictEqual(Object.keys(c.byNeed), DOOR_NEEDS);
});

test('AC7.1: plan + build equals the number of given-back events, and so does the sum of byNeed', () => {
  const sumOf = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const exampleEvents = readText(path.join(EXAMPLES, 'events.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  for (const list of [doorEvents(), exampleEvents, []]) {
    const c = report.givenBackCounts(list);
    const n = list.filter((e) => e.kind === 'given-back').length;
    assert.strictEqual(c.plan + c.build, n);
    assert.strictEqual(sumOf(c.byNeed), n);
  }
  assert.deepStrictEqual(report.givenBackCounts([]), { byNeed: Object.fromEntries(DOOR_NEEDS.map((k) => [k, 0])), plan: 0, build: 0, points: 0 });
});

test('givenBackCounts: a need named like an Object.prototype key counts in no column', () => {
  for (const need of ['constructor', 'toString', 'hasOwnProperty']) {
    const c = report.givenBackCounts([{ kind: 'given-back', where: 'build', need, points: 0.25 }]);
    assert.deepStrictEqual(c, { byNeed: Object.fromEntries(DOOR_NEEDS.map((k) => [k, 0])), plan: 0, build: 1, points: 0.25 });
  }
});

test('the door columns come from GIVEN_BACK_NEEDS in the fixed print order; every need has a column', () => {
  assert.deepStrictEqual([...report.DOOR_NEEDS], DOOR_NEEDS);
  for (const need of shapes.GIVEN_BACK_NEEDS) assert.ok(report.DOOR_NEEDS.includes(report.doorColumn(need)), `need ${need} has no door column`);
  // a need added to the list gets a column of its own, printed last, so it is never dropped from the counts
  assert.deepStrictEqual([...report.doorColumns([...shapes.GIVEN_BACK_NEEDS, 'wifi'])], [...DOOR_NEEDS, 'wifi']);
});

test('givenBackCounts counts only given-back events', () => {
  const c = report.givenBackCounts([{ kind: 'held', where: 'plan', need: 'network', points: 5 }, { kind: 'given-back', where: 'plan', need: 'network', points: 0.5 }]);
  assert.strictEqual(c.byNeed.network, 1);
  assert.strictEqual(c.points, 0.5);
});

test('a given-back event dated after the period is not in the door block', async () => {
  const r = await runOnce(writtenFolder([planAt(1, 0), givenBackAt('plan', 'network', 0.1, 1), givenBackAt('plan', 'tool', 0.1, 60 * 24 * 40)]));
  assert.ok(r.text.includes('network 1 · tool 0 ·'), r.text);
  assert.ok(r.text.includes('at Plan 1 · at Build 0              spent 0.10 on them'), r.text);
});

// ---- #7029 Task 2: the medium baseline and the stamps as report inputs ----
const baseMod = require(path.join(LIB, 'engine', 'baseline'));
const mediumFull = (size = 'size:medium', weightsDate = EXAMPLE_WEIGHTS.measured) => {
  const points = tenAt(2.0);
  return baseMod.committedBaseline({
    ...baselineOf(points, weightsDate).ok, rule: baseMod.ruleFor(size),
  });
};
const engineOf = (files) => (p) => files[path.basename(p)] ?? null;
const mediumInputs = (obj) => report.readInputs('/none', { readText: engineOf({ 'baseline-medium.json': JSON.stringify(obj) }), engineDir: '/eng' });
const decodeWith = (inputs) => report.decode({
  facts: report.itemFacts([]), weighed: report.weigh([], EXAMPLE_WEIGHTS), weights: { ok: EXAMPLE_WEIGHTS }, baseline: { missing: true }, baselineMedium: inputs.baselineMedium,
});

test('readInputs reads a valid baseline-medium.json', () => {
  const inputs = mediumInputs(mediumFull());
  assert.ok(inputs.baselineMedium.ok);
  assert.deepStrictEqual(decodeWith(inputs).mediumBase, { median: 2, count: 10, date: '2026-11-30' });
});

test('a baseline-medium.json with other weights is refused', () => {
  const m = decodeWith(mediumInputs(mediumFull('size:medium', '2026-11-01'))).mediumBase;
  assert.match(m.refused, /weights of 2026-11-01 against 2026-11-28/);
});

test('a thin baseline-medium.json is no baseline', () => {
  const thin = baseMod.committedBaseline({ ...baselineOf(tenAt(2.0).slice(0, 9)).ok, rule: baseMod.ruleFor('size:medium') });
  const inputs = mediumInputs(thin);
  assert.ok(inputs.baselineMedium.ok, JSON.stringify(inputs.baselineMedium));
  assert.deepStrictEqual(decodeWith(inputs).mediumBase, { thin: 9 });
});

test('a low-size committed baseline is refused as medium', () => {
  const inputs = mediumInputs(mediumFull('size:low'));
  assert.ok(inputs.baselineMedium.invalid);
  assert.ok(decodeWith(inputs).mediumBase.refused);
});

test('a low-size committed baseline is refused on its size, which the message names', () => {
  const inputs = mediumInputs(mediumFull('size:low'));
  assert.match(inputs.baselineMedium.invalid, /^size must be size:medium, not size:low$/);
  assert.match(decodeWith(inputs).mediumBase.refused, /baseline-medium\.json is not valid \(size must be size:medium, not size:low\)/);
});

test('a baseline-medium.json read against a weights.json that is not valid says so, not that there is none', () => {
  const inputs = mediumInputs(mediumFull());
  const decodeW = (weights) => report.decode({ facts: report.itemFacts([]), weighed: report.weigh([], null), weights, baseline: { missing: true }, baselineMedium: inputs.baselineMedium }).mediumBase;
  assert.deepStrictEqual(decodeW({ invalid: 'weights must be an object' }), { refused: 'weights.json is not valid' });
  assert.deepStrictEqual(decodeW({ missing: true }), { refused: 'no weights file' });
  assert.deepStrictEqual(decodeW(undefined), { refused: 'no weights file' });
});

test('no baseline-medium.json is null', () => {
  const inputs = report.readInputs('/none', { readText: () => null, engineDir: '/eng' });
  assert.deepStrictEqual(inputs.baselineMedium, { missing: true });
  assert.strictEqual(decodeWith(inputs).mediumBase, null);
});

test('readInputs reads scored.json v 2, and names an unreadable one', () => {
  const ok = report.readInputs('/none', { readText: engineOf({ 'scored.json': JSON.stringify({ v: 2, routes: {} }) }), engineDir: '/eng' });
  assert.deepStrictEqual(ok.stamps, { ok: true, v: 2, routes: {}, history: {} });
  const bad = report.readInputs('/none', { readText: engineOf({ 'scored.json': 'nope' }), engineDir: '/eng' });
  assert.strictEqual(bad.stamps.ok, false);
  assert.strictEqual(typeof bad.stamps.error, 'string');
});

// ---- #7029: the route window's blocks, the door and the failing base ----
const walk5 = require('./fixtures/route-walk5');
const WALK5_EXPECTED = path.join(__dirname, 'fixtures', 'route-walk5-expected.txt');
const walkRun = async (opts = {}) => {
  const walk = walk5.build(opts);
  dirs.push(walk.root);
  const out = [];
  const code = await report.runReport([], { env: { CLAUDE_TWEAKS_ENGINE_DIR: walk.dir }, engineDir: walk.engineDir, stdout: (s) => out.push(s), now: walk.now, createGithub: walk.createGithub });
  return { code, text: out.join(''), walk };
};
// from the heading of the first block to the end of the last one
const routeBlock = (text) => text.slice(text.indexOf('by route ·'), text.indexOf('\n\nevents read')) + '\n';
const rowOf2 = (text, prefix) => text.split('\n').find((l) => l.startsWith(prefix));
// a row and the lines that continue it, from column 40
const rowFull = (text, prefix) => {
  const all = text.split('\n');
  const at = all.findIndex((l) => l.startsWith(prefix));
  let end = at + 1;
  while (end < all.length && all[end].startsWith(' '.repeat(40))) end += 1;
  return all.slice(at, end).map((l, i) => (i === 0 ? l : l.trim())).join(' ');
};
const walkIso = (t) => new Date(t).toISOString();

test('the walk-5 folder prints walk 5\'s blocks', async () => {
  const r = await walkRun();
  assert.strictEqual(r.code, 0);
  assert.ok(r.text.includes('events read 508 · malformed 0 · of an unknown kind 0'), 'the fixture\'s events are all read');
  assert.strictEqual(routeBlock(r.text), readText(WALK5_EXPECTED));
  // placed after "credential waits", before the footer
  const lines = r.text.split('\n');
  assert.ok(lines.findIndex((l) => l.startsWith('credential waits')) < lines.findIndex((l) => l.startsWith('by route ·')));
  assert.ok(lines.findIndex((l) => l.startsWith('the "engine sandbox" check')) < lines.findIndex((l) => l.startsWith('events read')));
});

test('the walk-5 run reads GitHub with one paged call per repository per kind, and writes nothing', async () => {
  const r = await walkRun();
  const per = (call) => r.walk.calls.filter((c) => c.call === call);
  assert.strictEqual(per('search closed issues and their closing pull requests').length, 2);
  assert.strictEqual(per('read the claims branch').length, 2, 'once for the lane and the door together');
  assert.strictEqual(per('list open issues').length, 2);
  assert.strictEqual(per('search issues').length, 1); // only o/a has a failing-base episode
  assert.strictEqual(per('list the runs of a workflow').length, 2);
  for (const c of r.walk.calls) {
    assert.ok(!c.args.includes('--method') || c.args[c.args.indexOf('--method') + 1] === 'GET', c.call);
    assert.ok(!c.args.some((a) => /\bmutation\b/.test(a)), c.call);
  }
});

test('the setting line merged in one repository only: the one line, and none of the blocks', async () => {
  const r = await walkRun({ oneRepo: true });
  assert.ok(r.text.split('\n').includes('the wider route is on in o/a since 2027-01-09; the window opens when it is merged in the second repository'));
  for (const gone of ['by route ·', 'scoring, all of it', 'all in, for the medium items', 'yours to do, open now', 'the "engine sandbox" check']) assert.ok(!r.text.includes(gone), gone);
  assert.strictEqual(r.text.split('\n').filter((l) => l === 'the door · same period').length, 1, 'only today\'s door block');
});

test('the example folder: today\'s lines unchanged and the off line', async () => {
  const r = await runOnce(exampleFolder());
  const expected = readText(EXPECTED).split('\n');
  const upTo = expected.findIndex((l) => l.startsWith('credential waits'));
  const lines = r.text.split('\n');
  assert.deepStrictEqual(lines.slice(0, upTo + 1), expected.slice(0, upTo + 1));
  assert.strictEqual(lines[upTo + 1], 'the wider route is not on in any repository');
  assert.strictEqual(lines[upTo + 2], '');
});

test('a setting merge that cannot be read prints the one line with its reason', async () => {
  const run = reportDeps(exampleFolder(), () => ({ stdout: '', failure: null, status: null }));
  const create = run.deps.createGithub;
  run.deps.createGithub = (o) => ({ ...create(o), api: (args, call) => (call === 'read the history of a file on main' ? { stdout: null, failure: 'x', status: 502, error: 'HTTP 502' } : { stdout: '', failure: null, status: null }) });
  await report.runReport([], run.deps);
  assert.ok(run.out.join('').split('\n').includes("the setting's merge could not be read: HTTP 502"));
});

test('no medium baseline: the baseline row says so and the bar and all-in rows print no verdict', async () => {
  const r = await walkRun({ noMediumBaseline: true });
  assert.ok(rowOf2(r.text, '  baseline: the session lane, median').endsWith('no baseline for a medium item yet; the bar is not readable'));
  const bar = rowOf2(r.text, '  the bar: at most one fifth  ');
  assert.strictEqual(bar, '  the bar: at most one fifth'.padEnd(40) + '0.384 met'.padEnd(12) + '—');
  assert.ok(!/ met$/.test(rowOf2(r.text, '  ÷ the ')), 'no all-in verdict');
  assert.ok(!/ met\b/.test(rowOf2(r.text, "  both lanes' spend").slice(40)));
});

test('the setting merged in one of two served repositories, events in that one only: the one line, not a window on one merge', async () => {
  const walk = walk5.build({ oneRepo: true });
  dirs.push(walk.root);
  const events = path.join(walk.dir, 'events.jsonl');
  fs.writeFileSync(events, fs.readFileSync(events, 'utf8').split('\n').filter((l) => l.trim() !== '' && JSON.parse(l).repo !== 'o/b').map((l) => l + '\n').join(''));
  fs.writeFileSync(path.join(walk.dir, 'repositories.json'), JSON.stringify(['o/a', 'o/b']));
  const out = [];
  await report.runReport([], { env: { CLAUDE_TWEAKS_ENGINE_DIR: walk.dir }, engineDir: walk.engineDir, stdout: (s) => out.push(s), now: walk.now, createGithub: walk.createGithub });
  const text = out.join('');
  assert.ok(text.split('\n').includes('the wider route is on in o/a since 2027-01-09; the window opens when it is merged in the second repository'), text);
  assert.ok(!text.includes('by route ·'));
});

test('a claims branch that cannot be read: the older-release count says not read, not zero', async () => {
  const walk = walk5.build();
  dirs.push(walk.root);
  const real = walk.createGithub;
  const out = [];
  await report.runReport([], {
    env: { CLAUDE_TWEAKS_ENGINE_DIR: walk.dir }, engineDir: walk.engineDir, stdout: (s) => out.push(s), now: walk.now,
    createGithub: (o) => {
      const g = real(o);
      return { ...g, api: (args, call) => (call === 'read the claims branch' ? { stdout: null, failure: 'x', status: 502, error: 'HTTP 502' } : g.api(args, call)) };
    },
  });
  const text = out.join('');
  const lane = rowFull(text, '  merged by the session lane');
  assert.match(lane, /an older release not read \(HTTP 502\) · given back \d+$/, lane);
  assert.ok(!/an older release \d/.test(lane), lane);
});

test('a baseline-medium.json whose weights differ from weights.json is refused: not valid, no verdicts', async () => {
  const r = await walkRun({ mediumBaselineWeights: '2026-01-01' });
  const base = rowOf2(r.text, '  baseline: the session lane, median');
  assert.match(base, /baseline-medium\.json is not valid \(weights of 2026-01-01 against 2026-11-28\); the bar is not readable$/);
  assert.ok(!/ met$/.test(rowOf2(r.text, '  ÷ the ')));
  assert.ok(rowOf2(r.text, '  the bar: at most one fifth  ').endsWith('0.384 met'.padEnd(12) + '—'));
});

test('each guard flips', async () => {
  const given = (repo, item, n) => ({ repo, item, kind: 'given-back', at: walkIso(Date.parse('2027-01-20T00:00:00Z') + n * 3600e3), where: 'build', need: 'tool', points: 0 });
  // one more medium item given back: 5 of 24 given back or stopped
  const medium = await walkRun({ extra: [given('o/b', 205, 0)] });
  assert.match(rowOf2(medium.text, '  then given back or stopped'), /guard, medium items: at most 1 in 5 +not met$/);
  assert.match(rowOf2(medium.text, '  taken by the engine, then given back'), /guard, small items: at most 1 in 10 +met$/);
  // 4 of 34 small items given back
  const small = await walkRun({ extra: [given('o/a', 100, 0), given('o/a', 102, 1)] });
  assert.match(rowOf2(small.text, '  taken by the engine, then given back'), /4 of 34 .*guard, small items: at most 1 in 10 +not met$/);
  // Build-side and edits left at 0.95 per merged medium item: three more build-side questions
  const holds = [0, 1, 2].flatMap((n) => [
    { repo: 'o/a', item: 210, kind: 'held', at: walkIso(Date.parse('2027-01-21T00:00:00Z') + n * 24 * 3600e3), station: 'build', reason: 'gap', text: 'q' },
    { repo: 'o/a', item: 210, kind: 'decided', at: walkIso(Date.parse('2027-01-21T05:00:00Z') + n * 24 * 3600e3), station: 'build', decision: 'continue', by: 'maintainer' },
  ]);
  const together = await walkRun({ extra: holds });
  assert.match(rowOf2(together.text, '    Build-side and edits left, together'), /0\.95 +guard: at most 0\.9 +not met$/);
  // one more score of 6.2 points: 2.34 becomes 2.61 against 2.60
  const all = await walkRun({ extraScore: 6.2 });
  assert.match(rowOf2(all.text, '  ÷ the 23 of them'), /2\.613 +guard: at most half of 5\.200, 2\.600 +not met$/);
  assert.match(rowOf2((await walkRun()).text, '  ÷ the 23 of them'), /2\.343 +guard: at most half of 5\.200, 2\.600 +met$/);
});

test('the failing-base issue the marker names gets its ready time though bases.json names no issue', async () => {
  const r = await walkRun({ noFixRuns: true });
  const row = rowFull(r.text, 'main failed in the engine');
  assert.match(row, /issue #6990 · ready after 40 min · not fixed by the session lane yet/);
  assert.strictEqual(r.walk.calls.filter((c) => c.call === 'search issues').length, 1, 'one search for the markers');
  assert.match(rowOf2(r.text, '  other acts asked of you'), /a failing-base issue made ready 1 /);
});

test('two fix runs under the issue print 2 rounds; points are the rows\' sum, or not recorded', async () => {
  const none = await walkRun({ fixRows: [{}, {}] });
  assert.match(rowFull(none.text, 'main failed in the engine'), /fixed by the session lane in 2 rounds, points not recorded/);
  const pointed = await walkRun({ fixRows: [{ points: 0.5 }, { points: 0.25 }] });
  assert.match(rowFull(pointed.text, 'main failed in the engine'), /in 2 rounds, 0\.75 points/);
});

test('the check\'s runs read failing: its row says not read and every other row prints', async () => {
  const r = await walkRun({ checkRunsFail: true });
  assert.strictEqual(rowOf2(r.text, 'the "engine sandbox" check'), 'the "engine sandbox" check              not read (HTTP 502)');
  const expected = readText(WALK5_EXPECTED).split('\n');
  const sandbox = expected.findIndex((l) => l.startsWith('the "engine sandbox" check'));
  assert.deepStrictEqual(routeBlock(r.text).split('\n').slice(0, sandbox), expected.slice(0, sandbox));
});

test('a repository without the setting line adds nothing to the medium column', async () => {
  const at = (t) => walkIso(Date.parse(t));
  const extra = [
    { repo: 'o/c', item: 500, kind: 'planned', at: at('2027-01-15T00:00:00Z'), process: 'build-an-item@1', route: 'medium', stations: ['schedule'], card: 'c1', models: {}, mode: 'loop' },
    { repo: 'o/c', item: 500, kind: 'finished', at: at('2027-01-16T00:00:00Z'), station: 'merge', step: 'land', try: 1, outcome: 'passed' },
  ];
  const r = await walkRun({ noSetting: ['o/c'], extra });
  assert.strictEqual(routeBlock(r.text), readText(WALK5_EXPECTED));
});

test('a medium item merged by the engine in each repository before the later setting merge counts toward the 20', async () => {
  const r = await walkRun();
  const landed = r.walk.events.filter((e) => e.kind === 'finished' && e.step === 'land' && e.item >= 200 && e.item < 220);
  const before = landed.filter((e) => Date.parse(e.at) < walk5.START);
  assert.deepStrictEqual([...new Set(before.map((e) => e.repo))].sort(), ['o/a', 'o/b']);
  assert.ok(rowOf2(r.text, '  merged by the engine').startsWith('  merged by the engine                  31          20          6'));
});

test('after the window\'s end the scoring block is still printed and the all-in row prints no guard verdict', async () => {
  const r = await walkRun({ now: walk5.END + 86400000 });
  assert.ok(r.text.includes('scoring, all of it, before the switch-on and since'));
  assert.ok(rowOf2(r.text, 'by route ·').endsWith('· the window ended 2027-01-30'));
  assert.match(rowOf2(r.text, '  ÷ the 23 of them'), /2\.343 +guard: at most half of 5\.200, 2\.600$/);
});

test('a GitHub that cannot be reached for the lane: its rows say not read and the others print', async () => {
  const walk = walk5.build();
  dirs.push(walk.root);
  const real = walk.createGithub;
  const out = [];
  await report.runReport([], {
    env: { CLAUDE_TWEAKS_ENGINE_DIR: walk.dir }, engineDir: walk.engineDir, stdout: (s) => out.push(s), now: walk.now,
    createGithub: (o) => {
      const g = real(o);
      return { ...g, api: (args, call) => (call === 'search closed issues and their closing pull requests' ? { stdout: null, failure: 'x', status: 502, error: 'HTTP 502' } : g.api(args, call)) };
    },
  });
  const text = out.join('');
  assert.strictEqual(rowOf2(text, '  merged by the session lane'), '  merged by the session lane            not read (HTTP 502)');
  assert.match(rowFull(text, "  the session lane's, by reason"), /^  the session lane's, by reason +a screen path 14 · /, 'the door row comes from the events, not the lane');
  assert.match(rowOf2(text, '  merged by the engine'), /31 +20 +6$/);
  assert.ok(rowOf2(text, 'the "engine sandbox" check').includes('required since it landed, 2026-12-16'));
});

test('bases.json that cannot be read: red while the base passed says not read, the sandbox row\'s other counts print', async () => {
  const walk = walk5.build();
  dirs.push(walk.root);
  fs.writeFileSync(path.join(walk.dir, 'bases.json'), '{ not json');
  const out = [];
  await report.runReport([], { env: { CLAUDE_TWEAKS_ENGINE_DIR: walk.dir }, engineDir: walk.engineDir, stdout: (s) => out.push(s), now: walk.now, createGithub: walk.createGithub });
  const row = rowFull(out.join(''), 'the "engine sandbox" check');
  assert.match(row, /red before a merge on 3 pull requests · red while the base passed on the engine's machine not read \(bases\.json does not parse\) · red on main after a release 0$/, row);
});

test('red while the base passed counts the passes bases.json keeps, not the base a cleared wait names', async () => {
  const [p1, p2] = ['d'.repeat(40), 'e'.repeat(40)];
  const passes = [{ base: p1, at: '2027-01-22T00:00:00.000Z' }, { base: p2, at: '2027-01-23T00:00:00.000Z' }];
  // the cleared wait's base is the failing base itself: a red run there is no red while the base passed
  const r = await walkRun({ passes, mainRuns: [p1, p2, walk5.BASE_FAILED, 'f'.repeat(40)] });
  assert.ok(r.walk.events.some((e) => e.kind === 'cleared' && e.base === walk5.BASE_FAILED));
  assert.match(rowFull(r.text, 'the "engine sandbox" check'), /red while the base passed on the engine's machine 2 · /);
});

test('the route block judges by the small baseline only when the bar reads it', () => {
  const facts = report.itemFacts([]);
  const window = { state: 'on', start: '2027-01-12T00:00:00.000Z', earliest: '2027-01-12T00:00:00.000Z', end: '2027-02-09T00:00:00.000Z', open: true, repos: ['o/r'] };
  const reads = { window, lane: { bySize: { small: [], medium: [] }, givenBack: [] }, claims: [], editLeftOpen: [], readyAt: new Map(), acts: {}, bases: { notRead: 'x' }, sandbox: { notRead: 'x' }, engineRelease: '6.1.0', markerIssues: new Map(), setAside: new Map() };
  const w = { measured: '2026-11-28' };
  const good = { median: 2, thin: false, weights: '2026-11-28' };
  const smallBase = (input) => report.routeBlocks({ input: { totalOf: () => 0, workerEvents: () => [], mediumBase: null, ...input }, facts, stamps: null, reads, now: '2027-01-20T00:00:00.000Z' }).route.small.baseline;
  assert.strictEqual(smallBase({ w, b: good }), 2);
  assert.strictEqual(smallBase({ w, b: { ...good, thin: true } }), null, 'a thin baseline');
  assert.strictEqual(smallBase({ w, b: { ...good, weights: '2026-01-01' } }), null, 'weighed with other weights');
  assert.strictEqual(smallBase({ w: null, b: good }), null, 'no weights: the spend is tokens');
  assert.strictEqual(smallBase({ w, b: null }), null, 'no baseline');
});

test('a report with no loop period still prints the route window\'s line', async () => {
  const r = await runOnce(writtenFolder([{ repo: 'o/r', item: 1, kind: 'planned', ...KIND_FIELDS.planned, mode: 'named', minutes: 0 }]));
  const lines = r.text.split('\n');
  assert.strictEqual(lines[0], 'the loop has taken no item yet');
  assert.strictEqual(lines[lines.findIndex((l) => l.startsWith('credential waits')) + 1], 'the wider route is not on in any repository');
});

const pointsDir = (text) => { const d = tmp(); if (text !== null) fs.writeFileSync(path.join(d, 'weights.json'), text); return d; };

test('itemPoints: weighs the given events with the engine folder\'s weights', () => {
  const list = [withWorker({ tokens: { input: M, output: M, cacheWrite: 0, cacheRead: 0 } }), withWorker({ tokens: { input: 2 * M, output: 0, cacheWrite: 0, cacheRead: M } })];
  const dir = pointsDir(JSON.stringify(EXAMPLE_WEIGHTS));
  const want = [...report.weigh(list, EXAMPLE_WEIGHTS).perEvent.values()].reduce((s, p) => s + p.points, 0);
  const got = report.itemPoints({ dir, events: list });
  assert.ok(got > 0, String(got));
  assert.ok(Math.abs(got - want) < 1e-9, `${got} is not ${want}`);
});

test('itemPoints: no weights file is null', () => {
  assert.strictEqual(report.itemPoints({ dir: pointsDir(null), events: [withWorker({})] }), null);
});

test('itemPoints: a weights file that is not valid is null', () => {
  assert.strictEqual(report.itemPoints({ dir: pointsDir('{}'), events: [withWorker({})] }), null);
  assert.strictEqual(report.itemPoints({ dir: pointsDir('not json'), events: [withWorker({})] }), null);
});

test('itemPoints: a weights.json that is a directory is null', () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, 'weights.json'));
  assert.strictEqual(report.itemPoints({ dir: d, events: [withWorker({})] }), null);
});

test('itemPoints: a weights.json that is a link is null, even to a valid weights file', () => {
  const d = tmp();
  const real = path.join(tmp(), 'real-weights.json');
  fs.writeFileSync(real, JSON.stringify(EXAMPLE_WEIGHTS));
  fs.symlinkSync(real, path.join(d, 'weights.json'));
  assert.strictEqual(report.itemPoints({ dir: d, events: [withWorker({})] }), null);
});

test('itemPoints: events with no worker block weigh 0', () => {
  assert.strictEqual(report.itemPoints({ dir: pointsDir(JSON.stringify(EXAMPLE_WEIGHTS)), events: [ev('finished', {})] }), 0);
});
