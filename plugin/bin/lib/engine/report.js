'use strict';
// The engine report's reader (#6394). It reads the engine's events.jsonl text, counts what it cannot use
// (malformed lines, unknown kinds) instead of dropping it silently, and works out each item's state and the
// report's period. It writes nothing. Points come only from `baseline.pointsOf`, never from here.
const path = require('node:path');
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
  return { now, period, loop, named, loopKeys: new Set(loop.map((f) => f.key)), items };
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

module.exports = { readEvents, itemFacts, blockTokens, weigh, readInputs, DAY_MS, PERIOD_ITEMS, PERIOD_DAYS };
