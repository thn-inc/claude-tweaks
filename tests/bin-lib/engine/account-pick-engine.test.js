'use strict';
// The engine's account pick outside the item runner (#6556): the old merge check, `engine status` and the engine's one picker
// per process. Every picker here is a fake: no test runs the real cc-router.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const BIN = path.join(ROOT, 'plugin', 'bin');
const LIB = path.join(BIN, 'lib');
const engine = require(path.join(BIN, 'engine.js'));
const oldCheck = require(path.join(LIB, 'engine', 'old-check'));
const loop = require(path.join(LIB, 'engine', 'loop'));
const status = require(path.join(LIB, 'engine', 'status'));
const lock = require(path.join(LIB, 'engine', 'lock'));
const report = require(path.join(LIB, 'engine', 'report'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { world, cliDeps: cli, cardText } = require('./engine-world');

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();
const SLUG = 'o/r';
const edit = (text = 'x') => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`), card: cardText('done') });
const fakePicker = (answers) => {
  const models = [];
  const queue = [...answers];
  return { models, pick(model) { models.push(model); return queue.length > 1 ? queue.shift() : queue[0]; } };
};

// ---- the old merge check ----

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
function dueDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-pick-old-'));
  dirs.push(d);
  const ev = (kind, fields) => JSON.stringify({ v: 2, key: `${kind}${fields.item}`, repo: SLUG, order: null, account: 'a1', kind, ...fields });
  fs.writeFileSync(path.join(d, 'events.jsonl'), [
    ev('planned', { item: 1, at: iso(T0 + MIN), process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop' }),
    ev('finished', { item: 1, at: iso(T0 + MIN + 30000), station: 'merge', step: 'land', try: 1, outcome: 'passed' }),
  ].join('\n') + '\n');
  // the allowance sits at its reserve: no room, so the allowance path would wait
  fs.writeFileSync(path.join(d, 'allowance.json'), JSON.stringify({ v: 1, account: 'a1', weeklyLeft: 10, fiveHourLeft: 10, reserve: { weekly: 10, fiveHour: 10 }, readAt: iso(T0 + 30 * report.DAY_MS - MIN) }));
  return d;
}
const github = {
  issue: (slug, n) => ({ number: n, title: `Item ${n}` }),
  api(args) {
    const ok = (stdout) => ({ stdout, status: null, failure: null, error: null });
    const p = args[0];
    let m = /\/issues\/(\d+)\/events$/.exec(p);
    if (m) return ok(`${JSON.stringify({ id: 1, event: 'closed', commit_id: `0001${'a'.repeat(36)}`, created_at: iso(T0) })}\n`);
    if (/\/commits\/[0-9a]+\/pulls$/.test(p)) return ok(JSON.stringify([{ number: 1001, merge_commit_sha: `0001${'a'.repeat(36)}` }]));
    if (/\/pulls\/\d+\/files$/.test(p)) return ok(`${JSON.stringify({ filename: 'src/f.js', patch: '+x', sha: 'b1' })}\n`);
    if (/\/pulls\/\d+$/.test(p)) return ok('diff --git a/src/f.js b/src/f.js\n+line\n');
    throw new Error(`unexpected ${args.join(' ')}`);
  },
};
function launcher() {
  const launches = [];
  const launch = async (opts) => {
    launches.push(opts);
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.mkdirSync(opts.outDir, { recursive: true });
    fs.writeFileSync(outputFile, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'PR o/r#1001: auto-merge — fine' })}\n`);
    return { outcome: 'ended', reason: null, detail: null, outputFile };
  };
  return { launch, launches };
}
const due = (dir, extra) => oldCheck.runIfDue({ dir, github, now: () => new Date(T0 + 30 * report.DAY_MS), account: 'a1', out: () => {}, ...extra });

test('old check: with a picker it launches on the picked account and folder, whatever the allowance file says', async () => {
  const dir = dueDir();
  const l = launcher();
  const picker = fakePicker([{ account: 'a3', configDir: path.join(dir, 'cfg-a3') }]);
  const r = await due(dir, { launch: l.launch, picker, env: { PATH: process.env.PATH } });
  assert.deepStrictEqual([r.ran, r.reason], [true, 'ran']);
  assert.strictEqual(l.launches.length, 1);
  assert.strictEqual(l.launches[0].account, 'a3');
  assert.strictEqual(l.launches[0].env.CLAUDE_CONFIG_DIR, path.join(dir, 'cfg-a3'));
  assert.strictEqual(picker.models.length, 1);
  assert.strictEqual(typeof picker.models[0], 'string');
});

test('AC3: old check: a primary pick launches with no CLAUDE_CONFIG_DIR over the engine\'s own; a folder pick sets it', async () => {
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: '/some/secondary' };
  let dir = dueDir();
  let l = launcher();
  let r = await due(dir, { launch: l.launch, picker: fakePicker([{ account: 'primary-account', configDir: null }]), env });
  assert.strictEqual(r.ran, true);
  assert.strictEqual(l.launches[0].account, 'primary-account');
  assert.strictEqual(Object.hasOwn(l.launches[0].env, 'CLAUDE_CONFIG_DIR'), false);
  dir = dueDir();
  l = launcher();
  r = await due(dir, { launch: l.launch, picker: fakePicker([{ account: 'a3', configDir: path.join(dir, 'cfg-a3') }]), env });
  assert.strictEqual(r.ran, true);
  assert.strictEqual(l.launches[0].env.CLAUDE_CONFIG_DIR, path.join(dir, 'cfg-a3'));
});

test('old check: a pick with no room or a fault is an account wait, and nothing launches', async () => {
  for (const [answer, text] of [[{ none: 'no room' }, 'no account has room: no room'], [{ fault: 'cc-router engine account exited 1: boom' }, 'cc-router engine account exited 1: boom']]) {
    const dir = dueDir();
    const l = launcher();
    const lines = [];
    const r = await due(dir, { launch: l.launch, picker: fakePicker([answer]), out: (x) => lines.push(x) });
    assert.deepStrictEqual(r, { ran: false, reason: 'account', text });
    assert.strictEqual(l.launches.length, 0);
    assert.deepStrictEqual(lines, []);
  }
});

test('old check: a picker that throws or answers nothing is an account wait, not a throw, and nothing launches', async () => {
  for (const [pick, text] of [[() => { throw new Error('picker exploded'); }, 'picker exploded'], [() => null, 'the picker gave no answer']]) {
    const dir = dueDir();
    const l = launcher();
    const r = await due(dir, { launch: l.launch, picker: { pick } });
    assert.deepStrictEqual(r, { ran: false, reason: 'account', text });
    assert.strictEqual(l.launches.length, 0);
  }
});

test('old check: with no picker the allowance still decides', async () => {
  const dir = dueDir();
  const l = launcher();
  const r = await due(dir, { launch: l.launch });
  assert.deepStrictEqual([r.ran, r.reason], [false, 'allowance']);
  assert.strictEqual(l.launches.length, 0);
});

// ---- the loop's line ----

test('loop: the account wait is said once per text, and is not a failed attempt', async (t) => {
  const w = world(t);
  if (!('engine-bot' in w.permissions)) w.permissions['engine-bot'] = 'write';
  const answers = [
    { ran: false, reason: 'account', text: 'no account has room: no room' },
    { ran: false, reason: 'account', text: 'no account has room: no room' },
    { ran: false, reason: 'account', text: 'cc-router engine account exited 1: boom' },
    { ran: false, reason: 'in-flight' },
    { ran: false, reason: 'account', text: 'cc-router engine account exited 1: boom' },
    { ran: false, reason: 'account', text: 'cc-router engine account exited 1: boom' },
  ];
  const asked = [];
  const readsToken = (o) => /head -c 1|find-generic-password/.test(o.command);
  const c = cli(w, {
    runTestCommand: async (o) => (readsToken(o)
      ? { outcome: 'failed', reason: null, code: 44, signal: null, output: 'Operation not permitted', cut: false, detail: null }
      : w.testRunner(o)),
    installedVersion: () => '6.182.0',
    picker: 'the-picker',
    runIfDue: async (a) => { asked.push(a); return answers.shift(); },
  });
  c.deps.sleep = async (ms) => { if (c.state.slept.push(ms) > 5) c.state.handler('SIGINT'); };
  const fake = {
    engineMain: async () => ({ code: 0, goOn: true, signal: null, paused: false }), pauseLinesOf: () => [],
    SIGNAL_CODES: { SIGINT: 130 }, STAY_UP: new Set(), retryPauseComment: () => [],
  };
  assert.strictEqual(await loop.runLoop([], c.deps, fake), 130, c.out.join(''));
  assert.ok(asked.length >= 6, `asked ${asked.length}`);
  assert.ok(asked.every((a) => a.picker === 'the-picker'), 'the loop hands the old check the engine\'s picker');
  const lines = c.out.filter((l) => l.startsWith('the old merge check'));
  assert.deepStrictEqual(lines, [
    'the old merge check waits for an account: no account has room: no room\n',
    'the old merge check waits for an account: cc-router engine account exited 1: boom\n',
    'the old merge check waits for an account: cc-router engine account exited 1: boom\n',
  ]);
});

// ---- status ----

function quiet(w) {
  assert.ok(lock.acquire({ dir: w.dir, pid: 777, bootId: 'boot-A', alive: () => false, now: () => new Date(w.now) }).held);
  w.alivePids.add(777);
}
const ask = (w, extra = {}) => status.statusLines({
  dir: w.dir, github: w.github, now: () => new Date(w.now), env: { HOME: w.home }, bootId: 'boot-A', alive: (pid) => w.alivePids.has(pid), machine: 'machine-a', proc: shapes.loadProcess(), ...extra,
});
const startedEvent = (account, at) => JSON.stringify({ v: 2, key: `s-${account}`, repo: SLUG, order: null, account, kind: 'started', item: 7, at, station: 'build', step: 'implement', try: 1 });

test('status: picked says the account is chosen per step and names the last step\'s account', (t) => {
  const w = world(t, { allowance: false });
  quiet(w);
  fs.writeFileSync(path.join(w.dir, 'events.jsonl'), `${startedEvent('a1', iso(w.now - 2 * MIN))}\n${startedEvent('a2', iso(w.now - MIN))}\n`);
  const r = ask(w, { picked: true });
  const header = r.lines[0];
  assert.ok(header.includes('account picked per step · last step: a2'), header);
  assert.ok(!header.includes('room above your reserve'), header);
  assert.ok(!r.lines.some((l) => /allowance|no allowance|room/.test(l.replace(header, ''))), r.lines.join('\n'));
});

test('status: picked with no started event says none yet', (t) => {
  const w = world(t, { allowance: false });
  quiet(w);
  assert.ok(ask(w, { picked: true }).lines[0].includes('account picked per step · last step: none yet'));
});

test('status: not picked is today\'s header and floor', (t) => {
  const w = world(t, { allowance: false });
  quiet(w);
  const r = ask(w);
  assert.ok(r.lines[0].includes('account primary · room above your reserve: unknown'), r.lines[0]);
  assert.ok(!r.lines[0].includes('picked per step'));
});

test('engine status: a picker in the deps says account picked per step; none does not (#6556)', async (t) => {
  for (const [extra, has] of [[{ makePicker: () => fakePicker([]) }, true], [{}, false]]) {
    const w = world(t, { allowance: false });
    quiet(w);
    const { deps, out } = cli(w, extra);
    await engine.run(['status'], deps);
    assert.strictEqual(out.join('').includes('account picked per step'), has, out.join(''));
  }
});

// ---- status follows the running engine's recorded choice (#6561) ----

const NOTE = " (no running engine has recorded how it picks accounts; judged by this terminal's PATH)";
function plant(w, accounts, { alive = true, pid = 777 } = {}) {
  assert.ok(lock.acquire({ dir: w.dir, pid, bootId: 'boot-A', alive: () => false, now: () => new Date(w.now), ...(accounts === undefined ? {} : { accounts }) }).held);
  if (alive) w.alivePids.add(pid);
}

test('AC1.1: a loop started without cc-router: status with a picker of its own does not say picked per step', (t) => {
  const w = world(t, { allowance: false });
  plant(w, { picked: false });
  const r = ask(w, { picked: true });
  const header = r.lines[0];
  assert.ok(!header.includes('account picked per step'), header);
  assert.ok(header.includes('account primary'), header);
  assert.ok(header.includes('room above your reserve:'), header);
  assert.ok(!header.includes(NOTE), header);
  // the symptom the spec names: the floor's allowance wait about the missing allowance file
  assert.ok(r.lines.some((l) => l.includes('there is no allowance file')), r.lines.join('\n'));
});

test('AC2.1: a loop started with cc-router: status says picked per step whatever its own PATH', async (t) => {
  const w = world(t); // allowance.json is present, so a read of it would show
  plant(w, { picked: true, ccRouter: '/opt/bin/cc-router' });
  const reads = [];
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (...a) => { reads.push(String(a[0])); return real.apply(fs, a); });
  for (const picked of [false, true]) {
    const r = ask(w, { picked });
    assert.ok(r.lines[0].includes('account picked per step'), r.lines[0]);
    assert.ok(!r.lines.some((l) => /allowance|room/.test(l)), r.lines.join('\n'));
  }
  const { deps, out } = cli(w);
  await engine.run(['status'], deps);
  assert.ok(out.join('').includes('account picked per step'), out.join(''));
  fs.readFileSync.mock.restore();
  assert.ok(reads.length > 0, 'the mock saw reads');
  assert.deepStrictEqual(reads.filter((p) => p.endsWith('allowance.json')), [], 'status did not read allowance.json');
});

test('AC3.1: the recorded cc-router path reaches no status line', async (t) => {
  const w = world(t, { allowance: false });
  plant(w, { picked: true, ccRouter: '/opt/bin/unique-cc-router-path' });
  for (const picked of [false, true]) assert.ok(!ask(w, { picked }).lines.join('\n').includes('unique-cc-router-path'));
  const { deps, out } = cli(w);
  await engine.run(['status'], deps);
  assert.ok(!out.join('').includes('unique-cc-router-path'), out.join(''));
});

test('AC4.1: no running engine: status keeps its own PATH\'s verdict and says it was not recorded', (t) => {
  const worlds = [
    (w) => {}, // no lock
    (w) => plant(w, { picked: true, ccRouter: '/opt/bin/cc-router' }, { alive: false }), // a dead pid's record
    (w) => plant(w, undefined), // running, no accounts
  ];
  for (const set of worlds) {
    const w = world(t, { allowance: false });
    set(w);
    const own = ask(w, { picked: false }).lines[0];
    assert.ok(own.includes('account primary'), own);
    assert.ok(own.endsWith(NOTE), own);
    const picked = ask(w, { picked: true }).lines[0];
    assert.ok(picked.includes('account picked per step'), picked);
    assert.ok(picked.endsWith(NOTE), picked);
  }
});

// ---- the engine's one picker per process ----

test('engine run: a makePicker in the deps gives the item the picked account and folder; none gives it no picker', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const picker = fakePicker([{ account: 'a1', configDir: path.join(w.root, 'cfg-a1') }]);
  const made = [];
  const { deps, out } = cli(w, { makePicker: ({ env }) => { made.push(env); return picker; } });
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, out.join(''));
  assert.strictEqual(made.length, 1, 'one picker per process');
  assert.strictEqual(w.launches[0].opts.env.CLAUDE_CONFIG_DIR, path.join(w.root, 'cfg-a1'));
  assert.strictEqual(w.launches[0].opts.account, 'a1');

  const w2 = world(t);
  w2.queue.push(edit());
  const plain = cli(w2);
  assert.strictEqual(await engine.run(['once', '#7'], plain.deps), 0, plain.out.join(''));
  assert.notStrictEqual(w2.launches[0].opts.env && w2.launches[0].opts.env.CLAUDE_CONFIG_DIR, path.join(w2.root, 'cfg-a1'));
  // AC4: with no picker the launch hands no env of its own, so launchWorker starts the worker on the engine process's env
  // (realDeps.env is process.env) and its own CLAUDE_CONFIG_DIR, unchanged
  assert.strictEqual(w2.launches[0].opts.env, undefined);
});

test('engine once writes the process\'s account-pick choice into the lock', async (t) => {
  for (const [extra, want] of [
    [{ makePicker: () => ({ ...fakePicker([{ account: 'a1', configDir: '/x/cfg-a1' }]), ccRouter: '/opt/bin/cc-router' }) }, { picked: true, ccRouter: '/opt/bin/cc-router' }],
    [{}, { picked: false }],
  ]) {
    const w = world(t);
    let seen = null;
    w.queue.push({ ...edit(), act: (o) => { seen = JSON.parse(fs.readFileSync(path.join(w.dir, 'lock'), 'utf8')).accounts; edit().act(o); } });
    const { deps, out } = cli(w, extra);
    assert.strictEqual(await engine.run(['once', '#7'], deps), 0, out.join(''));
    assert.deepStrictEqual(seen, want, 'the lock was never read while the engine held it');
  }
});

test('engine realDeps: makePicker is wired, and reads cc-router off the env it is given', () => {
  assert.strictEqual(typeof engine.realDeps.makePicker, 'function');
  assert.strictEqual(engine.realDeps.makePicker({ env: { PATH: path.join(os.tmpdir(), 'no-such-dir-for-cc-router') } }), null);
});
