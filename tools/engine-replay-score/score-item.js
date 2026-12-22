'use strict';
// Scores one replay item. In a throwaway clone of this checkout that holds the item's base commit and its history and
// nothing later (no remote, no other ref: the item's merged answer is not in it), at that commit, it runs the engine's own
// Build worker step and the convention check after it, then the project card's affected-test step on a local commit of
// what Build left (nothing is pushed), then the Review worker step, with the engine's trips back to Build between them (a
// convention not read, failing tests, an open finding; one counter, up to the process's `roundTrips`), and returns one
// scoring line or a not-run reason. The line ends with the route, the harness's verdict (passOf) and what it judged:
// `ceilings`, `trips` and `testsLastTime`. A Build whose workers ended with no change is a measurement, not a failure:
// its line has no files, Build's tokens, no Review of an empty diff, and `held`. A not-run reason is for what the
// harness could not run; every failure, a throw included, is one, and later steps do not run. Every string returned
// passes `scrub`, so no local path leaves here.
//
// The harness's own git calls (the clone, the checkout, the local commit) go through harness-git.js's runner, in an environment
// stripped of GIT_* and of the GitHub tokens, hooks and templates off, as tools/engine-measure.js does; the engine's own
// calls go through its modules.
const fs = require('fs');
const path = require('path');
const { git, firstLine, cleanEnv, ID_ENV } = require('./harness-git');
const build = require('../../plugin/bin/lib/engine/build');
const testStep = require('../../plugin/bin/lib/engine/test-step');
const review = require('../../plugin/bin/lib/engine/review');
const baseTest = require('../../plugin/bin/lib/engine/base-test');
const limits = require('../../plugin/bin/lib/engine/limits');
const findings = require('../../plugin/bin/lib/engine/findings');
const workspace = require('../../plugin/bin/lib/engine/workspace');
const checkpoint = require('../../plugin/bin/lib/engine/checkpoint');
const paths = require('../../plugin/bin/lib/engine/paths');
const admit = require('../../plugin/bin/lib/engine/admit');
const { parseProjectCard, routeWorkerSteps, workerSteps, TOKEN_KINDS, BRIEFS_DIR, REVIEW_READS_MAX } = require('../../plugin/bin/lib/engine/shapes');
const worker = require('../../plugin/bin/lib/engine/worker');
const tries = require('../../plugin/bin/lib/engine/tries');
const planMod = require('../../plugin/bin/lib/engine/plan');
const planCheck = require('../../plugin/bin/lib/engine/plan-check');
const taskMod = require('../../plugin/bin/lib/engine/task');
const { blocksOf } = require('../../plugin/bin/lib/engine/failing-output');
const { pathReason } = require('../../plugin/bin/lib/engine/door');
const { loadRelease } = require('../../plugin/bin/lib/engine/release');
const judgeTry = require('../../plugin/bin/lib/engine/judge-try');
const reviewRead = require('../../plugin/bin/lib/engine/review-read');
const { noteTask, noteOf, noteTaskNumbers, withNote, noteFinding, notesHold, passedPatch, fixMaterial, fixRouting } = require('../../plugin/bin/lib/engine/review-notes');
const { layOver } = require('./merged-tests');
const { familyOf, pointsOf } = require('../../plugin/bin/lib/engine/baseline');
const { escapeRegExp } = require('../../plugin/bin/lib/shared-primitives');
const { engineVersion } = require('../../plugin/bin/lib/engine/files');
const { testIdOf, idSet } = require('../../plugin/bin/lib/engine/base-verdict');

const CARD_FILE = path.join('.claude-tweaks', 'project-card.yml');
// The hold past the process's `roundTrips`, as tripBack words it.
const thirdTrip = (reason) => `a third trip back to build would be needed (${reason})`;
// The comparison point the card's affected-test command reads. The engine's working copy is `git clone --branch {baseRef}`
// (workspace.js cloneInto, baseRef the repository's default branch), so its refs/remotes/origin/{baseRef} is the item's base;
// tools/run-tests.js's impact selection asks resolveBase for the merge base of origin/main (preferOriginRef) and HEAD. A replay
// clone with no such ref cannot resolve that base and runs the whole suite on every Test. The replay set's items are this
// repository's, whose default branch is main.
const INTEGRATION_REF = 'refs/remotes/origin/main';
// The harness's record of every failing test of each base run, by base and command: compareWithBase's cached verdict keeps
// only its first 3 lines, so a later failed Test on the same base reads the whole list from here.
const BASE_FAILURES = 'base-failures.json';

// What may follow a root for it to be the whole path prefix: a separator, the end, a character no path name continues
// with, or sentence punctuation (. ; ] >) that is itself followed by whitespace or the end: /H/u.x is a longer name.
const ROOT_END = '(?=$|[/\\s\'"`),:]|[.;\\]>]+(?:\\s|$))';

// Replaces each root, by its given and its real spelling, longest first: a root inside another is replaced as itself.
// A root is replaced only as a whole path prefix, so home /H/a leaves /H/ab alone.
function scrubOf({ replayDir, scratch, home, root }) {
  const pairs = [];
  for (const [dir, label] of [[replayDir, '<replay set>'], [scratch, '<scratch>'], [home, '~'], [root, '<checkout>']]) {
    if (typeof dir !== 'string' || dir === '') continue;
    pairs.push([dir, label]);
    try { pairs.push([fs.realpathSync(dir), label]); } catch (_) { /* a root that is not there has its given spelling only */ }
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  const rules = pairs.map(([dir, label]) => [new RegExp(`${escapeRegExp(dir)}${ROOT_END}`, 'g'), label]);
  return (text) => rules.reduce((s, [re, label]) => s.replace(re, () => label), String(text));
}

// Each string of arrays and plain objects, scrubbed; anything else as it is.
function scrubDeep(value, scrub) {
  if (typeof value === 'string') return scrub(value);
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, scrub));
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubDeep(v, scrub)]));
  }
  return value;
}

class NotRun extends Error {}
const stop = (reason) => { throw new NotRun(reason); };

// Runs `fn`; a throw that is not a NotRun becomes one, `as(msg)` (default: the step named).
async function step(name, fn, as = (msg) => `the ${name} step threw: ${msg}`) {
  try { return await fn(); } catch (err) {
    if (err instanceof NotRun) throw err;
    throw new NotRun(as(firstLine(err)));
  }
}

function cardFor(workDir, card) {
  const file = path.join(workDir, CARD_FILE);
  if (!fs.existsSync(file)) return card;
  let affected;
  try { affected = parseProjectCard(fs.readFileSync(file, 'utf8')).tests.affected; } catch (_) { affected = undefined; }
  if (typeof affected !== 'string' || affected === '') stop('the project card at the base commit has no usable tests.affected');
  return { ...card, tests: { ...card.tests, affected } };
}

function sumTokens(...blocks) {
  const out = {};
  for (const kind of TOKEN_KINDS) {
    out[kind] = blocks.reduce((n, b) => n + ((b && b.tokens && Number.isFinite(b.tokens[kind])) ? b.tokens[kind] : 0), 0);
  }
  return out;
}

// The Build step as the engine runs it (run-item's implementPhase, each try judged by judge-try.js as run-item's judge
// judges it, step-start's establish and takeStart, and buildInstall: the card's install runs once per visit, on the
// recorded start, before the first worker, and its package home goes to every try; the folders close when the visit ends).
// A stopped install (a failed or silent one, a moved tree, folders that could not be made) is not run here: a replay has
// no setup wait or retry. A stop of the harness during or after the install is the harness's stop, as implementPhase's is.
// Up to the step's `tries`. A dead worker, a silence, or an end with no valid card (a done card with no change included)
// uses a try and the next starts fresh from the recorded start (the base's tree and no card, until a try is continued);
// a ceiling or a partial card hands the next try that worker's edits and card, and the earlier try's account; a gap card,
// a fault or a stop is never tried again.
// Where the engine would hold the item after a worker that finished its turn (a gap card, or on the last try a ceiling,
// a partial card or no valid card), the tree that worker left is still scored (storyboard 1: Review reads the worker's
// diff), with `held` naming why. Such an end that left no change is a measurement too: `empty` is set and `held` says
// "no change", and the caller scores it with nothing to test or review. A dead or stopped last worker, or a last stream
// that is not whole (the tree cannot be read), stays not run: the harness could not run the item.
// `start` is the visit's recorded start (null: the base's tree and no card); `streams` the item's worker streams so far,
// oldest first, to which each try's is added.
// A try whose card's Needs line gives the item back (judge-try's givesBackAtBuild, under --wider) ends the visit with
// `givenBack` (the need) and no tree: the engine's give-back act commits nothing and runs no Test or Review. A give-back by a split or the
// plan check also carries `words`, the words the engine's give-back act is handed (the line's `givenBackWords`); a card's Needs line has none.
// `launch` (the medium route's task visit, taskBuilds) launches each try in place of build.runBuild: it is handed the try's
// material and the recorded start's card, and returns runBuild's result, or `{ split: true }` for a visit that does not fit;
// with it, taskPhase's order holds: a try that ended at the context ceiling is never sent again, and the visit ends `split`.
// A `split` ends the visit by two causes: a context ceiling or a visit that does not fit, and (#7216, taskPhase's hold branch)
// a hold on a ceiling whose deciding end is a partial card (judge-try's partialSplitEnd), when `canSplit()` says a split is
// left: the visit then carries `workLeft`, the card's Open text, for the split visit. With no split left it holds as ever.
// A `split` carries `trigger`, what asked it, as run-item's splitPath is handed it: 'ceiling' (the visit ended at the context ceiling),
// 'fit' (a visit that does not fit) or 'partial' (two partial ends); a give-back with no split left words itself by it.
// -> { built, tree, blocks, ceilings, held?, empty?, givenBack?, split?, trigger?, start? }: the passing, held or given-back try, the tree it
// left (none when given back or split), every try's worker block, and how many of its tries ended at a ceiling (the last
// included); a split carries the recorded start it was at, from which the engine's next task visit starts, and its last try.
async function buildTries({ ctx, itemDir, workDir, github, base, material, signal, stepTries, start: from = null, streams, deps = {}, launch = null, canSplit = null }) {
  const ends = [];
  const blocks = [];
  let start = from || { tree: git(['-C', workDir, 'rev-parse', `${base}^{tree}`]), card: null }; // the recorded start, until a try is continued
  let why = null;
  let last = null;
  const ceilingsOf = () => ends.filter((e) => e.outcome === 'ceiling').length;
  // build.builtTree, a throw being the stage's not-run reason
  const stage = () => {
    try { return build.builtTree({ ctx: { github, workDir, base }, workerStreams: streams }); } catch (err) {
      throw new NotRun(`the worker's tree could not be staged: ${firstLine(err)}`);
    }
  };
  // `held` is the reason with a change, `empty` the same reason when the end left none
  const heldOr = ({ held, empty, notRun }) => {
    const tree = stage();
    if (tree.incompleteStream) stop(notRun);
    if (tree.noChange) return { built: last, tree, blocks, ceilings: ceilingsOf(), held: empty, empty: true };
    return { built: last, tree, blocks, ceilings: ceilingsOf(), held };
  };
  await step('Build', () => startFrom({ itemDir, workDir, github, now: ctx.now, start }));
  const installed = await step('Build', () => testStep.installStep({
    ctx, tree: start.tree, signal, runInstallCommand: deps.runInstallCommand || worker.runInstallCommand, openPackages: deps.openPackages || worker.openPackages,
  }));
  const packages = installed.packages;
  // buildInstall's order: a stop of the harness first (a signal aborted during or after the install, or the install ended by
  // a stop and not by its own silence), then a failure of the install
  // no install on the card is no install step: a stop then is the first worker's (launchEnd), as before
  const aborted = signal && signal.aborted && (packages || installed.stopped);
  const st = installed.stopped;
  if (aborted || (st && st.outcome === 'interrupted' && st.reason !== 'silence')) {
    if (packages) packages.close();
    let stoppedBy = st && st.reason;
    if (aborted) stoppedBy = signal.reason === 'pause' ? 'pause' : 'engine-restart';
    stop(`the Build install was stopped (${stoppedBy})`);
  }
  if (st) stop(`the dependencies could not be installed: ${st.detail || st.reason || st.outcome}`);
  const buildCtx = packages ? { ...ctx, packages } : ctx;
  try {
    for (;;) {
      // taskPhase asks this before the tries' verdict: the task goes to the planner's split (splitPath)
      const lastEnd = ends[ends.length - 1];
      if (launch && lastEnd && lastEnd.outcome === 'ceiling' && lastEnd.reason === 'context') return { split: true, trigger: 'ceiling', start, built: last, blocks, ceilings: ceilingsOf() };
      const verdict = tries.afterEnds({ ends, silences: silencesInARow(ends), tries: stepTries });
      if (verdict.kind === 'fault') stop('the Build worker printed nothing in two tries in a row');
      if (verdict.kind !== 'next') {
        if (launch && canSplit && verdict.kind === 'hold' && verdict.reason === 'ceiling' && canSplit()) {
          const p = judgeTry.partialSplitEnd(ends);
          if (p) return { split: true, trigger: 'partial', start, built: last, blocks, ceilings: ceilingsOf(), workLeft: p.open };
        }
        const notRun = `the Build worker had no usable end in ${ends.length} tries (${why})`;
        const said = `no usable end in ${ends.length} tries`;
        const empty = `${said} (${why.endsWith('no change') ? why : `${why} with no change`})`;
        if (['ended', 'ceiling'].includes(ends[ends.length - 1].outcome)) return heldOr({ held: `${said} (${why})`, empty, notRun });
        stop(notRun);
      }
      const earlier = ends[ends.length - 1];
      await step('Build', () => startFrom({ itemDir, workDir, github, now: ctx.now, start }));
      const handed = verdict.continued && earlier.account ? { ...material, 'earlier-try': earlier.account } : material;
      const built = await step('Build', () => (launch
        ? launch({ ctx: buildCtx, material: handed, card: start.card, signal })
        : build.runBuild({ ctx: buildCtx, try: ends.length + 1, material: handed, signal })));
      if (built.split) return { split: true, trigger: 'fit', start, built: last, blocks, ceilings: ceilingsOf() };
      // afterWorker's order: a try that ended with a block is asked whether its card's Needs line gives the item back before
      // it is judged at all (launchEnd and buildEnd are skipped by a give-back), wider on or off
      const ended = built.outcome === 'ended' || built.outcome === 'ceiling';
      const gives = ended && built.block ? judgeTry.givesBackAtBuild(built, { wider: ctx.wider === true }) : null;
      if (!gives) {
        const early = judgeTry.launchEnd(built);
        // an issue over the route's material limit is a measurement of the route, not something the harness could not run: the
        // engine would wait at setup on it for ever (run-item's implementPhase), so the item is scored as a fail, the line
        // carrying the over-limit words as the engine's wait says them
        if (early && early.fault !== undefined && built.refused && built.refused.includes('issue')) {
          return { built: last, blocks, ceilings: ceilingsOf(), overLimit: built.over.map((o) => `${o.kind} is ${o.size} characters; the limit is ${o.limit}`).join('; ') };
        }
        if (early && early.fault !== undefined) stop(built.refused ? `the ${built.refused.join(', ')} material is over its limit` : `the Build step could not start: ${early.fault}`);
        if (early) stop(`the Build worker was stopped (${early.interrupted})`);
      }
      blocks.push(built.block);
      if (built.outputFile) streams.push(built.outputFile);
      last = built;
      // run-item's give-back act: the engine commits nothing and runs no Test or Review after it, so the tree is not staged
      if (gives) return { built, blocks, ceilings: ceilingsOf(), givenBack: gives.need };
      const end = judgeTry.buildEnd(built, stage, { emptyDone: launch !== null });
      if (end.passed) return { built, tree: end.built, blocks, ceilings: ceilingsOf() };
      const { entry } = end;
      ends.push(entry);
      if (entry.card === 'gap') {
        const question = entry.question || 'see its card';
        return heldOr({ held: `a gap card: ${question}`, empty: `a gap card: ${question} (no change)`, notRun: `the Build worker met a gap it cannot settle: ${question}` });
      }
      if (end.built) why = end.built.incompleteStream ? 'a done card and an incomplete stream' : 'a done card and no change';
      else why = entry.card && entry.card !== 'none' ? `a ${entry.card} card` : `${entry.outcome}${entry.reason ? ` (${entry.reason})` : ''}`;
      if (judgeTry.continueEnd(entry, built, { workDir, ends: ends.length, tries: stepTries })) {
        start = await step('Build', () => {
          const stuck = build.removeCardFile(workDir);
          if (stuck) throw new Error(stuck);
          return { tree: workspace.stageTree({ github, workDir }), card: checkpoint.readCard(itemDir) };
        });
      }
    }
  } finally {
    if (packages) packages.close();
  }
}

// Puts the working copy at `start.tree` and the checkpoint's start card at `start.card`, as step-start's establish does:
// tracked files, index and untracked files are the tree's, and no card file is left in the working copy.
function startFrom({ itemDir, workDir, github, start, now }) {
  const stuck = build.removeCardFile(workDir);
  if (stuck) throw new Error(stuck);
  workspace.restoreTree({ github, workDir, tree: start.tree });
  if (start.card === null || start.card === undefined) checkpoint.removeCard(itemDir); else checkpoint.writeCard(itemDir, start.card);
  checkpoint.writeCheckpoint(itemDir, { ...checkpoint.readCheckpoint(itemDir), startCard: start.card === undefined ? null : start.card }, now);
}

// Build's visits as the engine runs them (run-item's checksPhase and conventionTrip): after a passing try, build.afterBuild
// checks what every worker of the item read, and was handed, against the conventions of the paths the change touches. A
// document neither read nor handed sends the item back to Build (a convention-not-read trip): the next visit is handed the
// documents (build.tripConventions; today's text, as the first visit's material is), starts from the judged tree and the
// last worker's card, and has its tries afresh. A trip past the process's `roundTrips` is where the engine would hold the
// item: the judged tree is scored, with `held` naming why. `trips` is the item's count so far, which the trips back
// after Test and Review (score) share; `start` the visit's recorded start; `streams` the item's worker streams so far.
// -> buildTries' result over every visit: the last visit's pass or hold, every try's worker block, the ceilings of every
// visit, the trip count and the material the last visit was handed.
async function buildVisits({ ctx, itemDir, workDir, github, base, material: first, start: from = null, trips: tripsSoFar, streams, signal, proc, projectCard, root, deps }) {
  const implement = routeWorkerSteps(proc, 'small').get('build.implement');
  const read = (rel) => {
    try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch (err) { if (err && err.code === 'ENOENT') return null; throw err; }
  };
  const blocks = [];
  let material = first;
  let start = from;
  let trips = tripsSoFar;
  let ceilings = 0;
  for (;;) {
    const visit = await buildTries({ ctx, itemDir, workDir, github, base, material, signal, stepTries: implement.tries, start, streams, deps });
    blocks.push(...visit.blocks);
    ceilings += visit.ceilings;
    const out = (v) => ({ ...v, blocks, ceilings, trips, material });
    if (visit.held || visit.givenBack || visit.overLimit) return out(visit);
    const chk = await step('stage', () => build.afterBuild({ ctx: { github, workDir, base, projectCard, material }, workerStreams: streams }),
      (msg) => `the worker's tree could not be staged: ${msg}`);
    if (chk.incompleteStream || chk.noChange) stop("the checks after Build found the worker's stream cut short or no change");
    if (chk.missingConventions.length === 0) return out({ built: visit.built, tree: chk });
    // the documents first, then the round-trip limit, as conventionTrip asks before tripBack: a document the engine cannot
    // hand over is its setup fault (here a not-run reason) whether or not a trip is left
    const got = await step('Build', () => build.tripConventions({ material, missing: chk.missingConventions, read, limit: implement.material.convention }));
    if (got.absent !== undefined) stop(`the convention document ${got.absent} is not in this checkout`);
    if (got.over) stop(`the convention documents would total ${got.over.total} characters; the limit is ${got.over.limit}, so the missing one cannot be handed over`);
    if (trips >= proc.roundTrips) return out({ built: visit.built, tree: chk, held: thirdTrip('convention-not-read') });
    trips += 1;
    // the engine's one-trip `limit-note` is read by the visit it was set for only: checkpoint.carriedMaterial drops it, as
    // run-item's conventionTrip does
    material = { ...checkpoint.carriedMaterial(material), convention: got.docs };
    start = { tree: chk.tree, card: checkpoint.readCard(itemDir) };
  }
}

// testPhase on a failed Test that holds nothing yet, the item's or a task's: the sandbox-refusal check first (a changed test
// file, `changed`, whose own failure block shows a refusal of the table's, limits.sandboxRefusal: a tests-failed trip with the
// table's note beside the failing output; a throw reads as no refusal), then the base comparison by the engine's own
// compareWithBase: a green base takes the tests-failed trip, a red one holds the item with no trip (the failure is the setup's),
// and a base run that was stopped or could not run is not run. The harness has no branch to put the copy back from, so the
// copy's commit is the base (ensureCopy finds HEAD where the base run left it and only the tree is put back), and HEAD goes
// back to `commit` after.
// The harness's one departure from testPhase, its backstop: on a red base, the failing tests (base-verdict's testIdOf, over
// failingLinesWithText) the unchanged base fails too are set aside, and each joins `excused`. With none left the Test reads as
// passed; with a failure the item introduced left, the item takes the tests-failed trip a green base gives (#7212), since the
// engine runs on bases without the replay set's setup failure. A failure is never excused; a failed run that names no
// failing test holds the item as the engine does, for it cannot be told apart from the setup.
// -> { more } (the trip's material) | { held } | { excused } (the ids excused here)
async function failedTest({ name, tested, tree, commit, changed, base, github, workDir, itemDir, scratch, testCtx, projectCard, signal, deps, excused }) {
  let refusal = null;
  try {
    refusal = limits.sandboxRefusal({ output: tested.output, refusals: limits.refusalsOf(limits.loadLimits()), workDir, changed });
  } catch (err) {
    // as the engine says it (run-item's testPhase), on the run's stderr: a skipped check is never silent
    refusal = null;
    deps.warn(`item ${name}: the sandbox-refusal check was skipped: ${firstLine(err)}`);
  }
  if (refusal) return { more: { 'failing-output': tested.output, 'limit-note': refusal.note } };
  const command = baseTest.baselineCommand(projectCard);
  const c = await step('Test', async () => {
    const s = { github, workDir, slug: 'replay', dir: scratch, itemDir, signal, now: deps.now, say: () => {}, sayScrub: (t) => String(t), scrub: (t) => String(t) };
    const got = await baseTest.compareWithBase(s, { commit: base, base }, {
      tree, command, version: engineVersion(), testCtx,
      runTestCommand: deps.runTestCommand, runInstallCommand: deps.runInstallCommand, openPackages: deps.openPackages,
    });
    git(['-C', workDir, 'update-ref', 'HEAD', commit]);
    return got;
  });
  // testPhase's order: a stopped run first, then a setup fault (a moved tree in the engine's words), then green or red
  const stoppedBy = () => (signal.reason === 'pause' ? 'pause' : 'engine-restart');
  if (c.verdict === 'interrupted') stop(`the test command on the base was stopped (${c.reason})`);
  if (c.verdict === 'setup' && signal && signal.aborted) stop(`the test command on the base was stopped (${stoppedBy()})`);
  if (c.verdict === 'setup') stop(`the test command could not run on the base: ${c.treeMoved ? 'HEAD or the index moved while the test command ran on the base' : c.detail}`);
  if (c.verdict === 'green') return { more: { 'failing-output': tested.output } };
  const onBase = new Set(baseFailing({ scratch, base, command, c }));
  const failing = idSet(baseTest.failingLinesWithText(tested.output));
  if (failing.length > 0) {
    const setAside = failing.filter((id) => onBase.has(id));
    for (const id of setAside) excused.add(id);
    if (setAside.length === failing.length) return { excused: failing };
    return { more: { 'failing-output': tested.output } };
  }
  return { held: `the base ${base.slice(0, 7)} fails on this machine too, so the failure is the setup's, not the item's; no trip was counted` };
}

// Every failing test id of the base run behind compareWithBase's red verdict `c`: a run that ran records its whole list in the
// scratch folder's BASE_FAILURES, and a cached verdict reads that list back (its own `all` holds only the first 3 lines);
// with no list recorded, the cached lines are all there is, which can only excuse less.
function baseFailing({ scratch, base, command, c }) {
  const file = path.join(scratch, BASE_FAILURES);
  const key = `${base} ${command}`;
  let kept = {};
  try { kept = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (_) { kept = {}; }
  if (c.cached) return Array.isArray(kept[key]) ? kept[key] : c.all.map(testIdOf);
  const ids = idSet(c.all);
  fs.writeFileSync(file, JSON.stringify({ ...kept, [key]: ids }));
  return ids;
}

// Build one task a visit, as the engine runs it on the medium route (#7023): taskPhase picks the next task in plan order whose
// `after` tasks are built, and its visit is buildTries with task.js's own input, size and launch (sharedPart, taskInput,
// sizeTaskVisit, runTask), each try judged as the engine's judge judges it; checksPhase and conventionTrip on a task visit read
// the task's change from the commit it began at, in its own workers' streams; testPhase's task-test commits the task and runs
// its Test, and a pass marks it built (taskPassed); whole-test runs once every task is built, and a failure goes back to the task
// taskOfFailure names. Every trip back is taskTrip's: one for the task and one for the item, against limits.medium's
// tripsPerTask and tripsPerItem, past either the hold (scored on the tree it left, `held` naming the task). A visit that ends at
// the context ceiling, or does not fit, is splitPath's: the planner splits the task (splitTries, then planCheckTries on the
// changed plan, the item's splits counted as cp.splits counts them), or, with no split left, the item is given back as large.
// The plan and its text are read from plan.json as the engine reads them, again after a split. `material` is the item's own
// (the issue and admit's conventions), every task's first; `planStation` carries what a split's plan check needs.
// A task visit whose worker ended done with no change (buildEnd's `emptyDone`) commits nothing and goes to its own Test, as
// run-item's taskUnchanged sends it. A split's next task starts from the last committed tree, as taskPhase's renumbering starts it.
// -> { run, trip }, kept across Review's trips back: run() builds until the whole change's Test passes or the item ends, and
// returns buildVisits' shape for score(): { built, tree: { tree, changed }, blocks, ceilings, trips, material, held?, empty?,
// givenBack? }, with `taskTrips` (the item's trips back to a task), `planBlocks` (a split's check's replans, the plan station's,
// under the write model), `splitBlocks` (the splits' own tokens, under the split model), `final` (its local commit and tree)
// once a Test ran on the tree it leaves, and `testsFirstTime` and `testsLastTime` once any Test ran; the blocks and ceilings
// are that run's alone. notes(doc) is run-item's noteTrips on the medium route after Review's change read (#7024): each open
// note becomes a task through review-notes.js's noteTask, appended to plan.json, one trip of the item each, all or nothing
// against limits.medium.tripsPerItem (review-notes.js's notesHold); -> the hold's words, or null and the next run() builds the note tasks (a note's task is
// handed its note as `finding`, and records its fix, from the commit its first task began at to the one its Test passed at, as
// taskPassed does). fix() is run-item's reviewFix: { notes: [{ id, n, last?, start?, from?, to?, files?, card? }] } or null.
function taskBuilds({ ctx, name, itemDir, workDir, github, base, proc, projectCard, issue, conventions, material: first, trips: tripsSoFar, signal, deps, scratch, root, planStation, excused }) {
  const taskStep = taskMod.taskStep(proc);
  const { tripsPerTask, tripsPerItem } = proc.limits.medium;
  const brief = fs.readFileSync(path.join(BRIEFS_DIR, `${taskStep.brief}.md`), 'utf8');
  const needs = ctx.wider === true ? fs.readFileSync(path.join(BRIEFS_DIR, 'needs.md'), 'utf8') : undefined;
  const admitReads = new Set(conventions.map((c) => c.read));
  const read = (rel) => {
    try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch (err) { if (err && err.code === 'ENOENT') return null; throw err; }
  };
  const testCtx = { github, workDir, itemDir, outDir: itemDir, proc, projectCard };
  const changedFromBase = (tree) => workspace.changedFiles({ github, workDir, base, tree });
  // run-item's sharedOf: the brief, admit's conventions, the item, and the bytes of plan.json as they are on disk
  let plan;
  let shared;
  const readPlan = () => {
    plan = planMod.readPlan(itemDir, { doneWhenCount: planStation.doneWhen.length });
    const planText = fs.readFileSync(path.join(itemDir, 'plan.json'), 'utf8');
    shared = taskMod.sharedPart({ proc, brief, projectCard, needs, conventions, issue, planText });
  };
  let blocks = [];
  let planBlocks = [];
  let splitBlocks = [];
  const taskStreams = new Map(); // task n's workers' streams, by number as taskStreamsOf reads task-{item}-{n}-*
  let ceilings = 0;
  let tasks = { built: [], trips: {}, itemTrips: 0 };
  let current = null;
  let from = base; // the commit the current task began at
  let kept = []; // the current task's files from before `from` moved (run-item's tasks.kept)
  const withKept = (files) => [...new Set([...kept, ...files])].sort();
  let last = base; // the last local commit
  let startTree = null; // the checkpoint's startTree: where a task that becomes current starts (null: the base's tree)
  let handed = first;
  let start = null;
  let built = null;
  let splits = planStation.splits;
  let planEnds = planStation.ends;
  let testsFirstTime = null;
  let testsLastTime = false;
  let fix = null; // run-item's reviewFix: the review notes made tasks
  let noteDoc = null; // findings.json as the notes were made from it
  const patchNote = (id, patch) => { fix = withNote(fix, id, patch); };
  const out = (v) => ({ blocks, planBlocks, splitBlocks, ceilings, trips: tripsSoFar, taskTrips: tasks.itemTrips, material: handed, ...v, ...(testsFirstTime === null ? {} : { testsFirstTime, testsLastTime }) });
  const runTest = async (tree) => {
    const tested = await step('Test', () => testStep.runTest({
      ctx: testCtx, tree, signal, runTestCommand: deps.runTestCommand, runInstallCommand: deps.runInstallCommand, openPackages: deps.openPackages,
    }));
    if (tested.setupFault) stop(`the test command could not run on its commit: ${tested.detail || 'no detail given'}`);
    if (tested.outcome === 'interrupted') stop(`the test command was stopped (${tested.reason})`);
    const passed = tested.outcome === 'passed';
    const firstTest = testsFirstTime === null;
    if (firstTest) testsFirstTime = passed;
    testsLastTime = passed;
    return { tested, passed, firstTest };
  };
  // failedTest's backstop excused every failure: the Test reads as passed, the item's first one too when it was this one
  const excusedPass = (firstTest) => {
    if (firstTest) testsFirstTime = true;
    testsLastTime = true;
  };
  // run-item's taskTrip: past the task's limit or the item's, the hold's words (the harness's own: the engine's hold text, taskHold's
  // and holds.js', is not mirrored, only where it holds); else task n goes back (out of `built`, one trip
  // for it and one for the item) from `tree`, handed `more` on the carried material. The card on disk is the last worker's (the
  // current task's, else the last task built): the task it belongs to goes back with it and its `from` kept; another task goes
  // back with no card, its change read from the last commit, what was changed since `from` kept in `kept`
  const taskTrip = (n, reason, tree, more) => {
    const used = tasks.trips[n] || 0;
    if (used >= tripsPerTask || tasks.itemTrips >= tripsPerItem) {
      return `task ${n} would need another trip back to build (${reason}): ${used} of ${tripsPerTask} trips for the task, ${tasks.itemTrips} of ${tripsPerItem} for the item`;
    }
    const owner = current !== null ? current : tasks.built[tasks.built.length - 1];
    const elsewhere = owner !== undefined && n !== owner;
    if (elsewhere) {
      kept = withKept(workspace.changedFiles({ github, workDir, base: from, tree: last }));
      from = last;
    }
    tasks = { built: tasks.built.filter((m) => m !== n), trips: { ...tasks.trips, [n]: used + 1 }, itemTrips: tasks.itemTrips + 1 };
    current = n;
    handed = { ...checkpoint.carriedMaterial(handed), ...more };
    start = { tree, card: elsewhere ? null : checkpoint.readCard(itemDir) };
    return null;
  };
  // run-item's splitPath, splitTask, splitPhase and planCheckPhase, then taskPhase's renumbering: -> null to go on, else the end.
  // Reached by a context ceiling, a visit that does not fit, or (#7216) two partial ends with a split left, `workLeft` being that card's Open text;
  // `trigger` is what asked it ('ceiling', 'fit' or 'partial'). Every give-back ends as `{ givenBack: 'large', words }`, the words the engine's give-back act is handed.
  const splitPath = async (n, workLeft, trigger) => {
    if (planCheck.noSplitLeft(splits, proc)) return { givenBack: 'large', words: planCheck.largeWords('no-split-left', proc, trigger === 'ceiling' ? 'build' : 'plan') };
    const of = plan.tasks.length;
    const sp = await splitTries({ ctx: planStation.splitCtx, itemDir, workDir, plan, n, doneWhen: planStation.doneWhen, proc, signal, scrub: planStation.scrub, workLeft });
    splitBlocks.push({ tokens: sp.tokens });
    if (sp.givenBack) return { givenBack: 'large', words: sp.givenBack };
    if (sp.held) return { held: sp.held };
    splits += 1;
    const check = await planCheckTries({
      ctx: planStation.ctx, splitCtx: planStation.splitCtx, itemDir, workDir, issue, keyFiles: planStation.keyFiles, conventions, proc, projectCard,
      signal, scrub: planStation.scrub, planned: { planState: 'written', ends: planEnds }, splits, buildSplit: tasks.built.length > 0 ? { n, of } : null,
      reviewFix: fix, split: { n, of },
    });
    planBlocks.push({ tokens: check.tokens });
    if (check.splitTokens) splitBlocks.push({ tokens: check.splitTokens });
    ({ splits } = check);
    planEnds = check.ends;
    if (check.verdict === 'given-back') return { givenBack: check.need, words: check.words };
    if (check.verdict === 'held') return { held: check.reason };
    await step('Build', readPlan);
    const { built: done, trips, itemTrips } = checkpoint.renumberAfterSplit(tasks, { n, of, newOf: plan.tasks.length });
    tasks = { built: done, trips, itemTrips };
    // a note's task that was split: the notes follow (checkpoint.renumberNotesAfterSplit, in the same write)
    if (fix) fix = checkpoint.renumberNotesAfterSplit(fix, { n, of, newOf: plan.tasks.length });
    // the task that becomes current starts from the last committed tree (startTree), never a continued try's edits
    current = null;
    return null;
  };
  let planRead = false;
  const run = async () => {
    if (!planRead) { await step('Build', readPlan); planRead = true; }
    blocks = [];
    planBlocks = [];
    splitBlocks = [];
    ceilings = 0;
    for (;;) {
      if (current === null) {
        const next = plan.tasks.find((t) => !tasks.built.includes(t.n) && t.after.every((a) => tasks.built.includes(a)));
        if (!next) {
          // whole-test: every task is built, and the whole change is tested once
          const tree = { tree: startTree, changed: changedFromBase(startTree) };
          const final = { commit: last, tree: startTree };
          const { tested, passed, firstTest } = await runTest(startTree);
          if (passed) return out({ built, tree, final });
          // run-item's taskOfFailure: the highest-numbered task whose tests or files name a failing block's file
          // (failing-output.blocksOf, as limits.namesFile reads it), else the last task
          const files = (typeof tested.output === 'string' && tested.output !== '' ? blocksOf(tested.output) : []).map((b) => b.file).filter((f) => f !== '(file not named)');
          const named = plan.tasks.filter((t) => [...t.tests, ...t.files].some((c) => files.some((f) => limits.namesFile(f, c, workDir))));
          const owner = named.length === 0 ? plan.tasks.length : Math.max(...named.map((t) => t.n));
          const f = await failedTest({ name, tested, tree: startTree, commit: last, changed: tree.changed, base, github, workDir, itemDir, scratch, testCtx, projectCard, signal, deps, excused });
          if (f.excused) { excusedPass(firstTest); return out({ built, tree, final }); }
          const heldAt = f.held || taskTrip(owner, 'tests-failed', startTree, f.more);
          if (heldAt) return out({ built, tree, final, held: heldAt });
          continue;
        }
        // the task's first visit: the item's own material, no card, from where the last task left the tree
        current = next.n;
        from = last;
        kept = [];
        // taskPhase's note material (#7024): a review note's task is handed its note as `finding` (noteFinding), and the note records the
        // commit its first task begins at (`start`)
        const note = noteOf(fix, next.n);
        handed = note ? { ...first, finding: noteFinding(noteDoc, note.id) } : first;
        if (note && note.start === undefined) patchNote(note.id, { start: from });
        start = startTree === null ? null : { tree: startTree, card: null };
      }
      const n = current;
      const task = plan.tasks[n - 1];
      if (!taskStreams.has(n)) taskStreams.set(n, []);
      const streams = taskStreams.get(n);
      // taskPhase's try: its own material (the card, the trip's material, a continued try's account, the documents beyond
      // admit's, the task's files read from the working copy at the try's start), its input sized before the launch. One order
      // differs from the engine's: buildTries runs the card's install once per visit before this hook sizes the first try, where
      // taskPhase sizes the visit before its install, so an install that fails on a visit the engine would split is not run here.
      const launch = async ({ ctx: launchCtx, material: m, card, signal: sig }) => {
        const own = { card: card === null || card === undefined ? '' : card };
        for (const kind of ['failing-output', 'note', 'limit-note', 'finding', 'earlier-try']) if (m[kind] !== undefined) own[kind] = m[kind];
        own.convention = (m.convention || []).filter((d) => !admitReads.has(d.read));
        own['key-file'] = planMod.keyFileTexts(workDir, task.files);
        let input;
        try { input = taskMod.taskInput({ proc, shared, task, material: own }); } catch (err) {
          // the task's own entry over its limit is split as a visit that does not fit, as taskPhase splits it
          if (err && err.code === taskMod.TASK_OVER) return { split: true };
          stop(`the task visit could not be built: ${firstLine(err)}`);
        }
        if (!taskMod.sizeTaskVisit({ proc, input }).fits) return { split: true };
        return taskMod.runTask({ ctx: launchCtx, input, task: n, signal: sig });
      };
      const visit = await buildTries({ ctx, itemDir, workDir, github, base: from, material: handed, signal, stepTries: taskStep.tries, start, streams, deps, launch, canSplit: () => !planCheck.noSplitLeft(splits, proc) });
      blocks.push(...visit.blocks);
      ceilings += visit.ceilings;
      if (visit.split) {
        const end = await splitPath(n, visit.workLeft, visit.trigger);
        if (end && end.held) {
          // a split or its plan check that holds: scored on the tree the split left, as a held visit is
          const changed = changedFromBase(visit.start.tree);
          return out({ built: visit.built || built, tree: { tree: visit.start.tree, changed }, held: end.held, ...(changed.length === 0 ? { empty: true } : {}) });
        }
        if (end) return out(end);
        continue;
      }
      if (visit.givenBack) return out({ built: visit.built, givenBack: visit.givenBack });
      if (visit.held) {
        // scored on the tree it left, the whole change's files: empty only when no task changed anything
        const changed = changedFromBase(visit.tree.tree);
        return out({ built: visit.built, tree: { ...visit.tree, changed }, held: visit.held, ...(changed.length === 0 ? { empty: true } : {}) });
      }
      built = visit.built;
      // checksPhase and conventionTrip on a task visit
      const chk = await step('stage', () => build.afterBuild({ ctx: { github, workDir, base: from, projectCard, material: handed }, workerStreams: streams }),
        (msg) => `the worker's tree could not be staged: ${msg}`);
      if (chk.incompleteStream) stop("the checks after Build found the worker's stream cut short");
      const whole = { tree: chk.tree, changed: changedFromBase(chk.tree) };
      if (chk.missingConventions.length > 0) {
        const got = await step('Build', () => build.tripConventions({ material: handed, missing: chk.missingConventions, read, limit: taskStep.material.convention }));
        if (got.absent !== undefined) stop(`the convention document ${got.absent} is not in this checkout`);
        if (got.over) stop(`the convention documents would total ${got.over.total} characters; the limit is ${got.over.limit}, so the missing one cannot be handed over`);
        const heldAt = taskTrip(n, 'convention-not-read', chk.tree, { convention: got.docs });
        if (heldAt) return out({ built, tree: whole, held: heldAt });
        continue;
      }
      // task-test: the task's local commit on the last one, then its Test; a task that changed nothing commits nothing
      const commit = chk.noChange ? last : await step('commit', () => {
        const made = git(['-C', workDir, '-c', 'commit.gpgsign=false', 'commit-tree', chk.tree, '-p', last, '-m', `replay ${name} task ${n}`], ID_ENV);
        git(['-C', workDir, 'update-ref', 'HEAD', made]);
        return made;
      }, (msg) => `the local commit failed: ${msg}`);
      last = commit;
      startTree = chk.tree;
      const { tested, passed, firstTest } = await runTest(chk.tree);
      let f = null;
      if (!passed) {
        // a task's Test reads every file the task changed since it began (run-item's taskChanged: `kept` and those from `from`)
        const changed = withKept(workspace.changedFiles({ github, workDir, base: from, tree: chk.tree }));
        f = await failedTest({ name, tested, tree: chk.tree, commit, changed, base, github, workDir, itemDir, scratch, testCtx, projectCard, signal, deps, excused });
        if (f.excused) excusedPass(firstTest);
      }
      if (passed || f.excused) {
        // run-item's taskPassed: a task of a review note records on its note what review-notes.js's passedPatch gives (the last task
        // its fix, from `start` to the tested commit, with its files and card; an earlier split part its own files)
        const note = noteOf(fix, n);
        if (note) {
          const changedHere = workspace.changedFiles({ github, workDir, base: from, tree: chk.tree });
          patchNote(note.id, passedPatch(note, n, { changed: changedHere, commit, readCard: () => checkpoint.readCard(itemDir) }));
        }
        tasks = { ...tasks, built: [...tasks.built, n] };
        current = null;
        continue;
      }
      const final = { commit, tree: chk.tree };
      const heldAt = f.held || taskTrip(n, 'tests-failed', chk.tree, f.more);
      if (heldAt) return out({ built, tree: whole, final, held: heldAt });
    }
  };
  const notes = async (doc) => {
    const open = findings.openFindings(doc);
    // the engine's third-trip-back hold, cause finding (noteTrips): its found line, which the item's held words carry
    const over = notesHold(open.length, tasks.itemTrips, tripsPerItem);
    if (over) return over.found;
    const made = open.map((f, i) => ({ id: f.id, n: plan.tasks.length + 1 + i }));
    const list = [...plan.tasks];
    // noteTrips' door: a note's files pass door.js's pathReason, with the card and the release the plan check reads
    const door = { pathReason, card: projectCard, release: loadRelease({ process: proc }) };
    for (const [i, f] of open.entries()) {
      const task = noteTask(f, { ...plan, tasks: list }, { workDir, built: tasks.built, scrub: planStation.scrub, ...door });
      if (task.n !== made[i].n) stop(`review note ${f.id} would be task ${task.n}, not ${made[i].n}`);
      list.push(task);
    }
    await step('Build', () => { planMod.writePlan(itemDir, planMod.scrubPlan({ ...plan, tasks: list }, planStation.scrub)); readPlan(); });
    fix = { notes: made };
    noteDoc = doc;
    tasks = { ...tasks, itemTrips: tasks.itemTrips + open.length, trips: { ...tasks.trips, ...Object.fromEntries(made.map((x) => [x.n, 0])) } };
    current = null;
    return null;
  };
  return { run, notes, fix: () => fix };
}

// The Review step as the engine runs it (run-item's reviewPhase; each try judged by judge-try.js, as judgeReview judges
// it): up to the step's `tries`, an invalid
// reply, a dead worker or a silence uses a try and the next starts fresh, a ceiling's next try is handed the earlier
// try's account, and a fault or a stop is never tried again. Each try is handed `given` (the diff, and the open findings
// when there are any) and the open findings' `openIds`. On the medium route `given` is a function of the try's earlier account
// (review-read.js's sizeRead, sized as mediumRead sizes each try): -> { none } when no file fits, with no worker started.
// -> { reply, name, blocks }: every try's worker block.
async function reviewTries({ reviewCtx, material: given, openIds, workDir, signal, stepTries, overLimit, route = 'small' }) {
  const ends = [];
  const blocks = [];
  let why = null;
  for (;;) {
    const verdict = tries.afterEnds({ ends, silences: silencesInARow(ends), tries: stepTries });
    if (verdict.kind === 'fault') stop('the Review worker printed nothing in two tries in a row');
    if (verdict.kind !== 'next') stop(`the Review worker gave no usable reply in ${ends.length} tries (${why})`);
    const earlier = ends[ends.length - 1];
    const account = verdict.continued && earlier.account ? earlier.account : undefined;
    let material;
    if (typeof given === 'function') {
      const sized = await step('Review', () => given(account));
      if (sized.none) return { none: sized, blocks };
      ({ material } = sized);
    } else {
      material = { ...given };
      if (account !== undefined) material['earlier-try'] = account;
    }
    const read = await step('Review', () => review.runReview({ ctx: reviewCtx, try: ends.length + 1, material, openIds, signal, route }));
    // the medium route's only refusal is a plan over limits.medium.plan, not a diff (its diff is cut, never refused)
    if (read.refused) stop(route === 'medium' ? 'the plan is over the review material limit (limits.medium.plan)' : overLimit);
    const early = judgeTry.launchEnd(read);
    if (early && early.fault !== undefined) stop(`the Review worker gave no usable reply (${early.fault})`);
    if (early) stop(`the Review worker gave no usable reply (${read.outcome})`);
    blocks.push(read.block);
    const end = judgeTry.reviewEnd(read);
    if (end.passed) return { reply: read.reply, name: read.name, blocks };
    const { entry } = end;
    why = read.outcome === 'ended' ? (read.reply ? read.reply.why : 'no reply') : `${read.outcome}${read.reason ? ` (${read.reason})` : ''}`;
    ends.push(entry);
    judgeTry.continueEnd(entry, read, { workDir, ends: ends.length, tries: stepTries });
  }
}

// Whether the last of the used-up tries replied (ended, or reached a ceiling): then the hold is a measurement, as buildTries
// holds. A dead or silent last worker is an outage the harness could not run through, so the item is not run (#7210).
const replied = (ends) => ends.length > 0 && ['ended', 'ceiling'].includes(ends[ends.length - 1].outcome);

// The silent ends at the end of `ends`, as the engine's `restarts.silences` counts them.
function silencesInARow(ends) {
  let k = 0;
  for (let i = ends.length - 1; i >= 0 && tries.familyOf(ends[i]) === 'silence'; i -= 1) k += 1;
  return k;
}

// The plan station as the engine runs it (run-item's planPhase; the visit built by plan.js's planVisit, as the engine builds it,
// and each end read by plan.js's planEnd, the one decision both callers use, which run-item's judgePlan also calls): up to the
// step's `tries`. A reply that is not a plan, a dead worker or
// a silence uses a try and the next starts fresh; two tries with no plan hold the item (no-valid-card) when the last of them
// replied, as buildTries holds only a last end that ended; a dead or silent last worker is not run (#7210); a ceiling is final, never
// another try; a fault or a stop is never tried again. The visit's size is checked before the first launch and again whenever a
// refused try's reasons change it: a visit too large to send starts nothing (a refused try's reasons that would not fit are sent
// without them; planVisit does that) and ends at `too-large`. A passed plan is scrubbed, then written to plan.json in the item's folder.
// `ctx` carries the write tier's model and effort; `keyFiles` are the paths the issue names, read from `workDir`.
// -> { planState: 'written' | 'ceiling' | 'too-large' | null, held, reason?, tokens }: `held` with `planState` null is no valid
// plan in the step's tries, `reason` its words; `tokens` is every try's worker block summed.
// `missing` (the plan check's replan) is what the last plan left, handed in the visit; `priorEnds` are the plan ends already spent
// on this item (a replan's counts as one), so the step's tries are shared as the engine's `ends` share them. `ends` is returned.
// A try whose reply was refused hands its reasons (plan.js's refusalOf, the engine's) to the next try's visit, rebuilt and sized
// again with them as run-item's judgePlan and planPhase do; a dead or silent try leaves the last reasons as they were.
async function planTries({ ctx, itemDir, workDir, issue, keyFiles, conventions, proc, signal, scrub, missing, priorEnds = [] }) {
  const stepDef = workerSteps(proc).get(planMod.PLAN_STEP);
  const blocks = [];
  const ends = [...priorEnds];
  const done = (extra) => ({ held: false, ...extra, ends, tokens: sumTokens(...blocks) });
  let why = null;
  let visit = null;
  let refused;
  for (;;) {
    // the hold before the visit, as the engine's planPhase decides it: tries used up are held whatever the visit's size
    const verdict = tries.afterEnds({ ends, silences: silencesInARow(ends), tries: stepDef.tries });
    if (verdict.kind === 'fault') stop('the Plan worker printed nothing in two tries in a row');
    if (verdict.kind !== 'next') {
      // a hold with no launch here (a replan's end used the last try) names the last end's reason
      const last = why !== null ? why : (ends.length ? ends[ends.length - 1].reason : null);
      const words = `no usable plan in ${ends.length} tries${last === null ? '' : ` (${last})`}`;
      if (!replied(ends)) stop(`the Plan worker had ${words}`);
      return done({ planState: null, held: true, reason: words });
    }
    if (visit === null) {
      try {
        visit = planMod.planVisit({ proc, issue, workDir, keyFiles, conventions, missing, refused }); // the engine's own visit assembly, shared
      } catch (err) {
        // a convention over its limit is the engine's setup wait, so not run here; any other throw is a fault and surfaces as one
        if (err && err.code === planMod.PLAN_MATERIAL_OVER) stop(`the Plan visit could not be built: ${firstLine(err)}`);
        throw err;
      }
      if (!visit.fits) return done({ planState: 'too-large' });
    }
    const { doneWhen, input } = visit;
    const r = await step('Plan', () => planMod.runPlan({ ctx, try: ends.length + 1, input: input.text, doneWhen, signal }));
    if (r.setupFault) stop(`the Plan step could not start: ${r.detail}`);
    const end = planMod.planEnd(r);
    if (end.early) {
      if (end.early.fault !== undefined) stop(`the Plan step could not start: ${end.early.fault}`);
      stop(`the Plan worker was stopped (${end.early.interrupted})`);
    }
    blocks.push(r.block);
    if (end.ceiling) return done({ planState: 'ceiling' });
    if (end.passed) {
      await step('Plan', () => planMod.writePlan(itemDir, planMod.scrubPlan(end.plan, scrub)));
      return done({ planState: 'written' });
    }
    why = r.outcome === 'ended' ? (r.reply ? r.reply.why : 'no reply') : `${r.outcome}${r.reason ? ` (${r.reason})` : ''}`;
    ends.push(end.entry);
    const next = planMod.refusalOf(r);
    if (next !== null) { refused = next; visit = null; }
  }
}

// The split of task `n` as the engine runs it (run-item's splitPhase, the visit built by plan.js's splitVisit, each end read by
// splitEnd): up to plan.split's `tries`; a visit too large to start, or a plan over its material, gives the item back as large
// with no launch; a ceiling gives it back at once; two tries with no valid split hold it (no-valid-card). A passed split is
// scrubbed and written to plan.json. A refused try's reasons (plan.js's refusalOf) go to the next try's visit, rebuilt and sized
// again with them as run-item's judgeSplit and splitPhase do; a dead or silent try leaves the last reasons as they were. A partial
// card's Open text (`workLeft`, #7216) goes to every visit, the rebuilt one included.
// -> { passed: true, tokens } | { givenBack: words, tokens } | { held: reason, tokens }
async function splitTries({ ctx, itemDir, workDir, plan, n, doneWhen, proc, signal, scrub, workLeft }) {
  const stepDef = planMod.splitStep(proc);
  const blocks = [];
  const out = (extra) => ({ ...extra, tokens: sumTokens(...blocks) });
  const tooLarge = () => out({ givenBack: planCheck.largeWords('split-too-large', proc) });
  const ends = [];
  let why = null;
  let visit = null;
  let refused;
  for (;;) {
    const verdict = tries.afterEnds({ ends, silences: silencesInARow(ends), tries: stepDef.tries });
    if (verdict.kind === 'fault') stop('the split worker printed nothing in two tries in a row');
    if (verdict.kind !== 'next') {
      if (!replied(ends)) stop(`the split worker had no usable split in ${ends.length} tries (${why})`);
      return out({ held: `no usable split in ${ends.length} tries (${why})` });
    }
    if (visit === null) {
      try {
        visit = planMod.splitVisit({ proc, plan, n, doneWhen, workDir, refused, workLeft });
      } catch (err) {
        if (err && err.code === planMod.PLAN_MATERIAL_OVER) return tooLarge();
        throw err;
      }
      if (!visit.fits) return tooLarge();
    }
    const r = await step('Plan', () => planMod.runSplit({ ctx, try: ends.length + 1, input: visit.input.text, plan, n, doneWhen, signal }));
    if (r.setupFault) stop(`the split step could not start: ${r.detail}`);
    const end = planMod.splitEnd(r);
    if (end.early) {
      if (end.early.fault !== undefined) stop(`the split step could not start: ${end.early.fault}`);
      stop(`the split worker was stopped (${end.early.interrupted})`);
    }
    blocks.push(r.block);
    if (end.ceiling) return out({ givenBack: planCheck.largeWords('split-ceiling', proc) });
    if (end.passed) {
      await step('Plan', () => planMod.writePlan(itemDir, planMod.scrubPlan(end.plan, scrub)));
      return out({ passed: true });
    }
    why = r.outcome === 'ended' ? (r.reply ? r.reply.why : 'no reply') : `${r.outcome}${r.reason ? ` (${r.reason})` : ''}`;
    ends.push(end.entry);
    const next = planMod.refusalOf(r);
    if (next !== null) { refused = next; visit = null; }
  }
}

// The plan check as the engine runs it (run-item's planCheckPhase and splitPhase; the verdict is plan-check.js's checkPlan, the
// size of a task's build visit its sizeOfTaskFor, the path reason door.js's pathReason, all shared): a passed plan goes on to
// Build; a task that does not fit a build visit is split by the planner, up to limits.medium.splits splits, and the changed plan
// is checked again; a replan re-runs the plan visit with what the plan missed, its try counted against plan.write's tries
// (`planned` carries the plan visit's own ends); a give-back (large, a protected path, a need no engine worker may meet) ends the
// item with its need. A replan's tokens are the returned `tokens`, which the caller adds to the plan's (the write model's); the
// splits' are `splitTokens`, kept apart, as a split visit runs on the split model.
// `splits` is the item's splits so far (a task's split at Build checks the plan again, taskBuilds), as the engine's cp.splits.
// `reviewFix` (taskBuilds' review notes) and `split` ({ n, of }, the split at Build that asks this check) give the note tasks the
// check does not count against limits.medium.tasks, as planCheckPhase's noteTasks.
// `buildSplit` ({ n, of }: a split at Build of task n of a plan of `of` tasks, while a task is built): a replan, or a split of a
// task that split did not make, gives the item back as large at Build, as planCheckPhase does (no renumbering is right then).
// -> { verdict: 'passed' | 'given-back' | 'held', need?, words?, reason?, planState?, splits, ends, tokens, splitTokens (null: no split ran) }:
// `ends` the plan visit's ends, a replan's included
async function planCheckTries({ ctx, splitCtx, itemDir, workDir, issue, keyFiles, conventions, proc, projectCard, signal, scrub, planned, splits: splitsSoFar = 0, buildSplit = null, reviewFix = null, split = null }) {
  const doneWhen = planMod.doneWhenLines(issue);
  const release = loadRelease({ process: proc });
  const sizeOfTask = planCheck.sizeOfTaskFor({ proc, issue, card: projectCard, workDir });
  const blocks = [];
  const splitBlocks = [];
  let planState = planned.planState;
  let ends = planned.ends || [];
  let splits = splitsSoFar;
  const finish = (extra) => ({ splits, ends, ...extra, tokens: sumTokens(...blocks), splitTokens: splitBlocks.length ? sumTokens(...splitBlocks) : null });
  const givenBack = ({ need, words }) => finish({ verdict: 'given-back', need, words, planState });
  const noRenumber = () => givenBack({ need: 'large', words: planCheck.largeWords('no-renumber', proc, 'build') });
  for (;;) {
    const plan = planState === 'written' ? planMod.readPlan(itemDir, { doneWhenCount: doneWhen.length }) : null;
    // the review notes' tasks are not the planner's (planCheckPhase's noteTasks): numbered as the split of task `split.n` renumbers them
    const noteTasks = plan ? noteTaskNumbers(reviewFix, split, plan.tasks.length) : [];
    const v = planCheck.checkPlan({ proc, plan, doneWhen, card: projectCard, planState, pathReason, sizeOfTask, release, noteTasks });
    switch (v.kind) {
      case 'passed': return finish({ verdict: 'passed', planState });
      case 'split': {
        // no split left is decided here, as the engine's planCheckPhase decides it: checkPlan reads no splits count. The split was asked
        // because a task does not fit a visit: the Plan sentence, as planCheckPhase words it at either station
        if (planCheck.noSplitLeft(splits, proc)) return givenBack(planCheck.givingBack({ kind: 'give-back-large', cause: 'no-split-left' }, proc, 'plan'));
        if (buildSplit && !(v.tasks[0] >= buildSplit.n && v.tasks[0] <= buildSplit.n + plan.tasks.length - buildSplit.of)) return noRenumber();
        const s = await splitTries({ ctx: splitCtx, itemDir, workDir, plan, n: v.tasks[0], doneWhen, proc, signal, scrub });
        splitBlocks.push({ tokens: s.tokens });
        if (s.givenBack) return givenBack({ need: 'large', words: s.givenBack });
        if (s.held) return finish({ verdict: 'held', reason: s.held, planState });
        splits += 1;
        break;
      }
      case 'give-back-large':
      case 'give-back-path':
      case 'give-back-need': return givenBack(planCheck.givingBack(v, proc, buildSplit ? 'build' : 'plan'));
      case 'replan': {
        if (buildSplit) return noRenumber();
        const { text, end } = planCheck.replanOf(v.missing, proc); // the engine's own missing text and plan end, shared
        const again = await planTries({ ctx, itemDir, workDir, issue, keyFiles, conventions, proc, signal, scrub, missing: text, priorEnds: [...ends, end] });
        blocks.push({ tokens: again.tokens });
        ends = again.ends;
        if (again.held) return finish({ verdict: 'held', reason: again.reason, planState: again.planState });
        planState = again.planState;
        break;
      }
      default: throw new Error(`the plan check gave a verdict this harness does not know: ${v.kind}`);
    }
  }
}

async function score({ item, root, scratch, proc, card, models, route, deps, signal, weights = null, wider = false, scrub = (t) => String(t) }) {
  const n = item.name;
  const number = Number(n);
  const itemDir = path.join(scratch, 'items', `replay-${n}`);
  const workDir = path.join(itemDir, 'work');
  const { base } = item;

  // 1. the clone, at the base commit: a new repository that fetched the base and its history alone, by this checkout's
  // path given once on the command line. It has no remote, no FETCH_HEAD, no object of a commit after the base and no ref
  // but HEAD and INTEGRATION_REF, which is the base itself, so the workers cannot reach the item's merged answer or find the
  // path of this checkout, and the affected-test command measures the change from the base as the engine's clone does.
  const cloneFailed = (msg) => `the replay clone failed: ${msg}`;
  await step('clone', () => {
    fs.mkdirSync(itemDir, { recursive: true });
    git(['init', '--quiet', workDir]);
    // a root that is not a repository is the clone's failure; the ceiling keeps git from finding one above it
    git(['-C', root, 'rev-parse', '--git-dir'], { GIT_CEILING_DIRECTORIES: path.dirname(root) });
  }, cloneFailed);
  try { git(['-C', root, 'cat-file', '-e', '--end-of-options', `${base}^{commit}`]); } catch (_) { stop(`the base commit ${base} is not in this checkout`); }
  // A want of a commit no ref points at is served by protocol v2 only (v0 and v1 refuse an unadvertised object), so the
  // fetch names v2 whatever the user's git config says; any failure here is git's own first line.
  await step('clone', () => {
    git(['-c', 'protocol.version=2', '-C', workDir, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--end-of-options', root, base]);
    git(['-C', workDir, 'checkout', '--quiet', '--detach', base]);
    git(['-C', workDir, 'update-ref', INTEGRATION_REF, base]);
  }, cloneFailed);

  // 2. the card: the base commit's tests.affected, else the current card's
  const projectCard = await step('card', () => cardFor(workDir, card));

  // 3. the material and the checkpoint
  // Stands in for the engine's GitHub client (claim.js createGithub), which these steps need only for git's environment
  // and a scrub. The scrub is the identity: the harness scrubs once, at the edge, so a second scrubber here would
  // relabel paths the edge scrubber names.
  const github = { gitEnv: cleanEnv, scrub: (t) => String(t) };
  const material = await step('material', () => {
    const convention = paths.conventionsFor(admit.keyFilesOf({ body: item.issue, labels: [] }), card.conventions)
      .map((c) => ({ read: c.read, text: fs.readFileSync(path.join(root, c.read), 'utf8') }));
    const as = (m) => `${m.model}/${m.effort}`;
    // `commit` is the base, as the engine's own checkpoint holds it once schedule · workspace is done: the checkpoint's
    // validator takes a string only, never null.
    checkpoint.writeCheckpoint(itemDir, {
      v: 1, item: `replay#${n}`, process: `${proc.process}@${proc.version}`, route, card: 'replay', branch: `item/${n}-1`,
      models: Object.fromEntries(Object.entries(models).map(([k, m]) => [k, as(m)])), commit: base, pushed: false,
      last: { station: 'schedule', step: 'workspace', try: 1 }, roundTrips: 0, restarts: {}, worker: null, pr: null,
      base, starts: 0, startCard: null,
    }, deps.now);
    // The engine hands the issue body as `issue` and the title in the card slot: drop the heading `title` was taken from.
    const issueText = item.issue.split(/\r?\n/)[0].startsWith('# ') ? item.issue.replace(/^[^\n]*\n?(?:[ \t\r]*\n)*/, '') : item.issue;
    return { issue: issueText, convention };
  });

  // 4. Build
  const ctx = {
    proc, itemDir, workDir, settingsDir: path.join(scratch, 'settings'), outDir: itemDir, number, title: item.title,
    account: 'replay', model: models.implement.model, effort: models.implement.effort, github, projectCard,
    launchWorker: deps.launchWorker, now: deps.now, wider: wider === true, // run-item passes `wider: admitted.wider === true`
  };
  // points: each station's tokens under its model's family (summed when the same); pairs are [blocks, model]
  const pointsOver = (pairs) => {
    if (!weights) return null;
    const tokensByKey = {};
    for (const [blocks, m] of pairs) {
      const key = familyOf(m) || m;
      const t = sumTokens(...blocks);
      const into = tokensByKey[key] || (tokensByKey[key] = Object.fromEntries(TOKEN_KINDS.map((k) => [k, 0])));
      for (const k of TOKEN_KINDS) into[k] += t[k];
    }
    return pointsOf(tokensByKey, weights);
  };

  // 4a. the plan station, on the medium route only (run-item's planPhase, before Build): the planner's ctx takes its model and
  // effort from the write tier as Build's takes its from implement. Anything but a written plan ends the item here, with
  // nothing tested or reviewed: a plan that did not come is a measurement, and its line is the item's.
  let planned = null;
  let planStation = null; // what a task's split at Build needs of the plan station (taskBuilds)
  let splitTokens = null; // the split visits' tokens, under the split model (a split runs on models.split, never the write tier)
  const planBlocks = () => (planned ? [{ tokens: planned.tokens }] : []);
  const splitBlocks = () => (splitTokens ? [{ tokens: splitTokens }] : []);
  const planPairs = () => [...(planned ? [[planBlocks(), models.write.model]] : []), ...(splitTokens ? [[splitBlocks(), models.split.model]] : [])];
  if (route === 'medium') {
    if (!models.write) stop('the models hold no write tier for the medium route');
    // reviewPhase reads the change again while reviewReads.change < limits.medium.reviewReads, and routePhase sends the open findings
    // after a note wave through tripBack('finding'); neither is mirrored, so a figure above 1 is not scored half
    if (proc.limits.medium.reviewReads > REVIEW_READS_MAX) stop('limits.medium.reviewReads above 1 is not mirrored');
    if (!models.task) stop('the models hold no task tier for the medium route');
    planned = await planTries({
      ctx: { ...ctx, model: models.write.model, effort: models.write.effort }, itemDir, workDir, issue: material.issue,
      keyFiles: admit.keyFilesOf({ body: item.issue, labels: [] }), conventions: material.convention, proc, signal, scrub,
    });
    // 4a'. the plan check (run-item's planCheckPhase and splitPhase), on any plan visit that was not held: a written plan's replans
    // join the plan's tokens, its splits are kept apart (splitTokens); a visit that ended at the ceiling or was too large to send is given back as large there
    let check = null;
    if (!planned.held) {
      if (planned.planState === 'written' && !models.split) stop('the models hold no split tier for the medium route');
      check = await planCheckTries({
        ctx: { ...ctx, model: models.write.model, effort: models.write.effort }, splitCtx: models.split ? { ...ctx, model: models.split.model, effort: models.split.effort } : null,
        itemDir, workDir, issue: material.issue, keyFiles: admit.keyFilesOf({ body: item.issue, labels: [] }), conventions: material.convention,
        proc, projectCard, signal, scrub, planned,
      });
      splitTokens = check.splitTokens;
      planned = { ...planned, tokens: sumTokens({ tokens: planned.tokens }, { tokens: check.tokens }), planState: check.planState, ...(check.verdict === 'held' ? { held: true, reason: check.reason } : {}) };
    }
    if (planned.planState !== 'written' || (check && check.verdict !== 'passed')) {
      const line = {
        item: n, testsFirstTime: false, filesChanged: [], filesBesideMerged: [], tokens: sumTokens(...planBlocks(), ...splitBlocks()), findings: null,
        ...(planned.held ? { held: planned.reason } : {}), ...(check && check.verdict === 'given-back' ? { givenBack: check.need, givenBackWords: check.words } : {}),
      };
      const judged = { ceilings: planned.planState === 'ceiling' ? 1 : 0, trips: 0, testsLastTime: false, planState: planned.planState };
      const { pass, failed } = passOf({ ...line, ...judged });
      const ended = check && check.verdict === 'given-back' ? 'the item was given back at Plan' : 'the plan station ended the item';
      return { ...line, route, pass, ...(failed ? { failed } : {}), ...judged, mergedTests: `not laid over: ${ended}`, points: pointsOver(planPairs()) };
    }
    planStation = {
      ctx: { ...ctx, model: models.write.model, effort: models.write.effort }, splitCtx: { ...ctx, model: models.split.model, effort: models.split.effort },
      keyFiles: admit.keyFilesOf({ body: item.issue, labels: [] }), doneWhen: planMod.doneWhenLines(material.issue), ends: check.ends, splits: check.splits, scrub,
    };
  }
  // 4-7. Build and its checks, a local commit of the tree it left, the affected tests on it, and Review of the diff, visit
  // by visit, with the trips back in the engine's order and on its one counter: run-item's testPhase sends failing tests
  // back with their output (`failing-output`), and routePhase an open finding after Review (`finding`, findingMaterial),
  // each through tripBack, which holds the item instead past `roundTrips` (a third trip back); Review is handed the open
  // findings and their ids as reviewPhase hands them, and the open findings over the limit a worker can be handed hold the
  // item (findingsOver) before Review and again after its pass. A failing Test is first run on the base, as testPhase does
  // through baseTest.compareWithBase: a green base takes the tests-failed trip, a red one holds the item with no trip (the
  // failure is the setup's), and a base run that was stopped or could not run is not run. A held Build, or a trip past the
  // limit, is still tested and reviewed once on the tree it left, and goes no further.
  // On the medium route every Build is taskBuilds' (one task a visit, each task's Test and the whole change's inside it): the
  // tree it leaves goes to Review untested again when a Test ran on it (`final`). A finding after Review goes back to a task, as
  // run-item's tripBack sends it through taskTrip (the current task, else the last), on the task and item trip counts, and the
  // next run of the same taskBuilds builds it; the line's `trips` adds the task trips to the roundTrips counter, unused there.
  // Review's own read on the medium route follows reviewPhase's medium branch (#7024): the change is sized in tokens and cut at
  // whole files (review-read.js's sizeRead, as mediumRead sizes it), never held for its size, and with no room for the first file no
  // worker is started. An open note after it does not go back to the last task as the small route's finding does: as routePhase's
  // noteTrips, each becomes a task of its own (taskBuilds' notes), one trip each, built as any task, and then each note's own fix is
  // read once (fixRead: the diff from the commit its task began at to the one its Test passed at, limited to the task's files,
  // that note alone as the finding, in note order); what is still open after its read is listed (fixRouted).
  const reviewStep = review.readStep(proc);
  const overLimit = 'the diff is over the review material limit';
  const findingsOver = (size) => `the open findings are ${size} characters; the limit a worker can be handed is ${reviewStep.material.finding}`;
  const streams = [];
  const buildBlocks = [];
  const reviewBlocks = [];
  let handed = material;
  let start = null;
  let trips = 0;
  let taskTrips = 0;
  let tasker = null; // the medium route's task builds (taskBuilds), kept across Review's trips back
  let wave = false; // the medium route's review notes are tasks, built; their fixes are read next
  let changeReads = 0; // the change reads made: reviewReads.change, which noteTrips and the no-room end set to 1
  const { reviewReads } = proc.limits.medium;
  let ceilings = 0;
  let doc = null;
  let testsFirstTime = null;
  let testsLastTime = false;
  const excused = new Set(); // the failing tests failedTest's backstop excused, every Test of the item's
  let held;
  let givenBack; // the need of a Build give-back: the item goes no further, as the engine's give-back act ends it
  let givenBackWords; // the words that give-back carries (a split's or a plan check's; a card's Needs give-back has none)
  let issueOver; // the issue over Build's material limit: no worker starts, and the item fails with these words
  let changed = [];
  let final = null; // the last local commit and its tree, where the merged change's tests are laid over
  // the card Review is handed: the last Build's card, null for the slot of "#{n} {title}"
  const reviewCtx0 = (built) => ({ ...ctx, model: models.read.model, effort: models.read.effort, card: built && built.card && built.card.text ? built.card.text : null });
  // reviewPhase's mediumRead as a function of a try's earlier account: the change of `base`..`commit` (limited to `paths`), sized beside the
  // card's slot, plan.json's text and the finding; the sizing is review-read.js's, shared with the engine
  const mediumGiven = ({ base: from, commit: to, paths = null, card, finding }) => {
    const change = reviewRead.changePieces({ github, workDir }, { base: from, commit: to, paths });
    const plan = fs.readFileSync(path.join(itemDir, 'plan.json'), 'utf8');
    const slot = card === null ? `#${number} ${item.title}` : card;
    return (earlierTry) => reviewRead.sizeRead({ proc, plan, slot, change, finding, earlierTry });
  };
  // run-item's fixRead and fixRouted over the notes in order: each note's fix is read limits.medium.fixReads times, on its own,
  // sent its note while it is open (review-notes.js's fixMaterial); a fix read with no room is no worker; after a read the notes
  // still open (but those whose fix is still to be read) are listed (review-notes.js's fixRouting).
  // -> findings.json as it stands after the last read
  const fixReads = async ({ doc: doc0, commit: last, tasker: t, reviewCtx: rc, reviewBlocks: blocksOut }) => {
    const { fixReads: perNote } = proc.limits.medium;
    const whole = reviewRead.changePieces({ github, workDir }, { base, commit: last }).pieces.map((p) => p.text).join('');
    const reads = {};
    let now = doc0;
    for (const note of t.fix().notes) {
      for (let k = 0; k < perNote; k += 1) {
        if (note.to === undefined) stop(`review note ${note.id}'s fix has no tested commit`);
        const card = note.card === '' ? null : note.card;
        const { finding, openIds } = fixMaterial(now, note.id);
        const got = await reviewTries({
          reviewCtx: { ...rc, card }, openIds, workDir, signal, stepTries: reviewStep.tries, overLimit, route,
          material: mediumGiven({ base: note.from, commit: note.to, paths: note.files, card, finding }),
        });
        if (!got.none) {
          blocksOut.push(...got.blocks);
          const prev = now;
          now = await step('Review', () => findings.mergePass(prev, got.reply.reply, { hunks: findings.hunksOf(whole), worker: got.name, workDir }));
        }
        const { listed } = fixRouting(now, t.fix().notes, note.id, { fixReads: perNote, readsOf: (x) => reads[x.id] || 0 });
        reads[note.id] = (reads[note.id] || 0) + 1;
        for (const f of listed) f.state = 'listed';
      }
    }
    return now;
  };
  for (;;) {
    let visit;
    if (route === 'medium') {
      if (!tasker) {
        tasker = taskBuilds({
          ctx: { ...ctx, model: models.task.model, effort: models.task.effort }, name: n, itemDir, workDir, github, base, proc, projectCard, issue: material.issue,
          conventions: material.convention, material, trips, signal, deps, scratch, root, planStation, excused,
        });
      }
      visit = await tasker.run();
      taskTrips = visit.taskTrips;
      planned = { ...planned, tokens: sumTokens({ tokens: planned.tokens }, ...visit.planBlocks) };
      if (visit.splitBlocks.length) splitTokens = sumTokens(...splitBlocks(), ...visit.splitBlocks);
    } else visit = await buildVisits({ ctx, itemDir, workDir, github, base, material: handed, start, trips, streams, signal, proc, projectCard, root, deps });
    buildBlocks.push(...visit.blocks);
    ceilings += visit.ceilings;
    ({ trips, held, givenBack } = visit);
    givenBackWords = visit.words;
    issueOver = visit.overLimit;
    handed = visit.material;
    // a Build that ended with no change is scored as it is: nothing to test, and Review is not run on an empty diff; a give-back
    // and an issue over the material limit likewise
    if (givenBack || issueOver || visit.empty) { changed = []; break; }
    const { built, tree } = visit;
    changed = tree.changed;
    // tripBack: a trip within the limit hands the next visit `more` and starts it from the tested tree and the last
    // worker's card; past the limit it holds the item
    const tripBack = (reason, more) => {
      if (trips < proc.roundTrips) {
        trips += 1;
        // the one-trip `limit-note` is carried by no trip but the one that sets it: checkpoint.carriedMaterial drops it, as
        // run-item's materialOf does
        handed = { ...checkpoint.carriedMaterial(handed), ...more };
        start = { tree: tree.tree, card: checkpoint.readCard(itemDir) };
        return true;
      }
      held = thirdTrip(reason);
      return false;
    };

    // a local commit of that tree, then the affected tests on it (taskBuilds' tree was committed and tested already)
    let commit;
    let tested = null;
    const testCtx = { github, workDir, itemDir, outDir: itemDir, proc, projectCard };
    if (visit.final) {
      ({ commit } = visit.final);
      final = visit.final;
    } else {
      commit = await step('commit', () => {
        const made = git(['-C', workDir, '-c', 'commit.gpgsign=false', 'commit-tree', tree.tree, '-p', base, '-m', `replay ${n}`], ID_ENV);
        git(['-C', workDir, 'update-ref', 'HEAD', made]);
        return made;
      }, (msg) => `the local commit failed: ${msg}`);
      final = { commit, tree: tree.tree };
      tested = await step('Test', () => testStep.runTest({
        ctx: testCtx, tree: tree.tree, signal, runTestCommand: deps.runTestCommand,
        runInstallCommand: deps.runInstallCommand, openPackages: deps.openPackages,
      }));
      if (tested.setupFault) stop(`the test command could not run on its commit: ${tested.detail || 'no detail given'}`);
      if (tested.outcome === 'interrupted') stop(`the test command was stopped (${tested.reason})`);
    }
    // a task's Test that ran before a hold at Build is the item's first
    if (testsFirstTime === null && visit.testsFirstTime !== undefined) testsFirstTime = visit.testsFirstTime;
    const passed = tested ? tested.outcome === 'passed' : visit.testsLastTime;
    const firstTest = testsFirstTime === null;
    if (firstTest) testsFirstTime = passed;
    testsLastTime = passed;
    // run-item's testPhase, a failed Test with a base (failedTest): the sandbox-refusal check, then the base comparison; a trip
    // goes on the one counter. A failed Test of taskBuilds' always holds the item, so it takes neither.
    if (!passed && !held && tested) {
      const f = await failedTest({ name: n, tested, tree: tree.tree, commit, changed, base, github, workDir, itemDir, scratch, testCtx, projectCard, signal, deps, excused });
      if (f.excused) {
        // the backstop excused every failure: the Test reads as passed, the item's first one too when it was this one
        if (firstTest) testsFirstTime = true;
        testsLastTime = true;
      } else if (f.held) held = f.held;
      else if (tripBack('tests-failed', f.more)) continue;
    }

    // the medium route's note tasks are built: the fix of each note is read, once and on its own (reviewPhase's fixRead and
    // routePhase's fixRouted), unless the item was held building them
    // (reviewPhase reads the change while reviewReads.change < limits.medium.reviewReads; with every read spent and no note a task,
    // the item is not reviewed, which the engine calls a damaged checkpoint)
    if (route === 'medium' && changeReads >= reviewReads) {
      if (!wave) stop('every review read of the change is spent, yet the item is not reviewed');
      if (!held) {
        doc = await fixReads({ doc, commit, tasker, reviewCtx: reviewCtx0(built), reviewBlocks });
      }
      break;
    }

    // Review of the diff, handed the open findings. The size check before it mirrors reviewPhase's own check before the
    // launch; doc changes only in mergePass, after which routePhase's check below asks the same, so it is a guard only.
    if (findings.openSize(doc) > reviewStep.material.finding) { held = held || findingsOver(findings.openSize(doc)); break; }
    const diff = await step('Review', () => {
      // the change's text, as routePhase places hunks from it on the medium route (file by file when git cannot hand it back whole)
      if (route === 'medium') return reviewRead.changePieces({ github, workDir }, { base, commit }).pieces.map((p) => p.text).join('');
      let text;
      try { text = workspace.diffText({ github, workDir, base, commit }); } catch (err) {
        if (!(err instanceof workspace.WorkspaceError)) throw err;
        if (err.code === 'too-large') stop(overLimit);
        stop(`git diff failed: ${firstLine(err).replace(/^git diff failed: /, '')}`);
      }
      if (text.length > reviewStep.material.diff) stop(overLimit);
      return text;
    });
    const open = findings.openFindings(doc);
    const reviewCtx = reviewCtx0(built);
    // (built is null only for a medium item held at a task split before any try of the split task launched: no card to hand)
    const given = route === 'medium'
      ? mediumGiven({ base, commit, card: reviewCtx.card, finding: open.length ? findings.findingMaterial(doc) : undefined })
      : (open.length ? { diff, finding: findings.findingMaterial(doc) } : { diff });
    const read = await reviewTries({ reviewCtx, material: given, openIds: open.map((f) => f.id), workDir, signal, stepTries: reviewStep.tries, overLimit, route });
    reviewBlocks.push(...read.blocks);
    // reviewPhase's no-room end: no worker, no reply merged, the change read spent (the engine writes findings.json with nothing
    // open for Merge's facts, its open findings listed; here doc is still null, the change being read once, before any note)
    changeReads = 1;
    if (read.none) break;
    const prev = doc;
    doc = await step('Review', () => findings.mergePass(prev, read.reply.reply, { hunks: findings.hunksOf(diff), worker: read.name, workDir }));
    if (findings.openFindings(doc).length > 0 && !held) {
      const size = findings.openSize(doc);
      if (size > reviewStep.material.finding) { held = findingsOver(size); break; }
      if (route === 'medium') {
        // routePhase's noteTrips: each open note a task, or the hold (all or nothing against the item's trips)
        held = await tasker.notes(doc);
        if (!held) { wave = true; changeReads = 1; continue; }
      } else if (tripBack('finding', { finding: findings.findingMaterial(doc) })) continue;
    }
    break;
  }

  // 8. the line, then the harness's verdict on it
  const line = {
    item: n, testsFirstTime: testsFirstTime === true, filesChanged: changed, filesBesideMerged: changed.filter((f) => !item.mergedFiles.includes(f)),
    tokens: sumTokens(...buildBlocks, ...reviewBlocks, ...planBlocks(), ...splitBlocks()), findings: doc, ...(held ? { held } : {}),
    ...(givenBack ? { givenBack, ...(givenBackWords !== undefined ? { givenBackWords } : {}) } : {}), ...(issueOver ? { overLimit: issueOver } : {}),
    ...(excused.size > 0 ? { excusedTests: [...excused].sort() } : {}),
  };
  const judged = { ceilings, trips: trips + taskTrips, testsLastTime, ...(planned ? { planState: planned.planState } : {}) };
  // points: Build's tokens under the implement model's family (the task model's on the medium route, whose every Build visit is a
  // task's), Review's under the read model's, the plan's under the write model's and the splits' under the split model's
  const buildModel = route === 'medium' ? models.task.model : models.implement.model;
  const points = pointsOver([[buildBlocks, buildModel], [reviewBlocks, models.read.model], ...planPairs()]);
  // a measurement beside the pass, never part of it: the merged change's own test files, laid over the final tree
  let mergedTests;
  if (givenBack) mergedTests = 'not laid over: the item was given back at Build';
  else if (issueOver) mergedTests = 'not laid over: the issue is over the material limit, so no Build worker started';
  else if (final === null) mergedTests = 'not laid over: Build left no change';
  else mergedTests = await layOver({ item, workDir, itemDir, github, base, commit: final.commit, tree: final.tree, proc, projectCard, signal, deps, scrub });
  const { pass, failed } = passOf({ ...line, ...judged });
  return { ...line, route, pass, ...(failed ? { failed } : {}), ...judged, mergedTests, points };
}

// -> { line } | { notRun }. Never throws.
async function scoreItem({ item, root, scratch, proc, card, models, scrub, route = 'small', deps = {}, signal, weights = null, wider = false }) {
  const seams = {
    launchWorker: deps.launchWorker || worker.launchWorker,
    runTestCommand: deps.runTestCommand || worker.runTestCommand,
    runInstallCommand: deps.runInstallCommand || worker.runInstallCommand,
    openPackages: deps.openPackages || worker.openPackages,
    now: deps.now || (() => new Date()),
    // a caller that passes no warn still sees a skipped check, on stderr and scrubbed
    warn: deps.warn || ((line) => process.stderr.write(`${scrub(line)}\n`)),
  };
  try {
    const line = await score({ item, root, scratch, proc, card, models, route, deps: seams, signal, weights, wider, scrub });
    return { line: scrubDeep(line, scrub) };
  } catch (err) {
    const reason = err instanceof NotRun ? err.message : `the scoring threw: ${firstLine(err)}`;
    return { notRun: scrub(reason) };
  }
}

// The harness's pass rule, one closed rule over the printed line: the first failing condition of seven, in this order, is
// named; none failing is a pass. The second is a plan station that wrote no plan (medium route only), named after
// `held`. A listed finding is not open, so it does not fail the item (findings.openFindings).
// `overLimit` is the engine's words for an issue over Build's material limit: no worker started, and the line has no
// files, no Test and no Review.
// `givenBack` is the need when a Build worker's card gave the item back on its Needs line (under --wider); the line then
// has no files, no Test and no Review. Trips back to Build are counted in `trips` and do not fail the item. `ceilings` counts visits that ended at the ceiling;
// `testsLastTime` is true only when the last Test step passed (false when none ran).
function passOf(line) {
  if (line.held) return { pass: false, failed: `held: ${line.held}` };
  // a plan station that did not write a plan (medium route only; a small line has no planState)
  if (line.planState !== undefined && line.planState !== 'written') return { pass: false, failed: `the plan station ended at ${line.planState}` };
  if (line.givenBack) return { pass: false, failed: 'given back' };
  if (line.overLimit) return { pass: false, failed: `the issue is over the material limit (${line.overLimit})` };
  if (line.ceilings > 0) return { pass: false, failed: 'a visit ended at the ceiling' };
  if (line.testsLastTime !== true) return { pass: false, failed: 'the Test step failed' };
  if (line.findings && findings.openFindings(line.findings).length > 0) return { pass: false, failed: 'a finding left as is' };
  return { pass: true };
}

// The stations of a route the harness replays. Only the keys are read (unreplayable); each value only names, for the
// reader, the harness step that takes the station ('end': nothing to replay, the harness stops there), and nothing
// dispatches on them. A route with a station not named here is refused by the CLI, not scored half.
const STATIONS = Object.freeze({ schedule: 'setup', plan: 'plan', build: 'build', test: 'test', review: 'review', merge: 'end', accept: 'end' });

// The first station of `stations` that the harness cannot replay, or null.
function unreplayable(stations) {
  return stations.find((s) => !Object.prototype.hasOwnProperty.call(STATIONS, s)) ?? null;
}

module.exports = { scrubOf, scrubDeep, scoreItem, passOf, STATIONS, unreplayable };
