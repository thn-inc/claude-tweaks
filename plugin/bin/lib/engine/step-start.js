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
//
// `bringUpToDate` is the one update-from-main protocol, shared by the red-base Test and the merge answer (#6614).
const workspace = require('./workspace');
const checkpoint = require('./checkpoint');
const { removeCardFile } = require('./build');
const { STEPS } = require('./shapes');
const pulls = require('./pulls');
const planMod = require('./plan');
const { SetupFault, at, put, messageOf, stepColumn } = require('./item-state');

// The Build visit's package folders (`s.buildPackages`, run-item.js's install before the first worker, #6705): closed and
// forgotten, so the next Build launch installs again; a note from the close is said once. Every new visit and every copy
// cloned again (its node_modules is gone) comes here, as does every end of Build in run-item.js.
function closeBuildPackages(s) {
  const packages = s.buildPackages;
  if (!packages) return;
  s.buildPackages = null;
  let note;
  try { note = packages.close(); } catch (err) { note = `the package folders could not be removed: ${messageOf(err)}`; }
  if (note) s.say(s.sayScrub(note));
}

// A new visit of Build: no trip counted, both tries, the recorded start kept unless `extra` names another. On the medium route
// it is a new visit of the task being built (#7023); with no task current and every task of plan.json built (a changed
// process version at Review), the whole change's Test runs again instead: a rebuild would throw the built tasks away, and
// the Test proves them again.
function buildAgain(s, extra = {}) {
  closeBuildPackages(s);
  const cp = checkpoint.readCheckpoint(s.itemDir);
  let step = STEPS.IMPLEMENT;
  if (cp.route === 'medium') step = allBuilt(s, cp) ? STEPS.AFFECTED : STEPS.TASK;
  put(s, { visit: (cp.visit || 1) + 1, ends: [], restarts: {}, last: { ...step, try: 0 }, committing: null, worker: null, engine: null, ...extra });
}

// Whether no task is current and every task of plan.json is built.
function allBuilt(s, cp) {
  const t = checkpoint.tasksOf(cp);
  if (t.current !== null || t.built.length === 0) return false;
  const admitted = checkpoint.readAdmit(s.itemDir);
  if (admitted === null) throw checkpoint.named('CHECKPOINT_INVALID', 'admit.json is missing');
  const plan = planMod.readPlan(s.itemDir, { doneWhenCount: planMod.doneWhenLines(admitted.issue.body).length });
  if (plan === null) throw checkpoint.named('CHECKPOINT_INVALID', 'plan.json is missing');
  return plan.tasks.every((task) => t.built.includes(task.n));
}

// Build begins again at the checkpoint's commit: the edits since are gone, and the card that told of them with them.
function newStart(s) {
  buildAgain(s, { startTree: workspace.headTree(at(s)), startCard: null });
}

// `where`: the Build step the fault is at (the medium route's build · task, #7023).
function noCardFile(s, where = STEPS.IMPLEMENT) {
  const stuck = removeCardFile(s.workDir);
  if (stuck) throw new SetupFault(stuck, where);
}

// The edits and the card an ended worker left, as the start of the next try. The card's file is never part of a tree.
function takeStart(s, where = STEPS.IMPLEMENT) {
  noCardFile(s, where);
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
  if (r.cloned) closeBuildPackages(s);
  if (r.cloned || !routine) s.say(`the working copy was ${r.cloned ? 'cloned again' : 'put back'} at ${r.commit.slice(0, 7)}`);
  if (r.leftover) s.say(`${r.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  if (r.commit !== cp.commit) throw new SetupFault(`the checkpoint's commit ${cp.commit.slice(0, 7)} was never pushed and is gone with the working copy`);
}

// -> true when the item stands at its start; false when the start was gone and Build begins again (read the checkpoint).
function establish(s, cp, where = STEPS.IMPLEMENT) {
  ensureCopy(s, cp);
  noCardFile(s, where);
  if (!workspace.hasTree({ ...at(s), tree: cp.startTree })) {
    newStart(s);
    s.say('the edits since the last commit are gone with the working copy: build starts again, no trip and no try counted');
    return false;
  }
  workspace.restoreTree({ ...at(s), tree: cp.startTree });
  if (cp.startCard === null || cp.startCard === undefined) checkpoint.removeCard(s.itemDir); else checkpoint.writeCard(s.itemDir, cp.startCard);
  return true;
}

// The one update-from-main protocol the red-base Test and the merge answer share (#6614): the branch is merged with the default
// branch and pushed, and `refs/engine/base` moves to the merge's second parent (the one commit a fix on main reaches the item by)
// before the caller's move records `commit` and `base` together. The branch's head on GitHub is read on every call: a head that is
// neither the checkpoint's commit nor its recorded `updating` merge was moved by another hand, and nothing is merged or pushed.
// A branch deleted on GitHub fails the head read (`pulls.branchHead` throws a GithubError), so the item is not re-pushed; that is
// how both callers meet it.
// -> { state: 'moved' } | { state: 'current', commit } | { state: 'merged', commit, patch } | { state: 'conflict', files }
//    | { state: 'push-refused', detail }. `beforeMerge` runs once the head is known to be ours, before any merge; `beforePush` runs
//    just before a merge of main is pushed, so an update that conflicts, or finds the branch current, never reaches it.
//    `fetched: true`: the caller has just fetched the default branch (workspace.fetchBase), and the update uses that fetch.
//    A `current` or `merged` result that went through workspace.updateFromBase carries `fetched: true`: the default branch's
//    tracking ref is this pass's (a merge settled from `updating` fetches nothing and carries none).
//    A `merged` result's `patch` is what every caller's move records of the merge: `commit`, `base` and, on the medium route,
//    the tasks re-anchored on it (reanchorPatch). `base` is in the patch alone, so a caller cannot record the merge without the
//    re-anchor (#7023).
function bringUpToDate(s, cp, { beforeMerge, beforePush, fetched = false } = {}) {
  const head = pulls.branchHead(s.github, s.slug, cp.branch);
  if (head !== cp.commit && !(typeof cp.updating === 'string' && head === cp.updating)) return { state: 'moved' };
  // a kill after `beforePush` recorded the merge: the head says whether its push went out
  if (typeof cp.updating === 'string' && head === cp.commit) {
    put(s, { updating: null });
    cp = { ...cp, updating: null };
  }
  if (beforeMerge) beforeMerge();
  const merged = (commit) => {
    const base = workspace.secondParent({ ...at(s), commit });
    workspace.setBaseRef({ ...at(s), base });
    return { state: 'merged', commit, patch: { commit, base, ...reanchorPatch(s, cp, commit) } };
  };
  if (typeof cp.updating === 'string' && head === cp.updating) {
    ensureCopy(s, { ...cp, commit: head, pushed: true });
    return merged(head);
  }
  // a base run a kill cut off leaves the copy detached at the base, and a kill after the merge an unpushed merge at HEAD
  ensureCopy(s, cp);
  const r = workspace.updateFromBase({ ...at(s), branch: cp.branch, baseRef: s.github.defaultBranch(s.slug), fetched, beforePush: (c) => { if (beforePush) beforePush(); put(s, { updating: c }); } });
  if (r.state === 'current') { put(s, { updating: null }); return { state: 'current', commit: r.commit, fetched: true }; }
  if (r.state === 'conflict') return { state: 'conflict', files: r.files };
  if (r.pushed !== true) return { state: 'push-refused', detail: r.detail || null };
  return { ...merged(r.commit), fetched: true };
}

// A merge from main into a medium item's branch (#7023): a task's change is read from `tasks.from`, so `from` moves to the
// merge `commit` (main's files are never the task's), and what the task had changed before it, from its old `from` to the
// checkpoint's commit, is kept in `tasks.kept`: a task's change is `kept` and `from` to its tree. This holds whether or not a
// task is current: once every task is built, `from` and `kept` are still the last task's, which a failing Test of the whole
// change or a change at Review or Merge sends back (a task that becomes current starts both again). Every merge of main into
// the branch (a visit's update, a red base's, a run-again's, a merge answer's) writes this patch in the move that records it:
// bringUpToDate's `merged` result carries it in its `patch`, beside the merge's `commit` and `base`.
// -> a checkpoint patch, {} for an item off the medium route or with no task begun.
function reanchorPatch(s, cp, commit) {
  if (!cp || cp.route !== 'medium') return {};
  const t = checkpoint.tasksOf(cp);
  if (t.from === null) return {};
  const own = workspace.changedFiles({ ...at(s), base: t.from || cp.base, tree: cp.commit });
  return { tasks: { ...t, from: commit, kept: [...new Set([...(t.kept || []), ...own])].sort() } };
}

// Whether the item's branch holds main before a worker's visit (#6957), and, with the setting on (`on`), the update that brings it
// up to date. The read is one fetch of the default branch and whether the checkpoint's commit holds it; the act is bringUpToDate,
// fed that fetch. `where` ({ station, step }, cp.last when absent) is the visited step its lines name. `on` is a boolean or a
// function that reads it, called only once the read finds the branch behind, so a current branch reads no setting.
// `fetched: true`: the caller fetched the default branch on this pass (a red base's update), and the read uses that fetch.
// -> { branchState, conflictFiles?, cause? }, the visit event's fields. A failure of the read or the act is a
// state, never a throw, a wait or an event: the visit goes on. A failed fetch is always `unread`, never `update-failed`.
// A merge that went out is remembered on the checkpoint (`branchUpdate`) until a visit event carries it, so a visit whose read
// finds the branch current after it reads `brought-up-to-date`; a read that finds the branch behind again is this visit's own.
// The act is not tried when the recorded start is not the tree of the checkpoint's commit (it holds edits the commit does not,
// which a start taken from the merge would drop), nor while the checkpoint's pull request is open (the merge of main is Merge's).
// A merge an earlier pass pushed and a kill kept from its record (`cp.updating` is the branch's head on GitHub) was authorized and
// is out: it is settled first, setting on or off, through bringUpToDate's own path for it (no new merge, no push), and the visit
// reads `brought-up-to-date`. The read checks the checkpoint's commit, which that merge has already replaced.
// Whose `updating` that is: never the red-base Test's, whose updateFromMain runs first in testPhase and settles its own (its
// push refused, it waits and this path is not reached). It is this path's own, or a merge or run-again answer's whose push went
// out and whose carry a kill cut off before its move, when a newer answer was then carried out instead (a change: the trip back
// leaves `updating` as it was). An answer carried out again settles its own through bringUpToDate before the held move lets Build
// or Test run. In every case the head on GitHub is a merge of main the engine pushed, under an answer or the setting, so the
// visit starts from it and reads `brought-up-to-date`, which is what happened to the branch.
function branchBeforeVisit(s, cp, { on, where, fetched = false } = {}) {
  ensureCopy(s, cp); // outside the try: a working copy that cannot be put back is today's fault
  const failed = (cause) => ({ branchState: 'update-failed', cause });
  const column = stepColumn(where || cp.last);
  // a throw of the act is a real git or GitHub fault: said with its message, so it leaves a trace, and the visit goes on
  const faulted = (err) => {
    s.say(s.sayScrub(`${column}${cp.branch} could not be brought up to date with main (${messageOf(err)}); left as it was`));
    return failed('error');
  };
  let r = null;
  if (typeof cp.updating === 'string') {
    let head = null;
    try { head = pulls.branchHead(s.github, s.slug, cp.branch); } catch { /* the read and the act below meet it */ }
    if (head === cp.updating) {
      try { r = bringUpToDate(s, cp); } catch (err) { return faulted(err); }
    }
  }
  if (r === null) {
    let holds;
    try {
      const baseRef = s.github.defaultBranch(s.slug);
      if (!fetched) workspace.fetchBase({ ...at(s), baseRef });
      holds = workspace.holdsBase({ ...at(s), baseRef, commit: cp.commit });
    } catch (err) {
      return { branchState: 'unread', cause: err && err.code === 'fetch-failed' ? 'fetch-failed' : 'error' };
    }
    if (holds) return { branchState: cp.branchUpdate ? 'brought-up-to-date' : 'current' };
    if (!(typeof on === 'function' ? on() : on)) return { branchState: 'behind' };
    try {
      if (cp.startTree !== workspace.headTree(at(s))) return failed('error');
      if (cp.pr && pulls.pull(s.github, s.slug, cp.pr).state === 'open') return failed('pull-request-open');
      r = bringUpToDate(s, cp, { fetched: true });
    } catch (err) {
      return faulted(err);
    }
  }
  if (r.state === 'current') return { branchState: 'current' };
  if (r.state === 'merged') {
    // Outside the act's try, after the push: a failed checkpoint write is a fault that throws, not a failure of the act (the merge
    // went out). `cp.updating`, recorded before the push, lets the next pass settle it above.
    put(s, { ...r.patch, pushed: true, startTree: workspace.headTree(at(s)), updating: null, branchUpdate: { commit: r.commit } });
    s.say(`${column}${cp.branch} brought up to date with main at ${r.commit.slice(0, 7)}; no visit added`);
    return { branchState: 'brought-up-to-date' };
  }
  if (r.state === 'conflict' && Array.isArray(r.files) && r.files.length >= 1) {
    s.say(`${column}${cp.branch} conflicts with main in ${r.files.length} file(s); left as it was`);
    return { branchState: 'conflict', conflictFiles: r.files.length };
  }
  if (r.state === 'moved' || r.state === 'push-refused') return failed(r.state);
  return failed('error');
}

module.exports = { buildAgain, newStart, takeStart, ensureCopy, establish, bringUpToDate, branchBeforeVisit, closeBuildPackages };
