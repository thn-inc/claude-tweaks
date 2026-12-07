'use strict';
// The GitHub read gate through the real `hooks.js pre-tool-use` entry (#6727): a typed `gh` read asks
// the machine's agent at the socket under the event env's XDG_CONFIG_HOME, and the hook acts on the
// answer (deny on a budget refusal, allow on everything else, a notice on a slowed answer). The agent
// runs in its own process (startAgentProcess): the hook's ask is a spawnSync that blocks this process,
// so an in-process server could not answer it. Asks, answers and reports come from the wire fixture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runHookCli, hookEnv, HOOKS } = require('./helpers/hook-event');
const { spawnCli } = require('./helpers/run-cli');
const { startAgentProcess, tempDir, socketDirReason, WIN32_SOCKET_REACH } = require('./helpers/agent-socket');
const { wireFixture } = require('./helpers/gh-cache');
const { scratchDir } = require('./helpers/tmp-dir');
const { initRepo, fixtureGit, cleanGitEnv } = require('./helpers/git-fixtures');

const wire = wireFixture();
const SKIP = (process.platform === 'win32' && !WIN32_SOCKET_REACH) || socketDirReason();
const SESSION = wire.readAsk.session;

const WIDGETS = scratchDir('ct-ghgate-hook-', { realpath: true });
initRepo(WIDGETS, { env: cleanGitEnv() });
fixtureGit(['-C', WIDGETS, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git'], { env: cleanGitEnv() });
const ISSUE_5 = 'https://api.github.com/repos/acme/widgets/issues/5';

// The event env: the runner's with the agent's XDG_CONFIG_HOME, and without CT_GITHUB_GATE (the runner
// sets it off for every file) or the shell's GH_REPO/GH_HOST (they would decide the repository).
function gateEnv(agent) {
  const env = hookEnv(agent.env);
  delete env.CT_GITHUB_GATE;
  delete env.GH_REPO;
  delete env.GH_HOST;
  return env;
}

const payload = (command) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: SESSION, cwd: WIDGETS });

// Each call gets its own temp dir: a gh pr checks writes the hint's count file there (#6729), so the run leaves
// nothing in the runner's TMPDIR and no call counts toward another's hint.
async function hook(agent, command, extraEnv = {}) {
  const tmp = scratchDir('ct-ghgate-hook-tmp-', { realpath: true });
  const res = await runHookCli(['pre-tool-use'], { input: payload(command), cwd: WIDGETS, env: { ...gateEnv(agent), TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...extraEnv } });
  return { code: res.code, json: res.stdout.trim() ? JSON.parse(res.stdout) : {} };
}

const decision = (json) => (json.hookSpecificOutput ? json.hookSpecificOutput.permissionDecision : undefined);

// The agent process records a message as a stdout line that can land after the hook returned, and the
// detached report child outlives the hook: wait for `n` entries in agent[key], bounded by `ms`.
async function settle(agent, key, n, ms = 3000) {
  for (let waited = 0; waited < ms && agent[key].length < n; waited += 20) await new Promise((r) => setTimeout(r, 20));
}

const expectedAsk = { ...wire.readAsk, url: ISSUE_5, api: 'graphql', origin: 'typed', fresh: false, session: SESSION, detail: 'issue view' };

test('AC15.1: readAnswerRefused denies gh issue view 5 with the answer text as the reason', { skip: SKIP, timeout: 30000 }, async (t) => {
  const agent = await startAgentProcess({ dir: tempDir(), verdict: { ack: true, answer: wire.readAnswerRefused } });
  t.after(() => agent.close());
  const { code, json } = await hook(agent, 'gh issue view 5');
  assert.equal(code, 0);
  assert.equal(decision(json), 'deny');
  assert.equal(json.hookSpecificOutput.permissionDecisionReason, wire.readAnswerRefused.text);
  await settle(agent, 'asks', 1);
  assert.deepEqual(agent.asks, [expectedAsk]);
});

const WAIT = (target) => 'use the wait: node "/p/root/bin/wait-for.js" ' + target + ' waits for CI without polling GitHub';
const PR_5 = 'https://api.github.com/repos/acme/widgets/pulls/5';

test('AC12.1 AC12.2 AC12.5: readAnswerWatchRefused denies gh pr checks 5 --watch, --watch=true and gh run watch 77; the ask carries watch true', { skip: SKIP, timeout: 30000 }, async (t) => {
  for (const [command, target, ask] of [
    ['gh pr checks 5 --watch', 'ci --pr 5', { url: PR_5, api: 'graphql', detail: 'pr checks' }],
    ['gh pr checks 5 --watch=true', 'ci --pr 5', { url: PR_5, api: 'graphql', detail: 'pr checks' }],
    ['gh run watch 77', 'ci --run 77', { url: 'https://api.github.com/repos/acme/widgets/actions/runs/77', api: 'rest', detail: 'run watch' }],
    ['gh run watch 5 -R acme/widgets', 'ci --run 5 --repo acme/widgets', { url: 'https://api.github.com/repos/acme/widgets/actions/runs/5', api: 'rest', detail: 'run watch' }],
  ]) {
    const agent = await startAgentProcess({ dir: tempDir(), verdict: { ack: true, answer: wire.readAnswerWatchRefused } });
    t.after(() => agent.close());
    const { code, json } = await hook(agent, command, { CLAUDE_PLUGIN_ROOT: '/p/root' });
    assert.equal(code, 0);
    assert.equal(decision(json), 'deny', command);
    assert.equal(json.hookSpecificOutput.permissionDecisionReason, WAIT(target), command);
    assert.ok(json.hookSpecificOutput.permissionDecisionReason.includes(`wait-for.js" ${target}`));
    await settle(agent, 'asks', 1);
    assert.deepEqual(agent.asks, [{ ...wire.readAskWatch, ...ask }], command);
  }
});

test('AC12.3 AC12.5: gh pr checks 5 runs under readAnswerWatchRefused and its ask has no watch key', { skip: SKIP, timeout: 30000 }, async (t) => {
  const agent = await startAgentProcess({ dir: tempDir(), verdict: { ack: true, answer: wire.readAnswerWatchRefused } });
  t.after(() => agent.close());
  const { code, json } = await hook(agent, 'gh pr checks 5', { CLAUDE_PLUGIN_ROOT: '/p/root' });
  assert.equal(code, 0);
  assert.notEqual(decision(json), 'deny');
  assert.equal(json.hookSpecificOutput, undefined, 'the first gh pr checks carries no hint');
  await settle(agent, 'asks', 1);
  assert.deepEqual(agent.asks, [{ ...wire.readAsk, url: PR_5, api: 'graphql', origin: 'typed', fresh: false, session: SESSION, detail: 'pr checks' }]);
});

test('AC12.4: a go_ahead answer and a never-acknowledging agent let the watch commands run', { skip: SKIP, timeout: 30000 }, async (t) => {
  for (const verdict of [{ ack: true, answer: wire.readAnswerGoAhead }, 'silent']) {
    for (const command of ['gh pr checks 5 --watch', 'gh run watch 77']) {
      const agent = await startAgentProcess({ dir: tempDir(), verdict });
      t.after(() => agent.close());
      const { code, json } = await hook(agent, command, { CLAUDE_PLUGIN_ROOT: '/p/root' });
      assert.equal(code, 0);
      assert.notEqual(decision(json), 'deny', `${command}: ${JSON.stringify(verdict)}`);
      await settle(agent, 'asks', 1);
      assert.equal(agent.asks.length, 1, 'the hook asked the agent');
      assert.equal(agent.asks[0].watch, true);
    }
  }
});

// The thrown-transport case is in-process (tests/bin-lib/hooks/gh-read-gate.test.js): over the wire,
// an unreadable line reaches the hook as NO_ANSWER.
test('AC15.3: an unreadable answer from the agent allows the command', { skip: SKIP, timeout: 30000 }, async (t) => {
  const agent = await startAgentProcess({ dir: tempDir(), verdict: 'garbage' });
  t.after(() => agent.close());
  const { code, json } = await hook(agent, 'gh issue view 5');
  assert.equal(code, 0);
  assert.notEqual(decision(json), 'deny');
  await settle(agent, 'asks', 1);
  assert.equal(agent.asks.length, 1, 'the hook asked the agent');
});

test('AC15.4: a never-acknowledging agent allows once 200 ms passed and one directReadReport is sent', { skip: SKIP, timeout: 30000 }, async (t) => {
  const agent = await startAgentProcess({ dir: tempDir(), verdict: 'silent' });
  t.after(() => agent.close());
  const { code, json } = await hook(agent, 'gh issue view 5');
  assert.equal(code, 0);
  assert.notEqual(decision(json), 'deny');
  await settle(agent, 'reports', 1);
  assert.equal(agent.reports.length, 1, 'the detached child sent one report');
  assert.deepEqual(Object.keys(agent.reports[0]).sort(), Object.keys(wire.directReadReport).sort());
  assert.deepEqual(agent.reports[0], { ...wire.directReadReport, url: ISSUE_5, api: 'graphql', session: SESSION });
});

// real process: the subject is the hook process's own exit. hooks.js ends every event with
// process.exit, and the report goes to a detached child over a stdin pipe; only a real `node hooks.js`
// exits right after reportDetached returns, so only it shows the report survives that exit.
test('AC15.4 (real process): the directReadReport survives the hook process exiting', { skip: SKIP, timeout: 30000 }, async (t) => {
  const agent = await startAgentProcess({ dir: tempDir(), verdict: 'silent' });
  t.after(() => agent.close());
  const res = spawnCli(HOOKS, ['pre-tool-use'], { cwd: WIDGETS, env: gateEnv(agent), stdin: payload('gh issue view 5') });
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /"deny"/);
  await settle(agent, 'reports', 1);
  assert.equal(agent.reports.length, 1, 'the report reached the agent after the hook process exited');
  assert.deepEqual(agent.reports[0], { ...wire.directReadReport, url: ISSUE_5, api: 'graphql', session: SESSION });
});

test('a slowed answer allows the command and shows its notice in systemMessage', { skip: SKIP, timeout: 30000 }, async (t) => {
  const agent = await startAgentProcess({ dir: tempDir(), verdict: { ack: true, answer: { ...wire.readAnswerGoAheadSlowed, delayMs: 1 } } });
  t.after(() => agent.close());
  const { code, json } = await hook(agent, 'gh issue view 5');
  assert.equal(code, 0);
  assert.notEqual(decision(json), 'deny');
  assert.equal(json.systemMessage, wire.readAnswerGoAheadSlowed.notice);
});
