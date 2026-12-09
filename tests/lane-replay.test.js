'use strict';
// #6864: tools/lane-replay.js — usage, reading the day and the busiest window.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { chmodDenialSkip } = require('./helpers/root');
const { readText } = require('./helpers/read-skill');
const { logDir } = require('../plugin/bin/lib/lane/paths');
const { busyCores, USAGE, parseArgs, standInEligible, leftOutLine, busiestWindow, readDay, run } = require('../tools/lane-replay');

const USAGE_LINE = 'usage: node tools/lane-replay.js --day <YYYY-MM-DD> (--pass today|holding | --compare) [--help]';

function makeLog(home, day, lines) {
  fs.mkdirSync(logDir(home), { recursive: true });
  fs.writeFileSync(path.join(logDir(home), day + '.jsonl'), lines.map((l) => JSON.stringify({ v: 1, ...l })).join('\n') + (lines.length ? '\n' : ''));
}

function runLine(over = {}) {
  return {
    event: 'run', askedAt: '2026-12-01T14:00:00Z', mode: 'recording', repository: 'r', repositoryKey: '/x/r/.git',
    worktree: 'w', asker: 'main', commands: ['npm test'], weight: 2, waitedMs: 0, wallMs: 30000, cpuMs: 40000,
    withRoom: true, startsDocker: false, ended: 'done', ...over,
  };
}

async function exec(argv, home) {
  let stdout = '';
  let stderr = '';
  const code = await run(argv, { stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; }, env: { CT_LANE_HOME: home }, homedir: home });
  return { code, stdout, stderr };
}

const at = (hhmm, sec = '00') => '2026-12-01T' + hhmm + ':' + sec + 'Z';

test('AC1.1: --help prints the usage line and exits 0', async () => {
  const r = await exec(['--help'], scratchDir('ct-lr-'));
  assert.equal(r.code, 0);
  assert.equal(r.stdout, USAGE_LINE + '\n');
  assert.equal(USAGE, USAGE_LINE);
});

test('AC1.2: usage errors exit 2 with the usage line on stderr', async () => {
  const bad = [[], ['--day', '2026-13-40', '--pass', 'today'], ['--day', '2026-12-01', '--pass', 'other'],
    ['--day', '2026-12-01', '--pass', 'today', '--compare'], ['--day', '2026-12-01', '--frob'], ['--day', '2026-12-01']];
  for (const argv of bad) {
    const r = await exec(argv, scratchDir('ct-lr-'));
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.ok(r.stderr.includes(USAGE_LINE), JSON.stringify(argv));
  }
  assert.deepEqual(parseArgs(['--day', '2026-12-01', '--compare']), { day: '2026-12-01', compare: true });
  assert.deepEqual(parseArgs(['--day', '2026-12-01', '--pass', 'holding']), { day: '2026-12-01', pass: 'holding' });
});

test('AC2.1 AC2.2 AC2.3: the busiest window starts at the first 14:10 line', () => {
  const lines = [runLine({ askedAt: at('14:00'), weight: 1 })];
  for (let i = 0; i < 12; i++) lines.push(runLine({ askedAt: at('14:' + String(10 + i * 1).padStart(2, '0')), weight: 4 }));
  lines.push(runLine({ askedAt: at('16:00'), weight: 12 }));
  const w = busiestWindow(lines);
  assert.equal(w.from, Date.parse('2026-12-01T14:10:00Z'));
  assert.equal(w.to, w.from + 1200000);
  const tie = [runLine({ askedAt: at('09:00'), weight: 5 }), runLine({ askedAt: at('15:00'), weight: 5 })];
  assert.equal(busiestWindow(tie).from, Date.parse('2026-12-01T09:00:00Z'));
  assert.equal(busiestWindow([]), null);
});

test('AC5.5 AC16.3: only done run lines with cpuMs above 0 and no measuring mark get a stand-in', () => {
  assert.equal(standInEligible(runLine()), true);
  for (const over of [{ measuring: true }, { ended: 'not-started' }, { ended: 'watcher-gone' }, { cpuMs: 0 }, { cpuMs: null },
    { event: 'mode' }, { weight: 0 }, { weight: 1.5 }, { commands: 'npm test' }, { askedAt: 'nope' }]) {
    assert.equal(standInEligible(runLine(over)), false, JSON.stringify(over));
  }
});

test('AC3.1 AC16.1 AC16.2: left-out lines are removed before the window is chosen', () => {
  const lines = [];
  for (let i = 0; i < 30; i++) lines.push(runLine({ askedAt: at('09:' + String(i).padStart(2, '0')), ended: 'watcher-gone', cpuMs: null, weight: 8 }));
  for (let i = 0; i < 3; i++) lines.push(runLine({ askedAt: at('14:0' + i), weight: 2 }));
  const w = busiestWindow(lines.filter(standInEligible));
  assert.equal(w.from, Date.parse('2026-12-01T14:00:00Z'));
  const inside = (ls) => ls.filter((l) => leftOutLine(l) && Date.parse(l.askedAt) >= w.from && Date.parse(l.askedAt) < w.to).length;
  assert.equal(inside(lines), 0);
  assert.equal(inside(lines.concat([runLine({ askedAt: at('14:05'), ended: 'watcher-gone', cpuMs: null })])), 1);
  assert.equal(leftOutLine(runLine({ ended: 'watcher-gone', cpuMs: null })), true);
  for (const over of [{ weight: 1.5 }, { weight: 0 }, { commands: 'npm test' }, { askedAt: 'nope' }]) {
    assert.equal(leftOutLine(runLine({ ended: 'watcher-gone', cpuMs: null, ...over })), false, JSON.stringify(over));
  }
  assert.equal(leftOutLine(runLine({ measuring: true, cpuMs: 0 })), false);
  assert.equal(leftOutLine(runLine({ ended: 'not-started', cpuMs: 0 })), false);
});

test('AC16.4 AC16.5: a day with no usable run lines prints no runs and exits 3', async () => {
  const expected = "no runs: the lane's log has no run lines for 2026-12-01.\n";
  const empty = scratchDir('ct-lr-');
  fs.mkdirSync(logDir(empty), { recursive: true });
  const only = scratchDir('ct-lr-');
  makeLog(only, '2026-12-01', [runLine({ measuring: true }), runLine({ ended: 'not-started' })]);
  for (const home of [empty, only]) {
    const r = await exec(['--day', '2026-12-01', '--pass', 'today'], home);
    assert.equal(r.code, 3);
    assert.equal(r.stdout, expected);
    assert.equal(fs.existsSync(path.join(home, 'replay')), false);
  }
});

test("a line asked on the next UTC day inside the day's file is not read as that day's", () => {
  const home = scratchDir('ct-lr-');
  makeLog(home, '2026-12-01', [runLine(), runLine({ askedAt: '2026-12-02T00:00:01Z' })]);
  const { lines } = readDay(home, '2026-12-01');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].askedAt, '2026-12-01T14:00:00Z');
});

test('an unreadable log folder exits 1', { ...chmodDenialSkip('root reads a mode 000 folder') }, async () => {
  const home = scratchDir('ct-lr-');
  makeLog(home, '2026-12-01', [runLine()]);
  fs.chmodSync(logDir(home), 0);
  try {
    const r = await exec(['--day', '2026-12-01', '--pass', 'today'], home);
    assert.equal(r.code, 1);
    assert.ok(r.stderr.startsWith('lane-replay: '));
  } finally {
    fs.chmodSync(logDir(home), 0o755);
  }
});

test('AC15.1: plugin-structure lists the script', () => {
  const text = readText(path.join(__dirname, '..', 'docs', 'plugin-structure.md'));
  const hits = text.split('\n').filter((l) => l.startsWith('node tools/lane-replay.js --day <YYYY-MM-DD>'));
  assert.equal(hits.length, 1);
  assert.ok(hits[0].includes('maintainer-side, not shipped'));
  assert.match(hits[0], /; exit 0 done, 1 [^;]*, 2 [^;]*, 3 [^;]*;/);
});

// --- Task 2: pairing, width, holding bound ---
const { runStart, costStart, costMatches, pairCostLines, mainCheckout, resolveWidth, priorRuns, holdingBound } = require('../tools/lane-replay');
const { waitBoundMs, usualRunMs } = require('../plugin/bin/lib/lane/wait-bound');

const T0 = Date.parse('2026-12-01T14:00:00Z');
function costLine(offsetMs, over = {}) {
  // a cost line whose start (at - wallMs) lands offsetMs after T0
  return { event: 'run', tool: 'test-run', lane: 'full', worktree: '/a/b/w', at: new Date(T0 + offsetMs + 30000).toISOString(), wallMs: 30000, ...over };
}
const pairRun = (offsetMs, over = {}) => runLine({ worktree: 'w', askedAt: new Date(T0 + offsetMs).toISOString(), waitedMs: 0, ...over });

test('AC5.6: a cost line matches on worktree last segment and a start within 5 s', () => {
  const run = pairRun(0);
  assert.equal(runStart(run), T0);
  assert.equal(costStart(costLine(5000)), T0 + 5000);
  assert.equal(costMatches(run, costLine(5000)), true);
  assert.equal(costMatches(run, costLine(-5000)), true);
  assert.equal(costMatches(run, costLine(5001)), false);
  assert.equal(costMatches(run, costLine(0, { worktree: '/a/b/other' })), false);
  assert.equal(costMatches(run, costLine(0, { tool: 'other' })), false);
  assert.equal(costMatches(run, costLine(0, { tool: 'verify' })), true);
  assert.equal(costMatches(run, costLine(0, { lane: undefined })), false);
  assert.equal(costMatches(run, costLine(0, { event: 'skip' })), false);
  assert.equal(runStart(pairRun(0, { waitedMs: 700 })), T0 + 700);
});

test('AC5.11 AC20.1: two run lines and two matching cost lines pair one to one by closest start', () => {
  const r1 = pairRun(0);
  const r2 = pairRun(3000);
  const c1 = costLine(2000);
  const c2 = costLine(2900);
  const m = pairCostLines([r2, r1], [c1, c2]);
  assert.equal(m.get(r1), c1);
  assert.equal(m.get(r2), c2);
  assert.equal(m.size, 2);
});

test('AC5.11: run lines pair in start order, not globally closest first', () => {
  const r1 = pairRun(0);
  const r2 = pairRun(3000);
  const c1 = costLine(1600);
  const c2 = costLine(4700);
  const m = pairCostLines([r2, r1], [c1, c2]);
  assert.equal(m.get(r1), c1);
  assert.equal(m.get(r2), c2);
});

test('AC5.11: equal distance takes the earlier at', () => {
  const r = pairRun(0);
  // the earlier-start line has the larger wallMs, so its at is the later one
  const earlyStart = costLine(-1000, { wallMs: 60000, at: new Date(T0 - 1000 + 60000).toISOString() });
  const earlyAt = costLine(1000);
  assert.ok(Date.parse(earlyAt.at) < Date.parse(earlyStart.at));
  assert.equal(pairCostLines([r], [earlyStart, earlyAt]).get(r), earlyAt);
  assert.equal(pairCostLines([r], [earlyAt, earlyStart]).get(r), earlyAt);
});

test('AC20.2: a run line whose only matching cost line is used takes no slot', () => {
  const r1 = pairRun(0);
  const r2 = pairRun(100);
  const c = costLine(50);
  const m = pairCostLines([r1, r2], [c]);
  assert.equal(m.size, 1);
  assert.equal(m.get(r1), c);
  assert.equal(m.has(r2), false);
});

test('AC5.8: width is the repository resolved slots', () => {
  const root = scratchDir('ct-lr-root-');
  const home = scratchDir('ct-lr-home-');
  const env = { HOME: home };
  assert.equal(resolveWidth(root, env), 1);
  assert.equal(resolveWidth(null, env), 1);
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'policy.yml'), 'verify-suite-slots: 3\n');
  assert.equal(resolveWidth(root, env), 3);
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({ checks: { tests: 'npm test' }, rules: [{ match: '**', suites: ['tests'], static: true }], concurrency: { suiteSlots: 2 } }));
  assert.equal(resolveWidth(root, env), 2);
  assert.equal(mainCheckout('/x/r/.git'), '/x/r');
  assert.equal(mainCheckout('/x/r.git'), null);
});

test('AC5.8: resolveWidth agrees with test-run.js on every fixture root', () => {
  const { realDeps } = require('../plugin/bin/test-run');
  const root = scratchDir('ct-lr-par-');
  const agree = () => assert.equal(realDeps.resolveSlots({ root }).slots, resolveWidth(root, process.env));
  agree();
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'policy.yml'), 'verify-suite-slots: 3\n');
  agree();
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({ checks: { tests: 'npm test' }, rules: [{ match: '**', suites: ['tests'], static: true }], concurrency: { suiteSlots: 2 } }));
  agree();
  assert.equal(resolveWidth(root, process.env), 2);
});

test('AC6.1 AC6.2 AC6.3: the holding bound uses the last 20 earlier runs of that whole command list', () => {
  const cmds = ['npm test', 'npm run lint'];
  const lines = [];
  for (let i = 1; i <= 25; i++) {
    lines.push(runLine({ commands: cmds, askedAt: new Date(T0 + i * 1000).toISOString(), wallMs: i * 1000 }));
  }
  const target = runLine({ commands: cmds, askedAt: new Date(T0 + 100000).toISOString() });
  lines.push(
    runLine({ commands: ['npm test'], askedAt: new Date(T0 + 500).toISOString(), wallMs: 999999 }),
    runLine({ commands: cmds, repositoryKey: '/y/r/.git', askedAt: new Date(T0 + 600).toISOString(), wallMs: 999999 }),
    runLine({ commands: cmds, ended: 'watcher-gone', askedAt: new Date(T0 + 700).toISOString(), wallMs: 999999 }),
    runLine({ commands: cmds, askedAt: new Date(T0 + 200000).toISOString(), wallMs: 999999 }),
  );
  const before = Date.parse(target.askedAt);
  const prior = priorRuns(lines, target, before);
  assert.equal(prior.length, 25);
  assert.deepEqual(prior.map((l) => l.wallMs), Array.from({ length: 25 }, (_, i) => (i + 1) * 1000));
  assert.equal(holdingBound(lines, target, before), waitBoundMs(usualRunMs(prior)));
  assert.equal(holdingBound(lines, target, before), 46000); // p90 of the last 20 (6000..25000), nearest rank = 23000
  assert.equal(holdingBound([], target, before), 20000);
});

// ---- Task 3: the stand-in controller and worker (#6864) ----
const os = require('os');
const { EventEmitter } = require('events');
const { spawn: spawnChild, spawnSync } = require('child_process');
const { burn, standIn } = require('../tools/lane-replay-stand-in');
const { acquireSlot, slotLane, defaultSlotBase } = require('../plugin/bin/lib/suite-slot');
const { entriesDir } = require('../plugin/bin/lib/lane/paths');

const STAND_IN = path.join(__dirname, '..', 'tools', 'lane-replay-stand-in.js');
const listing = (dir) => { try { return fs.readdirSync(dir).sort(); } catch { return null; } };
function filesUnder(dir) {
  let names;
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return names.flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

function fakeSpawn(calls = []) {
  return (cmd, args) => {
    const child = new EventEmitter();
    child.kill = () => {};
    calls.push({ cmd, args, child });
    setImmediate(() => child.emit('exit', 0));
    return child;
  };
}

function capture(over = {}) {
  const lines = [];
  const clock = { t: 1000000, sleeps: 0 };
  return {
    lines, clock,
    deps: {
      now: () => clock.t, sleep: (ms) => { clock.t += ms; clock.sleeps += 1; },
      pid: 4242, isAlive: () => true, spawn: fakeSpawn(), stdout: (s) => lines.push(JSON.parse(s)),
      env: {}, execPath: '/node', onSignal: () => {}, ...over,
    },
  };
}

function queueSpec(scratch, over = {}) {
  return {
    entry: {
      kind: 'self', state: 'waiting', shellPid: null, callId: null, sessionId: null, asker: 'main', agentId: null,
      repositoryKey: '/r/.git', repository: 'r', worktree: 'w', commands: ['npm test'], weight: 1, waitBoundMs: 5000,
      startedAt: null, mode: 'holding',
    },
    home: path.join(scratch, 'lane-home'), tmp: path.join(scratch, 'lane-tmp'), slots: path.join(scratch, 'private-slots'), cores: 4, ...over,
  };
}

test('AC17.1 AC17.2 AC17.3: a worker stops at the first reading at or above its share', () => {
  const readings = () => { const us = [0, 40000, 80000, 120000]; let i = 0; return { cpuUsage: () => ({ user: us[i++], system: 0 }) }; };
  assert.equal(burn(100, readings()), 4);
  assert.equal(burn(80, readings()), 3);
});

test('AC5.1: a stand-in starts weight workers each with cpuMs / weight', async () => {
  const calls = [];
  const { lines, deps } = capture({ spawn: fakeSpawn(calls) });
  const code = await standIn({ weight: 3, cpuMs: 900, slot: null, queue: null }, deps);
  assert.equal(code, 0);
  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.equal(c.cmd, '/node');
    assert.deepEqual(c.args.slice(-2), ['--worker', '300']);
  }
  assert.equal(lines.length, 2);
  assert.equal(lines[0].slotWaitMs, null);
  assert.equal(typeof lines[0].started, 'number');
  assert.equal(typeof lines[1].ended, 'number');
});

function runController(specFile, env) {
  return new Promise((resolve) => {
    const child = spawnChild(process.execPath, [STAND_IN, '--controller', specFile], { env, timeout: 60000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ pid: child.pid, code, lines: out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) }));
  });
}

test('AC5.9 AC5.13 AC5.16: two matched full-lane stand-ins at width 1 run one after the other and leave the machine slot directory alone', async () => {
  const machineBase = defaultSlotBase(process.env, os.tmpdir());
  const listedBefore = listing(machineBase);
  const scratch = scratchDir('ct-lr-si-');
  const dir = slotLane(path.join(scratch, 'slots'), 'full').dir;
  const spec = { weight: 1, cpuMs: 2000, slot: { dir, slots: 1, maxWaitMs: null }, queue: null };
  const files = [0, 1].map((i) => { const f = path.join(scratch, i + '.json'); fs.writeFileSync(f, JSON.stringify(spec)); return f; });
  const env = { PATH: process.env.PATH, CT_TEST_SUITE_SLOT_DIR: path.join(scratch, 'slots') };
  const first = runController(files[0], env);
  await new Promise((r) => setTimeout(r, 1000));
  const second = runController(files[1], env);
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.code, 0);
  assert.equal(b.code, 0);
  assert.ok(a.lines[1].ended - a.lines[0].started > 1000, 'the first was still running when the second arrived');
  const usedPids = [a.pid, b.pid];
  const isDir = (n) => { try { return fs.statSync(path.join(machineBase, n)).isDirectory(); } catch { return false; } };
  const listedNew = (listing(machineBase) || []).filter((n) => !(listedBefore || []).includes(n)).filter(isDir);
  assert.deepEqual(listedNew, [], 'no new directory in the machine default slot directory');
  for (const file of filesUnder(machineBase)) {
    let text = '';
    try { text = file + '\n' + fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const pid of usedPids) assert.ok(!new RegExp('"pid"\\s*:\\s*' + pid + '\\b|-' + pid + '\\b').test(text), file + ' names pid ' + pid);
  }
  assert.ok(b.lines[0].started >= a.lines[1].ended, 'the second started at or after the first ended');
});

test('AC5.14 AC19.2: a quick-lane stand-in whose slot stays held starts 20 s after it arrived', async () => {
  const scratch = scratchDir('ct-lr-si-');
  const dir = slotLane(path.join(scratch, 'slots'), 'quick').dir;
  const clock = { t: Date.now() };
  const held = acquireSlot({ dir, slots: 1, pid: 4241, cwd: scratch, isAlive: (p) => p === 4241, now: () => clock.t, sleep: () => {}, log: () => {} });
  assert.ok(held);
  const { lines, deps } = capture({ now: () => clock.t, sleep: (ms) => { clock.t += ms; }, isAlive: (p) => p === 4241 });
  const code = await standIn({ weight: 1, cpuMs: 10, slot: { dir, slots: 1, maxWaitMs: 20000 }, queue: null }, deps);
  assert.equal(code, 0);
  assert.equal(lines[0].slotWaitMs, 20000);
  assert.ok(fs.existsSync(held), 'the holder keeps its slot');
});

test('a worker that cannot start prints failed, no ended line, and exits 1', async () => {
  const spawn = () => { const c = new EventEmitter(); c.kill = () => {}; setImmediate(() => c.emit('error', new Error('spawn ENOENT'))); return c; };
  const { lines, deps } = capture({ spawn });
  const code = await standIn({ weight: 1, cpuMs: 10, slot: null, queue: null }, deps);
  assert.equal(code, 1);
  assert.equal(lines.length, 2);
  assert.equal(typeof lines[0].started, 'number');
  assert.deepEqual(lines[1], { failed: 'spawn ENOENT' });
});

test('an unreadable or unparseable spec file exits 1 and a usage error exits 2', async () => {
  const { run: runStandIn } = require('../tools/lane-replay-stand-in');
  const scratch = scratchDir('ct-lr-si-');
  const bad = path.join(scratch, 'bad.json');
  fs.writeFileSync(bad, '{not json');
  const errs = [];
  const deps = { stderr: (m) => errs.push(m) };
  assert.equal(await runStandIn(['--controller', path.join(scratch, 'missing.json')], deps), 1);
  assert.equal(await runStandIn(['--controller', bad], deps), 1);
  assert.equal(await runStandIn(['--bogus'], deps), 2);
  assert.equal(errs.length, 3);
  assert.match(errs[0], /cannot read the spec/);
  assert.match(errs[1], /cannot read the spec/);
  assert.match(errs[2], /^usage:/);
});

test('AC6.4: an unavailable lane prints the reason and exits 1', async () => {
  const scratch = scratchDir('ct-lr-si-');
  const notDir = path.join(scratch, 'file');
  fs.writeFileSync(notDir, 'x');
  const calls = [];
  const { lines, deps } = capture({ spawn: fakeSpawn(calls) });
  const code = await standIn({ weight: 1, cpuMs: 10, slot: null, queue: queueSpec(scratch, { home: notDir }) }, deps);
  assert.equal(code, 1);
  assert.equal(lines.length, 1);
  assert.equal(typeof lines[0].unavailable, 'string');
  assert.ok(lines[0].unavailable.length > 0);
  assert.equal(calls.length, 0);
});

test('AC6.8: a real slot holder on the machine does not delay a holding stand-in', async () => {
  const scratch = scratchDir('ct-lr-si-');
  const holderSlots = path.join(scratch, 'machine-slots');
  const sleeper = spawnChild(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { timeout: 60000, killSignal: 'SIGKILL', stdio: 'ignore' });
  try {
    const lock = acquireSlot({ dir: slotLane(holderSlots, 'full').dir, slots: 1, pid: sleeper.pid, cwd: scratch, isAlive: () => true, now: Date.now, sleep: () => {}, log: () => {} });
    assert.ok(lock);
    const { lines, clock, deps } = capture({ env: { CT_TEST_SUITE_SLOT_DIR: holderSlots }, pid: process.pid, isAlive: undefined });
    delete deps.isAlive;
    const code = await standIn({ weight: 1, cpuMs: 10, slot: null, queue: queueSpec(scratch, { cores: 1 }) }, deps);
    assert.equal(code, 0);
    assert.equal(lines[0].startedWithoutRoom, false);
    assert.equal(clock.sleeps, 0);
  } finally {
    sleeper.kill('SIGKILL');
  }
});

test('AC5.4 AC6.5: a holding stand-in waits in the replay lane and removes its entry', async () => {
  const scratch = scratchDir('ct-lr-si-');
  const q = queueSpec(scratch, { cores: 4 });
  const seen = [];
  const calls = [];
  const inner = fakeSpawn(calls);
  const spawn = (...a) => {
    const dir = entriesDir(q.tmp);
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) seen.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
    return inner(...a);
  };
  const { lines, deps } = capture({ spawn, pid: process.pid });
  delete deps.isAlive;
  const code = await standIn({ weight: 2, cpuMs: 20, slot: null, queue: q }, deps);
  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.ok(seen.length >= 1, 'the entry was visible while the workers started');
  assert.equal(seen[0].kind, 'self');
  assert.equal(seen[0].mode, 'holding');
  assert.equal(seen[0].pid, process.pid);
  assert.equal(seen[0].v, 1);
  assert.ok(typeof seen[0].id === 'string' && seen[0].id.length > 0);
  assert.equal(new Date(seen[0].askedAt).toISOString(), seen[0].askedAt);
  assert.equal(seen[0].state, 'running');
  assert.equal(new Date(seen[0].startedAt).toISOString(), seen[0].startedAt, 'admitted on the first poll, so startedAt was stamped');
  assert.deepEqual(fs.readdirSync(entriesDir(q.tmp)).filter((n) => n.endsWith('.json')), []);
  assert.equal(lines[0].startedWithoutRoom, false);
});

function quietDeps(home, tmp, over = {}) {
  const out = [];
  let k = 0;
  const frac = over.busy === undefined ? 0 : over.busy / 8;
  const sleeps = [];
  const counts = { spawn: 0 };
  const deps = {
    stdout: (s) => { out.push(s); }, stderr: () => {}, env: { CT_LANE_HOME: home, CT_LANE_TMP: tmp }, homedir: home, tmpdir: tmp,
    cores: 8, sleep: async (ms) => { sleeps.push(ms); out.push('sleep'); if (over.onSleep) over.onSleep(sleeps.length); }, isAlive: (pid) => pid === 111,
    cpuTimes: () => { k++; return Array.from({ length: 8 }, () => ({ times: { user: k * 100 * frac, nice: 0, sys: 0, idle: k * 100 * (1 - frac), irq: 0 } })); },
    spawn: () => { counts.spawn++; },
  };
  return { deps, out, sleeps, counts };
}

function seedDay(home) {
  makeLog(home, '2026-12-01', [runLine()]);
}

test('AC4.4: busy cores between two samples', () => {
  const t = (user, idle) => ({ times: { user, nice: 0, sys: 0, idle, irq: 0 } });
  assert.equal(busyCores([t(0, 0), t(0, 0)], [t(50, 50), t(100, 0)]), 1.5);
  assert.equal(busyCores([t(5, 5)], [t(5, 5)]), 0);
});

test('AC4.1 AC4.2 AC4.5: a live machine entry refuses the pass with exit 3 and no file', async () => {
  const home = scratchDir('ct-lr-'); const tmp = scratchDir('ct-lr-tmp-');
  seedDay(home);
  fs.mkdirSync(path.join(tmp, 'entries'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'entries', 'a.json'), JSON.stringify({ v: 1, id: 'a', pid: 111 }));
  fs.writeFileSync(path.join(tmp, 'entries', 'b.json'), JSON.stringify({ v: 1, id: 'b', pid: 222 }));
  const { deps, out, counts } = quietDeps(home, tmp);
  const code = await run(['--day', '2026-12-01', '--pass', 'today'], deps);
  assert.equal(code, 3);
  assert.equal(counts.spawn, 0);
  assert.equal(out[out.length - 1], 'not started: the machine is not quiet (1 heavy runs live, 0.0 of 8 cores busy). Run it when nothing else is building.\n');
  assert.equal(fs.existsSync(path.join(home, 'replay')), false);
});

test('AC4.3: two or more busy cores refuse the pass', async () => {
  const home = scratchDir('ct-lr-'); const tmp = scratchDir('ct-lr-tmp-');
  seedDay(home);
  const busy = quietDeps(home, tmp, { busy: 2 });
  assert.equal(await run(['--day', '2026-12-01', '--pass', 'today'], busy.deps), 3);
  assert.match(busy.out[busy.out.length - 1], /^not started: .*2\.0 of 8 cores busy/);
  const calm = quietDeps(home, tmp, { busy: 1.9 });
  await run(['--day', '2026-12-01', '--pass', 'today'], calm.deps);
  assert.ok(calm.out.includes('quiet: no heavy run live, 1.9 of 8 cores busy. Starting; it stops if a real heavy run starts.\n'));
});

test('AC4.6: the quiet check takes 60 one-second samples', async () => {
  const home = scratchDir('ct-lr-'); const tmp = scratchDir('ct-lr-tmp-');
  seedDay(home);
  const { deps, out, sleeps } = quietDeps(home, tmp);
  await run(['--day', '2026-12-01', '--pass', 'today'], deps);
  assert.equal(sleeps.length, 60);
  assert.ok(sleeps.every((ms) => ms === 1000));
  assert.equal(out.indexOf('sleep'), 0);
  assert.equal(out.lastIndexOf('sleep'), 59);
  assert.match(out[60], /^quiet: /);
});

test('AC4.1: a heavy run that starts during the sampling is counted', async () => {
  const home = scratchDir('ct-lr-'); const tmp = scratchDir('ct-lr-tmp-');
  seedDay(home);
  const onSleep = (n) => {
    if (n !== 1) return;
    fs.mkdirSync(path.join(tmp, 'entries'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'entries', 'a.json'), JSON.stringify({ v: 1, id: 'a', pid: 111 }));
  };
  const { deps, out } = quietDeps(home, tmp, { onSleep });
  assert.equal(await run(['--day', '2026-12-01', '--pass', 'today'], deps), 3);
  assert.match(out[out.length - 1], /^not started: the machine is not quiet \(1 heavy runs live,/);
});
