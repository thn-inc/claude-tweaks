// tests/bin-lib/hooks/test-route-session.test.js — #6630: test routing's session store
// (plugin/bin/lib/hooks/test-route-session.js). Routing off is race-proof (an exclusive, never-deleted
// marker beside the JSON, plus a compare-and-swap merge), a parallel write keeps every checkout's
// declared-words entry, the files are opened only through bin/lib/session-file's owned helpers, the id
// pattern is session-file's, and the one routing-off line prints once. Interleavings run in-process
// through the injected `readText` seam (the lock-race-test-seam skill), never with timing; env is injected.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const session = require('../../../plugin/bin/lib/hooks/test-route-session');
const testRoute = require('../../../plugin/bin/lib/hooks/test-route');
const failure = require('../../../plugin/bin/lib/hooks/post-tool-use-failure');
const { SESSION_ID_RE, readOwnedText } = require('../../../plugin/bin/lib/session-file');

const { sessionFilePath, offMarkerPath, readSession, writeSession, turnRoutingOff, initialSession } = session;

function fixture() {
  const tmp = scratchDir('ct-test-route-session-', { realpath: true });
  return { tmp, env: { TMPDIR: tmp, TEMP: tmp } };
}

const rawJson = (fx, sid = 's1') => JSON.parse(fs.readFileSync(sessionFilePath(sid, fx.env), 'utf8'));
const entry = (root) => ({ root, decl: `${root}/.claude-tweaks/verify-scope.json`, mtimeMs: 1, size: 2, words: ['npm'] });

// A readText that answers through the real owned read and runs `between` once, right after the first read:
// the moment between a writer's read and its rename that the compare-and-swap exists to protect.
function interleaved(between) {
  let calls = 0;
  return (p) => {
    const text = readOwnedText(p);
    calls += 1;
    if (calls === 1) between();
    return text;
  };
}

test('the id pattern is session-file\'s SESSION_ID_RE: a dotted id gets no path', () => {
  const fx = fixture();
  assert.equal(SESSION_ID_RE.test('a.b'), false);
  for (const id of ['a.b', '.hidden', 'x..y']) {
    assert.equal(sessionFilePath(id, fx.env), null, id);
    assert.equal(offMarkerPath(id, fx.env), null, id);
    assert.equal(writeSession(id, fx.env, { routing: 'on' }), false, id);
  }
  assert.equal(sessionFilePath('ab_C-9', fx.env), path.join(fx.tmp, 'claude-tweaks-test-route-ab_C-9.json'));
  assert.deepEqual(fs.readdirSync(fx.tmp), []);
});

test('test-route.js re-exports the session store and post-tool-use-failure.js the not-found matcher', () => {
  assert.equal(testRoute.sessionFilePath, sessionFilePath);
  assert.equal(testRoute.readSession, readSession);
  assert.equal(testRoute.writeSession, writeSession);
  assert.equal(failure.TEST_RUN_NOT_FOUND_RE, session.TEST_RUN_NOT_FOUND_RE);
});

test('a write that read routing on before the off landed keeps routing off, in the JSON as well', () => {
  const fx = fixture();
  assert.equal(writeSession('s1', fx.env, initialSession(fx.env)), true);
  let printed = null;
  const readText = interleaved(() => { printed = turnRoutingOff('s1', fx.env, { v: 1, reason: 'denied' }); });
  assert.equal(writeSession('s1', fx.env, { declaredWords: { '/r/a': entry('/r/a') } }, { readText }), true);
  assert.equal(printed, true);
  assert.equal(readSession('s1', fx.env).routing, 'off');
  // A reader on the previous release reads the JSON alone, so the JSON must say off too.
  assert.equal(rawJson(fx).routing, 'off');
  assert.equal(rawJson(fx).reason, 'denied');
  assert.deepEqual(rawJson(fx).declaredWords, { '/r/a': entry('/r/a') });
});

test('the off marker alone keeps routing off when a stale write renames routing on over the JSON', () => {
  const fx = fixture();
  assert.equal(turnRoutingOff('s1', fx.env, { v: 1, reason: 'not-found' }), true);
  // What a writer that read "on" before the marker existed (or a previous-release writer) leaves behind.
  fs.writeFileSync(sessionFilePath('s1', fx.env), JSON.stringify({ v: 1, routing: 'on', declaredWords: {} }));
  assert.equal(readSession('s1', fx.env).routing, 'off');
  // The next write puts off back into the JSON.
  assert.equal(writeSession('s1', fx.env, { declaredWords: { '/r/a': entry('/r/a') } }), true);
  assert.equal(rawJson(fx).routing, 'off');
});

test('routeBash: a declared-words write after another handler turned routing off keeps it off', () => {
  const fx = fixture();
  const input = { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: fx.tmp, session_id: 's1' };
  const decide = () => {
    // Another handler lands between routeBash's read (routing on) and its declared-words write.
    turnRoutingOff('s1', fx.env, { v: 1, reason: 'denied' });
    return { action: 'leave', declared: entry('/r/a') };
  };
  const out = testRoute.routeBash({ env: fx.env, input, homeDir: () => fx.tmp }, { decide });
  assert.equal(out.action, 'leave');
  assert.equal(readSession('s1', fx.env).routing, 'off');
  assert.equal(rawJson(fx).routing, 'off');
  assert.deepEqual(rawJson(fx).declaredWords, { '/r/a': entry('/r/a') });
});

test('routeBash starts a missing session from the one builder, initialSession', () => {
  const fx = fixture();
  const plugin = path.join(fx.tmp, 'plugin');
  fs.mkdirSync(path.join(plugin, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'claude-tweaks', version: '9.9.9' }));
  const env = { ...fx.env, CLAUDE_PLUGIN_ROOT: plugin };
  const input = { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: fx.tmp, session_id: 's1' };
  let seen;
  testRoute.routeBash({ env, input, homeDir: () => fx.tmp }, { decide: (_p, deps) => { seen = deps.session; return { action: 'leave' }; } });
  assert.deepEqual(seen, initialSession(env));
  assert.deepEqual(rawJson({ env }), initialSession(env));
  assert.deepEqual(initialSession(env), { v: 1, pluginRoot: plugin, build: '9.9.9', routing: 'on', declaredWords: {} });
  assert.throws(() => initialSession(), TypeError);
});

test('a parallel write between a writer\'s read and its rename keeps both checkouts\' declared words', () => {
  const fx = fixture();
  assert.equal(writeSession('s1', fx.env, initialSession(fx.env)), true);
  const readText = interleaved(() => {
    assert.equal(writeSession('s1', fx.env, { declaredWords: { '/r/b': entry('/r/b') } }), true);
  });
  assert.equal(writeSession('s1', fx.env, { declaredWords: { '/r/a': entry('/r/a') } }, { readText }), true);
  assert.deepEqual(rawJson(fx).declaredWords, { '/r/a': entry('/r/a'), '/r/b': entry('/r/b') });
  assert.equal(rawJson(fx).routing, 'on');
  assert.deepEqual(fs.readdirSync(fx.tmp).sort(), ['claude-tweaks-test-route-s1.json'], 'no temp sibling is left behind');
});

test('the routing-off line prints once: only the exclusive create of the marker prints', () => {
  const fx = fixture();
  // Both handlers read routing on before either wrote.
  assert.equal(readSession('s1', fx.env), null);
  assert.equal(turnRoutingOff('s1', fx.env, { v: 1, reason: 'not-found' }), true);
  assert.equal(turnRoutingOff('s1', fx.env, { v: 1, reason: 'denied' }), false);
  assert.deepEqual(readSession('s1', fx.env), { v: 1, routing: 'off', reason: 'not-found' });
  assert.ok(fs.existsSync(offMarkerPath('s1', fx.env)));
  assert.equal(turnRoutingOff('', fx.env, {}), false);
});

test('a FIFO at the session path or the marker path is no session, and nothing blocks', { timeout: 5000, skip: process.platform === 'win32' && 'no mkfifo on win32' }, () => {
  const fx = fixture();
  execFileSync('mkfifo', [sessionFilePath('s1', fx.env)], { windowsHide: true });
  assert.equal(readSession('s1', fx.env), null);
  assert.equal(writeSession('s1', fx.env, { routing: 'on' }), false);
  const input = { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: fx.tmp, session_id: 's1' };
  let seen;
  testRoute.routeBash({ env: fx.env, input, homeDir: () => fx.tmp }, { decide: (_p, deps) => { seen = deps.session; return { action: 'leave' }; } });
  assert.equal(seen, null, 'routeBash decides with no session');
  // A FIFO planted at the marker path is no marker.
  execFileSync('mkfifo', [offMarkerPath('s2', fx.env)], { windowsHide: true });
  assert.equal(writeSession('s2', fx.env, { v: 1, routing: 'on' }), true);
  assert.equal(readSession('s2', fx.env).routing, 'on');
});

test('a symlink at the session path is no session and is never written through', { skip: process.platform === 'win32' && 'symlink' }, () => {
  const fx = fixture();
  const victim = path.join(fx.tmp, 'victim.json');
  fs.writeFileSync(victim, JSON.stringify({ routing: 'off', declaredWords: { '/x': entry('/x') } }));
  fs.symlinkSync(victim, sessionFilePath('s1', fx.env));
  assert.equal(readSession('s1', fx.env), null, 'the link target is not read');
  assert.equal(writeSession('s1', fx.env, { routing: 'on' }), false);
  fs.symlinkSync(victim, offMarkerPath('s2', fx.env));
  assert.equal(readSession('s2', fx.env), null, 'a symlinked marker is no marker');
  assert.equal(JSON.parse(fs.readFileSync(victim, 'utf8')).routing, 'off', 'the target is untouched');
});

test('a symlink planted at the old predictable temp sibling is never written through', { skip: process.platform === 'win32' && 'symlink' }, () => {
  const fx = fixture();
  const victim = path.join(fx.tmp, 'victim.txt');
  fs.writeFileSync(victim, 'keep');
  fs.symlinkSync(victim, `${sessionFilePath('s1', fx.env)}.tmp-${process.pid}`);
  assert.equal(writeSession('s1', fx.env, { v: 1, routing: 'on' }), true);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep');
  assert.equal(rawJson(fx).routing, 'on');
});

test('a session file another user owns is no session and is not written', { skip: typeof process.getuid !== 'function' && 'no getuid on this platform' }, (t) => {
  const fx = fixture();
  fs.writeFileSync(sessionFilePath('s1', fx.env), JSON.stringify({ routing: 'off', declaredWords: { '/x': entry('/x') } }));
  const real = fs.fstatSync;
  t.mock.method(fs, 'fstatSync', (fd, opts) => {
    const st = real(fd, opts);
    return { isFile: () => st.isFile(), dev: st.dev, ino: st.ino, uid: typeof st.uid === 'bigint' ? st.uid + 1n : st.uid + 1 };
  });
  assert.equal(readSession('s1', fx.env), null);
  assert.equal(writeSession('s1', fx.env, { routing: 'on' }), false);
  t.mock.restoreAll();
  assert.deepEqual(rawJson(fx), { routing: 'off', declaredWords: { '/x': entry('/x') } });
});

test('the store reads no process.env', () => {
  assert.throws(() => sessionFilePath('s1'), TypeError);
  assert.throws(() => readSession('s1'), TypeError);
  assert.throws(() => turnRoutingOff('s1'), TypeError);
});
