'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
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
  assert.ok(Date.parse(w.end) < Date.parse(w.start));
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
