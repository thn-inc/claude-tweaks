'use strict';
// The one end without a merge (#6386, Task 7).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { endWithoutMerge, closingText } = require(path.join(LIB, 'engine', 'end'));
const pulls = require(path.join(LIB, 'engine', 'pulls'));
const { makeState, SetupFault } = require(path.join(LIB, 'engine', 'item-state'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const claim = require(path.join(LIB, 'engine', 'claim'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { world, SLUG, MACHINE, MACHINE_ID } = require('./engine-world');

const COMMIT = '4f2c9d1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const WHERE = { station: 'merge', step: 'facts' };

function seeded(t, { pr = 52, claimed = true } = {}) {
  const w = world(t);
  const example = JSON.parse(readText(path.join(ENGINE, 'examples', 'checkpoint.json')));
  fs.mkdirSync(path.join(w.itemDir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'work', 'x.txt'), 'x');
  const cp = { ...example, item: `${SLUG}#7`, branch: 'item/7-1', commit: COMMIT, pr, question: { id: 3, kind: 'guarded-file', offers: ['merge', 'change', 'stop'] } };
  checkpoint.writeCheckpoint(w.itemDir, cp, new Date(w.now));
  if (pr !== null) w.pulls.set(pr, { state: 'open' });
  if (claimed) assert.strictEqual(claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: w.ctx().runId, now: new Date(w.now), host: MACHINE, machine: MACHINE_ID }).ok, true);
  const s = makeState({ ctx: w.ctx(), deps: w.deps() });
  return { w, s, cp };
}
const closing = (w) => w.comments.filter((c) => c.body.includes('<!-- engine-end widgets#7 item/7-1 -->'));
const stoppedEvents = (w) => w.events().filter((e) => e.kind === 'stopped');

for (const [why, removeReady] of [['stop', true], ['grant-removed', false], ['take-out', false]]) {
  test(`AC9.1: every end without a merge leaves the same things (${why})`, (t) => {
    const { w, s, cp } = seeded(t);
    const r = endWithoutMerge(s, cp, { why, where: WHERE, removeReady });
    assert.strictEqual(r.end, 'stopped');
    assert.strictEqual(r.reason, why);
    assert.match(r.text, /item\/7-1/);
    assert.match(r.text, /4f2c9d1/);
    const c = closing(w);
    assert.strictEqual(c.length, 1);
    assert.strictEqual(c[0].body, `The engine stopped work on this item. The branch item/7-1 is kept at 4f2c9d1.\n<!-- engine-end widgets#7 item/7-1 -->`);
    assert.deepStrictEqual(w.pullPatches, [{ number: 52, state: 'closed' }]);
    assert.strictEqual(w.pulls.get(52).state, 'closed');
    assert.strictEqual(fs.existsSync(w.itemDir), false);
    assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
    const ev = stoppedEvents(w);
    assert.strictEqual(ev.length, 1);
    assert.strictEqual(ev[0].reason, why);
    assert.strictEqual(ev[0].station, 'merge');
    const readyRemoved = w.labels.filter((l) => l.method === 'DELETE' && l.label === LABELS.READY);
    assert.strictEqual(readyRemoved.length, removeReady ? 1 : 0);
  });
}

test('an end whose branch was never pushed says so, and claims no kept branch', (t) => {
  const { w, s, cp } = seeded(t, { pr: null });
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...checkpoint.readCheckpoint(w.itemDir), pushed: false, commit: '' }));
  const r = endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: true });
  assert.deepStrictEqual([r.end, r.text], ['stopped', 'stopped; the branch item/7-1 was never pushed']);
  assert.deepStrictEqual(closing(w).map((c) => c.body), ['The engine stopped work on this item. The branch item/7-1 was never pushed, so it is not kept.\n<!-- engine-end widgets#7 item/7-1 -->']);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('a repeated end posts one closing comment and closes once', (t) => {
  const { w, s, cp } = seeded(t);
  const saved = readText(path.join(w.itemDir, 'checkpoint.json'));
  endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: true });
  fs.mkdirSync(path.join(w.itemDir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...JSON.parse(saved), ending: 'stop', question: null }));
  const again = endWithoutMerge(makeState({ ctx: w.ctx(), deps: w.deps() }), cp, { why: 'stop', where: WHERE, removeReady: true });
  assert.strictEqual(again.end, 'stopped');
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(w.pullPatches.length, 1);
  assert.strictEqual(stoppedEvents(w).length, 1, 'the checkpoint already had ending: no second event');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('an ending with stopPending (a stop\'s move, then a kill) writes the stopped event once; with neither, none', (t) => {
  const { w, s, cp } = seeded(t);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...checkpoint.readCheckpoint(w.itemDir), ending: 'stop', stopPending: true, question: null }));
  const r = endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: true });
  assert.strictEqual(r.end, 'stopped');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.reason, e.step]), [['stop', 'facts']]);
  // a question still recorded beside ending is not a lost event by itself
  const other = seeded(t);
  fs.writeFileSync(path.join(other.w.itemDir, 'checkpoint.json'), JSON.stringify({ ...checkpoint.readCheckpoint(other.w.itemDir), ending: 'stop' }));
  endWithoutMerge(other.s, other.cp, { why: 'stop', where: WHERE, removeReady: true });
  assert.strictEqual(stoppedEvents(other.w).length, 0);
});

test('a stop whose stopped event was written, then a failed later step, writes no second stopped on the repeat', (t) => {
  const { w, s, cp } = seeded(t);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...checkpoint.readCheckpoint(w.itemDir), ending: 'stop', stopPending: true, question: null }));
  w.pullsDown = true;
  assert.throws(() => endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: true }), (e) => e instanceof SetupFault && /pull request could not be closed/.test(e.message));
  assert.deepStrictEqual([stoppedEvents(w).length, w.cp().ending, w.cp().stopPending], [1, 'stop', null]);
  w.pullsDown = false;
  endWithoutMerge(makeState({ ctx: w.ctx(), deps: w.deps() }), cp, { why: 'stop', where: WHERE, removeReady: true });
  assert.strictEqual(stoppedEvents(w).length, 1, 'the move cleared stopPending: the repeat writes no second stopped');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('a release whose label could not be removed is said in one line, and the folder goes', (t) => {
  const { w, cp } = seeded(t);
  const github = { ...w.github, api: (args) => (args.some((a) => /\/labels\/bot%3Ain-progress$/.test(a)) ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args)) };
  const s = makeState({ ctx: w.ctx({ github }), deps: w.deps() });
  const r = endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: false });
  assert.strictEqual(r.end, 'stopped');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  const said = w.lines.filter((l) => /the claim is released; /.test(l));
  assert.strictEqual(said.length, 1, w.lines.join('\n'));
  assert.match(said[0], /label bot:in-progress: HTTP 502/);
});

test('a comment by another login with the marker does not count as the engine\'s', (t) => {
  const { w, s, cp } = seeded(t);
  w.comments.push({ number: 7, id: 5, login: 'someone', type: 'User', body: 'x\n<!-- engine-end widgets#7 item/7-1 -->' });
  endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: false });
  assert.strictEqual(closing(w).length, 2);
});

test('an end with no pull request closes nothing', (t) => {
  const { w, s, cp } = seeded(t, { pr: null });
  endWithoutMerge(s, cp, { why: 'grant-removed', where: WHERE, removeReady: false });
  assert.deepStrictEqual(w.pullPatches, []);
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('an already closed pull request is not closed again', (t) => {
  const { w, s, cp } = seeded(t);
  w.pulls.get(52).state = 'closed';
  endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: false });
  assert.deepStrictEqual(w.pullPatches, []);
});

test('a failed close throws and keeps the checkpoint with ending, so a repeat finishes', (t) => {
  const { w, s, cp } = seeded(t);
  w.pullsDown = true;
  assert.throws(() => endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: true }), (e) => e instanceof SetupFault && /pull request could not be closed/.test(e.message));
  assert.strictEqual(w.cp().ending, 'stop');
  assert.strictEqual(w.cp().question, null);
  assert.strictEqual(closing(w).length, 0);
  assert.ok(fs.existsSync(w.itemDir));
  w.pullsDown = false;
  endWithoutMerge(makeState({ ctx: w.ctx(), deps: w.deps() }), cp, { why: 'stop', where: WHERE, removeReady: true });
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(stoppedEvents(w).length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('a failed closing comment throws before the folder is removed', (t) => {
  const { w, s, cp } = seeded(t);
  w.commentsDown = true;
  assert.throws(() => endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: true }), (e) => e instanceof SetupFault && /closing comment/.test(e.message));
  assert.ok(fs.existsSync(w.itemDir));
  assert.strictEqual(w.labels.filter((l) => l.method === 'DELETE' && l.label === LABELS.READY).length, 0);
});

test('a failed release is said, not thrown, and keeps the folder and ending so a repeat finishes', (t) => {
  const { w, s, cp } = seeded(t);
  const blob = w.blobs.get('claims/issue-7.json');
  w.blobs.set('claims/issue-7.json', { ...blob, content: 'not json' });
  const r = endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: false });
  assert.strictEqual(r.end, 'stopped');
  assert.ok(w.lines.some((l) => /the claim stays: /.test(l)), w.lines.join('\n'));
  assert.ok(fs.existsSync(w.itemDir), 'the folder stays while the claim does');
  assert.strictEqual(w.cp().ending, 'stop');
  w.blobs.set('claims/issue-7.json', blob);
  endWithoutMerge(makeState({ ctx: w.ctx(), deps: w.deps() }), cp, { why: 'stop', where: WHERE, removeReady: false });
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(w.pullPatches.length, 1);
  assert.strictEqual(stoppedEvents(w).length, 1);
});

test('a repeat from a partly finished end does only what is left', (t) => {
  const { w, s, cp } = seeded(t);
  const first = checkpoint.readCheckpoint(w.itemDir);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...first, ending: 'stop', question: null }));
  w.pulls.get(52).state = 'closed';
  assert.strictEqual(pulls.postComment(w.github, SLUG, 7, closingText('widgets', 7, 'item/7-1', COMMIT)).ok, true);
  const r = endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: false });
  assert.strictEqual(r.end, 'stopped');
  assert.strictEqual(closing(w).length, 1, 'no second comment');
  assert.deepStrictEqual(w.pullPatches, [], 'no second close');
  assert.strictEqual(stoppedEvents(w).length, 0);
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('a repeat releases with, and returns, the ending the checkpoint records', (t) => {
  const { w, s, cp } = seeded(t);
  const first = checkpoint.readCheckpoint(w.itemDir);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...first, ending: 'grant-removed', question: null }));
  const r = endWithoutMerge(s, cp, { why: 'stop', where: WHERE, removeReady: false });
  assert.strictEqual(r.reason, 'grant-removed');
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).reason, 'grant-removed');
});

test('removeCopy removes only the working copy', (t) => {
  const { w } = seeded(t, { claimed: false });
  workspace.removeCopy(w.itemDir);
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'work')), false);
  assert.ok(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')));
  workspace.removeCopy(w.itemDir); // absent is fine
  assert.throws(() => workspace.removeCopy(path.join(w.root, 'elsewhere')), /items\/\{name\}/);
});
