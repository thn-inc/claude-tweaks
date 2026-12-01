'use strict';
// The gate before each step of the loop over Merge (#6386): the pause comes before an unfinished end and before a withdrawal,
// and a held Merge item whose `auto:build` grant was removed is stopped, never left held. The gate here is the engine's own:
// the pause file first, then run-item.js's grantStep (plugin/bin/engine.js beforeStep).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem, grantStep } = require(path.join(LIB, 'engine', 'run-item'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const pause = require(path.join(LIB, 'engine', 'pause'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { world, runWith, cardText } = require('./engine-world');

const GH_CAP = 2000;
const GUARDED = '.github/workflows/test.yml';
const PR = 50;
const RUN = 4411;
const JOB = 9001;
const FINDINGS = { v: 1, readings: { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'The diff changes only what the issue asks.' }, findings: [] };

const bounded = (t) => world(t, { ghCap: GH_CAP, autoCi: false, granted: true, untilMerge: false });
const afterTest = (s, cp) => (checkpoint.phaseOf(cp) === 'review' ? { end: 'tested', reason: null } : null);
const engineGate = (w) => (s, cp) => {
  const p = pause.readPause(w.dir);
  if (p) return { end: 'paused', reason: 'pause', text: pause.pauseText(p) };
  return afterTest(s, cp) || grantStep(s, cp);
};
const go = (w) => runWith(w, runItem, { deps: { beforeStep: engineGate(w) } });
const closingComments = (w) => w.comments.filter((c) => c.body.startsWith('The engine has stopped this item: '));
const dropGrant = (w) => { const issue = w.issues.get(7); issue.labels = issue.labels.filter((l) => l !== LABELS.AUTO_BUILD); };
const edit = (file) => ({
  act: ({ workDir }) => { fs.mkdirSync(path.dirname(path.join(workDir, file)), { recursive: true }); fs.appendFileSync(path.join(workDir, file), '// the change\n'); },
  card: cardText('done'),
});

// An item at Merge with its pull request open and waiting at CI: Build and Test ran for real, Review is forged as passed.
async function opened(t, file = 'src/a.js') {
  const w = bounded(t);
  w.queue.push(edit(file));
  assert.strictEqual((await go(w)).end, 'tested');
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify(FINDINGS));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci']);
  assert.strictEqual(w.pulls.get(PR).state, 'open');
  return w;
}
function ciRun(w) {
  w.runs.push({ id: RUN, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN, [{ id: JOB, name: 'test', status: 'completed', conclusion: 'success' }]);
}
const claimBlob = (w) => w.blobs.get('claims/issue-7.json').content;
const snapshot = (w) => JSON.stringify([w.writes, w.comments, w.labels, claimBlob(w), w.pulls.get(PR).state]);

test('a paused engine finishes no end begun earlier: nothing is written to GitHub and the folder stays; unpaused, the end finishes', async (t) => {
  const w = await opened(t);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), ending: { reason: 'grant-removed', commented: false } }));
  assert.ok(pause.createPause(w.dir, { by: 'maintainer', now: false, at: Date.now() }));
  const before = snapshot(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['paused', 'pause']);
  assert.strictEqual(snapshot(w), before, 'a paused engine writes nothing to GitHub');
  assert.ok(fs.existsSync(w.itemDir), 'the folder stays');
  assert.deepStrictEqual(w.cp().ending, { reason: 'grant-removed', commented: false });
  assert.strictEqual(closingComments(w).length, 0);
  // the same checkpoint with no pause finishes the end
  pause.clearPause(w.dir);
  const r2 = await go(w);
  assert.deepStrictEqual([r2.end, r2.reason], ['stopped', 'grant-removed']);
  assert.strictEqual(closingComments(w).length, 1);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(JSON.parse(claimBlob(w)).released, true);
});

test('a caller with no beforeStep still repeats an end begun earlier', async (t) => {
  const w = await opened(t);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), ending: { reason: 'grant-removed', commented: false } }));
  const r = await runWith(w, runItem, { deps: { beforeStep: undefined } });
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('a held Merge item whose auto:build was removed is stopped, not held: closing comment, pull request closed, claim released', async (t) => {
  const w = await opened(t, GUARDED);
  ciRun(w);
  const held = await go(w);
  assert.deepStrictEqual([held.end, held.reason], ['held', 'guarded-file']);
  assert.ok(w.cp().held);
  dropGrant(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'stopped').map((e) => e.reason), ['grant-removed']);
  assert.strictEqual(closingComments(w).length, 1);
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(JSON.parse(claimBlob(w)).released, true);
  assert.strictEqual(w.writes.filter((x) => x.method === 'PUT' && /\/pulls\/\d+\/merge$/.test(x.path)).length, 0);
});
