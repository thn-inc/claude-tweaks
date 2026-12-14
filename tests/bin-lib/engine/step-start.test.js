'use strict';
// What state a step starts from (#6384, Task 9): the working copy, startTree, startCard, handoff-card.txt and the worker's
// card file before each launch, whatever a killed, refused or lost earlier step left; the moves that end a worker or Test when
// something throws on the way; a process nobody saw exit; and a stop of the engine between any two of them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem, sweepLeftovers } = require(path.join(LIB, 'engine', 'run-item'));
const { cut } = require('./cut-text');
const { pathScrubber } = require(path.join(LIB, 'engine', 'item-state'));
const { world, runWith, cardText, goodIssue, SLUG, SKILL_DOC, START } = require('./engine-world');

const BASE_TEXT = 'module.exports = 1;\n';
const go = (w, extra) => runWith(w, runItem, extra);
const append = (workDir, text) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`);
const edit = (text = 'x', card = cardText('done')) => ({ act: ({ workDir }) => append(workDir, text), card });
// A worker that notes what it found in the working copy, then edits it.
const looking = (seen, text = 'looked') => ({ act: ({ workDir }) => { seen.push({ text: readText(path.join(workDir, 'src', 'a.js')), card: fs.existsSync(path.join(workDir, 'HANDOFF-CARD.txt')) }); append(workDir, text); }, card: cardText('done') });
const skill = (extra, reads) => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'plugin', 'skills', 'x.md'), `${extra}\n`), card: cardText('done', { tag: ` ${extra}` }), ...(reads ? { reads } : {}) });
const kinds = (w) => w.events().map((e) => e.kind);
const tryNumbers = (w) => w.events().filter((e) => e.kind === 'started' && e.station === 'build').map((e) => e.try);
const setCp = (w, fn) => { const file = path.join(w.itemDir, 'checkpoint.json'); const cp = JSON.parse(readText(file)); fn(cp); fs.writeFileSync(file, JSON.stringify(cp)); };
const oldProcess = (w) => setCp(w, (cp) => { cp.process = 'build-an-item@0'; });
const dropCopy = (w) => fs.rmSync(w.workDir, { recursive: true, force: true });
const killed = (w, behavior = {}) => new Promise((resolve) => { w.queue.push({ ...behavior, hang: true, onHang: resolve }); go(w); });
const second = (w, pid = 5252) => { w.pid = pid; };
// The engine is gone just before the phase `when` describes: the run ends there and writes nothing more.
const killedBefore = (w, when) => go(w, { deps: { between: () => { if (fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) && when(w.cp())) throw new Error('killed here'); } } });
const passedUnchecked = (cp) => cp.last.step === 'implement' && cp.last.try > cp.ends.length;
const treeHas = (w, tree, file) => w.sh(w.workDir, 'ls-tree', '-r', '--name-only', tree).split('\n').includes(file);

// ---- a changed process version (C1) ----

test('a process version that changed after a hard kill: the new visit starts from the recorded start, with nothing the dead worker left', async (t) => {
  for (const card of [cardText('partial', { tag: ' KILLED' }), null]) {
    const w = world(t);
    await killed(w, { ...edit('half an edit'), card });
    oldProcess(w);
    second(w);
    const seen = [];
    w.queue.push(looking(seen));
    const r = await go(w);
    assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
    assert.deepStrictEqual(seen, [{ text: BASE_TEXT, card: false }]);
    assert.ok(!treeHas(w, w.cp().startTree, 'HANDOFF-CARD.txt'));
    assert.ok(!w.launches[1].input.includes('KILLED'));
    assert.ok(w.launches[1].input.includes('#7 Do a thing'));
    assert.ok(!readText(path.join(w.workDir, 'src', 'a.js')).includes('half an edit'));
    assert.strictEqual(w.cp().roundTrips, 0);
    assert.strictEqual(w.cp().visit, 2);
  }
});

test('a process version that changed after a fresh-family end: the edits of the try that counted for nothing are not built on', async (t) => {
  const w = world(t);
  const seen = [];
  w.queue.push({ act: ({ workDir }) => append(workDir, 'dropped'), outcome: 'died', reason: 'exit', card: cardText('partial') }, looking(seen));
  let done = false;
  const r = await go(w, { deps: { between: () => { if (!done && fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) && w.cp().ends.length === 1) { done = true; oldProcess(w); } } } });
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(seen, [{ text: BASE_TEXT, card: false }]);
  assert.deepStrictEqual(tryNumbers(w), [1, 1], 'a new visit has both tries');
});

test('a process version that changed after a partial try keeps that try\'s edits and its card', async (t) => {
  const w = world(t);
  const seen = [];
  w.queue.push(edit('carried on', cardText('partial', { tag: ' TRY-ONE' })), looking(seen));
  let done = false;
  const r = await go(w, { deps: { between: () => { if (!done && fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) && w.cp().ends.length === 1) { done = true; oldProcess(w); } } } });
  assert.strictEqual(r.end, 'reviewed');
  assert.ok(seen[0].text.includes('carried on'));
  assert.ok(w.launches[1].input.includes('TRY-ONE'));
  assert.strictEqual(w.cp().process, 'build-an-item@1');
});

// ---- the card a repeat and the next try are handed (I9) ----

test('try 1 saves a card and the engine is killed before its end is recorded; the repeat hits a ceiling with no card: try 2 starts with the visit\'s card, not the dead try\'s', async (t) => {
  const w = world(t);
  w.queue.push(edit('lost', cardText('partial', { tag: ' DEAD-CARD' })));
  const r1 = await go(w, { ctx: { now: () => { if (w.launchDone) throw new Error('killed here'); return new Date(w.now); } } });
  assert.strictEqual(r1.end, 'faulted');
  assert.ok(readText(path.join(w.itemDir, 'handoff-card.txt')).includes('DEAD-CARD'), 'the dead try saved its card');
  w.launchDone = false;
  second(w);
  let startCard;
  w.queue.push({ act: ({ workDir }) => append(workDir, 'repeat'), outcome: 'ceiling', reason: 'turns', card: null }, { act: ({ workDir }) => { startCard = w.cp().startCard; append(workDir, 'two'); }, card: cardText('done') });
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(startCard, null, 'the visit started with no card');
  assert.ok(w.launches[2].input.includes('#7 Do a thing') && !w.launches[2].input.includes('DEAD-CARD'));
});

test('a repeat in a later visit puts the visit\'s own card back: a dead try\'s card never reaches the next try', async (t) => {
  const w = world(t);
  w.queue.push(edit('one', cardText('done', { tag: ' VISIT-ONE' })), edit('lost', cardText('partial', { tag: ' DEAD-CARD' })));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok\n' } });
  const r1 = await go(w, { ctx: { now: () => { if (w.launchDone && w.launchCount === 2) throw new Error('killed here'); return new Date(w.now); } } });
  assert.strictEqual(r1.end, 'faulted');
  assert.ok(readText(path.join(w.itemDir, 'handoff-card.txt')).includes('DEAD-CARD'));
  second(w);
  w.queue.push({ outcome: 'ceiling', reason: 'turns', card: null }, edit('two'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.ok(w.launches[3].input.includes('VISIT-ONE') && !w.launches[3].input.includes('DEAD-CARD'));
});

test('a card file that is in the working copy when a start is taken or established is in no tree, and stops nothing', async (t) => {
  // one that arrives after the worker's was read: the start of the next try leaves it out
  const w = world(t);
  let wrote = false;
  w.queue.push(edit('one', cardText('partial')), edit('two'));
  const r = await go(w, { ctx: { now: () => { if (w.launchDone && !wrote) { wrote = true; fs.writeFileSync(path.join(w.workDir, 'HANDOFF-CARD.txt'), 'late'); } return new Date(w.now); } } });
  assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
  assert.strictEqual(wrote, true, 'the late card was written');
  // a killed worker's, as a directory no tree may hold
  const w2 = world(t);
  await killed(w2, { act: ({ workDir }) => fs.mkdirSync(path.join(workDir, 'HANDOFF-CARD.txt', '.git'), { recursive: true }) });
  second(w2);
  w2.queue.push(edit());
  assert.strictEqual((await go(w2)).end, 'reviewed');
});

test('the started event is due the step\'s `due` after the start', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  await go(w);
  assert.strictEqual(w.events().find((e) => e.kind === 'started').due, new Date(START + 1200 * 1000).toISOString());
});

test('a commit that was made and not pushed is the one that is pushed: the resume neither resets it nor makes another', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  let dead = false;
  let made = 0;
  const exec = (file, args, o) => {
    if (file === 'git' && args.includes('commit-tree')) made++;
    if (file === 'git' && args.includes('push') && !dead) { dead = true; throw new Error('killed here'); }
    return w.exec(file, args, o);
  };
  await go(w, { deps: { exec } });
  const head = w.sh(w.workDir, 'rev-parse', 'HEAD');
  second(w);
  assert.strictEqual((await go(w, { deps: { exec } })).end, 'reviewed');
  assert.strictEqual(made, 1, 'one commit was ever made');
  assert.strictEqual(w.cp().commit, head);
  assert.ok(!w.lines.some((l) => l.includes('put back')));
});

// ---- a lost working copy (I7, I8) ----

test('a working copy lost after the worker passed is no empty change: Build starts again, no trip and no try used', async (t) => {
  const w = world(t);
  w.queue.push(edit('lost'));
  await killedBefore(w, passedUnchecked);
  dropCopy(w);
  second(w);
  w.queue.push(edit('built again'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.launches.length, 2);
  assert.notStrictEqual(w.cp().commit, w.cp().base);
  assert.strictEqual(w.cp().roundTrips, 0);
  assert.deepStrictEqual(tryNumbers(w), [1, 1]);
  assert.ok(!w.launches[1].input.includes('Item: acme/widgets#7'), 'the card of the edits that are gone is not handed on');
  // visit 2: the pushed commit of visit 1 is a change against the base, and still not the change that passed
  const w2 = world(t);
  w2.queue.push(edit('one'), edit('two lost'));
  w2.testQueue.push({ result: { outcome: 'failed', output: 'not ok\n' } });
  await killedBefore(w2, (cp) => cp.visit === 2 && passedUnchecked(cp));
  const first = w2.cp().commit;
  dropCopy(w2);
  second(w2);
  w2.queue.push(edit('two again'));
  assert.strictEqual((await go(w2)).end, 'reviewed');
  assert.strictEqual(w2.launches.length, 3);
  assert.notStrictEqual(w2.cp().commit, first);
  assert.strictEqual(w2.cp().roundTrips, 1);
});

const CARD = '.claude-tweaks/project-card.yml';
const went = (w) => w.events().map((e) => `${e.kind}:${e.step || ''}${e.reason ? `:${e.reason}` : ''}`);
const ONE_BUILD = ['planned:admit', 'finished:workspace', 'started:implement', 'finished:implement', 'finished:commit', 'finished:affected', 'started:read', 'finished:read'];
const commitsOf = (w) => w.sh(w.bare, 'rev-list', '--count', `${w.cp().base}..${w.cp().branch}`);

test('a failed read of GitHub after Build keeps the finished worker: the pass is recorded, one line, and the next run goes on with no second worker', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit(), act: ({ workDir }) => { append(workDir, 'kept'); w.files.get(CARD).down = true; } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'github'], JSON.stringify(r));
  assert.strictEqual(w.lines.filter((l) => l.includes('GitHub could not be read')).length, 1);
  assert.ok(passedUnchecked(w.cp()));
  assert.deepStrictEqual([w.cp().engine, w.cp().worker, w.cp().ends], [null, null, []]);
  assert.deepStrictEqual(went(w), ONE_BUILD.slice(0, 4), 'the worker finished, and nothing waits');
  await go(w); // still down
  assert.strictEqual(w.launches.length, 1);
  delete w.files.get(CARD).down;
  second(w);
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.launches.length, 1);
  assert.deepStrictEqual(went(w), ONE_BUILD);
  assert.strictEqual(commitsOf(w), '1');
});

test('a kill after the pass is recorded, before, during and after the checks: no second worker, one commit, one event per move', async (t) => {
  const passed = (w) => fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) && passedUnchecked(w.cp());
  const die = () => { throw new Error('killed here'); };
  const atGit = (word) => (w) => ({ deps: { exec: (f, a, o) => (f === 'git' && a.includes(word) && passed(w) ? die() : w.exec(f, a, o)) } });
  const windows = {
    'before the checks': (w) => ({ deps: { between: () => { if (passed(w)) die(); } } }),
    'as the start is established': atGit('read-tree'),
    'as the tree is staged': atGit('write-tree'),
    'at the read of the project card': (w) => { const real = w.github.fileAtMain; return { ctx: { github: { ...w.github, fileAtMain: (...a) => (passed(w) ? die() : real(...a)) } } }; },
    'after the checks, before the intent to commit': atGit('symbolic-ref'),
    'after the intent to commit': atGit('commit-tree'),
  };
  for (const [name, how] of Object.entries(windows)) {
    const w = world(t);
    w.queue.push(edit('kept'));
    const r = await go(w, how(w));
    assert.strictEqual(r.end, 'faulted', name);
    assert.ok(passed(w), name);
    assert.deepStrictEqual(went(w), ONE_BUILD.slice(0, 4), name);
    const tree = w.cp().startTree;
    second(w);
    assert.strictEqual((await go(w)).end, 'reviewed', name);
    assert.strictEqual(w.launches.length, 1, name);
    assert.strictEqual(commitsOf(w), '1', name);
    assert.strictEqual(w.sh(w.bare, 'rev-parse', `${w.cp().branch}^{tree}`), tree, name);
    assert.deepStrictEqual(went(w), ONE_BUILD, name);
  }
});

test('the verdicts of the checks are the same after a kill among them: a screens hold, and one trip for a convention not read', async (t) => {
  const down = (w, file) => { w.files.get(file).down = true; return () => { delete w.files.get(file).down; }; };
  const w = world(t);
  w.queue.push({ ...edit(), act: ({ workDir }) => { append(workDir, 'x'); const f = w.files.get(CARD); w.files.set(CARD, { ...f, text: f.text.replace('screens: []', 'screens:\n  - src/**'), down: true }); } });
  assert.strictEqual((await go(w)).reason, 'github');
  delete w.files.get(CARD).down;
  second(w);
  assert.strictEqual((await go(w)).reason, 'screen-path');
  assert.deepStrictEqual(went(w).slice(3), ['finished:implement', 'held:implement:screen-path']);
  for (const file of [CARD, SKILL_DOC]) {
    const w2 = world(t);
    let up;
    w2.queue.push({ ...skill('v1'), act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'plugin', 'skills', 'x.md'), 'v1\n'); up = down(w2, file); } }, skill('v2', [SKILL_DOC]));
    assert.strictEqual((await go(w2)).reason, 'github', file);
    up();
    second(w2);
    assert.strictEqual((await go(w2)).end, 'reviewed', file);
    assert.deepStrictEqual([w2.launches.length, w2.cp().roundTrips], [2, 1], file);
    assert.deepStrictEqual(went(w2).filter((x) => x.startsWith('sent-back')), ['sent-back:implement:convention-not-read'], file);
  }
});

test('a convention document that is not on main is a wait of the setup at the Build step, with no trip; when it is there, one trip', async (t) => {
  const w = world(t);
  const doc = w.files.get(SKILL_DOC);
  w.files.delete(SKILL_DOC);
  w.queue.push(skill('v1'), skill('v2'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason, w.cp().roundTrips], ['waiting', 'setup', 0]);
  assert.ok(r.text.includes(`${SKILL_DOC} is not on the default branch`), r.text);
  assert.deepStrictEqual(went(w).slice(-1), ['waiting:implement:setup']);
  w.files.set(SKILL_DOC, doc);
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.deepStrictEqual([w.launches.length, w.cp().roundTrips], [2, 1]);
});

test('a convention document the second visit was handed counts as read: no further trip', async (t) => {
  const w = world(t);
  w.queue.push(skill('v1'), skill('v2'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.deepStrictEqual([w.launches.length, w.cp().roundTrips], [2, 1]);
});

test('a working copy put back or written to after the worker passed: what is committed is the tree that passed', async (t) => {
  for (const [how, tamper] of [
    ['a survivor wrote to it', (w) => { append(w.workDir, 'survivor'); fs.writeFileSync(path.join(w.workDir, 'extra.txt'), 'x'); }],
    ['HEAD was moved', (w) => w.sh(w.workDir, 'commit', '-a', '-m', 'moved')],
  ]) {
    const w = world(t);
    w.queue.push(edit('judged'));
    await killedBefore(w, passedUnchecked);
    const tree = w.cp().startTree;
    tamper(w);
    second(w);
    assert.strictEqual((await go(w)).end, 'reviewed', how);
    assert.strictEqual(w.launches.length, 1, how);
    assert.strictEqual(w.sh(w.bare, 'rev-parse', `${w.cp().branch}^{tree}`), tree, how);
  }
});

test('a passed Build whose tree holds no change against the base is built again, not committed and tested', async (t) => {
  const w = world(t);
  w.queue.push(edit('gone'));
  await killedBefore(w, passedUnchecked);
  setCp(w, (cp) => { cp.startTree = w.sh(w.workDir, 'rev-parse', `${cp.base}^{tree}`); });
  second(w);
  w.queue.push(edit('again'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.launches.length, 2);
  assert.notStrictEqual(w.cp().commit, w.cp().base);
});

test('a passed worker whose stream is gone is one fault line: nothing is committed, and the item is left as it is', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  await killedBefore(w, passedUnchecked);
  fs.unlinkSync(path.join(w.itemDir, 'workers', 'build-7-1.out.jsonl'));
  second(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'incomplete-stream']);
  assert.ok(passedUnchecked(w.cp()));
  assert.strictEqual(w.remoteBranch(w.cp().branch), null);
});

test('material over its limit waits for a person before a worker is started', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  await killedBefore(w, (cp) => cp.last.step === 'workspace');
  const file = path.join(w.itemDir, 'material.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(readText(file)), issue: 'x'.repeat(12001) }));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(r.text.includes('12001'));
  assert.ok(!kinds(w).includes('started'));
});

test('a lost working copy whose start held edits nobody pushed: a new start at the checkpoint\'s commit, no card, no trip', async (t) => {
  const w = world(t);
  w.queue.push(skill('VISIT-ONE')); // a convention trip: visit 2 starts from visit 1's edits
  await killed(w);
  assert.strictEqual(w.cp().visit, 2);
  dropCopy(w);
  second(w);
  w.queue.push(skill('AGAIN', [SKILL_DOC]));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
  assert.strictEqual(w.cp().roundTrips, 1, 'the trip that was counted stays, and no other is');
  assert.ok(!w.launches[2].input.includes('VISIT-ONE'), 'no card of edits that are gone');
  assert.ok(w.launches[2].input.includes('#7 Do a thing') && w.launches[2].input.includes('SKILL TEXT RULES'));
  assert.strictEqual(w.cp().startCard, readText(path.join(w.itemDir, 'handoff-card.txt')));
});

test('a first try\'s lost working copy is cloned again and the same try repeats: its start is the base, which the clone holds', async (t) => {
  const w = world(t);
  await killed(w, edit('half'));
  dropCopy(w);
  second(w);
  const seen = [];
  w.queue.push(looking(seen));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.deepStrictEqual(seen, [{ text: BASE_TEXT, card: false }]);
  assert.strictEqual(w.cp().visit, 1);
});

test('a commit that cannot be finished because the working copy is lost: Build starts again with no card of the lost edits', async (t) => {
  const w = world(t);
  w.queue.push(edit('lost', cardText('done', { tag: ' LOST-CARD' })));
  let dead = false;
  const exec = (file, args, o) => { if (file === 'git' && args.includes('commit-tree') && !dead) { dead = true; throw new Error('killed here'); } return w.exec(file, args, o); };
  await go(w, { deps: { exec } });
  assert.ok(w.cp().committing);
  dropCopy(w);
  second(w);
  w.queue.push(edit('again'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.ok(!w.launches[1].input.includes('LOST-CARD'));
  assert.strictEqual(w.cp().roundTrips, 0);
});

test('HEAD moved between the commit and Test: the commit that was pushed is the one tested', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  let moved = false;
  const between = () => { if (!moved && fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) && w.cp().last.step === 'commit') { moved = true; append(w.workDir, 'other'); w.sh(w.workDir, 'commit', '-a', '-m', 'other'); } };
  let head = null;
  w.testQueue.push({ act: () => { head = w.sh(w.workDir, 'rev-parse', 'HEAD'); } });
  const r = await go(w, { deps: { between } });
  assert.strictEqual(moved, true);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(head, w.cp().commit);
});

test('a checkpoint whose commit was never pushed and is gone waits for a person: another commit is not tested in its place', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  await killedBefore(w, (cp) => cp.last.step === 'commit');
  setCp(w, (cp) => { cp.pushed = false; });
  dropCopy(w);
  second(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.testRuns.length, 0);
});

// ---- a throw between the end of a worker, or of Test, and its move (I5) ----

test('a nested repository after a ceiling or a partial card: one closing event with the tokens, waiting setup with what to do, no try used, and no restart is counted later', async (t) => {
  for (const end of [{ outcome: 'ceiling', reason: 'turns' }, {}, { card: cardText('done') }]) {
    const w = world(t);
    const nested = path.join(w.workDir, 'sub', '.git');
    w.queue.push({ act: () => fs.mkdirSync(nested, { recursive: true }), card: cardText('partial'), tokens: 321, ...end });
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
    const cp = w.cp();
    assert.deepStrictEqual([cp.engine, cp.worker, cp.ends], [null, null, []]);
    // the worker's own end, then the wait: what failed is the check, and the launcher said nothing of an error
    const [closing, after] = w.events().slice(-2);
    assert.deepStrictEqual([closing.kind, closing.outcome, closing.reason, closing.worker.tokens.input, after.kind], ['finished', end.outcome || 'ended', end.reason, 321, 'waiting']);
    assert.ok(!kinds(w).includes('interrupted'));
    assert.ok(r.text.includes('remove it from the item\'s work/ folder') && r.text.includes('sub/.git'), r.text);
    assert.ok(w.lines.some((l) => l.includes('remove it from the item\'s work/ folder')));
    const wait = w.events().find((e) => e.kind === 'waiting');
    assert.deepStrictEqual([wait.station, wait.step], ['build', 'implement']);
    fs.rmSync(path.dirname(nested), { recursive: true });
    second(w);
    w.queue.push(edit());
    assert.strictEqual((await go(w)).end, 'reviewed');
    assert.ok(!w.events().some((e) => e.reason === 'engine-restart'));
    assert.deepStrictEqual(tryNumbers(w), [1, 1]);
  }
});

test('a worker that ended with no readable account of its tokens is closed with no block, as a fault of the setup: a finished event would need one', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const r = await go(w, { deps: { launchWorker: async (o) => { const l = await w.launch(o); fs.rmSync(l.tallyFile); fs.symlinkSync(path.join(w.root, 'elsewhere'), l.tallyFile); w.queue.push({}); return { ...l, block: null }; } } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.strictEqual(w.cp().engine, null);
  const last = w.events().filter((e) => e.step === 'implement' && e.kind !== 'started' && e.kind !== 'waiting');
  assert.deepStrictEqual(last.map((e) => [e.kind, e.reason, e.worker]), [['interrupted', 'launch-error', undefined]]);
});

test('a launcher that answers with nothing after its worker wrote a tally: the tokens are counted from the tally', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit(), tokens: 250 });
  const r = await go(w, { deps: { launchWorker: async (o) => { await w.launch(o); return null; } } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.cp().engine, null);
  assert.strictEqual(w.events().find((e) => e.kind === 'interrupted').worker.tokens.input, 250);
});

test('material that cannot be written after Test failed: waiting setup, engine cleared, and Test runs again with no restart counted', async (t) => {
  const w = world(t);
  const file = path.join(w.itemDir, 'material.json');
  w.queue.push(edit());
  w.testQueue.push({ act: () => { fs.unlinkSync(file); fs.symlinkSync(path.join(w.root, 'elsewhere.json'), file); }, result: { outcome: 'failed', output: 'not ok\n' } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.cp().engine, null);
  assert.strictEqual(w.cp().roundTrips, 0);
  fs.unlinkSync(file);
  second(w);
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.ok(!w.events().some((e) => e.reason === 'engine-restart'));
});

// ---- a process nobody saw exit (I6) ----

test('a worker the launcher did not see exit is accounted for before the next launch: it is killed, or the step is held', async (t) => {
  const quiet = { outcome: 'interrupted', reason: 'silence', card: null, pid: 93001, survives: true, detail: 'process 93001 did not exit after SIGKILL' };
  const w = world(t);
  w.queue.push(quiet, edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.ok(w.kills.some(([pid]) => pid === 93001), 'killed before try 2');
  const w2 = world(t);
  w2.workerDeps.kill = (pid, signal) => w2.kills.push([pid, signal]); // it survives its signals
  w2.queue.push(quiet, edit());
  const r = await go(w2);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w2.launches.length, 1, 'no second worker while the first may still write');
  assert.ok(w2.events().find((e) => e.kind === 'waiting').text.includes('93001'));
  second(w2); // the next engine holds too, from the tally on disk
  assert.strictEqual((await go(w2)).reason, 'setup');
  w2.processes = [];
  assert.strictEqual((await go(w2)).end, 'reviewed');
  assert.deepStrictEqual(tryNumbers(w2), [1, 2], 'the silence used its try');
});

test('a worker of no recorded start time that was not seen to exit holds under the same boot, and goes on under another', async (t) => {
  const w = world(t);
  w.queue.push({ outcome: 'interrupted', reason: 'silence', card: null, pid: 93002, started: null, survives: true }, edit());
  assert.strictEqual((await go(w)).reason, 'setup');
  second(w);
  assert.strictEqual((await go(w)).reason, 'setup');
  w.bootId = 'boot-B';
  assert.strictEqual((await go(w)).end, 'reviewed');
});

test('a test command that was not seen to exit leaves its pid file: Test does not run again, and no worker starts, while it may still write', async (t) => {
  for (const result of [{ outcome: 'interrupted', reason: 'silence' }, { outcome: 'failed', output: 'not ok\n' }]) {
    const w = world(t);
    w.workerDeps.kill = (pid, signal) => w.kills.push([pid, signal]);
    w.queue.push(edit(), edit('two'));
    w.testQueue.push({ act: () => { fs.writeFileSync(path.join(w.itemDir, 'workers', 'test-dddd.pid.json'), JSON.stringify({ pid: 93003, started: 'started-93003' })); w.processes.push({ pid: 93003, ppid: 1, started: 'started-93003' }); }, result });
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], result.outcome);
    assert.strictEqual(w.testRuns.length, 1);
    assert.strictEqual(w.launches.length, 1);
    w.processes = [];
    assert.strictEqual((await go(w)).end, 'reviewed');
    assert.ok(!fs.existsSync(path.join(w.itemDir, 'workers', 'test-dddd.pid.json')));
  }
});

// ---- the sweep (I10, minors 7 and 8) ----

function swept(w, extra = {}) {
  return sweepLeftovers({ itemDir: w.itemDir, settingsDir: path.join(w.dir, 'settings'), cp: { engine: { pid: 1, bootId: 'boot-A' }, worker: null }, number: 7, deps: { workerDeps: w.workerDeps, pid: 4242 }, bootId: 'boot-A', ...extra });
}
function workersOf(w) {
  const dir = path.join(w.itemDir, 'workers');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test('a leftover directory is never deleted by the name a survivor knows: it is renamed first, and a failed rename deletes nothing and holds', async (t) => {
  const w = world(t);
  const workers = workersOf(w);
  for (const n of ['test-aaaa', 'gone-bbbb']) { fs.mkdirSync(path.join(workers, n)); fs.writeFileSync(path.join(workers, n, 'f'), 'x'); }
  const deleted = [];
  const realRm = fs.rmSync;
  t.mock.method(fs, 'rmSync', (p, o) => { if (o && o.recursive) deleted.push(path.basename(p)); return realRm(p, o); });
  assert.strictEqual((await swept(w)).hold, false);
  assert.strictEqual(deleted.length, 2);
  for (const n of deleted) assert.ok(/^gone-[0-9a-f]{16}$/.test(n), n);
  assert.deepStrictEqual(fs.readdirSync(workers), []);
  fs.mkdirSync(path.join(workers, 'test-cccc'));
  const realRename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (a, b) => { if (path.basename(a) === 'test-cccc') throw Object.assign(new Error('no'), { code: 'EACCES' }); return realRename(a, b); });
  const r = await swept(w);
  assert.strictEqual(r.hold, true);
  assert.ok(r.text.includes('test-cccc'));
  assert.ok(fs.existsSync(path.join(workers, 'test-cccc')));
});

test('a pid file that cannot be read holds only while a process of its time runs, or while nothing can be listed, under the same boot; each is said', async (t) => {
  const w = world(t);
  const file = path.join(workersOf(w), 'test-eeee.pid.json');
  const write = () => fs.writeFileSync(file, '{"pid":9');
  const lstart = (ms) => new Date(ms).toUTCString().replace(/^(\w{3}), (\d\d) (\w{3}) (\d{4}) ([\d:]+) GMT$/, '$1 $3 $2 $5 $4');
  write();
  const listed = [{ pid: 94001, ppid: 1, started: lstart(Date.now()) }, { pid: 94002, ppid: 1, started: lstart(Date.now() - 3600e3) }];
  const deps = { workerDeps: { ...w.workerDeps, listProcesses: () => listed }, pid: 4242 };
  let r = await swept(w, { deps });
  assert.strictEqual(r.hold, true);
  assert.ok(r.text.includes('test-eeee') && r.text.includes('94001') && !r.text.includes('94002') && !r.text.includes('null'), r.text);
  assert.ok(fs.existsSync(file));
  r = await swept(w, { deps: { workerDeps: { ...w.workerDeps, listProcesses: () => { throw new Error('ps'); } }, pid: 4242 } });
  assert.strictEqual(r.hold, true);
  assert.ok(r.text.includes('could not be listed'));
  r = await swept(w, { deps: { workerDeps: { ...w.workerDeps, listProcesses: () => [{ pid: 94003, ppid: 1, started: 'unreadable' }] }, pid: 4242 } });
  assert.strictEqual(r.hold, true, 'a start time that cannot be read may be the one');
  listed.shift();
  r = await swept(w, { deps });
  assert.strictEqual(r.hold, false);
  assert.ok(r.notable.some((l) => l.includes('test-eeee') && l.includes('cannot be read')));
  assert.ok(!fs.existsSync(file));
  fs.writeFileSync(file, '{"pid":"nine"}'); // it parses, and names no process
  assert.strictEqual((await swept(w, { deps })).hold, false);
  write();
  listed.push({ pid: 94001, ppid: 1, started: lstart(Date.now()) });
  r = await swept(w, { deps, bootId: 'boot-B' });
  assert.strictEqual(r.hold, false, 'another boot: no process of that time is left');
  assert.ok(r.notable.some((l) => l.includes('started again')));
});

// ---- a stop of the engine ----

test('a stop of the engine is seen before the next phase, before a launch and before Test, and wins over a setup wait', async (t) => {
  const stopAt = (w, ctl, when, after = () => undefined) => ({ exec: (file, args, o) => { const hit = file === 'git' && when(args); const r = w.exec(file, args, o); if (hit) { ctl.abort('engine-restart'); return after() || r; } return r; } });
  // before the next phase: the allowance of the next one is not even asked for
  let w = world(t);
  let ctl = new AbortController();
  let r = await go(w, { signal: ctl.signal, deps: stopAt(w, ctl, (a) => { if (a.includes('HEAD^{tree}')) { fs.unlinkSync(path.join(w.dir, 'allowance.json')); return true; } return false; }) });
  assert.strictEqual(r.end, 'interrupted');
  assert.ok(!kinds(w).includes('waiting'));
  // before a launch
  w = world(t);
  ctl = new AbortController();
  w.queue.push(edit());
  r = await go(w, { signal: ctl.signal, deps: stopAt(w, ctl, (a) => a.includes('read-tree')) });
  assert.strictEqual(r.end, 'interrupted');
  assert.strictEqual(w.launches.length, 0);
  assert.ok(!kinds(w).includes('started'));
  // before Test
  w = world(t);
  ctl = new AbortController();
  w.queue.push(edit());
  let pushed = false;
  r = await go(w, { signal: ctl.signal, deps: { ...stopAt(w, ctl, (a) => { if (a.includes('push')) pushed = true; return pushed && a.includes('HEAD^{tree}'); }) } });
  assert.strictEqual(r.end, 'interrupted');
  assert.strictEqual(w.testRuns.length, 0);
  assert.strictEqual(w.cp().engine, null);
  assert.ok(!kinds(w).includes('interrupted'), 'Test was not begun');
  // a git call the stop took down: a throw (the clone) and a value (the push)
  for (const word of ['clone', 'push']) {
    w = world(t);
    ctl = new AbortController();
    w.queue.push(edit());
    r = await go(w, { signal: ctl.signal, deps: stopAt(w, ctl, (a) => a.includes(word), () => ({ code: null, signal: 'SIGINT', stdout: '', stderr: '', error: 'killed by SIGINT' })) });
    assert.strictEqual(r.end, 'interrupted', word);
    assert.ok(!kinds(w).includes('waiting'), word);
    assert.strictEqual((await go(w)).end, 'reviewed', word);
  }
});

test('a stop that takes down the checks after a worker, or the restore after Test, is the stop, not a fault: the worker\'s own end is recorded, and Test\'s interrupted event says engine-restart', async (t) => {
  const dies = { code: null, signal: 'SIGINT', stdout: '', stderr: '', error: 'killed by SIGINT' };
  let w = world(t);
  let ctl = new AbortController();
  w.queue.push({ ...edit(), tokens: 400 });
  let r = await go(w, { signal: ctl.signal, deps: { exec: (f, a, o) => { if (f === 'git' && a.includes('add')) { ctl.abort('engine-restart'); return dies; } return w.exec(f, a, o); } } });
  assert.strictEqual(r.end, 'interrupted');
  assert.deepStrictEqual(w.events().slice(-1).map((e) => [e.kind, e.outcome, e.worker.tokens.input]), [['finished', 'ended', 400]]);
  assert.strictEqual(w.cp().engine, null);
  // a launcher that says nothing because the stop took it down: the stop's word
  w = world(t);
  ctl = new AbortController();
  r = await go(w, { signal: ctl.signal, deps: { launchWorker: async () => { ctl.abort('engine-restart'); throw new Error('killed'); } } });
  assert.strictEqual(r.end, 'interrupted');
  assert.deepStrictEqual(w.events().slice(-1).map((e) => [e.kind, e.reason]), [['interrupted', 'engine-restart']]);
  w = world(t);
  ctl = new AbortController();
  w.queue.push(edit());
  r = await go(w, { signal: ctl.signal, deps: { exec: (f, a, o) => { if (f === 'git' && w.testDone && a.includes('read-tree')) { ctl.abort('engine-restart'); return dies; } return w.exec(f, a, o); } } });
  assert.strictEqual(r.end, 'interrupted');
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'interrupted').map((e) => [e.station, e.reason]), [['test', 'engine-restart']]);
  assert.strictEqual(w.cp().engine, null);
});

test('a stop during admit claims nothing, and one that takes the claim\'s call down says nothing of a transport failure', async (t) => {
  let w = world(t);
  let ctl = new AbortController();
  const real = w.github.issue;
  w.github.issue = (...a) => { ctl.abort('engine-restart'); return real(...a); };
  let r = await go(w, { signal: ctl.signal });
  assert.deepStrictEqual([r.end, r.taken], ['interrupted', false]);
  assert.strictEqual(w.blobs.size, 0);
  w = world(t);
  ctl = new AbortController();
  r = await go(w, { signal: ctl.signal, deps: { claimIssue: () => { ctl.abort('engine-restart'); return { ok: false, reason: 'transport', detail: 'killed' }; } } });
  assert.deepStrictEqual([r.end, r.taken], ['interrupted', false]);
  assert.deepStrictEqual(w.lines, []);
  // the blocker read it took down fails closed; that is no refusal: no event, and a later real one is written
  w = world(t);
  ctl = new AbortController();
  w.issues.set(7, goodIssue({ body: 'Blocked by other/repo#9\n\n### Key Files\n\n- `src/a.js`\n' }));
  const other = w.github.for('other/repo'); // the blocker is read through a client for its own repository
  const api = other.api;
  other.api = (args) => { if (args[0] !== 'graphql') return api(args); ctl.abort('engine-restart'); return { stdout: null, failure: 'network-failure', status: null }; };
  r = await go(w, { signal: ctl.signal });
  assert.deepStrictEqual([r.end, r.taken], ['interrupted', false]);
  assert.deepStrictEqual(w.events(), []);
  assert.deepStrictEqual([(await go(w)).reason, (await go(w)).reason], ['blocked', 'blocked']);
  assert.deepStrictEqual(w.events().map((e) => [e.kind, e.reason]), [['refused', 'blocked']], 'once per item and reason');
  // a read of GitHub the stop took down: no line, and the item is taken only once it has a checkpoint
  for (const [call, taken] of [['issue', false], ['defaultBranch', true]]) {
    w = world(t);
    ctl = new AbortController();
    w.github[call] = () => { ctl.abort('engine-restart'); throw new Error('killed by SIGINT'); };
    r = await go(w, { signal: ctl.signal });
    assert.deepStrictEqual([r.end, r.taken], ['interrupted', taken], call);
    assert.ok(!w.lines.some((l) => l.includes('killed')), call);
  }
});

// ---- one folder, two owners; names; texts ----

test('another owner\'s item of the same repository name and number is one line, and that item is left alone', async (t) => {
  const w = world(t);
  await killed(w, edit());
  const before = readText(path.join(w.itemDir, 'checkpoint.json'));
  const events = w.events().length;
  second(w);
  w.lines.length = 0;
  const r = await go(w, { ctx: { slug: 'fork/widgets' } });
  assert.deepStrictEqual([r.end, r.reason, r.taken], ['faulted', 'other-item', false]);
  assert.strictEqual(w.lines.length, 1);
  assert.ok(w.lines[0].includes(`${SLUG}#7`) && w.lines[0].includes('fork/widgets#7'));
  assert.strictEqual(readText(path.join(w.itemDir, 'checkpoint.json')), before);
  assert.strictEqual(w.events().length, events);
});

test('a repository name no folder can have is one line and a result, not a throw', async (t) => {
  const w = world(t);
  const r = await go(w, { ctx: { slug: 'a/b$c' } });
  assert.deepStrictEqual([r.end, r.taken], ['faulted', true]);
  assert.strictEqual(w.lines.length, 1);
  assert.ok(!w.lines[0].includes('checkpoint is damaged'), w.lines[0]);
});

test('the text of a waiting and of a held event holds no path of this machine', async (t) => {
  const w = world(t);
  const home = os.homedir();
  w.queue.push({ outcome: 'died', reason: 'launch-error', card: null, detail: `spawn ${home}/.local/bin/claude ENOENT; the process record ${w.itemDir}/workers/test-a.pid.json was left; ${home}-other stays` });
  await go(w);
  const { text } = w.events().find((e) => e.kind === 'waiting');
  const whole = `spawn ~/.local/bin/claude ENOENT; the process record <engine folder>/items/widgets-7/workers/test-a.pid.json was left; ${home}-other stays`;
  assert.strictEqual(text, cut(whole, 300));
  w.queue.push({ ...edit(), card: cardText('gap', { open: `Is ${w.dir}/x right?` }) });
  await go(w);
  const held = w.events().find((e) => e.kind === 'held');
  // run-item.js's gapFound cuts the line at 400 (a literal here) and the event scrubber runs over the cut text: a path the cut
  // leaves whole becomes <engine folder>/x, one it cuts mid-way is dropped whole.
  const found = `the worker met a gap it cannot settle: Is ${w.dir}/x right?`;
  assert.ok(held.text.includes(pathScrubber(w.dir)(cut(found, 400))) && !held.text.includes(w.dir), held.text);
  assert.ok(!w.cp().held.question.includes(w.dir));
});

test('a path a lower module cut in its middle leaves no piece in the text of an event', async (t) => {
  const w = world(t);
  const home = os.homedir();
  const cuts = [home.slice(0, -1), `${w.dir}`.slice(0, -2), home.slice(0, 3)];
  w.queue.push({ outcome: 'died', reason: 'launch-error', card: null, detail: `one ${cuts[0]}...; two ${cuts[1]}...; three file://${cuts[2]}...; src/... stays; four ${cuts[0]}...` });
  await go(w);
  assert.strictEqual(w.events().find((e) => e.kind === 'waiting').text, 'one ...; two ...; three file://...; src/... stays; four ...');
});

test('a setup wait ends with the step that ends the item, and its event names the step it waited at', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  w.testQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } });
  await go(w);
  const wait = w.events().find((e) => e.kind === 'waiting');
  assert.deepStrictEqual([wait.station, wait.step], ['test', 'affected']);
  const waits = () => Object.keys(JSON.parse(readText(path.join(w.dir, 'waiting.json'))));
  assert.deepStrictEqual(waits(), [`setup:${SLUG}#7`]);
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.deepStrictEqual(waits(), []);
  // and with the one that holds it
  const w2 = world(t);
  w2.queue.push(edit());
  w2.testQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'x' } }, { result: { outcome: 'failed', output: 'not ok\n' } });
  await go(w2);
  setCp(w2, (cp) => { cp.roundTrips = 2; });
  assert.strictEqual((await go(w2)).reason, 'third-trip-back');
  assert.deepStrictEqual(Object.keys(JSON.parse(readText(path.join(w2.dir, 'waiting.json')))), []);
});

test('a long title is cut in the commit\'s subject, never the issue number', async (t) => {
  const w = world(t);
  w.issues.set(7, goodIssue({ title: 'word '.repeat(60).trim() }));
  w.queue.push(edit());
  await go(w);
  const subject = w.sh(w.bare, 'log', '-1', '--format=%s', w.cp().branch);
  assert.ok(subject.endsWith(' (#7)'), subject);
  assert.ok(subject.length <= 120 && subject.length > 110, String(subject.length));
});

// ---- the read and the act before a visit (#6957) ----

const stepStart = require(path.join(LIB, 'engine', 'step-start'));
const { STEPS } = require(path.join(LIB, 'engine', 'shapes'));
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const events = require(path.join(LIB, 'engine', 'events'));
const { NoCredentialError } = require(path.join(LIB, 'engine', 'claim'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));

// An item whose branch is pushed (Build, the checks and Review passed). 'files' are the files its worker changes.
async function pushedItem(t, files = ['src/a.js']) {
  const w = world(t);
  w.queue.push({ act: ({ workDir }) => { for (const f of files) fs.appendFileSync(path.join(workDir, f), '// the item\n'); }, card: cardText('done') });
  assert.strictEqual((await go(w)).end, 'reviewed');
  return w;
}
// A commit on main (trunk) on GitHub, writing 'files' when given; -> its sha.
function onMain(w, files = {}) {
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(w.seed, f), text);
  w.sh(w.seed, 'add', '-A');
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  return w.sh(w.seed, 'rev-parse', 'HEAD');
}
const stateOf = (w, { ctx, deps } = {}) => makeState({ ctx: w.ctx(ctx), deps: w.deps(deps) });
const visit = (w, on, extra, where = STEPS.IMPLEMENT) => stepStart.branchBeforeVisit(stateOf(w, extra), w.cp(), { on, where });
// What a visit leaves as it was when it does not act: the branch on GitHub, the working copy and the checkpoint.
const snapshot = (w) => ({
  remote: w.remoteBranch(w.cp().branch), head: w.sh(w.workDir, 'rev-parse', 'HEAD'), status: w.sh(w.workDir, 'status', '--porcelain'),
  cp: readText(path.join(w.itemDir, 'checkpoint.json')),
});
const waits = (w) => ({ events: w.events().filter((e) => e.kind === 'waiting').length, open: events.readWaiting(w.dir) });
const fetches = (w) => w.calls.filter((c) => c.file === 'git' && c.args.includes('fetch')).length;
const writesOfPulls = (w) => w.writes.filter((x) => /\/pulls(\/\d+)?$/.test(x.path));
// a printed line's spacing is collapsed to one space (item-state's say)
const column = (where) => where.station + ' · ' + where.step + ' ';

test('AC4.2: off and behind -> behind, nothing merged, pushed or changed', async (t) => {
  const w = await pushedItem(t);
  onMain(w);
  const before = snapshot(w);
  const pushes = w.pushes.length;
  assert.deepStrictEqual(visit(w, false), { branchState: 'behind' });
  assert.deepStrictEqual(snapshot(w), before);
  assert.strictEqual(w.pushes.length, pushes);
});

test('AC4.4: holding main -> current', async (t) => {
  const w = await pushedItem(t);
  const before = snapshot(w);
  for (const on of [false, true]) assert.deepStrictEqual(visit(w, on), { branchState: 'current' });
  assert.deepStrictEqual(snapshot(w), before);
});

test('AC5.2: on and behind without conflict -> brought-up-to-date, pushed, start taken from the merge', async (t) => {
  const w = await pushedItem(t);
  const main = onMain(w, { 'b.txt': 'b\n' });
  const { roundTrips, visit: visits, branch } = w.cp();
  const waitsBefore = waits(w);
  assert.deepStrictEqual(visit(w, true), { branchState: 'brought-up-to-date' });
  const head = w.remoteBranch(branch);
  assert.strictEqual(w.sh(w.bare, 'rev-parse', head + '^2'), main, "the merge's second parent is main's tip");
  const cp = w.cp();
  assert.deepStrictEqual(
    [cp.commit, cp.base, cp.startTree, cp.branchUpdate, cp.updating, cp.pushed, cp.roundTrips, cp.visit],
    [head, main, w.sh(w.bare, 'rev-parse', head + '^{tree}'), { commit: head }, null, true, roundTrips, visits],
  );
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), head);
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'refs/engine/base'), main);
  assert.deepStrictEqual(w.lines.filter((l) => l.includes('brought up to date')), [
    '#7 ' + column(STEPS.IMPLEMENT) + branch + ' brought up to date with main at ' + head.slice(0, 7) + '; no visit added',
  ]);
  assert.deepStrictEqual(waits(w), waitsBefore);
});

test('AC6.1: on and a conflict -> conflict with conflictFiles, branch and working copy as before', async (t) => {
  const w = await pushedItem(t, ['src/a.js', 'a.txt']);
  onMain(w, { 'src/a.js': 'module.exports = 2;\n', 'a.txt': 'b\n' });
  const before = snapshot(w);
  const pushes = w.pushes.length;
  assert.deepStrictEqual(visit(w, true, undefined, STEPS.AFFECTED), { branchState: 'conflict', conflictFiles: 2 });
  assert.deepStrictEqual(snapshot(w), before);
  assert.strictEqual(w.pushes.length, pushes);
  assert.deepStrictEqual(w.lines.filter((l) => l.includes('conflicts with main')), [
    '#7 ' + column(STEPS.AFFECTED) + w.cp().branch + ' conflicts with main in 2 file(s); left as it was',
  ]);
});

test('AC7.1/AC7.4: moved -> update-failed moved, the branch left as it was, no wait started', async (t) => {
  const w = await pushedItem(t);
  const main = onMain(w);
  w.sh(w.bare, 'update-ref', 'refs/heads/' + w.cp().branch, main); // another hand moved the branch
  const before = snapshot(w);
  const waitsBefore = waits(w);
  assert.deepStrictEqual(visit(w, true), { branchState: 'update-failed', cause: 'moved' });
  assert.deepStrictEqual(snapshot(w), before);
  assert.deepStrictEqual(waits(w), waitsBefore);
});

test('AC7.2/AC7.4: push refused -> update-failed push-refused, no wait started', async (t) => {
  const w = await pushedItem(t);
  onMain(w, { 'b.txt': 'b\n' });
  const hooks = path.join(w.bare, 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const remote = w.remoteBranch(w.cp().branch);
  const waitsBefore = waits(w);
  assert.deepStrictEqual(visit(w, true), { branchState: 'update-failed', cause: 'push-refused' });
  assert.strictEqual(w.remoteBranch(w.cp().branch), remote);
  assert.deepStrictEqual(waits(w), waitsBefore);
  assert.strictEqual(w.cp().branchUpdate == null, true, 'no update is remembered');
});

test('AC7.3/AC7.4: an unknown result -> update-failed error (the branch head cannot be read), no wait started', async (t) => {
  const w = await pushedItem(t);
  onMain(w);
  w.sh(w.bare, 'update-ref', '-d', 'refs/heads/' + w.cp().branch); // the head read fails with a GithubError
  const waitsBefore = waits(w);
  const pushes = w.pushes.length;
  assert.deepStrictEqual(visit(w, true), { branchState: 'update-failed', cause: 'error' });
  assert.strictEqual(w.pushes.length, pushes);
  assert.deepStrictEqual(waits(w), waitsBefore);
});

test('AC8.2: the fetch fails -> unread fetch-failed, on or off', async (t) => {
  const w = await pushedItem(t);
  onMain(w);
  const exec = (file, args, o) => (file === 'git' && args.includes('fetch') ? { code: 1, signal: null, stdout: '', stderr: 'fatal: unable to access', error: 'exited with 1' } : w.exec(file, args, o));
  const before = snapshot(w);
  for (const on of [false, true]) assert.deepStrictEqual(visit(w, on, { deps: { exec } }), { branchState: 'unread', cause: 'fetch-failed' });
  assert.deepStrictEqual(snapshot(w), before);
});

test('AC8.3: another read failure -> unread error (holdsBase on a commit the copy lacks; a missing credential)', async (t) => {
  const w = await pushedItem(t);
  onMain(w);
  // git merge-base answers as it does for a commit the copy lacks
  const exec = (file, args, o) => (file === 'git' && args.includes('merge-base') ? { code: 128, signal: null, stdout: '', stderr: 'fatal: Not a valid commit name', error: 'exited with 128' } : w.exec(file, args, o));
  for (const on of [false, true]) assert.deepStrictEqual(visit(w, on, { deps: { exec } }), { branchState: 'unread', cause: 'error' });
  // a credential gone for the fetch: only the remote call asks for it
  const real = w.github.gitEnv.bind(w.github);
  const github = { ...w.github, gitEnv: (o = {}) => { if (o.remote) throw new NoCredentialError('none in the keychain'); return real(o); } };
  for (const on of [false, true]) assert.deepStrictEqual(visit(w, on, { ctx: { github } }), { branchState: 'unread', cause: 'error' });
});

test('AC17.1: a recorded update reads as brought-up-to-date once the branch is current, nothing pushed', async (t) => {
  const w = await pushedItem(t);
  setCp(w, (cp) => { cp.branchUpdate = { commit: cp.commit }; });
  const before = snapshot(w);
  const pushes = w.pushes.length;
  for (const on of [false, true]) assert.deepStrictEqual(visit(w, on), { branchState: 'brought-up-to-date' });
  assert.deepStrictEqual(snapshot(w), before);
  assert.strictEqual(w.pushes.length, pushes);
});

test('AC19.1: an open pull request -> update-failed pull-request-open, nothing pushed, the pull request neither closed nor opened', async (t) => {
  const w = await pushedItem(t);
  onMain(w, { 'b.txt': 'b\n' });
  w.pulls.set(60, { number: 60, state: 'open', head: w.cp().branch });
  setCp(w, (cp) => { cp.pr = 60; });
  const before = snapshot(w);
  const pushes = w.pushes.length;
  const pullWrites = writesOfPulls(w).length;
  assert.deepStrictEqual(visit(w, true), { branchState: 'update-failed', cause: 'pull-request-open' });
  assert.deepStrictEqual(snapshot(w), before);
  assert.strictEqual(w.pushes.length, pushes);
  assert.strictEqual(writesOfPulls(w).length, pullWrites);
  assert.strictEqual(w.pulls.get(60).state, 'open');
  // a failed read of the pull request is update-failed error, nothing pushed
  setCp(w, (cp) => { cp.pr = 99; });
  assert.deepStrictEqual(visit(w, true), { branchState: 'update-failed', cause: 'error' });
  assert.strictEqual(w.pushes.length, pushes);
  // a closed one is no bar
  w.pulls.get(60).state = 'closed';
  setCp(w, (cp) => { cp.pr = 60; });
  assert.deepStrictEqual(visit(w, true), { branchState: 'brought-up-to-date' });
});

test('an uncommitted start tree -> update-failed error, nothing merged', async (t) => {
  const w = await pushedItem(t);
  onMain(w);
  setCp(w, (cp) => { cp.startTree = w.sh(w.workDir, 'rev-parse', cp.base + '^{tree}'); });
  const before = snapshot(w);
  const pushes = w.pushes.length;
  assert.deepStrictEqual(visit(w, false), { branchState: 'behind' }, 'the read still runs');
  assert.deepStrictEqual(visit(w, true), { branchState: 'update-failed', cause: 'error' });
  assert.deepStrictEqual(snapshot(w), before);
  assert.strictEqual(w.pushes.length, pushes);
});

test("a remembered update and a branch behind again -> this visit's own state", async (t) => {
  const w = await pushedItem(t);
  onMain(w, { 'b.txt': 'b\n' });
  assert.deepStrictEqual(visit(w, true), { branchState: 'brought-up-to-date' });
  const first = w.cp().branchUpdate.commit;
  onMain(w, { 'c.txt': 'c\n' });
  assert.deepStrictEqual(visit(w, false), { branchState: 'behind' });
  assert.deepStrictEqual(w.cp().branchUpdate, { commit: first }, 'the read alone keeps the remembered update');
  assert.deepStrictEqual(visit(w, true), { branchState: 'brought-up-to-date' });
  const second = w.remoteBranch(w.cp().branch);
  assert.notStrictEqual(second, first);
  assert.deepStrictEqual(w.cp().branchUpdate, { commit: second });
});

test("the three callers' bringUpToDate without fetched fetch as before; the visit's read and act share one fetch", async (t) => {
  const w = await pushedItem(t);
  onMain(w, { 'b.txt': 'b\n' });
  let n = fetches(w);
  assert.deepStrictEqual(visit(w, true), { branchState: 'brought-up-to-date' });
  assert.strictEqual(fetches(w) - n, 1, 'one fetch for the read and the act');
  onMain(w, { 'c.txt': 'c\n' });
  n = fetches(w);
  assert.strictEqual(stepStart.bringUpToDate(stateOf(w), w.cp()).state, 'merged');
  assert.strictEqual(fetches(w) - n, 1, 'bringUpToDate with no fetched option fetches once');
});

test('a failed checkpoint write after the push throws; the next pass, with the setting off, settles the pushed merge through cp.updating', async (t) => {
  const w = await pushedItem(t);
  const main = onMain(w, { 'b.txt': 'b\n' });
  const real = checkpoint.writeCheckpoint;
  checkpoint.writeCheckpoint = (dir, c, ...rest) => { if (c.branchUpdate && c.updating === null) throw new Error('disk full'); return real(dir, c, ...rest); };
  try {
    assert.throws(() => visit(w, true), /disk full/);
  } finally { checkpoint.writeCheckpoint = real; }
  const head = w.remoteBranch(w.cp().branch);
  assert.strictEqual(w.sh(w.bare, 'rev-parse', head + '^2'), main, 'the merge went out');
  assert.strictEqual(w.cp().updating, head, 'recorded before the push');
  assert.notStrictEqual(w.cp().commit, head);
  const pushes = w.pushes.length;
  assert.deepStrictEqual(visit(w, false), { branchState: 'brought-up-to-date' });
  const cp = w.cp();
  assert.deepStrictEqual([cp.commit, cp.base, cp.updating, cp.branchUpdate, cp.pushed], [head, main, null, { commit: head }, true]);
  assert.strictEqual(w.pushes.length, pushes, 'nothing merged or pushed again');
  assert.strictEqual(w.remoteBranch(cp.branch), head);
});

test('a leftover cp.updating whose push never went out is no settled merge: with the setting off the read says behind and nothing is pushed', async (t) => {
  const w = await pushedItem(t);
  onMain(w);
  setCp(w, (cp) => { cp.updating = 'f'.repeat(40); });
  const pushes = w.pushes.length;
  assert.deepStrictEqual(visit(w, false), { branchState: 'behind' });
  assert.strictEqual(w.pushes.length, pushes);
});

test('a fault of the act or of settling a recorded merge is said with its message before update-failed error', async (t) => {
  const w = await pushedItem(t);
  onMain(w, { 'b.txt': 'b\n' });
  const said = () => w.lines.filter((l) => l.includes('could not be brought up to date'));
  const real = workspace.updateFromBase;
  workspace.updateFromBase = () => { throw new Error('the act broke'); };
  try {
    assert.deepStrictEqual(visit(w, true), { branchState: 'update-failed', cause: 'error' });
  } finally { workspace.updateFromBase = real; }
  assert.deepStrictEqual(said(), ['#7 ' + column(STEPS.IMPLEMENT) + w.cp().branch + ' could not be brought up to date with main (the act broke); left as it was']);
  // a merge an earlier pass pushed (cp.updating is the head on GitHub) whose settling throws
  const main = onMain(w);
  w.sh(w.bare, 'update-ref', 'refs/heads/' + w.cp().branch, main);
  setCp(w, (cp) => { cp.updating = main; });
  const second = workspace.secondParent;
  workspace.secondParent = () => { throw new Error('the settling broke'); };
  try {
    assert.deepStrictEqual(visit(w, false), { branchState: 'update-failed', cause: 'error' });
  } finally { workspace.secondParent = second; }
  assert.strictEqual(said().length, 2);
  assert.match(said()[1], /could not be brought up to date with main \(the settling broke\); left as it was$/);
});

test('a conflict result with no files -> update-failed error', async (t) => {
  const w = await pushedItem(t);
  onMain(w);
  const real = workspace.updateFromBase;
  workspace.updateFromBase = () => ({ state: 'conflict', files: [] });
  try {
    assert.deepStrictEqual(visit(w, true), { branchState: 'update-failed', cause: 'error' });
  } finally { workspace.updateFromBase = real; }
});

test('branchBeforeVisit with no options reads with the setting off', async (t) => {
  const w = await pushedItem(t);
  onMain(w);
  assert.deepStrictEqual(stepStart.branchBeforeVisit(stateOf(w), w.cp()), { branchState: 'behind' });
});

test('a merge of main carries its record in one patch: commit, base and a medium item\'s tasks re-anchored, base nowhere else (#7023)', async (t) => {
  const w = await pushedItem(t);
  const start = w.cp();
  setCp(w, (cp) => { cp.route = 'medium'; cp.tasks = { current: null, built: [1], trips: {}, itemTrips: 0, from: start.base }; });
  const main = onMain(w, { 'b.txt': 'b\n' });
  const r = stepStart.bringUpToDate(stateOf(w), w.cp());
  assert.strictEqual(r.state, 'merged');
  // a caller records the merge only through the patch: base is not beside it, so a move without the patch has no base
  assert.deepStrictEqual(Object.keys(r).sort(), ['commit', 'fetched', 'patch', 'state']);
  assert.deepStrictEqual(r.patch, { commit: r.commit, base: main, tasks: { current: null, built: [1], trips: {}, itemTrips: 0, from: r.commit, kept: ['src/a.js'] } });
});

test('the visit\'s update of a medium item records the merge\'s patch, its tasks re-anchored (#7023)', async (t) => {
  const w = await pushedItem(t);
  const start = w.cp();
  setCp(w, (cp) => { cp.route = 'medium'; cp.tasks = { current: null, built: [1], trips: {}, itemTrips: 0, from: start.base }; });
  onMain(w, { 'b.txt': 'b\n' });
  assert.deepStrictEqual(visit(w, true), { branchState: 'brought-up-to-date' });
  const cp = w.cp();
  assert.deepStrictEqual([cp.tasks.from, cp.tasks.kept], [cp.commit, ['src/a.js']], "main's b.txt is never the task's");
});

test('off the medium route a merge\'s patch is its commit and base alone', async (t) => {
  const w = await pushedItem(t);
  const main = onMain(w, { 'b.txt': 'b\n' });
  const r = stepStart.bringUpToDate(stateOf(w), w.cp());
  assert.deepStrictEqual(r.patch, { commit: r.commit, base: main });
});
