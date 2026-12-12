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
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const files = require(path.join(LIB, 'engine', 'files'));
const events = require(path.join(LIB, 'engine', 'events'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const { cut } = require('./cut-text');
const { world } = require('./engine-world');
const { go, edit, seq, kinds, secondEngine, failedOut, waitingEvents } = require('./run-item-harness');

const CARD_FILE = '.claude-tweaks/project-card.yml';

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
  assert.strictEqual(cp.baseRed.base, cp.base);
  assert.strictEqual(cp.engine, null);
  const waits = waitingEvents(w).filter((e) => e.station === 'test' && e.step === 'affected');
  assert.strictEqual(waits.length, 1);
  assert.ok(waits[0].text.includes(cp.base.slice(0, 7)) && waits[0].text.includes('not ok 1 - x; ✖ y'), waits[0].text);
  assert.strictEqual(w.baseRuns.length, 1);
  // the base ran for this item: its output file and the cache are named, scrubbed in the event and real in the printed line (#6572 review)
  assert.ok(fs.existsSync(path.join(w.itemDir, 'base-test.out')));
  assert.ok(r.text.includes(path.join('<engine folder>', 'items', 'widgets-7', 'base-test.out')), r.text);
  assert.ok(r.text.includes(path.join('<engine folder>', 'base-tests.json')), r.text);
  assert.ok(!waits[0].text.includes(w.dir), waits[0].text);
  const printed = w.lines.find((l) => l.includes('waiting (setup)'));
  // the real path, not the label (s.say's own 300 cut can end inside a long temporary directory, so the start of it is what is checked)
  assert.ok(printed.includes(w.dir.slice(0, 30)) && !printed.includes('<engine folder>'), printed);
  // putting the copy back after a routine base run is not a recovery, and is not said as one
  assert.ok(!w.lines.some((l) => l.includes('the working copy was')), w.lines.join(' | '));
});

test('a red base\'s failing line over 160 characters only before the scrub keeps its file name in the event', async (t) => {
  const w = world(t);
  const long = 'p'.repeat(120);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - reads ' + path.join(w.dir, long, 'x.js') + '\n'));
  const r = await go(w);
  assert.ok(r.text.includes('not ok 1 - reads ' + path.join('<engine folder>', long, 'x.js')), r.text);
});

test('the red-base wait with this repo\'s real baseline command keeps the setup-not-item clause and all three failing lines in the event', async (t) => {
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
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  const wait = waitingEvents(w).find((e) => e.station === 'test' && e.step === 'affected');
  assert.ok(wait.text.includes(w.cp().base.slice(0, 7)), wait.text);
  assert.ok(wait.text.includes("so the failure is the setup's, not the item's; no trip was counted"), wait.text);
  for (const line of lines) assert.ok(wait.text.includes(line), `${line}\n${wait.text}`);
  assert.ok(!wait.text.includes('a fourth') && wait.text.includes('base-test.out'), wait.text);
  assert.strictEqual(w.cp().baseRed.command, realCommand);
  const printed = w.lines.find((l) => l.includes('waiting (setup)'));
  // the printed line's 300 cut takes the failing lines, which come last; the event above holds them all
  assert.ok(printed.includes("so the failure is the setup's, not the item's"), printed);
});

const threeLines = ['a', 'b', 'c'].map((k) => `not ok ${k} - ${k.repeat(150)}`.slice(0, 160));
// The printed line is the unscrubbed-folder text cut to 300 (s.say; the sandbox's temporary directory is long, so where the cut lands
// in the paths varies). The expected line is built in the order the product owes: the sentence, the paths, then the failing lines, so
// a failing-lines-first order cannot equal it whatever the folder length. When the head (the sentence and the paths) fits whole in
// the 300, each path is also checked to be present and to come before the first failing line.
function assertPathsBeforeFailing(w, sentence, pathsPart, shownPaths) {
  const failing = ` · failing: ${threeLines.join('; ')}`;
  const scrub = pathScrubber(w.dir, { engineFolder: false });
  const printed = w.lines.filter((l) => l.includes('waiting (setup)')).pop();
  assert.strictEqual(printed, cut(scrub(`#7 waiting (setup): ${sentence}${pathsPart}${failing}`), 300), printed);
  if (scrub(`#7 waiting (setup): ${sentence}${pathsPart}`).length + ' · failing:'.length <= 300) {
    const failingAt = printed.indexOf('failing:');
    assert.ok(failingAt !== -1, printed);
    for (const p of shownPaths) assert.ok(printed.indexOf(p) !== -1 && printed.indexOf(p) < failingAt, `${p} in ${printed}`);
  }
}
const redBaseSentence = (w) => `the base ${w.cp().baseRed.base.slice(0, 7)} fails on this machine too, so the failure is the setup's, not the item's; no trip was counted`;

test('a red-base wait with three 160-character failing lines prints the output file and cache paths before them (the 300 cut takes failing-line tails)', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut(`${threeLines.join('\n')}\n`));
  const r = await go(w);
  const out = path.join(w.itemDir, 'base-test.out');
  const cache = path.join(w.dir, 'base-tests.json');
  assertPathsBeforeFailing(w, redBaseSentence(w), ` · the base's output: ${out} · its verdict is kept in ${cache}; remove that entry to test the base again`, [out, cache]);
  const outShown = path.join('<engine folder>', 'items', 'widgets-7', 'base-test.out');
  const cacheShown = path.join('<engine folder>', 'base-tests.json');
  assert.ok(r.text.includes(outShown) && r.text.includes(cacheShown), r.text);
  assert.ok(r.text.indexOf(outShown) < r.text.indexOf('failing:') && r.text.indexOf(cacheShown) < r.text.indexOf('failing:'), r.text);
  for (const l of threeLines) assert.ok(r.text.includes(l), r.text);
});

test('a red-base wait read from the cache prints the cache path before the failing lines and names no output file', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut(`${threeLines.join('\n')}\n`));
  await go(w);
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  const again = await go(w); // the same repo, base, command and version: the verdict comes from the cache
  assert.strictEqual(w.baseRuns.length, 1, 'the second wait came from the cache');
  const cache = path.join(w.dir, 'base-tests.json');
  assertPathsBeforeFailing(w, redBaseSentence(w), ` · this verdict came from ${cache}; remove that entry to test the base again`, [cache]);
  const cacheShown = path.join('<engine folder>', 'base-tests.json');
  assert.ok(again.text.includes(cacheShown) && !again.text.includes('base-test.out'), again.text);
  assert.ok(again.text.indexOf(cacheShown) < again.text.indexOf('failing:'), again.text);
  for (const l of threeLines) assert.ok(again.text.includes(l), again.text);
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

test('AC5: a second failure on the same base starts no base run', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push(failedOut('not ok 1\n'));
  await go(w);
  w.testQueue.push(failedOut('not ok 1\n'));
  const again = await go(w);
  assert.strictEqual(w.baseRuns.length, 1);
  assert.deepStrictEqual([again.end, again.reason], ['waiting', 'setup']);
  assert.ok(!kinds(w).includes('sent-back'), seq(w).join('\n'));
  assert.strictEqual(w.cp().roundTrips, 0);
  // a verdict read from the cache names the cache, never an output file this run did not write
  assert.ok(again.text.includes(path.join('<engine folder>', 'base-tests.json')) && !again.text.includes('base-test.out'), again.text);
  assert.ok(!again.text.includes(w.dir), again.text);
  const line = w.lines.filter((l) => l.includes('waiting (setup)')).pop();
  assert.ok(line.includes(w.dir.slice(0, 30)) && !line.includes('<engine folder>') && !line.includes('base-test.out'), line);
  if (!line.endsWith('...')) assert.ok(line.includes(path.join(w.dir, 'base-tests.json')), line);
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
    const suffix = ` · the base's output: ${baseTest.outFile(s.itemDir)} · its verdict is kept in ${baseTest.cacheFile(dir)}; remove that entry to test the base again · failing: not ok 1 - first; ✖ second`;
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
  const out = 'not ok 1 - a\n✖ b\nnot ok 3 - c\nnot ok 4 - d\nnot ok 5 - e\n';
  const { run } = await compareAfterPass(t, (w) => w.baseQueue.push(failedOut(out)));
  const c = await run();
  assert.strictEqual(c.verdict, 'red');
  assert.deepStrictEqual(c.lines, ['not ok 1 - a', '✖ b', 'not ok 3 - c']);
  assert.deepStrictEqual(c.all, ['not ok 1 - a', '✖ b', 'not ok 3 - c', 'not ok 4 - d', 'not ok 5 - e']);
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
