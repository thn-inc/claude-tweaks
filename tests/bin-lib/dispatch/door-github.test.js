'use strict';
// The session's GitHub client for the door (#7013): the four calls engine/door.js reads through, over the session's gh.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const MODULE = path.join(LIB, 'dispatch', 'door-github.js');
const { createDoorGithub, withFileCache } = require(MODULE);
const claim = require(path.join(LIB, 'engine', 'claim'));
const door = require(path.join(LIB, 'engine', 'door'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));

const fail = (stderr, stdout) => Object.assign(new Error('Command failed: gh'), { stderr, ...(stdout === undefined ? {} : { stdout }) });
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
// A fake gh: `answer(args)` returns stdout or throws; every call is kept as its argv.
function fakeGh(answer) {
  const calls = [];
  const gh = (args) => { calls.push(args); return answer(args); };
  return { gh, calls };
}
const node = (n = {}) => ({ number: 7, title: 't', body: 'b', state: 'OPEN', author: { login: 'a' }, labels: { nodes: [{ name: 'ready' }] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] }, ...n });
const graphql = (issue) => JSON.stringify({ data: { repository: { issue } } });

test('issue: shapes a GraphQL answer exactly as claim.js\'s readIssue does', () => {
  const { gh, calls } = fakeGh(() => graphql(node()));
  const got = createDoorGithub({ gh }).issue('o/r', 7);
  assert.deepStrictEqual(got, { number: 7, title: 't', body: 'b', state: 'OPEN', author: 'a', labels: ['ready'], parent: null, order: null, subIssues: 0, blockedBy: { nodes: [], totalCount: 0 } });
  assert.strictEqual(calls.length, 1);
  assert.deepStrictEqual(calls[0].slice(0, 3), ['api', 'graphql', '-f']);
  assert.ok(calls[0].includes('query=' + claim.ISSUE_QUERY));
  assert.ok(calls[0].includes('owner=o') && calls[0].includes('name=r') && calls[0].includes('number=7'));
});

test('issue: NOT_FOUND at repository.issue throws a GithubError with status 404', () => {
  const answer = JSON.stringify({ data: { repository: { issue: null } }, errors: [{ type: 'NOT_FOUND', path: ['repository', 'issue'], message: 'x' }] });
  const { gh } = fakeGh(() => { throw fail('gh: exit 1', answer); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && e.status === 404);
});

test('issue: a network failure throws a GithubError with failure network-failure', () => {
  const { gh } = fakeGh(() => { throw fail('dial tcp: lookup api.github.com: no such host'); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && e.failure === 'network-failure' && e.status === null);
});

test('issue: gh\'s stderr line for a number that is no issue is a 404 (claim.js\'s mapping)', () => {
  const { gh } = fakeGh(() => { throw fail('gh: Could not resolve to an Issue with the number of 7.'); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && e.status === 404 && /no such issue/.test(e.message));
});

test('issue: gh\'s stderr line for a repository it cannot see is repository-not-found (claim.js\'s mapping), and so is a NOT_FOUND at repository', () => {
  const { gh } = fakeGh(() => { throw fail('gh: Could not resolve to a Repository with the name \'o/r\'.'); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && e.failure === 'repository-not-found' && e.status === null);
  const entry = JSON.stringify({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: 'x' }] });
  const viaEntry = fakeGh(() => { throw fail('gh: exit 1', entry); });
  assert.throws(() => createDoorGithub({ gh: viaEntry.gh }).issue('o/r', 7), (e) => e.failure === 'repository-not-found');
});

test('issue: an endpoint-level HTTP 404 with no error entries is a failed read, not a missing issue', () => {
  const { gh } = fakeGh(() => { throw fail('gh: Not Found (HTTP 404)', ''); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && e.failure === 'network-failure' && e.status !== 404);
});

test('issue: a missing gh binary is gh-absent, not a network failure', () => {
  const { gh } = fakeGh(() => { throw Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' }); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && e.failure === 'gh-absent');
});

test('issue: a failure with empty stderr and no error entry carries the fixed detail, not an empty one', () => {
  const { gh } = fakeGh(() => { throw fail('', ''); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && e.message === 'issue o/r#7: GitHub could not answer the read');
});

test('issue: a generic failure\'s message carries gh\'s stderr, not the command line or the query', () => {
  const cmd = new Error('Command failed: gh api graphql -f query=' + claim.ISSUE_QUERY + '\ngh: something broke');
  const { gh } = fakeGh(() => { throw Object.assign(cmd, { stderr: 'gh: something broke', stdout: '' }); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && /something broke/.test(e.message) && !/Command failed:/.test(e.message) && !/repository\(/.test(e.message) && !e.message.includes('query'));
});

const partial = (message, extra = {}) => JSON.stringify({ data: { repository: { issue: node({ title: 'Not Found', body: 'SECRET-BODY HTTP 404 API rate limit exceeded' }) } }, errors: [{ type: 'FORBIDDEN', path: ['repository', 'issue', 'labels'], message }], ...extra });

test('issue: the issue\'s own text in stdout never sets the status or the failure', () => {
  const { gh } = fakeGh(() => { throw fail('gh: exit 1', partial('Resource not accessible')); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && e.status !== 404 && e.status === null && e.failure === 'permission-denied');
  const rate = fakeGh(() => { throw fail('gh: exit 1', partial('boom').replace('FORBIDDEN', 'INTERNAL')); });
  assert.throws(() => createDoorGithub({ gh: rate.gh }).issue('o/r', 7), (e) => e.status === null && e.failure === 'network-failure');
  const bare = fakeGh(() => { throw fail('gh: exit 1', JSON.stringify({ data: { repository: { issue: node({ body: 'HTTP 404 Not Found' }) } } })); });
  assert.throws(() => createDoorGithub({ gh: bare.gh }).issue('o/r', 7), (e) => e.status === null && e.failure === 'network-failure');
});

test('issue: a GraphQL-failure GithubError message does not carry the issue body', () => {
  const { gh } = fakeGh(() => { throw fail('gh: exit 1', partial('Resource not accessible')); });
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => !e.message.includes('SECRET-BODY') && /Resource not accessible/.test(e.message));
  const bare = fakeGh(() => { throw fail('gh: exit 1', JSON.stringify({ data: { repository: { issue: node({ body: 'SECRET-BODY' }) } } })); });
  assert.throws(() => createDoorGithub({ gh: bare.gh }).issue('o/r', 7), (e) => !e.message.includes('SECRET-BODY'));
});

test('issue: a malformed slug throws before any call', () => {
  const { gh, calls } = fakeGh(() => graphql(node()));
  for (const bad of [null, 'null', 'o/r/x', 'o r/s']) assert.throws(() => createDoorGithub({ gh }).issue(bad, 7), (e) => e.name === 'GithubError');
  assert.strictEqual(calls.length, 0);
});

test('issue: exit 0 with no issue throws a GithubError', () => {
  const { gh } = fakeGh(() => graphql(null));
  assert.throws(() => createDoorGithub({ gh }).issue('o/r', 7), (e) => e.name === 'GithubError' && /without the issue/.test(e.message));
});

test('fileAtMain: absent -> null, file -> { text, sha7 }, directory -> GithubError with null status and failure, ./ path refused before any call', () => {
  const answers = {
    'repos/o/r': 'main\n',
    'repos/o/r/contents/a/gone.md?ref=main': () => { throw fail('gh: Not Found (HTTP 404)'); },
    'repos/o/r/contents/a/here.md?ref=main': JSON.stringify({ type: 'file', encoding: 'base64', content: b64('hello'), sha: 'abcdef0123456789' }),
    'repos/o/r/contents/a/dir?ref=main': JSON.stringify({ type: 'dir' }),
  };
  const { gh, calls } = fakeGh((args) => { const a = answers[args[1]]; return typeof a === 'function' ? a() : a; });
  const client = createDoorGithub({ gh });
  assert.strictEqual(client.fileAtMain('o/r', 'a/gone.md'), null);
  assert.deepStrictEqual(client.fileAtMain('o/r', 'a/here.md'), { text: 'hello', sha7: 'abcdef0' });
  assert.throws(() => client.fileAtMain('o/r', 'a/dir'), (e) => e.name === 'GithubError' && e.status === null && e.failure === null && /is not a file/.test(e.message));
  const before = calls.length;
  for (const bad of ['', './a', 'a/../b', 'a//b', '/a']) assert.throws(() => client.fileAtMain('o/r', bad), (e) => e.name === 'GithubError' && e.status === null && e.failure === null);
  assert.strictEqual(calls.length, before, 'a refused path makes no call');
  for (const bad of ['o/r/x', '../r']) assert.throws(() => client.fileAtMain(bad, 'a.md'), (e) => e.name === 'GithubError' && /is not owner\/name/.test(e.message));
  assert.strictEqual(calls.length, before, 'a malformed slug makes no call');
});

test('fileAtMain: content that is not base64 throws a GithubError; other failures keep their classified status and failure', () => {
  let mode = 'big';
  const { gh } = fakeGh((args) => {
    if (args[1] === 'repos/o/r') return 'main\n';
    if (mode === 'big') return JSON.stringify({ type: 'file', encoding: 'none', content: '', sha: 'abcdef0123' });
    throw fail('gh: API rate limit exceeded');
  });
  const client = createDoorGithub({ gh });
  assert.throws(() => client.fileAtMain('o/r', 'f.md'), (e) => e.name === 'GithubError' && /too large/.test(e.message) && e.status === null && e.failure === null);
  mode = 'limit';
  assert.throws(() => client.fileAtMain('o/r', 'f.md'), (e) => e.name === 'GithubError' && e.failure === 'network-failure');
});

test('fileAtMain: reads the default branch once per slug', () => {
  const { gh, calls } = fakeGh((args) => (args[1] === 'repos/o/r' ? 'main\n' : JSON.stringify({ type: 'file', encoding: 'base64', content: b64('x'), sha: 'abcdef0123' })));
  const client = createDoorGithub({ gh });
  client.fileAtMain('o/r', 'a.md');
  client.fileAtMain('o/r', 'b.md');
  const branchReads = calls.filter((c) => c[1] === 'repos/o/r' && c.includes('.default_branch'));
  assert.strictEqual(branchReads.length, 1);
  assert.deepStrictEqual(branchReads[0], ['api', 'repos/o/r', '-q', '.default_branch']);
});

test('fileSizeAtMain: the contents API size through the session\'s gh, and withFileCache asks once per slug and path', () => {
  const { gh, calls } = fakeGh((args) => (args[1] === 'repos/o/r' ? 'main\n' : JSON.stringify({ type: 'file', size: 10007358, encoding: 'none', content: '' })));
  assert.deepStrictEqual(createDoorGithub({ gh }).fileSizeAtMain('o/r', 'a/big.md'), { size: 10007358 });
  const cached = withFileCache(createDoorGithub({ gh }));
  const before = calls.length;
  assert.deepStrictEqual(cached.fileSizeAtMain('o/r', 'a/big.md'), { size: 10007358 });
  assert.deepStrictEqual(cached.fileSizeAtMain('o/r', 'a/big.md'), { size: 10007358 });
  assert.strictEqual(calls.length - before, 2); // the default branch, then the file: once
  let n = 0;
  const inner = withFileCache({ fileSizeAtMain: () => { n++; return { size: 1 }; } });
  inner.fileSizeAtMain('o/r', 'a'); inner.fileSizeAtMain('o/r', 'a'); inner.fileSizeAtMain('o/r', 'b');
  assert.strictEqual(n, 2);
});

test('withFileCache: one read per path; a throw is not kept', () => {
  let n = 0;
  let broken = true;
  const inner = { other: 1, fileAtMain: (slug, p) => { n++; if (p === 'bad' && broken) throw new Error('boom'); return { text: p }; } };
  const cached = withFileCache(inner);
  assert.strictEqual(cached.other, 1);
  assert.deepStrictEqual(cached.fileAtMain('o/r', 'a'), { text: 'a' });
  assert.strictEqual(cached.fileAtMain('o/r', 'a'), cached.fileAtMain('o/r', 'a'));
  assert.strictEqual(n, 1);
  cached.fileAtMain('o/s', 'a');
  assert.strictEqual(n, 2, 'the slug is part of the key');
  assert.throws(() => cached.fileAtMain('o/r', 'bad'), /boom/);
  broken = false;
  assert.deepStrictEqual(cached.fileAtMain('o/r', 'bad'), { text: 'bad' });
  assert.strictEqual(n, 4, 'the failed read was tried again');
  let nulls = 0;
  const absent = withFileCache({ fileAtMain: () => { nulls++; return null; } });
  absent.fileAtMain('o/r', 'x'); absent.fileAtMain('o/r', 'x');
  assert.strictEqual(nulls, 1, 'an absent file (null) is kept');
});

test('api: a failed call returns the classified failure and never throws', () => {
  const stdoutOnFail = '{"message":"Not Found"}';
  const a = createDoorGithub({ gh: () => { throw fail('gh: Not Found (HTTP 404)', stdoutOnFail); } }).api(['repos/o/r']);
  assert.strictEqual(a.status, 404);
  assert.strictEqual(a.failure, null);
  assert.strictEqual(a.stdout, stdoutOnFail);
  assert.ok(/HTTP 404/.test(a.error));
  const b = createDoorGithub({ gh: () => { throw fail('API rate limit exceeded'); } }).api(['repos/o/r']);
  assert.strictEqual(b.failure, 'network-failure');
  assert.strictEqual(b.status, null);
  assert.strictEqual(b.stdout, null);
  const ok = createDoorGithub({ gh: (args) => { assert.deepStrictEqual(args, ['api', 'repos/o/r']); return 'out'; } }).api(['repos/o/r']);
  assert.deepStrictEqual(ok, { stdout: 'out', failure: null, status: null });
});

test('isEngine and engineMatcher answer false: the session cannot know the engine\'s login', () => {
  const c = createDoorGithub({ gh: () => '' });
  assert.strictEqual(c.isEngine('someone', 'o/r'), false);
  assert.strictEqual(c.engineMatcher('o/r')('someone'), false);
  assert.strictEqual(c.knowsEngine, false);
});

test('door-github.js loads neither admit.js nor child_process', () => {
  const code = [
    "const M = require('module'); let cp = false; const load = M._load;",
    "M._load = function (r) { if (r === 'child_process' || r === 'node:child_process') cp = true; return load.apply(this, arguments); };",
    `require(${JSON.stringify(MODULE)});`,
    'process.stdout.write(JSON.stringify({ cp, loaded: Object.keys(require.cache) }));',
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const { cp, loaded } = JSON.parse(r.stdout);
  assert.strictEqual(cp, false, 'node:child_process was loaded');
  const names = loaded.map((f) => path.relative(LIB, f).split(path.sep).join('/'));
  assert.ok(!names.includes('engine/admit.js'), names.join(', '));
  assert.ok(!names.includes('engine/claim.js') && !names.includes('issues/claim-store.js'), 'claim.js is required on first use, not at load');
});

test('door end to end: readDoorFacts over createDoorGithub gives the engine verdict for an admissible item', () => {
  const card = readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'project-card.yml'));
  const labeled = { id: 1, event: 'labeled', label: { name: 'auto:build' }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-01T10:00:00Z' };
  const seen = [];
  const { gh } = fakeGh((args) => {
    seen.push(args.join(' '));
    const a = args[1];
    if (a === 'graphql') return graphql(node({ labels: { nodes: [{ name: 'ready' }, { name: 'auto:build' }, { name: 'size:low' }] }, body: 'Do it.\n\n### Key Files\n- src/a.js\n' }));
    if (a === 'repos/o/r') return 'main\n';
    if (a === 'repos/o/r/issues/7/events') return JSON.stringify(labeled) + '\n';
    // the door's given-back read (#7017): no engine comment on this item
    if (a === 'repos/o/r/issues/7/comments') return '';
    if (a === 'repos/o/r/collaborators/boss/permission') return JSON.stringify({ permission: 'admin', role_name: 'admin' });
    if (a.startsWith('repos/o/r/contents/.claude-tweaks/project-card.yml')) return JSON.stringify({ type: 'file', encoding: 'base64', content: b64(card), sha: 'cafe0123456' });
    if (a.startsWith('repos/o/r/contents/')) throw fail('gh: Not Found (HTTP 404)'); // the claim and the policy file
    throw new Error('an unexpected call: ' + args.join(' '));
  });
  const proc = shapes.loadProcess();
  const github = withFileCache(createDoorGithub({ gh }));
  const facts = door.readDoorFacts({ github, slug: 'o/r', number: 7, permissions: new Map(), host: 'h', machine: 'm', now: new Date('2026-12-12T10:00:00Z'), process: proc });
  assert.deepStrictEqual(door.verdict(facts, { process: proc }), { verdict: 'engine', route: 'small' }, JSON.stringify(facts));
  assert.ok(seen.some((s) => /project-card\.yml/.test(s)) && seen.some((s) => /policy\.yml/.test(s)));
});
