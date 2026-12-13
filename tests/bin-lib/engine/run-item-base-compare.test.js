'use strict';
// The base comparison after a failed Test, and the printed red-base waits (#6572). The engine-world helper holds the fakes; run-item-harness.js the shared shorthands.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { pathScrubber, makeState, waitFor } = require(path.join(LIB, 'engine', 'item-state'));
const baseTest = require(path.join(LIB, 'engine', 'base-test'));
const baseState = require(path.join(LIB, 'engine', 'base-state'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const files = require(path.join(LIB, 'engine', 'files'));
const events = require(path.join(LIB, 'engine', 'events'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const { cut } = require('./cut-text');
const { world, SLUG } = require('./engine-world');
const { go, edit, seq, kinds, secondEngine, failedOut, waitingEvents, trunkCommit } = require('./run-item-harness');

const CARD_FILE = '.claude-tweaks/project-card.yml';

// The repository's state, the way the Test step starts it (#7000): bases.json holds the failing entry, and the item's own wait only says it waits.
const WAITS_FOR = (w) => `waits for the failing base of ${SLUG}: see engine status`;
const basesOf = (w) => JSON.parse(readText(path.join(w.dir, 'bases.json'))).repos[SLUG];
const noBasesFailing = (w) => !fs.existsSync(path.join(w.dir, 'bases.json')) || !basesOf(w) || basesOf(w).failing === null;
const noRemoveLine = (w) => assert.ok(!w.lines.some((l) => l.includes('remove that entry')) && !waitingEvents(w).some((e) => e.text.includes('remove that entry')), w.lines.join(' | '));
// the card with an install command, which fails on a base (a detached working copy) and passes on a branch
const withInstall = (w) => {
  const f = w.files.get(CARD_FILE);
  f.text = f.text.replace(/^(\s*)affected: npm test.*$/m, '$1affected: npm test\n$1install: npm ci');
  const detached = (workingCopy) => !fs.readFileSync(path.join(workingCopy, '.git', 'HEAD'), 'utf8').startsWith('ref:');
  return { runInstallCommand: async ({ workingCopy }) => (detached(workingCopy) ? { outcome: 'failed', code: 1, output: 'boom' } : { outcome: 'passed' }) };
};

test('AC1: a red base counts no trip', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n✖ y\n'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(!kinds(w).includes('sent-back'), seq(w).join('\n'));
  const cp = w.cp();
  assert.deepStrictEqual([cp.roundTrips, cp.visit, cp.last.station, cp.last.step], [0, 1, 'build', 'commit']);
  assert.deepStrictEqual(cp.baseRed, { base: cp.base, command: 'npm test' });
  assert.strictEqual(cp.engine, null);
  const waits = waitingEvents(w).filter((e) => e.station === 'test' && e.step === 'affected');
  assert.strictEqual(waits.length, 1);
  assert.strictEqual(waits[0].text, WAITS_FOR(w));
  assert.strictEqual(r.text, WAITS_FOR(w));
  assert.strictEqual(w.baseRuns.length, 1);
  assert.ok(fs.existsSync(path.join(w.itemDir, 'base-test.out')));
  const failing = basesOf(w).failing;
  assert.deepStrictEqual([failing.base, failing.failure, failing.tests, failing.changed], [cp.base, 'tests', ['not ok 1 - x', '✖ y'], 'cannot-tell']);
  noRemoveLine(w);
  // putting the copy back after a routine base run is not a recovery, and is not said as one
  assert.ok(!w.lines.some((l) => l.includes('the working copy was')), w.lines.join(' | '));
});

test('a red base\'s failing line over 160 characters only before the scrub keeps its file name in the repository state', async (t) => {
  const w = world(t);
  const long = 'p'.repeat(120);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - reads ' + path.join(w.dir, long, 'x.js') + '\n'));
  await go(w);
  assert.deepStrictEqual(basesOf(w).failing.tests, ['not ok 1 - reads ' + path.join('<engine folder>', long, 'x.js')]);
});

test('the red-base state with this repo\'s real baseline command keeps the command in baseRed and every failing line in bases.json', async (t) => {
  const w = world(t);
  const realCommand = 'npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt';
  assert.ok(readText(path.join(__dirname, '..', '..', '..', '.claude-tweaks', 'project-card.yml')).includes(`baseline: ${realCommand}`), 'the literal is the repo card\'s own');
  const f = w.files.get(CARD_FILE);
  f.text = f.text.replace(/^(\s*)affected: npm test.*$/m, `$1affected: npm test\n$1baseline: ${realCommand}`);
  const lines = [
    'not ok 3 - a base run fails the same way here as it did on the item, in a long named test of its own',
    '✖ the second failing test has a long name too, so a long command never leaves it room (12ms)',
    'not ok 9 - a third failing line, as long as the others, of the same suite',
  ];
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut(`ok 2\n${lines.join('\n')}\nnot ok 10 - a fourth\n`));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason, r.text], ['waiting', 'setup', WAITS_FOR(w)]);
  assert.strictEqual(w.cp().baseRed.command, realCommand);
  assert.deepStrictEqual(basesOf(w).failing.tests, [...lines, 'not ok 10 - a fourth']);
  noRemoveLine(w);
});

test('a cached red starts the state with every failing line from a fresh run in the repository copy', async (t) => {
  const w = world(t);
  const five = ['a', 'b', 'c', 'd', 'e'].map((k) => `not ok ${k} - ${k}`);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok a - a\n'));
  await go(w);
  fs.rmSync(path.join(w.dir, 'bases.json')); // the cache keeps the verdict, the state is gone
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut(`${five.join('\n')}\n`));
  const again = await go(w);
  assert.strictEqual(w.baseRuns.length, 2, 'the cached red ran the base fresh in the repository copy');
  assert.ok(w.baseRuns[1].workingCopy.startsWith(path.join(w.dir, 'bases')), w.baseRuns[1].workingCopy);
  assert.deepStrictEqual(basesOf(w).failing.tests, five);
  assert.deepStrictEqual([again.end, again.text], ['waiting', WAITS_FOR(w)]);
});

test('a cached red whose fresh run passes takes the trip and records lastPass', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'), edit('v2'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok a - a\n'));
  await go(w);
  const base = w.cp().base;
  baseState.clearFailing(w.dir, SLUG); // the state the first Test started holds the item back: a base passing here releases it
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  await go(w); // the cached red; the fresh run (an empty queue) passes: the failure is the item's
  assert.strictEqual(w.baseRuns.length, 2);
  assert.ok(seq(w).includes('sent-back:test.affected#1:tests-failed'), seq(w).join('\n'));
  assert.ok(!w.cp().baseRed, JSON.stringify(w.cp().baseRed));
  assert.strictEqual(basesOf(w).lastPass.base, base);
  // the cache now holds the passed verdict, so the next item at this base pays no second run
  const { entries } = JSON.parse(readText(baseTest.cacheFile(w.dir)));
  assert.deepStrictEqual(entries.filter((e) => e.base === base).map((e) => e.outcome), ['passed']);
});

test('a cached red whose fresh run cannot be run keeps the unrunnable detail as the item\'s wait and starts no state', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok a - a\n'));
  await go(w);
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } });
  fs.rmSync(path.join(w.dir, 'bases.json'), { force: true }); // the first go's state is gone: none exists for a base that cannot be run
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(r.text.includes('sandbox-exec exit 71') && r.text !== WAITS_FOR(w), r.text);
  assert.ok(!waitingEvents(w).filter((e) => e.item === 7).pop().text.includes('failing base'), JSON.stringify(waitingEvents(w)));
  assert.ok(w.lines.some((l) => l.includes('waiting (setup)') && l.includes('sandbox-exec exit 71')), w.lines.join(' | '));
  assert.ok(noBasesFailing(w));
  assert.ok(w.cp().baseRed);
  noRemoveLine(w);
});

test('AC1.2: an item whose tests fail on a failing base with a passing lastPass rerun: roundTrips unchanged, no sent-back event, bases.json failing main', async (t) => {
  const w = world(t);
  const last = w.remoteBranch('trunk');
  trunkCommit(w);
  baseState.recordPass(w.dir, SLUG, { base: last, endedAt: Date.parse('2026-11-29T10:00:00.000Z'), command: 'npm test', install: null, machine: { git: '2.0.0', system: '1.0', node: '1.0.0' } });
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n')); // the item's comparison; the rerun at lastPass (an empty queue) passes
  await go(w);
  assert.strictEqual(w.cp().roundTrips, 0);
  assert.ok(!kinds(w).includes('sent-back'), seq(w).join('\n'));
  const failing = basesOf(w).failing;
  assert.deepStrictEqual([failing.changed, failing.lastPassed, failing.failure, failing.tests], ['main', last, 'tests', ['not ok 1 - x']]);
});

test('AC2.3: the same with a failing rerun is machine; with no lastPass cannot-tell', async (t) => {
  const w = world(t);
  const last = w.remoteBranch('trunk');
  trunkCommit(w);
  baseState.recordPass(w.dir, SLUG, { base: last, endedAt: Date.parse('2026-11-29T10:00:00.000Z'), command: 'npm test', install: null, machine: { git: '2.0.0', system: '1.0', node: '1.0.0' } });
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'), failedOut('not ok 1 - x\n'));
  await go(w);
  assert.strictEqual(basesOf(w).failing.changed, 'machine');
  const none = world(t);
  none.queue.push(edit('v1'));
  none.testQueue.push(failedOut('not ok 1 - x\n'));
  none.baseQueue.push(failedOut('not ok 1 - x\n'));
  await go(none);
  assert.strictEqual(basesOf(none).failing.changed, 'cannot-tell');
});

test('AC3.2: a base whose install fails starts the state with failure install', async (t) => {
  const w = world(t);
  const deps = withInstall(w);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  const r = await go(w, { deps });
  assert.deepStrictEqual([r.end, r.reason, r.text], ['waiting', 'setup', WAITS_FOR(w)]);
  const failing = basesOf(w).failing;
  assert.deepStrictEqual([failing.failure, failing.tests], ['install', []]);
  assert.deepStrictEqual(w.cp().baseRed, { base: w.cp().base, command: 'npm test' });
  assert.strictEqual(w.cp().roundTrips, 0);
});

test('a base whose install fails keeps the install\'s last 20 lines in the state, scrubbed (#7001)', async (t) => {
  const w = world(t);
  const deps = withInstall(w);
  const output = [...Array.from({ length: 24 }, (_, n) => 'install line ' + (n + 1)), 'install line 25 at ' + path.join(w.dir, 'npm.log')].join('\n');
  const plain = deps.runInstallCommand;
  deps.runInstallCommand = async (o) => { const r = await plain(o); return r.outcome === 'failed' ? { ...r, output } : r; };
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  await go(w, { deps });
  assert.deepStrictEqual(basesOf(w).failing.installTail, [...Array.from({ length: 19 }, (_, n) => 'install line ' + (n + 6)), 'install line 25 at ' + path.join('<engine folder>', 'npm.log')]);
});

test('a green base run records lastPass with the card\'s command and install and this machine\'s facts', async (t) => {
  const w = world(t);
  const deps = withInstall(w);
  w.queue.push(edit('v1'), edit('v2'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  deps.runInstallCommand = async () => ({ outcome: 'passed' });
  await go(w, { deps });
  const pass = basesOf(w).lastPass;
  assert.deepStrictEqual([pass.base, pass.command, pass.install, pass.at], [w.cp().base, 'npm test', 'npm ci', new Date(w.now).toISOString()]);
  assert.deepStrictEqual(Object.keys(pass.machine).sort(), ['git', 'node', 'system']);
  assert.ok(noBasesFailing(w));
});

test('a green base read from the cache records no pass', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'), edit('v2'), edit('v3'));
  w.testQueue.push(failedOut('not ok 1\n'), failedOut('not ok 1\n'));
  await go(w);
  const first = basesOf(w).lastPass.at;
  w.now += 3600000;
  await go(w);
  assert.strictEqual(w.baseRuns.length, 1);
  assert.strictEqual(basesOf(w).lastPass.at, first);
});

test('a stop asked at the Test step with no red base starts no test command and ends through interruptedEnd', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  const ctl = new AbortController();
  const r = await go(w, { signal: ctl.signal, deps: { beforeStep: (s, cp) => { if (checkpoint.phaseOf(cp) === 'test') ctl.abort('engine-restart'); return null; } } });
  assert.deepStrictEqual([r.end, r.reason], ['interrupted', 'engine-restart']);
  assert.strictEqual(w.testRuns.length, 0);
  assert.strictEqual(w.baseRuns.length, 0);
  // interruptedEnd writes no event and puts no engine on the checkpoint; the move after a started run would do both
  assert.ok(!kinds(w).includes('interrupted'), seq(w).join('\n'));
  assert.strictEqual(w.cp().engine, null, JSON.stringify(w.cp().engine));
});

test('AC2: a green base trips back as today', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'), edit('v2'));
  w.testQueue.push(failedOut('FAILING OUTPUT LINE\n'));
  await go(w);
  assert.strictEqual(w.baseRuns.length, 1);
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('sent-back')), ['sent-back:test.affected#1:tests-failed']);
  assert.strictEqual(w.cp().roundTrips, 1);
  assert.strictEqual(w.cp().baseRed, undefined);
  assert.strictEqual(JSON.parse(readText(path.join(w.itemDir, 'material.json')))['failing-output'], 'FAILING OUTPUT LINE\n');
});

test('AC3: the base runs tests.baseline when the card has it, else tests.affected', async (t) => {
  for (const baseline of [true, false]) {
    const w = world(t);
    if (baseline) {
      const f = w.files.get(CARD_FILE);
      f.text = f.text.replace(/^(\s*)affected: npm test.*$/m, '$1affected: npm test\n$1baseline: npm run base');
      assert.ok(f.text.includes('baseline: npm run base'));
    }
    w.queue.push(edit('v1'), edit('v2'));
    w.testQueue.push(failedOut('not ok 1\n'));
    await go(w);
    assert.strictEqual(w.baseRuns[0].command, baseline ? 'npm run base' : 'npm test');
    assert.strictEqual(w.testRuns[0].command, 'npm test');
  }
});

test('AC4: the working copy is back at the item\'s commit after a green, a red, a throwing and a setup-fault base run', async (t) => {
  const cases = {
    green: () => {},
    red: (w) => w.baseQueue.push(failedOut('not ok 1\n')),
    'setup fault': (w) => w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } }),
    throwing: (w) => {
      const real = w.exec;
      w.exec = (file, args, o) => (file === 'git' && args.includes('--detach') ? { code: 128, signal: null, stdout: '', stderr: 'fatal: boom', error: 'exited with 128' } : real(file, args, o));
    },
  };
  for (const [name, arrange] of Object.entries(cases)) {
    const w = world(t);
    w.queue.push(edit('v1'), edit('v2'));
    w.testQueue.push(failedOut('not ok 1\n'));
    arrange(w);
    const r = await go(w);
    const cp = w.cp();
    assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), cp.commit, name);
    assert.strictEqual(w.sh(w.workDir, 'symbolic-ref', 'HEAD'), `refs/heads/${cp.branch}`, name);
    assert.strictEqual(w.sh(w.workDir, 'write-tree'), w.sh(w.workDir, 'rev-parse', `${cp.commit}^{tree}`), name);
    if (name === 'throwing') {
      assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
      assert.strictEqual(cp.roundTrips, 0);
      assert.strictEqual(w.baseRuns.length, 0);
    }
    if (name === 'setup fault') assert.deepStrictEqual([r.end, r.reason, cp.roundTrips], ['waiting', 'setup', 0]);
  }
});

test('AC5: a second failure on the same base runs the base fresh once more, and the state keeps its first entry', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push(failedOut('not ok 1\n'), failedOut('not ok 1\n'));
  await go(w);
  baseState.clearFailing(w.dir, SLUG);
  w.testQueue.push(failedOut('not ok 1\n'));
  const again = await go(w);
  // the cached verdict holds three lines at most: the repository's base is run fresh, once more, and the state keeps its first entry
  assert.strictEqual(w.baseRuns.length, 2);
  assert.deepStrictEqual([again.end, again.reason, again.text], ['waiting', 'setup', WAITS_FOR(w)]);
  assert.ok(!kinds(w).includes('sent-back'), seq(w).join('\n'));
  assert.strictEqual(w.cp().roundTrips, 0);
  assert.strictEqual(waitingEvents(w).filter((e) => e.item === 7).length, 1, 'the same wait writes nothing');
  assert.deepStrictEqual(basesOf(w).failing.tests, ['not ok 1']);
  noRemoveLine(w);
});

test('a base run that is a setup fault waits on setup and counts no trip', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(waitingEvents(w).some((e) => e.text.includes('sandbox-exec exit 71')), JSON.stringify(waitingEvents(w)));
  assert.ok(!kinds(w).includes('sent-back'));
  assert.deepStrictEqual([w.cp().roundTrips, w.cp().engine, w.cp().baseRed], [0, null, undefined]);
});

test('a throw out of the fresh base run of a cached red clears engine, so the next process counts no restart', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  let boom = false;
  const ctx = { now: () => { if (boom) { boom = false; throw new Error('clock broke'); } return new Date(w.now); } };
  await go(w, { ctx });
  baseState.clearFailing(w.dir, SLUG);
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({ act: () => { boom = true; }, ...failedOut('not ok 1 - x\n') }); // the clock throws once, after the fresh run, inside runBaseAt
  const r = await go(w, { ctx });
  assert.ok(!boom, 'the throw came');
  assert.ok(r.text.includes('clock broke'), JSON.stringify(r));
  assert.strictEqual(w.cp().engine, null, JSON.stringify(w.cp().engine));
  secondEngine(w);
  await go(w, { ctx });
  assert.ok(!seq(w).some((e) => e.startsWith('interrupted:test.affected')), seq(w).join('\n'));
});

test('a green base whose bases.json says it does not parse through a printer that throws: the item takes the trip and leaves no engine behind', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'), edit('v2'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  fs.writeFileSync(path.join(w.dir, 'bases.json'), 'not json'); // the read says so through the printer, which throws
  let tried = 0;
  const print = (l) => { if (l.includes('does not parse')) { tried++; throw new Error('print broke'); } w.lines.push(l); };
  await go(w, { deps: { print } });
  // the notice is said once, where the repository's state is first read (the step's gate): its throw blocks nothing, is said, and the pass is not recorded
  assert.strictEqual(tried, 1, 'the printer was tried with the notice');
  assert.strictEqual(readText(path.join(w.dir, 'bases.json')), 'not json', 'the unreadable state was left alone: no pass recorded');
  assert.ok(w.lines.some((l) => l.includes('could not be read') && l.includes('print broke')), w.lines.join(' | '));
  assert.ok(seq(w).includes('sent-back:test.affected#1:tests-failed'), seq(w).join('\n'));
  assert.strictEqual(w.cp().engine, null);
  secondEngine(w);
  await go(w);
  assert.ok(!seq(w).some((e) => e.startsWith('interrupted:test.affected')), seq(w).join('\n'));
});

test('AC14.2: a setup verdict whose faultStep is test keeps the per-item wait and bases.json has no failing entry', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(r.text.includes('sandbox-exec exit 71') && r.text !== WAITS_FOR(w), r.text);
  assert.ok(noBasesFailing(w));
  assert.ok(!waitingEvents(w).some((e) => e.cause === 'base-failed'), JSON.stringify(waitingEvents(w)));
});

test('a throw out of enterFailing clears engine, so the next process counts no restart', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  // the state's block is printed from inside enterFailing, after the engine was cleared
  const print = (l) => { if (l.includes('fails 1 test')) throw new Error('print broke'); w.lines.push(l); };
  const r = await go(w, { deps: { print } });
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'error'], JSON.stringify(r));
  assert.ok(r.text.includes('print broke'), r.text);
  assert.strictEqual(w.cp().engine, null, JSON.stringify(w.cp().engine));
  secondEngine(w);
  await go(w);
  assert.ok(!seq(w).some((e) => e.startsWith('interrupted:test.affected')), seq(w).join('\n'));
});

// The comparison itself, called right after a passed Test: nothing after it (a trip's Build) has put the copy back yet.
async function compareAfterPass(t, arrange) {
  const w = world(t);
  w.queue.push(edit('v1'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  const cp = w.cp();
  arrange(w);
  const s = makeState({ ctx: w.ctx(), deps: w.deps(), signal: undefined });
  const tree = workspace.headTree({ exec: w.exec, github: w.github, workDir: w.workDir });
  const admitted = checkpoint.readAdmit(s.itemDir);
  const testCtx = { exec: s.exec, github: s.github, workDir: s.workDir, dir: s.dir, itemDir: s.itemDir, outDir: s.outDir, proc: s.proc, projectCard: admitted.projectCard };
  const run = () => baseTest.compareWithBase(s, cp, { tree, command: 'npm test', version: 'v', testCtx, runTestCommand: w.testRunner });
  return { w, cp, tree, run };
}
const assertBack = (w, cp, name) => {
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), cp.commit, name);
  assert.strictEqual(w.sh(w.workDir, 'symbolic-ref', 'HEAD'), `refs/heads/${cp.branch}`, name);
  assert.strictEqual(w.sh(w.workDir, 'write-tree'), w.sh(w.workDir, 'rev-parse', `${cp.commit}^{tree}`), name);
};

test('AC4 (direct): the copy is on the item\'s branch, commit and tree right after the comparison, after every kind of base run', async (t) => {
  const cases = {
    green: () => {},
    red: (w) => w.baseQueue.push(failedOut('not ok 1\n')),
    'setup fault': (w) => w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'x' } }),
    interrupted: (w) => w.baseQueue.push({ result: { outcome: 'interrupted', reason: 'silence' } }),
  };
  for (const [name, arrange] of Object.entries(cases)) {
    const { w, cp, run } = await compareAfterPass(t, arrange);
    const c = await run();
    assert.strictEqual(c.ran, true, name);
    assert.strictEqual(w.baseRuns.length, 1, name);
    assertBack(w, cp, name);
    assert.ok(!w.lines.some((l) => l.includes('the working copy was')), `${name}: ${w.lines.join(' | ')}`);
  }
  const { w, cp, run } = await compareAfterPass(t, (x) => {
    const real = x.exec;
    x.exec = (file, args, o) => (file === 'git' && args.includes('--detach') ? { code: 128, signal: null, stdout: '', stderr: 'fatal: boom', error: 'exited with 128' } : real(file, args, o));
  });
  await assert.rejects(run(), /boom/);
  assertBack(w, cp, 'throwing');
});

test('a failed restore after a failed base run is said and never replaces the error that stopped the run', async (t) => {
  const { w, run } = await compareAfterPass(t, (x) => {
    const real = x.exec;
    x.exec = (file, args, o) => {
      if (file === 'git' && args.includes('--detach')) return { code: 128, signal: null, stdout: '', stderr: 'fatal: boom', error: 'exited with 128' };
      if (file === 'git' && args.includes('read-tree')) return { code: 128, signal: null, stdout: '', stderr: 'fatal: restore broke', error: 'exited with 128' };
      return real(file, args, o);
    };
  });
  await assert.rejects(run(), (err) => /boom/.test(err.message) && !/restore broke/.test(err.message));
  assert.ok(w.lines.some((l) => l.includes('could not be put back') && l.includes('restore broke')), w.lines.join(' | '));
});

test('the base run is interrupted: its silence is counted like the item run\'s, no trip, nothing recorded', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  const quiet = { result: { outcome: 'interrupted', reason: 'silence' } };
  w.testQueue.push(failedOut('not ok 1\n'), failedOut('not ok 1\n'));
  w.baseQueue.push(quiet, quiet);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'silences']);
  assert.strictEqual(w.baseRuns.length, 2, 'an interrupted base run is not recorded, so the second failure runs the base again');
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('interrupted')), ['interrupted:test.affected#1:silence', 'interrupted:test.affected#1:silence']);
  assert.ok(!kinds(w).includes('sent-back') && !kinds(w).includes('waiting'), seq(w).join('\n'));
  assert.deepStrictEqual([w.cp().roundTrips, w.cp().baseRed], [0, undefined]);
});

test('a stop during the base run is the item\'s interrupted move, not a setup wait', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  const ctl = new AbortController();
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push({ act: () => ctl.abort('engine-restart'), result: { outcome: 'failed', reason: 'launch-error', detail: 'killed with the engine' } });
  const r = await go(w, { signal: ctl.signal });
  assert.deepStrictEqual([r.end, r.reason], ['interrupted', 'engine-restart']);
  assert.ok(seq(w).includes('interrupted:test.affected#1:engine-restart'), seq(w).join('\n'));
  assert.ok(!kinds(w).includes('waiting') && !kinds(w).includes('sent-back'), seq(w).join('\n'));
  assert.strictEqual(w.cp().engine, null);
  assert.strictEqual(w.cp().roundTrips, 0);
});

test('a base run that moves HEAD is the tree-moved fault the item run\'s is, and counts no trip', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push({ act: () => w.sh(w.workDir, 'commit', '--allow-empty', '-m', 'moved'), result: {} });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'tree-moved']);
  assert.ok(!kinds(w).includes('sent-back') && !kinds(w).includes('waiting'), seq(w).join('\n'));
  assert.strictEqual(w.cp().roundTrips, 0);
  assertBack(w, w.cp(), 'tree moved');
});

// An engine folder of any realistic length: the printed line's suffix holds that path twice, and the text must keep its room
// (the sentence and the first failing line) however long the path is (#6572 review).
test('a wait whose suffix names two long engine folder paths keeps the sentence and the first failing line, in the event and the line', async (t) => {
  const wide = world(t); // only for its process, clock and card
  for (const folder of [40, 120, 170, 230, 330]) {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-room-')));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    // short names, several of them: one component past 255 bytes is ENAMETOOLONG where the temporary prefix is short
    let remaining = Math.max(1, folder - base.length - 1);
    const parts = [];
    while (remaining > 0) {
      const n = Math.min(100, remaining);
      parts.push('e'.repeat(n));
      remaining -= n + 1; // the separator before the next part
    }
    const dir = path.join(base, ...parts);
    fs.mkdirSync(dir, { recursive: true });
    const lines = [];
    const s = makeState({ ctx: { ...wide.ctx(), dir }, deps: { print: (l) => lines.push(l) }, signal: undefined });
    const text = "the base abc1234 fails on this machine too, so the failure is the setup's, not the item's; no trip was counted";
    const suffix = ` · the base's output: ${baseTest.outFile(s.itemDir)} · its verdict is kept in ${baseTest.cacheFile(dir)}; the failing lines follow · failing: not ok 1 - first; ✖ second`;
    const r = waitFor(s, 'setup', text, { where: { station: 'test', step: 'affected' }, suffix });
    assert.ok(r.text.includes('abc1234') && r.text.includes('not ok 1 - first'), `${folder}: ${r.text}`);
    assert.ok(!r.text.includes(dir) && r.text.includes(path.join('<engine folder>', 'base-tests.json')), `${folder}: ${r.text}`);
    // the printed line keeps the sentence; its 300 cut takes the failing lines, which come after the paths
    assert.ok(lines[0].includes('abc1234'), `${folder}: ${lines[0]}`);
    assert.ok(lines[0].length <= 300, `${folder}: ${lines[0].length}`);
  }
});

test('a red-base wait after a silence ends the Test as a pass does: neither the silence nor a restart count stays', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push({ result: { outcome: 'interrupted', reason: 'silence' } }, failedOut('not ok 1\n'));
  w.baseQueue.push(failedOut('not ok 1\n'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(seq(w).includes('interrupted:test.affected#1:silence'), seq(w).join('\n'));
  const { restarts, baseRed } = w.cp();
  assert.ok(baseRed);
  assert.ok(!('silences' in restarts) && !('test.affected' in restarts), JSON.stringify(restarts));
});

test('a throw out of the base comparison clears engine, so the next process counts no restart', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  const real = w.exec;
  let thrown = false;
  w.exec = (file, args, o) => {
    if (!thrown && file === 'git' && args.includes('--detach')) { thrown = true; return { code: 128, signal: null, stdout: '', stderr: 'fatal: boom', error: 'exited with 128' }; }
    return real(file, args, o);
  };
  const r = await go(w);
  assert.ok(thrown);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('boom'), r.text); // the comparison's own error, not the clear's
  assert.strictEqual(w.cp().engine, null, JSON.stringify(w.cp().engine));
  secondEngine(w);
  await go(w);
  assert.ok(!seq(w).some((e) => e.startsWith('interrupted:test.affected')), seq(w).join('\n'));
});

test('a cached passed verdict starts no base run and trips the item back for its own failure', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'), edit('v2'), edit('v3'));
  w.testQueue.push(failedOut('not ok 1\n'), failedOut('not ok 1\n')); // the base queue is empty: the base passes, once
  await go(w);
  assert.strictEqual(w.baseRuns.length, 1, 'the second failure read the base\'s verdict from the cache');
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('sent-back')), ['sent-back:test.affected#1:tests-failed', 'sent-back:test.affected#1:tests-failed']);
  const { entries } = JSON.parse(readText(baseTest.cacheFile(w.dir)));
  assert.deepStrictEqual(entries.map((e) => [e.base, e.outcome]), [[w.cp().base, 'passed']]);
});

test('a base run whose runner throws after the copy was detached puts the copy back and answers that error', async (t) => {
  const { w, cp, run } = await compareAfterPass(t, (x) => x.baseQueue.push({ act: () => { throw new Error('the runner blew up'); } }));
  const c = await run();
  assert.strictEqual(w.baseRuns.length, 1, 'the runner was reached, with the copy detached at the base');
  assert.strictEqual(c.verdict, 'setup');
  assert.ok(c.detail.includes('the runner blew up'), c.detail);
  assertBack(w, cp, 'runner threw');
});

test('a throw after the copy was detached, outside the runner, puts the copy back and the original error surfaces', async (t) => {
  let detached = false;
  let failed = false;
  const { w, cp, run } = await compareAfterPass(t, (x) => {
    const real = x.exec;
    x.exec = (file, args, o) => {
      if (detached && !failed && file === 'git' && args.includes('HEAD^{tree}')) { failed = true; return { code: 128, signal: null, stdout: '', stderr: 'fatal: tree read broke', error: 'exited with 128' }; }
      const out = real(file, args, o);
      if (file === 'git' && args.includes('--detach')) detached = true;
      return out;
    };
  });
  await assert.rejects(run(), /tree read broke/);
  assert.ok(failed, 'the throw came after the detach');
  assertBack(w, cp, 'threw after the detach');
});

test('compareWithBase carries faultStep on a setup verdict', async (t) => {
  const { run } = await compareAfterPass(t, (w) => w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'x' } }));
  const c = await run();
  assert.strictEqual(c.verdict, 'setup');
  assert.strictEqual(c.faultStep, 'test');
  assert.deepStrictEqual(c.all, []);
});

test('all holds every failing line past the first 3, scrubbed before the cut; lines stays the first 3', async (t) => {
  let dir;
  const out = () => `not ok 1 - a\n✖ b\nnot ok 3 - c\nnot ok 4 - d\nnot ok 5 - reads ${path.join(dir, 'secret'.repeat(20), 'x.js')}\n`;
  const { w, run } = await compareAfterPass(t, (x) => { dir = x.dir; x.baseQueue.push(failedOut(out())); });
  const c = await run();
  assert.strictEqual(c.verdict, 'red');
  assert.deepStrictEqual(c.lines, ['not ok 1 - a', '✖ b', 'not ok 3 - c']);
  assert.deepStrictEqual(c.all, ['not ok 1 - a', '✖ b', 'not ok 3 - c', 'not ok 4 - d', 'not ok 5 - reads ' + path.join('<engine folder>', 'secret'.repeat(20), 'x.js')]);
  // the raw line is longer than the 160 cut: only a scrub before the cut keeps the file name
  assert.ok(out().split('\n')[4].length > 160 && c.all[4].endsWith('x.js'));
  assert.ok(!c.all.join('\n').includes(w.dir));
});

test('endedAt is the clock after the run; a cached verdict has endedAt null and all equal to its lines', async (t) => {
  const { w, run } = await compareAfterPass(t, (x) => x.baseQueue.push({ ...failedOut('not ok 1\nnot ok 2\nnot ok 3\nnot ok 4\n'), act: () => x.tick(5000) }));
  const before = w.now;
  const c = await run();
  assert.strictEqual(c.endedAt, before + 5000);
  assert.strictEqual(c.all.length, 4);
  const again = await run();
  assert.strictEqual(again.cached, true);
  assert.strictEqual(again.endedAt, null);
  assert.deepStrictEqual(again.all, again.lines);
  assert.strictEqual(again.lines.length, 3, 'the cache keeps the first 3');
});

test('a failing base whose bases.json may not be written: the item\'s wait says so, not "see engine status"', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  fs.writeFileSync(path.join(w.dir, 'bases.json'), '{not json');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(r.text.includes('bases.json may not be written') && r.text !== WAITS_FOR(w), r.text);
  assert.strictEqual(fs.readFileSync(path.join(w.dir, 'bases.json'), 'utf8'), '{not json');
});
