'use strict';
// The engine's Test step (#6384): the project card's `tests.affected` command, run after Build's commit and push, in the
// root of the working copy, through worker.js's `runTestCommand` and no other way. This module starts no process: the
// command runs under the sandbox profile the launcher builds, and every git call goes through workspace.js. A test
// asserts both (the call path, and the scan that no engine file but worker.js loads child_process).
//
// The tree. `tree` is the one that was committed. The working copy is put at it (`restoreTree`) before the command and
// again after it: the pushed commit stands whatever the command wrote, and nothing here reads the working copy as
// something to commit. runTest commits nothing. Residual of the launcher: a descendant of the command may still write after
// the verdict, so the working copy is never read again for content.
//
// What counts as a fault. The sandbox lets the command write neither HEAD nor the index, so `treeMoved` is true only when
// HEAD, or the tree the index holds, is not what it was (an untracked file or an edited tracked file is not a fault; the
// restore puts both back). `treeMoved` is a setup fault: its `detail` names it, the step stops with that one line, and
// the item stays at its checkpoint. A nested repository the command left in the working copy (restoreTree refuses it,
// it is never staged), a git failure while restoring, a `runTestCommand` that throws and a start the sandbox could not
// make (`failed` with reason `launch-error`) are setup faults too, never an unhandled throw and never a test failure.
// The caller reads `setupFault` before `outcome`: `outcome` is the runner's own word and stays so, even `passed` when only the
// restore after it failed, so a result with `setupFault` true is never a verdict on the tests.
// A runner that throws, answers with a non-object, or names an outcome other than passed, failed or interrupted is a setup
// fault too, with a best-effort restore. The tree handed in must be the one HEAD holds, else it is a setup fault and
// nothing runs.
//
// The install. When the card names `tests.install`, that command runs first, through worker.js's `runInstallCommand`, in
// the same working copy and after the restore at the committed tree; the working copy is put at the tree again after it
// (ignored installs such as node_modules survive that), and the test command then runs with the package manager home the
// install used. An install that fails, cannot start or throws is a setup fault, not a test failure: the tests were never
// run, so the result is no verdict on them. An interrupted install is an interruption, and one that moves HEAD or the
// index is `treeMoved`; in every such case the test command does not run.
//
// The package folders. The install's package store and package manager home are per Test step, not shared: worker.js's
// `openPackages(outDir)` makes `<outDir>/test-packages-<hex>/{store,home}` after the first restore, and `close()` runs in a
// `finally` on every path. A build script inside the install could otherwise alter a store or a package manager that a
// later item runs (sandbox.js, "Dependencies"). A note from `close()` joins the result's detail, and is dropped when the
// result has none: the sweep of `workers/test-*/` removes the folder later. Every dependency-backed Test step installs cold.
//
// Build runs the same install. `installStep` is installFirst with its folders opened and left open: run-item.js calls it before
// the Build worker and holds the folders for the Build visit (the worker gets the home), closing them itself.
//
// -> { outcome: 'passed' | 'failed' | 'interrupted', reason, output, cut, treeMoved, setupFault, faultStep, detail }. `faultStep` is
//    'install' for every fault the install step builds, 'test' for the test command's own setup faults and the checks before
//    it, and null when `setupFault` is false. `outcome`,
//    `reason`, `output`, `cut` are the runner's own words; `detail` is one printable line (the runner's, or this module's)
//    or null. A fault before the command ran is `failed` with reason null and no output. An already aborted signal
//    answers `interrupted` (reason pause, else engine-restart) before anything runs, as runBuild does.
const workspace = require('./workspace');
const { collapse } = require('./files');
const { redactOrWithhold } = require('../walkthrough/redact');

const DETAIL_MAX = 400;
const OUTCOMES = Object.freeze(['passed', 'failed', 'interrupted']);

const describe = (err) => (err && (err.message || err.code) ? String(err.message || err.code) : String(err));

// Best effort after a runner that did not answer: the working copy back at the tree. -> '' or '; ' and why it is not.
function putBack(at, tree) {
  try {
    workspace.restoreTree({ ...at, tree });
    return '';
  } catch (err) {
    return `; the working copy could not be put back at the committed tree: ${describe(err)}`;
  }
}

function fault(detail, extra = {}) {
  return { outcome: 'failed', reason: null, output: '', cut: false, treeMoved: false, setupFault: true, faultStep: 'test', detail: collapse(detail, DETAIL_MAX), ...extra };
}

// The card's install, on the committed tree, before the test command. -> null (go on to the test command) or the result
// that ends the step. The restore after it is the one the test command gets anyway; it keeps ignored installs.
// `aim` finishes "the committed tree is not ..." in the tree-moved line: what the tree is for (the test command, by default).
async function installFirst({ ctx, at, tree, before, install, signal, runInstallCommand, packages, aim = 'what would be tested' }) {
  // every fault from here is the install's: `faultStep` says so without anyone reading `detail`
  const bad = (detail, extra = {}) => fault(detail, { faultStep: 'install', ...extra });
  let result;
  try {
    result = await runInstallCommand({
      command: install, workingCopy: ctx.workDir, outDir: ctx.outDir || ctx.itemDir,
      commandOutput: ctx.proc.worker.commandOutput, silence: ctx.proc.worker.silence, signal, engineDir: ctx.dir,
      packages: { store: packages.store, home: packages.home },
    });
  } catch (err) {
    return bad(`the install command failed (${describe(err)})${putBack(at, tree)}`);
  }
  if (result === null || typeof result !== 'object' || !OUTCOMES.includes(result.outcome)) {
    return bad(`the install command failed (it answered with no usable outcome)${putBack(at, tree)}`);
  }
  if (result.outcome === 'interrupted') {
    // A put-back that fails is named, as every other one here is; the stop is still the stop, not a setup fault.
    const left = putBack(at, tree);
    return { outcome: 'interrupted', reason: result.reason === undefined ? null : result.reason, output: '', cut: false, treeMoved: false, setupFault: false, faultStep: null, detail: left ? collapse(left.slice(2), DETAIL_MAX) : null };
  }
  if (result.outcome === 'failed') {
    let how = `exit ${result.code}`;
    if (result.reason === 'launch-error') how = result.detail || 'launch-error';
    else if (result.signal) how = `signal ${result.signal}`;
    const lines = (typeof result.output === 'string' ? result.output : '').split('\n').map((l) => l.trim()).filter(Boolean);
    // The quoted line is the install's own output, which a dependency's lifecycle script writes, and the detail leaves the
    // machine in the waiting event: a secret-shaped value in it is redacted, or the line withheld whole, as the test
    // output is (run-item.js, eventReadings). Only that line: the engine's own words around it keep their paths, which
    // waitFor scrubs for the event and keeps for the terminal line.
    const quoted = lines.length ? redactOrWithhold(lines[lines.length - 1]).text : '';
    // The runner's own notes (a temporary directory or process record left, a proxy that would not close) ride along, as the
    // test command's do; a launch error's detail is already the reason.
    const notes = result.reason !== 'launch-error' && typeof result.detail === 'string' && result.detail ? `; ${result.detail}` : '';
    // the last 20 lines ride along raw for the failing-base state (base-state.js's runBaseAt scrubs them)
    return bad(`the install command failed (${how})${quoted ? `: ${quoted}` : ''}${notes}${putBack(at, tree)}`, { installTail: lines.slice(-20) });
  }
  try {
    if (workspace.headAt(at) !== before || workspace.indexTree(at) !== tree) {
      return bad(`HEAD or the index moved while the install command ran; the committed tree is not ${aim}`, { treeMoved: true });
    }
    workspace.restoreTree({ ...at, tree });
  } catch (err) {
    return bad(`the working copy could not be put back at the committed tree after the install: ${describe(err)}`);
  }
  return null;
}

// The card's install as a step of its own, for Build: opens the folders, installs on the working copy at `tree` (the caller
// has put it there), and leaves the folders open. -> { packages: null } (no tests.install: nothing opened or run),
// { packages } (open, the caller closes) or { stopped } (installFirst's result; the folders are already closed). An already
// aborted signal answers { stopped } interrupted (reason pause, else engine-restart) with nothing opened, as runTest does. A throw
// closes the folders and propagates.
async function installStep({
  ctx, tree, signal, runInstallCommand = require('./worker').runInstallCommand, openPackages = require('./worker').openPackages,
}) {
  const install = ctx.projectCard && ctx.projectCard.tests && ctx.projectCard.tests.install;
  if (typeof install !== 'string' || install === '') return { packages: null };
  if (signal && signal.aborted) {
    return { stopped: { outcome: 'interrupted', reason: signal.reason === 'pause' ? 'pause' : 'engine-restart', output: '', cut: false, treeMoved: false, setupFault: false, faultStep: null, detail: null } };
  }
  const { exec, github, workDir } = ctx;
  const at = { exec, github, workDir };
  let packages;
  let before;
  try {
    before = workspace.headAt(at);
    packages = openPackages(ctx.outDir || ctx.itemDir);
  } catch (err) {
    return { stopped: fault(`the package folders for the install could not be made: ${describe(err)}`, { faultStep: 'install' }) };
  }
  let stopped = null;
  let done = false;
  try {
    stopped = await installFirst({ ctx, at, tree, before, install, signal, runInstallCommand, packages, aim: 'what the Build worker would start from' });
    done = stopped === null;
  } finally {
    if (!done) {
      let note;
      try {
        note = packages.close();
      } catch (err) {
        note = `the package folders could not be removed: ${describe(err)}`;
      }
      if (note && stopped && stopped.detail) stopped = { ...stopped, detail: collapse(`${stopped.detail}; ${note}`, DETAIL_MAX) };
    }
  }
  return stopped ? { stopped } : { packages };
}

async function runTest({
  ctx, tree, command, signal, runTestCommand = require('./worker').runTestCommand, runInstallCommand = require('./worker').runInstallCommand,
  openPackages = require('./worker').openPackages,
}) {
  if (signal && signal.aborted) {
    return { outcome: 'interrupted', reason: signal.reason === 'pause' ? 'pause' : 'engine-restart', output: '', cut: false, treeMoved: false, setupFault: false, faultStep: null, detail: null };
  }
  const card = ctx.projectCard && ctx.projectCard.tests && ctx.projectCard.tests.affected;
  const line = command !== undefined ? command : card;
  if (typeof line !== 'string' || line === '') return fault('the project card has no tests.affected');
  const { exec, github, workDir } = ctx;
  const at = { exec, github, workDir };
  let before;
  try {
    // The tree is the one the pushed commit holds: a stale or never-committed one is never restored over and tested.
    if (workspace.headTree(at) !== tree) return fault('the tree to test is not the one HEAD holds; the committed tree is not what would be tested');
    workspace.restoreTree({ ...at, tree });
    before = workspace.headAt(at);
  } catch (err) {
    return fault(`the working copy could not be put at the committed tree: ${describe(err)}`);
  }
  const install = ctx.projectCard && ctx.projectCard.tests && ctx.projectCard.tests.install;
  const args = { ctx, at, tree, before, line, install, signal, runTestCommand, runInstallCommand };
  if (typeof install !== 'string' || install === '') return installedAndTested(args, null);
  let packages;
  try {
    packages = openPackages(ctx.outDir || ctx.itemDir);
  } catch (err) {
    return fault(`the package folders for the install could not be made: ${describe(err)}`, { faultStep: 'install' });
  }
  let out;
  let note = null;
  try {
    out = await installedAndTested(args, packages);
  } finally {
    // close() never throws; a throw from a stand-in must not hide the step's own result or error.
    try {
      note = packages.close();
    } catch (err) {
      note = `the package folders could not be removed: ${describe(err)}`;
    }
  }
  return note && out.detail ? { ...out, detail: collapse(`${out.detail}; ${note}`, DETAIL_MAX) } : out;
}

// From the install (when `packages` is given) to the end of the step: the install, the test command and the restores.
async function installedAndTested({ ctx, at, tree, before, line, install, signal, runTestCommand, runInstallCommand }, packages) {
  if (packages !== null) {
    const stopped = await installFirst({ ctx, at, tree, before, install, signal, runInstallCommand, packages });
    if (stopped) return stopped;
  }
  const { workDir } = ctx;
  let result;
  try {
    result = await runTestCommand({
      command: line, workingCopy: workDir, outDir: ctx.outDir || ctx.itemDir,
      commandOutput: ctx.proc.worker.commandOutput, silence: ctx.proc.worker.silence, signal,
      // the folder the engine resolved, so the token-folder denial is for it and not for a default
      engineDir: ctx.dir,
      ...(packages !== null ? { packages: { home: packages.home } } : {}),
    });
  } catch (err) {
    return fault(`the test command could not be started: ${describe(err)}${putBack(at, tree)}`);
  }
  if (result === null || typeof result !== 'object' || !OUTCOMES.includes(result.outcome)) {
    return fault(`the test command answered with no usable outcome${putBack(at, tree)}`);
  }
  const launchFailed = result.outcome === 'failed' && result.reason === 'launch-error';
  const out = {
    outcome: result.outcome, reason: result.reason === undefined ? null : result.reason, output: typeof result.output === 'string' ? result.output : '',
    cut: result.cut === true, treeMoved: false,
    setupFault: launchFailed,
    faultStep: launchFailed ? 'test' : null,
    detail: result.detail ? collapse(result.detail, DETAIL_MAX) : null,
  };
  try {
    const moved = workspace.headAt(at) !== before || workspace.indexTree(at) !== tree;
    if (moved) return { ...out, treeMoved: true, setupFault: true, faultStep: 'test', detail: 'HEAD or the index moved while the test command ran; the committed tree is not what was tested' };
    workspace.restoreTree({ ...at, tree });
  } catch (err) {
    return { ...out, setupFault: true, faultStep: 'test', detail: collapse(`the working copy could not be put back at the committed tree: ${describe(err)}`, DETAIL_MAX) };
  }
  return out;
}

module.exports = { runTest, installStep };
