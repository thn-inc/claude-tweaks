'use strict';
// #6865: tools/lane-readout.js — argument handling, the lane's log and phases. Fixture lane homes are
// hand-built in scratch folders; `run` is called in-process with collected output.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { run, phases } = require('../tools/lane-readout');
const { logDir, tableFile, modeFile } = require('../plugin/bin/lib/lane/paths');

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
  for (const argv of [['--nope'], ['--projects-dir'], ['--coverage', '--day'], ['--coverage', '--day', '2026-13-40'], ['--day', '2026-12-10']]) {
    const r = call(argv, { laneHome: laneHomeWith() });
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.stderr, /^usage: node tools\/lane-readout\.js /);
    assert.equal(r.stdout, '');
  }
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
const { defaultRoots, readTranscripts } = require('../tools/lane-readout');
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
  const root = store({ 's.jsonl': [] , 'p/s.jsonl': [use('v', T0, { isVirtual: true }), result('v', T0, { isVirtual: true }), use('r', T0), result('r', T0 + 1000)] });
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
  const viaRun = call(['--coverage', '--projects-dir', missing], { laneHome: laneHomeWith() });
  assert.equal(viaRun.stderr, 'lane-readout: ' + missing + ' does not exist; nothing read from it.\n');
});

test('AC18.2: a transcript root unreadable for a reason other than absence exits 1', () => {
  const root = store({ 'p/s.jsonl': [] });
  const r = call(['--coverage', '--projects-dir', root], {
    laneHome: laneHomeWith(),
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

test('defaultRoots: CLAUDE_CONFIG_DIR wins over ~/.claude, and every account gets a projects root', () => {
  const home = scratchDir('ct-lane-readout-');
  fs.mkdirSync(path.join(home, '.claude-accounts', 'acc1'), { recursive: true });
  assert.deepEqual(defaultRoots({ env: {}, home, readdir: fs.readdirSync }), [path.join(home, '.claude', 'projects'), path.join(home, '.claude-accounts', 'acc1', 'projects')]);
  assert.equal(defaultRoots({ env: { CLAUDE_CONFIG_DIR: '/c' }, home, readdir: fs.readdirSync })[0], path.join('/c', 'projects'));
});
