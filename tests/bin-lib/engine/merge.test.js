'use strict';
// The Merge station (#6386, Task 9): open, ci, facts, land, clean-up, over the engine world (real git, fake GitHub).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const { HOLDS } = require(path.join(LIB, 'engine', 'holds'));
const merge = require(path.join(LIB, 'engine', 'merge'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { readWaiting } = require(path.join(LIB, 'engine', 'events'));
const os = require('node:os');
const { world, runWith, cardText } = require('./engine-world');

// Every world here caps its fake gh calls (engine-world's `ghCap`): a run that loops ends at the cap and fails here, cleanly,
// instead of hanging the suite. The largest test makes well under a tenth of the cap.
const GH_CAP = 2000;
const bounded = (t, opts) => { const w = world(t, { ghCap: GH_CAP, ...opts }); return w; };
async function go(w, extra) {
  const r = await runWith(w, runItem, extra);
  assert.strictEqual(w.overCap, false, `the run made more than ${GH_CAP} gh calls: it looped (${JSON.stringify(r)})`);
  return r;
}
const edit = (file = 'src/a.js', text = 'the change') => ({
  act: ({ workDir }) => { fs.mkdirSync(path.dirname(path.join(workDir, file)), { recursive: true }); fs.appendFileSync(path.join(workDir, file), `// ${text}\n`); },
  card: cardText('done'),
});
const FINDINGS = { v: 1, readings: { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'The diff changes only what the issue asks.' }, findings: [] };
const RUN = 4411;
const JOB = 9001;
const PR = 50;

const merges = (w) => w.writes.filter((x) => x.method === 'PUT' && /\/pulls\/\d+\/merge$/.test(x.path));
const opens = (w) => w.writes.filter((x) => x.method === 'POST' && /\/pulls$/.test(x.path));
const questions = (w) => w.comments.filter((c) => c.body.includes('<!-- engine-question'));
const kinds = (w, kind) => w.events().filter((e) => e.kind === kind);
const last = (w) => { const l = w.cp().last; return `${l.station} · ${l.step}`; };

function grant(w, at = '2026-12-16T09:00:00Z') {
  const issue = w.issues.get(7);
  issue.labels = [...issue.labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'boss', type: 'User' }, created_at: at });
  w.permissions.boss = 'admin';
}

// An item that passed `review · read`: Build and Test ran for real, then the checkpoint and findings file the Review part
// leaves (a passed try 1, nothing open).
async function reviewed(t, { file, granted = true, ends = [], title } = {}) {
  const w = bounded(t);
  if (title) w.issues.get(7).title = title;
  w.queue.push(edit(file));
  assert.strictEqual((await go(w)).end, 'tested');
  const cp = w.cp();
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...cp, last: { station: 'review', step: 'read', try: 1 }, ends }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify(FINDINGS));
  if (granted) grant(w);
  return w;
}

function ciRun(w, { status = 'completed', conclusion = 'success', event = 'pull_request', jobs } = {}) {
  w.runs.push({ id: RUN, event, status, conclusion: status === 'completed' ? conclusion : null, headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN, jobs || [{ id: JOB, name: 'test', status: 'completed', conclusion }]);
}

// To the CI step with the pull request open: the first run opens it and finds no run yet.
async function opened(t, opts) {
  const w = await reviewed(t, opts);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci']);
  assert.strictEqual(w.pulls.get(PR).state, 'open');
  return w;
}

test('an item with no passed review · read since its last Build does not start merge · open', async (t) => {
  const w = bounded(t);
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'tested');
  const again = await go(w);
  assert.strictEqual(again.end, 'tested');
  assert.strictEqual(opens(w).length, 0);
  // a review · read try that ended badly is not a pass
  const cp = w.cp();
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...cp, last: { station: 'review', step: 'read', try: 1 }, ends: [{ outcome: 'ended', reason: null, card: 'none' }] }));
  assert.strictEqual(merge.phaseOfMerge(w.cp()), null);
  assert.strictEqual((await go(w)).end, 'tested');
  assert.strictEqual(opens(w).length, 0);
  assert.strictEqual(w.pulls.size, 0);
});

test('phaseOfMerge reads the next step from last', () => {
  const at = (station, step, tryNo = 1, ends = []) => ({ last: { station, step, try: tryNo }, ends });
  assert.deepStrictEqual(
    [at('review', 'read'), at('merge', 'open'), at('merge', 'ci'), at('merge', 'facts'), at('merge', 'land'), at('merge', 'clean-up'), at('test', 'affected'), at('review', 'read', 0)].map(merge.phaseOfMerge),
    ['open', 'ci', 'facts', 'land', 'clean-up', 'accept', null, null],
  );
  assert.strictEqual(merge.mergeReady(at('review', 'read', 2, [{ outcome: 'ended' }])), true);
});

test('open opens one ready pull request from the item branch, never a draft, and a repeat reuses it', async (t) => {
  const w = await opened(t);
  const cp = w.cp();
  assert.strictEqual(opens(w).length, 1);
  const f = opens(w)[0].fields;
  assert.deepStrictEqual([f.head, f.base, f.draft, f.title], [cp.branch, 'trunk', 'false', 'Do a thing (#7)']);
  assert.strictEqual(f.body, 'Closes #7.\n\nOpened by the engine at Merge; its diff is the change and its tests.');
  assert.strictEqual(cp.pr, PR);
  assert.strictEqual(cp.ciOnMain, w.remoteBranch('trunk'));
  assert.strictEqual(kinds(w, 'finished').filter((e) => e.station === 'merge' && e.step === 'open').length, 1);
  // a stop after the pull request was opened and before its move: the next run finds it and opens no second one
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...cp, last: { station: 'review', step: 'read', try: 1 }, pr: null }));
  await go(w);
  assert.strictEqual(opens(w).length, 1);
  assert.strictEqual(w.cp().pr, PR);
});

test('AC3.1: CI runs once per pass through Merge: the engine issues no push while a pull request is open', async (t) => {
  const w = await opened(t);
  ciRun(w, { status: 'in_progress' });
  assert.deepStrictEqual([(await go(w)).reason], ['ci']);
  w.runs = [];
  ciRun(w);
  const r = await go(w);
  assert.strictEqual(r.end, 'merged', JSON.stringify(r));
  assert.ok(w.pushes.length >= 1, 'the recorder saw the Build push');
  assert.deepStrictEqual(w.pushes.filter((p) => p.open.length > 0), []);
  assert.strictEqual(merges(w).length, 1);
});

test('ci waits for the run the pull request started; pending is a ci wait with no event', async (t) => {
  const w = await opened(t);
  // a run of another commit is not this pull request's
  w.runs.push({ id: 1, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: 'c'.repeat(40), workflow: 'test.yml' });
  assert.deepStrictEqual([(await go(w)).end, last(w)], ['waiting', 'merge · open']);
  ciRun(w, { status: 'queued' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci']);
  assert.match(r.text, /run 4411/);
  assert.strictEqual(kinds(w, 'waiting').length, 0);
  assert.strictEqual(last(w), 'merge · open');
});

test('ci red closes the pull request and sends the item back with the failing job output', async (t) => {
  const w = await opened(t);
  ciRun(w, { conclusion: 'failure' });
  w.logs.set(JOB, '\u001b[31mnot ok 1 - the pinned test\u001b[0m\n');
  w.queue.push(edit('src/a.js', 'mended'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  const back = kinds(w, 'sent-back');
  assert.deepStrictEqual(back.map((e) => [e.station, e.step, e.reason, e.to]), [['merge', 'ci', 'ci-red', 'build']]);
  assert.ok(w.launches[1].input.includes('not ok 1 - the pinned test'), 'the failing output is the next worker\'s material');
  const cp = w.cp();
  assert.deepStrictEqual([cp.pr, cp.ciOnMain, cp.allowed, cp.roundTrips, cp.tested], [null, null, null, 1, true]);
  assert.deepStrictEqual(w.pushes.filter((p) => p.open.length > 0), [], 'the mended commit is pushed with no pull request open');
  assert.strictEqual(merges(w).length, 0);
});

for (const conclusion of ['cancelled', 'timed_out']) {
  test(`a cancelled or timed-out run is red (${conclusion})`, async (t) => {
    const w = await opened(t);
    ciRun(w, { conclusion });
    w.queue.push(edit('src/a.js', 'again'));
    await go(w);
    assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => e.reason), ['ci-red']);
    assert.strictEqual(w.pulls.get(PR).state, 'closed');
  });
}

test('no run ten minutes after the pull request opened holds no-ci-run and writes a waiting setup event', async (t) => {
  const w = await opened(t);
  w.tick(9 * 60 * 1000);
  assert.strictEqual((await go(w)).reason, 'ci');
  w.tick(2 * 60 * 1000);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-ci-run']);
  const waits = kinds(w, 'waiting');
  assert.deepStrictEqual(waits.map((e) => [e.reason, e.repo, e.item]), [['setup', 'acme/widgets', null]]);
  assert.match(waits[0].text, /started no run for pull request #50/);
  assert.strictEqual(questions(w).length, 1);
  assert.ok(questions(w)[0].body.includes(`The rule for this kind of hold: ${HOLDS['no-ci-run'].rule}`));
  assert.deepStrictEqual(w.cp().question.offers, ['change', 'stop']);
  assert.strictEqual(w.pulls.get(PR).state, 'open');
});

test('a run started by a push is a fault of the setup', async (t) => {
  const w = await opened(t);
  ciRun(w, { event: 'push' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  const waits = kinds(w, 'waiting');
  assert.strictEqual(waits.length, 1);
  assert.match(waits[0].text, /starts on a push/);
  assert.strictEqual(waits[0].item, null);
  assert.strictEqual(merges(w).length, 0);
});

test('AC1.1: all six facts pass and the item lands as a squash merge with the head sha pinned', async (t) => {
  const w = await opened(t);
  const commit = w.cp().commit;
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.text], ['merged', `merged as ${w.pulls.get(PR).mergeCommit.slice(0, 7)} (pull request #50)`]);
  const m = merges(w);
  assert.strictEqual(m.length, 1);
  assert.deepStrictEqual([m[0].fields.sha, m[0].fields.merge_method, m[0].fields.commit_title], [commit, 'squash', 'Do a thing (#7)']);
  const table = w.lines.filter((l) => /^#7 {2}(granted to merge|CI green|no conflict|no guarded|no screen|no serious)/.test(l));
  assert.strictEqual(table.length, 6, w.lines.join('\n'));
  assert.ok(table.every((l) => /^#7 {2}.{24}yes {3}\(/.test(l)), table.join('\n'));
  assert.ok(table[1].includes('run 4411, job test, on this commit'));
  assert.ok(table[3].includes(`none match the project card on the default branch, ${w.remoteBranch('trunk').slice(0, 7)}`));
  assert.deepStrictEqual(kinds(w, 'finished').filter((e) => e.station === 'merge').map((e) => e.step), ['open', 'ci', 'facts', 'land', 'clean-up']);
  assert.strictEqual(w.cp().mergeCommit, w.pulls.get(PR).mergeCommit);
});

test('AC2.1: a guarded file in the diff posts the question of storyboard 11 and merges nothing', async (t) => {
  const w = await opened(t, { file: '.github/workflows/test.yml' });
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.strictEqual(merges(w).length, 0);
  assert.strictEqual(questions(w).length, 1);
  const q = questions(w)[0].body;
  assert.ok(q.startsWith('Held at Merge · widgets #7 · a granted item changed a guarded file\n  1 guarded file: .github/workflows/test.yml\n  pull request #50, open\n'), q);
  assert.ok(q.includes('Checked by code: granted to merge · CI green · no conflict with main · no screen path · no serious finding open\n'), q);
  assert.ok(q.includes('The reviewer\'s reading, a model\'s and not a check: "The diff changes only what the issue asks."'), q);
  assert.ok(q.includes(`The rule for this kind of hold: ${HOLDS['guarded-file'].rule}`), q);
  assert.ok(q.includes('/answer merge            merge it.'), q);
  assert.deepStrictEqual(w.cp().question.offers, ['merge', 'change', 'stop']);
  assert.strictEqual(w.pulls.get(PR).state, 'open', 'kept open while held');
  // held stays held: a second run asks nothing again and merges nothing
  assert.strictEqual((await go(w)).end, 'held');
  assert.deepStrictEqual([questions(w).length, merges(w).length], [1, 0]);
});

test('a screen path found at Merge holds and offers merge', async (t) => {
  const w = await opened(t);
  const card = w.files.get('.claude-tweaks/project-card.yml');
  w.files.set('.claude-tweaks/project-card.yml', { ...card, text: card.text.replace('screens: []', 'screens:\n  - src/**') });
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'screen-path']);
  assert.strictEqual(merges(w).length, 0);
  assert.deepStrictEqual(w.cp().question.offers, ['merge', 'change', 'stop']);
  assert.ok(questions(w)[0].body.includes(`The rule for this kind of hold: ${HOLDS['screen-path'].rule}`));
});

test('AC7.1: a grant put on before merge-grants-from holds and asks merge it', async (t) => {
  const w = await opened(t, { granted: false });
  grant(w, '2026-12-14T09:00:00Z');
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-merge-grant']);
  assert.strictEqual(merges(w).length, 0);
  const q = questions(w)[0].body;
  assert.ok(q.includes('CI is green and the pull request is open; merge it?'), q);
  assert.ok(q.includes("auto:merge was put on 2026-12-14, before the card's merge-grants-from 2026-12-15"), q);
  assert.deepStrictEqual(w.cp().question.offers, ['merge', 'change', 'stop']);
});

test('a conflict with main closes the pull request and sends the item back to Build on a fresh branch', async (t) => {
  const w = await opened(t);
  const old = w.cp();
  // the default branch moves on while the pull request waits
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  const trunk = w.remoteBranch('trunk');
  w.pulls.get(PR).mergeable = false;
  w.pulls.get(PR).mergeableState = 'dirty';
  ciRun(w);
  w.queue.push(edit('src/a.js', 'redone'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(merges(w).length, 0);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.step, e.reason]), [['facts', 'conflict']]);
  const input = w.launches[1].input;
  assert.ok(input.includes('This change conflicts with the default branch in: src/a.js. Make the same change on the default branch as it is now. The earlier change was:'), input);
  assert.ok(input.includes('+// the change'), 'the earlier diff follows');
  const cp = w.cp();
  assert.strictEqual(cp.branch, 'item/7-2');
  assert.strictEqual(cp.base, trunk);
  assert.strictEqual(w.remoteBranch('item/7-1'), old.commit, 'the old branch is kept');
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${cp.commit}^`), trunk, 'the new commit is made on the default branch as it is now');
  assert.deepStrictEqual([cp.pr, cp.allowed], [null, null]);
  assert.deepStrictEqual(w.pushes.filter((p) => p.open.length > 0), []);
});

test('removing auto:build stops the item at the next merge step with the end of every stop', async (t) => {
  const w = await opened(t);
  const cp = w.cp();
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD);
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
  assert.deepStrictEqual(kinds(w, 'stopped').map((e) => [e.station, e.step, e.reason]), [['merge', 'ci', 'grant-removed']]);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.strictEqual(w.comments.filter((c) => c.body.includes(`<!-- engine-end widgets#7 ${cp.branch} -->`)).length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
  assert.strictEqual(w.labels.filter((l) => l.method === 'DELETE' && l.label === LABELS.READY).length, 0, 'a removed grant keeps ready');
  assert.strictEqual(merges(w).length, 0);
});

test('a checkpoint left with ending (a release that failed) finishes on the next run, with no second stopped event or comment', async (t) => {
  const w = await opened(t);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD);
  const blob = w.blobs.get('claims/issue-7.json');
  w.blobs.set('claims/issue-7.json', { ...blob, content: 'not json' });
  assert.strictEqual((await go(w)).end, 'stopped');
  assert.ok(fs.existsSync(w.itemDir), 'the folder stays while the claim does');
  assert.strictEqual(w.cp().ending, 'grant-removed');
  w.blobs.set('claims/issue-7.json', blob);
  issue.labels.push(LABELS.AUTO_BUILD); // the repeat ends what was begun, whatever the labels say now
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(kinds(w, 'stopped').length, 1);
  assert.strictEqual(w.comments.filter((c) => c.body.includes('<!-- engine-end widgets#7')).length, 1);
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
});

test('clean-up removes the working copy and the branch and releases the claim; the item waits at Accept', async (t) => {
  const w = await opened(t);
  const branch = w.cp().branch;
  ciRun(w);
  assert.strictEqual((await go(w)).end, 'merged');
  assert.strictEqual(fs.existsSync(w.workDir), false);
  assert.ok(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')), 'the checkpoint stays for Accept');
  assert.strictEqual(w.remoteBranch(branch), null);
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
  assert.ok(w.labels.some((l) => l.method === 'DELETE' && l.label === 'bot:in-progress'));
  assert.strictEqual(last(w), 'merge · clean-up');
  const writes = w.writes.length;
  const again = await go(w);
  assert.deepStrictEqual([again.end, again.text, again.before], ['merged', 'merged; waiting at Accept', true]);
  assert.strictEqual(w.writes.length, writes, 'waiting at Accept writes nothing');
});

test('land pins the head sha: a moved head is not merged', async (t) => {
  const w = await opened(t);
  ciRun(w);
  // the head moves after the facts passed and before land
  const deps = { between: () => { if (fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) && last(w) === 'merge · facts') w.pulls.get(PR).headSha = 'c'.repeat(40); } };
  const r = await go(w, { deps });
  assert.notStrictEqual(r.end, 'merged');
  assert.strictEqual(merges(w).length, 0);
  assert.strictEqual(w.pulls.get(PR).merged, undefined);
  assert.notStrictEqual(last(w), 'merge · land');
});

test('a head that moves during the merge call (409) is not merged and does not loop', async (t) => {
  const w = await opened(t);
  ciRun(w);
  w.pulls.get(PR).headAtMerge = 'c'.repeat(40);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(merges(w).length, 1, 'one refused call, not a loop of them');
  assert.strictEqual(w.pulls.get(PR).merged, undefined);
});

test('a merge GitHub refuses (405) is a fault of the setup at merge · land, never a trip back', async (t) => {
  const w = await opened(t);
  ciRun(w);
  w.mergeRefused = 'Required status check "lint" is expected.';
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(kinds(w, 'sent-back').length, 0);
  const wait = kinds(w, 'waiting').pop();
  assert.deepStrictEqual([wait.station, wait.step], ['merge', 'land']);
  assert.match(wait.text, /Required status check/);
  assert.strictEqual(last(w), 'merge · facts');
});

// ---- fix round 1 ----

// An exec that throws once, at the first git call `when` names: a kill there.
const dyingExec = (w, when) => { let done = false; return (file, args, o) => { if (!done && file === 'git' && when(args)) { done = true; throw new Error('killed here'); } return w.exec(file, args, o); }; };

test('a kill between the conflict trip\'s close and its move: the next run finishes the trip, with no wait', async (t) => {
  const w = await opened(t);
  w.pulls.get(PR).mergeable = false;
  w.pulls.get(PR).mergeableState = 'dirty';
  ciRun(w);
  const killed = await go(w, { deps: { exec: dyingExec(w, (args) => args.includes('clone')) } });
  assert.notStrictEqual(killed.end, 'tested');
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.deepStrictEqual([last(w), w.cp().pr], ['merge · ci', PR], 'the kill left the move undone');
  w.queue.push(edit('src/a.js', 'redone'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.step, e.reason]), [['facts', 'conflict']]);
  assert.strictEqual(w.cp().branch, 'item/7-2');
  assert.strictEqual(kinds(w, 'waiting').length, 0);
  assert.strictEqual(w.pullPatches.length, 1, 'the pull request is closed once');
  assert.ok(w.launches[1].input.includes('This change conflicts with the default branch in: src/a.js.'));
});

test('a kill between the ci-red trip\'s close and its move: the next run repeats the trip, with no wait', async (t) => {
  const w = await opened(t);
  ciRun(w, { conclusion: 'failure' });
  w.logs.set(JOB, 'not ok 1 - boom\n');
  const killed = await go(w, { deps: { exec: dyingExec(w, (args) => args.includes('HEAD^{tree}')) } });
  assert.notStrictEqual(killed.end, 'tested');
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.deepStrictEqual([last(w), w.cp().pr], ['merge · open', PR]);
  w.queue.push(edit('src/a.js', 'mended'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.step, e.reason]), [['ci', 'ci-red']]);
  assert.strictEqual(kinds(w, 'waiting').length, 0);
  assert.strictEqual(w.pullPatches.length, 1, 'the pull request is closed once');
  assert.ok(w.launches[1].input.includes('not ok 1 - boom'));
});

test('a pull request merged before land\'s move is recorded at land even when auto:build was removed since', async (t) => {
  const w = await opened(t);
  ciRun(w);
  // a kill between a merge call that went through and its move: the pull request is merged, the checkpoint at merge · facts
  const between = () => {
    if (!fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) || last(w) !== 'merge · facts') return;
    Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergeCommit: 'd'.repeat(40) });
    const issue = w.issues.get(7);
    issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD);
  };
  const r = await go(w, { deps: { between } });
  assert.strictEqual(r.end, 'merged', JSON.stringify(r));
  assert.strictEqual(w.cp().mergeCommit, 'd'.repeat(40));
  assert.strictEqual(kinds(w, 'stopped').length, 0);
  assert.strictEqual(merges(w).length, 0);
});

test('the pull request\'s title and body and the squash title are scrubbed of this machine\'s paths', async (t) => {
  const home = os.homedir();
  const w = await opened(t, { title: `Fix ${home}/notes` });
  ciRun(w);
  assert.strictEqual((await go(w)).end, 'merged');
  const f = opens(w)[0].fields;
  assert.strictEqual(f.title, 'Fix ~/notes (#7)');
  assert.ok(!f.body.includes(home));
  assert.strictEqual(merges(w)[0].fields.commit_title, 'Fix ~/notes (#7)');
});

test('an end repeated from ending closes the setup wait the failed end left', async (t) => {
  const w = await opened(t);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD);
  w.commentsDown = true;
  const r1 = await go(w);
  assert.deepStrictEqual([r1.end, r1.reason], ['waiting', 'setup']);
  assert.ok(readWaiting(w.dir)['setup:acme/widgets#7'], 'the failed end waits on the setup');
  w.commentsDown = false;
  assert.strictEqual((await go(w)).end, 'stopped');
  assert.strictEqual(readWaiting(w.dir)['setup:acme/widgets#7'], undefined);
});

// ---- fix round 2 ----

const closes = (w) => w.writes.filter((x) => x.method === 'PATCH' && /\/pulls\/\d+$/.test(x.path));

test('an open pull request GitHub has not worked out a conflict for waits at facts: no trip, no close, no merge', async (t) => {
  const w = await opened(t);
  w.pulls.get(PR).mergeable = null;
  w.pulls.get(PR).mergeableState = 'unknown';
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason, r.text], ['waiting', 'ci', 'GitHub has not worked out whether the pull request conflicts yet']);
  assert.strictEqual(kinds(w, 'sent-back').length, 0);
  assert.deepStrictEqual([closes(w).length, merges(w).length], [0, 0]);
  assert.strictEqual(last(w), 'merge · ci');
  assert.strictEqual(w.pulls.get(PR).state, 'open');
});

test('a closed and merged pull request at facts is not a conflict trip: no trip back, no close', async (t) => {
  const w = await opened(t);
  ciRun(w);
  // merged by hand while the item waited at ci (Task 10's hand actions own what that means)
  Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergeCommit: 'd'.repeat(40) });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], 'GitHub reports no mergeability for a closed pull request: the undecided-conflict wait');
  assert.strictEqual(kinds(w, 'sent-back').length, 0);
  assert.deepStrictEqual([closes(w).length, merges(w).length], [0, 0]);
  assert.strictEqual(w.cp().branch, 'item/7-1');
});
