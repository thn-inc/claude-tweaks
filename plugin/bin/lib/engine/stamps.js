'use strict';
// The stamp reader (#7009): plugin/engine/scored.json holds one stamp for each route (v 2) or today's one stamp (v 1), and
// plugin/engine/bar.json the bar a route's stamp meets or misses. Pure and shipped: no file IO, nothing from tools/.
// The verdict is recomputed by judge from the runs, the frozen comparison run (against) and the bar every time it is read;
// a stored verdict is never read, and "has this route ever met its bar" is recomputed against the bar given, never latched.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, min) => Number.isInteger(v) && v >= min;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');
const own = (o, key) => (isObj(o) && Object.hasOwn(o, key) ? o[key] : undefined);
const optional = (o, key, ok) => !(key in o) || ok(o[key]);
const numOrNull = (v) => v === null || isNum(v);

function parse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    return { ok: false, error: `does not parse: ${err.message}` };
  }
}

// A run: passes is null only on a legacy entry (a v 1 stamp counted no passes).
function runError(r, legacy) {
  if (!isObj(r)) return 'a run is not an object';
  if (typeof r.date !== 'string' || !DATE.test(r.date)) return 'a run has no YYYY-MM-DD date';
  if (typeof r.items !== 'string') return 'a run has no items';
  if (!isInt(r.of, 1)) return 'a run has no of of 1 or more';
  if (!(isInt(r.passes, 0) || (legacy && r.passes === null))) return 'a run has no passes';
  if (!('points' in r) || !numOrNull(r.points)) return 'a run has no points';
  const typed = optional(r, 'median', numOrNull) && optional(r, 'merged', (v) => isInt(v, 0))
    && optional(r, 'ceilings', (v) => isInt(v, 0)) && optional(r, 'cache', (v) => v === null || isInt(v, 0))
    && optional(r, 'pass', isStrings);
  return typed ? null : 'a run has a field of the wrong type';
}

// against: the comparison run frozen when the entry started — route, hash, passes, plus the run's own frozen fields.
function againstError(a) {
  if (a === null) return null;
  if (!isObj(a) || typeof a.route !== 'string' || typeof a.hash !== 'string' || !isInt(a.passes, 0)) return 'against has no route, hash or passes';
  const typed = optional(a, 'date', (v) => typeof v === 'string' && DATE.test(v)) && optional(a, 'of', (v) => isInt(v, 1))
    && optional(a, 'points', numOrNull) && optional(a, 'median', numOrNull) && optional(a, 'ceilings', (v) => isInt(v, 0));
  return typed ? null : 'against has a field of the wrong type';
}

function entryError(e) {
  if (!isObj(e)) return 'an entry is not an object';
  if (!optional(e, 'legacy', (v) => v === true)) return 'an entry has a legacy field other than true';
  const legacy = e.legacy === true;
  if (typeof e.hash !== 'string' || !isStrings(e.scored)) return 'an entry has no hash or scored list';
  if (!(legacy && !('files' in e)) && !(isObj(e.files) && Object.values(e.files).every((h) => typeof h === 'string'))) return 'an entry has no files';
  if (!Array.isArray(e.runs)) return 'an entry has no runs';
  for (const r of e.runs) {
    const err = runError(r, legacy);
    if (err) return err;
  }
  if (!optional(e, 'attempt', (v) => isInt(v, 1))) return 'an entry has an attempt that is not a whole number of 1 or more';
  if ('against' in e) {
    const err = againstError(e.against);
    if (err) return err;
  }
  if (!optional(e, 'verdict', (v) => typeof v === 'string') || !optional(e, 'spread', numOrNull)) return 'an entry has a verdict or spread of the wrong type';
  return null;
}

// text -> { ok: true, v, routes, history } | { ok: false, error }. A v 1 stamp (today's file carries no v field; v 1 is read too) reads as
// the small route's legacy entry.
function readStamps(text) {
  const p = parse(text);
  if (!p.ok) return p;
  const s = p.value;
  if (!isObj(s)) return { ok: false, error: 'the stamp is not an object' };
  if (!optional(s, 'note', (v) => typeof v === 'string')) return { ok: false, error: 'the note is not a string' };
  if (!('v' in s) || s.v === 1) {
    if (typeof s.hash !== 'string' || !isStrings(s.scored) || !isInt(s.items, 1) || typeof s.date !== 'string' || !DATE.test(s.date)) {
      return { ok: false, error: 'a v 1 stamp lacks hash, scored, items or date' };
    }
    const small = { hash: s.hash, scored: s.scored, legacy: true, runs: [{ date: s.date, items: 'small', of: s.items, passes: null, points: null }] };
    return { ok: true, v: 1, routes: { small }, history: {} };
  }
  if (s.v !== 2) return { ok: false, error: `stamp version ${JSON.stringify(s.v)} is not 1 or 2` };
  if (!isObj(s.routes)) return { ok: false, error: 'routes is not an object' };
  const history = 'history' in s ? s.history : {};
  if (!isObj(history)) return { ok: false, error: 'history is not an object' };
  for (const [route, e] of Object.entries(s.routes)) {
    const err = entryError(e);
    if (err) return { ok: false, error: `routes.${route}: ${err}` };
  }
  for (const [route, list] of Object.entries(history)) {
    if (!Array.isArray(list)) return { ok: false, error: `history.${route} is not an array` };
    for (const e of list) {
      const err = entryError(e);
      if (err) return { ok: false, error: `history.${route}: ${err}` };
    }
  }
  return { ok: true, v: 2, routes: s.routes, history };
}

// text -> { ok: true, bar } | { ok: false, error }. bar = { v: 1, [route]: { passes, of, fixed, beats, attempts } }.
function readBar(text) {
  const p = parse(text);
  if (!p.ok) return p;
  const b = p.value;
  if (!isObj(b) || b.v !== 1) return { ok: false, error: 'the bar is not a v 1 object' };
  for (const [route, r] of Object.entries(b)) {
    if (route === 'v') continue;
    const ok = isObj(r) && isInt(r.of, 1) && isInt(r.passes, 1) && r.passes <= r.of && typeof r.fixed === 'string' && DATE.test(r.fixed)
      && typeof r.beats === 'string' && r.beats !== '' && isInt(r.attempts, 1);
    if (!ok) return { ok: false, error: `the bar for the ${route} route lacks passes (1 to of), of, a YYYY-MM-DD fixed, beats or attempts` };
  }
  return { ok: true, bar: b };
}

// The one closed verdict rule. An entry is met when it keeps the runs it needs (two when no earlier stamp of the route met
// its bar, else one), every kept run passes at least rule.passes of rule.of, and every kept run beats against.passes by
// strictly more than the spread. The spread is the most minus the fewest passes among the kept runs when two or more are
// kept, else priorSpread, the spread of the route's last stamp that met. The checks run in this order, and the first that
// fails names the reason: no comparison run, a run on the wrong items, a run of the wrong count, then too few runs
// (incomplete), then no spread to compare with.
function judge({ route, runs, against, rule, needs, priorSpread }) {
  const misses = [];
  runs.forEach((r, i) => { if (!(r.passes >= rule.passes)) misses.push(i + 1); });
  const valid = isObj(against) && Number.isInteger(against.passes);
  const beats = valid ? runs.map((r) => r.passes - against.passes) : [];
  const passes = runs.map((r) => r.passes);
  const spread = runs.length >= 2 ? Math.max(...passes) - Math.min(...passes) : (priorSpread === undefined ? null : priorSpread);
  const beatsMet = valid && spread !== null && beats.length > 0 && beats.every((d) => d > spread);
  const out = (verdict, reason) => ({ verdict, spread, reason, misses, beats, beatsMet });
  if (!valid) return out('under its bar', `the ${rule.beats} route has not been scored on the ${route} items`);
  const offItems = runs.find((r) => r.items !== route);
  if (offItems) return out('under its bar', `a run on the ${offItems.items} items, the bar counts ${route} items`);
  const offCount = runs.find((r) => r.of !== rule.of);
  if (offCount) return out('under its bar', `a run of ${offCount.of} items, the bar counts ${rule.of}`);
  if (runs.length < needs) return out('incomplete', null);
  if (spread === null) return out('under its bar', 'no earlier spread to compare with');
  const met = misses.length === 0 && beatsMet;
  return out(met ? 'met' : 'under its bar', null);
}

// stamps: readStamps's result (or a v 2 stamps object); bar: readBar's .bar or null. Walks the route's history oldest first,
// then its current entry, judging each against this bar.
function evaluateRoute(stamps, bar, route) {
  const history = own(stamps && stamps.history, route) || [];
  const entry = own(stamps && stamps.routes, route) || null;
  const all = entry ? [...history, entry] : history;
  const attempts = all.filter((e) => Number.isInteger(e.attempt)).length;
  const rule = isObj(own(bar, route)) ? bar[route] : null;
  const blank = { spread: null, reason: null, misses: [], beats: [], beatsMet: false };
  if (!rule) return { verdict: null, ...blank, needs: 1, needsNext: 1, everMet: false, attempts, entry };
  let everMet = false;
  let priorSpread = null;
  const step = (e) => {
    const j = judge({ route, runs: e.runs, against: e.against, rule, needs: everMet ? 1 : 2, priorSpread });
    if (j.verdict === 'met') { everMet = true; priorSpread = j.spread; }
    return j;
  };
  history.forEach(step);
  // needs: the runs this entry must keep, as judged here, from the history alone. needsNext: the runs a new entry would
  // need after this one, since step() sets everMet when this entry itself met.
  const needs = everMet ? 1 : 2;
  const current = entry ? step(entry) : { verdict: 'none', ...blank };
  return { ...current, needs, needsNext: everMet ? 1 : 2, everMet, attempts, entry };
}

// The route's verdict as a later release's door reads it: an unreadable stamp or a missing route gives none.
function routeVerdict(stamps, bar, route) {
  const none = { verdict: 'none', short: null, runs: [], reason: null };
  if (!stamps || stamps.ok !== true || !own(stamps.routes, route)) return none;
  const ev = evaluateRoute(stamps, bar, route);
  return { verdict: ev.verdict, short: ev.entry.hash.slice(0, 7), runs: ev.entry.runs, reason: ev.reason };
}

const ORDINALS = ['zeroth', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

// n -> 'third', 'fourth', … 'tenth', then '11th', '21st', '22nd'.
function ordinal(n) {
  if (n >= 0 && n < ORDINALS.length) return ORDINALS[n];
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${n}${suffix}`;
}

module.exports = { readStamps, readBar, judge, evaluateRoute, routeVerdict, ordinal, isObj, own };
