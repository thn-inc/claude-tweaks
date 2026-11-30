'use strict';
// The engine's machine lock and hand-over requests (#6384).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const lock = require(path.join(LIB, 'engine', 'lock'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-lock-')); dirs.push(d); return d; };
const lockPath = (dir) => path.join(dir, 'lock');
const NOW = () => new Date('2026-12-01T10:00:00.000Z');
const BOOT = 'boot-1';
const live = new Set([100, 200, 300]);
const alive = (pid) => live.has(pid);
const take = (dir, pid, extra = {}) => lock.acquire({ dir, pid, bootId: BOOT, alive, now: NOW, ...extra });
const plant = (dir, owner) => fs.writeFileSync(lockPath(dir), JSON.stringify({ since: 'x', nonce: 'n0', ...owner }));
const folder = (dir) => fs.readdirSync(dir).sort();

test('acquire on an empty folder holds the lock', () => {
  const dir = tmp();
  const r = take(dir, 100);
  assert.strictEqual(r.held, true);
  const text = JSON.parse(fs.readFileSync(lockPath(dir), 'utf8'));
  assert.deepStrictEqual({ pid: text.pid, bootId: text.bootId, since: text.since }, { pid: 100, bootId: BOOT, since: '2026-12-01T10:00:00.000Z' });
  assert.strictEqual(text.nonce, r.nonce);
  assert.deepStrictEqual(folder(dir), ['lock']);
});

test('acquire while a live pid holds it reports the owner', () => {
  const dir = tmp();
  take(dir, 100);
  const r = take(dir, 200);
  assert.deepStrictEqual(r, { held: false, owner: { pid: 100, bootId: BOOT, since: '2026-12-01T10:00:00.000Z' } });
});

test('a lock naming a dead pid is taken over, and no take file stays', () => {
  const dir = tmp();
  plant(dir, { pid: 999, bootId: BOOT });
  assert.strictEqual(take(dir, 200).held, true);
  assert.strictEqual(JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).pid, 200);
  assert.deepStrictEqual(folder(dir), ['lock']);
});

test('a lock with another boot id is taken over even when its pid is alive', () => {
  const dir = tmp();
  plant(dir, { pid: 100, bootId: 'boot-0' });
  assert.strictEqual(take(dir, 200).held, true);
});

test('a lock that does not parse is taken over', () => {
  const dir = tmp();
  fs.writeFileSync(lockPath(dir), '{"pid":');
  assert.strictEqual(take(dir, 200).held, true);
});

test('release by a non-owner leaves the file; the owner removes it', () => {
  const dir = tmp();
  const mine = take(dir, 100);
  assert.strictEqual(lock.release({ dir, pid: 200, bootId: BOOT, nonce: mine.nonce }), false);
  assert.strictEqual(lock.release({ dir, pid: 100, bootId: BOOT, nonce: 'someone-else' }), false);
  assert.strictEqual(lock.release({ dir, pid: 100, bootId: 'boot-0', nonce: mine.nonce }), false);
  assert.ok(fs.readFileSync(lockPath(dir), 'utf8'));
  assert.strictEqual(lock.release({ dir, pid: 100, bootId: BOOT, nonce: mine.nonce }), true);
  assert.deepStrictEqual(folder(dir), []);
});

test('takeover race: a second contender that finishes inside the first one wins, the first reports held false', () => {
  const dir = tmp();
  plant(dir, { pid: 999, bootId: BOOT });
  let inner = null;
  let fired = false;
  const seamAlive = (pid) => {
    if (pid === 999 && !fired) {
      fired = true; // after the first contender's stale read, before its take
      inner = lock.acquire({ dir, pid: 200, bootId: BOOT, alive, now: NOW });
    }
    return alive(pid);
  };
  const outer = lock.acquire({ dir, pid: 100, bootId: BOOT, alive: seamAlive, now: NOW });
  assert.strictEqual(inner.held, true);
  assert.deepStrictEqual({ held: outer.held, pid: outer.owner.pid }, { held: false, pid: 200 });
  assert.strictEqual(JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).pid, 200);
  assert.deepStrictEqual(folder(dir), ['lock']);
});

test('a take file left by a dead process does not block a takeover', () => {
  const dir = tmp();
  const stale = JSON.stringify({ pid: 999, bootId: BOOT, since: 'x', nonce: 'n0' });
  fs.writeFileSync(lockPath(dir), stale);
  const name = `lock.take-${require('node:crypto').createHash('sha1').update(stale).digest('hex').slice(0, 16)}`;
  fs.writeFileSync(path.join(dir, name), JSON.stringify({ pid: 998, bootId: BOOT, since: 'x', nonce: 'n1' }));
  assert.strictEqual(take(dir, 200).held, true);
  assert.deepStrictEqual(folder(dir), ['lock']);
});

test('a take file held by a live process refuses the takeover and names that process', () => {
  const dir = tmp();
  const stale = JSON.stringify({ pid: 999, bootId: BOOT, since: 'x', nonce: 'n0' });
  fs.writeFileSync(lockPath(dir), stale);
  const name = `lock.take-${require('node:crypto').createHash('sha1').update(stale).digest('hex').slice(0, 16)}`;
  fs.writeFileSync(path.join(dir, name), JSON.stringify({ pid: 300, bootId: BOOT, since: 'x', nonce: 'n1' }));
  const r = take(dir, 200);
  assert.strictEqual(r.held, false);
  assert.strictEqual(r.owner.pid, 300);
});

test('a lock that is a link is refused, not followed', () => {
  const dir = tmp();
  const target = path.join(tmp(), 'elsewhere');
  fs.writeFileSync(target, 'keep');
  fs.symlinkSync(target, lockPath(dir));
  assert.throws(() => take(dir, 100), /link/);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep');
});

test('requests are consumed exactly once, oldest first', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1], unchecked: false }, now: () => 1000 });
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [2], unchecked: true }, now: () => 2000 });
  const first = lock.takeRequests({ dir });
  assert.deepStrictEqual(first.map((r) => r.numbers), [[1], [2]]);
  assert.deepStrictEqual(lock.takeRequests({ dir }), []);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'requests')), []);
});

test('a request file that is not JSON is deleted and reported', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1], unchecked: false } });
  fs.writeFileSync(path.join(dir, 'requests', '000000000000009-abcd.json'), 'not json');
  const got = lock.takeRequests({ dir });
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got.bad.length, 1);
  assert.strictEqual(got.bad[0].file, '000000000000009-abcd.json');
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'requests')), []);
});

test('engineDir: override, HOME, and a missing HOME fails with a named error', () => {
  assert.strictEqual(lock.engineDir({ CLAUDE_TWEAKS_ENGINE_DIR: '/x/y' }), '/x/y');
  assert.strictEqual(lock.engineDir({ HOME: '/h' }), path.join('/h', '.claude-tweaks', 'engine'));
  assert.throws(() => lock.engineDir({}), (e) => e.code === 'ENGINE_NO_HOME' && /HOME/.test(e.message));
});

test('bootId: macOS sysctl through exec, Linux file, nothing readable', () => {
  const exec = (cmd, args) => { assert.deepStrictEqual([cmd, ...args], ['sysctl', '-n', 'kern.boottime']); return '{ sec = 1700000000, usec = 5 } Tue Nov 14 2023'; };
  assert.strictEqual(lock.bootId({ platform: 'darwin', exec }), '1700000000');
  assert.strictEqual(lock.bootId({ platform: 'linux', readFile: () => 'abc-123\n' }), 'abc-123');
  assert.strictEqual(lock.bootId({ platform: 'darwin', exec: () => { throw new Error('no'); }, readFile: () => { throw new Error('no'); } }), 'unknown');
});
