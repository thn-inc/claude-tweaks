#!/usr/bin/env node
// bin/design-decisions.js
//
// CLI wrapper around bin/lib/design-decisions (#6749): which design-decision
// files a /design-wrapper review reads for a changed-file list, and whether
// each is read whole or as excerpts. A thin shell — the decision lives in the
// library; this file owns the argv, the two file reads (the changed-files list,
// policy.yml) and the two policy keys. Zero runtime npm deps.
//
// Usage: design-decisions.js --changed-files <path> [--root <dir>]
// Output: one JSON object on stdout, indented over many lines — JSON.stringify({ root,
//   decisionsDir, remedyRoute, parts, uncovered, unreadable, changedOutsideRoot, totals },
//   null, 2). Indented, not one line: an over-budget part's outline makes the object as long
//   as the layer is large, and when the Bash tool saves a long output to a file, Read can page
//   short lines but truncates one long one at 2,000 characters. The resolver's Layer plus
//   `root`, `decisionsDir.invalid` and `remedyRoute` ({ value, invalid }, the
//   design-decision-remedy policy key). An invalid design-decisions-dir reports
//   decisionsDir.status "invalid" (value null, with an `INVALID: …` reason) and scans nothing; it is never read
//   as unset.
//
// --changed-files is a newline-separated file (a path with a space is one
// entry). --root defaults to the working directory and is the policy root:
// locatePolicyFile still falls back to the main checkout from a linked worktree.
// Both path flags resolve against deps.cwd().
//
// Exit codes (the Payload-1/Invocation-2 family, per
// .claude/skills/gh-api-module-pattern/cli-wrapper-contract.md, as wrap-up-engine.js):
//   0  the object was printed
//   1  the invocation was well-formed but its payload was not: --root is not a
//      directory, the --changed-files file cannot be read, or policy.yml exists
//      but cannot be read
//   2  malformed invocation: an unknown flag, a value flag with no value or given
//      twice, a missing --changed-files
// A throw from the resolver is a defect, not a payload failure: it is not caught here.
// Nothing is written to disk.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveDecisionsLayer } = require('./lib/design-decisions');
const { resolvePolicyConfig } = require('./lib/policy-schema');
const { resolveAgainst } = require('./lib/health-core/io');

const EXIT_OK = 0;
const EXIT_PAYLOAD = 1;
const EXIT_INVOCATION = 2;

const USAGE = 'usage: design-decisions.js --changed-files <path> [--root <dir>]';
const FLAGS = ['--changed-files', '--root'];
const DIR_KEY = 'design-decisions-dir';
const REMEDY_KEY = 'design-decision-remedy';
// What policy-schema.js's closedQuote rule refuses for this key: an opening quote that never closes
// (what a `#` inside the quotes leaves, since parseFlatLines cuts at it) or a blank quoted value.
const INVALID_DIR_REASON = `INVALID: ${DIR_KEY} value does not parse (unclosed quote or blank quoted value)`;

// { opts } | { help: true } | { error }. A value flag needs a value: a missing or
// `--`-led one is refused.
function parseArgs(argv) {
  const args = [...argv];
  const opts = {};
  while (args.length) {
    const flag = args.shift();
    if (flag === '--help' || flag === '-h') return { help: true };
    if (!FLAGS.includes(flag)) return { error: `unknown argument ${JSON.stringify(flag)}` };
    if (Object.hasOwn(opts, flag)) return { error: `${flag} given more than once` };
    const value = args.shift();
    if (value === undefined || value.startsWith('--') || value.trim() === '') return { error: `${flag} requires a value` };
    opts[flag] = value;
  }
  return { opts };
}

// null on ENOENT, the text otherwise; any other failure throws (→ exit 1).
function readFileOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function run(argv, deps = realDeps) {
  const fail = (code, msg) => {
    deps.stderr(`design-decisions: ${msg}\n`);
    return code;
  };

  const parsed = parseArgs(argv);
  if (parsed.help) {
    deps.stdout(`${USAGE}\n`);
    return EXIT_OK;
  }
  if (parsed.error) return fail(EXIT_INVOCATION, `${parsed.error}\n${USAGE}`);
  const { '--changed-files': listFlag, '--root': rootFlag } = parsed.opts;
  if (listFlag === undefined) return fail(EXIT_INVOCATION, `--changed-files is required\n${USAGE}`);

  const cwd = deps.cwd();
  const root = path.resolve(resolveAgainst(cwd, rootFlag === undefined ? '.' : rootFlag));
  try {
    if (!fs.statSync(root).isDirectory()) return fail(EXIT_PAYLOAD, `--root is not a directory: ${root}`);
  } catch (err) {
    return fail(EXIT_PAYLOAD, `--root is not a directory: ${root} (${err.code || err.message})`);
  }

  let changedFiles;
  try {
    changedFiles = fs.readFileSync(resolveAgainst(cwd, listFlag), 'utf8').split('\n');
  } catch (err) {
    return fail(EXIT_PAYLOAD, `cannot read changed-files list ${listFlag}: ${err.code || err.message}`);
  }

  let policy;
  try {
    // homeDir goes in as the function: the factory-policy lookup calls it, and falls back to
    // env.HOME when handed anything else (policy-factory.js), as resolve-policy.js passes it.
    const resolved = resolvePolicyConfig({
      git: () => root,
      readFile: readFileOrNull,
      keys: [DIR_KEY, REMEDY_KEY],
      cwd: root,
      env: deps.env,
      homeDir: deps.homeDir,
    });
    policy = resolved.result;
    // Newline-terminated lines (an unreadable factory policy file, say), as resolve-policy.js prints them.
    for (const warning of resolved.factoryWarnings || []) deps.stderr(warning);
  } catch (err) {
    return fail(EXIT_PAYLOAD, `cannot read policy.yml: ${err.code || err.message}`);
  }
  const dirEntry = policy[DIR_KEY];
  const remedyEntry = policy[REMEDY_KEY];
  const dirInvalid = dirEntry.invalid === true;

  // No try/catch: the resolver reports unreadable files in-band (`unreadable`), so an exception
  // from it is a defect, not a payload failure. It propagates (an uncaught throw, exit 1 with a
  // stack) rather than reading as a bad input file.
  const layer = deps.resolveLayer({ root, changedFiles, decisionsDir: dirInvalid ? null : dirEntry.value });

  const decisionsDir = dirInvalid
    ? { ...layer.decisionsDir, status: 'invalid', reason: INVALID_DIR_REASON, invalid: true }
    : { ...layer.decisionsDir, invalid: false };
  deps.stdout(`${JSON.stringify({
    root,
    decisionsDir,
    remedyRoute: { value: remedyEntry.value, invalid: remedyEntry.invalid === true },
    parts: layer.parts,
    uncovered: layer.uncovered,
    unreadable: layer.unreadable,
    changedOutsideRoot: layer.changedOutsideRoot,
    totals: layer.totals,
  }, null, 2)}\n`);
  return EXIT_OK;
}

const realDeps = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  cwd: () => process.cwd(),
  env: process.env,
  homeDir: () => os.homedir(),
  resolveLayer: resolveDecisionsLayer,
};

module.exports = { run, realDeps, USAGE, EXIT_OK, EXIT_PAYLOAD, EXIT_INVOCATION };

if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);
