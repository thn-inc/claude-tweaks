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
const assistant = (id, u, { parent = null } = {}) => ({
  type: 'assistant', parent_tool_use_id: parent, message: { id, usage: u },
});
const delta = (id, u, stopReason = 'end_turn', { parent = null } = {}) => ({
  type: 'stream_event', parent_tool_use_id: parent, api_message_id: id,
  event: { type: 'message_delta', usage: u, delta: { stop_reason: stopReason } },
});

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

function fresh(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tally-'));
  dirs.push(dir);
  const file = path.join(dir, 'tally.jsonl');
  const tally = createTally(file, { model: 'm-a', effort: 'high', account: 'acct', ...opts });
  return { dir, file, tally };
}
const turn = (tally, id, u) => { tally.observe(start(id, u)); return tally.observe(delta(id, u)); };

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
