'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GITHUB_SOURCE, recordingGetter, answerSource } = require('../../../plugin/bin/lib/pr-checks/source');

const H = 'c'.repeat(40);
const PULL = 'repos/{owner}/{repo}/pulls/7';
const RUNS1 = 'repos/{owner}/{repo}/commits/' + H + '/check-runs?per_page=100';
const RUNS2 = RUNS1 + '&page=2';
const STAT = 'repos/{owner}/{repo}/commits/' + H + '/status?per_page=100';
const WF = 'repos/{owner}/{repo}/actions/runs?head_sha=' + H + '&per_page=100';
// The read tags gh-cache/pr-state.js puts on each read; answerSource matches on these, never on the path.
const TAG = {
  [PULL]: { kind: 'pull', pr: 7 },
  [RUNS1]: { kind: 'check-runs', sha: H },
  [RUNS2]: { kind: 'check-runs', sha: H },
  [STAT]: { kind: 'statuses', sha: H },
  [WF]: { kind: 'workflow-runs', sha: H },
};
const hub = (apiPath, checkedAt, commit = null, read = TAG[apiPath] ?? null) => ({ apiPath, read, from: 'hub', commit, checkedAt });
const gh = (apiPath, read = TAG[apiPath] ?? null) => ({ apiPath, read, from: 'github', commit: null, checkedAt: null });
const ARGS = { pr: 7, headRefOid: H };
const GOOD = () => [hub(PULL, '2026-12-06T09:14:10Z'), hub(RUNS1, '2026-12-06T09:14:05Z', H), hub(WF, '2026-12-06T09:14:08Z')];

test('AC2.1 (unit): all three kinds from the hub give from hub, the oldest checkedAt string as given, and the check-runs commit', () => {
  assert.deepEqual(answerSource(GOOD(), ARGS), { from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:05Z' });
});

test('AC2.2 (unit): GitHub for any one kind, a missing kind, a check-runs commit other than headRefOid, a GitHub page 2 (RUNS2), or an unparseable checkedAt give GITHUB_SOURCE', () => {
  const [p, r, w] = GOOD();
  const cases = {
    'pull from GitHub': [gh(PULL), r, w],
    'check-runs from GitHub': [p, gh(RUNS1), w],
    'workflow runs from GitHub': [p, r, gh(WF)],
    'pull missing': [r, w],
    'check-runs missing': [p, w],
    'workflow runs missing': [p, r],
    'no records': [],
    'check-runs commit is another sha': [p, hub(RUNS1, '2026-12-06T09:14:05Z', 'd'.repeat(40)), w],
    'check-runs commit null': [p, hub(RUNS1, '2026-12-06T09:14:05Z', null), w],
    'GitHub page 2 of check-runs': [p, r, gh(RUNS2), w],
    'unparseable checkedAt': [p, hub(RUNS1, 'not a time', H), w],
    'missing checkedAt': [p, hub(RUNS1, null, H), w],
    // from alone decides it: a GitHub record carrying a valid checkedAt and the right commit is still GitHub.
    'GitHub check-runs with a checkedAt': [p, { apiPath: RUNS1, read: TAG[RUNS1], from: 'github', commit: H, checkedAt: '2026-12-06T09:14:05Z' }, w],
  };
  for (const [name, records] of Object.entries(cases)) {
    assert.deepEqual(answerSource(records, ARGS), GITHUB_SOURCE, name);
  }
  for (const args of [{ pr: null, headRefOid: H }, { pr: 7, headRefOid: null }]) {
    assert.deepEqual(answerSource(GOOD(), args), GITHUB_SOURCE, JSON.stringify(args));
  }
  const fresh = answerSource([], ARGS);
  assert.notEqual(fresh, GITHUB_SOURCE, 'a fresh copy, so a caller cannot mutate the frozen constant');
  const freshNoPr = answerSource(GOOD(), { pr: null, headRefOid: H });
  assert.notEqual(freshNoPr, GITHUB_SOURCE, 'the no-PR return is a fresh copy too');
  assert.ok(!Object.isFrozen(freshNoPr));
  assert.ok(Object.isFrozen(GITHUB_SOURCE));
});

test('AC2.2 (unit): a hub page 2 of check-runs counts, and its checkedAt joins the oldest', () => {
  const records = [...GOOD(), hub(RUNS2, '2026-12-06T09:14:01Z', H)];
  assert.deepEqual(answerSource(records, ARGS), { from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:01Z' });
});

test('AC2.3 (unit): a statuses record from GitHub (STAT) and records for another sha (the base tip) change nothing', () => {
  const other = 'e'.repeat(40);
  const records = [
    ...GOOD(),
    gh(STAT),
    gh('repos/{owner}/{repo}/commits/' + other + '/check-runs?per_page=100', { kind: 'check-runs', sha: other }),
    gh('repos/{owner}/{repo}/actions/runs?head_sha=' + other + '&per_page=100', { kind: 'workflow-runs', sha: other }),
    gh('repos/{owner}/{repo}/pulls/8', { kind: 'pull', pr: 8 }),
  ];
  assert.deepEqual(answerSource(records, ARGS), { from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:05Z' });
});

test('answerSource matches reads by their tag, not their path: a renamed path still counts, an untagged read of the old path does not', () => {
  const [p, r, w] = GOOD();
  const moved = { ...r, apiPath: 'repos/{owner}/{repo}/check-runs-moved/' + H };
  assert.deepEqual(answerSource([p, moved, w], ARGS), { from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:05Z' });
  assert.deepEqual(answerSource([p, { ...r, read: null }, w], ARGS), GITHUB_SOURCE, 'an untagged check-runs path is not a check-runs read');
  assert.deepEqual(answerSource([p, hub(RUNS1, '2026-12-06T09:14:05Z', H, { kind: 'statuses', sha: H }), w], ARGS), GITHUB_SOURCE, 'the kind decides, not the path');
});

test('recordingGetter forwards opts only when given, records getDetailedSync answers, records a get-only getter as github, and records nothing on a throw', () => {
  // getDetailedSync present: its body is returned, its origin recorded; opts reach it only when given.
  const calls = [];
  const detailed = {
    get() { throw new Error('get must not be used when getDetailedSync exists'); },
    getDetailedSync(...args) { calls.push(args); return { body: 'B:' + args[0], from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:05Z', changedAt: 'x' }; },
  };
  const rec = recordingGetter(detailed);
  const run = () => '';
  assert.equal(rec.get('a', run), 'B:a');
  assert.equal(rec.get('b', run, { fresh: true, read: TAG[PULL] }), 'B:b');
  assert.equal(rec.get('c', run, { read: TAG[WF] }), 'B:c');
  assert.equal(calls[0].length, 2, 'no opts argument when none given');
  assert.deepEqual(calls[1], ['b', run, { fresh: true }], 'the read tag is taken off before the call');
  assert.equal(calls[2].length, 2, 'no opts argument when the tag was the only option');
  assert.deepEqual(rec.records, [
    { apiPath: 'a', read: null, from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:05Z' },
    { apiPath: 'b', read: TAG[PULL], from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:05Z' },
    { apiPath: 'c', read: TAG[WF], from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:05Z' },
  ]);

  // get-only getter: arity preserved, recorded as GitHub.
  const getCalls = [];
  const plain = recordingGetter({ get(...args) { getCalls.push(args); return 'P'; } });
  assert.equal(plain.get('c', run), 'P');
  assert.equal(plain.get('d', run, { fresh: false }), 'P');
  assert.equal(getCalls[0].length, 2);
  assert.deepEqual(getCalls[1], ['d', run, { fresh: false }]);
  assert.deepEqual(plain.records, [gh('c'), gh('d')]);

  // a throw records nothing, and the error propagates.
  const boom = recordingGetter({ getDetailedSync() { throw new Error('refused'); } });
  assert.throws(() => boom.get('e', run), /refused/);
  assert.deepEqual(boom.records, []);
});
