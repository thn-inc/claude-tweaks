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
const ITEM_FILES = ['base', 'issue.md', 'merged.diff', 'size'];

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

test('a diff.noprefix=true config still yields the merged files', () => {
  const f = fixture();
  f.put('a.txt', '1\n');
  f.commit('one');
  f.put('tests/x.test.js', '2\n');
  const merge = f.commit('two');
  const noprefix = (args) => f.git(['-c', 'diff.noprefix=true', ...args]);
  assert.deepEqual(gitItem({ git: noprefix, oid: merge }).files, ['tests/x.test.js']);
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
  const failingRevParse = (status, message) => (args) => {
    if (args[0] === 'cat-file') return '';
    throw Object.assign(new Error(message), { status });
  };
  assert.equal(gitItem({ git: failingRevParse(1, 'x'), oid: 'abc' }).base, null);
  assert.throws(() => gitItem({ git: failingRevParse(128, 'fatal'), oid: 'abc' }), /^Error: the git read failed: fatal/);
});

// ---- Task 4: buildSet ----
const { buildSet, renderList, ordinal } = require('../../tools/engine-replay-score/build-set');
const { readReplaySet } = require('../../tools/engine-replay-score/replay-set');

const MAIN_CARD = 'card: 1\nengine: on\nmerge-grants-from: 2026-12-05\ntests:\n  affected: npm test\nci:\n  workflow: test.yml\n  job: test\n  starts-on: pull-request\nguarded: []\nscreens:\n  - app/screens/**\n';
const REFUSED = 'tests/sandbox-refused-suites.txt';
const BASE_CARD = CARD('npm test -- --exclude-from ' + REFUSED);
const at = (n) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString().replace('.000', '');
const ok = (n) => ({ n, files: { ['src/x' + n + '.js']: n + '\n', ['tests/x' + n + '.test.js']: n + '\n' } });

// A repository with the card at the root commit, then one squash commit per item (in the order given). item:
// { n, files, before?: fn(f) run (and committed) just before the item, keyFiles?: [] }. Returns issues for the fake gh.
function setRepo(items) {
  const f = fixture();
  f.put('.claude-tweaks/project-card.yml', BASE_CARD);
  f.put(REFUSED, 'x\n'); f.put('tools/run-tests.js', '// --exclude-from\n');
  f.commit('root');
  const issues = [];
  for (const it of items) {
    if (it.before) { it.before(f); f.commit('prep ' + it.n); }
    for (const [p, t] of Object.entries(it.files)) f.put(p, t);
    const oid = f.commit('item ' + it.n);
    if (it.after) { it.after(f); f.commit('after ' + it.n); }
    const kf = (it.keyFiles || Object.keys(it.files)).map((p) => '- `' + p + '`').join('\n');
    issues.push({ number: it.n, title: 'Item ' + it.n, body: 'Body ' + it.n + '\n\n### Key Files\n\n' + kf + '\n', oid, mergedAt: it.mergedAt || at(it.n) });
  }
  return { f, issues };
}

const node = (i) => ({ number: i.number, title: i.title, body: i.body, updatedAt: 'u', labels: { nodes: [{ name: 'size:medium' }] },
  closedByPullRequestsReferences: { nodes: [{ number: 1000 + i.number, mergedAt: i.mergedAt, mergeCommit: { oid: i.oid }, repository: { nameWithOwner: REPO } }] } });

// pages: arrays of issues, served in that order.
function fakeGh(pages, { card = () => MAIN_CARD } = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    if (args[1] === 'graphql') {
      const after = args.find((a) => a.startsWith('after='));
      const k = after ? Number(after.slice(6)) : 0;
      return JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: k + 1 < pages.length, endCursor: String(k + 1) }, nodes: pages[k].map(node) } } } });
    }
    assert.deepEqual(args, ['api', 'repos/' + REPO + '/contents/.claude-tweaks/project-card.yml', '-H', 'Accept: application/vnd.github.raw']);
    return card();
  };
  return { gh, calls };
}

const NOW = () => new Date('2026-12-12T23:30:00Z');
const run = (f, gh, setDir, extra = {}) => buildSet({ setDir, before: '2026-12-11', count: 12, gh, git: f.git, root: f.dir, now: NOW, ...extra });
const listOf = (r) => renderList({ before: '2026-12-11', count: 12, chosen: r.chosen, leftOut: r.leftOut });
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('AC1.1: 20 medium issues — the 12 newest passing are written in merge order, each with issue.md, base, merged.diff and size medium', () => {
  const { f, issues } = setRepo(range(1, 20).map(ok));
  const setDir = scratchDir('build-set-out-');
  const r = run(f, fakeGh([issues]).gh, setDir);
  assert.equal(r.code, 0); assert.equal(r.error, null);
  assert.deepEqual(r.chosen.map((c) => c.number), range(9, 20).reverse());
  assert.deepEqual(r.chosen[0], { number: 20, mergedAt: at(20), pull: 1020, keyFiles: 2, tests: 1, outcome: 'written' });
  assert.deepEqual(fs.readdirSync(setDir).filter((n) => n !== 'rule.json').map(Number).sort((a, b) => a - b), range(9, 20));
  for (const c of r.chosen) {
    const dir = path.join(setDir, String(c.number));
    assert.deepEqual(fs.readdirSync(dir).sort(), ITEM_FILES);
    assert.equal(fs.readFileSync(path.join(dir, 'issue.md'), 'utf8'), '# Item ' + c.number + '\nBody ' + c.number + '\n\n### Key Files\n\n- `src/x' + c.number + '.js`\n- `tests/x' + c.number + '.test.js`\n');
  }
  assert.equal(listOf(r).split('\n')[1], '  #20  merged 2026-12-01 by #1020  key files 2  tests touched 1  written');
});

test('AC3.1: one fixture item per left-out reason is printed with it and the next qualifier takes its place', () => {
  const items = range(1, 12).map(ok);
  items.push({ n: 13, files: ok(13).files, keyFiles: ['app/screens/a.js'] });
  items.push({ n: 14, files: { ...ok(14).files, '.vscode/s.json': '{}' } });
  items.push({ n: 15, files: { ...ok(15).files, 'plugin/engine/process.json': '{}' } });
  items.push({ n: 16, files: { 'src/x16.js': '16' } });
  items.push({ n: 17, files: ok(17).files, before: (f) => fs.rmSync(path.join(f.dir, REFUSED)), after: (f) => f.put(REFUSED, 'x\n') });
  const { f, issues } = setRepo(items);
  const setDir = scratchDir('build-set-out-');
  const r = run(f, fakeGh([issues]).gh, setDir);
  assert.equal(r.code, 0);
  assert.deepEqual(r.chosen.map((c) => c.number), range(1, 12).reverse());
  assert.deepEqual(r.leftOut, [
    { number: 17, why: 'its base cannot run the card\'s test command: ' + REFUSED + ' is missing at the base' },
    { number: 16, why: 'touches no tests' },
    { number: 15, why: 'a scored file: plugin/engine/process.json' },
    { number: 14, why: 'a path no worker may write: .vscode/s.json' },
    { number: 13, why: 'a screen path: app/screens/a.js' },
  ]);
  const lines = listOf(r).split('\n');
  assert.equal(lines[0], "the replay set's medium items, by the rule fixed on 2026-12-11: 12 of 12 found");
  assert.equal(lines[13], 'left out, merged after the 12th item:');
  assert.equal(lines[14], '  #17  its base cannot run the card\'s test command: ' + REFUSED + ' is missing at the base');
  assert.equal(lines[19], 'Keep the set under version control: git -C <replay set> add -A, then git -C <replay set> commit');
  assert.ok(!fs.existsSync(path.join(setDir, '13')));
});

test('AC4.1: readReplaySet reads every written folder with no notRun and mergedFiles equal to the merge\'s changed files', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const setDir = scratchDir('build-set-out-');
  assert.equal(run(f, fakeGh([issues]).gh, setDir).code, 0);
  const { items } = readReplaySet(setDir);
  assert.equal(items.length, 12);
  for (const it of items) {
    assert.equal(it.notRun, undefined);
    const oid = issues.find((i) => i.number === Number(it.name)).oid;
    const want = f.git(['diff', '--name-only', '--no-renames', it.base, oid]).trim().split('\n').sort();
    assert.deepEqual(it.mergedFiles, want);
  }
});

test('AC5.1: each size file holds exactly medium\\n and readReplaySet reads it as medium', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const setDir = scratchDir('build-set-out-');
  run(f, fakeGh([issues]).gh, setDir);
  for (const it of readReplaySet(setDir).items) {
    assert.equal(fs.readFileSync(path.join(setDir, it.name, 'size'), 'utf8'), 'medium\n');
    assert.equal(it.size, 'medium');
  }
});

test('AC9.1: a write failing half way stops the scan: no folder for the failed item or any after it, no .<n>.tmp', () => {
  const { f, issues } = setRepo(range(1, 13).map(ok));
  const setDir = scratchDir('build-set-out-');
  const failing = { ...fs, writeFileSync: (...a) => { if (String(a[0]).endsWith(path.join('.12.tmp', 'merged.diff'))) throw new Error('disk full'); return fs.writeFileSync(...a); } };
  const r = run(f, fakeGh([issues]).gh, setDir, { fs: failing });
  assert.equal(r.code, 1);
  assert.deepEqual(r.leftOut, [{ number: 12, why: 'its folder could not be written: disk full' }]);
  assert.deepEqual(r.chosen.map((c) => c.number), [13]);
  for (const n of range(1, 12)) assert.ok(!fs.existsSync(path.join(setDir, String(n))), String(n));
  assert.ok(!fs.existsSync(path.join(setDir, '.12.tmp')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(setDir, 'rule.json'), 'utf8')).chosen, [13]);
});

test('AC10.1: rule.json names before, count and the chosen numbers', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const setDir = scratchDir('build-set-out-');
  run(f, fakeGh([issues]).gh, setDir);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(setDir, 'rule.json'), 'utf8')), { before: '2026-12-11', count: 12, run: '2026-12-12', chosen: range(1, 12).reverse() });
});

test('AC11.1: 120 issues over two pages, the 12th qualifier on the second page — both pages read, no third read, sorted by merge time across pages, and no git read after the 12th qualifier', () => {
  const { f, issues } = setRepo(range(201, 212).map(ok));
  const old = range(1, 108).map((n) => ({ number: n, title: 'Old', body: 'b', oid: 'f'.repeat(40), mergedAt: at(n - 1000) }));
  const page1 = old.slice(0, 100), page2 = [...old.slice(100), ...issues];
  const { gh, calls } = fakeGh([page1, page2]);
  const oids = [];
  const git = (args) => { if (args[0] === 'cat-file') oids.push(args[2]); return f.git(args); };
  const r = run(f, gh, scratchDir('build-set-out-'), { git });
  assert.equal(r.code, 0);
  assert.deepEqual(r.chosen.map((c) => c.number), range(201, 212).reverse());
  assert.equal(calls.filter((c) => c[1] === 'graphql').length, 2);
  assert.equal(oids.length, 12);
  assert.ok(!oids.includes('f'.repeat(40) + '^{commit}'));
});

test('AC12.1, AC12.2: with only 9 qualifying items the code is 1 and the first line reads ... 9 of 12 found', () => {
  const { f, issues } = setRepo([...range(1, 9).map(ok), { n: 10, files: { 'src/y.js': '1' } }]);
  const r = run(f, fakeGh([issues]).gh, scratchDir('build-set-out-'));
  assert.equal(r.code, 1);
  const lines = listOf(r).split('\n');
  assert.equal(lines[0], "the replay set's medium items, by the rule fixed on 2026-12-11: 9 of 12 found");
  assert.equal(lines[10], 'left out:');
  assert.equal(lines[11], '  #10  touches no tests');
});

test('AC15.1: a second run leaves every existing folder byte-identical and lists it as kept, already in the set', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const setDir = scratchDir('build-set-out-');
  run(f, fakeGh([issues]).gh, setDir);
  const snap = () => range(1, 12).map((n) => ITEM_FILES.map((x) => fs.readFileSync(path.join(setDir, String(n), x), 'utf8')));
  const before = snap();
  fs.writeFileSync(path.join(setDir, '5', 'issue.md'), 'edited by hand\n');
  before[4][1] = 'edited by hand\n';
  const r = run(f, fakeGh([issues]).gh, setDir);
  assert.deepEqual(snap(), before);
  assert.ok(r.chosen.every((c) => c.outcome === 'kept'));
  assert.ok(listOf(r).split('\n')[1].endsWith('tests touched 1  kept, already in the set'));
});

test('a stale .<n>.tmp from an earlier run is removed and the item written', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const setDir = scratchDir('build-set-out-');
  fs.mkdirSync(path.join(setDir, '.12.tmp'));
  fs.writeFileSync(path.join(setDir, '.12.tmp', 'junk'), 'x');
  const r = run(f, fakeGh([issues]).gh, setDir);
  assert.equal(r.chosen[0].outcome, 'written');
  assert.ok(!fs.existsSync(path.join(setDir, '.12.tmp')));
  assert.deepEqual(fs.readdirSync(path.join(setDir, '12')).sort(), ITEM_FILES);
});

test('a failed card read (gh error, 404, unparsable card) is code 1, names the card, and writes nothing', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  for (const [card, msg] of [[() => { throw new Error('boom'); }, 'boom'], [() => { throw new Error('HTTP 404: Not Found'); }, 'HTTP 404: Not Found'], [() => 'junk\n', null]]) {
    const setDir = scratchDir('build-set-out-');
    const { gh, calls } = fakeGh([issues], { card });
    const r = run(f, gh, setDir);
    assert.equal(r.code, 1);
    assert.match(r.error, /^the project card at main could not be read: /);
    if (msg) assert.equal(r.error, 'the project card at main could not be read: ' + msg);
    assert.deepEqual(fs.readdirSync(setDir), []);
    assert.equal(calls.filter((c) => c[1] === 'graphql').length, 0);
  }
});

test('a failed GitHub or git read is code 1 with that error', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const pages = fakeGh([issues]);
  const gh = (args) => { if (args[1] === 'graphql') throw new Error('net'); return pages.gh(args); };
  assert.deepEqual(run(f, gh, scratchDir('build-set-out-')), { code: 1, chosen: [], leftOut: [], error: 'the GitHub read failed: net' });
  const git = () => { throw new Error('bad'); };
  const r = run(f, pages.gh, scratchDir('build-set-out-'), { git });
  assert.equal(r.code, 1); assert.equal(r.error, 'the git read failed: bad');
});

test('a git read failing mid-scan writes no item folder and no rule.json', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  let reads = 0;
  const git = (args) => { if (args[0] === 'cat-file' && ++reads === 3) throw new Error('missing object'); return f.git(args); };
  const setDir = scratchDir('build-set-out-');
  const r = run(f, fakeGh([issues]).gh, setDir, { git });
  assert.equal(r.code, 1); assert.equal(r.error, 'the git read failed: missing object');
  assert.deepEqual(fs.readdirSync(setDir), []);
});

test('a null node inside a pull or label list is skipped', () => {
  const p = pull(6, '2026-12-08T00:00:00Z');
  assert.deepEqual(closingPull(issue([null, p]), { slug: REPO, cutoff: CUT }), { number: 6, mergedAt: '2026-12-08T00:00:00Z', oid: 'o6' });
  const page = { issues: [issue([p], { number: 10, labels: { nodes: [null, { name: 'size:medium' }] } }), null] };
  assert.deepEqual(candidatesIn(page, { slug: REPO, cutoff: CUT }).map((c) => c.number), [10]);
});

test('a parentless merge commit is left out by check 3, not check 2', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const rootOid = f.git(['rev-list', '--max-parents=0', 'HEAD']).trim();
  const all = [...issues, { number: 99, title: 'Root', body: 'b', oid: rootOid, mergedAt: at(99) }];
  const r = run(f, fakeGh([all]).gh, scratchDir('build-set-out-'));
  assert.equal(r.code, 0);
  assert.deepEqual(r.leftOut, [{ number: 99, why: "its base cannot run the card's test command: the merge commit has no parent" }]);
});

test('ordinal: English suffixes', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th', '112th']);
  const list = renderList({ before: '2026-12-11', count: 1, chosen: [{ number: 5, mergedAt: at(5), pull: 1005, keyFiles: 1, tests: 1, outcome: 'written' }], leftOut: [{ number: 6, why: 'touches no tests' }] });
  assert.equal(list.split('\n')[2], 'left out, merged after the 1st item:');
});

test('equal merge times: the higher issue number goes first', () => {
  const { f, issues } = setRepo([{ ...ok(1), mergedAt: at(50) }, { ...ok(2), mergedAt: at(50) }, ok(3)]);
  const r = run(f, fakeGh([issues]).gh, scratchDir('build-set-out-'), { count: 2 });
  assert.deepEqual(r.chosen.map((c) => c.number), [2, 1]);
});

test('a page with a next page but a cursor that does not move is a failed GitHub read', () => {
  const { f, issues } = setRepo(range(1, 3).map(ok));
  const pages = fakeGh([issues]);
  const gh = (args) => (args[1] === 'graphql'
    ? JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: true, endCursor: null }, nodes: issues.map(node) } } } })
    : pages.gh(args));
  const setDir = scratchDir('build-set-out-');
  const r = run(f, gh, setDir);
  assert.equal(r.code, 1);
  assert.equal(r.error, 'the GitHub read failed: a page has a next page but its cursor did not move');
  assert.deepEqual(fs.readdirSync(setDir), []);
});

test('a rerun that no longer chooses a folder in the set is code 1 and writes nothing', () => {
  const { f, issues } = setRepo(range(1, 13).map(ok));
  const setDir = scratchDir('build-set-out-');
  assert.equal(run(f, fakeGh([issues]).gh, setDir).code, 0);
  const rule = fs.readFileSync(path.join(setDir, 'rule.json'), 'utf8');
  const r = run(f, fakeGh([issues.filter((i) => i.number !== 13)]).gh, setDir);
  assert.equal(r.code, 1);
  assert.equal(r.error, "the set holds #13, which this run's rule no longer chooses: the set is frozen once built, so a changed answer means a fresh replay set");
  assert.ok(!fs.existsSync(path.join(setDir, '1')));
  assert.equal(fs.readFileSync(path.join(setDir, 'rule.json'), 'utf8'), rule);
});

test('one issue on two pages is counted once', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const r = run(f, fakeGh([issues, [issues[11]]]).gh, scratchDir('build-set-out-'));
  assert.equal(r.code, 0);
  assert.deepEqual(r.chosen.map((c) => c.number), range(1, 12).reverse());
});

test('a rule.json that cannot be written is code 1', () => {
  const { f, issues } = setRepo(range(1, 12).map(ok));
  const failing = { ...fs, renameSync: (a, b) => { if (String(b).endsWith('rule.json')) throw new Error('read-only'); return fs.renameSync(a, b); } };
  const setDir = scratchDir('build-set-out-');
  const r = run(f, fakeGh([issues]).gh, setDir, { fs: failing });
  assert.equal(r.code, 1);
  assert.equal(r.error, 'rule.json could not be written: read-only');
  assert.ok(!fs.existsSync(path.join(setDir, 'rule.json')));
});

// ---- tools/engine-replay-set.js (Task 5) ----
const { run: cli } = require('../../tools/engine-replay-set');
const { spawnSync } = require('node:child_process');

function cliRun(argv, { f, gh, root, cwd, git, home = '/nonexistent-home' } = {}) {
  const out = []; const err = [];
  const code = cli(argv, { gh: gh || (() => { throw new Error('gh must not be called'); }), git: git || (f ? f.git : () => { throw new Error('git must not be called'); }),
    stdout: (s) => out.push(s), stderr: (s) => err.push(s), root: root || (f ? f.dir : scratchDir('build-set-root-')), now: NOW, cwd: () => cwd || process.cwd(), homeDir: home });
  return { code, out: out.join(''), err: err.join('') };
}
const USAGE_LINE = 'usage: node tools/engine-replay-set.js <the replay set> [--before YYYY-MM-DD] [--count N]\n';

test('AC8.1: --before 2026-12-11T10:00 is exit 2 with the usage line', () => {
  const r = cliRun(['x', '--before', '2026-12-11T10:00']);
  assert.equal(r.code, 2); assert.equal(r.err, USAGE_LINE);
});

test('AC8.2: --count 0, 1.5, x, an unknown flag and a missing path are exit 2', () => {
  for (const argv of [['x', '--count', '0'], ['x', '--count', '1.5'], ['x', '--count', 'x'], ['x', '--bogus'], [], ['--count', '3'], ['x', '--before'], ['x', '--before', '2026-02-31'], ['x', '--before', '2026-13-01'], ['x', '--before', '2026-00-10']]) {
    const r = cliRun(argv);
    assert.equal(r.code, 2, argv.join(' ')); assert.equal(r.err, USAGE_LINE);
  }
});

test('AC13.1: a replay set path inside this checkout is exit 2 and writes nothing', { skip: process.platform === 'win32' && 'needs symlink privilege' }, () => {
  const root = scratchDir('build-set-root-');
  const link = path.join(scratchDir('build-set-link-'), 'into');
  fs.symlinkSync(root, link, 'dir');
  for (const [p, cwd] of [['inside', root], [path.join(root, 'a', 'b'), root], ['.', root], [path.join(link, 'deep'), root], [link, root]]) {
    const r = cliRun([p], { root, cwd });
    assert.equal(r.code, 2, p); assert.match(r.err, /the replay set must be outside this checkout/);
  }
  assert.deepEqual(fs.readdirSync(root), []);
});

test('AC13.2: from a linked worktree, a replay set path inside the main checkout is exit 2', () => {
  const f = fixture();
  f.put('a.txt', 'x\n'); f.commit('c');
  const wt = path.join(scratchDir('build-set-wt-'), 'linked');
  f.git(['worktree', 'add', '-q', '-b', 'linked-x', wt]);
  const git = (args) => execFileSync('git', args, { cwd: wt, encoding: 'utf8', windowsHide: true });
  const r = cliRun([path.join(f.dir, 'set')], { root: wt, cwd: wt, git });
  assert.equal(r.code, 2); assert.match(r.err, /the replay set must be outside this checkout/);
  assert.ok(!fs.existsSync(path.join(f.dir, 'set')));
});

test('AC14.1: nothing printed holds the replay set path, the home folder or the checkout', () => {
  const { f } = setRepo([ok(1)]);
  const setDir = path.join(scratchDir('build-set-out-'), 'set');
  const home = scratchDir('build-set-home-');
  const gh = () => { throw new Error(`gh failed in ${setDir} for ${home} at ${f.dir}`); };
  const r = cliRun([setDir], { f, gh, home });
  assert.equal(r.code, 1);
  const all = r.out + r.err;
  for (const secret of [setDir, home, f.dir]) assert.ok(!all.includes(secret), secret);
  assert.match(r.err, /<replay set>.*~.*<checkout>/);
});

test('another rule in rule.json is exit 2 and writes nothing; the same rule rewrites rule.json and leaves item folders byte-identical', () => {
  const { f, issues } = setRepo(range(1, 3).map(ok));
  const setDir = scratchDir('build-set-out-');
  const first = cliRun([setDir, '--count', '2'], { f, gh: fakeGh([issues]).gh });
  assert.equal(first.code, 0);
  const snap = () => Object.fromEntries(fs.readdirSync(setDir, { recursive: true }).filter((n) => fs.statSync(path.join(setDir, n)).isFile() && n !== 'rule.json').map((n) => [n, fs.readFileSync(path.join(setDir, n), 'utf8')]));
  const before = snap();
  const ruleBefore = fs.readFileSync(path.join(setDir, 'rule.json'), 'utf8');
  const other = cliRun([setDir, '--count', '3'], { f, gh: fakeGh([issues]).gh });
  assert.equal(other.code, 2);
  assert.equal(other.err, 'this set was built by another rule (2026-12-11, 2): a rule change means a fresh replay set\n');
  assert.equal(fs.readFileSync(path.join(setDir, 'rule.json'), 'utf8'), ruleBefore);
  assert.equal(cliRun([setDir, '--before', '2026-12-10', '--count', '2'], { f, gh: fakeGh([issues]).gh }).code, 2);
  const later = () => new Date('2027-01-02T00:00:00Z');
  const out = []; const err = [];
  const code = cli([setDir, '--count', '2'], { gh: fakeGh([issues]).gh, git: f.git, stdout: (s) => out.push(s), stderr: (s) => err.push(s), root: f.dir, now: later, cwd: () => process.cwd(), homeDir: '/nonexistent-home' });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(setDir, 'rule.json'), 'utf8')), { before: '2026-12-11', count: 2, run: '2027-01-02', chosen: [3, 2] });
  assert.deepEqual(snap(), before);
  assert.match(out.join(''), /kept, already in the set/);
});

test('the script entry: --count 0 is exit 2 with the usage line', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'tools', 'engine-replay-set.js'), 'x', '--count', '0'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 2); assert.equal(r.stderr, USAGE_LINE);
});

test('a folder named ..x inside the checkout is inside, not outside', () => {
  const root = scratchDir('build-set-root-');
  const r = cliRun(['..cache'], { root, cwd: root });
  assert.equal(r.code, 2); assert.match(r.err, /the replay set must be outside this checkout/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('AC14.1: stdout and a thrown error are scrubbed too', () => {
  const { f, issues } = setRepo([ok(1)]);
  const setDir = path.join(scratchDir('build-set-out-'), 'set');
  const home = scratchDir('build-set-home-');
  const leak = `in ${setDir} for ${home} at ${f.dir}`;
  const failing = { ...fs, renameSync: (a, b) => { if (!String(b).endsWith('rule.json')) throw new Error(leak); return fs.renameSync(a, b); } };
  const out = []; const err = [];
  const base = { git: f.git, stdout: (s) => out.push(s), stderr: (s) => err.push(s), root: f.dir, now: NOW, cwd: () => process.cwd(), homeDir: home };
  cli([setDir, '--count', '1'], { ...base, gh: fakeGh([issues]).gh, fs: failing });
  for (const secret of [setDir, home, f.dir]) assert.ok(!out.join('').includes(secret), 'stdout ' + secret);
  assert.match(out.join(''), /<replay set>.*~.*<checkout>/);
  const code = cli([setDir, '--count', '1'], { ...base, gh: fakeGh([issues]).gh, now: () => { throw new Error(leak); } });
  assert.equal(code, 1);
  for (const secret of [setDir, home, f.dir]) assert.ok(!err.join('').includes(secret), 'stderr ' + secret);
  assert.match(err.join(''), /<replay set>.*~.*<checkout>/);
});

test('an unreadable or invalid rule.json is exit 1 and writes nothing', () => {
  const setDir = scratchDir('build-set-out-');
  fs.writeFileSync(path.join(setDir, 'rule.json'), '{nope');
  const bad = cliRun([setDir]);
  assert.equal(bad.code, 1); assert.match(bad.err, /rule\.json is not valid JSON/);
  assert.equal(fs.readFileSync(path.join(setDir, 'rule.json'), 'utf8'), '{nope');
  const dirSet = scratchDir('build-set-out-');
  fs.mkdirSync(path.join(dirSet, 'rule.json'));
  const unreadable = cliRun([dirSet]);
  assert.equal(unreadable.code, 1); assert.match(unreadable.err, /rule\.json could not be read/);
  assert.deepEqual(fs.readdirSync(dirSet), ['rule.json']);
});

test('realDeps.git runs git in the checkout and keeps the exit status on a thrown error', () => {
  const { realDeps } = require('../../tools/engine-replay-set');
  const top = realDeps.git(['rev-parse', '--show-toplevel']).trim();
  assert.equal(fs.realpathSync(top), fs.realpathSync(path.join(__dirname, '..', '..')));
  const first = realDeps.git(['rev-list', '--max-parents=0', 'HEAD']).split('\n')[0].trim();
  assert.ok(first);
  assert.throws(() => realDeps.git(['rev-parse', '--verify', '--quiet', first + '^1']), (e) => e.status === 1);
  assert.throws(() => realDeps.git(['rev-parse', '--verify', 'no-such-ref-7007']), (e) => e.status === 128);
});

test('a deps.root override without deps.git runs git in that root', () => {
  const { f, issues } = setRepo([ok(1)]);
  const setDir = path.join(scratchDir('build-set-out-'), 'set');
  const out = []; const err = [];
  const code = cli([setDir, '--count', '1'], { gh: fakeGh([issues]).gh, stdout: (s) => out.push(s), stderr: (s) => err.push(s), root: f.dir, now: NOW, cwd: () => process.cwd(), homeDir: '/nonexistent-home' });
  assert.equal(code, 0, err.join(''));
  assert.deepEqual(fs.readdirSync(setDir).sort(), ['1', 'rule.json']);
});
