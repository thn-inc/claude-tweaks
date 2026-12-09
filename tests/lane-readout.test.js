'use strict';
// #6865: tools/lane-readout.js — argument handling, the lane's log and phases. Fixture lane homes are
// hand-built in scratch folders; `run` is called in-process with collected output.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const crypto = require('crypto');
const { initRepo, fixtureGit, cleanGitEnv } = require('./helpers/git-fixtures');
const L = require('../tools/lane-readout');
const { logDir, tableFile, modeFile } = require('../plugin/bin/lib/lane/paths');
const { run, phases, readLane, defaultRoots, readTranscripts } = L;

const USAGE = 'usage: node tools/lane-readout.js [--coverage [--day <YYYY-MM-DD>]] [--by-command] [--projects-dir <dir>]... [--help]\n';
const NOW = Date.parse('2026-12-20T12:00:00.000Z');

function runLine(overrides = {}) {
  return {
    v: 1, event: 'run', askedAt: '2026-12-10T10:00:00.000Z', machine: 'm', mode: 'recording', repository: 'r',
    repositoryKey: '/r/.git', worktree: 'r', asker: 'main', commands: ['npm test'], weight: 1, waitedMs: 0,
    wallMs: 60000, cpuMs: 1000, perCommand: [{ name: 'npm test', cpuMs: 1000 }], withRoom: true,
    startsDocker: false, ended: 'done', ...overrides,
  };
}

// A lane home with log/<day>.jsonl grouped by the day of askedAt/at, weights files, and mode.json.
function laneHomeWith({ lines = [], tables = {}, mode } = {}) {
  const home = scratchDir('ct-lane-readout-');
  const byDay = new Map();
  for (const l of lines) {
    const day = String(l.askedAt || l.at).slice(0, 10);
    byDay.set(day, [...(byDay.get(day) || []), l]);
  }
  fs.mkdirSync(logDir(home), { recursive: true });
  for (const [day, ls] of byDay) fs.writeFileSync(path.join(logDir(home), day + '.jsonl'), ls.map((l) => JSON.stringify(l)).join('\n') + '\n');
  for (const [key, table] of Object.entries(tables)) {
    fs.mkdirSync(path.dirname(tableFile(home, key)), { recursive: true });
    fs.writeFileSync(tableFile(home, key), JSON.stringify(table));
  }
  if (mode !== undefined) fs.writeFileSync(modeFile(home), JSON.stringify(mode));
  return home;
}

function call(argv, deps = {}) {
  const out = [];
  const err = [];
  const code = run(argv, { stdout: (t) => out.push(t), stderr: (t) => err.push(t), now: () => NOW, env: {}, home: scratchDir('ct-lane-readout-'), ...deps });
  return { code, stdout: out.join(''), stderr: err.join('') };
}

const at = (day) => day + 'T10:00:00.000Z';

test('AC1.1: --help prints the usage line and exits 0', () => {
  const r = call(['--help']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, USAGE);
});

test('AC1.2, AC18.3: usage errors print the usage line on stderr and exit 2', () => {
  for (const argv of [['--nope'], ['--projects-dir'], ['--coverage', '--day'], ['--coverage', '--day', '--by-command'], ['--projects-dir', '--coverage'], ['-h'], ['--help', '--nope'], ['--coverage', '--day', '2026-13-40'], ['--day', '2026-12-10']]) {
    const r = call(argv, { laneHome: laneHomeWith() });
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.stderr, /^usage: node tools\/lane-readout\.js /);
    assert.equal(r.stdout, '');
  }
});

test('readLane: a lane home with no log folder is an empty, ok lane', () => {
  const r = readLane({ now: () => NOW, laneHome: scratchDir('ct-lane-readout-'), readdir: fs.readdirSync });
  assert.deepEqual(r, { ok: true, lines: [] });
});

test('AC2.1: a day whose run lines all say recording is a recording day, holding likewise', () => {
  const p = phases([runLine({ askedAt: at('2026-12-10') }), runLine({ askedAt: at('2026-12-10'), wallMs: 5 }),
    runLine({ askedAt: at('2026-12-11'), mode: 'holding' })]);
  assert.equal(p.byDay.get('2026-12-10'), 'recording');
  assert.equal(p.byDay.get('2026-12-11'), 'holding');
  assert.deepEqual(p.recordingDays, ['2026-12-10']);
  assert.deepEqual(p.holdingDays, ['2026-12-11']);
});

test('AC2.2: a switch day (both modes) and a day with no run line belong to neither phase', () => {
  const p = phases([runLine({ askedAt: at('2026-12-10') }), runLine({ askedAt: at('2026-12-10'), mode: 'holding' }),
    { event: 'outside-load', at: at('2026-12-12') }]);
  assert.equal(p.byDay.get('2026-12-10'), null);
  assert.equal(p.byDay.has('2026-12-12'), false);
  assert.deepEqual(p.recordingDays, []);
  assert.deepEqual(p.holdingDays, []);
  assert.equal(p.recordingStart, null);
  assert.equal(p.lastDate, null);
});

test('AC2.3, AC2.4: recording starts on the first recording day and the last date is that day plus 30 days', () => {
  const p = phases([
    runLine({ askedAt: at('2026-12-14') }),
    runLine({ askedAt: at('2026-12-10') }),
    runLine({ askedAt: at('2026-12-11'), mode: 'holding' }),
    runLine({ askedAt: at('2026-12-12') }),
  ]);
  assert.equal(p.recordingStart, '2026-12-10');
  assert.equal(p.lastDate, '2027-01-09');
  assert.deepEqual(p.recordingDays, ['2026-12-10', '2026-12-12', '2026-12-14']);
});

test('AC18.2: a lane-log day file unreadable for a reason other than absence exits 1, naming it', () => {
  const home = laneHomeWith({ lines: [runLine()] });
  fs.mkdirSync(path.join(logDir(home), '2026-12-11.jsonl'));
  const r = call(['--coverage', '--projects-dir', scratchDir('ct-lane-readout-')], { laneHome: home });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /cannot read .*2026-12-11\.jsonl \(EISDIR\)/);
});

test('AC18.4: --coverage with no recording day prints the no-recording line and exits 3', () => {
  const none = scratchDir('ct-lane-readout-');
  const holdingOnly = laneHomeWith({ lines: [runLine({ askedAt: at('2026-12-11'), mode: 'holding' })] });
  for (const laneHome of [none, holdingOnly]) {
    const r = call(['--coverage'], { laneHome });
    assert.equal(r.code, 3);
    assert.equal(r.stdout, "no recording yet: the lane's log has no recording day.\n");
  }
});

test('AC7 (no recording day): the verdict form prints the no-verdict line and exits 3', () => {
  const r = call([], { laneHome: scratchDir('ct-lane-readout-') });
  assert.equal(r.code, 3);
  assert.equal(r.stdout, 'no verdict: 0 of 7 recording days count.\n');
});

test('AC18.2: a lane log folder unreadable for a reason other than absence exits 1', () => {
  const home = laneHomeWith();
  const r = call(['--coverage'], {
    laneHome: home,
    readdir: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
  });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(logDir(home)));
  assert.ok(r.stderr.includes('EACCES'));
});

// --- transcript reader ---
const T0 = Date.parse('2026-12-10T10:00:30.000Z');
const iso = (ms) => new Date(ms).toISOString();
const use = (id, ms, extra = {}) => ({ type: 'assistant', timestamp: iso(ms), sessionId: 'sess-aaaaaaaa', cwd: '/w',
  message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'npm test' } }] }, ...extra });
const result = (id, ms, extra = {}) => ({ type: 'user', timestamp: iso(ms), sessionId: 'sess-aaaaaaaa',
  message: { content: [{ type: 'tool_result', tool_use_id: id }] }, ...extra });

function store(files) {
  const root = scratchDir('ct-lane-readout-');
  for (const [rel, lines] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof lines === 'string' ? lines : lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  }
  return root;
}
const fsDeps = (extra = {}) => ({ readdir: fs.readdirSync, readFile: fs.readFileSync, realpath: fs.realpathSync, stderr: () => {}, ...extra });

test('AC3.1: a call lasts from its tool_use timestamp to its tool_result timestamp and falls on the tool_use day', () => {
  const root = store({ 'p/s.jsonl': [use('a', Date.parse('2026-12-10T23:59:50.000Z')), result('a', Date.parse('2026-12-11T00:00:20.000Z'))] });
  const r = readTranscripts([root], fsDeps(), { explicit: true });
  assert.equal(r.ok, true);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].durMs, 30000);
  assert.equal(r.calls[0].day, '2026-12-10');
  assert.equal(r.calls[0].command, 'npm test');
  assert.equal(r.calls[0].cwd, '/w');
});

test('AC3.1: a tool_use id in two roots (a forked transcript) is counted once', () => {
  const lines = [use('a', T0), result('a', T0 + 5000)];
  const r = readTranscripts([store({ 'p/s.jsonl': lines }), store({ 'q/s2.jsonl': lines })], fsDeps(), { explicit: true });
  assert.equal(r.calls.length, 1);
  assert.equal([...r.minutes.values()].reduce((n, m) => n + m.tools, 0), 1);
});

test('AC12.2: every non-virtual tool_use counts as a step in its UTC minute and every file with a line in that minute as a busy actor', () => {
  const minute = Math.floor(T0 / 60000) * 60000;
  const root = store({
    'p/s.jsonl': [use('a', T0), use('b', T0 + 1000), result('a', T0 + 2000)],
    'p/s/subagents/agent-x.jsonl': [{ type: 'user', timestamp: iso(T0 + 3000), sessionId: 'sess-aaaaaaaa' }],
  });
  const r = readTranscripts([root], fsDeps(), { explicit: true });
  assert.equal(r.minutes.get(minute).tools, 2);
  assert.equal(r.minutes.get(minute).files.size, 2);
  assert.equal(r.minutes.size, 1);
});

test('virtual Bash lines (isVirtual: true) are not calls', () => {
  const root = store({ 'p/s.jsonl': [use('v', T0, { isVirtual: true }), result('v', T0, { isVirtual: true }), use('r', T0), result('r', T0 + 1000)] });
  const r = readTranscripts([root], fsDeps(), { explicit: true });
  assert.deepEqual(r.calls.map((c) => c.id), ['r']);
  assert.equal([...r.minutes.values()].reduce((n, m) => n + m.tools, 0), 1);
});

test('truncated line: a half-written last line and a non-JSON line are skipped and the rest of the file is read', () => {
  const root = store({ 'p/s.jsonl': ['not json', JSON.stringify(use('a', T0)), JSON.stringify(result('a', T0 + 1000)), '{"type":"assistant","times'] });
  const r = readTranscripts([root], fsDeps(), { explicit: true });
  assert.equal(r.ok, true);
  assert.equal(r.calls.length, 1);
});

test('no result: a tool_use with no tool_result is not a call', () => {
  const r = readTranscripts([store({ 'p/s.jsonl': [use('a', T0)] })], fsDeps(), { explicit: true });
  assert.deepEqual(r.calls, []);
});

test('session version: the first claude-tweaks/<x.y.z>/ path across a session\'s files, top-level first; a subagent file without one takes its session\'s', () => {
  const root = store({
    'p/s.jsonl': [{ type: 'user', timestamp: iso(T0), sessionId: 'S1', note: '/cache/claude-tweaks/6.1.0/bin/x' }, { type: 'user', timestamp: iso(T0), sessionId: 'S1', note: '/claude-tweaks/6.2.0/y' }],
    'p/s/subagents/agent-x.jsonl': [{ type: 'user', timestamp: iso(T0), sessionId: 'S1', note: '/claude-tweaks/5.0.0/z' }],
    'p/t/subagents/agent-y.jsonl': [{ type: 'user', timestamp: iso(T0), sessionId: 'S2' }],
    'p/t.jsonl': [{ type: 'user', timestamp: iso(T0), sessionId: 'S2' }],
    'p/u.jsonl': [{ type: 'user', timestamp: iso(T0), sessionId: 'S3' }],
  });
  const r = readTranscripts([root], fsDeps(), { explicit: true });
  assert.equal(r.sessions.get('S1').version, '6.1.0');
  assert.equal(r.sessions.get('S2').version, null);
  assert.equal(r.sessions.get('S3').version, null);
});

test('session name: the last customTitle, else the first 8 characters of the session id', () => {
  const root = store({
    'p/a.jsonl': [{ type: 'x', timestamp: iso(T0), sessionId: 'abcdefghijkl' }],
    'p/b.jsonl': [{ type: 'x', timestamp: iso(T0), sessionId: 'B2', customTitle: 'first' }, { type: 'x', timestamp: iso(T0), sessionId: 'B2', customTitle: 'last' }],
  });
  const r = readTranscripts([root], fsDeps(), { explicit: true });
  assert.equal(r.sessions.get('abcdefghijkl').name, 'abcdefgh');
  assert.equal(r.sessions.get('B2').name, 'last');
});

test('Data surface: a --projects-dir that does not exist is named on stderr and skipped; an absent default root is skipped silently', () => {
  const missing = path.join(scratchDir('ct-lane-readout-'), 'nope');
  const err = [];
  const r = readTranscripts([missing], fsDeps({ stderr: (t) => err.push(t) }), { explicit: true });
  assert.equal(r.ok, true);
  assert.equal(err.join(''), 'lane-readout: ' + missing + ' does not exist; nothing read from it.\n');
  const quiet = [];
  assert.equal(readTranscripts([missing], fsDeps({ stderr: (t) => quiet.push(t) }), { explicit: false }).ok, true);
  assert.deepEqual(quiet, []);
  const viaRun = call(['--coverage', '--projects-dir', missing], { laneHome: laneHomeWith({ lines: [runLine({ askedAt: at('2026-12-10') })] }) });
  assert.equal(viaRun.stderr, 'lane-readout: ' + missing + ' does not exist; nothing read from it.\n');
});

test('AC18.2: a transcript root unreadable for a reason other than absence exits 1', () => {
  const root = store({ 'p/s.jsonl': [] });
  const r = call(['--coverage', '--projects-dir', root], {
    laneHome: laneHomeWith({ lines: [runLine({ askedAt: at('2026-12-10') })] }),
    readdir: (d, o) => { if (d === fs.realpathSync(root)) throw Object.assign(new Error('denied'), { code: 'EACCES' }); return fs.readdirSync(d, o); },
  });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes('EACCES'));
});

test('defaultRoots: a stray file in the accounts directory is not a root and does not fail the read', () => {
  const home = scratchDir('ct-lane-readout-');
  fs.mkdirSync(path.join(home, '.claude-accounts', 'acc1'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-accounts', '.DS_Store'), 'x');
  const roots = defaultRoots({ env: {}, home, readdir: fs.readdirSync });
  assert.equal(roots.some((r) => r.includes('.DS_Store')), false);
  assert.equal(readTranscripts([path.join(home, '.claude-accounts', '.DS_Store', 'projects')], fsDeps(), { explicit: false }).ok, true);
});

test('defaultRoots: $CLAUDE_CONFIG_DIR/projects, ~/.claude/projects and every account\'s projects are all read, each once', () => {
  const home = fs.realpathSync(scratchDir('ct-lane-readout-'));
  const config = path.join(home, 'config');
  const t = (id) => [use(id, T0), result(id, T0 + 1000)];
  for (const [dir, id] of [[path.join(config, 'projects'), 'cfg'], [path.join(home, '.claude', 'projects'), 'own'], [path.join(home, '.claude-accounts', 'acc1', 'projects'), 'acc']]) {
    fs.mkdirSync(path.join(dir, 'slug'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'slug', id + '.jsonl'), t(id).map((l) => JSON.stringify(l)).join('\n') + '\n');
  }
  const roots = defaultRoots({ env: { CLAUDE_CONFIG_DIR: config }, home, readdir: fs.readdirSync });
  assert.deepEqual(roots, [path.join(config, 'projects'), path.join(home, '.claude', 'projects'), path.join(home, '.claude-accounts', 'acc1', 'projects')]);
  const reads = [];
  const readFile = (p, o) => { reads.push(p); return fs.readFileSync(p, o); };
  const r = readTranscripts(roots, fsDeps({ readFile }));
  assert.deepEqual(r.calls.map((c) => c.id).sort(), ['acc', 'cfg', 'own']);
  assert.equal(reads.length, 3);
  // CLAUDE_CONFIG_DIR naming ~/.claude: the same folder is read once
  const twice = [];
  const again = defaultRoots({ env: { CLAUDE_CONFIG_DIR: path.join(home, '.claude') }, home, readdir: fs.readdirSync });
  readTranscripts(again, fsDeps({ readFile: (p, o) => { twice.push(p); return fs.readFileSync(p, o); } }));
  assert.equal(twice.filter((p) => p.endsWith('own.jsonl')).length, 1);
});

test('symlinks: a symlinked project folder and a symlinked account folder are followed', () => {
  const real = store({ 's.jsonl': [use('a', T0), result('a', T0 + 1000)] });
  const root = scratchDir('ct-lane-readout-');
  fs.symlinkSync(real, path.join(root, 'linked-slug'), 'junction');
  assert.deepEqual(readTranscripts([root], fsDeps(), { explicit: true }).calls.map((c) => c.id), ['a']);
  const home = scratchDir('ct-lane-readout-');
  const account = scratchDir('ct-lane-readout-');
  fs.mkdirSync(path.join(home, '.claude-accounts'), { recursive: true });
  fs.symlinkSync(account, path.join(home, '.claude-accounts', 'linked'), 'junction');
  assert.ok(defaultRoots({ env: {}, home, readdir: fs.readdirSync }).includes(path.join(home, '.claude-accounts', 'linked', 'projects')));
});

test('transcript window: a file last written before from is not read; calls and minutes outside [from, to) are dropped', () => {
  const from = Date.parse('2026-12-10T00:00:00.000Z');
  const to = Date.parse('2026-12-12T00:00:00.000Z');
  const root = store({
    'p/old.jsonl': [use('old', from + 1000, { note: '/claude-tweaks/1.0.0/x' }), result('old', from + 40000)],
    'p/new.jsonl': [use('before', from - 60000), result('before', from - 1000), use('in', from + 5000), result('in', from + 6000),
      use('late', to - 1000, { sessionId: 'L' }), result('late', to + 1000, { sessionId: 'L' }), use('today', to + 5000), result('today', to + 6000)],
  });
  fs.utimesSync(path.join(root, 'p', 'old.jsonl'), (from - 1000) / 1000, (from - 1000) / 1000);
  fs.utimesSync(path.join(root, 'p', 'new.jsonl'), to / 1000, to / 1000);
  const r = readTranscripts([root], fsDeps(), { explicit: true, from, to });
  assert.deepEqual(r.calls.map((c) => c.id), ['in', 'late']);
  assert.equal(r.calls[1].durMs, 2000);
  assert.deepEqual([...r.minutes.keys()].sort((a, b) => a - b), [from, to - 60000]);
  assert.equal(r.sessions.get('sess-aaaaaaaa').version, null);
  assert.equal(readTranscripts([root], fsDeps(), { explicit: true }).calls.length, 5);
});

test('transcript window edges: a call at from is read and one at to is not; a file last written at from is read', () => {
  const from = Date.parse('2026-12-10T00:00:00.000Z');
  const to = Date.parse('2026-12-12T00:00:00.000Z');
  const root = store({
    'p/e.jsonl': [use('atFrom', from), result('atFrom', from + 40000), use('atTo', to), result('atTo', to + 40000)],
    'p/m.jsonl': [use('mtime', from + 1000, { sessionId: 'M' }), result('mtime', from + 2000, { sessionId: 'M' })],
  });
  fs.utimesSync(path.join(root, 'p', 'e.jsonl'), to / 1000, to / 1000);
  fs.utimesSync(path.join(root, 'p', 'm.jsonl'), from / 1000, from / 1000);
  assert.deepEqual(readTranscripts([root], fsDeps(), { explicit: true, from, to }).calls.map((c) => c.id).sort(), ['atFrom', 'mtime']);
});

test('session version: only the top-level file carries a version, and the subagent file\'s calls take it', () => {
  const root = store({
    'p/s.jsonl': [{ type: 'user', timestamp: iso(T0), sessionId: 'S1', note: '/cache/claude-tweaks/6.4.0/bin/x' }],
    'p/s/subagents/agent-x.jsonl': [use('sub', T0, { sessionId: 'S1' }), result('sub', T0 + 1000, { sessionId: 'S1' })],
  });
  const r = readTranscripts([root], fsDeps(), { explicit: true });
  assert.deepEqual(r.calls.map((c) => c.sessionId), ['S1']);
  assert.equal(r.sessions.get(r.calls[0].sessionId).version, '6.4.0');
});

// --- joining calls to the lane and placing each long call ---
const DAY = 86400000;
function repo() {
  const dir = fs.realpathSync(scratchDir('ct-lane-readout-'));
  initRepo(dir, { env: { ...cleanGitEnv(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  // the key is git's own common directory, read independently of the code under test
  const key = fixtureGit(['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
  return { dir, key, worktree: path.basename(dir) };
}
let seq = 0;
const mkCall = (r, extra = {}) => ({ id: 'c' + seq++, sessionId: 'S', cwd: r.dir, command: 'npm test', startMs: T0, endMs: T0 + 60000, durMs: 60000, day: '2026-12-10', ...extra });
const sessionsOf = (o = { S: '6.2.0' }) => new Map(Object.entries(o).map(([id, v]) => [id, { name: 'n-' + id, version: v }]));
const laneOf = (calls, lines, { sessions = sessionsOf(), rows = {} } = {}) => {
  const matches = L.matchRuns(calls, lines);
  return { matches, sessions, minVersion: L.lowestRunVersion(calls, matches, sessions), rowsFor: () => rows };
};
const lineFor = (r, extra = {}) => runLine({ askedAt: iso(T0), repositoryKey: r.key, worktree: r.worktree, commands: ['npm test'], ...extra });
const judged = (state, ms) => ({ state, judgedAt: iso(ms) });

test('AC3.1: a 29.9 s call adds nothing to long-call time and a 30 s call adds its whole duration', () => {
  const r = repo();
  const d = L.coverageDay([mkCall(r, { durMs: 29900 }), mkCall(r, { durMs: 30000 })], laneOf([], []));
  assert.equal(d.longMs, 30000);
  assert.equal(d.seenMs + d.olderMs + d.measuringMs, d.longMs);
});

test('AC4.1, AC4.5: (a) a matched run line without the measuring mark places the call as seen', () => {
  const r = repo();
  const c = mkCall(r);
  assert.equal(L.place(c, laneOf([c], [lineFor(r)])), 'seen');
});

test('AC4.2, AC4.6: (b) a matched run line with "measuring": true places it under commands still being measured', () => {
  const r = repo();
  const c = mkCall(r);
  assert.equal(L.place(c, laneOf([c], [lineFor(r, { measuring: true })])), 'measuring');
});

test('AC4.3, AC4.4, AC4.7: (c) a session on a version lower than the lowest version among sessions with a lane run line, or with no readable version, places it under sessions started before the build', () => {
  const r = repo();
  const owner = mkCall(r, { sessionId: 'A' });
  const low = mkCall(r, { sessionId: 'B', startMs: T0 + 60000 });
  const none = mkCall(r, { sessionId: 'C', startMs: T0 + 60000 });
  const same = mkCall(r, { sessionId: 'D', startMs: T0 + 60000 });
  const lane = laneOf([owner, low, none, same], [lineFor(r)], { sessions: sessionsOf({ A: '6.10.0', B: '6.9.9', C: null, D: '6.10.0' }) });
  assert.equal(lane.minVersion, '6.10.0');
  assert.equal(L.place(low, lane), 'older');
  assert.equal(L.place(none, lane), 'older');
  assert.equal(L.place(same, lane), 'measuring');
  const d = L.coverageDay([owner, low, none, same], lane);
  assert.deepEqual(d.olderSessions, [{ name: 'n-B', ms: 60000 }, { name: 'n-C', ms: 60000 }]);
  // no session owns a matched run line: only an unreadable version is older
  const bare = laneOf([low, none], [], { sessions: sessionsOf({ B: '1.0.0', C: null }) });
  assert.equal(bare.minVersion, null);
  assert.equal(L.place(low, bare), 'measuring');
  assert.equal(L.place(none, bare), 'older');
});

test('AC4.8: (d) every command judged before the tool_use timestamp places it as seen; one judged a second after does not', () => {
  const r = repo();
  const c = mkCall(r, { command: 'npm test && npm run lint' });
  const names = L.callContext(c).names;
  assert.equal(names.length, 2);
  const before = Object.fromEntries(names.map((n) => [n, judged('heavy', T0 - 1000)]));
  assert.equal(L.place(c, laneOf([c], [], { rows: before })), 'seen');
  const after = { ...before, [names[1]]: judged('heavy', T0 + 1000) };
  assert.equal(L.place(c, laneOf([c], [], { rows: after })), 'measuring');
});

test('AC4.9: (e) a nominated, measuring or unknown command places it under commands still being measured', () => {
  const r = repo();
  const c = mkCall(r);
  const name = L.callContext(c).names[0];
  for (const state of ['nominated', 'measuring', 'unknown']) {
    assert.equal(L.place(c, laneOf([c], [], { rows: { [name]: { state, nominatedAt: iso(T0 - DAY), judgedAt: iso(T0 - DAY) } } })), 'measuring', state);
  }
  assert.equal(L.place(c, laneOf([c], [], { rows: {} })), 'measuring');
  assert.ok(L.coverageDay([c], laneOf([c], [], { rows: {} })).measuringNames.has(name));
});

test('AC4.10: a not-heavy judgement counts only within 7 days before the call; a heavy one has no age limit', () => {
  const t = T0;
  assert.equal(L.isJudged(judged('not-heavy', t - 7 * DAY), t), true);
  assert.equal(L.isJudged(judged('not-heavy', t - 7 * DAY - 1), t), false);
  assert.equal(L.isJudged(judged('heavy', t - 30 * DAY), t), true);
  assert.equal(L.isJudged(judged('heavy', t), t), true);
  assert.equal(L.isJudged(judged('heavy', t + 1), t), false);
});

test('AC4.5: rules apply in order a, b, c, d, e — a matched run line wins over an older session', () => {
  const r = repo();
  const c = mkCall(r, { sessionId: 'X' });
  const lane = laneOf([c], [lineFor(r)], { sessions: sessionsOf({ X: null }) });
  assert.equal(L.place(c, lane), 'seen');
});

test('match: within 2 s and same repositoryKey and worktree; equal command names win over nearer askedAt; each run line matches one call', () => {
  const r = repo();
  const c = mkCall(r);
  assert.equal(L.matchRuns([c], [lineFor(r, { askedAt: iso(T0 + 2000) })]).size, 1);
  assert.equal(L.matchRuns([c], [lineFor(r, { askedAt: iso(T0 + 2001) })]).size, 0);
  assert.equal(L.matchRuns([c], [lineFor(r, { askedAt: iso(T0 - 2000) })]).size, 1);
  assert.equal(L.matchRuns([c], [lineFor(r, { askedAt: iso(T0 - 2001) })]).size, 0);
  assert.equal(L.matchRuns([c], [lineFor(r, { repositoryKey: '/other/.git' })]).size, 0);
  assert.equal(L.matchRuns([c], [lineFor(r, { worktree: 'other' })]).size, 0);
  const near = lineFor(r, { askedAt: iso(T0 + 100), commands: ['npm run lint'] });
  const named = lineFor(r, { askedAt: iso(T0 + 1500), commands: [{ name: L.callContext(c).names[0], cpuMs: 1 }] });
  assert.equal(L.matchRuns([c], [near, named]).get(c.id), named);
  const c2 = mkCall(r, { startMs: T0 + 10 });
  const m = L.matchRuns([c, c2], [lineFor(r)]);
  assert.equal(m.size, 1);
  assert.ok(m.has(c.id));
});

test('reaped worktree: a call whose cwd is gone takes its repository from the nearest existing ancestor and is judged against that table', () => {
  const r = repo();
  const c = mkCall(r, { cwd: path.join(r.dir, 'gone', 'deeper') });
  const ctx = L.callContext(c);
  assert.deepEqual(ctx.repo, { key: r.key, worktree: null });
  const keys = [];
  const lane = { ...laneOf([c], []), rowsFor: (k) => { keys.push(k); return { [ctx.names[0]]: judged('heavy', T0 - 1) }; } };
  assert.equal(L.place(c, lane), 'seen');
  assert.deepEqual(keys, [r.key]);
  assert.equal(L.matchRuns([c], [lineFor(r, { worktree: 'anything' })]).size, 1);
});

test('bad table: an unparseable table or v: 2 reads as no rows', () => {
  const rows = { 'npm test': judged('heavy', T0) };
  const home = laneHomeWith({ tables: { '/a/.git': { v: 1, rows }, '/b/.git': { v: 2, rows } } });
  fs.writeFileSync(tableFile(home, '/c/.git'), '{not json');
  const rowsFor = L.tableRows(home);
  assert.deepEqual(rowsFor('/a/.git'), rows);
  assert.deepEqual(rowsFor('/b/.git'), {});
  assert.deepEqual(rowsFor('/c/.git'), {});
  assert.deepEqual(rowsFor('/missing/.git'), {});
});

test('AC5.1: a day counts at seen exactly 90% of long-call time and not at 89.99%', () => {
  const r = repo();
  const seenLane = (calls, lines) => laneOf(calls, lines);
  const s1 = mkCall(r, { durMs: 900000 });
  const m1 = mkCall(r, { durMs: 100000, startMs: T0 + 60000 });
  const d1 = L.coverageDay([s1, m1], seenLane([s1, m1], [lineFor(r)]));
  assert.equal(d1.seenMs, 900000);
  assert.equal(d1.counts, true);
  const s2 = mkCall(r, { durMs: 899900 });
  const m2 = mkCall(r, { durMs: 100100, startMs: T0 + 60000 });
  const d2 = L.coverageDay([s2, m2], seenLane([s2, m2], [lineFor(r)]));
  assert.equal(d2.seenMs + d2.measuringMs + d2.olderMs, d2.longMs);
  assert.equal(d2.counts, false);
  assert.equal(L.coverageDay([], laneOf([], [])).counts, false);
});

// --- the coverage report (Task 4) ---
const dayMs = (day) => Date.parse(day + 'T10:00:00.000Z');
const PH_START = '2026-12-10';
// One long call on a day: seen when a run line sits at its start, else unmatched (measuring or older by session).
function dayCall(r, day, durMs, { seen = false, sessionId = 'S', command = 'npm test' } = {}) {
  const startMs = dayMs(day) + (seen ? 0 : 5000 + seq * 7000);
  return { c: mkCall(r, { day, startMs, endMs: startMs + durMs, durMs, sessionId, command }), line: seen ? lineFor(r, { askedAt: iso(startMs) }) : null };
}
function coverage(r, specs, { sessions, today = '2026-12-20', extraLines = [] } = {}) {
  const made = specs.map((s) => dayCall(r, ...s));
  const calls = made.map((m) => m.c);
  const lines = [...made.filter((m) => m.line).map((m) => m.line), ...extraLines];
  const lane = { ...laneOf(calls, lines, sessions ? { sessions } : {}), phases: L.phases(lines) };
  return { calls, lines, lane, counted: L.countDays(lane, calls, today) };
}
const render = (cov, shown) => L.renderCoverage({ shown: shown || [...cov.counted.perDay.keys()], perDay: cov.counted.perDay, minVersion: cov.lane.minVersion,
  ph: cov.lane.phases, recordingCounted: cov.counted.recordingCounted, holdingCounted: cov.counted.holdingCounted,
  replay: L.replayDay(cov.lines, cov.counted.recordingCounted) });
const HDR = 'day         long-call time  seen by the lane  counts';
const sevenDays = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'];

test('AC5.2, AC5.3: rows run from recording start to yesterday in the storyboard columns; an empty day prints 0.0 h, — and no', () => {
  const r = repo();
  const cov = coverage(r, [['2026-12-10', 3600000, { seen: true }], ['2026-12-11', 3600000, { seen: true }], ['2026-12-11', 3600000]], { today: '2026-12-13' });
  const out = render(cov);
  assert.equal(out[0], HDR);
  assert.equal(out[1], '2026-12-10           1.0 h              100%  yes');
  assert.equal(out[2], '2026-12-11           2.0 h               50%  no');
  assert.equal(out[3], '2026-12-12           0.0 h                 —  no');
  assert.equal(out.filter((l) => /^2026-/.test(l)).length, 3);
});

test('AC5.2: --day prints that one day only (through run)', () => {
  const r = repo();
  const lines = [runLine({ askedAt: iso(dayMs('2026-12-10')), repositoryKey: r.key, worktree: r.worktree }), runLine({ askedAt: iso(dayMs('2026-12-11')), repositoryKey: r.key, worktree: r.worktree })];
  const home = laneHomeWith({ lines });
  const proj = path.join(scratchDir('ct-lane-readout-'), 'p');
  fs.mkdirSync(path.join(proj, 'slug'), { recursive: true });
  const ms = dayMs('2026-12-11');
  const base = { sessionId: 'sess-1', cwd: r.dir };
  fs.writeFileSync(path.join(proj, 'slug', 'sess-1.jsonl'), [
    { ...base, timestamp: iso(ms), message: { content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'npm test' } }] } },
    { ...base, timestamp: iso(ms + 60000), message: { content: [{ type: 'tool_result', tool_use_id: 'u1' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  fs.utimesSync(path.join(proj, 'slug', 'sess-1.jsonl'), NOW / 1000, NOW / 1000);
  const all = call(['--coverage', '--projects-dir', proj], { laneHome: home });
  assert.equal(all.code, 0);
  assert.match(all.stdout, /^2026-12-10 /m);
  assert.match(all.stdout, /^2026-12-11 +0\.0 h +100%  yes$/m);
  const one = call(['--coverage', '--day', '2026-12-11', '--projects-dir', proj], { laneHome: home });
  assert.equal(one.code, 0);
  assert.doesNotMatch(one.stdout, /^2026-12-10 /m);
  assert.match(one.stdout, /^2026-12-11 /m);
  assert.equal(one.stderr, '');
  for (const day of ['2026-12-09', '2026-12-20']) {
    const out = call(['--coverage', '--day', day, '--projects-dir', proj], { laneHome: home });
    assert.equal(out.code, 0);
    assert.equal(out.stderr, `lane-readout: ${day} is outside recording start (2026-12-10) to yesterday; no row.\n`);
    assert.doesNotMatch(out.stdout, /^2026-12-/m);
  }
});

test('no recording day: neither form reads a transcript', () => {
  const touched = [];
  const spy = { realpath: (p) => { touched.push(p); return fs.realpathSync(p); }, readFile: (p, o) => { touched.push(p); return fs.readFileSync(p, o); } };
  const proj = store({ 'p/s.jsonl': [use('a', T0), result('a', T0 + 40000)] });
  for (const argv of [['--coverage'], []]) {
    const r = call([...argv, '--projects-dir', proj], { laneHome: laneHomeWith({ lines: [runLine({ askedAt: at('2026-12-11'), mode: 'holding' })] }), ...spy });
    assert.equal(r.code, 3);
  }
  // the lane's own day files are read; nothing under the transcript root is
  assert.deepEqual(touched.filter((p) => !path.relative(proj, p).startsWith('..')), []);
});

test('AC5.2: the seen share is rounded down, so 89.9% prints 89%', () => {
  const r = repo();
  const out = render(coverage(r, [['2026-12-10', 899000, { seen: true }], ['2026-12-10', 101000]], { today: '2026-12-11' }));
  assert.match(out[1], /89%  no$/);
});

test('AC5.4-AC5.7, AC5.9: the not-seen line names older sessions by most not-seen time with version, counts distinct sessions and names, and the parts add up exactly', () => {
  const r = repo();
  const sessions = sessionsOf({ S: '6.191.0', A: '6.1.0', B: '6.1.0', C: null });
  const cov = coverage(r, [
    ['2026-12-10', 600000, { seen: true }], ['2026-12-10', 120000, { sessionId: 'A' }], ['2026-12-10', 60000, { sessionId: 'B' }],
    ['2026-12-10', 180000, { sessionId: 'C' }], ['2026-12-10', 60000, { command: 'npm run lint' }], ['2026-12-10', 60000, { command: 'npm run build' }],
  ], { sessions, today: '2026-12-11' });
  const d = cov.counted.perDay.get('2026-12-10');
  assert.equal(d.seenMs + d.olderMs + d.measuringMs, d.longMs);
  assert.equal(d.longMs, 1080000);
  const out = render(cov);
  const names = L.callContext(cov.calls[4]).names.concat(L.callContext(cov.calls[5]).names);
  assert.equal(out[2], `not seen on 12-10: 33.3% in 3 sessions started before the build (6.191.0): n-C, n-A, n-B · 11.1% in commands still being measured (${new Set(names).size} names)`);
});

test('carry-over: two sessions sharing a customTitle stay two sessions, and sessions sort by not-seen time then name', () => {
  const r = repo();
  const sessions = new Map([['S', { name: 'own', version: '6.5.0' }], ['A', { name: 'twin', version: '6.1.0' }], ['B', { name: 'twin', version: '6.1.0' }], ['C', { name: 'aaa', version: '6.1.0' }], ['D', { name: 'zzz', version: '6.1.0' }]]);
  const cov = coverage(r, [['2026-12-10', 60000, { seen: true }], ['2026-12-10', 60000, { sessionId: 'A' }], ['2026-12-10', 60000, { sessionId: 'B' }],
    ['2026-12-10', 90000, { sessionId: 'D' }], ['2026-12-10', 60000, { sessionId: 'C' }]], { sessions, today: '2026-12-11' });
  const d = cov.counted.perDay.get('2026-12-10');
  assert.deepEqual(d.olderSessions, [{ name: 'zzz', ms: 90000 }, { name: 'aaa', ms: 60000 }, { name: 'twin', ms: 60000 }, { name: 'twin', ms: 60000 }]);
  assert.match(render(cov)[2], /in 4 sessions started before the build \(6\.5\.0\): zzz, aaa, twin, twin/);
});

test('AC4.3 carry-over: the lowest version is taken over every call, not one day\'s', () => {
  const r = repo();
  const sessions = sessionsOf({ S: '6.9.0', T: '6.2.0' });
  const cov = coverage(r, [['2026-12-10', 60000, { seen: true, sessionId: 'T' }], ['2026-12-11', 60000, { seen: true }], ['2026-12-11', 60000, { sessionId: 'T' }]], { sessions, today: '2026-12-12' });
  assert.equal(cov.lane.minVersion, '6.2.0');
  assert.equal(cov.counted.perDay.get('2026-12-11').olderMs, 0);
});

test('AC5.8: a 0.0% part is left out, and with both left out the line reads "nothing"', () => {
  const r = repo();
  const onlyMeasuring = render(coverage(r, [['2026-12-10', 900000, { seen: true }], ['2026-12-10', 60000]], { today: '2026-12-11' }));
  assert.equal(onlyMeasuring[2], 'not seen on 12-10: 6.3% in commands still being measured (1 names)');
  const none = render(coverage(r, [['2026-12-10', 900000, { seen: true }]], { today: '2026-12-11' }));
  assert.equal(none[2], 'not seen on 12-10: nothing');
});

test('AC6.1: a partial today at 100% seen is neither a row nor a counted day', () => {
  const r = repo();
  const cov = coverage(r, [['2026-12-10', 60000, { seen: true }], ['2026-12-11', 60000, { seen: true }]], { today: '2026-12-11' });
  assert.deepEqual([...cov.counted.perDay.keys()], ['2026-12-10']);
  assert.deepEqual(cov.counted.recordingCounted, ['2026-12-10']);
});

test('AC6.1, AC6.4: fewer than 7 counted recording days ends with the replay-wait line', () => {
  const r = repo();
  const out = render(coverage(r, [['2026-12-10', 60000, { seen: true }], ['2026-12-11', 60000, { seen: true }]], { today: '2026-12-13' }));
  assert.equal(out[out.length - 1], 'recording days counted: 2 of 7. Next: the replay, when 7 days count. Decide by 2027-01-09 at the latest.');
});

test('AC17.1: 6 counted recording days print the replay-wait line; a 7th prints the replay command with the heaviest day (earliest on a tie)', () => {
  const r = repo();
  const specs = sevenDays.map((d) => [d, 60000, { seen: true }]);
  const six = render(coverage(r, specs.slice(0, 6), { today: '2026-12-20' }));
  assert.equal(six[six.length - 1], 'recording days counted: 6 of 7. Next: the replay, when 7 days count. Decide by 2027-01-09 at the latest.');
  const cov = coverage(r, specs, { today: '2026-12-20' });
  const heavy = cov.lines.map((l) => (l.askedAt.startsWith('2026-12-12') ? { ...l, weight: 5 } : l));
  const seven = L.renderCoverage({ shown: [...cov.counted.perDay.keys()], perDay: cov.counted.perDay, minVersion: cov.lane.minVersion, ph: cov.lane.phases,
    recordingCounted: cov.counted.recordingCounted, holdingCounted: [], replay: L.replayDay(heavy, cov.counted.recordingCounted) });
  assert.equal(seven[seven.length - 1], 'recording days counted: 7 of 7. Next: the replay: node tools/lane-replay.js --day 2026-12-12 --pass today Decide by 2027-01-09 at the latest.');
  assert.equal(L.replayDay(cov.lines, cov.counted.recordingCounted), '2026-12-10');
  assert.equal(L.replayDay(cov.lines.map((l) => ({ ...l, measuring: true })), cov.counted.recordingCounted), '2026-12-10');
  assert.equal(L.replayDay(cov.lines, []), null);
});

test('AC6.3, AC6.4: once a holding day exists the line counts holding days and names the readout', () => {
  const r = repo();
  const hold = runLine({ askedAt: iso(dayMs('2026-12-11')), mode: 'holding', repositoryKey: r.key, worktree: r.worktree });
  const cov = coverage(r, [['2026-12-10', 60000, { seen: true }], ['2026-12-11', 60000, { seen: true }]], { today: '2026-12-13' });
  const lines = [cov.lines[0], hold];
  const lane = { ...laneOf(cov.calls, lines), phases: L.phases(lines) };
  const counted = L.countDays(lane, cov.calls, '2026-12-13');
  assert.deepEqual(counted.holdingCounted, ['2026-12-11']);
  const out = L.renderCoverage({ shown: [...counted.perDay.keys()], perDay: counted.perDay, minVersion: lane.minVersion, ph: lane.phases, recordingCounted: counted.recordingCounted, holdingCounted: counted.holdingCounted, replay: null });
  assert.equal(out[out.length - 1], 'holding days counted: 1 of 7. Next: the readout, when 7 holding days count. Decide by 2027-01-09 at the latest.');
});

// --- the verdict (Task 5) ---
const REC_DAYS = sevenDays;
const HOLD_DAYS = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];
const countedOf = (rec = REC_DAYS, hold = HOLD_DAYS) => ({ recordingCounted: rec, holdingCounted: hold, perDay: new Map() });
// n run lines asked at the same instant on a day, each waiting waitedMs and running wallMs.
const burst = (day, n, { mode = 'recording', waitedMs = 0, wallMs = 60000, offsetMs = 0, ...extra } = {}) =>
  Array.from({ length: n }, () => runLine({ askedAt: iso(dayMs(day) + offsetMs), mode, waitedMs, wallMs, ...extra }));
const verdictOf = (runLines, opts = {}) => L.verdictForm({ runLines, counted: countedOf(), ...opts });
const bothPhases = (rec = {}, hold = {}) => [...burst(REC_DAYS[0], 10, rec), ...burst(HOLD_DAYS[0], 10, { mode: 'holding', ...hold })];

test('AC7.1, AC7.3: fewer than 7 counted recording days prints "no verdict: <n> of 7 recording days count." and exits 3', () => {
  const v = L.verdictForm({ runLines: bothPhases(), counted: countedOf(REC_DAYS.slice(0, 4)) });
  assert.deepEqual(v, { code: 3, out: ['no verdict: 4 of 7 recording days count.'] });
});

test('AC7.2, AC7.3: 7 recording and fewer than 7 counted holding days prints "no verdict: <n> of 7 holding days count." and exits 3', () => {
  const v = L.verdictForm({ runLines: bothPhases(), counted: countedOf(REC_DAYS, HOLD_DAYS.slice(0, 6)) });
  assert.deepEqual(v, { code: 3, out: ['no verdict: 6 of 7 holding days count.'] });
});

test('AC7.4: no qualifying window in a phase prints "no verdict: no 5-minute window with 10 or more runs in flight in the <phase> phase." and exits 3', () => {
  const recOnly = [...burst(REC_DAYS[0], 10), ...burst(HOLD_DAYS[0], 9, { mode: 'holding' })];
  assert.deepEqual(verdictOf(recOnly), { code: 3, out: ['no verdict: no 5-minute window with 10 or more runs in flight in the holding phase.'] });
  const holdOnly = [...burst(REC_DAYS[0], 9), ...burst(HOLD_DAYS[0], 10, { mode: 'holding' })];
  assert.deepEqual(verdictOf(holdOnly), { code: 3, out: ['no verdict: no 5-minute window with 10 or more runs in flight in the recording phase.'] });
});

test('AC8.1, AC8.2: time to verdict is waitedMs + wallMs and the in-flight interval is [askedAt + waitedMs, askedAt + waitedMs + wallMs]', () => {
  const f = L.firstCondition({ recording: burst(REC_DAYS[0], 10, { waitedMs: 4000, wallMs: 80000 }), holding: [] });
  assert.equal(f.recordingMs, 84000);
  // Nine lines asked at 0 that end at 60 s, one asked at 0 that waits 61 s: never ten in flight at once.
  const lines = [...burst(REC_DAYS[0], 9), ...burst(REC_DAYS[0], 1, { waitedMs: 61000, wallMs: 1000 })];
  assert.equal(L.firstCondition({ recording: lines, holding: [] }).qualifying.recording, 0);
  // Waiting exactly to the others' end touches the closed interval: ten in flight.
  const touching = [...burst(REC_DAYS[0], 9), ...burst(REC_DAYS[0], 1, { waitedMs: 60000, wallMs: 1000 })];
  assert.equal(L.firstCondition({ recording: touching, holding: [] }).qualifying.recording, 1);
});

test('AC8.3: a window qualifies when at one instant 10 intervals overlap; 10 intervals that never overlap all at once do not qualify it', () => {
  const staggered = Array.from({ length: 10 }, (_, i) => runLine({ askedAt: iso(dayMs(REC_DAYS[0]) + i * 20000), wallMs: 10000 }));
  assert.equal(L.firstCondition({ recording: staggered, holding: [] }).qualifying.recording, 0);
  assert.equal(L.firstCondition({ recording: burst(REC_DAYS[0], 10), holding: [] }).qualifying.recording, 1);
});

test('AC8.5: an interval straddling a window edge counts only at the instants it covers inside the window', () => {
  const w = dayMs(REC_DAYS[0]) - 10 * 60000; // 09:50, a window edge
  // Nine long runs asked in the window before, running across the edge; one asked 10 s into the next window.
  const straddle = Array.from({ length: 9 }, () => runLine({ askedAt: iso(w - 60000), wallMs: 120000 }));
  const inside = runLine({ askedAt: iso(w + 10000), wallMs: 30000 });
  const f = L.firstCondition({ recording: [...straddle, inside], holding: [] });
  assert.equal(f.qualifying.recording, 1);
  assert.equal(f.recordingMs, 30000); // only the line asked in the qualifying window
  // The same ten with the inside one asked after the long ones ended: no instant holds ten.
  const late = runLine({ askedAt: iso(w + 61000), wallMs: 30000 });
  assert.equal(L.firstCondition({ recording: [...straddle, late], holding: [] }).qualifying.recording, 0);
});

test('AC8.4: intervals are counted per run line, never per command, and only within one phase', () => {
  const fat = burst(REC_DAYS[0], 5, { commands: ['a', 'b'], perCommand: [{ name: 'a', cpuMs: 1 }, { name: 'b', cpuMs: 1 }] });
  assert.equal(L.firstCondition({ recording: fat, holding: [] }).qualifying.recording, 0);
  const sameInstant = [...burst(REC_DAYS[0], 5), ...burst(REC_DAYS[0], 5, { mode: 'holding' })];
  const f = L.firstCondition({ recording: sameInstant.slice(0, 5), holding: sameInstant.slice(5) });
  assert.deepEqual(f.qualifying, { recording: 0, holding: 0 });
});

test('AC8.6: a run line belongs to the window holding its askedAt', () => {
  const w = dayMs(REC_DAYS[0]) - 10 * 60000;
  const ten = Array.from({ length: 10 }, () => runLine({ askedAt: iso(w + 1000), wallMs: 60000 }));
  // Eleven lines asked a second before the window, in flight only inside it: they lift its peak but sit in the
  // window before (which never holds ten in flight), so their time to verdict is not pooled.
  const before = Array.from({ length: 11 }, () => runLine({ askedAt: iso(w - 1000), waitedMs: 2000, wallMs: 200000 }));
  const f = L.firstCondition({ recording: [...ten, ...before], holding: [] });
  assert.equal(f.qualifying.recording, 1);
  assert.equal(f.recordingMs, 60000);
});

test('AC8.7: only ended done lines without the measuring mark enter the figures', () => {
  const lines = [runLine({ askedAt: at(REC_DAYS[0]) }), runLine({ askedAt: at(REC_DAYS[0]), ended: 'watcher-gone' }),
    runLine({ askedAt: at(REC_DAYS[0]), measuring: true }), runLine({ askedAt: at('2026-12-17') })];
  assert.equal(L.doneLines(lines, REC_DAYS).length, 2);
  assert.deepEqual(L.heavyLines(lines, REC_DAYS), [lines[0]]);
  const slow = { ended: 'not-started', wallMs: 900000 };
  const v = verdictOf([...bothPhases(), ...burst(REC_DAYS[0], 5, slow), ...burst(REC_DAYS[0], 5, { measuring: true, wallMs: 900000 })]);
  assert.match(v.out.join('\n'), /in flight\s+60 s\s+60 s/);
  assert.match(v.out[1], /^recording\s+7\s+10\s/);
});

test('AC8.8: the pooled median leaves out run lines holding a cost-changed command', () => {
  const ten = burst(REC_DAYS[0], 10, { wallMs: 60000 });
  const changed = burst(REC_DAYS[0], 3, { wallMs: 900000, commands: ['npm test', 'slow'] });
  const f = L.firstCondition({ recording: [...ten, ...changed], holding: [], excluded: new Set(['slow']) });
  assert.equal(f.recordingMs, 60000);
  assert.equal(L.firstCondition({ recording: [...ten, ...changed], holding: [] }).recordingMs, 60000); // 3 of 13: not enough to move it
  const mostlyChanged = [...burst(REC_DAYS[0], 4), ...burst(REC_DAYS[0], 6, { wallMs: 900000, commands: ['slow'] })];
  assert.equal(L.firstCondition({ recording: mostlyChanged, holding: [] }).recordingMs, 900000);
  assert.equal(L.firstCondition({ recording: mostlyChanged, holding: [], excluded: new Set(['slow']) }).recordingMs, 60000);
});

test('AC8.9: the row prints both medians in seconds and "lower: yes" only when holding is strictly lower', () => {
  const v = verdictOf(bothPhases({ waitedMs: 4000, wallMs: 80000 }, { waitedMs: 2000, wallMs: 50000 }));
  assert.equal(v.code, 0);
  assert.match(v.out.join('\n'), /median time to verdict, 5-min windows with 10\+ runs in flight\s+84 s\s+52 s\s+lower: yes/);
  const eq = verdictOf(bothPhases());
  assert.match(eq.out.join('\n'), /in flight\s+60 s\s+60 s\s+lower: no/);
});

test('AC9.1, AC9.2: subagent calls over 5 min per 100 heavy runs, to one decimal, and "not higher: yes" when holding is at most recording', () => {
  const rec = [...burst(REC_DAYS[0], 10), ...burst(REC_DAYS[1], 1, { asker: 'subagent', wallMs: 300001 }), ...burst(REC_DAYS[1], 1, { asker: 'subagent', wallMs: 300000 }),
    ...burst(REC_DAYS[1], 1, { asker: 'main', wallMs: 900000 })];
  const hold = [...burst(HOLD_DAYS[0], 10, { mode: 'holding' }), ...burst(HOLD_DAYS[1], 2, { mode: 'holding', asker: 'subagent', wallMs: 300000 })];
  const s = L.secondCondition({ recording: rec, holding: hold });
  assert.deepEqual(s.recording, { over: 1, heavy: 13, per100: 100 / 13 });
  assert.deepEqual(s.holding, { over: 0, heavy: 12, per100: 0 });
  assert.equal(s.notHigher, true);
  const v = verdictOf([...rec, ...hold]);
  assert.match(v.out.join('\n'), /subagent calls over 5 min, per 100 heavy runs\s+7\.7\s+0\.0\s+not higher: yes/);
  assert.equal(L.secondCondition({ recording: hold, holding: rec }).notHigher, false);
  assert.equal(L.secondCondition({ recording: rec, holding: rec }).notHigher, true);
});

test('AC10.1, AC10.2: windows grouped by heavy runs asked (under 20, 20 to 39, 40 and over) print "under 20     recording <s> s   holding <s> s"', () => {
  const lines = [...burst(REC_DAYS[0], 19, { wallMs: 14000 }), ...burst(REC_DAYS[1], 20, { wallMs: 46000 }), ...burst(REC_DAYS[2], 39, { wallMs: 47000 }),
    ...burst(REC_DAYS[3], 40, { wallMs: 97000 })];
  assert.deepEqual(L.demandGroups(lines), [{ label: 'under 20', ms: 14000 }, { label: '20 to 39', ms: 47000 }, { label: '40 and over', ms: 97000 }]);
  const v = verdictOf([...lines, ...burst(HOLD_DAYS[0], 10, { mode: 'holding', wallMs: 14000 })]);
  const at = v.out.indexOf('at equal demand (heavy runs asked for per 5 minutes)');
  assert.deepEqual(v.out.slice(at + 1, at + 4), ['  under 20     recording 14 s   holding 14 s', '  20 to 39     recording 47 s   holding —',
    '  40 and over  recording 97 s   holding —']);
});

test('AC10.3, AC10.4: --by-command adds per-command medians per phase; neither table changes the verdict', () => {
  const lines = [...burst(REC_DAYS[0], 10, { commands: ['npm test'] }), ...burst(REC_DAYS[0], 3, { commands: ['npm run lint'], wallMs: 20000 }),
    ...burst(HOLD_DAYS[0], 10, { mode: 'holding', wallMs: 30000 })];
  assert.deepEqual([...L.byCommand(lines.slice(0, 13))], [['npm run lint', 20000], ['npm test', 60000]]);
  const plain = verdictOf(lines);
  const withCmd = verdictOf(lines, { byCommand: true });
  assert.equal(plain.out.includes('per command (median time to verdict)'), false);
  const i = withCmd.out.indexOf('per command (median time to verdict)');
  assert.deepEqual(withCmd.out.slice(i + 1, i + 3), ['  npm run lint   recording 20 s   holding —', '  npm test       recording 60 s   holding 30 s']);
  assert.equal(withCmd.out[withCmd.out.length - 1], plain.out[plain.out.length - 1]);
  assert.equal(withCmd.code, plain.code);
});

const cpuLines = (day, mode, cpus, name = 'npm test') => cpus.map((cpuMs) => runLine({ askedAt: at(day), mode, perCommand: [{ name, cpuMs }] }));

test('AC11.1: a command whose holding median cpuMs differs from its recording median by more than 20% is listed under "releases that changed run cost between the phases:"; exactly 20% is not', () => {
  const rec = cpuLines(REC_DAYS[0], 'recording', [1000, 1000, 1000]);
  assert.deepEqual(L.costChanges(rec, cpuLines(HOLD_DAYS[0], 'holding', [1201, 1201, 1201])), [{ name: 'npm test', recordingMs: 1000, holdingMs: 1201 }]);
  assert.deepEqual(L.costChanges(rec, cpuLines(HOLD_DAYS[0], 'holding', [1200, 1200, 1200])), []);
  assert.deepEqual(L.costChanges(rec, cpuLines(HOLD_DAYS[0], 'holding', [799, 799, 799])).length, 1);
  // Measuring lines are kept for the cost comparison (doneLines).
  const builds = cpuLines(REC_DAYS[0], 'recording', [1000, 1000, 1000], 'build');
  const measured = cpuLines(HOLD_DAYS[0], 'holding', [2000, 2000, 2000], 'build').map((l) => ({ ...l, measuring: true }));
  const v = verdictOf([...bothPhases(), ...builds, ...measured]);
  assert.ok(v.out.includes('releases that changed run cost between the phases: build (recording 1,000 ms, holding 2,000 ms)'), v.out.join('\n'));
});

test('AC11.1: a command with fewer than 3 figures in a phase is not compared and stays in the pooled figure; an empty list prints "none"', () => {
  const rec = cpuLines(REC_DAYS[0], 'recording', [1000, 1000, 1000]);
  assert.deepEqual(L.costChanges(rec, cpuLines(HOLD_DAYS[0], 'holding', [5000, 5000])), []);
  assert.deepEqual(L.costChanges(rec, cpuLines(HOLD_DAYS[0], 'holding', [5000, 5000, 5000], 'other')), []);
  assert.deepEqual(L.costChanges(rec, [...cpuLines(HOLD_DAYS[0], 'holding', [5000, 5000]), runLine({ perCommand: [{ name: 'npm test', cpuMs: 'x' }] })]), []);
  const v = verdictOf(bothPhases());
  assert.ok(v.out.includes('releases that changed run cost between the phases: none'));
});

const KEEP = 'verdict: holding is faster above the knee and no more subagent calls crossed 5 minutes. This script changes nothing. Holding stays on here; which mode the plugin ships with is a later record.';

test('AC15.1: both conditions met prints the keep line and exits 0', () => {
  const v = verdictOf(bothPhases({ wallMs: 80000 }, { wallMs: 50000 }));
  assert.equal(v.code, 0);
  assert.equal(v.out[v.out.length - 1], KEEP);
  assert.deepEqual(v.out.slice(0, 3), ['phase       counted days  heavy runs  seen by the lane', 'recording              7          10                 —',
    'holding                7          10                 —']);
  assert.equal(v.out[4], "the verdict's two conditions                                  recording   holding");
  const rel = v.out.findIndex((l) => l.startsWith('releases that'));
  assert.equal(v.out[rel - 2].startsWith('  claims held by queue pull'), true);
  assert.equal(v.out[rel - 1].startsWith('largest not-heavy commands by call time:'), true);
  assert.equal(v.out[rel + 1], '');
});

test('AC15.1, AC15.2: a failed condition prints the not-kept line naming the first failed condition and exits 0', () => {
  const notLower = verdictOf(bothPhases());
  assert.equal(notLower.code, 0);
  assert.equal(notLower.out[notLower.out.length - 1], 'verdict: holding is not kept (time to verdict is not lower above the knee). To switch it off: ct-lane mode recording');
  const sub = { asker: 'subagent', wallMs: 400000 };
  const bothFail = [...bothPhases({ wallMs: 10000 }), ...burst(HOLD_DAYS[1], 1, { mode: 'holding', ...sub })];
  assert.match(verdictOf(bothFail).out.at(-1), /\(time to verdict is not lower above the knee\)/);
  const secondOnly = [...bothPhases({ wallMs: 80000 }, { wallMs: 50000 }), ...burst(HOLD_DAYS[1], 1, { mode: 'holding', ...sub })];
  assert.equal(verdictOf(secondOnly).out.at(-1), 'verdict: holding is not kept (more subagent calls crossed 5 minutes). To switch it off: ct-lane mode recording');
});

test('non-number figures: lines with missing or string waitedMs, wallMs or weight add nothing and no NaN is printed', () => {
  const odd = [runLine({ askedAt: at(REC_DAYS[0]), waitedMs: '5', asker: 'subagent' }), runLine({ askedAt: at(REC_DAYS[0]), wallMs: undefined }),
    runLine({ askedAt: at(REC_DAYS[0]), weight: 'x', wallMs: 'y' })];
  const v = verdictOf([...bothPhases(), ...odd], { byCommand: true });
  assert.equal(/NaN/.test(v.out.join('\n')), false);
  assert.match(v.out[1], /^recording\s+7\s+13\s/); // still heavy runs
  assert.match(v.out.join('\n'), /in flight\s+60 s\s+60 s/);
  assert.equal(L.secondCondition({ recording: odd, holding: [] }).recording.over, 0);
});

test('verdict through run: the verdict form is printed to stdout with its exit code', () => {
  const r = call([], { laneHome: laneHomeWith({ lines: [runLine({ askedAt: at('2026-12-10') })] }), readdir: (dir, o) => fs.readdirSync(dir, o) });
  assert.equal(r.code, 3);
  assert.equal(r.stdout, 'no verdict: 0 of 7 recording days count.\n');
});

// --- the cross-checks (Task 6) ---
const costLog = require('../plugin/bin/lib/test-cost/log');
const HDR_X = 'cross-checks'.padEnd(62) + 'recording   holding';
const xc = (runLines, extra = {}) => L.crossChecks({ runLines, counted: countedOf(), recording: L.heavyLines(runLines, REC_DAYS), holding: L.heavyLines(runLines, HOLD_DAYS), ...extra });
const rowOf = (lines, label) => lines.find((l) => l.startsWith('  ' + label));
const cells = (row, label) => row.slice(('  ' + label).length).trim().split(/\s{2,}/);
const rd = REC_DAYS[0];
const hd = HOLD_DAYS[0];
const shortCall = (day, durMs, extra = {}) => ({ id: 'k' + seq++, sessionId: 'S', cwd: '/nowhere', command: 'x', startMs: dayMs(day), endMs: dayMs(day) + durMs, durMs, day, ...extra });

test('AC12: the block opens with the cross-checks header and keeps the storyboard labels in order', () => {
  const lines = xc(bothPhases());
  assert.equal(lines[0], HDR_X);
  const labels = ['short calls, live (sessions with durations)', 'fleet steps per minute at 30+ busy actors', 'started without room', 'main-session calls over 5 min',
    'minutes per day the lane was congested', 'cores busy outside the lane while congested, median', 'suites that failed: ', 'claims held by queue pull'];
  assert.deepEqual(lines.slice(1, 9).map((l, i) => l.startsWith('  ' + labels[i])), labels.map(() => true));
  assert.equal(lines.at(-1), 'largest not-heavy commands by call time: none');
});

test('AC12.1: short calls, live is the median duration of transcript Bash calls under 30 s with no lane run line', () => {
  const label = 'short calls, live (sessions with durations)';
  const calls = [shortCall(rd, 100), shortCall(rd, 200), shortCall(rd, 400), shortCall(rd, 29999 + 1), shortCall(rd, 5), shortCall(hd, 150)];
  const matched = calls[4];
  const lines = xc([], { calls, matches: new Map([[matched.id, runLine()]]) });
  assert.deepEqual(cells(rowOf(lines, label), label), ['200 ms', '150 ms']);
});

test('AC12.2: fleet steps per minute is the median of tool calls over minutes with 30 or more busy files', () => {
  const label = 'fleet steps per minute at 30+ busy actors';
  const m = (tools, files) => ({ tools, files: new Set(Array.from({ length: files }, (_, i) => 'f' + i)) });
  const base = dayMs(rd);
  const minutes = new Map([[base, m(100, 30)], [base + 60000, m(120, 31)], [base + 120000, m(999, 29)], [base + 180000, m(140, 35)], [dayMs(hd), m(131, 40)]]);
  assert.deepEqual(cells(rowOf(xc([], { minutes }), label), label), ['120', '131']);
});

test('AC12.3: started without room counts run lines with startedWithoutRoom: true, holding only, whatever their end', () => {
  const label = 'started without room';
  const lines = [...burst(rd, 2, { startedWithoutRoom: true }), ...burst(hd, 2, { mode: 'holding', startedWithoutRoom: true }),
    ...burst(hd, 1, { mode: 'holding', startedWithoutRoom: true, ended: 'watcher-gone' }), ...burst(hd, 1, { mode: 'holding' })];
  assert.deepEqual(cells(rowOf(xc(lines), label), label), ['—', '3']);
});

test('AC12.4: main-session calls over 5 min counts asker main lines whose waitedMs + wallMs exceeds 300000', () => {
  const label = 'main-session calls over 5 min';
  const lines = [...burst(rd, 1, { waitedMs: 100000, wallMs: 200001 }), ...burst(rd, 1, { waitedMs: 100000, wallMs: 200000 }),
    ...burst(rd, 1, { asker: 'subagent', wallMs: 400000 }), ...burst(hd, 2, { mode: 'holding', wallMs: 300001 })];
  assert.deepEqual(cells(rowOf(xc(lines), label), label), ['1', '2']);
});

test('AC12.5: congested minutes are those where the time-averaged weight of non-measuring lines over [askedAt, askedAt + waitedMs + wallMs] exceeds the core count; the row is the median over counted days', () => {
  // capacity from deps.cores; a line weighing 13 for a whole minute on 12 cores congests it, 12 does not; a half-minute weight 26 averages 13
  const m0 = Date.parse('2026-12-10T10:00:00.000Z');
  const mk = (weight, wallMs, extra = {}) => runLine({ askedAt: iso(m0), weight, wallMs, waitedMs: 0, ...extra });
  assert.deepEqual([...L.congestedMinutes([mk(13, 60000)], 12)], [m0]);
  assert.deepEqual([...L.congestedMinutes([mk(12, 60000)], 12)], []);
  assert.deepEqual([...L.congestedMinutes([mk(26, 30000)], 12)], [m0]);
  assert.deepEqual([...L.congestedMinutes([mk(13, 'x'), mk('y', 60000)], 12)], []);
  assert.deepEqual([...L.congestedMinutes([mk(7, 60000), mk(6, 60000)], 12)], [m0]);
  const label = 'minutes per day the lane was congested';
  const lines = [...REC_DAYS.map((d, i) => runLine({ askedAt: iso(dayMs(d)), weight: 13, wallMs: 60000 * (i < 4 ? 2 : 0) })),
    runLine({ askedAt: iso(dayMs(hd)), mode: 'holding', weight: 13, wallMs: 180000 }),
    runLine({ askedAt: iso(dayMs(rd)), weight: 99, wallMs: 600000, measuring: true })];
  // recording days: 4 with 2 minutes, 3 with none -> median 2; holding: 3 on one day, 0 on six -> median 0
  assert.deepEqual(cells(rowOf(xc(lines, { cores: 12 }), label), label), ['2', '0']);
});

test('AC12.4, AC12.5: lines that did not end done count for main-session calls over 5 min and for congestion, and a line crossing midnight congests the counted day it reaches', () => {
  const lbl = 'main-session calls over 5 min';
  const gone = burst(rd, 1, { wallMs: 300001, ended: 'watcher-gone' });
  assert.deepEqual(cells(rowOf(xc(gone), lbl), lbl), ['1', '0']);
  const c = 'minutes per day the lane was congested';
  const lines = REC_DAYS.map((d) => runLine({ askedAt: iso(dayMs(d)), weight: 13, wallMs: 60000, ended: 'watcher-gone' }));
  assert.deepEqual(cells(rowOf(xc(lines, { cores: 12 }), c), c), ['1', '0']);
  // a line asked on an uncounted day that runs into a counted day congests that day's minute
  const cross = runLine({ askedAt: '2026-12-09T23:59:00.000Z', weight: 13, wallMs: 120000, ended: 'watcher-gone' });
  const counted1 = { recordingCounted: ['2026-12-10'], holdingCounted: [], perDay: new Map() };
  const out = L.crossChecks({ runLines: [cross], counted: counted1, recording: [], holding: [], cores: 12 });
  assert.deepEqual(cells(rowOf(out, c), c), ['1', '—']);
});

test('AC12.6: cores busy outside the lane while congested is the median coresBusyOutside over outside-load lines in congested minutes', () => {
  const label = 'cores busy outside the lane while congested, median';
  const lines = [runLine({ askedAt: iso(dayMs(rd)), weight: 13, wallMs: 120000 }), runLine({ askedAt: iso(dayMs(hd)), mode: 'holding', weight: 13, wallMs: 60000 })];
  const ol = (ms, n) => ({ event: 'outside-load', at: iso(ms), coresBusyOutside: n });
  const laneLines = [ol(dayMs(rd) + 1000, 3), ol(dayMs(rd) + 61000, 4), ol(dayMs(rd) + 130000, 99), ol(dayMs(hd) + 5000, 3.4), ol(dayMs(hd) + 70000, 50)];
  assert.deepEqual(cells(rowOf(xc(lines, { cores: 12, laneLines }), label), label), ['3.0', '3.4']);
});

test('AC12.8: claims held by queue pull, holding only: count, median waitedMs, and how many reached 180000', () => {
  const label = 'claims held by queue pull';
  const claim = (day, waitedMs) => ({ event: 'claim-held', at: iso(dayMs(day)), waitedMs, cleared: true });
  const laneLines = [claim(hd, 120000), claim(hd, 180000), claim(HOLD_DAYS[1], 60000), claim(rd, 999999)];
  const row = rowOf(xc([], { laneLines }), label);
  assert.equal(row, condRowText(label, '—', '3', '(median 2 min, 1 reached 3 min)'));
});
function condRowText(label, r, h, flag) { return ('  ' + label).padEnd(62) + r.padStart(9) + h.padStart(10) + '   ' + flag; }

const cost = (key, wt, atMs, wallMs, exitCode, extra = {}) => ({ repositoryKey: key, v: 1, at: iso(atMs), worktree: wt, tool: 'test-run', event: 'run', wallMs, exitCode, ...extra });

test('AC13.1, AC13.3, AC13.4: a counted test-run or verify run line ran alongside when another repository line from a different worktree overlaps [at - wallMs, at]', () => {
  const t = dayMs(rd);
  const a = cost('K', 'w1', t + 10000, 10000, 1);
  const b = cost('K', 'w2', t + 15000, 10000, 0);
  const c = cost('K', 'w1', t + 100000, 1000, 1);
  const d = cost('K', 'w1', t + 10000 + 3000, 1000, 0, { tool: 'verify' });
  const same = L.suitesAlongside([a, b, c]);
  assert.deepEqual([same.alongside, same.none], [{ failed: 1, n: 2 }, { failed: 1, n: 1 }]);
  assert.deepEqual([...same.perRepository], [['K', { failed: 1, n: 2 }]]);
  // the same worktree never counts as alongside; another repository never does either
  const solo = L.suitesAlongside([a, d, cost('Z', 'w9', t + 10000, 10000, 0)]);
  assert.deepEqual([solo.alongside.n, solo.none.n], [0, 3]);
  // a line of another tool or event is not counted
  assert.equal(L.suitesAlongside([{ ...b, tool: 'other' }, { ...b, event: 'start' }]).none.n, 0);
});

test('AC13.2, AC13.5: a cost line with a null or missing exitCode, or a numeric exitCode with a null or missing wallMs, is not counted; failed means exitCode not 0', () => {
  const t = dayMs(rd);
  const lines = [cost('K', 'a', t, 5000, null), cost('K', 'b', t, 5000, undefined), cost('K', 'c', t, null, 0), cost('K', 'd', t, undefined, 1),
    cost('K', 'e', t, 5000, 2), cost('K', 'f', t + 99000, 5000, 0)];
  const r = L.suitesAlongside(lines);
  assert.deepEqual([r.alongside.n, r.none.n, r.none.failed], [0, 2, 1]);
});

test('AC12.7, AC13.6: the row prints both figures and, in brackets, the alongside figure per repository', () => {
  const t = dayMs(rd);
  const key = '/r/.git';
  const costs = [cost(key, 'w1', t + 10000, 10000, 1), cost(key, 'w2', t + 12000, 10000, 0), cost(key, 'w3', t + 500000, 1000, 0)];
  const lines = xc([runLine({ repositoryKey: key, repository: 'claude-tweaks', askedAt: iso(t) })], { readCostLines: () => costs.map(({ repositoryKey, ...l }) => l), now: NOW });
  assert.equal(rowOf(lines, 'suites that failed: '),
    '  suites that failed: with another suite of the repository alongside 1 of 2 · with none alongside 0 of 1   (claude-tweaks 1 of 2)');
});

test('AC13.1: one test writes its cost lines through test-cost/log.js appendRunLine and reads them back through the default readCostLines', () => {
  const commonDir = scratchDir('ct-lane-readout-');
  const t = dayMs(rd);
  for (const [wt, ms, wall, code] of [['w1', t + 20000, 15000, 1], ['w2', t + 25000, 15000, 0], ['w1', t + 900000, 1000, 0]]) {
    const r = costLog.appendRunLine(commonDir, { tool: 'test-run', event: 'run', wallMs: wall, exitCode: code }, { worktree: wt, now: () => ms });
    assert.equal(r.written, true);
  }
  const lines = xc([runLine({ repositoryKey: commonDir, repository: 'repo-a', askedAt: iso(t) })], { now: NOW });
  assert.equal(rowOf(lines, 'suites that failed: '),
    '  suites that failed: with another suite of the repository alongside 1 of 2 · with none alongside 0 of 1   (repo-a 1 of 2)');
});

test('retention: a recording start before the oldest kept cost day prints the no-longer-kept line', () => {
  // 'suites alongside: cost lines before <date> are no longer kept (<k> of <n> counted recording days)'
  const early = [runLine({ askedAt: '2026-11-10T10:00:00.000Z' })];
  const counted = { recordingCounted: ['2026-11-10', '2026-11-25', '2026-12-10'], holdingCounted: HOLD_DAYS, perDay: new Map() };
  const lines = L.crossChecks({ runLines: early, counted, recording: [], holding: [], now: NOW, readCostLines: () => [] });
  assert.equal(lines.includes('  suites alongside: cost lines before 2026-11-20 are no longer kept (1 of 3 counted recording days)'), true);
  assert.equal(lines.some((l) => l.startsWith('  suites that failed: ')), true);
  assert.equal(xc([runLine({ askedAt: iso(dayMs(rd)) })], { now: NOW, readCostLines: () => [] }).some((l) => l.includes('no longer kept')), false);
});

test('AC14.1: the three not-heavy commands with the most Bash call time print in hours, with (starts Docker) where marked', () => {
  // 'largest not-heavy commands by call time: gh pr checks <n> --watch 6.1 h · sleep <n> 2.2 h · docker compose run web-e2e 1.9 h (starts Docker)'
  const H = 3600000;
  const rows = {
    'gh pr checks <n> --watch': { state: 'not-heavy' }, '. · sleep <n>': { state: 'not-heavy' },
    'docker compose run web-e2e': { state: 'not-heavy', startsDocker: true }, small: { state: 'not-heavy' }, big: { state: 'heavy' },
  };
  const mk = (names, ms) => ({ durMs: ms, names });
  const calls = [mk(['gh pr checks <n> --watch'], 6.1 * H), mk(['. · sleep <n>', 'big'], 2.2 * H), mk(['docker compose run web-e2e'], 1.9 * H), mk(['small'], 0.1 * H), mk(['sleep <n>'], 0)];
  const top = L.notHeavyTop(calls, (c) => ({ names: c.names, repo: { key: 'K' } }), () => rows);
  assert.deepEqual(top.map((t) => [t.name, Math.round(t.ms / H * 10) / 10, t.startsDocker]),
    [['gh pr checks <n> --watch', 6.1, false], ['sleep <n>', 2.2, false], ['docker compose run web-e2e', 1.9, true]]);
  // through the block: one real repository, a call counted only on a counted day
  const r = repo();
  const day = rd;
  const c1 = mkCall(r, { day, durMs: 2 * H, command: 'npm test' });
  const c2 = mkCall(r, { day: '2026-12-01', durMs: 9 * H, command: 'npm test' });
  const lines = xc([], { calls: [c1, c2], rowsFor: () => ({ '. · npm test': { state: 'not-heavy', startsDocker: true } }), fsDeps: fsDeps() });
  assert.equal(lines.at(-1), 'largest not-heavy commands by call time: npm test 2.0 h (starts Docker)');
});

// --- fix wave: whole-branch review findings ---
test('match: among equal command names the nearer askedAt wins, before or after the call', () => {
  const r = repo();
  const c = mkCall(r);
  const before = lineFor(r, { askedAt: iso(T0 - 300) });
  const after = lineFor(r, { askedAt: iso(T0 + 200) });
  const far = lineFor(r, { askedAt: iso(T0 + 1500) });
  assert.equal(L.matchRuns([c], [far, before, after]).get(c.id), after);
  assert.equal(L.matchRuns([c], [far, before]).get(c.id), before);
});

test('qualifying windows: a corrupt huge wallMs does not walk every window it spans', { timeout: 5000 }, () => {
  const lines = [...burst(REC_DAYS[0], 9), ...burst(REC_DAYS[0], 1, { wallMs: 1e15 })];
  const f = L.firstCondition({ recording: lines, holding: [] });
  assert.equal(f.qualifying.recording, 1);
});

test('AC8.8: a shrunk run line (perCommand dropped, commands cut to 80) holding a cost-changed command is left out', () => {
  const long = 'node tools/' + 'x'.repeat(100) + '.js';
  const ten = burst(REC_DAYS[0], 10, { wallMs: 60000 });
  const shrunk = burst(REC_DAYS[0], 11, { wallMs: 900000, commands: [long.slice(0, 80)], perCommand: undefined });
  assert.equal(L.firstCondition({ recording: [...ten, ...shrunk], holding: [], excluded: new Set([long]) }).recordingMs, 60000);
  // a whole line whose name only starts with an excluded name is kept
  const sibling = burst(REC_DAYS[0], 11, { wallMs: 900000, commands: ['npm test:unit'], perCommand: [{ name: 'npm test:unit', cpuMs: 1 }] });
  assert.equal(L.firstCondition({ recording: [...burst(REC_DAYS[0], 10, { commands: ['other'] }), ...sibling], holding: [], excluded: new Set(['npm test']) }).recordingMs, 900000);
});

test('no verdict: every qualifying run line of a phase holding a cost-changed command prints the no-pooled-figure line and exits 3', () => {
  const cpu = (name, cpuMs) => ({ commands: [name], perCommand: [{ name, cpuMs }] });
  const allChanged = bothPhases(cpu('npm test', 1000), cpu('npm test', 5000));
  assert.deepEqual(verdictOf(allChanged), { code: 3, out: ["no verdict: every run line in the recording phase's qualifying windows holds a command whose run cost changed."] });
  const holdingOnly = [...burst(REC_DAYS[0], 10, cpu('a', 1000)), ...burst(REC_DAYS[1], 3, cpu('b', 1000)), ...burst(HOLD_DAYS[0], 10, { mode: 'holding', ...cpu('b', 5000) })];
  assert.deepEqual(verdictOf(holdingOnly), { code: 3, out: ["no verdict: every run line in the holding phase's qualifying windows holds a command whose run cost changed."] });
});

test('AC12.4: a measuring main-session line over 5 min counts', () => {
  const label = 'main-session calls over 5 min';
  assert.deepEqual(cells(rowOf(xc(burst(rd, 1, { measuring: true, wallMs: 300001 })), label), label), ['1', '0']);
});

test('a cost line whose at does not parse is skipped, not a crash', () => {
  const t = dayMs(rd);
  const key = '/r/.git';
  // the line on 2026-12-01 (not a counted day) is not counted either
  const costs = [{ v: 1, at: 'not a time', worktree: 'w1', tool: 'test-run', event: 'run', wallMs: 1000, exitCode: 1 }, { v: 1, at: iso(t), worktree: 'w2', tool: 'test-run', event: 'run', wallMs: 1000, exitCode: 0 },
    { v: 1, at: '2026-12-01T10:00:00.000Z', worktree: 'w3', tool: 'test-run', event: 'run', wallMs: 1000, exitCode: 1 }];
  const laneLines = [{ event: 'outside-load', at: 'nope', coresBusyOutside: 1 }, { event: 'claim-held', at: 'nope', waitedMs: 1 }];
  const lines = xc([runLine({ repositoryKey: key, repository: 'r', askedAt: iso(t) })], { readCostLines: () => costs, now: NOW, laneLines });
  assert.equal(rowOf(lines, 'suites that failed: '), '  suites that failed: with another suite of the repository alongside 0 of 0 · with none alongside 0 of 1');
});

test('verdict form: a corrupt huge wallMs does not walk every minute of its span in the congestion cross-check', { timeout: 5000 }, () => {
  const v = verdictOf([...bothPhases(), runLine({ askedAt: at(REC_DAYS[0]), weight: 13, wallMs: 1e15 })], { lane: { cores: 12 } });
  assert.equal(v.code, 0);
  assert.equal(/NaN/.test(v.out.join('\n')), false);
  const label = 'minutes per day the lane was congested';
  assert.deepEqual(cells(rowOf(v.out, label), label), ['1440', '1440']);
});

test('AC14.1: a not-heavy command with 0 ms of call time is left out', () => {
  const top = L.notHeavyTop([{ durMs: 0, names: ['zero'] }, { durMs: 1000, names: ['small'] }], (c) => ({ names: c.names, repo: { key: 'K' } }),
    () => ({ zero: { state: 'not-heavy' }, small: { state: 'not-heavy' } }));
  assert.deepEqual(top.map((t) => t.name), ['small']);
});

test('the phase table prints the seen share of the counted days', () => {
  const perDay = new Map([...REC_DAYS.map((d) => [d, { longMs: 1000, seenMs: 955 }]), ...HOLD_DAYS.map((d) => [d, { longMs: 1000, seenMs: 1000 }])]);
  const v = verdictOf(bothPhases(), { counted: { ...countedOf(), perDay } });
  assert.equal(v.out[1], 'recording              7          10               95%');
  assert.equal(v.out[2], 'holding                7          10              100%');
});

// --- read-only proof, the end-to-end readout, the command reference (Task 7) ---
function hashTree(dir) {
  const out = {};
  const walk = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const f = path.join(p, e.name);
      if (e.isDirectory()) walk(f); else out[path.relative(dir, f)] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    }
  };
  walk(dir);
  return out;
}

function dirsOf(dir) {
  const out = [];
  const walk = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.isDirectory()) { out.push(path.relative(dir, path.join(p, e.name))); walk(path.join(p, e.name)); }
    }
  };
  walk(dir);
  return out.sort();
}

test('AC16.1: the verdict form and --coverage leave the mode file, tables and log files byte-identical', () => {
  const lines = [...burst(REC_DAYS[0], 3), ...burst(HOLD_DAYS[0], 3, { mode: 'holding' })];
  const home = laneHomeWith({ lines, mode: { mode: 'recording' }, tables: { '/r/.git': { npm: 1 } } });
  const projects = scratchDir('ct-lane-readout-');
  const before = hashTree(home);
  const dirsBefore = dirsOf(home);
  assert.ok(Object.keys(before).length >= 3);
  for (const argv of [[], ['--coverage'], ['--by-command']]) {
    call([...argv, '--projects-dir', projects], { laneHome: home });
    assert.deepEqual(hashTree(home), before);
    assert.deepEqual(dirsOf(home), dirsBefore);
  }
});

test('AC18.1: end to end through run: 7 counted days in each phase render the readout in the storyboard\'s order and exit 0', () => {
  const lines = [...REC_DAYS.flatMap((d) => burst(d, 10)), ...HOLD_DAYS.flatMap((d) => burst(d, 10, { mode: 'holding' }))];
  // one long transcript call per run line, at its askedAt, so every day is seen and counts
  const now = Date.parse('2026-12-25T12:00:00.000Z');
  const root = store({ 'p/s.jsonl': lines.flatMap((l, i) => [use('e' + i, Date.parse(l.askedAt)), result('e' + i, Date.parse(l.askedAt) + 60000)]) });
  fs.utimesSync(path.join(root, 'p', 's.jsonl'), now / 1000, now / 1000);
  const r = call(['--projects-dir', root], { laneHome: laneHomeWith({ lines }), now: () => now });
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const text = r.stdout;
  const marks = ['phase       counted days  heavy runs  seen by the lane', "the verdict's two conditions", 'at equal demand', 'cross-checks', 'largest not-heavy',
    'releases that changed', 'verdict:'];
  let from = 0;
  for (const m of marks) {
    const i = text.indexOf(m, from);
    assert.ok(i >= 0, 'missing or out of order: ' + m + '\n' + text);
    from = i + m.length;
  }
});

test('AC19.1: docs/plugin-structure.md has one line beginning "node tools/lane-readout.js [--coverage" marked maintainer-side and not shipped, naming exits 0 to 3', () => {
  const lines = require('./helpers/read-skill').readText(path.join(__dirname, '..', 'docs', 'plugin-structure.md')).split('\n').filter((l) => l.startsWith('node tools/lane-readout.js [--coverage'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /maintainer-side, not shipped/);
  assert.match(lines[0], /exit 0 .*1 .*2 .*3 /);
});
