'use strict';
// The command (#6384, Task 9): `engine once` over the step machine, with the world of engine-world.js behind injected deps.
// The lock, the hand-over, the allowance gate, the named list, the signals. One test runs the real file as a child.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readText } = require('../../helpers/read-skill');
const { chmodDenialSkip } = require('../../helpers/root');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE_JS = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'engine.js');
const engine = require(ENGINE_JS);
const lock = require(path.join(LIB, 'engine', 'lock'));
const { world, cliDeps: cli, cardText, goodIssue, SLUG } = require('./engine-world');

const edit = (text = 'x') => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`), card: cardText('done') });
const text = (out) => out.join('');

test('AC7.1: no allowance file and no --unchecked prints the storyboard 12 refusal and starts no worker', async (t) => {
  const w = world(t, { allowance: false });
  const { deps, out } = cli(w);
  const code = await engine.run(['once', '#7'], deps);
  assert.strictEqual(code, 1);
  assert.strictEqual(text(out), 'refused: no allowance file. The engine cannot see how much room account primary has.\nRun it anyway, against your own share:  engine once #7 --unchecked\n');
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(w.blobs.size, 0, 'nothing was claimed');
  for (const f of ['lock', 'named-items.json', 'repositories.json', 'events.jsonl']) assert.ok(!fs.existsSync(path.join(w.dir, f)), `${f} was left`);
  // several named: the command to run them anyway names them all; an unreadable file and one with no reserve count as no file
  const a = cli(w);
  fs.writeFileSync(path.join(w.dir, 'allowance.json'), '{ not json');
  assert.strictEqual(await engine.run(['once', '#7', '8'], a.deps), 1);
  assert.ok(text(a.out).endsWith('engine once #7 #8 --unchecked\n'));
  const b = cli(w);
  fs.writeFileSync(path.join(w.dir, 'allowance.json'), JSON.stringify({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, readAt: new Date(w.now).toISOString() }));
  assert.strictEqual(await engine.run(['once', '#7'], b.deps), 1);
  // a stale file is not a refusal: the item waits
  const c = cli(w, { sleep: async () => { c.state.handler('SIGINT'); } });
  w.allowance({ readAt: new Date(w.now - 30 * 60000).toISOString() });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 130);
  assert.ok(!text(c.out).startsWith('refused'));
});

test('AC7.2: --unchecked runs it', async (t) => {
  const w = world(t, { allowance: false });
  w.queue.push(edit());
  const { deps, out } = cli(w);
  const code = await engine.run(['once', '#7', '--unchecked'], deps);
  assert.strictEqual(code, 0, text(out));
  assert.strictEqual(w.launches.length, 1);
  assert.ok(text(out).startsWith('no engine is running on this machine: this terminal is the engine until it exits\n'));
  assert.strictEqual(w.cp().tested, true);
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'repositories.json'))), [SLUG]);
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released at the end');
});

test('AC9.1: when an engine already runs, engine once #N prints exactly one line and exits', async (t) => {
  const w = world(t);
  w.alivePids.add(7777);
  assert.strictEqual(lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) }).held, true);
  const { deps, out } = cli(w);
  const code = await engine.run(['once', '#7', '--unchecked'], deps);
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(out, ['handed to the running engine (since 10:00) · it is next in acme/widgets · watch it with `engine status`\n']);
  const requests = fs.readdirSync(path.join(w.dir, 'requests'));
  assert.strictEqual(requests.length, 1);
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'requests', requests[0]))), { repo: SLUG, numbers: [7], unchecked: true });
  assert.strictEqual(w.blobs.size, 0, 'no claim');
  assert.strictEqual(w.launches.length, 0);
  assert.ok(!fs.existsSync(path.join(w.dir, 'items')));
  assert.ok(fs.existsSync(path.join(w.dir, 'lock')), 'the running engine keeps its lock');
});

test('engine once --unchecked with no item while an engine runs prints one line, which says the flag was not taken', async (t) => {
  const w = world(t);
  w.alivePids.add(7777);
  lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '--unchecked'], deps), 0);
  assert.strictEqual(out.length, 1);
  assert.ok(/^an engine is already running on this machine \(since 10:00\)/.test(out[0]) && out[0].includes('--unchecked was not taken') && out[0].split('\n').length === 2, out[0]);
  const plain = cli(w);
  await engine.run(['once'], plain.deps);
  assert.ok(!plain.out[0].includes('--unchecked'));
  assert.ok(!fs.existsSync(path.join(w.dir, 'requests')));
});

test('engine once with no item while an engine runs prints one line and exits', async (t) => {
  const w = world(t);
  w.alivePids.add(7777);
  lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) });
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once'], deps), 0);
  assert.strictEqual(out.length, 1);
  assert.ok(/^an engine is already running on this machine \(since 10:00\)/.test(out[0]) && out[0].endsWith('\n'));
  assert.ok(!fs.existsSync(path.join(w.dir, 'requests')), 'no request without an item');
});

test('a request written to requests/ is picked up by the engine between steps and consumed once', async (t) => {
  const w = world(t);
  w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
  w.queue.push({ ...edit('one'), act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// one\n'); lock.writeRequest({ dir: w.dir, request: { repo: SLUG, numbers: [8], unchecked: false }, now: () => new Date(w.now) }); } });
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
  w.testQueue.push({ act: () => lock.writeRequest({ dir: w.dir, request: { repo: SLUG, numbers: [8], unchecked: false }, now: () => new Date(w.now) }) });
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
  w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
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
  // typed again with nothing left: it holds nothing and exits at once
  const third = cli(w);
  assert.strictEqual(await engine.run(['once'], third.deps), 0);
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
  assert.strictEqual(w.cp().tested, true);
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
      if (minutes === 1) { lock.writeRequest({ dir: w.dir, request: { repo: SLUG, numbers: [8], unchecked: false }, now: () => new Date(w.now) }); w.allowance(); }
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
  assert.strictEqual(w.cp().tested, true);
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

test('a held item is not run again, and the engine exits 0 with nothing left', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit(), card: cardText('gap', { open: 'Which?', reading: 'this' }) });
  const first = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], first.deps), 0, 'a hold is a stop that names its reason, not a fault');
  assert.ok(text(first.out).includes('held (gap)'));
  const second = cli(w);
  assert.strictEqual(await engine.run(['once'], second.deps), 0);
  assert.strictEqual(w.launches.length, 1);
});

test('a held item named again says why it is held, exit 1; a tested one says so, exit 0; neither runs again', async (t) => {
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
  assert.strictEqual(await engine.run(['once', '#7'], done.deps), 0);
  assert.deepStrictEqual(done.out.slice(1), ['#7 already passed Test; a later part goes on from here\n']);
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
const testedEvent = (e) => e.kind === 'finished' && e.step === 'affected';
const gapCard = () => ({ ...edit(), card: cardText('gap', { open: 'Which?', reading: 'this' }) });

test('a kill between the write that holds or ends an item and its event: a bare engine once writes the event once and starts nothing', async (t) => {
  for (const [isLast, key, queue] of [[heldEvent, 'held', gapCard], [testedEvent, 'tested', edit]]) {
    const w = world(t);
    w.queue.push(queue());
    const pending = await killedAtLastEvent(t, w, isLast);
    assert.ok(w.cp()[key]);
    const before = [w.launches.length, w.testRuns.length, w.reads.length];
    const bare = cli(w);
    assert.strictEqual(await engine.run(['once'], bare.deps), 0, text(bare.out));
    assert.deepStrictEqual(w.events().slice(-1), [pending], key);
    assert.strictEqual(w.cp().pending, undefined);
    assert.deepStrictEqual([w.launches.length, w.testRuns.length, w.reads.length], before, 'nothing is started or read');
    assert.strictEqual(await engine.run(['once'], cli(w).deps), 0);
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
    assert.deepStrictEqual(d.out.slice(1).map((l) => l.startsWith('aab-2: ')), [true], text(d.out));
  }
});

test('the claim carries this machine\'s id, so an engine restarted under another machine name adopts its claim', async (t) => {
  const real = require(path.join(LIB, 'engine', 'claim')).claimIssue;
  const w = world(t);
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

test('engine once --unchecked with no item covers what this run takes with no number typed, and is saved nowhere', async (t) => {
  const noFile = () => world(t, { allowance: false });
  const list = (w, ...numbers) => fs.writeFileSync(path.join(w.dir, 'named-items.json'), JSON.stringify(numbers.map((number) => ({ repo: SLUG, number, unchecked: false, taken: false }))));
  const stopping = (w, extra = {}) => { const c = cli(w, { sleep: async () => { c.state.handler('SIGINT'); }, ...extra }); return c; };
  // an untaken named item
  const w = noFile();
  list(w, 7);
  const plain = stopping(w);
  assert.strictEqual(await engine.run(['once'], plain.deps), 130, 'without it, it waits');
  w.queue.push(edit());
  const a = stopping(w);
  assert.strictEqual(await engine.run(['once', '--unchecked'], a.deps), 0, text(a.out));
  assert.strictEqual(w.cp().tested, true);
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'named-items.json'))).map((e) => [e.unchecked, e.taken]), [[false, true]]);
  // a checkpoint; the next run knows nothing of it
  const w2 = world(t);
  const begun = cli(w2);
  w2.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => begun.state.handler('SIGINT') });
  assert.strictEqual(await engine.run(['once', '#7'], begun.deps), 130);
  fs.rmSync(path.join(w2.dir, 'allowance.json'));
  const b = stopping(w2);
  w2.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => b.state.handler('SIGINT') });
  assert.strictEqual(await engine.run(['once', '--unchecked'], b.deps), 130);
  assert.strictEqual(w2.launches.length, 2);
  assert.strictEqual(await engine.run(['once'], stopping(w2).deps), 130);
  assert.strictEqual(w2.launches.length, 2, 'a later run waits for the file');
  // a number typed elsewhere keeps its own word: a request that waited, and one that comes while the run goes on
  const w3 = noFile();
  otherItem(w3);
  list(w3, 7);
  w3.queue.push({ ...edit(), act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// 7\n'); request(w3, { numbers: [8] }); } });
  const c = stopping(w3);
  assert.strictEqual(await engine.run(['once', '--unchecked'], c.deps), 130);
  assert.deepStrictEqual(w3.launches.map((l) => l.name), ['build-7-1'], text(c.out));
  const w4 = noFile();
  list(w4, 7);
  request(w4, { numbers: [7] });
  assert.strictEqual(await engine.run(['once', '--unchecked'], stopping(w4).deps), 130);
  assert.strictEqual(w4.launches.length, 0);
  // and keeps it on a later turn of the same command: #8 was queued behind #7 when the engine let go
  const w6 = noFile();
  otherItem(w6);
  list(w6, 7);
  w6.queue.push({ outcome: 'died', reason: 'launch-error', card: null, act: () => request(w6, { numbers: [8] }) }, edit('seven'), edit('eight'));
  let offs = 0;
  const e = stopping(w6, { onSignal: (handler) => { e.state.handler = handler; return () => { if (offs++ === 0) request(w6, { numbers: [9] }); }; } });
  assert.strictEqual(await engine.run(['once', '--unchecked'], e.deps), 130, text(e.out));
  assert.deepStrictEqual(w6.launches.map((l) => l.name), ['build-7-1', 'build-7-2'], text(e.out));
  // with a number typed, it is that number's alone
  const w5 = noFile();
  otherItem(w5);
  list(w5, 8);
  w5.queue.push(edit());
  assert.strictEqual(await engine.run(['once', '#7', '--unchecked'], stopping(w5).deps), 130);
  assert.deepStrictEqual(w5.launches.map((l) => l.name), ['build-7-1']);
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
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'requests', request))), { repo: SLUG, numbers: [7], unchecked: false, host: 'ghe.test' });
  // a github.com engine takes the request, and leaves the item: no read, no claim, no worker, the entry not taken
  w.alivePids.clear();
  const named = () => JSON.parse(readText(path.join(w.dir, 'named-items.json')));
  for (let i = 0; i < 2; i++) {
    const hub = cli(w);
    assert.strictEqual(await engine.run(['once'], hub.deps), 1, text(hub.out));
    assert.ok(text(hub.out).includes('named on ghe.test'), text(hub.out));
    assert.deepStrictEqual(named(), [{ repo: SLUG, number: 7, unchecked: false, taken: false, host: 'ghe.test' }]);
  }
  assert.deepStrictEqual([w.reads, w.blobs.size, w.launches.length], [[], 0, 0]);
  // its own host's engine works it; named again on github.com it is github.com's
  w.queue.push(edit());
  assert.strictEqual(await engine.run(['once'], cli(w, onGhe).deps), 0);
  assert.strictEqual(w.cp().tested, true);
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 0);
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
  assert.strictEqual(w.cp().tested, true, 'the typed-in item was worked');
  // the same checkpoint from a github.com checkout is taken as github.com's
  const w2 = world(t);
  fs.mkdirSync(path.join(w2.dir, 'items', 'other-5'), { recursive: true });
  fs.writeFileSync(path.join(w2.dir, 'items', 'other-5', 'checkpoint.json'), JSON.stringify({ ...JSON.parse(readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: 'acme/other#5', held: { reason: 'gap', text: 'q' } }));
  const hub = cli(w2);
  assert.strictEqual(await engine.run(['once'], hub.deps), 0, text(hub.out));
});

const otherItem = (w) => w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
const request = (w, req) => lock.writeRequest({ dir: w.dir, request: { repo: SLUG, unchecked: false, ...req }, now: () => new Date(w.now) });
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

test('--unchecked is kept per named item: a checked one waits for a file, an unchecked one runs without, before and after its checkpoint', async (t) => {
  const w = world(t);
  otherItem(w);
  let calls = 0;
  const gone = () => fs.rmSync(path.join(w.dir, 'allowance.json'), { force: true });
  request(w, { numbers: [8], unchecked: true });
  w.queue.push(edit('eight'), edit('seven'));
  const { deps, out, state } = cli(w, { onSignal: (handler) => { state.handler = handler; gone(); return () => {}; }, sleep: async () => { calls++; w.allowance(); } });
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.strictEqual(calls, 1, '#7 waited for a file');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['build-8-1', 'build-7-1'], '#8 ran first, without one');
  // an item found by its checkpoint keeps its own word
  for (const unchecked of [true, false]) {
    const w2 = world(t);
    const stopped = cli(w2);
    w2.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => stopped.state.handler('SIGINT') });
    assert.strictEqual(await engine.run(['once', '#7', ...(unchecked ? ['--unchecked'] : [])], stopped.deps), 130);
    fs.rmSync(path.join(w2.dir, 'allowance.json'));
    w2.queue.push(edit());
    const again = cli(w2, { sleep: async () => { again.state.handler('SIGINT'); } });
    assert.strictEqual(await engine.run(['once'], again.deps), unchecked ? 0 : 130, text(again.out));
    assert.strictEqual(w2.launches.length, unchecked ? 2 : 1);
  }
});

test('a stop seen when an item ends: the next one is not tried', async (t) => {
  const w = world(t);
  otherItem(w);
  w.queue.push(edit('seven'));
  const { deps, state } = cli(w);
  w.testQueue.push({ act: () => state.handler('SIGINT') });
  assert.strictEqual(await engine.run(['once', '#7', '#8'], deps), 130);
  assert.strictEqual(w.cp().tested, true);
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
  fs.writeFileSync(path.join(w.dir, 'named-items.json'), JSON.stringify([{ repo: SLUG, number: 7, unchecked: false, taken: false }]));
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
  assert.strictEqual(w.cp().tested, true);
  const later = cli(w);
  assert.strictEqual(await engine.run(['once'], later.deps), 0, text(later.out));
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
  assert.strictEqual(w.cp().tested, true);
  assert.deepStrictEqual(fs.readdirSync(path.join(w.dir, 'requests')), []);
  // the engine read its requests for the last time, and then one was written before it let go
  const w2 = world(t);
  otherItem(w2);
  w2.queue.push(edit('seven'), edit('eight'));
  let wrote = false;
  const b = cli(w2, { onSignal: () => () => { if (!wrote) { wrote = true; request(w2, { numbers: [8] }); } } });
  assert.strictEqual(await engine.run(['once', '#7'], b.deps), 0, text(b.out));
  assert.ok(text(b.out).includes('#8 admitted'));
  assert.deepStrictEqual(fs.readdirSync(path.join(w2.dir, 'requests')), []);
  assert.strictEqual(b.out.filter((l) => l.startsWith('no engine is running')).length, 1);
  // the same race with no allowance file: refused, nothing of the request stays for a later engine
  const w3 = world(t, { allowance: false });
  w3.alivePids.add(7777);
  const held3 = lock.acquire({ dir: w3.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w3.now) });
  let looks3 = 0;
  const c = cli(w3, { now: () => { looks3++; if (looks3 === 2) lock.release({ dir: w3.dir, pid: 7777, bootId: 'boot-A', nonce: held3.nonce }); return new Date(w3.now); } });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 1);
  assert.ok(text(c.out).startsWith('refused: no allowance file'));
  assert.deepStrictEqual(fs.readdirSync(path.join(w3.dir, 'requests')), []);
});

test('a request handed to a command that is about to refuse is taken when it lets go; the refused command starts nothing for its own item', async (t) => {
  const w = world(t, { allowance: false });
  otherItem(w);
  w.queue.push(edit('eight'));
  const late = (extra) => {
    const c = cli(w, { stdout: (line) => { c.out.push(line); if (/^refused/.test(line)) request(w, extra); } });
    return c;
  };
  const a = late({ numbers: [8], unchecked: true });
  assert.strictEqual(await engine.run(['once', '#7'], a.deps), 1, text(a.out));
  assert.ok(text(a.out).startsWith('refused: no allowance file') && text(a.out).includes('#8 admitted'));
  assert.strictEqual(a.out.filter((l) => l.startsWith('no engine is running')).length, 1);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['build-8-1']);
  assert.deepStrictEqual(takenOf(w), [[8, true]], '#7 was not saved');
  assert.deepStrictEqual(fs.readdirSync(path.join(w.dir, 'requests')), []);
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')));
  // its own item, begun unchecked earlier, stays where it is
  const w2 = world(t, { allowance: false });
  otherItem(w2);
  const begun = cli(w2);
  w2.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => begun.state.handler('SIGINT') });
  assert.strictEqual(await engine.run(['once', '#7', '--unchecked'], begun.deps), 130);
  const b = cli(w2, { stdout: (line) => { b.out.push(line); if (/^refused/.test(line)) request(w2, { numbers: [9], unchecked: true }); } });
  await engine.run(['once', '#7'], b.deps);
  assert.strictEqual(w2.launches.length, 1, text(b.out));
  assert.deepStrictEqual(fs.readdirSync(path.join(w2.dir, 'requests')), []);
  // unless the request names it: that command was typed after
  w2.queue.push(edit('seven'));
  const c = cli(w2, { stdout: (line) => { c.out.push(line); if (/^refused/.test(line)) request(w2, { numbers: [7], unchecked: true }); } });
  await engine.run(['once', '#7'], c.deps);
  assert.strictEqual(w2.cp().tested, true, text(c.out));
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
  assert.deepStrictEqual([code, turns], [0, 2], text(out));
});

test('realDeps carries every seam run uses, and the verbs are a table', () => {
  for (const key of ['stdout', 'guardOutput', 'cwd', 'env', 'exec', 'createGithub', 'pid', 'bootId', 'alive', 'now', 'sleep', 'onSignal']) assert.ok(key in engine.realDeps, key);
  for (const v of ['once', 'status', 'pause', 'resume', 'check']) assert.ok(Object.hasOwn(engine.VERBS, v), v);
  assert.strictEqual(typeof engine.VERBS.once.run, 'function');
  assert.strictEqual(typeof engine.VERBS.once.usage, 'string');
});
