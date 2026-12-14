'use strict';
// order-close.js (#7027): the engine closes the parent of an order, over a fake client of one repository whose issues form
// an order tree; every call name is recorded in w.calls, every write in w.writes, and w.down[call] answers that call 502.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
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
function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-order-close-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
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
  const r = orderClose.orderToClose({ github: d.github, slug: SLUG, parent: 7000 });
  assert.deepEqual({ close: r.close, unreadable: r.unreadable }, { close: false, unreadable: true });
  assert.match(r.partsList, /502/);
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

// closeOrder (Task 3): one look at a parent, over the fake world; w.clock is the look's clock.
const look = (w, dir) => orderClose.closeOrder({ github: w.github, slug: SLUG, parent: 7000, dir, now: () => new Date(w.clock), say: (l) => w.lines.push(l) });
const markerComment = (login, type, body = `${FRAME}\n${MARKER}`) => ({ number: 7000, id: 8001, user: { login, type }, body, created_at: '2026-12-14T10:00:00Z', updated_at: '2026-12-14T10:00:00Z' });
const closedThenReopened = () => [
  { number: 7000, id: 1, event: 'closed', actor: { login: ENGINE, type: 'Bot' }, created_at: '2026-12-14T10:00:05Z' },
  { number: 7000, id: 2, event: 'reopened', actor: { login: 'maintainer', type: 'User' }, created_at: '2026-12-14T12:00:00Z' },
];
const onParent = (w) => w.comments.filter((c) => c.number === 7000);

test('AC1.3: closeOrder posts the one comment, then closes the issue as completed, then records the close', (t) => {
  const w = fakeWorld({ issues: fiveMerged() }); const dir = tmpDir(t);
  assert.deepEqual(look(w, dir), { outcome: 'closed' });
  assert.deepEqual(onParent(w).map((c) => [c.user.login, c.body]), [[ENGINE, `${FRAME}\n${MARKER}`]]);
  assert.deepEqual(w.writes.map((x) => x.call), ['comment on an issue', 'close an issue'], 'the comment before the close');
  assert.ok(w.writes[1].args.includes('state_reason=completed'));
  assert.equal(w.issues[7000].state, 'CLOSED');
  assert.deepEqual(orderClose.readClosedOrders(dir), [{ repo: SLUG, number: 7000, parts: 5, closedAt: new Date(w.clock).toISOString() }]);
  assert.deepEqual(w.lines, [`${SLUG}: order #7000 is closed: every part is merged`]);
});

test('AC4.1: an unreadable part means no comment and no close; the next look, readable, closes', (t) => {
  const unreadable = [7003];
  const w = fakeWorld({ issues: fiveMerged(), unreadable }); const dir = tmpDir(t);
  assert.equal(look(w, dir).outcome, 'unreadable');
  assert.deepEqual(w.lines, [`${SLUG}: order #7000 was not looked at (a part's state could not be read); the next look reads it again`]);
  assert.deepEqual(w.writes, []);
  assert.deepEqual(orderClose.readClosedOrders(dir), []);
  unreadable.length = 0;
  assert.deepEqual(look(w, dir), { outcome: 'closed' });
  assert.equal(onParent(w).length, 1);
});

test('AC4.1: an unreadable parts list means no comment and no close, and the line names the parts list', (t) => {
  const w = fakeWorld({ issues: fiveMerged() }); const dir = tmpDir(t);
  w.down['list the parts of an order'] = true;
  assert.equal(look(w, dir).outcome, 'unreadable');
  assert.equal(w.lines.length, 1);
  assert.match(w.lines[0], /^thn-inc\/claude-tweaks: order #7000 was not looked at \(its parts list could not be read: .*502.*\); the next look reads it again$/);
  assert.deepEqual(w.writes, []);
  assert.deepEqual(orderClose.readClosedOrders(dir), []);
});

test('a part that is not merged means no comment and no close', (t) => {
  const w = fakeWorld({ issues: fiveMerged({ 7003: { state: 'OPEN', parent: 7000, closing: [] } }) });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'not-merged' });
  assert.deepEqual(w.writes, []);
  assert.deepEqual(w.lines, []);
});

test('AC5.1: a parent the maintainer reopened after the engine\'s marker is neither commented on nor closed', (t) => {
  const w = fakeWorld({ issues: fiveMerged(), comments: [markerComment(ENGINE, 'Bot')], events: closedThenReopened() });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'reopened' });
  assert.deepEqual(w.writes, []);
  assert.equal(w.issues[7000].state, 'OPEN');
});

test('a marker comment with no time reads every reopen as later: no comment, no close', (t) => {
  const { created_at: _c, updated_at: _u, ...untimed } = markerComment(ENGINE, 'Bot');
  const w = fakeWorld({ issues: fiveMerged(), comments: [untimed], events: closedThenReopened() });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'reopened' });
  assert.deepEqual(w.writes, []);
});

test('a reopen whose time does not parse reads as later than the marker: no comment, no close', (t) => {
  const events = [{ number: 7000, id: 2, event: 'reopened', actor: { login: 'maintainer', type: 'User' }, created_at: 'not a time' }];
  const w = fakeWorld({ issues: fiveMerged(), comments: [markerComment(ENGINE, 'Bot')], events });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'reopened' });
  assert.deepEqual(w.writes, []);
});

test('closed-orders.json with one malformed row reads as none, and recordClosed replaces it with only the new row', (t) => {
  const dir = tmpDir(t);
  const good = { repo: SLUG, number: 6980, parts: 5, closedAt: '2026-12-15T10:00:00.000Z' };
  fs.writeFileSync(path.join(dir, orderClose.CLOSED_ORDERS_FILE), JSON.stringify({ v: 1, orders: [good, { ...good, number: 'x' }] }));
  assert.deepEqual(orderClose.readClosedOrders(dir), []);
  const fresh = { repo: SLUG, number: 7000, parts: 2, closedAt: '2026-12-16T10:00:00.000Z' };
  orderClose.recordClosed(dir, fresh);
  assert.deepEqual(orderClose.readClosedOrders(dir), [fresh]);
});

test('AC5.2: the marker in a comment by another login does not count: the engine posts its own comment and closes', (t) => {
  const w = fakeWorld({ issues: fiveMerged(), comments: [markerComment('someone', 'User')], events: closedThenReopened() });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'closed' });
  assert.deepEqual(onParent(w).filter((c) => c.user.login === ENGINE).length, 1);
  assert.ok(!w.calls.includes('read the history of an issue'));
  assert.equal(w.issues[7000].state, 'CLOSED');
});

test('an engine comment without the marker line is not the marker: the engine posts its marker comment, then closes', (t) => {
  const w = fakeWorld({ issues: fiveMerged(), comments: [markerComment(ENGINE, 'Bot', 'Every part is in review.')] });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'closed' });
  assert.deepEqual(w.writes.map((x) => x.call), ['comment on an issue', 'close an issue']);
  assert.deepEqual(onParent(w).filter((c) => c.user.login === ENGINE).map((c) => c.body), ['Every part is in review.', `${FRAME}\n${MARKER}`]);
});

test('a marker comment with no login is never put to the matcher, even one that would take a missing login as the engine', (t) => {
  const w = fakeWorld({ issues: fiveMerged(), comments: [{ ...markerComment(ENGINE, 'Bot'), user: null }] });
  w.github.engineMatcher = () => (actor) => actor === null || claim.isEngineLogin(ENGINE, actor, 'fixed');
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'closed' });
  assert.deepEqual(w.writes.map((x) => x.call), ['comment on an issue', 'close an issue']);
});

test('AC6.1: a close that failed after the comment is completed at the next look with no second comment', (t) => {
  const w = fakeWorld({ issues: fiveMerged() }); const dir = tmpDir(t);
  w.down['close an issue'] = true;
  assert.equal(look(w, dir).outcome, 'close-failed');
  assert.equal(onParent(w).length, 1);
  assert.equal(w.issues[7000].state, 'OPEN');
  assert.match(w.lines[0], /^thn-inc\/claude-tweaks: order #7000: commented, but the issue could not be closed \(.+\); closed at the next look$/);
  delete w.down['close an issue'];
  assert.deepEqual(look(w, dir), { outcome: 'closed' });
  assert.equal(onParent(w).length, 1);
  assert.equal(w.issues[7000].state, 'CLOSED');
});

test('AC6.1: the marker line ending in CRLF still counts', (t) => {
  const w = fakeWorld({ issues: fiveMerged(), comments: [markerComment(ENGINE, 'Bot', `${FRAME}\n${MARKER}\n`.replace(/\n/g, '\r\n'))] });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'closed' });
  assert.equal(onParent(w).length, 1);
  assert.deepEqual(w.writes.map((x) => x.call), ['close an issue']);
});

test('the close-only retry also needs every part still merged', (t) => {
  const w = fakeWorld({ issues: fiveMerged({ 7003: { state: 'OPEN', parent: 7000, closing: [] } }), comments: [markerComment(ENGINE, 'Bot')] });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'not-merged' });
  assert.deepEqual(w.writes, []);
});

test('AC7.1: a parent above the risk floor carrying parent-issue is closed like any other, with no label read', (t) => {
  const w = fakeWorld({ issues: fiveMerged({ 7000: { state: 'OPEN', parent: null, labels: ['parent-issue', 'risk:high'] } }) });
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'closed' });
  assert.ok(!w.calls.includes('read the labels of an issue'));
  assert.ok(!w.calls.includes('read the grant history'));
});

test('AC8.1: a failed comments read means no comment and no close; the next look closes', (t) => {
  const w = fakeWorld({ issues: fiveMerged() }); const dir = tmpDir(t);
  w.down['read the comments of an issue'] = true;
  assert.equal(look(w, dir).outcome, 'unreadable');
  assert.deepEqual(w.writes, []);
  assert.equal(w.lines.length, 1);
  assert.match(w.lines[0], /^thn-inc\/claude-tweaks: order #7000 could not be read \(.+\); read again at the next look$/);
  delete w.down['read the comments of an issue'];
  assert.deepEqual(look(w, dir), { outcome: 'closed' });
});

test('a post that fails is retried at the next look: post, then close', (t) => {
  const w = fakeWorld({ issues: fiveMerged() }); const dir = tmpDir(t);
  w.down['comment on an issue'] = true;
  assert.equal(look(w, dir).outcome, 'post-failed');
  assert.ok(!w.calls.includes('close an issue'));
  assert.match(w.lines[0], /^thn-inc\/claude-tweaks: order #7000: the closing comment could not be posted \(.+\); tried again at the next look$/);
  delete w.down['comment on an issue'];
  assert.deepEqual(look(w, dir), { outcome: 'closed' });
  assert.equal(onParent(w).length, 1);
});

test('a parent closed between the reads and the writes is left alone: its state is read last, just before the first write', (t) => {
  const w = fakeWorld({ issues: fiveMerged() });
  const api = w.github.api;
  w.github.api = (args, call) => {
    const r = api(args, call);
    if (call === 'read the comments of an issue') w.issues[7000] = { ...w.issues[7000], state: 'CLOSED' }; // closed meanwhile
    return r;
  };
  assert.deepEqual(look(w, tmpDir(t)), { outcome: 'already-closed' });
  assert.deepEqual(w.writes, []);
  assert.equal(w.calls[w.calls.length - 1], 'read an issue', 'the state read is the last call');
});

test('a failed read of the parent issue means no close', (t) => {
  const w = fakeWorld({ issues: fiveMerged() });
  w.down['read an issue'] = true;
  assert.equal(look(w, tmpDir(t)).outcome, 'unreadable');
  assert.deepEqual(w.writes, []);
});

test('a failed events read after the marker means no close', (t) => {
  const w = fakeWorld({ issues: fiveMerged(), comments: [markerComment(ENGINE, 'Bot')] });
  w.down['read the history of an issue'] = true;
  assert.equal(look(w, tmpDir(t)).outcome, 'unreadable');
  assert.deepEqual(w.writes, []);
});

test('a NoCredentialError from a read passes through', (t) => {
  const w = fakeWorld({ issues: fiveMerged() });
  const api = w.github.api;
  w.github.api = (args, call) => { if (call === 'read the comments of an issue') throw new claim.NoCredentialError('no token'); return api(args, call); };
  assert.throws(() => look(w, tmpDir(t)), claim.NoCredentialError);
  assert.deepEqual(w.writes, []);
});

test('a close the engine status cannot list stays closed and says so', (t) => {
  const dir = tmpDir(t);
  fs.mkdirSync(path.join(dir, orderClose.CLOSED_ORDERS_FILE));
  const w = fakeWorld({ issues: fiveMerged() });
  assert.deepEqual(look(w, dir), { outcome: 'closed' });
  assert.ok(w.lines.some((l) => /^thn-inc\/claude-tweaks: order #7000 is closed, but engine status cannot list it \(.+\)$/.test(l)));
});

test('closed-orders.json: a missing, broken or foreign-version file reads as none; at most 20 per repository, its oldest dropped', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, orderClose.CLOSED_ORDERS_FILE);
  assert.equal(orderClose.CLOSED_ORDERS_FILE, 'closed-orders.json');
  assert.equal(orderClose.KEEP_PER_REPO, 20);
  assert.deepEqual(orderClose.readClosedOrders(dir), []);
  fs.writeFileSync(file, 'not json');
  assert.deepEqual(orderClose.readClosedOrders(dir), []);
  fs.writeFileSync(file, JSON.stringify({ v: 2, orders: [] }));
  assert.deepEqual(orderClose.readClosedOrders(dir), []);
  fs.writeFileSync(file, JSON.stringify({ v: 1, orders: [{ repo: SLUG, number: 0, parts: 1, closedAt: '2026-12-15T10:00:00.000Z' }] }));
  assert.deepEqual(orderClose.readClosedOrders(dir), []);
  fs.rmSync(file);
  const at = (i) => new Date(Date.parse('2026-12-01T00:00:00Z') + i * 60000).toISOString();
  orderClose.recordClosed(dir, { repo: 'acme/other', number: 5, parts: 2, closedAt: at(0) });
  for (let i = 1; i <= 21; i += 1) orderClose.recordClosed(dir, { repo: SLUG, number: i, parts: 3, closedAt: at(i) });
  const rows = orderClose.readClosedOrders(dir);
  assert.deepEqual(rows.filter((r) => r.repo === SLUG).map((r) => r.number), Array.from({ length: 20 }, (_, i) => i + 2));
  assert.deepEqual(rows.filter((r) => r.repo === 'acme/other'), [{ repo: 'acme/other', number: 5, parts: 2, closedAt: at(0) }]);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).v, 1);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes('.tmp-')), []);
});

test('AC9.1: with the setting line absent lookRepo reads the policy file and nothing for parents', (t) => {
  for (const policy of [null, 'engine-takes-small: on\n', 'engine-takes-wider: on\n', 'bad']) {
    const w = fakeWorld({ issues: fiveMerged(), policy });
    const r = orderClose.lookRepo({ github: w.github, slug: SLUG, dir: tmpDir(t), now: () => new Date(w.clock), say: () => {} });
    assert.deepEqual(r, { looked: 0 }, String(policy));
    assert.deepEqual(w.calls, ['file .claude-tweaks/policy.yml'], String(policy));
  }
});
test('lookRepo lists every open issue, unfiltered and uncapped, and closes each order whose parts are merged', (t) => {
  const w = fakeWorld({ issues: fiveMerged({ 7100: { state: 'OPEN', parent: null }, 7101: { state: 'OPEN', parent: 7100, closing: [] }, 7200: { state: 'OPEN', parent: null } }) });
  const dir = tmpDir(t);
  const commentReads = [];
  const api = w.github.api;
  w.github.api = (args, call) => {
    if (call === 'read the comments of an issue') {
      const m = /issues\/(\d+)/.exec(args.join(' '));
      assert.ok(m, `a comment read names an issue: ${args.join(' ')}`);
      commentReads.push(Number(m[1]));
    }
    return api(args, call);
  };
  const r = orderClose.lookRepo({ github: w.github, slug: SLUG, dir, now: () => new Date(w.clock), say: (l) => w.lines.push(l) });
  assert.deepEqual(r, { looked: 2 });
  assert.equal(w.issues[7000].state, 'CLOSED');
  assert.equal(w.issues[7100].state, 'OPEN');
  assert.equal(w.listQueries.length, 1);
  assert.ok(w.listQueries.every((q) => !/labels:/.test(q)));
  assert.equal(w.comments.filter((c) => c.number === 7200).length, 0);
  assert.deepEqual(commentReads, [7000], 'the comments of 7200, which has no parts, are never read');
});
test('lookRepo lets a GithubError from the list propagate', (t) => {
  const w = fakeWorld({ issues: fiveMerged() });
  w.down['list open issues'] = true;
  assert.throws(() => orderClose.lookRepo({ github: w.github, slug: SLUG, dir: tmpDir(t), now: () => new Date(w.clock) }), claim.GithubError);
});
test('the hourly look waits an hour between looks', () => {
  assert.equal(orderClose.ORDER_LOOK_MS, 3600000);
});
test('lookAfterLand says and reads as unreadable a GithubError thrown out of the look', (t) => {
  const w = fakeWorld({ issues: fiveMerged() });
  const api = w.github.api;
  w.github.api = (args, call) => { if (call === 'close an issue') throw new claim.GithubError('close an issue', 'gh could not be started'); return api(args, call); };
  const r = orderClose.lookAfterLand({ github: w.github, slug: SLUG, parent: 7000, dir: tmpDir(t), now: () => new Date(w.clock), say: (l) => w.lines.push(l) });
  assert.deepEqual(r, { outcome: 'unreadable' });
  assert.equal(w.lines.length, 1);
  assert.match(w.lines[0], /^thn-inc\/claude-tweaks: order #7000 was not looked at after the land \(.+\); the hourly look reads it$/);
});
