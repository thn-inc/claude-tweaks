'use strict';
// The engine report lists what the stand-in answered, and keeps its answers out of the maintainer's guards (#6813, AC11).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const report = require(path.join(LIB, 'engine', 'report'));
const { loadProcess } = require(path.join(LIB, 'engine', 'shapes'));

const proc = loadProcess();
const T0 = Date.parse('2026-12-08T10:00:00.000Z');
const MIN = 60000;
const DAY = 24 * 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const at = (minutes) => iso(T0 + minutes * MIN);

let n = 0;
const ev = (kind, fields = {}) => ({ v: 2, key: `k${++n}`, at: at(0), repo: 'o/claude-tweaks', item: 1, order: null, account: 'a1', kind, ...fields });
const planned = (item) => ev('planned', { item, process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop', at: at(0) });
const land = (item) => ev('finished', { item, station: 'merge', step: 'land', try: 1, outcome: 'passed', at: at(2) });
const held = (item, minutes) => ev('held', { item, station: 'accept', text: 'held', at: at(minutes) });
const byMaintainer = (item, minutes) => ev('decided', { item, station: 'accept', decision: 'accept', by: 'maintainer', at: at(minutes) });
const byStandIn = (item, minutes, rule = 1, count = 1) => ev('decided', {
  item, station: 'accept', decision: 'accept', by: 'clean-accepts', rule, count, comment: 900 + item, text: 'Accepted for you', at: at(minutes),
});
const figures = (list) => {
  const read = report.readEvents(list.map((e) => JSON.stringify(e)).join('\n') + '\n', { process: proc });
  return { read, fig: report.figures({ facts: report.itemFacts(read.events), weighed: report.weigh(read.events, null), weights: null, baseline: null, process: proc }) };
};
const block = (list) => {
  const { read, fig } = figures(list);
  const text = report.render({ figures: fig, readResult: read, lanes: { v6: 0 } });
  const lines = text.split('\n');
  const i = lines.indexOf('answered for you · last 7 days');
  return i < 0 ? null : lines.slice(i, lines.indexOf('', i));
};

test('AC11.1: a stand-in answer ends the question for the questions guard, a maintainer one after a hold counts', () => {
  const mixed = figures([planned(1), planned(2), land(1), land(2), held(1, 3), byMaintainer(1, 4), byStandIn(2, 4)]).fig;
  assert.strictEqual(mixed.guards.questions, 0.5);
  const both = figures([planned(1), planned(2), land(1), land(2), held(1, 3), byMaintainer(1, 4), held(2, 3), byMaintainer(2, 4)]).fig;
  assert.strictEqual(both.guards.questions, 1);
});

test('AC11.2: accepted without a change counts only the maintainer\'s acceptances', () => {
  const f = figures([planned(1), planned(2), land(1), land(2), byMaintainer(1, 4), byStandIn(2, 4)]).fig;
  assert.deepStrictEqual(f.guards.accepted, { withoutChange: 1, answered: 1, waiting: 0 });
});

test('AC11.2: an item only the stand-in answered is not an answered item', () => {
  const f = figures([planned(1), land(1), byStandIn(1, 4)]).fig;
  assert.deepStrictEqual(f.guards.accepted, { withoutChange: 0, answered: 0, waiting: 0 });
});

test('AC11.3: one line per answer in the last 7 days, newest first', () => {
  const lines = block([planned(1), planned(2), land(1), land(2), byStandIn(1, 10, 1, 1), byStandIn(2, 20, 1, 2)]);
  assert.deepStrictEqual(lines, [
    'answered for you · last 7 days',
    '  "Clean accepts", rule 1: 2 answers',
    '    2026-12-08 10:20  claude-tweaks #2  accept · answer 2 of the day',
    '    2026-12-08 10:10  claude-tweaks #1  accept · answer 1 of the day',
  ]);
});

test('AC11.3: no answers print none', () => {
  assert.deepStrictEqual(block([planned(1), land(1), byMaintainer(1, 4)]), ['answered for you · last 7 days', '  "Clean accepts": none']);
});

test('AC11.3: an answer 8 days old is left out, one 6 days old is kept', () => {
  const old = { ...byStandIn(1, 0), at: iso(T0 - 8 * DAY) };
  const recent = { ...byStandIn(2, 0), at: iso(T0 - 6 * DAY) };
  const lines = block([planned(1), planned(2), land(1), land(2), old, recent, ev('word', { repo: null, item: null, version: '6.200.0', knows: [], at: at(0) })]);
  assert.strictEqual(lines[1], '  "Clean accepts", rule 1: 1 answer');
  assert.strictEqual(lines.length, 3);
  assert.match(lines[2], /claude-tweaks #2/);
});

test('answers under two rule numbers get one heading each', () => {
  const lines = block([planned(1), planned(2), land(1), land(2), byStandIn(1, 10, 1, 1), byStandIn(2, 20, 2, 1)]);
  assert.deepStrictEqual(lines.filter((l) => l.startsWith('  "Clean')), ['  "Clean accepts", rule 2: 1 answer', '  "Clean accepts", rule 1: 1 answer']);
});

test('a stand-in this release does not know is headed by its own name, each (by, rule) under its own heading', () => {
  // readEvents closes the vocabulary of `by`, so the unknown name is put on the figures the way a later release's event would reach render
  const { read, fig } = figures([planned(1), planned(2), land(1), land(2), byStandIn(1, 10, 1, 1), byStandIn(2, 20, 1, 1)]);
  fig.guards.standIn = fig.guards.standIn.map((e) => (e.item === 2 ? { ...e, by: 'tidy-up' } : e));
  const text = report.render({ figures: fig, readResult: read, lanes: { v6: 0 } });
  const lines = text.split('\n');
  assert.deepStrictEqual(lines.filter((l) => l.startsWith('  "')), ['  "Clean accepts", rule 1: 1 answer', '  "tidy-up", rule 1: 1 answer']);
});

test('standInAnswers keeps only the decided events not given by the maintainer', () => {
  const { read } = figures([planned(1), land(1), byMaintainer(1, 4), byStandIn(1, 5)]);
  const got = report.standInAnswers(read.events, Date.parse(at(5)));
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].by, 'clean-accepts');
});

// ---- #6815: the deputy's answers ----
const byDeputy = (item, minutes, fields = {}) => ev('decided', {
  item, station: 'build', step: 'implement', decision: 'change', by: 'deputy', hold: 'ceiling', rule: 1, comment: 900 + item, text: 'Answered for you', failing: [], at: at(minutes), ...fields,
});

test('a deputy answer is listed under the deputy, rule 1, with its decision and its hold', () => {
  const lines = block([planned(1), planned(2), land(1), land(2), byDeputy(1, 10), byDeputy(2, 20, { decision: 'run-again', hold: 'no-ci-run' }), byStandIn(3, 15, 1, 4)]);
  assert.deepStrictEqual(lines, [
    'answered for you · last 7 days',
    '  "Clean accepts", rule 1: 1 answer',
    '    2026-12-08 10:15  claude-tweaks #3  accept · answer 4 of the day',
    '  "the deputy", rule 1: 2 answers',
    '    2026-12-08 10:20  claude-tweaks #2  run-again at a no-ci-run hold',
    '    2026-12-08 10:10  claude-tweaks #1  change at a ceiling hold',
  ]);
  assert.ok(!lines.some((l) => /answer \d+ of the day/.test(l) && /#[12] /.test(l)), 'a deputy row carries no daily count');
});

test('a deputy decided event with no hold prints without the text undefined', () => {
  const { hold: _hold, ...noHold } = byDeputy(1, 10);
  const lines = block([planned(1), land(1), noHold]);
  assert.strictEqual(lines[2], '    2026-12-08 10:10  claude-tweaks #1  change at a hold');
});

const DRAFT_OBJ = { rule: 1, outcome: 'drafted', cause: 'drafted', reading: null, points: 0.01, failing: [], draft: { answer: 'change', note: 'n', quotes: ['q'] } };
const draftedHold = (item, minutes, repo) => ev('held', { item, station: 'build', step: 'implement', reason: 'ceiling', text: 't', deputy: DRAFT_OBJ, at: at(minutes), ...(repo ? { repo } : {}) });
const used = (item, minutes, draftUse, decision = 'change') => ev('decided', { item, station: 'build', step: 'implement', decision, by: 'maintainer', draftUse, at: at(minutes) });
const outcome = (e, draftOutcome) => ({ ...e, draftOutcome });
const deputySection = (list) => {
  const { read, fig } = figures(list);
  const lines = report.render({ figures: fig, readResult: read, lanes: { v6: 0 } }).split('\n');
  const i = lines.indexOf('deputy · last 7 days');
  return lines.slice(i, lines.indexOf('', i)).map((l) => l.trim());
};

test('#6956 AC20.1 AC20.3 AC20.4: the drafts tally covers every event of the repository, landed on main counting as merged', () => {
  const old = (e) => ({ ...e, at: iso(T0 - 30 * DAY) });
  const lines = deputySection([
    old(draftedHold(1, 0)), old(used(1, 1, 'as-written')), old(outcome(land(1), 'merged')),
    draftedHold(2, 0), used(2, 1, 'edited'), outcome(ev('held', { item: 2, station: 'build', step: 'implement', reason: 'ceiling', text: 't', at: at(5) }), 'held-again'),
    draftedHold(3, 0), used(3, 1, 'as-written'), outcome(ev('stopped', { item: 3, reason: 'grant-removed', at: at(6) }), 'stopped'),
    draftedHold(4, 0), used(4, 1, 'as-written'),
    draftedHold(5, 0), used(5, 1, 'not-used', 'stop'),
    draftedHold(6, 0),
  ]);
  assert.ok(lines.includes('drafts in claude-tweaks'), lines.join('\n'));
  assert.ok(lines.includes('drafts: 6 · sent as written 3 · edited 1 · not used 1 · waiting 1'), lines.join('\n'));
  assert.ok(lines.includes('of the 4 sent: 1 merged · 1 held again · 1 stopped · 1 open'), lines.join('\n'));
});

test('#6956 AC20.1 AC20.3: two repositories print in repository order, each its own tally, the full name only where a short name is shared', () => {
  const inRepo = (repo, e) => ({ ...e, repo });
  const list = [
    draftedHold(1, 0, 'p/claude-tweaks'), inRepo('p/claude-tweaks', used(1, 1, 'as-written')),
    draftedHold(2, 0, 'o/claude-tweaks'), inRepo('o/claude-tweaks', used(2, 1, 'not-used', 'stop')),
    draftedHold(3, 0, 'a/alpha'), inRepo('a/alpha', used(3, 1, 'edited')), draftedHold(4, 0, 'a/alpha'),
  ];
  const lines = deputySection(list);
  const headings = lines.filter((l) => l.startsWith('drafts in '));
  assert.deepStrictEqual(headings, ['drafts in alpha', 'drafts in o/claude-tweaks', 'drafts in p/claude-tweaks'], lines.join('\n'));
  const tallies = lines.filter((l) => l.startsWith('drafts: '));
  assert.deepStrictEqual(tallies, [
    'drafts: 2 · sent as written 0 · edited 1 · not used 0 · waiting 1',
    'drafts: 1 · sent as written 0 · edited 0 · not used 1 · waiting 0',
    'drafts: 1 · sent as written 1 · edited 0 · not used 0 · waiting 0',
  ]);
  assert.deepStrictEqual(lines.filter((l) => l.startsWith('of the ')), [
    'of the 1 sent: 0 merged · 0 held again · 0 stopped · 1 open',
    'of the 0 sent: 0 merged · 0 held again · 0 stopped · 0 open',
    'of the 1 sent: 0 merged · 0 held again · 0 stopped · 1 open',
  ], lines.join('\n'));
});

test('#6956 AC20.2: a repository with no draft prints neither line', () => {
  const lines = deputySection([planned(1), land(1), byMaintainer(1, 4)]);
  assert.ok(!lines.some((l) => l.startsWith('drafts') || l.startsWith('of the ')), lines.join('\n'));
});
