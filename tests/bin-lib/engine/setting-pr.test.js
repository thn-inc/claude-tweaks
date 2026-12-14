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
  door: { total: 51, engine: 41, namingGuarded: 28, session: [['scored-file', 2], ['no-write-path', 1]], noKeyFiles: 7, waits: 0, unread: 0 },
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
  const door = { total: 51, engine: 39, namingGuarded: 26, session: [['scored-file', 2], ['no-write-path', 1]], noKeyFiles: 7, waits: 0, unread: 2 };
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
  assert.strictEqual(sp.lineOn(sp.flatOrNull('---\nengine-takes-small: on\nengine-takes-wider: on')), true);
  assert.strictEqual(sp.lineOn(sp.flatOrNull('list:\n- a\nengine-takes-small: on\nengine-takes-wider: on')), true);
  assert.strictEqual(sp.lineOn(sp.flatOrNull('engine-takes-small: on\nengine-takes-wider: on\n...')), true);
  assert.strictEqual(sp.lineOn(sp.flatOrNull('engine-takes-wider: on')), false, 'as the door reads it: wider needs engine-takes-small: on beside it');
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

// ---- the pass (#7030 Task 4) ----
const claim = require('../../../plugin/bin/lib/engine/claim');
const door = require('../../../plugin/bin/lib/engine/door');
const shapes = require('../../../plugin/bin/lib/engine/shapes');
const events = require('../../../plugin/bin/lib/engine/events');
const { readStamps } = require('../../../plugin/bin/lib/engine/stamps');
const { PROTECTED_NAMES } = require('../../../plugin/bin/lib/engine/sandbox');

const SLUG = 'thn-inc/claude-tweaks';
const OTHER = 'thn-inc/dispatch';
const FORK = 'someone/claude-tweaks-fork';
const ENGINE = 'engine-bot';
const POLICY = '.claude-tweaks/policy.yml';
const SMALL_ON = 'engine-takes-small: on\n';
const WIDE_ON = 'engine-takes-small: on\nengine-takes-wider: on\n';
const PROC = shapes.loadProcess();
const SCORED = 'plugin/engine/process.json';
const STAMP = readStamps(JSON.stringify({ v: 2, routes: {
  small: { hash: 'h', scored: [], files: {}, runs: [{ date: '2026-12-12', items: 'small', of: 12, passes: 2, points: 1 }] },
  medium: { hash: 'h', scored: [SCORED], files: {}, against: { route: 'small', hash: 'h', passes: 2 }, runs: [10, 9].map((p) => ({ date: '2026-12-12', items: 'medium', of: 12, passes: p, points: 1 })) },
} }));
const REL = { process: PROC, stamps: STAMP, bar: { v: 1, medium: { passes: 9, of: 12, fixed: '2026-12-11', beats: 'small', attempts: 2 } }, protectedNames: PROTECTED_NAMES };
const MEDIUM = ['ready', 'size:medium', 'auto:build'];
const reply = (stdout) => ({ stdout, failure: null, status: null });
const jsonLines = (rows) => reply(rows.map((x) => JSON.stringify(x)).join('\n'));
const flag = (args, key) => { const a = args.find((x, k) => x.startsWith(key + '=') && args[k - 1] === '-f'); return a === undefined ? null : a.slice(key.length + 1); };
const repoPath = (args) => args.find((a) => /^repos\//.test(a)) || args[0];

// The door outcome of one fixture item: its key files decide the real verdict (a scored file, a no-write path, a guarded path, none).
const doorFacts = (number, keyFiles, policy, labels = MEDIUM) => ({
  repo: SLUG, number,
  issue: { state: 'OPEN', labels, body: 'A body.\n', parent: null, subIssues: 0 },
  claim: 'none', claimDetail: null, granted: labels.includes('auto:build'), setAside: false, editLeft: false, blockedBy: [], givenBack: null,
  card: { screens: [], conventions: [] }, keyFiles, keyFileSizes: keyFiles.map((p) => ({ path: p, chars: 100 })), conventionChars: 0,
  ...door.settingOf(policy, false),
});
const CARD = { guarded: ['src/guarded/**'], screens: [], conventions: [] };
// The acceptance fixture's 51 items: 28 guarded and 13 plain engine items, 2 scored, 1 no-write, 7 with no key files.
function acItems() {
  const out = {};
  let n = 6000;
  const put = (count, keyFiles) => { for (let i = 0; i < count; i++) out[n++] = { labels: MEDIUM, keyFiles }; };
  put(28, ['src/guarded/a.js']); put(13, ['src/a.js']); put(2, [SCORED]); put(1, ['.vscode/settings.json']); put(7, []);
  out[7000] = { labels: MEDIUM, keyFiles: ['src/a.js'], parent: 1 }; // a part: not counted
  out[7001] = { labels: ['ready', 'size:low', 'auto:build'], keyFiles: ['src/a.js'] }; // not medium
  out[7002] = { labels: ['ready', 'size:medium'], keyFiles: ['src/a.js'] }; // no grant: the door's not-in-line, not counted
  return out;
}
const NOW_MS = NOW;
// 41 claims from 6.201.0 (the newest 3 h ago) and 3 older (the newest on #5288 five days ago, one with no time).
function acClaims() {
  const list = [{ issue: 5290, claimedAt: null, release: '6.100.0' }]; // first: a claim with no time is never the last one named
  for (let i = 0; i < 41; i++) list.push({ issue: 5000 + i, claimedAt: new Date(NOW_MS - 3 * H - i * H).toISOString(), release: '6.201.0' });
  list.push({ issue: 5288, claimedAt: new Date(NOW_MS - 5 * 24 * H).toISOString(), release: '6.199.0' });
  list.push({ issue: 5289, claimedAt: new Date(NOW_MS - 6 * 24 * H).toISOString(), release: null });
  return list;
}

function fakeWorld({ prs = [], filesAt = {}, parents = {}, pullsState = {}, prFiles = {}, items = {}, claims = [], mains = { [OTHER]: WIDE_ON }, unread = [] } = {}) {
  const w = { calls: [], paths: [], posts: [], said: [], down: {}, comments: {}, prs, filesAt, parents, pullsState, prFiles, items, claims, mains, nextId: 100 };
  w.github = {
    api(args, call) {
      w.calls.push(call);
      w.paths.push(repoPath(args));
      if (w.down[call]) return { stdout: null, failure: null, status: 502, error: 'gh: Bad Gateway (HTTP 502)' };
      const p = repoPath(args);
      const n = Number((/\/(?:pulls|issues)\/(\d+)/.exec(p) || [])[1]);
      if (call === 'list open pull requests') return jsonLines(w.prs.map((x) => ({ number: x.number, title: 't', head: { sha: x.head, repo: { full_name: x.fork || SLUG } }, base: { sha: x.base, ref: x.baseRef || 'main', repo: { default_branch: 'main' } } })));
      if (call === 'list the files of a pull request') return jsonLines((w.prFiles[n] || [POLICY]).map((f) => (typeof f === 'string' ? { filename: f, patch: '', sha: 'b' } : { sha: 'b', ...f })));
      if (call === 'read a file at a commit') {
        const ref = decodeURIComponent(/\?ref=(.*)$/.exec(p)[1]);
        if (w.filesAt[ref] === undefined || w.filesAt[ref] === null) return { stdout: '', failure: null, status: 404, error: 'Not Found' };
        return reply(JSON.stringify({ type: 'file', encoding: 'base64', content: Buffer.from(w.filesAt[ref]).toString('base64') }));
      }
      if (call === 'read a commit') { const sha = /commits\/([^/?]+)$/.exec(p)[1]; return reply(JSON.stringify({ parents: w.parents[sha] ? [{ sha: w.parents[sha] }] : [] })); }
      if (call === 'read a pull request') {
        const s = w.pullsState[n];
        return reply(JSON.stringify({ number: n, state: s.state, merged: s.merged === true, merge_commit_sha: s.mergeCommit || null, merged_at: s.mergedAt || null, head: { sha: 'h' }, base: { ref: 'main', sha: s.baseSha || 'x' } }));
      }
      if (call === 'read the comments of an issue') return jsonLines((w.comments[n] || []).map((c) => ({ id: c.id, user: { login: c.login, type: 'Bot' }, body: c.body })));
      if (call === 'comment on an issue') {
        const body = flag(args, 'body');
        w.posts.push({ n, body });
        (w.comments[n] = w.comments[n] || []).push({ id: w.nextId++, login: ENGINE, body });
        return reply(JSON.stringify({ id: w.nextId }));
      }
      if (call === 'list open issues') {
        const nodes = Object.entries(w.items).map(([num, i]) => ({ number: Number(num), title: 't', labels: { nodes: i.labels.map((name) => ({ name })) }, parent: i.parent ? { number: i.parent } : null, subIssues: { totalCount: 0 } }));
        return reply(JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
      }
      if (call === 'read the claims branch') return jsonLines(w.claims.map((c, i) => ({ sha: 'c' + i, message: 'Claim issue #' + c.issue, date: c.claimedAt })));
      if (call === 'read the claim') {
        const i = Number(/ref=c(\d+)$/.exec(p)[1]);
        const c = w.claims[i];
        const blob = { runId: 'session-' + i, ...(c.claimedAt ? { claimedAt: c.claimedAt } : {}), ...(c.release ? { release: c.release } : {}) };
        return reply(JSON.stringify({ content: JSON.stringify(blob), sha: 'b' + i }));
      }
      if (call === 'read the repository') return reply(JSON.stringify({ default_branch: 'main' }));
      if (call === 'read a file on a branch') {
        const m = /^repos\/([^/]+\/[^/]+)\/contents\/(.+)\?ref=main$/.exec(p);
        if (!m || m[2] !== POLICY || w.mains[m[1]] === undefined) return { stdout: '', failure: null, status: 404, error: 'Not Found' };
        return reply(JSON.stringify({ text: w.mains[m[1]] }));
      }
      throw new Error('unexpected call: ' + call);
    },
    // as claim.js's client: the default branch ('read the repository'), then the file on it ('read a file on a branch')
    fileAtMain(slug, p) {
      const branch = JSON.parse(w.github.api([`repos/${slug}`], 'read the repository').stdout).default_branch;
      const r = w.github.api([`repos/${slug}/contents/${p}?ref=${branch}`], 'read a file on a branch');
      if (r.status === 404) return null;
      if (r.status !== null || r.failure !== null) throw new claim.GithubError(p, 'down', { status: r.status });
      return { text: JSON.parse(r.stdout).text, sha7: 'abc1234' };
    },
    engineMatcher: () => (actor) => claim.isEngineLogin(ENGINE, actor, 'fixed'),
  };
  w.gather = (args) => {
    const i = w.items[args.number];
    if (unread.includes(args.number)) throw new claim.GithubError('issue', 'down');
    const facts = doorFacts(args.number, i.keyFiles, args.policy, i.labels);
    return { facts: i.claimed ? { ...facts, claim: 'foreign', claimDetail: 'another session holds it' } : facts, card: CARD };
  };
  return w;
}
function passDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setting-pr-pass-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// One pass: the AC1 release and clock, the world's gather seam.
const run = (w, dir, { memo = new Map(), repos = [SLUG, OTHER], nowMs = NOW_MS, version = '6.201.0' } = {}) => sp.settingPrPass({
  github: w.github, slug: SLUG, dir, now: () => new Date(nowMs), memo, repos,
  doorWho: () => ({ host: 'h', machine: null, now: () => new Date(nowMs), process: PROC, release: REL }),
  say: (l) => w.said.push(l), scrub: pathScrubber(dir), deps: { gather: w.gather, version: () => version },
});
const acWorld = (o = {}) => fakeWorld({ prs: [{ number: 7200, head: 'h1', base: 'b1' }], filesAt: { b1: SMALL_ON, h1: WIDE_ON }, items: acItems(), claims: acClaims(), ...o });

test('(1) the AC1 fixture posts exactly the acceptance comment once and writes its state row', (t) => {
  const w = acWorld();
  const dir = passDir(t);
  run(w, dir);
  assert.deepStrictEqual(w.posts.map((p) => p.n), [7200]);
  assert.strictEqual(w.posts[0].body, SPEC_BLOCK + '\n' + MARKER);
  assert.deepStrictEqual(sp.readState(dir).prs, [{ repo: SLUG, pr: 7200, direction: 'on', commentedAt: new Date(NOW_MS).toISOString(), replied: false }]);
  assert.deepStrictEqual(w.said, []);
});

test('(2) a second pass posts nothing; a new head sha with changed counts posts nothing', (t) => {
  const w = acWorld();
  const dir = passDir(t);
  const memo = new Map();
  run(w, dir, { memo });
  run(w, dir, { memo });
  w.prs[0].head = 'h2'; w.filesAt.h2 = WIDE_ON + 'other: x\n'; delete w.items[6000];
  run(w, dir, { memo });
  run(w, dir);
  assert.strictEqual(w.posts.length, 1);
});

test('(3) a head file that does not parse: no comment, one line per head sha, read again each pass', (t) => {
  const w = acWorld({ filesAt: { b1: SMALL_ON, h1: 'garbage line' } });
  const dir = passDir(t);
  const memo = new Map();
  run(w, dir, { memo });
  const reads = w.calls.filter((c) => c === 'read a file at a commit').length;
  run(w, dir, { memo });
  assert.strictEqual(w.posts.length, 0);
  assert.deepStrictEqual(w.said, [SLUG + "#7200: the settings file at the pull request's head does not parse; read again next cycle"]);
  assert.strictEqual(w.calls.filter((c) => c === 'read a file at a commit').length, reads * 2, 'read again on the next pass');
  assert.deepStrictEqual(sp.readState(dir).prs, []);
});

test('(4) a policy change without the line: no comment, and the next pass reads no file (memo)', (t) => {
  const w = acWorld({ filesAt: { b1: SMALL_ON, h1: SMALL_ON + 'other: 1\n' } });
  const dir = passDir(t);
  const memo = new Map();
  run(w, dir, { memo });
  const before = w.calls.length;
  run(w, dir, { memo });
  assert.strictEqual(w.posts.length, 0);
  assert.deepStrictEqual(w.calls.slice(before), ['list open pull requests']);
  // a pull request that touches no settings file is quiet too
  const v = acWorld({ prFiles: { 7200: ['src/a.js'] } });
  run(v, passDir(t), { memo: new Map() });
  assert.strictEqual(v.posts.length, 0);
  assert.ok(!v.calls.includes('read a file at a commit'));
});

test('(5) a fork pull request gets the comment, and no call path names the fork', (t) => {
  const w = acWorld({ prs: [{ number: 7200, head: 'h1', base: 'b1', fork: FORK }] });
  run(w, passDir(t));
  assert.strictEqual(w.posts.length, 1);
  assert.ok(w.paths.every((p) => !p.includes(FORK) && !p.includes('someone/')), w.paths.find((p) => p.includes('someone')));
});

test('(6) policy.yml created at head gives the on comment; deleted at head with base on gives the off comment', (t) => {
  const created = acWorld({ filesAt: { h1: WIDE_ON } });
  run(created, passDir(t));
  assert.strictEqual(created.posts.length, 1);
  assert.ok(created.posts[0].body.startsWith('This pull request switches the wider route on in '));
  const deleted = acWorld({ filesAt: { b1: WIDE_ON } });
  const dir = passDir(t);
  run(deleted, dir);
  assert.strictEqual(deleted.posts.length, 1);
  assert.ok(deleted.posts[0].body.startsWith('This pull request switches the wider route off in '));
  assert.ok(deleted.posts[0].body.includes('Once this merges, medium items stay with the session lane'));
  assert.ok(deleted.posts[0].body.includes("  the session lane's    51 · not small 51"), 'the door read with the head line off');
  assert.strictEqual(sp.readState(dir).prs[0].direction, 'off');
});

// Comment on the open pull request, then merge it: the pull request leaves the open list and reads merged at \`mergeCommit\`.
function mergeAfterComment(t, w, { mergeCommit = 'm1', parent = 'p1', direction = 'on' } = {}) {
  const dir = passDir(t);
  run(w, dir);
  assert.strictEqual(w.posts.length, 1);
  assert.strictEqual(sp.readState(dir).prs[0].direction, direction);
  w.prs = [];
  w.pullsState[7200] = { state: 'closed', merged: true, mergeCommit, mergedAt: '2027-01-12T08:00:00Z', baseSha: 'b1' };
  w.parents[mergeCommit] = parent;
  return dir;
}
const AFTER = '<!-- engine-setting-pr claude-tweaks#7200 after -->';

test('(7) the addition reverted before the merge: no reply, the row is marked replied', (t) => {
  const w = acWorld();
  const dir = mergeAfterComment(t, w);
  Object.assign(w.filesAt, { m1: SMALL_ON, p1: SMALL_ON });
  run(w, dir);
  run(w, dir);
  assert.strictEqual(w.posts.length, 1);
  assert.strictEqual(sp.readState(dir).prs[0].replied, true);
});

test('(7b) main gained the line through another pull request first: merge commit and its first parent both on, no reply', (t) => {
  const w = acWorld();
  const dir = mergeAfterComment(t, w);
  Object.assign(w.filesAt, { m1: WIDE_ON, p1: WIDE_ON }); // b1 (the pull's base.sha) is off: base.sha alone would have replied
  run(w, dir);
  assert.strictEqual(w.posts.length, 1);
  assert.strictEqual(sp.readState(dir).prs[0].replied, true);
  assert.ok(w.paths.some((p) => p.endsWith('?ref=p1')) && !w.paths.slice(-5).some((p) => p.endsWith('?ref=b1')));
});

// GitHub's patch of the settings file, against the merge base
const ADDS_LINE = '@@ -1 +1,2 @@\n engine-takes-small: on\n+engine-takes-wider: on';
const OTHER_LINE = '@@ -1,2 +1,3 @@\n engine-takes-small: on\n engine-takes-wider: on\n+other: 1';

test('(7c) a quiet pull request that adds the line, whose base moves so the line now changes, is commented on the next pass', (t) => {
  // another pull request added the same line first: base and head both on, quiet; then main took it out again
  const w = acWorld({ filesAt: { b1: WIDE_ON, h1: WIDE_ON }, prFiles: { 7200: [{ filename: POLICY, patch: ADDS_LINE }] } });
  const dir = passDir(t);
  const memo = new Map();
  run(w, dir, { memo });
  assert.strictEqual(w.posts.length, 0);
  w.prs[0].base = 'b2'; w.filesAt.b2 = SMALL_ON;
  run(w, dir, { memo });
  assert.strictEqual(w.posts.length, 1);
  assert.ok(w.posts[0].body.startsWith('This pull request switches the wider route on in '));
});

test('(7d) a stale pull request whose own patch does not name the line: base gains it through another merge, no comment', (t) => {
  // head is off (branched before the line); base.sha moved past the merge that added it; the patch touches another key
  const w = acWorld({ filesAt: { b1: WIDE_ON, h1: SMALL_ON + 'other: 1\n' }, prFiles: { 7200: [{ filename: POLICY, patch: '@@ -1 +1,2 @@\n engine-takes-small: on\n+other: 1' }] } });
  const dir = passDir(t);
  run(w, dir);
  assert.strictEqual(w.posts.length, 0);
  assert.deepStrictEqual(sp.readState(dir).prs, []);
  assert.ok(!w.calls.includes('read a file at a commit'), 'decided from the patch, before the base and head reads');
  // a patch naming the line only in context (not a + or - line) is quiet too
  const ctx = acWorld({ filesAt: { b1: SMALL_ON, h1: WIDE_ON + 'other: 1\n' }, prFiles: { 7200: [{ filename: POLICY, patch: OTHER_LINE }] } });
  run(ctx, passDir(t));
  assert.strictEqual(ctx.posts.length, 0);
  // no patch from GitHub (binary or too large): the base and head decide, as before
  const none = acWorld({ filesAt: { b1: WIDE_ON, h1: SMALL_ON + 'other: 1\n' }, prFiles: { 7200: [{ filename: POLICY, patch: '' }] } });
  run(none, passDir(t));
  assert.strictEqual(none.posts.length, 1);
  assert.ok(none.posts[0].body.startsWith('This pull request switches the wider route off in '));
});

test('(8) the reply: the other repository on gives the second form; absent there, the first form names it', (t) => {
  const on = acWorld();
  const dir = mergeAfterComment(t, on);
  Object.assign(on.filesAt, { m1: WIDE_ON, p1: SMALL_ON });
  run(on, dir);
  assert.strictEqual(on.posts[1].body, sp.afterText({ slug: SLUG, pr: 7200, direction: 'on', missing: [], mergedAt: '2027-01-12T08:00:00Z' }));
  assert.ok(on.posts[1].body.includes("The measure's four weeks run from this merge, 2027-01-12."));
  const absent = acWorld({ mains: {} });
  const d2 = mergeAfterComment(t, absent);
  Object.assign(absent.filesAt, { m1: WIDE_ON, p1: SMALL_ON });
  run(absent, d2);
  assert.ok(absent.posts[1].body.includes("They run from the same merge in thn-inc/dispatch."));
  assert.strictEqual(sp.readState(d2).prs[0].replied, true);
  // wider on but small off there: the door reads the route off, so it is still missing
  const widerOnly = acWorld({ mains: { [OTHER]: 'engine-takes-wider: on\n' } });
  const d3 = mergeAfterComment(t, widerOnly);
  Object.assign(widerOnly.filesAt, { m1: WIDE_ON, p1: SMALL_ON });
  run(widerOnly, d3);
  assert.ok(widerOnly.posts[1].body.includes("They run from the same merge in thn-inc/dispatch."));
});

test('(9) an off pull request merged gets the off reply', (t) => {
  const w = acWorld({ filesAt: { b1: WIDE_ON, h1: SMALL_ON } });
  const dir = mergeAfterComment(t, w, { direction: 'off' });
  Object.assign(w.filesAt, { m1: SMALL_ON, p1: WIDE_ON });
  run(w, dir);
  assert.strictEqual(w.posts[1].body, sp.afterText({ slug: SLUG, pr: 7200, direction: 'off', mergedAt: '2027-01-12T08:00:00Z' }));
});

test('(10) a restart (a fresh memo, the same folder) replies once', (t) => {
  const w = acWorld();
  const dir = mergeAfterComment(t, w);
  Object.assign(w.filesAt, { m1: WIDE_ON, p1: SMALL_ON });
  run(w, dir, { memo: new Map() });
  run(w, dir, { memo: new Map() });
  assert.strictEqual(w.posts.length, 2);
  // the reply posted, its row write lost: the after marker marks it replied with nothing posted
  const row = sp.readState(dir);
  row.prs[0].replied = false;
  sp.writeState(dir, row);
  run(w, dir, { memo: new Map() });
  assert.strictEqual(w.posts.length, 2);
  assert.strictEqual(sp.readState(dir).prs[0].replied, true);
});

test('(11) closed unmerged: the row is dropped and nothing is posted', (t) => {
  const w = acWorld();
  const dir = mergeAfterComment(t, w);
  w.pullsState[7200] = { state: 'closed', merged: false };
  run(w, dir);
  assert.strictEqual(w.posts.length, 1);
  assert.deepStrictEqual(sp.readState(dir).prs, []);
});

test('(12) the comment posted, its state write lost: the next pass finds the marker, posts nothing, writes the row', (t) => {
  const w = acWorld();
  const dir = passDir(t);
  run(w, dir);
  fs.rmSync(path.join(dir, sp.STATE_FILE));
  run(w, dir, { memo: new Map() });
  assert.strictEqual(w.posts.length, 1);
  assert.strictEqual(sp.readState(dir).prs.length, 1);
  // a comment by someone else ending with the marker does not count
  const v = acWorld();
  v.comments[7200] = [{ id: 1, login: 'mallory', body: 'x\n' + MARKER }];
  run(v, passDir(t));
  assert.strictEqual(v.posts.length, 1);
});

test('(13) the door unread for 2 of 51: the unread line, the comment still posted', (t) => {
  const w = fakeWorld({ prs: [{ number: 7200, head: 'h1', base: 'b1' }], filesAt: { b1: SMALL_ON, h1: WIDE_ON }, items: acItems(), claims: acClaims(), unread: [6000, 6001] });
  run(w, passDir(t));
  assert.strictEqual(w.posts.length, 1);
  const body = w.posts[0].body;
  assert.ok(body.includes("The door over this repository's 51 granted"));
  assert.ok(body.includes("  the engine's          39 · of those, 26 name a guarded path"));
  assert.ok(body.includes('\n2 of these items could not be read and are not counted above.\n'));
});

const mark = (value, minutes = 0) => ({ minutes, kind: 'decided', repo: SLUG, item: null, station: 'accept', decision: 'set', setting: 'count-mark', value, by: 'maintainer', ...(value === 'here' ? { markedAt: '2026-12-12T09:00:00.000Z' } : {}), settingsIssue: 1, settingsComment: 55 });
function writeEvents(dir, list) {
  const T0 = Date.parse('2026-12-12T09:00:00Z');
  for (const { minutes, ...event } of list) events.appendEvent({ dir, event, now: () => new Date(T0 + minutes * 60000), account: 'a1' });
}
const merged = (count) => {
  const out = [];
  for (let k = 1; k <= count; k++) {
    out.push({ minutes: 10 * k, kind: 'planned', repo: SLUG, item: 100 + k, process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop' });
    out.push({ minutes: 10 * k + 5, kind: 'finished', repo: SLUG, item: 100 + k, station: 'merge', step: 'land', try: 1, outcome: 'passed' });
  }
  return out;
};

test('(14) the count mark: here and 22 merged gives the two lines; gone leaves them out', (t) => {
  const here = passDir(t);
  writeEvents(here, [mark('here'), ...merged(22)]);
  const w = acWorld();
  run(w, here);
  assert.strictEqual(w.posts[0].body, [SPEC_BLOCK, ...COUNT_LINES, MARKER].join('\n'));
  const gone = passDir(t);
  writeEvents(gone, [mark('here'), ...merged(22), mark('gone', 9999)]);
  const v = acWorld();
  run(v, gone);
  assert.strictEqual(v.posts[0].body, SPEC_BLOCK + '\n' + MARKER);
  // an events file that cannot be read leaves the count out, and the comment is still posted
  const broken = passDir(t);
  fs.mkdirSync(path.join(broken, 'events.jsonl'));
  const b = acWorld();
  run(b, broken);
  assert.strictEqual(b.posts[0].body, SPEC_BLOCK + '\n' + MARKER);
});

test('(15) Proof(auth): every call is a read of CALL_PERMISSIONS except the one comment write, over a before and after run', (t) => {
  const w = acWorld();
  const dir = mergeAfterComment(t, w);
  Object.assign(w.filesAt, { m1: WIDE_ON, p1: SMALL_ON });
  run(w, dir);
  assert.strictEqual(w.posts.length, 2);
  const named = [...new Set(w.calls)].sort();
  for (const c of ['read the repository', 'read a file on a branch']) assert.ok(named.includes(c), `the other repository's setting is read through ${c}`);
  for (const c of named) {
    assert.ok(Object.prototype.hasOwnProperty.call(claim.CALL_PERMISSIONS, c), c);
    if (c !== 'comment on an issue') assert.strictEqual(claim.CALL_PERMISSIONS[c].level, 'read', c);
  }
  assert.ok(named.includes('comment on an issue'));
  assert.deepStrictEqual(named.filter((c) => claim.CALL_PERMISSIONS[c].level !== 'read'), ['comment on an issue']);
  assert.strictEqual(claim.CALL_PERMISSIONS['comment on an issue'].level, 'write');
  assert.ok(w.paths.every((p) => !p.includes('someone/')));
});

test('(16) the open list is read on every page: a settings pull request on the second page is commented', (t) => {
  const prs = [];
  for (let i = 0; i < 100; i++) prs.push({ number: 8000 + i, head: 'x' + i, base: 'y' + i });
  prs.push({ number: 7200, head: 'h1', base: 'b1' });
  const w = acWorld({ prs, prFiles: Object.fromEntries(prs.slice(0, 100).map((p) => [p.number, ['src/a.js']])) });
  const seen = [];
  const api = w.github.api;
  w.github.api = (args, call) => { if (call === 'list open pull requests') seen.push(args); return api(args, call); };
  run(w, passDir(t));
  assert.ok(seen[0].includes('--paginate'));
  assert.deepStrictEqual(w.posts.map((p) => p.n), [7200]);
});

test('a failed read ends the pass with one line, a NoCredentialError is rethrown, a refused post writes no row', (t) => {
  const w = acWorld();
  w.down['read the claims branch'] = true;
  const dir = passDir(t);
  run(w, dir);
  assert.strictEqual(w.posts.length, 0);
  assert.strictEqual(w.said.length, 1);
  assert.match(w.said[0], /^thn-inc\/claude-tweaks: the settings pull requests could not be read \(.+\); tried again next cycle$/);
  assert.deepStrictEqual(sp.readState(dir).prs, []);
  const c = acWorld();
  c.github.api = () => { throw new claim.NoCredentialError('no token'); };
  assert.throws(() => run(c, passDir(t)), (e) => e.name === 'NoCredentialError');
  const r = acWorld();
  r.down['comment on an issue'] = true;
  const d3 = passDir(t);
  run(r, d3);
  assert.deepStrictEqual(r.said, [`${SLUG}#7200: the comment could not be posted (comment: gh: Bad Gateway (HTTP 502)); tried again next cycle`]);
  assert.deepStrictEqual(sp.readState(d3).prs, []);
});

test('(review 5) a refused reply has its own line and leaves the row unreplied', (t) => {
  const w = acWorld();
  const dir = mergeAfterComment(t, w);
  Object.assign(w.filesAt, { m1: WIDE_ON, p1: SMALL_ON });
  w.down['comment on an issue'] = true;
  run(w, dir);
  assert.deepStrictEqual(w.said, [`${SLUG}#7200: the comment could not be posted (comment: gh: Bad Gateway (HTTP 502)); tried again next cycle`]);
  assert.strictEqual(sp.readState(dir).prs[0].replied, false);
});

test('(review 1) an ungranted item another session claimed is not counted', (t) => {
  const items = { ...acItems(), 7003: { labels: ['ready', 'size:medium'], keyFiles: ['src/a.js'], claimed: true } };
  const w = acWorld({ items });
  run(w, passDir(t));
  assert.strictEqual(w.posts[0].body, SPEC_BLOCK + '\n' + MARKER);
});

test('(review 2) merged with no merge commit: one line, no reply, the row marked replied', (t) => {
  const w = acWorld();
  const dir = mergeAfterComment(t, w);
  w.pullsState[7200].mergeCommit = null;
  run(w, dir);
  run(w, dir);
  assert.strictEqual(w.posts.length, 1);
  assert.deepStrictEqual(w.said, [`${SLUG}#7200: merged with no merge commit to read; no reply`]);
  assert.strictEqual(sp.readState(dir).prs[0].replied, true);
});

test('(review 3) an unparseable base: no comment, one line per base sha, read again next cycle', (t) => {
  const w = acWorld({ filesAt: { b1: 'garbage line', h1: WIDE_ON } });
  const dir = passDir(t);
  const memo = new Map();
  run(w, dir, { memo });
  run(w, dir, { memo });
  assert.strictEqual(w.posts.length, 0);
  assert.deepStrictEqual(w.said, [`${SLUG}#7200: the settings file at the pull request's base does not parse; read again next cycle`]);
  assert.deepStrictEqual(sp.readState(dir).prs, []);
  w.filesAt.b1 = SMALL_ON; // not memoed quiet: the same shas are read again
  run(w, dir, { memo });
  assert.strictEqual(w.posts.length, 1);
});

test('(review 3) an unparseable file at the merge or its first parent: one line, no reply, the row marked replied', (t) => {
  for (const files of [{ m1: 'garbage line', p1: SMALL_ON }, { m1: WIDE_ON, p1: 'garbage line' }]) {
    const w = acWorld();
    const dir = mergeAfterComment(t, w);
    Object.assign(w.filesAt, files);
    run(w, dir);
    run(w, dir);
    assert.strictEqual(w.posts.length, 1, JSON.stringify(files));
    assert.deepStrictEqual(w.said, [`${SLUG}#7200: the settings file at the merge does not parse; no reply`], JSON.stringify(files));
    assert.strictEqual(sp.readState(dir).prs[0].replied, true);
  }
});

test('(review 6) a pull request no longer open leaves the memo; another repository\'s entries stay', (t) => {
  const w = acWorld({ prs: [{ number: 7200, head: 'h1', base: 'b1' }, { number: 7201, head: 'h2', base: 'b2' }], prFiles: { 7201: ['src/a.js'] }, filesAt: { b1: SMALL_ON, h1: 'garbage line' } });
  const dir = passDir(t);
  const memo = new Map([['other/repo#7201', { headSha: 'x', baseSha: 'y' }]]);
  run(w, dir, { memo });
  assert.deepStrictEqual([...memo.keys()].sort(), ['other/repo#7201', `${SLUG}#7200 head h1`, `${SLUG}#7201`].sort());
  w.prs = [];
  run(w, dir, { memo });
  assert.deepStrictEqual([...memo.keys()], ['other/repo#7201']);
});

test('readState: a v1 file keeps only its rows of the right shape', (t) => {
  const dir = passDir(t);
  const good = { repo: SLUG, pr: 2, direction: 'on', commentedAt: null, replied: false };
  fs.writeFileSync(path.join(dir, sp.STATE_FILE), JSON.stringify({ v: 1, prs: [{ repo: SLUG, pr: '1', direction: 'on', commentedAt: 'x', replied: false }, good] }));
  assert.deepStrictEqual(sp.readState(dir).prs, [good]);
});

test('readState: missing, unparseable or another version gives no rows', (t) => {
  const dir = passDir(t);
  assert.deepStrictEqual(sp.readState(dir), { v: 1, prs: [] });
  fs.writeFileSync(path.join(dir, sp.STATE_FILE), '{nope');
  assert.deepStrictEqual(sp.readState(dir).prs, []);
  fs.writeFileSync(path.join(dir, sp.STATE_FILE), JSON.stringify({ v: 2, prs: [{ repo: SLUG, pr: 1, direction: 'on', commentedAt: 'x', replied: false }] }));
  assert.deepStrictEqual(sp.readState(dir).prs, []);
  sp.writeState(dir, { v: 1, prs: [{ repo: SLUG, pr: 1, direction: 'on', commentedAt: 'x', replied: false }] });
  assert.strictEqual(sp.readState(dir).prs.length, 1);
});

test('(fix 2) a kill after the comment is posted and before it is marked: merged before the next pass, one reply and no second comment', (t) => {
  const w = acWorld();
  const dir = passDir(t);
  const api = w.github.api;
  w.github.api = (args, call) => {
    const r = api(args, call);
    if (call === 'comment on an issue') throw new Error('killed after the post');
    return r;
  };
  assert.throws(() => run(w, dir), /killed after the post/);
  w.github.api = api;
  assert.strictEqual(w.posts.length, 1);
  assert.deepStrictEqual(sp.readState(dir).prs, [{ repo: SLUG, pr: 7200, direction: 'on', commentedAt: null, replied: false }]);
  w.prs = [];
  w.pullsState[7200] = { state: 'closed', merged: true, mergeCommit: 'm1', mergedAt: '2027-01-12T08:00:00Z', baseSha: 'b1' };
  w.parents.m1 = 'p1';
  Object.assign(w.filesAt, { m1: WIDE_ON, p1: SMALL_ON });
  run(w, dir, { memo: new Map() });
  assert.strictEqual(w.posts.length, 2);
  assert.ok(w.posts[1].body.endsWith(AFTER));
  assert.strictEqual(sp.readState(dir).prs[0].replied, true);
});

test('(fix 2) a pending row with no marker: still open, commented once in the same pass; merged or closed, dropped', (t) => {
  const pending = { repo: SLUG, pr: 7200, direction: 'on', commentedAt: null, replied: false };
  const w = acWorld();
  const dir = passDir(t);
  sp.writeState(dir, { v: 1, prs: [{ ...pending }] });
  run(w, dir);
  assert.strictEqual(w.posts.length, 1);
  assert.strictEqual(sp.readState(dir).prs[0].commentedAt, new Date(NOW_MS).toISOString());
  const m = acWorld({ prs: [] });
  m.pullsState[7200] = { state: 'closed', merged: true, mergeCommit: 'm1', mergedAt: '2027-01-12T08:00:00Z' };
  const d2 = passDir(t);
  sp.writeState(d2, { v: 1, prs: [{ ...pending }] });
  run(m, d2);
  assert.strictEqual(m.posts.length, 0);
  assert.deepStrictEqual(sp.readState(d2).prs, []);
});

test('(fix 3) a read that keeps failing is said once while its text stays the same, again once it changes or clears', (t) => {
  const w = acWorld();
  w.down['list open pull requests'] = true;
  const dir = passDir(t);
  const memo = new Map();
  run(w, dir, { memo });
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 1);
  assert.match(w.said[0], /^thn-inc\/claude-tweaks: the settings pull requests could not be read \(.+\); tried again next cycle$/);
  delete w.down['list open pull requests'];
  w.down['read the claims branch'] = true; // another failure, another text
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 2);
  assert.notStrictEqual(w.said[1], w.said[0]);
  delete w.down['read the claims branch'];
  run(w, dir, { memo }); // a pass that reads clears it
  w.prs = [];
  w.down['list open pull requests'] = true;
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 3);
  assert.strictEqual(w.said[2], w.said[0]);
});

test('a pass whose reads succeed but whose post is refused clears the stored unread line, so the same read failure is said again', (t) => {
  const w = acWorld();
  const dir = passDir(t);
  const memo = new Map();
  w.down['read the claims branch'] = true;
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 1);
  const unread = w.said[0];
  delete w.down['read the claims branch'];
  w.down['comment on an issue'] = true; // reads fine, the post is refused
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 2);
  assert.match(w.said[1], /the comment could not be posted/);
  delete w.down['comment on an issue'];
  w.down['read the claims branch'] = true; // the same read failure again
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 3);
  assert.strictEqual(w.said[2], unread);
});

test('(fix 4) a replied row is kept 30 days from its reply, then pruned when the state is written', (t) => {
  const w = acWorld();
  const dir = mergeAfterComment(t, w);
  Object.assign(w.filesAt, { m1: WIDE_ON, p1: SMALL_ON });
  run(w, dir);
  const row = sp.readState(dir).prs[0];
  assert.strictEqual(row.replied, true);
  assert.strictEqual(row.repliedAt, new Date(NOW_MS).toISOString());
  // a later write (another pull request's comment) at exactly 30 days keeps it; past 30 days drops it
  const later = (ms, number, head) => {
    w.prs.push({ number, head, base: 'b1' }); // the earlier one stays open
    w.filesAt[head] = WIDE_ON;
    run(w, dir, { nowMs: ms, memo: new Map() });
    return sp.readState(dir).prs.map((r) => r.pr);
  };
  assert.deepStrictEqual(later(NOW_MS + 30 * 24 * H, 7300, 'h30'), [7200, 7300]);
  assert.deepStrictEqual(later(NOW_MS + 30 * 24 * H + 1, 7301, 'h31'), [7300, 7301]);
});

test('(review fix 1) a refused comment on one settings pull request does not stop the next one', (t) => {
  const w = acWorld({ prs: [{ number: 7200, head: 'h1', base: 'b1' }, { number: 7201, head: 'h2', base: 'b1' }], filesAt: { b1: SMALL_ON, h1: WIDE_ON, h2: WIDE_ON } });
  const api = w.github.api;
  w.github.api = (args, call) => {
    if (call === 'comment on an issue' && repoPath(args).includes('/issues/7200/')) { w.calls.push(call); return { stdout: null, failure: null, status: 502, error: 'gh: Bad Gateway (HTTP 502)' }; }
    return api(args, call);
  };
  const dir = passDir(t);
  run(w, dir);
  assert.deepStrictEqual(w.posts.map((p) => p.n), [7201]);
  assert.deepStrictEqual(w.said, [`${SLUG}#7200: the comment could not be posted (comment: gh: Bad Gateway (HTTP 502)); tried again next cycle`]);
  assert.deepStrictEqual(sp.readState(dir).prs.map((r) => r.pr), [7201]);
});

test('(review fix 1) a merged row whose pull request cannot be read does not stop the next row\'s reply', (t) => {
  const w = acWorld({ prs: [] });
  const dir = passDir(t);
  const at = new Date(NOW_MS).toISOString();
  sp.writeState(dir, { v: 1, prs: [7200, 7201].map((pr) => ({ repo: SLUG, pr, direction: 'on', commentedAt: at, replied: false })) });
  for (const [n, m, p] of [[7200, 'm1', 'p1'], [7201, 'm2', 'p2']]) {
    w.pullsState[n] = { state: 'closed', merged: true, mergeCommit: m, mergedAt: '2027-01-12T08:00:00Z' };
    w.parents[m] = p;
    Object.assign(w.filesAt, { [m]: WIDE_ON, [p]: SMALL_ON });
  }
  const api = w.github.api;
  w.github.api = (args, call) => {
    if (call === 'read a pull request' && /\/pulls\/7200$/.test(repoPath(args))) { w.calls.push(call); return { stdout: null, failure: null, status: 502, error: 'gh: Bad Gateway (HTTP 502)' }; }
    return api(args, call);
  };
  run(w, dir);
  assert.deepStrictEqual(w.posts.map((p) => p.n), [7201]);
  assert.ok(w.posts[0].body.endsWith('<!-- engine-setting-pr claude-tweaks#7201 after -->'));
  assert.strictEqual(w.said.length, 1);
  assert.match(w.said[0], /^thn-inc\/claude-tweaks: the settings pull requests could not be read \(.+\); tried again next cycle$/);
  const rows = sp.readState(dir).prs;
  assert.strictEqual(rows.find((r) => r.pr === 7200).replied, false);
  assert.strictEqual(rows.find((r) => r.pr === 7201).replied, true);
});

test('(review fix 1b) two pull requests whose files cannot be read: each line said once while it comes back, again after a clean pass', (t) => {
  const w = acWorld({ prs: [{ number: 7200, head: 'h1', base: 'b1' }, { number: 7201, head: 'h2', base: 'b1' }], filesAt: { b1: SMALL_ON, h1: WIDE_ON, h2: WIDE_ON } });
  const api = w.github.api;
  let down = true;
  w.github.api = (args, call) => {
    if (down && call === 'list the files of a pull request') { w.calls.push(call); return { stdout: null, failure: null, status: 502, error: 'gh: Bad Gateway (HTTP 502)' }; }
    return api(args, call);
  };
  const dir = passDir(t);
  const memo = new Map();
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 2);
  assert.ok(w.said[0].includes('#7200') && w.said[1].includes('#7201'), w.said.join('\n'));
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 2, 'both lines kept quiet on the next failing pass');
  down = false;
  run(w, dir, { memo });
  assert.deepStrictEqual(w.posts.map((p) => p.n), [7200, 7201]);
  down = true;
  w.prs.push({ number: 7202, head: 'h3', base: 'b1' }); w.filesAt.h3 = WIDE_ON;
  run(w, dir, { memo });
  assert.strictEqual(w.said.length, 3, 'a failure after a clean pass is said again');
});

test('(review fix 2) the claims branch is read for exactly the last 7 days', (t) => {
  const w = acWorld();
  run(w, passDir(t));
  const i = w.calls.indexOf('read the claims branch');
  assert.ok(i >= 0);
  const since = new Date(NOW_MS - 7 * 24 * H).toISOString();
  assert.ok(w.paths[i].includes(`&since=${encodeURIComponent(since)}&`), w.paths[i]);
});

test('(review fix 6) an item labelled both size:low and size:medium is on the small route, not counted', (t) => {
  const items = { ...acItems(), 7004: { labels: ['ready', 'size:low', 'size:medium', 'auto:build'], keyFiles: ['src/a.js'] } };
  const w = acWorld({ items });
  run(w, passDir(t));
  assert.strictEqual(w.posts[0].body, SPEC_BLOCK + '\n' + MARKER);
});

test('(review fix 7) an own release that is not X.Y.Z: nothing posted, no row, one line', (t) => {
  const w = acWorld();
  const dir = passDir(t);
  run(w, dir, { version: '6.201' });
  assert.strictEqual(w.posts.length, 0);
  assert.deepStrictEqual(sp.readState(dir).prs, []);
  assert.strictEqual(w.said.length, 1);
  assert.match(w.said[0], /not X\.Y\.Z/);
});

test('(review fix 10) a pull request into a branch other than the default branch gets no comment', (t) => {
  const w = acWorld({ prs: [{ number: 7200, head: 'h1', base: 'b1', baseRef: 'release/6' }] });
  const dir = passDir(t);
  run(w, dir);
  assert.strictEqual(w.posts.length, 0);
  assert.deepStrictEqual(sp.readState(dir).prs, []);
  assert.deepStrictEqual(w.calls, ['list open pull requests'], 'skipped before any file read');
});

test('(review fix 11) a head that adds engine-takes-wider: on with no engine-takes-small: on on either side gets no comment', (t) => {
  const w = acWorld({ filesAt: { b1: 'other: 1\n', h1: 'other: 1\nengine-takes-wider: on\n' } });
  const dir = passDir(t);
  run(w, dir);
  assert.strictEqual(w.posts.length, 0);
  assert.deepStrictEqual(sp.readState(dir).prs, []);
});
