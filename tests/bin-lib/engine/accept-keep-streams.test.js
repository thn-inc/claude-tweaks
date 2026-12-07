'use strict';
// An item that ends at Accept keeps its Build streams (#6544), over the engine world (real git, fake GitHub). A sibling of
// accept.test.js, which sits at the duration ceiling (tests/run-tests-shard.test.js); the world set-up is accept-fixture.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const { run, answer, asked } = require('./accept-fixture');

const BUILD_STREAM = /^build-\d+-\d+\.(?:out|tally)\.jsonl$/;
const streamsIn = (dir) => new Map(fs.readdirSync(dir).filter((n) => BUILD_STREAM.test(n)).map((n) => [n, fs.readFileSync(path.join(dir, n))]));
const keptFolder = (w) => path.join(w.dir, 'kept-streams', `widgets-7-${workspace.runOf(w.cp().branch)}`);

test('AC1.1: an item that ends at Accept keeps its Build streams byte for byte', async (t) => {
  const { w } = await asked(t);
  const source = streamsIn(path.join(w.itemDir, 'workers'));
  assert.ok(source.size > 0, 'the fake world\'s Build wrote at least one stream');
  const folder = keptFolder(w);
  answer(w, '/answer accept');
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  const kept = streamsIn(folder);
  assert.deepStrictEqual([...kept.keys()].sort(), [...source.keys()].sort());
  for (const [name, bytes] of source) assert.ok(kept.get(name).equals(bytes), name);
});

test('AC7.1: the events of an end at Accept are the same with and without a copy', async (t) => {
  // the pickup fields name the answering comment (decided-pickup.test.js pins them); this test compares the arms' other fields
  const bare = (w) => w.events().map(({ key, at, answer: _answer, answeredAt: _answeredAt, ...rest }) => rest);
  const ended = async (stub) => {
    const { w } = await asked(t);
    if (stub) t.mock.method(workspace, 'keepBuildStreams', () => ({ copied: 0, keptDir: null }));
    const before = w.events().length;
    answer(w, '/answer accept');
    await run(w);
    const events = bare(w).slice(before);
    if (stub) workspace.keepBuildStreams.mock.restore();
    return events;
  };
  // the events an end at Accept writes with the copy stubbed out (the engine before #6544): a new event at the call site fails both arms
  const recorded = [
    { repo: 'acme/widgets', item: 7, kind: 'decided', station: 'accept', step: 'ask', decision: 'accept', by: 'maintainer', v: 2, order: null, account: 'primary' },
  ];
  assert.deepStrictEqual(await ended(false), recorded);
  assert.deepStrictEqual(await ended(true), recorded);
});

test('AC5.1: a kill after the copy and before the removal copies again on the next pass with the same bytes and no fault', async (t) => {
  const { w } = await asked(t);
  const source = streamsIn(path.join(w.itemDir, 'workers'));
  const folder = keptFolder(w);
  answer(w, '/answer accept');
  const rename = fs.renameSync;
  let kills = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from === w.itemDir && kills++ === 0) throw Object.assign(new Error('killed at the folder\'s removal'), { code: 'EKILL' });
    return rename(from, to);
  });
  await assert.rejects(run(w), /could not be moved aside/);
  assert.deepStrictEqual(await run(w), { end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  const kept = streamsIn(folder);
  assert.deepStrictEqual([...kept.keys()].sort(), [...source.keys()].sort());
  for (const [name, bytes] of source) assert.ok(kept.get(name).equals(bytes), name);
  assert.ok(!w.lines.some((l) => l.includes('could not be kept')), w.lines.join('\n'));
});

test('AC3.1: a copy that fails at Accept prints one line, still removes the folder and returns today\'s result', async (t) => {
  const { w } = await asked(t);
  fs.writeFileSync(path.join(w.dir, 'kept-streams'), 'in the way');
  answer(w, '/answer accept');
  assert.deepStrictEqual(await run(w), { end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(w.lines.filter((l) => l.includes('could not be kept')).length, 1, w.lines.join('\n'));
});
