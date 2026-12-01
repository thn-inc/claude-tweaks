'use strict';
// The end without a merge (#6386): every way an item ends with no merge (a `stop` answer, a removed `auto:build` grant,
// a take-out at Accept) runs this one routine, in one fixed order, each step safe to repeat:
//   1. one move: `ending` is the why, `question` and `stopPending` are cleared, one `stopped` event (skipped when `ending`
//      is already set and `stopPending` is not: a stop sets `ending` with `stopPending` first, and leaves the event to this move);
//   2. the pull request is closed when there is one and it is open;
//   3. one closing comment naming the kept branch and its last commit (or saying the branch was never pushed, so none
//      is kept), unless the engine's own marked one is there;
//   4. `ready` is removed when the end asks for it;
//   5. the claim is released; a release that fails is said (`the claim stays: ...`), never thrown, and the folder stays; a
//      release whose label or comment failed is said too (`the claim is released; ...`);
//   6. the item's folder is removed (the working copy and the checkpoint with it), only after the release went through.
// A failed step 2-4 throws, and the checkpoint's `ending` is still there, so the next run repeats from step 2. The folder
// goes last for that reason: once it is gone no checkpoint is left to repeat from, so a kill or a failed release before
// that point must still find `ending` and repeat the release (safe to repeat: a released claim skips the write, the label
// DELETE takes a 404). A repeat uses the `ending` the checkpoint already records as the why, not the caller's; `removeReady`
// stays the caller's argument, so a caller resuming from `ending` passes the same one.
const checkpoint = require('./checkpoint');
const pulls = require('./pulls');
const workspace = require('./workspace');
const { releaseClaim } = require('./claim');
const { mv, SetupFault } = require('./item-state');
const { LABELS } = require('../issues/record-vocabulary');

const marker = (repoName, number, branch) => `<!-- engine-end ${repoName}#${number} ${branch} -->`;

// What is kept: the branch at its last commit, when the engine pushed it; a branch never pushed is not on GitHub to keep.
const keptText = (branch, commit, pushed) => (pushed ? `The branch ${branch} is kept at ${String(commit).slice(0, 7)}.` : `The branch ${branch} was never pushed, so it is not kept.`);

function closingText(repoName, number, branch, commit, pushed = true) {
  return `The engine stopped work on this item. ${keptText(branch, commit, pushed)}\n${marker(repoName, number, branch)}`;
}

function endWithoutMerge(s, cp, { why: passedWhy, where, removeReady }) {
  const [, repoName] = s.slug.split('/');
  const fault = (what, r) => new SetupFault(`${what}: ${r.detail}`, where);
  const current = checkpoint.readCheckpoint(s.itemDir) || cp;
  const recorded = current.ending !== undefined && current.ending !== null;
  const why = recorded ? current.ending : passedWhy;
  // a stop's move sets `ending` with `stopPending`, which this move clears: a repeat that still finds it writes the
  // `stopped` event a kill took
  if (!recorded || current.stopPending === true) {
    mv(s, { ending: why, question: null, stopPending: null }, { kind: 'stopped', ...where, reason: s.scrub(why) });
  }
  if (current.pr !== null && current.pr !== undefined && pulls.pull(s.github, s.slug, current.pr).state === 'open') {
    const closed = pulls.closePull(s.github, s.slug, current.pr);
    if (!closed.ok) throw fault('the pull request could not be closed', closed);
  }
  const pushed = current.pushed === true;
  const mark = marker(repoName, s.number, current.branch);
  const me = pulls.viewerLogin(s.github);
  if (!pulls.comments(s.github, s.slug, s.number).some((c) => c.login === me && c.body.split(/\r?\n/).includes(mark))) {
    const posted = pulls.postComment(s.github, s.slug, s.number, closingText(repoName, s.number, current.branch, current.commit, pushed));
    if (!posted.ok) throw fault('the closing comment could not be posted', posted);
  }
  if (removeReady) {
    const removed = pulls.removeLabel(s.github, s.slug, s.number, LABELS.READY);
    if (!removed.ok) throw fault('the ready label could not be removed', removed);
  }
  const released = releaseClaim({ github: s.github, slug: s.slug, number: s.number, runId: s.ctx.runId, reason: why, now: s.ctx.now, host: s.machine, machine: s.machineId });
  if (released.ok) {
    workspace.remove(s.itemDir);
    if (released.labelFailed) s.say(s.scrub(`the claim is released; ${released.labelFailed}`));
  } else s.say(s.scrub(`the claim stays: ${released.detail}`));
  const kept = pushed ? `the branch ${current.branch} is kept at ${String(current.commit).slice(0, 7)}` : `the branch ${current.branch} was never pushed`;
  return { end: 'stopped', reason: why, text: s.scrub(`stopped; ${kept}`) };
}

module.exports = { endWithoutMerge, closingText, marker };
