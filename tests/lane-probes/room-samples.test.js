'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { run, report, idleCoresBetween } = require('../../tools/lane-probes/room-samples');

const BASE = 1700000000000;
const rows = (n, idleFn, step = 1000) => Array.from({ length: n }, (_, i) => ({ t: BASE + i * step, idleCores: idleFn(i) }));
const jsonl = (r) => r.map((x) => JSON.stringify(x)).join('\n') + '\n';
function cap(files = {}) {
  const o = { out: '', err: '', appended: [] };
  o.deps = {
    stdout: (s) => { o.out += s; }, stderr: (s) => { o.err += s; },
    readFile: (f) => { if (!(f in files)) throw new Error('ENOENT'); return files[f]; },
    appendFile: (f, s) => o.appended.push([f, s]),
  };
  return o;
}

test('AC8.1: 300-second fixture with a 60-second busy stretch', () => {
  const out = report(rows(300, (i) => (i >= 100 && i < 160 ? 0 : 2))).join('\n');
  assert.match(out, /^hours sampled: 0\.08 \(first /);
  assert.ok(out.includes('seconds with a core idle: 80.0%'));
  assert.ok(out.includes('runs of 8 s: 77.1% (226 of 293 start seconds)'));
  assert.ok(out.includes('runs of 41 s: 61.5% (160 of 260 start seconds)'));
  assert.ok(out.includes('runs of 150 s: 0.0% (0 of 151 start seconds)'));
});

test('AC8.2: a step over 1500 ms splits the series', () => {
  const r = rows(100, () => 2);
  for (let i = 50; i < 100; i++) r[i].t += 5000;
  assert.ok(report(r).join('\n').includes('runs of 41 s: 100.0% (20 of 20 start seconds)'));
});

test('a series shorter than a run reports 0 of 0', () => {
  assert.ok(report(rows(5, () => 2)).join('\n').includes('runs of 8 s: 0.0% (0 of 0 start seconds)'));
});

test('--exclude drops a stretch and splits runs', () => {
  const r = rows(100, () => 2);
  // end + 60 s covers t in [sample 45, sample 49]: five samples dropped, two segments of 45 and 50
  const o = cap({ s: jsonl(r), e: JSON.stringify({ start: r[45].t, end: r[49].t - 60000 }) + '\n' });
  assert.equal(run(['--report', 's', '--exclude', 'e'], o.deps), 0);
  assert.ok(o.out.startsWith('hours sampled: 0.03 (first '));
  assert.ok(o.out.includes('runs of 41 s: 100.0% (15 of 15 start seconds)'));
});

test('--exclude accepts ISO-8601 start and end as well as epoch ms', () => {
  const r = rows(100, () => 2);
  const e = JSON.stringify({ start: new Date(r[45].t).toISOString(), end: new Date(r[49].t - 60000).toISOString() }) + '\n';
  const o = cap({ s: jsonl(r), e });
  assert.equal(run(['--report', 's', '--exclude', 'e'], o.deps), 0);
  assert.ok(o.out.includes('runs of 41 s: 100.0% (15 of 15 start seconds)'));
  assert.equal(o.err, '');
});

test('--exclude reports each unusable row by line number and still applies the rest', () => {
  const r = rows(100, () => 2);
  const good = JSON.stringify({ start: r[45].t, end: r[49].t - 60000 });
  const e = [JSON.stringify({ start: 'not a time', end: r[49].t }), good, 'not json', JSON.stringify({ start: r[1].t })].join('\n') + '\n';
  const o = cap({ s: jsonl(r), e });
  assert.equal(run(['--report', 's', '--exclude', 'e'], o.deps), 0);
  assert.ok(o.out.includes('runs of 41 s: 100.0% (15 of 15 start seconds)'));
  assert.deepEqual(o.err.trim().split('\n').map((l) => /line (\d+)/.exec(l)[1]), ['1', '3', '4']);
});

test('idleCoresBetween sums per-core idle deltas', () => {
  assert.equal(idleCoresBetween([0, 1000], [500, 1900]), 1.4);
  assert.equal(idleCoresBetween([1000], [500]), 0);
});

test('--hours under 20 is refused', () => {
  const o = cap();
  assert.equal(run(['--sample', '--out', 'f', '--hours', '19'], o.deps), 2);
  assert.deepEqual(o.appended, []);
});

test('an unreadable report file exits 1; bad usage exits 2', () => {
  assert.equal(run(['--report', 'missing'], cap().deps), 1);
  assert.equal(run([], cap().deps), 2);
});

test('--sample appends one line per tick and stops at the end', async () => {
  const o = cap();
  let t = BASE; let idle = 0; let tick;
  o.deps.now = () => t;
  o.deps.cpus = () => [{ times: { idle } }];
  o.deps.setInterval = (fn) => { tick = fn; return 1; };
  const p = run(['--sample', '--out', 'f', '--hours', '20'], o.deps);
  t += 1000; idle += 400; tick();
  assert.deepEqual(o.appended[0], ['f', JSON.stringify({ t: BASE + 1000, idleCores: 0.4 }) + '\n']);
  t += 20 * 3600e3; tick();
  assert.equal(await p, 0);
});

test('a step of exactly 1500 ms does not split a series; 1501 ms does', () => {
  const mk = (gap) => { const r = rows(100, () => 2); for (let i = 50; i < 100; i++) r[i].t += gap - 1000; return report(r).join('\n'); };
  assert.ok(mk(1500).includes('runs of 41 s: 100.0% (60 of 60 start seconds)'));
  assert.ok(mk(1501).includes('runs of 41 s: 100.0% (20 of 20 start seconds)'));
});

test('--hours 20 is accepted', () => {
  const o = cap();
  o.deps.now = () => BASE; o.deps.cpus = () => [{ times: { idle: 0 } }]; o.deps.setInterval = () => 1;
  const p = run(['--sample', '--out', 'f', '--hours', '20'], o.deps);
  assert.ok(p instanceof Promise);
  assert.equal(o.err, '');
});

test('an unreadable --exclude file exits 1', () => {
  const o = cap({ s: jsonl(rows(10, () => 2)) });
  assert.equal(run(['--report', 's', '--exclude', 'nope'], o.deps), 1);
  assert.equal(o.out, '');
});

test('--sample keeps going across ticks until now() passes the end', async () => {
  const o = cap();
  let t = BASE; let tick; let done = false;
  o.deps.now = () => t; o.deps.cpus = () => [{ times: { idle: 0 } }]; o.deps.setInterval = (fn) => { tick = fn; return 1; };
  const p = run(['--sample', '--out', 'f', '--hours', '20'], o.deps).then((c) => { done = true; return c; });
  for (let i = 0; i < 3; i++) { t += 1000; tick(); }
  await Promise.resolve();
  assert.equal(done, false);
  assert.equal(o.appended.length, 3);
  t = BASE + 20 * 3600e3; tick();
  assert.equal(await p, 0);
  assert.equal(o.appended.length, 4);
});

test('an empty samples file prints the n/a first line', () => {
  const o = cap({ s: '' });
  assert.equal(run(['--report', 's'], o.deps), 0);
  assert.equal(o.out.split('\n')[0], 'hours sampled: 0.00 (first n/a, last n/a)');
});

test('--sample with an unwritable --out names the file on stderr and exits 1', async () => {
  const o = cap();
  o.deps.now = () => BASE; o.deps.cpus = () => [{ times: { idle: 0 } }];
  let tick; o.deps.setInterval = (fn) => { tick = fn; return 1; };
  o.deps.appendFile = () => { throw new Error('EACCES'); };
  const p = run(['--sample', '--out', '/nope/f', '--hours', '20'], o.deps);
  tick();
  assert.equal(await p, 1);
  assert.match(o.err, /\/nope\/f/);
});
