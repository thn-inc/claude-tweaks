'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const {
  GH_CACHE_DIR_ENV, MAX_ENTRIES, cacheDir, readEntry, writeEntry, touchEntry, repoKey,
} = require('../../../plugin/bin/lib/gh-cache/store');

const home = () => path.join(path.sep, 'home', 'u');

test('cacheDir: an absolute override is the dir', () => {
  const abs = path.resolve(path.sep, 'tmp', 'ghc');
  assert.equal(cacheDir({ env: { [GH_CACHE_DIR_ENV]: abs }, homeDir: home }), abs);
});

test('cacheDir: a relative override (off) switches the cache off', () => {
  assert.equal(cacheDir({ env: { CT_GH_CACHE_DIR: 'off' }, homeDir: home }), null);
  assert.equal(cacheDir({ env: { CT_GH_CACHE_DIR: 'rel/dir' }, homeDir: home }), null);
});

test('cacheDir: empty and unset read as the per-user default', () => {
  const want = path.join(home(), '.claude-tweaks', 'gh-cache');
  assert.equal(cacheDir({ env: { CT_GH_CACHE_DIR: '' }, homeDir: home }), want);
  assert.equal(cacheDir({ env: {}, homeDir: home }), want);
});

test('writeEntry then readEntry round-trips; a missing entry reads null', () => {
  const dir = scratchDir('ct-ghc-store-');
  assert.equal(readEntry(dir, 'conditional', 'k'), null);
  assert.equal(writeEntry(dir, 'conditional', 'k', { etag: 'e', body: 'b', storedAt: 1 }), true);
  assert.deepEqual(readEntry(dir, 'conditional', 'k'), { etag: 'e', body: 'b', storedAt: 1 });
  assert.equal(readEntry(dir, 'conditional', 'other'), null);
});

test('M1: the store is its owner\'s only — new directories 0700, entries 0600, a rewritten entry too', { skip: process.platform === 'win32' ? 'POSIX modes only' : false }, () => {
  const dir = path.join(scratchDir('ct-ghc-store-'), 'gh-cache');
  const mode = (p) => fs.statSync(p).mode & 0o777;
  assert.equal(writeEntry(dir, 'conditional', 'k', { etag: 'e' }), true);
  assert.equal(mode(dir), 0o700);
  assert.equal(mode(path.join(dir, 'conditional')), 0o700);
  const [name] = fs.readdirSync(path.join(dir, 'conditional'));
  const file = path.join(dir, 'conditional', name);
  assert.equal(mode(file), 0o600);
  assert.equal(writeEntry(dir, 'conditional', 'k', { etag: 'f' }), true);
  assert.equal(mode(file), 0o600);
});

test('writeEntry into an unwritable dir returns false without throwing (Review Focus 4)', () => {
  const root = scratchDir('ct-ghc-store-');
  const file = path.join(root, 'a-file');
  fs.writeFileSync(file, 'x');
  // A dir path under a regular file can never be created.
  assert.equal(writeEntry(path.join(file, 'cache'), 'conditional', 'k', { etag: 'e' }), false);
});

test('writeEntry prunes the kind directory to the newest maxEntries, oldest mtime first', () => {
  const dir = scratchDir('ct-ghc-store-');
  for (let i = 0; i < 5; i++) {
    assert.equal(writeEntry(dir, 'conditional', `k${i}`, { i }, { maxEntries: 3 }), true);
    const files = fs.readdirSync(path.join(dir, 'conditional'));
    // Distinct mtimes, ascending with i, so the eviction order is deterministic.
    for (const f of files) {
      const p = path.join(dir, 'conditional', f);
      const v = JSON.parse(fs.readFileSync(p, 'utf8'));
      const t = new Date(Date.UTC(2026, 0, 1, 0, 0, v.i));
      fs.utimesSync(p, t, t);
    }
  }
  assert.equal(fs.readdirSync(path.join(dir, 'conditional')).length, 3);
  assert.equal(readEntry(dir, 'conditional', 'k0'), null);
  assert.equal(readEntry(dir, 'conditional', 'k1'), null);
  assert.deepEqual(readEntry(dir, 'conditional', 'k4'), { i: 4 });
  assert.deepEqual(readEntry(dir, 'conditional', 'k2'), { i: 2 });
});

test('writeEntry stats nothing at or under the limit, and stats each entry once past it', () => {
  const dir = scratchDir('ct-ghc-store-');
  let stats = 0;
  const stat = (p) => { stats += 1; return fs.statSync(p); };
  for (let i = 0; i < 3; i++) writeEntry(dir, 'conditional', `k${i}`, { i }, { maxEntries: 3, stat });
  assert.equal(stats, 0, 'steady state: a readdir count only');
  writeEntry(dir, 'conditional', 'k3', { i: 3 }, { maxEntries: 3, stat });
  assert.equal(stats, 4, 'past the limit: every entry is stat-ed');
  assert.equal(fs.readdirSync(path.join(dir, 'conditional')).length, 3);
});

test('touchEntry refreshes an entry so a prune evicts an older-touched one instead; a missing entry is ignored', () => {
  const dir = scratchDir('ct-ghc-store-');
  const at = (s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
  writeEntry(dir, 'conditional', 'hot', { v: 'hot' });
  writeEntry(dir, 'conditional', 'cold', { v: 'cold' });
  const sub = path.join(dir, 'conditional');
  const file = (k) => fs.readdirSync(sub).map((f) => path.join(sub, f))
    .find((p) => JSON.parse(fs.readFileSync(p, 'utf8')).v === k);
  fs.utimesSync(file('hot'), at(1), at(1));
  fs.utimesSync(file('cold'), at(2), at(2));
  touchEntry(dir, 'conditional', 'hot', { now: () => at(3) });
  assert.doesNotThrow(() => touchEntry(dir, 'conditional', 'absent'));
  writeEntry(dir, 'conditional', 'new', { v: 'new' }, { maxEntries: 2 });
  assert.deepEqual(readEntry(dir, 'conditional', 'hot'), { v: 'hot' });
  assert.equal(readEntry(dir, 'conditional', 'cold'), null);
});

test('MAX_ENTRIES carries the production caps', () => {
  assert.deepEqual(MAX_ENTRIES, { conditional: 1000, identity: 200 });
});

test('repoKey: an explicit repo keys on host/owner/name, lower-cased, github.com by default', () => {
  assert.equal(repoKey({ repo: 'o/r', env: {} }), 'github.com/o/r');
  assert.equal(repoKey({ repo: 'GHE.example.com/O/R', env: {} }), 'ghe.example.com/o/r');
  assert.equal(repoKey({ repo: 'nope', env: {} }), null);
});

test('M2: repoKey keys a bare explicit repo on an exported GH_HOST, as gh sends it there; empty or blank is github.com', () => {
  assert.equal(repoKey({ repo: 'o/r', env: { GH_HOST: 'ACME.ghe.com.' } }), 'acme.ghe.com/o/r');
  assert.equal(repoKey({ repo: 'o/r', env: { GH_HOST: '' } }), 'github.com/o/r');
  assert.equal(repoKey({ repo: 'o/r', env: { GH_HOST: '  ' } }), 'github.com/o/r');
  // A host-qualified repo names its own host whatever GH_HOST says.
  assert.equal(repoKey({ repo: 'github.com/o/r', env: { GH_HOST: 'acme.ghe.com' } }), 'github.com/o/r');
});

test('repoKey: an explicit repo under GH_REPO still keys on repo', () => {
  assert.equal(repoKey({ repo: 'o/r', env: { GH_REPO: 'other/repo' } }), 'github.com/o/r');
});

function gitRepo(origin) {
  const dir = scratchDir('ct-ghc-repo-');
  execFileSync('git', ['init', '-q', dir], { stdio: 'ignore' });
  if (origin) execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin], { stdio: 'ignore' });
  return dir;
}

// The shell's GH_REPO or GH_HOST would decide these keys instead of the origin, so both are blanked.
const CLEAN_ENV = { ...process.env, GH_REPO: '', GH_HOST: '' };

test('repoKey: a cwd keys on its origin', () => {
  const cwd = gitRepo('https://github.com/Own/Name.git');
  assert.equal(repoKey({ cwd, env: CLEAN_ENV }), 'github.com/own/name');
});

test('repoKey: a cwd with no origin is null', () => {
  assert.equal(repoKey({ cwd: gitRepo(null), env: CLEAN_ENV }), null);
});

test('repoKey: a cwd with an origin under GH_REPO is null (gh addresses GH_REPO there)', () => {
  const cwd = gitRepo('https://github.com/own/name.git');
  assert.equal(repoKey({ cwd, env: { ...process.env, GH_REPO: 'other/repo' } }), null);
});
