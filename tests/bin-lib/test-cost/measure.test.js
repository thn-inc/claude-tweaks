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
    processStarts: null,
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
    processStarts: null,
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
  assert.deepEqual(sumCosts([a, b]), { cpuUserMs: 15, cpuSystemMs: 3, processStarts: null });
  assert.deepEqual(sumCosts([a, { unavailable: 'killed' }, { unavailable: 'unreadable' }]), { unavailable: 'killed' });
  assert.deepEqual(sumCosts([null, a, undefined]), { ...a, processStarts: null });
  assert.equal(sumCosts([]), null);
  assert.equal(sumCosts([null]), null);
});

test('collect: a prepared object that is unavailable is returned unchanged (#6627)', () => {
  const p = { unavailable: 'no POSIX shell' };
  assert.strictEqual(collect(p, { exitCode: 0, readFile: () => GOOD }), p);
});

// --- process-start counter (#6628) ---

const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const SKIP = process.platform === 'win32' ? 'POSIX-only counter' : false;
const SCRUB = ['CT_COST_DIR', 'CT_COST_FILES', 'CT_COST_FILE', 'CT_COST_SEEN', 'CT_COST_GIT', 'GIT_TRACE2_EVENT'];
function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of SCRUB) delete env[k];
  delete env.NODE_OPTIONS;
  return { ...env, ...extra };
}
function tmp(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-measure-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const readText = (p) => fs.readFileSync(p, 'utf8');

// One node runner starting one `node <file>` per fixture file; file a starts three git and two node children.
function fixtureCommand(d) {
  const a = path.join(d, 'a.test.js');
  const b = path.join(d, 'b.test.js');
  fs.writeFileSync(a, `const cp = require('node:child_process'); const o = { windowsHide: true, stdio: 'ignore' };
for (let i = 0; i < 3; i++) cp.spawnSync('git', ['version'], o);
for (let i = 0; i < 2; i++) cp.spawnSync(process.execPath, ['-e', ''], o);
`);
  fs.writeFileSync(b, '');
  const runner = path.join(d, 'runner.js');
  fs.writeFileSync(runner, `const cp = require('node:child_process');
for (const f of [${JSON.stringify(a)}, ${JSON.stringify(b)}]) cp.spawnSync(process.execPath, [f], { windowsHide: true });
`);
  return { a, b, command: `"${process.execPath}" "${runner}"` };
}

test('AC1.1 (end to end): prepare/collect returns processStarts and perFile for the fixture runner', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const f = fixtureCommand(d);
  const prepared = prepare(f.command, {
    timesFile: path.join(d, 'times'), env: cleanEnv(), files: [f.a, f.b], root: d, enabled: true,
  });
  assert.ok(prepared.run && prepared.run.active);
  assert.ok(fs.existsSync(prepared.run.runDir));
  const r = spawnSync('/bin/sh', ['-c', prepared.command], { env: prepared.env, windowsHide: true });
  assert.equal(r.status, 0, String(r.stderr));
  const cost = collect(prepared, { exitCode: r.status, readFile: readText });
  assert.equal(typeof cost.cpuUserMs, 'number');
  // runner + a + b + a's two node children + a's three git
  assert.equal(cost.processStarts, 8);
  const pf = Object.fromEntries(cost.perFile.map((e) => [e.file, e]));
  assert.equal(pf['a.test.js'].processStarts, 6);
  assert.equal(pf['b.test.js'].processStarts, 1);
  assert.equal(fs.existsSync(prepared.run.runDir), false);
});

test('AC5.1: enabled false — collect returns processStarts null and no perFile key, and the prepared env equals the input', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const env = cleanEnv({ NODE_OPTIONS: '--max-old-space-size=100' });
  // os.tmpdir() follows TMPDIR: point it at an empty folder to see whether the call makes any run folder
  const savedTmp = process.env.TMPDIR;
  const probeTmp = tmp(t);
  process.env.TMPDIR = probeTmp;
  let prepared;
  try {
    prepared = prepare('true', { timesFile: path.join(d, 'times'), env, files: [], root: d, enabled: false });
  } finally {
    if (savedTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = savedTmp;
  }
  assert.deepEqual(fs.readdirSync(probeTmp), [], 'no ct-cost-* folder was made');
  assert.equal(prepared.run.active, false);
  assert.deepEqual(prepared.env, env);
  const r = spawnSync('/bin/sh', ['-c', prepared.command], { env: prepared.env, windowsHide: true });
  const cost = collect(prepared, { exitCode: r.status, readFile: readText });
  assert.equal(cost.processStarts, null);
  assert.equal('perFile' in cost, false);
  assert.equal(typeof cost.cpuUserMs, 'number');
});

for (const sig of ['TERM', 'INT']) {
  test(`AC4.1 (signal path): a command killed by SIG${sig} leaves no ct-cost-* run folder`, { skip: SKIP }, (t) => {
    const d = tmp(t);
    const prepared = prepare(`/bin/sh -c 'kill -${sig} $$'`, {
      timesFile: path.join(d, 'times'), env: cleanEnv(), files: [], root: d, enabled: true,
    });
    const { runDir } = prepared.run;
    assert.ok(fs.existsSync(runDir));
    const r = spawnSync('/bin/sh', ['-c', prepared.command], { env: prepared.env, windowsHide: true });
    assert.equal(r.status, null);
    assert.equal(r.signal, `SIG${sig}`);
    const cost = collect(prepared, { exitCode: r.status, readFile: readText });
    assert.equal(typeof cost.cpuUserMs, 'number');
    assert.equal(fs.existsSync(runDir), false);
  });
}

test('AC4.1: a failing run (non-zero exit, readable times) removes the folder through collect and still counts', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const prepared = prepare('exit 3', { timesFile: path.join(d, 'times'), env: cleanEnv(), files: [], root: d, enabled: true });
  const { runDir } = prepared.run;
  const r = spawnSync('/bin/sh', ['-c', prepared.command], { env: prepared.env, windowsHide: true });
  assert.equal(r.status, 3);
  const cost = collect(prepared, { exitCode: r.status, readFile: readText });
  assert.equal(typeof cost.cpuUserMs, 'number');
  assert.equal(typeof cost.processStarts, 'number');
  assert.equal(fs.existsSync(runDir), false);
});

test('collect removes the run folder when the check was killed too (unavailable result, no counts)', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const prepared = prepare('true', { timesFile: path.join(d, 'times'), env: cleanEnv(), files: [], root: d, enabled: true });
  const { runDir } = prepared.run;
  for (const opts of [{ timedOut: true }, { spawnError: new Error('x') }, { exitCode: null, readFile: () => '' }]) {
    const res = collect(prepared, { readFile: readText, ...opts });
    assert.equal(typeof res.unavailable, 'string');
    assert.equal('processStarts' in res, false);
  }
  assert.equal(fs.existsSync(runDir), false);
});

test('prepare without env starts no counter', { skip: SKIP }, () => {
  const prepared = prepare('true', { timesFile: '/t', platform: 'linux', findShell: SHELL, enabled: true });
  assert.equal('env' in prepared, false);
  assert.equal('run' in prepared, false);
  assert.equal(collect(prepared, { exitCode: 0, readFile: () => GOOD }).processStarts, null);
});

test('prepare on win32 starts no counter even with an env', () => {
  const p = prepare('true', { timesFile: '/t', platform: 'win32', findShell: SHELL, env: {}, enabled: true });
  assert.deepEqual(p, { unavailable: 'no POSIX shell' });
});

test('sumCosts sums processStarts only when every cost has one', () => {
  const a = { cpuUserMs: 10, cpuSystemMs: 1, processStarts: 4 };
  const b = { cpuUserMs: 5, cpuSystemMs: 2, processStarts: 6, perFile: [{ file: 'x', cpuMs: 1, processStarts: 1 }] };
  assert.deepEqual(sumCosts([a, b]), { cpuUserMs: 15, cpuSystemMs: 3, processStarts: 10 });
  assert.equal(sumCosts([a, { ...b, processStarts: null }]).processStarts, null);
  assert.equal(sumCosts([a, { cpuUserMs: 1, cpuSystemMs: 1 }]).processStarts, null);
});
