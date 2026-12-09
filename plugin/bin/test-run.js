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
// Under a heavy-run lane that already holds the typed call (#6860), a repository that set no suite limit takes
// no suite slot: resolveSlots reports whether a limit was set, and runTestPath asks the lane.
//
// Test seam: CT_TEST_RUN_QUICK_WAIT_MS (a positive integer, read by realDeps only) replaces the 20 s
// quick-lane wait limit.

const { execFileSync, spawn } = require('child_process');
const { runTestPath, NOTHING_RAN } = require('./lib/test-runs/path');
const { holdSlot, resolveSuiteSlots } = require('./lib/verify/slot');
const { appendUnslotted } = require('./lib/suite-slot');
const { appendRunLine, readLines } = require('./lib/test-cost/log');
const { resolvePluginVersion } = require('./lib/plugin-version');
const { coreCount } = require('./lib/core-count');
const { readPolicyEntry, repositorySetLimit, readDeclaredSlots, UNREADABLE } = require('./lib/test-runs/lane');

const USAGE = 'test-run: usage: ct-test-run -- <command...>';
const QUICK_WAIT_MS = 20000;

function quickWaitFrom(env) {
  const raw = Number(env.CT_TEST_RUN_QUICK_WAIT_MS);
  return Number.isInteger(raw) && raw >= 1 ? raw : QUICK_WAIT_MS;
}

// Slot count: the declaration's concurrency.suiteSlots, else the verify-suite-slots policy key, else 1.
// A declaration or policy read failure leaves that source out. limitSet: the repository set a limit (its
// declaration's count, or a verify-suite-slots entry that is not the schema default; an unreadable policy counts).
function resolveSlots({ root, env }) {
  // lane.js's one definition of a declaration read: a declaration that exists but does not parse or validate
  // may carry a limit, so it counts as one (limitSet) while leaving the slot count to the other sources.
  const read = readDeclaredSlots(root);
  const unreadable = read === UNREADABLE;
  const declared = unreadable ? null : read;
  let flag = null;
  const entry = readPolicyEntry({ root, env });
  if (entry && Number.isInteger(entry.value) && entry.value >= 1) flag = entry.value;
  return { ...resolveSuiteSlots({ declared, flag }), limitSet: unreadable || repositorySetLimit({ declaredSlots: declared, policyEntry: entry }) };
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
  cores: coreCount(),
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
