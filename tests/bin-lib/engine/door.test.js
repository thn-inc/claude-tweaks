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

// [id, facts, the verdict with the setting line absent, the verdict with engine-takes-small and engine-takes-wider on]
const FIXTURES = [
  ['AC1.1', issue({ labels: MEDIUM }), ['session', 'not-small'], ['session', 'not-small']],
  ['AC1.2', base({ setAside: true }), ['session', 'set-aside'], ['session', 'set-aside']],
  ['AC1.3', issue({ parent: 3 }), ['session', 'part-of-an-order'], ['engine', 'small']],
  ['AC1.3', issue({ subIssues: 2 }), ['session', 'part-of-an-order'], ['session', 'part-of-an-order']],
  ['AC1.4', base(SCREEN), ['session', 'screen-path'], ['session', 'screen-path']],
  ['AC1.5', issue({ body: LONG }), ['session', 'body-too-long'], ['session', 'body-too-long']],
  ['AC1.6', base(OVER), ['session', 'conventions-too-long'], ['session', 'conventions-too-long']],
  ['AC1.7', base({ blockedBy: ['#5'] }), ['waits', 'blocked'], ['waits', 'part-not-merged']],
  ['AC1.8', base(), ['engine', 'small'], ['engine', 'small']],
];

test('AC1.1 AC1.2 AC1.3 AC1.4 AC1.5 AC1.6 AC1.7 AC1.8: with the setting line absent each fixture gets the lane admit gives today', () => {
  for (const [id, facts, want] of FIXTURES) assert.deepStrictEqual(said(verdict(facts, RELEASE)), want, id);
  assert.deepStrictEqual(verdict(base({ blockedBy: ['#5'] }), RELEASE).on, ['#5']);
  assert.strictEqual(verdict(issue({ body: 'x'.repeat(MATERIAL.issue) }), RELEASE).verdict, 'engine', 'exactly the limit is the engine\'s');
});

test('AC3.1: with engine-takes-wider and engine-takes-small on, every fixture keeps its verdict but a part (it goes on) and a wait (it waits for a part)', () => {
  for (const [id, facts, , wider] of FIXTURES) assert.deepStrictEqual(said(verdict({ ...facts, setting: { small: true, wider: true } }, RELEASE)), wider, id);
});

const WIDER = { setting: { small: true, wider: true } };
test('AC2.1: with the setting line on, a part with no blocking lines and size:low is the engine verdict on the small route', () => {
  assert.deepStrictEqual(verdict(issue({ parent: 3 }, WIDER), RELEASE), { verdict: 'engine', route: 'small' });
});

test('AC2.2: an item that waits is taken by neither lane even when it also carries set-aside (row 4 before row 7)', () => {
  const v = verdict(base({ ...WIDER, setAside: true, blockedBy: ['#5'] }), RELEASE);
  assert.deepStrictEqual([v.verdict, v.reason, v.on], ['waits', 'part-not-merged', ['#5']]);
  assert.strictEqual(v.text, 'acme/widgets#7 waits for #5: a blocking issue is not merged');
});

test('several marks at once: the first in the table order decides, and without the setting line main\'s order is kept', () => {
  const all = (o = {}) => issue({ labels: MEDIUM, body: `A body.\n${MARKER}\n` }, { ...WIDER, ...SCREEN, setAside: true, blockedBy: ['#5'], ...o });
  assert.deepStrictEqual(said(verdict(all(), RELEASE)), ['waits', 'part-not-merged']);
  assert.deepStrictEqual(said(verdict(all({ blockedBy: [] }), RELEASE)), ['session', 'failing-base']);
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM }, { ...WIDER, ...SCREEN, setAside: true }), RELEASE)), ['session', 'set-aside']);
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM }, { ...WIDER, ...SCREEN }), RELEASE)), ['session', 'screen-path']);
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM }, WIDER), RELEASE)), ['session', 'not-small']);
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM }, { ...WIDER, ...OVER }), RELEASE)), ['session', 'conventions-too-long']);
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, body: LONG }, WIDER), RELEASE)), ['session', 'body-too-long']);
  const plain = { setting: { small: false, wider: false } };
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM }, { ...plain, ...SCREEN }), RELEASE)), ['session', 'not-small']);
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, parent: 3 }, { ...plain, setAside: true }), RELEASE)), ['session', 'not-small']);
});

test('with the setting line on, a parent of an order keeps part-of-an-order, also when it has a parent', () => {
  for (const o of [{ subIssues: 2 }, { subIssues: 2, parent: 3 }]) {
    const v = verdict(issue(o, WIDER), RELEASE);
    assert.deepStrictEqual([v.reason, v.text], ['part-of-an-order', 'acme/widgets#7 is the parent of 2 part(s)']);
  }
});

test('with the setting line on, a medium part goes on to the size row', () => {
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, parent: 3 }, WIDER), RELEASE)), ['session', 'not-small']);
});

test('gatherDoor: behind the setting line a blocker waits until merged, and waits carries the entries; without it blockedBy is the closed-state read and waits is []', () => {
  const blockedWorld = () => { const w = withIssue(world(), { body: 'Blocked by #5\n' }); w.issues.set(5, goodIssue({ number: 5, state: 'OPEN' })); return w; };
  const on = { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' };
  const open = door.gatherDoor({ github: serveMergedState(blockedWorld(), { state: 'OPEN' }).github, slug: SLUG, number: 7, host: HOST, now: () => NOW, policy: on });
  assert.deepStrictEqual([open.facts.blockedBy, open.waits], [['#5'], [{ repo: SLUG, number: 5, text: '#5', unreadable: false }]]);
  const done = door.gatherDoor({ github: serveMergedState(blockedWorld(), { state: 'OPEN', prs: [{ number: 9, merged: true, baseRefName: 'main', repository: { nameWithOwner: SLUG } }] }).github, slug: SLUG, number: 7, host: HOST, now: () => NOW, policy: on });
  assert.deepStrictEqual([done.facts.blockedBy, done.waits], [[], []]);
  const off = door.gatherDoor({ github: blockedWorld().github, slug: SLUG, number: 7, host: HOST, now: () => NOW, policy: {} });
  assert.deepStrictEqual([off.facts.blockedBy, off.waits], [['#5'], []]);
});

test('with the setting line on, a part whose blocking reference cannot be read waits part-not-merged, its state unreadable', () => {
  const w = withIssue(world(), { parent: 3, body: 'Blocked by #5\n\n### Key Files\n\n- `src/a.js`\n' }); // the world answers no state for #5: the read fails
  const g = door.gatherDoor({ github: w.github, slug: SLUG, number: 7, host: HOST, now: () => NOW, policy: { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' } });
  assert.deepStrictEqual(g.waits, [{ repo: SLUG, number: 5, text: '#5 (state unreadable)', unreadable: true }]);
  const v = verdict(g.facts, RELEASE);
  assert.deepStrictEqual([v.verdict, v.reason, v.on], ['waits', 'part-not-merged', ['#5 (state unreadable)']]);
  assert.strictEqual(v.text, 'acme/widgets#7 waits for #5 (state unreadable): a blocking issue is not merged');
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
  assert.deepStrictEqual([issue({ state: 'CLOSED' }), issue({ labels: ['size:low', 'auto:build'] }), base({ granted: false })].map((f) => verdict(f, RELEASE).why), ['closed', 'not-ready', 'not-granted']);
  const c = verdict(base({ claim: 'foreign', claimDetail: 'claimed by run r-1' }), RELEASE);
  assert.deepStrictEqual(c, { verdict: null, outside: 'claimed', text: 'acme/widgets#7 is claimed: claimed by run r-1' });
});

test('the failing-base marker decides before set-aside, a part of an order and a body over the limit', () => {
  const f = issue({ labels: MEDIUM, body: `${LONG}\n${MARKER}\n`, parent: 3 }, { setAside: true });
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['session', 'failing-base']);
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

const { spawnSync } = require('node:child_process');
const { world, goodIssue, liveClaim, serveMergedState, NOW, SLUG, HOST, CARD } = require('./door-world');
const { GithubError } = require(path.join(LIB, 'engine', 'claim'));
const POLICY = '.claude-tweaks/policy.yml';
const read = (w, extra = {}) => door.readDoorFacts({ github: w.github, slug: SLUG, number: 7, host: HOST, now: () => NOW, ...extra });
const withIssue = (w, extra) => { w.issues.set(7, goodIssue(extra)); return w; };
const policyFile = (w, text) => { w.files.set(POLICY, { text, sha7: 'abcdef0' }); return w; };
const asideEvent = { id: 20, number: 7, event: 'labeled', label: { name: 'set-aside' }, actor: { login: 'build-admin', type: 'User' }, created_at: '2026-12-04T09:00:00Z' };

test('AC9.1 AC9.2: requiring door.js loads neither admit.js nor node:child_process, and none of the reader\'s GitHub modules', () => {
  const DOOR = path.join(LIB, 'engine', 'door.js');
  const code = [
    "const M = require('module'); let cp = false; const load = M._load;",
    "M._load = function (r) { if (r === 'child_process' || r === 'node:child_process') cp = true; return load.apply(this, arguments); };",
    `require(${JSON.stringify(DOOR)});`,
    "process.stdout.write(JSON.stringify({ cp, loaded: Object.keys(require.cache) }));",
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const { cp, loaded } = JSON.parse(r.stdout);
  assert.strictEqual(cp, false, 'node:child_process was loaded');
  const names = loaded.map((f) => path.relative(LIB, f).split(path.sep).join('/'));
  for (const heavy of ['engine/admit.js', 'engine/claim.js', 'engine/admin-labels.js', 'engine/pulls.js', 'policy-schema.js', 'issues/grouping.js', 'issues/record-dependencies.js']) {
    assert.ok(!names.includes(heavy), `${heavy} was loaded: ${names.join(', ')}`);
  }
  assert.ok(names.includes('engine/door.js') && names.includes('engine/base-failed-marker.js'), names.join(', '));
});

test('AC9.2: the reader\'s modules, once loaded, still never load admit.js', () => {
  const mods = ['engine/door.js', 'engine/claim.js', 'engine/admin-labels.js', 'engine/pulls.js', 'issues/record-dependencies.js', 'issues/cross-repo-refs.js', 'issues/cross-repo-states.js', 'issues/grouping.js', 'policy-schema.js'];
  const code = `for (const m of ${JSON.stringify(mods.map((m) => path.join(LIB, m)))}) require(m); process.stdout.write(JSON.stringify(Object.keys(require.cache)));`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!JSON.parse(r.stdout).some((f) => f.endsWith(path.join('engine', 'admit.js'))), 'no require cycle back to admit.js');
});

test('admit re-exports door\'s keyFilesOf, CARD_PATH and POLICY_PATH: one definition each', () => {
  const admit = require(path.join(LIB, 'engine', 'admit'));
  assert.strictEqual(admit.keyFilesOf, door.keyFilesOf);
  assert.strictEqual(admit.CARD_PATH, door.CARD_PATH);
  assert.strictEqual(admit.POLICY_PATH, door.POLICY_PATH);
});

test('AC8.1: two reads of one GitHub state with the same release give deep-equal facts and verdicts', () => {
  const w = withIssue(world(), { body: 'Blocked by #5\n\n### Key Files\n\n- `src/a.js`\n' });
  w.issues.set(5, goodIssue({ number: 5, state: 'CLOSED' }));
  const a = read(w);
  const b = read(w);
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(verdict(a, RELEASE), verdict(b, RELEASE));
  assert.deepStrictEqual(verdict(a, RELEASE), { verdict: 'engine', route: 'small' });
});

test('AC4.1: engine-takes-wider on with engine-takes-small absent or off reads the wider route off; both on read it on', () => {
  for (const text of ['engine-takes-wider: on\n', 'engine-takes-wider: on\nengine-takes-small: off\n']) {
    assert.deepStrictEqual(read(policyFile(world(), text)).setting, { small: false, wider: false }, text);
  }
  assert.deepStrictEqual(read(policyFile(world(), 'engine-takes-small: on\nengine-takes-wider: on\n')).setting, { small: true, wider: true });
});

test('AC5.1 AC5.2 AC5.3: the setting read by case', () => {
  const absent = read(world());
  assert.deepStrictEqual([absent.setting, absent.settingUnread], [{ small: false, wider: false }, false], 'no policy file (a 404)');
  for (const [what, file] of [['a directory', { dir: true }], ['a failed read', { down: true }], ['text that is not a string', { text: null, sha7: 'abcdef0' }]]) {
    const w = world();
    w.files.set(POLICY, file);
    const f = read(w);
    assert.deepStrictEqual([f.setting.wider, f.settingUnread], [false, true], what);
  }
  const noCred = world();
  const real = noCred.github.fileAtMain;
  noCred.github.fileAtMain = (slug, p) => { if (p === POLICY) { const e = new Error('no credential'); e.name = 'NoCredentialError'; throw e; } return real(slug, p); };
  assert.deepStrictEqual(read(noCred), { ...read(world()), setting: { small: false, wider: false }, settingUnread: true }, 'a NoCredentialError is unread');
  assert.deepStrictEqual(read(policyFile(world(), 'engine-takes-small: On\nengine-takes-wider: on\n')).setting, { small: false, wider: false }, 'On reads as off');
  const crlf = 'engine-takes-small: on\nengine-takes-wider: on\n'.replace(/\n/g, '\r\n');
  assert.deepStrictEqual(read(policyFile(world(), crlf)).setting, { small: true, wider: true }, 'CRLF line ends');
});

test('a handed policy is read instead of the file, and the file is not read', () => {
  const w = policyFile(world(), 'engine-takes-small: off\n');
  const f = read(w, { policy: { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' } });
  assert.deepStrictEqual([f.setting, f.settingUnread], [{ small: true, wider: true }, false]);
  assert.ok(!w.reads.includes(`file ${POLICY}`), w.reads.join(', '));
});

test('AC7.1 AC7.2: read from GitHub, a medium issue ending in the marker is failing-base with and without the setting line; the marker inside a longer line is not', () => {
  const MEDIUM_BODY = (b) => ({ labels: MEDIUM, body: b });
  for (const text of [null, 'engine-takes-small: on\nengine-takes-wider: on\n']) {
    const w = withIssue(world(), MEDIUM_BODY(`A failing base.\n\n${MARKER}`));
    if (text) policyFile(w, text);
    assert.deepStrictEqual(said(verdict(read(w), RELEASE)), ['session', 'failing-base'], String(text));
    const inLine = withIssue(world(), MEDIUM_BODY(`see ${MARKER} here`));
    if (text) policyFile(inLine, text);
    assert.deepStrictEqual(said(verdict(read(inLine), RELEASE)), ['session', 'not-small'], String(text));
  }
});

test('AC6.10 AC2.2: an own claim falls through; a live foreign claim and a blob that does not parse are claimed; a failed claim read throws', () => {
  let w = world();
  w.claims.set(7, liveClaim('2026-11-29T090000-engine-7', HOST));
  assert.deepStrictEqual([read(w).claim, verdict(read(w), RELEASE).verdict], ['own', 'engine']);
  w = world();
  w.claims.set(7, liveClaim());
  const f = read(w);
  assert.deepStrictEqual([f.claim, f.claimDetail], ['foreign', 'claimed by run 2026-11-30T090000-fix-engine-12']);
  w = world();
  w.claims.set(7, '{ cut');
  assert.strictEqual(read(w).claim, 'foreign', 'nobody may break a claim that cannot be read');
  w = withIssue(world(), { labels: MEDIUM });
  w.claims.set(7, 'down');
  assert.throws(() => read(w), (e) => e instanceof GithubError && /claim of acme\/widgets#7/.test(e.message));
});

test('AC2.1: an auto:build put on only by an account without admin rights is not counted: not-in-line', () => {
  const w = world({ events: [{ id: 10, number: 7, event: 'labeled', label: { name: 'auto:build' }, actor: { login: 'drive-by', type: 'User' }, created_at: '2026-12-02T09:00:00Z' }], permissions: { 'drive-by': 'read' } });
  const f = read(w);
  assert.strictEqual(f.granted, false);
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['outside', 'not-in-line']);
});

test('a not-ready or closed issue makes no events or permission read, and its states carry nothing to notice', () => {
  const notReady = world({ events: [asideEvent] });
  notReady.issues.set(7, goodIssue({ labels: ['size:low', 'auto:build'] }));
  const r = door.gatherDoor({ github: notReady.github, slug: SLUG, number: 7, host: HOST, now: () => NOW });
  assert.ok(!notReady.apiCalls.some((a) => /\/events$|\/permission$/.test(a[0])), JSON.stringify(notReady.apiCalls));
  const blocked = world();
  blocked.issues.set(7, goodIssue({ labels: ['size:low', 'auto:build'], body: 'Blocked by #5\n' }));
  const rb = door.gatherDoor({ github: blocked.github, slug: SLUG, number: 7, host: HOST, now: () => NOW });
  assert.deepStrictEqual(blocked.reads, ['issue acme/widgets#7'], 'no blocker state and no policy file is read');
  assert.deepStrictEqual([rb.facts.blockedBy, rb.facts.setting, rb.facts.settingUnread, rb.policyRead], [[], { small: false, wider: false }, false, undefined]);
  assert.deepStrictEqual([r.facts.granted, r.facts.setAside, r.grant.notCounted, r.aside.notCounted], [false, false, [], []]);
  assert.deepStrictEqual(said(verdict(r.facts, RELEASE)), ['outside', 'not-in-line']);
  const closed = world();
  closed.issues.set(7, goodIssue({ state: 'CLOSED' }));
  door.gatherDoor({ github: closed.github, slug: SLUG, number: 7, host: HOST, now: () => NOW });
  assert.ok(!closed.apiCalls.some((a) => /\/events$/.test(a[0])));
});

test('an item an early mark decides reads no card, so a repository with no card still gives its reason', () => {
  const w = world({ events: [asideEvent] });
  w.files.delete('.claude-tweaks/project-card.yml');
  const f = read(w);
  assert.deepStrictEqual([f.card, f.keyFiles, f.conventionChars], [null, null, null]);
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['session', 'set-aside']);
  assert.ok(!w.reads.includes('file .claude-tweaks/project-card.yml'), w.reads.join(', '));
});

test('a card fault for an item past the early marks throws DoorSetupError with admit\'s setup text; a failed read still throws GithubError', () => {
  const missing = world();
  missing.files.delete('.claude-tweaks/project-card.yml');
  assert.throws(() => read(missing), (e) => e instanceof door.DoorSetupError && e.text === 'there is no project card at .claude-tweaks/project-card.yml on the default branch');
  const bad = world();
  bad.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('engine: on', 'engine: maybe'), sha7: '3fa9c02' });
  assert.throws(() => read(bad), (e) => e instanceof door.DoorSetupError && /^the project card is not valid \(/.test(e.text));
  const doc = withIssue(world(), { body: '### Key Files\n\n- `plugin/skills/x/SKILL.md`\n' });
  assert.throws(() => read(doc), (e) => e instanceof door.DoorSetupError && e.text === 'the convention document docs/workers/skill-text.md is not on the default branch');
  doc.files.set('docs/workers/skill-text.md', { down: true });
  assert.throws(() => read(doc), (e) => e instanceof GithubError && e.failure === 'network-failure');
});

test('the card stage reads the card\'s screens and conventions, the key files and the conventions\' length', () => {
  const w = withIssue(world(), { body: '### Key Files\n\n- `plugin/skills/x/SKILL.md`\n' });
  w.files.set('docs/workers/skill-text.md', { text: 'a'.repeat(40), sha7: '1111111' });
  const f = read(w);
  assert.deepStrictEqual([f.keyFiles, f.conventionChars, f.card.screens], [['plugin/skills/x/SKILL.md'], 40, []]);
  assert.deepStrictEqual(f.card.conventions.map((c) => c.read), ['docs/workers/skill-text.md', 'docs/workers/hooks.md']);
});

test('a schema-valid card with no conventions key reads and gives the normal verdict', () => {
  const w = withIssue(world(), { body: '### Key Files\n\n- `plugin/skills/x/SKILL.md`\n' });
  const bare = CARD.replace(/^conventions:.*\n(?:[ \t-].*\n)*/m, '');
  assert.ok(!/^conventions:/m.test(bare) && bare !== CARD, 'the fixture card lost its conventions block');
  w.files.set('.claude-tweaks/project-card.yml', { text: bare, sha7: '3fa9c02' });
  const g = door.gatherDoor({ github: w.github, slug: SLUG, number: 7, host: HOST, now: () => NOW });
  assert.deepStrictEqual([g.facts.card.conventions, g.facts.conventionChars, g.conventions], [[], 0, []]);
  assert.deepStrictEqual(said(verdict(g.facts, RELEASE)), ['engine', 'small']);
});

test('a screen-path item: the reader reads no convention document, and the verdict is still screen-path', () => {
  const w = withIssue(world(), { body: '### Key Files\n\n- `plugin/skills/x/SKILL.md`\n' });
  w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('screens: []', 'screens:\n  - plugin/skills/**'), sha7: '3fa9c02' });
  const g = door.gatherDoor({ github: w.github, slug: SLUG, number: 7, host: HOST, now: () => NOW });
  assert.ok(!w.reads.some((x) => x.startsWith('file docs/workers')), w.reads.join(', '));
  assert.deepStrictEqual([g.facts.conventionChars, g.conventions], [null, []]);
  assert.deepStrictEqual(said(verdict(g.facts, RELEASE)), ['session', 'screen-path']);
});

test('gatherDoor hands back the policy file it read: absent for a handed policy', () => {
  const w = policyFile(world(), 'engine-takes-small: on\n');
  const g = door.gatherDoor({ github: w.github, slug: SLUG, number: 7, host: HOST, now: () => NOW });
  assert.strictEqual(g.policyRead.file.text, 'engine-takes-small: on\n');
  assert.strictEqual(door.gatherDoor({ github: w.github, slug: SLUG, number: 7, host: HOST, now: () => NOW, policy: {} }).policyRead, undefined);
});

test('verdict on facts past every early mark with no card throws: the reader stopped at an early mark', () => {
  const f = base({ card: null, keyFiles: null, conventionChars: null });
  assert.throws(() => verdict(f, RELEASE), (e) => e instanceof TypeError && /the facts hold no card/.test(e.message));
});

test('with no process the reader reads the card for an oversized body (check 8 is skipped for a null release); with a process it reads none', () => {
  const body = 'x'.repeat(MATERIAL.issue + 1);
  const without = withIssue(world(), { body });
  const f = read(without);
  assert.notStrictEqual(f.card, null);
  assert.ok(without.reads.includes('file .claude-tweaks/project-card.yml'), without.reads.join(', '));
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['session', 'body-too-long']);
  const withProc = withIssue(world(), { body });
  const g = read(withProc, { process: proc });
  assert.deepStrictEqual([g.card, g.keyFiles, g.conventionChars], [null, null, null]);
  assert.ok(!withProc.reads.includes('file .claude-tweaks/project-card.yml'), withProc.reads.join(', '));
  assert.deepStrictEqual(said(verdict(g, RELEASE)), ['session', 'body-too-long']);
});

const ENGINE_LOGIN = 'engine-bot';
const EDIT_TEXT = "acme/widgets#7 carries the engine's edit-left: an edit on GitHub is left for the maintainer, who closes the issue once it is made";
const WIDER_LINES = 'engine-takes-small: on\nengine-takes-wider: on\n';
const editLeftRow = (id, event, login, at) => ({ id, number: 7, event, label: { name: 'edit-left' }, actor: { login, type: login === ENGINE_LOGIN ? 'Bot' : 'User' }, created_at: at });
// The issue open, ready, small, granted and carrying edit-left, with the given rows as the label's history and the engine known by its login.
function editLeftWorld(rows) {
  const w = withIssue(world({ events: rows, permissions: { 'build-admin': 'admin', boss: 'admin' } }), { labels: ['ready', 'size:low', 'auto:build', 'edit-left'] });
  w.github.engineMatcher = () => (login) => login === ENGINE_LOGIN;
  return w;
}

test('AC8.1: an open, ready, granted issue whose edit-left the engine put on waits with reason edit-left, with the setting line on and absent', () => {
  for (const setting of [{ small: false, wider: false }, { small: true, wider: true }]) {
    assert.deepStrictEqual(verdict(base({ editLeft: true, setting }), RELEASE), { verdict: 'waits', reason: 'edit-left', text: EDIT_TEXT });
  }
});

test('AC9.1: edit-left and an open blocker wait with reason edit-left (mark 3 before mark 4); a claim and the not-in-line marks still come first', () => {
  assert.deepStrictEqual(said(verdict(base({ editLeft: true, blockedBy: ['#5'] }), RELEASE)), ['waits', 'edit-left']);
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, body: `A body.\n${MARKER}\n` }, { editLeft: true }), RELEASE)), ['waits', 'edit-left']);
  assert.deepStrictEqual(said(verdict(base({ editLeft: true, claim: 'foreign', claimDetail: 'x' }), RELEASE)), ['outside', 'claimed']);
  for (const f of [issue({ state: 'CLOSED' }, { editLeft: true }), issue({ labels: ['size:low', 'auto:build'] }, { editLeft: true }), base({ granted: false, editLeft: true })]) {
    assert.deepStrictEqual(said(verdict(f, RELEASE)), ['outside', 'not-in-line']);
  }
});

test('AC8.1: read from GitHub, an edit-left the engine put on waits, with the setting line on and with it absent (removed after the label was put on)', () => {
  for (const text of [WIDER_LINES, null]) {
    const w = editLeftWorld([editLeftRow(20, 'labeled', ENGINE_LOGIN, '2026-12-10T09:00:00Z')]);
    if (text) policyFile(w, text);
    const f = read(w);
    assert.strictEqual(f.editLeft, true, String(text));
    assert.deepStrictEqual(said(verdict(f, RELEASE)), ['waits', 'edit-left'], String(text));
  }
});

test('AC8.2: an edit-left put on by another login, an admin included, is no match: the verdict is the one without it', () => {
  const f = read(editLeftWorld([editLeftRow(20, 'labeled', 'boss', '2026-12-10T09:00:00Z')]));
  assert.strictEqual(f.editLeft, false);
  assert.deepStrictEqual(verdict(f, RELEASE), { verdict: 'engine', route: 'small' });
});

test('AC5.1: an edit-left the engine put on, a person then took off and put back, does not wait on mark 3', () => {
  const f = read(editLeftWorld([
    editLeftRow(20, 'labeled', ENGINE_LOGIN, '2026-12-10T09:00:00Z'),
    editLeftRow(21, 'unlabeled', 'boss', '2026-12-11T09:00:00Z'),
    editLeftRow(22, 'labeled', 'boss', '2026-12-12T09:00:00Z'),
  ]));
  assert.strictEqual(f.editLeft, false);
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['engine', 'small']);
});

test('AC5.2: with no label events readable the reader throws GithubError', () => {
  const w = editLeftWorld([editLeftRow(20, 'labeled', ENGINE_LOGIN, '2026-12-10T09:00:00Z')]);
  const api = w.github.api;
  w.github.api = (args, call) => (/\/issues\/7\/events$/.test(args[0]) ? { stdout: null, failure: 'network-failure', status: null } : api(args, call));
  assert.throws(() => read(w), (e) => e instanceof GithubError && /events of acme\/widgets#7/.test(e.message));
});

test('a closed issue carrying edit-left reads no events and is not in line: mark 2 decides before mark 3', () => {
  const w = editLeftWorld([editLeftRow(20, 'labeled', ENGINE_LOGIN, '2026-12-10T09:00:00Z')]);
  w.issues.set(7, goodIssue({ state: 'CLOSED', labels: ['ready', 'size:low', 'auto:build', 'edit-left'] }));
  const f = read(w);
  assert.strictEqual(f.editLeft, false);
  assert.ok(!w.apiCalls.some((a) => /\/events$/.test(a[0])), JSON.stringify(w.apiCalls));
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['outside', 'not-in-line']);
});

// Mark 6 (#7017): the engine's own give-back comment, read from the issue's comments only when marks 1 to 5 did not decide.
const GB = (need = 'network', name = 'widgets', n = 7) => `<!-- engine-given-back ${name}#${n} ${need} -->`;
const note = (w, body, o = {}) => { w.comments.push({ number: 7, id: 100 + w.comments.length, login: 'engine-bot', body: `The engine gives this item back.\n\n${body}`, ...o }); return w; };
const seen = (w, text = null) => { if (text) policyFile(w, text); return said(verdict(read(w), RELEASE)); };

test('AC6.1: a given-back comment of the engine is the session lane\'s, with the setting line on and with it absent', () => {
  assert.deepStrictEqual(seen(note(world(), GB())), ['session', 'given-back']);
  assert.deepStrictEqual(seen(note(world(), GB()), 'engine-takes-small: on\nengine-takes-wider: on\n'), ['session', 'given-back']);
  const f = read(note(world(), GB()));
  assert.deepStrictEqual([f.givenBack.id, verdict(f, RELEASE).text], [100, "acme/widgets#7 was given back by the engine: it is the session lane's while that comment stands"]);
});

test('gatherDoor hands back the events it read, and null for an issue not in line', () => {
  const args = (w) => ({ github: w.github, slug: SLUG, number: 7, host: HOST, now: () => NOW });
  const eventReads = (w) => { const calls = []; const api = w.github.api; w.github.api = (a, c) => { calls.push(a[0]); return api(a, c); }; return () => calls.filter((p) => /\/issues\/7\/events$/.test(p)).length; };
  const w = world({ events: [asideEvent] });
  const count = eventReads(w);
  const out = door.gatherDoor(args(w));
  assert.ok(Array.isArray(out.events));
  assert.deepStrictEqual(out.events.map((e) => [e.event, e.label, e.createdAt]), [['labeled', 'auto:build', '2026-12-01T09:00:00Z'], ['labeled', 'set-aside', '2026-12-04T09:00:00Z']]);
  assert.strictEqual(count(), 1);
  const idle = withIssue(world(), { labels: ['size:low'] });
  const idleCount = eventReads(idle);
  assert.strictEqual(door.gatherDoor(args(idle)).events, null);
  assert.strictEqual(idleCount(), 0);
});

test('a given-back comment carries its posting time', () => {
  assert.strictEqual(read(note(world(), GB())).givenBack.at, '2026-12-05T09:00:00Z');
});

test('AC6.2: the same marker by another login is no match', () => {
  const w = note(world(), GB(), { login: 'a-person' });
  assert.strictEqual(read(w).givenBack, null);
  assert.deepStrictEqual(said(verdict(read(w), RELEASE)), ['engine', 'small']);
});

test('AC6.3: after the comment is deleted the verdict is what the other marks give', () => {
  const w = note(world(), GB());
  assert.deepStrictEqual(seen(w), ['session', 'given-back']);
  w.comments.length = 0;
  assert.deepStrictEqual(seen(w), ['engine', 'small']);
});

test('AC5.1: the marker with trailing spaces matches', () => {
  assert.deepStrictEqual(seen(note(world(), `${GB()}   \n\n`)), ['session', 'given-back']);
});

test('AC5.2: the marker followed by a further line does not match', () => {
  assert.strictEqual(read(note(world(), `${GB()}\nand more`)).givenBack, null);
});

test('AC5.3: another issue number or another repository does not match', () => {
  assert.strictEqual(read(note(world(), GB('network', 'widgets', 8))).givenBack, null);
  assert.strictEqual(read(note(world(), GB('network', 'gadgets', 7))).givenBack, null);
  assert.strictEqual(read(note(world(), GB('nonsense'))).givenBack, null);
});

test('AC5.4: two engine comments with the marker match once, the newest kept', () => {
  const w = note(note(world(), GB('network'), { id: 300 }), GB('tool'), { id: 200 });
  const f = read(w);
  assert.deepStrictEqual([f.givenBack.id, verdict(f, RELEASE).reason], [300, 'given-back']);
});

test('mark 5 before mark 6: an issue with the failing-base body marker and a given-back comment is failing-base', () => {
  const w = note(withIssue(world(), { body: `A body.\n${MARKER}\n` }), GB());
  assert.deepStrictEqual(seen(w), ['session', 'failing-base']);
});

test('AC7.1: the marker comment and a set-aside give given-back (mark 6 before mark 7)', () => {
  const w = note(world({ events: [asideEvent] }), GB());
  assert.deepStrictEqual(seen(w), ['session', 'given-back']);
  const medium = note(withIssue(world(), { labels: MEDIUM }), GB());
  assert.deepStrictEqual(seen(medium), ['session', 'given-back']);
});

test('AC7.2 AC10.1: an open blocker and the marker comment wait (mark 4 before mark 6), and no comments are read', () => {
  const w = note(withIssue(world(), { body: 'Blocked by #5\n\n### Key Files\n\n- `src/a.js`\n' }), GB());
  w.issues.set(5, goodIssue({ number: 5 }));
  const f = read(w);
  assert.deepStrictEqual([said(verdict(f, RELEASE)), f.givenBack], [['waits', 'blocked'], null]);
  assert.deepStrictEqual(w.commentReads, []);
  const clear = world();
  read(clear);
  assert.deepStrictEqual(clear.commentReads, [7], 'an item the first marks leave undecided has its comments read once');
});

test('a failed comments read throws GithubError', () => {
  const w = world();
  w.commentsDown = true;
  assert.throws(() => read(w), (e) => e instanceof GithubError && /comments of acme\/widgets#7/.test(e.message));
});

test('gatherDoor everything: true reads the card for a not-small item, which the early mark otherwise stops before', () => {
  const medium = () => withIssue(world(), { labels: MEDIUM });
  const without = door.gatherDoor({ github: medium().github, slug: SLUG, number: 7, host: HOST, now: () => NOW, process: proc });
  assert.deepStrictEqual([without.card, without.facts.keyFiles], [null, null]);
  const all = door.gatherDoor({ github: medium().github, slug: SLUG, number: 7, host: HOST, now: () => NOW, process: proc, everything: true });
  assert.notStrictEqual(all.card, null);
  assert.deepStrictEqual(all.facts.keyFiles, ['src/a.js']);
  const closed = withIssue(world(), { state: 'CLOSED' });
  assert.deepStrictEqual(door.gatherDoor({ github: closed.github, slug: SLUG, number: 7, host: HOST, now: () => NOW, process: proc, everything: true }).facts.keyFiles, ['src/a.js'], 'a closed item too');
});
