'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const measure = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'test-cost', 'measure.js'));
const { RERAISE_STATUSES, findPosixShell, prepare, parseTimes, collect, sumCosts } = measure;

const GOOD = '0m0.002s 0m0.003s\n1m2.345s 0m0.012s\n';
const SHELL = () => '/bin/sh';

test('parseTimes accepts a comma decimal separator (bash 4+ in a da_DK locale)', () => {
  assert.deepEqual(parseTimes('0m0,006s 0m0,004s\n1m2,345s 0m0,012s\n'), { cpuUserMs: 62345, cpuSystemMs: 12 });
});

test('parseTimes reads the children line', () => {
  assert.deepEqual(parseTimes(GOOD), { cpuUserMs: 62345, cpuSystemMs: 12 });
});

test('parseTimes handles dash two-decimal output and rounds to ms', () => {
  assert.deepEqual(parseTimes('0m0.00s 0m0.00s\n0m1.25s 0m0.07s\n'), { cpuUserMs: 1250, cpuSystemMs: 70 });
  assert.deepEqual(parseTimes('0m0s 0m0s\n0m0.0004s 0m0.0006s\n'), { cpuUserMs: 0, cpuSystemMs: 1 });
});

test('parseTimes returns null for empty, garbage, or short input', () => {
  assert.equal(parseTimes(''), null);
  assert.equal(parseTimes('garbage'), null);
  assert.equal(parseTimes('0m0.002s 0m0.003s\n'), null);
  assert.equal(parseTimes('0m0.002s 0m0.003s\nfoo bar\n'), null);
  assert.equal(parseTimes(undefined), null);
});

test('findPosixShell: win32 is never found, posix needs /bin/sh to exist', () => {
  assert.equal(findPosixShell({ platform: 'win32', exists: () => true }), null);
  assert.equal(findPosixShell({ platform: 'linux', exists: () => true }), '/bin/sh');
  assert.equal(findPosixShell({ platform: 'linux', exists: () => false }), null);
  assert.equal(findPosixShell({ platform: 'darwin', exists: (p) => p === '/bin/sh' }), '/bin/sh');
});

test('prepare: no shell -> unavailable; win32 is never rewrapped', () => {
  assert.deepEqual(prepare('echo hi', { timesFile: '/t', platform: 'linux', findShell: () => null }), {
    unavailable: 'no POSIX shell',
  });
  assert.deepEqual(prepare('echo hi', { timesFile: '/t', platform: 'win32', findShell: SHELL }), {
    unavailable: 'no POSIX shell',
  });
});

test('prepare: exact wrapper string, closing paren on its own line, twelve-status re-raise', () => {
  const p = prepare('echo hi # c', { timesFile: '/tmp/t.times', platform: 'linux', findShell: SHELL });
  assert.equal(
    p.command,
    "( echo hi # c\n); __ct_s=$?; command times 2>/dev/null > '/tmp/t.times'; " +
      'case $__ct_s in 129|130|131|132|133|134|136|137|139|141|142|143) kill -$((__ct_s-128)) $$;; esac; ' +
      'exit $__ct_s',
  );
  assert.equal(p.timesFile, '/tmp/t.times');
  assert.deepEqual([...RERAISE_STATUSES], [129, 130, 131, 132, 133, 134, 136, 137, 139, 141, 142, 143]);
});

test('prepare: a single quote in timesFile is escaped', () => {
  const p = prepare('true', { timesFile: "/tmp/it's/t", platform: 'linux', findShell: SHELL });
  assert.ok(p.command.includes("times 2>/dev/null > '/tmp/it'\\''s/t'; "));
});

test('collect: timed out -> killed', () => {
  const r = collect({ timesFile: '/t' }, { exitCode: null, timedOut: true, readFile: () => GOOD });
  assert.deepEqual(r, { unavailable: 'killed' });
});

test('collect: null exit with unreadable or empty file -> killed', () => {
  const thrower = () => {
    throw new Error('ENOENT');
  };
  assert.deepEqual(collect({ timesFile: '/t' }, { exitCode: null, readFile: thrower }), { unavailable: 'killed' });
  assert.deepEqual(collect({ timesFile: '/t' }, { exitCode: null, readFile: () => '' }), { unavailable: 'killed' });
});

test('collect: null exit with good times text -> the numbers', () => {
  assert.deepEqual(collect({ timesFile: '/t' }, { exitCode: null, readFile: () => GOOD }), {
    cpuUserMs: 62345,
    cpuSystemMs: 12,
  });
});

test('collect: spawn error -> spawn failed', () => {
  assert.deepEqual(
    collect({ timesFile: '/t' }, { exitCode: null, spawnError: new Error('x'), readFile: () => GOOD }),
    { unavailable: 'spawn failed' },
  );
});

test('collect: numeric exit with empty file -> unreadable; good text -> numbers', () => {
  assert.deepEqual(collect({ timesFile: '/t' }, { exitCode: 0, readFile: () => '' }), { unavailable: 'unreadable' });
  assert.deepEqual(collect({ timesFile: '/t' }, { exitCode: 1, readFile: () => GOOD }), {
    cpuUserMs: 62345,
    cpuSystemMs: 12,
  });
});

test('collect reads the path from prepared.timesFile', () => {
  let seen;
  collect({ timesFile: '/x/y' }, { exitCode: 0, readFile: (p) => ((seen = p), GOOD) });
  assert.equal(seen, '/x/y');
});

test('sumCosts: sums, first unavailable wins, empty and null -> null', () => {
  const a = { cpuUserMs: 10, cpuSystemMs: 1 };
  const b = { cpuUserMs: 5, cpuSystemMs: 2 };
  assert.deepEqual(sumCosts([a, b]), { cpuUserMs: 15, cpuSystemMs: 3 });
  assert.deepEqual(sumCosts([a, { unavailable: 'killed' }, { unavailable: 'unreadable' }]), { unavailable: 'killed' });
  assert.deepEqual(sumCosts([null, a, undefined]), a);
  assert.equal(sumCosts([]), null);
  assert.equal(sumCosts([null]), null);
});

test('collect: a prepared object that is unavailable is returned unchanged (#6627)', () => {
  const p = { unavailable: 'no POSIX shell' };
  assert.strictEqual(collect(p, { exitCode: 0, readFile: () => GOOD }), p);
});
