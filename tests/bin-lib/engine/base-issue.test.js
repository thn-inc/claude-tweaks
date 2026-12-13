'use strict';

const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');

const engine = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const issue = require(path.join(engine, 'base-issue'));
const { markerLine } = require(path.join(engine, 'base-failed-marker'));
const { pathScrubber } = require(path.join(engine, 'item-state'));
const { shapeGate } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'issues', 'materialize-format'));

const BASE = 'a0f99e6c1b2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f';
const LAST = 'f3c2d10aa1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
const FIRST = 'not ok 1 - tests/bin-lib/run-liveness.test.js › a live pid reads as live        ps: operation not permitted';
const tests = (n) => [FIRST, ...Array.from({ length: n - 1 }, (_, i) => 'not ok ' + (i + 2) + ' - tests/bin-lib/ps-tree.test.js › case ' + i)];
const pulls = { numbers: [6930, 6933, 6941, 6944], more: 0, count: 4 };
const THEN = { at: '2026-12-14T08:00:00.000Z', git: '2.47.1', system: '27.2', node: '22.1.0' };
const NOW = { git: '2.48.0', system: '27.3', node: '22.1.0' };

function entry(form, extra = {}) {
  return {
    base: BASE, changed: form, failure: 'tests', tests: tests(11), installTail: [],
    lastPassed: form === 'cannot-tell' ? null : LAST, machineThen: form === 'machine' ? THEN : null, machineNow: NOW,
    ...extra,
  };
}
const body = (failing, extra = {}) => issue.issueBody(failing, { repoName: 'claude-tweaks', number: 6990, held: 7, pulls, ...extra });
const inOrder = (text, lines) => {
  let at = -1;
  for (const line of lines) {
    const next = text.indexOf(line, at + 1);
    assert.ok(next > at, 'in order: ' + line);
    at = next;
  }
};

test('the main body carries walk 4b\'s lines in order', () => {
  const failing = entry('main');
  assert.equal(issue.issueTitle(failing), 'Main fails in the engine: 11 tests under the test sandbox');
  const text = body(failing);
  inOrder(text, [
    'Main changed. What you can do: add ' + String.fromCharCode(96) + 'ready' + String.fromCharCode(96) + ' and the grant. The session lane\'s queue then takes this at its',
    'next pull, whatever its size. The engine does not build it and starts no session: a pull is yours to start,',
    'or your routine\'s. ' + String.fromCharCode(96) + '/claude-tweaks:dispatch #6990' + String.fromCharCode(96) + ' builds it at once, also in a session on an older release.',
    'Main at a0f99e6 fails 11 tests on the engine\'s machine that pass in the "engine sandbox" check. The last base',
    'that passed there, f3c2d10, still passes, so the cause is among the 4 pull requests merged between them:',
    '#6930, #6933, #6941, #6944.',
    'Failing, with the first line of each failure:',
    'tests/bin-lib/run-liveness.test.js › a live pid reads as live        ps: operation not permitted',
    '... 1 more',
    '- `tests/bin-lib/run-liveness.test.js`',
    '- `tests/bin-lib/ps-tree.test.js`',
    '7 items of this repository wait for this. No question was asked.',
    'Done when: these 11 tests pass on the engine\'s machine at main. A session cannot run that machine: it works',
    'from the failures above.',
  ]);
  assert.ok(!text.includes('The engine runs these tests'));
  assert.equal(text.split('\n').pop(), '<!-- engine-base-failed claude-tweaks a0f99e6 main -->');
});

test('a long failing list shows ten lines and counts the rest', () => {
  const text = body(entry('main', { tests: tests(25) }));
  assert.ok(text.includes('\n... 15 more\n```\n'));
  assert.equal(text.split('\n').filter((l) => /^not ok|^tests\//.test(l)).length, 10);
});

const FORMS = [
  ['main', 'tests'], ['machine', 'tests'], ['cannot-tell', 'tests'],
  ['main', 'install'], ['machine', 'install'], ['cannot-tell', 'install'],
];
const forForm = ([form, failure]) => entry(form, failure === 'install'
  ? { failure, tests: [], installTail: Array.from({ length: 30 }, (_, i) => 'install line ' + (i + 1)) } : {});

test('every form passes shapeGate, before and after the number', () => {
  for (const f of FORMS) {
    for (const number of [null, 6990]) {
      const text = body(forForm(f), { number });
      assert.deepStrictEqual(shapeGate(text), { ok: true, missing: [] }, f.join(' ') + ' ' + number);
      assert.ok(text.includes('/claude-tweaks:dispatch'));
      assert.ok(text.includes('### Key Files'));
      assert.ok(issue.issueTitle(forForm(f)).length > 0);
    }
  }
});

test('withNumber replaces the pending dispatch line once, and only it', () => {
  for (const f of FORMS) {
    const pending = body(forForm(f), { number: null });
    assert.ok(pending.includes(issue.DISPATCH_PENDING));
    assert.equal(issue.withNumber(pending, 6990), body(forForm(f), { number: 6990 }));
  }
  assert.equal(issue.withNumber('no line here', 5), 'no line here');
});

test('the machine and cannot-tell bodies', () => {
  const machine = body(entry('machine'));
  assert.ok(machine.includes('Main at a0f99e6 fails 11 tests on the engine\'s machine. The last base that passed there, f3c2d10, fails the same 11 now, so the machine changed.'));
  assert.ok(machine.includes('Differs from the last pass on 2026-12-14: git 2.47.1 → 2.48.0, the system 27.2 → 27.3'));
  assert.ok(machine.includes('Repair the machine (git went from 2.47.1 to 2.48.0, the system from 27.2 to 27.3). The engine tries the'));
  assert.ok(machine.includes('Done when: a base passes on the engine\'s machine, after the machine is repaired or after a change to these tests or to the refused-suites file has merged.'));
  assert.equal(machine.split('\n').pop(), '<!-- engine-base-failed claude-tweaks a0f99e6 machine -->');
  assert.equal(issue.issueTitle(entry('machine')), 'The engine\'s machine changed: 11 tests fail there at main and at the last base that passed');

  const other = body(entry('machine', { lastPassedRun: { same: false, tests: 9 } }));
  assert.ok(other.includes('The last base that passed there, f3c2d10, fails 9 now, so the machine changed.'));
  const same = body(entry('machine', { lastPassed: BASE }));
  assert.ok(same.includes('Main at a0f99e6 passed on the engine\'s machine on 2026-12-14 and fails now, so the machine changed.'));

  const tell = body(entry('cannot-tell'));
  assert.ok(tell.includes('No base has passed there yet, so the engine cannot tell whether main or the machine changed.'));
  assert.ok(tell.startsWith('No base has passed on the engine\'s machine yet, so the engine cannot tell whether main or the machine changed.\nWhat you can do, one of two:\n'));
  assert.equal(tell.split('\n').pop(), '<!-- engine-base-failed claude-tweaks a0f99e6 cannot-tell -->');
  assert.equal(issue.issueTitle(entry('cannot-tell')), 'Main fails on the engine\'s machine: 11 tests, and no base has passed there yet');

  const unrun = entry('cannot-tell', { lastPassed: LAST });
  assert.equal(issue.formOf(unrun), 'cannot-tell');
  assert.equal(issue.issueTitle(unrun), 'Main fails on the engine\'s machine: 11 tests, and the last base that passed there could not be run again');
  assert.ok(body(unrun).includes('The last base that passed there, f3c2d10, could not be run again, so the engine cannot tell whether main or the machine changed.'));
});

test('a verdict with no last pass reads as cannot-tell whatever it says', () => {
  assert.equal(issue.formOf(entry('machine', { lastPassed: null })), 'cannot-tell');
});

test('the install forms', () => {
  const main = forForm(['main', 'install']);
  assert.equal(issue.issueTitle(main), 'Main fails in the engine: the install step');
  const text = body(main);
  assert.equal(text.split('\n')[0], 'Main changed: the install step fails.');
  assert.ok(text.includes('fails its install step on the engine\'s machine'));
  assert.ok(text.includes('The install step\'s last lines:\n```\ninstall line 11\n'));
  assert.ok(text.endsWith('install line 30\n```\n\n### Key Files\n\n- none named by the failing output\n\n7 items of this repository wait for this. No question was asked.\n\n## Deliverables\n\n- [ ] Make the install step pass on the engine\'s machine at main\n\n## Acceptance Criteria\n\nDone when: the install step passes on the engine\'s machine at main. A session cannot run that machine: it works\nfrom the failures above.\n\n## Release Note\n\nNo user-visible change: the engine\'s test setup is repaired\n\n<!-- engine-base-failed claude-tweaks a0f99e6 main -->'));
  assert.ok(!text.includes('install line 10\n'));
  assert.equal(issue.listLines(main).length, 20);
  const machine = forForm(['machine', 'install']);
  assert.equal(issue.issueTitle(machine), 'The engine\'s machine changed: the install step fails there at main and at the last base that passed');
  assert.equal(body(machine).split('\n')[0], 'The machine changed, not main: the install step fails.');
  assert.equal(issue.issueTitle(forForm(['cannot-tell', 'install'])), 'Main fails on the engine\'s machine: the install step, and no base has passed there yet');
});

test('the pull request sentence falls back', () => {
  const fallback = 'that passed there, f3c2d10, still passes, so the cause is in a change merged between them.\n';
  assert.ok(body(entry('main'), { pulls: null }).includes(fallback));
  assert.ok(body(entry('main'), { pulls: { numbers: [], more: 0, count: 0 } }).includes(fallback));
  const many = Array.from({ length: 23 }, (_, i) => 7000 + i);
  const text = body(entry('main'), { pulls: { numbers: many, more: 0, count: 23 } });
  assert.ok(text.includes('among the 23 pull requests merged between them:\n#7000, #7001'));
  assert.ok(text.includes('#7019, and 3 more.\n'));
  assert.ok(!text.includes('#7020'));
  const cut = body(entry('main'), { pulls: { numbers: many.slice(0, 20), more: 5, count: 25 } });
  assert.ok(cut.includes('#7019, and 5 more.\n'));
});

test('one held item reads in the singular', () => {
  assert.ok(body(entry('main'), { held: 1 }).includes('\n1 item of this repository waits for this. No question was asked.\n'));
});

test('a 5,000-line set fits under the limit, keeps the sections and the marker last, and passes shapeGate', () => {
  const many = Array.from({ length: 5000 }, (_, i) => 'not ok ' + (i + 1) + ' - tests/bin-lib/generated-' + i + '.test.js › case with a longish name that goes on ' + 'x'.repeat(60));
  const text = body(entry('main', { tests: many }));
  assert.ok(text.length <= 65536, String(text.length));
  assert.deepStrictEqual(shapeGate(text), { ok: true, missing: [] });
  assert.equal(text.split('\n').pop(), '<!-- engine-base-failed claude-tweaks a0f99e6 main -->');
  assert.ok(text.includes('Main at a0f99e6 fails 5000 tests'));
  assert.ok(text.includes('\n- ... '));
  const wide = body(entry('main', { tests: ['not ok 1 - tests/a.test.js › ' + 'y'.repeat(200000)] }));
  assert.ok(wide.length <= 65536);
  assert.equal(wide.split('\n').pop(), '<!-- engine-base-failed claude-tweaks a0f99e6 main -->');
});

test('the body scrubs paths and redacts secrets, in the test lines and in an install form', () => {
  const home = os.homedir();
  const token = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  const scrub = pathScrubber(os.tmpdir());
  const failing = entry('main', { tests: ['not ok 1 - tests/a.test.js › reads ' + path.join(home, 'x', 'y') + ' with ' + token] });
  const text = body(failing, { scrub });
  assert.ok(!text.includes(home), 'no home directory');
  assert.ok(!text.includes(token), 'no token');
  assert.ok(text.includes('~'));
  const install = entry('main', { failure: 'install', tests: [], installTail: ['npm ERR! cwd ' + path.join(home, 'work') + ' token=' + token] });
  const installText = body(install, { scrub });
  assert.ok(!installText.includes(home), 'no home directory in the install tail');
  assert.ok(!installText.includes(token), 'no token in the install tail');
  assert.ok(installText.includes('~'));
  const note = issue.commentText('reopened', failing, { repoName: 'claude-tweaks', scrub });
  assert.ok(!note.includes(home) && !note.includes(token));
});

test('a failing line holding TODO, TBD and {braces} still passes shapeGate', () => {
  const lines = ['not ok 1 - tests/a.test.js › TODO fix {braces} TBD', 'not ok 2 - tests/b.test.js › <!-- ambiguity: x -->'];
  for (const f of FORMS) {
    const failing = f[1] === 'install'
      ? { ...forForm(f), installTail: ['TODO: {a} TBD', '<!-- ambiguity: y -->'] }
      : { ...forForm(f), tests: lines };
    const text = body(failing);
    assert.deepStrictEqual(shapeGate(text), { ok: true, missing: [] }, f.join(' '));
    assert.equal(text.split('\n').pop().startsWith('<!-- engine-base-failed'), true);
  }
});

test('a failing line holding a triple backtick does not break the fence', () => {
  const tick = String.fromCharCode(96);
  const fence3 = tick.repeat(3);
  for (const failing of [
    entry('main', { tests: ['not ok 1 - tests/a.test.js › ' + fence3 + ' TODO ' + fence3 + tick.repeat(4) + ' TBD'] }),
    entry('main', { failure: 'install', tests: [], installTail: [fence3 + ' TODO', tick.repeat(5) + ' TBD'] }),
  ]) {
    const text = body(failing);
    assert.deepStrictEqual(shapeGate(text), { ok: true, missing: [] });
    assert.equal(text.split('\n').pop(), '<!-- engine-base-failed claude-tweaks a0f99e6 main -->');
    const longest = Math.max(...(JSON.stringify(failing).match(/`+/g) || []).map((r) => r.length));
    assert.ok(text.includes('\n' + tick.repeat(longest + 1) + '\n'), 'a fence longer than the longest run');
  }
});

test('a failing line that names no test file gives the single none bullet', () => {
  const text = body(entry('main', { tests: ['not ok 1 - the test command failed and named no failing test'] }));
  assert.ok(text.includes('### Key Files\n\n- none named by the failing output\n\n'));
});

test('comments carry their first line and marker', () => {
  const failing = entry('main');
  const o = { repoName: 'claude-tweaks', held: 7 };
  const last = (text) => text.split('\n').pop();
  const changed = issue.commentText('changed', failing, o);
  assert.ok(changed.startsWith('The base a0f99e6 fails other tests now: 11 tests (main changed).\n```\ntests/bin-lib/run-liveness.test.js'));
  assert.equal(last(changed), issue.commentMarker('claude-tweaks', 'changed', failing));
  assert.ok(issue.commentText('changed', entry('machine'), o).includes('(the machine changed).'));
  assert.ok(issue.commentText('changed', entry('cannot-tell'), o).includes('(the engine cannot tell whether main or the machine changed).'));
  const install = forForm(['main', 'install']);
  assert.ok(issue.commentText('changed', install, o).startsWith('The base a0f99e6 fails other tests now: the install step (main changed).\n```\ninstall line 11'));
  assert.equal(issue.commentText('changed', failing, { ...o, sameSet: true }).split('\n')[0], 'The engine now reads this as: main changed.');
  assert.equal(issue.commentText('changed', entry('machine'), { ...o, sameSet: true }).split('\n')[0], 'The engine now reads this as: the machine changed.');
  assert.equal(issue.commentText('changed', entry('cannot-tell'), { ...o, sameSet: true }).split('\n')[0], 'The engine now reads this as: the engine cannot tell whether main or the machine changed.');

  const reopened = issue.commentText('reopened', failing, o);
  assert.ok(reopened.startsWith('The fix merged and main at a0f99e6 still fails the same 11 tests on the engine\'s machine. This issue is open again and ready is off.\n```\ntests/'));
  const claimed = issue.commentText('reopened', failing, { ...o, claimed: true });
  assert.ok(claimed.startsWith('The fix merged and main at a0f99e6 still fails the same 11 tests on the engine\'s machine. A session holds a claim on this issue, so the engine leaves its state to that session and you.\n```\ntests/'));
  assert.ok(!claimed.includes('open again'));

  const passed = issue.commentText('passed', failing, o);
  assert.equal(passed.split('\n')[0], 'Main at a0f99e6 passes on the engine\'s machine. The engine goes on with the 7 items of this repository.');
  assert.ok(!passed.includes('claim'));
  assert.equal(issue.commentText('passed', failing, { ...o, claimed: true }).split('\n')[1], 'A session holds a claim on this issue, so the engine leaves its state to that session and you.');
  const hand = issue.commentText('still-failing', failing, o);
  assert.equal(hand.split('\n')[0], 'Main at a0f99e6 still fails these tests on the engine\'s machine. This issue was closed by hand, so the engine leaves it closed.');
  for (const kind of ['changed', 'reopened', 'passed', 'still-failing']) {
    assert.equal(last(issue.commentText(kind, failing, o)), issue.commentMarker('claude-tweaks', kind, failing));
  }
  assert.throws(() => issue.commentText('closed', failing, o), TypeError);
});

test('the comment marker\'s key hash follows the set and the verdict', () => {
  const m = (failing, kind = 'changed') => issue.commentMarker('claude-tweaks', kind, failing);
  assert.match(m(entry('main')), /^<!-- engine-base-comment claude-tweaks changed [0-9a-f]{12} -->$/);
  assert.equal(m(entry('main')), m(entry('main', { base: 'b'.repeat(40) })), 'the base is not part of the key');
  assert.equal(m(entry('main')), m(entry('main', { tests: [...tests(11)].reverse() })), 'the order is not part of the key');
  assert.notEqual(m(entry('main')), m(entry('main', { tests: tests(12) })));
  assert.notEqual(m(entry('main')), m(entry('machine')));
  assert.notEqual(m(entry('main')), m(entry('main'), 'passed'));
});

test('the marker comes from markerLine', () => {
  for (const form of ['main', 'machine', 'cannot-tell']) {
    assert.equal(body(entry(form)).split('\n').pop(), markerLine('claude-tweaks', BASE, form));
  }
});
