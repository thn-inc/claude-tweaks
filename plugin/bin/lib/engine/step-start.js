'use strict';
// What state a step starts from, and who establishes it (#6384). One answer for every path into a launch (a first try, a
// fresh one, a continued one, a repeat after a restart, a new visit after a trip back, a Build that starts again):
// `establish` puts the item in the state the checkpoint's `startTree` and `startCard` name. The working copy's tracked
// files, its index and its untracked files are the tree's, handoff-card.txt is the card (absent when it is null) and no
// card file is in the working copy, whatever an earlier worker left there.
//
// Who takes a new start, always both keys in one checkpoint write:
//   schedule · workspace            the base's tree, no card
//   a try that is to be continued   the edits and the card its worker left (takeStart), in the move that ends that try
//   a worker that passed            the tree the checks after Build judged, and its card: the checks start from it
//   a trip back                     the tree that was judged or tested, and the card
//   a start that is gone            the tree of the checkpoint's commit, no card (newStart)
// Everything else keeps both as recorded. So a Build that starts again, for a changed process version or for a commit that
// cannot be finished, only begins a new visit (buildAgain): what a dead worker left is never staged.
//
// A start is gone when its tree object is not in the working copy's store: the copy was lost and cloned again. The spec's
// rebuild then begins the visit again at the checkpoint's commit: no trip is counted and no try is used.
const workspace = require('./workspace');
const checkpoint = require('./checkpoint');
const { removeCardFile } = require('./build');
const { STEPS } = require('./shapes');
const { SetupFault, at, put } = require('./item-state');

// A new visit of Build: no trip counted, both tries, the recorded start kept unless `extra` names another.
function buildAgain(s, extra = {}) {
  const cp = checkpoint.readCheckpoint(s.itemDir);
  put(s, { visit: (cp.visit || 1) + 1, ends: [], restarts: {}, last: { ...STEPS.IMPLEMENT, try: 0 }, committing: null, worker: null, engine: null, ...extra });
}

// Build begins again at the checkpoint's commit: the edits since are gone, and the card that told of them with them.
function newStart(s) {
  buildAgain(s, { startTree: workspace.headTree(at(s)), startCard: null });
}

function noCardFile(s) {
  const stuck = removeCardFile(s.workDir);
  if (stuck) throw new SetupFault(stuck, STEPS.IMPLEMENT);
}

// The edits and the card an ended worker left, as the start of the next try. The card's file is never part of a tree.
function takeStart(s) {
  noCardFile(s);
  return { startTree: workspace.stageTree(at(s)), startCard: checkpoint.readCard(s.itemDir) };
}

// The working copy at the checkpoint's commit, else rebuilt (from the pushed branch, or at the base when nothing was
// pushed). A commit that was under way may have moved HEAD already: finishCommit settles that one.
// `routine`: the caller moved HEAD itself (a base run's detached checkout) and is putting it back, so the "put back" line,
// which tells a person a recovery happened, is not said; a real recovery (a clone again, leftovers) still is.
function ensureCopy(s, cp, { routine = false } = {}) {
  let head = null;
  try { head = workspace.headAt(at(s)); } catch { /* no working copy, or a damaged one */ }
  if (head === cp.commit || (cp.committing && head !== null)) return;
  const baseRef = s.github.defaultBranch(s.slug);
  const r = workspace.restoreTo({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, branch: cp.branch, commit: cp.commit, pushed: cp.pushed, base: cp.base, baseRef });
  if (r.cloned || !routine) s.say(`the working copy was ${r.cloned ? 'cloned again' : 'put back'} at ${r.commit.slice(0, 7)}`);
  if (r.leftover) s.say(`${r.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  if (r.commit !== cp.commit) throw new SetupFault(`the checkpoint's commit ${cp.commit.slice(0, 7)} was never pushed and is gone with the working copy`);
}

// -> true when the item stands at its start; false when the start was gone and Build begins again (read the checkpoint).
function establish(s, cp) {
  ensureCopy(s, cp);
  noCardFile(s);
  if (!workspace.hasTree({ ...at(s), tree: cp.startTree })) {
    newStart(s);
    s.say('the edits since the last commit are gone with the working copy: build starts again, no trip and no try counted');
    return false;
  }
  workspace.restoreTree({ ...at(s), tree: cp.startTree });
  if (cp.startCard === null || cp.startCard === undefined) checkpoint.removeCard(s.itemDir); else checkpoint.writeCard(s.itemDir, cp.startCard);
  return true;
}

module.exports = { buildAgain, newStart, takeStart, ensureCopy, establish };
