'use strict';
// order.js (#7026): the one meaning of merged, an item's blocking references and the parts of an order, over a fake client that
// answers the two queries per (repo, number, cursor) and records every call.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const order = require(path.join(LIB, 'order'));
const { GithubError, NoCredentialError } = require(path.join(LIB, 'claim'));

const ok = (data) => ({ stdout: JSON.stringify({ data }), failure: null, status: null });
// a GraphQL NOT_FOUND at repository.issue as the real client (claim.js api) returns it: gh exits 1, stdout null, gh's stdout at the end of `error`
const notFoundReply = (number, data, path = ['repository', 'issue']) => ({ stdout: null, failure: 'network-failure', status: null, error: `exited with 1 gh: Could not resolve to an Issue with the number of ${number}.\n ${JSON.stringify({ data, errors: [{ type: 'NOT_FOUND', path, message: `Could not resolve to an Issue with the number of ${number}.` }] })}` });
const flag = (args, key) => { const i = args.findIndex((a, k) => a.startsWith(`${key}=`) && (args[k - 1] === '-f' || args[k - 1] === '-F')); return i < 0 ? null : args[i].slice(key.length + 1); };

// issues: { 'owner/name#N': { state, stateReason, pages: [[nodes]...] } }; parts: { 'owner/name#N': [[nodes]...] | null }
// prs: { 'owner/name#N': a pull request's REST JSON | a reply } — a number with no issue there is NOT_FOUND and read as that pull request
function fake({ issues = {}, parts = {}, prs = {}, base = 'main', fail = null, home = 'acme/widgets' } = {}) {
  const calls = [];
  const clientFor = (repo) => ({
    api(args, call) {
      if (call === 'read a pull request') {
        const m = /^repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(args[0]);
        calls.push({ repo, call, args, query: null, cursor: null, asked: `${m[1]}#${m[2]}` });
        const p = prs[`${m[1]}#${m[2]}`];
        if (p === undefined) return { stdout: null, failure: null, status: 404, error: 'gh: Not Found (HTTP 404)' };
        return p.reply || { stdout: JSON.stringify(p), failure: null, status: null };
      }
      const owner = flag(args, 'owner'); const name = flag(args, 'name'); const number = flag(args, 'number'); const cursor = flag(args, 'cursor');
      const query = flag(args, 'query');
      calls.push({ repo, call, args, query, cursor, asked: `${owner}/${name}#${number}` });
      if (fail) { if (fail === 'throw') throw new GithubError('read', 'boom'); return fail; }
      const key = `${owner}/${name}#${number}`;
      const at = cursor === null ? 0 : Number(cursor);
      if (call === 'list the parts of an order') {
        const pages = parts[key];
        if (pages === undefined || pages === null) return ok({ repository: { issue: null } });
        const nodes = pages[at] || [];
        return ok({ repository: { issue: { subIssues: { pageInfo: { hasNextPage: at + 1 < pages.length, endCursor: String(at + 1) }, nodes } } } });
      }
      const i = issues[key];
      if (!i && prs[key] !== undefined) return notFoundReply(number, { repository: { defaultBranchRef: { name: base }, issue: null } });
      if (!i) return ok({ repository: { defaultBranchRef: { name: base }, issue: null } });
      const pages = i.pages || [[]];
      return ok({ repository: { defaultBranchRef: { name: base }, issue: { state: i.state, stateReason: i.stateReason || null, closedByPullRequestsReferences: { pageInfo: { hasNextPage: at + 1 < pages.length, endCursor: String(at + 1) }, nodes: pages[at] || [] } } } });
    },
  });
  const clients = new Map();
  return { calls, for: (repo) => { if (!clients.has(repo)) clients.set(repo, clientFor(repo)); return clients.get(repo); }, api: clientFor(home).api };
}
const REF = { repo: 'acme/widgets', number: 5 };
const pr = (number, merged, baseRefName = 'main', repo = 'acme/widgets') => ({ number, merged, baseRefName, repository: { nameWithOwner: repo } });

test('AC1.1: a blocking issue still open with a merged closing pull request into main is merged', () => {
  const g = fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [[pr(9, true)]] } } });
  assert.equal(order.mergedState({ github: g, ref: REF }), 'merged');
});

test('AC1.2: closed as not planned with no merged pull request is not merged', () => {
  const g = fake({ issues: { 'acme/widgets#5': { state: 'CLOSED', stateReason: 'NOT_PLANNED', pages: [[pr(9, false)]] } } });
  assert.equal(order.mergedState({ github: g, ref: REF }), 'not-merged');
});

test('AC1.3: closed by hand as completed with no pull request is merged', () => {
  const g = fake({ issues: { 'acme/widgets#5': { state: 'CLOSED', stateReason: 'COMPLETED', pages: [[]] } } });
  assert.equal(order.mergedState({ github: g, ref: REF }), 'merged');
});

test('closed as completed is merged whatever pull requests reference it; a plain open issue is not merged', () => {
  const closed = fake({ issues: { 'acme/widgets#5': { state: 'CLOSED', stateReason: 'COMPLETED', pages: [[pr(9, false)]] } } });
  assert.equal(order.mergedState({ github: closed, ref: REF }), 'merged');
  const open = fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [[]] } } });
  assert.equal(order.mergedState({ github: open, ref: REF }), 'not-merged');
});

test('AC1.4: a failed read is unreadable and waitsOn keeps the item waiting', () => {
  const g = fake({ fail: 'throw' });
  assert.equal(order.mergedState({ github: g, ref: REF }), 'unreadable');
  const waits = order.waitsOn({ github: g, slug: 'acme/widgets', issue: { body: 'Blocked by #5\n', blockedBy: { nodes: [], totalCount: 0 } } });
  assert.deepEqual(waits, [{ repo: 'acme/widgets', number: 5, text: '#5 (state unreadable)', unreadable: true }]);
});

test('every other failure of the read is unreadable, and an unexpected error is rethrown', () => {
  for (const fail of [{ stdout: null, failure: 'network-failure', status: null }, { stdout: null, failure: null, status: 500 }, { stdout: 'not json', failure: null, status: null }]) {
    assert.equal(order.mergedState({ github: fake({ fail }), ref: REF }), 'unreadable');
  }
  assert.equal(order.mergedState({ github: fake(), ref: REF }), 'unreadable', 'a null issue');
  assert.equal(order.mergedState({ github: fake({ issues: { 'acme/widgets#5': { state: 'OPEN' } }, base: '' }), ref: REF }), 'unreadable', 'no default branch');
  const none = fake({ issues: { 'acme/widgets#5': { state: 'OPEN' } } });
  for (const number of [2147483648, 0, -1, 1.5, '5', null]) assert.equal(order.mergedState({ github: none, ref: { repo: 'acme/widgets', number } }), 'unreadable', String(number));
  for (const repo of ['./widgets', '../widgets', 'acme/.', 'acme/..']) assert.equal(order.mergedState({ github: none, ref: { repo, number: 5 } }), 'unreadable', repo);
  assert.equal(none.calls.length, 0, 'a number out of range or an owner or name of . or .. makes no call');
  const bug = { api() { throw new TypeError('a bug'); } };
  assert.throws(() => order.mergedState({ github: bug, ref: REF }), TypeError);
});

test('a merged pull request into a branch other than the default is not merged', () => {
  const g = fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [[pr(9, true, 'feature')]] } } });
  assert.equal(order.mergedState({ github: g, ref: REF }), 'not-merged');
});

test('the read pages past the first hundred closing references', () => {
  const hundred = Array.from({ length: 100 }, (_, k) => pr(100 + k, false));
  const g = fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [hundred, [pr(300, true)]] } } });
  assert.equal(order.mergedState({ github: g, ref: REF }), 'merged');
  assert.equal(g.calls.length, 2);
  assert.equal(g.calls[0].cursor, null);
  assert.equal(g.calls[1].cursor, '1');
  const first = fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [[pr(1, true)], [pr(2, true)]] } } });
  assert.equal(order.mergedState({ github: first, ref: REF }), 'merged');
  assert.equal(first.calls.length, 1, 'paging stops at the first merged node');
});

test('every read passes includeClosedPrs: true and the call name', () => {
  const g = fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [[]] } } });
  order.mergedState({ github: g, ref: REF });
  assert.match(g.calls[0].query, /includeClosedPrs:true/);
  assert.equal(g.calls[0].call, 'read whether a blocking part is merged');
  assert.deepEqual(g.calls[0].args.filter((a) => a === '-F' || a === '-f').length, 4);
});

test('AC4.1: a cross-repository blocking line is read through that repository client', () => {
  const g = fake({ issues: { 'thn-inc/dispatch#655': { state: 'OPEN', pages: [[pr(1, true)]] } } });
  const waits = order.waitsOn({ github: g, slug: 'acme/widgets', issue: { body: 'Blocked by thn-inc/dispatch#655\n', blockedBy: { nodes: [], totalCount: 0 } } });
  assert.deepEqual(waits, []);
  assert.equal(g.calls.length, 1);
  assert.equal(g.calls[0].repo, 'thn-inc/dispatch');
});

test('blockingRefs reads body lines, cross-repo lines, symbolic lines and native links, deduplicated', () => {
  const issue = {
    body: 'Blocked by #4\nBlocked by thn-inc/dispatch#655\nBlocked by: the engine part (left for thn-inc/other)\nBlocked by #4\n',
    blockedBy: { totalCount: 3, nodes: [{ number: 4, state: 'OPEN', repository: { nameWithOwner: 'Acme/Widgets' } }, { number: 8, state: 'OPEN', repository: { nameWithOwner: 'acme/gadgets' } }, { number: 9, state: 'OPEN', repository: { nameWithOwner: 'acme/widgets' } }] },
  };
  assert.deepEqual(order.blockingRefs(issue, 'acme/widgets'), [
    { repo: 'acme/widgets', number: 4, text: '#4' },
    { repo: 'thn-inc/dispatch', number: 655, text: 'thn-inc/dispatch#655' },
    { text: 'the engine part (left for thn-inc/other)', unreadable: true, symbolic: true },
    { repo: 'acme/gadgets', number: 8, text: 'acme/gadgets#8' },
    { repo: 'acme/widgets', number: 9, text: '#9' },
  ]);
  assert.deepEqual(order.blockingRefs({ body: '', blockedBy: { nodes: [], totalCount: 0 } }, 'acme/widgets'), []);
  assert.deepEqual(order.blockingRefs({ body: 'Blocked by #99999999999\n', blockedBy: { nodes: [], totalCount: 0 } }, 'a/b'), [{ text: '#99999999999 (state unreadable)', unreadable: true }]);
});

test('a partial native list and a node with no repository are unreadable entries', () => {
  const issue = { body: '', blockedBy: { totalCount: 3, nodes: [{ number: 6, state: 'OPEN' }] } };
  assert.deepEqual(order.blockingRefs(issue, 'acme/widgets'), [
    { text: 'native blockers (state unreadable)', unreadable: true },
    { text: '#6 (state unreadable)', unreadable: true },
  ]);
});

test('waitsOn lists what is unreadable or not merged in reference order and nothing for merged ones', () => {
  const g = fake({ issues: { 'acme/widgets#4': { state: 'OPEN', pages: [[pr(1, true)]] }, 'acme/widgets#5': { state: 'OPEN', pages: [[]] } } });
  const issue = { body: 'Blocked by #4\nBlocked by #5\nBlocked by: later (left for a/b)\n', blockedBy: { nodes: [], totalCount: 0 } };
  assert.deepEqual(order.waitsOn({ github: g, slug: 'acme/widgets', issue }), [
    { repo: 'acme/widgets', number: 5, text: '#5', unreadable: false },
    { repo: null, number: null, text: 'later (left for a/b)', unreadable: true, symbolic: true },
  ]);
});

test('listParts pages, reports none for no sub-issues and missing for no issue', () => {
  const node = (n, repo = 'acme/widgets') => ({ number: n, state: 'OPEN', repository: { nameWithOwner: repo } });
  const g = fake({ parts: { 'acme/widgets#1': [[node(2), node(3)], [node(4, 'acme/gadgets')]], 'acme/widgets#2': [[]] } });
  assert.deepEqual(order.listParts({ github: g, slug: 'acme/widgets', number: 1 }), { parts: [
    { repo: 'acme/widgets', number: 2, state: 'OPEN' }, { repo: 'acme/widgets', number: 3, state: 'OPEN' }, { repo: 'acme/gadgets', number: 4, state: 'OPEN' },
  ] });
  assert.deepEqual(g.calls.map((c) => [c.call, c.cursor]), [['list the parts of an order', null], ['list the parts of an order', '1']]);
  assert.deepEqual(order.listParts({ github: g, slug: 'acme/widgets', number: 2 }), { none: true });
  assert.deepEqual(order.listParts({ github: g, slug: 'acme/widgets', number: 3 }), { missing: true });
  assert.throws(() => order.listParts({ github: fake({ fail: { stdout: null, failure: 'network-failure', status: null, error: 'down' } }), slug: 'acme/widgets', number: 1 }), GithubError);
});

test('both calls are named reads in the table', () => {
  const { CALL_PERMISSIONS } = require(path.join(LIB, 'claim'));
  assert.deepEqual({ ...CALL_PERMISSIONS['read whether a blocking part is merged'] }, { permission: 'pull_requests', level: 'read' });
  assert.deepEqual({ ...CALL_PERMISSIONS['list the parts of an order'] }, { permission: 'issues', level: 'read' });
});

test('a run of every exported function makes no write call', () => {
  const g = fake({ issues: { 'acme/widgets#4': { state: 'OPEN', pages: [[pr(1, true)]] } }, parts: { 'acme/widgets#1': [[]] } });
  const issue = { body: 'Blocked by #4\nBlocked by thn-inc/dispatch#2\n', blockedBy: { nodes: [], totalCount: 0 } };
  order.mergedState({ github: g, ref: { repo: 'acme/widgets', number: 4 } });
  order.blockingRefs(issue, 'acme/widgets');
  order.waitsOn({ github: g, slug: 'acme/widgets', issue });
  order.listParts({ github: g, slug: 'acme/widgets', number: 1 });
  assert.ok(g.calls.length >= 3);
  for (const c of g.calls) {
    assert.equal(c.args[0], 'graphql');
    assert.ok(!c.args.some((a) => /^(--method|-X)$/.test(a) || /^(POST|PATCH|PUT|DELETE)$/.test(a)), c.call);
    assert.ok(!/\bmutation\b/.test(c.query), c.call);
  }
});

test('listParts: an endpoint-level 404 is a failed read; a NOT_FOUND at the issue is missing', () => {
  // the fixtures' stdout parses and holds a part, so only the failure/status check can throw
  const body = JSON.stringify({ data: { repository: { issue: { subIssues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ number: 2, state: 'OPEN', repository: { nameWithOwner: 'acme/widgets' } }] } } } } });
  const four04 = { stdout: body, failure: null, status: 404, error: 'HTTP 404' };
  assert.throws(() => order.listParts({ github: fake({ fail: four04 }), slug: 'acme/widgets', number: 1 }), GithubError);
  const failed = { stdout: body, failure: 'network-failure', status: null, error: 'down' };
  assert.throws(() => order.listParts({ github: fake({ fail: failed }), slug: 'acme/widgets', number: 1 }), GithubError);
  assert.deepEqual(order.listParts({ github: fake({ fail: notFoundReply(1, { repository: { issue: null } }) }), slug: 'acme/widgets', number: 1 }), { missing: true });
  const noRepo = notFoundReply(1, { repository: null }, ['repository']);
  assert.throws(() => order.listParts({ github: fake({ fail: noRepo }), slug: 'acme/widgets', number: 1 }), GithubError);
});

test('native blockers: a node with no integer number and a blockedBy with no nodes array are unreadable entries', () => {
  const bad = order.blockingRefs({ body: '', blockedBy: { totalCount: 1, nodes: [{ number: 'x', repository: { nameWithOwner: 'a/b' } }] } }, 'acme/widgets');
  assert.deepEqual(bad, [{ text: 'native blockers (state unreadable)', unreadable: true }]);
  assert.deepEqual(order.blockingRefs({ body: '', blockedBy: { totalCount: 3 } }, 'acme/widgets'), [{ text: 'native blockers (state unreadable)', unreadable: true }]);
  assert.deepEqual(order.blockingRefs({ body: '', blockedBy: { totalCount: 0 } }, 'acme/widgets'), []);
  assert.deepEqual(order.blockingRefs({ body: '' }, 'acme/widgets'), []);
});

test('a repository that is not exactly owner/name is unreadable before any call', () => {
  const g = fake({ issues: { 'acme/widgets#5': { state: 'OPEN' } } });
  for (const repo of ['acme', 'acme/widgets/extra', '/widgets', 'acme/', 'ac me/widgets', '']) assert.equal(order.mergedState({ github: g, ref: { repo, number: 5 } }), 'unreadable', repo);
  assert.equal(g.calls.length, 0);
});

test('repositories compare case-insensitively: the item\'s own repository named in a body line is the #N ref', () => {
  const issue = { body: 'Blocked by #4\nBlocked by ACME/Widgets#4\nBlocked by Thn-Inc/Dispatch#7\n', blockedBy: { totalCount: 2, nodes: [{ number: 7, state: 'OPEN', repository: { nameWithOwner: 'thn-inc/dispatch' } }, { number: 4, state: 'OPEN', repository: { nameWithOwner: 'acme/WIDGETS' } }] } };
  assert.deepEqual(order.blockingRefs(issue, 'acme/widgets'), [
    { repo: 'acme/widgets', number: 4, text: '#4' },
    { repo: 'Thn-Inc/Dispatch', number: 7, text: 'Thn-Inc/Dispatch#7' },
  ]);
  const g = fake({ issues: { 'acme/widgets#4': { state: 'OPEN', pages: [[]] } } });
  order.waitsOn({ github: g, slug: 'acme/widgets', issue: { body: 'Blocked by ACME/Widgets#4\n', blockedBy: { nodes: [], totalCount: 0 } } });
  assert.deepEqual(g.calls.map((c) => c.repo), ['acme/widgets']);
});

test('a number that is no issue is read as a pull request: merged into the default branch is merged, anything else is not', () => {
  const pull = (merged, state, ref = 'main', main = 'main') => ({ number: 5, state, merged, base: { ref, repo: { default_branch: main } } });
  const at = (p) => order.mergedState({ github: fake({ prs: { 'acme/widgets#5': p } }), ref: REF });
  assert.equal(at(pull(true, 'closed')), 'merged');
  assert.equal(at(pull(false, 'open')), 'not-merged');
  assert.equal(at(pull(false, 'closed')), 'not-merged', 'closed without merging');
  assert.equal(at(pull(true, 'closed', 'feature')), 'not-merged', 'merged into another branch');
  const g = fake({ prs: { 'acme/widgets#5': pull(true, 'closed') } });
  order.mergedState({ github: g, ref: REF });
  assert.deepEqual(g.calls.map((c) => [c.repo, c.call]), [['acme/widgets', 'read whether a blocking part is merged'], ['acme/widgets', 'read a pull request']]);
  assert.equal(g.calls[1].args[0], 'repos/acme/widgets/pulls/5');
});

test('a pull request read that fails is unreadable, and an endpoint-level 404 on the issue read asks no pull request', () => {
  const at = (p) => order.mergedState({ github: fake({ prs: { 'acme/widgets#5': p } }), ref: REF });
  assert.equal(at({ reply: { stdout: null, failure: 'network-failure', status: null, error: 'down' } }), 'unreadable');
  assert.equal(at({ reply: { stdout: null, failure: null, status: 404, error: 'gh: Not Found (HTTP 404)' } }), 'unreadable', 'neither an issue nor a pull request');
  assert.equal(at({ reply: { stdout: 'not json', failure: null, status: null } }), 'unreadable');
  assert.equal(at({ number: 5, merged: true, base: { ref: 'main' } }), 'unreadable', 'no default branch');
  assert.equal(at({ number: 5, merged: true }), 'unreadable', 'no base at all');
  const four04 = fake({ fail: { stdout: null, failure: null, status: 404, error: 'gh: Not Found (HTTP 404)' } });
  assert.equal(order.mergedState({ github: four04, ref: REF }), 'unreadable');
  assert.deepEqual(four04.calls.map((c) => c.call), ['read whether a blocking part is merged']);
});

test('with a memo a blocker is read once however many items wait on it, its repository compared lowercased; a new memo reads again', () => {
  const g = fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [[]] } } });
  const issue = { body: 'Blocked by #5\n', blockedBy: { nodes: [], totalCount: 0 } };
  const memo = new Map();
  order.waitsOn({ github: g, slug: 'acme/widgets', issue, memo });
  order.waitsOn({ github: g, slug: 'acme/widgets', issue, memo });
  assert.equal(order.mergedState({ github: g, ref: { repo: 'ACME/Widgets', number: 5 }, memo }), 'not-merged');
  assert.equal(g.calls.length, 1);
  order.waitsOn({ github: g, slug: 'acme/widgets', issue, memo: new Map() });
  assert.equal(g.calls.length, 2);
  order.waitsOn({ github: g, slug: 'acme/widgets', issue });
  assert.equal(g.calls.length, 3, 'no memo: every call reads');
});

test('isPart: a parent and no sub-issues of its own', () => {
  assert.deepEqual([{ parent: 3, subIssues: 0 }, { parent: null, subIssues: 0 }, { parent: 3, subIssues: 2 }, { parent: null, subIssues: 2 }].map(order.isPart), [true, false, false, false]);
});

test('#7027: mergedClosing names the merged closing pull request and its repository, null for a hand close, and mergedState still answers a string', () => {
  const at = (issues) => order.mergedClosing({ github: fake({ issues }), ref: REF });
  const W = 'acme/widgets';
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'OPEN', pages: [[pr(8, false), pr(9, true)]] } }), { state: 'merged', pr: 9, prRepo: W });
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'OPEN', pages: [[pr(8, false)], [pr(12, true)]] } }), { state: 'merged', pr: 12, prRepo: W }, 'a later page');
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'OPEN', pages: [[pr(14, true, 'main', 'acme/other')]] } }), { state: 'merged', pr: 14, prRepo: 'acme/other' }, 'a closing pull request in another repository');
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'CLOSED', stateReason: 'COMPLETED', pages: [[]] } }), { state: 'merged', pr: null, prRepo: null });
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'CLOSED', stateReason: 'NOT_PLANNED', pages: [[]] } }), { state: 'not-merged', pr: null, prRepo: null });
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'OPEN', pages: [[pr(9, true, 'other')]] } }), { state: 'not-merged', pr: null, prRepo: null });
  assert.deepEqual(order.mergedClosing({ github: fake({ fail: 'throw' }), ref: REF }), { state: 'unreadable', pr: null, prRepo: null });
  const refused = { api() { throw new NoCredentialError('no token'); } };
  assert.deepEqual(order.mergedClosing({ github: refused, ref: REF }), { state: 'unreadable', pr: null, prRepo: null }, 'a refused token on a part is unreadable, not thrown');
  assert.deepEqual(order.mergedClosing({ github: fake({ prs: { 'acme/widgets#5': { merged: true, base: { ref: 'main', repo: { default_branch: 'main' } } } } }), ref: REF }), { state: 'merged', pr: 5, prRepo: W });
  assert.strictEqual(order.mergedState({ github: fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [[pr(9, true)]] } } }), ref: REF }), 'merged');
  const unplaced = { number: 9, merged: true, baseRefName: 'main' };
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'CLOSED', stateReason: 'COMPLETED', pages: [[unplaced]] } }), { state: 'unreadable', pr: null, prRepo: null }, 'a merged node with no repository is unreadable, not a hand close');
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'OPEN', pages: [[{ ...unplaced, number: 'x', repository: { nameWithOwner: 'acme/widgets' } }]] } }), { state: 'unreadable', pr: null, prRepo: null }, 'a merged node with no integer number');
});
