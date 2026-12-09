'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { appendLine, readLines, MAX_LINE_BYTES, COMMAND_CUT, RETENTION_DAYS } = require('../../../plugin/bin/lib/lane/log');

function tmpHome() {
  return path.join(scratchDir('lane-log-'), 'home');
}
const logOf = (home, name) => path.join(home, 'log', name);
const mode = (at) => ({ event: 'mode', at, machine: 'm', mode: 'heavy', previous: 'normal' });

test('constants', () => {
  assert.deepStrictEqual([MAX_LINE_BYTES, COMMAND_CUT, RETENTION_DAYS], [4096, 300, 90]);
});

test('AC14.1: appendLine writes one line to <home>/log/<UTC day>.jsonl', () => {
  const home = tmpHome();
  assert.deepStrictEqual(appendLine(home, mode('2026-12-20T23:30:00.000Z')), { written: true });
  const text = fs.readFileSync(logOf(home, '2026-12-20.jsonl'), 'utf8');
  assert.ok(text.endsWith('\n'));
  assert.strictEqual(text.split('\n').length, 2);
  const obj = JSON.parse(text);
  assert.strictEqual(Object.keys(obj)[0], 'v');
  assert.deepStrictEqual(obj, { v: 1, ...mode('2026-12-20T23:30:00.000Z') });
});

test('the day comes from askedAt, else from now()', () => {
  const home = tmpHome();
  appendLine(home, { event: 'claim-held', askedAt: '2026-12-05T10:00:00.000Z' });
  appendLine(home, { event: 'run' }, { now: () => Date.parse('2026-12-06T01:00:00.000Z') });
  assert.deepStrictEqual(fs.readdirSync(path.join(home, 'log')).sort(), ['2026-12-05.jsonl', '2026-12-06.jsonl']);
});

test('appendLine falls back to now() for an at that is not an ISO day', () => {
  const home = tmpHome();
  const now = () => Date.parse('2026-12-06T01:00:00.000Z');
  appendLine(home, { event: 'run', at: 'abc' }, { now });
  appendLine(home, { event: 'run', at: '../../x' }, { now });
  appendLine(home, { event: 'run', at: '2026-13-40T00:00:00Z' }, { now });
  assert.deepStrictEqual(fs.readdirSync(path.join(home, 'log')), ['2026-12-06.jsonl']);
  assert.strictEqual(fs.readFileSync(logOf(home, '2026-12-06.jsonl'), 'utf8').trim().split('\n').length, 3);
});

test('AC14.2: a commands string is cut to 300 characters and the line stays under 4096 bytes', () => {
  const home = tmpHome();
  const at = '2026-12-20T10:00:00.000Z';
  assert.deepStrictEqual(appendLine(home, { event: 'run', at, commands: ['x'.repeat(1000)], perCommand: [{ name: 'y'.repeat(1000) }] }), { written: true });
  const text = fs.readFileSync(logOf(home, '2026-12-20.jsonl'), 'utf8');
  const obj = JSON.parse(text);
  assert.strictEqual(obj.commands[0].length, 300);
  assert.strictEqual(obj.perCommand[0].name.length, 300);
  assert.ok(Buffer.byteLength(text) < 4096);
  const home2 = tmpHome();
  assert.deepStrictEqual(appendLine(home2, { event: 'run', at, other: 'z'.repeat(5000) }), { written: false, reason: 'oversize' });
  assert.ok(!fs.existsSync(home2));
});

test('AC14.3: readLines skips unparseable lines and lines whose v is not 1', () => {
  const home = tmpHome();
  fs.mkdirSync(path.join(home, 'log'), { recursive: true });
  fs.writeFileSync(logOf(home, '2026-12-20.jsonl'), '{"v":1,"event":"mode"}\n{oops\n{"v":2,"event":"mode"}\n');
  assert.deepStrictEqual(readLines(home, { from: '2026-12-20', to: '2026-12-20' }), [{ v: 1, event: 'mode' }]);
});

test('AC14.4: the first append of a day prunes files more than 90 days old and keeps one exactly 90 days old', () => {
  const home = tmpHome();
  const now = () => Date.parse('2026-12-20T12:00:00.000Z');
  const dir = path.join(home, 'log');
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ['2026-09-20.jsonl', '2026-09-21.jsonl', 'notes.jsonl', '2026-13-40.jsonl']) fs.writeFileSync(path.join(dir, n), '');
  appendLine(home, mode('2026-12-20T10:00:00.000Z'), { now });
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-09-21.jsonl', '2026-12-20.jsonl', '2026-13-40.jsonl', 'notes.jsonl']);
  fs.writeFileSync(path.join(dir, '2026-09-20.jsonl'), '');
  appendLine(home, mode('2026-12-20T11:00:00.000Z'), { now });
  assert.ok(fs.existsSync(path.join(dir, '2026-09-20.jsonl')));
});

test('AC14.5: readLines returns the lines of the day files from from to to, both included', () => {
  const home = tmpHome();
  for (const d of ['18', '19', '20', '21']) appendLine(home, { ...mode('2026-12-' + d + 'T10:00:00.000Z'), mode: d });
  const got = readLines(home, { from: '2026-12-19', to: '2026-12-20' });
  assert.deepStrictEqual(got.map((l) => l.mode), ['19', '20']);
});

test('AC14.6: readLines throws a TypeError for any other form', () => {
  const home = tmpHome();
  assert.throws(() => readLines(home, { from: '2026-12-1', to: '2026-12-20' }), TypeError);
  assert.throws(() => readLines(home, { from: '2026-12-01', to: 20261220 }), TypeError);
  assert.throws(() => readLines(home, { from: '2026-12-01' }), TypeError);
  assert.throws(() => readLines(home, { from: '2026-13-45', to: '2026-12-20' }), TypeError);
  assert.throws(() => readLines(home, { from: '2026-12-01', to: '2026-02-30' }), TypeError);
});

test('AC14.7: readLines returns [] when the log folder is absent', () => {
  const home = tmpHome();
  assert.deepStrictEqual(readLines(home, { from: '2026-12-01', to: '2026-12-20' }), []);
  assert.ok(!fs.existsSync(home));
});

test('appendLine never throws', () => {
  const home = tmpHome();
  fs.mkdirSync(path.dirname(home), { recursive: true });
  fs.writeFileSync(home, 'a file');
  const r = appendLine(home, mode('2026-12-20T10:00:00.000Z'));
  assert.strictEqual(r.written, false);
  assert.strictEqual(typeof r.reason, 'string');
});

test('retention counts from the clock: a far-future stamped line makes its day file but prunes nothing real', () => {
  const home = tmpHome();
  const dir = path.join(home, 'log');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '2026-11-20.jsonl'), '');
  const now = () => Date.parse('2026-12-20T10:00:00.000Z');
  assert.deepStrictEqual(appendLine(home, mode('2099-01-01T00:00:00.000Z'), { now }), { written: true });
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-11-20.jsonl', '2099-01-01.jsonl']);
});

test('a run line with many long commands is shrunk and written, not refused', () => {
  const home = tmpHome();
  const at = '2026-12-20T10:00:00.000Z';
  const commands = Array.from({ length: 20 }, (_, i) => String(i).padStart(2, '0') + 'x'.repeat(1000));
  assert.deepStrictEqual(appendLine(home, { event: 'run', at, commands }), { written: true });
  const text = fs.readFileSync(logOf(home, '2026-12-20.jsonl'), 'utf8');
  assert.ok(Buffer.byteLength(text) < MAX_LINE_BYTES);
  const obj = JSON.parse(text);
  assert.strictEqual(obj.commands.length, 20);
  assert.ok(obj.commands.every((c) => c.length < COMMAND_CUT));
  assert.ok(obj.commands[0].startsWith('00x'));
});

test('a perCommand list that alone overflows is dropped before commands are cut', () => {
  const home = tmpHome();
  const at = '2026-12-20T10:00:00.000Z';
  const perCommand = Array.from({ length: 20 }, (_, i) => ({ name: 'p' + i + 'y'.repeat(300), cpuMs: i }));
  assert.deepStrictEqual(appendLine(home, { event: 'run', at, commands: ['keep-me'], perCommand }), { written: true });
  const obj = JSON.parse(fs.readFileSync(logOf(home, '2026-12-20.jsonl'), 'utf8'));
  assert.strictEqual('perCommand' in obj, false);
  assert.deepStrictEqual(obj.commands, ['keep-me']);
});

test('a line still over the bound after shrinking is refused as oversize and writes nothing', () => {
  const home = tmpHome();
  const at = '2026-12-20T10:00:00.000Z';
  const r = appendLine(home, { event: 'run', at, commands: ['x'.repeat(1000)], perCommand: [{ name: 'y' }], other: 'z'.repeat(5000) });
  assert.deepStrictEqual(r, { written: false, reason: 'oversize' });
  assert.ok(!fs.existsSync(home));
});

test('the size bound is exclusive: a line of MAX_LINE_BYTES - 1 bytes is written, MAX_LINE_BYTES is refused', () => {
  const at = '2026-12-20T10:00:00.000Z';
  const sized = (bytes) => {
    const base = Buffer.byteLength(JSON.stringify({ v: 1, event: 'run', at, pad: '' }) + '\n');
    return { event: 'run', at, pad: 'p'.repeat(bytes - base) };
  };
  const ok = tmpHome();
  assert.deepStrictEqual(appendLine(ok, sized(MAX_LINE_BYTES - 1)), { written: true });
  assert.strictEqual(Buffer.byteLength(fs.readFileSync(logOf(ok, '2026-12-20.jsonl'), 'utf8')), MAX_LINE_BYTES - 1);
  assert.deepStrictEqual(appendLine(tmpHome(), sized(MAX_LINE_BYTES)), { written: false, reason: 'oversize' });
});
