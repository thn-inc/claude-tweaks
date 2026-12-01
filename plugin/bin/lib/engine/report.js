'use strict';
// The engine report's reader (#6394). It reads the engine's events.jsonl text, counts what it cannot use
// (malformed lines, unknown kinds) instead of dropping it silently, and works out each item's state and the
// report's period. It writes nothing. Points come only from `baseline.pointsOf`, never from here.
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const shapes = require('./shapes');
const baseline = require('./baseline');
const files = require('./files');

const DAY_MS = 24 * 60 * 60 * 1000;
const PERIOD_ITEMS = 20;
const PERIOD_DAYS = 28;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function readEvents(text, { process: proc } = {}) {
  const out = { events: [], malformed: [], unknown: [], read: 0 };
  for (const entry of shapes.parseEventLines(text)) {
    out.read += 1;
    if (entry.error !== undefined) {
      out.malformed.push({ line: entry.line, error: entry.error });
    } else if (!isObject(entry.event)) {
      out.malformed.push({ line: entry.line, error: `line ${entry.line} is not an event object` });
    } else if (typeof entry.event.kind === 'string' && !shapes.EVENT_KINDS.includes(entry.event.kind)) {
      out.unknown.push({ line: entry.line, kind: entry.event.kind });
    } else {
      const checked = shapes.validateEvent(entry.event, { process: proc });
      if (checked.ok && Number.isNaN(Date.parse(entry.event.at))) {
        out.malformed.push({ line: entry.line, error: 'at is not a date' });
      } else if (checked.ok) out.events.push({ ...entry.event, line: entry.line });
      else out.malformed.push({ line: entry.line, error: checked.errors.join('; ') });
    }
  }
  const time = (e) => Date.parse(e.at);
  out.events.sort((a, b) => (time(a) - time(b)) || (a.line - b.line));
  return out;
}

function itemFacts(events) {
  const items = new Map();
  let now = null;
  for (const e of events) {
    if (now === null || Date.parse(e.at) > Date.parse(now)) now = e.at;
    if (e.item === null || e.item === undefined) continue;
    const key = `${e.repo}#${e.item}`;
    if (!items.has(key)) {
      items.set(key, {
        key, repo: e.repo, number: e.item, mode: null, takenAt: null, inPeriod: false, merged: false,
        heldNow: false, waitingAccept: false, stopped: false, takenOut: false, events: [],
      });
    }
    const fact = items.get(key);
    fact.events.push(e);
    if (e.kind === 'planned' && fact.takenAt === null) {
      fact.takenAt = e.at;
      fact.mode = e.mode === 'loop' ? 'loop' : 'named';
    } else if (e.kind === 'finished' && e.station === 'merge' && e.step === 'land' && e.outcome === 'passed') {
      fact.merged = true;
    } else if (e.kind === 'held') {
      if (e.station === 'accept') fact.waitingAccept = true;
      else fact.heldNow = true;
    } else if (e.kind === 'decided' || e.kind === 'stopped') {
      fact.heldNow = false;
      fact.waitingAccept = false;
      if (e.kind === 'stopped' || e.decision === 'stop') fact.stopped = true;
      if (e.kind === 'decided' && e.decision === 'take-out') fact.takenOut = true;
    }
  }
  const taken = [...items.values()].filter((f) => f.takenAt !== null);
  const byTaken = (a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt);
  const loop = taken.filter((f) => f.mode === 'loop').sort(byTaken);
  const named = taken.filter((f) => f.mode === 'named').sort(byTaken);
  let period = null;
  if (loop.length > 0) {
    const start = loop[0].takenAt;
    const byDays = Date.parse(start) + PERIOD_DAYS * DAY_MS;
    const twentyFirst = loop.length > PERIOD_ITEMS ? Date.parse(loop[PERIOD_ITEMS].takenAt) : Infinity;
    const end = new Date(Math.min(byDays, twentyFirst)).toISOString();
    period = { start, end, firstDate: start.slice(0, 10) };
    loop.forEach((f, i) => { f.inPeriod = i < PERIOD_ITEMS && Date.parse(f.takenAt) < byDays; });
  }
  return { now, events, period, loop, named, loopKeys: new Set(loop.map((f) => f.key)), items };
}

// A worker block's tokens, keyed the way the weights are: by model family. `byModel` (full model ids) wins when it
// holds a key, else the block's alias model carries the block-level tokens.
function blockTokens(worker) {
  const out = {};
  const add = (id, tokens) => {
    const key = baseline.familyOf(id) || id;
    const t = out[key] || (out[key] = Object.fromEntries(shapes.TOKEN_KINDS.map((k) => [k, 0])));
    for (const k of shapes.TOKEN_KINDS) t[k] += (tokens && tokens[k]) || 0;
  };
  const by = worker.byModel;
  if (by !== null && typeof by === 'object' && !Array.isArray(by) && Object.keys(by).length > 0) {
    for (const id of Object.keys(by)) add(id, by[id]);
  } else add(worker.model, worker.tokens);
  return out;
}

// events -> { perEvent: Map<event, { points, tokens, byKind }>, unweighted: ['family/kind', ...] }. The points
// are `baseline.pointsOf`'s, called once on the whole block and once per token kind; nothing here multiplies by a weight.
function weigh(events, weights) {
  const perEvent = new Map();
  const unweighted = new Set();
  for (const e of events) {
    if (!e.worker) continue;
    const tokens = blockTokens(e.worker);
    const byKind = {};
    let total = 0;
    for (const kind of shapes.TOKEN_KINDS) {
      let sum = 0;
      for (const key of Object.keys(tokens)) sum += tokens[key][kind];
      total += sum;
      if (weights === null) byKind[kind] = sum;
      else {
        const one = {};
        for (const key of Object.keys(tokens)) one[key] = { ...Object.fromEntries(shapes.TOKEN_KINDS.map((k) => [k, 0])), [kind]: tokens[key][kind] };
        byKind[kind] = baseline.pointsOf(one, weights);
      }
    }
    if (weights !== null) {
      const weighted = baseline.weightedKeys(tokens, weights);
      for (const key of Object.keys(tokens)) {
        if (weighted.includes(key)) continue;
        for (const kind of shapes.TOKEN_KINDS) if (tokens[key][kind] > 0) unweighted.add(`${key}/${kind}`);
      }
    }
    perEvent.set(e, { points: weights === null ? null : baseline.pointsOf(tokens, weights), tokens: total, byKind });
  }
  return { perEvent, unweighted: [...unweighted].sort() };
}

function readJson(text, validate) {
  if (text === null) return { missing: true };
  let parsed;
  try { parsed = JSON.parse(text); } catch (err) { return { invalid: err.message }; }
  const checked = validate(parsed);
  return checked.ok ? { ok: parsed } : { invalid: checked.errors.join('; ') };
}

function readInputs(dir, { readText = files.readText } = {}) {
  return {
    eventsText: readText(path.join(dir, 'events.jsonl')) ?? '',
    weights: readJson(readText(path.join(dir, 'weights.json')), shapes.validateWeights),
    baseline: readJson(readText(path.join(dir, 'baseline.json')), baseline.validateBaseline),
  };
}

const TRIP_ORDER = ['tests-failed', 'ci-red', 'convention-not-read', 'finding', 'change', 'conflict'];
const QUESTION_ENDS = new Set(['decided', 'stopped']);
const WORK_ENDS = new Set(['finished', 'interrupted', 'sent-back', 'held', 'stopped']);
const TOKEN_WAITS = new Set(['tokens', 'no-allowance']);
const ms = (e) => Date.parse(e.at);
const stepOf = (e) => `${e.station}.${e.step}`;
const countBy = (list) => {
  const out = new Map();
  for (const k of list) out.set(k, (out.get(k) || 0) + 1);
  return out;
};

// The loop's time split (spec Gotchas): each moment from period start to now goes to the first class that holds.
function timeSplit(events, start, now) {
  const empty = { working: null, waitingForYou: null, waitingForTokens: null, paused: null, nothingToTake: null };
  if (start === null || now === null || now <= start) return empty;
  const spans = { paused: [], working: [], waitingForTokens: [], waitingForYou: [] };
  const sameItem = (a, b) => a.repo === b.repo && a.item === b.item;
  const nextAfter = (i, test) => {
    for (let j = i + 1; j < events.length; j++) if (test(events[j])) return ms(events[j]);
    return now;
  };
  events.forEach((e, i) => {
    if (e.kind === 'paused') spans.paused.push([ms(e), nextAfter(i, (x) => x.kind === 'resumed')]);
    else if (e.kind === 'started') spans.working.push([ms(e), nextAfter(i, (x) => sameItem(x, e) && WORK_ENDS.has(x.kind))]);
    else if (e.kind === 'held') spans.waitingForYou.push([ms(e), nextAfter(i, (x) => sameItem(x, e) && QUESTION_ENDS.has(x.kind))]);
    else if (e.kind === 'waiting' && TOKEN_WAITS.has(e.reason)) {
      const inScope = e.repo === null ? () => true
        : e.item === null ? (x) => x.repo === e.repo : (x) => sameItem(x, e);
      spans.waitingForTokens.push([ms(e), nextAfter(i, (x) => x.kind !== 'waiting' && inScope(x))]);
    }
  });
  const cuts = new Set([start, now]);
  for (const list of Object.values(spans)) {
    for (const [a, b] of list) for (const t of [a, b]) if (t > start && t < now) cuts.add(t);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const total = { paused: 0, working: 0, waitingForTokens: 0, waitingForYou: 0, nothingToTake: 0 };
  for (let i = 0; i + 1 < sorted.length; i++) {
    const [a, b] = [sorted[i], sorted[i + 1]];
    const holds = (name) => spans[name].some(([s, f]) => s <= a && f >= b);
    const cls = ['paused', 'working', 'waitingForTokens', 'waitingForYou'].find(holds) || 'nothingToTake';
    total[cls] += b - a;
  }
  const span = now - start;
  return Object.fromEntries(Object.keys(empty).map((k) => [k, Math.round((total[k] / span) * 100)]));
}

// figures({ facts, weighed, weights, baseline, process }): every number the report prints. `weights` and
// `baseline` are readInputs' tagged results. No text in it but the notices.
function figures({ facts, weighed, weights, baseline: base, process: proc }) {
  const w = weights && weights.ok ? weights.ok : null;
  const b = base && base.ok ? base.ok : null;
  const unit = w ? 'points' : 'tokens';
  const workers = shapes.workerSteps(proc);
  const valueOf = (e) => {
    const row = weighed.perEvent.get(e);
    return w ? row.points : row.tokens;
  };
  const workerEvents = (item) => item.events.filter((e) => weighed.perEvent.has(e));
  const totalOf = (item) => workerEvents(item).reduce((s, e) => s + valueOf(e), 0);
  const sum = (list) => list.reduce((s, x) => s + x, 0);

  const loop = facts.loop.filter((f) => f.inPeriod);
  const merged = loop.filter((f) => f.merged);
  const nowMs = facts.now === null ? null : Date.parse(facts.now);
  const period = facts.period;
  const startMs = period ? Date.parse(period.start) : null;
  const endMs = period ? Date.parse(period.end) : null;

  const plannedOf = (f) => f.events.find((e) => e.kind === 'planned');
  const loopPlans = loop.map(plannedOf);
  const firstModels = loopPlans.length ? loopPlans[0].models || {} : {};
  const header = {
    firstDate: period ? period.firstDate : null,
    taken: loop.length,
    day: period && nowMs !== null ? Math.min(PERIOD_DAYS, Math.floor((nowMs - startMs) / DAY_MS) + 1) : null,
    byRepo: [...countBy(loop.map((f) => f.repo.split('/').pop()))],
    merged: merged.length,
    waitingAccept: loop.filter((f) => f.waitingAccept).length,
    held: loop.filter((f) => f.heldNow).length,
    stopped: loop.filter((f) => f.stopped).length,
    takenOut: loop.filter((f) => f.takenOut).length,
    models: Object.entries(firstModels),
    modelsUnchanged: loopPlans.every((p) => isDeepStrictEqual(p.models || {}, firstModels)),
    weightsDate: w ? w.measured : null,
  };

  const median = baseline.median(merged.map(totalOf));
  const notices = [];
  if (!w) {
    notices.push(weights && weights.invalid !== undefined
      ? `weights.json is not valid (${weights.invalid}): tokens only` : 'no weights file: tokens only');
  }
  const tooFew = merged.length < baseline.THIN_BELOW;
  if (tooFew) notices.push('too few items to read the bar');
  if (b && b.thin) notices.push(`the baseline is thin: ${b.records.length} records; the bar is not readable`);
  const otherWeights = Boolean(w && b && b.weights !== w.measured);
  if (otherWeights) {
    notices.push(`the baseline was weighed with other weights (${b.weights} against ${w.measured}); the bar is not readable`);
  }
  const bar = b ? b.median / 5 : null;
  const readable = Boolean(w && b && !b.thin && !tooFew && !otherWeights);
  const verdictOf = (v) => (readable && v !== null ? (v <= bar ? 'met' : 'missed') : null);
  const measure = {
    median, unit,
    baseline: b ? { median: b.median, records: b.records.length, date: b.date, rule: b.rule } : null,
    bar, verdict: verdictOf(median), notices,
  };

  const loopEvents = loop.flatMap((f) => f.events);
  const loopWorker = loop.flatMap(workerEvents);
  const totalSpend = merged.length ? sum(loop.map(totalOf)) / merged.length : null;

  const inWindow = (e) => period !== null && ms(e) >= startMs && ms(e) < endMs;
  const latestRefusal = new Map();
  const looked = new Set();
  for (const f of facts.items.values()) {
    if (f.mode === 'named') continue;
    for (const e of f.events) {
      if (!inWindow(e)) continue;
      if (e.kind === 'refused') { latestRefusal.set(f.key, e.reason); looked.add(f.key); }
      else if (e.kind === 'planned' && e.mode === 'loop') looked.add(f.key);
    }
  }
  const byReason = [...countBy(latestRefusal.values())].sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : 1));

  let dearestItem = null;
  for (const f of loop) {
    const points = totalOf(f);
    if (dearestItem === null || points > dearestItem.points) {
      dearestItem = { key: f.key, points, tripsBack: f.events.filter((e) => e.kind === 'sent-back').length };
    }
  }
  // Dearest step: one station.step of one item, summed over all its tries.
  const stepTotals = new Map();
  for (const f of loop) {
    for (const e of workerEvents(f)) {
      const k = `${f.key} ${stepOf(e)}`;
      stepTotals.set(k, (stepTotals.get(k) || 0) + valueOf(e));
    }
  }
  const stepValues = [...stepTotals.values()];
  const startsPer = merged.map((f) => f.events.filter((e) => e.kind === 'started' && workers.has(stepOf(e))).length);
  const trips = countBy(loopEvents.filter((e) => e.kind === 'sent-back').map((e) => e.reason));

  const byKind = [...workers.keys()].map((step) => {
    const kinds = {};
    for (const e of loopWorker) {
      if (stepOf(e) !== step) continue;
      for (const [k, v] of Object.entries(weighed.perEvent.get(e).byKind)) kinds[k] = (kinds[k] || 0) + v;
    }
    const all = sum(Object.values(kinds));
    const rows = all > 0 ? Object.entries(kinds).map(([k, v]) => [k, Math.round((v / all) * 100)]) : [];
    return [step, rows.sort((x, y) => y[1] - x[1])];
  });
  const finishedBlocks = loopWorker.filter((e) => e.kind === 'finished' && typeof e.worker.rewritten === 'number');
  let rewritten = 0;
  let context = 0;
  for (const e of finishedBlocks) {
    rewritten += e.worker.rewritten;
    for (const t of Object.values(blockTokens(e.worker))) context += t.input + t.cacheWrite + t.cacheRead;
  }
  const share = proc.fit && typeof proc.fit.trialRewrittenShare === 'number' ? proc.fit.trialRewrittenShare : null;
  const firstTurn = [...workers.keys()].map((step) => [step, baseline.median(loopWorker
    .filter((e) => e.kind === 'finished' && stepOf(e) === step && typeof e.worker.firstTurn === 'number')
    .map((e) => e.worker.firstTurn))]);

  let answered = 0;
  let withoutChange = 0;
  for (const f of loop) {
    const decisions = f.events.filter((e) => e.kind === 'decided');
    const atAccept = decisions.filter((e) => e.station === 'accept');
    if (!atAccept.length) continue;
    answered += 1;
    const accept = atAccept.find((e) => e.decision === 'accept');
    if (accept && !decisions.slice(0, decisions.indexOf(accept)).some((e) => e.decision === 'change')) withoutChange += 1;
  }

  const guards = {
    totalSpend, verdict: verdictOf(totalSpend),
    questions: merged.length ? loopEvents.filter((e) => e.kind === 'held').length / merged.length : null,
    refused: { count: latestRefusal.size, of: looked.size, byReason },
    time: timeSplit(facts.events, startMs, nowMs),
    dearestItem,
    dearestStep: stepValues.length ? Math.max(...stepValues) : null,
    starts: { median: baseline.median(startsPer), most: startsPer.length ? Math.max(...startsPer) : null },
    tripsBack: TRIP_ORDER.filter((r) => trips.get(r)).map((r) => [r, trips.get(r)]),
    byKind,
    rewritten: { pct: context > 0 ? (rewritten / context) * 100 : null, trialPct: share === null ? null : share * 100 },
    firstTurn,
    fixedLoad: proc.fit ? proc.fit.fixedLoad ?? null : null,
    accepted: { withoutChange, answered, waiting: loop.filter((f) => f.waitingAccept).length },
    gap: { held: loop.filter((f) => f.events.some((e) => e.kind === 'held' && e.reason === 'gap')).length, of: loop.length },
  };

  // Named items taken in [period.start, min(period.end, now)]; every named item when there is no period yet.
  const namedIn = period && nowMs !== null
    ? facts.named.filter((f) => Date.parse(f.takenAt) >= startMs && Date.parse(f.takenAt) <= Math.min(endMs, nowMs))
    : facts.named;
  const namedMerged = namedIn.filter((f) => f.merged);
  const named = { count: namedIn.length, median: baseline.median(namedMerged.map(totalOf)) };

  const engineMerged = new Set();
  if (period && nowMs !== null) {
    const until = Math.min(endMs, nowMs);
    for (const f of [...facts.loop, ...facts.named]) {
      const land = f.events.find((e) => e.kind === 'finished' && e.station === 'merge' && e.step === 'land' && e.outcome === 'passed');
      if (land && ms(land) >= startMs && ms(land) <= until) engineMerged.add(f.key);
    }
  }
  return { header, measure, guards, named, engineMerged };
}

module.exports = { readEvents, itemFacts, blockTokens, weigh, readInputs, figures, DAY_MS, PERIOD_ITEMS, PERIOD_DAYS };
