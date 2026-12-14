'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionClaims, CLAIM_MESSAGE } = require('../../../plugin/bin/lib/engine/claim-history');
const { CLAIM_COMMIT_MESSAGE } = require('../../../plugin/bin/lib/issues/claims');
const { GithubError } = require('../../../plugin/bin/lib/engine/claim');

const SLUG = 'o/n';
const SINCE = '2026-12-12T10:00:00Z';
const blobOf = (o) => (typeof o === 'string' ? o : JSON.stringify(o));
// commits: [{ message, blob? }] newest first; the fake answers the list's projected lines and each claim read by sha.
function fake(commits, { listFails = false, readFails = false, listStatus = 502, tip = { released: true, runId: 'tip' } } = {}) {
  const calls = [];
  const sha = (i) => `sha${i}`;
  return {
    calls,
    api(args, call) {
      calls.push([args, call]);
      const bad = { stdout: '', stderr: `gh: HTTP ${listStatus}`, error: 'exited with 1', failure: null, status: listStatus };
      const good = (s) => ({ stdout: s, stderr: '', failure: null, status: null });
      if (call === 'read the claims branch') return listFails ? bad : good(commits.map((c, i) => JSON.stringify({ sha: sha(i), message: c.message, date: '2026-12-13T10:00:00Z' })).join('\n'));
      if (readFails) return bad;
      // a claim read at a commit sha is the blob that commit wrote; at the branch tip it is the file's current state (`tip`, when given)
      if (!/ref=sha\d+/.test(args[0])) return good(JSON.stringify({ content: blobOf(tip), sha: 'tip' }));
      const i = Number(/ref=sha(\d+)/.exec(args[0])[1]);
      return good(JSON.stringify({ content: blobOf(commits[i].blob), sha: 'b' }));
    },
  };
}
const claim = (n, blob = { runId: '2026-12-13T100000-spec-' + n, claimedAt: '2026-12-13T10:00:00Z' }) => ({ message: `Claim issue #${n}`, blob });

test('five claims cost six reads: one list and one read per claim', () => {
  const g = fake([5, 4, 3, 2, 1].map((n) => claim(n)));
  const r = sessionClaims(g, SLUG, { since: SINCE });
  assert.equal(g.calls.length, 6);
  assert.equal(g.calls[0][1], 'read the claims branch');
  assert.ok(g.calls.slice(1).every((c) => c[1] === 'read the claim'));
  assert.deepEqual(r.map((c) => c.issue), [5, 4, 3, 2, 1]);
  assert.deepEqual(r.map((c) => c.commit), ['sha0', 'sha1', 'sha2', 'sha3', 'sha4']);
});

test('release commits are not read', () => {
  const g = fake([{ message: 'Release claim on issue #1' }, { message: 'Release #2 for 2026-12-01T100000-engine-2' }, { message: 'Release claim issue-3.json — issue-closed' }, claim(4)]);
  const r = sessionClaims(g, SLUG, { since: SINCE });
  assert.equal(g.calls.length, 2);
  assert.deepEqual(r.map((c) => c.issue), [4]);
  assert.ok(CLAIM_MESSAGE.test('Claim #9'));
});

test('an engine claim is not a session claim; a blob with no runId or any other runId is', () => {
  const g = fake([claim(1, { runId: '2026-12-01T100000-engine-9', claimedAt: 'x' }), claim(2, { runId: '2026-12-01T100000-spec-8', claimedAt: '2026-12-01T10:00:00Z' }), claim(3, { claimedAt: 'y' })]);
  const r = sessionClaims(g, SLUG, { since: SINCE });
  assert.deepEqual(r.map((c) => [c.issue, c.runId]), [[2, '2026-12-01T100000-spec-8'], [3, null]]);
  assert.equal(r[0].claimedAt, '2026-12-01T10:00:00Z');
});

test('a blob that does not parse and a tombstone are skipped', () => {
  const g = fake([claim(1, 'not json'), claim(2, '[1]'), claim(3, { released: true, runId: 'r' }), claim(4)]);
  assert.deepEqual(sessionClaims(g, SLUG, { since: SINCE }).map((c) => c.issue), [4]);
});

test('the release is read with claimRelease: X.Y.Z or null', () => {
  const g = fake([claim(1, { runId: 'a', release: '6.199.0' }), claim(2, { runId: 'a', release: 'dev' }), claim(3, { runId: 'a' })]);
  assert.deepEqual(sessionClaims(g, SLUG, { since: SINCE }).map((c) => c.release), ['6.199.0', null, null]);
});

test('a failed list or claim read throws GithubError', () => {
  assert.throws(() => sessionClaims(fake([claim(1)], { listFails: true }), SLUG, { since: SINCE }), GithubError);
  assert.throws(() => sessionClaims(fake([claim(1)], { readFails: true }), SLUG, { since: SINCE }), GithubError);
});

test('a list entry that is not an object, or has no string sha, throws GithubError', () => {
  const g = (line) => ({ api: () => ({ stdout: line, stderr: '', failure: null, status: null }) });
  assert.throws(() => sessionClaims(g('null'), SLUG, { since: SINCE }), GithubError);
  assert.throws(() => sessionClaims(g(JSON.stringify({ message: 'Claim issue #1' })), SLUG, { since: SINCE }), GithubError);
});

test('the list asks for the branch and the window', () => {
  const g = fake([]);
  sessionClaims(g, SLUG, { since: SINCE });
  assert.ok(g.calls[0][0][0].includes('sha=claims-registry'));
  assert.ok(g.calls[0][0][0].includes('since=' + encodeURIComponent(SINCE)));
});

test('a missing claims branch (a 404 on the list) is no claims; any other failure still throws', () => {
  assert.deepEqual(sessionClaims(fake([], { listFails: true, listStatus: 404 }), SLUG, { since: SINCE }), []);
  for (const listStatus of [403, 500, 502]) assert.throws(() => sessionClaims(fake([], { listFails: true, listStatus }), SLUG, { since: SINCE }), GithubError);
});

test('a claim since released is still reported: it is read at its claim commit, not at the branch tip', () => {
  // the tip's blob is the tombstone the release wrote; the claim commit's own blob is the claim
  const g = fake([{ message: 'Release claim on issue #7', blob: { released: true, runId: 'r' } }, claim(7)]);
  const r = sessionClaims(g, SLUG, { since: SINCE });
  assert.deepEqual(r.map((c) => c.issue), [7]);
  assert.ok(g.calls[1][0][0].includes('ref=sha1'));
});

test('the reader pattern is the writers: the engine reader keeps the shared pattern', () => {
  assert.equal(CLAIM_MESSAGE, CLAIM_COMMIT_MESSAGE);
});

test('both claim message forms are read', () => {
  const g = fake([{ message: 'Claim #12 for 2026-12-13T100000-spec-12', blob: { runId: 'r12' } }, claim(11)]);
  assert.deepEqual(sessionClaims(g, SLUG, { since: SINCE }).map((c) => c.issue), [12, 11]);
  assert.equal(CLAIM_MESSAGE.exec('Claim issue #12')[1], '12');
  assert.equal(CLAIM_MESSAGE.exec('Claim #12 for x')[1], '12');
  assert.equal(CLAIM_MESSAGE.test('Release claim on issue #12'), false);
});
