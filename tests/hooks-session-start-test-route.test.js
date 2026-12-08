'use strict';
// #6630: session start writes the per-session test-route file.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { runHookCli, hookEnv } = require('./helpers/hook-event');
const { gitRepo } = require('./helpers/git-fixtures');
const { fixtureHomeEnv } = require('./helpers/fixture-home');

const SID = 'sess-6630-start';
const payload = (cwd, source = 'startup') => JSON.stringify({ session_id: SID, cwd, source });

function fakeSpawn() {
  return { spawn: () => ({ on() {}, unref() {} }) };
}

function fixture(tmp) {
  const repo = gitRepo();
  fs.mkdirSync(path.join(repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude-tweaks', 'reconcile-background-status.json'), JSON.stringify({ completedAt: 1, surfaced: true, summary: {} }));
  const home = scratchDir('ct-6630-home-');
  const plugin = scratchDir('ct-6630-plugin-');
  fs.mkdirSync(path.join(plugin, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'claude-tweaks', version: '9.9.9' }));
  const env = fixtureHomeEnv(home, hookEnv({ TMPDIR: tmp, TEMP: tmp, TMP: tmp, CLAUDE_PLUGIN_ROOT: plugin }));
  return { repo, env, plugin };
}

async function start(repo, env, source) {
  const res = await runHookCli(['session-start'], { input: payload(repo, source), cwd: repo, env, deps: fakeSpawn() });
  assert.strictEqual(res.code, 0);
  return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
}

test('session start writes routing on with the plugin folder and build', async () => {
  const tmp = scratchDir('ct-6630-tmp-');
  const { repo, env, plugin } = fixture(tmp);
  await start(repo, env);
  const file = path.join(tmp, `claude-tweaks-test-route-${SID}.json`);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    v: 1, pluginRoot: plugin, build: '9.9.9', routing: 'on', declaredWords: {},
  });
});

test('a resumed session keeps routing off and its declared words, and gets the current build', async () => {
  const tmp = scratchDir('ct-6630-tmp-');
  const { repo, env, plugin } = fixture(tmp);
  const file = path.join(tmp, `claude-tweaks-test-route-${SID}.json`);
  const words = { '/some/root': { root: '/some/root', words: ['pytest'] } };
  fs.writeFileSync(file, JSON.stringify({ v: 1, pluginRoot: '/old', build: '1.0.0', routing: 'off', reason: 'by hand', declaredWords: words }));
  await start(repo, env, 'resume');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    v: 1, pluginRoot: plugin, build: '9.9.9', routing: 'off', reason: 'by hand', declaredWords: words,
  });
});

test('a write failure leaves the rest of session-start\'s output intact', async () => {
  const tmpFile = path.join(scratchDir('ct-6630-tmpfile-'), 'not-a-dir');
  fs.writeFileSync(tmpFile, 'x');
  const { repo, env } = fixture(tmpFile);
  const context = await start(repo, env);
  assert.match(context, /Interaction style/);
  // The failed write lands nowhere: not beside the file TMPDIR names, not in the machine's own tmpdir, and the
  // file itself is untouched. Nothing of the fault reaches the context.
  const name = `claude-tweaks-test-route-${SID}.json`;
  assert.strictEqual(fs.existsSync(path.join(path.dirname(tmpFile), name)), false);
  assert.strictEqual(fs.existsSync(path.join(os.tmpdir(), name)), false);
  assert.strictEqual(fs.readFileSync(tmpFile, 'utf8'), 'x');
  assert.doesNotMatch(context, /ENOTDIR|EEXIST|ENOENT|Error|test-route/);
});
