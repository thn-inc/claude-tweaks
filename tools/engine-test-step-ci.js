#!/usr/bin/env node
'use strict';
// tools/engine-test-step-ci.js: runs the project card's baseline test command the way the engine's Test step runs it, and
// exits on the verdict (#6946), so a pull request is checked under the same sandbox the engine uses:
//
//   node tools/engine-test-step-ci.js [--command <cmd>] [--log <file>]
//
// The checkout is cloned standalone (--no-hardlinks, detached at its HEAD) into <itemDir>/work, where itemDir is the folder
// checkpoint.js gives an engine item under a temporary engine folder, and the command then runs through worker.js's
// runTestCommand, the only way this tool reaches the sandbox. A standalone clone, because a linked worktree's gitfile points
// outside the sandbox profile; an engine-length item folder (ITEM_FOLDER_MIN), because the maintainer's real folder is that
// long and paths of about 234 characters hit ENAMETOOLONG. A temp root shorter than that is padded by one path part. The
// root is made under /tmp, which keeps the item folder at the engine's real length; os.tmpdir() on macOS
// (/private/var/folders/.../T/) would overshoot it, and is only the fallback. Without --command the command is the card's
// tests.baseline. --log also writes the output and the closing line to a file.
// The temp tree is removed when the run ends. Slice 4 parts 7-8 reuse run and engineDirFor.
// Exit codes: 0 the command passed with no failing-tests totals line; 1 it failed, was interrupted, hit a ceiling, or passed
// with a totals line that says tests failed; 2 a setup fault (no sandbox, a launch error, a clone or card that failed, an
// unwritable --log after a pass) or bad usage. Each non-zero exit says why on stderr. Seam: run(argv, deps).

const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const util = require('node:util');
const { runTestCommand } = require('../plugin/bin/lib/engine/worker');
const { itemDir } = require('../plugin/bin/lib/engine/checkpoint');
const { loadProcess, parseProjectCard } = require('../plugin/bin/lib/engine/shapes');
const { engineDir: engineDirOf } = require('../plugin/bin/lib/engine/lock');

const ITEM_FOLDER_MIN = 71;
const REPO_NAME = 'claude-tweaks';
const ITEM_NUMBER = 1000;
const COMMAND_OUTPUT = 2000000;
const USAGE = 'usage: node tools/engine-test-step-ci.js [--command <cmd>] [--log <file>]';
const ROOT = path.join(__dirname, '..');
// The TAP or spec reporter's totals line with a non-zero failure count. A command can exit 0 while its own totals count
// failures (a wrapper that drops node --test's exit code), so a passed outcome with this line still exits 1: the job never
// goes green over failing tests.
const FAILING_TOTALS = /^\s*(?:#|ℹ) fail ([1-9]\d*)\s*$/m;
const execFile = util.promisify(cp.execFile);

// The engine folder under root, padded by one path part when the item folder would be shorter than min; a longer one is left.
function engineDirFor(root, min = ITEM_FOLDER_MIN) {
  const under = (base) => engineDirOf({ HOME: base });
  const unpadded = itemDir(under(root), REPO_NAME, ITEM_NUMBER);
  if (unpadded.length >= min) return { engineDir: under(root), item: unpadded };
  const engineDir = under(path.join(root, 'p'.repeat(Math.max(1, min - unpadded.length - 1))));
  return { engineDir, item: itemDir(engineDir, REPO_NAME, ITEM_NUMBER) };
}

function exitCodeFor(result) {
  if (result.outcome === 'passed') return FAILING_TOTALS.test(result.output ?? '') ? 1 : 0;
  return result.reason === 'launch-error' ? 2 : 1;
}

function parseArgs(argv) {
  const flags = { command: null, log: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--help' || argv[i] === '-h') return { ...flags, help: true };
    const name = { '--command': 'command', '--log': 'log' }[argv[i]];
    const value = argv[(i += 1)];
    if (!name || !value || value.startsWith('--')) return null;
    flags[name] = value;
  }
  return flags;
}

function defaultDeps() {
  return {
    runTestCommand,
    git: async (args) => (await execFile('git', args, { maxBuffer: 16 * 1024 * 1024, windowsHide: true })).stdout,
    loadProcess,
    mkdtemp: () => {
      try { return fs.realpathSync(fs.mkdtempSync('/tmp/ets')); } catch { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ets-'))); }
    },
    rm: (dir) => fs.rmSync(dir, { recursive: true, force: true }),
    writeFile: (file, text) => fs.writeFileSync(file, text),
    now: () => Date.now(),
    stdout: (text) => process.stdout.write(text.endsWith('\n') ? text : `${text}\n`),
    stderr: (text) => process.stderr.write(text.endsWith('\n') ? text : `${text}\n`),
    source: ROOT,
    env: process.env,
    signal: undefined,
  };
}

async function run(argv, given = {}) {
  const deps = { ...defaultDeps(), ...given };
  // The default card reader follows the checkout that is cloned.
  if (typeof given.readCard !== 'function') deps.readCard = () => fs.readFileSync(path.join(deps.source, '.claude-tweaks', 'project-card.yml'), 'utf8');
  const flags = parseArgs(argv);
  if (flags === null) {
    deps.stderr(USAGE);
    return 2;
  }
  if (flags.help) {
    deps.stdout(USAGE);
    return 0;
  }
  let command = flags.command;
  if (command === null) {
    try {
      command = parseProjectCard(deps.readCard()).tests.baseline;
      if (typeof command !== 'string' || !command) throw new Error('tests.baseline is not a command');
    } catch (err) {
      deps.stderr(`engine-test-step-ci.js: the card's tests.baseline cannot be read (${err.message}); pass --command <cmd>`);
      return 2;
    }
  }
  const state = { root: null };
  let code;
  try {
    code = await runIn(deps, flags, command, state);
  } finally {
    if (state.root !== null) {
      try {
        deps.rm(state.root);
      } catch (err) {
        deps.stderr(`engine-test-step-ci.js: the temp tree could not be removed (${err.code ?? err.message})`);
        code = code === 0 ? 2 : code;
      }
    }
  }
  return code;
}

async function runIn(deps, flags, command, state) {
  try {
    state.root = deps.mkdtemp();
    const { engineDir, item } = engineDirFor(state.root);
    const workingCopy = path.join(item, 'work');
    // The engine's Test step passes <item>/workers as outDir (item-state.js), and the child's TMPDIR is made under it, so
    // the TMPDIR here has the engine's length too.
    const outDir = path.join(item, 'workers');
    fs.mkdirSync(outDir, { recursive: true });
    // Detached at the source's HEAD, so the head in the closing line names the commit that was tested.
    await deps.git(['clone', '--quiet', '--no-hardlinks', deps.source, workingCopy]);
    const head = (await deps.git(['-C', deps.source, 'rev-parse', 'HEAD'])).trim();
    await deps.git(['-C', workingCopy, 'checkout', '--quiet', '--detach', head]);
    // Printed before the run, so a step cancelled mid-run still shows what it was running.
    deps.stdout(`engine-test-step: running ${JSON.stringify(command)}, item folder ${item.length} characters, head ${head.slice(0, 10)}`);
    const started = deps.now();
    const result = await deps.runTestCommand({
      command, workingCopy, commandOutput: COMMAND_OUTPUT, silence: deps.loadProcess().worker.silence,
      outDir, engineDir, signal: deps.signal, env: deps.env,
    });
    const seconds = Math.round((deps.now() - started) / 1000);
    const closing = `engine-test-step: ${result.outcome} (reason ${result.reason ?? 'none'}), exit ${result.code ?? 'none'}, ${seconds}s, item folder ${item.length} characters, head ${head.slice(0, 10)}`;
    if (result.output) deps.stdout(result.output);
    if (result.detail) deps.stderr(result.detail);
    deps.stdout(closing);
    let code = exitCodeFor(result);
    if (code === 1 && result.outcome === 'passed') deps.stderr('engine-test-step-ci.js: the command passed but its output reports failing tests');
    else if (code !== 0) deps.stderr(`engine-test-step-ci.js: ${result.outcome}${result.reason ? ` (${result.reason})` : ''}`);
    if (flags.log !== null) {
      try {
        const outputBlock = result.output ? `${result.output}\n` : '';
        deps.writeFile(flags.log, `${outputBlock}${closing}\n`);
      } catch (err) {
        deps.stderr(`engine-test-step-ci.js: the log file could not be written (${err.code ?? err.message})`);
        if (code === 0) code = 2;
      }
    }
    return code;
  } catch (err) {
    deps.stderr(`engine-test-step-ci.js: ${err.code === 'SANDBOX_UNAVAILABLE' ? 'the sandbox is not available' : err.message}`);
    return 2;
  }
}

module.exports = { ITEM_FOLDER_MIN, REPO_NAME, ITEM_NUMBER, COMMAND_OUTPUT, engineDirFor, exitCodeFor, parseArgs, defaultDeps, run };

if (require.main === module) {
  const controller = new AbortController();
  // A signal stops the run the way an engine restart does: the outcome is interrupted, which exits 1, not a setup fault.
  for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => controller.abort('engine-restart'));
  run(process.argv.slice(2), { signal: controller.signal }).then((code) => { process.exitCode = code; }).catch((err) => {
    process.stderr.write(`engine-test-step-ci.js: ${err.message}\n`);
    process.exitCode = 2;
  });
}
