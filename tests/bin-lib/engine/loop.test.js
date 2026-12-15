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
  // block this thread, as the engine's synchronous execFileSync calls do: 50 ms slices with no yield between them (no timer of
  // this thread can fire), until the file is touched or about 5 s pass, so a worker slow to boot on a loaded runner still counts
  for (let i = 0; i < 100 && mtime(dir) <= began; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  // read before the first await: only another thread can have touched the file while this one was blocked
  assert.ok(mtime(dir) > began, 'the file was touched while the main thread was blocked');
  stop();
  await sleep(300);
  const frozen = mtime(dir);
  await sleep(300);
  assert.strictEqual(mtime(dir), frozen, 'the worker is gone: the mtime stops advancing');
});

test('a main-thread timer cannot touch while the main thread is blocked: why the repeat runs on a worker', (t) => {
  const dir = tmpDir(t);
  const stop = liveness.startLiveness({ dir, now: () => new Date(), ms: 50, every: (ms, fn) => { const h = setInterval(fn, ms); return () => clearInterval(h); } });
  t.after(() => stop());
  const first = mtime(dir);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
  assert.strictEqual(mtime(dir), first, 'no touch during the block');
});

test('touch refuses a liveness file that is a link, and returns false', { skip: process.platform === 'win32' && 'a file link needs a privilege there' }, (t) => {
  const dir = tmpDir(t);
  const target = path.join(dir, 'elsewhere');
  fs.writeFileSync(target, '');
  const old = new Date('2020-01-01T00:00:00.000Z');
  fs.utimesSync(target, old, old);
  fs.symlinkSync(target, path.join(dir, liveness.LIVENESS_FILE));
  assert.strictEqual(liveness.touch({ dir, now: () => new Date('2026-12-01T10:00:00.000Z') }), false);
  assert.strictEqual(fs.statSync(target).mtimeMs, old.getTime(), 'the link\'s target is not touched');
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
    const said = [];
    const stop = liveness.startLiveness({ dir, now: () => new Date(), ms: 30, Worker: failingWorker(event, ...args), out: (l) => said.push(l) });
    t.after(() => stop());
    assert.deepStrictEqual(said, [], 'nothing said while the worker may still run');
    fs.rmSync(path.join(dir, liveness.LIVENESS_FILE));
    let back = false;
    for (let i = 0; i < 40 && !back; i++) { // up to 2 s
      if (fs.existsSync(path.join(dir, liveness.LIVENESS_FILE))) back = true; else await sleep(25);
    }
    assert.ok(back, 'the main-thread timer touched the file again');
    assert.deepStrictEqual(said, ['the liveness timer runs on the main thread: a long step can look silent'], 'the fallback is said once');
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
function fakeGithub({ cards = {}, issues = {}, history = {}, failList = [], permissions = { maintainer: 'admin' }, failHistoryCalls = [], full = {}, policies = {}, bodies = {}, merged = {}, failIssue = [], sizes = {} }) {
  const calls = [];
  const permissionCalls = [];
  const timelineCalls = [];
  const slugOf = (args) => `${args.find((a) => a.startsWith('owner=')).slice(6)}/${args.find((a) => a.startsWith('name=')).slice(5)}`;
  // an issue that carries a grant label and has no history row of its own for it was labeled by an admin at 00:00
  const rowsFor = (slug, n) => {
    const given = (history[slug] || {})[n] || [];
    const issue = (issues[slug] || []).find((i) => i.number === n);
    const synth = issue ? ['auto:build', 'auto:merge'].filter((l) => issue.labels.includes(l) && !given.some((e) => e.name === l)).map((name) => ({ at: at('00:00'), name })) : [];
    return [...synth, ...given];
  };
  const github = {
    isEngine: (login) => login === 'engine-bot',
    engineMatcher: () => (login) => login === 'engine-bot',
    fileAtMain: (slug, p) => {
      calls.push(['fileAtMain', slug, p]);
      if (p === '.claude-tweaks/policy.yml' && policies[slug] instanceof Error) throw policies[slug];
      if (p === '.claude-tweaks/policy.yml') return policies[slug] === undefined ? null : { text: policies[slug], sha7: 'bbbbbbb' };
      assert.strictEqual(p, CARD_PATH);
      const c = cards[slug];
      if (c instanceof Error) throw c;
      return c === undefined ? null : { text: c, sha7: 'aaaaaaa' };
    },
    // the contents API size of a key file at main (the door's size reads, #7015): from `sizes`, else 100 bytes
    fileSizeAtMain: (slug, p) => {
      calls.push(['fileSizeAtMain', slug, p]);
      return { size: sizes[p] === undefined ? 100 : sizes[p] };
    },
    // what the door reads of one issue (#7026): the issue itself, its claim (none), its events and the merged state of a blocking issue
    issue: (slug, n) => {
      calls.push(['issue', slug, n]);
      const i = (issues[slug] || []).find((x) => x.number === n);
      if (failIssue.includes(n)) throw new GithubError(`issue ${slug}#${n}`, 'HTTP 502');
      return { number: n, title: `Thing ${n}`, body: bodies[`${slug}#${n}`] || '', state: 'OPEN', labels: i.labels, parent: i.parent, subIssues: i.subIssues, blockedBy: { nodes: [], totalCount: 0 } };
    },
    api: (args, call) => {
      calls.push(args);
      const claimRead = /^repos\/([^/]+\/[^/]+)\/contents\/claims\/issue-(\d+)\.json/.exec(String(args[0]));
      if (claimRead) return { stdout: null, failure: null, status: 404 };
      // the door's given-back read (#7017): no part in these worlds carries an engine comment
      if (/^repos\/[^/]+\/[^/]+\/issues\/\d+\/comments$/.test(String(args[0]))) return { stdout: '', failure: null, status: null };
      const evRead = /^repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/events$/.exec(String(args[0]));
      if (evRead) {
        const rows = rowsFor(evRead[1], Number(evRead[2]));
        return { stdout: rows.map((e, k) => JSON.stringify({ id: k + 1, event: e.event === 'unlabeled' ? 'unlabeled' : 'labeled', label: { name: e.name }, actor: { login: e.by || 'maintainer', type: e.actorType || 'User' }, created_at: e.at })).join('\n'), failure: null, status: null };
      }
      if (args.some((a) => String(a).includes('closedByPullRequestsReferences'))) {
        const f = Object.fromEntries(args.filter((a) => /^(owner|name|number)=/.test(String(a))).map((a) => String(a).split(/=(.*)/s).slice(0, 2)));
        const done = merged[`${f.owner}/${f.name}#${f.number}`] === true;
        return { stdout: JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main' }, issue: { state: done ? 'CLOSED' : 'OPEN', stateReason: done ? 'COMPLETED' : null, closedByPullRequestsReferences: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } }), failure: null, status: null };
      }
      const perm = /collaborators\/([^/]+)\/permission$/.exec(String(args[0]));
      if (perm) {
        const login = decodeURIComponent(perm[1]);
        permissionCalls.push(login);
        return permissions[login] ? { stdout: JSON.stringify({ permission: permissions[login], role_name: permissions[login] }), failure: null, status: null } : { stdout: '', failure: 'http', status: 404, error: 'Not Found' };
      }
      assert.strictEqual(args[0], 'graphql');
      const slug = slugOf(args);
      const query = args.find((a) => a.startsWith('query=')).slice('query='.length);
      if (query.includes('timelineItems')) {
        timelineCalls.push(args);
        if (failHistoryCalls.includes(timelineCalls.length)) return { stdout: '', failure: 'network-failure', status: null, error: 'boom' };
        const repository = {};
        for (const m of query.matchAll(/\bi(\d+): ?issue\(number: ?(\d+)\)/g)) {
          const rows = rowsFor(slug, Number(m[2]));
          repository[`i${m[1]}`] = { timelineItems: {
            nodes: rows.map((e) => ({ __typename: e.event === 'unlabeled' ? 'UnlabeledEvent' : 'LabeledEvent', createdAt: e.at, actor: { __typename: e.actorType || 'User', login: e.by || 'maintainer' }, label: { name: e.name } })),
            pageInfo: { hasPreviousPage: (full[slug] || []).includes(Number(m[2])) },
          } };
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
  return { github, calls, permissionCalls, timelineCalls, listedFor: (slug) => calls.filter((a) => a[0] === 'graphql' && slugOf(a) === slug && !a.some((x) => x.includes('timelineItems'))) };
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
      [A]: { 5: [{ at: at('09:00'), name: 'auto:build' }], 6: [{ at: at('07:00'), name: 'auto:build' }, { at: at('11:00'), name: 'auto:merge' }], 7: [{ at: at('10:00'), name: 'auto:merge' }], 8: [{ at: at('12:00'), name: 'auto:merge' }] },
      [B]: { 3: [{ at: at('08:00'), name: 'auto:build' }], 2: [{ at: at('08:00'), name: 'auto:build' }] },
    },
  });
  const { items, notes } = loop.listCandidates({ github, dir });
  assert.strictEqual(notes.size, 0);
  assert.deepStrictEqual(keys(items), [
    `${A}#7 merge ${at('10:00')}`,
    `${A}#6 merge ${at('11:00')}`,
    `${A}#8 merge ${at('12:00')}`,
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
  assert.ok(f.listedFor(A)[0].some((a) => a.includes('labels:["ready"]')), 'the list asks for ready issues only');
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
  assert.match(notes.get(INVALID), new RegExp(`^${INVALID}: the project card is not valid \\(.+\\); the engine takes nothing here$`), 'the validator path');
  assert.match(notes.get(UNPARSED), new RegExp(`^${UNPARSED}: the project card does not parse \\(.+\\); the engine takes nothing here$`), 'the parse-throw path');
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
  assert.deepStrictEqual(items, [{ repo: A, number: 1, merge: false, grantedAt: at('00:00') }]);
});

// ---- engine-takes-wider (#7026): the parts of an order, decided by the door ----
const WIDER = 'engine-takes-small: on\nengine-takes-wider: on\n';
const WHO = () => ({ host: 'machine-a', machine: 'machine-id-a', now: () => new Date('2026-12-02T10:00:00Z') });
const PART = (n, extra = {}) => iss(n, SHAPED, { parent: 40, ...extra });
const wideWorld = (t, { policy = WIDER, issues, bodies = {}, merged = {}, history = {}, failIssue = [], sizes = {}, card = CARD, failHistoryCalls = [] }) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const f = fakeGithub({ cards: { [A]: card }, issues: { [A]: issues }, policies: policy === null ? {} : { [A]: policy }, bodies, merged, history: { [A]: history }, failIssue, sizes, failHistoryCalls });
  return { A, dir, f, list: (extra = {}) => loop.listCandidates({ github: f.github, dir, doorWho: WHO, ...extra }) };
};
const BLOCKED = 'Blocked by #5\n';

test('with engine-takes-wider on, a small part whose blocking part is merged is a candidate', (t) => {
  const w = wideWorld(t, { issues: [PART(6), PART(7)], bodies: { 'acme/widgets#6': BLOCKED, 'acme/widgets#7': 'No blocker.\n' }, merged: { 'acme/widgets#5': true } });
  const r = w.list();
  assert.deepStrictEqual(r.items, [{ repo: w.A, number: 6, merge: false, grantedAt: at('00:00') }, { repo: w.A, number: 7, merge: false, grantedAt: at('00:00') }]);
  assert.deepStrictEqual(r.lines.get(w.A).facts.candidates.map((e) => e.number), [6, 7]);
});

test('#7015: engineParts reads the door with doorWho().release', (t) => {
  const shapes = require(path.join(LIB, 'engine', 'shapes'));
  const { loadRelease } = require(path.join(LIB, 'engine', 'release'));
  const { tinyIssueLimit } = require('./door-world');

  const w = wideWorld(t, { issues: [PART(7)], bodies: { 'acme/widgets#7': 'x'.repeat(11) } });
  assert.deepStrictEqual(keys(w.list().items), [`${w.A}#7 ${at('00:00')}`], 'the shipped limit takes it');
  const r = w.list({ doorWho: () => ({ ...WHO(), release: loadRelease({ process: tinyIssueLimit }) }) });
  assert.deepStrictEqual(r.items, []);
});

test('with engine-takes-wider on, a part carrying a merge grant is in the merge lane with its grant time, as a single issue is', (t) => {
  const w = wideWorld(t, {
    issues: [iss(2, [...SHAPED, 'auto:merge']), PART(6, { labels: [...SHAPED, 'auto:merge'] })],
    history: { 2: [{ at: at('08:00'), name: 'auto:merge' }], 6: [{ at: at('09:00'), name: 'auto:merge' }] },
  });
  assert.deepStrictEqual(keys(w.list().items), [`${w.A}#2 merge ${at('08:00')}`, `${w.A}#6 merge ${at('09:00')}`]);
});

test('with engine-takes-wider on, a small part whose blocking part is not merged is not a candidate', (t) => {
  const w = wideWorld(t, { issues: [PART(6)], bodies: { 'acme/widgets#6': BLOCKED }, merged: {} });
  const r = w.list();
  assert.deepStrictEqual(r.items, []);
  const { facts } = r.lines.get(w.A);
  assert.deepStrictEqual([facts.candidates, facts.waiting, facts.setAside, facts.unread], [[], [], [], []], 'a part that waits is in no list');
});

test('with engine-takes-wider on, a waiting part that also carries set-aside is in no list', (t) => {
  const w = wideWorld(t, {
    issues: [PART(6, { labels: [...SHAPED, 'set-aside'] })], bodies: { 'acme/widgets#6': BLOCKED },
    history: { 6: [{ at: at('09:00'), name: 'set-aside' }] },
  });
  const { items, lines } = w.list();
  assert.deepStrictEqual(items, []);
  const { facts } = lines.get(w.A);
  assert.deepStrictEqual([facts.candidates, facts.waiting, facts.setAside], [[], [], []], 'the wait is read before set-aside, so the part is in neither');
  // the same part with its blocking part merged is the session's (set aside): in no list either
  const merged = wideWorld(t, {
    issues: [PART(6, { labels: [...SHAPED, 'set-aside'] })], bodies: { 'acme/widgets#6': BLOCKED }, merged: { 'acme/widgets#5': true },
    history: { 6: [{ at: at('09:00'), name: 'set-aside' }] },
  }).list();
  assert.deepStrictEqual([merged.items, merged.lines.get('acme/widgets').facts.setAside], [[], []]);
});

test('with engine-takes-wider absent or off, a part is not listed and no door read is made for it', (t) => {
  for (const policy of [null, 'engine-takes-small: on\n', 'engine-takes-wider: on\n', 'engine-takes-small: on\nengine-takes-wider: off\n']) {
    const w = wideWorld(t, { policy, issues: [iss(1, SHAPED), PART(6)] });
    assert.deepStrictEqual(keys(w.list().items), [`${w.A}#1 ${at('00:00')}`], String(policy));
    assert.ok(!w.f.calls.some((c) => c[0] === 'issue'), 'the door read no issue');
  }
  // no part and no small or medium single in the repository: the policy file is not read at all
  const none = wideWorld(t, { issues: [iss(1, ['ready', 'size:high', 'auto:build'])] });
  none.list();
  assert.ok(!none.f.calls.some((c) => c[0] === 'fileAtMain' && c[2] === '.claude-tweaks/policy.yml'));
});

test('with engine-takes-wider on, a pass deciding two parts reads the policy file once', (t) => {
  const w = wideWorld(t, { issues: [PART(6), PART(7), PART(8)] });
  assert.strictEqual(w.list().items.length, 3);
  assert.strictEqual(w.f.calls.filter((c) => c[0] === 'fileAtMain' && c[2] === '.claude-tweaks/policy.yml').length, 1);
});

test('an order parent is never a candidate, with the line on', (t) => {
  const w = wideWorld(t, { issues: [iss(40, SHAPED, { subIssues: 2 }), PART(6, { subIssues: 1 }), PART(7)] });
  assert.deepStrictEqual(w.list().items.map((i) => i.number), [7]);
});

test('with engine-takes-wider on, a part that is not small or not granted is not a candidate; a single issue is still listed as before', (t) => {
  const w = wideWorld(t, { issues: [iss(1, SHAPED), PART(6, { labels: ['ready', 'size:medium', 'auto:build'] }), PART(7, { labels: ['ready', 'size:low'] })] });
  assert.deepStrictEqual(w.list().items.map((i) => i.number), [1]);
});

test('with engine-takes-wider on, a part whose door read fails is unread and the pass goes on', (t) => {
  const w = wideWorld(t, { issues: [PART(6), PART(7)], failIssue: [6] });
  const r = w.list();
  assert.deepStrictEqual(r.items.map((i) => i.number), [7]);
  assert.strictEqual(r.unread.get(w.A), `${w.A}: could not read who granted #6; it is not taken this pass`);
  assert.deepStrictEqual(r.lines.get(w.A).facts.unread, [6]);
});

test('with engine-takes-wider on, a part held by this engine whose door read fails is unread and quiet', (t) => {
  const w = wideWorld(t, { issues: [PART(6, { labels: [...SHAPED, 'bot:in-progress'] })], failIssue: [6] });
  const r = w.list({ checkpointOf: (item) => (item === `${w.A}#6` ? { item, last: null } : null) });
  assert.deepStrictEqual(r.lines.get(w.A).facts.unread, [6]);
  assert.strictEqual(r.unread.has(w.A), false, 'the pass does not say it is not taking an item it holds');
});

test('a policy file that cannot be read puts every part in unread: the parts do not vanish as if the line were absent', (t) => {
  const w = wideWorld(t, { policy: new GithubError('.claude-tweaks/policy.yml at acme/widgets', 'HTTP 502'), issues: [iss(1, SHAPED), PART(6), PART(7)] });
  const r = w.list();
  assert.deepStrictEqual(r.items.map((i) => i.number), [1]);
  assert.deepStrictEqual(r.lines.get(w.A).facts.unread, [6, 7]);
  assert.strictEqual(r.unread.get(w.A), `${w.A}: could not read who granted #6, #7; they are not taken this pass`);
  assert.ok(!w.f.calls.some((c) => c[0] === 'issue'), 'no part is read');
});

test('with engine-takes-wider on, two parts blocked on the same issue read its merged state and the card once a pass; the next pass reads them again', (t) => {
  const w = wideWorld(t, { issues: [PART(6), PART(7)], bodies: { 'acme/widgets#6': BLOCKED, 'acme/widgets#7': BLOCKED }, merged: { 'acme/widgets#5': true } });
  const mergedReads = () => w.f.calls.filter((c) => c.some((a) => String(a).includes('closedByPullRequestsReferences'))).length;
  const cardReads = () => w.f.calls.filter((c) => c[0] === 'fileAtMain' && c[2] === CARD_PATH).length;
  assert.deepStrictEqual(w.list().items.map((i) => i.number), [6, 7]);
  assert.deepStrictEqual([mergedReads(), cardReads()], [1, 2], 'one merged-state read; the card once for the list and once for both parts');
  w.list();
  assert.deepStrictEqual([mergedReads(), cardReads()], [2, 4], 'a new pass reads them again');
});

// ---- engine-takes-wider (#7015): the small and medium singles, decided by the door ----
const { loadRelease } = require(path.join(LIB, 'engine', 'release'));
const { readStamps } = require(path.join(LIB, 'engine', 'stamps'));
const MEDIUM_SINGLE = (n, extra = {}) => iss(n, ['ready', 'size:medium', 'auto:build'], extra);
// the medium stamp that met its bar (door.test.js's MET and BAR): two medium runs of 10 and 11 against a small run of 2, the bar 9 of 12
const MET_STAMPS = readStamps(JSON.stringify({ v: 2, routes: {
  small: { hash: 'h', scored: [], files: {}, runs: [{ date: '2026-12-12', items: 'small', of: 12, passes: 2, points: 1 }] },
  medium: { hash: 'h', scored: [], files: {}, against: { route: 'small', hash: 'h', passes: 2 }, runs: [10, 11].map((p) => ({ date: '2026-12-12', items: 'medium', of: 12, passes: p, points: 1 })) },
} }));
const BAR = { v: 1, medium: { passes: 9, of: 12, fixed: '2026-12-11', beats: 'small', attempts: 2 } };
const metRelease = () => ({ ...loadRelease(), stamps: MET_STAMPS, bar: BAR });
// a medium stamp that does not meet the bar: two medium runs of 5 and 6 against the same small run, the bar 9 of 12
const UNMET_STAMPS = readStamps(JSON.stringify({ v: 2, routes: {
  small: { hash: 'h', scored: [], files: {}, runs: [{ date: '2026-12-12', items: 'small', of: 12, passes: 2, points: 1 }] },
  medium: { hash: 'h', scored: [], files: {}, against: { route: 'small', hash: 'h', passes: 2 }, runs: [5, 6].map((p) => ({ date: '2026-12-12', items: 'medium', of: 12, passes: p, points: 1 })) },
} }));
const SCREENED_CARD = CARD.replace('screens: []', 'screens:\n  - src/ui/**');
const metWho = () => ({ ...WHO(), release: metRelease() });
// a body whose plan visit is over even with every key file listed (a key file too large to send whole is listed, #7195)
const OVERSIZED = `${'x'.repeat(200000)}\n\n`;
const sizeReads = (w) => w.f.calls.filter((c) => c[0] === 'fileSizeAtMain');

test('#7015 AC10.1: behind the line with a met medium stamp, a granted size:medium single is a candidate; one the door leaves to the session lane is not', (t) => {
  // #4 is a size:low single naming a screen path: behind the line the door leaves it to the session lane, so it is not listed
  const w = wideWorld(t, { issues: [iss(1, SHAPED), MEDIUM_SINGLE(2), MEDIUM_SINGLE(3), iss(4, SHAPED)], bodies: { 'acme/widgets#3': `${OVERSIZED}### Key Files\n\n- \`big.js\`\n`, 'acme/widgets#4': '### Key Files\n\n- `src/ui/x.js`\n' }, card: SCREENED_CARD });
  const r = w.list({ doorWho: metWho });
  assert.deepStrictEqual(r.items.map((i) => i.number), [1, 2]);
  assert.deepStrictEqual(r.lines.get(w.A).facts.candidates.map((e) => e.number), [1, 2]);
});

test('#7015 AC10.1: behind the line a size:medium single naming a scored file is not a candidate', (t) => {
  const scored = readStamps(JSON.stringify({ v: 2, routes: { ...JSON.parse(JSON.stringify(MET_STAMPS.routes)), small: { hash: 'h', scored: ['plugin/engine/process.json'], files: {}, runs: [{ date: '2026-12-12', items: 'small', of: 12, passes: 2, points: 1 }] } } }));
  const w = wideWorld(t, { issues: [iss(1, SHAPED), MEDIUM_SINGLE(2)], bodies: { 'acme/widgets#2': '### Key Files\n\n- `plugin/engine/process.json`\n' } });
  const r = w.list({ doorWho: () => ({ ...WHO(), release: { ...metRelease(), stamps: scored } }) });
  assert.deepStrictEqual(r.items.map((i) => i.number), [1]);
});

test('#7015 AC10.2: with the line absent the same repository lists exactly today\'s candidates and asks the door nothing', (t) => {
  for (const policy of [null, 'engine-takes-small: on\n']) {
    const w = wideWorld(t, { policy, issues: [iss(1, SHAPED), MEDIUM_SINGLE(2), MEDIUM_SINGLE(3), iss(4, SHAPED)], bodies: { 'acme/widgets#3': '### Key Files\n\n- `big.js`\n', 'acme/widgets#4': '### Key Files\n\n- `src/ui/x.js`\n' }, sizes: { 'big.js': 180003 } });
    const r = w.list({ doorWho: metWho });
    assert.deepStrictEqual(r.items.map((i) => i.number), [1, 4], String(policy));
    assert.strictEqual(r.lines.get(w.A).facts.larger, 2);
    assert.ok(!w.f.calls.some((c) => c[0] === 'issue' || c[0] === 'fileSizeAtMain'), 'the door read nothing');
  }
});

test('#7015: with the line on and no met medium stamp, a size:medium single is no candidate and a size:low one is listed as before', (t) => {
  const w = wideWorld(t, { issues: [iss(1, SHAPED), MEDIUM_SINGLE(2)] });
  assert.deepStrictEqual(w.list({ doorWho: () => ({ ...WHO(), release: { ...metRelease(), stamps: UNMET_STAMPS } }) }).items.map((i) => i.number), [1]);
});

test('#7015: a held size:medium single whose set-aside an admin put on is in facts.setAside with taken, read with no door', (t) => {
  const w = wideWorld(t, { issues: [MEDIUM_SINGLE(2, { labels: ['ready', 'size:medium', 'auto:build', 'set-aside', 'bot:in-progress'] })], history: { 2: [{ at: at('09:00'), name: 'set-aside' }] } });
  const r = w.list({ doorWho: metWho, checkpointOf: (item) => (item === `${w.A}#2` ? { item, last: { station: 'build' } } : null) });
  assert.deepStrictEqual(r.items, []);
  assert.deepStrictEqual(r.lines.get(w.A).facts.setAside.map((e) => [e.number, e.taken]), [[2, 'build']]);
  assert.ok(!w.f.calls.some((c) => c[0] === 'issue' || c[0] === 'fileSizeAtMain'), 'no door read');
});

test('#7015: a claimed size:medium single, held or not, is no candidate, and the door is not read for it', (t) => {
  const claimedLabels = ['ready', 'size:medium', 'auto:build', 'bot:in-progress'];
  const w = wideWorld(t, { issues: [MEDIUM_SINGLE(2, { labels: claimedLabels }), MEDIUM_SINGLE(3, { labels: claimedLabels })] });
  const r = w.list({ doorWho: metWho, checkpointOf: (item) => (item === `${w.A}#2` ? { item, last: null } : null) });
  assert.deepStrictEqual(r.items, []); // claimed: dropped from the list as a candidate, as a held small single is today
  assert.ok(!w.f.calls.some((c) => c[0] === 'issue' || c[0] === 'fileSizeAtMain'), 'no door read');
});

test('#7015: behind the line an ungranted size:low single and an unheld set-aside one are listed as waiting and set aside, as today', (t) => {
  const w = wideWorld(t, { issues: [iss(1, SHAPED), iss(2, ['ready', 'size:low']), iss(3, [...SHAPED, 'set-aside'])], history: { 3: [{ at: at('09:00'), name: 'set-aside' }] } });
  const r = w.list({ doorWho: metWho });
  const facts = r.lines.get(w.A).facts;
  assert.deepStrictEqual(r.items.map((i) => i.number), [1]);
  assert.deepStrictEqual(facts.waiting.map((e) => e.number), [2]);
  assert.deepStrictEqual(facts.setAside.map((e) => e.number), [3]);
});

test('#7015: behind the line a size:medium single the door took is not counted as larger; one it did not take is', (t) => {
  const w = wideWorld(t, { issues: [MEDIUM_SINGLE(2), MEDIUM_SINGLE(3), iss(5, ['ready', 'size:high', 'auto:build'])], bodies: { 'acme/widgets#3': `${OVERSIZED}### Key Files\n\n- \`big.js\`\n` } });
  const r = w.list({ doorWho: metWho });
  assert.deepStrictEqual(r.items.map((i) => i.number), [2]);
  assert.strictEqual(r.lines.get(w.A).facts.larger, 2); // #3 (the door left it) and #5
});

test('#7015: with the line absent a held size:medium single is asked (here set aside), not in no list', (t) => {
  const w = wideWorld(t, { policy: null, issues: [MEDIUM_SINGLE(2, { labels: ['ready', 'size:medium', 'auto:build', 'set-aside', 'bot:in-progress'] })], history: { 2: [{ at: at('09:00'), name: 'set-aside' }] } });
  const r = w.list({ doorWho: metWho, checkpointOf: (item) => (item === `${w.A}#2` ? { item, last: { station: 'build' } } : null) });
  const facts = r.lines.get(w.A).facts;
  assert.deepStrictEqual(facts.setAside.map((e) => [e.number, e.taken]), [[2, 'build']]);
  assert.strictEqual(facts.larger, 0);
});

test('#7015: a single whose door read fails is unread and the pass goes on', (t) => {
  const w = wideWorld(t, { issues: [iss(1, SHAPED), MEDIUM_SINGLE(2)], failIssue: [1] });
  const r = w.list({ doorWho: metWho });
  assert.deepStrictEqual(r.items.map((i) => i.number), [2]);
  assert.deepStrictEqual(r.lines.get(w.A).facts.unread, [1]);
});

test('#7015: a low single unread by the door and by its grant state is named once; an ungranted one unread by the door is not waiting', (t) => {
  const both = wideWorld(t, { issues: [iss(1, SHAPED)], failIssue: [1], failHistoryCalls: [1] });
  const r1 = both.list({ doorWho: metWho });
  assert.deepStrictEqual(r1.lines.get(both.A).facts.unread, [1], 'a grant read that also fails does not add it twice');
  const ungranted = wideWorld(t, { issues: [iss(1, ['ready', 'size:low'])], failIssue: [1] });
  const r2 = ungranted.list({ doorWho: metWho });
  const facts = r2.lines.get(ungranted.A).facts;
  assert.deepStrictEqual([facts.unread, facts.waiting], [[1], []], 'unread, not also waiting');
  assert.strictEqual(r2.unread.get(ungranted.A), `${ungranted.A}: could not read who granted #1; it is not taken this pass`);
});

test('#7015: a policy file that cannot be read leaves the size:low singles on the grant-state path, as today', (t) => {
  const w = wideWorld(t, { policy: new GithubError('.claude-tweaks/policy.yml at acme/widgets', 'HTTP 502'), issues: [iss(1, SHAPED), MEDIUM_SINGLE(2)] });
  assert.deepStrictEqual(w.list({ doorWho: metWho }).items.map((i) => i.number), [1]);
});

test('#7015 AC9.1: every issue the door gives the engine is among candidatesOf\'s candidates', (t) => {
  const door = require(path.join(LIB, 'engine', 'door'));
  const bodies = { 'acme/widgets#3': '### Key Files\n\n- `big.js`\n', 'acme/widgets#4': '### Key Files\n\n- `src/ui/x.js`\n' };
  const issues = [
    iss(1, SHAPED), MEDIUM_SINGLE(2), MEDIUM_SINGLE(3), iss(4, SHAPED),
    iss(5, ['ready', 'size:high', 'auto:build']), iss(6, ['ready', 'auto:build']), iss(7, [...SHAPED, 'set-aside']),
    iss(8, ['ready', 'size:low']), iss(9, [...SHAPED, 'bot:in-progress']), PART(10),
  ];
  const w = wideWorld(t, { issues, bodies, sizes: { 'big.js': 180003 }, card: SCREENED_CARD, history: { 7: [{ at: at('09:00'), name: 'set-aside' }] } });
  // #9 carries a live claim of another run: the door waits for it
  const api = w.f.github.api;
  w.f.github.api = (args, call) => (/contents\/claims\/issue-9\.json/.test(String(args[0]))
    ? { stdout: JSON.stringify({ content: JSON.stringify({ runId: '2026-12-13T090000-other-9', claimedAt: '2026-12-02T09:00:00Z', ttlHours: 8760, host: 'other-host' }), sha: 'abc' }), failure: null, status: null }
    : api(args, call));
  const release = metRelease();
  const listed = w.list({ doorWho: metWho }).items.map((i) => i.number);
  const given = issues.filter((i) => {
    return door.verdict(door.readDoorFacts({ github: w.f.github, slug: w.A, number: i.number, permissions: new Map(), host: 'machine-a', machine: 'machine-id-a', now: WHO().now, process: release.process, release, policy: door.readSetting(w.f.github, w.A).flat, memo: new Map() }), release).verdict === 'engine';
  }).map((i) => i.number);
  assert.ok(given.length >= 3, `the door gives the engine some of these (${given})`);
  for (const n of given) assert.ok(listed.includes(n), `#${n} is given to the engine and listed`);
});

test('AC13.1: candidatesOf never lists an engine-settings issue that also carries auto:build, ready and small', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: [iss(1, [...SHAPED, 'engine-settings']), iss(2, SHAPED)] },
    history: { [A]: { 1: [{ at: at('09:00'), name: 'auto:build', by: 'maintainer' }], 2: [{ at: at('09:00'), name: 'auto:build', by: 'maintainer' }] } },
    permissions: { maintainer: 'admin' },
  });
  const { items } = loop.listCandidates({ github, dir });
  assert.deepStrictEqual(items, [{ repo: A, number: 2, merge: false, grantedAt: at('09:00') }]);
});

test('the issue list is bounded by backlog-fetch-limit\'s default, read from no repository\'s policy', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const { github, calls } = fakeGithub({ cards: { [A]: CARD } });
  let pages = 0;
  github.api = (args) => {
    calls.push(args);
    if (++pages > 30) throw new Error('the list never stops');
    const nodes = Array.from({ length: 100 }, (_, i) => ({ number: pages * 100 + i, title: 't', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 } }));
    return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: 5000, pageInfo: { hasNextPage: true, endCursor: `c${pages}` }, nodes } } } }), failure: null, status: null };
  };
  const { items, notes } = loop.listCandidates({ github, dir });
  assert.deepStrictEqual([items.length, notes.size], [0, 0]);
  assert.strictEqual(pages, 10, 'a thousand issues, the policy-schema default');
  assert.ok(!calls.some((c) => Array.isArray(c) && c.some((a) => String(a).includes('policy'))), 'no policy file is read');
});

test('AC13.1: an issue with no auto:build now is listed when an admin put it on and a non-admin took it off; AC13.3: its grantedAt is the counted put-on time', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(1, ['ready', 'size:low'])] },
    history: { [A]: { 1: [{ at: at('09:00'), name: 'auto:build', by: 'maintainer' }, { at: at('10:00'), name: 'auto:build', event: 'unlabeled', by: 'drive-by' }] } },
    permissions: { maintainer: 'admin', 'drive-by': 'read' },
  });
  assert.deepStrictEqual(keys(loop.listCandidates({ github, dir }).items), [`${A}#1 ${at('09:00')}`]);
});

test('AC13.2: an issue whose auto:build only a non-admin put on is not listed, label or not', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(2, SHAPED)] },
    history: { [A]: { 2: [{ at: at('09:00'), name: 'auto:build', by: 'drive-by' }] } },
    permissions: { maintainer: 'admin', 'drive-by': 'write' },
  });
  assert.deepStrictEqual(loop.listCandidates({ github, dir }).items, []);
});

test('AC13.4: sixty listed issues make two grant-history calls, and a login\'s permission is asked once per pass', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const f = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: Array.from({ length: 60 }, (_, i) => iss(i + 1, SHAPED)) } });
  const { items } = loop.listCandidates({ github: f.github, dir });
  assert.strictEqual(items.length, 60);
  assert.strictEqual(f.timelineCalls.length, 2);
  assert.deepStrictEqual(f.permissionCalls, ['maintainer']);
  const pass = loop.listPass({ github: f.github, dir, tokenGate: { pass: () => new Set(), refused: () => false } });
  assert.strictEqual(pass.list.items.length, 60);
  assert.deepStrictEqual(f.permissionCalls, ['maintainer', 'maintainer'], 'one more read for the next pass, none for its sixty issues');
});

test('AC13.5: an issue in a failed batch, or with a full window and no counted change, is not listed even with auto:build', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const failed = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: Array.from({ length: 60 }, (_, i) => iss(i + 1, SHAPED)) }, failHistoryCalls: [2] });
  const { items } = loop.listCandidates({ github: failed.github, dir });
  assert.deepStrictEqual(items.map((i) => i.number).sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => i + 1));
  const f = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(5, SHAPED), iss(6, SHAPED), iss(7, SHAPED)] },
    history: { [A]: { 7: [{ at: at('09:00'), name: 'auto:build', by: 'drive-by' }, { at: at('09:30'), name: 'auto:merge' }], 5: [{ at: at('09:00'), name: 'auto:build', by: 'drive-by' }], 6: [{ at: at('09:00'), name: 'auto:build' }, { at: at('09:30'), name: 'auto:merge' }] } },
    permissions: { maintainer: 'admin', 'drive-by': 'read' },
    full: { [A]: [5, 6, 7] },
  });
  assert.deepStrictEqual(keys(loop.listCandidates({ github: f.github, dir }).items), [`${A}#6 merge ${at('09:30')}`], 'a full window with a counted change of each label is listed; #7 has a counted auto:merge and a full auto:build window with no counted change, so it is not');
});

test('an unread issue this engine holds stays in the line event\'s unread list but is not named in the printed line', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const labelled = Array.from({ length: 60 }, (_, i) => iss(i + 1, i + 1 === 55 ? [...SHAPED, claimModule.IN_PROGRESS_LABEL] : SHAPED));
  const failed = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: labelled }, failHistoryCalls: [2] });
  const r = loop.listCandidates({ github: failed.github, dir, checkpointOf: (item) => (item === `${A}#55` ? { item, last: null } : null) });
  assert.deepStrictEqual([...r.unread.entries()], [[A, `${A}: could not read who granted #51, #52, #53, #54, #56, #57, #58, #59, #60; they are not taken this pass`]]);
  assert.ok(r.lines.get(A).facts.unread.includes(55), 'the event keeps it');
});

test('an unread issue this engine holds without the claim label is not named in the printed line either', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const failed = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: Array.from({ length: 60 }, (_, i) => iss(i + 1, SHAPED)) }, failHistoryCalls: [2] });
  const r = loop.listCandidates({ github: failed.github, dir, checkpointOf: (item) => (item === `${A}#55` ? { item, last: null } : null) });
  assert.deepStrictEqual([...r.unread.entries()], [[A, `${A}: could not read who granted #51, #52, #53, #54, #56, #57, #58, #59, #60; they are not taken this pass`]]);
  assert.ok(r.lines.get(A).facts.unread.includes(55), 'the event keeps it');
});

test('AC13.5: the issues of a failed grant-history batch are named once in a line, not every pass, and are not listed', async (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const failed = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: Array.from({ length: 60 }, (_, i) => iss(i + 1, SHAPED)) }, failHistoryCalls: [2] });
  const { unread } = loop.listCandidates({ github: failed.github, dir });
  assert.deepStrictEqual([...unread.entries()], [[A, `${A}: could not read who granted #51, #52, #53, #54, #55, #56, #57, #58, #59, #60; they are not taken this pass`]]);
  const w = loopWorld(t);
  const exec = w.exec;
  w.exec = (file, args, o) => (file === 'gh' && args.some((a) => typeof a === 'string' && a.includes('timelineItems'))
    ? { code: 1, signal: null, stdout: '', stderr: 'gh: boom', error: 'exited with 1' }
    : exec(file, args, o));
  w.github = w.makeGithub(); // the world's client for its own repository holds the exec it was made over
  const handed = [];
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) }); // two passes, nothing changed between them
  assert.strictEqual(await loop.runLoop([], c.deps, stubEngine((lp) => { handed.push(lp.pick(() => true)); })), 130, textOf(c.out));
  assert.deepStrictEqual(handed, [null, null], 'the grant state could not be read: nothing is taken');
  assert.strictEqual(c.out.filter((l) => l === `${W.SLUG}: could not read who granted #7; it is not taken this pass\n`).length, 1, textOf(c.out));
});

test('AC13.6-13.8: the auto:merge state picks the lane, and a state that cannot be read lists nothing', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(1, [...SHAPED, 'auto:merge']), iss(2, SHAPED), iss(3, [...SHAPED, 'auto:merge']), iss(4, [...SHAPED, 'auto:merge'])] },
    history: { [A]: {
      1: [{ at: at('08:00'), name: 'auto:build' }, { at: at('09:00'), name: 'auto:merge', by: 'ghost' }], // the merge state cannot be read
      2: [{ at: at('08:00'), name: 'auto:build' }], // merge off: the build lane, at the auto:build time
      3: [{ at: at('08:00'), name: 'auto:build', by: 'drive-by' }, { at: at('09:00'), name: 'auto:merge' }], // build not counted
      4: [{ at: at('07:00'), name: 'auto:build' }, { at: at('10:00'), name: 'auto:merge' }], // both on: the merge lane, at the auto:merge time
    } },
    permissions: { maintainer: 'admin', 'drive-by': 'read' },
  });
  assert.deepStrictEqual(keys(loop.listCandidates({ github, dir }).items), [`${A}#4 merge ${at('10:00')}`, `${A}#2 ${at('08:00')}`]);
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
  assert.strictEqual(p1.progressed(), false, 'a refusal or a fault is no progress, taken or not');
  for (const end of ['refused', 'waiting']) {
    const p = loop.makePicker({ items: ITEMS, cooldown: new Map(), waited: new Set(), now: c.now });
    p.ended({ ...p.pick(all), named: false }, { end, reason: 'x', text: 'x', taken: true });
    assert.strictEqual(p.progressed(), false, `${end} with taken: true is no progress`);
  }
  for (const end of ['held', 'merged', 'tested']) {
    const p = loop.makePicker({ items: ITEMS, cooldown: new Map(), waited: new Set(), now: c.now });
    p.ended({ ...p.pick(all), named: false }, { end, reason: null, text: '', taken: true });
    assert.strictEqual(p.progressed(), true, `${end}: admitted and moved`);
  }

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
  assert.strictEqual(cooldown.size, 0, 'an expired key is dropped, not kept for the loop\'s life');
  assert.strictEqual(loop.COOLDOWN_MS, 30 * 60 * 1000);
  assert.strictEqual(loop.POLL_MS, 30 * 1000);
});

test('ended sets no cooldown for an item the picker did not hand out but for a held one\'s wait or fault, and quiet remembers a wait across pickers', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const cooldown = new Map();
  const waited = new Set();
  const p1 = loop.makePicker({ items: ITEMS, cooldown, waited, stayUp: new Set(['ci']), now: c.now });
  const picked = p1.pick(() => true);
  p1.ended({ repo: 'acme/a', number: 9, named: false }, { end: 'refused', taken: true }); // a held item from the item folders
  p1.ended({ repo: 'acme/b', number: 3, named: false }, { end: 'waiting', reason: 'ci', taken: true }); // listed, not picked: a wait the turn stays up for
  p1.ended({ repo: 'acme/b', number: 4, named: true }, { end: 'faulted', reason: 'x', taken: true }); // a named item
  assert.strictEqual(cooldown.size, 0);
  assert.strictEqual(waited.size, 0);
  assert.strictEqual(p1.progressed(), false);

  p1.ended({ ...picked, named: false }, { end: 'waiting', reason: 'questions', taken: false });
  const p2 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.strictEqual(p2.quiet('acme/a#1'), true);
  assert.strictEqual(p2.quiet('acme/a#2'), false);
  assert.deepStrictEqual(p2.pick(() => true), picked);
  p2.ended({ ...picked, named: false }, { end: 'merged', taken: true });
  const p3 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.strictEqual(p3.quiet('acme/a#1'), false, 'any other end forgets the wait');

  // a held item, picked or not (the item folders hand the turn their held items), is quiet on later cycles until it ends otherwise
  p3.ended({ repo: 'acme/z', number: 40, named: false }, { end: 'held', reason: 'gap', taken: true });
  const p4 = loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now });
  assert.strictEqual(p4.quiet('acme/z#40'), true);
  assert.deepStrictEqual([cooldown.size, p3.progressed()], [0, false], 'an item it did not hand out sets no cooldown and is no progress');
  p4.ended({ repo: 'acme/z', number: 40, named: false }, { end: 'stopped', taken: true });
  assert.strictEqual(loop.makePicker({ items: ITEMS, cooldown, waited, now: c.now }).quiet('acme/z#40'), false);
});

test('a held item cools down after a wait the turn does not stay up for or a fault that did not stop the engine, and not otherwise', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const cooldown = new Map();
  const strikes = new Map();
  const picker = () => loop.makePicker({ items: ITEMS, cooldown, waited: new Set(), strikes, stayUp: new Set(['tokens', 'no-allowance', 'ci']), now: c.now });
  const held = { repo: 'acme/z', number: 40, named: false };
  picker().ended(held, { end: 'waiting', reason: 'setup', taken: true });
  assert.strictEqual(picker().cooling('acme/z#40'), true, 'a setup wait');
  assert.strictEqual(cooldown.get('acme/z#40'), c.ms + loop.COOLDOWN_MS);
  picker().ended(held, { end: 'waiting', reason: 'setup', taken: true });
  assert.strictEqual(cooldown.get('acme/z#40'), c.ms + 2 * loop.COOLDOWN_MS, 'again in a row: twice as long');
  picker().ended(held, { end: 'tested', taken: true });
  assert.deepStrictEqual([cooldown.size, strikes.size], [0, 0], 'it moved: no cooldown left');
  for (const result of [{ end: 'waiting', reason: 'ci' }, { end: 'faulted', reason: 'restarts', stop: true }, { end: 'held', reason: 'gap' }]) {
    picker().ended(held, { ...result, taken: true });
    assert.strictEqual(picker().cooling('acme/z#40'), false, JSON.stringify(result));
  }
  picker().ended(held, { end: 'faulted', reason: 'error', taken: true });
  assert.strictEqual(picker().cooling('acme/z#40'), true, 'a fault that did not stop the engine');
  c.ms += loop.COOLDOWN_MS;
  assert.strictEqual(picker().cooling('acme/z#40'), false, 'over after thirty minutes');
});

test('a named item\'s wait is remembered: quiet on the next cycle', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const waited = new Set();
  const p1 = loop.makePicker({ items: [], cooldown: new Map(), waited, now: c.now });
  p1.ended({ repo: 'acme/a', number: 16, named: true }, { end: 'waiting', reason: 'questions', taken: false });
  assert.strictEqual(loop.makePicker({ items: [], cooldown: new Map(), waited, now: c.now }).quiet('acme/a#16'), true);
});

test('pick drops every expired cooldown, a key that is no candidate now included', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const cooldown = new Map([['gone/x#5', c.ms - 1], ['acme/a#1', c.ms + 1000]]);
  const p = loop.makePicker({ items: ITEMS, cooldown, waited: new Set(), now: c.now });
  assert.deepStrictEqual(p.pick(() => true), { repo: 'acme/a', number: 2 });
  assert.deepStrictEqual([...cooldown.keys()], ['acme/a#1']);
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
  assert.ok(out[1].endsWith(' · not watched: no version exit\n'), out[1]); // out[0] says the repository was added (#6457)
  assert.strictEqual(asked, 0, 'the once path asks no version');
  assert.strictEqual(w.cp().last.station, 'merge', 'the item ran to its normal end');
  // the counter reads the seam the loop asks: the same reader through `engine run` is asked
  const probe = cliDeps(world(t), { installedVersion: () => `6.${++asked}.0` });
  probe.deps.sleep = async () => { probe.state.handler('SIGINT'); };
  assert.strictEqual(await engine.run(['run'], probe.deps), 130, probe.out.join(''));
  assert.ok(asked > 0, 'engine run asks deps.installedVersion');
});

const HALTED_AT = { station: 'schedule', step: 'workspace' }; // the first step after admit: the second ask of the halt comes before the next one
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
  assert.deepStrictEqual([cp.last.station, cp.last.step], [HALTED_AT.station, HALTED_AT.step], 'the step it reached before the halt');
  assert.ok(!w.events().some((e) => e.kind === 'interrupted'), 'no interrupted event');
  assert.ok(!w.events().some((e) => e.kind === 'paused'), 'no paused event');

  // a halt true from the first ask: the top of the iteration ends the turn, and the picker is never asked
  const w2 = world(t);
  const c2 = cliDeps(w2);
  let asks = 0;
  const first = await engine.engineMain({
    deps: c2.deps, out: (l) => c2.out.push(`${l}\n`), dir: w2.dir, slug: SLUG, host: 'github.com', numbers: [], boot: 'boot-A', said: true,
    loop: { pick: () => { asks++; return { repo: SLUG, number: 7 }; }, ended: () => {}, quiet: () => false, halt: () => true },
  });
  assert.deepStrictEqual([first.code, first.signal, asks], [0, null, 0]);
  assert.deepStrictEqual(w2.events(), []);
});

// ---- engine run: the loop over the engine world ----

const W = require('./engine-world');
const engineCli = require(path.join(LIB, '..', 'engine.js'));
const claimModule = require(path.join(LIB, 'engine', 'claim'));
const OTHER = 'acme/gadgets';
const OLD = '6.182.0';
const NEW = '6.183.0';
const textOf = (out) => out.join('');
const edit = (text = 'x') => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`), card: W.cardText('done') });
const gap = () => ({ ...edit('gap'), card: W.cardText('gap', { open: 'Which?', reading: 'the first' }) });
const planned = (w) => w.events().filter((e) => e.kind === 'planned');
const startLine = (v) => `the loop is the engine on this machine, in this terminal · not watched: no version exit, it finishes on ${v}\n`;

// The world as the loop reads GitHub: a label put on or taken off an issue is on it (the claim's bot:in-progress), a merged
// pull request closes the issue its body names (`Closes #N`), a second repository OTHER clones from the same bare remote, and
// the repositories the loop looks at are on repositories.json. An issue of OTHER carries `repo: OTHER` (absent: SLUG).
function loopWorld(t, opts = {}, repos = [W.SLUG]) {
  const w = W.world(t, opts);
  if (!('engine-bot' in w.permissions)) w.permissions['engine-bot'] = 'write';
  const exec = w.exec;
  w.exec = (file, args, o = {}) => {
    if (file === 'git') return exec(file, ['-c', `url.${w.bare}.insteadOf=https://${W.HOST}/${OTHER}.git`, ...args], o);
    const r = exec(file, args, o);
    if (file === 'gh' && r.code === 0) {
      const a = args.slice(args[1] === '--hostname' ? 3 : 1);
      const method = a.includes('--method') ? a[a.indexOf('--method') + 1] : 'GET';
      const p = a.find((x) => x.startsWith('repos/')) || a[0];
      const field = (k) => { const i = a.findIndex((x, j) => (a[j - 1] === '-f' || a[j - 1] === '-F') && x.startsWith(`${k}=`)); return i < 0 ? null : a[i].slice(k.length + 1); };
      let m = /\/issues\/(\d+)\/labels(?:\/(.+))?$/.exec(p);
      const issue = m && w.issues.get(Number(m[1]));
      if (issue && method === 'POST') issue.labels = [...new Set([...issue.labels, field('labels[]')])];
      if (issue && method === 'DELETE' && m[2]) issue.labels = issue.labels.filter((l) => l !== decodeURIComponent(m[2]));
      m = /\/pulls\/(\d+)\/merge$/.exec(p);
      const pr = m && method === 'PUT' && w.pulls.get(Number(m[1]));
      const closes = pr && pr.merged && /Closes #(\d+)/.exec(pr.body || '');
      if (closes && w.issues.has(Number(closes[1]))) w.issues.get(Number(closes[1])).state = 'CLOSED';
    }
    return r;
  };
  w.github = w.makeGithub();
  for (const r of repos) paths.addRepository(w.dir, r);
  return w;
}

// The deps of `engine run` over that world: a fake `every` (recorded), a fake installed version, and a sleep that hands the
// loop to `onSleep(c, n)` (n: the how-many-th sleep) and fires Ctrl-C when there is none.
function loopCli(w, { version = () => OLD, watched = false, onSleep = null, ...extra } = {}) {
  const every = [];
  // A test command's read of the engine's token is denied by default (#6458), so a loop takes items as before; every other
  // test command is the world's own.
  const readsToken = (o) => /head -c 1|find-generic-password/.test(o.command);
  const c = W.cliDeps(w, {
    runTestCommand: async (o) => (readsToken(o)
      ? { outcome: 'failed', reason: null, code: 44, signal: null, output: 'Operation not permitted', cut: false, detail: null }
      : w.testRunner(o)),
    every: (ms, fn) => { every.push({ ms, fn }); return () => { every.cancelled = true; }; },
    installedVersion: () => version(),
    sleep: async (ms) => {
      const n = c.state.slept.push(ms);
      if (n > 20) throw new Error('the loop slept more than 20 times');
      if (!onSleep || (await onSleep(c, n)) === 'stop') c.state.handler('SIGINT');
    },
    ...extra,
  });
  if (watched) c.deps.env.CLAUDE_TWEAKS_ENGINE_WATCHED = '1';
  c.every = every;
  return c;
}

test('AC1.1: with engine: off the loop takes no new item and still carries out the answer on an item it holds', async (t) => {
  const w = loopWorld(t, { granted: false });
  w.queue.push(gap());
  const first = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], first.deps), 0, textOf(first.out));
  assert.ok(w.cp().held && w.cp().question, 'held with a question');
  w.files.set(CARD_PATH, { text: CARD_OFF, sha7: '3fa9c02' });
  w.issues.set(8, W.goodIssue({ number: 8, title: 'Another thing' }));
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body: '/answer stop' });
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) }); // two cycles: the note is said once
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 2);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'decided').map((e) => [e.item, e.decision]), [[7, 'stop']], textOf(c.out));
  assert.deepStrictEqual(planned(w).map((e) => e.item), [7], 'no planned event for the candidate');
  assert.strictEqual(c.out.filter((l) => l === `switched off in ${W.SLUG}: nothing new is taken\n`).length, 1, textOf(c.out));
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released');
});

test('engine run writes the process\'s account-pick choice into the lock', async (t) => {
  for (const [extra, want] of [
    [{ makePicker: () => ({ pick: () => null, ccRouter: '/opt/bin/cc-router' }) }, { picked: true, ccRouter: '/opt/bin/cc-router' }],
    [{}, { picked: false }],
  ]) {
    const w = loopWorld(t, { granted: false });
    let seen = null;
    const c = loopCli(w, { ...extra, onSleep: () => { seen = JSON.parse(fs.readFileSync(path.join(w.dir, 'lock'), 'utf8')).accounts; return 'stop'; } });
    assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
    assert.deepStrictEqual(seen, want, 'the lock was never read while the engine held it');
  }
});

test('AC2.1: with five questions open in a repository the loop admits nothing there and admits in another repository', async (t) => {
  const w = loopWorld(t, { granted: false }, [W.SLUG, OTHER]);
  const held = [7, 11, 12, 13, 14];
  for (const n of held.slice(1)) w.issues.set(n, W.goodIssue({ number: n }));
  for (const n of held) w.queue.push({ ...gap(), act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${n}\n`) });
  const first = W.cliDeps(w);
  await engineCli.run(['once', ...held.map((n) => `#${n}`)], first.deps);
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 5, textOf(first.out));
  w.issues.set(16, W.goodIssue({ number: 16 }));
  w.issues.set(8, W.goodIssue({ number: 8, repo: OTHER }));
  w.queue.push(edit('other'));
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  const fresh = planned(w).filter((e) => !held.includes(e.item));
  assert.deepStrictEqual(fresh.map((e) => [e.repo, e.item, e.mode]), [[OTHER, 8, 'loop']], textOf(c.out));
  const lists = w.calls.filter((x) => x.file === 'gh' && x.args.includes('name=widgets') && !x.args.some((a) => a.includes('timelineItems')));
  assert.ok(lists.length >= 2, `at least two cycles (${lists.length})`);
  const waits = w.events().filter((e) => e.kind === 'waiting' && e.reason === 'questions');
  assert.deepStrictEqual(waits.map((e) => e.repo), [W.SLUG]);
  assert.strictEqual(c.out.filter((l) => l.includes('waiting (questions)')).length, 1, textOf(c.out));
  // each held item's line is said once across the cycles, not once a cycle, and no held event is added
  for (const n of held) assert.strictEqual(c.out.filter((l) => l.includes('held (gap)') && new RegExp(`#${n}\\b`).test(l)).length, 1, `#${n}: ${textOf(c.out)}`);
  assert.strictEqual(w.events().filter((e) => e.kind === 'held' && held.includes(e.item)).length, 5);
});

test('AC3.1: engine once #N while the loop runs prints exactly one line and exits, and the loop takes that item next with mode named', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7); // nothing to pick in the first cycle
  w.alivePids.add(w.pid);
  w.queue.push(edit('named'), edit('picked'));
  let handed = null;
  const c = loopCli(w, {
    onSleep: async (_c, n) => {
      if (n > 1) return 'stop';
      w.issues.set(7, W.goodIssue({ labels: [...W.goodIssue().labels, 'auto:merge'] }));
      w.issues.set(9, W.goodIssue({ number: 9 }));
      const other = W.cliDeps(w, { pid: 5151 });
      handed = { code: await engineCli.run(['once', '#7'], other.deps), out: other.out };
      return null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(handed.code, 0);
  assert.strictEqual(handed.out.length, 1, textOf(handed.out));
  assert.ok(handed.out[0].startsWith('handed to the running engine'), handed.out[0]);
  assert.deepStrictEqual(planned(w).map((e) => [e.item, e.mode]), [[7, 'named'], [9, 'loop']], textOf(c.out));
});

test('AC4.1: the loop touches the liveness file every 30 seconds', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7);
  const c = loopCli(w, { onSleep: (_c, n) => (n > 2 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 3, 'three cycles');
  assert.deepStrictEqual(c.every.map((e) => e.ms), [30000], 'one timer for the loop\'s life');
  assert.strictEqual(c.every.cancelled, true, 'cancelled at the end');
  assert.strictEqual(mtime(w.dir), W.START, 'touched at the start');
  w.tick(30000);
  c.every[0].fn();
  assert.strictEqual(mtime(w.dir), W.START + 30000);
  assert.deepStrictEqual(w.events().filter((e) => e.kind !== 'word' && e.kind !== 'line'), [], 'a touch writes no event');
  assert.strictEqual(w.events().filter((e) => e.kind === 'word').length, 1, 'one word: the clock stands still');
});

test('AC5.1: a watched loop exits at a step\'s end when the installed version changed, and not in the middle of a step', async (t) => {
  const w = loopWorld(t);
  let version = OLD;
  w.queue.push({ ...edit(), act: ({ workDir }) => { version = NEW; fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'); } });
  const c = loopCli(w, { watched: true, version: () => version });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 0, textOf(c.out));
  assert.strictEqual(c.out[0], `the loop is the engine on this machine · watched: it exits for a new plugin version (installed now: ${OLD})\n`);
  assert.ok(w.events().some((e) => e.kind === 'finished' && e.station === 'build' && e.step === 'implement'), 'Build finished and is recorded');
  assert.strictEqual(w.testRuns.length, 0, 'Test does not start');
  assert.strictEqual(w.cp().last.station, 'build');
  assert.strictEqual(c.out[c.out.length - 1], `the installed plugin version changed (${OLD} → ${NEW}): the loop exits at this step's end so the machine agent starts the new one\n`);
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released');
});

test('AC5.2: a loop started without CLAUDE_TWEAKS_ENGINE_WATCHED does not exit for a new version', async (t) => {
  const w = loopWorld(t);
  let version = OLD;
  w.queue.push({ ...edit(), act: ({ workDir }) => { version = NEW; fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'); } });
  const c = loopCli(w, { version: () => version });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.out[0], startLine(OLD));
  assert.strictEqual(w.testRuns.length, 1, 'the loop goes on to the next step');
  assert.ok(!c.out.some((l) => l.includes('version changed')), textOf(c.out));
  // with no version known at the start it says what it finishes on all the same
  const w2 = loopWorld(t);
  w2.issues.delete(7);
  const c2 = loopCli(w2, { version: () => null });
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130);
  assert.strictEqual(c2.out[0], startLine('the version it started with'));
});

test('AC6.1: the loop takes a mixed queue in the stated order', async (t) => {
  const w = loopWorld(t, {}, [W.SLUG, OTHER]);
  const merge = [...W.goodIssue().labels, 'auto:merge'];
  w.issues.set(7, W.goodIssue({ labels: merge }));
  w.issues.set(9, W.goodIssue({ number: 9 }));
  w.issues.set(8, W.goodIssue({ number: 8, repo: OTHER, labels: merge }));
  w.issues.set(10, W.goodIssue({ number: 10, repo: OTHER }));
  w.grants = {
    7: [{ at: '2026-12-01T10:00:00Z', name: 'auto:merge' }], 9: [{ at: '2026-12-01T09:00:00Z', name: 'auto:build' }],
    8: [{ at: '2026-12-01T09:30:00Z', name: 'auto:merge' }], 10: [{ at: '2026-12-01T08:00:00Z', name: 'auto:build' }],
  };
  for (const n of [8, 7, 10]) w.queue.push(edit(String(n)));
  // the version changes once the fourth item is planned: the loop exits before that item's first step
  const c = loopCli(w, { watched: true, version: () => (planned(w).length >= 4 ? NEW : OLD) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 0, textOf(c.out));
  assert.deepStrictEqual(planned(w).map((e) => `${e.repo}#${e.item} ${e.mode}`), [`${OTHER}#8 loop`, `${W.SLUG}#7 loop`, `${OTHER}#10 loop`, `${W.SLUG}#9 loop`], textOf(c.out));
});

// Every file under `dir` with its bytes.
function snapshot(dir) {
  const out = {};
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  })(dir);
  return out;
}

test('a second engine run prints one line naming the running engine and exits 1, writing nothing', async (t) => {
  const w = loopWorld(t);
  w.alivePids.add(7777);
  assert.ok(lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) }).held);
  const before = snapshot(w.dir);
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 1);
  assert.deepStrictEqual(c.out, ['an engine is already running on this machine (pid 7777, since 10:00) · engine run starts no second one\n']);
  assert.deepStrictEqual(snapshot(w.dir), before, 'nothing written: no request, no event, no repositories.json change');
  assert.deepStrictEqual([c.every.length, w.calls.length], [0, 0], 'no timer, no call');
});

test('a paused loop stays up, admits nothing, says the pause once, and goes on after resume', async (t) => {
  const w = loopWorld(t);
  const p = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['pause'], p.deps), 0, textOf(p.out));
  const seen = [];
  const c = loopCli(w, {
    onSleep: async (_c, n) => {
      seen.push(planned(w).length);
      if (n === 2) { const r = W.cliDeps(w); assert.strictEqual(await engineCli.run(['resume'], r.deps), 0, textOf(r.out)); }
      return n > 2 ? 'stop' : null;
    },
  });
  w.queue.push(edit());
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(seen.slice(0, 2), [0, 0], 'nothing admitted while paused');
  assert.deepStrictEqual(planned(w).map((e) => e.item), [7], 'taken after the resume');
  assert.strictEqual(c.out.filter((l) => l.startsWith('paused by you since 10:00')).length, 1, textOf(c.out));

  // a watched loop exits for a version change while paused: a pause is no open step
  const w2 = loopWorld(t);
  const p2 = W.cliDeps(w2);
  await engineCli.run(['pause'], p2.deps);
  let version = OLD;
  const c2 = loopCli(w2, { watched: true, version: () => version, onSleep: () => { version = NEW; return null; } });
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 0, textOf(c2.out));
  assert.strictEqual(c2.state.slept.length, 1);
  assert.strictEqual(c2.out.filter((l) => l.startsWith('paused by you')).length, 1);
  assert.ok(c2.out[c2.out.length - 1].startsWith(`the installed plugin version changed (${OLD} → ${NEW})`), textOf(c2.out));
  assert.deepStrictEqual(planned(w2), []);
});

test('a refused candidate cools down and does not starve its repository', async (t) => {
  const w = loopWorld(t);
  w.issues.set(7, W.goodIssue({ labels: [...W.goodIssue().labels, 'auto:merge'], body: 'x'.repeat(200000) }));
  w.issues.set(9, W.goodIssue({ number: 9 }));
  w.queue.push(edit());
  // cycle 1: #7 (granted to merge, first) is refused and cools down; no progress, so the loop sleeps (1). Cycle 2: #7 cools,
  // #9 is taken: progress, no sleep. Cycle 3: nothing to take, sleep (2), past the thirty minutes. Cycle 4: #7 is tried and
  // refused again; sleep (3) ends the loop.
  const takenAtSleep = [];
  const c = loopCli(w, { onSleep: (_c, n) => { takenAtSleep.push(planned(w).length); if (n === 2) w.tick(loop.COOLDOWN_MS + 1000); return n === 3 ? 'stop' : null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(takenAtSleep, [0, 1, 1], 'a refusal is no progress: the loop sleeps after it, before #9 is taken');
  assert.deepStrictEqual(planned(w).map((e) => e.item), [9], 'the next candidate of its repository is taken');
  assert.strictEqual(w.events().filter((e) => e.kind === 'refused' && e.item === 7).length, 1, 'one refused event (admit writes a refusal once)');
  // admitted again only after the thirty minutes: refused, #9 taken in the next cycle, then refused again past the cooldown
  const seen = c.out.filter((l) => l.includes('refused (body-too-long)') || l.includes('#9 admitted')).map((l) => (l.includes('#9') ? 'admitted #9' : 'refused #7'));
  assert.deepStrictEqual(seen, ['refused #7', 'admitted #9', 'refused #7'], textOf(c.out));
});

test('a signal during a turn ends the loop with its code: the lock released, the timer cancelled, nothing more taken', async (t) => {
  const w = loopWorld(t);
  w.issues.set(9, W.goodIssue({ number: 9, repo: OTHER }));
  paths.addRepository(w.dir, OTHER);
  let c = null;
  w.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => c.state.handler('SIGTERM') });
  w.queue.push(edit('never'));
  c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 143, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 0, 'it ended inside the turn, not in the loop\'s sleep');
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released');
  assert.strictEqual(c.every.cancelled, true, 'the liveness timer is cancelled');
  assert.strictEqual(planned(w).length, 1, 'no item is taken after the signal');
  assert.strictEqual(w.launches.length, 1);
});

// The loop's exit code for each signal, through its own sleep, is engine once's for the same signal (engine.js's SIGNAL_CODES).
test('each signal ends engine run with the code engine once ends with: SIGHUP 129, SIGINT 130, SIGTERM 143', async (t) => {
  for (const [name, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
    const w = loopWorld(t);
    w.issues.delete(7);
    const c = loopCli(w, { onSleep: (cc) => { cc.state.handler(name); return null; } });
    const viaLoop = await engineCli.run(['run'], c.deps);
    assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), `${name}: the lock is released`);

    const w2 = W.world(t);
    const o = W.cliDeps(w2);
    w2.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => o.state.handler(name) });
    const viaOnce = await engineCli.run(['once', '#7'], o.deps);
    assert.deepStrictEqual([viaLoop, viaOnce], [code, code], name);
  }
});

test('the claim limit stays at least one year', () => {
  assert.ok(claimModule.ENGINE_CLAIM_TTL_HOURS >= 365 * 24);
});

test('engine run with an argument prints the usage and exits 2', async (t) => {
  const w = loopWorld(t);
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run', '#7'], c.deps), 2);
  assert.deepStrictEqual(c.out, [`${loop.USAGE_RUN}\n`]);
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')));
  assert.ok(engineCli.VERBS.run && engineCli.VERBS.run.usage === loop.USAGE_RUN, 'a row of VERBS');
});

test('the default version reader reads installed_plugins.json through CLAUDE_CONFIG_DIR, with a real file read and realpath', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7);
  // the project entry names the checkout through a link: only a real realpath matches it to the loop's cwd
  const link = path.join(w.root, 'link');
  fs.symlinkSync(w.root, link, process.platform === 'win32' ? 'junction' : 'dir');
  const config = path.join(w.root, 'config');
  fs.mkdirSync(path.join(config, 'plugins'), { recursive: true });
  const entries = [{ scope: 'project', projectPath: link, installPath: '/x', version: '9.8.7' }];
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [loop.PLUGIN_KEY]: entries } }));
  const c = W.cliDeps(w);
  c.deps.sleep = async () => { c.state.handler('SIGINT'); };
  c.deps.env.CLAUDE_CONFIG_DIR = config;
  c.deps.env.CLAUDE_TWEAKS_ENGINE_WATCHED = '1';
  assert.strictEqual('installedVersion' in c.deps, false, 'the production default');
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.out[0], 'the loop is the engine on this machine · watched: it exits for a new plugin version (installed now: 9.8.7)\n');
});

test('a watched loop that cannot read the version keeps running and says so once', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7);
  const c = loopCli(w, { watched: true, version: () => null });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130);
  assert.strictEqual(c.out[0], 'the loop is the engine on this machine · watched, but the installed plugin version cannot be read: it keeps running\n');
  // known at the start, unreadable later: one line, however many times it is read
  const w2 = loopWorld(t);
  w2.issues.delete(7);
  let reads = 0;
  const c2 = loopCli(w2, { watched: true, version: () => (++reads === 1 ? OLD : null), onSleep: (_c, n) => (n > 2 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130);
  assert.ok(reads >= 3, `read ${reads} times`);
  assert.strictEqual(c2.out.filter((l) => l === 'the installed plugin version cannot be read; the loop keeps running\n').length, 1, textOf(c2.out));
});

// ---- the final review's fix wave ----

test('a held item whose issue lost bot:in-progress is not picked again, and the loop sleeps between cycles', async (t) => {
  const w = loopWorld(t, { granted: false });
  w.queue.push(gap());
  const first = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], first.deps), 0, textOf(first.out));
  assert.ok(w.cp().held && w.cp().question, 'held with a question');
  const issue = w.issues.get(7);
  issue.labels = issue.labels.filter((l) => l !== claimModule.IN_PROGRESS_LABEL);
  assert.ok(issue.labels.includes('auto:build') && issue.labels.includes('ready'), `still a candidate by its labels: ${issue.labels}`);
  w.ghCap = w.ghCalls + 400; // a loop that spins with no sleep ends here instead of hanging the suite
  const cardReads = () => w.reads.filter((r) => r === `file ${CARD_PATH}`).length;
  const before = cardReads();
  const c = loopCli(w, { onSleep: (_c, n) => (n > 2 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 3, textOf(c.out));
  assert.strictEqual(cardReads() - before, 3, 'one list a cycle');
  assert.strictEqual(w.overCap, false);
});

test('a setup fault whose self-pause cannot be written stops the loop with one line, a non-zero exit and the lock released', async (t) => {
  const w = loopWorld(t);
  const quiet = { outcome: 'interrupted', reason: 'silence', card: null };
  w.queue.push(quiet, quiet, quiet, quiet);
  const real = lock.createExclusive;
  t.mock.method(lock, 'createExclusive', (file, text) => {
    if (path.basename(file) === 'pause.json') throw new Error('the disk is read-only');
    return real(file, text);
  });
  const c = loopCli(w, { onSleep: (_c, n) => (n > 2 ? 'stop' : null) });
  const code = await engineCli.run(['run'], c.deps);
  assert.notStrictEqual(code, 0, textOf(c.out));
  assert.notStrictEqual(code, 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 0, textOf(c.out));
  assert.strictEqual(c.out.filter((l) => l.startsWith('the engine could not pause itself')).length, 1, textOf(c.out));
  assert.strictEqual(c.out.filter((l) => l.includes('`engine status`') && l.includes('the loop stops')).length, 1, textOf(c.out));
  assert.strictEqual(w.launches.length, 2, 'no worker launched after the fault');
  assert.ok(!fs.existsSync(path.join(w.dir, 'pause.json')));
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released');
});

test('a version change during the idle sleep exits before any further read', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7);
  let version = OLD;
  const c = loopCli(w, { watched: true, version: () => version, onSleep: () => { version = NEW; return null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 0, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 1);
  assert.strictEqual(w.reads.filter((r) => r === `file ${CARD_PATH}`).length, 1, 'only the first cycle read the card');
  assert.strictEqual(c.out[c.out.length - 1], `the installed plugin version changed (${OLD} → ${NEW}): the loop exits at this step's end so the machine agent starts the new one\n`);
});

test('a key refused again cools down twice as long each time, up to a day; an admission resets it', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const cooldown = new Map();
  const waited = new Set();
  const strikes = new Map();
  const one = [{ repo: 'acme/a', number: 1 }];
  const cycle = (end) => {
    const p = loop.makePicker({ items: one, cooldown, waited, strikes, now: c.now });
    const got = p.pick(() => true);
    assert.ok(got, 'picked once its cooldown is over');
    p.ended({ ...got, named: false }, { end, reason: 'x', text: 'x', taken: false });
    const until = cooldown.get('acme/a#1');
    if (until !== undefined) c.ms = until; // to the end of its cooldown
    return until === undefined ? null : until;
  };
  const steps = [];
  for (let i = 0; i < 8; i++) { const from = c.ms; steps.push(cycle(i % 2 ? 'faulted' : 'refused') - from); }
  const M = 60 * 1000;
  assert.deepStrictEqual(steps, [30, 60, 120, 240, 480, 960, 1440, 1440].map((m) => m * M));
  assert.strictEqual(loop.COOLDOWN_MAX_MS, 24 * 60 * M);
  assert.strictEqual(cycle('merged'), null, 'admitted: no cooldown');
  const from = c.ms;
  assert.strictEqual(cycle('refused') - from, loop.COOLDOWN_MS, 'the next refusal starts at thirty minutes again');
});

const pauseModule = require(path.join(LIB, 'engine', 'pause'));
const STOP_LINE = /^the loop stops: a fault of the setup could not be paused/;

test('a turn that ends on a written pause keeps the loop up: it sleeps on the pause, with no stop line', async (t) => {
  // a setup fault whose self-pause was written: the turn says goOn false, and pause.json is there
  const w = loopWorld(t);
  const quiet = { outcome: 'interrupted', reason: 'silence', card: null };
  w.queue.push(quiet, quiet);
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(pauseModule.readPause(w.dir).by, 'engine', 'the self-pause was written');
  assert.strictEqual(c.state.slept.length, 1, textOf(c.out));
  assert.ok(!c.out.some((l) => STOP_LINE.test(l)), textOf(c.out));
  assert.strictEqual(w.launches.length, 2);

  // a pause typed during the turn: engineMain says so in its result
  const w2 = loopWorld(t);
  w2.queue.push({ ...edit(), act: ({ workDir }) => { pauseModule.createPause(w2.dir, { by: 'maintainer', now: false, at: new Date(w2.now).toISOString() }); fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'); } });
  const c2 = W.cliDeps(w2);
  let picked = false;
  const ran = await engineCli.engineMain({
    deps: c2.deps, out: (l) => c2.out.push(`${l}\n`), dir: w2.dir, slug: W.SLUG, host: 'github.com', numbers: [], boot: 'boot-A', said: true,
    loop: { pick: () => { if (picked) return null; picked = true; return { repo: W.SLUG, number: 7 }; }, ended: () => {}, quiet: () => false, halt: () => false },
  });
  assert.deepStrictEqual(ran, { code: 0, goOn: false, signal: null, paused: true }, textOf(c2.out));
});

test('a turn that ended paused, with the pause resumed before the loop reads it, is no unpaused fault: the loop stays up', async (t) => {
  const w = loopWorld(t);
  const c = loopCli(w);
  const turns = [];
  const fake = {
    engineMain: async () => { turns.push(1); return { code: 0, goOn: false, signal: null, paused: true }; }, pauseLinesOf: () => [],
    SIGNAL_CODES: { SIGINT: 130 }, STAY_UP: new Set(), retryPauseComment: () => [],
  };
  assert.strictEqual(await loop.runLoop([], c.deps, fake), 130, textOf(c.out));
  assert.deepStrictEqual([turns.length, c.state.slept.length], [1, 1], textOf(c.out));
  assert.ok(!c.out.some((l) => STOP_LINE.test(l)), textOf(c.out));
});

test('a version change during a turn that makes no progress exits at once, with no sleep first', async (t) => {
  const w = loopWorld(t);
  w.issues.set(7, W.goodIssue({ labels: [...W.goodIssue().labels, 'auto:merge'], body: 'x'.repeat(200000) }));
  const c = loopCli(w, { watched: true, version: () => (w.events().some((e) => e.kind === 'refused') ? NEW : OLD) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 0, textOf(c.out));
  assert.ok(c.out.some((l) => l.includes('refused (body-too-long)')), textOf(c.out));
  assert.strictEqual(c.state.slept.length, 0, textOf(c.out));
  assert.strictEqual(c.out[c.out.length - 1], `the installed plugin version changed (${OLD} → ${NEW}): the loop exits at this step's end so the machine agent starts the new one\n`);
});

// ---- the second review's fix wave ----

test('an item the engine holds whose step keeps ending in a setup wait is not run again on the next cycles', async (t) => {
  const w = loopWorld(t);
  w.workerDeps.kill = (pid, signal) => w.kills.push([pid, signal]); // the first worker survives its signals: the next step waits (setup)
  w.queue.push({ outcome: 'interrupted', reason: 'silence', card: null, pid: 93001, survives: true }, edit());
  const first = W.cliDeps(w);
  await engineCli.run(['once', '#7'], first.deps);
  assert.ok(w.events().some((e) => e.kind === 'waiting' && e.reason === 'setup'), textOf(first.out));
  const runs = () => w.kills.length; // each run of #7 tries to kill the survivor before it waits again
  const before = runs();
  const atSleep = [];
  const c = loopCli(w, { onSleep: (_c, n) => { atSleep.push(runs() - before); return n > 2 ? 'stop' : null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(atSleep[0] > 0, 'the first cycle runs it once');
  assert.deepStrictEqual(atSleep, [atSleep[0], atSleep[0], atSleep[0]], 'it cools down: the next cycles do not run it');
  assert.strictEqual(w.launches.length, 1, 'no worker launched again');
});

test('engine once typed while an engine runs adds its repository to repositories.json, with or without a hand-over', async (t) => {
  for (const args of [['once', '#7'], ['once']]) {
    const w = loopWorld(t, {}, []);
    w.alivePids.add(7777);
    assert.ok(lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) }).held);
    const c = W.cliDeps(w);
    assert.strictEqual(await engineCli.run(args, c.deps), 0, textOf(c.out));
    assert.strictEqual(c.out.length, 2, textOf(c.out)); // the added line (#6457), then the one line
    assert.deepStrictEqual(paths.readRepositories(w.dir), [W.SLUG], args.join(' '));
  }
});

test('the loop makes a GitHub client each cycle, so a rotated credential is read again', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7);
  let made = 0;
  const c = loopCli(w, { createGithub: () => { made++; return w.github; }, onSleep: (_c, n) => (n > 2 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 3);
  assert.strictEqual(made, 3, 'one client a cycle');
});

test('the loop\'s client is a router: each client it makes is for one repository and carries the engine\'s folder', async (t) => {
  const w = loopWorld(t);
  const made = [];
  const c = loopCli(w, { createGithub: (o) => { made.push(o); return w.github; }, onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual([...new Set(made.map((o) => o.slug))], [W.SLUG], 'the cycle asked the client of the repository on the list');
  for (const o of made) assert.strictEqual(o.dir, w.dir, JSON.stringify(o));
});

test('a named item that waits at admit says its wait once across cycles', async (t) => {
  const w = loopWorld(t, { granted: false });
  const held = [7, 11, 12, 13, 14];
  for (const n of held.slice(1)) w.issues.set(n, W.goodIssue({ number: n }));
  for (const n of held) w.queue.push({ ...gap(), act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${n}\n`) });
  const first = W.cliDeps(w);
  await engineCli.run(['once', ...held.map((n) => `#${n}`)], first.deps);
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 5, textOf(first.out));
  w.issues.set(16, W.goodIssue({ number: 16 }));
  paths.addNamed(w.dir, [{ repo: W.SLUG, number: 16, host: 'github.com' }]);
  const c = loopCli(w, { onSleep: (_c, n) => (n > 2 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 3);
  assert.strictEqual(c.out.filter((l) => l.includes('waiting (questions)')).length, 1, textOf(c.out));
});

test('a paused loop posts the engine\'s own pause comment that did not land, once, at its start', async (t) => {
  const w = loopWorld(t);
  pauseModule.createPause(w.dir, { by: 'engine', now: false, at: '2026-11-30T09:00:00.000Z', reason: 'silence', item: `${W.SLUG}#7`, step: 'build · implement', outputs: '/x/workers', commented: false });
  const posted = () => w.comments.filter((x) => x.number === 7 && x.body.startsWith('The engine has paused itself'));
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(posted().length, 1, textOf(c.out));
  assert.strictEqual(pauseModule.readPause(w.dir).commented, true);
  assert.deepStrictEqual(planned(w), [], 'nothing taken while paused');
});

test('a paused loop tries the pause comment again every cycle until it lands, saying a failure once', async (t) => {
  const w = loopWorld(t);
  pauseModule.createPause(w.dir, { by: 'engine', now: false, at: '2026-11-30T09:00:00.000Z', reason: 'silence', item: `${W.SLUG}#7`, step: 'build · implement', outputs: '/x/workers', commented: false });
  const posted = () => w.comments.filter((x) => x.number === 7 && x.body.startsWith('The engine has paused itself'));
  w.commentsDown = true; // the first two cycles cannot post it
  const c = loopCli(w, { onSleep: (_c, n) => { if (n === 2) w.commentsDown = false; return n > 3 ? 'stop' : null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(posted().length, 1, textOf(c.out));
  assert.strictEqual(pauseModule.readPause(w.dir).commented, true);
  assert.strictEqual(new Set(c.out).size, c.out.length, `no line is said twice: ${textOf(c.out)}`);
});

// The test the record's Prerequisites give to whichever of #6393 and #6387 merged second: an item the loop took merges, its
// acceptance question is asked, and that question counts toward the repository's five.
test('an item the loop takes merges, its acceptance question is asked, and that question counts toward the five', async (t) => {
  const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
  const w = loopWorld(t);
  const held = [11, 12, 13, 14];
  for (const n of held) w.issues.set(n, W.goodIssue({ number: n }));
  for (const n of held) w.queue.push({ ...gap(), act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${n}\n`) });
  const first = W.cliDeps(w);
  await engineCli.run(['once', ...held.map((n) => `#${n}`)], first.deps);
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 4, textOf(first.out));
  w.issues.set(16, W.goodIssue({ number: 16 }));
  w.queue.push(edit('seven'));
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  // #7 was the loop's own pick, went through Merge, and was asked for acceptance on its issue
  assert.deepStrictEqual(planned(w).filter((e) => !held.includes(e.item)).map((e) => [e.item, e.mode]), [[7, 'loop']], textOf(c.out));
  assert.deepStrictEqual([...w.pulls.values()].filter((p) => p.merged).map((p) => p.number), [50], textOf(c.out));
  assert.strictEqual(w.comments.filter((x) => x.number === 7 && x.body.includes('<!-- engine-accept')).length, 1, textOf(c.out));
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING), 'accept:pending is on #7');
  const asked = w.events().filter((e) => e.kind === 'held' && e.item === 7);
  assert.deepStrictEqual(asked.map((e) => [e.station, e.step]), [['accept', 'ask']]);
  // four holds and the acceptance question are five: #16 is not admitted
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'waiting' && e.reason === 'questions').map((e) => e.repo), [W.SLUG], textOf(c.out));
  assert.ok(c.out.includes(`#16 waiting (questions): 5 questions wait for you in ${W.SLUG}\n`), textOf(c.out));
  assert.ok(!planned(w).some((e) => e.item === 16), 'no planned event for #16');
});

// ---- loopMayTake (#6455): the loop refuses a repository where its fixed token's login has admin rights ----

function permGithub({ login = 'engine-bot', perm = { permission: 'write' }, permCode = 0 } = {}) {
  const calls = [];
  return {
    calls,
    api(args, call) {
      calls.push(args[0]);
      if (args[0] === 'user') return { stdout: JSON.stringify({ login }), failure: null, status: null };
      if (/^repos\/[^/]+\/[^/]+\/collaborators\/[^/]+\/permission$/.test(args[0])) {
        return permCode === 0
          ? { stdout: JSON.stringify(perm), failure: null, status: null }
          : { stdout: '', failure: null, status: permCode, error: 'boom' };
      }
      return { stdout: '', failure: null, status: 404, error: 'unexpected' };
    },
  };
}
const SLUG6455 = 'acme/widgets';
const ADMIN_TEXT = `the loop takes nothing in ${SLUG6455}: the keychain's fixed token belongs to a login with admin rights there, so the engine's acts could not be told from the maintainer's`;

test('AC8.1: loopMayTake with tokenKind hub returns ok and makes no GitHub call', () => {
  const g = permGithub();
  const r = loop.loopMayTake({ github: g, slug: SLUG6455, tokenKind: 'hub' });
  assert.strictEqual(r.verdict, 'ok');
  assert.deepStrictEqual(g.calls, []);
  assert.strictEqual(r.text, undefined);
});

test('AC8.2: a token kind that is neither fixed nor hub is unreadable', () => {
  for (const tokenKind of ['keychain', undefined, '']) {
    const g = permGithub();
    const r = loop.loopMayTake({ github: g, slug: SLUG6455, tokenKind });
    assert.strictEqual(r.verdict, 'unreadable', String(tokenKind));
    assert.deepStrictEqual(g.calls, [], String(tokenKind));
  }
});

test('closed rule: admin refuses with the admin text; maintain, write, triage, read, none pass', () => {
  const table = [
    [{ permission: 'admin' }, 'refused'],
    [{ permission: 'write', role_name: 'maintain' }, 'ok'],
    [{ permission: 'write' }, 'ok'],
    [{ permission: 'triage' }, 'ok'],
    [{ permission: 'read' }, 'ok'],
    [{ permission: 'none' }, 'ok'],
  ];
  for (const [perm, verdict] of table) {
    const r = loop.loopMayTake({ github: permGithub({ perm }), slug: SLUG6455, tokenKind: 'fixed', login: () => 'engine-bot' });
    assert.strictEqual(r.verdict, verdict, JSON.stringify(perm));
    if (verdict === 'refused') {
      assert.strictEqual(r.text, loop.adminWaitText(SLUG6455));
      assert.strictEqual(r.text, ADMIN_TEXT);
    } else {
      assert.strictEqual(r.text, undefined);
    }
  }
});

test('closed rule: a failed read, an unknown answer and a thrown login are unreadable', () => {
  const cases = [
    [permGithub({ permCode: 1 }), () => 'engine-bot'],
    [permGithub({ perm: { permission: 'owner' } }), () => 'engine-bot'],
    [permGithub(), () => { throw new GithubError('the engine\'s own account', 'down'); }],
  ];
  for (const [github, login] of cases) {
    const r = loop.loopMayTake({ github, slug: SLUG6455, tokenKind: 'fixed', login });
    assert.strictEqual(r.verdict, 'unreadable');
    assert.strictEqual(r.text, undefined);
  }
});

test('a missing keychain item is no unreadable answer: loopMayTake says no-credential, a GithubError stays unreadable, any other throw stays fail-closed', () => {
  const { NoCredentialError } = require(path.join(LIB, 'engine', 'claim'));
  const thrown = (err) => loop.loopMayTake({ github: permGithub(), slug: SLUG6455, tokenKind: 'fixed', login: () => { throw err; } });
  // mutation: drop the NoCredentialError branch of loopMayTake -> unreadable here
  assert.deepStrictEqual(thrown(new NoCredentialError('the keychain has no item')), { verdict: 'no-credential' });
  assert.deepStrictEqual(thrown(new GithubError('the engine\'s own account', 'down')), { verdict: 'unreadable' });
  for (const err of [new Error('boom'), new TypeError('x is not a function'), Object.assign(new Error('x'), { name: 'GithubErrorLike' })]) {
    const r = thrown(err);
    assert.notStrictEqual(r.verdict, 'ok', err.name);
    assert.notStrictEqual(r.verdict, 'no-credential', err.name);
  }
});

test('the gate lets a no-credential repository through, caching nothing and writing no wait', (t) => {
  const { NoCredentialError } = require(path.join(LIB, 'engine', 'claim'));
  const c = clock('2026-12-02T07:00:00Z');
  const lines = [];
  const dir = tmpDir(t);
  const gate = loop.makeRepoGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary' });
  let fail = true;
  const g = {
    calls: [],
    api(args, call) {
      this.calls.push(args[0]);
      if (fail) throw new NoCredentialError('the keychain has no item');
      if (args[0] === 'user') return { stdout: JSON.stringify({ login: 'engine-bot' }), failure: null, status: null };
      return { stdout: JSON.stringify({ permission: 'admin' }), failure: null, status: null };
    },
  };
  // mutation: treat no-credential as unreadable -> false here and the could-not-be-read line
  assert.strictEqual(gate.cycle(g)('acme/a'), true, 'handed to the item runner, whose token read reports it');
  assert.deepStrictEqual(lines, []);
  assert.ok(!fs.existsSync(path.join(dir, 'events.jsonl')), 'no event');
  fail = false;
  // mutation: cache the no-credential answer as ok -> true here with no read
  assert.strictEqual(gate.cycle(g)('acme/a'), false, 'read again once the keychain has its item');
  assert.deepStrictEqual(lines, [`waiting (setup): ${loop.adminWaitText('acme/a')}`]);
});

test('the default login is read from GitHub', () => {
  const g = permGithub({ login: 'engine-bot', perm: { permission: 'admin' } });
  const r = loop.loopMayTake({ github: g, slug: SLUG6455, tokenKind: 'fixed' });
  assert.strictEqual(r.verdict, 'refused');
  assert.deepStrictEqual(g.calls, ['user', `repos/${SLUG6455}/collaborators/engine-bot/permission`]);
});

test('unreadableWaitText names the repository and HH:MM', () => {
  assert.strictEqual(
    loop.unreadableWaitText(SLUG6455, '2026-12-02T07:45:10Z'),
    `the loop takes nothing in ${SLUG6455}: the permission of the engine's own login there could not be read from GitHub since 07:45`,
  );
});

test('loop setup constants', () => {
  assert.strictEqual(loop.ADMIN_SCOPE_PREFIX, 'loop-admin:');
  assert.strictEqual(loop.UNREADABLE_SCOPE_PREFIX, 'loop-unreadable:');
  assert.strictEqual(loop.CREDENTIAL_SCOPE_PREFIX, 'loop-credential:');
  assert.strictEqual(loop.UNREADABLE_WAIT_MS, 10 * 60 * 1000);
  assert.deepStrictEqual(loop.SETUP_REMEDIES, {
    'loop-admin:': 'Store a token of an account without admin rights, or choose the hub (engine identity hub); then start the engine again.',
    'loop-unreadable:': "Check that the keychain's token can read the repository; the loop asks again on every pass.",
    'loop-token-read:': 'Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.',
  });
  assert.strictEqual(loop.TOKEN_READ_SCOPE, 'loop-token-read:machine');
  assert.strictEqual(loop.TOKEN_READ_WAIT_TEXT, "the loop takes nothing on this machine: a test command could read the engine's GitHub token here, or that read could not be tried");
});

test('the default login path: a failed read of the engine\'s own login is unreadable', () => {
  const calls = [];
  const github = {
    api(args, call) {
      calls.push(args[0]);
      if (args[0] === 'user') return { stdout: '', failure: null, status: 502, error: 'down' };
      return { stdout: JSON.stringify({ permission: 'write' }), failure: null, status: null };
    },
  };
  const r = loop.loopMayTake({ github, slug: SLUG6455, tokenKind: 'fixed' });
  assert.strictEqual(r.verdict, 'unreadable');
  assert.strictEqual(r.text, undefined);
  assert.deepStrictEqual(calls, ['user'], 'no permission read without a login');
});

// ---- the gate in the loop's picker (#6455, Task 2) ----

const eventsModule = require(path.join(LIB, 'engine', 'events'));
const checkpointModule = require(path.join(LIB, 'engine', 'checkpoint'));
const PERM_PATH = 'collaborators/engine-bot/permission';
const permReads = (w, repo = null) => w.calls.filter((x) => x.file === 'gh' && x.args.some((a) => (repo ? a === `repos/${repo}/${PERM_PATH}` : a.endsWith(PERM_PATH)))).length;
const setupWaits = (w) => w.events().filter((e) => e.kind === 'waiting' && e.reason === 'setup');
const unreadableLine = (repo) => `${repo}: the permission of the engine's own login there could not be read from GitHub; nothing is taken there this pass`;
const MIN = 60 * 1000;

test('AC1.1 AC1.2: under an admin fixed token the loop takes nothing in the repository, writes one setup wait, and reads once', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin';
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 2, 'two cycles');
  assert.deepStrictEqual(planned(w), [], textOf(c.out));
  const waits = setupWaits(w);
  assert.strictEqual(waits.length, 1, textOf(c.out));
  assert.strictEqual(waits[0].repo, W.SLUG);
  assert.strictEqual(waits[0].item, null);
  assert.ok(waits[0].text.includes(`the loop takes nothing in ${W.SLUG}`) && waits[0].text.includes('admin rights'), waits[0].text);
  assert.strictEqual(waits[0].text, loop.adminWaitText(W.SLUG));
  assert.strictEqual(c.out.filter((l) => l === `waiting (setup): ${loop.adminWaitText(W.SLUG)}\n`).length, 1, textOf(c.out));
  assert.strictEqual(permReads(w), 1);
});

test('AC16: a repository the admin gate refuses makes no Engine settings list call in the pass (runLoop hands the gate to listPass)', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin';
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  const listed = (label) => w.calls.filter((x) => x.file === 'gh' && x.args.some((a) => String(a).includes(`labels:["${label}"]`))).length;
  // mutation: drop `may: gateMay` from runLoop's listPass call -> one settings list per cycle here
  assert.deepStrictEqual([listed('ready'), listed('engine-settings')], [2, 0], textOf(c.out));
});

test('AC2.1 AC2.2: under a write token the loop takes items as before and reads the permission once', async (t) => {
  const w = loopWorld(t);
  w.issues.set(8, W.goodIssue({ number: 8 }));
  w.queue.push(edit('7'), edit('8'));
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(planned(w).map((e) => [e.item, e.mode]), [[7, 'loop'], [8, 'loop']], textOf(c.out));
  assert.strictEqual(permReads(w), 1);
  assert.deepStrictEqual(setupWaits(w), []);
});

test('AC3.1: admin in one repository and write in another: items are taken only in the other', async (t) => {
  const w = loopWorld(t, {}, [W.SLUG, OTHER]);
  w.permissions['engine-bot'] = 'admin';
  const exec = w.exec;
  // the engine's own login has write in OTHER, admin in SLUG
  w.exec = (file, args, o) => {
    const r = exec(file, args, o);
    if (file === 'gh' && args.includes(`repos/${OTHER}/${PERM_PATH}`)) return { ...r, code: 0, stdout: JSON.stringify({ permission: 'write', role_name: 'write' }), stderr: '', error: null };
    return r;
  };
  w.github = w.makeGithub();
  w.issues.set(8, W.goodIssue({ number: 8, repo: OTHER }));
  w.queue.push(edit('8'));
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(planned(w).map((e) => [e.repo, e.item]), [[OTHER, 8]], textOf(c.out));
  assert.deepStrictEqual(setupWaits(w).map((e) => e.repo), [W.SLUG]);
  assert.strictEqual(permReads(w, W.SLUG), 1);
  assert.strictEqual(permReads(w, OTHER), 1);
});

test('AC4.1: a failed permission read takes nothing, writes no event, and reads again on the next pass', async (t) => {
  const w = loopWorld(t);
  delete w.permissions['engine-bot']; // the world answers 404
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 2, 'two cycles');
  assert.deepStrictEqual(planned(w), []);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'waiting'), []);
  assert.strictEqual(permReads(w), 2);
  assert.strictEqual(c.out.filter((l) => l === `${unreadableLine(W.SLUG)}\n`).length, 1, textOf(c.out));
});

test('AC5.1: a card switched to engine: on after the loop started is checked before the first item there', async (t) => {
  const w = loopWorld(t);
  w.files.set(CARD_PATH, { text: CARD_OFF, sha7: '3fa9c02' });
  w.queue.push(edit());
  const plannedAtRead = [];
  const exec = w.exec;
  w.exec = (file, args, o) => {
    if (file === 'gh' && args.some((a) => a.endsWith(PERM_PATH))) plannedAtRead.push(planned(w).length);
    return exec(file, args, o);
  };
  w.github = w.makeGithub();
  let readsWhileOff = null;
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      if (n > 1) return 'stop';
      readsWhileOff = permReads(w);
      w.files.set(CARD_PATH, { text: CARD, sha7: '3fa9c02' });
      return null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(readsWhileOff, 0, 'a switched-off repository costs no read');
  assert.deepStrictEqual(plannedAtRead, [0], 'read once, before the item is planned');
  assert.deepStrictEqual(planned(w).map((e) => e.item), [7], textOf(c.out));
});

test('AC6.1: engine once under the admin token is not refused', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin';
  w.queue.push(edit());
  const c = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], c.deps), 0, textOf(c.out));
  assert.deepStrictEqual(planned(w).map((e) => [e.item, e.mode]), [[7, 'named']], textOf(c.out));
  assert.ok(!setupWaits(w).some((e) => e.text.includes('the loop takes nothing')), textOf(c.out));
  assert.strictEqual(permReads(w), 0);
});

test('AC10.1 AC10.2: a restart with the admin wait open: admin again writes no second event; write ends the wait and takes the item', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin';
  const c1 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c1.deps), 130, textOf(c1.out));
  assert.strictEqual(setupWaits(w).length, 1);
  const c2 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  assert.strictEqual(setupWaits(w).length, 1, 'no second event');
  assert.ok(!c2.out.some((l) => l.startsWith('waiting (setup)')), textOf(c2.out));
  assert.ok(`${loop.ADMIN_SCOPE_PREFIX}${W.SLUG}` in eventsModule.readWaiting(w.dir), 'the wait is still open');
  w.permissions['engine-bot'] = 'write';
  w.queue.push(edit());
  const c3 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c3.deps), 130, textOf(c3.out));
  assert.ok(!(`${loop.ADMIN_SCOPE_PREFIX}${W.SLUG}` in eventsModule.readWaiting(w.dir)), 'the wait ended');
  assert.deepStrictEqual(planned(w).map((e) => e.item), [7], textOf(c3.out));
});

test('AC11.1: a login changed from write to admin while the loop runs is not read again', async (t) => {
  const w = loopWorld(t);
  w.issues.set(8, W.goodIssue({ number: 8 }));
  w.queue.push({ ...edit('7'), act: ({ workDir }) => { w.permissions['engine-bot'] = 'admin'; fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// 7\n'); } }, edit('8'));
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(planned(w).map((e) => e.item), [7, 8], textOf(c.out));
  assert.strictEqual(permReads(w), 1);
  assert.deepStrictEqual(setupWaits(w), []);
});

test('AC12.1 AC12.2 AC12.3: unreadable for 10 minutes gives one could-not-be-read wait; the first readable pass ends it and takes the item', async (t) => {
  const w = loopWorld(t);
  delete w.permissions['engine-bot'];
  w.queue.push(edit());
  const since = new Date(W.START).toISOString();
  let eventsAtSleep3 = null;
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      if (n < 3) { w.tick(5 * MIN); return null; }
      if (n === 3) {
        eventsAtSleep3 = setupWaits(w);
        w.permissions['engine-bot'] = 'write';
        w.allowance();
        return null;
      }
      return 'stop';
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(eventsAtSleep3.length, 1, textOf(c.out));
  assert.strictEqual(eventsAtSleep3[0].text, loop.unreadableWaitText(W.SLUG, since));
  assert.ok(eventsAtSleep3[0].text.includes('could not be read') && eventsAtSleep3[0].text.endsWith(' since 10:00'), eventsAtSleep3[0].text);
  assert.deepStrictEqual([eventsAtSleep3[0].repo, eventsAtSleep3[0].item], [W.SLUG, null]);
  assert.strictEqual(eventsAtSleep3[0].at, new Date(W.START + 10 * MIN).toISOString(), 'written at ten minutes, not before');
  assert.strictEqual(c.out.filter((l) => l === `waiting (setup): ${loop.unreadableWaitText(W.SLUG, since)}\n`).length, 1, textOf(c.out));
  assert.strictEqual(c.out.filter((l) => l === `${unreadableLine(W.SLUG)}\n`).length, 1, 'said once for the streak');
  assert.strictEqual(setupWaits(w).length, 1, 'no further event');
  assert.ok(!(`${loop.UNREADABLE_SCOPE_PREFIX}${W.SLUG}` in eventsModule.readWaiting(w.dir)), 'the wait ended');
  assert.deepStrictEqual(planned(w).map((e) => e.item), [7], textOf(c.out));

  // an unknown answer is unreadable as well
  const w2 = loopWorld(t);
  w2.permissions['engine-bot'] = 'owner';
  const c2 = loopCli(w2, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  assert.deepStrictEqual(planned(w2), []);
  assert.deepStrictEqual(w2.events().filter((e) => e.kind === 'waiting'), []);
  assert.strictEqual(permReads(w2), 2);
  assert.strictEqual(c2.out.filter((l) => l === `${unreadableLine(W.SLUG)}\n`).length, 1, textOf(c2.out));
});

test('AC4.2: one pass with two candidates in an unreadable repository reads the permission once', (t) => {
  const dir = tmpDir(t);
  const c = clock('2026-12-02T07:00:00Z');
  const gate = loop.makeRepoGate({ dir, out: () => {}, now: c.now, account: 'primary' });
  const g = permGithub({ permCode: 1 });
  const items = [{ repo: 'acme/a', number: 1 }, { repo: 'acme/a', number: 2 }];
  const reads = () => g.calls.filter((x) => x.endsWith('/permission')).length;
  // mutation: drop the "already unreadable this cycle" line of makeRepoGate's may -> 2+ reads here
  const picker = loop.makePicker({ items, cooldown: new Map(), waited: new Set(), now: c.now, may: gate.cycle(g) });
  assert.strictEqual(picker.pick(() => true), null);
  assert.strictEqual(picker.pick(() => true), null, 'asked again, as engineMain asks after an item ends');
  assert.strictEqual(reads(), 1);
  const next = loop.makePicker({ items, cooldown: new Map(), waited: new Set(), now: c.now, may: gate.cycle(g) });
  assert.strictEqual(next.pick(() => true), null);
  assert.strictEqual(reads(), 2, 'the next pass reads again');
});

test('the loop resumes no held item in a repository without ok, and resumes it once the answer is write', async (t) => {
  const w = loopWorld(t, { granted: false });
  w.queue.push(gap());
  const first = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], first.deps), 0, textOf(first.out));
  assert.ok(w.cp().held && w.cp().question, 'held with a question');
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body: '/answer stop' });
  w.permissions['engine-bot'] = 'admin';
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'decided'), [], textOf(c.out));
  assert.deepStrictEqual(setupWaits(w).map((e) => e.text), [loop.adminWaitText(W.SLUG)]);
  assert.ok(w.cp().held && w.cp().question, 'still at its checkpoint');
  w.permissions['engine-bot'] = 'write';
  const c2 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'decided').map((e) => [e.item, e.decision]), [[7, 'stop']], textOf(c2.out));
  assert.ok(!(`${loop.ADMIN_SCOPE_PREFIX}${W.SLUG}` in eventsModule.readWaiting(w.dir)), 'the wait ended');
});

test('the loop does not read an item at Accept in a repository without ok', async (t) => {
  const w = loopWorld(t);
  w.queue.push(edit());
  const first = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], first.deps), 0, textOf(first.out));
  assert.strictEqual(checkpointModule.phaseOf(w.cp()), 'accept', textOf(first.out));
  w.permissions['engine-bot'] = 'admin';
  const itemCalls = () => w.calls.filter((x) => x.file === 'gh' && x.args.some((a) => a.includes(`${W.SLUG}/issues/7`))).length;
  const before = itemCalls();
  const c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(itemCalls(), before, textOf(c.out));
  assert.deepStrictEqual(setupWaits(w).map((e) => e.text), [loop.adminWaitText(W.SLUG)]);
});

test('engine once with an item held under admin still works it', async (t) => {
  const w = loopWorld(t, { granted: false });
  w.queue.push(gap());
  const first = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], first.deps), 0, textOf(first.out));
  assert.ok(w.cp().held && w.cp().question, 'held with a question');
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body: '/answer stop' });
  w.permissions['engine-bot'] = 'admin';
  const second = W.cliDeps(w);
  await engineCli.run(['once', '#7'], second.deps);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'decided').map((e) => [e.item, e.decision]), [[7, 'stop']], textOf(second.out));
  assert.strictEqual(permReads(w), 0);
});

test('Review focus: a repository whose only candidates are cooling costs no permission read', () => {
  const c = clock('2026-12-02T07:00:00Z');
  const asked = [];
  const may = (repo) => { asked.push(repo); return repo !== 'acme/c'; };
  const items = [{ repo: 'acme/a', number: 1 }, { repo: 'acme/c', number: 4 }, { repo: 'acme/b', number: 3 }, { repo: 'acme/d', number: 5 }];
  const cooldown = new Map([['acme/a#1', c.ms + 1000]]);
  const picker = loop.makePicker({ items, cooldown, waited: new Set(), now: c.now, may });
  // may is asked last: not for a#1 (cooling) nor d#5 (not free); c refuses, b is handed out
  assert.deepStrictEqual(picker.pick((k) => k !== 'acme/d#5'), { repo: 'acme/b', number: 3 });
  assert.deepStrictEqual(asked, ['acme/c', 'acme/b']);
  assert.strictEqual(picker.pick((k) => k !== 'acme/d#5'), null);
  assert.deepStrictEqual(asked, ['acme/c', 'acme/b', 'acme/c'], 'a used repository is not asked again');
});

// A fake GitHub for the gate: the `user` read fails while `userDown` > 0 (counting down), and the permission answers from
// `perm[repo]` (absent: a failed read).
function gateGithub(state) {
  const calls = [];
  return {
    calls,
    api(args, call) {
      calls.push(args[0]);
      if (args[0] === 'user') {
        if (state.userDown > 0) { state.userDown--; return { stdout: '', failure: null, status: 502, error: 'down' }; }
        return { stdout: JSON.stringify({ login: 'engine-bot' }), failure: null, status: null };
      }
      const m = /^repos\/([^/]+\/[^/]+)\/collaborators\/[^/]+\/permission$/.exec(args[0]);
      if (m && state.perm[m[1]]) return { stdout: JSON.stringify({ permission: state.perm[m[1]] }), failure: null, status: null };
      return { stdout: '', failure: null, status: 404, error: 'not found' };
    },
  };
}
const gateOf = (t, c, lines) => {
  const dir = tmpDir(t);
  return { dir, gate: loop.makeRepoGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary' }) };
};
const seedWait = (dir, c, scope) => eventsModule.startWait({ dir, scope, event: { kind: 'waiting', repo: 'acme/a', item: null, reason: 'setup', text: 'seeded' }, now: c.now, account: 'primary' });

test('Review focus: an unreadable streak that recovers before 10 minutes writes no event and resets', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const lines = [];
  const { dir, gate } = gateOf(t, c, lines);
  const state = { userDown: 0, perm: {} };
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), false);
  assert.deepStrictEqual(lines, [unreadableLine('acme/a')]);
  c.ms += 5 * MIN;
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), false);
  c.ms += 4 * MIN;
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), false);
  assert.deepStrictEqual(lines, [unreadableLine('acme/a')], 'said once for the streak');
  state.perm['acme/a'] = 'write';
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), true);
  assert.deepStrictEqual(eventsModule.readWaiting(dir), {});
  assert.ok(!fs.existsSync(path.join(dir, 'events.jsonl')), 'no event');
});

test('Review focus: unreadable for ten minutes writes one wait, printed once; the readable pass ends it', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const lines = [];
  const { dir, gate } = gateOf(t, c, lines);
  const state = { userDown: 0, perm: {} };
  const scope = `${loop.UNREADABLE_SCOPE_PREFIX}acme/a`;
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), false);
  c.ms += 10 * MIN - 1;
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), false);
  assert.ok(!(scope in eventsModule.readWaiting(dir)), 'not before ten minutes');
  c.ms += 1;
  // mutation: drop the startWait of the unreadable branch -> no wait here
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), false);
  const text = loop.unreadableWaitText('acme/a', '2026-12-02T07:00:00.000Z');
  assert.strictEqual(eventsModule.readWaiting(dir)[scope].event.text, text);
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), false);
  assert.deepStrictEqual(lines, [unreadableLine('acme/a'), `waiting (setup): ${text}`], 'the wait is printed once');
  state.perm['acme/a'] = 'read';
  // mutation: drop the endWait of the ok branch -> the wait stays
  assert.strictEqual(gate.cycle(gateGithub(state))('acme/a'), true);
  assert.ok(!(scope in eventsModule.readWaiting(dir)), 'the wait ended');
});

test('Review focus: a viewerLogin that throws first is read again and cached from the success', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const lines = [];
  const { gate } = gateOf(t, c, lines);
  const state = { userDown: 1, perm: { 'acme/a': 'write', 'acme/b': 'write', 'acme/c': 'write' } };
  const g1 = gateGithub(state);
  assert.strictEqual(gate.cycle(g1)('acme/a'), false, 'a login that cannot be read is unreadable');
  assert.deepStrictEqual(g1.calls, ['user']);
  // a new client each pass, as runLoop makes one: the login is the gate's, not the client's
  const g2 = gateGithub(state);
  const may2 = gate.cycle(g2);
  assert.strictEqual(may2('acme/a'), true);
  assert.strictEqual(may2('acme/b'), true);
  assert.deepStrictEqual(g2.calls, ['user', `repos/acme/a/${PERM_PATH}`, `repos/acme/b/${PERM_PATH}`]);
  const g3 = gateGithub(state);
  assert.strictEqual(gate.cycle(g3)('acme/c'), true);
  assert.deepStrictEqual(g3.calls, [`repos/acme/c/${PERM_PATH}`], 'the login is read once per run');
});

test('the gate keeps ok and refused for the run and unreadable for the pass; refused writes the admin wait', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const lines = [];
  const { dir, gate } = gateOf(t, c, lines);
  const state = { userDown: 0, perm: { 'acme/a': 'write', 'acme/b': 'admin' } };
  seedWait(dir, c, `${loop.ADMIN_SCOPE_PREFIX}acme/a`);
  seedWait(dir, c, `${loop.UNREADABLE_SCOPE_PREFIX}acme/a`);
  seedWait(dir, c, `${loop.UNREADABLE_SCOPE_PREFIX}acme/b`);
  const g1 = gateGithub(state);
  const may1 = gate.cycle(g1);
  // mutation: drop the endWait of either scope in the ok branch -> that scope stays
  assert.strictEqual(may1('acme/a'), true);
  assert.deepStrictEqual(Object.keys(eventsModule.readWaiting(dir)), [`${loop.UNREADABLE_SCOPE_PREFIX}acme/b`]);
  // mutation: drop the refused branch's endWait (unreadable stays) or its startWait (no admin wait)
  assert.strictEqual(may1('acme/b'), false);
  assert.deepStrictEqual(Object.keys(eventsModule.readWaiting(dir)), [`${loop.ADMIN_SCOPE_PREFIX}acme/b`]);
  assert.strictEqual(eventsModule.readWaiting(dir)[`${loop.ADMIN_SCOPE_PREFIX}acme/b`].event.text, loop.adminWaitText('acme/b'));
  assert.deepStrictEqual(lines, [`waiting (setup): ${loop.adminWaitText('acme/b')}`]);
  assert.strictEqual(may1('acme/c'), false);
  assert.strictEqual(may1('acme/c'), false);
  const reads1 = g1.calls.filter((x) => x.endsWith('/permission'));
  // mutation: drop the cycle's unreadable line -> acme/c is read twice here
  assert.deepStrictEqual(reads1, [`repos/acme/a/${PERM_PATH}`, `repos/acme/b/${PERM_PATH}`, `repos/acme/c/${PERM_PATH}`]);
  state.perm['acme/a'] = 'admin';
  state.perm['acme/b'] = 'write';
  const g2 = gateGithub(state);
  const may2 = gate.cycle(g2);
  // mutation: drop the cached ok line or the cached refused line -> a second read and a flipped verdict
  assert.strictEqual(may2('acme/a'), true);
  assert.strictEqual(may2('acme/b'), false);
  assert.strictEqual(may2('acme/c'), false);
  assert.deepStrictEqual(g2.calls, [`repos/acme/c/${PERM_PATH}`], 'only the unreadable repository is read again');
  assert.deepStrictEqual(lines, [`waiting (setup): ${loop.adminWaitText('acme/b')}`, unreadableLine('acme/c')]);
});

test('AC9.1: every picker the loop module builds is built with the gate', () => {
  const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
  const scan = (file) => {
    const raw = readText(file);
    const code = stripComments(raw);
    const verdict = stripperVerdict(raw, code);
    assert.strictEqual(verdict, 'ok', STRIPPER_VERDICT_MESSAGES[verdict]);
    return code;
  };
  // the text from the bracket at `open` to its match
  const balanced = (text, open) => {
    const close = { '(': ')', '{': '}' }[text[open]];
    let depth = 0;
    for (let i = open; i < text.length; i++) {
      if (text[i] === text[open]) depth++;
      else if (text[i] === close && --depth === 0) return text.slice(open, i + 1);
    }
    throw new Error(`no match for ${text[open]} at ${open}`);
  };

  const code = scan(path.join(LIB, 'engine', 'loop.js'));
  const calls = [...code.matchAll(/\bmakePicker\(/g)].filter((m) => !/function\s+$/.test(code.slice(0, m.index)));
  assert.ok(calls.length >= 1, 'runLoop builds a picker');
  assert.match(code, /\bconst gate = makeRepoGate\(/, 'runLoop builds one gate');
  const closures = new Set();
  for (const m of calls) {
    const argsText = balanced(code, m.index + 'makePicker'.length);
    assert.match(argsText, /\bmay:/, `makePicker built without may: ${argsText}`);
    // the per-cycle closure of the gate, by name: `may: () => true` or any other value is no gate
    const named = /\bmay: ([A-Za-z_$][\w$]*)\s*[,}]/.exec(argsText);
    assert.ok(named, `makePicker's may is not a named closure: ${argsText}`);
    // the gate's closure itself, or the token gate's skip set before it (#6457): `(repo) => !skip.has(repo) && gated(repo)`
    const composed = new RegExp(`\\bconst ${named[1]} = \\(repo\\) => !skip\\.has\\(repo\\) && ([A-Za-z_$][\\w$]*)\\(repo\\);`).exec(code);
    // the failing-base guard (#7000) wraps the gate's closure once more: `(repo) => mayTake(repo) && !baseState.failingOf(...)`
    const guarded = new RegExp(`\\bconst ${named[1]} = \\(repo\\) => ([A-Za-z_$][\\w$]*)\\(repo\\) && !baseState\\.failingOf\\(`).exec(code);
    const inner = guarded ? guarded[1] : named[1];
    const innerComposed = new RegExp(`\\bconst ${inner} = \\(repo\\) => !skip\\.has\\(repo\\) && ([A-Za-z_$][\\w$]*)\\(repo\\);`).exec(code);
    const gated = composed ? composed[1] : (innerComposed ? innerComposed[1] : inner);
    assert.match(code, new RegExp(`\\bconst ${gated} = gate\\.cycle\\(`), `${gated} is not assigned from gate.cycle(`);
    closures.add(inner); // the turn's loop.may is mayTake (token skip + gate); the picker's may adds the failing-base guard (#7000) on top. The bare gate closure is not accepted for loop.may.
    assert.ok(/\bconst picker = $/.test(code.slice(0, m.index)), 'a picker is held as `picker`');
  }
  const picks = [...code.matchAll(/\.pick\b/g)];
  assert.ok(picks.length >= 1);
  for (const m of picks) assert.strictEqual(code.slice(m.index - 'picker'.length, m.index), 'picker', 'every .pick is picker.pick');
  const loopObj = /\bloop: \{/.exec(code);
  assert.ok(loopObj, 'runLoop hands engineMain a loop object');
  const loopMay = /\bmay: ([A-Za-z_$][\w$]*)\s*[,}]/.exec(balanced(code, loopObj.index + 'loop: '.length));
  assert.ok(loopMay && closures.has(loopMay[1]), 'the loop object carries the same gate closure as the picker');

  const engine = scan(path.join(LIB, '..', 'engine.js'));
  const head = 'const nextItem = () => {';
  const at = engine.indexOf(head);
  assert.ok(at >= 0, 'workLoop has nextItem');
  const body = balanced(engine, at + head.length - 1);
  const returns = [...body.matchAll(/return \{ repo: m\[1\]/g)];
  assert.strictEqual(returns.length, 2, 'two checkpoint branches return a held item');
  let from = 0;
  for (const r of returns) {
    assert.ok(body.slice(from, r.index).includes('loop.may('), `a held item is returned without the gate: ${body.slice(r.index, r.index + 60)}`);
    from = r.index + 1;
  }
});

test('a wait write that fails caches no verdict: the error propagates and the next ask reads again', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const lines = [];
  const { dir, gate } = gateOf(t, c, lines);
  const state = { userDown: 0, perm: { 'acme/a': 'write', 'acme/b': 'admin' } };
  const g = gateGithub(state);
  const may = gate.cycle(g);
  // waiting.json is a directory: every wait read and write throws (files.readText refuses what is not a regular file)
  const blocker = path.join(dir, 'waiting.json');
  fs.mkdirSync(blocker);
  assert.throws(() => may('acme/b'), { code: 'ENGINE_FILE_NOT_FILE' });
  assert.throws(() => may('acme/a'), { code: 'ENGINE_FILE_NOT_FILE' });
  assert.deepStrictEqual(lines, [], 'no wait was said');
  fs.rmdirSync(blocker);
  // mutation: cache the verdict before the wait writes -> b answers false and a true without a second read, and no admin wait
  assert.strictEqual(may('acme/b'), false);
  assert.strictEqual(may('acme/a'), true);
  const reads = g.calls.filter((x) => x.endsWith('/permission'));
  assert.deepStrictEqual(reads, [`repos/acme/b/${PERM_PATH}`, `repos/acme/a/${PERM_PATH}`, `repos/acme/b/${PERM_PATH}`, `repos/acme/a/${PERM_PATH}`]);
  assert.deepStrictEqual(Object.keys(eventsModule.readWaiting(dir)), [`${loop.ADMIN_SCOPE_PREFIX}acme/b`]);
  assert.deepStrictEqual(lines, [`waiting (setup): ${loop.adminWaitText('acme/b')}`]);
});

// ---- a loop wait ends with its cause; an unreadable streak counts consecutive passes only (#6455 fix wave) ----

const ADMIN_SCOPE = `${loop.ADMIN_SCOPE_PREFIX}${W.SLUG}`;
const statusText = async (w) => { const c = W.cliDeps(w); await engineCli.run(['status'], c.deps); return textOf(c.out); };

test('a restart under write with the admin wait open and no candidate there ends the wait in the first cycle, and engine status no longer prints it', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin';
  const c1 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c1.deps), 130, textOf(c1.out));
  assert.ok(ADMIN_SCOPE in eventsModule.readWaiting(w.dir));
  assert.ok((await statusText(w)).includes(`setup: ${loop.adminWaitText(W.SLUG)}`), 'engine status prints the open wait');
  w.issues.get(7).state = 'CLOSED'; // no candidate in the repository any more
  w.permissions['engine-bot'] = 'write';
  const before = permReads(w);
  let openAtFirstSleep = null;
  // mutation: drop the sweep of open loop waits in runLoop -> the wait stays open
  const c2 = loopCli(w, { onSleep: (_c, n) => { if (n === 1) openAtFirstSleep = ADMIN_SCOPE in eventsModule.readWaiting(w.dir); return 'stop'; } });
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  assert.strictEqual(openAtFirstSleep, false, 'the wait ended within the first cycle');
  assert.strictEqual(permReads(w) - before, 1, 'one read');
  assert.ok(!(await statusText(w)).includes('the loop takes nothing'), 'engine status no longer prints it');
});

test('a restart under admin with the admin wait open and no candidate there writes no second event and keeps the wait', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin';
  const c1 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c1.deps), 130, textOf(c1.out));
  w.issues.get(7).state = 'CLOSED';
  const before = permReads(w);
  const c2 = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  assert.strictEqual(setupWaits(w).length, 1, 'no second event');
  assert.ok(ADMIN_SCOPE in eventsModule.readWaiting(w.dir), 'the wait stays');
  assert.ok(!c2.out.some((l) => l.startsWith('waiting (setup)')), textOf(c2.out));
  assert.strictEqual(permReads(w) - before, 1, 'read once for the run, the refusal kept');
});

test('a repository removed from repositories.json ends its open loop waits; added back, it is checked again as when first met', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin';
  const reposFile = path.join(w.dir, 'repositories.json');
  // a repository removed earlier, its waits still open: they end, with no permission read for it
  const gone = 'acme/gone';
  for (const prefix of [loop.ADMIN_SCOPE_PREFIX, loop.UNREADABLE_SCOPE_PREFIX]) {
    eventsModule.startWait({ dir: w.dir, scope: `${prefix}${gone}`, event: { kind: 'waiting', repo: gone, item: null, reason: 'setup', text: 'seeded' }, now: () => new Date(w.now), account: 'primary' });
  }
  const at = {};
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      at[n] = Object.keys(eventsModule.readWaiting(w.dir)).sort();
      if (n === 1) fs.writeFileSync(reposFile, '[]'); // the repository taken off
      if (n === 2) fs.writeFileSync(reposFile, JSON.stringify([W.SLUG])); // and put back
      return n > 2 ? 'stop' : null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  // mutation: drop the end of a removed repository's wait -> acme/gone's waits stay
  assert.deepStrictEqual(at[1], [ADMIN_SCOPE], 'the removed repository\'s waits ended; the refusal wrote its wait');
  assert.deepStrictEqual(at[2], [], 'taken off: its wait ended');
  // mutation: drop the gate's forget -> the cached refusal answers, no read, no wait
  assert.deepStrictEqual(at[3], [ADMIN_SCOPE], 'put back: checked again, its wait written again');
  assert.strictEqual(permReads(w, gone), 0);
  assert.strictEqual(permReads(w, W.SLUG), 2, 'read again once put back');
  assert.strictEqual(setupWaits(w).filter((e) => e.repo === W.SLUG).length, 2);
});

// a held item with a question, its answer posted, and the engine's own login given `perm`
const heldWorld = async (t, perm) => {
  const w = loopWorld(t, { granted: false });
  w.queue.push(gap());
  const first = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], first.deps), 0, textOf(first.out));
  assert.ok(w.cp().held && w.cp().question, 'held with a question');
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body: '/answer stop' });
  w.permissions['engine-bot'] = perm;
  return w;
};

test('a held item in an admin repository taken off repositories.json writes its wait once: no read, no event, no line on later passes', async (t) => {
  const w = await heldWorld(t, 'admin');
  fs.writeFileSync(path.join(w.dir, 'repositories.json'), '[]');
  const c = loopCli(w, { onSleep: (_c, n) => (n > 3 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(c.state.slept.length >= 3, 'three or more passes');
  // mutation: drop the gate's memory of a forgotten repository -> a read, an event and a line every pass
  assert.strictEqual(setupWaits(w).length, 1, textOf(c.out));
  assert.strictEqual(permReads(w, W.SLUG), 1);
  assert.strictEqual(c.out.filter((l) => l.startsWith('waiting (setup)')).length, 1, textOf(c.out));
  assert.ok(!(ADMIN_SCOPE in eventsModule.readWaiting(w.dir)), 'its cause is gone: engine status prints no wait');
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'decided'), [], 'the held item is not resumed');
});

test('a held item whose keychain item is missing reaches the item runner\'s no-credential setup wait, not the could-not-be-read line', async (t) => {
  const w = await heldWorld(t, 'write');
  const exec = w.exec;
  w.exec = (file, args, o) => (file === '/usr/bin/security' ? { code: 44, signal: null, stdout: '', stderr: '', error: null } : exec(file, args, o));
  w.github = w.makeGithub();
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  await engineCli.run(['run'], c.deps);
  // mutation: drop the NoCredentialError branch of loopMayTake -> unreadable, the item never reaches its runner
  assert.ok(!c.out.includes(`${unreadableLine(W.SLUG)}\n`), textOf(c.out));
  const waits = setupWaits(w).filter((e) => e.item === 7);
  assert.strictEqual(waits.length, 1, textOf(c.out));
  assert.ok(waits[0].text.includes('no GitHub credential'), waits[0].text);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'decided'), [], 'nothing was done');
});

test('a repository with no open wait and no candidate costs one permission read, the settings upkeep\'s', async (t) => {
  const w = loopWorld(t);
  w.issues.get(7).state = 'CLOSED';
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 2, 'two cycles');
  assert.strictEqual(permReads(w), 1, 'the settings upkeep asks the gate once; the gate keeps the answer for the run'); // #6811: no candidate, but the upkeep still asks mayTake
});

test('a card switched off keeps its open loop wait and costs no read', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin';
  const c1 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c1.deps), 130, textOf(c1.out));
  w.files.set(CARD_PATH, { text: CARD_OFF, sha7: '3fa9c02' });
  w.permissions['engine-bot'] = 'write';
  const before = permReads(w);
  const c2 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  // mutation: drop the notes check of the sweep -> the write answer ends the wait
  assert.ok(ADMIN_SCOPE in eventsModule.readWaiting(w.dir), 'the wait stays');
  assert.strictEqual(permReads(w) - before, 0);
});

test('an unreadable streak broken by a pass that did not ask starts again: the wait comes ten minutes after the new start', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const lines = [];
  const { dir, gate } = gateOf(t, c, lines);
  const g = gateGithub({ userDown: 0, perm: {} });
  const scope = `${loop.UNREADABLE_SCOPE_PREFIX}acme/a`;
  assert.strictEqual(gate.cycle(g)('acme/a'), false);
  c.ms += 5 * MIN;
  gate.cycle(g); // a pass that does not ask acme/a
  c.ms += 10 * MIN;
  // mutation: keep the first answer's time across the gap -> the wait is written here
  assert.strictEqual(gate.cycle(g)('acme/a'), false);
  assert.ok(!(scope in eventsModule.readWaiting(dir)), 'a new streak, no wait yet');
  const start = new Date(c.ms).toISOString();
  c.ms += 5 * MIN;
  assert.strictEqual(gate.cycle(g)('acme/a'), false);
  assert.ok(!(scope in eventsModule.readWaiting(dir)));
  c.ms += 5 * MIN;
  assert.strictEqual(gate.cycle(g)('acme/a'), false);
  const waits = eventsModule.readWaiting(dir);
  assert.strictEqual(waits[scope].event.text, loop.unreadableWaitText('acme/a', start), 'since the new streak\'s start');
  assert.strictEqual(lines.filter((l) => l.startsWith('waiting (setup)')).length, 1);
});

test('forget drops a repository\'s cached verdict and unreadable state', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const lines = [];
  const { gate } = gateOf(t, c, lines);
  const state = { userDown: 0, perm: { 'acme/a': 'admin' } };
  const g = gateGithub(state);
  assert.strictEqual(gate.cycle(g)('acme/a'), false);
  gate.forget('acme/a');
  state.perm['acme/a'] = 'write';
  assert.strictEqual(gate.cycle(g)('acme/a'), false, 'off repositories.json: no read');
  assert.strictEqual(g.calls.filter((x) => x.endsWith('/permission')).length, 1);
  gate.listed(['acme/a']);
  assert.strictEqual(gate.cycle(g)('acme/a'), true, 'listed again: read again');
  assert.strictEqual(g.calls.filter((x) => x.endsWith('/permission')).length, 2);
});

test('loop: the old check is asked once per process after it ran', async (t) => {
  const fake = {
    engineMain: async () => ({ code: 0, goOn: true, signal: null, paused: false }), pauseLinesOf: () => [],
    SIGNAL_CODES: { SIGINT: 130 }, STAY_UP: new Set(), retryPauseComment: () => [],
  };
  // four cycles each: ran, done and none-merged settle at once; a wait (not ended, in flight, allowance) never settles;
  // a throw or a launch that did not end settles on its third time, each said with its attempt number
  const cases = [
    [{ ran: true, reason: 'ran' }, 1], [{ ran: false, reason: 'done' }, 1], [{ ran: false, reason: 'none-merged' }, 1],
    [{ ran: false, reason: 'not-ended' }, 4], [{ ran: false, reason: 'in-flight' }, 4], [{ ran: false, reason: 'allowance' }, 4],
    [{ ran: false, reason: 'launch' }, 3], [new Error('boom'), 3],
  ];
  for (const [answer, calls] of cases) {
    const asked = [];
    const c = loopCli(loopWorld(t), {
      onSleep: (_c, n) => (n > 3 ? 'stop' : null),
      runIfDue: async (a) => { asked.push(a); if (answer instanceof Error) throw answer; return answer; },
    });
    const name = JSON.stringify(answer.reason || answer.message);
    assert.strictEqual(await loop.runLoop([], c.deps, fake), 130, textOf(c.out));
    assert.strictEqual(c.state.slept.length, 4, textOf(c.out));
    assert.strictEqual(asked.length, calls, `${name}: ${textOf(c.out)}`);
    assert.ok(typeof asked[0].dir === 'string' && asked[0].github && typeof asked[0].now === 'function');
    assert.ok(asked.every((a) => a.seen === asked[0].seen && typeof a.seen === 'object'), 'one cache for the process');
    const failing = answer instanceof Error || answer.reason === 'launch';
    const lines = c.out.filter((l) => l.startsWith('the old merge check'));
    if (answer.reason === 'allowance') assert.deepStrictEqual(lines, ['the old merge check waits for the allowance: it runs when there is room\n'], `${name}: one line for the whole wait`);
    else if (!failing) assert.deepStrictEqual(lines, [], `${name}: ${textOf(c.out)}`);
    else {
      const lead = answer instanceof Error ? 'the old merge check could not run (boom)' : 'the old merge check did not finish';
      assert.deepStrictEqual(lines, [
        `${lead}; it is asked again next cycle · attempt 1 of 3\n`,
        `${lead}; it is asked again next cycle · attempt 2 of 3\n`,
        `${lead}; this engine process does not ask it again · attempt 3 of 3\n`,
      ], name);
    }
  }
  // a wait for the allowance that ends (here, an item in flight in between) and comes back is a second wait, said again
  const waits = [{ ran: false, reason: 'allowance' }, { ran: false, reason: 'allowance' }, { ran: false, reason: 'in-flight' }, { ran: false, reason: 'allowance' }];
  const again = loopCli(loopWorld(t), { onSleep: (_c, n) => (n > 3 ? 'stop' : null), runIfDue: async () => waits.shift() });
  assert.strictEqual(await loop.runLoop([], again.deps, fake), 130, textOf(again.out));
  assert.strictEqual(again.out.filter((l) => l.startsWith('the old merge check waits for the allowance')).length, 2, textOf(again.out));
  // a paused engine is not asked
  const w = loopWorld(t);
  pauseModule.createPause(w.dir, { by: 'maintainer', now: false, at: new Date(w.now).toISOString() });
  const asked = [];
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null), runIfDue: async (a) => { asked.push(a); return { ran: false, reason: 'not-ended' }; } });
  assert.strictEqual(await loop.runLoop([], c.deps, { ...fake, pauseLinesOf: () => [] }), 130, textOf(c.out));
  assert.strictEqual(asked.length, 0);
});

// ---- the loop under the hub's identity (#6457): a repository with no token is left out of the loop's passes ----

// The token gate reads the host runLoop hands its router (github.com); the world's own token file is on its fixture host.
const CREDENTIAL_SCOPE = (repo) => `loop-credential:${repo}`;
const SECOND_HUB_TOKEN = 'example-hub-token-not-real-0002';
const SIX = { actions: 'read', checks: 'read', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write' };
function writeComToken(dir, slug, nowMs, patch = {}) {
  const file = paths.tokenFile(dir, 'github.com', slug);
  const body = { v: 1, host: 'github.com', repo: slug, login: 'example-app[bot]', token: W.HUB_TOKEN, expiresAt: new Date(nowMs + 60 * 60 * 1000).toISOString(), permissions: SIX, ...patch };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
  fs.chmodSync(file, 0o600); // root-safe: sets the token file's mode past the umask, not a denial simulation
}
function writeReport(dir, writtenAtMs, repos) {
  fs.mkdirSync(paths.tokensDir(dir), { recursive: true });
  fs.writeFileSync(paths.reportFile(dir), JSON.stringify({ v: 1, writtenAt: new Date(writtenAtMs).toISOString(), machine: 'enrolled', list: 'ok', repos }), { mode: 0o600 });
}
const notEnrolled = (ms) => ({ state: 'refused', since: new Date(ms).toISOString(), at: new Date(ms).toISOString(), error: 'repo_not_enrolled', status: 403 });
const credentialWaits = (w, repo) => w.events().filter((e) => e.kind === 'waiting' && e.repo === repo && e.item === null && e.cause === 'credential');
const issueReads = (w) => w.reads.filter((r) => r === 'issue 7').length;

test('AC20.1: a loop with repository A (no token, no reason) and B (a usable token) takes B\'s item on its first pass and writes A\'s setup wait only after 90 s', async (t) => {
  const w = loopWorld(t, { hub: true }, [W.SLUG, OTHER]);
  writeComToken(w.dir, W.SLUG, w.now);
  w.queue.push(edit());
  const start = w.now;
  const seen = [];
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      seen.push({ at: w.now - start, waits: credentialWaits(w, OTHER).length, planned: planned(w).map((e) => [e.repo, e.item]) });
      if (n === 1) w.tick(60 * 1000); // the next pass at 60 s
      else if (n === 2) w.tick(30 * 1000); // the next pass at 90 s
      else return 'stop';
      return null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(seen[0], { at: 0, waits: 0, planned: [[W.SLUG, 7]] }, textOf(c.out));
  assert.deepStrictEqual(seen[1], { at: 60 * 1000, waits: 0, planned: [[W.SLUG, 7]] }, 'no wait at 60 s');
  assert.strictEqual(seen[2].waits, 1, textOf(c.out));
  const [wait] = credentialWaits(w, OTHER);
  assert.deepStrictEqual([wait.reason, wait.cause, wait.agent], ['setup', 'credential', 'silent']);
  assert.ok(wait.text.startsWith(`no GitHub token for ${OTHER}, and cc-router's agent has never reported on this machine`), wait.text);
  assert.ok(CREDENTIAL_SCOPE(OTHER) in eventsModule.readWaiting(w.dir));
  assert.strictEqual(c.out.filter((l) => l === `waiting (setup): ${wait.text}\n`).length, 1, textOf(c.out));
  // A is never read: no card read, so no note
  assert.ok(!c.out.some((l) => l.startsWith(`${OTHER}:`)), textOf(c.out));
});

test('a repository whose fresh report gives a reason is left out and its wait is written at once', async (t) => {
  const w = loopWorld(t, { hub: true }, [W.SLUG, OTHER]);
  writeComToken(w.dir, W.SLUG, w.now);
  writeReport(w.dir, w.now - 30 * 1000, { [OTHER]: notEnrolled(w.now - 60 * 1000) });
  w.queue.push(edit());
  const seen = [];
  const c = loopCli(w, { onSleep: (_c, n) => { seen.push(credentialWaits(w, OTHER).length); return n > 1 ? 'stop' : null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(seen, [1, 1], textOf(c.out));
  const [wait] = credentialWaits(w, OTHER);
  assert.deepStrictEqual([wait.reason, wait.cause, wait.agent], ['setup', 'credential', 'refused']);
  assert.ok(wait.text.includes('the repository is not enrolled on the hub'), wait.text);
  assert.strictEqual(c.out.filter((l) => l.startsWith('waiting (setup): ')).length, 1, textOf(c.out));
  assert.deepStrictEqual(planned(w).map((e) => [e.repo, e.item]), [[W.SLUG, 7]], textOf(c.out));
  assert.ok(!c.out.some((l) => l.startsWith(`${OTHER}:`)), textOf(c.out));
});

test('AC7.1 (the loop): on the hub path an item that waited for a credential fault is not cooled, and is tried on the first pass after the token file holds another token', async (t) => {
  const w = loopWorld(t, { hub: true, granted: false });
  writeComToken(w.dir, W.SLUG, w.now);
  w.queue.push(gap());
  const first = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], first.deps), 0, textOf(first.out));
  assert.ok(w.cp().held && w.cp().question, 'held with a question');
  w.expireToken(); // the world's token file: the item's own GitHub calls fail with the hub's credential fault
  const base = issueReads(w);
  const seen = [];
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      seen.push(issueReads(w) - base);
      if (n === 2) w.writeToken({ token: SECOND_HUB_TOKEN, expiresAt: new Date(w.now + 60 * 60 * 1000).toISOString() });
      return n > 2 ? 'stop' : null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(seen.slice(0, 2), [0, 0], 'no issue read while the file holds no usable token');
  assert.ok(seen[2] > 0, `the first pass after another token reads the issue: ${JSON.stringify(seen)} ${textOf(c.out)}`);
  assert.strictEqual(setupWaits(w).filter((e) => e.item === 7 && e.cause === 'credential').length, 1, textOf(c.out));
});

test('on the keychain path the token gate leaves nothing out and a credential wait is cooled as today', async (t) => {
  const c0 = clock('2026-12-02T07:00:00Z');
  const dir = tmpDir(t);
  const lines = [];
  const fixed = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c0.now, account: 'primary', host: 'github.com', tokenKind: 'fixed' });
  assert.deepStrictEqual([...fixed.pass(['acme/a', 'acme/b'])], [], 'no token file anywhere, nothing left out');
  assert.deepStrictEqual([lines, fs.readdirSync(dir)], [[], []], 'nothing read into a line, nothing written');

  const w = await heldWorld(t, 'write');
  w.comments.length = 0; // no answer: the held item is read again every pass it is not cooling
  const exec = w.exec;
  w.exec = (file, args, o) => (file === '/usr/bin/security' ? { code: 44, signal: null, stdout: '', stderr: '', error: null } : exec(file, args, o));
  w.github = w.makeGithub();
  const runs = () => setupWaits(w).filter((e) => e.item === 7).length + w.reads.filter((r) => r === 'issue 7').length;
  const before = runs();
  const seen = [];
  const c = loopCli(w, { onSleep: (_c, n) => { seen.push(runs() - before); return n > 2 ? 'stop' : null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(seen[0] > 0, `the first pass runs it: ${textOf(c.out)}`);
  assert.deepStrictEqual(seen, [seen[0], seen[0], seen[0]], 'it cools down: the next passes do not run it');
  const waits = setupWaits(w).filter((e) => e.item === 7);
  assert.deepStrictEqual(waits.map((e) => e.cause), ['credential'], textOf(c.out));
  assert.ok(!Object.keys(eventsModule.readWaiting(w.dir)).some((k) => k.startsWith('loop-credential:')));
});

test('a token gate wait write that fails caches nothing: the pass throws, and the next pass writes exactly one wait', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const dir = tmpDir(t);
  paths.addRepository(dir, 'acme/gadgets');
  writeReport(dir, c.ms - 1000, { 'acme/gadgets': notEnrolled(c.ms - 60 * 1000) });
  const lines = [];
  const gate = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'hub' });
  // waiting.json is a directory: every wait read and write throws
  const blocker = path.join(dir, 'waiting.json');
  fs.mkdirSync(blocker);
  assert.throws(() => gate.pass(['acme/gadgets']), { code: 'ENGINE_FILE_NOT_FILE' });
  assert.deepStrictEqual(lines, [], 'no wait was said');
  fs.rmdirSync(blocker);
  assert.deepStrictEqual([...gate.pass(['acme/gadgets'])], ['acme/gadgets']);
  assert.deepStrictEqual(Object.keys(eventsModule.readWaiting(dir)), [CREDENTIAL_SCOPE('acme/gadgets')]);
  assert.deepStrictEqual([...gate.pass(['acme/gadgets'])], ['acme/gadgets']);
  const events = readText(path.join(dir, 'events.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepStrictEqual(events.map((e) => [e.kind, e.repo, e.reason, e.cause, e.agent]), [['waiting', 'acme/gadgets', 'setup', 'credential', 'refused']]);
  assert.strictEqual(lines.length, 1, lines.join(' | '));
  assert.ok(lines[0].startsWith('waiting (setup): no GitHub token for acme/gadgets: the repository is not enrolled on the hub'), lines[0]);
});

test('the token gate ends a repository\'s wait when its token comes, and when it leaves the list', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const dir = tmpDir(t);
  for (const r of ['acme/a', 'acme/b']) paths.addRepository(dir, r);
  writeReport(dir, c.ms - 1000, { 'acme/a': notEnrolled(c.ms), 'acme/b': notEnrolled(c.ms) });
  const lines = [];
  const gate = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'hub' });
  assert.deepStrictEqual([...gate.pass(['acme/a', 'acme/b'])], ['acme/a', 'acme/b']);
  assert.deepStrictEqual(Object.keys(eventsModule.readWaiting(dir)).sort(), [CREDENTIAL_SCOPE('acme/a'), CREDENTIAL_SCOPE('acme/b')]);
  writeComToken(dir, 'acme/a', c.ms);
  assert.deepStrictEqual([...gate.pass(['acme/a'])], [], 'a has its token; b is off the list');
  assert.deepStrictEqual(eventsModule.readWaiting(dir), {});
  assert.strictEqual(lines.length, 2, lines.join(' | '));
});

// ---- #6457 review fixes: the token gate ----

const seedCredentialWait = (dir, repo, now) => eventsModule.startWait({
  dir, scope: CREDENTIAL_SCOPE(repo), now, account: 'primary',
  event: { kind: 'waiting', repo, item: null, reason: 'setup', cause: 'credential', agent: 'silent', text: `no GitHub token for ${repo}, seeded` },
});

test('a loop-credential wait left by a hub run is ended by the first keychain pass, and engine status no longer prints it', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7);
  seedCredentialWait(w.dir, W.SLUG, () => new Date(w.now));
  assert.ok((await statusText(w)).includes(`no GitHub token for ${W.SLUG}, seeded`), 'engine status prints the seeded wait');
  const c = loopCli(w, { onSleep: () => 'stop' });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(eventsModule.readWaiting(w.dir), {});
  assert.ok(!(await statusText(w)).includes('no GitHub token for'), 'engine status no longer prints it');
});

test('on the keychain a failed end of a leftover loop-credential wait caches nothing: the next pass ends it', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const dir = tmpDir(t);
  seedCredentialWait(dir, 'acme/a', c.now);
  const gate = loop.makeTokenGate({ dir, out: () => {}, now: c.now, account: 'primary', host: 'github.com', tokenKind: 'fixed' });
  const file = path.join(dir, 'waiting.json');
  const kept = readText(file);
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.throws(() => gate.pass(['acme/a']), { code: 'ENGINE_FILE_NOT_FILE' });
  fs.rmdirSync(file);
  fs.writeFileSync(file, kept);
  assert.deepStrictEqual([...gate.pass(['acme/a'])], []);
  assert.deepStrictEqual(eventsModule.readWaiting(dir), {});
});

test('on the keychain an end of a leftover loop-credential wait that fails partway sets nothing: the next pass ends the rest', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const dir = tmpDir(t);
  for (const r of ['acme/a', 'acme/b', 'acme/c']) seedCredentialWait(dir, r, c.now);
  const gate = loop.makeTokenGate({ dir, out: () => {}, now: c.now, account: 'primary', host: 'github.com', tokenKind: 'fixed' });
  const real = eventsModule.endWait;
  let ends = 0;
  eventsModule.endWait = (o) => { if (++ends === 2) throw new Error('the second end failed'); return real(o); };
  try {
    assert.throws(() => gate.pass(['acme/a']), /the second end failed/);
    assert.strictEqual(Object.keys(eventsModule.readWaiting(dir)).length, 2, 'the first was ended, the rest were not');
    assert.deepStrictEqual([...gate.pass(['acme/a'])], []);
    assert.deepStrictEqual(eventsModule.readWaiting(dir), {}, 'the next pass ended the rest');
    const after = ends;
    gate.pass(['acme/a']);
    assert.strictEqual(ends, after, 'once they are all ended, no pass ends anything again');
  } finally {
    eventsModule.endWait = real;
  }
});

test('a repositories.json entry that is not owner/name is left out of the hub\'s passes, with no wait and no throw', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const dir = tmpDir(t);
  paths.addRepository(dir, 'acme/a');
  fs.writeFileSync(path.join(dir, 'repositories.json'), JSON.stringify(['not-a-repository', 'acme/a']));
  writeComToken(dir, 'acme/a', c.ms);
  const lines = [];
  const gate = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'hub' });
  assert.deepStrictEqual([...gate.pass(['not-a-repository', 'acme/a'])], ['not-a-repository']);
  c.ms += 2 * 60 * 1000; // past the 90 s
  assert.deepStrictEqual([...gate.pass(['not-a-repository', 'acme/a'])], ['not-a-repository']);
  assert.deepStrictEqual([lines, eventsModule.readWaiting(dir)], [[], {}]);
});

test('a repository that leaves the list before its wait is written gets the 90 s again when it comes back', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const dir = tmpDir(t);
  paths.addRepository(dir, 'acme/a');
  const gate = loop.makeTokenGate({ dir, out: () => {}, now: c.now, account: 'primary', host: 'github.com', tokenKind: 'hub' });
  assert.deepStrictEqual([...gate.pass(['acme/a'])], ['acme/a']); // first found without a token
  c.ms += 30 * 1000;
  assert.deepStrictEqual([...gate.pass([])], [], 'off the list');
  c.ms += 10 * 60 * 1000;
  assert.deepStrictEqual([...gate.pass(['acme/a'])], ['acme/a'], 'back on the list');
  assert.deepStrictEqual(eventsModule.readWaiting(dir), {}, 'a new 90 s: no wait at once');
  c.ms += 90 * 1000;
  gate.pass(['acme/a']);
  assert.deepStrictEqual(Object.keys(eventsModule.readWaiting(dir)), [CREDENTIAL_SCOPE('acme/a')]);
});

test('an engine identity that does not validate leaves every repository out with a wait at once that names no agent', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const dir = tmpDir(t);
  paths.addRepository(dir, 'acme/a');
  fs.writeFileSync(paths.identityFile(dir), '{"v":1}', { mode: 0o600 });
  writeComToken(dir, 'acme/a', c.ms);
  const lines = [];
  const gate = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'hub' });
  assert.deepStrictEqual([...gate.pass(['acme/a'])], ['acme/a']);
  const ev = readText(path.join(dir, 'events.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepStrictEqual(ev.map((e) => [e.kind, e.repo, e.reason, e.cause]), [['waiting', 'acme/a', 'setup', 'credential']]);
  assert.ok(!('agent' in ev[0]), JSON.stringify(ev[0]));
  assert.ok(ev[0].text.startsWith("github-identity.json in the engine's folder does not validate"), ev[0].text);
  assert.strictEqual(lines.length, 1, lines.join(' | '));
});

test('listCandidates reads the list it is handed, not repositories.json again', (t) => {
  const A = 'acme/widgets';
  const B = 'acme/gadgets';
  const dir = engineDir(t, [A, B]); // B was added after the token gate's read
  const f = fakeGithub({ cards: { [A]: CARD, [B]: CARD }, issues: { [A]: [iss(1, SHAPED)], [B]: [iss(2, SHAPED)] } });
  const { items, repos } = loop.listCandidates({ github: f.github, dir, repos: [A] });
  assert.deepStrictEqual(items.map((i) => `${i.repo}#${i.number}`), [`${A}#1`]);
  assert.deepStrictEqual(repos, [A]);
  assert.strictEqual(f.listedFor(B).length, 0);
});

// A held item (a question open) in the hub world, with the github.com token file the gate reads.
const hubHeldWorld = async (t) => {
  const w = loopWorld(t, { hub: true, granted: false });
  writeComToken(w.dir, W.SLUG, w.now);
  w.queue.push(gap());
  const first = W.cliDeps(w);
  assert.strictEqual(await engineCli.run(['once', '#7'], first.deps), 0, textOf(first.out));
  assert.ok(w.cp().held && w.cp().question, 'held with a question');
  return w;
};

test('a held item in a repository the token gate leaves out is not resumed', async (t) => {
  const w = await hubHeldWorld(t);
  fs.rmSync(paths.tokenFile(w.dir, 'github.com', W.SLUG)); // the world's own token stays good: only the gate stops it
  const base = issueReads(w);
  const events = w.events().length;
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(issueReads(w), base, 'not resumed');
  assert.strictEqual(w.events().filter((e) => e.kind !== 'word').length, events, 'no event within the 90 s');
});

test('one github.com token file run out: the loop leaves the repository out, and the item is resumed only once a token with another expiry comes', async (t) => {
  const w = await hubHeldWorld(t);
  const launches = w.launchCount;
  // the item's own credential wait, kept with the failed expiry of the github.com file (credentialHold reads the client's host)
  const failed = new Date(w.now + 60 * 1000).toISOString();
  writeComToken(w.dir, W.SLUG, w.now, { expiresAt: failed });
  eventsModule.startWait({
    dir: w.dir, scope: `setup:${W.SLUG}#7`, now: () => new Date(w.now), account: 'primary', record: { failedExpiresAt: failed },
    event: { kind: 'waiting', repo: W.SLUG, item: 7, reason: 'setup', cause: 'credential', agent: 'silent', text: `GitHub refused the token for ${W.SLUG}` },
  });
  const base = issueReads(w);
  const seen = [];
  const tried = [];
  const c = loopCli(w, {
    createGithub: () => ({ ...w.github, host: 'github.com' }),
    onSleep: (cc, n) => {
      seen.push(issueReads(w) - base);
      tried.push(cc.out.some((l) => l.includes(`GitHub refused the token for ${W.SLUG}`))); // a run of the item says its held wait

      if (n === 2) writeComToken(w.dir, W.SLUG, w.now, { token: SECOND_HUB_TOKEN });
      return n > 2 ? 'stop' : null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(seen.slice(0, 2), [0, 0], 'left out while the file holds the run-out token');
  assert.deepStrictEqual(tried.slice(0, 2), [false, false], `the item is not run while its repository is left out: ${textOf(c.out)}`);
  assert.ok(seen[2] > 0, `resumed once another expiry came: ${JSON.stringify(seen)}`);
  assert.strictEqual(w.launchCount, launches, 'no worker');
});

// ---- #6457 review fixes, round 2: the token gate's text, a refused backlog read, a changed reason ----

const { chmodDenialSkip } = require('../../helpers/root');
const gateEvents = (dir) => {
  const file = path.join(dir, 'events.jsonl');
  return fs.existsSync(file) ? readText(file).split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const hubUnreachableEntry = (ms) => ({ state: 'hub-unreachable', since: new Date(ms).toISOString(), at: new Date(ms).toISOString() });

test('an identity file that cannot be read: the wait\'s event and waiting.json carry no path of the engine folder', chmodDenialSkip('root reads any file'), (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const dir = engineDir(t, ['acme/a']);
  const file = paths.identityFile(dir);
  fs.writeFileSync(file, '{}', { mode: 0o600 });
  fs.chmodSync(file, 0o000);
  t.after(() => { try { fs.chmodSync(file, 0o600); } catch { /* the folder was removed first */ } });
  const lines = [];
  const gate = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'hub' });
  assert.deepStrictEqual([...gate.pass(['acme/a'])], ['acme/a']);
  const [ev] = gateEvents(dir);
  assert.ok(ev.text.startsWith("github-identity.json in the engine's folder does not validate (cannot be read"), ev.text);
  const kept = readText(path.join(dir, 'waiting.json'));
  // the fs error names the file by its absolute path; a 120-character cut may leave only the start of the folder
  // mutation: the event text not scrubbed -> the folder's start is in both
  for (const root of new Set([dir, fs.realpathSync(dir)])) {
    assert.ok(!ev.text.includes(root.slice(0, 12)), ev.text);
    assert.ok(!kept.includes(root.slice(0, 12)), kept);
  }
  assert.strictEqual(lines.length, 1, lines.join(' | '));
  assert.ok(lines[0].startsWith("waiting (setup): github-identity.json in the engine's folder does not validate (cannot be read"), lines[0]);
});

test('hub: GitHub refusing the token on the backlog read is one credential wait, not a note; the repository stays out while that token is the file\'s, and is read again once a token with another expiry comes', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  writeComToken(dir, A, c.ms);
  const failed = new Date(c.ms + 60 * 60 * 1000).toISOString(); // writeComToken's expiry
  const text = `GitHub refused a call the six permissions do not cover (403, repos/${A}/contents/${CARD_PATH}). This is a defect of the engine: report it. The item waits at its checkpoint.`;
  const f = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: [iss(1, SHAPED)] } });
  let refuse = true;
  let reads = 0;
  const github = {
    ...f.github,
    fileAtMain: (slug, p) => {
      reads += 1;
      if (refuse) throw new claimModule.NoCredentialError(null, { text, agent: 'ok', failedExpiresAt: failed, refused: true });
      return f.github.fileAtMain(slug, p);
    },
  };
  const lines = [];
  const tokenGate = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'hub' });
  const pass = () => loop.listPass({ github, dir, tokenGate });

  // mutation: listCandidates keeping the note for a NoCredentialError -> a note and no wait
  const first = pass();
  assert.deepStrictEqual([first.list.items, [...first.list.notes.keys()], [...first.skip], reads], [[], [], [A], 1]);
  assert.deepStrictEqual(gateEvents(dir).map((e) => [e.kind, e.repo, e.item, e.reason, e.cause, e.agent, e.text]), [['waiting', A, null, 'setup', 'credential', 'ok', text]]);
  assert.strictEqual(eventsModule.readWaiting(dir)[CREDENTIAL_SCOPE(A)].failedExpiresAt, failed);
  assert.deepStrictEqual(lines, [`waiting (setup): ${text}`]);

  // mutation: the gate ending the wait for any usable token -> the repository read again and its wait ended here
  const second = pass();
  assert.deepStrictEqual([second.list.items, [...second.list.notes.keys()], [...second.skip], reads], [[], [], [A], 1], 'left out: the same token is the file\'s');
  assert.strictEqual(gateEvents(dir).length, 1, 'no second event');
  assert.ok(CREDENTIAL_SCOPE(A) in eventsModule.readWaiting(dir), 'the wait stays open');

  refuse = false;
  writeComToken(dir, A, c.ms, { token: SECOND_HUB_TOKEN, expiresAt: new Date(c.ms + 2 * 60 * 60 * 1000).toISOString() });
  const third = pass();
  assert.deepStrictEqual([third.list.items.map((i) => `${i.repo}#${i.number}`), [...third.skip], reads], [[`${A}#1`], [], 3]); // the card, and the policy file the size:low single makes the pass read (#7015)
  assert.deepStrictEqual(eventsModule.readWaiting(dir), {}, 'another token ended the wait');
  assert.strictEqual(lines.length, 1, lines.join(' | '));
});

test('keychain: GitHub refusing the fixed token on the backlog read is a credential wait with no agent, and the repository stays out for the run; a keychain with no item stays a note', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const text = "GitHub refused the keychain's fixed token (claude-tweaks-engine-github) at 07:00 (401). Store a token GitHub accepts there; the step is tried again once the engine has been started again.";
  const f = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: [iss(1, SHAPED)] } });
  let thrown = () => new claimModule.NoCredentialError(null, { text, refused: true });
  let reads = 0;
  const github = { ...f.github, fileAtMain: () => { reads += 1; throw thrown(); } };
  const lines = [];
  const tokenGate = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'fixed' });
  const pass = () => loop.listPass({ github, dir, tokenGate });

  // mutation: listCandidates keeping the note for a NoCredentialError -> a note and no wait
  const first = pass();
  assert.deepStrictEqual([[...first.list.notes.keys()], [...first.skip], reads], [[], [A], 1]);
  const evs = gateEvents(dir);
  assert.deepStrictEqual(evs.map((e) => [e.kind, e.repo, e.reason, e.cause, e.text]), [['waiting', A, 'setup', 'credential', text]]);
  assert.ok(!('agent' in evs[0]), JSON.stringify(evs[0]));
  assert.deepStrictEqual(lines, [`waiting (setup): ${text}`]);
  const second = pass();
  assert.deepStrictEqual([[...second.list.notes.keys()], [...second.skip], reads, gateEvents(dir).length], [[], [A], 1, 1], 'out for the run: no read, no second event');

  // a token that could not be read is no refusal: the note, as loopMayTake hands it to the item runner
  const other = engineDir(t, [A]);
  thrown = () => new claimModule.NoCredentialError('the keychain has no item', { noItem: true });
  const gate2 = loop.makeTokenGate({ dir: other, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'fixed' });
  const r = loop.listPass({ github, dir: other, tokenGate: gate2 });
  assert.deepStrictEqual([[...r.list.notes.keys()], [...r.skip], gateEvents(other)], [[A], [], []]);
});

test('a changed reason for no token ends the open wait and writes and prints the new one; the same reason again writes nothing', (t) => {
  const c = clock('2026-12-02T07:00:00Z');
  const A = 'acme/a';
  const dir = engineDir(t, [A]);
  writeReport(dir, c.ms - 1000, { [A]: hubUnreachableEntry(c.ms - 60 * 1000) });
  const lines = [];
  const gate = loop.makeTokenGate({ dir, out: (l) => lines.push(l), now: c.now, account: 'primary', host: 'github.com', tokenKind: 'hub' });
  gate.pass([A]);
  writeReport(dir, c.ms - 500, { [A]: notEnrolled(c.ms - 30 * 1000) });
  // mutation: startWait alone (same reason and cause) -> one event, one line, the old words in waiting.json
  gate.pass([A]);
  gate.pass([A]);
  const evs = gateEvents(dir);
  assert.deepStrictEqual(evs.map((e) => [e.kind, e.cause, e.agent]), [['waiting', 'credential', 'hub-unreachable'], ['waiting', 'credential', 'refused']]);
  assert.ok(evs[1].text.includes('the repository is not enrolled on the hub'), evs[1].text);
  assert.deepStrictEqual(eventsModule.readWaiting(dir)[CREDENTIAL_SCOPE(A)].event.text, evs[1].text);
  assert.deepStrictEqual(lines, evs.map((e) => `waiting (setup): ${e.text}`));
});

// ---- the loop tries a test command's read of the engine's token once, at start (#6458) ----

const TOKEN_TRY = (o) => /head -c 1|find-generic-password/.test(o.command);
const passedRun = { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null };
const deniedRun = { outcome: 'failed', reason: null, code: 44, signal: null, output: 'Operation not permitted', cut: false, detail: null };
const tokenWaits = (w) => w.events().filter((e) => e.kind === 'waiting' && e.reason === 'setup' && e.repo === null);
const ghCalls = (w) => w.calls.filter((x) => x.file === 'gh');

test('AC9.1: a loop where the sandboxed read succeeds takes no item, appends exactly one waiting event with reason setup and no cause, and engine status prints its setup line', async (t) => {
  const w = loopWorld(t);
  const tries = [];
  const c = loopCli(w, { runTestCommand: async (o) => { tries.push(o.command); return passedRun; }, onSleep: (_c, n) => (n > 2 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(planned(w).length, 0, 'no planned event');
  const waits = tokenWaits(w);
  assert.strictEqual(waits.length, 1, textOf(c.out));
  assert.strictEqual(waits[0].cause, undefined);
  assert.strictEqual(waits[0].text, loop.TOKEN_READ_WAIT_TEXT);
  assert.strictEqual(tries.length, 1, 'tried once');
  assert.ok(c.out.some((l) => l.includes('waiting (setup)')), textOf(c.out));
  assert.ok(loop.TOKEN_READ_SCOPE in eventsModule.readWaiting(w.dir));
  assert.ok((await statusText(w)).includes(`setup: ${loop.TOKEN_READ_WAIT_TEXT}. Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.`));
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released');
});

test('AC9.2: a loop where the read is denied makes the try once and takes items as before', async (t) => {
  const w = loopWorld(t);
  let tries = 0;
  w.queue.push(edit());
  const c = loopCli(w, {
    runTestCommand: async (o) => { if (TOKEN_TRY(o)) { tries += 1; return deniedRun; } return w.testRunner(o); },
    onSleep: (_c, n) => (n > 2 ? 'stop' : null),
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(tries, 1, 'the try is made once across several cycles');
  assert.ok(c.state.slept.length >= 2);
  assert.strictEqual(planned(w).length, 1, textOf(c.out));
  assert.strictEqual(tokenWaits(w).length, 0);
});

test('AC13.1: a loop where the try could not be made takes no item and writes the same one waiting event', async (t) => {
  const w = loopWorld(t);
  const c = loopCli(w, { runTestCommand: async () => { throw new Error('no sandbox'); }, onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(planned(w).length, 0);
  const waits = tokenWaits(w);
  assert.strictEqual(waits.length, 1);
  assert.strictEqual(waits[0].text, loop.TOKEN_READ_WAIT_TEXT);
  assert.strictEqual(waits[0].cause, undefined);
});

test('AC13.2: with neither an identity file nor a keychain item no try is made', async (t) => {
  const w = loopWorld(t);
  let tries = 0;
  const c = loopCli(w, { runTestCommand: async (o) => { if (TOKEN_TRY(o)) tries += 1; return w.testRunner(o); } });
  const base = c.deps.exec;
  c.deps.exec = (file, args, o) => (file === '/usr/bin/security' && args.includes('find-generic-password') && !args.includes('-w')
    ? { code: 44, signal: null, stdout: '', stderr: '', error: null }
    : base(file, args, o));
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(tries, 0);
  assert.strictEqual(tokenWaits(w).length, 0);
  assert.ok(!(loop.TOKEN_READ_SCOPE in eventsModule.readWaiting(w.dir)));
});

test('a later start whose try is denied ends the token-read wait', async (t) => {
  const w = loopWorld(t);
  const c1 = loopCli(w, { runTestCommand: async () => passedRun });
  assert.strictEqual(await engineCli.run(['run'], c1.deps), 130, textOf(c1.out));
  assert.ok(loop.TOKEN_READ_SCOPE in eventsModule.readWaiting(w.dir));
  const c2 = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  assert.ok(!(loop.TOKEN_READ_SCOPE in eventsModule.readWaiting(w.dir)));
  assert.ok(!(await statusText(w)).includes(loop.TOKEN_READ_WAIT_TEXT));
});

test('the idle loop exits on a signal and on a new plugin version, and makes no GitHub call', async (t) => {
  const w = loopWorld(t);
  const before = ghCalls(w).length;
  const c = loopCli(w, { runTestCommand: async () => passedRun });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(ghCalls(w).length, before, 'no gh call');
  assert.strictEqual(c.state.slept.length, 1);

  let current = OLD;
  const v = loopCli(w, { watched: true, version: () => current, runTestCommand: async () => passedRun, onSleep: () => { current = '6.183.0'; return null; } });
  assert.strictEqual(await engineCli.run(['run'], v.deps), 0, textOf(v.out));
  assert.ok(v.out.some((l) => l.includes('the installed plugin version changed')), textOf(v.out));
  assert.strictEqual(ghCalls(w).length, before, 'no gh call');
});

test('a second start that still fails prints the waiting line again and appends no second event', async (t) => {
  const w = loopWorld(t);
  const c1 = loopCli(w, { runTestCommand: async () => passedRun });
  assert.strictEqual(await engineCli.run(['run'], c1.deps), 130, textOf(c1.out));
  const c2 = loopCli(w, { runTestCommand: async () => passedRun });
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  assert.strictEqual(tokenWaits(w).length, 1, 'one event in total');
  for (const c of [c1, c2]) assert.strictEqual(c.out.filter((l) => l === `waiting (setup): ${loop.TOKEN_READ_WAIT_TEXT}\n`).length, 1, textOf(c.out));
});

test('a signal during the try returns its code once the try settles, and the lock is released', async (t) => {
  const w = loopWorld(t);
  let release;
  let started;
  const begun = new Promise((r) => { started = r; });
  const c = loopCli(w, { runTestCommand: async () => { started(); await new Promise((r) => { release = r; }); return passedRun; } });
  const run = engineCli.run(['run'], c.deps);
  await begun;
  c.state.handler('SIGINT');
  release();
  assert.strictEqual(await run, 130, textOf(c.out));
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released');
  assert.strictEqual(tokenWaits(w).length, 0, 'no wait written');
  assert.strictEqual(planned(w).length, 0);
});

test('a later start with no identity (the try returns null) ends the token-read wait', async (t) => {
  const w = loopWorld(t);
  const c1 = loopCli(w, { runTestCommand: async () => passedRun });
  assert.strictEqual(await engineCli.run(['run'], c1.deps), 130, textOf(c1.out));
  assert.ok(loop.TOKEN_READ_SCOPE in eventsModule.readWaiting(w.dir));
  const c2 = loopCli(w);
  const base = c2.deps.exec;
  c2.deps.exec = (file, args, o) => (file === '/usr/bin/security' && args.includes('find-generic-password') && !args.includes('-w')
    ? { code: 44, signal: null, stdout: '', stderr: '', error: null }
    : base(file, args, o));
  assert.strictEqual(await engineCli.run(['run'], c2.deps), 130, textOf(c2.out));
  assert.ok(!(loop.TOKEN_READ_SCOPE in eventsModule.readWaiting(w.dir)));
});

// ---- a worker that cannot log in (#6668): the loop admits nothing while its setup wait stands, and tries that item again on the next cycle, then backs off to at most every 30 minutes ----

const LOGIN_TEXT = 'a worker could not log in on account personal; the engine waits on that account';
// the item folder the wait names holds a checkpoint, as a turn that launched a worker left it (loginWaitOf counts no other)
const writeItemCheckpoint = (w, repo, item) => {
  const dir = checkpointModule.itemDir(w.dir, repo.split('/')[1], item);
  fs.mkdirSync(dir, { recursive: true });
  checkpointModule.writeCheckpoint(dir, { ...JSON.parse(fs.readFileSync(path.join(LIB, '..', '..', 'engine', 'examples', 'checkpoint.json'), 'utf8')), item: `${repo}#${item}` }, new Date(w.now));
};
const startLoginWait = (w, { repo = W.SLUG, item = 7, account = 'personal', text = LOGIN_TEXT, checkpoint = true } = {}) => {
  if (checkpoint) writeItemCheckpoint(w, repo, item);
  return eventsModule.startWait({
    dir: w.dir, scope: `setup:${repo}#${item}`, now: () => new Date(w.now), account: 'engine-bot',
    event: { kind: 'waiting', repo, item, reason: 'setup', text }, record: { login: account },
  });
};
const endLoginWait = (w, { repo = W.SLUG, item = 7 } = {}) => eventsModule.endWait({ dir: w.dir, scope: `setup:${repo}#${item}`, now: () => new Date(w.now), account: 'engine-bot' });
const stubEngine = (turn) => ({
  engineMain: async (a) => { await turn(a.loop); return { code: 0, goOn: true, signal: null, paused: false }; },
  pauseLinesOf: () => [], SIGNAL_CODES: { SIGINT: 130 }, STAY_UP: new Set(), retryPauseComment: () => [],
});
const LOGIN_LINE = 'not admitting new items: a worker could not log in on account personal; that item is tried again, at most every 30 minutes\n';

test('AC2: while a login wait is open the picker admits no new item', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const make = (admitting) => loop.makePicker({ items: ITEMS, cooldown: new Map(), waited: new Set(), now: c.now, admitting });
  assert.strictEqual(make(() => false).pick(() => true), null);
  assert.deepStrictEqual(make(() => true).pick(() => true), { repo: 'acme/a', number: 1 });
  assert.deepStrictEqual(make(undefined).pick(() => true), { repo: 'acme/a', number: 1 }, 'no gate handed in: every item is admitted');
  let open = true;
  const p = loop.makePicker({ items: ITEMS, cooldown: new Map(), waited: new Set(), now: c.now, admitting: () => !open });
  assert.strictEqual(p.pick(() => true), null);
  open = false;
  assert.deepStrictEqual(p.pick(() => true), { repo: 'acme/a', number: 1 }, 'the gate is asked at every pick');
});

test('loginWaitOf reads the open login wait from waiting.json, and none after it ends', (t) => {
  const w = loopWorld(t);
  assert.strictEqual(loop.loginWaitOf(w.dir), null, 'no wait');
  eventsModule.startWait({
    dir: w.dir, scope: `setup:${W.SLUG}#8`, now: () => new Date(w.now), account: 'engine-bot',
    event: { kind: 'waiting', repo: W.SLUG, item: 8, reason: 'setup', text: 'some other setup fault' },
  });
  assert.strictEqual(loop.loginWaitOf(w.dir), null, 'a setup wait with no login record');
  startLoginWait(w);
  assert.deepStrictEqual(loop.loginWaitOf(w.dir), { scope: `setup:${W.SLUG}#7`, repo: W.SLUG, item: 7, account: 'personal', text: LOGIN_TEXT });
  assert.strictEqual(endLoginWait(w), true);
  assert.strictEqual(loop.loginWaitOf(w.dir), null, 'ended');
  writeItemCheckpoint(w, 'acme/x', 1);
  fs.writeFileSync(path.join(w.dir, 'waiting.json'), '{"setup:acme/x#1":{"login":"personal","event":{"repo":"acme/x","item":1,"text":"t"}}}');
  assert.strictEqual(loop.loginWaitOf(w.dir).account, 'personal', 'the hand-written wait is read when its folder holds a checkpoint');
  fs.writeFileSync(path.join(w.dir, 'waiting.json'), '{"setup:acme/x#1":{"login":3,"event":{"repo":"acme/x","item":1}}}');
  assert.strictEqual(loop.loginWaitOf(w.dir), null, 'a login that is no string');
  fs.writeFileSync(path.join(w.dir, 'waiting.json'), 'not json');
  assert.strictEqual(loop.loginWaitOf(w.dir), null, 'a damaged file');
});

const loginPicker = (c, over = {}) => {
  const state = { cooldown: new Map(), strikes: new Map(), loginRetries: new Map(), waited: new Set() };
  return { ...state, p: loop.makePicker({ items: ITEMS, ...state, now: c.now, ...over }) };
};
const LOGIN_RESULT = { end: 'waiting', reason: 'setup', taken: true, login: 'personal' };
const UNPICKED = { repo: 'acme/b', number: 3, named: false };

test('a turn that ended in a login wait is tried again next cycle, then backs off: no strike, capped at thirty minutes', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const { p, cooldown, strikes, loginRetries } = loginPicker(c);
  const key = 'acme/b#3';
  for (let n = 0; n < 9; n++) {
    p.ended(UNPICKED, LOGIN_RESULT);
    const want = Math.min(loop.POLL_MS * 2 ** n, loop.COOLDOWN_MS);
    assert.strictEqual(cooldown.get(key) - c.ms, want, `result ${n + 1}: the cooldown`);
    assert.strictEqual(loginRetries.get(key), n + 1);
    assert.strictEqual(strikes.has(key), false, 'a login result is no strike');
    if (n === 0) { // the first retry is the next cycle's: the loop naps POLL_MS, and the cooldown is over then
      assert.strictEqual(p.cooling(key), true);
      c.ms += loop.POLL_MS;
      assert.strictEqual(p.cooling(key), false, 'tried again on the next cycle');
      c.ms -= loop.POLL_MS;
    }
  }
  assert.strictEqual(loop.COOLDOWN_MS, 30 * 60 * 1000);
  assert.strictEqual(cooldown.get(key) - c.ms, loop.COOLDOWN_MS, 'capped at thirty minutes');
});

test('a picked item that ended in a login wait backs off the same way, with no strike', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const { p, cooldown, strikes, loginRetries } = loginPicker(c);
  strikes.set('acme/a#1', 2); // a refusal streak is the strike map's, and an admitted turn clears it
  assert.deepStrictEqual(p.pick(() => true), { repo: 'acme/a', number: 1 });
  p.ended({ repo: 'acme/a', number: 1, named: false }, LOGIN_RESULT);
  assert.strictEqual(cooldown.get('acme/a#1') - c.ms, loop.POLL_MS);
  assert.strictEqual(strikes.has('acme/a#1'), false);
  c.ms += loop.POLL_MS;
  const second = loop.makePicker({ items: ITEMS, cooldown, waited: new Set(), strikes, now: c.now, loginRetries });
  assert.deepStrictEqual(second.pick(() => true), { repo: 'acme/a', number: 1 }, 'after one cycle it is handed out again');
});

test('a result that is no login wait clears the login count and its cooldown', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const { p, cooldown, loginRetries } = loginPicker(c);
  for (let n = 0; n < 3; n++) p.ended(UNPICKED, LOGIN_RESULT);
  assert.strictEqual(loginRetries.get('acme/b#3'), 3);
  assert.strictEqual(cooldown.get('acme/b#3') - c.ms, loop.POLL_MS * 4);
  p.ended(UNPICKED, { end: 'merged', taken: true }); // it moved
  assert.strictEqual(loginRetries.has('acme/b#3'), false);
  assert.strictEqual(cooldown.has('acme/b#3'), false);
  p.ended(UNPICKED, LOGIN_RESULT);
  assert.strictEqual(cooldown.get('acme/b#3') - c.ms, loop.POLL_MS, 'the count starts again');
  // a picked item likewise: the cooldown a login result left is cleared by its next turn ending any other way
  const q = loginPicker(c);
  assert.deepStrictEqual(q.p.pick(() => true), { repo: 'acme/a', number: 1 });
  q.p.ended({ repo: 'acme/a', number: 1, named: false }, LOGIN_RESULT);
  q.p.ended({ repo: 'acme/a', number: 1, named: false }, { end: 'merged', taken: true });
  assert.deepStrictEqual([q.loginRetries.has('acme/a#1'), q.cooldown.has('acme/a#1')], [false, false]);
  // a later wait of another kind on the same item is cooled as before, and counts a strike
  q.p.ended(UNPICKED, { end: 'waiting', reason: 'setup', taken: true });
  assert.strictEqual(q.p.cooling('acme/b#3'), true);
  assert.strictEqual(q.strikes.get('acme/b#3'), 1);
});

test('a named item ending any other way than a login wait clears the cooldown an earlier unpicked login result left', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const { p, cooldown, loginRetries } = loginPicker(c);
  p.ended(UNPICKED, LOGIN_RESULT);
  assert.strictEqual(p.cooling('acme/b#3'), true);
  p.ended({ ...UNPICKED, named: true }, { end: 'merged', taken: true });
  assert.strictEqual(p.cooling('acme/b#3'), false);
  assert.deepStrictEqual([cooldown.has('acme/b#3'), loginRetries.has('acme/b#3')], [false, false]);
});

test('a login result keeps its key quiet, picked or not, and never cools a named item', () => {
  const c = clock('2026-12-01T10:00:00.000Z');
  const { p, waited, cooldown } = loginPicker(c);
  assert.deepStrictEqual(p.pick(() => true), { repo: 'acme/a', number: 1 });
  p.ended({ repo: 'acme/a', number: 1, named: false }, LOGIN_RESULT);
  assert.strictEqual(p.quiet('acme/a#1'), true, 'picked');
  p.ended(UNPICKED, LOGIN_RESULT);
  assert.strictEqual(p.quiet('acme/b#3'), true, 'handed by the item folders, not picked');
  p.ended(UNPICKED, { end: 'faulted', taken: true });
  assert.strictEqual(p.quiet('acme/b#3'), false, 'any other end says its line again');
  p.ended({ repo: 'acme/c', number: 9, named: true }, LOGIN_RESULT);
  assert.strictEqual(p.quiet('acme/c#9'), true, 'named');
  assert.strictEqual(cooldown.has('acme/c#9'), false, 'a named item is never cooled');
  assert.strictEqual(waited.has('acme/c#9'), true);
});

test('F2: a login wait whose item holds no readable checkpoint stops nothing', (t) => {
  const w = loopWorld(t);
  startLoginWait(w, { checkpoint: false });
  assert.strictEqual(loop.loginWaitOf(w.dir), null, 'no item folder');
  const folder = checkpointModule.itemDir(w.dir, W.SLUG.split('/')[1], 7);
  fs.mkdirSync(folder, { recursive: true });
  assert.strictEqual(loop.loginWaitOf(w.dir), null, 'an item folder with no checkpoint');
  fs.writeFileSync(path.join(folder, 'checkpoint.json'), '{"not": "a checkpoint"');
  assert.strictEqual(loop.loginWaitOf(w.dir), null, 'an unreadable checkpoint counts as absent');
  writeItemCheckpoint(w, W.SLUG, 7);
  assert.strictEqual(loop.loginWaitOf(w.dir).account, 'personal', 'the same wait counts once the checkpoint reads');
});

test('Review Focus 6: a login wait in a repository the loop may not take this cycle does not stop admission', async (t) => {
  const w = loopWorld(t, {}, [W.SLUG, OTHER]);
  startLoginWait(w);
  assert.strictEqual(loop.loginWaitOf(w.dir, (repo) => repo !== W.SLUG), null);
  assert.strictEqual(loop.loginWaitOf(w.dir, (repo) => repo === W.SLUG).repo, W.SLUG);
  // through the loop, on the hub: OTHER has no token this pass (left out of it), W.SLUG has one
  const h = loopWorld(t, { hub: true }, [W.SLUG, OTHER]);
  writeComToken(h.dir, W.SLUG, h.now);
  startLoginWait(h, { repo: OTHER, item: 8 });
  h.queue.push(edit());
  const handed = [];
  const c = loopCli(h, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await loop.runLoop([], c.deps, stubEngine((lp) => { handed.push(lp.pick(() => true)); })), 130, textOf(c.out));
  assert.deepStrictEqual(handed[0], { repo: W.SLUG, number: 7 }, textOf(c.out));
  assert.ok(!c.out.some((l) => l.startsWith('not admitting')), 'a wait the loop may not act on stops nothing and says nothing');
});

test('AC2 through the loop: a second ready item is not admitted while the first waits on its login', async (t) => {
  const w = loopWorld(t, {}, [W.SLUG, OTHER]);
  w.issues.set(8, W.goodIssue({ number: 8, repo: OTHER }));
  const handed = [];
  let first = null;
  const turns = [
    (lp) => { // the first turn: an item is handed out, its turn ends in a login wait, and the next pick of the same turn is none
      first = lp.pick(() => true);
      handed.push(first);
      startLoginWait(w, { repo: first.repo, item: first.number });
      lp.ended({ ...first, named: false }, { end: 'waiting', reason: 'setup', login: 'personal', taken: true, text: LOGIN_TEXT });
      handed.push(lp.pick(() => true));
    },
    (lp) => { handed.push(lp.pick(() => true)); },
    (lp) => { handed.push(lp.pick(() => true)); },
  ];
  let turn = 0;
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      if (n === 2) endLoginWait(w, { repo: first.repo, item: first.number });
      return n > 2 ? 'stop' : null;
    },
  });
  assert.strictEqual(await loop.runLoop([], c.deps, stubEngine((lp) => turns[turn++](lp))), 130, textOf(c.out));
  // once the wait is ended the loop admits again; the first item is backing off (its login result cooled it), so the second goes
  assert.deepStrictEqual(handed.map((h) => h && `${h.repo}#${h.number}`), [`${first.repo}#${first.number}`, null, null, `${OTHER}#8`], textOf(c.out));
  assert.strictEqual(c.out.filter((l) => l === LOGIN_LINE).length, 1, textOf(c.out));
});

test('Review Focus 4: a new loop process admits nothing while an earlier one\'s login wait is open', async (t) => {
  const w = loopWorld(t);
  startLoginWait(w);
  const handed = [];
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await loop.runLoop([], c.deps, stubEngine((lp) => { handed.push(lp.pick(() => true)); })), 130, textOf(c.out));
  assert.deepStrictEqual(handed, [null, null], textOf(c.out));
  assert.strictEqual(c.out.filter((l) => l === LOGIN_LINE).length, 1, textOf(c.out));
});

// ---- the Engine settings upkeep (#6811) ----

const upkeepWorld = (t, opts = {}, repos = [W.SLUG]) => {
  const w = loopWorld(t, opts, repos);
  w.upkeepCalls = [];
  return w;
};
const GithubErrorOf = () => require(path.join(LIB, 'engine', 'claim')).GithubError;

test('AC12.1: the loop runs upkeep once per cycle for each repository mayTake allows, after the list and before the turn', async (t) => {
  const w = upkeepWorld(t);
  w.upkeep = ({ slug, dir }) => {
    w.upkeepCalls.push({ slug, dir, planned: planned(w).length });
    return { issue: 5, opened: false, rewritten: false, replied: 0, published: 0 };
  };
  const c = loopCli(w, { upkeep: w.upkeep, onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(w.upkeepCalls.length >= 2 && w.upkeepCalls.every((x) => x.slug === W.SLUG));
  assert.deepStrictEqual(w.upkeepCalls.slice(0, 2).map((x) => x.planned), [0, 1], 'each cycle, before that cycle\'s turn');
  assert.strictEqual(w.upkeepCalls[0].dir, w.dir);
});

test('one pass with the real upkeep reads the settings issue\'s comments once per repository, and applies what it read', async (t) => {
  const w = upkeepWorld(t);
  w.issues.set(50, W.goodIssue({ number: 50, title: 'Engine settings', body: 'text', labels: ['engine-settings'] }));
  w.permissions.boss = 'admin';
  w.comments.push({ number: 50, id: 1, login: 'boss', type: 'User', body: '/set priority-first on' });
  const commentReads = () => w.calls.filter((x) => x.file === 'gh' && x.args.some((a) => String(a) === `repos/${W.SLUG}/issues/50/comments`) && !x.args.includes('--method')).length;
  const reads = [];
  await linePasses(w, 2, () => reads.push(commentReads()));
  reads.push(commentReads());
  assert.deepStrictEqual(reads, [1, 2], 'one read of the comments in each pass, not two');
  assert.deepStrictEqual(linesOf(w).map((e) => e.orderBy), ['priority'], 'the switch read from them is applied');
  assert.ok(w.events().some((e) => e.kind === 'decided' && e.decision === 'set' && e.setting === 'priority-first'), 'the upkeep judged the same comments and published the line');
});

test('AC12.1: a repository mayTake refuses gets no upkeep, and engine once makes none', async (t) => {
  const refused = upkeepWorld(t, { granted: false });
  refused.permissions['engine-bot'] = 'admin';
  let calls = 0;
  const c = loopCli(refused, { upkeep: () => { calls++; return {}; }, onSleep: (_c, n) => (n > 0 ? 'stop' : null) });
  await engineCli.run(['run'], c.deps);
  assert.strictEqual(calls, 0, textOf(c.out));
  const once = upkeepWorld(t);
  const o = loopCli(once, { upkeep: () => { calls++; return {}; } });
  await engineCli.run(['once', '#7'], o.deps);
  assert.strictEqual(calls, 0);
});

test('AC12.2: an upkeep that throws a GithubError prints one line for the repository and the turn still runs; the same text is not said again', async (t) => {
  const w = upkeepWorld(t);
  const c = loopCli(w, { upkeep: () => { throw new (GithubErrorOf())('the settings issue', 'it went wrong'); }, onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(planned(w).length, 1, 'the turn ran');
  const said = c.out.filter((l) => l.startsWith(W.SLUG + ': the Engine settings upkeep stopped'));
  assert.strictEqual(said.length, 1, textOf(c.out));
  assert.ok(said[0].includes('it went wrong'));
});

test('AC12.2: an upkeep that throws anything else is not caught', async (t) => {
  const w = upkeepWorld(t);
  const c = loopCli(w, { upkeep: () => { throw new TypeError('not a GitHub fault'); } });
  const code = await engineCli.run(['run'], c.deps);
  assert.notStrictEqual(code, 130, textOf(c.out));
  assert.ok(textOf(c.out).includes('not a GitHub fault'), textOf(c.out));
  assert.ok(!textOf(c.out).includes('the Engine settings upkeep stopped'), 'not worded as a GitHub failure');
});

test('AC22.2: a failed write prints one line naming the repository and the write; the same failure next cycle prints nothing, a different one prints its own', async (t) => {
  const w = upkeepWorld(t, { granted: false });
  const seq = [
    { write: 'file an issue', detail: 'HTTP 403' }, { write: 'file an issue', detail: 'HTTP 403' }, { write: 'create a label', detail: 'HTTP 500' }, { write: 'create a label', detail: 'HTTP 500' },
  ];
  let n = 0;
  const c = loopCli(w, { upkeep: () => ({ issue: null, failure: seq[n++] }), onSleep: (_c, k) => (k > 3 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  const said = c.out.filter((l) => l.includes('the Engine settings upkeep stopped'));
  assert.strictEqual(said.length, 2, textOf(c.out));
  assert.ok(said[0].startsWith(W.SLUG) && said[0].includes('"file an issue"') && said[0].includes('HTTP 403'));
  assert.ok(said[1].startsWith(W.SLUG) && said[1].includes('"create a label"') && said[1].includes('HTTP 500'));
});

test('AC8.2 and AC23: the lines an upkeep says are printed once per text, kept across cycles, and again when the text changes', async (t) => {
  const w = upkeepWorld(t, { granted: false });
  const texts = ['A', 'A', 'B', 'B'];
  let n = 0;
  const c = loopCli(w, { upkeep: ({ say }) => { say('twin', `${W.SLUG}: twin ${texts[Math.min(n++, 3)]}`); return {}; }, onSleep: (_c, k) => (k > 3 ? 'stop' : null) });
  await engineCli.run(['run'], c.deps);
  assert.deepStrictEqual(c.out.filter((l) => l.includes(': twin ')), [`${W.SLUG}: twin A\n`, `${W.SLUG}: twin B\n`]);
});

test('a NoCredentialError from the upkeep goes to the token gate: its wait is written, the repository is left out of the pass and the loop goes on', async (t) => {
  const w = upkeepWorld(t);
  w.queue.push(edit());
  const calls = [];
  const c = loopCli(w, {
    upkeep: ({ slug }) => { calls.push(slug); throw Object.assign(new Error(`the GitHub token for ${W.SLUG} was refused`), { name: 'NoCredentialError', refused: true }); },
    onSleep: (_c, n) => (n > 1 ? 'stop' : null),
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(calls, [W.SLUG], 'asked once: the token gate left the repository out of every later pass');
  assert.strictEqual(credentialWaits(w, W.SLUG).length, 1, textOf(c.out));
  assert.ok(CREDENTIAL_SCOPE(W.SLUG) in eventsModule.readWaiting(w.dir));
  assert.ok(c.state.slept.length >= 2, 'the cycles went on');
  assert.strictEqual(planned(w).length, 0, 'nothing is taken in a repository the token gate left out');
  assert.ok(!c.out.some((l) => l.includes('the Engine settings upkeep stopped')), textOf(c.out));
});

test('a NoCredentialError the token gate does not take prints the repository\'s failure line and the loop goes on', async (t) => {
  const w = upkeepWorld(t);
  const c = loopCli(w, { upkeep: () => { throw Object.assign(new Error('no GitHub credential'), { name: 'NoCredentialError' }); }, onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.out.filter((l) => l.startsWith(W.SLUG + ': the Engine settings upkeep stopped')).length, 1, textOf(c.out));
  assert.strictEqual(planned(w).length, 1, 'the turn ran');
});

test('M2: a twin or author line that stops being true is said again when it comes back', async (t) => {
  const w = upkeepWorld(t, { granted: false });
  const plan = [['twin'], ['twin'], [], ['twin'], ['twin']];
  let n = 0;
  const c = loopCli(w, { upkeep: ({ say }) => { for (const kind of plan[Math.min(n++, 4)]) say(kind, `${W.SLUG}: ${kind} line`); return {}; }, onSleep: (_c, k) => (k > 4 ? 'stop' : null) });
  await engineCli.run(['run'], c.deps);
  assert.strictEqual(c.out.filter((l) => l === `${W.SLUG}: twin line\n`).length, 2, textOf(c.out));
});

test('M2: the author line (AC23) that stops being true is printed again when it comes back', async (t) => {
  const w = upkeepWorld(t, { granted: false });
  const text = `${W.SLUG}: the Engine settings issue #9 was not opened by the engine`;
  const plan = [true, true, false, true, true];
  let n = 0;
  const c = loopCli(w, { upkeep: ({ say }) => { if (plan[Math.min(n++, 4)]) say('author', text); return {}; }, onSleep: (_c, k) => (k > 4 ? 'stop' : null) });
  await engineCli.run(['run'], c.deps);
  assert.strictEqual(c.out.filter((l) => l === `${text}\n`).length, 2, textOf(c.out));
});

// ---- the engine's word (#6807): one sayWord call per pass ----

const wordModule = require(path.join(LIB, 'engine', 'word'));
// Wraps the word module's sayWord with a spy that records `first`, and restores it when the test ends.
function wordCalls(t) {
  const real = wordModule.sayWord;
  const firsts = [];
  wordModule.sayWord = (args) => { firsts.push(args.first); return real(args); };
  t.after(() => { wordModule.sayWord = real; });
  return firsts;
}
const wordsOf = (w) => w.events().filter((e) => e.kind === 'word');
// Four passes, 30 s apart (the say() call runs at the top of each pass, before its nap), so passes run at t = 0, 30, 60, 90 s.
const fourPasses = (w) => (_c, n) => { w.tick(30000); return n > 3 ? 'stop' : null; };

test('AC9.1: four passes 30 s apart leave two words 60 s apart and four sayWord calls', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7);
  const firsts = wordCalls(t);
  const c = loopCli(w, { onSleep: fourPasses(w) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 4);
  assert.deepStrictEqual(firsts, [true, false, false, false]);
  const words = wordsOf(w);
  assert.strictEqual(words.length, 2, JSON.stringify(w.events()));
  assert.strictEqual(Date.parse(words[1].at) - Date.parse(words[0].at), 60000);
});

test('AC9.2: the same holds for a paused loop', async (t) => {
  const paused = loopWorld(t);
  pauseModule.createPause(paused.dir, { by: 'maintainer', now: false, at: new Date(paused.now).toISOString() });
  const firstsA = wordCalls(t);
  const a = loopCli(paused, { onSleep: fourPasses(paused) });
  assert.strictEqual(await engineCli.run(['run'], a.deps), 130, textOf(a.out));
  assert.strictEqual(a.state.slept.length, 4);
  assert.deepStrictEqual(firstsA, [true, false, false, false]);
  const pw = wordsOf(paused);
  assert.strictEqual(pw.length, 2);
  assert.strictEqual(Date.parse(pw[1].at) - Date.parse(pw[0].at), 60000);
});

test('AC9.2: the same holds for the token-read idle loop', async (t) => {
  const idle = loopWorld(t);
  const firstsB = wordCalls(t);
  const b = loopCli(idle, { runTestCommand: async () => ({ outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null }), onSleep: fourPasses(idle) });
  assert.strictEqual(await engineCli.run(['run'], b.deps), 130, textOf(b.out));
  assert.strictEqual(b.state.slept.length, 4);
  assert.deepStrictEqual(firstsB, [true, false, false, false]);
  const words = wordsOf(idle);
  assert.strictEqual(words.length, 2);
  assert.strictEqual(Date.parse(words[1].at) - Date.parse(words[0].at), 60000);
});

test('AC10.1: an event the engine wrote itself counts', async (t) => {
  const w = loopWorld(t);
  w.issues.delete(7);
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      if (n === 1) {
        w.tick(55000);
        eventsModule.appendEvent({ dir: w.dir, event: { kind: 'waiting', repo: null, item: null, reason: 'no-allowance' }, now: () => new Date(w.now), account: 'primary' });
      } else w.tick(10000);
      return n > 2 ? 'stop' : null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 3);
  assert.strictEqual(wordsOf(w).length, 1, 'the pass at 65 s writes no word: the turn\'s own event, 10 s old, explains the silence');
});

// ---- the ready list, six label states, set aside, the order switch and the cap (#6816) ----

const row = (name, hhmm, extra = {}) => ({ at: at(hhmm), name, ...extra });
const numbersOf = (entries) => entries.map((e) => e.number);
const noGate = { pass: () => new Set(), refused: () => false };
// one pick per cycle, a new picker each cycle, until nothing is left: the keys in the order they were handed out
function handedOut(items) {
  const handed = [];
  for (;;) {
    const picker = loop.makePicker({ items, cooldown: new Map(), waited: new Set(), now: () => new Date(0) });
    const got = picker.pick((key) => !handed.includes(key));
    if (!got) return handed;
    handed.push(keyOf(got));
  }
}
const keyOf = (i) => `${i.repo}#${i.number}`;
// the fixture of the order tests: A holds #1 granted to merge with priority:low (the oldest grant), #2 build-only priority:high,
// #3 build-only with no priority, #4 build-only priority:medium
const ORDER_A = 'acme/widgets';
const orderIssues = [
  iss(1, [...SHAPED, 'auto:merge', 'priority:low']), iss(2, [...SHAPED, 'priority:high']), iss(3, SHAPED), iss(4, [...SHAPED, 'priority:medium']),
];
const orderHistory = {
  1: [row('auto:build', '06:00'), row('priority:low', '06:30'), row('auto:merge', '07:00')],
  2: [row('auto:build', '08:00'), row('priority:high', '08:10')],
  3: [row('auto:build', '08:30')],
  4: [row('auto:build', '09:00'), row('priority:medium', '09:10')],
};

test('AC6.2: a full window with an admin\'s set-aside inside it sets the issue aside; a full window with no change of set-aside or priority leaves it in line at rank medium; an unreadable permission on its set-aside change makes it unread', (t) => {
  const A = 'acme/widgets';
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(1, SHAPED), iss(2, SHAPED), iss(3, SHAPED)] },
    // a full window needs a counted auto:merge change too (an unseen grant label is unread): put on, taken off
    history: { [A]: {
      1: [row('auto:build', '08:00'), row('auto:merge', '08:10'), row('auto:merge', '08:20', { event: 'unlabeled' }), row('set-aside', '09:00')],
      2: [row('auto:merge', '08:10'), row('auto:merge', '08:20', { event: 'unlabeled' })],
      3: [row('auto:build', '08:00'), row('auto:merge', '08:10'), row('auto:merge', '08:20', { event: 'unlabeled' }), row('set-aside', '09:00', { by: 'ghost' })],
    } },
    full: { [A]: [1, 2, 3] },
  });
  const r = loop.listCandidates({ github, dir });
  const { facts } = r.lines.get(A);
  assert.deepStrictEqual([numbersOf(facts.setAside), numbersOf(facts.candidates), facts.unread], [[1], [2], [3]]);
  assert.strictEqual(facts.candidates[0].priority, null, 'no change of a priority in a full window reads as no priority');
  assert.deepStrictEqual(keys(r.items), [`${A}#2 ${at('00:00')}`]);
  assert.deepStrictEqual([...r.unread.keys()], [A]);
});

test('AC1.1: priority-first false, or a readSettings that fails, gives the order of orderCandidates without options', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const f = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: [...orderIssues, iss(99, ['engine-settings'])] }, history: { [A]: orderHistory } });
  const plain = loop.listCandidates({ github: f.github, dir, settingsOf: () => false });
  assert.deepStrictEqual(plain.items.map((i) => i.number), [1, 2, 3, 4], 'merge grant first, then the oldest grant');
  assert.deepStrictEqual(plain.items, loop.orderCandidates(plain.items));
  // the settings issue exists and its comments cannot be read: ok:false, so the switch is off
  const base = f.github.api;
  f.github.api = (args, call) => (/issues\/99\/comments/.test(String(args[0])) ? { stdout: '', failure: 'network-failure', status: null, error: 'boom' } : base(args, call));
  const pass = loop.listPass({ github: f.github, dir, tokenGate: noGate });
  assert.deepStrictEqual(pass.list.items, plain.items);
  assert.strictEqual(pass.list.lines.get(A).priorityFirst, false);
});

test('AC2.1-AC2.3: priority-first true hands out priority:high first in A, then no priority and priority:medium by today\'s order, then priority:low', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: orderIssues }, history: { [A]: orderHistory } });
  const r = loop.listCandidates({ github, dir, settingsOf: () => true });
  assert.deepStrictEqual(handedOut(r.items), [`${A}#2`, `${A}#3`, `${A}#4`, `${A}#1`]);
  assert.strictEqual(r.lines.get(A).priorityFirst, true);
});

test('AC3.1-AC3.3: A on and B off: B keeps today\'s order among itself, every item of B sorts as medium, and one pick cycle hands out at most one item per repository', (t) => {
  const A = ORDER_A;
  const B = 'acme/gadgets';
  const dir = engineDir(t, [A, B]);
  const { github } = fakeGithub({
    cards: { [A]: CARD, [B]: CARD },
    issues: { [A]: orderIssues.slice(0, 2), [B]: [iss(11, [...SHAPED, 'priority:high']), iss(12, [...SHAPED, 'auto:merge', 'priority:low'])] },
    history: { [A]: orderHistory, [B]: { 11: [row('auto:build', '05:00'), row('priority:high', '05:10')], 12: [row('auto:build', '06:00'), row('priority:low', '06:10'), row('auto:merge', '07:00')] } },
  });
  const r = loop.listCandidates({ github, dir, settingsOf: (repo) => repo === A });
  assert.deepStrictEqual(r.items.map(keyOf), [`${A}#2`, `${B}#12`, `${B}#11`, `${A}#1`], 'B#12 (merge) stays before B#11 although B#11 says high; A#1 (low) comes last');
  const picker = loop.makePicker({ items: r.items, cooldown: new Map(), waited: new Set(), now: () => new Date(0) });
  assert.deepStrictEqual([picker.pick(() => true), picker.pick(() => true), picker.pick(() => true)].map((x) => x && keyOf(x)), [`${A}#2`, `${B}#12`, null]);
});

test('AC4.1-AC4.3: priority comes from the counted states: the highest counted one wins, a label only a non-admin put on or no row at all does not count', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(1, [...SHAPED, 'priority:high']), iss(2, SHAPED), iss(3, SHAPED)] },
    history: { [A]: {
      1: [row('auto:build', '08:00')], // the label list says high, no admin ever put it on
      2: [row('auto:build', '08:00'), row('priority:low', '08:10'), row('priority:medium', '08:20'), row('priority:high', '08:30'), row('priority:low', '08:40', { event: 'unlabeled' })],
      3: [row('auto:build', '07:00'), row('priority:high', '08:10', { by: 'drive-by' })],
    } },
    permissions: { maintainer: 'admin', 'drive-by': 'write' },
  });
  const r = loop.listCandidates({ github, dir, settingsOf: () => true });
  const byNumber = Object.fromEntries(r.lines.get(A).facts.candidates.map((e) => [e.number, e]));
  assert.deepStrictEqual([byNumber[1].priority, byNumber[2].priority, byNumber[3].priority], [null, 'high', null]);
  assert.deepStrictEqual(byNumber[3].notCounted, [{ label: 'priority:high', on: true, at: at('08:10'), by: 'drive-by' }]);
  assert.deepStrictEqual(r.items.map((i) => i.number), [2, 3, 1], 'only #2 moves; #3 (oldest grant) and #1 keep today\'s order');
});

test('AC5.1-AC5.4: set aside follows the counted state of set-aside', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(1, [...SHAPED, 'set-aside']), iss(2, SHAPED), iss(3, [...SHAPED, 'set-aside']), iss(4, SHAPED), iss(5, ['ready', 'size:low', 'set-aside'])] },
    history: { [A]: {
      1: [row('auto:build', '08:00'), row('set-aside', '09:00')],
      2: [row('auto:build', '08:00'), row('set-aside', '09:00'), row('set-aside', '10:00', { event: 'unlabeled', by: 'drive-by' })],
      3: [row('auto:build', '08:00'), row('set-aside', '09:00', { by: 'drive-by' })],
      5: [row('set-aside', '09:00')],
    } },
    permissions: { maintainer: 'admin', 'drive-by': 'read' },
  });
  const r = loop.listCandidates({ github, dir });
  const { facts } = r.lines.get(A);
  assert.deepStrictEqual(numbersOf(facts.setAside), [1, 2, 5], 'an admin put it on: set aside, granted or not; a non-admin\'s removal does not undo it');
  assert.deepStrictEqual(numbersOf(facts.candidates), [3, 4], 'in number order; only a non-admin put it on, or no admin changed it: in line');
  assert.deepStrictEqual(facts.waiting, []);
  assert.deepStrictEqual(r.items.map((i) => i.number), [4, 3], '#4 has the older grant (no row: put on at 00:00)');
  assert.deepStrictEqual(handedOut(r.items), [`${A}#4`, `${A}#3`]);
  assert.deepStrictEqual(facts.setAside[1].notCounted, [{ label: 'set-aside', on: false, at: at('10:00'), by: 'drive-by' }]);
  assert.strictEqual(facts.setAside[0].notCounted, undefined, 'no uncounted change: no notCounted');
  assert.deepStrictEqual(facts.setAside[0].counted, [{ label: 'auto:build', on: true, at: at('08:00'), by: 'maintainer' }, { label: 'set-aside', on: true, at: at('09:00'), by: 'maintainer' }]);
});

test('an admin\'s set-aside that an admin took off again puts the item back in line, not in setAside', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(1, SHAPED), iss(2, [...SHAPED, 'set-aside'])] },
    history: { [A]: {
      1: [row('auto:build', '08:00'), row('set-aside', '09:00'), row('set-aside', '10:00', { event: 'unlabeled' })],
      2: [row('auto:build', '08:00'), row('set-aside', '09:00')],
    } },
    permissions: { maintainer: 'admin' },
  });
  const { facts } = loop.listCandidates({ github, dir }).lines.get(A);
  assert.deepStrictEqual([numbersOf(facts.candidates), numbersOf(facts.setAside)], [[1], [2]], 'the admin\'s own removal undoes it');
});

test('AC6.1-AC6.2: an issue in a failed grant-history batch, or whose set-aside labeler cannot be read, is no candidate, in no list, and unread', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const failed = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: Array.from({ length: 60 }, (_, i) => iss(i + 1, SHAPED)) }, failHistoryCalls: [2] });
  const { facts } = loop.listCandidates({ github: failed.github, dir }).lines.get(A);
  assert.deepStrictEqual(facts.unread, Array.from({ length: 10 }, (_, i) => 51 + i));
  assert.strictEqual(facts.candidates.length, 50);
  assert.deepStrictEqual([facts.waiting, facts.setAside], [[], []]);
  const ghost = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: [iss(1, SHAPED), iss(2, SHAPED)] }, history: { [A]: { 2: [row('auto:build', '08:00'), row('set-aside', '09:00', { by: 'ghost' })] } } });
  const g2 = loop.listCandidates({ github: ghost.github, dir }).lines.get(A).facts;
  assert.deepStrictEqual([g2.unread, numbersOf(g2.candidates), g2.setAside], [[2], [1], []]);
});

test('AC10.2a: an item with a counted auto:merge and no counted auto:build is in waiting, not in line', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: [iss(1, ['ready', 'size:low', 'auto:merge']), iss(2, SHAPED)] }, history: { [A]: { 1: [row('auto:merge', '09:00')] } } });
  const r = loop.listCandidates({ github, dir });
  const { facts } = r.lines.get(A);
  assert.deepStrictEqual([numbersOf(facts.waiting), numbersOf(facts.candidates), r.items.map((i) => i.number)], [[1], [2], [2]]);
  assert.deepStrictEqual([facts.waiting[0].merge, facts.waiting[0].grantedAt, facts.waiting[0].title], [true, at('09:00'), 'Thing 1']);
});

test('AC10.5a: larger counts the single ready size:medium and size:high issues, and no others', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: [
    iss(1, ['ready', 'size:medium']), iss(2, ['ready', 'size:high', 'bot:in-progress']), iss(3, SHAPED), iss(4, ['ready', 'size:medium'], { parent: 40 }), iss(5, ['ready', 'size:medium'], { subIssues: 2 }), iss(6, ['ready', 'size:medium', 'engine-settings']), iss(7, ['size:medium']),
  ] } });
  assert.strictEqual(loop.listCandidates({ github, dir }).lines.get(A).facts.larger, 2);
});

test('AC10.4a: an issue carrying bot:in-progress reaches setAside with taken when this engine holds its checkpoint, and is left out when it does not', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const claimedAside = [...SHAPED, 'bot:in-progress', 'set-aside'];
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(7, claimedAside), iss(8, claimedAside), iss(9, [...SHAPED, 'bot:in-progress'])] },
    history: { [A]: { 7: [row('auto:build', '08:00'), row('set-aside', '09:00')], 8: [row('auto:build', '08:00'), row('set-aside', '09:00')] } },
  });
  writeItemCheckpoint({ dir, now: Date.now() }, A, 7);
  writeItemCheckpoint({ dir, now: Date.now() }, A, 9);
  const { facts } = loop.listPass({ github, dir, tokenGate: noGate }).list.lines.get(A);
  assert.deepStrictEqual(facts.setAside.map((e) => [e.number, e.taken]), [[7, 'build']]);
  assert.deepStrictEqual([facts.candidates, facts.waiting, facts.unread], [[], [], []], 'a claimed item that is not set aside is in no list; #8 is another run\'s');
});

// the paging fake of the fetch-limit test: a hundred a page, totalCount as given, every issue small, granted and ready
function pagedGithub(count, totalCount = count) {
  const all = Array.from({ length: count }, (_, i) => iss(i + 1, SHAPED));
  const f = fakeGithub({ cards: { [ORDER_A]: CARD }, issues: { [ORDER_A]: all } });
  const base = f.github.api;
  f.github.api = (args, call) => {
    const query = (args.find((a) => String(a).startsWith('query=')) || '');
    if (call !== 'list open issues' || !query.includes('labels:["ready"]')) return base(args, call);
    const cursor = args.find((a) => String(a).startsWith('endCursor='));
    const from = cursor ? Number(cursor.slice('endCursor='.length)) : 0;
    const nodes = all.slice(from, from + 100).map((i) => ({ number: i.number, title: 't', labels: { nodes: i.labels.map((name) => ({ name })) }, parent: null, subIssues: { totalCount: 0 } }));
    const more = from + 100 < count;
    return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount, pageInfo: { hasNextPage: more, endCursor: String(from + 100) }, nodes } } } }), failure: null, status: null };
  };
  return f;
}

test('AC13.1-AC13.3a: 1,001 ready issues read 1,000, the candidates come from those and capped is true; under the cap it is false', (t) => {
  const dir = engineDir(t, [ORDER_A]);
  const over = loop.listCandidates({ github: pagedGithub(1001).github, dir }).lines.get(ORDER_A).facts;
  assert.strictEqual(over.candidates.length, 1000);
  assert.ok(!numbersOf(over.candidates).includes(1001));
  assert.strictEqual(over.capped, true);
  const under = loop.listCandidates({ github: pagedGithub(1000).github, dir }).lines.get(ORDER_A).facts;
  assert.deepStrictEqual([under.candidates.length, under.capped], [1000, false]);
  // an issue that closed after the first page: the first page's totalCount still says 1,001, the last page says no more
  const closed = loop.listCandidates({ github: pagedGithub(1000, 1001).github, dir }).lines.get(ORDER_A).facts;
  assert.deepStrictEqual([closed.candidates.length, closed.capped], [1000, false], 'capped follows the last page, not the first page\'s total');
});

test('AC16.2: sixty small single ready issues make exactly 2 read the grant history calls, six labels or two', (t) => {
  const dir = engineDir(t, [ORDER_A]);
  const f = fakeGithub({ cards: { [ORDER_A]: CARD }, issues: { [ORDER_A]: Array.from({ length: 60 }, (_, i) => iss(i + 1, SHAPED)) } });
  assert.strictEqual(loop.listCandidates({ github: f.github, dir }).items.length, 60);
  assert.strictEqual(f.timelineCalls.length, 2);
  assert.strictEqual(f.calls.filter((a) => Array.isArray(a) && a[0] === 'graphql' && a.some((x) => x.includes('labels:["ready"]'))).length, 1);
});

test('listPass lists the Engine settings issues once per repository and reads priority-first from them; a failed list leaves the repository out of settingsNumbers', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const f = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: [...orderIssues, iss(99, ['engine-settings'])] }, history: { [A]: orderHistory } });
  const base = f.github.api;
  const iso = '2026-12-01T09:00:00Z';
  f.github.api = (args, call) => (/issues\/99\/comments/.test(String(args[0]))
    ? { stdout: JSON.stringify({ id: 1, user: { login: 'maintainer', type: 'User' }, body: '/set priority-first on', created_at: iso, updated_at: iso }), failure: null, status: null }
    : base(args, call));
  const settingsLists = () => f.calls.filter((a) => Array.isArray(a) && a.some((x) => String(x).includes('labels:["engine-settings"]'))).length;
  const pass = loop.listPass({ github: f.github, dir, tokenGate: noGate });
  assert.strictEqual(settingsLists(), 1);
  assert.deepStrictEqual([...pass.list.settingsNumbers.entries()], [[A, [99]]]);
  assert.strictEqual(pass.list.lines.get(A).priorityFirst, true);
  assert.deepStrictEqual(pass.list.items.map((i) => i.number), [2, 3, 4, 1]);
  // a failed settings list: no numbers kept, the switch off, the candidates still listed
  const failing = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: orderIssues }, history: { [A]: orderHistory } });
  const api = failing.github.api;
  failing.github.api = (args, call) => (Array.isArray(args) && args.some((x) => String(x).includes('labels:["engine-settings"]')) ? { stdout: '', failure: 'network-failure', status: null, error: 'boom' } : api(args, call));
  const bad = loop.listPass({ github: failing.github, dir, tokenGate: noGate });
  assert.strictEqual(bad.list.settingsNumbers.size, 0);
  assert.deepStrictEqual([bad.list.lines.get(A).priorityFirst, bad.list.items.length], [false, 4]);
});

test('a repository the gate refuses this pass gets no Engine settings list call, no settingsNumbers entry and priorityFirst null; the taken one keeps its one call', (t) => {
  const A = ORDER_A;
  const B = 'acme/gadgets';
  const dir = engineDir(t, [A, B]);
  const f = fakeGithub({
    cards: { [A]: CARD, [B]: CARD },
    issues: { [A]: [iss(2, SHAPED)], [B]: [iss(98, ['engine-settings']), iss(3, SHAPED)] },
  });
  const settingsListsOf = (slug) => f.listedFor(slug).filter((a) => a.some((x) => String(x).includes('labels:["engine-settings"]'))).length;
  const pass = loop.listPass({ github: f.github, dir, tokenGate: noGate, may: (repo) => repo === A });
  // mutation: ask settingsOf without the gate -> B's list call appears here
  assert.deepStrictEqual([settingsListsOf(A), settingsListsOf(B)], [1, 0]);
  assert.deepStrictEqual([...pass.list.settingsNumbers.keys()], [A]);
  assert.strictEqual(pass.list.lines.get(B).priorityFirst, null);
  assert.ok(pass.list.lines.get(B).facts, 'its backlog is still read');
});

test('a line value with facts and priorityFirst null keeps the last order written, and walks its line by it', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: orderIssues }, history: { [A]: orderHistory } });
  const { facts } = loop.listCandidates({ github, dir, settingsOf: () => true }).lines.get(A);
  const kept = loop.lineEventOf(A, { priorityFirst: null, facts }, { noteOrderBy: 'priority' });
  const on = loop.lineEventOf(A, { priorityFirst: true, facts });
  assert.strictEqual(kept.orderBy, 'priority');
  assert.deepStrictEqual(kept.line.map((e) => e.number), on.line.map((e) => e.number));
  assert.ok(!('wouldBe' in kept));
  const off = loop.lineEventOf(A, { priorityFirst: null, facts });
  assert.strictEqual(off.orderBy, 'grant');
  assert.ok('wouldBe' in off);
});

test('AC16.1: one ready list call and one Engine settings list call per repository per pass, the settings numbers shared by the read and the upkeep', async (t) => {
  const w = loopWorld(t);
  const c = loopCli(w, { onSleep: (_c, n) => (n > 0 ? 'stop' : null) });
  assert.strictEqual(await loop.runLoop([], c.deps, stubEngine(() => {})), 130, textOf(c.out));
  const listed = (label) => w.calls.filter((x) => x.file === 'gh' && x.args.some((a) => String(a).includes(`labels:["${label}"]`))).length;
  assert.deepStrictEqual([listed('ready'), listed('engine-settings')], [1, 1], textOf(c.out));
});

test('a repository with a card note costs no settings read: no engine-settings list, no comment read, priorityFirst null, and no settingsNumbers entry', (t) => {
  const A = ORDER_A;
  const B = 'acme/gadgets';
  const dir = engineDir(t, [A, B]);
  const f = fakeGithub({ cards: { [A]: CARD, [B]: CARD_OFF }, issues: { [A]: [iss(1, SHAPED)], [B]: [iss(99, ['engine-settings']), iss(2, SHAPED)] } });
  const base = f.github.api;
  const commentReads = [];
  f.github.api = (args, call) => { if (/\/comments/.test(String(args[0]))) commentReads.push(args[0]); return base(args, call); };
  const pass = loop.listPass({ github: f.github, dir, tokenGate: noGate });
  const settingsListsOf = (slug) => f.listedFor(slug).filter((a) => a.some((x) => String(x).includes('labels:["engine-settings"]'))).length;
  assert.deepStrictEqual([settingsListsOf(A), settingsListsOf(B)], [1, 0]);
  assert.deepStrictEqual(commentReads.filter((p) => String(p).includes(B)), []);
  assert.deepStrictEqual(pass.list.lines.get(B), { priorityFirst: null, note: `switched off in ${B}: nothing new is taken` });
  assert.deepStrictEqual([...pass.list.settingsNumbers.keys()], [A]);
});

test('a settings read that throws turns the order switch off and keeps the backlog result, with no note', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: orderIssues }, history: { [A]: orderHistory } });
  const r = loop.listCandidates({ github, dir, settingsOf: () => { throw new GithubError('the settings issue', 'boom'); } });
  assert.strictEqual(r.notes.size, 0);
  assert.deepStrictEqual([r.lines.get(A).priorityFirst, r.items.map((i) => i.number)], [false, [1, 2, 3, 4]]);
});

test('a settings read that throws something other than a GithubError is not swallowed', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: orderIssues }, history: { [A]: orderHistory } });
  assert.throws(() => loop.listCandidates({ github, dir, settingsOf: () => { throw new TypeError('not a GitHub fault'); } }), TypeError);
});

test('a settings read that fails with a NoCredentialError that is no token refusal turns the switch off and keeps the backlog', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: { [A]: CARD }, issues: { [A]: orderIssues }, history: { [A]: orderHistory } });
  // mutation: rethrow it again (the GithubError-only catch) -> the NoCredentialError escapes here
  const r = loop.listCandidates({ github, dir, settingsOf: () => { throw new claimModule.NoCredentialError(null, { text: 'no token' }); } });
  assert.strictEqual(r.notes.size, 0);
  assert.deepStrictEqual([r.lines.get(A).priorityFirst, r.items.map((i) => i.number)], [false, [1, 2, 3, 4]]);
});

test('AC12: a set-aside issue this engine holds a checkpoint for carries taken even when it has no bot:in-progress label', (t) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({
    cards: { [A]: CARD },
    issues: { [A]: [iss(7, [...SHAPED, 'set-aside']), iss(8, [...SHAPED, 'set-aside'])] },
    history: { [A]: { 7: [row('auto:build', '08:00'), row('set-aside', '09:00')], 8: [row('auto:build', '08:00'), row('set-aside', '09:00')] } },
  });
  writeItemCheckpoint({ dir, now: Date.now() }, A, 7);
  const { facts } = loop.listPass({ github, dir, tokenGate: noGate }).list.lines.get(A);
  assert.deepStrictEqual(facts.setAside.map((e) => [e.number, e.taken]), [[7, 'build'], [8, undefined]]);
});

// ---- the line event (#6816): its text, its write rule, the cap line ----

const settingsModule = require(path.join(LIB, 'engine', 'settings'));
const linesOf = (w, repo = W.SLUG) => w.events().filter((e) => e.kind === 'line' && e.repo === repo);
// `passes` passes of the loop over a world that picks nothing; `between(n)` changes the world after the n-th pass
async function linePasses(w, passes, between = () => {}, extra = {}) {
  const c = loopCli(w, { ...extra, onSleep: (_c, n) => { if (n >= passes) return 'stop'; between(n); return null; } });
  assert.strictEqual(await loop.runLoop([], c.deps, stubEngine(() => {})), 130, textOf(c.out));
  return c;
}
const lineOf = (t, { cards, issues, history = {}, settingsOf = () => false, checkpointOf = () => null, permissions }) => {
  const A = ORDER_A;
  const dir = engineDir(t, [A]);
  const { github } = fakeGithub({ cards: cards || { [A]: CARD }, issues: { [A]: issues }, history: { [A]: history }, ...(permissions ? { permissions } : {}) });
  return { r: loop.listCandidates({ github, dir, settingsOf, checkpointOf }), A };
};

test('AC10.1, AC10.6, AC11.1-AC11.3: line is the picker\'s walk of the repository; orderBy follows the switch; wouldBe and moved only with grant', (t) => {
  const grant = lineOf(t, { issues: orderIssues, history: orderHistory });
  const e = loop.lineEventOf(grant.A, grant.r.lines.get(grant.A));
  assert.deepStrictEqual([e.kind, e.repo, e.item, e.orderBy], ['line', grant.A, null, 'grant']);
  assert.deepStrictEqual(numbersOf(e.line), grant.r.items.map((i) => i.number), 'the picker\'s walk');
  assert.deepStrictEqual(numbersOf(e.line), [1, 2, 3, 4]);
  assert.deepStrictEqual(e.wouldBe, [2, 3, 4, 1], 'the same candidates sorted with priority on');
  assert.strictEqual(e.moved, 4, 'every position differs');
  assert.ok(e.line.every((x) => !('repo' in x)), 'the repository is stripped from the entries');
  const prio = lineOf(t, { issues: orderIssues, history: orderHistory, settingsOf: () => true });
  const p = loop.lineEventOf(prio.A, prio.r.lines.get(prio.A));
  assert.strictEqual(p.orderBy, 'priority');
  assert.deepStrictEqual(numbersOf(p.line), [2, 3, 4, 1]);
  assert.deepStrictEqual(numbersOf(p.line), prio.r.items.map((i) => i.number));
  assert.ok(!('wouldBe' in p) && !('moved' in p), 'neither with orderBy priority');
  const same = lineOf(t, { issues: [iss(2, SHAPED), iss(3, SHAPED)], history: { 2: [row('auto:build', '08:00')], 3: [row('auto:build', '09:00')] } });
  assert.strictEqual(loop.lineEventOf(same.A, same.r.lines.get(same.A)).moved, 0, 'nothing moves');
});

test('AC11.4: an empty line gives wouldBe [] and moved 0', (t) => {
  const g = lineOf(t, { issues: [] });
  const e = loop.lineEventOf(g.A, g.r.lines.get(g.A));
  assert.deepStrictEqual([e.line, e.wouldBe, e.moved, e.larger], [[], [], 0, 0]);
});

test('AC10.2-AC10.5, AC12: waiting, setAside and larger, a claimed issue with no checkpoint, and taken only on an entry this engine holds', (t) => {
  const claimedAside = [...SHAPED, 'bot:in-progress', 'set-aside'];
  const g = lineOf(t, {
    issues: [iss(9, ['ready', 'size:low']), iss(1, [...SHAPED, 'set-aside']), iss(2, ['ready', 'size:low', 'set-aside']), iss(3, SHAPED), iss(7, claimedAside), iss(8, claimedAside), iss(5, ['ready', 'size:medium']), iss(6, ['ready', 'size:high'])],
    history: { 1: [row('auto:build', '08:00'), row('set-aside', '09:00')], 2: [row('set-aside', '09:00')], 7: [row('auto:build', '08:00'), row('set-aside', '09:00')], 8: [row('auto:build', '08:00'), row('set-aside', '09:00')] },
    checkpointOf: (item) => (item === `${ORDER_A}#8` ? { last: { station: 'review' } } : null),
  });
  const e = loop.lineEventOf(g.A, g.r.lines.get(g.A));
  assert.deepStrictEqual(numbersOf(e.line), [3]);
  assert.deepStrictEqual(numbersOf(e.waiting), [9], 'no counted build grant');
  assert.deepStrictEqual(numbersOf(e.setAside), [1, 2, 8], 'granted or not, in number order; #7 is claimed by another and left out');
  assert.strictEqual(e.larger, 2);
  assert.deepStrictEqual(e.setAside.map((x) => x.taken), [undefined, undefined, 'review'], 'taken only for the item this engine holds');
  assert.ok(!('taken' in e.setAside[0]));
  assert.ok(!('capped' in e) && !('unread' in e));
});

test('a title over 100 characters is cut in the event, the same cut the canonical text uses', (t) => {
  const g = lineOf(t, { issues: [iss(1, SHAPED)] });
  const v = g.r.lines.get(g.A);
  v.facts.candidates[0].title = `${'x'.repeat(60)}   ${'y'.repeat(80)}`;
  const e = loop.lineEventOf(g.A, v);
  assert.strictEqual(e.line[0].title.length, 100);
  assert.ok(e.line[0].title.endsWith('...'));
  assert.ok(loop.canonicalLine(e).includes(JSON.stringify(e.line[0].title)));
  assert.strictEqual(loop.canonicalLine({ ...e, line: [{ ...e.line[0], title: v.facts.candidates[0].title }] }), loop.canonicalLine(e), 'cut either way');
});

test('capped and unread are in the event only when set', (t) => {
  const over = pagedGithub(1001);
  const dir = engineDir(t, [ORDER_A]);
  const e = loop.lineEventOf(ORDER_A, loop.listCandidates({ github: over.github, dir }).lines.get(ORDER_A));
  assert.strictEqual(e.capped, true);
  const under = loop.lineEventOf(ORDER_A, loop.listCandidates({ github: pagedGithub(5).github, dir }).lines.get(ORDER_A));
  assert.ok(!('capped' in under), 'under the cap capped is absent');
  const bad = lineOf(t, { issues: [iss(1, SHAPED), iss(2, SHAPED)], history: { 2: [row('auto:build', '08:00'), row('set-aside', '09:00', { by: 'ghost' })] } });
  assert.deepStrictEqual(loop.lineEventOf(bad.A, bad.r.lines.get(bad.A)).unread, [2]);
});

test('AC8.1: the write rule compares canonical text: the same facts handed in another order give the same text', (t) => {
  const entry = (n, extra = {}) => ({ number: n, title: `T${n}`, priority: null, merge: false, grantedAt: at('08:00'), counted: [{ label: 'auto:build', on: true, at: at('08:00'), by: 'maintainer' }, { label: 'size:low', on: true, at: at('07:00'), by: 'maintainer' }], ...extra });
  const counted = [{ label: 'set-aside', on: true, at: at('09:00'), by: 'maintainer' }];
  const notCounted = [{ label: 'set-aside', on: false, at: at('10:00'), by: 'x' }, { label: 'priority:high', on: true, at: at('09:30'), by: 'y' }, { label: 'priority:high', on: false, at: at('09:10'), by: 'y' }];
  const a = { orderBy: 'grant', line: [entry(1), entry(2)], waiting: [entry(3), entry(4)], setAside: [entry(5, { notCounted, taken: 'build' }), entry(6)], larger: 1, wouldBe: [2, 1], moved: 2, unread: [8, 9] };
  const shuffled = {
    unread: [9, 8], moved: 2, wouldBe: [2, 1], larger: 1, orderBy: 'grant',
    setAside: [{ taken: 'build', notCounted: [...notCounted].reverse(), ...entry(5), counted: [...entry(5).counted].reverse() }, entry(6)].reverse(),
    waiting: [entry(4), entry(3)], line: [{ ...entry(1), counted: [...entry(1).counted].reverse() }, entry(2)],
  };
  assert.strictEqual(loop.canonicalLine(shuffled), loop.canonicalLine(a));
  assert.notStrictEqual(loop.canonicalLine({ ...a, line: [entry(2), entry(1)] }), loop.canonicalLine(a), 'the walk itself is part of the text');
  assert.notStrictEqual(loop.canonicalLine({ ...a, setAside: [entry(5, { notCounted, taken: 'review' }), entry(6)] }), loop.canonicalLine(a));
});

test('AC8.2-AC8.5: the first pass writes exactly one line event, repo set, item null; an unchanged second pass none; a label change one; a title change one', async (t) => {
  const first = loopWorld(t);
  await linePasses(first, 1);
  const one = linesOf(first);
  assert.strictEqual(first.events().filter((e) => e.kind === 'line').length, 1);
  assert.deepStrictEqual([one[0].repo, one[0].item, one[0].orderBy], [W.SLUG, null, 'grant']);
  assert.deepStrictEqual(numbersOf(one[0].line), [7]);

  const same = loopWorld(t);
  await linePasses(same, 3);
  assert.strictEqual(linesOf(same).length, 1, 'three passes over an unchanged backlog and setting');

  const label = loopWorld(t);
  await linePasses(label, 3, (n) => { if (n === 2) label.issues.get(7).labels = label.issues.get(7).labels.filter((l) => l !== 'size:low'); });
  assert.deepStrictEqual(linesOf(label).map((e) => numbersOf(e.line)), [[7], []], 'one label change, one event');

  const title = loopWorld(t);
  await linePasses(title, 3, (n) => { if (n === 2) title.issues.get(7).title = 'Renamed thing'; });
  assert.deepStrictEqual(linesOf(title).map((e) => e.line[0].title), ['Do a thing', 'Renamed thing'], 'only a title changed, one event');
});

test('AC8.6: a pass with a new permission cache that gives the same states writes none', async (t) => {
  const w = loopWorld(t);
  const permissionReads = () => w.calls.filter((x) => x.file === 'gh' && x.args.some((a) => /\/permission$/.test(String(a)))).length;
  const reads = [];
  await linePasses(w, 3, () => reads.push(permissionReads()));
  reads.push(permissionReads());
  assert.ok(reads[2] > reads[0], `each pass reads its permissions again: ${reads}`);
  assert.strictEqual(linesOf(w).length, 1);
});

test('AC9.1: a card that is off writes one line event with the note, empty lists and larger 0, and no second while the note stays', async (t) => {
  const w = loopWorld(t);
  w.files.set(CARD_PATH, { text: CARD_OFF, sha7: '3fa9c02' });
  await linePasses(w, 3);
  const got = linesOf(w);
  assert.strictEqual(got.length, 1);
  assert.deepStrictEqual([got[0].note, got[0].line, got[0].waiting, got[0].setAside, got[0].larger, got[0].orderBy], [`switched off in ${W.SLUG}: nothing new is taken`, [], [], [], 0, 'grant']);
  w.files.set(CARD_PATH, { text: 'engine: [', sha7: '3fa9c02' });
  await linePasses(w, 1);
  assert.strictEqual(linesOf(w).length, 2, 'a changed note is one more');
  assert.match(linesOf(w)[1].note, /project card/);
  w.files.delete(CARD_PATH);
  await linePasses(w, 2);
  const missing = linesOf(w);
  assert.strictEqual(missing.length, 3, 'a missing card is one more, and no second while it stays');
  assert.deepStrictEqual([missing[2].note, missing[2].line, missing[2].waiting, missing[2].setAside, missing[2].larger], [`${W.SLUG}: there is no project card at ${CARD_PATH} on the default branch; the engine takes nothing here`, [], [], [], 0]);
});

// the world's list of ready issues, made to fail or to report more issues than it returns
function tweakList(w, { fail = () => false, more = () => false } = {}) {
  const exec = w.exec;
  w.exec = (file, args, o) => {
    const isList = file === 'gh' && args.some((a) => typeof a === 'string' && a.includes('labels:["ready"]'));
    if (isList && fail()) return { code: 1, signal: null, stdout: '', stderr: 'gh: boom', error: 'exited with 1' };
    const r = exec(file, args, o);
    if (isList && more() && !args.some((a) => String(a).startsWith('endCursor='))) { // a full window of 1,000 whose last page says there is another
      const j = JSON.parse(r.stdout);
      const list = j.data.repository.issues;
      for (let i = list.nodes.length; i < 1000; i++) list.nodes.push({ number: 10000 + i, title: 'pad', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 } });
      list.pageInfo = { hasNextPage: true, endCursor: 'more' };
      return { ...r, stdout: JSON.stringify(j) };
    }
    return r;
  };
  w.github = w.makeGithub();
}

test('AC9.2, AC9.3: a failed list read writes no line event that pass, and its last one stands', async (t) => {
  const w = loopWorld(t);
  let failing = false;
  tweakList(w, { fail: () => failing });
  await linePasses(w, 4, (n) => { failing = n === 1 || n === 2; });
  assert.strictEqual(linesOf(w).length, 1, 'pass 1 wrote it; the two failed passes none; the unchanged fourth none');
});

test('AC10.4 at run time and the note line: a card that goes off after the switch was on keeps orderBy priority, and a note line never flips the order on its own', async (t) => {
  const w = loopWorld(t);
  let on = true;
  t.mock.method(settingsModule, 'readSettings', () => ({ ok: true, values: { 'priority-first': on } }));
  const upkeep = () => null;
  await linePasses(w, 3, (n) => {
    if (n === 1) w.files.set(CARD_PATH, { text: CARD_OFF, sha7: '3fa9c02' });
    if (n === 2) on = false;
  }, { upkeep });
  assert.deepStrictEqual(linesOf(w).map((e) => [e.orderBy, e.note === undefined ? null : 'note']), [['priority', null], ['priority', 'note']], 'the note line carries the last order written; the switch is not read for it');
  const fresh = loopWorld(t);
  fresh.files.set(CARD_PATH, { text: CARD_OFF, sha7: '3fa9c02' });
  await linePasses(fresh, 1);
  assert.strictEqual(linesOf(fresh)[0].orderBy, 'grant', 'no line written before: grant');
});

test('AC13.2, AC13.3: the cap line is printed once and again only after a pass without the cap; capped is in the event only while capped', async (t) => {
  const w = loopWorld(t);
  const capped = [true, true, false, true];
  let n0 = 0;
  tweakList(w, { more: () => capped[n0] });
  const c = await linePasses(w, 4, (n) => { n0 = n; });
  const said = `${W.SLUG}: more than 1000 ready issues; the oldest were not read this pass\n`;
  assert.strictEqual(c.out.filter((l) => l === said).length, 2, textOf(c.out));
  assert.deepStrictEqual(linesOf(w).map((e) => e.capped), [true, undefined, true]);
});

test('a restarted engine seeds the note line\'s order from the events already in the folder, and republishes its line', async (t) => {
  const w = loopWorld(t);
  const prior = { v: 2, key: 'k'.repeat(16), at: '2026-12-01T09:00:00.000Z', order: null, account: 'x', kind: 'line', repo: W.SLUG, item: null, orderBy: 'priority', line: [], waiting: [], setAside: [], larger: 0 };
  fs.writeFileSync(path.join(w.dir, 'events.jsonl'), `${JSON.stringify(prior)}\n`);
  w.files.set(CARD_PATH, { text: CARD_OFF, sha7: '3fa9c02' });
  await linePasses(w, 1);
  const got = linesOf(w);
  assert.deepStrictEqual(got.map((e) => [e.orderBy, e.note === undefined ? null : 'note']), [['priority', null], ['priority', 'note']], 'a new process republishes; the note keeps the order of the last line');
});

test('AC9.2: a repository the token gate leaves out gets no line event that pass, and its last one stands', async (t) => {
  const w = loopWorld(t);
  let refuse = false;
  const c = loopCli(w, { onSleep: (_c, n) => { if (n >= 3) return 'stop'; refuse = n >= 1; if (refuse) w.issues.get(7).title = `Changed ${n}`; return null; } });
  const make = c.deps.createGithub;
  c.deps.createGithub = (o) => {
    const g = make(o);
    return Object.assign(Object.create(g), { fileAtMain: (...a) => { if (refuse) throw new claimModule.NoCredentialError(null, { text: 'refused', refused: true }); return g.fileAtMain(...a); } });
  };
  assert.strictEqual(await loop.runLoop([], c.deps, stubEngine(() => {})), 130, textOf(c.out));
  assert.strictEqual(linesOf(w).length, 1, 'pass 1 wrote it; the refused passes none');
});

test('an entry keeps the entry table\'s key order however its keys came, without an empty notCounted or an invented title', () => {
  const keysOf = (e) => Object.keys(JSON.parse(loop.canonicalLine({ orderBy: 'grant', line: [e], waiting: [], setAside: [], larger: 0 })).line[0]);
  // given in a scrambled order: the written order is the table's
  assert.deepStrictEqual(keysOf({ taken: 'build', counted: [], notCounted: [], merge: false, title: 'x', grantedAt: null, priority: null, number: 1 }),
    ['number', 'title', 'priority', 'merge', 'grantedAt', 'counted', 'taken']);
  // no title given: none is written; an empty notCounted is not written
  assert.deepStrictEqual(keysOf({ taken: 'build', counted: [], notCounted: [], merge: false, grantedAt: null, priority: null, number: 1 }),
    ['number', 'priority', 'merge', 'grantedAt', 'counted', 'taken']);
});

// ---- the stand-ins measure (#6814) ----
const measureSeed = (w) => {
  const T = Date.parse('2026-12-01T10:00:00.000Z');
  const put = (minutes, event) => eventsModule.appendEvent({ dir: w.dir, event: { repo: W.SLUG, ...event }, now: () => new Date(T + minutes * 60000), account: 'a1' });
  put(0, { item: null, kind: 'decided', station: 'accept', decision: 'set', setting: 'clean-accepts', value: 'on rule 1', by: 'maintainer', settingsIssue: 1, settingsComment: 2 });
  for (let k = 1; k <= 10; k++) {
    const lm = 10 + 10 * k;
    put(lm - 5, { item: 100 + k, kind: 'planned', process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop' });
    put(lm, { item: 100 + k, kind: 'finished', station: 'merge', step: 'land', try: 1, outcome: 'passed' });
    put(lm + 2, { item: 100 + k, kind: 'decided', station: 'accept', decision: 'accept', by: 'clean-accepts', rule: 1, count: k, comment: 900 + k, text: 'Accepted for you' });
  }
};

test('AC17.1 (engine run): a switched-on repository gets one measured line from one cycle of the loop', async (t) => {
  const w = loopWorld(t, { granted: false });
  measureSeed(w);
  const c = loopCli(w, { onSleep: () => 'stop' });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  const got = w.events().filter((e) => e.kind === 'measured');
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].reading, 10);
  assert.strictEqual(got[0].repo, W.SLUG);
});

test('Reading B (engine run): a throwing measure stops nothing', async (t) => {
  const w = loopWorld(t, { granted: false });
  measureSeed(w);
  let reads = 0;
  const c = loopCli(w, { measuredEventsOf: () => { reads += 1; throw new TypeError('boom'); }, onSleep: (_c, n) => { if (n > 1) return 'stop'; w.tick(11 * 60000); return null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(c.state.slept.length, 2);
  assert.strictEqual(reads, 2, 'read at both cycles, the same line printed once');
  assert.strictEqual(c.out.filter((l) => l === 'the stand-ins measure could not be worked out: boom\n').length, 1, textOf(c.out));
  assert.strictEqual(w.events().filter((e) => e.kind === 'measured').length, 0);
});

test('engine run: a measure fault, a clean pass, then the same fault again prints the fault line twice', async (t) => {
  const w = loopWorld(t, { granted: false });
  measureSeed(w);
  let reads = 0;
  const c = loopCli(w, {
    measuredEventsOf: () => { reads += 1; if (reads === 2) return []; throw new TypeError('boomC'); },
    onSleep: (_c, n) => { if (n > 3) return 'stop'; w.tick(11 * 60000); return null; },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(reads >= 3, 'three passes read');
  assert.strictEqual(c.out.filter((l) => l === 'the stand-ins measure could not be worked out: boomC\n').length, 2, textOf(c.out));
});

test('engine run: both reads failing on every pass print each fault line once, and runLoop hands deps.countedEventsOf through', async (t) => {
  const w = loopWorld(t, { granted: false });
  measureSeed(w);
  let counted = 0;
  const c = loopCli(w, {
    measuredEventsOf: () => { throw new TypeError('boomA'); },
    countedEventsOf: () => { counted += 1; throw new TypeError('boomB'); },
    onSleep: (_c, n) => { if (n > 2) return 'stop'; w.tick(11 * 60000); return null; },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(counted >= 3, 'the handed-in counted read ran at every pass');
  assert.strictEqual(c.out.filter((l) => l === 'the stand-ins measure could not be worked out: boomA\n').length, 1, textOf(c.out));
  assert.strictEqual(c.out.filter((l) => l === 'the count from your mark could not be worked out: boomB\n').length, 1, textOf(c.out));
});

// ---- A failing base (#7000): the loop admits nothing there, tests main again when it is due, and prints the block once ----

const baseState = require(path.join(LIB, 'engine', 'base-state'));
const check = require(path.join(LIB, 'engine', 'check'));
const { trunkCommit, failedOut } = require('./run-item-harness');
const FAIL_TESTS = ['not ok 1 - x'];
// the failing state as the Test step starts it: main's head as it is now, tried just now
const failBase = (w, repo = W.SLUG) => baseState.recordFailing(w.dir, repo, {
  base: w.remoteBranch('trunk'), mainHead: w.remoteBranch('trunk'), mainTestedAt: new Date(w.now).toISOString(), triedAt: new Date(w.now).toISOString(),
  failure: 'tests', tests: FAIL_TESTS, changed: 'cannot-tell', lastPassed: null, machineThen: null, machineNow: null, lastPassedRun: null, rejudge: false,
});
const blockLines = (c) => c.out.filter((l) => l.startsWith('setup · ') && l.includes('fails 1 tests on this machine'));
const stopAfter = (n) => (_c, k) => (k >= n ? 'stop' : null);

test('AC5.3: a cycle over a failing repository admits no item and launches nothing', async (t) => {
  const w = loopWorld(t);
  failBase(w);
  w.queue.push(edit());
  const c = loopCli(w, { onSleep: stopAfter(2) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(planned(w), []);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(w.baseRuns.length, 0, 'main is not tested again: its head did not move and the hour has not passed');
  assert.ok(c.state.slept.length >= 2, 'at least two cycles');
});

test('AC7.4: the loop runs the base once after a merge to main and once after an hour, and not between', async (t) => {
  const w = loopWorld(t);
  failBase(w);
  w.baseQueue.push(failedOut('not ok 1 - x\n'), failedOut('not ok 1 - x\n'));
  const runs = [];
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      runs.push(w.baseRuns.length);
      if (n === 1) trunkCommit(w); // a merge to main
      if (n === 3) w.tick(61 * 60000); // an hour
      return n >= 5 ? 'stop' : null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  // the count seen at each sleep: before the merge, after it (once, and still once on the next cycle), after the hour (once more, and still)
  assert.deepStrictEqual(runs, [0, 1, 1, 2, 2], textOf(c.out));
});

test('AC8.2: once a base passes, the next cycle takes the item the repository was held back from', async (t) => {
  const w = loopWorld(t);
  failBase(w);
  w.queue.push(edit());
  let seenWait = null;
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      if (n === 1) { assert.deepStrictEqual(planned(w), []); seenWait = w.events().filter((e) => e.kind === 'waiting' && e.cause === 'base-failed').length; trunkCommit(w); } // base queue empty: the run passes
      return n >= 3 ? 'stop' : null;
    },
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(seenWait, 1, 'one waiting event while it fails');
  assert.strictEqual(baseState.failingOf(w.dir, W.SLUG), null);
  assert.deepStrictEqual(planned(w).map((e) => e.item), [7], textOf(c.out));
  assert.ok(w.events().some((e) => e.kind === 'cleared' && e.cause === 'base-failed'), 'the wait ended with the cleared event');
});

test('AC8.2: a held item carrying baseRed is brought up to main by the next cycle after the base passes', async (t) => {
  const w = loopWorld(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  const first = W.cliDeps(w);
  await engineCli.run(['once', '#7'], first.deps);
  assert.ok(w.cp().baseRed, textOf(first.out));
  assert.ok(baseState.failingOf(w.dir, W.SLUG), 'the repository state fails');
  const trunk = trunkCommit(w, 't.txt', 'from main\n');
  const c = loopCli(w, { onSleep: stopAfter(2) }); // base queue empty: the run on the new head passes
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(baseState.failingOf(w.dir, W.SLUG), null);
  const cp = w.cp();
  assert.deepStrictEqual([cp.baseRed, cp.base], [null, trunk], textOf(c.out));
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${cp.commit}^2`), trunk, 'main was merged into the item');
});

test('AC8.2: an item that waited on the failing base is not cooled down: the cycle after the base passes brings it up to main, in one process', async (t) => {
  const w = loopWorld(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  const first = W.cliDeps(w);
  await engineCli.run(['once', '#7'], first.deps);
  assert.ok(w.cp().baseRed, textOf(first.out));
  trunkCommit(w, 't.txt', 'from main\n');
  let head = null;
  const c = loopCli(w, {
    onSleep: (_c, n) => {
      if (n === 1) { assert.ok(w.cp().baseRed, 'the first cycle only waited'); head = trunkCommit(w, 'u.txt', 'again\n'); } // main moves: the next cycle tests it (base queue empty: it passes)
      return n >= 4 ? 'stop' : null;
    },
  });
  w.baseQueue.push(failedOut('not ok 1 - x\n')); // the cycle that sees the first new head: still red
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(baseState.failingOf(w.dir, W.SLUG), null);
  const cp = w.cp();
  assert.deepStrictEqual([cp.baseRed, cp.base], [null, head], textOf(c.out));
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${cp.commit}^2`), head, 'main was merged into the item');
});

test('an idle cycle over a failing repository reads no card; the cycle that tests main reads it once', async (t) => {
  const w = loopWorld(t);
  failBase(w);
  const real = check.readCard;
  let reads = 0;
  check.readCard = (o) => { reads += 1; return real(o); };
  t.after(() => { check.readCard = real; });
  const c = loopCli(w, { onSleep: (_c, n) => { if (n === 2) trunkCommit(w); return n >= 3 ? 'stop' : null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(reads, 1, textOf(c.out));
  assert.strictEqual(w.baseRuns.length, 1);
});

test('a failing repository whose card does not read is said once and its retry skipped; a GithubError or NoCredentialError from the read is said once and the loop goes on', async (t) => {
  // a card that is gone from main: the refusal is said once across cycles and no base run starts
  const w = loopWorld(t);
  failBase(w);
  const stood = JSON.stringify(baseState.failingOf(w.dir, W.SLUG));
  trunkCommit(w);
  w.files.delete('.claude-tweaks/project-card.yml');
  const c = loopCli(w, { onSleep: stopAfter(3) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  const refusals = c.out.filter((l) => l.includes('there is no project card') && l.includes('the failing base is not tested again until it reads'));
  assert.strictEqual(refusals.length, 1, textOf(c.out));
  assert.strictEqual(w.baseRuns.length, 0);
  assert.strictEqual(JSON.stringify(baseState.failingOf(w.dir, W.SLUG)), stood, 'the failing state is untouched: no try was made');
  assert.ok(!c.out.some((l) => l.includes('could not be run on this machine')), textOf(c.out));

  // a read that throws a GithubError or a NoCredentialError: said once, no run, the loop goes on to the next cycle
  const real = check.readCard;
  t.after(() => { check.readCard = real; });
  for (const make of [() => new GithubError('read the card', 'HTTP 502'), () => Object.assign(new Error('the token was refused'), { name: 'NoCredentialError' })]) {
    const v = loopWorld(t);
    failBase(v);
    trunkCommit(v);
    check.readCard = (o) => { throw make(); };
    const vc = loopCli(v, { onSleep: stopAfter(3) });
    assert.strictEqual(await engineCli.run(['run'], vc.deps), 130, textOf(vc.out));
    assert.strictEqual(vc.out.filter((l) => l.includes('the project card could not be read') && l.includes('the failing base is not tested again this cycle')).length, 1, textOf(vc.out));
    assert.strictEqual(v.baseRuns.length, 0);
    assert.ok(vc.state.slept.length >= 3, 'the loop went on past the fault');
  }
});

// ---- The tests on the fix pull request (#7002): after the base retries, once per head ----
const failWithIssue = (w, repo = W.SLUG) => { failBase(w, repo); baseState.recordIssue(w.dir, repo, { issue: 8, filedTests: 'tests\nx', filedChanged: 'cannot-tell' }); };

test('a failing repository with an open issue and a closing pull request: the loop runs its tests after the base retry and comments once', async (t) => {
  const w = loopWorld(t);
  failWithIssue(w);
  const prHead = w.remoteBranch('trunk');
  trunkCommit(w); // main moves: the base is due this cycle
  w.closingPulls = { 8: [{ number: 45, headRefName: 'trunk', headSha: prHead, headRepo: W.SLUG }] };
  const heads = [];
  const seen = (out) => ({ ...failedOut(out), act: ({ opts }) => { heads.push(fs.readFileSync(path.join(opts.workingCopy, '.git', 'HEAD'), 'utf8').trim()); } });
  w.baseQueue.push(seen('not ok 1 - x\n'), seen('not ok 1 - x\n'));
  const c = loopCli(w, { onSleep: stopAfter(3) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(heads.length, 2, 'the base run, then the fix run, and no second fix run on later cycles: ' + textOf(c.out));
  assert.strictEqual(heads[0], w.remoteBranch('trunk'), 'the base run first, at main');
  assert.strictEqual(heads[1], prHead, 'the fix run second, at the pull request head');
  assert.deepStrictEqual(baseState.fixRunsOf(w.dir, W.SLUG, 8).map((r) => [r.pr, r.head, r.outcome]), [[45, prHead, 'failed']]);
  const posted = w.comments.filter((x) => String(x.body || x.text || JSON.stringify(x)).includes('engine-fix-run'));
  assert.strictEqual(posted.length, 1, JSON.stringify(w.comments));
});

test('a finished fix run not yet commented is commented after the base passes, once', async (t) => {
  const w = loopWorld(t);
  const head = w.remoteBranch('trunk');
  const row = { issue: 8, pr: 45, head, outcome: 'failed', notRun: [], at: new Date(w.now).toISOString(), failing: ['not ok 1 - x'], n: 1, k: 1, install: false, detail: '', commented: false };
  fs.writeFileSync(path.join(w.dir, baseState.BASES_FILE), JSON.stringify({ v: 1, repos: { [W.SLUG]: { lastPass: null, failing: null, fixRuns: { 8: [row] } } } }));
  w.closingPulls = { 8: [{ number: 45, headRefName: 'trunk', headSha: head, headRepo: W.SLUG }] };
  const c = loopCli(w, { onSleep: stopAfter(3) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  const posted = w.comments.filter((x) => JSON.stringify(x).includes('engine-fix-run'));
  assert.strictEqual(posted.length, 1, JSON.stringify(w.comments) + textOf(c.out));
  assert.strictEqual(baseState.fixRunsOf(w.dir, W.SLUG, 8)[0].commented, true);
});

test('a repository in skip gets no fix run', async (t) => {
  const w = loopWorld(t);
  failWithIssue(w);
  w.closingPulls = { 8: [{ number: 45, headRefName: 'trunk', headSha: w.remoteBranch('trunk'), headRepo: W.SLUG }] };
  const pullsModule = require(path.join(LIB, 'engine', 'pulls'));
  const real = pullsModule.closingPulls;
  let reads = 0;
  pullsModule.closingPulls = (...a) => { reads += 1; return real(...a); };
  t.after(() => { pullsModule.closingPulls = real; });
  let refuse = true; // the token gate leaves the repository out of the pass: it lands in skip
  const c = loopCli(w, { onSleep: stopAfter(2) });
  const make = c.deps.createGithub;
  c.deps.createGithub = (o) => {
    const g = make(o);
    return Object.assign(Object.create(g), { fileAtMain: (...a) => { if (refuse) throw new claimModule.NoCredentialError(null, { text: 'refused', refused: true }); return g.fileAtMain(...a); } });
  };
  assert.strictEqual(await loop.runLoop([], c.deps, stubEngine(() => {})), 130, textOf(c.out));
  assert.strictEqual(reads, 0, 'the pull requests were not read: ' + textOf(c.out));
  assert.strictEqual(w.baseRuns.length, 0);
  assert.deepStrictEqual(baseState.fixRunsOf(w.dir, W.SLUG, 8), []);
});

test('AC4.1: the block is printed once when the state starts, not every cycle', async (t) => {
  const w = loopWorld(t);
  failBase(w);
  const c = loopCli(w, { onSleep: stopAfter(3) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(c.state.slept.length >= 3);
  assert.strictEqual(blockLines(c).length, 1, textOf(c.out));
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting' && e.cause === 'base-failed').length, 1);
});

test('a repository holding a closePending has its issue close retried each cycle, failing or not', async (t) => {
  const w = loopWorld(t);
  fs.writeFileSync(path.join(w.dir, baseState.BASES_FILE), JSON.stringify({ v: 1, repos: { [W.SLUG]: { lastPass: null, failing: null, closePending: { issue: 8, base: 'a'.repeat(40), filedTests: 'tests\nx', filedChanged: 'main' } } } }));
  const real = baseState.retryPendingClose;
  const seen = [];
  baseState.retryPendingClose = async (ctx, o) => { seen.push([o.repo, typeof ctx.github, ctx.dir]); return 'pending'; };
  t.after(() => { baseState.retryPendingClose = real; });
  const c = loopCli(w, { onSleep: stopAfter(2) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(seen.length >= 2, 'once a cycle');
  assert.deepStrictEqual(seen[0], [W.SLUG, 'object', w.dir]);
});

test('Review Focus 4: a repository taken off repositories.json loses its bases/ folder, and one on it keeps its own', async (t) => {
  const w = loopWorld(t);
  const gone = path.join(w.dir, 'bases', 'acme-gone');
  const kept = path.join(baseState.baseDirOf(w.dir, W.SLUG));
  fs.mkdirSync(gone, { recursive: true });
  fs.mkdirSync(kept, { recursive: true });
  const c = loopCli(w, { onSleep: stopAfter(1) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(!fs.existsSync(gone));
  assert.ok(fs.existsSync(kept));
});

test('a failing repository the take gate refuses is still retried; no repository is retried while the engine is paused', async (t) => {
  const w = loopWorld(t);
  w.permissions['engine-bot'] = 'admin'; // the fixed token's own login is an admin there: the loop takes nothing
  failBase(w);
  trunkCommit(w);
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  const c = loopCli(w, { onSleep: stopAfter(1) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(w.baseRuns.length, 1, textOf(c.out));
  assert.deepStrictEqual(planned(w), []);

  const p = loopWorld(t);
  failBase(p);
  trunkCommit(p);
  const pc = W.cliDeps(p);
  assert.strictEqual(await engineCli.run(['pause'], pc.deps), 0, textOf(pc.out));
  const pl = loopCli(p, { onSleep: stopAfter(2) });
  assert.strictEqual(await engineCli.run(['run'], pl.deps), 130, textOf(pl.out));
  assert.strictEqual(p.baseRuns.length, 0, 'nothing is retried while paused');
});

test('a signal during the base retry returns its code and releases the lock', async (t) => {
  const w = loopWorld(t);
  failBase(w);
  trunkCommit(w);
  let c = null;
  w.baseQueue.push({ act: () => c.state.handler('SIGTERM'), hang: true });
  c = loopCli(w);
  assert.strictEqual(await engineCli.run(['run'], c.deps), 143, textOf(c.out));
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released');
  assert.strictEqual(c.state.slept.length, 0);
  assert.ok(baseState.failingOf(w.dir, W.SLUG), 'the failing state stands');
});

// ---- the hourly order look (#7027) ----
const POLICY_WIDER = 'engine-takes-small: on\nengine-takes-wider: on\n';
const orderWorld = (t, { policy = true } = {}) => {
  const w = loopWorld(t, { granted: false });
  w.issues.set(7000, W.goodIssue({ number: 7000, title: 'The order', labels: [], subIssues: 1 }));
  w.issues.set(7001, W.goodIssue({ number: 7001, title: 'Part', labels: [], parent: 7000, state: 'CLOSED', closingPulls: [{ number: 60, merged: true, baseRefName: 'trunk', repository: { nameWithOwner: W.SLUG } }] }));
  if (policy) w.files.set('.claude-tweaks/policy.yml', { text: POLICY_WIDER, sha7: 'bbbbbbb' });
  return w;
};
test('#7027: the loop looks at each repository\'s orders once an hour', async (t) => {
  const w = loopWorld(t, { granted: false });
  const looks = [];
  const c = loopCli(w, { lookOrders: ({ slug }) => { looks.push([slug, w.now]); return { looked: 0 }; }, onSleep: (_c, n) => { w.tick(30 * 60 * 1000); return n > 2 ? 'stop' : null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(looks, [[W.SLUG, W.START], [W.SLUG, W.START + 60 * 60 * 1000]]);
});
const askedParents = (w) => w.calls.some((c) => (c.args || []).join(' ').includes('subIssues(first:100'));
test('#7027 AC9.1: in the loop, with the setting line absent, no call is made for parents', async (t) => {
  const w = orderWorld(t, { policy: false });
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(w.issues.get(7000).state, 'OPEN');
  assert.ok(!(w.comments || []).some((x) => x.number === 7000));
  assert.ok(!askedParents(w), 'no call reads the parts of an order');
});
test('#7027: in the loop, with the setting line on, an order the session lane merged is closed with one comment', async (t) => {
  const w = orderWorld(t);
  const c = loopCli(w, { onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(askedParents(w), 'with the setting on, the parts of the order are read');
  assert.strictEqual(w.issues.get(7000).state, 'CLOSED');
  const mine = w.comments.filter((x) => x.number === 7000);
  assert.strictEqual(mine.length, 1);
  assert.strictEqual(mine[0].body, 'Every part of this order is merged: #7001 (pull request #60). The engine closes this issue. Reopen it if the order is not finished.\n<!-- engine-order-closed ' + W.SLUG + '#7000 -->');
  assert.strictEqual(c.out.filter((l) => l.includes(W.SLUG + ': order #7000 is closed: every part is merged')).length, 1, textOf(c.out));
  const rows = JSON.parse(fs.readFileSync(path.join(w.dir, 'closed-orders.json'), 'utf8')).orders;
  assert.deepStrictEqual(rows.map((r) => [r.repo, r.number, r.parts]), [[W.SLUG, 7000, 1]]);
});
test('#7027: a failed order look prints one line and the loop goes on', async (t) => {
  const w = loopWorld(t, { granted: false });
  let n = 0;
  const c = loopCli(w, { lookOrders: () => { n++; throw new claimModule.GithubError('open issues of acme/widgets', 'boom'); }, onSleep: (_c, k) => (k > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(n, 1, 'a failed look waits the hour too');
  const said = c.out.filter((l) => l.includes('the orders could not be read'));
  assert.strictEqual(said.length, 1, textOf(c.out));
  assert.ok(said[0].includes('boom') && said[0].includes('looked at again in an hour'));
});

test('#7030: the loop runs the setting pull request pass once per cycle per repository, with the same memo each cycle', async (t) => {
  const w = loopWorld(t, { granted: false });
  const calls = [];
  const c = loopCli(w, { settingPrPass: (a) => { calls.push(a); }, onSleep: (_c, n) => (n > 2 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(calls.length >= 2, 'one call per cycle');
  assert.ok(calls.every((a) => a.slug === W.SLUG));
  assert.ok(calls[0].memo instanceof Map);
  assert.ok(calls.every((a) => a.memo === calls[0].memo), 'one memo for every cycle');
});
test('#7030: the setting pull request pass is not called for a repository with a card note', async (t) => {
  const w = loopWorld(t, { granted: false });
  w.files.set(CARD_PATH, { text: CARD_OFF, sha7: '3fa9c02' });
  let n = 0;
  const c = loopCli(w, { settingPrPass: () => { n++; }, onSleep: (_c, k) => (k > 1 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.strictEqual(n, 0, textOf(c.out));
});
test('#7030: a failed setting pull request pass prints one line and the loop goes on', async (t) => {
  const w = loopWorld(t, { granted: false });
  let n = 0;
  const c = loopCli(w, { settingPrPass: () => { n++; throw new claimModule.GithubError('open pull requests of acme/widgets', 'boom'); }, onSleep: (_c, k) => (k > 2 ? 'stop' : null) });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.ok(n >= 2, 'tried again next cycle');
  const said = c.out.filter((l) => l.includes('the settings pull requests could not be read'));
  assert.ok(said.length >= 1, textOf(c.out));
  assert.ok(said[0].includes('boom') && said[0].includes('tried again next cycle'));
});
test('#7030: a NoCredentialError from the setting pull request pass goes to the token gate: its wait is written and the repository is left out of the pass', async (t) => {
  const w = loopWorld(t, { granted: false });
  const calls = [];
  const c = loopCli(w, {
    settingPrPass: ({ slug }) => { calls.push(slug); throw Object.assign(new Error(`the GitHub token for ${W.SLUG} was refused`), { name: 'NoCredentialError', refused: true }); },
    onSleep: (_c, n) => (n > 1 ? 'stop' : null),
  });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(calls, [W.SLUG], 'asked once: the token gate left the repository out of every later pass');
  assert.strictEqual(credentialWaits(w, W.SLUG).length, 1, textOf(c.out));
  assert.ok(!c.out.some((l) => l.includes('the settings pull requests could not be read')), textOf(c.out));
});
test('#7030: an error that is no GithubError and no NoCredentialError is not swallowed by the setting pull request pass catch', async (t) => {
  const w = loopWorld(t, { granted: false });
  const c = loopCli(w, { settingPrPass: () => { throw new TypeError('a bug'); }, onSleep: (_c, n) => (n > 1 ? 'stop' : null) });
  let result = null;
  let thrown = null;
  try { result = await engineCli.run(['run'], c.deps); } catch (err) { thrown = err; }
  assert.ok(thrown ? /a bug/.test(thrown.message) : (result !== 130 && c.out.some((l) => l.includes('a bug'))), `not swallowed: ${result} ${textOf(c.out)}`);
  assert.ok(!c.out.some((l) => l.includes('the settings pull requests could not be read')), textOf(c.out));
});
