'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const S = require('../../../plugin/bin/lib/lane/state');
const { writeEntry } = require('../../../plugin/bin/lib/lane/entries');
const { appendLine, readLines } = require('../../../plugin/bin/lib/lane/log');
const { writeMode } = require('../../../plugin/bin/lib/lane/mode');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');
const { ensureEntriesDir, logDir } = require('../../../plugin/bin/lib/lane/paths');

const STATE_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/state.js');
const T = Date.parse('2026-12-08T10:00:00.000Z');
const LIVE = 4242001;
const DEAD = 4242999;
const iso = (ms) => new Date(ms).toISOString();
let seq = 0;

function fixture({ now = T, alive = [LIVE], env = {} } = {}) {
  const home = scratchDir('ct-st-home-');
  const tmp = scratchDir('ct-st-tmp-');
  const slots = scratchDir('ct-st-slots-');
  const live = new Set(alive);
  const deps = {
    env: { CT_LANE_HOME: home, CT_LANE_TMP: tmp, CT_TEST_SUITE_SLOT_DIR: slots, ...env },
    tmpdir: os.tmpdir(), homedir: os.homedir(), isAlive: (pid) => live.has(pid), listProcesses: () => [],
    osImpl: { availableParallelism: () => 12 }, hostname: 'mac.local', platform: 'darwin', now: () => now,
  };
  return { home, tmp, slots, deps, now };
}

function entry(f, over = {}) {
  seq += 1;
  const e = {
    v: 1, id: `1000-${process.pid}-s${seq}`, kind: 'call', state: 'waiting', pid: LIVE, shellPid: null,
    callId: 'toolu_1', sessionId: 's1', asker: 'main', agentId: null, repositoryKey: '/r/.git', repository: 'r',
    worktree: 'w', commands: ['test'], weight: 2, waitBoundMs: 1000, askedAt: iso(f.now - 5000),
    startedAt: null, mode: 'recording', ...over,
  };
  return writeEntry(ensureEntriesDir(f.tmp), e);
}

function runLine(over = {}) {
  return {
    event: 'run', askedAt: iso(T - 86400000), machine: 'mac', mode: 'holding', repository: 'r', repositoryKey: '/r/.git',
    worktree: 'w', asker: 'main', commands: ['test'], weight: 1, waitedMs: 0, wallMs: 60000, cpuMs: 1,
    perCommand: [], withRoom: true, startsDocker: false, ended: 'done', ...over,
  };
}

function logged(home) {
  let names = [];
  try { names = fs.readdirSync(logDir(home)); } catch { return []; }
  return names.flatMap((n) => fs.readFileSync(path.join(logDir(home), n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
}

const coreMin = (n) => ({ weight: 1, wallMs: n * 60000 });

test('AC9.1: a waiting entry whose owner is dead is removed with no log line', () => {
  const f = fixture();
  const p = entry(f, { pid: DEAD });
  assert.deepEqual(S.reapGone({ now: f.now, deps: f.deps }), { removed: 1 });
  assert.equal(fs.existsSync(p), false);
  assert.deepEqual(logged(f.home), []);
});

test('a takeover landing between the read and the take puts the entry back: nothing removed, no watcher-gone line', () => {
  const f = fixture();
  const p = entry(f, { pid: DEAD, state: 'running', shellPid: 5151, startedAt: iso(T - 40000), weight: 4 });
  const asked = [];
  f.deps.isAlive = (pid) => {
    asked.push(pid);
    if (pid !== DEAD) return pid === LIVE;
    if (asked.filter((x) => x === DEAD).length === 1) {
      fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), pid: LIVE }));
    }
    return false;
  };
  assert.deepEqual(S.reapGone({ now: f.now, deps: f.deps }), { removed: 0 });
  assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).pid, LIVE);
  assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).state, 'running');
  assert.deepEqual(logged(f.home), []);
  const s = S.readState({ now: f.now, deps: f.deps });
  assert.deepEqual(s.entries.map((e) => [e.pid, e.state, e.shellPid]), [[LIVE, 'running', 5151]]);
});

test('an entry still dead after the take is removed and logged as before', () => {
  const f = fixture();
  const p = entry(f, { pid: DEAD, state: 'running', shellPid: 5151, startedAt: iso(T - 40000), weight: 4 });
  const asked = [];
  f.deps.isAlive = (pid) => { asked.push(pid); return false; };
  assert.deepEqual(S.reapGone({ now: f.now, deps: f.deps }), { removed: 1 });
  assert.deepEqual(asked, [DEAD, DEAD]);
  assert.equal(fs.existsSync(p), false);
  assert.deepEqual(logged(f.home).map((l) => l.ended), ['watcher-gone']);
});

test('AC9.2: a running call entry with a recorded shellPid and a dead owner is removed and gets exactly one watcher-gone run line', () => {
  const f = fixture();
  const p = entry(f, { pid: DEAD, state: 'running', shellPid: 5151, askedAt: iso(T - 50000), startedAt: iso(T - 40000), weight: 4 });
  S.reapGone({ now: f.now, deps: f.deps });
  assert.equal(fs.existsSync(p), false);
  const lines = logged(f.home);
  assert.equal(lines.length, 1);
  const l = lines[0];
  assert.equal(l.event, 'run');
  assert.equal(l.ended, 'watcher-gone');
  assert.equal(l.cpuMs, null);
  assert.equal(l.waitedMs, 10000);
  assert.equal(l.wallMs, 40000);
  assert.deepEqual(l.perCommand, []);
  assert.equal(l.withRoom, false);
  assert.equal(l.startsDocker, false);
  assert.equal(l.machine, 'mac');
  assert.equal(l.weight, 4);
  assert.equal('startedWithoutRoom' in l, false);
});

test('AC9.3: a running entry with a null shellPid, or of kind self, is removed with no line', () => {
  const f = fixture();
  const a = entry(f, { pid: DEAD, state: 'running', shellPid: null, startedAt: iso(T - 31000) });
  const b = entry(f, { pid: DEAD, state: 'running', kind: 'self', shellPid: 5152, startedAt: iso(T - 40000) });
  assert.deepEqual(S.reapGone({ now: f.now, deps: f.deps }), { removed: 2 });
  assert.equal(fs.existsSync(a), false);
  assert.equal(fs.existsSync(b), false);
  assert.deepEqual(logged(f.home), []);
});

test('AC9.4: two readers reaping the same entry at once write exactly one line', async () => {
  const f = fixture();
  entry(f, { pid: DEAD, state: 'running', shellPid: 5153, askedAt: iso(T - 50000), startedAt: iso(T - 40000) });
  const sync = scratchDir('ct-st-sync-');
  const go = path.join(sync, 'go');
  const script = 'const fs=require("fs");const path=require("path");const S=require(process.argv[1]);'
    + 'const [,, sync, envJson, now]=process.argv;'
    + 'fs.writeFileSync(path.join(sync,"ready-"+process.pid),"");'
    + 'while(!fs.existsSync(path.join(sync,"go"))){}'
    + 'const deps={env:JSON.parse(envJson),isAlive:()=>false,listProcesses:()=>[],osImpl:{availableParallelism:()=>12},hostname:"mac.local",platform:"darwin"};'
    + 'process.stdout.write(JSON.stringify(S.reapGone({now:Number(now),deps})));';
  const runs = Array.from({ length: 2 }, () => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['-e', script, STATE_JS, sync, JSON.stringify(f.deps.env), String(f.now)], {
      timeout: 20000, killSignal: 'SIGKILL', windowsHide: true,
    });
    let out = '';
    let err = '';
    c.stdout.on('data', (b) => { out += b; });
    c.stderr.on('data', (b) => { err += b; });
    c.on('error', reject);
    c.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('child exit ' + code + ': ' + err))));
  }));
  const deadline = Date.now() + 20000;
  while (fs.readdirSync(sync).filter((n) => n.startsWith('ready-')).length < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(fs.readdirSync(sync).filter((n) => n.startsWith('ready-')).length, 2, 'both children reached the barrier');
  fs.writeFileSync(go, '');
  const outs = (await Promise.all(runs)).map((s) => JSON.parse(s));
  assert.equal(outs.reduce((n, o) => n + o.removed, 0), 1);
  assert.equal(logged(f.home).filter((l) => l.event === 'run').length, 1);
});

test('AC24.1: a running call entry with a dead owner and a null shellPid is kept under 30 s and removed with no line after', () => {
  const f = fixture();
  const startedAt = T - 60000;
  const p = entry(f, { pid: DEAD, state: 'running', shellPid: null, startedAt: iso(startedAt) });
  assert.deepEqual(S.reapGone({ now: startedAt + 29999, deps: f.deps }), { removed: 0 });
  assert.equal(fs.existsSync(p), true);
  assert.deepEqual(S.reapGone({ now: startedAt + 30000, deps: f.deps }), { removed: 1 });
  assert.equal(fs.existsSync(p), false);
  assert.deepEqual(logged(f.home), []);
});

test('AC10.1: demand counts running, waiting and their weight', () => {
  const f = fixture();
  entry(f, { state: 'running', shellPid: 1, weight: 8, startedAt: iso(T - 1000) });
  entry(f, { state: 'running', shellPid: 2, weight: 4, startedAt: iso(T - 1000) });
  entry(f, { weight: 10 });
  entry(f, { weight: 5 });
  const s = S.readState({ now: f.now, deps: f.deps });
  assert.equal(s.running, 12);
  assert.equal(s.waiting, 2);
  assert.equal(s.waitingWeight, 15);
  assert.equal(s.demand, 27);
  assert.equal(s.capacity, 12);
  assert.equal(s.machine, 'mac');
  assert.equal(s.entries.length, 4);
});

test('AC10.2 AC10.3 AC10.4: demandLastMinute is 24 and congested when 24 weight was asked for the whole minute', () => {
  const f = fixture();
  entry(f, { state: 'running', shellPid: 1, weight: 12, askedAt: iso(T - 120000), startedAt: iso(T - 120000) });
  entry(f, { weight: 12, askedAt: iso(T - 120000) });
  const s = S.readState({ now: f.now, deps: f.deps });
  assert.equal(s.demandLastMinute, 24);
  assert.equal(s.congested, true);
});

test('AC10.3 AC10.4: 24 weight ended 30 s ago and nothing live gives 12, not congested', () => {
  const f = fixture();
  for (const weight of [12, 12]) {
    appendLine(f.home, runLine({ weight, askedAt: iso(T - 120000), waitedMs: 30000, wallMs: 60000 }), { now: () => T });
  }
  const s = S.readState({ now: f.now, deps: f.deps });
  assert.equal(s.demandLastMinute, 12);
  assert.equal(s.congested, false);
});

test('AC10.3: exactly capacity is not congested', () => {
  const f = fixture();
  entry(f, { state: 'running', shellPid: 1, weight: 12, askedAt: iso(T - 120000), startedAt: iso(T - 120000) });
  const s = S.readState({ now: f.now, deps: f.deps });
  assert.equal(s.demandLastMinute, 12);
  assert.equal(s.congested, false);
});

test('AC21.1: measuring, claim-held, mode and outside-load lines add nothing; a watcher-gone line counts over its span', () => {
  const asked = iso(T - 120000);
  const lines = [
    runLine({ askedAt: asked, weight: 100, wallMs: 600000, measuring: true }),
    { v: 1, event: 'claim-held', at: iso(T - 1000), machine: 'mac', repository: 'r', repositoryKey: '/r/.git', waitedMs: 5000, cleared: true },
    { v: 1, event: 'mode', at: iso(T - 1000), machine: 'mac', mode: 'holding', previous: 'recording' },
    { v: 1, event: 'outside-load', at: iso(T - 1000), machine: 'mac', coresBusyOutside: 9, laneWeight: 3 },
    runLine({ askedAt: asked, weight: 6, waitedMs: 30000, wallMs: 60000, cpuMs: null, ended: 'watcher-gone' }),
  ];
  assert.equal(S.demandLastMinute({ entries: [], lines, outsideHolders: [], now: T }), 3);
  lines.push(runLine({ askedAt: asked, weight: 6, waitedMs: 0, wallMs: 600000, ended: 'watcher-gone' }));
  assert.equal(S.demandLastMinute({ entries: [], lines, outsideHolders: [], now: T }), 9);
});

test('an outside holder with an unreadable startedAt counts over the whole window', () => {
  const holders = [{ lane: 'full', index: 0, pid: 7, cwd: '/x', startedAt: 'unknown', weight: 6 }];
  assert.equal(S.demandLastMinute({ entries: [], lines: [], outsideHolders: holders, now: T }), 6);
});

test('a run asked before UTC midnight whose span overlaps the last minute counts', () => {
  const now = Date.parse('2026-12-09T00:01:00.000Z');
  const f = fixture({ now });
  appendLine(f.home, runLine({ askedAt: '2026-12-08T23:59:30.000Z', waitedMs: 0, wallMs: 120000, weight: 12 }), { now: () => now });
  assert.deepEqual(fs.readdirSync(logDir(f.home)), ['2026-12-08.jsonl']);
  assert.equal(S.readState({ now, deps: f.deps }).demandLastMinute, 12);
});

test('a running call entry in its handover grace counts in running and demand', () => {
  const f = fixture();
  const p = entry(f, { pid: DEAD, state: 'running', shellPid: null, weight: 6, startedAt: iso(T - 10000) });
  const s = S.readState({ now: f.now, deps: f.deps });
  assert.equal(s.running, 6);
  assert.equal(s.demand, 6);
  assert.equal(fs.existsSync(p), true);
});

test('readState without a top-level now uses deps.now', () => {
  const f = fixture();
  const s = S.readState({ deps: f.deps });
  assert.equal('unavailable' in s, false);
  assert.equal(s.at, new Date(f.deps.now()).toISOString());
});

const heavy = (worktreeCoreMinutes, over = {}) => worktreeCoreMinutes.map((n, i) => runLine({ worktree: 'w' + i, ...coreMin(n), ...over }));

test('AC11.1 AC11.2 AC11.3: worktrees holding 4, 6 and 7 core-minutes make the repository heavy', () => {
  assert.equal(S.repositoryHeavy({ lines: heavy([4, 6, 7]), repositoryKey: '/r/.git', repository: 'r', now: T }), true);
  assert.equal(S.repositoryHeavy({ lines: heavy([4, 6, 7]), repository: 'r', now: T }), true);
  assert.equal(S.repositoryHeavy({ lines: heavy([4, 6, 7]), now: T }), false);
  assert.equal(S.repositoryHeavy({ lines: heavy([4, 6, 7]), repositoryKey: '/other/.git', repository: 'r', now: T }), false);
});

test('AC11.1: 4, 4 and 9 do not', () => {
  assert.equal(S.repositoryHeavy({ lines: heavy([4, 4, 9]), repositoryKey: '/r/.git', now: T }), false);
});

test('AC11.1: a run 8 days old is not counted', () => {
  const lines = heavy([9], { askedAt: iso(T - 8 * 86400000) });
  assert.equal(S.repositoryHeavy({ lines, repositoryKey: '/r/.git', now: T }), false);
});

test('AC11.1: an empty log gives false', () => {
  assert.equal(S.repositoryHeavy({ lines: [], repositoryKey: '/r/.git', now: T }), false);
});

test('AC21.2 AC21.3: one worktree of 5 core-minutes is heavy; 4 and 6 are heavy (median 5); a measuring line of any size adds nothing; a worktree with only measuring lines is not in the median', () => {
  const opts = { repositoryKey: '/r/.git', now: T };
  assert.equal(S.repositoryHeavy({ lines: heavy([5]), ...opts }), true);
  assert.equal(S.repositoryHeavy({ lines: heavy([4, 6]), ...opts }), true);
  const measuring = runLine({ worktree: 'w0', weight: 12, wallMs: 3600000, measuring: true });
  assert.equal(S.repositoryHeavy({ lines: [...heavy([4]), measuring], ...opts }), false);
  const onlyMeasuring = runLine({ worktree: 'm', weight: 1, wallMs: 1000, measuring: true });
  assert.equal(S.repositoryHeavy({ lines: [...heavy([5]), onlyMeasuring], ...opts }), true);
});

test('repositoryHeavy leaves out a run line with no worktree, an empty worktree, or a weight × run time that is not a number', () => {
  const opts = { repositoryKey: '/r/.git', now: T };
  // Counted, either line would be a second worktree of 120 core-minutes, lifting the median of [4, 120] to 62.
  assert.equal(S.repositoryHeavy({ lines: [...heavy([4]), runLine({ worktree: undefined, ...coreMin(120) })], ...opts }), false);
  assert.equal(S.repositoryHeavy({ lines: [...heavy([4]), runLine({ worktree: '', ...coreMin(120) })], ...opts }), false);
  // Counted, a weight that is not a number would turn w0's 6 core-minutes into NaN, which is never heavy.
  assert.equal(S.repositoryHeavy({ lines: [...heavy([6]), runLine({ worktree: 'w0', weight: 'x' })], ...opts }), true);
});

function holdCase({ mode = 'holding', liveWeight = 24, coreMinutes = 6, env = {} } = {}) {
  const f = fixture({ env });
  withLaneLock(f.home, () => writeMode(f.home, mode, T - 3600000, { machine: 'mac', previous: null }));
  entry(f, { state: 'running', shellPid: 1, weight: liveWeight, askedAt: iso(T - 120000), startedAt: iso(T - 120000) });
  appendLine(f.home, runLine({ worktree: 'w1', ...coreMin(coreMinutes) }), { now: () => T });
  return S.readState({ repositoryKey: '/r/.git', repository: 'r', now: f.now, deps: f.deps });
}

test('AC12.1 AC12.2: hold is true only when holding, congested and heavy', () => {
  const held = holdCase();
  assert.equal(held.mode, 'holding');
  assert.equal(held.congested, true);
  assert.equal(held.repositoryHeavy, true);
  assert.equal(held.hold, true);
  assert.equal(holdCase({ mode: 'recording' }).hold, false);
  const light = holdCase({ liveWeight: 12 });
  assert.equal(light.congested, false);
  assert.equal(light.hold, false);
  const small = holdCase({ coreMinutes: 4 });
  assert.equal(small.repositoryHeavy, false);
  assert.equal(small.hold, false);
  const ci = holdCase({ env: { CI: '1' } });
  assert.equal(ci.mode, 'off');
  assert.equal(ci.hold, false);
});

test('AC16.1 AC16.2: appendClaimHeld appends one claim-held line that readState does not count', () => {
  const f = fixture();
  const r = S.appendClaimHeld({ repository: 'r', repositoryKey: '/r/.git', waitedMs: 5000, cleared: true, deps: f.deps });
  assert.deepEqual(r, { written: true });
  const day = iso(T).slice(0, 10);
  const lines = readLines(f.home, { from: day, to: day });
  assert.deepEqual(lines, [{ v: 1, event: 'claim-held', at: iso(T), machine: 'mac', repository: 'r', repositoryKey: '/r/.git', waitedMs: 5000, cleared: true }]);
  const raw = fs.readFileSync(path.join(logDir(f.home), day + '.jsonl'), 'utf8').trim();
  assert.equal(Object.keys(JSON.parse(raw)).join(','), 'v,event,at,machine,repository,repositoryKey,waitedMs,cleared');
  assert.equal(S.readState({ now: f.now, deps: f.deps }).demandLastMinute, 0);
});

test('AC17.1: readState returns { unavailable } and does not throw on an fs that throws EACCES', () => {
  const f = fixture();
  const deniedFs = { ...fs, readdirSync: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } };
  assert.deepEqual(S.readState({ now: f.now, deps: { ...f.deps, fs: deniedFs } }), { unavailable: 'EACCES: denied' });
  const plain = path.join(scratchDir('ct-st-file-'), 'not-a-dir');
  fs.writeFileSync(plain, '');
  const s = S.readState({ now: f.now, deps: { ...f.deps, env: { ...f.deps.env, CT_LANE_TMP: plain } } });
  assert.equal(typeof s.unavailable, 'string');
  assert.match(s.unavailable, /^ENOTDIR/);
});

test('AC17.1: a non-Error throw is named in the unavailable message', () => {
  const f = fixture();
  const stringFs = { ...fs, readdirSync: () => { throw 'boom'; } };
  assert.deepEqual(S.readState({ now: f.now, deps: { ...f.deps, fs: stringFs } }), { unavailable: 'ERROR: boom' });
});
