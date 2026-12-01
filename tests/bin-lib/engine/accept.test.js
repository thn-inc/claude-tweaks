'use strict';
// The Accept station (#6387): the acceptance question posted on the closed issue, and the waiting pass, over the engine world
// (real git, fake GitHub).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { world, runWith, cardText } = require('./engine-world');

const PR = 50;
const MARK = '<!-- engine-accept';
const edit = () => ({
  act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// the change\n'); },
  card: cardText('done'),
});
const atAccept = (s, cp) => (checkpoint.phaseOf(cp) === 'accept' ? { end: 'at-accept' } : null);
const questions = (w) => w.comments.filter((c) => c.body.includes(MARK));
const helds = (w) => w.events().filter((e) => e.kind === 'held');
const writeCp = (w, patch) => fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), ...patch }));
const run = (w, { ctx, deps } = {}) => accept.runAccept(makeState({ ctx: w.ctx(ctx), deps: w.deps(deps) }), w.cp(), {});

// An item taken through Build, Test, Review and Merge for real, stopped where Accept begins; the squash is planted as a
// real commit on trunk and recorded as the merge commit, and the issue is closed, as the merge leaves it.
async function toAccept(t, opts = {}) {
  const { reviewReply, ...worldOpts } = opts;
  const w = world(t, { labelsTrack: true, untilMerge: false, ghCap: 2000, ...worldOpts });
  w.queue.push(edit());
  if (reviewReply) w.reviewQueue.push({ reply: reviewReply });
  const r = await runWith(w, runItem, { deps: { beforeStep: atAccept } });
  assert.ok(['merged', 'at-accept'].includes(r.end), JSON.stringify(r));
  assert.strictEqual(w.overCap, false);
  const l = w.cp().last;
  assert.strictEqual(`${l.station} · ${l.step}`, 'merge · clean-up');
  fs.appendFileSync(path.join(w.seed, 'src', 'a.js'), '// the change\n');
  w.sh(w.seed, 'commit', '-am', 'Do a thing (#7)');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  const mergeCommit = w.sh(w.seed, 'rev-parse', 'HEAD');
  writeCp(w, { mergeCommit });
  w.issues.get(7).state = 'CLOSED';
  w.lines.length = 0;
  w.reads.length = 0; // Merge reads the issue's labels through github.issue; Accept never does
  return { w, mergeCommit, sha7: mergeCommit.slice(0, 7) };
}

const ANSWER_BLOCK = [
  'Your verdict, as the first line of a comment on this issue:',
  '  /answer accept              the item is done',
  '  /answer change <note>       the issue is opened again; back to Build with your note, on a fresh branch from main;',
  '                              a second pull request follows',
  '  /answer take-out <note>     the engine reverts the merge through a pull request, opens the issue again,',
  '                              removes `ready`, and the item returns to Shape',
  'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
];

test('AC1.1: the question names the pull request, the merge commit and the diff link, and says the change is already on main', async (t) => {
  const { w, sha7 } = await toAccept(t);
  const r = await run(w);
  assert.deepStrictEqual(r, { end: 'merged', reason: null, text: `merged as ${sha7} (pull request #${PR}); acceptance is asked on the issue` });
  const qs = questions(w);
  assert.strictEqual(qs.length, 1);
  const lines = qs[0].body.split('\n');
  assert.deepStrictEqual(lines.slice(0, 2), [
    `Built by the engine and already on main: pull request #${PR}, merged as ${sha7}`,
    `  https://github.test/acme/widgets/pull/${PR}/files`,
  ]);
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-accept widgets#7 q1 -->');
  // the Merge that ran here recorded the guarded files of its diff (#6387): none (a checkpoint from before says "not recorded", below)
  assert.ok(lines.includes('Guarded files: none touched.'), qs[0].body);
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  const held = helds(w);
  assert.strictEqual(held.length, 1);
  assert.deepStrictEqual([held[0].station, held[0].step, held[0].reason, held[0].text], ['accept', 'ask', 'accept', qs[0].body]);
  const cp = w.cp();
  assert.deepStrictEqual(cp.question, { id: qs[0].id, kind: 'accept', offers: ['accept', 'change', 'take-out'], where: { station: 'accept', step: 'ask' } });
  assert.strictEqual(cp.asked, 1);
  assert.ok(w.lines.includes('#7  accept               asked on https://github.test/acme/widgets/issues/7'), w.lines.join('\n'));
  assert.ok(!w.reads.includes('issue 7'), 'the issue is read through its labels and comments, never github.issue');
});

test('the answer block is storyboard 9\'s, character for character', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  const from = lines.indexOf(ANSWER_BLOCK[0]);
  assert.ok(from > 0, lines.join('\n'));
  assert.strictEqual(lines[from - 1], '');
  assert.deepStrictEqual(lines.slice(from, from + ANSWER_BLOCK.length), ANSWER_BLOCK);
  assert.strictEqual(lines.length, from + ANSWER_BLOCK.length + 1, 'the marker line follows the block');
});

test('AC6.1: a reviewer reading of yes is the question\'s first line, labelled a model\'s reading', async (t) => {
  const reviewReply = JSON.stringify({
    readings: { instruction: { yes: false, why: 'none seen' }, sensitive: { yes: true, why: 'the retry now holds the claim lock across the network call.' }, asked: 'what the item asked for' },
    findings: [], verdicts: {},
  });
  const { w } = await toAccept(t, { reviewReply });
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  assert.deepStrictEqual(lines.slice(0, 3), [
    'The reviewer reads this change as touching something sensitive: "the retry now holds the claim lock across the network call."',
    '  That is a model\'s reading and not a check. Nothing was held for it.',
    `Built by the engine and already on main: pull request #${PR}, merged as ${w.cp().mergeCommit.slice(0, 7)}`,
  ]);
  assert.ok(lines.includes('The reviewer\'s readings, a model\'s and not a check: changes no instruction an agent follows · touches something sensitive.'), lines.join('\n'));
});

test('with both readings no, the question starts with what was built', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  assert.ok(lines[0].startsWith('Built by the engine'), lines[0]);
  assert.ok(lines.includes('The reviewer\'s readings, a model\'s and not a check: changes no instruction an agent follows · touches nothing sensitive.'));
});

test('the route, changes, decisions, review notes, filed defects and guarded files come from the events, the card, the findings and the diff', async (t) => {
  const { w } = await toAccept(t);
  const readings = { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'what the item asked for' };
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({
    v: 1, readings, findings: [
      { id: 'f1', inside: true, ship: true, where: 'src/a.js:1', text: 'the name could say more, as #12 asks; ask @someone.', state: 'listed' },
      { id: 'f2', inside: false, ship: false, where: 'src/b.js:3', text: 'an off-by-one in the pager.', state: 'filed #44' },
      { id: 'f3', inside: true, ship: false, where: 'src/a.js:1', text: 'fixed since.', state: 'fixed' },
    ],
  }));
  writeCp(w, { guardedTouched: ['.github/workflows/test.yml'], allowed: { reasons: ['guarded-file'], hashes: {} } });
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  // the route from this item's own events: the world's planned stations less accept, one Build and one Review worker
  const events = w.events().filter((e) => e.item === 7);
  const planned = events.filter((e) => e.kind === 'planned').pop();
  const stations = planned.stations.filter((x) => x !== 'accept').length;
  const workers = events.filter((e) => e.worker && typeof e.worker === 'object').length;
  assert.strictEqual(workers, 2);
  const route = `${planned.route.charAt(0).toUpperCase()}${planned.route.slice(1)}`;
  assert.strictEqual(lines[2], `${route} route · ${stations} stations, no trip back, no restart · 2 workers`);
  assert.strictEqual(lines[3], 'What changed: a change. (src/a.js (1 line))');
  assert.strictEqual(lines[4], 'Decided along the way: the smallest one.');
  // `#12` is no reference and `@someone` no mention: the driver's neutralize, then quiet over the whole question
  assert.strictEqual(lines[5], 'Review: 1 note left as is: the name could say more, as asks; ask @​someone. 1 defect found outside this item, filed as #44.');
  assert.ok(lines.includes('Guarded files: `.github/workflows/test.yml`, allowed by your answer at Merge.'), lines.join('\n'));
});

test('questionText: guarded files, review counts and a missing card', () => {
  const base = {
    repoName: 'widgets', number: 7, ask: 2, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123', routeLine: 'Small route · 5 stations, no trip back, no restart · 2 workers',
    yes: [], readings: null, card: null, notes: [], filed: [], guarded: { touched: [], allowed: false },
  };
  const lines = (over) => accept.questionText({ ...base, ...over }).split('\n');
  const plain = lines({});
  assert.deepStrictEqual(plain.slice(0, 6), [
    'Built by the engine and already on main: pull request #50, merged as abcdef0',
    '  https://github.test/acme/widgets/pull/50/files',
    'Small route · 5 stations, no trip back, no restart · 2 workers',
    'What changed: no card was kept.',
    'Review: no note left as is. No defect found outside this item.',
    'Guarded files: none touched.',
  ]);
  assert.strictEqual(plain[plain.length - 1], '<!-- engine-accept widgets#7 q2 -->');
  assert.ok(lines({ guarded: { touched: ['CLAUDE.md', '.claude/x'], allowed: false } }).includes('Guarded files: `CLAUDE.md`, `.claude/x`.'));
  // quiet runs over the whole question: an @ in a path GitHub would read as a mention starts none
  assert.ok(lines({ guarded: { touched: ['.github/@acme/x.yml'], allowed: true } }).includes('Guarded files: `.github/@​acme/x.yml`, allowed by your answer at Merge.'));
  assert.ok(lines({ guarded: { why: 'not recorded at Merge' } }).includes('Guarded files: not read (not recorded at Merge).'));
  assert.ok(lines({ notes: ['a', 'b'], filed: [44, 45] }).includes('Review: 2 notes left as is: a; b. 2 defects found outside this item, filed as #44, #45.'));
  const both = lines({ yes: [{ kind: 'sensitive', why: 's' }, { kind: 'instruction', why: 'i' }], readings: { instruction: true, sensitive: true } });
  assert.deepStrictEqual(both.slice(0, 3), [
    'The reviewer reads this change as changing an instruction an agent follows: "i"',
    'The reviewer reads this change as touching something sensitive: "s"',
    '  That is a model\'s reading and not a check. Nothing was held for it.',
  ]);
  assert.ok(both.includes('The reviewer\'s readings, a model\'s and not a check: changes an instruction an agent follows · touches something sensitive.'));
});

test('routeLine reads the shipped example events', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accept-route-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(ENGINE, 'examples', 'events.jsonl'), path.join(dir, 'events.jsonl'));
  const events = accept.itemEvents(dir, 'thn-inc/claude-tweaks', 7001);
  assert.strictEqual(events[0].kind, 'planned');
  assert.ok(events.every((e) => e.repo === 'thn-inc/claude-tweaks' && e.item === 7001));
  assert.strictEqual(accept.routeLine(events), 'Small route · 5 stations, 1 trip back (tests failed), 1 restart · 3 workers');
  assert.strictEqual(accept.routeLine(events, 'small'), 'Small route · 5 stations, 1 trip back (tests failed), 1 restart · 3 workers');
  const more = [...events, { kind: 'sent-back', reason: 'ci-red' }, { kind: 'sent-back', reason: 'tests-failed' }, { kind: 'interrupted', reason: 'engine-restart' }, { kind: 'interrupted', reason: 'pause' }];
  assert.strictEqual(accept.routeLine(more), 'Small route · 5 stations, 3 trips back (tests failed, ci red), 2 restarts · 3 workers');
  assert.deepStrictEqual(accept.itemEvents(dir, 'thn-inc/claude-tweaks', 1), []);
});

test('cardFields reads a CRLF card as an LF one', () => {
  const lf = cardText('done');
  assert.deepStrictEqual(accept.cardFields(lf), { did: 'a change.', changed: 'src/a.js (1 line)', decided: 'the smallest one.' });
  assert.deepStrictEqual(accept.cardFields(lf.replace(/\n/g, '\r\n')), accept.cardFields(lf));
  assert.deepStrictEqual(accept.cardFields('CARD 1\nDid: x\n'), { did: 'x', changed: null, decided: null });
});

test('a kill between the post and its move posts no second question', async (t) => {
  const { w } = await toAccept(t);
  const killed = {
    ...w.github,
    api: (args) => {
      if (args.includes('POST') && args.some((a) => /\/issues\/7\/labels$/.test(a))) throw new Error('killed at the label write');
      return w.github.api(args);
    },
  };
  await assert.rejects(run(w, { ctx: { github: killed } }), /killed at the label write/);
  assert.strictEqual(questions(w).length, 1);
  assert.strictEqual(helds(w).length, 0);
  assert.strictEqual(w.cp().question, undefined);
  // the restart that follows the kill is an event of the item: the question composed now would count one more restart
  fs.appendFileSync(path.join(w.dir, 'events.jsonl'), `${JSON.stringify({ v: 2, key: 'restart0000000001', at: '2026-11-30T10:05:00.000Z', repo: 'acme/widgets', item: 7, order: null, account: 'primary', kind: 'interrupted', station: 'accept', step: 'ask', try: 1, reason: 'engine-restart' })}\n`);
  const r = await run(w);
  assert.strictEqual(r.end, 'merged');
  assert.strictEqual(questions(w).length, 1);
  assert.strictEqual(helds(w).length, 1);
  // the event records the question that was asked, not one composed again after the restart
  assert.ok(questions(w)[0].body.includes('no restart'), questions(w)[0].body);
  assert.strictEqual(helds(w)[0].text, questions(w)[0].body);
  assert.strictEqual(w.cp().question.id, questions(w)[0].id);
  assert.strictEqual(w.labels.filter((l) => l.method === 'POST' && l.label === LABELS.ACCEPT_PENDING).length, 1);
});

test('a label that cannot be put on is a fault of the setup at accept · ask, and no move is made', async (t) => {
  const { w } = await toAccept(t);
  const refused = { ...w.github, api: (args) => (args.includes('POST') && args.some((a) => /\/labels$/.test(a)) ? { stdout: '', failure: 'http', status: 403, error: 'HTTP 403' } : w.github.api(args)) };
  await assert.rejects(run(w, { ctx: { github: refused } }), (err) => err.name !== 'GithubError' && err.where && err.where.station === 'accept' && err.where.step === 'ask');
  assert.strictEqual(helds(w).length, 0);
  assert.strictEqual(w.cp().question, undefined);
});

test('a stopped engine asks nothing', async (t) => {
  const { w } = await toAccept(t);
  const ac = new AbortController();
  ac.abort();
  const r = await accept.runAccept(makeState({ ctx: w.ctx(), deps: w.deps(), signal: ac.signal }), w.cp(), {});
  assert.strictEqual(r.end, 'interrupted');
  assert.strictEqual(questions(w).length, 0);
});

test('a waiting pass writes nothing; a removed accept:pending is put back once', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  const cpText = fs.readFileSync(path.join(w.itemDir, 'checkpoint.json'), 'utf8');
  const eventCount = w.events().length;
  const writes = w.writes.length;
  w.lines.length = 0;
  const waiting = { end: 'held', reason: 'accept', text: 'waiting at Accept for your answer on the issue', before: true };
  assert.deepStrictEqual(await run(w), waiting);
  assert.deepStrictEqual(w.lines, ['#7 held (accept): waiting at Accept for your answer on the issue']);
  assert.strictEqual(fs.readFileSync(path.join(w.itemDir, 'checkpoint.json'), 'utf8'), cpText);
  assert.strictEqual(w.events().length, eventCount);
  assert.strictEqual(w.writes.length, writes);
  assert.strictEqual(questions(w).length, 1);
  // quiet: the engine's minute retries say nothing
  w.lines.length = 0;
  assert.deepStrictEqual(await run(w, { deps: { quietWaits: true } }), waiting);
  assert.deepStrictEqual(w.lines, []);
  // removed by hand: still pending, put back once
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== LABELS.ACCEPT_PENDING);
  assert.deepStrictEqual(await run(w), waiting);
  assert.deepStrictEqual(w.writes.slice(writes).map((x) => [x.method, x.fields['labels[]']]), [['POST', LABELS.ACCEPT_PENDING]]);
  assert.deepStrictEqual(await run(w), waiting);
  assert.strictEqual(w.writes.length, writes + 1);
  assert.strictEqual(w.events().length, eventCount);
  assert.ok(!w.reads.includes('issue 7'));
});
