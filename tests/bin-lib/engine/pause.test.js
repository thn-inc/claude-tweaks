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
