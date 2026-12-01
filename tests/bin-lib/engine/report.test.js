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
const { loadProcess } = require(path.join(LIB, 'engine', 'shapes'));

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
  assert.match(out.malformed[0].error, /at/);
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
  assert.deepStrictEqual(out.events.map((e) => e.line), [2, 1]);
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

test('CRLF reads as LF', () => {
  const lf = fs.readFileSync(path.join(ROOT, 'plugin', 'engine', 'examples', 'events.jsonl'), 'utf8');
  const a = report.readEvents(lf, { process: proc });
  const b = report.readEvents(lf.replace(/\n/g, '\r\n'), { process: proc });
  assert.ok(a.events.length > 0);
  assert.deepStrictEqual(b.events.map((e) => e.key), a.events.map((e) => e.key));
  assert.deepStrictEqual(b.malformed, a.malformed);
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

// AC5.1. Scope (spec Planning Decisions): plugin/bin/ and tools/. Recall limits: a name reached through a computed
// property or a string-built require is not seen; the scan reads the names as words in stripped text.
const WEIGHTS_READERS = new Set(['plugin/bin/lib/engine/report.js', 'plugin/bin/lib/engine/shapes.js']);
const POINTS_USERS = new Set(['plugin/bin/lib/engine/report.js', 'plugin/bin/lib/engine/baseline.js']);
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
