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
  for (const [station, steps] of Object.entries(proc.stations)) {
    for (const step of steps) {
      if (keep(step)) out.set(`${station}.${step.step}`, step);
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

module.exports = {
  result, checkVersion,
  PROCESS_PATH, BRIEFS_DIR, PROCESS_REQUIRED, WORKER_STEP_REQUIRED,
  loadProcess, validateProcess, workerSteps, knownSteps,
  tokensFor, checkFit,
};
