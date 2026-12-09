'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { chmodDenialSkip } = require('../../helpers/root');
const { runCliSync } = require('../../helpers/run-cli');
const { ensureEntriesDir, tableFile, repositoryOf } = require('../../../plugin/bin/lib/lane/paths');
const { writeEntry } = require('../../../plugin/bin/lib/lane/entries');
const { appendLine } = require('../../../plugin/bin/lib/lane/log');
const { writeMode } = require('../../../plugin/bin/lib/lane/mode');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');
const { slotLane } = require('../../../plugin/bin/lib/suite-slot');

const LANE = path.resolve(__dirname, '..', '..', '..', 'plugin', 'bin', 'lane.js');
const { VIEW_USAGE, USAGE } = require(LANE);
const T = new Date(2026, 11, 20, 12).getTime(); // local midday, so every stamp near T is the same local day in any zone
const iso = (ms) => new Date(ms).toISOString();
const OFF_TAIL = '. Nothing is recorded and nothing waits. To record: ct-lane mode recording\n';
const UNAVAILABLE = /^thomas-mbp · the machine lane is unavailable \([A-Z]+: .+\)\. Heavy runs start without it and nothing is recorded\.\n$/;
let seq = 0;

function setup() {
  const base = scratchDir('lane-views-cli-');
  return { base, home: path.join(base, 'home'), tmp: path.join(base, 'tmp'), slots: path.join(base, 'slots') };
}
const laneEnv = (p, extra = {}) => ({ CT_LANE_HOME: p.home, CT_LANE_TMP: p.tmp, CT_TEST_SUITE_SLOT_DIR: p.slots, ...extra });
function fakes(p, extra = {}) {
  return {
    platform: 'darwin', now: () => T, hostname: () => 'thomas-mbp.local', isAlive: () => true, listProcesses: () => [],
    osImpl: { availableParallelism: () => 12 }, processCommand: () => 'node /x/test-run.js -- npm test', cwd: () => p.base, ...extra,
  };
}
function lane(argv, p, deps = {}, env = {}) {
  return runCliSync(LANE, argv, { env: laneEnv(p, env), deps: fakes(p, deps) });
}
function entry(p, over = {}) {
  seq += 1;
  return writeEntry(ensureEntriesDir(p.tmp), {
    v: 1, id: `1000-${process.pid}-v${seq}`, kind: 'call', state: 'waiting', pid: process.pid, shellPid: null,
    callId: 'toolu_1', sessionId: 's1', asker: 'main', agentId: null, repositoryKey: '/a/dispatch/.git', repository: 'dispatch',
    worktree: 'w', commands: ['test'], weight: 2, waitBoundMs: 1000, askedAt: iso(T - 30000), startedAt: null, mode: 'holding', ...over,
  });
}
const running = (p, weight, over = {}) => entry(p, { state: 'running', weight, startedAt: iso(T - 20000), ...over });
function holder(p, pid, cwd) {
  const { dir } = slotLane(p.slots, 'full');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'slot-0.lock'), JSON.stringify({ pid, startedAt: iso(T - 60000), cwd }));
}
const setHolding = (p) => withLaneLock(p.home, () => writeMode(p.home, 'holding', T, { machine: 'mac', previous: 'off' }));
function runLine(over = {}) {
  return {
    event: 'run', askedAt: iso(T - 3600000), machine: 'mac', mode: 'holding', repository: 'dispatch', repositoryKey: '/a/dispatch/.git',
    worktree: 'w', asker: 'main', commands: ['test'], weight: 1, waitedMs: 1000, wallMs: 60000, cpuMs: 1,
    perCommand: [], withRoom: true, startsDocker: false, ended: 'done', ...over,
  };
}
function hashTree(...dirs) {
  const out = {};
  const walk = (d) => {
    let names;
    try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names.sort()) {
      const f = path.join(d, n);
      if (fs.statSync(f).isDirectory()) walk(f);
      else out[f] = crypto.createHash('sha256').update(f).update(fs.readFileSync(f)).digest('hex');
    }
  };
  dirs.forEach(walk);
  return out;
}
function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
}
function initRepoWithLinkedWorktree(scratchPrefix, mainName, linkedName) {
  const main = path.join(scratchDir(scratchPrefix), mainName);
  fs.mkdirSync(main);
  git(main, 'init', '-q');
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
  const linked = path.join(path.dirname(main), linkedName);
  git(main, 'worktree', 'add', '-q', linked);
  return { main, linked };
}
function busy(p) {
  setHolding(p);
  running(p, 4, { shellPid: 800 });
  running(p, 1);
  running(p, 1);
  for (let i = 0; i < 6; i++) entry(p, { weight: 2, askedAt: iso(T - 30000 - i * 1000) });
  holder(p, 901, p.base);
  appendLine(p.home, runLine(), { now: () => T });
  appendLine(p.home, runLine({ askedAt: iso(T - 1800000) }), { now: () => T });
  appendLine(p.home, { event: 'claim-held', at: iso(T - 600000), machine: 'mac', repository: 'dispatch', repositoryKey: '/a/dispatch/.git', waitedMs: 5000, cleared: true }, { now: () => T });
}

test('AC1.3 AC2.2: ct-lane and ct-lane --all end to end', () => {
  const p = setup();
  busy(p);
  const one = lane([], p);
  assert.strictEqual(one.code, 0);
  assert.strictEqual(one.stderr, '');
  assert.strictEqual(one.stdout.split('\n').length, 2, one.stdout);
  assert.ok(one.stdout.startsWith('thomas-mbp · 12 cores · holding · '), one.stdout);
  assert.ok(one.stdout.includes(' · 4 running, 6 waiting · today: 2 heavy runs, '), one.stdout);
  const all = lane(['--all'], p);
  assert.strictEqual(all.code, 0);
  assert.strictEqual(all.stderr, '');
  const blocks = all.stdout.split('\n\n');
  assert.strictEqual(blocks.length, 4, all.stdout);
  assert.ok(blocks[0].startsWith('thomas-mbp · 12 cores · holding · '));
  assert.ok(blocks[1].startsWith('running ('), blocks[1]);
  assert.ok(blocks[2].startsWith('waiting for the machine (6 calls, '), blocks[2]);
  assert.ok(blocks[3].startsWith('today:'), blocks[3]);
  const row = blocks[1].split('\n').find((l) => l.includes('npm test'));
  assert.ok(row && row.startsWith('  6  npm test  ') && row.endsWith('(slot holder outside the lane, counted at its worker bound)'), row);
});

test('AC3.2: a slot holder under a running call is not listed twice', () => {
  const p = setup();
  setHolding(p);
  running(p, 4, { shellPid: 900 });
  holder(p, 901, p.base);
  const r = lane(['--all'], p, { listProcesses: () => [{ pid: 901, ppid: 900 }, { pid: 900, ppid: 1 }] });
  assert.ok(!r.stdout.includes('slot holder outside the lane'), r.stdout);
  assert.ok(r.stdout.includes('running (4 of 12 cores)'), r.stdout);
});

test('AC4.1 AC4.2 AC15.1 AC15.2: off', () => {
  const p = setup();
  const off = (argv, env, deps) => lane(argv, p, { hostname: () => 'studio.local', osImpl: { availableParallelism: () => 18 }, ...deps }, env);
  for (const argv of [[], ['--all']]) {
    assert.deepStrictEqual(off(argv), { code: 0, stdout: 'studio · 18 cores · off' + OFF_TAIL, stderr: '' }, argv.join(' '));
  }
  assert.deepStrictEqual(off([], { CI: '1' }), { code: 0, stdout: 'studio · 18 cores · off (CI is set)' + OFF_TAIL, stderr: '' });
  assert.strictEqual(fs.existsSync(p.home), false);
});

test('AC4.2b: off prints its line without reading the lane folders', chmodDenialSkip('chmod 000 is not enforced here'), () => {
  const p = setup();
  const entries = ensureEntriesDir(p.tmp);
  fs.chmodSync(entries, 0);
  try {
    assert.deepStrictEqual(lane([], p), { code: 0, stdout: 'thomas-mbp · 12 cores · off' + OFF_TAIL, stderr: '' });
  } finally {
    fs.chmodSync(entries, 0o755);
  }
});

test('AC5.1 AC5.2: unavailable', chmodDenialSkip('chmod 000 is not enforced here'), () => {
  const p = setup();
  setHolding(p);
  const entries = ensureEntriesDir(p.tmp);
  fs.chmodSync(entries, 0);
  try {
    for (const argv of [[], ['--all']]) {
      const r = lane(argv, p);
      assert.strictEqual(r.code, 0);
      assert.strictEqual(r.stderr, '');
      assert.match(r.stdout, UNAVAILABLE, argv.join(' '));
    }
  } finally {
    fs.chmodSync(entries, 0o755);
  }
});

test('AC8.4 AC8.5: malformed default-row calls', () => {
  const p = setup();
  fs.mkdirSync(p.home, { recursive: true });
  fs.mkdirSync(path.join(p.home, 'mode.json')); // an unreadable mode file: refused first
  for (const argv of [['--bogus'], ['--all', '--all'], ['--repository', 'a']]) {
    assert.deepStrictEqual(lane(argv, p), { code: 2, stdout: '', stderr: VIEW_USAGE + '\n' }, argv.join(' '));
  }
});

test('AC9.1 AC9.2 AC9.5: views write nothing', () => {
  const p = setup();
  busy(p);
  seedTable(p, '/a/dispatch/.git', 'dispatch');
  const before = hashTree(p.home, p.tmp, p.slots);
  lane([], p);
  lane(['--all'], p);
  lane(['weights', '--repository', 'dispatch', '--all'], p);
  assert.deepStrictEqual(hashTree(p.home, p.tmp, p.slots), before);
  const MUTATORS = ['write', 'ftruncate', 'chmod', 'chown', 'writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rm', 'rmdir', 'unlink', 'rename', 'copyFile', 'cp', 'symlink', 'link', 'truncate', 'createWriteStream'];
  const calls = [];
  const restores = [];
  const trap = (obj, name, label) => {
    if (typeof obj[name] !== 'function') return;
    const original = obj[name];
    obj[name] = () => { calls.push(label); throw new Error(`fs mutation ${label}`); };
    restores.push(() => { obj[name] = original; });
  };
  for (const name of MUTATORS) {
    trap(fs, name, `fs.${name}`);
    trap(fs, `${name}Sync`, `fs.${name}Sync`);
    trap(fs.promises, name, `fs.promises.${name}`);
  }
  const codes = [];
  try {
    for (const argv of [[], ['--all'], ['--help'], ['--bogus'], ['weights', '--repository', 'dispatch', '--all']]) codes.push(lane(argv, p).code);
  } finally {
    for (const restore of restores) restore();
  }
  assert.deepStrictEqual(calls, []);
  assert.deepStrictEqual(codes, [0, 0, 0, 2, 0]);
});

const wrow = (over) => ({ state: 'heavy', source: 'learned', nominatedAt: iso(T - 864e5), judgedAt: iso(T - 864e5), reason: null, weight: 1, usualRunMs: 8000, costMedianMs: 11000, startsDocker: false, takesLaneItself: false, runs: [], ...over });
const cpuRuns = (x) => [{ at: iso(T - 864e5), wallMs: 1000, cpuMs: x, withRoom: true, startsDocker: false, workers: null, exitCode: 0 }];
const heavyRows = () => ({
  '. \u00b7 pnpm --filter web exec tsc --noEmit': wrow({ weight: 1, usualRunMs: 8000, costMedianMs: 11000, runs: cpuRuns(400) }),
  'apps/web \u00b7 pnpm vitest run': wrow({ weight: 4, usualRunMs: 41000, costMedianMs: 96000, runs: cpuRuns(300) }),
  '. \u00b7 pnpm --filter hub exec tsc --noEmit': wrow({ weight: 1, usualRunMs: 22000, costMedianMs: 27000, runs: cpuRuns(200) }),
  'apps/web \u00b7 pnpm vitest run <files>': wrow({ weight: 1, usualRunMs: 9000, costMedianMs: 9000, runs: cpuRuns(100) }),
  m1: wrow({ state: 'measuring', runs: cpuRuns(10) }),
  n1: wrow({ state: 'not-heavy', reason: 'under-cost' }),
  n2: wrow({ state: 'not-heavy', reason: 'under-cost' }),
  n3: wrow({ state: 'not-heavy', reason: 'under-cost' }),
  n4: wrow({ state: 'not-heavy', reason: 'idles' }),
});
function seedTable(p, key, repository, rows = heavyRows()) {
  const file = tableFile(p.home, key);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ v: 1, repositoryKey: key, repository, rows }));
}

test('AC6.5 AC7.6: weights --repository dispatch end to end', () => {
  const p = setup();
  setHolding(p);
  seedTable(p, '/a/dispatch/.git', 'dispatch');
  const r = lane(['weights', '--repository', 'dispatch'], p);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stderr, '');
  const lines = r.stdout.split('\n');
  assert.strictEqual(lines[0], 'thomas-mbp (12 cores) \u00b7 dispatch \u00b7 4 heavy commands (--all shows 5 more: 1 being measured, 4 not heavy)');
  assert.strictEqual(lines[1], 'command                                  weight  usual run  cost per run  runs  how it got here');
  assert.strictEqual(lines.length, 2 + 4 + 1);
  const all = lane(['weights', '--all', '--repository', 'dispatch'], p).stdout;
  assert.match(all, /  not heavy: under 5 core-s; looked at again from \d\d-\d\d\n/);
  assert.ok(all.includes('  not heavy: it idles (under half a core on a machine with room)\n'), all);
  assert.ok(all.includes('being measured'), all);
});

test('AC8.1 AC8.2 AC8.3 AC8.6: repository refusals', () => {
  const p = setup();
  setHolding(p);
  const dir = scratchDir('lane-views-nogit-');
  assert.deepStrictEqual(runCliSync(LANE, ['weights'], { env: laneEnv(p), deps: fakes(p, { cwd: () => dir }) }),
    { code: 1, stdout: '', stderr: 'ct-lane: name a repository with --repository <name>\n' });
  assert.deepStrictEqual(lane(['weights', '--repository', 'nope'], p),
    { code: 1, stdout: '', stderr: 'ct-lane: no repository named nope on this machine. Repositories with a weights table: none\n' });
  seedTable(p, '/a/dispatch/.git', 'dispatch');
  seedTable(p, '/a/claude-tweaks/.git', 'claude-tweaks');
  assert.deepStrictEqual(lane(['weights', '--repository', 'nope'], p),
    { code: 1, stdout: '', stderr: 'ct-lane: no repository named nope on this machine. Repositories with a weights table: claude-tweaks, dispatch\n' });
});

test('AC8.4 AC8.5: malformed weights calls', () => {
  const p = setup();
  for (const extra of [['--repository'], ['--repository', 'a', '--repository', 'b'], ['extra'], ['--all', '--all'], ['--repository', '--all']]) {
    assert.deepStrictEqual(lane(['weights', ...extra], p), { code: 2, stdout: '', stderr: VIEW_USAGE + '\n' }, extra.join(' '));
  }
});

test('AC16.2: weights with an unreadable lane', chmodDenialSkip('chmod 000 is not enforced here'), () => {
  const p = setup();
  setHolding(p);
  const entries = ensureEntriesDir(p.tmp);
  fs.chmodSync(entries, 0);
  const dir = scratchDir('lane-views-nogit-');
  try {
    const r = runCliSync(LANE, ['weights'], { env: laneEnv(p), deps: fakes(p, { cwd: () => dir }) });
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.stderr, '');
    assert.match(r.stdout, UNAVAILABLE);
  } finally {
    fs.chmodSync(entries, 0o755);
  }
});

test('AC19.1: from a linked worktree the main repository is shown', () => {
  const p = setup();
  setHolding(p);
  const { main, linked } = initRepoWithLinkedWorktree('lane-views-repo-', 'dispatch', 'linked');
  seedTable(p, repositoryOf(main).key, 'dispatch');
  const r = runCliSync(LANE, ['weights'], { env: laneEnv(p), deps: fakes(p, { cwd: () => linked }) });
  assert.strictEqual(r.code, 0, r.stderr);
  assert.ok(r.stdout.startsWith('thomas-mbp (12 cores) \u00b7 dispatch \u00b7 '), r.stdout);
});

test('weights: a weights folder that cannot be read is reported, not called empty', () => {
  const p = setup();
  setHolding(p);
  fs.writeFileSync(path.join(p.home, 'weights'), 'not a folder');
  const r = lane(['weights', '--repository', 'dispatch'], p);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.stdout, '');
  assert.match(r.stderr, /^ct-lane: the weights folder is unreadable \(ENOTDIR: .+\)\.\n$/);
  assert.ok(!r.stderr.includes('none'));
});

test('AC19.2 AC19.3: two repositories share a name', () => {
  const p = setup();
  setHolding(p);
  seedTable(p, '/b/dispatch/.git', 'dispatch');
  seedTable(p, '/a/dispatch/.git', 'dispatch');
  assert.deepStrictEqual(lane(['weights', '--repository', 'dispatch'], p), {
    code: 1, stdout: '',
    stderr: 'ct-lane: 2 repositories on this machine are named dispatch: /a/dispatch/.git, /b/dispatch/.git. Run ct-lane weights from inside the one you mean.\n',
  });
});

test('AC20.3: runs are counted from every kept day of the log', () => {
  const p = setup();
  setHolding(p);
  const name = 'apps/web \u00b7 pnpm vitest run';
  seedTable(p, '/a/dispatch/.git', 'dispatch', { [name]: wrow({ runs: cpuRuns(300) }) });
  for (const d of [1, 2, 3]) appendLine(p.home, runLine({ askedAt: iso(T - d * 864e5), commands: [name, 'other'] }), { now: () => T });
  appendLine(p.home, runLine({ commands: [name], repositoryKey: '/b/dispatch/.git' }), { now: () => T });
  appendLine(p.home, runLine({ commands: ['other'] }), { now: () => T });
  const row = lane(['weights', '--repository', 'dispatch'], p).stdout.split('\n')[2];
  assert.ok(/ {2,}3 {2,}learned$/.test(row), row);
});

test('weights: an unparseable table file is not a repository', () => {
  const p = setup();
  setHolding(p);
  seedTable(p, '/a/dispatch/.git', 'dispatch');
  fs.writeFileSync(path.join(p.home, 'weights', 'junk.json'), '{');
  fs.writeFileSync(path.join(p.home, 'weights', 'norows.json'), JSON.stringify({ v: 1, repositoryKey: '/c/x/.git', repository: 'x' }));
  assert.strictEqual(lane(['weights', '--repository', 'nope'], p).stderr,
    'ct-lane: no repository named nope on this machine. Repositories with a weights table: dispatch\n');
});

test('AC9.3 AC9.4: a dead waiting entry is the only change', () => {
  const p = setup();
  busy(p);
  const dead = entry(p, { pid: 4242999 });
  const before = hashTree(p.home, p.tmp, p.slots);
  assert.ok(before[dead]);
  const r = lane([], p, { isAlive: (pid) => pid !== 4242999 });
  assert.strictEqual(r.code, 0);
  const after = hashTree(p.home, p.tmp, p.slots);
  delete before[dead];
  assert.deepStrictEqual(after, before);
  assert.strictEqual(fs.existsSync(dead), false);
});

test('AC10.1 AC10.2: mode and state keep working; help lists everything', () => {
  const p = setup();
  const help = lane(['--help'], p);
  assert.deepStrictEqual(help, { code: 0, stdout: USAGE + '\n', stderr: '' });
  for (const word of ['mode', 'state', 'weights', '--all', '--repository']) assert.ok(help.stdout.includes(word), word);
  const st = lane(['state', '--repository', 'dispatch'], p);
  assert.strictEqual(st.code, 0);
  assert.strictEqual(st.stdout.split('\n').length, 2);
  assert.strictEqual(JSON.parse(st.stdout).v, 1);
  assert.deepStrictEqual(lane(['lanes'], p), { code: 2, stdout: '', stderr: USAGE + '\n' });
});

test('AC16.1: order of checks — off wins outside any repository', () => {
  const p = setup();
  const dir = scratchDir('lane-views-nogit-');
  const r = runCliSync(LANE, ['weights'], { env: laneEnv(p), cwd: dir, deps: fakes(p, { cwd: () => dir }) });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stderr, '');
  assert.ok(r.stdout.endsWith(' · off' + OFF_TAIL), r.stdout);
});

test('AC12: a holder whose folder is in a linked worktree shows its repository and worktree', () => {
  const p = setup();
  setHolding(p);
  const { linked } = initRepoWithLinkedWorktree('lane-views-holder-', 'claude-tweaks', 'dispatch-record-4786');
  holder(p, 901, linked);
  const row = lane(['--all'], p).stdout.split('\n').find((l) => l.includes('slot holder outside'));
  assert.ok(row, 'holder row');
  assert.deepStrictEqual(row.trim().split(/ {2,}/).slice(0, 4), ['6', 'npm test', 'claude-tweaks', 'dispatch-record-4786']);
});

test('holders: command from ps after the first -- , cut to 60, suite slot when unreadable', () => {
  const p = setup();
  setHolding(p);
  holder(p, 901, p.base);
  const cmd = (processCommand) => lane(['--all'], p, { processCommand }).stdout.split('\n').find((l) => l.includes('slot holder outside'));
  assert.ok(cmd(() => 'node /x/test-run.js -- npm test').includes('  npm test  '));
  assert.ok(cmd(() => 'x'.repeat(90)).includes('  ' + 'x'.repeat(60) + '  '));
  assert.ok(!cmd(() => 'x'.repeat(90)).includes('x'.repeat(61)));
  assert.ok(cmd(() => { throw new Error('ps failed'); }).includes('  suite slot  '));
  assert.ok(cmd(() => '').includes('  suite slot  '));
});

test('weights: inside a repository with no table yet', () => {
  const p = setup();
  setHolding(p);
  const { main } = initRepoWithLinkedWorktree('lane-views-notable-', 'dispatch', 'linked');
  assert.deepStrictEqual(runCliSync(LANE, ['weights'], { env: laneEnv(p), deps: fakes(p, { cwd: () => main }) }),
    { code: 0, stdout: 'thomas-mbp (12 cores) \u00b7 dispatch \u00b7 0 heavy commands\n', stderr: '' });
});

test('weights --help and -h print the view usage', () => {
  const p = setup();
  for (const flag of ['--help', '-h']) assert.deepStrictEqual(lane(['weights', flag], p), { code: 0, stdout: VIEW_USAGE + '\n', stderr: '' }, flag);
});

test('the summary reads no holder command; --all reads each once', () => {
  const p = setup();
  setHolding(p);
  holder(p, 901, p.base);
  let calls = 0;
  const processCommand = () => { calls += 1; return 'node /x/test-run.js -- npm test'; };
  assert.strictEqual(lane([], p, { processCommand }).code, 0);
  assert.strictEqual(calls, 0);
  assert.strictEqual(lane(['--all'], p, { processCommand }).code, 0);
  assert.strictEqual(calls, 1);
});

test('smoke: the script entry prints the off line', () => {
  const p = setup();
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k === 'CI' || k === 'CLAUDE_CODE_REMOTE' || k.startsWith('CT_LANE_')) delete env[k];
  const r = spawnSync(process.execPath, [LANE], { encoding: 'utf8', env: { ...env, ...laneEnv(p) }, timeout: 20000, killSignal: 'SIGKILL', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.stdout.endsWith(' · off' + OFF_TAIL), r.stdout);
});
