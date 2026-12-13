'use strict';
// order-close.js (#7027): the engine closes the parent of an order, over a fake client of one repository whose issues form
// an order tree; every call name is recorded in w.calls, every write in w.writes, and w.down[call] answers that call 502.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const orderClose = require(path.join(LIB, 'order-close'));
const issues = require(path.join(LIB, 'issues'));
const claim = require(path.join(LIB, 'claim'));
const SLUG = 'thn-inc/claude-tweaks';
const ENGINE = 'engine-bot';
const WIDER = 'engine-takes-small: on\nengine-takes-wider: on\n';
const MARKER = '<!-- engine-order-closed thn-inc/claude-tweaks#7000 -->';
const FRAME = 'Every part of this order is merged: #7001 (pull request #7040), #7002 (pull request #7041), #7003 (pull request #7042), #7004 (pull request #7043), #7005 (pull request #7044). The engine closes this issue. Reopen it if the order is not finished.';
// a closed part with a merged closing pull request; repo: the part's repository, prRepo: the pull request's (each defaults to SLUG)
const merged = (pr, repo, prRepo) => ({ state: 'CLOSED', stateReason: 'COMPLETED', closing: [{ number: pr, merged: true, baseRefName: 'main', repository: { nameWithOwner: prRepo || repo || SLUG } }], ...(repo ? { repo } : {}) });
const flag = (args, key) => { const i = args.findIndex((a, k) => a.startsWith(key + '=') && (args[k - 1] === '-f' || args[k - 1] === '-F')); return i < 0 ? null : args[i].slice(key.length + 1); };
const reply = (stdout) => ({ stdout, failure: null, status: null });
const lines = (rows) => reply(rows.map((x) => JSON.stringify(x)).join('\n'));

// issues: number -> { state, stateReason, parent, closing: [{ number, merged, baseRefName, repository }], labels, repo }
function fakeWorld({ issues: list = {}, comments = [], events = [], policy = WIDER, unreadable = [] } = {}) {
  const w = { calls: [], writes: [], listQueries: [], lines: [], down: {}, clock: Date.parse('2026-12-15T10:00:00Z'), issues: list, comments, events };
  const nextId = () => 9000 + w.comments.length;
  w.github = {
    api(args, call) {
      w.calls.push(call);
      if (w.down[call]) return { stdout: null, failure: null, status: 502, error: 'gh: Bad Gateway (HTTP 502)' };
      const number = Number(flag(args, 'number') ?? (/issues\/(\d+)/.exec(args.find((a) => /^repos\//.test(a)) || '') || [])[1]);
      if (call === 'list the parts of an order') {
        const at = flag(args, 'cursor') === null ? 0 : Number(flag(args, 'cursor'));
        const all = Object.entries(w.issues).filter(([, i]) => i.parent === number).map(([n, i]) => ({ number: Number(n), state: i.state, repository: { nameWithOwner: i.repo || SLUG } }));
        const nodes = all.slice(at, at + 100);
        return reply(JSON.stringify({ data: { repository: { issue: { subIssues: { pageInfo: { hasNextPage: at + 100 < all.length, endCursor: String(at + 100) }, nodes } } } } }));
      }
      if (call === 'read whether a blocking part is merged') {
        if (unreadable.includes(number)) return { stdout: null, failure: null, status: 502, error: 'gh: Bad Gateway (HTTP 502)' };
        const i = w.issues[number];
        return reply(JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main' }, issue: { state: i.state, stateReason: i.stateReason || null, closedByPullRequestsReferences: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: i.closing || [] } } } } }));
      }
      if (call === 'read the comments of an issue') return lines(w.comments.filter((c) => c.number === number).map(({ number: n, ...c }) => c));
      if (call === 'read the history of an issue') return lines(w.events.filter((e) => e.number === number).map(({ number: n, ...e }) => e));
      if (call === 'comment on an issue') {
        w.writes.push({ call, args });
        w.comments.push({ number, id: nextId(), user: { login: ENGINE, type: 'Bot' }, body: flag(args, 'body'), created_at: new Date(w.clock).toISOString(), updated_at: new Date(w.clock).toISOString() });
        return reply('{}');
      }
      if (call === 'close an issue') {
        w.writes.push({ call, args });
        w.issues[number] = { ...w.issues[number], state: 'CLOSED', stateReason: 'COMPLETED' };
        return reply('{}');
      }
      if (call === 'list open issues') {
        w.listQueries.push(flag(args, 'query'));
        const nodes = Object.entries(w.issues).filter(([, i]) => i.state === 'OPEN').map(([n, i]) => ({ number: Number(n), title: 't' + n, labels: { nodes: (i.labels || []).map((name) => ({ name })) }, parent: i.parent ? { number: i.parent } : null, subIssues: { totalCount: Object.values(w.issues).filter((x) => x.parent === Number(n)).length } }));
        return reply(JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
      }
      throw new Error('unexpected call: ' + call);
    },
    issue(slug, n) {
      w.calls.push('read an issue');
      if (w.down['read an issue']) throw new claim.GithubError('issue', 'down');
      return w.issues[n];
    },
    fileAtMain(slug, p) {
      w.calls.push('file ' + p);
      if (p !== '.claude-tweaks/policy.yml') return null;
      if (policy === 'bad') throw new claim.GithubError(p, 'a directory');
      return policy === null ? null : { text: policy, sha7: 'abc1234' };
    },
    engineMatcher: () => (actor) => claim.isEngineLogin(ENGINE, actor, 'fixed'),
    for: () => w.github,
  };
  return w;
}
const fiveMerged = (extra = {}) => ({ 7000: { state: 'OPEN', parent: null }, ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [7001 + i, { ...merged(7040 + i), parent: 7000 }])), ...extra });

test('AC1.1, AC1.2, AC1.4, AC1.5: five merged parts give the fixed sentence frame, then the marker line', () => {
  const w = fakeWorld({ issues: fiveMerged() });
  const o = orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 });
  assert.deepEqual(o, { close: true, parts: [0, 1, 2, 3, 4].map((i) => ({ repo: SLUG, number: 7001 + i, pr: 7040 + i, prRepo: SLUG })) });
  assert.equal(orderClose.commentText({ repo: SLUG, parent: 7000, parts: o.parts }), FRAME + '\n' + MARKER);
  assert.equal(orderClose.markerOf(SLUG, 7000), MARKER);
});

test('AC2.1: a part whose closing pull request is still open keeps the order open, and the reading stops there', () => {
  const w = fakeWorld({ issues: fiveMerged({ 7003: { state: 'OPEN', parent: 7000, closing: [{ number: 7042, merged: false, baseRefName: 'main', repository: { nameWithOwner: SLUG } }] } }) });
  assert.deepEqual(orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 }), { close: false });
  assert.equal(w.calls.filter((c) => c === 'read whether a blocking part is merged').length, 3, 'stops at #7003');
});

test('AC3.1: a part closed as not planned with no merged pull request keeps the order open', () => {
  const w = fakeWorld({ issues: fiveMerged({ 7003: { state: 'CLOSED', stateReason: 'NOT_PLANNED', parent: 7000, closing: [] } }) });
  assert.deepEqual(orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 }), { close: false });
});

test('AC3.2: a part closed by hand as completed counts as merged and is listed as (closed as completed)', () => {
  const w = fakeWorld({ issues: fiveMerged({ 7003: { state: 'CLOSED', stateReason: 'COMPLETED', parent: 7000, closing: [] } }) });
  const o = orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 });
  assert.equal(o.close, true);
  assert.deepEqual(o.parts[2], { repo: SLUG, number: 7003, pr: null, prRepo: null });
  assert.ok(orderClose.commentText({ repo: SLUG, parent: 7000, parts: o.parts }).includes('#7002 (pull request #7041), #7003 (closed as completed), #7004 (pull request #7043)'));
});

test('AC4.1: a part whose merged state cannot be read keeps the order open, read as unreadable', () => {
  const w = fakeWorld({ issues: fiveMerged(), unreadable: [7003] });
  assert.deepEqual(orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 }), { close: false, unreadable: true });
  const d = fakeWorld({ issues: fiveMerged() });
  d.down['list the parts of an order'] = true;
  assert.deepEqual(orderClose.orderToClose({ github: d.github, slug: SLUG, parent: 7000 }), { close: false, unreadable: true });
});

test('an order with no parts, or one that is missing, does not close', () => {
  const w = fakeWorld({ issues: { 7000: { state: 'OPEN', parent: null } } });
  assert.deepEqual(orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 }), { close: false });
  const none = { api: () => reply(JSON.stringify({ data: { repository: { issue: null } } })) };
  assert.deepEqual(orderClose.orderToClose({ github: none, slug: SLUG, parent: 7000 }), { close: false });
});

test('a part in another repository is named owner/name#N, its pull request too', () => {
  const w = fakeWorld({ issues: fiveMerged({ 7002: { ...merged(655, 'thn-inc/dispatch'), parent: 7000 } }) });
  const o = orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 });
  assert.ok(orderClose.commentText({ repo: SLUG, parent: 7000, parts: o.parts }).includes('#7001 (pull request #7040), thn-inc/dispatch#7002 (pull request thn-inc/dispatch#655), #7003'));
});

test('a part in the parent repository whose closing pull request lives in another repository names the pull request by its own repository', () => {
  const w = fakeWorld({ issues: fiveMerged({ 7002: { ...merged(655, undefined, 'thn-inc/dispatch'), parent: 7000 } }) });
  const o = orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 });
  assert.ok(orderClose.commentText({ repo: SLUG, parent: 7000, parts: o.parts }).includes('#7001 (pull request #7040), #7002 (pull request thn-inc/dispatch#655), #7003'));
});

test('the same repository in another case reads as the parent repository', () => {
  const w = fakeWorld({ issues: fiveMerged({ 7002: { ...merged(655, 'THN-INC/Claude-Tweaks'), parent: 7000 } }) });
  const o = orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 });
  assert.ok(orderClose.commentText({ repo: SLUG, parent: 7000, parts: o.parts }).includes('#7002 (pull request #655)'));
});

test('a merged closing pull request that cannot be placed is unreadable, never a hand close', () => {
  const w = fakeWorld({ issues: fiveMerged({ 7003: { state: 'CLOSED', stateReason: 'COMPLETED', parent: 7000, closing: [{ number: 7042, merged: true, baseRefName: 'main' }] } }) });
  assert.deepEqual(orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 }), { close: false, unreadable: true });
});

test('the parts of an order are read on every page', () => {
  const many = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [8000 + i, { ...merged(9000 + i), parent: 7000 }]));
  const w = fakeWorld({ issues: { 7000: { state: 'OPEN', parent: null }, ...many } });
  const o = orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 });
  assert.equal(o.close, true);
  assert.equal(o.parts.length, 150);
  assert.equal(w.calls.filter((c) => c === 'list the parts of an order').length, 2);
});

test('closeIssue sends PATCH repos/{slug}/issues/{n} with state=closed and state_reason=completed under close an issue', () => {
  const calls = [];
  const ok = { api: (args, call) => { calls.push([args, call]); return { stdout: '{}', failure: null, status: null }; } };
  assert.deepEqual(issues.closeIssue(ok, SLUG, 7000), { ok: true });
  assert.deepEqual(calls, [[['--method', 'PATCH', 'repos/thn-inc/claude-tweaks/issues/7000', '-f', 'state=closed', '-f', 'state_reason=completed'], 'close an issue']]);
  const no = { api: () => ({ stdout: null, failure: null, status: 403, error: 'gh: Forbidden (HTTP 403)' }) };
  const r = issues.closeIssue(no, SLUG, 7000);
  assert.equal(r.ok, false);
  assert.match(r.detail, /^closing #7000: /);
});
