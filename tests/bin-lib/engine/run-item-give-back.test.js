'use strict';
// Giving back at Build on a card's Needs line (#7018): afterWorker asks judge-try's givesBackAtBuild before the try is
// judged, and a give-back need under the setting line ends the item through the give-back act. A sibling suite of
// run-item.test.js on run-item-harness.js; the engine-world helper holds the fakes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const giveBackMod = require(path.join(LIB, 'engine', 'give-back'));
const { world, cardText, SLUG } = require('./engine-world');
const { go, edit, kinds, secondEngine, goTest } = require('./run-item-harness');

const ROOT = path.join(__dirname, '..', '..', '..');
const MARKER = (need) => `<!-- engine-given-back widgets#7 ${need} -->`;

// A valid card with a Needs line between Open: and STATUS:.
const needsCard = (status, needs) => cardText(status).replace(`STATUS: ${status}`, `Needs: ${needs}\nSTATUS: ${status}`);
// The setting line turned on the way #7016's test does: the admitted plan rewritten with wider true.
const wider = (w) => ({ deps: { onTaken: () => { checkpoint.writeAdmit(w.itemDir, { ...checkpoint.readAdmit(w.itemDir), wider: true }); } } });
const givenEvents = (w) => w.events().filter((e) => e.kind === 'given-back');
const givenComments = (w) => w.comments.filter((c) => c.number === 7 && c.body.includes('engine-given-back'));
const itemBranches = (w) => w.sh(w.bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/item/').trim();

// Every worker block of every event, summed; and the tally files' own sum (the largest value per message id): run-item.test.js's rule.
const KINDS = ['input', 'output', 'cacheWrite', 'cacheRead'];
function eventTokens(w) {
  const sum = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  for (const e of w.events()) if (e.worker) for (const k of KINDS) sum[k] += e.worker.tokens[k];
  return sum;
}
function tallyTokens(w, dir) {
  const sum = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.tally.jsonl'))) {
    const best = new Map();
    for (const line of readText(path.join(dir, f)).split('\n').filter(Boolean)) {
      const o = JSON.parse(line);
      if (typeof o.id !== 'string') continue;
      const cur = best.get(o.id) || { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
      for (const k of KINDS) cur[k] = Math.max(cur[k], o.u[k]);
      best.set(o.id, cur);
    }
    for (const u of best.values()) for (const k of KINDS) sum[k] += u[k];
  }
  return sum;
}

test('AC1.1: with the line on, Needs: network ... STATUS: partial ends the item given back at Build', async (t) => {
  const w = world(t);
  w.labelsTrack = true;
  w.queue.push(edit('p', needsCard('partial', 'network to add the package yaml')), edit('p', cardText('partial')));
  const r = await go(w, wider(w));
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'network']);
  const given = givenEvents(w);
  assert.strictEqual(given.length, 1);
  assert.deepStrictEqual([given[0].where, given[0].need, typeof given[0].points], ['build', 'network', 'number']);
  assert.strictEqual(givenComments(w).length, 1);
  assert.strictEqual(givenComments(w)[0].body.split('\n').pop(), MARKER('network'));
  assert.ok(!kinds(w).includes('held'));
  const finished = w.events().filter((e) => e.kind === 'finished' && e.station === 'build' && e.step === 'implement');
  assert.strictEqual(finished.length, 1);
  assert.strictEqual(w.launches.length, 1, 'only one worker launched');
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the folder is removed');
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true, 'the claim is released');
  assert.ok(w.issues.get(7).labels.includes('ready'), 'the issue keeps ready');
  assert.strictEqual(itemBranches(w), '', 'no item branch on the remote');
});

test('AC1.2: the same card with the line absent ends as today', async (t) => {
  const w = world(t);
  w.queue.push(edit('p', needsCard('partial', 'network to add the package yaml')), edit('p', needsCard('partial', 'network to add the package yaml')));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  assert.strictEqual(w.launches.length, 2);
  assert.strictEqual(givenEvents(w).length, 0);
  assert.strictEqual(givenComments(w).length, 0);
});

test('AC2.1/AC2.2/AC2.3: the comment\'s first three lines and marker', async (t) => {
  const w = world(t);
  w.queue.push(edit('p', needsCard('partial', 'network to add the package yaml')));
  await go(w, wider(w));
  const lines = givenComments(w)[0].body.split('\n');
  assert.strictEqual(lines[0], 'The engine gives this item back at Build: the work needs something no engine worker may do.');
  assert.ok(lines[1].startsWith("  Needs, in the builder's words and not checked: "), lines[1]);
  assert.ok(lines[2].includes("Built, in the builder's words: a change. Changed: src/a.js (1 line)."), lines[2]);
  assert.ok(!lines[2].includes('Nothing was built.'), lines[2]);
  assert.strictEqual(lines[lines.length - 2], '  it back again, for the price of another build.', 'a small item has no plan to pay for again');
  assert.strictEqual(lines[lines.length - 1], MARKER('network'));
});

test('AC3.1: Needs: other jq is not on this machine goes on to Test', async (t) => {
  const w = world(t);
  w.queue.push(edit('d', needsCard('done', 'other jq is not on this machine')));
  const r = await goTest(w, wider(w));
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(w.testRuns.length, 1);
  assert.strictEqual(givenEvents(w).length, 0);
});

test('AC4.1: STATUS: done with Needs: tool jq is given back and not committed', async (t) => {
  const w = world(t);
  w.queue.push(edit('d', needsCard('done', 'tool jq')));
  const r = await go(w, wider(w));
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'tool']);
  assert.ok(!w.events().some((e) => e.station === 'build' && e.step === 'commit'), 'no build.commit step');
  assert.strictEqual(itemBranches(w), '', 'the item branch is removed');
  assert.strictEqual(w.testRuns.length, 0);
});

test('AC4.2: STATUS: gap with Needs: network to add yaml is given back, no gap hold', async (t) => {
  const w = world(t);
  const card = cardText('gap', { open: 'Which of the two readings?', reading: 'the first' }).replace('STATUS: gap', 'Needs: network to add yaml\nSTATUS: gap');
  w.queue.push({ ...edit(), card });
  const r = await go(w, wider(w));
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'network']);
  assert.ok(!kinds(w).includes('held'));
  assert.strictEqual(givenEvents(w).length, 1);
});

test('AC5.1: Needs: github mark the digest entry #1426 as done; done-when: no gives nothing back', async (t) => {
  const w = world(t);
  w.queue.push(edit('d', needsCard('done', 'github mark the digest entry #1426 as done; done-when: no')));
  const r = await goTest(w, wider(w));
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(givenEvents(w).length, 0);
});

test('AC8.1: with the line absent, Needs: network writes no given-back event and posts no comment', async (t) => {
  const w = world(t);
  w.queue.push(edit('d', needsCard('done', 'network to add the package yaml')));
  const r = await goTest(w);
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(givenEvents(w).length, 0);
  assert.strictEqual(givenComments(w).length, 0);
});

test('a Build worker that dies with a give-back Needs line under the setting line gives nothing back', async (t) => {
  const w = world(t);
  const card = needsCard('partial', 'network to add the package yaml');
  w.queue.push({ ...edit('p', card), outcome: 'died', reason: 'exit' }, { ...edit('p', card), outcome: 'died', reason: 'exit' });
  const r = await go(w, wider(w));
  assert.notStrictEqual(r.end, 'given-back');
  assert.ok(w.launches.length >= 1);
  assert.strictEqual(givenEvents(w).length, 0);
  assert.strictEqual(givenComments(w).length, 0);
});

test('spentOf: the given-back points are the item\'s worker blocks since its planned event, weighed; 0 with no weights.json', async (t) => {
  const weights = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', 'engine', 'examples', 'weights.json'), 'utf8'));
  const w = world(t);
  fs.writeFileSync(path.join(w.dir, 'weights.json'), JSON.stringify(weights));
  w.queue.push(edit('p', cardText('partial')), edit('p', needsCard('partial', 'sandbox the test needs a port')));
  const r = await go(w, wider(w));
  assert.strictEqual(r.end, 'given-back');
  const mine = w.events().filter((e) => e.repo === SLUG && e.item === 7);
  const from = mine.map((e) => e.kind).lastIndexOf('planned');
  assert.ok(from >= 0);
  assert.strictEqual(mine.slice(from).filter((e) => e.worker).length, 2, 'both Build tries count');
  // each fake Build try is one sonnet message of 100 input, 10 output, 5 cache-write and 1 cache-read tokens (engine-world.js):
  // (100 x 0.16 + 10 x 0.80 + 5 x 0.20 + 1 x 0.004) / 1,000,000 = 0.000025004 points a try, two tries 0.000050008
  assert.ok(Math.abs(givenEvents(w)[0].points - 0.000050008) < 1e-15, String(givenEvents(w)[0].points));

  const bare = world(t);
  bare.queue.push(edit('p', needsCard('partial', 'sandbox the test needs a port')));
  await go(bare, wider(bare));
  assert.strictEqual(givenEvents(bare)[0].points, 0);
});

// the timeout: a run that never reaches the give-back would leave the kill's promise pending
test('a stop after the finished event and before the give-back: a second engine gives the item back once', { timeout: 120000 }, async (t) => {
  const w = world(t);
  const card = needsCard('partial', 'network to add the package yaml');
  w.queue.push(edit('p', card));
  const tallies = path.join(w.root, 'tallies');
  fs.mkdirSync(tallies);
  // the in-process kill: the give-back act never runs and the run never settles, as after SIGKILL
  const real = giveBackMod.giveBack;
  await new Promise((resolve) => {
    t.mock.method(giveBackMod, 'giveBack', () => { resolve(); return new Promise(() => {}); });
    go(w, wider(w)); // never settles
  });
  t.mock.restoreAll();
  assert.strictEqual(giveBackMod.giveBack, real);
  assert.strictEqual(givenEvents(w).length, 0);
  const finished = w.events().filter((e) => e.kind === 'finished' && e.station === 'build' && e.step === 'implement');
  assert.strictEqual(finished.length, 1, 'the finished event was appended before the stop');
  // the tallies are kept before the folder goes, for the token check
  const keep = () => { const d = path.join(w.itemDir, 'workers'); for (const f of fs.readdirSync(d).filter((n) => n.endsWith('.tally.jsonl'))) fs.copyFileSync(path.join(d, f), path.join(tallies, f)); };
  secondEngine(w);
  w.queue.push(edit('p', card));
  t.mock.method(giveBackMod, 'giveBack', (...a) => { keep(); return real(...a); });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'network']);
  assert.strictEqual(givenEvents(w).length, 1);
  assert.strictEqual(givenComments(w).length, 1);
  assert.strictEqual(w.launches.length, 2, 'the stopped try and its repeat: two Build launches');
  assert.deepStrictEqual(eventTokens(w), tallyTokens(w, tallies));
});
