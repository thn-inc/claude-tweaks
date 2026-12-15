'use strict';
// Merge's GitHub calls (#6386): a fake `github.api` records every argv and answers canned text.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { GithubError } = require(path.join(LIB, 'engine', 'claim'));
const pulls = require(path.join(LIB, 'engine', 'pulls'));

const SLUG = 'acme/widgets';
const BRANCH = 'item/7-1';
const good = (out) => ({ stdout: typeof out === 'string' ? out : JSON.stringify(out), failure: null, status: null });
const http = (status) => ({ stdout: null, failure: 'http', status, error: `HTTP ${status}` });
const ndjson = (items) => items.map((i) => JSON.stringify(i)).join('\n');

function fake(answer) {
  const calls = [];
  return { calls, api(args, call) { calls.push(args); return typeof answer === 'function' ? answer(args) : answer; } };
}

test('viewerLogin reads GET user once per github object', () => {
  const gh = fake(good({ login: 'engine-bot' }));
  assert.strictEqual(pulls.viewerLogin(gh), 'engine-bot');
  assert.strictEqual(pulls.viewerLogin(gh), 'engine-bot');
  assert.deepStrictEqual(gh.calls, [['user']]);
  const other = fake(good({ login: 'second' }));
  assert.strictEqual(pulls.viewerLogin(other), 'second');
});

test('findOpenPull filters on the slug owner and the branch, null when none', () => {
  const gh = fake(good([{ number: 12, html_url: 'https://x/pull/12', head: { sha: 'abc' }, created_at: '2026-12-01T00:00:00Z' }]));
  assert.deepStrictEqual(pulls.findOpenPull(gh, SLUG, BRANCH), { number: 12, url: 'https://x/pull/12', headSha: 'abc', createdAt: '2026-12-01T00:00:00Z' });
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/pulls?state=open&head=acme%3Aitem%2F7-1`]]);
  assert.strictEqual(pulls.findOpenPull(fake(good([])), SLUG, BRANCH), null);
});

test('openPull never opens a draft', () => {
  const gh = fake(good({ number: 5, html_url: 'u', head: { sha: 's' }, created_at: 't' }));
  const r = pulls.openPull(gh, SLUG, { branch: BRANCH, base: 'trunk', title: 'T', body: 'B' });
  assert.deepStrictEqual(r, { ok: true, number: 5, url: 'u', headSha: 's', createdAt: 't' });
  assert.deepStrictEqual(gh.calls, [['--method', 'POST', `repos/${SLUG}/pulls`, '-f', 'title=T', '-f', 'body=B', '-f', `head=${BRANCH}`, '-f', 'base=trunk', '-F', 'draft=false']]);
  assert.deepStrictEqual(pulls.openPull(fake(http(422)), SLUG, { branch: BRANCH, base: 'trunk', title: 'T', body: 'B' }), { ok: false, detail: 'open pull request: HTTP 422' });
});

test('pull parses state, merger (login and type), mergeability', () => {
  const gh = fake(good({
    number: 9, state: 'closed', merged: true, merged_by: { login: 'maint', type: 'User' }, merge_commit_sha: 'm1', head: { sha: 'h1' }, base: { ref: 'trunk' },
    mergeable: null, mergeable_state: 'unknown', created_at: 'c', html_url: 'u', commits: 3,
  }));
  assert.deepStrictEqual(pulls.pull(gh, SLUG, 9), {
    number: 9, state: 'closed', merged: true, mergedBy: { login: 'maint', type: 'User' }, mergeCommit: 'm1', headSha: 'h1', baseRef: 'trunk',
    mergeable: null, mergeableState: 'unknown', createdAt: 'c', url: 'u', commits: 3, mergedAt: null,
  });
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/pulls/9`]]);
  const open = pulls.pull(fake(good({ number: 9, state: 'open', merged: false, merged_by: null, merge_commit_sha: null, head: { sha: 'h' }, base: { ref: 'trunk' }, mergeable: true, mergeable_state: 'clean' })), SLUG, 9);
  assert.strictEqual(open.state, 'open');
  assert.strictEqual(open.mergedBy, null);
  assert.strictEqual(open.mergeCommit, null);
  assert.strictEqual(open.mergeable, true);
  assert.strictEqual(open.commits, null, 'no commit count: null, never a guess');
});

test('pullFiles lists a rename under both names', () => {
  const gh = fake(good(ndjson([{ filename: 'a.js', patch: '@@ x', sha: 's1' }, { filename: 'new.js', previous_filename: 'old.js', patch: '@@ y\n+z', sha: 's2' }, { filename: 'bin.png', sha: 's3' }, { filename: 'c.js', sha: '' }])));
  assert.deepStrictEqual(pulls.pullFiles(gh, SLUG, 3), [
    { path: 'a.js', patch: '@@ x', sha: 's1' }, { path: 'new.js', patch: '@@ y\n+z', sha: 's2' }, { path: 'old.js', patch: '@@ y\n+z', sha: 's2' },
    { path: 'bin.png', patch: '', sha: 's3' }, { path: 'c.js', patch: '', sha: null },
  ]);
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/pulls/3/files`, '--paginate', '-q', '.[]']]);
});

test('openPulls lists every open pull request across pages with both shas', () => {
  const gh = fake(good(ndjson([
    { number: 4, title: 'A', head: { sha: 'h4' }, base: { sha: 'b4', ref: 'main', repo: { default_branch: 'main' } } },
    { number: 9, title: 'B', head: { sha: 'h9' }, base: { sha: 'b9', ref: 'release/1', repo: { default_branch: 'main' } } },
    { number: 11, head: {}, base: {} },
  ])));
  assert.deepStrictEqual(pulls.openPulls(gh, SLUG), [
    { number: 4, headSha: 'h4', baseSha: 'b4', baseRef: 'main', defaultBranch: 'main', title: 'A' },
    { number: 9, headSha: 'h9', baseSha: 'b9', baseRef: 'release/1', defaultBranch: 'main', title: 'B' },
    { number: 11, headSha: null, baseSha: null, baseRef: null, defaultBranch: null, title: '' },
  ]);
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/pulls?state=open&per_page=100`, '--paginate', '-q', '.[]']]);
  assert.deepStrictEqual(pulls.openPulls(fake(good('')), SLUG), []);
  assert.throws(() => pulls.openPulls(fake(http(502)), SLUG), GithubError);
});

test('fileAtCommit decodes the file, null on a 404, throws on a refusal or a directory', () => {
  const text = 'engine-takes-wider: on\n€';
  const gh = fake(good({ type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64'), sha: 's' }));
  assert.deepStrictEqual(pulls.fileAtCommit(gh, SLUG, '.claude-tweaks/policy.yml', 'abc123'), { text });
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/contents/.claude-tweaks/policy.yml?ref=abc123`]]);
  assert.strictEqual(pulls.fileAtCommit(fake(http(404)), SLUG, 'p.yml', 'abc'), null);
  assert.throws(() => pulls.fileAtCommit(fake(http(502)), SLUG, 'p.yml', 'abc'), GithubError);
  assert.throws(() => pulls.fileAtCommit(fake(good([{ type: 'file', name: 'x' }])), SLUG, 'p.yml', 'abc'), GithubError);
  assert.throws(() => pulls.fileAtCommit(fake(good({ type: 'dir' })), SLUG, 'p.yml', 'abc'), GithubError);
  assert.throws(() => pulls.fileAtCommit(fake(good({})), SLUG, '../x', 'abc'), GithubError);
});

test('pull reads merged_at, null when absent', () => {
  const base = { number: 9, state: 'closed', merged: true, head: { sha: 'h' }, base: { ref: 'trunk' } };
  assert.strictEqual(pulls.pull(fake(good({ ...base, merged_at: '2026-12-01T00:00:00Z' })), SLUG, 9).mergedAt, '2026-12-01T00:00:00Z');
  assert.strictEqual(pulls.pull(fake(good({ ...base, merged_at: null })), SLUG, 9).mergedAt, null);
  assert.strictEqual(pulls.pull(fake(good(base)), SLUG, 9).mergedAt, null);
});

test('commitParent is the first parent, null for a root commit', () => {
  const gh = fake(good({ sha: 'c', parents: [{ sha: 'p1' }, { sha: 'p2' }] }));
  assert.strictEqual(pulls.commitParent(gh, SLUG, 'abc123'), 'p1');
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/commits/abc123`]]);
  assert.strictEqual(pulls.commitParent(fake(good({ sha: 'c', parents: [] })), SLUG, 'abc'), null);
  assert.throws(() => pulls.commitParent(fake(http(404)), SLUG, 'abc'), GithubError);
});

test('closePull patches the state to closed', () => {
  const gh = fake(good({}));
  assert.deepStrictEqual(pulls.closePull(gh, SLUG, 4), { ok: true });
  assert.deepStrictEqual(gh.calls, [['--method', 'PATCH', `repos/${SLUG}/pulls/4`, '-f', 'state=closed']]);
});

test('squashMerge sends the pinned head sha and a 409 is a conflict', () => {
  const gh = fake(good({ merged: true, sha: 'mm' }));
  assert.deepStrictEqual(pulls.squashMerge(gh, SLUG, 4, { sha: 'h1', title: 'Subject' }), { ok: true, sha: 'mm' });
  assert.deepStrictEqual(gh.calls, [['--method', 'PUT', `repos/${SLUG}/pulls/4/merge`, '-f', 'merge_method=squash', '-f', 'sha=h1', '-f', 'commit_title=Subject']]);
  const moved = pulls.squashMerge(fake(http(409)), SLUG, 4, { sha: 'h1', title: 'S' });
  assert.strictEqual(moved.ok, false);
  assert.strictEqual(moved.conflict, true);
  assert.match(moved.detail, /409/);
  const refused = pulls.squashMerge(fake(http(405)), SLUG, 4, { sha: 'h1', title: 'S' });
  assert.strictEqual(refused.refused, true);
  assert.strictEqual(refused.conflict, false);
  assert.strictEqual(moved.refused, undefined);
  assert.strictEqual(pulls.squashMerge(fake(http(500)), SLUG, 4, { sha: 'h1', title: 'S' }).conflict, false);
  assert.strictEqual(pulls.squashMerge(fake(good({ merged: false, message: 'nope' })), SLUG, 4, { sha: 'h', title: 'S' }).ok, false);
});

test('runsFor reads the runs of one workflow at one head', () => {
  const gh = fake(good({ workflow_runs: [{ id: 1, event: 'pull_request', status: 'completed', conclusion: 'failure', head_sha: 'h', created_at: 'c' }, { id: 2, event: 'push', status: 'queued', conclusion: null, head_sha: 'h', created_at: 'd' }] }));
  assert.deepStrictEqual(pulls.runsFor(gh, SLUG, { workflow: 'ci.yml', headSha: 'h' }), [
    { id: 1, event: 'pull_request', status: 'completed', conclusion: 'failure', headSha: 'h', createdAt: 'c' },
    { id: 2, event: 'push', status: 'queued', conclusion: null, headSha: 'h', createdAt: 'd' },
  ]);
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/actions/workflows/ci.yml/runs?head_sha=h&per_page=100`]]);
});

test('jobsOf pages the jobs of a run', () => {
  const gh = fake(good(ndjson([{ id: 10, name: 'unit', status: 'completed', conclusion: 'failure' }, { id: 11, name: 'lint', status: 'in_progress', conclusion: null }])));
  assert.deepStrictEqual(pulls.jobsOf(gh, SLUG, 77), [{ id: 10, name: 'unit', status: 'completed', conclusion: 'failure' }, { id: 11, name: 'lint', status: 'in_progress', conclusion: null }]);
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/actions/runs/77/jobs`, '--paginate', '-q', '.jobs[]']]);
});

test('jobLog keeps the last max characters and a failed read is empty', () => {
  const gh = fake(good('0123456789'));
  assert.strictEqual(pulls.jobLog(gh, SLUG, 10, 4), '6789');
  assert.strictEqual(pulls.jobLog(gh, SLUG, 10, 100), '0123456789');
  assert.deepStrictEqual(gh.calls[0], ['--allow-escape-sequences', `repos/${SLUG}/actions/jobs/10/logs`]);
  assert.strictEqual(pulls.jobLog(fake(http(404)), SLUG, 10, 4), '');
  assert.strictEqual(pulls.jobLog(fake({ stdout: 'partial log', failure: 'http', status: 500, error: 'HTTP 500' }), SLUG, 10, 100), '');
  assert.strictEqual(pulls.jobLog(fake({ stdout: null, failure: 'exec', status: null, error: 'boom' }), SLUG, 10, 4), '');
});

// A GitHub Actions log: every line carries a timestamp; the one TAP failure block sits early, passing noise follows.
const stamped = (lines) => lines.map((l, i) => `2026-12-03T10:56:${String(40 + (i % 20)).padStart(2, '0')}.8530039Z ${l}`).join('\n');
const FAIL_BLOCK = [
  'not ok 1 - the pinned test',
  '  ---',
  "  location: '/home/runner/work/claude-tweaks/claude-tweaks/tests/x.test.js:12:1'",
  '  error: |-',
  '    expected 1 to equal 2',
  '  ...',
];
const longRedLog = () => {
  const lines = [...FAIL_BLOCK];
  for (let i = 0; lines.join('\n').length < 100000; i++) lines.push(`ok ${i + 2} - passing noise line number ${i}`);
  lines.push('# fail 1');
  return stamped(lines);
};

test('AC5.1: jobLog leads with the failure blocks of a log longer than max', () => {
  const log = longRedLog();
  assert.ok(log.length > 100000);
  const out = pulls.jobLog(fake(good(log)), SLUG, 10, 20000);
  assert.ok(out.length <= 20000, `got ${out.length}`);
  assert.ok(out.indexOf('\nnot ok 1 - the pinned test\n  ---') > 0, 'the failure block, its timestamp stripped, follows the mark line');
  assert.ok(out.indexOf('not ok 1 - the pinned test') < out.indexOf('passing noise'), 'the failure block leads the passing noise');
  assert.ok(out.includes("location: '/home/runner/work/claude-tweaks/claude-tweaks/tests/x.test.js:12:1'"));
  assert.ok(out.includes('expected 1 to equal 2'));
  assert.ok(out.includes('# fail 1'));
  assert.ok(!/2026-12-03T/.test(out.slice(0, out.indexOf('# fail 1'))), 'the leading part carries no timestamp');
});

test('jobLog leads with a failure block even when the log fits max, and keeps a block-free log as it was', () => {
  const short = stamped([...FAIL_BLOCK, '# fail 1']);
  const out = pulls.jobLog(fake(good(short)), SLUG, 10, 20000);
  assert.ok(out.indexOf('not ok 1 - the pinned test') < out.indexOf('# fail 1'));
  assert.ok(out.startsWith('[failing tests:'), 'a log that fits is led too');
  const plain = stamped(['ok 1 - fine', 'ok 2 - fine', '# pass 2']);
  assert.strictEqual(pulls.jobLog(fake(good(plain)), SLUG, 10, 20000), plain);
  assert.strictEqual(pulls.jobLog(fake(good(plain)), SLUG, 10, 10), plain.slice(-10));
});

test('jobLog falls back to the last max characters when the failure lead throws', () => {
  const throwing = require(path.join(__dirname, '..', '..', 'helpers', 'load-with-stub')).loadWithStub(path.join(LIB, 'engine', 'pulls'), {
    [path.join(LIB, 'engine', 'failing-output')]: { leadWithFailures: () => { throw new Error('collector broke'); } },
  });
  const log = stamped([...FAIL_BLOCK, '# fail 1']);
  assert.strictEqual(throwing.jobLog(fake(good(log)), SLUG, 10, 40), log.slice(-40));
  assert.strictEqual(throwing.jobLog(fake(good(log)), SLUG, 10, 100000), log);
});

test('jobLog retries without the escape flag only when gh does not know it', () => {
  const path = `repos/${SLUG}/actions/jobs/10/logs`;
  const old = fake((args) => (args[0] === '--allow-escape-sequences' ? { stdout: null, failure: 'exec', status: null, error: 'unknown flag: --allow-escape-sequences' } : good('plain log')));
  assert.strictEqual(pulls.jobLog(old, SLUG, 10, 100), 'plain log');
  assert.deepStrictEqual(old.calls, [['--allow-escape-sequences', path], [path]]);
  const shorthand = fake((args) => (args[0] === '--allow-escape-sequences' ? { stdout: null, failure: 'exec', status: null, error: 'unknown shorthand flag' } : good('ok')));
  assert.strictEqual(pulls.jobLog(shorthand, SLUG, 10, 100), 'ok');
  const other = fake({ stdout: null, failure: 'http', status: 500, error: 'HTTP 500' });
  assert.strictEqual(pulls.jobLog(other, SLUG, 10, 100), '');
  assert.strictEqual(other.calls.length, 1);
});

test('jobLog strips terminal escapes before it cuts', () => {
  const log = '\x1b[31;1mERR\x1b[0m ok \x1b[?25l\x1b[2K done\x1b';
  assert.strictEqual(pulls.jobLog(fake(good(log)), SLUG, 10, 100), 'ERR ok  done');
  assert.strictEqual(pulls.jobLog(fake(good(log)), SLUG, 10, 4), 'done');
});

test('branchHead and deleteBranch', () => {
  const gh = fake(good({ object: { sha: 'abc123' } }));
  assert.strictEqual(pulls.branchHead(gh, SLUG, BRANCH), 'abc123');
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/git/ref/heads/item/7-1`]]);
  const del = fake(good(''));
  assert.deepStrictEqual(pulls.deleteBranch(del, SLUG, BRANCH), { ok: true });
  assert.deepStrictEqual(del.calls, [['--method', 'DELETE', `repos/${SLUG}/git/refs/heads/item/7-1`]]);
  assert.deepStrictEqual(pulls.deleteBranch(fake(http(404)), SLUG, BRANCH), { ok: true });
  assert.deepStrictEqual(pulls.deleteBranch(fake({ stdout: null, failure: 'http', status: 422, error: 'HTTP 422: Reference does not exist' }), SLUG, BRANCH), { ok: true });
  assert.strictEqual(pulls.deleteBranch(fake(http(422)), SLUG, BRANCH).ok, false);
  assert.strictEqual(pulls.deleteBranch(fake(http(403)), SLUG, BRANCH).ok, false);
});

test('issueEvents maps the actor (null when deleted) and the label name', () => {
  const gh = fake(good(ndjson([
    { id: 1, event: 'labeled', label: { name: 'bot:merge' }, actor: { login: 'maint', type: 'User' }, created_at: 'c1' },
    { id: 2, event: 'closed', actor: null, created_at: 'c2' },
  ])));
  assert.deepStrictEqual(pulls.issueEvents(gh, SLUG, 7), [
    { id: 1, event: 'labeled', label: 'bot:merge', actor: { login: 'maint', type: 'User' }, createdAt: 'c1' },
    { id: 2, event: 'closed', label: null, actor: null, createdAt: 'c2' },
  ]);
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/issues/7/events`, '--paginate', '-q', '.[]']]);
});

test('comments returns only ids after the given one, in id order', () => {
  const gh = fake(good(ndjson([
    { id: 30, user: { login: 'b', type: 'Bot' }, body: 'three', created_at: 't1', updated_at: 't2' },
    { id: 10, user: { login: 'a', type: 'User' }, body: 'one' },
    { id: 20, user: null, body: 'two', created_at: 't1', updated_at: 't1' },
  ])));
  assert.deepStrictEqual(pulls.comments(gh, SLUG, 7, { after: 10 }), [
    { id: 20, login: null, type: null, body: 'two', createdAt: 't1', updatedAt: 't1', app: null },
    { id: 30, login: 'b', type: 'Bot', body: 'three', createdAt: 't1', updatedAt: 't2', app: null },
  ]);
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/issues/7/comments`, '--paginate', '-q', '.[]']]);
  assert.strictEqual(pulls.comments(gh, SLUG, 7, {}).length, 3);
});

test('AC9.1 AC9.2: comments returns the comment\'s App from performed_via_github_app, null otherwise', () => {
  const gh = fake(good(ndjson([
    { id: 1, user: { login: 'hub[bot]', type: 'Bot' }, body: 'a', performed_via_github_app: { slug: 'hub', permissions: { contents: 'write', issues: 'write' } } },
    { id: 2, user: { login: 'maint', type: 'User' }, body: 'b' },
    { id: 3, user: { login: 'x[bot]', type: 'Bot' }, body: 'c', performed_via_github_app: { slug: '', permissions: {} } },
    { id: 4, user: { login: 'y[bot]', type: 'Bot' }, body: 'd', performed_via_github_app: { slug: 'y' } },
  ])));
  assert.deepStrictEqual(pulls.comments(gh, SLUG, 7).map((c) => c.app), [
    { slug: 'hub', permissions: { contents: 'write', issues: 'write' } }, null, null, null,
  ]);
});

test('reopenIssue sends PATCH state=open; addLabel sends one labels[] field; a refusal is a value', () => {
  const re = fake(good({}));
  assert.deepStrictEqual(pulls.reopenIssue(re, SLUG, 7), { ok: true });
  assert.deepStrictEqual(re.calls, [['--method', 'PATCH', `repos/${SLUG}/issues/7`, '-f', 'state=open']]);
  const add = fake(good([]));
  assert.deepStrictEqual(pulls.addLabel(add, SLUG, 7, 'accept:pending'), { ok: true });
  assert.deepStrictEqual(add.calls, [['--method', 'POST', `repos/${SLUG}/issues/7/labels`, '-f', 'labels[]=accept:pending']]);
  const denied = pulls.reopenIssue(fake(http(403)), SLUG, 7);
  assert.strictEqual(denied.ok, false);
  assert.match(denied.detail, /403/);
  const deniedLabel = pulls.addLabel(fake(http(403)), SLUG, 7, 'x');
  assert.strictEqual(deniedLabel.ok, false);
  assert.match(deniedLabel.detail, /403/);
  const none = fake(good([]));
  for (const bad of ['', '.', '..', 'a\nb']) assert.strictEqual(pulls.addLabel(none, SLUG, 7, bad).ok, false, JSON.stringify(bad));
  assert.deepStrictEqual(none.calls, []);
});

test('postComment and removeLabel', () => {
  const gh = fake(good({ id: 99 }));
  assert.deepStrictEqual(pulls.postComment(gh, SLUG, 7, 'hello'), { ok: true, id: 99 });
  assert.deepStrictEqual(gh.calls, [['--method', 'POST', `repos/${SLUG}/issues/7/comments`, '-f', 'body=hello']]);
  const rm = fake(good([]));
  assert.deepStrictEqual(pulls.removeLabel(rm, SLUG, 7, 'bot:merge'), { ok: true });
  assert.deepStrictEqual(rm.calls, [['--method', 'DELETE', `repos/${SLUG}/issues/7/labels/bot%3Amerge`]]);
  assert.deepStrictEqual(pulls.removeLabel(fake(http(404)), SLUG, 7, 'x'), { ok: true });
  assert.strictEqual(pulls.removeLabel(fake(http(403)), SLUG, 7, 'x').ok, false);
});

test('editComment PATCHes the comment by id and a refusal is a value', () => {
  const seen = [];
  const gh = { api: (args, call) => { seen.push({ args, call }); return good({ id: 5 }); } };
  assert.deepStrictEqual(pulls.editComment(gh, SLUG, 5, 'new body'), { ok: true });
  assert.deepStrictEqual(seen, [{ args: ['--method', 'PATCH', 'repos/acme/widgets/issues/comments/5', '-f', 'body=new body'], call: 'edit a comment' }]);
  assert.deepStrictEqual(pulls.editComment(fake(http(403)), SLUG, 5, 'x'), { ok: false, detail: 'edit comment: HTTP 403' });
  assert.throws(() => pulls.editComment(gh, SLUG, 0, 'x'), /not a positive integer/);
  assert.throws(() => pulls.editComment(gh, 'not-a-slug', 5, 'x'));
});

test('a failed read throws a GithubError naming what was read', () => {
  for (const [name, call, re] of [
    ['pull', (g) => pulls.pull(g, SLUG, 9), /pull request acme\/widgets#9/],
    ['runsFor', (g) => pulls.runsFor(g, SLUG, { workflow: 'ci.yml', headSha: 'h' }), /runs of ci\.yml/],
    ['comments', (g) => pulls.comments(g, SLUG, 7, {}), /comments of acme\/widgets#7/],
  ]) {
    assert.throws(() => call(fake(http(500))), (e) => e instanceof GithubError && re.test(e.message) && e.status === 500, name);
    assert.throws(() => call(fake(good('not json at all'))), (e) => e instanceof GithubError && /not JSON/.test(e.message), `${name} non-JSON`);
  }
});

test('a failed write returns ok false with the detail', () => {
  const c = pulls.closePull(fake(http(500)), SLUG, 4);
  assert.deepStrictEqual(c, { ok: false, detail: 'close pull request: HTTP 500' });
  assert.deepStrictEqual(pulls.postComment(fake(http(403)), SLUG, 7, 'x'), { ok: false, detail: 'comment: HTTP 403' });
});

test('permissionOf fails closed', () => {
  const asked = fake(good({ permission: 'admin', role_name: 'admin' }));
  assert.strictEqual(pulls.permissionOf(asked, SLUG, 'maint'), 'admin');
  assert.deepStrictEqual(asked.calls, [[`repos/${SLUG}/collaborators/maint/permission`]]);
  assert.strictEqual(pulls.permissionOf(fake(good({ permission: 'write', role_name: 'maintain' })), SLUG, 'm'), 'maintain');
  assert.strictEqual(pulls.permissionOf(fake(good({ permission: 'read' })), SLUG, 'm'), 'read');
  assert.strictEqual(pulls.permissionOf(fake(http(404)), SLUG, 'm'), null);
  assert.strictEqual(pulls.permissionOf(fake(http(403)), SLUG, 'm'), null);
  assert.strictEqual(pulls.permissionOf(fake({ stdout: '{"permission":"admin"}', failure: 'http', status: 500, error: 'HTTP 500' }), SLUG, 'm'), null);
  assert.strictEqual(pulls.permissionOf(fake(good('<html>')), SLUG, 'm'), null);
  assert.strictEqual(pulls.permissionOf(fake(good({ role_name: 'admin' })), SLUG, 'm'), null);
  assert.strictEqual(pulls.permissionOf(fake(good({ permission: 'superuser' })), SLUG, 'm'), null);
});

test('a slug that is not owner/name is refused before any call', () => {
  const gh = fake(good({}));
  assert.throws(() => pulls.pull(gh, '../etc', 1), GithubError);
  assert.throws(() => pulls.closePull(gh, 'a/b/c', 1), GithubError);
  assert.strictEqual(gh.calls.length, 0);
});

test('squashMerge through the real createGithub: a 409 is a conflict, a 405 is refused, another failure is neither', () => {
  const { createGithub } = require(path.join(LIB, 'engine', 'claim'));
  const os = require('node:os');
  const seam = (stderr) => createGithub({
    exec: (file) => (file === '/usr/bin/security'
      ? { code: 0, stdout: 'tok\n', stderr: '', signal: null, error: null }
      : { code: 1, stdout: '', stderr, signal: null, error: 'exited with 1' }),
    env: { PATH: process.env.PATH, HOME: os.tmpdir() }, platform: 'darwin', host: 'github.test',
  });
  const merge = (stderr) => pulls.squashMerge(seam(stderr), SLUG, 4, { sha: 'h1', title: 'S' });
  const a = merge('gh: Pull Request is not mergeable (HTTP 405)');
  assert.strictEqual(a.ok, false);
  assert.strictEqual(a.refused, true);
  assert.strictEqual(a.conflict, false);
  const c = merge('gh: Head branch was modified. Review and try the merge again. (HTTP 409)');
  assert.strictEqual(c.conflict, true);
  assert.strictEqual(c.refused, undefined);
  for (const text of ['gh: Server Error (HTTP 500)', 'gh: not found (HTTP 4050)']) {
    const o = merge(text);
    assert.strictEqual(o.conflict, false, text);
    assert.strictEqual(o.refused, undefined, text);
    assert.strictEqual(o.refusal, false, text);
  }
  // GitHub answered and did not merge: a refusal, whatever the code; a 5xx or a failure with no answer is not one
  for (const text of ['gh: Pull Request is not mergeable (HTTP 405)', 'gh: Head branch was modified. (HTTP 409)', 'gh: Base branch was modified (HTTP 422)']) assert.strictEqual(merge(text).refusal, true, text);
  assert.strictEqual(merge('error connecting to api.github.test').refusal, false);
  // a rate limit: a later call may go through, so none is a refusal
  for (const text of ['gh: API rate limit exceeded (HTTP 403)', 'gh: too many requests (HTTP 429)']) assert.strictEqual(merge(text).refusal, false, text);
  // a refused credential is no refusal of the merge either: it is the credential fault, thrown (AC17)
  assert.throws(() => merge('gh: Bad credentials (HTTP 401)'), (e) => e.name === 'NoCredentialError');
  assert.strictEqual(pulls.squashMerge(fake(good({ merged: false, message: 'nope' })), SLUG, 4, { sha: 'h', title: 'S' }).refusal, true);
});

test('squashMerge: a 200 answer that does not say merged is a failure, not a merge', () => {
  const r = pulls.squashMerge(fake(good({ merged: false, sha: 's', message: 'x' })), SLUG, 4, { sha: 'h', title: 'S' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.conflict, false);
  assert.match(r.detail, /x/);
  assert.strictEqual(pulls.squashMerge(fake(good({ merged: 'true', sha: 's' })), SLUG, 4, { sha: 'h', title: 'S' }).ok, false);
});

test('squashMerge: a 200 whose body cannot be read is a failure but no refusal; one that says not merged is a refusal', () => {
  for (const body of ['not json', '', 'null', '42']) {
    const r = pulls.squashMerge(fake(good(body)), SLUG, 4, { sha: 'h', title: 'S' });
    assert.deepStrictEqual([r.ok, r.refusal, r.detail], [false, false, 'merge: GitHub did not report the merge'], JSON.stringify(body));
  }
  // merged, with no sha to record: the merge went through, so no refusal either
  assert.strictEqual(pulls.squashMerge(fake(good({ merged: true })), SLUG, 4, { sha: 'h', title: 'S' }).refusal, false);
  assert.strictEqual(pulls.squashMerge(fake(good({ merged: false, message: 'nope' })), SLUG, 4, { sha: 'h', title: 'S' }).refusal, true);
});

test('checks behind the name guard: no run list, no sha, encoded branch on delete, strict merged and mergeable', () => {
  assert.throws(() => pulls.runsFor(fake(good({})), SLUG, { workflow: 'ci.yml', headSha: 'h' }), (e) => e instanceof GithubError && /run list/.test(e.message));
  assert.throws(() => pulls.branchHead(fake(good({ object: {} })), SLUG, BRANCH), (e) => e instanceof GithubError && /sha/.test(e.message));
  const del = fake(good(''));
  pulls.deleteBranch(del, SLUG, 'item/7-1#x');
  assert.deepStrictEqual(del.calls, [['--method', 'DELETE', `repos/${SLUG}/git/refs/heads/item/7-1%23x`]]);
  const p = pulls.pull(fake(good({ number: 9, state: 'closed', merged: 'yes', mergeable: 'true' })), SLUG, 9);
  assert.strictEqual(p.merged, false);
  assert.strictEqual(p.mergeable, null);
});

test('a label is one encoded segment: a slash is fine, an empty or dot name is not', () => {
  const gh = fake(good([]));
  assert.deepStrictEqual(pulls.removeLabel(gh, SLUG, 7, 'status/x'), { ok: true });
  assert.deepStrictEqual(gh.calls, [['--method', 'DELETE', `repos/${SLUG}/issues/7/labels/status%2Fx`]]);
  assert.deepStrictEqual(pulls.removeLabel(gh, SLUG, 7, 'a//b./..'), { ok: true });
  assert.strictEqual(gh.calls[1][2], `repos/${SLUG}/issues/7/labels/a%2F%2Fb.%2F..`);
  gh.calls.length = 1;
  for (const bad of ['', '.', '..', 'a\nb']) assert.strictEqual(pulls.removeLabel(gh, SLUG, 7, bad).ok, false, JSON.stringify(bad));
  assert.strictEqual(gh.calls.length, 1);
});

test('a name with a dot segment, an empty segment or a control character never reaches a path', () => {
  const gh = fake(good({}));
  assert.strictEqual(pulls.deleteBranch(gh, SLUG, 'x/../../../hooks/1').ok, false);
  assert.match(pulls.deleteBranch(gh, SLUG, 'x/../../../hooks/1').detail, /\.\. segment/);
  assert.strictEqual(pulls.deleteBranch(gh, SLUG, 'a//b').ok, false);
  assert.strictEqual(pulls.deleteBranch(gh, SLUG, 'a\nb').ok, false);
  assert.strictEqual(pulls.deleteBranch(gh, SLUG, '').ok, false);
  assert.throws(() => pulls.runsFor(gh, SLUG, { workflow: '..', headSha: 'h' }), (e) => e instanceof GithubError && /runs of \.\./.test(e.message) && /workflow/.test(e.message));
  assert.throws(() => pulls.branchHead(gh, SLUG, '../x'), GithubError);
  assert.strictEqual(pulls.removeLabel(gh, SLUG, 7, '.').ok, false);
  assert.strictEqual(pulls.permissionOf(gh, SLUG, '..'), null);
  assert.strictEqual(pulls.permissionOf(gh, SLUG, ''), null);
  assert.strictEqual(gh.calls.length, 0);
});

test('special characters in a workflow, login, label and branch are encoded', () => {
  const gh = fake(good({ workflow_runs: [], permission: 'read', object: { sha: 's' } }));
  pulls.runsFor(gh, SLUG, { workflow: 'ci #1.yml', headSha: 'h' });
  pulls.permissionOf(gh, SLUG, 'a b');
  pulls.branchHead(gh, SLUG, 'item/7-1#x');
  pulls.removeLabel(gh, SLUG, 7, 'a b#');
  assert.deepStrictEqual(gh.calls.map((c) => c[c.length - 1]), [
    `repos/${SLUG}/actions/workflows/ci%20%231.yml/runs?head_sha=h&per_page=100`,
    `repos/${SLUG}/collaborators/a%20b/permission`,
    `repos/${SLUG}/git/ref/heads/item/7-1%23x`,
    `repos/${SLUG}/issues/7/labels/a%20b%23`,
  ]);
});

test('pull reads only open and closed; any other state is a failed read', () => {
  for (const state of ['merged', 'OPEN', undefined, null]) {
    assert.throws(() => pulls.pull(fake(good({ number: 9, state, merged: false })), SLUG, 9), (e) => e instanceof GithubError && /state/.test(e.message));
  }
  assert.strictEqual(pulls.pull(fake(good({ number: 9, state: 'closed', merged: false })), SLUG, 9).state, 'closed');
});

test('a null or non-object entry in a paginated stream is a GithubError, not a TypeError', () => {
  for (const [name, call] of [
    ['pullFiles', (g) => pulls.pullFiles(g, SLUG, 3)],
    ['jobsOf', (g) => pulls.jobsOf(g, SLUG, 7)],
    ['issueEvents', (g) => pulls.issueEvents(g, SLUG, 7)],
    ['comments', (g) => pulls.comments(g, SLUG, 7, {})],
  ]) {
    assert.throws(() => call(fake(good('null'))), (e) => e instanceof GithubError && /not an object/.test(e.message), name);
    assert.throws(() => call(fake(good('3'))), (e) => e instanceof GithubError && /not an object/.test(e.message), name);
  }
});

test('a failed read of the files, jobs or events throws a GithubError naming what was read', () => {
  for (const [name, call, re] of [
    ['pullFiles', (g) => pulls.pullFiles(g, SLUG, 3), /files of acme\/widgets#3/],
    ['jobsOf', (g) => pulls.jobsOf(g, SLUG, 77), /jobs of run 77/],
    ['issueEvents', (g) => pulls.issueEvents(g, SLUG, 7), /events of acme\/widgets#7/],
  ]) {
    assert.throws(() => call(fake(http(502))), (e) => e instanceof GithubError && re.test(e.message) && e.status === 502, name);
    assert.throws(() => call(fake(good('{oops'))), (e) => e instanceof GithubError && /not JSON/.test(e.message), `${name} non-JSON`);
  }
});

test('closingPull: closed event commit -> the merged pull request number', () => {
  const sha = 'a'.repeat(40);
  const gh = fake((args) => {
    if (args[0] === `repos/${SLUG}/issues/7/events`) return good(ndjson([
      { id: 1, event: 'closed', commit_id: 'b'.repeat(40), created_at: 'c1' },
      { id: 2, event: 'reopened', created_at: 'c2' },
      { id: 3, event: 'closed', commit_id: sha, created_at: 'c3' },
      { id: 4, event: 'closed', commit_id: null, created_at: 'c4' },
    ]));
    if (args[0] === `repos/${SLUG}/commits/${sha}/pulls`) return good([{ number: 11, merge_commit_sha: 'c'.repeat(40) }, { number: 12, merge_commit_sha: sha }]);
    throw new Error(`unexpected ${args.join(' ')}`);
  });
  assert.strictEqual(pulls.closingPull(gh, SLUG, 7), 12);
});

test('closingPull: no closed event with a commit -> null', () => {
  const gh = fake((args) => {
    if (args[0] === `repos/${SLUG}/issues/7/events`) return good(ndjson([{ id: 1, event: 'closed', created_at: 'c1' }]));
    throw new Error(`unexpected ${args.join(' ')}`);
  });
  assert.strictEqual(pulls.closingPull(gh, SLUG, 7), null);
  assert.strictEqual(gh.calls.length, 1);
});

test('closingPull: commit with no pull request whose merge sha matches -> null', () => {
  const sha = 'a'.repeat(40);
  const gh = fake((args) => {
    if (args[0] === `repos/${SLUG}/issues/7/events`) return good(ndjson([{ id: 3, event: 'closed', commit_id: sha, created_at: 'c3' }]));
    if (args[0] === `repos/${SLUG}/commits/${sha}/pulls`) return good([{ number: 11, merge_commit_sha: 'c'.repeat(40) }]);
    throw new Error(`unexpected ${args.join(' ')}`);
  });
  assert.strictEqual(pulls.closingPull(gh, SLUG, 7), null);
  assert.throws(() => pulls.closingPull(fake(http(502)), SLUG, 7), (e) => e instanceof GithubError);
});

test('lastCloseMerge: the latest close decides; a latest close with no commit is a hand close', () => {
  const sha = 'a'.repeat(40);
  const answer = (events, pullsList) => fake((args) => {
    if (args[0] === `repos/${SLUG}/issues/7/events`) return good(ndjson(events));
    if (args[0] === `repos/${SLUG}/commits/${sha}/pulls`) return good(pullsList);
    throw new Error(`unexpected ${args.join(' ')}`);
  });
  const merged = [{ number: 11, merge_commit_sha: 'c'.repeat(40) }, { number: 12, merge_commit_sha: sha }];
  assert.deepStrictEqual(pulls.lastCloseMerge(answer([{ id: 1, event: 'closed', commit_id: sha }], merged), SLUG, 7), { number: 12, commitId: sha });
  // merge close, reopen, close by hand: null, with no commit read; closingPull still names the merge
  const hand = [{ id: 1, event: 'closed', commit_id: sha }, { id: 2, event: 'reopened' }, { id: 3, event: 'closed' }];
  const gh = answer(hand, merged);
  assert.strictEqual(pulls.lastCloseMerge(gh, SLUG, 7), null);
  assert.strictEqual(gh.calls.length, 1);
  assert.strictEqual(pulls.closingPull(answer(hand, merged), SLUG, 7), 12);
  // a commit no pull request merged as, or no close at all
  assert.strictEqual(pulls.lastCloseMerge(answer([{ id: 1, event: 'closed', commit_id: sha }], [{ number: 11, merge_commit_sha: 'c'.repeat(40) }]), SLUG, 7), null);
  assert.strictEqual(pulls.lastCloseMerge(answer([{ id: 1, event: 'labeled', label: { name: 'x' } }], merged), SLUG, 7), null);
  assert.throws(() => pulls.lastCloseMerge(fake(http(502)), SLUG, 7), (e) => e instanceof GithubError);
});

test('pullDiff: cuts at max and says so', () => {
  const gh = fake(good('0123456789012345678901234'));
  const r = pulls.pullDiff(gh, SLUG, 9, 10);
  assert.strictEqual(r.cut, true);
  assert.strictEqual(r.text.length, 10);
  assert.deepStrictEqual(gh.calls, [[`repos/${SLUG}/pulls/9`, '-H', 'Accept: application/vnd.github.diff']]);
  assert.deepStrictEqual(pulls.pullDiff(fake(good('short')), SLUG, 9, 10), { text: 'short', cut: false });
});

function changeWorld({ open = [], text = 'a: 1\n', refStatus = null, branchExistsAfter = true } = {}) {
  const calls = [];
  const api = (args, call) => {
    calls.push(args);
    const p = args[0] === '--method' ? args[2] : args[0];
    const method = args[0] === '--method' ? args[1] : 'GET';
    if (method === 'GET' && p.startsWith(`repos/${SLUG}/pulls?state=open`)) return good(open);
    if (method === 'GET' && p === `repos/${SLUG}/git/ref/heads/main`) return good({ object: { sha: 'base-sha' } });
    if (method === 'GET' && p === `repos/${SLUG}/git/ref/heads/${BRANCH}`) return branchExistsAfter ? good({ object: { sha: 'base-sha' } }) : http(404);
    if (method === 'POST' && p === `repos/${SLUG}/git/refs`) return refStatus ? http(refStatus) : good({ ref: 'x' });
    if (method === 'GET' && (p === `repos/${SLUG}/contents/.claude-tweaks/policy.yml?ref=${encodeURIComponent(BRANCH)}` || p === `repos/${SLUG}/contents/.claude-tweaks/policy.yml?ref=main`)) return good({ sha: 'blob-sha', content: Buffer.from(text).toString('base64') });
    if (method === 'PUT' && p === `repos/${SLUG}/contents/.claude-tweaks/policy.yml`) return good({ commit: {} });
    if (method === 'POST' && p === `repos/${SLUG}/pulls`) return good({ number: 21, html_url: 'https://example.test/21' });
    if (method === 'DELETE' && p === `repos/${SLUG}/git/refs/heads/${BRANCH}`) return good('');
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  return { calls, api };
}
const CHANGE = { base: 'main', branch: BRANCH, path: '.claude-tweaks/policy.yml', message: 'm', title: 't', body: 'b' };
const shape = (calls) => calls.map((a) => (a[0] === '--method' ? `${a[1]} ${a[2].split('?')[0].replace(`repos/${SLUG}/`, '')}` : `GET ${a[0].split('?')[0].replace(`repos/${SLUG}/`, '')}`));

test('proposeFileChange: creates ref, PUTs the edited text, opens the pull request', () => {
  const gh = changeWorld();
  const r = pulls.proposeFileChange(gh, SLUG, { ...CHANGE, edit: (t) => `${t}b: 2\n` });
  assert.deepStrictEqual(r, { pr: 21, url: 'https://example.test/21', reused: false });
  assert.deepStrictEqual(shape(gh.calls), ['GET pulls', 'GET git/ref/heads/main', 'POST git/refs', 'GET contents/.claude-tweaks/policy.yml', 'PUT contents/.claude-tweaks/policy.yml', 'POST pulls']);
  const refs = gh.calls[2];
  assert.ok(refs.includes('ref=refs/heads/item/7-1') && refs.includes('sha=base-sha'));
  const put = gh.calls[4];
  const field = (k) => put.find((a) => a.startsWith(`${k}=`)).slice(k.length + 1);
  assert.strictEqual(Buffer.from(field('content'), 'base64').toString(), 'a: 1\nb: 2\n');
  assert.strictEqual(field('sha'), 'blob-sha');
  assert.strictEqual(field('branch'), BRANCH);
  assert.strictEqual(field('message'), 'm');
});

test('proposeFileChange: an open pull request on the branch is reused and nothing is written', () => {
  const gh = changeWorld({ open: [{ number: 5, html_url: 'https://example.test/5', head: { sha: 's' } }] });
  const r = pulls.proposeFileChange(gh, SLUG, { ...CHANGE, edit: () => 'x' });
  assert.deepStrictEqual(r, { pr: 5, url: 'https://example.test/5', reused: true });
  assert.ok(!gh.calls.some((a) => a[0] === '--method'));
});

test('proposeFileChange: edit returning the same text deletes the new ref and throws no change', () => {
  for (const edit of [(t) => t, () => null]) {
    const gh = changeWorld();
    assert.throws(() => pulls.proposeFileChange(gh, SLUG, { ...CHANGE, edit }), /no change to \.claude-tweaks\/policy\.yml/);
    assert.deepStrictEqual(shape(gh.calls).slice(-1), ['DELETE git/refs/heads/item/7-1']);
    assert.ok(!shape(gh.calls).some((s) => s.startsWith('PUT')));
  }
});

test('proposeFileChange: a 422 on the ref is settled by a re-read; a lost race continues, a refusal fails', () => {
  const lost = changeWorld({ refStatus: 422 });
  assert.strictEqual(pulls.proposeFileChange(lost, SLUG, { ...CHANGE, edit: (t) => `${t}z` }).pr, 21);
  const refused = changeWorld({ refStatus: 422, branchExistsAfter: false });
  assert.throws(() => pulls.proposeFileChange(refused, SLUG, { ...CHANGE, edit: (t) => `${t}z` }), (e) => e instanceof GithubError);
  const other = changeWorld({ refStatus: 500 });
  assert.throws(() => pulls.proposeFileChange(other, SLUG, { ...CHANGE, edit: (t) => `${t}z` }), (e) => e instanceof GithubError);
});

test('proposeFileChange: a slug or branch carrying ../ or a leading - is refused before any call', () => {
  const edit = () => 'x';
  for (const [slug, over] of [['acme/../x', {}], ['acme', {}],[SLUG, { branch: 'a/../b' }], [SLUG, { branch: '-x' }], [SLUG, { path: '../x' }], [SLUG, { base: '../main' }]]) {
    const gh = changeWorld();
    assert.throws(() => pulls.proposeFileChange(gh, slug, { ...CHANGE, edit, ...over }), GithubError, JSON.stringify([slug, over]));
    assert.strictEqual(gh.calls.length, 0);
  }
});

test('proposeFileChange: a retry after a failed openPull opens the pull request and keeps the committed branch', () => {
  const FILE = `repos/${SLUG}/contents/.claude-tweaks/policy.yml`;
  const st = { branch: false, branchText: null, pullFails: true, deleted: 0, puts: 0 };
  const api = (args, call) => {
    const method = args[0] === '--method' ? args[1] : 'GET';
    const p = args[0] === '--method' ? args[2] : args[0];
    if (method === 'GET' && p.startsWith(`repos/${SLUG}/pulls?state=open`)) return good([]);
    if (method === 'GET' && p === `repos/${SLUG}/git/ref/heads/main`) return good({ object: { sha: 'base-sha' } });
    if (method === 'GET' && p === `repos/${SLUG}/git/ref/heads/${BRANCH}`) return st.branch ? good({ object: { sha: 'edit-sha' } }) : http(404);
    if (method === 'POST' && p === `repos/${SLUG}/git/refs`) { if (st.branch) return http(422); st.branch = true; st.branchText = 'a: 1\n'; return good({}); }
    if (method === 'GET' && p === `${FILE}?ref=main`) return good({ sha: 'blob-0', content: Buffer.from('a: 1\n').toString('base64') });
    if (method === 'GET' && p === `${FILE}?ref=${encodeURIComponent(BRANCH)}`) return good({ sha: 'blob-1', content: Buffer.from(st.branchText).toString('base64') });
    if (method === 'PUT' && p === FILE) { st.puts++; st.branchText = 'a: 1\nb: 2\n'; return good({}); }
    if (method === 'POST' && p === `repos/${SLUG}/pulls`) { if (st.pullFails) { st.pullFails = false; return http(502); } return good({ number: 31, html_url: 'u' }); }
    if (method === 'DELETE') { st.deleted++; return good(''); }
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  const edit = (t) => (t.includes('b: 2') ? t : `${t}b: 2\n`);
  assert.throws(() => pulls.proposeFileChange({ api }, SLUG, { ...CHANGE, edit }), (e) => e instanceof GithubError && /HTTP 502/.test(e.message));
  const r = pulls.proposeFileChange({ api }, SLUG, { ...CHANGE, edit });
  assert.deepStrictEqual(r, { pr: 31, url: 'u', reused: false });
  assert.strictEqual(st.deleted, 0);
  assert.strictEqual(st.puts, 1);
  assert.strictEqual(st.branchText, 'a: 1\nb: 2\n');
});

test('proposeFileChange: a leftover branch with no change yet is edited and pushed on the retry', () => {
  const gh = changeWorld({ refStatus: 422 });
  assert.strictEqual(pulls.proposeFileChange(gh, SLUG, { ...CHANGE, edit: (t) => `${t}z` }).pr, 21);
  assert.ok(shape(gh.calls).includes('PUT contents/.claude-tweaks/policy.yml'));
});

test('proposeFileChange: a leftover branch whose edit changes nothing against the base deletes the branch and throws no change', () => {
  for (const edit of [(t) => t, () => null]) {
    const gh = changeWorld({ refStatus: 422 });
    assert.throws(() => pulls.proposeFileChange(gh, SLUG, { ...CHANGE, edit }), /no change to \.claude-tweaks\/policy\.yml/);
    assert.deepStrictEqual(shape(gh.calls).slice(-1), ['DELETE git/refs/heads/item/7-1']);
    assert.ok(!shape(gh.calls).some((s) => s.startsWith('PUT') || s === 'POST pulls'), shape(gh.calls).join(' | '));
  }
});

test('proposeFileChange: a failed delete in the no-change path is named in the error', () => {
  const real = changeWorld();
  const api = (args, call) => (args[0] === '--method' && args[1] === 'DELETE' ? http(403) : real.api(args, call));
  assert.throws(() => pulls.proposeFileChange({ api }, SLUG, { ...CHANGE, edit: (t) => t }), (e) => /no change to \.claude-tweaks\/policy\.yml/.test(e.message) && /delete branch.*HTTP 403/.test(e.message));
});

test('pullDiff: refuses a cap that is not a non-negative integer, before any call', () => {
  for (const max of [NaN, -1, 1.5, '10', undefined, Infinity]) {
    const gh = fake(good('abc'));
    assert.throws(() => pulls.pullDiff(gh, SLUG, 9, max), GithubError, String(max));
    assert.strictEqual(gh.calls.length, 0);
  }
  assert.deepStrictEqual(pulls.pullDiff(fake(good('abc')), SLUG, 9, 0), { text: '', cut: true });
});

test('pullDiff: a cut inside a multi-byte character drops that character; a genuine U+FFFD is kept', () => {
  assert.deepStrictEqual(pulls.pullDiff(fake(good('ab€cd')), SLUG, 9, 3), { text: 'ab', cut: true });
  assert.deepStrictEqual(pulls.pullDiff(fake(good('ab€cd')), SLUG, 9, 5), { text: 'ab€', cut: true });
  assert.deepStrictEqual(pulls.pullDiff(fake(good('ab�cdef')), SLUG, 9, 5), { text: 'ab�', cut: true });
});

test('every pulls call passes its call name', () => {
  const seen = [];
  const gh = {
    api(args, call) {
      seen.push(call);
      const p = args.find((a) => typeof a === 'string' && (a.startsWith('repos/') || a.startsWith('installation/'))) || args[0];
      if (p.includes('/git/ref/heads/')) return good({ object: { sha: 's' } });
      if (p.includes('/pulls?state=open')) return args.includes('-q') ? good('') : good([]);
      if (p.includes('/contents/')) return good({ type: 'file', encoding: 'base64', content: 'YQ==' });
      if (/\/commits\/[^/]+$/.test(p)) return good({ parents: [] });
      if (p.endsWith('/pulls')) return good({ number: 1 });
      if (p.endsWith('/merge')) return good({ merged: true, sha: 'm' });
      if (p.includes('/runs?')) return good({ workflow_runs: [] });
      if (p.includes('/permission')) return good({ permission: 'write' });
      if (p.includes('/branches/')) return good({ protected: true });
      if (p.includes('/rulesets/')) return good({ current_user_can_bypass: 'never' });
      if (args.includes('Accept: application/vnd.github.diff')) return good('diff');
      if (/\/pulls\/\d+$/.test(p)) return good({ state: 'open' });
      if (p.includes('/logs')) return good('log');
      return good('');
    },
  };
  const eq = (fn, want) => { seen.length = 0; fn(); assert.deepStrictEqual(seen, want); };
  eq(() => pulls.findOpenPull(gh, SLUG, BRANCH), ['find an open pull request']);
  eq(() => pulls.openPull(gh, SLUG, { branch: BRANCH, base: 'main', title: 't', body: 'b' }), ['open a pull request']);
  eq(() => pulls.pull(gh, SLUG, 3), ['read a pull request']);
  eq(() => pulls.pullFiles(gh, SLUG, 3), ['list the files of a pull request']);
  eq(() => pulls.openPulls(gh, SLUG), ['list open pull requests']);
  eq(() => pulls.fileAtCommit(gh, SLUG, 'a.yml', 'abc'), ['read a file at a commit']);
  eq(() => pulls.commitParent(gh, SLUG, 'abc'), ['read a commit']);
  eq(() => pulls.pullDiff(gh, SLUG, 3, 10), ['read the diff of a pull request']);
  eq(() => pulls.closePull(gh, SLUG, 3), ['close a pull request']);
  eq(() => pulls.squashMerge(gh, SLUG, 3, { sha: 's', title: 't' }), ['squash merge a pull request']);
  eq(() => pulls.runsFor(gh, SLUG, { workflow: 'ci.yml', headSha: 's' }), ['find the CI runs of a commit']);
  eq(() => pulls.jobsOf(gh, SLUG, 9), ['read the result of a named job']);
  eq(() => pulls.jobLog(gh, SLUG, 9, 100), ['read the output of a failing job']);
  eq(() => pulls.branchHead(gh, SLUG, 'main'), ['read a branch head']);
  eq(() => pulls.deleteBranch(gh, SLUG, BRANCH), ['delete a branch']);
  eq(() => pulls.issueEvents(gh, SLUG, 3), ['read the history of an issue']);
  eq(() => pulls.comments(gh, SLUG, 3), ['read the comments of an issue']);
  eq(() => pulls.postComment(gh, SLUG, 3, 'b'), ['comment on an issue']);
  eq(() => pulls.editComment(gh, SLUG, 3, 'b'), ['edit a comment']);
  eq(() => pulls.removeLabel(gh, SLUG, 3, 'l'), ['remove a label']);
  eq(() => pulls.addLabel(gh, SLUG, 3, 'l'), ['add a label']);
  eq(() => pulls.reopenIssue(gh, SLUG, 3), ['reopen an issue']);
  eq(() => pulls.permissionOf(gh, SLUG, 'someone'), ['read a commenter\'s permission']);
  eq(() => pulls.visibleRepositories(gh), ['list the repositories a token sees']);
  eq(() => pulls.branchRules(gh, SLUG, 'main'), ['read the rules of a branch']);
  eq(() => pulls.branchProtected(gh, SLUG, 'main'), ['read a branch']);
  eq(() => pulls.rulesetBypass(gh, SLUG, 4), ['read a ruleset']);
  // the viewer fallback reads `user` as the engine's own account
  const viewer = { api(args, call) { seen.push(call); return good({ login: 'x' }); } };
  eq(() => pulls.viewerLogin(viewer), ['read the engine\'s own account']);
  // a pull request that closed an issue: the events read, then the commit's pull requests
  const closing = { api(args, call) { seen.push(call); return args[0].includes('/events') ? good(ndjson([{ id: 1, event: 'closed', commit_id: 'c' }])) : good([]); } };
  eq(() => pulls.closingPull(closing, SLUG, 3), ['read the history of an issue', 'find the pull request of a commit']);
  eq(() => pulls.lastCloseMerge(closing, SLUG, 3), ['read the history of an issue', 'find the pull request of a commit']);
  const w = changeWorld();
  const change = { api(args, call) { seen.push(call); return w.api(args, call); } };
  eq(() => pulls.proposeFileChange(change, SLUG, { ...CHANGE, edit: (t) => `${t}b: 2\n` }), [
    'find an open pull request', 'read a branch head', 'create a branch', 'read a file on a branch', 'write a file on a branch', 'open a pull request',
  ]);
});

// planAllowsNoRules (#6619): the plan's 403 on a private repository means there are no rules to refuse the engine.
// The live answer's shape (2026-12-05): the exec's `exited with 1` prefix, gh's line, then the JSON body.
const PLAN_TEXT = 'exited with 1 gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)\n{"message":"Upgrade to GitHub Pro or make this repository public to enable this feature.","documentation_url":"https://docs.github.com/rest/repos/rules#get-rules-for-a-branch","status":"403"}';
// The error a rules read throws for a refusal: built by pulls.js itself, so the flag is the one `refused` sets.
const rulesError = (status, error) => {
  try { pulls.branchRules({ api: () => ({ stdout: null, failure: null, status, error }) }, SLUG, 'main'); } catch (e) { return e; }
  throw new Error('branchRules did not throw');
};
const PLAN_ERR = () => rulesError(403, PLAN_TEXT);
const recording = (answer) => { const seen = []; return { seen, api(args, call) { seen.push({ args, call }); return answer; } }; };

test('a refused read carries planRefusal only for the plan text on a 403', () => {
  assert.strictEqual(rulesError(403, PLAN_TEXT).planRefusal, true);
  assert.strictEqual(rulesError(404, PLAN_TEXT).planRefusal, undefined);
  assert.strictEqual(rulesError(403, 'gh: Forbidden (HTTP 403)').planRefusal, undefined);
  // a 403 that shares only the start of the plan sentence is not the plan's refusal
  assert.strictEqual(rulesError(403, 'gh: Upgrade to GitHub Pro to enable this feature. (HTTP 403)').planRefusal, undefined);
});

test('planAllowsNoRules is true for the plan 403 on a private repository, with one read of the repository', () => {
  const gh = recording(good('true\n'));
  assert.strictEqual(pulls.planAllowsNoRules(gh, SLUG, PLAN_ERR()), true);
  assert.deepStrictEqual(gh.seen, [{ args: ['repos/acme/widgets', '-q', '.private'], call: 'read the repository' }]);
  assert.strictEqual(pulls.planAllowsNoRules(recording(good('false\n')), SLUG, PLAN_ERR()), false);
});

test('planAllowsNoRules is false with no call unless the error is the plan 403', () => {
  for (const err of [
    rulesError(404, PLAN_TEXT),
    rulesError(403, 'gh: Forbidden (HTTP 403)'),
    new Error('Upgrade to GitHub Pro or make this repository public to enable this feature'),
    null,
  ]) {
    const gh = recording(good('true\n'));
    assert.strictEqual(pulls.planAllowsNoRules(gh, SLUG, err), false);
    assert.deepStrictEqual(gh.seen, []);
  }
});

test('planAllowsNoRules throws a GithubError when the visibility read fails or answers nothing', () => {
  assert.throws(() => pulls.planAllowsNoRules(recording(http(502)), SLUG, PLAN_ERR()), (e) => e instanceof GithubError && e.status === 502);
  assert.throws(() => pulls.planAllowsNoRules(recording(good('null\n')), SLUG, PLAN_ERR()), (e) => e instanceof GithubError && /GitHub reported no visibility/.test(e.message));
});

test('isEngine asks the client', () => {
  assert.strictEqual(pulls.isEngine({ isEngine: (a, s) => a === 'x' && s === 'acme/widgets' }, 'acme/widgets', 'x'), true);
  assert.strictEqual(pulls.isEngine({ isEngine: () => false }, 'acme/widgets', 'x'), false);
  assert.throws(() => pulls.isEngine({}, 'acme/widgets', 'x'), TypeError);
});

test('engineMatcher asks the client for a predicate', () => {
  const m = pulls.engineMatcher({ isEngine: () => false, engineMatcher: (s) => (a) => a === 'x' && s === 'acme/widgets' }, 'acme/widgets');
  assert.strictEqual(m('x'), true);
  assert.strictEqual(m('y'), false);
  assert.throws(() => pulls.engineMatcher({ isEngine: () => true }, 'acme/widgets'), TypeError);
});

const CLOSING_ANSWER = (nodes) => ({ data: { repository: { issue: { closedByPullRequestsReferences: { nodes } } } } });

test('AC14.1: closingPulls sends one graphql call named \'find the pull requests that close an issue\'', () => {
  const calls = [];
  const gh = { api(args, call) { calls.push({ args, call }); return good(CLOSING_ANSWER([])); } };
  assert.deepStrictEqual(pulls.closingPulls(gh, SLUG, 7), []);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].call, 'find the pull requests that close an issue');
  const a = calls[0].args;
  assert.strictEqual(a[0], 'graphql');
  assert.ok(a.some((x) => x.startsWith('query=') && x.includes('closedByPullRequestsReferences') && x.includes('includeClosedPrs:false')));
  assert.ok(a.includes('owner=acme') && a.includes('name=widgets'));
  assert.ok(a.join(' ').includes('-F number=7'));
});

test('closingPulls maps headRefOid to headSha and headRepository.nameWithOwner to headRepo', () => {
  const gh = fake(good(CLOSING_ANSWER([{ number: 9, headRefName: 'item/7-1', headRefOid: 'abc', headRepository: { nameWithOwner: 'acme/widgets' } }])));
  assert.deepStrictEqual(pulls.closingPulls(gh, SLUG, 7), [{ number: 9, headRefName: 'item/7-1', headSha: 'abc', headRepo: 'acme/widgets' }]);
});

test('a null headRepository maps to headRepo null', () => {
  const gh = fake(good(CLOSING_ANSWER([{ number: 9, headRefName: 'b', headRefOid: 'abc', headRepository: null }])));
  assert.strictEqual(pulls.closingPulls(gh, SLUG, 7)[0].headRepo, null);
});

test('a GraphQL error (exit 1, JSON on stdout, gh\'s line on stderr) throws GithubError', () => {
  const body = JSON.stringify({ data: { repository: { issue: null } }, errors: [{ type: 'NOT_FOUND', path: ['repository', 'issue'], message: 'Could not resolve to an Issue' }] });
  const gh = fake({ stdout: null, failure: 'exit', status: null, error: `exited with 1 gh: Could not resolve to an Issue ${body}` });
  assert.throws(() => pulls.closingPulls(gh, SLUG, 7), (e) => e instanceof GithubError);
  const ok200 = fake(good({ data: null, errors: [{ message: 'boom' }] }));
  assert.throws(() => pulls.closingPulls(ok200, SLUG, 7), (e) => e instanceof GithubError && /boom/.test(e.message));
});

test('an issue node of null throws GithubError', () => {
  const gh = fake(good({ data: { repository: { issue: null } } }));
  assert.throws(() => pulls.closingPulls(gh, SLUG, 7), (e) => e instanceof GithubError);
});

test('closingPulls pages through every closing pull request, one named call per page', () => {
  const node = (n) => ({ number: n, headRefName: `b${n}`, headRefOid: `s${n}`, headRepository: null });
  const calls = [];
  const gh = { api(args, call) {
    calls.push({ args, call });
    const after = args.find((x) => x.startsWith('after='));
    const page = after === undefined
      ? { pageInfo: { hasNextPage: true, endCursor: 'C1' }, nodes: [node(1), node(2)] }
      : { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node(3)] };
    return good({ data: { repository: { issue: { closedByPullRequestsReferences: page } } } });
  } };
  assert.deepStrictEqual(pulls.closingPulls(gh, SLUG, 7).map((p) => p.number), [1, 2, 3]);
  assert.strictEqual(calls.length, 2);
  assert.ok(calls.every((c) => c.call === 'find the pull requests that close an issue'));
  assert.ok(calls[1].args.includes('after=C1'));
  const stuck = { api: () => good({ data: { repository: { issue: { closedByPullRequestsReferences: { pageInfo: { hasNextPage: true, endCursor: null }, nodes: [] } } } } }) };
  assert.throws(() => pulls.closingPulls(stuck, SLUG, 7), (e) => e instanceof GithubError);
});

test('closingPulls through the fake world: 60 closing pull requests come back in order, over two pages', (t) => {
  const world = require('./engine-world');
  const w = world.world(t);
  const rows = Array.from({ length: 60 }, (_, i) => ({ number: 100 + i, headRefName: `b${i}`, headSha: `s${i}`, headRepo: world.SLUG }));
  w.closingPulls = { 7: rows };
  const calls = [];
  const gh = { api: (args, call) => { calls.push(args); return w.github.api(args, call); } };
  assert.deepStrictEqual(pulls.closingPulls(gh, world.SLUG, 7), rows);
  assert.strictEqual(calls.length, 2);
  assert.deepStrictEqual(pulls.closingPulls(w.github, world.SLUG, 8), []);
});
