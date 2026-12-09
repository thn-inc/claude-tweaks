'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { spawnSync } = require('child_process');
const { rankAfterLaneWait, formatPickLine, sessionPaths } = require('../../../plugin/bin/lib/dispatch/queue-pull');
const cli = require('../../../plugin/bin/queue-pull.js');
const { readText } = require('../../helpers/read-skill');
const { gitRepo, linkedWorktreeOf } = require('../../helpers/git-fixtures');
const { ensureEntriesDir, repositoryOf } = require('../../../plugin/bin/lib/lane/paths');
const { writeEntry } = require('../../../plugin/bin/lib/lane/entries');
const { appendLine } = require('../../../plugin/bin/lib/lane/log');
const { writeMode } = require('../../../plugin/bin/lib/lane/mode');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');
const { laneCapacity } = require('../../../plugin/bin/lib/lane/queue');
const { appendClaimHeld } = require('../../../plugin/bin/lib/lane/state');

const PICK = [{ number: 6801, facets: { priority: null }, createdAt: '2026-01-01T00:00:00Z' }];
const LANE_DEPS = { marker: 'lane' };

function harness({ readState, rankFromFiles, repositoryOf, appendClaimHeld, waitSeconds = 180 } = {}) {
  const clock = { t: 0 };
  const sleeps = [];
  const calls = [];
  const order = [];
  const appends = [];
  const ranks = [];
  const empties = [];
  const deps = {
    emptyPickFile: (arg) => { empties.push(arg); order.push('empty'); },
    repositoryOf: repositoryOf || (() => ({ key: '/r/.git', repository: 'r', worktree: 'r', worktreeRoot: '/r' })),
    readState: (arg) => { calls.push({ ...arg }); return readState(arg, clock); },
    appendClaimHeld: (arg) => {
      appends.push(arg); order.push('append');
      return appendClaimHeld ? appendClaimHeld(arg) : { written: true };
    },
    rankFromFiles: (arg) => { ranks.push(arg); order.push('rank'); return rankFromFiles ? rankFromFiles(arg) : PICK; },
    now: () => clock.t,
    sleep: (ms) => {
      if (sleeps.length >= 10000) throw new Error('runaway wait loop: sleep called 10000 times without ending');
      sleeps.push(ms); clock.t += ms;
    },
    laneDeps: LANE_DEPS,
  };
  const run = () => rankAfterLaneWait({ sessionId: 's', priority: 'p', waitSeconds, cwd: '/r' }, deps);
  return { clock, sleeps, calls, order, appends, ranks, empties, deps, run };
}

const holdUntil = (ms) => (_a, clock) => ({ hold: clock.t < ms });

test('AC2.1 AC6.1: hold false on the first read — no sleep, no claim-held call, held null, formatPickLine null', () => {
  const answers = {
    'false': () => ({ hold: false }),
    throws: () => { throw new Error('lane gone'); },
    undefined: () => undefined,
    unavailable: () => ({ unavailable: 'x' }),
    'non-true hold': () => ({ hold: 'yes' }),
    empty: () => ({}),
    'hold false while congested': () => ({ hold: false, congested: true, mode: 'holding', repositoryHeavy: true }),
  };
  for (const [name, readState] of Object.entries(answers)) {
    const h = harness({ readState });
    const out = h.run();
    assert.equal(out.held, null, name);
    assert.deepEqual(out.pick, PICK, name);
    assert.equal(h.sleeps.length, 0, name);
    assert.equal(h.appends.length, 0, name);
    assert.equal(h.ranks.length, 1, name);
    assert.equal(formatPickLine(out), null, name);
  }
});

test('AC3.1 AC3.2 AC13.1: hold until 96 s — 97 reads, one per second, cleared at 96 s', () => {
  const h = harness({ readState: holdUntil(96000) });
  const out = h.run();
  assert.equal(h.calls.length, 97);
  h.calls.forEach((c, i) => {
    assert.deepEqual(Object.keys(c), ['repositoryKey', 'repository', 'now', 'deps']);
    assert.equal(c.now, i * 1000);
    assert.equal(c.deps, LANE_DEPS);
  });
  assert.ok(h.sleeps.every((s) => s <= 1000));
  assert.deepEqual(h.appends, [{ repository: 'r', repositoryKey: '/r/.git', waitedMs: 96000, cleared: true, deps: LANE_DEPS }]);
  assert.deepEqual(out.held, { waitedMs: 96000, cleared: true, boundMs: 180000 });
  assert.equal(formatPickLine(out), 'pick: #6801   (waited 96 s for the machine lane to clear)');
});

test('AC3.3: the claim-held call appends one lane log line', () => {
  const home = scratchDir('qp-wait-lane-');
  const laneDeps = { env: { CT_LANE_HOME: home }, hostname: 'mac.local', now: () => Date.parse('2026-12-20T10:00:00Z') };
  const h = harness({
    readState: holdUntil(96000),
    appendClaimHeld: (arg) => appendClaimHeld({ ...arg, deps: laneDeps }),
  });
  h.run();
  const dir = path.join(home, 'log');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  assert.equal(files.length, 1);
  const lines = fs.readFileSync(path.join(dir, files[0]), 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.length, 1);
  const rec = JSON.parse(lines[0]);
  assert.equal(rec.event, 'claim-held');
  assert.equal(rec.waitedMs, 96000);
  assert.equal(rec.cleared, true);
  assert.equal(rec.repositoryKey, '/r/.git');
});

test('AC4.1 AC4.2: hold forever with --wait-lane 180 — sleeps sum to exactly 180000, none above the time left', () => {
  const h = harness({ readState: () => ({ hold: true }) });
  const out = h.run();
  assert.equal(h.sleeps.reduce((a, b) => a + b, 0), 180000);
  let sum = 0;
  for (const s of h.sleeps) { assert.ok(s <= 180000 - sum); sum += s; }
  assert.deepEqual(out.held, { waitedMs: 180000, cleared: false, boundMs: 180000 });
  assert.equal(formatPickLine(out), 'pick: #6801   (the machine lane stayed congested for 3 min; claimed anyway)');
  assert.equal(h.appends.length, 1);
  assert.equal(h.appends[0].waitedMs, 180000);
  assert.equal(h.appends[0].cleared, false);
  assert.deepEqual(h.order, ['empty', 'append', 'rank']);
});

test('AC4.3: --wait-lane 90 prints 90 s', () => {
  const h = harness({ readState: () => ({ hold: true }), waitSeconds: 90 });
  assert.equal(formatPickLine(h.run()), 'pick: #6801   (the machine lane stayed congested for 90 s; claimed anyway)');
});

test('AC4.4: a wait that clears at 120 s prints 2 min', () => {
  const h = harness({ readState: holdUntil(120000) });
  assert.equal(formatPickLine(h.run()), 'pick: #6801   (waited 2 min for the machine lane to clear)');
});

test('AC5.1: a null pick prints pick: none with the same parenthesis', () => {
  const h = harness({ readState: holdUntil(96000), rankFromFiles: () => null });
  assert.equal(formatPickLine(h.run()), 'pick: none   (waited 96 s for the machine lane to clear)');
});

test('AC5.2: a ranking throw after a wait propagates and the claim-held call was already made', () => {
  const h = harness({
    readState: holdUntil(96000),
    rankFromFiles: () => { throw Object.assign(new Error('ENOENT groups'), { code: 'ENOENT' }); },
  });
  assert.throws(() => h.run(), { code: 'ENOENT' });
  assert.equal(h.appends.length, 1);
});

test('AC6.2: appendClaimHeld throwing or returning { written: false } still ranks', () => {
  const variants = {
    throws: () => { throw new Error('disk full'); },
    unwritten: () => ({ written: false }),
  };
  for (const [name, appendClaimHeld] of Object.entries(variants)) {
    const h = harness({ readState: holdUntil(96000), appendClaimHeld });
    const out = h.run();
    assert.equal(h.ranks.length, 1, name);
    assert.equal(out.held.cleared, true, name);
    assert.equal(formatPickLine(out), 'pick: #6801   (waited 96 s for the machine lane to clear)', name);
  }
});

test('AC11.1 AC11.2: a read that fails after the wait began ends it cleared', () => {
  const failures = {
    throws: () => { throw new Error('gone'); },
    undefined: () => undefined,
    unavailable: () => ({ unavailable: 'gone' }),
  };
  for (const [name, fail] of Object.entries(failures)) {
    const h = harness({ readState: (_a, clock) => (clock.t < 40000 ? { hold: true } : fail()) });
    const out = h.run();
    assert.equal(h.appends.length, 1, name);
    assert.equal(h.appends[0].waitedMs, 40000, name);
    assert.equal(h.appends[0].cleared, true, name);
    assert.equal(formatPickLine(out), 'pick: #6801   (waited 40 s for the machine lane to clear)', name);
  }
});

test('AC12.1: repositoryOf null — readState never called, nothing held', () => {
  const h = harness({
    repositoryOf: () => null,
    readState: () => assert.fail('readState must not be called'),
  });
  const out = h.run();
  assert.equal(out.held, null);
  assert.equal(h.sleeps.length, 0);
  assert.equal(h.appends.length, 0);
  assert.equal(h.calls.length, 0);
});

test('repositoryOf throws — counts as null: readState never called, ranked once, nothing held', () => {
  const h = harness({
    repositoryOf: () => { throw new Error('lane paths gone'); },
    readState: () => assert.fail('readState must not be called'),
  });
  const out = h.run();
  assert.equal(out.held, null);
  assert.equal(h.calls.length, 0);
  assert.equal(h.ranks.length, 1);
  assert.equal(h.sleeps.length, 0);
  assert.equal(h.appends.length, 0);
});

test('a pick whose first record has no number prints pick: ?', () => {
  assert.equal(
    formatPickLine({ pick: [{}], held: { waitedMs: 5000, cleared: true, boundMs: 180000 } }),
    'pick: ?   (waited 5 s for the machine lane to clear)',
  );
});

test('a clock that steps back once still ends at the bound', () => {
  let n = 0;
  const h = harness({ readState: () => ({ hold: true }), waitSeconds: 10 });
  h.deps.now = () => {
    n += 1;
    if (n === 3) h.clock.t -= 5000;
    return h.clock.t;
  };
  const out = h.run();
  assert.ok(h.sleeps.every((s) => s <= 1000));
  assert.equal(out.held.cleared, false);
  assert.ok(out.held.waitedMs >= 10000);
});

test('a clock that steps back below the start on a cleared wait never reports negative waitedMs', () => {
  const h = harness({ readState: (_a, clock) => ({ hold: clock.t < 2000 }) });
  let n = 0;
  h.deps.now = () => {
    n += 1;
    if (n === 6) h.clock.t = -5000; // the clearing read's elapsed computation, below the start
    return h.clock.t;
  };
  const out = h.run();
  assert.equal(out.held.cleared, true);
  assert.ok(out.held.waitedMs >= 0, String(out.held.waitedMs));
});

test('the pick file is emptied once, before the lane is first read, and with no repository too', () => {
  const h = harness({
    readState: (_a, clock) => {
      assert.deepEqual(h.empties, [{ sessionId: 's' }], 'the pick file must be emptied before the first read');
      return { hold: clock.t < 3000 };
    },
  });
  h.run();
  assert.deepEqual(h.empties, [{ sessionId: 's' }]);
  assert.equal(h.order[0], 'empty');
  const none = harness({ repositoryOf: () => null, readState: () => assert.fail('readState must not be called') });
  none.run();
  assert.deepEqual(none.order, ['empty', 'rank']);
});

// ---- the CLI (Task 2) ----
const ROOT = path.join(__dirname, '..', '..', '..');
const CLI_PATH = path.join(ROOT, 'plugin', 'bin', 'queue-pull.js');
const OTHER = { number: 6802, facets: { priority: null }, createdAt: '2026-02-01T00:00:00Z' };
const REPO = { key: '/r/.git', repository: 'r', worktree: 'r', worktreeRoot: '/r' };
let cliSession = 0;

function cliRun(argv, deps = {}) {
  const out = []; const err = [];
  const code = cli.run(argv, { stdout: (s) => out.push(s), stderr: (s) => err.push(s), ...deps });
  return { code, stdout: out.join(''), stderr: err.join('') };
}
const dropSession = (sessionId) => fs.rmSync(path.dirname(sessionPaths(sessionId)['dispatch-groups.json']), { recursive: true, force: true });
function withSession(fn) {
  const sessionId = `qp-wait-lane-${process.pid}-${cliSession += 1}`;
  try {
    return fn(sessionPaths(sessionId), sessionId);
  } finally {
    dropSession(sessionId);
  }
}
const fail = (name) => () => { throw new Error(`${name} must not be called`); };

test('AC1.1: --rank --wait-lane parses to a positive integer, absent otherwise', () => {
  assert.deepEqual(cli.parseArgs(['--rank', '--wait-lane', '180']), { mode: 'rank', transport: null, priority: null, inputs: {}, waitSeconds: 180 });
  assert.deepEqual(cli.parseArgs(['--rank', '--priority', 'high', '--wait-lane', '180']), { mode: 'rank', transport: null, priority: 'high', inputs: {}, waitSeconds: 180 });
  assert.deepEqual(cli.parseArgs(['--rank']), { mode: 'rank', transport: null, priority: null, inputs: {} });
  assert.equal('waitSeconds' in cli.parseArgs(['--rank']), false);
  assert.equal(cli.parseArgs(['--rank', '--wait-lane', '99999999999']).waitSeconds, 99999999999);
});

test('AC1.2 AC1.3: bad --wait-lane calls exit 1 with a queue-pull.js line and usage, and write no pick', () => withSession((paths, sessionId) => {
  const bad = [
    ['--transport', 'gh', '--wait-lane', '180'],
    ['--rank', '--wait-lane', '0'],
    ['--rank', '--wait-lane', '-5'],
    ['--rank', '--wait-lane', '1.5'],
    ['--rank', '--wait-lane', 'abc'],
    ['--rank', '--wait-lane', ''],
    ['--rank', '--wait-lane'],
    ['--rank', '--wait-lane', '180', '--wait-lane', '90'],
    ['--rank', '--wait-lane', '99999999999999999999'],
  ];
  for (const argv of bad) {
    fs.writeFileSync(paths['dispatch-next-pick.json'], 'stale');
    const r = cliRun(argv, { env: { CLAUDE_CODE_SESSION_ID: sessionId }, ghAvailable: () => true });
    assert.equal(r.code, 1, JSON.stringify(argv));
    assert.ok(r.stderr.startsWith('queue-pull.js: '), JSON.stringify(argv));
    assert.ok(r.stderr.includes('usage:'), JSON.stringify(argv));
    assert.equal(r.stdout, '', JSON.stringify(argv));
    assert.equal(fs.readFileSync(paths['dispatch-next-pick.json'], 'utf8'), 'stale', JSON.stringify(argv));
  }
}));

test('AC1.4: --help prints a USAGE containing --wait-lane', () => {
  const r = cliRun(['--help']);
  assert.equal(r.code, 0);
  assert.ok(r.stdout.includes('--wait-lane'));
  assert.equal(r.stdout, cli.USAGE);
});

test('AC2.2: hold false — same pick bytes as plain --rank, no sleep, no lane line, empty stdout, exit 0', () => withSession((paths, sessionId) => {
  fs.writeFileSync(paths['dispatch-groups.json'], JSON.stringify([PICK, [OTHER]]));
  const env = { CLAUDE_CODE_SESSION_ID: sessionId };
  assert.equal(cliRun(['--rank'], { env }).code, 0);
  const plain = fs.readFileSync(paths['dispatch-next-pick.json'], 'utf8');
  fs.rmSync(paths['dispatch-next-pick.json']);
  const r = cliRun(['--rank', '--wait-lane', '180'], {
    env, repositoryOf: () => REPO, readState: () => ({ hold: false }), appendClaimHeld: fail('appendClaimHeld'), sleep: fail('sleep'),
  });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
  assert.equal(fs.readFileSync(paths['dispatch-next-pick.json'], 'utf8'), plain);
}));

function fakeLane(readState) {
  const clock = { t: 0 };
  const appends = [];
  return {
    appends,
    deps: {
      repositoryOf: () => REPO,
      readState: (arg) => readState(arg, clock),
      appendClaimHeld: (arg) => { appends.push(arg); return { written: true }; },
      now: () => clock.t,
      sleep: (ms) => {
        if (clock.t > 1e7) throw new Error('runaway wait loop');
        clock.t += ms;
      },
    },
  };
}

test('AC3.4: the CLI prints exactly one pick: line after a 96-second wait', () => withSession((paths, sessionId) => {
  fs.writeFileSync(paths['dispatch-groups.json'], JSON.stringify([PICK]));
  const lane = fakeLane(holdUntil(96000));
  const r = cliRun(['--rank', '--wait-lane', '180'], { env: { CLAUDE_CODE_SESSION_ID: sessionId }, ...lane.deps });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'pick: #6801   (waited 96 s for the machine lane to clear)\n');
  assert.equal(r.stderr, '');
  assert.equal(lane.appends.length, 1);
}));

test('the CLI empties a stale pick file before the wait, so an interrupted wait never leaves an old pick', () => withSession((paths, sessionId) => {
  fs.writeFileSync(paths['dispatch-groups.json'], JSON.stringify([PICK]));
  fs.writeFileSync(paths['dispatch-next-pick.json'], JSON.stringify([OTHER]) + '\n');
  const seen = [];
  const lane = fakeLane((_a, clock) => {
    seen.push(fs.readFileSync(paths['dispatch-next-pick.json'], 'utf8'));
    return { hold: clock.t < 2000 };
  });
  const r = cliRun(['--rank', '--wait-lane', '180'], { env: { CLAUDE_CODE_SESSION_ID: sessionId }, ...lane.deps });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(seen.length >= 2);
  assert.ok(seen.every((s) => s === ''), JSON.stringify(seen));
  assert.equal(fs.readFileSync(paths['dispatch-next-pick.json'], 'utf8'), JSON.stringify(PICK) + '\n');
}));

test('AC5.3: a missing dispatch-groups.json after a wait exits 4 and the claim-held line was written', () => withSession((paths, sessionId) => {
  const lane = fakeLane(holdUntil(3000));
  const r = cliRun(['--rank', '--wait-lane', '180'], { env: { CLAUDE_CODE_SESSION_ID: sessionId }, ...lane.deps });
  assert.equal(r.code, 4);
  assert.ok(r.stderr.startsWith('queue-pull: '), r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(lane.appends.length, 1);
}));

test('AC6.3: readState throwing or returning nothing — exit 0, empty stdout, pick as plain --rank', () => withSession((paths, sessionId) => {
  fs.writeFileSync(paths['dispatch-groups.json'], JSON.stringify([PICK]));
  const env = { CLAUDE_CODE_SESSION_ID: sessionId };
  cliRun(['--rank'], { env });
  const plain = fs.readFileSync(paths['dispatch-next-pick.json'], 'utf8');
  for (const readState of [() => { throw new Error('gone'); }, () => undefined]) {
    fs.rmSync(paths['dispatch-next-pick.json']);
    const r = cliRun(['--rank', '--wait-lane', '180'], {
      env, repositoryOf: () => REPO, readState, appendClaimHeld: fail('appendClaimHeld'), sleep: fail('sleep'),
    });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
    assert.equal(fs.readFileSync(paths['dispatch-next-pick.json'], 'utf8'), plain);
  }
}));

test('AC7.1 AC7.2: a worktree and its main checkout pass the same repositoryKey', () => withSession((paths, sessionId) => {
  fs.writeFileSync(paths['dispatch-groups.json'], JSON.stringify([PICK]));
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const keys = [];
  for (const cwd of [main, wt]) {
    const r = cliRun(['--rank', '--wait-lane', '180'], {
      env: { CLAUDE_CODE_SESSION_ID: sessionId }, cwd,
      readState: (arg) => { keys.push(arg.repositoryKey); return { hold: false }; },
    });
    assert.equal(r.code, 0);
  }
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.equal(keys[0], fs.realpathSync(path.join(main, '.git')));
  assert.equal(repositoryOf(wt).key, repositoryOf(main).key);
}));

const iso = (ms) => new Date(ms).toISOString();
function laneFixture(mode, { ci = false, waitSeconds = 180 } = {}) {
  const base = scratchDir('qp-wait-lane-real-');
  const p = { home: path.join(base, 'home'), tmp: path.join(base, 'tmp'), slots: path.join(base, 'slots') };
  const cwd = gitRepo();
  const sessionId = `qp-wait-lane-real-${process.pid}-${cliSession += 1}`;
  const paths = sessionPaths(sessionId);
  try {
    fs.writeFileSync(paths['dispatch-groups.json'], JSON.stringify([PICK]));
    const now = Date.now();
    withLaneLock(p.home, () => writeMode(p.home, mode, now, { machine: 'mac', previous: 'off' }));
    writeEntry(ensureEntriesDir(p.tmp), {
      v: 1, id: `1000-${process.pid}-w1`, kind: 'call', state: 'waiting', pid: process.pid, shellPid: null,
      callId: 'toolu_1', sessionId: 's1', asker: 'main', agentId: null, repositoryKey: '/a/dispatch/.git', repository: 'dispatch',
      worktree: 'w', commands: ['test'], weight: 2 * laneCapacity(), waitBoundMs: 1000, askedAt: iso(now - 120000), startedAt: null, mode,
    });
    const repo = repositoryOf(cwd);
    appendLine(p.home, {
      event: 'run', askedAt: iso(now - 86400000), machine: 'mac', mode, repository: repo.repository, repositoryKey: repo.key,
      worktree: path.basename(cwd), asker: 'main', commands: ['test'], weight: 1, waitedMs: 0, wallMs: 360000, cpuMs: 1,
      perCommand: [], withRoom: true, startsDocker: false, ended: 'done',
    }, { now: () => now });
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k === 'CI' || k === 'CLAUDE_CODE_REMOTE' || k.startsWith('CT_LANE_')) delete env[k];
    Object.assign(env, { CT_LANE_HOME: p.home, CT_LANE_TMP: p.tmp, CT_TEST_SUITE_SLOT_DIR: p.slots, CLAUDE_CODE_SESSION_ID: sessionId });
    if (ci) env.CI = '1';
    const started = Date.now();
    const result = spawnSync(process.execPath, [CLI_PATH, '--rank', '--wait-lane', String(waitSeconds)], {
      cwd, env, encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL', windowsHide: true,
    });
    return { result, elapsed: Date.now() - started, home: p.home };
  } finally {
    dropSession(sessionId);
  }
}
function claimHeldLines(home) {
  const dir = path.join(home, 'log');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => l.includes('"event":"claim-held"')));
}
function assertReturnsAtOnce({ result, elapsed, home }) {
  assert.equal(result.status, 0, result.stderr);
  assert.ok(elapsed < 5000, `took ${elapsed} ms`);
  assert.equal(result.stdout, '');
  assert.deepEqual(claimHeldLines(home), []);
}

const SKIP_WIN = { skip: process.platform === 'win32' && 'the lane is off on Windows' };
test('AC8.1 AC8.2 AC8.3 AC8.4: a real --wait-lane 180 call returns at once when the lane is recording, off, or holding under CI', SKIP_WIN, () => {
  assertReturnsAtOnce(laneFixture('recording'));
  assertReturnsAtOnce(laneFixture('off'));
  assertReturnsAtOnce(laneFixture('holding', { ci: true }));
});

test('AC8 go-red control: the same fixture holding without CI does wait', SKIP_WIN, () => {
  const fx = laneFixture('holding', { waitSeconds: 2 });
  assert.throws(() => assertReturnsAtOnce(fx));
  assert.ok(fx.elapsed >= 1500, `took ${fx.elapsed} ms`);
  assert.match(fx.result.stdout, /^pick: #6801   \(the machine lane stayed congested for 2 s; claimed anyway\)\n$/);
  assert.equal(claimHeldLines(fx.home).length, 1);
});

test('AC10.1: docs/plugin-structure.md queue-pull command-reference line names --wait-lane <seconds>', () => {
  const lines = readText(path.join(ROOT, 'docs', 'plugin-structure.md')).split('\n');
  const line = lines.find((l) => l.startsWith('node plugin/bin/queue-pull.js'));
  assert.ok(line);
  const check = (l) => assert.ok(l.includes('--wait-lane <seconds>'));
  check(line);
  assert.throws(() => check(line.split('--wait-lane <seconds>').join('')));
});

test('Global constraint: --help and a plain --rank never load plugin/bin/lib/lane/', () => withSession((paths, sessionId) => {
  fs.writeFileSync(paths['dispatch-groups.json'], JSON.stringify([PICK]));
  const count = (extra) => {
    const script = `
      const path = require('path');
      const cli = require(${JSON.stringify(CLI_PATH)});
      const env = { CLAUDE_CODE_SESSION_ID: ${JSON.stringify(sessionId)} };
      const codes = [cli.run(['--help'], { stdout() {} }), cli.run(['--rank'], { stdout() {}, stderr() {}, env })];
      ${extra}
      const lane = Object.keys(require.cache).filter((k) => k.includes(path.join('lib', 'lane') + path.sep)).length;
      console.log(JSON.stringify({ codes, lane }));`;
    const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 20000, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const seen = JSON.parse(r.stdout.trim());
    assert.ok(seen.codes.length >= 2 && seen.codes.every((c) => c === 0), `exit codes ${JSON.stringify(seen.codes)}`);
    return seen.lane;
  };
  assert.equal(count(''), 0);
  assert.ok(count("codes.push(cli.run(['--rank', '--wait-lane', '1'], { stdout() {}, stderr() {}, env, sleep() {}, now: () => 0, readState: () => ({ hold: false }) }));") > 0);
}));
