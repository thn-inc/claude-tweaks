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
  for (let i = 0; i < 12; i++) lines.push(runLine({ askedAt: at('14:' + String(10 + i).padStart(2, '0')), weight: 4 }));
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

test('an unreadable log folder exits 1', chmodDenialSkip('root reads a mode 000 folder'), async () => {
  const home = scratchDir('ct-lr-');
  makeLog(home, '2026-12-01', [runLine()]);
  fs.chmodSync(logDir(home), 0);
  try {
    const r = await exec(['--day', '2026-12-01', '--pass', 'today'], home);
    assert.equal(r.code, 1);
    assert.ok(r.stderr.startsWith('lane-replay: cannot read ' + logDir(home) + ': '), r.stderr);
  } finally {
    fs.chmodSync(logDir(home), 0o755);
  }
});

test('an unreadable day file exits 1', chmodDenialSkip('root reads a mode 000 file'), async () => {
  const home = scratchDir('ct-lr-');
  makeLog(home, '2026-12-01', [runLine()]);
  const f = path.join(logDir(home), '2026-12-01.jsonl');
  fs.chmodSync(f, 0);
  try {
    const r = await exec(['--day', '2026-12-01', '--pass', 'today'], home);
    assert.equal(r.code, 1);
    assert.ok(r.stderr.startsWith('lane-replay: cannot read ' + f + ': '), r.stderr);
  } finally {
    fs.chmodSync(f, 0o644);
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
const { spawn: spawnChild } = require('child_process');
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

test('AC5.9 AC5.13 AC5.16: two matched full-lane stand-ins at width 1 run one after the other and leave the default slot directory alone', async () => {
  const scratch = scratchDir('ct-lr-si-');
  // The controllers' default slot directory is a private stand-in for the machine's: the real one is shared with
  // sibling sessions, whose runs create lane folders in it at any time (suite-slot-test-env).
  const env = { PATH: process.env.PATH, CT_TEST_SUITE_SLOT_DIR: path.join(scratch, 'default-slots'), TMPDIR: scratchDir('ct-lr-si-tmp-') };
  const machineBase = defaultSlotBase(env, env.TMPDIR);
  const listedBefore = listing(machineBase);
  const dir = slotLane(path.join(scratch, 'slots'), 'full').dir;
  const spec = { weight: 1, cpuMs: 1200, slot: { dir, slots: 1, maxWaitMs: null }, queue: null };
  const files = [0, 1].map((i) => { const f = path.join(scratch, i + '.json'); fs.writeFileSync(f, JSON.stringify(spec)); return f; });
  const first = runController(files[0], env);
  await new Promise((r) => setTimeout(r, 500));
  const second = runController(files[1], env);
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.code, 0);
  assert.equal(b.code, 0);
  assert.ok(a.lines[1].ended - a.lines[0].started > 500, 'the first was still running when the second arrived');
  assert.ok(b.lines[0].started - b.lines[0].slotWaitMs < a.lines[1].ended, 'the second asked for its slot before the first ended');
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
    // a git init that fails at once: a calm check ends the pass with exit 1 before any fake time passes
    spawn: () => { counts.spawn++; return { on: (ev, fn) => { if (ev === 'close') fn(1); } }; },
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
  const calm = fakeWorld();
  seedDay(calm.home);
  calm.deps.cpuTimes = quietDeps(home, tmp, { busy: 1.9 }).deps.cpuTimes;
  assert.equal(await run(['--day', '2026-12-01', '--pass', 'today'], calm.deps), 0, calm.stderr);
  assert.ok(calm.stdout.includes('quiet: no heavy run live, 1.9 of 8 cores busy. Starting; it stops if a real heavy run starts.\n'));
  assert.ok(!calm.stdout.includes('not started'));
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

// ---- Task 5: the pass (#6864) ----
const { passSpecs, resultPath } = require('../tools/lane-replay');

// A fake clock, CPU and spawn. sleep(ms) fires every fake timer due by now + ms at its due time, then
// resolves on the next microtask. A controller reads its spec, waits script[i].waitMs, prints started
// (startedWithoutRoom from script[i].withoutRoom), then ends after spec.cpuMs / spec.weight; git exits 0 after gitMs.
function fakeWorld({ cores = 8, gitMs = 5, script = {} } = {}) {
  const home = scratchDir('ct-lr-fw-home-');
  const tmp = scratchDir('ct-lr-fw-tmp-');
  const laneTmpDir = scratchDir('ct-lr-fw-lane-tmp-');
  const clock = { now: Date.parse('2026-12-02T08:00:00Z'), timers: [] };
  const at = (ms, fn) => clock.timers.push({ due: clock.now + ms, fn });
  const spawned = [];
  const world = { home, tmp, stdout: '', stderr: '', renames: [], spawned, clock };
  let controllers = 0;
  const spawn = (cmd, args, opts = {}) => {
    const child = new EventEmitter();
    child.pid = 50000 + spawned.length;
    child.stdout = new EventEmitter();
    child.kills = [];
    child.kill = (sig) => { child.kills.push(sig); };
    const exit = (code) => { child.emit('exit', code); child.emit('close', code); };
    const rec = { cmd, args, opts, child, at: clock.now };
    spawned.push(rec);
    if (cmd === 'git') {
      at(gitMs, () => exit(0));
    } else if (args.includes('--controller')) {
      const i = controllers++;
      const spec = JSON.parse(fs.readFileSync(args[args.indexOf('--controller') + 1], 'utf8'));
      rec.index = i;
      rec.spec = spec;
      if (world.onController) world.onController(rec);
      const say = (o) => child.stdout.emit('data', JSON.stringify(o) + '\n');
      at((script[i] && script[i].waitMs) || 0, () => {
        say({ started: clock.now, startedWithoutRoom: !!(script[i] && script[i].withoutRoom), slotWaitMs: null });
        at(spec.cpuMs / spec.weight, () => { say({ ended: clock.now }); exit(0); });
      });
    }
    return child;
  };
  // A ceiling on fake time: a pass that ignores its stop would otherwise loop until V8 runs out of memory.
  const ceiling = clock.now + 20 * 60 * 1000 + 3600 * 1000;
  const sleep = (ms) => {
    const target = clock.now + ms;
    if (target > ceiling) throw new Error('fake clock passed the window end plus one hour');
    for (;;) {
      clock.timers.sort((a, b) => a.due - b.due);
      if (!clock.timers.length || clock.timers[0].due > target) break;
      const t = clock.timers.shift();
      clock.now = t.due;
      t.fn();
    }
    clock.now = target;
    return Promise.resolve();
  };
  world.deps = {
    stdout: (s) => { world.stdout += s; }, stderr: (s) => { world.stderr += s; },
    now: () => clock.now, sleep, spawn, cores,
    cpuTimes: () => Array.from({ length: cores }, () => ({ times: { user: 0, nice: 0, sys: 0, idle: clock.now, irq: 0 } })),
    isAlive: () => false,
    env: { HOME: home, CT_LANE_HOME: home, CT_LANE_TMP: laneTmpDir }, homedir: home, tmpdir: tmp,
    readFile: fs.readFileSync, writeFile: fs.writeFileSync,
    rename: (a, b) => { world.renames.push([a, b]); fs.renameSync(a, b); }, rm: fs.rmSync,
  };
  return world;
}

const D5 = '2026-12-01';
const W0 = Date.parse(D5 + 'T10:00:00Z');
const r5 = (offsetMs, over = {}) => runLine({ askedAt: new Date(W0 + offsetMs).toISOString(), weight: 2, cpuMs: 6000, ...over });
const tempLeft = (w) => fs.readdirSync(w.tmp).filter((n) => n.startsWith('ct-lane-replay-'));
const passOf = (w) => JSON.parse(fs.readFileSync(resultPath(w.home, D5, 'today'), 'utf8'));
function costFile(repoKey, day, lines) {
  const dir = path.join(repoKey, 'claude-tweaks-test-costs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, day + '.jsonl'), lines.map((l) => JSON.stringify({ v: 1, event: 'run', tool: 'test-run', worktree: '/a/w', wallMs: 30000, ...l })).join('\n') + '\n');
}
const costAt = (startMs, lane) => ({ lane, at: new Date(startMs + 30000).toISOString() });

test('AC5.2 AC5.3 AC5.12 AC5.15 AC19.1 AC19.3: arrival, start and end are ms from time zero', async () => {
  const w = fakeWorld({ script: { 1: { waitMs: 700 } } });
  makeLog(w.home, D5, [r5(0), r5(4000), r5(9000)]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0, w.stderr);
  const res = passOf(w);
  assert.deepEqual(res.runs.map((r) => r.arrivalMs), [0, 4000, 9000]);
  assert.deepEqual(res.runs.map((r) => r.startMs), [0, 4700, 9000]);
  for (const r of res.runs) {
    assert.equal(r.runMs, r.endMs - r.startMs);
    assert.equal(r.runMs, 3000);
    assert.equal(r.slotLane, null);
    assert.equal(r.slotWaitMs, null);
  }
});

test('AC5.7 AC19.2: a matched today run carries its slot lane and slot wait', async () => {
  const w = fakeWorld({ script: { 1: { waitMs: 3000 } } });
  const key = path.join(scratchDir('ct-lr-repo-'), '.git');
  // 10 s apart: pairing takes run lines in start order, so a cost line within 5 s of run 0 would pair with it
  makeLog(w.home, D5, [r5(0, { repositoryKey: key }), r5(10000, { repositoryKey: key }), r5(20000, { repositoryKey: key })]);
  costFile(key, D5, [costAt(W0 + 10000, 'full')]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0, w.stderr);
  const res = passOf(w);
  assert.equal(res.runs[1].slotLane, 'full');
  assert.equal(res.runs[1].slotWaitMs, 3000);
  assert.equal(res.runs[0].slotLane, null);

  const late = fakeWorld();
  const lateKey = path.join(scratchDir('ct-lr-repo-'), '.git');
  makeLog(late.home, D5, [runLine({ askedAt: D5 + 'T23:59:50.000Z', repositoryKey: lateKey, cpuMs: 1000, weight: 1 })]);
  costFile(lateKey, '2026-12-02', [costAt(Date.parse(D5 + 'T23:59:50.000Z'), 'subset')]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], late.deps), 0, late.stderr);
  assert.equal(passOf(late).runs[0].slotLane, 'subset');

  const hold = fakeWorld();
  makeLog(hold.home, D5, [r5(0, { repositoryKey: key }), r5(4000, { repositoryKey: key })]);
  assert.equal(await run(['--day', D5, '--pass', 'holding'], hold.deps), 0, hold.stderr);
  const held = JSON.parse(fs.readFileSync(resultPath(hold.home, D5, 'holding'), 'utf8'));
  for (const r of held.runs) {
    assert.equal(r.slotLane, null);
    assert.equal(r.slotWaitMs, null);
  }
});

test('AC5.8 AC18.1 AC18.2 AC18.3: only the controllers touch the slot lock and the queue', async () => {
  const key = path.join(scratchDir('ct-lr-repo-'), '.git');
  const lines = [r5(0, { repositoryKey: key }), r5(4000, { repositoryKey: key }), r5(9000, { repositoryKey: key })];
  for (const pass of ['today', 'holding']) {
    const w = fakeWorld();
    makeLog(w.home, D5, lines);
    costFile(key, D5, [costAt(W0, 'quick'), costAt(W0 + 4000, 'full')]);
    const seen = [];
    w.onController = (rec) => {
      const passDir = path.dirname(path.dirname(rec.args[rec.args.indexOf('--controller') + 1]));
      seen.push({ rec, passDir, files: ['slots', 'lane-home', 'lane-tmp'].flatMap((n) => filesUnder(path.join(passDir, n))) });
    };
    assert.equal(await run(['--day', D5, '--pass', pass], w.deps), 0, w.stderr);
    assert.equal(seen.length, 3);
    for (const s of seen) assert.deepEqual(s.files, []);
    const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'lane-replay.js'), 'utf8');
    for (const fn of ['acquireSlot', 'releaseSlot', 'waitForRoom', 'takeForRemoval']) assert.ok(!new RegExp('\\b' + fn + '\\b').test(src), 'tools/lane-replay.js names ' + fn);
    const specs = seen.map((s) => s.rec.spec);
    const passDir = seen[0].passDir;
    if (pass === 'today') {
      assert.deepEqual(specs[0].slot, { dir: slotLane(path.join(passDir, 'slots'), 'quick').dir, slots: 1, maxWaitMs: 20000 });
      assert.deepEqual(specs[1].slot, { dir: slotLane(path.join(passDir, 'slots'), 'full').dir, slots: 1, maxWaitMs: null });
      assert.equal(specs[2].slot, null);
      for (const s of specs) assert.equal(s.queue, null);
    } else {
      for (const s of specs) {
        assert.equal(s.slot, null);
        assert.equal(s.queue.entry.kind, 'self');
        assert.equal(s.queue.entry.mode, 'holding');
        assert.equal(s.queue.entry.weight, 2);
        assert.equal(typeof s.queue.entry.waitBoundMs, 'number');
        for (const k of ['home', 'tmp', 'slots']) assert.ok(s.queue[k].startsWith(passDir + path.sep), k);
      }
    }
  }
});

test('AC5.10: the private slot base is never the default or the env\'s override', async () => {
  const w = fakeWorld();
  const override = scratchDir('ct-lr-override-');
  w.deps.env.CT_TEST_SUITE_SLOT_DIR = override;
  const key = path.join(scratchDir('ct-lr-repo-'), '.git');
  makeLog(w.home, D5, [r5(0, { repositoryKey: key }), r5(4000, { repositoryKey: key })]);
  costFile(key, D5, [costAt(W0, 'full'), costAt(W0 + 4000, 'quick')]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0, w.stderr);
  const dirs = w.spawned.filter((s) => s.spec).map((s) => s.spec.slot.dir);
  assert.equal(dirs.length, 2);
  for (const dir of dirs) {
    assert.ok(!dir.startsWith(override));
    assert.ok(!dir.startsWith(defaultSlotBase(w.deps.env, w.deps.tmpdir)));
    assert.ok(!dir.startsWith(defaultSlotBase({}, w.deps.tmpdir)));
  }
});

test('AC7.1 AC7.2: git status runs once a second in a fixture repository', async () => {
  const w = fakeWorld({ gitMs: 7 });
  makeLog(w.home, D5, [r5(0), r5(4000), r5(9000)]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0, w.stderr);
  const git = w.spawned.filter((s) => s.cmd === 'git');
  const repo = git[0].args[2];
  assert.deepEqual(git[0].args, ['init', '-q', repo]);
  assert.equal(path.basename(repo), 'repo');
  const status = git.slice(1);
  for (const s of status) {
    assert.deepEqual(s.args, ['status']);
    assert.equal(s.opts.cwd, repo);
  }
  const t0 = w.spawned.find((s) => s.spec).at;
  assert.deepEqual(status.map((s) => s.at - t0), Array.from({ length: 12 }, (_, i) => i * 1000));
  assert.deepEqual(passOf(w).shortCommandMs, Array(12).fill(7));
});

test('AC8.1 AC8.2 AC8.3: a completed pass prints its line and writes its file by rename', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0), r5(4000), r5(9000)]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0, w.stderr);
  assert.ok(w.stdout.endsWith('pass "today" done: 3 heavy runs, 0.2 min.\n'), w.stdout);
  const file = path.join(w.home, 'replay', D5, 'today.json');
  const res = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(res).sort(), ['cores', 'day', 'endedAt', 'leftOut', 'pass', 'runs', 'shortCommandMs', 'startedAt', 'v', 'window'].sort());
  assert.equal(res.v, 1);
  assert.equal(res.day, D5);
  assert.equal(res.pass, 'today');
  assert.equal(res.cores, 8);
  assert.equal(res.leftOut, 0);
  assert.deepEqual(res.window, { from: new Date(W0).toISOString(), to: new Date(W0 + 1200000).toISOString() });
  assert.deepEqual(Object.keys(res.runs[0]).sort(), ['arrivalMs', 'command', 'endMs', 'runMs', 'slotLane', 'slotWaitMs', 'startMs', 'startedWithoutRoom', 'weight'].sort());
  assert.equal(res.runs[0].command, 'npm test');
  assert.equal(new Date(res.startedAt).toISOString(), res.startedAt);
  assert.equal(Date.parse(res.endedAt) - Date.parse(res.startedAt), 12000);
  assert.equal(w.renames.length, 1);
  assert.ok(w.renames[0][0].startsWith(file + '.tmp-'));
  assert.equal(w.renames[0][1], file);
  w.clock.now += 3600000;
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0);
  assert.notEqual(JSON.parse(fs.readFileSync(file, 'utf8')).startedAt, res.startedAt);
});

test('AC6.6: a holding stand-in\'s bound comes from the machine\'s earlier runs', async () => {
  const w = fakeWorld();
  const earlier = [];
  for (let i = 0; i < 20; i++) earlier.push(runLine({ askedAt: '2026-11-20T10:00:' + String(i).padStart(2, '0') + 'Z', wallMs: 10000 }));
  earlier.push(runLine({ commands: ['npm run big'], askedAt: '2026-11-20T11:00:00Z', wallMs: 100000 }));
  makeLog(w.home, '2026-11-20', earlier);
  makeLog(w.home, D5, [r5(0), r5(4000, { commands: ['npm run other'] }), r5(9000, { commands: ['npm run big'] })]);
  assert.equal(await run(['--day', D5, '--pass', 'holding'], w.deps), 0, w.stderr);
  const bounds = w.spawned.filter((s) => s.spec).map((s) => s.spec.queue.entry.waitBoundMs);
  assert.deepEqual(bounds, [20000, 20000, 170000]);
});

test('the pass temp folder is gone after the pass', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0)]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0, w.stderr);
  assert.deepEqual(tempLeft(w), []);
});

test('a stand-in that reports failed fails the pass with no result file', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0)]);
  const inner = w.deps.spawn;
  w.deps.spawn = (cmd, args, opts) => {
    if (!args.includes('--controller')) return inner(cmd, args, opts);
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.kill = () => {};
    w.clock.timers.push({ due: w.clock.now + 10, fn: () => { c.stdout.emit('data', '{"unavailable":"no lane"}\n'); c.emit('close', 1); } });
    return c;
  };
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 1);
  assert.equal(w.stdout.endsWith("stopped: the replay's own lane could not be read (no lane).\n"), true);
  assert.equal(fs.existsSync(resultPath(w.home, D5, 'today')), false);
  assert.deepEqual(tempLeft(w), []);
});

test('AC5.6: two repositories with same-named worktrees each pair only with their own cost line', async () => {
  const w = fakeWorld();
  const keyA = path.join(scratchDir('ct-lr-repo-a-'), '.git');
  const keyB = path.join(scratchDir('ct-lr-repo-b-'), '.git');
  makeLog(w.home, D5, [r5(0, { repositoryKey: keyA }), r5(1000, { repositoryKey: keyB })]);
  // B's cost line starts nearer to A's run; pooled, A would take it
  costFile(keyA, D5, [costAt(W0 + 3000, 'full')]);
  costFile(keyB, D5, [costAt(W0 + 200, 'quick')]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0, w.stderr);
  assert.deepEqual(passOf(w).runs.map((r) => r.slotLane), ['full', 'quick']);
});

test('Review Focus 3: a controller that cannot start mid-pass kills the others', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0, { cpuMs: 20000 }), r5(4000)]);
  const inner = w.deps.spawn;
  let controllers = 0;
  w.deps.spawn = (cmd, args, opts) => {
    if (args.includes('--controller') && controllers++ === 1) throw new Error('spawn boom');
    return inner(cmd, args, opts);
  };
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 1);
  assert.equal(w.stderr, 'lane-replay: could not start controller: spawn boom\n');
  assert.ok(!fs.existsSync(resultPath(w.home, D5, 'today')));
  const first = w.spawned.find((s) => s.spec);
  assert.deepEqual(first.child.kills, ['SIGTERM', 'SIGKILL'], 'the running controller');
  for (const s of w.spawned.filter((x) => x !== first)) assert.deepEqual(s.child.kills, [], 'closed children are left alone');
  assert.deepEqual(tempLeft(w), []);
});

test('a result file that cannot be written prints the reason, leaves no part file and exits 1', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0)]);
  w.deps.rename = () => { throw new Error('rename denied'); };
  const code = await run(['--day', D5, '--pass', 'today'], w.deps);
  assert.equal(code, 1);
  const file = resultPath(w.home, D5, 'today');
  assert.equal(w.stderr, 'lane-replay: could not write ' + file + ': rename denied\n');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
});

test('a failed controller shows its last stderr lines; a line with no newline is still read', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0)]);
  const inner = w.deps.spawn;
  w.deps.spawn = (cmd, args, opts) => {
    if (!args.includes('--controller')) return inner(cmd, args, opts);
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stderr = new EventEmitter();
    c.kill = () => {};
    w.clock.timers.push({ due: w.clock.now + 10, fn: () => {
      c.stderr.emit('data', 'TypeError: boom\n    at x\n');
      c.stdout.emit('data', '{"failed":"no newline"}');
      c.emit('close', 1);
    } });
    return c;
  };
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 1);
  assert.match(w.stderr, /failed: no newline/);
  assert.match(w.stderr, /TypeError: boom\n {4}at x\n$/);
});

test('git runs without GIT_* variables; a probe that cannot spawn stops the pass with exit 1', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0)]);
  w.deps.env.GIT_DIR = '/elsewhere/.git';
  w.deps.env.GIT_INDEX_FILE = '/elsewhere/index';
  const inner = w.deps.spawn;
  let status = 0;
  w.deps.spawn = (cmd, args, opts) => {
    if (cmd === 'git' && args[0] === 'status' && status++ === 0) {
      const c = new EventEmitter();
      c.kill = () => {};
      w.spawned.push({ cmd, args, opts, child: c, at: w.clock.now });
      w.clock.timers.push({ due: w.clock.now + 1, fn: () => c.emit('error', new Error('ENOENT')) });
      return c;
    }
    return inner(cmd, args, opts);
  };
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 1);
  assert.equal(w.stderr, 'lane-replay: could not start git: ENOENT\n');
  assert.ok(!fs.existsSync(resultPath(w.home, D5, 'today')));
  const git = w.spawned.filter((s) => s.cmd === 'git');
  for (const g of git) assert.deepEqual(Object.keys(g.opts.env).filter((k) => k.startsWith('GIT_')), []);
});

test('the loop wakes when the last controller closes, not at its next sleep', async () => {
  const { runPass } = require('../tools/lane-replay');
  const w = fakeWorld();
  const home = w.home;
  const at = { t: Date.parse('2026-12-02T08:00:00Z') };
  const spawned = [];
  const spawn = (cmd, args) => {
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.kill = () => {};
    spawned.push(cmd);
    setImmediate(() => {
      if (args.includes('--controller')) {
        c.stdout.emit('data', JSON.stringify({ started: at.t, startedWithoutRoom: false, slotWaitMs: null }) + '\n');
        c.stdout.emit('data', JSON.stringify({ ended: at.t + 1 }) + '\n');
      }
      c.emit('close', 0);
    });
    return c;
  };
  // a sleep that never ends: only a close can move the pass on
  const deps = { ...w.deps, now: () => at.t, sleep: () => new Promise(() => {}), spawn, mkdir: fs.mkdirSync, mkdtemp: fs.mkdtempSync };
  const window = { from: W0, to: W0 + 1200000 };
  const code = await runPass({ day: D5, pass: 'today', home, window, runs: [r5(0)], leftOut: 0, deps });
  assert.equal(code, 0, w.stderr);
  assert.deepEqual(spawned, ['git', process.execPath, 'git']);
});

const { stoppedLine } = require('../tools/lane-replay');
const { modeFile, weightsDir } = require('../plugin/bin/lib/lane/paths');

test('AC9.1 AC9.2 AC9.3: a real heavy run stops the pass and keeps nothing', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0, { cpuMs: 40000 }), r5(2000, { cpuMs: 40000 })]);
  w.deps.isAlive = (pid) => pid === 777;
  let armed = false;
  w.onController = () => {
    if (armed) return;
    armed = true;
    w.clock.timers.push({ due: w.clock.now + 5000, fn: () => {
      const dir = entriesDir(w.deps.env.CT_LANE_TMP);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'e1.json'), JSON.stringify({ v: 1, id: 'e1', pid: 777, commands: ['npm test'], repository: 'r', worktree: 'w' }));
    } });
  };
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 3, w.stderr);
  assert.ok(w.stdout.endsWith('stopped: a real heavy run started (npm test in r · w). Nothing was kept; run the pass again when the machine is quiet.\n'));
  assert.equal(stoppedLine({ commands: ['a', 'b'], repository: 'r', worktree: 'w' }).startsWith('stopped: a real heavy run started (a && b in r · w).'), true);
  assert.ok(!fs.existsSync(resultPath(w.home, D5, 'today')));
  const controllers = w.spawned.filter((s) => s.spec);
  assert.equal(controllers.length, 2);
  for (const c of controllers) assert.deepEqual(c.child.kills, ['SIGTERM', 'SIGKILL']);
  const git = w.spawned.filter((s) => s.cmd === 'git');
  const lastGit = git[git.length - 1];
  assert.deepEqual(lastGit.child.kills, ['SIGKILL']);
  assert.deepEqual(tempLeft(w), []);
});

test('AC9.4: SIGINT and SIGTERM clean up and exit 130 and 143', async () => {
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    const w = fakeWorld();
    makeLog(w.home, D5, [r5(0, { cpuMs: 40000 })]);
    let handler = null;
    let unregistered = false;
    let defaultAction = false;
    // after unregister a signal takes the default action: the process dies with its temp folder left
    const deliver = (s) => (unregistered ? (defaultAction = true) : handler(s));
    w.deps.onSignal = (fn) => { handler = fn; return () => { unregistered = true; }; };
    w.onController = () => {
      // the second signal lands inside cleanup's 5 s grace
      w.clock.timers.push({ due: w.clock.now + 3000, fn: () => deliver(sig) });
      w.clock.timers.push({ due: w.clock.now + 4000, fn: () => deliver(sig === 'SIGINT' ? 'SIGTERM' : 'SIGINT') });
    };
    assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), code, sig);
    assert.ok(!fs.existsSync(resultPath(w.home, D5, 'today')), sig);
    assert.deepEqual(tempLeft(w), [], sig);
    assert.ok(unregistered, sig);
    assert.equal(defaultAction, false, sig + ': a second signal in the grace found no handler');
    assert.ok(w.spawned.find((s) => s.spec).child.kills.includes('SIGTERM'), sig);
  }
});

test("AC6.7: an unreadable replay lane stops the pass with exit 1", async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0)]);
  const inner = w.deps.spawn;
  w.deps.spawn = (cmd, args, opts) => {
    if (!args.includes('--controller')) return inner(cmd, args, opts);
    const c = new EventEmitter();
    c.pid = 60000;
    c.stdout = new EventEmitter();
    c.kills = [];
    c.kill = (s) => { c.kills.push(s); };
    w.spawned.push({ cmd, args, opts, child: c, at: w.clock.now });
    w.clock.timers.push({ due: w.clock.now + 10, fn: () => c.stdout.emit('data', '{"unavailable":"EACCES: nope"}\n') });
    return c;
  };
  assert.equal(await run(['--day', D5, '--pass', 'holding'], w.deps), 1);
  assert.ok(w.stdout.endsWith("stopped: the replay's own lane could not be read (EACCES: nope).\n"));
  assert.ok(!fs.existsSync(resultPath(w.home, D5, 'holding')));
  assert.deepEqual(tempLeft(w), []);
});

test('an error on a still-running controller is not a close: cleanup still kills it', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0, { cpuMs: 40000 })]);
  w.onController = (rec) => { w.clock.timers.push({ due: w.clock.now + 100, fn: () => rec.child.emit('error', new Error('kill EPERM')) }); };
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 1);
  assert.equal(w.stderr, 'lane-replay: controller failed: kill EPERM\n');
  assert.deepEqual(w.spawned.find((s) => s.spec).child.kills, ['SIGTERM', 'SIGKILL']);
  assert.deepEqual(tempLeft(w), []);
});

test('AC10.1 AC10.2: a real holding pass leaves the machine\'s lane byte-identical', { timeout: 120000 }, async () => {
  const home = scratchDir('ct-lr-real-home-');
  const laneTmpDir = scratchDir('ct-lr-real-lane-tmp-');
  const tmp = scratchDir('ct-lr-real-tmp-');
  const day = '2026-12-01';
  const t = Date.parse(day + 'T10:00:00Z');
  fs.writeFileSync(modeFile(home), JSON.stringify({ v: 1, mode: 'holding' }));
  fs.mkdirSync(weightsDir(home), { recursive: true });
  fs.writeFileSync(path.join(weightsDir(home), 'abc.json'), JSON.stringify({ v: 1, rows: {} }));
  makeLog(home, day, [
    runLine({ askedAt: new Date(t).toISOString(), weight: 1, cpuMs: 100 }),
    runLine({ askedAt: new Date(t + 1000).toISOString(), weight: 1, cpuMs: 100 }),
  ]);
  const snap = () => {
    const out = {};
    const walk = (dir) => {
      for (const n of fs.readdirSync(dir)) {
        const p = path.join(dir, n);
        if (fs.statSync(p).isDirectory()) walk(p);
        else out[path.relative(home, p)] = fs.readFileSync(p, 'utf8');
      }
    };
    walk(home);
    return out;
  };
  const before = snap();
  let sleeps = 0;
  let stdout = '';
  let stderr = '';
  const deps = {
    stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; },
    sleep: (ms) => (sleeps++ < 60 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms))),
    cpuTimes: () => [{ times: { user: 0, nice: 0, sys: 0, idle: sleeps, irq: 0 } }],
    env: { ...process.env, CT_LANE_HOME: home, CT_LANE_TMP: laneTmpDir }, homedir: home, tmpdir: tmp,
  };
  const code = await run(['--day', day, '--pass', 'holding'], deps);
  assert.equal(code, 0, stderr);
  const file = resultPath(home, day, 'holding');
  const res = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(res.runs.length, 2);
  for (const r of res.runs) assert.ok(r.endMs >= r.startMs && r.startMs >= r.arrivalMs, JSON.stringify(r));
  assert.ok(res.shortCommandMs.length >= 1);
  assert.match(stdout, /pass "holding" done: 2 heavy runs/);
  fs.rmSync(path.join(home, 'replay'), { recursive: true });
  assert.deepEqual(snap(), before);
  assert.deepEqual(fs.existsSync(entriesDir(laneTmpDir)) ? fs.readdirSync(entriesDir(laneTmpDir)) : [], []);
  assert.deepEqual(fs.readdirSync(tmp).filter((n) => n.startsWith('ct-lane-replay-')), []);
});

test('a controller that exits on SIGTERM gets no SIGKILL', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0, { cpuMs: 40000 })]);
  let handler = null;
  w.deps.onSignal = (fn) => { handler = fn; return () => {}; };
  w.onController = (rec) => {
    rec.child.kill = (sig) => {
      rec.child.kills.push(sig);
      if (sig === 'SIGTERM') w.clock.timers.push({ due: w.clock.now + 200, fn: () => rec.child.emit('close', 143) });
    };
    w.clock.timers.push({ due: w.clock.now + 3000, fn: () => handler('SIGTERM') });
  };
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 143);
  assert.deepEqual(w.spawned.find((s) => s.spec).child.kills, ['SIGTERM']);
  assert.deepEqual(tempLeft(w), []);
});

const { compare, gate } = require('../tools/lane-replay');
const CD = '2026-12-01';
function cmpRun(arr, end, over = {}) {
  return { command: 'npm test', weight: 2, arrivalMs: arr, startMs: arr, endMs: end, runMs: end - arr, startedWithoutRoom: false, slotLane: null, slotWaitMs: null, ...over };
}
function cmpResult(pass, times, short, over = {}) {
  return { v: 1, day: CD, pass, window: { from: CD + 'T14:10:00.000Z', to: CD + 'T14:30:00.000Z' }, cores: 8,
    runs: times.map((ms, i) => cmpRun(i * 1000, i * 1000 + ms)), leftOut: 0, shortCommandMs: short, startedAt: 'x', endedAt: 'y', ...over };
}
function putResult(home, pass, res) {
  const file = resultPath(home, CD, pass);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof res === 'string' ? res : JSON.stringify(res));
}

test('AC11.1 AC11.2 AC11.3: compare prints the storyboard table', async () => {
  const home = scratchDir('ct-lr-cmp-');
  const today = cmpResult('today', [10000, 20000, 30000], [10, 20, 30]);
  today.runs[1].slotLane = 'full';
  today.runs[1].slotWaitMs = 4000;
  const holding = cmpResult('holding', [12000, 18000, 31000], [11, 19, 30]);
  holding.runs[0].startedWithoutRoom = true;
  putResult(home, 'today', today);
  putResult(home, 'holding', holding);
  const r = await exec(['--day', CD, '--compare'], home);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.equal(lines[0], 'the busiest 20 minutes (14:10 to 14:30, 3 heavy runs)     as today    holding');
  assert.deepEqual(lines.slice(1, 6).map((l) => l.slice(0, 58).trimEnd()), ['median time from first asking to verdict', 'p90 time from first asking to verdict', 'short command (git status), median', 'started without room', "waited for today's suite slot"]);
  const cells = lines.slice(1, 6).map((l) => l.slice(58).trim().split(/ {2,}/));
  assert.deepEqual(cells, [['20.0 s', '18.0 s'], ['30.0 s', '31.0 s'], ['20 ms', '19 ms'], ['—', '1'], ['1 runs, median 4.0 s', '—']]);
});

test('a result with a non-numeric slotWaitMs or a non-boolean startedWithoutRoom exits 1', async () => {
  for (const [key, val] of [['slotWaitMs', 'soon'], ['startedWithoutRoom', 'yes']]) {
    const home = scratchDir('ct-lr-cmp-');
    const today = cmpResult('today', [10000, 20000], [10, 20]);
    today.runs[1][key] = val;
    putResult(home, 'today', today);
    putResult(home, 'holding', cmpResult('holding', [10000, 20000], [10, 20]));
    const r = await exec(['--day', CD, '--compare'], home);
    assert.equal(r.code, 1, key);
    assert.ok(r.stderr.startsWith('lane-replay: cannot read '), r.stderr);
  }
});

test('an unexpected throw inside run prints one line and exits 1', async () => {
  const w = fakeWorld();
  makeLog(w.home, D5, [r5(0)]);
  w.deps.mkdtemp = () => { throw new Error('mkdtemp exploded'); };
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 1);
  assert.equal(w.stderr, 'lane-replay: mkdtemp exploded\n');
});

test('AC12.1 AC12.2: the gate line for each of the four outcomes', () => {
  const ok = cmpResult('today', [10000], [10]);
  const slowV = cmpResult('holding', [20000], [10]);
  const slowS = cmpResult('holding', [10000], [20]);
  const slowB = cmpResult('holding', [20000], [20]);
  assert.equal(gate(ok, cmpResult('holding', [10000], [10])), 'gate: holding is no worse on time to verdict and on the short command.');
  assert.equal(gate(ok, slowV), 'gate: holding is worse on time to verdict. Do not switch to holding.');
  assert.equal(gate(ok, slowS), 'gate: holding is worse on the short command. Do not switch to holding.');
  assert.equal(gate(ok, slowB), 'gate: holding is worse on time to verdict and the short command. Do not switch to holding.');
});

test('AC12.3: exactly 5% above is no worse and 5.1% above is worse', () => {
  const today = cmpResult('today', [100000], [10]);
  assert.match(gate(today, cmpResult('holding', [105000], [10])), /no worse/);
  assert.match(gate(today, cmpResult('holding', [105100], [10])), /worse on time to verdict\./);
});

test('AC3.2: left out runs are named before the gate', async () => {
  const home = scratchDir('ct-lr-cmp-');
  putResult(home, 'today', cmpResult('today', [1000], [10], { leftOut: 2 }));
  putResult(home, 'holding', cmpResult('holding', [1000], [10], { leftOut: 2 }));
  const lines = (await exec(['--day', CD, '--compare'], home)).stdout.trim().split('\n');
  assert.equal(lines[lines.length - 2], 'left out: 2 runs with no CPU figure');
  assert.match(lines[lines.length - 1], /^gate: /);
  putResult(home, 'today', cmpResult('today', [1000], [10]));
  putResult(home, 'holding', cmpResult('holding', [1000], [10]));
  assert.doesNotMatch((await exec(['--day', CD, '--compare'], home)).stdout, /left out/);
});

test('AC13.1: a missing pass names the command to run', async () => {
  const home = scratchDir('ct-lr-cmp-');
  putResult(home, 'today', cmpResult('today', [1000], [10]));
  const r = await exec(['--day', CD, '--compare'], home);
  assert.equal(r.code, 3);
  assert.equal(r.stdout, 'no comparison: pass "holding" has not been run for 2026-12-01. Run: node tools/lane-replay.js --day 2026-12-01 --pass holding\n');
});

test('AC13.2 AC13.3: passes of different runs are refused', async () => {
  const msg = 'no comparison: the two passes replayed different runs; run both passes again.\n';
  const variants = [
    { window: { from: CD + 'T14:11:00.000Z', to: CD + 'T14:30:00.000Z' } },
    { window: { from: CD + 'T14:10:00.000Z', to: CD + 'T14:31:00.000Z' } },
    { leftOut: 1 },
    { runs: [cmpRun(0, 1000), cmpRun(1000, 2000)] },
  ];
  for (const over of variants) {
    const home = scratchDir('ct-lr-cmp-');
    putResult(home, 'today', cmpResult('today', [1000], [10]));
    putResult(home, 'holding', cmpResult('holding', [1000], [10], over));
    const r = await exec(['--day', CD, '--compare'], home);
    assert.equal(r.code, 3);
    assert.equal(r.stdout, msg);
  }
});

test('AC12.3: the short command boundary is 5% too', () => {
  const today = cmpResult('today', [1000], [100]);
  assert.match(gate(today, cmpResult('holding', [1000], [105])), /no worse/);
  assert.match(gate(today, cmpResult('holding', [1000], [105.1])), /worse on the short command\./);
});

test('a result file of the wrong shape exits 1 and is never gated', async () => {
  const bad = [{}, { v: 1 }, { runs: [] }, { runs: [] , shortCommandMs: [1] }, { shortCommandMs: [] }, { shortCommandMs: ['x'] }, { leftOut: 'a' }, { runs: [null] }, { runs: [{}] }, { window: { from: 'x', to: CD + 'T14:30:00.000Z' } }];
  for (const over of bad) {
    const home = scratchDir('ct-lr-cmp-');
    putResult(home, 'today', cmpResult('today', [1000], [10]));
    const res = Object.keys(over).length === 0 || over.v === 1 && Object.keys(over).length === 1 ? over : cmpResult('holding', [1000], [10], over);
    putResult(home, 'holding', res);
    const r = await exec(['--day', CD, '--compare'], home);
    assert.equal(r.code, 1, JSON.stringify(over));
    assert.match(r.stderr, /lane-replay: cannot read .*holding\.json: /);
    assert.equal(r.stdout, '');
  }
});

test('a result file that is not JSON exits 1', async () => {
  const home = scratchDir('ct-lr-cmp-');
  putResult(home, 'today', cmpResult('today', [1000], [10]));
  putResult(home, 'holding', '{');
  const r = await exec(['--day', CD, '--compare'], home);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /holding\.json/);
});

test('AC14.1 AC14.2: today, holding, then compare end with exactly one gate line', async () => {
  const w = fakeWorld();
  const base = Date.parse(CD + 'T14:10:00Z');
  makeLog(w.home, CD, [0, 60000, 300000, 600000].map((o) => runLine({ askedAt: new Date(base + o).toISOString(), weight: 2, cpuMs: 6000 })));
  for (const argv of [['--pass', 'today'], ['--pass', 'holding']]) {
    assert.equal(await run(['--day', CD, ...argv], w.deps), 0, w.stderr);
  }
  w.stdout = '';
  assert.equal(await run(['--day', CD, '--compare'], w.deps), 0, w.stderr);
  const lines = w.stdout.trim().split('\n');
  assert.match(lines[lines.length - 1], /^gate: /);
  assert.equal(lines.filter((l) => l.startsWith('gate:')).length, 1);
});

test('AC5.17: the quick-lane wait limit matches test-run.js', { skip: process.env.CT_TEST_RUN_QUICK_WAIT_MS !== undefined && 'CT_TEST_RUN_QUICK_WAIT_MS overrides test-run.js' }, () => {
  const { QUICK_LANE_WAIT_MS } = require('../tools/lane-replay');
  const { realDeps } = require('../plugin/bin/test-run');
  assert.equal(QUICK_LANE_WAIT_MS, realDeps.quickWaitMs);
});

test('AC3.3 AC16.6: a pass chooses its window without the left-out lines and counts those inside it', async () => {
  const w = fakeWorld();
  const early = Array.from({ length: 30 }, (_, i) => r5(-3 * 3600000 + i * 30000, { ended: 'watcher-gone', cpuMs: null, weight: 8 }));
  makeLog(w.home, D5, [...early, r5(0), r5(4000), r5(5000, { ended: 'watcher-gone', cpuMs: null }), r5(9000)]);
  assert.equal(await run(['--day', D5, '--pass', 'today'], w.deps), 0, w.stderr);
  const res = passOf(w);
  assert.equal(res.window.from, new Date(W0).toISOString());
  assert.equal(res.runs.length, 3);
  assert.equal(res.leftOut, 1);
});

test('AC6.9 AC11.4: a holding stand-in that started without room is marked so in the result', async () => {
  const w = fakeWorld({ script: { 1: { withoutRoom: true } } });
  makeLog(w.home, D5, [r5(0), r5(4000), r5(9000)]);
  assert.equal(await run(['--day', D5, '--pass', 'holding'], w.deps), 0, w.stderr);
  const res = JSON.parse(fs.readFileSync(resultPath(w.home, D5, 'holding'), 'utf8'));
  assert.deepEqual(res.runs.map((r) => r.startedWithoutRoom), [false, true, false]);
});
