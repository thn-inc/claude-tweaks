'use strict';
// The medium route's Review read (#7024): the change read sized in tokens beside the brief, the card, the plan and the open
// findings, read whole when it fits, cut at whole files when it does not, and no launch when not even the first file fits.
// Built on engine-world.js and run-item-harness.js as run-item-task.test.js is.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const checkpointMod = require(path.join(LIB, 'engine', 'checkpoint'));
const { modelsFor } = require(path.join(LIB, 'engine', 'admit'));
const planMod = require(path.join(LIB, 'engine', 'plan'));
const review = require(path.join(LIB, 'engine', 'review'));
const { sizeVisit } = require(path.join(LIB, 'engine', 'visit-size'));
const { world, cardText } = require('./engine-world');
const { go, edit, secondEngine, trunkCommit } = require('./run-item-harness');
const settings = require(path.join(LIB, 'engine', 'settings'));
const mergeHarness = require('./merge-harness');
const mergeMod = require(path.join(LIB, 'engine', 'merge'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const findingsMod = require(path.join(LIB, 'engine', 'findings'));
const acceptFixture = require('./accept-fixture');

const proc = shapes.loadProcess();
const { tripsPerItem } = proc.limits.medium;
const BODY = 'A medium thing.\n\n## Acceptance Criteria\n\n- one\n\n### Key Files\n\n- `src/a.js`\n';
const ONE_TASK = { v: 1, tasks: [{ n: 1, title: 'the step 1', files: ['src/a.js'], doneWhen: [1], tests: [], after: [], needs: [] }] };
const AT_CHECK = { station: 'plan', step: 'check', try: 1 };
const afterTest = (s, cp) => (checkpointMod.phaseOf(cp) === 'review' ? { end: 'tested', reason: null } : null);
const validAll = (w) => { for (const e of w.events()) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, JSON.stringify(e)); };
// lines of 99 characters and a newline, `chars` of them in all (rounded down to whole lines)
const filler = (tag, chars) => Array.from({ length: Math.floor(chars / 100) }, (_, i) => `// ${tag} ${String(i).padStart(8, '0')} ${'x'.repeat(99 - 13 - tag.length)}`).join('\n') + '\n';
// a task worker's edit: each named file (under the working copy) gets the given number of characters
const writes = (files) => ({ act: ({ workDir }) => { for (const [rel, chars] of Object.entries(files)) fs.writeFileSync(path.join(workDir, rel), filler(path.basename(rel), chars)); }, card: cardText('done') });
const reviewRead = (w) => w.events().filter((e) => e.station === 'review' && e.step === 'read');
const diffOf = (input) => { const at = input.indexOf('### diff\n'); return at < 0 ? '' : input.slice(at + '### diff\n'.length, input.indexOf('\n### plan\n')); };

// A medium item whose one-task plan is built and tested, at Review: admitted as the world admits, on the medium route at
// plan · check with a checked plan.json, then run until the whole change's Test has passed. `files` is the task's edit.
async function mediumAtReview(t, files) {
  const w = world(t);
  const atWorkspace = (s, cp) => (cp.last.station === 'schedule' && cp.last.step === 'workspace' ? { end: 'at-workspace', reason: null } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: atWorkspace } })).end, 'at-workspace');
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY }, keyFiles: ['src/a.js'] });
  planMod.writePlan(w.itemDir, ONE_TASK);
  const cp = checkpointMod.readCheckpoint(w.itemDir);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(cp, { route: 'medium', models: modelsFor(proc, {}, 'medium'), planState: 'written', last: AT_CHECK, ends: [] }), new Date(w.now));
  w.queue.push(writes(files));
  const r = await go(w, { deps: { beforeStep: afterTest } });
  assert.deepStrictEqual([r.end, r.reason], ['tested', null]);
  return w;
}

test('AC7.1: a medium diff over 60,000 characters that fits in tokens is read whole', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 70000 });
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 1);
  const diff = diffOf(w.reviewLaunches[0].input);
  assert.ok(diff.length > 60000, String(diff.length));
  assert.ok(diff.includes('diff --git a/src/a.js b/src/a.js'));
  assert.ok(w.reviewLaunches[0].input.includes(`### plan\n${JSON.stringify(JSON.parse(fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8')))}`));
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
  const finished = reviewRead(w).filter((e) => e.kind === 'finished');
  assert.strictEqual(finished.length, 1);
  assert.ok(!('left' in finished[0]));
  const cp = w.cp();
  assert.strictEqual(cp.reviewFiles, 1);
  assert.ok(!('reviewLeft' in cp));
  validAll(w);
});

test('AC8.1: a medium diff that does not fit is read cut', async (t) => {
  const w = await mediumAtReview(t, { 'src/b1.js': 45000, 'src/b2.js': 45000, 'src/b3.js': 45000 });
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 1);
  const diff = diffOf(w.reviewLaunches[0].input);
  assert.ok(diff.includes('diff --git a/src/b1.js b/src/b1.js') && diff.includes('diff --git a/src/b2.js b/src/b2.js'));
  assert.ok(!diff.includes('src/b3.js'), 'the file left out is not sent in part');
  const cp = w.cp();
  assert.deepStrictEqual(cp.reviewLeft, ['src/b3.js']);
  assert.strictEqual(cp.reviewFiles, 3);
  const finished = reviewRead(w).filter((e) => e.kind === 'finished');
  assert.strictEqual(finished.length, 1);
  assert.deepStrictEqual(finished[0].left, ['src/b3.js']);
  assert.ok(w.lines.some((l) => /2 of 3 files.*not read: src\/b3\.js/.test(l)), w.lines.join('\n'));
  validAll(w);
});

test('AC4.1: a first file that alone does not fit launches no review', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 125000, 'src/b.js': 1000 });
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 0);
  const cp = w.cp();
  assert.deepStrictEqual(cp.reviewLeft, ['src/a.js', 'src/b.js']);
  assert.strictEqual(cp.reviewFiles, 2);
  assert.deepStrictEqual(cp.reviewReads, { change: 1, fix: 0 });
  assert.strictEqual(cp.reviewed, true);
  assert.strictEqual(reviewRead(w).length, 0, 'no worker started, so no event at review · read');
  // no reply is merged; the findings file is written with nothing open, so Merge's facts step can read "no serious finding open"
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(w.itemDir, 'findings.json'), 'utf8')).findings, []);
  assert.strictEqual(findingsMod.noOpenFinding(w.itemDir), true);
  assert.ok(w.lines.some((l) => /0 of 2 files.*not read: src\/a\.js, src\/b\.js/.test(l)), w.lines.join('\n'));
  validAll(w);
  // on through Merge's facts step to Accept: the item is merged, and the acceptance comment's Review line names every file unread
  w.untilMerge = false;
  const merged = await go(w, { deps: { beforeStep: (s, c) => (checkpointMod.phaseOf(c) === 'accept' ? { end: 'at-accept' } : null) } });
  assert.ok(['merged', 'at-accept'].includes(merged.end), JSON.stringify(merged));
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting').length, 0, 'Merge waits on nothing');
  fs.appendFileSync(path.join(w.seed, 'src', 'a.js'), '// the change\n');
  w.sh(w.seed, 'commit', '-am', 'Do a thing (#7)');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  acceptFixture.writeCp(w, { mergeCommit: w.sh(w.seed, 'rev-parse', 'HEAD') });
  w.issues.get(7).state = 'CLOSED';
  await acceptFixture.run(w);
  const asked = w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes('<!-- engine-accept'));
  assert.strictEqual(asked.length, 1, JSON.stringify(w.comments.map((c) => c.body.slice(0, 80))));
  const line = asked[0].body.split('\n').find((l) => l.startsWith('Review:'));
  assert.strictEqual(line, 'Review: 0 of 2 files read in one read; not read: src/a.js, src/b.js · no note left as is. No defect found outside this item.');
});

test('a change read with no room lists the findings already open, in the one findings write: nothing is left open for Merge', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 125000 });
  // an open finding from an earlier read (as after a change answer's read again)
  const open = { id: 'f1', inside: true, ship: false, where: 'src/a.js:2', text: 'Guard the empty case.', state: 'open' };
  findingsMod.writeFindings(w.itemDir, { v: 1, readings: READINGS, findings: [open, { ...open, id: 'f2', state: 'fixed' }] });
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 0);
  const doc = JSON.parse(fs.readFileSync(path.join(w.itemDir, 'findings.json'), 'utf8'));
  assert.deepStrictEqual(doc.findings.map((f) => [f.id, f.state]), [['f1', 'listed'], ['f2', 'fixed']]);
  assert.deepStrictEqual(doc.readings, READINGS, 'the earlier readings stay');
  assert.strictEqual(findingsMod.noOpenFinding(w.itemDir), true);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'sent-back'), [], 'no note is made a task');
  validAll(w);
});

test('R3: a kill between the no-room read\'s findings write and its checkpoint finishes from the marker on restart, never sized again', async (t) => {
  const reviewReadMod = require(path.join(LIB, 'engine', 'review-read'));
  const w = await mediumAtReview(t, { 'src/a.js': 125000 });
  const open = { id: 'f1', inside: true, ship: false, where: 'src/a.js:2', text: 'Guard the empty case.', state: 'open' };
  findingsMod.writeFindings(w.itemDir, { v: 1, readings: READINGS, findings: [open] });
  const real = findingsMod.writeFindings;
  t.mock.method(findingsMod, 'writeFindings', (dir, doc) => { real(dir, doc); throw new Error('killed'); });
  assert.notStrictEqual((await go(w)).end, 'reviewed');
  const killed = w.cp();
  assert.deepStrictEqual([killed.reviewLeft, killed.reviewFiles, killed.reviewed === true], [['src/a.js'], 1, false], 'the marker is written first; reviewed is not');
  assert.strictEqual(findingsMod.noOpenFinding(w.itemDir), true, 'the findings write ran');
  t.mock.restoreAll();
  secondEngine(w);
  let sized = 0;
  const size = reviewReadMod.sizeRead;
  t.mock.method(reviewReadMod, 'sizeRead', (...a) => { sized += 1; return size(...a); });
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(sized, 0, 'the restart finishes the no-room read from its marker');
  assert.strictEqual(w.reviewLaunches.length, 0);
  const cp = w.cp();
  assert.deepStrictEqual([cp.reviewLeft, cp.reviewFiles, cp.reviewReads, cp.reviewed], [['src/a.js'], 1, { change: 1, fix: 0 }, true]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(w.itemDir, 'findings.json'), 'utf8')).findings.map((f) => f.state), ['listed']);
});

test('R3: a kill after the no-room marker and before the findings write writes the findings on restart, with the open one listed', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 125000 });
  const open = { id: 'f1', inside: true, ship: false, where: 'src/a.js:2', text: 'Guard the empty case.', state: 'open' };
  findingsMod.writeFindings(w.itemDir, { v: 1, readings: READINGS, findings: [open] });
  t.mock.method(findingsMod, 'writeFindings', () => { throw new Error('killed'); });
  assert.notStrictEqual((await go(w)).end, 'reviewed');
  assert.deepStrictEqual(w.cp().reviewLeft, ['src/a.js']);
  assert.strictEqual(findingsMod.noOpenFinding(w.itemDir), false, 'nothing written yet');
  t.mock.restoreAll();
  secondEngine(w);
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 0);
  assert.strictEqual(findingsMod.noOpenFinding(w.itemDir), true);
  assert.deepStrictEqual(w.cp().reviewReads, { change: 1, fix: 0 });
});

test('a diff git cannot hand back in one piece is read file by file', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 3000, 'src/b.js': 2000 });
  // the whole diff (no pathspec after its `--`) overflows the buffer; each file's own diff does not
  const exec = (file, args, o) => (file === 'git' && args.includes('diff') && args.includes('--no-textconv') && args[args.length - 1] === '--'
    ? { code: null, signal: null, stdout: '', stderr: '', error: 'ENOBUFS' } : w.exec(file, args, o));
  const r = await go(w, { deps: { exec } });
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 1);
  const diff = diffOf(w.reviewLaunches[0].input);
  const a = diff.indexOf('diff --git a/src/a.js b/src/a.js');
  const b = diff.indexOf('diff --git a/src/b.js b/src/b.js');
  assert.ok(a === 0 && b > a, diff.slice(0, 200));
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
  assert.strictEqual(w.cp().reviewFiles, 2);
  assert.ok(!('reviewLeft' in w.cp()));
  validAll(w);
});

test('a file whose own diff git cannot hand back is left, with every file after it', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 3000, 'src/b.js': 2000, 'src/c.js': 1000 });
  // the whole diff and src/b.js's own diff overflow the buffer; src/a.js's and src/c.js's do not
  const overflows = (args) => args.includes('diff') && args.includes('--no-textconv') && ['--', ':(literal)src/b.js'].includes(args[args.length - 1]);
  const exec = (file, args, o) => (file === 'git' && overflows(args) ? { code: null, signal: null, stdout: '', stderr: '', error: 'ENOBUFS' } : w.exec(file, args, o));
  const r = await go(w, { deps: { exec } });
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 1);
  const diff = diffOf(w.reviewLaunches[0].input);
  assert.ok(diff.startsWith('diff --git a/src/a.js b/src/a.js'), diff.slice(0, 200));
  assert.ok(!diff.includes('src/b.js') && !diff.includes('src/c.js'), 'no file from the first that overflows on is sent');
  const cp = w.cp();
  assert.deepStrictEqual(cp.reviewLeft, ['src/b.js', 'src/c.js']);
  assert.strictEqual(cp.reviewFiles, 3);
  assert.deepStrictEqual(reviewRead(w).filter((e) => e.kind === 'finished').map((e) => e.left), [['src/b.js', 'src/c.js']]);
  validAll(w);
});

test('a plan over limits.medium.plan is not sized: the read is refused, and no reviewer launches', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 1000 });
  const files = Array.from({ length: 800 }, (_, i) => `src/many/file-${String(i).padStart(4, '0')}.js`);
  planMod.writePlan(w.itemDir, { v: 1, tasks: [{ ...ONE_TASK.tasks[0], files }] });
  // over the limit as the planner measures it (compact JSON), which is what the read is sent
  assert.ok(JSON.stringify(JSON.parse(fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8'))).length > proc.limits.medium.plan);
  const r = await go(w);
  assert.strictEqual(r.end, 'waiting');
  assert.strictEqual(w.reviewLaunches.length, 0);
  const waiting = w.events().filter((e) => e.kind === 'waiting');
  assert.ok(waiting.some((e) => /over its limit \(plan\)/.test(e.text)), JSON.stringify(waiting));
  validAll(w);
});

test('a sizing failure that is not the limit refusal is a fault of the setup at review · read, and no reviewer starts', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 1000 });
  const noPlanLimit = JSON.parse(JSON.stringify(proc));
  delete noPlanLimit.limits.medium.plan;
  const r = await go(w, { ctx: { process: noPlanLimit } });
  assert.strictEqual(r.end, 'waiting');
  assert.strictEqual(w.reviewLaunches.length, 0);
  assert.strictEqual(reviewRead(w).filter((e) => e.kind === 'started').length, 0, 'never an unsized launch');
  const waiting = w.events().filter((e) => e.kind === 'waiting');
  assert.ok(waiting.some((e) => e.station === 'review' && e.step === 'read' && /no limits\.medium\.plan/.test(e.text)), JSON.stringify(waiting));
});

test('a review brief that cannot be read is a fault of the setup at review · read, before any worker starts', async (t) => {
  const w = await mediumAtReview(t, { 'src/a.js': 1000 });
  const noBrief = JSON.parse(JSON.stringify(proc));
  noBrief.stations.review.find((st) => st.step === 'read').brief = 'no-such-brief';
  const r = await go(w, { ctx: { process: noBrief } });
  assert.strictEqual(r.end, 'waiting');
  assert.strictEqual(reviewRead(w).filter((e) => e.kind === 'started').length, 0);
  const waiting = w.events().filter((e) => e.kind === 'waiting');
  assert.ok(waiting.some((e) => e.station === 'review' && e.step === 'read' && /no-such-brief/.test(e.text)), JSON.stringify(waiting));
});

test('a continued try sizes its earlier-try: a change that fits exactly without it is cut on the second try', async (t) => {
  const w = world(t);
  const atWorkspace = (s, cp) => (cp.last.station === 'schedule' && cp.last.step === 'workspace' ? { end: 'at-workspace', reason: null } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: atWorkspace } })).end, 'at-workspace');
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY }, keyFiles: ['src/a.js'] });
  planMod.writePlan(w.itemDir, ONE_TASK);
  const cp0 = checkpointMod.readCheckpoint(w.itemDir);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(cp0, { route: 'medium', models: modelsFor(proc, {}, 'medium'), planState: 'written', last: AT_CHECK, ends: [] }), new Date(w.now));
  const card = cardText('done');
  // the diff's characters that fill the read's room to the last token beside the brief, the card and the plan
  const brief = fs.readFileSync(path.join(shapes.BRIEFS_DIR, 'review.md'), 'utf8');
  const plan = JSON.stringify(JSON.parse(fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8')));
  const { sizes } = review.reviewInput({ proc, brief, card, material: { diff: '', plan }, route: 'medium' });
  const fixed = [sizes.brief, sizes.card, sizes.material.plan].reduce((n, chars) => n + shapes.tokensFor(chars, proc.fit.charsPerToken), 0);
  const { may } = sizeVisit({ proc, route: 'medium', step: 'review.read', parts: [] });
  const target = (may - fixed) * proc.fit.charsPerToken;
  w.queue.push({ card, act: ({ workDir }) => {
    fs.writeFileSync(path.join(workDir, 'a.txt'), 'a\nchanged\n');
    const file = path.join(workDir, 'src', 'a.js');
    const base = fs.readFileSync(file, 'utf8');
    const measure = (n) => { fs.writeFileSync(file, `${base}// ${'y'.repeat(n)}\n`); return w.sh(workDir, 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', 'HEAD').length + 1; };
    const first = measure(target);
    assert.strictEqual(measure(target + target - first), target);
  } });
  assert.deepStrictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  w.reviewQueue.push({ outcome: 'ceiling', reason: 'turns' }); // the first try reaches its ceiling: the second continues it
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2);
  const [one, two] = w.reviewLaunches.map((l) => diffOf(l.input));
  assert.ok(one.includes('diff --git a/a.txt b/a.txt') && one.includes('diff --git a/src/a.js b/src/a.js'), 'the first try is read whole, to the last token');
  assert.ok(w.reviewLaunches[1].input.includes('### earlier-try\n'), 'the second try is sent its earlier try');
  assert.ok(two.startsWith('diff --git a/a.txt b/a.txt') && !two.includes('src/a.js'), two.slice(0, 200));
  assert.deepStrictEqual(reviewRead(w).filter((e) => e.kind === 'finished').map((e) => e.left), [undefined, ['src/a.js']]);
  assert.deepStrictEqual(w.cp().reviewLeft, ['src/a.js']);
});

test('the cut line is said once, when the launch is certain: a stop before the launch says none', async (t) => {
  const w = await mediumAtReview(t, { 'src/b1.js': 45000, 'src/b2.js': 45000, 'src/b3.js': 45000 });
  const ac = new AbortController();
  // the engine is stopped while the change is read, so the read is sized and cut, then the stop is asked before the launch
  const exec = (file, args, o) => {
    if (file === 'git' && args.includes('diff') && args.includes('--no-textconv')) ac.abort('pause');
    return w.exec(file, args, o);
  };
  const cutLine = (l) => /2 of 3 files read in one read; not read: src\/b3\.js/.test(l);
  const stoppedRun = await go(w, { deps: { exec }, signal: ac.signal });
  assert.strictEqual(stoppedRun.end, 'interrupted');
  assert.strictEqual(w.reviewLaunches.length, 0);
  assert.strictEqual(w.lines.filter(cutLine).length, 0, w.lines.join('\n'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 1);
  assert.strictEqual(w.lines.filter(cutLine).length, 1, w.lines.join('\n'));
});

test('the cut line is said once, when the launch is certain: an accountFor wait before the launch says none', async (t) => {
  const w = await mediumAtReview(t, { 'src/b1.js': 45000, 'src/b2.js': 45000, 'src/b3.js': 45000 });
  // the read is sized and cut, then the step waits on what may still write
  // a test command's pid file that cannot be read, and processes that cannot be listed: it is not accounted for
  fs.mkdirSync(path.join(w.itemDir, 'workers'), { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'workers', 'test-left.pid.json'), 'not json');
  const workerDeps = { ...w.workerDeps, listProcesses: () => { throw new Error('the process list could not be read'); } };
  const cutLine = (l) => /2 of 3 files read in one read; not read: src\/b3\.js/.test(l);
  const waited = await go(w, { deps: { workerDeps } });
  assert.strictEqual(waited.end, 'waiting');
  assert.strictEqual(w.reviewLaunches.length, 0);
  assert.ok(w.events().some((e) => e.kind === 'waiting' && e.station === 'review' && e.step === 'read' && /not accounted for/.test(e.text)), JSON.stringify(w.events().filter((e) => e.kind === 'waiting')));
  assert.strictEqual(w.lines.filter(cutLine).length, 0, w.lines.join('\n'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 1);
  assert.strictEqual(w.lines.filter(cutLine).length, 1, w.lines.join('\n'));
});

test('AC11.1: a small item of 60,001 diff characters is still held diff-too-large', async (t) => {
  const w = world(t);
  // one line whose length is set so that the diff against the base is 60,001 characters
  w.queue.push({ act: ({ workDir }) => {
    const file = path.join(workDir, 'src', 'a.js');
    const base = fs.readFileSync(file, 'utf8');
    const measure = (n) => { fs.writeFileSync(file, `${base}// ${'y'.repeat(n)}\n`); return w.sh(workDir, 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', 'HEAD').length + 1; };
    const first = measure(60000);
    measure(60000 + 60001 - first);
  }, card: cardText('done') });
  const r = await go(w);
  assert.strictEqual(r.end, 'held');
  const held = w.events().filter((e) => e.kind === 'held');
  assert.deepStrictEqual(held.map((e) => [e.station, e.step, e.reason]), [['review', 'read', 'diff-too-large']]);
  assert.strictEqual(w.reviewLaunches.length, 0);
  assert.ok(w.comments.some((c) => String(c.body).includes('the diff is 60001 characters')), w.comments.map((c) => c.body).join('\n---\n'));
});

// ---- a note made a task, a trip of the item (Task 6) ----

const BODY5 = 'A medium thing.\n\n## Acceptance Criteria\n\n- one\n- two\n- three\n- four\n- five\n\n### Key Files\n\n- `src/a.js`\n';
const aTask = (n) => ({ n, title: `the step ${n}`, files: ['src/a.js'], doneWhen: [n], tests: [], after: n > 1 ? [n - 1] : [], needs: [] });
const FIVE = { v: 1, tasks: [1, 2, 3, 4, 5].map(aTask) };
const READINGS = { instruction: { yes: false, why: 'none seen' }, sensitive: { yes: false, why: 'none seen' }, asked: 'what the item asked for' };
const noteReply = (notes) => ({ reply: JSON.stringify({ readings: READINGS, findings: notes.map((n) => ({ inside: true, ship: false, ...n })), verdicts: {} }) });
const NOTE_1 = { where: 'src/a.js:2', text: 'The retry loop never stops on a 4xx. Stop it in `src/b.js` as well.' };
const NOTE_2 = { where: 'src/b.js:1', text: 'The timeout is read twice. Read it once.' };
const NOTE_5 = { where: 'src/a.js:1', text: 'The error text is lost. Keep it.' };
const NOTE_6 = { where: 'src/b.js:3', text: 'The cap is a bare number. Name it.' };
const atPhase = (phase) => (s, cp) => (checkpointMod.phaseOf(cp) === phase ? { end: `at-${phase}`, reason: null } : null);
const sentBack = (w) => w.events().filter((e) => e.kind === 'sent-back');
const planTasks = (w) => JSON.parse(fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8')).tasks;

// A medium item whose five-task plan is built and tested, at Review; task 1 writes src/a.js and src/b.js, the others append.
async function fiveAtReview(t, patch = {}) {
  const w = world(t);
  const atWorkspace = (s, cp) => (cp.last.station === 'schedule' && cp.last.step === 'workspace' ? { end: 'at-workspace', reason: null } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: atWorkspace } })).end, 'at-workspace');
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY5 }, keyFiles: ['src/a.js'] });
  planMod.writePlan(w.itemDir, FIVE);
  const cp = checkpointMod.readCheckpoint(w.itemDir);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(cp, { route: 'medium', models: modelsFor(proc, {}, 'medium'), planState: 'written', last: AT_CHECK, ends: [] }), new Date(w.now));
  w.queue.push(writes({ 'src/a.js': 300, 'src/b.js': 300 }), ...[2, 3, 4, 5].map((i) => writes({ 'src/a.js': 300 + i * 100 })));
  const r = await go(w, { deps: { beforeStep: afterTest } });
  assert.deepStrictEqual([r.end, r.reason], ['tested', null]);
  if (Object.keys(patch).length > 0) {
    const at = checkpointMod.readCheckpoint(w.itemDir);
    checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(at, { tasks: { ...checkpointMod.tasksOf(at), ...patch } }), new Date(w.now));
  }
  return w;
}

test('AC9.1/AC9.2/AC9.3: a reply with one open note naming two existing files', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1]));
  const r = await go(w, { deps: { beforeStep: atPhase('task') } });
  assert.strictEqual(r.end, 'at-task');
  const tasks = planTasks(w);
  assert.strictEqual(tasks.length, 6);
  assert.deepStrictEqual(tasks[5], { n: 6, title: 'The retry loop never stops on a 4xx.', files: ['src/a.js', 'src/b.js'], doneWhen: [], tests: [], after: [1, 2, 3, 4, 5], needs: [] });
  const back = sentBack(w);
  assert.strictEqual(back.length, 1);
  assert.deepStrictEqual([back[0].station, back[0].step, back[0].to, back[0].reason, back[0].task], ['review', 'read', 'build', 'finding', { n: 6, of: 6 }]);
  const cp = w.cp();
  assert.strictEqual(cp.tasks.current, 6);
  assert.strictEqual(cp.tasks.itemTrips, 1);
  assert.strictEqual(cp.tasks.trips[6], 0);
  assert.deepStrictEqual(cp.last, { station: 'build', step: 'task', try: 0 });
  assert.deepStrictEqual(cp.reviewReads, { change: 1, fix: 0 });
  assert.deepStrictEqual(cp.reviewFix, { base: cp.tasks.from, notes: [{ id: 'f1', n: 6, start: cp.tasks.from }], sent: 1 });
  // the note task's visit: a build.task worker named for task 6, handed the note
  w.queue.push(edit('the fix'));
  const built = await go(w, { deps: { beforeStep: afterTest } });
  assert.strictEqual(built.end, 'tested');
  const launch = w.launches[w.launches.length - 1];
  assert.match(launch.name, /^task-7-6-\d+$/);
  assert.ok(launch.input.includes('The retry loop never stops on a 4xx.'), launch.input.slice(-2000));
  assert.ok(w.events().some((e) => e.kind === 'started' && e.station === 'build' && e.step === 'task' && e.task && e.task.n === 6 && e.task.of === 6));
  validAll(w);
});

test('a note task\'s tested commit records its fix range', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  const start = w.cp().tasks.from;
  w.queue.push(writes({ 'src/b.js': 900 }));
  assert.strictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  const cp = w.cp();
  const [note] = cp.reviewFix.notes;
  assert.strictEqual(note.start, start);
  assert.strictEqual(note.from, start);
  assert.notStrictEqual(note.to, start);
  const pass = w.events().find((e) => e.kind === 'finished' && e.station === 'test' && e.task && e.task.n === 6);
  assert.ok(pass, 'task 6 passed its Test');
  assert.strictEqual(note.to, cp.commit);
  assert.deepStrictEqual(note.files, ['src/b.js']);
  assert.strictEqual(note.card, cardText('done'));
  validAll(w);
});

test('two notes are two tasks and two trips', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1, NOTE_2]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  const tasks = planTasks(w);
  assert.deepStrictEqual(tasks.slice(5).map((x) => [x.n, x.title, x.files, x.after]), [
    [6, 'The retry loop never stops on a 4xx.', ['src/a.js', 'src/b.js'], [1, 2, 3, 4, 5]],
    [7, 'The timeout is read twice.', ['src/b.js'], [1, 2, 3, 4, 5]],
  ]);
  assert.deepStrictEqual(sentBack(w).map((e) => [e.reason, e.task]), [['finding', { n: 6, of: 7 }], ['finding', { n: 7, of: 7 }]]);
  assert.strictEqual(w.cp().tasks.itemTrips, 2);
  assert.strictEqual(w.cp().tasks.current, 6);
  w.queue.push(edit('fix one'), edit('fix two'));
  assert.strictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  const six = w.launches.find((l) => /^task-7-6-/.test(l.name));
  const seven = w.launches.find((l) => /^task-7-7-/.test(l.name));
  assert.ok(six.input.includes(NOTE_1.text) && !six.input.includes(NOTE_2.text));
  assert.ok(seven.input.includes(NOTE_2.text) && !seven.input.includes(NOTE_1.text), seven.input.slice(-2000));
  const notes = w.cp().reviewFix.notes;
  assert.deepStrictEqual(notes.map((x) => [x.id, x.n, typeof x.start, typeof x.to]), [['f1', 6, 'string', 'string'], ['f2', 7, 'string', 'string']]);
  assert.strictEqual(notes[1].start, notes[0].to, 'the second note task begins where the first one\'s Test passed');
  validAll(w);
});

test('a kill after plan.json is written and before the sent-back moves', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1]));
  let killed = false;
  t.mock.method(checkpointMod, 'move', ((real) => (args) => {
    if (!killed && args.event.kind === 'sent-back') { killed = true; throw new Error('killed'); }
    return real(args);
  })(checkpointMod.move));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'faulted');
  assert.ok(killed);
  assert.strictEqual(planTasks(w).length, 6);
  assert.strictEqual(sentBack(w).length, 0);
  t.mock.restoreAll();
  secondEngine(w);
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  assert.strictEqual(planTasks(w).length, 6, 'the note task is appended once');
  assert.strictEqual(sentBack(w).length, 1);
  assert.strictEqual(w.cp().tasks.itemTrips, 1);
  assert.strictEqual(w.reviewLaunches.length, 1, 'no second reviewer');
  validAll(w);
});

test('a kill between two notes\' sent-back moves, after the first event was appended: each trip is spent once', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1, NOTE_2]));
  const real = checkpointMod.move;
  let killed = false;
  t.mock.method(checkpointMod, 'move', (args) => {
    const out = real(args);
    if (!killed && args.event.kind === 'sent-back') {
      killed = true;
      checkpointMod.writeCheckpoint(args.itemDir, checkpointMod.bump(out.checkpoint, { pending: out.event }), args.now);
      throw new Error('killed');
    }
    return out;
  });
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'faulted');
  t.mock.restoreAll();
  secondEngine(w);
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  assert.strictEqual(planTasks(w).length, 7);
  assert.deepStrictEqual(sentBack(w).map((e) => e.task.n), [6, 7]);
  assert.strictEqual(w.cp().tasks.itemTrips, 2);
  assert.strictEqual(w.cp().reviewFix.sent, 2);
  validAll(w);
});

test('AC2.1: a note on an item already at 6 trips', async (t) => {
  const w = await fiveAtReview(t, { itemTrips: tripsPerItem });
  const before = fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8');
  w.reviewQueue.push(noteReply([NOTE_1]));
  const r = await go(w);
  assert.strictEqual(r.end, 'held');
  assert.strictEqual(fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8'), before);
  const held = w.events().filter((e) => e.kind === 'held');
  assert.deepStrictEqual(held.map((e) => [e.station, e.step, e.reason]), [['review', 'read', 'third-trip-back']]);
  assert.strictEqual(sentBack(w).length, 0);
  assert.ok(!('reviewFix' in w.cp()));
  assert.deepStrictEqual(w.cp().question.offers, ['change', 'stop']);
  assert.ok(w.comments.some((c) => String(c.body).includes(`Checked by code: the item has made ${tripsPerItem} of its ${tripsPerItem} trips back (1 more would pass it)`)), w.comments.map((c) => c.body).join('\n---\n'));
  validAll(w);
});

test('AC2.2: two notes with one trip left', async (t) => {
  const w = await fiveAtReview(t, { itemTrips: tripsPerItem - 1 });
  w.reviewQueue.push(noteReply([NOTE_1, NOTE_2]));
  const r = await go(w);
  assert.strictEqual(r.end, 'held');
  assert.strictEqual(planTasks(w).length, 5, 'no note made a task: all or nothing');
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'held').map((e) => [e.station, e.step, e.reason]), [['review', 'read', 'third-trip-back']]);
  assert.strictEqual(sentBack(w).length, 0);
  assert.strictEqual(w.cp().tasks.itemTrips, tripsPerItem - 1);
  assert.ok(w.comments.some((c) => String(c.body).includes(`Checked by code: the item has made ${tripsPerItem - 1} of its ${tripsPerItem} trips back (2 more would pass it)`)), w.comments.map((c) => c.body).join('\n---\n'));
});

test('a note task whose fix range cannot be recorded at its Test pass waits on the setup, never faults', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  w.queue.push(writes({ 'src/b.js': 900 }));
  const real = checkpointMod.readCard;
  let failed = 0;
  t.mock.method(checkpointMod, 'readCard', (item) => {
    const cp = checkpointMod.readCheckpoint(item);
    if (cp && cp.last.station === 'build' && cp.last.step === 'commit' && checkpointMod.tasksOf(cp).current === 6) { failed += 1; throw new Error('the card cannot be read'); }
    return real(item);
  });
  const r = await go(w, { deps: { beforeStep: afterTest } });
  assert.strictEqual(r.end, 'waiting');
  assert.strictEqual(failed, 1);
  const waiting = w.events().filter((e) => e.kind === 'waiting');
  assert.ok(waiting.some((e) => e.station === 'test' && e.step === 'affected' && /the review note's fix could not be recorded: the card cannot be read/.test(e.text)), JSON.stringify(waiting));
  assert.ok(!w.events().some((e) => e.kind === 'finished' && e.station === 'test' && e.task && e.task.n === 6), 'no pass is recorded without its fix range');
  assert.strictEqual(w.cp().engine, null);
  t.mock.restoreAll();
  assert.strictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  assert.deepStrictEqual(w.cp().reviewFix.notes[0].files, ['src/b.js']);
  assert.ok(!w.events().some((e) => e.kind === 'interrupted'), 'no restart is counted');
});

// ---- one read for each fix, and what is left as is (Task 7) ----

const fixCard = cardText('done', { open: 'the fix card.' });
// a note task's edit: the named files and the card that task's build leaves
const fixWrites = (files) => ({ ...writes(files), card: fixCard });
const findingsDoc = (w) => JSON.parse(fs.readFileSync(path.join(w.itemDir, 'findings.json'), 'utf8'));
const stateOf = (w, id) => findingsDoc(w).findings.find((f) => f.id === id).state;
const finishedReads = (w) => reviewRead(w).filter((e) => e.kind === 'finished');
const READ_KEYS = ['reviewLeft', 'reviewFiles', 'reviewReads', 'reviewFix'];
const readKeys = (cp) => Object.fromEntries(READ_KEYS.filter((k) => k in cp).map((k) => [k, cp[k]]));
// read records as a medium item past its fix read holds them; `start` a commit of the item's branch
const SEEDED = (start) => ({
  reviewLeft: ['src/z.js'], reviewFiles: 3, reviewReads: { change: 1, fix: 1 },
  reviewFix: { base: start, notes: [{ id: 'f1', n: 6, start, from: start, to: start, files: ['src/b.js'], card: 'c', reads: 1 }], sent: 1 },
});

// The one-note item with its note task built and tested, at Review for the fix read.
async function fixAtReview(t, { fixEdits = [fixWrites({ 'src/b.js': 900 })], testQueue = [] } = {}) {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  const start = w.cp().reviewFix.notes[0].start;
  w.queue.push(...fixEdits);
  w.testQueue.push(...testQueue);
  assert.strictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  return { w, start };
}

test('AC9.4/AC9.5: the next review launch\'s diff is that task\'s change only, and a reply with no note makes the item reviewed', async (t) => {
  const { w, start } = await fixAtReview(t);
  const change = w.cp();
  w.reviewQueue.push({ reply: JSON.stringify({ readings: READINGS, findings: [], verdicts: { f1: 'fixed' } }) });
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2);
  const fix = w.reviewLaunches[1].input;
  const diff = diffOf(fix);
  assert.ok(diff.startsWith('diff --git a/src/b.js b/src/b.js'), diff.slice(0, 200));
  assert.ok(!diff.includes('src/a.js'), 'no file the fix did not change');
  assert.strictEqual(diff.trimEnd(), w.sh(path.join(w.itemDir, 'work'), 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', start, change.commit, '--', 'src/b.js'), 'from the commit the note task began at to its tested commit');
  assert.ok(fix.includes(NOTE_1.text) && fix.includes('Open: the fix card.'), 'sent its note and the card its task build left');
  assert.ok(fix.includes(`### plan\n${JSON.stringify(JSON.parse(fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8')))}`));
  const cp = w.cp();
  assert.strictEqual(cp.reviewed, true);
  assert.deepStrictEqual(cp.reviewReads, { change: 1, fix: 1 });
  assert.strictEqual(cp.reviewFix.notes[0].reads, 1);
  assert.deepStrictEqual([cp.reviewFiles, 'reviewLeft' in cp], [change.reviewFiles, false], 'the change read\'s records stay');
  assert.strictEqual(stateOf(w, 'f1'), 'fixed');
  assert.strictEqual(sentBack(w).length, 1, 'no trip after the fix read');
  assert.deepStrictEqual(finishedReads(w).map((e) => e.left), [undefined, undefined]);
  validAll(w);
});

test('two notes are read one fix at a time', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1, NOTE_2]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  w.queue.push(fixWrites({ 'src/c.js': 400 }), fixWrites({ 'src/d.js': 400 }));
  assert.strictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  const routed = (s, cp) => (checkpointMod.phaseOf(cp) === 'review' && cp.reviewReads && cp.reviewReads.fix === 1 ? { end: 'one-read' } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: routed } })).end, 'one-read');
  assert.strictEqual(w.reviewLaunches.length, 2);
  assert.notStrictEqual(w.cp().reviewed, true, 'not reviewed before the last fix is read');
  assert.strictEqual(stateOf(w, 'f2'), 'open', 'a note whose fix is not read yet stays open');
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 3);
  const [one, two] = w.reviewLaunches.slice(1).map((l) => l.input);
  assert.ok(diffOf(one).startsWith('diff --git a/src/c.js b/src/c.js') && !diffOf(one).includes('src/d.js') && !diffOf(one).includes('src/a.js'), diffOf(one).slice(0, 200));
  assert.ok(diffOf(two).startsWith('diff --git a/src/d.js b/src/d.js') && !diffOf(two).includes('src/c.js'), diffOf(two).slice(0, 200));
  assert.ok(one.includes(NOTE_1.text) && !one.includes(NOTE_2.text), 'the first fix read is sent the first note alone');
  assert.ok(two.includes(NOTE_2.text) && !two.includes(NOTE_1.text), 'the second, the second');
  const cp = w.cp();
  assert.strictEqual(cp.reviewReads.fix, 2);
  assert.deepStrictEqual(cp.reviewFix.notes.map((x) => x.reads), [1, 1]);
  assert.strictEqual(cp.reviewed, true);
  assert.deepStrictEqual([stateOf(w, 'f1'), stateOf(w, 'f2')], ['listed', 'listed']);
  validAll(w);
});

test('AC10.1: a note left after its fix\'s read is not made a task again', async (t) => {
  const { w } = await fixAtReview(t);
  // the fix read keeps the note open (no verdict) and reports a new note inside the change
  w.reviewQueue.push(noteReply([{ where: 'src/a.js:3', text: 'The name is unclear.' }]));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(planTasks(w).length, 6, 'no task made again');
  assert.strictEqual(sentBack(w).length, 1);
  const doc = findingsDoc(w);
  assert.deepStrictEqual(doc.findings.map((f) => [f.id, f.state]), [['f1', 'listed'], ['f2', 'listed']]);
  assert.strictEqual(w.cp().reviewed, true);
  validAll(w);
});

test('a fix whose first file alone does not fit launches no read: the note is left as is and the item reviewed', async (t) => {
  const { w } = await fixAtReview(t, { fixEdits: [fixWrites({ 'src/b.js': 125000 })] });
  const change = w.cp();
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 1, 'the change read only');
  assert.strictEqual(stateOf(w, 'f1'), 'listed');
  const cp = w.cp();
  assert.deepStrictEqual([cp.reviewed, cp.reviewReads, cp.reviewFix.notes[0].reads], [true, { change: 1, fix: 1 }, 1]);
  assert.deepStrictEqual([cp.reviewFiles, 'reviewLeft' in cp], [change.reviewFiles, false], 'the change read\'s records stay');
  assert.deepStrictEqual([cp.reviewFix.notes[0].readFiles, cp.reviewFix.notes[0].readLeft], [1, ['src/b.js']], 'what the fix read left, for Accept');
  assert.ok(w.lines.some((l) => /the fix of task 6: no room .*0 of 1 files read; not read: src\/b\.js/.test(l)), w.lines.join('\n'));
  validAll(w);
});

test('a fix read cut at whole files records the files it left on the note, for Accept; a whole fix read records none', async (t) => {
  const { w } = await fixAtReview(t, { fixEdits: [fixWrites({ 'src/b.js': 70000, 'src/c.js': 70000 })] });
  w.reviewQueue.push({ reply: JSON.stringify({ readings: READINGS, findings: [], verdicts: { f1: 'fixed' } }) });
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2);
  const diff = diffOf(w.reviewLaunches[1].input);
  assert.ok(diff.includes('diff --git a/src/b.js b/src/b.js') && !diff.includes('src/c.js'), 'b is read, c is left');
  const [note] = w.cp().reviewFix.notes;
  assert.deepStrictEqual([note.readFiles, note.readLeft], [2, ['src/c.js']]);
  assert.deepStrictEqual(finishedReads(w).map((e) => e.left), [undefined, ['src/c.js']]);
  validAll(w);
  // AC9.4's whole fix read leaves no such record
  const whole = await fixAtReview(t);
  whole.w.reviewQueue.push({ reply: JSON.stringify({ readings: READINGS, findings: [], verdicts: { f1: 'fixed' } }) });
  assert.strictEqual((await go(whole.w)).end, 'reviewed');
  assert.ok(!('readLeft' in whole.w.cp().reviewFix.notes[0]) && !('readFiles' in whole.w.cp().reviewFix.notes[0]));
});

test('a note task that fails its Test once still reads from the commit it began at', async (t) => {
  const { w, start } = await fixAtReview(t, { fixEdits: [fixWrites({ 'src/b.js': 900 }), fixWrites({ 'src/b.js': 1200 })], testQueue: [{ result: { outcome: 'failed', output: 'not ok 1 - x\n' } }] });
  const back = sentBack(w);
  assert.deepStrictEqual(back.map((e) => [e.reason, e.task.n]), [['finding', 6], ['tests-failed', 6]]);
  const cp = w.cp();
  const [note] = cp.reviewFix.notes;
  assert.deepStrictEqual([note.start, note.from, note.to], [start, start, cp.commit], 'the reviewFix entry survives the tests-failed trip');
  assert.deepStrictEqual(cp.reviewReads, { change: 1, fix: 0 });
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2);
  assert.ok(diffOf(w.reviewLaunches[1].input).startsWith('diff --git a/src/b.js b/src/b.js'));
});

test('a change answer after a hold at Review reads the change again', async (t) => {
  const w = await fiveAtReview(t, { itemTrips: tripsPerItem });
  w.reviewQueue.push(noteReply([NOTE_1]));
  assert.strictEqual((await go(w)).end, 'held');
  // read records the hold leaves standing (as after an earlier fix read): the change answer's trip removes them
  const held = w.cp();
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(held, SEEDED(held.commit)), new Date(w.now));
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: 9000, login: 'boss', type: 'User', body: '/answer change mind the retry' });
  w.queue.push(edit('the change'));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  assert.deepStrictEqual(readKeys(w.cp()), {}, 'every read record is removed');
  assert.strictEqual(w.cp().tasks.itemTrips, 0);
  w.reviewQueue.push({ reply: JSON.stringify({ readings: READINGS, findings: [], verdicts: { f1: 'fixed' } }) });
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2);
  const again = diffOf(w.reviewLaunches[1].input);
  assert.ok(again.includes('diff --git a/src/a.js b/src/a.js') && again.includes('diff --git a/src/b.js b/src/b.js'), 'the whole change, read again');
  const cp = w.cp();
  assert.strictEqual(cp.reviewFiles, 2);
  assert.ok(!('reviewFix' in cp) && !('reviewReads' in cp), 'fresh counts: no note was made a task');
  validAll(w);
});

// ---- the read records' lifetime against every move that changes the visit or the branch (Task 7) ----

test('a hold at a fix read keeps the read records', async (t) => {
  const { w } = await fixAtReview(t);
  const before = readKeys(w.cp());
  w.reviewQueue.push({ outcome: 'ceiling', reason: 'turns' }, { outcome: 'ceiling', reason: 'turns' });
  const r = await go(w);
  assert.strictEqual(r.end, 'held');
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'held').map((e) => [e.station, e.step]), [['review', 'read']]);
  assert.deepStrictEqual(readKeys(w.cp()), before);
});

test('a kill between a fix read\'s findings write and its count routes it again once', async (t) => {
  const { w } = await fixAtReview(t);
  w.reviewQueue.push(noteReply([{ where: 'src/a.js:3', text: 'The name is unclear.' }]));
  const real = findingsMod.writeFindings;
  let writes = 0;
  t.mock.method(findingsMod, 'writeFindings', (dir, doc) => {
    real(dir, doc);
    if (doc.findings.some((f) => f.state === 'listed')) { writes += 1; throw new Error('killed'); }
  });
  assert.strictEqual((await go(w)).end, 'faulted');
  assert.strictEqual(writes, 1);
  t.mock.restoreAll();
  secondEngine(w);
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2, 'no second reviewer');
  assert.deepStrictEqual(w.cp().reviewReads, { change: 1, fix: 1 });
  assert.deepStrictEqual(findingsDoc(w).findings.map((f) => [f.id, f.state]), [['f1', 'listed'], ['f2', 'listed']]);
});

test('Accept\'s question and the question asked once more keep the read records', async (t) => {
  const { w, mergeCommit } = await acceptFixture.toAccept(t);
  acceptFixture.writeCp(w, SEEDED(w.cp().commit));
  const before = readKeys(w.cp());
  await acceptFixture.run(w);
  assert.ok(w.cp().question, 'the question is asked');
  assert.deepStrictEqual(readKeys(w.cp()), before);
  // a take-out of a change main no longer carries: askAgain
  w.sh(w.seed, 'revert', '--no-edit', mergeCommit);
  w.sh(w.seed, 'push', 'origin', 'trunk');
  acceptFixture.answer(w, '/answer take-out it broke the empty list');
  const r = await acceptFixture.runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  assert.strictEqual(acceptFixture.againQuestions(w).length, 1);
  assert.deepStrictEqual(readKeys(w.cp()), before);
});

test('Accept\'s change re-cuts the branch and removes the read records: tripBack\'s small path', async (t) => {
  const { w } = await acceptFixture.asked(t);
  acceptFixture.writeCp(w, SEEDED(w.cp().commit));
  acceptFixture.answer(w, '/answer change redo the summary');
  const old = w.cp();
  assert.strictEqual((await acceptFixture.runOn(w)).end, 'at-build');
  assert.notStrictEqual(w.cp().branch, old.branch);
  assert.deepStrictEqual(readKeys(w.cp()), {});
});

test('a medium item\'s change at Accept re-cuts the branch and removes the read records: taskTrip to a fresh branch', async (t) => {
  const { w } = await acceptFixture.asked(t);
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY5 } });
  planMod.writePlan(w.itemDir, { v: 1, tasks: [aTask(1), aTask(2)] });
  const old = w.cp();
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(old, {
    route: 'medium', models: modelsFor(proc, {}, 'medium'), tasks: { current: null, built: [1, 2], trips: {}, itemTrips: 0, from: old.base }, ...SEEDED(old.commit),
  }), new Date(w.now));
  acceptFixture.answer(w, '/answer change redo the summary');
  const atTask = (s, cp) => (checkpointMod.phaseOf(cp) === 'task' && !cp.question ? { end: 'at-task' } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: atTask } })).end, 'at-task');
  assert.notStrictEqual(w.cp().branch, old.branch);
  assert.deepStrictEqual(readKeys(w.cp()), {});
});

test('a small item\'s trip back for a finding removes the read records: tripBack\'s small path on the same branch', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  assert.strictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  const at = w.cp();
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(at, SEEDED(at.commit)), new Date(w.now));
  w.reviewQueue.push(noteReply([{ where: 'src/a.js:1', text: 'Rename it.' }]));
  const atBuild = (s, cp) => (checkpointMod.phaseOf(cp) === 'implement' && (cp.visit || 1) > 1 ? { end: 'at-build' } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: atBuild } })).end, 'at-build');
  assert.strictEqual(w.cp().branch, at.branch);
  assert.deepStrictEqual(sentBack(w).map((e) => e.reason), ['finding']);
  assert.deepStrictEqual(readKeys(w.cp()), {});
});

test('a fix read routed with no reviewReads is a damaged checkpoint: nothing is listed or counted', async (t) => {
  const { w } = await fixAtReview(t);
  w.reviewQueue.push(noteReply([{ where: 'src/a.js:3', text: 'The name is unclear.' }]));
  const atRoute = (s, cp) => (checkpointMod.phaseOf(cp) === 'route' ? { end: 'at-route' } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: atRoute } })).end, 'at-route');
  const { reviewReads: _gone, ...damaged } = w.cp();
  checkpointMod.writeCheckpoint(w.itemDir, damaged, new Date(w.now));
  const r = await go(w);
  assert.strictEqual(r.end, 'faulted', JSON.stringify(r));
  assert.match(JSON.stringify(r), /routed with no reviewReads/);
  assert.strictEqual(stateOf(w, 'f1'), 'open', 'nothing listed');
  const cp = w.cp();
  assert.ok(!('reviewReads' in cp) && cp.reviewFix.notes[0].reads === undefined && cp.reviewed !== true, 'nothing counted');
});

// To Merge's CI step with the pull request open (merge-run-again.test.js's opened), then made a medium item holding read records:
// a six-task plan every task of which is built (the seeded note's task the sixth), `itemTrips` of the item's trips made.
const SIX_TASKS = { v: 1, tasks: Array.from({ length: 6 }, (_, i) => ({ n: i + 1, title: `the step ${i + 1}`, files: ['src/a.js'], doneWhen: [1], tests: [], after: i === 0 ? [] : [i], needs: [] })) };
async function mediumAtCi(t, { itemTrips = 0 } = {}) {
  const w = mergeHarness.bounded(t);
  w.queue.push(mergeHarness.edit());
  assert.strictEqual((await mergeHarness.go(w)).end, 'tested');
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify(mergeHarness.FINDINGS));
  const issue = w.issues.get(7);
  issue.labels = [...issue.labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
  w.permissions.boss = 'admin';
  const r = await mergeHarness.go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci']);
  const cp = w.cp();
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY } });
  planMod.writePlan(w.itemDir, SIX_TASKS);
  const tasks = { current: null, built: [1, 2, 3, 4, 5, 6], trips: {}, itemTrips, from: cp.base };
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(cp, { route: 'medium', models: modelsFor(proc, {}, 'medium'), tasks, ...SEEDED(cp.commit) }), new Date(w.now));
  return w;
}
const ciRun = (w, conclusion = 'success') => {
  w.runs.push({ id: mergeHarness.RUN, event: 'pull_request', status: 'completed', conclusion, headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(mergeHarness.RUN, [{ id: mergeHarness.JOB, name: 'test', status: 'completed', conclusion }]);
};
const atBuildAgain = (s, cp) => (cp.last.station === 'build' ? { end: 'at-build' } : null);

test('a run-again answer to a hold keeps the read records', async (t) => {
  const w = await mediumAtCi(t, { itemTrips: tripsPerItem });
  ciRun(w, 'failure');
  assert.deepStrictEqual((await mergeHarness.go(w)).end, 'held');
  assert.deepStrictEqual(w.cp().question.offers, ['run-again', 'change', 'stop']);
  const before = readKeys(w.cp());
  assert.strictEqual(Object.keys(before).length, 4);
  w.comments.push({ number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body: '/answer run-again' });
  const stopAtOpen = (s, cp) => (mergeMod.phaseOfMerge(cp) === 'open' && !cp.held ? { end: 'at-open' } : null);
  assert.strictEqual((await mergeHarness.go(w, { deps: { beforeStep: stopAtOpen } })).end, 'at-open');
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'decided').map((e) => e.decision), ['run-again']);
  assert.deepStrictEqual(readKeys(w.cp()), before);
});

test('a medium item\'s ci-red removes the read records: taskTrip\'s trip from Merge', async (t) => {
  const w = await mediumAtCi(t);
  ciRun(w, 'failure');
  assert.strictEqual((await mergeHarness.go(w, { deps: { beforeStep: atBuildAgain } })).end, 'at-build');
  assert.deepStrictEqual(sentBack(w).map((e) => [e.station, e.step, e.reason]), [['merge', 'ci', 'ci-red']]);
  assert.deepStrictEqual(readKeys(w.cp()), {});
});

test('Merge\'s conflict re-cuts the branch and removes the read records: taskTrip\'s trip to a fresh branch', async (t) => {
  const w = await mediumAtCi(t);
  const old = w.cp();
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  w.pulls.get(mergeHarness.PR).mergeable = false;
  w.pulls.get(mergeHarness.PR).mergeableState = 'dirty';
  ciRun(w);
  assert.strictEqual((await mergeHarness.go(w, { deps: { beforeStep: atBuildAgain } })).end, 'at-build');
  assert.deepStrictEqual(sentBack(w).map((e) => [e.step, e.reason]), [['facts', 'conflict']]);
  assert.notStrictEqual(w.cp().branch, old.branch);
  assert.deepStrictEqual(readKeys(w.cp()), {});
});

// ---- a note's task split (#7024 Task 6's split duty, due once #7023's splitPath splits) ----

const ceilingAtContext = () => ({ ...edit('c', cardText('partial')), outcome: 'ceiling', reason: 'context' });
const planOf = (w) => JSON.parse(fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8'));
// Task n of `plan` split into two: tasks n and n + 1, every later task one higher, `after` following.
const splitInTwo = (plan, n) => ({ ...plan, tasks: plan.tasks.flatMap((x) => {
  if (x.n < n) return [x];
  if (x.n > n) return [{ ...x, n: x.n + 1, after: x.after.map((a) => (a >= n ? a + 1 : a)) }];
  return [{ ...x, title: `${x.title} (first half)` }, { ...x, n: n + 1, title: `${x.title} (second half)`, after: [...x.after, n] }];
}) });
// A fake of plan-check's splitTask, as run-item-task.test.js's fakeSplit: the split's visit and plan check done at once, the
// item left at plan · check with the split plan written.
const splitTaskInTwo = (w, calls) => (s, cp, n) => {
  calls.push(n);
  planMod.writePlan(w.itemDir, splitInTwo(planOf(w), n));
  const now = checkpointMod.readCheckpoint(w.itemDir);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(now, { last: AT_CHECK, ends: [], splits: (now.splits || 0) + 1 }), new Date(w.now));
  return null;
};
const notesOf = (w) => w.cp().reviewFix.notes.map((x) => [x.id, x.n, x.last]);
// stops once task m has passed its Test and no task is current
const builtUpTo = (m) => (s, cp) => (cp.tasks && cp.tasks.built.includes(m) && cp.tasks.current === null ? { end: `built-${m}` } : null);

// Two notes made tasks 6 and 7 of the five-task plan, at the first note task's visit.
async function twoNotesAtTask(t) {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1, NOTE_2]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  assert.deepStrictEqual(notesOf(w), [['f1', 6, undefined], ['f2', 7, undefined]]);
  return w;
}

test('a note task split into two: its note covers both tasks, the next note shifts by one, its fix range is recorded after the second task\'s Test', async (t) => {
  const w = await twoNotesAtTask(t);
  const start = w.cp().reviewFix.notes[0].start;
  const calls = [];
  w.queue.push(ceilingAtContext(), fixWrites({ 'src/c.js': 400 }), fixWrites({ 'src/e.js': 400 }), fixWrites({ 'src/d.js': 400 }));
  assert.strictEqual((await go(w, { deps: { splitTask: splitTaskInTwo(w, calls), beforeStep: builtUpTo(6) } })).end, 'built-6');
  assert.deepStrictEqual(calls, [6]);
  assert.strictEqual(planOf(w).tasks.length, 8);
  assert.deepStrictEqual(notesOf(w), [['f1', 6, 7], ['f2', 8, undefined]]);
  const [one] = w.cp().reviewFix.notes;
  assert.strictEqual(one.start, start, 'the note keeps the commit its first task began at');
  assert.strictEqual(one.to, undefined, 'no fix range before the last split task\'s Test');
  assert.strictEqual((await go(w, { deps: { beforeStep: builtUpTo(7) } })).end, 'built-7');
  const seven = w.cp();
  const [f1] = seven.reviewFix.notes;
  assert.deepStrictEqual([f1.from, f1.to, f1.files], [start, seven.commit, ['src/c.js', 'src/e.js']], 'the range spans both split tasks');
  assert.strictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  const cp = w.cp();
  assert.deepStrictEqual(notesOf(w), [['f1', 6, 7], ['f2', 8, undefined]]);
  assert.deepStrictEqual(cp.reviewFix.notes[0].to, seven.commit, 'the first note\'s range is not moved by the next note\'s task');
  assert.deepStrictEqual([cp.reviewFix.notes[1].from, cp.reviewFix.notes[1].to, cp.reviewFix.notes[1].files], [seven.commit, cp.commit, ['src/d.js']]);
  // each split task is handed the first note, the shifted task the second
  const byTask = (n) => w.launches.filter((l) => new RegExp(`^task-7-${n}-\\d+$`).test(l.name)).map((l) => l.input);
  assert.ok([...byTask(6), ...byTask(7)].every((x) => x.includes(NOTE_1.text) && !x.includes(NOTE_2.text)));
  assert.ok(byTask(8).length === 1 && byTask(8)[0].includes(NOTE_2.text) && !byTask(8)[0].includes(NOTE_1.text));
  validAll(w);
});

test('a kill between the split\'s writes replays without shifting the notes twice', async (t) => {
  const taskMod = require(path.join(LIB, 'engine', 'task'));
  const w = await twoNotesAtTask(t);
  const calls = [];
  w.queue.push(ceilingAtContext(), fixWrites({ 'src/c.js': 400 }), fixWrites({ 'src/e.js': 400 }), fixWrites({ 'src/d.js': 400 }));
  // killed after the split plan and its plan check are written, before the write that renumbers
  const beforeRenumber = (s, cp) => (cp.tasks && cp.tasks.split && cp.last.station === 'plan' && cp.last.step === 'check' ? { end: 'killed' } : null);
  assert.strictEqual((await go(w, { deps: { splitTask: splitTaskInTwo(w, calls), beforeStep: beforeRenumber } })).end, 'killed');
  assert.deepStrictEqual([planOf(w).tasks.length, w.cp().tasks.split], [8, { n: 6, of: 7 }]);
  assert.deepStrictEqual(notesOf(w), [['f1', 6, undefined], ['f2', 7, undefined]], 'nothing renumbered yet');
  // killed again just after the renumbering write: the next thing the task phase asks throws once
  secondEngine(w);
  const real = taskMod.taskStep;
  let thrown = 0;
  t.mock.method(taskMod, 'taskStep', (...a) => { if (thrown === 0) { thrown += 1; throw new Error('killed'); } return real(...a); });
  assert.strictEqual((await go(w, { deps: { splitTask: splitTaskInTwo(w, calls) } })).end, 'faulted');
  assert.strictEqual(w.cp().tasks.split, undefined);
  assert.deepStrictEqual(notesOf(w), [['f1', 6, 7], ['f2', 8, undefined]], 'renumbered once');
  secondEngine(w);
  assert.strictEqual((await go(w, { deps: { splitTask: splitTaskInTwo(w, calls), beforeStep: afterTest } })).end, 'tested');
  assert.deepStrictEqual(calls, [6], 'the task is split once');
  assert.deepStrictEqual(notesOf(w), [['f1', 6, 7], ['f2', 8, undefined]], 'never shifted twice');
  assert.deepStrictEqual(w.cp().tasks.built, [1, 2, 3, 4, 5, 6, 7, 8]);
  validAll(w);
});

test('a merge from main between a split note\'s tasks leaves main\'s files out of the note\'s fix: each task adds only the files it changed itself', async (t) => {
  const w = await twoNotesAtTask(t);
  // "Branches up to date" on, and main moves while the first split task's Test runs: the second split task's visit merges main in
  t.mock.method(settings, 'branchesSetting', () => ({ on: true }));
  w.testQueue.push({ act: ({ w: world_ }) => { trunkCommit(world_, 'm.txt', 'from main\n'); } });
  w.queue.push(ceilingAtContext(), fixWrites({ 'src/c.js': 400 }), fixWrites({ 'src/e.js': 400 }), fixWrites({ 'src/d.js': 400 }));
  const calls = [];
  assert.strictEqual((await go(w, { deps: { splitTask: splitTaskInTwo(w, calls), beforeStep: builtUpTo(6) } })).end, 'built-6');
  const [part] = w.cp().reviewFix.notes;
  assert.deepStrictEqual([part.partFiles, part.files], [['src/c.js'], undefined], 'the first split task\'s own files, no fix range yet');
  assert.strictEqual((await go(w, { deps: { beforeStep: builtUpTo(7) } })).end, 'built-7');
  const seven = w.events().filter((e) => e.kind === 'started' && e.step === 'task' && e.task.n === 7);
  assert.deepStrictEqual(seven.map((e) => e.branchState), ['brought-up-to-date'], 'main was merged in before the second split task');
  const [f1] = w.cp().reviewFix.notes;
  assert.deepStrictEqual([f1.files, f1.partFiles], [['src/c.js', 'src/e.js'], undefined], 'never main\'s m.txt');
  validAll(w);
});

test('R1: a note task built again after the whole change\'s Test failed sends its fix read the card the rebuild left', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  w.queue.push(fixWrites({ 'src/b.js': 900 }), { ...writes({ 'src/b.js': 1200 }), card: cardText('done', { open: 'the rebuilt card.' }) });
  // the note task's Test passes; the whole change's fails in src/b.js, which the note's task alone names
  w.testQueue.push({}, { result: { outcome: 'failed', output: 'test at src/b.js:3:1\n✖ the empty case (1.2ms)\n  AssertionError: expected 1\n' } });
  assert.strictEqual((await go(w, { deps: { beforeStep: afterTest } })).end, 'tested');
  assert.deepStrictEqual(sentBack(w).map((e) => [e.reason, e.task.n]), [['finding', 6], ['tests-failed', 6]]);
  assert.match(w.cp().reviewFix.notes[0].card, /Open: the rebuilt card\./);
  w.reviewQueue.push({ reply: JSON.stringify({ readings: READINGS, findings: [], verdicts: { f1: 'fixed' } }) });
  assert.strictEqual((await go(w)).end, 'reviewed');
  const fix = w.reviewLaunches[1].input;
  assert.ok(fix.includes('Open: the rebuilt card.') && !fix.includes('the fix card.'), 'the card the rebuild left');
  validAll(w);
});

test('R2: a split note\'s part built again keeps the files only its recorded fix names', async (t) => {
  const w = await twoNotesAtTask(t);
  const apart = (s, cp, n) => {
    const plan = splitInTwo(planOf(w), n);
    plan.tasks[n - 1] = { ...plan.tasks[n - 1], files: ['src/c.js'] };
    plan.tasks[n] = { ...plan.tasks[n], files: ['src/e.js'] };
    planMod.writePlan(w.itemDir, plan);
    const now = checkpointMod.readCheckpoint(w.itemDir);
    checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(now, { last: AT_CHECK, ends: [], splits: (now.splits || 0) + 1 }), new Date(w.now));
    return null;
  };
  // the first note split into parts on src/c.js and src/e.js, the second note's task on src/d.js; the whole change's Test fails in
  // src/c.js, so the first part is built again after the second note's task, changing src/c.js alone
  w.queue.push(ceilingAtContext(), fixWrites({ 'src/c.js': 400 }), fixWrites({ 'src/e.js': 400 }), fixWrites({ 'src/d.js': 400 }), fixWrites({ 'src/c.js': 600 }));
  w.testQueue.push({}, {}, {}, { result: { outcome: 'failed', output: 'test at src/c.js:3:1\n✖ the empty case (1.2ms)\n  AssertionError: expected 1\n' } });
  assert.strictEqual((await go(w, { deps: { splitTask: apart, beforeStep: afterTest } })).end, 'tested');
  assert.deepStrictEqual(sentBack(w).map((e) => e.reason).slice(-1), ['tests-failed']);
  const tested = w.cp();
  const [f1] = tested.reviewFix.notes;
  assert.strictEqual(f1.to, tested.commit);
  assert.ok(f1.files.includes('src/c.js') && f1.files.includes('src/e.js'), JSON.stringify(f1.files));
  validAll(w);
});

test('a split note\'s first part rebuilt after the whole change\'s Test failed moves its fix range to the rebuilt commit: the fix read holds the rebuild', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  const start = w.cp().reviewFix.notes[0].start;
  // task 6 split into a part on src/c.js and a part on src/e.js, so a failure naming src/c.js names the first part alone
  const apart = (s, cp, n) => {
    const plan = splitInTwo(planOf(w), n);
    plan.tasks[n - 1] = { ...plan.tasks[n - 1], files: ['src/c.js'] };
    plan.tasks[n] = { ...plan.tasks[n], files: ['src/e.js'] };
    planMod.writePlan(w.itemDir, plan);
    const now = checkpointMod.readCheckpoint(w.itemDir);
    checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(now, { last: AT_CHECK, ends: [], splits: (now.splits || 0) + 1 }), new Date(w.now));
    return null;
  };
  w.queue.push(ceilingAtContext(), fixWrites({ 'src/c.js': 400 }), fixWrites({ 'src/e.js': 400 }), fixWrites({ 'src/c.js': 600 }));
  // the two parts' Tests pass; the whole change's fails in src/c.js, so the first part is built again
  w.testQueue.push({}, {}, { result: { outcome: 'failed', output: 'test at src/c.js:3:1\n✖ the empty case (1.2ms)\n  AssertionError: expected 1\n' } });
  assert.strictEqual((await go(w, { deps: { splitTask: apart, beforeStep: afterTest } })).end, 'tested');
  assert.deepStrictEqual(sentBack(w).map((e) => [e.reason, e.task.n]), [['finding', 6], ['tests-failed', 6]]);
  const tested = w.cp();
  const [note] = tested.reviewFix.notes;
  assert.deepStrictEqual([note.from, note.to, note.files, note.partFiles], [start, tested.commit, ['src/c.js', 'src/e.js'], undefined], 'the range ends at the rebuilt part\'s commit');
  w.reviewQueue.push({ reply: JSON.stringify({ readings: READINGS, findings: [], verdicts: { f1: 'fixed' } }) });
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 2);
  const diff = diffOf(w.reviewLaunches[1].input);
  assert.ok(diff.includes('c.js 00000005'), 'the rebuilt part\'s change is read');
  assert.strictEqual(diff.trimEnd(), w.sh(path.join(w.itemDir, 'work'), 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', start, tested.commit, '--', 'src/c.js', 'src/e.js'));
  validAll(w);
});

// ---- the review-fix findings (#7024 review) ----

const fixedReply = (verdicts) => ({ reply: JSON.stringify({ readings: READINGS, findings: [], verdicts }) });
const fixReadsTwo = () => { const p = JSON.parse(JSON.stringify(proc)); p.limits.medium.fixReads = 2; return p; };

test('limits.medium.fixReads 2: a note still open after its fix\'s first read gets a second read, sent the note again', async (t) => {
  const { w } = await fixAtReview(t);
  // the first fix read leaves the note open (no verdict), the second marks it fixed
  w.reviewQueue.push(fixedReply({}), fixedReply({ f1: 'fixed' }));
  const r = await go(w, { ctx: { process: fixReadsTwo() } });
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 3, 'the change read, then two reads of the one fix');
  const [first, second] = w.reviewLaunches.slice(1).map((l) => l.input);
  assert.ok(diffOf(first).startsWith('diff --git a/src/b.js b/src/b.js'), diffOf(first).slice(0, 200));
  assert.strictEqual(diffOf(second), diffOf(first), 'the second read reads the same fix');
  assert.ok(first.includes(NOTE_1.text) && second.includes(NOTE_1.text), 'each read is sent the note while it is open');
  const cp = w.cp();
  assert.deepStrictEqual([cp.reviewReads, cp.reviewFix.notes[0].reads, cp.reviewed], [{ change: 1, fix: 2 }, 2, true]);
  assert.strictEqual(stateOf(w, 'f1'), 'fixed');
  assert.strictEqual(sentBack(w).length, 1, 'no trip after the fix reads');
  validAll(w);
});

test('limits.medium.fixReads 2: a note its fix\'s first read closed is not sent to the second read', async (t) => {
  const { w } = await fixAtReview(t);
  w.reviewQueue.push(fixedReply({ f1: 'fixed' }), fixedReply({}));
  const r = await go(w, { ctx: { process: fixReadsTwo() } });
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.reviewLaunches.length, 3);
  const [first, second] = w.reviewLaunches.slice(1).map((l) => l.input);
  assert.ok(first.includes(NOTE_1.text) && !second.includes(NOTE_1.text), 'the closed note is not sent again');
  assert.strictEqual(diffOf(second), diffOf(first));
  assert.deepStrictEqual(w.cp().reviewReads, { change: 1, fix: 2 });
  assert.strictEqual(stateOf(w, 'f1'), 'fixed');
  validAll(w);
});

test('a machine path in a note\'s text is scrubbed out of plan.json', async (t) => {
  const w = await fiveAtReview(t);
  const inEngine = path.join(w.dir, 'items');
  w.reviewQueue.push(noteReply([{ where: 'src/a.js:2', text: `Read ${inEngine} first. Then fix it.` }]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  const written = fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8');
  assert.ok(!written.includes(w.dir), written);
  assert.strictEqual(planTasks(w)[5].title, `Read ${path.join('<engine folder>', 'items')} first.`);
  validAll(w);
});

const NOTE_3 = { where: 'src/a.js:3', text: 'The cache is never cleared. Clear it.' };
const NOTE_4 = { where: 'src/b.js:2', text: 'The log line is noisy. Drop it.' };
// A fake of plan-check's splitTask whose split goes through the real plan check: the split plan written, the item left at
// plan · split with its try ended, so planCheckPhase checks the split plan next.
const splitThroughCheck = (w, calls) => (s, cp, n) => {
  calls.push(n);
  planMod.writePlan(w.itemDir, splitInTwo(planOf(w), n));
  const now = checkpointMod.readCheckpoint(w.itemDir);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(now, { last: { station: 'plan', step: 'split', try: 1 }, ends: [], splits: (now.splits || 0) + 1 }), new Date(w.now));
  return null;
};
const atChecked = (s, cp) => (cp.last.station === 'plan' && cp.last.step === 'check' ? { end: 'checked' } : null);

test('a split after the notes made tasks: the plan check counts the planner\'s tasks alone, so no over-tasks give-back', async (t) => {
  const w = await fiveAtReview(t);
  w.reviewQueue.push(noteReply([NOTE_1, NOTE_2, NOTE_3, NOTE_4, NOTE_5, NOTE_6]));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('task') } })).end, 'at-task');
  assert.strictEqual(planTasks(w).length, 11, 'five planner tasks and six note tasks: past limits.medium.tasks');
  assert.ok(planTasks(w).length > proc.limits.medium.tasks);
  const calls = [];
  w.queue.push(ceilingAtContext());
  const r = await go(w, { deps: { splitTask: splitThroughCheck(w, calls), beforeStep: atChecked } });
  assert.strictEqual(r.end, 'checked', JSON.stringify(r));
  assert.deepStrictEqual(calls, [6]);
  assert.strictEqual(planOf(w).tasks.length, 12);
  const checks = w.events().filter((e) => e.kind === 'finished' && e.station === 'plan' && e.step === 'check');
  assert.deepStrictEqual(checks.map((e) => e.outcome), ['passed']);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'given-back'), [], 'not given back');
  validAll(w);
});
