'use strict';
// `engine status` (#6388, Task 6): the machine's items, its quiet floor and its claims. The state it reads comes from the
// engine's real writers over the world of engine-world.js: `engine once` runs (checkpoints, events, waits), `engine pause`,
// `selfPause` and `claim.claimIssue`. An answer that waits is an `/answer` comment on the fake GitHub's issue.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const { cut } = require('./cut-text');
const ROOT = path.join(__dirname, '..', '..', '..');
const BIN = path.join(ROOT, 'plugin', 'bin');
const LIB = path.join(BIN, 'lib');
const engine = require(path.join(BIN, 'engine.js'));
const status = require(path.join(LIB, 'engine', 'status'));
const issuesModule = require(path.join(LIB, 'engine', 'issues'));
const { resolveValue } = require(path.join(LIB, 'policy-schema'));
const claim = require(path.join(LIB, 'engine', 'claim'));
const lock = require(path.join(LIB, 'engine', 'lock'));
const pause = require(path.join(LIB, 'engine', 'pause'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const admitModule = require(path.join(LIB, 'engine', 'admit'));
const orderClose = require(path.join(LIB, 'engine', 'order-close'));
const { world, cliDeps: cli, cardText, goodIssue, SLUG, HOST, MACHINE, SKILL_DOC } = require('./engine-world');

const VERSION = JSON.parse(readText(path.join(ROOT, 'plugin', '.claude-plugin', 'plugin.json'))).version;
const CARD = '.claude-tweaks/project-card.yml';
const edit = (card = cardText('done')) => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'), card });
const gap = () => edit(cardText('gap', { open: 'Which API?', reading: 'docs/api.md' }));
const now = (w) => () => new Date(w.now);

// The world's GitHub with `api` wrapped: the open-issue list is answered from w.issues, a repos/ call goes on to the world's,
// anything else is a wrong endpoint and throws. Every call is recorded; the assertions run after.
function fake(w) {
  const calls = [];
  const github = {
    ...w.github,
    api: (args, call) => {
      calls.push(args);
      if (args[0] === 'graphql') {
        if (args.includes('--paginate') || args.includes('--slurp')) throw new Error(`unexpected ${args.join(' ')}`); // the list pages by hand
        const query = args.find((a) => a.startsWith('query=')).slice('query='.length);
        const m = /labels:(\[[^\]]*\])/.exec(query);
        const want = m ? JSON.parse(m[1]) : [];
        const nodes = [...w.issues.values()].filter((i) => i.state === 'OPEN' && want.every((l) => i.labels.includes(l))).map((i) => ({
          number: i.number, title: i.title, labels: { nodes: i.labels.map((name) => ({ name })) }, parent: i.parent === null ? null : { number: i.parent }, subIssues: { totalCount: i.subIssues },
        }));
        return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }), failure: null, status: null };
      }
      // a repos/ call goes to the client of the repository it names, as the engine's router sends it
      if (args.some((a) => typeof a === 'string' && a.startsWith('repos/'))) return w.github.for(claim.repoOfArgs(args)).api(args, call);
      if (args[0] === 'user') return w.github.api(args, call);
      throw new Error(`unexpected ${args.join(' ')}`);
    },
  };
  return { github, calls };
}

function ask(w, extra = {}) {
  const g = extra.github || fake(w).github;
  return status.statusLines({
    dir: w.dir, github: g, now: now(w), env: { HOME: w.home }, bootId: 'boot-A', alive: (pid) => w.alivePids.has(pid), machine: MACHINE, proc: shapes.loadProcess(), ...extra, github: g,
  });
}

// The lines split at the blank line: the header, the quiet floor, then the sections.
function parts(result) {
  const i = result.lines.indexOf('');
  return { header: result.lines[0], floor: result.lines.slice(1, i), sections: result.lines.slice(i + 1) };
}

// A live engine and a fresh allowance file with room: the rest of the floor is quiet.
function quiet(w) {
  assert.ok(lock.acquire({ dir: w.dir, pid: 777, bootId: 'boot-A', alive: () => false, now: now(w), accounts: { picked: false } }).held);
  w.alivePids.add(777);
  w.allowance();
}

const HEADER = `engine ${VERSION} · running since 10:00 · account primary · room above your reserve: 40 weekly points, 30 five-hour points`;
const quietFloor = (w) => { quiet(w); return parts(ask(w)); };

async function holdItems(w, numbers) {
  for (const n of numbers) { if (!w.issues.has(n)) w.issues.set(n, goodIssue({ number: n, title: `Thing ${n}` })); w.queue.push(gap()); }
  await engine.run(['once', ...numbers.map((n) => `#${n}`)], cli(w).deps);
}

function killMidBuild(w, number) {
  return new Promise((resolve) => {
    w.queue.push({ ...edit(cardText('partial')), hang: true, onHang: () => resolve() });
    engine.run(['once', `#${number}`], cli(w).deps); // never settles
  });
}

function snapshot(root) {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { out[`${path.relative(root, p)}${path.sep}`] = null; walk(p); } else out[path.relative(root, p)] = fs.readFileSync(p, 'utf8'); } };
  walk(root);
  return out;
}

test('the snapshot of a folder shows an empty directory made in it', (t) => {
  const w = world(t);
  const before = snapshot(w.dir);
  fs.mkdirSync(path.join(w.dir, 'empty-dir'));
  assert.notDeepStrictEqual(snapshot(w.dir), before);
});

// ---- the quiet floor: one line, one state ----

test('AC1.1: a convention document over its limit gives its setup line', (t) => {
  const w = world(t);
  w.files.set(SKILL_DOC, { text: 'x'.repeat(19400), sha7: 'aaaaaaa' });
  paths_add(w);
  const { header, floor } = quietFloor(w);
  assert.strictEqual(header, HEADER);
  assert.deepStrictEqual(floor, ['setup: docs/workers/skill-text.md is 19,400 characters; a convention document must fit 16,000']);
});

function paths_add(w) { require(path.join(LIB, 'engine', 'paths')).addRepository(w.dir, SLUG); }

test('AC1.1: a convention document is counted on its LF text: a CRLF checkout of 15,800 characters fits', (t) => {
  const w = world(t);
  const lf = `${'x'.repeat(19)}\n`.repeat(790);
  w.files.set(SKILL_DOC, { text: lf.replace(/\n/g, '\r\n'), sha7: 'aaaaaaa' });
  paths_add(w);
  assert.ok(lf.replace(/\n/g, '\r\n').length > 16000 && lf.length < 16000);
  assert.deepStrictEqual(quietFloor(w).floor, ['setup: complete']);
});

test('AC1.1: an open setup wait gives its setup line', async (t) => {
  const w = world(t);
  w.files.get(CARD).text = 'card: 1\n   broken';
  w.queue.push(edit());
  await engine.run(['once', '#7'], cli(w).deps);
  const wait = Object.values(JSON.parse(readText(path.join(w.dir, 'waiting.json')))).find((r) => r.event.reason === 'setup');
  assert.ok(wait, 'a real setup wait was written');
  const { floor } = quietFloor(w);
  assert.deepStrictEqual(floor, [`setup: ${wait.event.text}`]);
});

const LOGIN_WAIT_TEXT = 'a worker could not log in on account personal; the engine waits on that account';
// a wait the loop counts holds an item folder with a checkpoint (loginWaitOf); `login` false is a setup wait of another kind
function setupWait(w, { repo = SLUG, item = 7, login = 'personal', checkpointToo = true, text = LOGIN_WAIT_TEXT } = {}) {
  if (checkpointToo) {
    const dir = checkpoint.itemDir(w.dir, repo.split('/')[1], item);
    fs.mkdirSync(dir, { recursive: true });
    checkpoint.writeCheckpoint(dir, { ...JSON.parse(readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: `${repo}#${item}`, held: null }, now(w)());
  }
  require(path.join(LIB, 'engine', 'events')).startWait({
    dir: w.dir, scope: `setup:${repo}#${item}`, now: now(w), account: 'engine-bot',
    event: { kind: 'waiting', repo, item, reason: 'setup', text }, ...(login ? { record: { login } } : {}),
  });
}
const NOT_ADMITTING = 'not admitting new items: a worker could not log in on account personal (acme/widgets#7)';

test('an open login wait says the loop admits no new item, naming the account and the item (#6668)', (t) => {
  const w = world(t);
  paths_add(w);
  setupWait(w);
  const { floor } = quietFloor(w);
  assert.deepStrictEqual(floor, [`setup: ${LOGIN_WAIT_TEXT}`, NOT_ADMITTING]);
});

test('a setup wait with no login record says nothing of admission', (t) => {
  const w = world(t);
  paths_add(w);
  setupWait(w, { login: null, text: 'some other setup fault' });
  assert.deepStrictEqual(quietFloor(w).floor, ['setup: some other setup fault']);
});

test('a login wait the loop would ignore is not said (off repositories.json, no token); a switched-off card does not hide it', (t) => {
  // not on repositories.json: the loop leaves it out of the pass
  const off = world(t);
  setupWait(off);
  assert.deepStrictEqual(quietFloor(off).floor, [`setup: ${LOGIN_WAIT_TEXT}`], 'not on repositories.json');
  // card engine: off drops only new candidates; a held item there is still handed a turn, so the loop still counts the wait
  const card = world(t);
  card.files.get(CARD).text = card.files.get(CARD).text.replace('engine: on', 'engine: off');
  paths_add(card);
  setupWait(card);
  assert.deepStrictEqual(quietFloor(card).floor, [`setup: ${LOGIN_WAIT_TEXT}`, 'switched off in acme/widgets: nothing new is taken', NOT_ADMITTING], 'switched off: the loop counts the wait, so it is said');
  // no token for the repository (the hub path): nothing is read there
  const bare = world(t);
  paths_add(bare);
  setupWait(bare);
  quiet(bare);
  const r = parts(ask(bare, { identity: { github: [], setup: [], noToken: new Set([SLUG]), code: 0 } }));
  assert.deepStrictEqual(r.floor, [`setup: ${LOGIN_WAIT_TEXT}`], 'no token');
});

test('a login wait whose item folder holds no checkpoint is not said (the loop counts none)', (t) => {
  const w = world(t);
  paths_add(w);
  setupWait(w, { checkpointToo: false });
  assert.deepStrictEqual(quietFloor(w).floor, [`setup: ${LOGIN_WAIT_TEXT}`]);
});

test('switched off: a card with engine: off gives its line', (t) => {
  const w = world(t);
  w.files.get(CARD).text = w.files.get(CARD).text.replace('engine: on', 'engine: off');
  paths_add(w);
  assert.deepStrictEqual(quietFloor(w).floor, ['switched off in acme/widgets: nothing new is taken']);
});

test('switched off: a CRLF card reads the same as an LF one', (t) => {
  const w = world(t);
  const lf = w.files.get(CARD).text.replace('engine: on', 'engine: off');
  w.files.get(CARD).text = lf.replace(/\n/g, '\r\n');
  paths_add(w);
  assert.deepStrictEqual(quietFloor(w).floor, ['switched off in acme/widgets: nothing new is taken']);
});

test('AC1.1: paused by you gives its line', async (t) => {
  const w = world(t);
  quiet(w);
  assert.strictEqual(await engine.run(['pause'], cli(w).deps), 0);
  assert.deepStrictEqual(parts(ask(w)).floor, ['paused by you since 10:00 · `engine resume` to go on']);
});

test('AC1.1: paused by the engine gives its two lines', (t) => {
  const w = world(t);
  quiet(w);
  const outputs = path.join(w.home, 'outputs');
  pause.selfPause({ dir: w.dir, fault: { reason: 'silences', item: 'acme/widgets#7', step: 'build · implement', outputs, text: 'two silences', host: 'github.test' }, github: w.github, now: now(w), account: 'primary' });
  assert.deepStrictEqual(parts(ask(w)).floor, [
    'paused by the engine since 10:00 · two silences in a row on build · implement (#7)',
    `    the two workers' output: ${path.join('~', 'outputs')}${path.sep} · mend the setup, then \`engine resume\``,
  ]);
});

test('AC1.1: a damaged pause.json says it does not parse', (t) => {
  const w = world(t);
  quiet(w);
  fs.writeFileSync(path.join(w.dir, 'pause.json'), '{ not json');
  assert.deepStrictEqual(parts(ask(w)).floor, ['paused: pause.json in the engine\'s folder does not parse; `engine resume` removes it']);
});

test('AC1.1: an allowance file eleven minutes old gives its line', (t) => {
  const w = world(t);
  quiet(w);
  w.allowance({ readAt: new Date(w.now - 11 * 60000).toISOString() });
  const r = parts(ask(w));
  assert.deepStrictEqual(r.floor, ['starting no worker: the allowance file is 11 minutes old']);
  assert.strictEqual(r.header, `engine ${VERSION} · running since 10:00 · account primary · room above your reserve: unknown`);
});

test('AC1.1: an allowance file with no room gives its line, and the header still says the room', (t) => {
  const w = world(t);
  quiet(w);
  w.allowance({ weeklyLeft: 4.5 });
  const r = parts(ask(w));
  assert.deepStrictEqual(r.floor, ['starting no worker: 4.5 weekly points are left and the reserve is 10']);
  assert.strictEqual(r.header, `engine ${VERSION} · running since 10:00 · account primary · room above your reserve: -5.5 weekly points, 30 five-hour points`);
});

test('AC1.1: five questions waiting in a repository gives its line', async (t) => {
  const w = world(t);
  await holdItems(w, [7, 8, 9, 10, 11]);
  assert.strictEqual(fs.readdirSync(path.join(w.dir, 'items')).filter((n) => JSON.parse(readText(path.join(w.dir, 'items', n, 'checkpoint.json'))).held).length, 5);
  assert.deepStrictEqual(quietFloor(w).floor, ['not admitting in acme/widgets: 5 questions wait for you']);
});

test('AC1.1: a pending question that is not held counts, as admit counts it: status and admit say the same number', async (t) => {
  const w = world(t);
  await holdItems(w, [7, 8, 9, 10, 11]);
  // #11 as a change answer's trip back leaves it before its decided event (answers.js finishDecided): no hold, the question kept
  const item = path.join(w.dir, 'items', 'widgets-11');
  const cp11 = checkpoint.readCheckpoint(item);
  assert.ok(cp11.held && cp11.question, 'a real hold with its question');
  checkpoint.writeCheckpoint(item, { ...cp11, held: null }, now(w));
  assert.deepStrictEqual(quietFloor(w).floor, ['not admitting in acme/widgets: 5 questions wait for you']);
  w.issues.set(12, goodIssue({ number: 12, title: 'Thing 12' }));
  const r = admitModule.admit({ github: w.github, slug: SLUG, number: 12, host: MACHINE, machine: lock.machineId(w.dir), dir: w.dir, process: shapes.loadProcess(), account: { name: 'primary', source: 'default' }, now: now(w), policy: {}, named: true });
  assert.deepStrictEqual([r.waiting, r.text], ['questions', '5 questions wait for you in acme/widgets']);
});

test('AC1.1: four questions waiting gives no line', async (t) => {
  const w = world(t);
  await holdItems(w, [7, 8, 9, 10]);
  assert.deepStrictEqual(quietFloor(w).floor, ['setup: complete']);
});

test('AC1.1: no engine running gives its line, without a silent-since time', (t) => {
  const w = world(t);
  w.allowance();
  const r = parts(ask(w));
  assert.deepStrictEqual(r.floor, ['no engine is running on this machine']);
  assert.ok(r.header.includes('not running'), r.header);
});

test('a quiet floor with nothing to say prints setup: complete', (t) => {
  const w = world(t);
  const r = quietFloor(w);
  assert.deepStrictEqual(r.floor, ['setup: complete']);
  assert.strictEqual(r.header, HEADER);
  assert.deepStrictEqual(r.sections, ['working', '  (none)', '', 'waiting for tokens', '  (none)', '', 'waiting for you · answer in a comment on the issue, as its first line', '  (none)', '', 'claimed by the engine, with no checkpoint on this machine', '  (none)']);
});

// ---- answers ----

// An `/answer` comment on issue #number, after the engine's question, by `login` (the world's `boss` is an admin).
const answer = (w, number, body, login = 'boss') => w.comments.push({ number, id: ++w.commentIds, login, type: 'User', body });

// #7 held at Merge's facts step by the engine's own hold (no merge grant), so its question offers merge; `visitor` may write.
async function heldAtFacts(t) {
  const w = world(t, { granted: false });
  Object.assign(w.permissions, { boss: 'admin', visitor: 'write' });
  w.queue.push(edit());
  await engine.run(['once', '#7'], cli(w).deps);
  assert.strictEqual(w.cp().held.reason, 'no-merge-grant');
  assert.ok(w.cp().question.offers.includes('merge'));
  return w;
}
const pausedLine = (n) => `paused by you since 10:00${n === 1 ? ' · 1 answer waits' : n > 1 ? ` · ${n} answers wait` : ''} · \`engine resume\` to go on`;

test('AC3.1: a paused engine: engine status and the pause line say how many answers wait on the issue', async (t) => {
  const w = await heldAtFacts(t);
  quiet(w);
  assert.strictEqual(await engine.run(['pause'], cli(w).deps), 0);
  assert.deepStrictEqual(parts(ask(w)).floor, [pausedLine(0)]);
  answer(w, 7, '/answer merge', 'visitor'); // a word that does not count is not an answer that waits
  assert.deepStrictEqual(parts(ask(w)).floor, [pausedLine(0)]);
  answer(w, 7, '/answer merge');
  const r = ask(w);
  assert.deepStrictEqual(parts(r).floor, [pausedLine(1)]);
  assert.strictEqual(r.code, 0);
  const c = cli(w);
  assert.strictEqual(await engine.run(['once'], c.deps), 0);
  assert.deepStrictEqual(c.out, [`${pausedLine(1)}\n`], 'the pause line engine once prints says the same');
});

test('an answer read that fails is not counted: the floor names the item, the pause line too, and the code is 1', async (t) => {
  const w = await heldAtFacts(t);
  answer(w, 7, '/answer merge');
  w.allowance();
  // engine once touched the liveness file (#6393), so the floor says since when the engine was last heard from
  assert.deepStrictEqual(parts(ask(w)).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 0)} · 1 answer waits on #7 and is carried out when one next runs`]);
  w.commentReadsDown = true;
  const r = ask(w);
  const unread = 'answers on acme/widgets #7 could not be read (comments of acme/widgets#7: exited with 1 gh: Server Error (HTTP 502)); they are not counted';
  assert.deepStrictEqual(parts(r).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 0)}`, unread]);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(await engine.run(['pause'], cli(w).deps), 0);
  const c = cli(w);
  assert.strictEqual(await engine.run(['once'], c.deps), 0);
  assert.deepStrictEqual(c.out, [`${pausedLine(0)}\n`, `${unread}\n`]);
});

test('answers wait with no engine running: the line names them', async (t) => {
  const w = world(t);
  await holdItems(w, [7, 8]);
  for (const n of [7, 8]) answer(w, n, '/answer stop');
  w.allowance();
  assert.deepStrictEqual(parts(ask(w)).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 0)} · 2 answers wait on #7, #8 and are carried out when one next runs`]);
  fs.rmSync(path.join(w.dir, 'items', 'widgets-8'), { recursive: true });
  assert.deepStrictEqual(parts(ask(w)).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 0)} · 1 answer waits on #7 and is carried out when one next runs`]);
});

// ---- the sections ----

test('the working, waiting-for-tokens and waiting-for-you sections show each item at its step', async (t) => {
  const w = world(t);
  [8, 9].forEach((n) => w.issues.set(n, goodIssue({ number: n, title: `Thing ${n}` })));
  const orig = w.github.issue;
  w.github.issue = (slug, n) => { if (n === 9) w.allowance(); return orig(slug, n); }; // room comes back when #9 is read
  w.queue.push({ ...gap(), act: (o) => { gap().act(o); w.allowance({ weeklyLeft: 1 }); } }); // #7 is held, then the room goes
  const hung = new Promise((resolve) => { w.queue.push({ ...edit(cardText('partial')), hang: true, onHang: resolve }); });
  const c = cli(w);
  engine.run(['once', '#7', '#8', '#9'], c.deps); // never settles: #9's worker hangs
  await hung;
  w.alivePids.add(w.pid);
  const started = w.events().filter((e) => e.kind === 'started' && e.item === 9).pop();
  const hh = (iso) => iso.slice(11, 16);
  const r = parts(ask(w));
  assert.deepStrictEqual(r.sections, [
    'working',
    `  acme/widgets #9   build · implement   try 1   started ${hh(started.at)}, due by ${hh(started.due)}`,
    '',
    'waiting for tokens',
    '  acme/widgets #8   since 10:00',
    '',
    'waiting for you · answer in a comment on the issue, as its first line',
    '  acme/widgets #7   held at build   gap, since 10:00',
    '',
    'claimed by the engine, with no checkpoint on this machine',
    '  (none)',
    '', 'not with the engine · acme/widgets', "  the session lane's, by the door's reason   none",
    PULL_NONE, '', ...PULL_NONE_BLOCK,
    '', 'yours to do · none of these is a question', '  an edit left at Accept                     none',
  ]);
});

test('a checkpoint with the engine set and no worker is running the affected tests; an idle one shows its next step', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  w.alivePids.add(w.pid); // the engine that left the checkpoint runs
  const item = w.itemDir;
  const cp = w.cp();
  checkpoint.writeCheckpoint(item, { ...cp, worker: null }, now(w));
  assert.deepStrictEqual(parts(ask(w)).sections.slice(0, 2), ['working', '  acme/widgets #7   test · affected   running']);
  checkpoint.writeCheckpoint(item, { ...cp, worker: null, engine: null, last: { ...cp.last, station: 'build', step: 'implement', try: 0 } }, now(w));
  assert.deepStrictEqual(parts(ask(w)).sections.slice(0, 2), ['working', '  acme/widgets #7   build · implement   at its checkpoint']);
});

test('a medium item at Build shows build · task n of m; an unreadable plan shows build · task; a small item and whole-test are as before (#7023)', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  w.alivePids.add(w.pid);
  const cp = w.cp();
  const planFile = path.join(w.itemDir, 'plan.json');
  const task = (n) => ({ n, title: `Task ${n}`, files: [], doneWhen: [], tests: [], after: [], needs: [] });
  fs.writeFileSync(planFile, JSON.stringify({ v: 1, tasks: [1, 2, 3, 4, 5].map(task) }));
  const medium = (last, tasks) => ({ ...cp, worker: null, engine: null, route: 'medium', last, ...(tasks ? { tasks } : {}) });
  const line = () => parts(ask(w)).sections.slice(0, 2)[1];
  const at = (last, tasks) => { checkpoint.writeCheckpoint(w.itemDir, medium(last, tasks), now(w)); return line(); };
  const T = { current: 2, built: [1], trips: {}, itemTrips: 0, from: null };
  assert.strictEqual(at({ ...shapes.STEPS.TASK, try: 0 }, T), '  acme/widgets #7   build · task 2 of 5   at its checkpoint');
  assert.strictEqual(at({ ...shapes.STEPS.TASK, try: 1 }, T), '  acme/widgets #7   build · task 2 of 5   at its checkpoint', 'task-checks');
  assert.strictEqual(at({ ...shapes.STEPS.COMMIT, try: 0 }, T), '  acme/widgets #7   build · task 2 of 5   at its checkpoint', 'task-test');
  assert.strictEqual(at({ ...shapes.STEPS.TASK, try: 0 }, { ...T, current: null, built: [1, 2] }), '  acme/widgets #7   build · task 3 of 5   at its checkpoint', 'no current: the next unbuilt');
  assert.strictEqual(at({ ...shapes.STEPS.TASK, try: 0 }), '  acme/widgets #7   build · task 1 of 5   at its checkpoint', 'no tasks key');
  assert.strictEqual(at({ ...shapes.STEPS.AFFECTED, try: 0 }, T), '  acme/widgets #7   test · affected   at its checkpoint', 'whole-test');
  fs.writeFileSync(planFile, '{ not json');
  assert.strictEqual(at({ ...shapes.STEPS.TASK, try: 0 }, T), '  acme/widgets #7   build · task   at its checkpoint');
  fs.rmSync(planFile);
  assert.strictEqual(line(), '  acme/widgets #7   build · task   at its checkpoint', 'no plan');
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, worker: null, engine: null, last: { ...shapes.STEPS.IMPLEMENT, try: 0 } }, now(w));
  assert.strictEqual(line(), '  acme/widgets #7   build · implement   at its checkpoint', 'small route unchanged');
});

test('a running task worker shows build · task n of m with its try and times as a build · implement row does (#7023)', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  w.alivePids.add(w.pid);
  const cp = w.cp();
  const task = (n) => ({ n, title: `Task ${n}`, files: [], doneWhen: [], tests: [], after: [], needs: [] });
  fs.writeFileSync(path.join(w.itemDir, 'plan.json'), JSON.stringify({ v: 1, tasks: [1, 2, 3].map(task) }));
  const started = w.events().filter((e) => e.kind === 'started' && e.item === 7).pop();
  const hh = (iso) => iso.slice(11, 16);
  const tail = `try ${cp.worker.try}   started ${hh(started.at)}, due by ${hh(started.due)}`;
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, route: 'medium', worker: { ...cp.worker, step: 'build.task' }, last: { ...shapes.STEPS.TASK, try: 0 }, tasks: { current: 2, built: [1], trips: {}, itemTrips: 0, from: null } }, now(w));
  assert.strictEqual(parts(ask(w)).sections[1], `  acme/widgets #7   build · task 2 of 3   ${tail}`);
});

const WINDOWED = { verdict: 'accept', afterAccept: { until: '2026-12-14T10:00:00.000Z', offers: ['change', 'take-out'] }, reviewed: false, held: null };

test('AC12.1: an item with verdict accept and a future afterAccept prints no row under working or waiting on you', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  w.alivePids.add(w.pid);
  const cp = w.cp();
  const idle = { ...cp, worker: null, engine: null, last: { ...cp.last, station: 'build', step: 'implement', try: 0 } };
  checkpoint.writeCheckpoint(w.itemDir, idle, now(w));
  assert.ok(ask(w).lines.some((l) => l.includes('acme/widgets #7')), 'without the window the idle item has a row');
  checkpoint.writeCheckpoint(w.itemDir, { ...idle, ...WINDOWED }, now(w));
  assert.deepStrictEqual(ask(w).lines.filter((l) => l.includes('acme/widgets #7')), []);
});

test('AC12.2: checkpoint.waitsForYou(cp) is false for it', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  assert.strictEqual(checkpoint.waitsForYou({ ...w.cp(), ...WINDOWED }), false);
});

// ---- claims ----

const CLAIMED = 'claimed by the engine, with no checkpoint on this machine';
// The claimed section: its title and rows, up to the blank line before the door's blocks (or the end).
const claimedOf = (sections) => { const i = sections.indexOf(CLAIMED); const end = sections.indexOf('', i); return sections.slice(i, end < 0 ? undefined : end); };

function claimed(w, number = 7) {
  const r = claim.claimIssue({ github: w.github, slug: SLUG, number, runId: claim.mintRunId(number, now(w)), now: now(w), host: MACHINE, machine: lock.machineId(w.dir) });
  assert.ok(r.ok);
  w.issues.get(number).labels.push(claim.IN_PROGRESS_LABEL);
}

test('AC5.1: an issue the engine claimed with no checkpoint here is listed and never released', (t) => {
  const w = world(t);
  paths_add(w);
  claimed(w);
  const before = { blobs: JSON.stringify([...w.blobs]), writes: w.claimWrites, labels: w.labels.length, comments: w.comments.length };
  const f = fake(w);
  const r = parts(ask(w, { github: f.github }));
  assert.deepStrictEqual(claimedOf(r.sections), ['claimed by the engine, with no checkpoint on this machine', '  acme/widgets #7']);
  assert.deepStrictEqual({ blobs: JSON.stringify([...w.blobs]), writes: w.claimWrites, labels: w.labels.length, comments: w.comments.length }, before);
  for (const args of f.calls) assert.ok(!args.some((a) => a === 'PUT' || a === 'DELETE' || a === 'POST' || a === 'PATCH'), args.join(' '));
  const list = f.calls.find((a) => a[0] === 'graphql');
  assert.ok(list.some((a) => a.includes('labels:["bot:in-progress"]')), 'the list asks for the label');
  assert.ok(!list.some((a) => /\bbody\b/.test(a)), 'the list never names body');
  assert.strictEqual(r.header.includes('claimed'), false);
  assert.strictEqual(ask(w).code, 0);
});

test('AC5.1: another machine\'s claim, a claim of no engine and an item with a checkpoint are not listed', async (t) => {
  const w = world(t);
  paths_add(w);
  w.issues.set(8, goodIssue({ number: 8, labels: [claim.IN_PROGRESS_LABEL] })); // labelled, no blob
  w.issues.set(9, goodIssue({ number: 9, labels: [claim.IN_PROGRESS_LABEL] }));
  lock.machineId(w.dir);
  claim.claimIssue({ github: w.github, slug: SLUG, number: 9, runId: claim.mintRunId(9, now(w)), now: now(w), host: 'machine-b', machine: '99999999-2222-4333-8444-555555555555' });
  assert.deepStrictEqual(claimedOf(parts(ask(w)).sections), ['claimed by the engine, with no checkpoint on this machine', '  (none)']);
  await holdItems(w, [7]);
  w.issues.get(7).labels.push(claim.IN_PROGRESS_LABEL);
  assert.deepStrictEqual(claimedOf(parts(ask(w)).sections), ['claimed by the engine, with no checkpoint on this machine', '  (none)']);
});

test('a failed list read says so and the exit code is 1', (t) => {
  const w = world(t);
  paths_add(w);
  lock.machineId(w.dir);
  const github = { ...w.github, api: () => ({ stdout: null, failure: 'network-failure', status: null, error: 'connection reset' }) };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(claimedOf(parts(r).sections), ['claimed by the engine, with no checkpoint on this machine', '  (could not be read: open issues of acme/widgets: connection reset)']);
});

test('AC5.2: engine once #N adopts it at Build under the same claim', async (t) => {
  const w = world(t, { granted: false }); // held at Merge's facts step, before a clean-up would release the claim
  claimed(w);
  const writes = w.claimWrites;
  const blob = JSON.stringify([...w.blobs]);
  w.queue.push(edit());
  const c = cli(w);
  await engine.run(['once', '#7'], c.deps);
  assert.strictEqual(w.claimWrites, writes, c.out.join(''));
  assert.strictEqual(JSON.stringify([...w.blobs]), blob);
  assert.ok(w.events().some((e) => e.kind === 'started' && e.station === 'build' && e.step === 'implement'), c.out.join(''));
});

test('AC5.1: a claim-blob read that fails is listed with its detail and the code is 1', (t) => {
  const w = world(t);
  paths_add(w);
  claimed(w);
  const f = fake(w);
  const github = { ...f.github, api: (args, call) => (args.some((a) => typeof a === 'string' && a.includes('/contents/') && a.includes('claims')) ? { stdout: null, failure: 'network-failure', status: null, error: 'connection reset' } : f.github.api(args, call)) };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(claimedOf(parts(r).sections), [CLAIMED, '  acme/widgets #7   (could not be read: reading the claim failed (network-failure))']);
});

test('AC5.1: a claim blob that does not parse is listed, never dropped, and the code is 1', (t) => {
  const w = world(t);
  paths_add(w);
  claimed(w);
  w.blobs.set('claims/issue-7.json', { content: 'not json', sha: 'bbbb' });
  const r = ask(w);
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(claimedOf(parts(r).sections), [CLAIMED, '  acme/widgets #7   (its claim could not be read: the claim blob does not parse)']);
});

test('a list that fails in one repository does not hide the claims of the next', (t) => {
  const w = world(t);
  const repos = require(path.join(LIB, 'engine', 'paths'));
  repos.addRepository(w.dir, SLUG);
  repos.addRepository(w.dir, 'acme/gadgets');
  const r0 = claim.claimIssue({ github: w.github.for('acme/gadgets'), slug: 'acme/gadgets', number: 7, runId: claim.mintRunId(7, now(w)), now: now(w), host: MACHINE, machine: lock.machineId(w.dir) });
  assert.ok(r0.ok);
  w.issues.get(7).labels.push(claim.IN_PROGRESS_LABEL);
  const f = fake(w);
  const github = { ...f.github, api: (args, call) => (args[0] === 'graphql' && args.includes('name=widgets') ? { stdout: null, failure: 'network-failure', status: null, error: 'boom' } : f.github.api(args, call)) };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(claimedOf(parts(r).sections), [CLAIMED, '  (could not be read: open issues of acme/widgets: boom)', '  acme/gadgets #7']);
});

test('an item whose checkpoint is damaged still counts as having one: its claim is not listed', (t) => {
  const w = world(t);
  paths_add(w);
  claimed(w);
  fs.mkdirSync(w.itemDir, { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), '{ broken');
  const r = ask(w);
  assert.deepStrictEqual(claimedOf(parts(r).sections), [CLAIMED, '  (none)']);
});

test('a checkpoint that cannot be read is named on the floor, never "setup: complete", and the code is 1', (t) => {
  const w = world(t);
  fs.mkdirSync(w.itemDir, { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), '{ broken');
  const r = quietFloor(w);
  assert.strictEqual(r.floor.length, 1, r.floor.join('\n'));
  assert.ok(/^widgets-7: its checkpoint cannot be read \(checkpoint\.json does not parse: .+\); it was left as it is$/.test(r.floor[0]), r.floor[0]);
  assert.strictEqual(ask(w).code, 1);
});

test('a held checkpoint with an answer waiting whose item is not owner/repo#N does not break status', async (t) => {
  const w = world(t);
  await holdItems(w, [7]);
  answer(w, 7, '/answer stop');
  checkpoint.writeCheckpoint(w.itemDir, { ...checkpoint.readCheckpoint(w.itemDir), item: 'foo' }, now(w));
  w.allowance();
  const r = ask(w);
  assert.deepStrictEqual(parts(r).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 0)}`]);
});

test('rows of a dead engine are not shown as running: the step the checkpoint is at', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7); // a real checkpoint with worker and engine set; no pid is alive
  const cp = w.cp();
  assert.ok(cp.worker && cp.engine, 'the real writer left worker and engine');
  assert.deepStrictEqual(parts(ask(w)).sections.slice(0, 2), ['working', '  acme/widgets #7   build · implement   at its checkpoint']);
  w.alivePids.add(w.pid);
  assert.ok(parts(ask(w)).sections[1].includes('   try 1   started 10:00, due by '), 'with the engine alive it is running');
});

test('a running deputy call shows its own start and no due time, not the last worker\'s', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  const cp = w.cp();
  const startedAt = new Date(w.now + 5 * 60 * 1000).toISOString();
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, worker: { name: 'deputy-7-1', step: 'deputy.call', try: 1, tally: 'workers/deputy-7-1.tally.jsonl', started: startedAt } }, now(w));
  w.alivePids.add(w.pid);
  const row = parts(ask(w)).sections[1];
  assert.ok(row.includes('deputy · call   try 1   started ' + startedAt.slice(11, 16)), row);
  assert.ok(!row.includes('due by'), row);
});

test('a worker row left by a dead engine is not running while a different engine runs: the step the checkpoint is at', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  const cp = w.cp();
  quiet(w); // another engine (pid 777) took the lock; the one that left the checkpoint (w.pid) is dead
  assert.notStrictEqual(cp.engine.pid, 777);
  assert.deepStrictEqual(parts(ask(w)).sections.slice(0, 2), ['working', '  acme/widgets #7   build · implement   at its checkpoint']);
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, engine: { ...cp.engine, pid: 777 } }, now(w));
  assert.ok(parts(ask(w)).sections[1].includes('   try 1   started 10:00, due by '), 'the engine that holds the lock is the one the checkpoint names: running');
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, worker: null, engine: { ...cp.engine, pid: 778 } }, now(w));
  assert.ok(parts(ask(w)).sections[1].endsWith('at its checkpoint'), 'a test row of another engine likewise');
});

test('a card read that fails names the card; a convention document read that fails names the document, and the code is 1', (t) => {
  const w = world(t);
  paths_add(w);
  w.files.get(CARD).down = true;
  const a = ask(w);
  assert.strictEqual(a.code, 1);
  assert.ok(a.lines.includes('setup: the project card of acme/widgets could not be read (CARD_PLACEHOLDER)'.replace('CARD_PLACEHOLDER', `${CARD} at acme/widgets: HTTP 502`)), a.lines.join('\n'));
  delete w.files.get(CARD).down;
  w.files.get(SKILL_DOC).down = true;
  const b = ask(w);
  assert.strictEqual(b.code, 1);
  assert.ok(b.lines.includes(`setup: the convention document ${SKILL_DOC} of acme/widgets could not be read (${SKILL_DOC} at acme/widgets: HTTP 502)`), b.lines.join('\n'));
});

// ---- listOpenIssues ----

test('listOpenIssues: one graphql read of a page, newest first, the labels in the query, every field reduced to plain values', (t) => {
  const w = world(t, { granted: false });
  w.issues.set(8, goodIssue({ number: 8, title: 'Child', parent: 7, subIssues: 0 }));
  w.issues.get(7).subIssues = 2;
  const f = fake(w);
  const all = issuesModule.listOpenIssues(f.github, SLUG);
  assert.strictEqual(f.calls.length, 1);
  assert.strictEqual(f.calls[0][0], 'graphql');
  assert.deepStrictEqual(f.calls[0].slice(-4), ['-f', 'owner=acme', '-f', 'name=widgets']);
  assert.ok(!f.calls[0].some((a) => /\bbody\b/.test(a)));
  assert.strictEqual(all.total, 2);
  assert.deepStrictEqual(all.issues.map((i) => [i.number, i.title, i.parent, i.subIssues]), [[7, 'Do a thing', null, 2], [8, 'Child', 7, 0]]);
  assert.deepStrictEqual(all.issues[0].labels, ['ready', 'size:low', 'auto:build']);
  assert.ok(f.calls[0].find((a) => a.startsWith('query=')).includes('issues(states:OPEN, first:100, after:$endCursor, orderBy:{field:CREATED_AT,direction:DESC})'));
  const some = issuesModule.listOpenIssues(f.github, SLUG, { labels: ['auto:build', 'x'] });
  assert.deepStrictEqual(some.issues, []);
  assert.ok(f.calls[1].find((a) => a.startsWith('query=')).includes('orderBy:{field:CREATED_AT,direction:DESC}, labels:["auto:build","x"])'));
});

// A paged list: `size` nodes per page, newest first, the answer a page at a time as `gh api graphql` gives it with no --paginate.
function pagedGithub(count, size) {
  const calls = [];
  const nodes = Array.from({ length: count }, (_, k) => ({ number: count - k, title: `T${count - k}`, labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 } }));
  const api = (args, call) => {
    calls.push(args);
    if (args[0] !== 'graphql' || args.includes('--paginate') || args.includes('--slurp')) throw new Error(`unexpected ${args.join(' ')}`);
    const cursorArg = args.find((a) => a.startsWith('endCursor='));
    const from = cursorArg ? Number(cursorArg.slice('endCursor='.length)) : 0;
    const page = nodes.slice(from, from + size);
    const next = from + size;
    return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: count, pageInfo: { hasNextPage: next < count, endCursor: next < count ? String(next) : null }, nodes: page } } } }), failure: null, status: null };
  };
  return { github: { api }, calls };
}

test('listOpenIssues: pages by hand on the cursor and stops once the limit is in hand; the total stays the repository\'s', () => {
  const all = pagedGithub(7, 2);
  const whole = issuesModule.listOpenIssues(all.github, SLUG);
  assert.deepStrictEqual(whole.issues.map((i) => i.number), [7, 6, 5, 4, 3, 2, 1], 'every page, newest first');
  assert.strictEqual(all.calls.length, 4);
  assert.ok(!all.calls[0].some((a) => a.startsWith('endCursor=')) && all.calls[1].includes('endCursor=2'), 'the cursor is sent from the second page');
  const some = pagedGithub(7, 2);
  const limited = issuesModule.listOpenIssues(some.github, SLUG, { limit: 3 });
  assert.deepStrictEqual(limited.issues.map((i) => i.number), [7, 6, 5, 4], 'the page that reaches the limit is kept whole');
  assert.strictEqual(some.calls.length, 2, 'no page past the limit is fetched');
  assert.strictEqual(limited.total, 7);
  for (const args of some.calls) assert.ok(!args.some((a) => /\bbody\b/.test(a)));
});

test('listOpenIssues: a page that says there is more with no new cursor throws instead of looping', () => {
  const api = () => ({ stdout: JSON.stringify({ data: { repository: { issues: { totalCount: 9, pageInfo: { hasNextPage: true, endCursor: null }, nodes: [] } } } }), failure: null, status: null });
  assert.throws(() => issuesModule.listOpenIssues({ api }, SLUG), claim.GithubError);
});

test('listOpenIssues: a failed call and an answer that is not a list of pages throw GithubError', () => {
  const bad = (api) => () => issuesModule.listOpenIssues({ api }, SLUG);
  assert.throws(bad(() => ({ stdout: null, failure: 'network-failure', status: null, error: 'down' })), (e) => e instanceof claim.GithubError && e.message === 'open issues of acme/widgets: down');
  assert.throws(bad(() => ({ stdout: 'text', failure: null, status: null })), claim.GithubError);
  assert.throws(bad(() => ({ stdout: '{}', failure: null, status: null })), claim.GithubError);
  assert.throws(bad(() => ({ stdout: '[]', failure: null, status: null })), claim.GithubError);
  assert.throws(bad(() => ({ stdout: JSON.stringify({ errors: [{ message: 'boom' }] }), failure: null, status: null })), /boom/);
});

// ---- a fresh machine, and the refusal ----

test('a fresh machine: no engine folder prints the header and every section empty, exit 0, and creates no file', async (t) => {
  const w = world(t);
  const missing = path.join(w.root, 'no-engine-here');
  const before = snapshot(w.root);
  const c = cli(w, { env: { PATH: process.env.PATH, HOME: w.home, CLAUDE_TWEAKS_ENGINE_DIR: missing } });
  assert.strictEqual(await engine.run(['status'], c.deps), 0);
  assert.deepStrictEqual(c.out.join('').split('\n'), [
    `engine ${VERSION} · not running · account primary · room above your reserve: unknown (no running engine has recorded how it picks accounts; judged by this terminal's PATH)`,
    'github: engine-bot · fixed token from the keychain',
    `starting no worker: there is no allowance file at ${cut(path.join(fs.realpathSync(w.root), 'no-engine-here', 'allowance.json'), 200)}; the engine cannot see how much room account primary has`,
    'no engine is running on this machine',
    '',
    'working', '  (none)', '', 'waiting for tokens', '  (none)', '', 'waiting for you · answer in a comment on the issue, as its first line', '  (none)', '',
    'claimed by the engine, with no checkpoint on this machine', '  (none)', '',
  ]);
  assert.ok(!fs.existsSync(missing), 'no folder made');
  assert.deepStrictEqual(snapshot(w.root), before);
});

test('engine status: any argument prints the usage and returns 2', async (t) => {
  const w = world(t);
  const c = cli(w);
  assert.strictEqual(await engine.run(['status', 'now'], c.deps), 2);
  assert.deepStrictEqual(c.out, ['usage: engine status [--not-taken | --order N | --order owner/name#N]\n']);
});

test('engine status through run prints the lines and returns the code', async (t) => {
  const w = world(t);
  quiet(w);
  const c = cli(w);
  assert.strictEqual(await engine.run(['status'], c.deps), 0);
  assert.strictEqual(c.out.join('').split('\n')[0], HEADER);
});

test('AC9.1: engine status with an unreadable credential prints the refusal naming it and writes nothing', async (t) => {
  const w = world(t);
  await engine.run(['pause'], cli(w).deps);
  const spawned = [];
  const exec = (file) => { spawned.push(file); return { code: 1, signal: null, stdout: '', stderr: '', error: 'exited with 1' }; };
  const before = snapshot(w.dir);
  const c = cli(w, { createGithub: ({ host }) => claim.createGithub({ exec, env: { PATH: process.env.PATH }, platform: 'darwin', host }) });
  assert.strictEqual(await engine.run(['status'], c.deps), 1);
  assert.deepStrictEqual(c.out, [`engine status: refused · ${new claim.NoCredentialError('the keychain could not be read (exited with 1)').message}\n`]);
  assert.deepStrictEqual(spawned, ['/usr/bin/security'], 'no gh call');
  assert.deepStrictEqual(snapshot(w.dir), before);
});

// ---- the liveness file's age (#6393) ----

const touchLiveness = (w, msAgo) => {
  const d = new Date(w.now - msAgo);
  fs.writeFileSync(path.join(w.dir, 'liveness'), '');
  fs.utimesSync(path.join(w.dir, 'liveness'), d, d);
};
const hhmmAgo = (w, msAgo) => new Date(w.now - msAgo).toISOString().slice(11, 16);

test('status says since when a running engine has been silent', (t) => {
  const w = world(t);
  quiet(w);
  touchLiveness(w, 3 * 60 * 1000);
  assert.strictEqual(parts(ask(w)).header, HEADER.replace('running since 10:00', `running since 10:00, silent since ${hhmmAgo(w, 3 * 60 * 1000)}`));
});

test('status adds no silent-since to a running engine that touched its file in the last two minutes', (t) => {
  const w = world(t);
  quiet(w);
  touchLiveness(w, 30 * 1000);
  assert.strictEqual(parts(ask(w)).header, HEADER);
});

test('status says since when no engine has been heard from', (t) => {
  const w = world(t);
  w.allowance();
  touchLiveness(w, 5 * 60 * 1000);
  assert.deepStrictEqual(parts(ask(w)).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 5 * 60 * 1000)}`]);
});

test('status says since when no engine has been heard from, with the answers tail after it', async (t) => {
  const w = await heldAtFacts(t);
  answer(w, 7, '/answer merge');
  w.allowance();
  touchLiveness(w, 5 * 60 * 1000);
  assert.deepStrictEqual(parts(ask(w)).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 5 * 60 * 1000)} · 1 answer waits on #7 and is carried out when one next runs`]);
});

// ---- Accept ----

const YOU_TITLE = 'waiting for you · answer in a comment on the issue, as its first line';

// Item #7 as Merge leaves it for Accept: no hold, last step Merge's clean-up; `patch` adds what the case needs.
async function atAccept(w, patch = {}) {
  await holdItems(w, [7]);
  const item = path.join(w.dir, 'items', 'widgets-7');
  const cp = checkpoint.readCheckpoint(item);
  checkpoint.writeCheckpoint(item, { ...cp, held: null, tested: true, reviewed: true, last: { ...cp.last, station: 'merge', step: 'clean-up' }, ...patch }, now(w));
  return item;
}

test('engine status lists an item waiting at Accept under waiting for you, with its age', async (t) => {
  const w = world(t);
  await atAccept(w);
  const at = new Date(w.now).toISOString();
  w.tick(3 * 86400000);
  quiet(w);
  const { sections } = parts(ask(w));
  const you = sections.slice(sections.indexOf(YOU_TITLE) + 1);
  assert.strictEqual(you[0], `  acme/widgets #7   waiting at Accept, since ${at.slice(11, 16)} (3 days)`);
});

test('the not-admitting line counts Accept questions', async (t) => {
  const w = world(t);
  await holdItems(w, [8, 9, 10, 11]);
  await atAccept(w);
  assert.deepStrictEqual(quietFloor(w).floor, ['not admitting in acme/widgets: 5 questions wait for you']);
});

test('engine status prints a take-out under way among the working rows, not among the questions', async (t) => {
  const w = world(t);
  await holdItems(w, [8, 9, 10, 11]);
  await atAccept(w, { question: null, takeOut: { step: 'opened', branch: 'revert/7-1', commit: 'abc1234', answer: 1, pr: 61 } });
  const { floor, sections } = quietFloor(w);
  assert.deepStrictEqual(floor, ['setup: complete'], 'four questions wait, not five');
  const mine = sections.filter((l) => l.includes('#7'));
  assert.deepStrictEqual(mine, ['  acme/widgets #7   taking out at Accept: opened · revert pull request #61']);
  assert.ok(sections.indexOf(mine[0]) < sections.indexOf(YOU_TITLE));
});

test('a take-out with no revert pull request yet prints its step alone', async (t) => {
  const w = world(t);
  await atAccept(w, { question: null, takeOut: { step: 'pushing', branch: 'revert/7-1', commit: 'abc1234', answer: 1 } });
  const { sections } = quietFloor(w);
  assert.ok(sections.includes('  acme/widgets #7   taking out at Accept: pushing'), sections.join('\n'));
});

test('a take-out at pushing, its question still set, is the engine\'s work: not counted in the five, not waiting at Accept', async (t) => {
  const w = world(t);
  await holdItems(w, [8, 9, 10, 11]);
  await atAccept(w, { question: { id: 9007, kind: 'accept', offers: ['accept', 'change', 'take-out'] }, takeOut: { step: 'pushing', branch: 'revert/7-1', commit: 'abc1234', answer: 1 } });
  const { floor, sections } = quietFloor(w);
  assert.deepStrictEqual(floor, ['setup: complete'], 'four questions wait, not five');
  const mine = sections.filter((l) => l.includes('#7'));
  assert.deepStrictEqual(mine, ['  acme/widgets #7   taking out at Accept: pushing']);
});

test('the take-out answer of a take-out under way is not an answer that waits; a red one\'s question is read', async (t) => {
  const w = world(t);
  const question = { id: 1, kind: 'accept', offers: ['accept', 'change', 'take-out'] };
  await atAccept(w, { question, takeOut: { step: 'pushing', branch: 'revert/7-1', commit: 'abc1234', answer: 2 } });
  answer(w, 7, '/answer take-out it broke the empty list');
  w.allowance();
  // engine once touched the liveness file (#6393), so the floor says since when the engine was last heard from
  assert.deepStrictEqual(parts(ask(w)).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 0)}`]);
  await atAccept(w, { question: { ...question, offers: ['change', 'accept'] }, takeOut: { step: 'red', branch: 'revert/7-1', commit: 'abc1234', answer: 2, pr: 61 } });
  answer(w, 7, '/answer accept');
  assert.deepStrictEqual(parts(ask(w)).floor, [`no engine is running on this machine, silent since ${hhmmAgo(w, 0)} · 1 answer waits on #7 and is carried out when one next runs`]);
});

// An item waiting at Accept with its question posted (the engine's own comment, so the verdict labels have a question time).
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
async function askedAtAccept(w) {
  const id = ++w.commentIds;
  w.comments.push({ number: 7, id, login: 'engine-bot', type: 'Bot', body: 'the question\n<!-- engine-accept widgets#7 q1 -->' });
  await atAccept(w, { question: { id, kind: 'accept', offers: ['accept', 'change', 'take-out'] } });
  w.permissions.boss = 'admin';
}

test('T11: a paused engine counts an /answer accept on an item waiting at Accept among the answers that wait', async (t) => {
  const w = world(t);
  await askedAtAccept(w);
  quiet(w);
  assert.strictEqual(await engine.run(['pause'], cli(w).deps), 0);
  assert.deepStrictEqual(parts(ask(w)).floor, [pausedLine(0)]);
  answer(w, 7, '/answer accept');
  assert.deepStrictEqual(parts(ask(w)).floor, [pausedLine(1)]);
});

test('T11: an admin\'s verdict label put on while paused is an answer that waits; one of a non-admin is not', async (t) => {
  const w = world(t);
  await askedAtAccept(w);
  quiet(w);
  assert.strictEqual(await engine.run(['pause'], cli(w).deps), 0);
  w.permissions.dev = 'write';
  const label = (name, login) => {
    w.issues.get(7).labels = [...w.issues.get(7).labels.filter((l) => l !== name), name];
    w.events_.push({ id: ++w.eventIds, event: 'labeled', label: { name }, actor: { login, type: 'User' }, created_at: '2026-12-17T10:00:00Z' });
  };
  label(LABELS.ACCEPT_APPROVED, 'dev');
  assert.deepStrictEqual(parts(ask(w)).floor, [pausedLine(0)]);
  label(LABELS.ACCEPT_CHANGES_REQUESTED, 'boss');
  assert.deepStrictEqual(parts(ask(w)).floor, [pausedLine(1)]);
});

// #6455: the loop's own setup waits carry a remedy; the line says what to do, word for word.
const eventsModule = require(path.join(LIB, 'engine', 'events'));
const loopModule = require(path.join(LIB, 'engine', 'loop'));

function loopWait(w, scope, text) {
  eventsModule.startWait({ dir: w.dir, scope, event: { kind: 'waiting', repo: 'acme/widgets', item: null, reason: 'setup', text }, now: now(w), account: 'primary' });
}

test('AC7.1: with the admin wait open, engine status prints its setup line word for word', (t) => {
  const w = world(t);
  loopWait(w, 'loop-admin:acme/widgets', loopModule.adminWaitText('acme/widgets'));
  assert.deepStrictEqual(quietFloor(w).floor, ["setup: the loop takes nothing in acme/widgets: the keychain's fixed token belongs to a login with admin rights there, so the engine's acts could not be told from the maintainer's. Store a token of an account without admin rights, or choose the hub (engine identity hub); then start the engine again."]);
});

test('AC12.1: with the could-not-be-read wait open, engine status prints its setup line', (t) => {
  const w = world(t);
  const since = '2026-12-02T09:50:00.000Z';
  loopWait(w, 'loop-unreadable:acme/widgets', loopModule.unreadableWaitText('acme/widgets', since));
  assert.deepStrictEqual(quietFloor(w).floor, [`setup: the loop takes nothing in acme/widgets: the permission of the engine's own login there could not be read from GitHub since 09:50. Check that the keychain's token can read the repository; the loop asks again on every pass.`]);
});

// A require cycle leaves an export undefined in whichever module is reached mid-load, so each order loads in a fresh process.
test('status.js and loop-setup.js load in a fresh process, in either order, with every export defined', () => {
  const { execFileSync } = require('node:child_process');
  const statusFile = path.join(LIB, 'engine', 'status.js');
  const setupFile = path.join(LIB, 'engine', 'loop-setup.js');
  const loopFile = path.join(LIB, 'engine', 'loop.js');
  // the two modules in the order given, then loop.js, whose re-exports of the setup names are read as well
  const script = [
    'const [a, b, loop] = process.argv.slice(1).map((f) => require(f));',
    'const kinds = (m, names = Object.keys(m)) => Object.fromEntries(names.map((k) => [k, typeof m[k]]));',
    'process.stdout.write(JSON.stringify([kinds(a), kinds(b), kinds(loop, Object.keys(b.SETUP_REMEDIES ? b : a))]));',
  ].join('\n');
  const load = (first, second) => JSON.parse(execFileSync(process.execPath, ['-e', script, first, second, loopFile], { encoding: 'utf8', windowsHide: true }));
  const statusKinds = { statusLines: 'function', identityLines: 'function', doorRows: 'function', doorCountLines: 'function', givenBackLines: 'function', notTakenLines: 'function', yoursRows: 'function', orderLines: 'function', refsText: 'function', USAGE_STATUS: 'string', USAGE_ORDER: 'string' };
  const setupKinds = {
    ADMIN_SCOPE_PREFIX: 'string', UNREADABLE_SCOPE_PREFIX: 'string', CREDENTIAL_SCOPE_PREFIX: 'string', TOKEN_READ_SCOPE: 'string', TOKEN_READ_WAIT_TEXT: 'string', UNREADABLE_WAIT_MS: 'number', SETUP_REMEDIES: 'object',
    adminWaitText: 'function', unreadableWaitText: 'function', loginWaitOf: 'function',
  };
  assert.deepStrictEqual(load(statusFile, setupFile), [statusKinds, setupKinds, setupKinds]);
  assert.deepStrictEqual(load(setupFile, statusFile), [setupKinds, statusKinds, setupKinds]);
});

// ---- the GitHub identity (#6457): engine status says the identity, each repository's token and why there is none ----

const os = require('node:os');
const identityModule = require(path.join(LIB, 'engine', 'identity'));
const pathsModule = require(path.join(LIB, 'engine', 'paths'));
const EXAMPLES = path.join(ROOT, 'plugin', 'engine', 'examples');
const example = (name) => JSON.parse(readText(path.join(EXAMPLES, name)));
const WIN = process.platform === 'win32';
const R1 = 'acme/widgets';
const R2 = 'acme/gadgets';
const GH = 'github.com';
const T0 = Date.parse('2026-12-09T12:00:00Z');
const FAKE_TOKEN = 'example-hub-token-not-real-0001';
const LOGIN = 'example-app[bot]';
const folders = [];
test.after(() => { for (const d of folders) fs.rmSync(d, { recursive: true, force: true }); });

function folder({ hub = true, repos = [R1, R2] } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-status-identity-'));
  folders.push(d);
  if (hub) fs.writeFileSync(pathsModule.identityFile(d), JSON.stringify(example('github-identity.json')), { mode: 0o600 });
  fs.writeFileSync(path.join(d, 'repositories.json'), JSON.stringify(repos));
  return d;
}
function putToken(dir, slug, change = (o) => o, { mode = 0o600, text } = {}) {
  const file = pathsModule.tokenFile(dir, GH, slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const obj = change({ ...example('github-token.json'), host: GH, repo: slug, login: LOGIN, token: FAKE_TOKEN, expiresAt: '2026-12-09T12:41:30Z' });
  fs.writeFileSync(file, text !== undefined ? text : JSON.stringify(obj), { mode });
  fs.chmodSync(file, mode); // root-safe: sets the token file's mode past the umask, not a denial simulation
  return file;
}
function putReport(dir, { writtenAt = '2026-12-09T11:59:00Z', repos = {}, machine = 'enrolled' } = {}) {
  fs.mkdirSync(pathsModule.tokensDir(dir), { recursive: true });
  fs.writeFileSync(pathsModule.reportFile(dir), JSON.stringify({ ...example('github-token-report.json'), writtenAt, machine, repos }), { mode: 0o600 });
}
const entry = (slug, state, extra = {}) => ({ [slug]: { state, since: '2026-12-09T11:30:00Z', at: '2026-12-09T11:59:00Z', ...extra } });
const refused = (slug, error, status = 401, extra = {}) => entry(slug, 'refused', { error, status, ...extra });

// What engine.js's statusVerb builds, over a folder: identityLines, then statusLines with it. `asked` records the repositories
// whose files the fake GitHub is asked for.
function identityStatus(dir, { identity: over = {} } = {}) {
  const at = () => new Date(T0);
  const repos = pathsModule.readRepositories(dir);
  const id = identityModule.read(dir);
  const asked = [];
  const identity = status.identityLines({ dir, now: at, repos, host: GH, source: id.source, login: () => 'example-user', keychainHolds: () => false, text: claim.KEYCHAIN_TEXT, ...over });
  const github = { fileAtMain: (slug) => { asked.push(slug); return null; }, api: (args) => { if (args[0] === 'graphql') return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } }), failure: null, status: null }; throw new Error('unexpected api'); }, issue: () => { throw new Error('unexpected issue'); } }; // an empty list: the door's block has nothing to read
  const result = status.statusLines({ dir, github, now: at, env: { HOME: dir }, bootId: 'boot-A', alive: () => false, machine: MACHINE, proc: shapes.loadProcess(), identity });
  return { ...result, identity, asked };
}

const LEAD = `no GitHub token for ${R1}`;
const NEVER = ", and cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens.";
const RENEW = ' The agent then replaces the file at its next renewal, within 30 minutes; removing the file by hand brings a new one within a minute.';
const REPLACE = " cc-router's agent replaces it on its next pass.";
const FILE = `the GitHub token file for ${R1} cannot be used`;
const AC11_ROWS = [
  ['never reported', () => {}, `${LEAD}${NEVER}`],
  ['stale report', (d) => putReport(d, { writtenAt: '2026-12-09T11:50:00Z' }), `${LEAD}, and cc-router's agent has not reported since 11:50: cc agent ensure starts it.`],
  ['ok, none yet', (d) => putReport(d, { repos: entry(R1, 'ok') }), `${LEAD}: cc-router's agent has not brought one yet; it looks once a minute.`],
  ['hub-unreachable', (d) => putReport(d, { repos: entry(R1, 'hub-unreachable') }), `${LEAD}: the hub could not be reached since 11:30. Nothing to do while the hub restarts; otherwise look at the hub.`],
  ['no-hub-token', (d) => putReport(d, { repos: entry(R1, 'no-hub-token') }), `${LEAD}: this machine is not enrolled with the hub: run cc hub enrol.`],
  ['unauthorized', (d) => putReport(d, { repos: refused(R1, 'unauthorized') }), `${LEAD}: the hub does not accept this machine's hub token: enrol the machine again (cc hub enrol). (the agent asked at 11:30)`],
  ['machine_credential_required', (d) => putReport(d, { repos: refused(R1, 'machine_credential_required') }), `${LEAD}: the hub does not accept this machine's hub token: enrol the machine again (cc hub enrol). (the agent asked at 11:30)`],
  ['repo_not_enrolled', (d) => putReport(d, { repos: refused(R1, 'repo_not_enrolled', 404) }), `${LEAD}: the repository is not enrolled on the hub: enrol it there (docs/engine-setup.md, "Enrolling a repository on the hub"), or remove its line from repositories.json. (the agent asked at 11:30)`],
  ['no_installation', (d) => putReport(d, { repos: refused(R1, 'no_installation', 404) }), `${LEAD}: the Dispatch app is not installed for acme: install it on that organisation (docs/engine-setup.md, "The Dispatch app"). (the agent asked at 11:30)`],
  ['mint_failed', (d) => putReport(d, { repos: refused(R1, 'mint_failed', 502, { githubStatus: 403 }) }), `${LEAD}: GitHub refused the hub's request for a token (403): look at the app's installation and its permissions. (the agent asked at 11:30)`],
  ['not_found', (d) => putReport(d, { repos: refused(R1, 'not_found', 404) }), `${LEAD}: the hub answered 404 not_found to the token call: the hub may be older than the agent. (the agent asked at 11:30)`],
  ['fault: does not parse', (d) => putToken(d, R1, undefined, { text: '{' }), `${FILE}: it does not parse.${REPLACE}`],
  ['fault: names another repository', (d) => putToken(d, R1, (o) => ({ ...o, repo: R2 })), `${FILE}: it names another repository.${REPLACE}`],
  ['fault: names another host', (d) => putToken(d, R1, (o) => ({ ...o, host: 'acme.ghe.com' })), `${FILE}: it names another host.${REPLACE}`],
  ['fault: names no login', (d) => putToken(d, R1, (o) => { delete o.login; return o; }), `${FILE}: it names no login. Update the engine, or the hub.${RENEW}`],
  ['fault: a directory', (d) => fs.mkdirSync(pathsModule.tokenFile(d, GH, R1), { recursive: true }), `${FILE}.${REPLACE}`],
  ['fault: beyond the six', (d) => putToken(d, R1, (o) => ({ ...o, permissions: { ...o.permissions, administration: 'write' } })), `${FILE}: it carries administration, which is not one of the six this engine accepts. The hub asks for more than the engine accepts: update the engine, or the hub.${RENEW}`],
  ['fault: other users can read it', (d) => putToken(d, R1, undefined, { mode: 0o644 }), `${FILE}: other users can read it.${REPLACE}`, WIN],
  ['ran out, hub unreachable (section 7)', (d) => { putToken(d, R1, (o) => ({ ...o, expiresAt: '2026-12-09T11:59:00Z' })); putReport(d, { repos: entry(R1, 'hub-unreachable') }); },
    `the GitHub token for ${R1} ran out at 11:59 and no new one has come: the hub could not be reached since 11:30. Nothing to do while the hub restarts; otherwise look at the hub.`],
];

test('AC11.1: for each row of section 4\'s table and each no-token case of section 5 status prints the line drawn there', async (t) => {
  for (const [name, arrange, text, skip] of AC11_ROWS) {
    await t.test(name, { skip: skip && 'file modes are POSIX' }, () => {
      const dir = folder({ repos: [R1] });
      arrange(dir);
      const r = identityStatus(dir);
      assert.ok(r.lines.includes(`setup: ${text}`), `${text}\n---\n${r.lines.join('\n')}`);
      assert.ok(r.identity.noToken.has(R1));
      assert.ok(r.lines[1].startsWith(`github: token from the hub · ${R1} has no token`), r.lines[1]);
    });
  }
});

test('AC11.1 (no wait): status returns without waiting in every case, and the folder is byte-identical after', async (t) => {
  for (const [name, arrange, , skip] of AC11_ROWS) {
    await t.test(name, { skip: skip && 'file modes are POSIX' }, () => {
      const dir = folder({ repos: [R1] });
      arrange(dir);
      const before = snapshot(dir);
      identityStatus(dir);
      assert.deepStrictEqual(snapshot(dir), before);
    });
  }
  // through the verb, a sleep that throws is never called
  const w = world(t);
  fs.writeFileSync(pathsModule.identityFile(w.dir), JSON.stringify(example('github-identity.json')), { mode: 0o600 });
  pathsModule.addRepository(w.dir, SLUG);
  const before = snapshot(w.dir);
  const c = cli(w, { sleep: () => { throw new Error('status waited'); }, exec: () => ({ code: 44, signal: null, stdout: '', stderr: '', error: 'exited with 44' }) });
  assert.strictEqual(await engine.run(['status'], c.deps), 0);
  assert.deepStrictEqual(snapshot(w.dir), before);
  assert.ok(c.out.join('').includes(`github: token from the hub · ${SLUG} has no token`), c.out.join(''));
});

test('AC11.2: with two repositories on the list it prints one line for each', () => {
  const dir = folder();
  putToken(dir, R1);
  putReport(dir, { repos: refused(R2, 'repo_not_enrolled', 404) });
  const r = identityStatus(dir);
  assert.deepStrictEqual(r.lines.slice(1, 4), [
    `github: ${LOGIN} · token from the hub`,
    `  ${R1}   good for 41 min`,
    `  ${R2}   no token: the repository is not enrolled on the hub: enrol it there (docs/engine-setup.md, "Enrolling a repository on the hub"), or remove its line from repositories.json. (the agent asked at 11:30)`,
  ]);
  assert.deepStrictEqual([...r.identity.noToken], [R2]);
  assert.deepStrictEqual(r.asked, [R1], 'the repository with no token is not asked about');
});

test('a repositories.json entry that is not owner/name is its own cannot-be-used line, never a thrown error', () => {
  const dir = folder({ repos: [R1, 'not-a-repository'] });
  putToken(dir, R1);
  const r = identityStatus(dir);
  const text = 'the GitHub token file for not-a-repository cannot be used: it is not owner/name. Fix or remove its line in repositories.json.';
  assert.ok(r.lines.includes(`setup: ${text}`), r.lines.join('\n'));
  assert.ok(r.lines.includes(`  not-a-repository   no token: ${text}`), r.lines.join('\n'));
  assert.deepStrictEqual([...r.identity.noToken], ['not-a-repository']);
  assert.deepStrictEqual(r.asked, [R1]);
});

test('one repository with a token: one line with its minutes; no usable token anywhere: the head is github: token from the hub', () => {
  const one = folder({ repos: [R1] });
  putToken(one, R1);
  assert.strictEqual(identityStatus(one).lines[1], `github: ${LOGIN} · token from the hub · ${R1} good for 41 min`);
  assert.strictEqual(identityStatus(folder()).lines[1], 'github: token from the hub');
});

test('AC16.1 (status): a token lacking checks prints the line for the missing permission', () => {
  const dir = folder({ repos: [R1] });
  putToken(dir, R1, (o) => { delete o.permissions.checks; return o; });
  const r = identityStatus(dir);
  assert.strictEqual(r.lines[1], `github: ${LOGIN} · token from the hub · ${R1} good for 41 min`);
  assert.ok(r.lines.includes(`setup: the token for ${R1} lacks checks, which this engine uses: the hub asks for less than the engine needs. Update the hub.`), r.lines.join('\n'));
  assert.strictEqual(r.identity.noToken.size, 0);
  assert.deepStrictEqual(r.asked, [R1], 'a call is made with that token');
});

test('an identity file that does not validate: no identity, the words once, every repository without a token', () => {
  const dir = folder();
  fs.writeFileSync(pathsModule.identityFile(dir), '{');
  putToken(dir, R1);
  const r = identityStatus(dir);
  assert.strictEqual(r.lines[1], 'github: no identity · github-identity.json does not validate');
  assert.strictEqual(r.lines.filter((l) => l.startsWith("setup: github-identity.json in the engine's folder does not validate")).length, 1);
  assert.deepStrictEqual([...r.identity.noToken].sort(), [R2, R1].sort());
  assert.deepStrictEqual(r.asked, []);
});

test('a setup wait already in the floor is not printed twice', () => {
  const dir = folder({ repos: [R1] });
  const text = `${LEAD}${NEVER}`;
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ [`credential:${R1}`]: { since: '2026-12-09T11:55:00Z', appended: true, event: { reason: 'setup', text } } }));
  const r = identityStatus(dir);
  assert.strictEqual(r.lines.filter((l) => l === `setup: ${text}`).length, 1);
});

test('section 14: the keychain path names its login; a keychain item beside a chosen hub is said', () => {
  const kc = folder({ hub: false });
  const r = identityStatus(kc);
  assert.strictEqual(r.lines[1], 'github: example-user · fixed token from the keychain');
  assert.strictEqual(r.code, 0);
  const bad = identityStatus(kc, { identity: { login: () => { throw new Error('boom'); } } });
  assert.strictEqual(bad.lines[1], 'github: fixed token from the keychain (its login could not be read: boom)');
  assert.strictEqual(bad.code, 1);
  const hub = folder({ repos: [R1] });
  putToken(hub, R1);
  assert.ok(identityStatus(hub, { identity: { keychainHolds: () => true } }).lines.includes(claim.KEYCHAIN_TEXT.beside));
  for (const holds of [false, null]) assert.ok(!identityStatus(hub, { identity: { keychainHolds: () => holds } }).lines.includes(claim.KEYCHAIN_TEXT.beside));
  assert.ok(!identityStatus(kc, { identity: { keychainHolds: () => true } }).lines.includes(claim.KEYCHAIN_TEXT.beside), 'only on the hub path');
});

test('AC22.1, AC22.2: on the keychain path a token file not run out prints the unused-tokens line; none, or only run-out ones, print nothing', () => {
  const dir = folder({ hub: false });
  assert.ok(!identityStatus(dir).lines.includes(claim.KEYCHAIN_TEXT.unused));
  putToken(dir, R1, (o) => ({ ...o, expiresAt: '2026-12-09T11:00:00Z' }));
  assert.ok(!identityStatus(dir).lines.includes(claim.KEYCHAIN_TEXT.unused));
  putToken(dir, R2);
  assert.deepStrictEqual(identityStatus(dir).lines.slice(1, 3), ['github: example-user · fixed token from the keychain', claim.KEYCHAIN_TEXT.unused]);
});

test('AC15.1: with github-tokens/ and github-identity.json present, engine status reports neither as damaged or unknown', () => {
  const bad = /(github-tokens|github-identity\.json).*(damaged|unknown|cannot be read|not valid)|(damaged|unknown|cannot be read|not valid).*(github-tokens|github-identity\.json)/;
  const hub = folder();
  putToken(hub, R1);
  putReport(hub, { repos: {} });
  const kc = folder({ hub: false });
  putToken(kc, R1);
  putReport(kc, { repos: {} });
  for (const dir of [hub, kc]) assert.deepStrictEqual(identityStatus(dir).lines.filter((l) => bad.test(l)), []);
});

test('section 1: nothing chosen and no keychain item prints the first screen and exits 1; nothing is written', async (t) => {
  const w = world(t);
  const spawned = [];
  const exec = (file) => { spawned.push(file); return { code: 44, signal: null, stdout: '', stderr: '', error: 'exited with 44' }; };
  const before = snapshot(w.dir);
  const c = cli(w, { createGithub: ({ host, slug, dir }) => claim.createGithub({ exec, env: { PATH: process.env.PATH }, platform: 'darwin', host, slug, dir }) });
  assert.strictEqual(await engine.run(['status'], c.deps), 1);
  assert.deepStrictEqual(c.out.join('').split('\n').slice(0, 3), [
    'engine: no GitHub identity on this machine (docs/engine-setup.md lists what comes first). Either',
    '  engine identity hub      tokens come from the Dispatch hub, brought by cc-router\'s agent',
    '  or keep a fixed token in the keychain under claude-tweaks-engine-github (docs/engine-setup.md, "A machine with no hub")',
  ]);
  assert.strictEqual(c.out.length, 3);
  assert.deepStrictEqual(spawned, ['/usr/bin/security'], 'no gh call');
  assert.deepStrictEqual(snapshot(w.dir), before);
});

test('statusVerb routes its client: every createGithub call carries the host and the engine folder, and a repository call its slug', async (t) => {
  const w = world(t);
  fs.writeFileSync(pathsModule.identityFile(w.dir), JSON.stringify(example('github-identity.json')), { mode: 0o600 });
  pathsModule.addRepository(w.dir, SLUG);
  putToken(w.dir, SLUG);
  const calls = [];
  const c = cli(w, { createGithub: (a) => { calls.push(a); return w.github; }, exec: () => ({ code: 44, signal: null, stdout: '', stderr: '', error: 'exited with 44' }) });
  await engine.run(['status'], c.deps);
  assert.ok(calls.some((a) => a.slug === SLUG), JSON.stringify(calls));
  for (const a of calls) {
    assert.strictEqual(a.host, GH);
    assert.strictEqual(a.dir, w.dir, 'status never silently runs the keychain path under the hub');
  }
});

test('AC11.1: a repository not on the list prints section 5\'s line, through its credential wait in waiting.json', () => {
  const dir = folder({ repos: [R2] });
  const text = `${LEAD}: it is not on the engine's list. Typing engine check in its checkout puts it back.`;
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ [`credential:${R1}`]: { since: '2026-12-09T11:55:00Z', appended: true, event: { reason: 'setup', text } } }));
  assert.ok(identityStatus(dir).lines.includes(`setup: ${text}`));
  assert.strictEqual(identityModule.tokenFor(dir, { host: GH, slug: R1, now: T0 }).none.text, text, 'the words are the closed rule\'s own');
});

test('a waiting line cut at 300 characters is not printed again beside the identity line of a long repository name', () => {
  const long = `acme/${'x'.repeat(260)}`;
  const dir = folder({ repos: [long] });
  putReport(dir, { repos: refused(long, 'repo_not_enrolled', 404) });
  const full = identityModule.tokenFor(dir, { host: GH, slug: long, now: T0 }).none.text;
  assert.ok(full.length > 300);
  fs.writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify({ [`credential:${long}`]: { since: '2026-12-09T11:55:00Z', appended: true, event: { reason: 'setup', text: full } } }));
  assert.strictEqual(identityStatus(dir).lines.filter((l) => l.startsWith('setup: no GitHub token for acme/xxx')).length, 1);
});

test('a held item of a repository taken off the list is as one with no token: no "could not be read" line, and the code stays 0', async (t) => {
  const w = world(t, { hub: true });
  const com = putToken(w.dir, SLUG, (o) => ({ ...o, expiresAt: new Date(w.now + 60 * 60 * 1000).toISOString() })); // the checkout's host is github.com
  await holdItems(w, [7]);
  assert.ok(w.cp().held && w.cp().question, 'held with a question');
  fs.writeFileSync(path.join(w.dir, 'repositories.json'), JSON.stringify([]));
  for (const f of [com, pathsModule.tokenFile(w.dir, HOST, SLUG)]) fs.rmSync(f); // the agent brings no token for a repository off the list
  const c = cli(w, { exec: () => ({ code: 44, signal: null, stdout: '', stderr: '', error: 'exited with 44' }) });
  const code = await engine.run(['status'], c.deps);
  const out = c.out.join('');
  assert.ok(!out.includes('could not be read'), out);
  assert.strictEqual(code, 0, out);
});

test('a held item of a repository with no token is not read: no "could not be read" line repeats the setup line, and the code stays 0', async (t) => {
  const w = world(t);
  await holdItems(w, [7]);
  const refusing = { api: () => { throw new Error(`no GitHub token for ${SLUG}`); }, issue: () => { throw new Error(`no GitHub token for ${SLUG}`); }, fileAtMain: () => { throw new Error('read'); } };
  const identity = { github: ['github: token from the hub'], setup: [`setup: no GitHub token for ${SLUG}: x`], noToken: new Set([SLUG]), code: 0 };
  const r = ask(w, { github: refusing, identity });
  assert.deepStrictEqual(r.lines.filter((l) => l.includes('could not be read')), []);
  assert.strictEqual(r.lines.filter((l) => l === `setup: no GitHub token for ${SLUG}: x`).length, 1);
  assert.strictEqual(r.code, 0);
});

const door = require(path.join(LIB, 'engine', 'door'));
const MARKER = '<!-- engine-base-failed claude-tweaks a0f99e6 main -->';
const blockOf = (lines, repo) => { const i = lines.indexOf(`not with the engine · ${repo}`); if (i < 0) return null; const end = lines.indexOf('', i); return lines.slice(i, end < 0 ? undefined : end); };
const NONE_LINE = "  the session lane's, by the door's reason   none";
const PULL_LEAD = "  waits for the session lane's next pull".padEnd(45);
const PULL_NONE = `${PULL_LEAD}none`;
const PULL_NONE_BLOCK = ["waits for the session lane's next pull · acme/widgets   none"];
const NO_CLAIM = 'no session claim here in the last 7 days';

test('AC12: the count line orders reasons by count, then by REASON_WORDS, counts both too-long reasons as one and wraps at 120 characters', () => {
  const items = [...Array(14).fill('screen-path'), 'body-too-long', 'body-too-long', 'conventions-too-long', 'set-aside', 'set-aside', 'not-small', 'part-of-an-order', 'failing-base'].map((reason, i) => ({ number: i + 1, reason }));
  assert.deepStrictEqual(status.doorCountLines(items), [
    "  the session lane's, by the door's reason   a screen path 14 · too long 3 · set aside 2 · not small 1",
    '                                             · a part of an order 1',
    '                                             · a failing base 1          list them: engine status --not-taken',
  ]);
  assert.deepStrictEqual(status.doorCountLines([]), [NONE_LINE]);
  assert.deepStrictEqual(status.doorCountLines([{ number: 1, reason: 'screen-path' }]), ["  the session lane's, by the door's reason   a screen path 1          list them: engine status --not-taken"]);
});

test('#7015 AC15: the count line names the new reasons as the storyboard draws them', () => {
  const rep = (reason, n) => Array(n).fill(reason);
  const items = [...rep('screen-path', 14), ...rep('no-write-path', 5), ...rep('large', 3), ...rep('body-too-long', 1), ...rep('set-aside', 1)].map((reason, i) => ({ number: i + 1, reason }));
  assert.deepStrictEqual(status.doorCountLines(items), [
    "  the session lane's, by the door's reason   a screen path 14 · a path no worker may write 5 · large 3 · too long 1",
    "                                             · set aside 1          list them: engine status --not-taken",
  ]);
  assert.deepStrictEqual(status.doorCountLines([{ number: 1, reason: 'scored-file' }]), ["  the session lane's, by the door's reason   a scored file 1          list them: engine status --not-taken"]);
});

test('AC12: the storyboard\'s example prints byte for byte', () => {
  const words = { 'screen-path': 'a screen path', 'no-worker-path': 'a path no worker may write', large: 'large', 'body-too-long': 'too long', 'set-aside': 'set aside' };
  const items = [...Array(14).fill('screen-path'), ...Array(5).fill('no-worker-path'), ...Array(3).fill('large'), 'body-too-long', 'set-aside'].map((reason, i) => ({ number: i + 1, reason }));
  assert.deepStrictEqual(status.doorCountLines(items, words), [
    "  the session lane's, by the door's reason   a screen path 14 · a path no worker may write 5 · large 3 · too long 1",
    '                                             · set aside 1          list them: engine status --not-taken',
  ]);
});

test('AC12: engine status prints a block per listed repository counting the session lane\'s items by the door\'s reason; the engine\'s and the waits are not in it', (t) => {
  const w = world(t);
  paths_add(w);
  w.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'size:medium', 'auto:build'] }));
  w.issues.set(9, goodIssue({ number: 9, labels: ['ready', 'size:medium', 'auto:build'], body: `A failing base.\n\n${MARKER}` }));
  w.issues.set(10, goodIssue({ number: 10, body: 'Blocked by #11\n\n### Key Files\n\n- `src/a.js`\n' }));
  w.issues.set(11, goodIssue({ number: 11, labels: [] }));
  const f = fake(w);
  const r = ask(w, { github: f.github });
  assert.deepStrictEqual(blockOf(r.lines, SLUG), ['not with the engine · acme/widgets', "  the session lane's, by the door's reason   not small 1", '                                             · a failing base 1          list them: engine status --not-taken', `${PULL_LEAD}2 · the oldest #8, 0 min · ${NO_CLAIM}`]);
  assert.ok(f.calls.some((a) => a[0] === 'graphql' && a.some((x) => x.includes('labels:["auto:build"]'))), 'the list asks for auto:build; the ready check runs in the engine');
  assert.strictEqual(r.code, 0);
  assert.strictEqual(door.REASON_WORDS['not-small'], 'not small');
});

test('AC12: a repository whose reads fail prints could not be read in its block and the code is 1; the next repository\'s block still prints', (t) => {
  const w = world(t);
  const repos = require(path.join(LIB, 'engine', 'paths'));
  repos.addRepository(w.dir, SLUG);
  repos.addRepository(w.dir, 'acme/gadgets');
  const f = fake(w);
  const github = { ...f.github, api: (args, call) => (args[0] === 'graphql' && args.includes('name=widgets') && args.some((a) => a.includes('labels:["auto:build"')) ? { stdout: null, failure: 'network-failure', status: null, error: 'boom' } : args[0] === 'graphql' && args.includes('name=gadgets') ? { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } }), failure: null, status: null } : f.github.api(args, call)) };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(blockOf(r.lines, SLUG), ['not with the engine · acme/widgets', '  (could not be read: open issues of acme/widgets: boom)']);
  assert.deepStrictEqual(blockOf(r.lines, 'acme/gadgets'), ['not with the engine · acme/gadgets', NONE_LINE, PULL_NONE]);
});

test('AC12: a repository with no token gets no block and no read', (t) => {
  const w = world(t);
  paths_add(w);
  const refusing = { api: () => { throw new Error('read'); }, issue: () => { throw new Error('read'); }, fileAtMain: () => { throw new Error('read'); } };
  const identity = { github: ['github: token from the hub'], setup: [`setup: no GitHub token for ${SLUG}: x`], noToken: new Set([SLUG]), code: 0 };
  const r = ask(w, { github: refusing, identity });
  assert.strictEqual(blockOf(r.lines, SLUG), null);
  assert.strictEqual(r.code, 0);
});

// GitHub's `labels:` matches ANY label: a list that answers with issues lacking one of the two must reach no door read for them.
function anyLabelList(w) {
  const f = fake(w);
  const github = { ...f.github, api: (args, call) => {
    if (args[0] !== 'graphql' || !args.some((a) => typeof a === 'string' && a.includes('labels:["auto:build"]'))) return f.github.api(args, call);
    const nodes = [...w.issues.values()].map((i) => ({ number: i.number, title: i.title, labels: { nodes: i.labels.map((name) => ({ name })) }, parent: null, subIssues: { totalCount: 0 } }));
    return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }), failure: null, status: null };
  } };
  return { github, calls: f.calls };
}

test('AC12: an issue the list returns without ready is not read by the door and is not counted', (t) => {
  const w = world(t);
  paths_add(w);
  w.issues.set(8, goodIssue({ number: 8, labels: ['size:medium'] }));
  w.issues.set(9, goodIssue({ number: 9, labels: ['auto:build', 'size:medium'] }));
  const reads = [];
  const f = anyLabelList(w);
  const github = { ...f.github, issue: (slug, n) => { reads.push(n); return f.github.issue(slug, n); } };
  const rows = status.doorRows({ github, dir: w.dir, repos: [SLUG], now: now(w), machine: MACHINE, proc: shapes.loadProcess() });
  assert.deepStrictEqual(reads.filter((n) => n !== 7), []); // #7 is the world's own ready item
  assert.ok(rows[0].items.every((it) => it.number === 7));
});

const { loadRelease } = require(path.join(LIB, 'engine', 'release'));
const { tinyIssueLimit } = require('./door-world');

test('#7015: doorRows hands the door the release it is given', (t) => {
  const w = world(t);
  paths_add(w);
  const github = anyLabelList(w).github;
  const args = { github, dir: w.dir, repos: [SLUG], now: now(w), machine: MACHINE, proc: shapes.loadProcess() };
  assert.deepStrictEqual(status.doorRows(args)[0].items, [], 'the shipped process data takes the world\'s ready item');
  assert.deepStrictEqual(status.doorRows({ ...args, release: loadRelease({ process: tinyIssueLimit }) })[0].items, [{ number: 7, reason: 'body-too-long', givenBack: undefined, since: '2026-12-01T09:00:00.000Z' }]); // since: the build grant (#7028)
  assert.deepStrictEqual(status.notTakenLines({ ...args, release: loadRelease({ process: tinyIssueLimit }) }).lines, ['  acme/widgets #7   too long']);
});

test('AC12: a list that stopped at the cap says so in the count block and in --not-taken, and a complete list does not', (t) => {
  const w = world(t);
  paths_add(w);
  w.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'size:medium', 'auto:build'] }));
  const MORE = `  the list stopped at ${resolveValue('backlog-fetch-limit', undefined)} issues; later ones are not counted`;
  const capped = anyLabelList(w);
  const real = issuesModule.listOpenIssues;
  issuesModule.listOpenIssues = (...a) => ({ ...real(...a), more: true }); // the cap is 1000 issues: the list says it stopped
  t.after(() => { issuesModule.listOpenIssues = real; });
  assert.deepStrictEqual(blockOf(ask(w, { github: capped.github }).lines, SLUG).slice(-1), [MORE]);
  assert.strictEqual(status.notTakenLines({ dir: w.dir, github: capped.github, now: now(w), machine: MACHINE, proc: shapes.loadProcess() }).lines.at(-1), `  ${SLUG}: ${MORE.trim()}`);
  issuesModule.listOpenIssues = real;
  const whole = anyLabelList(w);
  assert.ok(!blockOf(ask(w, { github: whole.github }).lines, SLUG).includes(MORE));
  assert.ok(!status.notTakenLines({ dir: w.dir, github: whole.github, now: now(w), machine: MACHINE, proc: shapes.loadProcess() }).lines.some((l) => l.includes('the list stopped')));
});

test('AC12: --not-taken names the repository whose read failed', (t) => {
  const w = world(t);
  paths_add(w);
  const github = { ...fake(w).github, api: () => { throw new claim.GithubError('open issues of acme/widgets', 'boom'); } };
  const r = status.notTakenLines({ dir: w.dir, github, now: now(w), machine: MACHINE, proc: shapes.loadProcess() });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(r.lines, [`  ${SLUG} (could not be read: open issues of acme/widgets: boom)`]);
});

// The catch in doorRows classifies by err.name: each class it names is pinned, and a defect is not one of them.
const readsThrow = (w, make) => { const f = fake(w); return { ...f.github, api: (args, call) => (args[0] === 'graphql' && args.some((a) => typeof a === 'string' && a.includes('labels:["auto:build"')) ? (() => { throw make(); })() : f.github.api(args, call)) }; };

test('AC12: a NoCredentialError mid-run prints could not be read in the block and the code is 1', (t) => {
  const w = world(t);
  paths_add(w);
  const r = ask(w, { github: readsThrow(w, () => new claim.NoCredentialError('the token was refused')) });
  assert.strictEqual(r.code, 1);
  assert.strictEqual(blockOf(r.lines, SLUG)[1], `  (could not be read: ${new claim.NoCredentialError('the token was refused').message})`);
});

test('AC12: a GithubError from a read of one listed issue prints could not be read in the block and the code is 1', (t) => {
  const w = world(t);
  paths_add(w);
  w.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'size:medium', 'auto:build'] }));
  const f = fake(w);
  const github = { ...f.github, issue: () => { throw new claim.GithubError('issue acme/widgets#8', 'gone'); } };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(blockOf(r.lines, SLUG), ['not with the engine · acme/widgets', '  (could not be read: issue acme/widgets#8: gone)']);
});

test('AC12: a card the door cannot use (DoorSetupError) prints its setup text in the block and the code is 1', (t) => {
  const w = world(t);
  paths_add(w);
  w.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'size:low', 'auto:build'] }));
  const f = fake(w);
  const github = { ...f.github, fileAtMain: (slug, p) => (p === door.CARD_PATH ? null : f.github.fileAtMain(slug, p)) };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(blockOf(r.lines, SLUG), ['not with the engine · acme/widgets', '  (could not be read: there is no project card at .claude-tweaks/project-card.yml on the default branch)']);
});

test('AC12: two late-stage issues of one repository read the card once in a status run', (t) => {
  const w = world(t);
  paths_add(w);
  w.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'size:low', 'auto:build'] }));
  w.issues.set(9, goodIssue({ number: 9, labels: ['ready', 'size:low', 'auto:build'] }));
  const f = fake(w);
  let cardReads = 0;
  const github = { ...f.github, fileAtMain: (slug, p) => { if (p === door.CARD_PATH) cardReads++; return f.github.fileAtMain(slug, p); } };
  const rows = status.doorRows({ github, dir: w.dir, repos: [SLUG], now: now(w), machine: MACHINE, proc: shapes.loadProcess() });
  assert.strictEqual(rows[0].error, undefined);
  assert.deepStrictEqual(rows[0].items, []); // both passed every early mark to the engine's route, so both reached the card stage
  assert.strictEqual(cardReads, 1);
});

test('AC12: the last count segment counts the list hint toward the width: it wraps rather than overflowing 120 characters', () => {
  const items = [...Array(10).fill('screen-path'), 'not-small', 'not-small', 'set-aside', 'failing-base'].map((reason, i) => ({ number: i + 1, reason }));
  const lines = status.doorCountLines(items);
  assert.ok(lines.every((l) => l.length <= 120), lines.join('\n'));
  assert.strictEqual(lines.length, 2);
});

test('AC11: --not-taken lists the identity\'s setup lines first, so a repository with no token is visible', (t) => {
  const w = world(t);
  paths_add(w);
  const identity = { github: [], setup: [`setup: no GitHub token for ${SLUG}: x`], noToken: new Set([SLUG]), code: 0 };
  const r = status.notTakenLines({ dir: w.dir, github: fake(w).github, now: now(w), machine: MACHINE, proc: shapes.loadProcess(), identity });
  assert.deepStrictEqual(r, { lines: [`setup: no GitHub token for ${SLUG}: x`, '  (none)'], code: 0 });
});

test('AC12: anything else thrown (a TypeError) is rethrown, never printed as could not be read', (t) => {
  const w = world(t);
  paths_add(w);
  assert.throws(() => ask(w, { github: readsThrow(w, () => new TypeError('a defect')) }), TypeError);
});

const pulls = require(path.join(LIB, 'engine', 'pulls'));
const holds = require(path.join(LIB, 'engine', 'holds'));
const YOURS = 'yours to do · none of these is a question';
const EDIT_LEAD = '  an edit left at Accept                     ';
const yoursOf = (lines) => { const i = lines.indexOf(YOURS); if (i < 0) return null; const end = lines.indexOf('', i); return lines.slice(i, end < 0 ? undefined : end); };
const DAY = 24 * 60 * 60 * 1000;
// Issue n open, ready and granted, carrying edit-left, with one labeled row for it by the given login, the given number of days ago.
function editLeftIssue(w, n, { login = 'engine-bot', days = 2 } = {}) {
  if (!w.issues.has(n)) w.issues.set(n, goodIssue({ number: n, title: `Thing ${n}` }));
  w.issues.get(n).labels = [...w.issues.get(n).labels, 'edit-left'];
  w.events_.push({ id: ++w.eventIds, number: n, event: 'labeled', label: { name: 'edit-left' }, actor: { login, type: login === 'engine-bot' ? 'Bot' : 'User' }, created_at: new Date(w.now - days * DAY).toISOString() });
}
const acceptComment = (w, n, words) => w.comments.push({ number: n, id: ++w.commentIds, login: 'engine-bot', type: 'Bot', body: ['Built by the engine and already on main: pull request #50, merged as abc1234', ...words.map((x) => `Left for you, which no worker may do: ${x} (an edit on GitHub).`), `<!-- engine-accept widgets#${n} q1 -->`].join('\n') });

test('AC10.1: engine status prints the yours-to-do section: an issue whose edit-left the engine put on, its words from the acceptance comment and its age', (t) => {
  const w = world(t);
  paths_add(w);
  assert.strictEqual(pulls.engineMatcher(w.github, SLUG)('engine-bot'), true, 'the world knows the engine by this login');
  editLeftIssue(w, 12);
  acceptComment(w, 12, ['mark the digest entry #1426 as done by this item']);
  const r = ask(w);
  assert.deepStrictEqual(yoursOf(r.lines), [YOURS, `${EDIT_LEAD}#12  mark the digest entry #1426 as done by this item · open 2 days`]);
  assert.strictEqual(r.code, 0);
  // the door has it wait, so the session lane's count does not hold it
  assert.ok(!blockOf(r.lines, SLUG).some((l) => l.includes('#12')));
});

test('AC10.1: while the folder is kept the words come from the checkpoint\'s editLeft.edits', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  const cp = w.cp();
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, worker: null, engine: null, ...WINDOWED, editLeft: { edits: ['close #13 as done', 'label #14 docs'], step: 'replied' } }, now(w));
  editLeftIssue(w, 7);
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#7  close #13 as done; label #14 docs · open 2 days`]);
});

test('AC10.2: with no such issue the row reads none, whatever the setting line says', (t) => {
  for (const policy of [null, 'engine-takes-small: on\nengine-takes-wider: on\n']) {
    const w = world(t);
    paths_add(w);
    if (policy) w.files.set('.claude-tweaks/policy.yml', { text: policy, sha7: 'abcdef0' });
    assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}none`], String(policy));
  }
});

test('AC11.1: closing the issue by hand removes it from yours to do on the next engine status', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  acceptComment(w, 12, ['close #13 as done']);
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#12  close #13 as done · open 2 days`]);
  w.issues.get(12).state = 'CLOSED';
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}none`]);
});

test('an edit-left a person put on is not listed: nobody parks an item by hand', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12, { login: 'boss' });
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}none`]);
});

test('an issue with no kept checkpoint, no edits-left.jsonl line and no Left-for-you line says its words were not kept', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12, { days: 3 });
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#12  its words were not kept · open 3 days`]);
});

// A line of edits-left.jsonl, as accept.js's finish appends it when the item's folder is removed at its window's close.
const keepLine = (w, line) => fs.appendFileSync(path.join(w.dir, 'edits-left.jsonl'), `${JSON.stringify(line)}\n`);

test('a stand-in accept after its window shows its words from edits-left.jsonl: the newest line for that repository and item', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12, { days: 3 });
  keepLine(w, { repo: SLUG, item: 12, edits: ['an older word'], at: new Date(w.now - 3 * DAY).toISOString() });
  keepLine(w, { repo: 'acme/gadgets', item: 12, edits: ['another repository'], at: new Date(w.now).toISOString() });
  keepLine(w, { repo: SLUG, item: 13, edits: ['another item'], at: new Date(w.now).toISOString() });
  keepLine(w, { repo: SLUG, item: 12, edits: ['close #13 as done', 'label #14 docs'], at: new Date(w.now - DAY).toISOString() });
  fs.appendFileSync(path.join(w.dir, 'edits-left.jsonl'), '{"repo": "cut sho');
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#12  close #13 as done; label #14 docs · open 3 days`]);
});

test('yours to do reads edits-left.jsonl once per engine status, however many listed issues look for their words in it', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  editLeftIssue(w, 13);
  keepLine(w, { repo: SLUG, item: 12, edits: ['close #13 as done'], at: new Date(w.now).toISOString() });
  keepLine(w, { repo: SLUG, item: 13, edits: ['label #14 docs'], at: new Date(w.now).toISOString() });
  const files = require(path.join(LIB, 'engine', 'files'));
  const real = files.readText;
  let reads = 0;
  t.mock.method(files, 'readText', (...args) => { if (String(args[0]).endsWith('edits-left.jsonl')) reads += 1; return real(...args); });
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#12  close #13 as done · open 2 days`, `${EDIT_LEAD}#13  label #14 docs · open 2 days`]);
  assert.strictEqual(reads, 1);
});

test('yours to do prints the words for a terminal: exactly the escapes the engine applied are undone, on the checkpoint, kept-file and comment paths', async (t) => {
  const said = 'ask @boss to merge <b> a > b & keep &amp; here <!-- x -->';
  const escaped = holds.modelWordsKeepingRefs(said); // what the engine records and posts
  assert.notStrictEqual(escaped, said, 'the engine escapes something here');
  // the comment path
  const w1 = world(t);
  paths_add(w1);
  editLeftIssue(w1, 12);
  acceptComment(w1, 12, [escaped]);
  assert.deepStrictEqual(yoursOf(ask(w1).lines), [YOURS, `${EDIT_LEAD}#12  ${said} · open 2 days`]);
  // the kept-file path
  const w2 = world(t);
  paths_add(w2);
  editLeftIssue(w2, 12);
  keepLine(w2, { repo: SLUG, item: 12, edits: [escaped], at: new Date(w2.now).toISOString() });
  assert.deepStrictEqual(yoursOf(ask(w2).lines), [YOURS, `${EDIT_LEAD}#12  ${said} · open 2 days`]);
  // the checkpoint path
  const w3 = world(t);
  await killMidBuild(w3, 7);
  checkpoint.writeCheckpoint(w3.itemDir, { ...w3.cp(), worker: null, engine: null, ...WINDOWED, editLeft: { edits: [escaped], step: 'replied' } }, now(w3));
  editLeftIssue(w3, 7);
  assert.deepStrictEqual(yoursOf(ask(w3).lines), [YOURS, `${EDIT_LEAD}#7  ${said} · open 2 days`]);
});

test('yours to do leaves a literal &amp; and &gt; in the words as they are: nothing the engine did escaped them', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  keepLine(w, { repo: SLUG, item: 12, edits: ['keep &amp; and &gt; as typed'], at: new Date(w.now).toISOString() });
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#12  keep &amp; and &gt; as typed · open 2 days`]);
});

test('a directory in place of edits-left.jsonl is no kept words, said nowhere: the comment words print', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  acceptComment(w, 12, ['close #13 as done']);
  fs.mkdirSync(path.join(w.dir, 'edits-left.jsonl'));
  const r = ask(w);
  assert.deepStrictEqual(yoursOf(r.lines), [YOURS, `${EDIT_LEAD}#12  close #13 as done · open 2 days`]);
  assert.strictEqual(r.code, 0);
});

test('an edits-left.jsonl that cannot be read (a link) falls through to the comment words and the section says so once, with the code', { skip: process.platform === 'win32' ? 'a symlink needs rights on Windows' : false }, (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  editLeftIssue(w, 14);
  acceptComment(w, 12, ['close #13 as done']);
  const target = path.join(w.dir, 'elsewhere.jsonl');
  fs.writeFileSync(target, `${JSON.stringify({ repo: SLUG, item: 14, edits: ['not read through a link'], at: new Date(w.now).toISOString() })}\n`);
  fs.symlinkSync(target, path.join(w.dir, 'edits-left.jsonl'));
  assert.deepStrictEqual(yoursOf(ask(w).lines), [
    YOURS,
    `${EDIT_LEAD}#12  close #13 as done · open 2 days`,
    `${EDIT_LEAD}#14  its words were not kept · open 2 days`,
    '  (edits-left.jsonl could not be read: ENGINE_FILE_IS_LINK; its words were looked for in the comments)',
  ]);
});

test('a label-events read that fails says could not be read in the section and the code is 1; another repository\'s section still prints', (t) => {
  const w = world(t);
  const repos = require(path.join(LIB, 'engine', 'paths'));
  repos.addRepository(w.dir, SLUG);
  repos.addRepository(w.dir, 'acme/gadgets');
  editLeftIssue(w, 12);
  const f = fake(w);
  const empty = { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } }), failure: null, status: null };
  const github = { ...f.github, api: (args, call) => {
    if (/\/issues\/12\/events$/.test(String(args[0]))) return { stdout: null, failure: 'network-failure', status: null, error: 'boom' };
    if (args[0] === 'graphql' && args.includes('name=gadgets')) return empty;
    return f.github.api(args, call);
  } };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  const split = r.lines.indexOf('not with the engine · acme/gadgets');
  const rows = yoursOf(r.lines.slice(0, split));
  assert.strictEqual(rows.length, 2);
  assert.ok(rows[1].startsWith('  (could not be read: events of acme/widgets#12'), rows[1]);
  assert.deepStrictEqual(yoursOf(r.lines.slice(split)), [YOURS, `${EDIT_LEAD}none`]);
});

test('yours to do: a list that stopped at its cap adds the more line', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  const real = issuesModule.listOpenIssues;
  issuesModule.listOpenIssues = (g, repo, o) => { const r = real(g, repo, o); return o && o.labels && o.labels.includes('edit-left') ? { ...r, more: true } : r; };
  t.after(() => { issuesModule.listOpenIssues = real; });
  const MORE = `  the list stopped at ${resolveValue('backlog-fetch-limit', undefined)} issues; later ones are not counted`;
  assert.deepStrictEqual(yoursOf(ask(w).lines).slice(-1), [MORE]);
});

test('yours to do: a labeled time that does not parse leaves the age part out', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  w.events_.find((e) => e.number === 12 && e.label && e.label.name === 'edit-left').created_at = 'not a time';
  const rows = yoursOf(ask(w).lines);
  assert.strictEqual(rows.length, 2);
  assert.ok(rows[1].startsWith(`${EDIT_LEAD}#12  `) && !rows[1].includes(' · open '), rows[1]);
});

test('yours to do: long words are cut at 200 characters', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  acceptComment(w, 12, ['x'.repeat(300)]);
  const row = yoursOf(ask(w).lines)[1];
  const words = row.slice(`${EDIT_LEAD}#12  `.length, row.indexOf(' · open '));
  assert.ok(words.length <= 200 && words.length > 150, String(words.length));
  assert.ok(!words.includes('x'.repeat(250)));
});

test('yours to do: a NoCredentialError on the events read says could not be read in the section and the code is 1', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  const f = fake(w);
  const github = { ...f.github, api: (args, call) => { if (/\/issues\/12\/events$/.test(String(args[0]))) throw new claim.NoCredentialError('the token was refused'); return f.github.api(args, call); } };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(yoursOf(r.lines), [YOURS, `  (could not be read: ${new claim.NoCredentialError('the token was refused').message})`]);
});

test('yours to do: a kept checkpoint whose editLeft has no edits array falls through to the comment words, never a TypeError', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  acceptComment(w, 12, ['close #13 as done']);
  const rows = status.yoursRows({ github: fake(w).github, dir: w.dir, repos: [SLUG], now: now(w), checkpoints: [{ item: `${SLUG}#12`, editLeft: { step: 'replied' } }] });
  assert.strictEqual(rows[0].error, undefined);
  assert.strictEqual(rows[0].rows.length, 1);
  assert.ok(rows[0].rows[0].includes('#12  close #13 as done'), rows[0].rows[0]);
});

// ---- the given-back lines (#7017, Task 5) ----
const giveBack = require(path.join(LIB, 'engine', 'give-back'));
const GIVEN_LEAD = '  given back'.padEnd(45);
function givenWorld(t, items) {
  const w = world(t);
  paths_add(w);
  for (const [n, comments] of items) {
    w.issues.set(n, goodIssue({ number: n, labels: ['ready', 'size:medium', 'auto:build'] }));
    for (const body of comments) w.comments.push({ number: n, id: 100 + w.comments.length, login: 'engine-bot', body });
  }
  return w;
}
const gbBody = (n, o = {}) => giveBack.givenBackComment({ where: 'plan', need: 'network', words: 'to add the package `yaml`', built: null, points: 0.08, repoName: 'widgets', number: n, release: VERSION, ...o });

test('AC8.1: one given-back line per item in the not-with-the-engine block, as drawn, after the count line', (t) => {
  const w = givenWorld(t, [[5302, [gbBody(5302)]]]);
  const r = ask(w);
  assert.deepStrictEqual(blockOf(r.lines, SLUG), [
    'not with the engine · acme/widgets',
    "  the session lane's, by the door's reason   given back 1          list them: engine status --not-taken",
    `  given back                                 #5302  at Plan · needs the network (to add the package 'yaml') · 0.08 points`, // holds.quiet turns the backtick into an apostrophe
    `${PULL_LEAD}1 · the oldest #5302, 0 min · ${NO_CLAIM}`,
  ]);
  assert.strictEqual(GIVEN_LEAD.length, 45);
});

test('AC8.1: words withheld from the comment print one pair of parentheses', (t) => {
  const w = givenWorld(t, [[5302, [gbBody(5302, { words: '#12' })]]]);
  assert.deepStrictEqual(blockOf(ask(w).lines, SLUG).slice(2, -1), [`${GIVEN_LEAD}#5302  at Plan · needs the network (${holds.NO_READING}) · 0.08 points`]);
});

test('AC8.1: an item proved large reads at Build, proved large; the newest of two comments is the one shown', (t) => {
  const w = givenWorld(t, [
    [5302, [gbBody(5302, { need: 'large', where: 'build', words: null, points: 0.5 })]],
    [5303, [gbBody(5303, { points: 0.11 }), gbBody(5303, { where: 'build', need: 'tool', words: 'jq', points: 0.2 })]],
  ]);
  const lines = blockOf(ask(w).lines, SLUG);
  assert.deepStrictEqual(lines.slice(2, -1), [
    `${GIVEN_LEAD}#5302  at Build · proved large · 0.50 points`,
    `${GIVEN_LEAD}#5303  at Build · needs a tool that is not there (jq) · 0.20 points`,
  ]);
  assert.ok(lines[1].includes('given back 2'));
});

test('a plan given back as large reads at Plan · large, never proved large', (t) => {
  const w = givenWorld(t, [[5302, [gbBody(5302, { need: 'large', where: 'plan', words: 'the plan needs more than 8 tasks', points: 0.5 })]]]);
  assert.deepStrictEqual(blockOf(ask(w).lines, SLUG).slice(2, -1), [`${GIVEN_LEAD}#5302  at Plan · large · 0.50 points`]);
});

test('AC8.1: a comment that no longer reads as written prints the fallback', (t) => {
  const w = givenWorld(t, [[5302, [`The engine gives this item back.\n\n<!-- engine-given-back widgets#5302 network -->`]]]);
  assert.deepStrictEqual(blockOf(ask(w).lines, SLUG).slice(2, -1), [`${GIVEN_LEAD}#5302  given back (its comment no longer reads as written)`]);
});

// ---- #7028: what waits for the session lane's next pull ----
const pullWaitModule = require(path.join(LIB, 'engine', 'pull-wait'));
const pullBlockOf = (lines, repo) => { const i = lines.findIndex((l) => l.startsWith(`${pullWaitModule.HEADING} · ${repo}`)); if (i < 0) return null; const end = lines.indexOf('', i); return lines.slice(i, end < 0 ? undefined : end); };
function plantSessionClaim(w, { issue = 9, hoursAgo = 31, release = '6.0.0' } = {}) {
  const claimedAt = new Date(w.now - hoursAgo * 3600e3).toISOString();
  w.claimCommits.push({ sha: `commit-s${issue}`, blobSha: `blob-s${issue}`, message: `Claim issue #${issue}`, date: claimedAt, path: `claims/issue-${issue}.json`, content: JSON.stringify({ runId: `2026-11-29T000000-session-${issue}`, claimedAt, release }) });
  return claimedAt;
}
const twoWaiting = (t) => givenWorld(t, [[5302, [gbBody(5302)]], [5303, [gbBody(5303)]]]);

test('AC1.1 (status): engine status prints the pull block after the not-with-the-engine block', (t) => {
  const w = givenWorld(t, [[5302, [gbBody(5302)]]]);
  w.files.set('.claude-tweaks/project-card.yml', { text: readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'project-card.yml')).replace('screens: []', 'screens:\n  - src/ui/**'), sha7: '3fa9c02' });
  w.issues.set(5303, goodIssue({ number: 5303, labels: ['ready', 'size:low', 'auto:build'], body: 'A screen.\n\n### Key Files\n\n- `src/ui/page.js`\n' }));
  // #5302 is the oldest: granted 30 h back, put on ready 28 h back, given back 26 h back (the latest of the three); #5303 was granted 10 h back
  const at26 = new Date(w.now - 26 * HOUR_MS).toISOString();
  const at28 = new Date(w.now - 28 * HOUR_MS).toISOString();
  const at30 = new Date(w.now - 30 * HOUR_MS).toISOString();
  const at10 = new Date(w.now - 10 * HOUR_MS).toISOString();
  w.events_.push({ id: 900, event: 'labeled', label: { name: 'ready' }, actor: { login: 'boss', type: 'User' }, created_at: at28, number: 5302 });
  w.events_.push({ id: 901, event: 'labeled', label: { name: 'auto:build' }, actor: { login: 'build-admin', type: 'User' }, created_at: at30, number: 5302 }, { id: 902, event: 'labeled', label: { name: 'auto:build' }, actor: { login: 'build-admin', type: 'User' }, created_at: at10, number: 5303 });
  w.grants = { 5302: [{ at: at30, name: 'auto:build', by: 'build-admin' }], 5303: [{ at: at10, name: 'auto:build', by: 'build-admin' }] };
  w.comments[0].createdAt = at26;
  plantSessionClaim(w);
  const r = ask(w);
  const i = r.lines.indexOf(`not with the engine · ${SLUG}`);
  assert.deepStrictEqual(r.lines.slice(r.lines.indexOf('', i) + 1), [
    `waits for the session lane's next pull · ${SLUG}`,
    '  2 items · the oldest: #5302, given back at Plan, 26 h ago',
    `  the session lane last claimed an item here 31 h ago: #9, from plugin 6.0.0, older than this engine's ${VERSION}`,
    "  A session on that release leaves these. The engine starts no session: a pull is yours to start, or your routine's.",
    '', 'yours to do · none of these is a question', '  an edit left at Accept                     none',
  ]);
  assert.strictEqual(r.code, 0);
});

test('AC12 (status): a list that stopped at the cap ends the pull block with the same line, and a complete list does not', (t) => {
  const w = twoWaiting(t);
  plantSessionClaim(w);
  const MORE = `  the list stopped at ${resolveValue('backlog-fetch-limit', undefined)} issues; later ones are not counted`;
  const whole = pullBlockOf(ask(w).lines, SLUG);
  assert.ok(!whole.includes(MORE));
  const real = issuesModule.listOpenIssues;
  issuesModule.listOpenIssues = (...a) => ({ ...real(...a), more: true });
  t.after(() => { issuesModule.listOpenIssues = real; });
  const cut = pullBlockOf(ask(w).lines, SLUG);
  assert.deepStrictEqual(cut, [...whole, MORE]);
});

test('AC6.1 (status): the not-with-the-engine block ends with the summary line', (t) => {
  const w = twoWaiting(t);
  plantSessionClaim(w);
  const block = blockOf(ask(w).lines, SLUG);
  const summary = block[block.length - 1];
  assert.ok(summary.startsWith(`${pullWaitModule.LEAD}2 · the oldest #5302`), block.join('\n'));
  assert.ok(summary.endsWith('· the last session claim here 31 h ago'), summary);
});

test('AC5.1 (status): no item: the block is one line, and no claim is read', (t) => {
  const w = world(t);
  paths_add(w);
  plantSessionClaim(w);
  const f = fake(w);
  const r = ask(w, { github: f.github });
  assert.deepStrictEqual(pullBlockOf(r.lines, SLUG), PULL_NONE_BLOCK);
  assert.ok(!f.calls.some((a) => a.some((x) => typeof x === 'string' && x.includes('/commits?'))), 'no claims read');
});

test('AC9.1: a claims read that fails prints (could not be read: …) in place of the block\'s lines and exits 1', (t) => {
  const w = twoWaiting(t);
  w.claimCommitsDown = true;
  const r = ask(w);
  const pull = pullBlockOf(r.lines, SLUG);
  assert.strictEqual(pull.length, 2);
  assert.ok(pull[1].startsWith('  (could not be read: ') && pull[1].endsWith(')'), pull.join('\n'));
  const block = blockOf(r.lines, SLUG);
  assert.ok(block[block.length - 1].endsWith(' · the last session claim here could not be read'), block[block.length - 1]);
  assert.ok(block[block.length - 1].includes('2 · the oldest #5302'));
  assert.strictEqual(r.code, 1);
});

test('a repository with no claims-registry branch yet reads as no session claim, not as a failed read', (t) => {
  const w = twoWaiting(t);
  w.claimCommitsMissing = true;
  const r = ask(w);
  const pull = pullBlockOf(r.lines, SLUG);
  assert.ok(pull.includes('  no session has claimed an item here in the last 7 days'), pull.join('\n'));
  assert.ok(!pull.some((l) => l.includes('could not be read')));
  assert.strictEqual(r.code, 0);
});

test('AC9.2: nothing is waited for', (t) => {
  const w = twoWaiting(t);
  w.claimCommitsDown = true;
  const before = snapshot(w.dir);
  const r = ask(w);
  assert.ok(Array.isArray(r.lines)); // a synchronous return, not a promise
  assert.deepStrictEqual(snapshot(w.dir), before);
});

test('AC9.1: an issues read that fails prints the pull block\'s could-not-be-read line and exits 1', (t) => {
  const w = world(t);
  paths_add(w);
  const f = fake(w);
  const github = { ...f.github, api: (args, call) => (args[0] === 'graphql' && args.some((a) => a.includes('labels:["auto:build"')) ? { stdout: null, failure: 'network-failure', status: null, error: 'boom' } : f.github.api(args, call)) };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(pullBlockOf(r.lines, SLUG), [`${pullWaitModule.HEADING} · ${SLUG}`, '  (could not be read: open issues of acme/widgets: boom)']);
});

test('AC7.1 (status): an item\'s age is its latest of the ready put-on, the grant and the given-back comment', (t) => {
  const w = givenWorld(t, [[5302, [gbBody(5302)]]]);
  w.events_.push({ id: 900, event: 'labeled', label: { name: 'ready' }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-20T08:00:00Z', number: 5302 });
  const items = status.doorRows({ github: fake(w).github, dir: w.dir, repos: [SLUG], now: now(w), machine: MACHINE, proc: shapes.loadProcess() })[0].items;
  assert.strictEqual(items[0].since, '2026-12-20T08:00:00.000Z');
});

test('AC7.1 (status): an item the door leaves for another reason is dated by its grant, not by a given-back comment on it', (t) => {
  const w = givenWorld(t, [[5302, [gbBody(5302)]]]);
  w.issues.get(5302).body += `\n\n${MARKER}`; // the door's reason is the failing base, whatever comment stands
  w.events_.push({ id: 900, event: 'labeled', label: { name: 'ready' }, actor: { login: 'boss', type: 'User' }, created_at: '2026-11-20T08:00:00Z', number: 5302 });
  const items = status.doorRows({ github: fake(w).github, dir: w.dir, repos: [SLUG], now: now(w), machine: MACHINE, proc: shapes.loadProcess() })[0].items;
  assert.strictEqual(items[0].reason, 'failing-base');
  assert.strictEqual(items[0].givenBack, undefined); // marks 1 to 5 decide before the comments are read (door.js:348), so the door never pairs another reason with a comment
  assert.strictEqual(items[0].since, '2026-12-01T09:00:00.000Z'); // the grant, not the newer given-back comment
});

test('#7015 AC15: a --not-taken row for a scored-file item reads a scored file', (t) => {
  const w = world(t);
  paths_add(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER_LINES, sha7: 'abcdef0' });
  const stamps = require(path.join(LIB, 'engine', 'stamps')).readStamps(JSON.stringify({ v: 2, routes: { small: { hash: 'h', scored: ['src/a.js'], files: {}, runs: [] } } }));
  const release = { ...loadRelease({ process: shapes.loadProcess() }), stamps };
  const r = status.notTakenLines({ github: anyLabelList(w).github, dir: w.dir, now: now(w), machine: MACHINE, proc: shapes.loadProcess(), release });
  assert.deepStrictEqual(r.lines, ['  acme/widgets #7   a scored file']);
});

// ---- #7026: what waits for a part before it ----

const { LABELS: VOCAB } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { cardMarker } = require(path.join(LIB, 'engine', 'end'));
const WAITS_HEADING = 'waits for a part before it (neither lane takes these)';
const WIDER_LINES = 'engine-takes-small: on\nengine-takes-wider: on\n';
const HOUR_MS = 3600e3;
const DAY_MS = 24 * HOUR_MS;
const waitsOf = (lines) => { const i = lines.indexOf(WAITS_HEADING); if (i < 0) return null; const end = lines.indexOf('', i); return lines.slice(i + 1, end < 0 ? undefined : end); };
const part = (number, body, extra = {}) => goodIssue({ number, title: `Part ${number}`, body: `${body}\n\n### Key Files\n\n- \`src/a.js\`\n`, ...extra });

// Walk 2: #7003 checkpointed at Build (admit plan: a part of order #7000), its last event at 09:40; #7004 blocked by #7003; #7005 by
// #7003 and #7004; #7012 by #7010, not ready since the engine's stop card two days ago; #7021 by thn-inc/dispatch#655, held by a
// session claim three hours old. `wider`: the setting line on main.
function walkWorld(t, { wider = true } = {}) {
  const w = world(t);
  paths_add(w);
  quiet(w);
  if (wider) w.files.set('.claude-tweaks/policy.yml', { text: WIDER_LINES, sha7: 'abcdef0' });
  w.issues.set(7003, goodIssue({ number: 7003, title: 'Part 7003', labels: [VOCAB.AUTO_BUILD] }));
  const item = checkpoint.itemDir(w.dir, 'widgets', 7003);
  fs.mkdirSync(item, { recursive: true });
  checkpoint.writeCheckpoint(item, { ...JSON.parse(readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: `${SLUG}#7003`, held: null, commit: '', pushed: false, last: { station: 'build', step: 'implement', try: 1 } }, now(w)());
  checkpoint.writeAdmit(item, { order: { number: 7000, title: 'The order', body: 'The order body.' } });
  fs.appendFileSync(path.join(w.dir, 'events.jsonl'), `${JSON.stringify({ v: 1, kind: 'started', repo: SLUG, item: 7003, at: new Date(w.now - 20 * 60000).toISOString() })}\n`);
  w.issues.set(7004, part(7004, 'Blocked by #7003'));
  w.issues.set(7005, part(7005, 'Blocked by #7003\nBlocked by #7004'));
  w.issues.set(7010, goodIssue({ number: 7010, title: 'Part 7010', labels: [VOCAB.AUTO_BUILD] }));
  w.comments.push({ number: 7010, id: ++w.commentIds, login: 'engine-bot', type: 'Bot', body: `## The card\nStopped.\n${cardMarker('widgets', 7010)}`, createdAt: new Date(w.now - 2 * DAY_MS - HOUR_MS).toISOString() });
  w.issues.set(7012, part(7012, 'Blocked by #7010'));
  w.issues.set(655, goodIssue({ number: 655, title: 'Dispatch 655', repo: 'thn-inc/dispatch', labels: [] }));
  w.blobs.set('claims/issue-655.json', { content: JSON.stringify({ runId: '2026-11-30T070000-spec-655', claimedAt: new Date(w.now - 3 * HOUR_MS).toISOString(), ttlHours: 8, host: 'laptop' }), sha: 'c'.repeat(40) });
  w.issues.set(7021, part(7021, 'Blocked by thn-inc/dispatch#655'));
  return w;
}

test('AC6.1: engine status prints the waits section as walk 2 draws it', (t) => {
  const w = walkWorld(t);
  const r = ask(w);
  const working = r.lines.indexOf('working');
  assert.deepStrictEqual(r.lines.slice(working, working + 2), ['working', '  acme/widgets #7003   build · commit   at its checkpoint   a part of order #7000']);
  assert.deepStrictEqual(r.lines.slice(working + 2, working + 4), ['', WAITS_HEADING], 'the section comes right after working');
  assert.deepStrictEqual(waitsOf(r.lines), [
    '  acme/widgets #7004   waits for #7003 · with the engine, at Build since 09:40',
    '  acme/widgets #7005   waits for #7003 and #7004 · #7004 waits itself',
    '  acme/widgets #7012   waits for #7010 · with no lane for 2 days: not `ready` since a stop on 2026-11-28',
    '  acme/widgets #7021   waits for thn-inc/dispatch #655 · with the session lane, claimed 3 h ago',
  ]);
  assert.ok(!r.lines.includes('orders the engine closed'), 'not printed while closed-orders.json holds no rows');
  assert.strictEqual(r.code, 0);
});

test('the waits section: an engine claim elsewhere, a closed part, a ready part, a stop under a day and none found', (t) => {
  const w = walkWorld(t);
  w.blobs.set('claims/issue-655.json', { content: JSON.stringify({ runId: '2026-11-30T094500-engine-655', claimedAt: new Date(w.now - 15 * 60000).toISOString(), ttlHours: 8760, host: 'laptop', machine: 'other-id' }), sha: 'd'.repeat(40) });
  w.issues.get(7010).body = 'Not ready.';
  w.comments[w.comments.length - 1].createdAt = new Date(w.now - 5 * HOUR_MS).toISOString();
  w.issues.set(7030, goodIssue({ number: 7030, title: 'Part 7030', state: 'CLOSED', stateReason: 'NOT_PLANNED', labels: [VOCAB.AUTO_BUILD] }));
  w.issues.set(7031, part(7031, 'Blocked by #7030'));
  w.issues.set(7040, goodIssue({ number: 7040, title: 'Part 7040', labels: [VOCAB.READY] }));
  w.issues.set(7041, part(7041, 'Blocked by #7040'));
  w.issues.set(7050, goodIssue({ number: 7050, title: 'Part 7050', labels: [] }));
  w.issues.set(7051, part(7051, 'Blocked by #7050\nBlocked by #7004'));
  const r = ask(w);
  assert.deepStrictEqual(waitsOf(r.lines).slice(2), [
    '  acme/widgets #7012   waits for #7010 · with no lane since today: not `ready` since a stop on 2026-11-30',
    '  acme/widgets #7021   waits for thn-inc/dispatch #655 · with the engine on another machine, claimed 15 min ago',
    '  acme/widgets #7031   waits for #7030 · closed without a merged pull request',
    '  acme/widgets #7041   waits for #7040 · with no lane yet: `ready`, not claimed',
    '  acme/widgets #7051   waits for #7050 and #7004 · #7004 waits itself',
  ]);
  w.issues.get(7051).body = 'Blocked by #7050\nBlocked by #7040\n\n### Key Files\n\n- `src/a.js`\n';
  assert.strictEqual(waitsOf(ask(w).lines)[6], '  acme/widgets #7051   waits for #7050 and #7040 · #7050 with no lane: not `ready`', 'no case-4 ref: the first is placed, and named');
});

test('the ref list joins A, A and B, A, B and C, and shows owner/name#N as owner/name #N', () => {
  assert.strictEqual(status.refsText(['#1']), '#1');
  assert.strictEqual(status.refsText(['#1', 'o/r#2']), '#1 and o/r #2');
  assert.strictEqual(status.refsText(['#1', '#2', 'o/r#3 (state unreadable)']), '#1, #2 and o/r #3 (state unreadable)');
});

test('a cycle prints one hop and ends', (t) => {
  const w = world(t);
  paths_add(w);
  quiet(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER_LINES, sha7: 'abcdef0' });
  w.issues.set(20, part(20, 'Blocked by #21'));
  w.issues.set(21, part(21, 'Blocked by #20'));
  const r = ask(w);
  assert.deepStrictEqual(waitsOf(r.lines), ['  acme/widgets #20   waits for #21 · #21 waits itself', '  acme/widgets #21   waits for #20 · #20 waits itself']);
  assert.strictEqual(r.code, 0);
});

test('a blocking issue in a repository with no token reads state unknown', (t) => {
  const w = world(t, { hub: true });
  paths_add(w);
  quiet(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER_LINES, sha7: 'abcdef0' });
  w.issues.set(655, goodIssue({ number: 655, title: 'Dispatch 655', repo: 'thn-inc/dispatch', labels: [] }));
  w.issues.set(30, part(30, 'Blocked by thn-inc/dispatch#655'));
  const r = ask(w);
  assert.deepStrictEqual(waitsOf(r.lines), ['  acme/widgets #30   waits for thn-inc/dispatch #655 (state unreadable) · state unknown']);
  assert.strictEqual(r.code, 1);
});

test('a read of the blocking issue that fails reads state unknown, and the code is 1', (t) => {
  const w = walkWorld(t);
  w.mergedReadsDown = true; // the blocker's merged-state read fails
  const r = ask(w);
  assert.strictEqual(waitsOf(r.lines)[2], '  acme/widgets #7012   waits for #7010 (state unreadable) · state unknown');
  assert.strictEqual(r.code, 1);
});

test('a read made to place a readable blocker that fails (its stop card\'s comments) reads state unknown, and the code is 1', (t) => {
  const w = walkWorld(t);
  w.issues.delete(7); // #7017: the door reads an undecided item's comments for its given-back mark, so the world's ready #7 would fail its block first
  w.commentReadsDown = true;
  const r = ask(w);
  assert.strictEqual(waitsOf(r.lines)[2], '  acme/widgets #7012   waits for #7010 · state unknown');
  assert.strictEqual(r.code, 1);
});

test('a stop card a later stop edited dates the wait from its last edit, not its first post', (t) => {
  const w = walkWorld(t);
  w.comments[w.comments.length - 1].updatedAt = new Date(w.now - 5 * HOUR_MS).toISOString(); // posted two days ago, edited by today's stop
  assert.strictEqual(waitsOf(ask(w).lines)[2], '  acme/widgets #7012   waits for #7010 · with no lane since today: not `ready` since a stop on 2026-11-30');
});

test('a blocker line naming a part not filed yet waits as not filed yet, no state unknown: the code stays 0', (t) => {
  const w = world(t);
  paths_add(w);
  quiet(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER_LINES, sha7: 'abcdef0' });
  w.issues.set(40, part(40, 'Blocked by: the engine part (left for acme/widgets)'));
  const r = ask(w);
  assert.deepStrictEqual(waitsOf(r.lines), ['  acme/widgets #40   waits for the engine part (left for acme/widgets) · not filed yet']);
  assert.strictEqual(r.code, 0);
});

test('with the setting line absent no waits section is printed', (t) => {
  const w = walkWorld(t, { wider: false });
  const r = ask(w);
  assert.strictEqual(r.lines.indexOf(WAITS_HEADING), -1);
  assert.ok(!r.lines.some((l) => l.includes(' waits for ') && !l.includes("next pull")), r.lines.join('\n'));
});

test('an engine claim of this machine with no checkpoint here is with the engine on this machine', (t) => {
  const w = walkWorld(t);
  w.blobs.set('claims/issue-655.json', { content: JSON.stringify({ runId: '2026-11-30T093000-engine-655', claimedAt: new Date(w.now - 30 * 60000).toISOString(), ttlHours: 8760, host: MACHINE }), sha: 'e'.repeat(40) }); // a claim with no id: its host (this machine's name) decides
  assert.strictEqual(waitsOf(ask(w).lines)[3], '  acme/widgets #7021   waits for thn-inc/dispatch #655 · with the engine on this machine, claimed 30 min ago');
});

test('an unreadable ref beside the placed one is said after it, and the code is 1', (t) => {
  const w = walkWorld(t);
  w.issues.set(7060, part(7060, 'Blocked by #7004\nBlocked by #99999999999'));
  const r = ask(w);
  assert.strictEqual(waitsOf(r.lines)[4], '  acme/widgets #7060   waits for #7004 and #99999999999 (state unreadable) · #7004 waits itself · #99999999999 (state unreadable) state unknown');
  assert.strictEqual(r.code, 1);
});

test('a ref placed for two items is read once in a status call, and again in the next call', (t) => {
  const w = walkWorld(t);
  w.issues.set(7040, goodIssue({ number: 7040, title: 'Part 7040', labels: [VOCAB.READY] }));
  w.issues.set(7041, part(7041, 'Blocked by #7040'));
  w.issues.set(7042, part(7042, 'Blocked by #7040'));
  const rows = waitsOf(ask(w).lines);
  assert.deepStrictEqual(rows.slice(-2), ['  acme/widgets #7041   waits for #7040 · with no lane yet: `ready`, not claimed', '  acme/widgets #7042   waits for #7040 · with no lane yet: `ready`, not claimed']);
  assert.strictEqual(w.reads.filter((x) => x === 'issue 7040').length, 1);
  ask(w);
  assert.strictEqual(w.reads.filter((x) => x === 'issue 7040').length, 2, 'nothing is kept across calls');
});

test('a blocker in another repository has its claim and issue read through github.for(that repository)', (t) => {
  const w = world(t);
  paths_add(w);
  quiet(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER_LINES, sha7: 'abcdef0' });
  w.issues.set(655, goodIssue({ number: 655, title: 'Dispatch 655', repo: 'thn-inc/dispatch', labels: [VOCAB.READY] }));
  w.issues.set(30, part(30, 'Blocked by thn-inc/dispatch#655'));
  const base = fake(w).github;
  const theirs = w.makeGithub(claim, 'thn-inc/dispatch');
  const seen = [];
  const sibling = { ...theirs, api: (args, call) => { seen.push(call); return theirs.api(args, call); }, issue: (slug, n) => { seen.push(`issue ${slug}#${n}`); return theirs.issue(slug, n); } };
  const dispatchArgs = (args) => args.some((a) => /thn-inc\/dispatch|owner=thn-inc/.test(String(a)));
  const github = {
    ...base,
    api: (args, call) => { if (dispatchArgs(args)) throw new Error(`the base client read thn-inc/dispatch: ${args.join(' ')}`); return base.api(args, call); },
    issue: (slug, n) => { if (slug === 'thn-inc/dispatch') throw new Error('the base client read the issue of thn-inc/dispatch'); return base.issue(slug, n); },
    for: (repo) => (repo === 'thn-inc/dispatch' ? sibling : base.for(repo)),
  };
  const r = ask(w, { github });
  assert.deepStrictEqual(waitsOf(r.lines), ['  acme/widgets #30   waits for thn-inc/dispatch #655 · with no lane yet: `ready`, not claimed']);
  assert.ok(seen.includes('read the claim'), seen.join(', '));
  assert.ok(seen.includes('issue thn-inc/dispatch#655'), seen.join(', '));
  assert.strictEqual(r.code, 0);
});

// ---- #7026: engine status --order N ----

const ORDER_HEAD = (k) => `order #7000 · ${k} parts · the door's verdict today`;
const orderCard = () => readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'project-card.yml')).replace('screens: []', 'screens:\n  - src/ui/**');
const keyed = (...files) => files.map((f) => `- \`${f}\``).join('\n');
const sized = (number, size, body, files, extra = {}) => goodIssue({ number, title: `Part ${number}`, body: `${body}\n\n### Key Files\n\n${keyed(...files)}\n`, parent: 7000, labels: [VOCAB.READY, VOCAB.AUTO_BUILD, `size:${size}`], ...extra });

// An order #7000 of eight parts, the policy line on main and a card with a screen path and the engine's own guarded paths.
function orderWorld(t) {
  const w = world(t);
  paths_add(w);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER_LINES, sha7: 'abcdef0' });
  w.files.set(CARD, { text: orderCard(), sha7: '3fa9c02' });
  w.issues.set(7000, goodIssue({ number: 7000, title: 'The order', subIssues: 8, labels: [] }));
  w.issues.set(7001, sized(7001, 'low', 'Small.', ['src/a.js']));
  w.issues.set(7002, sized(7002, 'low', 'No key files named.', []));
  w.issues.set(7003, sized(7003, 'medium', 'Medium, guarded.', ['plugin/bin/engine.js']));
  w.issues.set(7004, sized(7004, 'low', 'Blocked by #7003', ['plugin/bin/lib/engine/door.js']));
  w.issues.set(7005, sized(7005, 'low', 'Blocked by #7003\nBlocked by #7004', ['src/ui/page.js']));
  w.issues.set(7006, sized(7006, 'low', 'Closed.', ['src/a.js'], { state: 'CLOSED' }));
  w.issues.set(7007, sized(7007, 'low', 'Closed.', ['src/a.js'], { state: 'CLOSED', stateReason: 'NOT_PLANNED' }));
  w.issues.set(7008, sized(7008, 'low', 'Not ready.', ['src/a.js'], { labels: [VOCAB.AUTO_BUILD, 'size:low'] }));
  return w;
}
const orderOf = (w, extra = {}) => status.orderLines({ dir: w.dir, github: w.github, now: now(w), machine: MACHINE, proc: shapes.loadProcess(), slug: SLUG, number: 7000, ...extra });

test('AC7.1: engine status --order 7000 prints the door verdict for every part, grouped as walk 2 draws it', (t) => {
  const w = orderWorld(t);
  w.issues.delete(7006); w.issues.delete(7007); w.issues.delete(7008); w.issues.delete(7002);
  w.issues.get(7000).subIssues = 4;
  const r = orderOf(w);
  assert.deepStrictEqual(r.lines, [
    ORDER_HEAD(4),
    "  the engine's              #7001 small · #7004 small, waits for #7003",
    "  the session lane's        #7003 medium · #7005 a screen path, waits for #7003 and #7004",
    '  will stop at Merge        #7003 and #7004 name a guarded path in their key files: yours to read',
  ]);
  assert.strictEqual(r.code, 0);
});

test('a closed part and a not-ready part are listed under the lane they would get, with merged / not ready', (t) => {
  const w = orderWorld(t);
  w.issues.set(7009, sized(7009, 'low', 'No grant.', ['src/a.js'], { labels: [VOCAB.READY, 'size:low'] }));
  w.issues.get(7000).subIssues = 9;
  const r = orderOf(w);
  assert.deepStrictEqual(r.lines.slice(0, 2), [ORDER_HEAD(9), "  the engine's              #7001 small · #7002 small, names no key files · #7004 small, waits for #7003 · #7006 small, merged · #7007 small, closed · #7008 small, not ready · #7009 small, no grant"]);
  assert.strictEqual(r.code, 0);
});

test('a claimed part is listed with claimed', (t) => {
  const w = orderWorld(t);
  w.blobs.set('claims/issue-7001.json', { content: JSON.stringify({ runId: '2026-11-30T070000-spec-7001', claimedAt: new Date(w.now - 3 * HOUR_MS).toISOString(), ttlHours: 8, host: 'laptop' }), sha: 'c'.repeat(40) });
  const line = orderOf(w).lines[1];
  assert.ok(line.includes('#7001 small, claimed · '), line);
});

test('AC8.2: --order on an issue with no sub-issues prints the not-an-order line and exits 1; a missing issue says so', (t) => {
  const w = orderWorld(t);
  assert.deepStrictEqual(orderOf(w, { number: 7001 }), { lines: ['#7001 is not an order: it has no parts'], code: 1 });
  assert.deepStrictEqual(orderOf(w, { number: 9999 }), { lines: ['#9999: no such issue'], code: 1 });
});

test('a failed read of the parts says so with its message, and a part whose read fails is listed as could not be read', (t) => {
  const w = orderWorld(t);
  const down = { ...w.github, api: (args, call) => { if (args.some((a) => /subIssues/.test(String(a)))) throw new claim.GithubError('the parts', 'HTTP 502'); return w.github.api(args, call); } };
  const r = orderOf(w, { github: down });
  assert.strictEqual(r.code, 1);
  assert.match(r.lines[0], /^order #7000 could not be read \(.*HTTP 502/);
  const one = { ...w.github, issue: (slug, n) => { if (n === 7001) throw new claim.GithubError('issue', 'HTTP 502'); return w.github.issue(slug, n); } };
  const p = orderOf(w, { github: one });
  assert.strictEqual(p.code, 1);
  assert.ok(p.lines[2].includes('#7001 could not be read'), p.lines[2]);
  assert.ok(!p.lines[1].includes('#7001'), 'not under the engine');
});

test('a part in another repository is labelled owner/name #N and read through that repository\'s client', (t) => {
  const w = orderWorld(t);
  w.issues.set(655, sized(655, 'low', 'Elsewhere.', ['src/a.js'], { repo: 'thn-inc/dispatch', parent: 7000 }));
  w.issues.get(7000).subIssues = 9;
  const theirs = w.makeGithub(claim, 'thn-inc/dispatch');
  const seen = [];
  const github = { ...w.github, for: (repo) => (repo === 'thn-inc/dispatch' ? { ...theirs, issue: (slug, n) => { seen.push(`${slug}#${n}`); return theirs.issue(slug, n); } } : w.github.for(repo)) };
  const r = orderOf(w, { github });
  assert.ok(r.lines[1].includes('thn-inc/dispatch #655 small'), r.lines[1]);
  assert.deepStrictEqual(seen, ['thn-inc/dispatch#655']);
  assert.strictEqual(orderOf(w, { github, longForm: true }).lines[0], 'order acme/widgets #7000 · 9 parts · the door\'s verdict today');
});

test('AC8.3: engine status --order makes no write to GitHub and no file in the engine folder', async (t) => {
  const w = orderWorld(t);
  const before = snapshot(w.dir);
  const seen = [];
  const c = cli(w, { createGithub: () => ({ ...w.github, api: (args, call) => { seen.push(args); return w.github.api(args, call); } }) });
  assert.strictEqual(await engine.run(['status', '--order', '7000'], c.deps), 0, c.out.join(''));
  assert.ok(c.out[0].startsWith('order #7000 · 8 parts'), c.out[0]);
  assert.deepStrictEqual(w.writes, []);
  assert.deepStrictEqual(w.created, []);
  assert.ok(seen.length > 0);
  assert.ok(!seen.some((a) => a.some((x, i) => /^(-X|--method)$/.test(String(x)) && /^(POST|PATCH|PUT|DELETE)$/i.test(String(a[i + 1])))), 'only reads');
  assert.deepStrictEqual(snapshot(w.dir), before);
});

test('a part in a repository with no token is listed as could not be read', async (t) => {
  const w = orderWorld(t);
  w.issues.set(655, sized(655, 'low', 'Elsewhere.', ['src/a.js'], { repo: 'thn-inc/dispatch', parent: 7000 }));
  w.issues.get(7000).subIssues = 9;
  const noCred = { ...w.github, for: (repo) => { if (repo === 'thn-inc/dispatch') throw new claim.NoCredentialError('no token for thn-inc/dispatch'); return w.github.for(repo); } };
  const r = orderOf(w, { github: noCred });
  assert.strictEqual(r.code, 1);
  assert.ok(r.lines[2].includes('thn-inc/dispatch #655 could not be read'), r.lines[2]);
});

test('a part held by this machine\'s own claim is listed with claimed too', (t) => {
  const w = orderWorld(t);
  w.blobs.set('claims/issue-7001.json', { content: JSON.stringify({ runId: '2026-11-30T093000-engine-7001', claimedAt: new Date(w.now - 30 * 60000).toISOString(), ttlHours: 8760, host: MACHINE }), sha: 'e'.repeat(40) });
  const line = orderOf(w).lines[1];
  assert.ok(line.includes('#7001 small, claimed · '), line);
});

test('a policy file that cannot be read lists that repository\'s parts as could not be read, never as today\'s verdicts, and the code is 1', (t) => {
  const w = orderWorld(t);
  w.files.set('.claude-tweaks/policy.yml', { text: WIDER_LINES, sha7: 'abcdef0', down: true });
  const r = orderOf(w);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.lines[1], "  the engine's              none");
  assert.ok(r.lines[2].includes('#7001 could not be read · #7002 could not be read'), r.lines[2]);
});

test('a closed part whose merged state cannot be read says so, and the code is 1', (t) => {
  const w = orderWorld(t);
  const down = (c) => ({ ...c, api: (args, call) => { if (args.some((a) => /closedByPullRequestsReferences/.test(String(a)))) return { stdout: '', failure: 'network-failure', status: null }; return c.api(args, call); } });
  const g = { ...down(w.github), for: (repo) => down(w.github.for(repo)) }; // mergedState reads through github.for
  const r = orderOf(w, { github: g });
  assert.ok(r.lines[1].includes('#7006 small, merged state could not be read'), r.lines[1]);
  assert.ok(r.lines[1].includes('#7007 small, merged state could not be read'), r.lines[1]);
  assert.strictEqual(r.code, 1);
});

test('an open part that is not ready still shows the blocker it will meet', (t) => {
  const w = orderWorld(t);
  w.issues.set(7008, sized(7008, 'low', 'Not ready.\nBlocked by #7003', ['src/a.js'], { labels: [VOCAB.AUTO_BUILD, 'size:low'] }));
  const line = orderOf(w).lines[1];
  assert.ok(line.includes('#7008 small, not ready, waits for #7003'), line);
});

test('a blocker whose state cannot be read, on a ready part or a not-ready one, makes the code 1', (t) => {
  const w = orderWorld(t);
  w.issues.set(7008, sized(7008, 'low', 'Not ready.\nBlocked by #99999999999', ['src/a.js'], { labels: [VOCAB.AUTO_BUILD, 'size:low'] }));
  const r = orderOf(w);
  assert.ok(r.lines[1].includes('#7008 small, not ready, waits for #99999999999 (state unreadable)'), r.lines[1]);
  assert.strictEqual(r.code, 1);
  const x = orderWorld(t);
  x.issues.set(7004, sized(7004, 'low', 'Blocked by #99999999999', ['src/a.js']));
  const ready = orderOf(x);
  assert.ok(ready.lines.join('\n').includes('#7004 small, waits for #99999999999 (state unreadable)'), ready.lines.join('\n'));
  assert.strictEqual(ready.code, 1);
});

test('a project card the door cannot use makes every part read as could not be read, and the code is 1', (t) => {
  const w = orderWorld(t);
  w.files.set(CARD, { text: 'not: [a card', sha7: '3fa9c02' });
  const r = orderOf(w);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.lines[1], "  the engine's              none");
  assert.ok(r.lines[2].includes('#7001 could not be read') && r.lines[2].includes('#7008 could not be read'), r.lines[2]);
});

test('--order: a blocker line naming a part not filed yet still holds the part, and the code stays 0', (t) => {
  const w = orderWorld(t);
  w.issues.set(7004, sized(7004, 'low', 'Blocked by: the engine part (left for acme/widgets)', ['src/a.js']));
  const r = orderOf(w);
  assert.ok(r.lines[1].includes('#7004 small, waits for the engine part (left for acme/widgets)'), r.lines[1]);
  assert.strictEqual(r.code, 0);
});

test('--order: a grant is counted with the permissions of the part\'s own repository: an admin of one repository is no admin of another', (t) => {
  const w = orderWorld(t);
  w.issues.set(655, sized(655, 'low', 'Elsewhere.', ['src/a.js'], { repo: 'thn-inc/dispatch', parent: 7000 }));
  w.issues.get(7000).subIssues = 9;
  const theirs = w.makeGithub(claim, 'thn-inc/dispatch');
  const asked = [];
  // every account reads in thn-inc/dispatch, build-admin (who put auto:build on) included
  const readOnly = { ...theirs, api: (args, call) => { if (/\/collaborators\/[^/]+\/permission$/.test(String(args[0]))) { asked.push(args[0]); return { stdout: JSON.stringify({ permission: 'read', role_name: 'read' }), failure: null, status: null }; } return theirs.api(args, call); } };
  const github = { ...w.github, for: (repo) => (repo === 'thn-inc/dispatch' ? readOnly : w.github.for(repo)) };
  const r = orderOf(w, { github });
  assert.ok(r.lines[1].startsWith("  the engine's              #7001 small · "), r.lines[1]);
  assert.ok(r.lines[1].includes('thn-inc/dispatch #655 small, no grant'), r.lines[1]);
  assert.ok(asked.length > 0 && asked.every((p) => p.startsWith('repos/thn-inc/dispatch/')), asked.join(', '));
});

// ---- the failing-base block (#7000) ----
const bases = require(path.join(LIB, 'engine', 'base-state'));
const BASE_A = 'a0f99e60123456789abcdef0123456789abcdef0';
const BASE_F = 'f3c2d100123456789abcdef0123456789abcdef0';
const BASE_TESTS = Array.from({ length: 11 }, (_, i) => `not ok ${i + 1} - tests/x${i}.test.js`);
const failingEntry = (extra) => ({ since: '2026-12-14T09:00:00.000Z', base: BASE_A, changed: 'main', failure: 'tests', lastPassed: BASE_F, tests: BASE_TESTS,
  machineThen: null, machineNow: null, mainTestedAt: null, mainHead: BASE_A, triedAt: null, lastPassedRun: null, rejudge: false, ...extra });
function failingBase(w, failing, repo = SLUG) {
  fs.writeFileSync(path.join(w.dir, 'bases.json'), JSON.stringify({ v: 1, repos: { [repo]: { lastPass: null, failing } } }));
  bases.syncWaits({ dir: w.dir, now: new Date(w.now), account: 'engine-bot' });
}
const baseItem = (w, number, patch = {}) => {
  const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', 'engine', 'examples', 'checkpoint.json'), 'utf8'));
  const folder = checkpoint.itemDir(w.dir, SLUG.split('/')[1], number);
  fs.mkdirSync(folder, { recursive: true });
  checkpoint.writeCheckpoint(folder, { ...example, item: `${SLUG}#${number}`, ending: null, ...patch }, () => new Date(w.now));
};

test('AC9.2: a failing state where main changed prints exactly the walk 4b lines, and no setup line for its wait', (t) => {
  const w = world(t);
  failingBase(w, failingEntry());
  assert.ok(JSON.parse(readText(path.join(w.dir, 'waiting.json')))[`base:${SLUG}`], 'the wait is open');
  const { floor } = quietFloor(w);
  assert.deepStrictEqual(floor, [
    `setup · ${SLUG}: main at a0f99e6 fails 11 tests on this machine`,
    '  the last base that passed here, f3c2d10, still passes: main changed',
    '  the engine starts no visit in this repository · 0 items keep their place, with no question',
    '  it tests main again after every merge, and every hour',
  ]);
});

test('a failing state with an issue prints the issue line', (t) => {
  const w = world(t);
  failingBase(w, failingEntry({ issue: 6990 }));
  assert.deepStrictEqual(quietFloor(w).floor, [
    `setup · ${SLUG}: main at a0f99e6 fails 11 tests on this machine`,
    '  the last base that passed here, f3c2d10, still passes: main changed',
    '  issue #6990 is filed · add `ready` and the grant, and the session lane builds the fix at its next pull',
    '  the engine starts no visit in this repository · 0 items keep their place, with no question',
    '  it tests main again after every merge, and every hour',
  ]);
});

test('AC10.6: a failing state where the machine changed prints the machine block', (t) => {
  const w = world(t);
  const then = { git: '2.47.1', system: '27.2', node: '22.1.0', at: '2026-12-14T09:00:00.000Z' };
  failingBase(w, failingEntry({ changed: 'machine', lastPassedRun: { tests: 11, same: true }, machineThen: then, machineNow: { git: '2.48.0', system: '27.3', node: '22.1.0' } }));
  assert.deepStrictEqual(quietFloor(w).floor, [
    `setup · ${SLUG}: main at a0f99e6 fails 11 tests on this machine`,
    '  the last base that passed here, f3c2d10, fails the same 11 now: this machine changed, not main',
    '  differs from the last pass, on 2026-12-14: git 2.47.1 → 2.48.0 · the system 27.2 → 27.3',
    '  the engine starts no visit in this repository until a base passes here · it tries again every hour',
  ]);
});

test('AC11.2: a failing install gives the install first line', (t) => {
  const w = world(t);
  failingBase(w, failingEntry({ failure: 'install', tests: [] }));
  assert.strictEqual(quietFloor(w).floor[0], `setup · ${SLUG}: main at a0f99e6 fails its install step on this machine`);
});

test('AC12.2: the count is the items held in that repository, not ended or removed ones', (t) => {
  const w = world(t);
  baseItem(w, 1);
  baseItem(w, 2, { held: { reason: 'question', text: '' } });
  baseItem(w, 3, { ending: { reason: 'merged', commented: true } });
  failingBase(w, failingEntry());
  assert.strictEqual(bases.itemsHeld(w.dir, SLUG), 2);
  assert.ok(quietFloor(w).floor.includes('  the engine starts no visit in this repository · 2 items keep their place, with no question'));
});

test('each failing repository prints its block, sorted by repository; the block is a floor line, not "setup: complete"', (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.dir, 'bases.json'), JSON.stringify({ v: 1, repos: { 'zed/z': { lastPass: null, failing: failingEntry() }, 'acme/a': { lastPass: null, failing: failingEntry({ failure: 'install', tests: [] }) }, 'ok/ok': { lastPass: null, failing: null } } }));
  const { floor } = quietFloor(w);
  const heads = floor.filter((l) => l.startsWith('setup · '));
  assert.deepStrictEqual(heads, ['setup · acme/a: main at a0f99e6 fails its install step on this machine', 'setup · zed/z: main at a0f99e6 fails 11 tests on this machine']);
  assert.ok(!floor.includes('setup: complete'));
});

test('status prints the block and writes nothing', (t) => {
  const w = world(t);
  failingBase(w, failingEntry());
  quiet(w);
  const before = snapshot(w.dir);
  ask(w);
  assert.deepStrictEqual(snapshot(w.dir), before);
});

test('#7021: a medium item at the workspace shows plan · write as its next step', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  const cp = w.cp();
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, worker: null, engine: null, route: 'medium', last: { ...cp.last, station: 'schedule', step: 'workspace', try: 0 } }, now(w));
  assert.deepStrictEqual(parts(ask(w)).sections.slice(0, 2), ['working', '  acme/widgets #7   plan · write   at its checkpoint']);
});

test('#7022: a medium item at the plan check, a split or the first task shows that step as its next step', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  const cp = w.cp();
  const at = (last, extra) => {
    checkpoint.writeCheckpoint(w.itemDir, { ...cp, worker: null, engine: null, route: 'medium', ends: [], ...extra, last: { ...cp.last, ...last } }, now(w));
    return parts(ask(w)).sections[1];
  };
  assert.strictEqual(at({ station: 'plan', step: 'write', try: 1 }, { planState: 'written' }), '  acme/widgets #7   plan · check   at its checkpoint');
  assert.strictEqual(at({ station: 'plan', step: 'split', try: 0 }, { splitting: 2 }), '  acme/widgets #7   plan · split   at its checkpoint');
  assert.strictEqual(at({ station: 'plan', step: 'check', try: 0 }, {}), '  acme/widgets #7   build · task   at its checkpoint');
});

test('AC10.1: engine status prints the orders the engine closed as walk 2 draws them', (t) => {
  const w = world(t);
  orderClose.recordClosed(w.dir, { repo: 'thn-inc/claude-tweaks', number: 6980, parts: 5, closedAt: '2026-12-15T10:00:00.000Z' });
  const r = ask(w);
  const at = r.lines.indexOf('orders the engine closed');
  assert.ok(at > 0, r.lines.join('\n'));
  assert.deepStrictEqual(r.lines.slice(at - 1, at + 2), ['', 'orders the engine closed', '  thn-inc/claude-tweaks #6980   5 of 5 parts merged · closed 2026-12-15']);
  assert.ok(r.lines.indexOf('working') < at, 'after working');
});

test('#7027: the orders section comes right after the waits section', (t) => {
  const w = walkWorld(t);
  orderClose.recordClosed(w.dir, { repo: 'thn-inc/claude-tweaks', number: 6980, parts: 5, closedAt: '2026-12-15T10:00:00.000Z' });
  const r = ask(w);
  const waitsAt = r.lines.indexOf(WAITS_HEADING);
  const closedAt = r.lines.indexOf('orders the engine closed');
  assert.ok(waitsAt > 0 && closedAt > waitsAt, r.lines.join('\n'));
  const between = r.lines.slice(waitsAt + 1, closedAt - 1);
  assert.ok(between.every((l) => l.startsWith('  ')), 'only the waits rows between the two headings');
  assert.strictEqual(r.lines[closedAt - 1], '');
});

test('#7027: no orders section for a broken closed-orders.json', (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.dir, 'closed-orders.json'), 'not json');
  assert.ok(!ask(w).lines.includes('orders the engine closed'));
});
