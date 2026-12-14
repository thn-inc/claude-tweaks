'use strict';
// The engine's admit step (#6384): each condition isolated on a fully admissible item with exactly one thing changed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { admit, recordRefusal, plannedFields, plannedEvent, POLICY_PATH } = require(path.join(LIB, 'engine', 'admit'));
const { GithubError } = require(path.join(LIB, 'engine', 'claim'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const events = require(path.join(LIB, 'engine', 'events'));
const { resolve } = require(path.join(LIB, 'model-profiles', 'profiles'));
const { LABELS, TIERS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const SMALL = `size:${TIERS[0]}`; // the record's own vocabulary: size:low is the small one

const proc = shapes.loadProcess();
const MATERIAL = shapes.workerSteps(proc).get('build.implement').material;
const { loadRelease } = require(path.join(LIB, 'engine', 'release'));
const { world, goodIssue, liveClaim, serveMergedState, tinyIssueLimit, NOW, SLUG, HOST, CARD, ACCOUNT } = require('./door-world');
// admit, and what its caller does with a refusal.
const run = (w, extra = {}) => {
  const r = admit({ github: w.github, slug: SLUG, number: 7, host: HOST, dir: w.dir, process: proc, account: ACCOUNT, now: () => NOW, policy: {}, named: true, ...extra });
  if (r.refused) recordRefusal({ dir: w.dir, event: r.event, now: () => NOW, account: ACCOUNT.name });
  return r;
};
const withIssue = (w, extra) => { w.issues.set(7, goodIssue(extra)); return w; };
const eventLines = (w) => { try { return readText(path.join(w.dir, 'events.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const refusedOf = (r) => [r.ok, r.refused];

test('a fully admissible item is admitted with its plan, and nothing is written', () => {
  const w = world();
  const r = run(w);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(Object.keys(r.plan), ['process', 'route', 'stations', 'card', 'projectCard', 'models', 'issue', 'order', 'keyFiles', 'conventions', 'mode', 'wider']);
  assert.strictEqual(r.plan.process, 'build-an-item@1');
  assert.strictEqual(r.plan.route, 'small');
  assert.deepStrictEqual(r.plan.stations, proc.routes.small);
  assert.deepStrictEqual(r.plan.keyFiles, ['src/a.js']);
  assert.deepStrictEqual(r.plan.issue, { title: 'Do a thing', body: goodIssue().body });
  assert.strictEqual(r.plan.mode, 'named');
  assert.strictEqual(run(world(), { named: false }).plan.mode, 'loop');
  assert.deepStrictEqual(eventLines(w), []);
  assert.deepStrictEqual(w.apiCalls.filter((a) => /\/(labels|comments)|--method/.test(a.join(' '))), []); // no claim, no label
});

test('plan round-trips through writeAdmit and readAdmit', () => {
  const w = world();
  const { plan } = run(w);
  const item = checkpoint.itemDir(w.dir, 'widgets', 7);
  fs.mkdirSync(item, { recursive: true });
  checkpoint.writeAdmit(item, plan);
  assert.deepStrictEqual(checkpoint.readAdmit(item), plan);
});

test('a condition that is not met refuses with its reason and writes one event that validates', () => {
  const cases = [
    ['not-small', { labels: ['ready', 'auto:build', 'size:medium'] }],
    ['not-small', { labels: ['ready', 'auto:build', 'size:small'] }], // not a size of this vocabulary
    ['not-small', { labels: ['ready', 'auto:build'] }],
    ['not-ready', { labels: [SMALL, 'auto:build'] }],
    ['not-granted', { labels: ['ready', SMALL] }],
    ['part-of-an-order', { parent: 3 }],
    ['part-of-an-order', { subIssues: 2 }],
  ];
  for (const [reason, extra] of cases) {
    const w = withIssue(world(), extra);
    const r = run(w);
    assert.deepStrictEqual(refusedOf(r), [false, reason], JSON.stringify(extra));
    assert.ok(r.text.includes('acme/widgets#7'), r.text);
    const ev = eventLines(w);
    assert.strictEqual(ev.length, 1);
    assert.deepStrictEqual([ev[0].kind, ev[0].repo, ev[0].item, ev[0].reason, ev[0].account], ['refused', SLUG, 7, reason, 'primary']);
    assert.deepStrictEqual(shapes.validateEvent(ev[0]), { ok: true, errors: [] });
  }
});

test('a label that refuses reads no file and writes nothing, and a repeat of a refusal writes no second event', () => {
  const w = withIssue(world(), { labels: ['ready', 'size:medium', 'auto:build'] });
  run(w); run(w); run(w);
  assert.deepStrictEqual(w.reads, ['issue acme/widgets#7', 'issue acme/widgets#7', 'issue acme/widgets#7']);
  // the door reads the claim, then the labels' events and the labeler's permission: those three reads per run and nothing else (no file, no write)
  const perRun = [['repos/acme/widgets/contents/claims/issue-7.json?ref=claims-registry', '-q', '{content: (.content | @base64d), sha: .sha}'], ['repos/acme/widgets/issues/7/events', '--paginate', '-q', '.[]'], ['repos/acme/widgets/collaborators/build-admin/permission']];
  assert.deepStrictEqual(w.apiCalls, [...perRun, ...perRun, ...perRun]);
  assert.strictEqual(eventLines(w).length, 1);
  // another reason is its own event; an unreadable line in the log does not hide the earlier one
  fs.appendFileSync(path.join(w.dir, 'events.jsonl'), '{ cut off\n');
  run(w);
  assert.strictEqual(readText(path.join(w.dir, 'events.jsonl')).split('\n').filter((l) => l.includes('"refused"')).length, 1);
  w.issues.set(7, goodIssue({ labels: ['ready', SMALL] }));
  assert.strictEqual(run(w).refused, 'not-granted');
  assert.strictEqual(readText(path.join(w.dir, 'events.jsonl')).split('\n').filter((l) => l.includes('"refused"')).length, 2);
});

test('#7015: admit hands the door the release it is given', () => {
  const r = run(withIssue(world(), { body: 'x'.repeat(11) }), { release: loadRelease({ process: tinyIssueLimit }) });
  assert.strictEqual(r.refused, 'body-too-long');
  assert.strictEqual(run(withIssue(world(), { body: 'x'.repeat(11) })).ok, true, 'control: the shipped limit lets the same body through');
});

test('body-too-long names the limit from the process data and the size', () => {
  const body = 'x'.repeat(MATERIAL.issue + 1);
  const r = run(withIssue(world(), { body }));
  assert.deepStrictEqual(refusedOf(r), [false, 'body-too-long']);
  assert.ok(r.text.includes(String(MATERIAL.issue)) && r.text.includes(String(MATERIAL.issue + 1)), r.text);
  assert.strictEqual(run(withIssue(world(), { body: 'x'.repeat(MATERIAL.issue) })).ok, true); // exactly the limit passes
});

test('blocked: each of the three Blocked by forms, a native blocker, and a state that cannot be read', () => {
  const body = (line) => `${line}\n\n### Key Files\n\n- \`src/a.js\`\n`;
  const blocked = (w) => { const r = run(w); return [r.refused, r.text]; };
  let w = withIssue(world(), { body: body('Blocked by #5') });
  w.issues.set(5, goodIssue({ number: 5, state: 'OPEN' }));
  assert.deepStrictEqual(blocked(w)[0], 'blocked');
  assert.match(blocked(w)[1], /#5/);
  w = withIssue(world(), { body: body('Blocked by other/repo#9') });
  w.states.set('other/repo#9', 'open');
  assert.match(blocked(w)[1], /other\/repo#9/);
  w = withIssue(world(), { body: body('Blocked by: the second half (left for other/repo)') });
  assert.match(blocked(w)[1], /the second half \(left for other\/repo\)/);
  w = withIssue(world(), { blockedBy: { totalCount: 1, nodes: [{ number: 4, state: 'OPEN', repository: { nameWithOwner: SLUG } }] } });
  assert.match(blocked(w)[1], /#4/);
  w = withIssue(world(), { blockedBy: { totalCount: 1, nodes: [{ number: 4, state: 'OPEN', repository: { nameWithOwner: 'other/repo' } }] } });
  assert.match(blocked(w)[1], /other\/repo#4/);
  // unreadable: a foreign state the read could not answer, a local blocker that cannot be read, a partial native list
  w = withIssue(world(), { body: body('Blocked by other/repo#9') });
  assert.match(blocked(w)[1], /other\/repo#9 \(state unreadable\)/);
  w = withIssue(world(), { body: body('Blocked by #5') });
  assert.match(blocked(w)[1], /#5/);
  w = withIssue(world(), { blockedBy: { totalCount: 3, nodes: [] } });
  assert.match(blocked(w)[1], /native blockers \(state unreadable\)/);
  // closed blockers release the item
  w = withIssue(world(), { body: body('Blocked by #5\nBlocked by other/repo#9'), blockedBy: { totalCount: 1, nodes: [{ number: 4, state: 'CLOSED', repository: { nameWithOwner: SLUG } }] } });
  w.issues.set(5, goodIssue({ number: 5, state: 'CLOSED' }));
  w.states.set('other/repo#9', 'closed');
  assert.strictEqual(run(w).ok, true);
  assert.deepStrictEqual(w.apiCalls.filter((a) => a[0] === 'graphql' && a.includes('name=repo') && a.includes('number=9')).length, 1);
});

test('screen-path: a key file under a card screens glob', () => {
  const w = world();
  w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('screens: []', 'screens:\n  - src/**'), sha7: '3fa9c02' });
  const r = run(w);
  assert.deepStrictEqual(refusedOf(r), [false, 'screen-path']);
  assert.ok(r.text.includes('src/a.js'), r.text);
  const ok = world();
  ok.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('screens: []', 'screens:\n  - ui/**'), sha7: '3fa9c02' });
  assert.strictEqual(run(ok).ok, true);
  const dotted = withIssue(world(), { body: '### Key Files\n\n- `./src/../src/a.js`\n' }); // matched in canonical form
  dotted.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('screens: []', 'screens:\n  - src/**'), sha7: '3fa9c02' });
  assert.strictEqual(run(dotted).refused, 'screen-path');
});

test('conventions: matching documents are read from main; their total over the limit refuses', () => {
  const body = '### Key Files\n\n- `plugin/skills/x/SKILL.md`\n- `plugin/bin/lib/hooks/h.js`\n';
  const half = Math.floor(MATERIAL.convention / 2);
  const w = withIssue(world(), { body });
  w.files.set('docs/workers/skill-text.md', { text: 'a'.repeat(half), sha7: '1111111' });
  w.files.set('docs/workers/hooks.md', { text: 'b'.repeat(half), sha7: '2222222' });
  const r = run(w);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.plan.conventions.map((c) => [c.read, c.text.length]), [['docs/workers/skill-text.md', half], ['docs/workers/hooks.md', half]]);
  w.files.set('docs/workers/hooks.md', { text: 'b'.repeat(half + 2), sha7: '2222222' });
  const over = run(w);
  assert.deepStrictEqual(refusedOf(over), [false, 'conventions-too-long']);
  assert.ok(over.text.includes(String(MATERIAL.convention)) && over.text.includes(String(2 * half + 2)), over.text);
  // a document the card names but main lacks is the repository's setup, not a refusal
  w.files.delete('docs/workers/hooks.md');
  assert.deepStrictEqual([run(w).ok, run(w).waiting], [false, 'setup']);
});

test('claimed: a live foreign claim refuses; an own claim and no claim go on; a claim blob that does not parse refuses; a failed read is a GithubError', () => {
  let w = world();
  w.claims.set(7, liveClaim());
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'claimed']);
  assert.strictEqual(eventLines(w).length, 1);
  w = world();
  w.claims.set(7, liveClaim('2026-11-29T090000-engine-7', HOST));
  assert.strictEqual(run(w).ok, true);
  assert.strictEqual(run(world()).ok, true);
  w = world();
  w.claims.set(7, '{ cut');
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'claimed'], 'nobody may break a claim that cannot be read');
  assert.strictEqual(eventLines(w).length, 1);
  w = world();
  w.claims.set(7, 'down');
  assert.throws(() => run(w), (e) => e instanceof GithubError && /claim of acme\/widgets#7/.test(e.message));
  assert.deepStrictEqual(eventLines(w), []);
});

test('an issue that is closed, missing or a pull request is gone: no event, no claim; any other GithubError propagates', () => {
  let w = withIssue(world(), { state: 'CLOSED' });
  assert.deepStrictEqual([run(w).ok, run(w).gone], [false, true]);
  w = world();
  w.issues.delete(7);
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.gone, typeof r.text], [false, true, 'string']);
  assert.deepStrictEqual(eventLines(w), []);
  w = world();
  w.issues.set(7, new GithubError('issue', 'HTTP 502', { failure: 'network-failure' }));
  assert.throws(() => run(w), GithubError);
});

test('AC13.3: admit on an engine-settings issue is gone, with its text, and writes no refused event', () => {
  const w = withIssue(world(), { labels: [LABELS.READY, SMALL, LABELS.AUTO_BUILD, LABELS.ENGINE_SETTINGS] });
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.gone, r.text], [false, true, `${SLUG}#7 is the Engine settings issue, never an item`]);
  assert.deepStrictEqual(eventLines(w), []);
});

function seedItem(w, number, patch = {}, repo = SLUG) {
  const example = JSON.parse(fs.readFileSync(path.join(ENGINE, 'examples', 'checkpoint.json'), 'utf8'));
  const item = checkpoint.itemDir(w.dir, repo.split('/')[1], number);
  fs.mkdirSync(item, { recursive: true });
  checkpoint.writeCheckpoint(item, { ...example, item: `${repo}#${number}`, ...patch }, NOW);
}
const heldQ = { reason: 'gap', text: 'a question', question: 'which?' };

test('questions: five held checkpoints in the repository wait; four do not; another repository does not count', () => {
  const w = world();
  for (let n = 100; n < 104; n++) seedItem(w, n, { held: heldQ, tested: true });
  assert.strictEqual(run(w).ok, true);
  seedItem(w, 7, { held: heldQ, tested: true }); // the item's own held checkpoint is not another question
  assert.strictEqual(run(w).ok, true);
  seedItem(w, 104, { held: heldQ, tested: true });
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'questions']);
  assert.match(r.text, /5 questions/);
  assert.deepStrictEqual(eventLines(w), []); // admit writes no waiting event
  const other = world();
  for (let n = 100; n < 105; n++) seedItem(other, n, { held: heldQ }, 'acme/gadgets');
  assert.strictEqual(run(other).ok, true);
});

test('a checkpoint with a pending question counts toward the five', () => {
  const w = world();
  const question = (n) => ({ question: { id: 9000 + n, kind: 'guarded-file', offers: ['merge', 'change', 'stop'] } });
  for (let n = 100; n < 104; n++) seedItem(w, n, question(n));
  assert.strictEqual(run(w).ok, true, 'four pending questions, held or not, neither wait nor queue');
  seedItem(w, 104, question(104));
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'questions']);
  assert.match(r.text, /5 questions/);
  assert.deepStrictEqual(eventLines(w), []);
});

test('questions: an item waiting at Accept counts, asked or not yet asked', () => {
  const w = world();
  for (let n = 100; n < 104; n++) seedItem(w, n, { held: heldQ, tested: true });
  const atAccept = { reviewed: true, ends: [], last: { station: 'merge', step: 'clean-up', try: 1 } };
  seedItem(w, 104, atAccept); // merged, no question yet, no verdict
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'questions']);
  assert.match(r.text, /5 questions/);
  seedItem(w, 104, { ...atAccept, verdict: 'accept' }); // a verdict ends the wait
  assert.strictEqual(run(w).ok, true, 'with a verdict it no longer counts');
  seedItem(w, 104, { ...atAccept, question: { id: 9104, kind: 'accept', offers: ['accept', 'change', 'take-out'] } });
  const asked = run(w);
  assert.deepStrictEqual([asked.ok, asked.waiting], [false, 'questions'], 'asked, it counts once');
  assert.match(asked.text, /5 questions/);
  assert.deepStrictEqual(eventLines(w), []);
});

test('questions: a take-out past red is not a question waiting for the maintainer, even with its question still set; one at red is', () => {
  const w = world();
  for (let n = 100; n < 104; n++) seedItem(w, n, { held: heldQ, tested: true });
  const ask = { id: 9104, kind: 'accept', offers: ['accept', 'change', 'take-out'] };
  const takeOut = (step) => ({ step, branch: 'take-out/104', commit: 'a'.repeat(40), answer: 1 });
  const merged = { reviewed: true, ends: [], last: { station: 'merge', step: 'clean-up', try: 1 }, question: ask };
  seedItem(w, 104, { ...merged, takeOut: takeOut('pushing') }); // question clears only at `opened`
  assert.strictEqual(run(w).ok, true, 'at pushing it is being taken out, not waiting: four questions only');
  seedItem(w, 104, { ...merged, takeOut: takeOut('red') });
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'questions'], 'at red the maintainer is asked again');
  assert.match(r.text, /5 questions/);
});

test('queued: a reviewed item at a Merge step is still being worked; one waiting at Accept is not', () => {
  const at = (step) => ({ reviewed: true, ends: [], last: { station: 'merge', step, try: 1 } });
  const w = world();
  seedItem(w, 60, at('clean-up'));
  assert.strictEqual(run(w).ok, true, 'merged and waiting at Accept');
  for (const [number, cp] of [[61, at('ci')], [62, { reviewed: true, ends: [], last: { station: 'review', step: 'read', try: 1 } }], [63, { tested: true, ends: [], last: { station: 'merge', step: 'ci', try: 1 } }]]) {
    const one = world();
    seedItem(one, number, cp);
    const r = run(one);
    assert.deepStrictEqual([r.ok, r.queued], [false, true], JSON.stringify(cp.last));
    assert.match(r.text, new RegExp(`acme/widgets#${number} is being worked`));
  }
});

test('queued: another item in the repository that is neither held nor tested nor reviewed; no event', () => {
  const w = world();
  seedItem(w, 50, { held: heldQ });
  seedItem(w, 51, { tested: true });
  seedItem(w, 53, { reviewed: true });
  assert.strictEqual(run(w).ok, true);
  seedItem(w, 52, {});
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.queued], [false, true]);
  assert.match(r.text, /acme\/widgets#52/);
  assert.deepStrictEqual(eventLines(w), []);
});

test('AC9: an item waiting on a red base keeps the rest of its repository queued', () => {
  const w = world();
  seedItem(w, 61, { ends: [], last: { station: 'build', step: 'commit', try: 1 }, baseRed: { base: 'a'.repeat(40), command: 'npm test' } });
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.queued], [false, true], JSON.stringify(r));
  assert.match(r.text, /acme\/widgets#61 is being worked/);
  assert.deepStrictEqual(eventLines(w), []);
});

test('allowance: no-allowance for a missing, stale or other-account file; tokens when short of the reserve; nothing overrides a missing file', () => {
  const file = (w, extra) => fs.writeFileSync(path.join(w.dir, 'allowance.json'), JSON.stringify({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, reserve: { weekly: 10, fiveHour: 10 }, readAt: new Date(NOW.getTime() - 60000).toISOString(), ...extra }));
  let w = world();
  fs.rmSync(path.join(w.dir, 'allowance.json'));
  let r = run(w);
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'no-allowance']);
  assert.match(r.text, /no allowance file/);
  assert.strictEqual(run(w, { unchecked: true }).waiting, 'no-allowance'); // a stray key overrides nothing
  w = world(); file(w, { readAt: new Date(NOW.getTime() - 30 * 60000).toISOString() });
  assert.strictEqual(run(w).waiting, 'no-allowance');
  w = world(); file(w, { account: 'someone-else' });
  assert.strictEqual(run(w).waiting, 'no-allowance');
  w = world(); file(w, { weeklyLeft: 10 });
  r = run(w);
  assert.deepStrictEqual([r.waiting], ['tokens']);
  assert.match(r.text, /weekly/);
  assert.strictEqual(run(w).waiting, 'tokens');
  w = world(); file(w, { fiveHourLeft: 10 });
  assert.match(run(w).text, /five-hour/);
  assert.deepStrictEqual(eventLines(w), []);
});

test('setup: a missing card, a card that does not parse or validate, and a tests.affected outside the allowed characters wait; none is claimed or written', () => {
  const cardWith = (text) => { const w = world(); w.files.set('.claude-tweaks/project-card.yml', { text, sha7: '3fa9c02' }); return w; };
  const missing = world();
  missing.files.delete('.claude-tweaks/project-card.yml');
  const bad = [
    ['missing', missing],
    ['no parse', cardWith('card: 1\n  engine: on\n')],
    ['invalid', cardWith(CARD.replace('engine: on', 'engine: maybe'))],
    ['quote', cardWith(CARD.replace('affected: npm test', 'affected: "npm test \'x\'"'))],
    ['&&', cardWith(CARD.replace('affected: npm test', 'affected: "npm test && ls"'))],
    ['star', cardWith(CARD.replace('affected: npm test', 'affected: "npm test *"'))],
    ['two spaces', cardWith(CARD.replace('affected: npm test', 'affected: "npm  test"'))],
  ];
  for (const [what, w] of bad) {
    const r = run(w);
    assert.deepStrictEqual([r.ok, r.waiting], [false, 'setup'], what);
    assert.deepStrictEqual(eventLines(w), [], what);
    assert.deepStrictEqual(w.apiCalls.filter((a) => /--method|labels|comments/.test(a.join(' '))), [], what);
  }
  for (const affected of ['node --test tests/a.test.js', 'npm test']) {
    assert.strictEqual(run(cardWith(CARD.replace('affected: npm test', `affected: ${affected}`))).ok, true, affected);
  }
  // engine: off is the loop's rule, not admit's: every item admit sees is named
  assert.strictEqual(run(cardWith(CARD.replace('engine: on', 'engine: off')), { named: false }).ok, true);
});

test('setup: a tests.baseline outside the allowed characters waits', () => {
  const cardWith = (text) => { const w = world(); w.files.set('.claude-tweaks/project-card.yml', { text, sha7: '3fa9c02' }); return w; };
  const w = cardWith(CARD.replace('full: ci', 'baseline: "npm test && ls"\n  full: ci'));
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'setup']);
  assert.ok(r.text.includes('tests.baseline may hold only'), r.text);
  assert.strictEqual(run(cardWith(CARD.replace('full: ci', 'baseline: npm test -- --full\n  full: ci'))).ok, true);
});

test('setup: a tests.install outside the allowed characters waits, naming tests.install; a valid one, or none, is admitted', () => {
  const cardWith = (install) => { const w = world(); w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('affected: npm test', `affected: npm test\n  install: ${install}`), sha7: '3fa9c02' }); return w; };
  for (const [what, install] of [['empty', '""'], ['&&', '"pnpm install && ls"'], ['quote', '"pnpm \'x\'"'], ['two spaces', '"pnpm  install"']]) {
    const w = cardWith(install);
    const r = run(w);
    assert.deepStrictEqual([r.ok, r.waiting], [false, 'setup'], what);
    assert.ok(r.text.includes('tests.install may hold only letters, digits and ._/:=-, in words one space apart'), `${what}: ${r.text}`);
    assert.deepStrictEqual(eventLines(w), [], what);
    assert.deepStrictEqual(w.apiCalls.filter((a) => /--method|labels|comments/.test(a.join(' '))), [], what);
  }
  assert.strictEqual(run(cardWith('pnpm install --frozen-lockfile')).ok, true);
  assert.strictEqual(run(world()).ok, true);
});

test('the card id is the 7-character blob id of the card read now, unchanged when only an unrelated file changes', () => {
  const w = world();
  w.files.set('.claude-tweaks/project-card.yml', { text: CARD, sha7: 'abcdef0' });
  assert.strictEqual(run(w).plan.card, 'abcdef0');
  w.files.set('README.md', { text: 'changed', sha7: '9999999' });
  assert.strictEqual(run(w).plan.card, 'abcdef0');
  w.files.set('.claude-tweaks/project-card.yml', { text: `${CARD}# edited\n`, sha7: '1234567' });
  assert.strictEqual(run(w).plan.card, '1234567');
});

test('models are resolved from the process tiers with the plugin\'s resolver, policy included', () => {
  const r = run(world());
  const want = (tier, policy) => { const x = resolve(tier, { policy }); return `${x.model}/${x.effort}`; };
  assert.deepStrictEqual(r.plan.models, { implement: want('standard', {}), read: want('capable', {}) });
  assert.deepStrictEqual(r.plan.models, { implement: 'sonnet/high', read: 'opus/high' }); // the resolver's table today
  // the economy stance steps each effort down one: the sonnet/medium and opus/medium of the example files
  const policy = { 'model-stance': 'economy' };
  const eco = run(world(), { policy }).plan.models;
  assert.deepStrictEqual(eco, { implement: want('standard', policy), read: want('capable', policy) });
  assert.deepStrictEqual(eco, { implement: 'sonnet/medium', read: 'opus/medium' });
});

test('the planned event built from the plan validates', () => {
  const w = world();
  const { plan } = run(w);
  const ev = events.completeEvent({ event: plannedEvent({ plan, slug: SLUG, number: 7 }), now: NOW, account: 'primary' });
  assert.deepStrictEqual(shapes.validateEvent(ev), { ok: true, errors: [] });
  assert.strictEqual(ev.mode, 'named');
  assert.deepStrictEqual(Object.keys(plannedFields(plan)), ['process', 'route', 'stations', 'card', 'models', 'mode']);
  // the fields are copies: changing them leaves the plan alone
  plannedFields(plan).stations.push('x');
  assert.deepStrictEqual(plan.stations, proc.routes.small);
  const item = checkpoint.itemDir(w.dir, 'widgets', 7);
  fs.mkdirSync(item, { recursive: true });
  const moved = checkpoint.move({ dir: w.dir, itemDir: item, checkpoint: { ...JSON.parse(fs.readFileSync(path.join(ENGINE, 'examples', 'checkpoint.json'), 'utf8')), item: `${SLUG}#7` }, event: plannedEvent({ plan, slug: SLUG, number: 7 }), now: NOW, account: 'primary' });
  assert.strictEqual(moved.written, true);
});

test('no ambient process is started: the foreign reads go through github.api', () => {
  const cp = require('node:child_process');
  const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
  const saved = names.map((n) => cp[n]);
  names.forEach((n) => { cp[n] = () => { throw new Error(`admit started ${n}`); }; });
  try {
    const w = withIssue(world(), { body: 'Blocked by other/repo#9\n' });
    w.states.set('other/repo#9', 'closed');
    assert.strictEqual(run(w).ok, true);
    assert.strictEqual(run(withIssue(world(), { body: 'Blocked by other/repo#9\n' })).refused, 'blocked');
  } finally { names.forEach((n, i) => { cp[n] = saved[i]; }); }
});

test('a closed foreign pull request does not release the item: the read is the same GraphQL issue(number:) dispatch asks', () => {
  const body = 'Blocked by other/repo#9\n';
  const pr = withIssue(world(), { body });
  pr.states.set('other/repo#9', 'closed');
  pr.prs.add('other/repo#9');
  const r = run(pr);
  assert.deepStrictEqual(refusedOf(r), [false, 'blocked']);
  assert.match(r.text, /other\/repo#9 \(state unreadable\)/);
  const issue = withIssue(world(), { body });
  issue.states.set('other/repo#9', 'closed');
  assert.strictEqual(run(issue).ok, true);
  assert.ok(issue.apiCalls.some((a) => a[0] === 'graphql'));
});

test('a same-repository blocker that is a pull request is read as one: closed or merged releases, open or unreadable blocks', () => {
  const at = (state) => { const w = withIssue(world(), { body: 'Blocked by #5\n' }); if (state !== undefined) w.pulls.set(`${SLUG}#5`, state); return run(w); };
  assert.strictEqual(at('closed').ok, true); // a merged pull request reads closed
  assert.strictEqual(at('open').refused, 'blocked');
  assert.match(at('open').text, /#5/);
  assert.strictEqual(at('down').refused, 'blocked');
  assert.strictEqual(at(undefined).refused, 'blocked'); // no issue and no pull request
  // only a 404 is asked of the pull request endpoint: an issue read that failed otherwise blocks, whatever a pull request says
  const down = withIssue(world(), { body: 'Blocked by #5\n' });
  down.issues.set(5, new GithubError('issue', 'HTTP 502', { failure: 'network-failure' }));
  down.pulls.set(`${SLUG}#5`, 'closed');
  assert.strictEqual(run(down).refused, 'blocked');
});

test('order: a blocker is named before an oversized body; a queued item before the questions', () => {
  const r = run(withIssue(world(), { body: `Blocked by: part (left for other/repo)\n${'x'.repeat(MATERIAL.issue)}` }));
  assert.strictEqual(r.refused, 'blocked');
  const w = world();
  for (let n = 100; n < 105; n++) seedItem(w, n, { held: heldQ, tested: true });
  seedItem(w, 60, {});
  const q = run(w);
  assert.deepStrictEqual([q.ok, q.queued, q.waiting], [false, true, undefined]);
});

test('every readable Key Files form is screen-checked: unbackticked, a bold File header, a line suffix and a second span; nothing readable is no refusal', () => {
  const screens = (body) => { const w = withIssue(world(), { body }); w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('screens: []', 'screens:\n  - src/ui/**'), sha7: '3fa9c02' }); return run(w); };
  for (const body of [
    '### Key Files\n\n- src/ui/a.tsx (modify)\n',
    '**File:** src/ui/a.tsx | **Section:** x\n\nText.\n',
    '### Key Files\n\n- `src/ui/b.tsx:12` (modify)\n',
    '### Key Files\n\n- `src/ok.js`, `src/ui/c.tsx`\n',
  ]) assert.strictEqual(screens(body).refused, 'screen-path', body);
  assert.strictEqual(screens('### Key Files\n\n- `src/ok.js:12` (modify)\n').ok, true);
  assert.strictEqual(screens('Just prose, no section.\n').ok, true);
  assert.deepStrictEqual(screens('### Key Files\n\n- src/ok.js:7 (modify)\n').plan.keyFiles, ['src/ok.js']);
});

test('an extension glob finds a Key Files path that carries trailing text, a backtick or a colon', () => {
  const screens = (body) => { const w = withIssue(world(), { body }); w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('screens: []', 'screens:\n  - "**/*.tsx"'), sha7: '3fa9c02' }); return run(w); };
  for (const body of [
    '**File:** src/ui/a.tsx (modify)\n\nText.\n',
    '**File:** `src/ui/a.tsx` (modify)\n\nText.\n',
    '**Files:** src/ok.js (read), src/ui/a.tsx (modify)\n\nText.\n',
    '### Key Files\n\n- src/ui/a.tsx: modify\n',
    '### Key Files\n\n- **File:** src/ui/a.tsx\n',
    '### Key Files\n\n- src/ok.js, src/ui/a.tsx\n',
    '### Key Files\n\n- **Files:** src/ok.js, src/ui/a.tsx (modify)\n',
  ]) assert.strictEqual(screens(body).refused, 'screen-path', body);
  assert.deepStrictEqual(screens('### Key Files\n\n- src/ok.js: modify\n').plan.keyFiles, ['src/ok.js']);
});

test('a convention path of a wrong form, a directory or a file too large is setup; a transport failure still throws', () => {
  const body = '### Key Files\n\n- `plugin/skills/x/SKILL.md`\n';
  const withRead = (read, file) => {
    const w = withIssue(world(), { body });
    w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('read: docs/workers/skill-text.md', `read: ${read}`), sha7: '3fa9c02' });
    if (file) w.files.set(read, file);
    return w;
  };
  for (const [read, file] of [['./docs/x.md'], ['/docs/x.md'], ['docs/../x.md'], ['docs/dir', { dir: true }]]) {
    const w = withRead(read, file);
    const r = run(w);
    assert.deepStrictEqual([r.ok, r.waiting], [false, 'setup'], read);
    assert.strictEqual(r.text.split('\n').length, 1);
    assert.deepStrictEqual(eventLines(w), []);
  }
  assert.throws(() => run(withRead('docs/x.md', { down: true })), (e) => e instanceof GithubError && e.failure === 'network-failure');
  // the card itself as a directory is setup too
  const dirCard = world();
  dirCard.files.set('.claude-tweaks/project-card.yml', { dir: true });
  assert.strictEqual(run(dirCard).waiting, 'setup');
});

test('a sibling checkpoint that cannot be read counts as active; another repository\'s folder does not', () => {
  const w = world();
  const bad = (name, text) => { const d = path.join(w.dir, 'items', name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'checkpoint.json'), text); };
  bad('gadgets-9', '{ "v": 1, "item": "ac');
  assert.strictEqual(run(w).ok, true);
  bad('widgets-7', '{ cut'); // the item's own folder is not a sibling
  assert.strictEqual(run(w).ok, true);
  bad('widgets-52', '{ "v": 1, "item": "ac');
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.queued], [false, true]);
  assert.match(r.text, /widgets-52/);
});

test('a stranded .gone-* folder with a surviving checkpoint is not an active sibling', () => {
  const w = world();
  const d = path.join(w.dir, 'items', '.gone-0123abcd');
  fs.mkdirSync(d, { recursive: true });
  const example = JSON.parse(fs.readFileSync(path.join(ENGINE, 'examples', 'checkpoint.json'), 'utf8'));
  fs.writeFileSync(path.join(d, 'checkpoint.json'), JSON.stringify({ ...example, item: `${SLUG}#52` }));
  assert.strictEqual(run(w).ok, true);
  fs.writeFileSync(path.join(d, 'checkpoint.json'), '{ cut'); // unreadable too: still no sibling
  assert.strictEqual(run(w).ok, true);
});

test('the blocked text is one printable line whatever the body holds', () => {
  const r = run(withIssue(world(), { body: 'Blocked by: x\u001b[31m\u0007 red (left for other/repo)\n' }));
  assert.strictEqual(r.refused, 'blocked');
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(r.text), JSON.stringify(r.text));
  assert.match(r.text, /x/);
});

// ---- the policy: read from main, like the project card ----

const fromMain = (w, extra = {}) => run(w, { policy: undefined, ...extra });
const modelsWith = (stance) => Object.fromEntries([...shapes.routeWorkerSteps(proc, 'small').values()].map((s) => { const r = resolve(s.tier, { policy: { 'model-stance': stance } }); return [s.step, r.effort ? `${r.model}/${r.effort}` : r.model]; }));

test('a policy on main with a non-default model stance changes the models written on the plan; an absent file is the defaults', () => {
  const w = world();
  const base = fromMain(w);
  assert.strictEqual(base.ok, true);
  assert.deepStrictEqual(base.plan.models, modelsWith('default'));
  assert.ok(w.reads.includes(`file ${POLICY_PATH}`), 'the policy was read from main');
  w.files.set(POLICY_PATH, { text: 'model-stance: economy # cheaper\nother-key: 3\n', sha7: 'abcdef0' });
  const eco = fromMain(w);
  assert.strictEqual(eco.ok, true);
  assert.deepStrictEqual(eco.plan.models, modelsWith('economy'));
  assert.notDeepStrictEqual(eco.plan.models, base.plan.models);
  // a policy handed in is the test seam and nothing is read
  const w2 = world();
  assert.strictEqual(run(w2).ok, true);
  assert.ok(!w2.reads.includes(`file ${POLICY_PATH}`));
});

test('a policy that does not parse, names an unknown stance, or cannot be read is a wait of the setup, and nothing is claimed or written', () => {
  for (const [name, set] of [
    ['unparseable', (w) => w.files.set(POLICY_PATH, { text: 'frontier-run-cap: many\n', sha7: 'abcdef0' })],
    ['unknown stance', (w) => w.files.set(POLICY_PATH, { text: 'model-stance: reckless\n', sha7: 'abcdef0' })],
    ['a directory', (w) => w.files.set(POLICY_PATH, { dir: true })],
    ['transport failure', (w) => w.files.set(POLICY_PATH, { down: true })],
  ]) {
    const w = world();
    set(w);
    const r = fromMain(w);
    assert.strictEqual(r.ok, false, name);
    assert.strictEqual(r.waiting, 'setup', name);
    assert.ok(/policy/.test(r.text) && !/\n/.test(r.text), `${name}: ${r.text}`);
    assert.deepStrictEqual(eventLines(w), [], name);
    assert.deepStrictEqual(w.apiCalls.filter((a) => /--method|labels|comments/.test(a.join(' '))), [], name);
  }
});

// #6812: the build grant counts only from an account that holds admin rights today
const buildEvent = (id, event, login, at, type = 'User') => ({ id, number: 7, event, label: { name: LABELS.AUTO_BUILD }, actor: { login, type }, created_at: at });

test('AC9.1: an issue whose only auto:build labeled event is a non-admin\'s is refused not-granted with the admin-rights text', () => {
  const w = world({ events: [buildEvent(10, 'labeled', 'drive-by', '2026-12-02T09:00:00Z')], permissions: { 'drive-by': 'read' } });
  const printed = [];
  const r = run(w, { say: (t) => printed.push(t) });
  assert.deepStrictEqual(refusedOf(r), [false, 'not-granted']);
  assert.strictEqual(r.text, 'acme/widgets#7 has no auto:build grant from an account with admin rights');
  assert.deepStrictEqual(printed, ['#7  auto:build was put on by drive-by, who has no admin rights: not counted']);
});

test('AC9.2: an issue an admin put auto:build on and a non-admin took off is admitted, and the change is said once', () => {
  const w = withIssue(world({
    events: [buildEvent(10, 'labeled', 'build-admin', '2026-12-02T09:00:00Z'), buildEvent(11, 'unlabeled', 'drive-by', '2026-12-03T09:00:00Z')],
    permissions: { 'build-admin': 'admin', 'drive-by': 'read' },
  }), { labels: ['ready', SMALL] });
  const printed = []; const noticed = new Set();
  assert.strictEqual(run(w, { say: (t) => printed.push(t), noticed }).ok, true);
  run(w, { say: (t) => printed.push(t), noticed });
  assert.deepStrictEqual(printed, ['#7  auto:build was taken off by drive-by, who has no admin rights: not counted']);
});

test('AC12.1: a labeler whose permission cannot be read makes admit throw GithubError, with nothing written', () => {
  const w = world({ events: [buildEvent(10, 'labeled', 'ghost', '2026-12-02T09:00:00Z')], permissions: { ghost: 'down' } });
  assert.throws(() => run(w), (err) => err instanceof GithubError);
  assert.deepStrictEqual(eventLines(w), []);
});

// #6816: a counted set-aside refuses before anything is claimed
const asideEvent = (id, event, login, at, type = 'User') => ({ id, number: 7, event, label: { name: LABELS.SET_ASIDE }, actor: { login, type }, created_at: at });
const ASIDE_TEXT = 'acme/widgets#7 is set aside: put it back to have it taken';

test('AC7.1a: a counted set-aside refuses with reason set-aside and its text, and writes one refused event', () => {
  const w = world({ events: [asideEvent(20, 'labeled', 'build-admin', '2026-12-04T09:00:00Z')] });
  const r = run(w);
  assert.deepStrictEqual(refusedOf(r), [false, 'set-aside']);
  assert.strictEqual(r.text, ASIDE_TEXT);
  const lines = eventLines(w);
  assert.strictEqual(lines.length, 1);
  assert.deepStrictEqual([lines[0].kind, lines[0].reason, lines[0].item], ['refused', 'set-aside', 7]);
  run(w);
  assert.strictEqual(eventLines(w).length, 1, 'a repeat writes no second event');
});

test('AC7.2: a set-aside refuses before the card or any file is read, and writes nothing (the claim is read first, as the door\'s order says)', () => {
  const w = world({ events: [asideEvent(20, 'labeled', 'build-admin', '2026-12-04T09:00:00Z')] });
  assert.strictEqual(run(w).refused, 'set-aside');
  assert.deepStrictEqual(w.apiCalls.filter((a) => /--method/.test(a.join(' '))), [], 'no write');
  assert.deepStrictEqual(w.reads.filter((x) => x.startsWith('file ')), [], 'no file of the repository read');
});

test('AC5.4a: a set-aside put on only by a non-admin does not refuse', () => {
  const w = world({ events: [asideEvent(20, 'labeled', 'drive-by', '2026-12-04T09:00:00Z')], permissions: { 'build-admin': 'admin', 'drive-by': 'read' } });
  assert.strictEqual(run(w).ok, true);
});

test('AC5.3a: an admin\'s set-aside that a non-admin took off still refuses', () => {
  const w = world({
    events: [asideEvent(20, 'labeled', 'build-admin', '2026-12-04T09:00:00Z'), asideEvent(21, 'unlabeled', 'drive-by', '2026-12-05T09:00:00Z')],
    permissions: { 'build-admin': 'admin', 'drive-by': 'read' },
  });
  const printed = [];
  assert.strictEqual(run(w, { say: (t) => printed.push(t) }).refused, 'set-aside');
  assert.deepStrictEqual(printed, ['#7  set-aside was taken off by drive-by, who has no admin rights: not counted']);
});

test('an admin\'s set-aside that an admin took off again admits the item', () => {
  const w = world({ events: [asideEvent(20, 'labeled', 'build-admin', '2026-12-04T09:00:00Z'), asideEvent(21, 'unlabeled', 'build-admin', '2026-12-05T09:00:00Z')] });
  assert.strictEqual(run(w).ok, true);
  assert.deepStrictEqual(eventLines(w), [], 'no refused event');
});

test('AC7.4: a set-aside labeler whose permission cannot be read throws GithubError, writes no event and claims nothing', () => {
  const w = world({ events: [asideEvent(20, 'labeled', 'ghost', '2026-12-04T09:00:00Z')], permissions: { 'build-admin': 'admin', ghost: 'down' } });
  assert.throws(() => run(w), (err) => err instanceof GithubError && /set-aside label of acme\/widgets#7/.test(err.message));
  assert.deepStrictEqual(eventLines(w), []);
  assert.deepStrictEqual(w.apiCalls.filter((a) => /--method/.test(a.join(' '))), []);
});

const MARKER = '<!-- engine-base-failed claude-tweaks a0f99e6 main -->';

test('AC10.1: a failing-base issue is refused failing-base with one refused event that validates', () => {
  const w = withIssue(world(), { labels: ['ready', 'size:medium', 'auto:build'], body: `The base fails on main.\n\n${MARKER}` });
  const r = run(w);
  assert.deepStrictEqual(refusedOf(r), [false, 'failing-base']);
  assert.strictEqual(r.text, 'acme/widgets#7 carries the engine\'s failing-base marker: it is the session lane\'s whatever its size');
  const ev = eventLines(w);
  assert.strictEqual(ev.length, 1);
  assert.deepStrictEqual([ev[0].kind, ev[0].reason], ['refused', 'failing-base']);
  assert.deepStrictEqual(shapes.validateEvent(ev[0]), { ok: true, errors: [] });
});

test('AC10.1: the door\'s order: a foreign claim now comes before an oversized body, a blocker before the size, the line before the size', () => {
  const w = withIssue(world(), { body: 'x'.repeat(MATERIAL.issue + 1) });
  w.claims.set(7, liveClaim());
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'claimed']);
  const blocked = withIssue(world(), { labels: ['ready', 'size:medium', 'auto:build'], body: 'Blocked by #5\n' });
  blocked.issues.set(5, goodIssue({ number: 5 }));
  assert.deepStrictEqual(refusedOf(run(blocked)), [false, 'blocked']);
  assert.deepStrictEqual(refusedOf(run(withIssue(world(), { labels: ['size:medium', 'auto:build'] }))), [false, 'not-ready']);
});

test('the plan carries wider from the setting line read at the head of main', () => {
  assert.strictEqual(run(world()).plan.wider, false);
  assert.strictEqual(run(world(), { policy: { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' } }).plan.wider, true);
  assert.strictEqual(run(world(), { policy: { 'engine-takes-wider': 'on' } }).plan.wider, false);
  const w = world();
  w.files.set(POLICY_PATH, { text: 'engine-takes-small: on\nengine-takes-wider: on\n', sha7: 'abcdef0' });
  assert.strictEqual(run(w, { policy: undefined }).plan.wider, true);
});

test('an oversized body in a repository with no card is refused body-too-long: the length needs no card', () => {
  const w = withIssue(world(), { body: 'x'.repeat(MATERIAL.issue + 1) });
  w.files.delete('.claude-tweaks/project-card.yml');
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'body-too-long']);
});

test('a screen-path item in a repository whose tests.affected is unusable waits on setup, as today (AC10)', () => {
  const w = world();
  w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('screens: []', 'screens:\n  - src/**').replace('affected: npm test', 'affected: "npm test && ls"'), sha7: '3fa9c02' });
  const r = run(w); // key file src/a.js is a screen of the card, and the card's tests.affected is one the launcher would refuse
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'setup']);
  assert.deepStrictEqual(eventLines(w), [], 'the setup wait comes before the held screen-path refusal, so no refused event');
});

test('a screen-path item whose convention document is missing is refused screen-path, not setup (AC10)', () => {
  const w = withIssue(world(), { body: '### Key Files\n\n- \`plugin/skills/x/SKILL.md\`\n' });
  w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('screens: []', 'screens:\n  - plugin/skills/**'), sha7: '3fa9c02' });
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'screen-path']);
  assert.ok(!w.reads.some((x) => x.startsWith('file docs/workers')), 'no convention document read');
});

test('the policy file is read once at main when admit reads it itself', () => {
  const w = world();
  w.files.set(POLICY_PATH, { text: 'model-stance: economy\n', sha7: 'abcdef0' });
  assert.strictEqual(run(w, { policy: undefined }).ok, true);
  assert.strictEqual(w.reads.filter((x) => x === `file ${POLICY_PATH}`).length, 1);
});

test('a set-aside item in a repository with no card is refused set-aside: a card fault waits only for an item past the early marks', () => {
  const w = world({ events: [asideEvent(20, 'labeled', 'build-admin', '2026-12-04T09:00:00Z')] });
  w.files.delete('.claude-tweaks/project-card.yml');
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'set-aside']);
  const good = world();
  good.files.delete('.claude-tweaks/project-card.yml');
  assert.deepStrictEqual([run(good).ok, run(good).waiting], [false, 'setup']);
});

// An item in its window after an acceptance (#6810): what the verdict's move writes.
const windowed = { reviewed: true, ends: [], last: { station: 'merge', step: 'clean-up', try: 1 }, question: null, verdict: 'accept', afterAccept: { until: new Date(NOW.getTime() + 7 * 864e5).toISOString(), offers: ['change', 'take-out'] } };

test('AC22.1: admitting an item beside one in its window is not queued behind it', () => {
  const w = world();
  seedItem(w, 60, windowed);
  assert.strictEqual(run(w).ok, true);
});

test('AC22.2: an item in its window is not one of the questions that wait for the maintainer', () => {
  const w = world();
  for (let n = 100; n < 104; n++) seedItem(w, n, { held: heldQ, tested: true });
  seedItem(w, 104, windowed);
  assert.strictEqual(run(w).ok, true, 'four questions and a windowed item: not five');
  seedItem(w, 105, { held: heldQ, tested: true });
  const r = run(w);
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'questions'], 'the fifth real question waits');
});

test('#7019: an issue whose edit-left the engine put on is refused with reason edit-left, whatever the setting says', () => {
  for (const extra of [{}, { policy: { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' } }]) {
    const w = world({ events: [{ id: 20, number: 7, event: 'labeled', label: { name: 'edit-left' }, actor: { login: 'engine-bot', type: 'Bot' }, created_at: '2026-12-10T09:00:00Z' }] });
    w.issues.set(7, goodIssue({ labels: [...goodIssue().labels, 'edit-left'] }));
    w.github.engineMatcher = () => (login) => login === 'engine-bot';
    const r = run(w, extra);
    assert.deepStrictEqual([r.ok, r.refused, r.event.kind, r.event.reason], [false, 'edit-left', 'refused', 'edit-left'], JSON.stringify(extra));
  }
});

test('AC10.1: modelsFor names the small route\'s worker steps only', () => {
  assert.deepStrictEqual(Object.keys(require(path.join(LIB, 'engine', 'admit')).modelsFor(proc, {})).sort(), ['implement', 'read']);
});

// #7026: behind the setting line a blocking part holds the item until it is merged, not until it is closed.
const WIDER_POLICY = { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' };
const partWorld = (blocker) => {
  const w = withIssue(world(), { parent: 3, body: 'A body.\n\nBlocked by #5\n\n### Key Files\n\n- `src/a.js`\n' });
  w.issues.set(5, goodIssue({ number: 5, ...blocker.issue }));
  return serveMergedState(w, { state: blocker.issue.state, reason: blocker.reason, prs: blocker.prs });
};

test('behind the setting line a medium item reaches the card stage: with no card it waits on setup, not refused not-small', () => {
  const w = withIssue(world(), { labels: ['ready', 'size:medium', 'auto:build'] });
  w.files.delete('.claude-tweaks/project-card.yml');
  const r = run(w, { policy: WIDER_POLICY });
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'setup']);
  assert.deepStrictEqual(refusedOf(run(w, { policy: {} })), [false, 'not-small'], 'without the line size is read first');
});

test('AC3.1: with the setting line absent a part is refused part-of-an-order and a blocked item blocked, with today text', () => {
  const part = run(withIssue(world(), { parent: 3 }), { policy: {} });
  assert.deepStrictEqual([part.refused, part.text], ['part-of-an-order', 'acme/widgets#7 is a part of order #3']);
  const blocked = run(partWorld({ issue: { state: 'OPEN' } }), { policy: {} });
  assert.deepStrictEqual([blocked.refused, blocked.text], ['blocked', 'acme/widgets#7 is blocked by #5']);
});

test('AC1.1 (admit): with the setting line on, a part whose blocker has a merged closing pull request but is open is admitted', () => {
  const w = partWorld({ issue: { state: 'OPEN' }, prs: [{ number: 9, merged: true, baseRefName: 'main', repository: { nameWithOwner: SLUG } }] });
  const r = run(w, { policy: WIDER_POLICY });
  assert.deepStrictEqual([r.ok, r.plan && r.plan.route], [true, 'small']);
});

test('AC1.2 (admit): a blocker closed as not planned refuses the part with part-not-merged', () => {
  const r = run(partWorld({ issue: { state: 'CLOSED' }, reason: 'NOT_PLANNED' }), { policy: WIDER_POLICY });
  assert.deepStrictEqual([r.ok, r.refused, r.event.reason, r.text], [false, 'part-not-merged', 'part-not-merged', 'acme/widgets#7 waits for #5: a blocking issue is not merged']);
});

test('AC5: with the setting line on, a part\'s plan carries its order; a single item, or a part without the line, has none', () => {
  const order = { number: 3, title: 'The order', body: 'ORDER BODY' };
  const part = () => withIssue(world(), { parent: 3, order });
  const r = run(part(), { policy: WIDER_POLICY });
  assert.deepStrictEqual([r.ok, r.plan.order], [true, order]);
  assert.strictEqual(run(withIssue(world(), { order: null }), { policy: WIDER_POLICY }).plan.order, null, 'a single item');
  assert.strictEqual(run(world()).plan.order, null, 'no line');
  const parent = run(withIssue(world(), { parent: 3, subIssues: 2, order }), { policy: WIDER_POLICY });
  assert.deepStrictEqual([parent.ok, parent.refused, parent.plan], [false, 'part-of-an-order', undefined], 'a parent that has sub-issues of its own is no part: refused, so no plan carries an order');
  assert.strictEqual(run(withIssue(world(), { parent: 3 }), { policy: WIDER_POLICY }).plan.order, null, 'the read gave no order');
});

test('#7015: a size:high item behind the line, in a repository whose tests.affected is unusable, waits on setup like a screen-path item and writes no refused event', () => {
  const w = withIssue(world(), { labels: ['ready', 'size:high', LABELS.AUTO_BUILD] });
  w.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('affected: npm test', 'affected: "npm test && ls"'), sha7: '3fa9c02' });
  const r = run(w, { policy: WIDER_POLICY });
  assert.deepStrictEqual([r.ok, r.waiting], [false, 'setup']);
  assert.deepStrictEqual(eventLines(w), []);
});

test('#7015: a size:high item behind the line is refused large, and the refused event carries the text; a not-small refusal\'s event carries none', () => {
  const w = withIssue(world(), { labels: ['ready', 'size:high', LABELS.AUTO_BUILD] });
  const r = run(w, { policy: WIDER_POLICY });
  assert.deepStrictEqual(refusedOf(r), [false, 'large']);
  assert.strictEqual(r.text, 'acme/widgets#7 is labelled size:high');
  assert.strictEqual(eventLines(w)[0].text, 'acme/widgets#7 is labelled size:high', 'the written event carries it');
  assert.deepStrictEqual(r.event, { kind: 'refused', repo: SLUG, item: 7, station: 'schedule', step: 'admit', reason: 'large', text: 'acme/widgets#7 is labelled size:high' });
  const plain = run(withIssue(world(), { labels: ['ready', 'size:medium', LABELS.AUTO_BUILD] }));
  assert.deepStrictEqual(refusedOf(plain), [false, 'not-small']);
  assert.ok(!('text' in plain.event), JSON.stringify(plain.event));
});

test('#7021 AC13: modelsFor names the medium route\'s worker steps, and the planned event validates', () => {
  const { modelsFor } = require(path.join(LIB, 'engine', 'admit'));
  assert.deepStrictEqual(Object.keys(modelsFor(proc, {}, 'medium')).sort(), ['read', 'split', 'task', 'write']);
  assert.deepStrictEqual(Object.keys(modelsFor(proc, {})).sort(), ['implement', 'read']);
  const { plan } = run(world());
  const medium = { ...plan, route: 'medium', stations: [...proc.routes.medium], models: modelsFor(proc, {}, 'medium') };
  const ev = events.completeEvent({ event: plannedEvent({ plan: medium, slug: SLUG, number: 7 }), now: NOW, account: 'primary' });
  assert.deepStrictEqual(shapes.validateEvent(ev), { ok: true, errors: [] });
});
