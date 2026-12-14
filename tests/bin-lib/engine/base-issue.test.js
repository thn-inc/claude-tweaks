'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const engine = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const issue = require(path.join(engine, 'base-issue'));
const { markerLine } = require(path.join(engine, 'base-failed-marker'));
const { pathScrubber } = require(path.join(engine, 'item-state'));
const { shapeGate } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'issues', 'materialize-format'));

const FIX_RUN = 'The engine runs these tests on a pull request that closes this issue and comments the result there, before the merge.';
const BASE = 'a0f99e6c1b2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f';
const LAST = 'f3c2d10aa1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
// What the producer stores for a real TAP failure: the name, then the first line of its error from the diagnostic block
const FIRST = require(path.join(engine, 'base-test')).failingLinesWithText([
  'not ok 1 - tests/bin-lib/run-liveness.test.js › a live pid reads as live',
  '  ---',
  '  duration_ms: 0.368583',
  "  failureType: 'testCodeFailure'",
  "  error: 'ps: operation not permitted'",
  "  code: 'ERR_TEST_FAILURE'",
  '  ...',
].join('\n'))[0];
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
    FIX_RUN,
  ]);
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

test("AC13.1/AC13.2: every form's Done-when lines end with the fix-run sentence", () => {
  for (const f of FORMS) {
    const text = body(forForm(f));
    const acceptance = text.slice(text.indexOf('## Acceptance Criteria'), text.indexOf('## Release Note'));
    assert.ok(acceptance.trimEnd().endsWith('\n' + FIX_RUN), f.join(' ') + '\n' + acceptance);
    assert.strictEqual(text.split(FIX_RUN).length - 1, 1, f.join(' '));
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
  assert.ok(text.endsWith('install line 30\n```\n\n### Key Files\n\n- none named by the failing output\n\n7 items of this repository wait for this. No question was asked.\n\n## Deliverables\n\n- [ ] Make the install step pass on the engine\'s machine at main\n\n## Acceptance Criteria\n\nDone when: the install step passes on the engine\'s machine at main. A session cannot run that machine: it works\nfrom the failures above.\nThe engine runs these tests on a pull request that closes this issue and comments the result there, before the merge.\n\n## Release Note\n\nNo user-visible change: the engine\'s test setup is repaired\n\n<!-- engine-base-failed claude-tweaks a0f99e6 main -->'));
  assert.ok(!text.includes('install line 10\n'));
  assert.equal(issue.listLines(main).length, 20);
  const machine = forForm(['machine', 'install']);
  assert.equal(issue.issueTitle(machine), 'The engine\'s machine changed: the install step fails there at main and at the last base that passed');
  assert.equal(body(machine).split('\n')[0], 'The machine changed, not main: the install step fails.');
  assert.ok(body(machine).includes('The last base that passed there, f3c2d10, fails its install step now, so the machine changed.'));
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

// ---- The GitHub half ----

const SLUG = 'acme/widgets';
const ME = 'engine-bot';
const baseState = require(path.join(engine, 'base-state'));
const KEY = (failing) => baseState.verdictKey(failing.failure, failing.tests);
const dirs = [];
test.after(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }); });
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'base-issue-')); dirs.push(dir); return dir; };

const ok = (stdout = '') => ({ stdout, status: null, failure: null, error: null });
const bad = (status) => ({ stdout: '', status, failure: null, error: 'gh: HTTP ' + status });

// An in-memory GitHub for the routes the module makes; log holds one "call method path" line per call.
function world(extra = {}) {
  const w = {
    issues: new Map(), comments: [], events: {}, commitPulls: {}, compare: null, log: [], argsLog: [], next: 101, nextComment: 1,
    refuseLabels: [], refuseComment: false, failRead: false, failFileAfterCreate: false, ...extra,
  };
  const issue = (n) => {
    const i = w.issues.get(n);
    return { number: n, title: i.title, body: i.body, state: i.state, labels: i.labels.map((name) => ({ name })) };
  };
  const fieldsOf = (args) => {
    const f = { labels: [] };
    for (let k = 0; k < args.length; k++) {
      if (args[k] !== '-f') continue;
      const [name, ...rest] = args[++k].split('=');
      if (name === 'labels[]') f.labels.push(rest.join('='));
      else f[name] = rest.join('=');
    }
    return f;
  };
  w.api = (args, call) => {
    const mi = args.indexOf('--method');
    const method = mi >= 0 ? args[mi + 1] : 'GET';
    const p = args.find((a, k) => !a.startsWith('-') && args[k - 1] !== '--method' && args[k - 1] !== '-f' && args[k - 1] !== '-q');
    const route = p.split('?')[0];
    w.log.push(call + ' ' + method + ' ' + route.replace('repos/' + SLUG, ''));
    w.argsLog.push({ call, method, args });
    const f = fieldsOf(args);
    let m;
    if (method === 'GET' && route === 'repos/' + SLUG + '/issues') {
      return ok([...w.issues.keys()].filter((n) => w.issues.get(n).state === 'open').map((n) => JSON.stringify({ ...issue(n), user: { login: ME } })).join('\n'));
    }
    if (method === 'POST' && route === 'repos/' + SLUG + '/issues') {
      if (f.labels.some((l) => w.refuseLabels.includes(l))) return bad(w.refuseStatus || 422);
      const n = w.next++;
      w.issues.set(n, { title: f.title, body: f.body, state: 'open', labels: f.labels });
      return w.failFileAfterCreate ? { stdout: '', status: null, failure: 'timeout', error: 'timed out' } : ok(JSON.stringify({ number: n }));
    }
    if ((m = /^repos\/acme\/widgets\/issues\/(\d+)$/.exec(route))) {
      const n = Number(m[1]);
      if (method === 'GET') return w.failRead ? bad(500) : !w.issues.has(n) ? bad(404) : ok(JSON.stringify(issue(n)));
      if (method === 'PATCH') {
        if (f.body !== undefined) w.issues.get(n).body = f.body;
        if (f.state !== undefined) w.issues.get(n).state = f.state;
        return ok('{}');
      }
    }
    if ((m = /^repos\/acme\/widgets\/issues\/(\d+)\/comments$/.exec(route))) {
      const n = Number(m[1]);
      if (method === 'GET') {
        return ok(w.comments.filter((c) => c.number === n).map((c) => JSON.stringify({ id: c.id, user: { login: c.login, type: 'Bot' }, body: c.body })).join('\n'));
      }
      if (w.refuseComment) return bad(403);
      const id = w.nextComment++;
      w.comments.push({ number: n, id, login: ME, body: f.body });
      return ok(JSON.stringify({ id }));
    }
    if ((m = /^repos\/acme\/widgets\/issues\/(\d+)\/labels\/(.+)$/.exec(route)) && method === 'DELETE') {
      const i = w.issues.get(Number(m[1]));
      i.labels = i.labels.filter((l) => l !== decodeURIComponent(m[2]));
      return ok();
    }
    if ((m = /^repos\/acme\/widgets\/issues\/(\d+)\/events$/.exec(route))) return ok((w.events[Number(m[1])] || []).map((e) => JSON.stringify(e)).join('\n'));
    if ((m = /^repos\/acme\/widgets\/commits\/(.+)\/pulls$/.exec(route))) {
      const list = w.commitPulls[m[1]];
      return list === 'fail' ? bad(500) : ok(JSON.stringify(list || []));
    }
    if (route.startsWith('repos/' + SLUG + '/compare/')) return w.compare === null ? bad(404) : ok(JSON.stringify(w.compare));
    return bad(404);
  };
  w.login = () => ME;
  w.engineMatcher = () => (a) => !!a && a.login === ME;
  w.isEngine = (a) => !!a && a.login === ME;
  return w;
}

const seed = (w, number, { state = 'open', labels = ['size:low', 'type:bug'], body = 'Body.' } = {}) => {
  w.issues.set(number, { title: 't', body, state, labels });
  w.next = Math.max(w.next, number + 1);
};

// One call of an entry point; patches are applied to the entry the way base-state's record would.
async function call(fn, w, failing, { claim = 'absent', held = 7, onRecord = null } = {}) {
  const said = [];
  const patches = [];
  const claimReads = [];
  const ctx = {
    github: w, now: () => Date.parse('2026-12-14T10:00:00Z'), machine: 'host', machineId: 'id', scrub: pathScrubber(os.tmpdir()),
    readClaim: (a) => { claimReads.push(a.number); return { state: claim }; },
  };
  const record = (patch) => {
    if (onRecord) onRecord(patch);
    patches.push(patch);
    Object.assign(failing, patch);
  };
  await fn(ctx, { repo: SLUG, failing, held, record, say: (l) => said.push(l) });
  return { said, patches, claimReads };
}
const log = (w) => w.log.splice(0);
const PATH = '/issues';
const commentsOf = (w, n) => w.comments.filter((c) => c.number === n).map((c) => c.body);

test('a create that failed after GitHub made the issue gives one issue: the next call finds it by read-back', async () => {
  const w = world({ failFileAfterCreate: true });
  const failing = entry('cannot-tell');
  const first = await call(issue.onFailing, w, failing);
  assert.deepStrictEqual(log(w), ['list issues GET /issues', 'file an issue POST /issues']);
  assert.equal(first.said.length, 1);
  assert.match(first.said[0], /^acme\/widgets: the failing-base issue: /);
  assert.deepStrictEqual(first.patches, []);
  assert.ok(w.issues.get(101).body.includes(issue.DISPATCH_PENDING));
  const second = await call(issue.onRetried, w, failing);
  assert.deepStrictEqual(log(w), ['list issues GET /issues', 'edit the body of an issue PATCH /issues/101']);
  assert.deepStrictEqual(second.said, []);
  assert.deepStrictEqual(second.patches, [{ issue: 101, filedTests: KEY(failing), filedChanged: 'cannot-tell' }]);
  assert.equal(w.issues.size, 1);
  assert.ok(w.issues.get(101).body.includes('/claude-tweaks:dispatch #101'));
  assert.ok(!w.issues.get(101).body.includes(issue.DISPATCH_PENDING));
});

test('filing twice with a crash before failing.issue is written gives one issue', async () => {
  const w = world();
  const failing = entry('cannot-tell');
  let crashed = false;
  await assert.rejects(call(issue.onFailing, w, failing, { onRecord: () => { if (!crashed) { crashed = true; throw new Error('crash'); } } }), /crash/);
  assert.deepStrictEqual(log(w), ['list issues GET /issues', 'file an issue POST /issues']);
  assert.equal(failing.issue, undefined);
  const second = await call(issue.onFailing, w, failing);
  assert.deepStrictEqual(log(w), ['list issues GET /issues', 'edit the body of an issue PATCH /issues/101']);
  assert.equal(w.issues.size, 1);
  assert.equal(second.patches[0].issue, 101);
  assert.equal(failing.issue, 101);
  assert.deepStrictEqual(w.issues.get(101).labels, ['size:low', 'type:bug']);
  assert.equal(w.issues.get(101).title, issue.issueTitle(failing));
});

test('filing a main form reads the pull requests between the last pass and the base once', async () => {
  const w = world({ compare: { status: 'ahead', total_commits: 2, commits: [{ sha: 'c1' }, { sha: 'c2' }] }, commitPulls: { c1: [{ number: 6930, merge_commit_sha: 'c1' }], c2: [{ number: 6933, merge_commit_sha: 'c2' }] } });
  const failing = entry('main');
  await call(issue.onFailing, w, failing);
  assert.deepStrictEqual(log(w), [
    'list issues GET /issues',
    'compare two commits GET /compare/' + LAST + '...' + BASE,
    'find the pull request of a commit GET /commits/c1/pulls',
    'find the pull request of a commit GET /commits/c2/pulls',
    'file an issue POST /issues',
    'edit the body of an issue PATCH /issues/101',
  ]);
  assert.ok(w.issues.get(101).body.includes('among the 2 pull requests merged between them:\n#6930, #6933.'));
  assert.deepStrictEqual(shapeGate(w.issues.get(101).body), { ok: true, missing: [] });
});

test('an open issue and a new set give one comment and no new issue; the same set again gives nothing', async () => {
  const w = world();
  seed(w, 101);
  const failing = entry('main', { issue: 101, filedTests: KEY(entry('main', { tests: tests(5) })), filedChanged: 'main' });
  const r = await call(issue.onRetried, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the comments of an issue GET /issues/101/comments', 'comment on an issue POST /issues/101/comments']);
  assert.equal(w.issues.size, 1);
  assert.deepStrictEqual(r.patches, [{ filedTests: KEY(failing), filedChanged: 'main' }]);
  assert.equal(commentsOf(w, 101).length, 1);
  assert.ok(commentsOf(w, 101)[0].startsWith('The base a0f99e6 fails other tests now: 11 tests (main changed).\n'));
  const again = await call(issue.onRetried, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101']);
  assert.deepStrictEqual(again.patches, []);
  assert.equal(commentsOf(w, 101).length, 1);
});

test('a verdict change with the same set gives one comment and no edit', async () => {
  const w = world();
  seed(w, 101);
  const failing = entry('machine', { issue: 101, filedTests: KEY(entry('main')), filedChanged: 'main' });
  const r = await call(issue.onFailing, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the comments of an issue GET /issues/101/comments', 'comment on an issue POST /issues/101/comments']);
  assert.equal(commentsOf(w, 101)[0].split('\n')[0], 'The engine now reads this as: the machine changed.');
  assert.deepStrictEqual(r.patches, [{ filedTests: KEY(failing), filedChanged: 'machine' }]);
  assert.equal(w.issues.get(101).body, 'Body.');
});

const MERGED = { 101: [{ id: 1, event: 'closed', commit_id: 'c1' }] };
const MERGED_PULLS = { c1: [{ number: 55, merge_commit_sha: 'c1' }] };
const closedWorld = (labels = ['size:low', 'type:bug', 'ready']) => {
  // the tested base holds the merge commit c1
  const w = world({ events: MERGED, commitPulls: MERGED_PULLS, compare: { status: 'ahead' } });
  seed(w, 101, { state: 'closed', labels });
  return w;
};
const filedFor = (form = 'main') => { const f = entry(form); return { ...f, issue: 101, filedTests: KEY(f), filedChanged: form }; };
const REOPEN_LOG = [
  'read an issue GET /issues/101',
  'read the history of an issue GET /issues/101/events',
  'find the pull request of a commit GET /commits/c1/pulls',
  'compare two commits GET /compare/c1...' + BASE,
  'read the comments of an issue GET /issues/101/comments',
  'comment on an issue POST /issues/101/comments',
];

test('a closed issue, same set, after a merge: reopened, comment holds the new output, ready removed', async () => {
  const w = closedWorld();
  const r = await call(issue.onRetried, w, filedFor(), { claim: 'absent' });
  assert.deepStrictEqual(log(w), [...REOPEN_LOG, 'remove a label DELETE /issues/101/labels/ready', 'reopen an issue PATCH /issues/101']);
  assert.equal(w.issues.get(101).state, 'open');
  assert.deepStrictEqual(w.issues.get(101).labels, ['size:low', 'type:bug']);
  assert.ok(commentsOf(w, 101)[0].startsWith('The fix merged and main at a0f99e6 still fails the same 11 tests on the engine\'s machine. This issue is open again and ready is off.\n'));
  assert.ok(commentsOf(w, 101)[0].includes('run-liveness.test.js'));
  assert.deepStrictEqual(r.patches, []);
  assert.deepStrictEqual(r.claimReads, [101]);
});

test('a failed removal of ready leaves the issue closed; the next call removes it and reopens, with no second comment', async () => {
  const w = closedWorld();
  const api = w.api;
  let refuse = true;
  w.api = (args, c) => (c === 'remove a label' && refuse ? bad(500) : api(args, c));
  const failing = filedFor();
  const first = await call(issue.onRetried, w, failing);
  assert.equal(first.said.length, 1);
  assert.equal(w.issues.get(101).state, 'closed');
  assert.ok(w.issues.get(101).labels.includes('ready'));
  refuse = false;
  await call(issue.onRetried, w, failing);
  assert.equal(w.issues.get(101).state, 'open');
  assert.ok(!w.issues.get(101).labels.includes('ready'));
  assert.equal(commentsOf(w, 101).length, 1);
});

test('a second failed fix at another base reopens with its own comment; a repeat at the same base posts none', async () => {
  const w = closedWorld();
  await call(issue.onRetried, w, filedFor());
  w.issues.get(101).state = 'closed'; // as a crash before the engine saw the reopen leaves it, for the repeat at the same base
  await call(issue.onRetried, w, filedFor());
  assert.equal(commentsOf(w, 101).length, 1, 'a crash-repeat at the same base posts one comment');
  w.issues.get(101).state = 'closed';
  w.issues.get(101).labels.push('ready');
  await call(issue.onRetried, w, { ...filedFor(), base: 'b'.repeat(40) });
  assert.equal(commentsOf(w, 101).length, 2);
  assert.ok(commentsOf(w, 101)[1].startsWith('The fix merged and main at bbbbbbb still fails'));
  assert.equal(w.issues.get(101).state, 'open');
  assert.notEqual(issue.commentMarker('claude-tweaks', 'reopened', entry('main')), issue.commentMarker('claude-tweaks', 'reopened', entry('main', { base: 'b'.repeat(40) })));
});

test('a closed issue with no ready label is reopened with no label call', async () => {
  const w = closedWorld(['size:low']);
  await call(issue.onRetried, w, filedFor());
  assert.deepStrictEqual(log(w), [...REOPEN_LOG, 'reopen an issue PATCH /issues/101']);
});

test('merge close, engine reopen, then a close by hand, same set: one still-failing comment, no reopen', async () => {
  const w = closedWorld();
  // a fresh events object: closedWorld's is the shared MERGED fixture
  w.events = { 101: [
    { id: 1, event: 'closed', commit_id: 'c1' },
    { id: 2, event: 'reopened' },
    { id: 3, event: 'closed' },
  ] };
  const failing = filedFor();
  await call(issue.onRetried, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the history of an issue GET /issues/101/events', 'read the comments of an issue GET /issues/101/comments', 'comment on an issue POST /issues/101/comments']);
  await call(issue.onRetried, w, failing);
  assert.equal(commentsOf(w, 101).length, 1);
  assert.ok(commentsOf(w, 101)[0].startsWith('Main at a0f99e6 still fails these tests on the engine\'s machine. This issue was closed by hand'));
  assert.equal(w.issues.get(101).state, 'closed');
  assert.ok(w.issues.get(101).labels.includes('ready'));
});

test('a base that does not hold the closing merge: no write; one that holds it (ahead or identical) reopens', async () => {
  for (const status of ['behind', 'diverged']) {
    const w = closedWorld();
    w.compare = { status };
    const r = await call(issue.onRetried, w, filedFor());
    assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the history of an issue GET /issues/101/events', 'find the pull request of a commit GET /commits/c1/pulls', 'compare two commits GET /compare/c1...' + BASE], status);
    assert.deepStrictEqual(commentsOf(w, 101), []);
    assert.equal(w.issues.get(101).state, 'closed');
    assert.deepStrictEqual(r.said, []);
    assert.deepStrictEqual(r.patches, []);
  }
  for (const status of ['ahead', 'identical']) {
    const w = closedWorld();
    w.compare = { status };
    await call(issue.onRetried, w, filedFor());
    assert.deepStrictEqual(log(w), [...REOPEN_LOG, 'remove a label DELETE /issues/101/labels/ready', 'reopen an issue PATCH /issues/101'], status);
    assert.equal(w.issues.get(101).state, 'open');
  }
  // a failed compare is a GitHub failure: one line, nothing written, the next call retries
  const w = closedWorld();
  w.compare = null;
  const r = await call(issue.onRetried, w, filedFor());
  assert.equal(r.said.length, 1);
  assert.deepStrictEqual(commentsOf(w, 101), []);
  assert.equal(w.issues.get(101).state, 'closed');
});

test('a closed issue, same set, after a merge, with a foreign claim: comment only, still closed, labels unchanged', async () => {
  const w = closedWorld();
  const r = await call(issue.onRetried, w, filedFor(), { claim: 'foreign' });
  assert.deepStrictEqual(log(w), REOPEN_LOG);
  assert.equal(w.issues.get(101).state, 'closed');
  assert.deepStrictEqual(w.issues.get(101).labels, ['size:low', 'type:bug', 'ready']);
  assert.ok(commentsOf(w, 101)[0].startsWith('The fix merged and main at a0f99e6 still fails the same 11 tests on the engine\'s machine. A session holds a claim on this issue, so the engine leaves its state to that session and you.\n'));
  assert.ok(!commentsOf(w, 101)[0].includes('open again'));
  assert.deepStrictEqual(r.patches, []);
});

test('a base that passes: one comment and closed', async () => {
  const w = world();
  seed(w, 101);
  const failing = { ...filedFor(), base: 'b'.repeat(40) };
  const r = await call(issue.onPassed, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the comments of an issue GET /issues/101/comments', 'comment on an issue POST /issues/101/comments', 'close an issue PATCH /issues/101']);
  assert.equal(w.issues.get(101).state, 'closed');
  assert.equal(commentsOf(w, 101)[0].split('\n')[0], 'Main at bbbbbbb passes on the engine\'s machine. The engine goes on with the 7 items of this repository.');
  assert.ok(!commentsOf(w, 101)[0].includes('claim'));
  assert.deepStrictEqual(r.patches, []);
  const closing = w.argsLog.find((c) => c.call === 'close an issue').args;
  assert.ok(closing.includes('state_reason=completed') && closing.includes('state=closed'));
  await call(issue.onPassed, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the comments of an issue GET /issues/101/comments'], 'a closed issue gets no second comment and no close');
});

test('a base that passes, with a foreign claim: one comment naming the claim, still open', async () => {
  const w = world();
  seed(w, 101);
  await call(issue.onPassed, w, filedFor(), { claim: 'foreign' });
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the comments of an issue GET /issues/101/comments', 'comment on an issue POST /issues/101/comments']);
  assert.equal(w.issues.get(101).state, 'open');
  assert.equal(commentsOf(w, 101)[0].split('\n')[1], 'A session holds a claim on this issue, so the engine leaves its state to that session and you.');
});

test('a base that passes with no issue recorded does nothing', async () => {
  const w = world();
  await call(issue.onPassed, w, entry('main'));
  assert.deepStrictEqual(log(w), []);
});

test('hand-closed, same set: one still-failing comment, twice gives one; no reopen, no filing', async () => {
  const w = world();
  seed(w, 101, { state: 'closed', labels: ['ready'] });
  const failing = filedFor();
  await call(issue.onRetried, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the history of an issue GET /issues/101/events', 'read the comments of an issue GET /issues/101/comments', 'comment on an issue POST /issues/101/comments']);
  await call(issue.onRetried, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the history of an issue GET /issues/101/events', 'read the comments of an issue GET /issues/101/comments']);
  assert.equal(commentsOf(w, 101).length, 1);
  assert.equal(commentsOf(w, 101)[0].split('\n')[0], 'Main at a0f99e6 still fails these tests on the engine\'s machine. This issue was closed by hand, so the engine leaves it closed.');
  assert.equal(w.issues.size, 1);
  assert.equal(w.issues.get(101).state, 'closed');
});

test('closed, other set: a new issue', async () => {
  const w = closedWorld();
  const failing = { ...filedFor(), filedTests: KEY(entry('main', { tests: tests(5) })) };
  const r = await call(issue.onFailing, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'list issues GET /issues', 'compare two commits GET /compare/' + LAST + '...' + BASE, 'file an issue POST /issues', 'edit the body of an issue PATCH /issues/101'.replace('101', '102')]);
  assert.equal(w.issues.size, 2);
  assert.equal(w.issues.get(101).state, 'closed');
  assert.deepStrictEqual(r.patches, [{ issue: 102, filedTests: KEY(failing), filedChanged: 'main' }]);
});

test('the claim rule on an unreadable claim: with bot:in-progress a comment only; without it the engine acts; own and absent act', async () => {
  const withLabel = closedWorld(['bot:in-progress', 'ready']);
  await call(issue.onRetried, withLabel, filedFor(), { claim: 'unreadable' });
  assert.deepStrictEqual(log(withLabel), REOPEN_LOG);
  assert.equal(withLabel.issues.get(101).state, 'closed');
  const without = closedWorld(['ready']);
  await call(issue.onRetried, without, filedFor(), { claim: 'unreadable' });
  assert.equal(without.issues.get(101).state, 'open');
  for (const claim of ['own', 'absent']) {
    const w = closedWorld(['ready']);
    await call(issue.onRetried, w, filedFor(), { claim });
    assert.equal(w.issues.get(101).state, 'open', claim);
    assert.deepStrictEqual(w.issues.get(101).labels, [], claim);
  }
  const passing = world();
  seed(passing, 101, { labels: ['bot:in-progress'] });
  await call(issue.onPassed, passing, filedFor(), { claim: 'unreadable' });
  assert.equal(passing.issues.get(101).state, 'open');
});

test('a claim read that throws a GitHub error reads as unreadable', async () => {
  const w = closedWorld(['bot:in-progress']);
  const failing = filedFor();
  const said = [];
  const { GithubError } = require(path.join(engine, 'claim'));
  const ctx = { github: w, dir: os.tmpdir(), now: () => 0, machine: 'h', machineId: 'i', readClaim: () => { throw new GithubError('claim', 'down'); } };
  await issue.onRetried(ctx, { repo: SLUG, failing, held: 1, record: () => {}, say: (l) => said.push(l) });
  assert.equal(w.issues.get(101).state, 'closed');
  assert.deepStrictEqual(said, []);
});

test('a refused type:bug files without it and prints the line; both refused files bare with two lines', async () => {
  const w = world({ refuseLabels: ['type:bug'] });
  const failing = entry('cannot-tell');
  const r = await call(issue.onFailing, w, failing);
  assert.deepStrictEqual(log(w), ['list issues GET /issues', 'file an issue POST /issues', 'list issues GET /issues', 'file an issue POST /issues', 'edit the body of an issue PATCH /issues/101']);
  assert.deepStrictEqual(w.issues.get(101).labels, ['size:low']);
  assert.deepStrictEqual(r.said, ['acme/widgets: the failing-base issue #101 is filed without the label type:bug, which GitHub refused']);
  assert.equal(r.patches[0].issue, 101);

  const both = world({ refuseLabels: ['type:bug', 'size:low'] });
  const b = await call(issue.onFailing, both, entry('cannot-tell'));
  assert.deepStrictEqual(both.issues.get(101).labels, []);
  assert.deepStrictEqual(b.said, [
    'acme/widgets: the failing-base issue #101 is filed without the label type:bug, which GitHub refused',
    'acme/widgets: the failing-base issue #101 is filed without the label size:low, which GitHub refused',
  ]);
});

test('pullsBetween: ahead lists distinct merged pulls; diverged, truncated or a failed read give null', () => {
  const commits = [{ sha: 'c1' }, { sha: 'c2' }, { sha: 'c3' }, { sha: 'c4' }];
  const pullsOf = { c1: [{ number: 7, merge_commit_sha: 'c1' }], c2: [{ number: 7, merge_commit_sha: 'c1' }, { number: 9, merge_commit_sha: 'other' }], c3: [], c4: [{ number: 8, merge_commit_sha: 'c4' }] };
  const w = world({ compare: { status: 'ahead', total_commits: 4, commits }, commitPulls: pullsOf });
  assert.deepStrictEqual(issue.pullsBetween(w, SLUG, LAST, BASE), { numbers: [7, 8], more: 0, count: 2 });
  assert.equal(w.log[0], 'compare two commits GET /compare/' + LAST + '...' + BASE);
  for (const compare of [{ status: 'diverged', total_commits: 4, commits }, { status: 'behind', total_commits: 4, commits }, { status: 'ahead', total_commits: 300, commits }, null]) {
    assert.equal(issue.pullsBetween(world({ compare, commitPulls: pullsOf }), SLUG, LAST, BASE), null);
  }
  assert.equal(issue.pullsBetween(world({ compare: { status: 'ahead', total_commits: 4, commits }, commitPulls: { ...pullsOf, c3: 'fail' } }), SLUG, LAST, BASE), null);
});

test('a GitHub failure prints one line and throws nothing', async () => {
  const w = world({ failRead: true });
  seed(w, 101);
  const r = await call(issue.onRetried, w, filedFor());
  assert.equal(r.said.length, 1);
  assert.match(r.said[0], /^acme\/widgets: the failing-base issue: /);
  assert.deepStrictEqual(r.patches, []);
  const passed = await call(issue.onPassed, w, filedFor());
  assert.equal(passed.said.length, 1);
});

test('a refused comment stops the action: no reopen, no close, no label change, nothing recorded', async () => {
  const w = closedWorld();
  w.refuseComment = true;
  const r = await call(issue.onRetried, w, filedFor());
  assert.deepStrictEqual(log(w), REOPEN_LOG);
  assert.equal(w.issues.get(101).state, 'closed');
  assert.deepStrictEqual(w.issues.get(101).labels, ['size:low', 'type:bug', 'ready']);
  assert.equal(r.said.length, 1);

  const open = world({ refuseComment: true });
  seed(open, 101);
  const passed = await call(issue.onPassed, open, filedFor());
  assert.equal(open.issues.get(101).state, 'open');
  assert.equal(passed.said.length, 1);

  const changed = world({ refuseComment: true });
  seed(changed, 101);
  const failing = entry('main', { issue: 101, filedTests: 'older', filedChanged: 'main' });
  const c = await call(issue.onFailing, changed, failing);
  assert.deepStrictEqual(c.patches, []);
  assert.equal(failing.filedTests, 'older');
  assert.equal(c.said.length, 1);
});

test('a human comment between does not unblock a repeat, and a human quoting the marker blocks nothing', async () => {
  const w = world();
  seed(w, 101);
  const failing = entry('main', { issue: 101, filedTests: 'older', filedChanged: 'main' });
  const marker = issue.commentMarker('claude-tweaks', 'changed', failing);
  w.comments.push({ number: 101, id: 50, login: 'maintainer', body: 'I saw this\n' + marker });
  await call(issue.onFailing, w, failing);
  assert.equal(commentsOf(w, 101).length, 2, 'a human\'s marker line is not the engine\'s comment');
  w.comments.push({ number: 101, id: 51, login: 'maintainer', body: 'on it' });
  failing.filedTests = 'older';
  log(w);
  await call(issue.onFailing, w, failing);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'read the comments of an issue GET /issues/101/comments']);
  assert.equal(commentsOf(w, 101).length, 3);
  assert.deepStrictEqual(failing.filedTests, KEY(failing), 'the state change still runs');
});

test('a body whose pending dispatch line survived a failed edit is healed on the next read', async () => {
  const w = world();
  const failing = entry('cannot-tell');
  seed(w, 101, { body: issue.issueBody(failing, { repoName: 'widgets', held: 0 }) });
  await call(issue.onRetried, w, { ...failing, issue: 101, filedTests: KEY(failing), filedChanged: 'cannot-tell' });
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101', 'edit the body of an issue PATCH /issues/101']);
});

test('no call adds ready, auto:build or auto:merge', async () => {
  // its own scenarios, so it holds when run alone: filing (with a refused label), a changed comment, a reopen, a still-failing
  // comment and a close
  const args = [];
  const filed = world({ refuseLabels: ['type:bug'] });
  const failing = entry('main');
  await call(issue.onFailing, filed, failing);
  await call(issue.onRetried, filed, { ...failing, tests: tests(12) });
  args.push(...filed.argsLog);
  const reopened = closedWorld();
  await call(issue.onRetried, reopened, filedFor());
  args.push(...reopened.argsLog);
  const byHand = world();
  seed(byHand, 101, { state: 'closed' });
  await call(issue.onRetried, byHand, filedFor());
  args.push(...byHand.argsLog);
  const passed = world();
  seed(passed, 101);
  await call(issue.onPassed, passed, filedFor());
  args.push(...passed.argsLog);
  for (const name of ['file an issue', 'comment on an issue', 'remove a label', 'reopen an issue', 'close an issue']) {
    assert.ok(args.some((c) => c.call === name), 'the scenarios made a call to ' + name);
  }
  for (const c of args) {
    assert.notEqual(c.call, 'add a label');
    assert.ok(!c.args.some((a) => /^labels\[\]=(ready|auto:build|auto:merge)$/.test(a)), c.call);
  }
});

test('a NoCredentialError from any call prints one line and throws nothing', async () => {
  const w = world();
  seed(w, 101);
  const api = w.api;
  w.api = () => { throw Object.assign(new Error('the hub holds no token'), { name: 'NoCredentialError' }); };
  const r = await call(issue.onRetried, w, filedFor());
  assert.deepStrictEqual(r.said, ['acme/widgets: the failing-base issue: the hub holds no token']);
  w.api = api;
});

test('an own claim acts when ctx carries neither host nor machine id: both are derived', async () => {
  const dir = tmp();
  const id = '11111111-2222-4333-8444-555555555555';
  fs.writeFileSync(path.join(dir, 'machine-id'), id + '\n');
  const w = closedWorld(['ready']);
  const asked = [];
  const ctx = {
    github: w, dir, now: () => 0,
    readClaim: (a) => { asked.push([a.host, a.machine]); return { state: a.host === os.hostname() && a.machine === id ? 'own' : 'foreign' }; },
  };
  await issue.onRetried(ctx, { repo: SLUG, failing: filedFor(), held: 1, record: () => {}, say: () => {} });
  assert.deepStrictEqual(asked, [[os.hostname(), id]]);
  assert.equal(w.issues.get(101).state, 'open');
});

test('with no ctx.scrub the filed body shows the engine folder and the home directory scrubbed', async () => {
  const dir = tmp();
  const home = os.homedir();
  const w = world();
  const failing = entry('cannot-tell', { tests: ['not ok 1 - tests/a.test.js › wrote ' + path.join(dir, 'x') + ' and ' + path.join(home, 'y')] });
  await issue.onFailing({ github: w, dir, now: () => 0 }, { repo: SLUG, failing, held: 1, record: () => {}, say: () => {} });
  const text = w.issues.get(101).body;
  assert.ok(text.includes('<engine folder>'));
  assert.ok(text.includes('~'));
  assert.ok(!text.includes(dir) && !text.includes(home));
});

test('a refusal of the filing that is not a 422 does not retry without labels', async () => {
  const w = world({ refuseLabels: ['type:bug'], refuseStatus: 500 });
  const r = await call(issue.onFailing, w, entry('cannot-tell'));
  assert.deepStrictEqual(log(w), ['list issues GET /issues', 'file an issue POST /issues']);
  assert.equal(r.said.length, 1);
  assert.match(r.said[0], /^acme\/widgets: the failing-base issue: /);
  assert.equal(w.issues.size, 0);
  assert.deepStrictEqual(r.patches, []);
});

// ---- the review's findings (#7001) ----

test('an entry point resolves to whether it finished: false after a GitHub failure', async () => {
  const w = world({ failRead: true });
  seed(w, 101);
  const said = [];
  const ctx = { github: w, dir: os.tmpdir(), now: () => 0, machine: 'h', machineId: 'i', readClaim: () => ({ state: 'absent' }) };
  const args = (failing) => ({ repo: SLUG, failing, held: 1, record: () => {}, say: (l) => said.push(l) });
  assert.strictEqual(await issue.onPassed(ctx, args(filedFor())), false);
  assert.strictEqual(await issue.onFailing(ctx, args(filedFor())), false);
  w.failRead = false;
  assert.strictEqual(await issue.onPassed(ctx, args(filedFor())), true);
});

test('an issue GitHub no longer has: a close needs nothing, and a follow files it again', async () => {
  const w = world();
  const passed = await call(issue.onPassed, w, filedFor());
  assert.deepStrictEqual(passed.said, ['acme/widgets: the failing-base issue #101 cannot be read (HTTP 404); the engine no longer follows it']);
  assert.deepStrictEqual(log(w), ['read an issue GET /issues/101']);
  const failing = filedFor();
  const r = await call(issue.onRetried, w, failing);
  assert.deepStrictEqual(r.said, ['acme/widgets: the failing-base issue #101 cannot be read (HTTP 404); the engine no longer follows it']);
  assert.equal(w.issues.size, 1);
  assert.deepStrictEqual(r.patches, [{ issue: 101, filedTests: KEY(failing), filedChanged: 'main' }]);
});

test('an adopted issue of another base gets the changed comment once; one of this base gets none', async () => {
  const w = world();
  seed(w, 101, { body: 'Body.\n' + markerLine('widgets', 'c'.repeat(40), 'main') });
  const failing = entry('main');
  await call(issue.onFailing, w, failing);
  assert.equal(commentsOf(w, 101).length, 1);
  assert.ok(commentsOf(w, 101)[0].startsWith('The base a0f99e6 fails other tests now: 11 tests (main changed).\n'));
  assert.equal(w.issues.size, 1);
  const same = world();
  seed(same, 101, { body: 'Body.\n' + markerLine('widgets', BASE, 'main') });
  await call(issue.onFailing, same, entry('main'));
  assert.equal(commentsOf(same, 101).length, 0);
});

test('a failed changed comment inside adopt records nothing, so the next call posts it', async () => {
  const w = world({ refuseComment: true });
  seed(w, 101, { body: 'Body.\n' + markerLine('widgets', 'c'.repeat(40), 'main') });
  const failing = entry('main');
  const first = await call(issue.onFailing, w, failing);
  assert.deepStrictEqual(first.patches, []);
  assert.equal(commentsOf(w, 101).length, 0);
  w.refuseComment = false;
  const second = await call(issue.onFailing, w, failing);
  assert.equal(commentsOf(w, 101).length, 1);
  assert.ok(commentsOf(w, 101)[0].startsWith('The base a0f99e6 fails other tests now: 11 tests (main changed).\n'));
  assert.deepStrictEqual(second.patches, [{ issue: 101, filedTests: KEY(failing), filedChanged: 'main' }]);
  assert.equal(w.issues.size, 1);
});

test('the claim variant of a reopened or passed comment hashes apart from the plain one', async () => {
  const f = entry('main');
  for (const kind of ['reopened', 'passed']) {
    assert.notEqual(issue.commentMarker('claude-tweaks', kind, f, true), issue.commentMarker('claude-tweaks', kind, f));
    assert.equal(issue.commentMarker('claude-tweaks', kind, f, false), issue.commentMarker('claude-tweaks', kind, f));
  }
  assert.equal(issue.commentMarker('claude-tweaks', 'changed', f, true), issue.commentMarker('claude-tweaks', 'changed', f));
  const w = closedWorld();
  await call(issue.onRetried, w, filedFor(), { claim: 'foreign' });
  await call(issue.onRetried, w, filedFor(), { claim: 'absent' });
  assert.equal(commentsOf(w, 101).length, 2, 'the plain comment is posted after the claim is released');
  assert.equal(w.issues.get(101).state, 'open');
});

test('a refused size:low alone is dropped and said; type:bug alone is tried before no label', async () => {
  const w = world({ refuseLabels: ['size:low'] });
  const r = await call(issue.onFailing, w, entry('cannot-tell'));
  assert.deepStrictEqual(w.issues.get(101).labels, ['type:bug']);
  assert.deepStrictEqual(r.said, ['acme/widgets: the failing-base issue #101 is filed without the label size:low, which GitHub refused']);
});

test('the wording: one held item, the install still-failing line and the install lead lines', async () => {
  const one = issue.commentText('passed', entry('main'), { repoName: 'claude-tweaks', held: 1 });
  assert.equal(one.split('\n')[0], 'Main at a0f99e6 passes on the engine\'s machine. The engine goes on with the 1 item of this repository.');
  const install = entry('main', { failure: 'install', tests: [], installTail: ['boom'] });
  assert.ok(issue.commentText('still-failing', install, { repoName: 'claude-tweaks' }).startsWith('Main at a0f99e6 still fails its install step on'));
  const main = issueLead(install);
  assert.equal(main[0], 'Main changed: the install step fails.');
  assert.ok(main[1].startsWith('What you can do: add '));
  const machine = issueLead(entry('machine', { failure: 'install', tests: [], installTail: ['boom'] }));
  assert.equal(machine[0], 'The machine changed, not main: the install step fails.');
  assert.equal(machine[1], 'What you can do, one of two:');
});
function issueLead(failing) { return body(failing).split('\n'); }

test('a gone issue (410, or 404) prints one line: a follow files it again, a close counts as finished', async () => {
  for (const status of [410, 404]) {
    const w = world();
    const read = w.api;
    w.api = (args, call) => (call === 'read an issue' ? bad(status) : read(args, call));
    const failing = filedFor();
    const r = await call(issue.onRetried, w, failing);
    assert.deepStrictEqual(r.said, ['acme/widgets: the failing-base issue #101 cannot be read (HTTP ' + status + '); the engine no longer follows it'], String(status));
    assert.equal(w.issues.size, 1, 'filed again');
    assert.equal(failing.issue, 101);
    const gone = world();
    const readG = gone.api;
    gone.api = (args, call) => (call === 'read an issue' ? bad(status) : readG(args, call));
    const done = [];
    const ctx = { github: gone, dir: os.tmpdir(), now: () => 0, machine: 'h', machineId: 'i', readClaim: () => ({ state: 'absent' }) };
    assert.strictEqual(await issue.onPassed(ctx, { repo: SLUG, failing: filedFor(), held: 1, record: () => {}, say: (l) => done.push(l) }), true);
    assert.equal(done.length, 1);
    assert.match(done[0], new RegExp('#101 cannot be read \\(HTTP ' + status + '\\)'));
  }
});

test('a new failure over an issue whose last comment said the base passes gets one changed comment and no new issue', async () => {
  const w = world();
  seed(w, 101);
  const passedFor = { ...entry('main'), issue: 101 };
  w.comments.push({ number: 101, id: 90, login: ME, body: issue.commentText('passed', passedFor, { repoName: 'widgets', held: 1 }) });
  const failing = entry('main', { issue: 101 });
  await call(issue.onFailing, w, failing);
  assert.equal(w.issues.size, 1);
  assert.equal(commentsOf(w, 101).length, 2);
  assert.ok(commentsOf(w, 101)[1].startsWith('The base a0f99e6 fails other tests now: 11 tests (main changed).\n'));
});

// The real engine client's api path: gh's "(HTTP 410)" stderr goes through claim-store's classifier, not a status set by the fake.
function realClientFor410(w) {
  const { createGithub } = require(path.join(engine, 'claim'));
  const exec = (f) => (f === '/usr/bin/security'
    ? { code: 0, signal: null, stdout: 'tok_BASES_TEST_0123456789\n', stderr: '', error: null }
    : { code: 1, signal: null, stdout: '', stderr: 'gh: This issue was deleted (HTTP 410)', error: null });
  const real = createGithub({ exec, env: { PATH: process.env.PATH, HOME: os.tmpdir() }, platform: 'darwin', host: 'github.test' });
  return { ...w, api: (args, callName) => (callName === 'read an issue' ? real.api(args, callName) : w.api(args, callName)) };
}

test('a 410 from the real client reads as gone: a follow files a new issue, a close counts as finished', async () => {
  const w = world();
  const github = realClientFor410(w);
  const ctx = (g) => ({ github: g, dir: os.tmpdir(), now: () => 0, machine: 'h', machineId: 'i', readClaim: () => ({ state: 'absent' }) });
  const said = [];
  const failing = filedFor();
  const ok = await issue.onRetried(ctx(github), { repo: SLUG, failing, held: 1, record: (p) => Object.assign(failing, p), say: (l) => said.push(l) });
  assert.strictEqual(ok, true);
  assert.equal(said.length, 1);
  assert.match(said[0], /#101 cannot be read \(HTTP 410\); the engine no longer follows it/);
  assert.equal(w.issues.size, 1, 'a new issue was filed');
  const closeSaid = [];
  assert.strictEqual(await issue.onPassed(ctx(realClientFor410(world())), { repo: SLUG, failing: filedFor(), held: 1, record: () => {}, say: (l) => closeSaid.push(l) }), true);
  assert.match(closeSaid[0], /\(HTTP 410\)/);
});
