'use strict';
// The v6 baseline (#6389): the median weighted points per merged size:low record of v6's session lane
// (and, by the same rule, per merged size:medium record). Every test builds its own archive,
// transcripts and fake gh runner; nothing reads the real machine.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir, removeScratchDir } = require('../../helpers/tmp-dir');
const { readText } = require('../../helpers/read-skill');
const { chmodDenialSkip } = require('../../helpers/root');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { RULE, SIZES, ruleFor, MAX_RECORDS, computeBaseline, selectRuns, familyOf, attribute, pointsOf, median, validateBaseline, committedBaseline, validateCommittedBaseline } = require(path.join(LIB, 'engine', 'baseline'));
// The command line lives in tools/ (only worker.js under lib/engine/ may start a process).
const { run } = require(path.join(__dirname, '..', '..', '..', 'tools', 'engine-baseline'));

const WEIGHTS_FILE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'weights.json');
const WEIGHTS = JSON.parse(readText(WEIGHTS_FILE));
const NOW = new Date('2026-11-30T12:00:00Z');

// `cwd`, when given, is the line's top-level working folder; `timestamp` defaults to one fixed instant.
const line = (id, model, [input, output, cacheWrite, cacheRead], cwd, timestamp = '2026-11-01T00:00:00Z') => JSON.stringify({
  timestamp, type: 'assistant', ...(cwd === undefined ? {} : { cwd }),
  message: {
    id, role: 'assistant', model,
    usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead },
  },
});

// A fixture world: a temp archive, a temp config dir, an engine dir holding the example weights, and a gh table.
function world() {
  const root = scratchDir('baseline-test-');
  const archive = path.join(root, 'archive');
  const config = path.join(root, 'config');
  const engine = path.join(root, 'engine');
  fs.mkdirSync(archive, { recursive: true });
  fs.mkdirSync(path.join(config, 'projects', '-proj'), { recursive: true });
  fs.mkdirSync(engine, { recursive: true });
  fs.copyFileSync(WEIGHTS_FILE, path.join(engine, 'weights.json'));
  const prs = new Map();
  const issues = new Map();
  const calls = [];
  const w = {
    root, archive, config, engine, prs, issues, calls,
    addRun(runId, { sessionId, pr, lane, ownerOnly = false, extra = {} } = {}) {
      const dir = path.join(w.archive, runId);
      fs.mkdirSync(dir, { recursive: true });
      const state = ownerOnly ? { owner: { sessionId } } : { sessionId, owner: { sessionId } };
      Object.assign(state, extra);
      if (pr !== undefined) state.pr = { number: pr, url: 'x' };
      fs.writeFileSync(path.join(dir, 'run-state.json'), JSON.stringify(state));
      if (lane) fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ lane }));
    },
    addTranscript(sessionId, lines, subagents = {}) {
      const base = path.join(config, 'projects', '-proj');
      fs.writeFileSync(path.join(base, `${sessionId}.jsonl`), lines.join('\n') + '\n');
      for (const [rel, subLines] of Object.entries(subagents)) {
        const file = path.join(base, sessionId, 'subagents', rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, subLines.join('\n') + '\n');
      }
    },
    // One record that qualifies on every filter.
    addQualifying(record, { mergedAt, runId, outputTokens = 1000000, size = 'size:low' }) {
      const sessionId = `s-${record}`;
      const pr = 10000 + record;
      w.addRun(runId || `2026-11-01T000000-record-${record}`, { sessionId, pr });
      w.addTranscript(sessionId, [line(`m-${record}`, 'claude-opus-5-5', [0, outputTokens, 0, 0])]);
      prs.set(pr, { state: 'MERGED', mergedAt, closingIssuesReferences: [{ number: record }] });
      issues.set(record, { labels: [{ name: size }], state: 'CLOSED' });
    },
    runner(args) {
      calls.push(args.join(' '));
      if (args[0] === 'pr' && args[1] === 'view' && args[3] === '--json' && args[4] === 'state,mergedAt,closingIssuesReferences') {
        const pr = prs.get(Number(args[2]));
        if (!pr) throw new Error(`no pr ${args[2]}`);
        return JSON.stringify(pr);
      }
      if (args[0] === 'issue' && args[1] === 'view' && args[3] === '--json' && args[4] === 'labels,state') {
        const issue = issues.get(Number(args[2]));
        if (!issue) throw new Error(`no issue ${args[2]}`);
        return JSON.stringify(issue);
      }
      throw new Error(`unexpected ${args.join(' ')}`);
    },
    io() {
      const out = { stdout: '', stderr: '' };
      out.deps = {
        runner: w.runner, now: NOW, env: {}, homedir: root,
        stdout: (s) => { out.stdout += s; }, stderr: (s) => { out.stderr += s; },
        git: () => { throw new Error('git not expected'); },
      };
      return out;
    },
    argv() { return ['--archive', w.archive,'--config-dir', config, '--engine-dir', engine]; },
    written() { return JSON.parse(readText(path.join(engine, 'baseline.json'))); },
  };
  return w;
}

const day = (n) => `2026-10-${String(n).padStart(2, '0')}T10:00:00Z`;

test('AC4.1: baseline.json names its records, date and counting rule, and is marked thin with fewer than ten records', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  w.addQualifying(3, { mergedAt: day(3) });
  const io = w.io();
  const code = await run(w.argv(), io.deps);
  assert.strictEqual(code, 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(validateBaseline(b), { ok: true, errors: [] });
  assert.deepStrictEqual(b.records.map((r) => r.record), [3, 2, 1]);
  assert.strictEqual(b.date, '2026-11-30');
  assert.strictEqual(b.rule, RULE);
  assert.strictEqual(b.thin, true);
  assert.strictEqual(b.weights, WEIGHTS.measured);
  assert.strictEqual(io.stdout, `baseline: 1.35 over 3 records, thin -> ${path.join(w.engine, 'baseline.json')}\n`);
});

test('AC4.1: ten records are not thin', async () => {
  const ten = world();
  for (let r = 1; r <= 10; r++) ten.addQualifying(r, { mergedAt: day(r) });
  const io = ten.io();
  assert.strictEqual(await run(ten.argv(), io.deps), 0, io.stderr);
  const b = ten.written();
  assert.strictEqual(b.thin, false);
  assert.strictEqual(b.records.length, 10);
  assert.ok(!io.stdout.includes('thin'));
});

test('nine records are thin', async () => {
  const nine = world();
  for (let r = 1; r <= 9; r++) nine.addQualifying(r, { mergedAt: day(r) });
  const io = nine.io();
  assert.strictEqual(await run(nine.argv(), io.deps), 0, io.stderr);
  const b = nine.written();
  assert.strictEqual(b.records.length, 9);
  assert.strictEqual(b.thin, true);
  assert.match(io.stdout, /over 9 records, thin -> /);
  assert.deepStrictEqual(validateBaseline(b), { ok: true, errors: [] });
});

test('AC4.1: no more than thirty records are counted, the most recently merged first, and the rest are skipped over-cap', async () => {
  const many = world();
  // Record 1 is merged earliest but its run id is the newest of all.
  many.addQualifying(1, { mergedAt: day(1), runId: '2026-11-29T000000-record-1' });
  for (let r = 2; r <= 31; r++) many.addQualifying(r, { mergedAt: day(r) });
  const io2 = many.io();
  assert.strictEqual(await run(many.argv(), io2.deps), 0, io2.stderr);
  const b2 = many.written();
  assert.strictEqual(b2.records.length, MAX_RECORDS);
  assert.deepStrictEqual(b2.records.map((r) => r.record), Array.from({ length: 30 }, (_, i) => 31 - i));
  const merged = b2.records.map((r) => r.mergedAt);
  assert.deepStrictEqual(merged, [...merged].sort().reverse());
  assert.ok(!b2.records.some((r) => r.record === 1));
  assert.deepStrictEqual(b2.skipped, [{ record: 1, reason: 'over-cap' }]);
});

test('a message split over lines counts once', async () => {
  const w = world();
  w.addRun('2026-11-01T000000-record-4', { sessionId: 's-split', pr: 104 });
  w.addTranscript('s-split', [
    line('m1', 'claude-opus-5-5', [5, 10, 1000, 2000]),
    line('m1', 'claude-opus-5-5', [5, 150, 1000, 2000]),
    line('m1', 'claude-opus-5-5', [5, 300, 1000, 2000]),
  ]);
  w.prs.set(104, { state: 'MERGED', mergedAt: day(4), closingIssuesReferences: [{ number: 4 }] });
  w.issues.set(4, { labels: [{ name: 'size:low' }], state: 'CLOSED' });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const [rec] = w.written().records;
  assert.deepStrictEqual(rec.unattributedTokens, { opus: { input: 5, output: 300, cacheWrite: 1000, cacheRead: 2000 } });
});

test('subagent transcripts count with the session', async () => {
  const w = world();
  w.addRun('2026-11-01T000000-record-5', { sessionId: 's-5', pr: 105 });
  w.addTranscript('s-5', [line('m1', 'claude-opus-5-5', [1, 10, 0, 0])], {
    'agent-a.jsonl': [line('m2', 'claude-sonnet-5', [2, 20, 0, 0])],
    'workflows/w1/agent-b.jsonl': [line('m3', 'claude-opus-5-5', [3, 30, 0, 0])],
  });
  w.prs.set(105, { state: 'MERGED', mergedAt: day(5), closingIssuesReferences: [{ number: 5 }] });
  w.issues.set(5, { labels: [{ name: 'size:low' }], state: 'CLOSED' });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const [rec] = w.written().records;
  // No line carries a cwd, so the lone run's tokens are all in its unattributed pool.
  assert.deepStrictEqual(rec.tokens, {});
  assert.deepStrictEqual(rec.unattributedTokens, {
    opus: { input: 4, output: 40, cacheWrite: 0, cacheRead: 0 },
    sonnet: { input: 2, output: 20, cacheWrite: 0, cacheRead: 0 },
  });
});

test('the default archive is the main checkout\'s', async () => {
  const w = world();
  const main = path.join(w.root, 'main');
  const archive = path.join(main, '.claude-tweaks', 'pipelines', 'archive');
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  fs.renameSync(w.archive, archive);
  w.archive = archive;
  w.addQualifying(1, { mergedAt: day(1) });
  const io = w.io();
  const gitCalls = [];
  io.deps.git = (args) => {
    gitCalls.push(args.join(' '));
    if (args.join(' ') === 'rev-parse --path-format=absolute --git-common-dir') return `${path.join(main, '.git')}\n`;
    throw new Error(`unexpected git ${args.join(' ')}`);
  };
  const code = await run(['--config-dir', w.config, '--engine-dir', w.engine], io.deps);
  assert.strictEqual(code, 0, io.stderr);
  assert.deepStrictEqual(gitCalls, ['rev-parse --path-format=absolute --git-common-dir']);
  assert.deepStrictEqual(w.written().records.map((r) => r.record), [1]);
});

test('points are tokens weighted per million', () => {
  assert.strictEqual(pointsOf({ opus: { input: 0, output: 1000000, cacheWrite: 0, cacheRead: 0 } }, WEIGHTS), 1.35);
  assert.strictEqual(median([1, 3, 2]), 2);
  assert.strictEqual(median([1, 2, 3, 4]), 2.5);
  assert.strictEqual(median([]), null);
});

test('a session shared by two runs keeps both', () => {
  const w = world();
  const wt = (n) => path.join(w.root, 'worktrees', `record-${n}`);
  w.addRun('2026-11-01T000000-record-1', { sessionId: 'shared', pr: 101, extra: { worktreeAtClose: wt(1) } });
  w.addRun('2026-11-02T000000-record-2', { sessionId: 'shared', pr: 102, ownerOnly: true, extra: { worktreeAtClose: wt(2) } });
  w.addRun('2026-11-03T000000-record-3', { sessionId: 'alone', pr: 103 });
  assert.deepStrictEqual(selectRuns({ archiveDir: w.archive }).map((r) => r.record), [1, 2, 3]);
});

test('a session that also served a record run of another name is kept, and computeBaseline leaves out a record built in several runs', async () => {
  const w = world();
  const wt = (n) => path.join(w.root, 'worktrees', `record-${n}`);
  w.addRun('2026-11-01T000000-record-7', { sessionId: 'both', pr: 107, extra: { worktreeAtClose: wt(7) } });
  w.addRun('2026-11-02T000000-record-7-standalone', { sessionId: 'both', pr: 108 });
  w.addRun('2026-11-03T000000-record-8', { sessionId: 'spec-too', pr: 109, extra: { worktreeAtClose: wt(8) } });
  w.addRun('2026-11-04T000000-spec-8-9', { sessionId: 'spec-too', ownerOnly: true });
  w.addRun('2026-11-05T000000-record-10', { sessionId: 'alone', pr: 110 });
  assert.deepStrictEqual(selectRuns({ archiveDir: w.archive }).map((r) => r.record), [7, 8, 10]);
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const skipped = [...w.written().skipped].sort((x, y) => x.record - y.record);
  assert.deepStrictEqual(skipped.filter((s) => s.record !== 10), [
    { record: 7, reason: 'record-in-several-runs' },
    { record: 8, reason: 'record-in-several-runs' },
  ]);
});

// The hooks open a `{ts}-adhoc-standalone` directory in the session of a record run (#6488). It counts against "the
// session served that run alone" only when its events.jsonl shows a commit outside the run's own worktree, or the
// file is there and cannot be read.
const ADHOC = '2026-11-01T000100-adhoc-standalone';
const evLine = (o) => JSON.stringify(o);
// An ad-hoc directory of the session, archived or live (beside the archive); `events` is an array of objects, a raw
// string, or 'dir' for a directory in the file's place; undefined leaves the file out.
function addAdhoc(w, sessionId, { name = ADHOC, live = false, events } = {}) {
  const dir = path.join(live ? w.root : w.archive, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'run-state.json'), JSON.stringify({ sessionId }));
  const file = path.join(dir, 'events.jsonl');
  if (events === 'dir') fs.mkdirSync(file);
  else if (typeof events === 'string') fs.writeFileSync(file, events);
  else if (events) fs.writeFileSync(file, events.map(evLine).join('\n') + '\n');
}
const commit = (dir) => ({ action: 'push', ...(dir === undefined ? {} : { dir }), hash: 'abc', ts: '2026-11-01T00:00:00Z', type: 'commit' });
const OWN = path.join(path.resolve(__dirname), 'wt', 'record-1');
const kept = (w) => selectRuns({ archiveDir: w.archive }).map((r) => r.record);

for (const live of [false, true]) {
  const where = live ? 'live' : 'archived';
  test(`an ad-hoc directory (${where}) of the run's session with no events, or only own-worktree commits, does not count`, () => {
    const cases = [
      ['no events file', undefined, 'worktreeAtClose'],
      ['only skill_invoked and session-end', [{ type: 'skill_invoked', ts: 't' }, { type: 'session-end', ts: 't' }], 'worktreeAtClose'],
      ['commit in the own worktree (worktreeAtClose)', [commit(OWN)], 'worktreeAtClose'],
      ['commit in a folder under it (worktreeAtClose)', [commit(path.join(OWN, 'plugin', 'bin'))], 'worktreeAtClose'],
      ['commit in the own worktree (worktree)', [commit(OWN)], 'worktree'],
      ['commit in a folder under it (worktree)', [commit(path.join(OWN, 'x'))], 'worktree'],
      ['a run with neither worktree field, no events file', undefined, null],
      ['a run with neither worktree field, only skill_invoked', [{ type: 'skill_invoked', ts: 't' }], null],
    ];
    for (const [label, events, key] of cases) {
      const w = world();
      w.addRun('2026-11-01T000000-record-1', { sessionId: 's', pr: 101, extra: key ? { [key]: OWN } : {} });
      addAdhoc(w, 's', { live, events });
      assert.deepStrictEqual(kept(w), [1], label);
    }
  });

  test(`an ad-hoc directory (${where}) that held other work leaves the run out as shared-session`, async () => {
    const cases = [
      ['commit from another worktree', [commit(path.join(path.dirname(OWN), 'record-2'))], { worktreeAtClose: OWN }],
      ['commit from the main checkout', [commit(path.dirname(path.dirname(OWN)))], { worktreeAtClose: OWN }],
      ['commit from a folder that only shares the name prefix', [commit(OWN + '-2')], { worktreeAtClose: OWN }],
      ['commit with no dir', [commit()], { worktreeAtClose: OWN }],
      // Relative from the cwd to the own worktree: placed against the cwd it would read as inside, so only the
      // absolute-path check makes it count.
      ['commit with a relative dir', [commit(path.relative(process.cwd(), OWN))], { worktreeAtClose: OWN }],
      ['a run with neither worktree nor worktreeAtClose', [commit(OWN)], {}],
      ['an events.jsonl that is a directory', 'dir', { worktreeAtClose: OWN }],
      ['an events.jsonl line that does not parse', evLine({ type: 'session-end' }) + '\n{not json\n', { worktreeAtClose: OWN }],
    ];
    for (const [label, events, extra] of cases) {
      const w = world();
      w.addQualifying(9, { mergedAt: day(9) });
      w.addRun('2026-11-01T000000-record-1', { sessionId: 's', pr: 101, extra });
      addAdhoc(w, 's', { live, events });
      assert.deepStrictEqual(kept(w), [9], label);
      const io = w.io();
      assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
      assert.deepStrictEqual(w.written().skipped, [{ record: 1, reason: 'shared-session' }], label);
    }
  });
}

test('one ad-hoc directory that held other work leaves the run out, archived or live, beside one that did not', () => {
  for (const foreignLive of [false, true]) {
    const w = world();
    w.addRun('2026-11-01T000000-record-1', { sessionId: 's', pr: 101, extra: { worktreeAtClose: OWN } });
    addAdhoc(w, 's', { live: !foreignLive, events: [commit(OWN)] });
    addAdhoc(w, 's', { name: '2026-11-01T000200-adhoc-standalone', live: foreignLive, events: [commit(OWN + '-2')] });
    assert.deepStrictEqual(kept(w), [], `foreign live ${foreignLive}`);
  }
});

test('two record runs in one session are both kept, with and without an ad-hoc directory', () => {
  for (const withAdhoc of [false, true]) {
    const w = world();
    w.addRun('2026-11-01T000000-record-1', { sessionId: 's', pr: 101, extra: { worktreeAtClose: OWN } });
    w.addRun('2026-11-02T000000-record-2', { sessionId: 's', pr: 102, extra: { worktreeAtClose: path.join(path.dirname(OWN), 'record-2') } });
    if (withAdhoc) addAdhoc(w, 's');
    assert.deepStrictEqual(kept(w), [1, 2], `adhoc ${withAdhoc}`);
  }
});

test('an ad-hoc directory that committed outside every record run\'s worktree, or cannot be read, leaves both runs of a two-run session out as shared-session', async () => {
  const cases = [
    ['commit outside both worktrees', [commit(path.join(path.dirname(OWN), 'record-3'))]],
    ['an events.jsonl that is a directory', 'dir'],
  ];
  for (const [label, events] of cases) {
    const w = world();
    w.addQualifying(9, { mergedAt: day(9) });
    w.addRun('2026-11-01T000000-record-1', { sessionId: 's', pr: 101, extra: { worktreeAtClose: OWN } });
    w.addRun('2026-11-02T000000-record-2', { sessionId: 's', pr: 102, extra: { worktreeAtClose: path.join(path.dirname(OWN), 'record-2') } });
    addAdhoc(w, 's', { events });
    assert.deepStrictEqual(kept(w), [9], label);
    const io = w.io();
    assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
    assert.deepStrictEqual(w.written().skipped, [{ record: 1, reason: 'shared-session' }, { record: 2, reason: 'shared-session' }], label);
  }
});

test('a same-session tidy, release or dispatch directory is the session\'s own work; a record-N standalone one is a second run', async () => {
  for (const name of ['tidy-standalone', 'release-standalone', 'dispatch-standalone', 'record-5-standalone']) {
    const w = world();
    w.addRun('2026-11-01T000000-record-1', { sessionId: 's', pr: 101, extra: { worktreeAtClose: OWN } });
    w.addRun(`2026-11-02T000000-${name}`, { sessionId: 's', pr: 102 });
    w.addTranscript('s', [
      line('m-own', 'claude-opus-5-5', [0, 1000000, 0, 0], OWN),
      line('m-main', 'claude-opus-5-5', [0, 2000000, 0, 0], w.root),
    ]);
    w.prs.set(101, { state: 'MERGED', mergedAt: day(1), closingIssuesReferences: [{ number: 1 }] });
    w.issues.set(1, { labels: [{ name: 'size:low' }], state: 'CLOSED' });
    assert.deepStrictEqual(kept(w), [1], name);
    const io = w.io();
    assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
    const [rec] = w.written().records;
    const runs = name === 'record-5-standalone' ? 2 : 1;
    assert.strictEqual(rec.sessionRuns, runs, name);
    assert.deepStrictEqual(rec.tokens, { opus: { input: 0, output: 1000000, cacheWrite: 0, cacheRead: 0 } }, name);
    assert.deepStrictEqual(rec.unattributedTokens, { opus: { input: 0, output: 2000000, cacheWrite: 0, cacheRead: 0 } }, name);
    assertClose(rec.points, 1.35 + 2.7 / runs);
  }
});

test('AC7.1: on the real shape (archived runs with worktreeAtClose, a drain of two runs, main and subagent transcripts, ad-hoc directories) the tool writes a baseline.json with a non-null median that validateBaseline accepts', async () => {
  const w = world();
  const wt = (n) => path.join(w.root, 'worktrees', `record-${n}`);
  // An archived run's run-state: worktree null, the path in worktreeAtClose.
  const closeAt = (r) => {
    const file = path.join(w.archive, `2026-11-01T000000-record-${r}`, 'run-state.json');
    const state = JSON.parse(readText(file));
    state.worktree = null;
    state.worktreeAtClose = wt(r);
    fs.writeFileSync(file, JSON.stringify(state));
  };
  // Records 1-4: each its own session, with one or more ad-hoc directories that only touched the run's own worktree.
  for (let r = 1; r <= 4; r++) {
    w.addQualifying(r, { mergedAt: day(r) });
    closeAt(r);
    addAdhoc(w, `s-${r}`, { name: `2026-11-01T0001${r}0-adhoc-standalone`, events: [{ type: 'skill_invoked' }, commit(wt(r))] });
    if (r % 2) addAdhoc(w, `s-${r}`, { name: `2026-11-01T0002${r}0-adhoc-standalone`, events: [commit(path.join(wt(r), 'plugin'))] });
  }
  // A drain session of two record runs, its work in the main transcript and a subagent's, with the drain's own
  // directories beside them and an ad-hoc directory that committed in one run's worktree.
  for (const r of [5, 6]) {
    w.addRun(`2026-11-01T000000-record-${r}`, { sessionId: 'drain', pr: 100 + r, extra: { worktree: null, worktreeAtClose: wt(r) } });
    w.prs.set(100 + r, { state: 'MERGED', mergedAt: day(r), closingIssuesReferences: [{ number: r }] });
    w.issues.set(r, { labels: [{ name: 'size:low' }], state: 'CLOSED' });
  }
  w.addRun('2026-11-01T000010-dispatch-standalone', { sessionId: 'drain' });
  addAdhoc(w, 'drain', { name: '2026-11-01T000400-adhoc-standalone', events: [commit(wt(6))] });
  w.addTranscript('drain', [
    line('d1', 'claude-opus-5-5', [0, 1000000, 0, 0], w.root),
    line('d2', 'claude-opus-5-5', [0, 1000000, 0, 0], wt(5)),
  ], { 'agent-x.jsonl': [line('d3', 'claude-sonnet-5', [0, 1000000, 0, 0], path.join(wt(6), 'plugin'))] });
  // A run, closed in its own worktree, whose ad-hoc directory pushed from another worktree.
  w.addQualifying(7, { mergedAt: day(7) });
  closeAt(7);
  addAdhoc(w, 's-7', { name: '2026-11-01T000300-adhoc-standalone', events: [commit(wt(8))] });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record).sort((x, y) => x - y), [1, 2, 3, 4, 5, 6]);
  assert.deepStrictEqual(b.skipped, [{ record: 7, reason: 'shared-session' }]);
  for (const r of b.records.filter((x) => x.record >= 5)) assert.strictEqual(r.sessionRuns, 2);
  assert.notStrictEqual(b.median, null);
  assert.deepStrictEqual(validateBaseline(b), { ok: true, errors: [] });
});

test('a session that also serves a live run beside the archive is kept', () => {
  const w = world();
  // The archive's parent is the pipelines directory, where runs still in flight live.
  const live = (runId, state) => {
    fs.mkdirSync(path.join(w.root, runId), { recursive: true });
    fs.writeFileSync(path.join(w.root, runId, 'run-state.json'), JSON.stringify(state));
  };
  const wt = (n) => path.join(w.root, 'worktrees', `record-${n}`);
  w.addRun('2026-11-01T000000-record-1', { sessionId: 'live-main', pr: 101, extra: { worktreeAtClose: wt(1) } });
  w.addRun('2026-11-02T000000-record-2', { sessionId: 'live-owner', pr: 102, extra: { worktreeAtClose: wt(2) } });
  w.addRun('2026-11-03T000000-record-3', { sessionId: 'alone', pr: 103 });
  live('2026-11-29T000000-record-50', { sessionId: 'live-main' });
  live('2026-11-29T010000-spec-51-52', { sessionId: 'live-owner', owner: { sessionId: 'live-owner' } });
  assert.deepStrictEqual(selectRuns({ archiveDir: w.archive }).map((r) => r.record), [1, 2, 3]);
});

// A drain session of record runs: each archived with worktree null and its path in worktreeAtClose, merged by its
// own PR and size:low. `lines` and `subagents` make the session's transcript.
const drainWt = (w, n) => path.join(w.root, 'worktrees', `dispatch-record-${n}`);
function addDrain(w, records, lines, subagents = {}, { sessionId = 'drain' } = {}) {
  for (const r of records) {
    w.addRun(`2026-11-01T000000-record-${r}`, { sessionId, pr: 100000 + r, extra: { worktree: null, worktreeAtClose: drainWt(w, r) } });
    w.prs.set(100000 + r, { state: 'MERGED', mergedAt: day(1), closingIssuesReferences: [{ number: r }] });
    w.issues.set(r, { labels: [{ name: 'size:low' }], state: 'CLOSED' });
  }
  w.addTranscript(sessionId, lines, subagents);
}
const opusOut = (n) => ({ opus: { input: 0, output: n, cacheWrite: 0, cacheRead: 0 } });
async function baselineOf(w) {
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(validateBaseline(b), { ok: true, errors: [] });
  return { b, rec: (n) => b.records.find((r) => r.record === n) };
}

test('AC1.1: a session of two record runs yields one record per run, each with its own worktree\'s tokens and an equal share of the rest', async () => {
  const w = world();
  addDrain(w, [5, 6], [
    line('a', 'claude-opus-5-5', [0, 1000000, 0, 0], drainWt(w, 5)),
    line('b', 'claude-opus-5-5', [0, 2000000, 0, 0], path.join(drainWt(w, 6), 'plugin')),
    line('c', 'claude-opus-5-5', [0, 4000000, 0, 0], path.join(w.root, 'main')),
  ]);
  const { rec } = await baselineOf(w);
  assert.deepStrictEqual(rec(5).tokens, opusOut(1000000));
  assert.deepStrictEqual(rec(6).tokens, opusOut(2000000));
  for (const n of [5, 6]) {
    const r = rec(n);
    assert.deepStrictEqual(r.unattributedTokens, opusOut(4000000));
    assert.strictEqual(r.sessionRuns, 2);
    assert.strictEqual(r.points, r.attributedPoints + r.unattributedPoints);
    assertClose(r.unattributedPoints, pointsOf(opusOut(4000000), WEIGHTS) / 2);
  }
});

test('AC2.1: subagent transcripts are attributed by their entries\' cwd', async () => {
  const w = world();
  addDrain(w, [5, 6], [line('a', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 5))], {
    'agent-a.jsonl': [line('s1', 'claude-opus-5-5', [0, 10, 0, 0], drainWt(w, 6))],
  });
  const { rec } = await baselineOf(w);
  assert.deepStrictEqual(rec(5).tokens, opusOut(1));
  assert.deepStrictEqual(rec(6).tokens, opusOut(10));
  assert.deepStrictEqual(rec(5).unattributedTokens, {});
});

test('AC2.2: a subagent whose entries span two runs\' worktrees splits per entry', async () => {
  const w = world();
  addDrain(w, [5, 6], [], {
    'agent-x.jsonl': [
      line('s1', 'claude-opus-5-5', [0, 10, 0, 0], drainWt(w, 5)),
      line('s2', 'claude-opus-5-5', [0, 20, 0, 0], drainWt(w, 6)),
    ],
  });
  const { rec } = await baselineOf(w);
  assert.deepStrictEqual(rec(5).tokens, opusOut(10));
  assert.deepStrictEqual(rec(6).tokens, opusOut(20));
});

test('AC3.1: runs whose entries interleave in time are attributed by folder, not by time', async () => {
  const w = world();
  const ts = (m) => `2026-11-01T00:0${m}:00Z`;
  addDrain(w, [5, 6], [
    line('a', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 5), ts(1)),
    line('b', 'claude-opus-5-5', [0, 10, 0, 0], drainWt(w, 6), ts(2)),
    line('c', 'claude-opus-5-5', [0, 100, 0, 0], drainWt(w, 5), ts(3)),
    line('d', 'claude-opus-5-5', [0, 1000, 0, 0], drainWt(w, 6), ts(4)),
  ]);
  const { rec } = await baselineOf(w);
  assert.deepStrictEqual(rec(5).tokens, opusOut(101));
  assert.deepStrictEqual(rec(6).tokens, opusOut(1010));
});

test('AC4.1: a cwd that only shares a name prefix with a worktree is not attributed to it', async () => {
  const w = world();
  addDrain(w, [56, 5602], [
    line('a', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 56)),
    line('b', 'claude-opus-5-5', [0, 10, 0, 0], path.join(drainWt(w, 5602), 'plugin')),
  ]);
  const { rec } = await baselineOf(w);
  assert.deepStrictEqual(rec(56).tokens, opusOut(1));
  assert.deepStrictEqual(rec(5602).tokens, opusOut(10));
});

test('AC5.1: a run of a shared session with no worktree is left out as no-worktree', async () => {
  const w = world();
  addDrain(w, [5, 6], [line('a', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 5))]);
  const file = path.join(w.archive, '2026-11-01T000000-record-6', 'run-state.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(readText(file)), worktreeAtClose: null }));
  const { b, rec } = await baselineOf(w);
  assert.deepStrictEqual(b.skipped, [{ record: 6, reason: 'no-worktree' }]);
  assert.deepStrictEqual(b.records.map((r) => r.record), [5]);
  assert.strictEqual(rec(5).sessionRuns, 2);
});

test('AC5.2: a run of a shared session with no entry in its worktree is left out as nothing-attributed', async () => {
  const w = world();
  addDrain(w, [5, 6], [
    line('a', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 5)),
    line('b', 'claude-opus-5-5', [0, 10, 0, 0], w.root),
  ]);
  const { b, rec } = await baselineOf(w);
  assert.deepStrictEqual(b.skipped, [{ record: 6, reason: 'nothing-attributed' }]);
  assert.deepStrictEqual(b.records.map((r) => r.record), [5]);
  assert.strictEqual(rec(5).sessionRuns, 2);
});

test('AC6.1: a session that served one run alone gives the same points as before', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  const { rec } = await baselineOf(w);
  assert.strictEqual(rec(1).points, 1.35);
  assert.deepStrictEqual(rec(1).tokens, {});
  assert.deepStrictEqual(rec(1).unattributedTokens, opusOut(1000000));
  assert.strictEqual(rec(1).sessionRuns, 1);
  // With a worktree: one line inside it and one outside give the same total, split across the two fields.
  const w2 = world();
  addDrain(w2, [5], [
    line('a', 'claude-opus-5-5', [0, 400000, 0, 0], drainWt(w2, 5)),
    line('b', 'claude-opus-5-5', [0, 600000, 0, 0], w2.root),
  ]);
  const { rec: rec2 } = await baselineOf(w2);
  assertClose(rec2(5).points, 1.35);
  assert.deepStrictEqual(rec2(5).tokens, opusOut(400000));
  assert.deepStrictEqual(rec2(5).unattributedTokens, opusOut(600000));
  assert.strictEqual(rec2(5).sessionRuns, 1);
});

// Rows as readUsage returns them with keepCwd: only the fields attribute reads.
const row = (cwd, output) => ({ cwd, role: 'assistant', model: 'claude-opus-5-5', inputTokens: 0, outputTokens: output, cacheCreate: 0, cacheRead: 0 });

test('a relative cwd is unattributed', () => {
  const wt = path.join(path.resolve(__dirname), 'wt', 'record-1');
  const rel = path.relative(process.cwd(), path.join(wt, 'plugin'));
  assert.ok(!path.isAbsolute(rel));
  const { byRun, unattributed } = attribute([row(rel, 5), row(null, 7)], [{ runId: 'r1', worktree: wt }]);
  assert.deepStrictEqual(byRun.get('r1'), {});
  assert.deepStrictEqual(unattributed, opusOut(12));
  // A relative worktree attributes nothing either.
  const relWt = attribute([row(path.join(wt, 'x'), 3)], [{ runId: 'r1', worktree: path.relative(process.cwd(), wt) }]);
  assert.deepStrictEqual(relWt.byRun.get('r1'), {});
  assert.deepStrictEqual(relWt.unattributed, opusOut(3));
});

test('AC4.1: a cwd under a folder that only shares a name prefix with the one worktree is unattributed', () => {
  const root = path.join(path.resolve(__dirname), 'wt');
  const wt56 = path.join(root, 'dispatch-record-56');
  const wt5602 = path.join(root, 'dispatch-record-5602');
  const { byRun, unattributed } = attribute([row(path.join(wt5602, 'plugin'), 5)], [{ runId: '56', worktree: wt56 }]);
  assert.deepStrictEqual(byRun.get('56'), {});
  assert.deepStrictEqual(unattributed, opusOut(5));
});

test('the deepest worktree wins', () => {
  const outer = path.join(path.resolve(__dirname), 'wt', 'outer');
  const inner = path.join(outer, '.claude', 'worktrees', 'inner');
  const { byRun, unattributed } = attribute(
    [row(path.join(inner, 'plugin'), 5), row(path.join(outer, 'plugin'), 7)],
    [{ runId: 'outer', worktree: outer }, { runId: 'inner', worktree: inner }],
  );
  assert.deepStrictEqual(byRun.get('inner'), opusOut(5));
  assert.deepStrictEqual(byRun.get('outer'), opusOut(7));
  assert.deepStrictEqual(unattributed, {});
});

test('a worktree held by two runs attributes to neither', () => {
  const wt = path.join(path.resolve(__dirname), 'wt', 'same');
  const { byRun, unattributed } = attribute([row(wt, 5)], [{ runId: 'a', worktree: wt }, { runId: 'b', worktree: wt }]);
  assert.deepStrictEqual(byRun.get('a'), {});
  assert.deepStrictEqual(byRun.get('b'), {});
  assert.deepStrictEqual(unattributed, opusOut(5));
});

test('a live run of the session takes a share', async () => {
  const w = world();
  addDrain(w, [5], [
    line('a', 'claude-opus-5-5', [0, 1000000, 0, 0], drainWt(w, 5)),
    line('b', 'claude-opus-5-5', [0, 2000000, 0, 0], drainWt(w, 50)),
    line('c', 'claude-opus-5-5', [0, 4000000, 0, 0], w.root),
  ]);
  fs.mkdirSync(path.join(w.root, '2026-11-29T000000-record-50'));
  fs.writeFileSync(path.join(w.root, '2026-11-29T000000-record-50', 'run-state.json'),
    JSON.stringify({ sessionId: 'drain', owner: { sessionId: 'drain' }, worktree: drainWt(w, 50) }));
  const { b, rec } = await baselineOf(w);
  assert.deepStrictEqual(b.records.map((r) => r.record), [5]);
  assert.strictEqual(rec(5).sessionRuns, 2);
  assert.deepStrictEqual(rec(5).tokens, opusOut(1000000));
  assert.deepStrictEqual(rec(5).unattributedTokens, opusOut(4000000));
  assertClose(rec(5).points, 1.35 + (4 * 1.35) / 2);
});

test('a live member of the session that names two different sessions leaves the session\'s record runs out as shared-session', async () => {
  const w = world();
  addDrain(w, [5], [line('a', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 5))]);
  fs.mkdirSync(path.join(w.root, '2026-11-29T010000-spec-51-52'));
  fs.writeFileSync(path.join(w.root, '2026-11-29T010000-spec-51-52', 'run-state.json'),
    JSON.stringify({ sessionId: 's2', owner: { sessionId: 'drain' }, worktree: drainWt(w, 51) }));
  assert.deepStrictEqual(kept(w), []);
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  assert.deepStrictEqual(w.written().skipped, [{ record: 5, reason: 'shared-session' }]);
});

test('an unreadable transcript of a shared session skips every record of that session', chmodDenialSkip('root bypasses mode bits'), async () => {
  const w = world();
  addDrain(w, [5, 6], [
    line('a', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 5)),
    line('b', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 6)),
  ]);
  const file = path.join(w.config, 'projects', '-proj', 'drain.jsonl');
  fs.chmodSync(file, 0o000);
  try {
    const io = w.io();
    assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
    const b = w.written();
    assert.deepStrictEqual(b.records, []);
    assert.deepStrictEqual([...b.skipped].sort((x, y) => x.record - y.record), [
      { record: 5, reason: 'unreadable-transcript' },
      { record: 6, reason: 'unreadable-transcript' },
    ]);
  } finally {
    fs.chmodSync(file, 0o644);
  }
});

test('an ad-hoc commit under another run\'s worktree of the session is not other work', async () => {
  for (const live of [false, true]) {
    const w = world();
    addDrain(w, [5, 6], [
      line('a', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 5)),
      line('b', 'claude-opus-5-5', [0, 10, 0, 0], drainWt(w, 6)),
    ]);
    addAdhoc(w, 'drain', { live, events: [commit(path.join(drainWt(w, 6), 'plugin'))] });
    assert.deepStrictEqual(kept(w), [5, 6], `live ${live}`);
    const { b } = await baselineOf(w);
    assert.deepStrictEqual(b.records.map((r) => r.record).sort((x, y) => x - y), [5, 6], `live ${live}`);
  }
});

test('a standalone skill run of the session takes no share and attributes nothing', async () => {
  const w = world();
  addDrain(w, [5], [
    line('a', 'claude-opus-5-5', [0, 1000000, 0, 0], drainWt(w, 5)),
    line('b', 'claude-opus-5-5', [0, 2000000, 0, 0], drainWt(w, 9)),
  ]);
  w.addRun('2026-11-01T000100-tidy-standalone', { sessionId: 'drain', extra: { worktreeAtClose: drainWt(w, 9) } });
  const { rec } = await baselineOf(w);
  assert.strictEqual(rec(5).sessionRuns, 1);
  assert.deepStrictEqual(rec(5).tokens, opusOut(1000000));
  assert.deepStrictEqual(rec(5).unattributedTokens, opusOut(2000000));
});

test('a live directory with the same run id as an archived run is that run, not a second one', () => {
  const w = world();
  // A partial archive move or a late write leaves the run's directory behind beside the archive.
  w.addRun('2026-11-01T000000-record-1', { sessionId: 'moved', pr: 101 });
  fs.mkdirSync(path.join(w.root, '2026-11-01T000000-record-1'));
  fs.writeFileSync(path.join(w.root, '2026-11-01T000000-record-1', 'run-state.json'), JSON.stringify({ sessionId: 'moved' }));
  assert.deepStrictEqual(selectRuns({ archiveDir: w.archive }).map((r) => r.record), [1]);
});

test('every record-shaped run the selection leaves out is listed in skipped with its reason', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addRun('2026-11-02T000000-record-2', { sessionId: 'shared', pr: 102 });
  // A spec run of other records, so record 2 is not also a record built in several runs.
  fs.mkdirSync(path.join(w.archive, '2026-11-02T010000-spec-20-21'));
  fs.writeFileSync(path.join(w.archive, '2026-11-02T010000-spec-20-21', 'run-state.json'),
    // Shares record 2's id as its owner id: a member of record 2's session whose work is in another session's
    // transcript, so that session cannot be split (ruling 4) and record 2 stays shared-session.
    JSON.stringify({ sessionId: 'other', owner: { sessionId: 'shared' } }));
  w.addRun('2026-11-03T000000-record-3', { sessionId: 's-3', pr: 103, lane: 'driver' });
  w.addRun('2026-11-04T000000-record-4', { pr: 104 });
  w.addRun('2026-11-05T000000-record-5', { sessionId: 's-5' });
  w.addRun('2026-11-06T000000-record-6-standalone', { sessionId: 's-6', pr: 106 });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [1]);
  assert.deepStrictEqual([...b.skipped].sort((x, y) => x.record - y.record), [
    { record: 2, reason: 'shared-session' },
    { record: 3, reason: 'driver-lane' },
    { record: 4, reason: 'no-session' },
    { record: 5, reason: 'no-pr' },
  ]);
});

test('a driver-lane run, a standalone run and a multi-record run are left out', () => {
  const w = world();
  w.addRun('2026-11-01T000000-record-7', { sessionId: 'a', pr: 101, lane: 'driver' });
  w.addRun('2026-11-02T000000-record-7-standalone', { sessionId: 'b', pr: 102 });
  w.addRun('2026-11-03T000000-spec-7-8', { sessionId: 'c', pr: 103 });
  w.addRun('2026-11-04T000000-record-9', { sessionId: 'd', pr: 104, lane: 'express' });
  w.addRun('2026-11-05T000000-record-10', { sessionId: 'e' });
  assert.deepStrictEqual(selectRuns({ archiveDir: w.archive }), [
    { runId: '2026-11-04T000000-record-9', record: 9, sessionId: 'd', pr: 104 },
  ]);
});

test('a record not merged by its pull request, or not size:low, is left out', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  w.addQualifying(3, { mergedAt: day(3) });
  w.addQualifying(4, { mergedAt: day(4) });
  w.prs.get(10001).state = 'CLOSED';
  w.prs.get(10002).closingIssuesReferences = [{ number: 99 }];
  w.issues.get(3).labels = [{ name: 'size:medium' }];
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [4]);
  assert.deepStrictEqual([...b.skipped].sort((x, y) => x.record - y.record), [
    { record: 1, reason: 'not-merged' },
    { record: 2, reason: 'not-closed-by-pr' },
    { record: 3, reason: 'not-size-low' },
  ]);
});

test('a record named by more than one record run is left out', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  // A second solo-session run of record 2, under another run id.
  w.addRun('2026-11-02T000000-record-2', { sessionId: 's-2-again', pr: 20002 });
  w.addTranscript('s-2-again', [line('m-again', 'claude-opus-5-5', [0, 5, 0, 0])]);
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [1]);
  assert.deepStrictEqual(b.skipped, [{ record: 2, reason: 'record-in-several-runs' }]);
});

test('a record also built by a spec run counts as built in several runs; a file of a run-shaped name does not', async () => {
  const w = world();
  w.addQualifying(7, { mergedAt: day(7) });
  w.addQualifying(9, { mergedAt: day(9) });
  w.addRun('2026-11-08T000000-spec-7-8', { sessionId: 's-spec', pr: 20078 });
  fs.writeFileSync(path.join(w.archive, '2026-11-10T000000-record-9-standalone'), 'not a directory');
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [9]);
  assert.deepStrictEqual(b.skipped, [{ record: 7, reason: 'record-in-several-runs' }]);
});

test('a run whose manifest does not parse is skipped as unreadable-manifest', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  fs.writeFileSync(path.join(w.archive, '2026-11-01T000000-record-2', 'manifest.json'), '{ not json');
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [1]);
  assert.deepStrictEqual(b.skipped, [{ record: 2, reason: 'unreadable-manifest' }]);
});

test('a run whose sessionId and owner.sessionId differ is left out when either id is seen elsewhere', async () => {
  const w = world();
  const state = (sessionId, ownerId, pr) => JSON.stringify({ sessionId, owner: { sessionId: ownerId }, pr: { number: pr } });
  const put = (runId, text) => {
    fs.mkdirSync(path.join(w.archive, runId), { recursive: true });
    fs.writeFileSync(path.join(w.archive, runId, 'run-state.json'), text);
  };
  put('2026-11-01T000000-record-1', state('main-1', 'owner-1', 101));
  put('2026-11-01T010000-record-1-standalone', state('other', 'owner-1', 102)); // shares the owner id only
  put('2026-11-02T000000-record-2', state('main-2', 'owner-2', 103));
  put('2026-11-02T010000-spec-20-21', state('main-2', 'other-owner', 104)); // shares the sessionId only
  put('2026-11-03T000000-record-3', state('main-3', 'owner-3', 105));
  assert.deepStrictEqual(selectRuns({ archiveDir: w.archive }), [
    { runId: '2026-11-03T000000-record-3', record: 3, sessionId: 'main-3', pr: 105 },
  ]);
  // Tokens come from sessionId's transcript, not owner.sessionId's.
  w.addTranscript('main-3', [line('m-main', 'claude-opus-5-5', [0, 1000000, 0, 0])]);
  w.addTranscript('owner-3', [line('m-owner', 'claude-opus-5-5', [0, 9000000, 0, 0])]);
  w.prs.set(105, { state: 'MERGED', mergedAt: day(3), closingIssuesReferences: [{ number: 3 }] });
  w.issues.set(3, { labels: [{ name: 'size:low' }], state: 'CLOSED' });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const [rec] = w.written().records;
  assert.strictEqual(rec.sessionId, 'main-3');
  assert.strictEqual(rec.points, 1.35);
});

test('an unreadable transcript skips its record and the run goes on', chmodDenialSkip('root bypasses mode bits'), async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  const file = path.join(w.config, 'projects', '-proj', 's-2.jsonl');
  fs.chmodSync(file, 0o000);
  try {
    const io = w.io();
    assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
    const b = w.written();
    assert.deepStrictEqual(b.records.map((r) => r.record), [1]);
    assert.deepStrictEqual(b.skipped, [{ record: 2, reason: 'unreadable-transcript' }]);
  } finally {
    fs.chmodSync(file, 0o644);
  }
});

test('an unreadable subagents directory skips its record as unreadable-transcript instead of undercounting it', chmodDenialSkip('root bypasses mode bits'), async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  const subagents = path.join(w.config, 'projects', '-proj', 's-2', 'subagents');
  fs.mkdirSync(subagents, { recursive: true });
  fs.writeFileSync(path.join(subagents, 'agent-a.jsonl'), line('m-sub', 'claude-opus-5-5', [0, 5, 0, 0]) + '\n');
  fs.chmodSync(subagents, 0o000);
  try {
    const io = w.io();
    assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
    const b = w.written();
    assert.deepStrictEqual(b.records.map((r) => r.record), [1]);
    assert.deepStrictEqual(b.skipped, [{ record: 2, reason: 'unreadable-transcript' }]);
  } finally {
    fs.chmodSync(subagents, 0o755);
  }
});

test('a record with no subagents directory is counted from its session transcript alone', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  assert.deepStrictEqual(w.written().records.map((r) => r.record), [1]);
});

test('a transcript that reads fine but holds no assistant usage is skipped as no-usage, not counted as zero', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  w.addQualifying(3, { mergedAt: day(3) });
  w.addTranscript('s-2', [line('m-zero', 'claude-opus-5-5', [0, 0, 0, 0])]);
  w.addTranscript('s-3', [JSON.stringify({ timestamp: '2026-11-01T00:00:00Z', type: 'user', message: { role: 'user', content: 'hi' } })]);
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [1]);
  assert.deepStrictEqual([...b.skipped].sort((x, y) => x.record - y.record), [
    { record: 2, reason: 'no-usage' },
    { record: 3, reason: 'no-usage' },
  ]);
  assert.deepStrictEqual(validateBaseline(b), { ok: true, errors: [] });
});

test('a record whose issue is not closed is skipped as not-closed', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  w.issues.get(2).state = 'OPEN';
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [1]);
  assert.deepStrictEqual(b.skipped, [{ record: 2, reason: 'not-closed' }]);
});

test('a run whose session has no transcript under any config dir is skipped as no-transcript', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  fs.rmSync(path.join(w.config, 'projects', '-proj', 's-2.jsonl'));
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [1]);
  assert.deepStrictEqual(b.skipped, [{ record: 2, reason: 'no-transcript' }]);
  // gh is not asked about a run that has no transcript to count.
  assert.ok(!w.calls.some((c) => c.includes('10002')), w.calls.join('\n'));
});

test('the summary line shows the median to four decimals and the file keeps it whole', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1), outputTokens: 1234567 });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  assert.strictEqual(w.written().median, (1234567 / 1e6) * 1.35);
  assert.match(io.stdout, /^baseline: 1\.6667 over 1 records, thin -> /);
});

test('a failed gh call is skipped as gh-failed', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  w.prs.delete(10001);
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const b = w.written();
  assert.deepStrictEqual(b.records.map((r) => r.record), [2]);
  assert.deepStrictEqual(b.skipped, [{ record: 1, reason: 'gh-failed' }]);
});

test('an unweighted model\'s tokens are listed and add no points', async () => {
  const w = world();
  w.addRun('2026-11-01T000000-record-6', { sessionId: 's-6', pr: 106 });
  w.addTranscript('s-6', [
    line('m1', 'claude-opus-5-5', [0, 1000000, 0, 0]),
    line('m2', 'claude-haiku-5-5', [10, 2000000, 0, 0]),
  ]);
  w.prs.set(106, { state: 'MERGED', mergedAt: day(6), closingIssuesReferences: [{ number: 6 }] });
  w.issues.set(6, { labels: [{ name: 'size:low' }], state: 'CLOSED' });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const [rec] = w.written().records;
  assert.deepStrictEqual(Object.keys(rec.unattributedTokens).sort(), ['haiku', 'opus']);
  assert.deepStrictEqual(rec.unweighted, ['haiku']);
  assert.strictEqual(rec.points, 1.35);
});

test('an unweighted model\'s tokens in a run\'s own worktree are listed and add no points', async () => {
  const w = world();
  addDrain(w, [5, 6], [
    line('a', 'claude-opus-5-5', [0, 1000000, 0, 0], drainWt(w, 5)),
    line('b', 'claude-haiku-5-5', [0, 2000000, 0, 0], drainWt(w, 5)),
    line('c', 'claude-opus-5-5', [0, 1, 0, 0], drainWt(w, 6)),
  ]);
  const { rec } = await baselineOf(w);
  assert.deepStrictEqual(rec(5).unattributedTokens, {});
  assert.deepStrictEqual(rec(5).unweighted, ['haiku']);
  assert.strictEqual(rec(5).points, pointsOf(opusOut(1000000), WEIGHTS));
});

test('model ids key by their family word for opus, sonnet, haiku and fable, and by the full id otherwise', () => {
  assert.strictEqual(familyOf('claude-opus-5-5'), 'opus');
  assert.strictEqual(familyOf('claude-sonnet-5'), 'sonnet');
  assert.strictEqual(familyOf('claude-haiku-5-5'), 'haiku');
  assert.strictEqual(familyOf('claude-fable-5-2'), 'fable');
  assert.strictEqual(familyOf('claude-3-5-haiku-20241022'), 'haiku');
  assert.strictEqual(familyOf('claude-mystery-1'), null);
  assert.strictEqual(familyOf('gpt-haiku'), null);
  assert.strictEqual(familyOf('<synthetic>'), null);
  assert.strictEqual(familyOf(undefined), null);
});

// haikuRecord's opus tokens weighted with the example weights, kind by kind.
const OPUS_POINTS = 1 * 0.27 + 2 * 1.35 + 3 * 0.34 + 5 * 0.007;
const assertClose = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

// A record whose session used opus and haiku, run with weights.json holding `haiku` as given (or not at all).
async function haikuRecord(haiku) {
  const w = world();
  const weights = { ...WEIGHTS };
  if (haiku !== undefined) weights.haiku = haiku;
  fs.writeFileSync(path.join(w.engine, 'weights.json'), JSON.stringify(weights));
  w.addRun('2026-11-01T000000-record-6', { sessionId: 's-6', pr: 106 });
  w.addTranscript('s-6', [
    line('m1', 'claude-opus-5-5', [1000000, 2000000, 3000000, 5000000]),
    line('m2', 'claude-haiku-5-5', [7000000, 2000000, 11000000, 13000000]),
    line('m3', 'claude-fable-5-2', [0, 4000000, 0, 0]),
  ]);
  w.prs.set(106, { state: 'MERGED', mergedAt: day(6), closingIssuesReferences: [{ number: 6 }] });
  w.issues.set(6, { labels: [{ name: 'size:low' }], state: 'CLOSED' });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const [rec] = w.written().records;
  assert.deepStrictEqual(Object.keys(rec.unattributedTokens).sort(), ['fable', 'haiku', 'opus']);
  return rec;
}

test('a model family weights.json has an entry for is weighted, whatever the family', async () => {
  const rec = await haikuRecord({ input: 0.05, output: 0.25, cacheWrite: 0.06, cacheRead: 0.001 });
  assert.deepStrictEqual(rec.unweighted, ['fable']);
  // Each kind weighted by its own weight: opus 1/2/3/5 million, haiku 7/2/11/13 million tokens of input, output,
  // cacheWrite, cacheRead.
  assertClose(rec.points, OPUS_POINTS + 7 * 0.05 + 2 * 0.25 + 11 * 0.06 + 13 * 0.001);
});

test('a model family with no entry, or an entry missing a kind or holding a bad number, stays unweighted', async () => {
  for (const haiku of [
    undefined,
    { input: 0.05, output: 0.25, cacheWrite: 0.06 },
    { input: 0.05, output: -0.25, cacheWrite: 0.06, cacheRead: 0.001 },
    { input: 0.05, output: '0.25', cacheWrite: 0.06, cacheRead: 0.001 },
    [0.05, 0.25, 0.06, 0.001],
  ]) {
    const rec = await haikuRecord(haiku);
    assert.deepStrictEqual(rec.unweighted, ['fable', 'haiku'], JSON.stringify(haiku));
    assertClose(rec.points, OPUS_POINTS);
  }
});

test('a weights.json entry for a model the record did not use adds nothing', () => {
  const tokens = { opus: { input: 0, output: 1000000, cacheWrite: 0, cacheRead: 0 } };
  assert.strictEqual(pointsOf(tokens, { ...WEIGHTS, haiku: { input: 1, output: 1, cacheWrite: 1, cacheRead: 1 } }), 1.35);
});

test('no weights file stops with a message', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  fs.rmSync(path.join(w.engine, 'weights.json'));
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 1);
  assert.match(io.stderr, /weights\.json/);
  assert.match(io.stderr, /docs\/engine-setup\.md/);
  assert.strictEqual(io.stderr.trim().split('\n').length, 1);
  assert.deepStrictEqual(fs.readdirSync(w.engine), []);
});

test('a weights.json symlinked to a regular file is read', { skip: process.platform === 'win32' ? 'symlinks need a privilege on Windows' : false }, async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  const real = path.join(w.root, 'weights-real.json');
  fs.renameSync(path.join(w.engine, 'weights.json'), real);
  fs.symlinkSync(real, path.join(w.engine, 'weights.json'));
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  assert.deepStrictEqual(w.written().records.map((r) => r.record), [1]);
});

test('an invalid weights.json stops naming it and writes nothing', async () => {
  for (const bad of [{}, { ...WEIGHTS, opus: { ...WEIGHTS.opus, output: -1 } }]) {
    const w = world();
    w.addQualifying(1, { mergedAt: day(1) });
    fs.writeFileSync(path.join(w.engine, 'weights.json'), JSON.stringify(bad));
    const io = w.io();
    assert.strictEqual(await run(w.argv(), io.deps), 1, JSON.stringify(bad));
    assert.match(io.stderr, /weights\.json in .* is not valid/);
    assert.strictEqual(io.stderr.trim().split('\n').length, 1);
    assert.deepStrictEqual(fs.readdirSync(w.engine), ['weights.json']);
  }
});

test('a weights.json that is not valid JSON stops saying so with the parse error and writes nothing', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  fs.writeFileSync(path.join(w.engine, 'weights.json'), '{ "opus": ');
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 1);
  assert.match(io.stderr, /weights\.json in .* is not valid JSON: \S/);
  assert.ok(!io.stderr.includes('must be an object'), io.stderr);
  assert.strictEqual(io.stderr.trim().split('\n').length, 1);
  assert.deepStrictEqual(fs.readdirSync(w.engine), ['weights.json']);
});

test('a weights.json that is not a regular file stops naming that', async () => {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  fs.rmSync(path.join(w.engine, 'weights.json'));
  fs.mkdirSync(path.join(w.engine, 'weights.json'));
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 1);
  assert.match(io.stderr, /weights\.json in .* is not a regular file/);
  assert.strictEqual(io.stderr.trim().split('\n').length, 1);
});

test('a bad flag exits 2', async () => {
  const w = world();
  const io = w.io();
  assert.strictEqual(await run(['--nope'], io.deps), 2);
  assert.strictEqual(await run(['--archive'], io.deps), 2);
  assert.strictEqual(io.stderr.trim().split('\n').length, 2);
});

test('--help and -h print the usage line to stdout and exit 0 without touching anything', async () => {
  for (const flag of ['--help', '-h']) {
    const w = world();
    const io = w.io();
    assert.strictEqual(await run([flag], io.deps), 0, flag);
    assert.match(io.stdout, /^usage: node tools\/engine-baseline\.js \[--archive <dir>\]/);
    assert.strictEqual(io.stderr, '');
    assert.deepStrictEqual(w.calls, []);
    assert.deepStrictEqual(fs.readdirSync(w.engine), ['weights.json']);
  }
});

// A valid baseline.json from a real run of three records, for the validator's negative cases.
async function validBaseline() {
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  w.addQualifying(2, { mergedAt: day(2) });
  w.addQualifying(3, { mergedAt: day(3) });
  const io = w.io();
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  const valid = w.written();
  assert.deepStrictEqual(validateBaseline(valid), { ok: true, errors: [] });
  return valid;
}

test('validateBaseline rejects a thin flag that disagrees with the count', async () => {
  const valid = await validBaseline();
  assert.strictEqual(validateBaseline({ ...valid, thin: false }).ok, false);
  assert.deepStrictEqual(validateBaseline({ ...valid, thin: false }).errors, ['thin must be true exactly when fewer than 10 records']);
});

test('validateBaseline rejects each malformed field with its own error', async () => {
  const valid = await validBaseline();
  const one = valid.records[0];
  const cases = [
    ['not an object', null, 'baseline must be an object'],
    ['an array', [], 'baseline must be an object'],
    ['wrong version', { ...valid, v: 2 }, 'v must be 1'],
    ['records not an array', { ...valid, records: 'x' }, 'records must be an array'],
    ['empty rule', { ...valid, rule: '' }, 'rule must be the counting rule'],
    ['another rule', { ...valid, rule: `${RULE} (edited)` }, 'rule must be the counting rule'],
    ['missing date', { ...valid, date: undefined }, 'date must be YYYY-MM-DD'],
    ['invalid date', { ...valid, date: '30-11-2026' }, 'date must be YYYY-MM-DD'],
    ['wrong median', { ...valid, median: valid.median + 1 }, 'median must be the median of the records\' points'],
    ['null median', { ...valid, median: null }, 'median must be the median of the records\' points'],
    ['more than thirty records', {
      ...valid, records: Array.from({ length: MAX_RECORDS + 1 }, () => one), median: one.points, thin: false,
    }, `records must hold at most ${MAX_RECORDS}`],
    ['empty weights date', { ...valid, weights: '' }, 'weights must name the weights file\'s measured date'],
    ['missing weights date', { ...valid, weights: undefined }, 'weights must name the weights file\'s measured date'],
    ['skipped not an array', { ...valid, skipped: 'x' }, 'skipped must list { record, reason }'],
    ['skipped entry without a record', { ...valid, skipped: [{ reason: 'no-pr' }] }, 'skipped must list { record, reason }'],
    ['skipped entry with an empty reason', { ...valid, skipped: [{ record: 4, reason: '' }] }, 'skipped must list { record, reason }'],
    ['record entry not an object', { ...valid, records: [1, ...valid.records.slice(1)] }, 'records[0] must be an object'],
    ['record with a bad pr', { ...valid, records: [{ ...one, pr: 0 }, ...valid.records.slice(1)] }, 'records[0].pr must be a positive integer'],
    ['record with negative points', { ...valid, records: [{ ...one, points: -1 }, ...valid.records.slice(1)] }, 'records[0].points must be a non-negative number'],
    ['record with unweighted naming a key in neither tokens nor unattributedTokens', { ...valid, records: [{ ...one, unweighted: ['ghost'] }, ...valid.records.slice(1)] }, 'records[0].unweighted must list keys of tokens or unattributedTokens'],
    ['record with points that are not the sum of the attributed and unattributed points', {
      ...valid, records: [{ ...one, attributedPoints: one.attributedPoints + 1 }, ...valid.records.slice(1)],
    }, 'records[0].points must be attributedPoints plus unattributedPoints'],
    ['record with a sessionRuns below 1', { ...valid, records: [{ ...one, sessionRuns: 0 }, ...valid.records.slice(1)] }, 'records[0].sessionRuns must be a positive integer'],
    ['record with unattributedTokens with a bad count', {
      ...valid, records: [{ ...one, unattributedTokens: { opus: { input: -1, output: 0, cacheWrite: 0, cacheRead: 0 } } }, ...valid.records.slice(1)],
    }, 'records[0].unattributedTokens.opus must hold a non-negative integer per token kind'],
    ['record with a bad token count', {
      ...valid, records: [{ ...one, tokens: { opus: { input: 1.5, output: 0, cacheWrite: 0, cacheRead: 0 } } }, ...valid.records.slice(1)],
    }, 'records[0].tokens.opus must hold a non-negative integer per token kind'],
  ];
  for (const [name, obj, error] of cases) {
    const res = validateBaseline(obj);
    assert.strictEqual(res.ok, false, name);
    assert.ok(res.errors.includes(error), `${name}: ${JSON.stringify(res.errors)} lacks ${error}`);
  }
});

test('AC8.1: RULE, the report fixture and docs/engine-setup.md state the split', () => {
  const root = path.join(__dirname, '..', '..', '..');
  const fixture = readText(path.join(__dirname, 'fixtures', 'report-expected.txt'));
  const rule = fixture.split('\n').find((l) => l.includes('counting rule:')).split('counting rule: ')[1];
  assert.strictEqual(rule, RULE);
  const docs = readText(path.join(root, 'docs', 'engine-setup.md'));
  const section = docs.slice(docs.indexOf('## The baseline'), docs.indexOf('## Switching the loop on'));
  const common = ['working folder', 'no-worktree', 'nothing-attributed', 'shared equally', 'shared-session'];
  for (const word of common) assert.ok(RULE.includes(word), `RULE lacks ${word}`);
  for (const word of [...common, 'sessionRuns', 'unattributedPoints']) assert.ok(section.includes(word), `docs lack ${word}`);
  const files = readText(path.join(root, 'docs', 'engine-files.md'));
  for (const word of ['unattributedTokens', 'sessionRuns', 'attributedPoints', 'unattributedPoints']) {
    assert.ok(files.includes(word), `engine-files.md lacks ${word}`);
  }
});

test('AC1.1: size:medium counts only medium records and skips each low one as not-size-medium', async () => {
  const w = world();
  for (let r = 1; r <= 3; r++) w.addQualifying(r, { mergedAt: day(r) });
  for (let r = 4; r <= 6; r++) w.addQualifying(r, { mergedAt: day(r), size: 'size:medium' });
  const b = await computeBaseline({ archiveDir: w.archive, configDirs: [w.config], weights: WEIGHTS, runner: w.runner, now: NOW, size: 'size:medium' });
  assert.deepStrictEqual(b.records.map((r) => r.record), [6, 5, 4]);
  for (const record of [1, 2, 3]) assert.ok(b.skipped.some((s) => s.record === record && s.reason === 'not-size-medium'), `record ${record}`);
  assert.strictEqual(b.rule, ruleFor('size:medium'));
});

test('AC1.2: with no size the result is today\'s', async () => {
  const w = world();
  for (let r = 1; r <= 3; r++) w.addQualifying(r, { mergedAt: day(r) });
  for (let r = 4; r <= 6; r++) w.addQualifying(r, { mergedAt: day(r), size: 'size:medium' });
  const b = await computeBaseline({ archiveDir: w.archive, configDirs: [w.config], weights: WEIGHTS, runner: w.runner, now: NOW });
  assert.deepStrictEqual(b.records.map((r) => r.record), [3, 2, 1]);
  for (const record of [4, 5, 6]) assert.ok(b.skipped.some((s) => s.record === record && s.reason === 'not-size-low'), `record ${record}`);
  assert.strictEqual(b.rule, RULE);
  assert.deepStrictEqual(Object.keys(b), ['v', 'median', 'records', 'date', 'rule', 'weights', 'thin', 'skipped']);
});

test('AC2.1: 31 qualifying medium records count the 30 most recently merged; the oldest is over-cap', async () => {
  const w = world();
  for (let r = 1; r <= 31; r++) w.addQualifying(r, { mergedAt: day(r), size: 'size:medium' });
  const b = await computeBaseline({ archiveDir: w.archive, configDirs: [w.config], weights: WEIGHTS, runner: w.runner, now: NOW, size: 'size:medium' });
  assert.strictEqual(b.records.length, 30);
  assert.ok(b.skipped.some((s) => s.record === 1 && s.reason === 'over-cap'));
});

test('ruleFor: size:low is RULE and size:medium is RULE with its one size:low replaced', () => {
  assert.deepStrictEqual(SIZES, ['size:low', 'size:medium']);
  assert.strictEqual(ruleFor('size:low'), RULE);
  assert.strictEqual(RULE.split('size:low').length, 2);
  assert.strictEqual(ruleFor('size:medium'), RULE.replace('size:low', 'size:medium'));
  assert.ok(ruleFor('size:medium').startsWith('The thirty most recently merged size:medium records that v6'));
  assert.throws(() => ruleFor('size:large'), TypeError);
});

test('computeBaseline rejects a size outside SIZES with a TypeError', async () => {
  const w = world();
  await assert.rejects(computeBaseline({ archiveDir: w.archive, configDirs: [w.config], weights: WEIGHTS, runner: w.runner, now: NOW, size: 'size:large' }), TypeError);
});

async function mediumFull(n, extra = () => {}) {
  const w = world();
  for (let r = 1; r <= n; r++) w.addQualifying(r, { mergedAt: day(r), size: 'size:medium' });
  extra(w);
  return computeBaseline({ archiveDir: w.archive, configDirs: [w.config], weights: WEIGHTS, runner: w.runner, now: NOW, size: 'size:medium' });
}

test('AC3.1: the committed form has exactly its keys, no path and no session or run id', async () => {
  const c = committedBaseline(await mediumFull(3));
  assert.deepStrictEqual(Object.keys(c), ['v', 'size', 'median', 'count', 'date', 'rule', 'weights', 'thin', 'records', 'skipped']);
  for (const r of c.records) assert.deepStrictEqual(Object.keys(r), ['record', 'pr', 'mergedAt', 'points']);
  const text = JSON.stringify(c, null, 2);
  const ABSOLUTE = /(^|[\s"'`(])(\/Users\/|\/home\/|[A-Za-z]:\\)/m;
  assert.ok(!ABSOLUTE.test(text));
  assert.ok(!text.includes('sessionId') && !text.includes('runId'));
  assert.deepStrictEqual(validateCommittedBaseline(c), { ok: true, errors: [] });
  assert.strictEqual(c.weights, WEIGHTS.measured);
});

test('AC2.2: nine qualifying medium records give thin: true in the committed form', async () => {
  const c = committedBaseline(await mediumFull(9));
  assert.strictEqual(c.count, 9);
  assert.strictEqual(c.thin, true);
});

test('AC10.1: three skip reasons come through as { record, reason }, sorted by record number', async () => {
  const full = await mediumFull(3);
  const c = committedBaseline({ ...full, skipped: [{ record: 9, reason: 'no-pr' }, { record: 2, reason: 'over-cap' }, { record: 5, reason: 'not-size-medium' }] });
  assert.deepStrictEqual(c.skipped, [{ record: 2, reason: 'over-cap' }, { record: 5, reason: 'not-size-medium' }, { record: 9, reason: 'no-pr' }]);
});

test('committedBaseline reads the size from the rule and refuses an unknown rule', async () => {
  const medium = await mediumFull(2);
  assert.strictEqual(committedBaseline(medium).size, 'size:medium');
  const w = world();
  w.addQualifying(1, { mergedAt: day(1) });
  const low = await computeBaseline({ archiveDir: w.archive, configDirs: [w.config], weights: WEIGHTS, runner: w.runner, now: NOW });
  assert.strictEqual(committedBaseline(low).size, 'size:low');
  assert.throws(() => committedBaseline({ ...medium, rule: 'other' }), TypeError);
});

test('validateCommittedBaseline refuses each broken field and accepts an unknown one', async () => {
  const valid = committedBaseline(await mediumFull(3));
  const broken = [{ v: 0 }, { v: 1.5 }, { size: 'size:large' }, { median: -1 }, { count: 0 }, { count: valid.count + 1 },
    { date: '2026-1-1' }, { weights: '' }, { weights: '28 Nov' }, { rule: '' }, { rule: 'other' }, { thin: !valid.thin }, { median: '1' }, { median: NaN },
    { records: [{ record: 1 }], count: 1 }, { skipped: [{ record: 1 }] }];
  for (const patch of broken) assert.strictEqual(validateCommittedBaseline({ ...valid, ...patch }).ok, false, JSON.stringify(patch));
  assert.strictEqual(validateCommittedBaseline({ ...valid, extra: 1 }).ok, true);
  assert.strictEqual(validateCommittedBaseline({ ...valid, v: 2 }).ok, true);
});

// --size medium (#7006): the committed projection goes under the checkout's plugin/engine/.
const MEDIUM_FILE = (root) => path.join(root, 'plugin', 'engine', 'baseline-medium.json');
const sizeIo = (w, root, extra = {}) => { const io = w.io(); io.deps.root = root; Object.assign(io.deps, extra); return io; };
const sizeArgv = (w, ...more) => [...more, '--archive', w.archive, '--config-dir', w.config, '--engine-dir', w.engine];

test('AC4.1: --size medium writes plugin/engine/baseline-medium.json under root and prints one line', async () => {
  const w = world();
  const root = path.join(w.root, 'checkout');
  for (let r = 1; r <= 10; r++) w.addQualifying(r, { mergedAt: day(r), size: 'size:medium' });
  const io = sizeIo(w, root);
  assert.strictEqual(await run(sizeArgv(w, '--size', 'medium'), io.deps), 0, io.stderr);
  const c = JSON.parse(readText(MEDIUM_FILE(root)));
  assert.deepStrictEqual(validateCommittedBaseline(c), { ok: true, errors: [] });
  assert.strictEqual(c.size, 'size:medium');
  assert.strictEqual(c.weights, WEIGHTS.measured);
  assert.strictEqual(io.stdout, `baseline: size:medium, median ${Number(c.median.toFixed(4))} points over ${c.count} records, measured ${c.date}; written to plugin/engine/baseline-medium.json\n`);
  assert.deepStrictEqual(fs.readdirSync(w.engine), ['weights.json']);
});

test('AC4.2: --size large exits 2 with the usage line, and --size with no value exits 2', async () => {
  const w = world();
  const io = sizeIo(w, path.join(w.root, 'checkout'));
  assert.strictEqual(await run(sizeArgv(w, '--size', 'large'), io.deps), 2);
  assert.ok(io.stderr.includes('usage: node tools/engine-baseline.js'));
  const io2 = sizeIo(w, path.join(w.root, 'checkout'));
  assert.strictEqual(await run(['--size'], io2.deps), 2);
  assert.ok(io2.stderr.includes('usage: node tools/engine-baseline.js'));
});

test('AC4.3: no --size writes baseline.json in the engine folder as today and nothing under root', async () => {
  const w = world();
  const root = path.join(w.root, 'checkout');
  w.addQualifying(1, { mergedAt: day(1) });
  const io = sizeIo(w, root);
  assert.strictEqual(await run(w.argv(), io.deps), 0, io.stderr);
  assert.ok(fs.existsSync(path.join(w.engine, 'baseline.json')));
  assert.strictEqual(fs.existsSync(path.join(root, 'plugin')), false);
});

test('AC7.1: --help names --size', async () => {
  const w = world();
  const io = w.io();
  assert.strictEqual(await run(['--help'], io.deps), 0);
  assert.ok(io.stdout.includes('--size'));
});

test('AC8.1, AC8.2: with no root dep the file goes under the folder above tools/, and the archive still resolves through git\'s common dir', async () => {
  const w = world();
  const main = path.join(w.root, 'main');
  fs.mkdirSync(path.join(main, '.claude-tweaks', 'pipelines'), { recursive: true });
  w.addQualifying(1, { mergedAt: day(1), size: 'size:medium' });
  fs.renameSync(w.archive, path.join(main, '.claude-tweaks', 'pipelines', 'archive'));
  const written = [];
  const io = w.io();
  io.deps.git = () => `${path.join(main, '.git')}\n`;
  io.deps.writeFile = (file, text) => { written.push(file); assert.ok(text.endsWith('\n')); };
  // Run from another folder: under npm test the cwd is the checkout, so a cwd default would pass unnoticed there.
  const cwd = process.cwd();
  process.chdir(w.root);
  try {
    assert.strictEqual(await run(['--size', 'medium', '--config-dir', w.config, '--engine-dir', w.engine], io.deps), 0, io.stderr);
  } finally {
    process.chdir(cwd);
  }
  assert.deepStrictEqual(written, [MEDIUM_FILE(path.join(__dirname, '..', '..', '..'))]);
});

test('AC9.1: nine qualifying records write thin: true, exit 0 and print the thin line', async () => {
  const w = world();
  const root = path.join(w.root, 'checkout');
  for (let r = 1; r <= 9; r++) w.addQualifying(r, { mergedAt: day(r), size: 'size:medium' });
  const io = sizeIo(w, root);
  assert.strictEqual(await run(sizeArgv(w, '--size', 'medium'), io.deps), 0, io.stderr);
  assert.strictEqual(JSON.parse(readText(MEDIUM_FILE(root))).thin, true);
  const lines = io.stdout.trim().split('\n');
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[1], 'the baseline is thin: 9 records; the report will say the bar is not readable');
});

test('AC9.2: no qualifying medium record writes nothing and exits 1', async () => {
  const w = world();
  const root = path.join(w.root, 'checkout');
  w.addQualifying(1, { mergedAt: day(1) });
  const io = sizeIo(w, root);
  assert.strictEqual(await run(sizeArgv(w, '--size', 'medium'), io.deps), 1);
  assert.strictEqual(io.stderr, 'baseline: no size:medium record qualifies; nothing written\n');
  assert.strictEqual(io.stdout, '');
  assert.strictEqual(fs.existsSync(path.join(root, 'plugin')), false);
});

test('--size low behaves exactly as no --size', async () => {
  const w = world();
  const root = path.join(w.root, 'checkout');
  w.addQualifying(1, { mergedAt: day(1) });
  const io = sizeIo(w, root);
  assert.strictEqual(await run(sizeArgv(w, '--size', 'low'), io.deps), 0, io.stderr);
  assert.strictEqual(w.written().records.length, 1);
  assert.strictEqual(fs.existsSync(path.join(root, 'plugin')), false);
  assert.ok(io.stdout.startsWith('baseline: 1.35 over 1 records, thin -> '));
});

test('the last --size wins', async () => {
  const w = world();
  const root = path.join(w.root, 'checkout');
  w.addQualifying(1, { mergedAt: day(1), size: 'size:medium' });
  const io = sizeIo(w, root);
  assert.strictEqual(await run(sizeArgv(w, '--size', 'low', '--size', 'medium'), io.deps), 0, io.stderr);
  assert.ok(fs.existsSync(MEDIUM_FILE(root)));
});

const MEDIUM_BASELINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'baseline-medium.json');

test('AC5.1, AC5.2: the committed medium baseline exists, validates and is size:medium (red while the file is absent)', () => {
  assert.ok(fs.existsSync(MEDIUM_BASELINE), 'plugin/engine/baseline-medium.json is committed');
  const text = readText(MEDIUM_BASELINE);
  const committed = JSON.parse(text);
  assert.deepStrictEqual(validateCommittedBaseline(committed), { ok: true, errors: [] });
  assert.strictEqual(committed.size, 'size:medium');
  const ABSOLUTE = /(^|[\s"'`(])(\/Users\/|\/home\/|[A-Za-z]:\\)/m;
  assert.ok(!ABSOLUTE.test(text));
  assert.ok(!text.includes('sessionId'));
  assert.ok(!text.includes('runId'));
});

test('AC6.1: the medium baseline is on both guarded lists', () => {
  const { resolveBlastRadiusConfig } = require('../../../plugin/bin/lib/blast-radius-cli.js');
  const { isSensitivePath } = require('../../../plugin/bin/lib/issues/blast-radius.js');
  const { parseProjectCard } = require('../../../plugin/bin/lib/engine/shapes.js');
  const { matchesAny } = require('../../../plugin/bin/lib/engine/paths.js');
  const root = path.join(__dirname, '..', '..', '..');
  const policy = path.join(root, '.claude-tweaks', 'policy.yml');
  const home = scratchDir('ct-medium-home-');
  let mergeSensitivePaths;
  try {
    ({ mergeSensitivePaths } = resolveBlastRadiusConfig({
      git: () => root + '\n',
      readFile: (p) => (p.endsWith(path.join('.claude-tweaks', 'policy.yml')) ? readText(policy) : null),
      runDir: null,
      env: { HOME: home },
      homeDir: home,
    }));
  } finally {
    removeScratchDir(home);
  }
  const card = parseProjectCard(readText(path.join(root, '.claude-tweaks', 'project-card.yml')));
  assert.strictEqual(isSensitivePath('plugin/engine/baseline-medium.json', mergeSensitivePaths), true);
  assert.strictEqual(matchesAny('plugin/engine/baseline-medium.json', card.guarded), true);
});
