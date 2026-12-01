'use strict';
// The engine report's reader (#6394). It reads the engine's events.jsonl text, counts what it cannot use
// (malformed lines, unknown kinds) instead of dropping it silently, and works out each item's state and the
// report's period. It writes nothing. Points come only from `baseline.pointsOf`, never from here.
const shapes = require('./shapes');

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

module.exports = { readEvents, itemFacts, DAY_MS, PERIOD_ITEMS, PERIOD_DAYS };
