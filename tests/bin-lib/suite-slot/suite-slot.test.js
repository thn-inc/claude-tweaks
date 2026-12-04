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
  assert.strictEqual(acquireIn(full, 1), path.join(full, 'slot-0.lock'));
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
