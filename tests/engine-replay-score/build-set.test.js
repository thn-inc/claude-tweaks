'use strict';
const test = require('node:test');
const { TIERS } = require('../../plugin/bin/lib/issues/record-vocabulary');
const assert = require('node:assert/strict');
const { pathRowsOf, testsTouched, closingPull, readPage, candidatesIn, cutoffOf, REPO, QUERY } = require('../../tools/engine-replay-score/build-set');

test('pathRowsOf: screen, protected at any depth, scored, else null', () => {
  const card = { screens: ['app/screens/**'] };
  const one = (f) => pathRowsOf({ files: [f], card });
  assert.deepEqual(one('app/screens/a.js'), { row: 'screen', path: 'app/screens/a.js' });
  for (const f of ['.git', 'x/.git/config', 'docs/.vscode/s.json', '.claude/settings.json']) {
    assert.deepEqual(one(f), { row: 'protected', path: f }, f);
  }
  assert.equal(one('.gitignore'), null);
  assert.equal(one('x.claude/settings.json'), null);
  assert.deepEqual(one('plugin/engine/process.json'), { row: 'scored', path: 'plugin/engine/process.json' });
  assert.deepEqual(one('docs/workers/hooks.md'), { row: 'scored', path: 'docs/workers/hooks.md' });
});

test('pathRowsOf: row order wins over file order', () => {
  const card = { screens: ['app/screens/**', 'x/.git/**'] };
  assert.deepEqual(pathRowsOf({ files: ['x/.git/c'], card }), { row: 'screen', path: 'x/.git/c' });
  assert.deepEqual(pathRowsOf({ files: ['a/.git', 'app/screens/b.js'], card }), { row: 'screen', path: 'app/screens/b.js' });
});

test('testsTouched keeps tests/**/*.test.js only', () => {
  assert.deepEqual(testsTouched(['tests/a.test.js', 'tests/helpers/x.js', 'src/a.test.js']), ['tests/a.test.js']);
});

const CUT = cutoffOf('2026-12-11');
const pull = (number, mergedAt, repo = REPO, oid = 'o' + number) => ({ number, mergedAt, mergeCommit: oid ? { oid } : null, repository: { nameWithOwner: repo } });
const issue = (nodes, extra = {}) => ({ number: 1, title: 'T', body: 'B', updatedAt: 'u', labels: { nodes: [{ name: 'size:medium' }] }, closedByPullRequestsReferences: { nodes }, ...extra });

test('cutoffOf is midnight UTC', () => assert.equal(CUT, '2026-12-11T00:00:00Z'));

test('AC2.1: a pull merged on the cutoff or later is not considered', () => {
  assert.equal(closingPull(issue([pull(5, '2026-12-11T00:00:00Z')]), { slug: REPO, cutoff: CUT }), null);
  assert.equal(closingPull(issue([pull(5, '2026-12-12T00:00:00Z')]), { slug: REPO, cutoff: CUT }), null);
});

test('AC2.2: an issue with no merged pull is not considered', () => {
  assert.equal(closingPull(issue([pull(5, null)]), { slug: REPO, cutoff: CUT }), null);
  assert.equal(closingPull(issue([pull(5, '2026-12-05T00:00:00Z', 'other/repo')]), { slug: REPO, cutoff: CUT }), null);
  assert.equal(closingPull(issue([pull(5, '2026-12-05T00:00:00Z', REPO, null)]), { slug: REPO, cutoff: CUT }), null);
});

test('AC7.1: two merged pulls — the later one before the cutoff', () => {
  const a = pull(5, '2026-12-05T00:00:00Z'), b = pull(6, '2026-12-08T00:00:00Z'), c = pull(7, '2026-12-12T00:00:00Z');
  const want = { number: 6, mergedAt: '2026-12-08T00:00:00Z', oid: 'o6' };
  assert.deepEqual(closingPull(issue([a, b]), { slug: REPO, cutoff: CUT }), want);
  assert.deepEqual(closingPull(issue([a, b, c]), { slug: REPO, cutoff: CUT }), want);
  assert.deepEqual(closingPull(issue([a, b]), { slug: REPO.toUpperCase(), cutoff: CUT }), want);
});

test('candidatesIn keeps size:medium issues with a closing pull', () => {
  const page = { issues: [issue([pull(6, '2026-12-08T00:00:00Z')], { number: 10 }), issue([pull(6, '2026-12-08T00:00:00Z')], { number: 11, labels: { nodes: [{ name: 'size:low' }] } }), issue([], { number: 12 })] };
  const got = candidatesIn(page, { slug: REPO, cutoff: CUT });
  assert.deepEqual(got.map((c) => c.number), [10]);
  assert.deepEqual(got[0].labels, ['size:medium']);
  assert.deepEqual(got[0].pull, { number: 6, mergedAt: '2026-12-08T00:00:00Z', oid: 'o6' });
});

test('readPage passes the cursor and parses pageInfo', () => {
  const calls = [];
  const gh = (args) => { calls.push(args); return JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: true, endCursor: 'c9' }, nodes: [issue([])] } } } }); };
  const p = readPage({ gh, slug: REPO, after: 'c1' });
  assert.deepEqual(calls[0], ['api', 'graphql', '-f', 'query=' + QUERY, '-f', 'owner=thn-inc', '-f', 'name=claude-tweaks', '-f', 'after=c1']);
  assert.equal(p.hasNextPage, true); assert.equal(p.endCursor, 'c9'); assert.equal(p.issues.length, 1);
  readPage({ gh, slug: REPO });
  assert.equal(calls[1].length, 8);
});

test('readPage: a gh throw or bad JSON is "the GitHub read failed:"', () => {
  assert.throws(() => readPage({ gh: () => { throw new Error('boom'); }, slug: REPO }), /^Error: the GitHub read failed: boom/);
  assert.throws(() => readPage({ gh: () => 'not json', slug: REPO }), /^Error: the GitHub read failed:/);
  assert.throws(() => readPage({ gh: () => '{}', slug: REPO }), /^Error: the GitHub read failed:/);
});

test('QUERY filters on the same label candidatesIn keeps', () => {
  assert.ok(QUERY.includes('labels:["size:' + TIERS[1] + '"]'));
});

test('a pull with no repository, or missing node lists, is skipped not thrown', () => {
  const bad = { number: 5, mergedAt: '2026-12-05T00:00:00Z', mergeCommit: { oid: 'x' }, repository: null };
  assert.equal(closingPull(issue([bad]), { slug: REPO, cutoff: CUT }), null);
  assert.equal(closingPull({ closedByPullRequestsReferences: null }, { slug: REPO, cutoff: CUT }), null);
  assert.equal(closingPull({}, { slug: REPO, cutoff: CUT }), null);
  assert.deepEqual(candidatesIn({ issues: [{ number: 1, labels: null }] }, { slug: REPO, cutoff: CUT }), []);
});

test('a GraphQL errors body reports its message and keeps the cause', () => {
  const gh = () => JSON.stringify({ errors: [{ message: 'rate limited' }], data: null });
  assert.throws(() => readPage({ gh, slug: REPO }), (e) => /^the GitHub read failed: rate limited$/.test(e.message) && e.cause instanceof Error);
});
