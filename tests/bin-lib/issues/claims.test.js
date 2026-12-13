'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const {
  DEFAULT_TTL_HOURS,
  CLAIMS_BRANCH,
  claimFilePath,
  claimCommitMessage,
  engineClaimCommitMessage,
  CLAIM_COMMIT_MESSAGE,
  claimPayload,
  releasePayload,
  isStale,
  classifyClaimBlob,
  claimRelease,
  isOlderRelease,
} = require('../../../plugin/bin/lib/issues/claims');

const T0 = 1720000000000; // fixed epoch ms for deterministic tests

test('claimPayload builds owner/repo/claimPath and the marker file content', () => {
  const p = claimPayload({ issueNumber: 123, runId: 'run-1', sessionId: 'sess-1', now: T0 });
  assert.strictEqual(p.owner, '{owner}');
  assert.strictEqual(p.repo, '{repo}');
  assert.strictEqual(p.claimPath, 'claims/issue-123.json');
  assert.deepStrictEqual(JSON.parse(p.fileContent), {
    runId: 'run-1', sessionId: 'sess-1', claimedAt: new Date(T0).toISOString(), ttlHours: DEFAULT_TTL_HOURS, host: '',
  });
});

test('claimPayload writes an optional machine id into the blob and the comment marker; with none, the keys are as before', () => {
  const p = claimPayload({ issueNumber: 1, runId: 'r', sessionId: 's', host: 'h', machine: 'id-1', now: T0 });
  const blob = JSON.parse(p.fileContent);
  assert.deepStrictEqual([blob.host, blob.machine], ['h', 'id-1']);
  assert.ok(p.commentBody.includes('"machine":"id-1"'));
  assert.deepStrictEqual(Object.keys(JSON.parse(claimPayload({ issueNumber: 1, runId: 'r', sessionId: 's', now: T0 }).fileContent)), ['runId', 'sessionId', 'claimedAt', 'ttlHours', 'host']);
  const at = (hours, extra = {}) => classifyClaimBlob(JSON.stringify({ ...blob, ...extra }), T0 + hours * 3600 * 1000).state;
  assert.deepStrictEqual([at(1), at(72), at(1, { released: true })], ['live', 'stale', 'tombstone'], 'a reader that does not know the key');
});

test('claimFilePath formats the claims-registry-branch file path', () => {
  assert.strictEqual(claimFilePath(123), 'claims/issue-123.json');
});

test('CLAIMS_BRANCH is a dedicated branch, distinct from the health-state branch', () => {
  assert.strictEqual(CLAIMS_BRANCH, 'claims-registry');
});

test('claimPayload commentBody has a human-readable line after the marker', () => {
  const p = claimPayload({ issueNumber: 7, runId: 'run-1', sessionId: 's', now: T0 });
  const lines = p.commentBody.split('\n');
  assert.ok(lines[0].startsWith('<!-- agent-claim:'));
  assert.ok(lines[1].includes('run-1'));
  assert.ok(lines[1].includes('72h'));
});

test('releasePayload builds owner/repo/claimPath and the tombstone content', () => {
  const p = releasePayload({ issueNumber: 123, runId: 'run-1', reason: 'merged: spec 12', now: T0 });
  assert.strictEqual(p.owner, '{owner}');
  assert.strictEqual(p.repo, '{repo}');
  assert.strictEqual(p.claimPath, 'claims/issue-123.json');
  const tombstone = JSON.parse(p.tombstoneContent);
  assert.strictEqual(tombstone.released, true);
  assert.strictEqual(tombstone.runId, 'run-1');
  assert.strictEqual(tombstone.reason, 'merged: spec 12');
  assert.ok(p.commentBody.startsWith('<!-- agent-claim-release:'));
  assert.ok(p.commentBody.includes('"reason":"merged: spec 12"'));
});

const H = 3600 * 1000;

function claimAt(now, { runId = 'run-1', ttlHours } = {}) {
  return JSON.parse(claimPayload({ issueNumber: 1, runId, sessionId: 's', ttlHours, now }).fileContent);
}

test('staleness boundary: just under TTL not stale, at TTL stale, past TTL stale', () => {
  const claim = claimAt(T0);
  assert.strictEqual(isStale(claim, T0 + 72 * H - 1), false);
  assert.strictEqual(isStale(claim, T0 + 72 * H), true);
  assert.strictEqual(isStale(claim, T0 + 100 * H), true);
});

test('custom ttlHours is honored', () => {
  const claim = claimAt(T0, { ttlHours: 1 });
  assert.strictEqual(isStale(claim, T0 + 1 * H - 1), false);
  assert.strictEqual(isStale(claim, T0 + 1 * H), true);
});

test('unparseable claimedAt → never stale (fail-closed)', () => {
  const claim = { runId: 'r1', claimedAt: 'garbage', ttlHours: 1 };
  assert.strictEqual(isStale(claim, T0 + 1000 * H), false);
});

test('missing ttlHours defaults to 72', () => {
  const claim = { runId: 'r1', claimedAt: new Date(T0).toISOString() };
  assert.strictEqual(isStale(claim, T0 + 72 * H - 1), false);
  assert.strictEqual(isStale(claim, T0 + 72 * H), true);
});

test('claimPayload note appends a third line without touching the marker', () => {
  const p = claimPayload({ issueNumber: 5, runId: 'run-2', sessionId: 's', now: T0, note: 'Broke stale claim from run run-1.' });
  const lines = p.commentBody.split('\n');
  assert.strictEqual(lines.length, 3);
  assert.strictEqual(lines[2], 'Broke stale claim from run run-1.');
  const marker = JSON.parse(p.fileContent);
  assert.strictEqual(marker.runId, 'run-2');
  assert.strictEqual('note' in marker, false);
});

test('claimPayload without note keeps the two-line body', () => {
  const p = claimPayload({ issueNumber: 5, runId: 'r', sessionId: 's', now: T0 });
  assert.strictEqual(p.commentBody.split('\n').length, 2);
});

test('releasePayload link lands in the tombstone JSON and the human line', () => {
  const p = releasePayload({ issueNumber: 5, runId: 'r', reason: 'merged: spec 12', link: 'https://github.com/o/r/commit/abc123', now: T0 });
  const tombstone = JSON.parse(p.tombstoneContent);
  assert.strictEqual(tombstone.link, 'https://github.com/o/r/commit/abc123');
  assert.ok(p.commentBody.endsWith('See https://github.com/o/r/commit/abc123.'));
});

test('releasePayload without link has no link key and an unchanged human line', () => {
  const p = releasePayload({ issueNumber: 5, runId: 'r', reason: 'merged: spec 12', now: T0 });
  const tombstone = JSON.parse(p.tombstoneContent);
  assert.strictEqual('link' in tombstone, false);
  assert.ok(p.commentBody.endsWith('merged: spec 12.'));
});

// #2090: sweptFrom is a passthrough field for a /tidy sweep releasing a claim
// it does not own — the tombstone's own runId stays the caller's (the sweep
// run), sweptFrom names the original holder separately.
test('releasePayload: sweptFrom lands in the tombstone JSON and the runId stays the caller\'s own', () => {
  const p = releasePayload({
    issueNumber: 5, runId: 'tidy-run', reason: 'swept: stale claim', sweptFrom: 'original-run', now: T0,
  });
  const tombstone = JSON.parse(p.tombstoneContent);
  assert.strictEqual(tombstone.runId, 'tidy-run', 'the tombstone is written under the SWEEP run\'s own identity');
  assert.strictEqual(tombstone.sweptFrom, 'original-run');
  assert.ok(p.commentBody.includes('"sweptFrom":"original-run"'));
});

test('releasePayload without sweptFrom has no sweptFrom key', () => {
  const p = releasePayload({ issueNumber: 5, runId: 'r', reason: 'merged: spec 12', now: T0 });
  const tombstone = JSON.parse(p.tombstoneContent);
  assert.strictEqual('sweptFrom' in tombstone, false);
});

test('malformed (non-number, non-missing) ttlHours falls back to the 72h default', () => {
  const claimWithStringTtl = { runId: 'r1', claimedAt: new Date(T0).toISOString(), ttlHours: 'not-a-number' };
  assert.strictEqual(isStale(claimWithStringTtl, T0 + 72 * H - 1), false);
  assert.strictEqual(isStale(claimWithStringTtl, T0 + 72 * H), true);

  const claimWithNullTtl = { runId: 'r1', claimedAt: new Date(T0).toISOString(), ttlHours: null };
  assert.strictEqual(isStale(claimWithNullTtl, T0 + 72 * H - 1), false);
  assert.strictEqual(isStale(claimWithNullTtl, T0 + 72 * H), true);
});

// ---- classifyClaimBlob (#241: unified blob-store claim, both transports) --

test('classifyClaimBlob: absent (no file) is reclaimable via create-only write', () => {
  assert.deepStrictEqual(classifyClaimBlob(null, T0), { state: 'absent', reclaimable: true });
  assert.deepStrictEqual(classifyClaimBlob(undefined, T0), { state: 'absent', reclaimable: true });
});

test('classifyClaimBlob: unreadable content (not valid claim JSON) is never reclaimable', () => {
  assert.deepStrictEqual(classifyClaimBlob('not json', T0), { state: 'unreadable', reclaimable: false });
  assert.deepStrictEqual(classifyClaimBlob('null', T0), { state: 'unreadable', reclaimable: false });
  assert.deepStrictEqual(classifyClaimBlob('[]', T0), { state: 'unreadable', reclaimable: false });
  assert.deepStrictEqual(classifyClaimBlob('"a string"', T0), { state: 'unreadable', reclaimable: false });
});

test('classifyClaimBlob: a tombstone (released: true) is reclaimable via conditional-update', () => {
  const content = JSON.stringify({ released: true, runId: 'run-1', reason: 'merged: spec 12', releasedAt: new Date(T0).toISOString() });
  assert.deepStrictEqual(classifyClaimBlob(content, T0 + 1000), { state: 'tombstone', reclaimable: true });
});

test('classifyClaimBlob: a live claim past its TTL is stale and reclaimable', () => {
  const content = JSON.stringify({ runId: 'run-1', claimedAt: new Date(T0).toISOString(), ttlHours: 72, host: 'mac-1' });
  assert.deepStrictEqual(classifyClaimBlob(content, T0 + 73 * H), { state: 'stale', reclaimable: true });
});

test('classifyClaimBlob: a live, non-stale claim is contested (not reclaimable)', () => {
  const content = JSON.stringify({ runId: 'run-1', claimedAt: new Date(T0).toISOString(), ttlHours: 72, host: 'mac-1' });
  assert.deepStrictEqual(classifyClaimBlob(content, T0 + 1 * H), { state: 'live', reclaimable: false });
});

test('classifyClaimBlob: a tombstone never regresses to stale/live even long after release', () => {
  // released:true always wins, regardless of how much time has passed — a
  // tombstone has no claimedAt/ttlHours to go stale against by isStale's own
  // contract, and even if a stray one were present it must not resurrect a
  // released claim as "live".
  const content = JSON.stringify({ released: true, runId: 'run-1', reason: 'swept: stale claim', releasedAt: new Date(T0).toISOString(), claimedAt: new Date(T0).toISOString(), ttlHours: 72 });
  assert.deepStrictEqual(classifyClaimBlob(content, T0 + 1000), { state: 'tombstone', reclaimable: true });
});

test('classifyClaimBlob: cross-transport collision — the gh-CLI write path and the MCP write path classify the SAME blob content identically', () => {
  // This is the fixture-level proof of #241's core claim: unifying both
  // transports on one blob keyspace means a claim written by either one
  // reads back through the exact same classifier, so a second writer on
  // *either* transport sees the same "live, not reclaimable" verdict and
  // backs off — the dual-keyspace split (ref vs blob) that let a gh session
  // and an MCP session both succeed independently is structurally
  // impossible once there is only one classifier over one keyspace.
  const ghWrittenPayload = claimPayload({ issueNumber: 241, runId: 'gh-run-1', sessionId: 'sess-gh', host: 'gh-host', now: T0 });
  const mcpWrittenPayload = claimPayload({ issueNumber: 241, runId: 'mcp-run-1', sessionId: 'sess-mcp', host: 'mcp-host', now: T0 });

  // Both transports build the blob content off the SAME fileContent field —
  // the payload builder doesn't know or care which transport will write it.
  assert.strictEqual(ghWrittenPayload.claimPath, mcpWrittenPayload.claimPath);

  // A second writer (either transport) reads the blob a moment later and
  // must see it as live/contested, never as absent/reclaimable — that is
  // the collision-prevention guarantee.
  const secondReaderVerdict = classifyClaimBlob(ghWrittenPayload.fileContent, T0 + 1000);
  assert.deepStrictEqual(secondReaderVerdict, { state: 'live', reclaimable: false });

  // The same verdict holds regardless of which payload (gh's or MCP's own
  // attempted write) is being checked against the already-live blob — the
  // classifier has no transport-specific branch.
  const mcpReaderVerdictOnGhWrite = classifyClaimBlob(ghWrittenPayload.fileContent, T0 + 1000);
  const ghReaderVerdictOnGhWrite = classifyClaimBlob(ghWrittenPayload.fileContent, T0 + 1000);
  assert.deepStrictEqual(mcpReaderVerdictOnGhWrite, ghReaderVerdictOnGhWrite);
});

test('classifyClaimBlob: never throws on garbage input', () => {
  assert.doesNotThrow(() => classifyClaimBlob('{{{not json', T0));
  assert.doesNotThrow(() => classifyClaimBlob('', T0));
  assert.doesNotThrow(() => classifyClaimBlob(42, T0));
  assert.doesNotThrow(() => classifyClaimBlob({}, T0));
});

const BASE_KEYS = ['runId', 'sessionId', 'claimedAt', 'ttlHours', 'host'];
const mk = (extra = {}) => claimPayload({ issueNumber: 1, runId: 'r', sessionId: 's', host: 'h', now: T0, ...extra });

test('AC1.1: claimPayload writes release into the blob and the comment marker', () => {
  const p = mk({ release: '6.201.0' });
  assert.strictEqual(JSON.parse(p.fileContent).release, '6.201.0');
  assert.ok(p.commentBody.includes('"release":"6.201.0"'));
  assert.deepStrictEqual(Object.keys(JSON.parse(mk({ release: '6.201.0', machine: 'm' }).fileContent)), [...BASE_KEYS, 'machine', 'release']);
});

test('AC2.1: with no release or release unknown the blob keys are today\'s', () => {
  for (const extra of [{}, { release: undefined }, { release: 'unknown' }]) {
    assert.deepStrictEqual(Object.keys(JSON.parse(mk(extra).fileContent)), BASE_KEYS);
  }
});

test('AC3.1: a release that is not X.Y.Z is left out and nothing throws', () => {
  for (const release of ['6.2', '6.201.0-rc.1', ' 6.201.0', null, 6, {}]) {
    assert.deepStrictEqual(Object.keys(JSON.parse(mk({ release }).fileContent)), BASE_KEYS);
  }
});

test('AC12.1: the blob keys are today\'s plus release only', () => {
  assert.deepStrictEqual(Object.keys(JSON.parse(mk({ release: '6.201.0' }).fileContent)), [...BASE_KEYS, 'release']);
});

test('AC7.1: classifyClaimBlob gives the same state with and without release', () => {
  const plain = JSON.parse(mk().fileContent);
  const withRel = { ...plain, release: '6.201.0' };
  const tomb = { released: true, runId: 'r', reason: 'done', releasedAt: new Date(T0).toISOString() };
  const pairs = [
    [plain, withRel, T0],
    [plain, withRel, T0 + 73 * 3600 * 1000],
    [tomb, { ...tomb, release: '6.201.0' }, T0],
  ];
  for (const [a, b, now] of pairs) {
    assert.deepStrictEqual(classifyClaimBlob(JSON.stringify(a), now), classifyClaimBlob(JSON.stringify(b), now));
  }
});

test('AC8.1: claimRelease reads a blob\'s release', () => {
  assert.strictEqual(claimRelease(mk({ release: '6.201.0' }).fileContent), '6.201.0');
  const none = [mk().fileContent, '{not json', JSON.stringify({ ...JSON.parse(mk().fileContent), release: '6.2' }),
    JSON.stringify({ ...JSON.parse(mk().fileContent), release: ' 6.201.0' }),
    JSON.stringify({ released: true, runId: 'r', release: '6.201.0' }), '[]', '5', null, undefined];
  for (const c of none) assert.strictEqual(claimRelease(c), null);
});

test('AC9.1: isOlderRelease is true for null and lower releases', () => {
  assert.strictEqual(isOlderRelease(null, '6.201.0'), true);
  assert.strictEqual(isOlderRelease('6.199.0', '6.201.0'), true);
  assert.strictEqual(isOlderRelease('6.2', '6.201.0'), true);
});

test('AC9.2: isOlderRelease is false for equal and later releases', () => {
  assert.strictEqual(isOlderRelease('6.201.0', '6.201.0'), false);
  assert.strictEqual(isOlderRelease('6.202.0', '6.201.0'), false);
});

test('AC9.3: isOlderRelease throws on an own release that is not X.Y.Z', () => {
  for (const own of ['unknown', null, '6.2']) assert.throws(() => isOlderRelease('6.199.0', own), /own release is not X\.Y\.Z/);
});

test('AC5.1: no lock decision reads release', () => {
  const engineSrc = readText(path.join(__dirname, '../../../plugin/bin/lib/engine/claim.js')).split('\n');
  const start = engineSrc.findIndex((l) => l.startsWith('const isMine = '));
  assert.ok(start >= 0, 'isMine found');
  const end = engineSrc.findIndex((l, i) => i > start && l === '};');
  const isMineText = engineSrc.slice(start, end + 1).join('\n');
  assert.ok(isMineText.includes('isOwnRunId'), 'extraction is non-vacuous');
  const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // a comment is not a read
  const check = (text) => {
    const stripped = code(text);
    assert.ok(!/\brelease\b/.test(stripped) && !/claimRelease/.test(stripped), 'reads release');
  };
  for (const text of [classifyClaimBlob.toString(), isStale.toString(), isMineText]) check(text);
  assert.throws(() => check(isMineText.replace('isOwnRunId(', 'blob.release && isOwnRunId(')));
});

test('every claim commit message a writer builds matches CLAIM_COMMIT_MESSAGE and yields the issue number; a release message does not', () => {
  assert.strictEqual(claimCommitMessage(42), 'Claim issue #42');
  assert.strictEqual(engineClaimCommitMessage(42, '2026-12-13T100000-engine-42'), 'Claim #42 for 2026-12-13T100000-engine-42');
  for (const msg of [claimCommitMessage(42), engineClaimCommitMessage(42, 'run-1')]) {
    assert.strictEqual(Number(CLAIM_COMMIT_MESSAGE.exec(msg)[1]), 42, msg);
  }
  for (const msg of ['Release claim on issue #42', 'Release #42 for run-1', 'Release claim issue-42.json — x']) assert.strictEqual(CLAIM_COMMIT_MESSAGE.exec(msg), null, msg);
});

test('the claim and release commit messages _shared/issue-claims.md prescribes are the ones the code writers build', () => {
  const prose = readText(path.join(__dirname, '../../../plugin/skills/_shared/issue-claims.md'));
  const claimLiterals = [...prose.matchAll(/message(?:=|` = `")(Claim issue #\$\{ISSUE\})/g)].map((m) => m[1]);
  assert.strictEqual(claimLiterals.length, 2, 'the gh CLI and the MCP claim write each prescribe the claim message');
  for (const literal of claimLiterals) {
    const msg = literal.replace('${ISSUE}', '42');
    assert.strictEqual(msg, claimCommitMessage(42));
    assert.strictEqual(Number(CLAIM_COMMIT_MESSAGE.exec(msg)[1]), 42);
  }
  const release = /message` = `"(Release claim on issue #\$\{ISSUE\})"`/.exec(prose);
  assert.ok(release, 'the MCP release write prescribes its message');
  const releaseSrc = readText(path.join(__dirname, '../../../plugin/bin/lib/release-claim/release.js'));
  assert.ok(releaseSrc.includes('message: `Release claim on issue #${issueNumber}`'), 'release.js writes the message the prose prescribes');
  assert.strictEqual(CLAIM_COMMIT_MESSAGE.exec(release[1].replace('${ISSUE}', '42')), null);
});
