// tests/hooks-git-exec.test.js — the shared git spawn wrapper behind every
// hooks/ module. It had no suite of its own before #134, which is part of why
// the timeout branch went unexamined for so long: nothing ever exercised it.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { scratchDir } = require('./helpers/tmp-dir');
const os = require('os');
const path = require('path');
const {
  runGit, runGitAsync, isIndeterminate, FAILURE, DEFAULT_TIMEOUT_MS, repoPinnedEnv, repoSpecOf, repoTargetOf,
  repoSpecOfRemote, repoTargetOfRemote,
} = require('../plugin/bin/lib/hooks/git-exec');
const { gateOriginRepo } = require('../plugin/bin/lib/repo-resolve');
const { gitRepo, fixtureGit } = require('./helpers/git-fixtures');
const { splitNul } = require('../plugin/bin/lib/git-z');

// git's own answer for `repo`, spelled the way git prints it (forward slashes on Git for
// Windows), so an expected value matches runGit's stdout on every platform. The pinned env
// keeps an inherited GIT_DIR from redirecting it to another repo. Shared helper for
// expected `rev-parse` values in this file (#4299; #4289's --show-toplevel tests reuse it).
function gitRevParse(repo, flag) {
  return fixtureGit(['-C', repo, 'rev-parse', flag], { encoding: 'utf8', env: repoPinnedEnv() }).trim();
}

test('runGit: success returns trimmed stdout and a null failure', () => {
  const dir = gitRepo();
  const { stdout, failure } = runGit(['rev-parse', '--show-toplevel'], dir);
  assert.strictEqual(failure, null);
  assert.strictEqual(stdout, gitRevParse(dir, '--show-toplevel'));
  assert.ok(!stdout.endsWith('\n'), 'stdout must be trimmed');
});

test('runGit: a non-git directory is git-error — git ANSWERED, in the negative', () => {
  const dir = scratchDir('ct-ge-nongit-', { realpath: true });
  const { stdout, failure } = runGit(['rev-parse', '--show-toplevel'], dir);
  assert.strictEqual(stdout, null);
  assert.strictEqual(failure, FAILURE.GIT_ERROR);
  assert.strictEqual(isIndeterminate(failure), false,
    'git exiting non-zero is a real answer — a caller may act on it');
});

// #1341 — runGit used to discard stderr entirely (`stdio: [..., 'ignore']`),
// so a residue-escalation issue's "Last error" line could only ever read the
// bare category name (`git-error`), never git's actual message. This pins
// the fix: real stderr text comes back, and the four FAILURE.* category
// values a caller switches on are untouched by adding it.
test('runGit: a failing invocation returns git\'s real stderr text alongside the existing failure category', () => {
  const dir = scratchDir('ct-ge-stderr-', { realpath: true });
  const { stdout, failure, stderr } = runGit(['rev-parse', '--show-toplevel'], dir);
  assert.strictEqual(stdout, null);
  assert.strictEqual(failure, FAILURE.GIT_ERROR);
  assert.ok(typeof stderr === 'string' && stderr.length > 0, 'stderr must be a non-empty captured string');
  assert.match(stderr, /not a git repository/,
    'stderr must carry git\'s actual message, not just a coarse category');
});

test('runGit: adding stderr capture leaves the four FAILURE.* category values unchanged', () => {
  assert.deepStrictEqual(
    { TIMEOUT: FAILURE.TIMEOUT, SPAWN: FAILURE.SPAWN, NO_GIT: FAILURE.NO_GIT, GIT_ERROR: FAILURE.GIT_ERROR },
    { TIMEOUT: 'timeout', SPAWN: 'spawn', NO_GIT: 'no-git', GIT_ERROR: 'git-error' },
  );
});

test('runGit: success returns a null stderr, matching the null-on-failure stdout convention', () => {
  const dir = gitRepo();
  const { failure, stderr } = runGit(['rev-parse', '--show-toplevel'], dir);
  assert.strictEqual(failure, null);
  assert.strictEqual(stderr, null);
});

// A git invocation that cannot finish inside its budget: a sleeping alias runs
// through git's shell (`sh`, which Git for Windows also ships) for 2s against a
// 100ms budget. A real `rev-parse` under `timeoutMs: 1` is not safe for this —
// on a fast runner git sometimes completes inside 1ms (#6395).
const SLOW_GIT = ['-c', 'alias.ct-slow=!sleep 2', 'ct-slow'];
const SLOW_BUDGET_MS = 100;

test('runGit: a blown budget is timeout, and timeout is indeterminate (#134)', () => {
  const dir = gitRepo();
  // The sleeping alias cannot complete inside its budget, so this
  // deterministically exercises the branch that fired non-deterministically under load.
  const { stdout, failure } = runGit(SLOW_GIT, dir, { timeoutMs: SLOW_BUDGET_MS });
  assert.strictEqual(stdout, null);
  assert.strictEqual(failure, FAILURE.TIMEOUT);
  assert.strictEqual(isIndeterminate(failure), true,
    'a timeout means the question went unanswered — a caller must NOT read it as a negative');
});

test('runGit: the timeout and non-git cases are distinguishable from each other', () => {
  // The single assertion that would have prevented #134. Before this change
  // both of these produced an identical `null`, so no caller could tell a
  // transient load spike from a permanent fact about the filesystem.
  const repo = gitRepo();
  const nonGit = scratchDir('ct-ge-cmp-', { realpath: true });

  const timedOut = runGit(SLOW_GIT, repo, { timeoutMs: SLOW_BUDGET_MS });
  const notARepo = runGit(['rev-parse', '--show-toplevel'], nonGit);

  assert.strictEqual(timedOut.stdout, notARepo.stdout, 'both still yield no stdout');
  assert.notStrictEqual(timedOut.failure, notARepo.failure,
    'but the FAILURE KIND must differ — that difference is the entire fix');
  assert.notStrictEqual(isIndeterminate(timedOut.failure), isIndeterminate(notARepo.failure));
});

test('runGit: always returns an object, never null, on every path', () => {
  // The old contract returned `string | null`. Callers testing `if (!out)` were
  // correct then and would be silently WRONG now, so the rename to runGit is
  // load-bearing. This pins the new contract so a future revert to a nullable
  // return has to fail a test rather than fail a gate in production.
  const dir = scratchDir('ct-ge-shape-', { realpath: true });
  for (const result of [
    runGit(['rev-parse', '--show-toplevel'], gitRepo()),
    runGit(['rev-parse', '--show-toplevel'], dir),
    runGit(['rev-parse', '--show-toplevel'], dir, { timeoutMs: 1 }),
    runGit(['definitely-not-a-git-subcommand'], dir),
  ]) {
    assert.strictEqual(typeof result, 'object');
    assert.ok(result !== null);
    assert.ok('stdout' in result && 'failure' in result);
  }
});

test('isIndeterminate: success (null failure) is not indeterminate', () => {
  assert.strictEqual(isIndeterminate(null), false);
});

// runGitAsync (#872) — the non-blocking twin runGit's own header describes,
// added for reconcile/index.js's FAST_CHECKS Promise.all. Same contract,
// same classify(), just awaited — mirrored against a subset of runGit's own
// scenarios above rather than the full suite, since the classification
// logic (classify()) is shared code, not reimplemented.

test('runGitAsync: success returns trimmed stdout and a null failure', async () => {
  const dir = gitRepo();
  const { stdout, failure, stderr } = await runGitAsync(['rev-parse', '--show-toplevel'], dir);
  assert.strictEqual(failure, null);
  assert.strictEqual(stdout, gitRevParse(dir, '--show-toplevel'));
  assert.strictEqual(stderr, null, 'runGitAsync must match runGit\'s success shape: stderr is null, not omitted');
});

test('runGitAsync: a non-git directory is git-error — git ANSWERED, in the negative', async () => {
  const dir = scratchDir('ct-ge-async-nongit-', { realpath: true });
  const { stdout, failure, stderr } = await runGitAsync(['rev-parse', '--show-toplevel'], dir);
  assert.strictEqual(stdout, null);
  assert.strictEqual(failure, FAILURE.GIT_ERROR);
  // whole-branch review finding (pre-v6.110.0): runGitAsync previously
  // omitted `stderr` entirely despite the header comment's "identical return
  // shape" claim — a caller destructuring it (the pattern runGit's own
  // callers already use) got `undefined` instead of git's real error text.
  assert.strictEqual(typeof stderr, 'string', 'runGitAsync must surface stderr as a string, matching runGit\'s failure shape');
});

// #3023: execFileSync carries the exit status on `err.status`, execFile on
// `err.code` (a number) — the shared buildFailure must read both, or the
// async twin always reports `exitCode: null`.
test('runGit and runGitAsync: a failing call reports git\'s numeric exit code', async () => {
  const dir = scratchDir('ct-ge-exitcode-', { realpath: true });
  const sync = runGit(['rev-parse', '--show-toplevel'], dir);
  const asyncResult = await runGitAsync(['rev-parse', '--show-toplevel'], dir);
  assert.strictEqual(sync.failure, FAILURE.GIT_ERROR);
  assert.strictEqual(asyncResult.failure, FAILURE.GIT_ERROR);
  assert.strictEqual(sync.exitCode, 128);
  assert.strictEqual(asyncResult.exitCode, 128);
});

test('runGitAsync: a blown budget is timeout, and timeout is indeterminate (#134)', async () => {
  // Unlike runGit's own version of this test above, a real `timeoutMs: 1`
  // race against a real `git rev-parse` is NOT reliable here: on a fast,
  // cache-warm CI runner the async child can complete before the 1ms JS
  // timer callback is serviced, so the real command sometimes "wins" the
  // race and this test observed a genuine (not one of the pre-authorized)
  // flake on GitHub Actions. Mock a hung child instead, so the assertion
  // exercises the TIMEOUT classification branch deterministically,
  // regardless of host speed.
  const cp = require('child_process');
  const { promisify } = require('util');
  const original = cp.execFile;
  // git-exec.js resolves `cp.execFile` at call time (promisify(cp.execFile)
  // inside runGitAsync, not hoisted to module scope) specifically so this
  // plain property reassignment is observed without needing a require.cache
  // eviction — same call-time-resolution contract runGit's own
  // `cp.execFileSync` already relies on.
  const stub = () => {};
  stub[promisify.custom] = () => new Promise((_resolve, reject) => {
    const err = new Error('Command failed: git');
    err.killed = true;
    err.signal = 'SIGTERM';
    setImmediate(() => reject(err));
  });
  cp.execFile = stub;
  try {
    const dir = gitRepo();
    const { stdout, failure } = await runGitAsync(['rev-parse', '--show-toplevel'], dir, { timeoutMs: 1 });
    assert.strictEqual(stdout, null);
    assert.strictEqual(failure, FAILURE.TIMEOUT);
    assert.strictEqual(isIndeterminate(failure), true);
  } finally {
    cp.execFile = original;
  }
});

test('runGitAsync: always returns an object, never null, on every path', async () => {
  const dir = scratchDir('ct-ge-async-shape-', { realpath: true });
  // #2500 review: this third call races a real subprocess against a real
  // `timeoutMs: 1`, the same shape as the two CT_HOOKS_GIT_TIMEOUT_MS tests
  // above that needed a mock-based rewrite — but unlike those, it does NOT
  // share their flake: `dir` is a non-git tempdir, so the call resolves to
  // either FAILURE.TIMEOUT or a git-error failure depending on load, and the
  // loop below only asserts result *shape* (stdout/failure/stderr keys
  // present), never which failure kind won the race. No rewrite needed.
  for (const result of await Promise.all([
    runGitAsync(['rev-parse', '--show-toplevel'], gitRepo()),
    runGitAsync(['rev-parse', '--show-toplevel'], dir),
    runGitAsync(['rev-parse', '--show-toplevel'], dir, { timeoutMs: 1 }),
  ])) {
    assert.strictEqual(typeof result, 'object');
    assert.ok(result !== null);
    // 'stderr' is asserted alongside the other two (whole-branch review
    // finding, pre-v6.110.0) so a future field drift between runGit and its
    // async twin fails here, not just in the two shape-specific tests above.
    assert.ok('stdout' in result && 'failure' in result && 'stderr' in result);
  }
});

test('runGit: CT_HOOKS_GIT_TIMEOUT_MS env override raises the budget when opts.timeoutMs is not given (#104)', (t) => {
  // #2500: this used to race a real `timeoutMs: 1` override against a real
  // `git rev-parse` subprocess, which flaked under contended machine load
  // (the subprocess occasionally completed inside 1ms). git-exec.js's own
  // header comment names the fix: `cp.execFileSync` is resolved at call
  // time specifically so a test can intercept it — mock it to throw a
  // synthetic timeout error, and assert on the `timeout` option the mock
  // actually observed, so the env-var-vs-opts precedence logic under test
  // still runs for real, just without any wall-clock dependence.
  const cp = require('child_process');
  const dir = gitRepo();
  const prior = process.env.CT_HOOKS_GIT_TIMEOUT_MS;
  process.env.CT_HOOKS_GIT_TIMEOUT_MS = '1';
  const mock = t.mock.method(cp, 'execFileSync', () => {
    const e = new Error('mock timeout');
    e.killed = true;
    e.signal = 'SIGTERM';
    throw e;
  });
  try {
    const { failure } = runGit(['rev-parse', '--show-toplevel'], dir);
    assert.strictEqual(failure, FAILURE.TIMEOUT);
    assert.strictEqual(mock.mock.calls.length, 1);
    assert.strictEqual(mock.mock.calls[0].arguments[2].timeout, 1,
      'the env override must reach execFileSync\'s own timeout option');
  } finally {
    if (prior === undefined) delete process.env.CT_HOOKS_GIT_TIMEOUT_MS;
    else process.env.CT_HOOKS_GIT_TIMEOUT_MS = prior;
  }
});

test('runGit: an explicit opts.timeoutMs still wins over CT_HOOKS_GIT_TIMEOUT_MS', (t) => {
  // Tests that force the timeout branch deterministically via opts.timeoutMs
  // (e.g. the #134 tests above) must not be silently overridden by whatever
  // this env var happens to be set to in the running test process. Same
  // mock-based rewrite as the test above (#2500) — see its comment.
  const cp = require('child_process');
  const dir = gitRepo();
  const prior = process.env.CT_HOOKS_GIT_TIMEOUT_MS;
  process.env.CT_HOOKS_GIT_TIMEOUT_MS = '60000';
  const mock = t.mock.method(cp, 'execFileSync', () => {
    const e = new Error('mock timeout');
    e.killed = true;
    e.signal = 'SIGTERM';
    throw e;
  });
  try {
    const { failure } = runGit(['rev-parse', '--show-toplevel'], dir, { timeoutMs: 1 });
    assert.strictEqual(failure, FAILURE.TIMEOUT, 'explicit opts.timeoutMs must still apply');
    assert.strictEqual(mock.mock.calls.length, 1);
    assert.strictEqual(mock.mock.calls[0].arguments[2].timeout, 1,
      'explicit opts.timeoutMs must reach execFileSync\'s own timeout option, not the env var value');
  } finally {
    if (prior === undefined) delete process.env.CT_HOOKS_GIT_TIMEOUT_MS;
    else process.env.CT_HOOKS_GIT_TIMEOUT_MS = prior;
  }
});

test('runGit: a non-numeric or non-positive CT_HOOKS_GIT_TIMEOUT_MS falls back to DEFAULT_TIMEOUT_MS', () => {
  const dir = gitRepo();
  const prior = process.env.CT_HOOKS_GIT_TIMEOUT_MS;
  for (const bad of ['not-a-number', '0', '-5', '']) {
    process.env.CT_HOOKS_GIT_TIMEOUT_MS = bad;
    try {
      const { stdout, failure } = runGit(['rev-parse', '--show-toplevel'], dir);
      assert.strictEqual(failure, null, `bad override ${JSON.stringify(bad)} must not break a normal call`);
      assert.strictEqual(stdout, gitRevParse(dir, '--show-toplevel'));
    } finally {
      if (prior === undefined) delete process.env.CT_HOOKS_GIT_TIMEOUT_MS;
      else process.env.CT_HOOKS_GIT_TIMEOUT_MS = prior;
    }
  }
});

test('the default budget has real headroom over the peak measured under load', () => {
  // #134 measured the enforcement-critical rev-parse at 2492ms maximum under 24
  // concurrent workers plus two full test suites. The previous 3000ms budget
  // left 20% headroom and demonstrably fired. This asserts the replacement is
  // not merely different but has margin over the evidence that motivated it.
  const PEAK_MEASURED_MS = 2492;
  assert.ok(DEFAULT_TIMEOUT_MS >= PEAK_MEASURED_MS * 3,
    `budget ${DEFAULT_TIMEOUT_MS}ms must be >=3x the ${PEAK_MEASURED_MS}ms peak measured under load`);
});

// Windows console-window storm. Node's `windowsHide` defaults to FALSE, so a
// child console process is given a console of its own whenever the parent has
// no console for it to inherit. session-start.js spawns `reconcile-background`
// with `detached: true`, which is exactly that case — so on Windows every git
// invocation the background pass made appeared as its own visible console
// window. Measured on a real Windows 11 machine: one black window every 1-2s
// for the entire pass (a `PseudoConsoleWindow` with `visible=True`, caught
// owning `git push origin --delete <branch>`), reading to the user as a
// runaway loop. runGit is the single funnel every reconcile/hooks git query
// passes through, so pinning the flag here covers all of its call sites at
// once rather than one spawn site at a time.
test('runGit: passes windowsHide, so a console-less parent spawns no visible console window', () => {
  const cp = require('child_process');
  const original = cp.execFileSync;
  // git-exec.js destructures execFileSync at require time, so the stub has to
  // be installed BEFORE a fresh copy of the module is loaded — hence the
  // require.cache eviction rather than a plain property assignment. The
  // second eviction in `finally` makes sure no later test (or test file
  // sharing this process) inherits the stubbed instance.
  const modPath = require.resolve('../plugin/bin/lib/hooks/git-exec');
  let seenOpts = null;
  cp.execFileSync = (_file, _args, opts) => { seenOpts = opts; return ''; };
  try {
    delete require.cache[modPath];
    require(modPath).runGit(['rev-parse', '--show-toplevel'], process.cwd());
  } finally {
    cp.execFileSync = original;
    delete require.cache[modPath];
  }
  assert.ok(seenOpts, 'the stub must have observed the spawn at all');
  assert.strictEqual(seenOpts.windowsHide, true,
    'without windowsHide:true every git child of a console-less parent allocates its own visible console window on Windows');
});

test('repoPinnedEnv: drops the four repo-locating vars, keeps the rest, never mutates its input (#4178)', () => {
  const input = { GIT_DIR: '/x/.git/worktrees/w', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x/i', GIT_COMMON_DIR: '/x/.git', PATH: '/bin', GIT_AUTHOR_NAME: 'a' };
  const out = repoPinnedEnv(input);
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) assert.ok(!(k in out), `${k} must be dropped`);
  assert.strictEqual(out.PATH, '/bin');
  assert.strictEqual(out.GIT_AUTHOR_NAME, 'a');
  assert.strictEqual(input.GIT_DIR, '/x/.git/worktrees/w', 'input must not be mutated');
});

test('runGit: opts.env is the spawn environment — a pinned env restores -C repo discovery (#4178)', () => {
  const a = gitRepo();
  const b = gitRepo();
  const foreign = { ...process.env, GIT_DIR: path.join(b, '.git') };
  const redirected = runGit(['rev-parse', '--absolute-git-dir'], a, { env: foreign });
  assert.strictEqual(redirected.stdout, gitRevParse(b, '--absolute-git-dir'), 'opts.env must reach the child');
  const pinned = runGit(['rev-parse', '--absolute-git-dir'], a, { env: repoPinnedEnv(foreign) });
  assert.strictEqual(pinned.stdout, gitRevParse(a, '--absolute-git-dir'));
});

test('runGitAsync: opts.env is the spawn environment, same as runGit (#3900)', async () => {
  const a = gitRepo();
  const b = gitRepo();
  const foreign = { ...process.env, GIT_DIR: path.join(b, '.git') };
  const redirected = await runGitAsync(['rev-parse', '--absolute-git-dir'], a, { env: foreign });
  assert.strictEqual(redirected.stdout, gitRevParse(b, '--absolute-git-dir'), 'opts.env must reach the async child');
  const pinned = await runGitAsync(['rev-parse', '--absolute-git-dir'], a, { env: repoPinnedEnv(foreign) });
  assert.strictEqual(pinned.stdout, gitRevParse(a, '--absolute-git-dir'));
});

test('repoPinnedEnv: with no argument it reads process.env, dropping the four vars and keeping the rest (#4178)', () => {
  const keys = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'];
  const prior = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) process.env[k] = `/x/${k}`;
  try {
    const out = repoPinnedEnv();
    for (const k of keys) assert.ok(!(k in out), `${k} must be dropped`);
    assert.strictEqual(out.PATH, process.env.PATH, 'the rest of process.env must survive');
    for (const k of keys) assert.strictEqual(process.env[k], `/x/${k}`, 'process.env itself must not be mutated');
  } finally {
    for (const k of keys) {
      if (prior[k] === undefined) delete process.env[k];
      else process.env[k] = prior[k];
    }
  }
});

// #3900: runGit trims stdout, which eats the leading space of a `-z` stream's
// first path (" lead.txt" -> "lead.txt") and sends the reader to a path that
// does not exist. `opts.raw` is the opt-in for the four -z readers.
function repoWithLeadingSpacePath() {
  const repo = gitRepo();
  fs.writeFileSync(path.join(repo, ' lead.txt'), 'lead\n');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
  fixtureGit(['-C', repo, 'add', '--', ' lead.txt', 'b.txt']);
  fixtureGit(['-C', repo, 'commit', '-q', '-m', 'add paths']);
  return repo;
}

test('#3900 AC3.1: runGit raw:true keeps a -z path list byte-exact, leading space included', () => {
  const repo = repoWithLeadingSpacePath();
  const { stdout, failure } = runGit(['ls-files', '-z'], repo, { raw: true });
  assert.strictEqual(failure, null);
  assert.deepStrictEqual(splitNul(stdout), [' lead.txt', 'b.txt']);
});

test('#3900 AC3.1: runGitAsync raw:true keeps a -z path list byte-exact', async () => {
  const repo = repoWithLeadingSpacePath();
  const { stdout, failure } = await runGitAsync(['ls-files', '-z'], repo, { raw: true });
  assert.strictEqual(failure, null);
  assert.deepStrictEqual(splitNul(stdout), [' lead.txt', 'b.txt']);
});

test('#3900 runGit without raw still trims (callers relying on trim keep it)', () => {
  const repo = repoWithLeadingSpacePath();
  assert.ok(!runGit(['ls-files', '-z'], repo).stdout.startsWith(' '), 'default stdout must stay trimmed');
  assert.ok(!runGit(['rev-parse', 'HEAD'], repo).stdout.endsWith('\n'), 'default stdout must stay trimmed');
});

test('#3900 runGit/runGitAsync: only raw === true opts out of trimming (truthy non-true values keep the trim)', async () => {
  const repo = repoWithLeadingSpacePath();
  for (const raw of [undefined, false, 0, 1, 'true', null]) {
    assert.ok(!runGit(['ls-files', '-z'], repo, { raw }).stdout.startsWith(' '), `raw=${String(raw)} must trim`);
    assert.ok(!(await runGitAsync(['ls-files', '-z'], repo, { raw })).stdout.startsWith(' '), `async raw=${String(raw)} must trim`);
  }
});

test('#3900 runGit raw:true leaves the failure shape unchanged', () => {
  const dir = scratchDir('ct-ge-raw-fail-', { realpath: true });
  const { stdout, failure, stderr, exitCode } = runGit(['ls-files', '-z'], dir, { raw: true });
  assert.strictEqual(stdout, null);
  assert.strictEqual(failure, FAILURE.GIT_ERROR);
  assert.match(stderr, /not a git repository/);
  assert.strictEqual(exitCode, 128);
});

test('repoSpecOf: the origin remote parsed with its host — github.com and GitHub Enterprise, SSH and HTTPS; repoTargetOf keeps the bare slug', () => {
  const repo = gitRepo();
  fixtureGit(['-C', repo, 'remote', 'add', 'origin', 'git@github.com:acme/w.git']);
  assert.deepStrictEqual(repoSpecOf(repo), { host: 'github.com', owner: 'acme', repo: 'w' });
  // #4933: ghe.example.com is a spec only when GH_HOST opts it in.
  const gateDeps = { env: { GH_HOST: 'ghe.example.com' }, readFile: () => { throw new Error('none'); } };
  for (const url of ['git@ghe.example.com:acme/w.git', 'https://ghe.example.com/acme/w.git']) {
    fixtureGit(['-C', repo, 'remote', 'set-url', 'origin', url]);
    assert.deepStrictEqual(repoSpecOf(repo, gateDeps), { host: 'ghe.example.com', owner: 'acme', repo: 'w' }, url);
    assert.strictEqual(repoTargetOf(repo, gateDeps).slug, 'acme/w', url);
  }
});

test('repoSpecOf (#4933): an origin on an unknown host returns { refusal } naming the host and the GH_HOST opt-in (#4794: an scp origin\'s names no host value)', () => {
  const repo = gitRepo();
  const gateDeps = { env: {}, readFile: () => { throw new Error('none'); } };
  for (const url of ['git@git.corp.invalid:acme/w.git', 'https://git.corp.invalid/acme/w.git']) {
    fixtureGit(['-C', repo, 'remote', 'add', 'origin', url]);
    const got = repoSpecOf(repo, gateDeps);
    assert.deepStrictEqual(Object.keys(got), ['refusal'], url);
    assert.match(got.refusal, /origin host git\.corp\.invalid is not a known GitHub host/, url);
    if (url.startsWith('https:')) {
      assert.match(got.refusal, /export GH_HOST=git\.corp\.invalid/, url);
    } else {
      assert.strictEqual(got.refusal, gateOriginRepo(url, gateDeps).refusal, url);
      assert.match(got.refusal, /export GH_HOST as that server's host/, url);
      assert.doesNotMatch(got.refusal, /GH_HOST=git\.corp\.invalid/, url);
    }
    fixtureGit(['-C', repo, 'remote', 'remove', 'origin']);
  }
});

test('repoSpecOf (#4794): an SSH-alias origin returns { refusal } advising the real host, never the alias', () => {
  const repo = gitRepo();
  const gateDeps = { env: {}, readFile: () => { throw new Error('none'); } };
  fixtureGit(['-C', repo, 'remote', 'add', 'origin', 'git@github-work:acme/w.git']);
  const got = repoSpecOf(repo, gateDeps);
  assert.deepStrictEqual(Object.keys(got), ['refusal']);
  assert.match(got.refusal, /origin host github-work is not a known GitHub host/);
  assert.match(got.refusal, /export GH_HOST=github\.com/);
  assert.match(got.refusal, /export GH_HOST as that server's host/);
  assert.doesNotMatch(got.refusal, /GH_HOST=github-work/);
});

test('repoSpecOf (#4933): a known GitHub host resolves; a *.ghe.com host needs no opt-in', () => {
  const repo = gitRepo();
  const gateDeps = { env: {}, readFile: () => { throw new Error('none'); } };
  fixtureGit(['-C', repo, 'remote', 'add', 'origin', 'https://acme.ghe.com/o/r.git']);
  assert.deepStrictEqual(repoSpecOf(repo, gateDeps), { host: 'acme.ghe.com', owner: 'o', repo: 'r' });
});

test('repoSpecOf (#4933): an unreadable hosts.yml (readFile throws) is still a refusal, never a throw', () => {
  const repo = gitRepo();
  fixtureGit(['-C', repo, 'remote', 'add', 'origin', 'https://git.corp.invalid/o/r.git']);
  let got;
  assert.doesNotThrow(() => { got = repoSpecOf(repo, { env: {}, readFile: () => { throw new Error('EACCES'); } }); });
  assert.ok(got && typeof got.refusal === 'string' && got.refusal.includes('git.corp.invalid'), JSON.stringify(got));
});

test('repoSpecOf (#4794): an ssh:// origin on an unknown host is refused exactly as its scp spelling is', () => {
  const repo = gitRepo();
  const gateDeps = { env: {}, readFile: () => { throw new Error('none'); } };
  fixtureGit(['-C', repo, 'remote', 'add', 'origin', 'ssh://git@git.corp.invalid/acme/w.git']);
  const got = repoSpecOf(repo, gateDeps);
  assert.deepStrictEqual(Object.keys(got), ['refusal']);
  assert.strictEqual(got.refusal, gateOriginRepo('git@git.corp.invalid:acme/w.git', gateDeps).refusal);
  assert.doesNotMatch(got.refusal, /GH_HOST=git\.corp\.invalid/);
});

test('repoSpecOf (#4794): an ssh:// github.com origin is read by the gate, host github.com', () => {
  const repo = gitRepo();
  fixtureGit(['-C', repo, 'remote', 'add', 'origin', 'ssh://git@github.com/acme/w.git']);
  const gateDeps = { env: {}, readFile: () => { throw new Error('none'); } };
  assert.strictEqual(repoTargetOf(repo, gateDeps).slug, 'acme/w');
  assert.deepStrictEqual(repoSpecOf(repo, gateDeps), { host: 'github.com', owner: 'acme', repo: 'w' });
});

test('repoSpecOf: no origin remote, or a directory outside any repo, is null', () => {
  assert.strictEqual(repoSpecOf(gitRepo()), null);
  assert.strictEqual(repoSpecOf(scratchDir('ct-ge-spec-nongit-', { realpath: true })), null);
});

// #4794: repoTargetOf — repoSpecOf's gated spec plus the one resolved host and the --repo slug
// for it. The host comes only from the #4933 gate (or GH_HOST), so an SSH alias or an unknown
// host is a refusal, never a bare slug.
test('repoTargetOf (#4794): the gated origin host and its --repo slug — GHE qualified, github.com bare, GH_HOST wins', () => {
  const repo = gitRepo();
  const noHosts = () => { throw new Error('none'); };
  const gateDeps = (env = {}, readFile = noHosts) => ({ env, readFile });
  const set = (url) => {
    fixtureGit(['-C', repo, 'remote', 'remove', 'origin']);
    fixtureGit(['-C', repo, 'remote', 'add', 'origin', url]);
  };
  fixtureGit(['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git']);
  const ghe = { owner: 'acme', repo: 'widgets', slug: 'acme/widgets', host: 'acme.ghe.com', ghRepo: 'acme.ghe.com/acme/widgets' };

  for (const url of ['https://acme.ghe.com/acme/widgets.git', 'git@acme.ghe.com:acme/widgets.git', 'https://ACME.ghe.com./acme/widgets.git',
    // Task 1's normalized read: userinfo, port and ssh:// scheme do not change the verdict.
    'ssh://git@acme.ghe.com/acme/widgets.git', 'https://oauth2@acme.ghe.com/acme/widgets.git', 'https://acme.ghe.com:8443/acme/widgets.git']) {
    set(url);
    assert.deepStrictEqual(repoTargetOf(repo, gateDeps()), ghe, url);
  }

  // A gh hosts.yml key admits a non-.ghe.com host; without it the target is the gate's refusal.
  set('https://ghe.example.com/acme/widgets.git');
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps({}, () => 'ghe.example.com:\n    user: x\n')), { owner: 'acme', repo: 'widgets', slug: 'acme/widgets', host: 'ghe.example.com', ghRepo: 'ghe.example.com/acme/widgets' });
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps()), { refusal: gateOriginRepo('https://ghe.example.com/acme/widgets.git', gateDeps()).refusal });
  // An exported but empty GH_HOST is no opt-in.
  assert.deepStrictEqual(Object.keys(repoTargetOf(repo, gateDeps({ GH_HOST: '  ' }))), ['refusal']);

  // AC2.1: a github.com origin keeps the bare slug, in both spellings.
  for (const url of ['https://github.com/acme/widgets.git', 'git@github.com:acme/widgets.git']) {
    set(url);
    const got = repoTargetOf(repo, gateDeps());
    assert.deepStrictEqual(got, { owner: 'acme', repo: 'widgets', slug: 'acme/widgets', host: 'github.com', ghRepo: 'acme/widgets' }, url);
  }

  // Review Focus 1 / blanket rule 1: an SSH alias is refused in both spellings, with one text.
  set('git@github-work:acme/widgets.git');
  const alias = repoTargetOf(repo, gateDeps());
  assert.deepStrictEqual(Object.keys(alias), ['refusal']);
  assert.deepStrictEqual(alias, { refusal: gateOriginRepo('git@github-work:acme/widgets.git', gateDeps()).refusal });
  set('ssh://git@github-work/acme/widgets.git');
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps()), alias);
  // Round 6 Q1: an ssh:// URL on an unknown host is refused as its scp spelling is.
  set('ssh://git@git.corp.invalid/acme/widgets.git');
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps()), { refusal: gateOriginRepo('git@git.corp.invalid:acme/widgets.git', gateDeps()).refusal });

  // Review Focus 2, 7: gh's default host is GH_HOST, so the slug stays bare when the host is GH_HOST.
  set('https://acme.ghe.com/acme/widgets.git');
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps({ GH_HOST: 'mine.example' })), { ...ghe, host: 'mine.example', ghRepo: 'acme/widgets' });
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps({ GH_HOST: 'ACME.ghe.com' })), { ...ghe, ghRepo: 'acme/widgets' });
  // AC2 with GH_HOST exported on a github.com origin: today's bare argv.
  set('https://github.com/acme/widgets.git');
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps({ GH_HOST: 'mine.example' })),
    { owner: 'acme', repo: 'widgets', slug: 'acme/widgets', host: 'mine.example', ghRepo: 'acme/widgets' });

  // #4857's fallback: a cloud sandbox proxy remote does not parse under the gate's read, so it is
  // neither admitted nor refused; its host is GH_HOST or github.com, where the seam sends it too.
  set('http://local_proxy@127.0.0.1:43215/git/acme/widgets');
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps()), { owner: 'acme', repo: 'widgets', slug: 'acme/widgets', host: 'github.com', ghRepo: 'acme/widgets' });
  assert.deepStrictEqual(repoTargetOf(repo, gateDeps({ GH_HOST: 'mine.example' })),
    { owner: 'acme', repo: 'widgets', slug: 'acme/widgets', host: 'mine.example', ghRepo: 'acme/widgets' });

  // No origin remote -> null.
  assert.strictEqual(repoTargetOf(gitRepo(), gateDeps()), null);
});

// #5109: the remote-taking core both CLIs call. repoTargetOf(root) is "read origin, then this".
test('AC1.2 (#5109): repoTargetOfRemote is repoTargetOf on a URL; the loose fallback trims, and { loose: false } turns it off', () => {
  const none = () => { throw new Error('none'); };
  const deps = (env = {}) => ({ env, readFile: none });
  const PROXY = 'http://local_proxy@127.0.0.1:43215/git/acme/widgets';
  const repo = gitRepo();
  fixtureGit(['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git']);
  for (const url of ['https://github.com/acme/widgets.git', 'git@acme.ghe.com:acme/widgets.git',
    'https://ghe.example.com/acme/widgets.git', 'git@github-work:acme/widgets.git', PROXY]) {
    fixtureGit(['-C', repo, 'remote', 'set-url', 'origin', url]);
    for (const env of [{}, { GH_HOST: 'mine.example' }]) {
      assert.deepStrictEqual(repoTargetOfRemote(url, deps(env)), repoTargetOf(repo, deps(env)), `${url} ${JSON.stringify(env)}`);
      assert.deepStrictEqual(repoSpecOfRemote(url, deps(env)), repoSpecOf(repo, deps(env)), `${url} ${JSON.stringify(env)}`);
    }
  }
  // Review Focus 1: the real origin readers return untrimmed stdout.
  assert.deepStrictEqual(repoTargetOfRemote(`${PROXY}\n`, deps()),
    { owner: 'acme', repo: 'widgets', slug: 'acme/widgets', host: 'github.com', ghRepo: 'acme/widgets' });
  assert.deepStrictEqual(repoSpecOfRemote(`${PROXY}\r\n`, deps()), { host: null, owner: 'acme', repo: 'widgets' });
  // Review Focus 2: { loose: false } is null for a remote the gate cannot read, GH_HOST or not ...
  assert.strictEqual(repoTargetOfRemote(PROXY, deps(), { loose: false }), null);
  assert.strictEqual(repoTargetOfRemote(PROXY, deps({ GH_HOST: 'mine.example' }), { loose: false }), null);
  assert.strictEqual(repoSpecOfRemote(PROXY, deps(), { loose: false }), null);
  // ... and changes nothing the gate decides.
  assert.deepStrictEqual(repoTargetOfRemote('https://acme.ghe.com/acme/widgets.git\n', deps(), { loose: false }),
    { owner: 'acme', repo: 'widgets', slug: 'acme/widgets', host: 'acme.ghe.com', ghRepo: 'acme.ghe.com/acme/widgets' });
  assert.deepStrictEqual(repoTargetOfRemote('git@github-work:acme/widgets.git', deps(), { loose: false }),
    { refusal: gateOriginRepo('git@github-work:acme/widgets.git', deps()).refusal });
  // A null opts is the default (loose), never a throw.
  assert.deepStrictEqual(repoTargetOfRemote(PROXY, deps(), null), repoTargetOfRemote(PROXY, deps()));
  assert.deepStrictEqual(repoSpecOfRemote(PROXY, deps(), null), { host: null, owner: 'acme', repo: 'widgets' });
  // Review Focus 5: degenerate remotes are null, never a throw.
  for (const r of [null, undefined, '', '   \n', 'not a url']) {
    assert.strictEqual(repoTargetOfRemote(r, deps()), null, JSON.stringify(r));
    assert.strictEqual(repoSpecOfRemote(r, deps()), null, JSON.stringify(r));
  }
});
