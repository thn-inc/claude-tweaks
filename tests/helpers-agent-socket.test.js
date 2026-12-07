'use strict';
// tests/helpers/agent-socket.js's socket dir (#6781): where the system temp dir is too long for a socket path
// and the /tmp fallback is refused (a sandbox), the helper reports why instead of throwing, so the tests that
// need a socket skip with that reason. The temp path and mkdtemp are injected; the real /tmp is never touched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tempDir, socketDirReason, MAX_SOCKET_PATH_BYTES } = require('./helpers/agent-socket');

const LONG_TMPDIR = '/' + 'x'.repeat(MAX_SOCKET_PATH_BYTES);
const refuse = (tried) => (prefix) => {
  tried.push(prefix);
  throw Object.assign(new Error(`EPERM: operation not permitted, mkdtemp '${prefix}XXXXXX'`), { code: 'EPERM' });
};

test('a too-long temp dir and a refused fallback give no dir and a reason, and throw nothing', () => {
  const tried = [];
  const opts = { tmpdir: LONG_TMPDIR, fallback: '/refused', mkdtemp: refuse(tried), platform: 'darwin' };
  assert.equal(tempDir(opts), null);
  const reason = socketDirReason(opts);
  assert.match(reason, /^no socket directory here: /);
  assert.match(reason, /too long/);
  assert.match(reason, /\/refused \(EPERM\)/);
  assert.deepEqual(tried, ['/refused/gg-', '/refused/gg-'], 'only the fallback is tried, never the too-long temp dir');
});

test('a short temp dir is used when it can be made; a refused one falls back', () => {
  const made = (prefix) => `${prefix}abc123`;
  const opts = { tmpdir: '/short', fallback: '/refused', mkdtemp: made, platform: 'darwin' };
  assert.equal(tempDir(opts), '/short/gg-abc123');
  assert.equal(socketDirReason(opts), false, 'false, not null: node:test skips a test whose skip option is null');
  const tried = [];
  const fallsBack = (prefix) => (prefix.startsWith('/short') ? refuse(tried)(prefix) : made(prefix));
  assert.equal(tempDir({ ...opts, mkdtemp: fallsBack }), '/refused/gg-abc123');
});

test('a dependent test skips with the reason', (t) => {
  const reason = socketDirReason({ tmpdir: LONG_TMPDIR, fallback: '/refused', mkdtemp: refuse([]), platform: 'darwin' });
  let ran = false;
  t.test('needs a socket dir', { skip: reason }, () => { ran = true; });
  assert.equal(ran, false);
});
