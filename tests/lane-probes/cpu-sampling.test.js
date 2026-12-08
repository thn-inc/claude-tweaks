'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { formatResult, run } = require('../../tools/lane-probes/cpu-sampling');
const { parsePsTime, parsePsLine, parseProcStat, descendantsOf, listProcesses, decodeRusage, childTotals } = require('../../tools/lane-probes/proc-read');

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
  assert.deepStrictEqual(parseProcStat('1234 (my ) proc) S 77 0 0 0 -1 0 0 0 0 0 250 50 0 0', 100), { ppid: 77, cpuMs: 3000, childCpuMs: 0 });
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
    { pid: 10, ppid: 1, cpuMs: 3000, childCpuMs: 0, command: 'node --flag x' },
    { pid: 20, ppid: 10, cpuMs: 1000, childCpuMs: 0, command: 'sh -c y' },
  ]);
});

test('parseProcStat reads finished-children CPU', () => {
  assert.deepStrictEqual(parseProcStat('1234 (my ) proc) S 77 0 0 0 -1 0 0 0 0 0 250 50 100 20', 100), { ppid: 77, cpuMs: 3000, childCpuMs: 1200 });
  assert.strictEqual(parseProcStat('1 (a) S 7 0 0 0 -1 0 0 0 0 0 250 50', 100), null);
});

function rusageBuf(own, child) {
  const b = Buffer.alloc(320);
  b.writeBigUInt64LE(BigInt(own[0]), 16); b.writeBigUInt64LE(BigInt(own[1]), 24);
  b.writeBigUInt64LE(BigInt(child[0]), 96); b.writeBigUInt64LE(BigInt(child[1]), 104);
  return b.toString('base64');
}
function helperOutput() {
  const tb = Buffer.alloc(8); tb.writeUInt32LE(125, 0); tb.writeUInt32LE(3, 4);
  return [tb.toString('base64'), '10 0 ' + rusageBuf([3e9, 1e9], [6e9, 3e9]), '11 -1 ' + rusageBuf([1, 1], [1, 1]), '12 0 AAAA'].join('\n');
}

test('decodeRusage converts mach units with the timebase', () => {
  const m = decodeRusage(helperOutput());
  assert.deepStrictEqual([...m.keys()], [10]);
  assert.strictEqual(Math.round(m.get(10).cpuMs), 166667);
  assert.strictEqual(Math.round(m.get(10).childCpuMs), 375000);
});

test('childTotals on linux reads cutime and cstime', () => {
  const files = {
    '/proc/10/stat': '10 (a) S 1 0 0 0 -1 0 0 0 0 0 250 50 100 20',
    '/proc/20/stat': '20 (b) S 1 0 0 0 -1 0 0 0 0 0 10 0 0 0',
  };
  const fakeFs = { readFileSync: (p) => { if (p in files) return files[p]; throw new Error('ENOENT'); } };
  const m = childTotals([10, 20, 30], { platform: 'linux', fs: fakeFs, execFile: () => '100\n' });
  assert.deepStrictEqual([...m.entries()], [[10, { cpuMs: 3000, childCpuMs: 1200 }], [20, { cpuMs: 100, childCpuMs: 0 }]]);
});

test('childTotals on darwin makes one osascript call for all pids', () => {
  const calls = [];
  const m = childTotals([10, 12], { platform: 'darwin', execFile: (cmd, args) => { calls.push([cmd, args]); return helperOutput(); } });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0][0], '/usr/bin/osascript');
  assert.deepStrictEqual(calls[0][1].slice(0, 2), ['-l', 'JavaScript']);
  assert.deepStrictEqual(calls[0][1].slice(-2), ['10', '12']);
  assert.ok(m.has(10));
  assert.strictEqual(childTotals([], { platform: 'darwin', execFile: () => { throw new Error('no call'); } }).size, 0);
  assert.strictEqual(childTotals([1], { platform: 'darwin', execFile: () => { throw new Error('boom'); } }).size, 0);
});

test('childTotals on linux reuses the sample read and reads CLK_TCK once', () => {
  let reads = 0;
  const fakeFs = { readFileSync: () => { reads++; return '30 (c) S 1 0 0 0 -1 0 0 0 0 0 10 0 0 0'; } };
  let tickCalls = 0;
  const execFile = () => { tickCalls++; return '100\n'; };
  const m = childTotals([10, 30], { platform: 'linux', fs: fakeFs, execFile, known: [{ pid: 10, cpuMs: 5, childCpuMs: 7 }] });
  childTotals([30], { platform: 'linux', fs: fakeFs, execFile });
  listProcesses({ platform: 'linux', fs: { readdirSync: () => [], readFileSync: () => '' }, execFile });
  assert.strictEqual(tickCalls, 1);
  assert.deepStrictEqual([...m.entries()], [[10, { cpuMs: 5, childCpuMs: 7 }], [30, { cpuMs: 100, childCpuMs: 0 }]]);
  assert.strictEqual(reads, 2);
});

test('formatResult judges the finished-children figure and prints live only beside it', () => {
  assert.strictEqual(formatResult(9.0, 10, 0.6), 'sampled 9.0 core-s · operating system 10.0 core-s · missed 10.0% · verdict: pass · live only 0.6 core-s (missed 94.0%)');
  assert.ok(formatResult(9, 0, 0.6).endsWith(' · live only 0.6 core-s (missed n/a)'));
});

test('run keeps the maximum over samples of the descendants finished-children sums, wrapper excluded', async () => {
  const { EventEmitter } = require('node:events');
  const table = { 100: [9000, 9000], 103: [1500, 500], 120: [500, 500], 105: [250, 250] };
  const samples = [[{ pid: 100, ppid: 1, cpuMs: 9000 }, { pid: 103, ppid: 100, cpuMs: 100 }],
    [{ pid: 100, ppid: 1, cpuMs: 9000 }, { pid: 120, ppid: 100, cpuMs: 200 }, { pid: 105, ppid: 120, cpuMs: 300 }]];
  let n = 0;
  const calls = [];
  const lines = [];
  await run([], {
    prepare: () => ({ command: 'x' }),
    spawn: () => { const c = new EventEmitter(); c.pid = 100; setTimeout(() => c.emit('close'), 150); return c; },
    listProcesses: () => samples[Math.min(n++, 1)],
    childTotals: (pids, o) => { calls.push([pids, o]); return new Map(pids.map((p) => [p, { cpuMs: table[p][0], childCpuMs: table[p][1] }])); },
    intervalMs: 40, out: (s) => lines.push(s), err: () => {},
  });
  assert.strictEqual(lines.join(''), 'sampled 2.0 core-s · operating system n/a · missed n/a · verdict: fail · live only 0.6 core-s (missed n/a)\n');
  const asked = calls.filter(([pids]) => pids.includes(105));
  assert.ok(asked.length > 0);
  assert.deepStrictEqual(asked[0][0], [120, 105]); // parent before child, child pid lower
  assert.deepStrictEqual(asked[0][1].known.map((p) => p.pid), [120, 105]);
  assert.deepStrictEqual(calls[0][0], [103]);
});

test('run counts readings that came back short of the pids asked and says so on stderr', async () => {
  const { EventEmitter } = require('node:events');
  const mk = (totals) => {
    const errs = [];
    return run([], {
      prepare: () => ({ command: 'x' }),
      spawn: () => { const c = new EventEmitter(); c.pid = 100; setTimeout(() => c.emit('close'), 100); return c; },
      listProcesses: () => [{ pid: 100, ppid: 1, cpuMs: 1 }, { pid: 101, ppid: 100, cpuMs: 1 }, { pid: 102, ppid: 100, cpuMs: 1 }],
      childTotals: totals, intervalMs: 40, out: () => {}, err: (s) => errs.push(s),
    }).then(() => errs.join(''));
  };
  assert.match(await mk(() => new Map()), /cpu-sampling: \d+ of \d+ readings came back short/);
  assert.strictEqual(await mk((pids) => new Map(pids.map((p) => [p, { cpuMs: 1, childCpuMs: 0 }]))), '');
});

test('listProcesses on darwin calls ps with the C locale and parses its rows', () => {
  const calls = [];
  const execFile = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return '  10   1   0:01.50 /bin/zsh -c x\n  11  10   1:00.00 node a b\nnot a row\n';
  };
  const list = listProcesses({ platform: 'darwin', execFile });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].cmd, 'ps');
  assert.deepStrictEqual(calls[0].args, ['-axww', '-o', 'pid=,ppid=,time=,command=']);
  assert.strictEqual(calls[0].opts.env.LC_ALL, 'C');
  assert.strictEqual(calls[0].opts.encoding, 'utf8');
  assert.deepStrictEqual(list, [
    { pid: 10, ppid: 1, cpuMs: 1500, command: '/bin/zsh -c x' },
    { pid: 11, ppid: 10, cpuMs: 60000, command: 'node a b' },
  ]);
});

test('run treats a throwing sample as a miss and still completes', async () => {
  const lines = [];
  const errs = [];
  const code = await run(['--command', 'true'], {
    out: (s) => lines.push(s), err: (s) => errs.push(s), intervalMs: 10,
    listProcesses: () => { throw new Error('ps failed'); },
  });
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(errs, []);
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].startsWith('sampled 0.0 core-s'));
  assert.ok(lines[0].includes('live only 0.0 core-s'));
});
