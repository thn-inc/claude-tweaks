'use strict';
// The engine's shared file shapes (#6382): data, validators and the fit rule. No engine logic.
// Every validator returns { ok, errors } and accepts unknown extra fields.
const fs = require('node:fs');
const path = require('node:path');

const ENGINE_DIR = path.join(__dirname, '..', '..', '..', 'engine');

// ---- shared helpers ----

const result = (errors) => ({ ok: errors.length === 0, errors });

const isInt = (v) => Number.isInteger(v);
const isPosInt = (v) => isInt(v) && v >= 1;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;

function checkVersion(value, key) {
  return isPosInt(value) ? [] : [`${key} must be an integer >= 1`];
}

// ---- process data ----

const PROCESS_PATH = path.join(ENGINE_DIR, 'process.json');
const BRIEFS_DIR = path.join(ENGINE_DIR, 'briefs');

const PROCESS_REQUIRED = Object.freeze([
  'process', 'version', 'routes', 'roundTrips', 'waitingForYou', 'worker', 'stations', 'handoffCard', 'fit',
]);
const WORKER_STEP_REQUIRED = Object.freeze(['brief', 'tier', 'tools', 'turns', 'context', 'tries', 'due']);
const WORKER_ONLY_KEYS = Object.freeze([...WORKER_STEP_REQUIRED, 'material']);

function loadProcess(file = PROCESS_PATH) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function validateProcess(proc) {
  const errors = [];
  if (!isObject(proc)) return result(['process data must be an object']);
  for (const key of PROCESS_REQUIRED) {
    if (!(key in proc)) errors.push(`${key} is required`);
  }
  if ('process' in proc && !isNonEmptyString(proc.process)) errors.push('process must be a non-empty string');
  if ('version' in proc) errors.push(...checkVersion(proc.version, 'version'));
  for (const key of ['roundTrips', 'waitingForYou', 'handoffCard']) {
    if (key in proc && !isPosInt(proc[key])) errors.push(`${key} must be a positive integer`);
  }
  if ('worker' in proc) {
    if (!isObject(proc.worker)) errors.push('worker must be an object');
    else {
      for (const key of ['silence', 'commandOutput']) {
        if (!isPosInt(proc.worker[key])) errors.push(`worker.${key} must be a positive integer`);
      }
    }
  }
  const briefs = isObject(proc.fit) && isObject(proc.fit.briefs) ? proc.fit.briefs : {};
  if ('fit' in proc) {
    if (!isObject(proc.fit)) errors.push('fit must be an object');
    else {
      for (const key of ['fixedLoad', 'charsPerToken']) {
        if (!isPosInt(proc.fit[key])) errors.push(`fit.${key} must be a positive integer`);
      }
      if (!isObject(proc.fit.briefs)) errors.push('fit.briefs must be an object');
      else {
        for (const [name, n] of Object.entries(proc.fit.briefs)) {
          if (!isPosInt(n)) errors.push(`fit.briefs.${name} must be a positive integer`);
        }
      }
    }
  }
  const stations = isObject(proc.stations) ? proc.stations : null;
  if ('stations' in proc && !stations) errors.push('stations must be an object');
  if ('routes' in proc) {
    if (!isObject(proc.routes)) errors.push('routes must be an object');
    else {
      for (const [route, list] of Object.entries(proc.routes)) {
        if (!Array.isArray(list)) { errors.push(`routes.${route} must be an array`); continue; }
        for (const s of list) {
          if (!stations || !Object.prototype.hasOwnProperty.call(stations, s)) {
            errors.push(`routes.${route} names unknown station ${JSON.stringify(s)}`);
          }
        }
      }
    }
  }
  if (stations) {
    for (const [station, steps] of Object.entries(stations)) {
      if (!Array.isArray(steps) || steps.length === 0) {
        errors.push(`stations.${station} must be a non-empty array`);
        continue;
      }
      const seen = new Set();
      for (const step of steps) {
        errors.push(...validateStep(station, step, stations, briefs));
        if (isObject(step) && isNonEmptyString(step.step)) {
          if (seen.has(step.step)) errors.push(`${station}.${step.step}: duplicate step name in one station`);
          seen.add(step.step);
        }
      }
    }
  }
  return result(errors);
}

function validateStep(station, step, stations, briefs) {
  if (!isObject(step)) return [`${station}: every step must be an object`];
  const name = isNonEmptyString(step.step) ? `${station}.${step.step}` : `${station}.?`;
  const errors = [];
  if (!isNonEmptyString(step.step)) errors.push(`${name}: step must be a non-empty string`);
  if ('back-to' in step && !Object.prototype.hasOwnProperty.call(stations, step['back-to'])) {
    errors.push(`${name}: back-to names unknown station ${JSON.stringify(step['back-to'])}`);
  }
  if (step.by === 'code') {
    for (const key of WORKER_ONLY_KEYS) {
      if (key in step) errors.push(`${name}: a code step must not carry ${key}`);
    }
  } else if (step.by === 'worker') {
    for (const key of WORKER_STEP_REQUIRED) {
      if (!(key in step)) errors.push(`${name}: a worker step requires ${key}`);
    }
    if ('brief' in step && !(isNonEmptyString(step.brief) && Object.prototype.hasOwnProperty.call(briefs, step.brief))) {
      errors.push(`${name}: brief must be a key of fit.briefs`);
    }
    if ('tier' in step && !isNonEmptyString(step.tier)) errors.push(`${name}: tier must be a string`);
    if ('tools' in step && !(Array.isArray(step.tools) && step.tools.length > 0 && step.tools.every(isNonEmptyString))) {
      errors.push(`${name}: tools must be a non-empty string array`);
    }
    for (const key of ['turns', 'context', 'tries', 'due']) {
      if (key in step && !isPosInt(step[key])) errors.push(`${name}: ${key} must be a positive integer`);
    }
    if ('material' in step) {
      if (!isObject(step.material)) errors.push(`${name}: material must be an object`);
      else {
        for (const [k, n] of Object.entries(step.material)) {
          if (!isPosInt(n)) errors.push(`${name}: material.${k} must be a positive integer`);
        }
      }
    }
  } else {
    errors.push(`${name}: by must be "code" or "worker"`);
  }
  return errors;
}

function stepsWhere(proc, keep) {
  const out = new Map();
  const seen = new Set();
  for (const [station, steps] of Object.entries(proc.stations)) {
    for (const step of steps) {
      const key = `${station}.${step.step}`;
      if (seen.has(key)) throw new Error(`duplicate step ${key} in process data`);
      seen.add(key);
      if (keep(step)) out.set(key, step);
    }
  }
  return out;
}

const workerSteps = (proc) => stepsWhere(proc, (s) => s.by === 'worker');
const knownSteps = (proc) => new Set(stepsWhere(proc, () => true).keys());

// ---- the fit rule ----

const tokensFor = (chars, charsPerToken) => Math.ceil(chars / charsPerToken);

function checkFit(proc, { measuredBriefs = {} } = {}) {
  const { fixedLoad, charsPerToken, briefs } = proc.fit;
  const cardTokens = tokensFor(proc.handoffCard, charsPerToken);
  const out = [];
  for (const [name, step] of workerSteps(proc)) {
    if (!isPosInt(briefs[step.brief])) {
      throw new Error(`${name}: brief ${JSON.stringify(step.brief)} has no pinned size in fit.briefs`);
    }
    const briefTokens = Math.max(briefs[step.brief], measuredBriefs[step.brief] ?? 0);
    let sum = fixedLoad + briefTokens + cardTokens;
    for (const chars of Object.values(step.material || {})) sum += tokensFor(chars, charsPerToken);
    const limit = step.context / 2;
    out.push({ step: name, sum, limit, ok: sum < limit });
  }
  return out;
}

// ---- event lines and the checkpoint ----

const EXAMPLES_DIR = path.join(ENGINE_DIR, 'examples');
// The version each shape's examples carry (a validator accepts any integer >= 1).
const VERSIONS = { event: 2, checkpoint: 1 };

const EVENT_KINDS = Object.freeze([
  'planned', 'started', 'finished', 'sent-back', 'interrupted', 'waiting', 'held', 'decided', 'stopped',
]);
const EVENT_REQUIRED = Object.freeze(['v', 'key', 'at', 'repo', 'item', 'order', 'account', 'kind']);
const EVENT_KIND_REQUIRED = Object.freeze({
  planned: Object.freeze(['process', 'route', 'stations', 'card', 'models', 'mode']),
  started: Object.freeze(['station', 'step', 'try', 'due']),
  finished: Object.freeze(['station', 'step', 'try', 'outcome']),
  'sent-back': Object.freeze(['to', 'reason']),
  interrupted: Object.freeze([]),
  waiting: Object.freeze(['reason']),
  decided: Object.freeze(['decision', 'by']),
  held: Object.freeze(['text']),
  stopped: Object.freeze([]),
});
const WORKER_REQUIRED = Object.freeze(['model', 'effort', 'turns', 'firstTurn', 'tokens']);
const FINISHED_WORKER_REQUIRED = Object.freeze(['rewritten']);
const TOKEN_KINDS = Object.freeze(['input', 'output', 'cacheWrite', 'cacheRead']);
const READINGS_REQUIRED = Object.freeze(['instruction', 'sensitive', 'asked']);
const CHECKPOINT_REQUIRED = Object.freeze([
  'v', 'item', 'process', 'route', 'card', 'branch', 'models', 'commit', 'pushed', 'last',
  'roundTrips', 'restarts', 'worker', 'pr', 'at',
]);
const LAST_REQUIRED = Object.freeze(['station', 'step', 'try']);

// Allowed types per known field; a known field's types are frozen.
const FIELD_TYPES = Object.freeze({
  event: Object.freeze({
    v: ['integer'], key: ['string'], at: ['string'], repo: ['string'], item: ['integer'],
    order: ['null', 'integer'], account: ['string'], kind: ['string'], station: ['string'],
    step: ['string'], try: ['integer'], due: ['string'], outcome: ['string'], ms: ['integer'],
    to: ['string'], reason: ['string'], text: ['string'], decision: ['string'], by: ['string'],
    process: ['string'], route: ['string'], stations: ['array'], card: ['string'], models: ['object'],
    mode: ['string'], worker: ['object'], readings: ['object'],
  }),
  checkpoint: Object.freeze({
    v: ['integer'], item: ['string'], process: ['string'], route: ['string'], card: ['string'],
    branch: ['string'], commit: ['string'], at: ['string'], models: ['object'], pushed: ['boolean'],
    last: ['object'], roundTrips: ['integer'], restarts: ['object'], worker: ['null', 'object'],
    pr: ['null', 'integer'],
  }),
});

const typeOf = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (isInt(value)) return 'integer';
  return typeof value;
};
const hasType = (value, allowed) => {
  const t = typeOf(value);
  return allowed.includes(t) || (t === 'integer' && allowed.includes('number'));
};

function typeErrors(shape, obj) {
  const types = FIELD_TYPES[shape] || {};
  const errors = [];
  for (const [field, allowed] of Object.entries(types)) {
    if (field in obj && !hasType(obj[field], allowed)) {
      errors.push(`${field} must be ${allowed.join(' or ')}`);
    }
  }
  return errors;
}

function validateReadings(readings) {
  if (!isObject(readings)) return ['readings must be an object'];
  const errors = [];
  for (const key of READINGS_REQUIRED) {
    if (!(key in readings)) errors.push(`readings.${key} is required`);
  }
  for (const key of ['instruction', 'sensitive']) {
    if (!(key in readings)) continue;
    const r = readings[key];
    if (!isObject(r)) errors.push(`readings.${key} must be an object`);
    else {
      if (typeof r.yes !== 'boolean') errors.push(`readings.${key}.yes must be a boolean`);
      if (typeof r.why !== 'string') errors.push(`readings.${key}.why must be a string`);
    }
  }
  if ('asked' in readings && typeof readings.asked !== 'string') errors.push('readings.asked must be a string');
  return errors;
}

function workerErrors(worker, required) {
  if (!isObject(worker)) return ['worker must be an object'];
  const errors = [];
  for (const key of required) {
    if (!(key in worker)) errors.push(`worker.${key} is required`);
  }
  for (const key of ['model', 'effort']) {
    if (key in worker && typeof worker[key] !== 'string') errors.push(`worker.${key} must be a string`);
  }
  for (const key of ['turns', 'firstTurn', 'rewritten']) {
    if (key in worker && !(isInt(worker[key]) && worker[key] >= 0)) {
      errors.push(`worker.${key} must be a non-negative integer`);
    }
  }
  if ('tokens' in worker) {
    if (!isObject(worker.tokens)) errors.push('worker.tokens must be an object');
    else {
      for (const key of TOKEN_KINDS) {
        if (!(isInt(worker.tokens[key]) && worker.tokens[key] >= 0)) {
          errors.push(`worker.tokens.${key} must be a non-negative integer`);
        }
      }
    }
  }
  return errors;
}

let shippedProcess = null;
const shippedProcessOnce = () => (shippedProcess ??= loadProcess());

function validateEvent(event, { process: proc = shippedProcessOnce() } = {}) {
  if (!isObject(event)) return result(['event must be an object']);
  const errors = [];
  for (const key of EVENT_REQUIRED) {
    if (!(key in event)) errors.push(`${key} is required`);
  }
  if ('v' in event) errors.push(...checkVersion(event.v, 'v'));
  const known = EVENT_KINDS.includes(event.kind);
  if ('kind' in event && !known) errors.push(`kind ${JSON.stringify(event.kind)} is not one of ${EVENT_KINDS.join(', ')}`);
  if (known) {
    for (const key of EVENT_KIND_REQUIRED[event.kind]) {
      if (!(key in event)) errors.push(`${event.kind} event requires ${key}`);
    }
  }
  errors.push(...typeErrors('event', event));
  if (event.kind === 'finished' && typeof event.station === 'string' && typeof event.step === 'string') {
    const name = `${event.station}.${event.step}`;
    if (!knownSteps(proc).has(name)) errors.push(`finished event names unknown step ${name}`);
    else if (workerSteps(proc).has(name)) {
      if (!('worker' in event)) errors.push(`worker is required on a finished ${name} event`);
      else errors.push(...workerErrors(event.worker, [...WORKER_REQUIRED, ...FINISHED_WORKER_REQUIRED]));
    } else if ('worker' in event) errors.push(...workerErrors(event.worker, WORKER_REQUIRED));
  } else if ('worker' in event) {
    errors.push(...workerErrors(event.worker, WORKER_REQUIRED));
  }
  if ('readings' in event) errors.push(...validateReadings(event.readings));
  return result(errors);
}

function validateCheckpoint(checkpoint) {
  if (!isObject(checkpoint)) return result(['checkpoint must be an object']);
  const errors = [];
  for (const key of CHECKPOINT_REQUIRED) {
    if (!(key in checkpoint)) errors.push(`${key} is required`);
  }
  if ('v' in checkpoint) errors.push(...checkVersion(checkpoint.v, 'v'));
  if (isObject(checkpoint.last)) {
    for (const key of LAST_REQUIRED) {
      if (!(key in checkpoint.last)) errors.push(`last.${key} is required`);
    }
    for (const key of ['station', 'step']) {
      if (key in checkpoint.last && typeof checkpoint.last[key] !== 'string') errors.push(`last.${key} must be a string`);
    }
    if ('try' in checkpoint.last && !isInt(checkpoint.last.try)) errors.push('last.try must be an integer');
  }
  errors.push(...typeErrors('checkpoint', checkpoint));
  return result(errors);
}

function parseEventLines(text) {
  const out = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (raw.trim() === '') return;
    const line = i + 1;
    try {
      out.push({ line, event: JSON.parse(raw) });
    } catch (err) {
      out.push({ line, error: `line ${line} is not JSON: ${err.message}` });
    }
  });
  return out;
}

module.exports = {
  result, checkVersion,
  PROCESS_PATH, BRIEFS_DIR, PROCESS_REQUIRED, WORKER_STEP_REQUIRED,
  loadProcess, validateProcess, workerSteps, knownSteps,
  tokensFor, checkFit,
  EXAMPLES_DIR, VERSIONS, EVENT_KINDS, EVENT_REQUIRED, EVENT_KIND_REQUIRED, WORKER_REQUIRED,
  FINISHED_WORKER_REQUIRED, TOKEN_KINDS, READINGS_REQUIRED, CHECKPOINT_REQUIRED, FIELD_TYPES,
  typeErrors, validateReadings, validateEvent, validateCheckpoint, parseEventLines,
};
