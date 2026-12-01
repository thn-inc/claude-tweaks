'use strict';
// The pause file and the two commands that write it (#6388). `pause.json` in the engine's folder says nothing new starts on
// this machine: the maintainer's `engine pause`, or the engine's own pause after a fault of the setup. It survives a restart
// and a login. A file that does not parse reads as a pause (fail closed): `engine resume` removes it.
// The engine's own pause and its one comment are self-pause.js's; their names are re-exported here, read lazily.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const lock = require('./lock');
const events = require('./events');
const checkpoint = require('./checkpoint');
const { isAncestorOrSelf } = require('../path-guard');
const { engineRunning } = require('./liveness');

const PAUSE_FILE = 'pause.json';
const PAUSE_POLL_MS = 1000;
const PAUSE_NOW_WAIT_MS = 30000;
const PAUSE_NOW_STEP_MS = 500;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const { hhmm } = files;
const pauseFile = (dir) => path.join(dir, PAUSE_FILE);
const numberOf = (item) => { const m = /#(\d+)$/.exec(typeof item === 'string' ? item : ''); return m ? m[1] : '?'; };
// How a line names an item: `#N` when it has a number, else the item as it is written; null when there is no item to name.
const tagOf = (item) => {
  if (typeof item !== 'string' || !item) return null;
  return /#(\d+)$/.test(item) ? `#${numberOf(item)}` : files.collapse(item, 80);
};

function readPause(dir) {
  const text = files.readText(pauseFile(dir));
  if (text === null) return null;
  try {
    const o = JSON.parse(text);
    if (isObject(o)) return o;
  } catch { /* damaged: read as a pause */ }
  return { by: 'maintainer', now: false, cause: 'pause.json does not parse', at: null, damaged: true };
}

const writePause = (dir, pause) => files.writeJsonAtomic(pauseFile(dir), pause);

// Create the pause file only when it is absent (lock.js's create-only write, a link refused): true when this call made it.
function createPause(dir, pause) {
  files.refuseLink(pauseFile(dir));
  return lock.createExclusive(pauseFile(dir), `${JSON.stringify(pause, null, 2)}\n`);
}

// true only for the call that removed the file: a second resume finds it gone.
function clearPause(dir) {
  if (files.refuseLink(pauseFile(dir)) === 'missing') return false;
  try { fs.unlinkSync(pauseFile(dir)); return true; } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

// The checkpoints are checkpoint.readItems's (an item shaped "owner/repo#N"); a damaged one is the loop's to say.
// The items with a pending question, held or waiting at Accept, whose issue holds an answer the next pass carries out
// (answers.js answerWaits: carry's and the Accept waiting pass's own reading of the comments and verdict labels), read from
// GitHub, since a paused engine or none at all records nothing (storyboard 2). `githubOf(repo)` is the GitHub of a
// repository. -> { items: [item], unread: [{ item, detail }] }: an item whose read failed is not counted and is named in
// `unread`; nothing throws. answers.js is required here, when first called: it loads the modules that load this one.
function answersWaiting(dir, githubOf) {
  const { answerWaits } = require('./answers');
  const items = [];
  const unread = [];
  for (const cp of checkpoint.readItems(dir)) {
    if (!cp.question) continue;
    const it = checkpoint.itemOf(cp.item);
    if (!it) continue;
    try {
      if (answerWaits(githubOf(it.repo), it.repo, it.number, cp)) items.push(cp.item);
    } catch (err) {
      unread.push({ item: cp.item, detail: files.collapse(files.oneLine(err && err.message), 200) });
    }
  }
  return { items, unread };
}

// One line per item whose answers could not be read for the count (answersWaiting's `unread`).
const unreadLines = (unread) => unread.map((u) => `answers on ${files.collapse(u.item.replace('#', ' #'), 100)} could not be read (${u.detail}); they are not counted`);

function runningStep(dir, { bootId, alive }) {
  for (const cp of checkpoint.readItems(dir)) {
    if (!cp.engine || !alive(cp.engine.pid) || !lock.sameBoot(cp.engine.bootId, bootId)) continue;
    const step = cp.worker && typeof cp.worker.step === 'string' ? cp.worker.step.replace('.', ' · ') : 'test · affected';
    return { item: cp.item, step };
  }
  return null;
}

function pauseText(pause) {
  if (pause.damaged) return 'paused: pause.json in the engine\'s folder does not parse; `engine resume` removes it';
  const since = hhmm(pause.at);
  if (pause.by !== 'engine') return `paused by you since ${since}`;
  const step = typeof pause.step === 'string' && pause.step ? pause.step : null;
  const tag = tagOf(pause.item);
  const tagged = tag ? ` (${tag})` : '';
  const where = (word) => (step ? ` ${word} ${step}${tagged}` : tagged);
  return pause.reason === 'restart'
    ? `paused by the engine since ${since} · two restarts${where('in the middle of')}`
    : `paused by the engine since ${since} · two silences in a row${where('on')}`;
}

function tilde(p, home) {
  return typeof home === 'string' && home && isAncestorOrSelf(home, p) ? path.join('~', path.relative(home, p)) : p;
}

function pauseLines(pause, { answers = 0, home } = {}) {
  const text = pauseText(pause);
  if (pause.damaged) return [text];
  if (pause.by !== 'engine') {
    let part = '';
    if (answers === 1) part = ' · 1 answer waits';
    else if (answers > 1) part = ` · ${answers} answers wait`;
    return [`${text}${part} · \`engine resume\` to go on`];
  }
  if (pause.reason === 'restart') return [text, '    mend the setup, then `engine resume`'];
  if (typeof pause.outputs !== 'string' || !pause.outputs) return [text, '    mend the setup, then `engine resume`'];
  return [text, `    the two workers' output: ${tilde(pause.outputs, home)}${path.sep} · mend the setup, then \`engine resume\``];
}

const USAGE_PAUSE = 'usage: engine pause [--now]';
const USAGE_RESUME = 'usage: engine resume';
const account = (env) => events.accountName(env).name;

// `pause --now` after the file says `now: true`: the running engine's timer aborts its worker; wait, at most PAUSE_NOW_WAIT_MS, until that step's checkpoint has no engine or no engine runs.
async function stopWorker(ctx) {
  const { dir, out, bootId, alive, sleep } = ctx;
  if (!engineRunning({ dir, bootId, alive }).running) {
    out('paused. No engine is running on this machine, so no worker was stopped; nothing starts until `engine resume`.');
    return 0;
  }
  const running = runningStep(dir, ctx);
  if (!running) { out('paused. No worker was running; nothing new starts. Survives a restart and a login.'); return 0; }
  const where = `${running.step} (${tagOf(running.item)})`;
  const stillRunning = () => runningStep(dir, ctx) !== null && engineRunning({ dir, bootId, alive }).running;
  // bounded by a count of sleeps, not by the clock: the wait is PAUSE_NOW_WAIT_MS in steps of PAUSE_NOW_STEP_MS
  for (let i = 0; i < Math.ceil(PAUSE_NOW_WAIT_MS / PAUSE_NOW_STEP_MS) && stillRunning(); i++) await sleep(PAUSE_NOW_STEP_MS);
  // an engine that is gone with its checkpoint still naming it died during the wait (one that stopped the worker cleared the entry first)
  const left = checkpoint.readItems(dir).find((cp) => cp.item === running.item);
  if (!engineRunning({ dir, bootId, alive }).running && left && left.engine) {
    out(`paused. The engine is no longer running, so the worker on ${where} was not stopped by it and its tokens are not counted here; after \`engine resume\` the step starts again when an engine next runs.`);
    return 0;
  }
  out(stillRunning()
    ? `paused. The worker on ${where} was told to stop and has not yet; \`engine status\` shows when it has.`
    : `paused. The worker on ${where} was stopped; its tokens are counted and the step starts again on resume.`);
  return 0;
}

async function pauseCommand(args, ctx) {
  const { dir, out, now, env } = ctx;
  if (args.some((a) => a !== '--now')) { out(USAGE_PAUSE); return 2; }
  const already = (p) => out(p.damaged ? 'already paused: pause.json in the engine\'s folder does not parse; `engine resume` removes it' : `already paused: ${pauseText(p)}`);
  const wantNow = args.includes('--now');
  const existing = readPause(dir);
  if (existing) {
    // `--now` over the maintainer's own plain pause escalates it in place (no second event); an engine pause, a damaged one or one already `now` stands.
    if (!(wantNow && existing.by === 'maintainer' && !existing.now && !existing.damaged)) { already(existing); return 0; }
    // looked at again just before the write: a `resume` that came meanwhile is not undone, and another pause is not overwritten
    const again = readPause(dir);
    if (!again) { out('not paused any more: `engine resume` was typed meanwhile; nothing was changed'); return 0; }
    if (!(again.by === 'maintainer' && again.at === existing.at && !again.damaged)) { already(again); return 0; }
    writePause(dir, { ...again, now: true });
    return stopWorker(ctx);
  }
  const pause = { by: 'maintainer', now: wantNow, at: files.isoOf(now) };
  if (!createPause(dir, pause)) { // a pause made between the look and the write stands: never overwritten, no second event
    const theirs = readPause(dir);
    if (theirs) already(theirs); else out('already paused');
    return 0;
  }
  // the event is written only while the pause it tells of stands: a `resume` that took the file away first has already said "not paused"
  const standing = readPause(dir);
  if (!standing || standing.by !== 'maintainer' || standing.at !== pause.at) {
    out('paused, and resumed again before it was written down: nothing is paused and no event was written');
    return 0;
  }
  events.appendEvent({ dir, event: { kind: 'paused', repo: null, item: null, by: 'maintainer', text: pauseText(pause) }, now, account: account(env) });
  if (wantNow) return stopWorker(ctx);
  const running = runningStep(dir, ctx);
  out(running
    ? `paused. The running step finishes (${running.step} on ${tagOf(running.item)}); nothing new starts. Survives a restart and a login.`
    : 'paused. Nothing is running now; nothing new starts. Survives a restart and a login.');
  return 0;
}

function resumeCommand(args, ctx) {
  const { dir, out, now, env, bootId, alive } = ctx;
  if (args.length) { out(USAGE_RESUME); return 2; }
  if (!clearPause(dir)) { out('not paused; there is nothing to resume'); return 0; }
  events.appendEvent({ dir, event: { kind: 'resumed', repo: null, item: null, by: 'maintainer', text: 'resumed by you' }, now, account: account(env) });
  const live = engineRunning({ dir, bootId, alive });
  out(live.running
    ? `resumed. The running engine goes on (since ${hhmm(live.owner.since)}).`
    : 'resumed. No engine is running on this machine: type `engine once` to go on with what it holds.');
  return 0;
}

module.exports = {
  PAUSE_FILE, PAUSE_POLL_MS, PAUSE_NOW_WAIT_MS, PAUSE_NOW_STEP_MS,
  readPause, writePause, createPause, clearPause, answersWaiting, unreadLines, runningStep, pauseText, pauseLines, pauseCommand, resumeCommand, USAGE_PAUSE, USAGE_RESUME,
};

// self-pause.js's names, read through this module as before. Each is required when it is first read, not at load: self-pause.js
// requires this module, so a load-time require here would be a cycle.
for (const name of ['selfPause', 'selfPauseComment', 'postSelfComment', 'takePosting', 'dropPosting']) {
  Object.defineProperty(module.exports, name, { enumerable: true, get: () => require('./self-pause')[name] });
}
