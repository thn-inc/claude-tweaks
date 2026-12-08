'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { formatResult, run } = require('../../tools/lane-probes/cpu-sampling');
const { parsePsTime, parsePsLine, parseProcStat, descendantsOf, listProcesses } = require('../../tools/lane-probes/proc-read');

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

test('formatResult prints the whole n/a line without a core-s unit on the OS figure', () => {
  assert.strictEqual(formatResult(1, null), 'sampled 1.0 core-s · operating system n/a · missed n/a · verdict: fail');
});

test('run exits 0 with the n/a fail line when the wrapper is unavailable', async () => {
  const lines = [];
  const code = await run([], { prepare: () => ({ unavailable: 'no POSIX shell' }), out: (s) => lines.push(s), err: () => {} });
  assert.strictEqual(code, 0);
  assert.strictEqual(lines.join(''), 'sampled 0.0 core-s · operating system n/a · missed n/a · verdict: fail\n');
});

test('run exits 2 for --processes 0, --command with --processes, and an unknown flag', async () => {
  const quiet = { out: () => {}, err: () => {} };
  assert.strictEqual(await run(['--processes', '0'], quiet), 2);
  assert.strictEqual(await run(['--command', 'true', '--processes', '5'], quiet), 2);
  assert.strictEqual(await run(['--bogus'], quiet), 2);
});

test('run does not leave the sample timer holding the event loop', async () => {
  const before = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  await run(['--command', 'true'], { out: () => {}, err: () => {}, listProcesses: () => [], intervalMs: 60000 });
  const after = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  assert.ok(after <= before);
});

test('parsePsLine accepts a row with an empty command', () => {
  assert.deepStrictEqual(parsePsLine('  9  1  0:00.01'), { pid: 9, ppid: 1, cpuMs: 10, command: '' });
});

test('listProcesses on linux reads /proc, skips non-numeric and vanished entries', () => {
  const files = {
    '/proc/10/stat': '10 (a ) b) S 1 0 0 0 -1 0 0 0 0 0 250 50 0 0',
    '/proc/10/cmdline': 'node\0--flag\0x\0',
    '/proc/20/stat': '20 (c) S 10 0 0 0 -1 0 0 0 0 0 100 0 0 0',
    '/proc/20/cmdline': 'sh\0-c\0y\0',
    '/proc/self/stat': '5 (me) S 1 0 0 0 -1 0 0 0 0 0 1 1 0 0',
    '/proc/self/cmdline': 'me',
  };
  const fakeFs = {
    readdirSync: () => ['10', 'self', '20', '30'],
    readFileSync: (p) => {
      if (p in files) return files[p];
      const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e;
    },
  };
  const list = listProcesses({ platform: 'linux', fs: fakeFs, execFile: () => '100\n' });
  assert.deepStrictEqual(list, [
    { pid: 10, ppid: 1, cpuMs: 3000, command: 'node --flag x' },
    { pid: 20, ppid: 10, cpuMs: 1000, command: 'sh -c y' },
  ]);
});
