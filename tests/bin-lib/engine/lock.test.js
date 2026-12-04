'use strict';
// The engine's machine lock and hand-over requests (#6384).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const lock = require(path.join(LIB, 'engine', 'lock'));
const liveness = require(path.join(LIB, 'engine', 'liveness'));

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
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1] }, now: () => 1000 });
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [2] }, now: () => 2000 });
  const first = lock.takeRequests({ dir, save: () => {} });
  assert.deepStrictEqual(first.map((r) => r.numbers), [[1], [2]]);
  assert.deepStrictEqual(lock.takeRequests({ dir, save: () => {} }), []);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'requests')), []);
});

test('a request file that is not JSON is deleted and reported', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1] } });
  fs.writeFileSync(path.join(dir, 'requests', '000000000000009-abcd.json'), 'not json');
  const got = lock.takeRequests({ dir, save: () => {} });
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got.bad.length, 1);
  assert.strictEqual(got.bad[0].file, '000000000000009-abcd.json');
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'requests')), []);
});

test('the reason a request does not parse is one printable line that quotes no file bytes', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'requests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'requests', '000000000000009-abcd.json'), '{"secret-token-abc":\n\x1b[31m bad');
  const got = lock.takeRequests({ dir, save: () => {} });
  assert.strictEqual(got.bad.length, 1);
  const err = got.bad[0].error;
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(err), JSON.stringify(err));
  assert.ok(!err.includes('secret-token-abc'), err);
  assert.ok(err.length > 0 && err.length <= 80, err);
});

test('a request that is JSON but not an object is bad and deleted, never saved', () => {
  const dir = tmp();
  const reqs = path.join(dir, 'requests');
  fs.mkdirSync(reqs);
  ['null', '[]', '5'].forEach((body, i) => fs.writeFileSync(path.join(reqs, `00000000000000${i}-abcd.json`), body));
  const saved = [];
  const got = lock.takeRequests({ dir, save: (r) => saved.push(r) });
  assert.deepStrictEqual([[...got], saved], [[], []]);
  assert.deepStrictEqual(got.bad.map((b) => b.error), ['not an object', 'not an object', 'not an object']);
  assert.deepStrictEqual(fs.readdirSync(reqs), []);
});

test('engineDir: override, HOME, and a missing HOME fails with a named error', () => {
  assert.strictEqual(lock.engineDir({ CLAUDE_TWEAKS_ENGINE_DIR: '/x/y' }), '/x/y');
  assert.strictEqual(lock.engineDir({ HOME: '/h' }), path.join('/h', '.claude-tweaks', 'engine'));
  assert.throws(() => lock.engineDir({}), (e) => e.code === 'ENGINE_NO_HOME' && /HOME/.test(e.message));
});

test('bootId: macOS boot session uuid through /usr/sbin/sysctl, Linux file, nothing readable is null', () => {
  const uuid = '2F1A5C3E-0B7D-4C58-9E21-6A0D3B8F4E19';
  const exec = (cmd, args) => { assert.deepStrictEqual([cmd, ...args], ['/usr/sbin/sysctl', '-n', 'kern.bootsessionuuid']); return `${uuid}\n`; };
  assert.strictEqual(lock.bootId({ platform: 'darwin', exec }), uuid);
  // a value that is not a uuid is not taken
  assert.strictEqual(lock.bootId({ platform: 'darwin', exec: () => '{ sec = 170 }', readFile: () => { throw new Error('no'); } }), null);
  assert.strictEqual(lock.bootId({ platform: 'linux', readFile: () => 'abc-123\n' }), 'abc-123');
  assert.strictEqual(lock.bootId({ platform: 'darwin', exec: () => { throw new Error('no'); }, readFile: () => { throw new Error('no'); } }), null);
});

test('an unreadable boot id never makes a live lock stale, on either side', () => {
  const dir = tmp();
  assert.strictEqual(lock.acquire({ dir, pid: 100, bootId: '170', alive, now: NOW }).held, true);
  const r = lock.acquire({ dir, pid: 200, bootId: null, alive, now: NOW });
  assert.deepStrictEqual({ held: r.held, pid: r.owner.pid }, { held: false, pid: 100 });
  const dir2 = tmp();
  assert.strictEqual(lock.acquire({ dir: dir2, pid: 100, bootId: null, alive, now: NOW }).held, true);
  assert.strictEqual(lock.acquire({ dir: dir2, pid: 200, bootId: '170', alive, now: NOW }).held, false);
});

test('two or more dead take files in a chain do not block a takeover', () => {
  const dir = tmp();
  const h = (t) => `lock.take-${require('node:crypto').createHash('sha1').update(t).digest('hex').slice(0, 16)}`;
  const stale = JSON.stringify({ pid: 999, bootId: BOOT, since: 'x', nonce: 'n0' });
  const t1 = JSON.stringify({ pid: 998, bootId: BOOT, since: 'x', nonce: 'n1' });
  const t2 = JSON.stringify({ pid: 997, bootId: BOOT, since: 'x', nonce: 'n2' });
  fs.writeFileSync(lockPath(dir), stale);
  fs.writeFileSync(path.join(dir, h(stale)), t1);
  fs.writeFileSync(path.join(dir, h(t1)), t2);
  assert.strictEqual(take(dir, 200).held, true);
  assert.deepStrictEqual(folder(dir), ['lock']);
});

test('a take file from another boot is dead even when its pid is alive; one from this boot with a live pid blocks', () => {
  const dir = tmp();
  const stale = JSON.stringify({ pid: 999, bootId: BOOT, since: 'x', nonce: 'n0' });
  fs.writeFileSync(lockPath(dir), stale);
  const name = `lock.take-${require('node:crypto').createHash('sha1').update(stale).digest('hex').slice(0, 16)}`;
  fs.writeFileSync(path.join(dir, name), JSON.stringify({ pid: 300, bootId: 'boot-0', since: 'x', nonce: 'n1' }));
  assert.strictEqual(take(dir, 200).held, true);
});

test('a take file whose boot id is unknown, with a live pid, blocks a takeover', () => {
  const dir = tmp();
  const stale = JSON.stringify({ pid: 999, bootId: BOOT, since: 'x', nonce: 'n0' });
  fs.writeFileSync(lockPath(dir), stale);
  const name = `lock.take-${require('node:crypto').createHash('sha1').update(stale).digest('hex').slice(0, 16)}`;
  fs.writeFileSync(path.join(dir, name), JSON.stringify({ pid: 300, bootId: null, since: 'x', nonce: 'n1' }));
  const r = take(dir, 200);
  assert.deepStrictEqual({ held: r.held, pid: r.owner.pid }, { held: false, pid: 300 });
});

test('a failure after winning the take keeps every take file: refused while its owner lives, taken over once it is gone', () => {
  const dir = tmp();
  const stale = JSON.stringify({ pid: 999, bootId: BOOT, since: 'x', nonce: 'n0' });
  const h = (t) => `lock.take-${require('node:crypto').createHash('sha1').update(t).digest('hex').slice(0, 16)}`;
  const deadTake = JSON.stringify({ pid: 998, bootId: BOOT, since: 'x', nonce: 'n1' });
  fs.writeFileSync(lockPath(dir), stale);
  fs.writeFileSync(path.join(dir, h(stale)), deadTake);
  const real = fs.renameSync;
  fs.renameSync = () => { const e = new Error('EIO'); e.code = 'EIO'; throw e; };
  try { assert.throws(() => take(dir, 200), /EIO/); } finally { fs.renameSync = real; }
  assert.deepStrictEqual(folder(dir), ['lock', h(stale), h(deadTake)].sort());
  const retry = take(dir, 200); // the thrower's own live take file refuses it too
  assert.deepStrictEqual({ held: retry.held, pid: retry.owner.pid }, { held: false, pid: 200 });
  assert.strictEqual(take(dir, 300, { alive: (pid) => pid === 300 }).held, true);
  assert.deepStrictEqual(folder(dir), ['lock']);
});

test('takeover race: a contender whose rename fails while a second one reads its take file leaves one holder', () => {
  const dir = tmp();
  plant(dir, { pid: 999, bootId: BOOT });
  const real = { rename: fs.renameSync, unlink: fs.unlinkSync };
  const afterTheRead = []; // A's removals of take files, held back until B has read A's take text
  let exited = false;
  let ran = false;
  let c = null;
  const isAlive = (pid) => alive(pid) && !(exited && pid === 100);
  const runA = () => {
    fs.renameSync = () => { const e = new Error('EIO'); e.code = 'EIO'; throw e; };
    fs.unlinkSync = (f) => (path.basename(f).startsWith('lock.take-') ? afterTheRead.push(f) : real.unlink(f));
    try { assert.throws(() => take(dir, 100), /EIO/); } finally { fs.unlinkSync = real.unlink; }
    fs.renameSync = (from, to) => { // B's rename: C runs to completion first
      fs.renameSync = real.rename;
      c = take(dir, 300, { alive: isAlive });
      return real.rename(from, to);
    };
  };
  const aliveForB = (pid) => {
    if (pid === 999 && !ran) { ran = true; runA(); } // after B's stale read, before its take
    if (pid === 100 && !exited) { exited = true; afterTheRead.forEach((f) => real.unlink(f)); } // B has read A's take text; A exits
    return isAlive(pid);
  };
  let b;
  try { b = take(dir, 200, { alive: aliveForB }); } finally { fs.renameSync = real.rename; fs.unlinkSync = real.unlink; }
  assert.strictEqual(exited, true);
  assert.deepStrictEqual({ b: b.held, c: c.held, cSees: c.owner && c.owner.pid }, { b: true, c: false, cSees: 200 });
  assert.strictEqual(JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).pid, 200);
  assert.deepStrictEqual(folder(dir), ['lock']);
});

test('the winner finding the lock gone or stale retries and ends up holding it', () => {
  const dir = tmp();
  plant(dir, { pid: 999, bootId: BOOT });
  let fired = false;
  const seamAlive = (pid) => {
    if (pid === 999 && !fired) { fired = true; fs.unlinkSync(lockPath(dir)); } // the lock vanishes after the stale read
    return alive(pid);
  };
  const r = lock.acquire({ dir, pid: 100, bootId: BOOT, alive: seamAlive, now: NOW });
  assert.strictEqual(r.held, true);
});

test('the winner finding the lock replaced by a different dead owner retries and ends up holding it', () => {
  const dir = tmp();
  plant(dir, { pid: 999, bootId: BOOT });
  let fired = false;
  const seamAlive = (pid) => {
    if (pid === 999 && !fired) { fired = true; plant(dir, { pid: 998, bootId: BOOT, nonce: 'n9' }); } // another dead owner, after our stale read
    return alive(pid);
  };
  const r = lock.acquire({ dir, pid: 100, bootId: BOOT, alive: seamAlive, now: NOW });
  assert.strictEqual(r.held, true);
  assert.strictEqual(JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).pid, 100);
  assert.deepStrictEqual(folder(dir), ['lock']);
});

test('machineId is a random uuid, made once in a private file; every later call reads the same one', () => {
  const dir = path.join(tmp(), 'engine'); // not there yet
  const id = lock.machineId(dir);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const file = path.join(dir, 'machine-id');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), `${id}\n`);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  assert.strictEqual(lock.machineId(dir), id);
  assert.deepStrictEqual(folder(dir), ['machine-id'], 'no temporary file stays');
  assert.notStrictEqual(lock.machineId(path.join(tmp(), 'engine')), id);
});

test('machineId: the command that loses the race to create the file reads the winner\'s id', () => {
  const dir = tmp();
  const real = fs.linkSync;
  let winner = null;
  fs.linkSync = (from, to) => { fs.linkSync = real; winner = lock.machineId(dir); return real(from, to); };
  let mine;
  try { mine = lock.machineId(dir); } finally { fs.linkSync = real; }
  assert.ok(winner);
  assert.strictEqual(mine, winner);
  assert.strictEqual(lock.machineId(dir), winner);
  assert.deepStrictEqual(folder(dir), ['machine-id']);
});

test('machineId: a file that holds no id, or a link, is a named error and is left as it is', () => {
  for (const text of ['', 'not an id\n']) {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'machine-id'), text);
    assert.throws(() => lock.machineId(dir), (e) => e.code === 'ENGINE_MACHINE_ID' && e.message.includes('machine-id') && !/[\r\n]/.test(e.message));
    assert.strictEqual(fs.readFileSync(path.join(dir, 'machine-id'), 'utf8'), text);
  }
  if (process.platform === 'win32') return;
  const dir = tmp();
  fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(dir, 'machine-id'));
  assert.throws(() => lock.machineId(dir), { code: 'ENGINE_FILE_IS_LINK' });
});

test('sameBoot: null is the only unknown; a missing field is not', () => {
  assert.deepStrictEqual([lock.sameBoot(null, 'a'), lock.sameBoot('a', null), lock.sameBoot(null, null), lock.sameBoot('a', 'a')], [true, true, true, true]);
  assert.deepStrictEqual([lock.sameBoot('a', 'b'), lock.sameBoot(undefined, 'a'), lock.sameBoot('a', undefined)], [false, false, false]);
});

test('a lock without a boot id field is stale even with a live pid; acquire refuses an undefined boot id', () => {
  const dir = tmp();
  fs.writeFileSync(lockPath(dir), JSON.stringify({ pid: 100, since: 'x', nonce: 'n0' }));
  assert.strictEqual(take(dir, 200).held, true);
  assert.throws(() => lock.acquire({ dir: tmp(), pid: 100, bootId: undefined, alive, now: NOW }), (e) => e.code === 'ENGINE_BAD_BOOT_ID');
});

test('takeRequests needs save', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1] } });
  assert.throws(() => lock.takeRequests({ dir, save: undefined }), (e) => e.code === 'ENGINE_SAVE_REQUIRED');
  assert.strictEqual(fs.readdirSync(path.join(dir, 'requests')).length, 1);
});

test('a directory or a link named like a request is reported bad without blocking the others', () => {
  const dir = tmp();
  const reqs = path.join(dir, 'requests');
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1] }, now: () => 1000 });
  fs.mkdirSync(path.join(reqs, '000000000000500-aaaa.json'));
  fs.writeFileSync(path.join(reqs, '000000000000500-aaaa.json', 'inner'), 'x');
  fs.mkdirSync(path.join(reqs, '000000000000600-bbbb.json'));
  const target = path.join(tmp(), 'elsewhere');
  fs.writeFileSync(target, 'keep');
  fs.symlinkSync(target, path.join(reqs, '000000000000700-cccc.json'));
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [2] }, now: () => 5000000000000 });
  const got = lock.takeRequests({ dir, save: () => {} });
  assert.deepStrictEqual(got.map((r) => r.numbers), [[1], [2]]);
  assert.deepStrictEqual(got.bad.map((b) => [b.file, b.error]).sort(), [['000000000000500-aaaa.json', 'not a regular file'], ['000000000000600-bbbb.json', 'not a regular file'], ['000000000000700-cccc.json', 'not a regular file']]);
  assert.deepStrictEqual(fs.readdirSync(reqs), ['000000000000500-aaaa.json']); // the one with a file in it stays
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep');
  assert.strictEqual(lock.takeRequests({ dir, save: () => {} }).bad.length, 1); // reported again, not thrown
});

test('a throw partway through takeRequests loses nothing: saved ones are gone, the rest and the bad ones stay', () => {
  const dir = tmp();
  const reqs = path.join(dir, 'requests');
  for (const n of [1, 2, 3]) lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [n] }, now: () => n * 1000 });
  fs.writeFileSync(path.join(reqs, '000000000000009-abcd.json'), 'not json');
  const saved = [];
  assert.throws(() => lock.takeRequests({ dir, save: (r) => { if (r.numbers[0] === 2) throw new Error('disk full'); saved.push(r.numbers[0]); } }), /disk full/);
  assert.deepStrictEqual(saved, [1]);
  assert.deepStrictEqual(fs.readdirSync(reqs).length, 3); // request 2, request 3 and the bad file
  const again = lock.takeRequests({ dir, save: () => {} });
  assert.deepStrictEqual(again.map((r) => r.numbers[0]), [2, 3]);
  assert.strictEqual(again.bad.length, 1);
});

test('takeRequests saves each request before deleting its file; a failing save leaves the file', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1] } });
  const seen = [];
  const got = lock.takeRequests({ dir, save: (req, name) => seen.push([req.numbers, fs.existsSync(path.join(dir, 'requests', name))]) });
  assert.deepStrictEqual(seen, [[[1], true]]);
  assert.strictEqual(got.length, 1);
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [2] } });
  assert.throws(() => lock.takeRequests({ dir, save: () => { throw new Error('disk full'); } }), /disk full/);
  assert.strictEqual(fs.readdirSync(path.join(dir, 'requests')).length, 1);
  assert.deepStrictEqual(lock.takeRequests({ dir, save: () => {} }).map((r) => r.numbers), [[2]]);
});

test('a read error on a later request leaves every file, the earlier ones too, and saves nothing', () => {
  const dir = tmp();
  for (const n of [1, 2]) lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [n] }, now: () => n * 1000 });
  const second = fs.readdirSync(path.join(dir, 'requests')).sort()[1];
  const real = fs.readFileSync;
  fs.readFileSync = (f, ...rest) => { if (String(f).endsWith(second)) { const e = new Error('EMFILE'); e.code = 'EMFILE'; throw e; } return real(f, ...rest); };
  const saved = [];
  try { assert.throws(() => lock.takeRequests({ dir, save: (r) => saved.push(r) }), /EMFILE/); } finally { fs.readFileSync = real; }
  assert.deepStrictEqual(saved, []);
  assert.strictEqual(fs.readdirSync(path.join(dir, 'requests')).length, 2);
});

test('a read error on a request is not "bad": it propagates and the file stays', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1] } });
  const real = fs.readFileSync;
  fs.readFileSync = (f, ...rest) => { if (String(f).includes(path.join('requests', ''))) { const e = new Error('EMFILE'); e.code = 'EMFILE'; throw e; } return real(f, ...rest); };
  try { assert.throws(() => lock.takeRequests({ dir, save: () => {} }), /EMFILE/); } finally { fs.readFileSync = real; }
  assert.strictEqual(fs.readdirSync(path.join(dir, 'requests')).length, 1);
});

test('a take chain of TAKE_CHAIN_LIMIT dead owners throws ENGINE_TAKEOVER_STUCK naming the files, and removes nothing', () => {
  const dir = tmp();
  const h = (t) => `lock.take-${require('node:crypto').createHash('sha1').update(t).digest('hex').slice(0, 16)}`;
  const stale = JSON.stringify({ pid: 999, bootId: BOOT, since: 'x', nonce: 'n0' });
  fs.writeFileSync(lockPath(dir), stale);
  let prev = stale;
  const names = [];
  for (let i = 0; i < 16; i++) { // a literal: raising TAKE_CHAIN_LIMIT leaves a free name at the end, and the takeover wins
    const text = JSON.stringify({ pid: 900 + i, bootId: BOOT, since: 'x', nonce: `c${i}` });
    fs.writeFileSync(path.join(dir, h(prev)), text);
    names.push(h(prev));
    prev = text;
  }
  assert.throws(() => take(dir, 200), (e) => e.code === 'ENGINE_TAKEOVER_STUCK' && names.every((n) => e.message.includes(n)) && e.message.includes(dir));
  assert.deepStrictEqual(folder(dir), ['lock', ...names].sort());
});

test('a saved request file that is already gone is not an error', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1] } });
  const got = lock.takeRequests({ dir, save: (r, name) => fs.unlinkSync(path.join(dir, 'requests', name)) });
  assert.strictEqual(got.length, 1);
});

test('an unlink error on a saved request propagates', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [1] } });
  const real = fs.unlinkSync;
  fs.unlinkSync = () => { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; };
  try { assert.throws(() => lock.takeRequests({ dir, save: () => {} }), /EACCES/); } finally { fs.unlinkSync = real; }
});

test('a request file that vanishes between the listing and its check is skipped, not bad', () => {
  const dir = tmp();
  for (const n of [1, 2]) lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [n] }, now: () => n * 1000 });
  const first = fs.readdirSync(path.join(dir, 'requests')).sort()[0];
  const real = fs.lstatSync;
  fs.lstatSync = (f, ...rest) => { if (String(f).endsWith(first)) fs.unlinkSync(f); return real(f, ...rest); };
  let got;
  try { got = lock.takeRequests({ dir, save: () => {} }); } finally { fs.lstatSync = real; }
  assert.deepStrictEqual(got.map((r) => r.numbers), [[2]]);
  assert.deepStrictEqual(got.bad, []);
});

test('a request whose type cannot be read is not "bad": it throws, saves nothing and every file stays', () => {
  const dir = tmp();
  for (const n of [1, 2]) lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [n] }, now: () => n * 1000 });
  const second = fs.readdirSync(path.join(dir, 'requests')).sort()[1];
  const real = fs.lstatSync;
  fs.lstatSync = (f, ...rest) => { if (String(f).endsWith(second)) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return real(f, ...rest); };
  const saved = [];
  try { assert.throws(() => lock.takeRequests({ dir, save: (r) => saved.push(r) }), (e) => e.code === 'ENGINE_REQUEST_UNREADABLE' && /EIO/.test(e.message)); } finally { fs.lstatSync = real; }
  assert.deepStrictEqual(saved, []);
  assert.strictEqual(fs.readdirSync(path.join(dir, 'requests')).length, 2);
});

test('a request carrying unchecked from an older engine once is taken as a plain request', () => {
  const dir = tmp();
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [3], unchecked: true } });
  const saved = [];
  const got = lock.takeRequests({ dir, save: (r) => saved.push(r) });
  assert.deepStrictEqual(saved.map((r) => r.numbers), [[3]]);
  assert.deepStrictEqual(got.bad, []);
});

test('a wrong-shaped request is reported bad and removed, never saved, and does not block a valid one behind it', () => {
  const dir = tmp();
  const bads = [{ repo: 'a/b', numbers: ['7'] }, { repo: 'a/b', numbers: 7 }, { repo: 5, numbers: [1] }, { repo: 'a/b', numbers: [] }];
  for (const request of bads) lock.writeRequest({ dir, request });
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [9] } });
  const saved = [];
  const got = lock.takeRequests({ dir, save: (r) => saved.push(r) });
  assert.deepStrictEqual(saved.map((r) => r.numbers), [[9]]);
  assert.strictEqual(got.bad.length, bads.length);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'requests')), []);
});

const readLockJson = (dir) => JSON.parse(fs.readFileSync(lockPath(dir), 'utf8'));
const PICKED = { picked: true, ccRouter: '/opt/bin/cc-router' };

test('AC6.1: a lock carrying accounts round-trips through acquire, parseOwner, takeover and release', () => {
  const dir = tmp();
  const r = take(dir, 100, { accounts: PICKED });
  assert.deepStrictEqual(readLockJson(dir).accounts, PICKED);
  assert.notStrictEqual(lock.parseOwner(fs.readFileSync(lockPath(dir), 'utf8')), null);
  assert.strictEqual(lock.release({ dir, pid: 100, bootId: BOOT, nonce: r.nonce }), true);
  plant(dir, { pid: 999, bootId: BOOT, accounts: PICKED });
  assert.strictEqual(take(dir, 200, { accounts: { picked: false } }).held, true);
  assert.deepStrictEqual(readLockJson(dir).accounts, { picked: false });
});

test('acquire without accounts writes today\'s exact lock keys', () => {
  const dir = tmp();
  take(dir, 100);
  assert.deepStrictEqual(Object.keys(readLockJson(dir)), ['pid', 'bootId', 'since', 'nonce']);
});

test('acquire drops a malformed accounts rather than writing it', () => {
  const bad = [{ picked: 'yes' }, { picked: true }, { picked: true, ccRouter: '' }, { picked: true, ccRouter: 5 }, { picked: false, ccRouter: '/x' }, { picked: 'yes', ccRouter: '/x' }, { picked: true, ccRouter: '/x', note: 1 }, { picked: false, note: 1 }, [], Object.assign([], { picked: false }), null, { picked: 0 }, { x: 1 }];
  for (const accounts of bad) {
    const dir = tmp();
    take(dir, 100, { accounts });
    assert.deepStrictEqual(Object.keys(readLockJson(dir)), ['pid', 'bootId', 'since', 'nonce'], JSON.stringify(accounts));
  }
});

test('validAccounts rejects a function even when it carries picked (JSON would drop it, so acquire cannot show it)', () => {
  assert.strictEqual(lock.validAccounts(Object.assign(() => {}, { picked: false })), false);
});

test('AC3.2: the owner acquire reports on held: false carries no accounts', () => {
  const dir = tmp();
  take(dir, 100, { accounts: PICKED });
  const r = take(dir, 200);
  assert.deepStrictEqual(r.owner, { pid: 100, bootId: BOOT, since: '2026-12-01T10:00:00.000Z' });
});

test('AC3.2: engineRunning returns the recorded accounts beside an owner without them', () => {
  const dir = tmp();
  take(dir, 100, { accounts: PICKED });
  const r = liveness.engineRunning({ dir, bootId: BOOT, alive });
  assert.strictEqual(r.running, true);
  assert.deepStrictEqual(r.accounts, PICKED);
  assert.deepStrictEqual(Object.keys(r.owner).sort(), ['bootId', 'pid', 'since']);
});

test('engineRunning reads no accounts from an older lock or a malformed one', () => {
  const dir = tmp();
  fs.writeFileSync(lockPath(dir), JSON.stringify({ pid: 100, bootId: BOOT }));
  assert.strictEqual(liveness.engineRunning({ dir, bootId: BOOT, alive }).accounts, null);
  fs.writeFileSync(lockPath(dir), JSON.stringify({ pid: 100, bootId: BOOT, accounts: { picked: true } }));
  const r = liveness.engineRunning({ dir, bootId: BOOT, alive });
  assert.strictEqual(r.accounts, null);
  assert.strictEqual(r.running, true);
  assert.strictEqual(liveness.engineRunning({ dir: tmp(), bootId: BOOT, alive }).accounts, null);
});

test('engineRunning reads no accounts from a lock whose engine is not running', () => {
  const dir = tmp();
  take(dir, 100, { accounts: PICKED });
  const dead = liveness.engineRunning({ dir, bootId: BOOT, alive: () => false });
  assert.strictEqual(dead.running, false);
  assert.strictEqual(dead.accounts, null);
  const otherBoot = liveness.engineRunning({ dir, bootId: 'boot-other', alive });
  assert.strictEqual(otherBoot.running, false);
  assert.strictEqual(otherBoot.accounts, null);
});
