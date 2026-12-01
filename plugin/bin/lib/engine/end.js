'use strict';
// The end without a merge (#6386): every way an item ends with no merge (a `stop` answer, a removed `auto:build` grant,
// a take-out at Accept) runs this one routine, in one fixed order, each step safe to repeat:
//   1. one move: `ending` is the why, `question` is cleared, one `stopped` event (skipped when `ending` is already set);
//   2. the pull request is closed when there is one and it is open;
//   3. one closing comment naming the kept branch and its last commit, unless the engine's own marked one is there;
//   4. `ready` is removed when the end asks for it;
//   5. the item's folder is removed (the working copy and the checkpoint with it);
//   6. the claim is released; a release that fails is said, never thrown.
// A failed step 2-4 throws, and the checkpoint's `ending` is still there, so the next run repeats from step 2. Step 5 comes
// after them for that reason: once the folder is gone no checkpoint is left to repeat from.
const checkpoint = require('./checkpoint');
const pulls = require('./pulls');
const workspace = require('./workspace');
const { releaseClaim } = require('./claim');
const { mv, SetupFault } = require('./item-state');
const { LABELS } = require('../issues/record-vocabulary');

const marker = (repoName, number, branch) => `<!-- engine-end ${repoName}#${number} ${branch} -->`;

function closingText(repoName, number, branch, commit) {
  return `The engine stopped work on this item. The branch ${branch} is kept at ${commit.slice(0, 7)}.\n${marker(repoName, number, branch)}`;
}

function endWithoutMerge(s, cp, { why, where, removeReady }) {
  const [, repoName] = s.slug.split('/');
  const fault = (what, r) => new SetupFault(`${what}: ${r.detail}`, where);
  const current = checkpoint.readCheckpoint(s.itemDir) || cp;
  if (current.ending === undefined || current.ending === null) {
    mv(s, { ending: why, question: null }, { kind: 'stopped', ...where, reason: s.scrub(why) });
  }
  if (current.pr !== null && current.pr !== undefined && pulls.pull(s.github, s.slug, current.pr).state === 'open') {
    const closed = pulls.closePull(s.github, s.slug, current.pr);
    if (!closed.ok) throw fault('the pull request could not be closed', closed);
  }
  const mark = marker(repoName, s.number, current.branch);
  const me = pulls.viewerLogin(s.github);
  if (!pulls.comments(s.github, s.slug, s.number).some((c) => c.login === me && c.body.split(/\r?\n/).includes(mark))) {
    const posted = pulls.postComment(s.github, s.slug, s.number, closingText(repoName, s.number, current.branch, current.commit));
    if (!posted.ok) throw fault('the closing comment could not be posted', posted);
  }
  if (removeReady) {
    const removed = pulls.removeLabel(s.github, s.slug, s.number, LABELS.READY);
    if (!removed.ok) throw fault('the ready label could not be removed', removed);
  }
  workspace.remove(s.itemDir);
  const released = releaseClaim({ github: s.github, slug: s.slug, number: s.number, runId: s.ctx.runId, reason: why, now: s.ctx.now, host: s.machine, machine: s.machineId });
  if (!released.ok) s.say(s.scrub(`the claim stays: ${released.detail}`));
  return { end: 'stopped', reason: why, text: s.scrub(`stopped; the branch ${current.branch} is kept at ${current.commit.slice(0, 7)}`) };
}

module.exports = { endWithoutMerge, closingText, marker };
