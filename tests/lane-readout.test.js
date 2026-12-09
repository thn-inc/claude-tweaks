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
  const code = run(argv, { stdout: (t) => out.push(t), stderr: (t) => err.push(t), now: () => NOW, env: {}, ...deps });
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
