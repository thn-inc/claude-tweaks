'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const engine = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const fixRun = require(path.join(engine, 'fix-run'));
const { pathScrubber } = require(path.join(engine, 'item-state'));

const CARD = { tests: {
  affected: 'npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt',
  baseline: 'npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt',
} };
const HEAD = '4be0c11aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const made = [];
const scratch = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; };
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const MARKER = '<!-- engine-fix-run claude-tweaks#45 4be0c11 -->';

function workDir(files = ['tests/bin-lib/run-liveness.test.js', 'tests/bin-lib/ps-tree.test.js']) {
  const dir = scratch('fix-run-');
  fs.mkdirSync(path.join(dir, 'tests', 'bin-lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tests', 'loopback-suites.txt'), '# loopback\n\ntests/bin-lib/listens.test.js\n');
  fs.writeFileSync(path.join(dir, 'tests', 'sandbox-refused-suites.txt'), '# refused\ntests/bin-lib/ps-refused.test.js\n');
  for (const f of files) fs.writeFileSync(path.join(dir, f), '');
  return dir;
}
const failing = (...ids) => ({ failure: 'tests', tests: ids.map((id, i) => 'not ok ' + (i + 1) + ' - ' + id) });
const row = (extra) => ({ issue: 44, pr: 45, head: HEAD, outcome: 'failed', notRun: [], at: '2026-12-14T08:00:00.000Z', failing: [], n: 11, k: 0, install: false, detail: '', ...extra });
const opts = { repoName: 'claude-tweaks', scrub: (text) => text };

test('AC8.1: the command is tests.affected followed by the failing test files', () => {
  const dir = workDir();
  const r = fixRun.commandFor(CARD, failing('tests/bin-lib/run-liveness.test.js › a', 'tests/bin-lib/ps-tree.test.js › b'), dir);
  assert.deepStrictEqual(r, {
    command: 'npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt tests/bin-lib/run-liveness.test.js tests/bin-lib/ps-tree.test.js',
    notRun: [], whole: false,
  });
});

test('AC8.2: with failure install the command is the card\'s base command alone', () => {
  const r = fixRun.commandFor(CARD, { failure: 'install', tests: [], installTail: ['npm ERR!'] }, workDir());
  assert.deepStrictEqual(r, { command: CARD.tests.baseline, notRun: [], whole: true });
});

test('failing lines that name no file run the card\'s base command whole', () => {
  const r = fixRun.commandFor(CARD, { failure: 'tests', tests: ['not ok 1 - inner fails', '✖ inner fails (0.65ms)'] }, workDir());
  assert.deepStrictEqual(r, { command: CARD.tests.baseline, notRun: [], whole: true });
});

test('AC11.1: a file starting with -, holding .., or absent at the head is not passed and is listed as not run', { skip: process.platform === 'win32' && 'symlinks need privileges on windows' }, () => {
  const dir = workDir(['tests/bin-lib/run-liveness.test.js', 'tests/bin-lib/with space.test.js', 'tests/bin-lib/real.test.js']);
  fs.symlinkSync(path.join(dir, 'tests', 'bin-lib', 'real.test.js'), path.join(dir, 'tests', 'bin-lib', 'linked.test.js'));
  const r = fixRun.commandFor(CARD, failing(
    'tests/bin-lib/run-liveness.test.js › ok', '-x/dash.test.js › a', 'tests/../etc/up.test.js › b', 'tests/bin-lib/gone.test.js › c',
    'tests/bin-lib/linked.test.js › d',
  ), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/run-liveness.test.js'));
  assert.deepStrictEqual(r.notRun, ['-x/dash.test.js', 'tests/../etc/up.test.js', 'tests/bin-lib/gone.test.js', 'tests/bin-lib/linked.test.js']);
  assert.ok(!r.command.includes('-x/dash'));
});

test('AC11.1: a present file whose operand holds a .. segment is refused by that rule alone', () => {
  const dir = workDir(['tests/bin-lib/run-liveness.test.js']);
  const dotted = 'tests/bin-lib/../bin-lib/run-liveness.test.js';
  assert.ok(fs.lstatSync(path.join(dir, dotted)).isFile());
  const r = fixRun.commandFor(CARD, failing(dotted + ' › a', 'tests/bin-lib/run-liveness.test.js › b'), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/run-liveness.test.js'));
  assert.ok(!r.command.includes('..'));
  assert.deepStrictEqual(r.notRun, [dotted]);
});

test('AC11.1: a present file whose operand starts with - is refused by that rule alone', () => {
  const dir = workDir(['tests/bin-lib/run-liveness.test.js']);
  fs.mkdirSync(path.join(dir, '-x'));
  fs.writeFileSync(path.join(dir, '-x', 'dash.test.js'), '');
  const r = fixRun.commandFor(CARD, failing('-x/dash.test.js › a', 'tests/bin-lib/run-liveness.test.js › b'), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/run-liveness.test.js'));
  assert.ok(!r.command.includes('-x/dash'));
  assert.deepStrictEqual(r.notRun, ['-x/dash.test.js']);
});

test('a name with a space is never passed: keyFiles reads only its leading token, which is no test file', () => {
  const dir = workDir(['tests/bin-lib/with space.test.js']);
  const r = fixRun.chooseFiles(failing('tests/bin-lib/with space.test.js › a'), dir, new Set());
  assert.deepStrictEqual(r.files, []);
});

test('AC11.1: a present file whose name holds a shell metacharacter is refused by the operand rule alone', () => {
  const names = ['tests/a;b.test.js', 'tests/a$(x).test.js', 'tests/a&b.test.js'];
  const dir = workDir(['tests/bin-lib/run-liveness.test.js', ...names]);
  for (const name of names) {
    assert.ok(fs.lstatSync(path.join(dir, name)).isFile(), name);
    const r = fixRun.commandFor(CARD, failing(name + ' › a', 'tests/bin-lib/run-liveness.test.js › b'), dir);
    assert.ok(r.command.endsWith(' --exclude-from tests/sandbox-refused-suites.txt tests/bin-lib/run-liveness.test.js'), name + ': ' + r.command);
    assert.deepStrictEqual(r.notRun, [name]);
  }
});

test('an --exclude-from list that exists outside the checkout is not read: it throws as an unreadable one', () => {
  const root = scratch('fix-run-root-');
  const dir = path.join(root, 'repo');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(root, 'outside.txt'), 'tests/bin-lib/ps-tree.test.js\n');
  for (const affected of ['x --exclude-from ../outside.txt', 'x --exclude-from=../outside.txt', 'x --exclude-from ' + path.join(root, 'outside.txt')]) {
    assert.throws(() => fixRun.excludedFiles({ tests: { affected } }, dir), /the exclude list .* cannot be read/, affected);
  }
});

test('an --exclude-from list reached through a directory link that leads outside the checkout is not read', { skip: process.platform === 'win32' && 'symlinks need privileges on windows' }, () => {
  const root = scratch('fix-run-root-');
  const dir = path.join(root, 'repo');
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'outside.txt'), 'tests/bin-lib/ps-tree.test.js\n');
  fs.symlinkSync(root, path.join(dir, 'tests', 'link'));
  for (const affected of ['x --exclude-from tests/link/outside.txt', 'x --exclude-from=tests/link/outside.txt']) {
    assert.throws(() => fixRun.excludedFiles({ tests: { affected } }, dir), /the exclude list .* cannot be read/, affected);
  }
  fs.writeFileSync(path.join(dir, 'tests', 'inside.txt'), 'tests/a.test.js\n');
  assert.deepStrictEqual([...fixRun.excludedFiles({ tests: { affected: 'x --exclude-from tests/inside.txt' } }, dir)], ['tests/a.test.js'], 'a list inside the checkout is still read');
});

test('a file an --exclude-from list names is not passed and is listed as not run', () => {
  const dir = workDir(['tests/bin-lib/ps-refused.test.js', 'tests/bin-lib/ps-tree.test.js']);
  const r = fixRun.commandFor(CARD, failing('tests/bin-lib/ps-refused.test.js › a', 'tests/bin-lib/ps-tree.test.js › b'), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/ps-tree.test.js'));
  assert.deepStrictEqual(r.notRun, ['tests/bin-lib/ps-refused.test.js']);
  const none = fixRun.commandFor(CARD, failing('tests/bin-lib/ps-refused.test.js › a'), dir);
  assert.deepStrictEqual(none, { command: null, notRun: ['tests/bin-lib/ps-refused.test.js'], whole: false });
});

test('an unreadable --exclude-from list throws', () => {
  const dir = workDir();
  fs.rmSync(path.join(dir, 'tests', 'loopback-suites.txt'));
  assert.throws(() => fixRun.commandFor(CARD, failing('tests/bin-lib/ps-tree.test.js › b'), dir), /the exclude list tests\/loopback-suites\.txt cannot be read/);
  assert.throws(() => fixRun.excludedFiles({ tests: { affected: 'x --exclude-from ../outside.txt' } }, dir), /cannot be read/);
});

test('AC1.1: all pass reads exactly "On the engine\'s machine at 4be0c11: the 11 tests pass" before the marker', () => {
  const text = fixRun.commentOf(row({ outcome: 'passed' }), opts);
  assert.strictEqual(text, 'On the engine\'s machine at 4be0c11: the 11 tests pass\n\n' + MARKER);
});

test('AC2.1: some still fail: first line, one line per failing test with its first failure line, at most 10 then "... 2 more", scrubbed', () => {
  const dir = scratch('fix-run-dir-');
  const home = os.homedir();
  const lines = Array.from({ length: 12 }, (_, i) => 'not ok ' + (i + 1) + ' - ' + (i === 0 ? dir + '/x' : i === 1 ? home + '/y' : 'tests/t' + i + '.test.js › c'));
  const text = fixRun.commentOf(row({ failing: lines, k: 12, n: 12 }), { ...opts, scrub: pathScrubber(dir) });
  const out = text.split('\n');
  assert.strictEqual(out[0], 'On the engine\'s machine at 4be0c11: 12 of the 12 tests still fail');
  assert.strictEqual(out.filter((l) => l.startsWith('  `')).length, 10);
  assert.strictEqual(out[11], '  ... 2 more');
  assert.ok(text.includes('<engine folder>'));
  assert.ok(text.includes('~'));
  assert.ok(!text.includes(dir) && !text.includes(home));
  assert.strictEqual(out[out.length - 1], MARKER);
});

test('a failing line carries its first failure line', () => {
  const sep = ' '.repeat(8);
  const text = fixRun.commentOf(row({ failing: ['not ok 1 - tests/a.test.js › x' + sep + 'ps: operation not permitted'], k: 1 }), opts);
  assert.ok(text.includes('  `tests/a.test.js › x' + sep + 'ps: operation not permitted`'));
});

test('AC3.1: could not be run: first line and the Test step\'s one-line detail', () => {
  const text = fixRun.commentOf(row({ outcome: 'setup', detail: 'no test command to run' }), opts);
  assert.strictEqual(text, 'On the engine\'s machine at 4be0c11: the tests could not be run\n  `no test command to run`\n\n' + MARKER);
});

test('a setup detail is scrubbed of the engine folder, redacted and cut', () => {
  const dir = scratch('fix-run-dir-');
  const text = fixRun.commentOf(row({ outcome: 'setup', detail: 'cannot write ' + dir + '/x ' + 'y'.repeat(400) }), { ...opts, scrub: pathScrubber(dir) });
  assert.ok(text.includes('<engine folder>') && !text.includes(dir));
  assert.ok(text.split('\n')[1].length < 330);
});

test('a passed run with a file left out is the failing form with its not-run line', () => {
  const text = fixRun.commentOf(row({ outcome: 'passed', k: 0, notRun: ['tests/bin-lib/ps-refused.test.js'] }), opts);
  assert.strictEqual(text, 'On the engine\'s machine at 4be0c11: 0 of the 11 tests still fail\n  not run here: `tests/bin-lib/ps-refused.test.js`\n\n' + MARKER);
});

test('install forms: passes, still fails with its last line redacted, passes with tests failing', () => {
  assert.strictEqual(fixRun.commentOf(row({ install: true, outcome: 'passed', n: 1 }), opts).split('\n')[0], 'On the engine\'s machine at 4be0c11: the install step and the tests pass');
  const failed = fixRun.commentOf(row({ install: true, outcome: 'failed', detail: 'token ghp_' + 'a'.repeat(36) + ' refused' }), opts).split('\n');
  assert.strictEqual(failed[0], 'On the engine\'s machine at 4be0c11: the install step still fails');
  assert.ok(!failed[1].includes('ghp_' + 'a'.repeat(36)));
  const tests = fixRun.commentOf(row({ install: true, outcome: 'failed', failing: ['not ok 1 - tests/a.test.js › x'], k: 1 }), opts).split('\n');
  assert.strictEqual(tests[0], 'On the engine\'s machine at 4be0c11: the install step passes and the tests fail');
  assert.strictEqual(tests[1], '  `tests/a.test.js › x`');
});

test('every comment ends with the marker, and a run still going has no comment', () => {
  for (const outcome of ['passed', 'failed', 'setup']) {
    assert.strictEqual(fixRun.commentOf(row({ outcome, detail: 'd' }), opts).split('\n').pop(), MARKER);
  }
  assert.strictEqual(fixRun.markerOf('claude-tweaks', 45, HEAD), MARKER);
  assert.throws(() => fixRun.commentOf(row({ outcome: 'running' }), opts), TypeError);
});

test('countAgain counts each issue id once, whatever the runner\'s marker and duration', () => {
  const issue = ['not ok 1 - tests/a.test.js › x', 'not ok 2 - tests/b.test.js › y', 'not ok 3 - tests/c.test.js › z'];
  const run = ['✖ tests/a.test.js › x (0.5ms)', 'not ok 7 - tests/a.test.js › x', 'not ok 8 - tests/b.test.js › y # TODO later', 'not ok 9 - tests/other.test.js › w'];
  assert.strictEqual(fixRun.countAgain(issue, run), 2);
  assert.strictEqual(fixRun.countAgain(issue, []), 0);
});

test('a comment cannot be composed without a scrubber', () => {
  assert.throws(() => fixRun.commentOf(row({ outcome: 'passed' }), { repoName: 'claude-tweaks' }), TypeError);
  assert.throws(() => fixRun.commentOf(row({ outcome: 'passed' }), { repoName: 'claude-tweaks', scrub: 'no' }), TypeError);
});

test('a file under a directory that links outside the checkout is not passed and is listed as not run', { skip: process.platform === 'win32' && 'symlinks need privileges on windows' }, () => {
  const dir = workDir();
  const outside = scratch('fix-run-out-');
  fs.writeFileSync(path.join(outside, 'x.test.js'), '');
  fs.symlinkSync(outside, path.join(dir, 'tests', 'linkdir'));
  const r = fixRun.commandFor(CARD, failing('tests/linkdir/x.test.js › a', 'tests/bin-lib/ps-tree.test.js › b'), dir);
  assert.ok(r.command.endsWith(' tests/bin-lib/ps-tree.test.js'));
  assert.deepStrictEqual(r.notRun, ['tests/linkdir/x.test.js']);
});

test('one long failing line is cut so it cannot inflate the comment', () => {
  const sep = ' '.repeat(8);
  const text = fixRun.commentOf(row({ failing: ['not ok 1 - tests/a.test.js › x' + sep + 'z'.repeat(2000)], k: 1 }), opts);
  assert.ok(text.split('\n')[1].length <= 310);
  assert.ok(text.split('\n')[1].includes('...'));
});

test('--exclude-from=path is read like --exclude-from path', () => {
  const dir = workDir(['tests/bin-lib/ps-refused.test.js', 'tests/bin-lib/ps-tree.test.js']);
  const card = { tests: { affected: 'npm test -- --exclude-from=tests/sandbox-refused-suites.txt' } };
  assert.deepStrictEqual([...fixRun.excludedFiles(card, dir)], ['tests/bin-lib/ps-refused.test.js']);
  const r = fixRun.commandFor(card, failing('tests/bin-lib/ps-refused.test.js › a', 'tests/bin-lib/ps-tree.test.js › b'), dir);
  assert.deepStrictEqual(r.notRun, ['tests/bin-lib/ps-refused.test.js']);
  assert.throws(() => fixRun.excludedFiles({ tests: { affected: 'x --exclude-from=tests/none.txt' } }, dir), /cannot be read/);
});

test('base-issue exports nameOf', () => {
  assert.strictEqual(require(path.join(engine, 'base-issue')).nameOf('thn-inc/claude-tweaks'), 'claude-tweaks');
});

// ---- one cycle (Task 4): the engine world's real git origin and fake GitHub, a fake runner, no worker ----

const { mock } = require('node:test');
const { world, SLUG } = require('./engine-world');
const baseState = require(path.join(engine, 'base-state'));
const workspace = require(path.join(engine, 'workspace'));

const ISSUE = 44;
const ISSUE_TESTS = Array.from({ length: 11 }, (_, i) => 'not ok ' + (i + 1) + ' - tests/t' + (i % 3) + '.test.js › case ' + i);
const CYCLE_CARD = { tests: { affected: 'npm test' } };
const TOKENS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];
const { testEnv } = require(path.join(engine, 'sandbox'));
const worker = require(path.join(engine, 'worker'));
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const lead = (sha) => 'On the engine\'s machine at ' + sha.slice(0, 7) + ': ';
const markerFor = (pr, sha) => '<!-- engine-fix-run widgets#' + pr + ' ' + sha.slice(0, 7) + ' -->';
const span = (text) => '  \u0060' + text + '\u0060';

// The repository failing at trunk with issue #44 open; the base copy a base run left at trunk; branches pushed to the bare origin.
function fixWorld(t, { failure = 'tests', tests = ISSUE_TESTS, card = CYCLE_CARD, prime = true } = {}) {
  const w = world(t);
  t.after(() => mock.restoreAll());
  w.trunk = w.sh(w.seed, 'rev-parse', 'HEAD');
  baseState.recordFailing(w.dir, SLUG, { failure, tests, base: w.trunk, issue: ISSUE, installTail: [] });
  w.copy = path.join(baseState.baseDirOf(w.dir, SLUG), 'work');
  if (prime) workspace.baseCopyAt({ exec: w.exec, github: w.github, slug: SLUG, baseDir: baseState.baseDirOf(w.dir, SLUG), baseRef: 'trunk', commit: w.trunk });
  // a branch from trunk holding the issue's test files and the extra files given, pushed -> its head
  w.branch = (name, extra = {}) => {
    w.sh(w.seed, 'checkout', '-B', name, 'trunk');
    fs.mkdirSync(path.join(w.seed, 'tests'), { recursive: true });
    for (const f of ['tests/t0.test.js', 'tests/t1.test.js', 'tests/t2.test.js']) fs.writeFileSync(path.join(w.seed, f), '// ' + f + '\n');
    for (const [f, text] of Object.entries(extra)) fs.writeFileSync(path.join(w.seed, f), text);
    w.sh(w.seed, 'add', '-A');
    w.sh(w.seed, 'commit', '--allow-empty', '-m', 'fix ' + Math.random());
    w.sh(w.seed, 'push', '-f', 'origin', name);
    const head = w.sh(w.seed, 'rev-parse', 'HEAD');
    w.sh(w.seed, 'checkout', 'trunk');
    return head;
  };
  w.pr = (number, branch, head, extra = {}) => ({ number, headRefName: branch, headSha: head, headRepo: SLUG, ...extra });
  w.closingPulls = { [ISSUE]: [] };
  w.cardReads = 0;
  w.said = [];
  w.installResult = { outcome: 'passed' };
  w.clockBreaks = false;
  const onceKeys = new Set();
  w.fx = () => ({
    sayOnce: (key, text) => { if (onceKeys.has(key)) return; onceKeys.add(key); w.said.push(text); },
    dir: w.dir, github: w.github, exec: (f, a, o) => w.exec(f, a, o), proc: { worker: { commandOutput: null, silence: null } }, signal: undefined,
    now: () => { if (w.clockBreaks) throw new Error('the clock broke'); return w.now; },
    scrub: pathScrubber(w.dir), account: 'primary',
    runTestCommand: w.testRunner, runInstallCommand: async () => w.installResult,
    openPackages: (outDir) => { const p = path.join(outDir, 'pk'); fs.mkdirSync(p, { recursive: true }); return { store: p, home: p, close: () => null }; },
    readCard: () => { w.cardReads++; return card; },
  });
  w.cycle = (ctx = w.fx()) => fixRun.cycle(ctx, { repo: SLUG, say: (l) => w.said.push(l) });
  w.rows = () => baseState.fixRunsOf(w.dir, SLUG);
  w.prComments = (pr) => w.comments.filter((c) => c.number === pr);
  w.copyAt = () => [w.sh(w.copy, 'rev-parse', 'HEAD'), w.sh(w.copy, 'rev-parse', 'HEAD^{tree}')];
  w.fetches = () => w.calls.filter((c) => c.file === 'git' && (c.args.includes('fetch') || c.args.includes('clone')));
  return w;
}
const failedRun = (lines) => ({ result: { outcome: 'failed', reason: null, code: 1, output: lines.join('\n') + '\n' } });
const ROW = (extra) => ({ issue: ISSUE, pr: 45, n: 11, install: false, outcome: 'passed', notRun: [], at: '2026-12-14T08:00:00.000Z', failing: [], k: 0, detail: null, commented: false, ...extra });

test('AC1.1/AC5.1: a branch of the repository closing the issue is run once and commented once across two cycles', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  assert.strictEqual(await w.cycle(), 'ran');
  assert.strictEqual(await w.cycle(), 'idle');
  assert.strictEqual(w.baseRuns.length, 1);
  assert.strictEqual(w.baseRuns[0].command, 'npm test tests/t0.test.js tests/t1.test.js tests/t2.test.js');
  const posted = w.prComments(45);
  assert.strictEqual(posted.length, 1);
  assert.strictEqual(posted[0].body, lead(head) + 'the 11 tests pass\n\n' + markerFor(45, head));
  assert.strictEqual(w.launchCount, 0);
  const [row] = w.rows();
  assert.deepStrictEqual([row.issue, row.pr, row.head, row.outcome, row.n, row.k, row.commented], [ISSUE, 45, head, 'passed', 11, 0, true]);
});

test('AC2.1: some still fail posts the failing form', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  const again = [ISSUE_TESTS[0], ISSUE_TESTS[4], ISSUE_TESTS[8]].map((l) => l.replace(/^not ok \d+/, 'not ok 9'));
  w.baseQueue.push(failedRun(again));
  await w.cycle();
  const [c] = w.prComments(45);
  const lines = c.body.split('\n');
  assert.strictEqual(lines[0], lead(head) + '3 of the 11 tests still fail');
  assert.deepStrictEqual(lines.slice(1, 4), again.map((l) => span(l.replace(/^not ok 9 - /, ''))));
  assert.strictEqual(lines[lines.length - 1], markerFor(45, head));
  const [row] = w.rows();
  assert.deepStrictEqual([row.outcome, row.k, row.failing, row.detail], ['failed', 3, again, null]);
});

test('AC3.1: a setup fault posts the could-not-run form', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', code: null, output: '', detail: 'the sandbox could not start' } });
  await w.cycle();
  const lines = w.prComments(45)[0].body.split('\n');
  assert.strictEqual(lines[0], lead(head) + 'the tests could not be run');
  assert.ok(lines[1].startsWith('  \u0060') && lines[1].includes('the sandbox could not start'), lines[1]);
  assert.strictEqual(w.rows()[0].outcome, 'setup');
});

test('AC4.1: a fork\'s pull request gets no run and no comment', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  const before = w.fetches().length;
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head, { headRepo: 'mallory/widgets' }), w.pr(46, 'fix-44', head, { headRepo: null }), w.pr(47, 'fix-44', head, { headRepo: undefined })];
  let ran = 0;
  const fx = w.fx();
  fx.runTestCommand = async (o) => { ran++; return w.testRunner(o); };
  assert.strictEqual(await w.cycle(fx), 'idle');
  assert.strictEqual(await w.cycle(fx), 'idle');
  assert.strictEqual(ran, 0);
  assert.strictEqual(w.comments.length, 0);
  assert.strictEqual(w.fetches().length, before, 'a fork\'s code is never fetched');
  assert.deepStrictEqual(w.rows(), []);
  for (const n of [45, 46, 47]) {
    assert.strictEqual(w.said.filter((l) => l === SLUG + ': pull request #' + n + ' comes from a fork; the engine leaves it alone').length, 1, String(n));
  }
});

test('AC10.1: a null head repository gets no run; ACME/Widgets gets a run', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head, { headRepo: null }), w.pr(46, 'fix-44', head, { headRepo: 'ACME/Widgets' })];
  await w.cycle();
  assert.strictEqual(w.baseRuns.length, 1);
  assert.deepStrictEqual(w.comments.map((c) => c.number), [46]);
});

test('AC5.2: a new head commit is run again', async (t) => {
  const w = fixWorld(t);
  const h1 = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', h1)];
  await w.cycle();
  const h2 = w.branch('fix-44', { 'b.txt': 'b\n' });
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', h2)];
  assert.strictEqual(await w.cycle(), 'ran');
  assert.strictEqual(w.baseRuns.length, 2);
  assert.deepStrictEqual(w.prComments(45).map((c) => c.body.split('\n').pop()), [markerFor(45, h1), markerFor(45, h2)]);
  assert.deepStrictEqual(w.rows().map((r) => [r.head, r.outcome, r.commented]), [[h1, 'passed', true], [h2, 'passed', true]]);
});

test('AC5.1: after an engine restart (a fresh cycle over the same folder) the same head is not run again', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  await w.cycle();
  const id = require.resolve(path.join(engine, 'fix-run'));
  const saved = require.cache[id];
  delete require.cache[id];
  const fresh = require(id);
  t.after(() => { require.cache[id] = saved; });
  assert.strictEqual(await fresh.cycle(w.fx(), { repo: SLUG, say: () => {} }), 'idle');
  assert.strictEqual(w.baseRuns.length, 1);
  assert.strictEqual(w.comments.length, 1);
});

test('AC6.1: a pull request that does not close the issue, or a repository whose base passes, gets no run', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls = { 99: [w.pr(45, 'fix-44', head)] };
  assert.strictEqual(await w.cycle(), 'idle');
  assert.strictEqual(w.baseRuns.length, 0);
  w.closingPulls = { [ISSUE]: [w.pr(45, 'fix-44', head)] };
  baseState.clearFailing(w.dir, SLUG);
  const gh = w.ghCalls;
  assert.strictEqual(await w.cycle(), 'idle');
  assert.strictEqual(w.ghCalls, gh, 'a passing base makes no GitHub call');
  assert.strictEqual(w.baseRuns.length, 0);
  assert.strictEqual(w.comments.length, 0);
  assert.strictEqual(w.cardReads, 0);
});

// AC7.1: four ends of a run, each with the runner leaving an untracked file in the copy
for (const [name, arrange, outcome] of [
  ['a pass', () => ({}), 'passed'],
  ['a failure', () => failedRun([ISSUE_TESTS[0]]), 'failed'],
  ['a setup fault', () => ({ result: { outcome: 'failed', reason: 'launch-error', code: null, output: '', detail: 'no sandbox' } }), 'setup'],
  ['a thrown error', (w) => ({ act: () => { w.clockBreaks = true; } }), 'running'],
]) {
  test('AC7.1: the fake launcher is never called, and the working copy is at its earlier commit and tree after ' + name, async (t) => {
    const w = fixWorld(t);
    const head = w.branch('fix-44');
    w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
    const earlier = w.copyAt();
    const q = arrange(w);
    const act = q.act;
    w.baseQueue.push({ ...q, act: (a) => { fs.writeFileSync(path.join(a.opts.workingCopy, 'stray.txt'), 'x'); assert.strictEqual(w.sh(a.opts.workingCopy, 'rev-parse', 'HEAD'), head); if (act) act(a); } });
    if (outcome === 'running') await assert.rejects(w.cycle(), /the clock broke/);
    else await w.cycle();
    w.clockBreaks = false;
    assert.strictEqual(w.baseRuns.length, 1);
    assert.strictEqual(w.launchCount, 0);
    assert.deepStrictEqual(w.copyAt(), earlier);
    assert.ok(!fs.existsSync(path.join(w.copy, 'stray.txt')));
    assert.strictEqual(w.rows()[0].outcome, outcome);
    assert.strictEqual(w.comments.length, outcome === 'running' ? 0 : 1);
  });
}

test('AC9.1: fixRuns holds one row per run with its outcome, kept after the base passes', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  w.now = Date.parse('2026-12-14T08:00:00.000Z');
  await w.cycle();
  baseState.clearFailing(w.dir, SLUG);
  assert.deepStrictEqual(w.rows(), [ROW({ head, commented: true })]);
});

test('AC12.1: a crash after the post and before commented gives no second comment after the restart', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  const real = baseState.recordFixRun;
  let killed = false;
  mock.method(baseState, 'recordFixRun', (...a) => {
    if (a[2].commented === true && !killed) { killed = true; throw new Error('killed between the post and its mark'); }
    return real(...a);
  });
  await assert.rejects(w.cycle(), /killed between/);
  assert.strictEqual(w.comments.length, 1);
  assert.deepStrictEqual(w.rows().map((r) => [r.outcome, r.commented]), [['passed', false]]);
  assert.strictEqual(await w.cycle(), 'idle');
  assert.strictEqual(w.comments.length, 1);
  assert.strictEqual(w.baseRuns.length, 1);
  assert.deepStrictEqual(w.rows().map((r) => [r.outcome, r.commented]), [['passed', true]]);
});

test('a marker posted by another account does not count: the engine\'s own comment is posted', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  baseState.recordFixRun(w.dir, SLUG, ROW({ head }));
  w.comments.push({ number: 45, body: 'spoof\n' + markerFor(45, head), id: 1, login: 'mallory', type: 'User' });
  await w.cycle();
  assert.strictEqual(w.prComments(45).filter((c) => c.login === 'engine-bot').length, 1);
  assert.strictEqual(w.rows()[0].commented, true);
});

test('a post that failed is posted on the next cycle', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  w.commentsDown = true;
  assert.strictEqual(await w.cycle(), 'ran');
  assert.strictEqual(w.comments.length, 0);
  assert.strictEqual(w.rows()[0].commented, false);
  assert.ok(w.said.some((l) => l.startsWith(SLUG + ': the fix-run comment on #45 could not be posted (') && l.endsWith('); tried again next cycle')), w.said.join('\n'));
  w.commentsDown = false;
  await w.cycle();
  assert.strictEqual(w.comments.length, 1);
  assert.strictEqual(w.baseRuns.length, 1);
  assert.strictEqual(w.rows()[0].commented, true);
});

test('an interrupted run leaves the row running and is run again', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  w.baseQueue.push({ result: { outcome: 'interrupted', reason: 'pause' } });
  assert.strictEqual(await w.cycle(), 'interrupted');
  assert.deepStrictEqual(w.rows().map((r) => [r.outcome, r.commented]), [['running', false]]);
  assert.strictEqual(w.comments.length, 0);
  assert.strictEqual(await w.cycle(), 'ran');
  assert.strictEqual(w.baseRuns.length, 2);
  assert.strictEqual(w.comments.length, 1);
  assert.deepStrictEqual(w.rows().map((r) => r.outcome), ['passed']);
});

test('a running row of an older head is dropped, never commented', async (t) => {
  const w = fixWorld(t);
  const old = 'c'.repeat(40);
  baseState.recordFixRun(w.dir, SLUG, ROW({ head: old, outcome: 'running', k: null }));
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  await w.cycle();
  assert.deepStrictEqual(w.rows().map((r) => r.head), [head]);
  assert.deepStrictEqual(w.comments.map((c) => c.body.split('\n').pop()), [markerFor(45, head)]);
});

test('an install that fails at the head of a tests-failing issue posts the could-not-run form with the install\'s last line', async (t) => {
  const w = fixWorld(t, { card: { tests: { affected: 'npm test', install: 'npm ci' } } });
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  w.installResult = { outcome: 'failed', code: 1, output: 'resolving\nnpm ERR! missing left-pad' };
  await w.cycle();
  assert.strictEqual(w.baseRuns.length, 0, 'the tests were never run');
  const lines = w.prComments(45)[0].body.split('\n');
  assert.strictEqual(lines[0], lead(head) + 'the tests could not be run');
  assert.strictEqual(lines[1], span('npm ERR! missing left-pad'));
  assert.deepStrictEqual([w.rows()[0].outcome, w.rows()[0].install], ['setup', false]);
});

test('an install-failing issue whose install still fails at the head posts the install form', async (t) => {
  const w = fixWorld(t, { failure: 'install', tests: [], card: { tests: { affected: 'npm test', baseline: 'npm test -- --full', install: 'npm ci' } } });
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  w.installResult = { outcome: 'failed', code: 1, output: 'npm ERR! still broken' };
  await w.cycle();
  const lines = w.prComments(45)[0].body.split('\n');
  assert.deepStrictEqual(lines.slice(0, 2), [lead(head) + 'the install step still fails', span('npm ERR! still broken')]);
  assert.deepStrictEqual([w.rows()[0].outcome, w.rows()[0].install], ['failed', true]);
});

test('a head that moved before the fetch posts the could-not-run form', async (t) => {
  const w = fixWorld(t);
  const gone = w.branch('fix-44');
  w.sh(w.seed, 'checkout', '-B', 'fix-44', 'trunk');
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'replaced');
  w.sh(w.seed, 'push', '-f', 'origin', 'fix-44');
  w.sh(w.seed, 'checkout', 'trunk');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', gone)];
  await w.cycle();
  assert.strictEqual(w.baseRuns.length, 0);
  const lines = w.prComments(45)[0].body.split('\n');
  assert.strictEqual(lines[0], lead(gone) + 'the tests could not be run');
  assert.ok(lines[1].includes(gone.slice(0, 7)), lines[1]);
  assert.deepStrictEqual(w.rows().map((r) => [r.head, r.outcome, r.commented]), [[gone, 'setup', true]], 'a lost head is a verdict: it is not run again');
});

// A fetch or a clone that failed says nothing about the head: no row, no comment, one printed line, and the next cycle tries again.
for (const [code, prime, git, verb] of [['fetch-failed', true, 'fetch', 'fetched'], ['clone-failed', false, 'clone', 'cloned']]) {
  test(`a ${code} run posts nothing, keeps no row, is said once and runs again next cycle`, async (t) => {
    const w = fixWorld(t, { prime });
    const head = w.branch('fix-44');
    w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
    let broken = true;
    const fx = w.fx();
    fx.exec = (f, a, o) => (broken && f === 'git' && a.includes(git) ? { code: 128, signal: null, stdout: '', stderr: 'fatal: unable to access the remote', error: null } : w.exec(f, a, o));
    assert.strictEqual(await w.cycle(fx), 'idle');
    assert.strictEqual(await w.cycle(fx), 'idle');
    assert.strictEqual(w.baseRuns.length, 0);
    assert.strictEqual(w.comments.length, 0);
    assert.deepStrictEqual(w.rows(), []);
    assert.strictEqual(w.said.length, 1, w.said.join('\n'));
    assert.ok(w.said[0].startsWith(SLUG + ': pull request #45 at ' + head.slice(0, 7) + ' could not be ' + verb + ' ('), w.said[0]);
    assert.ok(w.said[0].endsWith('; its tests are tried again next cycle'), w.said[0]);
    broken = false;
    assert.strictEqual(await w.cycle(fx), 'idle', 'two faults in a row: the closing pull requests are not read for a minute');
    w.now += 60 * 1000;
    assert.strictEqual(await w.cycle(fx), 'ran');
    assert.strictEqual(w.baseRuns.length, 1);
    assert.deepStrictEqual(w.prComments(45).map((c) => c.body.split('\n')[0]), [lead(head) + 'the 11 tests pass']);
    assert.deepStrictEqual(w.rows().map((r) => [r.head, r.outcome, r.commented]), [[head, 'passed', true]]);
  });
}

test('with no open issue a row left running by a crash is dropped, never commented; a finished row is kept', async (t) => {
  for (const leave of ['cleared', 'no issue']) {
    const w = fixWorld(t);
    baseState.recordFixRun(w.dir, SLUG, ROW({ head: 'c'.repeat(40), outcome: 'running', k: null }));
    baseState.recordFixRun(w.dir, SLUG, ROW({ head: 'd'.repeat(40), commented: true }));
    if (leave === 'cleared') baseState.clearFailing(w.dir, SLUG);
    else baseState.recordFailing(w.dir, SLUG, { failure: 'tests', tests: ISSUE_TESTS, base: w.trunk, issue: null, installTail: [] });
    assert.strictEqual(await w.cycle(), 'idle', leave);
    assert.deepStrictEqual(w.rows().map((r) => [r.head, r.outcome]), [['d'.repeat(40), 'passed']], leave);
    assert.strictEqual(w.comments.length, 0, leave);
  }
});

test('a pull request whose fetch fails does not stop the next one from being run and commented in the same cycle', async (t) => {
  const w = fixWorld(t);
  const h1 = w.branch('fix-44');
  const h2 = w.branch('fix-46', { 'b.txt': 'b\n' });
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', h1), w.pr(46, 'fix-46', h2)];
  const fx = w.fx();
  fx.exec = (f, a, o) => (f === 'git' && a.includes('fetch') && a.some((x) => String(x).includes('fix-44')) ? { code: 128, signal: null, stdout: '', stderr: 'fatal: unable to access the remote', error: null } : w.exec(f, a, o));
  assert.strictEqual(await w.cycle(fx), 'ran');
  assert.strictEqual(w.comments.length, 1);
  assert.deepStrictEqual(w.prComments(46).map((c) => c.body.split('\n').pop()), [markerFor(46, h2)]);
  assert.deepStrictEqual(w.rows().map((r) => [r.pr, r.head, r.outcome]), [[46, h2, 'passed']]);
});

test('a row left running under an older issue is dropped while a newer issue is open; a finished one is kept', async (t) => {
  const w = fixWorld(t);
  baseState.recordFixRun(w.dir, SLUG, ROW({ issue: 43, head: 'c'.repeat(40), outcome: 'running', k: null }));
  baseState.recordFixRun(w.dir, SLUG, ROW({ issue: 43, head: 'd'.repeat(40), commented: true }));
  assert.strictEqual(await w.cycle(), 'idle');
  assert.deepStrictEqual(w.rows().map((r) => [r.issue, r.head, r.outcome]), [[43, 'd'.repeat(40), 'passed']]);
  assert.strictEqual(w.comments.length, 0);
});

test('no runnable test file at the head posts the could-not-run form naming each file not run', async (t) => {
  const w = fixWorld(t, { tests: ['not ok 1 - tests/gone.test.js › a'] });
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  await w.cycle();
  assert.strictEqual(w.baseRuns.length, 0);
  const lines = w.prComments(45)[0].body.split('\n');
  assert.deepStrictEqual(lines.slice(0, 3), [lead(head) + 'the tests could not be run', span('none of the issue\'s test files can be run here'), '  not run here: \u0060tests/gone.test.js\u0060']);
});

test('a WorkspaceError thrown by the run becomes the could-not-run form; any other error reaches the loop with the row running', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  const m = mock.method(baseState, 'runBaseAt', async () => { throw new workspace.WorkspaceError('git-failed', 'the copy broke'); });
  await w.cycle();
  assert.ok(w.prComments(45)[0].body.includes('the copy broke'));
  assert.strictEqual(w.rows()[0].outcome, 'setup');
  const h2 = w.branch('fix-44', { 'c.txt': 'c\n' });
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', h2)];
  m.mock.mockImplementation(async () => { throw new Error('a bug'); });
  await assert.rejects(w.cycle(), /a bug/);
  assert.strictEqual(w.rows().find((r) => r.head === h2).outcome, 'running');
});

test('with no base copy yet the run clones it at the branch and nothing is put back', async (t) => {
  const w = fixWorld(t, { prime: false });
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  assert.strictEqual(await w.cycle(), 'ran');
  assert.strictEqual(w.baseRuns.length, 1);
  assert.strictEqual(w.copyAt()[0], head);
  assert.strictEqual(w.comments.length, 1);
  assert.deepStrictEqual(w.said, []);
});

test('cycle requires ctx.sayOnce: without it nothing is read or run', async (t) => {
  const w = fixWorld(t);
  const fx = w.fx();
  delete fx.sayOnce;
  await assert.rejects(w.cycle(fx), /sayOnce/);
  assert.strictEqual(w.baseRuns.length, 0);
});

test('an outcome with no detail posts the could-not-run form with a fallback detail, never an empty line', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  mock.method(baseState, 'runBaseAt', async () => ({ outcome: 'unrunnable', failure: null, tests: [], detail: null, endedAt: w.now }));
  await w.cycle();
  const lines = w.prComments(45)[0].body.split('\n');
  assert.deepStrictEqual(lines.slice(0, 2), [lead(head) + 'the tests could not be run', span('the test command could not be run')]);
  assert.strictEqual(w.rows()[0].detail, 'the test command could not be run');
});

test('AC8.2: an install-failing issue runs the card\'s base command alone, and a passing install and tests post the install form', async (t) => {
  const w = fixWorld(t, { failure: 'install', tests: [], card: { tests: { affected: 'npm test', baseline: 'npm test -- --full', install: 'npm ci' } } });
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  await w.cycle();
  assert.deepStrictEqual(w.baseRuns.map((o) => o.command), ['npm test -- --full']);
  assert.strictEqual(w.prComments(45)[0].body, lead(head) + 'the install step and the tests pass\n\n' + markerFor(45, head));
  assert.deepStrictEqual([w.rows()[0].outcome, w.rows()[0].install], ['passed', true]);
});

test('a card that cannot be read: no run, one printed line, nothing recorded', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  const fx = w.fx();
  fx.readCard = () => { throw new Error('there is no project card'); };
  assert.strictEqual(await w.cycle(fx), 'idle');
  assert.strictEqual(await w.cycle(fx), 'idle');
  assert.strictEqual(w.baseRuns.length, 0);
  assert.deepStrictEqual(w.rows(), []);
  assert.deepStrictEqual(w.said, [SLUG + ': the project card could not be read (there is no project card); the fix\'s tests are not run this cycle']);
});

test('the closing pull requests that cannot be read: one printed line, no run', async (t) => {
  const w = fixWorld(t);
  w.refuse = { call: /^graphql$/, needs: null };
  assert.strictEqual(await w.cycle(), 'idle');
  assert.strictEqual(await w.cycle(), 'idle');
  assert.strictEqual(w.said.length, 1);
  assert.ok(w.said[0].startsWith(SLUG + ': the pull requests that close issue #44 could not be read (') && w.said[0].endsWith('); tried again next cycle'), w.said[0]);
  assert.strictEqual(w.cardReads, 0);
});

test('Proof(auth): the run sees no token in its env, and the only fetch of the pull request\'s code is workspace.js\'s fetch of its branch', { skip: process.platform === 'win32' && 'the sandbox path rules are POSIX' }, async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head), w.pr(46, 'fork-branch', head, { headRepo: 'mallory/widgets' })];
  const before = w.fetches().length;
  // the engine's own environment holds every token; the run goes through worker.js's real runTestCommand, whose spawn is faked
  const saved = Object.fromEntries(TOKENS.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of TOKENS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
  for (const k of TOKENS) process.env[k] = 'tok_' + k;
  const handed = [];
  const spawned = [];
  const deps = {
    spawn: (file, args, opts) => {
      spawned.push({ args, env: opts.env });
      const child = Object.assign(new EventEmitter(), { pid: 4141 + spawned.length, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), unref: () => {} });
      setImmediate(() => { child.emit('exit', 0, null); child.stdout.end(); child.stderr.end(); child.emit('close', 0, null); });
      return child;
    },
    kill: () => {}, listProcesses: () => [], sandboxExecPresent: () => true,
    toolchain: { lookup: () => null, realpath: (p) => p, firstLine: () => '', isExecutable: () => false },
  };
  const fx = w.fx();
  fx.proc = require(path.join(engine, 'shapes')).loadProcess(); // the loop's own ctx.proc
  fx.runTestCommand = (o) => { handed.push(o); return worker.runTestCommand({ ...o, platform: 'darwin' }, deps); };
  assert.strictEqual(await w.cycle(fx), 'ran');
  assert.strictEqual(handed.length, 1);
  // no env of its own: the runner builds the command's environment from the engine's, with sandbox.js's testEnv
  for (const o of handed) assert.ok(!('env' in o), 'runTestCommand was handed an env: ' + JSON.stringify(o.env));
  const command = spawned.find((s) => s.args.at(-1) === 'npm test tests/t0.test.js tests/t1.test.js tests/t2.test.js');
  assert.ok(command, JSON.stringify(spawned.map((s) => s.args.at(-1))));
  for (const s of spawned) for (const k of TOKENS) assert.ok(!(k in s.env), k + ' reached ' + s.args.at(-1));
  assert.deepStrictEqual(command.env, testEnv(process.env, { tmpDir: command.env.TMPDIR }));
  assert.deepStrictEqual(w.prComments(45).map((c) => c.body.split('\n')[0]), [lead(head) + 'the 11 tests pass']);
  const fetched = w.fetches().slice(before);
  assert.strictEqual(fetched.length, 1);
  assert.ok(fetched[0].args.includes('fetch') && fetched[0].args.includes('+refs/heads/fix-44:refs/remotes/origin/fix-44'), fetched[0].args.join(' '));
  assert.ok(!w.calls.some((c) => c.args.some((a) => String(a).includes('fork-branch'))));
});

test('hasWork: idle, an open issue, a finished row not yet commented, a running row', () => {
  const dir = scratch('fix-run-work-');
  const base = { base: 'a'.repeat(40), failure: 'tests', tests: ['not ok 1 - x'], installTail: [] };
  assert.strictEqual(fixRun.hasWork(dir, 'o/r'), false, 'idle');
  baseState.recordFailing(dir, 'o/r', base);
  assert.strictEqual(fixRun.hasWork(dir, 'o/r'), false, 'failing with no issue filed yet');
  baseState.recordFailing(dir, 'o/r', { ...base, issue: 8 });
  assert.strictEqual(fixRun.hasWork(dir, 'o/r'), true, 'an open issue');
  const other = scratch('fix-run-work-');
  const finished = { issue: 8, pr: 45, head: HEAD, outcome: 'failed', notRun: [], at: '2026-12-14T08:00:00.000Z', failing: [], n: 1, k: 1, install: false, detail: '', commented: false };
  assert.ok(baseState.recordFixRun(other, 'o/r', finished));
  assert.strictEqual(fixRun.hasWork(other, 'o/r'), true, 'a finished row not yet commented, no failing state');
  assert.ok(baseState.recordFixRun(other, 'o/r', { ...finished, commented: true }));
  assert.strictEqual(fixRun.hasWork(other, 'o/r'), false, 'a commented row');
  assert.ok(baseState.recordFixRun(other, 'o/r', { ...finished, outcome: 'running' }));
  assert.strictEqual(fixRun.hasWork(other, 'o/r'), true, 'a row a crash left running with no issue open: cycle drops it');
});

test('hasWork writes nothing: a stale running row is left for cycle to drop, bases.json byte-identical', async (t) => {
  const w = fixWorld(t);
  baseState.recordFixRun(w.dir, SLUG, ROW({ issue: 43, head: 'c'.repeat(40), outcome: 'running', k: null }));
  baseState.recordFixRun(w.dir, SLUG, ROW({ head: 'd'.repeat(40), outcome: 'running', k: null }));
  baseState.clearFailing(w.dir, SLUG);
  const file = path.join(w.dir, baseState.BASES_FILE);
  const bytes = fs.readFileSync(file);
  assert.strictEqual(fixRun.hasWork(w.dir, SLUG), true);
  assert.ok(fs.readFileSync(file).equals(bytes), 'hasWork wrote bases.json');
  assert.strictEqual(w.rows().length, 2);
  assert.strictEqual(await w.cycle(), 'idle');
  assert.deepStrictEqual(w.rows(), []);
  assert.strictEqual(fixRun.hasWork(w.dir, SLUG), false);
});

test('a bases.json that refuses the running row: not started, nothing run, nothing posted', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head), w.pr(46, 'fix-44', head)];
  const real = baseState.recordFixRun;
  mock.method(baseState, 'recordFixRun', (...a) => (a[2].outcome === 'running' ? false : real(...a)));
  assert.strictEqual(await w.cycle(), 'idle');
  assert.strictEqual(w.baseRuns.length, 0);
  assert.strictEqual(w.comments.length, 0);
  assert.deepStrictEqual(w.rows(), []);
  assert.strictEqual(w.fetches().filter((c) => c.args.some((a) => String(a).includes('fix-44'))).length, 0, 'the head is never fetched');
});

test('a bases.json that refuses the finished outcome: no comment, the row stays running and is run again next cycle', async (t) => {
  const w = fixWorld(t);
  const head = w.branch('fix-44');
  w.closingPulls[ISSUE] = [w.pr(45, 'fix-44', head)];
  const real = baseState.recordFixRun;
  const m = mock.method(baseState, 'recordFixRun', (...a) => (a[2].outcome !== 'running' ? false : real(...a)));
  assert.strictEqual(await w.cycle(), 'ran');
  assert.strictEqual(w.baseRuns.length, 1);
  assert.strictEqual(w.comments.length, 0);
  assert.deepStrictEqual(w.rows().map((r) => [r.head, r.outcome, r.commented]), [[head, 'running', false]]);
  m.mock.restore();
  assert.strictEqual(await w.cycle(), 'ran');
  assert.strictEqual(w.baseRuns.length, 2);
  assert.deepStrictEqual(w.prComments(45).map((c) => c.body.split('\n')[0]), [lead(head) + 'the 11 tests pass']);
  assert.deepStrictEqual(w.rows().map((r) => [r.head, r.outcome, r.commented]), [[head, 'passed', true]]);
});

test('closing pull requests that keep failing to read back off: next cycle, then 1 min, 2 min; a good read clears it', async (t) => {
  const w = fixWorld(t);
  w.refuse = { call: /^graphql$/, needs: null };
  const reads = [];
  const at = async (ms) => { w.now += ms; const g = w.ghCalls; await w.cycle(); reads.push(w.ghCalls - g); };
  await at(0); // fault 1: tried again the next cycle
  await at(30000); // fault 2: not read for a minute
  await at(30000);
  await at(30000); // fault 3: not read for two minutes
  await at(60000);
  await at(60000); // fault 4
  assert.deepStrictEqual(reads, [1, 1, 0, 1, 0, 1]);
  w.refuse = null;
  await at(4 * 60000); // read; it clears the backoff
  w.refuse = { call: /^graphql$/, needs: null };
  await at(30000); // a fault after a good read is tried again the next cycle
  await at(30000);
  assert.deepStrictEqual(reads.slice(6), [1, 1, 1]);
});
