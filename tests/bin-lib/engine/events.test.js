'use strict';
// The engine's event log (#6384).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ev = require(path.join(LIB, 'engine', 'events'));
const { validateEvent } = require(path.join(LIB, 'engine', 'shapes'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-events-')); dirs.push(d); return d; };
const NOW = () => new Date('2026-12-01T10:00:00.000Z');
const started = { repo: 'thn-inc/claude-tweaks', item: 7001, kind: 'started', station: 'build', step: 'implement', try: 1, due: '2026-12-01T10:20:00Z' };
const lines = (dir) => fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('an appended event validates and carries v, key, at, order null and the account', () => {
  const dir = tmp();
  const r = ev.appendEvent({ dir, event: started, now: NOW, account: 'a1' });
  assert.strictEqual(r.written, true);
  const [line] = lines(dir);
  assert.strictEqual(validateEvent(line).ok, true);
  assert.deepStrictEqual({ v: line.v, at: line.at, order: line.order, account: line.account }, { v: 2, at: '2026-12-01T10:00:00.000Z', order: null, account: 'a1' });
  assert.match(line.key, /^[0-9a-f]{16}$/);
  assert.ok(fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').endsWith('}\n'));
});

test('an invalid event throws and writes nothing', () => {
  const dir = tmp();
  assert.throws(() => ev.appendEvent({ dir, event: { ...started, kind: 'nope' }, now: NOW, account: 'a1' }), (e) => e.code === 'EVENT_INVALID' && /kind/.test(e.message));
  assert.throws(() => ev.appendEvent({ dir, event: { ...started, due: undefined }, now: NOW, account: 'a1' }), /due/);
  assert.strictEqual(fs.existsSync(path.join(dir, 'events.jsonl')), false);
});

test('the same move appended twice writes one line; a new move writes another', () => {
  const dir = tmp();
  const first = ev.appendEvent({ dir, event: started, now: NOW, account: 'a1' });
  const again = ev.appendEvent({ dir, event: first.event, now: NOW, account: 'a1' });
  assert.strictEqual(again.written, false);
  assert.strictEqual(lines(dir).length, 1);
  ev.appendEvent({ dir, event: { ...started, try: 2 }, now: NOW, account: 'a1' });
  assert.strictEqual(lines(dir).length, 2);
});

test('only the last 200 lines are checked for the key', () => {
  const dir = tmp();
  const first = ev.appendEvent({ dir, event: started, now: NOW, account: 'a1' });
  for (let i = 0; i < ev.DEDUP_LINES; i++) ev.appendEvent({ dir, event: { ...started, try: i + 2 }, now: NOW, account: 'a1' });
  assert.strictEqual(ev.appendEvent({ dir, event: first.event, now: NOW, account: 'a1' }).written, true);
});

test('an events file that is a link is refused, not followed', () => {
  const dir = tmp();
  const target = path.join(tmp(), 'elsewhere');
  fs.writeFileSync(target, 'keep\n');
  fs.symlinkSync(target, path.join(dir, 'events.jsonl'));
  assert.throws(() => ev.appendEvent({ dir, event: started, now: NOW, account: 'a1' }), /link/);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep\n');
});

test('accountName: variable set, unset with no config dir, unset with CLAUDE_CONFIG_DIR=/a/b/acct', () => {
  assert.deepStrictEqual(ev.accountName({ CLAUDE_TWEAKS_ENGINE_ACCOUNT: 'work', CLAUDE_CONFIG_DIR: '/a/b/acct' }), { name: 'work', source: 'variable' });
  assert.deepStrictEqual(ev.accountName({}), { name: 'primary', source: 'default' });
  assert.deepStrictEqual(ev.accountName({ CLAUDE_CONFIG_DIR: '/a/b/acct' }), { name: 'acct', source: 'config-dir' });
  assert.deepStrictEqual(ev.accountName({ CLAUDE_CONFIG_DIR: '/a/b/acct/' }), { name: 'acct', source: 'config-dir' });
});

const waiting = { repo: null, item: null, kind: 'waiting', reason: 'no-allowance' };

test('a wait writes its event once until it ends, then again', () => {
  const dir = tmp();
  assert.strictEqual(ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' }).written, true);
  assert.strictEqual(ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' }).written, false);
  assert.strictEqual(lines(dir).length, 1);
  assert.strictEqual(ev.endWait({ dir, scope: 'machine' }), true);
  assert.strictEqual(ev.endWait({ dir, scope: 'machine' }), false);
  assert.strictEqual(ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' }).written, true);
  assert.strictEqual(lines(dir).length, 2);
});

test('a crash after the wait was recorded and before its event was appended heals on the next call', () => {
  const dir = tmp();
  const full = ev.completeEvent({ event: waiting, now: NOW, account: 'a1' });
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ machine: { since: full.at, event: full } }));
  assert.deepStrictEqual(ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' }), { written: false, healed: true });
  ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' });
  assert.strictEqual(lines(dir).length, 1);
});

test('an invalid wait event throws and records nothing', () => {
  const dir = tmp();
  assert.throws(() => ev.startWait({ dir, scope: 'machine', event: { ...waiting, reason: 'bored' }, now: NOW, account: 'a1' }), /reason/);
  assert.strictEqual(fs.existsSync(path.join(dir, 'waiting.json')), false);
});
