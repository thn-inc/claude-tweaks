'use strict';
// `engine once` end to end (#6384, Task 10): every test drives `run(['once', '#7'], deps)` from plugin/bin/engine.js with the
// world of engine-world.js (real git against a bare repository, an in-memory GitHub behind the engine's own module, a fake
// worker that really writes a tally, a fake test runner) and reads back what was really written: events.jsonl, the
// checkpoint, the claim blob, the request files. The unit files prove the parts; this file proves the wiring.
//
// The record's acceptance criteria and the test that carries each:
//   AC1.1  a named small item goes from admit to a passed Test ......... 'AC1.1: ...'
//   AC2.1  every move writes one event that validates ................... 'AC2.1: ...'
//   AC3.1  a kill in the middle of Build repeats only that step ......... 'AC3.1: ...'
//   AC4.1  a restart uses no try and counts no trip ..................... 'AC4.1: ...'
//   AC4.2  a third trip back holds the item ............................. 'AC4.2: ...'
//   AC5.1  a card over 4,000 characters is refused ...................... 'AC5.1: ...'
//   AC5.2  an issue body over its limit is refused at admit ............. 'AC5.2: ...'
//   AC6.1  the claim carries one year and is not stale after 72 hours ... 'AC6.1: ...'
//   #6392 AC1.1  --unchecked is an unknown flag ........................ '#6392 AC1.1: ...'
//   AC7.1  no allowance file: the hand run waits and says why ........... 'AC7.1: ...'
//   AC8.1  the engine starts no process for the test command ............ 'AC8.1: ...' (with child_process's start functions throwing)
//   AC9.1  an engine already runs: exactly one line and exit ............ 'AC9.1: ...'
const test = require('node:test');
const assert = require('node:assert');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const ROOT = path.join(__dirname, '..', '..', '..');
const BIN = path.join(ROOT, 'plugin', 'bin');
const LIB = path.join(BIN, 'lib');
const ENGINE_JS = path.join(BIN, 'engine.js');
const engine = require(ENGINE_JS);
const lock = require(path.join(LIB, 'engine', 'lock'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { collapse } = require(path.join(LIB, 'engine', 'files'));
const { pathScrubber } = require(path.join(LIB, 'engine', 'item-state'));
const { cut } = require('./cut-text');
const { isStale } = require(path.join(LIB, 'issues', 'claims'));
const { world, cliDeps: cli, cardText, goodIssue, SLUG } = require('./engine-world');

const edit = (text = 'x', card = cardText('done')) => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`), card });
const text = (out) => out.join('');
const sig = (e) => `${e.kind}:${e.station || ''}.${e.step || ''}${e.try !== undefined ? `#${e.try}` : ''}${e.reason ? `:${e.reason}` : ''}`;
const seq = (w) => w.events().map(sig);

// What the tally files hold, by an independent reading: the largest value per message id, summed over every worker.
const KINDS = ['input', 'output', 'cacheWrite', 'cacheRead'];
function tallyTokens(w) {
  const sum = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const dir = path.join(w.itemDir, 'workers');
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
function eventTokens(w) {
  const sum = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  for (const e of w.events()) if (e.worker) for (const k of KINDS) sum[k] += e.worker.tokens[k];
  return sum;
}

// An engine killed in the middle of Build: its worker hangs and the `run` never settles, so nothing after that point runs.
function killMidBuild(w, behavior = {}) {
  return new Promise((resolve) => {
    w.queue.push({ ...edit('partial work', cardText('partial', { tag: ' KILLED' })), ...behavior, hang: true, onHang: () => resolve() });
    engine.run(['once', '#7'], cli(w).deps); // never settles
  });
}

// ---- AC1.1, AC2.1 ----

test('AC1.1: a named small item goes from admit to a passed Test, code moving it, one fresh worker per Build visit', async (t) => {
  const w = world(t);
  w.queue.push(edit('first'), edit('second'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 1 - the pinned test\n' } }, {});
  const { deps, out } = cli(w);
  const code = await engine.run(['once', '#7'], deps);
  assert.strictEqual(code, 0, text(out));
  assert.strictEqual(w.launches.length, 2, 'one worker per Build visit');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['build-7-1', 'build-7-2']);
  assert.ok(w.launches[1].input.includes('not ok 1 - the pinned test'), 'the failing output is the second worker\'s material');
  assert.ok(!w.launches[1].input.includes(readText(path.join(w.itemDir, 'workers', 'build-7-1.out.jsonl')).slice(0, 40)), 'no transcript of the first worker is handed on');
  const cp = w.cp();
  // since #6386 Review's pass goes on through Merge in the same run: merged, and waiting at Accept
  assert.deepStrictEqual(cp.last, { station: 'merge', step: 'clean-up', try: 1 });
  assert.strictEqual(cp.reviewed, true);
  assert.strictEqual(cp.pushed, true);
  assert.strictEqual(w.pulls.get(cp.pr).merged, true);
  assert.strictEqual(w.remoteBranch(cp.branch), null, 'the merged branch is deleted at clean-up');
  assert.strictEqual(w.events().find((e) => e.kind === 'planned').mode, 'named');
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'named-items.json'))).map((e) => [e.number, e.taken]), [[7, true]]);
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released at the end');
});

test('AC2.1: every move writes one event, and every line of events.jsonl validates against the shape validators', async (t) => {
  const w = world(t);
  w.queue.push(edit('first'), edit('second'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok\n' } }, {});
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 0);
  const lines = readText(path.join(w.dir, 'events.jsonl')).split('\n').filter(Boolean);
  for (const line of lines) assert.deepStrictEqual(shapes.validateEvent(JSON.parse(line)), { ok: true, errors: [] }, line);
  // one line per move, computed from the run's shape: admit, workspace; visit 1: start, end, commit, Test fails; visit 2 likewise
  assert.deepStrictEqual(seq(w), [
    'planned:schedule.admit', 'finished:schedule.workspace#1',
    'started:build.implement#1', 'finished:build.implement#1', 'finished:build.commit#1', 'sent-back:test.affected#1:tests-failed',
    'started:build.implement#1', 'finished:build.implement#1', 'finished:build.commit#1', 'finished:test.affected#1',
    'started:review.read#1', 'finished:review.read#1',
    'finished:merge.open#1', 'finished:merge.ci#1', 'finished:merge.facts#1', 'finished:merge.land#1', 'finished:merge.clean-up#1',
    'held:accept.ask:accept',
  ]);
  const kinds = new Set(w.events().map((e) => e.kind));
  for (const k of ['planned', 'started', 'finished', 'sent-back']) assert.ok(kinds.has(k), k);
  assert.strictEqual(w.events().filter((e) => e.kind === 'planned').length, 1, 'planned once');
});

// ---- AC3.1, AC4.1: a kill in the middle of Build ----

test('AC3.1: killing the engine in the middle of Build and running again repeats only that step, and the dead worker\'s tokens are counted once', async (t) => {
  const w = world(t);
  await killMidBuild(w, { tokens: 777, pid: 91001 });
  const before = { clones: w.cloneCount, claims: w.claimWrites, issueReads: w.reads.filter((r) => r === 'issue 7').length };
  w.pid = 5252; // the second engine is another process; the first one's pid is not alive
  w.queue.push(edit('after the kill'));
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once'], deps), 0, text(out));
  assert.ok(w.kills.some(([pid, sig2]) => pid === 91001 && sig2 === 'SIGTERM'), 'the recorded worker was signalled');
  // the one claim write after the kill is its release at Merge's clean-up; admit (one planned event) and the working copy ran once.
  // Before the kill the issue was read once, by admit; after it, only by Merge: twice at each step before clean-up (open, ci,
  // facts, land), the hand-action check and the grant check. Admit run again would read it once more.
  assert.strictEqual(before.issueReads, 1, 'admit read the issue once');
  const MERGE_ISSUE_READS = 4 * 2;
  assert.deepStrictEqual([w.cloneCount, w.claimWrites, w.reads.filter((r) => r === 'issue 7').length], [before.clones, before.claims + 1, before.issueReads + MERGE_ISSUE_READS], 'nothing of admit, claim or the working copy ran again');
  assert.deepStrictEqual(seq(w).slice(2), ['started:build.implement#1', 'interrupted:build.implement#1:engine-restart', 'started:build.implement#1', 'finished:build.implement#1', 'finished:build.commit#1', 'finished:test.affected#1', 'started:review.read#1', 'finished:review.read#1', 'finished:merge.open#1', 'finished:merge.ci#1', 'finished:merge.facts#1', 'finished:merge.land#1', 'finished:merge.clean-up#1', 'held:accept.ask:accept']);
  const dead = w.events().find((e) => e.kind === 'interrupted');
  assert.deepStrictEqual(dead.worker.tokens, { input: 777, output: 10, cacheWrite: 5, cacheRead: 1 });
  // counted once: what the events carry is what the tally files on disk hold, the dead worker's included
  assert.deepStrictEqual(eventTokens(w), tallyTokens(w));
  assert.strictEqual(tallyTokens(w).input, 777 + 100 + 100); // the dead worker, its repeat, and the reviewer
});

test('AC4.1: a restart in the middle of a step uses no try and counts no trip', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  assert.strictEqual(w.cp().engine.pid, 4242);
  w.pid = 5252;
  w.queue.push(edit('again'));
  assert.strictEqual(await engine.run(['once'], cli(w).deps), 0);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'build').map((e) => e.try), [1, 1], 'the repeat is the same try');
  const cp = w.cp();
  assert.strictEqual(cp.roundTrips, 0);
  assert.deepStrictEqual(cp.ends, []);
  // the one held event is the Accept question (#6387), asked once the item is merged
  assert.ok(!seq(w).some((s) => s.startsWith('sent-back') || (s.startsWith('held') && s !== 'held:accept.ask:accept')));
});

// ---- AC4.2 ----

test('AC4.2: a third trip back holds the item with a held event naming "a third trip back"', async (t) => {
  const w = world(t);
  w.queue.push(edit('a'), edit('b'), edit('c'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 1\n' } }, { result: { outcome: 'failed', output: 'not ok 2\n' } }, { result: { outcome: 'failed', output: 'not ok 3\n' } });
  const { deps, out } = cli(w);
  await engine.run(['once', '#7'], deps);
  assert.deepStrictEqual(seq(w).filter((s) => /^(sent-back|held)/.test(s)), ['sent-back:test.affected#1:tests-failed', 'sent-back:test.affected#1:tests-failed', 'held:test.affected:third-trip-back']);
  const held = w.events().find((e) => e.kind === 'held');
  assert.ok(held.text.includes('a third trip back'), held.text);
  assert.strictEqual(held.reason, 'third-trip-back');
  assert.strictEqual(w.launches.length, 3);
  assert.strictEqual(w.cp().roundTrips, 2);
  assert.strictEqual(w.cp().held.reason, 'third-trip-back');
  assert.ok(fs.existsSync(path.join(w.workDir, '.git')), 'a hold keeps the working copy');
  assert.ok(!JSON.parse(w.blobs.get('claims/issue-7.json').content).released, 'and the claim');
  // the held item is not run again
  const again = cli(w);
  await engine.run(['once'], again.deps);
  assert.strictEqual(w.launches.length, 3, text(again.out));
});

// ---- AC5.1, AC5.2 ----

const cardOfSize = (n) => { const base = cardText('done', { open: '' }); return cardText('done', { open: 'x'.repeat(n - base.length) }); };

test('AC5.1: a card over 4,000 characters is refused (so the item is held with no valid card), and one of 4,000 passes', async (t) => {
  const w = world(t);
  assert.strictEqual(cardOfSize(4001).length, 4001);
  assert.strictEqual(cardOfSize(4000).length, 4000);
  w.queue.push(edit('a', cardOfSize(4001)), edit('b', cardOfSize(4001)));
  await engine.run(['once', '#7'], cli(w).deps);
  const held = w.events().find((e) => e.kind === 'held');
  assert.ok(held, `held: ${seq(w).join(' ')}`);
  assert.strictEqual(held.reason, 'no-valid-card');
  assert.strictEqual(w.launches.length, 2, 'two tries, then the hold');
  assert.ok(!w.events().some((e) => e.kind === 'finished' && e.step === 'commit'), 'a refused card is never passed on');
  assert.ok(!w.cp().reviewed);
  const ok = world(t);
  ok.queue.push(edit('a', cardOfSize(4000)));
  assert.strictEqual(await engine.run(['once', '#7'], cli(ok).deps), 0);
  assert.strictEqual(ok.cp().reviewed, true);
});

test('AC5.2: an issue body over its limit is refused at admit with a stated reason, one refused event, no claim', async (t) => {
  const w = world(t);
  const limit = shapes.workerSteps(shapes.loadProcess()).get('build.implement').material.issue;
  w.issues.set(7, goodIssue({ body: `${'x'.repeat(limit + 1)}\n` }));
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 1);
  assert.ok(/body/i.test(text(out)) && text(out).includes(String(limit)), text(out));
  const events = w.events();
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].kind, 'refused');
  assert.strictEqual(events[0].reason, 'body-too-long');
  assert.deepStrictEqual(shapes.validateEvent(events[0]), { ok: true, errors: [] });
  assert.strictEqual(w.blobs.size, 0, 'no claim');
  assert.deepStrictEqual(w.labels, []);
  assert.strictEqual(w.launches.length, 0);
  assert.ok(!fs.existsSync(path.join(w.dir, 'items')), 'no checkpoint, no working copy');
  // the same refusal again writes nothing more
  await engine.run(['once', '#7'], cli(w).deps);
  assert.strictEqual(w.events().length, 1);
});

// ---- AC6.1 ----

test('AC6.1: the claim written for an engine item carries one year and v6\'s isStale does not treat it as stale after 72 hours', async (t) => {
  const w = world(t, { granted: false }); // held at Merge's facts step, so the claim is not released by a clean-up
  w.queue.push(edit());
  assert.strictEqual(await engine.run(['once', '#7'], cli(w).deps), 0);
  const blob = JSON.parse(w.blobs.get('claims/issue-7.json').content);
  assert.strictEqual(blob.ttlHours, 365 * 24);
  const at = (hours) => Date.parse(blob.claimedAt) + hours * 3600e3;
  assert.strictEqual(isStale(blob, at(73)), false);
  assert.strictEqual(isStale(blob, at(365 * 24 - 1)), false);
  assert.strictEqual(isStale(blob, at(365 * 24)), true, 'the limit is the year, not never');
  // the control: a v6 claim with the default limit is stale at 73 hours, so the assertion above can fail
  assert.strictEqual(isStale({ claimedAt: blob.claimedAt, ttlHours: 72 }, at(73)), true);
  assert.deepStrictEqual(w.labels.map((l) => [l.method, l.label]).slice(0, 1), [['POST', 'bot:in-progress']]);
});

// ---- AC7.1, AC7.2 ----

test('#6392 AC1.1: engine once #N --unchecked is refused as an unknown flag with the usage line', async (t) => {
  const w = world(t);
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7', '--unchecked'], deps), 2);
  assert.strictEqual(text(out), 'usage: engine once [#N ...] (unknown argument: --unchecked)\n');
  for (const f of ['lock', 'named-items.json', 'requests', 'events.jsonl']) assert.ok(!fs.existsSync(path.join(w.dir, f)), `${f} was left`);
  assert.strictEqual(w.blobs.size, 0);
  // while an engine runs, the flag is no more taken
  const w2 = world(t);
  w2.alivePids.add(7777);
  assert.strictEqual(lock.acquire({ dir: w2.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w2.now) }).held, true);
  const b = cli(w2);
  assert.strictEqual(await engine.run(['once', '--unchecked'], b.deps), 2);
  assert.strictEqual(text(b.out), 'usage: engine once [#N ...] (unknown argument: --unchecked)\n');
  assert.ok(!fs.existsSync(path.join(w2.dir, 'requests')));
});

test('AC7.1: a hand run with no allowance file waits, says why once, and starts no worker', async (t) => {
  const w = world(t, { allowance: false });
  const c = cli(w, { sleep: async () => { c.state.handler('SIGINT'); } });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 130, text(c.out));
  assert.strictEqual(c.out.length, 3, text(c.out));
  assert.strictEqual(c.out[0], `engine: ${SLUG} was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.\n`); // #6457
  assert.strictEqual(c.out[1], 'no engine is running on this machine: this terminal is the engine until it exits · not watched: no version exit\n');
  // the printed line names the real path of the allowance file, cut as the product cuts it: the path at 200 characters
  // (files.collapse), the text after "waiting (...): " and the whole line at 300 (item-state.js's waitFor and s.say carry
  // the 300 as literals; for these two sites neither is exported). A short path shows in full, a long one at the cap; the 200
  // cut is a literal, not the product's collapse, so a change to collapse's default cap shows as a failure.
  const waitingText = `starting no worker: there is no allowance file at ${cut(path.join(w.dir, 'allowance.json'), 200)}; the engine cannot see how much room account primary has`;
  // the line's scrubber runs over the text before the 300 cut (waitFor), so a piece of the home the 200 cut left shows as "..."
  const scrubbed = pathScrubber(w.dir, { engineFolder: false })(waitingText);
  assert.strictEqual(c.out[2], `${collapse(`#7  waiting (no-allowance): ${collapse(scrubbed, 300)}`, 300)}\n`);
  assert.ok(!c.out.some((l) => l.startsWith('refused')));
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(w.testRuns.length, 0);
  assert.strictEqual(w.blobs.size, 0, 'nothing claimed');
});

// ---- AC8.1 ----

// Child_process's start functions made to throw, and the engine's own modules loaded fresh after that, so a module that
// destructured one at load holds the thrower. The world's own exec (git, gh) was loaded before and keeps the real ones: it
// is the injected seam. Returns the fresh `run`, the modules it loaded and a `restore`.
const START_FUNCTIONS = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
function engineWithoutProcessStarts() {
  const real = Object.fromEntries(START_FUNCTIONS.map((f) => [f, childProcess[f]]));
  const started = [];
  for (const f of START_FUNCTIONS) childProcess[f] = (...args) => { started.push(`${f} ${String(args[0])}`); throw new Error(`the engine started a process on its own: ${f}`); };
  const inBin = (k) => k.startsWith(BIN + path.sep);
  const stash = Object.keys(require.cache).filter(inBin).map((k) => [k, require.cache[k]]);
  for (const [k] of stash) delete require.cache[k];
  const fresh = require(ENGINE_JS);
  const loaded = Object.keys(require.cache).filter(inBin);
  const restore = () => {
    for (const f of START_FUNCTIONS) childProcess[f] = real[f];
    for (const k of Object.keys(require.cache).filter(inBin)) delete require.cache[k];
    for (const [k, m] of stash) require.cache[k] = m;
  };
  return { engine: fresh, loaded, started, restore };
}

test('AC8.1: the engine\'s own process starts no process for the test command: runTestCommand is called with the card\'s command, nothing else starts it', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const guard = engineWithoutProcessStarts();
  t.after(guard.restore);
  // the guard is real: every engine module is a fresh load, and one that starts a process directly fails
  const names = guard.loaded.map((k) => path.relative(LIB, k).replace(/\\/g, '/'));
  for (const m of ['engine-exec/exec.js', 'engine/claim.js', 'engine/run-item.js', 'engine/workspace.js', 'engine/worker.js', 'engine/test-step.js']) assert.ok(names.includes(m), `${m} was loaded fresh`);
  const probe = require(path.join(LIB, 'engine-exec', 'exec.js')).run('git', ['--version'], { env: { PATH: process.env.PATH } });
  assert.notStrictEqual(probe.code, 0, 'a fresh exec module cannot start a process');
  assert.strictEqual(guard.started.length, 1);
  guard.started.length = 0;
  const { deps, out } = cli(w, { createGithub: () => w.makeGithub(require(path.join(LIB, 'engine', 'claim.js'))) }); // the freshly loaded one
  const code = await guard.engine.run(['once', '#7'], deps);
  guard.restore();
  assert.strictEqual(code, 0, text(out));
  assert.deepStrictEqual(guard.started, [], 'no engine module started a process');
  assert.strictEqual(w.cp().reviewed, true, 'the whole run went through under the guard');
  // the recording seams: the runner of the injected deps ran the card's command, and exec never saw it
  assert.strictEqual(w.testRuns.length, 1);
  assert.strictEqual(w.testRuns[0].command, 'npm test');
  assert.strictEqual(w.testRuns[0].workingCopy, w.workDir);
  const cardCommand = w.testRuns[0].command;
  assert.deepStrictEqual(w.calls.filter((c) => c.file === cardCommand || c.file === 'npm' || c.args.some((a) => String(a).includes(cardCommand))), [], 'exec.run was never called with the card\'s command');
  assert.deepStrictEqual([...new Set(w.calls.map((c) => c.file))].sort(), ['/usr/bin/security', 'gh', 'git'].filter((f) => w.calls.some((c) => c.file === f)).sort());
});

// ---- the install (#6478) ----

test('a card with tests.install runs the engine\'s injected install and package folders before the test command', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  w.files.set('.claude-tweaks/project-card.yml', { text: readText(path.join(LIB, '..', '..', 'engine', 'examples', 'project-card.yml')).replace('  # install: pnpm install --frozen-lockfile', '  install: pnpm install --frozen-lockfile'), sha7: '3fa9c02' });
  const installs = [];
  const opened = [];
  const runInstallCommand = async (o) => {
    installs.push(o);
    return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null };
  };
  const openPackages = (outDir) => {
    const n = opened.length;
    const made = { dir: path.join(outDir, `faked-${n}`), store: path.join(outDir, `faked-${n}`, 'store'), home: path.join(outDir, `faked-${n}`, 'home'), closed: 0, close() { made.closed += 1; return null; } };
    opened.push(made);
    return made;
  };
  const { deps, out } = cli(w, { runInstallCommand, openPackages });
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  // Build's install before its worker (#6705), then the Test step's own
  assert.strictEqual(installs.length, 2, 'the faked install is the one that ran');
  assert.ok(installs.every((o) => o.command === 'pnpm install --frozen-lockfile'));
  assert.strictEqual(opened.length, 2);
  assert.deepStrictEqual(opened.map((o) => o.closed), [1, 1]);
  assert.deepStrictEqual(installs.map((o) => o.packages), opened.map((o) => ({ store: o.store, home: o.home })));
  assert.deepStrictEqual(w.launches[0].opts.packages, { home: opened[0].home }, 'the Build worker gets the home its install used');
  assert.strictEqual(w.testRuns.length, 1);
  assert.deepStrictEqual(w.testRuns[0].packages, { home: opened[1].home }, 'the test command gets the home the install used');
});

// ---- AC9.1 ----

test('AC9.1: when an engine already runs, engine once #N prints exactly one line and exits', async (t) => {
  const w = world(t);
  w.alivePids.add(7777);
  assert.strictEqual(lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) }).held, true);
  require(path.join(LIB, 'engine', 'paths')).addRepository(w.dir, SLUG); // a listed repository: the added line (#6457) is not part of this case
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0);
  assert.strictEqual(out.length, 1);
  assert.ok(out[0].startsWith('handed to the running engine (since 10:00)') && out[0].endsWith('\n') && out[0].split('\n').length === 2, out[0]);
  const requests = fs.readdirSync(path.join(w.dir, 'requests'));
  assert.strictEqual(requests.length, 1);
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'requests', requests[0]))), { repo: SLUG, numbers: [7] });
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(w.blobs.size, 0);
  assert.ok(!fs.existsSync(path.join(w.dir, 'events.jsonl')));
  assert.ok(fs.existsSync(path.join(w.dir, 'lock')), 'the running engine keeps its lock');
});

// ---- #6457: the added line, and the hub's token waited for ----

const paths = require(path.join(LIB, 'engine', 'paths'));
const { HOST } = require('./engine-world');
const ADDED = `engine: ${SLUG} was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.`;

// The hub's token file for the repository `engine once` is typed in (its origin host is github.com).
function writeHubToken(w) {
  const file = paths.tokenFile(w.dir, 'github.com', SLUG);
  const body = { v: 1, host: 'github.com', repo: SLUG, login: 'example-app[bot]', token: 'example-hub-token-not-real-0001', expiresAt: new Date(w.now + 60 * 60 * 1000).toISOString(), permissions: { actions: 'read', checks: 'read', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write' } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
  fs.chmodSync(file, 0o600); // root-safe: sets the token file's mode past the umask, not a denial simulation
}

test('engine once prints the added line once, also when it hands the item to a running engine', async (t) => {
  const w = world(t);
  w.alivePids.add(7777);
  assert.strictEqual(lock.acquire({ dir: w.dir, pid: 7777, bootId: 'boot-A', alive: () => true, now: () => new Date(w.now) }).held, true);
  const first = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], first.deps), 0);
  assert.strictEqual(first.out.length, 2, text(first.out));
  assert.strictEqual(first.out[0], `${ADDED}\n`);
  assert.ok(first.out[1].startsWith('handed to the running engine'), first.out[1]);
  const second = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], second.deps), 0);
  assert.ok(second.out.every((l) => l !== `${ADDED}\n`), 'listed already: not said again');
  assert.deepStrictEqual(paths.readRepositories(w.dir), [SLUG]);
});

test('engine once as the engine prints the added line before the engine\'s first line', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.strictEqual(out[0], `${ADDED}\n`);
  assert.strictEqual(out.filter((l) => l === `${ADDED}\n`).length, 1);
  assert.strictEqual(out[1], 'no engine is running on this machine: this terminal is the engine until it exits · not watched: no version exit\n');
});

test('engine once with the hub chosen and no token waits up to 90 s before taking the item, then writes the item\'s credential wait', async (t) => {
  const w = world(t, { hub: true });
  fs.rmSync(paths.tokenFile(w.dir, HOST, SLUG)); // the client's own host has none either
  const c = cli(w, { sleep: async (ms) => { w.now += ms; c.state.slept.push(ms); } });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 1, text(c.out));
  const polls = c.state.slept.length;
  assert.ok(polls >= 89 && polls <= 91, `90 s of one-second polls, got ${polls}`);
  assert.strictEqual(c.out[0], `${ADDED}\n`);
  assert.ok(c.out[1].startsWith(`engine: waiting for a GitHub token for ${SLUG}`), c.out[1]);
  const waits = w.events().filter((e) => e.kind === 'waiting');
  assert.strictEqual(waits.length, 1, JSON.stringify(w.events()));
  assert.deepStrictEqual([waits[0].reason, waits[0].cause, waits[0].agent], ['setup', 'credential', 'silent']);
  assert.strictEqual(w.launches.length, 0);
  assert.ok(!w.calls.some((x) => x.file === '/usr/bin/security'), 'the keychain is never read under the hub');
});

test('engine once with the hub chosen goes on to the item when the token appears within the wait', async (t) => {
  const w = world(t, { hub: true });
  let slept = 0;
  const c = cli(w, { sleep: async (ms) => { w.now += ms; if (++slept === 4) writeHubToken(w); } });
  w.queue.push(edit());
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 0, text(c.out));
  assert.strictEqual(slept, 4, 'the wait ended on the fourth poll');
  assert.strictEqual(c.out[0], `${ADDED}\n`);
  assert.ok(c.out[1].startsWith(`engine: waiting for a GitHub token for ${SLUG}`), c.out[1]);
  assert.strictEqual(w.launches.length, 1);
  assert.ok(!w.events().some((e) => e.kind === 'waiting'), 'no credential wait');
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), 'the lock is released at the end');
});

test('AC15.1 (once): with github-tokens/ and github-identity.json present, engine once reports neither as damaged or unknown', async (t) => {
  const w = world(t, { hub: true });
  writeHubToken(w);
  assert.ok(fs.existsSync(paths.identityFile(w.dir)) && fs.existsSync(paths.tokensDir(w.dir)));
  w.queue.push(edit());
  const { deps, out } = cli(w);
  assert.strictEqual(await engine.run(['once', '#7'], deps), 0, text(out));
  assert.ok(!/github-tokens|github-identity|damaged|unknown/i.test(text(out)), text(out));
});
