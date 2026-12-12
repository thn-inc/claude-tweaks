'use strict';
// `engine pause` and `engine resume` and the pause file (#6388, Task 1): driven through `run` from plugin/bin/engine.js over
// the world of engine-world.js; the checkpoint a running step needs comes from a real `engine once` killed mid-Build.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const { chmodDenialSkip } = require('../../helpers/root');
const ROOT = path.join(__dirname, '..', '..', '..');
const BIN = path.join(ROOT, 'plugin', 'bin');
const engine = require(path.join(BIN, 'engine.js'));
const pause = require(path.join(BIN, 'lib', 'engine', 'pause'));
const { world, cliDeps: cli, cardText } = require('./engine-world');

const text = (out) => out.join('');
const pauseFile = (w) => path.join(w.dir, 'pause.json');
const readJson = (file) => JSON.parse(readText(file));

function killMidBuild(w) {
  return new Promise((resolve) => {
    w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// partial\n'), card: cardText('partial'), hang: true, onHang: () => resolve() });
    engine.run(['once', '#7'], cli(w).deps); // never settles
  });
}

test('engine pause writes pause.json and one paused event by the maintainer; a second pause writes no second event', async (t) => {
  const w = world(t);
  const first = cli(w);
  assert.strictEqual(await engine.run(['pause'], first.deps), 0);
  assert.deepStrictEqual(first.out, ['paused. Nothing is running now; nothing new starts. Survives a restart and a login.\n']);
  assert.deepStrictEqual(readJson(pauseFile(w)), { by: 'maintainer', now: false, at: '2026-11-30T10:00:00.000Z' });
  const paused = w.events().filter((e) => e.kind === 'paused');
  assert.strictEqual(paused.length, 1);
  assert.deepStrictEqual([paused[0].repo, paused[0].item, paused[0].by, paused[0].text], [null, null, 'maintainer', 'paused by you since 10:00']);
  const second = cli(w);
  assert.strictEqual(await engine.run(['pause'], second.deps), 0);
  assert.deepStrictEqual(second.out, ['already paused: paused by you since 10:00\n']);
  assert.strictEqual(w.events().length, 1, 'no second event');
});

test('engine pause --now records now: true; another argument prints the usage and returns 2', async (t) => {
  const w = world(t);
  assert.strictEqual(await engine.run(['pause', '--now'], cli(w).deps), 0);
  assert.strictEqual(readJson(pauseFile(w)).now, true);
  const bad = cli(w);
  assert.strictEqual(await engine.run(['pause', '--later'], bad.deps), 2);
  assert.deepStrictEqual(bad.out, ['usage: engine pause [--now]\n']);
  const bad2 = cli(w);
  assert.strictEqual(await engine.run(['resume', 'now'], bad2.deps), 2);
  assert.deepStrictEqual(bad2.out, ['usage: engine resume\n']);
});

test('engine pause names the running step from a checkpoint the engine left running', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  w.alivePids.add(4242);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['pause'], deps), 0);
  assert.deepStrictEqual(out, ['paused. The running step finishes (build · implement on #7); nothing new starts. Survives a restart and a login.\n']);
});

test('engine resume removes pause.json, writes resumed, and says to type engine once when no engine runs', async (t) => {
  const w = world(t);
  await engine.run(['pause'], cli(w).deps);
  w.tick(60000);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['resume'], deps), 0);
  assert.deepStrictEqual(out, ['resumed. No engine is running on this machine: type `engine once` to go on with what it holds.\n']);
  assert.ok(!fs.existsSync(pauseFile(w)));
  const last = w.events().pop();
  assert.deepStrictEqual([last.kind, last.repo, last.item, last.by, last.text], ['resumed', null, null, 'maintainer', 'resumed by you']);
});

test('engine resume with an engine running says it goes on', async (t) => {
  const w = world(t);
  await engine.run(['pause'], cli(w).deps);
  fs.writeFileSync(path.join(w.dir, 'lock'), JSON.stringify({ pid: 777, bootId: 'boot-A', since: '2026-11-30T09:30:00.000Z', nonce: 'n' }));
  w.alivePids.add(777);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['resume'], deps), 0);
  assert.deepStrictEqual(out, ['resumed. The running engine goes on (since 09:30).\n']);
});

test('engine resume with no pause says so and writes nothing', async (t) => {
  const w = world(t);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['resume'], deps), 0);
  assert.deepStrictEqual(out, ['not paused; there is nothing to resume\n']);
  assert.deepStrictEqual(w.events(), []);
});

test('a pause.json that does not parse reads as paused (fail closed), and resume removes it', async (t) => {
  const w = world(t);
  fs.writeFileSync(pauseFile(w), '{ not json');
  const p = pause.readPause(w.dir);
  assert.strictEqual(p.damaged, true);
  assert.strictEqual(pause.pauseText(p), 'paused: pause.json in the engine\'s folder does not parse; `engine resume` removes it');
  fs.writeFileSync(pauseFile(w), '[1]');
  assert.strictEqual(pause.readPause(w.dir).damaged, true, 'not an object');
  const { deps } = cli(w);
  assert.strictEqual(await engine.run(['resume'], deps), 0);
  assert.strictEqual(pause.readPause(w.dir), null);
});

test('pauseLines: the engine\'s own pause names the step and the item, and the workers\' output under ~', () => {
  const home = path.join(path.sep, 'home', 'ann');
  const outputs = path.join(home, '.claude-tweaks', 'engine', 'items', 'widgets-7', 'workers');
  const base = { by: 'engine', now: false, at: '2026-11-30T10:00:00.000Z', item: 'acme/widgets#7', step: 'build · implement' };
  assert.deepStrictEqual(pause.pauseLines({ ...base, reason: 'silence', outputs }, { answers: 0, home }), [
    'paused by the engine since 10:00 · two silences in a row on build · implement (#7)',
    `    the two workers' output: ${path.join('~', '.claude-tweaks', 'engine', 'items', 'widgets-7', 'workers') + path.sep} · mend the setup, then \`engine resume\``,
  ]);
  assert.deepStrictEqual(pause.pauseLines({ ...base, reason: 'restart' }, { answers: 0, home }), [
    'paused by the engine since 10:00 · two restarts in the middle of build · implement (#7)',
    '    mend the setup, then `engine resume`',
  ]);
  const elsewhere = path.join(path.sep, 'srv', 'workers');
  assert.ok(pause.pauseLines({ ...base, reason: 'silence', outputs: elsewhere }, { answers: 0, home })[1].includes(elsewhere + path.sep));
});

test('pauseLines: the maintainer\'s pause counts the answers that wait', () => {
  const p = { by: 'maintainer', now: false, at: '2026-11-30T10:00:00.000Z' };
  assert.deepStrictEqual(pause.pauseLines(p, { answers: 0 }), ['paused by you since 10:00 · `engine resume` to go on']);
  assert.deepStrictEqual(pause.pauseLines(p, { answers: 1 }), ['paused by you since 10:00 · 1 answer waits · `engine resume` to go on']);
  assert.deepStrictEqual(pause.pauseLines(p, { answers: 2 }), ['paused by you since 10:00 · 2 answers wait · `engine resume` to go on']);
});

// ---- fix round 1 ----

const checkpointModule = require(path.join(BIN, 'lib', 'engine', 'checkpoint'));
const ENGINE_PAUSE = { by: 'engine', now: false, at: '2026-11-30T09:00:00.000Z', reason: 'silence', item: 'acme/widgets#7', step: 'build · implement', outputs: '/x/workers', commented: false };

test('a pause that appears between the look and the write is never overwritten and writes no second event', async (t) => {
  const w = world(t);
  const { deps, out } = cli(w);
  // `now` is read after the pause file was looked for and before it is created: the engine's own pause lands in that gap
  deps.now = () => { if (!fs.existsSync(pauseFile(w))) pause.createPause(w.dir, ENGINE_PAUSE); return new Date(w.now); };
  assert.strictEqual(await engine.run(['pause'], deps), 0);
  assert.deepStrictEqual(readJson(pauseFile(w)), ENGINE_PAUSE, 'the engine\'s pause keeps reason, item, outputs and commented');
  assert.deepStrictEqual(w.events(), [], 'no paused event');
  assert.strictEqual(text(out), 'already paused: paused by the engine since 09:00 · two silences in a row on build · implement (#7)\n');
});

test('createPause: the second call loses and leaves the first file; a second resume removes nothing and writes no event', async (t) => {
  const w = world(t);
  assert.strictEqual(pause.createPause(w.dir, ENGINE_PAUSE), true);
  assert.strictEqual(pause.createPause(w.dir, { by: 'maintainer', now: false, at: 'x' }), false);
  assert.deepStrictEqual(readJson(pauseFile(w)), ENGINE_PAUSE);
  assert.strictEqual(fs.readdirSync(w.dir).filter((n) => n.includes('.tmp-')).length, 0, 'no temporary file left');
  assert.strictEqual(await engine.run(['resume'], cli(w).deps), 0);
  const again = cli(w);
  assert.strictEqual(await engine.run(['resume'], again.deps), 0);
  assert.deepStrictEqual(again.out, ['not paused; there is nothing to resume\n']);
  assert.strictEqual(w.events().filter((e) => e.kind === 'resumed').length, 1);
  assert.strictEqual(pause.clearPause(w.dir), false);
});

test('a bootId that throws still writes pause.json and the paused event', async (t) => {
  const w = world(t);
  const boom = () => { throw new Error('no boot id'); };
  const { deps, out } = cli(w, { bootId: boom });
  assert.strictEqual(await engine.run(['pause'], deps), 0, text(out));
  assert.ok(fs.existsSync(pauseFile(w)));
  assert.strictEqual(w.events().filter((e) => e.kind === 'paused').length, 1);
  assert.strictEqual(await engine.run(['resume'], cli(w, { bootId: boom }).deps), 0);
  assert.ok(!fs.existsSync(pauseFile(w)));
});

test('a partial engine pause leaves out what is missing and never prints undefined', () => {
  const base = { by: 'engine', now: false, at: '2026-11-30T10:00:00.000Z' };
  assert.deepStrictEqual(pause.pauseLines({ ...base, reason: 'silence' }, { home: '/h' }), ['paused by the engine since 10:00 · two silences in a row', '    mend the setup, then `engine resume`']);
  assert.deepStrictEqual(pause.pauseLines({ ...base, reason: 'restart' }, { home: '/h' }), ['paused by the engine since 10:00 · two restarts', '    mend the setup, then `engine resume`']);
  assert.strictEqual(pause.pauseText({ ...base, reason: 'silence', step: 'build · implement' }), 'paused by the engine since 10:00 · two silences in a row on build · implement');
  for (const l of pause.pauseLines({ ...base }, {})) assert.ok(!l.includes('undefined'), l);
});

test('already paused with a damaged file says "paused" once', async (t) => {
  const w = world(t);
  fs.writeFileSync(pauseFile(w), 'nope');
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['pause'], deps), 0);
  assert.deepStrictEqual(out, ['already paused: pause.json in the engine\'s folder does not parse; `engine resume` removes it\n']);
});

test('an event that cannot be appended: pause fails closed with the file standing; resume has removed the file', async (t) => {
  const w = world(t);
  fs.mkdirSync(path.join(w.dir, 'events.jsonl')); // appending to a directory fails
  const p = cli(w);
  assert.strictEqual(await engine.run(['pause'], p.deps), 1);
  assert.strictEqual(p.out.length, 1, text(p.out));
  assert.ok(fs.existsSync(pauseFile(w)), 'the pause stands');
  const r = cli(w);
  assert.strictEqual(await engine.run(['resume'], r.deps), 1);
  assert.strictEqual(r.out.length, 1, text(r.out));
  assert.ok(!fs.existsSync(pauseFile(w)), 'the file was removed before the event');
});

// #7 held at Merge's facts step by the engine's own hold (no merge grant): its question offers merge. `boss` is an admin,
// `visitor` may write; post(body, login, extra) adds a comment after the question, as GitHub lists it.
async function heldAtFacts(t) {
  const w = world(t, { granted: false });
  Object.assign(w.permissions, { boss: 'admin', visitor: 'write' });
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'), card: cardText('done') });
  await engine.run(['once', '#7'], cli(w).deps);
  assert.strictEqual(w.cp().held.reason, 'no-merge-grant');
  assert.ok(w.cp().question.offers.includes('merge'));
  const post = (body, login = 'boss', extra = {}) => w.comments.push({ number: 7, id: ++w.commentIds, login, type: 'User', body, ...extra });
  return { w, post };
}

test('answersWaiting reads the held item\'s issue by carry\'s rules: only an admin\'s unedited, usable /answer after the question counts', async (t) => {
  const { w, post } = await heldAtFacts(t);
  const count = () => pause.answersWaiting(w.dir, (repo) => { assert.strictEqual(repo, 'acme/widgets'); return w.github; });
  assert.deepStrictEqual(count(), { items: [], unread: [] }, 'held, no answer');
  post('/answer merge', 'visitor');
  post('/answer merge', 'boss', { createdAt: '2026-12-17T09:00:00Z', updatedAt: '2026-12-17T09:05:00Z' });
  post('/answer frobnicate');
  post('looks good to me');
  assert.deepStrictEqual(count(), { items: [], unread: [] }, 'not an admin, edited, unusable, no answer: none is carried out');
  post('/answer merge');
  assert.deepStrictEqual(count(), { items: ['acme/widgets#7'], unread: [] });
  w.commentReadsDown = true;
  assert.deepStrictEqual(count(), { items: [], unread: [{ item: 'acme/widgets#7', detail: 'comments of acme/widgets#7: exited with 1 gh: Server Error (HTTP 502)' }] }, 'a read that fails is not counted, and never throws');
  w.commentReadsDown = false;
  checkpointModule.writeCheckpoint(w.itemDir, { ...w.cp(), held: null }, () => new Date(w.now));
  assert.deepStrictEqual(count(), { items: [], unread: [] }, 'an item that is not held has no answer waiting');
});

test('answersWaiting counts an admin\'s /answer accept on an Accept question', async (t) => {
  const { w, post } = await heldAtFacts(t);
  const cp = w.cp();
  const atAccept = { ...cp, held: null, last: { station: 'merge', step: 'clean-up', try: 1 }, question: { ...cp.question, offers: ['accept', 'change', 'take-out'] } };
  checkpointModule.writeCheckpoint(w.itemDir, atAccept, () => new Date(w.now));
  const count = () => pause.answersWaiting(w.dir, () => w.github);
  assert.deepStrictEqual(count(), { items: [], unread: [] }, 'asked at Accept, no answer');
  post('/answer accept', 'visitor');
  post('/answer merge');
  assert.deepStrictEqual(count(), { items: [], unread: [] }, 'not an admin, or not an offer of this question: not counted');
  post('/answer accept');
  assert.deepStrictEqual(count(), { items: ['acme/widgets#7'], unread: [] });
});

// ---- Task 2: a paused engine moves nothing ----

const sigOf = (e) => `${e.kind}:${e.station || ''}.${e.step || ''}#${e.try || ''}`;
const PAUSE_LINE = 'paused by you since 10:00';

test('AC3.1: a paused engine carries out nothing: engine once while paused prints the pause line with the answer that waits, exit 0, no gh write, no event, nothing saved', async (t) => {
  const { w, post } = await heldAtFacts(t);
  assert.strictEqual(await engine.run(['pause'], cli(w).deps), 0);
  post('/answer merge');
  const named = () => readText(path.join(w.dir, 'named-items.json'));
  const cpText = () => readText(path.join(w.itemDir, 'checkpoint.json'));
  const before = { events: w.events().length, writes: w.writes.length, git: w.calls.filter((c) => c.file === 'git').length, named: named(), cp: cpText(), comments: w.comments.length };
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0);
  assert.deepStrictEqual(out, [`${PAUSE_LINE} · 1 answer waits · \`engine resume\` to go on\n`]);
  assert.deepStrictEqual(w.writes.slice(before.writes), [], 'no gh write: the answer is read, not carried out');
  assert.strictEqual(w.comments.length, before.comments, 'no reply');
  assert.strictEqual(w.calls.filter((c) => c.file === 'git').length, before.git, 'no git call either: not even the remote is read');
  assert.strictEqual(w.events().length, before.events, 'no event');
  assert.strictEqual(named(), before.named);
  assert.strictEqual(cpText(), before.cp, 'the checkpoint is as the hold left it');
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')));
});

test('a pause typed while the engine runs takes effect at the next step: the running step finishes, nothing new starts, exit 0', async (t) => {
  const w = world(t);
  const typed = [];
  w.queue.push({ act: async ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'); typed.push(await engine.run(['pause'], cli(w).deps).catch((err) => err)); }, card: cardText('done') });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.deepStrictEqual(typed, [0], 'the pause typed meanwhile finished before the step went on');
  assert.strictEqual(out.filter((l) => l === `${PAUSE_LINE} · \`engine resume\` to go on\n`).length, 1, 'the pause line is printed exactly once');
  const seq = w.events().map(sigOf);
  assert.ok(seq.includes('finished:build.implement#1'), seq.join(' '));
  assert.ok(!seq.some((s) => s.includes('build.commit')), seq.join(' '));
  assert.strictEqual(out[out.length - 1], `${PAUSE_LINE} · \`engine resume\` to go on\n`);
  const cp = w.cp();
  assert.deepStrictEqual([cp.last.station, cp.last.step, cp.engine], ['build', 'implement', null]);
  assert.strictEqual(w.testRuns.length, 0);
});

test('a pause found before the next item: the second named item is not taken', async (t) => {
  const w = world(t);
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'), card: cardText('done') });
  const typed = [];
  w.testQueue.push({ act: async () => { typed.push(await engine.run(['pause'], cli(w).deps).catch((err) => err)); } });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7', '#8'], deps), 0, text(out));
  assert.deepStrictEqual(typed, [0]);
  assert.ok(!w.reads.includes('issue 8'), w.reads.join(','));
  assert.deepStrictEqual(readJson(path.join(w.dir, 'named-items.json')).map((e) => [e.number, e.taken]), [[7, true], [8, false]]);
  assert.strictEqual(out[out.length - 1], `${PAUSE_LINE} · \`engine resume\` to go on\n`);
});

// ---- Task 3: engine pause --now stops the running worker ----

const { spawn } = require('node:child_process');
const NOW_LINE = 'paused. The worker on build · implement (#7) was stopped; its tokens are counted and the step starts again on resume.\n';
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// The first worker launch types `engine pause --now` (a second process: pid 4242 is alive), then waits for its abort, as a real worker does.
function pausingLauncher(w, state) {
  return async (o) => {
    if (state.second) return w.launch(o);
    state.second = cli(w, { sleep: settle });
    state.command = engine.run(['pause', '--now'], state.second.deps);
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      o.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    w.queue.unshift({ outcome: 'interrupted', reason: o.signal.reason, tokens: 321 });
    return w.launch(o);
  };
}

test('AC2.1: engine pause --now stops the running worker, uses no try and counts its tokens', { timeout: 60000 }, async (t) => {
  const w = world(t);
  w.alivePids.add(4242);
  const state = {};
  const { deps, out } = cli(w, { launchWorker: pausingLauncher(w, state), pausePollMs: 20 });
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.strictEqual(await state.command, 0);
  assert.deepStrictEqual(state.second.out, [NOW_LINE]);
  const ints = w.events().filter((e) => e.kind === 'interrupted' && e.station === 'build' && e.step === 'implement');
  assert.strictEqual(ints.length, 1, w.events().map(sigOf).join(' '));
  assert.deepStrictEqual([ints[0].try, ints[0].reason, ints[0].worker.tokens.input], [1, 'pause', 321]);
  const cp = w.cp();
  assert.deepStrictEqual(cp.ends, []);
  assert.ok(!('build.implement' in (cp.restarts || {})), JSON.stringify(cp.restarts));
  assert.ok(!(cp.restarts || {}).silences);
  assert.ok(readJson(pauseFile(w)).now);
});

test('AC2.2: after engine resume, engine once starts the step again with both tries', { timeout: 60000 }, async (t) => {
  const w = world(t);
  w.alivePids.add(4242);
  const state = {};
  assert.strictEqual(await engine.run(['once', '#7'], cli(w, { launchWorker: pausingLauncher(w, state), pausePollMs: 20 }).deps), 0);
  await state.command;
  assert.deepStrictEqual(w.cp().ends, [], 'the stopped worker is not a try: no end is recorded before the resume');
  assert.strictEqual(await engine.run(['resume'], cli(w).deps), 0);
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'), card: cardText('done') });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  const seq = w.events().map(sigOf);
  const starts = w.events().filter((e) => e.kind === 'started' && e.step === 'implement');
  assert.deepStrictEqual(starts.map((e) => e.try), [1, 1], seq.join(' '));
  assert.ok(seq.includes('finished:build.implement#1'), seq.join(' '));
  assert.strictEqual(w.cp().reviewed, true, seq.join(' ')); // since #6385 a passed Test goes on into Review
});

test('pause --now between steps does not wait: no worker was running', async (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.dir, 'lock'), JSON.stringify({ pid: 777, bootId: 'boot-A', since: '2026-11-30T09:30:00.000Z', nonce: 'n' }));
  w.alivePids.add(777);
  const { deps, out, state } = cli(w);
  assert.strictEqual(await engine.run(['pause', '--now'], deps), 0);
  assert.deepStrictEqual(out, ['paused. No worker was running; nothing new starts. Survives a restart and a login.\n']);
  assert.deepStrictEqual(state.slept, []);
});

test('pause --now with no engine running says nothing was stopped', async (t) => {
  const w = world(t);
  const { deps, out, state } = cli(w);
  assert.strictEqual(await engine.run(['pause', '--now'], deps), 0);
  assert.deepStrictEqual(out, ['paused. No engine is running on this machine, so no worker was stopped; nothing starts until `engine resume`.\n']);
  assert.deepStrictEqual(state.slept, []);
});

test('pause --now over the maintainer\'s plain pause sets now: true on it, writes no second event, and says what it did', async (t) => {
  const w = world(t);
  await engine.run(['pause'], cli(w).deps);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['pause', '--now'], deps), 0);
  assert.deepStrictEqual(readJson(pauseFile(w)), { by: 'maintainer', now: true, at: '2026-11-30T10:00:00.000Z' });
  assert.strictEqual(w.events().filter((e) => e.kind === 'paused').length, 1);
  assert.strictEqual(out.length, 1);
  assert.ok(out[0].startsWith('paused. No engine is running'), out[0]);
  const again = cli(w);
  assert.strictEqual(await engine.run(['pause', '--now'], again.deps), 0);
  assert.deepStrictEqual(again.out, ['already paused: paused by you since 10:00\n']);
});

test('pause --now never sets now on the engine\'s own pause', async (t) => {
  const w = world(t);
  pause.createPause(w.dir, ENGINE_PAUSE);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['pause', '--now'], deps), 0);
  assert.deepStrictEqual(readJson(pauseFile(w)), ENGINE_PAUSE);
  assert.ok(out[0].startsWith('already paused: paused by the engine'), out[0]);
});

test('the bound reached: the worker was told to stop and has not yet', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  w.alivePids.add(4242);
  let slept = 0;
  const { deps, out } = cli(w, { sleep: async () => { slept++; } });
  assert.strictEqual(await engine.run(['pause', '--now'], deps), 0);
  assert.strictEqual(slept, Math.ceil(pause.PAUSE_NOW_WAIT_MS / pause.PAUSE_NOW_STEP_MS), 'bounded by a count of sleeps, not by the clock');
  assert.deepStrictEqual(out, ['paused. The worker on build · implement (#7) was told to stop and has not yet; `engine status` shows when it has.\n']);
});

test('the engine dies during the wait: the line says it is no longer running instead of claiming the tokens are counted', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  w.alivePids.add(4242);
  const { deps, out } = cli(w, { sleep: async () => { w.alivePids.delete(4242); } });
  assert.strictEqual(await engine.run(['pause', '--now'], deps), 0);
  assert.strictEqual(out.length, 1, text(out));
  assert.ok(out[0].includes('The engine is no longer running'), out[0]);
  assert.ok(out[0].includes('build · implement (#7)') && out[0].includes('starts again'), out[0]);
  assert.ok(!out[0].includes('tokens are counted'), out[0]);
});

test('pause --now over a plain pause that `resume` removed in between writes no pause back', async (t) => {
  const w = world(t);
  await engine.run(['pause'], cli(w).deps);
  const files = require(path.join(BIN, 'lib', 'engine', 'files'));
  const real = files.readText;
  let reads = 0;
  files.readText = (p) => { const text = real(p); if (String(p).endsWith('pause.json') && ++reads === 1) fs.unlinkSync(p); return text; };
  const { deps, out } = cli(w);
  try { assert.strictEqual(await engine.run(['pause', '--now'], deps), 0); } finally { files.readText = real; }
  assert.ok(!fs.existsSync(pauseFile(w)), 'the pause that resume removed is not brought back');
  assert.deepStrictEqual(out, ['not paused any more: `engine resume` was typed meanwhile; nothing was changed\n']);
});

test('pause whose file a resume removes before the event is written writes no paused event and says so', async (t) => {
  const w = world(t);
  const real = fs.linkSync;
  fs.linkSync = (from, to) => { real(from, to); if (String(to).endsWith('pause.json')) fs.unlinkSync(to); }; // a `resume` in the gap after the file is made
  const { deps, out } = cli(w);
  try { assert.strictEqual(await engine.run(['pause'], deps), 0); } finally { fs.linkSync = real; }
  assert.deepStrictEqual(w.events(), [], 'no paused event for a pause that is gone');
  assert.ok(!fs.existsSync(pauseFile(w)));
  assert.strictEqual(out.length, 1, text(out));
  assert.ok(out[0].includes('resumed again before it was written down'), out[0]);
});

test('pauseText names the item when the step is unknown and never prints (#?)', () => {
  const base = { by: 'engine', now: false, at: '2026-11-30T10:00:00.000Z', reason: 'silence' };
  assert.strictEqual(pause.pauseText({ ...base, item: 'acme/widgets#7' }), 'paused by the engine since 10:00 · two silences in a row (#7)');
  assert.strictEqual(pause.pauseText({ ...base, reason: 'restart', item: 'acme/widgets#7' }), 'paused by the engine since 10:00 · two restarts (#7)');
  assert.strictEqual(pause.pauseText({ ...base, item: 'acme/widgets' }), 'paused by the engine since 10:00 · two silences in a row (acme/widgets)');
  assert.strictEqual(pause.pauseText({ ...base, item: 'acme/widgets', step: 'build · implement' }), 'paused by the engine since 10:00 · two silences in a row on build · implement (acme/widgets)');
  for (const p of [{ ...base, item: 'x' }, { ...base, item: 'a/b', step: 's' }, { ...base, item: 7 }, base]) assert.ok(!pause.pauseText(p).includes('#?'), pause.pauseText(p));
});

test('a real engine child is stopped by pause --now typed in another process', { timeout: 60000, skip: process.platform === 'win32' ? 'the engine\'s signals are POSIX ones' : false }, async (t) => {
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-pause-'));
  const env = { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1', ENGINE_TEST_KEEP: path.join(tmp, 'kept.json') };
  // registered before the handshake, and one hook so the keep file is read before its folder goes: the child's world folder is
  // named in the keep file it writes first, and removed at the end whether or not the handshake came
  t.after(() => {
    try { fs.rmSync(JSON.parse(fs.readFileSync(env.ENGINE_TEST_KEEP, 'utf8')).root, { recursive: true, force: true }); } catch { /* the child never wrote it */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const child = spawn(process.execPath, [path.join(__dirname, 'engine-pause-child.js')], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, killSignal: 'SIGKILL', windowsHide: true });
  let outText = '';
  let errText = '';
  child.stderr.on('data', (d) => { errText += d; });
  const exited = new Promise((resolve, reject) => { child.on('error', reject); child.on('close', (code) => resolve(code)); });
  const typed = new Promise((resolve) => {
    let sent = false;
    child.stdout.on('data', async (d) => {
      outText += d;
      if (sent || !outText.includes('ready\n')) return;
      sent = true;
      const kept = JSON.parse(fs.readFileSync(env.ENGINE_TEST_KEEP, 'utf8'));
      const lines = [];
      const code = await engine.run(['pause', '--now'], {
        stdout: (l) => lines.push(l), env: { PATH: process.env.PATH, HOME: kept.root, CLAUDE_TWEAKS_ENGINE_DIR: kept.dir },
        bootId: 'boot-A', alive: engine.realDeps.alive, sleep: engine.realDeps.sleep, now: () => new Date(),
      });
      resolve({ code, lines });
    });
  });
  // a child that ends before it said `ready` fails the test with what it printed, instead of waiting for a command nobody types
  const early = exited.then((code) => {
    if (outText.includes('ready\n')) return new Promise(() => {}); // it was ready: the command typed at it settles `typed`
    throw new Error(`the engine child ended (${code}) before it was ready: ${outText} ${errText}`);
  });
  const [status, command] = await Promise.all([exited, Promise.race([typed, early])]);
  assert.deepStrictEqual([status, command.code, command.lines], [0, 0, [NOW_LINE]], errText);
  const result = JSON.parse(outText.trim().split('\n').pop());
  assert.deepStrictEqual([result.code, result.lock], [0, false]);
  assert.strictEqual(result.events.filter((e) => e.kind === 'interrupted' && e.reason === 'pause').length, 1, JSON.stringify(result.events));
});

// ---- Task 4: a removed grant stops the item ----

const { lstatType } = require(path.join(BIN, 'lib', 'path-guard'));
const claimLib = require(path.join(BIN, 'lib', 'engine', 'claim'));
const lockLib = require(path.join(BIN, 'lib', 'engine', 'lock'));
const { claimPayload } = require(path.join(BIN, 'lib', 'issues', 'claims'));
const { LABELS } = require(path.join(BIN, 'lib', 'issues', 'record-vocabulary'));
const { SLUG } = require('./engine-world');
const CLAIM_BLOB = 'claims/issue-7.json';
const STOP_LINE = '#7 stopped: its auto:build grant was removed; nothing was merged\n';
const REMOTE = { code: 0, signal: null, stdout: 'https://github.com/acme/widgets.git\n', stderr: '', error: null };
const closing = (middle) => ['The engine has stopped this item: its `auto:build` grant was removed. Nothing was merged.', ...middle, 'If it is admitted again, it starts on a fresh branch from main.'].join('\n');
const NOT_PUSHED = closing(['No commit of it was pushed.']);
const ungrant = (w) => { const i = w.issues.get(7); i.labels = i.labels.filter((l) => l !== LABELS.AUTO_BUILD); };
const stops = (w) => w.events().filter((e) => e.kind === 'stopped');
const closings = (w) => w.comments.filter((c) => c.number === 7 && c.body.startsWith('The engine has stopped this item'));
const blob = (w) => JSON.parse(w.blobs.get(CLAIM_BLOB).content);
const edit = (workDir) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n');
const doneBuild = (act = ({ workDir }) => edit(workDir)) => ({ act, card: cardText('done') });
const ungrantingBuild = (w, then = () => {}) => doneBuild(({ workDir }) => { edit(workDir); ungrant(w); then(); });
// The CLI's exec over `fn`: the origin remote answered as cliDeps does, every other call to `fn`.
const execOver = (fn) => (file, args, o) => (file === 'git' && args[0] === 'remote' ? REMOTE : fn(file, args, o));
// The world's own exec wrapped, and its GitHub built again over it: the engine's `gh` calls go through w.github, not deps.exec.
function wrapExec(w, fn) {
  const base = w.exec;
  w.exec = (file, args, o) => fn(base, file, args, o);
  w.github = w.makeGithub();
}

test('AC8.1: removing auto:build stops the item at the next step with a stopped event and the end-without-merge leavings', async (t) => {
  const w = world(t);
  w.queue.push(ungrantingBuild(w));
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  const s = stops(w);
  assert.strictEqual(s.length, 1, w.events().map(sigOf).join(' '));
  assert.deepStrictEqual([s[0].station, s[0].step, s[0].reason, s[0].repo, s[0].item], ['build', 'implement', 'grant-removed', SLUG, 7]);
  assert.ok(!w.events().some((e) => e.step === 'commit'), w.events().map(sigOf).join(' '));
  assert.strictEqual(w.launchCount, 1);
  assert.deepStrictEqual(closings(w).map((c) => c.body), [NOT_PUSHED]);
  assert.strictEqual(blob(w).released, true);
  assert.ok(w.labels.some((l) => l.method === 'DELETE' && l.number === 7 && l.label === claimLib.IN_PROGRESS_LABEL), JSON.stringify(w.labels));
  assert.strictEqual(lstatType(w.itemDir).type, 'missing');
  assert.ok(out.includes(STOP_LINE), text(out));
});

test('AC8.1: a grant removed after the push keeps the branch at its commit in the closing comment', async (t) => {
  const w = world(t);
  w.queue.push(doneBuild());
  const exec = execOver((file, args, o) => { const r = w.exec(file, args, o); if (file === 'git' && args.includes('push')) ungrant(w); return r; });
  const { deps, out } = cli(w, { exec });
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  const commit = w.remoteBranch('item/7-1');
  assert.ok(commit, 'the branch was pushed');
  assert.deepStrictEqual(closings(w).map((c) => c.body), [closing([`Its branch \`item/7-1\` is kept, at ${commit.slice(0, 7)}.`])]);
  assert.strictEqual(w.testRuns.length, 0);
  assert.deepStrictEqual(stops(w).map((e) => `${e.station}.${e.step}`), ['build.commit']);
});

test('AC8.1: named again after the stop, the item is refused not-granted', async (t) => {
  const w = world(t);
  w.queue.push(ungrantingBuild(w));
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 0);
  const writes = w.claimWrites;
  const { deps, out } = cli(w, { pid: 5151 });
  assert.strictEqual(await engine.run(['once', '#7'], deps), 1, text(out));
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused').map((e) => e.reason), ['not-granted']);
  assert.strictEqual(w.claimWrites, writes, 'no claim write');
  assert.strictEqual(stops(w).length, 1);
});

test('endWithoutMerge closes the pull request when the checkpoint has one', async (t) => {
  const end = require(path.join(BIN, 'lib', 'engine', 'end'));
  const w = world(t);
  await killMidBuild(w);
  checkpointModule.writeCheckpoint(w.itemDir, { ...w.cp(), pr: 51 }, () => new Date(w.now));
  const calls = [];
  const answer = (stdout, status = null) => ({ stdout, failure: null, status });
  const github = {
    gitEnv: () => ({ PATH: process.env.PATH, HOME: w.home }), // the end keeps the unpushed work of the working copy through git (#6898)
    scrub: (s) => String(s),
    api: (args, call) => {
      calls.push(args);
      const p = args.find((a) => a.startsWith('repos/'));
      if (p === 'repos/acme/widgets/issues/7/comments' || p === 'repos/acme/widgets/pulls/51') return answer('{}');
      if (/^repos\/acme\/widgets\/contents\/claims\/issue-7\.json/.test(p)) return answer(null, 404);
      if (p === 'repos/acme/widgets/issues/7/labels/bot%3Ain-progress') return answer('');
      throw new Error(`unexpected ${args.join(' ')}`);
    },
  };
  const lines = [];
  const r = end.endWithoutMerge({ github, slug: SLUG, number: 7, dir: w.dir, itemDir: w.itemDir, account: 'primary', now: () => new Date(w.now), host: 'machine-a', machine: 'm-id', reason: 'grant-removed', why: end.WHY['grant-removed'], print: (l) => lines.push(l) });
  assert.deepStrictEqual([r.end, r.reason], ['stopped', 'grant-removed']);
  assert.deepStrictEqual(calls.find((a) => a.includes('repos/acme/widgets/pulls/51')), ['--method', 'PATCH', 'repos/acme/widgets/pulls/51', '-f', 'state=closed']);
  const comment = calls.find((a) => a.includes('repos/acme/widgets/issues/7/comments'));
  assert.ok(comment[comment.length - 1].endsWith('Pull request #51 is closed.\nIf it is admitted again, it starts on a fresh branch from main.'), comment.join(' '));
  assert.strictEqual(lstatType(w.itemDir).type, 'missing');
});

test('a stop whose claim release fails keeps the folder; the next run finishes it without a second event or a second closing comment', async (t) => {
  const w = world(t);
  let armed = false;
  w.queue.push(ungrantingBuild(w, () => { armed = true; }));
  let thrown = 0;
  wrapExec(w, (base, file, args, o) => {
    if (armed && file === 'gh' && args.some((a) => /contents\/claims\/issue-7\.json/.test(a))) { armed = false; thrown++; throw new Error('killed here'); }
    return base(file, args, o);
  });
  await engine.run(['once', '#7'], cli(w).deps);
  assert.strictEqual(thrown, 1);
  assert.strictEqual(stops(w).length, 1);
  assert.notStrictEqual(lstatType(w.itemDir).type, 'missing', 'the end was cut short before the folder went');
  const { deps, out } = cli(w, { pid: 5151 });
  assert.strictEqual(await engine.run(['once'], deps), 0, text(out));
  assert.strictEqual(stops(w).length, 1, w.events().map(sigOf).join(' '));
  assert.deepStrictEqual(closings(w).map((c) => c.body), [NOT_PUSHED]);
  assert.strictEqual(blob(w).released, true);
  assert.strictEqual(lstatType(w.itemDir).type, 'missing');
});

// Crash point 15 of the enumeration: the comment's post throws after `commented: true` is on disk.
test('a closing comment whose post throws is posted by the next run, once', async (t) => {
  const w = world(t);
  let armed = false;
  w.queue.push(ungrantingBuild(w, () => { armed = true; }));
  wrapExec(w, (base, file, args, o) => {
    if (armed && file === 'gh' && args.some((a) => /\/issues\/7\/comments$/.test(a))) { armed = false; throw new Error('killed here'); }
    return base(file, args, o);
  });
  await engine.run(['once', '#7'], cli(w).deps);
  assert.deepStrictEqual(closings(w), []);
  assert.strictEqual(w.cp().ending.commented, false);
  const { deps, out } = cli(w, { pid: 5151 });
  assert.strictEqual(await engine.run(['once'], deps), 0, text(out));
  assert.strictEqual(stops(w).length, 1);
  assert.deepStrictEqual(closings(w).map((c) => c.body), [NOT_PUSHED]);
  assert.strictEqual(lstatType(w.itemDir).type, 'missing');
});

// The retry of a closing comment that did not post: the issue was granted and claimed again in between.
test('a closing comment that did not post is not posted once the issue is claimed again: the end finishes without a stale comment or a release', async (t) => {
  const w = world(t);
  w.queue.push(ungrantingBuild(w));
  let failed = 0;
  wrapExec(w, (base, file, args, o) => {
    if (file === 'gh' && args.some((a) => a.startsWith('body=The engine has stopped this item')) && failed++ === 0) return { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' };
    return base(file, args, o);
  });
  await engine.run(['once', '#7'], cli(w).deps);
  assert.strictEqual(w.cp().ending.commented, false);
  assert.strictEqual(blob(w).released, true);
  w.tick(3600000);
  const fresh = claimLib.mintRunId(7, w.now);
  const claimed = claimLib.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: fresh, now: () => new Date(w.now), host: 'machine-a', machine: lockLib.machineId(w.dir) });
  assert.ok(claimed.ok, JSON.stringify(claimed));
  const { deps, out } = cli(w, { pid: 5151 });
  assert.strictEqual(await engine.run(['once'], deps), 0, text(out));
  assert.deepStrictEqual(closings(w), [], 'no stale "stopped" comment on an issue that is active again');
  assert.strictEqual(lstatType(w.itemDir).type, 'missing', 'the end finished its removal');
  assert.strictEqual(blob(w).runId, fresh, 'the new claim was not released');
  assert.notStrictEqual(blob(w).released, true);
  assert.strictEqual(stops(w).length, 1);
});

// Nothing claimed the issue again: the claim blob was only deleted, so the closing comment is still true and is posted.
test('a closing comment that did not post is posted once when the claim blob was deleted and nothing claimed the issue again', async (t) => {
  const w = world(t);
  w.queue.push(ungrantingBuild(w));
  let failed = 0;
  wrapExec(w, (base, file, args, o) => {
    if (file === 'gh' && args.some((a) => a.startsWith('body=The engine has stopped this item')) && failed++ === 0) return { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' };
    return base(file, args, o);
  });
  await engine.run(['once', '#7'], cli(w).deps);
  assert.strictEqual(typeof w.cp().ending.claimRunId, 'string', 'the claim\'s run id was recorded with the failed post');
  assert.ok(w.blobs.delete(CLAIM_BLOB), 'the blob was there');
  const { deps, out } = cli(w, { pid: 5151 });
  assert.strictEqual(await engine.run(['once'], deps), 0, text(out));
  assert.deepStrictEqual(closings(w).map((c) => c.body), [NOT_PUSHED]);
  assert.strictEqual(lstatType(w.itemDir).type, 'missing');
  assert.strictEqual(stops(w).length, 1);
});

// A post that answers with a failure (not a throw): the claim is released, but the folder and its checkpoint stay for the retry.
test('a closing comment whose post fails (HTTP 502) keeps the folder; the next run posts it once and removes the folder', async (t) => {
  const w = world(t);
  w.queue.push(ungrantingBuild(w));
  let failed = 0;
  wrapExec(w, (base, file, args, o) => {
    if (file === 'gh' && args.some((a) => a.startsWith('body=The engine has stopped this item')) && failed++ === 0) return { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' };
    return base(file, args, o);
  });
  const first = cli(w);
  await engine.run(['once', '#7'], first.deps);
  assert.strictEqual(failed, 1);
  assert.deepStrictEqual(closings(w), []);
  assert.notStrictEqual(lstatType(w.itemDir).type, 'missing', 'the checkpoint that lets the next run retry is kept');
  assert.strictEqual(w.cp().ending.commented, false);
  assert.ok(first.out.some((l) => l.includes('the closing comment could not be posted') && l.includes('the next run tries again')), text(first.out));
  const { deps, out } = cli(w, { pid: 5151 });
  assert.strictEqual(await engine.run(['once'], deps), 0, text(out));
  assert.strictEqual(stops(w).length, 1, w.events().map(sigOf).join(' '));
  assert.deepStrictEqual(closings(w).map((c) => c.body), [NOT_PUSHED]);
  assert.strictEqual(blob(w).released, true);
  assert.strictEqual(lstatType(w.itemDir).type, 'missing');
});

test('a label read that fails stops nothing: the run ends with GitHub could not be read and no stopped event', async (t) => {
  const w = world(t);
  w.queue.push(doneBuild());
  let failedReads = 0;
  let eventReads = 0;
  wrapExec(w, (base, file, args, o) => {
    // the first events read is admit's (the grant and the set-aside label share it), the second the grant check before the first step
    if (file === 'gh' && args.some((a) => /\/issues\/7\/events$/.test(a)) && ++eventReads === 2) { failedReads++; return { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' }; }
    return base(file, args, o);
  });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 1, text(out));
  assert.ok(text(out).includes('GitHub could not be read'), text(out));
  assert.ok(text(out).includes('nothing was changed'), text(out));
  assert.strictEqual(failedReads, 1);
  assert.strictEqual(w.launchCount, 0, 'the read before the first step failed: nothing went on');
  assert.deepStrictEqual(stops(w), []);
  assert.deepStrictEqual(closings(w), []);
  assert.strictEqual(lstatType(w.itemDir).type, 'directory');
});

function ownClaim(w, machine) {
  const now = w.now - 3600000;
  const content = claimPayload({ issueNumber: 7, runId: claimLib.mintRunId(7, now), ttlHours: claimLib.ENGINE_CLAIM_TTL_HOURS, host: 'machine-a', machine, owner: 'acme', repo: 'widgets', now }).fileContent;
  w.blobs.set(CLAIM_BLOB, { content, sha: 'b'.repeat(40) });
}

test('a claim with no checkpoint whose grant was removed is ended when it is named: one stopped event, one comment, claim released', async (t) => {
  const w = world(t);
  ownClaim(w, lockLib.machineId(w.dir));
  ungrant(w);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  const s = stops(w);
  assert.strictEqual(s.length, 1, w.events().map(sigOf).join(' '));
  assert.deepStrictEqual([s[0].repo, s[0].item, s[0].reason, 'station' in s[0], 'step' in s[0]], [SLUG, 7, 'grant-removed', false, false]);
  assert.deepStrictEqual(closings(w).map((c) => c.body), [closing(['No checkpoint of it was on this machine, so no branch is named.'])]);
  assert.strictEqual(blob(w).released, true);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused'), []);
  assert.ok(out.includes(STOP_LINE), text(out));
  assert.strictEqual(blob(w).runId, claimLib.mintRunId(7, w.now - 3600000), 'the tombstone carries the claim\'s own run id, not a new one');
});

test('a claim with no checkpoint whose grant was removed together with ready is ended too, not refused not-ready', async (t) => {
  const w = world(t);
  ownClaim(w, lockLib.machineId(w.dir));
  ungrant(w);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.READY);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.strictEqual(stops(w).length, 1, w.events().map(sigOf).join(' '));
  assert.deepStrictEqual(closings(w).map((c) => c.body), [closing(['No checkpoint of it was on this machine, so no branch is named.'])]);
  assert.strictEqual(blob(w).released, true);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused'), []);
});

const HTTP_502 = { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' };

test('a claim with no checkpoint whose closing comment does not post keeps the claim; the next naming ends it once', async (t) => {
  const w = world(t);
  ownClaim(w, lockLib.machineId(w.dir));
  ungrant(w);
  let failed = 0;
  wrapExec(w, (base, file, args, o) => (file === 'gh' && args.some((a) => a.startsWith('body=The engine has stopped this item')) && failed++ === 0 ? HTTP_502 : base(file, args, o)));
  const before = w.blobs.get(CLAIM_BLOB).content;
  const first = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], first.deps), 0, text(first.out));
  assert.ok(first.out.some((l) => l.includes('the closing comment could not be posted') && l.includes('the claim is kept, so the next `engine once #7` ends it again')), text(first.out));
  assert.ok(!text(first.out).includes('the claim was released'), text(first.out));
  assert.strictEqual(w.blobs.get(CLAIM_BLOB).content, before, 'the claim was not released');
  assert.deepStrictEqual(closings(w), []);
  const second = cli(w, { pid: 5151 });
  assert.strictEqual(await engine.run(['once', '#7'], second.deps), 0, text(second.out));
  assert.strictEqual(stops(w).length, 1, 'the stopped event is not written twice');
  assert.deepStrictEqual(closings(w).map((c) => c.body), [closing(['No checkpoint of it was on this machine, so no branch is named.'])]);
  assert.strictEqual(blob(w).released, true);
});

test('a claim with no checkpoint whose release fails says the claim is still held', async (t) => {
  const w = world(t);
  ownClaim(w, lockLib.machineId(w.dir));
  ungrant(w);
  wrapExec(w, (base, file, args, o) => (file === 'gh' && args.includes('PUT') && args.some((a) => /contents\/claims\/issue-7\.json/.test(a)) ? HTTP_502 : base(file, args, o)));
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.ok(out.includes('#7 the claim is still held; the next run releases it\n'), text(out));
  assert.notStrictEqual(blob(w).released, true);
  assert.strictEqual(closings(w).length, 1);
});

test('a ready-less issue that still has its grant keeps its not-ready refusal and its claim', async (t) => {
  const w = world(t);
  ownClaim(w, lockLib.machineId(w.dir));
  const before = w.blobs.get(CLAIM_BLOB).content;
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.READY);
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 1);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused').map((e) => e.reason), ['not-ready']);
  assert.deepStrictEqual(stops(w), []);
  assert.strictEqual(w.blobs.get(CLAIM_BLOB).content, before);
});

test('a failed grant read on a not-ready refusal of an own claim keeps the refusal as it was; with no own claim the labels are not read', async (t) => {
  const w = world(t);
  ownClaim(w, lockLib.machineId(w.dir));
  ungrant(w);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.READY);
  let reads = 0;
  wrapExec(w, (base, file, args, o) => {
    if (file === 'gh' && args.some((a) => /\/issues\/7\/events$/.test(a))) { reads++; return { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' }; }
    return base(file, args, o);
  });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 1, text(out));
  assert.strictEqual(reads, 1);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused').map((e) => e.reason), ['not-ready']);
  assert.deepStrictEqual(stops(w), []);
  assert.ok(!text(out).includes('GitHub could not be read'), text(out));
  // no claim of this machine: the cheap check fails first and no label read is made
  const w2 = world(t);
  w2.issues.get(7).labels = w2.issues.get(7).labels.filter((l) => l !== LABELS.READY);
  let reads2 = 0;
  wrapExec(w2, (base, file, args, o) => { if (file === 'gh' && args.some((a) => /\/issues\/7\/events$/.test(a))) reads2++; return base(file, args, o); });
  assert.strictEqual(await engine.run(['once', '#7'], cli(w2).deps), 1);
  assert.strictEqual(reads2, 0);
});

test('a stop with a checkpoint releases the claim under the run id the claim was written with', async (t) => {
  const w = world(t);
  w.queue.push(ungrantingBuild(w, () => w.tick(7200000)));
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 0);
  assert.strictEqual(blob(w).released, true);
  assert.strictEqual(blob(w).runId, claimLib.mintRunId(7, Date.parse('2026-11-30T10:00:00.000Z')));
});

test('a claim of another machine whose grant was removed is refused claimed (a foreign claim is read first) and left alone', async (t) => {
  const w = world(t);
  ownClaim(w, '99999999-2222-4333-8444-555555555555');
  const before = w.blobs.get(CLAIM_BLOB).content;
  ungrant(w);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 1, text(out));
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused').map((e) => e.reason), ['claimed']);
  assert.deepStrictEqual(stops(w), []);
  assert.deepStrictEqual(closings(w), []);
  assert.strictEqual(w.blobs.get(CLAIM_BLOB).content, before);
});

// ---- Task 5: the engine pauses itself on a fault of the setup ----

const { goodIssue } = require('./engine-world');
const otherItem = (w) => w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
const quiet = { outcome: 'interrupted', reason: 'silence', card: null };
const OUTPUT_LINE = 'The two workers\' output is on the machine, under the engine\'s folder for this item.';
const selfComment = (middle, lines) => [`The engine has paused itself on its machine: ${middle} of this item.`, ...lines].join('\n');
const TAIL = 'This is a fault of the setup, not of the item; nothing is held and no answer is needed here.';
const END = 'Nothing moves, in any repository, until `engine resume` is typed there.';
const SILENCE_COMMENT = selfComment('two workers in a row went silent on build · implement', [TAIL, OUTPUT_LINE, END]);
const RESTART_COMMENT = selfComment('two restarts of the engine came in the middle of build · implement', [TAIL, END]);
const selfComments = (w) => w.comments.filter((c) => c.number === 7 && c.body.startsWith('The engine has paused itself'));
const failFirstComment = (w) => {
  let failed = 0;
  wrapExec(w, (base, file, args, o) => {
    if (file === 'gh' && args.some((a) => a.startsWith('body=The engine has paused itself')) && failed++ === 0) return { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' };
    return base(file, args, o);
  });
};
const selfFault = { reason: 'silences', item: 'acme/widgets#7', step: 'build · implement', outputs: '/x', text: 'x' };
const callSelfPause = (w) => pause.selfPause({ dir: w.dir, fault: selfFault, github: w.github, now: () => new Date(w.now), account: 'primary' });

test('AC4.1: two silences in a row pause the machine and post the storyboard 13 comment once, on the faulted issue', async (t) => {
  const w = world(t);
  otherItem(w);
  w.queue.push(quiet, quiet);
  const a = cli(w);
  assert.strictEqual(await engine.run(['once', '#7', '#8'], a.deps), 1);
  assert.strictEqual(a.out.filter((l) => /#7: two silences in a row/.test(l)).length, 1);
  assert.strictEqual(a.out.filter((l) => /^paused by the engine since/.test(l)).length, 1, 'the faulting terminal says the machine is paused');
  const at = a.out.findIndex((l) => /^paused by the engine since/.test(l));
  assert.ok(/^ {4}the two workers' output: .*workers.* · mend the setup, then `engine resume`\n$/.test(a.out[at + 1]), `the workers' output path and the way on follow: ${a.out.slice(at).join('|')}`);
  assert.deepStrictEqual(w.comments.filter((c) => c.body.startsWith('The engine')).map((c) => [c.number, c.body]), [[7, SILENCE_COMMENT]]);
  const p = readJson(pauseFile(w));
  assert.deepStrictEqual([p.by, p.reason, p.item, p.step, p.commented], ['engine', 'silence', 'acme/widgets#7', 'build · implement', true]);
  const paused = w.events().filter((e) => e.kind === 'paused');
  assert.strictEqual(paused.length, 1);
  assert.deepStrictEqual([paused[0].by, paused[0].reason, paused[0].text], ['engine', 'silence', 'paused by the engine since 10:00 · two silences in a row on build · implement (#7)']);
  const b = cli(w);
  assert.strictEqual(await engine.run(['once', '#8'], b.deps), 0);
  assert.ok(b.out.join('').includes('paused by the engine since 10:00 · two silences in a row on build · implement (#7)'), text(b.out));
  assert.ok(b.out.some((l) => l.includes('mend the setup, then `engine resume`')), `a paused start prints every line: ${text(b.out)}`);
  assert.ok(!w.reads.includes('issue 8'));
  assert.strictEqual(selfComments(w).length, 1, 'no second comment');
  assert.deepStrictEqual(callSelfPause(w), []);
  assert.strictEqual(selfComments(w).length, 1);
  assert.strictEqual(w.events().filter((e) => e.kind === 'paused').length, 1);
});

test('AC4.1: a second restart in the same step pauses the machine; its comment names the restarts and leaves out the workers\' output line', async (t) => {
  const w = world(t);
  otherItem(w);
  for (const pid of [4242, 5252]) {
    w.pid = pid;
    const hung = new Promise((resolve) => { w.queue.push({ hang: true, onHang: resolve, card: null }); });
    engine.run(['once', '#7', '#8'], cli(w).deps); // killed
    await hung;
  }
  w.pid = 6363;
  assert.strictEqual(await engine.run(['once'], cli(w).deps), 1);
  assert.deepStrictEqual(w.comments.filter((c) => c.body.startsWith('The engine')).map((x) => [x.number, x.body]), [[7, RESTART_COMMENT]]);
  const p = readJson(pauseFile(w));
  assert.deepStrictEqual([p.by, p.reason, p.commented], ['engine', 'restart', true]);
});

test('AC4.1: a comment that cannot be posted is said, the pause stands, and the next engine start posts it — exactly once overall', async (t) => {
  const w = world(t);
  otherItem(w);
  failFirstComment(w);
  w.queue.push(quiet, quiet);
  const a = cli(w);
  assert.strictEqual(await engine.run(['once', '#7', '#8'], a.deps), 1);
  assert.ok(a.out.some((l) => l.startsWith('the engine could not post its pause on #7 (') && l.includes('`engine status` shows the pause')), text(a.out));
  assert.strictEqual(selfComments(w).length, 0);
  assert.strictEqual(readJson(pauseFile(w)).commented, false);
  const b = cli(w);
  assert.strictEqual(await engine.run(['once'], b.deps), 0);
  assert.deepStrictEqual(selfComments(w).map((c) => c.body), [SILENCE_COMMENT]);
  assert.strictEqual(readJson(pauseFile(w)).commented, true);
  assert.ok(b.out.join('').includes('paused by the engine since'), text(b.out));
  assert.strictEqual(await engine.run(['once'], cli(w).deps), 0);
  assert.strictEqual(selfComments(w).length, 1, 'a second paused start posts nothing more');
});

test('a self-pause over the maintainer\'s pause writes no file and no event, and still posts the comment once', async (t) => {
  const w = world(t);
  await engine.run(['pause'], cli(w).deps);
  const before = fs.readFileSync(pauseFile(w), 'utf8');
  assert.deepStrictEqual(callSelfPause(w), []);
  assert.strictEqual(fs.readFileSync(pauseFile(w), 'utf8'), before);
  assert.strictEqual(w.events().filter((e) => e.kind === 'paused').length, 1);
  assert.strictEqual(selfComments(w).length, 1);
});

test('engine resume after a self-pause lets engine once go on from the checkpoint', async (t) => {
  const w = world(t);
  otherItem(w);
  w.queue.push(quiet, quiet);
  assert.strictEqual(await engine.run(['once', '#7', '#8'], cli(w).deps), 1);
  assert.strictEqual(await engine.run(['resume'], cli(w).deps), 0);
  assert.ok(!fs.existsSync(pauseFile(w)));
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'), card: cardText('done') });
  const c = cli(w);
  assert.strictEqual(await engine.run(['once'], c.deps), 0, text(c.out));
  assert.ok(w.events().some((e) => e.step === 'commit'), w.events().map((e) => e.kind).join(' '));
});

// ---- Task 5 fix round: the retry's host, and its failure lines ----

const gheOver = (w, hosts, extra = {}) => cli(w, {
  env: { PATH: process.env.PATH, HOME: w.home, CLAUDE_TWEAKS_ENGINE_DIR: w.dir, GH_HOST: 'ghe.test' },
  exec: (file, args, o) => (file === 'git' && args[0] === 'remote' ? { code: 0, signal: null, stdout: 'https://ghe.test/acme/widgets.git\n', stderr: '', error: null } : w.exec(file, args, o)),
  createGithub: ({ host }) => { hosts.push(host); return w.github; },
  ...extra,
});

test('AC4.1: an item on another host: the pause records the host, and the retry posts on that host, exactly once', async (t) => {
  const w = world(t);
  failFirstComment(w);
  w.queue.push(quiet, quiet);
  const first = [];
  assert.strictEqual(await engine.run(['once', '#7'], gheOver(w, first).deps), 1);
  assert.strictEqual(readJson(pauseFile(w)).host, 'ghe.test');
  assert.strictEqual(readJson(pauseFile(w)).commented, false);
  const second = [];
  const b = gheOver(w, second);
  assert.strictEqual(await engine.run(['once'], b.deps), 0);
  assert.deepStrictEqual(second, ['ghe.test']);
  assert.strictEqual(selfComments(w).length, 1);
  assert.strictEqual(await engine.run(['once'], gheOver(w, []).deps), 0);
  assert.strictEqual(selfComments(w).length, 1);
});

test('a createGithub that throws at the retry says it on #N, exits 0 and leaves the pause as it was', async (t) => {
  const w = world(t);
  failFirstComment(w);
  w.queue.push(quiet, quiet);
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 1);
  const b = cli(w, { createGithub: () => { throw new Error('no credential'); } });
  assert.strictEqual(await engine.run(['once'], b.deps), 0);
  assert.ok(b.out.some((l) => l.startsWith('the engine could not post its pause on #7 (no credential); `engine status` shows the pause')), text(b.out));
  assert.strictEqual(readJson(pauseFile(w)).commented, false);
});

test('a pause.json naming a repository the engine does not know, or one that is not owner/name, posts nothing at the retry', async (t) => {
  const paths = require(path.join(BIN, 'lib', 'engine', 'paths'));
  for (const item of ['someone/else#7', 'acme/..#7']) {
    const w = world(t);
    paths.addRepository(w.dir, SLUG);
    paths.addRepository(w.dir, 'acme/..');
    pause.createPause(w.dir, { ...ENGINE_PAUSE, item });
    const hosts = [];
    const c = cli(w, { createGithub: ({ host }) => { hosts.push(host); return w.github; } });
    assert.strictEqual(await engine.run(['once'], c.deps), 0);
    assert.ok(c.out.includes('the pause names an item this engine does not know, so its comment is not posted; `engine status` shows the pause\n'), `${item}: ${text(c.out)}`);
    assert.deepStrictEqual(hosts, [], `${item}: no GitHub client was made`);
    assert.deepStrictEqual(w.comments, [], `${item}: nothing was posted`);
    assert.strictEqual(readJson(pauseFile(w)).commented, false);
  }
});

test('a second failed post at the retry says it, exits 0 and the comment still lands at the start after', async (t) => {
  const w = world(t);
  w.queue.push(quiet, quiet);
  let fail = 2;
  wrapExec(w, (base, file, args, o) => {
    if (file === 'gh' && args.some((a) => a.startsWith('body=The engine has paused itself')) && fail-- > 0) return { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' };
    return base(file, args, o);
  });
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 1);
  const b = cli(w);
  assert.strictEqual(await engine.run(['once'], b.deps), 0);
  assert.ok(b.out.some((l) => l.startsWith('the engine could not post its pause on #7 (')), text(b.out));
  assert.strictEqual(selfComments(w).length, 0);
  assert.strictEqual(await engine.run(['once'], cli(w).deps), 0);
  assert.strictEqual(selfComments(w).length, 1);
});

test('a paused event that cannot be written is said and the pause stands', async (t) => {
  const w = world(t);
  const events = require(path.join(BIN, 'lib', 'engine', 'events'));
  const real = events.appendEvent;
  events.appendEvent = () => { throw new Error('disk full'); };
  let lines;
  try { lines = callSelfPause(w); } finally { events.appendEvent = real; }
  assert.deepStrictEqual(lines, ['the engine could not write its paused event (disk full); the pause stands']);
  assert.ok(fs.existsSync(pauseFile(w)));
  assert.strictEqual(selfComments(w).length, 1);
});

// ---- final review: the comment's marker, a pause that resume cleared, the failed self-pause ----

const POSTING = (w) => path.join(w.dir, 'comment-posting');
const postRetry = (w, p = ENGINE_PAUSE) => pause.postSelfComment({ dir: w.dir, pause: p, github: w.github, own: true });

test('the comment retry takes a create-only marker: a start that finds it posts nothing, and the marker is gone after a post, failed or not', async (t) => {
  const w = world(t);
  pause.createPause(w.dir, ENGINE_PAUSE);
  fs.writeFileSync(POSTING(w), '{}\n'); // another start is posting
  assert.deepStrictEqual(postRetry(w), ['the engine\'s pause comment on #7 is being posted by another start, or one stopped less than five minutes ago; the next start after that tries again']);
  assert.strictEqual(selfComments(w).length, 0, 'the second start did not post');
  assert.strictEqual(readJson(pauseFile(w)).commented, false, 'and left the file as it was');
  fs.rmSync(POSTING(w));
  assert.deepStrictEqual(postRetry(w), []);
  assert.strictEqual(selfComments(w).length, 1);
  assert.ok(!fs.existsSync(POSTING(w)), 'the marker is removed after the post');
  assert.strictEqual(readJson(pauseFile(w)).commented, true);
  // a failed post also gives the marker back
  const w2 = world(t);
  pause.createPause(w2.dir, ENGINE_PAUSE);
  failFirstComment(w2);
  assert.strictEqual(pause.postSelfComment({ dir: w2.dir, pause: ENGINE_PAUSE, github: w2.github, own: true }).length, 1);
  assert.ok(!fs.existsSync(POSTING(w2)));
  assert.strictEqual(readJson(pauseFile(w2)).commented, false);
});

test('a marker a killed start left is taken over once it is old', async (t) => {
  const w = world(t);
  pause.createPause(w.dir, ENGINE_PAUSE);
  fs.writeFileSync(POSTING(w), '{}\n');
  const old = new Date(Date.now() - 3600000);
  fs.utimesSync(POSTING(w), old, old);
  assert.deepStrictEqual(postRetry(w), []);
  assert.strictEqual(selfComments(w).length, 1);
  assert.ok(!fs.existsSync(POSTING(w)));
});

test('two starts that find one stale marker: exactly one takes it, the other leaves the winner\'s marker standing', async (t) => {
  const w = world(t);
  fs.writeFileSync(POSTING(w), '{}\n');
  const old = new Date(Date.now() - 3600000);
  fs.utimesSync(POSTING(w), old, old);
  const real = fs.renameSync;
  const results = [];
  let rival = false;
  // the rival start takes the stale marker (and makes its own) in the gap before this start's rename
  fs.renameSync = (from, to) => { if (!rival) { rival = true; results.push(pause.takePosting(w.dir)); } return real(from, to); };
  try { results.push(pause.takePosting(w.dir)); } finally { fs.renameSync = real; }
  assert.deepStrictEqual(results.map((r) => typeof r), ['string', 'boolean'], 'one winner');
  assert.strictEqual(results[1], false);
  assert.strictEqual(readJson(POSTING(w)).nonce, results[0], 'the winner\'s marker stands');
  assert.deepStrictEqual(fs.readdirSync(w.dir).filter((n) => n.includes('.stale-')), [], 'no marker set aside is left');
});

test('a put-back that finds another marker already there: the earlier start\'s drop leaves the new marker standing', async (t) => {
  const w = world(t);
  fs.writeFileSync(POSTING(w), '{}\n');
  const old = new Date(Date.now() - 3600000);
  fs.utimesSync(POSTING(w), old, old);
  const real = fs.renameSync;
  let c = null;
  let armed = true;
  fs.renameSync = (from, to) => {
    if (!armed) return real(from, to);
    armed = false;
    fs.writeFileSync(POSTING(w), `${JSON.stringify({ pid: 1, nonce: 'A' })}\n`); // A takes the marker just before B's rename: it is fresh
    real(from, to); // B has A's marker aside
    c = pause.takePosting(w.dir); // C makes a new one before B can put A's back
  };
  let b;
  try { b = pause.takePosting(w.dir); } finally { fs.renameSync = real; }
  assert.strictEqual(b, false, 'B did not take it');
  assert.strictEqual(typeof c, 'string');
  pause.dropPosting(w.dir, 'A'); // A finishes its post
  assert.ok(fs.existsSync(POSTING(w)), 'A\'s drop did not remove C\'s marker');
  assert.strictEqual(readJson(POSTING(w)).nonce, c);
  pause.dropPosting(w.dir, c);
  assert.ok(!fs.existsSync(POSTING(w)), 'a start drops its own marker');
});

test('a pause that resume cleared is not brought back by the comment mark, and its comment is not posted', async (t) => {
  const w = world(t);
  pause.createPause(w.dir, ENGINE_PAUSE);
  assert.strictEqual(pause.clearPause(w.dir), true);
  assert.deepStrictEqual(postRetry(w), []);
  assert.ok(!fs.existsSync(pauseFile(w)), 'no pause.json was recreated');
  assert.strictEqual(selfComments(w).length, 0);
  // a different pause in its place (another `at`) is no more this one's to mark
  pause.createPause(w.dir, { ...ENGINE_PAUSE, at: '2026-11-30T09:30:00.000Z' });
  assert.deepStrictEqual(postRetry(w), []);
  assert.strictEqual(readJson(pauseFile(w)).commented, false);
  assert.strictEqual(selfComments(w).length, 0);
});

test('a failed post does not write commented back over a pause resumed during the post', async (t) => {
  const w = world(t);
  pause.createPause(w.dir, ENGINE_PAUSE);
  wrapExec(w, (base, file, args, o) => {
    if (file === 'gh' && args.some((a) => a.startsWith('body=The engine has paused itself'))) { pause.clearPause(w.dir); return { code: 1, signal: null, stdout: '', stderr: 'HTTP 502 Bad Gateway', error: 'exited with 1' }; }
    return base(file, args, o);
  });
  assert.strictEqual(postRetry(w).length, 1);
  assert.ok(!fs.existsSync(pauseFile(w)));
});

test('the engine could not pause itself: one line, exit 1, the item stays at its checkpoint', chmodDenialSkip('a read-only folder is not enforced here'), async (t) => {
  const w = world(t);
  otherItem(w);
  w.queue.push(quiet, { ...quiet, act: () => fs.chmodSync(w.dir, 0o500) }); // the second silence: the folder can no longer be written to when the engine pauses
  const a = cli(w);
  let code;
  try { code = await engine.run(['once', '#7', '#8'], a.deps); } finally { fs.chmodSync(w.dir, 0o700); } // restored here: the world's cleanup needs it
  const lines = a.out.filter((l) => l.startsWith('the engine could not pause itself ('));
  assert.strictEqual(lines.length, 1, text(a.out));
  assert.ok(lines[0].includes('the item stays at its checkpoint'), lines[0]);
  assert.strictEqual(code, 1);
  assert.ok(!fs.existsSync(pauseFile(w)));
});

// #6812: a grant an admin put on and a non-admin took off still stands, so a refusal for another reason leaves the claim alone
test('AC10.4: a not-ready refusal of an own claim whose auto:build a non-admin took off keeps the claim, and says the change was not counted', async (t) => {
  const w = world(t);
  ownClaim(w, lockLib.machineId(w.dir));
  ungrant(w);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.READY);
  w.permissions.intruder = 'read';
  w.events_.push(
    { id: 3, number: 7, event: 'labeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: 'build-admin', type: 'User' }, created_at: '2026-12-01T09:00:00Z' },
    { id: 4, number: 7, event: 'unlabeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: 'intruder', type: 'User' }, created_at: '2026-12-02T09:00:00Z' },
  );
  const before = w.blobs.get(CLAIM_BLOB).content;
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 1, text(out));
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused').map((e) => e.reason), ['not-ready']);
  assert.deepStrictEqual(stops(w), []);
  assert.strictEqual(w.blobs.get(CLAIM_BLOB).content, before);
  assert.ok(text(out).includes('#7  auto:build was taken off by intruder, who has no admin rights: not counted'), text(out));
});

test('AC10.4: a not-ready refusal of an own claim whose labeler\'s permission cannot be read keeps the claim and the refusal', async (t) => {
  const w = world(t);
  ownClaim(w, lockLib.machineId(w.dir));
  ungrant(w);
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== LABELS.READY);
  w.events_.push({ id: 3, number: 7, event: 'labeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: 'ghost', type: 'User' }, created_at: '2026-12-01T09:00:00Z' }); // no permission is known for it
  const before = w.blobs.get(CLAIM_BLOB).content;
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 1, text(out));
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused').map((e) => e.reason), ['not-ready']);
  assert.deepStrictEqual(stops(w), []);
  assert.strictEqual(w.blobs.get(CLAIM_BLOB).content, before);
});
