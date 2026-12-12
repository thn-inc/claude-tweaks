'use strict';
// The loop's publisher of the stand-ins readings: publishMeasures (#6814).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const loop = require(path.join(LIB, 'engine', 'loop'));
const report = require(path.join(LIB, 'engine', 'report'));
const events = require(path.join(LIB, 'engine', 'events'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { readText } = require('../../helpers/read-skill');
const { pathScrubber } = require(path.join(LIB, 'engine', 'item-state'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const DAY = 86400000;
const AFTER = T0 + 112 * MIN + 60 * MIN; // an hour after the 10th acceptance, on the same UTC date

const E = (kind, fields) => ({ repo: 'o/r', item: 1, kind, ...fields });
const seed = (list) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-loop-measure-'));
  dirs.push(dir);
  for (const { minutes, ...event } of list) events.appendEvent({ dir, event, now: () => new Date(T0 + minutes * MIN), account: 'a1' });
  return dir;
};
const counted = (k) => {
  const lm = 10 + 10 * k;
  return [
    E('planned', { item: k, minutes: lm - 5, process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop' }),
    E('finished', { item: k, minutes: lm, station: 'merge', step: 'land', try: 1, outcome: 'passed' }),
    E('decided', { item: k, minutes: lm + 2, station: 'accept', decision: 'accept', by: 'clean-accepts', rule: 1, count: k, comment: 900 + k, text: 'Accepted for you' }),
  ];
};
const switchedOn = () => E('decided', {
  item: null, minutes: 0, station: 'accept', decision: 'set', setting: 'clean-accepts', value: 'on rule 1', by: 'maintainer', settingsIssue: 1, settingsComment: 2,
});
const scenario = () => { const l = [switchedOn()]; for (let k = 1; k <= 10; k++) l.push(...counted(k)); return l; };
const measuredIn = (dir) => shapes.parseEventLines(readText(path.join(dir, 'events.jsonl'))).map((l) => l.event).filter((e) => e.kind === 'measured');

// A harness over one folder: a clock, a state, a recorder of printed lines, and the real reader unless one is handed in.
const rig = (dir, extra = {}) => {
  const h = { t: AFTER, state: { next: 0, last: new Map() }, said: [], reads: 0 };
  const scrub = pathScrubber(dir, { engineFolder: false });
  const realRead = extra.read || report.measuredEventsOf;
  h.pass = (more = {}) => loop.publishMeasures({
    dir, now: () => new Date(h.t), account: 'a1', state: h.state, say: (l) => h.said.push(l), scrub,
    ...extra, read: (...a) => { h.reads += 1; return realRead(...a); }, ...more,
  });
  return h;
};

test('AC17.1: after an engine start the first pass appends exactly one measured event with reading 10, even over an identical one already there', () => {
  const dir = seed(scenario());
  const first = report.measuredEventsOf(dir, { now: AFTER });
  assert.strictEqual(first.length, 1);
  events.appendEvent({ dir, event: first[0], now: () => new Date(AFTER - 5 * MIN), account: 'a1' });
  const before = measuredIn(dir).length;
  const h = rig(dir);
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 1 });
  assert.strictEqual(measuredIn(dir).length, before + 1);
  assert.strictEqual(measuredIn(dir).pop().reading, 10);
});

test('AC17.2: a later pass with the same content appends none, and its own append on a later date adds none', () => {
  const dir = seed(scenario());
  const h = rig(dir);
  h.pass();
  h.t += 11 * MIN;
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 0 });
  assert.strictEqual(measuredIn(dir).length, 1);
  // a first append on a later UTC date than every seeded event leaves perDay's dates where they were: the engine's
  // own `measured` event never moves them, so the next pass appends none
  const dir2 = seed(scenario());
  const h2 = rig(dir2);
  h2.t = T0 + DAY + 60 * MIN;
  assert.strictEqual(h2.pass().appended, 1);
  h2.t += 11 * MIN;
  assert.strictEqual(h2.pass().appended, 0);
  assert.strictEqual(measuredIn(dir2).length, 1);
});

test('AC17.3: a pass after the content changed (the reading turned final) appends exactly one', () => {
  const dir = seed(scenario());
  const h = rig(dir);
  h.pass();
  h.t = T0 + 112 * MIN + 8 * DAY;
  assert.strictEqual(h.pass().appended, 1);
  const got = measuredIn(dir);
  assert.strictEqual(got.length, 2);
  assert.notStrictEqual(JSON.stringify({ ...got[0], key: 0, at: 0 }), JSON.stringify({ ...got[1], key: 0, at: 0 }));
});

test('AC17.4: a second engine start over the same events appends exactly one again', () => {
  const dir = seed(scenario());
  rig(dir).pass();
  const second = rig(dir);
  second.t += 11 * MIN;
  assert.strictEqual(second.pass().appended, 1);
  assert.strictEqual(measuredIn(dir).length, 2);
});

test('AC17.5: no pass writes a measured event just because it ran', () => {
  const dir = seed(scenario());
  const h = rig(dir);
  for (let i = 0; i < 3; i++) { h.pass(); h.t += 11 * MIN; }
  assert.strictEqual(measuredIn(dir).length, 1);
});

test('AC17.6: a pass less than 10 minutes after the last one that worked works out none', () => {
  const dir = seed(scenario());
  const h = rig(dir);
  h.pass();
  h.t += 9 * MIN;
  events.appendEvent({ dir, event: E('held', { station: 'merge', reason: 'no-merge-grant', text: 'held' }), now: () => new Date(h.t), account: 'a1' });
  const size = fs.statSync(path.join(dir, 'events.jsonl')).size;
  assert.deepStrictEqual(h.pass(), { worked: false, appended: 0 });
  assert.strictEqual(h.reads, 1);
  assert.strictEqual(fs.statSync(path.join(dir, 'events.jsonl')).size, size);
  assert.strictEqual(loop.MEASURE_EVERY_MS, 10 * MIN);
});

test('a repository that was never switched on is not published', () => {
  const dir = seed(scenario().slice(1));
  const h = rig(dir);
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 0 });
  assert.strictEqual(fs.existsSync(path.join(dir, 'events.jsonl')) ? measuredIn(dir).length : 0, 0);
});

test('a failing read prints one scrubbed line and the next try is the next 10-minute check', () => {
  const dir = seed(scenario());
  const home = os.homedir();
  const h = rig(dir, { read: () => { throw Object.assign(new Error(`EACCES: permission denied, open ${home}/x`), { code: 'EACCES' }); } });
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 0 });
  assert.strictEqual(h.said.length, 1);
  assert.ok(h.said[0].startsWith('the stand-ins measure could not be worked out: ') && h.said[0].includes('~/x') && !h.said[0].includes(home), h.said[0]);
  h.t += 10 * MIN;
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 0 });
  assert.strictEqual(h.reads, 2, 'tried again at the next 10-minute check');
});

test('an append failure prints one line, appends nothing and stores nothing', () => {
  const dir = seed(scenario());
  const h = rig(dir, { read: () => [{ ...report.measuredEventsOf(dir, { now: AFTER })[0], reading: 15 }] });
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 0 });
  assert.strictEqual(h.said.length, 1);
  assert.ok(h.said[0].startsWith('a stand-ins reading could not be written: '), h.said[0]);
  assert.strictEqual(h.state.last.size, 0);
  assert.strictEqual(measuredIn(dir).length, 0);
});

test('AC17.6 (Reading B): a programming fault while working out the readings does not stop the engine', () => {
  const dir = seed(scenario());
  const home = os.homedir();
  const h = rig(dir, { read: () => { throw new TypeError(`boom at ${home}/x`); } });
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 0 });
  assert.strictEqual(h.said.length, 1);
  assert.ok(h.said[0].includes('~/x') && !h.said[0].includes(home), h.said[0]);
  assert.strictEqual(fs.existsSync(path.join(dir, 'events.jsonl')) ? measuredIn(dir).length : 0, 0);
  h.t += 9 * MIN;
  const reads = h.reads;
  h.pass();
  assert.strictEqual(h.reads, reads, 'not tried again inside the 10 minutes');
  h.t += MIN;
  const ok = rig(dir);
  ok.state = h.state;
  ok.t = h.t;
  assert.strictEqual(ok.pass().appended, 1);
  const got = measuredIn(dir);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].reading, 10);
});

test('a Node ERR_ code from the append side is a programming fault: it stops the remaining bodies', () => {
  const dir = seed(scenario());
  const one = report.measuredEventsOf(dir, { now: AFTER })[0];
  let calls = 0;
  const h = rig(dir, {
    read: () => [one, { ...one, reading: 20, merged: 20 }],
    append: () => { calls += 1; throw Object.assign(new TypeError('bad arg'), { code: 'ERR_INVALID_ARG_TYPE' }); },
  });
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 0 });
  assert.strictEqual(calls, 1);
  assert.deepStrictEqual(h.said.length, 1);
  assert.ok(h.said[0].startsWith('the stand-ins readings could not be published: '), h.said[0]);
});

test('an fs fault (EACCES) on one body is said once, the next body is still tried, and the first is retried next pass', () => {
  const dir = seed(scenario());
  const one = report.measuredEventsOf(dir, { now: AFTER })[0];
  const bodies = [one, { ...one, reading: 20, merged: 20 }];
  let failFirst = true;
  const written = [];
  const h = rig(dir, {
    read: () => bodies,
    append: (args) => {
      if (failFirst && args.event.reading === 10) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      written.push(args.event.reading);
    },
  });
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 1 });
  assert.deepStrictEqual(written, [20]);
  assert.strictEqual(h.said.length, 1);
  assert.ok(h.said[0].startsWith('a stand-ins reading could not be written: '), h.said[0]);
  assert.deepStrictEqual([...h.state.last.keys()], [`${one.repo} 20`]);
  failFirst = false;
  h.t += 11 * MIN;
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 1 });
  assert.deepStrictEqual(written, [20, 10]);
});

test('without a scrub handed in, the pass scrubs the home out of a line', () => {
  const dir = seed(scenario());
  const home = os.homedir();
  const said = [];
  loop.publishMeasures({
    dir, now: () => new Date(AFTER), account: 'a1', state: { next: 0, last: new Map() }, say: (l) => said.push(l),
    read: () => { throw new Error(`EACCES: open ${home}/x`); },
  });
  assert.strictEqual(said.length, 1);
  assert.ok(said[0].includes('~/x') && !said[0].includes(home), said[0]);
});

test('a TypeError from the append side prints one line, appends nothing and stores nothing', () => {
  const dir = seed(scenario());
  const h = rig(dir, { append: () => { throw new TypeError('append boom'); } });
  assert.deepStrictEqual(h.pass(), { worked: true, appended: 0 });
  assert.strictEqual(h.said.length, 1);
  assert.ok(h.said[0].startsWith('the stand-ins readings could not be published: '), h.said[0]);
  assert.strictEqual(h.state.last.size, 0);
  assert.strictEqual(measuredIn(dir).length, 0);
});

// ---- the count from the mark, published with the readings (#6953) ----
const markEvent = (minutes, comment = 5) => E('decided', {
  item: null, minutes, station: 'accept', decision: 'set', setting: 'count-mark', value: 'here', by: 'maintainer',
  markedAt: new Date(T0 + minutes * MIN).toISOString(), settingsIssue: 1, settingsComment: comment,
});
const markedScenario = (minutes = 1) => [markEvent(minutes), ...counted(1), ...counted(2)];
const countedIn = (dir) => (fs.existsSync(path.join(dir, 'events.jsonl'))
  ? shapes.parseEventLines(readText(path.join(dir, 'events.jsonl'))).map((l) => l.event).filter((e) => e.kind === 'counted') : []);
const addMerged = (dir, k, at) => { for (const { minutes: _m, ...event } of counted(k)) events.appendEvent({ dir, event, now: () => new Date(at), account: 'a1' }); };

test('AC8.1/AC8.2: one counted event on the first pass, none inside ten minutes, none unchanged, one after a new merged item', () => {
  const dir = seed(markedScenario());
  const h = rig(dir);
  assert.strictEqual(h.pass().appended, 1);
  assert.strictEqual(countedIn(dir).length, 1);
  h.t += 9 * MIN;
  assert.strictEqual(h.pass().appended, 0);
  h.t += MIN;
  assert.strictEqual(h.pass().appended, 0);
  assert.strictEqual(countedIn(dir).length, 1);
  addMerged(dir, 3, h.t - MIN);
  h.t += 10 * MIN;
  assert.strictEqual(h.pass().appended, 1);
  const got = countedIn(dir);
  assert.strictEqual(got.length, 2);
  assert.strictEqual(got[1].merged, got[0].merged + 1);
});

test('AC8.1: a count that changes inside ten minutes waits for the ten minutes', () => {
  const dir = seed(markedScenario());
  const h = rig(dir);
  assert.strictEqual(h.pass().appended, 1);
  addMerged(dir, 3, h.t + 5 * MIN);
  h.t += 6 * MIN;
  assert.strictEqual(h.pass().appended, 0);
  assert.strictEqual(countedIn(dir).length, 1);
  h.t += 4 * MIN;
  assert.strictEqual(h.pass().appended, 1);
  assert.strictEqual(countedIn(dir).length, 2);
});

test('AC8.3: a fresh state appends the unchanged count once more', () => {
  const dir = seed(markedScenario());
  rig(dir).pass();
  const second = rig(dir);
  second.t += 11 * MIN;
  assert.strictEqual(second.pass().appended, 1);
  assert.strictEqual(countedIn(dir).length, 2);
});

test('AC8.4: a repo with a mark and no Clean accepts switch-on gets its counted event', () => {
  const dir = seed(markedScenario());
  assert.ok(!markedScenario().some((e) => e.setting === 'clean-accepts'));
  assert.strictEqual(rig(dir).pass().appended, 1);
  assert.strictEqual(measuredIn(dir).length, 0);
  assert.strictEqual(countedIn(dir)[0].repo, 'o/r');
});

test('AC8.5: no mark, no counted event', () => {
  const dir = seed(scenario());
  rig(dir).pass();
  assert.strictEqual(countedIn(dir).length, 0);
});

test('AC9.2: after a second mark the next pass counts from the second markedAt', () => {
  const dir = seed(markedScenario());
  const h = rig(dir);
  h.pass();
  const first = countedIn(dir)[0].markedAt;
  events.appendEvent({ dir, event: (({ minutes, ...e }) => e)(markEvent(40, 6)), now: () => new Date(T0 + 40 * MIN), account: 'a1' });
  h.t += 11 * MIN;
  assert.strictEqual(h.pass().appended, 1);
  const got = countedIn(dir);
  assert.strictEqual(got[1].markedAt, new Date(T0 + 40 * MIN).toISOString());
  assert.notStrictEqual(got[1].markedAt, first);
  h.t += 11 * MIN;
  assert.strictEqual(h.pass().appended, 0);
  assert.strictEqual(countedIn(dir).filter((e) => e.markedAt === first).length, 1);
});

test('a failing counted read says one scrubbed line and the measured reading still appends', () => {
  const dir = seed([...scenario(), markEvent(1)]);
  const home = os.homedir();
  const h = rig(dir, { readCounted: () => { throw Object.assign(new Error(`EACCES: denied ${home}/x`), { code: 'EACCES' }); } });
  assert.strictEqual(h.pass().appended, 1);
  assert.strictEqual(measuredIn(dir).length, 1);
  assert.strictEqual(h.said.length, 1);
  assert.ok(h.said[0].startsWith('the count from your mark could not be worked out: ') && h.said[0].includes('~/x') && !h.said[0].includes(home), h.said[0]);
});

test('a failing measured read says its line and the count still appends', () => {
  const dir = seed(markedScenario());
  const h = rig(dir, { read: () => { throw new Error('measured boom'); } });
  assert.strictEqual(h.pass().appended, 1);
  assert.strictEqual(countedIn(dir).length, 1);
  assert.strictEqual(h.said.length, 1);
  assert.ok(h.said[0].startsWith('the stand-ins measure could not be worked out: '), h.said[0]);
});

test('a count the writer refuses is said once and not remembered', () => {
  const dir = seed(markedScenario());
  const h = rig(dir, { append: () => { throw Object.assign(new Error('EACCES: nope'), { code: 'EACCES' }); } });
  assert.strictEqual(h.pass().appended, 0);
  assert.ok(h.said.some((l) => l.startsWith('a count from your mark could not be written: ')), h.said.join('|'));
  assert.ok(![...h.state.last.keys()].some((k) => k.startsWith('counted ')));
});
