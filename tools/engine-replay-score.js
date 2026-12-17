#!/usr/bin/env node
'use strict';
// tools/engine-replay-score.js: scores the engine's process data on a replay set, and writes one run into the route's own
// entry of the scoring stamp (plugin/engine/scored.json) only when every item ran (#6390, #7009). Run it after a change to
// the engine's process data, briefs or convention documents, which is what the stamp test fails on:
//
//   node tools/engine-replay-score.js <replay set> [--route <name>] [--items small|medium] [--wider]
//
// `--route` names a route of the process data (default `small`); it is refused (exit 2) when the route is not there or has a
// station the harness cannot replay yet. `--items` picks the folders scored by their `size` file (default the route's own
// size: small for the small route, medium for the medium route; any other route needs `--items`). An item with no known size
// is in no selection: it prints its notRun line, is not counted, and still makes the run exit 1 with no stamp. `--wider` hands
// every Build the Needs fragment (plugin/engine/briefs/needs.md) after the brief, as the engine does for a wider record (#7016);
// it changes what the builder is handed and nothing about the stamp, which only the default run writes, with or without it.
//
// The replay set is a folder outside this repository, one subfolder per item, named by the issue number. Each holds
// `issue.md` (the issue text; its first `# ` heading is the title), `base` (one full commit id of this checkout, the
// state the item was built from) and `merged.diff` (the diff the item merged as, from which the merged files are read).
// An item is built, tested and reviewed by the engine's own steps in a throwaway clone at its base; nothing is pushed.
//
// Each item prints one JSON line on stdout as soon as it is known: either the scoring line, whose keys are `item`,
// `testsFirstTime` (the affected tests passed on Build's tree), `filesChanged`, `filesBesideMerged` (changed files the
// merged diff did not touch), `tokens` (input, output, cache read and write, summed over Build and Review) and `findings`
// (what Review found), then `route`, `pass`, `failed`, `ceilings`, `trips`, `testsLastTime`, `mergedTests` and `points` (see
// score-item.js), plus `held` when the engine would have held the item after Build (a gap card, or no usable end
// in its tries), which is scored all the same, and `overLimit` when the issue is over Build's material limit (no worker
// starts, and the item fails with the engine's words for it; it counts as run for the stamp), and `excusedTests` when a
// failing test was excused because the unchanged base fails it too (score-item.js's failedTest). A held Build that left no change at all is scored too: `testsFirstTime`
// false, both file lists empty, Build's tokens, `findings` null (Review is not run on an empty diff) and `held` saying
// "no change"; it counts as run for the stamp. Otherwise `{ "item": ..., "notRun": "<reason>" }`, for an item the harness
// could not carry to a scoring line: an item folder that cannot be used (a name that is no issue number, a file that
// cannot be read, an empty issue.md, a base that is no full commit id, a merged.diff that names no file); a clone that
// fails, a base not in this checkout, or a base project card with no usable tests.affected; a Build worker that could
// not start (a material kind other than the issue over its limit included), was stopped, or printed nothing twice in a row, or whose tries ran out on a dead or stopped worker or a stream
// cut short; a planner or split worker whose tries ran out on a dead or silent last worker (#7210); a tree that cannot be staged; a convention document a trip back cannot hand over (not in this checkout, or
// over the convention limit); a local commit that fails, or a test command that could not run or was stopped; a diff
// over the review material limit, or a git diff that fails; a Review worker that gave no usable reply (it could not
// start, was stopped, or none of its tries replied validly) or printed nothing twice in a row; and any other throw, named
// by its step. A Build worker that changed nothing is scored; a Review worker that replied nothing usable is not run.
// After the last item line, stderr gets the score block (block.js). A run on the route's files as they were scored before
// is added to that route's entry; a run on changed files starts a new entry and moves the old one to the history (stamp.js).
// A route with a bar (plugin/engine/bar.json) that has had all its scored attempts and met its bar in none is refused
// before anything runs: the refusal line, exit 1, nothing written. A route with no row in stamp.js is scored and printed,
// and writes no stamp. The stamp says the files were scored, not that the
// result was acceptable: the maintainer compares these lines against the previous run's lines, which are kept outside the
// repository. Everything printed passes the path scrubber, so no absolute path to the replay set, the scratch directory,
// the checkout or the home directory is printed.
//
// The workers get today's convention documents and briefs, while the code they work on is the replay commit's. An older
// base may lack docs/workers/, and a worker told to read one reads the text handed to it in its material.
//
// Exit codes: 0 every selected item ran (and the route's stamp was written, when the route has a row); 1 an item could not run, the replay set cannot be read or is empty, the
// platform has no sandbox, the run was stopped, plugin/engine/bar.json or scored.json cannot be read, the route is refused a further attempt, or the stamp could not be written (no stamp then); 2 usage, an unknown route, a station the harness cannot replay, or no item of the selected size. Seam: run(argv, deps), where deps holds stdout, stderr, platform, homeDir, now, rename, signals, root, engineDir and scoreItem.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PROBED_PLATFORMS } = require('../plugin/bin/lib/engine/sandbox');
const { loadProcess, parseProjectCard } = require('../plugin/bin/lib/engine/shapes');
const { modelsFor } = require('../plugin/bin/lib/engine/admit');
const { parsePolicyModelConfig } = require('../plugin/bin/lib/model-profiles/policy-fragment');
const { readReplaySet } = require('./engine-replay-score/replay-set');
const { scoreItem, scrubOf, unreplayable } = require('./engine-replay-score/score-item');
const { renderBlock } = require('./engine-replay-score/block');
const { readWeights } = require('../plugin/bin/lib/engine/deputy-day');
const lock = require('../plugin/bin/lib/engine/lock');
const { readBar } = require('../plugin/bin/lib/engine/stamps');
const { routeState, readStampFile, writeStampFile, recordRun, attemptRefusal, runOf, ROUTE_ROWS, BAR_PATH, STAMP_PATH } = require('./engine-replay-score/stamp');

const ROOT = path.join(__dirname, '..');
const USAGE = 'usage: node tools/engine-replay-score.js <replay set> [--route <name>] [--items small|medium] [--wider]';
const ROUTE_SIZE = { small: 'small', medium: 'medium' };
const SIZES = ['small', 'medium'];
const NAME = 'engine-replay-score.js';
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
// A stamp file that cannot be read is never scored over: no run can repair it, so the line names the restore step.
const UNREADABLE_STAMP = `${STAMP_PATH} cannot be read; no stamp written. Restore it from git (git checkout -- ${STAMP_PATH}), then score.`;

const realDeps = () => ({
  stdout: (s) => process.stdout.write(`${s}\n`),
  stderr: (s) => process.stderr.write(`${s}\n`),
  platform: process.platform,
  homeDir: os.userInfo().homedir,
  now: () => new Date(),
  rename: fs.renameSync,
  signals: process,
  root: ROOT,
  engineDir: () => lock.engineDir(),
  scoreItem,
});

class ScoreError extends Error {}
class UsageError extends Error {}
class Refused extends Error {}

// { replay, route, items, wider } or null when the arguments are not one positional with at most one --route, one --items and one --wider.
function parseArgs(argv) {
  const got = { replay: null, route: null, items: null };
  let wider = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--wider') {
      if (wider) return null;
      wider = true;
    } else if (a === '--route' || a === '--items') {
      const key = a.slice(2);
      const value = argv[i + 1];
      if (got[key] !== null || value === undefined || value.startsWith('-')) return null;
      got[key] = value;
      i += 1;
    } else if (a.startsWith('-') || got.replay !== null) return null;
    else got.replay = a;
  }
  if (got.replay === null) return null;
  const route = got.route === null ? 'small' : got.route;
  const items = got.items === null ? ROUTE_SIZE[route] : got.items; // a route of another name needs --items
  if (!SIZES.includes(items)) return null;
  return { replay: got.replay, route, items, wider };
}

// Renames the throwaway directory before it is removed: a process that outlived its worker can write by the old path
// alone, and could otherwise lead a removal by path elsewhere. A failed rename removes nothing.
function takeAway(dir, { homeDir, rename = fs.renameSync, where = 'the home directory' }) {
  const taken = path.join(homeDir, `.ct-engine-replay-gone-${crypto.randomBytes(8).toString('hex')}`);
  try {
    rename(dir, taken);
  } catch {
    return `the throwaway directory could not be taken away and was left in ${where}`;
  }
  try {
    fs.rmSync(taken, { recursive: true, force: true, maxRetries: 3 });
    return null;
  } catch {
    return `the throwaway directory could not be removed and was left in ${where}`;
  }
}

// The route's scored state (hash, scored files, per-file hashes). A file that cannot be read is the unsafe answer, never
// "unchanged": it throws a ScoreError holding the kind alone, and the run writes no stamp.
function scoredState(root, route) {
  try {
    return routeState(root, route);
  } catch (err) {
    throw new ScoreError(`the scored files could not be read (${(err && (err.code || err.name)) || typeof err}); no stamp written`);
  }
}

const firstLineOf = (err) => String((err && err.message) || (err && err.code) || err).split('\n')[0];

// `route`: the models of the route's own worker steps (a medium run's carry `write`); a route the process data lacks is
// refused by the caller, and its models here are the small route's.
function setupOf(root, route) {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const proc = loadProcess(path.join(root, 'plugin', 'engine', 'process.json'));
  let policyText = '';
  try {
    policyText = read(path.join('.claude-tweaks', 'policy.yml'));
  } catch (err) {
    // No policy file: the defaults. A policy that is there but cannot be read is not scored on the defaults.
    if (!err || err.code !== 'ENOENT') throw err;
  }
  const models = {};
  const named = proc.routes && Object.hasOwn(proc.routes, route) ? route : 'small';
  // The small route's tiers underneath: the harness replays Build through build.implement on the small route, and on the
  // medium route after a trip back from Review (its tasks are built through build.task), so a medium run keeps `implement`
  // beside the plan station's `write` and Build's `task`.
  const policy = parsePolicyModelConfig(policyText);
  for (const [step, value] of Object.entries({ ...modelsFor(proc, policy, 'small'), ...modelsFor(proc, policy, named) })) {
    const [model, effort = null] = value.split('/');
    models[step] = { model, effort };
  }
  const card = parseProjectCard(read(path.join('.claude-tweaks', 'project-card.yml')));
  return { proc, models, card };
}

async function run(argv, given = {}) {
  const deps = { ...realDeps(), ...given };
  if (argv.includes('--help') || argv.includes('-h')) {
    deps.stdout(USAGE);
    return 0;
  }
  const args = parseArgs(argv);
  if (args === null) {
    deps.stderr(USAGE);
    return 2;
  }
  const { route, items: wanted, wider } = args;
  const replayDir = path.resolve(args.replay);
  const root = deps.root;
  let scratch = null;
  const scrubFor = () => scrubOf({ replayDir, scratch, home: deps.homeDir, root });
  let scrub = scrubFor();
  const say = (s) => deps.stdout(scrub(s));
  const warn = (s) => deps.stderr(scrub(s));

  const controller = new AbortController();
  const onSignal = () => controller.abort('engine-restart');
  for (const name of SIGNALS) deps.signals.on(name, onSignal);
  let ran = 0;
  let total = 0;
  let unrun = 0;
  let finished = false;
  let usage = false;
  const printed = [];
  let weightsRead = false;
  let setSummary = null;
  let blockDate = null;
  let homeReal = deps.homeDir;
  let startState = null;
  let bar = null;
  const hasRow = Object.hasOwn(ROUTE_ROWS, route);
  try {
    let setup;
    try { setup = setupOf(root, route); } catch { throw new ScoreError('the process data, policy or project card cannot be read'); }
    const stations = setup.proc.routes && Object.prototype.hasOwnProperty.call(setup.proc.routes, route) && setup.proc.routes[route];
    if (!stations) throw new UsageError(`no route ${route} in the process data`);
    const missing = unreplayable(stations);
    if (missing !== null) throw new UsageError(`the harness cannot replay the station ${missing} of the route ${route} yet`);
    const barFile = path.join(root, BAR_PATH);
    if (fs.existsSync(barFile)) {
      let read;
      try { read = readBar(fs.readFileSync(barFile, 'utf8')); } catch { read = { ok: false }; }
      if (!read.ok) throw new ScoreError(`${BAR_PATH} cannot be read; no stamp written`);
      bar = read.bar;
    }
    if (hasRow) {
      const read = readStampFile(root);
      if (!read.ok) throw new ScoreError(UNREADABLE_STAMP);
      startState = scoredState(root, route);
      const refusal = attemptRefusal(read.stamps, { route, state: startState, bar });
      if (refusal !== null) throw new Refused(refusal);
    }
    if (!PROBED_PLATFORMS.includes(deps.platform)) throw new ScoreError('the sandbox is not available on this platform');
    let items;
    try { ({ items } = readReplaySet(replayDir)); } catch { throw new ScoreError('the replay set cannot be read'); }
    if (items.length === 0) throw new ScoreError('the replay set holds no items');
    // The size picks the folders, so a set can be non-empty and still hold nothing to score: no block and no stamp then.
    if (!items.some((i) => i.size === wanted)) throw new UsageError(`the replay set holds no ${wanted} item`);
    let weights = null;
    try {
      const read = readWeights(deps.engineDir());
      if (read && read.ok) { weights = read.ok; weightsRead = true; }
    } catch { weights = null; }
    setSummary = {
      total: items.length,
      small: items.filter((i) => i.size === 'small').length,
      medium: items.filter((i) => i.size === 'medium').length,
      underGit: fs.existsSync(path.join(replayDir, '.git')),
    };
    blockDate = deps.now().toISOString().slice(0, 10);
    homeReal = fs.realpathSync(deps.homeDir);
    // In the home directory, where tools/engine-measure.js and tools/engine-sandbox-proof.js make theirs: the sandbox
    // rules (plugin/bin/lib/engine/sandbox.js) were proved with throwaway directories there. Probe again before moving it.
    scratch = fs.mkdtempSync(path.join(homeReal, '.ct-engine-replay-'));
    scrub = scrubFor();
    const selected = items.filter((i) => i.size === wanted);
    const unsized = items.filter((i) => i.size === undefined);
    total = selected.length;
    for (const item of [...selected, ...unsized]) {
      if (controller.signal.aborted) break;
      let out;
      if (item.size === undefined) {
        out = { item: item.name, notRun: item.notRun };
        unrun += 1;
      } else if (item.notRun) {
        out = { item: item.name, notRun: item.notRun };
      } else {
        let got;
        try {
          got = await deps.scoreItem({ item, root, scratch, proc: setup.proc, card: setup.card, models: setup.models, scrub, route, weights, wider,
            deps: { warn }, signal: controller.signal });
        } catch (err) {
          got = { notRun: `the harness failed on this item: ${scrub(firstLineOf(err))}` };
        }
        out = got && got.line && !got.notRun ? got.line : { item: item.name, notRun: (got && got.notRun) || 'the harness gave no result' };
      }
      if (controller.signal.aborted) break;
      if (!out.notRun) ran += 1;
      if (item.size !== undefined) printed.push(out);
      say(JSON.stringify(out));
      // An item's clone is a full checkout: take it away now, not at the end, so twenty items do not hold twenty clones.
      const clone = path.join(scratch, 'items', `replay-${item.name}`);
      if (fs.existsSync(clone)) {
        const left = takeAway(clone, { homeDir: scratch, rename: deps.rename, where: 'the scratch directory' });
        if (left) warn(`${NAME}: ${left}`);
      }
    }
    finished = !controller.signal.aborted;
  } catch (err) {
    // The kind alone: a message can hold a local path, and what this prints is copied into a public document.
    let why = `an unexpected error (${(err && (err.code || err.name)) || typeof err})`;
    if (controller.signal.aborted) why = 'stopped by a signal';
    else if (err instanceof ScoreError) why = err.message;
    else if (err && err.code === 'SANDBOX_UNAVAILABLE') why = 'the sandbox is not available';
    if (err instanceof UsageError && !controller.signal.aborted) {
      usage = true;
      warn(err.message);
    } else if (err instanceof Refused && !controller.signal.aborted) warn(err.message);
    else warn(`${NAME}: ${why}`);
    finished = false;
    total = -1;
  } finally {
    const left = scratch === null ? null : takeAway(scratch, { homeDir: homeReal, rename: deps.rename });
    if (left) warn(`${NAME}: ${left}`);
    for (const name of SIGNALS) deps.signals.off(name, onSignal);
  }
  if (usage) return 2;
  if (total < 0) return 1;
  if (!finished) {
    warn(`${NAME}: stopped by a signal; no stamp written`);
    return 1;
  }
  // The block carries the stamp lines only when this run's stamp was written and read back.
  const block = (stamps) => {
    for (const line of renderBlock({ date: blockDate, route, size: wanted, lines: printed, selected: total, weightsRead, set: setSummary, ...(stamps ? { stamps, bar } : {}) })) warn(line);
  };
  if (ran !== total || unrun > 0) {
    block(null);
    warn(`scored ${ran} of ${total + unrun} items; ${total - ran + unrun} could not run; no stamp written`);
    return 1;
  }
  if (!hasRow) {
    block(null);
    warn(`no stamp written: the route ${route} has no row in tools/engine-replay-score/stamp.js`);
    return 0;
  }
  // The stamp says the files that were scored: a brief edited while the run took hours was not.
  let endState;
  try {
    endState = scoredState(root, route);
  } catch (err) {
    block(null);
    warn(`${NAME}: ${err.message}`);
    return 1;
  }
  if (startState.hash !== endState.hash || startState.scored.join('\n') !== endState.scored.join('\n')) {
    block(null);
    warn(`${NAME}: the scored files changed during the run; no stamp written`);
    return 1;
  }
  // The stamp file is read three times: before scoring, for the refusal; again here just before the write, so a change
  // made to it during the run is kept and not overwritten by the first read; and back after the write, to prove it parses.
  let written = null;
  try {
    const read = readStampFile(root);
    if (!read.ok) throw new ScoreError(UNREADABLE_STAMP);
    const one = runOf(printed, { date: blockDate, items: wanted, of: total, weightsRead });
    writeStampFile(root, recordRun(read.stamps, { route, run: one, state: endState, bar }));
    const back = readStampFile(root);
    if (back.ok) written = back.stamps;
  } catch (err) {
    block(null);
    warn(err instanceof ScoreError ? `${NAME}: ${err.message}` : `${NAME}: the stamp could not be written (${(err && (err.code || err.name)) || typeof err})`);
    return 1;
  }
  block(written);
  if (written === null) {
    warn(`${NAME}: the stamp was written to ${STAMP_PATH} but could not be read back`);
    return 1;
  }
  warn(`scored ${total} of ${total} items; stamp written to ${STAMP_PATH}`);
  return 0;
}

module.exports = { run };

if (require.main === module) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`${NAME}: an unexpected error (${(err && (err.code || err.name)) || typeof err})\n`);
    process.exitCode = 1;
  });
}
