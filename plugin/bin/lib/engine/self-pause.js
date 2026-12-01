'use strict';
// The engine's own pause, after a fault of the setup (storyboard 13, #6388): the create-only pause file the engine writes, its
// `paused` event, and the one comment on the faulted issue, posted under a create-only `comment-posting` marker so two engine
// starts never post it twice. The pause file itself and the maintainer's `engine pause`/`engine resume` are pause.js's, which
// re-exports these names; this module requires pause.js and pause.js requires this one only when a name is read, so neither
// load waits on the other.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const files = require('./files');
const lock = require('./lock');
const events = require('./events');
const issues = require('./issues');
const { readPause, writePause, createPause, pauseText } = require('./pause');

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
    files.refuseLink(file);
    if (lock.createExclusive(file, `${JSON.stringify({ pid: process.pid, nonce })}\n`)) return nonce;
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
  const failure = (r) => [`the engine could not post its pause on #${m[2]} (${files.collapse(r.detail, 200)}); \`engine status\` shows the pause`];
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

module.exports = { selfPause, selfPauseComment, postSelfComment, takePosting, dropPosting };
