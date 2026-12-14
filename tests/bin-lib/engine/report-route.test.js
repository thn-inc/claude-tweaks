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

test('windowOf: a later removal of the line does not end it', () => {
  const w = rr.windowOf({ merges: [{ repo: 'A', at: day(9) }, { repo: 'B', at: day(12) }], mediumLands: [], now: day(14) });
  assert.strictEqual(w.state, 'on');
  assert.strictEqual(w.open, true);
});

const text = (on) => (on ? 'engine-takes-wider: on\n' : 'engine-takes-small: on\n');
const b64 = (s) => s; // the fake answers the already-decoded -q result
function fake({ commits, files, fail }) {
  const calls = [];
  return {
    calls,
    api(args, call) {
      calls.push(call);
      if (fail) return { stdout: null, failure: 'x', status: 403, error: 'HTTP 403' };
      if (call === 'read the repository') return { stdout: 'main\n', failure: null, status: null };
      if (call === 'read the history of a file on main') return { stdout: commits.map((c) => JSON.stringify(c)).join('\n'), failure: null, status: null };
      if (call === 'read a file at a commit') {
        const sha = /ref=(\w+)/.exec(args[0])[1];
        return { stdout: JSON.stringify({ content: b64(files[sha]) }), failure: null, status: null };
      }
      throw new Error('unexpected call ' + call);
    },
  };
}

test('firstCommitHolding: oldest holding commit wins', () => {
  const g = fake({ commits: [{ sha: 'c3', at: day(3) }, { sha: 'c2', at: day(2) }, { sha: 'c1', at: day(1) }], files: { c1: text(false), c2: text(true), c3: text(true) } });
  assert.deepStrictEqual(rr.firstCommitHolding({ github: g, slug: 'a/b', path: rr.POLICY_PATH, holds: rr.settingHolds }), { at: day(2), sha: 'c2' });
});

test('firstCommitHolding: null when none holds; fileHistory is oldest first', () => {
  const g = fake({ commits: [{ sha: 'c2', at: day(2) }, { sha: 'c1', at: day(1) }], files: { c1: text(false), c2: text(false) } });
  assert.strictEqual(rr.firstCommitHolding({ github: g, slug: 'a/b', path: 'p', holds: rr.settingHolds }), null);
  assert.deepStrictEqual(rr.fileHistory({ github: g, slug: 'a/b', path: 'p' }).map((c) => c.sha), ['c1', 'c2']);
});

test('settingHolds reads the flat line', () => {
  assert.strictEqual(rr.settingHolds('engine-takes-small: on\nengine-takes-wider: on\n'), true);
  assert.strictEqual(rr.settingHolds('engine-takes-wider: off\n'), false);
  assert.strictEqual(rr.settingHolds(null), false);
});

test('readWindow: one repository unreadable is unread', () => {
  const ok = fake({ commits: [{ sha: 'c1', at: day(9) }], files: { c1: text(true) } });
  const bad = fake({ fail: true });
  const w = rr.readWindow({ githubFor: (s) => (s === 'a/b' ? ok : bad), repos: ['a/b', 'c/d'], mediumLands: [], now: day(10) });
  assert.strictEqual(w.state, 'unread');
  assert.match(w.reason, /HTTP 403/);
});

test('readWindow: both repositories read give the window', () => {
  const g = fake({ commits: [{ sha: 'c1', at: day(9) }], files: { c1: text(true) } });
  assert.strictEqual(rr.readWindow({ githubFor: () => g, repos: ['a/b', 'c/d'], mediumLands: [], now: day(10) }).state, 'on');
});
