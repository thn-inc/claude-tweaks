'use strict';
// #6631: the session that creates the day's not-routed notice file prints one line; later sessions that day print nothing.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { runHookCli, hookEnv } = require('./helpers/hook-event');
const { gitRepo } = require('./helpers/git-fixtures');
const { fixtureHomeEnv } = require('./helpers/fixture-home');
const { appendRunLine, LOG_DIR } = require('../plugin/bin/lib/test-cost/log');
const notice = require('../plugin/bin/lib/test-cost/notice');

// A fixed clock: a real one could cross a UTC midnight between two session starts and create a second day file.
const FIXED = new Date('2026-12-05T12:00:00.000Z');

const payload = (cwd) => JSON.stringify({ session_id: 'sess-6631', cwd, source: 'startup' });

function fakeSpawn() {
  return { spawn: () => ({ on() {}, unref() {} }) };
}

function fixture() {
  const repo = gitRepo();
  fs.mkdirSync(path.join(repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude-tweaks', 'reconcile-background-status.json'), JSON.stringify({ completedAt: 1, surfaced: true, summary: {} }));
  const home = scratchDir('ct-6631-home-');
  return { repo, env: fixtureHomeEnv(home, hookEnv()) };
}

function unrouted(repo, spellings) {
  const commonDir = path.join(repo, '.git');
  for (const spelling of spellings) {
    appendRunLine(commonDir, { tool: 'hook', event: 'unrouted', reason: 'not-declared', spelling }, { worktree: repo, now: () => FIXED.getTime() });
  }
  return commonDir;
}

async function start(repo, env) {
  const res = await runHookCli(['session-start'], { input: payload(repo), cwd: repo, env, deps: { ...fakeSpawn(), now: () => FIXED } });
  assert.strictEqual(res.code, 0);
  return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
}

test('AC9.1: the session that creates the day\'s file prints the not-routed line with at most three spellings', async () => {
  const { repo, env } = fixture();
  unrouted(repo, ['pytest -q', 'pytest -q', 'cargo test', 'go test ./...', 'make check']);
  const context = await start(repo, env);
  const line = context.split('\n').find((l) => l.startsWith('claude-tweaks: test commands were typed'));
  assert.ok(line, context);
  assert.strictEqual(
    line,
    "claude-tweaks: test commands were typed that this repository's declaration does not cover (last 14 days: 5 call(s); e.g. pytest -q; cargo test; go test ./...). Relay this once in your first reply; do not act on it.",
  );
});

test('AC9.2: a second session start the same day prints nothing about it', async () => {
  const { repo, env } = fixture();
  unrouted(repo, ['pytest -q']);
  assert.match(await start(repo, env), /test commands were typed/);
  assert.doesNotMatch(await start(repo, env), /test commands were typed/);
});

test('no unrouted lines: nothing printed', async () => {
  const { repo, env } = fixture();
  assert.doesNotMatch(await start(repo, env), /test commands were typed/);
  assert.ok(fs.existsSync(path.join(repo, '.git', LOG_DIR, 'notice-2026-12-05.json')), 'the day file is still created, named by the injected clock');
});

test('a notice-module throw leaves the other session-start output intact', async () => {
  const { repo, env } = fixture();
  unrouted(repo, ['pytest -q']);
  const real = notice.ensureDayNotice;
  notice.ensureDayNotice = () => { throw new Error('boom'); };
  try {
    const context = await start(repo, env);
    assert.match(context, /Interaction style/);
    assert.doesNotMatch(context, /test commands were typed/);
  } finally {
    notice.ensureDayNotice = real;
  }
});
