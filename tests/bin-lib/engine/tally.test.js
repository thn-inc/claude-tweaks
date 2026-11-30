'use strict';
// The engine's running token tally (#6383): one worker's tokens, appended after every message.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { createTally, readTally, closeTally } = require(path.join(LIB, 'engine', 'tally'));
const { validateEvent } = require(path.join(LIB, 'engine', 'shapes'));

const usage = (input, output, cacheWrite, cacheRead) => ({
  input_tokens: input, output_tokens: output,
  cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead,
});
const start = (id, u, { model = 'm-a', parent = null } = {}) => ({
  type: 'stream_event', parent_tool_use_id: parent, event: { type: 'message_start', message: { id, model, usage: u } },
});
const assistant = (id, u, { parent = null, model } = {}) => ({
  type: 'assistant', parent_tool_use_id: parent, message: { id, usage: u, ...(model ? { model } : {}) },
});
const delta = (id, u, stopReason = 'end_turn', { parent = null } = {}) => ({
  type: 'stream_event', parent_tool_use_id: parent, api_message_id: id,
  event: { type: 'message_delta', usage: u, delta: { stop_reason: stopReason } },
});

const dirs = [];
const tallies = [];
test.after(() => {
  for (const t of tallies) { try { t.close({ outcome: 'test', reason: 'cleanup' }); } catch { /* already closed or failed on purpose */ } }
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

function fresh(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tally-'));
  dirs.push(dir);
  const file = path.join(dir, 'tally.jsonl');
  const { deps, ...own } = opts;
  const tally = createTally(file, { model: 'm-a', effort: 'high', account: 'acct', ...own }, deps);
  tallies.push(tally);
  return { dir, file, tally };
}
const turn = (tally, id, u, opts) => { tally.observe(start(id, u, opts)); return tally.observe(delta(id, u)); };

test('AC3.1: the same message usage fed twice does not double it', () => {
  const { tally } = fresh();
  const u = usage(100, 50, 10, 5);
  tally.observe(start('a', u));
  tally.observe(assistant('a', u));
  tally.observe(assistant('a', u));
  tally.observe(delta('a', u));
  const b = tally.block();
  assert.deepStrictEqual(b.tokens, { input: 100, output: 50, cacheWrite: 10, cacheRead: 5 });
  assert.strictEqual(b.turns, 1);
});

test('the largest value per message wins when a later line reports less', () => {
  const { tally } = fresh();
  tally.observe(start('a', usage(100, 1, 0, 0)));
  tally.observe(delta('a', usage(0, 40, 0, 0)));
  tally.observe(assistant('a', usage(100, 20, 0, 0)));
  assert.deepStrictEqual(tally.block().tokens, { input: 100, output: 40, cacheWrite: 0, cacheRead: 0 });
});

test('a message_delta without api_message_id belongs to the last message_start of its thread', () => {
  const { tally } = fresh();
  tally.observe(start('a', usage(10, 1, 0, 0)));
  const d = delta('a', usage(0, 9, 0, 0));
  delete d.api_message_id;
  const out = tally.observe(d);
  assert.strictEqual(out.turns, 1);
  assert.strictEqual(tally.block().tokens.output, 9);
});

test('observe returns turns, context and stop reason for a main message_delta, else null', () => {
  const { tally } = fresh();
  assert.strictEqual(tally.observe(start('a', usage(10, 0, 5, 20))), null);
  assert.strictEqual(tally.observe({ type: 'system' }), null);
  assert.deepStrictEqual(tally.observe(delta('a', usage(10, 3, 5, 20), 'tool_use')), { turns: 1, context: 35, stopReason: 'tool_use' });
});

test('AC4.1: rewritten counts nothing on the first turn and cache-write beyond growth later', () => {
  const { tally } = fresh();
  turn(tally, 't1', usage(0, 5, 1000, 0));
  turn(tally, 't2', usage(10, 5, 190, 1000));
  assert.strictEqual(tally.block().rewritten, 0);
  turn(tally, 't3', usage(0, 5, 500, 900));
  const b = tally.block();
  assert.strictEqual(b.rewritten, 300);
  assert.strictEqual(b.firstTurn, 1000);
  assert.strictEqual(b.turns, 3);
});

test('a shrinking-context turn counts 0', () => {
  const { tally } = fresh();
  turn(tally, 't1', usage(0, 5, 2000, 0));
  turn(tally, 't2', usage(0, 5, 300, 500));
  assert.strictEqual(tally.block().rewritten, 0);
});

test('firstTurn is 0 when there was no turn', () => {
  const { tally } = fresh();
  assert.strictEqual(tally.block().firstTurn, 0);
  assert.strictEqual(tally.block().turns, 0);
});

test('a subagent message counts tokens but no turn', () => {
  const { tally } = fresh();
  turn(tally, 't1', usage(0, 5, 1000, 0));
  tally.observe(start('s1', usage(7, 3, 2, 1), { parent: 'tool-1' }));
  const out = tally.observe(delta('s1', usage(7, 3, 2, 1), 'end_turn', { parent: 'tool-1' }));
  assert.strictEqual(out, null);
  const b = tally.block();
  assert.strictEqual(b.turns, 1);
  assert.strictEqual(b.firstTurn, 1000);
  assert.deepStrictEqual(b.tokens, { input: 7, output: 8, cacheWrite: 1002, cacheRead: 1 });
});

test('a non-integer or missing usage value counts 0', () => {
  const { tally } = fresh();
  tally.observe(start('a', { input_tokens: 1.5, output_tokens: '9', cache_read_input_tokens: 4 }));
  assert.deepStrictEqual(tally.block().tokens, { input: 0, output: 0, cacheWrite: 0, cacheRead: 4 });
});

test('tokens are kept by model', () => {
  const { tally } = fresh();
  tally.observe(start('a', usage(10, 1, 2, 3), { model: 'm-a' }));
  tally.observe(start('b', usage(20, 4, 5, 6), { model: 'm-b' }));
  const b = tally.block();
  assert.deepStrictEqual(b.byModel['m-a'], { input: 10, output: 1, cacheWrite: 2, cacheRead: 3 });
  assert.deepStrictEqual(b.byModel['m-b'], { input: 20, output: 4, cacheWrite: 5, cacheRead: 6 });
  for (const kind of Object.keys(b.tokens)) {
    assert.strictEqual(b.byModel['m-a'][kind] + b.byModel['m-b'][kind], b.tokens[kind]);
  }
});

function finished(worker) {
  return {
    v: 2, key: 'k', at: '2026-11-30T00:00:00Z', repo: 'r', item: 1, order: null, account: 'acct',
    kind: 'finished', station: 'build', step: 'implement', try: 1, outcome: 'done', worker,
  };
}

test('the block passes validateEvent as a finished worker block', () => {
  const { tally } = fresh();
  turn(tally, 't1', usage(0, 5, 1000, 0));
  turn(tally, 't2', usage(10, 5, 190, 1000));
  assert.deepStrictEqual(validateEvent(finished(tally.block())), { ok: true, errors: [] });
});

test('a null effort is recorded as the string default and still validates', () => {
  const { tally, file } = fresh({ effort: null });
  turn(tally, 't1', usage(1, 1, 1, 1));
  assert.strictEqual(tally.block().effort, 'default');
  assert.strictEqual(readTally(file).header.effort, 'default');
  assert.deepStrictEqual(validateEvent(finished(tally.block())), { ok: true, errors: [] });
});

test('AC1.1: a tally left open by a hard kill reads back, and closeTally closes it once', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(0, 5, 1000, 0));
  turn(tally, 't2', usage(10, 5, 190, 1000));
  const live = tally.block();
  fs.appendFileSync(file, '{"id":"t3","mod');
  const read = readTally(file);
  assert.strictEqual(read.truncated, true);
  assert.strictEqual(read.closed, null);
  assert.deepStrictEqual(read.block, live);
  const closed = closeTally(file, { outcome: 'interrupted', reason: 'restart' });
  assert.deepStrictEqual(closed, live);
  closeTally(file, { outcome: 'other', reason: 'again' });
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('"closed"'));
  assert.strictEqual(lines.length, 1);
  assert.deepStrictEqual(readTally(file).closed, { outcome: 'interrupted', reason: 'restart' });
  assert.strictEqual(readTally(file).block.turns, 2);
});

test('the file is private to its owner', { skip: process.platform === 'win32' }, () => {
  const { file } = fresh();
  assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
});

test("the worker's process is read back, the first one wins, and a file without the line reads as before", () => {
  const { file, tally } = fresh();
  turn(tally, 'a', usage(1, 2, 3, 4));
  const before = readTally(file);
  assert.deepStrictEqual(before.worker, null);
  tally.recordProcess({ pid: 4242, started: 'Mon Nov 30 10:00:00 2026' });
  tally.recordProcess({ pid: 7, started: null });
  assert.equal(fs.readFileSync(file, 'utf8').split('\n')[2], '{"pid":4242,"started":"Mon Nov 30 10:00:00 2026"}');
  const read = readTally(file);
  assert.deepStrictEqual(read, { ...before, worker: { pid: 4242, started: 'Mon Nov 30 10:00:00 2026' } });
  const unread = fresh();
  unread.tally.recordProcess({ pid: 9, started: null });
  assert.deepStrictEqual(readTally(unread.file).worker, { pid: 9, started: null });
  const other = fresh();
  fs.appendFileSync(other.file, '{"pid":"9"}\n');
  assert.deepStrictEqual(readTally(other.file).worker, null);
});

test('close is written once', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(1, 1, 1, 1));
  const first = tally.close({ outcome: 'done', reason: 'ok' });
  const second = tally.close({ outcome: 'failed', reason: 'late' });
  assert.deepStrictEqual(second, first);
  const text = fs.readFileSync(file, 'utf8');
  assert.strictEqual(text.split('\n').filter((l) => l.includes('"closed"')).length, 1);
  assert.deepStrictEqual(readTally(file).closed, { outcome: 'done', reason: 'ok' });
});

test('the live block and the read-back block are the same', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(0, 5, 1000, 0));
  tally.observe(start('s1', usage(7, 3, 2, 1), { model: 'm-b', parent: 'x' }));
  turn(tally, 't2', usage(10, 5, 190, 1000));
  const live = tally.block();
  tally.close({ outcome: 'done', reason: 'ok' });
  assert.deepStrictEqual(readTally(file).block, live);
});

test('a tally file that exists is refused', () => {
  const { file } = fresh();
  assert.throws(() => createTally(file, { model: 'm', effort: 'high', account: 'a' }), { code: 'EEXIST' });
});

const closingLines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('"closed"'));

test('a second writer is appended, not overwritten: closeTally then the live close keeps the earlier bytes', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(0, 5, 1000, 0));
  fs.appendFileSync(file, '{"id":"cut');
  closeTally(file, { outcome: 'interrupted', reason: 'restart' });
  const before = fs.readFileSync(file, 'utf8');
  turn(tally, 't2', usage(1, 1, 1, 1));
  tally.close({ outcome: 'ended', reason: 'late' });
  assert.ok(fs.readFileSync(file, 'utf8').startsWith(before));
  assert.strictEqual(closingLines(file).length, 2);
  assert.deepStrictEqual(readTally(file).closed, { outcome: 'interrupted', reason: 'restart' });
});

test('a failing close write still closes the descriptor and keeps block() and close() working', () => {
  let failing = false;
  const deps = { writeSync: (fd, ...rest) => { if (failing) throw new Error('ENOSPC'); return fs.writeSync(fd, ...rest); } };
  const { tally } = fresh({ deps });
  turn(tally, 't1', usage(0, 5, 1000, 0));
  const live = tally.block();
  failing = true;
  assert.throws(() => tally.close({ outcome: 'done', reason: 'ok' }), /ENOSPC/);
  assert.deepStrictEqual(tally.block(), live);
  assert.deepStrictEqual(tally.close({ outcome: 'done', reason: 'ok' }), live);
});

test('a failed append leaves the state behind the file, and the next change retries the line', () => {
  let failing = false;
  const deps = { writeSync: (fd, ...rest) => { if (failing) throw new Error('ENOSPC'); return fs.writeSync(fd, ...rest); } };
  const { tally, file } = fresh({ deps });
  tally.observe(start('a', usage(10, 0, 0, 0)));
  failing = true;
  assert.throws(() => tally.observe(assistant('a', usage(10, 7, 0, 0))), /ENOSPC/);
  assert.strictEqual(tally.block().tokens.output, 0);
  failing = false;
  tally.observe(assistant('a', usage(10, 7, 0, 0)));
  assert.strictEqual(tally.block().tokens.output, 7);
  assert.strictEqual(readTally(file).block.tokens.output, 7);
});

test('an identical repeated line appends nothing', () => {
  const { tally, file } = fresh();
  tally.observe(start('a', usage(10, 2, 0, 0)));
  const size = fs.statSync(file).size;
  tally.observe(assistant('a', usage(10, 2, 0, 0)));
  tally.observe(assistant('a', usage(5, 1, 0, 0)));
  assert.strictEqual(fs.statSync(file).size, size);
});

test('observe after close is inert', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(1, 1, 1, 1));
  tally.close({ outcome: 'done', reason: 'ok' });
  const size = fs.statSync(file).size;
  assert.strictEqual(tally.observe(start('t2', usage(9, 9, 9, 9))), null);
  assert.strictEqual(tally.observe(delta('t2', usage(9, 9, 9, 9))), null);
  assert.strictEqual(fs.statSync(file).size, size);
  assert.strictEqual(tally.block().turns, 1);
});

test('the last message_start is kept per parent_tool_use_id', () => {
  const { tally } = fresh();
  tally.observe(start('a', usage(10, 1, 0, 0)));
  tally.observe(start('s', usage(1, 1, 0, 0), { parent: 'tool-1' }));
  const d = delta('a', usage(0, 9, 0, 0));
  delete d.api_message_id;
  const out = tally.observe(d);
  assert.strictEqual(out.turns, 1);
  assert.strictEqual(out.context, 10);
  assert.strictEqual(tally.block().tokens.output, 10);
});

test('a whole but unterminated last line is counted and is not truncated', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(0, 5, 1000, 0));
  fs.appendFileSync(file, JSON.stringify({ id: 't2', model: 'm-a', main: true, u: { input: 0, output: 1, cacheWrite: 0, cacheRead: 50 } }));
  const read = readTally(file);
  assert.strictEqual(read.truncated, false);
  assert.strictEqual(read.block.turns, 2);
});

test('the shrink rule at the zero-growth boundary', () => {
  const same = fresh();
  turn(same.tally, 't1', usage(0, 1, 1000, 0));
  turn(same.tally, 't2', usage(0, 1, 50, 950));
  assert.strictEqual(same.tally.block().rewritten, 50);
  const shrunk = fresh();
  turn(shrunk.tally, 't1', usage(0, 1, 1000, 0));
  turn(shrunk.tally, 't2', usage(0, 1, 50, 949));
  assert.strictEqual(shrunk.tally.block().rewritten, 0);
});

test('readTally keeps the first closing line', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(1, 1, 1, 1));
  fs.appendFileSync(file, '{"closed":true,"outcome":"first","reason":"a"}\n{"closed":true,"outcome":"second","reason":"b"}\n');
  assert.deepStrictEqual(readTally(file).closed, { outcome: 'first', reason: 'a' });
});

test('truncated stays true after closeTally ran on a cut file', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(1, 1, 1, 1));
  fs.appendFileSync(file, '{"id":"cu');
  closeTally(file, { outcome: 'interrupted', reason: 'restart' });
  assert.strictEqual(readTally(file).truncated, true);
});

test('a <synthetic> message is ignored entirely', () => {
  const { tally } = fresh();
  turn(tally, 't1', usage(0, 5, 100, 0));
  const out = turn(tally, 'syn', usage(50, 50, 50, 50), { model: '<synthetic>' });
  assert.strictEqual(out, null);
  tally.observe(start('sub', usage(9, 9, 9, 9), { model: '<synthetic>', parent: 'x' }));
  tally.observe(assistant('syn', usage(60, 60, 60, 60)));
  const b = tally.block();
  assert.strictEqual(b.turns, 1);
  assert.deepStrictEqual(b.tokens, { input: 0, output: 5, cacheWrite: 100, cacheRead: 0 });
  assert.deepStrictEqual(Object.keys(b.byModel), ['m-a']);
});

const closedFd = (fd) => assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });

test('a failed close write still closes the descriptor (EBADF afterwards)', () => {
  let fd = null;
  let failing = false;
  const deps = { writeSync: (h, ...rest) => { fd = h; if (failing) throw new Error('ENOSPC'); return fs.writeSync(h, ...rest); } };
  const { tally } = fresh({ deps });
  failing = true;
  assert.throws(() => tally.close({ outcome: 'done', reason: 'ok' }), /ENOSPC/);
  closedFd(fd);
});

test('a failed header write closes the descriptor and removes the file, so a retry is not EEXIST', () => {
  let fd = null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tally-'));
  dirs.push(dir);
  const file = path.join(dir, 'tally.jsonl');
  const failing = { writeSync: (h) => { fd = h; throw new Error('ENOSPC'); } };
  assert.throws(() => createTally(file, { model: 'm-a', effort: 'high', account: 'a' }, failing), /ENOSPC/);
  closedFd(fd);
  assert.strictEqual(fs.existsSync(file), false);
  tallies.push(createTally(file, { model: 'm-a', effort: 'high', account: 'a' }));
});

test('a failed FIRST append of a new message leaves no turn and no tokens', () => {
  let failing = false;
  const deps = { writeSync: (fd, ...rest) => { if (failing) throw new Error('ENOSPC'); return fs.writeSync(fd, ...rest); } };
  const { tally } = fresh({ deps });
  failing = true;
  assert.throws(() => tally.observe(start('a', usage(10, 5, 0, 0))), /ENOSPC/);
  const b = tally.block();
  assert.strictEqual(b.turns, 0);
  assert.deepStrictEqual(b.tokens, { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
});

test('a blank line, a bare null line and a second header are read past', () => {
  const { tally, file } = fresh();
  turn(tally, 't1', usage(0, 5, 1000, 0));
  fs.appendFileSync(file, '\n\nnull\n{"v":1,"model":"other","effort":"low","account":"x"}\n');
  const read = readTally(file);
  assert.strictEqual(read.truncated, false);
  assert.strictEqual(read.header.model, 'm-a');
  assert.strictEqual(read.block.model, 'm-a');
  assert.strictEqual(read.block.turns, 1);
});

test('an assistant line whose model is <synthetic> with no message_start is ignored', () => {
  const { tally } = fresh();
  tally.observe(assistant('syn', usage(50, 50, 50, 50), { model: '<synthetic>' }));
  const b = tally.block();
  assert.strictEqual(b.turns, 0);
  assert.deepStrictEqual(b.tokens, { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
  assert.deepStrictEqual(b.byModel, {});
});

// A seam that writes half of the bytes of its Nth call, then throws.
function halfWriteSeam(failOn) {
  let calls = 0;
  return (fd, buf, off, len) => {
    calls += 1;
    if (calls !== failOn) return fs.writeSync(fd, buf, off, len);
    fs.writeSync(fd, buf, off, Math.floor(len / 2));
    throw new Error('ENOSPC');
  };
}

test('after a partial write the retry and the close line start on their own line, and the read-back agrees', () => {
  // calls: 1 header, 2 start t1, 3 delta t1 (fails half-way), 4 retry, 5 close
  const { tally, file } = fresh({ deps: { writeSync: halfWriteSeam(3) } });
  tally.observe(start('t1', usage(10, 0, 5, 0)));
  assert.throws(() => tally.observe(delta('t1', usage(10, 40, 5, 0))), /ENOSPC/);
  tally.observe(delta('t1', usage(10, 40, 5, 0)));
  const live = tally.block();
  assert.strictEqual(live.tokens.output, 40);
  const read = readTally(file);
  assert.deepStrictEqual(read.block, live);
  assert.strictEqual(read.truncated, true);
  tally.close({ outcome: 'done', reason: 'ok' });
  assert.deepStrictEqual(readTally(file).closed, { outcome: 'done', reason: 'ok' });
});

test('the close line after a failed append is not glued to the partial line', () => {
  const { tally, file } = fresh({ deps: { writeSync: halfWriteSeam(2) } });
  assert.throws(() => tally.observe(start('t1', usage(10, 0, 5, 0))), /ENOSPC/);
  tally.close({ outcome: 'done', reason: 'ok' });
  assert.deepStrictEqual(readTally(file).closed, { outcome: 'done', reason: 'ok' });
});

test('a short writeSync return count is looped until every byte is written', () => {
  const deps = { writeSync: (fd, buf, off, len) => fs.writeSync(fd, buf, off, Math.min(7, len)) };
  const { tally, file } = fresh({ deps });
  turn(tally, 't1', usage(10, 40, 5, 0));
  tally.close({ outcome: 'done', reason: 'ok' });
  const read = readTally(file);
  assert.strictEqual(read.truncated, false);
  assert.strictEqual(read.block.tokens.output, 40);
  assert.deepStrictEqual(read.closed, { outcome: 'done', reason: 'ok' });
});
