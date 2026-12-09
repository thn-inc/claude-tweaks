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
const { USAGE, parseArgs, standInEligible, leftOutLine, busiestWindow, readDay, run } = require('../tools/lane-replay');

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
