#!/usr/bin/env node
// bin/residue.js — compute outstanding residue at close time.
//
// Exit codes: 0 for any successful render INCLUDING a degraded one; 2 only
// for a malformed invocation. Copies bin/wrap-up-state.js's contract — a
// degraded read must never cost the caller the whole report.
// Exports { run, realDeps, parseArgs }: run(argv, deps) returns the exit code and reaches the
// outside world only through deps (stdout, stderr, cwd, env, runner, runSuite) — the entry
// contract is .claude/skills/gh-api-module-pattern/cli-wrapper-contract.md.
'use strict';

const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const sharedPrimitives = require('./lib/shared-primitives');

const { LARGE_MAX_BUFFER_BYTES } = sharedPrimitives;
const { ghOptions, injectedGhDeps } = require('./lib/repo-resolve');
const { resolveScope } = require('./lib/residue/scope');
const { hasTestScript } = require('./lib/residue/detect-test-script');
const { probeWorktrees, defaultIsDirty } = require('./lib/residue/probes/worktrees');
const { probeBranches } = require('./lib/residue/probes/branches');
const { probeForge, readPrStates } = require('./lib/residue/probes/forge');
const { probeSuite, localRunsSkip } = require('./lib/residue/probes/suite');
const { readDeclaration, DECLARATION_PATH } = require('./lib/verify/declaration');
const { probeRelease } = require('./lib/residue/probes/release');
const { probePipelineRuns } = require('./lib/residue/probes/pipeline-runs');
const { probeArtifacts } = require('./lib/residue/probes/artifacts');
const { renderOutstanding } = require('./lib/residue/render');
const { filterResultsByScope } = require('./lib/residue/scope-filter');

function parseArgs(argv) {
  // 'repo' is the default deliberately: it is what this CLI has always done
  // (--scope was parsed but never read), so defaulting to it keeps every
  // existing caller and documented behavior valid. A red-suite finding is
  // now always `scope: 'blast-radius'` and so is never hidden under either
  // scope; 'repo' still matters for other `observed` findings (a sibling
  // worktree, another lane's PR) that blast-radius would otherwise drop.
  const out = {
    base: null, scope: 'repo', integrationBranch: 'origin/main', json: false, noSuite: false, ownPr: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const next = argv[i + 1];
    if (argv[i] === '--base' && next && !next.startsWith('--')) { out.base = next; i += 1; continue; }
    if (argv[i] === '--scope' && next && !next.startsWith('--')) { out.scope = next; i += 1; continue; }
    if (argv[i] === '--integration-branch' && next && !next.startsWith('--')) { out.integrationBranch = next; i += 1; continue; }
    // No pre-existing --flag-value integer-flag convention in this file to
    // mirror; Number(next) on a non-numeric or non-integer string yields NaN
    // or a fraction, both caught by main()'s Number.isInteger(opts.ownPr)
    // check below — same two-step parse/validate split release-claim.js and
    // materialize.js use for their own positive-integer args.
    if (argv[i] === '--own-pr' && next && !next.startsWith('--')) { out.ownPr = Number(next); i += 1; continue; }
    if (argv[i] === '--json') { out.json = true; continue; }
    if (argv[i] === '--no-suite') { out.noSuite = true; continue; }
  }
  return out;
}

const USAGE = 'usage: residue.js --base <commit-ish> [--scope repo|blast-radius] [--integration-branch <ref>] [--own-pr <n>] [--no-suite] [--json]\n';

function runner(argv, opts = {}) {
  // `opts` lets a caller pass extra `execFileSync` options (e.g. `timeout`)
  // for a specific command without changing every other call through this
  // shared seam. A probe that contacts a remote needs a bound: the forge probe's
  // `gh pr list` is bounded in `run`'s closure, and probeRelease's `git ls-remote`
  // (#2882) passes its own timeout. Every other probe is local-only. The catch-all
  // below returns null for every failure, a timeout kill included, so a timed-out
  // `gh pr list` reads as probeForge's generic `gh unavailable or not authenticated`
  // reason, not a distinct timeout reason.
  // `maxBuffer` defaults to 64 MiB (mirrors suiteRun()'s own bound below) —
  // Node's execFileSync default is 1 MiB, and CHANGELOG.md alone (read via
  // `git show HEAD:CHANGELOG.md` in probeRelease) is already a quarter of
  // that and growing; an overflow past the default silently fell into the
  // bare catch below and read as an ordinary degraded probe. `opts` can
  // still override it per call through the same spread. A `gh` argv also goes
  // through ghOptions (#4505's GH_HOST seam); git calls get the object as is.
  // `cwd` and `env` arrive through `opts` (run() binds them from deps.cwd() and
  // deps.env). ghOptions also gets `env`, `stderr` and `homeDir` as its injected deps, for its
  // origin read and gh config-dir lookup; `stderr` and `homeDir` are not execFileSync options.
  const { stderr, homeDir, ...execOpts } = opts;
  try {
    const args = argv.slice(1);
    const wrap = argv[0] === 'gh' ? ghOptions : (_args, o) => o;
    return execFileSync(argv[0], args, wrap(args, { encoding: 'utf8', maxBuffer: LARGE_MAX_BUFFER_BYTES, stdio: ['ignore', 'pipe', 'ignore'], ...execOpts, windowsHide: true }, injectedGhDeps({ env: execOpts.env, stderr, homeDir }))).trim();
  } catch {
    return null;
  }
}

// The suite probe's `npm test` child, started in `cwd` with `env` (absent: the inherited one).
function suiteRun({ cwd, env } = {}) {
  try {
    return { code: 0, stdout: execFileSync('npm', ['test'], { cwd, env, encoding: 'utf8', timeout: 600000, maxBuffer: LARGE_MAX_BUFFER_BYTES, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }) };
  } catch (err) {
    if (err && (err.killed || err.code === 'ETIMEDOUT')) return { code: null, stdout: '', timedOut: true };
    if (err && err.code === 'ENOBUFS') return { code: null, stdout: '', bufferOverflowed: true };
    if (err && typeof err.status === 'number') return { code: err.status, stdout: String(err.stdout || '') };
    return null;
  }
}

function run(argv, deps = {}) {
  const d = { ...realDeps, ...deps };
  const opts = parseArgs(argv);
  if (!opts.base) {
    d.stderr(USAGE);
    return 2;
  }
  if (opts.ownPr !== null && !Number.isInteger(opts.ownPr)) {
    d.stderr(`residue.js: --own-pr must be an integer\n${USAGE}`);
    return 2;
  }
  const cwd = d.cwd();
  // Deliberately named `run`, shadowing this function inside its own body, so the probeForge call
  // below keeps the text tests/gh-host-seam-conformance.test.js pins (not quoted here: its mutants edit the first match).
  // The gh bound is the process-wide memoized GH_TIMEOUT_MS (process env, the process cwd's policy), not
  // the injected d.env and cwd passed beside it: the #4856 plan-review ruling, which rejected
  // ghTimeoutMsAt(cwd, { env: d.env }). It sits here rather than in `runner` so an injected runner sees it.
  const run = (cmd, execOpts) => d.runner(cmd, { cwd, env: d.env, stderr: d.stderr, homeDir: d.homeDir, ...(cmd[0] === 'gh' ? { timeout: sharedPrimitives.GH_TIMEOUT_MS } : {}), ...execOpts });
  const git = (args, execOpts) => run(['git', ...args], execOpts);
  const scope = resolveScope({ base: opts.base, run: git });

  const suiteRun = () => d.runSuite({ cwd, env: d.env });

  // A deliberate skip is still `unknown` — we do not know the suite's state —
  // but it is NOT a failure to run, and saying so would read as an environment
  // problem the user did not have. probeSuite's own contract has no third
  // outcome, so the honest reason is supplied here, where the choice was made.
  // Same logic for a missing test script: `npm test` with no `scripts.test`
  // key exits non-zero for a reason that has nothing to do with this repo's
  // code, so check the script exists BEFORE ever invoking npm — verified
  // live: a directory with no package.json used to report a fabricated
  // "test suite exit 254" finding instead of `unknown`.
  // Under `localRuns` the suite is CI's and a bare `npm test` here may run a
  // subset or nothing (#5319), so its exit 0 is no green suite (#5370).
  const gitRoot = git(['rev-parse', '--show-toplevel']);
  const root = gitRoot || cwd;
  const read = readDeclaration(path.join(root, DECLARATION_PATH));
  const skip = localRunsSkip(read.ok ? read.decl : null);
  let suiteResult;
  if (opts.noSuite) {
    suiteResult = { ran: false, reason: 'skipped via --no-suite', findings: [] };
  } else if (skip) {
    suiteResult = skip;
  } else if (!hasTestScript(cwd)) {
    suiteResult = { ran: false, reason: 'no test command detected', findings: [] };
  } else {
    suiteResult = probeSuite({ scope, run: suiteRun });
  }

  // A blank or whitespace-only value (the shape an unset $PIPELINE_RUN_DIR
  // expands to in shell) is treated as no value at all — same shape as
  // materialize.js's --run-dir and resolve-policy.js's --run (#1118).
  const pipelineRunDir = d.env.PIPELINE_RUN_DIR;
  const pipelineRunId = pipelineRunDir && pipelineRunDir.trim() !== '' ? path.basename(pipelineRunDir) : null;

  // NOTE the runner shapes differ and are NOT interchangeable. probeBranches
  // calls run(['branch', ...]) — bare git args, so it gets the `git` wrapper.
  // probeRelease calls run(['git', 'show', ...]) — full argv including the
  // executable — so it gets the raw `run`, like probeForge.
  // Passing `git` here yields `git git show …`, and the probe then reports
  // ran:false on every invocation of a perfectly healthy repo.
  // probeRelease adapts its own bare-args call to resolveRemoteRef internally (#3023).
  const results = filterResultsByScope([
    probeWorktrees({ scope, cliScope: opts.scope, prStateByBranch: opts.scope === 'blast-radius' ? null : readPrStates(run), isDirty: (worktreePath) => defaultIsDirty(worktreePath, { env: d.env }) }),
    probeBranches({ scope, integrationBranch: opts.integrationBranch, run: git }),
    probeForge({ scope, run, ownPr: opts.ownPr }),
    suiteResult,
    // #2257: generalized past a manifest.name gate — runs on any project
    // whose repo ever bootstrapped .release-please-manifest.json.
    probeRelease({ scope, run, integrationBranch: opts.integrationBranch }),
    probePipelineRuns({
      cwd,
      // The invoking run's identity, when one is threaded (wrap-up runs
      // inside a pipeline run; standalone invocations have none) — #1118.
      runId: pipelineRunId,
      worktreeRoot: gitRoot,
      // #1328: lets the probe cross-check a status: clean finding's
      // recorded worktree against the already-resolved locked-worktree
      // list, instead of re-invoking git from inside the probe itself.
      scope,
    }),
    probeArtifacts({ cwd, run: git }),
  ], opts.scope);

  if (opts.json) {
    d.stdout(`${JSON.stringify({ scope, results }, null, 2)}\n`);
  } else {
    d.stdout(`${renderOutstanding({ results })}\n`);
  }
  return 0;
}

const realDeps = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  cwd: () => process.cwd(),
  homeDir: () => os.homedir(),
  get env() { return process.env; },
  runner,
  runSuite: suiteRun,
};

module.exports = { run, realDeps, parseArgs };

if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);
