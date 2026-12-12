'use strict';
const test = require('node:test');
const { TIERS } = require('../../plugin/bin/lib/issues/record-vocabulary');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scratchDir } = require('../helpers/tmp-dir');
const { initRepo } = require('../helpers/git-fixtures');
const { gitItem, baseCanRun, pathRowsOf, testsTouched, closingPull, readPage, candidatesIn, cutoffOf, REPO, QUERY } = require('../../tools/engine-replay-score/build-set');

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

const CARD = (affected) => `card: 1\nengine: on\nmerge-grants-from: 2026-12-05\ntests:\n${affected === null ? '  baseline: npm test\n' : `  affected: ${affected}\n`}ci:\n  workflow: test.yml\n  job: test\n  starts-on: pull-request\nguarded: []\nscreens: []\n`;
const CMD = 'npm test -- --exclude-from a.txt --exclude-from b.txt';

function fixture() {
  const dir = scratchDir('build-set-git-');
  initRepo(dir, { name: 'T', email: 't@example.com' });
  const git = (args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8', windowsHide: true });
  const put = (p, text) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), text); };
  const commit = (msg) => { git(['add', '-A']); git(['commit', '-q', '-m', msg]); return git(['rev-parse', 'HEAD']).trim(); };
  return { dir, git, put, commit };
}

test('AC6.1: both --exclude-from files present passes; b.txt missing fails naming b.txt', () => {
  const f = fixture();
  f.put('.claude-tweaks/project-card.yml', CARD(CMD));
  f.put('a.txt', 'x\n'); f.put('b.txt', 'x\n'); f.put('tools/run-tests.js', "// --exclude-from\n");
  const good = f.commit('good');
  assert.equal(baseCanRun({ git: f.git, base: good }), null);
  fs.rmSync(path.join(f.dir, 'b.txt'));
  const bad = f.commit('bad');
  assert.equal(baseCanRun({ git: f.git, base: bad }), 'b.txt is missing at the base');
});

test('AC6.2: a card with no tests.affected fails; a missing or unparsable card fails', () => {
  const f = fixture();
  f.put('.claude-tweaks/project-card.yml', CARD(null));
  const c1 = f.commit('no affected');
  assert.equal(baseCanRun({ git: f.git, base: c1 }), 'the project card has no tests.affected at the base');
  f.put('.claude-tweaks/project-card.yml', 'junk\n');
  const c2 = f.commit('junk');
  assert.equal(baseCanRun({ git: f.git, base: c2 }), 'the project card does not parse at the base');
  fs.rmSync(path.join(f.dir, '.claude-tweaks'), { recursive: true });
  f.put('x', '1');
  const c3 = f.commit('no card');
  assert.equal(baseCanRun({ git: f.git, base: c3 }), 'the project card is missing at the base');
});

test('a run-tests.js without --exclude-from fails when the command uses it', () => {
  const f = fixture();
  f.put('.claude-tweaks/project-card.yml', CARD(CMD));
  f.put('a.txt', 'x'); f.put('b.txt', 'x'); f.put('tools/run-tests.js', '// nothing\n');
  assert.equal(baseCanRun({ git: f.git, base: f.commit('c') }), 'tools/run-tests.js has no --exclude-from at the base');
  fs.rmSync(path.join(f.dir, 'tools'), { recursive: true });
  assert.equal(baseCanRun({ git: f.git, base: f.commit('d') }), 'tools/run-tests.js is missing at the base');
});

test('AC6.3: a command with no --exclude-from passes', () => {
  const f = fixture();
  f.put('.claude-tweaks/project-card.yml', CARD('npm test'));
  assert.equal(baseCanRun({ git: f.git, base: f.commit('c') }), null);
});

test("AC7.2: a squash-merged item's base is its only parent", () => {
  const f = fixture();
  f.put('a.txt', '1\n');
  const parent = f.commit('one');
  f.put('tests/x.test.js', '2\n');
  const merge = f.commit('two');
  const r = gitItem({ git: f.git, oid: merge });
  assert.equal(r.base, f.git(['rev-parse', merge + '^']).trim());
  assert.equal(r.base, parent);
  assert.deepEqual(r.files, ['tests/x.test.js']);
  assert.match(r.diff, /^diff --git a\/tests\/x\.test\.js/m);
});

test('the merge commit has no parent', () => {
  const f = fixture();
  f.put('a.txt', '1\n');
  const root = f.commit('root');
  const r = gitItem({ git: f.git, oid: root });
  assert.deepEqual(r, { base: null, diff: null, files: [] });
  assert.equal(baseCanRun({ git: f.git, base: null }), 'the merge commit has no parent');
});

test('a rename lists both names', () => {
  const f = fixture();
  f.put('old.txt', 'same content here\nmore\nlines\n');
  f.commit('one');
  fs.renameSync(path.join(f.dir, 'old.txt'), path.join(f.dir, 'new.txt'));
  const r = gitItem({ git: f.git, oid: f.commit('two') });
  assert.deepEqual(r.files, ['new.txt', 'old.txt']);
});

test('a failed git read throws "the git read failed:"', () => {
  const f = fixture();
  f.put('a.txt', '1');
  f.commit('one');
  assert.throws(() => gitItem({ git: f.git, oid: 'deadbeef'.repeat(5) }), /^Error: the git read failed:/);
});

test('an --exclude-from path that is a directory at the base is missing', () => {
  const f = fixture();
  f.put('.claude-tweaks/project-card.yml', CARD('npm test -- --exclude-from a.txt'));
  f.put('a.txt/inner', 'x');
  assert.equal(baseCanRun({ git: f.git, base: f.commit('c') }), 'a.txt is missing at the base');
});

test('a failed git show of the card throws, not "does not parse"', () => {
  const f = fixture();
  f.put('.claude-tweaks/project-card.yml', CARD('npm test'));
  const base = f.commit('c');
  const git = (args) => { if (args[0] === 'show') throw new Error('boom'); return f.git(args); };
  assert.throws(() => baseCanRun({ git, base }), /^Error: the git read failed: boom/);
});

test('rev-parse failing other than exit 1 throws; exit 1 means no parent', () => {
  const ok = (args) => (args[0] === 'cat-file' ? '' : (() => { throw Object.assign(new Error('x'), { status: 1 }); })());
  assert.equal(gitItem({ git: ok, oid: 'abc' }).base, null);
  const bad = (args) => (args[0] === 'cat-file' ? '' : (() => { throw Object.assign(new Error('fatal'), { status: 128 }); })());
  assert.throws(() => gitItem({ git: bad, oid: 'abc' }), /^Error: the git read failed: fatal/);
});
