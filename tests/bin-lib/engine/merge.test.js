'use strict';
// The Merge station (#6386, Task 9): open, ci, facts, land, clean-up, over the engine world (real git, fake GitHub).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const { HOLDS, RAN_RULE } = require(path.join(LIB, 'engine', 'holds'));
const { WORDS } = require(path.join(LIB, 'engine', 'answers'));
const merge = require(path.join(LIB, 'engine', 'merge'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { readWaiting } = require(path.join(LIB, 'engine', 'events'));
const { pathScrubber } = require(path.join(LIB, 'engine', 'item-state'));
const { cut } = require('./cut-text');
const { NoCredentialError } = require(path.join(LIB, 'engine', 'claim'));
const { PUSH_REFUSED_SUFFIX } = require(path.join(LIB, 'engine', 'item-state'));
const os = require('node:os');
const { world, runWith, cliDeps, cardText, goodIssue, MACHINE_ID, SLUG } = require('./engine-world');
const engine = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'engine.js'));

const { GH_CAP, bounded, go, edit, FINDINGS, RUN, JOB, PR, opens, kinds, last } = require('./merge-harness');
const { trunkCommit } = require('./run-item-harness');
const baseState = require(path.join(LIB, 'engine', 'base-state'));

const merges = (w) => w.writes.filter((x) => x.method === 'PUT' && /\/pulls\/\d+\/merge$/.test(x.path));
const questions = (w) => w.comments.filter((c) => c.body.includes('<!-- engine-question'));
const closingComments = (w) => w.comments.filter((c) => c.body.startsWith('The engine has stopped this item: '));
// a claim whose write fails while it still reads as this machine's: its release fails, and the end keeps the folder
const claimWriteDown = (w) => ({ ...w.github, api: (args, call) => (args.includes('--method') && args.some((a) => /\/contents\/claims\//.test(a)) ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args, call)) });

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
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...cp, reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends }));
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
    [{ ...at('review', 'read'), reviewed: true }, at('merge', 'open'), at('merge', 'ci'), at('merge', 'facts'), at('merge', 'land'), at('merge', 'clean-up'), at('test', 'affected'), at('review', 'read', 0), at('review', 'read')].map(merge.phaseOfMerge),
    ['open', 'ci', 'facts', 'land', 'clean-up', 'accept', null, null, null],
  );
  assert.strictEqual(merge.mergeReady({ ...at('review', 'read', 2, [{ outcome: 'ended' }]), reviewed: true }), true);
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
  assert.deepStrictEqual([cp.pr, cp.ciOnMain, cp.allowed, cp.roundTrips, cp.reviewed], [null, null, null, 1, false]);
  assert.deepStrictEqual(w.pushes.filter((p) => p.open.length > 0), [], 'the mended commit is pushed with no pull request open');
  assert.strictEqual(merges(w).length, 0);
});

test('AC5.1: a red CI run\'s long log hands the next worker its failure blocks', async (t) => {
  const w = await opened(t);
  ciRun(w, { conclusion: 'failure' });
  const stamp = (l) => `2026-12-03T10:56:40.8530039Z ${l}`;
  const lines = ['not ok 1 - the pinned test', '  ---', "  location: '/home/runner/work/claude-tweaks/claude-tweaks/tests/x.test.js:12:1'", '  error: |-', '    expected 1 to equal 2', '  ...'];
  for (let i = 0; i < 3000; i++) lines.push(`ok ${i + 2} - passing noise line number ${i}`);
  lines.push('# fail 1');
  const log = lines.map(stamp).join('\n');
  assert.ok(log.length > 20000, 'the log is longer than commandOutput (20000 in process.json)');
  w.logs.set(JOB, log);
  w.queue.push(edit('src/a.js', 'mended'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested');
  const input = w.launches[1].input;
  assert.ok(input.includes('not ok 1 - the pinned test'), 'the not ok line reaches the worker');
  assert.ok(input.includes("location: '/home/runner/work/claude-tweaks/claude-tweaks/tests/x.test.js:12:1'"), 'its location line reaches the worker');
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
  assert.deepStrictEqual(w.cp().question.offers, ['run-again', 'change', 'stop']);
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
  assert.deepStrictEqual([r.end, r.text], ['merged', `merged as ${w.pulls.get(PR).mergeCommit.slice(0, 7)} (pull request #50); acceptance is asked on the issue`]);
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
  assert.ok(q.startsWith('Held at Merge · widgets #7 · a granted item changed a guarded file\n  1 guarded file: `.github/workflows/test.yml`\n  pull request #50, open\n'), q);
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

const screensCard = (w, glob) => { const card = w.files.get('.claude-tweaks/project-card.yml'); w.files.set('.claude-tweaks/project-card.yml', { ...card, text: card.text.replace('screens: []', `screens:\n  - ${glob}`) }); };

test('AC16.2: land records the diff\'s screen files beside the guarded ones, [] on a clean diff, judged by the card before the merge', async (t) => {
  const w = await opened(t);
  screensCard(w, 'src/**');
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'screen-path');
  assert.strictEqual(w.cp().screenTouched, undefined, 'a held facts pass records nothing');
  comment(w, '/answer merge');
  const CARD = '.claude-tweaks/project-card.yml';
  // the merge brings the change's own edit of the card: no screens glob is left on the default branch afterwards
  w.onMerge = () => w.files.set(CARD, { ...w.files.get(CARD), text: w.files.get(CARD).text.replace(/^screens:[\s\S]*?\n(?=\S)/m, 'screens: []\n') });
  assert.strictEqual((await go(w)).end, 'merged');
  const cp = w.cp();
  assert.ok(Array.isArray(cp.screenTouched) && cp.screenTouched.length > 0 && cp.screenTouched.every((f) => f.startsWith('src/')), JSON.stringify(cp.screenTouched));
  assert.deepStrictEqual(cp.guardedTouched, [], 'a screen file is not a guarded one');
  const clean = await opened(t);
  ciRun(clean);
  assert.strictEqual((await go(clean)).end, 'merged');
  assert.deepStrictEqual([clean.cp().guardedTouched, clean.cp().screenTouched], [[], []]);
});

test('AC16.2: files that cannot be read at land record neither list, with one line saying so', async (t) => {
  const w = await opened(t);
  screensCard(w, 'src/**');
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'screen-path');
  comment(w, '/answer merge');
  const api = (args, call) => (args.some((a) => /\/pulls\/50\/files$/.test(a)) && w.cp().last.step === 'facts' ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args, call));
  w.lines.length = 0;
  assert.strictEqual((await go(w, { ctx: { github: { ...w.github, api } } })).end, 'merged');
  assert.deepStrictEqual([w.cp().guardedTouched, w.cp().screenTouched], [null, null]);
  assert.strictEqual(w.lines.filter((l) => l.includes('the files of pull request #50 could not be read')).length, 1, w.lines.join('\n'));
});

test('a file name in a facts row posts inside a code span: a #N in it links nothing', async (t) => {
  const w = await opened(t, { file: 'notes/#12.md' });
  const card = w.files.get('.claude-tweaks/project-card.yml');
  w.files.set('.claude-tweaks/project-card.yml', { ...card, text: card.text.replace('screens: []', 'screens:\n  - notes/**') });
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'screen-path');
  const q = questions(w)[0].body;
  assert.ok(q.includes('\n  1 screen path: `notes/#12.md`\n'), q);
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

test('AC7.2: a grant put on by an account without admin rights holds and asks merge it', async (t) => {
  const w = await opened(t, { granted: false });
  const issue = w.issues.get(7);
  issue.labels = [...issue.labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'dev', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
  w.permissions.dev = 'write';
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-merge-grant']);
  assert.strictEqual(merges(w).length, 0);
  const q = questions(w)[0].body;
  assert.ok(q.includes('CI is green and the pull request is open; merge it?'), q);
  assert.ok(q.includes('auto:merge was put on by an account without admin rights'), q);
  assert.ok(!/\bdev\b/.test(q), 'the question names no account');
  assert.deepStrictEqual(w.cp().question.offers, ['merge', 'change', 'stop']);
});

test('AC8.1: an admin put auto:merge on and a non-admin took it off: the issue no longer carries it and the grant fact still passes', async (t) => {
  const w = await opened(t);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_MERGE);
  w.events_.push({ id: 2, event: 'unlabeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'dev', type: 'User' }, created_at: '2026-12-17T09:00:00Z' });
  w.permissions.dev = 'write';
  ciRun(w);
  const r = await go(w);
  assert.strictEqual(r.end, 'merged', JSON.stringify(r));
  const row = w.lines.find((l) => /^#7 {2}granted to merge/.test(l));
  assert.ok(row && /yes/.test(row) && row.includes('taken off since by an account without admin rights, not counted'), String(row));
});

test('AC19.2: an auto:merge put on under the engine\'s own login is not counted, whatever GitHub reports for that login', async (t) => {
  const w = await opened(t, { granted: false });
  const issue = w.issues.get(7);
  issue.labels = [...issue.labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'engine-bot', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
  w.permissions['engine-bot'] = 'admin';
  // an earlier change by a person, so the probe below sees the permission reads that do happen
  w.events_.push({ id: 0, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'dev', type: 'User' }, created_at: '2026-12-15T09:00:00Z' });
  w.permissions.dev = 'write';
  ciRun(w);
  const asked = [];
  const github = { ...w.github, api: (args, call) => { if (args.some((a) => /\/collaborators\/[^/]+\/permission$/.test(a))) asked.push(args.join(' ')); return w.github.api(args, call); } };
  const r = await go(w, { ctx: { github } });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-merge-grant']);
  assert.strictEqual(merges(w).length, 0);
  assert.ok(questions(w)[0].body.includes('auto:merge was put on by an account without admin rights'), questions(w)[0].body);
  assert.ok(asked.some((a) => a.includes('/dev/')), 'the probe sees the permission reads that do happen');
  assert.ok(!asked.some((a) => a.includes('engine-bot')), `the engine's login was asked about: ${asked.join(', ')}`);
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

test('a pull request that conflicts when it opens starts no CI run: the conflict trip, not a wait or a no-ci-run hold', async (t) => {
  const w = await opened(t);
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  Object.assign(w.pulls.get(PR), { mergeable: false, mergeableState: 'dirty' });
  w.queue.push(edit('src/a.js', 'redone'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.step, e.reason]), [['ci', 'conflict']]);
  assert.deepStrictEqual([kinds(w, 'held').length, kinds(w, 'waiting').length, merges(w).length], [0, 0, 0]);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.strictEqual(w.cp().branch, 'item/7-2');
  assert.ok(w.launches[1].input.includes('This change conflicts with the default branch in: src/a.js.'), w.launches[1].input);
});

test('a kill after the conflict trip closed the pull request at ci and before its move: the repeat finishes the trip, no no-ci-run hold', async (t) => {
  const w = await opened(t);
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  // the engine's own close (the fake's viewer), mergeable null as GitHub reports it for a closed pull request, no run, `last` still at ci's start
  w.pulls.get(PR).state = 'closed';
  w.prEvents.set(PR, [{ id: 7, event: 'closed', actor: { login: 'engine-bot', type: 'Bot' }, created_at: new Date(w.now).toISOString() }]);
  w.tick(11 * 60 * 1000);
  w.allowance(); // read again at the new time: the Build the trip starts needs a fresh allowance file
  w.queue.push(edit('src/a.js', 'redone'));
  assert.strictEqual(last(w), 'merge · open');
  const r = await go(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.step, e.reason]), [['ci', 'conflict']]);
  assert.deepStrictEqual([kinds(w, 'held').length, kinds(w, 'waiting').length, merges(w).length], [0, 0, 0]);
  assert.strictEqual(w.cp().branch, 'item/7-2');
});

test('removing auto:build stops the item at the next merge step with the end of every stop', async (t) => {
  const w = await opened(t);
  const cp = w.cp();
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD);
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
  assert.deepStrictEqual(kinds(w, 'stopped').map((e) => [e.station, e.step, e.reason]), [['merge', 'open', 'grant-removed']]);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.strictEqual(closingComments(w).length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
  assert.strictEqual(w.labels.filter((l) => l.method === 'DELETE' && l.label === LABELS.READY).length, 0, 'a removed grant keeps ready');
  assert.strictEqual(merges(w).length, 0);
});

test('a checkpoint left with ending (a release that failed) finishes on the next run, with no second stopped event or comment', async (t) => {
  const w = await opened(t);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD);
  assert.strictEqual((await go(w, { ctx: { github: claimWriteDown(w) } })).end, 'stopped');
  assert.ok(fs.existsSync(w.itemDir), 'the folder stays while the claim does');
  assert.deepStrictEqual(w.cp().ending, { reason: 'grant-removed', commented: true });
  issue.labels.push(LABELS.AUTO_BUILD); // the repeat ends what was begun, whatever the labels say now
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(kinds(w, 'stopped').length, 1);
  assert.strictEqual(closingComments(w).length, 1);
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
});

test('clean-up removes the working copy and the branch and releases the claim; the item waits at Accept', async (t) => {
  const w = await opened(t);
  w.labelsTrack = true; // the issue keeps the labels the engine writes, as GitHub does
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
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  const again = await go(w);
  // the clean-up went on into Accept in the first run (#6387): the second pass is the waiting pass
  assert.deepStrictEqual([again.end, again.text, again.before], ['held', 'waiting at Accept for your answer on the issue', true]);
  assert.strictEqual(w.writes.length, writes, 'waiting at Accept writes nothing');
});

test('a failed claim release or branch delete at clean-up is repeated by the next run before the item waits at Accept', async (t) => {
  await t.test('the claim release', async (tt) => {
    const w = await opened(tt);
    ciRun(w);
    const blob = w.blobs.get('claims/issue-7.json');
    w.blobs.set('claims/issue-7.json', { ...blob, content: 'not json' });
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
    assert.match(r.text, /clean-up is repeated on the next run/);
    assert.strictEqual(last(w), 'merge · land', 'clean-up is not recorded finished');
    w.blobs.set('claims/issue-7.json', blob);
    const again = await go(w);
    assert.deepStrictEqual([again.end, last(w)], ['merged', 'merge · clean-up']);
    assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
    assert.strictEqual(kinds(w, 'finished').filter((e) => e.step === 'clean-up').length, 1);
  });
  await t.test('the branch delete', async (tt) => {
    const w = await opened(tt);
    const { branch } = w.cp();
    ciRun(w);
    let down = true;
    const github = { ...w.github, api: (args, call) => (down && args.includes('DELETE') && args.some((a) => /\/git\/refs\/heads\//.test(a)) ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args, call)) };
    const r = await go(w, { ctx: { github } });
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
    assert.deepStrictEqual([last(w), Boolean(w.remoteBranch(branch))], ['merge · land', true]);
    down = false;
    assert.strictEqual((await go(w, { ctx: { github } })).end, 'merged');
    assert.deepStrictEqual([last(w), w.remoteBranch(branch)], ['merge · clean-up', null]);
  });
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
  assert.deepStrictEqual([w.cp().guardedTouched, w.cp().screenTouched], [null, null], 'a moved head clears both lists');
});

test('AC16.3: a 409 whose head reads as moved afterwards clears both lists and checks the facts again', async (t) => {
  const w = await opened(t);
  ciRun(w);
  w.pulls.get(PR).headAtMerge = 'c'.repeat(40);
  // the head really moved during the call: it reads as moved once the 409 is back
  const api = (args, call) => {
    const r = w.github.api(args, call);
    if (args.includes('PUT') && args.some((a) => /\/pulls\/50\/merge$/.test(a))) w.pulls.get(PR).headSha = 'c'.repeat(40);
    return r;
  };
  await go(w, { ctx: { github: { ...w.github, api } } });
  assert.strictEqual(merges(w).length, 1);
  assert.deepStrictEqual([w.cp().guardedTouched, w.cp().screenTouched], [null, null], 'a moved head clears both lists');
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
  const commitTitle = merges(w)[0].fields.commit_title;
  assert.ok(!f.body.includes(home));
  const whole = `Fix ${home}/notes`;
  if (whole.length <= 115) {
    assert.strictEqual(f.title, 'Fix ~/notes (#7)');
    assert.strictEqual(commitTitle, 'Fix ~/notes (#7)');
  } else {
    // a long home folder: the title is cut at 115 characters before it is scrubbed, so the cut path is what the scrubber sees
    const expected = `${pathScrubber(null, { engineFolder: false })(cut(whole, 115))} (#7)`;
    for (const title of [f.title, commitTitle]) {
      assert.ok(!title.includes(home), title);
      assert.ok(title.endsWith(' (#7)'), title);
      assert.strictEqual(title, expected);
    }
  }
});

test('an end whose closing comment failed is repeated from ending, posts it once and ends the waits', async (t) => {
  const w = await opened(t);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD);
  w.commentsDown = true;
  const r1 = await go(w);
  assert.deepStrictEqual([r1.end, r1.reason], ['stopped', 'grant-removed']);
  assert.ok(fs.existsSync(w.itemDir), 'the checkpoint is what the repeat posts from');
  // a repeat whose credential cannot be read when it posts: a fault of the setup, which waits at the checkpoint
  w.commentsDown = false;
  const noCredential = { ...w.github, api: (args, call) => { if (args.includes('POST') && args.some((a) => /\/comments$/.test(a))) throw new NoCredentialError('the keychain has no item'); return w.github.api(args, call); } };
  assert.strictEqual((await go(w, { ctx: { github: noCredential } })).end, 'waiting');
  assert.ok(readWaiting(w.dir)['setup:acme/widgets#7'], 'the setup wait the repeat ends is open before it');
  assert.strictEqual((await go(w)).end, 'stopped');
  assert.strictEqual(closingComments(w).length, 1);
  assert.strictEqual(kinds(w, 'stopped').length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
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
  // merged by an account whose word does not count (no merged_by here) while the item waited at ci
  Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergeCommit: 'd'.repeat(40) });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], 'a fault of the setup naming it, never an endless wait for GitHub');
  assert.match(r.text, /^pull request #50 was merged, not by the engine and not by an account with admin rights/);
  assert.strictEqual(kinds(w, 'sent-back').length, 0);
  assert.deepStrictEqual([closes(w).length, merges(w).length], [0, 0]);
  assert.strictEqual(w.cp().branch, 'item/7-1');
});

// ---- carrying answers out (Task 10) ----

const GUARDED = '.github/workflows/test.yml';
const BOSS = { login: 'boss', type: 'User' };
// A comment on the issue; `boss` is the admin grant() names.
const comment = (w, body, login = 'boss', type = 'User') => { const id = ++w.commentIds; w.comments.push({ number: 7, id, login, type, body }); return id; };
const replies = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes('<!-- engine-reply')).map((c) => c.body.split('\n')[0]);
const decisions = (w) => kinds(w, 'decided').map((e) => [e.decision, e.by]);
const readyRemoved = (w) => w.labels.filter((l) => l.method === 'DELETE' && l.label === LABELS.READY).length;
const openPushes = (w) => w.pushes.filter((p) => p.open.length > 0);

// Held at facts for a guarded file, the pull request open and its CI green.
async function heldGuarded(t, opts = {}) {
  const w = await opened(t, { file: GUARDED, ...opts });
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  return w;
}


test('the facts pass that goes on to land records the diff\'s guarded files, as the fact reads them, including one a merge answer allowed', async (t) => {
  const w = await opened(t, { file: GUARDED });
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'guarded-file');
  assert.strictEqual(w.cp().guardedTouched, undefined, 'a held facts pass records nothing');
  comment(w, '/answer merge');
  assert.strictEqual((await go(w)).end, 'merged');
  assert.deepStrictEqual(w.cp().guardedTouched, [GUARDED]);
  assert.strictEqual(w.cp().squashedByEngine, true, 'the engine made the squash');
  const clean = await opened(t);
  ciRun(clean);
  assert.strictEqual((await go(clean)).end, 'merged');
  assert.deepStrictEqual(clean.cp().guardedTouched, []);
});

const CARD_FILE = '.claude-tweaks/project-card.yml';
const noCardGuards = (w) => w.files.set(CARD_FILE, { ...w.files.get(CARD_FILE), text: w.files.get(CARD_FILE).text.replace(/^guarded:[\s\S]*?\n(?=\S)/m, 'guarded: []\n') });

test('AC2.1 AC2.2 AC2.3: under a card that guards nothing, a change to the engine\'s own code or to the card is held guarded-file naming the path', async (t) => {
  for (const file of ['plugin/bin/lib/engine/facts.js', CARD_FILE]) {
    await t.test(file, async (tt) => {
      const w = await opened(tt, { file });
      noCardGuards(w);
      assert.ok(w.files.get(CARD_FILE).text.includes('guarded: []'));
      ciRun(w);
      const r = await go(w);
      assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file'], JSON.stringify(r));
      assert.ok(questions(w)[0].body.includes(`1 guarded file: \`${file}\``), questions(w)[0].body);
      assert.strictEqual(merges(w).length, 0);
    });
  }
});

// Held at facts for a file of the engine's own list under a card that guards nothing, answered merge after main moved: the branch
// is brought up to date and the new pull request waits on CI, so the next facts pass reads the answer.
async function engineFileAnswered(t, file) {
  const w = await opened(t, { file });
  noCardGuards(w);
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'guarded-file');
  trunkCommit(w);
  comment(w, '/answer merge');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  return w;
}
const newRunGreen = (w) => {
  w.runs.push({ id: RUN + 1, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN + 1, [{ id: JOB + 1, name: 'test', status: 'completed', conclusion: 'success' }]);
};

test('AC3.1 AC4.1: after a merge answer the guarded fact passes as allowed by the answer, the engine\'s own file lands and is recorded', async (t) => {
  const FILE = 'plugin/engine/process.json';
  const w = await engineFileAnswered(t, FILE);
  newRunGreen(w);
  w.lines.length = 0;
  assert.strictEqual((await go(w)).end, 'merged');
  assert.ok(w.lines.some((l) => /no guarded file\s+yes\s+\(allowed by your answer\)/.test(l)), w.lines.join('\n'));
  assert.deepStrictEqual(w.cp().allowed.reasons, ['guarded-file']);
  assert.deepStrictEqual(w.cp().guardedTouched, [FILE]);
  assert.strictEqual(merges(w).length, 1);
});

test('AC3.2: a change to the same engine file after the merge answer is asked again, the hash covering the engine\'s list', async (t) => {
  const FILE = 'plugin/engine/process.json';
  const w = await engineFileAnswered(t, FILE);
  // the file's patch changes before the next facts pass
  w.pulls.get(w.cp().pr).files = [{ filename: FILE, patch: '@@ a different change', sha: null }];
  newRunGreen(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file'], JSON.stringify(r));
  assert.strictEqual(merges(w).length, 0);
  assert.strictEqual(questions(w).length, 2);
});

test('guardedTouched is judged by the card before the merge: a change that edits the guarded list is not judged by its own edit', async (t) => {
  const w = await opened(t, { file: GUARDED });
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'guarded-file');
  comment(w, '/answer merge');
  const CARD = '.claude-tweaks/project-card.yml';
  // the merge brings the change's own edit of the card: no guarded glob is left on the default branch afterwards
  w.onMerge = () => noCardGuards(w);
  assert.strictEqual((await go(w)).end, 'merged');
  assert.ok(w.files.get(CARD).text.includes('guarded: []'), 'the hook rewrote the card after the merge');
  assert.deepStrictEqual(w.cp().guardedTouched, [GUARDED]);
});

test('the pull request files that cannot be read at land record no guarded list, say so in one line, and the item still lands', async (t) => {
  const w = await opened(t, { file: GUARDED });
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'guarded-file');
  comment(w, '/answer merge');
  // the files read at land only (the facts pass is done): GitHub answers 502
  const api = (args, call) => (args.some((a) => /\/pulls\/50\/files$/.test(a)) && w.cp().last.step === 'facts' ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args, call));
  w.lines.length = 0;
  assert.strictEqual((await go(w, { ctx: { github: { ...w.github, api } } })).end, 'merged');
  assert.strictEqual(w.cp().guardedTouched, null);
  assert.strictEqual(merges(w).length, 1);
  assert.strictEqual(w.lines.filter((l) => l.includes('the files of pull request #50 could not be read')).length, 1, w.lines.join('\n'));
});

test('guardedOf: a throw that is not GitHub\'s goes on up', async (t) => {
  const w = await opened(t, { file: GUARDED });
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'guarded-file');
  comment(w, '/answer merge');
  const api = (args, call) => { if (args.some((a) => /\/pulls\/50\/files$/.test(a)) && w.cp().last.step === 'facts') throw new TypeError('a fault of the code'); return w.github.api(args, call); };
  const r = await go(w, { ctx: { github: { ...w.github, api } } });
  // a fault of the code ends the run as one, not as a list "not recorded"
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'error'], JSON.stringify(r));
  assert.match(r.text, /a fault of the code/);
  assert.strictEqual(merges(w).length, 0);
});

test('a kill between the merge call and land\'s move keeps the guarded list read before the call', async (t) => {
  const w = await opened(t, { file: GUARDED });
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'guarded-file');
  comment(w, '/answer merge');
  let kills = 0;
  const api = (args, call) => {
    const r = w.github.api(args, call);
    if (kills === 0 && args.includes('PUT') && args.some((a) => /\/pulls\/50\/merge$/.test(a))) { kills++; throw new Error('killed after the squash'); }
    return r;
  };
  await go(w, { ctx: { github: { ...w.github, api } } }).catch(() => null);
  assert.strictEqual(kills, 1);
  assert.strictEqual(w.pulls.get(PR).merged, true);
  assert.strictEqual(last(w), 'merge · facts', 'killed before the move');
  // the card on main is changed afterwards: the list is not read again
  const CARD = '.claude-tweaks/project-card.yml';
  noCardGuards(w);
  assert.strictEqual((await go(w)).end, 'merged');
  assert.deepStrictEqual(w.cp().guardedTouched, [GUARDED]);
  assert.strictEqual(w.cp().squashedByEngine, false, 'found merged already: not counted as the engine\'s (fail closed)');
  assert.strictEqual(merges(w).length, 1, 'merged once');
});

test('AC2.2: a merge answer to a guarded-file hold lands it when main has not moved', async (t) => {
  const w = await heldGuarded(t);
  const commit = w.cp().commit;
  comment(w, '/answer merge');
  const r = await go(w);
  assert.strictEqual(r.end, 'merged', JSON.stringify(r));
  assert.deepStrictEqual(decisions(w), [['merge', 'maintainer']]);
  assert.deepStrictEqual(replies(w), ['Carried out: /answer merge.']);
  assert.deepStrictEqual([merges(w).length, merges(w)[0].fields.sha, opens(w).length], [1, commit, 1]);
  assert.strictEqual(questions(w).length, 1);
  assert.deepStrictEqual(w.cp().allowed.reasons, ['guarded-file']);
  assert.strictEqual(await go(w).then((x) => x.end), 'held', 'the item waits at Accept for its question (#6387)');
  assert.deepStrictEqual([decisions(w).length, replies(w).length], [1, 1], 'a later pass carries nothing out again');
});

test('AC2.2: a merge answer after main moved closes the pull request, brings the branch up to date and runs CI once more before landing', async (t) => {
  const w = await heldGuarded(t);
  const old = w.cp().commit;
  const trunk = trunkCommit(w);
  comment(w, '/answer merge');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  assert.deepStrictEqual([w.pulls.get(PR).state, w.pulls.get(PR + 1).state, w.cp().pr], ['closed', 'open', PR + 1]);
  const cp = w.cp();
  assert.notStrictEqual(cp.commit, old);
  assert.deepStrictEqual([w.sh(w.bare, 'rev-parse', `${cp.commit}^1`), w.sh(w.bare, 'rev-parse', `${cp.commit}^2`)], [old, trunk]);
  assert.strictEqual(w.remoteBranch(cp.branch), cp.commit);
  assert.deepStrictEqual(openPushes(w), [], 'nothing is pushed while a pull request is open');
  // the second CI run, on the brought-up-to-date commit, is the one checked
  w.runs.push({ id: RUN + 1, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: cp.commit, workflow: 'test.yml' });
  w.jobs.set(RUN + 1, [{ id: JOB + 1, name: 'test', status: 'completed', conclusion: 'success' }]);
  const landed = await go(w);
  assert.strictEqual(landed.end, 'merged', JSON.stringify(landed));
  assert.ok(w.lines.some((l) => l.includes('run 4412, job test, on this commit')), w.lines.join('\n'));
  assert.ok(w.lines.some((l) => /no guarded file\s+yes\s+\(allowed by your answer\)/.test(l)), w.lines.join('\n'));
  assert.deepStrictEqual([opens(w).length, questions(w).length, merges(w).length], [2, 1, 1]);
  assert.deepStrictEqual([merges(w)[0].path.endsWith(`/pulls/${PR + 1}/merge`), merges(w)[0].fields.sha], [true, cp.commit]);
  assert.deepStrictEqual(decisions(w), [['merge', 'maintainer']]);
  assert.deepStrictEqual(openPushes(w), []);
});

const baseTest = require(path.join(LIB, 'engine', 'base-test'));
const { engineVersion } = require(path.join(LIB, 'engine', 'files'));
// A recorded base verdict, as compareWithBase writes it: the key's command is the one the item's Test step runs on its base,
// read from the project card the world committed (as the engine admitted it), not typed again here.
function seedVerdict(w, base, outcome) {
  const command = baseTest.baselineCommand(checkpoint.readAdmit(w.itemDir).projectCard);
  assert.strictEqual(typeof command, 'string');
  baseTest.record(w.dir, { repo: SLUG, base, command, version: engineVersion() }, { outcome, lines: outcome === 'failed' ? ['not ok 1 - x'] : [] }, Date.parse('2026-12-16T09:00:00Z'));
}

test('AC1.1: a merge answer whose update merged main moves base and refs/engine/base to the merge\'s second parent', async (t) => {
  const w = await heldGuarded(t);
  const trunk = trunkCommit(w);
  comment(w, '/answer merge');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  const cp = w.cp();
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${cp.commit}^2`), trunk);
  assert.deepStrictEqual([cp.base, w.sh(w.workDir, 'rev-parse', 'refs/engine/base')], [trunk, trunk]);
});

// AC2.1, two halves: after the merge answer and a ci-red trip back, the next failed Test reads the merged base's verdict. The old
// base carries the opposite verdict, so a base left behind gives the other outcome.
async function mergedThenRedCi(t, { oldVerdict, mergedVerdict }) {
  const w = await heldGuarded(t);
  const oldBase = w.cp().base;
  const trunk = trunkCommit(w);
  comment(w, '/answer merge');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  seedVerdict(w, oldBase, oldVerdict);
  seedVerdict(w, trunk, mergedVerdict);
  w.runs.push({ id: RUN + 1, event: 'pull_request', status: 'completed', conclusion: 'failure', headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN + 1, [{ id: JOB + 1, name: 'test', status: 'completed', conclusion: 'failure' }]);
  w.logs.set(JOB + 1, 'not ok 1 - the pinned test\n');
  w.queue.push(edit('src/a.js', 'mended'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 1 - x\n' } });
  return { w, trunk };
}

test('AC2.1: after a merge answer and a trip back, a failed Test against the merged base cached red waits', async (t) => {
  const { w, trunk } = await mergedThenRedCi(t, { oldVerdict: 'passed', mergedVerdict: 'failed' });
  w.baseQueue.push({ result: { outcome: 'failed', output: 'not ok 1 - x\n' } }); // the fresh run of the cached red, in the repository's own copy
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  // a cached red is run fresh in the repository's own copy (#7000): it fails, and the state is the repository's
  assert.deepStrictEqual([w.cp().baseRed && w.cp().baseRed.base, w.baseRuns.length], [trunk, 1]);
  assert.strictEqual(r.text, `waits for the failing base of ${SLUG}: see engine status`);
  const failing = baseState.failingOf(w.dir, SLUG);
  assert.ok(failing && failing.base === trunk, JSON.stringify(failing));
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => e.reason), ['ci-red']);
});

test('AC2.1: after a merge answer and a trip back, a failed Test against the merged base cached green trips back', async (t) => {
  const { w } = await mergedThenRedCi(t, { oldVerdict: 'failed', mergedVerdict: 'passed' });
  w.queue.push(edit('src/a.js', 'mended again'));
  await go(w);
  assert.strictEqual(w.baseRuns.length, 0);
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.station, e.reason]).slice(0, 2), [['merge', 'ci-red'], ['test', 'tests-failed']]);
});

test('AC3.1: a kill between beforePush and the push of a merge answer merges again, pushes once and moves the base', async (t) => {
  const w = await heldGuarded(t);
  const old = w.cp().commit;
  const trunk = trunkCommit(w);
  comment(w, '/answer merge');
  let dead = false;
  const exec = (file, args, o) => {
    if (!dead && file === 'git' && args.includes('push')) { dead = true; throw new Error('killed before the push'); }
    return w.exec(file, args, o);
  };
  const pushes = w.pushes.length;
  await go(w, { deps: { exec } });
  assert.ok(dead);
  assert.deepStrictEqual([typeof w.cp().updating, w.cp().commit, w.remoteBranch(w.cp().branch)], ['string', old, old]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  const cp = w.cp();
  assert.deepStrictEqual([cp.updating, cp.base, w.remoteBranch(cp.branch), w.sh(w.bare, 'rev-list', '--merges', '--count', `refs/heads/${cp.branch}`), w.pushes.length - pushes], [null, trunk, cp.commit, '1', 1]);
  assert.deepStrictEqual([replies(w), decisions(w)], [['Carried out: /answer merge.'], [['merge', 'maintainer']]]);
});

test('AC3.1: a kill after the merge answer moved refs/engine/base and before its move: the re-run records base once, with one push, one reply and one decision', async (t) => {
  const w = await heldGuarded(t);
  const trunk = trunkCommit(w);
  comment(w, '/answer merge');
  let dead = false;
  const exec = (file, args, o) => {
    const r = w.exec(file, args, o);
    if (!dead && file === 'git' && args.includes('update-ref') && args.includes('refs/engine/base')) { dead = true; throw new Error('killed after update-ref'); }
    return r;
  };
  await go(w, { deps: { exec } });
  assert.ok(dead, 'killed after the base ref moved');
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'refs/engine/base'), trunk);
  assert.notStrictEqual(w.cp().base, trunk, 'the move that records base did not run');
  const pushes = w.pushes.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  const cp = w.cp();
  assert.deepStrictEqual([cp.base, cp.updating, w.sh(w.workDir, 'rev-parse', 'refs/engine/base'), w.pushes.length - pushes], [trunk, null, trunk, 0]);
  assert.deepStrictEqual([replies(w), decisions(w)], [['Carried out: /answer merge.'], [['merge', 'maintainer']]]);
});

test('a merge answer that meets a conflict sends the item back to Build', async (t) => {
  const w = await heldGuarded(t);
  trunkCommit(w, GUARDED, 'name: other\n');
  comment(w, '/answer merge');
  w.queue.push(edit('src/a.js', 'redone'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(decisions(w), [['merge', 'maintainer']]);
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.step, e.reason]), [['facts', 'conflict']]);
  assert.ok(w.launches[1].input.includes(`This change conflicts with the default branch in: ${GUARDED}.`), w.launches[1].input);
  const cp = w.cp();
  assert.deepStrictEqual([cp.branch, cp.pr, cp.allowed, cp.held], ['item/7-2', null, null, null]);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.deepStrictEqual([merges(w).length, openPushes(w).length], [0, 0]);
});

test('a change answer closes the pull request and goes back to Build with the note, the trip count from zero', async (t) => {
  const w = await heldGuarded(t);
  const before = w.cp();
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...before, roundTrips: 1 }));
  comment(w, '/answer change keep the workflow as it was\nand say why in the card');
  w.queue.push(edit('src/a.js', 'changed'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  // both name the step the hold was raised at
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.step, e.reason]), [['facts', 'change']]);
  assert.deepStrictEqual(kinds(w, 'decided').map((e) => [e.decision, e.by, e.step]), [['change', 'maintainer', 'facts']]);
  assert.deepStrictEqual(replies(w), ['Carried out: /answer change.']);
  assert.ok(w.launches[1].input.includes('keep the workflow as it was\nand say why in the card'), w.launches[1].input);
  const cp = w.cp();
  assert.deepStrictEqual([cp.roundTrips, cp.pr, cp.allowed, cp.held, cp.question], [0, null, null, null, null]);
  assert.deepStrictEqual([merges(w).length, openPushes(w).length], [0, 0]);
});

test('a stop answer removes ready and ends as every end without a merge does', async (t) => {
  const w = await heldGuarded(t);
  const { branch } = w.cp();
  comment(w, '/answer stop');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'stop']);
  assert.deepStrictEqual(decisions(w), [['stop', 'maintainer']]);
  assert.deepStrictEqual(kinds(w, 'stopped').map((e) => e.reason), ['stop']);
  assert.deepStrictEqual(replies(w), ['Carried out: /answer stop.']);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.strictEqual(readyRemoved(w), 1);
  assert.strictEqual(closingComments(w).length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.ok(w.remoteBranch(branch), 'the branch is kept');
  assert.strictEqual(merges(w).length, 0);
});

test('AC8.1: a hand merge or close by an admin account is taken as merge or stop with one line saying so', async (t) => {
  await t.test('the pull request merged by hand', async (tt) => {
    const w = await heldGuarded(tt);
    Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergedBy: BOSS, mergeCommit: 'd'.repeat(40) });
    const r = await go(w);
    assert.strictEqual(r.end, 'merged', JSON.stringify(r));
    assert.deepStrictEqual(replies(w), ['The pull request was merged by hand: taken as /answer merge.']);
    assert.deepStrictEqual(decisions(w), [['merge', 'maintainer']]);
    assert.deepStrictEqual([w.cp().mergeCommit, merges(w).length], ['d'.repeat(40), 0]);
    assert.strictEqual(w.cp().guardedTouched, null, 'merged by hand: no guarded list recorded');
    assert.strictEqual(w.cp().screenTouched, null, 'merged by hand: no screen list recorded');
    assert.strictEqual(w.cp().squashedByEngine, false, 'merged by hand: not a squash of the engine');
    await go(w);
    assert.deepStrictEqual([replies(w).length, decisions(w).length], [1, 1]);
  });
  await tt2(t, 'the pull request closed without merging', (w) => {
    w.pulls.get(PR).state = 'closed';
    w.prEvents.set(PR, [{ id: 2, event: 'closed', actor: BOSS, created_at: '2026-12-17T09:00:00Z' }]);
  }, 'The pull request was closed without merging: taken as /answer stop.');
  await tt2(t, 'the issue closed', (w) => {
    w.issues.get(7).state = 'CLOSED';
    w.events_.push({ id: 3, event: 'closed', actor: BOSS, created_at: '2026-12-17T09:00:00Z' });
  }, 'The issue was closed: taken as /answer stop. It is left closed.', (w) => {
    assert.strictEqual(w.issues.get(7).state, 'CLOSED');
    assert.strictEqual(w.writes.filter((x) => /\/issues\/7$/.test(x.path)).length, 0, 'the issue is left closed');
  });
  for (const [name, actor] of [['the engine\'s own login', { login: 'engine-bot', type: 'User' }], ['a non-admin', { login: 'dev', type: 'User' }]]) {
    await t.test(`a close by ${name} is taken as nothing`, async (tt) => {
      const w = await heldGuarded(tt);
      w.permissions.dev = 'write';
      w.permissions['engine-bot'] = 'admin'; // even were it an admin, the engine's own close is never an answer
      w.issues.get(7).state = 'CLOSED';
      w.events_.push({ id: 2, event: 'closed', actor, created_at: '2026-12-17T09:00:00Z' });
      const r = await go(w);
      assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
      assert.deepStrictEqual([replies(w).length, decisions(w).length, kinds(w, 'stopped').length], [0, 0, 0]);
    });
  }
});

// One AC8.1 stop case: the hand action, then one reply line, one decided stop, the end of every stop.
async function tt2(t, name, act, line, more = () => {}) {
  await t.test(name, async (tt) => {
    const w = await heldGuarded(tt);
    act(w);
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['stopped', 'stop'], JSON.stringify(r));
    assert.deepStrictEqual(replies(w), [line]);
    assert.deepStrictEqual(decisions(w), [['stop', 'maintainer']]);
    assert.deepStrictEqual(kinds(w, 'stopped').length, 1);
    assert.strictEqual(readyRemoved(w), 1);
    assert.strictEqual(fs.existsSync(w.itemDir), false);
    assert.strictEqual(merges(w).length, 0);
    more(w);
  });
}

test('a pull request merged by hand by an admin before facts is taken as merge, not left waiting', async (t) => {
  const w = await opened(t);
  ciRun(w);
  Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergedBy: BOSS, mergeCommit: 'd'.repeat(40) });
  const r = await go(w);
  assert.strictEqual(r.end, 'merged', JSON.stringify(r));
  assert.deepStrictEqual(decisions(w), [['merge', 'maintainer']]);
  assert.deepStrictEqual(replies(w), ['The pull request was merged by hand: taken as /answer merge.']);
  assert.deepStrictEqual([w.cp().mergeCommit, merges(w).length, last(w)], ['d'.repeat(40), 0, 'merge · clean-up']);
});

test('a hand merge by a bot or a non-admin is no answer: a fault of the setup naming it', async (t) => {
  for (const by of [{ login: 'robot[bot]', type: 'Bot' }, { login: 'dev', type: 'User' }]) {
    await t.test(by.login, async (tt) => {
      const w = await opened(tt);
      w.permissions.dev = 'write';
      w.permissions['robot[bot]'] = 'admin';
      ciRun(w);
      Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergedBy: by, mergeCommit: 'd'.repeat(40) });
      const r = await go(w);
      assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
      assert.match(r.text, /^pull request #50 was merged, not by the engine/);
      assert.deepStrictEqual([decisions(w).length, replies(w).length, w.cp().mergeCommit], [0, 0, undefined]);
    });
  }
});

test('a change answer to a third-trip-back hold reaches Build with the trip count at zero', async (t) => {
  const w = await opened(t);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), roundTrips: 2 }));
  ciRun(w, { conclusion: 'failure' });
  const held = await go(w);
  assert.deepStrictEqual([held.end, held.reason], ['held', 'third-trip-back']);
  assert.deepStrictEqual(w.cp().question.offers, ['run-again', 'change', 'stop']);
  // #6809: the held event carries the run rule and the CI effect on its run-again row
  const ev = kinds(w, 'held').pop();
  assert.strictEqual(ev.question.rule, RAN_RULE);
  assert.deepStrictEqual(ev.question.answers[0], { word: 'run-again', usage: '/answer run-again', effect: WORDS['run-again'].ci });
  comment(w, '/answer change split the change in two');
  w.queue.push(edit('src/a.js', 'split'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => e.reason), ['change']);
  assert.strictEqual(w.cp().roundTrips, 0);
  assert.ok(w.launches[1].input.includes('split the change in two'));
});

const SUPERSEDED = 'A later /answer to this question replaced this one; this /answer was not carried out.';
const replyBody = (w, id) => w.comments.find((c) => c.login === 'engine-bot' && c.body.includes(`c${id} -->`));

test('AC1.1 AC1.2 AC1.3 AC1.4: a change then a stop on a third-trip-back hold: the stop is carried out, the change superseded', async (t) => {
  const w = await opened(t);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), roundTrips: 2 }));
  ciRun(w, { conclusion: 'failure' });
  const held = await go(w);
  assert.deepStrictEqual([held.end, held.reason], ['held', 'third-trip-back']);
  const changeId = comment(w, '/answer change fix it');
  const stopId = comment(w, '/answer stop');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'stop'], JSON.stringify(r));
  assert.deepStrictEqual(decisions(w), [['stop', 'maintainer']]);
  assert.deepStrictEqual(kinds(w, 'sent-back'), [], 'no trip back to Build');
  assert.deepStrictEqual(replies(w), ['Carried out: /answer stop.', SUPERSEDED]);
  assert.ok(replyBody(w, stopId).body.startsWith('Carried out: /answer stop.'), 'the carried reply is on the stop comment');
  assert.ok(replyBody(w, changeId).body.startsWith(SUPERSEDED), 'the superseded reply is on the change comment');
  await go(w);
  assert.deepStrictEqual([replies(w).length, kinds(w, 'decided').length], [2, 1], 'a second pass adds no reply and no event');
});

test('a trip back after a merge answer clears allowed: the next facts step asks again', async (t) => {
  const w = await heldGuarded(t);
  trunkCommit(w);
  comment(w, '/answer merge');
  assert.strictEqual((await go(w)).reason, 'ci');
  assert.deepStrictEqual(w.cp().allowed.reasons, ['guarded-file'], 'the re-opened pull request keeps it');
  // CI goes red on the second pull request: a trip back to Build
  const second = w.cp().commit;
  w.runs.push({ id: RUN + 1, event: 'pull_request', status: 'completed', conclusion: 'failure', headSha: second, workflow: 'test.yml' });
  w.jobs.set(RUN + 1, [{ id: JOB + 1, name: 'test', status: 'completed', conclusion: 'failure' }]);
  w.queue.push(edit('src/a.js', 'mended'));
  assert.strictEqual((await go(w)).end, 'tested');
  assert.strictEqual(w.cp().allowed, null);
  // Review passes again, and the guarded file is asked about again
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  assert.strictEqual((await go(w)).reason, 'ci');
  w.runs.push({ id: RUN + 2, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN + 2, [{ id: JOB + 2, name: 'test', status: 'completed', conclusion: 'success' }]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.strictEqual(questions(w).length, 2);
  assert.strictEqual(merges(w).length, 0);
});

test('an /answer after the question was answered draws one already-answered reply on a later pass', async (t) => {
  const w = await heldGuarded(t);
  comment(w, '/answer change use the old name');
  w.queue.push(edit('src/a.js', 'renamed'));
  assert.strictEqual((await go(w)).end, 'tested');
  // Review passes again: the later passes are Merge's
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  comment(w, '/answer stop');
  comment(w, 'thanks');
  assert.strictEqual((await go(w)).reason, 'ci');
  assert.deepStrictEqual(replies(w), ['Carried out: /answer change.', 'This question was already answered; this /answer was not carried out.']);
  assert.strictEqual(await go(w).then((x) => x.reason), 'ci');
  assert.strictEqual(replies(w).length, 2, 'one reply, not one per pass');
  assert.deepStrictEqual(decisions(w), [['change', 'maintainer']]);
  assert.strictEqual(kinds(w, 'stopped').length, 0);
});

// ---- after the whole-branch review ----

// A writer without admin rights pushes one commit on top of the held branch.
function foreignPush(w, branch) {
  const c = path.join(w.root, 'foreign');
  w.sh(w.root, 'clone', '-q', w.bare, 'foreign');
  w.sh(c, 'checkout', '-q', branch);
  fs.writeFileSync(path.join(c, 'evil.js'), 'unreviewed\n');
  w.sh(c, 'add', 'evil.js');
  w.sh(c, 'commit', '-q', '-m', 'foreign');
  w.sh(c, 'push', '-q', 'origin', branch);
  return w.sh(c, 'rev-parse', 'HEAD');
}

test('a push by anyone else onto the held branch is never merged: the merge answer after main moved is used up with one reply, the hold stays open', async (t) => {
  const w = await heldGuarded(t);
  const cp = w.cp();
  const foreign = foreignPush(w, cp.branch);
  trunkCommit(w);
  const answer = comment(w, '/answer merge');
  const pushes = w.pushes.length;
  const NOT_CARRIED = 'This /answer could not be carried out: the branch moved on GitHub since the facts were checked, and not by the engine. The question is still open. This question takes: /answer merge, /answer change <note>, /answer stop.';
  for (let pass = 0; pass < 2; pass++) {
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file'], JSON.stringify(r));
  }
  assert.ok(w.lines.some((l) => /the merge answer is not carried out: the branch item\/7-1 moved on GitHub/.test(l)), w.lines.join('\n'));
  assert.strictEqual(w.pulls.get(PR).state, 'open', 'nothing is closed');
  assert.deepStrictEqual([replies(w), decisions(w), merges(w).length, opens(w).length, w.pushes.length], [[NOT_CARRIED], [], 0, 1, pushes]);
  assert.deepStrictEqual([w.cp().held.reason, w.cp().commit, w.cp().lastAnswer, w.remoteBranch(cp.branch)], ['guarded-file', cp.commit, answer, foreign]);
  // the hold takes another answer
  comment(w, '/answer stop');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'stop'], JSON.stringify(r));
  assert.deepStrictEqual([replies(w), decisions(w), merges(w).length], [[NOT_CARRIED, 'Carried out: /answer stop.'], [['stop', 'maintainer']], 0]);
});

test('AC2.4: a merge then a stop in one read: the stop is carried out, the merge superseded, nothing merged', async (t) => {
  const w = await heldGuarded(t);
  foreignPush(w, w.cp().branch);
  trunkCommit(w);
  comment(w, '/answer merge');
  comment(w, '/answer stop');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'stop'], JSON.stringify(r));
  assert.deepStrictEqual(replies(w), ['Carried out: /answer stop.', SUPERSEDED]);
  assert.deepStrictEqual(decisions(w), [['stop', 'maintainer']]);
  assert.strictEqual(merges(w).length, 0);
});

test('ruling: a kill after a refused merge\'s reply, then a newer answer: the refusal is not an interrupted carry', async (t) => {
  const w = await heldGuarded(t);
  foreignPush(w, w.cp().branch);
  trunkCommit(w);
  const before = w.cp();
  const mergeId = comment(w, '/answer merge');
  const r1 = await go(w);
  assert.deepStrictEqual([r1.end, r1.reason], ['held', 'guarded-file'], JSON.stringify(r1));
  assert.strictEqual(replies(w).length, 1);
  // a kill between the refusal's reply and the move that records it: the checkpoint is as it was before the pass
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify(before));
  const stopId = comment(w, '/answer stop');
  const r2 = await go(w);
  assert.deepStrictEqual([r2.end, r2.reason], ['stopped', 'stop'], JSON.stringify(r2));
  assert.strictEqual(replyBody(w, stopId).body.split('\n')[0], 'Carried out: /answer stop.');
  assert.strictEqual(replyBody(w, mergeId).body.split('\n')[0].startsWith('This /answer could not be carried out:'), true);
  assert.ok(!replies(w).includes('This question was already answered; this /answer was not carried out.'), replies(w).join('\n'));
  assert.deepStrictEqual(decisions(w), [['stop', 'maintainer']]);
});

test('ruling: an interrupted merge refused on its re-run leaves the newer answer unreplied, and it is carried out next', async (t) => {
  const w = await heldGuarded(t);
  trunkCommit(w);
  const mergeId = comment(w, '/answer merge');
  // a kill after the merge's carried reply, before the move that records it
  let dead = false;
  const now = () => { if (!dead && replies(w).length === 1 && decisions(w).length === 0) { dead = true; throw new Error('killed here'); } return new Date(w.now); };
  await go(w, { ctx: { now } });
  assert.ok(dead, 'killed after the carried reply');
  assert.deepStrictEqual([replies(w), decisions(w)], [['Carried out: /answer merge.'], []]);
  // the re-run is refused: a foreign push lands on the branch, and main moves again
  foreignPush(w, w.cp().branch);
  trunkCommit(w);
  const stopId = comment(w, '/answer stop');
  const repliesTo = (id) => w.comments.filter((c) => c.login === 'engine-bot' && (c.body.includes(`c${id} -->`) || c.body.includes(`c${id}-refused -->`))).map((c) => c.body.split('\n')[0]);
  // the re-run is refused, its refusal posted beside the carried reply; the stop it left unreplied is read on the next pass
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'stop'], JSON.stringify(r));
  assert.ok(w.lines.some((l) => /the merge answer is not carried out: the branch item\/7-1 moved on GitHub/.test(l)), w.lines.join('\n'));
  const onMerge = repliesTo(mergeId);
  assert.strictEqual(onMerge.length, 2, onMerge.join('\n'));
  assert.strictEqual(onMerge[0], 'Carried out: /answer merge.');
  assert.ok(onMerge[1].startsWith('This /answer could not be carried out: the branch moved on GitHub'), onMerge[1]);
  assert.deepStrictEqual(repliesTo(stopId), ['Carried out: /answer stop.']);
  assert.deepStrictEqual([decisions(w), merges(w).length], [[['stop', 'maintainer']], 0]);
});

test('AC6.1 AC6.2 AC6.3: a change then a refused merge: the merge gets its not-carried reply, the change is superseded, the hold stays open', async (t) => {
  const w = await heldGuarded(t);
  foreignPush(w, w.cp().branch);
  trunkCommit(w);
  const changeId = comment(w, '/answer change fix it');
  const mergeId = comment(w, '/answer merge');
  const pushes = w.pushes.length;
  const NOT_CARRIED = 'This /answer could not be carried out: the branch moved on GitHub since the facts were checked, and not by the engine. The question is still open. This question takes: /answer merge, /answer change <note>, /answer stop.';
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file'], JSON.stringify(r));
  assert.strictEqual(replies(w).length, 2);
  assert.ok(replyBody(w, mergeId).body.startsWith(NOT_CARRIED), 'the merge gets its not-carried reply');
  assert.ok(replyBody(w, changeId).body.startsWith(SUPERSEDED), 'the change is superseded');
  assert.deepStrictEqual(decisions(w), []);
  assert.strictEqual(w.pulls.get(PR).state, 'open', 'nothing is closed');
  assert.deepStrictEqual([w.pushes.length, w.cp().lastAnswer], [pushes, mergeId]);
  await go(w);
  assert.strictEqual(replies(w).length, 2, 'a second pass adds no reply');
});

test('a kill after the engine pushed its own update takes that update on: it was recorded as updating before the push', async (t) => {
  const w = await heldGuarded(t);
  const old = w.cp().commit;
  const trunkSha = trunkCommit(w);
  comment(w, '/answer merge');
  let dead = false;
  const exec = (file, args, o) => {
    const r = w.exec(file, args, o);
    if (!dead && file === 'git' && args.includes('push')) { dead = true; throw new Error('killed here'); }
    return r;
  };
  await go(w, { deps: { exec } });
  assert.ok(dead, 'killed after the push');
  const cp = w.cp();
  const pushed = w.remoteBranch(cp.branch);
  assert.notStrictEqual(pushed, old);
  assert.deepStrictEqual([cp.updating, cp.held.reason, cp.commit, replies(w).length, decisions(w).length], [pushed, 'guarded-file', old, 0, 0]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  const after = w.cp();
  assert.deepStrictEqual([after.commit, after.updating, after.pr, after.held], [pushed, null, PR + 1, null]);
  assert.deepStrictEqual([after.base, w.sh(w.workDir, 'rev-parse', 'refs/engine/base')], [trunkSha, trunkSha]);
  assert.deepStrictEqual([replies(w), decisions(w), openPushes(w)], [['Carried out: /answer merge.'], [['merge', 'maintainer']], []]);
  w.runs.push({ id: RUN + 1, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: pushed, workflow: 'test.yml' });
  w.jobs.set(RUN + 1, [{ id: JOB + 1, name: 'test', status: 'completed', conclusion: 'success' }]);
  assert.strictEqual((await go(w)).end, 'merged');
  assert.strictEqual(merges(w)[0].fields.sha, pushed);
});

test('a merge answer approves the parts of the diff the question was asked about: a glob added to the card since asks again', async (t) => {
  const w = bounded(t);
  // one change to a guarded file and one to a file the card does not guard yet
  w.queue.push({ act: ({ workDir }) => { for (const f of [GUARDED, 'src/a.js']) { fs.mkdirSync(path.dirname(path.join(workDir, f)), { recursive: true }); fs.appendFileSync(path.join(workDir, f), '# the change\n'); } }, card: cardText('done') });
  assert.strictEqual((await go(w)).end, 'tested');
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify(FINDINGS));
  grant(w);
  assert.strictEqual((await go(w)).reason, 'ci');
  ciRun(w);
  assert.strictEqual((await go(w)).reason, 'guarded-file');
  assert.match(questions(w)[0].body, /1 guarded file: `\.github\/workflows\/test\.yml`\n/);
  // between the question and the answer, the card on main guards src/** too, and main moves
  const card = w.files.get('.claude-tweaks/project-card.yml');
  w.files.set('.claude-tweaks/project-card.yml', { ...card, text: card.text.replace('  - .github/**\n', '  - .github/**\n  - src/**\n') });
  trunkCommit(w);
  comment(w, '/answer merge');
  assert.strictEqual((await go(w)).reason, 'ci');
  w.runs.push({ id: RUN + 1, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN + 1, [{ id: JOB + 1, name: 'test', status: 'completed', conclusion: 'success' }]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file'], JSON.stringify(r));
  assert.strictEqual(merges(w).length, 0);
  assert.strictEqual(questions(w).length, 2);
  assert.match(questions(w)[1].body, /2 guarded files: `\.github\/workflows\/test\.yml`, `src\/a\.js`\n/);
});

test('a merge answer that cannot be carried out posts no "Carried out" and keeps the hold', async (t) => {
  await t.test('the push fails: the pull request was closed first, as nothing is pushed while one is open', async (tt) => {
    const w = await heldGuarded(tt);
    trunkCommit(w);
    comment(w, '/answer merge');
    const exec = (file, args, o) => (file === 'git' && args.includes('push') ? { code: 1, signal: null, stdout: '', stderr: 'remote: refused', error: 'exited with 1' } : w.exec(file, args, o));
    const r = await go(w, { deps: { exec } });
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
    // AC14: the refused push's wait (answers.js carryMerge) ends with the suffix, in the event and the line
    const ev = w.events().filter((e) => e.kind === 'waiting' && e.reason === 'setup').pop();
    assert.ok(ev.text.endsWith(PUSH_REFUSED_SUFFIX), ev.text);
    const line = w.lines.find((l) => l.includes('waiting (setup): '));
    assert.ok(line && line.trimEnd().endsWith(PUSH_REFUSED_SUFFIX), w.lines.join(' | '));
    assert.deepStrictEqual([replies(w), decisions(w), w.cp().held.reason, Boolean(w.cp().question)], [[], [], 'guarded-file', true]);
    assert.strictEqual(w.pulls.get(PR).state, 'closed');
    const again = await go(w);
    assert.deepStrictEqual([again.end, again.reason], ['waiting', 'ci'], JSON.stringify(again));
    assert.deepStrictEqual([replies(w), decisions(w), openPushes(w)], [['Carried out: /answer merge.'], [['merge', 'maintainer']], []]);
  });
});

test('a kill between an answer\'s two moves loses no event', async (t) => {
  const dyingNow = (w, when) => { let dead = false; return () => { if (!dead && when()) { dead = true; throw new Error('killed here'); } return new Date(w.now); }; };
  await t.test('stop: the repeat writes the stopped event', async (tt) => {
    const w = await heldGuarded(tt);
    comment(w, '/answer stop');
    const killed = await go(w, { ctx: { now: dyingNow(w, () => decisions(w).length === 1 && kinds(w, 'stopped').length === 0) } });
    assert.notStrictEqual(killed.end, 'stopped');
    assert.deepStrictEqual([decisions(w).length, kinds(w, 'stopped').length], [1, 0]);
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['stopped', 'stop'], JSON.stringify(r));
    assert.deepStrictEqual(kinds(w, 'stopped').map((e) => [e.reason, e.step]), [['stop', 'facts']]);
    assert.deepStrictEqual([decisions(w).length, replies(w).length], [1, 1]);
  });
  await t.test('a hand close of an item that was not held: the repeat writes the stopped event', async (tt) => {
    const w = await opened(tt);
    w.pulls.get(PR).state = 'closed';
    w.prEvents.set(PR, [{ id: 2, event: 'closed', actor: BOSS, created_at: '2026-12-17T09:00:00Z' }]);
    assert.strictEqual(w.cp().held, undefined);
    const killed = await go(w, { ctx: { now: dyingNow(w, () => decisions(w).length === 1 && kinds(w, 'stopped').length === 0) } });
    assert.notStrictEqual(killed.end, 'stopped');
    assert.deepStrictEqual([decisions(w).length, kinds(w, 'stopped').length, w.cp().ending], [1, 0, { reason: 'stop', commented: false, eventDue: true }]);
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['stopped', 'stop'], JSON.stringify(r));
    assert.deepStrictEqual(kinds(w, 'stopped').map((e) => [e.reason, e.step]), [['stop', 'open']]);
    assert.deepStrictEqual([decisions(w).length, replies(w).length, fs.existsSync(w.itemDir)], [1, 1, false]);
  });
  await t.test('change: the repeat writes the decided event', async (tt) => {
    const w = await heldGuarded(tt);
    comment(w, '/answer change keep the old workflow');
    const killed = await go(w, { ctx: { now: dyingNow(w, () => kinds(w, 'sent-back').length === 1 && decisions(w).length === 0) } });
    assert.notStrictEqual(killed.end, 'tested');
    assert.deepStrictEqual([kinds(w, 'sent-back').length, decisions(w).length], [1, 0]);
    w.queue.push(edit('src/a.js', 'kept'));
    const r = await go(w);
    assert.strictEqual(r.end, 'tested', JSON.stringify(r));
    assert.deepStrictEqual(kinds(w, 'decided').map((e) => [e.decision, e.step]), [['change', 'facts']]);
    assert.deepStrictEqual([kinds(w, 'sent-back').length, replies(w).length, w.cp().question], [1, 1, null]);
  });
});

test('a pull request closed by a non-admin is no answer: a fault of the setup naming it, at ci and at facts, never a conflict trip', async (t) => {
  for (const at of ['ci', 'facts']) {
    await t.test(at, async (tt) => {
      const w = await opened(tt);
      w.permissions.dev = 'write';
      if (at === 'facts') {
        Object.assign(w.pulls.get(PR), { mergeable: null, mergeableState: 'unknown' });
        ciRun(w);
        assert.strictEqual((await go(w)).reason, 'ci');
        assert.strictEqual(last(w), 'merge · ci');
      }
      // an admin's close among the issue's own events is not the pull request's: each number has its own events
      w.events_.push({ id: 9, event: 'closed', actor: BOSS, created_at: '2026-12-17T09:00:00Z' });
      w.pulls.get(PR).state = 'closed';
      w.prEvents.set(PR, [{ id: 4, event: 'closed', actor: { login: 'dev', type: 'User' }, created_at: '2026-12-17T09:00:00Z' }]);
      const r = await go(w);
      assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
      assert.match(r.text, /^pull request #50 was closed, not by the engine and not by an account with admin rights/);
      assert.deepStrictEqual([kinds(w, 'sent-back').length, decisions(w).length, kinds(w, 'stopped').length, replies(w).length], [0, 0, 0, 0]);
      assert.strictEqual(w.cp().branch, 'item/7-1');
    });
  }
});

test('a kill between opening the pull request and its move keeps the head of main its CI ran against', async (t) => {
  const w = await reviewed(t);
  const before = w.remoteBranch('trunk');
  let dead = false;
  const github = { ...w.github, api: (args, call) => { const r = w.github.api(args, call); if (!dead && args.includes('POST') && args.some((a) => /\/pulls$/.test(a))) { dead = true; throw new Error('killed here'); } return r; } };
  await go(w, { ctx: { github } });
  assert.ok(dead, 'killed after the open');
  assert.deepStrictEqual([w.cp().pr, w.cp().ciOnMain, w.pulls.get(PR).state], [null, before, 'open']);
  const moved = trunkCommit(w);
  assert.notStrictEqual(moved, before);
  assert.strictEqual((await go(w)).reason, 'ci');
  assert.deepStrictEqual([w.cp().pr, w.cp().ciOnMain, opens(w).length], [PR, before, 1]);
});

test('a fact that is not a question, failing at facts, is a fault of the setup at merge · facts: no hold, no merge', async (t) => {
  const w = await opened(t);
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({ ...FINDINGS, findings: [{ id: 'f1', inside: true, ship: true, where: 'src/a.js:1', text: 'a thing', state: 'open' }] }));
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.match(r.text, /^the fact "no serious finding open" fails at the facts step: finding f1 is open/);
  assert.deepStrictEqual(kinds(w, 'waiting').map((e) => [e.reason, e.station, e.step, e.item]), [['setup', 'merge', 'facts', 7]]);
  assert.deepStrictEqual([questions(w).length, merges(w).length, last(w), w.pulls.get(PR).state], [0, 0, 'merge · ci', 'open']);
});

test('a question posted by a hold whose move a kill took is withdrawn in one line when the item goes on without it', async (t) => {
  const w = await opened(t, { file: GUARDED });
  ciRun(w);
  let dead = false;
  const github = { ...w.github, api: (args, call) => { const r = w.github.api(args, call); if (!dead && args.some((a) => /^body=[\s\S]*engine-question/.test(a))) { dead = true; throw new Error('killed here'); } return r; } };
  await go(w, { ctx: { github } });
  assert.ok(dead, 'killed after the post');
  assert.deepStrictEqual([w.cp().asking, Boolean(w.cp().held), questions(w).length], [{ ask: 1, reason: 'guarded-file' }, false, 1]);
  // the item goes on without the question: the pull request now conflicts; a kill after the withdrawing post first
  Object.assign(w.pulls.get(PR), { mergeable: false, mergeableState: 'dirty' });
  const withdrawn = () => w.comments.filter((c) => c.body.includes('<!-- engine-withdrawn'));
  let dying = true;
  const afterWithdraw = { ...w.github, api: (args, call) => { const res = w.github.api(args, call); if (dying && args.some((a) => /^body=[\s\S]*engine-withdrawn/.test(a))) { dying = false; throw new Error('killed here'); } return res; } };
  await go(w, { ctx: { github: afterWithdraw } });
  assert.deepStrictEqual([dying, withdrawn().length, w.cp().asking], [false, 1, { ask: 1, reason: 'guarded-file' }]);
  w.queue.push(edit('src/a.js', 'redone'));
  const r = await go(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(withdrawn().map((c) => [c.login, c.body]), [['engine-bot', 'This question was withdrawn: the item went on without an answer.\n<!-- engine-withdrawn widgets#7 q1 -->']]);
  assert.deepStrictEqual([w.cp().asking, w.cp().asked], [null, 1]);
  await go(w);
  assert.strictEqual(withdrawn().length, 1);
});

// The engine CLI reads this machine's id from the engine's folder: the same machine as the runs that claimed the item, so
// clean-up can release that claim.
const sameMachine = (w) => fs.writeFileSync(path.join(w.dir, 'machine-id'), `${MACHINE_ID}\n`);

test('engine once goes on with an item at Merge through its CI wait, to merged', async (t) => {
  const w = await reviewed(t);
  sameMachine(w);
  let added = false;
  const a = cliDeps(w, { sleep: async () => { if (!added) { added = true; ciRun(w); } } });
  assert.strictEqual(await engine.run(['once'], a.deps), 0, a.out.join(''));
  assert.ok(added, 'it waited a minute for the CI run');
  assert.deepStrictEqual([merges(w).length, last(w)], [1, 'merge · clean-up']);
  assert.ok(a.out.join('').includes('waiting at Accept'), a.out.join(''));
  assert.ok(a.out.join('').includes('asked on'), a.out.join(''));
  // waiting at Accept, a bare engine once reads the question's answers (#6387) and exits 1, as for a held item
  const b = cliDeps(w);
  assert.strictEqual(await engine.run(['once'], b.deps), 1, b.out.join(''));
  assert.deepStrictEqual([b.out.filter((l) => l.includes('held (accept)')).length, b.state.slept.length, merges(w).length], [1, 0, 1]);
});

test('engine once takes a granted item through Merge and asks for acceptance in the same run, then reads the issue again', async (t) => {
  const w = await reviewed(t);
  w.labelsTrack = true; // the issue keeps the labels the engine writes, as GitHub does
  sameMachine(w);
  let added = false;
  const a = cliDeps(w, { sleep: async () => { if (!added) { added = true; ciRun(w); } } });
  assert.strictEqual(await engine.run(['once'], a.deps), 0, a.out.join(''));
  const asks = () => w.comments.filter((c) => c.body.includes('<!-- engine-accept'));
  assert.strictEqual(asks().length, 1);
  assert.ok(w.writes.some((x) => x.method === 'POST' && /\/issues\/7\/labels$/.test(x.path) && JSON.stringify(x).includes(LABELS.ACCEPT_PENDING)), 'accept:pending is put on');
  const lastEvent = w.events().slice(-1)[0];
  assert.deepStrictEqual([lastEvent.kind, lastEvent.station, lastEvent.step], ['held', 'accept', 'ask']);
  const writes = w.writes.length;
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  const b = cliDeps(w);
  assert.strictEqual(await engine.run(['once'], b.deps), 1, b.out.join(''));
  assert.ok(b.out.join('').includes('held (accept)'), b.out.join(''));
  assert.deepStrictEqual([asks().length, w.writes.length], [1, writes], 'the second run posts and writes nothing');
});

test('engine once reads a held item\'s answers and carries one out', async (t) => {
  const w = await heldGuarded(t);
  comment(w, '/answer merge');
  sameMachine(w);
  const a = cliDeps(w);
  assert.strictEqual(await engine.run(['once'], a.deps), 0, a.out.join(''));
  assert.deepStrictEqual([decisions(w), replies(w), merges(w).length, last(w)], [[['merge', 'maintainer']], ['Carried out: /answer merge.'], 1, 'merge · clean-up']);
});

test('a fault of the code while reading late answers is not swallowed; a failed GitHub read is', async (t) => {
  const w = await heldGuarded(t);
  comment(w, '/answer change use the old name');
  w.queue.push(edit('src/a.js', 'renamed'));
  assert.strictEqual((await go(w)).end, 'tested');
  // Review passes again: the later passes are Merge's
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  comment(w, '/answer stop');
  w.commentReadsDown = true;
  assert.strictEqual((await go(w)).reason, 'ci', 'a failed read is asked again on the next pass');
  w.commentReadsDown = false;
  const github = { ...w.github, api: (args, call) => { if (args.some((a) => /\/issues\/7\/comments$/.test(a))) throw new TypeError('a fault of the code'); return w.github.api(args, call); } };
  const r = await go(w, { ctx: { github } });
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'error'], JSON.stringify(r));
  assert.strictEqual((await go(w)).reason, 'ci');
  assert.deepStrictEqual(replies(w), ['Carried out: /answer change.', 'This question was already answered; this /answer was not carried out.']);
});

// ---- the second-built part's obligation (#6385's and #6386's specs) ----

test('one item goes through Build, Test, Review and Merge with the real findings writer and the real facts step, and ends merged', async (t) => {
  // the world's repository merges: a pull request starts a green CI run, and #7 carries auto:merge put on by an admin
  const w = world(t, { ghCap: GH_CAP, untilMerge: false });
  const readings = { instruction: { yes: false, why: 'none seen' }, sensitive: { yes: false, why: 'none seen' }, asked: 'what the item asked for' };
  w.queue.push(edit('src/a.js', 'first'), edit('src/a.js', 'mended'));
  // the first review finds one serious finding inside the change: back to Build; the second finds it fixed
  w.reviewQueue.push(
    { reply: JSON.stringify({ readings, findings: [{ inside: true, ship: false, where: 'src/a.js', text: 'The new line drops the error.' }], verdicts: {} }) },
    { reply: JSON.stringify({ readings, findings: [], verdicts: { f1: 'fixed' } }) },
  );
  const r = await runWith(w, runItem);
  assert.strictEqual(w.overCap, false);
  assert.strictEqual(r.end, 'merged', JSON.stringify(r));
  const seq = w.events().map((e) => `${e.kind}:${e.station || ''}.${e.step || ''}${e.reason ? `:${e.reason}` : ''}`);
  assert.deepStrictEqual(seq.slice(seq.indexOf('sent-back:review.read:finding')), [
    'sent-back:review.read:finding', 'started:build.implement', 'finished:build.implement', 'finished:build.commit', 'finished:test.affected',
    'started:review.read', 'finished:review.read',
    'finished:merge.open', 'finished:merge.ci', 'finished:merge.facts', 'finished:merge.land', 'finished:merge.clean-up',
    'held:accept.ask:accept',
  ]);
  // findings.json is the Review part's own writing: the finding it routed open, then closed by the second reviewer
  const doc = JSON.parse(fs.readFileSync(path.join(w.itemDir, 'findings.json'), 'utf8'));
  assert.deepStrictEqual(doc.findings.map((x) => [x.id, x.state]), [['f1', 'fixed']]);
  assert.strictEqual(doc.pass.worker, `review-7-${w.cp().starts}`);
  // the facts step read it: all six facts passed, the findings one among them
  const factLines = w.lines.filter((l) => /^#7 {2}(granted to merge|CI green|no conflict with main|no guarded file|no screen path|no serious finding open) /.test(l));
  assert.strictEqual(factLines.length, 6, w.lines.join('\n'));
  assert.ok(factLines.every((l) => / yes /.test(l)), factLines.join('\n'));
  assert.ok(factLines.some((l) => l.includes('no serious finding open') && l.includes('(findings file: none open)')), factLines.join('\n'));
  assert.deepStrictEqual([merges(w).length, w.reviewLaunches.length, w.launches.length], [1, 2, 2]);
  const cp = w.cp();
  assert.strictEqual(w.pulls.get(cp.pr).merged, true);
  assert.strictEqual(cp.mergeCommit, w.pulls.get(cp.pr).mergeCommit);
  assert.deepStrictEqual(cp.last, { station: 'merge', step: 'clean-up', try: 1 });
});

// #6812: auto:build counts only from an account that holds admin rights. The world's default grant is an admin's; these tests give
// the issue a history of its own and take the label off the way the history says.
function takenOff(w, by, permission) {
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD);
  w.events_.push(
    { id: 3, number: 7, event: 'labeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: 'build-admin', type: 'User' }, created_at: '2026-12-01T09:00:00Z' },
    { id: 4, number: 7, event: 'unlabeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: by, type: 'User' }, created_at: '2026-12-02T09:00:00Z' },
  );
  if (permission !== undefined) w.permissions[by] = permission;
}

test('AC10.3: a non-admin taking auto:build off does not stop the item at a merge step, and the engine says so once', async (t) => {
  const w = await opened(t);
  takenOff(w, 'drive-by', 'read');
  ciRun(w);
  w.lines.length = 0;
  const r = await go(w);
  assert.notStrictEqual(r.end, 'stopped', JSON.stringify(r));
  assert.deepStrictEqual(kinds(w, 'stopped'), []);
  assert.deepStrictEqual(w.lines.filter((l) => l.includes('not counted')), ['#7  auto:build was taken off by drive-by, who has no admin rights: not counted']);
  assert.notStrictEqual(last(w), 'merge · open', 'a later Merge step was reached');
});

test('AC10.3: an admin taking auto:build off ends the item at the next merge step with grant-removed', async (t) => {
  const w = await opened(t);
  takenOff(w, 'build-admin');
  ciRun(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
  assert.deepStrictEqual(kinds(w, 'stopped').map((e) => [e.station, e.step, e.reason]), [['merge', 'open', 'grant-removed']]);
});

test('AC12.1: a labeler whose permission cannot be read stops the run at a merge step with nothing changed', async (t) => {
  const w = await opened(t);
  takenOff(w, 'ghost');
  ciRun(w);
  const writes = w.writes.length;
  const r = await go(w);
  assert.strictEqual(r.end, 'faulted', JSON.stringify(r));
  assert.deepStrictEqual(kinds(w, 'stopped'), []);
  assert.strictEqual(w.writes.length, writes);
  assert.ok(fs.existsSync(w.itemDir), 'the item stays at its checkpoint');
});

// an admin's removal ends the item at each of Merge's steps before the merge
for (const phase of ['open', 'ci', 'facts', 'land']) {
  test(`AC10.3: an admin taking auto:build off ends the item at merge · ${phase} with grant-removed`, async (t) => {
    const w = phase === 'open' ? await reviewed(t) : await opened(t);
    const before = { open: null, ci: { station: 'merge', step: 'open', try: 1 }, facts: { station: 'merge', step: 'ci', try: 1 }, land: { station: 'merge', step: 'facts', try: 1 } }[phase];
    if (before && phase !== 'ci') fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), last: before }));
    assert.strictEqual(merge.phaseOfMerge(w.cp()), phase);
    takenOff(w, 'build-admin');
    ciRun(w);
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
    assert.deepStrictEqual(kinds(w, 'stopped').map((e) => [e.station, e.step, e.reason]), [[...{ open: ['review', 'read'], ci: ['merge', 'open'], facts: ['merge', 'ci'], land: ['merge', 'facts'] }[phase], 'grant-removed']]); // the event names the step last done
    assert.strictEqual(merges(w).length, 0);
  });
}

// #6809 AC17.1 AC17.2 AC17.3 AC17.4: after a run-again at CI the step leaves out the runs ciSeen names for this commit.
const seenRuns = (w, commit, runs) => checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { ciSeen: { commit, runs } }), w.ctx().now);
const secondRun = (w, conclusion) => { w.runs.push({ id: RUN + 1, event: 'pull_request', status: 'completed', conclusion, headSha: w.cp().commit, workflow: 'test.yml' }); w.jobs.set(RUN + 1, [{ id: JOB + 1, name: 'test', status: 'completed', conclusion }]); };

test('AC17.1: a red run that ciSeen names for this commit is left out: the step waits, with no trip back and no hold', async (t) => {
  const w = await opened(t);
  ciRun(w, { conclusion: 'failure' });
  seenRuns(w, w.cp().commit, [RUN]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci']);
  assert.strictEqual(kinds(w, 'sent-back').length, 0);
  assert.strictEqual(kinds(w, 'held').length, 0);
});

// The run ciSeen names has the higher id: without the filter the step would read it, as the newest.
test('AC17.2: a green run ciSeen does not name is read, and the step goes on to facts', async (t) => {
  const w = await opened(t);
  ciRun(w, { conclusion: 'success' });
  secondRun(w, 'failure');
  seenRuns(w, w.cp().commit, [RUN + 1]);
  const r = await go(w);
  assert.ok(r.end !== 'faulted' && r.end !== 'held', JSON.stringify(r));
  assert.strictEqual(kinds(w, 'sent-back').length, 0);
  assert.strictEqual(last(w), 'merge · clean-up');
  assert.ok(w.lines.some((l) => l.includes(`run ${RUN} green`)), w.lines.join(' | '));
});

test('AC17.3: a red run ciSeen does not name, at two trips back, is held third-trip-back', async (t) => {
  const w = await opened(t);
  checkpoint.writeCheckpoint(w.itemDir, { ...w.cp(), roundTrips: 2 }, w.ctx().now);
  ciRun(w, { conclusion: 'failure' });
  secondRun(w, 'success');
  seenRuns(w, w.cp().commit, [RUN + 1]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back']);
});

test('AC17.4: ciSeen for a different commit leaves nothing out: the red run takes the ci-red trip', async (t) => {
  const w = await opened(t);
  ciRun(w, { conclusion: 'failure' });
  seenRuns(w, 'b'.repeat(40), [RUN]);
  w.queue.push(edit('src/a.js', 'mended'));
  await go(w);
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => e.reason), ['ci-red']);
});

test('#6956 AC15.1 AC15.3 AC20.4: a sent draft owed its outcome lands with draftOutcome merged on the land event; the Accept question carries none', async (t) => {
  const w = await opened(t);
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { draftSent: true }), new Date(w.now));
  ciRun(w);
  assert.strictEqual((await go(w)).end, 'merged');
  const marked = w.events().filter((e) => 'draftOutcome' in e);
  assert.deepStrictEqual(marked.map((e) => [e.kind, e.station, e.step, e.outcome, e.draftOutcome]), [['finished', 'merge', 'land', 'passed', 'merged']]);
  assert.strictEqual(w.cp().draftSent, null);
});

test('#6956 AC15.1 AC15.3: a kill between the land move event and the clear of its pending leaves draftOutcome merged written once and draftSent cleared after the restart', async (t) => {
  const w = await opened(t);
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { draftSent: true }), new Date(w.now));
  ciRun(w);
  const outcomes = () => w.events().filter((e) => e.draftOutcome === 'merged');
  const landPending = () => { const p = w.cp().pending; return Boolean(p && p.step === 'land' && p.draftOutcome === 'merged'); };
  // the clear of pending is the write that follows the event's append: the checkpoint's clock is read just before it
  let dead = false;
  const now = () => { if (!dead && landPending() && outcomes().length === 1) { dead = true; throw new Error('killed here'); } return new Date(w.now); };
  const killed = await go(w, { ctx: { now } });
  assert.notStrictEqual(killed.end, 'merged', 'the kill stopped the pass');
  assert.ok(landPending(), 'the land move is left pending');
  assert.deepStrictEqual([outcomes().length, w.cp().draftSent], [1, null], 'the event is written and the move already cleared draftSent');
  assert.strictEqual((await go(w)).end, 'merged');
  assert.deepStrictEqual(outcomes().map((e) => [e.kind, e.station, e.step]), [['finished', 'merge', 'land']], 'written once');
  assert.deepStrictEqual([w.cp().draftSent, w.cp().pending ?? null], [null, null]);
  assert.strictEqual(merges(w).length, 1, 'one merge call');
});

test('#6956 AC15.2: a land with no draft owed carries no draftOutcome', async (t) => {
  const w = await opened(t);
  ciRun(w);
  await go(w);
  assert.ok(!w.events().some((e) => 'draftOutcome' in e));
});

test('#6956 AC15.1: a hand merge after a sent draft carries draftOutcome merged on its decided event, and no land event carries a second one', async (t) => {
  const w = await opened(t);
  ciRun(w);
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { draftSent: true }), new Date(w.now));
  Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergedBy: BOSS, mergeCommit: 'd'.repeat(40) });
  assert.strictEqual((await go(w)).end, 'merged');
  await go(w); // a later pass: clean-up and Accept write no second outcome
  const marked = w.events().filter((e) => 'draftOutcome' in e);
  assert.deepStrictEqual(marked.map((e) => [e.kind, e.decision, e.by, e.draftOutcome]), [['decided', 'merge', 'maintainer', 'merged']]);
  assert.strictEqual(w.cp().draftSent, null);
});

test('#6956 AC15.2: a hand merge with no draft owed writes no draftOutcome', async (t) => {
  const w = await opened(t);
  ciRun(w);
  Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergedBy: BOSS, mergeCommit: 'd'.repeat(40) });
  await go(w);
  assert.ok(!w.events().some((e) => 'draftOutcome' in e));
});

// ---- the look right after the land (#7027) ----

const WIDER = 'engine-takes-small: on\nengine-takes-wider: on\n';
// Item #7 becomes a part of order #7000 (or, with order: false, keeps an admit plan that names none); its closing pull request
// reads as merged once the world's pull request is.
function partOf(w, { order = true } = {}) {
  if (!order) return;
  checkpoint.writeAdmit(w.itemDir, { ...checkpoint.readAdmit(w.itemDir), order: { number: 7000, title: 'The order', body: '' } });
  w.issues.set(7000, goodIssue({ number: 7000, title: 'The order', labels: [], subIssues: 1 }));
  const part = w.issues.get(7);
  part.parent = 7000;
  Object.defineProperty(part, 'closingPulls', { get: () => [{ number: PR, merged: w.pulls.get(PR).merged === true, baseRefName: 'trunk', repository: { nameWithOwner: SLUG } }] });
}
const orderCalls = (w) => w.calls.filter((c) => c.args.some((a) => /subIssues\(first:100/.test(a) || /issues\/7000\/comments/.test(a)));

test('#7027 AC1.3: right after the land, an order whose every part is merged is closed with one comment', async (t) => {
  const w = await opened(t);
  partOf(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER, sha7: 'bbbbbbb' });
  ciRun(w);
  const r = await go(w);
  assert.strictEqual(r.end, 'merged');
  const mine = w.comments.filter((c) => c.number === 7000);
  assert.deepStrictEqual(mine.map((c) => c.body), ['Every part of this order is merged: #7 (pull request #50). The engine closes this issue. Reopen it if the order is not finished.\n<!-- engine-order-closed acme/widgets#7000 -->']);
  const close = w.writes.filter((x) => x.method === 'PATCH' && x.path === 'repos/acme/widgets/issues/7000');
  assert.deepStrictEqual(close.map((x) => [x.fields.state, x.fields.state_reason]), [['closed', 'completed']]);
  assert.strictEqual(w.issues.get(7000).state, 'CLOSED');
  assert.ok(w.lines.some((l) => l.includes('acme/widgets: order #7000 is closed: every part is merged')), w.lines.join('\n'));
});
test('#7027 AC9.1: right after the land, with the setting line absent, no call is made for the order', async (t) => {
  const w = await opened(t);
  partOf(w);
  ciRun(w);
  assert.strictEqual((await go(w)).end, 'merged');
  assert.deepStrictEqual(orderCalls(w), []);
  assert.strictEqual(w.issues.get(7000).state, 'OPEN');
});
test('#7027: an item whose admit plan names no order makes no order call after the land', async (t) => {
  const w = await opened(t);
  partOf(w, { order: false });
  w.issues.set(7000, goodIssue({ number: 7000, title: 'The order', labels: [], subIssues: 1 }));
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER, sha7: 'bbbbbbb' });
  ciRun(w);
  assert.strictEqual((await go(w)).end, 'merged');
  assert.deepStrictEqual(orderCalls(w), []);
  assert.strictEqual(w.issues.get(7000).state, 'OPEN');
});
test('#7027: a failed look after the land leaves the land recorded and says one line', async (t) => {
  const w = await opened(t);
  partOf(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER, sha7: 'bbbbbbb' });
  ciRun(w);
  // only the order's comments are unreadable: the item's own steps read none
  const down = { ...w.github, api: (args, call) => (call === 'read the comments of an issue' && args.some((a) => /issues\/7000\//.test(a)) ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args, call)) };
  const r = await go(w, { ctx: { github: down } });
  assert.strictEqual(r.end, 'merged');
  assert.ok(w.cp().mergeCommit, 'the land is recorded');
  assert.strictEqual(w.issues.get(7000).state, 'OPEN');
  assert.strictEqual(w.lines.filter((l) => /order #7000 could not be read/.test(l)).length, 1, w.lines.join('\n'));
});
test('#7027: a token refused right after the land is not swallowed by the look', async (t) => {
  const w = await opened(t);
  partOf(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER, sha7: 'bbbbbbb' });
  ciRun(w);
  let refused = 0;
  const noCredential = { ...w.github, api: (args, call) => { if (call === 'read the comments of an issue' && args.some((a) => /issues\/7000\//.test(a))) { refused++; throw new NoCredentialError('the keychain has no item'); } return w.github.api(args, call); } };
  const r = await go(w, { ctx: { github: noCredential } });
  assert.ok(refused > 0, 'the look read the order, and its token was refused');
  assert.strictEqual(r.end, 'waiting', JSON.stringify(r));
  assert.ok(w.cp().mergeCommit, 'the land is recorded');
  assert.strictEqual(w.issues.get(7000).state, 'OPEN');
});
