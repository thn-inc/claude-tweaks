#!/usr/bin/env node
'use strict';
// tools/engine-test-step-ci.js: the engine-test-step workflow's entry (#6946), a thin wrapper over `engine sandbox`'s module
// (plugin/bin/lib/engine/sandbox-check.js, #7003), which clones the checkout at the engine's path length and runs the
// project card's baseline through the engine's Test step under its sandbox:
//
//   node tools/engine-test-step-ci.js [--command <cmd>] [--log <file>]
//
// It prints one line of its own, `engine-test-step: running engine sandbox in {working copy}`, once the clone exists and
// before the run, so a step cancelled mid-run still shows where it ran; then the command's lines pass through unchanged, and
// it exits with the command's exit code (0 passed, 1 a test failed or the run was interrupted, 2 a setup fault or a card that
// is missing or invalid). The test output reaches --log only. Usage and a usage error print and exit 2 (0 for --help) before
// the command runs. Seam: run(argv, deps).

const path = require('node:path');
const sandbox = require('../plugin/bin/lib/engine/sandbox-check');

const { ITEM_FOLDER_MIN, REPO_NAME, ITEM_NUMBER, COMMAND_OUTPUT, engineDirFor } = sandbox;
const USAGE = 'usage: node tools/engine-test-step-ci.js [--command <cmd>] [--log <file>]';
const ROOT = path.join(__dirname, '..');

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

const line = (stream) => (text) => stream.write(text.endsWith('\n') ? text : `${text}\n`);

async function run(argv, given = {}) {
  const { runSandboxCheck = sandbox.runSandboxCheck, ...deps } = { stdout: line(process.stdout), stderr: line(process.stderr), ...given };
  const flags = parseArgs(argv);
  if (flags === null) {
    deps.stderr(USAGE);
    return 2;
  }
  if (flags.help) {
    deps.stdout(USAGE);
    return 0;
  }
  return runSandboxCheck({ lastGreen: null, command: flags.command, log: flags.log }, {
    ...deps, source: ROOT, onClone: (wc) => deps.stdout(`engine-test-step: running engine sandbox in ${wc}`),
  });
}

module.exports = { ITEM_FOLDER_MIN, REPO_NAME, ITEM_NUMBER, COMMAND_OUTPUT, engineDirFor, USAGE, parseArgs, run };

if (require.main === module) {
  const controller = new AbortController();
  // A signal stops the run the way an engine restart does: the outcome is interrupted, which exits 1, not a setup fault.
  for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => controller.abort('engine-restart'));
  run(process.argv.slice(2), { signal: controller.signal }).then((code) => { process.exitCode = code; }).catch((err) => {
    process.stderr.write(`engine-test-step-ci.js: ${err.message}\n`);
    process.exitCode = 2;
  });
}
