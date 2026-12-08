// tests/bin-lib/hooks/test-route-hook.test.js — #6630: the test-route decision wired into the Bash
// PreToolUse handler. Cases run the hook event in process through runHookCli against a fixture
// checkout (a `.git` folder, a verify declaration naming `npm test`), with TMPDIR and HOME inside the
// fixture, and read back the output, the session file and the cost log. Three cases call
// `pre.run(ctx, { testRoute })` directly instead: runHookCli's deps never reach the handler's own
// `deps` (hooks.js calls `mod.run(ctx)` with one argument), so a stubbed decide or a throwing
// routeBash can only be injected in process through that call.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { runHookCli, hookEnv } = require('../../helpers/hook-event');
const { mainAndWorktree } = require('../../helpers/pre-tool-use');
const pre = require('../../../plugin/bin/lib/hooks/pre-tool-use');
const costLog = require('../../../plugin/bin/lib/test-cost/log');

const DECL = {
  checks: { tests: { unit: 'npm test' } },
  rules: [{ match: '**', suites: ['unit'], static: true }],
  testRuns: { commands: [{ run: 'npm test' }], files: ['tests/**/*.test.js'], ignore: [] },
};

function writeDecl(root) {
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify(DECL));
}

function fixture() {
  const base = scratchDir('ct-test-route-hook-', { realpath: true });
  const root = path.join(base, 'repo');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  writeDecl(root);
  const tmp = path.join(base, 'tmp');
  const home = path.join(base, 'home');
  const pluginRoot = path.join(base, 'plugin');
  // An empty fixture CLAUDE_CONFIG_DIR, so holdsRule never reads the developer's own user settings.
  const config = path.join(base, 'claude-config');
  fs.mkdirSync(tmp);
  fs.mkdirSync(home);
  fs.mkdirSync(config);
  fs.mkdirSync(path.join(pluginRoot, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '9.9.9' }));
  return { base, root, tmp, home, pluginRoot, env: hookEnv({ TMPDIR: tmp, TEMP: tmp, HOME: home, CLAUDE_PLUGIN_ROOT: pluginRoot, CLAUDE_CONFIG_DIR: config }) };
}

function payload(cwd, command, extra = {}) {
  return {
    tool_name: 'Bash', tool_input: { command, description: 'd', timeout: 5000 }, cwd, session_id: 's1', permission_mode: 'default', ...extra,
  };
}

async function hook(fx, p, cwd = fx.root) {
  const res = await runHookCli(['pre-tool-use'], { input: typeof p === 'string' ? p : JSON.stringify(p), cwd, env: fx.env });
  return { code: res.code, stdout: res.stdout, json: res.stdout.trim() ? JSON.parse(res.stdout) : null };
}

// Every cost-log line under the checkout's `.git`, through the log's own reader.
function readLines(root) {
  return costLog.readLines(path.join(root, '.git'), { from: '1970-01-01', to: '9999-12-31' });
}

test('AC1.1 end to end: the hook prints updatedInput with every other field kept and no permissionDecision', async () => {
  const fx = fixture();
  const out = await hook(fx, payload(fx.root, 'npm test tests/a.test.js'));
  assert.equal(out.code, 0);
  assert.deepEqual(out.json.hookSpecificOutput, {
    hookEventName: 'PreToolUse',
    updatedInput: { command: 'ct-test-run -- npm test tests/a.test.js', description: 'd', timeout: 5000 },
  });
  assert.deepEqual(readLines(fx.root), []);
});

test('AC9 end to end: after a not-found failure the next declared call is left as typed and logged unrouted routing-off', async () => {
  const fx = fixture();
  const fail = JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'ct-test-run -- npm test' }, error: 'bash: ct-test-run: command not found', session_id: 's1', cwd: fx.root });
  const failed = await runHookCli(['post-tool-use-failure'], { input: fail, cwd: fx.root, env: fx.env });
  assert.equal(failed.code, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(fx.tmp, 'claude-tweaks-test-route-s1.json'), 'utf8')).routing, 'off');
  const out = await hook(fx, payload(fx.root, 'npm test tests/a.test.js'));
  assert.ok(!out.json || !out.json.hookSpecificOutput || !out.json.hookSpecificOutput.updatedInput, 'left as typed');
  const lines = readLines(fx.root);
  assert.equal(lines.length, 1);
  assert.deepEqual(
    { tool: lines[0].tool, event: lines[0].event, reason: lines[0].reason, spelling: lines[0].spelling },
    { tool: 'hook', event: 'unrouted', reason: 'routing-off', spelling: 'npm test' },
  );
});

test('AC3.1 end to end: a bypass writes one bypass line', async () => {
  const fx = fixture();
  const out = await hook(fx, payload(fx.root, 'CT_TEST_RUN_DIRECT=1 npm test'));
  assert.ok(!out.json || !out.json.hookSpecificOutput || !out.json.hookSpecificOutput.updatedInput);
  const lines = readLines(fx.root);
  assert.equal(lines.length, 1);
  assert.deepEqual(
    { v: lines[0].v, tool: lines[0].tool, event: lines[0].event, reason: lines[0].reason, spelling: lines[0].spelling, worktree: lines[0].worktree },
    { v: 1, tool: 'hook', event: 'bypass', reason: 'bypass', spelling: 'npm test', worktree: fx.root },
  );
  assert.equal(typeof lines[0].at, 'string');
});

test('AC7.1 end to end: an unrouted line carries reason, spelling and worktree', async () => {
  const fx = fixture();
  const out = await hook(fx, payload(fx.root, 'npx vitest run'));
  assert.ok(!out.json || !out.json.hookSpecificOutput);
  const lines = readLines(fx.root);
  assert.equal(lines.length, 1);
  assert.deepEqual(
    { tool: lines[0].tool, event: lines[0].event, reason: lines[0].reason, spelling: lines[0].spelling, worktree: lines[0].worktree },
    { tool: 'hook', event: 'unrouted', reason: 'not-declared', spelling: 'npx vitest run', worktree: fx.root },
  );
});

test('a refusal is a deny with the message and one refused line', () => {
  const fx = fixture();
  const decide = () => ({ action: 'refuse', reason: 'wrapper', spelling: 'npm test', message: 'M', worktree: fx.root });
  const ctx = { env: fx.env, input: payload(fx.root, 'time npm test'), runDir: null, runState: null, cwd: fx.root };
  const out = pre.run(ctx, { testRoute: { decide } });
  assert.equal(out.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(out.json.hookSpecificOutput.permissionDecisionReason, 'M');
  const lines = readLines(fx.root);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].event, 'refused');
  assert.equal(lines[0].reason, 'wrapper');
});

test('a deny from another gate wins over a rewrite and logs nothing', async () => {
  const { main } = mainAndWorktree();
  const fx = fixture();
  writeDecl(main);
  fs.writeFileSync(path.join(main, '.claude-tweaks', 'policy.yml'), 'worktree-always: true\n');
  const out = await hook(fx, payload(main, 'npm test > out.txt'), main);
  const spec = out.json.hookSpecificOutput;
  assert.equal(spec.permissionDecision, 'deny');
  assert.equal(spec.updatedInput, undefined);
  assert.deepEqual(readLines(main), []);
});

test('routed call gets the guard rewrite too', async () => {
  const { wt } = mainAndWorktree();
  const fx = fixture();
  writeDecl(wt);
  const out = await hook(fx, payload(wt, `cd ${wt} && npm test`), wt);
  assert.equal(out.json.hookSpecificOutput.updatedInput.command, 'ct-test-run -- npm test');
});

test('the hook writes the session file when a session has none', async () => {
  const fx = fixture();
  await hook(fx, payload(fx.root, 'npm test'));
  const file = path.join(fx.tmp, 'claude-tweaks-test-route-s1.json');
  const session = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(session.routing, 'on');
  assert.equal(session.pluginRoot, fx.pluginRoot);
  assert.equal(session.build, '9.9.9');
  assert.deepEqual(session.declaredWords[fx.root].words, ['npm']);
});

test('AC10.2: the hook exits 0 on garbage stdin', async () => {
  const fx = fixture();
  for (const input of ['%%%', '{"tool_name":"Bash","tool_input":{"command":7}}']) {
    const out = await hook(fx, input);
    assert.equal(out.code, 0, input);
    // Garbage is never rewritten or decided on: no hookSpecificOutput at all, so no updatedInput and no
    // permissionDecision either.
    const spec = out.json ? out.json.hookSpecificOutput : undefined;
    assert.equal(spec, undefined, input);
    assert.equal(out.json ? out.json.updatedInput : undefined, undefined, input);
    assert.equal(out.json ? out.json.permissionDecision : undefined, undefined, input);
  }
});

// What a fault in routing costs: the guard normalizer's rewrite of the typed call, nothing else.
function guardOnly(fx, wt, deps) {
  const ctx = { env: fx.env, input: payload(wt, `cd ${wt} && npm test`), runDir: null, runState: null, cwd: wt };
  return pre.run(ctx, deps);
}

test('a routeBash that throws costs only routing: the guard rewrite still prints', () => {
  const { wt } = mainAndWorktree();
  const fx = fixture();
  writeDecl(wt);
  const out = guardOnly(fx, wt, { testRoute: { routeBash: () => { throw new Error('boom'); } } });
  assert.equal(out.json.hookSpecificOutput.updatedInput.command, 'npm test');
  assert.equal(out.json.hookSpecificOutput.permissionDecision, undefined);
});

test('a load fault in require("./test-route") costs only routing: the guard rewrite still prints', () => {
  const { wt } = mainAndWorktree();
  const fx = fixture();
  writeDecl(wt);
  const resolved = require.resolve('../../../plugin/bin/lib/hooks/test-route');
  const saved = require.cache[resolved];
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, children: [], paths: [], get exports() { throw new Error('load fault'); } };
  let out;
  try {
    out = guardOnly(fx, wt, {});
  } finally {
    require.cache[resolved] = saved;
  }
  assert.equal(out.json.hookSpecificOutput.updatedInput.command, 'npm test');
  assert.deepEqual(readLines(wt), []);
});

test('a refusal through the real decide is a deny with the real message and one refused line', async () => {
  const fx = fixture();
  const out = await hook(fx, payload(fx.root, 'timeout 60 npm test'));
  const spec = out.json.hookSpecificOutput;
  assert.equal(spec.permissionDecision, 'deny');
  assert.equal(spec.updatedInput, undefined);
  assert.match(spec.permissionDecisionReason, /declared test command `npm test`/);
  const lines = readLines(fx.root);
  assert.equal(lines.length, 1);
  assert.deepEqual(
    { tool: lines[0].tool, event: lines[0].event, reason: lines[0].reason, spelling: lines[0].spelling, worktree: lines[0].worktree },
    { tool: 'hook', event: 'refused', reason: 'wrapper', spelling: 'npm test', worktree: fx.root },
  );
});
