'use strict';
// Scores one replay item. In a throwaway clone of this checkout that holds the item's base commit and its history and
// nothing later (no remote, no other ref: the item's merged answer is not in it), at that commit, it runs the engine's own
// Build worker step and the convention check after it (with its trip back to Build), then the project card's
// affected-test step on a local commit of what Build left (nothing is
// pushed), then the Review worker step, and returns one scoring line or a not-run reason. A Build whose workers ended
// with no change is a measurement, not a failure: its line has testsFirstTime false, no files, Build's tokens, findings
// null (no Review of an empty diff) and `held`. A not-run reason is for what the harness could not run; every failure, a
// throw included, is one, and later steps do not run. Every string returned passes `scrub`, so no local path leaves here.
//
// The harness's own git calls (the clone, the checkout, the local commit) go through execFileSync with an environment
// stripped of GIT_* and of the GitHub tokens, hooks and templates off, as tools/engine-measure.js does; the engine's own
// calls go through its modules.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const build = require('../../plugin/bin/lib/engine/build');
const testStep = require('../../plugin/bin/lib/engine/test-step');
const review = require('../../plugin/bin/lib/engine/review');
const findings = require('../../plugin/bin/lib/engine/findings');
const workspace = require('../../plugin/bin/lib/engine/workspace');
const checkpoint = require('../../plugin/bin/lib/engine/checkpoint');
const paths = require('../../plugin/bin/lib/engine/paths');
const admit = require('../../plugin/bin/lib/engine/admit');
const { parseProjectCard, workerSteps, TOKEN_KINDS } = require('../../plugin/bin/lib/engine/shapes');
const worker = require('../../plugin/bin/lib/engine/worker');
const tries = require('../../plugin/bin/lib/engine/tries');
const judgeTry = require('../../plugin/bin/lib/engine/judge-try');
const { escapeRegExp } = require('../../plugin/bin/lib/shared-primitives');

const CARD_FILE = path.join('.claude-tweaks', 'project-card.yml');
const IDENTITY = { name: 'replay', email: 'replay@localhost' };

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

// The environment every git call of the harness runs in, and the one the engine's workspace calls get.
function cleanEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'GH_TOKEN' && k !== 'GITHUB_TOKEN'));
}

function git(args, extraEnv = {}) {
  return execFileSync('git', ['-c', 'core.hooksPath=', '-c', 'init.templateDir=', ...args], {
    env: { ...cleanEnv(), ...extraEnv }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

// The first line of what a failure says: git's own stderr when there is one, else the error's message.
function firstLine(err) {
  const stderr = err && typeof err.stderr === 'string' ? err.stderr.trim() : '';
  const text = stderr || (err && (err.message || err.code)) || String(err);
  return String(text).split('\n')[0];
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
// -> { built, tree, blocks, held?, empty? }: the passing or held try, the tree it left, and every try's worker block.
async function buildTries({ ctx, itemDir, workDir, github, base, material, signal, stepTries, start: from = null, streams, deps = {} }) {
  const ends = [];
  const blocks = [];
  let start = from || { tree: git(['-C', workDir, 'rev-parse', `${base}^{tree}`]), card: null }; // the recorded start, until a try is continued
  let why = null;
  let last = null;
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
    if (tree.noChange) return { built: last, tree, blocks, held: empty, empty: true };
    return { built: last, tree, blocks, held };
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
      const verdict = tries.afterEnds({ ends, silences: silencesInARow(ends), tries: stepTries });
      if (verdict.kind === 'fault') stop('the Build worker printed nothing in two tries in a row');
      if (verdict.kind !== 'next') {
        const notRun = `the Build worker had no usable end in ${ends.length} tries (${why})`;
        const said = `no usable end in ${ends.length} tries`;
        const empty = `${said} (${why.endsWith('no change') ? why : `${why} with no change`})`;
        if (['ended', 'ceiling'].includes(ends[ends.length - 1].outcome)) return heldOr({ held: `${said} (${why})`, empty, notRun });
        stop(notRun);
      }
      const earlier = ends[ends.length - 1];
      await step('Build', () => startFrom({ itemDir, workDir, github, now: ctx.now, start }));
      const handed = verdict.continued && earlier.account ? { ...material, 'earlier-try': earlier.account } : material;
      const built = await step('Build', () => build.runBuild({ ctx: buildCtx, try: ends.length + 1, material: handed, signal }));
      const early = judgeTry.launchEnd(built);
      if (early && early.fault !== undefined) stop(built.refused ? `the ${built.refused.join(', ')} material is over its limit` : `the Build step could not start: ${early.fault}`);
      if (early) stop(`the Build worker was stopped (${early.interrupted})`);
      blocks.push(built.block);
      if (built.outputFile) streams.push(built.outputFile);
      last = built;
      const end = judgeTry.buildEnd(built, stage);
      if (end.passed) return { built, tree: end.built, blocks };
      const { entry } = end;
      if (entry.card === 'gap') {
        const question = entry.question || 'see its card';
        return heldOr({ held: `a gap card: ${question}`, empty: `a gap card: ${question} (no change)`, notRun: `the Build worker met a gap it cannot settle: ${question}` });
      }
      if (end.built) why = end.built.incompleteStream ? 'a done card and an incomplete stream' : 'a done card and no change';
      else why = entry.card && entry.card !== 'none' ? `a ${entry.card} card` : `${entry.outcome}${entry.reason ? ` (${entry.reason})` : ''}`;
      ends.push(entry);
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
// item: the judged tree is scored, with `held` naming why. The harness takes no other trip back, so only these count.
// -> buildTries' result over every visit: the last visit's pass or hold, and every try's worker block.
async function buildVisits({ ctx, itemDir, workDir, github, base, material: first, signal, proc, projectCard, root, deps }) {
  const implement = workerSteps(proc).get('build.implement');
  const read = (rel) => {
    try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch (err) { if (err && err.code === 'ENOENT') return null; throw err; }
  };
  const streams = [];
  const blocks = [];
  let material = first;
  let start = null;
  for (let trips = 0; ; trips += 1) {
    const visit = await buildTries({ ctx, itemDir, workDir, github, base, material, signal, stepTries: implement.tries, start, streams, deps });
    blocks.push(...visit.blocks);
    if (visit.held) return { ...visit, blocks };
    const chk = await step('stage', () => build.afterBuild({ ctx: { github, workDir, base, projectCard, material }, workerStreams: streams }),
      (msg) => `the worker's tree could not be staged: ${msg}`);
    if (chk.incompleteStream || chk.noChange) stop("the checks after Build found the worker's stream cut short or no change");
    if (chk.missingConventions.length === 0) return { built: visit.built, tree: chk, blocks };
    // the documents first, then the round-trip limit, as conventionTrip asks before tripBack: a document the engine cannot
    // hand over is its setup fault (here a not-run reason) whether or not a trip is left
    const got = await step('Build', () => build.tripConventions({ material, missing: chk.missingConventions, read, limit: implement.material.convention }));
    if (got.absent !== undefined) stop(`the convention document ${got.absent} is not in this checkout`);
    if (got.over) stop(`the convention documents would total ${got.over.total} characters; the limit is ${got.over.limit}, so the missing one cannot be handed over`);
    if (trips >= proc.roundTrips) return { built: visit.built, tree: chk, blocks, held: 'a third trip back to build would be needed (convention-not-read)' };
    material = { ...material, convention: got.docs };
    start = { tree: chk.tree, card: checkpoint.readCard(itemDir) };
  }
}

// The Review step as the engine runs it (run-item's reviewPhase; each try judged by judge-try.js, as judgeReview judges
// it): up to the step's `tries`, an invalid
// reply, a dead worker or a silence uses a try and the next starts fresh, a ceiling's next try is handed the earlier
// try's account, and a fault or a stop is never tried again. -> { reply, name, blocks }: every try's worker block.
async function reviewTries({ reviewCtx, diff, workDir, signal, stepTries, overLimit }) {
  const ends = [];
  const blocks = [];
  let why = null;
  for (;;) {
    const verdict = tries.afterEnds({ ends, silences: silencesInARow(ends), tries: stepTries });
    if (verdict.kind === 'fault') stop('the Review worker printed nothing in two tries in a row');
    if (verdict.kind !== 'next') stop(`the Review worker gave no usable reply in ${ends.length} tries (${why})`);
    const material = { diff };
    const earlier = ends[ends.length - 1];
    if (verdict.continued && earlier.account) material['earlier-try'] = earlier.account;
    const read = await step('Review', () => review.runReview({ ctx: reviewCtx, try: ends.length + 1, material, signal }));
    if (read.refused) stop(overLimit);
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

// The silent ends at the end of `ends`, as the engine's `restarts.silences` counts them.
function silencesInARow(ends) {
  let k = 0;
  for (let i = ends.length - 1; i >= 0 && tries.familyOf(ends[i]) === 'silence'; i -= 1) k += 1;
  return k;
}

async function score({ item, root, scratch, proc, card, models, deps, signal }) {
  const n = item.name;
  const number = Number(n);
  const itemDir = path.join(scratch, 'items', `replay-${n}`);
  const workDir = path.join(itemDir, 'work');
  const { base } = item;

  // 1. the clone, at the base commit: a new repository that fetched the base and its history alone, by this checkout's
  // path given once on the command line. It has no remote, no ref but HEAD, no FETCH_HEAD and no object of a commit
  // after the base, so the workers cannot reach the item's merged answer or find the path of this checkout.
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
      v: 1, item: `replay#${n}`, process: `${proc.process}@${proc.version}`, route: 'small', card: 'replay', branch: `item/${n}-1`,
      models: { implement: as(models.implement), read: as(models.read) }, commit: base, pushed: false,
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
    launchWorker: deps.launchWorker, now: deps.now,
  };
  // 4-5. Build, its checks (a convention-not-read trip back), and the tree it left
  const { built, tree, blocks: buildBlocks, held, empty } = await buildVisits({ ctx, itemDir, workDir, github, base, material, signal, proc, projectCard, root, deps });
  // a Build that ended with no change is scored as it is: nothing to test, and Review is not run on an empty diff
  if (empty) {
    return { item: n, testsFirstTime: false, filesChanged: [], filesBesideMerged: [], tokens: sumTokens(...buildBlocks), findings: null, held };
  }

  // 6. a local commit of that tree, then the affected tests on it
  const commit = await step('commit', () => {
    const id = { GIT_AUTHOR_NAME: IDENTITY.name, GIT_AUTHOR_EMAIL: IDENTITY.email, GIT_COMMITTER_NAME: IDENTITY.name, GIT_COMMITTER_EMAIL: IDENTITY.email };
    const made = git(['-C', workDir, '-c', 'commit.gpgsign=false', 'commit-tree', tree.tree, '-p', base, '-m', `replay ${n}`], id);
    git(['-C', workDir, 'update-ref', 'HEAD', made]);
    return made;
  }, (msg) => `the local commit failed: ${msg}`);
  const tested = await step('Test', () => testStep.runTest({
    ctx: { github, workDir, itemDir, outDir: itemDir, proc, projectCard }, tree: tree.tree, signal, runTestCommand: deps.runTestCommand,
    runInstallCommand: deps.runInstallCommand, openPackages: deps.openPackages,
  }));
  if (tested.setupFault) stop(`the test command could not run on its commit: ${tested.detail || 'no detail given'}`);
  if (tested.outcome === 'interrupted') stop(`the test command was stopped (${tested.reason})`);
  const testsFirstTime = tested.outcome === 'passed';

  // 7. Review of the diff
  const overLimit = 'the diff is over the review material limit';
  const diff = await step('Review', () => {
    let text;
    try { text = workspace.diffText({ github, workDir, base, commit }); } catch (err) {
      if (!(err instanceof workspace.WorkspaceError)) throw err;
      if (err.code === 'too-large') stop(overLimit);
      stop(`git diff failed: ${firstLine(err).replace(/^git diff failed: /, '')}`);
    }
    if (text.length > review.readStep(proc).material.diff) stop(overLimit);
    return text;
  });
  const reviewCtx = { ...ctx, model: models.read.model, effort: models.read.effort, card: built.card && built.card.text ? built.card.text : null };
  const read = await reviewTries({ reviewCtx, diff, workDir, signal, stepTries: review.readStep(proc).tries, overLimit });
  const found = await step('Review', () => findings.mergePass(null, read.reply.reply, { hunks: findings.hunksOf(diff), worker: read.name, workDir }));

  // 8. the line
  const changed = tree.changed;
  return {
    item: n, testsFirstTime, filesChanged: changed, filesBesideMerged: changed.filter((f) => !item.mergedFiles.includes(f)),
    tokens: sumTokens(...buildBlocks, ...read.blocks), findings: found, ...(held ? { held } : {}),
  };
}

// -> { line } | { notRun }. Never throws.
async function scoreItem({ item, root, scratch, proc, card, models, scrub, deps = {}, signal }) {
  const seams = {
    launchWorker: deps.launchWorker || worker.launchWorker,
    runTestCommand: deps.runTestCommand || worker.runTestCommand,
    runInstallCommand: deps.runInstallCommand || worker.runInstallCommand,
    openPackages: deps.openPackages || worker.openPackages,
    now: deps.now || (() => new Date()),
  };
  try {
    const line = await score({ item, root, scratch, proc, card, models, deps: seams, signal });
    return { line: scrubDeep(line, scrub) };
  } catch (err) {
    const reason = err instanceof NotRun ? err.message : `the scoring threw: ${firstLine(err)}`;
    return { notRun: scrub(reason) };
  }
}

// The harness's pass rule, one closed rule over the printed line: the first failing condition of five, in this order, is
// named; none failing is a pass. A listed finding is not open, so it does not fail the item (findings.openFindings).
// `givenBack` is truthy only when the worker gave the item back (a give-back end; no station of the small route produces
// one today). Trips back to Build are counted in `trips` and do not fail the item. `ceilings` counts visits that ended at the ceiling;
// `testsLastTime` is true only when the last Test step passed (false when none ran).
function passOf(line) {
  if (line.held) return { pass: false, failed: `held: ${line.held}` };
  if (line.givenBack) return { pass: false, failed: 'given back' };
  if (line.ceilings > 0) return { pass: false, failed: 'a visit ended at the ceiling' };
  if (line.testsLastTime !== true) return { pass: false, failed: 'the Test step failed' };
  if (line.findings && findings.openFindings(line.findings).length > 0) return { pass: false, failed: 'a finding left as is' };
  return { pass: true };
}

// The stations of a route the harness replays, each by the harness step that takes it ('end': nothing to replay, the
// harness stops there). A route with a station not named here is refused by the CLI, not scored half.
const STATIONS = Object.freeze({ schedule: 'setup', build: 'build', test: 'test', review: 'review', merge: 'end', accept: 'end' });

// The first station of `stations` that the harness cannot replay, or null.
function unreplayable(stations) {
  const missing = stations.find((s) => !Object.prototype.hasOwnProperty.call(STATIONS, s));
  return missing === undefined ? null : missing;
}

module.exports = { scrubOf, scrubDeep, scoreItem, passOf, STATIONS, unreplayable };
