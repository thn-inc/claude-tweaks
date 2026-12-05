#!/usr/bin/env node
'use strict';

// bin/test-run.js — `ct-test-run -- <command...>` (#6629): classify a declared test command, take a suite slot
// in its lane, bound the workers, run it, and append one cost line. The logic is in lib/test-runs/path.js;
// this file is the CLI wrapper (run(argv, deps) + realDeps) and is normally reached through bin/ct-test-run.
//
// Exit codes: the command's own exit code once it ran (128+n after a signal); 2 when nothing ran — the
// command is not a declared test command, the invocation is malformed, or the suite slot is unusable —
// with the reason on stdout (not declared / slot unavailable) or stderr (usage), and a closing
// `test-run: nothing ran (exit 2).` line on stdout. `--help`/`-h` prints the usage line and exits 0.
//
// Test seam: CT_TEST_RUN_QUICK_WAIT_MS (a positive integer, read by realDeps only) replaces the 20 s
// quick-lane wait limit.

const os = require('os');
const { execFileSync, spawn } = require('child_process');
const { runTestPath, NOTHING_RAN } = require('./lib/test-runs/path');
const { holdSlot, resolveSuiteSlots } = require('./lib/verify/slot');
const { appendUnslotted } = require('./lib/suite-slot');
const { appendRunLine, readLines } = require('./lib/test-cost/log');
const { resolvePluginVersion } = require('./lib/plugin-version');
const { readDeclaration, resolveScopePath, DECLARATION_PATH } = require('./lib/verify/declaration');

const USAGE = 'test-run: usage: ct-test-run -- <command...>';
const QUICK_WAIT_MS = 20000;

function quickWaitFrom(env) {
  const raw = Number(env.CT_TEST_RUN_QUICK_WAIT_MS);
  return Number.isInteger(raw) && raw >= 1 ? raw : QUICK_WAIT_MS;
}

// Slot count: the declaration's concurrency.suiteSlots, else the verify-suite-slots policy key, else 1.
// A declaration or policy read failure leaves that source out.
function resolveSlots({ root, env }) {
  let declared = null;
  try {
    const r = readDeclaration(resolveScopePath(DECLARATION_PATH, root, root));
    if (r.ok && r.decl) declared = r.decl.concurrency.suiteSlots;
  } catch (_err) {
    declared = null;
  }
  let flag = null;
  try {
    const { resolvePolicy, callerDeps } = require('./resolve-policy');
    const out = resolvePolicy({ keys: ['verify-suite-slots'] }, callerDeps({ cwd: root, env, stderr: () => {} }));
    const entry = out && out.code === 0 && out.result ? out.result['verify-suite-slots'] : null;
    if (entry && Number.isInteger(entry.value) && entry.value >= 1) flag = entry.value;
  } catch (_err) {
    flag = null;
  }
  return resolveSuiteSlots({ declared, flag });
}

const realDeps = {
  cwd: () => process.cwd(),
  env: process.env,
  git: (args) => execFileSync('git', args, {
    cwd: process.cwd(), env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    maxBuffer: 256 * 1024 * 1024, // the gate's own bound; the 1 MB default overflows on a large repository's file list
  }),
  spawn,
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  now: () => Date.now(),
  cores: typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length,
  quickWaitMs: quickWaitFrom(process.env),
  holdSlot,
  appendUnslotted,
  appendRunLine,
  readLines,
  resolveSlots: ({ root }) => resolveSlots({ root, env: process.env }),
  build: () => resolvePluginVersion(process.env),
  proc: process,
};

function run(argv, deps = realDeps) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    deps.stdout(`${USAGE}\n`);
    return 0;
  }
  if (argv[0] !== '--' || argv.length < 2 || argv.slice(1).every((w) => w === '')) {
    deps.stderr(`${USAGE}\n`);
    deps.stdout(NOTHING_RAN);
    return 2;
  }
  return runTestPath({ words: argv.slice(1), deps });
}

module.exports = { run, realDeps };

if (require.main === module) {
  Promise.resolve(run(process.argv.slice(2), realDeps)).then((code) => {
    process.exitCode = code;
  }, (err) => {
    process.stderr.write(`test-run: ${err && err.message ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
