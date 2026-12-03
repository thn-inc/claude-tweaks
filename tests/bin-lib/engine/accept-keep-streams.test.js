'use strict';
// An item that ends at Accept keeps its Build streams (#6544), over the engine world (real git, fake GitHub). A sibling of
// accept.test.js, which sits at the duration ceiling (tests/run-tests-shard.test.js); the world set-up below mirrors its own.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const { world, runWith, cardText } = require('./engine-world');

const edit = () => ({
  act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// the change\n'); },
  card: cardText('done'),
});
const atAccept = (s, cp) => (checkpoint.phaseOf(cp) === 'accept' ? { end: 'at-accept' } : null);
const writeCp = (w, patch) => fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), ...patch }));
const run = (w, { ctx, deps } = {}) => accept.runAccept(makeState({ ctx: w.ctx(ctx), deps: w.deps(deps) }), w.cp(), {});
const answer = (w, body) => w.comments.push({ number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body });

// An item taken through Build, Test, Review and Merge for real, stopped where Accept begins, with its question asked.
async function asked(t) {
  const w = world(t, { labelsTrack: true, untilMerge: false, ghCap: 2000 });
  w.queue.push(edit());
  const r = await runWith(w, runItem, { deps: { beforeStep: atAccept } });
  assert.ok(['merged', 'at-accept'].includes(r.end), JSON.stringify(r));
  fs.appendFileSync(path.join(w.seed, 'src', 'a.js'), '// the change\n');
  w.sh(w.seed, 'commit', '-am', 'Do a thing (#7)');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  writeCp(w, { mergeCommit: w.sh(w.seed, 'rev-parse', 'HEAD') });
  w.issues.get(7).state = 'CLOSED';
  w.lines.length = 0;
  await run(w);
  assert.ok(w.cp().question, 'the question is asked');
  return { w };
}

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
  const bare = (w) => w.events().map(({ key, at, ...rest }) => rest);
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
  const kept = await ended(false);
  const none = await ended(true);
  assert.ok(kept.length > 0);
  assert.deepStrictEqual(kept, none);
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
