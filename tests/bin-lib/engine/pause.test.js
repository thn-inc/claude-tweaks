'use strict';
// `engine pause` and `engine resume` and the pause file (#6388, Task 1): driven through `run` from plugin/bin/engine.js over
// the world of engine-world.js; the checkpoint a running step needs comes from a real `engine once` killed mid-Build.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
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

test('answersWaiting counts held checkpoints that carry an answer object', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  assert.deepStrictEqual(pause.answersWaiting(w.dir), []);
  const cp = w.cp();
  const held = { reason: 'questions', text: 'a question' };
  const now = () => new Date(w.now);
  checkpointModule.writeCheckpoint(w.itemDir, { ...cp, held }, now);
  assert.deepStrictEqual(pause.answersWaiting(w.dir), [], 'held, no answer');
  checkpointModule.writeCheckpoint(w.itemDir, { ...cp, held, answer: {} }, now);
  assert.deepStrictEqual(pause.answersWaiting(w.dir), ['acme/widgets#7']);
  checkpointModule.writeCheckpoint(w.itemDir, { ...cp, held: null, answer: {} }, now);
  assert.deepStrictEqual(pause.answersWaiting(w.dir), [], 'an answer on an item that is not held does not count');
});

// ---- Task 2: a paused engine moves nothing ----

const sigOf = (e) => `${e.kind}:${e.station || ''}.${e.step || ''}#${e.try || ''}`;
const PAUSE_LINE = 'paused by you since 10:00';

test('AC3.1: a paused engine carries out nothing: engine once while paused prints the pause line, exit 0, no gh call, no event, nothing saved', async (t) => {
  const w0 = world(t);
  await killMidBuild(w0); // a real checkpoint to hold
  const w = world(t);
  fs.mkdirSync(w.itemDir, { recursive: true });
  checkpointModule.writeCheckpoint(w.itemDir, { ...w0.cp(), engine: null, held: { reason: 'questions', text: 'a question' }, answer: {} }, () => new Date(w.now));
  assert.strictEqual(await engine.run(['pause'], cli(w).deps), 0);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0);
  assert.deepStrictEqual(out, [`${PAUSE_LINE} · 1 answer waits · \`engine resume\` to go on\n`]);
  assert.deepStrictEqual(w.calls.filter((c) => c.file === 'gh'), []);
  assert.deepStrictEqual(w.events().map((e) => e.kind), ['paused']);
  assert.ok(!fs.existsSync(path.join(w.dir, 'named-items.json')));
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')));
});

test('a pause typed while the engine runs takes effect at the next step: the running step finishes, nothing new starts, exit 0', async (t) => {
  const w = world(t);
  w.queue.push({ act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'); engine.run(['pause'], cli(w).deps); }, card: cardText('done') });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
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
  w.testQueue.push({ act: () => { engine.run(['pause'], cli(w).deps); } });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7', '#8'], deps), 0, text(out));
  assert.ok(!w.reads.includes('issue 8'), w.reads.join(','));
  assert.deepStrictEqual(readJson(path.join(w.dir, 'named-items.json')).map((e) => [e.number, e.taken]), [[7, true], [8, false]]);
  assert.strictEqual(out[out.length - 1], `${PAUSE_LINE} · \`engine resume\` to go on\n`);
});
