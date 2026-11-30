#!/usr/bin/env node
'use strict';
// tools/engine-measure.js: measures what a bare headless worker costs before it has done any work, and how well one trial
// worker uses the prompt cache (#6383). Run it after a Claude Code upgrade, or when a step's tools or model change:
//
//   node tools/engine-measure.js [--trial]
//
// Fixed load: the first turn of a bare worker given the one-line input below, once with the `implement` step's tools on the
// standard profile's model and once with the `read` step's tools on the capable profile's. `fit.fixedLoad` in
// plugin/engine/process.json is the larger of the two. Trial (--trial): the `implement` step on a small real task, add one
// test for `tokensFor` and run it, whose cache-read share and re-written share are cacheRead and `rewritten`, each over
// input + cacheRead + cacheWrite of the whole run.
//
// `trial.did` says whether the trial did its task: `changedOnlyTheTest` (the file bytes of the clone, compared with what they
// were at the start, differ in the test file alone, which gained at least one `test(` line), `testsAdded`, and, from the
// worker's output file, whether its own test command was called (`ranTests`) and no call of it was an error (`testsPassed`).
// Nothing a worker wrote is run, and no git program is started in the clone afterwards.
//
// Every launch gets its own clone of this checkout at HEAD, made with `git clone --no-hardlinks` into a throwaway directory
// in the home directory (the sandbox refuses a working copy under /tmp). The directory is renamed before it is removed,
// as tools/engine-sandbox-proof.js does it: a worker could still write by the old path. What is printed is one JSON
// object: numbers, fixed words and the tally block. `outcomes` says how each launch ended: a share from a launch that did
// not end with `ended` is not a measurement, and the exit code is then 1.
// Exit codes: 0 every launch ended; 1 one did not, or the run stopped; 2 usage. Seam: run(argv, deps).

const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launchWorker } = require('../plugin/bin/lib/engine/worker');
const { PROBED_PLATFORMS } = require('../plugin/bin/lib/engine/sandbox');
const { loadProcess } = require('../plugin/bin/lib/engine/shapes');
const { toPosix } = require('../plugin/bin/lib/shared-primitives');

const ROOT = path.join(__dirname, '..');
const USAGE = 'usage: node tools/engine-measure.js [--trial]';
const FIXED_INPUT = 'Reply with the one word ok.';
const TEST_FILE = 'tests/bin-lib/engine/process-fit.test.js';
const TEST_COMMAND = `npm test -- ${TEST_FILE}`;
const TRIAL_INPUT = [
  `Add exactly one new test for the function tokensFor to ${TEST_FILE}, in the style of the tests already there.`,
  `Then run ${TEST_COMMAND} and check that it passes. Reply with the one word done.`,
].join(' ');
const CHILD_TIMEOUT_MS = 120000;

const randomHex = () => crypto.randomBytes(8).toString('hex');

// Every file of a working copy outside `.git`, as `/`-joined path -> hash of its bytes (a link as its target, anything that
// is no file, link or directory as its type, and what cannot be read as `unreadable`). The key is built with toPosix at the
// producer, so a Windows checkout keys the same as any other. Nothing in it is run, and only a regular file is opened: no git
// program, no code the worker wrote, no FIFO. `fsImpl` and `pathImpl` are the seams a test injects.
function snapshot(dir, { fsImpl = fs, pathImpl = path } = {}) {
  const files = new Map();
  const typeOf = (entry) => {
    if (entry.isFIFO()) return 'special:fifo';
    if (entry.isSocket()) return 'special:socket';
    if (entry.isBlockDevice() || entry.isCharacterDevice()) return 'special:device';
    return 'special:other';
  };
  (function walk(rel) {
    let entries;
    try {
      entries = fsImpl.readdirSync(pathImpl.join(dir, rel), { withFileTypes: true });
    } catch {
      files.set(toPosix(rel, pathImpl.sep), 'unreadable');
      return;
    }
    for (const entry of entries) {
      const next = pathImpl.join(rel, entry.name);
      if (rel === '' && entry.name === '.git') continue;
      const key = toPosix(next, pathImpl.sep);
      const full = pathImpl.join(dir, next);
      try {
        if (entry.isSymbolicLink()) files.set(key, `link:${fsImpl.readlinkSync(full)}`);
        else if (entry.isDirectory()) walk(next);
        else if (entry.isFile()) files.set(key, crypto.createHash('sha256').update(fsImpl.readFileSync(full)).digest('hex'));
        else files.set(key, typeOf(entry));
      } catch {
        files.set(key, 'unreadable');
      }
    }
  }(''));
  return files;
}

function testsIn(file) {
  try {
    return (fs.readFileSync(file, 'utf8').match(/^\s*test\(/gm) ?? []).length;
  } catch {
    return 0;
  }
}

// The calls of the test command in a worker's output file: whether it was called and whether every call's result was no error.
function testRuns(outputFile) {
  const calls = new Map();
  let text = '';
  try { text = fs.readFileSync(outputFile, 'utf8'); } catch { /* no output file: the command was not seen to run */ }
  for (const line of text.split('\n')) {
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    const blocks = obj && obj.message && Array.isArray(obj.message.content) ? obj.message.content : [];
    for (const b of blocks) {
      if (b && b.type === 'tool_use' && b.name === 'Bash' && typeof (b.input || {}).command === 'string'
        && b.input.command.trim().startsWith(TEST_COMMAND)) calls.set(b.id, []);
      if (b && b.type === 'tool_result' && calls.has(b.tool_use_id)) calls.get(b.tool_use_id).push(b.is_error === true);
    }
  }
  const results = [...calls.values()].flat();
  return { ranTests: calls.size > 0, testsPassed: results.length > 0 && results.every((isError) => !isError) };
}

// What the trial worker did to its working copy and what its own test run said.
function didOf({ before, workingCopy, testsBefore, outputFile }) {
  const after = snapshot(workingCopy);
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p));
  const testsAdded = testsIn(path.join(workingCopy, TEST_FILE)) - testsBefore;
  return {
    changedOnlyTheTest: changed.length === 1 && changed[0] === TEST_FILE && testsAdded >= 1,
    testsAdded, ...testRuns(outputFile),
  };
}
// Cache-read and re-written tokens as shares of the run's input, cache-read and cache-write tokens.
function sharesOf(block) {
  const { input, cacheRead, cacheWrite } = block.tokens;
  const total = input + cacheRead + cacheWrite;
  const share = (n) => (total > 0 ? Math.round((n / total) * 1000) / 1000 : null);
  return { cacheReadShare: share(cacheRead), rewrittenShare: share(block.rewritten) };
}

function runChild(file, args, { cwd, env, signal } = {}) {
  return new Promise((resolve) => {
    cp.execFile(file, args, { cwd, env, signal, timeout: CHILD_TIMEOUT_MS, encoding: 'utf8', maxBuffer: 2 ** 24, windowsHide: true },
      (err, stdout) => resolve({ code: err ? (Number.isInteger(err.code) ? err.code : null) : 0, stdout }));
  });
}

const realDeps = () => ({
  stdout: (s) => process.stdout.write(`${s}\n`),
  stderr: (s) => process.stderr.write(`${s}\n`),
  env: process.env,
  platform: process.platform,
  homeDir: os.userInfo().homedir,
  now: () => new Date(),
  rename: fs.renameSync,
  signals: process,
  runChild,
  launchWorker,
});

class MeasureError extends Error {}

async function measure({ deps, throwaway, trial, signal }) {
  const { env, platform } = deps;
  const proc = loadProcess();
  const gitEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('GIT_')));
  const child = async (file, args, opts = {}) => {
    const r = await deps.runChild(file, args, { env: gitEnv, signal, ...opts });
    signal.throwIfAborted();
    return r;
  };
  const git = async (what, args) => {
    const r = await child('git', ['-c', 'core.hooksPath=', '-c', 'init.templateDir=', ...args]);
    if (r.code !== 0) throw new MeasureError(`git could not ${what}`);
    return r.stdout.trim();
  };

  const version = /^\d+\.\d+\.\d+/.exec((await child('claude', ['--version'])).stdout);
  if (!version) throw new MeasureError('the version of the CLI cannot be read');
  const head = await git('read HEAD', ['-C', ROOT, 'rev-parse', 'HEAD']);

  // The model and effort of a tier, as the plugin's own profile resolver prints them.
  async function profileOf(tier) {
    const r = await child(process.execPath, [path.join(ROOT, 'plugin', 'bin', 'resolve-profile.js'), tier], { cwd: ROOT });
    let found = null;
    try { found = JSON.parse(r.stdout); } catch { /* reported below */ }
    if (r.code !== 0 || !found || typeof found.model !== 'string') throw new MeasureError(`the ${tier} profile cannot be resolved`);
    return { model: found.model, effort: typeof found.launchEffort === 'string' ? found.launchEffort : null };
  }

  const outDir = path.join(throwaway, 'out');
  const settingsDir = path.join(throwaway, 'settings');
  async function launch(label, step, tier, input, testCommand) {
    const workingCopy = path.join(throwaway, `clone-${label}`);
    await git('clone', ['clone', '--quiet', '--no-hardlinks', ROOT, workingCopy]);
    await git('check out HEAD', ['-C', workingCopy, 'checkout', '--quiet', '--detach', head]);
    const { model, effort } = await profileOf(tier);
    const before = snapshot(workingCopy);
    const testsBefore = testsIn(path.join(workingCopy, TEST_FILE));
    const ended = await deps.launchWorker({
      step, worker: proc.worker, input, model, effort, account: 'measure', name: `measure-${label}`, testCommand,
      workingCopy, outDir, settingsDir, env, platform, signal,
    });
    signal.throwIfAborted();
    return { ended, model, did: () => didOf({ before, workingCopy, testsBefore, outputFile: ended.outputFile }) };
  }

  const implement = proc.stations.build.find((s) => s.step === 'implement');
  const read = proc.stations.review.find((s) => s.step === 'read');
  const out = {
    cliVersion: version[0], platform, date: deps.now().toISOString().slice(0, 10),
    fixedLoad: { implement: 0, read: 0 }, trial: null, models: {}, outcomes: {},
  };
  const record = (label, { ended, model }) => {
    out.models[label] = model;
    out.outcomes[label] = ended.reason ? `${ended.outcome} (${ended.reason})` : ended.outcome;
    return ended;
  };
  const first = record('implement', await launch('implement', implement, implement.tier, FIXED_INPUT, null));
  out.fixedLoad.implement = first.block.firstTurn;
  const second = record('read', await launch('read', read, read.tier, FIXED_INPUT, null));
  out.fixedLoad.read = second.block.firstTurn;
  if (trial) {
    const launched = await launch('trial', implement, implement.tier, TRIAL_INPUT, TEST_COMMAND);
    const ended = record('trial', launched);
    out.trial = { ...sharesOf(ended.block), did: launched.did(), block: ended.block };
  }
  return out;
}

// Renames the throwaway directory before it is removed: a process that outlived its worker can write by the old path
// alone, and could otherwise lead a removal by path elsewhere. A failed rename removes nothing.
function takeAway(dir, { homeDir, rename = fs.renameSync }) {
  const taken = path.join(homeDir, `.ct-engine-measure-gone-${randomHex()}`);
  try {
    rename(dir, taken);
  } catch {
    return 'the throwaway directory could not be taken away and was left in the home directory';
  }
  try {
    fs.rmSync(taken, { recursive: true, force: true, maxRetries: 3 });
    return null;
  } catch {
    return 'the throwaway directory could not be removed and was left in the home directory';
  }
}

async function run(argv, given = {}) {
  const deps = { ...realDeps(), ...given };
  const { stdout: say, stderr } = deps;
  if (argv.includes('--help') || argv.includes('-h')) {
    say(USAGE);
    return 0;
  }
  if (argv.some((a) => a !== '--trial')) {
    stderr(USAGE);
    return 2;
  }
  const controller = new AbortController();
  const onSignal = () => controller.abort('engine-restart');
  const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  let throwaway = null;
  let result = null;
  for (const name of SIGNALS) deps.signals.on(name, onSignal);
  try {
    if (!PROBED_PLATFORMS.includes(deps.platform)) throw new MeasureError('the sandbox is not available on this platform');
    const homeDir = fs.realpathSync(deps.homeDir);
    throwaway = fs.mkdtempSync(path.join(homeDir, '.ct-engine-measure-'));
    result = await measure({ deps: { ...deps, homeDir }, throwaway, trial: argv.includes('--trial'), signal: controller.signal });
  } catch (err) {
    // The kind alone: a message can hold a local path, and what this prints is copied into a public document.
    let why = `an unexpected error (${(err && (err.code || err.name)) || typeof err})`;
    if (controller.signal.aborted) why = 'stopped by a signal';
    else if (err instanceof MeasureError) why = err.message;
    else if (err && err.code === 'SANDBOX_UNAVAILABLE') why = 'the sandbox is not available';
    stderr(`engine-measure.js: ${why}`);
  } finally {
    const left = throwaway === null ? null : takeAway(throwaway, deps);
    if (left) stderr(`engine-measure.js: ${left}`);
    for (const name of SIGNALS) deps.signals.off(name, onSignal);
  }
  if (result === null) return 1;
  say(JSON.stringify(result, null, 2));
  return Object.values(result.outcomes).every((o) => o === 'ended') ? 0 : 1;
}

module.exports = { run, sharesOf, snapshot, testRuns };

if (require.main === module) run(process.argv.slice(2)).then((code) => { process.exitCode = code; });
