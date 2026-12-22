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
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
// A UTF-8 byte-order mark some editors put at the start of a text file; the line readers drop it.
const BOM = /^\uFEFF/;

function checkVersion(value, key) {
  return isPosInt(value) ? [] : [`${key} must be an integer >= 1`];
}

// A time in a file is ISO 8601 with a zone (Z or an offset): Date.parse alone also reads local-time and free-form text.
// Anchored, single pass.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
// The same characters claim.js and workspace.js accept for an owner or a name, so a slug these shapes pass is one the engine can use.
const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// Date.parse rolls an impossible day (02-30) into the next month, so the date part must also be a real day (isDay, below).
const isIsoTime = (v) => typeof v === 'string' && ISO_TIME.test(v) && Number.isFinite(Date.parse(v)) && isDay(v.slice(0, 10));
const isSlug = (v) => typeof v === 'string' && SLUG.test(v) && !v.split('/').some((p) => p === '.' || p === '..');
const timeErrors = (obj, keys, prefix = '') => keys
  .filter((key) => key in obj && !isIsoTime(obj[key]))
  .map((key) => `${prefix}${key} must be an ISO 8601 time with a time zone`);

// ---- process data ----

const PROCESS_PATH = path.join(ENGINE_DIR, 'process.json');
const BRIEFS_DIR = path.join(ENGINE_DIR, 'briefs');

const PROCESS_REQUIRED = Object.freeze([
  'process', 'version', 'routes', 'roundTrips', 'waitingForYou', 'worker', 'stations', 'handoffCard', 'fit',
]);
const WORKER_STEP_REQUIRED = Object.freeze(['brief', 'tier', 'tools', 'turns', 'context', 'tries', 'due']);
// The keys of a route's limits block (#7014): each is pinned by validateProcess; sendShare is a share, the rest are counts.
const LIMIT_KEYS = Object.freeze(['sendShare', 'tasks', 'tripsPerTask', 'tripsPerItem', 'splits', 'reviewReads', 'fixReads', 'plan', 'card', 'keyFileWhole', 'keyFileOutline']);
// `send` (#7222) is optional: the most a visit of the step may be sent, in tokens, in place of its route's sendShare of context.
const WORKER_ONLY_KEYS = Object.freeze([...WORKER_STEP_REQUIRED, 'material', 'send']);
// The most reads of the whole change a route's limits may name (#7024); validateProcess refuses more.
const REVIEW_READS_MAX = 1;

function loadProcess(file = PROCESS_PATH) {
  const text = fs.readFileSync(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new SyntaxError(`${path.basename(file)}: ${err.message}`);
  }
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
      const share = proc.fit.trialRewrittenShare;
      if ('trialRewrittenShare' in proc.fit && !(typeof share === 'number' && Number.isFinite(share) && share >= 0 && share <= 1)) {
        errors.push('fit.trialRewrittenShare must be a number from 0 to 1');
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
          if (!stations || !hasOwn(stations, s)) {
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
  if (stations && isObject(proc.routes)) errors.push(...routeErrors(proc.routes, stations));
  if ('limits' in proc) errors.push(...limitErrors(proc.limits, proc.routes));
  return result(errors);
}

// A step's `routes` tag (#7014) names the routes it belongs to; an untagged step belongs to every route that lists its station.
const routesTag = (step) => (isObject(step) && Array.isArray(step.routes) && step.routes.length > 0 && step.routes.every(isNonEmptyString) ? step.routes : null);

function routeErrors(routes, stations) {
  const errors = [];
  for (const [station, steps] of Object.entries(stations)) {
    if (!Array.isArray(steps)) continue;
    for (const step of steps) {
      const tag = routesTag(step);
      if (!tag || !isNonEmptyString(step.step)) continue;
      for (const r of tag) {
        if (!hasOwn(routes, r)) errors.push(`${station}.${step.step}: routes names unknown route ${JSON.stringify(r)}`);
        else if (Array.isArray(routes[r]) && !routes[r].includes(station)) {
          errors.push(`${station}.${step.step}: routes names ${r}, whose list does not name station ${station}`);
        }
      }
    }
  }
  for (const [route, list] of Object.entries(routes)) {
    if (!Array.isArray(list)) continue;
    for (const station of list) {
      if (!hasOwn(stations, station) || !Array.isArray(stations[station])) continue;
      const served = stations[station].some((step) => !isObject(step) || !('routes' in step) || (routesTag(step) || []).includes(route));
      if (!served) errors.push(`routes.${route}: station ${station} has no step for this route`);
    }
  }
  return errors;
}

function limitErrors(limits, routes) {
  if (!isObject(limits)) return ['limits must be an object'];
  const errors = [];
  for (const [route, block] of Object.entries(limits)) {
    if (!isObject(routes) || !hasOwn(routes, route)) { errors.push(`limits.${route}: not a route`); continue; }
    if (!isObject(block)) { errors.push(`limits.${route} must be an object`); continue; }
    for (const key of LIMIT_KEYS) {
      if (!(key in block)) errors.push(`limits.${route}: missing key ${key}`);
    }
    for (const key of Object.keys(block)) {
      if (!LIMIT_KEYS.includes(key)) errors.push(`limits.${route}: unknown key ${key}`);
    }
    const share = block.sendShare;
    if ('sendShare' in block && !(typeof share === 'number' && Number.isFinite(share) && share > 0 && share <= 1)) {
      errors.push(`limits.${route}.sendShare must be a number greater than 0 and at most 1`);
    }
    for (const key of LIMIT_KEYS) {
      if (key !== 'sendShare' && key in block && !isPosInt(block[key])) errors.push(`limits.${route}.${key} must be a positive integer`);
    }
    // the change is read once (#7024): a later read is routed as a fix read, so a second read of the change would be read as one
    if (isPosInt(block.reviewReads) && block.reviewReads > REVIEW_READS_MAX) {
      errors.push(`limits.${route}.reviewReads must be ${REVIEW_READS_MAX}: the engine reads the change once and routes each later read as a fix read`);
    }
  }
  return errors;
}

function validateStep(station, step, stations, briefs) {
  if (!isObject(step)) return [`${station}: every step must be an object`];
  const name = isNonEmptyString(step.step) ? `${station}.${step.step}` : `${station}.?`;
  const errors = [];
  if ('routes' in step && !routesTag(step)) errors.push(`${name}: routes must be a non-empty array of route names`);
  if (!isNonEmptyString(step.step)) errors.push(`${name}: step must be a non-empty string`);
  if ('back-to' in step && !hasOwn(stations, step['back-to'])) {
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
    if ('brief' in step && !(isNonEmptyString(step.brief) && hasOwn(briefs, step.brief))) {
      errors.push(`${name}: brief must be a key of fit.briefs`);
    }
    if ('tier' in step && !isNonEmptyString(step.tier)) errors.push(`${name}: tier must be a string`);
    if ('tools' in step && !(Array.isArray(step.tools) && step.tools.length > 0 && step.tools.every(isNonEmptyString))) {
      errors.push(`${name}: tools must be a non-empty string array`);
    }
    for (const key of ['turns', 'context', 'tries', 'due']) {
      if (key in step && !isPosInt(step[key])) errors.push(`${name}: ${key} must be a positive integer`);
    }
    if ('send' in step && !(isPosInt(step.send) && (!isPosInt(step.context) || step.send <= step.context))) {
      errors.push(`${name}: send must be a positive integer no more than context`);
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
    if (!Array.isArray(steps)) throw new Error(`station ${station} is not a list of steps`);
    for (const step of steps) {
      if (!isObject(step)) throw new Error(`station ${station} has a step that is not an object`);
      const key = `${station}.${step.step}`;
      if (seen.has(key)) throw new Error(`duplicate step ${key} in process data`);
      seen.add(key);
      if (keep(step)) out.set(key, step);
    }
  }
  return out;
}

// workerSteps/knownSteps are for checks over the whole file (checkFit, the event validator's step index) and for reading
// one named step (workerSteps(proc).get('build.implement')); anything that depends on a route reads routeSteps/routeWorkerSteps.
const workerSteps = (proc) => stepsWhere(proc, (s) => s.by === 'worker');
const knownSteps = (proc) => new Set(stepsWhere(proc, () => true).keys());

// The steps of one route, in route order then file order, less any step tagged for other routes only (#7014).
function routeSteps(proc, route) {
  if (!isObject(proc.routes) || !hasOwn(proc.routes, route)) throw new Error(`unknown route ${JSON.stringify(route)}`);
  if (!Array.isArray(proc.routes[route])) throw new Error(`routes.${route} is not a list of stations`);
  stepsWhere(proc, () => true); // throws on a malformed station or a duplicate step
  const out = new Map();
  for (const station of proc.routes[route]) {
    for (const step of proc.stations[station] || []) {
      if (Array.isArray(step.routes) && !step.routes.includes(route)) continue;
      out.set(`${station}.${step.step}`, step);
    }
  }
  return out;
}
const routeWorkerSteps = (proc, route) => new Map([...routeSteps(proc, route)].filter(([, s]) => s.by === 'worker'));

// The steps the engine's code moves an item through, by the process data's own names (a test holds each one to it), as
// the { station, step } an event and a checkpoint's `last` carry. The step machine spells no station itself.
const STEPS = Object.freeze(Object.fromEntries(Object.entries({
  ADMIT: 'schedule.admit', CLAIM: 'schedule.claim', WORKSPACE: 'schedule.workspace', PLAN_WRITE: 'plan.write', PLAN_CHECK: 'plan.check', PLAN_SPLIT: 'plan.split', IMPLEMENT: 'build.implement', TASK: 'build.task', COMMIT: 'build.commit', AFFECTED: 'test.affected', READ: 'review.read',
  OPEN: 'merge.open', CI: 'merge.ci', FACTS: 'merge.facts', LAND: 'merge.land', CLEAN_UP: 'merge.clean-up', ASK: 'accept.ask',
}).map(([name, key]) => {
  const [station, step] = key.split('.');
  return [name, Object.freeze({ station, step })];
})));

// ---- the fit rule ----

const tokensFor = (chars, charsPerToken) => Math.ceil(chars / charsPerToken);

// The fragments a step's brief gets appended when its input is built (#7016): each is pinned in fit.briefs and counted by checkFit.
const BRIEF_FRAGMENTS = Object.freeze({ implement: Object.freeze(['needs']) });

// A worker step fits when its fixed load, brief, a full handoff card and the largest allowed material of every
// kind, each counted at fit.charsPerToken characters to a token and rounded up on its own, stay strictly under the
// share of the step's context ceiling its routes let a visit be sent (the smallest limits.{route}.sendShare among the
// routes that run the step, half for a step on no route with a limits block): the rest is the worker's room to read
// and reply. A step's own `send` (#7222) replaces that share: the limit is then `send` tokens. A brief counts at the larger of its pinned size and its measured size, so a brief written longer than
// its pin fails the fit instead of hiding behind the pin.
function stepSendShares(proc) {
  const shares = new Map();
  for (const route of Object.keys(isObject(proc.limits) ? proc.limits : {})) {
    const block = proc.limits[route];
    if (!isObject(block) || !hasOwn(proc.routes || {}, route)) continue;
    for (const name of routeSteps(proc, route).keys()) {
      shares.set(name, Math.min(shares.get(name) ?? Infinity, block.sendShare));
    }
  }
  return shares;
}

function checkFit(proc, { measuredBriefs = {} } = {}) {
  const { fixedLoad, charsPerToken, briefs } = proc.fit;
  const cardTokens = tokensFor(proc.handoffCard, charsPerToken);
  const out = [];
  const shares = stepSendShares(proc);
  for (const [name, step] of workerSteps(proc)) {
    if (!isPosInt(briefs[step.brief])) {
      throw new Error(`${name}: brief ${JSON.stringify(step.brief)} has no pinned size in fit.briefs`);
    }
    const briefTokens = Math.max(briefs[step.brief], measuredBriefs[step.brief] ?? 0);
    let sum = fixedLoad + briefTokens + cardTokens;
    for (const f of BRIEF_FRAGMENTS[step.brief] || []) {
      if (!isPosInt(briefs[f])) throw new Error(`${name}: brief fragment ${JSON.stringify(f)} has no pinned size in fit.briefs`);
      sum += Math.max(briefs[f], measuredBriefs[f] ?? 0);
    }
    for (const chars of Object.values(step.material || {})) sum += tokensFor(chars, charsPerToken);
    const limit = step.send ?? step.context * (shares.get(name) ?? 0.5);
    out.push({ step: name, sum, limit, ok: sum < limit });
  }
  return out;
}

// ---- event lines and the checkpoint ----

const EXAMPLES_DIR = path.join(ENGINE_DIR, 'examples');
// The version each shape's examples carry (a validator accepts any integer >= 1).
const VERSIONS = { event: 2, checkpoint: 1, handoffCard: 1, findings: 1, weights: 1, allowance: 1, projectCard: 1, githubIdentity: 1, githubToken: 1, githubTokenReport: 1, repositories: 1 };

const EVENT_KINDS = Object.freeze([
  'planned', 'started', 'finished', 'sent-back', 'interrupted', 'waiting', 'held', 'decided', 'stopped',
  'refused', 'paused', 'resumed', 'word', 'line', 'measured', 'counted', 'cleared', 'given-back',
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
  refused: Object.freeze(['reason']),
  paused: Object.freeze(['by', 'text']),
  resumed: Object.freeze(['by', 'text']),
  word: Object.freeze(['version', 'knows']),
  line: Object.freeze(['orderBy', 'line', 'waiting', 'setAside', 'larger']),
  measured: Object.freeze(['reading', 'final', 'merged']),
  counted: Object.freeze(['markedAt', 'settingsComment', 'merged', 'questions']),
  cleared: Object.freeze(['reason', 'cause', 'base']),
  'given-back': Object.freeze(['where', 'need', 'points']),
});
// Closed vocabularies for the reasons and actors the engine writes.
const REFUSED_REASONS = Object.freeze([
  'body-too-long', 'screen-path', 'blocked', 'part-of-an-order', 'conventions-too-long', 'claimed', 'not-small',
  'not-ready', 'not-granted', 'set-aside', 'failing-base', 'part-not-merged', 'given-back', 'edit-left', 'large', 'no-write-path', 'scored-file',
]);
const WAITING_REASONS = Object.freeze(['tokens', 'no-allowance', 'questions', 'setup']);
// A `waiting` event may name why (`cause`) and what the agent said (`agent`); both optional, `agent` only beside `cause`.
const WAIT_CAUSES = Object.freeze(['credential', 'base-failed']);
// A failing base (#6998): a `waiting` event with cause `base-failed` says what changed and how the base fails; a
// `cleared` event ends it. The count is `failingTests` because `failing` is already the deputy's list.
const BASE_CHANGED = Object.freeze(['main', 'machine', 'cannot-tell']);
const BASE_FAILURES = Object.freeze(['tests', 'install']);
const BASE_FAILED_FIELDS = Object.freeze(['changed', 'failure', 'base', 'lastPassed', 'failingTests']);
const WAIT_AGENT = Object.freeze(['ok', 'hub-unreachable', 'no-hub-token', 'refused', 'no-entry', 'silent']);
const PAUSE_BY = Object.freeze(['maintainer', 'engine']);
const PAUSE_REASONS = Object.freeze(['silence', 'restart']);
// A `held` event's `reason` is optional (older files have none); when it is a string it is one of these.
const HELD_REASONS = Object.freeze([
  'guarded-file', 'no-merge-grant', 'screen-path', 'findings-over-limit', 'third-trip-back', 'gap', 'ceiling',
  'no-valid-card', 'diff-too-large', 'no-ci-run', 'accept',
]);
// The question block on a `held` event (#6808): why a question needs reading and why no stand-in answered it. Both lists
// are add-only: a new code is a contract change with a release note.
const MARK_REASONS = Object.freeze([
  'review-note', 'sensitive', 'not-read', 'guarded-file', 'guarded-not-recorded', 'screen-path', 'screen-not-recorded',
  'changed-after-merge', 'history-unread', 'deputy-answered', 'not-the-acceptance',
]);
const STAND_IN_REASONS = Object.freeze(['needs-reading', 'off', 'not-handed-over', 'error', 'older-rule', 'over-limit', 'not-sure', 'drafted']);
// Who a `decided` event is by: the maintainer, or a stand-in, "Clean accepts" (#6813) or the deputy (#6815). Add-only.
const DECIDED_BY = Object.freeze(['maintainer', 'clean-accepts', 'deputy']);
// How the deputy's call on a hold went (#6815): the `deputy` object on a `held` event names one. Add-only.
const DEPUTY_OUTCOMES = Object.freeze(['not-called', 'passed', 'failed', 'refused', 'drafted']);
// What the maintainer did with a deputy draft (#6956), and how the held item then went. Both lists are add-only, as above.
const DRAFT_USES = Object.freeze(['as-written', 'edited', 'not-used']);
const DRAFT_OUTCOMES = Object.freeze(['merged', 'held-again', 'stopped', 'given-back']);
const QUESTION_REQUIRED = Object.freeze([
  'rule', 'answers', 'usual', 'usualWhy', 'needsReading', 'why', 'markText', 'standIn', 'standInText', 'noteMax',
]);
const QUESTION_ANSWER_REQUIRED = Object.freeze(['word', 'usage', 'effect']);
// The three words code compares against (#7016); NEEDS_WORDS below spells them once.
const NEED_GITHUB = 'github';
const NEED_SANDBOX = 'sandbox';
const NEED_OTHER = 'other';
// A trip back is a sent-back event to Build; one to plan (a change at a Plan hold, #7021) restarts the plan visit and, as the
// checkpoint's roundTrips, counts no trip. The report and Accept's route line count trips back by it.
const isTripBack = (e) => e !== null && typeof e === 'object' && e.kind === 'sent-back' && e.to !== 'plan';
const SENT_BACK_REASONS = Object.freeze(['tests-failed', 'convention-not-read', 'finding', 'ci-red', 'conflict', 'change']);
// The closed set of needs a planned task can name, the ones the engine gives an item back for (docs/engine-files.md).
// Read by the planner's task need, the plan check, the Limits table and Give-back act; the `given-back` event's `need` reads it too, through GIVEN_BACK_NEEDS.
// The three NEED_* constants above name the words code compares against (#7016).
const NEEDS_WORDS = Object.freeze([NEED_GITHUB, NEED_SANDBOX, 'protected', 'network', 'tool', 'remove', 'rename', NEED_OTHER]);
// The Needs: line a builder writes to name a limit (#7016): { ok, need, words, doneWhen } or { ok: false, error }. Pure.
const NEEDS_PREFIX = 'Needs: ';
const DONE_WHEN = '; done-when: ';
function parseNeeds(line) {
  const text = typeof line === 'string' ? line.replace(/\r?\n$/, '') : '';
  if (!text.startsWith(NEEDS_PREFIX)) return { ok: false, error: 'A Needs line starts with "Needs: " and a word.' };
  const rest = text.slice(NEEDS_PREFIX.length);
  const space = rest.indexOf(' ');
  const need = space === -1 ? rest : rest.slice(0, space);
  if (!NEEDS_WORDS.includes(need)) return { ok: false, error: 'Needs: "' + need + '" is not one of ' + NEEDS_WORDS.join(', ') + '.' };
  let words = space === -1 ? '' : rest.slice(space + 1).trim();
  let doneWhen = null;
  if (need === NEED_GITHUB) {
    const at = words.lastIndexOf(DONE_WHEN);
    if (at === -1) return { ok: false, error: 'Needs: github ends with "; done-when: yes" or "; done-when: no".' };
    const value = words.slice(at + DONE_WHEN.length);
    if (value !== 'yes' && value !== 'no') return { ok: false, error: 'Needs: github done-when is yes or no, not "' + value + '".' };
    doneWhen = value === 'yes';
    words = words.slice(0, at).trim();
  }
  if (words === '') return { ok: false, error: 'Needs: ' + need + ' says what it needs in words.' };
  return { ok: true, need, words, doneWhen };
}
// What a `given-back` event's `need` may be (#7017): the needs a give-back can name, and `large`, a piece of work too big.
const GIVEN_BACK_NEEDS = Object.freeze([...NEEDS_WORDS.filter((w) => w !== NEED_OTHER), 'large']);
const GIVEN_BACK_WHERE = Object.freeze(['plan', 'build']);
// The settings the engine's settings issue carries; a `decided` set event names one. Add-only.
const SETTING_NAMES = Object.freeze(['clean-accepts', 'clean-accepts-limit', 'deputy', 'deputy-points', 'priority-first', 'count-mark', 'branches-up-to-date']);
// What a visit event's `branchState` (a `started` event at build, a passing Test run's `finished` one) says of the item's
// branch against main (#6957), and the cause words that belong to a state (a state not listed takes none). BEHIND_STATES
// are the states a visit started behind main with.
const BRANCH_STATES = Object.freeze(['current', 'behind', 'brought-up-to-date', 'conflict', 'update-failed', 'unread']);
const BRANCH_CAUSES = Object.freeze({
  'update-failed': Object.freeze(['moved', 'push-refused', 'pull-request-open', 'error']),
  unread: Object.freeze(['fetch-failed', 'error']),
});
const BEHIND_STATES = Object.freeze(['behind', 'brought-up-to-date', 'conflict', 'update-failed']);
// The two orders a `line` event's `orderBy` names (#6816).
const LINE_ORDER_BY = Object.freeze(['grant', 'priority']);
// The spend units a `measured` event's `unit` names (#6814).
const MEASURE_UNITS = Object.freeze(['points', 'tokens']);
// The item counts a `measured` reading is taken at; measure.js reads them from here.
const MEASURE_READINGS = Object.freeze([10, 20, 30]);
const EVENT_VOCABULARY = Object.freeze({
  refused: { reason: REFUSED_REASONS },
  held: { reason: HELD_REASONS },
  'sent-back': { reason: SENT_BACK_REASONS },
  waiting: { reason: WAITING_REASONS, cause: WAIT_CAUSES, agent: WAIT_AGENT, changed: BASE_CHANGED, failure: BASE_FAILURES },
  cleared: { reason: ['setup'], cause: ['base-failed'] },
  paused: { by: PAUSE_BY, reason: PAUSE_REASONS },
  resumed: { by: PAUSE_BY },
  decided: { setting: SETTING_NAMES, by: DECIDED_BY },
  line: { orderBy: LINE_ORDER_BY },
  measured: { unit: MEASURE_UNITS },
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
    v: ['integer'], key: ['string'], at: ['string'], repo: ['null', 'string'], item: ['null', 'integer'],
    order: ['null', 'integer'], account: ['string'], kind: ['string'], station: ['string'],
    step: ['string'], try: ['integer'], due: ['string'], outcome: ['string'], ms: ['integer'],
    to: ['string'], reason: ['string'], text: ['string'], decision: ['string'], by: ['string'],
    process: ['string'], route: ['string'], stations: ['array'], card: ['string'], models: ['object'],
    mode: ['string'], worker: ['object'], readings: ['object'], cause: ['string'], agent: ['string'],
    answer: ['integer'], answeredAt: ['string'], behind: ['string'], mainMoved: ['boolean'],
    setting: ['string'], value: ['string'], settingsIssue: ['integer'], settingsComment: ['integer'],
    version: ['string'], knows: ['array'], question: ['object'],
    openUntil: ['string'], openTo: ['array'], editsLeft: ['integer'],
    rule: ['integer'], count: ['integer'], comment: ['integer'], notice: ['object'],
    // the `line` event's own fields (#6816)
    orderBy: ['string'], line: ['array'], waiting: ['array'], setAside: ['array'], larger: ['integer'],
    wouldBe: ['array'], moved: ['integer'], note: ['string'], capped: ['boolean'], unread: ['array'],
    // the failing base's own fields (#6998)
    changed: ['string'], failure: ['string'], base: ['string'], lastPassed: ['null', 'string'], failingTests: ['integer'],
    // the deputy's own fields (#6815); `note` above is reused
    hold: ['string'], why: ['string'], quoted: ['integer'], points: ['number'], failing: ['array'], deputy: ['object'],
    // the give-back's own fields (#7017); `points` above is reused
    where: ['string'], need: ['string'],
    // #6956: what the maintainer did with a deputy draft, and how the item then went
    draftUse: ['string'], draftOutcome: ['string'],
    // the `measured` event's own fields (#6814)
    reading: ['integer'], final: ['boolean'], merged: ['integer'], switchedOn: ['string'], unit: ['string'],
    questions: ['object'], answers: ['object'], overruled: ['integer'], spend: ['object'], before: ['object'],
    marked: ['object'], answerToEffect: ['object'], waitingForYou: ['integer'], perDay: ['array'], leftOut: ['integer'],
    finalOn: ['string'],
    // the `counted` event's own field (#6953); `settingsComment`, `merged` and `questions` are reused
    markedAt: ['string'],
    // the branch-state fields (#6957): on a visit event (a `started` event at build, a passing Test run's `finished` one), and
    // `behindVisits` on a `held` one
    branchState: ['string'], conflictFiles: ['integer'], behindVisits: ['integer'],
    // the worker's account on a `held` event (#6954); on no hub wire allow-list, so it stays on the node
    about: ['object'],
    // the medium route's task of a visit and the plan's task count (#7020)
    task: ['object'], tasks: ['integer'],
    // the medium route's review read (#7024): the change's files the read did not read, on its finished event
    left: ['array'],
  }),
  checkpoint: Object.freeze({
    v: ['integer'], item: ['string'], process: ['string'], route: ['string'], card: ['string'],
    branch: ['string'], commit: ['string'], at: ['string'], models: ['object'], pushed: ['boolean'],
    last: ['object'], roundTrips: ['integer'], restarts: ['object'], worker: ['null', 'object'],
    pr: ['null', 'integer'],
  }),
  // The worker block's own fields; workerErrors reads this. Every integer here is a count, so workerErrors also
  // rejects a negative one; a later integer field that may be negative needs its own rule there.
  worker: Object.freeze({
    model: ['string'], effort: ['string'], turns: ['integer'], firstTurn: ['integer'], rewritten: ['integer'],
    tokens: ['object'],
  }),
  findings: Object.freeze({ v: ['integer'], readings: ['object'], findings: ['array'] }),
  // A weights file pins only its reserved fields; the models validated are WEIGHT_MODELS, any other key passes unvalidated.
  weights: Object.freeze({ v: ['integer'], measured: ['string'], unit: ['string'] }),
  allowance: Object.freeze({
    v: ['integer'], account: ['string'], weeklyLeft: ['number'], fiveHourLeft: ['number'],
    reserve: ['object'], readAt: ['string'],
  }),
  githubIdentity: Object.freeze({ v: ['integer'], source: ['string'], chosenAt: ['string'] }),
  githubToken: Object.freeze({
    v: ['integer'], host: ['string'], repo: ['string'], login: ['string'], token: ['string'],
    expiresAt: ['string'], permissions: ['object'],
  }),
  githubTokenReport: Object.freeze({
    v: ['integer'], writtenAt: ['string'], machine: ['string'], list: ['string'], repos: ['object'],
  }),
  projectCard: Object.freeze({
    card: ['integer'], engine: ['string'], 'merge-grants-from': ['string'], tests: ['object'], ci: ['object'],
    guarded: ['array'], conventions: ['array'], screens: ['array'],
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
  for (const [key, allowed] of Object.entries(FIELD_TYPES.worker)) {
    if (!(key in worker)) continue;
    const label = allowed[0] === 'integer' ? 'a non-negative integer' : `${allowed[0] === 'object' ? 'an' : 'a'} ${allowed[0]}`;
    if (!hasType(worker[key], allowed) || (allowed[0] === 'integer' && worker[key] < 0)) {
      errors.push(`worker.${key} must be ${label}`);
    }
  }
  if (isObject(worker.tokens)) {
    for (const key of TOKEN_KINDS) {
      if (!(isInt(worker.tokens[key]) && worker.tokens[key] >= 0)) {
        errors.push(`worker.tokens.${key} must be a non-negative integer`);
      }
    }
  }
  return errors;
}

let shippedProcess = null;
const shippedProcessOnce = () => (shippedProcess ??= loadProcess());
// The step index of the process data a finished event is checked against. A caller may inject process data that
// was never validated (only its stations are read), so a duplicate step or a malformed station comes back as an
// error in the result, the same as a bad event, never as a throw.
function stepIndex(proc) {
  try {
    return { worker: workerSteps(proc), known: knownSteps(proc) };
  } catch (err) {
    return { error: `process data cannot be read: ${err.message}` };
  }
}

// The block a `held` event may carry; `reason` is the event's own, which decides whether a usual answer can exist.
function validateQuestion(q, reason) {
  if (!isObject(q)) return ['question must be an object'];
  const errors = [];
  for (const key of QUESTION_REQUIRED) {
    if (!(key in q)) errors.push(`question.${key} is required`);
  }
  for (const key of ['rule', 'markText', 'standInText']) {
    if (key in q && !isNonEmptyString(q[key])) errors.push(`question.${key} must be a non-empty string`);
  }
  if ('answers' in q) {
    if (!Array.isArray(q.answers) || q.answers.length === 0) {
      errors.push('question.answers must be a non-empty array');
    } else {
      q.answers.forEach((a, i) => {
        if (!isObject(a)) { errors.push(`question.answers[${i}] must be an object`); return; }
        for (const key of QUESTION_ANSWER_REQUIRED) {
          if (!(key in a)) errors.push(`question.answers[${i}].${key} is required`);
          else if (!isNonEmptyString(a[key])) errors.push(`question.answers[${i}].${key} must be a non-empty string`);
        }
      });
    }
  }
  if ('needsReading' in q && typeof q.needsReading !== 'boolean') errors.push('question.needsReading must be a boolean');
  if ('usual' in q) {
    if (q.usual !== null && q.usual !== 'accept') {
      errors.push('question.usual must be null or "accept"');
    } else if (q.usual === 'accept' && (reason !== 'accept' || q.needsReading !== false)) {
      errors.push('question.usual may be "accept" only on an accept hold that needs no reading');
    }
  }
  if ('usualWhy' in q) {
    if (q.usual !== null && q.usual !== undefined && q.usualWhy !== null) errors.push('question.usualWhy must be null while usual is not null');
    else if (q.usualWhy !== null && typeof q.usualWhy !== 'string') errors.push('question.usualWhy must be null or a string');
  }
  if ('why' in q) {
    if (!Array.isArray(q.why)) {
      errors.push('question.why must be an array');
    } else {
      for (const code of q.why) {
        if (!MARK_REASONS.includes(code)) errors.push(`question.why ${JSON.stringify(code)} is not one of ${MARK_REASONS.join(', ')}`);
      }
      if (typeof q.needsReading === 'boolean' && (q.why.length > 0) !== q.needsReading) {
        errors.push('question.why must be empty exactly when needsReading is false');
      }
    }
  }
  if ('standIn' in q && !STAND_IN_REASONS.includes(q.standIn)) {
    errors.push(`question.standIn ${JSON.stringify(q.standIn)} is not one of ${STAND_IN_REASONS.join(', ')}`);
  }
  if ('noteMax' in q && !(isInt(q.noteMax) && q.noteMax > 0)) errors.push('question.noteMax must be a positive integer');
  return errors;
}

// A `line` event's entries (#6816): one issue each, every field checked. `taken` is only for a set-aside entry.
const LINE_PRIORITIES = Object.freeze(['high', 'medium', 'low']);
const LINE_ENTRY_REQUIRED = Object.freeze(['number', 'title', 'priority', 'merge', 'grantedAt', 'counted']);

function labelChangeErrors(list, at) {
  if (!Array.isArray(list)) return [`${at} must be an array`];
  const errors = [];
  list.forEach((c, i) => {
    const here = `${at}[${i}]`;
    if (!isObject(c)) { errors.push(`${here} must be an object`); return; }
    if (typeof c.label !== 'string') errors.push(`${here}.label must be a string`);
    if (typeof c.on !== 'boolean') errors.push(`${here}.on must be a boolean`);
    if (typeof c.at !== 'string') errors.push(`${here}.at must be a string`);
    if (c.by !== null && typeof c.by !== 'string') errors.push(`${here}.by must be a string or null`);
  });
  return errors;
}

function lineEntryErrors(list, field, { taken }) {
  if (!Array.isArray(list)) return [];
  const errors = [];
  list.forEach((x, i) => {
    const at = `${field}[${i}]`;
    if (!isObject(x)) { errors.push(`${at} must be an object`); return; }
    for (const key of LINE_ENTRY_REQUIRED) {
      if (!(key in x)) errors.push(`${at}.${key} is required`);
    }
    if ('number' in x && !isInt(x.number)) errors.push(`${at}.number must be an integer`);
    if ('title' in x && typeof x.title !== 'string') errors.push(`${at}.title must be a string`);
    if ('priority' in x && x.priority !== null && !LINE_PRIORITIES.includes(x.priority)) {
      errors.push(`${at}.priority must be null or one of ${LINE_PRIORITIES.join(', ')}`);
    }
    if ('merge' in x && typeof x.merge !== 'boolean') errors.push(`${at}.merge must be a boolean`);
    if ('grantedAt' in x && x.grantedAt !== null && typeof x.grantedAt !== 'string') errors.push(`${at}.grantedAt must be a string or null`);
    if ('counted' in x) errors.push(...labelChangeErrors(x.counted, `${at}.counted`));
    if ('notCounted' in x) errors.push(...labelChangeErrors(x.notCounted, `${at}.notCounted`));
    if ('taken' in x) {
      if (!taken) errors.push(`${at}.taken is allowed only on a setAside entry`);
      else if (typeof x.taken !== 'string') errors.push(`${at}.taken must be a string`);
    }
  });
  return errors;
}

// At most three strings: the failing tests a deputy call or a trip back names.
const failingErrors = (list, label) => [
  ...(list.length > 3 ? [`${label} must hold at most 3 strings`] : []),
  ...list.flatMap((s, i) => (typeof s === 'string' ? [] : [`${label}[${i}] must be a string`])),
];

// The `deputy` object on a `held` event: how the deputy's call went. `points` is null exactly when no call was made.
function deputyErrors(d) {
  const errors = [];
  if (!(isInt(d.rule) && d.rule >= 1)) errors.push('deputy.rule must be an integer of at least 1');
  if (!DEPUTY_OUTCOMES.includes(d.outcome)) errors.push(`deputy.outcome ${JSON.stringify(d.outcome)} is not one of ${DEPUTY_OUTCOMES.join(', ')}`);
  if (typeof d.cause !== 'string') errors.push('deputy.cause must be a string');
  if (!(d.reading === null || typeof d.reading === 'string')) errors.push('deputy.reading must be a string or null');
  if (!(d.points === null || (typeof d.points === 'number' && Number.isFinite(d.points)))) errors.push('deputy.points must be a number or null');
  else if ((d.points === null) !== (d.outcome === 'not-called')) errors.push('deputy.points must be null exactly when outcome is not-called');
  if (!Array.isArray(d.failing)) errors.push('deputy.failing must be an array');
  else errors.push(...failingErrors(d.failing, 'deputy.failing'));
  const drafted = d.outcome === 'drafted';
  if (drafted !== ('draft' in d)) errors.push('deputy.draft must be present exactly when outcome is drafted');
  else if (drafted) {
    const x = d.draft;
    if (!isObject(x)) errors.push('deputy.draft must be an object');
    else {
      if (x.answer !== 'change' && x.answer !== 'run-again') errors.push('deputy.draft.answer must be change or run-again');
      if (x.answer === 'change' && !(typeof x.note === 'string' && x.note.length > 0)) errors.push('deputy.draft.note must be a non-empty string when answer is change');
      if (x.answer === 'run-again' && 'note' in x) errors.push('deputy.draft.note must be absent when answer is run-again');
      if (!(Array.isArray(x.quotes) && x.quotes.length > 0 && x.quotes.every((q) => typeof q === 'string'))) errors.push('deputy.draft.quotes must be a non-empty array of strings');
    }
  }
  if ('day' in d) {
    const y = d.day;
    if (!isObject(y)) errors.push('deputy.day must be an object');
    else {
      if (!(typeof y.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(y.date))) errors.push('deputy.day.date must be YYYY-MM-DD');
      for (const k of ['used', 'limit']) if (!(typeof y[k] === 'number' && Number.isFinite(y[k]) && y[k] >= 0)) errors.push(`deputy.day.${k} must be a finite number of 0 or more`);
    }
  }
  return errors;
}

// The branch-state fields (#6957). `cause` outside a branchState keeps the rules it already had.
function branchFieldErrors(event) {
  const errors = [];
  const state = event.branchState;
  if (typeof state === 'string') {
    if (!BRANCH_STATES.includes(state)) errors.push(`branchState ${JSON.stringify(state)} is not one of ${BRANCH_STATES.join(', ')}`);
    else {
      const causes = BRANCH_CAUSES[state];
      if (causes && !('cause' in event)) errors.push(`branchState ${state} requires cause`);
      else if (causes && typeof event.cause === 'string' && !causes.includes(event.cause)) errors.push(`cause ${JSON.stringify(event.cause)} is not one of ${causes.join(', ')} for branchState ${state}`);
      else if (!causes && 'cause' in event) errors.push(`branchState ${state} takes no cause`);
      if (state === 'conflict' && !('conflictFiles' in event)) errors.push('branchState conflict requires conflictFiles');
    }
  }
  if ('conflictFiles' in event) {
    if (event.branchState !== 'conflict') errors.push('conflictFiles is allowed only with branchState conflict');
    if (isInt(event.conflictFiles) && event.conflictFiles < 1) errors.push('conflictFiles must be an integer of at least 1');
  }
  if (isInt(event.behindVisits) && event.behindVisits < 0) errors.push('behindVisits must not be negative');
  return errors;
}

// The `about` object on a `held` event (#6954): the item's title, the worker's card and its own reading, the reviewer's open note.
// Only these checks; a key it does not know passes.
const ABOUT_KEYS = Object.freeze(['title', 'card', 'reading', 'reviewerNote', 'openNotes']);
const ABOUT_CARD_KEYS = Object.freeze(['did', 'decided', 'open', 'status']);
function aboutErrors(about) {
  if (!isObject(about)) return ['about must be an object'];
  const errors = [];
  if ('title' in about && typeof about.title !== 'string') errors.push('about.title must be a string');
  if ('card' in about && about.card !== null) {
    if (!isObject(about.card)) errors.push('about.card must be null or an object');
    else {
      for (const k of ['did', 'decided', 'open']) if (k in about.card && typeof about.card[k] !== 'string') errors.push(`about.card.${k} must be a string`);
      if ('status' in about.card && !CARD_STATUSES.includes(about.card.status)) errors.push(`about.card.status ${JSON.stringify(about.card.status)} is not one of ${CARD_STATUSES.join(', ')}`);
    }
  }
  for (const k of ['reading', 'reviewerNote']) if (k in about && typeof about[k] !== 'string') errors.push(`about.${k} must be a string`);
  if ('openNotes' in about && !(isInt(about.openNotes) && about.openNotes >= 1)) errors.push('about.openNotes must be an integer of at least 1');
  return errors;
}

const COMMIT_RE = /^[0-9a-f]{40}$/;
// The failing-base shape (#6998): a `waiting` event with cause `base-failed` and the `cleared` event that ends it.
function baseFailedErrors(event) {
  const errors = [];
  const isBaseFailed = event.kind === 'waiting' && event.cause === 'base-failed';
  if (event.kind === 'waiting' && !isBaseFailed) {
    for (const field of BASE_FAILED_FIELDS) {
      if (field in event) errors.push(`${field} is allowed only beside cause base-failed`);
    }
  }
  if (isBaseFailed) {
    for (const field of BASE_FAILED_FIELDS) {
      if (!(field in event)) errors.push(`base-failed waiting event requires ${field}`);
    }
    if (typeof event.reason === 'string' && event.reason !== 'setup') errors.push('base-failed waiting event requires reason setup');
    if ('agent' in event) errors.push('agent is allowed only beside cause credential');
  }
  if (isBaseFailed || event.kind === 'cleared') {
    if (event.repo === null || ('item' in event && event.item !== null)) {
      errors.push(`${isBaseFailed ? 'base-failed waiting' : 'cleared'} event requires a non-null repo and a null item`);
    }
    if (typeof event.base === 'string' && !COMMIT_RE.test(event.base)) errors.push('base must be 40 lowercase hex characters');
  }
  if (isBaseFailed) {
    if (typeof event.lastPassed === 'string' && !COMMIT_RE.test(event.lastPassed)) errors.push('lastPassed must be 40 lowercase hex characters');
    if (isInt(event.failingTests) && event.failingTests < 0) errors.push('failingTests must not be negative');
    if (event.failure === 'install' && isInt(event.failingTests) && event.failingTests > 0) errors.push('failure install requires failingTests 0');
    if (event.failure === 'tests' && isInt(event.failingTests) && event.failingTests === 0) errors.push('failure tests requires failingTests of at least 1');
    // Skips the lastPassed/changed cross-check when changed is missing or invalid: that field's own error reports it.
    if (BASE_CHANGED.includes(event.changed) && (event.lastPassed === null || typeof event.lastPassed === 'string')) {
      if ((event.lastPassed === null) !== (event.changed === 'cannot-tell')) errors.push('lastPassed must be null exactly when changed is cannot-tell');
    }
    if (typeof event.lastPassed === 'string' && event.lastPassed === event.base) errors.push('lastPassed must differ from base');
  }
  return errors;
}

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
  errors.push(...(typeof event.answeredAt === 'string' ? timeErrors(event, ['answeredAt']) : []));
  // `repo` and `item` are present on every event but may be null: a null item is an event about a repository, and
  // a null repo is one about the machine, which has no item either.
  if (event.repo === null && event.item !== null && 'item' in event) errors.push('item must be null when repo is null');
  // A refusal is about one item, so a refused event names both.
  if (event.kind === 'refused' && 'repo' in event && 'item' in event && (event.repo === null || event.item === null)) {
    errors.push('refused event requires a non-null repo and item');
  }
  if (event.kind === 'given-back') {
    if (typeof event.where === 'string' && !GIVEN_BACK_WHERE.includes(event.where)) errors.push(`where must be one of ${GIVEN_BACK_WHERE.join(', ')}`);
    if (typeof event.need === 'string' && !GIVEN_BACK_NEEDS.includes(event.need)) errors.push(`need must be one of ${GIVEN_BACK_NEEDS.join(', ')}`);
    if (typeof event.points === 'number' && !(Number.isFinite(event.points) && event.points >= 0)) errors.push('points must be a number of at least 0');
  }
  if (event.kind === 'word') {
    // A word is about the machine: no repository, no item. `knows` is an open list of named rules.
    if ((event.repo !== undefined && event.repo !== null) || (event.item !== undefined && event.item !== null)) {
      errors.push('word event requires a null repo and item');
    }
    if (event.version === '') errors.push('version must not be empty');
    if (Array.isArray(event.knows)) {
      const seen = new Set();
      event.knows.forEach((k, i) => {
        if (!isObject(k)) { errors.push(`knows[${i}] must be an object`); return; }
        if (typeof k.name !== 'string' || !/^[a-z][a-z0-9-]*$/.test(k.name)) errors.push(`knows[${i}].name must match ^[a-z][a-z0-9-]*$`);
        else if (seen.has(k.name)) errors.push(`knows[${i}].name ${k.name} appears twice`);
        else seen.add(k.name);
        if ('rule' in k && !(Number.isInteger(k.rule) && k.rule >= 1)) errors.push(`knows[${i}].rule must be an integer of at least 1`);
      });
    }
  }
  if (event.kind === 'line') {
    // A line is about one repository: a repo, no item.
    if (event.repo === null || (event.item !== undefined && event.item !== null)) {
      errors.push('line event requires a non-null repo and a null item');
    }
    errors.push(...lineEntryErrors(event.line, 'line', { taken: false }));
    errors.push(...lineEntryErrors(event.waiting, 'waiting', { taken: false }));
    errors.push(...lineEntryErrors(event.setAside, 'setAside', { taken: true }));
    for (const field of ['wouldBe', 'unread']) {
      if (Array.isArray(event[field])) {
        event[field].forEach((n, i) => { if (!isInt(n)) errors.push(`${field}[${i}] must be an integer`); });
      }
    }
    for (const field of ['larger', 'moved']) {
      if (isInt(event[field]) && event[field] < 0) errors.push(`${field} must not be negative`);
    }
  }
  if (typeof event.markedAt === 'string') errors.push(...timeErrors(event, ['markedAt']));
  if (event.kind === 'counted') {
    // A count is about one repository: a repo, no item.
    if (event.repo === null || (event.item !== undefined && event.item !== null)) {
      errors.push('counted event requires a non-null repo and a null item');
    }
    if (isInt(event.merged) && event.merged < 0) errors.push('merged must not be negative');
    if (event.questions && typeof event.questions === 'object' && !Array.isArray(event.questions)) {
      for (const [k, n] of Object.entries(event.questions)) {
        if (!isInt(n) || n < 0) errors.push(`questions.${k} must be a non-negative integer`);
      }
    }
  }
  if (event.kind === 'measured') {
    // A reading is about one repository: a repo, no item.
    if (event.repo === null || (event.item !== undefined && event.item !== null)) {
      errors.push('measured event requires a non-null repo and a null item');
    }
    if (isInt(event.reading) && !MEASURE_READINGS.includes(event.reading)) errors.push('reading must be 10, 20 or 30');
    for (const field of ['merged', 'overruled', 'leftOut']) {
      if (isInt(event[field]) && event[field] < 0) errors.push(`${field} must not be negative`);
    }
    if (isInt(event.reading) && isInt(event.merged) && event.merged !== event.reading) errors.push('merged must equal reading');
  }
  for (const [field, list] of Object.entries(EVENT_VOCABULARY[event.kind] || {})) {
    if (typeof event[field] === 'string' && !list.includes(event[field])) {
      errors.push(`${field} ${JSON.stringify(event[field])} is not one of ${list.join(', ')}`);
    }
  }
  if (event.kind === 'waiting' && 'agent' in event && !('cause' in event)) errors.push('agent is allowed only beside cause');
  // a sent-back event's note (#7016) names the limit the engine's note came from
  if (event.kind === 'sent-back' && 'note' in event && !(typeof event.note === 'string' && event.note !== '')) errors.push('note must be a non-empty string');
  errors.push(...baseFailedErrors(event));
  errors.push(...branchFieldErrors(event));
  // task rides on visit events only; tasks is the plan's count after a plan step that writes or splits. task.of against the
  // latest tasks is left to the engine on purpose: events are history, so an older task.of may differ from the current count.
  if ('task' in event) {
    if (!['started', 'finished', 'sent-back'].includes(event.kind)) errors.push('task is allowed only on started, finished and sent-back events');
    const task = event.task;
    if (task !== null && typeof task === 'object' && !Array.isArray(task)) {
      const nOk = isInt(task.n) && task.n >= 1;
      const ofOk = isInt(task.of) && task.of >= 1;
      if (!nOk) errors.push('task.n must be a positive integer');
      if (!ofOk) errors.push('task.of must be a positive integer');
      if (nOk && ofOk && task.n > task.of) errors.push('task.n must not exceed task.of');
    }
  }
  // left is the files a cut read did not read: strings, on the review read's finished event only
  if ('left' in event) {
    if (!(event.kind === 'finished' && event.station === 'review' && event.step === 'read')) errors.push('left is allowed only on a finished event at review.read');
    if (Array.isArray(event.left) && !event.left.every((f) => typeof f === 'string')) errors.push('left must be a list of strings');
  }
  if ('editsLeft' in event) {
    if (!(event.kind === 'decided' && event.decision === 'accept')) errors.push('editsLeft is allowed only on a decided event with decision accept');
    if (isInt(event.editsLeft) && event.editsLeft < 0) errors.push('editsLeft must be an integer of at least 0');
  }
  if (isInt(event.tasks) && event.tasks < 1) errors.push('tasks must be a positive integer');
  if ('tasks' in event && !(event.kind === 'finished' && event.station === 'plan' && ['write', 'split'].includes(event.step))) {
    errors.push('tasks is allowed only on a finished event at plan.write or plan.split');
  }
  if (event.kind === 'finished' && typeof event.station === 'string' && typeof event.step === 'string') {
    // events.jsonl outlives process versions: a step this process data does not know passes on its common and
    // kind fields, and a worker block it carries is still validated. Only a known worker step must carry one.
    const name = `${event.station}.${event.step}`;
    const steps = stepIndex(proc);
    if (steps.error) {
      errors.push(steps.error);
    } else if (steps.worker.has(name)) {
      if (!('worker' in event)) errors.push(`worker is required on a finished ${name} event`);
      else errors.push(...workerErrors(event.worker, [...WORKER_REQUIRED, ...FINISHED_WORKER_REQUIRED]));
    } else if ('worker' in event) {
      const required = steps.known.has(name) ? WORKER_REQUIRED : [...WORKER_REQUIRED, ...FINISHED_WORKER_REQUIRED];
      errors.push(...workerErrors(event.worker, required));
    }
  } else if ('worker' in event) {
    errors.push(...workerErrors(event.worker, WORKER_REQUIRED));
  }
  if ('readings' in event) errors.push(...validateReadings(event.readings));
  if (typeof event.hold === 'string' && !HELD_REASONS.includes(event.hold)) errors.push(`hold ${JSON.stringify(event.hold)} is not one of ${HELD_REASONS.join(', ')}`);
  if (typeof event.draftUse === 'string' && !DRAFT_USES.includes(event.draftUse)) errors.push(`draftUse ${JSON.stringify(event.draftUse)} is not one of ${DRAFT_USES.join(', ')}`);
  if (typeof event.draftOutcome === 'string' && !DRAFT_OUTCOMES.includes(event.draftOutcome)) errors.push(`draftOutcome ${JSON.stringify(event.draftOutcome)} is not one of ${DRAFT_OUTCOMES.join(', ')}`);
  if (Array.isArray(event.failing)) errors.push(...failingErrors(event.failing, 'failing'));
  if (isObject(event.deputy)) errors.push(...deputyErrors(event.deputy));
  if (isObject(event.about)) errors.push(...aboutErrors(event.about));
  if (event.kind === 'held' && 'question' in event) errors.push(...validateQuestion(event.question, event.reason));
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
  text.replace(BOM, '').split(/\r?\n/).forEach((raw, i) => {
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

// ---- the handoff card ----

const CARD_LABELS = Object.freeze(['Item:', 'Did:', 'Changed:', 'Decided:', 'For the next step:', 'Open:', 'STATUS:']);
const CARD_STATUSES = Object.freeze(['done', 'partial', 'gap']);

// The first line is `CARD {n}`; each label starts a line, in order, at most once. The limit counts the text
// with \r\n normalised to \n, so a Windows checkout does not push a card over it.
function validateHandoffCard(text, { limit = shippedProcessOnce().handoffCard } = {}) {
  if (typeof text !== 'string') return result(['handoff card must be a string']);
  const norm = text.replace(BOM, '').replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  const errors = [];
  const first = /^CARD (\d+)$/.exec(lines[0]);
  if (!first) errors.push('first line must be "CARD {n}"');
  else errors.push(...checkVersion(Number(first[1]), 'CARD'));
  let last = -1;
  for (const label of CARD_LABELS) {
    const at = [];
    lines.forEach((l, i) => { if (l.startsWith(label)) at.push(i); });
    if (at.length === 0) { errors.push(`${label} is required`); continue; }
    if (at.length > 1) errors.push(`${label} appears more than once`);
    if (at[0] < last) errors.push(`${label} is out of order`);
    else last = at[0];
    if (label === 'STATUS:') {
      const status = lines[at[0]].slice(label.length).trim();
      if (!CARD_STATUSES.includes(status)) errors.push(`STATUS must be one of ${CARD_STATUSES.join(', ')}`);
    }
  }
  const needs = [];
  // Any line starting `Needs:` is read as the card's one Needs line, so a `Needs:` line inside the Open text makes the card invalid
  // unless it parses: the spec's rule, kept on purpose (a second Needs line read as prose would let a malformed need pass).
  lines.forEach((l, i) => { if (l.startsWith('Needs:')) needs.push(i); });
  if (needs.length > 1) errors.push('Needs: appears more than once');
  if (needs.length > 0) {
    const open = lines.findIndex((l) => l.startsWith('Open:'));
    const status = lines.findIndex((l) => l.startsWith('STATUS:'));
    if (open >= 0 && status >= 0 && (needs[0] < open || needs[0] > status)) errors.push('Needs: must come between Open: and STATUS:');
    const parsed = parseNeeds(lines[needs[0]]);
    if (!parsed.ok) errors.push(parsed.error);
  }
  if (norm.length > limit) errors.push(`card is ${norm.length} characters; the limit is ${limit}`);
  return result(errors);
}

// The parsed Needs: line of a card's text as { need, words, doneWhen }, or null when it has none or it does not parse.
function cardNeed(text) {
  if (typeof text !== 'string') return null;
  const line = text.replace(BOM, '').replace(/\r\n/g, '\n').split('\n').find((l) => l.startsWith('Needs:'));
  if (line === undefined) return null;
  const parsed = parseNeeds(line);
  return parsed.ok ? { need: parsed.need, words: parsed.words, doneWhen: parsed.doneWhen } : null;
}

// The Open: section of a card's lines (split on \n, \r\n already normalised), pure: [the Open: line's rest, ...the lines after it
// up to the first STATUS: or Needs: line after it], and `at`, the index in it of the Reading: line, or -1. null when there is no Open: line.
// build.js (the gap question and the reading cut short) and about.js (the reading whole) both read the card through it.
function cardOpenReading(lines) {
  const open = lines.findIndex((l) => l.startsWith('Open:'));
  if (open < 0) return null;
  let end = lines.findIndex((l, i) => i > open && (l.startsWith('STATUS:') || l.startsWith('Needs:')));
  if (end < 0) end = lines.length;
  const section = [lines[open].slice('Open:'.length), ...lines.slice(open + 1, end)];
  return { section, at: section.findIndex((l) => /^\s*Reading:/i.test(l)) };
}

// ---- findings, weights and allowance ----

const FINDING_STATES = Object.freeze(['listed', 'open', 'fixed', 'filing']);
const FINDINGS_REQUIRED = Object.freeze(['v', 'readings', 'findings']);
const FINDING_REQUIRED = Object.freeze(['id', 'inside', 'ship', 'where', 'text', 'state']);
const WEIGHTS_REQUIRED = Object.freeze(['v', 'measured', 'unit']);
const MODEL_WEIGHT_REQUIRED = Object.freeze(['input', 'output', 'cacheWrite', 'cacheRead']);
// The models a weights file names; each present one is checked, any other key passes unvalidated.
const WEIGHT_MODELS = Object.freeze(['sonnet', 'opus']);
const ALLOWANCE_REQUIRED = Object.freeze(['v', 'account', 'weeklyLeft', 'fiveHourLeft', 'reserve', 'readAt']);
const RESERVE_REQUIRED = Object.freeze(['weekly', 'fiveHour']);

const isFindingState = (s) => typeof s === 'string' && (FINDING_STATES.includes(s) || /^filed #\d+$/.test(s));

function validateFindings(obj) {
  if (!isObject(obj)) return result(['findings file must be an object']);
  const errors = [];
  for (const key of FINDINGS_REQUIRED) {
    if (!(key in obj)) errors.push(`${key} is required`);
  }
  if ('v' in obj) errors.push(...checkVersion(obj.v, 'v'));
  errors.push(...typeErrors('findings', obj));
  if (isObject(obj.readings)) errors.push(...validateReadings(obj.readings));
  if (Array.isArray(obj.findings)) {
    obj.findings.forEach((f, i) => {
      const at = `findings[${i}]`;
      if (!isObject(f)) { errors.push(`${at} must be an object`); return; }
      for (const key of FINDING_REQUIRED) {
        if (!(key in f)) errors.push(`${at}.${key} is required`);
      }
      for (const key of ['id', 'where', 'text']) {
        if (key in f && typeof f[key] !== 'string') errors.push(`${at}.${key} must be a string`);
      }
      for (const key of ['inside', 'ship']) {
        if (key in f && typeof f[key] !== 'boolean') errors.push(`${at}.${key} must be a boolean`);
      }
      if ('state' in f && !isFindingState(f.state)) {
        errors.push(`${at}.state must be one of ${FINDING_STATES.join(', ')} or "filed #N"`);
      }
    });
  }
  return result(errors);
}

// The plan the plan station writes (#7021): { v: 1, tasks: [...] }. Task count, empty files and done-when coverage are the Plan check's, not the shape's.
const PLAN_TITLE_MAX = 120;
const PLAN_WORDS_MAX = 300;
const PLAN_TASK_KEYS = Object.freeze(['n', 'title', 'files', 'doneWhen', 'tests', 'after', 'needs']);
// titleFull is the engine's own, written when it shortens a title over PLAN_TITLE_MAX (plan.js fitTitles); the planner never sends it
const PLAN_TASK_OPTIONAL = Object.freeze(['titleFull']);
const PLAN_KEYS = Object.freeze(['v', 'tasks']);
const PLAN_NEED_KEYS = Object.freeze(['word', 'words', 'doneWhen']);

// no absolute form of either platform (a leading slash or backslash, a drive), as plan.js's key-file read refuses, and no `..` segment
const isRepoRelative = (f) => isNonEmptyString(f) && !/^[\\/]|^[A-Za-z]:/.test(f) && !f.split(/[\\/]/).includes('..');
const intListErrors = (at, list, ok, what) => (!Array.isArray(list) ? [`${at} must be an array`]
  : list.flatMap((x, i) => (isInt(x) && ok(x) ? [] : [`${at}[${i}] must be ${what}`])));

function validatePlan(plan, { doneWhenCount, planLimit } = {}) {
  if (!isObject(plan)) return result(['plan must be an object']);
  const errors = [];
  if (!('v' in plan)) errors.push('v is required');
  else if (plan.v !== 1) errors.push('v must be 1');
  for (const key of Object.keys(plan)) if (!PLAN_KEYS.includes(key)) errors.push(`${key} is not a plan field`);
  if (!('tasks' in plan)) errors.push('tasks is required');
  else if (!Array.isArray(plan.tasks)) errors.push('tasks must be an array');
  const countKnown = isInt(doneWhenCount) && doneWhenCount >= 0;
  if (!countKnown) errors.push('doneWhenCount must be a non-negative integer');
  if (isInt(planLimit) && JSON.stringify(plan).length > planLimit) errors.push(`plan is longer than ${planLimit} characters`);
  const inDoneWhen = (x) => !countKnown || (x >= 1 && x <= doneWhenCount);
  const doneWhenWhat = `an integer from 1 to ${doneWhenCount}`;
  (Array.isArray(plan.tasks) ? plan.tasks : []).forEach((t, i) => {
    const at = `tasks[${i}]`;
    if (!isObject(t)) { errors.push(`${at} must be an object`); return; }
    for (const key of PLAN_TASK_KEYS) if (!(key in t)) errors.push(`${at}.${key} is required`);
    for (const key of Object.keys(t)) if (!PLAN_TASK_KEYS.includes(key) && !PLAN_TASK_OPTIONAL.includes(key)) errors.push(`${at}.${key} is not a task field`);
    if ('titleFull' in t && !isNonEmptyString(t.titleFull)) errors.push(`${at}.titleFull must be a non-empty string`);
    if ('n' in t && t.n !== i + 1) errors.push(`${at}.n must be ${i + 1}, the task's position`);
    if ('title' in t && !(isNonEmptyString(t.title) && t.title.length <= PLAN_TITLE_MAX)) errors.push(`${at}.title must be a non-empty string of at most ${PLAN_TITLE_MAX} characters`);
    if ('files' in t) {
      if (!Array.isArray(t.files)) errors.push(`${at}.files must be an array`);
      else t.files.forEach((f, j) => { if (!isRepoRelative(f)) errors.push(`${at}.files[${j}] must be a repository-relative path`); });
    }
    if ('doneWhen' in t) errors.push(...intListErrors(`${at}.doneWhen`, t.doneWhen, inDoneWhen, doneWhenWhat));
    if ('tests' in t) {
      if (!Array.isArray(t.tests)) errors.push(`${at}.tests must be an array`);
      else t.tests.forEach((x, j) => { if (typeof x !== 'string') errors.push(`${at}.tests[${j}] must be a string`); });
    }
    if ('after' in t) errors.push(...intListErrors(`${at}.after`, t.after, (x) => x >= 1 && x < t.n, `a task number from 1 to ${isInt(t.n) ? t.n - 1 : 'n - 1'}`));
    if ('needs' in t) {
      if (!Array.isArray(t.needs)) { errors.push(`${at}.needs must be an array`); return; }
      t.needs.forEach((need, j) => {
        const nat = `${at}.needs[${j}]`;
        if (!isObject(need)) { errors.push(`${nat} must be an object`); return; }
        for (const key of PLAN_NEED_KEYS) if (!(key in need)) errors.push(`${nat}.${key} is required`);
        for (const key of Object.keys(need)) if (!PLAN_NEED_KEYS.includes(key)) errors.push(`${nat}.${key} is not a need field`);
        if ('word' in need && !NEEDS_WORDS.includes(need.word)) errors.push(`${nat}.word "${need.word}" is not one of ${NEEDS_WORDS.join(', ')}`);
        if ('words' in need && !(isNonEmptyString(need.words) && need.words.length <= PLAN_WORDS_MAX)) errors.push(`${nat}.words must be a non-empty string of at most ${PLAN_WORDS_MAX} characters`);
        if ('doneWhen' in need) errors.push(...intListErrors(`${nat}.doneWhen`, need.doneWhen, inDoneWhen, doneWhenWhat));
      });
    }
  });
  return result(errors);
}

const isWeight = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

function validateWeights(obj) {
  if (!isObject(obj)) return result(['weights file must be an object']);
  const errors = [];
  for (const key of WEIGHTS_REQUIRED) {
    if (!(key in obj)) errors.push(`${key} is required`);
  }
  if ('v' in obj) errors.push(...checkVersion(obj.v, 'v'));
  errors.push(...typeErrors('weights', obj));
  const present = WEIGHT_MODELS.filter((model) => model in obj);
  if (present.length === 0) errors.push(`at least one of ${WEIGHT_MODELS.join(', ')} is required`);
  for (const model of present) {
    const weights = obj[model];
    if (!isObject(weights)) { errors.push(`${model} must be an object`); continue; }
    for (const kind of MODEL_WEIGHT_REQUIRED) {
      if (!(kind in weights)) errors.push(`${model}.${kind} is required`);
      else if (!isWeight(weights[kind])) errors.push(`${model}.${kind} must be a non-negative number`);
    }
  }
  return result(errors);
}

function validateAllowance(obj) {
  if (!isObject(obj)) return result(['allowance file must be an object']);
  const errors = [];
  for (const key of ALLOWANCE_REQUIRED) {
    if (!(key in obj)) errors.push(`${key} is required`);
  }
  if ('v' in obj) errors.push(...checkVersion(obj.v, 'v'));
  errors.push(...typeErrors('allowance', obj));
  if (isObject(obj.reserve)) {
    for (const key of RESERVE_REQUIRED) {
      if (!(key in obj.reserve)) errors.push(`reserve.${key} is required`);
      else if (typeof obj.reserve[key] !== 'number') errors.push(`reserve.${key} must be a number`);
    }
  }
  return result(errors);
}

// ---- the hub credential ----

const GITHUB_IDENTITY_SOURCES = Object.freeze(['hub']);
const GITHUB_IDENTITY_REQUIRED = Object.freeze(['v', 'source', 'chosenAt']);

function validateGithubIdentity(obj) {
  if (!isObject(obj)) return result(['github identity file must be an object']);
  const errors = [];
  for (const key of GITHUB_IDENTITY_REQUIRED) {
    if (!(key in obj)) errors.push(`${key} is required`);
  }
  if ('v' in obj) errors.push(...checkVersion(obj.v, 'v'));
  errors.push(...typeErrors('githubIdentity', obj));
  if (typeof obj.source === 'string' && !GITHUB_IDENTITY_SOURCES.includes(obj.source)) {
    errors.push(`source must be one of ${GITHUB_IDENTITY_SOURCES.join(', ')}`);
  }
  errors.push(...timeErrors(obj, ['chosenAt']));
  return result(errors);
}

function validateRepositories(arr) {
  if (!Array.isArray(arr)) return result(['repositories must be an array']);
  return result(arr.flatMap((entry, i) => (isSlug(entry) ? [] : [`repositories[${i}] must be "owner/name"`])));
}

// The token file holds a credential, so its validator's errors name a field and what was expected, never a value.
const TOKEN_FILE_REQUIRED = Object.freeze(['v', 'host', 'repo', 'login', 'token', 'expiresAt', 'permissions']);
const PERMISSION_LEVELS = Object.freeze(['read', 'write']);
// The six permissions the engine's GitHub calls need, and the level each needs; the hub asks for exactly these.
// validateGithubToken checks only the shape, so it accepts any permission name: the token file's reader
// refuses a file that permissionsBeyond finds anything in, and uses one that permissionsMissing finds a gap in.
const ENGINE_PERMISSIONS = Object.freeze({
  contents: 'write', issues: 'write', pull_requests: 'write', metadata: 'read', actions: 'read', checks: 'read',
});

function validateGithubToken(obj) {
  if (!isObject(obj)) return result(['token file must be an object']);
  const errors = [];
  for (const key of TOKEN_FILE_REQUIRED) {
    if (!(key in obj)) errors.push(`${key} is required`);
  }
  if ('v' in obj) errors.push(...checkVersion(obj.v, 'v'));
  errors.push(...typeErrors('githubToken', obj));
  for (const key of ['host', 'login', 'token']) {
    if (obj[key] === '') errors.push(`${key} must be a non-empty string`);
  }
  if (typeof obj.repo === 'string' && !isSlug(obj.repo)) errors.push('repo must be "owner/name"');
  errors.push(...timeErrors(obj, ['expiresAt']));
  if (isObject(obj.permissions)) {
    for (const name of Object.keys(obj.permissions)) {
      if (!PERMISSION_LEVELS.includes(obj.permissions[name])) errors.push(`permissions.${name} must be read or write`);
    }
  }
  return result(errors);
}

// Own keys only: a parsed `{"__proto__": ...}` has an own key of that name, and `toString` is never one of the six.
// Beyond the set: a name outside it, a `write` where it says `read`, or a level that is neither `read` nor `write`.
function permissionsBeyond(permissions) {
  const given = isObject(permissions) ? permissions : {};
  return Object.keys(given).filter((name) => !hasOwn(ENGINE_PERMISSIONS, name)
    || !PERMISSION_LEVELS.includes(given[name])
    || (given[name] === 'write' && ENGINE_PERMISSIONS[name] === 'read'));
}

function permissionsMissing(permissions) {
  const given = isObject(permissions) ? permissions : {};
  return Object.keys(ENGINE_PERMISSIONS).filter((name) => !hasOwn(given, name)
    || (ENGINE_PERMISSIONS[name] === 'write' && given[name] !== 'write'));
}

// The agent's report of what the hub said about each repository's token; entries are keyed by "owner/name".
const REPORT_MACHINE = Object.freeze(['enrolled', 'no-hub-token']);
const REPORT_LIST = Object.freeze(['ok', 'unreadable']);
const REPORT_STATES = Object.freeze(['ok', 'hub-unreachable', 'no-hub-token', 'refused']);
const TOKEN_REPORT_REQUIRED = Object.freeze(['v', 'writtenAt', 'machine', 'list', 'repos']);
const REPORT_ENTRY_REQUIRED = Object.freeze(['state', 'since', 'at']);
// No array here opens with 'status': tests/git-status-optional-locks.test.js reads such an array as git argv.
const REFUSED_ENTRY_REQUIRED = Object.freeze(['error', 'status']);

function reportEntryErrors(entry, at) {
  if (!isObject(entry)) return [`${at} must be an object`];
  const errors = [];
  const required = entry.state === 'refused' ? [...REPORT_ENTRY_REQUIRED, ...REFUSED_ENTRY_REQUIRED] : REPORT_ENTRY_REQUIRED;
  for (const key of required) {
    if (!(key in entry)) errors.push(`${at}.${key} is required`);
  }
  if ('state' in entry && !REPORT_STATES.includes(entry.state)) {
    errors.push(`${at}.state must be one of ${REPORT_STATES.join(', ')}`);
  }
  errors.push(...timeErrors(entry, ['since', 'at'], `${at}.`));
  for (const key of ['githubStatus', 'status']) {
    if (key in entry && typeof entry[key] !== 'number') errors.push(`${at}.${key} must be a number`);
  }
  if ('error' in entry && typeof entry.error !== 'string') errors.push(`${at}.error must be a string`);
  return errors;
}

function validateGithubTokenReport(obj) {
  if (!isObject(obj)) return result(['report must be an object']);
  const errors = [];
  for (const key of TOKEN_REPORT_REQUIRED) {
    if (!(key in obj)) errors.push(`${key} is required`);
  }
  if ('v' in obj) errors.push(...checkVersion(obj.v, 'v'));
  errors.push(...typeErrors('githubTokenReport', obj));
  errors.push(...timeErrors(obj, ['writtenAt']));
  for (const [key, list] of [['machine', REPORT_MACHINE], ['list', REPORT_LIST]]) {
    if (typeof obj[key] === 'string' && !list.includes(obj[key])) errors.push(`${key} must be one of ${list.join(', ')}`);
  }
  if (isObject(obj.repos)) {
    for (const slug of Object.keys(obj.repos)) {
      const at = `repos[${JSON.stringify(slug)}]`;
      if (!isSlug(slug)) errors.push(`${at} must be keyed by "owner/name"`);
      errors.push(...reportEntryErrors(obj.repos[slug], at));
    }
  }
  return result(errors);
}

// ---- the project card ----

const PROJECT_CARD_REQUIRED = Object.freeze(['card', 'engine', 'merge-grants-from', 'tests', 'ci', 'guarded', 'screens']);
const PROJECT_CARD_SECTIONS = Object.freeze({ tests: ['affected', 'full'], ci: ['workflow', 'job', 'starts-on'] });
const CONVENTION_REQUIRED = Object.freeze(['paths', 'read']);
const ENGINE_VALUES = Object.freeze(['on', 'off']);

const cardFail = (line, message) => { throw new Error(`project card line ${line}: ${message}`); };
const CARD_KEY = /^([A-Za-z0-9_][A-Za-z0-9_.-]*):(?: +|$)/;

// The value after `key:` or `- `: quoted, `[]`, or bare; undefined when empty (a nested block follows).
function cardScalar(text, line) {
  if (text === '' || text.startsWith('#')) return undefined;
  const q = text[0];
  if (q === '"' || q === '\'') {
    let out = '';
    let i = 1;
    let closed = false;
    for (; i < text.length; i++) {
      const c = text[i];
      if (q === '"' && c === '\\') {
        const n = text[i + 1];
        if (n !== '"' && n !== '\\') cardFail(line, `unsupported escape \\${n ?? ''} in a double-quoted value`);
        out += n;
        i++;
      } else if (c === q) {
        if (q === '\'' && text[i + 1] === '\'') { out += '\''; i++; continue; }
        closed = true;
        break;
      } else out += c;
    }
    if (!closed) cardFail(line, 'unterminated quoted value');
    if (!/^(?:[ \t]*|[ \t]+#.*)$/.test(text.slice(i + 1))) cardFail(line, 'unexpected text after a quoted value');
    return out;
  }
  if (q === '{') cardFail(line, 'a flow map is not supported');
  if (q === '|' || q === '>') cardFail(line, 'a block scalar is not supported');
  if ('&*!@%`]}?,'.includes(q)) cardFail(line, `a value cannot start with ${q}`);
  const cut = / #|\t#/.exec(text);
  const body = trimSpaceTabEnd(cut ? text.slice(0, cut.index) : text);
  if (q === '[') {
    if (body !== '[]') cardFail(line, 'only [] is supported as a list value');
    return [];
  }
  if (/^-( |$)/.test(body)) cardFail(line, 'a value cannot start with "- "');
  if (/: |:$/.test(body)) cardFail(line, 'a bare value cannot contain ": "; quote it');
  return /^-?\d+$/.test(body) ? Number(body) : body;
}

// A card comes from a repository the engine may not own, so trailing blanks are trimmed by a scan: the regex
// /[ \t]+$/ retries from every start inside a long blank run and takes time quadratic in its length.
function trimSpaceTabEnd(s) {
  let end = s.length;
  while (end > 0 && (s[end - 1] === ' ' || s[end - 1] === '\t')) end--;
  return s.slice(0, end);
}

// defineProperty, not assignment: `obj[key] = value` with the key `__proto__` would set the object's prototype
// instead of an own key, and the hasOwn duplicate check would never see it.
function setCardKey(obj, entry) {
  if (hasOwn(obj, entry.key)) cardFail(entry.line, `duplicate key ${entry.key}`);
  Object.defineProperty(obj, entry.key, { value: entry.value, enumerable: true, writable: true, configurable: true });
}

// The minimal reader for the project card: the subset the card uses, and a thrown error with a 1-based line
// number on anything else, never a silently wrong object.
function parseProjectCard(text) {
  const entries = [];
  text.replace(BOM, '').split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    if (/^[ \t]*(#|$)/.test(raw)) return;
    const indent = /^ */.exec(raw)[0].length;
    if (raw[indent] === '\t') cardFail(line, 'a tab in indentation is not supported');
    if (indent % 2 !== 0 || indent > 4) cardFail(line, `unsupported indentation of ${indent} spaces`);
    let rest = raw.slice(indent);
    const dash = rest === '-' || rest.startsWith('- ');
    if (dash) {
      rest = rest.slice(2);
      if (rest === '' || rest.startsWith(' ')) cardFail(line, 'a list item needs exactly one space after "-" and a value');
    }
    const m = CARD_KEY.exec(rest);
    if (m) {
      entries.push({ line, indent, dash, key: m[1], value: cardScalar(rest.slice(m[0].length), line) });
    } else if (dash) {
      const value = cardScalar(rest, line);
      if (value === undefined) cardFail(line, 'an empty list item');
      entries.push({ line, indent, dash, key: undefined, value });
    } else cardFail(line, 'expected "key: value"');
  });

  const out = {};
  let i = 0;
  while (i < entries.length) {
    const e = entries[i++];
    if (e.indent !== 0) cardFail(e.line, 'unexpected indentation');
    if (e.dash) cardFail(e.line, 'a list item at the top level is not supported');
    if (e.value !== undefined) { setCardKey(out, e); continue; }
    const next = entries[i];
    if (!next || next.indent !== 2) cardFail(e.line, `${e.key} has no value`);
    let block;
    if (next.dash) {
      block = [];
      while (i < entries.length && entries[i].indent === 2 && entries[i].dash) {
        const item = entries[i++];
        if (item.key === undefined) { block.push(item.value); continue; }
        if (item.value === undefined) cardFail(item.line, `${item.key} has no value`);
        const map = {};
        setCardKey(map, item);
        while (i < entries.length && entries[i].indent === 4) {
          const c = entries[i++];
          if (c.dash || c.value === undefined) cardFail(c.line, 'unsupported nesting in a list item');
          setCardKey(map, c);
        }
        block.push(map);
      }
    } else {
      block = {};
      while (i < entries.length && entries[i].indent === 2 && !entries[i].dash) {
        const c = entries[i++];
        if (c.value === undefined) cardFail(c.line, `${c.key}: nesting below the second level is not supported`);
        setCardKey(block, c);
      }
    }
    setCardKey(out, { line: e.line, key: e.key, value: block });
  }
  return out;
}

const isDay = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

function validateProjectCard(card) {
  if (!isObject(card)) return result(['project card must be an object']);
  const errors = [];
  for (const key of PROJECT_CARD_REQUIRED) {
    if (!(key in card)) errors.push(`${key} is required`);
  }
  if ('card' in card) errors.push(...checkVersion(card.card, 'card'));
  errors.push(...typeErrors('projectCard', card));
  if ('engine' in card && !ENGINE_VALUES.includes(card.engine)) errors.push(`engine must be ${ENGINE_VALUES.map((v) => JSON.stringify(v)).join(' or ')}`);
  if ('merge-grants-from' in card && !isDay(card['merge-grants-from'])) {
    errors.push('merge-grants-from must be a YYYY-MM-DD date');
  }
  for (const [section, keys] of Object.entries(PROJECT_CARD_SECTIONS)) {
    if (!(section in card)) continue;
    if (!isObject(card[section])) { errors.push(`${section} must be an object`); continue; }
    for (const key of keys) {
      if (!(key in card[section])) errors.push(`${section}.${key} is required`);
      else if (typeof card[section][key] !== 'string') errors.push(`${section}.${key} must be a string`);
    }
  }
  if (isObject(card.tests) && 'baseline' in card.tests && typeof card.tests.baseline !== 'string') errors.push('tests.baseline must be a string');
  if (isObject(card.tests) && 'install' in card.tests && typeof card.tests.install !== 'string') errors.push('tests.install must be a string');
  for (const key of ['guarded', 'screens']) {
    if (key in card && !isStringArray(card[key])) errors.push(`${key} must be an array of strings`);
  }
  if ('conventions' in card) {
    if (!Array.isArray(card.conventions)) errors.push('conventions must be an array');
    else {
      card.conventions.forEach((c, i) => {
        if (!isObject(c)) { errors.push(`conventions[${i}] must be an object`); return; }
        for (const key of CONVENTION_REQUIRED) {
          if (!(key in c)) errors.push(`conventions[${i}].${key} is required`);
          else if (typeof c[key] !== 'string') errors.push(`conventions[${i}].${key} must be a string`);
        }
      });
    }
  }
  return result(errors);
}

module.exports = {
  result, checkVersion, isIsoTime, isSlug, timeErrors,
  PROCESS_PATH, BRIEFS_DIR, BRIEF_FRAGMENTS, PROCESS_REQUIRED, WORKER_STEP_REQUIRED,
  loadProcess, validateProcess, workerSteps, knownSteps, routeSteps, routeWorkerSteps, LIMIT_KEYS, REVIEW_READS_MAX, STEPS,
  tokensFor, checkFit,
  EXAMPLES_DIR, VERSIONS, EVENT_KINDS, EVENT_REQUIRED, EVENT_KIND_REQUIRED, WORKER_REQUIRED,
  BRANCH_STATES, BRANCH_CAUSES, BEHIND_STATES, branchFieldErrors, MEASURE_UNITS, MEASURE_READINGS, REFUSED_REASONS, WAITING_REASONS, WAIT_CAUSES, WAIT_AGENT, BASE_CHANGED, BASE_FAILURES, BASE_FAILED_FIELDS, PAUSE_BY, PAUSE_REASONS, HELD_REASONS, SENT_BACK_REASONS, isTripBack, isRepoRelative, NEEDS_WORDS, parseNeeds, NEED_GITHUB, NEED_SANDBOX, NEED_OTHER, GIVEN_BACK_NEEDS, GIVEN_BACK_WHERE, SETTING_NAMES,
  MARK_REASONS, STAND_IN_REASONS, DECIDED_BY, DEPUTY_OUTCOMES, DRAFT_USES, DRAFT_OUTCOMES, QUESTION_REQUIRED, QUESTION_ANSWER_REQUIRED, validateQuestion,
  FINISHED_WORKER_REQUIRED, TOKEN_KINDS, READINGS_REQUIRED, CHECKPOINT_REQUIRED, LAST_REQUIRED, FIELD_TYPES,
  ABOUT_KEYS, ABOUT_CARD_KEYS, aboutErrors,
  typeErrors, validateReadings, validateEvent, validateCheckpoint, parseEventLines,
  CARD_LABELS, CARD_STATUSES, validateHandoffCard, cardNeed, cardOpenReading,
  FINDING_STATES, FINDINGS_REQUIRED, FINDING_REQUIRED, WEIGHTS_REQUIRED, MODEL_WEIGHT_REQUIRED,
  WEIGHT_MODELS, ALLOWANCE_REQUIRED, RESERVE_REQUIRED, validateFindings, validatePlan, PLAN_TITLE_MAX, PLAN_WORDS_MAX, validateWeights, validateAllowance,
  GITHUB_IDENTITY_SOURCES, GITHUB_IDENTITY_REQUIRED, validateGithubIdentity, validateRepositories,
  TOKEN_FILE_REQUIRED, PERMISSION_LEVELS, ENGINE_PERMISSIONS, validateGithubToken, permissionsBeyond, permissionsMissing,
  REPORT_MACHINE, REPORT_LIST, REPORT_STATES, TOKEN_REPORT_REQUIRED, REPORT_ENTRY_REQUIRED, REFUSED_ENTRY_REQUIRED,
  validateGithubTokenReport,
  LINE_ORDER_BY, LINE_PRIORITIES, LINE_ENTRY_REQUIRED,
  PROJECT_CARD_REQUIRED, PROJECT_CARD_SECTIONS, CONVENTION_REQUIRED, ENGINE_VALUES, parseProjectCard, validateProjectCard, isDay,
};
