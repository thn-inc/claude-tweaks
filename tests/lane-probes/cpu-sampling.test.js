'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { formatResult } = require('../../tools/lane-probes/cpu-sampling');
const { parsePsTime, parsePsLine, parseProcStat, descendantsOf } = require('../../tools/lane-probes/proc-read');

test('AC7.1: 7.5 against 10 core-s misses 25.0% and fails', () => {
  const r = formatResult(7.5, 10);
  assert.ok(r.startsWith('sampled 7.5 core-s · operating system 10.0 core-s'));
  assert.ok(r.includes('missed 25.0% · verdict: fail'));
});

test('AC7.2: 8.0 against 10 core-s misses 20.0% and passes', () => {
  assert.ok(formatResult(8, 10).includes('missed 20.0% · verdict: pass'));
});

test('a zero or missing OS figure prints n/a and fails', () => {
  assert.ok(formatResult(0, 0).includes('missed n/a · verdict: fail'));
  assert.ok(formatResult(1, null).includes('missed n/a · verdict: fail'));
});

test('parsePsTime reads every ps time form', () => {
  assert.strictEqual(parsePsTime('0:01.50'), 1500);
  assert.strictEqual(parsePsTime('75:12.34'), 4512340);
  assert.strictEqual(parsePsTime('02:03:04.05'), 7384050);
  assert.strictEqual(parsePsTime('1-02:03:04.05'), 93784050);
  assert.strictEqual(parsePsTime('garbage'), null);
});

test('parsePsLine keeps a long command line whole', () => {
  const p = parsePsLine('  123   45   0:00.10 /bin/zsh -c source x && eval ' + 'a'.repeat(5000));
  assert.strictEqual(p.pid, 123);
  assert.strictEqual(p.ppid, 45);
  assert.strictEqual(p.cpuMs, 100);
  assert.ok(p.command.length > 5000);
});

test('parseProcStat reads after the last paren', () => {
  assert.deepStrictEqual(parseProcStat('1234 (my ) proc) S 77 0 0 0 -1 0 0 0 0 0 250 50 0 0', 100), { ppid: 77, cpuMs: 3000 });
  assert.strictEqual(parseProcStat('garbage', 100), null);
});

test('descendantsOf walks grandchildren', () => {
  const l = [{ pid: 2, ppid: 1 }, { pid: 3, ppid: 2 }, { pid: 4, ppid: 1 }, { pid: 5, ppid: 9 }];
  assert.deepStrictEqual(descendantsOf(1, l).map((p) => p.pid).sort(), [2, 3, 4]);
});
