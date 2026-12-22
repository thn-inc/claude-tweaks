'use strict';
// The stamp reader (#7009): both stamp shapes, the bar, and the one closed verdict rule every reader recomputes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { readText } = require('../../helpers/read-skill');
const { scratchDir, removeScratchDir } = require('../../helpers/tmp-dir');
const { parseProjectCard } = require('../../../plugin/bin/lib/engine/shapes.js');
const { matchesAny } = require('../../../plugin/bin/lib/engine/paths.js');
const { isSensitivePath } = require('../../../plugin/bin/lib/issues/blast-radius.js');
const { resolveBlastRadiusConfig } = require('../../../plugin/bin/lib/blast-radius-cli.js');
const { readStamps, readBar, judge, evaluateRoute, routeVerdict, ordinal } = require('../../../plugin/bin/lib/engine/stamps.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const BAR_TEXT = readText(path.join(ROOT, 'plugin/engine/bar.json'));
const BAR = readBar(BAR_TEXT).bar;
const COMMITTED = readText(path.join(ROOT, 'plugin/engine/scored.json'));
const RULE = { passes: 9, of: 12, fixed: '2026-12-11', beats: 'small', attempts: 3 };

const run = (passes, { of = 12, items = 'medium', date = '2026-12-12', points = 6.1 } = {}) => ({ date, items, of, passes, points });
const against = (passes, of = 12) => ({ route: 'small', hash: 'a'.repeat(64), passes, date: '2026-12-11', of, points: 3.7, median: 0.31, ceilings: 9 });
const entry = (passesList, opts = {}) => ({
  hash: opts.hash || 'b'.repeat(64),
  scored: [],
  files: {},
  runs: passesList.map((p) => run(p, opts)),
  against: 'against' in opts && opts.against === null ? null : against(opts.against === undefined ? 3 : opts.against, opts.againstOf),
  ...(opts.attempt ? { attempt: opts.attempt } : {}),
  ...(opts.verdict ? { verdict: opts.verdict } : {}),
});

// A v2 stamps object holding one medium entry; history.medium holds earlier entries.
function med(passesList, { against = 3, of = 12, items = 'medium', history = [] } = {}) {
  return { note: 'n', v: 2, routes: { medium: entry(passesList, { against, of, items }) }, history: { medium: history } };
}
const read = (obj) => readStamps(JSON.stringify(obj));
const barWith = (fields) => ({ ...BAR, medium: { ...BAR.medium, ...fields } });

test('AC1.1: runs of 10 and 9 against 3 are met', () => {
  assert.equal(routeVerdict(read(med([10, 9])), BAR, 'medium').verdict, 'met');
});

test('AC1.2: a third run adds a run and a third run of 8 turns it under its bar', () => {
  const v = routeVerdict(read(med([10, 9, 8])), BAR, 'medium');
  assert.equal(v.runs.length, 3);
  assert.equal(v.verdict, 'under its bar');
});

test('AC2.1: a first medium stamp with one run of 10 is incomplete; with 10 and 8 it is under its bar', () => {
  assert.equal(routeVerdict(read(med([10])), BAR, 'medium').verdict, 'incomplete');
  assert.equal(routeVerdict(read(med([10, 8])), BAR, 'medium').verdict, 'under its bar');
});

test('AC3.1: after a met stamp, a new entry with one run that beats the comparison by more than the earlier spread is met', () => {
  const metBefore = entry([10, 9], { hash: 'c'.repeat(64) });
  assert.equal(routeVerdict(read(med([9], { history: [metBefore] })), BAR, 'medium').verdict, 'met');
  assert.equal(routeVerdict(read(med([4], { history: [metBefore] })), BAR, 'medium').verdict, 'under its bar');
});

test('AC3.1: one run that beats the comparison by no more than the earlier spread is under its bar', () => {
  const metBefore = entry([10, 9], { hash: 'c'.repeat(64) });
  const ev = evaluateRoute(read(med([9], { against: 8, history: [metBefore] })), BAR, 'medium');
  assert.equal(ev.spread, 1);
  assert.deepEqual(ev.beats, [1]);
  assert.equal(ev.verdict, 'under its bar');
});

test('AC5.1: runs of 10 and 9 against a small run of 9 are under its bar', () => {
  assert.equal(routeVerdict(read(med([10, 9], { against: 9 })), BAR, 'medium').verdict, 'under its bar');
  const j = judge({ route: 'medium', runs: [run(10), run(9)], against: against(9), rule: RULE, needs: 2, priorSpread: null });
  assert.equal(j.verdict, 'under its bar');
  assert.deepEqual(j.beats, [1, 0]);
  assert.equal(j.spread, 1);
  assert.deepEqual(j.misses, []);
});

// The committed stamp is either today's v 1 form or a v 2 form the tool wrote; each shape is checked in full.
test('AC10.1: the committed plugin/engine/scored.json reads through readStamps', () => {
  const s = readStamps(COMMITTED);
  assert.equal(s.ok, true);
  const raw = JSON.parse(COMMITTED);
  if (s.v === 1) {
    assert.deepEqual(s.routes.small, { hash: raw.hash, scored: raw.scored, legacy: true, runs: [{ date: raw.date, items: 'small', of: raw.items, passes: null, points: null }] });
    assert.deepEqual(s.history, {});
    assert.deepEqual(readStamps(JSON.stringify({ ...raw, v: 1 })), s);
  } else {
    assert.equal(s.v, 2);
    assert.equal(raw.v, 2);
    assert.equal('hash' in raw, false);
    assert.deepEqual(s.routes, raw.routes);
    assert.deepEqual(s.history, 'history' in raw ? raw.history : {});
    assert.equal(typeof s.routes.small.hash, 'string');
  }
});

test('AC11.1: routeVerdict on the committed stamp: none for a route with no stamp, else a verdict of that stamp', () => {
  const s = readStamps(COMMITTED);
  // the maintainer's next score rewrites the file, so this holds for a committed medium stamp and for none
  const medium = routeVerdict(s, BAR, 'medium');
  if (s.routes.medium === undefined) assert.equal(medium.verdict, 'none');
  else {
    assert.ok(['met', 'under its bar', 'incomplete'].includes(medium.verdict), medium.verdict);
    assert.equal(medium.short, s.routes.medium.hash.slice(0, 7));
  }
  const small = routeVerdict(s, BAR, 'small');
  assert.equal(small.verdict, null);
  const raw = JSON.parse(COMMITTED);
  const smallHash = s.v === 1 ? raw.hash : raw.routes.small.hash;
  assert.equal(small.short, smallHash.slice(0, 7));
});

test('AC13.1: a stored verdict of met whose runs miss the bar gives under its bar', () => {
  const s = med([10, 8]);
  s.routes.medium.verdict = 'met';
  s.routes.medium.spread = 0;
  assert.equal(routeVerdict(read(s), BAR, 'medium').verdict, 'under its bar');
});

test('AC13.2: raising passes in a bar fixture turns a met stamp under its bar', () => {
  const s = read(med([10, 9]));
  assert.equal(routeVerdict(s, BAR, 'medium').verdict, 'met');
  const v = routeVerdict(s, barWith({ passes: 10 }), 'medium');
  assert.equal(v.verdict, 'under its bar');
  assert.deepEqual(evaluateRoute(s, barWith({ passes: 10 }), 'medium').misses, [2]);
});

test('AC14.1: a stamp with v 3 gives readStamps ok false and routeVerdict none', () => {
  const v3 = readStamps(JSON.stringify({ ...med([10, 9]), v: 3 }));
  assert.equal(v3.ok, false);
  assert.equal(typeof v3.error, 'string');
  for (const text of [JSON.stringify({ ...med([10, 9]), v: 3 }), 'not json {', '{}', '', 'null', '[]', '7']) {
    const s = readStamps(text);
    assert.equal(s.ok, false, text);
    let v;
    assert.doesNotThrow(() => { v = routeVerdict(s, BAR, 'medium'); });
    assert.deepEqual(v, { verdict: 'none', short: null, runs: [], reason: null });
  }
});

test('a medium stamp with no small run on the medium items is under its bar', () => {
  const v = routeVerdict(read(med([10, 9], { against: null })), BAR, 'medium');
  assert.equal(v.verdict, 'under its bar');
  assert.equal(v.reason, 'the small route has not been scored on the medium items');
  const j = judge({ route: 'medium', runs: [run(10), run(9)], against: undefined, rule: RULE, needs: 2, priorSpread: null });
  assert.equal(j.reason, 'the small route has not been scored on the medium items');
});

test('a run of 11 items is under its bar', () => {
  const v = routeVerdict(read(med([10, 9], { of: 11 })), BAR, 'medium');
  assert.equal(v.verdict, 'under its bar');
  assert.equal(v.reason, 'a run of 11 items, the bar counts 12');
});

test('a medium run on the small items is under its bar', () => {
  const v = routeVerdict(read(med([10, 9], { items: 'small' })), BAR, 'medium');
  assert.equal(v.verdict, 'under its bar');
  assert.equal(v.reason, 'a run on the small items, the bar counts medium items');
});

test('one run on a first entry is incomplete whatever it passes', () => {
  assert.equal(routeVerdict(read(med([2])), BAR, 'medium').verdict, 'incomplete');
});

test('readStamps accepts a v2 stamp whose against carries the frozen fields', () => {
  const s = read(med([10, 9]));
  assert.equal(s.ok, true);
  assert.equal(s.v, 2);
  assert.deepEqual(s.routes.medium.against, against(3));
  assert.deepEqual(s.history, { medium: [] });
});

test('readStamps rejects a malformed run', () => {
  const cases = {
    'passes missing': (s) => { delete s.routes.medium.runs[0].passes; },
    'of 0': (s) => { s.routes.medium.runs[0].of = 0; },
    'passes null off a legacy entry': (s) => { s.routes.medium.runs[0].passes = null; },
    'a bad date': (s) => { s.routes.medium.runs[0].date = '12/12/2026'; },
    'runs not an array': (s) => { s.routes.medium.runs = {}; },
    'history.medium not an array': (s) => { s.history.medium = {}; },
    'hash not a string': (s) => { s.routes.medium.hash = 7; },
    'a non-string scored entry': (s) => { s.routes.medium.scored = [7]; },
    'against passes not an integer': (s) => { s.routes.medium.against.passes = '3'; },
    'attempt 0': (s) => { s.routes.medium.attempt = 0; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const s = med([10, 9]);
    mutate(s);
    let r;
    assert.doesNotThrow(() => { r = read(s); }, name);
    assert.equal(r.ok, false, name);
  }
});

test('readBar reads plugin/engine/bar.json', () => {
  assert.deepEqual(readBar(BAR_TEXT), { ok: true, bar: { v: 1, medium: RULE } });
  assert.equal(BAR_TEXT, JSON.stringify({ v: 1, medium: RULE }, null, 2) + '\n');
  assert.equal(readBar(JSON.stringify({ v: 1, medium: { ...RULE, passes: 13 } })).ok, false);
  const noAttempts = { ...RULE };
  delete noAttempts.attempts;
  assert.equal(readBar(JSON.stringify({ v: 1, medium: noAttempts })).ok, false);
  for (const text of ['nope', '{}', JSON.stringify({ v: 2, medium: RULE }), JSON.stringify({ v: 1, medium: { ...RULE, fixed: 'soon' } })]) {
    assert.equal(readBar(text).ok, false, text);
  }
});

// The merge-sensitive-paths value, read through the resolver the way scored-stamp.test.js reads it.
function readSensitive() {
  const policy = path.join(ROOT, '.claude-tweaks', 'policy.yml');
  const tmpHome = scratchDir('stamps-home-');
  try {
    return resolveBlastRadiusConfig({
      git: () => ROOT + '\n',
      readFile: (p) => (p.endsWith(path.join('.claude-tweaks', 'policy.yml')) ? readText(policy) : null),
      runDir: null,
      env: { HOME: tmpHome },
      homeDir: tmpHome,
    }).mergeSensitivePaths;
  } finally {
    removeScratchDir(tmpHome);
  }
}

test('AC18.1: plugin/engine/bar.json and plugin/engine/scored.json are matched by both guarded lists', () => {
  const card = parseProjectCard(readText(path.join(ROOT, '.claude-tweaks', 'project-card.yml')));
  const sensitive = readSensitive();
  for (const p of ['plugin/engine/bar.json', 'plugin/engine/scored.json']) {
    assert.ok(isSensitivePath(p, sensitive), p);
    assert.ok(matchesAny(p, card.guarded), p);
  }
});

test('everMet is recomputed against the bar given, never latched', () => {
  const s = read({ note: 'n', v: 2, routes: {}, history: { medium: [entry([10, 9], { verdict: 'met' })] } });
  const now = evaluateRoute(s, BAR, 'medium');
  assert.equal(now.verdict, 'none');
  assert.equal(now.everMet, true);
  assert.equal(now.needsNext, 1);
  const raised = evaluateRoute(s, barWith({ passes: 10 }), 'medium');
  assert.equal(raised.everMet, false);
  assert.equal(raised.needsNext, 2);
});

test('a current entry that is met: needs stays 2, needsNext is 1', () => {
  const ev = evaluateRoute(read(med([10, 9])), BAR, 'medium');
  assert.equal(ev.verdict, 'met');
  assert.equal(ev.everMet, true);
  assert.equal(ev.needs, 2);
  assert.equal(ev.needsNext, 1);
});

test('a route named like an inherited object key never throws', () => {
  for (const route of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    for (const s of [read(med([10, 9])), readStamps(COMMITTED)]) {
      let v;
      let ev;
      assert.doesNotThrow(() => { v = routeVerdict(s, BAR, route); }, route);
      assert.deepEqual(v, { verdict: 'none', short: null, runs: [], reason: null }, route);
      assert.doesNotThrow(() => { ev = evaluateRoute(s, BAR, route); }, route);
      assert.equal(ev.entry, null, route);
      assert.equal(ev.verdict, null, route);
      assert.equal(evaluateRoute(s, { ...BAR, [route]: RULE }, route).verdict, 'none', route);
    }
  }
});

test('evaluateRoute counts attempts', () => {
  const s = read({ note: 'n', v: 2, routes: {}, history: { medium: [entry([10, 8], { attempt: 1 }), entry([7, 9], { attempt: 2 })] } });
  const ev = evaluateRoute(s, BAR, 'medium');
  assert.equal(ev.attempts, 2);
  assert.equal(ev.everMet, false);
  assert.equal(ev.needsNext, 2);
  assert.equal(ev.entry, null);
});

test('evaluateRoute gives verdict null for a route with no rule in the bar', () => {
  const s = readStamps(COMMITTED);
  const ev = evaluateRoute(s, BAR, 'small');
  assert.equal(ev.verdict, null);
  assert.equal(ev.entry, s.routes.small);
  assert.equal(evaluateRoute(read(med([10, 9])), null, 'medium').verdict, null);
});

test('ordinal names the third to tenth run and numerals past it', () => {
  assert.equal(ordinal(3), 'third');
  assert.equal(ordinal(4), 'fourth');
  assert.equal(ordinal(10), 'tenth');
  assert.equal(ordinal(11), '11th');
  assert.equal(ordinal(21), '21st');
  assert.equal(ordinal(22), '22nd');
  assert.equal(ordinal(23), '23rd');
  assert.equal(ordinal(112), '112th');
});

test('beatsMet is true only when every run beats the comparison by more than the spread', () => {
  assert.equal(evaluateRoute(read(med([10, 9])), BAR, 'medium').beatsMet, true);
  assert.equal(evaluateRoute(read(med([10, 9], { against: 9 })), BAR, 'medium').beatsMet, false);
  const metBefore = entry([10, 9], { hash: 'c'.repeat(64) });
  assert.equal(evaluateRoute(read(med([9], { history: [metBefore] })), BAR, 'medium').beatsMet, true);
  assert.equal(evaluateRoute(read(med([9], { against: 8, history: [metBefore] })), BAR, 'medium').beatsMet, false);
});

test('beatsMet is false when it cannot be judged', () => {
  assert.equal(evaluateRoute(read(med([10])), BAR, 'medium').beatsMet, false);
  assert.equal(evaluateRoute(read(med([10, 9], { against: null })), BAR, 'medium').beatsMet, false);
  assert.equal(evaluateRoute(read(med([10, 9])), null, 'medium').beatsMet, false);
  assert.equal(evaluateRoute(read({ v: 2, routes: {}, history: {} }), BAR, 'medium').beatsMet, false);
});
