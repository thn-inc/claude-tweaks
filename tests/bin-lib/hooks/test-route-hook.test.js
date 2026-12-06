// tests/bin-lib/hooks/test-route-hook.test.js — #6630: the test-route decision wired into the Bash
// PreToolUse handler. Each case runs the hook event in process through runHookCli against a fixture
// checkout (a `.git` folder, a verify declaration naming `npm test`), with TMPDIR and HOME inside the
// fixture, and reads back the output, the session file and the cost log.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { runHookCli, hookEnv } = require('../../helpers/hook-event');
const { mainAndWorktree } = require('../../helpers/pre-tool-use');
const pre = require('../../../plugin/bin/lib/hooks/pre-tool-use');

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
  fs.mkdirSync(tmp);
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(pluginRoot, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '9.9.9' }));
  return { base, root, tmp, home, pluginRoot, env: hookEnv({ TMPDIR: tmp, TEMP: tmp, HOME: home, CLAUDE_PLUGIN_ROOT: pluginRoot }) };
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

// Every cost-log line under the checkout's `.git`.
function readLines(root) {
  const dir = path.join(root, '.git', 'claude-tweaks-test-costs');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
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
    assert.equal(out.code, 0);
    assert.ok(out.stdout === '' || JSON.parse(out.stdout) !== undefined);
  }
});

test('a load fault in test-route costs only routing', () => {
  const { main } = mainAndWorktree();
  fs.mkdirSync(path.join(main, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(main, '.claude-tweaks', 'policy.yml'), 'worktree-always: true\n');
  const fx = fixture();
  const routeBash = () => { throw new Error('boom'); };
  const deny = pre.run({
    env: fx.env,
    input: { tool_name: 'Write', tool_input: { file_path: path.join(main, 'a.txt'), content: 'x' }, cwd: main },
    runDir: null, runState: null, cwd: main,
  }, { testRoute: { routeBash } });
  assert.equal(deny.json.hookSpecificOutput.permissionDecision, 'deny');
  const bash = pre.run({ env: fx.env, input: payload(fx.root, 'npm test'), runDir: null, runState: null, cwd: fx.root }, { testRoute: { routeBash } });
  assert.deepEqual(bash, {});
});
