#!/usr/bin/env node
'use strict';
// tools/lane-replay-stand-in.js — #6864: the stand-in for one replayed run. Started only by tools/lane-replay.js,
// once per replayed run, in one of two invocations:
//
//   node tools/lane-replay-stand-in.js --controller <spec file>   the controller: takes the run's place in the
//                                                                  queue, starts its workers, waits, leaves
//   node tools/lane-replay-stand-in.js --worker <shareMs>         one worker: burns shareMs of CPU time, exits 0
//
// The spec file is JSON: { weight, cpuMs, slot: { dir, slots, maxWaitMs } | null,
//   queue: { entry, home, tmp, slots, cores } | null }. slot is today's suite-slot queue (a null from a quick
// lane's bounded wait starts the run without a slot); queue is the holding lane's queue, whose private
// slots folder keeps the machine's real slot holders out of the admission count. Only this controller
// takes, releases or waits for a place; the replay script never does.
//
// Output, one JSON line each on stdout: {"started":<epoch ms>,"startedWithoutRoom":<bool>,"slotWaitMs":<ms|null>}
// when the workers start, {"ended":<epoch ms>} when they all end, or {"unavailable":"<reason>"} when the
// replay's lane cannot be used, or {"failed":"<message>"} instead of the ended line when a worker could
// not start or did not exit 0 (no ended line follows). Exit codes: 0 done, 1 unavailable lane, failed worker
// or an unreadable or unparseable spec, 2 usage, 130 / 143 signalled (SIGINT / SIGTERM). A wait for a place
// is synchronous, so a signal is acted on once it ends. Started only by tools/lane-replay.js; never run it by hand.
const fs = require('node:fs');
const path = require('node:path');
const { spawn: realSpawn } = require('node:child_process');
const { acquireSlot, releaseSlot, isPidAlive } = require('../plugin/bin/lib/suite-slot');
const { waitForRoom } = require('../plugin/bin/lib/lane/queue');
const { newEntryId, takeForRemoval } = require('../plugin/bin/lib/lane/entries');
const { entriesDir } = require('../plugin/bin/lib/lane/paths');

const READING_EVERY = 10000;
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143 };

// Burns CPU until the process's own user + system time reaches shareMs; reads it after every 10,000
// iterations. Returns the number of readings taken.
function burn(shareMs, deps = {}) {
  const cpuUsage = deps.cpuUsage || (() => process.cpuUsage());
  let x = 1;
  for (let readings = 1; ; readings += 1) {
    for (let i = 0; i < READING_EVERY; i += 1) x = (x * 31 + i) % 1000003;
    if (x < 0) return 0; // never: keeps the loop's arithmetic live
    const u = cpuUsage();
    if ((u.user + u.system) / 1000 >= shareMs) return readings;
  }
}

function realSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

async function standIn(spec, deps = {}) {
  const now = deps.now || Date.now;
  const sleep = deps.sleep || realSleep;
  const pid = deps.pid || process.pid;
  const isAlive = deps.isAlive || isPidAlive;
  const spawn = deps.spawn || realSpawn;
  const stdout = deps.stdout || ((s) => process.stdout.write(s));
  const env = deps.env || process.env;
  const execPath = deps.execPath || process.execPath;
  const onSignal = deps.onSignal || ((fn) => {
    for (const sig of Object.keys(SIGNAL_EXIT)) process.on(sig, () => fn(sig));
  });
  const say = (obj) => stdout(JSON.stringify(obj) + '\n');

  const children = [];
  let place = null; // () => void, gives the slot or the entry back
  let finish = null; // set while workers run: resolves the exit code
  let signalled = null;
  const leave = () => {
    const give = place;
    place = null;
    if (give) give();
  };
  onSignal((sig) => {
    signalled = SIGNAL_EXIT[sig] || 143;
    for (const c of children) {
      try { c.kill('SIGKILL'); } catch { /* already gone */ }
    }
    leave();
    if (finish) finish(signalled);
  });

  const arrivedAt = now();
  let startedWithoutRoom = false;
  let slotWaitMs = null;
  if (spec.slot) {
    const lockPath = acquireSlot({
      dir: spec.slot.dir, slots: spec.slot.slots, pid, cwd: process.cwd(), isAlive, now, sleep,
      log: () => {}, maxWaitMs: spec.slot.maxWaitMs,
    });
    slotWaitMs = now() - arrivedAt;
    if (lockPath) place = () => releaseSlot(lockPath, pid);
  } else if (spec.queue) {
    const q = spec.queue;
    const entry = { ...q.entry, v: 1, id: newEntryId({ now: now(), pid }), pid, askedAt: new Date(now()).toISOString() };
    const room = waitForRoom({
      entry,
      deps: {
        now, sleep, isAlive,
        env: { ...env, CT_LANE_HOME: q.home, CT_LANE_TMP: q.tmp, CT_TEST_SUITE_SLOT_DIR: q.slots },
        osImpl: { availableParallelism: () => q.cores },
      },
    });
    if (room.unavailable) {
      say({ unavailable: room.unavailable });
      return 1;
    }
    startedWithoutRoom = room.startedWithoutRoom;
    place = () => takeForRemoval(path.join(entriesDir(q.tmp), room.entryId + '.json'));
  }
  say({ started: now(), startedWithoutRoom, slotWaitMs });
  const share = String(spec.cpuMs / spec.weight);
  const exits = [];
  let failure = null;
  for (let i = 0; i < spec.weight; i += 1) {
    exits.push(new Promise((resolve) => {
      let child;
      try {
        child = spawn(execPath, [__filename, '--worker', share], { stdio: 'ignore' });
      } catch {
        failure = failure || 'the worker could not be started';
        resolve(1);
        return;
      }
      children.push(child);
      child.on('error', (err) => { failure = failure || String(err && err.message ? err.message : err); resolve(1); });
      child.on('exit', (code) => {
        if (code !== 0) failure = failure || 'a worker exited with code ' + code;
        resolve(code === 0 ? 0 : 1);
      });
    }));
  }
  const codes = await Promise.race([
    Promise.all(exits),
    new Promise((resolve) => { finish = resolve; }),
  ]);
  leave();
  if (typeof codes === 'number') return codes;
  if (failure !== null) {
    say({ failed: failure });
    return 1;
  }
  say({ ended: now() });
  return 0;
}

function run(argv, deps = {}) {
  const err = deps.stderr || ((s) => process.stderr.write(s));
  const [flag, value] = argv;
  if (flag === '--worker' && Number.isFinite(Number(value)) && argv.length === 2) {
    burn(Number(value));
    return Promise.resolve(0);
  }
  if (flag === '--controller' && value && argv.length === 2) {
    let spec;
    try {
      spec = JSON.parse(fs.readFileSync(value, 'utf8'));
    } catch (e) {
      err('lane-replay-stand-in: cannot read the spec: ' + e.message + '\n');
      return Promise.resolve(1);
    }
    return standIn(spec, deps);
  }
  err('usage: node tools/lane-replay-stand-in.js --controller <spec file> | --worker <shareMs>\n');
  return Promise.resolve(2);
}

if (require.main === module) {
  Promise.resolve(run(process.argv.slice(2))).then((c) => { process.exitCode = c; });
}

module.exports = { burn, standIn, run };
