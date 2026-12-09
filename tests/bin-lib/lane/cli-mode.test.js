'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { runCliSync, spawnCli } = require('../../helpers/run-cli');
const { lstatType } = require('../../../plugin/bin/lib/path-guard');
const { readLines } = require('../../../plugin/bin/lib/lane/log');
const { modeFile, logDir, weightsDir, tableFile } = require('../../../plugin/bin/lib/lane/paths');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');
const { writeMode } = require('../../../plugin/bin/lib/lane/mode');
const { readDeclaration } = require('../../../plugin/bin/lib/verify/declaration');

const LANE = path.resolve(__dirname, '..', '..', '..', 'plugin', 'bin', 'lane.js');
const T20 = Date.parse('2026-12-20T10:00:00Z');
const T18 = Date.parse('2026-12-18T10:00:00Z');
const MODE_USAGE = 'usage: ct-lane mode [off|recording|holding [--confirm]]\n';
const USAGE = 'usage:\n  ct-lane [--all]\n  ct-lane weights [--repository <name>] [--all]\n  ct-lane state [--repository <name>]\n  ct-lane mode [off|recording|holding [--confirm]]\n';
const RECORDING = 'recording since 2026-12-20, set by a person. The lane recognises, weighs and logs heavy runs; nothing waits.';

function setup() {
  const base = scratchDir('lane-cli-');
  return { base, home: path.join(base, 'home'), tmp: path.join(base, 'tmp') };
}
function fakes(extra = {}) {
  return {
    platform: 'darwin', now: () => T20, hostname: () => 'mac.local', cores: () => 8,
    listSessions: () => ({ ok: true, sessions: [] }), readLimit: () => false, ...extra,
  };
}
function lane(argv, { home, tmp }, deps = {}, env = {}) {
  return runCliSync(LANE, argv, { env: { CT_LANE_HOME: home, CT_LANE_TMP: tmp, ...env }, deps: fakes(deps) });
}
const dayLines = (home, day) => readLines(home, { from: day, to: day });
const lines = (text) => text.split('\n').filter(Boolean);

test('AC2.1: ct-lane mode with no mode file prints the as-shipped line and exits 0', () => {
  const p = setup();
  const r = lane(['mode'], p);
  assert.deepStrictEqual(r, { code: 0, stdout: 'off (as shipped). Nothing is recorded and nothing waits. To record: ct-lane mode recording\n', stderr: '' });
  assert.strictEqual(lstatType(p.home).type, 'missing');
});

test('AC3.1: ct-lane mode recording prints the recording line first and exits 0', () => {
  const p = setup();
  const r = lane(['mode', 'recording'], p);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(lines(r.stdout)[0], RECORDING);
  // AC3.2
  assert.strictEqual(fs.readFileSync(modeFile(p.home), 'utf8'), '{"v":1,"mode":"recording","since":"2026-12-20T10:00:00.000Z","setBy":"person"}');
  // AC3.3
  assert.deepStrictEqual(dayLines(p.home, '2026-12-20'),
    [{ v: 1, event: 'mode', at: '2026-12-20T10:00:00.000Z', machine: 'mac', mode: 'recording', previous: 'off' }]);
});

test('AC4.1: the switch to recording names the sessions started before this build', () => {
  const p = setup();
  const sessions = [{ pid: 1, startedMs: 1, name: 'studio-drain-1' }, { pid: 2, startedMs: 2, name: 'flow-hub-830' }, { pid: 3, startedMs: 3, name: 'ct-release' }];
  const r = lane(['mode', 'recording'], p, { listSessions: () => ({ ok: true, sessions }) });
  assert.strictEqual(r.stdout, RECORDING + '\n3 sessions started before this build run without the lane until they are restarted: studio-drain-1, flow-hub-830, ct-release\n');
});

test('AC4.1b: one session uses the singular line', () => {
  const p = setup();
  const r = lane(['mode', 'recording'], p, { listSessions: () => ({ ok: true, sessions: [{ pid: 1, startedMs: 1, name: 'solo' }] }) });
  assert.strictEqual(lines(r.stdout)[1], '1 session started before this build runs without the lane until it is restarted: solo');
});

test('AC4.2: with no sessions stdout is the one mode line', () => {
  const p = setup();
  assert.strictEqual(lane(['mode', 'recording'], p).stdout, RECORDING + '\n');
});

test('AC4.3: a failing or throwing lister prints the could-not-list line and the switch stands', () => {
  for (const listSessions of [() => ({ ok: false, reason: 'ps exited 1' }), () => { throw new Error('ps exited 1'); }]) {
    const p = setup();
    const r = lane(['mode', 'recording'], p, { listSessions });
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.stdout, RECORDING + '\ncould not list the sessions started before this build (ps exited 1). Restart long-lived sessions so they run the lane.\n');
    assert.strictEqual(JSON.parse(fs.readFileSync(modeFile(p.home), 'utf8')).mode, 'recording');
  }
});

test('AC20.1: sessions are listed oldest start first', () => {
  const p = setup();
  const sessions = [{ pid: 3, startedMs: 30, name: 'c' }, { pid: 1, startedMs: 10, name: 'a' }, { pid: 2, startedMs: 20, name: 'b' }];
  const r = lane(['mode', 'recording'], p, { listSessions: () => ({ ok: true, sessions }) });
  assert.strictEqual(lines(r.stdout)[1], '3 sessions started before this build run without the lane until they are restarted: a, b, c');
});

test('AC20.2: listSessionsWith names a session whose working folder cannot be read pid <pid>', () => {
  const { listSessionsWith } = require(LANE);
  const ps = [
    '  101 Mon Dec  7 09:00:00 2026 claude --resume',
    '  102 Mon Dec  7 08:00:00 2026 /Users/x/.local/bin/claude --resume',
    '  103 Mon Dec  7 07:00:00 2026 claude',
    '  104 Mon Dec  7 06:00:00 2026 claude --chrome-native-host',
    '  107 Mon Dec  7 06:30:00 2026 claude --chrome-native-host=chrome-extension://abc/',
    '  105 Mon Dec  7 06:00:00 2026 node foo',
    '  106 Tue Dec  8 12:00:00 2026 claude',
    'garbage line',
    '',
  ].join('\n');
  const cwds = { 101: '/w/flow-hub-830', 103: '/w/ct-release' };
  const readCwd = (pid) => { if (cwds[pid]) return cwds[pid]; throw new Error('no cwd'); };
  const out = listSessionsWith({ runPs: () => ps, readCwd, buildTimeMs: () => Date.parse('Tue Dec 8 10:00:00 2026') });
  assert.deepStrictEqual(out, { ok: true, sessions: [
    { pid: 103, startedMs: Date.parse('Mon Dec 7 07:00:00 2026'), name: 'ct-release' },
    { pid: 102, startedMs: Date.parse('Mon Dec 7 08:00:00 2026'), name: 'pid 102' },
    { pid: 101, startedMs: Date.parse('Mon Dec 7 09:00:00 2026'), name: 'flow-hub-830' },
  ] });
  const failed = listSessionsWith({ runPs: () => { throw new Error('spawn ps ENOENT'); }, readCwd, buildTimeMs: () => 0 });
  assert.deepStrictEqual(failed, { ok: false, reason: 'spawn ps ENOENT' });
  const noBuild = listSessionsWith({ runPs: () => ps, readCwd, buildTimeMs: () => { throw new Error('ENOENT: plugin.json'); } });
  assert.deepStrictEqual(noBuild, { ok: false, reason: 'ENOENT: plugin.json' });
});

test('listSessionsWith: a locale ps whose start times cannot be read is a failure, never an empty success', () => {
  const { listSessionsWith } = require(LANE);
  const ps = '  101 Di. 8 Dez. 19:22:38 2026 claude --resume\n  102 Di. 8 Dez. 19:22:39 2026 claude\n';
  const out = listSessionsWith({ runPs: () => ps, readCwd: () => '/w/x', buildTimeMs: () => Date.now() });
  assert.deepStrictEqual(out, { ok: false, reason: 'could not read the start time of any running process' });
  assert.deepStrictEqual(listSessionsWith({ runPs: () => '\n', readCwd: () => '', buildTimeMs: () => 0 }), { ok: true, sessions: [] });
});

test('psRunner runs ps with LC_ALL=C and LANG=C over the inherited environment', () => {
  const { psRunner } = require(LANE);
  let seen;
  const exec = (cmd, args, opts) => { seen = { cmd, opts }; return ''; };
  psRunner({ LC_ALL: 'de_DE.UTF-8', LANG: 'de_DE.UTF-8', KEEP: 'x' }, exec)();
  assert.equal(seen.cmd, 'ps');
  assert.equal(seen.opts.env.LC_ALL, 'C');
  assert.equal(seen.opts.env.LANG, 'C');
  assert.equal(seen.opts.env.KEEP, 'x');
});

test('status: a stored recording that CI forces to off prints the second line', () => {
  const p = setup();
  assert.strictEqual(lane(['mode', 'recording'], p).code, 0);
  const r = lane(['mode'], p, {}, { CI: '1' });
  assert.deepStrictEqual(lines(r.stdout), [RECORDING, 'Here the lane behaves as off: CI is set.']);
});

test('status: a stored holding in a cloud session prints the cloud second line', () => {
  const p = setup();
  writeMode(p.home, 'holding', T18, { machine: 'mac', previous: 'off' });
  const r = lane(['mode'], p, {}, { CLAUDE_CODE_REMOTE: '1' });
  assert.strictEqual(lines(r.stdout)[1], 'Here the lane behaves as off: this is a cloud session (CLAUDE_CODE_REMOTE is set).');
});

test('status: a stored recording on win32 prints the Windows second line', () => {
  const p = setup();
  assert.strictEqual(lane(['mode', 'recording'], p).code, 0);
  const r = lane(['mode'], p, { platform: 'win32' });
  assert.deepStrictEqual(lines(r.stdout), [RECORDING, 'Here the lane behaves as off: this is Windows.']);
});

test('switching to recording with CI set prints the stored line and the behaves-as-off line', () => {
  const p = setup();
  const r = lane(['mode', 'recording'], p, {}, { CI: '1' });
  assert.strictEqual(r.code, 0);
  assert.deepStrictEqual(lines(r.stdout), [RECORDING, 'Here the lane behaves as off: CI is set.']);
});

test('listSessions is called with the run\'s env', () => {
  const p = setup();
  let seen;
  lane(['mode', 'recording'], p, { listSessions: (env) => { seen = env; return { ok: true, sessions: [] }; } }, { CT_MARK: 'x' });
  assert.strictEqual(seen.CT_MARK, 'x');
});

test('status: a stored recording with nothing forcing off prints no second line', () => {
  const p = setup();
  assert.strictEqual(lane(['mode', 'recording'], p).code, 0);
  const r = lane(['mode'], p);
  assert.deepStrictEqual(lines(r.stdout), [RECORDING]);
});

// Real fixture repositories for the holding preview; real readLimit.
function previewFixture(names, { extraTables = [] } = {}) {
  const p = setup();
  const repos = path.join(p.base, 'repos');
  const userHome = path.join(p.base, 'user');
  fs.mkdirSync(userHome, { recursive: true });
  fs.mkdirSync(weightsDir(p.home), { recursive: true });
  const repoOf = {};
  for (const name of names) {
    const dir = path.join(repos, name);
    fs.mkdirSync(dir, { recursive: true });
    execFileSync('git', ['init', '-q', dir], { windowsHide: true, stdio: 'ignore' });
    repoOf[name] = dir;
    if (name === 'declared') {
      fs.mkdirSync(path.join(dir, '.claude-tweaks'));
      fs.writeFileSync(path.join(dir, '.claude-tweaks', 'verify-scope.json'), '{"checks":{"tests":"true"},"rules":[],"concurrency":{"suiteSlots":1}}');
    }
    if (name === 'policy-one') {
      fs.mkdirSync(path.join(dir, '.claude-tweaks'));
      fs.writeFileSync(path.join(dir, '.claude-tweaks', 'policy.yml'), 'verify-suite-slots: 1\n');
    }
    if (name === 'bad-scope') {
      fs.mkdirSync(path.join(dir, '.claude-tweaks'));
      fs.writeFileSync(path.join(dir, '.claude-tweaks', 'verify-scope.json'), '{ not json');
    }
    if (name === 'bad-policy') {
      fs.mkdirSync(path.join(dir, '.claude-tweaks'));
      fs.writeFileSync(path.join(dir, '.claude-tweaks', 'policy.yml'), 'verify-suite-slots: not-a-number\n');
    }
    if (name === 'policied') {
      fs.mkdirSync(path.join(dir, '.claude-tweaks'));
      fs.writeFileSync(path.join(dir, '.claude-tweaks', 'policy.yml'), 'verify-suite-slots: 2\n');
    }
    extraTables.push([name, path.join(dir, '.git')]);
  }
  for (const [name, key] of extraTables) {
    fs.writeFileSync(tableFile(p.home, key), JSON.stringify({ v: 1, repositoryKey: key, repository: name, rows: {} }));
  }
  const env = { PATH: process.env.PATH, HOME: userHome, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
  return { ...p, repoOf, env, userHome };
}
function previewRun(p, argv = ['mode', 'holding']) {
  const deps = fakes();
  delete deps.readLimit; // the real one
  return runCliSync(LANE, argv, { env: { CT_LANE_HOME: p.home, CT_LANE_TMP: p.tmp, ...p.env }, deps });
}
const HEAD = [
  "Not switched yet. Holding is unproven until the first machine's verdict. On this machine it changes two things:",
  "- dispatch's queue pull holds claims while the lane is congested, for 3 minutes at most",
];
const NOTE = "  If a repository's suites share a database or a port, set concurrency.suiteSlots: 1 in its .claude-tweaks/verify-scope.json first.";
const TAIL = 'To switch: ct-lane mode holding --confirm';

test('AC5.1: ct-lane mode holding prints the preview exactly and exits 0', () => {
  const p = previewFixture(['claude-tweaks', 'dispatch', 'terminal-config', 'declared', 'policied']);
  assert.strictEqual(readDeclaration(path.join(p.repoOf.declared, '.claude-tweaks', 'verify-scope.json')).ok, true);
  writeMode(p.home, 'recording', T20, { machine: 'mac', previous: 'off' });
  const before = fs.readFileSync(modeFile(p.home));
  const r = previewRun(p);
  assert.deepStrictEqual(r, { code: 0, stderr: '', stdout: [...HEAD,
    '- suites of these repositories, which set no limit, stop waiting for a slot and may run side by side: claude-tweaks, dispatch, terminal-config',
    NOTE, TAIL].join('\n') + '\n' });
  // AC5.2
  assert.ok(fs.readFileSync(modeFile(p.home)).equals(before));
  // AC19.3: claude-tweaks sets nothing, yet the key resolves to its default of 1
  const { resolvePolicy, callerDeps } = require('../../../plugin/bin/resolve-policy');
  const out = resolvePolicy({ keys: ['verify-suite-slots'] }, callerDeps({ cwd: p.repoOf['claude-tweaks'], env: p.env, stderr: () => {} }));
  assert.strictEqual(out.code, 0);
  assert.strictEqual(out.result['verify-suite-slots'].source, 'default');
  assert.strictEqual(out.result['verify-suite-slots'].value, 1);
});

test('AC5.3: with only limited repositories the second bullet says none is without a limit', () => {
  const p = previewFixture(['declared', 'policied']);
  const r = previewRun(p);
  assert.strictEqual(r.stdout, [...HEAD, '- no repository seen on this machine is without a suite limit', NOTE, TAIL].join('\n') + '\n');
});

test('AC19.2: the preview prints the not-checked line after the note line', () => {
  const base = scratchDir('lane-cli-bare-');
  const p = previewFixture(['dispatch'], { extraTables: [['gone', '/nowhere/gone/.git'], ['bare', path.join(base, 'bare.git')]] });
  const r = previewRun(p);
  assert.strictEqual(r.stdout, [...HEAD,
    '- suites of these repositories, which set no limit, stop waiting for a slot and may run side by side: dispatch',
    NOTE, '  Not checked, because their checkout is gone or unreadable: bare, gone', TAIL].join('\n') + '\n');
});

test('the preview counts an explicit verify-suite-slots: 1 as a limit', () => {
  const p = previewFixture(['policy-one']);
  const r = previewRun(p);
  assert.strictEqual(r.stdout, [...HEAD, '- no repository seen on this machine is without a suite limit', NOTE, TAIL].join('\n') + '\n');
});

test('the preview lists a repository with a malformed verify-scope.json or an unreadable policy.yml value as not checked', () => {
  const p = previewFixture(['bad-scope', 'bad-policy']);
  const r = previewRun(p);
  assert.strictEqual(r.stdout, [...HEAD, '- no repository seen on this machine is without a suite limit', NOTE,
    '  Not checked, because their checkout is gone or unreadable: bad-policy, bad-scope', TAIL].join('\n') + '\n');
});

test('AC5.4: the holding preview writes nothing', () => {
  const p = setup();
  writeMode(p.home, 'recording', T20, { machine: 'mac', previous: 'off' });
  fs.mkdirSync(weightsDir(p.home), { recursive: true });
  fs.writeFileSync(tableFile(p.home, '/r/x/.git'), JSON.stringify({ v: 1, repositoryKey: '/r/x/.git', repository: 'x', rows: {} }));
  const names = ['writeFileSync', 'appendFileSync', 'mkdirSync', 'rmSync', 'unlinkSync', 'renameSync', 'copyFileSync', 'openSync'];
  const saved = {};
  const calls = [];
  for (const n of names) {
    saved[n] = fs[n];
    fs[n] = (...args) => { calls.push(n); throw new Error(`trapped ${n}`); };
  }
  let results;
  try {
    results = [lane(['mode', 'holding'], p), lane(['mode'], p)];
  } finally {
    for (const n of names) fs[n] = saved[n];
  }
  assert.deepStrictEqual(calls, []);
  assert.deepStrictEqual(results.map((r) => r.code), [0, 0]);
  // The real readLimit (declaration + policy read) under the trap too.
  const q = previewFixture(['claude-tweaks', 'declared', 'policied']);
  const realCalls = [];
  for (const n of names) fs[n] = (...args) => { realCalls.push(n); throw new Error(`trapped ${n}`); };
  let real;
  try {
    real = previewRun(q);
  } finally {
    for (const n of names) fs[n] = saved[n];
  }
  assert.deepStrictEqual(realCalls, []);
  assert.strictEqual(real.code, 0);
  assert.ok(real.stdout.includes('may run side by side: claude-tweaks\n'), real.stdout);
});

test('AC6.1: ct-lane mode holding --confirm switches and logs previous', () => {
  const p = setup();
  writeMode(p.home, 'recording', T20 - 5 * 86400000, { machine: 'mac', previous: 'off' });
  let listed = 0;
  const r = lane(['mode', 'holding', '--confirm'], p, { now: () => T18, listSessions: () => { listed++; return { ok: true, sessions: [] }; } });
  assert.deepStrictEqual(r, { code: 0, stdout: 'holding since 2026-12-18, set by a person. No update changes it.\n', stderr: '' });
  assert.strictEqual(JSON.parse(fs.readFileSync(modeFile(p.home), 'utf8')).mode, 'holding');
  assert.deepStrictEqual(dayLines(p.home, '2026-12-18'),
    [{ v: 1, event: 'mode', at: '2026-12-18T10:00:00.000Z', machine: 'mac', mode: 'holding', previous: 'recording' }]);
  assert.strictEqual(listed, 0);
});

test('AC7.1: ct-lane mode off prints the off line and exits 0 on every platform', () => {
  for (const platform of ['darwin', 'linux', 'win32']) {
    const p = setup();
    const r = lane(['mode', 'off'], p, { platform });
    assert.deepStrictEqual(r, { code: 0, stdout: 'off since 2026-12-20, set by a person. Nothing is recorded and nothing waits.\n', stderr: '' }, platform);
  }
});

test('status with a mode file prints the stored line', () => {
  const p = setup();
  writeMode(p.home, 'holding', T18, { machine: 'mac', previous: 'off' });
  assert.deepStrictEqual(lane(['mode'], p), { code: 0, stdout: 'holding since 2026-12-18, set by a person. No update changes it.\n', stderr: '' });
});

test('AC8.1: on win32 switching on is refused with exit 2 and nothing written', () => {
  for (const argv of [['mode', 'recording'], ['mode', 'holding', '--confirm']]) {
    const p = setup();
    const r = lane(argv, p, { platform: 'win32' });
    assert.deepStrictEqual(r, { code: 2, stdout: '', stderr: 'ct-lane: switching the lane on is refused on Windows in this order. Nothing changed.\n' });
    assert.strictEqual(lstatType(p.home).type, 'missing');
  }
});

test('AC8.2: on linux ct-lane mode recording switches (the probe doc records pass)', () => {
  const p = setup();
  assert.strictEqual(lane(['mode', 'recording'], p, { platform: 'linux' }).code, 0);
});

test('AC10.1: an unwritable home folder exits 1 with the unavailable line', () => {
  const p = setup();
  fs.writeFileSync(p.home, 'not a folder');
  const r = lane(['mode', 'recording'], p);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.stdout, '');
  assert.match(r.stderr, /^ct-lane: the machine lane is unavailable \([A-Z]+: .+\)\. Nothing changed\.\n$/);
});

test('AC11.1: an unknown value, a stray flag and an unknown word print the usage to stderr with exit 2; bare ct-lane prints the off view', () => {
  for (const [argv, usage] of [[['mode', 'sideways'], MODE_USAGE], [['mode', 'holding', '--force'], MODE_USAGE],
    [['mode', 'recording', '--confirm'], MODE_USAGE], [['lanes'], USAGE]]) {
    const p = setup();
    assert.deepStrictEqual(lane(argv, p), { code: 2, stdout: '', stderr: usage }, argv.join(' '));
    assert.strictEqual(lstatType(p.home).type, 'missing');
  }
  const bare = lane([], setup());
  assert.strictEqual(bare.code, 0);
  assert.ok(bare.stdout.endsWith('off. Nothing is recorded and nothing waits. To record: ct-lane mode recording\n'), bare.stdout);
  const q = setup();
  lane([], q);
  assert.strictEqual(lstatType(q.home).type, 'missing');
  for (const [argv, usage] of [[['--help'], USAGE], [['-h'], USAGE], [['mode', '--help'], MODE_USAGE]]) {
    assert.deepStrictEqual(lane(argv, setup()), { code: 0, stdout: usage, stderr: '' }, argv.join(' '));
  }
});

test('AC18.1: an unreadable mode file makes ct-lane mode exit 1 with the reset hint', () => {
  for (const text of ['{', '{"v":2,"mode":"off"}', '{"v":1,"mode":"sideways"}']) {
    const p = setup();
    fs.mkdirSync(p.home, { recursive: true });
    fs.writeFileSync(modeFile(p.home), text);
    const r = lane(['mode'], p);
    assert.strictEqual(r.code, 1, text);
    assert.strictEqual(r.stdout, '');
    assert.ok(r.stderr.startsWith('ct-lane: the mode file is unreadable ('), r.stderr);
    assert.ok(r.stderr.endsWith('). The lane behaves as off. To reset it: ct-lane mode off\n'), r.stderr);
    assert.ok(!r.stderr.includes(p.home), r.stderr);
    // AC18.2
    assert.strictEqual(lane(['mode', 'recording'], p).code, 0);
    assert.strictEqual(JSON.parse(fs.readFileSync(modeFile(p.home), 'utf8')).mode, 'recording');
    assert.strictEqual(dayLines(p.home, '2026-12-20')[0].previous, 'off');
  }
});

test('a log failure after the switch keeps the switch and warns', () => {
  const p = setup();
  fs.mkdirSync(p.home, { recursive: true });
  fs.writeFileSync(logDir(p.home), 'a file where the log folder goes');
  const r = lane(['mode', 'recording'], p);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(modeFile(p.home), 'utf8')).mode, 'recording');
  assert.match(r.stderr, /^ct-lane: the mode line could not be logged \(.+\)\.\n$/);
});

test('a second switch attempted inside the first\'s lock is refused', () => {
  // The seam is `now`: lane.js reads deps.now() inside withLaneLock, as writeMode's argument.
  const p = setup();
  let inner = null;
  const now = () => {
    // Probe until a call lands inside the lock: a probe outside it takes and frees the lock and throws nothing.
    if (inner === null) {
      try { withLaneLock(p.home, () => {}, { waitMs: 0 }); } catch (err) { inner = err; }
    }
    return T20;
  };
  assert.strictEqual(lane(['mode', 'recording'], p, { now }).code, 0);
  assert.ok(inner, 'the inner lock attempt should have thrown');
  assert.strictEqual(inner.code, 'LOCK_TIMEOUT');
  assert.deepStrictEqual(fs.readdirSync(p.home).filter((n) => n.startsWith('mode')), ['mode.json']);
  assert.strictEqual(dayLines(p.home, '2026-12-20').length, 1);
});

test('realDeps carries listSessions, readLimit and processCommand', () => {
  const { realDeps } = require(LANE);
  assert.strictEqual(typeof realDeps.listSessions, 'function');
  assert.strictEqual(typeof realDeps.readLimit, 'function');
  assert.strictEqual(typeof realDeps.processCommand, 'function');
});

test('spawn smoke: node plugin/bin/lane.js mode exits 0 with the as-shipped line', () => {
  const p = setup();
  const r = spawnCli(LANE, ['mode'], { env: { ...process.env, CT_LANE_HOME: p.home, CT_LANE_TMP: p.tmp } });
  assert.deepStrictEqual(r, { code: 0, stdout: 'off (as shipped). Nothing is recorded and nothing waits. To record: ct-lane mode recording\n', stderr: '' });
});
