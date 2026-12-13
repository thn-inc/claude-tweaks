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

test('a wait whose reason changes is written again; the old one is not repeated', () => {
  const dir = tmp();
  ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' });
  const r = ev.startWait({ dir, scope: 'machine', event: { ...waiting, reason: 'tokens' }, now: NOW, account: 'a1' });
  assert.strictEqual(r.written, true);
  assert.deepStrictEqual(lines(dir).map((l) => l.reason), ['no-allowance', 'tokens']);
  assert.strictEqual(ev.startWait({ dir, scope: 'machine', event: { ...waiting, reason: 'tokens' }, now: NOW, account: 'a1' }).written, false);
  assert.strictEqual(lines(dir).length, 2);
});

test('a new reason settles an old wait that was recorded but never appended, so its event is not lost', () => {
  const dir = tmp();
  const old = ev.completeEvent({ event: waiting, now: NOW, account: 'a1' });
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ machine: { since: old.at, event: old, appended: false } }));
  const r = ev.startWait({ dir, scope: 'machine', event: { ...waiting, reason: 'tokens' }, now: NOW, account: 'a1' });
  assert.deepStrictEqual(r, { written: true, healed: true });
  assert.deepStrictEqual(lines(dir).map((l) => l.reason), ['no-allowance', 'tokens']);
  assert.strictEqual(lines(dir)[0].key, old.key);
});

test('a running wait is not written again after 200 other events', () => {
  const dir = tmp();
  ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' });
  for (let i = 0; i < ev.DEDUP_LINES + 5; i++) ev.appendEvent({ dir, event: { ...started, try: i + 1 }, now: NOW, account: 'a1' });
  const r = ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' });
  assert.deepStrictEqual(r, { written: false, healed: false });
  assert.strictEqual(lines(dir).filter((l) => l.kind === 'waiting').length, 1);
});

test('endWait after a crash between the record and the append still writes the wait event', () => {
  const dir = tmp();
  const full = ev.completeEvent({ event: waiting, now: NOW, account: 'a1' });
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ machine: { since: full.at, event: full, appended: false } }));
  assert.strictEqual(ev.endWait({ dir, scope: 'machine', now: NOW, account: 'a1' }), true);
  assert.strictEqual(lines(dir).length, 1);
  assert.deepStrictEqual(ev.readWaiting(dir), {});
});

const cleared = { repo: 'thn-inc/claude-tweaks', item: null, kind: 'cleared', reason: 'setup', cause: 'base-failed', base: 'a'.repeat(40) };

test('endWait with an event appends it once before the scope goes', () => {
  const dir = tmp();
  ev.startWait({ dir, scope: 'base:thn-inc/claude-tweaks', event: waiting, now: NOW, account: 'a1' });
  assert.strictEqual(ev.endWait({ dir, scope: 'base:thn-inc/claude-tweaks', now: NOW, account: 'a1', event: cleared }), true);
  assert.deepStrictEqual(lines(dir).map((l) => l.kind), ['waiting', 'cleared']);
  assert.deepStrictEqual(ev.readWaiting(dir), {});
  assert.strictEqual(ev.endWait({ dir, scope: 'base:thn-inc/claude-tweaks', now: NOW, account: 'a1', event: cleared }), false);
  assert.strictEqual(lines(dir).length, 2);
});

test('a record left with ending (a kill after the write) appends the stored event, same key, on the next endWait', () => {
  const dir = tmp();
  const wait = ev.completeEvent({ event: waiting, now: NOW, account: 'a1' });
  const ending = ev.completeEvent({ event: cleared, now: NOW, account: 'a1' });
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ machine: { since: wait.at, event: wait, appended: true, ending } }));
  assert.strictEqual(ev.endWait({ dir, scope: 'machine', now: NOW, account: 'a1', event: { ...cleared, base: 'b'.repeat(40) } }), true);
  assert.deepStrictEqual(lines(dir).map((l) => l.key), [ending.key]);
  assert.strictEqual(lines(dir)[0].base, 'a'.repeat(40));
  assert.deepStrictEqual(ev.readWaiting(dir), {});
});

test('a record whose ending was already appended before the kill leaves exactly one line with that key', () => {
  const dir = tmp();
  const wait = ev.completeEvent({ event: waiting, now: NOW, account: 'a1' });
  const ending = ev.completeEvent({ event: cleared, now: NOW, account: 'a1' });
  ev.appendEvent({ dir, event: ending, now: NOW, account: 'a1' });
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ machine: { since: wait.at, event: wait, appended: true, ending } }));
  assert.strictEqual(ev.endWait({ dir, scope: 'machine', now: NOW, account: 'a1', event: cleared }), true);
  assert.deepStrictEqual(lines(dir).map((l) => l.key), [ending.key]);
  assert.deepStrictEqual(ev.readWaiting(dir), {});
});

test('startWait over a record left with ending appends the cleared event, then writes the new waiting event', () => {
  const dir = tmp();
  const wait = ev.completeEvent({ event: waiting, now: NOW, account: 'a1' });
  const ending = ev.completeEvent({ event: cleared, now: NOW, account: 'a1' });
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ machine: { since: wait.at, event: wait, appended: true, ending } }));
  assert.strictEqual(ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' }).written, true);
  assert.deepStrictEqual(lines(dir).map((l) => l.kind), ['cleared', 'waiting']);
  assert.strictEqual(ev.readWaiting(dir).machine.ending, undefined);
});

test('an ending event that fails validateEvent throws and leaves the wait open', () => {
  const dir = tmp();
  ev.startWait({ dir, scope: 'machine', event: waiting, now: NOW, account: 'a1' });
  assert.throws(() => ev.endWait({ dir, scope: 'machine', now: NOW, account: 'a1', event: { ...cleared, base: 'nope' } }), /base/);
  assert.deepStrictEqual(Object.keys(ev.readWaiting(dir)), ['machine']);
  assert.strictEqual(ev.readWaiting(dir).machine.ending, undefined);
  assert.strictEqual(lines(dir).length, 1);
});

test('an append after a cut-off last line, or a last line missing its newline, lands on a line of its own', () => {
  const file = (dir) => path.join(dir, 'events.jsonl');
  const dir = tmp();
  const first = ev.appendEvent({ dir, event: started, now: NOW, account: 'a1' }).event;
  fs.appendFileSync(file(dir), '{"v":2,"key":"cut');
  ev.appendEvent({ dir, event: { ...started, try: 2 }, now: NOW, account: 'a1' });
  const text = fs.readFileSync(file(dir), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(text.length, 3);
  assert.deepStrictEqual([JSON.parse(text[0]).key, JSON.parse(text[2]).try], [first.key, 2]);
  const dir2 = tmp();
  const a = ev.appendEvent({ dir: dir2, event: started, now: NOW, account: 'a1' }).event;
  fs.writeFileSync(file(dir2), JSON.stringify(a)); // complete line, newline lost
  assert.strictEqual(ev.appendEvent({ dir: dir2, event: a, now: NOW, account: 'a1' }).written, false); // its key still counts
  ev.appendEvent({ dir: dir2, event: { ...started, try: 2 }, now: NOW, account: 'a1' });
  assert.deepStrictEqual(lines(dir2).map((l) => l.try), [1, 2]);
});

test('lines over 1.3 KB do not shrink the 200-line window, and a long last line does not hide its key', () => {
  const dir = tmp();
  const pad = 'x'.repeat(2000);
  const first = ev.appendEvent({ dir, event: { repo: 'thn-inc/claude-tweaks', item: 7001, kind: 'held', text: pad }, now: NOW, account: 'a1' });
  for (let i = 0; i < 150; i++) ev.appendEvent({ dir, event: { repo: null, item: null, kind: 'held', text: pad + i }, now: NOW, account: 'a1' });
  assert.strictEqual(ev.appendEvent({ dir, event: first.event, now: NOW, account: 'a1' }).written, false);
  const long = ev.appendEvent({ dir, event: { repo: null, item: null, kind: 'held', text: 'y'.repeat(400 * 1024) }, now: NOW, account: 'a1' });
  assert.strictEqual(ev.appendEvent({ dir, event: long.event, now: NOW, account: 'a1' }).written, false);
});

test('newestEvents: absent file gives [], events come oldest first, bad lines are skipped, the last 200 only', () => {
  const dir = tmp();
  assert.deepStrictEqual(ev.newestEvents(dir), []);
  const rows = [];
  for (let i = 0; i < 205; i++) rows.push(JSON.stringify({ n: i }));
  rows.splice(100, 0, 'not json', 'null', '[1]');
  fs.writeFileSync(path.join(dir, 'events.jsonl'), rows.join('\n'));
  const got = ev.newestEvents(dir);
  assert.strictEqual(got.length, 197); // the last 200 lines hold the 3 bad ones
  assert.strictEqual(got[0].n, 8);
  assert.strictEqual(got[196].n, 204);
  const small = tmp();
  fs.writeFileSync(path.join(small, 'events.jsonl'), '{"n":1}\n{"n":2}');
  assert.deepStrictEqual(ev.newestEvents(small), [{ n: 1 }, { n: 2 }]);
});
