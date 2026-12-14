'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sp = require('../../../plugin/bin/lib/engine/setting-pr');
const { pathScrubber } = require('../../../plugin/bin/lib/engine/item-state');

const NOW = Date.parse('2027-01-04T12:00:00Z');
const H = 3600000;
const SPEC_BLOCK = ["This pull request switches the wider route on in thn-inc/claude-tweaks: medium items, parts of an order,","and the door's new reasons.","The medium route of plugin 6.201.0 met its bar (10 and 9 of 12, 2 runs kept), so medium items go to the engine.","The door over this repository's 51 granted, ready medium items, as they are today:","  the engine's          41 · of those, 28 name a guarded path and will stop at Merge for you","  the session lane's     3 · a scored file 2 · a path no worker may write 1","  name no key files      7 · the engine's, and the plan names their files","The session lane last claimed an item here 3 h ago.","Who pulled this repository's queue in the last 7 days, by the plugin release written on each claim:","  this engine's release, 6.201.0, or later    41 claims","  an older release                             3 claims · the last 5 days ago (2026-12-30, on #5288)","A session on a release older than the engine's still takes medium items, and leaves given-back items with no lane.","Update it before you merge. A claim names no account or machine. When the last older claim is from before","your last update, no older session is left."].join('\n');
const MARKER = '<!-- engine-setting-pr claude-tweaks#7200 before -->';
const fixture = (over = {}) => ({
  slug: 'thn-inc/claude-tweaks', pr: 7200, direction: 'on', release: '6.201.0',
  stamp: { verdict: 'met', runs: [{ passes: 10, of: 12 }, { passes: 9, of: 12 }] },
  door: { total: 51, engine: 41, guarded: 28, session: [['scored-file', 2], ['no-write-path', 1]], noKeyFiles: 7, waits: 0, unread: 0 },
  claims: { last: { claimedAt: new Date(NOW - 3 * H).toISOString() }, current: 41, older: 3, lastOlder: { claimedAt: new Date(NOW - 5 * 24 * H).toISOString(), issue: 5288 } },
  count: null, nowMs: NOW, ...over,
});
const COUNT_LINES = ['The count since your mark of 2026-12-12 is open, at 22 of 30 merged items; it closes at 30 or on 2027-01-09.', 'Merged now, the medium items and parts the engine builds enter that count.'];
const lines = (s) => s.split('\n');

test('(a) the acceptance example, byte for byte, plus its marker line', () => {
  assert.strictEqual(sp.beforeText(fixture()), SPEC_BLOCK + '\n' + MARKER);
});

test('(b) the count lines: open adds exactly two; 30 merged or 28 days leave them out', () => {
  const base = lines(sp.beforeText(fixture()));
  const mark = '2026-12-12T09:00:00Z';
  const open = lines(sp.beforeText(fixture({ count: { markedAt: mark, merged: 22 } })));
  assert.deepStrictEqual(open, [...base.slice(0, -1), ...COUNT_LINES, MARKER]);
  assert.deepStrictEqual(lines(sp.beforeText(fixture({ count: { markedAt: mark, merged: 30 } }))), base);
  const edge = Date.parse(mark) + 28 * 24 * H;
  const claimsAt = (nowMs) => ({ last: { claimedAt: new Date(nowMs - 3 * H).toISOString() }, current: 41, older: 3, lastOlder: { claimedAt: new Date(nowMs - 5 * 24 * H).toISOString(), issue: 5288 } });
  const at = (nowMs, count) => lines(sp.beforeText(fixture({ nowMs, claims: claimsAt(nowMs), count })));
  assert.deepStrictEqual(at(edge, { markedAt: mark, merged: 22 }), at(edge, null));
  assert.deepStrictEqual(at(edge - 1, { markedAt: mark, merged: 22 }).slice(-3, -1), COUNT_LINES);
  assert.strictEqual(at(edge - 1, { markedAt: mark, merged: 22 }).length, at(edge - 1, null).length + 2);
});

test('(c) no older claim: 0 claims, no tail, no warning lines', () => {
  const out = sp.beforeText(fixture({ claims: { last: null, current: 41, older: 0, lastOlder: null } }));
  assert.match(out, /^ {2}an older release {29}0 claims$/m);
  assert.ok(!out.includes('A session on a release older'));
  assert.ok(!out.includes('Update it before you merge'));
  assert.ok(out.includes('The session lane has not claimed an item here in the last 7 days.'));
});

test('(d) unread items: the line follows the door block; a wait row shows when waits > 0', () => {
  const door = { total: 51, engine: 39, guarded: 26, session: [['scored-file', 2], ['no-write-path', 1]], noKeyFiles: 7, waits: 0, unread: 2 };
  const out = lines(sp.beforeText(fixture({ door })));
  const i = out.findIndex((l) => l.startsWith('  name no key files'));
  assert.strictEqual(out[i + 1], '2 of these items could not be read and are not counted above.');
  assert.ok(out[i + 2].startsWith('The session lane last claimed'));
  const waiting = lines(sp.beforeText(fixture({ door: { ...door, waits: 2, unread: 0 } })));
  const w = waiting.findIndex((l) => l.startsWith('  wait or are claimed'));
  assert.strictEqual(waiting[w], '  wait or are claimed    2');
  assert.ok(waiting[w + 1].startsWith('The session lane last claimed'));
});

test('(e) the stamp line: under its bar, absent, one run', () => {
  const under = lines(sp.beforeText(fixture({ stamp: { verdict: 'under', runs: [{ passes: 7, of: 12 }] } })))[2];
  assert.strictEqual(under, 'The medium route of plugin 6.201.0 is under its bar (7 of 12, 1 run kept), so medium items stay with the session lane.');
  for (const stamp of [{ verdict: 'none', runs: [] }, null]) {
    assert.strictEqual(lines(sp.beforeText(fixture({ stamp })))[2], 'The medium route of plugin 6.201.0 has no stamp, so medium items stay with the session lane.');
  }
});

test('(f) the off form keeps the door and claims blocks and drops the warning and count lines', () => {
  const out = lines(sp.beforeText(fixture({ direction: 'off', count: { markedAt: '2026-12-12T09:00:00Z', merged: 22 } })));
  assert.strictEqual(out[0], 'This pull request switches the wider route off in thn-inc/claude-tweaks: medium items, parts of an order,');
  assert.strictEqual(out[2], 'Once this merges, medium items stay with the session lane, whatever the stamp of plugin 6.201.0 says.');
  const joined = out.join('\n');
  assert.ok(joined.includes("the engine's          41"));
  assert.ok(joined.includes('Who pulled this repository'));
  assert.ok(!joined.includes('A session on a release older'));
  assert.ok(!joined.includes('The count since'));
  assert.strictEqual(out[out.length - 1], MARKER);
});

test('(g) the three reply forms', () => {
  const common = { slug: 'thn-inc/claude-tweaks', pr: 7200, direction: 'on', mergedAt: '2027-01-12T08:00:00Z' };
  const m = '<!-- engine-setting-pr claude-tweaks#7200 after -->';
  assert.strictEqual(sp.afterText({ ...common, missing: ['thn-inc/dispatch'] }), [
    'The wider route is on in thn-inc/claude-tweaks from this merge: medium items and parts of an order.',
    "The measure's four weeks have not started. They run from the same merge in thn-inc/dispatch.",
    "Medium items the engine merges here until then count toward the measure's 20.", m].join('\n'));
  assert.strictEqual(sp.afterText({ ...common, missing: [] }), [
    'The wider route is on in thn-inc/claude-tweaks from this merge: medium items and parts of an order.',
    "The measure's four weeks run from this merge, 2027-01-12.", m].join('\n'));
  assert.strictEqual(sp.afterText({ ...common, direction: 'off', missing: [] }), [
    'The wider route is off in thn-inc/claude-tweaks from this merge: the engine finishes the items it holds and takes no new medium item or part.', m].join('\n'));
  assert.ok(sp.afterText({ ...common, missing: ['a', 'b', 'c'] }).includes('in a, b and c.'));
  assert.ok(sp.afterText({ ...common, missing: ['a', 'b'] }).includes('in a and b.'));
});

test('(h) flatOrNull and lineOn', () => {
  assert.deepStrictEqual(sp.flatOrNull(null), {});
  assert.strictEqual(sp.flatOrNull('engine-takes-wider: on')['engine-takes-wider'], 'on');
  assert.strictEqual(sp.flatOrNull('not yaml at all'), null);
  assert.strictEqual(sp.flatOrNull('garbage line'), null);
  assert.strictEqual(sp.lineOn(sp.flatOrNull('---\nengine-takes-wider: on')), true);
  assert.strictEqual(sp.lineOn(sp.flatOrNull('list:\n- a\nengine-takes-wider: on')), true);
  assert.strictEqual(sp.lineOn(sp.flatOrNull('engine-takes-wider: on\n...')), true);
  const fine = sp.flatOrNull('# a comment\n\nengine-takes-small: on\n  indented: x\nengine-takes-wider: on # why\n');
  assert.strictEqual(sp.lineOn(fine), true);
  assert.strictEqual(sp.lineOn(sp.flatOrNull('engine-takes-wider: On')), false);
  assert.strictEqual(sp.lineOn(sp.flatOrNull('engine-takes-wider: yes')), false);
  assert.strictEqual(sp.lineOn({}), false);
  assert.strictEqual(sp.lineOn(undefined), false);
  assert.strictEqual(sp.lineOn(null), false);
});

test('(i) publish neutralizes closing phrases, mentions and an engine-folder path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setting-pr-'));
  try {
    const planted = path.join(dir, 'secret.json');
    const out = sp.publish(`fixes #12 and @someone saw ${planted}`, pathScrubber(dir));
    assert.ok(out.includes('fixes issue #12'));
    assert.ok(out.includes('@\u200bsomeone'));
    assert.ok(!out.includes(dir));
    assert.ok(out.includes('<engine folder>'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('markers use the repository name after the slash; ago floors', () => {
  assert.strictEqual(sp.beforeMarker('thn-inc/claude-tweaks', 7200), MARKER);
  assert.strictEqual(sp.afterMarker('a/b', 3), '<!-- engine-setting-pr b#3 after -->');
  const at = (ms) => sp.ago(new Date(NOW - ms).toISOString(), NOW);
  assert.strictEqual(at(59 * 60000 + 59999), '59 min');
  assert.strictEqual(at(60 * 60000), '1 h');
  assert.strictEqual(at(48 * H - 1), '47 h');
  assert.strictEqual(at(48 * H), '2 days');
  assert.strictEqual(at(5.9 * 24 * H), '5 days');
});
