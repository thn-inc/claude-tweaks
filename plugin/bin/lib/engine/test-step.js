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
// -> { outcome: 'passed' | 'failed' | 'interrupted', reason, output, cut, treeMoved, setupFault, detail }. `outcome`,
//    `reason`, `output`, `cut` are the runner's own words; `detail` is one printable line (the runner's, or this module's)
//    or null. A fault before the command ran is `failed` with reason null and no output. An already aborted signal
//    answers `interrupted` (reason pause, else engine-restart) before anything runs, as runBuild does.
const workspace = require('./workspace');
const { collapse } = require('./files');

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
  return { outcome: 'failed', reason: null, output: '', cut: false, treeMoved: false, setupFault: true, detail: collapse(detail, DETAIL_MAX), ...extra };
}

async function runTest({ ctx, tree, command, signal, runTestCommand = require('./worker').runTestCommand }) {
  if (signal && signal.aborted) {
    return { outcome: 'interrupted', reason: signal.reason === 'pause' ? 'pause' : 'engine-restart', output: '', cut: false, treeMoved: false, setupFault: false, detail: null };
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
  let result;
  try {
    result = await runTestCommand({
      command: line, workingCopy: workDir, outDir: ctx.outDir || ctx.itemDir,
      commandOutput: ctx.proc.worker.commandOutput, silence: ctx.proc.worker.silence, signal,
      // the folder the engine resolved, so the token-folder denial is for it and not for a default
      engineDir: ctx.dir,
    });
  } catch (err) {
    return fault(`the test command could not be started: ${describe(err)}${putBack(at, tree)}`);
  }
  if (result === null || typeof result !== 'object' || !OUTCOMES.includes(result.outcome)) {
    return fault(`the test command answered with no usable outcome${putBack(at, tree)}`);
  }
  const out = {
    outcome: result.outcome, reason: result.reason === undefined ? null : result.reason, output: typeof result.output === 'string' ? result.output : '',
    cut: result.cut === true, treeMoved: false,
    setupFault: result.outcome === 'failed' && result.reason === 'launch-error',
    detail: result.detail ? collapse(result.detail, DETAIL_MAX) : null,
  };
  try {
    const moved = workspace.headAt(at) !== before || workspace.indexTree(at) !== tree;
    if (moved) return { ...out, treeMoved: true, setupFault: true, detail: 'HEAD or the index moved while the test command ran; the committed tree is not what was tested' };
    workspace.restoreTree({ ...at, tree });
  } catch (err) {
    return { ...out, setupFault: true, detail: collapse(`the working copy could not be put back at the committed tree: ${describe(err)}`, DETAIL_MAX) };
  }
  return out;
}

module.exports = { runTest };
