'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { rankAfterLaneWait, formatPickLine } = require('../../../plugin/bin/lib/dispatch/queue-pull');

const PICK = [{ number: 6801, facets: { priority: null }, createdAt: '2026-01-01T00:00:00Z' }];
const LANE_DEPS = { marker: 'lane' };

function harness({ readState, rankFromFiles, repositoryOf, appendClaimHeld, waitSeconds = 180 } = {}) {
  const clock = { t: 0 };
  const sleeps = [];
  const calls = [];
  const order = [];
  const appends = [];
  const ranks = [];
  const deps = {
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
  return { clock, sleeps, calls, order, appends, ranks, deps, run };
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
  const { appendClaimHeld } = require('../../../plugin/bin/lib/lane/state');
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
  assert.deepEqual(h.order, ['append', 'rank']);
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

test('Review Focus 3: a pick whose first record has no number prints pick: ?', () => {
  assert.equal(
    formatPickLine({ pick: [{}], held: { waitedMs: 5000, cleared: true, boundMs: 180000 } }),
    'pick: ?   (waited 5 s for the machine lane to clear)',
  );
});

test('Review Focus 5: a clock that steps back once still ends at the bound', () => {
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
