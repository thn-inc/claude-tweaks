'use strict';
// Carrying out /answer run-again at Merge's CI step (#6809): on a red CI hold and on a no-ci-run hold, the pull request is
// closed, the branch brought up to date, and a new pull request opened whose own CI run is read.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const merge = require(path.join(LIB, 'engine', 'merge'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { readWaiting } = require(path.join(LIB, 'engine', 'events'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { world, runWith, cardText } = require('./engine-world');

const GH_CAP = 2000;
const RUN = 4411;
const JOB = 9001;
const PR = 50;
const FINDINGS = { v: 1, readings: { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'The diff changes only what the issue asks.' }, findings: [] };

const bounded = (t) => world(t, { ghCap: GH_CAP, autoCi: false, granted: false, untilMerge: false });
// A run ends where Test has passed, as in merge.test.js: a trip back reads as Build and Test again.
const afterTest = (s, cp) => (checkpoint.phaseOf(cp) === 'review' ? { end: 'tested', reason: null } : null);
async function go(w, extra = {}) {
  const r = await runWith(w, runItem, { ...extra, deps: { beforeStep: afterTest, ...(extra.deps || {}) } });
  assert.strictEqual(w.overCap, false, `the run made more than ${GH_CAP} gh calls: it looped (${JSON.stringify(r)})`);
  return r;
}
const edit = (file = 'src/a.js', text = 'the change') => ({
  act: ({ workDir }) => { fs.mkdirSync(path.dirname(path.join(workDir, file)), { recursive: true }); fs.appendFileSync(path.join(workDir, file), `// ${text}\n`); },
  card: cardText('done'),
});
const opens = (w) => w.writes.filter((x) => x.method === 'POST' && /\/pulls$/.test(x.path));
const kinds = (w, kind) => w.events().filter((e) => e.kind === kind);
const last = (w) => { const l = w.cp().last; return `${l.station} · ${l.step}`; };
const comment = (w, body, login = 'boss', type = 'User') => { const id = ++w.commentIds; w.comments.push({ number: 7, id, login, type, body }); return id; };
const replies = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes('<!-- engine-reply')).map((c) => c.body.split('\n')[0]);
const decisions = (w) => kinds(w, 'decided').map((e) => [e.decision, e.by]);

// To the CI step with the pull request open: Build and Test ran for real, Review is forged as passed, and an admin granted
// auto:merge; the first Merge pass opens the pull request and finds no run yet.
async function opened(t) {
  const w = bounded(t);
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'tested');
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify(FINDINGS));
  const issue = w.issues.get(7);
  issue.labels = [...issue.labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
  w.permissions.boss = 'admin';
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci']);
  assert.strictEqual(w.pulls.get(PR).state, 'open');
  return w;
}
function ciRun(w, { conclusion = 'success' } = {}) {
  w.runs.push({ id: RUN, event: 'pull_request', status: 'completed', conclusion, headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN, [{ id: JOB, name: 'test', status: 'completed', conclusion }]);
}
function trunkCommit(w, file = null, text = 'elsewhere\n') {
  if (file) { fs.mkdirSync(path.dirname(path.join(w.seed, file)), { recursive: true }); fs.writeFileSync(path.join(w.seed, file), text); w.sh(w.seed, 'add', '-A'); }
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  return w.remoteBranch('trunk');
}
// A writer without admin rights pushes one commit on top of the held branch.
function foreignPush(w, branch) {
  const c = path.join(w.root, 'foreign');
  w.sh(w.root, 'clone', '-q', w.bare, 'foreign');
  w.sh(c, 'checkout', '-q', branch);
  fs.writeFileSync(path.join(c, 'evil.js'), 'unreviewed\n');
  w.sh(c, 'add', 'evil.js');
  w.sh(c, 'commit', '-q', '-m', 'foreign');
  w.sh(c, 'push', '-q', 'origin', branch);
}

const NEW_PR = PR + 1;
// Stops the run once the item is set to open a pull request: what the carry's move left can be read before Merge's open.
const stopAtOpen = (s, cp) => (merge.phaseOfMerge(cp) === 'open' && !cp.held ? { end: 'at-open', reason: null } : null);
const pullCloses = (w, number) => w.pullPatches.filter((p) => p.number === number && p.state === 'closed').length;

// Held third-trip-back at merge · ci by a red run, with two trips used.
async function heldRed(t) {
  const w = await opened(t);
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { roundTrips: 2 }), w.ctx().now);
  ciRun(w, { conclusion: 'failure' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back']);
  assert.strictEqual(w.pulls.get(PR).state, 'closed', 'red CI closed the pull request');
  return w;
}

// Held no-ci-run: no run ten minutes after the pull request opened, the pull request left open.
async function heldNoRun(t) {
  const w = await opened(t);
  w.tick(11 * 60 * 1000);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-ci-run']);
  assert.strictEqual(w.pulls.get(PR).state, 'open');
  return w;
}

test('AC8.1 AC8.2 AC8.3 AC8.4: run-again on a red CI hold opens a new pull request, and the earlier red run is not read', async (t) => {
  const w = await heldRed(t);
  const before = w.cp();
  assert.deepStrictEqual(before.question.offers, ['run-again', 'change', 'stop']);
  const helds = kinds(w, 'held').length;
  const id = comment(w, '/answer run-again');
  const r = await go(w, { deps: { beforeStep: stopAtOpen } });
  assert.strictEqual(r.end, 'at-open', JSON.stringify(r));
  const cp = w.cp();
  assert.deepStrictEqual([cp.pr, cp.held, cp.question, cp.lastAnswer, cp.roundTrips, cp.commit], [null, null, null, id, 2, before.commit]);
  assert.deepStrictEqual(cp.ciSeen, { commit: before.commit, runs: [RUN] });
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.deepStrictEqual(replies(w), ['Carried out: /answer run-again.']);
  assert.deepStrictEqual(kinds(w, 'decided').map((e) => [e.decision, e.by, e.station, e.step]), [['run-again', 'maintainer', 'merge', 'ci']]);
  assert.ok(w.lines.some((l) => l.includes(`answer carried out: run-again; CI runs again on ${before.branch}`)), w.lines.join(' | '));
  // the next pass opens a new pull request; GitHub lists only the earlier pull request's red run for the commit: a wait
  const next = await go(w);
  assert.deepStrictEqual([next.end, next.reason], ['waiting', 'ci'], JSON.stringify(next));
  assert.strictEqual(w.cp().pr, NEW_PR);
  assert.strictEqual(w.pulls.get(NEW_PR).state, 'open');
  assert.deepStrictEqual([kinds(w, 'sent-back').length, kinds(w, 'held').length, w.cp().roundTrips], [0, helds, 2]);
});

test('AC9.1 AC9.2: run-again on a no-ci-run hold closes the pull request, ends the repository wait and opens a new one', async (t) => {
  const w = await heldNoRun(t);
  assert.ok(readWaiting(w.dir)['repo:acme/widgets'], 'the no-ci-run hold opened the repository wait');
  const launches = w.launches.length;
  comment(w, '/answer run-again');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.strictEqual(w.cp().pr, NEW_PR);
  assert.strictEqual(w.pulls.get(NEW_PR).state, 'open');
  assert.deepStrictEqual([w.cp().roundTrips || 0, w.launches.length], [0, launches]);
  assert.strictEqual(readWaiting(w.dir)['repo:acme/widgets'], undefined, 'the repository wait has ended');
  assert.deepStrictEqual(replies(w), ['Carried out: /answer run-again.']);
  assert.deepStrictEqual(decisions(w), [['run-again', 'maintainer']]);
});

test('AC9.3: a kill between the repository wait\'s end and the move: the next pass carries the answer out once', async (t) => {
  const w = await heldNoRun(t);
  comment(w, '/answer run-again');
  // a kill at the first clock read once the repository wait has ended and before the move's decided event
  let dead = false;
  const now = () => { if (!dead && !readWaiting(w.dir)['repo:acme/widgets'] && decisions(w).length === 0) { dead = true; throw new Error('killed here'); } return new Date(w.now); };
  await go(w, { ctx: { now } });
  assert.ok(dead, 'killed after the wait ended');
  assert.ok(w.cp().held, 'the move did not run');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  assert.deepStrictEqual(replies(w), ['Carried out: /answer run-again.']);
  assert.deepStrictEqual(decisions(w), [['run-again', 'maintainer']]);
  assert.strictEqual(readWaiting(w.dir)['repo:acme/widgets'], undefined);
  assert.strictEqual(opens(w).length, 2, 'one new pull request');
});

test('AC13.1 AC13.2: run-again at CI on a branch moved by another hand leaves the pull request open and is refused once', async (t) => {
  const w = await heldNoRun(t);
  const before = w.cp();
  foreignPush(w, before.branch);
  const id = comment(w, '/answer run-again');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-ci-run'], JSON.stringify(r));
  assert.strictEqual(w.pulls.get(PR).state, 'open', 'not closed: the head is not the engine\'s');
  const rs = replies(w);
  assert.strictEqual(rs.length, 1, JSON.stringify(rs));
  assert.ok(rs[0].startsWith('This /answer could not be carried out: the branch moved on GitHub since the facts were checked, and not by the engine.'), rs[0]);
  const cp = w.cp();
  assert.strictEqual(cp.lastAnswer, id);
  assert.ok(cp.held);
  assert.deepStrictEqual(cp.question, before.question);
  assert.deepStrictEqual([decisions(w).length, opens(w).length], [0, 1]);
});

test('AC14.1 AC14.2 AC14.3: run-again at CI whose push is refused waits on setup; once the push goes through it is carried out once', async (t) => {
  const w = await heldNoRun(t);
  const before = w.cp();
  trunkCommit(w);
  comment(w, '/answer run-again');
  const exec = (file, args, o) => (file === 'git' && args.includes('push') ? { code: 1, signal: null, stdout: '', stderr: 'remote: refused', error: 'exited with 1' } : w.exec(file, args, o));
  const r = await go(w, { deps: { exec } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('refused'), r.text);
  const wait = kinds(w, 'waiting').pop();
  assert.deepStrictEqual([wait.station, wait.step], ['merge', 'ci'], JSON.stringify(wait));
  const cp = w.cp();
  assert.deepStrictEqual([last(w), Boolean(cp.held), cp.question], ['merge · open', true, before.question]);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.deepStrictEqual(replies(w), []);
  const next = await go(w);
  assert.deepStrictEqual([next.end, next.reason], ['waiting', 'ci'], JSON.stringify(next));
  assert.deepStrictEqual(replies(w), ['Carried out: /answer run-again.']);
  assert.deepStrictEqual(decisions(w), [['run-again', 'maintainer']]);
  assert.deepStrictEqual([opens(w).length, w.cp().pr], [2, NEW_PR]);
  const after = w.cp();
  assert.deepStrictEqual([after.ciSeen, after.pushed, w.remoteBranch(after.branch)], [null, true, after.commit]);
  assert.notStrictEqual(after.commit, before.commit, 'main was brought in');
});

test('AC15.1 AC15.2 AC15.3: a kill after the close and before the reply: no second close, one reply, one decided, one new pull request', async (t) => {
  const w = await heldNoRun(t);
  comment(w, '/answer run-again');
  let dead = false;
  const api = (args, call) => {
    const res = w.github.api(args, call);
    if (!dead && args.includes('PATCH') && args.some((a) => /\/pulls\/50$/.test(a))) { dead = true; throw new Error('killed here'); }
    return res;
  };
  await go(w, { ctx: { github: { ...w.github, api } } });
  assert.ok(dead, 'killed after the close');
  assert.deepStrictEqual([w.pulls.get(PR).state, replies(w).length, Boolean(w.cp().held)], ['closed', 0, true]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  assert.strictEqual(pullCloses(w, PR), 1, 'no second close call');
  assert.deepStrictEqual(replies(w), ['Carried out: /answer run-again.']);
  assert.deepStrictEqual(decisions(w), [['run-again', 'maintainer']]);
  assert.deepStrictEqual([opens(w).length, w.cp().pr], [2, NEW_PR]);
});

test('AC16.1: no run for the new pull request in ten minutes holds no-ci-run again, offering run-again', async (t) => {
  const w = await heldRed(t);
  comment(w, '/answer run-again');
  assert.deepStrictEqual([(await go(w)).reason, w.cp().pr], ['ci', NEW_PR]);
  w.tick(11 * 60 * 1000);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-ci-run'], JSON.stringify(r));
  assert.deepStrictEqual(w.cp().question.offers, ['run-again', 'change', 'stop']);
  assert.strictEqual(kinds(w, 'sent-back').length, 0);
});

test('AC11.5: run-again at CI that meets a conflict with main is refused, the pull request already closed', async (t) => {
  const w = await heldNoRun(t);
  const before = w.cp();
  trunkCommit(w, 'src/a.js', 'the same place, another way\n');
  const launches = w.launches.length;
  const id = comment(w, '/answer run-again');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-ci-run'], JSON.stringify(r));
  assert.strictEqual(w.pulls.get(PR).state, 'closed', 'bringUpToDate closed it through beforeMerge');
  const rs = replies(w);
  assert.strictEqual(rs.length, 1, JSON.stringify(rs));
  assert.ok(rs[0].startsWith('This /answer could not be carried out: main conflicts with the branch, so the step cannot run again on it; answer change to have a build settle the conflict. The question is still open.'), rs[0]);
  const cp = w.cp();
  assert.deepStrictEqual([cp.lastAnswer, Boolean(cp.held), cp.question.id, cp.commit], [id, true, before.question.id, before.commit]);
  assert.deepStrictEqual([decisions(w).length, kinds(w, 'sent-back').length, w.launches.length, opens(w).length], [0, 0, launches, 1]);
});

test('the pickup on a run-again at CI: answer and answeredAt from the comment, and no behind, since the move leaves the item at open', async (t) => {
  const WHEN = '2026-12-16T10:00:00Z';
  for (const held of [heldRed, heldNoRun]) {
    const w = await held(t);
    const id = ++w.commentIds;
    w.comments.push({ number: 7, id, login: 'boss', type: 'User', body: '/answer run-again', createdAt: WHEN });
    await go(w, { deps: { beforeStep: stopAtOpen, behind: 'acme/widgets#8' } });
    const [e] = kinds(w, 'decided');
    assert.deepStrictEqual([e.decision, e.station, e.step, e.answer, e.answeredAt, 'behind' in e], ['run-again', 'merge', 'ci', id, WHEN, false], held.name);
  }
});
