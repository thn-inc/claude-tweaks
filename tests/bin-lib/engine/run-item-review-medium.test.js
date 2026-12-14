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
const { go } = require('./run-item-harness');

const proc = shapes.loadProcess();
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
  assert.ok(w.reviewLaunches[0].input.includes(`### plan\n${fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8')}`));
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
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'findings.json')), false, 'nothing merged into findings.json');
  assert.ok(w.lines.some((l) => /0 of 2 files.*not read: src\/a\.js, src\/b\.js/.test(l)), w.lines.join('\n'));
  validAll(w);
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
  const files = Array.from({ length: 600 }, (_, i) => `src/many/file-${String(i).padStart(4, '0')}.js`);
  planMod.writePlan(w.itemDir, { v: 1, tasks: [{ ...ONE_TASK.tasks[0], files }] });
  assert.ok(fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8').length > proc.limits.medium.plan);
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
  const plan = fs.readFileSync(path.join(w.itemDir, 'plan.json'), 'utf8');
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
