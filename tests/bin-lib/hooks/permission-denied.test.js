// tests/bin-lib/hooks/permission-denied.test.js — #6630: the PermissionDenied handler turns routing off
// for the session when auto mode denied a routed test run, and prints one line on the on -> off move.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const denied = require('../../../plugin/bin/lib/hooks/permission-denied');
const { readSession, writeSession, RULE } = require('../../../plugin/bin/lib/hooks/test-route');
const { turnRoutingOff } = require('../../../plugin/bin/lib/hooks/test-route-session');

const DECL = {
  checks: { tests: { unit: 'npm test' } },
  rules: [{ match: '**', suites: ['unit'], static: true }],
  testRuns: { commands: [{ run: 'npm test' }], files: ['tests/**/*.test.js'], ignore: [] },
};

function fixture() {
  const base = scratchDir('ct-permission-denied-', { realpath: true });
  const root = path.join(base, 'repo');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify(DECL));
  const tmp = path.join(base, 'tmp');
  const home = path.join(base, 'home');
  fs.mkdirSync(tmp);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  return { root, tmp, home, env: { TMPDIR: tmp, TEMP: tmp, HOME: home } };
}

function ctxFor(fx, input) {
  return {
    input: { hook_event_name: 'PermissionDenied', tool_name: 'Bash', cwd: fx.root, session_id: 's1', ...input },
    env: fx.env,
    homeDir: () => fx.home,
  };
}

const LINE = { exit: 0, json: { systemMessage: denied.DENIED_LINE, hookSpecificOutput: { hookEventName: 'PermissionDenied', retry: true } } };

test('a denial of a command holding ct-test-run -- turns routing off and prints the line', () => {
  const fx = fixture();
  writeSession('s1', fx.env, { v: 1, routing: 'on' });
  const out = denied.run(ctxFor(fx, { tool_input: { command: 'ct-test-run -- npm test' }, reason: 'too risky' }));
  assert.deepEqual(out, LINE);
  assert.equal(readSession('s1', fx.env).routing, 'off');
});

test('a denial whose decision is route does the same', () => {
  const fx = fixture();
  writeSession('s1', fx.env, { v: 1, routing: 'on' });
  const out = denied.run(ctxFor(fx, { tool_input: { command: 'npm test' } }), { decide: () => ({ action: 'route' }) });
  assert.deepEqual(out, LINE);
  assert.equal(readSession('s1', fx.env).routing, 'off');
});

test('P1: a denial of a command that is not routed leaves routing on and prints nothing', () => {
  const fx = fixture();
  writeSession('s1', fx.env, { v: 1, routing: 'on' });
  assert.deepEqual(denied.run(ctxFor(fx, { tool_input: { command: 'ls -la' } })), {});
  assert.deepEqual(denied.run(ctxFor(fx, { tool_input: { command: 'npm test' } }), { decide: () => ({ action: 'leave' }) }), {});
  assert.equal(readSession('s1', fx.env).routing, 'on');
});

test('#6630: only a ct-test-run -- at a command position counts as routed, a cd-prefixed line included', () => {
  const leave = { decide: () => ({ action: 'leave' }) };
  for (const command of ['grep -r ct-test-run x', "echo 'x ct-test-run -- y'", 'grep -r "ct-test-run -- " docs']) {
    const fx = fixture();
    writeSession('s1', fx.env, { v: 1, routing: 'on' });
    assert.deepEqual(denied.run(ctxFor(fx, { tool_input: { command } }), leave), {}, command);
    assert.equal(readSession('s1', fx.env).routing, 'on', command);
  }
  const fx = fixture();
  writeSession('s1', fx.env, { v: 1, routing: 'on' });
  assert.deepEqual(denied.run(ctxFor(fx, { tool_input: { command: 'cd sub && ct-test-run -- npm test' } }), leave), LINE);
  assert.equal(readSession('s1', fx.env).routing, 'off');
});

test('a denial with no permission_mode and the typed tool_input matches as routed', () => {
  const fx = fixture();
  fs.writeFileSync(path.join(fx.home, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: [RULE] } }));
  writeSession('s1', fx.env, { v: 1, routing: 'on' });
  const out = denied.run(ctxFor(fx, { tool_input: { command: 'npm test' } }));
  assert.deepEqual(out, LINE);
  assert.equal(readSession('s1', fx.env).routing, 'off');
});

test('a second denial prints nothing', () => {
  const fx = fixture();
  const ctx = ctxFor(fx, { tool_input: { command: 'ct-test-run -- npm test' } });
  assert.deepEqual(denied.run(ctx), LINE);
  assert.deepEqual(denied.run(ctx), {});
  assert.equal(readSession('s1', fx.env).routing, 'off');
});

test('a not-found failure that turns routing off between this handler\'s read and its write: only that one prints', () => {
  const fx = fixture();
  writeSession('s1', fx.env, { v: 1, routing: 'on' });
  // This handler read routing on; the failure handler's exclusive create of the off marker lands before it writes.
  const decide = () => {
    assert.equal(turnRoutingOff('s1', fx.env, { v: 1, reason: 'not-found' }), true);
    return { action: 'route' };
  };
  assert.deepEqual(denied.run(ctxFor(fx, { tool_input: { command: 'npm test' } }), { decide }), {});
  assert.equal(readSession('s1', fx.env).routing, 'off');
  assert.equal(readSession('s1', fx.env).reason, 'not-found');
});

test('no session file: the handler writes one with routing off', () => {
  const fx = fixture();
  assert.equal(readSession('s1', fx.env), null);
  assert.deepEqual(denied.run(ctxFor(fx, { tool_input: { command: 'ct-test-run -- npm test' } })), LINE);
  assert.equal(readSession('s1', fx.env).routing, 'off');
});

test('no session_id: nothing is written or printed', () => {
  const fx = fixture();
  const ctx = ctxFor(fx, { tool_input: { command: 'ct-test-run -- npm test' } });
  delete ctx.input.session_id;
  assert.deepEqual(denied.run(ctx), {});
  assert.deepEqual(fs.readdirSync(fx.tmp), []);
});

test('a non-Bash denial is ignored', () => {
  const fx = fixture();
  writeSession('s1', fx.env, { v: 1, routing: 'on' });
  assert.deepEqual(denied.run(ctxFor(fx, { tool_name: 'Edit', tool_input: { command: 'ct-test-run -- npm test' } })), {});
  assert.equal(readSession('s1', fx.env).routing, 'on');
});

test('deniedReason keeps the payload reason cut at 200 characters', () => {
  const fx = fixture();
  denied.run(ctxFor(fx, { tool_input: { command: 'ct-test-run -- npm test' }, reason: 'r'.repeat(500) }));
  assert.equal(readSession('s1', fx.env).deniedReason, 'r'.repeat(200));
});

test('garbage input returns {}', () => {
  const fx = fixture();
  assert.deepEqual(denied.run({ input: {}, env: fx.env }), {});
  // A decide that throws reaches the catch: nothing printed, routing untouched.
  writeSession('s1', fx.env, { v: 1, routing: 'on' });
  const boom = { decide: () => { throw new Error('boom'); } };
  assert.deepEqual(denied.run(ctxFor(fx, { tool_input: { command: 'npm test' } }), boom), {});
  assert.equal(readSession('s1', fx.env).routing, 'on');
});
