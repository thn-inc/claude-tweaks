'use strict';
// The account pick at each Build and Review step (#6556): with a picker in the item runner's deps, the step asks it for the
// account before each worker, launches the worker with the picked CLAUDE_CONFIG_DIR, and names the account on the step's
// events, its tally and its checkpoint worker record; `none` is an item-scope tokens wait, any other failure a setup wait.
// Without a picker the allowance is read as before. Every picker here is a fake: no test runs the real cc-router.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const { pickGate } = require(path.join(LIB, 'engine', 'item-state'));
const { checkLaunch } = require(path.join(LIB, 'engine', 'worker'));
const { readTally } = require(path.join(LIB, 'engine', 'tally'));
const events = require(path.join(LIB, 'engine', 'events'));
const { world, runWith, cardText } = require('./engine-world');

const go = (w, extra) => runWith(w, runItem, extra);
const edit = (text = 'x', card = cardText('done')) => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`), card });
const kinds = (w) => w.events().map((e) => e.kind);
const modelOf = (v) => String(v).split('/')[0]; // run-item.js's splitModel(v).model
const stepEvents = (w, station, step) => w.events().filter((e) => e.station === station && e.step === step && ['started', 'finished', 'interrupted'].includes(e.kind));

// A picker of the engine's shape: each pick records its model and takes the next answer.
function fakePicker(answers) {
  const models = [];
  const queue = [...answers];
  return { models, pick(model) { models.push(model); return queue.shift(); } };
}
const cfg = (w, name) => path.join(w.root, `cfg-${name}`);
const account = (w, name) => ({ account: name, configDir: cfg(w, name) });

test('pickGate is exported beside allowanceGate', () => {
  assert.strictEqual(typeof pickGate, 'function');
});

test('AC1.1: each step runs on the account picked for it, and its events, tally and launch name that account', async (t) => {
  const w = world(t);
  const picker = fakePicker([account(w, 'a1'), account(w, 'a2')]);
  w.queue.push(edit());
  const r = await go(w, { deps: { picker } });
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.launches[0].opts.env.CLAUDE_CONFIG_DIR, cfg(w, 'a1'));
  assert.strictEqual(w.reviewLaunches[0].opts.env.CLAUDE_CONFIG_DIR, cfg(w, 'a2'));
  assert.strictEqual(w.launches[0].opts.account, 'a1');
  assert.strictEqual(w.reviewLaunches[0].opts.account, 'a2');
  const build = stepEvents(w, 'build', 'implement');
  assert.deepStrictEqual(build.map((e) => [e.kind, e.account]), [['started', 'a1'], ['finished', 'a1']]);
  const review = stepEvents(w, 'review', 'read');
  assert.deepStrictEqual(review.map((e) => [e.kind, e.account]), [['started', 'a2'], ['finished', 'a2']]);
  const header = (l) => readTally(path.join(l.opts.outDir, `${l.name}.tally.jsonl`)).header.account;
  assert.strictEqual(header(w.launches[0]), 'a1');
  assert.strictEqual(header(w.reviewLaunches[0]), 'a2');
  // AC8.1: no config folder reaches the log or the checkpoint
  const log = readText(path.join(w.dir, 'events.jsonl'));
  for (const name of ['a1', 'a2']) assert.ok(!log.includes(cfg(w, name)), `events.jsonl holds ${cfg(w, name)}`);
  assert.ok(!JSON.stringify(w.cp()).includes('cfg-'), 'the checkpoint holds no config folder');
  // AC5.1: the model each pick was asked for is the one the step launches with
  const models = w.cp().models;
  assert.deepStrictEqual(picker.models, [modelOf(models.implement), modelOf(models.read)]);
  assert.deepStrictEqual(picker.models, [w.launches[0].opts.model, w.reviewLaunches[0].opts.model]);
});

test('AC2.1, AC2.2: no account with room is an item-scope tokens wait at the step; a later pick with an account runs it', async (t) => {
  const w = world(t);
  const reason = 'every account is past its weekly threshold';
  const r = await go(w, { deps: { picker: fakePicker([{ none: reason }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'tokens']);
  assert.strictEqual(w.launches.length, 0);
  const waits = w.events().filter((e) => e.kind === 'waiting');
  assert.strictEqual(waits.length, 1);
  assert.ok(waits[0].text.includes(reason), waits[0].text);
  assert.deepStrictEqual([waits[0].item, waits[0].station, waits[0].step], [7, 'build', 'implement']);
  w.queue.push(edit());
  const again = await go(w, { deps: { picker: fakePicker([account(w, 'a1'), account(w, 'a1')]) } });
  assert.strictEqual(again.end, 'reviewed');
  assert.strictEqual(w.launches.length, 1);
});

test('AC3.1, AC3.2: a pick that fails is a setup wait naming the failure, and starts no worker', async (t) => {
  const w = world(t);
  const fault = 'cc-router engine account exited 1: settings unreadable';
  const r = await go(w, { deps: { picker: fakePicker([{ fault }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.launches.length, 0);
  assert.ok(!kinds(w).includes('started'));
  const wait = w.events().find((e) => e.kind === 'waiting');
  assert.ok(wait.text.includes(fault), wait.text);
});

test('none, a fault, none again, then an account: the item has one wait open at each point, never a tokens and a setup wait together', async (t) => {
  const w = world(t);
  const open = () => Object.keys(events.readWaiting(w.dir)).map((k) => k.split(':')[0]).sort(); // the open waits' scope kinds
  const fault = 'cc-router engine account exited 1: settings unreadable';
  let r = await go(w, { deps: { picker: fakePicker([{ none: 'no room' }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'tokens']);
  assert.deepStrictEqual(open(), ['item']);
  r = await go(w, { deps: { picker: fakePicker([{ fault }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.deepStrictEqual(open(), ['setup']);
  r = await go(w, { deps: { picker: fakePicker([{ none: 'no room' }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'tokens']);
  assert.deepStrictEqual(open(), ['item']);
  w.queue.push(edit());
  r = await go(w, { deps: { picker: fakePicker([account(w, 'a1'), account(w, 'a1')]) } });
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(open(), []);
});

test('AC4.1: with no picker the allowance is still read: no room waits tokens', async (t) => {
  const w = world(t);
  w.allowance({ weeklyLeft: 5 });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'tokens']);
  assert.strictEqual(w.launches.length, 0);
  assert.ok(w.events().filter((e) => e.kind === 'waiting').every((e) => e.account === 'primary'), 'a no-picker wait names the engine\'s own account');
});

test('AC7.1: with a picker the allowance file does not hold the item back: admitted, and both steps run on the picked account', async (t) => {
  const w = world(t);
  w.allowance({ weeklyLeft: 1 });
  w.queue.push(edit());
  const r = await go(w, { deps: { picker: fakePicker([account(w, 'a1'), account(w, 'a1')]) } });
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.launches[0].opts.env.CLAUDE_CONFIG_DIR, cfg(w, 'a1'));
  assert.strictEqual(w.reviewLaunches[0].opts.env.CLAUDE_CONFIG_DIR, cfg(w, 'a1'));
});

test('AC8.1: a path of the engine folder in a pick failure reaches the event as <engine folder>', async (t) => {
  const w = world(t);
  const r = await go(w, { deps: { picker: fakePicker([{ fault: `settings at ${path.join(w.dir, 'x')} unreadable` }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  const wait = w.events().find((e) => e.kind === 'waiting');
  assert.ok(wait.text.includes(path.join('<engine folder>', 'x')), wait.text);
  assert.ok(!wait.text.includes(w.dir), wait.text);
});

test('a restart in Build: the interrupted event names the dead worker\'s account, and the repeat runs on a new pick', async (t) => {
  const w = world(t);
  await new Promise((resolve) => {
    w.queue.push({ ...edit('partial'), hang: true, onHang: () => resolve(), card: null });
    go(w, { deps: { picker: fakePicker([account(w, 'a1')]) } }); // never settles: the engine is killed in the worker
  });
  assert.strictEqual(w.cp().worker.account, 'a1');
  assert.ok(!JSON.stringify(w.cp()).includes('cfg-'), 'the worker record holds the account, never its folder');
  w.pid = 5252; // a second engine
  w.queue.push(edit('after'));
  const picker = fakePicker([account(w, 'a2'), account(w, 'a2')]);
  const r = await go(w, { deps: { picker } });
  assert.strictEqual(r.end, 'reviewed');
  const build = stepEvents(w, 'build', 'implement');
  assert.deepStrictEqual(build.map((e) => [e.kind, e.account]), [['started', 'a1'], ['interrupted', 'a1'], ['started', 'a2'], ['finished', 'a2']]);
  assert.strictEqual(build[1].reason, 'engine-restart');
  assert.strictEqual(w.launches[1].opts.env.CLAUDE_CONFIG_DIR, cfg(w, 'a2'));
});

const SECONDARY = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: '/some/secondary' };

test('AC2, AC4: a primary pick launches with no CLAUDE_CONFIG_DIR even when the engine runs under another account, and names the account', async (t) => {
  const w = world(t);
  const picker = fakePicker([{ account: 'primary-account', configDir: null }, { account: 'primary-account', configDir: null }]);
  w.queue.push(edit());
  const r = await go(w, { deps: { picker, env: SECONDARY } });
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(Object.hasOwn(w.launches[0].opts.env, 'CLAUDE_CONFIG_DIR'), false);
  assert.strictEqual(Object.hasOwn(w.reviewLaunches[0].opts.env, 'CLAUDE_CONFIG_DIR'), false);
  assert.strictEqual(w.launches[0].opts.env.PATH, process.env.PATH);
  assert.strictEqual(w.launches[0].opts.account, 'primary-account');
  const started = stepEvents(w, 'build', 'implement').filter((e) => e.kind === 'started');
  assert.ok(started.length > 0);
  for (const e of started) { assert.strictEqual(e.account, 'primary-account'); assert.ok(!Object.hasOwn(e, 'configDir')); }
  const log = readText(path.join(w.dir, 'events.jsonl'));
  assert.ok(!log.includes('configDir') && !log.includes('/some/secondary'));
});

test('AC4: a primary pick\'s worker record names the account and holds no configDir', async (t) => {
  const w = world(t);
  await new Promise((resolve) => {
    w.queue.push({ ...edit('partial'), hang: true, onHang: () => resolve(), card: null });
    go(w, { deps: { picker: fakePicker([{ account: 'primary-account', configDir: null }]), env: SECONDARY } }); // never settles
  });
  assert.strictEqual(w.cp().worker.account, 'primary-account');
  assert.ok(!Object.hasOwn(w.cp().worker, 'configDir'));
  assert.ok(!JSON.stringify(w.cp()).includes('/some/secondary'));
});

test('AC2: with no env in the deps (as engine.js runs it), a primary pick copies the process env minus CLAUDE_CONFIG_DIR', async (t) => {
  const had = Object.hasOwn(process.env, 'CLAUDE_CONFIG_DIR');
  const before = process.env.CLAUDE_CONFIG_DIR;
  t.after(() => { if (had) process.env.CLAUDE_CONFIG_DIR = before; else delete process.env.CLAUDE_CONFIG_DIR; });
  process.env.CLAUDE_CONFIG_DIR = '/some/secondary';
  const w = world(t);
  w.queue.push(edit());
  const r = await go(w, { deps: { picker: fakePicker([{ account: 'primary-account', configDir: null }, { account: 'primary-account', configDir: null }]) } });
  assert.strictEqual(r.end, 'reviewed');
  for (const l of [w.launches[0], w.reviewLaunches[0]]) {
    assert.strictEqual(Object.hasOwn(l.opts.env, 'CLAUDE_CONFIG_DIR'), false);
    assert.strictEqual(l.opts.env.PATH, process.env.PATH);
  }
});

test('AC2: a folder pick still launches with exactly that CLAUDE_CONFIG_DIR over the engine\'s own', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const r = await go(w, { deps: { picker: fakePicker([account(w, 'a1'), account(w, 'a1')]), env: SECONDARY } });
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.launches[0].opts.env.CLAUDE_CONFIG_DIR, cfg(w, 'a1'));
  assert.strictEqual(w.reviewLaunches[0].opts.env.CLAUDE_CONFIG_DIR, cfg(w, 'a1'));
});

const POSIX = { skip: process.platform === 'win32' && 'the sandbox path rules are POSIX: a Windows path is refused before any launch' };
test('a picked folder inside the working copy is refused by the launch check: a setup wait, and no worker runs', POSIX, async (t) => {
  const w = world(t);
  // the real launch check in front of the fake worker, as launchWorker makes it
  const launchWorker = (o, d) => { checkLaunch({ ...o, platform: 'darwin' }, { sandboxExecPresent: () => true }); return w.launch(o, d); };
  const r = await go(w, { deps: { launchWorker, picker: fakePicker([{ account: 'a1', configDir: w.workDir }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.launches.length, 0);
  const wait = w.events().find((e) => e.kind === 'waiting');
  assert.match(wait.text, /CLAUDE_CONFIG_DIR must/);
  // the refused try is closed on the picked account, and the folder never reaches the log unscrubbed
  const build = stepEvents(w, 'build', 'implement');
  assert.deepStrictEqual(build.map((e) => [e.kind, e.account]), [['started', 'a1'], ['interrupted', 'a1']]);
  assert.strictEqual(wait.account, 'a1', 'a wait inside a picked step names the picked account');
  assert.ok(!wait.text.includes(w.workDir), wait.text);
  assert.ok(!readText(path.join(w.dir, 'events.jsonl')).includes(w.workDir), 'no event holds the working copy path unscrubbed');
});

// ---- a picker that misbehaves, and a pick that fails at Review ----

for (const [label, picker, why] of [
  ['throws', () => ({ pick() { throw new Error('the picker broke'); } }), 'the picker broke'],
  ['answers {}', () => ({ pick: () => ({}) }), 'the picker gave no answer'],
  ['answers nothing', () => ({ pick: () => undefined }), 'the picker gave no answer'],
]) {
  test(`a picker that ${label} is a setup wait at the step, and starts no worker`, async (t) => {
    const w = world(t);
    const r = await go(w, { deps: { picker: picker() } });
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
    assert.strictEqual(w.launches.length, 0);
    assert.ok(!kinds(w).includes('started'));
    const wait = w.events().find((e) => e.kind === 'waiting');
    assert.strictEqual(wait.text, `the account for this step could not be picked: ${why}`);
    assert.deepStrictEqual([wait.station, wait.step], ['build', 'implement']);
  });
}

test('no account with room at Review read is the tokens wait at review · read, after Build ran on its pick', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const r = await go(w, { deps: { picker: fakePicker([account(w, 'a1'), { none: 'no room' }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'tokens']);
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(w.reviewLaunches.length, 0);
  const wait = w.events().find((e) => e.kind === 'waiting');
  assert.deepStrictEqual([wait.station, wait.step, wait.item], ['review', 'read', 7]);
  assert.ok(wait.text.includes('no room'), wait.text);
});

test('a setup fault thrown after the Review pick waits on the picked account, and the engine\'s own is not named', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const answers = [account(w, 'a1'), account(w, 'a2')];
  // the second pick (Review read) leaves findings.json unreadable, so readDoc throws a setup fault after the pick
  const picker = { pick() { if (answers.length === 1) fs.writeFileSync(path.join(w.itemDir, 'findings.json'), 'not json'); return answers.shift(); } };
  const r = await go(w, { deps: { picker } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.reviewLaunches.length, 0);
  const wait = w.events().find((e) => e.kind === 'waiting');
  assert.deepStrictEqual([wait.station, wait.step], ['review', 'read']);
  assert.match(wait.text, /findings\.json does not parse/);
  assert.strictEqual(wait.account, 'a2', 'a wait after the pick inside the step names the picked account');
});

test('a pick that fails at Review read is the setup wait at review · read', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const fault = 'cc-router engine account exited 1: settings unreadable';
  const r = await go(w, { deps: { picker: fakePicker([account(w, 'a1'), { fault }]) } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.reviewLaunches.length, 0);
  const wait = w.events().find((e) => e.kind === 'waiting');
  assert.deepStrictEqual([wait.station, wait.step], ['review', 'read']);
  assert.ok(wait.text.includes(fault), wait.text);
});
