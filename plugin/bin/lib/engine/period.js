'use strict';
// The measured period's end and the maintainer's answer to it (#6395): the period's state read from the events, and
// the three files beside them in the engine's folder. `period.json` holds the answers and the keep phase,
// `merge-check-verdicts.json` the one-time old merge check (appended, never overwritten), and
// `admission-comparison.json` the two admissions compared before `keep`. Their validators live here, as baseline.js
// keeps validateBaseline, not in shapes.js: these files are this machine's own and are never shared.
const path = require('node:path');
const files = require('./files');
const { result, isIsoTime, isSlug } = require('./shapes');

// report.js is required when used, not at load: report.js reads this module's files, so a load-time require would
// hand one of the two a half-built exports object.
const report = () => require('./report');

const PERIOD_FILE = 'period.json';
const VERDICTS_FILE = 'merge-check-verdicts.json';
const COMPARISON_FILE = 'admission-comparison.json';
const ANSWERS = Object.freeze(['keep', 'another', 'stop']);
const MAX_TEXT = 2000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPosInt = (v) => Number.isInteger(v) && v >= 1;
const isText = (v) => typeof v === 'string' && v.length <= MAX_TEXT;
const isNumList = (v) => Array.isArray(v) && v.every(isPosInt);
const orNull = (test) => (v) => v === null || test(v);

// ---- validators ----

function answerErrors(a, i) {
  const at = `answers[${i}]`;
  if (!isObject(a)) return [`${at} must be an object`];
  const errors = [];
  if (!ANSWERS.includes(a.answer)) errors.push(`${at}.answer must be one of ${ANSWERS.join(', ')}`);
  if (!isIsoTime(a.at)) errors.push(`${at}.at must be an ISO 8601 time with a time zone`);
  if (typeof a.carriedOut !== 'boolean') errors.push(`${at}.carriedOut must be a boolean`);
  if ('change' in a && !isText(a.change)) errors.push(`${at}.change must be a string of at most ${MAX_TEXT} characters`);
  if ('note' in a && !isText(a.note)) errors.push(`${at}.note must be a string of at most ${MAX_TEXT} characters`);
  if ('prs' in a && !isNumList(a.prs)) errors.push(`${at}.prs must be a list of pull request numbers`);
  return errors;
}

function phase1Errors(p) {
  if (p === null) return [];
  if (!isObject(p)) return ['phase1 must be null or an object'];
  const errors = [];
  if ('record' in p && !isPosInt(p.record)) errors.push('phase1.record must be an integer >= 1');
  if (!isPosInt(p.pr)) errors.push('phase1.pr must be an integer >= 1');
  if (!isText(p.url) || !p.url) errors.push('phase1.url must be a non-empty string');
  if ('mergeCommit' in p && !orNull((v) => typeof v === 'string' && /^[0-9a-f]{7,64}$/.test(v))(p.mergeCommit)) {
    errors.push('phase1.mergeCommit must be a commit sha or null');
  }
  if ('release' in p && !orNull(isText)(p.release)) errors.push('phase1.release must be a string or null');
  if ('sessionAt' in p && !orNull(isIsoTime)(p.sessionAt)) errors.push('phase1.sessionAt must be an ISO 8601 time or null');
  return errors;
}

function validatePeriod(doc) {
  if (!isObject(doc)) return result(['period must be an object']);
  const errors = [];
  if (doc.v !== 1) errors.push('v must be 1');
  if (![0, 1, 2].includes(doc.phase)) errors.push('phase must be 0, 1 or 2');
  if (!Array.isArray(doc.answers)) errors.push('answers must be an array');
  else doc.answers.forEach((a, i) => errors.push(...answerErrors(a, i)));
  if ('phase1' in doc) errors.push(...phase1Errors(doc.phase1));
  if ('phase2Record' in doc && !isPosInt(doc.phase2Record)) errors.push('phase2Record must be an integer >= 1');
  return result(errors);
}

function verdictErrors(e, i) {
  const at = `entries[${i}]`;
  if (!isObject(e)) return [`${at} must be an object`];
  const errors = [];
  if (!isSlug(e.repo)) errors.push(`${at}.repo must be owner/name`);
  if (!isPosInt(e.item)) errors.push(`${at}.item must be an integer >= 1`);
  if (!orNull(isPosInt)(e.pr)) errors.push(`${at}.pr must be an integer >= 1 or null`);
  if (!orNull((v) => typeof v === 'boolean')(e.wouldSendToHuman)) errors.push(`${at}.wouldSendToHuman must be a boolean or null`);
  if (!isText(e.reason)) errors.push(`${at}.reason must be a string of at most ${MAX_TEXT} characters`);
  if (!isIsoTime(e.at)) errors.push(`${at}.at must be an ISO 8601 time with a time zone`);
  return errors;
}

function validateVerdicts(doc) {
  if (!isObject(doc)) return result(['verdicts must be an object']);
  const errors = [];
  if (doc.v !== 1) errors.push('v must be 1');
  if (!Array.isArray(doc.entries)) errors.push('entries must be an array');
  else doc.entries.forEach((e, i) => errors.push(...verdictErrors(e, i)));
  return result(errors);
}

function validateComparison(doc) {
  if (!isObject(doc)) return result(['comparison must be an object']);
  const errors = [];
  if (doc.v !== 1) errors.push('v must be 1');
  if (!isIsoTime(doc.at)) errors.push('at must be an ISO 8601 time with a time zone');
  if (!Array.isArray(doc.repositories)) errors.push('repositories must be an array');
  else {
    doc.repositories.forEach((r, i) => {
      const at = `repositories[${i}]`;
      if (!isObject(r)) { errors.push(`${at} must be an object`); return; }
      if (!isSlug(r.repo)) errors.push(`${at}.repo must be owner/name`);
      if (!isNumList(r.driverAdmits)) errors.push(`${at}.driverAdmits must be a list of issue numbers`);
      if (!isNumList(r.engineWouldNotTake)) errors.push(`${at}.engineWouldNotTake must be a list of issue numbers`);
    });
  }
  return result(errors);
}

// ---- files ----

// The parsed file, null when it is absent; a link is refused (files.readText), and a file that does not parse or
// fails its validator throws `{name} is not valid: …`.
function readChecked(dir, name, validate) {
  const text = files.readText(path.join(dir, name));
  if (text === null) return null;
  let doc;
  try { doc = JSON.parse(text); } catch (err) { throw new Error(`${name} is not valid: ${err.message}`); }
  const checked = validate(doc);
  if (!checked.ok) throw new Error(`${name} is not valid: ${checked.errors.join('; ')}`);
  return doc;
}

function writeChecked(dir, name, validate, doc) {
  const checked = validate(doc);
  if (!checked.ok) throw new Error(`${name} is not valid: ${checked.errors.join('; ')}`);
  files.writeJsonAtomic(path.join(dir, name), doc);
}

const readPeriod = (dir) => readChecked(dir, PERIOD_FILE, validatePeriod) ?? { v: 1, answers: [], phase: 0 };
const writePeriod = (dir, doc) => writeChecked(dir, PERIOD_FILE, validatePeriod, doc);
const readVerdicts = (dir) => readChecked(dir, VERDICTS_FILE, validateVerdicts);
const readComparison = (dir) => readChecked(dir, COMPARISON_FILE, validateComparison);
const writeComparison = (dir, doc) => writeChecked(dir, COMPARISON_FILE, validateComparison, doc);

// The verdicts file only grows: the new entries go after the ones already written, which are kept as they were read.
function appendVerdicts(dir, entries) {
  const current = readVerdicts(dir) ?? { v: 1, entries: [] };
  writeChecked(dir, VERDICTS_FILE, validateVerdicts, { ...current, entries: [...current.entries, ...entries] });
}

// ---- the period's state ----

// The `at` of the last carried-out `another` answer: a new period counts loop items taken from then on.
function sinceOf(doc) {
  const answers = isObject(doc) && Array.isArray(doc.answers) ? doc.answers : [];
  const another = answers.filter((a) => isObject(a) && a.answer === 'another' && a.carriedOut === true);
  return another.length > 0 ? another[another.length - 1].at : null;
}

// events (report.readEvents' list), the period doc and now -> { since, period, ended, inPeriod, inFlight }. The period
// ends when it holds PERIOD_ITEMS loop items or reaches its end time, whichever comes first; with no loop item it never
// ends. inFlight: the in-period items still being worked (not merged, stopped, taken out or held).
function periodState(events, doc, now) {
  const { itemFacts, PERIOD_ITEMS } = report();
  const since = sinceOf(doc);
  const facts = itemFacts(events, { since });
  const inPeriod = facts.loop.filter((f) => f.inPeriod);
  const period = facts.period;
  const ended = period !== null && (inPeriod.length >= PERIOD_ITEMS || files.msOf(now) >= Date.parse(period.end));
  const inFlight = inPeriod.filter((f) => !f.merged && !f.stopped && !f.takenOut && !f.heldNow).map((f) => f.key);
  return { since, period, ended, inPeriod, inFlight };
}

// The in-period loop items that merged, in the order they landed, the first PERIOD_ITEMS: [{ repo, item, landAt }].
function mergedInPeriod(state) {
  const { isLand, PERIOD_ITEMS } = report();
  return state.inPeriod
    .filter((f) => f.merged)
    .map((f) => ({ repo: f.repo, item: f.number, landAt: f.events.find(isLand).at }))
    .sort((a, b) => Date.parse(a.landAt) - Date.parse(b.landAt))
    .slice(0, PERIOD_ITEMS);
}

module.exports = {
  PERIOD_FILE, VERDICTS_FILE, COMPARISON_FILE, ANSWERS,
  readPeriod, writePeriod, validatePeriod,
  readVerdicts, appendVerdicts, validateVerdicts,
  readComparison, writeComparison, validateComparison,
  periodState, mergedInPeriod, sinceOf,
};
