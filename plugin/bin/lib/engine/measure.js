'use strict';
// The stand-ins measure (#6814): what Clean accepts' switch-on changed, worked out from the events alone.
// It reads the facts and the per-event weights the report already holds (`report.itemFacts`, `report.weigh`) and
// writes nothing. Points come in through `weighed` only; `isLand`, `isCall` (a deputy call, #6815) and `timeSplit` are
// handed in, so this module requires only ./files and ./shapes, and never report.js.
const files = require('./files');
const shapes = require('./shapes');

const DAY_MS = 86400000;
const WINDOW = 30;
const READING_SIZES = shapes.MEASURE_READINGS;

// A held reason to its kind key. `accept` is a marker: the question block of the `held` event picks the key.
const KIND_OF = Object.freeze({
  accept: 'accept',
  'no-merge-grant': 'merge-no-grant',
  'guarded-file': 'merge-guarded',
  'screen-path': 'merge-guarded',
  'findings-over-limit': 'hold',
  'third-trip-back': 'hold',
  gap: 'hold',
  ceiling: 'hold',
  'no-valid-card': 'hold',
  'diff-too-large': 'hold',
  'no-ci-run': 'hold',
});
const KIND_ORDER = Object.freeze(['accept-marked', 'accept-unmarked', 'accept-no-mark', 'merge-no-grant', 'merge-guarded', 'hold', 'unknown']);
const KIND_LABEL = Object.freeze({
  'accept-marked': 'acceptances, needs no reading',
  'accept-unmarked': 'acceptances, needs reading',
  'accept-no-mark': 'acceptances, not marked',
  'merge-no-grant': 'merges with no or an old grant',
  'merge-guarded': 'merges of a guarded file or screen path',
  hold: 'holds on the way to Merge',
  unknown: 'questions of no recorded kind',
});
const CAUSES = Object.freeze(['change-at-hold', 'after-acceptance', 'deputy-calls', 'deputy-trips', 'rest']);
const CAUSE_LABEL = Object.freeze({
  'change-at-hold': 'trips after a Change of yours at a hold',
  'after-acceptance': 'trips after an overrule or a take-out',
  'deputy-calls': "the deputy's own calls",
  'deputy-trips': "trips the deputy's answers started",
  rest: 'the rest',
});
const ANSWER_BY = Object.freeze({ maintainer: 'you', 'clean-accepts': 'Clean accepts', deputy: 'the deputy' });

const ms = (e) => Date.parse(e.at);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const dateOf = (t) => new Date(t).toISOString().slice(0, 10);

function kindOf(held) {
  const reason = held.reason;
  if (typeof reason !== 'string' || !Object.hasOwn(KIND_OF, reason)) return 'unknown';
  if (KIND_OF[reason] !== 'accept') return KIND_OF[reason];
  if (!isObject(held.question)) return 'accept-no-mark';
  if (held.question.needsReading === false) return 'accept-marked';
  if (held.question.needsReading === true) return 'accept-unmarked';
  return 'unknown'; // neither true nor false: unreachable for a valid event (QUESTION_REQUIRED needs a boolean)
}

// Kind keys, largest count first, ties in KIND_ORDER order. `questions` holds non-zero keys only.
function kindsLargestFirst(questions) {
  return Object.keys(questions || {})
    .filter((k) => questions[k] > 0)
    .sort((a, b) => (questions[b] - questions[a]) || (KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b)));
}

const isSetting = (e, repo) => e.kind === 'decided' && (e.item === null || e.item === undefined) && e.repo === repo
  && e.decision === 'set' && e.setting === 'clean-accepts' && typeof e.value === 'string';

const isCountMark = (e, repo) => e.kind === 'decided' && (e.item === null || e.item === undefined) && e.repo === repo
  && e.decision === 'set' && e.setting === 'count-mark';

// The mark in force (#6953): the newest count-mark set event of the repository, ties by array order as switchOnOf sorts;
// null when there is none, it is not `here`, its time is not an ISO time, or it names no settings comment.
function markOf(events, repo) {
  const sets = events.map((e, i) => ({ e, i })).filter(({ e }) => isCountMark(e, repo))
    .sort((a, b) => (ms(a.e) - ms(b.e)) || (a.i - b.i));
  const newest = sets.length === 0 ? null : sets[sets.length - 1].e;
  if (!newest || newest.value !== 'here' || !shapes.isIsoTime(newest.markedAt)
    || !Number.isInteger(newest.settingsComment)) return null;
  return { markedAt: newest.markedAt, settingsComment: newest.settingsComment };
}

// The repositories with a count mark in force (#6953), sorted by slug.
function markedReposOf(events) {
  const repos = new Set(events.filter((e) => typeof e.repo === 'string' && isCountMark(e, e.repo)).map((e) => e.repo));
  return [...repos].sort().filter((repo) => markOf(events, repo));
}

// The earliest `on rule {n}` set event of the repository, and every later change of the setting.
function switchOnOf(events, repo) {
  const sets = events.map((e, i) => ({ e, i })).filter(({ e }) => isSetting(e, repo))
    .sort((a, b) => (ms(a.e) - ms(b.e)) || (a.i - b.i)).map(({ e }) => e);
  const first = sets.find((e) => e.value.startsWith('on rule '));
  if (!first) return null;
  const changes = sets.slice(sets.indexOf(first) + 1).map((e) => ({ at: e.at, value: e.value }));
  const rule = Number(first.value.slice(8));
  return { at: first.at, rule: Number.isInteger(rule) && rule > 0 ? rule : null, changes };
}

const sum = (obj) => Object.values(obj).reduce((a, b) => a + b, 0);
const spendKeys = () => Object.fromEntries(CAUSES.map((c) => [c, 0]));

// One record per loop item: its land time, worker events with their cause, decided list, Accept questions, end.
// `isCall` says whether an event is one of the deputy's own calls (report.js hands deputy-day's in).
function recordOf(fact, { isLand, isCall, valueOf }) {
  const evs = fact.events;
  const landEvent = evs.find(isLand);
  const decided = [];
  const workers = [];
  const accepts = [];
  const questions = [];
  let last = null;
  let end = null;
  for (const e of evs) {
    if (e.kind === 'decided') {
      decided.push(e);
      last = e;
      if (e.decision === 'take-out' && end === null) end = ms(e);
      // the deputy's answer carries its call's worker block: that spend is the deputy's own
      if (isCall(e)) {
        const spent = valueOf(e);
        if (spent !== null) workers.push({ event: e, value: spent, cause: 'deputy-calls', at: ms(e) });
      }
      continue;
    }
    if (e.kind === 'held') {
      questions.push(e);
      if (e.reason === 'accept') accepts.push(e);
    }
    if (e.kind === 'stopped' && end === null) end = ms(e);
    const value = valueOf(e);
    if (value === null) continue;
    // The cause table in the spec's Technical Approach, keyed on the latest `decided` event before this one: a
    // Change of the maintainer's with no acceptance before it is `change-at-hold`; a Change or Take out of his after
    // an acceptance (whoever gave it) is `after-acceptance`; the deputy's own call is `deputy-calls` and any other worker
    // event after its newest answer is `deputy-trips`; everything else is `rest`, on purpose: no answer yet, Merge, Stop,
    // Accept, a Take out with no acceptance before it, and any answer by someone other than him or the deputy.
    let cause = 'rest';
    if (isCall(e)) cause = 'deputy-calls';
    else if (last && last.by === 'deputy') cause = 'deputy-trips';
    else if (last && last.by === 'maintainer') {
      const afterAcceptance = acceptSeenBefore(decided, last);
      if (last.decision === 'change') cause = afterAcceptance ? 'after-acceptance' : 'change-at-hold';
      else if (last.decision === 'take-out' && afterAcceptance) cause = 'after-acceptance';
    }
    workers.push({ event: e, value, cause, at: ms(e) });
  }
  return { fact, land: landEvent ? ms(landEvent) : null, decided, workers, accepts, questions, end };
}
// A `decided` `accept`, by any `by`, earlier in the item than `decision`.
function acceptSeenBefore(decided, decision) {
  const at = decided.indexOf(decision);
  return decided.slice(0, at).some((d) => d.decision === 'accept');
}

function spendOf(records) {
  const out = spendKeys();
  for (const r of records) for (const w of r.workers) out[w.cause] += w.value;
  return out;
}

function questionsOf(records) {
  const counts = Object.fromEntries(KIND_ORDER.map((k) => [k, 0]));
  for (const r of records) for (const h of r.questions) counts[kindOf(h)] += 1;
  return Object.fromEntries(KIND_ORDER.filter((k) => counts[k] > 0).map((k) => [k, counts[k]]));
}

function answersOf(records) {
  const out = {};
  for (const r of records) {
    for (const d of r.decided) {
      if (d.item === null || d.item === undefined) continue; // a setting is no answer
      out[d.by] = (out[d.by] || 0) + 1;
    }
  }
  return out;
}

function overruledOf(records) {
  let n = 0;
  for (const r of records) {
    r.decided.forEach((d, i) => {
      if (d.decision !== 'accept' || d.by !== 'clean-accepts') return;
      if (r.decided.slice(i + 1).some((x) => x.by === 'maintainer' && (x.decision === 'change' || x.decision === 'take-out'))) n += 1;
    });
  }
  return n;
}

function markedOf(records) {
  const out = { asked: 0, marked: 0, acceptedClean: 0, notMarked: 0 };
  for (const r of records) {
    for (const h of r.accepts) {
      if (!isObject(h.question)) continue;
      out.asked += 1;
      if (h.question.needsReading === true) out.notMarked += 1;
      if (h.question.needsReading !== false) continue;
      out.marked += 1;
      const i = r.decided.findIndex((d) => d.decision === 'accept' && d.by === 'maintainer');
      if (i !== -1 && !r.decided.slice(0, i).some((d) => d.decision === 'change')) out.acceptedClean += 1;
    }
  }
  return out;
}

const hasStandIn = (r) => r.accepts.some((h) => isObject(h.question) && typeof h.question.standIn === 'string')
  || r.decided.some((d) => d.decision === 'accept' && d.by === 'clean-accepts');

function finalityOf(records, now) {
  const accepted = records.map((r) => r.decided.filter((d) => d.decision === 'accept').map(ms));
  const missing = accepted.filter((a) => a.length === 0).length;
  if (missing > 0 || records.length === 0) return { final: false, notAccepted: missing };
  const finalAt = Math.max(...accepted.flat()) + 7 * DAY_MS;
  return { final: now >= finalAt, notAccepted: 0, finalOn: dateOf(finalAt) };
}

// Over the loop items' answers only: a named item's answer stays apart, as everywhere in the measure.
function answerToEffectOf(events, repo, switchOn, loopItems) {
  const from = Date.parse(switchOn.at);
  const gaps = events.filter((e) => e.kind === 'decided' && e.repo === repo && ms(e) >= from && e.by === 'maintainer'
    && loopItems.has(e.item) && typeof e.answeredAt === 'string')
    .map((e) => ms(e) - Date.parse(e.answeredAt)).filter((g) => Number.isFinite(g)).sort((a, b) => a - b);
  if (gaps.length === 0) return { count: 0, medianMs: null, mostMs: null };
  const mid = gaps.length >> 1;
  const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  return { count: gaps.length, medianMs: Math.round(median), mostMs: gaps[gaps.length - 1] };
}

function readings({ facts, weighed, repo, switchOn, now, isLand, isCall = () => false, timeSplit }) {
  const nowMs = files.msOf(now);
  const perEvent = weighed.perEvent;
  const rows = [...perEvent.values()];
  const unit = rows.some((r) => r.points !== null && r.points !== undefined) ? 'points' : 'tokens';
  const valueOf = (e) => {
    const row = perEvent.get(e);
    if (!row) return null;
    return (unit === 'points' ? row.points : row.tokens) ?? 0;
  };
  const items = [...facts.items.values()].filter((f) => f.mode === 'loop' && f.takenAt !== null && f.repo === repo);
  const records = items.map((f) => recordOf(f, { isLand, isCall, valueOf }));
  const landed = records.map((r, i) => ({ r, i })).filter(({ r }) => r.land !== null)
    .sort((a, b) => (a.r.land - b.r.land) || (a.i - b.i)).map(({ r }) => r);
  const switchMs = Date.parse(switchOn.at);

  const after = landed.filter((r) => r.land >= switchMs);
  const counted = [];
  let leftOut = 0;
  let pending = 0;
  // An item with no Accept question yet is pending, not left out: the question is asked after the merge, so every
  // item passes through this state, and nothing yet shows whether the engine that took it reads stand-ins. It joins
  // `counted` or `leftOut` once its question is asked; the block prints the pending count meanwhile.
  for (const r of after) {
    if (hasStandIn(r)) counted.push(r);
    else if (r.accepts.length > 0) leftOut += 1;
    else pending += 1;
  }
  const beforeItems = landed.filter((r) => r.land < switchMs).slice(-WINDOW);

  const stoppedIn = (inside, taken) => records.filter((r) => !taken.has(r) && r.end !== null && inside(r.end));
  // `elsewhere` holds items whose spend another span already counts: a before item taken out or stopped after the
  // switch-on stays in the before span only, so no item's spend is in both.
  const spanSpend = (merged, inside, elsewhere = []) => {
    const taken = new Set([...merged, ...elsewhere]);
    const spend = spendOf([...merged, ...stoppedIn(inside, taken)]);
    const total = sum(spend);
    return { spend, total, perMerged: merged.length === 0 ? null : total / merged.length };
  };
  const waitingOf = (start, end) => {
    const split = timeSplit(facts.events, start, end);
    return split && split.waitingForYou !== undefined ? split.waitingForYou : null;
  };

  let before;
  if (beforeItems.length === 0) {
    before = { merged: 0, questions: {}, perItem: null, spend: spendKeys(), perMerged: null, waitingForYou: null };
  } else {
    const start = beforeItems[0].land;
    const s = spanSpend(beforeItems, (t) => t >= start && t < switchMs);
    const q = questionsOf(beforeItems);
    before = {
      merged: beforeItems.length, questions: q, perItem: sum(q) / beforeItems.length,
      spend: s.spend, perMerged: s.perMerged, waitingForYou: waitingOf(start, switchMs),
    };
  }
  const bound = before.perMerged === null ? null : before.perMerged * 1.1;

  const readingList = [];
  for (const size of READING_SIZES) {
    if (counted.length < size) break;
    const its = counted.slice(0, size);
    const end = its[size - 1].land;
    const s = spanSpend(its, (t) => t >= switchMs && t <= end, beforeItems);
    const q = questionsOf(its);
    const fin = finalityOf(its, nowMs);
    readingList.push({
      reading: size, merged: size, final: fin.final, ...(fin.finalOn ? { finalOn: fin.finalOn } : {}), notAccepted: fin.notAccepted,
      questions: q, perItem: sum(q) / size, answers: answersOf(its), overruled: overruledOf(its),
      spend: s.spend, spendTotal: s.total, perMerged: s.perMerged, bound, overBound: bound !== null && s.perMerged > bound,
      waitingForYou: waitingOf(switchMs, end), marked: markedOf(its), before,
    });
  }

  // `measured` and `counted` events are the engine's own publication and never move the 7 dates, as they never move the period's now
  const newest = facts.events.reduce((m, e) => (e.kind === 'measured' || e.kind === 'counted' ? m : Math.max(m, ms(e))), -Infinity);
  const perDay = [];
  if (Number.isFinite(newest)) {
    for (let i = 6; i >= 0; i--) {
      const date = dateOf(newest - i * DAY_MS);
      let spend = 0;
      let mergedCount = 0;
      for (const r of records) {
        for (const w of r.workers) if (dateOf(w.at) === date) spend += w.value;
        if (r.land !== null && dateOf(r.land) === date) mergedCount += 1;
      }
      perDay.push({ date, spend, merged: mergedCount });
    }
  }

  return {
    unit, merged: counted.length, pending, before, readings: readingList, leftOut, perDay,
    marked: markedOf(counted), answerToEffect: answerToEffectOf(facts.events, repo, switchOn, new Set(items.map((f) => f.number))),
  };
}

// The loop items of the repository merged at or after the mark, and every question they were asked, whenever asked.
function countSince({ facts, repo, mark, isLand }) {
  const from = Date.parse(mark.markedAt);
  const kept = [...facts.items.values()].filter((f) => f.mode === 'loop' && f.takenAt !== null && f.repo === repo)
    // a count reads no deputy call and no spend, so recordOf's isCall and valueOf answer nothing
    .map((f) => recordOf(f, { isLand, isCall: () => false, valueOf: () => null }))
    .filter((r) => r.land !== null && r.land >= from);
  return { merged: kept.length, questions: questionsOf(kept) };
}

function countedEvent(repo, mark, count) {
  return {
    kind: 'counted', repo, item: null, markedAt: mark.markedAt, settingsComment: mark.settingsComment,
    merged: count.merged, questions: count.questions,
  };
}

function measuredEvent(repo, result, reading, switchOn) {
  const body = {
    kind: 'measured', repo, item: null, reading: reading.reading, final: reading.final, merged: reading.merged,
    switchedOn: switchOn.at, unit: result.unit, questions: reading.questions, answers: reading.answers,
    overruled: reading.overruled, spend: reading.spend,
    before: { merged: reading.before.merged, questions: reading.before.questions, spend: reading.before.spend },
    marked: reading.marked,
  };
  const effect = {};
  for (const [k, v] of Object.entries(result.answerToEffect)) if (v !== null && v !== undefined) effect[k] = v;
  body.answerToEffect = effect;
  if (reading.waitingForYou !== null && reading.waitingForYou !== undefined) body.waitingForYou = reading.waitingForYou;
  body.perDay = result.perDay;
  body.leftOut = result.leftOut;
  if (reading.finalOn) body.finalOn = reading.finalOn;
  return body;
}

module.exports = {
  READING_SIZES, KIND_OF, KIND_ORDER, KIND_LABEL, CAUSE_LABEL, CAUSES, ANSWER_BY, kindsLargestFirst, switchOnOf, readings, measuredEvent,
  markOf, markedReposOf, countSince, countedEvent,
};
