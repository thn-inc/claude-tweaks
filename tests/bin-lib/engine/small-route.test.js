'use strict';
// The small route's predicate (#6395): the engine's loop and v6's queue pull read one definition of "small, ready, granted, single".
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { isSmallRoute, SMALL } = require(path.join(LIB, 'engine', 'small-route'));
const loop = require(path.join(LIB, 'engine', 'loop'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const { readText } = require('../../helpers/read-skill');

const FULL = ['size:low', 'ready', 'auto:build'];

test('isSmallRoute: size:low + ready + auto:build single issue is small', () => {
  assert.strictEqual(SMALL, 'size:low');
  assert.strictEqual(isSmallRoute({ labels: FULL, parent: null, subIssues: 0 }), true);
});

test('isSmallRoute: each missing label refuses', () => {
  for (const drop of FULL) {
    assert.strictEqual(isSmallRoute({ labels: FULL.filter((l) => l !== drop), parent: null, subIssues: 0 }), false, `without ${drop}`);
  }
});

test('isSmallRoute: a parent or a sub-issue refuses', () => {
  assert.strictEqual(isSmallRoute({ labels: FULL, parent: 12, subIssues: 0 }), false);
  assert.strictEqual(isSmallRoute({ labels: FULL, parent: null, subIssues: 2 }), false);
});

test('isSmallRoute: absent parent/subIssues fields read as single', () => {
  assert.strictEqual(isSmallRoute({ labels: FULL }), true);
});

test('isSmallRoute: gh label objects are read by name; a missing labels field refuses', () => {
  assert.strictEqual(isSmallRoute({ labels: FULL.map((name) => ({ name })) }), true);
  assert.strictEqual(isSmallRoute({}), false);
  assert.strictEqual(isSmallRoute(null), false);
  assert.strictEqual(isSmallRoute(undefined), false);
});

test('loop candidatesOf takes exactly what isSmallRoute admits, minus claimed', (t) => {
  const repo = 'acme/widgets';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-small-route-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  paths.addRepository(dir, repo);
  const card = readText(path.join(LIB, '..', '..', 'engine', 'examples', 'project-card.yml'));
  const issues = [
    { number: 1, labels: [...FULL], parent: null, subIssues: 0 },
    { number: 2, labels: ['ready', 'auto:build'], parent: null, subIssues: 0 },
    { number: 3, labels: ['size:low', 'auto:build'], parent: null, subIssues: 0 },
    { number: 4, labels: [...FULL, 'bot:in-progress'], parent: null, subIssues: 0 },
    { number: 5, labels: [...FULL], parent: 9, subIssues: 0 },
    { number: 6, labels: [...FULL, 'auto:merge'], parent: null, subIssues: 0 },
    { number: 7, labels: [...FULL], parent: null, subIssues: 3 },
    // the fake api ignores the query's label filter, so only loop.js's own filter can drop this one: it binds loop.js to isSmallRoute
    { number: 8, labels: ['size:low', 'ready'], parent: null, subIssues: 0 },
  ];
  const github = {
    fileAtMain: () => ({ text: card, sha7: 'aaaaaaa' }),
    api: (args, call) => {
      const query = args.find((a) => a.startsWith('query=')).slice('query='.length);
      if (query.includes('timelineItems')) return { stdout: JSON.stringify({ data: { repository: {} } }), failure: null, status: null };
      const nodes = issues.map((i) => ({
        number: i.number, title: `Thing ${i.number}`, labels: { nodes: i.labels.map((name) => ({ name })) },
        parent: i.parent === null ? null : { number: i.parent }, subIssues: { totalCount: i.subIssues },
      }));
      return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }), failure: null, status: null };
    },
  };
  const { items } = loop.listCandidates({ github, dir });
  const expected = issues.filter(isSmallRoute).filter((i) => !i.labels.includes('bot:in-progress')).map((i) => i.number).sort((a, b) => a - b);
  assert.deepStrictEqual(items.map((i) => i.number).sort((a, b) => a - b), expected);
  assert.deepStrictEqual(expected, [1, 6]);
});
