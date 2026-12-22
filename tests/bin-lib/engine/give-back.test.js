'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const gb = require('../../../plugin/bin/lib/engine/give-back');
const mk = require('../../../plugin/bin/lib/engine/given-back-marker');
const holds = require('../../../plugin/bin/lib/engine/holds');
const shapes = require('../../../plugin/bin/lib/engine/shapes');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const claim = require(path.join(LIB, 'engine', 'claim'));
const pulls = require(path.join(LIB, 'engine', 'pulls'));
const issues = require(path.join(LIB, 'engine', 'issues'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const events = require(path.join(LIB, 'engine', 'events'));
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const { readText } = require('../../helpers/read-skill');
const { world, SLUG, MACHINE, MACHINE_ID } = require('./engine-world');

const planArgs = { where: 'plan', need: 'network', words: "to add the package 'yaml' (task 2)", built: null, points: 0.08, repoName: 'claude-tweaks', number: 5302, release: '6.201.0' };
const PLAN = `The engine gives this item back at Plan: the work needs something no engine worker may do.
  Needs, in the planner's words and not checked: the network, to add the package 'yaml' (task 2)
  Spent 0.08 points. Nothing was built. The engine has released its claim.
  The item keeps \`ready\` and its grant. The session lane's queue takes it at its next pull, from plugin 6.201.0 on.
  The engine starts no session. A pull is yours to start, or your routine's; \`/claude-tweaks:dispatch #5302\`
  builds this item at once.
  The engine does not take it again while this comment stands. Deleting the comment helps only before a session
  claims the item, and only if you have edited the issue so that the need is gone. Otherwise the planner gives
  it back again, for the price of another plan.
<!-- engine-given-back claude-tweaks#5302 network -->`;
const MARKER = '<!-- engine-given-back claude-tweaks#5302 network -->';

test('GIVEN_BACK_NEEDS derives from NEEDS_WORDS', () => {
  assert.deepStrictEqual([...shapes.GIVEN_BACK_NEEDS], [...shapes.NEEDS_WORDS.filter((w) => w !== 'other'), 'large']);
  assert.deepStrictEqual(Object.keys(mk.NEED_LABELS), shapes.NEEDS_WORDS.filter((w) => w !== 'other'));
});

test('AC1.1: the Plan form is exactly the drawn comment', () => {
  assert.strictEqual(gb.givenBackComment(planArgs), PLAN);
});

test('AC1.2: the release named is the one passed', () => {
  assert.ok(gb.givenBackComment({ ...planArgs, release: '9.9.9' }).includes('from plugin 9.9.9 on.'));
});

test('AC2.1: the proved-large form', () => {
  const c = gb.givenBackComment({ where: 'build', need: 'large', words: null, built: 'the parser and half the tests', points: 1.25, repoName: 'claude-tweaks', number: 5302, release: '6.201.0' });
  const lines = c.split('\n');
  assert.strictEqual(lines[0], 'The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.');
  assert.strictEqual(lines[1], "  Built, in the builder's words and not checked: the parser and half the tests");
  assert.strictEqual(lines[2], '  Spent 1.25 points. The engine has released its claim.');
  assert.ok(c.includes('Otherwise a builder gives\n  it back again, for the price of another plan and build.'));
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-given-back claude-tweaks#5302 large -->');
  assert.ok(gb.givenBackComment({ where: 'build', need: 'large', built: null, points: 1, repoName: 'r', number: 1, release: '1.0.0' }).split('\n')[1] === '  Nothing was built.');
});

test('the Plan large form names its cause, keeps the Build large form, and reads back as large', () => {
  const mk = require(path.join(LIB, 'engine', 'given-back-marker'));
  const c = gb.givenBackComment({ where: 'plan', need: 'large', words: 'the plan needs more than 8 tasks', built: null, points: 0.5, repoName: 'r', number: 9, release: '1.0.0' });
  const lines = c.split('\n');
  assert.strictEqual(lines[0], 'The engine gives this item back: the plan needs more than 8 tasks.');
  assert.strictEqual(lines[1], '  Nothing was built.');
  assert.strictEqual(lines[2], '  Spent 0.50 points. The engine has released its claim.');
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-given-back r#9 large -->');
  assert.ok(c.includes('Otherwise the planner gives\n  it back again, for the price of another plan.'));
  assert.deepStrictEqual(mk.readGivenBack(c), { station: 'Plan', need: 'large', words: null, points: '0.50' }, 'a plan given back as large reads back at Plan');
  const build = gb.givenBackComment({ where: 'build', need: 'large', words: 'the plan would change around the tasks already built', built: 'x', points: 1, repoName: 'r', number: 9, release: '1.0.0' });
  assert.strictEqual(build.split('\n')[0], 'The engine gives this item back: the plan would change around the tasks already built.');
  assert.deepStrictEqual(mk.readGivenBack(build), { station: 'Build', need: 'large', words: null, points: '1.00' });
  const nothingBuilt = gb.givenBackComment({ where: 'build', need: 'large', built: null, points: 1, repoName: 'r', number: 9, release: '1.0.0' });
  assert.strictEqual(mk.readGivenBack(nothingBuilt).station, 'Build', 'nothing built at Build is still the Build form');
});

test('AC3.1: the Build large form names its cause', () => {
  const c = gb.givenBackComment({ where: 'build', need: 'large', words: 'the plan needs more than 10 tasks', built: 'x', points: 1, repoName: 'r', number: 9, release: '1.0.0' });
  const lines = c.split('\n');
  assert.strictEqual(lines[0], 'The engine gives this item back: the plan needs more than 10 tasks.');
  assert.strictEqual(lines[1], "  Built, in the builder's words and not checked: x");
  assert.strictEqual(lines[2], '  Spent 1.00 points. The engine has released its claim.');
  assert.deepStrictEqual(mk.readGivenBack(c), { station: 'Build', need: 'large', words: null, points: '1.00' });
  // an ending written before its words were kept (words undefined) reads as the old sentence
  assert.strictEqual(gb.givenBackComment({ where: 'build', need: 'large', built: null, points: 1, repoName: 'r', number: 9, release: '1.0.0' }).split('\n')[0], 'The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.');
});

test('a large give-back at Plan ends the run with given back at Plan: large; at Build it stays given back at Build: proved large', (t) => {
  const w = world(t);
  seed(w);
  const r = gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), { where: 'plan', need: 'large', words: 'the plan needs more than 8 tasks', built: null, spent: 0.5 });
  assert.strictEqual(r.text, 'given back at Plan: large');
  const w2 = world(t);
  seed(w2);
  const r2 = gb.giveBack(stateOf(w2), checkpoint.readCheckpoint(w2.itemDir), { where: 'build', need: 'large', words: null, built: 'half the parser', spent: 1.25 });
  assert.strictEqual(r2.text, 'given back at Build: proved large');
});

test('the Build form with a need', () => {
  const c = gb.givenBackComment({ ...planArgs, where: 'build', built: 'the helper' });
  const lines = c.split('\n');
  assert.strictEqual(lines[0], 'The engine gives this item back at Build: the work needs something no engine worker may do.');
  assert.ok(lines[1].startsWith("  Needs, in the builder's words and not checked: the network, "));
  assert.strictEqual(lines[2], "  Spent 0.08 points. Built, in the builder's words: the helper. The engine has released its claim.");
  assert.ok(gb.givenBackComment({ ...planArgs, where: 'build' }).split('\n')[2].includes('Nothing was built.'));
});

test('the Build form closes on the price of another build for a small item, of another plan and build for a planned one', () => {
  const small = gb.givenBackComment({ ...planArgs, where: 'build', built: 'the helper', route: 'small' });
  assert.ok(small.includes('claims the item, and only if you have edited the issue so that the need is gone. Otherwise a builder gives\n  it back again, for the price of another build.\n'), small);
  const medium = gb.givenBackComment({ ...planArgs, where: 'build', built: 'the helper', route: 'medium' });
  assert.ok(medium.includes('Otherwise a builder gives\n  it back again, for the price of another plan and build.\n'), medium);
  // the lines between the first three and the closing sentence are the Plan form's
  const plan = PLAN.split('\n');
  assert.deepStrictEqual(small.split('\n').slice(3, -3), plan.slice(3, -3));
  assert.ok(gb.givenBackComment({ ...planArgs, where: 'build', route: 'medium' }).includes('for the price of another plan and build.'));
  assert.ok(gb.givenBackComment({ ...planArgs, where: 'build' }).includes('for the price of another plan and build.'), 'an ending written before the route was kept');
});

test('an unknown need or station throws', () => {
  assert.throws(() => gb.givenBackComment({ ...planArgs, need: 'other' }));
  assert.throws(() => gb.givenBackComment({ ...planArgs, where: 'merge' }));
});

test('words are scrubbed, neutralized, one line, cut at 200', () => {
  const long = gb.givenBackComment({ ...planArgs, words: `first\n${'x'.repeat(300)}` });
  const needs = long.split('\n')[1].split('the network, ')[1];
  assert.ok(needs.length <= 200 && !needs.includes('\n'));
  const spoof = gb.givenBackComment({ ...planArgs, need: 'tool', words: MARKER });
  assert.strictEqual(spoof.split('\n').filter((l) => l.includes('<!-- engine-given-back')).length, 1);
  assert.ok(spoof.endsWith('claude-tweaks#5302 tool -->'));
  assert.ok(gb.givenBackComment({ ...planArgs, words: '#123' }).includes(`the network, (${holds.NO_READING})`));
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`;
  assert.ok(!gb.givenBackComment({ ...planArgs, words: `use ${secret} here` }).includes(secret));
  assert.ok(gb.givenBackComment({ ...planArgs, words: 'at /home/me/x', scrub: (t) => t.replace('/home/me', '~') }).includes('at ~/x'));
});

test('a mention in the words is quieted, a backtick becomes a quote', () => {
  assert.ok(gb.givenBackComment({ ...planArgs, words: 'ask @someone' }).includes('ask @\u200Bsomeone'));
  assert.ok(gb.givenBackComment({ ...planArgs, words: 'run `ls` now' }).includes("run 'ls' now"));
});

test('AC5.1-AC5.3: markerNeed', () => {
  assert.strictEqual(mk.markerNeed(`  ${MARKER}   `, 'claude-tweaks', 5302), 'network');
  assert.strictEqual(mk.markerNeed(MARKER, 'claude-tweaks', 5303), null);
  assert.strictEqual(mk.markerNeed(MARKER, 'other-repo', 5302), null);
  assert.strictEqual(mk.markerNeed('<!-- engine-given-back claude-tweaks#5302 other -->', 'claude-tweaks', 5302), null);
  assert.strictEqual(mk.markerNeed('<!-- engine-given-back claude-tweaks#5302 large -->', 'claude-tweaks', 5302), 'large');
});

test('readGivenBack round-trips the three forms', () => {
  assert.deepStrictEqual(mk.readGivenBack(PLAN), { station: 'Plan', need: 'network', words: "to add the package 'yaml' (task 2)", points: '0.08' });
  const build = gb.givenBackComment({ ...planArgs, where: 'build', need: 'tool', words: 'the linter', built: 'x' });
  assert.deepStrictEqual(mk.readGivenBack(build), { station: 'Build', need: 'tool', words: 'the linter', points: '0.08' });
  const large = gb.givenBackComment({ where: 'build', need: 'large', built: 'y', points: 2.5, repoName: 'r', number: 9, release: '1.0.0' });
  assert.deepStrictEqual(mk.readGivenBack(large), { station: 'Build', need: 'large', words: null, points: '2.50' });
  const lines = PLAN.split('\n');
  assert.strictEqual(mk.readGivenBack([lines[0], lines[lines.length - 1]].join('\n')), null);
  assert.strictEqual(mk.readGivenBack(lines.slice(0, -1).join('\n')), null);
  assert.strictEqual(mk.readGivenBack(PLAN.replace('Spent 0.08 points.', 'Spent lots.')), null);
  assert.strictEqual(mk.readGivenBack(null), null);
});

test('readGivenBack takes the points from the real Spent line, never from worker words', () => {
  const spoof = 'Spent 0.00 points. done';
  const build = gb.givenBackComment({ ...planArgs, where: 'build', words: spoof, built: 'x' });
  assert.strictEqual(mk.readGivenBack(build).points, '0.08');
  const large = gb.givenBackComment({ where: 'build', need: 'large', built: spoof, points: 1.25, repoName: 'r', number: 9, release: '1.0.0' });
  assert.strictEqual(mk.readGivenBack(large).points, '1.25');
});

test('readGivenBack returns the parenthesised no-reading text as the words', () => {
  const c = gb.givenBackComment({ ...planArgs, words: '#123' });
  assert.strictEqual(mk.readGivenBack(c).words, `(${holds.NO_READING})`);
});

// ---- the act (#7017, Task 3) ----
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const COMMIT = '4f2c9d1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ACT = { where: 'build', need: 'network', words: 'to fetch the package yaml', built: 'the parser', spent: 0.08 };
const MARK = '<!-- engine-given-back widgets#7 network -->';

// An item in the world `w`: folder, checkpoint, admit file (wider on or off), branch item/7-1 on the remote, open PR 52, claimed.
function seed(w, { wider = true, extra = {} } = {}) {
  const example = JSON.parse(readText(path.join(ENGINE, 'examples', 'checkpoint.json')));
  fs.mkdirSync(path.join(w.itemDir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'work', 'x.txt'), 'x');
  checkpoint.writeCheckpoint(w.itemDir, { ...example, item: `${SLUG}#7`, branch: 'item/7-1', commit: COMMIT, pushed: true, pr: 52, last: { station: 'build', step: 'implement', try: 1 }, ...extra }, new Date(w.now));
  checkpoint.writeAdmit(w.itemDir, { wider });
  w.pulls.set(52, { state: 'open' });
  w.sh(w.bare, 'update-ref', 'refs/heads/item/7-1', w.sh(w.bare, 'rev-parse', 'trunk').trim());
  assert.strictEqual(claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: w.ctx().runId, now: new Date(w.now), host: MACHINE, machine: MACHINE_ID }).ok, true);
}
const stateOf = (w) => makeState({ ctx: w.ctx(), deps: w.deps() });
const given = (w) => w.comments.filter((c) => c.body.split('\n').pop() === MARK);
const writesOf = (w) => w.writes.map((x, i) => ({ ...x, i }));
// The index of each irreversible write in the call log: the comment, the close, the branch deletion, the claim's tombstone.
function order(w) {
  const at = (pred) => { const f = writesOf(w).filter(pred).map((x) => x.i); return f.length ? f[0] : -1; };
  const last = (pred) => { const f = writesOf(w).filter(pred).map((x) => x.i); return f.length ? f[f.length - 1] : -1; };
  const idx = {
    comment: at((x) => x.method === 'POST' && /issues\/7\/comments$/.test(x.path) && String(x.fields.body).endsWith(MARK)),
    close: at((x) => x.method === 'PATCH' && /pulls\/52$/.test(x.path)),
    branch: at((x) => x.method === 'DELETE' && /git\/refs\/heads\/item\/7-1$/.test(x.path)),
    release: last((x) => x.method === 'PUT' && /contents\/claims\/issue-7\.json/.test(x.path)),
  };
  return idx;
}
// The order law, as a helper so a control can feed it a log that breaks it.
function assertOrder(idx) {
  const seq = [idx.comment, idx.close, idx.branch, idx.release];
  assert.ok(seq.every((n) => n >= 0), `every write is in the log: ${JSON.stringify(idx)}`);
  for (let i = 1; i < seq.length; i++) assert.ok(seq[i - 1] < seq[i], `comment, close, branch, release in order: ${JSON.stringify(idx)}`);
}
// the claim's own write (the claim, then its tombstone): the tombstone is the second
const tombstones = (w) => w.writes.filter((x) => x.method === 'PUT' && /contents\/claims\/issue-7\.json/.test(x.path)).length - 1;

const WAIT_SCOPE = `item:${SLUG}#7`;
const openWait = (w) => events.startWait({ dir: w.dir, scope: WAIT_SCOPE, event: { repo: SLUG, item: 7, kind: 'waiting', reason: 'questions' }, now: new Date(w.now), account: 'primary' });

function assertEnded(w) {
  assert.strictEqual(WAIT_SCOPE in events.readWaiting(w.dir), false, 'the item\'s wait is ended');
  assert.strictEqual(given(w).length, 1, 'one comment with the marker');
  assert.strictEqual(w.events().filter((e) => e.kind === 'given-back').length, 1, 'one given-back event');
  assert.strictEqual(w.writes.filter((x) => x.method === 'DELETE' && /git\/refs\/heads/.test(x.path)).length >= 1, true);
  assert.strictEqual(w.sh(w.bare, 'branch', '--list', 'item/7-1').trim(), '', 'the branch is gone');
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true, 'the claim is released');
  assert.strictEqual(w.pulls.get(52).state, 'closed');
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the folder is gone');
}

test('AC3.1: after giveBack, one comment, branch gone, claim released, ready and auto:build kept, folder gone, one valid event', (t) => {
  const w = world(t);
  w.labelsTrack = true; // a label write changes the issue's labels in the world
  seed(w);
  const r = gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.deepStrictEqual(r, { end: 'given-back', need: 'network', text: 'given back at Build: needs the network' });
  assertEnded(w);
  const ev = w.events().filter((e) => e.kind === 'given-back');
  assert.deepStrictEqual([ev[0].where, ev[0].need, ev[0].points, ev[0].item], ['build', 'network', 0.08, 7]);
  assert.deepStrictEqual(shapes.validateEvent(ev[0]).errors || [], []);
  assert.deepStrictEqual(w.labels.filter((l) => l.method === 'DELETE' && ['ready', 'auto:build'].includes(l.label)), []);
  const kept = w.issues.get(7).labels;
  assert.ok(kept.includes('ready') && kept.includes('auto:build'), `labels kept: ${kept}`);
  assert.strictEqual(w.writes.filter((x) => x.method === 'DELETE' && /git\/refs\/heads/.test(x.path)).length, 1);
  assert.ok(w.lines.some((l) => l.includes('given back at Build: needs the network')), w.lines.join('\n'));
});

test('AC3.2: the call log orders comment, close, branch deletion, claim release', (t) => {
  const w = world(t);
  seed(w);
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assertOrder(order(w));
});

test('AC3.3: a release before the comment fails the order test', () => {
  assert.throws(() => assertOrder({ comment: 5, close: 6, branch: 7, release: 2 }), /in order/);
  assert.throws(() => assertOrder({ comment: 1, close: 6, branch: 4, release: 8 }), /in order/);
  assert.throws(() => assertOrder({ comment: -1, close: 6, branch: 7, release: 8 }), /every write/);
  assertOrder({ comment: 1, close: 2, branch: 3, release: 4 });
});

// The in-process kill: a seam throws before it runs (the write never happened) or after it ran (the write happened and its
// record did not). Both hide the windows inside a single seam call (a half-written file); checkpoint.test.js's own cases cover `move`'s.
const SEAMS = [[checkpoint, 'move'], [checkpoint, 'writeCheckpoint'], [pulls, 'postComment'], [issues, 'closePull'], [pulls, 'deleteBranch'], [claim, 'releaseClaim'], [workspace, 'remove'], [events, 'endWait']];
function killAt(t, k, mode) {
  let n = 0;
  let fired = false;
  const Kill = class extends Error {};
  for (const [obj, name] of SEAMS) {
    const real = obj[name];
    t.mock.method(obj, name, (...args) => {
      n++;
      const mine = n === k;
      if (mine) fired = true;
      if (mine && mode === 'before') throw new Kill('killed');
      const out = real.apply(obj, args);
      if (mine && mode === 'after') throw new Kill('killed');
      return out;
    });
  }
  return { Kill, count: () => n, fired: () => fired };
}

test('AC3.4 AC9.2: a kill at each write and a rerun through resumeGiveBack leaves the same end state', (t) => {
  // count the seam calls of one run
  const probe = world(t);
  seed(probe);
  openWait(probe);
  const counter = killAt(t, Infinity, 'before');
  gb.giveBack(stateOf(probe), checkpoint.readCheckpoint(probe.itemDir), ACT);
  const N = counter.count();
  t.mock.restoreAll();
  assert.ok(N >= 7, `at least seven seam calls, got ${N}`);
  for (const mode of ['before', 'after']) {
    for (let k = 1; k <= N; k++) {
      const w = world(t);
      seed(w);
      openWait(w);
      const kill = killAt(t, k, mode);
      // the folder's removal is caught by giveBack itself (it is said, the next run finishes): a kill there is a return, not a throw
      let killed = false;
      try { gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT); } catch (err) { if (!(err instanceof kill.Kill)) throw err; killed = true; }
      t.mock.restoreAll();
      const left = checkpoint.readCheckpoint(w.itemDir);
      assert.ok(kill.fired(), `kill ${mode} #${k} of ${N} was reached`);
      assert.ok(killed || k === N, `only the folder's removal swallows a kill (#${k} of ${N})`);
      // a kill before the first move leaves no ending: no run resumes it, the visit's own call is made again; with no folder left nothing resumes
      if (left !== null) {
        const r = left.ending ? gb.resumeGiveBack(stateOf(w)) : gb.giveBack(stateOf(w), left, ACT);
        assert.strictEqual(r.end, 'given-back', `rerun after ${mode} #${k}`);
      }
      assertEnded(w);
      assert.strictEqual(tombstones(w), 1, `one tombstone after ${mode} #${k}`);
      assert.strictEqual(w.writes.filter((x) => x.method === 'DELETE' && /git\/refs\/heads/.test(x.path)).length <= 2, true);
    }
  }
});

test('AC3.4: a kill after the branch deletion is not repeated once branchRemoved is recorded', (t) => {
  const w = world(t);
  seed(w);
  let deletes = 0;
  const realDelete = pulls.deleteBranch;
  t.mock.method(pulls, 'deleteBranch', (...a) => { deletes++; return realDelete(...a); });
  const realRelease = claim.releaseClaim;
  t.mock.method(claim, 'releaseClaim', () => { throw new Error('killed'); });
  assert.throws(() => gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT), /killed/);
  assert.strictEqual(checkpoint.readCheckpoint(w.itemDir).branchRemoved, true);
  claim.releaseClaim.mock.mockImplementation(realRelease);
  gb.resumeGiveBack(stateOf(w));
  assert.strictEqual(deletes, 1);
  assertEnded(w);
});

test('AC4.1: giveBack with plan.wider false throws and writes nothing', (t) => {
  const w = world(t);
  seed(w, { wider: false });
  const before = fs.readFileSync(path.join(w.itemDir, 'checkpoint.json'), 'utf8');
  const [claimWrites, claimEvents, claimComments] = [w.writes.length, w.events().length, w.comments.length]; // what the seed's claim made
  assert.throws(() => gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT), /setting line is on/);
  assert.strictEqual(w.events().length, claimEvents);
  assert.strictEqual(w.comments.length, claimComments);
  assert.strictEqual(w.writes.length, claimWrites);
  assert.strictEqual(fs.readFileSync(path.join(w.itemDir, 'checkpoint.json'), 'utf8'), before);
});

test('a missing admit file reads as the setting line off, not a TypeError', (t) => {
  const w = world(t);
  seed(w);
  fs.rmSync(path.join(w.itemDir, 'admit.json'), { force: true });
  assert.throws(() => gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT), /setting line is on/);
});

test('a sent draft is owed its outcome: the given-back event carries draftOutcome given-back and the draft is no longer owed', (t) => {
  const w = world(t);
  seed(w, { extra: { draftSent: true } });
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'given-back').map((e) => e.draftOutcome), ['given-back']);
  assert.strictEqual(checkpoint.readCheckpoint(w.itemDir), null, 'the folder is gone, the draft with it');
});

test('an item with no sent draft gives back with no draftOutcome', (t) => {
  const w = world(t);
  seed(w);
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.ok(w.events().filter((e) => e.kind === 'given-back').every((e) => !('draftOutcome' in e)));
});

test('AC9.1: after the last step the loop resumes nothing: no checkpoint folder, no open wait', (t) => {
  // the loop resumes from items/ folders and open waits; its own pass over the repository is not isolated here
  const w = world(t);
  seed(w);
  openWait(w);
  assert.ok(WAIT_SCOPE in events.readWaiting(w.dir), 'the wait is open before the act');
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.strictEqual(WAIT_SCOPE in events.readWaiting(w.dir), false, 'the wait is ended');
  assert.deepStrictEqual(checkpoint.itemFolders(w.dir).filter((f) => /widgets-7$/.test(f)), []);
});

test('AC9.3 AC9.4: nothing of the visit is kept: no checkpoint, no admit file, no work folder', (t) => {
  const w = world(t);
  seed(w);
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.strictEqual(checkpoint.readCheckpoint(w.itemDir), null);
  assert.strictEqual(checkpoint.readAdmit(w.itemDir), null);
  assert.strictEqual(fs.existsSync(w.workDir), false);
  assert.strictEqual(fs.existsSync(path.join(w.dir, 'kept-streams')), false);
});

test('no card is posted at a give-back', (t) => {
  const w = world(t);
  seed(w);
  checkpoint.writeCard(w.itemDir, 'a handoff line');
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.deepStrictEqual(w.comments.filter((c) => c.body.includes('<!-- engine-card')), []);
});

test('removeBranch: a branch already gone counts as deleted, and a rerun does not call DELETE again', (t) => {
  const w = world(t);
  seed(w);
  w.sh(w.bare, 'update-ref', '-d', 'refs/heads/item/7-1'); // gone before the act: the world answers 422, which counts as deleted
  const s = stateOf(w);
  const r = gb.removeBranch(s, checkpoint.readCheckpoint(w.itemDir));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.cp.branchRemoved, true);
  assert.strictEqual(checkpoint.readCheckpoint(w.itemDir).branchRemoved, true);
  const calls = w.writes.filter((x) => x.method === 'DELETE').length;
  assert.strictEqual(gb.removeBranch(s, checkpoint.readCheckpoint(w.itemDir)).ok, true);
  assert.strictEqual(w.writes.filter((x) => x.method === 'DELETE').length, calls);
});

test('removeBranch: a refused deletion returns ok false with the detail and records nothing', (t) => {
  const w = world(t);
  seed(w);
  t.mock.method(pulls, 'deleteBranch', () => ({ ok: false, detail: 'delete branch item/7-1: HTTP 500' }));
  const r = gb.removeBranch(stateOf(w), checkpoint.readCheckpoint(w.itemDir));
  assert.deepStrictEqual(r, { ok: false, detail: 'delete branch item/7-1: HTTP 500' });
  assert.strictEqual(checkpoint.readCheckpoint(w.itemDir).branchRemoved, undefined);
});

test('an existing engine comment with the marker is not posted twice; the same marker by another login does not count', (t) => {
  const w = world(t);
  seed(w);
  const s0 = stateOf(w);
  const mine = pulls.engineMatcher(s0.github, SLUG);
  const login = 'engine-bot'; // the world's own login (who() with no botSpellings)
  assert.strictEqual(mine(login), true);
  w.comments.push({ number: 7, id: 900, login, type: 'Bot', body: `other text above\n${MARK}\n` });
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.strictEqual(w.writes.filter((x) => x.method === 'POST' && /issues\/7\/comments$/.test(x.path) && String(x.fields.body).endsWith(MARK)).length, 0);

  const w2 = world(t);
  seed(w2);
  w2.comments.push({ number: 7, id: 901, login: 'someone-else', type: 'User', body: MARK });
  gb.giveBack(stateOf(w2), checkpoint.readCheckpoint(w2.itemDir), ACT);
  assert.strictEqual(w2.writes.filter((x) => x.method === 'POST' && /issues\/7\/comments$/.test(x.path) && String(x.fields.body).endsWith(MARK)).length, 1);
});

test('a comment that cannot be posted prints why, returns done false and keeps the folder, the claim and the branch', (t) => {
  const w = world(t);
  seed(w);
  w.commentsDown = true;
  const r = gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.strictEqual(r.done, false);
  assert.strictEqual(r.end, 'given-back');
  assert.ok(w.lines.some((l) => l.includes('could not be posted')));
  assert.strictEqual(fs.existsSync(w.itemDir), true);
  assert.strictEqual(checkpoint.readCheckpoint(w.itemDir).ending.commented, false);
  assert.strictEqual(w.writes.filter((x) => x.method === 'DELETE' && /git\/refs/.test(x.path)).length, 0);
  assert.strictEqual(tombstones(w), 0);
  w.commentsDown = false;
  assert.strictEqual(gb.resumeGiveBack(stateOf(w)).done, undefined);
  assertEnded(w);
});

test('the route is kept on the ending, so a resumed give-back of a small item posts the same closing sentence', (t) => {
  const w = world(t);
  seed(w);
  w.commentsDown = true;
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), { ...ACT, route: 'small' });
  const left = checkpoint.readCheckpoint(w.itemDir);
  assert.strictEqual(left.ending.route, 'small');
  w.commentsDown = false;
  gb.resumeGiveBack(stateOf(w));
  assert.strictEqual(given(w).length, 1);
  assert.ok(given(w)[0].body.includes('it back again, for the price of another build.\n'), given(w)[0].body);
});

test('a comments read that throws is a stay: the ending is kept, and a later run finishes the give-back', (t) => {
  const w = world(t);
  seed(w);
  const realComments = pulls.comments;
  t.mock.method(pulls, 'comments', () => { throw new Error(`read refused at ${require('node:os').homedir()}/engine/items/widgets-7`); });
  const r = gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), ACT);
  assert.strictEqual(r.done, false);
  assert.strictEqual(r.end, 'given-back');
  assert.ok(w.lines.some((l) => l.includes('could not be posted') && l.includes('the comments could not be read')), w.lines.join(' | '));
  assert.ok(!w.lines.some((l) => l.includes(require('node:os').homedir())), 'the detail is path-scrubbed');
  const left = checkpoint.readCheckpoint(w.itemDir);
  assert.strictEqual(left.ending.reason, 'given-back');
  assert.strictEqual(left.ending.commented, false);
  assert.strictEqual(given(w).length, 0);
  assert.strictEqual(tombstones(w), 0);
  pulls.comments.mock.mockImplementation(realComments);
  assert.strictEqual(gb.resumeGiveBack(stateOf(w)).end, 'given-back');
  assertEnded(w);
});

test('the proved-large form ends with its own line and event', (t) => {
  const w = world(t);
  seed(w);
  const r = gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), { where: 'build', need: 'large', words: null, built: 'half the parser', spent: 1.25 });
  assert.strictEqual(r.text, 'given back at Build: proved large');
  assert.strictEqual(w.comments.filter((c) => c.body.endsWith('<!-- engine-given-back widgets#7 large -->')).length, 1);
});

test('the raw worker words are scrubbed and redacted once, at the comment', (t) => {
  const w = world(t);
  seed(w);
  gb.giveBack(stateOf(w), checkpoint.readCheckpoint(w.itemDir), { ...ACT, words: `needs ${w.dir}/x and ghp_${'a'.repeat(36)}` });
  const c = given(w)[0].body;
  assert.ok(!c.includes(w.dir));
  assert.ok(!c.includes('ghp_'));
});

test('spentOf counts only the item\'s worker blocks since its newest planned event, and 0 when it has none', (t) => {
  const os = require('node:os');
  const deputyDay = require(path.join(LIB, 'engine', 'deputy-day'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-spent-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const weights = JSON.parse(readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'weights.json')));
  fs.writeFileSync(path.join(dir, 'weights.json'), JSON.stringify(weights));
  const block = (cacheRead) => ({ model: 'sonnet', effort: 'medium', turns: 1, firstTurn: 1, rewritten: 0, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead } });
  const finished = (item, cacheRead) => ({ kind: 'finished', repo: SLUG, item, station: 'build', step: 'implement', worker: block(cacheRead) });
  const s = { dir, slug: SLUG, number: 7 };
  const write = (list) => fs.writeFileSync(path.join(dir, 'events.jsonl'), list.map((e) => JSON.stringify(e)).join('\n') + '\n');
  // no planned event of the item: nothing is counted, though the item has worker blocks
  write([finished(7, 1e6), finished(7, 2e6), { kind: 'planned', repo: SLUG, item: 8 }]);
  assert.ok(deputyDay.blockPoints(block(1e6), weights) > 0);
  assert.strictEqual(gb.spentOf(s), 0);
  // a planned event: only the blocks from the newest one on, and only this item's
  write([finished(7, 5e6), { kind: 'planned', repo: SLUG, item: 7 }, finished(7, 1e6), finished(8, 3e6), finished(7, 2e6)]);
  assert.strictEqual(gb.spentOf(s), deputyDay.blockPoints(block(1e6), weights) + deputyDay.blockPoints(block(2e6), weights));
});
