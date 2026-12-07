'use strict';
// session-file (#6729): the safe open of a per-session temp file, shared by wait-for/marker.js and
// hooks/checks-count.js so the two callers' owner and no-follow checks cannot drift. The refusals through
// marker.js are covered in tests/bin-lib/wait-for/marker.test.js; these cases pin the module itself.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sessionFile = require('../../../plugin/bin/lib/session-file');
const marker = require('../../../plugin/bin/lib/wait-for/marker');

const { SESSION_ID_RE, SessionFileError, readOwnedText, openOwned } = sessionFile;

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-session-file-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('marker.js re-exports the one SESSION_ID_RE', () => {
  assert.equal(marker.SESSION_ID_RE, SESSION_ID_RE);
  assert.ok(SESSION_ID_RE.test('ab_C-9'));
  for (const bad of ['a.b', 'a/b', '', 'a b']) assert.equal(SESSION_ID_RE.test(bad), false, bad);
});

test('readOwnedText: null for a missing file, the text for a plain one, a SessionFileError for a non-file', (t) => {
  const dir = tmp(t);
  const p = path.join(dir, 'f.json');
  assert.equal(readOwnedText(p), null);
  fs.writeFileSync(p, '{"5":[1]}');
  assert.equal(readOwnedText(p), '{"5":[1]}');
  assert.throws(() => readOwnedText(dir), (e) => e instanceof SessionFileError && e.reason === 'not-a-file' && e.path === dir);
});

test('readOwnedText throws the caller\'s refusal for a symlink and leaves its target unread', { skip: process.platform === 'win32' && 'symlink' }, (t) => {
  const dir = tmp(t);
  const target = path.join(dir, 'target');
  fs.writeFileSync(target, 'keep');
  const p = path.join(dir, 'link');
  fs.symlinkSync(target, p);
  class Mine extends Error {}
  assert.throws(() => readOwnedText(p, { refuse: (reason) => Object.assign(new Mine(reason), { reason }) }), (e) => e instanceof Mine && e.reason === 'symlink');
});

test('readOwnedText and openOwned refuse a file another user owns; openOwned closes it unwritten', { skip: typeof process.getuid !== 'function' && 'no getuid on this platform' }, (t) => {
  const dir = tmp(t);
  const p = path.join(dir, 'f.json');
  fs.writeFileSync(p, 'theirs');
  const real = fs.fstatSync;
  const closed = [];
  const realClose = fs.closeSync;
  t.mock.method(fs, 'closeSync', (fd) => { closed.push(fd); return realClose(fd); });
  t.mock.method(fs, 'fstatSync', (fd, opts) => {
    const st = real(fd, opts);
    return { isFile: () => st.isFile(), dev: st.dev, ino: st.ino, uid: typeof st.uid === 'bigint' ? st.uid + 1n : st.uid + 1 };
  });
  assert.throws(() => readOwnedText(p), (e) => e instanceof SessionFileError && e.reason === 'not-owned');
  const before = closed.length;
  assert.throws(() => openOwned(p, fs.constants.O_WRONLY | fs.constants.O_CREAT), (e) => e instanceof SessionFileError && e.reason === 'not-owned');
  assert.equal(closed.length, before + 1, 'the refused fd is closed');
  assert.equal(fs.readFileSync(p, 'utf8'), 'theirs');
});

test('openOwned creates an owner-only file and returns an fd the caller writes', (t) => {
  const dir = tmp(t);
  const p = path.join(dir, 'f.json');
  const fd = openOwned(p, fs.constants.O_WRONLY | fs.constants.O_CREAT);
  try {
    fs.writeSync(fd, 'ours');
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(fs.readFileSync(p, 'utf8'), 'ours');
  // POSIX only: win32 has no owner-only mode bits to read back.
  if (process.platform !== 'win32') assert.equal((fs.statSync(p).mode & 0o777).toString(8), '600');
});
