'use strict';
// The door (#7012): one verdict per item, from facts read on GitHub at the head of main and the caller's release.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const door = require(path.join(LIB, 'engine', 'door'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { verdict, REASONS, REASON_WORDS } = door;

const proc = shapes.loadProcess();
const MATERIAL = shapes.workerSteps(proc).get('build.implement').material;
const RELEASE = { process: proc };
const MARKER = '<!-- engine-base-failed claude-tweaks a0f99e6 main -->';
const base = (o = {}) => ({
  repo: 'acme/widgets', number: 7,
  issue: { state: 'OPEN', labels: ['ready', 'size:low', 'auto:build'], body: 'A body.\n', parent: null, subIssues: 0 },
  claim: 'none', claimDetail: null, granted: true, setAside: false, blockedBy: [],
  card: { screens: [], conventions: [] }, keyFiles: ['src/a.js'], conventionChars: 0,
  setting: { small: false, wider: false }, settingUnread: false, ...o,
});
const issue = (o, rest = {}) => base({ ...rest, issue: { ...base().issue, ...o } });
const MEDIUM = ['ready', 'size:medium', 'auto:build'];
const LONG = 'x'.repeat(MATERIAL.issue + 1);
const SCREEN = { card: { screens: ['src/**'], conventions: [] } };
const OVER = { conventionChars: MATERIAL.convention + 1 };
const said = (v) => (v.verdict === null ? ['outside', v.outside] : [v.verdict, v.reason || v.route]);

const FIXTURES = [
  ['AC1.1', issue({ labels: MEDIUM }), ['session', 'not-small']],
  ['AC1.2', base({ setAside: true }), ['session', 'set-aside']],
  ['AC1.3', issue({ parent: 3 }), ['session', 'part-of-an-order']],
  ['AC1.3', issue({ subIssues: 2 }), ['session', 'part-of-an-order']],
  ['AC1.4', base(SCREEN), ['session', 'screen-path']],
  ['AC1.5', issue({ body: LONG }), ['session', 'body-too-long']],
  ['AC1.6', base(OVER), ['session', 'conventions-too-long']],
  ['AC1.7', base({ blockedBy: ['#5'] }), ['waits', 'blocked']],
  ['AC1.8', base(), ['engine', 'small']],
];

test('AC1.1 AC1.2 AC1.3 AC1.4 AC1.5 AC1.6 AC1.7 AC1.8: with the setting line absent each fixture gets the lane admit gives today', () => {
  for (const [id, facts, want] of FIXTURES) assert.deepStrictEqual(said(verdict(facts, RELEASE)), want, id);
  assert.deepStrictEqual(verdict(base({ blockedBy: ['#5'] }), RELEASE).on, ['#5']);
  assert.strictEqual(verdict(issue({ body: 'x'.repeat(MATERIAL.issue) }), RELEASE).verdict, 'engine', 'exactly the limit is the engine\'s');
});

test('AC3.1: with engine-takes-wider and engine-takes-small on, every fixture keeps its verdict', () => {
  for (const [id, facts, want] of FIXTURES) assert.deepStrictEqual(said(verdict({ ...facts, setting: { small: true, wider: true } }, RELEASE)), want, id);
});

test('AC5.4 AC5.5: settingUnread is only reported: it changes no verdict', () => {
  for (const [id, facts, want] of FIXTURES) assert.deepStrictEqual(said(verdict({ ...facts, settingUnread: true }, RELEASE)), want, id);
});

test('AC5.6: setting.small off does not gate the small route: the engine still takes a small item', () => {
  assert.deepStrictEqual(verdict(base({ setting: { small: false, wider: false } }), RELEASE), { verdict: 'engine', route: 'small' });
});

test('AC2.1 AC2.2 AC2.3: closed, not ready and ungranted are not-in-line; a foreign claim is claimed; neither is one of the three verdicts', () => {
  for (const facts of [issue({ state: 'CLOSED' }), issue({ labels: ['size:low', 'auto:build'] }), base({ granted: false })]) {
    const v = verdict(facts, RELEASE);
    assert.deepStrictEqual([v.verdict, v.outside], [null, 'not-in-line']);
  }
  const c = verdict(base({ claim: 'foreign', claimDetail: 'claimed by run r-1' }), RELEASE);
  assert.deepStrictEqual(c, { verdict: null, outside: 'claimed', text: 'acme/widgets#7 is claimed: claimed by run r-1' });
});

test('AC6.1 AC6.2 AC6.3 AC6.4 AC6.5 AC6.6 AC6.7 AC6.8 AC6.9 AC6.10: of two reasons the earlier in the reading order decides; an own claim falls through', () => {
  const PAIRS = [
    ['AC6.1', issue({ body: LONG }, { claim: 'foreign', claimDetail: 'x' }), ['outside', 'claimed']],
    ['AC6.2', issue({ body: `A body.\n${MARKER}\n` }, { blockedBy: ['#5'] }), ['waits', 'blocked']],
    ['AC6.3', issue({ labels: MEDIUM, body: `A body.\n${MARKER}\n` }), ['session', 'failing-base']],
    ['AC6.4', issue({ labels: MEDIUM }, { setAside: true }), ['session', 'not-small']],
    ['AC6.5', issue({ parent: 3 }, { setAside: true }), ['session', 'set-aside']],
    ['AC6.6', issue({ parent: 3 }, { blockedBy: ['#5'] }), ['waits', 'blocked']],
    ['parent and oversized body', issue({ parent: 3, body: LONG }), ['session', 'part-of-an-order']],
    ['AC6.7', issue({ body: LONG }, { blockedBy: ['#5'] }), ['waits', 'blocked']],
    ['AC6.8', issue({ body: LONG }, SCREEN), ['session', 'body-too-long']],
    ['AC6.9', base({ ...SCREEN, ...OVER }), ['session', 'screen-path']],
    ['AC6.10', issue({ labels: MEDIUM }, { claim: 'own' }), ['session', 'not-small']],
  ];
  for (const [id, facts, want] of PAIRS) assert.deepStrictEqual(said(verdict(facts, RELEASE)), want, id);
});

test('AC7.1 AC7.2: a medium issue whose body ends with the marker is failing-base, with the setting line absent and present; inside a longer line it is not', () => {
  for (const setting of [{ small: false, wider: false }, { small: true, wider: true }]) {
    assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, body: `Base failed.\n\n${MARKER}` }, { setting }), RELEASE)), ['session', 'failing-base']);
    assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, body: `see ${MARKER} here` }, { setting }), RELEASE)), ['session', 'not-small']);
  }
});

test('AC8.1: verdict reads only its arguments: two calls on the same facts are deep-equal and the facts are not changed', () => {
  for (const [, facts] of FIXTURES) {
    const before = structuredClone(facts);
    assert.deepStrictEqual(verdict(facts, RELEASE), verdict(facts, RELEASE));
    assert.deepStrictEqual(facts, before);
  }
});

test('the texts are admit\'s today, and every reason given is in REASONS with words in REASON_WORDS', () => {
  const texts = [
    [issue({ labels: MEDIUM }), 'acme/widgets#7 is not labelled size:low'],
    [issue({ labels: ['size:low', 'auto:build'] }), 'acme/widgets#7 is not labelled ready'],
    [base({ granted: false }), 'acme/widgets#7 has no auto:build grant from an account with admin rights'],
    [base({ setAside: true }), 'acme/widgets#7 is set aside: put it back to have it taken'],
    [issue({ parent: 3 }), 'acme/widgets#7 is a part of order #3'],
    [issue({ subIssues: 2 }), 'acme/widgets#7 is the parent of 2 part(s)'],
    [base({ blockedBy: ['#5', 'other/repo#9'] }), 'acme/widgets#7 is blocked by #5, other/repo#9'],
    [issue({ body: LONG }), `acme/widgets#7 has a body of ${LONG.length} characters; the limit is ${MATERIAL.issue}`],
    [base(SCREEN), 'acme/widgets#7 names src/a.js, a screen path of the project card'],
    [base(OVER), `acme/widgets#7's conventions total ${MATERIAL.convention + 1} characters; the limit is ${MATERIAL.convention}`],
    [issue({ labels: MEDIUM, body: MARKER }), 'acme/widgets#7 carries the engine\'s failing-base marker: it is the session lane\'s whatever its size'],
  ];
  for (const [facts, text] of texts) assert.strictEqual(verdict(facts, RELEASE).text, text);
  for (const [, facts] of FIXTURES) {
    const v = verdict(facts, RELEASE);
    if (v.reason) { assert.ok(REASONS.includes(v.reason), v.reason); assert.strictEqual(typeof REASON_WORDS[v.reason], 'string', v.reason); }
  }
  assert.deepStrictEqual(Object.keys(REASON_WORDS).sort(), [...REASONS].sort(), 'every reason has its words, and nothing else does');
});
