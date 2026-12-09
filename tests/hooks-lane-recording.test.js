'use strict';
// The machine lane's hook handler through the dispatcher (#6858): hooks.js's pre-tool-use event, in-process.
// The matcher's own cases are in tests/bin-lib/hooks/lane.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { runHookCli, hookEnv } = require('./helpers/hook-event');
const { fixtureHomeEnv } = require('./helpers/fixture-home');
const { writeMode } = require('../plugin/bin/lib/lane/mode');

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
