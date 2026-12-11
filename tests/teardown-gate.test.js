// tests/teardown-gate.test.js
// This suite grows through Tasks 1-4 of the teardown-gate plan (spec #373).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { scratchDir } = require('./helpers/tmp-dir');
const os = require('os');
const path = require('path');
const { findRunByWorktreePath, findRunsByWorktreePath, classifyOwnership, resolveRun, readRunState } = require('../plugin/bin/lib/hooks/context');
const { fixtureGit, initRepo } = require('./helpers/git-fixtures');
const preToolUse = require('../plugin/bin/lib/hooks/pre-tool-use');
const { caseInsensitiveFs } = require('./helpers/case-insensitive-fs');
const { readText } = require('./helpers/read-skill');
const { shellQuote } = require('./helpers/shell-quote');
const { hookEnv, runHookCli } = require('./helpers/hook-event');

function sh(cwd, ...args) {
  return fixtureGit(['-C', cwd, ...args]).toString();
}

// Spawns the real dispatcher (`node bin/hooks.js <args>`), same pattern as
// tests/hooks-dispatcher.test.js. Task 3's tests are dispatcher-level, not
// unit-level, so they exercise the exact stdin-parse -> ctx-build -> module.run
// -> stdout-write path a real hook invocation goes through.
// `PIPELINE_RUN_DIR: ''` neutralizes any ambient run-dir env var so
// resolveRun's env-attribution branch never wins over the fixture's own
// fallback scan.
// #1130: never let an omitted cwd fall through to the spawned subprocess's
// own process.cwd() — that is the test runner's real working directory, and
// when npm test runs from a real checkout, hooks that walk
// .claude-tweaks/pipelines/ from there write fixture events into REAL run
// dirs (the #657 pollution incident). Calls that don't care about cwd get an
// isolated, non-git sandbox instead.
const HOOK_SANDBOX = scratchDir('ct-teardown-sandbox-');

// #5377: runs hooks.js in-process through runHookCli; hookEnv carries `PIPELINE_RUN_DIR: ''` (what the
// old spawn spread over process.env) and adds #1337's CT_HOOKS_TEST_MODE, which the old spawn never
// set; both are overridable through `env`.
async function runHook(args, { input = '', cwd = HOOK_SANDBOX, env = {} } = {}) {
  const { code, stdout } = await runHookCli(args, { input, cwd, env: hookEnv(env) });
  return { code, stdout };
}

// A linked worktree of `root` (itself created via fixtureRoot()), placed
// OUTSIDE the main checkout — the shape raw `git worktree add` produces, and
// what wtDetect.mainCheckoutRoot's admin-dir walk-back is exercised against
// when the gate resolves a run from inside the worktree itself (ExitWorktree's
// real cwd).
let wtSeq = 0;
function addWorktree(root) {
  const parent = scratchDir('ct-tdg-wt-');
  const wt = path.join(parent, 'wt');
  sh(root, 'worktree', 'add', '-q', wt, '-b', `wt-branch-${wtSeq++}`);
  return fs.realpathSync(wt);
}

// Same shape as tests/hooks-pre-tool-use.test.js's own withPolicy — used by
// the IMPORTANT-3 compound-command test below, which needs a repo that has
// OPTED IN to worktree-always so checkWorktreeRequired has something to deny.
function withPolicy(repo, content) {
  fs.mkdirSync(path.join(repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude-tweaks', 'policy.yml'), content);
}

// A main-checkout repo root with .claude-tweaks/pipelines inside it.
// findRunByWorktreePath's underlying iterRunDirsWithState anchors via the
// main checkout resolution (bin/lib/hooks/worktree-detect.js), so the fixture
// root must itself be a real git repo, same as tests/run-integrity.test.js.
function fixtureRoot() {
  const root = fs.realpathSync(scratchDir('ct-tdg-'));
  initRepo(root, { name: 'T', email: 't@example.com', branch: 'trunk' });
  fs.writeFileSync(path.join(root, 'a.txt'), 'base\n');
  sh(root, 'add', 'a.txt');
  sh(root, 'commit', '-q', '-m', 'base');
  return root;
}

let runSeq = 0;
function makeRun(root, state) {
  const name = `2026-08-01T09000${runSeq}-spec-9`;
  runSeq += 1;
  const runDir = path.join(root, '.claude-tweaks', 'pipelines', name);
  fs.mkdirSync(runDir, { recursive: true });
  if (state !== undefined) {
    fs.writeFileSync(path.join(runDir, 'run-state.json'), state);
  } else {
    // #721: an unadopted mint (neither run-state.json nor decisions.md) is
    // invisible to resolveRun's fallback — touch decisions.md so callers that
    // deliberately start from an empty run dir (record-worktree's first claim)
    // stay reachable.
    fs.writeFileSync(path.join(runDir, 'decisions.md'), '');
  }
  return runDir;
}

test('exact-path match returns the run', () => {
  const root = fixtureRoot();
  const wt = path.join(root, 'wt-exact');
  fs.mkdirSync(wt);
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const result = findRunByWorktreePath(root, wt);
  assert.ok(result, 'expected a match');
  assert.strictEqual(result.runDir, runDir);
  assert.strictEqual(result.state.worktree, wt);
});

test('realpath match (symlinked target) returns the run', () => {
  const root = fixtureRoot();
  const real = path.join(root, 'wt-real');
  fs.mkdirSync(real);
  const link = path.join(root, 'wt-link');
  fs.symlinkSync(real, link);
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: real }));
  // Query via the symlink; recorded assignment is the canonical real path.
  const result = findRunByWorktreePath(root, link);
  assert.ok(result, 'expected a match via realpath canonicalization');
  assert.strictEqual(result.runDir, runDir);
});

test('unmatched path returns null', () => {
  const root = fixtureRoot();
  const wt = path.join(root, 'wt-recorded');
  fs.mkdirSync(wt);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const other = path.join(root, 'wt-other');
  fs.mkdirSync(other);
  const result = findRunByWorktreePath(root, other);
  assert.strictEqual(result, null);
});

test('terminal (clean) run is not returned', () => {
  const root = fixtureRoot();
  const wt = path.join(root, 'wt-clean');
  fs.mkdirSync(wt);
  makeRun(root, JSON.stringify({ status: 'clean', worktree: wt }));
  const result = findRunByWorktreePath(root, wt);
  assert.strictEqual(result, null);
});

test('corrupt run-state.json returns null for that run without throwing', () => {
  const root = fixtureRoot();
  const wt = path.join(root, 'wt-corrupt');
  fs.mkdirSync(wt);
  makeRun(root, '{not valid json');
  assert.doesNotThrow(() => {
    const result = findRunByWorktreePath(root, wt);
    assert.strictEqual(result, null);
  });
});

// --- #3769: a mis-cased teardown target resolves to its run ----------------
// The injected fake models a case-insensitive volume (macOS APFS): its
// realpathSync.native returns the on-disk casing, its JS realpathSync echoes
// the input. On Linux the real fs would miss the mis-cased spelling outright.
const POSIX_ONLY = process.platform === 'win32' && 'posix-only case-insensitive fake: path.resolve/join rewrite its literal paths on win32';

function caseFixture3769() {
  const root = fixtureRoot();
  const wt = path.join(root, 'wt-case');
  fs.mkdirSync(wt);
  const fsImpl = caseInsensitiveFs({ [root]: 'dir', [wt]: 'dir' });
  return { root, wt, misCased: path.join(root, 'WT-CASE'), fsImpl };
}

// Runs `git worktree remove {removeTarget}` through the dispatcher against a
// non-terminal run assigned to the fixture worktree, and asserts the deny.
function assertRemovalDenied3769({ root, wt, fsImpl }, removeTarget) {
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt, sessionId: 's1' }));
  const out = preToolUse.run({
    env: hookEnv(),
    input: { tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(removeTarget)}` }, session_id: 's1' },
    cwd: root, runDir: null, runState: null,
  }, { fsImpl });
  assert.ok(out.json && out.json.hookSpecificOutput, JSON.stringify(out));
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
  const reason = out.json.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /still assigned to non-terminal pipeline run/);
  assert.ok(reason.includes(path.basename(runDir)), 'deny reason must name the run dir');
}

test('AC1.1 (#3769): a mis-cased git worktree remove of an assigned, non-own-cwd worktree is denied', { skip: POSIX_ONLY }, () => {
  const fixture = caseFixture3769();
  assertRemovalDenied3769(fixture, fixture.misCased);
});

test('AC2.1 (#3769): the exact-case removal of the same assigned worktree is denied (control)', { skip: POSIX_ONLY }, () => {
  const fixture = caseFixture3769();
  assertRemovalDenied3769(fixture, fixture.wt);
});

test('findRunByWorktreePath (#3769): a mis-cased target resolves to its run through an injected case-insensitive fs', { skip: POSIX_ONLY }, () => {
  const { root, wt, misCased, fsImpl } = caseFixture3769();
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  assert.strictEqual(findRunByWorktreePath(root, misCased, { fsImpl }).runDir, runDir);
});

test('findRunByWorktreePath (#3769): a mis-cased recorded worktree matches the correctly-cased target', { skip: POSIX_ONLY }, () => {
  const { root, wt, misCased, fsImpl } = caseFixture3769();
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: misCased }));
  assert.strictEqual(findRunByWorktreePath(root, wt, { fsImpl }).runDir, runDir);
});

// --- #3836: classifyOwnership and findRunsByWorktreePath are case-canonical ---
// Same fake volume as #3769 above, but a REAL linked worktree: classifyOwnership
// asks git for the caller's toplevel. `other` exists only in the fake (never on
// disk), so a 'foreign' verdict proves the injected fs reached the existence probe.
function caseFixture3836() {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const other = path.join(path.dirname(wt), 'other-wt');
  const misCased = path.join(path.dirname(wt), path.basename(wt).toUpperCase());
  const fsImpl = caseInsensitiveFs({ [root]: 'dir', [wt]: 'dir', [other]: 'dir' });
  return { root, wt, other, misCased, fsImpl };
}

test('classifyOwnership (#3836): a same-session binding recorded in a different letter case than the caller\'s worktree classifies as mine', { skip: POSIX_ONLY }, () => {
  const { wt, misCased, fsImpl } = caseFixture3836();
  assert.strictEqual(classifyOwnership({ sessionId: 's1', cwd: wt }, { sessionId: 's1', worktree: misCased }, { fsImpl }), 'mine');
  assert.strictEqual(classifyOwnership({ sessionId: 's1', cwd: wt }, { sessionId: 's1', worktree: wt }, { fsImpl }), 'mine');
});

test('classifyOwnership (#3836): a binding to a different live worktree is still foreign, resolved through the injected fs', { skip: POSIX_ONLY }, () => {
  const { wt, other, fsImpl } = caseFixture3836();
  assert.strictEqual(classifyOwnership({ sessionId: 's1', cwd: wt }, { sessionId: 's1', worktree: other }, { fsImpl }), 'foreign');
});

test('ExitWorktree(remove) (#3836): a same-session remove whose recorded binding differs only in letter case is denied like the exact-case binding', { skip: POSIX_ONLY }, () => {
  for (const recorded of ['misCased', 'wt']) {
    const fixture = caseFixture3836();
    const { root, wt, fsImpl } = fixture;
    const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: fixture[recorded], sessionId: 's1' }));
    const out = preToolUse.run({
      env: hookEnv(),
      input: { tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, session_id: 's1' },
      cwd: wt, runDir: null, runState: null,
    }, { fsImpl });
    assert.ok(out.json && out.json.hookSpecificOutput, JSON.stringify(out));
    assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny', `recorded=${recorded}`);
    const reason = out.json.hookSpecificOutput.permissionDecisionReason;
    assert.match(reason, /still assigned to non-terminal pipeline run/);
    assert.ok(reason.includes(path.basename(runDir)), 'deny reason must name the run dir');
    assert.ok(!JSON.stringify(out).includes('recorded by a different session'), `recorded=${recorded}`);
  }
});

test('findRunsByWorktreePath (#3836): a mis-cased worktree path returns the ad-hoc run dirs the correctly-cased path does', { skip: POSIX_ONLY }, () => {
  const { root, wt, misCased, fsImpl } = caseFixture3836();
  const adHoc = path.join(root, '.claude-tweaks', 'pipelines', '2026-08-01T100000-adhoc-standalone');
  fs.mkdirSync(adHoc, { recursive: true });
  fs.writeFileSync(path.join(adHoc, 'run-state.json'), JSON.stringify({ status: 'active', worktree: wt }));
  const exact = findRunsByWorktreePath(root, wt, undefined, { fsImpl }).map((r) => r.runDir);
  assert.deepStrictEqual(findRunsByWorktreePath(root, misCased, undefined, { fsImpl }).map((r) => r.runDir), exact);
  assert.strictEqual(exact.length, 1);
  assert.strictEqual(path.basename(exact[0]), '2026-08-01T100000-adhoc-standalone');
});

// No case-sensitive-volume skip: the fake volume is injected through opts.fsImpl, so
// the mis-cased binding resolves through it rather than the real fs, and the test
// also runs (and discriminates) on Linux CI.
test('resolveRun strictAttribution (#3836): a run bound to the caller\'s worktree in a different letter case is not dropped as other-worktree-bound', { skip: POSIX_ONLY }, () => {
  for (const recorded of ['misCased', 'wt']) {
    const fixture = caseFixture3836();
    const { root, wt, fsImpl } = fixture;
    const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: fixture[recorded] }));
    assert.strictEqual(resolveRun(wt, {}, 's1', { strictAttribution: true, fsImpl }).dir, runDir, `recorded=${recorded}`);
  }
});

// --- Task 3: the deny/allow matrix at the dispatcher level ------------------

// AC1: ExitWorktree on a worktree assigned to a non-terminal run -> deny.
test('AC1: ExitWorktree on a worktree assigned to an active run is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({
    tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: wt, session_id: 'caller-1',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  assert.strictEqual(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.ok(out.hookSpecificOutput.permissionDecisionReason.includes(runDir),
    'deny reason must name the run dir path');
  assert.ok(out.hookSpecificOutput.permissionDecisionReason.includes('cleanup-procedures.md'),
    'deny reason must point at the documented cleanup sequence');
});

// AC2: same payload, after the run was closed -> allow.
test('AC2: after close-run, the identical ExitWorktree payload is allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const closed = await runHook(['close-run', '--run', runDir], { cwd: root });
  assert.strictEqual(closed.code, 0);
  assert.strictEqual(readRunState(runDir).status, 'clean');
  const payload = JSON.stringify({
    tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: wt, session_id: 'caller-1',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stdout.trim(), '', 'a clean run must not be enforced');
});

// CRITICAL 2 (whole-branch review): action:'keep' is non-destructive (the
// worktree stays on disk; only cwd is restored) and must never be denied.
test('CRITICAL 2: ExitWorktree action:\'keep\' on a worktree assigned to an active same-session run is allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt, sessionId: 'caller-1' }));
  const payload = JSON.stringify({
    tool_name: 'ExitWorktree', tool_input: { action: 'keep' }, cwd: wt, session_id: 'caller-1',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stdout.trim(), '', 'action:\'keep\' must never be gated, let alone denied');
});

// AC3: the narrow `git worktree remove [--force] <path>` Bash shape.
test('AC3: Bash `git worktree remove <abs-path>` on an active run\'s worktree is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

// #2351: previously this deny logged nothing at all, regardless of whether
// the caller owned a run dir — checkTeardownGate's deny branch never called
// appendEvent. A standalone main-checkout session (e.g. /claude-tweaks:wrap-up
// doing post-dispatch cleanup, no worktree of its own) denied here lost the
// event entirely, even though the friction genuinely occurred. The deny now
// logs a `wd-deny` event to the CALLER's own run dir (stamped ad-hoc via
// context.js's stampAdHocRunDirForDenial when the caller owns none yet) —
// never to the unrelated TARGET run (`wt`'s own run dir) being torn down.
test('#2351: Bash `git worktree remove <abs-path>` from the main checkout with no owned run dir logs a wd-deny event to a newly stamped ad-hoc run', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const targetRunDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({
    tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: root, session_id: 'wrap-up-caller',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');

  const pipelinesDir = path.join(root, '.claude-tweaks', 'pipelines');
  const runDirs = fs.readdirSync(pipelinesDir).map((n) => path.join(pipelinesDir, n));
  const stampedRun = runDirs.find((d) => d !== targetRunDir);
  assert.ok(stampedRun, 'an ad-hoc run dir distinct from the target worktree\'s own run must be minted');
  const events = fs.readFileSync(path.join(stampedRun, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].type, 'wd-deny');
  assert.strictEqual(events[0].path, wt);
  // The target run's own events.jsonl must stay untouched — this is the
  // caller's friction, not the target run's.
  assert.strictEqual(fs.existsSync(path.join(targetRunDir, 'events.jsonl')), false);
});

test('AC3: Bash `git worktree remove <relative-path>` resolving to the same worktree is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  // The call cwd must stay INSIDE root's main-checkout tree — findRunByWorktreePath
  // anchors its run scan off ctx.cwd via mainCheckoutRoot, so a cwd with no
  // ancestor .git (e.g. a bare unrelated tmpdir) would resolve zero runs
  // regardless of whether the relative path itself resolves correctly.
  const callCwd = path.join(root, 'sub');
  fs.mkdirSync(callCwd);
  const rel = path.relative(callCwd, wt);
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(rel)}` }, cwd: callCwd });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: callCwd });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny',
    `relative path ${rel} from ${callCwd} must resolve to ${wt} and be denied`);
});

test('AC3: Bash `git worktree remove --force <abs-path>` on an active run\'s worktree is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove --force ${shellQuote(wt)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

// --- #4451: git's bare-name worktree lookup ---------------------------------

function addNamedWorktree(root, name) {
  const wt = path.join(scratchDir('ct-tdg-wt-'), name);
  sh(root, 'worktree', 'add', '-q', wt, '-b', `wt-branch-${wtSeq++}`);
  return fs.realpathSync(wt);
}

async function decide(cwd, command) {
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd, session_id: 's1' });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd });
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
}

function namedFixture() {
  const root = fixtureRoot();
  const own = addNamedWorktree(root, 'own-wt');
  const other = addNamedWorktree(root, 'other-wt');
  makeRun(root, JSON.stringify({ status: 'active', worktree: own, sessionId: 's1' }));
  return { root, own, other };
}

test('#4451: `git worktree remove|move|lock <own-basename>` from the main checkout is denied', async () => {
  const { root, own } = namedFixture();
  for (const command of [
    'git worktree remove own-wt',
    'git worktree remove --force own-wt',
    'git worktree move own-wt elsewhere',
    'git worktree lock own-wt',
    'git worktree lock --reason busy own-wt',
  ]) {
    const out = await decide(root, command);
    assert.strictEqual(out && out.permissionDecision, 'deny', command);
    assert.ok(out.permissionDecisionReason.includes(own), command);
  }
});

test('#4451: the same commands naming a different worktree are allowed', async () => {
  const { root } = namedFixture();
  for (const command of ['git worktree remove other-wt', 'git worktree move other-wt elsewhere', 'git worktree lock other-wt']) {
    assert.strictEqual(await decide(root, command), null, command);
  }
});

test('#4451: a bare name for the worktree containing the cwd is denied by the own-cwd guard', async () => {
  const root = fixtureRoot();
  const own = addNamedWorktree(root, 'own-wt');
  const out = await decide(own, 'git worktree remove own-wt');
  assert.strictEqual(out && out.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /own working directory/);
});

test('#4451: a name two worktrees share is allowed (git refuses it)', async () => {
  const { root } = namedFixture();
  addNamedWorktree(root, 'own-wt');
  assert.strictEqual(await decide(root, 'git worktree remove own-wt'), null);
});

test('#4451: real git removes a worktree by its bare name from the main checkout', () => {
  const root = fixtureRoot();
  const wt = addNamedWorktree(root, 'own-wt');
  assert.strictEqual(fs.existsSync(path.join(root, 'own-wt')), false);
  sh(root, 'worktree', 'remove', 'own-wt');
  assert.strictEqual(fs.existsSync(wt), false);
});

test('AC3: `git worktree list` is allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git worktree list' }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.stdout.trim(), '');
});

test('AC3: `git worktree prune` is allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git worktree prune' }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.stdout.trim(), '');
});

// MINOR 5 (whole-branch review): `--` is an option terminator, same class as
// --force/-f, not the path itself.
test('MINOR 5: Bash `git worktree remove -- <abs-path>` on an active run\'s worktree is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove -- ${shellQuote(wt)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

// whole-branch review (pre-6.80.0): teardownTargets used to check only a
// literal `-C` token immediately after `git`, unlike gitTargets' loop which
// skips past any global flag before the subcommand — so a global flag other
// than -C ahead of `worktree remove` defeated the parser and silently
// allowed tearing down a worktree still assigned to a non-terminal run.
test('whole-branch review: Bash `git -c foo=bar worktree remove <abs-path>` on an active run\'s worktree is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git -c foo=bar worktree remove ${shellQuote(wt)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

test('whole-branch review: Bash `git --no-pager worktree remove <abs-path>` on an active run\'s worktree is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git --no-pager worktree remove ${shellQuote(wt)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

// #1308: teardownTargets used to check toks[0] !== 'git' directly, so a
// command-wrapper prefix (env, and whatever else #590's findGitLead
// normalizes) defeated the parser and let the raw removal through
// completely ungated.
test('#1308: Bash `env git worktree remove <abs-path>` on an active run\'s worktree is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `env git worktree remove ${shellQuote(wt)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

// #1308: env-prefixed and bare forms must resolve to the identical
// teardown target from teardownTargets() itself, not merely both deny —
// a direct unit-level check against the function the spec names.
test('#1308: teardownTargets() resolves `env git worktree remove <path>` to the same target as the bare form', () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const bareCtx = {
    input: { tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` } },
    cwd: root,
  };
  const envCtx = {
    input: { tool_name: 'Bash', tool_input: { command: `env git worktree remove ${shellQuote(wt)}` } },
    cwd: root,
  };
  const bare = preToolUse.teardownTargets(bareCtx);
  const withEnv = preToolUse.teardownTargets(envCtx);
  assert.deepStrictEqual(withEnv, bare);
  assert.strictEqual(bare.length, 1);
  assert.strictEqual(bare[0].source, 'bash');
});

// #4448: the git lead is read through the same command-word reader as the write shapes, so an
// appending assignment, sudo and the `time` keyword (all run the git, per bash 3.2, bash 5, zsh and
// sudo(8)) no longer hide a worktree removal from teardownTargets.
test('#4448: teardownTargets reads a git worktree remove behind x+=1, sudo or time', () => {
  for (const prefix of ['x+=1 ', 'sudo ', 'time ']) {
    const targets = preToolUse.teardownTargets({ input: { tool_name: 'Bash', tool_input: { command: `${prefix}git worktree remove /abs/wt` } }, cwd: '/wt' });
    assert.deepStrictEqual(targets, [{ path: path.resolve('/abs/wt'), source: 'bash' }], prefix);
  }
  // A quoted assignment name is the command word (exit 127 in bash 3.2, 5 and zsh): no git runs.
  const quoted = preToolUse.teardownTargets({ input: { tool_name: 'Bash', tool_input: { command: '"x"=1 git worktree remove /abs/wt' } }, cwd: '/wt' });
  assert.deepStrictEqual(quoted, []);
});

// IMPORTANT 4 (whole-branch review): teardownTargets must track `cd` across
// shell segments (via git-command.js's forEachCommandSegment), not just
// inspect each segment against the ORIGINAL cwd — otherwise `cd <dir> && git
// worktree remove <relative>` resolves against the wrong directory and is
// missed entirely.
test('IMPORTANT 4: Bash `cd <dir> && git worktree remove <relative-path>` is denied via cd-tracking', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const parent = path.dirname(wt);
  const payload = JSON.stringify({
    tool_name: 'Bash', tool_input: { command: `cd ${shellQuote(parent)} && git worktree remove ${shellQuote(path.basename(wt))}` }, cwd: root,
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny',
    'the cd-relative target must resolve to the assigned worktree and be denied');
});

// #4149: an & inside a quoted "$( )" body is no background, so the earlier `cd` still anchors
// the relative teardown target; and a heredoc body line like `1) a` closes no outer `(`. #4303: the
// remove after the `cd … && commit` list on a new line also runs in /wt when the cd fails (bash 3.2
// and 5 run it from the starting directory then).
const teardownAtMain = { path: path.resolve('/main/.claude/worktrees/x'), source: 'bash' };
for (const [label, command, expected = [teardownAtMain]] of [
  ['an & inside a quoted "$( )" body', "cd /main && gh pr create --body \"$(cat <<'EOF'\nUse \"R&D\" term\nEOF\n)\" && git worktree remove .claude/worktrees/x"],
  ['a heredoc body line `1) a` inside a subshell', "(cd /main && git commit -F - <<'EOF'\n1) a\nEOF\ngit worktree remove .claude/worktrees/x)",
    [teardownAtMain, { path: path.resolve('/wt/.claude/worktrees/x'), source: 'bash' }]],
]) {
  test(`#4149: teardownTargets resolves the target under the earlier cd after ${label}`, () => {
    const targets = preToolUse.teardownTargets({ input: { tool_name: 'Bash', tool_input: { command } }, cwd: '/wt' });
    assert.deepStrictEqual(targets, expected);
  });
}

// AC4: fail-open cases.
test('AC4: an unresolvable teardown target (no positional path) is allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  // `--force` alone leaves zero positionals after filtering -> teardownTargets
  // deliberately produces no target for this segment (unconfident -> allow),
  // even though an active run exists for `wt`.
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git worktree remove --force' }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.stdout.trim(), '');
});

test('AC4: a target matching no recorded assignment is allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt })); // assigned to a DIFFERENT path
  const other = addWorktree(root);
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(other)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.stdout.trim(), '');
});

test('AC4: a recorded worktree path already deleted from disk is allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  sh(root, 'worktree', 'remove', '--force', wt); // actually tear it down; run-state.json is untouched
  assert.strictEqual(fs.existsSync(wt), false, 'sanity check: the worktree path must be gone from disk');
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.stdout.trim(), '');
});

// MINOR 6 (whole-branch review): a run recording the MAIN CHECKOUT itself as
// its `worktree` (a bad record, or a current-branch-strategy run) must not
// deny an ExitWorktree call issued AT the main checkout — there is no
// worktree to orphan there.
test('MINOR 6: a run recording the main checkout as its worktree does not deny an ExitWorktree call at the main checkout', async () => {
  const root = fixtureRoot();
  makeRun(root, JSON.stringify({ status: 'active', worktree: root }));
  const payload = JSON.stringify({ tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: root, session_id: 'caller-1' });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.stdout.trim(), '');
});

// AC5: ownership.
test('AC5: a foreign-owned run warns instead of denying, and logs wd-foreign-teardown', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const emptyRun = makeRun(root); // empty run dir (no run-state.json yet) for record-worktree to claim
  const recorded = await runHook(['record-worktree', '--run', emptyRun, wt], { cwd: root, env: { CLAUDE_CODE_SESSION_ID: 'owner-1' } });
  assert.strictEqual(recorded.code, 0);
  assert.match(recorded.stdout, /worktree recorded/);
  const runDir = findRunByWorktreePath(root, wt).runDir;
  const payload = JSON.stringify({
    tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: wt, session_id: 'bystander-2',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  assert.strictEqual(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput, undefined, 'foreign-owned teardown must not deny');
  assert.ok(out.systemMessage, 'foreign-owned teardown must warn');
  const events = fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').trim().split('\n');
  const last = JSON.parse(events[events.length - 1]);
  assert.strictEqual(last.type, 'wd-foreign-teardown');
  // The expected path comes from git's own listing, spelled the way git prints it
  // (forward slashes on Git for Windows), so it matches the hook's recorded path on every platform.
  const porcelain = sh(root, 'worktree', 'list', '--porcelain');
  const wtSuffix = `/${path.basename(path.dirname(wt))}/wt`;
  const listedWt = porcelain.split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
    .find((p) => p.replace(/\\/g, '/').endsWith(wtSuffix));
  assert.ok(listedWt, porcelain);
  assert.strictEqual(last.path, listedWt);
});

test('AC5: an unowned run with a payload carrying no session_id is denied', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: wt })); // no sessionId recorded
  const payload = JSON.stringify({ tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: wt });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

// #1563 / #1099: this gate's own ownership check now runs through
// classifyOwnership (#1098) instead of the old raw `owner && caller &&
// owner !== caller` comparison — the explicit decision this test was
// originally pinned to force (see its prior revision's comment, preserved in
// git history). classifyOwnership's worktree-binding branch proves 'foreign'
// from binding evidence ALONE whenever a caller stands in a different live
// worktree than the run's own recorded binding — session identity being
// present, absent, or equal on either side does not change that verdict, per
// #1098's own semantics table ("equal or either missing | recorded, exists |
// inside a different live worktree | foreign"). An unowned run (no sessionId
// recorded) bound to `targetWt`, torn down by a caller standing in a
// genuinely different, live `callerWt`, therefore now classifies 'foreign'
// and takes the allow-with-warning branch — not a silent regression, but the
// intended broadening #1099 exists to ship: the same worktree-binding proof
// `resolveRun`'s fallback arm has used since #1410 now applies uniformly at
// this gate too, rather than this gate alone being blind to it.
test('#1563/#1099: an unowned run targeted via Bash from a DIFFERENT live worktree is foreign-allowed (with a warning), via classifyOwnership\'s worktree-binding proof', async () => {
  const root = fixtureRoot();
  const targetWt = addWorktree(root); // the run's own recorded binding — the removal target
  const callerWt = addWorktree(root); // a genuinely different, live worktree — where the caller stands
  makeRun(root, JSON.stringify({ status: 'active', worktree: targetWt })); // no sessionId recorded
  // Exercise both with and without a caller session_id — classifyOwnership's
  // worktree-binding branch proves 'foreign' from the binding mismatch alone
  // in both cases, so neither should change the outcome.
  const command = `git worktree remove ${shellQuote(targetWt)}`;
  const withoutSessionId = await runHook(['pre-tool-use'], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: callerWt }),
    cwd: callerWt,
  });
  const outWithout = JSON.parse(withoutSessionId.stdout);
  assert.strictEqual(outWithout.hookSpecificOutput, undefined, 'a foreign teardown must not deny');
  assert.ok(outWithout.systemMessage && outWithout.systemMessage.includes('recorded by a different session'));

  const withSessionId = await runHook(['pre-tool-use'], {
    input: JSON.stringify({
      tool_name: 'Bash', tool_input: { command }, cwd: callerWt, session_id: 'caller-session',
    }),
    cwd: callerWt,
  });
  const outWith = JSON.parse(withSessionId.stdout);
  assert.strictEqual(outWith.hookSpecificOutput, undefined, 'a foreign teardown must not deny');
  assert.ok(outWith.systemMessage && outWith.systemMessage.includes('recorded by a different session'));
});

// The dual case AC1 also requires: the run's OWN session, with cwd inside the
// recorded worktree, still classifies 'mine' and takes the same-session deny
// branch — proving the broadening above is scoped to a genuine cross-worktree
// mismatch, not a general loosening of the gate.
test('#1099 AC1 dual case: caller cwd inside the recorded worktree still denies (classifies mine), even with no sessionId', async () => {
  const root = fixtureRoot();
  const targetWt = addWorktree(root);
  makeRun(root, JSON.stringify({ status: 'active', worktree: targetWt })); // no sessionId recorded
  const command = `git worktree remove ${shellQuote(targetWt)}`;
  const r = await runHook(['pre-tool-use'], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: targetWt }),
    cwd: targetWt,
  });
  assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
});

// IMPORTANT 3 (whole-branch review): the foreign-owner WARN path must not
// short-circuit runInner — previously, `git worktree remove <foreign-wt> &&
// git commit -m x` returned on the warn and never reached the trailing
// commit, silently bypassing worktree-always for it (measured).
test('IMPORTANT 3: a compound worktree-remove + commit is still denied by worktree-always, with the foreign-teardown warning attached', async () => {
  const root = fixtureRoot();
  withPolicy(root, 'worktree-always: true\n');
  const foreignWt = addWorktree(root);
  const emptyRun = makeRun(root); // empty run dir for record-worktree to claim
  const recorded = await runHook(['record-worktree', '--run', emptyRun, foreignWt], { cwd: root, env: { CLAUDE_CODE_SESSION_ID: 'owner-1' } });
  assert.strictEqual(recorded.code, 0);
  const payload = JSON.stringify({
    tool_name: 'Bash',
    tool_input: { command: `git worktree remove ${shellQuote(foreignWt)} && git commit -m x` },
    cwd: root,
    session_id: 'bystander-2',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny',
    'the trailing `git commit` in the main checkout must still be denied by worktree-always');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /worktree-always/);
  assert.ok(out.systemMessage && out.systemMessage.includes('recorded by a different session'),
    'the foreign-teardown warning must still be attached, proving the teardown gate did not silently swallow it');
});

// The other half: a LONE foreign-owned teardown (no compound command, no
// worktree-always policy) still allows + warns — the warn behavior itself is
// unchanged, only the short-circuit is fixed.
test('IMPORTANT 3: a lone foreign-owned `git worktree remove` (no compound command) still allows and warns', async () => {
  const root = fixtureRoot();
  const foreignWt = addWorktree(root);
  const emptyRun = makeRun(root);
  const recorded = await runHook(['record-worktree', '--run', emptyRun, foreignWt], { cwd: root, env: { CLAUDE_CODE_SESSION_ID: 'owner-1' } });
  assert.strictEqual(recorded.code, 0);
  const payload = JSON.stringify({
    tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(foreignWt)}` }, cwd: root, session_id: 'bystander-2',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput, undefined, 'a lone foreign teardown must not deny');
  assert.ok(out.systemMessage && out.systemMessage.includes('recorded by a different session'));
});

// Garbage stdin: the dispatcher-wide invariant, re-asserted for the
// ExitWorktree-shaped truncated payload this task's gate specifically parses.
test('garbage: truncated ExitWorktree stdin exits 0 with no stdout noise', async () => {
  const r = await runHook(['pre-tool-use'], { input: '{"tool_name":"ExitWorktree"' });
  assert.strictEqual(r.code, 0);
  if (r.stdout.trim()) assert.doesNotThrow(() => JSON.parse(r.stdout));
});

// GATE_COVERAGE.teardownGitCommands is load-bearing, not a parallel
// hand-kept list nothing reads — mirrors tests/hooks-gate-coverage.test.js's
// "every GATE_COVERAGE field is load-bearing" check for tools/gitActions.
// Task 5 adds the prose-block pin (policy-schema-coverage.md); this only pins the
// code-level branch-read, same scope as this file's other Task 3 tests.
test('GATE_COVERAGE.teardownGitCommands is branch-read by the Bash teardown parser', () => {
  const src = readText(path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'hooks', 'pre-tool-use.js'));
  assert.ok(src.includes('GATE_COVERAGE.teardownGitCommands'),
    'pre-tool-use.js must branch on GATE_COVERAGE.teardownGitCommands, not a hardcoded comparison');
});

// --- Task 4: AC6 — close-run warns when the ledger has no wrap-up invocation

test('AC6: close-run with events.jsonl lacking a wrap-up event warns and appends close-without-wrapup as the last event', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), JSON.stringify({ type: 'other', ts: '2026-08-01T09:00:00Z' }) + '\n');
  const closed = await runHook(['close-run', '--run', runDir], { cwd: root });
  assert.strictEqual(closed.code, 0);
  assert.strictEqual(readRunState(runDir).status, 'clean');
  assert.match(closed.stdout, /no recorded wrap-up/);
  const events = fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').trim().split('\n');
  const last = JSON.parse(events[events.length - 1]);
  assert.strictEqual(last.type, 'close-without-wrapup');
});

test('AC6: close-run with a recorded wrap-up skill_invoked event does not warn and does not append an event', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const wrapupEvent = JSON.stringify({ skill: 'claude-tweaks:wrap-up', ts: '2026-08-01T09:00:00Z', type: 'skill_invoked' });
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), wrapupEvent + '\n');
  const closed = await runHook(['close-run', '--run', runDir], { cwd: root });
  assert.strictEqual(closed.code, 0);
  assert.strictEqual(readRunState(runDir).status, 'clean');
  assert.doesNotMatch(closed.stdout, /no recorded wrap-up/);
  const events = fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').trim().split('\n');
  assert.strictEqual(events.length, 1, 'no new event should be appended when wrap-up was already recorded');
});

test('AC6: close-run with no events.jsonl at all still warns and creates the file with the single close-without-wrapup event', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  assert.strictEqual(fs.existsSync(path.join(runDir, 'events.jsonl')), false, 'sanity check: no events.jsonl fixture');
  const closed = await runHook(['close-run', '--run', runDir], { cwd: root });
  assert.strictEqual(closed.code, 0);
  assert.match(closed.stdout, /no recorded wrap-up/);
  const events = fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').trim().split('\n');
  assert.strictEqual(events.length, 1);
  assert.strictEqual(JSON.parse(events[0]).type, 'close-without-wrapup');
});

// --- #693: own-cwd guard — a raw Bash `git worktree remove` (never
// ExitWorktree) must never be allowed to target the session's own cwd, or a
// directory containing it: removing it deletes the shell's live working
// directory out from under itself. This fires independent of any
// pipeline-run assignment — AC2 above shows the run-assignment check alone
// lets an ExitWorktree/`worktree remove` call through once close-run has
// already run, which does nothing to stop the shell's own cwd being pulled
// out from under it; that gap is exactly what let the real incident's raw
// remove through.

test('#693: Bash `git worktree remove <target>` denied when cwd is INSIDE target, no active run needed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const sub = path.join(wt, 'sub');
  fs.mkdirSync(sub);
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: sub });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: sub });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.ok(out.hookSpecificOutput.permissionDecisionReason.includes('ExitWorktree'),
    'deny reason must point at ExitWorktree');
});

test('#693: Bash `git worktree remove <target>` denied when cwd EQUALS target exactly, no active run needed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: wt });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

test('#693: `cd <elsewhere> && git worktree remove <own-cwd>` compound is still denied — the cd does not launder the target', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const payload = JSON.stringify({
    tool_name: 'Bash', tool_input: { command: `cd ${shellQuote(root)} && git worktree remove ${shellQuote(wt)}` }, cwd: wt,
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
});

test('#693: Bash `git worktree remove <target>` from the main checkout targeting a DIFFERENT worktree is allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: root });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.stdout.trim(), '');
});

test('#693: ExitWorktree removing the session\'s own cwd is unaffected by the own-cwd guard', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const payload = JSON.stringify({ tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: wt, session_id: 'caller-1' });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  assert.strictEqual(r.stdout.trim(), '');
});

// #4303: past the shell scanner's cwd cap the walk has lost the cwd bash is in. A relative
// `git worktree remove` path from there names a worktree the gate cannot place, so it cannot show the
// path is not the session's own cwd: teardownTargets marks it `lost`, and the gate denies it. From a
// worktree nested at M/.claude/worktrees/x, bash 3.2 and 5 remove the session's own worktree for each
// (with every /tmp/ct-4303-aK present, every /tmp/ct-4303-nK absent):
//   T3  16 `cd aK &&`, then `cd M/.claude/worktrees; git worktree remove --force x`
//   T1  15 groups `{ cd aK; }`, then `{ cd M/.claude/worktrees; }; git worktree remove --force x`
//   T2  15 groups `{ cd nK; }`, then `{ cd wt/sub; }; git -C ../.. worktree remove --force x`
// Base d9aa6b82d denies T3 and allows T1 and T2 (earlier revisions of this branch allowed or denied
// all three). An absolute path after the cap keeps the ordinary checks: removing
// another, unassigned worktree is allowed. Skipped on win32: the commands splice native temp paths.
test('#4303: past the cwd cap, a relative `git worktree remove` of the session\'s own worktree is denied', {
  skip: process.platform === 'win32' && 'win32: the commands splice native temp paths, whose backslashes the scanner reads as escapes',
}, () => {
  const root = fixtureRoot();
  const wt = path.join(root, '.claude', 'worktrees', 'x');
  sh(root, 'worktree', 'add', '-q', wt, '-b', `wt-branch-${wtSeq++}`);
  const other = addWorktree(root);
  const parent = path.dirname(wt);
  const chain = Array.from({ length: 16 }, (_, i) => `cd /tmp/ct-4303-a${i + 1} && `).join('');
  const ok15 = Array.from({ length: 15 }, (_, i) => `{ cd /tmp/ct-4303-a${i}; }; `).join('');
  const fail15 = Array.from({ length: 15 }, (_, i) => `{ cd /tmp/ct-4303-n${i}; }; `).join('');
  const decide = (command) => preToolUse.run({ env: hookEnv(), input: { tool_name: 'Bash', tool_input: { command }, cwd: wt }, runDir: null, runState: null, ownedRun: {}, cwd: wt });
  for (const [shape, command] of [
    ['T3', `${chain}cd ${parent}; git worktree remove --force x`],
    ['T1', `${ok15}{ cd ${parent}; }; git worktree remove --force x`],
    ['T2', `${fail15}{ cd ${wt}/sub; }; git -C ../.. worktree remove --force x`],
  ]) {
    const out = decide(command);
    assert.strictEqual(out.json && out.json.hookSpecificOutput.permissionDecision, 'deny', shape);
    assert.match(out.json.hookSpecificOutput.permissionDecisionReason, /cannot tell which worktree the path names/, shape);
    const targets = preToolUse.teardownTargets({ input: { tool_name: 'Bash', tool_input: { command } }, cwd: wt });
    assert.ok(targets.length && targets.every((t) => t.lost === true), `${shape}: ${JSON.stringify(targets)}`);
  }
  const absolute = `${fail15}{ cd /tmp/ct-4303-n15; }; git worktree remove --force ${other}`;
  assert.deepStrictEqual(decide(absolute), {});
  assert.ok(preToolUse.teardownTargets({ input: { tool_name: 'Bash', tool_input: { command: absolute } }, cwd: wt }).every((t) => !t.lost));
});

// #2282: the own-cwd deny above previously left no friction-event trace at
// all. `session_id` is required for stampAdHocRunDirForDenial (context.js)
// to mint a run dir to log into — the AC2/#693 tests above omit it
// deliberately (appendEvent(null, ...) is then a documented no-op).
test('#2282: own-cwd `git worktree remove` deny logs a wd-guard-refusal event (reason: own-cwd-removal)', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const payload = JSON.stringify({
    tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: wt, session_id: 'sess-2282-owncwd',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  const pipelinesDir = path.join(root, '.claude-tweaks', 'pipelines');
  const adhocDirs = fs.readdirSync(pipelinesDir).filter((d) => d.endsWith('-adhoc-standalone'));
  assert.strictEqual(adhocDirs.length, 1, 'expected exactly one stamped ad-hoc run dir');
  const events = fs.readFileSync(path.join(pipelinesDir, adhocDirs[0], 'events.jsonl'), 'utf8')
    .trim().split('\n').map((l) => JSON.parse(l));
  const hit = events.find((e) => e.type === 'wd-guard-refusal');
  assert.ok(hit, 'expected a wd-guard-refusal event, got: ' + JSON.stringify(events));
  assert.strictEqual(hit.reason, 'own-cwd-removal');
});

test('#2282: CT_HOOKS_TEST_MODE tags the own-cwd wd-guard-refusal event, excluded from friction-events.js aggregation', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const payload = JSON.stringify({
    tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: wt, session_id: 'sess-2282-testmode',
  });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt, env: { CT_HOOKS_TEST_MODE: '1' } });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  const pipelinesDir = path.join(root, '.claude-tweaks', 'pipelines');
  const adhocDirs = fs.readdirSync(pipelinesDir).filter((d) => d.endsWith('-adhoc-standalone'));
  assert.strictEqual(adhocDirs.length, 1);
  const runDir = path.join(pipelinesDir, adhocDirs[0]);
  const events = fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const hit = events.find((e) => e.type === 'wd-guard-refusal');
  assert.ok(hit, 'expected the raw event to still be written (write side is unaffected by the test tag)');
  assert.strictEqual(hit.test, true);

  const frictionEvents = require('../plugin/bin/friction-events');
  let captured = '';
  frictionEvents.run(['--run', runDir], {
    isDirectory: () => true,
    cwd: () => wt,
    readEvents: frictionEvents.readEvents,
    findRunsByWorktreePath: () => [],
    sessionId: () => null,
    repoInfo: () => ({ repoRoot: wt, isLinkedWorktree: true, indeterminate: false }), // wt is a linked worktree (addWorktree)
    realpath: (p) => p,
    findAdHocRunsBySessionId: () => [],
    stdout: (s) => { captured += s; },
    stderr: () => {},
  });
  const filtered = JSON.parse(captured);
  assert.strictEqual(
    filtered.some((e) => e.type === 'wd-guard-refusal'), false,
    'a test-tagged wd-guard-refusal event must be excluded from friction-events.js aggregation, mirroring gate-denial',
  );
});

// --- #2783: an ad-hoc dir never makes a worktree "assigned" ----------------
// An `-adhoc-standalone` dir holds only friction events — no pipeline state
// this gate protects — so the session's own ExitWorktree(remove) must pass,
// and the ad-hoc dir must stay non-terminal so friction-events.js still reads it.
function makeNamedRun(root, name, state) {
  const runDir = path.join(root, '.claude-tweaks', 'pipelines', name);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify(state));
  return runDir;
}

test('#2783: ExitWorktree(remove) is allowed when the only run bound to the worktree is the session\'s own ad-hoc dir', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const adhoc = makeNamedRun(root, '2026-10-02T000000-adhoc-standalone', { status: 'active', worktree: wt, sessionId: 'sess-2783-a' });
  const payload = JSON.stringify({ tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: wt, session_id: 'sess-2783-a' });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stdout.trim(), '', 'an ad-hoc dir must never deny teardown');
  assert.strictEqual(readRunState(adhoc).status, 'active', 'the ad-hoc dir stays non-terminal for the friction read side');
});

test('#2783 /flow shape: formal run closed via close-run + active ad-hoc twin, both bound to the worktree -> ExitWorktree(remove) allowed', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const formal = makeNamedRun(root, '2026-10-01T100000-spec-42', { status: 'active', worktree: wt, sessionId: 'sess-2783-b' });
  makeNamedRun(root, '2026-10-01T100100-adhoc-standalone', { status: 'active', worktree: wt, sessionId: 'sess-2783-b' });
  const closed = await runHook(['close-run', '--run', formal], { cwd: root, env: { CLAUDE_CODE_SESSION_ID: 'sess-2783-b' } });
  assert.strictEqual(closed.code, 0, closed.stdout);
  assert.strictEqual(readRunState(formal).status, 'clean');
  const payload = JSON.stringify({ tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: wt, session_id: 'sess-2783-b' });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stdout.trim(), '', 'the still-active ad-hoc twin must not re-assign the worktree');
});

test('#2783: the Bash `git worktree remove <path>` branch of the same gate also ignores an ad-hoc-only binding', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  makeNamedRun(root, '2026-10-02T000000-adhoc-standalone', { status: 'active', worktree: wt, sessionId: 'sess-2783-d' });
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(wt)}` }, cwd: root, session_id: 'sess-2783-d' });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: root });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stdout.trim(), '');
});

test('#2783 control: a NON-ad-hoc active run of the same session bound to the worktree still denies, even with a newer ad-hoc twin', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  const formal = makeNamedRun(root, '2026-10-01T100000-spec-43', { status: 'active', worktree: wt, sessionId: 'sess-2783-c' });
  const adhoc = makeNamedRun(root, '2026-10-01T100100-adhoc-standalone', { status: 'active', worktree: wt, sessionId: 'sess-2783-c' });
  const payload = JSON.stringify({ tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, cwd: wt, session_id: 'sess-2783-c' });
  const r = await runHook(['pre-tool-use'], { input: payload, cwd: wt });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  const reason = out.hookSpecificOutput.permissionDecisionReason;
  assert.ok(reason.includes(formal), 'the deny names the formal run');
  assert.ok(!reason.includes(adhoc), 'the deny never names the ad-hoc twin');
});

// #5377: AC9.1 — an event call takes its cwd and env from the injected values, not from the runner's
// own process. Neither payload carries a `cwd`. The injected cwd is a fixture worktree that is not
// process.cwd(): only it makes the ExitWorktree gate find the fixture's run. The injected env is the
// only place CT_HOOKS_TEST_MODE is set: only it tags the own-cwd refusal event (#2282).
test('AC9.1: teardown-gate — an event call uses the injected cwd or env', async () => {
  const root = fixtureRoot();
  const wt = addWorktree(root);
  assert.notStrictEqual(fs.realpathSync(wt), fs.realpathSync(process.cwd()), 'precondition: the fixture worktree is not the runner cwd');
  const runDir = makeRun(root, JSON.stringify({ status: 'active', worktree: wt }));
  const exit = await runHook(['pre-tool-use'], {
    input: JSON.stringify({ tool_name: 'ExitWorktree', tool_input: { action: 'remove' }, session_id: 'caller-9' }),
    cwd: wt,
  });
  assert.strictEqual(exit.code, 0);
  const denial = JSON.parse(exit.stdout).hookSpecificOutput;
  assert.strictEqual(denial.permissionDecision, 'deny');
  assert.ok(denial.permissionDecisionReason.includes(runDir), 'the deny names the run found from the injected cwd');

  const own = fixtureRoot();
  const ownWt = addWorktree(own);
  const removal = await runHook(['pre-tool-use'], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git worktree remove ${shellQuote(ownWt)}` }, session_id: 'sess-9-env' }),
    cwd: ownWt,
    env: { CT_HOOKS_TEST_MODE: '1' },
  });
  assert.strictEqual(JSON.parse(removal.stdout).hookSpecificOutput.permissionDecision, 'deny');
  const pipelinesDir = path.join(own, '.claude-tweaks', 'pipelines');
  const adhocDirs = fs.readdirSync(pipelinesDir).filter((d) => d.endsWith('-adhoc-standalone'));
  assert.strictEqual(adhocDirs.length, 1, 'the refusal stamped an ad-hoc run under the injected cwd');
  const events = fs.readFileSync(path.join(pipelinesDir, adhocDirs[0], 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const hit = events.find((e) => e.type === 'wd-guard-refusal');
  assert.ok(hit, 'expected a wd-guard-refusal event');
  assert.strictEqual(hit.test, true, 'the injected env tagged the event');
});
