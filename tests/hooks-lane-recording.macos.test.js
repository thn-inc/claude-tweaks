'use strict';
// The machine lane end to end on macOS (#6858): a slow call nominates its command, the next call of it
// is followed by a real detached watcher, and the lane log gets one run line with the measured CPU.
// Real processes only: the hooks run as `node plugin/bin/hooks.js <event>`, the session is a stand-in
// node process, and every process this test starts is stopped by the PID it captured (the watcher by
// removing its call marker, which ends its search).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { scratchDir } = require('./helpers/tmp-dir');
const { hookEnv, HOOKS } = require('./helpers/hook-event');
const { gitRepo } = require('./helpers/git-fixtures');
const { writeMode } = require('../plugin/bin/lib/lane/mode');
const { readLines } = require('../plugin/bin/lib/lane/log');
const { commandsOf } = require('../plugin/bin/lib/lane/names');
const { repositoryOf } = require('../plugin/bin/lib/lane/paths');

const CALL = 'node burn.js';
const DAY_MS = 86400000;
// 6 s of CPU time, not wall time, so a loaded machine lengthens the call instead of starving the figure.
const BURN = 'const t0 = process.cpuUsage(); for (;;) { const u = process.cpuUsage(t0); if ((u.user + u.system) / 1000 >= 6000) break; }\n';
// The stand-in session: waits for the go-file, then runs the call's shell as its child and waits for it.
// The shell's command line holds eval '<call>' <, the form the watcher looks for.
const SESSION = [
  "const fs = require('fs'); const { spawn } = require('child_process');",
  'const [go, cwd, call] = process.argv.slice(1);',
  'const timer = setInterval(() => {',
  '  if (!fs.existsSync(go)) return;',
  '  clearInterval(timer);',
  "  const sh = spawn('bash', ['-c', \"eval '\" + call + \"' < /dev/null\"], { cwd, stdio: 'ignore' });",
  "  sh.on('exit', () => process.exit(0));",
  '}, 50);',
].join('\n');

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const runLines = (laneHome) => {
  return readLines(laneHome, { from: day(Date.now() - DAY_MS), to: day(Date.now() + DAY_MS) }).filter((l) => l.event === 'run');
};

test('AC10: a measured call end to end', { skip: process.platform !== 'darwin' && 'macOS only' }, async () => {
  const cwd = gitRepo();
  fs.writeFileSync(path.join(cwd, 'burn.js'), BURN);
  const laneHome = path.join(scratchDir('ct-lane-e2e-home-'), 'lane');
  const laneTmp = scratchDir('ct-lane-e2e-tmp-');
  const go = path.join(scratchDir('ct-lane-e2e-go-'), 'go');
  writeMode(laneHome, 'recording', Date.now(), { machine: 'e2e', previous: 'off' });
  const base = hookEnv({ CT_LANE_HOME: laneHome, CT_LANE_TMP: laneTmp, HOME: laneHome, CI: '', CLAUDE_CODE_REMOTE: '' });
  const payload = (extra) => JSON.stringify({ tool_name: 'Bash', tool_input: { command: CALL }, cwd, session_id: 's-e2e', tool_use_id: 'toolu_e2e', ...extra });
  const hook = (event, input, env) => spawnSync(process.execPath, [HOOKS, event], { cwd, env, input, encoding: 'utf8', timeout: 20000 });

  let session = null;
  try {
    // 1. A call that ran 6 s nominates its command.
    const post = hook('post-tool-use', payload({ tool_response: {}, duration_ms: 6000 }), base);
    assert.strictEqual(post.status, 0, post.stderr);

    // 2. The stand-in session, its pid the CLAUDE_PID the hook reads.
    session = spawn(process.execPath, ['-e', SESSION, go, cwd, CALL], { cwd, stdio: 'ignore' });
    assert.ok(session.pid > 0);

    // 3. The next call of it: the real pre-tool-use hook starts the real watcher; then the shell runs.
    const pre = hook('pre-tool-use', payload({}), { ...base, CLAUDE_PID: String(session.pid) });
    assert.strictEqual(pre.status, 0, pre.stderr);
    fs.writeFileSync(go, 'go');

    // 4. The watcher appends one run line when the shell exits.
    const names = commandsOf(CALL, { cwd, worktreeRoot: repositoryOf(cwd).worktreeRoot }).map((c) => c.name);
    let runs = [];
    // Up to 480 polls 250 ms apart (about 120 s): a poll count, not a clock, so load only lengthens the wait.
    for (let polls = 0; polls < 480; polls++) {
      runs = runLines(laneHome);
      if (runs.length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    // A later duplicate line would land within a second of the first: wait for it, then count.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    runs = runLines(laneHome);
    assert.strictEqual(runs.length, 1, 'one run line');
    assert.strictEqual(runs[0].ended, 'done');
    assert.deepStrictEqual(runs[0].commands, names);
    assert.ok(runs[0].cpuMs >= 4000, 'run line ' + JSON.stringify(runs[0]));
  } finally {
    if (session && session.pid) { try { process.kill(session.pid); } catch { /* already gone */ } }
    // Ends a watcher that is still searching: its search stops when the call's marker is gone.
    try { fs.unlinkSync(path.join(laneTmp, 'calls', 'toolu_e2e')); } catch { /* already gone */ }
  }
});
