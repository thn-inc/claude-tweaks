'use strict';
// The stand-ins measure block in `engine report`, `measuredEventsOf`, and the tokens wait a `measured` event does not end (#6814).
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
const measure = require(path.join(LIB, 'engine', 'measure'));
const { readText } = require('../../helpers/read-skill');

const WEIGHTS_TEXT = readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'weights.json'));
const EXPECTED = path.join(__dirname, 'fixtures', 'report-expected.txt');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-measure-')); dirs.push(d); return d; };
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const DAY = 86400000;
const M = 1e6;
const iso = (t) => new Date(t).toISOString();
const UUID = '1a2b3c4d-1111-4222-8333-444455556666';

// An engine folder written by the real writer; each entry's `minutes` (from T0) is its time.
const writtenFolder = (list, { weights = true, machineId = null } = {}) => {
  const dir = tmp();
  if (weights) fs.writeFileSync(path.join(dir, 'weights.json'), WEIGHTS_TEXT);
  if (machineId) fs.writeFileSync(path.join(dir, 'machine-id'), machineId);
  for (const { minutes, ...event } of list) events.appendEvent({ dir, event, now: () => new Date(T0 + minutes * MIN), account: 'a1' });
  return dir;
};
const listing = (dir) => fs.readdirSync(dir).sort().map((f) => [f, readText(path.join(dir, f))]);

const E = (kind, fields) => ({ repo: 'o/r', item: 1, kind, ...fields });
const planned = (item, minutes, repo = 'o/r') => E('planned', {
  repo, item, minutes, process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop',
});
// A worker event of `points` weekly points: sonnet output weighs 0.8 per million tokens.
const work = (item, points, minutes, repo = 'o/r') => E('finished', {
  repo, item, minutes, station: 'build', step: 'implement', try: 1, outcome: 'passed',
  worker: {
    model: 'sonnet', effort: 'medium', turns: 1, firstTurn: 1, rewritten: 0,
    tokens: { input: 0, output: Math.round((points / 0.8) * M), cacheWrite: 0, cacheRead: 0 },
  },
});
const land = (item, minutes, repo = 'o/r') => E('finished', { repo, item, minutes, station: 'merge', step: 'land', try: 1, outcome: 'passed' });
// A valid Accept question block.
const question = (needsReading, standIn) => ({
  rule: 'rule', answers: [{ word: 'accept', usage: 'u', effect: 'e' }], usual: null, usualWhy: null, needsReading,
  why: needsReading ? ['not-read'] : [], markText: 'm', standIn, standInText: 's', noteMax: 100,
});
const hold = (item, minutes, repo = 'o/r') => E('held', { repo, item, minutes, station: 'merge', reason: 'no-merge-grant', text: 'held' });
const answer = (item, minutes) => E('decided', { item, minutes, station: 'merge', decision: 'merge', by: 'maintainer' });
const standIn = (item, minutes, count) => E('decided', {
  item, minutes, station: 'accept', decision: 'accept', by: 'clean-accepts', rule: 1, count, comment: 900 + item, text: 'Accepted for you',
});
const setting = (value, minutes, repo = 'o/r') => E('decided', {
  repo, item: null, minutes, station: 'accept', decision: 'set', setting: 'clean-accepts', value, by: 'maintainer', settingsIssue: 1, settingsComment: 2,
});
// The k-th counted item lands at minute 10 + 10k; items 1 to 3 had a merge hold the maintainer answered.
const counted = (k, { points = 0.1, held = k <= 3 } = {}) => {
  const lm = 10 + 10 * k;
  return [
    planned(k, lm - 5), work(k, points, lm - 3), ...(held ? [hold(k, lm - 2), answer(k, lm - 1)] : []),
    land(k, lm), standIn(k, lm + 2, k),
  ];
};
const scenario = ({ items = 10, points = 0.1, beforeN = 0, beforePoints = 0.1, extra = [] } = {}) => {
  const list = [setting('on rule 1', 0)];
  for (let i = 1; i <= beforeN; i++) list.push(planned(900 + i, -1000 + i - 5), work(900 + i, beforePoints, -1000 + i - 3), land(900 + i, -1000 + i));
  for (let k = 1; k <= items; k++) list.push(...counted(k, { points }));
  return [...list, ...extra];
};
const ACCEPTED_AT = T0 + 112 * MIN; // the 10th item's acceptance
const NOW = ACCEPTED_AT + 8 * DAY;

const runOnce = async (dir, now = NOW) => {
  const out = [];
  const code = await report.runReport([], {
    env: { CLAUDE_TWEAKS_ENGINE_DIR: dir }, stdout: (s) => out.push(s), now: () => new Date(now),
    createGithub: () => ({ api: () => ({ stdout: '', failure: null, status: null }) }),
  });
  return { code, text: out.join(''), lines: out.join('').split('\n') };
};
const blockOf = (lines, name) => {
  const i = lines.findIndex((l) => l.startsWith(`stand-ins measure · ${name}`));
  if (i < 0) return null;
  const j = lines.indexOf('', i);
  return lines.slice(i, j);
};
const lineOf = (lines, start) => lines.find((l) => l.startsWith(start));

// ---- the tokens wait ----
const wait = (repo, item, minutes) => ({ kind: 'waiting', reason: 'tokens', repo, item, at: iso(T0 + minutes * MIN) });
const measuredAt = (minutes) => ({ kind: 'measured', repo: 'o/r', item: null, at: iso(T0 + minutes * MIN) });
const startedAt = (minutes) => ({ kind: 'started', repo: 'o/r', item: 1, at: iso(T0 + minutes * MIN) });
const split = (list) => report.timeSplit(list, T0, T0 + 60 * MIN);

test('AC19.1: a measured event in a repository with its tokens wait open does not end the wait', () => {
  for (const scope of [wait('o/r', null, 0), wait(null, null, 0)]) {
    // the wait runs to the started event at minute 20: a third of the hour
    assert.strictEqual(split([scope, measuredAt(10), startedAt(20)]).waitingForTokens, 33, JSON.stringify(scope));
  }
});

test('a counted event in a repository with its tokens wait open does not end the wait', () => {
  const countedAt = (minutes) => ({ kind: 'counted', repo: 'o/r', item: null, at: iso(T0 + minutes * MIN) });
  for (const scope of [wait('o/r', null, 0), wait(null, null, 0)]) {
    assert.strictEqual(split([scope, countedAt(10), startedAt(20)]).waitingForTokens, 33, JSON.stringify(scope));
  }
});

test('AC19.2: waiting tokens, then measured, then started gives the same waitingForTokens share as without the measured event', () => {
  for (const scope of [wait('o/r', null, 0), wait(null, null, 0)]) {
    assert.deepStrictEqual(split([scope, measuredAt(10), startedAt(20)]), split([scope, startedAt(20)]));
  }
});

// ---- the block ----
test('AC15.1: with a decided set clean-accepts on rule 1 and a 10-item reading the report prints a block headed stand-ins measure · r', async () => {
  const dir = writtenFolder(scenario());
  const r = await runOnce(dir);
  const block = blockOf(r.lines, 'r ·');
  assert.ok(block, r.text);
  assert.strictEqual(block[0], 'stand-ins measure · r · Clean accepts on since 2026-12-01, rule 1');
  assert.match(lineOf(block, '  reaching you per merged item, at 10 items'), /at 10 items\s+0\.3\s+final$/);
  assert.match(lineOf(block, '    merges with no or an old grant'), /grant\s+0\.3$/);
});

test('AC15.2: with no such event it prints the never switched on line', async () => {
  const list = scenario().filter((e) => e.kind !== 'decided' || e.decision !== 'set');
  const r = await runOnce(writtenFolder(list));
  assert.ok(r.lines.includes('stand-ins measure · r: Clean accepts was never switched on here'), r.text);
});

test('AC15.3: a later off and a later on rule 2 leave S at the first on event', async () => {
  const dir = writtenFolder(scenario({ extra: [setting('off', 2 * 1440), setting('on rule 2', 3 * 1440)] }));
  const r = await runOnce(dir);
  assert.match(blockOf(r.lines, 'r ·')[0], /Clean accepts on since 2026-12-01, rule 1/);
});

test('AC15.4: the heading names each later change with its date', async () => {
  const dir = writtenFolder(scenario({ extra: [setting('off', 2 * 1440), setting('on rule 2', 3 * 1440)] }));
  const r = await runOnce(dir);
  assert.strictEqual(blockOf(r.lines, 'r ·')[0], 'stand-ins measure · r · Clean accepts on since 2026-12-01, rule 1 · off on 2026-12-03 · on rule 2 on 2026-12-04');
});

test('AC15.5: the command exit code is 0 with no switch-on, with a reading and with later changes', async () => {
  const never = scenario().filter((e) => e.kind !== 'decided' || e.decision !== 'set');
  for (const list of [never, scenario(), scenario({ extra: [setting('off', 2 * 1440)] })]) assert.strictEqual((await runOnce(writtenFolder(list))).code, 0);
});

test('AC15.6: report-expected.txt is updated with the new block', () => {
  const lines = readText(EXPECTED).split('\n');
  const i = lines.indexOf('stand-ins measure · claude-tweaks: Clean accepts was never switched on here');
  assert.ok(i > 0);
  assert.strictEqual(lines[i - 2], '  "Clean accepts": none');
  assert.strictEqual(lines[i - 1], '');
  // the example events carry a count mark (#6953), so its count line sits in the block
  assert.strictEqual(lines[i + 1], '  since your mark (2026-12-09T09:00:00.000Z): 0 questions · 0 merged items');
  assert.strictEqual(lines[i + 2], '');
  assert.strictEqual(lines[i + 3], 'deputy · last 7 days');
  // the door block (#7018) comes after the deputy block and before the lanes row
  const door = lines.indexOf('the door · same period');
  const lanes = lines.findIndex((l) => l.startsWith('small items merged in the period, by lane'));
  assert.ok(i + 3 < door && door < lanes, `deputy ${i + 3}, door ${door}, lanes ${lanes}`);
});

test('AC9.2: a reading above the bound renders over the bound and one line per cause', async () => {
  const r = await runOnce(writtenFolder(scenario({ points: 0.3, beforeN: 3 })));
  const block = blockOf(r.lines, 'r ·');
  const i = block.findIndex((l) => l.startsWith('  spend per merged item'));
  assert.ok(i >= 0, r.text);
  assert.match(block[i], /over the bound/);
  assert.deepStrictEqual(block.slice(i + 1, i + 1 + measure.CAUSES.length).map((l) => l.trim().replace(/\s+\S+$/, '')), measure.CAUSES.map((c) => measure.CAUSE_LABEL[c]));
});

test('#6815: the deputy\'s own calls and the trips its answer started are two cause rows, and the deputy is a column of the answers by who', async () => {
  const call = E('decided', {
    item: 1, minutes: 16, station: 'build', step: 'implement', decision: 'change', by: 'deputy', hold: 'ceiling', rule: 1, comment: 5, text: 't', failing: [],
    worker: work(1, 1, 0).worker,
  });
  const r = await runOnce(writtenFolder(scenario({ extra: [call] })));
  const block = blockOf(r.lines, 'r ·');
  assert.match(lineOf(block, "    the deputy's own calls"), /\s0\.100$/);
  assert.match(lineOf(block, "    trips the deputy's answers started"), /\s0\.010$/);
  assert.match(lineOf(block, '  answers per merged item, by who'), /you 0\.3 · Clean accepts 1 · the deputy 0\.1$/);
});

test('AC9.3: a reading at or under the bound has no over the bound text', async () => {
  const r = await runOnce(writtenFolder(scenario({ points: 0.1, beforeN: 3 })));
  const block = blockOf(r.lines, 'r ·');
  assert.ok(lineOf(block, '  spend per merged item'));
  assert.ok(!block.some((l) => /over the bound/.test(l)), block.join('\n'));
});

test('AC10.3: a reading not yet final renders not final until the date 7 days after the last acceptance', async () => {
  const r = await runOnce(writtenFolder(scenario()), ACCEPTED_AT + DAY);
  assert.match(lineOf(blockOf(r.lines, 'r ·'), '  reaching you per merged item'), /not final until 2026-12-08$/);
});

test('AC10.4: a reading with an item not accepted renders not final: 1 not accepted yet', async () => {
  const list = scenario().filter((e) => !(e.kind === 'decided' && e.by === 'clean-accepts' && e.item === 10));
  list.push(E('held', { item: 10, minutes: 111, station: 'accept', reason: 'accept', text: 'held', question: question(false, 'off') }));
  const r = await runOnce(writtenFolder(list));
  assert.match(lineOf(blockOf(r.lines, 'r ·'), '  reaching you per merged item'), /not final: 1 not accepted yet$/);
});

test('the report and measuredEventsOf judge final by the same injected clock (Planning Decision 2)', async () => {
  const dir = writtenFolder(scenario());
  const late = await runOnce(dir, NOW);
  assert.match(lineOf(blockOf(late.lines, 'r ·'), '  reaching you per merged item'), /\sfinal$/);
  assert.deepStrictEqual(report.measuredEventsOf(dir, { now: () => new Date(NOW) }).map((b) => b.final), [true]);
  const soon = await runOnce(dir, ACCEPTED_AT + DAY);
  const body = report.measuredEventsOf(dir, { now: () => new Date(ACCEPTED_AT + DAY) })[0];
  assert.strictEqual(body.final, false);
  assert.match(lineOf(blockOf(soon.lines, 'r ·'), '  reaching you per merged item'), new RegExp(`not final until ${body.finalOn}$`));
});

test('AC4.4 — answers per merged item: each answers count is divided by merged, by who', async () => {
  const r = await runOnce(writtenFolder(scenario()));
  const block = blockOf(r.lines, 'r ·');
  // three maintainer answers and ten stand-in answers over ten merged items
  assert.match(lineOf(block, '  answers per merged item, by who'), /you 0\.3 · Clean accepts 1 · the deputy 0$/);
  assert.match(lineOf(block, '  stand-in answers overruled'), /0 of 10$/);
});

test('the waiting share is machine-wide (Planning Decision 3)', async () => {
  const share = (b) => Number(/waiting for you\s+(\d+)%/.exec(lineOf(b, "  the loop's time waiting for you"))[1]);
  const plain = await runOnce(writtenFolder(scenario()));
  const other = await runOnce(writtenFolder(scenario({ extra: [planned(1, 15, 'o/s'), hold(1, 20, 'o/s')] })));
  assert.match(lineOf(blockOf(other.lines, 'r ·'), "  the loop's time waiting for you"), /machine-wide$/);
  assert.ok(share(blockOf(other.lines, 'r ·')) > share(blockOf(plain.lines, 'r ·')));
});

test('AC13.3: the block prints left out with n and this machine\'s id', async () => {
  const extra = [planned(50, 200), work(50, 0.1, 202), land(50, 205), E('held', { item: 50, minutes: 206, station: 'accept', reason: 'accept', text: 'held' })];
  const dir = writtenFolder(scenario({ extra }), { machineId: UUID });
  const before = listing(dir);
  const r = await runOnce(dir);
  assert.ok(r.lines.includes('  left out: 1 items this machine took with an engine that does not read stand-ins (machine 1a2b…)'), r.text);
  assert.deepStrictEqual(listing(dir), before);
  const bare = writtenFolder(scenario({ extra }));
  const none = await runOnce(bare);
  assert.ok(none.lines.includes('  left out: 1 items this machine took with an engine that does not read stand-ins (machine id not recorded)'), none.text);
  assert.ok(!fs.existsSync(path.join(bare, 'machine-id')));
});

test('a block per repository the period\'s events name', async () => {
  const list = [
    setting('on rule 1', -100, 'x/y'), E('refused', { repo: 'x/y', item: 99, minutes: -90, reason: 'not-ready' }),
    ...scenario({ extra: [planned(1, 16, 'o/s')] }),
  ];
  const r = await runOnce(writtenFolder(list));
  const heads = r.lines.filter((l) => l.startsWith('stand-ins measure · ')).map((l) => l.split(' ')[3]);
  assert.deepStrictEqual(heads, ['r', 's:']);
});

test('a measured event never moves the period\'s now', () => {
  const dir = writtenFolder(scenario());
  const body = measure.measuredEvent('o/r', { unit: 'points', answerToEffect: {}, perDay: [], leftOut: 0 },
    { reading: 10, final: false, merged: 10, questions: {}, answers: {}, overruled: 0, spend: {}, before: { merged: 0, questions: {}, spend: {} }, marked: {}, waitingForYou: null }, { at: iso(T0) });
  const withIt = writtenFolder([...scenario(), { ...body, minutes: 112 + 2 * 1440 }]);
  const figuresOf = (d) => {
    const read = report.readEvents(readText(path.join(d, 'events.jsonl')), { process: shapes.loadProcess() });
    const facts = report.itemFacts(read.events);
    return report.figures({ facts, weighed: report.weigh(read.events, JSON.parse(WEIGHTS_TEXT)), weights: { ok: JSON.parse(WEIGHTS_TEXT) }, baseline: null, process: shapes.loadProcess(), now: () => new Date(NOW) });
  };
  const [a, b] = [figuresOf(dir), figuresOf(withIt)];
  assert.strictEqual(b.header.day, a.header.day);
  assert.deepStrictEqual(b.guards.time, a.guards.time);
  const stripKey = (list) => list.map(({ key, ...rest }) => rest);
  assert.deepStrictEqual(stripKey(b.guards.standIn), stripKey(a.guards.standIn));
});

// Ten merged items with a weights file but no worker event: no event is weighable, yet the unit stays points.
const bare = () => {
  const list = [setting('on rule 1', 0)];
  for (let k = 1; k <= 10; k++) { const lm = 10 + 10 * k; list.push(planned(k, lm - 5), land(k, lm), standIn(k, lm + 2, k)); }
  return list;
};
test('a weights file with no weighable event never prints no weights file, and the unit follows the report', async () => {
  const r = await runOnce(writtenFolder(bare()));
  const block = blockOf(r.lines, 'r ·');
  assert.ok(!block.includes('  spend in tokens: no weights file'), r.text);
  assert.match(lineOf(block, '  spend per day, last 7 days'), /points a day/);
});

test('no reading yet names the first reading size, and the baseline still prints', async () => {
  const r = await runOnce(writtenFolder(scenario({ items: 3, beforeN: 3 })));
  const block = blockOf(r.lines, 'r ·');
  assert.ok(block.includes(`  no reading yet: 3 of ${measure.READING_SIZES[0]} merged items since it was switched on`), r.text);
  assert.match(lineOf(block, '  the 3 merged items before'), /before\s+0$/);
});

test('the before line says none only when no merged item came before', async () => {
  const some = await runOnce(writtenFolder(scenario({ beforeN: 3 })));
  assert.ok(!/none$/.test(lineOf(blockOf(some.lines, 'r ·'), '  the 3 merged items before')), some.text);
  const nothing = await runOnce(writtenFolder(scenario()));
  assert.match(lineOf(blockOf(nothing.lines, 'r ·'), '  the 0 merged items before'), /none$/);
});

test('a malformed rule number leaves the rule out of the heading', async () => {
  const list = scenario().map((e) => (e.kind === 'decided' && e.decision === 'set' ? { ...e, value: 'on rule x' } : e));
  const r = await runOnce(writtenFolder(list));
  assert.strictEqual(blockOf(r.lines, 'r')[0], 'stand-ins measure · r · Clean accepts on since 2026-12-01');
});

test('a merged item not asked the Accept question yet prints as not counted yet', async () => {
  const extra = [planned(50, 200), work(50, 0.1, 202), land(50, 205)];
  const r = await runOnce(writtenFolder(scenario({ extra })));
  assert.ok(blockOf(r.lines, 'r ·').includes('  not counted yet: 1 merged item not asked the Accept question yet'), r.text);
  const plain = await runOnce(writtenFolder(scenario()));
  assert.ok(!blockOf(plain.lines, 'r ·').some((l) => l.startsWith('  not counted yet')), plain.text);
});

test('two repositories with one name under different owners print the full slug', async () => {
  const extra = [setting('on rule 1', 0, 'x/r'), planned(1, 16, 'x/r'), land(1, 17, 'x/r')];
  const r = await runOnce(writtenFolder(scenario({ extra })));
  const heads = r.lines.filter((l) => l.startsWith('stand-ins measure · ')).map((l) => l.split(' ').slice(3, 4)[0]);
  assert.deepStrictEqual(heads, ['o/r', 'x/r']);
});

test('a tokens-only folder says so', async () => {
  const r = await runOnce(writtenFolder(scenario(), { weights: false }));
  assert.ok(blockOf(r.lines, 'r ·').includes('  spend in tokens: no weights file'), r.text);
});

test('a repository name with an ESC byte prints collapsed', async () => {
  const repo = 'o/we\u001b[31mird';
  const list = [setting('on rule 1', 0, repo), planned(1, 5, repo), land(1, 6, repo)];
  const r = await runOnce(writtenFolder(list));
  assert.ok(r.lines.some((l) => l.startsWith('stand-ins measure · we')), r.text);
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(r.text));
});

test('measuredEventsOf: one body per reached reading, stable, valid', () => {
  const dir = writtenFolder(scenario());
  const now = () => new Date(NOW);
  const bodies = report.measuredEventsOf(dir, { now });
  assert.strictEqual(bodies.length, 1);
  assert.strictEqual(JSON.stringify(bodies), JSON.stringify(report.measuredEventsOf(dir, { now })));
  for (const body of bodies) {
    const checked = shapes.validateEvent(events.completeEvent({ event: body, now, account: 'a1' }));
    assert.ok(checked.ok, (checked.errors || []).join('; '));
  }
  const never = writtenFolder(scenario().filter((e) => e.kind !== 'decided' || e.decision !== 'set'));
  assert.deepStrictEqual(report.measuredEventsOf(never, { now }), []);
  assert.deepStrictEqual(report.measuredEventsOf(writtenFolder(scenario({ items: 9 })), { now }), []);
});

// ---- the count from the mark (#6953) ----
const countMark = (minutes, value = 'here', repo = 'o/r') => E('decided', {
  repo, item: null, minutes, station: 'accept', decision: 'set', setting: 'count-mark', value, by: 'maintainer',
  ...(value === 'here' ? { markedAt: iso(T0 + minutes * MIN) } : {}), settingsIssue: 1, settingsComment: 5,
});
const countedBody = (minutes, repo = 'x/z') => ({ minutes, kind: 'counted', repo, item: null, markedAt: iso(T0), settingsComment: 5, merged: 1, questions: { hold: 1 } });

test('AC10.1: counted events move neither the measured bodies nor the stands repo set', () => {
  const now = () => new Date(NOW);
  const plain = report.measuredEventsOf(writtenFolder(scenario()), { now });
  const withCounted = report.measuredEventsOf(writtenFolder(scenario({ extra: [countedBody(5000, 'o/r'), countedBody(6000, 'o/r')] })), { now });
  assert.deepStrictEqual(withCounted, plain);
  const standsOf = (list) => {
    const read = report.readEvents(list.map((e) => JSON.stringify(e)).join('\n'), { process: shapes.loadProcess() });
    return report.figures({ facts: report.itemFacts(read.events), weighed: report.weigh(read.events, null), weights: { ok: null }, baseline: { ok: null }, process: shapes.loadProcess(), now: NOW })
      .stands.map((s) => s.repo);
  };
  const dir = writtenFolder(scenario());
  const dirC = writtenFolder(scenario({ extra: [countedBody(200)] }));
  const lines = (d) => readText(path.join(d, fs.readdirSync(d).find((f) => f.endsWith('.jsonl')))).trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(standsOf(lines(dirC)), standsOf(lines(dir)));
});

test('AC14.4/AC14.5/AC8.4/AC8.5: countedEventsOf takes the mark from the read events', () => {
  const now = () => new Date(NOW);
  // a mark and no Clean accepts set event: one body
  const list = [countMark(10), planned(1, 15), land(1, 20), hold(1, 18)];
  const dir = writtenFolder(list);
  const bodies = report.countedEventsOf(dir, { now });
  assert.deepStrictEqual(bodies, [{ kind: 'counted', repo: 'o/r', item: null, markedAt: iso(T0 + 10 * MIN), settingsComment: 5, merged: 1, questions: { 'merge-no-grant': 1 } }]);
  for (const body of bodies) {
    const checked = shapes.validateEvent(events.completeEvent({ event: body, now, account: 'a1' }));
    assert.ok(checked.ok, (checked.errors || []).join('; '));
  }
  // repositories sorted by slug
  const two = report.countedEventsOf(writtenFolder([countMark(10, 'here', 'z/a'), countMark(10)]), { now });
  assert.deepStrictEqual(two.map((b) => b.repo), ['o/r', 'z/a']);
  // no published set event (an admin comment not yet read): nothing; a mark taken back: nothing
  assert.deepStrictEqual(report.countedEventsOf(writtenFolder(scenario()), { now }), []);
  assert.deepStrictEqual(report.countedEventsOf(writtenFolder([countMark(10), countMark(20, 'none')]), { now }), []);
});

// ---- the count in engine report (#6953) ----
const COUNT_LINE = `  since your mark (${iso(T0 + 10 * MIN)}): 1 questions · 1 merged items`;
const markedList = [countMark(10), planned(1, 15), hold(1, 18), land(1, 20)];

test('AC13.1/AC13.2/AC13.5: the count prints inside the repository block, kinds largest first, no kinds line at zero', async () => {
  const r = await runOnce(writtenFolder(markedList));
  const block = blockOf(r.lines, 'r');
  assert.deepStrictEqual(block, ['stand-ins measure · r: Clean accepts was never switched on here', COUNT_LINE, '  by kind: merges with no or an old grant: 1'], r.text);
  const two = await runOnce(writtenFolder([...markedList, planned(2, 21), hold(2, 22), land(2, 23), planned(3, 24), hold(3, 25), land(3, 26)]));
  assert.ok(blockOf(two.lines, 'r').includes('  by kind: merges with no or an old grant: 3'), two.text);
  const none = await runOnce(writtenFolder([countMark(10)]));
  assert.deepStrictEqual(blockOf(none.lines, 'r'), ['stand-ins measure · r: Clean accepts was never switched on here', `  since your mark (${iso(T0 + 10 * MIN)}): 0 questions · 0 merged items`], none.text);
});

test('AC13.2: kinds largest first, a tie in KIND_ORDER order', async () => {
  const gap = (item, minutes) => E('held', { item, minutes, station: 'merge', reason: 'gap', text: 'held' });
  const guarded = (item, minutes) => E('held', { item, minutes, station: 'merge', reason: 'guarded-file', text: 'held' });
  const list = [countMark(10)];
  const kinds = [hold, hold, hold, gap, gap, guarded, guarded];
  kinds.forEach((make, i) => { const n = i + 1; list.push(planned(n, 11 + 4 * i), make(n, 12 + 4 * i), land(n, 13 + 4 * i)); });
  const r = await runOnce(writtenFolder(list));
  assert.ok(blockOf(r.lines, 'r').includes('  by kind: merges with no or an old grant: 3 · merges of a guarded file or screen path: 2 · holds on the way to Merge: 2'), r.text);
  assert.ok(blockOf(r.lines, 'r').includes(`  since your mark (${iso(T0 + 10 * MIN)}): 7 questions · 7 merged items`), r.text);
});

test('AC13.1: with Clean accepts on, the count lines close the full block', async () => {
  const r = await runOnce(writtenFolder(scenario({ extra: [countMark(15)] })));
  const block = blockOf(r.lines, 'r ·');
  assert.ok(block[0].startsWith('stand-ins measure · r · Clean accepts on'), r.text);
  assert.ok(block[block.length - 2].startsWith('  since your mark (' + iso(T0 + 15 * MIN) + '): '), r.text);
  assert.ok(block[block.length - 1].startsWith('  by kind: '), r.text);
});

test('AC13.3: no mark prints neither line', async () => {
  const r = await runOnce(writtenFolder(scenario()));
  assert.ok(!r.text.includes('since your mark') && !r.text.includes('  by kind:'), r.text);
});

test('AC13.4: a stale counted event changes no printed number', async () => {
  const stale = { ...countedBody(30, 'o/r'), markedAt: iso(T0 + 10 * MIN), merged: 99, questions: { hold: 99 } };
  const r = await runOnce(writtenFolder([...markedList, stale]));
  assert.deepStrictEqual(blockOf(r.lines, 'r'), ['stand-ins measure · r: Clean accepts was never switched on here', COUNT_LINE, '  by kind: merges with no or an old grant: 1'], r.text);
});

test('a marked repository outside the period still gets its block', async () => {
  const r = await runOnce(writtenFolder([...markedList, planned(1, 15, 'o/other'), land(1, 20, 'o/other')]), T0 + 40 * DAY);
  assert.ok(blockOf(r.lines, 'r'), r.text);
  assert.ok(r.text.includes(COUNT_LINE), r.text);
});

// ---- the route window's measure (#7029): the medium column beside the small one, from the same weighing ----
const routeFigures = (list) => {
  const dir = writtenFolder(list);
  const inputs = report.readInputs(dir);
  const read = report.readEvents(inputs.eventsText, { process: shapes.loadProcess() });
  const facts = report.itemFacts(read.events);
  const window = { state: 'on', start: iso(T0), earliest: iso(T0), end: iso(T0 + 30 * DAY), open: true, repos: ['o/r'] };
  const reads = {
    window, lane: { bySize: { small: [], medium: [] }, givenBack: [] }, claims: [], editLeftOpen: [], readyAt: new Map(), acts: {},
    bases: { notRead: 'no bases' }, sandbox: { notRead: 'no runs' }, engineRelease: '6.1.0', githubFor: () => { throw new Error('the figures read nothing'); },
  };
  const fig = report.figures({
    facts, weighed: report.weigh(read.events, inputs.weights.ok), weights: inputs.weights, baseline: inputs.baseline, baselineMedium: inputs.baselineMedium, stamps: inputs.stamps,
    process: shapes.loadProcess(), route: reads, now: iso(T0 + DAY),
  });
  return fig.route.route;
};
const mediumItem = (item, points) => [{ ...planned(item, 0), route: 'medium' }, work(item, points, 1), land(item, 2)];

test('the route measure: the medium column is worked out from the same weighing as the small one, and does not move it', () => {
  const small = [1, 2, 3].flatMap((i) => [planned(i, 0), work(i, i / 10, 1), land(i, 2)]);
  const alone = routeFigures(small);
  assert.ok(Math.abs(alone.small.medianPoints - 0.2) < 1e-9);
  assert.strictEqual(alone.medium.engineMerged, 0);
  assert.strictEqual(alone.medium.medianPoints, null);
  const both = routeFigures([...small, ...[11, 12, 13].flatMap((i) => mediumItem(i, i - 10))]);
  assert.strictEqual(both.small.medianPoints, alone.small.medianPoints);
  assert.strictEqual(both.small.spendPerMerged, alone.small.spendPerMerged);
  assert.strictEqual(both.medium.engineMerged, 3);
  assert.ok(Math.abs(both.medium.medianPoints - 2) < 1e-9);
  assert.ok(Math.abs(both.medium.spendPerMerged - 2) < 1e-9);
});
