'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { isolateGhCache } = require('../../helpers/gh-cache');
const { writeEntry } = require('../../../plugin/bin/lib/gh-cache/store');
const {
  IDENTITY_FIELDS, REPO_IDENTITY_TTL_MS, identityArgs, remotesFingerprint, readRepoIdentity, readRepoIdentityAsync,
} = require('../../../plugin/bin/lib/gh-cache/repo-identity');

const answer = (nwo = 'o/r', extra = {}) => {
  const [owner, name] = nwo.split('/');
  return JSON.stringify({
    nameWithOwner: nwo,
    owner: { id: 'X', login: owner },
    name,
    url: `https://github.com/${nwo}`,
    defaultBranchRef: { name: 'main' },
    isPrivate: false,
    ...extra,
  });
};
const IDENTITY = { nameWithOwner: 'o/r', owner: 'o', name: 'r', url: 'https://github.com/o/r', defaultBranch: 'main', isPrivate: false };

// A counting fake gh: answers only the identity argv for `slug` (null = the cwd form); anything else throws.
function fakeRun(stdoutFor = () => answer()) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    const [a, b, ...rest] = args;
    if (a !== 'repo' || b !== 'view' || rest[rest.length - 2] !== '--json') throw new Error('unexpected ' + args.join(' '));
    return stdoutFor(args, calls.length);
  };
  return { run, calls };
}

const entries = (dir) => {
  try { return fs.readdirSync(path.join(dir, 'identity')).filter((n) => n.endsWith('.json')); } catch { return []; }
};

const opts = (extra = {}) => ({ repo: 'o/r', env: {}, dir: scratchDir('ct-ghc-id-'), ...extra });

test('identityArgs: the fixed field list, with the slug only when one is given', () => {
  assert.equal(IDENTITY_FIELDS, 'nameWithOwner,owner,name,url,defaultBranchRef,isPrivate');
  assert.equal(REPO_IDENTITY_TTL_MS, 24 * 60 * 60 * 1000);
  assert.deepEqual(identityArgs('o/r'), ['repo', 'view', 'o/r', '--json', IDENTITY_FIELDS]);
  assert.deepEqual(identityArgs(null), ['repo', 'view', '--json', IDENTITY_FIELDS]);
});

test('AC2.1: gh repo view runs at most once per repository per TTL — a second read is a cache hit', () => {
  const o = opts();
  const { run, calls } = fakeRun();
  const first = readRepoIdentity({ ...o, run });
  const second = readRepoIdentity({ ...o, run });
  assert.deepEqual(first, IDENTITY);
  assert.deepEqual(second, first);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['repo', 'view', 'o/r', '--json', IDENTITY_FIELDS]);
});

test('the recorded argv asks for exactly IDENTITY_FIELDS, whatever field the caller needs', () => {
  const { run, calls } = fakeRun();
  readRepoIdentity({ ...opts(), run });
  const argv = calls[0];
  assert.equal(argv[argv.indexOf('--json') + 1], IDENTITY_FIELDS);
});

test('a read past REPO_IDENTITY_TTL_MS calls gh again, and a hit does not extend the TTL', () => {
  let t = 1_000_000;
  const o = opts({ now: () => t });
  const { run, calls } = fakeRun();
  readRepoIdentity({ ...o, run });
  t += REPO_IDENTITY_TTL_MS - 1;
  readRepoIdentity({ ...o, run });
  assert.equal(calls.length, 1, 'still fresh one ms before the TTL');
  t += 1;
  readRepoIdentity({ ...o, run });
  assert.equal(calls.length, 2, 'the entry ages from its fetch, not from the last hit');
});

test('maxAgeMs bounds the entry age per call; 0 always calls gh', () => {
  let t = 5_000;
  const o = opts({ now: () => t });
  const { run, calls } = fakeRun();
  readRepoIdentity({ ...o, run });
  readRepoIdentity({ ...o, run, maxAgeMs: 0 });
  readRepoIdentity({ ...o, run, maxAgeMs: 0 });
  assert.equal(calls.length, 3);
  t += 60 * 60 * 1000;
  readRepoIdentity({ ...o, run, maxAgeMs: 60 * 60 * 1000 });
  assert.equal(calls.length, 4, 'an hour-old entry is stale under a one-hour bound');
  readRepoIdentity({ ...o, run });
  assert.equal(calls.length, 4, 'the default TTL still serves the refreshed entry');
});

test('an entry stamped in the future (a clock that went back) is a miss', () => {
  let t = 10_000;
  const o = opts({ now: () => t });
  const { run, calls } = fakeRun();
  readRepoIdentity({ ...o, run });
  t -= 1;
  readRepoIdentity({ ...o, run });
  assert.equal(calls.length, 2);
});

test('a throwing run propagates unchanged, stores nothing, and the next read calls again', () => {
  const o = opts();
  const boom = new Error('HTTP 502');
  const { run, calls } = fakeRun((args, n) => { if (n === 1) throw boom; return answer(); });
  assert.throws(() => readRepoIdentity({ ...o, run }), (err) => err === boom);
  assert.deepEqual(entries(o.dir), []);
  assert.deepEqual(readRepoIdentity({ ...o, run }), IDENTITY);
  assert.equal(calls.length, 2);
});

test('unparseable stdout throws gh repo view: unparseable answer and stores nothing', () => {
  for (const out of ['not json', '[]', 'null', '"s"']) {
    const o = opts();
    const { run } = fakeRun(() => out);
    assert.throws(() => readRepoIdentity({ ...o, run }), { message: 'gh repo view: unparseable answer' });
    assert.deepEqual(entries(o.dir), [], out);
  }
});

test('a partial answer is returned with nulls and not stored; the next read calls again', () => {
  const o = opts();
  const { run, calls } = fakeRun(() => '{"owner":{"login":"o"},"name":"r"}');
  const id = readRepoIdentity({ ...o, run });
  assert.deepEqual(id, { nameWithOwner: null, owner: 'o', name: 'r', url: null, defaultBranch: null, isPrivate: null });
  assert.deepEqual(entries(o.dir), []);
  readRepoIdentity({ ...o, run });
  assert.equal(calls.length, 2);
});

test('isPrivate is true only for a literal true, false when present otherwise, null when absent', () => {
  const read = (extra) => readRepoIdentity({ ...opts(), run: fakeRun(() => answer('o/r', extra)).run }).isPrivate;
  assert.equal(read({ isPrivate: true }), true);
  assert.equal(read({ isPrivate: 'true' }), false);
  assert.equal(read({ isPrivate: false }), false);
  assert.equal(read({ isPrivate: undefined }), null);
});

// A real checkout whose origin is `origin`, and an env that keys on it (no GH_REPO, no GH_HOST).
function gitCwd(origin = 'https://github.com/O/R.git') {
  const cwd = scratchDir('ct-ghc-id-repo-');
  execFileSync('git', ['init', '-q', cwd], { stdio: 'ignore' });
  execFileSync('git', ['-C', cwd, 'remote', 'add', 'origin', origin], { stdio: 'ignore' });
  return cwd;
}
function gitEnv() {
  const env = { ...process.env };
  delete env.GH_REPO;
  delete env.GH_HOST;
  return env;
}

test('a cwd read whose answer names another repository than the origin is returned but not stored', () => {
  // A cwd read resolves gh's base repository (set-default, an upstream remote), which can differ from
  // the origin the key names.
  const cwd = gitCwd();
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  const { run, calls } = fakeRun(() => answer('up/stream'));
  assert.equal(readRepoIdentity({ run, cwd, env, dir }).nameWithOwner, 'up/stream');
  readRepoIdentity({ run, cwd, env, dir });
  assert.equal(calls.length, 2);
  assert.deepEqual(entries(dir), []);
});

test('an answer from another host than the key is returned but not stored', () => {
  // A GH_HOST can point an owner/name slug at another host than the github.com the key names.
  const o = opts();
  const { run, calls } = fakeRun(() => answer('o/r', { url: 'https://ghe.example.com/o/r' }));
  assert.equal(readRepoIdentity({ ...o, run }).url, 'https://ghe.example.com/o/r');
  readRepoIdentity({ ...o, run });
  assert.equal(calls.length, 2);
  assert.deepEqual(entries(o.dir), []);
});

test('AC2: an explicit read of a renamed repository\'s old slug is stored under that slug — the second read is a hit', () => {
  const o = opts({ repo: 'o/old' });
  const { run, calls } = fakeRun(() => answer('o/new'));
  assert.equal(readRepoIdentity({ ...o, run }).nameWithOwner, 'o/new');
  assert.equal(readRepoIdentity({ ...o, run }).nameWithOwner, 'o/new');
  assert.equal(calls.length, 1);
});

test('case alone is not a different repository', () => {
  const o = opts({ repo: 'O/R' });
  const { run, calls } = fakeRun(() => answer('o/r'));
  readRepoIdentity({ ...o, run });
  readRepoIdentity({ ...o, run });
  assert.equal(calls.length, 1);
});

test('a cwd read never hits an explicit-form entry: gh\'s base repository is answered live', () => {
  const cwd = gitCwd();
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  const explicit = fakeRun(() => answer('o/r'));
  readRepoIdentity({ run: explicit.run, repo: 'o/r', env, dir });
  const base = fakeRun(() => answer('up/stream'));
  assert.equal(readRepoIdentity({ run: base.run, cwd, env, dir }).nameWithOwner, 'up/stream');
  assert.equal(base.calls.length, 1);
  // The explicit-form entry still answers an explicit read.
  readRepoIdentity({ run: explicit.run, repo: 'o/r', env, dir });
  assert.equal(explicit.calls.length, 1);
});

test('a cwd read whose answer is the origin stores a cwd-form entry that cwd and explicit reads hit', () => {
  const cwd = gitCwd();
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  const { run, calls } = fakeRun();
  assert.deepEqual(readRepoIdentity({ run, cwd, env, dir }), IDENTITY);
  assert.deepEqual(readRepoIdentity({ run, cwd, env, dir }), IDENTITY);
  assert.equal(calls.length, 1);
  assert.deepEqual(readRepoIdentity({ run, repo: 'o/r', env, dir }), IDENTITY);
  assert.equal(calls.length, 1);
});

test('I1: a second clone of the same origin with an upstream remote never hits the first clone\'s cwd entry', () => {
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  const a = gitCwd('https://github.com/me/fork.git');
  const b = gitCwd('https://github.com/me/fork.git');
  execFileSync('git', ['-C', b, 'remote', 'add', 'upstream', 'https://github.com/up/proj.git'], { stdio: 'ignore' });
  const inA = fakeRun(() => answer('me/fork'));
  readRepoIdentity({ run: inA.run, cwd: a, env, dir });
  readRepoIdentity({ run: inA.run, cwd: a, env, dir });
  assert.equal(inA.calls.length, 1, 'the unchanged clone still hits its own entry');
  const inB = fakeRun(() => answer('up/proj'));
  assert.equal(readRepoIdentity({ run: inB.run, cwd: b, env, dir }).nameWithOwner, 'up/proj');
  assert.equal(inB.calls.length, 1, 'clone B asks gh live');
});

test('I1: gh-resolved set later on the same clone invalidates its cwd entry', () => {
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  const cwd = gitCwd('https://github.com/me/fork.git');
  execFileSync('git', ['-C', cwd, 'remote', 'add', 'upstream', 'https://github.com/up/proj.git'], { stdio: 'ignore' });
  const before = fakeRun(() => answer('me/fork'));
  readRepoIdentity({ run: before.run, cwd, env, dir });
  readRepoIdentity({ run: before.run, cwd, env, dir });
  assert.equal(before.calls.length, 1);
  execFileSync('git', ['-C', cwd, 'config', 'remote.upstream.gh-resolved', 'base'], { stdio: 'ignore' });
  const after = fakeRun(() => answer('up/proj'));
  assert.equal(readRepoIdentity({ run: after.run, cwd, env, dir }).nameWithOwner, 'up/proj');
  assert.equal(after.calls.length, 1, 'the set-default answer is read live');
});

test('a cwd read never hits an explicit-form entry, even one carrying the reader\'s own remotes fingerprint', () => {
  const cwd = gitCwd();
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  writeEntry(dir, 'identity', 'github.com/o/r', {
    fetchedAt: Date.now(), form: 'explicit', remotes: remotesFingerprint(cwd, env), identity: IDENTITY,
  });
  const { run, calls } = fakeRun(() => answer('up/stream'));
  assert.equal(readRepoIdentity({ run, cwd, env, dir }).nameWithOwner, 'up/stream');
  assert.equal(calls.length, 1, 'the cwd read asks gh live');
});

test('a cwd-form entry is served one ms before REPO_IDENTITY_TTL_MS and re-read at it', () => {
  const cwd = gitCwd();
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  let t = 1_000_000;
  const { run, calls } = fakeRun();
  readRepoIdentity({ run, cwd, env, dir, now: () => t });
  t += REPO_IDENTITY_TTL_MS - 1;
  readRepoIdentity({ run, cwd, env, dir, now: () => t });
  assert.equal(calls.length, 1, 'still fresh one ms before the TTL');
  t += 1;
  readRepoIdentity({ run, cwd, env, dir, now: () => t });
  assert.equal(calls.length, 2, 'the cwd entry expires at the TTL');
});

test('an entry with no form (an older shape) is a miss for a cwd read and a hit for an explicit read', () => {
  const cwd = gitCwd();
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  writeEntry(dir, 'identity', 'github.com/o/r', { fetchedAt: Date.now(), identity: { ...IDENTITY, url: 'https://github.com/o/r' } });
  const { run, calls } = fakeRun(() => answer('up/stream'));
  assert.deepEqual(readRepoIdentity({ run, repo: 'o/r', env, dir }), IDENTITY);
  assert.equal(calls.length, 0);
  assert.equal(readRepoIdentity({ run, cwd, env, dir }).nameWithOwner, 'up/stream');
  assert.equal(calls.length, 1);
});

test('two different repositories are two calls', () => {
  const dir = scratchDir('ct-ghc-id-');
  const { run, calls } = fakeRun((args) => answer(args[2]));
  assert.equal(readRepoIdentity({ run, repo: 'o/r', env: {}, dir }).nameWithOwner, 'o/r');
  assert.equal(readRepoIdentity({ run, repo: 'o/s', env: {}, dir }).nameWithOwner, 'o/s');
  readRepoIdentity({ run, repo: 'o/r', env: {}, dir });
  readRepoIdentity({ run, repo: 'o/s', env: {}, dir });
  assert.equal(calls.length, 2);
});

test('a host-qualified repo is passed to gh unchanged and shares the owner/name key on github.com', () => {
  const dir = scratchDir('ct-ghc-id-');
  const { run, calls } = fakeRun();
  readRepoIdentity({ run, repo: 'github.com/o/r', env: {}, dir });
  assert.deepEqual(calls[0], ['repo', 'view', 'github.com/o/r', '--json', IDENTITY_FIELDS]);
  readRepoIdentity({ run, repo: 'o/r', env: {}, dir });
  assert.equal(calls.length, 1);
});

test('cache off (CT_GH_CACHE_DIR=off): one call per read, nothing stored', (t) => {
  isolateGhCache(t);
  const { run, calls } = fakeRun();
  assert.deepEqual(readRepoIdentity({ run, repo: 'o/r', env: { CT_GH_CACHE_DIR: 'off' } }), IDENTITY);
  readRepoIdentity({ run, repo: 'o/r', env: { CT_GH_CACHE_DIR: 'off' } });
  assert.equal(calls.length, 2);
});

test('a null repository key (GH_REPO set, no repo): one call per read, nothing stored', () => {
  const dir = scratchDir('ct-ghc-id-');
  const { run, calls } = fakeRun();
  readRepoIdentity({ run, env: { GH_REPO: 'o/r' }, dir });
  readRepoIdentity({ run, env: { GH_REPO: 'o/r' }, dir });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ['repo', 'view', '--json', IDENTITY_FIELDS]);
  assert.deepEqual(entries(dir), []);
});

test('a cwd read keys on the origin and shares the entry with an explicit repo read', () => {
  const cwd = gitCwd();
  const env = gitEnv();
  const dir = scratchDir('ct-ghc-id-');
  const { run, calls } = fakeRun();
  assert.deepEqual(readRepoIdentity({ run, cwd, env, dir }), IDENTITY);
  assert.deepEqual(calls[0], ['repo', 'view', '--json', IDENTITY_FIELDS]);
  assert.deepEqual(readRepoIdentity({ run, repo: 'o/r', env, dir }), IDENTITY);
  assert.equal(calls.length, 1);
});

test('a corrupt or malformed entry reads as a miss and is replaced', () => {
  const o = opts();
  const { run, calls } = fakeRun();
  readRepoIdentity({ ...o, run });
  const [file] = entries(o.dir);
  fs.writeFileSync(path.join(o.dir, 'identity', file), '{"fetchedAt":');
  assert.deepEqual(readRepoIdentity({ ...o, run }), IDENTITY);
  assert.equal(calls.length, 2);
  writeEntry(o.dir, 'identity', 'github.com/o/r', { fetchedAt: Date.now(), identity: { nameWithOwner: '' } });
  assert.deepEqual(readRepoIdentity({ ...o, run }), IDENTITY);
  assert.equal(calls.length, 3);
  assert.deepEqual(readRepoIdentity({ ...o, run }), IDENTITY);
  assert.equal(calls.length, 3);
});

test('an unwritable cache dir still returns the live answer', () => {
  const root = scratchDir('ct-ghc-id-');
  fs.writeFileSync(path.join(root, 'a-file'), 'x');
  const { run, calls } = fakeRun();
  const o = { repo: 'o/r', env: {}, dir: path.join(root, 'a-file', 'cache') };
  assert.deepEqual(readRepoIdentity({ ...o, run }), IDENTITY);
  assert.deepEqual(readRepoIdentity({ ...o, run }), IDENTITY);
  assert.equal(calls.length, 2);
});

test('readRepoIdentityAsync hits the entry the sync reader stored', async () => {
  const dir = scratchDir('ct-ghc-id-');
  const { run, calls } = fakeRun((args) => answer(args[2]));
  const asyncRun = (args) => Promise.resolve(run(args));
  readRepoIdentity({ run, repo: 'o/r', env: {}, dir });
  assert.deepEqual(await readRepoIdentityAsync({ run: asyncRun, repo: 'o/r', env: {}, dir }), IDENTITY);
  assert.equal(calls.length, 1);
  assert.equal((await readRepoIdentityAsync({ run: asyncRun, repo: 'o/s', env: {}, dir })).nameWithOwner, 'o/s');
  assert.equal(calls.length, 2);
});

test('readRepoIdentityAsync: a rejected run propagates and stores nothing; a resolved one is stored for the sync reader', async () => {
  const dir = scratchDir('ct-ghc-id-');
  const boom = new Error('HTTP 502');
  let n = 0;
  const asyncRun = async () => { n += 1; if (n === 1) throw boom; return answer(); };
  await assert.rejects(readRepoIdentityAsync({ run: asyncRun, repo: 'o/r', env: {}, dir }), (err) => err === boom);
  assert.deepEqual(entries(dir), []);
  assert.deepEqual(await readRepoIdentityAsync({ run: asyncRun, repo: 'o/r', env: {}, dir }), IDENTITY);
  const { run, calls } = fakeRun();
  assert.deepEqual(readRepoIdentity({ run, repo: 'o/r', env: {}, dir }), IDENTITY);
  assert.equal(calls.length, 0);
  await assert.rejects(readRepoIdentityAsync({ run: async () => 'nope', repo: 'o/x', env: {}, dir }), { message: 'gh repo view: unparseable answer' });
});

test('homeDir: the cache directory is read under it, and a homeDir that throws turns the cache off instead of throwing (#6658)', () => {
  const home = scratchDir('ct-ghc-id-home-');
  const { run, calls } = fakeRun();
  const base = { repo: 'o/r', env: {}, run, homeDir: () => home };
  readRepoIdentity(base);
  readRepoIdentity(base);
  assert.equal(calls.length, 1, 'the second read is a hit under the injected home');
  assert.equal(entries(path.join(home, '.claude-tweaks', 'gh-cache')).length, 1);
  const off = fakeRun();
  const throwing = { repo: 'o/r', env: {}, run: off.run, homeDir: () => { throw new Error('no home'); } };
  readRepoIdentity(throwing);
  readRepoIdentity(throwing);
  assert.equal(off.calls.length, 2, 'no cache: one call per read, nothing thrown');
});
