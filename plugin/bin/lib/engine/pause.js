'use strict';
// The pause file and the two commands that write it (#6388). `pause.json` in the engine's folder says nothing new starts on
// this machine: the maintainer's `engine pause`, or the engine's own pause after a fault of the setup. It survives a restart
// and a login. A file that does not parse reads as a pause (fail closed): `engine resume` removes it.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const files = require('./files');
const lock = require('./lock');
const events = require('./events');
const checkpoint = require('./checkpoint');
const issues = require('./issues');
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

// Create `file` only when it is absent (a temporary file hard-linked into place, as lock.js does): true when this call made it.
function createFile(file, text) {
  files.refuseLink(file);
  const tmp = files.writeTemp(file, text);
  try {
    fs.linkSync(tmp, file);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
  }
}

const createPause = (dir, pause) => createFile(pauseFile(dir), `${JSON.stringify(pause, null, 2)}\n`);

// true only for the call that removed the file: a second resume finds it gone.
function clearPause(dir) {
  if (files.refuseLink(pauseFile(dir)) === 'missing') return false;
  try { fs.unlinkSync(pauseFile(dir)); return true; } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

// Every readable checkpoint that names an item; a damaged one is the loop's to say.
const checkpoints = (dir) => checkpoint.readAll(dir, { accept: (cp) => typeof cp.item === 'string' });

// Held checkpoints that carry an `answer` object: an answer recorded and not yet carried out.
const answersWaiting = (dir) => checkpoints(dir).filter((cp) => cp.held && isObject(cp.answer)).map((cp) => cp.item);

function runningStep(dir, { bootId, alive }) {
  for (const cp of checkpoints(dir)) {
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
  const left = checkpoints(dir).find((cp) => cp.item === running.item);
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

// ---- the engine's own pause, after a fault of the setup (storyboard 13) ----

const SELF_REASON = { silences: 'silence', restarts: 'restart' };

// The one comment on the faulted issue. A restart has no workers' output to point at, so that line is left out.
function selfPauseComment(reason, step) {
  const what = reason === 'restart'
    ? `two restarts of the engine came in the middle of ${step} of this item.`
    : `two workers in a row went silent on ${step} of this item.`;
  return [
    `The engine has paused itself on its machine: ${what}`,
    'This is a fault of the setup, not of the item; nothing is held and no answer is needed here.',
    ...(reason === 'restart' ? [] : ['The two workers\' output is on the machine, under the engine\'s folder for this item.']),
    'Nothing moves, in any repository, until `engine resume` is typed there.',
  ].join('\n');
}

// The comment half of a self-pause -> the lines to print (empty when it was posted). `own` is the engine's own pause.json: it is
// marked `commented: true` BEFORE the post, so two engines never post twice (a crash between the two is the one window where no
// comment lands), and marked false again when the post fails, so the next engine start posts it. A maintainer's pause is never
// written to: the comment is posted without a mark.
//
// Two engines' starts can both read `commented: false`: the post is taken with a create-only marker (`comment-posting`), held
// for the post and removed after, so one of them posts and the other leaves it to it. Under the marker the file is read again:
// nothing is written or posted unless it is still this engine's own pause (`by: 'engine'`, the same `at`), so a pause that
// `engine resume` cleared meanwhile is never brought back and its comment is never posted.
const POSTING_FILE = 'comment-posting';
const POSTING_STALE_MS = 5 * 60 * 1000; // a marker a killed process left: older than this, it is taken over

// -> the marker's nonce (a string) when this call holds the marker; false when another start does (fresh), or won the takeover
// of a stale one. The nonce is written into the marker and `dropPosting` removes only a marker that carries it.
// A stale marker is first renamed to a name of its own: of two starts that find it stale only the one whose rename succeeds
// removes it and makes the new one. A rename that took a marker which turned out fresh (the winner's new one) puts it back
// with a link; when another marker already stands there the renamed copy is left, and its owner's drop (nonce) leaves the new one.
function takePosting(dir) {
  const file = path.join(dir, POSTING_FILE);
  const nonce = crypto.randomBytes(8).toString('hex');
  for (let attempt = 0; attempt < 2; attempt++) {
    if (createFile(file, `${JSON.stringify({ pid: process.pid, nonce })}\n`)) return nonce;
    let age;
    try { age = Date.now() - fs.statSync(file).mtimeMs; } catch { continue; } // gone since: take it again
    if (age < POSTING_STALE_MS) return false;
    const aside = path.join(dir, `.${POSTING_FILE}.stale-${crypto.randomBytes(6).toString('hex')}`);
    try { fs.renameSync(file, aside); } catch { return false; } // another start's rename came first: its marker stands
    let taken = Infinity;
    try { taken = Date.now() - fs.statSync(aside).mtimeMs; } catch { /* gone: nothing to put back */ }
    if (taken < POSTING_STALE_MS) { // not stale after all: a live start's marker, put back
      try { fs.linkSync(aside, file); } catch (err) { if (err.code === 'EEXIST') return false; /* another marker stands: the copy is left */ }
      try { fs.unlinkSync(aside); } catch { /* already gone */ }
      return false;
    }
    try { fs.unlinkSync(aside); } catch { /* already gone */ }
  }
  return false;
}

// Remove the marker only when it is this start's own (its nonce): a marker another start made after this one's was taken stays.
function dropPosting(dir, nonce) {
  const file = path.join(dir, POSTING_FILE);
  try {
    if (JSON.parse(files.readText(file)).nonce === nonce) fs.unlinkSync(file);
  } catch { /* gone, or not ours to read */ }
}
const isOwnPause = (p, at) => Boolean(p) && p.by === 'engine' && !p.damaged && p.at === at;

function postSelfComment({ dir, pause, github, own }) {
  const m = /^([^#\s]+\/[^#\s]+)#([1-9]\d*)$/.exec(typeof pause.item === 'string' ? pause.item : '');
  if (!m) return [];
  const post = () => {
    try { return issues.postComment(github, m[1], Number(m[2]), selfPauseComment(pause.reason, pause.step)); } catch (err) { return { ok: false, detail: err && err.message ? err.message : String(err) }; }
  };
  const failure = (r) => [`the engine could not post its pause on #${m[2]} (${r.detail}); \`engine status\` shows the pause`];
  if (!own) { const r = post(); return r.ok ? [] : failure(r); }
  const nonce = takePosting(dir);
  if (!nonce) return [`the engine's pause comment on #${m[2]} is being posted by another start, or one stopped less than five minutes ago; the next start after that tries again`];
  try {
    const there = readPause(dir);
    if (!isOwnPause(there, pause.at) || there.commented === true) return []; // resumed, taken over, or posted by the start before
    writePause(dir, { ...there, commented: true });
    const r = post();
    if (r.ok) return [];
    const now = readPause(dir); // not written back over a pause that was resumed or taken over meanwhile
    if (isOwnPause(now, pause.at)) writePause(dir, { ...now, commented: false });
    return failure(r);
  } finally { dropPosting(dir, nonce); }
}

// -> string[]: the lines to print, empty when all went well. The first write is create-only, so a pause the maintainer made stands.
function selfPause({ dir, fault, github, now, account: accountName }) {
  const reason = SELF_REASON[fault.reason];
  if (!reason) return [];
  const pause = { by: 'engine', now: false, reason, cause: fault.text, at: files.isoOf(now), item: fault.item, step: fault.step, outputs: fault.outputs, ...(fault.host ? { host: fault.host } : {}), commented: false };
  if (createPause(dir, pause)) {
    const said = [];
    try { events.appendEvent({ dir, event: { kind: 'paused', repo: null, item: null, by: 'engine', reason, text: pauseText(pause) }, now, account: accountName }); } catch (err) { said.push(`the engine could not write its paused event (${err && err.message ? err.message : err}); the pause stands`); }
    return [...said, ...postSelfComment({ dir, pause, github, own: true })];
  }
  const there = readPause(dir);
  if (!there) return [];
  if (there.by === 'engine' && !there.damaged) return there.commented === true ? [] : postSelfComment({ dir, pause: there, github, own: true });
  return postSelfComment({ dir, pause, github, own: false });
}

module.exports = {
  selfPause, selfPauseComment, postSelfComment, takePosting, dropPosting,
  PAUSE_FILE, PAUSE_POLL_MS, PAUSE_NOW_WAIT_MS, PAUSE_NOW_STEP_MS,
  readPause, writePause, createPause, clearPause, answersWaiting, runningStep, pauseText, pauseLines, pauseCommand, resumeCommand, USAGE_PAUSE, USAGE_RESUME,
};
