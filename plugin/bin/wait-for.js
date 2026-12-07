#!/usr/bin/env node
// bin/wait-for.js — a bounded foreground wait an agent calls instead of polling
// with `sleep` (#5602).
//   node bin/wait-for.js agents --ids <a,b> | ci --pr <n> | ci --run <id> | pid --pid <n>
//     [--repo <owner>/<name> (ci --run only)] [--max-seconds <n>=100 (<=150)] [--window-seconds <n>=1800 for ci, 1200 for agents and pid (<=3600)] [--until-deadline] [--session <id>] [--help]
// Call it with no Bash timeout: an agents or pid call ends within 150 s and a ci call
// within 170 s (a slow read may run 20 s past the bound; --until-deadline, below, excepted), under the measured
// 180-second foreground ceiling (docs/reference/blocking-wait-probe.md). Prints one JSON
// line. Exit codes: 0 the target changed; 3 a bound was hit (`bound`: "call",
// "deadline" or "budget"); 2 a malformed invocation, a missing or invalid session id, a
// refused marker file, or an unexpected error. `ci --until-deadline` has no call bound: it runs
// until an ending and is started as a background Bash call (measured safe in a top-level
// session and in a subagent of an interactive session only; a dispatched agent follows the
// Subagent Contract's foreground rule, plugin/skills/_shared/subagent-dispatch-core.md, and omits
// it); a caller that cannot start a background call omits it and re-issues on bound "call". The contract, the per-session
// window and the targets live in bin/lib/wait-for/index.js; its USAGE is the
// full statement.
'use strict';

const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { performance } = require('perf_hooks');
const lib = require('./lib/wait-for');
const { isPidAlive } = require('./lib/suite-slot');
const { ghOptions, injectedGhDeps, pinExplicitRepoHost } = require('./lib/repo-resolve');
const { GH_TIMEOUT_MS } = require('./lib/shared-primitives');
const { conditionalGetter, defaultSleepSync } = require('./lib/gh-cache/conditional-get');
const { repoBase } = require('./lib/gh-cache/pr-state');

// The current --run read's clock (#6727): `runner` sets the deadline before each read from its timeoutMs. A slowed
// agent answer's wait (up to 120 s per process) is cut to the time that read has left, and the gh call after it gets
// only what remains, so the read stays inside timeoutMs and the call inside the foreground ceiling.
const readClock = { deadline: Infinity, now: () => performance.now(), sleepSync: defaultSleepSync };
const readLeftMs = () => Math.max(0, Math.floor(readClock.deadline - readClock.now()));
function boundedSleepSync(ms) {
  const left = Math.min(ms, readLeftMs());
  if (left > 0) readClock.sleepSync(left);
}

// The getter a --run read uses: a conditional getter whose slowed wait is bounded by the read's deadline.
function ciGetter(options) {
  // The sync ask is bounded by the read's time left too, so a silent agent cannot push a poll past its deadline.
  return conditionalGetter({ ...options, sleepSync: boundedSleepSync, askTimeoutMs: () => readClock.deadline - readClock.now() });
}

// One conditional getter per working directory: its repository key spawns git, and every poll of a
// wait shares the cwd, so the key is resolved once per process, not once per poll. GH_REPO and an explicit
// repo are in the key: each names a different repository's cache.
const getters = new Map();
function getterFor(cwd, env, repo) {
  const key = `${cwd}\0${env && env.CT_GH_CACHE_DIR}\0${env && env.GH_REPO}\0${repo || ''}`;
  if (!getters.has(key)) getters.set(key, ciGetter(repo ? { cwd, env, repo } : { cwd, env }));
  return getters.get(key);
}

// One CI read. { pr } -> the `pr-checks.js --pr` envelope; { run } -> `gh run view`'s
// { status, conclusion } (the REST run object's own words, read conditionally: an unchanged run is a free 304, #6658). Throws on any failure; the target decides what a failed read means.
// Both reads are child processes killed at `timeoutMs` (the loop's time left until the nearer of
// the call bound and the window deadline, plus its grace), so one slow read cannot hold the call past the foreground ceiling;
// a kill or a non-zero exit throws, which the ci target counts as a failed read. `--pr` runs
// pr-checks.js as its own process (its code stays where it is); `--run` is bounded by the
// gh timeout too, and by readClock: a slowed agent answer's wait and the gh call after it share timeoutMs.
// `now` and `sleepSync` are injectable for tests (default: the monotonic clock and a real blocking sleep).
function runner(query, { cwd, env, timeoutMs, ghCache, now = () => performance.now(), sleepSync = defaultSleepSync }) {
  if (query.pr !== undefined) {
    return JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'pr-checks.js'), '--pr', String(query.pr), ...(query.fresh === true ? ['--fresh'] : [])], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs, windowsHide: true }));
  }
  Object.assign(readClock, { deadline: now() + timeoutMs, now, sleepSync });
  const run = (args) => {
    const left = readLeftMs();
    // execFileSync reads a 0 timeout as none: a read with no time left after a slowed wait is a failed read instead.
    if (left <= 0) throw new Error(`ci read: no time left of its ${timeoutMs} ms bound after a slowed wait`);
    return execFileSync('gh', args, ghOptions(args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: Math.min(left, GH_TIMEOUT_MS), windowsHide: true }, injectedGhDeps({ env })));
  };
  // An explicit --repo goes into the path itself (#6786): the getter's `repo` keys the cache but never rewrites
  // the path, and gh expands a `{owner}/{repo}` placeholder from its own base repository, not the named one.
  const { status, conclusion } = JSON.parse((ghCache || getterFor(cwd, env, query.repo)).get(`${repoBase(query.repo)}/actions/runs/${encodeURIComponent(String(query.run))}`, run));
  return { status, conclusion };
}

const realDeps = {
  isPidAlive,
  cwd: () => process.cwd(),
  runner,
  pinGhHost: (repoSpec, { env, cwd } = {}) => pinExplicitRepoHost(repoSpec, { env, cwd }),
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  tmpDir: () => os.tmpdir(),
  env: process.env,
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
};

function run(argv, deps = realDeps) {
  return lib.run(argv, deps);
}

module.exports = { run, realDeps, ciGetter };

if (require.main === module) run(process.argv.slice(2), realDeps).then((code) => { process.exitCode = code; });
