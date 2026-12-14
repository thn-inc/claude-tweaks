'use strict';
// The Merge station (#6386, storyboard 8): five code steps, read from the checkpoint's `last` like every other step.
//   last review·read, routed (`reviewed`)             -> open      the engine's pull request, ready, never a draft
//   last merge·open                                      -> ci        wait for the run the pull request started (none starts for a conflict: that is the conflict trip, and its repeat)
//   last merge·ci                                        -> facts     the six facts, against the card on the default branch now
//   last merge·facts                                     -> land      squash merge, pinned to the commit CI ran and facts checked
//   last merge·land                                      -> clean-up  the working copy, the branch, the claim
//   last merge·clean-up                                  -> accept    (the acceptance part goes on from here)
// Before each of the first four steps the build grant is read (buildGrantOf, the admin test for labels): an item whose
// counted `auto:build` state is off ends without a merge (end.js). Clean-up and Accept come after the merge, and so does a land whose pull request is merged already, so a
// removed grant ends nothing there.
//
// The pull request. It is opened when the item reaches Merge, kept open while the item is held here, and closed whenever
// the item leaves Merge without landing (a red CI run, a conflict); a new one is opened on the next pass. Nothing is pushed
// while it is open, so CI runs once per pass through Merge.
//
// The merge. `land` is the only caller of squashMerge, it runs only after a `merge · facts` move recorded all six facts
// passing, and it pins the merge to the checkpoint's commit: the commit CI ran on and the facts step read as the pull
// request's head (the CI fact fails when the head is another commit). A head that moved since is never merged: land sends
// the item back to the facts step without a merge call, and GitHub's own 409 for a head that moves during the call does
// the same.
//
// Text. Every line this file prints or writes passes s.scrub; a path or a log is collapsed first.
const path = require('node:path');
const checkpoint = require('./checkpoint');
const shapes = require('./shapes');
const pulls = require('./pulls');
const facts = require('./facts');
const files = require('./files');
const orderClose = require('./order-close');
const pathGlobs = require('./paths');
const end = require('./end');
const workspace = require('./workspace');
const admitMod = require('./admit');
const { releaseClaim } = require('./claim');
const { MAX_AGE_MS } = require('./allowance');
const { FINDINGS_FILE } = require('./findings');
const { ensureCopy } = require('./step-start');
const { buildGrantOf, at, commitMessage, stopped, interruptedEnd, mv, put, waitFor, waitSetup, hold, closePullIfOpen, SetupFault } = require('./item-state');

const { OPEN, CI, FACTS, LAND, CLEAN_UP } = shapes.STEPS;
// The holds the facts step raises, in the order the first failing one names the question.
const HOLD_FACTS = [['no guarded file', 'guarded-file'], ['no screen path', 'screen-path'], ['granted to merge', 'no-merge-grant']];
// The facts that are not a question: failing, they are a fault of the setup (CI was green at the ci step; Review passed).
const SETUP_FACTS = ['CI green', 'no serious finding open'];
const NAME_WIDTH = 24;

const word = (where) => `${where.station} · ${where.step}`;
const sha7 = (sha) => String(sha || '').slice(0, 7);

const MERGE_PHASES = Object.freeze(['open', 'ci', 'facts', 'land', 'clean-up', 'accept']);

// The Merge phase checkpoint.phaseOf reads from `last` (a routed Review pass, `reviewed`, is `open`), or null before Merge.
function phaseOfMerge(cp) {
  if (!cp || !cp.last) return null;
  const phase = checkpoint.phaseOf(cp);
  return MERGE_PHASES.includes(phase) ? phase : null;
}

// A Review pass routed with no finding open: Merge's `open` comes next.
const mergeReady = (cp) => phaseOfMerge(cp) === 'open';

// At a Merge step still to run (not yet waiting at Accept): the item is being worked, tested or not.
const atMerge = (cp) => !['accept', null].includes(phaseOfMerge(cp));

const outputMax = (s) => s.proc.worker.commandOutput;
const say = (s, text) => s.say(s.scrub(text));
// The pull request's title, and the squash commit's: Build's commit subject, scrubbed.
const titleOf = (s) => s.scrub(commitMessage(s));
const finished = (s, where, began) => ({ kind: 'finished', ...where, try: 1, outcome: 'passed', ms: Math.max(0, s.now() - began) });

// ---- open ----

// The default branch's head is recorded before the pull request is opened: a kill between the open and its move finds the
// pull request open and keeps the head its CI ran against (a later head would hide a move of main from the merge answer).
function openStep(s, cp) {
  const began = s.now();
  const baseRef = s.github.defaultBranch(s.slug);
  let { ciOnMain } = cp;
  if (typeof ciOnMain !== 'string') {
    ciOnMain = pulls.branchHead(s.github, s.slug, baseRef);
    put(s, { ciOnMain });
  }
  let pr = pulls.findOpenPull(s.github, s.slug, cp.branch);
  const reused = pr !== null;
  if (!pr) {
    const body = s.scrub(`Closes #${s.number}.\n\nOpened by the engine at Merge; its diff is the change and its tests.`);
    const made = pulls.openPull(s.github, s.slug, { branch: cp.branch, base: baseRef, title: titleOf(s), body });
    if (!made.ok) throw new SetupFault(`the pull request could not be opened: ${made.detail}`, OPEN);
    pr = made;
  }
  mv(s, { pr: pr.number, ciOnMain, allowed: cp.allowed || null, last: { ...OPEN, try: 1 } }, finished(s, OPEN, began));
  say(s, `${word(OPEN)}         pull request #${pr.number} ${reused ? 'open already' : 'opened'} from ${cp.branch}`);
  return null;
}

// ---- ci ----

const { latest, PUSH_WAIT } = facts; // shared with a take-out's revert (take-out.js), which does not load this file

// ci and facts read the pull request first. A closed one is the engine's own close whose trip back a kill interrupted
// (an admin's close or merge by hand is read as an answer before this, answers.handAction): ci repeats a red verdict's
// trip, or finishes the conflict trip when it has no run (a conflict starts none), and facts finishes the conflict trip;
// none closes it again. A pull request merged, or closed by anyone but the
// engine, that was not an admin's hand action is a fault of the setup naming it: never a trip, never an endless wait.
function closedByOther(s, cp, pr) {
  if (pr.state === 'open') return null;
  if (pr.merged) return `pull request #${cp.pr} was merged, not by the engine and not by an account with admin rights; the engine does not go on from it`;
  const closed = pulls.lastClosed(pulls.issueEvents(s.github, s.slug, cp.pr));
  if (closed && closed.actor && pulls.isEngine(s.github, s.slug, closed.actor.login)) return null;
  return `pull request #${cp.pr} was closed, not by the engine and not by an account with admin rights; the engine does not go on from it`;
}

// The card workflow's runs of the item's commit: what the CI and facts steps read, and what a run-again at CI records as seen.
const commitRuns = (s, cp, workflow) => pulls.runsFor(s.github, s.slug, { workflow, headSha: cp.commit });
// A run-again at CI records the ids of this commit's runs (`ciSeen`) before its new pull request opens; both steps leave them
// out through unseenRuns (never a time comparison).
function seenRuns(s, cp) {
  const { ci } = checkpoint.readAdmit(s.itemDir).projectCard;
  return { commit: cp.commit, runs: commitRuns(s, cp, ci.workflow).map((r) => r.id) };
}
const unseenRuns = (cp, runs) => {
  const seen = cp.ciSeen && cp.ciSeen.commit === cp.commit ? cp.ciSeen.runs : [];
  return runs.filter((r) => !seen.includes(r.id));
};

async function ciStep(s, cp, { tripBack, materialOf }) {
  const began = s.now();
  const pr = pulls.pull(s.github, s.slug, cp.pr);
  const other = closedByOther(s, cp, pr);
  if (other) return waitSetup(s, other, CI);
  const { ci } = checkpoint.readAdmit(s.itemDir).projectCard;
  const runs = commitRuns(s, cp, ci.workflow);
  // A run started by a push is a fault of the setup, not a wait: the engine reads only the run its pull request started
  // (the card's `starts-on: pull-request`), and a workflow that starts on every push is the repository's to change, which
  // no Build worker can mend (spec Non-Goals: no change to any workflow file).
  if (runs.some((r) => r.event === 'push')) {
    if (await stopped(s.signal)) return interruptedEnd(s);
    return waitFor(s, 'setup', PUSH_WAIT, { scope: 'repo' });
  }
  const run = latest(unseenRuns(cp, runs).filter((r) => r.event === 'pull_request'));
  if (!run) {
    // GitHub starts no pull_request run for a pull request that conflicts with its base: a conflict is the conflict trip
    // facts takes, not a missing run (a mergeability GitHub has not worked out yet waits as before). A closed pull request
    // with no run is the engine's own close whose trip a kill interrupted (closedByOther sent every other close away, and a
    // red verdict's trip still has its red run): GitHub reports no mergeability for it, so it is finished here.
    if (pr.mergeable === false || pr.state === 'closed') {
      const paths = pulls.pullFiles(s.github, s.slug, cp.pr).map((f) => f.path);
      return conflictTrip(s, cp, { files: paths, where: CI, tripBack, materialOf });
    }
    // The no-run grace is MAX_AGE_MS, the allowance file's ten minutes (spec: "The ten minutes are a constant in the module
    // that holds the allowance file's ten minutes"): one constant, not a second ten in this file.
    const opened = Date.parse(pr.createdAt);
    if (Number.isFinite(opened) && s.now() - opened >= MAX_AGE_MS) {
      if (await stopped(s.signal)) return interruptedEnd(s);
      waitFor(s, 'setup', `the card's workflow started no run for pull request #${cp.pr}`, { scope: 'repo' });
      return hold(s, {
        reason: 'no-ci-run', where: CI, pr: { number: cp.pr, open: pr.state === 'open' },
        found: [`no run of ${files.collapse(ci.workflow, 100)} for pull request #${cp.pr}, ${Math.floor(MAX_AGE_MS / 60000)} minutes after it was opened`],
        checked: 'the card\'s workflow started no run for this pull request',
      });
    }
    const text = `waiting for the CI run of pull request #${cp.pr}`;
    say(s, `${word(CI)}           ${text}`);
    return { end: 'waiting', reason: 'ci', text };
  }
  const jobs = run.status === 'completed' ? pulls.jobsOf(s.github, s.slug, run.id) : [];
  const verdict = facts.ciVerdict({ run, jobs, job: ci.job });
  if (verdict.state === 'pending') {
    const text = `CI run ${run.id} of pull request #${cp.pr} has not finished`;
    say(s, `${word(CI)}           ${text}`);
    return { end: 'waiting', reason: 'ci', text };
  }
  if (verdict.state === 'green') {
    mv(s, { last: { ...CI, try: 1 } }, finished(s, CI, began));
    say(s, `${word(CI)}           run ${run.id} green`);
    return null;
  }
  const failing = verdict.failing;
  const log = failing && Number.isInteger(failing.id) ? pulls.jobLog(s.github, s.slug, failing.id, outputMax(s)) : '';
  const output = log || `run ${run.id}: ${failing ? `job ${failing.name} ${failing.conclusion || 'did not succeed'}` : `job ${ci.job} did not succeed`}`;
  if (pr.state === 'open') closePullIfOpen(s, cp.pr, CI);
  ensureCopy(s, cp);
  const startTree = workspace.headTree(at(s));
  return tripBack(s, cp, {
    reason: 'ci-red', where: CI, tryNo: 1, startTree, added: [],
    material: () => ({ ...materialOf(s, cp), 'failing-output': output }),
    patch: { pr: null, ciOnMain: null, allowed: null },
  });
}

// ---- facts ----

function cardNow(s) {
  const file = s.github.fileAtMain(s.slug, admitMod.CARD_PATH);
  if (file === null) return { bad: `the project card is not on the default branch any more (${admitMod.CARD_PATH})` };
  let card;
  try { card = shapes.parseProjectCard(file.text); } catch (err) { return { bad: `the project card does not parse (${files.collapse(err.message, 120)})` }; }
  const verdict = shapes.validateProjectCard(card);
  if (!verdict.ok) return { bad: `the project card is not valid (${files.collapse(verdict.errors.join('; '), 200)})` };
  return { card };
}

// The reviewer's reading of the change, when the findings file holds one: shown in a question, never a check.
function readingOf(s) {
  try {
    const doc = JSON.parse(files.readText(path.join(s.itemDir, FINDINGS_FILE)));
    return doc && doc.readings && typeof doc.readings.asked === 'string' ? files.collapse(doc.readings.asked, 400) : null;
  } catch { return null; }
}

function printFacts(s, rows) {
  if (!s.deps.print) return;
  for (const r of rows) {
    const line = `${r.name.padEnd(NAME_WIDTH)}${(r.ok ? 'yes' : 'no').padEnd(3)}   (${r.detail})`;
    s.deps.print(files.printable(s.scrub(`#${s.number}  ${line}`)));
  }
}

async function factsStep(s, cp, labels, { tripBack, materialOf }) {
  const began = s.now();
  const pr = pulls.pull(s.github, s.slug, cp.pr);
  const other = closedByOther(s, cp, pr);
  if (other) return waitSetup(s, other, FACTS);
  if (pr.state === 'closed') {
    // only the conflict trip closes the pull request here: a kill before its move left it closed, so it is finished
    const paths = pulls.pullFiles(s.github, s.slug, cp.pr).map((f) => f.path);
    return conflictTrip(s, cp, { files: paths, where: FACTS, tripBack, materialOf });
  }
  // a conflict GitHub has not worked out yet needs only the pull request: waited on before the card and the rest are read
  if (facts.noConflict({ mergeable: pr.mergeable, mergeableState: pr.mergeableState }).unknown) {
    const text = 'GitHub has not worked out whether the pull request conflicts yet';
    say(s, `${word(FACTS)}        ${text}`);
    return { end: 'waiting', reason: 'ci', text };
  }
  const got = cardNow(s);
  if (got.bad) return waitSetup(s, got.bad, FACTS);
  const { card } = got;
  const baseRef = s.github.defaultBranch(s.slug);
  let mainSha = null;
  // the sha is shown, not checked: a failed read leaves it out, but a credential fault is the setup wait
  try { mainSha = pulls.branchHead(s.github, s.slug, baseRef); } catch (err) {
    if (err && err.name === 'NoCredentialError') throw err;
  }
  const diff = pulls.pullFiles(s.github, s.slug, cp.pr);
  const events = pulls.issueEvents(s.github, s.slug, s.number);
  const run = latest(unseenRuns(cp, commitRuns(s, cp, card.ci.workflow)).filter((r) => r.event === 'pull_request'));
  const jobs = run && run.status === 'completed' ? pulls.jobsOf(s.github, s.slug, run.id) : [];
  const rows = facts.check({
    // facts.grant takes no engine login: this wrap keeps the engine's own auto:merge change from counting (criterion 19); admin-labels' isEngine argument does the same for the other readers
    grant: { events, labels, mergeGrantsFrom: card['merge-grants-from'], permissionOf: (login) => (pulls.isEngine(s.github, s.slug, login) ? 'none' : pulls.permissionOf(s.github, s.slug, login)) },
    ci: { run, jobs, job: card.ci.job, headSha: pr.headSha },
    conflict: { mergeable: pr.mergeable, mergeableState: pr.mergeableState },
    files: diff,
    card: { guarded: facts.guardedGlobs(card), screens: card.screens, sha7: mainSha ? sha7(mainSha) : null },
    itemDir: s.itemDir,
    allowed: cp.allowed || null,
  });
  const row = (name) => rows.find((r) => r.name === name);
  printFacts(s, rows);
  if (!row('no conflict with main').ok) {
    return conflictTrip(s, cp, { files: diff.map((f) => f.path), where: FACTS, tripBack, materialOf });
  }
  const broken = SETUP_FACTS.map(row).find((r) => !r.ok);
  if (broken) return waitSetup(s, `the fact "${broken.name}" fails at the facts step: ${broken.detail}`, FACTS);
  const failing = HOLD_FACTS.filter(([name]) => !row(name).ok);
  if (failing.length) {
    const reading = readingOf(s);
    return hold(s, {
      reason: failing[0][1], where: FACTS, atFacts: true, pr: { number: cp.pr, open: pr.state === 'open' },
      found: [...failing.map(([name]) => row(name).detail), `pull request #${cp.pr}, ${pr.merged ? 'merged' : pr.state}`],
      checked: rows.filter((r) => r.ok).map((r) => r.name).join(' · '),
      ...(reading ? { reading } : {}),
      // every hold fact that failed: what a merge answer allows (answers.js), not only the one that names the question, and
      // the guarded and screen parts of the diff the question was asked about: a part that changes since is asked again
      extra: {
        reasons: failing.map(([, reason]) => reason),
        hashes: { 'guarded-file': facts.partHash(diff, facts.guardedGlobs(card)), 'screen-path': facts.partHash(diff, card.screens) },
      },
    });
  }
  mv(s, { last: { ...FACTS, try: 1 } }, finished(s, FACTS, began));
  return null;
}

// ---- the conflict trip ----

// A conflict with the default branch: the pull request is closed, and Build starts again on the next run number's branch
// from the default branch's head, with the earlier change as its material. The old branch is kept. `tripBack` and
// `materialOf` are run-item's (this file does not load run-item); a caller hands over the same two runMerge is handed.
// -> null | a result (the third trip back holds instead).
async function conflictTrip(s, cp, { files: conflicted, where, tripBack, materialOf }) {
  closePullIfOpen(s, cp.pr, where);
  const patch ={ pr: null, ciOnMain: null, allowed: null };
  // the medium route counts a conflict on the item's task trips (run-item.js taskTrip), never roundTrips
  const atLimit = cp.route === 'medium' ? checkpoint.tasksOf(cp).itemTrips >= s.proc.limits.medium.tripsPerItem : cp.roundTrips >= s.proc.roundTrips;
  if (atLimit) {
    // the trip would hold: nothing is made for a Build that does not run
    return tripBack(s, cp, { reason: 'conflict', where, tryNo: 1, startTree: cp.startTree, material: () => materialOf(s, cp), added: [], patch });
  }
  ensureCopy(s, cp);
  const earlier = workspace.diffText({ ...at(s), base: cp.base, commit: cp.commit });
  const intro = `This change conflicts with the default branch in: ${conflicted.map((p) => files.collapse(p, 200)).join(', ')}. Make the same change on the default branch as it is now. The earlier change was:\n`;
  const output = `${intro}${earlier}`.slice(0, outputMax(s));
  const baseRef = s.github.defaultBranch(s.slug);
  const made = workspace.create({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run: workspace.runOf(cp.branch) + 1, baseRef });
  if (made.leftover) say(s, `${made.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  const startTree = workspace.headTree({ exec: s.exec, github: s.github, workDir: made.workDir });
  return tripBack(s, cp, {
    reason: 'conflict', where, tryNo: 1, startTree, added: [],
    material: () => ({ ...materialOf(s, cp), 'failing-output': output }),
    patch: { ...patch, branch: made.branch, base: made.base, commit: made.base, pushed: false },
  });
}

// ---- land ----

// The diff's files that match the card's guarded globs and its screens globs, as the "no guarded file" and "no screen path"
// facts read them (`paths.matching`): what Accept shows, a file a merge answer let through among them. The facts judged this diff (the land step pins the head they judged), and
// a merge answer goes on to land without a facts pass of its own, so the list is read here, not carried from the facts pass.
// Called before the merge call only: afterwards the default branch's card is the one the change itself may have edited.
// Both lists come from one card read and one files read; each is null when the card or the diff cannot be read: Accept then says
// the list was not recorded. A read GitHub fails is said in
// one line naming it; any other throw is a fault of the code and goes on up.
const NOT_RECORDED = Object.freeze({ guarded: null, screens: null });
function touchedOf(s, cp) {
  let what = 'the project card';
  try {
    const got = cardNow(s);
    if (got.bad) return NOT_RECORDED;
    what = `the files of pull request #${cp.pr}`;
    const paths = pulls.pullFiles(s.github, s.slug, cp.pr).map((f) => f.path);
    return { guarded: pathGlobs.matching(paths, facts.guardedGlobs(got.card)), screens: pathGlobs.matching(paths, got.card.screens || []) };
  } catch (err) {
    if (!(err && err.name === 'GithubError')) throw err;
    say(s, `${word(LAND)}         ${what} could not be read (${files.collapse(err.message, 200)}); Accept says the guarded files and screen paths were not recorded`);
    return NOT_RECORDED;
  }
}

async function landStep(s, cp) {
  const began = s.now();
  const pr = pulls.pull(s.github, s.slug, cp.pr);
  let mergeCommit = null;
  // read before the merge call: main then still lacks the change, so the card is the one the facts judged the diff against
  // (after it, a change that edits the card's guarded or screens list would be judged by its own edit), and recorded before it, so a
  // kill between the merge and its move keeps the lists. Merged by hand since the facts step: main holds the change already,
  // so nothing is read, and Accept says the lists were not recorded unless this land recorded them before a call of its own.
  let guardedTouched = Array.isArray(cp.guardedTouched) ? cp.guardedTouched : null;
  let screenTouched = Array.isArray(cp.screenTouched) ? cp.screenTouched : null;
  // who made the squash, for a take-out at Accept: a pull request found merged already is not counted as the engine's, even
  // after a kill between its own merge call and this move (fail closed: a take-out then asks rather than guess)
  let squashedByEngine = false;
  if (pr.merged) mergeCommit = pr.mergeCommit;
  else {
    if (pr.headSha !== cp.commit) {
      say(s, `${word(LAND)}         the head of pull request #${cp.pr} moved since the facts were checked; they are checked again`);
      put(s, { last: { ...CI, try: 1 }, guardedTouched: null, screenTouched: null });
      return null;
    }
    ({ guarded: guardedTouched, screens: screenTouched } = touchedOf(s, cp));
    put(s, { guardedTouched, screenTouched });
    const r = pulls.squashMerge(s.github, s.slug, cp.pr, { sha: cp.commit, title: titleOf(s) });
    if (!r.ok && r.conflict) {
      // GitHub's 409: the head moved during the call. A head that reads the same still is no move: a fault of the setup,
      // never a loop of merge calls.
      if (pulls.pull(s.github, s.slug, cp.pr).headSha === cp.commit) return waitSetup(s, `GitHub did not merge pull request #${cp.pr}: ${r.detail}`, LAND);
      say(s, `${word(LAND)}         the head of pull request #${cp.pr} moved; the facts are checked again`);
      put(s, { last: { ...CI, try: 1 }, guardedTouched: null, screenTouched: null });
      return null;
    }
    if (!r.ok) return waitSetup(s, `GitHub did not merge pull request #${cp.pr}: ${r.detail}`, LAND);
    mergeCommit = r.sha;
    squashedByEngine = true;
  }
  const owed = checkpoint.draftOwed(cp, 'merged'); // a sent draft's outcome: written once, on the land event
  mv(s, { mergeCommit, guardedTouched, screenTouched, squashedByEngine, last: { ...LAND, try: 1 }, ...owed.patch }, { ...finished(s, LAND, began), ...owed.event });
  say(s, `${word(LAND)}         merged as ${sha7(mergeCommit)} (pull request #${cp.pr})`);
  // The look at the part's order (#7027): the move is written, so a kill during it leaves the hourly look to close the order.
  let plan = null;
  try { plan = checkpoint.readAdmit(s.itemDir); } catch { /* a damaged admit plan names no order */ }
  if (plan && plan.order && Number.isInteger(plan.order.number)) {
    orderClose.lookAfterLand({ github: s.github, slug: s.slug, parent: plan.order.number, dir: s.dir, now: s.now, say: (l) => s.say(s.sayScrub(l)) }); // no event beside these lines: the terminal scrubber
  }
  return null;
}

// ---- clean-up ----

// As end.js: clean-up is recorded finished only once the branch is deleted and the claim released. A failed delete or
// release is said, and the step is repeated by the next run before the item counts as waiting at Accept; each part is safe
// to repeat (the working copy may be gone already, a gone branch counts as deleted, a released claim skips the write).
async function cleanUpStep(s, cp) {
  const began = s.now();
  workspace.removeCopy(s.itemDir);
  const left = [];
  const gone = pulls.deleteBranch(s.github, s.slug, cp.branch);
  if (!gone.ok) { say(s, `the branch stays: ${gone.detail}`); left.push(gone.detail); }
  const released = releaseClaim({ github: s.github, slug: s.slug, number: s.number, runId: s.ctx.runId, reason: 'merged', now: s.ctx.now, host: s.machine, machine: s.machineId });
  if (!released.ok) { say(s, `the claim stays: ${released.detail}`); left.push(released.detail); }
  else if (released.labelFailed) say(s, `the claim is released; ${released.labelFailed}`);
  if (left.length) return waitSetup(s, `merged as ${sha7(cp.mergeCommit)}; clean-up is repeated on the next run: ${left.join('; ')}`, CLEAN_UP);
  mv(s, { last: { ...CLEAN_UP, try: 1 } }, finished(s, CLEAN_UP, began));
  const text = s.scrub(`merged as ${sha7(cp.mergeCommit)} (pull request #${cp.pr})`);
  say(s, `${word(CLEAN_UP)}     ${text}; waiting at Accept`);
  return null; // the run goes on into Accept (accept.js) with the same checkpoint
}

// ---- the station ----

// opts: { phase (phaseOfMerge's), tripBack, materialOf } (run-item's), `only` (Accept's answer words while a base fails, #7000). -> null to go on, else the run's result.
async function runMerge(s, cp, { phase, tripBack, materialOf, only = null }) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  if (phase === 'accept') {
    // lazy, though no cycle needs it: neither accept.js nor take-out.js (which accept.js loads) loads this file; the CI
    // bits a take-out shares with Merge live in facts.js
    return require('./accept').runAccept(s, cp, { tripBack, materialOf, only });
  }
  let labels = null;
  // a pull request merged already (a kill between the merge call and its move) is recorded, whatever the labels say now
  const merged = phase === 'land' && pulls.pull(s.github, s.slug, cp.pr).merged;
  if (phase !== 'clean-up' && !merged) {
    labels = s.github.issue(s.slug, s.number).labels || [];
    if (!buildGrantOf(s).on) return end.endFor(s, 'grant-removed');
  }
  if (phase === 'open') return openStep(s, cp);
  if (phase === 'ci') return ciStep(s, cp, { tripBack, materialOf });
  if (phase === 'facts') return factsStep(s, cp, labels, { tripBack, materialOf });
  if (phase === 'land') return landStep(s, cp);
  return cleanUpStep(s, cp);
}

module.exports = { mergeReady, phaseOfMerge, atMerge, runMerge, conflictTrip, seenRuns };
