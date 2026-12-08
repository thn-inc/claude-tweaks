'use strict';
// tests/hooks-post-tool-use-failure.test.js — #2783 Deliverable 2. Claude Code's
// own worktree-isolation Bash guard is invisible to PreToolUse/PostToolUse
// consumers; measured 2026-10-16, it fires PostToolUseFailure with the full
// refusal text in `error`. An ordinary non-zero exit fires the same event, so
// classification is by the refusal-text signature only.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const failure = require('../plugin/bin/lib/hooks/post-tool-use-failure');
const ctxLib = require('../plugin/bin/lib/hooks/context');
const { gitRepo, harnessWorktreeOf } = require('./helpers/git-fixtures');

const HOOKS = path.join(__dirname, '..', 'plugin', 'bin', 'hooks.js');

function refusal(wt) {
  return `This session is isolated in the worktree ${wt}, but this command runs sed with a value computed at runtime (the variable d) where an option may stand in a plain command, so what it runs cannot be shown not to be git. Refusing to run it — a worktree-isolated session's git operations must target its own worktree. Run the plain command from ${wt}.`;
}
function adhocDirs(main) {
  try { return fs.readdirSync(path.join(main, '.claude-tweaks', 'pipelines')).filter((n) => n.endsWith('-adhoc-standalone')); } catch { return []; }
}
function failureCtx(wt, error, { sessionId = 'sess-ptuf-1', toolName = 'Bash' } = {}) {
  return {
    input: { hook_event_name: 'PostToolUseFailure', tool_name: toolName, tool_input: { command: 'd=.; sed -n 1,2p $d/README.md' }, error, session_id: sessionId, cwd: wt, is_interrupt: false },
    cwd: wt,
    env: process.env,
    ownedRun: {},
  };
}

test('a harness worktree-isolation refusal is logged as wd-guard-refusal into a freshly minted ad-hoc dir', () => {
  const main = gitRepo();
  const wt = harnessWorktreeOf(main);
  assert.deepStrictEqual(failure.run(failureCtx(wt, refusal(wt))), {});
  const dirs = adhocDirs(main);
  assert.strictEqual(dirs.length, 1);
  const events = ctxLib.readEventLines(path.join(main, '.claude-tweaks', 'pipelines', dirs[0]));
  const refusals = events.filter((e) => e.type === 'wd-guard-refusal');
  assert.strictEqual(refusals.length, 1);
  assert.strictEqual(refusals[0].reason, 'harness-worktree-isolation');
  assert.strictEqual(refusals[0].tool, 'Bash');
  assert.strictEqual(refusals[0].command, 'd=.; sed -n 1,2p $d/README.md');
});

test('an ordinary failing Bash command is NOT a guard refusal — nothing logged, nothing minted', () => {
  const main = gitRepo();
  const wt = harnessWorktreeOf(main);
  failure.run(failureCtx(wt, 'Exit code 128\nfatal: not a git repository (or any of the parent directories): .git'));
  assert.deepStrictEqual(adhocDirs(main), []);
});

test('a non-Bash tool failure is ignored even if its text matches', () => {
  const main = gitRepo();
  const wt = harnessWorktreeOf(main);
  failure.run(failureCtx(wt, refusal(wt), { toolName: 'Edit' }));
  assert.deepStrictEqual(adhocDirs(main), []);
});

test('the command excerpt is capped at 200 characters', () => {
  const main = gitRepo();
  const wt = harnessWorktreeOf(main);
  const ctx = failureCtx(wt, refusal(wt));
  ctx.input.tool_input.command = 'x'.repeat(500);
  failure.run(ctx);
  const dir = path.join(main, '.claude-tweaks', 'pipelines', adhocDirs(main)[0]);
  assert.strictEqual(ctxLib.readEventLines(dir).find((e) => e.type === 'wd-guard-refusal').command.length, 200);
});

test('hooks.json registers PostToolUseFailure for Bash, routed to the post-tool-use-failure event', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugin', 'hooks', 'hooks.json'), 'utf8'));
  const group = (cfg.hooks.PostToolUseFailure || []).find((g) => g.matcher === 'Bash');
  assert.ok(group, 'PostToolUseFailure has no Bash matcher group');
  assert.deepStrictEqual([group.hooks[0].command, group.hooks[0].args], ['node', ['${CLAUDE_PLUGIN_ROOT}/bin/hooks.js', 'post-tool-use-failure']]);
});

test('dispatcher end-to-end: hooks.js post-tool-use-failure logs the refusal and exits 0', () => {
  const main = gitRepo();
  const wt = harnessWorktreeOf(main);
  const input = JSON.stringify(failureCtx(wt, refusal(wt), { sessionId: 'sess-ptuf-e2e' }).input);
  const out = execFileSync('node', [HOOKS, 'post-tool-use-failure'], { input, cwd: wt, encoding: 'utf8', env: { ...process.env, PIPELINE_RUN_DIR: '', CT_HOOKS_TEST_MODE: '' } });
  assert.strictEqual(out.trim(), '');
  const dirs = adhocDirs(main);
  assert.strictEqual(dirs.length, 1);
  const events = ctxLib.readEventLines(path.join(main, '.claude-tweaks', 'pipelines', dirs[0]));
  assert.ok(events.some((e) => e.type === 'wd-guard-refusal' && e.reason === 'harness-worktree-isolation'));
});

// #6630: ct-test-run not found turns routing off for the session.
const { runHookCli, hookEnv } = require('./helpers/hook-event');
const { scratchDir } = require('./helpers/tmp-dir');
const { fixtureHomeEnv } = require('./helpers/fixture-home');
const { decide, readSession } = require('../plugin/bin/lib/hooks/test-route');

const NOT_FOUND_SID = 'sess-6630-nf';
const NOT_FOUND_ERRORS = {
  bash: 'Exit code 127\nbash: ct-test-run: command not found',
  zsh: 'Exit code 127\nzsh: command not found: ct-test-run',
  dash: 'Exit code 127\nsh: 1: ct-test-run: not found',
};

function notFoundFixture() {
  const tmp = scratchDir('ct-6630-nf-tmp-');
  const home = scratchDir('ct-6630-nf-home-');
  const repo = gitRepo();
  const env = fixtureHomeEnv(home, hookEnv({ TMPDIR: tmp, TEMP: tmp, TMP: tmp }));
  return { tmp, repo, env, file: path.join(tmp, `claude-tweaks-test-route-${NOT_FOUND_SID}.json`) };
}

function failEvent(fx, error) {
  const input = JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'ct-test-run -- npm test' }, error, session_id: NOT_FOUND_SID, cwd: fx.repo, is_interrupt: false });
  return runHookCli(['post-tool-use-failure'], { input, cwd: fx.repo, env: fx.env });
}

test('AC9.1: command not found for ct-test-run turns routing off and prints the one line', async () => {
  for (const [shell, error] of Object.entries(NOT_FOUND_ERRORS)) {
    const fx = notFoundFixture();
    fs.writeFileSync(fx.file, JSON.stringify({ v: 1, routing: 'on', declaredWords: {} }));
    const res = await failEvent(fx, error);
    assert.strictEqual(res.code, 0, shell);
    assert.deepStrictEqual(JSON.parse(res.stdout), { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: failure.NOT_FOUND_LINE } }, shell);
    assert.strictEqual(readSession(NOT_FOUND_SID, fx.env).routing, 'off', shell);
    assert.strictEqual(readSession(NOT_FOUND_SID, fx.env).reason, 'not-found', shell);
    const again = await failEvent(fx, error);
    assert.strictEqual(again.stdout, '', `${shell}: a second identical failure prints nothing`);
    assert.strictEqual(readSession(NOT_FOUND_SID, fx.env).routing, 'off', shell);
  }
});

test('AC9.2: the next declared test call in that session is left and reported routing-off', async () => {
  const fx = notFoundFixture();
  fs.writeFileSync(fx.file, JSON.stringify({ v: 1, routing: 'on', declaredWords: {} }));
  await failEvent(fx, NOT_FOUND_ERRORS.bash);
  const root = scratchDir('ct-6630-nf-root-', { realpath: true });
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(path.join(root, '.claude-tweaks'));
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({
    checks: { tests: { unit: 'npm test' } }, rules: [{ match: '**', suites: ['unit'], static: true }],
    testRuns: { commands: [{ run: 'npm test' }], files: ['tests/**/*.test.js'] },
  }));
  const payload = { tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: root, session_id: NOT_FOUND_SID, permission_mode: 'default' };
  const out = decide(payload, { env: fx.env, session: readSession(NOT_FOUND_SID, fx.env) });
  assert.strictEqual(out.action, 'leave');
  assert.strictEqual(out.reason, 'routing-off');
});

test('a failing command that only quotes the not-found text leaves routing on', async () => {
  const fx = notFoundFixture();
  fs.writeFileSync(fx.file, JSON.stringify({ v: 1, routing: 'on', declaredWords: {} }));
  const input = JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'node --test x' }, error: NOT_FOUND_ERRORS.bash, session_id: NOT_FOUND_SID, cwd: fx.repo, is_interrupt: false });
  const res = await runHookCli(['post-tool-use-failure'], { input, cwd: fx.repo, env: fx.env });
  assert.strictEqual(res.stdout, '');
  assert.strictEqual(readSession(NOT_FOUND_SID, fx.env).routing, 'on');
});

test('#6630: only a ct-test-run at a command position counts, a cd-prefixed routed line included', async () => {
  const failWith = (fx, command) => runHookCli(['post-tool-use-failure'], {
    input: JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command }, error: NOT_FOUND_ERRORS.bash, session_id: NOT_FOUND_SID, cwd: fx.repo, is_interrupt: false }),
    cwd: fx.repo, env: fx.env,
  });
  for (const command of ['grep -r ct-test-run x', "echo 'x ct-test-run -- y'"]) {
    const fx = notFoundFixture();
    fs.writeFileSync(fx.file, JSON.stringify({ v: 1, routing: 'on', declaredWords: {} }));
    const res = await failWith(fx, command);
    assert.strictEqual(res.stdout, '', command);
    assert.strictEqual(readSession(NOT_FOUND_SID, fx.env).routing, 'on', command);
  }
  const fx = notFoundFixture();
  fs.writeFileSync(fx.file, JSON.stringify({ v: 1, routing: 'on', declaredWords: {} }));
  const res = await failWith(fx, 'cd sub && ct-test-run -- npm test');
  assert.deepStrictEqual(JSON.parse(res.stdout), { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: failure.NOT_FOUND_LINE } });
  assert.strictEqual(readSession(NOT_FOUND_SID, fx.env).routing, 'off');
});

test('a first not-found failure with no session file writes the v: 1 shape', async () => {
  const fx = notFoundFixture();
  await failEvent(fx, NOT_FOUND_ERRORS.bash);
  assert.deepStrictEqual(readSession(NOT_FOUND_SID, fx.env), { v: 1, routing: 'off', reason: 'not-found' });
});

test('an ordinary failure leaves routing on and prints nothing', async () => {
  const fx = notFoundFixture();
  fs.writeFileSync(fx.file, JSON.stringify({ v: 1, routing: 'on', declaredWords: {} }));
  for (const error of ['Exit code 1\nnpm ERR! test failed', 'Exit code 127\nbash: other-tool: command not found']) {
    const res = await failEvent(fx, error);
    assert.strictEqual(res.stdout, '', error);
  }
  assert.strictEqual(readSession(NOT_FOUND_SID, fx.env).routing, 'on');
});
