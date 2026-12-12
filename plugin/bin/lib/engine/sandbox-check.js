'use strict';
// engine sandbox (#7003): runs a checkout's whole test set through the engine's own Test step (test-step.js's runTest) under
// its macOS test sandbox, in a standalone clone at the engine's path length, and reports. Moved here from
// tools/engine-test-step-ci.js (#6946), which is now a thin wrapper over runSandboxCheck.
//
// The clone. The checkout is cloned standalone (--no-hardlinks, detached at its HEAD) into <item>/work, where item is the folder
// checkpoint.js's itemDir gives an engine item under a temporary engine folder. A standalone clone, because a linked
// worktree's gitfile points outside the sandbox profile; an engine-length item folder (ITEM_FOLDER_MIN), because the
// maintainer's real folder is that long and paths of about 234 characters hit ENAMETOOLONG. A temp root shorter than that is
// padded by one path part. The root is made under /tmp, which keeps the item folder at the engine's real length; os.tmpdir()
// on macOS (/private/var/folders/.../T/) would overshoot it, and is only the fallback. The checkout itself is never written:
// uncommitted edits stay where they are and are not tested, and the card and policy are read from the clone (HEAD).
//
// The run. Without --command the command is the card's tests.baseline (base-test.js's baselineCommand). It goes through the
// real runTest with worker.js's runners, so a change to the sandbox or to how the step runs tests changes this check with it.
// git starts only through engine-exec/exec.js's run, with exec.js's childEnv of the caller's env (PATH and the home only) and
// GIT_CONFIG_GLOBAL and GIT_CONFIG_SYSTEM at /dev/null. The output
// cap is COMMAND_OUTPUT, not the process data's worker.commandOutput: the whole test set's output is the report's input.
//
// The verdict is the Test step's outcome, made only stricter by FAILING_TOTALS: a passed run whose output holds a
// node --test totals line counting failures exits 1, so the check never goes green over failing tests.
// Exit codes: 0 the tests passed; 1 a test failed or the run was interrupted; 2 a usage error, a card that is missing or
// invalid, a platform other than macOS, or a setup fault (the clone, the install or the test command could not run, an
// unwritable --log or temp tree after a pass). --log writes the test command's output, then every printed line.
//
// Printed text passes once through the edge scrubber (engine-output-path-scrubbing, "A maintainer tool that runs engine steps
// scrubs at its own edge"): the temp root reads <clone>, the source checkout <checkout>, the home ~. The temp tree is
// renamed to a sibling and then removed when the run ends (headless-worker-launch, "Rename before a recursive removal").
// Seams: runSandboxCheck(opts, deps) and runSandboxVerb(args, deps), engine.js's row.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, childEnv } = require('../engine-exec/exec');
const { canonicalRealpath } = require('../path-guard');
const { runTest } = require('./test-step');
const { baselineCommand } = require('./base-test');
const { parseProjectCard, validateProjectCard, loadProcess } = require('./shapes');
const { itemDir } = require('./checkpoint');
const { engineDir: engineDirOf } = require('./lock');
const { engineVersion, collapse, hex, removeTree } = require('./files');
const workspace = require('./workspace');

const ITEM_FOLDER_MIN = 71;
const REPO_NAME = 'claude-tweaks';
const ITEM_NUMBER = 1000;
const COMMAND_OUTPUT = 2000000;
const MAX_LISTED = 10;
const LAST_LINES = 20;
const USAGE_SANDBOX = 'usage: engine sandbox [--last-green <release>] [--command <cmd>] [--log <file>]';
// The TAP or spec reporter's totals line with a non-zero failure count. A command can exit 0 while its own totals count
// failures (a wrapper that drops node --test's exit code), so a passed outcome with this line still exits 1.
const FAILING_TOTALS = /^\s*(?:#|ℹ) fail ([1-9]\d*)\s*$/m;
const RELEASE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const CARD_PATH = path.join('.claude-tweaks', 'project-card.yml');
const POLICY_PATH = path.join('.claude-tweaks', 'policy.yml');
const FLAGS = Object.freeze({ '--last-green': 'lastGreen', '--command': 'command', '--log': 'log' });
// What may follow a root for it to be the whole path prefix (tools/engine-replay-score/score-item.js's ROOT_END).
const CUT_MARK = '...';
// A character a path name continues with: a cut root's fragment right after one is part of a longer name, not a root.
const NAME_CHAR = /[A-Za-z0-9._~-]/;
// A terminal colour or cursor sequence just before the fragment ends there, so its final letter is no name character. Also
// its form after runTest's collapse, which turns the ESC into a space: a colour code `[<digits;>m` with no ESC left.
const ANSI_END = /(?:\x1b\[[0-9;]*[A-Za-z]|\[[0-9;]*m)$/;
const ROOT_END = '(?=$|[/\\s\'"`),:]|[.;\\]>]+(?:\\s|$))';

// FAILING_TOTALS without its m flag, matched line by line: the /m pattern over a 2 MB output is not bounded
// (regex-scan-linearity, "Split on '\n' and match each line without m").
const TOTALS_LINE = new RegExp(FAILING_TOTALS.source);
const hasFailingTotals = (output) => String(output).split('\n').some((line) => TOTALS_LINE.test(line));

const describe = (err) => (err && (err.message || err.code) ? String(err.message || err.code) : String(err));
// Text as one line, uncut: the edge scrubber runs before any cut.
const flat = (t) => collapse(t, Number.MAX_SAFE_INTEGER);

// The engine folder under root, padded by one path part when the item folder would be shorter than min; a longer one is left.
function engineDirFor(root, min = ITEM_FOLDER_MIN) {
  const under = (base) => engineDirOf({ HOME: base });
  const unpadded = itemDir(under(root), REPO_NAME, ITEM_NUMBER);
  if (unpadded.length >= min) return { engineDir: under(root), item: unpadded };
  const engineDir = under(path.join(root, 'p'.repeat(Math.max(1, min - unpadded.length - 1))));
  return { engineDir, item: itemDir(engineDir, REPO_NAME, ITEM_NUMBER) };
}

// -> { lastGreen, command, log, help } or null for a usage error. --last-green drops a leading v.
function parseSandboxArgs(argv) {
  const flags = { lastGreen: null, command: null, log: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--help' || argv[i] === '-h') return { ...flags, help: true };
    const name = Object.hasOwn(FLAGS, argv[i]) ? FLAGS[argv[i]] : null;
    const value = argv[(i += 1)];
    if (!name || !value || value.startsWith('--')) return null;
    if (name === 'lastGreen') {
      const m = RELEASE.exec(value);
      if (!m) return null;
      flags.lastGreen = m[1];
    } else flags[name] = value;
  }
  return flags;
}

// The line after the verdict: information only, it never changes the exit code.
function releaseLine({ branch, lastGreen, release }) {
  const name = branch || 'the default branch';
  if (lastGreen === null || lastGreen === undefined) return `  ${name} has no earlier green run of this check`;
  if (lastGreen === release) return `  ${name}'s last green run of this check used engine ${release}, the same release`;
  return `  ${name}'s last green run of this check used engine ${lastGreen}: the release changed since, and may be the cause`;
}

// Each root by its given and its real spelling, longest first, replaced only as a whole path prefix. A text an earlier step
// cut (it ends with `...`, collapse's mark) can end inside a root: the longest such fragment of at least two characters is
// replaced with that root's label too, since the scrub here runs after runTest's own cut. The fragment must start where a
// path can (not right after a NAME_CHAR, unless that character ends an ANSI sequence); when it begins several roots, the shortest root names it, since the
// fragment cannot tell them apart and the shorter one is all it has named so far.
function edgeScrubber({ clone = null, checkout = null, home = null } = {}) {
  const pairs = [];
  for (const [root, label] of [[clone, '<clone>'], [checkout, '<checkout>'], [home, '~']]) {
    if (typeof root !== 'string' || root.length < 2) continue;
    for (const form of new Set([root, canonicalRealpath(root) || root])) if (form.length > 1) pairs.push([form, label]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  const rules = pairs.map(([form, label]) => [new RegExp(`${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${ROOT_END}`, 'g'), label]);
  const startsPath = (body, at) => at === 0 || !NAME_CHAR.test(body[at - 1]) || ANSI_END.test(body.slice(Math.max(0, at - 16), at));
  const fragment = (body) => {
    let best = null;
    for (const [form, label] of pairs) {
      for (let k = Math.min(form.length - 1, body.length); k >= 2 && (!best || k >= best.k); k--) {
        if (!body.endsWith(form.slice(0, k)) || !startsPath(body, body.length - k)) continue;
        if (!best || k > best.k || form.length < best.size) best = { k, label, size: form.length };
        break;
      }
    }
    return best ? `${body.slice(0, body.length - best.k)}${best.label}` : body;
  };
  return (text) => {
    const whole = rules.reduce((s, [re, label]) => s.replace(re, () => label), String(text));
    return whole.endsWith(CUT_MARK) ? `${fragment(whole.slice(0, -CUT_MARK.length))}${CUT_MARK}` : whole;
  };
}

// The injected environment's HOME first, so the seam decides it; os.homedir() when it names none.
function homeOf(env) {
  if (env && typeof env.HOME === 'string' && env.HOME) return env.HOME;
  try { return os.homedir(); } catch { return null; }
}

function makeTemp() {
  try { return fs.mkdtempSync('/tmp/ets'); } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'ets-')); }
}

// Renamed to a sibling first, then removed: a rename that fails removes nothing.
function takeAway(dir) {
  const gone = path.join(path.dirname(dir), `.gone-${hex()}`);
  fs.renameSync(dir, gone);
  removeTree(gone);
}

function defaultSandboxDeps() {
  const worker = require('./worker');
  return {
    source: process.cwd(),
    platform: process.platform,
    env: process.env,
    signal: undefined,
    exec: run,
    runTestCommand: worker.runTestCommand,
    runInstallCommand: worker.runInstallCommand,
    openPackages: worker.openPackages,
    runPlainTestCommand: worker.runPlainTestCommand,
    loadProcess,
    mkdtemp: makeTemp,
    rm: takeAway,
    writeFile: (file, text) => fs.writeFileSync(file, text),
    stdout: (text) => process.stdout.write(text),
    engineVersion,
    onClone: () => {},
    maxListed: MAX_LISTED,
  };
}

// Each dep from `given` unless it is undefined there: engine.js hands runTestCommand, runInstallCommand and openPackages as
// undefined, and a plain spread would replace the real runners with them.
function withDefaults(given) {
  const deps = defaultSandboxDeps();
  for (const key of Object.keys(deps)) if (given[key] !== undefined) deps[key] = given[key];
  return deps;
}

class SetupFault extends Error {}

// The card and the policy text from the clone. -> { card, policyText } or { why }.
function readCard(workingCopy) {
  let text;
  try { text = fs.readFileSync(path.join(workingCopy, CARD_PATH), 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return { why: `there is no project card at ${CARD_PATH.split(path.sep).join('/')}` };
    return { why: `it could not be read (${err.code || describe(err)})` };
  }
  let card;
  try { card = parseProjectCard(text); } catch (err) { return { why: `it does not parse (${describe(err)})` }; }
  const checked = validateProjectCard(card);
  if (!checked.ok) return { why: `it is not valid (${checked.errors.join('; ')})` };
  let policyText = null;
  try { policyText = fs.readFileSync(path.join(workingCopy, POLICY_PATH), 'utf8'); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return { card, policyText };
}

// The source checkout's default branch (origin/HEAD without its origin/), or null when it cannot be read.
function defaultBranch(deps, gitEnv) {
  const r = deps.exec('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: deps.source, env: gitEnv });
  const name = r.code === 0 && !r.error ? r.stdout.trim().replace(/^origin\//, '') : '';
  return name || null;
}

// From the clone to the verdict lines. -> the exit code; `state` gets the temp root and the test command's output.
async function cloneAndRun({ lastGreen, command }, deps, state, say) {
  const given = deps.mkdtemp();
  const root = canonicalRealpath(given) || given;
  state.root = root;
  state.rescrub(given);
  const { engineDir, item } = engineDirFor(root);
  // built as makeState in item-state.js builds them
  const workingCopy = path.join(item, 'work');
  const outDir = path.join(item, 'workers');
  fs.mkdirSync(outDir, { recursive: true });
  const gitEnv = { ...childEnv(deps.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  const git = (args, cwd) => {
    const r = deps.exec('git', args, { cwd, env: gitEnv });
    if (r.code !== 0 || r.error) throw new SetupFault(`git ${args[0]} failed: ${flat((r.stderr && r.stderr.trim()) || r.error || `exit ${r.code}`)}`);
    return r.stdout;
  };
  // Detached at the source's HEAD, so the tested commit is the checkout's, whatever branch the clone opened on.
  git(['clone', '--quiet', '--no-hardlinks', '--end-of-options', deps.source, workingCopy], item);
  const head = git(['rev-parse', '--verify', 'HEAD'], deps.source).trim();
  git(['checkout', '--quiet', '--detach', '--end-of-options', head], workingCopy);
  deps.onClone(workingCopy);

  const read = readCard(workingCopy);
  if (read.why) {
    say(`engine sandbox: the project card cannot be read: ${flat(read.why)}`);
    return 2;
  }
  const { card } = read;
  const proc = deps.loadProcess();
  // A stand-in for the engine's GitHub client: every git call runTest makes is local, so no credential and no remote.
  const localGit = { gitEnv: () => gitEnv };
  const ctx = {
    workDir: workingCopy, dir: engineDir, itemDir: item, outDir, exec: deps.exec, github: localGit, projectCard: card,
    proc: { ...proc, worker: { ...proc.worker, commandOutput: COMMAND_OUTPUT } },
  };
  let unavailable = false;
  const tracked = async (opts) => {
    try {
      return await deps.runTestCommand({ ...opts, env: deps.env });
    } catch (err) {
      if (err && err.code === 'SANDBOX_UNAVAILABLE') unavailable = true;
      throw err;
    }
  };
  const result = await runTest({
    ctx, tree: workspace.headTree({ exec: deps.exec, github: localGit, workDir: workingCopy }),
    command: command === null || command === undefined ? baselineCommand(card) : command, signal: deps.signal,
    runTestCommand: tracked, runInstallCommand: (opts) => deps.runInstallCommand({ ...opts, env: deps.env }), openPackages: deps.openPackages,
  });
  state.output = result.output;

  if (result.setupFault) {
    const detail = flat(result.detail || result.reason || 'no detail');
    if (result.reason === 'launch-error' || unavailable) say(`engine sandbox: the test sandbox could not start on this machine: ${detail}`);
    else say(`engine sandbox: the tests could not be run: ${detail}`);
    return 2;
  }
  if (result.outcome === 'interrupted') {
    say(`engine sandbox: the run was interrupted: ${result.reason || 'unknown'}`);
    return 1;
  }
  const failingTotals = result.outcome === 'passed' && hasFailingTotals(result.output);
  const passed = result.outcome === 'passed' && !failingTotals;
  const release = deps.engineVersion();
  say(`engine sandbox (macOS) · engine ${release} - ${passed ? 'passed' : 'failed'}`);
  say(releaseLine({ branch: defaultBranch(deps, gitEnv), lastGreen, release }));
  if (failingTotals) say('  the command passed but its output reports failing tests');
  return passed ? 0 : 1;
}

async function runSandboxCheck({ lastGreen = null, command = null, log = null } = {}, given = {}) {
  const deps = withDefaults(given);
  const home = homeOf(deps.env);
  let scrub = edgeScrubber({ checkout: deps.source, home });
  const printed = [];
  const say = (line) => {
    const text = scrub(line);
    printed.push(text);
    deps.stdout(`${text}\n`);
  };
  const state = { root: null, output: '', rescrub: (clone) => { scrub = edgeScrubber({ clone, checkout: deps.source, home }); } };
  let code;
  if (deps.platform !== 'darwin') {
    say("engine sandbox: the engine's test sandbox exists on macOS only");
    code = 2;
  } else {
    try {
      code = await cloneAndRun({ lastGreen, command }, deps, state, say);
    } catch (err) {
      say(`engine sandbox: the tests could not be run: ${flat(describe(err))}`);
      code = 2;
    } finally {
      if (state.root !== null) {
        try {
          deps.rm(state.root);
        } catch (err) {
          say(`engine sandbox: the temporary tree could not be removed: ${err.code || flat(describe(err))}`);
          if (code === 0) code = 2;
        }
      }
    }
  }
  if (log !== null && log !== undefined) {
    try {
      deps.writeFile(log, `${state.output ? `${state.output}\n` : ''}${printed.map((l) => `${l}\n`).join('')}`);
    } catch (err) {
      say(`engine sandbox: the log file could not be written: ${err.code || flat(describe(err))}`);
      if (code === 0) code = 2;
    }
  }
  return code;
}

// engine.js's row: a signal stops the run the way an engine restart does (interrupted, exit 1), through engine.js's own
// onSignal, whose handler is removed when the run ends.
async function runSandboxVerb(args, deps) {
  const flags = parseSandboxArgs(args);
  if (flags === null || flags.help) {
    deps.stdout(`${USAGE_SANDBOX}\n`);
    return flags === null ? 2 : 0;
  }
  const controller = new AbortController();
  const off = typeof deps.onSignal === 'function' ? deps.onSignal(() => controller.abort('engine-restart')) : () => {};
  try {
    return await runSandboxCheck(
      { lastGreen: flags.lastGreen, command: flags.command, log: flags.log },
      { ...deps, source: deps.cwd(), signal: controller.signal },
    );
  } finally {
    off();
  }
}

module.exports = {
  ITEM_FOLDER_MIN, REPO_NAME, ITEM_NUMBER, COMMAND_OUTPUT, FAILING_TOTALS, MAX_LISTED, LAST_LINES, USAGE_SANDBOX,
  engineDirFor, parseSandboxArgs, releaseLine, edgeScrubber, defaultSandboxDeps, runSandboxCheck, runSandboxVerb,
};
