'use strict';
// The engine's step machine (#6384, #6385): one item from admit through Review and Merge (#6386), and the same path after a stop. The loop keeps
// nothing between steps that is not on disk: every pass reads the checkpoint, decides the next step from it, and writes the
// move; resuming after a stop is the same path as going on. The step is read from `last` ({station, step, try}) and `ends`
// (the visit's tries that ended badly):
//   last schedule·claim                       -> make the working copy
//   last schedule·workspace                   -> Build, visit 1, try 1; on the medium route the plan station's visit first
//   last plan·write, no planState, try = ends.length -> another try of the planner (or the hold the ends add up to); a pass
//                                                writes plan.json, scrubbed, before the move that sets planState written
//   last plan·write, planState set            -> the plan check (planCheckPhase): a written plan.json is read first (one missing
//                                                or invalid is a damaged checkpoint); it passes (plan·check), begins a split
//                                                (plan·split), sends the planner back (plan·write, with what was missed) or
//                                                gives the item back at Plan (give-back.js). No question, no worker
//   last plan·split, try > ends.length        -> the plan check again, on the changed plan
//   the medium route (#7023): last plan·check, or build·task try = ends.length -> a task visit (taskPhase); build·task try >
//                                                ends.length -> its checks and commit; build·commit -> the task's Test;
//                                                test·affected try 0 -> the whole change's Test (below: Build, one task a visit)
//   last build·implement, try = ends.length   -> another try (or the hold the ends add up to); try 0 is a visit's start
//   last build·implement, a card whose Needs line gives back (wider) -> the give-back act (give-back.js), before the try is judged
//   last build·implement, try > ends.length   -> the last try passed: the checks after Build, then commit and push. A pass is
//                                                judged from the tree and the stream alone and recorded first; what the checks
//                                                read from GitHub, and a kill or a failed read among them, costs no worker
//   last build·commit                         -> Test
//   last test·affected                        -> Review, try 1 (`ends` are emptied by Test's pass)
//   last review·read, try = ends.length       -> another try (or the hold the ends add up to)
//   last review·read, try > ends.length       -> the last try replied: its reply is merged into findings.json once,
//                                                outside defects are filed, open findings hold (over the limit) or
//                                                trip back to Build, and none open is `reviewed`
//   a routed review·read (`reviewed`), and every merge step -> Merge's next step (merge.js runMerge, checkpoint.phaseOf)
//   `ending` set                              -> the end without a merge is repeated (end.js), before `held` is read
// A trip back sets last to build·implement try 0 with `ends` empty and a new visit. `committing`, `worker` and `engine` on
// the checkpoint say a commit, a worker step or Test was under way when the run stopped.
//
// Writes. Every move is checkpoint.move (the checkpoint with `pending` first, the event, the checkpoint again), so a stop
// between its writes replays the event by its key; a resume calls replayPending first. The moves that write no event write
// the checkpoint alone and are named where they are: the intent to commit (`committing`), `engine` before Test and its
// clearing after a fault of the setup there, the reset after a fault line, a Build that starts again (a changed process
// version, a commit that cannot be finished, a start that is gone), the previous release's `tested` cleared as Review
// starts, and a plan visit too large to send (`planState: 'too-large'`; the Plan check's give-back is the item's first event
// after it). A stop between any two writes of a step leaves a state this file reads again. What throws between the end of a
// worker, or of Test, and its move is one guard's (afterWorker, tripBack): the step is closed, `engine` cleared, a wait of the setup written, and the next run repeats the step.
//
// Restarts. A checkpoint with `engine` set belongs to the process that was running a worker step or Test (isRestart in
// resume.js). The resume kills what the checkpoint's tally and the pid files record, removes the leftovers
// (sweepLeftovers), closes the dead worker's tally, writes one `interrupted` event with reason engine-restart carrying the
// worker block (its tokens, counted once), and repeats that step: no try, no trip. The count `restarts["{station}.{step}"]`
// is per visit; a second restart in the same step, as two silences in a row, is a fault of the setup that stops the engine
// (one line, the item left at its checkpoint, the count reset so the next run tries the step again). The same sweep runs
// before every launch and Test (accountFor).
//
// What a step starts from: step-start.js. What a stop of the engine (Ctrl-C) means to a phase: item-state.js.
//
// The Build install (#6705). When the card names `tests.install`, Build runs it (test-step.js installStep) after the try's start
// is established and before the worker, into package folders under `workers/`: `s.buildPackages` holds them, the worker is
// handed their home, and the sweep before each launch keeps them, so a second try that follows in the same runItem call uses
// the same install. They live only in this runItem call's memory: they are closed when the item leaves Build (any other phase),
// when runItem returns or throws (a wait between the tries, at the pick, the material limits or a process not accounted for,
// returns it too), and when a new visit begins or the copy is cloned again (step-start.js closeBuildPackages); the next launch
// after any of these installs again, and a folder a dead engine left is swept. The install writes no checkpoint and uses no try:
// a failure is a setup wait at build · implement, a stop of the engine is the stop, and an install its runner ended (a silence)
// is an `interrupted` event counted as Test's is (runnerInterrupted).
//
// Prints. Text from issues, cards, git and tools goes through `collapse` before it is printed or written to an event.
const fs = require('node:fs');
const path = require('node:path');
const workspace = require('./workspace');
const checkpoint = require('./checkpoint');
const { phaseOf } = checkpoint;
const claimMod = require('./claim');
const identity = require('./identity');
const events = require('./events');
const admitMod = require('./admit');
const endMod = require('./end');
const giveBack = require('./give-back');
const build = require('./build');
const { runTest, installStep } = require('./test-step');
const baseTest = require('./base-test');
const baseState = require('./base-state');
const shapes = require('./shapes');
const limitsMod = require('./limits');
const tries = require('./tries');
const judgeTry = require('./judge-try');
const { isRestart, sweepLeftovers } = require('./resume');
const { closeTally, readTally } = require('./tally');
const { lstatType } = require('../path-guard');
const {
  MACHINE, SetupFault, PUSH_REFUSED_SUFFIX, messageOf, makeState, buildGrantOf, at, stepWord, stepColumn, commitMessage, stopped, stopReason, interruptedEnd, mv, put, running,
  scopeOf, endWaits, waitFor, waitSetup, pickGate, hold, withdrawAsking, faulted, without,
} = require('./item-state');
const { buildAgain, newStart, takeStart, ensureCopy, establish, bringUpToDate, branchBeforeVisit, closeBuildPackages } = require('./step-start');
const settings = require('./settings');
const { modelWords, highestAsk, deputyAnswered, deputyDrafted, TEST_HOLD, testHoldFound, testHoldEffects, taskLine } = require('./holds');
const pulls = require('./pulls');
const { launchEnvFor } = require('./account-pick');
const { codeSpan } = require('./files'); // a file name in a question: GitHub links nothing in a code span
const merge = require('./merge');
const answers = require('./answers');
const deputy = require('./deputy');

const { collapse, faultText, engineVersion, readText } = require('./files');
const findings = require('./findings');
const { readStep, replyText, runReview } = require('./review');
const { noteTask, noteOf, noteTaskNumbers, withNote, noteFinding, notesHold, passedPatch, fixMaterial, fixRouting } = require('./review-notes');
const reviewRead = require('./review-read');
const planMod = require('./plan');
const taskMod = require('./task');
const planCheck = require('./plan-check');
const report = require('./report');
const deputyDay = require('./deputy-day');
const { blocksOf } = require('./failing-output');
const { pathReason } = require('./door');
const { loadRelease } = require('./release');
const { redactOrWithhold } = require('../walkthrough/redact');

const { CLAIM, WORKSPACE, PLAN_WRITE, PLAN_CHECK, PLAN_SPLIT, TASK, IMPLEMENT, COMMIT, AFFECTED, READ } = shapes.STEPS;
const keyOf = (where) => `${where.station}.${where.step}`;

const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
const minutes = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
const workerBlock = (b) => ({ model: b.model, effort: b.effort, turns: b.turns, firstTurn: b.firstTurn, rewritten: b.rewritten, tokens: b.tokens, byModel: b.byModel });
const splitModel = (v) => { const [model, effort] = String(v).split('/'); return { model, effort }; };

// ---- material and trips ----

// The order's number, title and body as one material value (#7026); none for a build that is not a part.
const orderMaterial = (plan) => (plan.order ? { order: `#${plan.order.number} ${plan.order.title}\n\n${plan.order.body}` } : {});
const baseMaterial = (s) => { const plan = checkpoint.readAdmit(s.itemDir) || {}; return { issue: (plan.issue && plan.issue.body) || '', ...orderMaterial(plan), convention: (plan.conventions || []).map((c) => ({ read: c.read, text: c.text })) }; };
// material.json holds the material of the visit it was written for: a trip writes the next visit's material before the event that
// sends the item back, with `forVisit` and the documents it `added`. Until that event lands the current visit's workers were
// handed it without them, and the check after Build must judge against what they were handed.
function materialOf(s, cp, { forWorker = false } = {}) {
  // `limit-note` is the engine's own note for one sandbox trip (#7016): only the visit it was set for reads it (`forWorker`);
  // what a trip carries forward drops it (checkpoint.carriedMaterial), so it never rides a later trip
  const { forVisit, added, ...material } = checkpoint.readMaterial(s.itemDir) || baseMaterial(s);
  const carried = checkpoint.carriedMaterial(material);
  const rest = forWorker && material['limit-note'] !== undefined ? { ...carried, 'limit-note': material['limit-note'] } : carried;
  if (Number.isInteger(forVisit) && forVisit > ((cp && cp.visit) || 1) && Array.isArray(rest.convention)) {
    return { ...rest, convention: rest.convention.filter((d) => !(added || []).includes(d.read)) };
  }
  return rest;
}

// A trip back to Build: the next step's material is on disk before the event that sends the item back, and the move takes
// `startTree` (the tree that was judged or tested) and the card as the new start. `material()` is asked here, so whatever
// fails between Test's end and its move is one fault: `engine` is cleared, and the step is repeated by the next run. A
// third trip holds the item instead. `patch` is more of the same move, applied after the trip's own keys (Merge clears its
// pull request and `allowed`, a conflict names the new branch); `resetTrips` (a `change` answer only) skips the third-trip
// check and starts the count again from zero. A trip back always leaves the item not tested. `startCard` is the card that
// belongs to `startTree` when the caller keeps a recorded start (a `change` answer to a hold raised at Build keeps both as
// recorded); absent, the card the last worker left, which belongs to a tree that was judged or tested. `task` (the medium
// route's whole-change Test only) is the task the trip goes back to, in place of the current one.
async function tripBack(s, cp, { reason, where, tryNo, startTree, startCard: keptCard, material, added, patch = {}, resetTrips = false, note, task }) {
  if (!shapes.SENT_BACK_REASONS.includes(reason)) throw new Error(`${reason} is not a sent-back reason`);
  // a hold at the plan station (plan · write, or plan · split's no-valid-card) runs the planner again, never Build
  if ([PLAN_WRITE, PLAN_SPLIT].some((w) => keyOf(where) === keyOf(w))) return planAgain(s, { reason, where, tryNo, material, patch });
  // the medium route's trips are a task's and the item's (#7023): the task being built goes back, never the whole item
  if (cp.route === 'medium' && TASK_TRIP_REASONS.includes(reason)) {
    return taskTrip(s, cp, { n: task === undefined ? checkpoint.tasksOf(cp).current : task, reason, where, tryNo, startTree, startCard: keptCard, material, added, patch, resetTrips, note });
  }
  if (!resetTrips && cp.roundTrips >= s.proc.roundTrips) {
    // the failing output the trip would have handed over, for the deputy (#6815); one that cannot be had is none
    let failingOutput = '';
    try { const m = material()['failing-output']; failingOutput = typeof m === 'string' ? m : ''; } catch { failingOutput = ''; }
    return hold(s, {
      reason: 'third-trip-back', where, cause: reason, failingOutput, found: [`a third trip back to build would be needed (${reason}); it takes a decision from you`],
      checked: `the item has made ${cp.roundTrips} of its ${s.proc.roundTrips} trips back (${reason} would be the next)`,
    });
  }
  const visit = (cp.visit || 1) + 1;
  const trips = resetTrips ? 0 : cp.roundTrips + 1;
  // only here, below the medium hand-off above: the small path's trip (a small item's) removes the medium route's Review read
  // records, so a changed change is read again (#7024); a medium item's trips clear them in taskTrip
  // a trip to a fresh branch cut from main (a conflict, a change after the merge) leaves what was found about the old branch:
  // its update and conflict are not the new branch's; its behind visits happened and still count toward the next question (#6957)
  const freshBranch = patch.branch !== undefined && patch.branch !== cp.branch
    ? { branchVisits: { ...checkpoint.branchVisitsOf(cp), updated: false, conflictFiles: null }, branchUpdate: null, branchVisit: null }
    : {};
  let startCard;
  try {
    checkpoint.writeMaterial(s.itemDir, { ...material(), forVisit: visit, added });
    startCard = keptCard === undefined ? checkpoint.readCard(s.itemDir) : keptCard;
  } catch (err) {
    put(s, { engine: null });
    throw new SetupFault(`the trip back to build could not be prepared: ${messageOf(err)}`, where);
  }
  mv(s, { roundTrips: trips, visit, ends: [], restarts: {}, last: { ...IMPLEMENT, try: 0 }, startTree, startCard, worker: null, engine: null, ...(cp.tested ? { tested: false } : {}), ...(cp.reviewed ? { reviewed: false } : {}), ...(cp.baseRed ? { baseRed: null } : {}), ...freshBranch, ...READ_RECORDS_CLEARED, ...patch }, { kind: 'sent-back', ...where, try: tryNo, to: IMPLEMENT.station, reason, ...(note === undefined ? {} : { note }) });
  s.say(`${stepColumn(where)}${reason} → back to build${resetTrips ? ', the trip count starts again' : ` (trip ${trips} of ${s.proc.roundTrips})`}`);
  return null;
}

// A change answer to a hold at plan · write (#7021): the plan visit starts again, never Build. Its material (the note with it)
// is on disk before the move, and planPhase hands the note to the planner. The move clears the visit's ends and the plan
// station's record (planState, planInput, planSize) and a split's (splitting, planEnds: the new visit starts its own ends);
// `splits` stays, as it counts the item's splits. No trip is counted, and the visit and the start stay as they are. Its
// event is a sent-back from the held step (plan · write or plan · split) to plan.
function planAgain(s, { reason, where, tryNo, material, patch }) {
  try {
    checkpoint.writeMaterial(s.itemDir, material());
  } catch (err) {
    put(s, { engine: null });
    throw new SetupFault(`the plan visit could not be prepared again: ${messageOf(err)}`, where);
  }
  mv(s, { ends: [], restarts: {}, last: { ...PLAN_WRITE, try: 0 }, planState: undefined, planInput: undefined, planSize: undefined, splitting: undefined, splitFrom: undefined, planEnds: undefined, worker: null, engine: null, ...patch }, { kind: 'sent-back', ...where, try: tryNo, to: PLAN_WRITE.station, reason });
  s.say(`${stepColumn(where)}${reason} → the plan visit starts again`);
  return null;
}

// ---- admit and claim ----

function refused(s, event, text) {
  admitMod.recordRefusal({ dir: s.dir, event, now: s.ctx.now, account: s.account });
  s.say(`refused (${event.reason}): ${collapse(text)}`);
  return { end: 'refused', reason: event.reason, text: collapse(text), taken: true };
}

// A not-granted item this machine's engine still claims, with no checkpoint here: naming it is asking, so it is ended (one
// `stopped` event, one closing comment, the claim released; end.js). Another claim, or none, keeps the refusal -> result | null.
// `lacksGrant`: for a refusal that is not itself not-granted (admit checks size and ready first), the claim is read first and the
// labels only when the claim is this machine's own; a label read that fails keeps the refusal as it was, with nothing said.
function endUnheld(s, lacksGrant = null) {
  const seen = claimMod.readClaim({ github: s.github, slug: s.slug, number: s.number, host: s.machine, machine: s.machineId, now: s.ctx.now });
  if (seen.state !== 'own') return null;
  if (lacksGrant) {
    let granted;
    try { granted = buildGrantOf(s).on; } catch (err) {
      if (err && err.name === 'NoCredentialError') throw err;
      return null;
    }
    if (granted) return null;
  }
  const ended = endMod.endUnheldClaim({ github: s.github, slug: s.slug, number: s.number, dir: s.dir, account: s.account, now: s.ctx.now, host: s.machine, machine: s.machineId, claimRunId: seen.runId, print: s.say });
  return { ...ended, taken: true };
}

// An item with a checkpoint, before each of its steps (the engine's `beforeStep`, after its pause check) -> a result | null:
// an end begun earlier is finished, and an item whose `auto:build` grant was removed is stopped (storyboard 13; end.js). A
// failed label read throws GithubError: runItem's `failure` ends the run with nothing changed (fail closed). At Merge the
// station reads the grant itself before each step up to land (merge.js runMerge), and after the merge a removed grant ends
// nothing, so a Merge step is left to it. The exception is a HELD item at a Merge step before land: runMerge never runs for a
// held item (its answers are carried instead), so the grant is read here, and a removal is a stop, never a hold.
const BEFORE_LAND = ['open', 'ci', 'facts', 'land'];
// An end begun earlier is finished: a give-back (#7017) by its own act, any other by end.js. Routed here so end.js and give-back.js never require each other.
const endBegun = (s, reason) => (reason === 'given-back' ? giveBack.resumeGiveBack(s) : endMod.endFor(s, reason));
function grantStep(s, cp) {
  if (cp.ending) return endBegun(s, cp.ending.reason);
  const mergePhase = merge.phaseOfMerge(cp);
  if (mergePhase !== null && !(cp.held && !cp.mergeCommit && BEFORE_LAND.includes(mergePhase))) return null;
  if (!buildGrantOf(s).on) return endMod.endFor(s, 'grant-removed');
  return null;
}

async function admitPath(s) {
  const { ctx } = s;
  const a = admitMod.admit({ github: s.github, slug: s.slug, number: s.number, host: s.machine, machine: s.machineId, dir: s.dir, process: s.proc, account: s.who, now: ctx.now, policy: ctx.policy, named: ctx.mode === 'named', checkAllowance: !s.deps.picker, say: s.sayLine, permissions: s.permissions });
  if (await stopped(s.signal)) return interruptedEnd(s, false);
  if (a.gone) { s.say(a.text); return { end: 'refused', reason: 'gone', text: collapse(a.text), taken: true }; }
  // admit checks the size and ready labels before the grant: a grant removed together with one of them is a removed grant too
  if (a.refused === 'not-granted' || a.refused === 'not-small' || a.refused === 'not-ready') {
    const ended = endUnheld(s, a.refused !== 'not-granted');
    if (ended) return ended;
  }
  if (a.refused) return refused(s, a.event, a.text);
  if (a.queued) { s.say(a.text); return { end: 'waiting', reason: 'queued', text: collapse(a.text), taken: false }; }
  if (a.waiting) {
    const scope = a.waiting === 'no-allowance' ? MACHINE : a.waiting === 'tokens' ? 'item' : 'repo';
    return waitFor(s, a.waiting, a.text, { scope, taken: false, ...(a.waiting === 'tokens' ? { where: IMPLEMENT } : {}) });
  }
  // The question count, and the deputy's one answer or draft (#6815, #6956), continue from this issue's earlier admissions: read before anything
  // is written, so a failed read leaves nothing behind.
  const comments = pulls.comments(s.github, s.slug, s.number);
  const isMine = pulls.engineMatcher(s.github, s.slug);
  const repoName = s.slug.split('/')[1];
  const asked = highestAsk(comments, isMine, repoName, s.number);
  const answeredBefore = deputyAnswered(comments, isMine, repoName, s.number);
  const draftedBefore = deputyDrafted(comments, isMine, repoName, s.number);
  endWaits(s, 'repo', MACHINE, 'item');
  const { plan } = a;
  // a run that kept work on this machine but never reached GitHub keeps its number (#6898)
  const run = workspace.nextRun([...s.github.listBranches(s.slug, `item/${s.number}-`), ...workspace.keptRuns(s.dir, s.slug, s.number)], s.number);
  const branch = workspace.branchName(s.number, run);
  const claimed = (s.deps.claimIssue || claimMod.claimIssue)({ github: s.github, slug: s.slug, number: s.number, runId: ctx.runId, now: ctx.now, host: s.machine, machine: s.machineId });
  if (!claimed.ok) {
    if (await stopped(s.signal)) return interruptedEnd(s, false);
    if (claimed.reason === 'claimed') return refused(s, admitMod.refusedEvent(s, 'claimed'), claimed.detail);
    s.say(`the claim could not be written (${collapse(claimed.detail)}); nothing was changed`);
    return { end: 'faulted', reason: 'transport', text: collapse(claimed.detail), taken: false };
  }
  if (claimed.labelFailed) s.say(`the claim stands; ${collapse(claimed.labelFailed)}`);
  checkpoint.writeAdmit(s.itemDir, plan);
  checkpoint.writeMaterial(s.itemDir, { issue: plan.issue.body, ...orderMaterial(plan), convention: plan.conventions.map((c) => ({ read: c.read, text: c.text })) });
  const first = {
    v: 1, item: s.where, process: plan.process, route: plan.route, card: plan.card, branch, models: plan.models, commit: '', pushed: false,
    last: { ...CLAIM, try: 1 }, roundTrips: 0, restarts: {}, worker: null, pr: null, at: new Date(s.now()).toISOString(),
    starts: 0, ends: [], engine: null, asked, deputyAnswered: answeredBefore, deputyDrafted: draftedBefore,
  };
  checkpoint.move({ dir: s.dir, itemDir: s.itemDir, checkpoint: first, event: admitMod.plannedEvent({ plan, slug: s.slug, number: s.number }), now: ctx.now, account: s.account });
  if (s.deps.onTaken) s.deps.onTaken();
  s.say(`admitted · claimed · branch ${branch}`);
  return null;
}

async function workspacePhase(s, cp) {
  const began = s.now();
  const baseRef = s.github.defaultBranch(s.slug);
  const made = workspace.create({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run: workspace.runOf(cp.branch), baseRef });
  if (made.leftover) s.say(`${made.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  const tree = workspace.headTree({ exec: s.exec, github: s.github, workDir: made.workDir });
  mv(s, { base: made.base, commit: made.base, pushed: false, last: { ...WORKSPACE, try: 1 }, visit: 1, ends: [], restarts: {}, startTree: tree, startCard: null, tested: false, engine: null }, { kind: 'finished', ...WORKSPACE, try: 1, outcome: 'passed', ms: Math.max(0, s.now() - began) });
  return null;
}

// ---- the plan station ----

// The medium route's planner (#7021): one read-only worker handed the item, its done-when lines, its key files from the working
// copy and its conventions. `ends` are the visit's plan ends: none while `last` is the workspace's. A visit too large to send
// starts nothing: the checkpoint alone records it (planState too-large, with the input's hash and size), and the Plan check
// gives it back. A changed process version is left to Build, which takes it up as it starts.
// A plan visit during a Build-time split with tasks built (a change answer to a hold at the plan station, planAgain) would
// rewrite the plan the built tasks are numbered by: the item is given back as large at Build, naming them, with no planner
// started and no renumbering (#7023).
async function planPhase(s, cp) {
  if (cp.route === 'medium') {
    const split = atBuildSplit(s, cp);
    if (split.where === 'build') {
      return giveBack.giveBack(s, cp, { ...split, need: 'large', words: planCheck.largeWords('no-renumber', s.proc, 'build'), spent: giveBack.spentOf(s), route: cp.route });
    }
  }
  const step = planMod.planStep(s.proc);
  const atWrite = cp.last.station === PLAN_WRITE.station && cp.last.step === PLAN_WRITE.step;
  const ends = atWrite ? cp.ends : [];
  const verdict = tries.afterEnds({ ends, silences: cp.restarts.silences || 0, tries: step.tries });
  if (verdict.kind === 'fault') return silenceFault(s, cp, PLAN_WRITE);
  if (verdict.kind === 'hold') {
    return hold(s, {
      reason: 'no-valid-card', where: PLAN_WRITE, checked: 'both tries of plan · write ended',
      found: [`plan · write used its ${step.tries} tries, each ending with no valid plan or a dead process`],
    });
  }
  const admitted = admittedForPlan(s);
  ensureCopy(s, cp); // the key files are read from the working copy
  const conventions = (admitted.conventions || []).map((c) => ({ read: c.read, text: c.text }));
  // a change answer at a Plan hold left its note in material.json (planAgain); none before that
  // and a replan left what the last plan missed there (planCheckPhase), dropped once a plan passes (judgePlan)
  const material = checkpoint.readMaterial(s.itemDir);
  const note = material === null ? undefined : material.note;
  const missing = material === null ? undefined : material.missing;
  const lastRefused = material === null ? undefined : material.refused; // the last try's refused reasons, dropped once a plan passes (judgePlan)
  let visit;
  try {
    visit = planMod.planVisit({ proc: s.proc, issue: admitted.issue.body, workDir: s.workDir, keyFiles: admitted.keyFiles || [], conventions, note, missing, refused: lastRefused });
  } catch (err) {
    // a convention over its limit is a setup wait (unscrubbed, as waitFor scrubs); any other throw is a fault, never a wait
    if (err && err.code === planMod.PLAN_MATERIAL_OVER) return waitSetup(s, messageOf(err), PLAN_WRITE);
    throw err;
  }
  const { doneWhen, input, fits, size } = visit;
  if (!fits) {
    put(s, { last: { ...PLAN_WRITE, try: 0 }, planState: 'too-large', planInput: input.sha256, planSize: size });
    s.say(`${stepColumn(PLAN_WRITE)}too large to send · ${size.tokens} tokens, the visit may be ${size.may}`);
    return null;
  }
  const tryNo = ends.length + 1;
  const { gate, pick } = await pickGate(s, PLAN_WRITE, splitModel(cp.models[PLAN_WRITE.step]).model);
  if (gate) return gate;
  s.picked = pick ? pick.account : null;
  const held = await accountFor(s, cp, PLAN_WRITE);
  if (held) return held;
  if (await stopped(s.signal)) return interruptedEnd(s);

  // planInput and planSize ride on the started move, so they are on the checkpoint at every end of the visit
  const { name, startedAt, ctx } = startWorker(s, cp, PLAN_WRITE, { prefix: 'plan', tryNo, step, extra: { ends, planInput: input.sha256, planSize: size }, pick });
  let r;
  try {
    r = await planMod.runPlan({ ctx, try: tryNo, input: input.text, doneWhen, signal: s.signal });
  } catch (err) { r = { setupFault: true, detail: messageOf(err) }; }
  return afterWorker(s, { ...cp, ends }, r, { tryNo, startedAt, name, where: PLAN_WRITE, ends, account: pick && pick.account });
}

// The item's admit.json for the plan station: one that is not there is a damaged checkpoint, as a bad one is (readObject).
function admittedForPlan(s) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  if (admitted === null) throw checkpoint.named('CHECKPOINT_INVALID', 'admit.json is missing');
  return admitted;
}

// The plan a `written` checkpoint names, read before the step after it: one missing or not a valid plan is a damaged checkpoint.
function writtenPlan(s) {
  const admitted = admittedForPlan(s);
  const plan = planMod.readPlan(s.itemDir, { doneWhenCount: planMod.doneWhenLines(admitted.issue.body).length });
  if (plan === null) throw checkpoint.named('CHECKPOINT_INVALID', 'plan.json is missing');
  return plan;
}

// The plan check (#7022): one verdict on the written plan (plan-check.js checkPlan), or on a plan visit that ended at its
// ceiling or was too large to send, and its move. No worker and no question: the check passes the plan to the medium route's
// Build (plan · check), begins a split of the first task that does not fit a build visit, sends the planner back with what the
// plan missed (another try of plan · write, its ends counted on from before any split), or gives the item back at Plan
// through the give-back act. Each verdict writes one finished plan.check event, before the act's own move when it gives back.
function planCheckPhase(s, cp) {
  const began = s.now();
  const F = (outcome) => ({ kind: 'finished', ...PLAN_CHECK, try: 1, outcome, ms: Math.max(0, s.now() - began) });
  const admitted = admittedForPlan(s);
  const plan = cp.planState === 'written' ? writtenPlan(s) : null;
  ensureCopy(s, cp); // the task's files are read from the working copy
  const card = admitted.projectCard;
  const release = s.deps.release || loadRelease({ process: s.proc });
  const sizeOfTask = planCheck.sizeOfTaskFor({ proc: s.proc, issue: admitted.issue.body, card, workDir: s.workDir });
  const doneWhen = planMod.doneWhenLines(admitted.issue.body);
  // the review notes' tasks (#7024) are not the planner's: limits.medium.tasks counts the planner's alone
  const noteTasks = plan ? noteTaskNumbers(cp.reviewFix, checkpoint.tasksOf(cp).split, plan.tasks.length) : [];
  const verdict = planCheck.checkPlan({ proc: s.proc, plan, doneWhen, card, planState: cp.planState, pathReason, sizeOfTask, release, noteTasks });
  // A Build-time split (One task a visit's splitPath, #7023) waits on this check while `tasks.split` is set: its give-backs name
  // the tasks built. taskPhase renumbers the tasks by the split's count alone, which is right only for task `split.n` split in
  // place: a replan, or a split of a task that split did not make, while any task is built gives the item back as large at Build.
  const tasks = checkpoint.tasksOf(cp);
  const atBuild = tasks.split !== undefined && tasks.built.length > 0;
  const built = atBuild ? builtWords(tasks, plan || writtenPlan(s)) : null;
  // a give-back needs admit.json's wider: true (giveBack throws without it), which holds here: only a wider item takes the medium route
  const backTo = atBuild ? 'build' : 'plan';
  const givenBack = ({ need, words }, where = backTo) => {
    mv(s, {}, F('given-back'));
    return giveBack.giveBack(s, checkpoint.readCheckpoint(s.itemDir), { where, need, words, spent: giveBack.spentOf(s), built, route: cp.route });
  };
  const noRenumber = () => givenBack({ need: 'large', words: planCheck.largeWords('no-renumber', s.proc, 'build') }, 'build');
  // the tasks a split of task n in place made: n to n + (the plan's count - the count it was split from)
  const madeBySplit = (m) => m >= tasks.split.n && m <= tasks.split.n + plan.tasks.length - tasks.split.of;
  switch (verdict.kind) {
    case 'passed':
      // the task phase starts with no plan end (a split's failed try, the plan visit's) and no plan restart count to spend
      mv(s, { last: { ...PLAN_CHECK, try: 1 }, ends: [], restarts: without(cp.restarts, [keyOf(PLAN_WRITE), keyOf(PLAN_SPLIT), 'silences']), planEnds: undefined }, F('passed'));
      return null; // the next phase is `task` (One task a visit)
    case 'split':
      // no split left is decided here, not in checkPlan: checkPlan reads no splits count (the checkpoint's), only the plan.
      // The split was asked because a task does not fit a visit: the Plan sentence, given back at `backTo` all the same
      if (planCheck.noSplitLeft(cp.splits, s.proc)) return givenBack(planCheck.givingBack({ kind: 'give-back-large', cause: 'no-split-left' }, s.proc, 'plan'));
      if (atBuild && !madeBySplit(verdict.tasks[0])) return noRenumber();
      planCheck.startSplit(s, cp, verdict.tasks[0], { event: F('split') });
      return null;
    case 'give-back-large':
    case 'give-back-path':
    case 'give-back-need': return givenBack(planCheck.givingBack(verdict, s.proc, backTo));
    case 'replan': {
      if (atBuild) return noRenumber();
      const { text, end } = planCheck.replanOf(verdict.missing, s.proc);
      checkpoint.writeMaterial(s.itemDir, { ...checkpoint.readMaterial(s.itemDir), missing: text });
      const prior = keyOf(cp.last) === keyOf(PLAN_WRITE) ? cp.ends : (cp.planEnds || []);
      mv(s, {
        ends: [...prior, end], last: { ...PLAN_WRITE, try: prior.length + 1 },
        planState: undefined, planInput: undefined, planSize: undefined, planEnds: undefined,
      }, F('replan'));
      return null; // planPhase runs the next try, or the no-valid-card hold
    }
    default: throw new Error(`the plan check gave a verdict this engine does not know: ${verdict.kind}`);
  }
}

// The planner's split of one task (#7022): a read-only worker handed the plan brief, the done-when lines, the written plan and
// the task `cp.splitting` names, with that task's files. `ends` are the split's own ends (startSplit begins them empty). Its
// tries used hold the item no-valid-card at plan · split; a visit too large to start gives the item back as large at once,
// with no launch. A passed split writes the changed plan (judgeSplit), and the plan check reads it again.
async function splitPhase(s, cp) {
  const step = planMod.splitStep(s.proc);
  const ends = cp.ends;
  const verdict = tries.afterEnds({ ends, silences: cp.restarts.silences || 0, tries: step.tries });
  if (verdict.kind === 'fault') return silenceFault(s, cp, PLAN_SPLIT);
  if (verdict.kind === 'hold') {
    return hold(s, {
      reason: 'no-valid-card', where: PLAN_SPLIT, checked: 'both tries of plan · split ended',
      found: [`plan · split used its ${step.tries} tries, each ending with no valid split or a dead process`],
    });
  }
  const admitted = admittedForPlan(s);
  const plan = writtenPlan(s);
  ensureCopy(s, cp); // the task's files are read from the working copy
  const n = cp.splitting;
  const doneWhen = planMod.doneWhenLines(admitted.issue.body);
  const tooLarge = (line) => {
    s.say(`${stepColumn(PLAN_SPLIT)}too large to start · ${line}`);
    return giveBack.giveBack(s, cp, { ...atBuildSplit(s, cp), need: 'large', words: planCheck.largeWords('split-too-large', s.proc), spent: giveBack.spentOf(s), route: cp.route });
  };
  const material = checkpoint.readMaterial(s.itemDir);
  const lastRefused = material === null ? undefined : material.splitRefused; // the last split try's refused reasons, dropped once a split passes (judgeSplit)
  let visit;
  try {
    visit = planMod.splitVisit({ proc: s.proc, plan, n, doneWhen, workDir: s.workDir, refused: lastRefused, workLeft: material === null ? undefined : material['work-left'] });
  } catch (err) {
    // the plan over plan.split's material limit: the visit cannot start, and no later run makes it smaller (any other throw is a fault)
    if (err && err.code === planMod.PLAN_MATERIAL_OVER) return tooLarge(messageOf(err));
    throw err;
  }
  const { input, fits, size } = visit;
  if (!fits) return tooLarge(`${size.tokens} tokens, the visit may be ${size.may}`);
  const tryNo = ends.length + 1;
  const { gate, pick } = await pickGate(s, PLAN_SPLIT, splitModel(cp.models[PLAN_SPLIT.step]).model);
  if (gate) return gate;
  s.picked = pick ? pick.account : null;
  const held = await accountFor(s, cp, PLAN_SPLIT);
  if (held) return held;
  if (await stopped(s.signal)) return interruptedEnd(s);

  const { name, startedAt, ctx } = startWorker(s, cp, PLAN_SPLIT, { prefix: 'split', tryNo, step, extra: { ends }, pick });
  let r;
  try {
    r = await planMod.runSplit({ ctx, try: tryNo, input: input.text, plan, n, doneWhen, signal: s.signal });
  } catch (err) { r = { setupFault: true, detail: messageOf(err) }; }
  return afterWorker(s, { ...cp, ends }, r, { tryNo, startedAt, name, where: PLAN_SPLIT, ends, account: pick && pick.account });
}

// ---- Build ----

// A changed process version: the tiers are resolved again, with the policy on main now, and Build starts again (no trip
// counted). A policy that cannot be had leaves the item as it is. -> undefined when the version is the installed one.
async function processChanged(s, cp, where) {
  if (cp.process === s.installed) return undefined;
  let models;
  try {
    const got = s.ctx.policy === undefined ? admitMod.readPolicy(s.github, s.slug) : { policy: s.ctx.policy };
    if (got.bad) return waitSetup(s, got.bad, where);
    models = admitMod.modelsFor(s.proc, got.policy, cp.route || 'small');
  } catch (err) {
    if (err && err.name === 'NoCredentialError') throw err;
    return waitSetup(s, `the policy file could not be used to resolve the tiers again (${collapse(err.message, 200)})`, where);
  }
  buildAgain(s, { process: s.installed, models });
  s.say(`the process data changed (${cp.process} → ${s.installed}): build starts again, no trip counted`);
  return null;
}

// Before any launch, and before Test: no process an earlier one started may still write. The last worker's tally and every
// pid file are accounted for (a worker the launcher could not see exit leaves its record there); else the step is held.
// The Build visit's open package folders are kept: the next try uses them.
// -> null to go on, else a result
async function accountFor(s, cp, where, { all = false } = {}) {
  const keep = s.buildPackages ? [path.basename(s.buildPackages.dir)] : [];
  const swept = await sweepLeftovers({ itemDir: s.itemDir, settingsDir: s.settingsDir, cp, number: s.number, deps: { workerDeps: s.deps.workerDeps, pid: s.pid }, bootId: s.bootId, keep });
  (all ? swept.lines : swept.notable).forEach((l) => s.say(l));
  return swept.hold ? waitSetup(s, swept.text, where) : null;
}

// What a gap hold found: the worker's question, and its own suggested reading named as the worker's. Both are the worker's
// words, so they pass holds.modelWords: no reference in them links or backlinks on GitHub, and one with nothing left to read
// once its references are gone takes the fallback (no reading line).
function gapFound(end) {
  const question = end.question ? modelWords(end.question) : null;
  const reading = end.reading ? modelWords(end.reading) : null;
  return [
    collapse(`the worker met a gap it cannot settle: ${question === null ? 'see its card' : question}`, 400),
    ...(reading === null ? [] : [collapse(`the worker's own suggested reading: ${reading}`, 400)]),
  ];
}

// The start of a worker step, one path for Build and Review: its name, the started move (with `extra` in the same
// checkpoint write), its line, and the launch context both launchers share, so a launch field reaches both.
// The token is picked first (#6457): one that has run out, or none, throws NoCredentialError before anything starts, and
// `failure` makes it the credential wait; a worker needs no GitHub, so without this it would start on a dead token.
// `pick` (pickGate's, #6556): the worker runs on that account's CLAUDE_CONFIG_DIR, and its record, its started event and
// its tally name the account; the folder goes to the launch alone (a null `configDir`, the primary account, runs the
// worker with CLAUDE_CONFIG_DIR unset, even when the engine itself has it set). The launch env is built before the
// started move, so a launchEnvFor throw starts nothing. Without it the engine's own account, as before.
// `fields`: the visit's branch fields (#6957), carried by the started event.
// `task` (the medium route's task number, #7023): the name task.js's runTask gives the worker from the start it counts.
function startWorker(s, cp, where, { prefix, tryNo, step, extra = {}, pick = null, fields = {}, task }) {
  s.github.token();
  const admitted = checkpoint.readAdmit(s.itemDir); // read before the started move, as a failed read must start nothing
  const name = task === undefined ? `${prefix}-${s.number}-${(cp.starts || 0) + 1}` : `${prefix}-${s.number}-${task}-${(cp.starts || 0) + 1}`;
  const startedAt = s.now();
  const { model, effort } = splitModel(cp.models[where.step]);
  const due = startedAt + step.due * 1000;
  const picked = pick ? { account: pick.account } : {};
  const launchEnv = pick ? launchEnvFor(s.deps.env || process.env, pick) : s.deps.env; // before the started move: a throw here must start nothing
  mv(s, { worker: { name, step: keyOf(where), try: tryNo, tally: `workers/${name}.tally.jsonl`, ...picked }, ...running(s), ...extra }, { kind: 'started', ...where, try: tryNo, due: new Date(due).toISOString(), ...picked, ...fields });
  s.say(`${stepColumn(where)}worker started ${hhmm(startedAt)} (${model}${effort ? `, ${effort}` : ''}) · due by ${hhmm(due)}`);
  const ctx = {
    proc: s.proc, itemDir: s.itemDir, workDir: s.workDir, settingsDir: s.settingsDir, number: s.number, title: admitted.issue.title,
    account: pick ? pick.account : s.account, model, effort, exec: s.exec, github: s.github, outDir: s.outDir, readPaths: s.deps.readPaths || [], launchWorker: s.deps.launchWorker,
    deps: s.deps.workerDeps, now: s.ctx.now, ...(s.deps.platform ? { platform: s.deps.platform } : {}), ...(launchEnv ? { env: launchEnv } : {}), ...(s.deps.bin ? { bin: s.deps.bin } : {}),
  };
  return { name, startedAt, model, effort, ctx, admitted };
}


// The card's install for this Build visit (header, "The Build install"), on the working copy establish put at the try's start.
// -> undefined to go on to the launch (the folders on `s.buildPackages`, or none without `tests.install`), else what the phase
// returns (null: the next pass tries the step again). It runs after the pick, so a failure's wait names the picked account as
// the brief-limits wait does; its text goes unscrubbed to waitSetup, which scrubs the event and keeps the real path for the
// terminal line. Only a stop of the engine is the stop: an install the runner itself ended (a silence, counted as Test's is)
// is one `interrupted` event at build · implement with the runner's reason, as Test's command is (runnerInterrupted).
async function buildInstall(s, pick, tryNo, where = IMPLEMENT) {
  if (s.buildPackages) return undefined;
  const cp = checkpoint.readCheckpoint(s.itemDir);
  const { projectCard } = checkpoint.readAdmit(s.itemDir);
  const ctx = { ...at(s), dir: s.dir, itemDir: s.itemDir, outDir: s.outDir, proc: s.proc, projectCard };
  const r = await installStep({ ctx, tree: cp.startTree, signal: s.signal, runInstallCommand: s.deps.runInstallCommand, openPackages: s.deps.openPackages });
  if (!r.stopped) {
    s.buildPackages = r.packages;
    // installStep returns early only on a signal already aborted; a stop during or after the install is seen here, before anything starts
    return r.packages && await stopped(s.signal) ? interruptedEnd(s) : undefined;
  }
  const st = r.stopped;
  if (await stopped(s.signal)) return interruptedEnd(s);
  if (st.outcome === 'interrupted') return runnerInterrupted(s, cp, where, tryNo, st.reason, { saySilence: 'the install was silent; the next pass installs again' });
  if (st.treeMoved) return faulted(s, 'tree-moved', `${s.where}: ${st.detail || 'HEAD or the index moved while the install command ran'}, and the item stays at its checkpoint`);
  return waitSetup(s, st.detail || 'the install command could not be run', where, pick ? { account: pick.account } : {});
}

// The checkpoint keys a visit event's move writes (#6957): the visit folded into the count, and the remembered update, which
// this event now carries, forgotten.
const visitCount = (cp, fields) => ({
  branchVisits: checkpoint.foldBranchVisit(checkpoint.branchVisitsOf(cp), fields, { remembered: Boolean(cp.branchUpdate) }),
  branchUpdate: null,
});

async function implementPhase(s, cp) {
  const { step } = s;
  const again = await processChanged(s, cp, IMPLEMENT);
  if (again !== undefined) return again;
  const verdict = tries.afterEnds({ ends: cp.ends, silences: cp.restarts.silences || 0, tries: step.tries });
  if (verdict.kind === 'fault') return silenceFault(s, cp, IMPLEMENT);
  if (verdict.kind === 'gap') {
    return hold(s, { reason: 'gap', found: gapFound(verdict.end), checked: "the worker's card says STATUS: gap", extra: { question: s.scrub(verdict.end.question || '') } });
  }
  if (verdict.kind === 'hold') {
    return hold(s, {
      reason: verdict.reason, checked: 'both tries of build · implement ended',
      found: [`build · implement used both tries, each ending ${verdict.reason === 'ceiling' ? 'at a ceiling or with a partial card' : 'with no valid card or a dead process'}`],
    });
  }
  const tryNo = cp.ends.length + 1;
  const { gate, pick } = await pickGate(s, IMPLEMENT, splitModel(cp.models[IMPLEMENT.step]).model);
  if (gate) return gate;
  s.picked = pick ? pick.account : null;
  const material = { ...materialOf(s, cp, { forWorker: true }) };
  const earlier = cp.ends[cp.ends.length - 1];
  if (verdict.continued && earlier && earlier.account) material['earlier-try'] = earlier.account;
  const limits = build.checkLimits(material, step.material);
  if (!limits.ok) return waitSetup(s, `${limits.over.map((o) => `${o.kind} is ${o.size} characters; the limit is ${o.limit}`).join('; ')}`, IMPLEMENT, pick ? { account: pick.account } : {});
  const held = await accountFor(s, cp, IMPLEMENT);
  if (held) return held;
  // an item that has a branch (#6957): every started event of a visit carries branchState. The visit's first reads it against
  // main, and the later ones of the visit (a second try, a launch repeated after a restart) repeat what that read found, with no
  // read and no count
  // a stop asked at the visit's start: no fetch, merge or push
  if (await stopped(s.signal)) return interruptedEnd(s);
  let fields = {};
  let visitPatch = {};
  if (cp.pushed === true) {
    const visit = cp.visit || 1;
    if (cp.branchVisit && cp.branchVisit.visit === visit) fields = cp.branchVisit.fields;
    else {
      fields = branchBeforeVisit(s, cp, { on: () => settings.branchesSetting(s).on, where: IMPLEMENT });
      cp = checkpoint.readCheckpoint(s.itemDir);
      visitPatch = { ...visitCount(cp, fields), branchVisit: { visit, fields } };
    }
  }
  if (!establish(s, cp)) return null;
  if (await stopped(s.signal)) return interruptedEnd(s);
  const installed = await buildInstall(s, pick, tryNo);
  if (installed !== undefined) return installed;

  const { name, startedAt, ctx, admitted } = startWorker(s, cp, IMPLEMENT, { prefix: 'build', tryNo, step, pick, extra: visitPatch, fields });
  let r;
  try {
    r = await build.runBuild({ ctx: { ...ctx, projectCard: admitted.projectCard, packages: s.buildPackages, wider: admitted.wider === true }, try: tryNo, material, signal: s.signal });
  } catch (err) { r = { setupFault: true, detail: messageOf(err) }; }
  return afterWorker(s, cp, r, { tryNo, startedAt, name, account: pick && pick.account });
}

// The worker block from a tally on disk, closed when it is not: the tokens of a worker whose launcher gave none.
function tallyBlock(s, tally, end) {
  const file = path.join(s.itemDir, tally);
  return lstatType(file).type === 'file' ? workerBlock(closeTally(file, end)) : null;
}

// The worker block of a tally its worker's end already closed, read and never closed again (deputy.eventFor, through s.trips).
function closedTallyBlock(s, tally) {
  const file = path.join(s.itemDir, tally);
  return lstatType(file).type === 'file' ? workerBlock(readTally(file).block) : null;
}

// The readings as the `finished` event carries them: the reviewer's text is a model's and leaves this machine with the
// event, so each line has this machine's paths named and a secret-shaped value redacted, and is cut as a waiting event's text is.
function eventReadings(s, readings) {
  const line = (t) => collapse(redactOrWithhold(s.scrub(t)).text, 300);
  const reading = (r) => ({ yes: r.yes, why: line(r.why) });
  return { instruction: reading(readings.instruction), sensitive: reading(readings.sensitive), asked: line(readings.asked) };
}

// The reviewer's end (judge-try.js reviewEnd): `ends` are the visit's review ends.
function judgeReview(s, cp, r, ends) {
  const early = judgeTry.launchEnd(r);
  if (early) return early;
  const end = judgeTry.reviewEnd(r);
  if (end.passed) return { passed: true, patch: {}, readings: eventReadings(s, r.reply.reply.readings) };
  const { entry } = end;
  const keep = without(cp.restarts, [keyOf(READ), 'silences']);
  const next = [...ends, entry];
  const patch = { ends: next, last: { ...READ, try: next.length }, restarts: entry.reason === 'silence' ? { ...keep, silences: (cp.restarts.silences || 0) + 1 } : keep };
  judgeTry.continueEnd(entry, r, { workDir: s.workDir, ends: next.length, tries: readStep(s.proc).tries });
  return { entry, patch };
}

// Removes `keys` from material.json, writing only when one is there: material a passed plan or split no longer needs.
function dropMaterial(s, keys) {
  const material = checkpoint.readMaterial(s.itemDir);
  if (material !== null && keys.some((k) => k in material)) checkpoint.writeMaterial(s.itemDir, without(material, keys));
}

// A refused try's reasons go in material.json under `key`, before the closing move, for the next try's visit (planPhase, splitPhase).
// A reply that was not refused (a dead process, no reply) leaves the key as it was.
function keepRefusal(s, key, refused) {
  if (refused === null) return;
  checkpoint.writeMaterial(s.itemDir, { ...(checkpoint.readMaterial(s.itemDir) || baseMaterial(s)), [key]: refused });
}

// The planner's end (plan.js planEnd): `ends` are the visit's plan ends. A passed plan is written to plan.json, scrubbed,
// here, before the closing move: a stop between the two leaves planState unset, and the visit is repeated and overwrites it.
// A ceiling is final (no other try); its finished event keeps the launcher's outcome.
function judgePlan(s, cp, r, ends) {
  const end = planMod.planEnd(r);
  if (end.early) return end.early;
  if (end.ceiling) return { final: true, patch: { planState: 'ceiling' } };
  if (end.passed) {
    planMod.writePlan(s.itemDir, planMod.scrubPlan(end.plan, s.scrub));
    // what the last plan missed and what the last tries were refused for were those visits' material, not the next one's
    dropMaterial(s, ['missing', 'refused', 'splitRefused', 'work-left']);
    return { passed: true, patch: { planState: 'written' }, closing: { outcome: 'passed', tasks: end.plan.tasks.length } };
  }
  const { entry } = end;
  keepRefusal(s, 'refused', planMod.refusalOf(r));
  const keep = without(cp.restarts, [keyOf(PLAN_WRITE), 'silences']);
  const next = [...ends, entry];
  return { entry, patch: { ends: next, last: { ...PLAN_WRITE, try: next.length }, restarts: entry.reason === 'silence' ? { ...keep, silences: (cp.restarts.silences || 0) + 1 } : keep } };
}

// The split's end (plan.js splitEnd): `ends` are the split's own ends. A passed split writes the changed plan to plan.json,
// scrubbed, before the closing move (a kill between the two is finished by recoverRestart, which reads the changed plan by splitFrom), and uses one of the item's splits, even when the reply left the task as it was; the plan
// check reads the plan again next. A ceiling gives the item back as large at once: at Plan, or at Build during a Build-time split with tasks built (atBuildSplit),
// with the words largeWords('split-ceiling').
function judgeSplit(s, cp, r, ends) {
  const end = planMod.splitEnd(r);
  if (end.early) return end.early;
  if (end.ceiling) return { givesBack: { ...atBuildSplit(s, cp), need: 'large', words: planCheck.largeWords('split-ceiling', s.proc), route: cp.route } };
  if (end.passed) {
    const changed = end.plan;
    planMod.writePlan(s.itemDir, planMod.scrubPlan(changed, s.scrub));
    dropMaterial(s, ['splitRefused', 'work-left']);
    return { passed: true, patch: { splits: (cp.splits || 0) + 1, splitting: undefined, splitFrom: undefined }, closing: { outcome: 'passed', tasks: changed.tasks.length } };
  }
  const { entry } = end;
  keepRefusal(s, 'splitRefused', planMod.refusalOf(r));
  const keep = without(cp.restarts, [keyOf(PLAN_SPLIT), 'silences']);
  const next = [...ends, entry];
  return { entry, patch: { ends: next, last: { ...PLAN_SPLIT, try: next.length }, restarts: entry.reason === 'silence' ? { ...keep, silences: (cp.restarts.silences || 0) + 1 } : keep } };
}

// What a worker's end was (judge-try.js buildEnd) -> { fault } | { interrupted: reason } | { passed: true, patch } | { entry, patch }.
// It may throw: whatever fails between a worker's end and its closing move fails here, under afterWorker's one guard. It
// reads nothing from GitHub: a failed read must not cost a worker that finished.
// `where` is Build's implement or the medium route's task (#7023), whose change is read from the task's start, in its own streams.
function judge(s, cp, r, where = IMPLEMENT) {
  const early = judgeTry.launchEnd(r);
  if (early) return early;
  const isTask = where === TASK;
  const stage = () => {
    const built = build.builtTree({ ctx: { ...at(s), base: isTask ? taskBase(cp) : cp.base }, workerStreams: isTask ? taskStreamsOf(s, checkpoint.tasksOf(cp).current) : streamsOf(s) });
    if (!isTask || built.incompleteStream) return built;
    const changed = withKept(cp, built.changed); // the task's work from before a merge from main is its change too
    return { ...built, changed, noChange: changed.length === 0 };
  };
  const end = judgeTry.buildEnd(r, stage, { emptyDone: isTask });
  if (end.passed) return { passed: true, patch: { startTree: end.built.tree, startCard: checkpoint.readCard(s.itemDir) } };
  const { entry } = end;
  const keep = without(cp.restarts, [keyOf(where), 'silences']);
  const ends = [...cp.ends, entry];
  const patch = { ends, last: { ...where, try: ends.length }, restarts: entry.reason === 'silence' ? { ...keep, silences: (cp.restarts.silences || 0) + 1 } : keep };
  if (judgeTry.continueEnd(entry, r, { workDir: s.workDir, ends: ends.length, tries: isTask ? taskMod.taskStep(s.proc).tries : s.step.tries })) Object.assign(patch, takeStart(s, where));
  return { entry, patch };
}

// The closing move of a worker step: one event with the worker block (every started worker ends in exactly one event with
// its tokens), and the checkpoint's `ends`, `last`, counts and start. The event is the one the launcher's own outcome names,
// whatever the judging of it came to: `finished` for ended and ceiling, else `interrupted` with the launcher's reason. A
// launcher that gave no outcome, or an end whose tokens cannot be read (a `finished` event needs them), is `interrupted`
// `launch-error`, or the stop's word when the engine was stopped.
// `where` is Build's implement, Review's read or the plan station's write or split (`ends` then the visit's review, plan or split ends); a
// valid reply's readings ride on its finished event, a written plan's `passed` and task count on its. `account`, the picked
// one (#6556), rides on the closing event.
// A task visit's (`where` the medium route's build · task, #7023) `task` ({ n, of }) rides on its finished event; a medium review
// read's `left` (the files a cut read did not read, #7024) rides on its finished event when there is one.
async function afterWorker(s, cp, r, { tryNo, startedAt, name, where = IMPLEMENT, ends = cp.ends, account = null, task = null, left = [] }) {
  const review = where === READ;
  const split = where === PLAN_SPLIT;
  const plan = where === PLAN_WRITE || split;
  const word = stepColumn(where);
  let allTries = s.step.tries;
  if (review) allTries = readStep(s.proc).tries;
  else if (split) allTries = planMod.splitStep(s.proc).tries;
  else if (plan) allTries = planMod.planStep(s.proc).tries;
  else if (where === TASK) allTries = taskMod.taskStep(s.proc).tries;
  const base = { ...where, try: tryNo };
  const ms = Math.max(0, s.now() - startedAt);
  const ended = r.outcome === 'ended' || r.outcome === 'ceiling';
  let block = null;
  let end;
  try {
    block = r.block ? workerBlock(r.block) : tallyBlock(s, `workers/${name}.tally.jsonl`, { outcome: 'died', reason: 'launch-error' });
    if (!block && ended) throw new Error('its tokens could not be read');
    // a Build card's Needs line (#7018), asked on every Build try that ended with a block, before the try is judged (never a
    // planner's try: its reply is a plan, not a card)
    const admitted = !review && !plan && ended && block ? checkpoint.readAdmit(s.itemDir) || {} : null;
    const gives = admitted ? judgeTry.givesBackAtBuild(r, { wider: admitted.wider === true }) : null;
    // the item's route rides on the ending: a small item's comment closes on the price of another build, not of a plan too
    if (gives) end = { givesBack: { ...gives, route: typeof admitted.route === 'string' ? admitted.route : null } };
    else end = review ? judgeReview(s, cp, r, ends) : split ? judgeSplit(s, cp, r, ends) : plan ? judgePlan(s, cp, r, ends) : judge(s, cp, r, where);
  } catch (err) { end = { fault: `the checks after ${review ? 'review' : plan ? 'plan' : 'build'} could not be made: ${messageOf(err)}` }; }
  const closing = (kind, extra) => ({ kind, ...base, ...(block ? { worker: block } : {}), ...(account ? { account } : {}), ...extra });
  const over = { worker: null, engine: null };
  let closer;
  if (ended && block) closer = closing('finished', { outcome: r.outcome, ms, ...(r.reason ? { reason: r.reason } : {}), ...(end.readings ? { readings: end.readings } : {}), ...(end.closing || {}), ...(task ? { task } : {}), ...(left.length > 0 ? { left } : {}) });
  else if (r.outcome && !ended) closer = closing('interrupted', { reason: r.reason });
  else closer = closing('interrupted', { reason: await stopped(s.signal) ? stopReason(s.signal) : 'launch-error' });
  if (end.givesBack) {
    // the worker is over and its tokens are counted by its finished event; `last`, `ends` and `restarts` stay, so a stop before the act repeats the try
    const { where: at = 'build', need, words, built, route } = end.givesBack;
    mv(s, over, closer);
    // a split's end carries no card: its line names the need alone
    s.say(`${word}${r.outcome}${r.card ? ` · card ${r.card.status}` : ''} · Needs: ${need} · try ${tryNo} of ${allTries}`);
    return giveBack.giveBack(s, checkpoint.readCheckpoint(s.itemDir), { where: at, need, words, built, route, spent: giveBack.spentOf(s) });
  }
  if (end.fault !== undefined) {
    // the worker is over and its tokens are counted by this event; the step is repeated by the next run, no try used
    mv(s, over, closer);
    if (end.authError !== undefined) {
      // the account cannot log in (#6668): a wait on the account, the record keeping which one so the loop can try it again
      const acct = account || s.account;
      const waited = await waitSetup(s, `the worker could not log in on account ${acct}: ${end.authError}`, where, { ...(account ? { account } : {}), record: { login: acct }, replace: true });
      return waited.end === 'waiting' ? { ...waited, login: acct } : waited;
    }
    return waitSetup(s, end.fault, where, account ? { account } : {});
  }
  if (end.interrupted) {
    mv(s, over, closer);
    s.say(`${word}stopped (${end.interrupted}); the tokens so far are counted`);
    return { end: 'interrupted', reason: end.interrupted };
  }
  if (end.passed || end.final) {
    mv(s, { ...over, ...end.patch, last: { ...where, try: tryNo }, restarts: without(cp.restarts, [keyOf(where), 'silences']) }, closer);
    s.say(`${word}${end.final ? r.outcome : review ? 'replied' : 'passed'} · ${block ? block.turns : 0} turns · ${minutes(ms)}`);
    return null;
  }
  const { entry } = end;
  mv(s, { ...over, ...end.patch }, closer);
  s.say(`${word}${entry.outcome}${entry.reason ? ` (${entry.reason})` : ''}${entry.card ? ` · card ${entry.card}` : ''} · try ${tryNo} of ${allTries}`);
  return null;
}

// A step with no worker stopped by its own runner (Test's command, Build's install), the engine not stopped: one `interrupted`
// event at `where` with the runner's reason. A silence is counted on `restarts.silences` and the step is tried again by the next
// pass (`saySilence` says so in one line); the second in a row is the silence fault. Any other reason ends the run with that word.
function runnerInterrupted(s, cp, where, tryNo, reason, { saySilence = null } = {}) {
  const silent = reason === 'silence';
  const silences = (cp.restarts.silences || 0) + (silent ? 1 : 0);
  mv(s, { engine: null, restarts: silent ? { ...cp.restarts, silences } : cp.restarts }, { kind: 'interrupted', ...where, try: tryNo, reason });
  if (!silent) { s.say(`${stepColumn(where)}stopped (${reason})`); return { end: 'interrupted', reason }; }
  if (silences >= 2) return silenceFault(s, checkpoint.readCheckpoint(s.itemDir), where);
  if (saySilence) s.say(`${stepColumn(where)}${saySilence}`);
  return null;
}

// Two silences in a row: a fault of the setup, which stops the engine. One line, the count reset so the next run tries the
// step again. Build rewinds only its silence ends: a worker's silence is an end, but a silent install (#6705) is not, so a
// partial or ceiling try that came before two silent installs stays used.
function silenceFault(s, cp, where) {
  let reset = {};
  if (where === IMPLEMENT || where === TASK) {
    const ends = cp.ends.filter((e) => e.reason !== 'silence');
    reset = { ends, last: { ...where, try: ends.length } };
  }
  // Review has no try 0 of its own: its visit starts where Test's pass leaves `last` (test·affected, no ends), so the
  // rewind is to that state, and the next run starts Review at try 1 on the commit Test passed, running neither again.
  else if (where === READ) reset = { ends: [], last: { ...AFFECTED, try: 1 } };
  // The plan station rewinds only its silence ends, as Build does: plan · write at the count of the ends left, with no
  // planState, leads to the visit again (checkpoint.phaseOf).
  else if (where === PLAN_WRITE) {
    const ends = (cp.ends || []).filter((e) => e.reason !== 'silence');
    reset = { ends, last: { ...PLAN_WRITE, try: ends.length } };
  } else if (where === PLAN_SPLIT) {
    // plan · split as plan · write: its silence ends rewound, the split's other ends kept (checkpoint.phaseOf: split)
    const ends = (cp.ends || []).filter((e) => e.reason !== 'silence');
    reset = { ends, last: { ...PLAN_SPLIT, try: ends.length } };
  }
  put(s, { restarts: without(cp.restarts, ['silences']), ...reset });
  return { ...faulted(s, 'silences', `${s.where}: two silences in a row in ${stepWord(where)}; the engine pauses itself, the item stays at its checkpoint, and the first run after \`engine resume\` tries the step again`, { stop: true }), item: s.where, step: stepWord(where), outputs: s.outDir };
}

// ---- Build, one task a visit (the medium route, #7023) ----
//
// A checked plan is built one task a visit: `tasks` on the checkpoint (checkpoint.tasksOf) holds the task being built
// (`current`), the tasks built, each task's trips back and the item's, and `from`, the commit the current task began at. A
// task first becomes current in plan order once the tasks it comes after are built: its `from` is written then (a try, a trip
// back, a change or a run-again keep it), its card is none and its material the item's own. A visit is a fresh build.task
// worker (task.js), then the checks and the commit Build has, then the task's Test.
// A task's change is what it changed itself, never what main brought in: every merge from main into the branch (a visit's
// update, a red base's, a run-again's, a merge answer's), with a task current or after every task is built (when `from` and
// `kept` are still the last task's, built tasks keeping them), moves `from` to the merge and keeps the files the task had
// changed before it in `kept` (step-start.js reanchorPatch), so the task's files are `kept` and those from `from` to its tree (taskChanged). The checks
// after a visit read its screens and conventions from `from` only: the files in `kept` were checked by the visit that changed
// them. A trip to a fresh branch cut from main (a change after the merge) starts the task again at that branch's commit.

// The trip reasons that send a medium item back to a task (taskTrip); any other is left to tripBack's own path. A red CI run
// (Merge) goes to the current task, else the last, as a change does; a conflict builds the plan again from its first task on the
// fresh branch. A medium item's finding never reaches tripBack: Review makes each note a task of its own (noteTrips, #7024), and
// a fix read's notes are left as is (fixRouted).
const TASK_TRIP_REASONS = Object.freeze(['tests-failed', 'convention-not-read', 'change', 'ci-red', 'conflict']);
// The medium route's Review read records (#7024) removed from the checkpoint, so the changed change is read and sized again:
// by tripBack's small path, and by taskTrip on a trip from Merge (ci-red, conflict), with resetTrips or to a fresh branch
// (checkpoint.js names every move's effect).
const READ_RECORDS_CLEARED = Object.freeze({ reviewLeft: undefined, reviewFiles: undefined, reviewReads: undefined, reviewFix: undefined });

// The commit a task's change is read from: the one it began at, or the last merge from main since (an item with no `from`, its base).
const taskBase = (cp) => checkpoint.tasksOf(cp).from || cp.base;
const keptOf = (cp) => checkpoint.tasksOf(cp).kept || [];
const withKept = (cp, changed) => [...new Set([...keptOf(cp), ...changed])].sort();
// The task's files at `tree`: those it changed before a merge from main, and those from `from` to the tree.
const taskChanged = (s, cp, tree) => withKept(cp, workspace.changedFiles({ ...at(s), base: taskBase(cp), tree }));
// A tasks entry without the files of the task before: what a task that becomes current starts from. A built task keeps its
// `from` and `kept`: the last task's are what a trip after every task is built sends back.
const ownTasks = (t) => { const { kept: _kept, ...rest } = t; return rest; };
// The review note (#7024) whose task task n is, or one a split made of it (n to last); undefined when n is no note's.
const noteOfTask = (cp, n) => noteOf(cp.reviewFix, n);

// The output streams of task n's workers, oldest first (task-{item}-{n}-{starts}).
function taskStreamsOf(s, n) {
  let names = [];
  try { names = fs.readdirSync(s.outDir); } catch { return []; }
  const re = new RegExp(`^task-${s.number}-${n}-(\\d+)\\.out\\.jsonl$`);
  return names.map((x) => re.exec(x)).filter(Boolean).sort((a, b) => Number(a[1]) - Number(b[1])).map((m) => path.join(s.outDir, m[0]));
}

// The shared part of every task visit of the item (task.js sharedPart): the brief, admit's conventions, the item, and the
// bytes of plan.json as they are on disk.
// `s.ctx.brief` and `s.ctx.needsBrief` replace the shipped briefs, as they do for an implement visit (build.js runBuild).
function sharedOf(s, admitted, step) {
  const brief = s.ctx.brief !== undefined ? s.ctx.brief : fs.readFileSync(path.join(shapes.BRIEFS_DIR, `${step.brief}.md`), 'utf8');
  let needs;
  if (admitted.wider === true) needs = s.ctx.needsBrief !== undefined ? s.ctx.needsBrief : fs.readFileSync(path.join(shapes.BRIEFS_DIR, 'needs.md'), 'utf8');
  const planText = readText(path.join(s.itemDir, 'plan.json'));
  if (planText === null) throw checkpoint.named('CHECKPOINT_INVALID', 'plan.json is missing');
  const conventions = (admitted.conventions || []).map((c) => ({ read: c.read, text: c.text }));
  return taskMod.sharedPart({ proc: s.proc, brief, projectCard: admitted.projectCard, needs, conventions, issue: admitted.issue.body, planText });
}

async function taskPhase(s, cp) {
  // a split's plan check has passed: the tasks after the split task, and the review notes' task numbers, are renumbered to the
  // plan it wrote, in one write that clears `split`. This relies on the passed plan check leaving `last` at plan · check (planCheckPhase's move); before
  // the split has begun (a kill after splitPath's split write), `last` is still build · task and the split is asked again.
  // A waiting split anywhere else is a state no move writes: it fails loudly rather than never renumbering.
  const pending = checkpoint.tasksOf(cp).split;
  const atLast = (where) => cp.last.station === where.station && cp.last.step === where.step;
  if (pending && !atLast(PLAN_CHECK) && !atLast(TASK)) {
    throw checkpoint.named('CHECKPOINT_INVALID', `tasks.split (task ${pending.n} of ${pending.of}) waits with last at ${cp.last.station} · ${cp.last.step}, neither plan · check nor build · task`);
  }
  if (pending && atLast(PLAN_CHECK)) {
    const newOf = writtenPlan(s).tasks.length;
    // the next task starts from the last committed tree: a split task's try that ended at the ceiling left edits no card
    // describes, recorded as its start, and they are no task's
    ensureCopy(s, cp);
    // the review notes (#7024) follow the tasks' numbers in the same write, so a note split into k tasks covers n..n+k-1
    const split = { n: pending.n, of: pending.of, newOf };
    const notes = cp.reviewFix ? { reviewFix: checkpoint.renumberNotesAfterSplit(cp.reviewFix, split) } : {};
    put(s, { tasks: checkpoint.renumberAfterSplit(checkpoint.tasksOf(cp), split), startTree: workspace.headTree(at(s)), startCard: null, ...notes });
    cp = checkpoint.readCheckpoint(s.itemDir);
  }
  const again = await processChanged(s, cp, TASK);
  if (again !== undefined) return again;
  const step = taskMod.taskStep(s.proc);
  const plan = writtenPlan(s);
  const of = plan.tasks.length;
  if (checkpoint.tasksOf(cp).current === null) {
    const tasks = checkpoint.tasksOf(cp);
    const next = plan.tasks.find((t) => !tasks.built.includes(t.n) && t.after.every((a) => tasks.built.includes(a)));
    if (!next) throw checkpoint.named('CHECKPOINT_INVALID', 'no task of plan.json is left to build');
    // the task's first visit: an earlier task's failing output, note and card are not its own. A review note's task (#7024) is
    // handed its note as `finding`, and the note records the commit its task begins at (`start`, the first split task's)
    const note = noteOfTask(cp, next.n);
    const from = cp.commit || cp.base;
    checkpoint.writeMaterial(s.itemDir, note ? { ...baseMaterial(s), finding: noteFinding(findings.readFindings(s.itemDir), note.id) } : baseMaterial(s));
    const started = note && note.start === undefined ? { reviewFix: withNote(cp.reviewFix, note.id, { start: from }) } : {};
    // a new visit: its first started event reads the branch again (branchBeforeVisit)
    put(s, { tasks: { ...ownTasks(tasks), current: next.n, from }, visit: (cp.visit || 1) + 1, last: { ...TASK, try: 0 }, ends: [], startTree: cp.startTree, startCard: null, ...started });
    cp = checkpoint.readCheckpoint(s.itemDir);
  }
  const n = checkpoint.tasksOf(cp).current;
  const task = plan.tasks[n - 1];
  if (!task) throw checkpoint.named('CHECKPOINT_INVALID', `task ${n} is not in plan.json`);
  const named = taskLine({ n, of, title: task.title });
  const last = cp.ends[cp.ends.length - 1];
  if (last && last.outcome === 'ceiling' && last.reason === 'context') return splitPath(s, cp, n, { trigger: 'ceiling' });
  const verdict = tries.afterEnds({ ends: cp.ends, silences: cp.restarts.silences || 0, tries: step.tries });
  if (verdict.kind === 'fault') return silenceFault(s, cp, TASK);
  if (verdict.kind === 'gap') {
    return hold(s, { reason: 'gap', where: TASK, found: [...gapFound(verdict.end), named], checked: "the worker's card says STATUS: gap", extra: { question: s.scrub(verdict.end.question || '') } });
  }
  if (verdict.kind === 'hold') {
    // the deciding end (tries.decidingEnd) is a partial card, which afterEnds counts in the ceiling family: two partial ends, or a
    // turns ceiling then a partial one. With a split left, the card's Open text is the split's work-left, and the planner splits
    // the task as it does one that does not fit. Otherwise the hold is as it always was.
    if (verdict.reason === 'ceiling' && !planCheck.noSplitLeft(cp.splits, s.proc)) {
      const p = judgeTry.partialSplitEnd(cp.ends);
      if (p) {
        s.say(`${stepColumn(TASK)}partial card twice → task ${n} goes to the planner's split`);
        return splitPath(s, cp, n, { workLeft: p.open, trigger: 'partial' });
      }
    }
    return hold(s, {
      reason: verdict.reason, where: TASK, checked: 'both tries of build · task ended',
      found: [`build · task used both tries, each ending ${verdict.reason === 'ceiling' ? 'at a ceiling or with a partial card' : 'with no valid card or a dead process'}`, named],
    });
  }
  const tryNo = cp.ends.length + 1;
  const { gate, pick } = await pickGate(s, TASK, splitModel(cp.models[TASK.step]).model);
  if (gate) return gate;
  s.picked = pick ? pick.account : null;
  const held = await accountFor(s, cp, TASK);
  if (held) return held;
  if (await stopped(s.signal)) return interruptedEnd(s);
  // the visit's branch fields, as implementPhase reads and repeats them (#6957)
  let fields = {};
  let visitPatch = {};
  if (cp.pushed === true) {
    const visit = cp.visit || 1;
    if (cp.branchVisit && cp.branchVisit.visit === visit) fields = cp.branchVisit.fields;
    else {
      fields = branchBeforeVisit(s, cp, { on: () => settings.branchesSetting(s).on, where: TASK });
      cp = checkpoint.readCheckpoint(s.itemDir);
      visitPatch = { ...visitCount(cp, fields), branchVisit: { visit, fields } };
    }
  }
  // the task's files are read from the working copy at the try's start
  if (!establish(s, cp, TASK)) return null;
  const admitted = admittedForPlan(s);
  const shared = sharedOf(s, admitted, step);
  const kept = materialOf(s, cp, { forWorker: true });
  const admitReads = new Set((admitted.conventions || []).map((c) => c.read));
  const material = { card: cp.startCard === null || cp.startCard === undefined ? '' : cp.startCard };
  for (const kind of ['failing-output', 'note', 'limit-note', 'finding']) if (kept[kind] !== undefined) material[kind] = kept[kind];
  const earlier = cp.ends[cp.ends.length - 1];
  if (verdict.continued && earlier && earlier.account) material['earlier-try'] = earlier.account;
  // a document a trip added beyond admit's conventions is the task's own
  material.convention = (kept.convention || []).filter((d) => !admitReads.has(d.read));
  material['key-file'] = planMod.keyFileTexts(s.workDir, task.files);
  let input;
  try { input = taskMod.taskInput({ proc: s.proc, shared, task, material }); } catch (err) {
    // the task's own plan entry over its limit is a visit that cannot be sent, never smaller on a later pass: split as one that does not fit
    if (err && err.code === taskMod.TASK_OVER) return splitPath(s, cp, n, { trigger: 'fit' });
    return waitSetup(s, messageOf(err), TASK, pick ? { account: pick.account } : {});
  }
  if (!taskMod.sizeTaskVisit({ proc: s.proc, input }).fits) return splitPath(s, cp, n, { trigger: 'fit' });
  if (await stopped(s.signal)) return interruptedEnd(s);
  const installed = await buildInstall(s, pick, tryNo, TASK);
  if (installed !== undefined) return installed;

  const { name, startedAt, ctx } = startWorker(s, cp, TASK, { prefix: 'task', task: n, tryNo, step, pick, extra: visitPatch, fields: { ...fields, task: { n, of } } });
  let r;
  try {
    r = await taskMod.runTask({ ctx: { ...ctx, projectCard: admitted.projectCard, packages: s.buildPackages }, input, task: n, signal: s.signal });
  } catch (err) { r = { setupFault: true, detail: messageOf(err) }; }
  return afterWorker(s, cp, r, { tryNo, startedAt, name, where: TASK, account: pick && pick.account, task: { n, of } });
}

// A task visit that does not fit, whose worker ended at the context ceiling, or whose tries ended twice on a partial card, is never sent again on the same input: the
// planner splits the task (plan-check.js splitTask), `tasks.split` kept so the next task visit renumbers to the split plan. With
// no split left, the item is given back as large at Build, naming the tasks built; no hold. A split is not a trip.
// A partial card's Open text (`workLeft`) is written to material.json first, cut to WORK_LEFT_MAX: a kill before splitTask's move
// reruns into this same split with the same text, and splitPhase hands it to the planner. Without `workLeft` any left in material.json is dropped.
// `trigger` is what asked the split: 'ceiling' (the visit ended at the context ceiling), 'fit' (a visit that does not fit) or
// 'partial' (two partial ends, which reach here only with a split left); a give-back words no split left by it.
async function splitPath(s, cp, n, { workLeft, trigger } = {}) {
  const plan = writtenPlan(s);
  const tasks = checkpoint.tasksOf(cp);
  if (typeof workLeft === 'string' && workLeft !== '') {
    checkpoint.writeMaterial(s.itemDir, { ...(checkpoint.readMaterial(s.itemDir) || baseMaterial(s)), 'work-left': workLeft.slice(0, judgeTry.WORK_LEFT_MAX) });
  } else dropMaterial(s, ['work-left']); // a split that is not for a partial card carries none: the invariant is kept here, not by the callers
  put(s, { tasks: { ...tasks, split: { n, of: plan.tasks.length } } });
  const verdict = (s.deps.splitTask || planCheck.splitTask)(s, checkpoint.readCheckpoint(s.itemDir), n);
  if (verdict === null) return null;
  if (verdict.kind !== 'give-back-large') throw new Error(`splitTask: ${verdict.kind} is not a verdict the task split knows`);
  return giveBack.giveBack(s, checkpoint.readCheckpoint(s.itemDir), {
    where: 'build', need: 'large', words: planCheck.largeWords(verdict.cause, s.proc, trigger === 'ceiling' ? 'build' : 'plan'), spent: giveBack.spentOf(s),
    built: builtWords(tasks, plan), route: 'medium',
  });
}

// Where a give-back during a split goes, and what it names: a Build-time split (`tasks.split`) with any task built gives back at
// Build naming the built tasks, so the comment does not say "Nothing was built."; any other split gives back at Plan, naming none.
function atBuildSplit(s, cp) {
  const tasks = checkpoint.tasksOf(cp);
  if (tasks.split === undefined || tasks.built.length === 0) return { where: 'plan', built: null };
  return { where: 'build', built: builtWords(tasks, writtenPlan(s)) };
}

// The tasks built, as a give-back names them: `task m ("title")` in number order, joined by "; ", null when none. While a
// Build-time split waits (`tasks.split`), plan.json may already be the split plan, task `split.n` replaced in place: a built
// task after it is named by its number and title in that plan.
function builtWords(tasks, plan) {
  if (tasks.built.length === 0) return null;
  const { split } = tasks;
  return [...tasks.built].sort((a, b) => a - b).map((m) => {
    const number = split && m > split.n ? m + plan.tasks.length - split.of : m;
    const task = plan.tasks[number - 1];
    return task ? `task ${number} ("${task.title}")` : `task ${number}`;
  }).join('; ');
}

// A task's Test passed: the task is built and the next one, or the whole change's Test, comes next, in one move. A task of a
// review note (#7024) records on its note, in the same move, what review-notes.js's passedPatch gives: the note's last task its
// fix (from its `start` to the tested commit, its files and its card), an earlier task a split made of it its own files in
// `partFiles`, and a task of a note whose fix is recorded already (built again after the whole change's Test) the fix's new end.
function taskPassed(s, cp, { plan, ms, fields, tree }) {
  const tasks = checkpoint.tasksOf(cp);
  const n = tasks.current;
  if (n === null) throw checkpoint.named('CHECKPOINT_INVALID', 'no task is current at its Test');
  const note = noteOfTask(cp, n);
  let fixed = {};
  if (note) {
    try {
      // the files the task changed itself (taskChanged: never what main brought in)
      const patch = passedPatch(note, n, { changed: taskChanged(s, cp, tree), commit: cp.commit, readCard: () => checkpoint.readCard(s.itemDir) });
      fixed = { reviewFix: withNote(cp.reviewFix, note.id, patch) };
    } catch (err) {
      // as a trip's preparation: `engine` is cleared (no restart is counted) and the step is a fault of the setup, repeated next run
      try { put(s, { engine: null }); } catch { /* the error below is the one that matters */ }
      throw new SetupFault(`the review note's fix could not be recorded: ${messageOf(err)}`, AFFECTED);
    }
  }
  const of = plan.tasks.length;
  const built = tasks.built.includes(n) ? tasks.built : [...tasks.built, n];
  const next = plan.tasks.some((t) => !built.includes(t.n));
  mv(s, {
    engine: null, ends: [], last: next ? { ...TASK, try: 0 } : { ...AFFECTED, try: 0 }, tasks: { ...tasks, built, current: null },
    restarts: without(cp.restarts, [keyOf(AFFECTED), 'silences']), ...(cp.baseRed ? { baseRed: null } : {}), ...visitCount(cp, fields), ...fixed,
  }, { kind: 'finished', ...AFFECTED, try: 1, outcome: 'passed', ms, ...fields, task: { n, of } });
  s.say(`${stepColumn(AFFECTED)}task ${n} of ${of} passed · ${minutes(ms)}`);
  return null;
}

// A trip back to task n: tripBack's for the medium route. Past the task's limit or the item's (limits.medium), the hold
// instead; a `change` answer (`resetTrips`) sets both counts to 0 and keeps the tasks built. With no task current (every
// task built: a change at Review or Merge) the last task goes back; the trip's own move takes it out of `built`, so nothing
// changes before the trip is taken, and its Test marks it built again. The whole change's Test names its task (`n`, testPhase):
// a hold for a task that is not current makes it current first, so a `change` answer goes back to it, and `built` stays.
// The same put covers a hold with no task current (n = of: a trip asked at Review or Merge; today only a `change` comes from
// there, and it never holds): current = of stays until the trip an answer takes and that task's Test pass, or the next
// whole-change Test pass, clears it. Harmless: with current null tripBack would send the last task back anyway, and `built`
// is untouched.
// A conflict (merge.js conflictTrip) is the one trip that is not a task's: the fresh branch cut from main holds none of the
// built tasks' commits, so the plan is built again from its first task (taskPhase's first pick), `built` and the task trips
// cleared, the conflict as that visit's material and `from` the fresh branch's commit; it counts on itemTrips alone, and past
// tripsPerItem it holds as any other trip does.
async function taskTrip(s, cp, { n: current, reason, where, tryNo, startTree, startCard: keptCard, material, added, patch = {}, resetTrips = false, note }) {
  let plan;
  try { plan = writtenPlan(s); } catch (err) {
    try { put(s, { engine: null }); } catch { /* the error below is the one that matters */ }
    throw err;
  }
  const of = plan.tasks.length;
  const again = reason === 'conflict';
  const first = () => (plan.tasks.find((t) => t.after.length === 0) || plan.tasks[0]).n;
  let n = current === null ? of : current;
  if (again) n = first();
  const { tripsPerTask, tripsPerItem } = s.proc.limits.medium;
  const tasks = checkpoint.tasksOf(cp);
  const used = tasks.trips[n] || 0;
  const over = again ? tasks.itemTrips >= tripsPerItem : used >= tripsPerTask || tasks.itemTrips >= tripsPerItem;
  if (!resetTrips && over) {
    if (tasks.current !== n) put(s, { tasks: { ...tasks, current: n } });
    return taskHold(s, { n, plan, tasks, reason, where, material });
  }
  const visit = (cp.visit || 1) + 1;
  // The card on disk is the last worker's: the current task's, or with every task built the last task built. A trip to another
  // task (a failure of the whole change's Test naming an earlier task) starts it with no card, and its change is read from the
  // commit the trip starts at, what the tasks before it changed since `from` kept in `kept`: so the checks after its visit read
  // a range its own workers' streams cover (#7023).
  const owner = tasks.current !== null ? tasks.current : tasks.built[tasks.built.length - 1];
  const elsewhere = !again && owner !== undefined && n !== owner;
  let startCard;
  let moved = null;
  try {
    checkpoint.writeMaterial(s.itemDir, { ...material(), forVisit: visit, added });
    startCard = keptCard === undefined ? (elsewhere ? null : checkpoint.readCard(s.itemDir)) : keptCard;
    if (elsewhere) moved = { from: cp.commit, kept: withKept(cp, workspace.changedFiles({ ...at(s), base: taskBase(cp), tree: cp.commit })) };
  } catch (err) {
    put(s, { engine: null });
    throw new SetupFault(`the trip back to task ${n} could not be prepared: ${messageOf(err)}`, where);
  }
  // a trip to a fresh branch cut from main (a change after the merge): what was found about the old branch is left, as tripBack
  // leaves it, and the task starts again at the fresh branch's commit
  const freshBranch = patch.branch !== undefined && patch.branch !== cp.branch;
  let anchor = tasks;
  if (freshBranch) anchor = { ...ownTasks(tasks), from: patch.commit || patch.base };
  else if (moved) anchor = { ...tasks, ...moved };
  const next = again
    ? { ...anchor, current: n, built: [], trips: {}, itemTrips: tasks.itemTrips + 1 }
    : { ...anchor, current: n, built: tasks.built.filter((m) => m !== n), trips: { ...tasks.trips, [n]: resetTrips ? 0 : used + 1 }, itemTrips: resetTrips ? 0 : tasks.itemTrips + 1 };
  const branchReset = freshBranch ? { branchVisits: { ...checkpoint.branchVisitsOf(cp), updated: false, conflictFiles: null }, branchUpdate: null, branchVisit: null } : {};
  // the Review read records (#7024) stay on a task's own trips (a note task's tests-failed trip reads from the commit it began
  // at), and go with a trip from Merge (a red CI run, a conflict: the change read was of a change that is changed now), a change
  // answer's trip or a fresh branch, whose commits no recorded fix range names
  const readReset = resetTrips || freshBranch || ['ci-red', 'conflict'].includes(reason) ? READ_RECORDS_CLEARED : {};
  mv(s, {
    visit, ends: [], restarts: {}, last: { ...TASK, try: 0 }, tasks: next, startTree, startCard, worker: null, engine: null,
    ...(cp.tested ? { tested: false } : {}), ...(cp.reviewed ? { reviewed: false } : {}), ...(cp.baseRed ? { baseRed: null } : {}), ...branchReset, ...readReset, ...patch,
  }, { kind: 'sent-back', ...where, try: tryNo, to: TASK.station, reason, task: { n, of }, ...(note === undefined ? {} : { note }) });
  if (again) s.say(`${stepColumn(where)}${reason} → the plan is built again from task ${n} (trip ${next.itemTrips} of ${tripsPerItem} for the item)`);
  else s.say(`${stepColumn(where)}${reason} → back to task ${n}${resetTrips ? ', the trip counts start again' : ` (trip ${next.trips[n]} of ${tripsPerTask} for the task, ${next.itemTrips} of ${tripsPerItem} for the item)`}`);
  return null;
}

// The item's events since its newest `planned` event, as give-back.spentOf reads them.
function eventsSincePlanned(s) {
  const mine = deputyDay.readEvents(s.dir).filter((e) => e && typeof e === 'object' && e.repo === s.slug && e.item === s.number);
  const from = mine.map((e) => e.kind).lastIndexOf('planned');
  return from < 0 ? [] : mine.slice(from);
}

// The task a failure of the whole change's Test goes back to (#7023): the highest-numbered task whose tests or files name a
// failing block's file, read in the working copy as limits.namesFile reads it; else the last task.
function taskOfFailure(plan, output, workDir) {
  const blocks = typeof output === 'string' && output !== '' ? blocksOf(output) : [];
  const files = blocks.map((b) => b.file).filter((f) => f !== '(file not named)');
  const named = plan.tasks.filter((t) => [...t.tests, ...t.files].some((c) => files.some((f) => limitsMod.namesFile(f, c, workDir))));
  return named.length === 0 ? plan.tasks.length : Math.max(...named.map((t) => t.n));
}

// The first failure block of a failing output (failing-output.js): its file ('' when not named) and the test's name. null: none.
function firstFailing(output) {
  if (typeof output !== 'string' || output === '') return null;
  const block = blocksOf(output)[0];
  if (!block) return null;
  const head = (block.text.split('\n').find((l) => !/^\s*test at /.test(l)) || '').trim();
  const name = head.replace(/^✖\s*/, '').replace(/^not ok \d+\s*(?:-\s*)?/, '').replace(/ \(\d+(?:\.\d+)?ms\)$/, '');
  return { file: block.file === '(file not named)' ? '' : block.file, name };
}

// The hold past a task's trips or the item's: for failing tests, the medium route's hold at Test (holds.js TEST_HOLD); the
// trips line is the task's when its own limit is reached, else the item's. Any other reason keeps today's third-trip hold, the
// task named.
async function taskHold(s, { n, plan, tasks, reason, where, material }) {
  let failingOutput = '';
  try { const m = material()['failing-output']; failingOutput = typeof m === 'string' ? m : ''; } catch { failingOutput = ''; }
  const task = plan.tasks[n - 1];
  const of = plan.tasks.length;
  const { tripsPerTask, tripsPerItem } = s.proc.limits.medium;
  const used = tasks.trips[n] || 0;
  if (reason !== 'tests-failed') {
    return hold(s, {
      reason: 'third-trip-back', where, cause: reason, failingOutput,
      found: [`task ${n} would need another trip back to build (${reason}); it takes a decision from you`, taskLine({ n, of, title: task.title })],
      checked: `task ${n} has made ${used} of its ${tripsPerTask} trips back, the item ${tasks.itemTrips} of its ${tripsPerItem} (${reason} would be the next)`,
    });
  }
  const own = used >= tripsPerTask;
  const events = eventsSincePlanned(s);
  const runs = events.filter((e) => e.station === AFFECTED.station && e.step === AFFECTED.step && e.task && e.task.n === n).length + 1;
  const built = tasks.built.filter((m) => m !== n).sort((a, b) => a - b);
  const found = testHoldFound({
    n, of, title: task.title, doneWhenLine: task.doneWhen[0], trips: own ? used : tasks.itemTrips, limit: own ? tripsPerTask : tripsPerItem, scope: own ? 'task' : 'item',
    failing: firstFailing(failingOutput), built, workers: events.filter((e) => e.worker).length, points: report.itemPoints({ dir: s.dir, events }),
  });
  return hold(s, {
    reason: 'third-trip-back', cause: 'tests-failed', where: AFFECTED, title: TEST_HOLD.title, rule: TEST_HOLD.rule, effects: testHoldEffects({ n, built }),
    found, checked: `the engine's Test step, ${runs} run${runs === 1 ? '' : 's'} for task ${n}`, failingOutput,
  });
}

// ---- the checks after Build, and the commit ----

function freshCard(s, admitted, where = IMPLEMENT) {
  const file = s.github.fileAtMain(s.slug, admitMod.CARD_PATH);
  if (file === null) throw new SetupFault(`the project card is not on the default branch any more (${admitMod.CARD_PATH})`, where);
  let card;
  try { card = shapes.parseProjectCard(file.text); } catch (err) { throw new SetupFault(`the project card does not parse (${collapse(err.message, 120)})`, where); }
  const verdict = shapes.validateProjectCard(card);
  if (!verdict.ok) throw new SetupFault(`the project card is not valid (${collapse(verdict.errors.join('; '), 200)})`, where);
  return { ...admitted, screens: card.screens };
}

function streamsOf(s) {
  let names = [];
  try { names = fs.readdirSync(s.outDir); } catch { return []; }
  return names.map((n) => /^build-\d+-(\d+)\.out\.jsonl$/.exec(n)).filter(Boolean).sort((a, b) => Number(a[1]) - Number(b[1])).map((m) => path.join(s.outDir, m[0]));
}

// The checks of a worker that passed, always from what is on disk: going straight on from the worker and resuming are one
// path, and it writes nothing before its verdict, so whatever fails here is asked again by the next run.
// A task visit's checks (the medium route, #7023) read the task's own change, from its start, and its own workers' streams.
async function checksPhase(s, cp) {
  if (cp.committing) return commitResume(s, cp);
  const isTask = keyOf(cp.last) === keyOf(TASK);
  if (!establish(s, cp, isTask ? TASK : IMPLEMENT)) return null;
  const projectCard = freshCard(s, checkpoint.readAdmit(s.itemDir).projectCard, isTask ? TASK : IMPLEMENT);
  const workerStreams = isTask ? taskStreamsOf(s, checkpoint.tasksOf(cp).current) : streamsOf(s);
  const chk = build.afterBuild({ ctx: { ...at(s), base: isTask ? taskBase(cp) : cp.base, projectCard, material: materialOf(s, cp) }, workerStreams });
  if (chk.incompleteStream) return faulted(s, 'incomplete-stream', `${s.where}: the worker's stream is gone, so what it read cannot be checked; nothing was changed`);
  // a task whose work came before a merge from main still has a change (its kept files)
  if (chk.noChange && !(isTask && keptOf(cp).length > 0)) {
    if (isTask) return taskUnchanged(s, cp);
    newStart(s);
    s.say('the change that passed is not in the working copy: build starts again, no trip counted');
    return null;
  }
  if (chk.screens.length) {
    // whole names only, so no cut leaves a code span open (a name after an open fence would link again)
    const names = chk.screens.map((p) => codeSpan(collapse(p, 100)));
    const shown = [];
    for (const n of names) { if (shown.length && [...shown, n].join(', ').length > 300) break; shown.push(n); }
    const more = names.length - shown.length;
    return hold(s, {
      reason: 'screen-path', ...(isTask ? { where: TASK } : {}), checked: "the paths of the change against the project card's screens on the default branch",
      found: [`the change touches ${shown.join(', ')}${more ? ` and ${more} more` : ''} under a screen path of the project card`],
    });
  }
  if (chk.missingConventions.length) return conventionTrip(s, cp, chk);
  return commit(s, cp, chk.tree);
}

// A task visit whose worker ended done with no change (judge-try's buildEnd, `emptyDone`): a task whose done-when was already
// met. Nothing is committed and the task's own Test decides (`last` at build · commit is task-test), in one write with no
// event, as a new visit's start is: the checks above wrote nothing, so a stop on either side of it is asked again from disk.
function taskUnchanged(s, cp) {
  put(s, { last: { ...COMMIT, try: cp.last.try } });
  s.say(`${stepColumn(COMMIT)}task ${checkpoint.tasksOf(cp).current} changed nothing; nothing is committed and its Test decides`);
  return null;
}

async function conventionTrip(s, cp, chk) {
  const where = keyOf(cp.last) === keyOf(TASK) ? TASK : IMPLEMENT; // a task visit's trip goes back to that task (tripBack)
  const step = where === TASK ? taskMod.taskStep(s.proc) : s.step;
  const material = { ...materialOf(s, cp, { forWorker: true }) };
  const read = (rel) => { const file = s.github.fileAtMain(s.slug, rel); return file === null ? null : file.text; };
  const got = build.tripConventions({ material, missing: chk.missingConventions, read, limit: step.material.convention });
  if (got.absent !== undefined) throw new SetupFault(`the convention document ${collapse(got.absent, 100)} is not on the default branch`, where);
  if (got.over) throw new SetupFault(`the convention documents would total ${got.over.total} characters; the limit is ${got.over.limit}, so the missing one cannot be handed over`, where);
  const { docs } = got;
  // the engine's one-trip `limit-note` is read by this visit's worker only: the trip carries the rest forward (checkpoint.carriedMaterial)
  const carried = checkpoint.carriedMaterial(material);
  return tripBack(s, cp, { reason: 'convention-not-read', where, tryNo: cp.last.try, startTree: chk.tree, material: () => ({ ...carried, convention: docs }), added: chk.missingConventions.map((m) => m.read) });
}

const intentWriter = (s) => ({ tree, parent }) => put(s, { committing: { tree, parent } });

function commit(s, cp, tree) {
  const message = commitMessage(s);
  const began = s.now();
  const r = workspace.commitAndPush({ ...at(s), branch: cp.branch, message, tree, onIntent: intentWriter(s) });
  return commitDone(s, cp, r, began);
}

async function commitResume(s, cp) {
  ensureCopy(s, cp);
  const r = workspace.finishCommit({ ...at(s), branch: cp.branch, committing: cp.committing, message: commitMessage(s) });
  if (r.state === 'lost') {
    s.say(`the commit could not be finished (${collapse(r.detail)}); build starts again, no trip counted`);
    buildAgain(s);
    return null;
  }
  return commitDone(s, cp, r, s.now());
}

async function commitDone(s, cp, r, began) {
  let pushed = r.pushed === true;
  if (!pushed) {
    const p = workspace.push({ ...at(s), branch: cp.branch });
    if (!p.pushed) return waitSetup(s, p.detail || r.detail || 'the branch could not be pushed', COMMIT, { suffix: PUSH_REFUSED_SUFFIX });
    pushed = true;
  }
  mv(s, { commit: r.commit, pushed, committing: null, last: { ...COMMIT, try: cp.last.try } }, { kind: 'finished', ...COMMIT, try: cp.last.try, outcome: 'passed', ms: Math.max(0, s.now() - began) });
  s.say(`build · commit       pushed ${r.commit.slice(0, 7)} on ${cp.branch}`);
  return null;
}

// ---- Test ----

// The item's branch, merged with the default branch and pushed, is the commit to test: the branch's base is that merge's second
// parent (`bringUpToDate` moved `refs/engine/base` to it), the one commit a fix on main reaches the item by (#6572). Recorded in
// one write, the merge's `patch` (its commit, base and a medium item's re-anchored tasks); no event, the pass goes on testing.
function takeUpdate(s, cp, r) {
  put(s, { ...r.patch, pushed: true, startTree: workspace.headTree(at(s)), baseRed: null, updating: null });
  s.say(`test · affected      main moved: ${cp.branch} brought up to date at ${r.commit.slice(0, 7)}; tested again, no trip counted`);
}

// After a red base the item waited on setup. The next pass brings the branch up to date with the default branch first, so a fix
// that landed there reaches the item before it is tested again (#6572), by the protocol the merge answer shares (#6614).
// -> { fetched }: go on testing (read the checkpoint again); `fetched` is true when the update fetched the default branch on
// this pass, which the run's branch read then uses. { end }: the pass ends with `end` as its answer (a wait, a fault or a
// conflict's trip back).
async function updateFromMain(s, cp) {
  const r = bringUpToDate(s, cp);
  if (r.state === 'moved') return { end: waitSetup(s, `the branch ${cp.branch} moved on GitHub while the engine brought it up to date, and not by the engine`, AFFECTED, { replace: true }) };
  if (r.state === 'current') return { fetched: r.fetched === true };
  if (r.state === 'conflict') {
    put(s, { baseRed: null }); // conflictTrip's third-trip hold leaves baseRed set (hold clears nothing); tripBack alone clears it
    return { end: merge.conflictTrip(s, checkpoint.readCheckpoint(s.itemDir), { files: r.files, where: AFFECTED, tripBack, materialOf }) };
  }
  // `replace`: these waits and the red base's share the item's setup scope; each names its own state, never the open one's (#6572)
  if (r.state === 'push-refused') return { end: waitSetup(s, r.detail || `the branch ${cp.branch} could not be pushed`, AFFECTED, { suffix: PUSH_REFUSED_SUFFIX, replace: true }) };
  takeUpdate(s, cp, r);
  return { fetched: r.fetched === true };
}

// On the medium route (#7023) a task's own Test follows its commit (`build · commit`), and one of the whole change follows the
// last task's (`test · affected` try 0). A task's pass marks it built and moves to the next task or the whole change's Test;
// the whole change's pass is today's. A failure is a trip back for the task (taskTrip): the whole change's, the task its
// failing files name (taskOfFailure, a read only: nothing is written before the sandbox and base checks), taken out of
// `built` only by the trip's own move.
async function testPhase(s, cp) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  const medium = cp.route === 'medium';
  const perTask = medium && keyOf(cp.last) === keyOf(COMMIT);
  const plan = medium ? writtenPlan(s) : null; // read before Test runs: a damaged plan starts nothing
  const held = await accountFor(s, cp, AFFECTED);
  if (held) return held;
  let fetched = false;
  if (cp.baseRed) {
    // a pause or a restart asked while the item waited on a red base: no fetch, merge or push
    if (await stopped(s.signal)) return interruptedEnd(s);
    const up = await updateFromMain(s, cp);
    if ('end' in up) return up.end;
    fetched = up.fetched;
    cp = checkpoint.readCheckpoint(s.itemDir);
  }
  // the run's branch against main (#6957): only a passing run's finished event carries it and counts it (a failed run is no
  // visit: an update it pushed rides the item's next visit event); a stop asked before it fetches, merges and pushes nothing
  if (await stopped(s.signal)) return interruptedEnd(s);
  const fields = branchBeforeVisit(s, cp, { on: () => settings.branchesSetting(s).on, where: AFFECTED, fetched });
  cp = checkpoint.readCheckpoint(s.itemDir);
  ensureCopy(s, cp);
  const tree = workspace.headTree(at(s));
  if (await stopped(s.signal)) return interruptedEnd(s);
  const began = s.now();
  put(s, { ...running(s), worker: null });
  const testCtx = { ...at(s), dir: s.dir, itemDir: s.itemDir, outDir: s.outDir, proc: s.proc, projectCard: admitted.projectCard };
  const r = await runTest({
    ctx: testCtx,
    tree, signal: s.signal, runTestCommand: s.deps.runTestCommand,
    runInstallCommand: s.deps.runInstallCommand, openPackages: s.deps.openPackages,
  });
  const base = { ...AFFECTED, try: 1 };
  const ms = Math.max(0, s.now() - began);
  // a stop can also end the restore after the command: that is the stop, not a fault of the setup
  const stop = r.setupFault && await stopped(s.signal);
  if (r.setupFault && !stop) {
    put(s, { engine: null });
    if (r.treeMoved) return faulted(s, 'tree-moved', `${s.where}: ${r.detail || 'HEAD or the index moved while the test command ran; the committed tree is not what was tested'}, and the item stays at its checkpoint`);
    return waitSetup(s, r.detail || 'the test command could not be run', AFFECTED);
  }
  const interruptedMove = (reason) => runnerInterrupted(s, cp, AFFECTED, 1, reason);
  if (stop || r.outcome === 'interrupted') return interruptedMove(stop ? stopReason(s.signal) : r.reason);
  if (r.outcome === 'failed') {
    const task = medium && !perTask ? taskOfFailure(plan, r.output, testCtx.workDir) : undefined;
    const trip = () => tripBack(s, cp, { reason: 'tests-failed', where: AFFECTED, tryNo: 1, startTree: tree, material: () => ({ ...materialOf(s, cp), 'failing-output': r.output }), added: [], task });
    // a checkpoint admitted before `base` was recorded has none to compare against: it takes the trip it took before #6572
    if (typeof cp.base !== 'string') return trip();
    // a changed test that the sandbox itself refuses goes back with the table's note, before any base comparison (#7016);
    // the check never makes a failure worse: a throw from the table or the changed files reads as no refusal
    let refusal = null;
    try {
      refusal = limitsMod.sandboxRefusal({
        output: r.output, refusals: limitsMod.refusalsOf(limitsMod.loadLimits()), workDir: testCtx.workDir,
        // a task's Test reads every file the task changed since it began, whatever its trips changed (#7023)
        changed: perTask ? taskChanged(s, cp, tree) : workspace.changedFiles({ exec: s.exec, github: s.github, workDir: testCtx.workDir, base: cp.base, tree }),
      });
    } catch (err) {
      s.say(`${stepColumn(AFFECTED)}the sandbox-refusal check was skipped: ${messageOf(err)}`);
    }
    if (refusal) {
      return tripBack(s, cp, { reason: 'tests-failed', where: AFFECTED, tryNo: 1, startTree: tree, material: () => ({ ...materialOf(s, cp), 'failing-output': r.output, 'limit-note': refusal.note }), added: [], note: refusal.name, task });
    }
    // the item's tests failed: the same command on the base says whether the failure is the item's or the setup's (#6572)
    const command = baseTest.baselineCommand(admitted.projectCard);
    let c;
    try {
      c = await baseTest.compareWithBase(s, cp, { tree, command, version: engineVersion(), testCtx, runTestCommand: s.deps.runTestCommand, runInstallCommand: s.deps.runInstallCommand, openPackages: s.deps.openPackages });
    } catch (err) {
      // `engine` is cleared before the throw reaches failure(), or the next process counts a restart that never was; the
      // comparison's own error is the one that surfaces, never a failed clear
      try { put(s, { engine: null }); } catch { /* the error below is the one that matters */ }
      throw err;
    }
    // a base that passed is recorded as the last pass of the repository, with this machine's facts (a cached verdict ran nothing now)
    const card = admitted.projectCard;
    let facts = null;
    const machine = () => facts || (facts = baseState.machineFacts({ runCmd: s.exec }));
    // a pass that cannot be written is said, never a fault of the item
    const pass = (endedAt) => {
      try { baseState.recordPass(s.dir, s.slug, { base: cp.base, endedAt, command, install: baseState.installOf(card), machine: machine() }, { say: s.say }); } catch (err) {
        s.say(`the base's pass could not be recorded: ${collapse(s.sayScrub(err.message), 200)}`);
      }
    };
    if (c.verdict === 'green') {
      if (c.ran) pass(c.endedAt);
      return trip();
    }
    if (c.verdict === 'interrupted') return interruptedMove(c.reason);
    let failure = 'tests';
    let tests = baseState.namedTests(c.all);
    let installTail = [];
    if (c.verdict === 'setup') {
      // the moves the item run's own setup fault makes: a stop is the stop, a moved tree is the tree-moved fault
      if (await stopped(s.signal)) return interruptedMove(stopReason(s.signal));
      put(s, { engine: null });
      if (c.treeMoved) return faulted(s, 'tree-moved', `${s.where}: HEAD or the index moved while the test command ran on the base; the item stays at its checkpoint`);
      // only a failed install of the base is the repository's failure; any other setup fault is this item's wait alone
      if (c.faultStep !== 'install') return waitSetup(s, c.detail, AFFECTED);
      failure = 'install';
      tests = [];
      // redacted before the cut, as base-state's runBaseAt does: a cut through a secret leaves a prefix no redaction recognises
      installTail = (c.installTail || []).map((l) => collapse(redactOrWithhold(s.scrub(l)).text, 300));
    }
    const ctx = { dir: s.dir, github: s.github, exec: s.exec, proc: s.proc, signal: s.signal, now: s.now, scrub: s.scrub, account: s.account, runTestCommand: s.deps.runTestCommand, runInstallCommand: s.deps.runInstallCommand, openPackages: s.deps.openPackages, machineFacts: machine };
    const waitsOnBase = () => waitSetup(s, `waits for the failing base of ${s.slug}: see engine status`, AFFECTED, { replace: true });
    // the base state's printed lines (an unrunnable base's detail, the block) keep the engine folder and read the home as ~
    const baseSay = (line) => s.say(s.sayScrub(line));
    let unrunnable = null;
    if (c.cached && c.verdict === 'red') {
      // a cached verdict holds three lines at most: the full list comes from a fresh run in the repository's own copy
      let fresh;
      try {
        fresh = await baseState.runBaseAt(ctx, { repo: s.slug, commit: cp.base, card });
      } catch (err) {
        // `engine` is cleared before the throw reaches failure(), as the comparison's is
        try { put(s, { engine: null }); } catch { /* the error below is the one that matters */ }
        throw err;
      }
      if (fresh.outcome === 'passed') {
        // the base passes now: later items at it read that, not the red the cache still holds
        try { baseTest.record(s.dir, { repo: s.slug, base: cp.base, command, version: engineVersion() }, { outcome: 'passed', lines: [] }, fresh.endedAt); } catch (err) {
          s.say(`the base's verdict could not be recorded: ${collapse(s.sayScrub(err.message), 200)}`);
        }
        pass(fresh.endedAt);
        return trip();
      }
      if (fresh.outcome === 'interrupted') return interruptedMove(await stopped(s.signal) ? stopReason(s.signal) : fresh.reason);
      if (fresh.outcome === 'unrunnable') unrunnable = fresh.detail;
      else { failure = fresh.failure; tests = fresh.tests; installTail = fresh.installTail || []; }
    }
    // the Test ends here as a pass does: its restarts and silences start again, so retries days apart are never counted together
    put(s, { engine: null, baseRed: { base: cp.base, command }, restarts: without(cp.restarts, [keyOf(AFFECTED), 'silences']) });
    // no failing state exists for a base that cannot be run: the item's wait keeps the detail and points at nothing
    if (unrunnable !== null) return waitSetup(s, unrunnable, AFFECTED, { replace: true });
    // the repository's state holds the failing lines and the way out; the item's wait only says what it waits for
    const entered = await baseState.enterFailing(ctx, { repo: s.slug, card, base: cp.base, failure, tests, installTail, say: baseSay });
    // bases.json may not be written: no failing state exists, so the wait says why rather than pointing at engine status
    if (entered.blocked) return waitSetup(s, `the base ${String(cp.base).slice(0, 7)} fails on this machine, but ${baseState.BASES_FILE} may not be written: no failing state is kept for ${s.slug}`, AFFECTED, { replace: true });
    return waitsOnBase();
  }
  if (perTask) return taskPassed(s, cp, { plan, ms, fields, tree });
  // a whole-change hold's task, current while it waited (taskTrip), is current no more once a run-again passes
  const notCurrent = medium && checkpoint.tasksOf(cp).current !== null ? { tasks: { ...checkpoint.tasksOf(cp), current: null } } : {};
  mv(s, { engine: null, ends: [], last: { ...AFFECTED, try: 1 }, restarts: without(cp.restarts, [keyOf(AFFECTED), 'silences']), ...(cp.baseRed ? { baseRed: null } : {}), ...visitCount(cp, fields), ...notCurrent }, { kind: 'finished', ...base, outcome: 'passed', ms, ...fields });
  s.say(`test · affected      passed · ${minutes(ms)}`);
  return null;
}

// ---- Review ----

// The reviewer reads the diff of the visit's commit against the base, and the findings still open; it edits nothing. Its
// ends are the visit's review ends: none while `last` is Test's (an item tested under the previous release may still
// carry Build's).
async function reviewPhase(s, cp) {
  // The previous release's `tested` ended an item at Test, and the engine's scan for the next item still skips one that
  // carries it: it is retired before anything here can wait (the allowance, a changed process version's policy read), so
  // a tested item that waits is picked up again in the same run and goes on into Review.
  if (cp.tested) put(s, { tested: false });
  const again = await processChanged(s, cp, READ);
  if (again !== undefined) return again;
  const step = readStep(s.proc);
  const atRead = cp.last.station === READ.station && cp.last.step === READ.step;
  const ends = atRead ? cp.ends : [];
  const verdict = tries.afterEnds({ ends, silences: cp.restarts.silences || 0, tries: step.tries });
  if (verdict.kind === 'fault') return silenceFault(s, cp, READ);
  if (verdict.kind === 'hold' || verdict.kind === 'gap') {
    const reason = verdict.kind === 'gap' ? 'no-valid-card' : verdict.reason;
    return hold(s, {
      reason, where: READ, checked: `all ${step.tries} tries of review · read ended`,
      found: [`review · read used its ${step.tries} tries, each ending ${reason === 'ceiling' ? 'at a ceiling' : 'with no valid reply or a dead process'}`],
    });
  }
  const tryNo = ends.length + 1;
  const { gate, pick } = await pickGate(s, READ, splitModel(cp.models[READ.step]).model);
  if (gate) return gate;
  s.picked = pick ? pick.account : null;
  ensureCopy(s, cp); // the diff is read from the working copy
  const doc = readDoc(s);
  const open = findings.openFindings(doc);
  const openIds = open.map((f) => f.id);
  const earlier = ends[ends.length - 1];
  const earlierTry = verdict.continued && earlier && earlier.account ? earlier.account : undefined;
  // the medium route's change read (#7024): sized in tokens and cut at whole files, never held for its size
  if (cp.route === 'medium' && ((cp.reviewReads && cp.reviewReads.change) || 0) < s.proc.limits.medium.reviewReads) {
    // a no-room read's marker (every file left, written before its findings write): a restart finishes that read, never sizes
    // it again (its open findings, listed since, would leave room a read that was not killed never had)
    if (Array.isArray(cp.reviewLeft) && cp.reviewLeft.length > 0 && cp.reviewLeft.length === cp.reviewFiles) {
      return noRoomRead(s, { doc, left: cp.reviewLeft, files: cp.reviewFiles, tryNo, ends });
    }
    if (findings.openSize(doc) > step.material.finding) return findingsOver(s, findings.openSize(doc), step.material.finding);
    const card = cp.startCard === undefined || cp.startCard === null ? null : cp.startCard;
    const read = mediumRead(s, cp, { base: cp.base, commit: cp.commit, card, finding: open.length ? findings.findingMaterial(doc) : undefined, earlierTry });
    if (read.none) {
      // the intent first: the marker (every file left) before the findings write, so a kill after it finishes this read
      put(s, { reviewLeft: read.left, reviewFiles: read.files });
      return noRoomRead(s, { doc, left: read.left, files: read.files, tryNo, ends });
    }
    const cutLine = read.left.length > 0 ? leftLine(s, `${stepColumn(READ)}${read.files - read.left.length} of ${read.files} files read in one read; not read: `, read.left) : null;
    // the read's records ride on the started move: a whole read clears an earlier cut's `reviewLeft`
    const extra = { reviewFiles: read.files, reviewLeft: read.left.length > 0 ? read.left : undefined };
    return launchRead(s, cp, { tryNo, step, ends, pick, material: read.material, openIds, card, route: 'medium', extra, left: read.left, line: cutLine });
  }
  // the medium route's fix reads (#7024): the change read spent, each note's fix is read once, on its own, in note order
  if (cp.route === 'medium') {
    const note = fixDue(s, cp);
    if (note === null) throw checkpoint.named('CHECKPOINT_INVALID', 'every review read of the change is spent, yet the item is not reviewed');
    return fixRead(s, cp, { note, doc, tryNo, step, ends, pick, earlierTry });
  }
  let diff;
  // Two ways a diff is too large, one hold: git's output overflows the buffer it is read into, or the text it gave is over
  // the material's limit. A diff is never cut (a reviewer shown part of a change finds less). Each hold is one question on
  // the issue with holds.js's rule text for its kind (#6386).
  const tooLarge = (found) => hold(s, { reason: 'diff-too-large', where: READ, found: [found], checked: `the diff of ${String(cp.commit).slice(0, 7)} against the base, before the reviewer starts` });
  try { diff = workspace.diffText({ ...at(s), base: cp.base, commit: cp.commit }); } catch (err) {
    if (err && err.code === 'too-large') return tooLarge('the diff is larger than the output git may hand back');
    throw err;
  }
  if (diff.length > step.material.diff) return tooLarge(`the diff is ${diff.length} characters; the limit a reviewer can be handed is ${step.material.diff}`);
  if (findings.openSize(doc) > step.material.finding) return findingsOver(s, findings.openSize(doc), step.material.finding);
  const material = { diff };
  if (open.length) material.finding = findings.findingMaterial(doc);
  if (earlierTry !== undefined) material['earlier-try'] = earlierTry;
  return launchRead(s, cp, { tryNo, step, ends, pick, material, openIds, card: cp.startCard === undefined ? null : cp.startCard });
}

// The reviewer's launch, one path for every read: the earlier workers accounted for, a stop asked, then the started move (with
// `ends` and `extra` in the same checkpoint write), the launch and its closing move. `line` is said once the launch is certain
// (a hold or a stop before it says nothing, so the next pass does not repeat it); `left` rides on the finished event.
async function launchRead(s, cp, { tryNo, step, ends, pick, material, openIds, card, route = 'small', extra = {}, left = [], line = null }) {
  const held = await accountFor(s, cp, READ);
  if (held) return held;
  if (await stopped(s.signal)) return interruptedEnd(s);
  if (line !== null) s.say(line);
  const { name, startedAt, ctx } = startWorker(s, cp, READ, { prefix: 'review', tryNo, step, extra: { ends, ...extra }, pick });
  let r;
  try {
    r = await runReview({ ctx: { ...ctx, card }, try: tryNo, material, openIds, signal: s.signal, route });
  } catch (err) { r = { setupFault: true, detail: messageOf(err) }; }
  return afterWorker(s, { ...cp, ends }, r, { tryNo, startedAt, name, where: READ, ends, account: pick && pick.account, left });
}

// The note whose fix is read next (#7024): every note made a task (`sent`), the first in order read fewer times than
// limits.medium.fixReads; null when none is left.
const fixDue = (s, cp) => (cp.reviewFix && cp.reviewFix.sent === cp.reviewFix.notes.length
  ? cp.reviewFix.notes.find((x) => (x.reads || 0) < s.proc.limits.medium.fixReads) || null
  : null);

// One read of a note's fix (#7024): the diff from the commit its task began at to the one its Test passed at, limited to the
// task's files (file by file, in path order), sized and cut as the change read is, and sent the card that task's build left,
// the plan and that note alone as its finding while it is open (review-notes.js's fixMaterial). Its cut rides only on its own
// finished event: the change read's reviewLeft and reviewFiles stay. With no room for the first file, no worker: the fix counts as read and is routed as one with no reply.
async function fixRead(s, cp, { note, doc, tryNo, step, ends, pick, earlierTry }) {
  if (note.to === undefined) throw checkpoint.named('CHECKPOINT_INVALID', `review note ${note.id}'s fix has no tested commit`);
  const card = note.card === '' ? null : note.card;
  const { finding, openIds } = fixMaterial(doc, note.id);
  const read = mediumRead(s, cp, { base: note.from, commit: note.to, paths: note.files, card, finding, earlierTry });
  const named = `the fix of task ${note.n}`;
  // what the read leaves unread rides on the note (readFiles, readLeft), so Accept names it; a whole read clears an earlier try's
  const left = read.left.length > 0 ? { readFiles: read.files, readLeft: read.left } : { readFiles: undefined, readLeft: undefined };
  if (read.none) {
    s.say(leftLine(s, `${stepColumn(READ)}${named}: no room beside the brief, card, plan and finding for the first file: 0 of ${read.files} files read; not read: `, read.left));
    return fixRouted(s, cp, doc, note, { unread: { last: { ...READ, try: tryNo }, ends }, unreadFiles: left });
  }
  const cutLine = read.left.length > 0 ? leftLine(s, `${stepColumn(READ)}${named}: ${read.files - read.left.length} of ${read.files} files read in one read; not read: `, read.left) : null;
  const extra = { reviewFix: withNote(cp.reviewFix, note.id, left) };
  return launchRead(s, cp, { tryNo, step, ends, pick, material: read.material, openIds, card, route: 'medium', extra, left: read.left, line: cutLine });
}

// A fix read routed (#7024): its note, if still open, and every finding it newly reported that is open are left as is
// (`listed`, as Accept counts them); the notes whose fix is still to be read stay open, this one too while
// limits.medium.fixReads allows its fix another read (review-notes.js's fixRouting). Then one write: the note's reads and
// reviewReads.fix one more, and after the last note's read the item `reviewed` (`unread`, a fix read that launched no worker,
// puts `last` at the read too); before it, review · read with no try, so the next note's fix is read. Repeated after a kill
// between findings.json and the checkpoint, it lists nothing new and counts once. `unreadFiles`, a fix read with no room's, is what it
// left unread (readFiles, readLeft), written on the note in the same write.
function fixRouted(s, cp, doc, note, { unread = {}, unreadFiles = {} } = {}) {
  // noteTrips writes reviewReads with reviewFix: a fix routed without it is a damaged checkpoint, never counted from a default
  if (!cp.reviewReads) throw checkpoint.named('CHECKPOINT_INVALID', `review note ${note.id}'s fix read is routed with no reviewReads`);
  const { listed: left } = fixRouting(doc, cp.reviewFix.notes, note.id, { fixReads: s.proc.limits.medium.fixReads });
  for (const f of left) f.state = 'listed';
  if (left.length > 0) findings.writeFindings(s.itemDir, doc);
  const reviewFix = withNote(cp.reviewFix, note.id, { reads: (note.reads || 0) + 1, ...unreadFiles });
  const reads = cp.reviewReads;
  const done = fixDue(s, { reviewFix }) === null;
  put(s, { reviewFix, reviewReads: { ...reads, fix: reads.fix + 1 }, ...(done ? { reviewed: true, ...unread } : { last: { ...READ, try: 0 }, ends: [] }) });
  s.say(`${stepColumn(READ)}the fix of task ${note.n} read${left.length > 0 ? ` · ${left.length} note${left.length === 1 ? '' : 's'} left as is` : ''}${done ? ' · passed' : ''}`);
  return null;
}

// A change read with no room for its first file (#7024), finished from its marker (reviewLeft = every file): no worker, and the
// change read is spent. No reply is merged, but findings.json is written with nothing open, so Merge's "no serious finding open"
// reads it: the doc as it is (a finding still open from an earlier read, as after a change answer, listed in the same write), else
// an empty one. Then one put: `last` at the read with one try more than its ends, so the next step is Merge's open
// (checkpoint.phaseOf). A kill between the writes finishes again from the marker, writing the same doc.
function noRoomRead(s, { doc, left, files, tryNo, ends }) {
  const unread = doc === null ? { v: 1, readings: NO_READINGS, findings: [] } : doc;
  for (const f of findings.openFindings(unread)) f.state = 'listed';
  try { findings.writeFindings(s.itemDir, unread); } catch (err) { throw new SetupFault(messageOf(err), READ); }
  put(s, { reviewReads: { change: 1, fix: 0 }, reviewed: true, last: { ...READ, try: tryNo }, ends });
  s.say(leftLine(s, `${stepColumn(READ)}no room beside the brief, card, plan and findings for the first file: 0 of ${files} files read; not read: `, left));
  return null;
}

// A line naming the files a read left: `lead` whole, the list cut to the room s.say's 300 leaves after it (end.js's detailRoom), so
// a long list ends in the `...` mark rather than losing its tail unmarked.
const leftLine = (s, lead, left) => `${lead}${collapse(left.join(', '), endMod.detailRoom(s.number, lead))}`;

// The open findings over what a worker can be handed: one question (holds.js), at review · read.
async function findingsOver(s, size, limit) {
  return hold(s, {
    reason: 'findings-over-limit', where: READ, checked: "the open findings' size in findings.json against the limit a worker can be handed",
    found: [`the open findings are ${size} characters; the limit a worker can be handed is ${limit}`],
  });
}

// The medium route's read of a change (#7024): review-read.js's sizeRead, the code the replay harness calls too, over the
// pieces of the change (changePieces) and what the read is sent besides it (plan.json's text, the card's slot, the finding
// material). `card` null is the `#{n} {title}` slot; `earlierTry` (a continued try's earlier account) is sent, so it is sized too.
// A failure of the sizing other than a material over its limit (a brief that cannot be read, process data without the plan's
// limit) is a fault of the setup at review · read. `paths` limits the change to those files (a fix read).
// -> { material, left, files } | { none: true, left, files } (no room for the first file)
function mediumRead(s, cp, { base, commit, paths = null, card, finding, earlierTry }) {
  writtenPlan(s); // a missing or invalid plan.json is a damaged checkpoint
  const plan = readText(path.join(s.itemDir, 'plan.json'));
  const change = changePieces(s, { base, commit, paths });
  const slot = card === null ? `#${s.number} ${admittedForPlan(s).issue.title}` : card; // a missing admit.json is a damaged checkpoint
  try {
    return reviewRead.sizeRead({ proc: s.proc, plan, slot, change, finding, earlierTry });
  } catch (err) {
    if (err instanceof reviewRead.SizingError) throw new SetupFault(messageOf(err), READ);
    throw err;
  }
}

// The pieces of the change (review-read.js's changePieces, shared with the replay harness) of the item's working copy.
const changePieces = (s, range) => reviewRead.changePieces(at(s), range);

// The readings of a findings file no reviewer wrote (a change read with no room for its first file, #7024): nothing was read, so
// nothing is said; no reader takes its readings for a reviewer's (Accept reads them from the read's finished event, Merge's
// question shows `asked` only when it is not empty).
const NO_READINGS = Object.freeze({ instruction: { yes: false, why: '' }, sensitive: { yes: false, why: '' }, asked: '' });

// The item's findings.json, or null when there is none; one that is there but unreadable is a fault of the setup at review·read.
function readDoc(s) {
  try { return findings.readFindings(s.itemDir); } catch (err) { throw new SetupFault(messageOf(err), READ); }
}

// The passed reviewer's stream: runReview bumps `starts` before the launch, and nothing bumps it between the pass and the route.
// A missing file reads as no reply (replyText's null).
function lastReview(s, cp) {
  const name = `review-${s.number}-${cp.starts}`;
  return { name, file: path.join(s.outDir, `${name}.out.jsonl`) };
}

// The routing of a pass, from disk, so going on and resuming are one path. The reply is merged into findings.json once
// (`pass.worker` names the reviewer it came from); outside defects are filed one by one, each state written at once, so a
// stop between them files none twice; then the open findings send the item back to Build, or none marks it `reviewed` and the
// loop goes on into Merge.
async function routePhase(s, cp) {
  let doc = readDoc(s);
  const last = lastReview(s, cp);
  const merged = doc && doc.pass && doc.pass.worker === last.name;
  // a medium fix read (#7024) was sent its note alone: only that note's verdict is taken
  const fixNote = cp.route === 'medium' ? fixDue(s, cp) : null;
  let parsed = null;
  if (!merged) {
    const text = replyText(last.file);
    parsed = text === null ? { ok: false } : findings.parseReply(text, { openIds: fixNote ? fixMaterial(doc, fixNote.id).openIds : findings.openFindings(doc).map((f) => f.id) });
    if (!parsed.ok) return faulted(s, 'incomplete-stream', `${s.where}: the reviewer's stream is gone or its reply no longer parses, so it cannot be routed; nothing was changed`);
  }
  ensureCopy(s, cp); // the diff is read from the working copy
  // the hunks place a where, and tell a changed b/ file from the diff's b/ prefix in the twin checks too; a medium change git cannot
  // hand back in one piece is read file by file, as its read was (#7024)
  const changeText = cp.route === 'medium'
    ? changePieces(s, { base: cp.base, commit: cp.commit }).pieces.map((p) => p.text).join('')
    : workspace.diffText({ ...at(s), base: cp.base, commit: cp.commit });
  const place = { hunks: findings.hunksOf(changeText), workDir: s.workDir };
  if (!merged) {
    doc = findings.mergePass(doc, parsed.reply, { ...place, worker: last.name });
    findings.writeFindings(s.itemDir, doc);
  }
  const due = findings.filingsDue(doc, place);
  if (due > findings.MAX_NEW_FILINGS) {
    return hold(s, {
      reason: 'findings-over-limit', where: READ, checked: 'the outside defects of this pass against the filing limit, before any was filed',
      found: [`the reviewer reported ${due} outside defects to file; the limit is ${findings.MAX_NEW_FILINGS} a pass, so none was filed`],
    });
  }
  for (const f of doc.findings) {
    if (f.state !== 'filing') continue;
    // two outside defects at one path:line are one issue
    const twin = doc.findings.find((o) => o !== f && findings.isFiled(o.state) && findings.sameWhere(o.where, f.where, place));
    if (twin) f.state = twin.state;
    else {
      const filed = findings.fileFinding({ github: s.github, slug: s.slug, number: s.number, finding: f, scrub: s.scrub, workDir: s.workDir });
      if (!filed.ok) return waitSetup(s, `an outside defect could not be filed: ${filed.detail}`, READ);
      f.state = `filed #${filed.number}`;
    }
    findings.writeFindings(s.itemDir, doc);
  }
  // a fix read's notes are left as is, never made tasks again (#7024)
  if (fixNote) return fixRouted(s, cp, doc, fixNote);
  if (findings.openFindings(doc).length > 0) {
    // Review checked the open size before it launched, but this pass's new open findings are merged in since: the next
    // Build would be handed them all, so the limit is asked again here and never cut (AC5).
    const size = findings.openSize(doc);
    const limit = readStep(s.proc).material.finding;
    if (size > limit) return findingsOver(s, size, limit);
    // the medium route's change read (#7024): each open note becomes a task of its own; a restart goes on with the notes sent so far
    if (cp.route === 'medium' && (!cp.reviewFix || cp.reviewFix.sent < cp.reviewFix.notes.length)) return noteTrips(s, cp, doc);
    ensureCopy(s, cp);
    return tripBack(s, cp, { reason: 'finding', where: READ, tryNo: cp.last.try, startTree: workspace.headTree(at(s)), material: () => ({ ...materialOf(s, cp), finding: findings.findingMaterial(doc) }), added: [] });
  }
  // routed with none open: Merge's `open` comes next (checkpoint.phaseOf), in this run
  put(s, { reviewed: true });
  s.say(`${stepColumn(READ)}passed`);
  return null;
}

// The open notes of the medium route's change read made tasks (#7024): each appended to plan.json by code (review-notes.js
// noteTask) and sent back as one trip of the item, with its own sent-back event. All or nothing: when the item's trips and the
// notes would pass limits.medium.tripsPerItem, no note makes a task and the item is held with today's third-trip hold, cause
// `finding`. In order, so a restart at any point goes on where it stopped: (1) reviewFix names the notes and their task numbers,
// none sent; (2) plan.json gains the note tasks unless it already ends with them; (3) one move a note from `sent`, each counting
// one trip, the last also making the first note's task current (its material on disk before that move, as a trip's) and
// spending the change read (reviewReads.change). Later note tasks become current in taskPhase.
async function noteTrips(s, cp, doc) {
  const { tripsPerItem } = s.proc.limits.medium;
  let plan = writtenPlan(s);
  if (!cp.reviewFix) {
    const open = findings.openFindings(doc);
    const over = notesHold(open.length, checkpoint.tasksOf(cp).itemTrips, tripsPerItem);
    if (over) return hold(s, { reason: 'third-trip-back', where: READ, cause: 'finding', found: [over.found], checked: over.checked });
    put(s, { reviewFix: { base: cp.commit, notes: open.map((f, i) => ({ id: f.id, n: plan.tasks.length + 1 + i })), sent: 0 } });
    cp = checkpoint.readCheckpoint(s.itemDir);
  }
  const fix = cp.reviewFix;
  const first = fix.notes[0].n;
  const last = fix.notes[fix.notes.length - 1].n;
  if (plan.tasks.length === first - 1) {
    const tasks = [...plan.tasks];
    // a note's files pass the door a planner's task passes at the plan check (door.js's pathReason, the admitted card, the release)
    const door = { pathReason, card: admittedForPlan(s).projectCard, release: s.deps.release || loadRelease({ process: s.proc }) };
    for (const note of fix.notes) {
      const f = ((doc && doc.findings) || []).find((x) => x.id === note.id);
      if (!f) throw checkpoint.named('CHECKPOINT_INVALID', `review note ${note.id} is not in findings.json`);
      const task = noteTask(f, { ...plan, tasks }, { workDir: s.workDir, built: checkpoint.tasksOf(cp).built, scrub: s.scrub, ...door });
      if (task.n !== note.n) throw checkpoint.named('CHECKPOINT_INVALID', `review note ${note.id} would be task ${task.n}, not ${note.n}`);
      tasks.push(task);
    }
    // the note tasks' titles are the reviewer's words, which leave the machine on the acceptance comment: scrubbed as every plan write is
    planMod.writePlan(s.itemDir, planMod.scrubPlan({ ...plan, tasks }, s.scrub));
    plan = writtenPlan(s);
  } else if (plan.tasks.length !== last) {
    throw checkpoint.named('CHECKPOINT_INVALID', `plan.json holds ${plan.tasks.length} tasks; the review notes' tasks are ${first} to ${last}`);
  }
  const of = plan.tasks.length;
  for (let i = fix.sent; i < fix.notes.length; i += 1) {
    const now = checkpoint.readCheckpoint(s.itemDir);
    const tasks = checkpoint.tasksOf(now);
    const note = fix.notes[i];
    const itemTrips = tasks.itemTrips + 1;
    const trips = { ...tasks.trips, [note.n]: 0 };
    const event = { kind: 'sent-back', ...READ, try: now.last.try, to: TASK.station, reason: 'finding', task: { n: note.n, of } };
    if (i < fix.notes.length - 1) mv(s, { tasks: { ...tasks, itemTrips, trips }, reviewFix: { ...now.reviewFix, sent: i + 1 } }, event);
    else {
      const head = fix.notes[0];
      const from = now.commit || now.base;
      let startTree;
      try {
        checkpoint.writeMaterial(s.itemDir, { ...baseMaterial(s), finding: noteFinding(doc, head.id) });
        startTree = workspace.headTree(at(s));
      } catch (err) {
        put(s, { engine: null });
        throw new SetupFault(`the review note's task could not be prepared: ${messageOf(err)}`, READ);
      }
      mv(s, {
        visit: (now.visit || 1) + 1, ends: [], restarts: {}, last: { ...TASK, try: 0 }, tasks: { ...ownTasks(tasks), itemTrips, trips, current: head.n, from },
        startTree, startCard: null, worker: null, engine: null, reviewReads: { change: 1, fix: (now.reviewReads && now.reviewReads.fix) || 0 },
        reviewFix: { ...withNote(now.reviewFix, head.id, { start: from }), sent: i + 1 }, ...(now.tested ? { tested: false } : {}), ...(now.reviewed ? { reviewed: false } : {}),
      }, event);
    }
    s.say(`${stepColumn(READ)}finding → task ${note.n} of ${of}, a review note made a task (trip ${itemTrips} of ${tripsPerItem} for the item)`);
  }
  return null;
}

// ---- resuming ----

// The dead engine's worker step or Test: kill what is recorded, sweep the leftovers, close the tally, one interrupted
// event, one more on the count, and repeat that step. -> null to go on, else a result.
async function recoverRestart(s, cp) {
  const isTest = !cp.worker;
  const where = isTest ? AFFECTED : ({ [keyOf(READ)]: READ, [keyOf(PLAN_WRITE)]: PLAN_WRITE, [keyOf(PLAN_SPLIT)]: PLAN_SPLIT, [keyOf(TASK)]: TASK })[cp.worker.step] || IMPLEMENT;
  const key = keyOf(where);
  const held = await accountFor(s, cp, where, { all: true });
  if (held) return held;
  const block = cp.worker && typeof cp.worker.tally === 'string' ? tallyBlock(s, cp.worker.tally, { outcome: 'interrupted', reason: 'engine-restart' }) : null;
  if (where === PLAN_SPLIT && typeof cp.splitFrom === 'string' && planMod.planSha(s.itemDir) !== cp.splitFrom) return finishSplit(s, cp, block);
  const count = ((cp.restarts || {})[key] || 0) + 1;
  // the event carries the account the dead worker ran under: the step's picked one, kept on its worker record
  mv(s, { worker: null, engine: null, restarts: { ...cp.restarts, [key]: count } }, { kind: 'interrupted', ...where, try: isTest ? 1 : (cp.worker.try || cp.ends.length + 1), reason: 'engine-restart', ...(block ? { worker: block } : {}), ...(cp.worker && cp.worker.account ? { account: cp.worker.account } : {}) });
  if (count >= 2) {
    put(s, { restarts: without(checkpoint.readCheckpoint(s.itemDir).restarts, [key]) });
    return { ...faulted(s, 'restarts', `${s.where}: a second restart in ${stepWord(where)}; the engine pauses itself, the item stays at its checkpoint, and the first run after \`engine resume\` tries the step again`, { stop: true }), item: s.where, step: stepWord(where), outputs: s.outDir };
  }
  s.say(`${stepColumn(where)}the engine was stopped here; the step starts again, no try and no trip counted`);
  return null;
}

// A kill between judgeSplit's plan write and its closing move (#7022): plan.json is no longer the plan the split began on
// (splitFrom), so the split passed and only its move was lost. That move is made now, as the split's own closing move would
// have been (one split used, splitting and splitFrom cleared, its restart count dropped, the worker's tokens on its finished
// event), and the split is never run again on the plan it already changed. A worker whose tally cannot be read closes with an
// interrupted event and no block, as recoverRestart's own does.
function finishSplit(s, cp, block) {
  const tryNo = cp.worker.try || cp.ends.length + 1;
  const tasks = writtenPlan(s).tasks.length;
  const account = cp.worker.account ? { account: cp.worker.account } : {};
  // judgeSplit drops splitRefused after the plan write, so a kill between the two leaves it: the passed split drops it here
  dropMaterial(s, ['splitRefused', 'work-left']);
  const event = block
    ? { kind: 'finished', ...PLAN_SPLIT, try: tryNo, outcome: 'passed', tasks, worker: block, ...account }
    : { kind: 'interrupted', ...PLAN_SPLIT, try: tryNo, reason: 'engine-restart', ...account };
  mv(s, {
    worker: null, engine: null, splits: (cp.splits || 0) + 1, splitting: undefined, splitFrom: undefined,
    last: { ...PLAN_SPLIT, try: tryNo }, restarts: without(cp.restarts, [keyOf(PLAN_SPLIT), 'silences']),
  }, event);
  s.say(`${stepColumn(PLAN_SPLIT)}the split passed before the engine was stopped; its move is finished, the split is not run again`);
  return null;
}

async function resumePrelude(s) {
  const { checkpoint: replayed } = checkpoint.replayPending({ dir: s.dir, itemDir: s.itemDir, now: s.ctx.now, account: s.account });
  // a deputy call a restart cut off is ended first (#6815), before the item's hold is read and before recoverRestart
  const resumed = replayed.deputyCall && replayed.deputyCall.step === 'calling' ? await deputy.resume(s, replayed) : null;
  if (resumed) return resumed;
  const cp = checkpoint.readCheckpoint(s.itemDir);
  if (cp.held || cp.reviewed || !cp.engine) return null;
  const kind = isRestart(cp, { pid: s.pid, bootId: s.bootId, alive: s.alive });
  if (kind === 'live') return faulted(s, 'engine-running', `${s.where}: another engine process (pid ${cp.engine.pid}) is working on it; nothing was changed`);
  return kind ? recoverRestart(s, cp) : null;
}

// ---- the loop ----

// The answer words carried out at Accept while a base fails (#7000): the pending question's own read (Accept offers accept, change and take-out; only accept is read); a window, a take-out and a question not yet asked wait
const acceptOnly = (cp) => (merge.phaseOfMerge(cp) === 'accept' && cp.question && !cp.takeOut && !cp.verdict ? ['accept'] : null);

async function drive(s) {
  for (;;) {
    s.picked = null; // the account picked for this step, set by a Build or Review step once its pick has passed (failure reads it)
    if (await stopped(s.signal)) return interruptedEnd(s);
    if (s.deps.between) s.deps.between();
    const cp = checkpoint.readCheckpoint(s.itemDir);
    // the pause first, then the grant and an unfinished end (engine.js beforeStep -> grantStep), before anything is written
    const gate = s.deps.beforeStep ? await s.deps.beforeStep(s, cp) : null;
    if (gate) return { ...gate, taken: true };
    // a failing base (#7000): no step, no comment and no event; only a stop on a held item, and an accept at Accept, are carried out (a stop at Accept stays unread)
    let failing = null;
    try { failing = baseState.failingOf(s.dir, s.slug, { say: s.say }); } catch (err) {
      // a state that cannot be read blocks no item: the read error is said once, and a printer that fails on it is not a fault of the item
      if (!s.failingReadSaid) {
        s.failingReadSaid = true;
        try { s.say(`the repository's failing base could not be read: ${collapse(s.sayScrub(err.message), 200)}`); } catch { /* the printer is what failed */ }
      }
    }
    if (failing) {
      const only = cp.held ? ['stop'] : acceptOnly(cp);
      if (only) {
        const out = cp.held ? await answers.carry(s, cp, { tripBack, materialOf, only }) : await merge.runMerge(s, cp, { phase: 'accept', tripBack, materialOf, only });
        if (out === null) continue;
        if (['stopped', 'merged', 'accepted'].includes(out.end)) endWaits(s, 'setup');
        return { ...out, taken: true };
      }
      const text = `waits for the failing base of ${s.slug}: see engine status`;
      if (!s.deps.quietWaits) s.say(`waiting (setup): ${text}`);
      return { end: 'waiting', reason: 'setup', cause: 'base-failed', text, taken: true };
    }
    // the deputy's answer a kill cut off before it was carried out, or its refused question not yet posted (#6815): gone on
    // with from the recorded step, after the pause and the grant were asked, as a maintainer's answer is carried after them
    if (deputy.unfinished(cp)) {
      const out = await deputy.resume(s, cp);
      // the item moved past a fault of the setup (a comment post that failed), or ended: its setup wait ends, as a phase's does
      if (!out || ['held', 'merged', 'stopped', 'accepted'].includes(out.end)) endWaits(s, 'setup');
      if (out) return { ...out, taken: true };
      continue;
    }
    // a question posted by a hold whose move a kill cut off, and no hold now: withdrawn in one line
    if (cp.asking && !cp.held) { withdrawAsking(s, cp); continue; }
    // an end without a merge that did not finish (a failed release keeps the folder and `ending`): it is repeated, not held;
    // grantStep does it for a caller with a gate, so this is for one whose deps have no beforeStep
    if (cp.ending) return { ...endBegun(s, cp.ending.reason), taken: true };
    // a held item: its answers and the hand actions on it are carried out (answers.js); none, and it is said and left as it is
    if (cp.held) {
      const carried = await answers.carry(s, cp, { tripBack, materialOf });
      if (carried === null) continue;
      if (['stopped', 'merged'].includes(carried.end)) endWaits(s, 'setup');
      return { ...carried, taken: true };
    }
    // a change answer whose `decided` event a kill took after its trip back (a question kept on a visit's start, Build's or,
    // for a hold at the plan station, plan · write or plan · split, the plan visit's: planAgain always leaves plan · write try 0): written now
    if (cp.question && cp.last.try === 0 && [IMPLEMENT, PLAN_WRITE, TASK].some((w) => keyOf(cp.last) === keyOf(w))) { answers.finishDecided(s, cp); continue; }
    // an /answer posted after the question was answered draws one already-answered reply; not in the window after an
    // acceptance, where Accept reads the answers itself (#6810)
    if (cp.lastAnswer && !cp.question && !cp.afterAccept) answers.lateAnswers(s, cp);
    const mergePhase = merge.phaseOfMerge(cp);
    // an admin's merge or close by hand, before every merge step up to land
    if (['open', 'ci', 'facts', 'land'].includes(mergePhase)) {
      const hand = answers.handAction(s, cp);
      if (hand.taken && hand.out === null) continue;
      if (hand.taken) { endWaits(s, 'setup'); return { ...hand.out, taken: true }; }
    }
    const phase = phaseOf(cp);
    // the item leaves Build: its visit's package folders are closed (a trip back starts a new visit, which installs again); a
    // task visit's as an implement visit's, at its checks (#7023)
    if (mergePhase || !['implement', 'task'].includes(phase)) closeBuildPackages(s);
    let out = null;
    if (mergePhase) out = await merge.runMerge(s, cp, { phase: mergePhase, tripBack, materialOf });
    else if (phase === 'workspace') out = await workspacePhase(s, cp);
    else if (phase === 'plan') out = await planPhase(s, cp);
    else if (phase === 'plan-check') out = planCheckPhase(s, cp);
    else if (phase === 'split') out = await splitPhase(s, cp);
    else if (phase === 'implement') out = await implementPhase(s, cp);
    else if (phase === 'checks') out = await checksPhase(s, cp);
    else if (phase === 'test') out = await testPhase(s, cp);
    else if (phase === 'review') out = await reviewPhase(s, cp);
    else if (phase === 'route') out = await routePhase(s, cp);
    else if (phase === 'task') out = await taskPhase(s, cp);
    else if (phase === 'task-checks') out = await checksPhase(s, cp);
    else if (phase === 'task-test' || phase === 'whole-test') out = await testPhase(s, cp);
    else {
      out = { end: 'faulted', reason: 'checkpoint', text: `${s.where}: its checkpoint's last step ${collapse(`${cp.last.station} · ${cp.last.step}`)} is not one this engine knows` };
    }
    if (!out || ['held', 'merged', 'stopped', 'accepted'].includes(out.end)) endWaits(s, 'setup'); // the item moved past the fault, or ended (accepted: the stand-in's or the maintainer's accept); a wait or a fault leaves the setup wait open
    if (out) return { ...out, taken: true };
  }
}

function hasCheckpoint(s) {
  try { return checkpoint.readCheckpoint(s.itemDir) !== null; } catch { return true; }
}

// A throw is one line and a result, never an unhandled rejection. A fault of the setup (a git or credential failure, a file
// of the repository that is not there) waits at the checkpoint; a failed read of GitHub changes nothing. A stop of the
// engine wins over each: what failed may have been stopped with it.
async function failure(s, err) {
  if (await stopped(s.signal)) return interruptedEnd(s, hasCheckpoint(s));
  const text = collapse(s.scrub(faultText(err)), 300);
  const name = err && err.name;
  if (name === 'CheckpointError') return { ...faulted(s, 'checkpoint-damaged', `its checkpoint is damaged (${text}); nothing was changed`), taken: true };
  if (err instanceof SetupFault || name === 'WorkspaceError' || name === 'NoCredentialError') {
    const taken = hasCheckpoint(s); // before the claim there is none: the item keeps its place among the named ones
    // a credential wait carries its cause and the agent's word, and keeps the failed token's expiry (never the token):
    // credentialHold reads it to know when another token has come
    let opts = {};
    if (name === 'NoCredentialError') {
      opts = { cause: 'credential', agent: err.agent, record: err.failedExpiresAt ? { failedExpiresAt: err.failedExpiresAt } : {} };
    } else if (err instanceof SetupFault && err.suffix) {
      opts = { suffix: err.suffix };
    }
    // thrown after this step's pick: the wait is inside the picked step and names its account (#6556)
    if (s.picked) opts = { ...opts, account: s.picked };
    // unscrubbed on purpose, not `text`: waitFor scrubs the event itself and prints the real path for the person (#6392)
    try { return { ...await waitSetup(s, faultText(err), err.where, opts), taken }; } catch (inner) { return { ...faulted(s, 'setup', collapse(inner.message)), taken }; }
  }
  const github = name === 'GithubError';
  return { ...faulted(s, github ? 'github' : 'error', `${github ? 'GitHub could not be read' : 'stopped'}: ${text}; nothing was changed`), taken: false };
}

// An item waiting for a credential with the hub chosen is not tried again while the token file has nothing new: no token
// that can be used, or the one whose expiry failed. It reads no GitHub; its line is the wait's own text. A wait whose event a
// kill kept from the log (recorded, not appended) has it appended here, by its key, as startWait's repair would have done.
// -> a result | null (the keychain, no credential wait, or another token: go on).
function credentialHold(s) {
  if (identity.read(s.dir).source !== 'hub') return null;
  const scope = scopeOf(s, 'setup');
  const entry = events.readWaiting(s.dir)[scope];
  if (!entry || !entry.event || entry.event.cause !== 'credential') return null;
  const r = identity.tokenFor(s.dir, { host: s.github.host || 'github.com', slug: s.slug, now: s.ctx.now });
  if (!r.none && r.expiresAt !== entry.failedExpiresAt) return null;
  const healed = entry.appended ? false : events.startWait({ dir: s.dir, scope, event: entry.event, now: s.ctx.now, account: s.account }).healed;
  const { text } = entry.event;
  // the line's form (engine-output-path-scrubbing): the event hides the engine folder, the person gets its real path
  if (healed || !s.deps.quietWaits) s.say(`waiting (setup): ${s.sayScrub(text.split('<engine folder>').join(s.dir))}`);
  return { end: 'waiting', reason: 'setup', cause: 'credential', text, taken: hasCheckpoint(s) };
}

// ctx: { github, slug, number, dir, account, runId, now, mode, process, machine (its name), machineId (lock.js), policy (a test seam: absent, the policy is read from main),
// brief and needsBrief (test seams: a task visit's briefs in place of the shipped ones, as build.js runBuild's ctx takes them) }
// deps: { exec, print, pid, bootId, alive, settingsDir, launchWorker, runTestCommand, runInstallCommand, openPackages, workerDeps, claimIssue, between, beforeStep, onTaken, ... }
//    `beforeStep(s, cp)` is asked before every step of the loop: a result it returns ends the run with that result (end 'paused').
// -> { end: 'merged' | 'held' | 'waiting' | 'interrupted' | 'faulted' | 'refused' | 'stopped' | 'accepted', reason, text, taken, stop?, before? };
//    `stop` is true when the fault is the setup's and ends the engine's run, not only the item's; `before` when the item was
//    held already, or waiting at Accept for an answer.
//    The types also include 'paused' (the pause file is there) and 'stopped' (its grant was removed: end.js).
async function runItem({ ctx, deps, signal }) {
  let s;
  try { s = makeState({ ctx, deps, signal }); } catch (err) {
    // a saved name no item folder can have (a hand-over request's, say): said once, and taken, so it stops nothing else
    const text = `${collapse(`${ctx.slug}#${ctx.number}`, 100)}: ${collapse(messageOf(err), 160)}; it cannot be worked`;
    if (deps.print) deps.print(text);
    return { end: 'faulted', reason: 'item', text, taken: true };
  }
  // what a carry outside this file needs of it (deputy.js never requires this file): the trip back, the material, the sweep
  // before a launch, and a tally's block, read when closed, or closed with `end` first (a call a restart cut off)
  s.trips = { tripBack, materialOf, accountFor, tallyBlock: (tally, end) => (end ? tallyBlock(s, tally, end) : closedTallyBlock(s, tally)) };
  try {
    const waiting = credentialHold(s);
    if (waiting) return waiting;
    const cp = checkpoint.readCheckpoint(s.itemDir);
    if (cp !== null && cp.item !== s.where) {
      return { ...faulted(s, 'other-item', `${s.where}: its folder holds the checkpoint of ${collapse(cp.item, 100)}; it was left as it is`), taken: false };
    }
    const out = cp === null ? await admitPath(s) : await resumePrelude(s);
    if (out) return cp === null ? out : { ...out, taken: true };
    return await drive(s);
  } catch (err) {
    return failure(s, err);
  } finally {
    closeBuildPackages(s); // the Build visit's package folders live only in this run's memory
  }
}

module.exports = { runItem, grantStep, credentialHold, sweepLeftovers, isRestart, phaseOf };
