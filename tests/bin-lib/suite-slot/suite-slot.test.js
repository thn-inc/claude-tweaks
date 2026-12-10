'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const mod = require('../../../plugin/bin/lib/suite-slot');
const { acquireSlot, slotIndexOf, defaultSlotBase } = mod;

test('AC2.1: run-tests.js re-exports the module\'s own functions', () => {
  const runTests = require('../../../tools/run-tests.js');
  for (const name of ['acquireSlot', 'releaseSlot', 'isPidAlive', 'ensureOwnDir', 'slotLane', 'resolveSlots']) {
    assert.strictEqual(typeof mod[name], 'function', `${name} is exported by the module`);
    assert.strictEqual(runTests[name], mod[name], `${name} is the module's own function`);
  }
});

test('slotIndexOf reads the slot number', () => {
  assert.strictEqual(slotIndexOf('/x/slot-0.lock'), 0);
  assert.strictEqual(slotIndexOf('/x/subset/slot-12.lock'), 12);
  assert.strictEqual(slotIndexOf('/x/ticket-3.json'), null);
  assert.strictEqual(slotIndexOf('/x/slot-1.reclaim'), null);
});

test('defaultSlotBase prefers CT_TEST_SUITE_SLOT_DIR', () => {
  assert.strictEqual(defaultSlotBase({ CT_TEST_SUITE_SLOT_DIR: '/d' }, '/t'), '/d');
  assert.strictEqual(defaultSlotBase({}, '/t'), path.join('/t', 'ct-test-suite-slots'));
  assert.strictEqual(defaultSlotBase({ CT_TEST_SUITE_SLOT_DIR: '' }, '/t'), path.join('/t', 'ct-test-suite-slots'));
});

// Pre-writes a live-looking holder on slot 0, calls acquireSlot, and frees the slot from the fake
// sleep so the wait loop ends after one logged poll.
function acquireBehindHolder(extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-slot-test-'));
  const lock = path.join(dir, 'slot-0.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: 424242, startedAt: 'then', cwd: '/elsewhere' }));
  const lines = [];
  let sleeps = 0;
  try {
    const result = acquireSlot({
      dir,
      slots: 1,
      pid: process.pid,
      cwd: '/here',
      isAlive: (p) => p === 424242,
      now: Date.now,
      sleep: () => {
        sleeps += 1;
        fs.unlinkSync(lock);
      },
      log: (line) => lines.push(line),
      ...extra,
    });
    return { result, lines, sleeps };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('acquireSlot names the caller\'s label and hint in its wait line', () => {
  const { result, lines, sleeps } = acquireBehindHolder({ label: 'verify.js [full lane]', hint: 'raise concurrency.suiteSlots' });
  assert.strictEqual(sleeps, 1);
  assert.strictEqual(lines.length, 1);
  assert.ok(
    lines[0].startsWith('verify.js [full lane]: waiting for a test-suite slot — held by pid 424242 (cwd /elsewhere)'),
    lines[0],
  );
  assert.ok(lines[0].includes('raise concurrency.suiteSlots'), lines[0]);
  assert.ok(!lines[0].includes('CT_TEST_SUITE_SLOTS'), lines[0]);
  assert.ok(result.endsWith('slot-0.lock'), result);
});

test('acquireSlot names the label and hint in its queued-behind line too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-slot-test-'));
  const ticket = path.join(dir, 'ticket-1.json');
  fs.writeFileSync(ticket, JSON.stringify({ pid: 424242, startedAt: 'then', cwd: '/elsewhere', slots: 1 }));
  const lines = [];
  try {
    acquireSlot({
      dir,
      slots: 1,
      pid: process.pid,
      cwd: '/here',
      isAlive: (p) => p === 424242,
      now: Date.now,
      sleep: () => fs.unlinkSync(ticket),
      log: (line) => lines.push(line),
      label: 'verify.js [full lane]',
      hint: 'raise concurrency.suiteSlots',
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].startsWith('verify.js [full lane]: waiting for a test-suite slot — queued behind pid 424242'), lines[0]);
  assert.ok(lines[0].includes('raise concurrency.suiteSlots') && lines[0].includes('(ticket: '), lines[0]);
});

test('acquireSlot\'s default label is neutral, never a maintainer tool\'s name (#5119)', () => {
  const { lines } = acquireBehindHolder({});
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].startsWith('suite-slot: waiting for a test-suite slot — held by pid 424242'), lines[0]);
  assert.ok(lines[0].includes('set CT_TEST_SUITE_SLOTS to raise the limit (lock: '), lines[0]);
  const logged = [];
  assert.strictEqual(mod.resolveSlots({ CT_TEST_SUITE_SLOTS: 'x' }, (l) => logged.push(l)), 1);
  assert.ok(logged[0].startsWith('suite-slot: ignoring invalid CT_TEST_SUITE_SLOTS'), logged[0]);
});

test('ensureOwnDir\'s refusal names the override variable when the caller has one (#5119)', {
  skip: process.platform === 'win32' && 'win32: creating a symlink needs extra privileges',
}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-slot-test-'));
  try {
    // A symlink in the directory's place: not a real directory, refused whoever owns it.
    const target = path.join(dir, 'elsewhere');
    fs.mkdirSync(target);
    const link = path.join(dir, 'link');
    fs.symlinkSync(target, link);
    assert.throws(() => mod.ensureOwnDir(link, mod.SLOT_DIR_VAR),
      (err) => err.message === `${link} is not a directory owned by this user — remove it and re-run, or set CT_TEST_SUITE_SLOT_DIR to a directory this user owns.`);
    assert.throws(() => mod.ensureOwnDir(link), (err) => err.message === `${link} is not a directory owned by this user — remove it and re-run.`);
    // acquireSlot refuses its lane directory the same way.
    assert.throws(() => acquireSlot({
      dir: link, slots: 1, pid: process.pid, cwd: '/here', isAlive: () => false, now: Date.now, sleep: () => {}, log: () => {},
    }), /or set CT_TEST_SUITE_SLOT_DIR to a directory this user owns\.$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// #5761: the quick lane. Holders are fake pid 424242 reported live; the acquirer is pid 111.
const { scratchDir } = require('../../helpers/tmp-dir');
const { readText } = require('../../helpers/read-skill');
const { spawn } = require('child_process');

const noSleep = () => { throw new Error('sleep must not be called'); };
const isLive = (p) => p === 424242;

function held(dir, i) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, `slot-${i}.lock`), JSON.stringify({ pid: 424242, startedAt: 'then', cwd: '/elsewhere' }));
}

function acquireIn(dir, slots, extra = {}) {
  return acquireSlot({
    dir, slots, pid: 111, cwd: '/here', isAlive: isLive, now: Date.now, sleep: noSleep, log: () => {}, ...extra,
  });
}

test('#5761 slotLane: quick lane, its knob and default; unknown lanes throw', () => {
  assert.deepStrictEqual(mod.slotLane('/s', 'quick'), { dir: path.join('/s', 'quick'), slotsVar: 'CT_TEST_QUICK_SLOTS', defaultSlots: 2 });
  assert.strictEqual(mod.QUICK_MAX_FILES, 4);
  assert.deepStrictEqual(mod.LANE_NAMES, ['full', 'subset', 'quick']);
  for (const bad of [true, false, 'fast', undefined]) assert.throws(() => mod.slotLane('/s', bad), TypeError);
});

test('#5761 resolveSlots: unset returns the fallback; invalid names the fallback actually used', () => {
  assert.strictEqual(mod.resolveSlots({}, () => {}, 'CT_TEST_QUICK_SLOTS', 'x', 2), 2);
  const lines = [];
  assert.strictEqual(mod.resolveSlots({ CT_TEST_QUICK_SLOTS: 'x' }, (l) => lines.push(l), 'CT_TEST_QUICK_SLOTS', 'run-tests.js', 2), 2);
  assert.deepStrictEqual(lines, ['run-tests.js: ignoring invalid CT_TEST_QUICK_SLOTS="x" (want a positive integer) — using 2 slots.']);
});

test('#5761 AC1.1: with the full and subset slots held live, a quick acquire returns quick/slot-0.lock without sleeping', () => {
  const base = scratchDir('quick-ac11-');
  held(base, 0);
  held(path.join(base, 'subset'), 0);
  const lane = mod.slotLane(base, 'quick');
  assert.strictEqual(acquireIn(lane.dir, lane.defaultSlots), path.join(base, 'quick', 'slot-0.lock'));
});

test('#5761 AC2.1: with every quick slot held live, a subset acquire returns subset/slot-0.lock without sleeping', () => {
  const base = scratchDir('quick-ac21-');
  const quick = mod.slotLane(base, 'quick').dir;
  held(quick, 0);
  held(quick, 1);
  const lane = mod.slotLane(base, 'subset');
  assert.strictEqual(acquireIn(lane.dir, lane.defaultSlots), path.join(base, 'subset', 'slot-0.lock'));
});

test('#5761 AC20.1: quick/slot-0 held — a limit-1 acquire waits, a limit-2 acquire returns quick/slot-1.lock', () => {
  const base = scratchDir('quick-ac201-');
  const quick = mod.slotLane(base, 'quick').dir;
  held(quick, 0);
  const lines = [];
  assert.throws(() => acquireIn(quick, 1, { sleep: () => { throw new Error('WAITED'); }, log: (l) => lines.push(l) }), /WAITED/);
  assert.ok(lines.length === 1 && lines[0].includes(path.join(quick, 'slot-0.lock')), lines.join('\n'));
  for (const name of fs.readdirSync(quick).filter((n) => n.startsWith('ticket-'))) {
    assert.ok(!fs.readFileSync(path.join(quick, name), 'utf8').includes('"pid":111'), `${name} still names 111`);
  }
  assert.strictEqual(acquireIn(quick, 2), path.join(quick, 'slot-1.lock'));
});

test('#5761 AC20.2: only quick/slot-1 held — a limit-1 acquire returns quick/slot-0.lock', () => {
  const base = scratchDir('quick-ac202-');
  const quick = mod.slotLane(base, 'quick').dir;
  held(quick, 1);
  assert.strictEqual(acquireIn(quick, 1), path.join(quick, 'slot-0.lock'));
});

test('#5761 AC5.1: with quick/ and waits/ present in the slot base, a full-lane acquire returns <base>/slot-0.lock', () => {
  const base = scratchDir('quick-ac51-');
  const quick = mod.slotLane(base, 'quick').dir;
  held(quick, 0);
  fs.writeFileSync(path.join(quick, 'ticket-1.json'), JSON.stringify({ pid: 424242, startedAt: 'then', cwd: '/elsewhere', slots: 2 }));
  fs.mkdirSync(path.join(base, 'waits'), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(base, 'waits', '2026-12-04.jsonl'), '{}\n');
  const full = mod.slotLane(base, 'full').dir;
  assert.strictEqual(acquireIn(full, 1), path.join(base, 'slot-0.lock'));
});

// AC3: arrival order inside the quick lane, with real waiter processes (modelled on WAITER in
// tests/run-tests-isolation.test.js).
const QUICK_WAITER = `
const fs = require('fs');
const [runner, dir, slots, pollMs, name, outFile] = process.argv.slice(1);
const { acquireSlot, isPidAlive } = require(runner);
const cell = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => Atomics.wait(cell, 0, 0, ms);
acquireSlot({
  dir, slots: Number(slots), pid: process.pid, cwd: process.cwd(), isAlive: isPidAlive, now: Date.now,
  sleep, pollMs: Number(pollMs), log: () => fs.appendFileSync(outFile, 'waiting ' + name + '\\n'),
});
fs.appendFileSync(outFile, 'acquired ' + name + '\\n');
sleep(60000);
`;

test('#5761 AC3.1: with both quick slots held and two quick waiters queued, the earlier ticket acquires first', async () => {
  const root = scratchDir('quick-ac31-');
  const quick = mod.slotLane(root, 'quick').dir;
  fs.mkdirSync(quick, { recursive: true, mode: 0o700 });
  const lock0 = path.join(quick, 'slot-0.lock');
  const lock1 = path.join(quick, 'slot-1.lock');
  for (const lock of [lock0, lock1]) {
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: 'now', cwd: process.cwd() }));
  }
  const outFile = path.join(root, 'out.txt');
  const events = () => (fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean) : []);
  const children = [];
  const runner = path.resolve(__dirname, '../../../plugin/bin/lib/suite-slot.js');
  const start = (name) => {
    // stderr goes to a file so a crashing waiter can be quoted instead of timing out naming nothing.
    const stderrPath = path.join(root, `stderr-${name}.txt`);
    const stderrFd = fs.openSync(stderrPath, 'w');
    try {
      const child = spawn(process.execPath, ['-e', QUICK_WAITER, runner, quick, '2', '20', name, outFile],
        { stdio: ['ignore', 'ignore', stderrFd], timeout: 60000, killSignal: 'SIGKILL' });
      children.push({ child, stderrPath });
    } finally {
      fs.closeSync(stderrFd);
    }
  };
  const stderrs = () => children.map((c) => `${path.basename(c.stderrPath)}: ${fs.readFileSync(c.stderrPath, 'utf8')}`).join('\n');
  const until = async (event) => {
    const deadline = Date.now() + 60000;
    while (!events().includes(event)) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for "${event}"; saw ${JSON.stringify(events())}\n${stderrs()}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  try {
    start('A');
    await until('waiting A');
    start('B');
    await until('waiting B');
    fs.unlinkSync(lock0);
    await until('acquired A');
    assert.ok(!events().includes('acquired B'), 'B must not acquire before A');
    fs.unlinkSync(lock1);
    await until('acquired B');
  } finally {
    for (const { child } of children) child.kill('SIGKILL');
  }
});

// The wait log (#5761): one JSON line per queued/acquired/released event under <base>/waits.
const T0 = Date.parse('2026-12-04T10:00:00.000Z');
const fixedNow = () => T0;

function readLog(dir) {
  const lines = [];
  if (!fs.existsSync(dir)) return lines;
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')).sort()) {
    if (!fs.statSync(path.join(dir, name)).isFile()) continue;
    for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n').filter(Boolean)) lines.push(JSON.parse(line));
  }
  return lines;
}

function dayFile(dir, name, body = '{}\n') {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, name), body);
}

test('#5761 a waitLog acquire and release write queued, acquired, released with the spec fields', () => {
  const base = scratchDir('waitlog-fields-');
  const quick = mod.slotLane(base, 'quick').dir;
  const waits = path.join(base, 'waits');
  const warnings = [];
  const waitLog = { dir: waits, lane: 'quick', files: 3, pattern: true, tool: 'run-tests.js', warn: (l) => warnings.push(l) };
  const lock = acquireIn(quick, 2, { cwd: '/work/a', now: fixedNow, waitLog });
  mod.releaseSlot(lock, 111, { waitLog, now: () => T0 + 5000 });
  const lines = readLog(waits).filter((l) => l.pid === 111);
  assert.deepStrictEqual(lines.map((l) => l.event), ['queued', 'acquired', 'released']);
  const [queued, acquired, released] = lines;
  assert.deepStrictEqual(queued, {
    v: 1, event: 'queued', at: '2026-12-04T10:00:00.000Z', queuedAt: '2026-12-04T10:00:00.000Z',
    lane: 'quick', limit: 2, files: 3, pattern: true, tool: 'run-tests.js', pid: 111, cwd: '/work/a',
  });
  assert.deepStrictEqual(acquired, {
    v: 1, event: 'acquired', at: '2026-12-04T10:00:00.000Z', queuedAt: '2026-12-04T10:00:00.000Z',
    waitedMs: 0, lane: 'quick', index: 0, pid: 111,
  });
  assert.deepStrictEqual(released, {
    v: 1, event: 'released', at: '2026-12-04T10:00:05.000Z', queuedAt: '2026-12-04T10:00:00.000Z',
    lane: 'quick', index: 0, pid: 111, heldMs: 5000,
  });
  assert.deepStrictEqual(fs.readdirSync(waits), ['2026-12-04.jsonl']);
  assert.ok(!fs.existsSync(lock), 'the lock is removed');
  assert.deepStrictEqual(warnings, []);
});

test('#5761 a waitLog without files, pattern or tool logs null, false, null', () => {
  const base = scratchDir('waitlog-defaults-');
  const waitLog = { dir: path.join(base, 'waits'), lane: 'full' };
  acquireIn(base, 1, { now: fixedNow, waitLog });
  const [queued] = readLog(waitLog.dir);
  assert.strictEqual(queued.files, null);
  assert.strictEqual(queued.pattern, false);
  assert.strictEqual(queued.tool, null);
});

test('#5761 without waitLog nothing is written and no waits/ is created', () => {
  const base = scratchDir('waitlog-off-');
  const quick = mod.slotLane(base, 'quick').dir;
  const lock = acquireIn(quick, 2, { now: fixedNow });
  mod.releaseSlot(lock, 111, { now: fixedNow });
  assert.ok(!fs.existsSync(path.join(base, 'waits')));
});

test('#5761 AC16.1: creating a new day file removes only the 15-day-old dated file', () => {
  const base = scratchDir('waitlog-retention-');
  const waits = path.join(base, 'waits');
  dayFile(waits, '2026-11-19.jsonl');
  dayFile(waits, '2026-11-20.jsonl');
  dayFile(waits, 'notes.txt');
  fs.mkdirSync(path.join(waits, '2026-11-01.jsonl'));
  const lock = acquireIn(mod.slotLane(base, 'quick').dir, 2, { now: fixedNow, waitLog: { dir: waits, lane: 'quick' } });
  assert.ok(lock.endsWith('slot-0.lock'));
  assert.deepStrictEqual(fs.readdirSync(waits).sort(), ['2026-11-01.jsonl', '2026-11-20.jsonl', '2026-12-04.jsonl', 'notes.txt']);
});

test('#5761 retention runs only when the writer creates the day file', () => {
  const base = scratchDir('waitlog-noprune-');
  const waits = path.join(base, 'waits');
  dayFile(waits, '2026-11-19.jsonl');
  dayFile(waits, '2026-12-04.jsonl', '');
  const waitLog = { dir: waits, lane: 'quick' };
  const lock = acquireIn(mod.slotLane(base, 'quick').dir, 2, { now: fixedNow, waitLog });
  mod.releaseSlot(lock, 111, { waitLog, now: fixedNow });
  assert.ok(fs.existsSync(path.join(waits, '2026-11-19.jsonl')));
  assert.strictEqual(readLog(waits).filter((l) => l.pid === 111).length, 3);
});

test('#5761 concurrent creators: the writer that loses the exclusive create appends and skips retention', () => {
  const base = scratchDir('waitlog-race-');
  const waits = path.join(base, 'waits');
  dayFile(waits, '2026-11-19.jsonl');
  // A sibling creates today's file between this writer's decision to write and its exclusive create:
  // the first 'ax' append finds the file already there and fails with EEXIST.
  const realAppend = fs.appendFileSync;
  let raced = false;
  fs.appendFileSync = (file, data, opts) => {
    if (!raced && opts && opts.flag === 'ax' && String(file).endsWith('2026-12-04.jsonl')) {
      raced = true;
      realAppend(file, '{"v":1,"event":"queued","pid":222}\n', { flag: 'ax' });
    }
    return realAppend(file, data, opts);
  };
  try {
    acquireIn(mod.slotLane(base, 'quick').dir, 2, { now: fixedNow, waitLog: { dir: waits, lane: 'quick' } });
  } finally {
    fs.appendFileSync = realAppend;
  }
  assert.ok(raced, 'the race was injected');
  assert.ok(fs.existsSync(path.join(waits, '2026-11-19.jsonl')), 'the losing writer must not prune');
  const lines = readLog(waits);
  assert.deepStrictEqual(lines.filter((l) => l.pid !== undefined).map((l) => l.pid).sort(), [111, 111, 222]);
});

test('#5761 a failing log write warns once per process and never fails the acquire', () => {
  const base = scratchDir('waitlog-fail-');
  const waits = path.join(base, 'waits-is-a-file');
  fs.writeFileSync(waits, 'not a directory');
  const warnings = [];
  const waitLog = { dir: waits, lane: 'quick', warn: (l) => warnings.push(l) };
  // A fresh copy of the module: its warn-once flag is module-level, so the test must not depend on order.
  const modPath = require.resolve('../../../plugin/bin/lib/suite-slot');
  const cached = require.cache[modPath];
  delete require.cache[modPath];
  const fresh = require(modPath);
  require.cache[modPath] = cached;
  const lock = fresh.acquireSlot({
    dir: mod.slotLane(base, 'quick').dir, slots: 2, pid: 111, cwd: '/here', isAlive: isLive, now: fixedNow, sleep: noSleep, log: () => {}, waitLog,
  });
  fresh.releaseSlot(lock, 111, { waitLog, now: fixedNow });
  assert.ok(!fs.existsSync(lock), 'the lock was still released');
  assert.strictEqual(warnings.length, 1, warnings.join('\n'));
  assert.match(warnings[0], /^suite-slot: wait log unavailable — .*; the run continues without it$/);
});

test('#5761 a prune failure after a successful append neither warns nor spends the warn-once flag', () => {
  const base = scratchDir('waitlog-prunefail-');
  const waits = path.join(base, 'waits');
  const warnings = [];
  const waitLog = { dir: waits, lane: 'quick', warn: (l) => warnings.push(l) };
  const modPath = require.resolve('../../../plugin/bin/lib/suite-slot');
  const cached = require.cache[modPath];
  delete require.cache[modPath];
  const fresh = require(modPath);
  require.cache[modPath] = cached;
  const realReaddir = fs.readdirSync;
  fs.readdirSync = (dir, ...rest) => {
    if (String(dir) === waits) throw new Error('prune boom');
    return realReaddir(dir, ...rest);
  };
  let lock;
  try {
    lock = fresh.acquireSlot({
      dir: mod.slotLane(base, 'quick').dir, slots: 2, pid: 111, cwd: '/here', isAlive: isLive, now: fixedNow, sleep: noSleep, log: () => {}, waitLog,
    });
  } finally {
    fs.readdirSync = realReaddir;
  }
  assert.ok(readLog(waits).some((l) => l.pid === 111 && l.event === 'queued'), 'the queued line was written');
  assert.deepStrictEqual(warnings, []);
  // The flag is unspent: a real write failure afterwards still warns.
  fs.rmSync(waits, { recursive: true });
  fs.writeFileSync(waits, 'not a directory');
  fresh.releaseSlot(lock, 111, { waitLog, now: fixedNow });
  assert.strictEqual(warnings.length, 1, warnings.join('\n'));
});

function headerOf() {
  const text = readText(path.resolve(__dirname, '../../../plugin/bin/lib/suite-slot.js'));
  return text.slice(0, text.indexOf('const fs = require'));
}

function assertHeaderPins(header) {
  assert.ok(header.includes('`quick/`'), 'the header lists `quick/` as a stable name');
  assert.ok(header.includes('`waits/`'), 'the header lists `waits/` as a stable name');
  assert.match(header, /keeps its field names stable/, 'the header says the log field names are stable');
  assert.match(header, /`heldMs` is `null`/, 'the header says heldMs is null when the start is unknown');
}

test('#5761 AC19.4: the library header lists quick/ and waits/ as stable names and says log fields are stable', () => {
  const header = headerOf();
  assertHeaderPins(header);
  assert.throws(() => assertHeaderPins(header.replaceAll('`waits/`', 'waits')), /`waits\/`/);
  assert.throws(() => assertHeaderPins(header.replace('keeps its field names stable', 'keeps its names')), /field names are stable/);
  assert.throws(() => assertHeaderPins(header.replace('`heldMs` is `null`', 'heldMs is')), /heldMs is null/);
});

test('#5761 heldMs is written as null when the lock has no readable start', () => {
  const base = scratchDir('waitlog-heldms-');
  const waits = path.join(base, 'waits');
  const waitLog = { dir: waits, lane: 'quick', warn: () => {} };
  const lock = acquireIn(mod.slotLane(base, 'quick').dir, 2, { now: fixedNow, waitLog });
  fs.writeFileSync(lock, JSON.stringify({ pid: 111, startedAt: 'garbage', cwd: '/here' }));
  mod.releaseSlot(lock, 111, { waitLog, now: fixedNow });
  const released = readLog(waits).find((l) => l.event === 'released');
  assert.ok(released, 'released line written');
  assert.strictEqual(released.heldMs, null);
});

const WAIT_WAITER = `
const path = require('path');
const [runner, dir, waits] = process.argv.slice(1);
const { acquireSlot, isPidAlive } = require(runner);
const cell = new Int32Array(new SharedArrayBuffer(4));
acquireSlot({
  dir, slots: 2, pid: process.pid, cwd: process.cwd(), isAlive: isPidAlive, now: Date.now,
  sleep: (ms) => Atomics.wait(cell, 0, 0, ms), pollMs: 20, log: () => {},
  waitLog: { dir: waits, lane: 'quick', tool: null },
});
`;

test('#5761 AC14.1: a waiter killed with SIGKILL while queued leaves a queued line and no acquired line', async () => {
  const base = scratchDir('waitlog-kill-');
  const quick = mod.slotLane(base, 'quick').dir;
  fs.mkdirSync(quick, { recursive: true, mode: 0o700 });
  for (const i of [0, 1]) {
    fs.writeFileSync(path.join(quick, `slot-${i}.lock`), JSON.stringify({ pid: process.pid, startedAt: 'now', cwd: process.cwd() }));
  }
  const waits = path.join(base, 'waits');
  const runner = path.resolve(__dirname, '../../../plugin/bin/lib/suite-slot.js');
  const stderrPath = path.join(base, 'stderr.txt');
  const stderrFd = fs.openSync(stderrPath, 'w');
  let child;
  try {
    child = spawn(process.execPath, ['-e', WAIT_WAITER, runner, quick, waits], { stdio: ['ignore', 'ignore', stderrFd], timeout: 60000, killSignal: 'SIGKILL' });
  } finally {
    fs.closeSync(stderrFd);
  }
  const exited = new Promise((resolve) => child.on('exit', resolve));
  try {
    const deadline = Date.now() + 60000;
    while (!readLog(waits).some((l) => l.pid === child.pid && l.event === 'queued')) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for the queued line\n${fs.readFileSync(stderrPath, 'utf8')}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  } finally {
    child.kill('SIGKILL');
    await exited;
  }
  assert.deepStrictEqual(readLog(waits).filter((l) => l.pid === child.pid).map((l) => l.event), ['queued']);
});

const { missingFactsOf, assertEachPatternGoesRed, sectionOf } = require('../../helpers/conformance-asserts');
const { slotEnv } = require('../../helpers/suite-slot-env');
const REPO_ROOT = path.resolve(__dirname, '../../..');
const SUITE_SLOTS = path.join(REPO_ROOT, 'plugin/skills/test/suite-slots.md');

test('#5761 AC19.1: suite-slots.md has a quick lanes row, a three-lane slot count, and lane as an open set', () => {
  const text = readText(SUITE_SLOTS);
  const proves = (scope, patterns) => {
    const missing = missingFactsOf(patterns);
    assert.deepEqual(missing(scope), []);
    assertEachPatternGoesRed(scope, patterns, missing);
  };
  proves(sectionOf(text, '## Lanes'), [
    [/^\| quick \|/m, 'a quick row in the lanes table'],
    [/`subsetLaneSuites`[^\n]*quick lane[^\n]*no file limit/, 'a listed suite takes the quick lane with no file limit'],
    [/at most 4 test files/, 'the quick lane takes at most 4 test files'],
  ]);
  proves(sectionOf(text, '## How many slots'), [
    [/applied to all three lanes/, 'the slot count applies to all three lanes'],
    [/`CT_TEST_QUICK_SLOTS`/, 'verify.js ignores CT_TEST_QUICK_SLOTS'],
  ]);
  proves(text, [
    [/`lane` is an open set: a reader must accept a lane name it does not know/, 'lane is an open set'],
  ]);
});

test('#5761 AC19.2: plugin-structure.md has a slot-waits.js entry in tools/', () => {
  const text = readText(path.join(REPO_ROOT, 'docs/plugin-structure.md'));
  const patterns = [[/slot-waits\.js \(#5761 — /, 'a slot-waits.js entry']];
  const missing = missingFactsOf(patterns);
  assert.deepEqual(missing(text), []);
  assertEachPatternGoesRed(text, patterns, missing);
});

test('#5761 AC19.3: slotEnv removes CT_TEST_QUICK_SLOTS', () => {
  assert.ok(!('CT_TEST_QUICK_SLOTS' in slotEnv('/d', {}, { CT_TEST_QUICK_SLOTS: '3' })));
});

// Every file under `dir` as { path, bytes, mtimeMs }, sorted — the snapshot a read-only call must leave equal.
function snapshotTree(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { out.push({ path: p, dir: true }); walk(p); continue; }
      out.push({ path: p, bytes: fs.readFileSync(p, 'utf8'), mtimeMs: fs.statSync(p).mtimeMs });
    }
  };
  walk(dir);
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function holderFixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-slot-list-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const holder = (pid, n) => JSON.stringify({ pid, startedAt: `2026-12-09T00:00:0${n}.000Z`, cwd: `/work/${n}` });
  fs.mkdirSync(path.join(base, 'subset'));
  fs.mkdirSync(path.join(base, 'quick'));
  fs.mkdirSync(path.join(base, 'waits'));
  fs.writeFileSync(path.join(base, 'slot-0.lock'), holder(424242, 1));
  fs.writeFileSync(path.join(base, 'subset', 'slot-1.lock'), holder(424242, 2));
  fs.writeFileSync(path.join(base, 'quick', 'slot-0.lock'), holder(424242, 3));
  fs.writeFileSync(path.join(base, 'slot-1.lock'), holder(424243, 4));
  fs.writeFileSync(path.join(base, 'slot-2.lock'), 'not json');
  fs.writeFileSync(path.join(base, 'ticket-0.json'), holder(424242, 5));
  fs.writeFileSync(path.join(base, 'slot-0.reclaim'), '');
  return base;
}

test('AC7.1: listSlotHolders lists live holders in the full, subset and quick directories', (t) => {
  const base = holderFixture(t);
  const got = mod.listSlotHolders(base, { isAlive: (p) => p === 424242 });
  assert.deepStrictEqual(got, [
    { lane: 'full', index: 0, pid: 424242, cwd: '/work/1', startedAt: '2026-12-09T00:00:01.000Z' },
    { lane: 'subset', index: 1, pid: 424242, cwd: '/work/2', startedAt: '2026-12-09T00:00:02.000Z' },
    { lane: 'quick', index: 0, pid: 424242, cwd: '/work/3', startedAt: '2026-12-09T00:00:03.000Z' },
  ]);
});

test('AC7.1 AC7.2: listSlotHolders never creates, removes or rewrites a file', (t) => {
  const base = holderFixture(t);
  const before = snapshotTree(base);
  mod.listSlotHolders(base, { isAlive: (p) => p === 424242 });
  assert.deepStrictEqual(snapshotTree(base), before);
});

test('AC7.1: listSlotHolders on a missing base returns []', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-slot-list-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = path.join(root, 'absent');
  assert.deepStrictEqual(mod.listSlotHolders(base, { isAlive: () => true }), []);
  assert.strictEqual(fs.existsSync(base), false);
});
