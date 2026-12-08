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
  const dir = path.join(home, 'log');
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ['2026-09-20.jsonl', '2026-09-21.jsonl', 'notes.jsonl', '2026-13-40.jsonl']) fs.writeFileSync(path.join(dir, n), '');
  appendLine(home, mode('2026-12-20T10:00:00.000Z'));
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-09-21.jsonl', '2026-12-20.jsonl', '2026-13-40.jsonl', 'notes.jsonl']);
  fs.writeFileSync(path.join(dir, '2026-09-20.jsonl'), '');
  appendLine(home, mode('2026-12-20T11:00:00.000Z'));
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
