'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const E = require('../../../plugin/bin/lib/lane/entries');

const ENTRIES_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/entries.js');

function mk(over = {}) {
  return {
    v: 1, id: '1000-' + process.pid + '-abc', kind: 'call', state: 'waiting', pid: process.pid, shellPid: null,
    callId: 'toolu_1', sessionId: 's1', asker: 'main', agentId: null, repositoryKey: '/r/.git', repository: 'r',
    worktree: 'w', commands: ['test'], weight: 2, waitBoundMs: 1000, askedAt: '2026-12-08T10:00:00.000Z',
    startedAt: null, mode: 'recording', ...over,
  };
}

test('newEntryId has the <ms>-<pid>-<random> shape', () => {
  const id = E.newEntryId({ now: 1234, pid: 77 });
  assert.match(id, /^1234-77-[A-Za-z0-9]+$/);
  assert.notEqual(id, E.newEntryId({ now: 1234, pid: 77 }));
});

test('writeEntry refuses an entry without v 1 and a string id', () => {
  const dir = scratchDir('ct-ent-');
  assert.throws(() => E.writeEntry(dir, mk({ v: 2 })), TypeError);
  assert.throws(() => E.writeEntry(dir, mk({ id: 5 })), TypeError);
});

test('writeEntry then readEntries round-trips an entry', () => {
  const dir = scratchDir('ct-ent-');
  const e = mk();
  const p = E.writeEntry(dir, e);
  assert.equal(p, path.join(dir, e.id + '.json'));
  const rows = E.readEntries(dir);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].entry, e);
  assert.equal(rows[0].alive, true);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes('.tmp-')), []);
});

test('readEntries on an absent dir returns [] and does not create it', () => {
  const dir = path.join(scratchDir('ct-ent-'), 'nope');
  assert.deepEqual(E.readEntries(dir), []);
  assert.equal(fs.existsSync(dir), false);
});

test('AC13.1: readEntries reads only <id>.json files', () => {
  const dir = scratchDir('ct-ent-');
  E.writeEntry(dir, mk());
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'hi');
  fs.writeFileSync(path.join(dir, 'x.json.bak'), JSON.stringify(mk({ id: 'x' })));
  const rows = E.readEntries(dir);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].entry.id, mk().id);
});

test('AC13.2: it skips a half-written temporary file, an unparseable file and an entry whose v is not 1', () => {
  const dir = scratchDir('ct-ent-');
  const a = path.join(dir, 'a.json.tmp-' + process.pid);
  const b = path.join(dir, 'b.json');
  const c = path.join(dir, 'c.json');
  fs.writeFileSync(a, '{"v":1,"id":"a"');
  fs.writeFileSync(b, '{');
  fs.writeFileSync(c, JSON.stringify(mk({ id: 'c', v: 2 })));
  assert.deepEqual(E.readEntries(dir), []);
  for (const p of [a, b, c]) assert.ok(fs.existsSync(p), p);
});

test('AC13.3: an entry whose pid is dead is marked alive: false and left on disk', () => {
  const dir = scratchDir('ct-ent-');
  const p = E.writeEntry(dir, mk({ pid: 999999 }));
  const rows = E.readEntries(dir, { isPidAlive: (x) => x !== 999999 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].alive, false);
  assert.ok(fs.existsSync(p));
});

test("AC13.4: tmp- and removing- files of a dead pid are deleted, a live pid's are left", () => {
  const dir = scratchDir('ct-ent-');
  const names = ['d.json.tmp-999999', 'e.json.removing-999999', 'f.json.tmp-' + process.pid,
    'g.json.removing-' + process.pid, 'h.json.tmp-x'];
  for (const n of names) fs.writeFileSync(path.join(dir, n), '{}');
  E.readEntries(dir, { isPidAlive: (x) => x !== 999999 });
  const left = fs.readdirSync(dir).sort();
  assert.deepEqual(left, names.slice(2).sort());
});

test('updateEntry rewrites the whole entry and keeps v and id', () => {
  const dir = scratchDir('ct-ent-');
  const e = mk();
  const p = E.writeEntry(dir, e);
  const out = E.updateEntry(p, { state: 'running', startedAt: '2026-12-08T10:01:00.000Z', v: 9, id: 'other' });
  const disk = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.deepEqual(out, disk);
  assert.equal(disk.state, 'running');
  assert.equal(disk.startedAt, '2026-12-08T10:01:00.000Z');
  assert.equal(disk.v, 1);
  assert.equal(disk.id, e.id);
  assert.deepEqual(fs.readdirSync(dir), [e.id + '.json']);
});

test('takeForRemoval returns the entry once and null after', () => {
  const dir = scratchDir('ct-ent-');
  const e = mk();
  const p = E.writeEntry(dir, e);
  assert.deepEqual(E.takeForRemoval(p), e);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(E.takeForRemoval(p), null);
});

test('AC12.1: takeForRemoval from 8 child processes at once hands the entry to exactly one', async () => {
  const dir = scratchDir('ct-ent-');
  const e = mk();
  const p = E.writeEntry(dir, e);
  const script = 'const E=require(process.argv[1]);const goAt=Number(process.argv[3]);'
    + 'while(Date.now()<goAt){}'
    + 'process.stdout.write(JSON.stringify(E.takeForRemoval(process.argv[2])));';
  const goAt = String(Date.now() + 1500);
  const runs = Array.from({ length: 8 }, () => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['-e', script, ENTRIES_JS, p, goAt], { windowsHide: true });
    let out = '';
    let err = '';
    c.stdout.on('data', (b) => { out += b; });
    c.stderr.on('data', (b) => { err += b; });
    c.on('error', reject);
    c.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('child exit ' + code + ': ' + err))));
  }));
  const outs = (await Promise.all(runs)).map((s) => JSON.parse(s));
  const winners = outs.filter((o) => o !== null);
  assert.equal(winners.length, 1);
  assert.deepEqual(winners[0], e);
  assert.equal(outs.filter((o) => o === null).length, 7);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("AC12.3: a competing taker inside the winner's read gets null", () => {
  const dir = scratchDir('ct-ent-');
  const e = mk();
  const p = E.writeEntry(dir, e);
  let inner;
  let calls = 0;
  const readFileSync = (...a) => {
    if (++calls === 1) inner = E.takeForRemoval(p);
    return fs.readFileSync(...a);
  };
  const outer = E.takeForRemoval(p, { readFileSync });
  assert.equal(inner, null);
  assert.deepEqual(outer, e);
  assert.deepEqual(fs.readdirSync(dir), []);
});
