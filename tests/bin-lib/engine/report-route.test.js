'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fsT = require('node:fs');
const osT = require('node:os');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const rr = require(path.join(LIB, 'report-route'));

const day = (d) => `2027-01-${String(d).padStart(2, '0')}T10:00:00Z`;
const lands = (repo, from, n) => Array.from({ length: n }, (_, i) => ({ repo, at: new Date(Date.parse(from) + i * 3600e3).toISOString() }));

test('windowOf: no line in any repository is off', () => {
  assert.deepStrictEqual(rr.windowOf({ merges: [{ repo: 'A', at: null }, { repo: 'B', at: null }], mediumLands: [], now: day(10) }), { state: 'off' });
});

test('windowOf: the line in one repository only opens no window', () => {
  assert.deepStrictEqual(rr.windowOf({ merges: [{ repo: 'A', at: day(9) }, { repo: 'B', at: null }], mediumLands: [], now: day(10) }), { state: 'one', repo: 'A', at: day(9) });
});

test('windowOf: starts at the later merge, medium lands from the earlier count toward 20', () => {
  const ml = [{ repo: 'A', at: '2027-01-10T00:00:00Z' }, { repo: 'B', at: '2027-01-11T00:00:00Z' }, ...lands('A', '2027-01-13T00:00:00Z', 18)];
  const w = rr.windowOf({ merges: [{ repo: 'A', at: day(9) }, { repo: 'B', at: day(12) }], mediumLands: ml, now: '2027-01-13T12:00:00Z' });
  assert.strictEqual(w.state, 'on');
  assert.strictEqual(new Date(w.start).getTime(), Date.parse(day(12)));
  assert.strictEqual(new Date(w.earliest).getTime(), Date.parse(day(9)));
  assert.strictEqual(w.end, new Date(Date.parse('2027-01-13T00:00:00Z') + 17 * 3600e3).toISOString()); // the 20th land
  assert.strictEqual(w.open, true);
  assert.deepStrictEqual(w.repos, ['A', 'B']);
});

test('windowOf: 28 days when fewer than 20', () => {
  const w = rr.windowOf({ merges: [{ repo: 'A', at: day(9) }, { repo: 'B', at: day(12) }], mediumLands: lands('A', day(10), 19), now: '2027-02-20T00:00:00Z' });
  assert.strictEqual(new Date(w.end).getTime(), Date.parse(day(12)) + 28 * 864e5);
  assert.strictEqual(w.open, false);
});

test('windowOf: a 20th medium land before the later merge ends the window where it starts, never before it', () => {
  const w = rr.windowOf({ merges: [{ repo: 'A', at: day(1) }, { repo: 'B', at: day(12) }], mediumLands: lands('A', day(2), 20), now: day(13) });
  assert.strictEqual(w.start, new Date(Date.parse(day(12))).toISOString());
  assert.strictEqual(w.end, w.start);
  assert.strictEqual(w.open, false);
});

const text = (on) => (on ? 'engine-takes-wider: on\n' : 'engine-takes-small: on\n');
// commits: newest first, as GitHub answers; text null = the file is not there at that commit. pageSize splits them over pages.
function fake({ commits, fail, pageSize = 100 }) {
  const calls = [];
  return {
    calls,
    api(args, call) {
      calls.push({ args, call });
      if (fail) return { stdout: null, failure: 'x', status: 403, error: 'HTTP 403' };
      assert.strictEqual(call, 'read the history of a file on main');
      const cur = args.find((a) => a.startsWith('endCursor='));
      const from = cur ? Number(cur.slice('endCursor='.length)) : 0;
      const slice = commits.slice(from, from + pageSize);
      const more = from + pageSize < commits.length;
      const nodes = slice.map((c) => ({ oid: c.sha, committedDate: c.at, file: c.text === null ? null : { object: { text: c.text } } }));
      const history = { pageInfo: { hasNextPage: more, endCursor: String(from + pageSize) }, nodes };
      return { stdout: JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { history } } } } }), failure: null, status: null };
    },
  };
}

test('firstCommitHolding: oldest holding commit wins', () => {
  const g = fake({ commits: [{ sha: 'c3', at: day(3), text: text(true) }, { sha: 'c2', at: day(2), text: text(true) }, { sha: 'c1', at: day(1), text: text(false) }] });
  assert.deepStrictEqual(rr.firstCommitHolding({ github: g, slug: 'a/b', path: rr.POLICY_PATH, holds: rr.settingHolds }), { at: day(2), sha: 'c2' });
  assert.strictEqual(g.calls.length, 1); // one paged call for the lot
});

test('fileHistory without the text asks GitHub for the commit dates alone, under the same call name', () => {
  const g = fake({ commits: [{ sha: 'c2', at: day(2), text: text(true) }, { sha: 'c1', at: day(1), text: text(false) }] });
  assert.deepStrictEqual(rr.fileHistory({ github: g, slug: 'a/b', path: 'p', withText: false }), [{ sha: 'c1', at: day(1), text: null }, { sha: 'c2', at: day(2), text: null }]);
  const query = g.calls[0].args.find((a) => a.startsWith('query='));
  assert.ok(!query.includes('Blob') && !query.includes('file('), query);
  assert.ok(rr.fileHistory({ github: g, slug: 'a/b', path: 'p' })[0].text !== null, 'the default still reads the text');
});

test('firstCommitHolding: a later removal of the line does not end it', () => {
  const g = fake({ commits: [{ sha: 'c3', at: day(3), text: text(false) }, { sha: 'c2', at: day(2), text: text(true) }, { sha: 'c1', at: day(1), text: text(false) }] });
  assert.deepStrictEqual(rr.firstCommitHolding({ github: g, slug: 'a/b', path: 'p', holds: rr.settingHolds }), { at: day(2), sha: 'c2' });
  const w = rr.readWindow({ githubFor: () => g, repos: ['a/b', 'c/d'], mediumLands: [], now: day(2) });
  assert.strictEqual(w.state, 'on');
  assert.strictEqual(w.start, '2027-01-02T10:00:00.000Z');
});

test('firstCommitHolding: a commit that deleted the file does not hold and does not make it unread', () => {
  const g = fake({ commits: [{ sha: 'c3', at: day(3), text: null }, { sha: 'c2', at: day(2), text: text(true) }, { sha: 'c1', at: day(1), text: null }] });
  assert.deepStrictEqual(rr.firstCommitHolding({ github: g, slug: 'a/b', path: 'p', holds: rr.settingHolds }), { at: day(2), sha: 'c2' });
  const none = fake({ commits: [{ sha: 'c1', at: day(1), text: null }] });
  assert.strictEqual(rr.firstCommitHolding({ github: none, slug: 'a/b', path: 'p', holds: rr.settingHolds }), null);
});

test('fileHistory: oldest first, across pages, with the cursor handed on', () => {
  const g = fake({ commits: [{ sha: 'c3', at: day(3), text: 'x' }, { sha: 'c2', at: day(2), text: 'y' }, { sha: 'c1', at: day(1), text: null }], pageSize: 2 });
  assert.deepStrictEqual(rr.fileHistory({ github: g, slug: 'a/b', path: 'p' }), [{ sha: 'c1', at: day(1), text: null }, { sha: 'c2', at: day(2), text: 'y' }, { sha: 'c3', at: day(3), text: 'x' }]);
  assert.strictEqual(g.calls.length, 2);
  assert.ok(g.calls[1].args.includes('endCursor=2'));
});

// the answer-shape guards of fileHistory: an answer GitHub gave that cannot be read is an error, never an empty or endless history
const { GithubError } = require(path.join(LIB, 'claim'));
const answering = (...bodies) => {
  const calls = [];
  return { calls, api(args, call) { calls.push({ args, call }); return { stdout: JSON.stringify(bodies[Math.min(calls.length - 1, bodies.length - 1)]), failure: null, status: null }; } };
};
const histBody = (history, extra = {}) => ({ data: { repository: { defaultBranchRef: { name: 'main', target: { history } } } }, ...extra });
const goodNode = { oid: 'c1', committedDate: day(1), file: { object: { text: 'x' } } };
const readsAs = (g, message) => assert.throws(() => rr.fileHistory({ github: g, slug: 'a/b', path: 'p' }), (err) => err instanceof GithubError && message.test(err.message), String(message));

test('fileHistory: an errors array in the answer is an error carrying the messages', () => {
  readsAs(answering({ errors: [{ message: 'first\nboom' }, {}], data: null }), /first boom; an error/);
});

test('fileHistory: an answer without the history is an error', () => {
  readsAs(answering({ data: { repository: null } }), /without the history/);
  readsAs(answering({ data: { repository: { defaultBranchRef: null } } }), /without the history/);
  readsAs(answering(histBody({ pageInfo: { hasNextPage: false } })), /without the history/);
});

test('fileHistory: a commit without a sha or a date is an error', () => {
  readsAs(answering(histBody({ pageInfo: { hasNextPage: false }, nodes: [goodNode, { oid: 'c2', committedDate: null }] })), /no sha or date/);
  readsAs(answering(histBody({ pageInfo: { hasNextPage: false }, nodes: [{ committedDate: day(2) }] })), /no sha or date/);
  readsAs(answering(histBody({ pageInfo: { hasNextPage: false }, nodes: [null] })), /no sha or date/);
});

test('fileHistory: more history without a usable cursor stops with an error and never loops', () => {
  for (const endCursor of [null, '', 7]) {
    const g = answering(histBody({ pageInfo: { hasNextPage: true, endCursor }, nodes: [goodNode] }));
    readsAs(g, /without a cursor/);
    assert.strictEqual(g.calls.length, 1, String(endCursor));
  }
  const same = answering(histBody({ pageInfo: { hasNextPage: true, endCursor: 'x' }, nodes: [goodNode] })); // the same cursor on every page
  readsAs(same, /without a cursor/);
  assert.strictEqual(same.calls.length, 2);
  // hasNextPage that is not exactly true (here: no pageInfo at all) ends the read with what was read
  assert.deepStrictEqual(rr.fileHistory({ github: answering(histBody({ nodes: [goodNode] })), slug: 'a/b', path: 'p' }), [{ sha: 'c1', at: day(1), text: 'x' }]);
});

test('windowOf: a land before the earliest merge, or from a repository whose line is off, does not count', () => {
  const merges = [{ repo: 'A', at: day(9) }, { repo: 'B', at: day(12) }, { repo: 'C', at: null }];
  const before = lands('A', '2027-01-01T00:00:00Z', 19); // all before earliest
  const off = lands('C', day(13), 19);
  const one = [{ repo: 'A', at: day(13) }];
  const w = rr.windowOf({ merges, mediumLands: [...before, ...off, ...one], now: day(14) });
  assert.strictEqual(new Date(w.end).getTime(), Date.parse(day(12)) + 28 * 864e5); // 1 counted land, not 20
  assert.deepStrictEqual(w.repos, ['A', 'B']);
});

test('windowOf: 20 lands between the merges is born closed', () => {
  const w = rr.windowOf({ merges: [{ repo: 'A', at: day(9) }, { repo: 'B', at: day(12) }], mediumLands: lands('A', day(9), 20), now: day(12) });
  assert.strictEqual(w.end, w.start); // clamped: the window ends where it starts
  assert.strictEqual(w.open, false);
});

test('settingHolds reads the flat line', () => {
  assert.strictEqual(rr.settingHolds('engine-takes-small: on\nengine-takes-wider: on\n'), true);
  assert.strictEqual(rr.settingHolds('engine-takes-wider: off\n'), false);
  assert.strictEqual(rr.settingHolds(null), false);
});

test('readWindow: one repository unreadable is unread', () => {
  const ok = fake({ commits: [{ sha: 'c1', at: day(9), text: text(true) }] });
  const bad = fake({ fail: true });
  const w = rr.readWindow({ githubFor: (s) => (s === 'a/b' ? ok : bad), repos: ['a/b', 'c/d'], mediumLands: [], now: day(10) });
  assert.strictEqual(w.state, 'unread');
  assert.strictEqual(w.reason, 'HTTP 403');
});

test('readWindow: both repositories read give the window', () => {
  const g = fake({ commits: [{ sha: 'c1', at: day(9), text: text(true) }] });
  assert.strictEqual(rr.readWindow({ githubFor: () => g, repos: ['a/b', 'c/d'], mediumLands: [], now: day(10) }).state, 'on');
});

// ---- routeFigures (Task 3) ----
let seq = 0;
const ev = (o) => ({ v: 1, key: 'k', at: day(10), repo: 'A', item: 1, order: null, account: 'a', ...o });
// an item: planned on a route at `at`, plus extra events; points per item come from the `pts` table
function item({ repo = 'A', n = (seq += 1), route, at = '2027-01-12T10:00:00Z', landAt = at, merged = true, stopped = false, extra = [], order = null }) {
  const events = [ev({ repo, item: n, kind: 'planned', at, mode: 'loop', ...(route ? { route } : {}), order })];
  if (merged) events.push(ev({ repo, item: n, kind: 'finished', station: 'merge', step: 'land', outcome: 'passed', at: landAt }));
  if (stopped) events.push(ev({ repo, item: n, kind: 'stopped', at }));
  events.push(...extra.map((e) => ev({ repo, item: n, at, ...e })));
  return { key: `${repo}#${n}`, repo, number: n, takenAt: at, merged, stopped, events };
}
const factsOf = (list) => ({ items: new Map(list.map((f) => [f.key, f])) });
const WIN = { state: 'on', start: '2027-01-12T00:00:00Z', earliest: '2027-01-09T00:00:00Z', end: '2027-01-30T00:00:00Z', open: true, repos: ['A', 'B'] };
const NOW = '2027-01-20T00:00:00Z';
const figs = (list, over = {}) => rr.routeFigures({
  facts: factsOf(list), window: WIN, valueOf: () => 10, totalOf: (f) => f.pts === undefined ? 10 : f.pts, workerEvents: (f) => f.events.filter((e) => e.worker), blockTokens: require(path.join(LIB, 'report')).blockTokens,
  small: { median: 100 }, medium: { median: 200 }, lane: { bySize: { small: [], medium: [] }, givenBack: [] }, now: NOW, ...over });
const many = (n, o) => Array.from({ length: n }, () => item(o));

test('routeOf: no route is small', () => {
  assert.strictEqual(rr.routeOf(item({})), 'small');
  assert.strictEqual(rr.routeOf(item({ route: 'medium' })), 'medium');
});

test('parts: an event with order counts the item as a part', () => {
  const part = item({ route: 'medium', order: 5 });
  assert.strictEqual(rr.isPart(part), true);
  assert.strictEqual(rr.isPart(item({})), false);
  const open = item({ route: 'medium', order: 6, merged: false });
  const p = figs([part, open, item({})]).parts;
  assert.deepStrictEqual([p.engineMerged, p.laneMerged, p.medianPoints, p.spendPerMerged], [1, 0, 10, 20]); // the open part is spend, not a merge
  assert.strictEqual(figs([part], { lane: { bySize: { small: [], medium: [{ key: part.key, number: 1, closedAt: '2027-01-13T00:00:00Z', olderRelease: false, givenBack: false, order: 5 }, { key: 'A#77', number: 77, closedAt: '2027-01-13T00:00:00Z', olderRelease: false, givenBack: false, order: null }] }, givenBack: [] } }).parts.laneMerged, 1); // only the entry with an order is a part's
});

test('parts: a session-lane entry is a part by its order, not by its key matching an engine item', () => {
  const part = item({ route: 'medium', order: 5 });
  const entry = (key, order) => ({ key, number: 1, closedAt: '2027-01-13T00:00:00Z', olderRelease: false, givenBack: false, order });
  const laneOf = (...medium) => ({ bySize: { small: [], medium }, givenBack: [] });
  assert.strictEqual(figs([part], { lane: laneOf(entry('A#88', 9)) }).parts.laneMerged, 1); // an order, and no engine item of that key
  assert.strictEqual(figs([part], { lane: laneOf(entry(part.key, null)) }).parts.laneMerged, 0); // the engine's part item, but this entry names no order
  assert.strictEqual(figs([part], { lane: laneOf(entry('A#88', 9), entry(part.key, null), entry('A#89', 0)) }).parts.laneMerged, 2); // an order of 0 is still an order
});

test('given-back guard flips: 5 of 24 given back or stopped is not met (medium)', () => {
  const gb = (m) => item({ route: 'medium', extra: [{ kind: 'given-back', need: 'large', where: 'plan', points: 3 }], ...m });
  const four = [...many(20, { route: 'medium' }), gb(), gb(), item({ route: 'medium', stopped: true }), item({ route: 'medium', stopped: true })];
  assert.strictEqual(figs(four).medium.guard.verdict, 'met'); // 4 of 24
  const g = figs([...many(19, { route: 'medium' }), gb(), gb(), gb(), item({ route: 'medium', stopped: true }), item({ route: 'medium', stopped: true })]).medium.guard;
  assert.deepStrictEqual([g.count, g.of, g.verdict], [5, 24, 'not met']);
});

test('small guard: 4 of 34 is not met, 3 of 34 is', () => {
  const gb = () => item({ extra: [{ kind: 'given-back', need: 'large', where: 'plan', points: 3 }] });
  assert.strictEqual(figs([...many(31, {}), gb(), gb(), gb()]).small.guard.verdict, 'met');
  const g = figs([...many(30, {}), gb(), gb(), gb(), gb()]).small.guard;
  assert.deepStrictEqual([g.count, g.of, g.verdict], [4, 34, 'not met']);
  assert.strictEqual(figs([...many(30, {}), item({ stopped: true }), item({ stopped: true }), item({ stopped: true }), item({ stopped: true })]).small.guard.count, 0); // stopped does not count for small
});

test('Build-side and edits left at 0.95 is not met', () => {
  const list = many(20, { route: 'medium' });
  const held = (i) => ({ kind: 'held', station: 'build', reason: 'screen-path', text: 'x', _i: i });
  list[0].events.push(ev({ ...held(0), item: list[0].number }));
  for (let i = 0; i < 18; i += 1) list[i].events.push(ev({ kind: 'decided', station: 'accept', decision: 'accept', editsLeft: 1, item: list[i].number }));
  const q = figs(list).medium.questions; // 1 + 18 = 19 of 20
  assert.strictEqual(q.together, 0.95);
  assert.strictEqual(q.togetherVerdict, 'not met');
  assert.strictEqual(figs(list.slice(0, 20).map((f, i) => (i === 0 ? { ...f, events: f.events.filter((e) => e.kind !== 'held') } : f))).medium.questions.togetherVerdict, 'met');
  assert.strictEqual(figs(list).small.questions.togetherVerdict, null);
});

test('held reasons by kind', () => {
  const f = item({ route: 'medium', extra: [
    { kind: 'held', station: 'accept', reason: 'accept', text: 'a' },
    { kind: 'held', station: 'merge', reason: 'guarded-file', text: 'b' },
    { kind: 'held', station: 'build', reason: 'screen-path', text: 'c' },
    { kind: 'held', station: 'merge', reason: 'gap', text: 'd' },
  ] });
  const q = figs([f]).medium.questions;
  assert.deepStrictEqual([q.all, q.accept, q.guarded, q.buildSide], [4, 1, 1, 1]);
});

test('an open question waits to now', () => {
  const f = item({ route: 'medium', at: '2027-01-12T10:00:00Z', extra: [{ kind: 'held', station: 'accept', reason: 'accept', text: 'a' }] });
  const w = figs([f]).medium.waiting;
  assert.strictEqual(w.now, 1);
  assert.strictEqual(w.medianMs, Date.parse(NOW) - Date.parse('2027-01-12T10:00:00Z'));
  const done = item({ route: 'medium', extra: [{ kind: 'held', station: 'accept', reason: 'accept', text: 'a' }, { kind: 'decided', station: 'accept', decision: 'accept', at: '2027-01-12T12:00:00Z' }] });
  assert.deepStrictEqual(figs([done]).medium.waiting, { now: 0, medianMs: 2 * 3600e3 });
});

test('a medium merge before the later setting merge counts in the medium column, a small one does not count in small', () => {
  const early = '2027-01-10T10:00:00Z';
  const f = figs([item({ route: 'medium', at: early }), item({ at: early })]);
  assert.strictEqual(f.medium.engineMerged, 1);
  assert.strictEqual(f.small.engineMerged, 0);
});

test('a repository without the line adds nothing to medium', () => {
  const f = figs([item({ route: 'medium', repo: 'C' }), item({ route: 'medium', repo: 'B' })]);
  assert.strictEqual(f.medium.taken, 1);
});

test('a session-lane small merge between earliest and start is not counted, a medium one is', () => {
  const e = (key, closedAt, x = {}) => ({ key, number: 1, closedAt, olderRelease: false, givenBack: false, ...x });
  const lane = { bySize: { small: [e('A#1', '2027-01-10T00:00:00Z'), e('A#2', '2027-01-13T00:00:00Z'), e('A#3', '2027-01-14T00:00:00Z', { olderRelease: true })], medium: [e('A#4', '2027-01-10T00:00:00Z'), e('C#5', '2027-01-13T00:00:00Z'), e('B#6', '2027-01-13T00:00:00Z', { givenBack: true })] }, givenBack: [e('A#9', null, { givenBack: true })] };
  const mid = item({ route: 'medium', n: 9 });
  const f = figs([item({}), mid], { lane });
  assert.deepStrictEqual([f.small.laneMerged, f.small.laneOlder, f.small.laneGivenBack], [2, 1, 0]);
  assert.deepStrictEqual([f.medium.laneMerged, f.medium.laneGivenBack], [2, 1]); // the given-back one merged by the lane is in both
  assert.strictEqual(f.medium.laneOlder, 0);
  // both lanes = (spend + baseline x lane merged) / (engine merged + lane merged)
  assert.strictEqual(f.small.bothLanes, (10 + 100 * 2) / 3);
  assert.strictEqual(figs([item({})], { lane: { notRead: 'x' } }).small.laneMerged, null);
});

test('a lane entry whose release is unknown makes the column\'s older-release count unknown, not zero', () => {
  const e = (key, olderRelease) => ({ key, number: 1, closedAt: '2027-01-13T00:00:00Z', olderRelease, givenBack: false });
  const lane = (small, medium) => ({ bySize: { small, medium }, givenBack: [] });
  const f = figs([item({})], { lane: lane([e('A#1', null), e('A#2', true)], [e('A#3', false)]) });
  assert.strictEqual(f.small.laneOlder, null);
  assert.strictEqual(f.medium.laneOlder, 0);
  assert.strictEqual(figs([item({})], { lane: lane([], [e('A#3', true), e('A#4', false)]) }).medium.laneOlder, 1);
});

test('spend and bar: stopped and given-back items are in the spend; bar is baseline / 5', () => {
  const f = figs([item({}), item({ merged: false, stopped: true })], { small: { median: 100 } }).small;
  assert.strictEqual(f.spendPerMerged, 20);
  assert.strictEqual(f.bar, 20);
  assert.strictEqual(f.barVerdict, 'met');
  assert.strictEqual(figs([item({}), item({ merged: false, stopped: true }), item({ merged: false, stopped: true })], { small: { median: 100 } }).small.barVerdict, 'not met');
});

test('an item taken before earliest and landed after it counts in engineMerged', () => {
  const f = item({ route: 'medium', at: '2027-01-05T10:00:00Z', landAt: '2027-01-13T10:00:00Z' });
  const m = figs([f, item({ route: 'medium', at: '2027-01-05T10:00:00Z', landAt: '2027-01-06T10:00:00Z' })]).medium;
  assert.deepStrictEqual([m.engineMerged, m.taken], [1, 1]); // the one landed before earliest is out
});

test('a hold asked inside the window on an item taken before it counts; a hold before it does not; an open one waits now', () => {
  const f = item({ route: 'medium', at: '2027-01-05T10:00:00Z', landAt: '2027-01-14T10:00:00Z', extra: [
    { kind: 'held', station: 'accept', reason: 'accept', text: 'early', at: '2027-01-06T10:00:00Z' },
    { kind: 'decided', station: 'accept', decision: 'accept', at: '2027-01-07T10:00:00Z' },
    { kind: 'held', station: 'accept', reason: 'accept', text: 'in', at: '2027-01-13T10:00:00Z' },
    { kind: 'decided', station: 'accept', decision: 'accept', at: '2027-01-13T11:00:00Z' },
  ] });
  const m = figs([f]).medium;
  assert.strictEqual(m.questions.all, 1);
  assert.deepStrictEqual(m.waiting, { now: 0, medianMs: 3600e3 });
  const o = item({ route: 'medium', at: '2027-01-05T10:00:00Z', landAt: '2027-01-14T10:00:00Z', extra: [{ kind: 'held', station: 'accept', reason: 'accept', text: 'old', at: '2027-01-06T10:00:00Z' }] });
  const w = figs([o]).medium;
  assert.deepStrictEqual([w.questions.all, w.waiting.now, w.waiting.medianMs], [0, 1, null]);
});

test('a hold ends at a given-back event', () => {
  const f = item({ route: 'medium', extra: [{ kind: 'held', station: 'plan', reason: 'gap', text: 'x', at: '2027-01-13T10:00:00Z' }, { kind: 'given-back', need: 'large', where: 'plan', points: 1, at: '2027-01-13T12:00:00Z' }] });
  assert.deepStrictEqual(figs([f]).medium.waiting, { now: 0, medianMs: 2 * 3600e3 });
});

test('an accept hold at a build-side station counts at Accept, not Build-side', () => {
  const f = item({ route: 'medium', extra: [{ kind: 'held', station: 'review', reason: 'accept', text: 'x' }, { kind: 'held', station: 'test', reason: 'guarded-file', text: 'y' }] });
  const q = figs([f]).medium.questions;
  assert.deepStrictEqual([q.all, q.accept, q.guarded, q.buildSide], [2, 1, 1, 0]);
});

test('waiting now counts an open hold on any item of the route, taken before the window and never landed', () => {
  const f = item({ at: '2027-01-10T10:00:00Z', merged: false, extra: [{ kind: 'held', station: 'build', reason: 'screen-path', text: 'x', at: '2027-01-11T10:00:00Z' }] });
  const s = figs([f]).small;
  assert.deepStrictEqual([s.waiting.now, s.questions.all, s.taken], [1, null, 0]);
  const other = item({ route: 'medium', repo: 'C', at: '2027-01-10T10:00:00Z', merged: false, extra: [{ kind: 'held', station: 'build', reason: 'screen-path', text: 'x', at: '2027-01-11T10:00:00Z' }] });
  assert.strictEqual(figs([other]).medium.waiting.now, 0); // a repository without the line adds nothing
});

test('an item taken in the window that lands after its end is not in engineMerged', () => {
  const m = figs([item({ route: 'medium', at: '2027-01-12T10:00:00Z', landAt: '2027-02-05T10:00:00Z' })]).medium;
  assert.deepStrictEqual([m.engineMerged, m.taken], [0, 1]);
});

test('edits left are counted inside the window only', () => {
  const f = item({ route: 'medium', at: '2027-01-05T10:00:00Z', landAt: '2027-01-13T10:00:00Z', extra: [{ kind: 'decided', station: 'accept', decision: 'accept', editsLeft: 2, at: '2027-01-06T10:00:00Z' }] });
  assert.strictEqual(figs([f]).medium.questions.editsLeft, 0);
});

test('both lanes divides by the items that landed, with a lane merge and an unlanded item', () => {
  const lane = { bySize: { small: [{ key: 'A#50', number: 50, closedAt: '2027-01-13T00:00:00Z', olderRelease: false, givenBack: false, order: null }], medium: [] }, givenBack: [] };
  assert.strictEqual(figs([item({ merged: false })], { lane }).small.bothLanes, (10 + 100) / 1);
});

test('no medium baseline: baseline and bar null', () => {
  const f = figs([item({ route: 'medium' })], { medium: { refused: 'no weights file' } }).medium;
  assert.deepStrictEqual([f.baseline, f.bar, f.barVerdict, f.bothLanes], [null, null, null, null]);
});

test('ceilings, reads cut, cache share and dearest', () => {
  const tok = (o) => ({ tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, ...o }, model: 'claude-sonnet-5-5' });
  const f = item({ route: 'medium', extra: [
    { kind: 'finished', station: 'build', step: 'implement', outcome: 'ceiling', worker: tok({ input: 10, cacheRead: 30 }) },
    { kind: 'finished', station: 'build', step: 'implement', outcome: 'passed', worker: tok({ input: 10, cacheRead: 50 }) },
    { kind: 'finished', station: 'review', step: 'read', outcome: 'passed', left: ['x'], worker: tok({}) },
  ] });
  f.pts = 77;
  const m = figs([f, item({ route: 'medium' })]).medium;
  assert.deepStrictEqual(m.ceilings.build, { ceiling: 1, of: 2 });
  assert.strictEqual(m.readsCut, 1);
  assert.strictEqual(m.cacheShare, 80 / 100);
  assert.deepStrictEqual(m.dearest, { key: f.key, points: 77 });
});

test('a window that is not on gives no figures', () => {
  assert.strictEqual(figs([], { window: { state: 'off' } }), null);
});

// ---- readLane (#7029 Task 4)
const { claimCommitMessage } = require(path.join(LIB, '..', 'issues', 'claims'));
const LANE_CALL = 'search closed issues and their closing pull requests';
const closer = (merged) => ({ __typename: 'PullRequest', number: 9, merged, mergedAt: merged ? '2027-01-15T00:00:00Z' : null });
const lnode = (number, o = {}) => ({
  number, closedAt: o.closedAt || '2027-01-15T10:00:00Z', stateReason: 'COMPLETED', parent: o.order ? { number: o.order } : null,
  labels: { nodes: [{ name: o.size || 'size:medium' }] },
  timelineItems: { nodes: [{ closer: o.closer === undefined ? closer(true) : o.closer }] },
  comments: { nodes: o.comments || [] },
});
const marker = (n, need = 'large', repoName = 'b') => `The engine gives this item back.\n<!-- engine-given-back ${repoName}#${n} ${need} -->`;
function lane({ nodes = [], fail, claims = {}, claimsFail, pageSize = 100, issueCount = nodes.length }) {
  const calls = [];
  return {
    calls,
    engineMatcher: () => (login) => login === 'engine',
    api(args, call) {
      calls.push({ args, call });
      if (call === 'read the claims branch') {
        if (claimsFail) return { stdout: null, failure: 'x', status: 500, error: 'HTTP 500' };
        return { stdout: Object.keys(claims).map((n) => JSON.stringify({ sha: 'sha' + n, message: claimCommitMessage(Number(n)), date: '2027-01-14T00:00:00Z' })).join('\n'), failure: null, status: null };
      }
      if (call === 'read the claim') {
        const n = args[0].match(/claims\/(?:.*?)(\d+)/)[1];
        return { stdout: JSON.stringify({ content: JSON.stringify(claims[n]), sha: 's' }), failure: null, status: null };
      }
      assert.strictEqual(call, LANE_CALL);
      if (fail) return { stdout: null, failure: 'x', status: 502, error: 'HTTP 502' };
      const cur = args.find((a) => a.startsWith('endCursor='));
      const from = cur ? Number(cur.slice('endCursor='.length)) : 0;
      const more = from + pageSize < nodes.length;
      return { stdout: JSON.stringify({ data: { search: { issueCount, pageInfo: { hasNextPage: more, endCursor: String(from + pageSize) }, nodes: nodes.slice(from, from + pageSize) } } }), failure: null, status: null };
    },
  };
}
const readIt = (g, o = {}) => rr.readLane({ githubFor: () => g, repos: ['a/b'], since: '2027-01-10T00:00:00Z', until: '2027-02-01T00:00:00Z', engineMerged: new Set(), givenBackKeys: new Set(), engineRelease: '6.197.0', ...o });
const keysOf = (l) => l.bySize.medium.map((x) => x.key);

test('readLane: a search past GitHub\'s 1,000-result cap is not read, not counted short', () => {
  assert.deepStrictEqual(readIt(lane({ nodes: [lnode(1)], issueCount: 1001 })), { notRead: 'the closed issues of a/b: the search holds 1001 issues, more than the 1000 GitHub answers' });
  assert.strictEqual(readIt(lane({ nodes: [lnode(1)], issueCount: 1000 })).bySize.medium.length, 1);
});

test('readLane: a given-back medium item closed by a merged session PR counts in merged and in given back', () => {
  const l = readIt(lane({ nodes: [lnode(5, { order: 77 })] }), { givenBackKeys: new Set(['a/b#5']) });
  assert.deepStrictEqual(keysOf(l), ['a/b#5']);
  assert.strictEqual(l.bySize.medium[0].order, 77);
  assert.strictEqual(l.bySize.medium[0].givenBack, true);
  assert.deepStrictEqual(l.givenBack.map((x) => x.key), ['a/b#5']);
});

test('readLane: small and medium split by size label, other sizes and times are left out', () => {
  const l = readIt(lane({ nodes: [lnode(1, { size: 'size:low' }), lnode(2), lnode(3, { size: 'size:high' }), lnode(4, { closedAt: '2027-01-09T00:00:00Z' }), lnode(6, { closedAt: '2027-02-02T00:00:00Z' })] }));
  assert.deepStrictEqual(l.bySize.small.map((x) => x.key), ['a/b#1']);
  assert.deepStrictEqual(keysOf(l), ['a/b#2']);
  assert.strictEqual(l.bySize.small[0].order, null);
});

test('readLane: an engine-merged issue is left out', () => {
  assert.deepStrictEqual(keysOf(readIt(lane({ nodes: [lnode(5), lnode(6)] }), { engineMerged: new Set(['a/b#5']) })), ['a/b#6']);
});

test('readLane: a closer that did not merge, or is no pull request, is left out', () => {
  assert.deepStrictEqual(keysOf(readIt(lane({ nodes: [lnode(5, { closer: closer(false) }), lnode(6, { closer: null }), lnode(7, { closer: { __typename: 'Commit' } })] }))), []);
});

test('readLane: the marker comment alone marks given back', () => {
  const l = readIt(lane({ nodes: [lnode(5, { comments: [{ body: marker(5), author: { login: 'engine' } }] })] }));
  assert.strictEqual(l.bySize.medium[0].givenBack, true);
  assert.deepStrictEqual(l.givenBack.map((x) => x.key), ['a/b#5']);
});

test('readLane: a marker comment by another account, or for another issue, does not', () => {
  const l = readIt(lane({ nodes: [lnode(5, { comments: [{ body: marker(5), author: { login: 'someone' } }] }), lnode(6, { comments: [{ body: marker(5), author: { login: 'engine' } }] })] }));
  assert.deepStrictEqual(l.bySize.medium.map((x) => x.givenBack), [false, false]);
  assert.deepStrictEqual(l.givenBack, []);
});

test('readLane: a given-back item whose issue is still open counts only in given back', () => {
  const l = readIt(lane({ nodes: [] }), { givenBackKeys: new Set(['a/b#8', 'c/d#9']) });
  assert.deepStrictEqual(l.bySize, { small: [], medium: [] });
  assert.deepStrictEqual(l.givenBack.map((x) => x.key), ['a/b#8']); // c/d is no repository of the window
});

test('readLane: pages are followed and one search is made per repository', () => {
  const g = lane({ nodes: [lnode(1), lnode(2), lnode(3)], pageSize: 2 });
  assert.deepStrictEqual(keysOf(readIt(g)), ['a/b#1', 'a/b#2', 'a/b#3']);
  assert.strictEqual(g.calls.filter((c) => c.call === LANE_CALL).length, 2);
  assert.ok(g.calls[0].args.some((a) => a === 'q=repo:a/b is:issue is:closed reason:completed closed:>=2027-01-10'));
});

test('readLane: a claim with no release is an older release, a newer one is not, a claim read failing is null', () => {
  const nodes = [lnode(5), lnode(6), lnode(7)];
  const claims = { 5: { runId: 'r', claimedAt: 'x' }, 6: { runId: 'r', release: '6.197.0' } };
  const l = readIt(lane({ nodes, claims }));
  assert.deepStrictEqual(l.bySize.medium.map((x) => x.olderRelease), [true, false, true]);
  const down = readIt(lane({ nodes, claimsFail: true }));
  assert.deepStrictEqual(down.bySize.medium.map((x) => x.olderRelease), [null, null, null]);
});

test('readLane: a search that fails is not read', () => {
  assert.deepStrictEqual(readIt(lane({ fail: true })), { notRead: 'HTTP 502' });
});

test('readLane: the engine account unreadable is not read', () => {
  const { GithubError } = require(path.join(LIB, 'claim'));
  const g = lane({ nodes: [lnode(5, { comments: [{ body: marker(5), author: { login: 'engine' } }] })] });
  g.engineMatcher = () => () => { throw new GithubError('the engine account', 'HTTP 401', { status: 401 }); };
  assert.deepStrictEqual(readIt(g), { notRead: 'HTTP 401' });
});

test('readLane: a date that does not parse is a programming fault', () => {
  assert.throws(() => readIt(lane({}), { since: 'soon' }), TypeError);
  assert.throws(() => readIt(lane({}), { until: undefined }), TypeError);
});

test('readLane: givenBack holds its own copies of the entries', () => {
  const l = readIt(lane({ nodes: [lnode(5)] }), { givenBackKeys: new Set(['a/b#5']) });
  assert.notStrictEqual(l.givenBack[0], l.bySize.medium[0]);
  assert.deepStrictEqual(l.givenBack[0], l.bySize.medium[0]);
});

// ---- Task 5: scoring, the all-in line, readyAt and the other acts ----
const run = (points, extra = {}) => ({ date: '2027-01-12', items: 'medium', of: 3, passes: 2, points, ...extra });
const entry = (runs, extra = {}) => ({ hash: 'h', scored: [], files: {}, runs, ...extra });
const stampsOf = (routes, history = {}) => ({ ok: true, v: 2, routes, history });

test('scoring sums every entry, history included', () => {
  const s = rr.scoringFigures(stampsOf({ medium: entry([run(12.4)]), small: entry([run(1.8, { items: 'small' })]) }, { medium: [entry([run(3.7)]), entry([run(6.2)], { attempt: 2 })] }));
  assert.strictEqual(s.entries.length, 4);
  assert.strictEqual(s.total, 24.1);
  assert.deepStrictEqual(s.entries.map((e) => e.points), [3.7, 6.2, 12.4, 1.8]);
});

test('scoring labels: route, other items, attempt, run count', () => {
  const s = rr.scoringFigures(stampsOf({ medium: entry([run(1), run(2)], { attempt: 2 }), small: entry([run(1, { items: 'medium' })]) }));
  assert.strictEqual(s.entries[0].label, 'the medium route, attempt 2, two runs');
  assert.strictEqual(s.entries[1].label, 'the small route on the medium items');
});

test('a legacy null-points run is not recorded and adds 0', () => {
  const s = rr.scoringFigures(stampsOf({ small: entry([run(null, { items: 'small', passes: null })], { legacy: true }), medium: entry([run(2.5), run(null)]) }));
  assert.deepStrictEqual(s.entries.map((e) => e.points), [null, 2.5]); // small's legacy run was not recorded; medium's null run adds 0
});

test('scoring: an entry of only null runs has null points; unreadable stamps are not read', () => {
  const s = rr.scoringFigures(stampsOf({ small: entry([run(null, { items: 'small' })]) }));
  assert.deepStrictEqual(s.entries.map((e) => e.points), [null]);
  assert.strictEqual(s.total, 0);
  assert.deepStrictEqual(rr.scoringFigures({ ok: false, error: 'scored.json is missing' }), { notRead: 'scored.json is missing' });
});

const mediumCol = (o = {}) => ({ spend: 14.2, givenBack: 3, engineMerged: 20, laneMerged: 3, laneGivenMerged: 3, ...o });
const allIn = (o = {}) => rr.allInFigures({ medium: mediumCol(), scoring: { total: 24.1 }, mediumBase: { median: 5.2, count: 9, date: '2027-01-01' }, window: { open: true }, ...o });

test('all in: 14.2 + 24.1 + 3 x 5.2 over 23 is 2.34, met against 2.60', () => {
  const a = allIn();
  assert.strictEqual(a.givenBackCost, 15.6);
  assert.strictEqual(a.mergedByEither, 23);
  assert.strictEqual(a.guard, 2.6);
  assert.strictEqual(Math.round(a.perItem * 100) / 100, 2.34);
  assert.strictEqual(a.verdict, 'met');
});

test('all in: the total is rounded to a tenth, so a float tail never prints', () => {
  const a = allIn({ medium: mediumCol({ spend: 0.1, givenBack: 0, laneGivenMerged: 0, engineMerged: 1 }), scoring: { total: 0.2 } });
  assert.strictEqual(a.total, 0.3); // 0.1 + 0.2 is 0.30000000000000004
  assert.strictEqual(a.givenBackCost, 0);
});

test('one more score of 6.2 makes 2.61, not met', () => {
  const a = allIn({ scoring: { total: 30.3 } });
  assert.strictEqual(Math.round(a.perItem * 100) / 100, 2.61);
  assert.strictEqual(a.verdict, 'not met');
});

test('after the window\'s end the all-in prints no verdict', () => {
  assert.strictEqual(allIn({ window: { open: false } }).verdict, null);
});

test('no medium baseline, or a refused one: no all-in verdict', () => {
  assert.strictEqual(allIn({ mediumBase: null }).verdict, null);
  assert.strictEqual(allIn({ mediumBase: { refused: 'x' } }).verdict, null);
  assert.strictEqual(allIn({ mediumBase: null }).givenBackCost, null);
});

test('all in: a session-lane merge the engine never took is not counted, a given-back one is', () => {
  const a = allIn({ medium: mediumCol({ engineMerged: 20, laneMerged: 5, laneGivenBack: 3, laneGivenMerged: 3 }) });
  assert.strictEqual(a.mergedByEither, 23);
  assert.strictEqual(allIn({ medium: mediumCol({ laneMerged: 5, laneGivenMerged: 2 }) }).mergedByEither, 22);
});

test('all in: the real routeFigures medium column feeds the all-in line', () => {
  const gb = () => item({ route: 'medium', extra: [{ kind: 'given-back', need: 'large', where: 'plan', points: 3 }], merged: false });
  const list = [...many(2, { route: 'medium' }), gb()];
  const lane = { bySize: { small: [], medium: [{ key: list[2].key, number: 9, closedAt: '2027-01-14T00:00:00Z', olderRelease: false, givenBack: true, order: null }] }, givenBack: [{ key: list[2].key }] };
  const medium = figs(list, { lane }).medium;
  assert.strictEqual(medium.spend, 30);
  const a = rr.allInFigures({ medium, scoring: { total: 10 }, mediumBase: { median: 20 }, window: { open: true } });
  assert.strictEqual(a.building, 30);
  assert.strictEqual(a.givenBackCost, 20);
  assert.strictEqual(a.mergedByEither, 3);
  assert.strictEqual(a.total, 60);
  assert.strictEqual(a.perItem, 20);
  assert.strictEqual(a.verdict, 'not met'); // 20 against a guard of 10
});

test('laneGivenMerged: a lane merge marked given back counts only for an item the engine took in the window', () => {
  const taken = item({ route: 'medium' });
  const lane = { bySize: { small: [], medium: [
    { key: taken.key, number: 1, closedAt: '2027-01-14T00:00:00Z', olderRelease: false, givenBack: true, order: null },
    { key: 'A#900', number: 900, closedAt: '2027-01-14T00:00:00Z', olderRelease: false, givenBack: true, order: null }] }, givenBack: [] };
  assert.strictEqual(figs([taken], { lane }).medium.laneGivenMerged, 1);
});

test('all in: the lane unread still prints the cost, only the divisor needs it', () => {
  const a = allIn({ medium: mediumCol({ laneGivenMerged: null }) });
  assert.strictEqual(a.givenBackCost, 15.6);
  assert.strictEqual(a.total, 53.9);
  assert.strictEqual(a.perItem, null);
  assert.strictEqual(a.verdict, null);
});

test('all in: nothing merged or the lane unread gives no per item and no verdict', () => {
  assert.strictEqual(allIn({ medium: mediumCol({ engineMerged: 0, laneMerged: 0, laneGivenMerged: 0 }) }).perItem, null);
  const a = allIn({ medium: mediumCol({ laneGivenMerged: null }) });
  assert.strictEqual(a.perItem, null);
  assert.strictEqual(a.verdict, null);
});

function eventsGithub(byNumber, fail) {
  const calls = [];
  return {
    calls,
    api(args, call) {
      calls.push({ args, call });
      assert.strictEqual(call, 'read the history of an issue');
      if (fail) return { stdout: null, failure: 'x', status: 403, error: 'HTTP 403' };
      const n = Number(/issues\/(\d+)\/events/.exec(args[0])[1]);
      return { stdout: (byNumber[n] || []).map((e) => JSON.stringify({ id: e.id, event: e.event, label: e.label ? { name: e.label } : null, actor: { login: 'x' }, created_at: e.at })).join('\n'), failure: null, status: null };
    },
  };
}

test('readyAtOf: the first ready label\'s time, null when never labelled, notRead on a failed read', () => {
  const g = eventsGithub({
    1: [{ id: 1, event: 'labeled', label: 'bug', at: day(2) }, { id: 2, event: 'labeled', label: 'ready', at: day(3) }, { id: 3, event: 'labeled', label: 'ready', at: day(5) }],
    2: [{ id: 4, event: 'labeled', label: 'bug', at: day(2) }],
  });
  const m = rr.readyAtOf({ githubFor: () => g, issues: [{ slug: 'a/b', number: 1 }, { slug: 'a/b', number: 2 }] });
  assert.strictEqual(m.get('a/b#1'), day(3));
  assert.strictEqual(m.get('a/b#2'), null);
  assert.strictEqual(g.calls.length, 2);
  assert.deepStrictEqual(rr.readyAtOf({ githubFor: () => eventsGithub({}, true), issues: [{ slug: 'a/b', number: 1 }] }), { notRead: 'HTTP 403' });
});

const win = { state: 'on', start: day(10), earliest: day(9), end: day(20), open: true, repos: ['a/b'] };

test('made ready counts only times in the window; scores started counts runs dated in it', () => {
  const readyAt = new Map([['a/b#1', day(12)], ['a/b#2', day(3)], ['a/b#3', null], ['a/b#4', day(19)]]);
  const stamps = stampsOf({ medium: entry([run(1, { date: '2027-01-12' }), run(1, { date: '2027-01-02' })]) }, { medium: [entry([run(1, { date: '2027-01-20' })])] });
  const g = fake({ commits: [{ sha: 'c3', at: day(15), text: '{}' }, { sha: 'c2', at: day(11), text: '{}' }, { sha: 'c1', at: day(2), text: '{}' }] });
  const o = rr.readOtherActs({ githubFor: () => g, repos: ['a/b'], window: win, stamps, readyAt });
  assert.deepStrictEqual(o, { madeReady: 2, scoresStarted: 2, stampsCommitted: 2 });
});

test('other acts: a failed read marks only its own act, a notRead readyAt or stamps likewise', () => {
  const g = fake({ commits: [], fail: true });
  const o = rr.readOtherActs({ githubFor: () => g, repos: ['a/b'], window: win, stamps: { ok: false, error: 'scored.json is missing' }, readyAt: { notRead: 'HTTP 500' } });
  assert.deepStrictEqual(o, { madeReady: { notRead: 'HTTP 500' }, scoresStarted: { notRead: 'scored.json is missing' }, stampsCommitted: { notRead: 'HTTP 403' } });
});

// ---- doorFigures (Task 6) ----
const dk = (list) => ({ items: new Map(list.map((f) => [f.key, f])), events: list.flatMap((f) => f.events) });
const entryOf = (f, o = {}) => ({ key: f.key, number: f.number, closedAt: '2027-01-15T00:00:00Z', order: null, olderRelease: false, givenBack: false, ...o });
const door = (list, o = {}) => rr.doorFigures({ claims: [], engineRelease: '6.197.0', facts: dk(list), window: WIN, lane: { bySize: { small: [], medium: [] }, givenBack: [] }, small: { median: 1.918 }, medium: { median: 5.2 }, editLeftOpen: 0, setAside: new Map(), now: NOW, ...o });
const gb = (need, where = 'build') => ({ kind: 'given-back', need, where, points: 1, at: '2027-01-13T10:00:00Z' });

test('door: given back by need and where, costed at the baseline medians', () => {
  const list = [
    ...Array.from({ length: 3 }, () => item({ route: 'medium', merged: false, extra: [gb('network')] })),
    ...Array.from({ length: 2 }, () => item({ route: 'small', merged: false, extra: [gb('large', 'plan')] })),
  ];
  const d = door(list).givenBack;
  assert.strictEqual(d.byNeed.network, 3);
  assert.strictEqual(d.byNeed.large, 2);
  assert.strictEqual(d.build, 3);
  assert.strictEqual(d.plan, 2);
  assert.strictEqual(d.mediumCount, 3);
  assert.strictEqual(d.smallCount, 2);
  assert.strictEqual(d.mediumCost, 15.6);
  assert.strictEqual(d.smallCost, 3.8);
  assert.deepStrictEqual(Object.keys(d.byNeed), [...require(path.join(LIB, 'report')).DOOR_NEEDS]);
});

test('door: given-back events outside the window are not counted; no baseline gives no cost', () => {
  const out = item({ route: 'medium', merged: false, extra: [{ ...gb('network'), at: '2027-03-01T00:00:00Z' }] });
  const d = door([out], { medium: null }).givenBack;
  assert.strictEqual(d.byNeed.network, 0);
  assert.strictEqual(d.mediumCost, null);
});

test('door: held with a need the table does not name groups the builder\'s words', () => {
  const held = (t) => item({ route: 'small', merged: false, extra: [{ kind: 'held', reason: 'plan', text: t }] });
  const d = door([held('The engine holds.\nThe builder says, not checked: needs a docker daemon'), held('The builder says, not checked: needs a docker daemon'), held('The builder says, not checked: needs a key'), held('no marker here')]);
  assert.deepStrictEqual(d.unnamedNeeds, { count: 3, words: [['needs a docker daemon', 2], ['needs a key', 1]] });
});

test('door: sent back groups the engine\'s own note; edits left and set aside are counted', () => {
  const a = item({ route: 'small', extra: [{ kind: 'sent-back', to: 'build', reason: 'x', note: 'too many files' }, { kind: 'sent-back', to: 'build', reason: 'x', note: 'too many files' }, { kind: 'sent-back', to: 'build', reason: 'x' }, { kind: 'decided', decision: 'accept', editsLeft: 2 }] });
  const b = item({ route: 'small', merged: false, extra: [{ kind: 'sent-back', to: 'build', reason: 'x', note: 'a limit' }] });
  const d = door([a, b], { editLeftOpen: 4 });
  assert.deepStrictEqual(d.sentBackNotes, [['too many files', 2], ['a limit', 1]]);
  assert.strictEqual(d.editsLeft, 2);
  assert.strictEqual(d.editIssuesOpen, 4);
});

test('door: the items the door left for the session lane, by the engine\'s latest refusal reason in the window, largest first', () => {
  const mk = (...refusals) => item({ route: 'small', merged: false, extra: refusals.map(([r, at]) => ({ kind: 'refused', reason: r, ...(at ? { at } : {}) })) });
  const l = [
    mk(['large']), mk(['large'], ['not-small']), mk(['large']), mk(['large']), mk(['body-too-long']), mk(['conventions-too-long']),
    mk(['edit-left']), // an item that waits, not one for the session lane
    mk(['large', '2027-01-05T00:00:00Z']), // refused before the window
    mk(['large'], ['blocked', '2027-01-14T00:00:00Z']), // its latest refusal in the window is one that waits
  ];
  // no lane entry is needed: the lane is read from GitHub, the items the door left are in the events
  assert.deepStrictEqual(door(l).laneByReason, [['large', 3], ['too long', 2], ['not small', 1]]);
  assert.deepStrictEqual(door(l, { lane: { notRead: 'HTTP 403' } }).laneByReason, [['large', 3], ['too long', 2], ['not small', 1]]);
});

test('door: waited for a session pull over a day', () => {
  const refused = (at, reason = 'large') => item({ route: 'small', merged: false, at, extra: [{ kind: 'refused', reason, at }] });
  const slow = refused('2027-01-14T00:00:00Z');
  const quick = refused('2027-01-15T00:00:00Z');
  const claims = [
    { key: slow.key, claimedAt: '2027-01-15T07:00:00Z', release: '6.100.0' },
    { key: quick.key, claimedAt: '2027-01-15T02:00:00Z', release: '6.197.0' },
  ];
  assert.deepStrictEqual(door([slow, quick], { claims, engineRelease: '6.197.0' }).waitedOverDay, { count: 1, longestMs: 31 * 3600e3, lastClaimOlder: true });
});

test('door: an unclaimed refusal waits to now; the engine\'s own waits are not the session lane\'s', () => {
  const refused = (at, reason) => item({ route: 'small', merged: false, at, extra: [{ kind: 'refused', reason, at }] });
  const open = refused('2027-01-18T00:00:00Z', 'large'); // to now (2027-01-20): 48 h
  const waits = refused('2027-01-14T00:00:00Z', 'blocked');
  assert.deepStrictEqual(door([open, waits], { claims: [], engineRelease: '6.197.0' }).waitedOverDay, { count: 1, longestMs: 48 * 3600e3, lastClaimOlder: null });
});

test('door: a claim within 2 h and a refusal with no claim waiting to now', () => {
  const a = item({ route: 'small', merged: false, at: '2027-01-15T00:00:00Z', extra: [{ kind: 'refused', reason: 'large', at: '2027-01-15T00:00:00Z' }] });
  const c = [{ key: a.key, claimedAt: '2027-01-15T02:00:00Z', release: '6.197.0' }];
  assert.deepStrictEqual(door([a], { claims: c, engineRelease: '6.197.0' }).waitedOverDay, { count: 0, longestMs: 0, lastClaimOlder: false });
  assert.strictEqual(door([a], { claims: [], engineRelease: '6.197.0' }).waitedOverDay.count, 1);
  assert.strictEqual(door([a], { claims: [], engineRelease: '6.197.0' }).waitedOverDay.lastClaimOlder, null);
});

test('door: claims not read give not read for the wait row only', () => {
  const d = door([], { claims: { notRead: 'HTTP 403' } });
  assert.deepStrictEqual(d.waitedOverDay, { notRead: 'HTTP 403' });
  assert.deepStrictEqual(d.laneByReason, []);
});


test('readSessionClaims: key, claimedAt and release per claim; a failed read is notRead; no claimedAt is skipped', () => {
  const none = { api: () => ({ stdout: null, failure: 'x', status: 403, error: 'HTTP 403' }) };
  assert.deepStrictEqual(rr.readSessionClaims({ githubFor: () => none, repos: ['a/b'], since: day(1) }), { notRead: 'HTTP 403' });
  const gone = { api: () => ({ stdout: null, failure: 'x', status: 404, error: 'HTTP 404' }) };
  assert.deepStrictEqual(rr.readSessionClaims({ githubFor: () => gone, repos: ['a/b'], since: day(1) }), []);
});

function issuesGithub({ byRepo, fail }) {
  const calls = [];
  return { calls, engineMatcher: () => (login) => login === 'engine', api(args, call) {
    calls.push({ args, call });
    if (call === 'read the history of an issue') return { stdout: JSON.stringify({ id: 1, event: 'labeled', label: { name: 'edit-left' }, actor: { login: 'engine' }, created_at: '2027-01-18T00:00:00Z' }), failure: null, status: null };
    assert.strictEqual(call, 'list open issues');
    if (fail) return { stdout: null, failure: 'x', status: 403, error: 'HTTP 403' };
    const nodes = byRepo.map((labels, i) => ({ number: i + 1, title: 't', labels: { nodes: labels.map((name) => ({ name })) }, parent: null, subIssues: { totalCount: 0 } })).filter((n) => n.labels.nodes.some((l) => l.name === 'edit-left')); // the list asks GitHub for the label
    return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }), failure: null, status: null };
  } };
}

test('readEditLeft: lists open issues carrying edit-left across repositories, one list call per repository', () => {
  const g = issuesGithub({ byRepo: [['edit-left'], ['bug'], ['edit-left', 'x']] });
  const got = rr.readEditLeft({ githubFor: () => g, repos: ['a/b', 'c/d'] });
  assert.deepStrictEqual(got.map((x) => [x.repo, x.number]), [['a/b', 1], ['a/b', 3], ['c/d', 1], ['c/d', 3]]);
  assert.strictEqual(g.calls.filter((c) => c.call === 'list open issues').length, 2);
});

test('an edit-left read failing is not read only for its row, and the door counts the list', () => {
  const n = rr.readEditLeft({ githubFor: () => issuesGithub({ byRepo: [], fail: true }), repos: ['a/b'] });
  assert.deepStrictEqual(n, { notRead: 'HTTP 403' });
  const a = item({ route: 'small', extra: [{ kind: 'decided', decision: 'accept', editsLeft: 1 }] });
  const d = door([a], { editLeftOpen: n });
  assert.deepStrictEqual(d.editIssuesOpen, { notRead: 'HTTP 403' });
  assert.strictEqual(d.editsLeft, 1);
  assert.strictEqual(door([a], { editLeftOpen: [{ number: 1 }, { number: 2 }] }).editIssuesOpen, 2);
});

function claimsGithub(claims, files) {
  return { api(args, call) {
    const a = args[0];
    if (call === 'read the claims branch') return { stdout: claims.map((c) => JSON.stringify({ sha: c.sha, message: c.message, date: '2027-01-15T00:00:00Z' })).join('\n'), failure: null, status: null };
    const sha = /ref=(\w+)/.exec(a)[1];
    return { stdout: JSON.stringify({ content: files[sha], sha }), failure: null, status: null };
  } };
}

test('readSessionClaims: key matches the facts key, claimedAt and release come through, a null claimedAt is skipped', () => {
  const blob = (o) => JSON.stringify(o);
  const g = claimsGithub([{ sha: 'aaa', message: 'Claim issue #7' }, { sha: 'bbb', message: 'Claim issue #8' }],
    { aaa: blob({ runId: 'sess-1', claimedAt: '2027-01-15T01:00:00Z', release: '6.100.0' }), bbb: blob({ runId: 'sess-2' })});
  const got = rr.readSessionClaims({ githubFor: () => g, repos: ['a/b'], since: day(1) });
  assert.deepStrictEqual(got, [{ key: 'a/b#7', claimedAt: '2027-01-15T01:00:00Z', release: '6.100.0' }]);
  assert.strictEqual(got[0].key, item({ repo: 'a/b', n: 7, route: 'small' }).key); // the facts key format
});

test('door: points of the given-back events pass through', () => {
  const d = door([item({ route: 'medium', merged: false, extra: [{ ...gb('network'), points: 2.5 }] })]).givenBack;
  assert.strictEqual(d.points, 2.5);
});

// ---- the set-aside reading: stopped while held, labelled set-aside in between ----
// An issue's label history, each change by `by` (default admin1); `permissions`: login -> the permission GitHub answers (default admin).
function historyGithub(byNumber, fail, { permissions = {} } = {}) {
  const calls = [];
  return { calls, engineMatcher: () => (login) => login === 'engine', api(args, call) {
    calls.push(call);
    if (call === 'read a commenter\'s permission') {
      const login = /collaborators\/([^/]+)\/permission/.exec(args[0])[1];
      const p = Object.hasOwn(permissions, login) ? permissions[login] : 'admin';
      return p === null ? { stdout: null, failure: 'x', status: 502, error: 'HTTP 502' } : { stdout: JSON.stringify({ permission: p, role_name: p }), failure: null, status: null };
    }
    assert.strictEqual(call, 'read the history of an issue');
    if (fail) return { stdout: null, failure: 'x', status: 403, error: 'HTTP 403' };
    const n = Number(/issues\/(\d+)\/events/.exec(args[0])[1]);
    return { stdout: (byNumber[n] || []).map((e, i) => JSON.stringify({ id: i + 1, event: e.event || 'labeled', label: { name: e.label }, actor: { login: e.by || 'admin1', type: 'User' }, created_at: e.at })).join('\n'), failure: null, status: null };
  } };
}
const heldStop = (n, { stop = true } = {}) => item({ repo: 'a/b', n, route: 'small', merged: false, extra: [{ kind: 'held', reason: 'plan', at: '2027-01-13T00:00:00Z' }, ...(stop ? [{ kind: 'decided', decision: 'stop', at: '2027-01-13T06:00:00Z' }] : [])] });
// the set-aside labels read (readSetAside), then the door's count from them
const asideOf = (list, g) => door(list, { setAside: rr.readSetAside({ githubFor: () => g, facts: dk(list), window: WIN }) }).setAside;
const historyReads = (g) => g.calls.filter((c) => c === 'read the history of an issue').length;

test('door: set aside counts items stopped at a hold with a set-aside label an admin put on between', () => {
  const list = [heldStop(901), heldStop(902), heldStop(903), heldStop(904, { stop: false })];
  const g = historyGithub({ 901: [{ label: 'set-aside', at: '2027-01-13T03:00:00Z' }], 902: [{ label: 'set-aside', at: '2027-01-12T00:00:00Z' }], 903: [{ label: 'bug', at: '2027-01-13T03:00:00Z' }], 904: [{ label: 'set-aside', at: '2027-01-13T03:00:00Z' }] });
  assert.strictEqual(asideOf(list, g), 1);
  assert.strictEqual(historyReads(g), 3); // only the stopped-while-held items are read, once each
  assert.strictEqual(g.calls.filter((c) => c === 'read a commenter\'s permission').length, 1, 'a labeler\'s permission is read once per repository');
});

test('door: set aside reads the time between the hold and the stop, and only a hold the stop answers', () => {
  const stopAt = '2027-01-13T06:00:00Z';
  const at = (n, label, when) => historyGithub({ [n]: [{ label, at: when }] });
  // a label put on after the stop is not counted; one at the hold or at the stop is
  assert.strictEqual(asideOf([heldStop(910)], at(910, 'set-aside', '2027-01-13T06:00:01Z')), 0);
  assert.strictEqual(asideOf([heldStop(911)], at(911, 'set-aside', stopAt)), 1);
  assert.strictEqual(asideOf([heldStop(912)], at(912, 'set-aside', '2027-01-13T00:00:00Z')), 1);
  assert.strictEqual(asideOf([heldStop(913)], at(913, 'set-aside', '2027-01-12T23:59:59Z')), 0);
  // another decision between the hold and the stop: the stop did not answer the hold, so the item is skipped without a read
  const other = item({ repo: 'a/b', n: 914, route: 'small', merged: false, extra: [{ kind: 'held', reason: 'plan', at: '2027-01-13T00:00:00Z' }, { kind: 'decided', decision: 'continue', at: '2027-01-13T02:00:00Z' }, { kind: 'decided', decision: 'stop', at: stopAt }] });
  const g = at(914, 'set-aside', '2027-01-13T03:00:00Z');
  assert.strictEqual(asideOf([other], g), 0);
  assert.strictEqual(g.calls.length, 0);
  // a stop with no hold before it is not a set-aside either
  const bare = item({ repo: 'a/b', n: 915, route: 'small', merged: false, extra: [{ kind: 'decided', decision: 'stop', at: stopAt }] });
  const g2 = at(915, 'set-aside', '2027-01-13T03:00:00Z');
  assert.strictEqual(asideOf([bare], g2), 0);
  assert.strictEqual(g2.calls.length, 0);
});

test('door: set aside counts only an admin\'s last change of the label, as admin-labels.js reads it', () => {
  // a person without admin rights put it on: not counted
  assert.strictEqual(asideOf([heldStop(920)], historyGithub({ 920: [{ label: 'set-aside', at: '2027-01-13T03:00:00Z', by: 'writer' }] }, false, { permissions: { writer: 'write' } })), 0);
  // a bot put it on: not counted
  const bot = historyGithub({});
  bot.api = ((api) => (args, call) => (call === 'read the history of an issue'
    ? { stdout: JSON.stringify({ id: 1, event: 'labeled', label: { name: 'set-aside' }, actor: { login: 'some-bot[bot]', type: 'Bot' }, created_at: '2027-01-13T03:00:00Z' }), failure: null, status: null }
    : api(args, call)))(bot.api);
  assert.strictEqual(asideOf([heldStop(921)], bot), 0);
  // an admin put it on, then took it off: the last change is off
  assert.strictEqual(asideOf([heldStop(922)], historyGithub({ 922: [{ label: 'set-aside', at: '2027-01-13T03:00:00Z' }, { label: 'set-aside', at: '2027-01-13T04:00:00Z', event: 'unlabeled' }] })), 0);
  // a labeler whose permission cannot be read: not read, never zero
  const unread = asideOf([heldStop(923)], historyGithub({ 923: [{ label: 'set-aside', at: '2027-01-13T03:00:00Z', by: 'who' }] }, false, { permissions: { who: null } }));
  assert.match(unread.notRead, /set-aside label of a\/b#923: the labeler's permission could not be read \(who\)/);
});

test('door: a failed issue-history read makes only set aside not read', () => {
  const d = door([heldStop(905)], { setAside: rr.readSetAside({ githubFor: () => historyGithub({}, true), facts: dk([heldStop(905)]), window: WIN }) });
  assert.deepStrictEqual(d.setAside, { notRead: 'HTTP 403' });
  assert.strictEqual(d.givenBack.smallCount, 0);
  assert.deepStrictEqual(door([heldStop(906)], { setAside: undefined }).setAside, { notRead: 'the set-aside labels were not read' });
});


// ---- Task 7: yours to do, main failed in the engine, the sandbox check ----
const madeDirs = [];
test.after(() => { for (const d of madeDirs) fsT.rmSync(d, { recursive: true, force: true }); });
const basesDir = (repos) => {
  const dir = fsT.mkdtempSync(path.join(osT.tmpdir(), 'rr-bases-'));
  madeDirs.push(dir);
  fsT.writeFileSync(path.join(dir, 'bases.json'), JSON.stringify({ v: 1, repos }));
  return dir;
};
const wait = (at, changed, repo = 'a/b', base = 'abc1234def') => ({ kind: 'waiting', repo, item: null, reason: 'setup', cause: 'base-failed', changed, base, at });
const cleared = (at, repo = 'a/b') => ({ kind: 'cleared', repo, item: null, reason: 'setup', cause: 'base-failed', at });
const failFacts = (events, list = []) => ({ items: new Map(list.map((f) => [f.key, f])), events: [...events, ...list.flatMap((f) => f.events)] });
const READY = new Map([['a/b#50', '2027-01-14T10:00:00Z']]);
const marked = (number, sha, changed = 'main') => ({ number, body: `The base fails.\n<!-- engine-base-failed b ${sha} ${changed} -->` });
// the search of the failing-base issues: one paged call per repository
function searchGithub(found, { fail } = {}) {
  const calls = [];
  return { calls, api(args, call) {
    calls.push({ args, call });
    assert.strictEqual(call, 'search issues');
    if (fail) return { stdout: null, failure: 'x', status: 403, error: 'HTTP 403' };
    return { stdout: JSON.stringify({ total_count: found.length, incomplete_results: false, items: found }), failure: null, status: null };
  } };
}
// the failing-base rows from the markers readRoute searched (readMarkerIssues), for the repositories of the bases handed in
const failDays = (events, repos, over = {}) => {
  const g = over.github || searchGithub(over.found || [marked(50, 'abc1234')]);
  const markerIssues = over.markerIssues || rr.readMarkerIssues({ githubFor: () => g, repos: Object.keys(repos) });
  return rr.failingDays({ facts: failFacts(events, over.list), window: WIN, bases: { dir: basesDir(repos) }, readyAt: READY, now: NOW, ...over, markerIssues });
};
const fix = (issue, extra = {}) => ({ issue, pr: 900 + issue, head: 'abc' + issue, ...extra });

test('failingDays: the issues found by the marker, handed in, are used and the repository is not searched again', () => {
  const g = searchGithub([]);
  const markerIssues = new Map([['a/b', new Map([['abc1234', 50]])]]);
  const d = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { lastPass: null, failing: null } }, { github: g, markerIssues });
  assert.strictEqual(d.issues[0].number, 50);
  assert.strictEqual(d.issues[0].readyAfterMs, Date.parse(READY.get('a/b#50')) - Date.parse(day(13)));
  assert.strictEqual(g.calls.length, 0);
  const bad = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { lastPass: null, failing: null } }, { github: g, markerIssues: new Map([['a/b', { notRead: 'HTTP 403' }]]) });
  assert.deepStrictEqual(bad, { notRead: 'HTTP 403' });
  // a repository with an episode in the window that was not searched is not read: failingDays reads nothing itself
  const missing = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { lastPass: null, failing: null } }, { github: g, markerIssues: new Map() });
  assert.deepStrictEqual(missing, { notRead: 'the failing-base issues of a/b were not searched' });
  assert.strictEqual(g.calls.length, 0);
});

test('failingBaseIssues: a search past GitHub\'s cap, or one GitHub says is incomplete, is not read', () => {
  const page = (o) => ({ api: () => ({ stdout: JSON.stringify({ total_count: 1, incomplete_results: false, items: [marked(50, 'abc1234')], ...o }), failure: null, status: null }) });
  assert.strictEqual(rr.failingBaseIssues({ github: page({}), slug: 'a/b' }).get('abc1234'), 50);
  assert.throws(() => rr.failingBaseIssues({ github: page({ total_count: 1200 }), slug: 'a/b' }), /GitHub holds 1200, more than the 1 it answered/);
  assert.throws(() => rr.failingBaseIssues({ github: page({ incomplete_results: true }), slug: 'a/b' }), /incomplete/);
  assert.deepStrictEqual(rr.readMarkerIssues({ githubFor: () => page({ total_count: 1200 }), repos: ['a/b'] }).get('a/b').notRead, 'the failing-base issues of a/b: GitHub holds 1200, more than the 1 it answered');
});

test('two fixRuns rows after the base passed print 2 rounds', () => {
  const g = searchGithub([marked(50, 'abc1234')]);
  const d = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { lastPass: null, failing: null, fixRuns: { 50: [fix(50), { ...fix(50), pr: 951 }] } } }, { github: g });
  assert.strictEqual(d.issues.length, 1);
  assert.strictEqual(d.issues[0].number, 50);
  assert.strictEqual(d.issues[0].rounds, 2);
  assert.strictEqual(d.mainChanged, 1);
  assert.strictEqual(d.machineChanged, 0);
  assert.strictEqual(g.calls.length, 1);
  assert.ok(decodeURIComponent(g.calls[0].args[0]).includes('repo:a/b'));
  assert.ok(decodeURIComponent(g.calls[0].args[0]).includes('engine-base-failed'));
});

test('rows with no points field print points not recorded, rows with points print their sum', () => {
  const none = failDays([wait(day(13), 'machine'), cleared(day(15))], { 'a/b': { failing: null, fixRuns: { 50: [fix(50)] } } });
  assert.strictEqual(none.issues[0].points, null);
  assert.strictEqual(none.machineChanged, 1);
  const some = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { failing: null, fixRuns: { 50: [fix(50, { points: 1.5 }), { ...fix(50), pr: 2, points: 2 }, { ...fix(50), pr: 3 }] } } });
  assert.strictEqual(some.issues[0].points, 3.5);
});

test('failing days: each episode is tied to its issue by the marker, not by position', () => {
  // the issue numbers run against the episodes' order, the episode no marker names comes first, and a marker of another repository sits on the lowest number
  const found = [marked(52, 'aaa1111'), marked(51, 'bbb2222', 'machine'), marked(50, 'ccc3333', 'cannot-tell'), { number: 40, body: '<!-- engine-base-failed other aaa1111 main -->' }];
  const repos = { 'a/b': { failing: null, fixRuns: { 52: [fix(52), { ...fix(52), pr: 2 }], 50: [fix(50), { ...fix(50), pr: 3 }, { ...fix(50), pr: 4 }] } } };
  const d = failDays([
    wait(day(13), 'main', 'a/b', 'ddd4444ffff'), cleared('2027-01-13T12:00:00Z'),
    wait(day(15), 'main', 'a/b', 'aaa1111ffff'), cleared(day(16)),
    wait(day(17), 'machine', 'a/b', 'bbb2222ffff'), cleared(day(18)),
    wait(day(19), 'cannot-tell', 'a/b', 'ccc3333ffff'), cleared(day(20)),
  ], repos, { found });
  assert.deepStrictEqual(d.issues.map((r) => [r.number, r.rounds, r.points]), [[null, null, null], [52, 2, null], [51, 0, null], [50, 3, null]]);
  assert.strictEqual(d.mainChanged, 2);
  assert.strictEqual(d.machineChanged, 1);
});

test('failing days: an episode starts at its first base-failed wait, a cannot-tell one included', () => {
  const d = failDays([wait(day(13), 'cannot-tell'), wait(day(14), 'main'), cleared(day(15))], { 'a/b': { failing: null, fixRuns: { 50: [fix(50)] } } });
  assert.strictEqual(d.issues.length, 1);
  assert.strictEqual(d.issues[0].readyAfterMs, Date.parse('2027-01-14T10:00:00Z') - Date.parse(day(13)));
  assert.strictEqual(d.issues[0].keptMs, 2 * 86400e3);
  assert.strictEqual(d.mainChanged, 1);
});

test('failing days: kept items are exact, a landed item and an item held at the start are not kept', () => {
  const taken = (n, extra = []) => item({ repo: 'a/b', n, route: 'small', merged: false, extra });
  const open = taken(7, [{ kind: 'held', reason: 'plan', at: day(14) }]); // asked inside the episode
  const heldBefore = taken(8, [{ kind: 'held', reason: 'plan', at: '2027-01-12T09:00:00Z' }]); // hold open at the start
  const answered = taken(9, [{ kind: 'held', reason: 'plan', at: '2027-01-12T09:00:00Z' }, { kind: 'decided', decision: 'accept', at: '2027-01-12T10:00:00Z' }]);
  const landed = item({ repo: 'a/b', n: 10, route: 'small', merged: true }); // lands at its own time, long before the episode
  const elsewhere = item({ repo: 'c/d', n: 11, route: 'small', merged: false });
  const d = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { failing: null, fixRuns: { 50: [fix(50)] } } }, { list: [open, heldBefore, answered, landed, elsewhere] });
  const row = d.issues[0];
  assert.strictEqual(row.itemsKept, 2); // open and answered
  assert.strictEqual(row.keptMs, 2 * 86400e3);
  assert.strictEqual(row.questions, 1);
  const noReady = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { failing: null, fixRuns: { 50: [fix(50)] } } }, { readyAt: new Map([['a/b#50', null]]) });
  assert.strictEqual(noReady.issues[0].readyAfterMs, null);
  const unread = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { failing: null, fixRuns: { 50: [fix(50)] } } }, { readyAt: { notRead: 'HTTP 403' } });
  assert.deepStrictEqual(unread.issues[0].readyAfterMs, { notRead: 'HTTP 403' }); // not read is not "never made ready"
  const noIssue = failDays([wait(day(13), 'main'), cleared(day(15))], { 'a/b': { failing: null, fixRuns: {} } }, { found: [], readyAt: { notRead: 'HTTP 403' } });
  assert.strictEqual(noIssue.issues[0].readyAfterMs, null); // no issue, so nothing to be made ready
});

test('failing days: an episode outside the window is left out, an open episode runs to now', () => {
  const out = failDays([wait('2026-12-01T10:00:00Z', 'main'), cleared('2026-12-02T10:00:00Z')], { 'a/b': { failing: null, fixRuns: { 50: [fix(50)] } } });
  assert.deepStrictEqual(out.issues, []);
  assert.strictEqual(out.mainChanged, 0);
  const open = failDays([wait(day(18), 'machine', 'a/b', 'eee5555aaa')], { 'a/b': { failing: { issue: 51, since: day(18) }, fixRuns: {} } }, { found: [marked(51, 'eee5555', 'machine')] });
  assert.strictEqual(open.issues[0].number, 51);
  assert.strictEqual(open.issues[0].keptMs, Date.parse(NOW) - Date.parse(day(18)));
});

test('failing days: a failed issue search is notRead, and no marker match prints the row without an issue', () => {
  const events = [wait(day(13), 'main'), cleared(day(15))];
  const repos = { 'a/b': { failing: null, fixRuns: { 50: [fix(50)] } } };
  assert.deepStrictEqual(failDays(events, repos, { github: searchGithub([], { fail: true }) }), { notRead: 'HTTP 403' });
  const none = failDays(events, repos, { found: [] });
  assert.deepStrictEqual(none.issues.map((r) => [r.number, r.rounds, r.points, r.readyAfterMs]), [[null, null, null, null]]);
});

test('failing days: bases.json unreadable is notRead for this figure and yoursFigures keeps its edit-left rows', () => {
  const dir = fsT.mkdtempSync(path.join(osT.tmpdir(), 'rr-bases-'));
  madeDirs.push(dir);
  fsT.writeFileSync(path.join(dir, 'bases.json'), '{ not json');
  const d = rr.failingDays({ facts: failFacts([]), window: WIN, bases: { dir }, readyAt: READY, now: NOW, markerIssues: new Map() });
  assert.strictEqual(typeof d.notRead, 'string');
  const y = rr.yoursFigures({ editLeftOpen: [{ number: 3, since: '2027-01-19T00:00:00Z' }], bases: { dir }, readyAt: READY, now: NOW });
  assert.deepStrictEqual(y.editLeft, [{ number: 3, ageMs: 86400e3 }]);
  assert.strictEqual(typeof y.failingOpenCount.notRead, 'string');
});

test('failingOpenCount counts open issues not yet made ready', () => {
  const dir = basesDir({
    'a/b': { failing: { issue: 50, since: day(10) } }, 'c/d': { failing: { issue: 60, since: day(10) } },
    'e/f': { failing: { issue: 70, since: day(10) } }, 'g/h': { failing: null, fixRuns: { 5: [fix(5)] } }, 'i/j': { failing: { since: day(10) } },
  });
  const readyAt = new Map([['a/b#50', day(11)], ['c/d#60', null]]); // e/f#70 was never asked about
  const y = rr.yoursFigures({ editLeftOpen: { notRead: 'HTTP 403' }, bases: { dir }, readyAt, now: NOW });
  assert.strictEqual(y.failingOpenCount, 2);
  assert.deepStrictEqual(y.editLeft, { notRead: 'HTTP 403' });
});

function runsGithub(runsByRepo, { fail } = {}) {
  const calls = [];
  return { calls, api(args, call) {
    calls.push({ args, call });
    if (call === 'read the history of a file on main') {
      const owner = args.find((a) => a.startsWith('owner=')).slice(6);
      const nm = args.find((a) => a.startsWith('name=')).slice(5);
      const holds = (runsByRepo.__holds || []).includes(owner + '/' + nm);
      return { stdout: JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { history: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: holds ? [{ oid: 'c1', committedDate: '2027-01-05T00:00:00Z', file: { object: { text: 'name: engine sandbox (macOS)' } } }] : [{ oid: 'c0', committedDate: '2027-01-01T00:00:00Z', file: { object: { text: 'name: other' } } }] } } } } } }), failure: null, status: null };
    }
    assert.strictEqual(call, 'list the runs of a workflow');
    if (fail) return { stdout: null, failure: 'x', status: 403, error: 'HTTP 403' };
    const slug = /repos\/([^/]+\/[^/]+)\/actions/.exec(args[0])[1];
    const rows = runsByRepo[slug] || [];
    return { stdout: JSON.stringify({ total_count: runsByRepo.__total === undefined ? rows.length : runsByRepo.__total, workflow_runs: rows }), failure: null, status: null };
  } };
}
const runRow = (o) => ({ conclusion: 'failure', event: 'pull_request', head_branch: 'x', head_sha: 's', display_title: 't', pull_requests: [], created_at: '2027-01-15T00:00:00Z', ...o });
const sandboxOf = (g, over = {}) => rr.readSandboxCheck({ githubFor: () => g, repos: ['a/b'], window: WIN, passedBases: new Set(['good1']), ...over });

test('red before a merge counts distinct pull requests', () => {
  const g = runsGithub({ __holds: ['a/b'], 'a/b': [
    runRow({ pull_requests: [{ number: 5 }] }), runRow({ pull_requests: [{ number: 5 }], created_at: '2027-01-16T00:00:00Z' }), runRow({ pull_requests: [{ number: 6 }] }),
    runRow({ pull_requests: [{ number: 7 }], conclusion: 'success' }), runRow({ pull_requests: [{ number: 8 }], created_at: '2026-12-01T00:00:00Z' }),
  ] });
  const got = sandboxOf(g);
  assert.strictEqual(got.redBeforeMerge, 2);
  assert.strictEqual(got.since, '2027-01-05T00:00:00Z');
  assert.strictEqual(g.calls.filter((c) => c.call === 'list the runs of a workflow').length, 1);
  assert.ok(g.calls.find((c) => c.call === 'list the runs of a workflow').args[0].includes('engine-test-step.yml/runs?created=>=2027-01-12&status=failure'));
});

test('the runs list past what GitHub answered (its 1,000-run cap on a dated list) is not read, never counted short', () => {
  const rows = [runRow({ pull_requests: [{ number: 5 }] })];
  assert.deepStrictEqual(sandboxOf(runsGithub({ __holds: ['a/b'], __total: 1000, 'a/b': rows })), { notRead: 'the runs of engine-test-step.yml at a/b: GitHub holds 1000, more than the 1 it answered' });
  assert.deepStrictEqual(sandboxOf(runsGithub({ __holds: ['a/b'], __total: 2, 'a/b': rows })), { notRead: 'the runs of engine-test-step.yml at a/b: GitHub holds 2, more than the 1 it answered' });
  assert.strictEqual(sandboxOf(runsGithub({ __holds: ['a/b'], 'a/b': rows })).redBeforeMerge, 1);
});

test('bases.json not read: red while the base passed says not read, the other counts still print', () => {
  const g = runsGithub({ __holds: ['a/b'], 'a/b': [runRow({ pull_requests: [{ number: 5 }] }), runRow({ event: 'push', head_branch: 'main', head_sha: 'good1' })] });
  const got = sandboxOf(g, { passedBases: { notRead: 'bases.json does not parse' } });
  assert.deepStrictEqual(got.redWhileBasePassed, { notRead: 'bases.json does not parse' });
  assert.strictEqual(got.redBeforeMerge, 1);
});

test('red while the base passed and red after a release come from failed pushes on main', () => {
  const g = runsGithub({ __holds: ['a/b'], 'a/b': [
    runRow({ event: 'push', head_branch: 'main', head_sha: 'good1' }), runRow({ event: 'push', head_branch: 'main', head_sha: 'other' }),
    runRow({ event: 'push', head_branch: 'main', head_sha: 'rel', display_title: 'chore(main): release 6.198.0' }),
    runRow({ event: 'push', head_branch: 'feature', head_sha: 'good1' }), runRow({ event: 'push', head_branch: 'main', head_sha: 'good1', conclusion: 'success' }),
  ] });
  const got = sandboxOf(g);
  assert.strictEqual(got.redWhileBasePassed, 1);
  assert.strictEqual(got.redAfterRelease, 1);
  assert.strictEqual(got.redBeforeMerge, 0);
});

test('red on main counts every run that is not a pull request: push, schedule and manual', () => {
  const g = runsGithub({ __holds: ['a/b'], 'a/b': [
    runRow({ event: 'schedule', head_branch: 'main', head_sha: 'good1' }), runRow({ event: 'workflow_dispatch', head_branch: 'main', head_sha: 'good1' }),
    runRow({ event: 'schedule', head_branch: 'main', head_sha: 'rel', display_title: 'chore(main): release 6.199.0' }),
    runRow({ event: 'schedule', head_branch: 'feature', head_sha: 'good1' }), runRow({ event: 'pull_request', head_branch: 'main', head_sha: 'good1', pull_requests: [{ number: 5 }] }),
  ] });
  const got = sandboxOf(g);
  assert.strictEqual(got.redWhileBasePassed, 2);
  assert.strictEqual(got.redAfterRelease, 1);
  assert.strictEqual(got.redBeforeMerge, 1);
});

test('a repository that never held the sandbox job adds nothing, none at all reads since null', () => {
  const g = runsGithub({ 'a/b': [runRow({ pull_requests: [{ number: 5 }] })] });
  const got = sandboxOf(g);
  assert.strictEqual(got.since, null);
  assert.strictEqual(g.calls.filter((c) => c.call === 'list the runs of a workflow').length, 0);
});

test('the check\'s runs read failing is not read, and a window that is not on is refused', () => {
  const got = sandboxOf(runsGithub({ __holds: ['a/b'] }, { fail: true }));
  assert.deepStrictEqual(got, { notRead: 'HTTP 403' });
  assert.throws(() => sandboxOf(runsGithub({}), { window: null }), TypeError);
});

test('readEditLeft: number and the time of the last edit-left label per open issue; a failed read is notRead', () => {
  const g = { engineMatcher: () => (login) => login === 'engine', api(args, call) {
    if (call === 'list open issues') return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ number: 3, title: 't', labels: { nodes: [{ name: 'edit-left' }] }, parent: null, subIssues: { totalCount: 0 } }] } } } }), failure: null, status: null };
    return { stdout: [{ id: 1, event: 'labeled', label: { name: 'edit-left' }, actor: { login: 'engine' }, created_at: '2027-01-18T00:00:00Z' }].map((e) => JSON.stringify(e)).join('\n'), failure: null, status: null };
  } };
  assert.deepStrictEqual(rr.readEditLeft({ githubFor: () => g, repos: ['a/b'] }), [{ repo: 'a/b', number: 3, since: '2027-01-18T00:00:00Z' }]);
  assert.deepStrictEqual(rr.readEditLeft({ githubFor: () => issuesGithub({ byRepo: [], fail: true }), repos: ['a/b'] }), { notRead: 'HTTP 403' });
});

// ---- the route lines (#7029 Task 8) ----
const colOf = (over = {}) => ({
  engineMerged: 1, laneMerged: 2, laneOlder: 0, laneGivenBack: 0, laneGivenMerged: 0, medianPoints: 0.1, spendPerMerged: 0.2, baseline: 1, bar: 0.2, barVerdict: 'met', bothLanes: 0.3,
  taken: 3, givenBack: 1, stopped: 0, guard: { count: 1, of: 3, limit: 0.1, verdict: 'not met' },
  questions: { all: 1, accept: 0.5, guarded: 0.25, buildSide: 0.25, editsLeft: 0, together: null, togetherVerdict: null },
  waiting: { now: 0, medianMs: null }, ceilings: {}, readsCut: 0, dearest: null, cacheShare: null, ...over,
});
const FIG = {
  window: { state: 'on', start: '2027-01-12T10:00:00.000Z', earliest: '2027-01-09T10:00:00.000Z', end: '2027-01-30T12:00:00.000Z', open: true, repos: ['o/a', 'o/b'] },
  lane: { bySize: { small: [], medium: [] }, givenBack: [] },
  route: { small: colOf(), medium: colOf({ questions: { all: 1, accept: 0.5, guarded: 0.25, buildSide: 0.25, editsLeft: 0, together: 0.5, togetherVerdict: 'met' } }), parts: { engineMerged: 0, laneMerged: 0, medianPoints: null, spendPerMerged: null } },
  scoring: { entries: [{ label: 'the small route', points: 1.5 }, { label: 'the medium route', points: null }], total: 1.5 },
  mediumBase: { median: 2, count: 30, date: '2026-12-18' },
  allIn: { building: 1, scoring: 1.5, givenBackCost: 2, givenBackCount: 1, total: 4.5, mergedByEither: 3, perItem: 1.5, guard: 1, verdict: 'not met' },
  door: {
    laneByReason: [['a screen path', 2]], givenBack: { byNeed: { network: 1 }, plan: 1, build: 0, points: 0.1, mediumCount: 1, smallCount: 0, mediumCost: 2, smallCost: null },
    setAside: 0, unnamedNeeds: { count: 0, words: [] }, editsLeft: 1, editIssuesOpen: 0, sentBackNotes: [], waitedOverDay: { count: 0, longestMs: 0, lastClaimOlder: null },
  },
  acts: { madeReady: 0, scoresStarted: 0, stampsCommitted: 0 }, yours: { editLeft: [], failingOpenCount: 0 }, failing: { mainChanged: 0, machineChanged: 0, issues: [] },
  sandbox: { since: '2027-01-01T00:00:00Z', redBeforeMerge: 0, redWhileBasePassed: 0, redAfterRelease: 0 },
};
const tag = (v) => '<' + v + '>';
const linesOf = (over = {}) => rr.routeLines({ ...FIG, ...over }, { safe: tag });
// a line and the lines that continue it from column 40, as one
const lineOf = (lines, prefix) => {
  const at = lines.findIndex((l) => l.startsWith(prefix));
  if (at < 0) return undefined;
  let end = at + 1;
  while (end < lines.length && lines[end].startsWith(' '.repeat(40))) end += 1;
  return lines.slice(at, end).map((l, i) => (i === 0 ? l : l.trim())).join(' ');
};

test('routeLines: the three windows that are not on print the one line each', () => {
  assert.deepStrictEqual(linesOf({ window: { state: 'off' } }), ['the wider route is not on in any repository']);
  assert.deepStrictEqual(linesOf({ window: { state: 'unread', reason: 'HTTP 403' } }), ["the setting's merge could not be read: <HTTP 403>"]);
  assert.deepStrictEqual(linesOf({ window: { state: 'one', repo: 'o/a', at: '2027-01-09T10:00:00Z' } }), ['the wider route is on in <o/a> since 2027-01-09; the window opens when it is merged in the second repository']);
});

test('routeLines: the heading prints its own dates, a closed window says when it ended, one repository is named', () => {
  assert.strictEqual(linesOf()[0], 'by route · since the setting was merged in both repositories, 2027-01-12 (medium items from 2027-01-09 counted)');
  assert.ok(linesOf({ window: { ...FIG.window, open: false } })[0].endsWith(' · the window ended 2027-01-30'));
  assert.strictEqual(linesOf({ window: { ...FIG.window, earliest: FIG.window.start, repos: ['o/a'] } })[0], 'by route · since the setting was merged in <o/a>, 2027-01-12');
});

test('routeLines: the baseline row says why there is no bar, and a missing or refused baseline gives no verdict', () => {
  const base = (over) => lineOf(linesOf(over), '  baseline: the session lane, median');
  assert.ok(base({ mediumBase: null }).endsWith('no baseline for a medium item yet; the bar is not readable'));
  assert.ok(base({ mediumBase: { thin: 9 } }).endsWith('the baseline is thin: 9 records; the bar is not readable'));  assert.ok(base({ mediumBase: { refused: 'baseline-medium.json is not valid (x)' } }).endsWith('<baseline-medium.json is not valid (x)>; the bar is not readable'));
  assert.ok(base({ mediumBase: { refused: 'weights of a against b' } }).endsWith('<baseline-medium.json is not valid (weights of a against b)>; the bar is not readable'));
  const none = linesOf({ mediumBase: null, route: { ...FIG.route, medium: colOf({ baseline: null, bar: null, barVerdict: null, bothLanes: null }) }, allIn: { ...FIG.allIn, givenBackCost: null, total: null, perItem: null, guard: null, verdict: null } });
  assert.ok(!/ met/.test(lineOf(none, '  the bar: at most one fifth').slice(40).replace('0.200 met', '')));
  assert.ok(lineOf(none, '  ÷ the 3 of them').endsWith('—'));
});

test('routeLines: bases.json not read prints not read for red while the base passed, and the sandbox row\'s other counts', () => {
  const sandbox = lineOf(linesOf({ sandbox: { ...FIG.sandbox, redBeforeMerge: 1, redWhileBasePassed: { notRead: 'bases.json does not parse' } } }), 'the "engine sandbox" check');
  assert.ok(sandbox.includes("red while the base passed on the engine's machine not read (<bases.json does not parse>)"), sandbox);
  assert.ok(sandbox.includes('red before a merge on 1 pull request ·'), sandbox);
});

test('routeLines: a source that is not read prints not read in its own rows, and every other row still prints', () => {
  const lines = linesOf({
    lane: { notRead: 'HTTP 502' }, route: { ...FIG.route, small: colOf({ laneMerged: null, bothLanes: null }), medium: colOf({ laneMerged: null, bothLanes: null }) },
    scoring: { notRead: 'scored.json is missing' }, acts: { madeReady: { notRead: 'HTTP 1' }, scoresStarted: 2, stampsCommitted: { notRead: 'HTTP 3' } },
    door: { ...FIG.door, setAside: { notRead: 'HTTP 5' }, editIssuesOpen: { notRead: 'HTTP 6' }, waitedOverDay: { notRead: 'HTTP 7' } },
    yours: { editLeft: { notRead: 'HTTP 8' }, failingOpenCount: { notRead: 'bases.json cannot be read' } }, failing: { notRead: 'HTTP 9' }, sandbox: { notRead: 'HTTP 10' },
  });
  const has = (prefix, text) => assert.ok(lineOf(lines, prefix).includes(text), prefix + ' -> ' + lineOf(lines, prefix));
  has('  merged by the session lane', 'not read (<HTTP 502>)');
  has("  both lanes' spend", 'not read (<HTTP 502>)');
  has('  other acts asked of you', 'a failing-base issue made ready not read (<HTTP 1>) · scores started 2 · stamps committed not read (<HTTP 3>)');
  assert.ok(lines.includes('  not read (<scored.json is missing>)'));
  has('  set aside by you on a hold', 'not read (<HTTP 5>)');
  has('  left for you at Accept', 'an edit on GitHub 1 · issues still open not read (<HTTP 6>)');
  has('  waited for a session pull', 'not read (<HTTP 7>)');
  has('yours to do, open now', 'an edit left at Accept not read (<HTTP 8>) · an issue for a failing base not read (<bases.json cannot be read>)');
  has('main failed in the engine', 'not read (<HTTP 9>)');
  has('the "engine sandbox" check', 'not read (<HTTP 10>)');
  // the rows that read still print
  has('  merged by the engine', '1');
  assert.ok(/guard, small items: at most 1 in 10 +not met$/.test(lineOf(lines, '  taken by the engine, then given back')));
  assert.ok(lineOf(lines, '  ÷ the 3 of them').includes('guard: at most half of 2.000, 1.000'));
});

test('routeLines: an older release that was not read is not printed as zero', () => {
  const unknown = { ...FIG, claims: { notRead: 'HTTP 502' }, route: { ...FIG.route, small: colOf({ laneOlder: null }), medium: colOf({ laneOlder: 3 }) } };
  const row = lineOf(rr.routeLines(unknown, { safe: tag }), '  merged by the session lane');
  assert.ok(row.endsWith('an older release not read (<HTTP 502>) · given back 0'), row);
  const known = lineOf(linesOf({ route: { ...FIG.route, small: colOf({ laneOlder: 1 }), medium: colOf({ laneOlder: 3 }) } }), '  merged by the session lane');
  assert.ok(known.endsWith('an older release 4 · given back 0'), known);
});

test('routeLines: a failing-base episode with no issue, no ready time and no fix run prints what it has', () => {
  const issue = { repo: 'o/a', number: null, readyAfterMs: null, rounds: null, points: null, itemsKept: 1, keptMs: 90 * 60000, questions: 1 };
  const row = (over) => lineOf(linesOf({ failing: { mainChanged: 1, machineChanged: 0, issues: [{ ...issue, ...over }] } }), 'main failed in the engine');
  assert.ok(row({}).includes('main changed 1 time · no issue found · not made ready · 1 item kept their place 1 h 30 min · 1 question · the machine changed 0 times'));
  assert.ok(row({ number: 7, readyAfterMs: 40 * 60000, rounds: 0 }).includes('issue #7 · ready after 40 min · not fixed by the session lane yet'));
  assert.ok(row({ number: 7, rounds: 2, points: 0.75 }).includes('fixed by the session lane in 2 rounds, 0.75 points'));
  assert.ok(row({ number: 7, rounds: 1 }).includes('fixed by the session lane in 1 round, points not recorded'));
});

test('routeLines: a ready time that was not read is not printed as not made ready', () => {
  const issue = { repo: 'o/a', number: 7, readyAfterMs: { notRead: 'HTTP 403' }, rounds: 2, points: 0.75, itemsKept: 1, keptMs: 90 * 60000, questions: 1 };
  const row = lineOf(linesOf({ failing: { mainChanged: 1, machineChanged: 0, issues: [issue] } }), 'main failed in the engine');
  assert.ok(row.includes('issue #7 · ready not read (<HTTP 403>) · fixed by the session lane in 2 rounds, 0.75 points · 1 item kept their place 1 h 30 min · 1 question'), row);
  assert.ok(!row.includes('not made ready'), row);
});

test('routeLines: the sandbox row and the edit-left row', () => {
  assert.strictEqual(lineOf(linesOf({ sandbox: { since: null } }), 'the "engine sandbox" check'), 'the "engine sandbox" check              not in any repository');
  const yours = lineOf(linesOf({ yours: { editLeft: [{ number: 5120, ageMs: 2 * 864e5 }, { number: 5121, ageMs: null }], failingOpenCount: 1 } }), 'yours to do, open now');
  assert.ok(yours.endsWith('an edit left at Accept 2 (#5120, 2 days; #5121, age not known) · an issue for a failing base 1'));
});

test('spanText: minutes, hours, and days from two', () => {
  const m = 60000;
  assert.deepStrictEqual([40 * m, 60 * m, 190 * m, 31 * 60 * m, 47 * 60 * m, 48 * 60 * m, 100 * 60 * m].map(rr.spanText), ['40 min', '1 h', '3 h 10 min', '31 h', '47 h', '2 days', '4 days']);
});

test('routeLines: a wrapped value keeps its middle dot with the word after it and continues at column 40', () => {
  const words = Array.from({ length: 12 }, (_, i) => ['word' + i, 3]);
  const lines = linesOf({ door: { ...FIG.door, laneByReason: words } });
  const at = lines.findIndex((l) => l.startsWith("  the session lane's, by reason"));
  assert.ok(lines[at + 1].startsWith(' '.repeat(40) + '· '), lines[at + 1]);
  for (const l of lines.slice(at, at + 3)) assert.ok(l.length <= 114, l);
});

test('readLane: claim rows handed in are read instead of the claims branch, and unread rows leave the release unknown', () => {
  const rows = [{ key: 'a/b#5', claimedAt: '2027-01-14T00:00:00Z', release: '99.0.0' }, { key: 'a/b#6', claimedAt: '2027-01-14T00:00:00Z', release: '6.1.0' }];
  const g = lane({ nodes: [lnode(5), lnode(6), lnode(7)] });
  const l = readIt(g, { claimRows: rows });
  assert.deepStrictEqual(l.bySize.medium.map((x) => x.olderRelease), [false, true, true]); // no claim is an older release
  assert.strictEqual(g.calls.filter((c) => c.call === 'read the claims branch').length, 0);
  assert.deepStrictEqual(readIt(lane({ nodes: [lnode(5)] }), { claimRows: { notRead: 'HTTP 502' } }).bySize.medium.map((x) => x.olderRelease), [null]);
});

test('wrapText: breaks only at a middle dot between segments, never inside one, and a continuation starts with one', () => {
  const text = 'main changed 1 time · fixed in 1 round · 7 items kept their place 3 h 10 min · 0 questions · the machine changed 0 times';
  const lines = rr.wrapText(text, 'label'.padEnd(10), ' '.repeat(10), 60);
  assert.ok(lines.length > 1);
  for (const l of lines.slice(1)) assert.ok(l.startsWith(' '.repeat(10) + '· '), l);
  assert.ok(lines.some((l) => l.includes('3 h 10 min')));
  assert.strictEqual(lines.map((l, i) => (i === 0 ? l.slice(10) : l.slice(12))).join(' · '), text);
  const long = rr.wrapText('a · ' + 'x'.repeat(80), '', '', 40);
  assert.deepStrictEqual(long, ['a', '· ' + 'x'.repeat(80)]);
});
