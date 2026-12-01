'use strict';
// The engine's loop (#6393, Run the loop): the liveness file every engine process touches every 30 seconds, and what reads its age.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const liveness = require(path.join(LIB, 'engine', 'liveness'));
const lock = require(path.join(LIB, 'engine', 'lock'));

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-loop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const mtime = (dir) => fs.statSync(path.join(dir, liveness.LIVENESS_FILE)).mtimeMs;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('AC4.1: startLiveness touches at once and schedules a touch every 30 seconds; a touch writes no event', (t) => {
  const dir = tmpDir(t);
  let at = Date.parse('2026-12-01T10:00:00.000Z');
  const calls = [];
  const cancel = () => {};
  const stop = liveness.startLiveness({ dir, now: () => new Date(at), every: (ms, fn) => { calls.push({ ms, fn }); return cancel; } });
  assert.strictEqual(stop, cancel);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].ms, 30000);
  assert.strictEqual(mtime(dir), at);
  at += 30000;
  calls[0].fn();
  assert.strictEqual(mtime(dir), at);
  assert.strictEqual(fs.existsSync(path.join(dir, 'events.jsonl')), false);
});

test('touch never throws: a dir that does not exist returns false', (t) => {
  const dir = path.join(tmpDir(t), 'missing', 'deeper');
  assert.strictEqual(liveness.touch({ dir, now: () => new Date() }), false);
  assert.strictEqual(liveness.lastTouch(dir), null);
});

test('the default liveness timer keeps touching while the main thread is blocked', async (t) => {
  const dir = tmpDir(t);
  const stop = liveness.startLiveness({ dir, now: () => new Date(), ms: 50 });
  t.after(() => stop());
  const began = Date.now();
  while (Date.now() - began < 400) { /* a synchronous chain, as the engine's execFileSync calls are */ }
  // read before the first await: only another thread can have touched the file while this one was blocked
  assert.ok(mtime(dir) > began, 'the file was touched while the main thread was blocked');
  stop();
  await sleep(300);
  const frozen = mtime(dir);
  await sleep(300);
  assert.strictEqual(mtime(dir), frozen, 'the worker is gone: the mtime stops advancing');
});

// A Worker that fails in the given way: it emits the event on the next tick, as a real one would.
const failingWorker = (event, ...args) => class {
  constructor() { this.terminated = false; this.handlers = {}; setImmediate(() => (this.handlers[event] || []).forEach((h) => h(...args))); }
  unref() {}
  on(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
  terminate() { this.terminated = true; return Promise.resolve(); }
};

for (const [event, args] of [['error', [new Error('boom')]], ['exit', [1]]]) {
  test(`a worker that emits '${event}' leaves the touches to a main-thread timer; cancel stops them`, async (t) => {
    const dir = tmpDir(t);
    const stop = liveness.startLiveness({ dir, now: () => new Date(), ms: 30, Worker: failingWorker(event, ...args) });
    t.after(() => stop());
    fs.rmSync(path.join(dir, liveness.LIVENESS_FILE));
    let back = false;
    for (let i = 0; i < 40 && !back; i++) { // up to 2 s
      if (fs.existsSync(path.join(dir, liveness.LIVENESS_FILE))) back = true; else await sleep(25);
    }
    assert.ok(back, 'the main-thread timer touched the file again');
    stop();
    await sleep(100);
    const frozen = mtime(dir);
    await sleep(150);
    assert.strictEqual(mtime(dir), frozen, 'cancel stopped the fallback');
  });
}

test('engineRunning gives silentSince only when the file is stale or no engine runs', (t) => {
  const dir = tmpDir(t);
  const now = () => new Date('2026-12-01T10:10:00.000Z');
  assert.ok(lock.acquire({ dir, pid: 777, bootId: 'boot-A', alive: () => false, now }).held);
  const alive = () => true;
  const touchAt = (iso) => { const d = new Date(iso); liveness.touch({ dir, now: () => d }); };

  touchAt('2026-12-01T10:09:50.000Z');
  assert.strictEqual(liveness.engineRunning({ dir, bootId: 'boot-A', alive, now }).silentSince, null, 'running and fresh');

  touchAt('2026-12-01T10:07:00.000Z');
  const stale = liveness.engineRunning({ dir, bootId: 'boot-A', alive, now });
  assert.strictEqual(stale.running, true);
  assert.strictEqual(stale.silentSince, '2026-12-01T10:07:00.000Z', 'running, touched 3 minutes ago');
  assert.strictEqual(liveness.engineRunning({ dir, bootId: 'boot-A', alive }).silentSince, null, 'no now given');

  const dead = liveness.engineRunning({ dir, bootId: 'boot-A', alive: () => false, now });
  assert.strictEqual(dead.running, false);
  assert.strictEqual(dead.silentSince, '2026-12-01T10:07:00.000Z', 'not running, file present');
});

// ---- what the loop takes: the candidates, their order, the picker, the installed version ----

const loop = require(path.join(LIB, 'engine', 'loop'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const { GithubError } = require(path.join(LIB, 'engine', 'claim'));
const { readText } = require('../../helpers/read-skill');
const CARD_PATH = '.claude-tweaks/project-card.yml';
const CARD = readText(path.join(LIB, '..', '..', 'engine', 'examples', 'project-card.yml'));
const CARD_OFF = CARD.replace(/^engine: on/m, 'engine: off');
const SHAPED = ['ready', 'size:low', 'auto:build'];
const iss = (number, labels, extra = {}) => ({ number, labels, parent: null, subIssues: 0, ...extra });
const at = (hhmm) => `2026-12-01T${hhmm}:00Z`;

// A fake GitHub as in check.test.js: `fileAtMain` from a map of cards (an Error is thrown), `api` answering the open-issues
// query (filtered by the query's labels) and the `timelineItems` query from in-memory issues and label events per repository.
function fakeGithub({ cards = {}, issues = {}, history = {}, failList = [] }) {
  const calls = [];
  const slugOf = (args) => `${args.find((a) => a.startsWith('owner=')).slice(6)}/${args.find((a) => a.startsWith('name=')).slice(5)}`;
  const github = {
    fileAtMain: (slug, p) => {
      calls.push(['fileAtMain', slug, p]);
      assert.strictEqual(p, CARD_PATH);
      const c = cards[slug];
      if (c instanceof Error) throw c;
      return c === undefined ? null : { text: c, sha7: 'aaaaaaa' };
    },
    api: (args) => {
      calls.push(args);
      assert.strictEqual(args[0], 'graphql');
      const slug = slugOf(args);
      const query = args.find((a) => a.startsWith('query=')).slice('query='.length);
      if (query.includes('timelineItems')) {
        const repository = {};
        for (const m of query.matchAll(/\bi(\d+): ?issue\(number: ?(\d+)\)/g)) {
          const events = (history[slug] || {})[Number(m[2])] || [];
          repository[`i${m[1]}`] = { timelineItems: { nodes: events.map((e) => ({ createdAt: e.at, actor: { login: 'maintainer' }, label: { name: e.name } })) } };
        }
        return { stdout: JSON.stringify({ data: { repository } }), failure: null, status: null };
      }
      if (failList.includes(slug)) return { stdout: '', failure: 'network-failure', status: null, error: 'boom' };
      const m = /labels:(\[[^\]]*\])/.exec(query);
      const want = m ? JSON.parse(m[1]) : [];
      const nodes = (issues[slug] || []).filter((i) => want.every((l) => i.labels.includes(l))).map((i) => ({
        number: i.number, title: `Thing ${i.number}`, labels: { nodes: i.labels.map((name) => ({ name })) },
        parent: i.parent === null ? null : { number: i.parent }, subIssues: { totalCount: i.subIssues },
      }));
      return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }), failure: null, status: null };
    },
  };
  return { github, calls, listedFor: (slug) => calls.filter((a) => a[0] === 'graphql' && slugOf(a) === slug && !a.some((x) => x.includes('timelineItems'))) };
}

function engineDir(t, repos) {
  const dir = tmpDir(t);
  for (const r of repos) paths.addRepository(dir, r);
  return dir;
}
const keys = (items) => items.map((i) => `${i.repo}#${i.number}${i.merge ? ' merge' : ''} ${i.grantedAt}`);

test('AC6.1: a mixed queue is ordered granted to merge first, oldest grant first, then granted only to build', (t) => {
  const A = 'acme/widgets';
  const B = 'acme/gadgets';
  const dir = engineDir(t, [A, B]);
  const { github } = fakeGithub({
    cards: { [A]: CARD, [B]: CARD },
    issues: {
      [A]: [iss(5, SHAPED), iss(6, [...SHAPED, 'auto:merge']), iss(7, [...SHAPED, 'auto:merge']), iss(8, [...SHAPED, 'auto:merge'])],
      [B]: [iss(3, SHAPED), iss(2, SHAPED)],
    },
    history: {
      // #6 was granted to build early and to merge at 11:00: its merge grant is what counts
      [A]: { 5: [{ at: at('09:00'), name: 'auto:build' }], 6: [{ at: at('07:00'), name: 'auto:build' }, { at: at('11:00'), name: 'auto:merge' }], 7: [{ at: at('10:00'), name: 'auto:merge' }] },
      [B]: { 3: [{ at: at('08:00'), name: 'auto:build' }], 2: [{ at: at('08:00'), name: 'auto:build' }] },
    },
  });
  const { items, notes } = loop.listCandidates({ github, dir });
  assert.strictEqual(notes.size, 0);
  assert.deepStrictEqual(keys(items), [
    `${A}#7 merge ${at('10:00')}`,
    `${A}#6 merge ${at('11:00')}`,
    `${A}#8 merge null`, // an unreadable grant time sorts last in its group
    `${B}#2 ${at('08:00')}`, // a tie on time breaks by issue number
    `${B}#3 ${at('08:00')}`,
    `${A}#5 ${at('09:00')}`,
  ]);
  // orderCandidates is pure: a new array, the input untouched; a tie on time and number breaks by repository
  const list = [
    { repo: 'b/b', number: 1, merge: false, grantedAt: null },
    { repo: 'b/b', number: 4, merge: false, grantedAt: at('08:00') },
    { repo: 'a/a', number: 4, merge: false, grantedAt: at('08:00') },
    { repo: 'c/c', number: 9, merge: true, grantedAt: null },
    { repo: 'c/c', number: 2, merge: true, grantedAt: null },
  ];
  const copy = JSON.parse(JSON.stringify(list));
  const ordered = loop.orderCandidates(list);
  assert.notStrictEqual(ordered, list);
  assert.deepStrictEqual(list, copy);
  assert.deepStrictEqual(ordered.map((i) => `${i.repo}#${i.number}`), ['c/c#2', 'c/c#9', 'a/a#4', 'b/b#4', 'b/b#1']);
});

test('AC1.1: a repository whose card says engine: off gives no candidate and one note', (t) => {
  const A = 'acme/widgets';
  const B = 'acme/gadgets';
  const dir = engineDir(t, [A, B]);
  const f = fakeGithub({ cards: { [A]: CARD, [B]: CARD_OFF }, issues: { [A]: [iss(1, SHAPED)], [B]: [iss(2, SHAPED)] } });
  const { items, notes } = loop.listCandidates({ github: f.github, dir });
  assert.deepStrictEqual(items.map((i) => `${i.repo}#${i.number}`), [`${A}#1`]);
  assert.deepStrictEqual([...notes.entries()], [[B, `switched off in ${B}: nothing new is taken`]]);
  assert.strictEqual(f.listedFor(B).length, 0, 'its issues are not listed');
  assert.strictEqual(f.listedFor(A).length, 1);
  assert.ok(f.listedFor(A)[0].some((a) => a.includes('labels:["auto:build"]')), 'the list asks for auto:build issues only');
});

test('a card that is missing, invalid, or a list call that fails skips that repository with a note; the other repository still gives candidates', (t) => {
  const [MISSING, INVALID, UNPARSED, THROWN, FAILING, GOOD] = ['acme/missing', 'acme/invalid', 'acme/unparsed', 'acme/thrown', 'acme/failing', 'acme/good'];
  const dir = engineDir(t, [MISSING, INVALID, UNPARSED, THROWN, FAILING, GOOD]);
  const f = fakeGithub({
    cards: { [INVALID]: 'card: 1\nengine: maybe\n', [UNPARSED]: 'card: 1\n\tengine: on\n', [THROWN]: new GithubError(`${CARD_PATH} at ${THROWN}`, 'HTTP 502'), [FAILING]: CARD, [GOOD]: CARD },
    issues: { [FAILING]: [iss(1, SHAPED)], [GOOD]: [iss(4, SHAPED)] },
    failList: [FAILING],
  });
  const { items, notes } = loop.listCandidates({ github: f.github, dir });
  assert.deepStrictEqual(items.map((i) => `${i.repo}#${i.number}`), [`${GOOD}#4`]);
  assert.deepStrictEqual([...notes.keys()], [MISSING, INVALID, UNPARSED, THROWN, FAILING]);
  assert.strictEqual(notes.get(MISSING), `${MISSING}: there is no project card at ${CARD_PATH} on the default branch; the engine takes nothing here`);
  assert.match(notes.get(INVALID), new RegExp(`^${INVALID}: the project card (does not parse|is not valid) \\(.+\\); the engine takes nothing here$`));
  assert.match(notes.get(UNPARSED), new RegExp(`^${UNPARSED}: the project card (does not parse|is not valid) \\(.+\\); the engine takes nothing here$`));
  assert.strictEqual(notes.get(THROWN), `${THROWN}: its backlog could not be read (${CARD_PATH} at ${THROWN}: HTTP 502); nothing is taken there this time`);
  assert.strictEqual(notes.get(FAILING), `${FAILING}: its backlog could not be read (open issues of ${FAILING}: boom); nothing is taken there this time`);
  for (const r of [MISSING, INVALID, UNPARSED, THROWN]) assert.strictEqual(f.listedFor(r).length, 0, r);
});

test('claimed, medium, unready, part-of-an-order issues are no candidates', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [
      iss(1, SHAPED),
      iss(2, [...SHAPED, 'bot:in-progress']),
      iss(3, ['ready', 'size:medium', 'auto:build']),
      iss(4, ['size:low', 'auto:build']),
      iss(5, SHAPED, { parent: 40 }),
      iss(6, SHAPED, { subIssues: 2 }),
      iss(7, ['ready', 'size:low']), // not granted: the list does not even return it
    ] },
  });
  const { items } = loop.listCandidates({ github, dir });
  assert.deepStrictEqual(items, [{ repo: A, number: 1, merge: false, grantedAt: null }]);
});

const clock = (iso) => { const c = { ms: Date.parse(iso) }; c.now = () => new Date(c.ms); return c; };
const ITEMS = [{ repo: 'acme/a', number: 1 }, { repo: 'acme/a', number: 2 }, { repo: 'acme/b', number: 3 }];

test('the picker gives one item per repository per cycle and skips an item cooling down', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const cooldown = new Map();
  const waited = new Set();
  const all = () => true;
  const p1 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.deepStrictEqual(p1.pick(all), { repo: 'acme/a', number: 1 });
  assert.deepStrictEqual(p1.pick(all), { repo: 'acme/b', number: 3 }, 'acme/a has had its pick this cycle');
  assert.strictEqual(p1.pick(all), null);
  p1.ended({ repo: 'acme/a', number: 1, named: false }, { end: 'refused', reason: 'x', text: 'x', taken: false });
  assert.strictEqual(cooldown.get('acme/a#1'), c.ms + loop.COOLDOWN_MS);
  assert.strictEqual(p1.progressed(), false);
  p1.ended({ repo: 'acme/b', number: 3, named: false }, { end: 'faulted', reason: 'x', text: 'x', taken: true });
  assert.strictEqual(cooldown.get('acme/b#3'), c.ms + loop.COOLDOWN_MS, 'a fault cools down too');
  assert.strictEqual(p1.progressed(), true, 'an item taken is progress');

  c.ms += 60 * 1000;
  const p2 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.deepStrictEqual(p2.pick(all), { repo: 'acme/a', number: 2 }, 'the repository\'s next candidate');
  assert.strictEqual(p2.pick(all), null, 'acme/b#3 cools down');
  const p3 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.strictEqual(p3.pick((key) => key !== 'acme/a#2'), null, 'free(key) false skips an item');

  c.ms += loop.COOLDOWN_MS;
  const p4 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.deepStrictEqual(p4.pick(all), { repo: 'acme/a', number: 1 }, 'thirty minutes on, it is picked again');
  assert.deepStrictEqual(p4.pick(all), { repo: 'acme/b', number: 3 });
  assert.strictEqual(loop.COOLDOWN_MS, 30 * 60 * 1000);
  assert.strictEqual(loop.POLL_MS, 30 * 1000);
});

test('ended ignores an item the picker did not hand out, and quiet remembers a wait across pickers', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const cooldown = new Map();
  const waited = new Set();
  const p1 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  const picked = p1.pick(() => true);
  p1.ended({ repo: 'acme/a', number: 9, named: false }, { end: 'refused', taken: true }); // a held item from the item folders
  p1.ended({ repo: 'acme/b', number: 3, named: false }, { end: 'waiting', taken: true }); // listed, but not picked
  assert.strictEqual(cooldown.size, 0);
  assert.strictEqual(waited.size, 0);
  assert.strictEqual(p1.progressed(), false);

  p1.ended({ ...picked, named: false }, { end: 'waiting', reason: 'questions', taken: false });
  const p2 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.strictEqual(p2.quiet('acme/a#1'), true);
  assert.strictEqual(p2.quiet('acme/a#2'), false);
  assert.deepStrictEqual(p2.pick(() => true), picked);
  p2.ended({ ...picked, named: false }, { end: 'held', taken: true });
  const p3 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.strictEqual(p3.quiet('acme/a#1'), false);
});

test('readInstalledVersion reads the selected entry and is null for a missing, malformed or keyless file', () => {
  const HOME = path.join(path.sep, 'h');
  const CFG = path.join(path.sep, 'cfg');
  const CWD = path.join(path.sep, 'work', 'proj');
  const fileIn = (config) => path.join(config, 'plugins', 'installed_plugins.json');
  const enoent = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  const read = (files) => (p) => { if (p in files) return files[p]; throw enoent(p); };
  const version = (files, env = {}) => loop.readInstalledVersion({ env, homedir: () => HOME, readFile: read(files), realpath: (p) => p, cwd: CWD });
  const json = (entries) => JSON.stringify({ version: 2, plugins: { [loop.PLUGIN_KEY]: entries, 'other@x': [{ scope: 'user', version: '9.9.9' }] } });
  const other = { scope: 'project', projectPath: path.join(path.sep, 'elsewhere'), version: '1.0.0' };
  const user = { scope: 'user', installPath: '/x', version: '6.182.0' };
  const own = { scope: 'project', projectPath: CWD, version: '6.100.0' };

  assert.strictEqual(version({ [fileIn(path.join(HOME, '.claude'))]: json([other, user, own]) }), '6.182.0');
  assert.strictEqual(version({ [fileIn(path.join(HOME, '.claude'))]: json([other, own, user]) }), '6.100.0', 'the first applicable entry wins');
  assert.strictEqual(version({ [fileIn(CFG)]: json([user]), [fileIn(path.join(HOME, '.claude'))]: json([own]) }, { CLAUDE_CONFIG_DIR: CFG }), '6.182.0', 'CLAUDE_CONFIG_DIR is honored');
  assert.strictEqual(version({}), null, 'no file');
  assert.strictEqual(version({ [fileIn(path.join(HOME, '.claude'))]: '{ not json' }), null, 'malformed');
  assert.strictEqual(version({ [fileIn(path.join(HOME, '.claude'))]: JSON.stringify({ plugins: {} }) }), null, 'no key');
  assert.strictEqual(version({ [fileIn(path.join(HOME, '.claude'))]: JSON.stringify(null) }), null, 'not an object');
  assert.strictEqual(version({ [fileIn(path.join(HOME, '.claude'))]: json([other]) }), null, 'no applicable entry');
  assert.strictEqual(version({ [fileIn(path.join(HOME, '.claude'))]: json([{ scope: 'user', version: 6 }]) }), null, 'a version that is not text');
  assert.strictEqual(version({ [fileIn(path.join(HOME, '.claude'))]: JSON.stringify({ plugins: { [loop.PLUGIN_KEY]: 'x' } }) }), null, 'entries that are not a list');
  assert.strictEqual(loop.readInstalledVersion({ env: {}, homedir: () => { throw new Error('no home'); }, readFile: read({}), realpath: (p) => p, cwd: CWD }), null, 'never throws');
});

// ---- the turn's hooks: engine once touches the liveness file, and a loop's halt ends an item at its checkpoint ----

test('AC7.1: an engine started by engine once touches the liveness file and does not exit for a new version', async (t) => {
  const { world, cliDeps, cardText, START } = require('./engine-world');
  const engine = require(path.join(LIB, '..', 'engine.js'));
  const w = world(t);
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'), card: cardText('done') });
  const everyCalls = [];
  let asked = 0;
  const { deps, out } = cliDeps(w, {
    every: (ms) => { everyCalls.push(ms); return () => {}; },
    installedVersion: () => `6.${++asked}.0`,
  });
  deps.env.CLAUDE_TWEAKS_ENGINE_WATCHED = '1';
  const code = await engine.run(['once', '#7'], deps);
  assert.strictEqual(code, 0, out.join(''));
  assert.deepStrictEqual(everyCalls, [30000]);
  assert.strictEqual(mtime(w.dir), START);
  assert.ok(out[0].endsWith(' · not watched: no version exit\n'), out[0]);
  assert.strictEqual(asked, 0, 'the once path asks no version');
  assert.strictEqual(w.cp().last.station, 'merge', 'the item ran to its normal end');
});

test('workLoop asks the halt before every step and ends the item at its checkpoint', async (t) => {
  const { world, cliDeps, SLUG } = require('./engine-world');
  const engine = require(path.join(LIB, '..', 'engine.js'));
  const w = world(t);
  const { deps, out } = cliDeps(w, { every: () => () => {} });
  const ended = [];
  let picked = false;
  let halts = 0;
  const hook = {
    pick: () => { if (picked) return null; picked = true; return { repo: SLUG, number: 7 }; },
    ended: (item, result) => ended.push({ item, result }),
    quiet: () => false,
    halt: () => ++halts >= 3, // the top of the iteration, the first step, then the second step
  };
  const ran = await engine.engineMain({ deps, out: (l) => out.push(`${l}\n`), dir: w.dir, slug: SLUG, host: 'github.com', numbers: [], boot: 'boot-A', said: true, loop: hook });
  assert.strictEqual(ran.signal, null);
  assert.strictEqual(ended.length, 1, out.join(''));
  assert.strictEqual(ended[0].result.end, 'paused');
  assert.strictEqual(ended[0].result.reason, 'new-version');
  const cp = w.cp();
  assert.ok(cp && cp.item === `${SLUG}#7`, 'the item stays at its checkpoint');
  assert.ok(!w.events().some((e) => e.kind === 'interrupted'), 'no interrupted event');
});
