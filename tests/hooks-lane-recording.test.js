'use strict';
// The machine lane's hook handler through the dispatcher (#6858): hooks.js's pre-tool-use event, in-process.
// The matcher's own cases are in tests/bin-lib/hooks/lane.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { runHookCli, hookEnv } = require('./helpers/hook-event');
const { fixtureHomeEnv } = require('./helpers/fixture-home');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { writeMode } = require('../plugin/bin/lib/lane/mode');
const { repositoryOf, tableFile } = require('../plugin/bin/lib/lane/paths');
const preToolUseHook = require('../plugin/bin/lib/hooks/pre-tool-use');

const preToolUse = (cwd, env, command) => runHookCli(['pre-tool-use'], {
  cwd, env,
  input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd, session_id: 's1' }),
});

test('AC8: the mode change is denied in every mode, exit 0', async () => {
  const cwd = scratchDir('ct-lane-cwd-');
  for (const mode of ['off', 'recording', 'holding']) {
    const laneHome = path.join(scratchDir('ct-lane-home-'), 'lane');
    writeMode(laneHome, mode, Date.now(), { machine: 'x', previous: 'off' });
    const env = hookEnv({ ...fixtureHomeEnv(cwd, {}), CT_LANE_HOME: laneHome });

    const denied = await preToolUse(cwd, env, 'ct-lane mode holding');
    assert.strictEqual(denied.code, 0, mode);
    const out = JSON.parse(denied.stdout);
    assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny', mode);
    assert.ok(out.hookSpecificOutput.permissionDecisionReason.endsWith('! ct-lane mode holding'), mode);

    const allowed = await preToolUse(cwd, env, 'ct-lane state');
    assert.strictEqual(allowed.code, 0, mode);
    assert.ok(!allowed.stdout.includes('permissionDecision'), `${mode}: ${allowed.stdout}`);
  }
});

// ---- the lane on the full path (Task 6) ----

const bashCtx = (command, extra = {}) => ({
  input: { tool_name: 'Bash', tool_input: { command }, cwd: '/tmp', session_id: 's1', tool_use_id: 'toolu_01' },
  cwd: '/tmp', env: hookEnv({}), homeDir: () => '/tmp', ...extra,
});

test('AC16: pre-tool-use hands the routed text as finalCommand', () => {
  const seen = [];
  const lane = { beforeCall: (ctx) => { seen.push(ctx.finalCommand); } };
  const testRoute = { routeBash: () => ({ action: 'route', command: 'ct-test-run -- npm test' }) };
  const out = preToolUseHook.run(bashCtx('npm test'), { lane, testRoute });
  assert.deepStrictEqual(seen, ['ct-test-run -- npm test']);
  assert.strictEqual(out.json.hookSpecificOutput.updatedInput.command, 'ct-test-run -- npm test');
});

test('pre-tool-use hands the typed text as finalCommand when nothing rewrote it', () => {
  const seen = [];
  const lane = { beforeCall: (ctx) => { seen.push(ctx.finalCommand); } };
  preToolUseHook.run(bashCtx('echo hi'), { lane, testRoute: { routeBash: () => null } });
  assert.deepStrictEqual(seen, ['echo hi']);
});

test('a denied call never reaches beforeCall', () => {
  const seen = [];
  const lane = { beforeCall: () => { seen.push(1); } };
  const testRoute = { routeBash: () => ({ action: 'refuse', message: 'no' }) };
  const out = preToolUseHook.run(bashCtx('npm test'), { lane, testRoute });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.deepStrictEqual(seen, []);
});

test('a lane fault never breaks the call', () => {
  const lane = { beforeCall: () => { throw new Error('boom'); } };
  const out = preToolUseHook.run(bashCtx('echo hi'), { lane, testRoute: { routeBash: () => null } });
  assert.ok(!JSON.stringify(out).includes('deny'));
});

// A recording-mode lane home, a git repository to run in, and the repository's table file path.
function laneRepo() {
  const cwd = fs.realpathSync(scratchDir('ct-lane-repo-'));
  execFileSync('git', ['init', '-q', cwd]);
  const laneHome = path.join(scratchDir('ct-lane-home-'), 'lane');
  writeMode(laneHome, 'recording', Date.now(), { machine: 'x', previous: 'off' });
  const env = hookEnv({ ...fixtureHomeEnv(cwd, {}), CT_LANE_HOME: laneHome, CT_LANE_TMP: path.join(scratchDir('ct-lane-tmp-'), 'lane') });
  const rowsOf = () => {
    const file = tableFile(laneHome, repositoryOf(cwd).key);
    return fs.existsSync(file) ? Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).rows || {}) : [];
  };
  return { cwd, env, rowsOf };
}

const REFUSAL = (wt) => `This session is isolated in the worktree ${wt}, but this command runs sed with a value computed at runtime (the variable d) where an option may stand in a plain command, so what it runs cannot be shown not to be git. Refusing to run it — a worktree-isolated session's git operations must target its own worktree. Run the plain command from ${wt}.`;

test('AC7: a failed 6 s call nominates; the refusal logging is unchanged', async () => {
  const { cwd, env, rowsOf } = laneRepo();
  assert.deepStrictEqual(rowsOf(), []);
  const res = await runHookCli(['post-tool-use-failure'], {
    cwd, env,
    input: JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'pnpm build' }, error: REFUSAL(cwd), duration_ms: 6000, cwd, session_id: 's1', tool_use_id: 'toolu_01', is_interrupt: false }),
  });
  assert.strictEqual(res.code, 0);
  assert.strictEqual(rowsOf().length, 1);
});

test('post-tool-use full path nominates once', async () => {
  const { cwd, env, rowsOf } = laneRepo();
  assert.deepStrictEqual(rowsOf(), []);
  const res = await runHookCli(['post-tool-use'], {
    cwd, env,
    input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git status' }, tool_response: {}, duration_ms: 6000, cwd, session_id: 's1', tool_use_id: 'toolu_02' }),
  });
  assert.strictEqual(res.code, 0);
  assert.strictEqual(rowsOf().length, 1);
});
