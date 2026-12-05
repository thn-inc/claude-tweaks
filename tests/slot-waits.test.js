'use strict';
// #5761: tools/slot-waits.js — per-lane queue waits from the suite-slot wait log, and a replayed before
// figure for quick-lane runs. Fixture logs are hand-built day files in a scratch slot base; `run` is called
// in-process with collected output and an injected liveness check.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { run, readLog } = require('../tools/slot-waits');

const LIMITS = [
  'Runs from checkouts or plugin builds without the wait log are missing, and runs still holding a slot (no `released` line) are left out of the replay and counted in left out, so the before figure is a lower bound.',
  'The replay keeps each run\'s logged arrival time and hold time; it estimates the old rule on the same workload and is not a rerun.',
];

const line = (obj) => JSON.stringify(obj);

function base(files) {
  const dir = scratchDir('ct-slot-waits-');
  fs.mkdirSync(path.join(dir, 'waits'));
  for (const [name, lines] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, 'waits', name), lines.map((l) => (typeof l === 'string' ? l : line(l))).join('\n') + '\n');
  }
  return dir;
}

// The three lines of one run; `acquired`/`released` are left out when their option is false.
function runLines({ pid, lane, queuedAt, limit = 1, waitedMs = 0, heldMs, acquired = true, released = true, extra = {} }) {
  const q = Date.parse(queuedAt);
  const acqAt = new Date(q + waitedMs).toISOString();
  const out = [{ v: 1, event: 'queued', at: queuedAt, queuedAt, lane, limit, files: 1, pattern: false, tool: 'run-tests.js', pid, cwd: '/x', ...extra }];
  if (acquired) out.push({ v: 1, event: 'acquired', at: acqAt, queuedAt, waitedMs, lane, index: 0, pid, ...extra });
  if (acquired && released) {
    out.push({ v: 1, event: 'released', at: new Date(q + waitedMs + (heldMs ?? 0)).toISOString(), queuedAt, lane, index: 0, pid, heldMs, ...extra });
  }
  return out;
}

function call(argv, deps = {}) {
  const out = [];
  const err = [];
  const code = run(argv, { stdout: (t) => out.push(t), stderr: (t) => err.push(t), isAlive: () => false, ...deps });
  return { code, stdout: out.join(''), stderr: err.join('') };
}

function json(argv, deps) {
  const r = call([...argv, '--json'], deps);
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const AC17_LOG = [
  ...runLines({ pid: 100, lane: 'subset', queuedAt: '2026-12-04T20:20:00.000Z', limit: 1, heldMs: 420000 }),
  ...runLines({ pid: 201, lane: 'quick', queuedAt: '2026-12-04T20:21:00.000Z', limit: 2, heldMs: 5000 }),
  ...runLines({ pid: 202, lane: 'quick', queuedAt: '2026-12-04T20:24:26.000Z', limit: 2, heldMs: 3000 }),
  ...runLines({ pid: 203, lane: 'quick', queuedAt: '2026-12-04T20:25:19.000Z', limit: 2, heldMs: 4000 }),
];

test('#5761 AC17.1: the replay serves quick runs behind the logged subset run', () => {
  const dir = base({ '2026-12-04.jsonl': AC17_LOG });
  const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z']);
  assert.equal(out.replaySlots, 1);
  assert.equal(out.lanes.quick.runs, 3);
  assert.equal(out.lanes.subset.runs, 1);
  assert.equal(out.quickReplay.runs, 3);
  assert.equal(out.quickReplay.after.totalMs, 0);
  assert.deepEqual(out.quickReplay.before.waitsMs, [360000, 159000, 109000]);
  assert.deepEqual(out.quickReplay.before, { medianMs: 159000, p90Ms: 360000, maxMs: 360000, totalMs: 628000, waitsMs: [360000, 159000, 109000] });
  assert.equal(out.since, '2026-12-01T00:00:00.000Z');
  assert.equal(out.skippedLines, 0);
});

test('#5761 AC17: --slots overrides the replay slot count; the default is the highest subset-lane limit', () => {
  const dir = base({ '2026-12-04.jsonl': AC17_LOG });
  const two = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z', '--slots', '2']);
  assert.equal(two.replaySlots, 2);
  // With two slots, no quick run waits behind the subset run.
  assert.deepEqual(two.quickReplay.before.waitsMs, [0, 0, 0]);
  const dir3 = base({ '2026-12-04.jsonl': [...AC17_LOG, ...runLines({ pid: 300, lane: 'subset', queuedAt: '2026-12-04T21:00:00.000Z', limit: 3, heldMs: 1 })] });
  assert.equal(json(['--dir', dir3, '--since', '2026-12-01T00:00:00Z']).replaySlots, 3);
});

test('#5761: wait figures use the nearest-rank rule, the value at position ceil(p × n)', () => {
  // n = 4 separates ceil(p × n) - 1 from floor(p × n): the median is the 2nd value, not the 3rd.
  const dir = base({
    '2026-12-04.jsonl': [1000, 2000, 3000, 4000].flatMap((waitedMs, i) => runLines({
      pid: 400 + i, lane: 'quick', queuedAt: `2026-12-04T1${i}:00:00.000Z`, waitedMs, heldMs: 1,
    })),
  });
  const quick = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z']).lanes.quick;
  assert.deepEqual(
    { runs: quick.runs, medianMs: quick.medianMs, p90Ms: quick.p90Ms, maxMs: quick.maxMs, totalMs: quick.totalMs },
    { runs: 4, medianMs: 2000, p90Ms: 4000, maxMs: 4000, totalMs: 10000 },
  );
});

test('#5761: a --slots far above the run count replays like one slot per run, without failing', () => {
  const dir = base({ '2026-12-04.jsonl': AC17_LOG });
  const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z', '--slots', '4294967297']);
  assert.equal(out.replaySlots, 4294967297);
  assert.deepEqual(out.quickReplay.before.waitsMs, [0, 0, 0]);
});

const AC18_LOG = [
  ...runLines({ pid: 901, lane: 'quick', queuedAt: '2026-12-04T10:00:00.000Z', acquired: false }),
  ...runLines({ pid: 902, lane: 'quick', queuedAt: '2026-12-04T10:01:00.000Z', waitedMs: 2000, released: false }),
];

test('#5761 AC18.1 AC18.3: dead pids — 1 abandoned, the unreleased run left out, and the limits stated', () => {
  const dir = base({ '2026-12-04.jsonl': AC18_LOG });
  const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z'], { isAlive: () => false });
  assert.equal(out.lanes.quick.abandoned, 1);
  assert.equal(out.lanes.quick.waiting, 0);
  assert.equal(out.lanes.quick.runs, 1);
  assert.equal(out.lanes.quick.medianMs, 2000);
  assert.equal(out.quickReplay.leftOut, 1);
  assert.equal(out.quickReplay.runs, 0);
  assert.deepEqual(out.quickReplay.limits, LIMITS);
  const text = call(['--dir', dir, '--since', '2026-12-01T00:00:00Z'], { isAlive: () => false });
  assert.equal(text.code, 0, text.stderr);
  for (const sentence of LIMITS) assert.ok(text.stdout.includes(sentence), `missing: ${sentence}\n${text.stdout}`);
  assert.match(text.stdout, /^quick: 1 runs, wait median 2\.0s, p90 2\.0s, max 2\.0s, total 2\.0s, 1 abandoned, 0 waiting$/m);
  assert.match(text.stdout, /^quick replay \(1 slot\(s\)\): 0 runs — .*; 1 left out$/m);
});

test('#5761 AC18.2: the same pids alive — 1 waiting, 0 abandoned', () => {
  const dir = base({ '2026-12-04.jsonl': AC18_LOG });
  const seen = [];
  const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z'], { isAlive: (pid) => { seen.push(pid); return true; } });
  assert.equal(out.lanes.quick.waiting, 1);
  assert.equal(out.lanes.quick.abandoned, 0);
  assert.equal(out.quickReplay.leftOut, 1);
  assert.deepEqual(seen, [901]);
});

test('#5761 ruling B: a released line with heldMs null leaves the run out of the replay and counts it', () => {
  const dir = base({
    '2026-12-04.jsonl': [
      ...runLines({ pid: 100, lane: 'subset', queuedAt: '2026-12-04T20:20:00.000Z', heldMs: null }),
      ...runLines({ pid: 201, lane: 'quick', queuedAt: '2026-12-04T20:21:00.000Z', heldMs: 5000 }),
    ],
  });
  const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z']);
  assert.equal(out.lanes.subset.runs, 1);
  assert.equal(out.quickReplay.leftOut, 1);
  assert.equal(out.quickReplay.runs, 1);
  // The null-hold subset run is not replayed, so the quick run does not wait behind it.
  assert.deepEqual(out.quickReplay.before.waitsMs, [0]);
});

test('#5761 ruling A: a run split across a day boundary is one run', () => {
  const [queued, acquired, released] = runLines({ pid: 201, lane: 'quick', queuedAt: '2026-12-03T23:59:59.000Z', waitedMs: 3000, heldMs: 1000 });
  const dir = base({ '2026-12-03.jsonl': [queued], '2026-12-04.jsonl': [acquired, released] });
  const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z']);
  assert.equal(out.lanes.quick.runs, 1);
  assert.equal(out.lanes.quick.abandoned, 0);
  assert.equal(out.quickReplay.runs, 1);
  assert.equal(out.quickReplay.leftOut, 0);
});

test('#5761 ruling A: a run queued before --since is dropped whole, even with later lines in a later day file', () => {
  const [splitQueued, splitAcquired, splitReleased] = runLines({ pid: 201, lane: 'quick', queuedAt: '2026-12-03T23:59:59.000Z', waitedMs: 3000, released: true, heldMs: 1000 });
  const dir = base({
    '2026-12-03.jsonl': [splitQueued],
    '2026-12-04.jsonl': [
      splitAcquired,
      splitReleased,
      // queued before --since on --since's own day: acquired only, then never released
      ...runLines({ pid: 202, lane: 'quick', queuedAt: '2026-12-04T11:00:00.000Z', waitedMs: 7000, released: false }),
      // queued before --since on the same day, never acquired
      ...runLines({ pid: 203, lane: 'quick', queuedAt: '2026-12-04T11:30:00.000Z', acquired: false }),
      // inside the window
      ...runLines({ pid: 204, lane: 'quick', queuedAt: '2026-12-04T13:00:00.000Z', waitedMs: 1000, heldMs: 2000 }),
    ],
  });
  for (const since of ['2026-12-04T12:00:00Z', '2026-12-04T00:00:00Z']) {
    const out = json(['--dir', dir, '--since', since]);
    const expectedRuns = since === '2026-12-04T12:00:00Z' ? 1 : 2;
    assert.equal(out.lanes.quick.runs, expectedRuns, since);
    assert.equal(out.lanes.quick.abandoned, since === '2026-12-04T12:00:00Z' ? 0 : 1, since);
    assert.equal(out.lanes.quick.waiting, 0, since);
    assert.equal(out.quickReplay.leftOut, since === '2026-12-04T12:00:00Z' ? 0 : 1, since);
    assert.equal(out.quickReplay.runs, 1, since);
    assert.equal(out.lanes.quick.maxMs, since === '2026-12-04T12:00:00Z' ? 1000 : 7000, since);
  }
});

test('#5761 readLog: a day file wholly before the --since day is not read', () => {
  const dir = base({ '2026-12-02.jsonl': ['not json'], '2026-12-04.jsonl': AC17_LOG });
  const reads = [];
  const { runs, skippedLines } = readLog(path.join(dir, 'waits'), {
    since: Date.parse('2026-12-03T00:00:00Z'),
    readdir: fs.readdirSync,
    readFile: (p, enc) => { reads.push(path.basename(p)); return fs.readFileSync(p, enc); },
  });
  assert.deepEqual(reads, ['2026-12-04.jsonl']);
  assert.equal(skippedLines, 0);
  assert.equal(runs.length, 4);
});

test('#5761 AC21.1 AC21.2: a non-JSON line is skipped and counted; an unknown field is read normally', () => {
  const dir = base({
    '2026-12-04.jsonl': ['not json', ...runLines({ pid: 201, lane: 'quick', queuedAt: '2026-12-04T10:00:00.000Z', heldMs: 1000, extra: { future: 1 } })],
  });
  const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z']);
  assert.equal(out.skippedLines, 1);
  assert.equal(out.lanes.quick.runs, 1);
  assert.equal(out.quickReplay.runs, 1);
  const text = call(['--dir', dir, '--since', '2026-12-01T00:00:00Z']);
  assert.match(text.stdout, /^1 unreadable line\(s\) skipped$/m);
});

test('#5761 AC21.1: JSON lacking event, pid or queuedAt is skipped; CRLF line ends are read', () => {
  const lines = runLines({ pid: 201, lane: 'quick', queuedAt: '2026-12-04T10:00:00.000Z', heldMs: 1000 });
  const dir = base({});
  const body = [line({ v: 1, pid: 1, queuedAt: 'x' }), line({ v: 1, event: 'queued', queuedAt: '2026-12-04T10:00:00.000Z' }), line({ v: 1, event: 'queued', pid: 5 }), ...lines.map(line)].join('\r\n') + '\r\n';
  fs.writeFileSync(path.join(dir, 'waits', '2026-12-04.jsonl'), body);
  const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z']);
  assert.equal(out.skippedLines, 3);
  assert.equal(out.lanes.quick.runs, 1);
  assert.equal(out.quickReplay.runs, 1);
});

test('#5761 AC21.3: a day file removed while the tool runs does not fail it', () => {
  const dir = base({ '2026-12-04.jsonl': AC17_LOG });
  const r = call(['--dir', dir, '--since', '2026-12-01T00:00:00Z', '--json'], {
    readdir: (d) => [...fs.readdirSync(d), '2026-12-03.jsonl'],
  });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.lanes.quick.runs, 3);
  assert.equal(out.skippedLines, 0);
});

test('#5761: an absent waits/ is an empty report; an unreadable one exits 1', () => {
  const empty = scratchDir('ct-slot-waits-');
  const out = json(['--dir', empty, '--since', '2026-12-01T00:00:00Z']);
  assert.equal(out.replaySlots, 1);
  assert.equal(out.quickReplay.runs, 0);
  assert.deepEqual(out.quickReplay.before, { medianMs: 0, p90Ms: 0, maxMs: 0, totalMs: 0, waitsMs: [] });
  const bad = call(['--dir', empty], { readdir: () => { const e = new Error('denied'); e.code = 'EACCES'; throw e; } });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /slot-waits\.js: cannot read .*waits.*EACCES/);
});

test('#5761: --dir and --since default to the slot base and seven days before now', () => {
  const dir = base({ '2026-12-04.jsonl': AC17_LOG });
  const now = () => Date.parse('2026-12-05T00:00:00Z');
  const viaEnv = json([], { env: { CT_TEST_SUITE_SLOT_DIR: dir }, now });
  assert.equal(viaEnv.since, '2026-11-28T00:00:00.000Z');
  assert.equal(viaEnv.lanes.quick.runs, 3);
  const tmp = scratchDir('ct-slot-waits-tmp-');
  fs.cpSync(path.join(dir, 'waits'), path.join(tmp, 'ct-test-suite-slots', 'waits'), { recursive: true });
  const viaTmp = json([], { env: {}, tmpdir: tmp, now });
  assert.equal(viaTmp.lanes.quick.runs, 3);
  // A week later the same log is outside the default window.
  assert.equal(json([], { env: { CT_TEST_SUITE_SLOT_DIR: dir }, now: () => Date.parse('2026-12-20T00:00:00Z') }).lanes.quick.runs, 0);
});

test('#5761 usage: --slots must be a positive integer; an unknown flag exits 2; --help exits 0', () => {
  for (const argv of [['--slots', '0'], ['--slots', 'x'], ['--slots', '1.5'], ['--slots'], ['--nope'], ['--since', 'not a time'], ['--dir'], ['stray']]) {
    const r = call(argv, { env: { CT_TEST_SUITE_SLOT_DIR: scratchDir('ct-slot-waits-') } });
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.stderr, /usage: node tools\/slot-waits\.js/, argv.join(' '));
  }
  for (const flag of ['--help', '-h']) {
    const r = call([flag]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /usage: node tools\/slot-waits\.js/);
  }
});

// #6629: a quick run whose bounded wait expired starts without a slot and logs `unslotted` under the
// `queuedAt` its `queued` line carried. It is counted, not reported as waiting or abandoned.
test('#6629 an unslotted line joins its run: counted as unslotted, neither waiting nor abandoned', () => {
  const queuedAt = '2026-12-05T10:00:00.000Z';
  const dir = base({
    '2026-12-05.jsonl': [
      { v: 1, event: 'queued', at: queuedAt, queuedAt, lane: 'quick', limit: 2, files: 1, pattern: false, tool: 'test-run', pid: 300, cwd: '/x' },
      { v: 1, event: 'unslotted', at: '2026-12-05T10:00:20.000Z', queuedAt, waitedMs: 20000, lane: 'quick', limit: 2, maxWaitMs: 20000, files: 1, pattern: false, tool: 'test-run', pid: 300, cwd: '/x' },
    ],
  });
  for (const alive of [false, true]) {
    const out = json(['--dir', dir, '--since', '2026-12-01T00:00:00Z'], { isAlive: () => alive });
    assert.equal(out.lanes.quick.runs, 0);
    assert.equal(out.lanes.quick.unslotted, 1);
    assert.equal(out.lanes.quick.abandoned, 0);
    assert.equal(out.lanes.quick.waiting, 0);
  }
  assert.match(call(['--dir', dir, '--since', '2026-12-01T00:00:00Z']).stdout, /quick: 0 runs.*, 1 unslotted/);
});

test('#6629 an unslotted line with no queued line of its own does not crash the reader', () => {
  const dir = base({
    '2026-12-05.jsonl': [
      { v: 1, event: 'unslotted', at: '2026-12-05T10:00:20.000Z', queuedAt: '2026-12-05T10:00:00.000Z', waitedMs: 20000, lane: 'quick', limit: 2, maxWaitMs: 20000, pid: 301, cwd: '/x' },
    ],
  });
  const r = call(['--dir', dir, '--since', '2026-12-01T00:00:00Z', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).lanes.quick.unslotted, 1);
});
