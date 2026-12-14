'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const pw = require('../../../plugin/bin/lib/engine/pull-wait');
const gb = require('../../../plugin/bin/lib/engine/give-back');

const NOW = '2026-12-13T12:00:00Z';
const hoursAgo = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();
const REPO = 'thn-inc/claude-tweaks';
const HEAD = `waits for the session lane's next pull · ${REPO}`;
const body = gb.givenBackComment({ where: 'plan', need: 'network', words: "to add the package 'yaml' (task 2)", built: null, points: 0.08, repoName: 'claude-tweaks', number: 5302, release: '6.201.0' });
const ITEMS = [
  { number: 5302, reason: 'given-back', givenBack: body, since: hoursAgo(26) },
  { number: 5400, reason: 'screen-path', since: hoursAgo(10) },
  { number: 5401, reason: 'screen-path', since: hoursAgo(5) },
];
const older = { issue: 5288, claimedAt: hoursAgo(31), release: '6.199.0' };
const SENT = "  The engine starts no session: a pull is yours to start, or your routine's.";
const args = (o) => ({ repo: REPO, items: ITEMS, last: older, engineRelease: '6.201.0', now: NOW, ...o });

test('AC1.1: three items, one given back at Plan 26 h ago, the last session claim 31 h ago from 6.199.0', () => {
  assert.deepEqual(pw.blockLines(args({})), [
    HEAD,
    '  3 items · the oldest: #5302, given back at Plan, 26 h ago',
    "  the session lane last claimed an item here 31 h ago: #5288, from plugin 6.199.0, older than this engine's 6.201.0",
    "  A session on that release leaves these. The engine starts no session: a pull is yours to start, or your routine's.",
  ]);
});

test("AC2.1: a claim from the engine's own release or a later one names it with no comparison, and the block ends with its last sentence only", () => {
  for (const release of ['6.201.0', '6.202.0']) {
    const lines = pw.blockLines(args({ last: { ...older, release } }));
    assert.equal(lines[2], `  the session lane last claimed an item here 31 h ago: #5288, from plugin ${release}`);
    assert.equal(lines[3], SENT);
    assert.equal(lines.length, 4);
  }
});

test('AC2.1 variant: an engine release that is not X.Y.Z compares nothing', () => {
  const lines = pw.blockLines(args({ engineRelease: 'dev' }));
  assert.equal(lines[2], '  the session lane last claimed an item here 31 h ago: #5288, from plugin 6.199.0');
  assert.equal(lines[3], SENT);
});

test("AC3.1: a claim with no release reads \"from no recorded release, older than this engine's 6.201.0\"", () => {
  const lines = pw.blockLines(args({ last: { ...older, release: null } }));
  assert.equal(lines[2], "  the session lane last claimed an item here 31 h ago: #5288, from no recorded release, older than this engine's 6.201.0");
});

test('AC4.1: no session claim in 7 days: the third line, and no older-release sentence', () => {
  const lines = pw.blockLines(args({ last: null }));
  assert.deepEqual(lines.slice(2), ['  no session has claimed an item here in the last 7 days', SENT]);
});

test('AC5.1: no item: one line ending in "   none"', () => {
  assert.deepEqual(pw.blockLines(args({ items: [] })), [`${HEAD}   none`]);
});

test('one item reads "1 item"', () => {
  assert.equal(pw.blockLines(args({ items: [ITEMS[0]] }))[1], '  1 item · the oldest: #5302, given back at Plan, 26 h ago');
});

test('AC6.1: the summary line as walk 3a draws it', () => {
  assert.equal(pw.summaryLine({ items: ITEMS, last: older, now: NOW }), "  waits for the session lane's next pull     3 · the oldest #5302, 26 h · the last session claim here 31 h ago");
});

test('AC8.1: the summary with no item reads none', () => {
  assert.equal(pw.summaryLine({ items: [], last: null, now: NOW }), "  waits for the session lane's next pull     none");
});

test('AC8.2: items and no claim end "· no session claim here in the last 7 days"', () => {
  assert.ok(pw.summaryLine({ items: ITEMS, last: null, now: NOW }).endsWith(' · no session claim here in the last 7 days'));
});

test('AC8.3: the summary never names a release', () => {
  const s = pw.summaryLine({ items: ITEMS, last: older, now: NOW });
  assert.equal(s.includes('6.199.0'), false);
  assert.equal(s.includes('plugin'), false);
});

test('AC7.1: since is the latest of the ready put-on, the grant and the give-back comment', () => {
  const events = [
    { event: 'labeled', label: 'ready', actor: 'a', createdAt: '2026-12-10T00:00:00Z' },
    { event: 'labeled', label: 'ready', actor: 'b', createdAt: '2026-12-11T00:00:00Z' },
    { event: 'unlabeled', label: 'ready', actor: 'a', createdAt: '2026-12-12T20:00:00Z' },
    { event: 'labeled', label: 'auto:build', actor: 'a', createdAt: '2026-12-12T21:00:00Z' },
  ];
  assert.equal(pw.sinceOf({ events, grantedAt: '2026-12-09T00:00:00Z', givenBackAt: null }), '2026-12-11T00:00:00.000Z');
  assert.equal(pw.sinceOf({ events, grantedAt: '2026-12-12T00:00:00Z', givenBackAt: '2026-12-11T12:00:00Z' }), '2026-12-12T00:00:00.000Z');
  assert.equal(pw.sinceOf({ events, grantedAt: null, givenBackAt: '2026-12-12T05:00:00Z' }), '2026-12-12T05:00:00.000Z');
  assert.equal(pw.sinceOf({ events: [], grantedAt: 'nope', givenBackAt: null }), null);
});

test('the oldest: a tie on since goes to the lower issue number', () => {
  const t = hoursAgo(3);
  assert.equal(pw.oldestOf([{ number: 9, since: t }, { number: 4, since: t }, { number: 2, since: null }]).number, 4);
  assert.equal(pw.oldestOf([{ number: 1, since: null }, { number: 7, since: t }]).number, 7);
});

test('a plan given back as large reads "given back at Plan"; the Build large form "given back at Build"', () => {
  const planLarge = gb.givenBackComment({ where: 'plan', need: 'large', words: 'the plan needs more than 8 tasks', built: null, points: 0.5, repoName: 'claude-tweaks', number: 5302, release: '6.201.0' });
  assert.equal(pw.reasonText({ reason: 'given-back', givenBack: planLarge }), 'given back at Plan');
  const buildLarge = gb.givenBackComment({ where: 'build', need: 'large', built: 'half', points: 0.5, repoName: 'claude-tweaks', number: 5302, release: '6.201.0' });
  assert.equal(pw.reasonText({ reason: 'given-back', givenBack: buildLarge }), 'given back at Build');
});

test('an item whose given-back comment no longer reads is "given back"', () => {
  assert.equal(pw.reasonText({ reason: 'given-back', givenBack: 'edited' }), 'given back');
  assert.equal(pw.reasonText({ reason: 'screen-path' }), 'a screen path');
});

// the fake answers the list's projected lines (newest first) and each claim read by sha
function claimsApi(list) {
  const calls = [];
  const good = (s) => ({ stdout: s, stderr: '', failure: null, status: null });
  return { calls, api(a, call) {
    calls.push([a, call]);
    if (call === 'read the claims branch') return good(list.map((b, i) => JSON.stringify({ sha: `sha${i}`, message: `Claim issue #${100 + i}`, date: NOW })).join('\n'));
    const i = Number(/ref=sha(\d+)/.exec(a[0])[1]);
    return good(JSON.stringify({ content: JSON.stringify({ runId: 'r' + i, ...list[i] }), sha: 'b' }));
  } };
}

test('the newest claimedAt wins over commit order', () => {
  const blobs = [
    { claimedAt: hoursAgo(50), release: '6.1.0' },
    { claimedAt: hoursAgo(5), release: '6.2.0' },
    { claimedAt: hoursAgo(20), release: '6.3.0' },
    { claimedAt: 'not a date', release: '6.4.0' },
  ];
  const g = claimsApi(blobs);
  assert.deepEqual(pw.lastSessionClaim(g, 'o/n', { now: NOW }), { issue: 101, claimedAt: blobs[1].claimedAt, release: '6.2.0' });
  assert.equal(g.calls.length, 5);
  assert.ok(g.calls[0][0][0].includes(`since=${encodeURIComponent('2026-12-06T12:00:00.000Z')}`));
  assert.equal(pw.lastSessionClaim(claimsApi([blobs[3]]), 'o/n', { now: NOW }), null);
});

test('two claims with the same claimedAt: the newer commit, the first listed, wins', () => {
  const same = { claimedAt: hoursAgo(5), release: '6.2.0' };
  assert.equal(pw.lastSessionClaim(claimsApi([same, same]), 'o/n', { now: NOW }).issue, 100);
});

test('AC9 (plan review decision 1): a claims read failure leaves the heading and one could-not-be-read line', () => {
  assert.deepEqual(pw.blockLines(args({ last: { error: 'gh: Server Error (HTTP 502)' } })), [HEAD, '  (could not be read: gh: Server Error (HTTP 502))']);
});

test('AC9 (plan review decision 2): the summary with a claims failure keeps the count and the oldest', () => {
  const s = pw.summaryLine({ items: ITEMS, last: { error: 'x' }, now: NOW });
  assert.ok(s.endsWith(' · the last session claim here could not be read'));
  assert.ok(s.includes('3 · the oldest #5302, 26 h'));
});

test('the oldest item has no since: the block line and the summary carry no age', () => {
  const undated = [{ number: 5400, reason: 'screen-path', since: null }];
  assert.equal(pw.blockLines(args({ items: undated }))[1], '  1 item · the oldest: #5400, ' + pw.reasonText(undated[0]));
  assert.ok(!pw.blockLines(args({ items: undated }))[1].includes(' ago'));
  assert.equal(pw.summaryLine({ items: undated, last: null, now: NOW }), `${pw.LEAD}1 · the oldest #5400 · no session claim here in the last 7 days`);
});
