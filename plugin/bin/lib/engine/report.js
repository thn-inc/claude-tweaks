'use strict';
// The engine report's reader (#6394). It reads the engine's events.jsonl text, counts what it cannot use
// (malformed lines, unknown kinds) instead of dropping it silently, and works out each item's state and the
// report's period. It writes nothing. Points come only from `baseline.pointsOf`, never from here.
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const shapes = require('./shapes');
const baseline = require('./baseline');
const files = require('./files');
const lock = require('./lock');
const paths = require('./paths');
const period = require('./period');
const identity = require('./identity');
const measureLib = require('./measure');
const deputyDay = require('./deputy-day');
const stamps = require('./stamps');
const routeLib = require('./report-route');
const baseState = require('./base-state');

const DAY_MS = 24 * 60 * 60 * 1000;
const PERIOD_ITEMS = 20;
const PERIOD_DAYS = 28;
const HUB = 'github.com';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const { isLand, sum, DASH, plural } = routeLib;

// validateEvent checks types and vocabularies, and has no planned mode vocabulary and no date check on `at`. The
// report needs both: `at` places every event in time (the period, the time split) and `mode` sorts items into loop
// and named. They would fit in validateEvent; they are kept here so the shared validator's verdict on files other
// readers and the writer already rely on does not change.
function readEvents(text, { process: proc } = {}) {
  const out = { events: [], words: 0, malformed: [], unknown: [], read: 0 };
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
      } else if (checked.ok && entry.event.kind === 'planned' && entry.event.mode !== 'loop' && entry.event.mode !== 'named') {
        out.malformed.push({ line: entry.line, error: `planned mode "${entry.event.mode}" is neither loop nor named` });
      } else if (checked.ok && entry.event.kind === 'word') {
        out.words += 1;
      } else if (checked.ok) out.events.push({ ...entry.event, fileLine: entry.line }); // the file line under its own key: a `line` event's own `line` array stays
      else out.malformed.push({ line: entry.line, error: checked.errors.join('; ') });
    }
  }
  out.events.sort((a, b) => (ms(a) - ms(b)) || (a.fileLine - b.fileLine));
  return out;
}

// `since` (an ISO time, from period.js: the last carried-out `another` answer) leaves loop items taken before it out of
// `loop`, and so out of the period; they stay in `items`, and every other field keeps its meaning.
function itemFacts(events, { since = null } = {}) {
  const items = new Map();
  let now = null;
  for (const e of events) {
    // a `measured` or `counted` event is the engine's own publication, written after the fact: it never moves the period's now
    if (e.kind !== 'measured' && e.kind !== 'counted' && (now === null || Date.parse(e.at) > Date.parse(now))) now = e.at;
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
    } else if (isLand(e)) {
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
  const sinceMs = since === null ? -Infinity : Date.parse(since);
  // a `since` that is not a date would leave every loop item out: it is refused, never read as an empty period
  if (Number.isNaN(sinceMs)) throw new RangeError(`itemFacts: since ${files.collapse(JSON.stringify(since), 60)} is not a date`);
  const loop = taken.filter((f) => f.mode === 'loop' && Date.parse(f.takenAt) >= sinceMs).sort(byTaken);
  const named = taken.filter((f) => f.mode === 'named').sort(byTaken);
  // The period is the first 20 loop items or 28 days from the first of them, whichever ends first. Its end is
  // exclusive: the 21st loop item's taken time, or day 28. Named items never count toward it.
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

const zeroTokens = () => Object.fromEntries(shapes.TOKEN_KINDS.map((k) => [k, 0]));

// A worker block's tokens, keyed the way the weights are: by model family. `byModel` (full model ids) wins when it
// holds a key, else the block's alias model carries the block-level tokens.
function blockTokens(worker) {
  const out = {};
  const add = (id, tokens) => {
    const key = baseline.familyOf(id) || id;
    const t = out[key] || (out[key] = zeroTokens());
    for (const k of shapes.TOKEN_KINDS) t[k] += (tokens && tokens[k]) || 0;
  };
  const by = worker.byModel;
  if (isObject(by) && Object.keys(by).length > 0) {
    for (const id of Object.keys(by)) add(id, by[id]);
  } else add(worker.model, worker.tokens);
  return out;
}

// The tokens of a block's blockTokens result, every model and kind.
const tokenCount = (tokens) => Object.values(tokens).reduce((s, t) => s + shapes.TOKEN_KINDS.reduce((n, k) => n + t[k], 0), 0);

// events -> { perEvent: Map<event, { points, tokens, byKind }>, unweighted: ['family/kind', ...] }. The points
// are `baseline.pointsOf`'s, called once on the whole block and once per token kind; nothing here multiplies by a weight.
function weigh(events, weights) {
  const perEvent = new Map();
  const unweighted = new Set();
  for (const e of events) {
    if (!e.worker) continue;
    const tokens = blockTokens(e.worker);
    const byKind = {};
    for (const kind of shapes.TOKEN_KINDS) {
      let sum = 0;
      for (const key of Object.keys(tokens)) sum += tokens[key][kind];
      if (weights === null) byKind[kind] = sum;
      else {
        const one = {};
        for (const key of Object.keys(tokens)) one[key] = { ...zeroTokens(), [kind]: tokens[key][kind] };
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
    perEvent.set(e, { points: weights === null ? null : baseline.pointsOf(tokens, weights), tokens: tokenCount(tokens), byKind });
  }
  return { perEvent, unweighted: [...unweighted].sort() };
}

// A file's text through its validator -> { ok: parsed } | { missing: true } | { invalid: text }. deputy-day's readWeights reads weights.json through it.
function readJson(text, validate) {
  if (text === null) return { missing: true };
  let parsed;
  try { parsed = JSON.parse(text); } catch (err) { return { invalid: err.message }; }
  const checked = validate(parsed);
  return checked.ok ? { ok: parsed } : { invalid: checked.errors.join('; ') };
}

// The committed medium baseline: the committed form's validator, then the size and the rule it must carry for the medium size.
function validateMediumBaseline(obj) {
  const checked = baseline.validateCommittedBaseline(obj);
  if (!checked.ok) return checked;
  if (obj.size !== 'size:medium') return { ok: false, errors: [`size must be size:medium, not ${obj.size}`] };
  if (obj.rule !== baseline.ruleFor('size:medium')) return { ok: false, errors: ['rule must be the counting rule for size:medium'] };
  return { ok: true };
}

const ENGINE_DIR = path.join(__dirname, '..', '..', '..', 'engine');

// An item's points: its events weighed with the engine folder's weights.json -> a number (0 when no event has a worker block), or null when the weights are missing or invalid.
function itemPoints({ dir, events }) {
  let text;
  try { text = files.readText(path.join(dir, 'weights.json')); } catch { return null; } // a directory or a link there is no weights file the engine will read
  const weights = readJson(text, shapes.validateWeights);
  if (!weights.ok) return null;
  let sum = 0;
  for (const p of weigh(events, weights.ok).perEvent.values()) sum += p.points;
  return sum;
}

function readInputs(dir, { readText = files.readText, engineDir = ENGINE_DIR } = {}) {
  const stampText = readText(path.join(engineDir, 'scored.json'));
  return {
    baselineMedium: readJson(readText(path.join(engineDir, 'baseline-medium.json')), validateMediumBaseline),
    stamps: stampText === null ? { ok: false, error: 'scored.json is missing' } : stamps.readStamps(stampText),
    eventsText: readText(path.join(dir, 'events.jsonl')) ?? '',
    weights: readJson(readText(path.join(dir, 'weights.json')), shapes.validateWeights),
    baseline: readJson(readText(path.join(dir, 'baseline.json')), baseline.validateBaseline),
    verdicts: readJson(readText(path.join(dir, period.VERDICTS_FILE)), period.validateVerdicts),
    comparison: readJson(readText(path.join(dir, period.COMPARISON_FILE)), period.validateComparison),
    period: readJson(readText(path.join(dir, period.PERIOD_FILE)), period.validatePeriod),
  };
}

const TRIP_ORDER = ['tests-failed', 'ci-red', 'convention-not-read', 'finding', 'change', 'conflict'];
const QUESTION_ENDS = new Set(['decided', 'stopped']);
const { isTripBack } = shapes;
const WORK_ENDS = new Set(['finished', 'interrupted', 'sent-back', 'held', 'stopped']);
const TOKEN_WAITS = new Set(['tokens', 'no-allowance']);
const ms = (e) => Date.parse(e.at);
const stepOf = (e) => `${e.station}.${e.step}`;
const countBy = (list) => {
  const out = new Map();
  for (const k of list) out.set(k, (out.get(k) || 0) + 1);
  return out;
};

// The loop's time split: each moment from period start to now is counted once, in the first class that holds, in
// this order: paused, working, waiting for tokens, waiting for you; nothing to take is the rest. A class's span starts
// at its event and ends at the first later event that closes it, or at now:
//  - paused: a `paused` event, ended by the next `resumed`;
//  - working: a `started` event, ended by the same item's next finished, interrupted, sent-back, held or stopped;
//  - waiting for you: a `held` event, ended by the same item's next decided or stopped;
//  - waiting for tokens: a `waiting` event for tokens or allowance, ended by the next event that is not a `waiting`
//    one in its scope (the item's, the repository's when it names no item, any when it names no repository); a `line`
//    event is skipped as well, so a repository's line never ends the wait, and so is a `measured` event.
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
      // the wait ends at its scope's next event of work: not another wait, a line, a setting, or the engine's own measured or counted publication
      spans.waitingForTokens.push([ms(e), nextAfter(i, (x) => x.kind !== 'waiting' && x.kind !== 'line' && x.kind !== 'measured' && x.kind !== 'counted' && !(x.kind === 'decided' && x.decision === 'set') && inScope(x))]);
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

// The last millisecond of the period window, so every bound on it is inclusive: the period's end is exclusive, and
// nothing in events.jsonl is later than now. GitHub's close times can be later than now, so the lane count needs the
// now bound as well as the end.
const untilOf = (period, now) => Math.min(Date.parse(period.end) - 1, Date.parse(now));

// readInputs' tagged medium baseline -> { median, count, date } | { thin: count } | { refused: reason } | null (no file, or not read at all).
// A thin one (fewer records than the bar needs) is no baseline, as a thin small baseline is none for the small bar.
// The weights comparison sits here, with the other readers of the weights.
function mediumBaseOf(tagged, w, weightsTagged = null) {
  if (!tagged || tagged.missing) return null;
  if (tagged.invalid !== undefined) return { refused: `baseline-medium.json is not valid (${files.collapse(tagged.invalid, 160)})` };
  const b = tagged.ok;
  if (!w) return { refused: weightsTagged && weightsTagged.invalid !== undefined ? 'weights.json is not valid' : 'no weights file' };
  if (b.weights !== w.measured) return { refused: `weights of ${files.collapse(b.weights, 40)} against ${files.collapse(w.measured, 40)}` };
  if (b.thin === true) return { thin: b.count };
  return { median: b.median, count: b.count, date: b.date };
}

// The figures' shared inputs, decoded once: readInputs' tagged weights and baseline as the parsed file or null (and
// the invalid weights file's error), the period window in milliseconds, and the period's loop items and their totals.
function decode({ facts, weighed, weights, baseline: base, baselineMedium = null }) {
  const w = weights && weights.ok ? weights.ok : null;
  const valueOf = (e) => {
    const row = weighed.perEvent.get(e);
    return w ? row.points : row.tokens;
  };
  const workerEvents = (item) => item.events.filter((e) => weighed.perEvent.has(e));
  const period = facts.period;
  const nowMs = facts.now === null ? null : Date.parse(facts.now);
  const startMs = period ? Date.parse(period.start) : null;
  const untilMs = period && facts.now !== null ? untilOf(period, facts.now) : null;
  const loop = facts.loop.filter((f) => f.inPeriod);
  return {
    facts, weighed, w,
    b: base && base.ok ? base.ok : null,
    mediumBase: mediumBaseOf(baselineMedium, w, weights),
    weightsInvalid: weights && weights.invalid !== undefined ? weights.invalid : null,
    valueOf, workerEvents,
    totalOf: (item) => workerEvents(item).reduce((s, e) => s + valueOf(e), 0),
    period, nowMs, startMs,
    inWindow: (t) => untilMs !== null && t >= startMs && t <= untilMs,
    loop, merged: loop.filter((f) => f.merged),
  };
}

function headerFigures({ w, loop, merged, period, nowMs, startMs }) {
  const loopPlans = loop.map((f) => f.events.find((e) => e.kind === 'planned'));
  const firstModels = loopPlans.length ? loopPlans[0].models || {} : {};
  return {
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
}

// -> { measure, verdictOf }: the median, the baseline, the bar and the notices; `verdictOf` judges a value against
// the bar, or gives null when the bar is not readable.
function measureFigures({ w, b, weightsInvalid, merged, totalOf }) {
  const median = baseline.median(merged.map(totalOf));
  const notices = [];
  if (!w) {
    notices.push(weightsInvalid !== null
      ? `weights.json is not valid (${files.collapse(weightsInvalid, 160)}): tokens only` : 'no weights file: tokens only');
  }
  const tooFew = merged.length < baseline.THIN_BELOW;
  if (tooFew) notices.push('too few items to read the bar');
  if (b && b.thin) notices.push(`the baseline is thin: ${b.records.length} records; the bar is not readable`);
  const otherWeights = Boolean(w && b && b.weights !== w.measured);
  if (otherWeights) {
    notices.push(`the baseline was weighed with other weights (${files.collapse(b.weights, 40)} against ${files.collapse(w.measured, 40)}); the bar is not readable`);
  }
  const bar = b ? b.median / 5 : null;
  const readable = Boolean(w && b && !b.thin && !tooFew && !otherWeights);
  // Too few items is the only reason the verdict is unread: the bar line says so in place of met or missed.
  const onlyTooFew = tooFew && Boolean(w && b && !b.thin && !otherWeights);
  const verdictOf = (v) => (readable && v !== null ? (v <= bar ? 'met' : 'missed') : null);
  const measure = {
    median, unit: w ? 'points' : 'tokens',
    baseline: b ? { median: b.median, records: b.records.length, date: b.date, rule: b.rule } : null,
    bar, verdict: verdictOf(median), notices, onlyTooFew,
  };
  return { measure, verdictOf };
}

// The old merge check's verdicts and the admission comparison, from readInputs' tagged results (anything but a valid
// file gives null and []). `notRaised`: the items judged to go to the maintainer whose last Review read had neither
// the instruction nor the sensitive reading yes (the reading accept.js makes); an item with no events reads as not
// raised. An item prints as `#n` when every item of its file (verdicts) or of its row (the driver stays) is from one
// repository, `repo#n` otherwise.
function verdictFigures(facts, verdicts, comparison) {
  const shown = (repos) => (x) => (repos.size === 1 ? `#${x.item}` : `${x.repo}#${x.item}`);
  const order = (a, b) => a.repo.localeCompare(b.repo) || a.item - b.item;
  const out = { oldCheck: null, driverStays: [] };
  if (verdicts && verdicts.ok) {
    const last = new Map();
    for (const e of verdicts.ok.entries) last.set(`${e.repo}#${e.item}`, e);
    const entries = [...last.values()];
    const judged = entries.filter((e) => e.wouldSendToHuman !== null);
    const toHuman = judged.filter((e) => e.wouldSendToHuman === true);
    const raised = (e) => {
      const item = facts.items.get(`${e.repo}#${e.item}`);
      const read = item ? item.events.filter((x) => x.kind === 'finished' && x.station === 'review' && x.step === 'read' && x.readings && typeof x.readings === 'object').pop() : null;
      return Boolean(read && (read.readings.instruction?.yes === true || read.readings.sensitive?.yes === true));
    };
    const show = shown(new Set(entries.map((e) => e.repo)));
    out.oldCheck = {
      judged: judged.length, toHuman: toHuman.length, notJudged: entries.length - judged.length,
      notRaised: toHuman.filter((e) => !raised(e)).sort(order).map(show),
    };
  }
  if (comparison && comparison.ok) {
    const list = comparison.ok.repositories.flatMap((r) => r.engineWouldNotTake.map((item) => ({ repo: r.repo, item })));
    out.driverStays = list.sort(order).map(shown(new Set(list.map((x) => x.repo))));
  }
  return out;
}

// The decided events the maintainer did not give (the stand-in's answers), from the last 7 days up to `nowMs`, newest first.
const STAND_IN_DAYS = 7;
const STAND_IN_TITLES = { 'clean-accepts': 'Clean accepts', deputy: 'the deputy' };
function standInAnswers(events, nowMs) {
  if (nowMs === null || nowMs === undefined) return [];
  return events
    .filter((e) => e.kind === 'decided' && e.by !== 'maintainer' && Date.parse(e.at) > nowMs - STAND_IN_DAYS * DAY_MS && Date.parse(e.at) <= nowMs)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function guardFigures({ facts, weighed, loop, merged, startMs, nowMs, inWindow, valueOf, workerEvents, totalOf }, proc, verdictOf) {
  const workers = shapes.routeWorkerSteps(proc, 'small');
  const loopEvents = loop.flatMap((f) => f.events);
  const loopWorker = loop.flatMap(workerEvents);
  // the deputy's own calls are spend of the item (totalOf, dearestItem) but no step's: they are out of the step figures
  const stepEventsOf = (f) => workerEvents(f).filter((e) => !deputyDay.isCall(e));
  const stepWorker = loop.flatMap(stepEventsOf);
  const totalSpend = merged.length ? sum(loop.map(totalOf)) / merged.length : null;

  // Refused at admit, "N of M": M is the distinct items the loop looked at in the period (a `refused` event, or a
  // `planned` event of a loop item), and N those of them refused, each counted once under its latest reason. Named
  // items are not the loop's to look at and are skipped.
  const latestRefusal = new Map();
  const looked = new Set();
  for (const f of facts.items.values()) {
    if (f.mode === 'named') continue;
    for (const e of f.events) {
      if (!inWindow(ms(e))) continue;
      if (e.kind === 'refused') { latestRefusal.set(f.key, e.reason); looked.add(f.key); }
      else if (e.kind === 'planned' && e.mode === 'loop') looked.add(f.key);
    }
  }
  const byReason = [...countBy(latestRefusal.values())].sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : 1));

  let dearestItem = null;
  for (const f of loop) {
    const points = totalOf(f);
    if (dearestItem === null || points > dearestItem.points) {
      dearestItem = { key: f.key, points, tripsBack: f.events.filter(isTripBack).length };
    }
  }
  // Dearest step: one station.step of one item, summed over all its tries.
  const stepTotals = new Map();
  for (const f of loop) {
    for (const e of stepEventsOf(f)) {
      const k = `${f.key} ${stepOf(e)}`;
      stepTotals.set(k, (stepTotals.get(k) || 0) + valueOf(e));
    }
  }
  const stepValues = [...stepTotals.values()];
  const startsPer = merged.map((f) => f.events.filter((e) => e.kind === 'started' && workers.has(stepOf(e))).length);
  const trips = countBy(loopEvents.filter(isTripBack).map((e) => e.reason));

  const byKind = [...workers.keys()].map((step) => {
    const kinds = {};
    for (const e of stepWorker) {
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
    // the stand-in's answer is not the maintainer's: it counts as neither an answered item nor an acceptance without a change
    const decisions = f.events.filter((e) => e.kind === 'decided' && e.by === 'maintainer');
    const atAccept = decisions.filter((e) => e.station === 'accept');
    if (!atAccept.length) continue;
    answered += 1;
    const accept = atAccept.find((e) => e.decision === 'accept');
    if (accept && !decisions.slice(0, decisions.indexOf(accept)).some((e) => e.decision === 'change')) withoutChange += 1;
  }

  const heldStoppedTotal = sum(loop.filter((f) => f.heldNow || f.stopped).map(totalOf));
  return {
    totalSpend, verdict: verdictOf(totalSpend),
    heldStoppedSpend: heldStoppedTotal > 0 ? heldStoppedTotal : null,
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
    standIn: standInAnswers(facts.events, nowMs),
    gap: { held: loop.filter((f) => f.events.some((e) => e.kind === 'held' && e.reason === 'gap')).length, of: loop.length },
  };
}

// -> { named, engineMerged, engineLoopMerged }. Named items taken in the period window (every named item when there
// is no period yet), printed apart. `engineMerged` is every item the engine merged in the window, loop and named, so
// the lane count does not take any of them for v6's; `engineLoopMerged` is the loop items among them, the count printed.
function laneFigures({ facts, period, inWindow, totalOf }) {
  const namedIn = period ? facts.named.filter((f) => inWindow(Date.parse(f.takenAt))) : facts.named;
  const namedMerged = namedIn.filter((f) => f.merged);
  const named = { count: namedIn.length, median: baseline.median(namedMerged.map(totalOf)) };
  const engineMerged = new Set();
  let engineLoopMerged = 0;
  // every taken item, not facts.loop: a loop item taken before `since` is dropped from it but is still the engine's merge
  for (const f of facts.items.values()) {
    if (f.takenAt === null) continue;
    const land = f.events.find(isLand);
    if (!land || !inWindow(ms(land))) continue;
    engineMerged.add(f.key);
    if (f.mode === 'loop') engineLoopMerged += 1;
  }
  return { named, engineMerged, engineLoopMerged };
}

// -> [{ repo, switchOn, result }], one per slug of `repos`, sorted by slug; `switchOn` and `result` are null when the
// repository's Clean accepts was never switched on. The readings are measure.js's; this only hands it the report's own
// weighing, `isLand`, `isCall` (the deputy's, #6815) and `timeSplit`. `withCount` adds each repository's count from its mark
// (#6953) for the report; the `measured` read leaves it out, so a fault in the count never stops the readings.
function standsFigures({ facts, weighed, now, repos, withCount = false }) {
  return [...repos].sort().map((repo) => {
    const switchOn = measureLib.switchOnOf(facts.events, repo);
    const result = switchOn ? measureLib.readings({ facts, weighed, repo, switchOn, now, isLand, isCall: deputyDay.isCall, timeSplit }) : null;
    const mark = withCount ? measureLib.markOf(facts.events, repo) : null;
    // worked out now from the events, never read from a `counted` event (#6953)
    const count = mark ? { mark, count: measureLib.countSince({ facts, repo, mark, isLand }) } : null;
    return { repo, switchOn, result, count };
  });
}

// The deputy's section (#6815): the last 7 UTC days (today and the six before) up to `now`. What it answered and passed on and the
// two warnings are deputy-day's; the day's points are this machine's own, across every repository (one events file), in tokens
// when there is no weights file. Its window runs to the report's own `now`; the answered-for-you block above runs to the newest
// event's time (facts.now), which a report read days after the last event shows differently: that block's clock is the older reading
// and stays so, since its tests pin real dates against an absent `now`. One limit row per repository the 7 days name, or that has a `deputy-points` setting: the newest of its events.
const DEPUTY_DAYS = 7;
const dateOf = (t) => new Date(t).toISOString().slice(0, 10);
// draftTally's order: by repository name.
function byRepo(a, b) {
  if (a.repo < b.repo) return -1;
  return a.repo > b.repo ? 1 : 0;
}
// The door block's counts (#7018): the given-back events of `events`, by need and by where. Standalone: the caller passes
// the events it wants counted (figures passes the period's). `remove` and `rename` print as one column.
// The columns are shapes.GIVEN_BACK_NEEDS' needs, one per column, in the spec's print order; a need with no place in that
// order gets a column of its own after the rest, so it is counted, and the test that pins DOOR_NEEDS fails.
const DOOR_ORDER = ['network', 'tool', 'sandbox', 'large', 'remove or rename', 'protected', 'github'];
const doorColumn = (need) => (need === 'remove' || need === 'rename' ? 'remove or rename' : need);
const doorRank = (column) => { const i = DOOR_ORDER.indexOf(column); return i < 0 ? DOOR_ORDER.length : i; };
const doorColumns = (needs) => Object.freeze([...new Set(needs.map(doorColumn))].sort((a, b) => doorRank(a) - doorRank(b)));
const DOOR_NEEDS = doorColumns(shapes.GIVEN_BACK_NEEDS);
function givenBackCounts(events) {
  const byNeed = Object.fromEntries(DOOR_NEEDS.map((k) => [k, 0]));
  let plan = 0;
  let build = 0;
  let points = 0;
  for (const e of events) {
    if (e.kind !== 'given-back') continue;
    const need = doorColumn(e.need);
    if (Object.hasOwn(byNeed, need)) byNeed[need] += 1;
    if (e.where === 'plan') plan += 1;
    else if (e.where === 'build') build += 1;
    if (typeof e.points === 'number') points += e.points;
  }
  return { byNeed, plan, build, points };
}
// -> [{ repo, drafts, asWritten, edited, notUsed, waiting, merged, heldAgain, stopped, open }] sorted by repo, only the
// repositories with a draft (#6956). Counts every event of the file, not the report's period; the facts are read from the
// events (the land event and a hand-merge decided event both carry `draftOutcome`), never only from isLand.
function draftTally(events) {
  const by = new Map();
  for (const e of events) {
    if (typeof e.repo !== 'string') continue;
    const t = by.get(e.repo) || { repo: e.repo, drafts: 0, asWritten: 0, edited: 0, notUsed: 0, merged: 0, heldAgain: 0, stopped: 0 };
    by.set(e.repo, t);
    if (e.kind === 'held' && e.deputy && e.deputy.outcome === 'drafted') t.drafts += 1;
    if (e.draftUse === 'as-written') t.asWritten += 1;
    else if (e.draftUse === 'edited') t.edited += 1;
    else if (e.draftUse === 'not-used') t.notUsed += 1;
    if (e.draftOutcome === 'merged') t.merged += 1;
    else if (e.draftOutcome === 'held-again') t.heldAgain += 1;
    else if (e.draftOutcome === 'stopped') t.stopped += 1;
  }
  return [...by.values()].filter((t) => t.drafts > 0).sort(byRepo).map((t) => ({
    ...t,
    waiting: Math.max(0, t.drafts - (t.asWritten + t.edited + t.notUsed)),
    open: Math.max(0, (t.asWritten + t.edited) - (t.merged + t.heldAgain + t.stopped)),
  }));
}

function deputyFigures({ facts, w, now }) {
  const nowMs = files.msOf(now);
  const today = dateOf(nowMs);
  const since = dateOf(nowMs - (DEPUTY_DAYS - 1) * DAY_MS);
  const { byKind, passedByKind, byFailing, warnings } = deputyDay.answersByCause({ events: facts.events, since });
  const day = deputyDay.pointsToday({ events: facts.events, weights: w, today, ...(w ? {} : { cost: (worker) => tokenCount(blockTokens(worker)) }) });
  // a setting dated after `now` is not in force yet
  const isLimit = (e) => e.kind === 'decided' && e.decision === 'set' && e.setting === 'deputy-points' && typeof e.repo === 'string'
    && (e.item === null || e.item === undefined) && typeof e.value === 'string' && Date.parse(e.at) <= nowMs;
  const named = facts.events.filter((e) => typeof e.repo === 'string' && dateOf(Date.parse(e.at)) >= since && Date.parse(e.at) <= nowMs);
  const limits = [...new Set([...named, ...facts.events.filter(isLimit)].map((e) => e.repo))].sort().map((repo) => {
    const sets = facts.events.filter((e) => isLimit(e) && e.repo === repo);
    return { repo, limit: sets.length ? sets[sets.length - 1].value : null };
  });
  return { byKind, passedByKind, byFailing, warnings, day, limits, drafts: draftTally(facts.events) };
}

// The branch figures (#6957): the period's visit events are the ones carrying branchState (a Build started, a passing
// Test finished); an event an older engine wrote carries none and is in neither number.
function branchFigures({ facts, inWindow }) {
  const visits = facts.events.filter((e) => typeof e.branchState === 'string' && inWindow(ms(e)));
  const count = (state) => visits.filter((e) => e.branchState === state).length;
  return {
    visits: visits.length,
    behind: visits.filter((e) => shapes.BEHIND_STATES.includes(e.branchState)).length,
    updated: count('brought-up-to-date'),
    conflict: count('conflict'),
    failed: count('update-failed'),
  };
}

// figures({ facts, weighed, weights, baseline, process }): every number the report prints. `weights` and
// `baseline` are readInputs' tagged results. No text in it but the notices. `input`: decode's result, when the caller decoded already.
function figures({ facts, weighed, weights, baseline: base, baselineMedium = null, process: proc, verdicts = null, comparison = null, now }, input = decode({ facts, weighed, weights, baseline: base, baselineMedium })) {
  const { measure, verdictOf } = measureFigures(input);
  const guards = { ...guardFigures(input, proc, verdictOf), ...verdictFigures(facts, verdicts, comparison) };
  // one measure block per repository the period's events name; with no period yet, none
  // a `counted` event is the engine's own publication: it names no repository the period worked in
  const repos = input.period ? [...new Set(facts.events.filter((e) => e.kind !== 'counted' && e.repo !== null && e.repo !== undefined && input.inWindow(ms(e)))
    .map((e) => e.repo))] : [];
  // plus every repository with a count mark in force, in the period or not (#6953)
  const marked = measureLib.markedReposOf(facts.events);
  const stands = standsFigures({ facts, weighed, now, repos: [...new Set([...repos, ...marked])], withCount: true });
  // the door block counts the period's given-back events and prints under "the door · same period": with no period there is
  // nothing to count against, so it is null and render prints no door lines
  // the route window's blocks (#7029) are not here: runReport adds them (routeBlocks) once the readers have read GitHub
  return { header: headerFigures(input), measure, guards, branches: branchFigures(input), stands, deputy: deputyFigures({ facts, w: input.w, now }), door: input.period ? givenBackCounts(facts.events.filter((e) => input.inWindow(ms(e)))) : null, ...laneFigures(input) };
}

// The small baseline as the route block may judge by it: only when measureFigures would read the bar from it (weights, a baseline that is not
// thin and was weighed with these weights), else null, which the column reads as no baseline.
const routeSmallBase = ({ w, b }) => (w && b && !b.thin && b.weights === w.measured ? b : null);

// The route window's figures from what the readers read; `input` is decode's result, the one figures used.
function routeBlocks({ input, facts, stamps: stampsRead, reads, now }) {
  return routeLib.routeAll({ facts, window: reads.window, totalOf: input.totalOf, workerEvents: input.workerEvents, blockTokens, small: routeSmallBase(input), medium: input.mediumBase, stamps: stampsRead, reads, now: new Date(now).toISOString() });
}

// ---- the render ----
const USAGE = 'usage: engine report';
const LABEL = 46;
const VALUE = 9;
const TRIP_WORDS = {
  'tests-failed': 'tests failed', 'ci-red': 'CI red', 'convention-not-read': 'a convention not read',
  finding: 'a finding', change: 'your change', conflict: 'a conflict with main',
};
const KIND_WORDS = { input: 'input', output: 'output', cacheWrite: 'cache write', cacheRead: 'cache read' };
const words = (reason) => String(reason).replace(/-/g, ' ');
const pct = (p) => (p === null || p === undefined ? DASH : `${Math.round(p)}%`);
const row = (label, value = '') => `${label.padEnd(LABEL)}${value}`.trimEnd();
const cols = (label, value, rest) => `${label.padEnd(LABEL)}${String(value).padEnd(VALUE)}${rest}`.trimEnd();
const stepName = (step) => step.split('.').pop();

// The credential-wait measure (#6457), under the hub's identity only: the loop's items in the period taken at or after
// `chosenAt`, and the credential waits inside the period at or after it, by the agent's word. No `chosenAt` (the
// keychain identity) or no period measures nothing.
function credentialMeasure({ events, facts, chosenAt }) {
  const zero = { reachable: 0, unreachable: 0, taken: 0 };
  if (typeof chosenAt !== 'string' || !facts.period || facts.now === null) return zero;
  const from = Math.max(Date.parse(chosenAt), Date.parse(facts.period.start));
  const to = untilOf(facts.period, facts.now);
  if (Number.isNaN(from)) return zero;
  const out = { ...zero };
  out.taken = facts.loop.filter((f) => f.inPeriod && Date.parse(f.takenAt) >= from).length;
  for (const e of events) {
    if (e.kind !== 'waiting' || e.cause !== 'credential') continue;
    const t = Date.parse(e.at);
    if (t < from || t > to) continue;
    if (e.agent === 'hub-unreachable') out.unreachable += 1;
    else out.reachable += 1;
  }
  return out;
}

// Per repository, one row for each `line` event whose orderBy differs from the one before it; the order before a
// repository's first line event is `grant`, so a first `grant` is no change. `events` is in time order.
function orderChanges(events) {
  const previous = new Map();
  const rows = [];
  for (const e of events) {
    if (e.kind !== 'line') continue;
    if (e.orderBy !== (previous.get(e.repo) || 'grant')) rows.push({ repo: e.repo, orderBy: e.orderBy, date: e.at.slice(0, 10) });
    previous.set(e.repo, e.orderBy);
  }
  return rows;
}

// 5 s, 3 min 5 s, 2 h 4 min
function duration(t) {
  if (t === null || t === undefined) return DASH;
  const s = Math.round(t / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

function render({ figures: fig, readResult, unweighted = [], lanes, credential = { reachable: 0, unreachable: 0, taken: 0 }, machine = null }) {
  const { header, measure, guards, named } = fig;
  const inputs = readResult.inputs || {};
  const tokensOnly = measure.unit === 'tokens';
  const points = (v) => (v === null || v === undefined ? DASH : v.toFixed(3));
  const value = (v) => (v === null || v === undefined ? DASH : tokensOnly ? Math.round(v).toLocaleString('en-US') : v.toFixed(3));
  const count = (v) => (v === null || v === undefined ? DASH : String(Number(v.toFixed(1))));
  const out = [];
  const hasPeriod = header.firstDate !== null;
  const notices = measure.notices.slice();
  // Text read from events.jsonl, weights.json or baseline.json is printed through files.collapse: a control character
  // in it must not reach the terminal.
  const safe = (v, max = 80) => files.collapse(v, max);
  const weightsLine = header.weightsDate !== null ? `weights of ${safe(header.weightsDate, 40)}` : null;

  if (!hasPeriod) {
    out.push('the loop has taken no item yet');
  } else {
    out.push(`items the loop took since its first on ${header.firstDate} · ${header.taken} of ${PERIOD_ITEMS} · day ${header.day} of ${PERIOD_DAYS}`);
    out.push(`  ${header.byRepo.map(([name, n]) => `${safe(name, 60)} ${n}`).join(' · ')}`);
    out.push(`  merged ${header.merged} · waiting at Accept ${header.waitingAccept} · held ${header.held} · stopped ${header.stopped} · taken out ${header.takenOut}`);
    const models = header.models.map(([step, v]) => `${safe(step, 40)} ${safe(v)}`);
    models.push(header.modelsUnchanged ? 'unchanged in the period' : 'changed in the period');
    out.push(`  models: ${models.join(' · ')}`);
    // With no weights the header's weights slot holds the first notice (no weights, or weights not valid); it is
    // taken off the list so it is not printed again below.
    out.push(`  ${weightsLine !== null ? weightsLine : notices.shift()}`);
  }
  if (inputs.period && inputs.period.invalid !== undefined) {
    out.push(`  ${period.PERIOD_FILE} is not valid (${files.collapse(inputs.period.invalid, 160)}): no another answer is read, so the items count from the loop's first`);
  }
  out.push('');

  out.push(cols(`  ${tokensOnly ? 'median tokens per merged item' : 'median weekly points per merged item'}`, value(measure.median), ''));
  if (measure.baseline) {
    const b = measure.baseline;
    out.push(cols('  baseline: v6 session lane, small records', points(b.median), `computed once on ${safe(b.date, 40)}: ${b.records} records' transcripts,`));
    out.push(`${' '.repeat(LABEL + VALUE)}largest value per message, the same weights;`);
    out.push(`${' '.repeat(LABEL + VALUE)}that lane also plans, documents and reviews in full`);
    out.push(`  counting rule: ${safe(b.rule, baseline.RULE.length)}`);
  } else if (inputs.baseline && inputs.baseline.invalid !== undefined) {
    out.push(`  baseline: baseline.json is not valid (${files.collapse(inputs.baseline.invalid, 160)}); the bar is not readable`);
  } else {
    out.push('  baseline: no baseline.json yet; the bar is not readable');
  }
  const verdict = { met: 'met so far', missed: 'missed so far' }[measure.verdict]
    || (measure.onlyTooFew ? 'too few items to read the bar' : 'not read');
  out.push(cols('  the bar: at most one fifth of the baseline', points(measure.bar), verdict));
  for (const n of notices) if (!(measure.onlyTooFew && n === 'too few items to read the bar')) out.push(`  ${n}`);
  out.push('');

  out.push('guards · read these with the bar; none of them is in the median');
  const spendTail = { met: ' · also under the bar', missed: ' · over the bar' }[guards.verdict] || '';
  const heldTail = guards.heldStoppedSpend === null || guards.heldStoppedSpend === undefined
    ? '' : ` · held and stopped items' ${value(guards.heldStoppedSpend)} included`;
  out.push(cols('  total spend ÷ merged items', value(guards.totalSpend), `every worker and try, held and stopped items included${heldTail}${spendTail}`));
  out.push(cols('  questions asked of you per merged item', count(guards.questions), 'every hold and every acceptance question'));
  const r = guards.refused;
  const reasons = r.byReason.map(([reason, n]) => `${words(reason)} ${n}`).join(' · ');
  out.push(row('  refused at admit', r.of === 0 ? DASH : `${r.count} of ${r.of} small, ready, granted${reasons ? `: ${reasons}` : ''}`));
  const t = guards.time;
  out.push(row("  the loop's time", `working ${pct(t.working)} · waiting for you ${pct(t.waitingForYou)} · waiting for tokens ${pct(t.waitingForTokens)} · paused ${pct(t.paused)} · nothing to take ${pct(t.nothingToTake)}`));
  const di = guards.dearestItem;
  const dearestItem = di ? `${value(di.points)} (#${di.key.split('#').pop()}, ${plural(di.tripsBack, 'trip back', 'trips back')})` : DASH;
  out.push(row('  dearest item · dearest single step', `${dearestItem} · ${value(guards.dearestStep)}`));
  out.push(row('  worker starts per merged item', guards.starts.median === null ? DASH : `median ${count(guards.starts.median)} · most ${guards.starts.most}`));
  out.push(row('  trips back, by reason', guards.tripsBack.length ? guards.tripsBack.map(([reason, n]) => `${TRIP_WORDS[reason] || words(reason)} ${n}`).join(' · ') : 'none'));
  const width = Math.max(...guards.byKind.map(([step]) => stepName(step).length + 1));
  guards.byKind.forEach(([step, kinds], i) => {
    const body = kinds.length ? kinds.map(([k, p]) => `${KIND_WORDS[k] || k} ${p}%`).join(' · ') : DASH;
    const label = i === 0 ? '  points by kind of token' : '';
    out.push(row(label, `${`${stepName(step)}:`.padEnd(width)} ${body}`));
  });
  out.push(row('  context written again, not read from cache', `${pct(guards.rewritten.pct)} of context tokens (the events' \`rewritten\`; the trial worker at setup: ${pct(guards.rewritten.trialPct)})`));
  const first = guards.firstTurn.map(([step, n]) => `${stepName(step)} ${n === null ? DASH : Math.round(n).toLocaleString('en-US')}`).join(' · ');
  out.push(row('  first turn of a worker', `${first} tokens (fixed load at setup: ${guards.fixedLoad === null ? DASH : guards.fixedLoad.toLocaleString('en-US')})`));
  out.push(row('  accepted without a change', `${guards.accepted.withoutChange} of ${guards.accepted.answered} answered · ${guards.accepted.waiting} waiting`));
  out.push(row('  held for a gap', `${guards.gap.held} of ${guards.gap.of}`));
  const oc = guards.oldCheck;
  if (oc) {
    out.push(row('  old merge check on the merged diffs', `${oc.toHuman} of ${oc.judged} would have gone to you${oc.notJudged > 0 ? ` · ${oc.notJudged} not judged` : ''}`));
    out.push(row('    of those, not raised by Review', oc.notRaised.length ? `${oc.notRaised.length}: ${oc.notRaised.map((x) => safe(x, 80)).join(', ')}` : 'none'));
  } else if (inputs.verdicts && inputs.verdicts.invalid !== undefined) {
    out.push(row('  old merge check on the merged diffs', `${period.VERDICTS_FILE} is not valid (${files.collapse(inputs.verdicts.invalid, 160)})`));
  } else {
    out.push(row('  old merge check on the merged diffs', 'not run yet: it is run once, when the period ends'));
  }
  if (guards.driverStays.length) out.push(row('  the driver stays: the engine would not take', guards.driverStays.map((x) => safe(x, 80)).join(', ')));
  else if (inputs.comparison && inputs.comparison.invalid !== undefined) {
    out.push(row('  the two admissions compared', `${period.COMPARISON_FILE} is not valid (${files.collapse(inputs.comparison.invalid, 160)})`));
  }
  out.push('');

  const br = fig.branches;
  out.push(`  visits that started behind main: ${br.behind} of ${br.visits}`);
  if (br.updated + br.conflict + br.failed > 0) {
    out.push(`  brought up to date before ${plural(br.updated, 'visit', 'visits')} · left as it was, a conflict: ${br.conflict} · not updated: ${br.failed}`);
  }
  out.push('');

  out.push('answered for you · last 7 days');
  const answers = guards.standIn;
  if (!answers.length) out.push('  "Clean accepts": none');
  const titleOf = (by) => (Object.hasOwn(STAND_IN_TITLES, by) ? STAND_IN_TITLES[by] : safe(String(by), 40));
  const groups = [...new Set(answers.map((a) => JSON.stringify([a.by, a.rule])))].map((k) => JSON.parse(k))
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : b[1] - a[1]));
  for (const [by, rule] of groups) {
    const mine = answers.filter((a) => a.by === by && a.rule === rule);
    out.push(`  "${titleOf(by)}", rule ${rule}: ${plural(mine.length, 'answer', 'answers')}`);
    for (const a of mine) {
      // the deputy's event carries no daily count (only Clean accepts' does): its row names the decision and the hold instead
      const what = a.by === 'deputy' ? `${safe(a.decision, 40)} at a ${typeof a.hold === 'string' ? `${safe(a.hold, 40)} ` : ''}hold` : `accept · answer ${a.count} of the day`;
      out.push(`    ${a.at.slice(0, 10)} ${a.at.slice(11, 16)}  ${safe(String(a.repo).split('/').pop(), 80)} #${a.item}  ${what}`);
    }
  }
  out.push('');

  const stands = fig.stands || [];
  const shortName = (s) => String(s.repo).split('/').pop();
  for (const stand of stands) {
    const full = stands.some((o) => o !== stand && shortName(o) === shortName(stand));
    standLines({ stand, out, value, count, safe, machine, tokens: tokensOnly, full });
  }

  deputyLines({ deputy: fig.deputy, out, value, safe, tokens: tokensOnly });

  if (fig.door) {
    const d = fig.door;
    const door = (label, text) => `  ${label.padEnd(38)}${text}`;
    out.push('the door · same period');
    out.push(door('given back, by need', Object.entries(d.byNeed).map(([k, n]) => `${k} ${n}`).join(' · ')));
    out.push(door(`  at Plan ${d.plan} · at Build ${d.build}`, `spent ${d.points.toFixed(2)} on them`));
    out.push('');
  }

  out.push(row('small items merged in the period, by lane', `engine ${fig.engineLoopMerged} · v6 session lane ${lanes.v6 === null ? `not read${lanes.reason ? ` (${files.collapse(lanes.reason, 80)})` : ''}` : lanes.v6}`));
  out.push(row('named by the maintainer, not counted above', `${named.count} items, median ${value(named.median)}`));
  if (credential.taken === 0) out.push("credential waits: not measured, the loop took no item under the hub's identity");
  else out.push(`credential waits with the hub reachable: ${credential.reachable} (with the hub unreachable: ${credential.unreachable}; items the loop took under the hub's identity: ${credential.taken})`);
  // the route window's blocks (#7029), or the one line the window's state gives
  if (fig.route) {
    if (fig.route.window.state === 'on') out.push('');
    out.push(...routeLib.routeLines(fig.route, { safe, points, value }));
  }
  out.push('');

  for (const c of orderChanges(readResult.events)) {
    out.push(`${safe(c.repo, 60)}: the line takes ${c.orderBy === 'priority' ? 'priority first' : 'the oldest grant first again'} since ${c.date}`);
  }
  out.push(`events read ${readResult.read} · malformed ${readResult.malformed.length} · of an unknown kind ${readResult.unknown.length}`);
  for (const m of readResult.malformed) out.push(`  line ${m.line}: ${files.collapse(m.error, 160)}`);
  for (const u of readResult.unknown) out.push(`  line ${u.line}: kind ${safe(u.kind, 60)} is not one the report knows`);
  for (const k of unweighted) out.push(`  no weight for ${safe(k)}`);
  out.push("points are worked out here only, from the events' tokens and weights.json; the baseline is not shown on the hub");
  return `${out.join('\n')}\n`;
}

// The deputy's section (#6815), its lines pushed on `out`, then a blank line. Texts read from events go through `safe`.
function deputyLines({ deputy, out, value, safe, tokens }) {
  out.push('deputy · last 7 days');
  const kinds = [...new Set([...Object.keys(deputy.byKind), ...Object.keys(deputy.passedByKind)])].sort();
  out.push('  answered and passed, by kind of hold');
  for (const k of kinds) out.push(`    ${safe(k, 40)}: answered ${plural(deputy.byKind[k] || 0, 'item', 'items')} · passed ${plural(deputy.passedByKind[k] || 0, 'item', 'items')}`);
  if (!kinds.length) out.push('    none');
  out.push('  by first failing line');
  const lines = Object.entries(deputy.byFailing).sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1));
  for (const [line, n] of lines) out.push(`    ${safe(line, 60)}: ${plural(n, 'item', 'items')}`);
  if (!lines.length) out.push('    none');
  out.push(tokens ? '  tokens today' : '  points today');
  out.push(`    own calls ${value(deputy.day.own)} · trips ${value(deputy.day.trips)} · total ${value(deputy.day.total)}`);
  const short = (l) => String(l.repo).split('/').pop();
  for (const l of deputy.limits) {
    const full = deputy.limits.some((o) => o !== l && short(o) === short(l));
    out.push(row(`    limit in ${safe(full ? String(l.repo) : short(l), 60)}`, l.limit === null ? `${require('./settings').defaultWords('deputy-points')} (default)` : safe(l.limit, 20)));
  }
  for (const t of deputy.drafts || []) {
    const full = deputy.drafts.some((o) => o !== t && short(o) === short(t));
    out.push(`  drafts in ${safe(full ? String(t.repo) : short(t), 60)}`);
    out.push(`    drafts: ${t.drafts} · sent as written ${t.asWritten} · edited ${t.edited} · not used ${t.notUsed} · waiting ${t.waiting}`);
    out.push(`    of the ${t.asWritten + t.edited} sent: ${t.merged} merged · ${t.heldAgain} held again · ${t.stopped} stopped · ${t.open} open`);
  }
  if (tokens) out.push('  tokens only: no weights file');
  for (const warning of deputy.warnings) out.push(`  ${warning}`);
  out.push('');
}

// One repository's stand-ins measure block (#6814), its lines pushed on `out`, then a blank line. Every text read from
// an event goes through `safe`; numbers go through the render's own `count` (questions) and `value` (spend).
function standLines({ stand, out, value, count, safe, machine, tokens, full }) {
  const { repo, switchOn, result, count: counted } = stand;
  const countLines = () => {
    if (!counted) return;
    const { mark, count: c } = counted;
    const total = Object.values(c.questions).reduce((s, n) => s + n, 0);
    out.push(`  since your mark (${safe(mark.markedAt, 40)}): ${total} questions · ${c.merged} merged items`);
    const kinds = measureLib.kindsLargestFirst(c.questions);
    if (kinds.length) out.push(`  by kind: ${kinds.map((k) => `${measureLib.KIND_LABEL[k]}: ${c.questions[k]}`).join(' · ')}`);
  };
  const name = safe(full ? String(repo) : String(repo).split('/').pop(), 60);
  if (!switchOn) {
    out.push(`stand-ins measure · ${name}: Clean accepts was never switched on here`);
    countLines();
    out.push('');
    return;
  }
  const changes = switchOn.changes.map((c) => {
    const date = String(c.at).slice(0, 10);
    return c.value === 'off' ? ` · off on ${date}` : ` · ${safe(c.value, 40)} on ${date}`;
  }).join('');
  const heading = `stand-ins measure · ${name}`;
  const rule = switchOn.rule === null ? '' : `, rule ${switchOn.rule}`;
  out.push(`${heading} · Clean accepts on since ${String(switchOn.at).slice(0, 10)}${rule}${changes}`);
  const latest = result.readings[result.readings.length - 1];
  if (!latest) out.push(`  no reading yet: ${result.merged} of ${measureLib.READING_SIZES[0]} merged items since it was switched on`);
  const kinds = (questions, merged) => measureLib.kindsLargestFirst(questions).map((k) => [measureLib.KIND_LABEL[k], count(questions[k] / merged)]);
  for (const r of result.readings) {
    let fin = 'final';
    if (!r.final) fin = r.finalOn ? `not final until ${r.finalOn}` : `not final: ${r.notAccepted} not accepted yet`;
    out.push(cols(`  reaching you per merged item, at ${r.reading} items`, count(r.perItem), fin));
    for (const [label, v] of kinds(r.questions, r.merged)) out.push(row(`    ${label}`, v));
  }
  const b = result.before;
  const inline = kinds(b.questions, b.merged).map(([label, v]) => `${label} ${v}`).join(' · ');
  out.push(cols(`  the ${b.merged} merged items before`, count(b.perItem), b.merged === 0 ? 'none' : inline));
  if (latest) {
    const by = Object.keys(latest.answers).filter((k) => !Object.hasOwn(measureLib.ANSWER_BY, k)).sort()
      .map((k) => [safe(String(k), 40), latest.answers[k]]);
    const parts = [...Object.entries(measureLib.ANSWER_BY).map(([k, title]) => [title, latest.answers[k] || 0]), ...by]
      .map(([title, n]) => `${title} ${count(n / latest.merged)}`);
    out.push(row('  answers per merged item, by who', parts.join(' · ')));
    out.push(row('  stand-in answers overruled', `${latest.overruled} of ${latest.answers['clean-accepts'] || 0}`));
    const m = result.marked;
    out.push(row('  acceptances asked since marking began', `${m.asked} · needs no reading ${m.marked}, you accepted ${m.acceptedClean} with nothing changed · needs reading ${m.notMarked}`));
    const e = result.answerToEffect;
    out.push(row('  time from an answer to its effect', `median ${duration(e.medianMs)} · most ${duration(e.mostMs)} · ${plural(e.count, 'answer', 'answers')}`));
    out.push(row("  the loop's time waiting for you", `${pct(latest.waitingForYou)} · before ${pct(b.waitingForYou)} · machine-wide`));
  }
  for (const r of result.readings) {
    const before = value(r.before.perMerged);
    let bound = `before ${before} · bound ${value(r.bound)}`;
    if (r.bound === null) bound = `before ${before} · bound ${DASH}`;
    else if (r.overBound) bound = `over the bound ${value(r.bound)}: before ${before}`;
    out.push(cols(`  spend per merged item, at ${r.reading} items`, value(r.perMerged), bound));
    for (const c of measureLib.CAUSES) out.push(row(`    ${measureLib.CAUSE_LABEL[c]}`, value(r.spend[c] / r.merged)));
  }
  const days = result.perDay;
  const avg = (key) => (days.length ? days.reduce((s, x) => s + x[key], 0) / days.length : null);
  out.push(row('  spend per day, last 7 days', `${value(avg('spend'))} ${tokens ? 'tokens' : 'points'} a day · ${count(avg('merged'))} merged items a day`));
  if (tokens) out.push('  spend in tokens: no weights file');
  if (result.pending >= 1) out.push(`  not counted yet: ${plural(result.pending, 'merged item', 'merged items')} not asked the Accept question yet`);
  if (result.leftOut >= 1) {
    out.push(`  left out: ${result.leftOut} items this machine took with an engine that does not read stand-ins ${machine ? `(machine ${safe(machine.slice(0, 4), 8)}…)` : '(machine id not recorded)'}`);
  }
  countLines();
  out.push('');
}

// A repository as `owner/name`: the slug comes from events.jsonl and goes into an API path, so a `..` or any other
// character there is not sent.
const SLUG = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;

// The small items v6's session lane closed in the period: closed as completed, inside [since, until], not merged
// by the engine. Any unread repository makes the whole line unread. `githubFor(slug)` gives the client for a
// repository's host; a single `github` serves every repository.
function laneCount({ github, githubFor = () => github, repos, since, until, engineMerged }) {
  const from = Date.parse(since);
  const to = Date.parse(until);
  let v6 = 0;
  try {
    for (const slug of repos) {
      if (typeof slug !== 'string' || !SLUG.test(slug)) return { v6: null, reason: `${files.collapse(slug, 60)} is not an owner/name repository` };
      // `since` filters on the issue's updated time, not its close: an issue closed at or after `since` was updated at
      // or after it too, so none is missed. The close time is filtered below.
      const r = githubFor(slug).api(['--paginate', `repos/${slug}/issues?state=closed&labels=size:low&since=${encodeURIComponent(since)}&per_page=100`,
        '--jq', '.[] | select(.pull_request == null) | {number, closed_at, state_reason}'], 'list issues');
      if (r.failure || r.status || typeof r.stdout !== 'string') return { v6: null, reason: unreadReason(r) };
      for (const line of r.stdout.split(/\r?\n/)) {
        if (line.trim() === '') continue;
        const issue = JSON.parse(line);
        const closed = Date.parse(issue.closed_at);
        if (issue.state_reason === 'completed' && closed >= from && closed <= to && !engineMerged.has(`${slug}#${issue.number}`)) v6 += 1;
      }
    }
  } catch (err) {
    if (!isExpectedFault(err)) throw err;
    return { v6: null, reason: err.message };
  }
  return { v6 };
}

// A host or credential error (`Error`s from claim.js) and a JSON parse error are expected; a fault in the
// report's own code (TypeError, ReferenceError, ...) is not and must propagate.
const PROGRAMMING_FAULTS = [TypeError, ReferenceError, RangeError, EvalError, URIError];
const isExpectedFault = (err) => err instanceof Error && !PROGRAMMING_FAULTS.some((C) => err instanceof C);
const unreadReason = (r) => {
  if (r.failure) return String(r.failure);
  if (r.status) return `HTTP ${r.status}`;
  if (r.error) return String(r.error);
  return 'no output';
};

// Each repository's GitHub host, as the engine works it out (engine.js workLoop's githubFor): the repository of the
// checkout the command is typed in is on that checkout's host (`deps.checkoutOrigin`, gateOriginRepo's result), and
// any other on github.com. A named item also keeps the host it was named on (named-items.json); the checkout's host
// wins over it. A named-items.json that cannot be read throws, and the lane line says why it is not read.
function repoHosts(dir, deps) {
  const hosts = new Map();
  for (const e of paths.readNamed(dir)) if (e.host) hosts.set(e.repo, e.host);
  const origin = typeof deps.checkoutOrigin === 'function' ? deps.checkoutOrigin() : null;
  if (origin && origin.spec) hosts.set(`${origin.spec.owner}/${origin.spec.repo}`, origin.spec.host);
  return hosts;
}

// The route window's readers (#7029): the window from each repository's setting merge, then, when it is on, every GitHub read the blocks need, one paged
// call per repository per kind. A read that fails is { notRead } for its own rows; -> { window, ...reads } | null when no repository is served or named.
function readRoute({ facts, inputs, dir, githubFor, now }) {
  const nowIso = new Date(now).toISOString();
  // the repositories the engine serves (repositories.json), plus any the events name that are no longer on it: a served repository with no event yet
  // still has to hold the setting line before the window opens. An unreadable repositories.json throws, and the window is unread with that reason.
  const repos = [...new Set([...paths.readRepositories(dir), ...facts.events.filter((e) => e.kind !== 'counted' && typeof e.repo === 'string').map((e) => e.repo)])].sort();
  if (repos.length === 0) return null;
  const items = [...facts.items.values()];
  const mediumLands = [];
  for (const f of items) {
    const land = f.takenAt !== null && routeLib.routeOf(f) === 'medium' ? f.events.find(isLand) : undefined;
    if (land) mediumLands.push({ repo: f.repo, at: land.at });
  }
  const window = routeLib.readWindow({ githubFor, repos, mediumLands, now: nowIso });
  if (window.state !== 'on') return { window };
  const endMs = Date.parse(window.end);
  const earliestMs = Date.parse(window.earliest);
  const engineRelease = files.engineVersion();
  const claims = routeLib.readSessionClaims({ githubFor, repos, since: window.earliest });
  const lane = routeLib.readLane({
    githubFor, repos, since: window.earliest, until: new Date(Math.min(endMs, Date.parse(nowIso))).toISOString(),
    engineMerged: items.filter((f) => f.events.some(isLand)).map((f) => f.key),
    givenBackKeys: items.filter((f) => f.events.some((e) => e.kind === 'given-back' && ms(e) >= earliestMs && ms(e) <= endMs)).map((f) => f.key),
    engineRelease, claimRows: claims,
  });
  const editLeftOpen = routeLib.readEditLeft({ githubFor, repos });
  // the failing-base issues the window's rows can use, read for the times they were made ready: each repository's open one in bases.json, the ones
  // a fix run in the window is recorded under (a fixRuns row's `at`: when the run started; rows are kept forever, so older ones are left out)
  const read = baseState.readBasesChecked(dir);
  const entries = read.state ? Object.entries(read.state.repos) : [];
  const numbers = new Map(); // `${slug}#${number}` -> { slug, number }, each issue once
  const ask = (slug, number) => numbers.set(`${slug}#${number}`, { slug, number });
  const runInWindow = (r) => isObject(r) && typeof r.at === 'string' && Date.parse(r.at) >= earliestMs;
  for (const [slug, e] of entries) {
    if (e && e.failing && Number.isInteger(e.failing.issue)) ask(slug, e.failing.issue);
    for (const [key, rows] of Object.entries((e && e.fixRuns) || {})) if (Number.isInteger(Number(key)) && Array.isArray(rows) && rows.some(runInWindow)) ask(slug, Number(key));
  }
  // and the ones the failing-base issues' markers name: one search per repository with a failing-base wait in the window, kept for the failing-base rows
  const startMs = Date.parse(window.start);
  const episodeRepos = new Set(facts.events.filter((e) => e.kind === 'waiting' && e.cause === 'base-failed' && typeof e.repo === 'string' && ms(e) >= startMs && ms(e) <= endMs).map((e) => e.repo));
  const markerIssues = routeLib.readMarkerIssues({ githubFor, repos: [...episodeRepos].sort() });
  for (const [slug, bySha] of markerIssues) if (bySha instanceof Map) for (const number of bySha.values()) ask(slug, number);
  const readyAt = routeLib.readyAtOf({ githubFor, issues: [...numbers.values()] });
  const acts = routeLib.readOtherActs({ githubFor, repos: window.repos, window, stamps: inputs.stamps, readyAt });
  // the bases that passed on this machine: each repository's last pass and the passes bases.json keeps (`passes`, the last 60 days)
  const passedBases = read.notRead !== undefined ? { notRead: read.notRead } : entries.flatMap(([, e]) => [
    ...(e && e.lastPass && typeof e.lastPass.base === 'string' ? [e.lastPass.base] : []),
    ...(e && Array.isArray(e.passes) ? e.passes.filter((p) => isObject(p) && typeof p.base === 'string').map((p) => p.base) : []),
  ]);
  const sandbox = routeLib.readSandboxCheck({ githubFor, repos: window.repos, window, passedBases });
  const setAside = routeLib.readSetAside({ githubFor, facts, window });
  return { window, lane, claims, editLeftOpen, readyAt, acts, bases: { dir }, sandbox, engineRelease, markerIssues, setAside };
}

async function runReport(args, deps) {
  if (args.length > 0) { deps.stdout(`${USAGE}\n`); return 2; }
  let dir;
  try { dir = lock.engineDir(deps.env); } catch (err) { deps.stdout(`${files.collapse(err.message, 300)}\n`); return 2; }
  const proc = shapes.loadProcess();
  const inputs = readInputs(dir, deps.engineDir ? { engineDir: deps.engineDir } : {});
  const readResult = { ...readEvents(inputs.eventsText, { process: proc }), inputs };
  const facts = itemFacts(readResult.events, { since: inputs.period.ok ? period.sinceOf(inputs.period.ok) : null });
  const weightsOk = inputs.weights.ok || null;
  const weighed = weigh(readResult.events, weightsOk);
  const now = typeof deps.now === 'function' ? deps.now : () => new Date();
  const figureInputs = { facts, weighed, weights: inputs.weights, baseline: inputs.baseline, baselineMedium: inputs.baselineMedium, process: proc, verdicts: inputs.verdicts, comparison: inputs.comparison, now: now() };
  const input = decode(figureInputs);
  let fig = figures(figureInputs, input);
  let lanes = { v6: null };
  // each repository's client, on its host (repoHosts); null when the hosts could not be worked out, `hostFault` saying why
  let githubFor = null;
  let hostFault = null;
  try {
    const hosts = repoHosts(dir, deps);
    const githubs = new Map();
    githubFor = (slug) => {
      const host = hosts.get(slug) || HUB;
      const key = `${host} ${slug}`;
      if (!githubs.has(key)) githubs.set(key, deps.createGithub({ host, slug, dir }));
      return githubs.get(key);
    };
  } catch (err) {
    if (!isExpectedFault(err)) throw err;
    hostFault = err.message;
  }
  if (facts.period && facts.now !== null) {
    const repos = [...new Set([...facts.loop.filter((f) => f.inPeriod), ...facts.named].map((f) => f.repo))].sort();
    const until = new Date(untilOf(facts.period, facts.now)).toISOString();
    try {
      lanes = githubFor === null ? { v6: null, reason: hostFault } : laneCount({ githubFor, repos, since: facts.period.start, until, engineMerged: fig.engineMerged });
    } catch (err) {
      if (!isExpectedFault(err)) throw err;
      lanes = { v6: null, reason: err.message };
    }
  }
  // the route window's reads (#7029), whatever the loop's period: the window is keyed to the setting's merge, and its sets hold named items too.
  // A host that could not be worked out is the window's unread reason; with no repository served or named there is nothing to read (null).
  let routeReads = null;
  try {
    routeReads = githubFor === null ? { window: { state: 'unread', reason: hostFault } } : readRoute({ facts, inputs, dir, githubFor, now: now() });
  } catch (err) {
    if (!isExpectedFault(err)) throw err;
    routeReads = { window: { state: 'unread', reason: err.message } };
  }
  if (routeReads !== null) fig = { ...fig, route: routeBlocks({ input, facts, stamps: inputs.stamps, reads: routeReads, now: figureInputs.now }) };
  const credential = credentialMeasure({ events: readResult.events, facts, chosenAt: identity.read(dir).chosenAt });
  deps.stdout(render({ figures: fig, readResult, unweighted: weighed.unweighted, lanes, credential, machine: lock.readMachineId(dir) }));
  return 0;
}

// -> the `measured` event bodies to publish: one per reached reading of every repository Clean accepts was ever switched on
// in (not only the period's), by repository then reading; [] when there are none. Reads the engine's folder, never GitHub,
// and writes nothing. `now` is the clock the readings' finality is judged by.
function measuredEventsOf(dir, { now } = {}) {
  const inputs = readInputs(dir);
  const read = readEvents(inputs.eventsText, { process: shapes.loadProcess() });
  const facts = itemFacts(read.events);
  const weighed = weigh(read.events, inputs.weights.ok || null);
  const repos = [...new Set(read.events.filter((e) => e.kind === 'decided' && e.decision === 'set' && e.setting === 'clean-accepts'
    && typeof e.repo === 'string').map((e) => e.repo))];
  const bodies = [];
  for (const { repo, switchOn, result } of standsFigures({ facts, weighed, now, repos })) {
    if (!result) continue;
    for (const reading of result.readings) bodies.push(measureLib.measuredEvent(repo, result, reading, switchOn));
  }
  return bodies;
}

// The `counted` bodies (#6953): one per repository with a mark in force, sorted by slug, read like measuredEventsOf.
// Independent of Clean accepts: the mark alone decides. `now` is accepted for the caller's symmetry; the count reads none.
function countedEventsOf(dir, { now } = {}) {
  const inputs = readInputs(dir);
  const read = readEvents(inputs.eventsText, { process: shapes.loadProcess() });
  const facts = itemFacts(read.events);
  const bodies = [];
  for (const repo of measureLib.markedReposOf(read.events)) {
    const mark = measureLib.markOf(read.events, repo);
    bodies.push(measureLib.countedEvent(repo, mark, measureLib.countSince({ facts, repo, mark, isLand })));
  }
  return bodies;
}

module.exports = { standInAnswers, readEvents, itemFacts, isLand, blockTokens, weigh, readJson, itemPoints, readInputs, decode, figures, routeBlocks, orderChanges, render, laneCount, credentialMeasure, runReport, timeSplit, standsFigures, measuredEventsOf, draftTally, givenBackCounts, doorColumn, doorColumns, DOOR_NEEDS, countedEventsOf, USAGE, DAY_MS, PERIOD_ITEMS, PERIOD_DAYS };
