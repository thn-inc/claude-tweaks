'use strict';
// The command (#6384, Task 9): `engine once` over the step machine, with the world of engine-world.js behind injected deps.
// The lock, the hand-over, the allowance gate, the named list, the signals. One test runs the real file as a child.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readText } = require('../../helpers/read-skill');
const { chmodDenialSkip } = require('../../helpers/root');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE_JS = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'engine.js');
const engine = require(ENGINE_JS);
const lock = require(path.join(LIB, 'engine', 'lock'));
const { world, cliDeps: cli, cardText, goodIssue, SLUG } = require('./engine-world');
const { accepted } = require('./accept-fixture');

const edit = (text = 'x') => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`), card: cardText('done') });
const text = (out) => out.join('');

test('a hand run with no usable allowance file waits instead of refusing: missing, unreadable, reserve-less or stale', async (t) => {
  const cases = [
    ['missing', (w) => { fs.rmSync(path.join(w.dir, 'allowance.json'), { force: true }); }],
    ['unreadable', (w) => fs.writeFileSync(path.join(w.dir, 'allowance.json'), '{ not json')],
    ['no-reserve', (w) => fs.writeFileSync(path.join(w.dir, 'allowance.json'), JSON.stringify({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, readAt: new Date(w.now).toISOString() }))],
    ['stale', (w) => w.allowance({ readAt: new Date(w.now - 30 * 60000).toISOString() })],
  ];
  for (const [name, setup] of cases) {
    const w = world(t, { allowance: false });
    setup(w);
    otherItem(w);
    const c = cli(w, { sleep: async () => { c.state.handler('SIGINT'); } });
    assert.strictEqual(await engine.run(['once', '#7', '8'], c.deps), 130, `${name}: ${text(c.out)}`);
    assert.ok(!c.out.some((l) => l.startsWith('refused')), name);
    assert.strictEqual(c.out.filter((l) => l.includes('waiting (no-allowance)')).length, 2, `${name}: one line for each named item`);
    assert.strictEqual(w.launches.length, 0, name);
    assert.strictEqual(w.blobs.size, 0, name);
    assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'named-items.json'))).map((e) => [e.number, e.taken]), [[7, false], [8, false]], `${name}: the items keep their place`);
    assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), `${name}: the lock is released`);
  }
});

test('AC9.1: when an engine already runs, engine once #N prints the added line, then exactly one line, and exits', async (t) => {
  const w = world(t);
  w.alivePids.add(7777);
  assert.strictEqual(lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) }).held, true);
  const { deps, out } = cli(w);
  const code = await engine.run(['once', '#7'], deps);
  assert.strictEqual(code, 0);
  // the first line is the one that says the repository was added to the list (#6457)
  assert.deepStrictEqual(out, ["engine: acme/widgets was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.\n", 'handed to the running engine (since 10:00) · it is next in acme/widgets · watch it with `engine status`\n']);
  const requests = fs.readdirSync(path.join(w.dir, 'requests'));
  assert.strictEqual(requests.length, 1);
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'requests', requests[0]))), { repo: SLUG, numbers: [7] });
  assert.strictEqual(w.blobs.size, 0, 'no claim');
  assert.strictEqual(w.launches.length, 0);
  assert.ok(!fs.existsSync(path.join(w.dir, 'items')));
  assert.ok(fs.existsSync(path.join(w.dir, 'lock')), 'the running engine keeps its lock');
});

test('engine once #N in a failing repository prints the line and does nothing: no lock, no request, no claim', async (t) => {
  const w = world(t);
  require(path.join(LIB, 'engine', 'base-state')).recordFailing(w.dir, SLUG, { base: 'abc1234def0', failure: 'tests', tests: ['not ok 1 - x'], changed: 'cannot-tell' });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0);
  assert.strictEqual(text(out), 'engine once: the base of acme/widgets fails on this machine (main at abc1234); the engine starts no visit there until a base passes · see engine status\n');
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')) && !fs.existsSync(path.join(w.dir, 'requests')) && !fs.existsSync(path.join(w.dir, 'named-items.json')));
  assert.strictEqual(w.blobs.size, 0);
  assert.strictEqual(w.launches.length, 0);
});

test('engine once with no item while an engine runs prints the added line, then one line, and exits', async (t) => {
  const w = world(t);
  w.alivePids.add(7777);
  lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once'], deps), 0);
  assert.strictEqual(out.length, 2); // the added line (#6457), then the one line
  assert.ok(out[0].startsWith("engine: acme/widgets was added to the engine's list"), out[0]);
  assert.ok(/^an engine is already running on this machine \(since 10:00\)/.test(out[1]) && out[1].endsWith('\n'));
  assert.ok(!fs.existsSync(path.join(w.dir, 'requests')), 'no request without an item');
});

test('a request written to requests/ is picked up by the engine between steps and consumed once', async (t) => {
  const w = world(t);
  w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
  w.queue.push({ ...edit('one'), act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// one\n'); lock.writeRequest({ dir: w.dir, request: { repo: SLUG, numbers: [8] }, now: () => new Date(w.now) }); } });
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok\n' } }); // a second visit of item 7: the request is taken between its steps, not after it
  let leftWhenSecondWorkerStarted = null;
  w.queue.push({ ...edit('two'), act: ({ workDir }) => { leftWhenSecondWorkerStarted = fs.readdirSync(path.join(w.dir, 'requests')).length; fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// two\n'); } });
  w.queue.push(edit('three'));
  const { deps, out } = cli(w);
  const code = await engine.run(['once', '#7'], deps);
  assert.strictEqual(code, 0, text(out));
  assert.strictEqual(leftWhenSecondWorkerStarted, 0, 'taken between steps');
  assert.strictEqual(w.launches.length, 3);
  assert.ok(text(out).includes('#8 admitted'), 'the requested item was worked');
  assert.deepStrictEqual(fs.readdirSync(path.join(w.dir, 'requests')), [], 'the request file is gone');
  const named = JSON.parse(readText(path.join(w.dir, 'named-items.json')));
  assert.deepStrictEqual(named.map((e) => [e.number, e.taken]), [[7, true], [8, true]]);
  assert.strictEqual(w.events().filter((e) => e.kind === 'planned' && e.item === 8).length, 1, 'once');
});

test('a request that arrives in the last step of an item is taken when the item ends', async (t) => {
  const w = world(t);
  w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
  w.queue.push(edit('seven'), edit('eight'));
  w.testQueue.push({ act: () => lock.writeRequest({ dir: w.dir, request: { repo: SLUG, numbers: [8] }, now: () => new Date(w.now) }) });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.strictEqual(w.launches.length, 2);
  assert.deepStrictEqual(fs.readdirSync(path.join(w.dir, 'requests')), []);
});

// Every verb's own usage line, one per line: what an unknown verb prints (`engine.USAGE` alone is `once`'s).
const ALL_USAGE = Object.values(engine.VERBS).map((v) => `${v.usage}\n`);

test('an unknown verb prints every verb\'s usage, exit 2; a bad argument too; typed outside a checkout prints one line, exit 2', async (t) => {
  const w = world(t);
  const a = cli(w);
  assert.strictEqual(await engine.run(['bogus'], a.deps), 2);
  assert.ok(ALL_USAGE.length >= 5 && ALL_USAGE.every((l) => l.startsWith('usage: engine ')), ALL_USAGE.join(''));
  assert.deepStrictEqual(a.out, ALL_USAGE);
  const foo = cli(w);
  assert.strictEqual(await engine.run(['foo'], foo.deps), 2);
  for (const verb of ['once', 'status', 'pause', 'resume', 'check']) assert.ok(foo.out.some((l) => l.startsWith(`usage: engine ${verb}`)), `${verb}: ${text(foo.out)}`);
  const none = cli(w);
  assert.strictEqual(await engine.run([], none.deps), 2);
  assert.deepStrictEqual(none.out, ALL_USAGE);
  assert.strictEqual(await engine.run(['toString'], cli(w).deps), 2, 'a verb is looked up as an own key');
  const b = cli(w);
  assert.strictEqual(await engine.run(['once', 'seven'], b.deps), 2);
  assert.strictEqual(b.out.length, 1);
  const c = cli(w, { exec: () => ({ code: 128, signal: null, stdout: '', stderr: 'fatal: not a git repository', error: 'exited with 128' }) });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 2);
  assert.strictEqual(c.out.length, 1);
  assert.ok(c.out[0].includes('not a checkout'));
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')));
  // a remote that is not a GitHub host is refused with the gate's own line, before any call
  const d = cli(w, { exec: () => ({ code: 0, signal: null, stdout: 'https://git.corp.invalid/acme/widgets.git\n', stderr: '', error: null }) });
  assert.strictEqual(await engine.run(['once', '#7'], d.deps), 2);
  assert.strictEqual(d.out.length, 1);
});

test('the real file as a child: an unknown verb prints the usage line and exits 2', () => {
  const r = spawnSync(process.execPath, [ENGINE_JS, 'bogus'], { encoding: 'utf8', env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }, timeout: 20000, killSignal: 'SIGKILL' });
  assert.strictEqual(r.status, 2);
  assert.strictEqual(r.stdout, ALL_USAGE.join(''));
});

test('the named list resumes: a second engine once takes the items not yet taken', async (t) => {
  const w = world(t);
  // granted to merge like #7 (the world's grant), so both go through Merge to Accept
  w.issues.set(8, goodIssue({ number: 8, title: 'Another thing', labels: [...goodIssue().labels, 'auto:merge'] }));
  w.allowance({ weeklyLeft: 1 }); // no room: both wait
  const first = cli(w, { sleep: async () => { first.state.handler('SIGINT'); } });
  assert.strictEqual(await engine.run(['once', '#7', '#8'], first.deps), 130);
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'named-items.json'))).map((e) => e.taken), [false, false]);
  assert.strictEqual(w.launches.length, 0);
  w.allowance();
  w.queue.push(edit('seven'), edit('eight'));
  const second = cli(w);
  assert.strictEqual(await engine.run(['once'], second.deps), 0, text(second.out));
  assert.strictEqual(w.launches.length, 2);
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'named-items.json'))).map((e) => e.taken), [true, true]);
  // typed again with nothing left to take: it reads both Accept items' answers and exits 1, as for a held item
  const third = cli(w);
  assert.strictEqual(await engine.run(['once'], third.deps), 1);
  assert.strictEqual(w.launches.length, 2);
});

test('an item that waits for room keeps the process up: one event, one line, the file read again once a minute, and it goes on by itself', async (t) => {
  const w = world(t);
  w.allowance({ weeklyLeft: 1 });
  w.queue.push(edit());
  let minutes = 0;
  const { deps, out, state } = cli(w, { sleep: async (ms) => { state.slept.push(ms); minutes++; if (minutes === 3) w.allowance(); } });
  const code = await engine.run(['once', '#7'], deps);
  assert.strictEqual(code, 0, text(out));
  assert.deepStrictEqual(state.slept, [60000, 60000, 60000]);
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting').length, 1, 'one event for the wait');
  assert.strictEqual(out.filter((l) => l.includes('waiting (tokens)')).length, 1, 'said once');
  assert.strictEqual(w.cp().reviewed, true);
});

test('a request that arrives while an item waits for room is taken on the next minute', async (t) => {
  const w = world(t);
  w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
  w.allowance({ weeklyLeft: 1 });
  w.queue.push(edit('seven'), edit('eight'));
  let minutes = 0;
  const { deps, out, state } = cli(w, {
    sleep: async (ms) => {
      state.slept.push(ms);
      minutes++;
      if (minutes === 1) { lock.writeRequest({ dir: w.dir, request: { repo: SLUG, numbers: [8] }, now: () => new Date(w.now) }); w.allowance(); }
    },
  });
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.strictEqual(w.launches.length, 2);
  assert.deepStrictEqual(fs.readdirSync(path.join(w.dir, 'requests')), []);
});

test('an item that waits for something a person settles ends its own run with one line, and the exit is non-zero', async (t) => {
  const w = world(t);
  w.files.delete('.claude-tweaks/project-card.yml');
  const { deps, out } = cli(w);
  const code = await engine.run(['once', '#7'], deps);
  assert.strictEqual(code, 1);
  assert.ok(text(out).includes('no project card'));
  assert.strictEqual(w.events().filter((e) => e.reason === 'setup').length, 1);
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')));
  // refused: the item is not small
  const w2 = world(t);
  w2.issues.set(7, goodIssue({ labels: ['ready', 'auto:build'] }));
  const r = cli(w2);
  assert.strictEqual(await engine.run(['once', '#7'], r.deps), 1);
  assert.ok(text(r.out).includes('refused (not-small)'));
  assert.strictEqual(JSON.parse(readText(path.join(w2.dir, 'named-items.json')))[0].taken, true, 'a refused entry is taken');
});

test('a Ctrl-C (abort signal) kills the worker, counts its tokens and releases the lock', async (t) => {
  const w = world(t);
  const { deps, out, state } = cli(w);
  w.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, tokens: 400, act: () => state.handler('SIGINT') });
  const code = await engine.run(['once', '#7'], deps);
  assert.strictEqual(code, 130, text(out));
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released');
  assert.strictEqual(state.offCalled, true, 'the signal handler is removed');
  const dead = w.events().find((e) => e.kind === 'interrupted');
  assert.strictEqual(dead.reason, 'engine-restart');
  assert.strictEqual(dead.worker.tokens.input, 400);
  assert.strictEqual(w.cp().engine, null);
  // a termination signal is 143
  const w2 = world(t);
  const b = cli(w2);
  w2.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => b.state.handler('SIGTERM') });
  assert.strictEqual(await engine.run(['once', '#7'], b.deps), 143);
});

test('a hard kill leaves the lock, and the next engine takes it over and goes on from the checkpoint', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit('half'), hang: true, onHang: () => {} });
  const stopped = new Promise((resolve) => { w.queue[0].onHang = resolve; });
  const first = cli(w);
  engine.run(['once', '#7'], first.deps); // never settles: the process is killed
  await stopped;
  assert.ok(fs.existsSync(path.join(w.dir, 'lock')), 'a killed engine leaves its lock');
  w.pid = 5252;
  w.queue.push(edit('resumed'));
  const second = cli(w);
  const code = await engine.run(['once'], second.deps);
  assert.strictEqual(code, 0, text(second.out));
  assert.strictEqual(w.cp().reviewed, true);
  assert.strictEqual(w.events().filter((e) => e.kind === 'planned').length, 1);
});

test('the start of an engine sweeps what a killed one left: a stranded temporary file and a half-deleted item folder', async (t) => {
  const w = world(t);
  fs.mkdirSync(path.join(w.dir, 'items', '.gone-abc123'), { recursive: true });
  const tmp = path.join(w.dir, '.events.jsonl.tmp-1-ab');
  fs.writeFileSync(tmp, 'x');
  fs.utimesSync(tmp, new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
  w.queue.push(edit());
  const { deps } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0);
  assert.ok(!fs.existsSync(path.join(w.dir, 'items', '.gone-abc123')));
  assert.ok(!fs.existsSync(tmp));
});

test('a held item is read again for its answers by a bare engine once, runs no worker, and does not keep the engine up', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit(), card: cardText('gap', { open: 'Which?', reading: 'this' }) });
  const first = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], first.deps), 0, 'a hold is a stop that names its reason, not a fault');
  assert.ok(text(first.out).includes('held (gap)'));
  const second = cli(w);
  assert.strictEqual(await engine.run(['once'], second.deps), 1, 'a held item makes the exit code non-zero');
  assert.ok(text(second.out).includes('held (gap)'), text(second.out));
  assert.deepStrictEqual([w.launches.length, second.state.slept.length], [1, 0]);
});

test('a held item named again says why it is held, exit 1; one waiting at Accept says so, exit 1; neither runs again', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit(), card: cardText('gap', { open: 'Which?', reading: 'this' }) });
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 0);
  const before = w.events().length;
  const named = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], named.deps), 1);
  assert.deepStrictEqual(named.out.slice(1), [`#7 held (gap): ${w.cp().held.text}\n`]);
  // the text on disk is printed as one line, whatever it holds
  const file = path.join(w.itemDir, 'checkpoint.json');
  const cp = w.cp();
  fs.writeFileSync(file, JSON.stringify({ ...cp, held: { ...cp.held, text: 'two\nlines\u001b[31m' } }));
  const again = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], again.deps), 1);
  assert.deepStrictEqual(again.out.slice(1), ['#7 held (gap): two lines [31m\n']);
  assert.deepStrictEqual([w.launches.length, w.events().length], [1, before]);
  const w2 = world(t);
  w2.queue.push(edit());
  assert.strictEqual(await engine.run(['once', '#7'], cli(w2).deps), 0);
  const done = cli(w2);
  assert.strictEqual(await engine.run(['once', '#7'], done.deps), 1);
  // since #6387 an item at Accept is read like a held item with a question: its answers are read, and the exit is 1
  assert.deepStrictEqual(done.out.slice(1), ['#7 held (accept): waiting at Accept for your answer on the issue\n']);
  assert.strictEqual(w2.launches.length, 1);
});

// The first engine is killed between the checkpoint write of a move that ends the item and that move's event.
async function killedAtLastEvent(t, w, isLast) {
  const real = fs.appendFileSync;
  const mock = t.mock.method(fs, 'appendFileSync', (f, text, ...rest) => { if (path.basename(f) === 'events.jsonl' && isLast(JSON.parse(text))) throw new Error('killed here'); return real(f, text, ...rest); });
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 1);
  mock.mock.restore();
  assert.ok(w.cp().pending && !w.events().some((e) => e.key === w.cp().pending.key));
  w.pid = 5252;
  return w.cp().pending;
}
const heldEvent = (e) => e.kind === 'held';
// The last event of a merged item is its clean-up's finished one (#6386): it waits at Accept after it.
const mergedEvent = (e) => e.kind === 'finished' && e.station === 'merge' && e.step === 'clean-up';
const gapCard = () => ({ ...edit(), card: cardText('gap', { open: 'Which?', reading: 'this' }) });

test('a kill between the write that holds or ends an item and its event: a bare engine once writes the event once and starts nothing', async (t) => {
  for (const [isLast, key, queue] of [[heldEvent, 'held', gapCard], [mergedEvent, 'merged', edit]]) {
    const w = world(t);
    w.queue.push(queue());
    const pending = await killedAtLastEvent(t, w, isLast);
    if (key === 'held') assert.ok(w.cp().held);
    else assert.deepStrictEqual(w.cp().last, { station: 'merge', step: 'clean-up', try: 1 });
    // a held item's answers are read again (exit 1, it waits for a person); a merged one replays its clean-up event and then
    // asks for acceptance in the same run (exit 0), and the next run reads that question (exit 1)
    const code = key === 'held' ? 1 : 0;
    const before = [w.launches.length, w.testRuns.length];
    const bare = cli(w);
    assert.strictEqual(await engine.run(['once'], bare.deps), code, text(bare.out));
    assert.deepStrictEqual(w.events().slice(key === 'held' ? -1 : -2, key === 'held' ? undefined : -1), [pending], key);
    if (key !== 'held') assert.deepStrictEqual(w.events().slice(-1).map((e) => [e.kind, e.station, e.step]), [['held', 'accept', 'ask']]);
    assert.strictEqual(w.cp().pending, undefined);
    assert.deepStrictEqual([w.launches.length, w.testRuns.length], before, 'nothing is started');
    assert.strictEqual(await engine.run(['once'], cli(w).deps), 1);
    assert.strictEqual(w.events().filter((e) => e.key === pending.key).length, 1);
  }
});

test('pending events are replayed before any item is taken; a damaged checkpoint, one whose event cannot be written and a folder that is another item\'s are each left, and stop nothing', async (t) => {
  const w = world(t);
  otherItem(w);
  w.queue.push(gapCard());
  const pending = await killedAtLastEvent(t, w, heldEvent);
  const folder = (name, textOf) => { const d = path.join(w.dir, 'items', name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'checkpoint.json'), textOf); return path.join(d, 'checkpoint.json'); };
  folder('aaa-1', '{ not json');
  const bad = folder('aab-2', JSON.stringify({ ...w.cp(), item: 'acme/aab#2', pending: { key: 'k', kind: 'nonsense' } }));
  const foreign = folder('aac-3', JSON.stringify({ ...w.cp(), item: 'acme/elsewhere#3', pending: { ...pending, key: 'foreignforeignfo' } }));
  const kept = [bad, foreign].map((f) => readText(f));
  let seen = null;
  w.queue.push({ ...edit('eight'), act: ({ workDir }) => { seen = w.events().map((e) => e.key); fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// 8\n'); } });
  const issue = w.github.issue;
  let atRead = null;
  w.github.issue = (...a) => { atRead = w.events().some((e) => e.key === pending.key); return issue(...a); };
  const c = cli(w);
  assert.strictEqual(await engine.run(['once', '#8'], c.deps), 1, 'what could not be read is a fault');
  assert.strictEqual(atRead, true, 'before #8 was taken');
  assert.ok(seen && seen.includes(pending.key));
  for (const name of ['aaa-1', 'aab-2']) assert.strictEqual(c.out.filter((l) => l.startsWith(`${name}: `)).length, 1, `${name}: ${text(c.out)}`);
  assert.deepStrictEqual([bad, foreign].map((f) => readText(f)), kept);
  assert.ok(!w.events().some((e) => e.key === 'foreignforeignfo'));
  // each alone is a fault; an item that goes on is not worked past an event that cannot be written
  const { held, ...live } = w.cp();
  assert.ok(held);
  for (const bytes of ['{ not json', JSON.stringify({ ...live, item: 'acme/aab#2', pending: { key: 'k', kind: 'nonsense' } })]) {
    const w2 = world(t);
    fs.mkdirSync(path.join(w2.dir, 'items', 'aab-2'), { recursive: true });
    fs.writeFileSync(path.join(w2.dir, 'items', 'aab-2', 'checkpoint.json'), bytes);
    const d = cli(w2);
    assert.strictEqual(await engine.run(['once'], d.deps), 1);
    assert.deepStrictEqual(d.out.slice(2).map((l) => l.startsWith('aab-2: ')), [true], text(d.out));
  }
});

test('the claim carries this machine\'s id, so an engine restarted under another machine name adopts its claim', async (t) => {
  const real = require(path.join(LIB, 'engine', 'claim')).claimIssue;
  const w = world(t, { granted: false }); // held at Merge's facts step: the claim stays, for the other machine to meet
  const first = cli(w, { machine: 'name-one', claimIssue: (o) => { real(o); throw new Error('killed here'); } }); // claimed, no checkpoint
  assert.strictEqual(await engine.run(['once', '#7'], first.deps), 1);
  const blob = JSON.parse(w.blobs.get('claims/issue-7.json').content);
  assert.deepStrictEqual([blob.host, blob.machine], ['name-one', readText(path.join(w.dir, 'machine-id')).trim()]);
  w.queue.push(edit());
  const second = cli(w, { machine: 'name-two' });
  assert.strictEqual(await engine.run(['once', '#7'], second.deps), 0, text(second.out));
  assert.strictEqual(w.claimWrites, 1);
  // another folder is another machine's
  const other = world(t, { blobs: w.blobs });
  const c = cli(other, { machine: 'name-two' });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 1);
  assert.ok(text(c.out).includes('refused (claimed)'));
  // a machine-id that is none: one line, the lock let go
  const bad = world(t);
  fs.writeFileSync(path.join(bad.dir, 'machine-id'), 'x');
  const d = cli(bad);
  assert.strictEqual(await engine.run(['once', '#7'], d.deps), 1);
  assert.ok(text(d.out).includes('machine-id'));
  assert.ok(!fs.existsSync(path.join(bad.dir, 'lock')));
});

test('an item keeps the host it was named on: handed over from another host it is not worked on github.com, then or by a later engine', async (t) => {
  const w = world(t);
  const onGhe = {
    env: { PATH: process.env.PATH, HOME: w.home, CLAUDE_TWEAKS_ENGINE_DIR: w.dir, GH_HOST: 'ghe.test' },
    exec: (file, args, o) => (file === 'git' && args[0] === 'remote' ? { code: 0, signal: null, stdout: 'https://ghe.test/acme/widgets.git\n', stderr: '', error: null } : w.exec(file, args, o)),
  };
  // an engine runs while it is typed: the request says the host
  w.alivePids.add(7777);
  lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) });
  assert.strictEqual(await engine.run(['once', '#7'], cli(w, onGhe).deps), 0);
  const [request] = fs.readdirSync(path.join(w.dir, 'requests'));
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'requests', request))), { repo: SLUG, numbers: [7], host: 'ghe.test' });
  // a github.com engine takes the request, and leaves the item: no read, no claim, no worker, the entry not taken
  w.alivePids.clear();
  const named = () => JSON.parse(readText(path.join(w.dir, 'named-items.json')));
  for (let i = 0; i < 2; i++) {
    const hub = cli(w);
    assert.strictEqual(await engine.run(['once'], hub.deps), 1, text(hub.out));
    assert.ok(text(hub.out).includes('named on ghe.test'), text(hub.out));
    assert.deepStrictEqual(named(), [{ repo: SLUG, number: 7, taken: false, host: 'ghe.test' }]);
  }
  assert.deepStrictEqual([w.reads, w.blobs.size, w.launches.length], [[], 0, 0]);
  // its own host's engine works it; named again on github.com it is github.com's
  w.queue.push(edit());
  assert.strictEqual(await engine.run(['once'], cli(w, onGhe).deps), 0);
  assert.strictEqual(w.cp().reviewed, true);
  // it waits at Accept now (#6387): named again, its answers are read, and the exit is 1
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 1);
  assert.ok(!('host' in named()[0]));
  // a request with a host that is no host name is removed, not taken
  fs.writeFileSync(path.join(w.dir, 'requests', '000000000000001-aaaaaaaa.json'), JSON.stringify({ repo: SLUG, numbers: [9], host: 'a b' }));
  const bad = cli(w);
  await engine.run(['once'], bad.deps);
  assert.ok(text(bad.out).includes('host must be a host name'));
  assert.strictEqual(named().length, 1);
});

test('a number GitHub cannot have is an unknown argument, and nothing is saved', async (t) => {
  const w = world(t);
  const c = cli(w);
  assert.strictEqual(await engine.run(['once', '#2147483648'], c.deps), 2);
  assert.ok(text(c.out).startsWith('usage:'));
  assert.ok(!fs.existsSync(path.join(w.dir, 'named-items.json')));
  fs.mkdirSync(path.join(w.dir, 'requests'), { recursive: true });
  fs.writeFileSync(path.join(w.dir, 'requests', '000000000000001-aaaaaaaa.json'), JSON.stringify({ repo: SLUG, numbers: [2147483648] }));
  const r = cli(w);
  assert.strictEqual(await engine.run(['once'], r.deps), 0);
  assert.ok(text(r.out).includes('was not valid and was removed'));
});

test('an item of another repository is not worked from a checkout on another host than github.com: one line, refused, not guessed', async (t) => {
  const w = world(t);
  const other = path.join(w.dir, 'items', 'other-5');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'checkpoint.json'), JSON.stringify({ ...JSON.parse(readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: 'acme/other#5' }));
  w.queue.push(edit());
  const hosts = [];
  const ghe = cli(w, {
    env: { PATH: process.env.PATH, HOME: w.home, CLAUDE_TWEAKS_ENGINE_DIR: w.dir, GH_HOST: 'ghe.test' },
    exec: (file, args, o) => (file === 'git' && args[0] === 'remote' ? { code: 0, signal: null, stdout: 'https://ghe.test/acme/widgets.git\n', stderr: '', error: null } : w.exec(file, args, o)),
    createGithub: ({ host }) => { hosts.push(host); return w.github; },
  });
  assert.strictEqual(await engine.run(['once', '#7'], ghe.deps), 1, text(ghe.out));
  assert.ok(text(ghe.out).includes('acme/other#5') && text(ghe.out).includes('will not guess'));
  assert.deepStrictEqual(hosts, ['ghe.test'], 'only the typed-in repository got a client, on its own host');
  assert.strictEqual(w.cp().reviewed, true, 'the typed-in item was worked');
  // the same checkpoint from a github.com checkout is taken as github.com's
  const w2 = world(t);
  fs.mkdirSync(path.join(w2.dir, 'items', 'other-5'), { recursive: true });
  fs.writeFileSync(path.join(w2.dir, 'items', 'other-5', 'checkpoint.json'), JSON.stringify({ ...JSON.parse(readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: 'acme/other#5', held: { reason: 'gap', text: 'q' } }));
  const hub = cli(w2);
  assert.strictEqual(await engine.run(['once'], hub.deps), 0, text(hub.out));
});

const otherItem = (w) => w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
const request = (w, req) => lock.writeRequest({ dir: w.dir, request: { repo: SLUG, ...req }, now: () => new Date(w.now) });
const takenOf = (w) => JSON.parse(readText(path.join(w.dir, 'named-items.json'))).map((e) => [e.number, e.taken]);

test('an item queued behind one that waits for room is tried again when that one ends', async (t) => {
  const w = world(t);
  otherItem(w);
  // #7's first try ends partial, and there is no room for the second: it waits, and #8 is queued behind it
  w.queue.push({ ...edit('seven'), card: cardText('partial'), act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// 1\n'); w.allowance({ weeklyLeft: 1 }); } }, edit('seven again'), edit('eight'));
  const { deps, out } = cli(w, { sleep: async () => { w.allowance(); } });
  assert.strictEqual(await engine.run(['once', '#7', '#8'], deps), 0, text(out));
  assert.strictEqual(w.launches.length, 3);
  assert.ok(text(out).includes('is being worked') && text(out).includes('#8 admitted'));
  assert.deepStrictEqual(takenOf(w), [[7, true], [8, true]]);
  // an item that stays queued is not done: exit 1, untaken
  const w2 = world(t);
  otherItem(w2);
  w2.queue.push({ outcome: 'died', reason: 'launch-error', card: null, detail: 'no sandbox' });
  const b = cli(w2);
  assert.strictEqual(await engine.run(['once', '#7', '#8'], b.deps), 1);
  assert.deepStrictEqual(takenOf(w2), [[7, true], [8, false]]);
});

test('an item named again while the engine runs is worked again, whatever its earlier run ended with', async (t) => {
  const w = world(t);
  otherItem(w);
  w.issues.set(8, { ...w.issues.get(8), labels: ['ready', 'auto:build'] }); // refused: not small
  w.queue.push({ ...edit('seven'), act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// 7\n'); otherItem(w); request(w, { numbers: [8] }); } }, edit('eight'));
  const { deps, out } = cli(w);
  await engine.run(['once', '#8', '#7'], deps);
  assert.ok(text(out).includes('refused (not-small)'));
  assert.ok(text(out).includes('#8 admitted'), text(out));
  assert.strictEqual(w.launches.length, 2);
});

test('a stop seen when an item ends: the next one is not tried', async (t) => {
  const w = world(t);
  otherItem(w);
  w.queue.push(edit('seven'));
  const { deps, state } = cli(w);
  w.reviewQueue.push({ act: () => state.handler('SIGINT') });
  assert.strictEqual(await engine.run(['once', '#7', '#8'], deps), 130);
  // the reviewer's end is written; its routing is left for the next run, like any step after a stop
  assert.deepStrictEqual(w.cp().last, { station: 'review', step: 'read', try: 1 });
  assert.ok(!w.reads.includes('issue 8'));
});

test('a fault of the setup stops the engine: one line, the lock released, a non-zero exit, and the other named items keep their place', async (t) => {
  // two silences in a row
  const w = world(t);
  otherItem(w);
  const quiet = { outcome: 'interrupted', reason: 'silence', card: null };
  w.queue.push(quiet, quiet);
  const a = cli(w);
  assert.strictEqual(await engine.run(['once', '#7', '#8'], a.deps), 1);
  assert.strictEqual(a.out.filter((l) => /#7: two silences in a row/.test(l)).length, 1);
  assert.strictEqual(a.out.filter((l) => /^paused by the engine since/.test(l)).length, 1, 'the faulting terminal says the machine is paused');
  assert.ok(!w.reads.includes('issue 8'), 'no other item is worked');
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')));
  assert.deepStrictEqual(takenOf(w), [[7, true], [8, false]]);
  w.queue.push(edit('seven'), edit('eight'));
  assert.strictEqual(await engine.run(['resume'], cli(w).deps), 0); // the self-pause holds the next start back
  const again = cli(w);
  assert.strictEqual(await engine.run(['once'], again.deps), 0, text(again.out));
  assert.deepStrictEqual(takenOf(w), [[7, true], [8, true]]);
  // two silent Tests, and a second restart in the same step
  const w2 = world(t);
  otherItem(w2);
  w2.queue.push(edit());
  w2.testQueue.push({ result: { outcome: 'interrupted', reason: 'silence' } }, { result: { outcome: 'interrupted', reason: 'silence' } });
  assert.strictEqual(await engine.run(['once', '#7', '#8'], cli(w2).deps), 1);
  assert.ok(!w2.reads.includes('issue 8'));
  const w3 = world(t);
  otherItem(w3);
  for (const pid of [4242, 5252]) {
    w3.pid = pid;
    const hung = new Promise((resolve) => { w3.queue.push({ hang: true, onHang: resolve, card: null }); });
    engine.run(['once', '#7', '#8'], cli(w3).deps); // killed
    await hung;
  }
  w3.pid = 6363;
  const c = cli(w3);
  assert.strictEqual(await engine.run(['once'], c.deps), 1);
  assert.strictEqual(c.out.filter((l) => /second restart/.test(l)).length, 1);
  assert.ok(!w3.reads.includes('issue 8'));
  assert.ok(!fs.existsSync(path.join(w3.dir, 'lock')));
});

test('a named item is marked taken at its claim, so a hard kill leaves no entry that is never taken', async (t) => {
  const w = world(t);
  const hung = new Promise((resolve) => { w.queue.push({ hang: true, onHang: resolve, card: null }); });
  engine.run(['once', '#7'], cli(w).deps); // killed
  await hung;
  assert.deepStrictEqual(takenOf(w), [[7, true]]);
  // an entry an older run left untaken is marked when its checkpoint is worked
  fs.writeFileSync(path.join(w.dir, 'named-items.json'), JSON.stringify([{ repo: SLUG, number: 7, taken: false }]));
  w.pid = 5252;
  w.queue.push(edit());
  assert.strictEqual(await engine.run(['once'], cli(w).deps), 0);
  assert.deepStrictEqual(takenOf(w), [[7, true]]);
});

test('a saved request for a repository name that cannot be worked is said once, and the other items are worked', async (t) => {
  const w = world(t);
  request(w, { repo: 'a/b$c', numbers: [3] });
  w.queue.push(edit());
  const first = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], first.deps), 1);
  assert.strictEqual(first.out.filter((l) => l.includes('a/b$c#3')).length, 1);
  assert.strictEqual(w.cp().reviewed, true);
  const later = cli(w);
  // #7 waits at Accept (#6387): a later start reads its answers, and the exit is 1
  assert.strictEqual(await engine.run(['once'], later.deps), 1, text(later.out));
});

test('a request written as the running engine lets go of its lock is not lost: the command becomes the engine, or the engine takes it', async (t) => {
  // the lock is released between the command's first look and its request
  const w = world(t);
  w.alivePids.add(7777);
  const held = lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) });
  let looks = 0;
  w.queue.push(edit());
  const a = cli(w, { now: () => { looks++; if (looks === 2) lock.release({ dir: w.dir, pid: 7777, bootId: 'boot-A', nonce: held.nonce }); return new Date(w.now); } });
  assert.strictEqual(await engine.run(['once', '#7'], a.deps), 0, text(a.out));
  assert.ok(!text(a.out).includes('handed to'));
  assert.strictEqual(w.cp().reviewed, true);
  assert.deepStrictEqual(fs.readdirSync(path.join(w.dir, 'requests')), []);
  // the engine read its requests for the last time, and then one was written before it let go
  const w2 = world(t);
  otherItem(w2);
  w2.queue.push(edit('seven'), edit('eight'));
  let wrote = false;
  const b = cli(w2, { onSignal: () => () => { if (!wrote) { wrote = true; request(w2, { numbers: [8] }); } } });
  // the engine starts its loop again for the request: #7, at Accept by then, is read as a held item (#6387), so the exit is 1
  assert.strictEqual(await engine.run(['once', '#7'], b.deps), 1, text(b.out));
  assert.ok(text(b.out).includes('#8 admitted'));
  assert.deepStrictEqual(fs.readdirSync(path.join(w2.dir, 'requests')), []);
  assert.strictEqual(b.out.filter((l) => l.startsWith('no engine is running')).length, 1);
  // the same race with no allowance file: the command becomes the engine and waits for it, and no request is left
  const w3 = world(t, { allowance: false });
  w3.alivePids.add(7777);
  const held3 = lock.acquire({ dir: w3.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w3.now) });
  let looks3 = 0;
  const c = cli(w3, { now: () => { looks3++; if (looks3 === 2) lock.release({ dir: w3.dir, pid: 7777, bootId: 'boot-A', nonce: held3.nonce }); return new Date(w3.now); }, sleep: async () => { c.state.handler('SIGINT'); } });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 130, text(c.out));
  assert.ok(text(c.out).includes('waiting (no-allowance)') && !text(c.out).includes('refused'), text(c.out));
  assert.deepStrictEqual(fs.readdirSync(path.join(w3.dir, 'requests')), []);
});

test('a bad request that cannot be removed does not keep the engine up', chmodDenialSkip('permission bits do not stop this user'), async (t) => {
  const w = world(t);
  const folder = path.join(w.dir, 'requests');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, '000000000000001-abcd.json'), '{ not json');
  fs.chmodSync(folder, 0o500);
  w.queue.push(edit());
  let turns = 0;
  const { deps, out } = cli(w, { onSignal: () => () => { turns++; assert.ok(turns < 5, 'the engine goes on for ever'); } });
  let code;
  try { code = await engine.run(['once', '#7'], deps); } finally { fs.chmodSync(folder, 0o700); }
  // the second start reads #7's Accept question (#6387): exit 1, and the same two turns
  assert.deepStrictEqual([code, turns], [1, 2], text(out));
});

test('engine period: a VERBS row whose usage starts with usage: engine period', () => {
  assert.ok(Object.hasOwn(engine.VERBS, 'period'));
  assert.strictEqual(typeof engine.VERBS.period.run, 'function');
  assert.ok(engine.VERBS.period.usage.startsWith('usage: engine period'), engine.VERBS.period.usage);
});

test('engine period bogus -> exit 2 with the period usage', async (t) => {
  const w = world(t);
  for (const args of [['bogus'], ['keep', 'extra'], ['another', '--change'], ['another', '--why', '#1']]) {
    const a = cli(w);
    assert.strictEqual(await engine.run(['period', ...args], a.deps), 2, args.join(' '));
    assert.deepStrictEqual(a.out, [`${engine.VERBS.period.usage}\n`], args.join(' '));
  }
});

test('engine period with no answer reaches the period status: exit 0 and the period line', async (t) => {
  const w = world(t);
  const a = cli(w, { installedVersion: () => '9.9.9' });
  assert.strictEqual(await engine.run(['period'], a.deps), 0, text(a.out));
  assert.deepStrictEqual(a.out.slice(0, 3), ['period: no loop item yet\n', 'the old merge check has not run\n', 'phase: 0\n']);
});

// #7003: engine sandbox. A verb row, its usage among every verb's, a bad flag, and the real deps shape through run().
test('engine sandbox: a VERBS row whose usage starts with usage: engine sandbox', () => {
  assert.ok(Object.hasOwn(engine.VERBS, 'sandbox'));
  assert.strictEqual(typeof engine.VERBS.sandbox.run, 'function');
  assert.ok(engine.VERBS.sandbox.usage.startsWith('usage: engine sandbox'), engine.VERBS.sandbox.usage);
});

test('AC22.1: the usage printed when no known verb is given lists the engine sandbox line', async (t) => {
  const line = 'usage: engine sandbox [--last-green <release>] [--command <cmd>] [--log <file>]\n';
  assert.ok(ALL_USAGE.includes(line), ALL_USAGE.join(''));
  const a = cli(world(t));
  assert.strictEqual(await engine.run(['bogus'], a.deps), 2);
  assert.ok(a.out.includes(line), text(a.out));
  const r = spawnSync(process.execPath, [ENGINE_JS, 'bogus'], { encoding: 'utf8', env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }, timeout: 20000, killSignal: 'SIGKILL' });
  assert.strictEqual(r.status, 2);
  assert.ok(r.stdout.split('\n').map((l) => `${l}\n`).includes(line), r.stdout);
});

test('engine sandbox --bogus prints the sandbox usage and exits 2', async (t) => {
  const w = world(t);
  for (const args of [['--bogus'], ['--last-green'], ['--last-green', 'soon']]) {
    const a = cli(w);
    assert.strictEqual(await engine.run(['sandbox', ...args], a.deps), 2, args.join(' '));
    assert.deepStrictEqual(a.out, [`${engine.VERBS.sandbox.usage}\n`], args.join(' '));
  }
});

test("engine sandbox through run() with engine.js's real deps shape (runners undefined, onSignal) reaches the real runner defaults and registers one signal handler", async (t) => {
  const { run: gitRun } = require(path.join(LIB, 'engine-exec', 'exec'));
  const worker = require(path.join(LIB, 'engine', 'worker'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-sbx-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const source = path.join(dir, 'src');
  fs.mkdirSync(path.join(source, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(source, '.claude-tweaks', 'project-card.yml'), [
    'card: 1', 'engine: on', 'merge-grants-from: 2026-12-05', 'tests:', '  affected: npm test', '  baseline: npm test -- --full', '  full: ci',
    'ci:', '  workflow: test.yml', '  job: test', '  starts-on: pull-request', 'guarded:', '  - .claude-tweaks/policy.yml', 'screens: []', '',
  ].join('\n'));
  fs.writeFileSync(path.join(source, '.claude-tweaks', 'policy.yml'), 'merge-sensitive-paths: .claude-tweaks/policy.yml\n');
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'seed']]) {
    const r = gitRun('git', args, { cwd: source, env });
    assert.strictEqual(r.code, 0, r.stderr);
  }
  // the runner the verb must reach when engine.js hands it undefined: worker.js's export, read when the verb runs
  const real = worker.runTestCommand;
  const reached = [];
  worker.runTestCommand = async (opts) => { reached.push(opts.command); return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null }; };
  t.after(() => { worker.runTestCommand = real; });
  const w = world(t);
  const a = cli(w, { cwd: () => source, env, exec: gitRun, platform: 'darwin', runTestCommand: undefined, runInstallCommand: undefined, openPackages: undefined });
  assert.strictEqual(await engine.run(['sandbox'], a.deps), 0, text(a.out));
  assert.deepStrictEqual(reached, ['npm test -- --full']);
  assert.ok(a.out[0].startsWith('engine sandbox (macOS) · engine '), text(a.out));
  assert.ok(a.out[0].endsWith(' - passed\n'), text(a.out));
  assert.strictEqual(typeof a.state.handler, 'function', 'one signal handler registered');
  assert.strictEqual(a.state.offCalled, true, 'and removed when the run ends');
});

test('realDeps carries every seam run uses, and the verbs are a table', () => {
  for (const key of ['stdout', 'guardOutput', 'cwd', 'env', 'exec', 'createGithub', 'pid', 'bootId', 'alive', 'now', 'sleep', 'onSignal']) assert.ok(key in engine.realDeps, key);
  for (const v of ['once', 'report', 'status', 'pause', 'resume', 'check']) {
    assert.ok(Object.hasOwn(engine.VERBS, v), v);
    assert.strictEqual(typeof engine.VERBS[v].run, 'function', v);
    assert.strictEqual(typeof engine.VERBS[v].usage, 'string', v);
  }
});

// #6457: a client is made for one repository (its slug), or is a router that makes one per repository on use; none is made
// without the engine's folder, or the hub path would silently run the keychain's.
test('every client the engine makes is for one repository or is a router', async (t) => {
  const paths = require(path.join(LIB, 'engine', 'paths'));
  const pause = require(path.join(LIB, 'engine', 'pause'));
  const SLUG2 = 'acme/gadgets';
  const owned = (w, made) => (o) => { made.push(o); return cli(w).deps.createGithub(o); }; // the world's client for that repository
  const check = (made, w, label) => {
    assert.ok(made.length > 0, `${label}: a client was made`);
    for (const o of made) {
      assert.strictEqual(o.dir, w.dir, `${label}: the engine's folder`);
      assert.ok(o.slug === null || /^[^/]+\/[^/]+$/.test(o.slug), `${label}: ${JSON.stringify(o.slug)}`);
    }
  };

  // once: one client, for the item's repository
  const w1 = world(t);
  w1.queue.push(edit());
  const m1 = [];
  const c1 = cli(w1, { createGithub: owned(w1, m1) });
  assert.strictEqual(await engine.run(['once', '#7'], c1.deps), 0, text(c1.out));
  check(m1, w1, 'once');
  assert.deepStrictEqual(m1.map((o) => o.slug), [SLUG], 'once: exactly one client, for the one repository');

  // a paused once with the engine's own pause comment still to land: the client is for the pause's repository
  const w2 = world(t);
  paths.addRepository(w2.dir, SLUG);
  pause.createPause(w2.dir, { by: 'engine', now: false, at: '2026-11-30T09:00:00.000Z', reason: 'silence', item: `${SLUG}#7`, step: 'build · implement', outputs: '/x/workers', commented: false });
  const m2 = [];
  await engine.run(['once'], cli(w2, { createGithub: owned(w2, m2) }).deps);
  check(m2, w2, 'pause retry');
  assert.deepStrictEqual(m2.map((o) => o.slug), [SLUG]);

  // period: a router, which makes the client of the repository the first call names, on use
  const w3 = world(t);
  const period = require(path.join(LIB, 'engine', 'period'));
  period.writePeriod(w3.dir, { v: 1, phase: 0, answers: [{ answer: 'keep', at: new Date(w3.now).toISOString(), carriedOut: false }], phase1: { record: 6, pr: 9, url: `https://github.com/${SLUG}/pull/9`, mergeCommit: null, release: null, sessionAt: null } });
  const m3 = [];
  const c3 = cli(w3, { createGithub: owned(w3, m3) });
  assert.strictEqual(await engine.run(['period'], c3.deps), 1, text(c3.out)); // the period has no loop item yet
  check(m3, w3, 'period');
  assert.deepStrictEqual([...new Set(m3.map((o) => o.slug))], [SLUG], 'period: the client of the repository its call names');

  // report: a client for each repository the period's events name
  const w4 = world(t);
  const lines = readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'events.jsonl')).split('\n').filter(Boolean);
  const planned = JSON.parse(lines[0]); // the example's one loop item, and a second loop item of another repository
  const events = lines.map((l) => ({ ...JSON.parse(l), repo: SLUG }));
  events.splice(1, 0, { ...planned, key: '5b2c…', item: 7099, repo: SLUG2 });
  fs.writeFileSync(path.join(w4.dir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const m4 = [];
  assert.strictEqual(await engine.run(['report'], cli(w4, { createGithub: owned(w4, m4) }).deps), 0);
  check(m4, w4, 'report');
  assert.deepStrictEqual(m4.map((o) => o.slug).sort(), [SLUG2, SLUG].sort(), 'report: one client for each repository');
});

// ---- engine identity hub | keychain (#6457, Task 9) ----
const identityPaths = require(path.join(LIB, 'engine', 'paths'));
const identityCp = require(path.join(LIB, 'engine', 'checkpoint'));
const EXAMPLES_DIR = path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples');
const exampleOf = (name) => JSON.parse(readText(path.join(EXAMPLES_DIR, name)));
// A keychain that answers `code` to the one `security` call; every other call goes to the world.
const withKeychain = (w, code, calls = []) => (file, args, o) => {
  if (file === '/usr/bin/security') { calls.push(args); return { code, signal: null, stdout: '', stderr: '', error: null }; }
  return w.exec(file, args, o);
};
// Every file under `dir` with its bytes, recursively.
function listing(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (fs.lstatSync(p).isDirectory()) { out[`${path.relative(dir, p)}/`] = null; walk(p); } else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}
const isoZ = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const hhmmOf = (ms) => new Date(ms).toISOString().slice(11, 16);
const writeAgentReport = (w, { writtenAt = isoZ(w.now - 60000), machine = 'enrolled' } = {}) => {
  fs.mkdirSync(identityPaths.tokensDir(w.dir), { recursive: true });
  fs.writeFileSync(identityPaths.reportFile(w.dir), JSON.stringify({ ...exampleOf('github-token-report.json'), writtenAt, machine, repos: {} }));
};
const identityRun = async (w, args, extra = {}) => {
  const c = cli(w, { exec: withKeychain(w, 44), ...extra });
  const code = await engine.run(['identity', ...args], c.deps);
  return { code, out: c.out, state: c.state };
};
const WAITING = "engine: waiting for cc-router's agent to report (it looks once a minute) …\n";
const NOT_CHANGED = ' The identity was not changed.\n';

test('AC9.1: engine identity hub writes the identity file and names every repository on the list, or says the list is empty', async (t) => {
  const w = world(t);
  writeAgentReport(w);
  fs.writeFileSync(path.join(w.dir, 'repositories.json'), JSON.stringify(['acme/widgets', 'acme/gadgets']));
  const calls = [];
  const r = await identityRun(w, ['hub'], { exec: withKeychain(w, 44, calls) });
  assert.strictEqual(r.code, 0, text(r.out));
  assert.deepStrictEqual(JSON.parse(readText(identityPaths.identityFile(w.dir))), { v: 1, source: 'hub', chosenAt: new Date(w.now).toISOString() });
  assert.deepStrictEqual(r.out, [
    `github identity: the hub. cc-router's agent (reported ${hhmmOf(w.now - 60000)}) now asks the hub for a token for each repository on the engine's list:\n`,
    '  acme/widgets\n', '  acme/gadgets\n', 'Type engine status in a minute to see what came.\n',
  ]);
  assert.deepStrictEqual(calls, [['find-generic-password', '-s', 'claude-tweaks-engine-github']], 'the keychain was asked once, without -w');
  assert.deepStrictEqual(r.state.slept, []);
  // a second choice keeps the file, chosenAt unchanged
  const before = readText(identityPaths.identityFile(w.dir));
  w.tick(5 * 60000);
  writeAgentReport(w);
  assert.strictEqual((await identityRun(w, ['hub'])).code, 0);
  assert.strictEqual(readText(identityPaths.identityFile(w.dir)), before);
  // an empty list
  const w2 = world(t);
  writeAgentReport(w2);
  const r2 = await identityRun(w2, ['hub']);
  assert.strictEqual(r2.code, 0);
  assert.strictEqual(r2.out.length, 2);
  assert.strictEqual(r2.out[1], "No repository is on the engine's list yet: type engine check in a checkout.\n");
});

test('AC9.2: each of the six refusals leaves the folder byte-identical and prints its line', async (t) => {
  const cases = [
    ['keychain holds', (w) => writeAgentReport(w), 0, 'engine: the keychain holds a fixed token (claude-tweaks-engine-github). A machine has one identity: remove that item first. The identity was not changed.\n'],
    ['keychain cannot be asked', (w) => writeAgentReport(w), 1, `engine: the keychain could not be asked whether it holds a fixed token.${NOT_CHANGED}`],
    ['no report', () => {}, 44, null],
    ['not enrolled', (w) => writeAgentReport(w, { machine: 'no-hub-token' }), 44, `engine: this machine is not enrolled with the hub: run cc hub enrol.${NOT_CHANGED}`],
    ['engine running', (w) => { w.alivePids.add(7777); lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) }); writeAgentReport(w); }, 44, `engine: an engine is running on this machine (since 10:00). Stop it first; the identity was not changed.\n`],
    ['item held', (w) => {
      writeAgentReport(w);
      const i = path.join(w.dir, 'items', 'widgets-7');
      fs.mkdirSync(i, { recursive: true });
      identityCp.writeCheckpoint(i, { ...exampleOf('checkpoint.json'), item: 'acme/widgets#7' }, () => new Date(w.now));
    }, 44, `engine: 1 item is held on this machine (acme/widgets #7). Finish or stop them first, under the identity they were started with. If that cannot be done, docs/engine-setup.md says how to let an item go by hand ("Items that cannot be finished").${NOT_CHANGED}`],
  ];
  for (const [name, setup, keychain, line] of cases) {
    const w = world(t);
    setup(w);
    const before = listing(w.dir);
    const r = await identityRun(w, ['hub'], { exec: withKeychain(w, keychain), sleep: async (ms) => { w.tick(ms); } });
    assert.strictEqual(r.code, 1, `${name}: ${text(r.out)}`);
    if (line !== null) assert.deepStrictEqual(r.out, [line], name);
    else {
      assert.deepStrictEqual(r.out, [WAITING, `engine: cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens. Update cc-router, then cc agent install.${NOT_CHANGED}`], name);
    }
    assert.deepStrictEqual(listing(w.dir), before, `${name}: the folder is byte-identical`);
  }
  // a damaged checkpoint's folder is named by its folder name; repositories are joined by a semicolon
  const w = world(t);
  writeAgentReport(w);
  for (const [name, item] of [['widgets-7', 'acme/widgets#7'], ['widgets-9', 'acme/widgets#9'], ['gadgets-3', 'acme/gadgets#3']]) {
    const i = path.join(w.dir, 'items', name);
    fs.mkdirSync(i, { recursive: true });
    identityCp.writeCheckpoint(i, { ...exampleOf('checkpoint.json'), item }, () => new Date(w.now));
  }
  fs.mkdirSync(path.join(w.dir, 'items', 'broken-1'));
  fs.writeFileSync(path.join(w.dir, 'items', 'broken-1', 'checkpoint.json'), '{');
  const r = await identityRun(w, ['hub']);
  assert.ok(r.out[0].startsWith('engine: 4 items are held on this machine (broken-1; acme/gadgets #3; acme/widgets #7, #9). Finish or stop'), r.out[0]);
});

test('AC9.3: engine identity keychain removes the file and prints its line, also when the keychain holds no item', async (t) => {
  const w = world(t);
  fs.writeFileSync(identityPaths.identityFile(w.dir), JSON.stringify(exampleOf('github-identity.json')));
  const empty = await identityRun(w, ['keychain'], { exec: withKeychain(w, 44) });
  assert.strictEqual(empty.code, 0);
  assert.deepStrictEqual(empty.out, ['github identity: the keychain. It holds no fixed token (claude-tweaks-engine-github), so the engine has no GitHub identity on this machine until one is stored there.\n']);
  assert.ok(!fs.existsSync(identityPaths.identityFile(w.dir)));
  fs.writeFileSync(identityPaths.identityFile(w.dir), JSON.stringify(exampleOf('github-identity.json')));
  const held = await identityRun(w, ['keychain'], { exec: withKeychain(w, 0) });
  assert.strictEqual(held.code, 0);
  assert.deepStrictEqual(held.out, ['github identity: the keychain. The engine uses its fixed token (claude-tweaks-engine-github).\n']);
  assert.ok(!fs.existsSync(identityPaths.identityFile(w.dir)));
  // with no file already: the same line, still exit 0
  assert.strictEqual((await identityRun(w, ['keychain'], { exec: withKeychain(w, 0) })).code, 0);
});

test('AC10.1, AC10.2: engine identity hub waits for the agent\'s report: it succeeds when a fresh enrolled report appears within 90 s, prints the never-reported line with none, and the stopped-reporting line for a report older than 3 minutes', async (t) => {
  const w = world(t);
  let sleeps = 0;
  const r = await identityRun(w, ['hub'], { sleep: async (ms) => { w.tick(ms); if (++sleeps === 5) writeAgentReport(w, { writtenAt: isoZ(w.now) }); } });
  assert.strictEqual(r.code, 0, text(r.out));
  assert.strictEqual(sleeps, 5);
  assert.strictEqual(r.out.filter((l) => l === WAITING).length, 1);
  assert.ok(r.out[1].startsWith('github identity: the hub.'), text(r.out));
  assert.ok(fs.existsSync(identityPaths.identityFile(w.dir)));
  // never: the clock runs 90 s, a second a sleep
  const w2 = world(t);
  const slept = [];
  const r2 = await identityRun(w2, ['hub'], { sleep: async (ms) => { slept.push(ms); w2.tick(ms); } });
  assert.strictEqual(r2.code, 1);
  assert.strictEqual(slept.length, 90);
  assert.ok(slept.every((ms) => ms === 1000));
  assert.ok(r2.out[1].startsWith("engine: cc-router's agent has never reported on this machine"), text(r2.out));
  assert.ok(!fs.existsSync(identityPaths.identityFile(w2.dir)));
  // stale: a report older than 3 minutes that no sleep refreshes
  const w3 = world(t);
  const stale = isoZ(w3.now - 10 * 60000);
  writeAgentReport(w3, { writtenAt: stale });
  const r3 = await identityRun(w3, ['hub'], { sleep: async (ms) => { w3.tick(ms); } });
  assert.strictEqual(r3.code, 1);
  assert.deepStrictEqual(r3.out, [WAITING, `engine: cc-router's agent stopped reporting at ${hhmmOf(Date.parse(stale))}: cc agent ensure starts it.${NOT_CHANGED}`]);
  assert.ok(!fs.existsSync(identityPaths.identityFile(w3.dir)));
});

test('engine identity keychain refuses while an engine runs or an item is held, and leaves the identity file in place', async (t) => {
  const present = (w) => fs.writeFileSync(identityPaths.identityFile(w.dir), JSON.stringify(exampleOf('github-identity.json')));
  const cases = [
    ['engine running', (w) => { w.alivePids.add(7777); lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) }); }, 'engine: an engine is running on this machine (since 10:00). Stop it first; the identity was not changed.\n'],
    ['item held', (w) => {
      const i = path.join(w.dir, 'items', 'widgets-7');
      fs.mkdirSync(i, { recursive: true });
      identityCp.writeCheckpoint(i, { ...exampleOf('checkpoint.json'), item: 'acme/widgets#7' }, () => new Date(w.now));
    }, 'engine: 1 item is held on this machine (acme/widgets #7). Finish or stop them first, under the identity they were started with. If that cannot be done, docs/engine-setup.md says how to let an item go by hand ("Items that cannot be finished"). The identity was not changed.\n'],
  ];
  for (const [name, setup, line] of cases) {
    const w = world(t);
    present(w);
    setup(w);
    const before = listing(w.dir);
    const r = await identityRun(w, ['keychain'], { exec: withKeychain(w, 44) });
    assert.strictEqual(r.code, 1, `${name}: ${text(r.out)}`);
    assert.deepStrictEqual(r.out, [line], name);
    assert.deepStrictEqual(listing(w.dir), before, `${name}: the folder is byte-identical`);
    assert.ok(fs.existsSync(identityPaths.identityFile(w.dir)), name);
  }
});

test('engine identity refuses when the items folder cannot be read: only a missing one means nothing is held', async (t) => {
  const line = `engine: the items folder in the engine's folder cannot be read, so it is not known whether an item is held.${NOT_CHANGED}`;
  for (const which of ['hub', 'keychain']) {
    const w = world(t);
    writeAgentReport(w);
    if (which === 'keychain') fs.writeFileSync(identityPaths.identityFile(w.dir), JSON.stringify(exampleOf('github-identity.json')));
    fs.writeFileSync(path.join(w.dir, 'items'), 'not a folder'); // readdir fails with ENOTDIR, not ENOENT
    const before = listing(w.dir);
    // mutation: heldItems returning [] for any failure -> exit 0 and the identity changed
    const r = await identityRun(w, [which], { exec: withKeychain(w, 44) });
    assert.strictEqual(r.code, 1, `${which}: ${text(r.out)}`);
    assert.deepStrictEqual(r.out, [line], which);
    assert.deepStrictEqual(listing(w.dir), before, `${which}: the folder is byte-identical`);
  }
});

test('a plain file under items/ is not a held item', async (t) => {
  const w = world(t);
  writeAgentReport(w);
  fs.mkdirSync(path.join(w.dir, 'items'), { recursive: true });
  fs.writeFileSync(path.join(w.dir, 'items', 'notes.txt'), 'x');
  const r = await identityRun(w, ['hub']);
  assert.strictEqual(r.code, 0, text(r.out));
});

test('engine identity keychain says so when the keychain could not be asked', async (t) => {
  const w = world(t);
  fs.writeFileSync(identityPaths.identityFile(w.dir), JSON.stringify(exampleOf('github-identity.json')));
  const r = await identityRun(w, ['keychain'], { exec: withKeychain(w, 1) });
  assert.strictEqual(r.code, 0);
  assert.deepStrictEqual(r.out, ['github identity: the keychain. The keychain could not be asked whether it holds a fixed token (claude-tweaks-engine-github).\n']);
  assert.ok(!fs.existsSync(identityPaths.identityFile(w.dir)));
});

test('engine identity hub says when the engine\'s list of repositories cannot be read, not that it is empty', async (t) => {
  const w = world(t);
  writeAgentReport(w);
  fs.writeFileSync(path.join(w.dir, 'repositories.json'), '{ not json');
  const r = await identityRun(w, ['hub']);
  assert.strictEqual(r.code, 0, text(r.out));
  assert.ok(fs.existsSync(identityPaths.identityFile(w.dir)));
  assert.strictEqual(r.out.length, 2, text(r.out));
  assert.strictEqual(r.out[1], "The engine's list of repositories cannot be read: fix or remove repositories.json in the engine's folder, then type engine check in a checkout.\n");
  assert.ok(!text(r.out).includes('No repository is on'));
});

// ---- engine check's identity block (#6458) ----
// A test command's read of the token the sandbox denies: the block's last line is ok on the hub path and the keychain's.
const denyingTestCommand = async () => ({ outcome: 'failed', code: 44, output: 'head: Operation not permitted' });

test('engine check prints the identity block before the backlog rows', async (t) => {
  const w = world(t);
  w.permissions['engine-bot'] = 'write';
  const c = cli(w, { runTestCommand: denyingTestCommand });
  assert.strictEqual(await engine.run(['check'], c.deps), 0, text(c.out));
  const lines = text(c.out).split('\n');
  const at = lines.indexOf('github: engine-bot · fixed token from the keychain');
  assert.ok(at >= 0, text(c.out));
  assert.deepStrictEqual(lines.slice(at + 1, at + 5).map((l) => l.slice(0, 40).trim()), ["reads a commenter's permission", 'may merge to main', 'may write the claims branch', 'a test command cannot read the token']);
  assert.ok(lines.slice(at + 1, at + 5).every((l) => l.endsWith('ok')), text(c.out));
  assert.match(lines[at + 5], new RegExp(`^${SLUG}: \\d+ open single issues`), 'the backlog rows follow');
  assert.deepStrictEqual(w.writes, [], 'engine check writes nothing on GitHub');

  // the item form prints no block
  const item = cli(w, { runTestCommand: denyingTestCommand });
  await engine.run(['check', '#7'], item.deps);
  assert.ok(!item.out.some((l) => l.startsWith('github: ')), text(item.out));

  // a failed line makes the exit 1, though the backlog's own code is 0
  delete w.permissions['engine-bot'];
  const failed = cli(w, { runTestCommand: denyingTestCommand });
  assert.strictEqual(await engine.run(['check'], failed.deps), 1, text(failed.out));
  assert.ok(failed.out.some((l) => l.includes('could not be read: GitHub answered HTTP 404')), text(failed.out));
  assert.ok(failed.out.some((l) => l.startsWith(`${SLUG}: `)), 'the backlog rows are still printed');
});

test('AC7.2: engine check\'s stdout never holds the made-up token', async (t) => {
  for (const result of [{ outcome: 'failed', code: 1, output: 'head: Operation not permitted' }, { outcome: 'passed', code: 0, output: 'ghs_madeup123' }]) {
    const w = world(t, { hub: true });
    w.permissions['example-app[bot]'] = 'write';
    const file = identityPaths.tokenFile(w.dir, 'github.com', SLUG); // the origin remote is github.com's
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      v: 1, host: 'github.com', repo: SLUG, login: 'example-app[bot]', token: 'ghs_madeup123', expiresAt: new Date(w.now + 30 * 60 * 1000).toISOString(),
      permissions: { actions: 'read', checks: 'read', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write' },
    }), { mode: 0o600 });
    const c = cli(w, { runTestCommand: async () => result });
    const code = await engine.run(['check'], c.deps);
    assert.ok(c.out.includes('github: example-app[bot] · token from the hub · good for 30 min\n'), text(c.out));
    assert.ok(!text(c.out).includes('ghs_madeup123'), text(c.out));
    assert.strictEqual(code, result.outcome === 'passed' ? 1 : 0, text(c.out));
  }
});

test('engine identity with no argument or another word prints its usage and exits 2', async (t) => {
  for (const args of [[], ['other'], ['hub', 'keychain'], ['HUB']]) {
    const w = world(t);
    const before = listing(w.dir);
    const r = await identityRun(w, args);
    assert.strictEqual(r.code, 2, JSON.stringify(args));
    assert.deepStrictEqual(r.out, ['usage: engine identity hub|keychain\n']);
    assert.deepStrictEqual(listing(w.dir), before);
  }
});

test('AC10.1: engine once #N runs where the start try would fail', async (t) => {
  const w = world(t);
  const c = cli(w, { runTestCommand: async (o) => (/head -c 1|find-generic-password/.test(o.command) ? { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null } : w.testRunner(o)) });
  w.queue.push(edit());
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 0, text(c.out));
  assert.ok(w.events().some((e) => e.kind === 'planned' && e.item === 7), text(c.out));
});

// An item in its window after an acceptance (#6810): the checkpoint is what the real acceptance path wrote.
test('AC21.1: engine once hands out an item in its window: the turn runs the window pass for it and reads its comments once', async (t) => {
  const { w } = await accepted(t);
  const calls0 = w.calls.length;
  const c = cli(w);
  assert.strictEqual(await engine.run(['once'], c.deps), 0, text(c.out));
  const reads = w.calls.slice(calls0).filter((x) => x.args.some((a) => a === 'repos/acme/widgets/issues/7/comments'));
  assert.strictEqual(reads.length, 1, 'one comment read: the window pass');
});

test('AC21.2: the checkpoint the turn is handed is the verdict move\'s own write, and a window pass that reads no answer writes nothing', async (t) => {
  const { w } = await accepted(t);
  const cp = w.cp();
  assert.strictEqual(cp.verdict, 'accept');
  assert.strictEqual(cp.question, null);
  assert.strictEqual(cp.reviewed, true);
  assert.deepStrictEqual(cp.afterAccept.offers, ['change', 'take-out']);
  assert.ok(Date.parse(cp.afterAccept.until) > w.now, 'the window is in the future');
  assert.strictEqual(await engine.run(['once'], cli(w).deps), 0);
  assert.deepStrictEqual(w.cp(), cp);
});

test('AC21.3: an item in its window is not handed to the picker as a new candidate: no launch, no claim, the folder kept', async (t) => {
  const { w } = await accepted(t);
  const launches0 = w.launches.length;
  const calls0 = w.calls.length;
  const c = cli(w);
  assert.strictEqual(await engine.run(['once'], c.deps), 0, text(c.out));
  assert.strictEqual(w.launches.length, launches0, 'no worker launched');
  assert.ok(!w.calls.slice(calls0).some((x) => x.args.some((a) => /claims\/issue-7\.json/.test(String(a)))), 'no claim written');
  assert.ok(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')), 'the folder is kept');
  assert.ok(!c.out.some((l) => /^refused|held \(/.test(l)), text(c.out));
});

test('AC21.3: the loop\'s picker is offered no slot for an item in its window: its folder keeps it out', async (t) => {
  const { w } = await accepted(t);
  const offered = [];
  let picks = 0;
  // `may` is false, so the item folder is skipped before it is handed out and the loop reaches its picker with the folder still on disk
  const hook = {
    may: () => false, cooling: () => false, quiet: () => false, ended: () => {},
    pick: (free) => { picks++; offered.push(free('acme/widgets#7'), free('acme/widgets#8')); return null; },
    halt: () => picks >= 1,
  };
  const c = cli(w, { every: () => () => {} });
  await engine.engineMain({ deps: c.deps, out: (l) => c.out.push(`${l}\n`), dir: w.dir, slug: SLUG, host: 'github.com', numbers: [], boot: 'boot-A', said: true, loop: hook });
  assert.strictEqual(picks, 1, 'the picker was reached');
  assert.deepStrictEqual(offered, [false, true], 'the windowed item is not free to pick; an item with no folder is');
});

test('AC11.1: engine once writes no word, whether it ends at once or stays up for room', async (t) => {
  const done = world(t);
  done.queue.push(edit());
  const first = cli(done);
  assert.strictEqual(await engine.run(['once', '#7'], first.deps), 0, text(first.out));
  assert.ok(done.events().length > 0);
  assert.deepStrictEqual(done.events().filter((e) => e.kind === 'word'), []);

  const waiting = world(t);
  waiting.allowance({ weeklyLeft: 1 });
  waiting.queue.push(edit());
  let minutes = 0;
  const second = cli(waiting, { sleep: async () => { minutes++; waiting.tick(60000); if (minutes === 3) waiting.allowance(); } });
  assert.strictEqual(await engine.run(['once', '#7'], second.deps), 0, text(second.out));
  assert.ok(minutes >= 3, 'it stayed up across minutes');
  assert.deepStrictEqual(waiting.events().filter((e) => e.kind === 'word'), []);
});

test('AC11.1: engine status --not-taken prints one line per session-lane item and exits 0', async (t) => {
  const w = world(t);
  require(path.join(LIB, 'engine', 'paths')).addRepository(w.dir, SLUG);
  w.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'size:medium', 'auto:build'] }));
  const c = cli(w);
  assert.strictEqual(await engine.run(['status', '--not-taken'], c.deps), 0, text(c.out));
  assert.deepStrictEqual(c.out, ['  acme/widgets #8   not small\n']);
});

test('AC11.2: engine status --other prints the usage and exits 2', async (t) => {
  const c = cli(world(t));
  assert.strictEqual(await engine.run(['status', '--other'], c.deps), 2);
  assert.deepStrictEqual(c.out, ['usage: engine status [--not-taken | --order N | --order owner/name#N]\n']);
});

// ---- #7026: engine status --order ----

const ORDER_USAGE = 'usage: engine status [--order N | --order owner/name#N]\n';
const STATUS_USAGE = 'usage: engine status [--not-taken | --order N | --order owner/name#N]\n';

test('AC8.1: engine status --order abc and a bare --order print the usage line and exit 2', async (t) => {
  for (const args of [['status', '--order', 'abc'], ['status', '--order'], ['status', '--order', '0'], ['status', '--order', '99999999999'], ['status', '--order', 'a/b#0']]) {
    const c = cli(world(t));
    assert.strictEqual(await engine.run(args, c.deps), 2, args.join(' '));
    assert.deepStrictEqual(c.out, [ORDER_USAGE], args.join(' '));
  }
});

test('engine status with an unknown flag, --order beside --not-taken, or extra arguments prints the whole usage line with --not-taken', async (t) => {
  for (const args of [['status', '--other'], ['status', '--order', '7', '--not-taken'], ['status', '--not-taken', '--order', '7'], ['status', '--order', '7', 'x'], ['status', '--order=7']]) {
    const c = cli(world(t));
    assert.strictEqual(await engine.run(args, c.deps), 2, args.join(' '));
    assert.deepStrictEqual(c.out, [STATUS_USAGE], args.join(' '));
  }
});

test('a bare N with two repositories on the list asks for the long form and exits 2; with none it says so too', async (t) => {
  const w = world(t);
  const paths = require(path.join(LIB, 'engine', 'paths'));
  const none = cli(w);
  assert.strictEqual(await engine.run(['status', '--order', '7000'], none.deps), 2);
  assert.deepStrictEqual(none.out, ["engine status --order: the engine's list holds 0 repositories; name one as --order owner/name#N\n"]);
  paths.addRepository(w.dir, SLUG);
  paths.addRepository(w.dir, 'thn-inc/dispatch');
  const c = cli(w);
  assert.strictEqual(await engine.run(['status', '--order', '#7000'], c.deps), 2);
  assert.deepStrictEqual(c.out, ["engine status --order: the engine's list holds 2 repositories; name one as --order owner/name#N\n"]);
});

test('engine status --order owner/name#N reads that repository and says its long form', async (t) => {
  const w = world(t);
  const paths = require(path.join(LIB, 'engine', 'paths'));
  paths.addRepository(w.dir, SLUG);
  paths.addRepository(w.dir, 'thn-inc/dispatch');
  const c = cli(w);
  assert.strictEqual(await engine.run(['status', '--order', `${SLUG}#7`], c.deps), 1);
  assert.deepStrictEqual(c.out, ['acme/widgets #7 is not an order: it has no parts\n']);
});
