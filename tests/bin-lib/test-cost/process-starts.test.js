'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MOD = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'test-cost', 'process-starts.js');
const { COUNTER_ENABLED, PRELOAD_PATH, OFF_RESULT, startRun, finishRun, removeActiveRuns } = require(MOD);
const SKIP = process.platform === 'win32' ? 'POSIX-only counter' : false;

const SCRUB = ['CT_COST_DIR', 'CT_COST_FILES', 'CT_COST_FILE', 'CT_COST_SEEN', 'CT_COST_GIT', 'GIT_TRACE2_EVENT'];
function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of SCRUB) delete env[k];
  delete env.NODE_OPTIONS;
  return { ...env, ...extra };
}
function tmp(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-pstarts-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const costFolders = (d) => fs.readdirSync(d).filter((n) => n.startsWith('ct-cost-'));

// A fixture runner (the run's root) that spawns one `node <file>` per fixture test file and logs each
// spawn it makes; file A starts three git and two node children and logs them too.
function fixture(t, { tmpdir, env, enabled = true, git, preloadPath }) {
  const d = tmp(t);
  const log = path.join(d, 'spawns.log');
  const a = path.join(d, 'a.test.js');
  const b = path.join(d, 'b.test.js');
  fs.writeFileSync(a, `const cp = require('node:child_process'); const fs = require('node:fs');
const o = { windowsHide: true, stdio: 'ignore' };
for (let i = 0; i < 3; i++) { cp.spawnSync('git', ['--version'], o); fs.appendFileSync(${JSON.stringify(log)}, 'git\\n'); }
for (let i = 0; i < 2; i++) { cp.spawnSync(process.execPath, ['-e', ''], o); fs.appendFileSync(${JSON.stringify(log)}, 'node\\n'); }
console.log(process.env.GIT_TRACE2_EVENT);
`);
  fs.writeFileSync(b, '');
  const runner = path.join(d, 'runner.js');
  fs.writeFileSync(runner, `const cp = require('node:child_process'); const fs = require('node:fs');
for (const f of [${JSON.stringify(a)}, ${JSON.stringify(b)}]) {
  const r = cp.spawnSync(process.execPath, [f], { encoding: 'utf8', windowsHide: true });
  fs.appendFileSync(${JSON.stringify(log)}, 'file\\n');
  if (f.endsWith('a.test.js')) fs.writeFileSync(${JSON.stringify(path.join(d, 'a.out'))}, r.stdout);
}
`);
  const run = startRun({ env, files: [a, b], root: d, enabled, tmpdir, git, preloadPath });
  const r = spawnSync(process.execPath, [runner], { env: run.env, windowsHide: true });
  assert.equal(r.status, 0, String(r.stderr));
  const spawned = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
  const aOut = fs.readFileSync(path.join(d, 'a.out'), 'utf8').trim();
  const kinds = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
  const nodeSpawns = kinds.filter((k) => k !== 'git').length;
  const gitSpawns = kinds.filter((k) => k === 'git').length;
  return { d, run, spawned, nodeSpawns, gitSpawns, aOut, a, b };
}

test('COUNTER_ENABLED is a boolean and PRELOAD_PATH is the preload', () => {
  assert.equal(typeof COUNTER_ENABLED, 'boolean');
  assert.equal(path.basename(PRELOAD_PATH), 'preload.js');
});

test('AC1.1: one node process per test file, three git and two node children for one file', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const f = fixture(t, { tmpdir, env: cleanEnv() });
  assert.equal(f.run.active, true);
  const res = finishRun(f.run);
  // spawned counts the runner's 2 file children, a's 5 children; +1 for the runner itself
  assert.equal(res.processStarts, f.spawned + 1);
  assert.equal(res.gitStarts, 3);
  assert.equal(res.nodeStarts, f.nodeSpawns + 1);
  assert.equal(res.gitStarts, f.gitSpawns);
  const rel = (p) => path.relative(f.d, p);
  const pf = Object.fromEntries(res.perFile.map((e) => [e.file, e]));
  assert.equal(pf[rel(f.a)].processStarts, 6);
  assert.equal(pf[rel(f.b)].processStarts, 1);
  assert.equal(Object.keys(pf).length, 2);
});

test('AC1.1 inside an enclosing counted run: scrubbed env gives the same counts', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  // the parent process env carries an outer run's variables; the shared helper must scrub them
  const saved = SCRUB.map((k) => [k, process.env[k]]);
  Object.assign(process.env, { CT_COST_DIR: '/nonexistent/outer', CT_COST_FILE: '/x', CT_COST_SEEN: '1' });
  let env;
  try {
    env = cleanEnv();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  for (const k of SCRUB) assert.equal(env[k], undefined, k);
  const f = fixture(t, { tmpdir, env });
  const res = finishRun(f.run);
  assert.equal(res.processStarts, f.spawned + 1);
  assert.equal(res.perFile.find((e) => e.file === 'a.test.js').processStarts, 6);
});

test('AC2.1: a user GIT_TRACE2_EVENT is left unchanged and git starts are null', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const userTrace = path.join(tmp(t), 'user-trace');
  fs.mkdirSync(userTrace);
  const f = fixture(t, { tmpdir, env: cleanEnv({ GIT_TRACE2_EVENT: userTrace }) });
  assert.equal(f.run.env.CT_COST_GIT, undefined);
  assert.equal(f.aOut, userTrace);
  const res = finishRun(f.run);
  assert.equal(res.gitStarts, null);
  assert.equal(res.processStarts, null);
  assert.ok(Array.isArray(res.perFile));
  for (const e of res.perFile) {
    assert.equal(e.processStarts, null);
    assert.equal(typeof e.cpuMs, 'number');
  }
});

test('CT_COST_GIT: 1 on a passing probe', { skip: SKIP }, (t) => {
  const run = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir: tmp(t) });
  assert.equal(run.env.CT_COST_GIT, '1');
  assert.equal(run.env.GIT_TRACE2_EVENT, path.join(run.runDir, 'git-run'));
  finishRun(run);
});

test('CT_COST_GIT: unset when the probe fails, and gitStarts is null', { skip: SKIP }, (t) => {
  const run = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir: tmp(t), git: '/nonexistent/git' });
  assert.equal(run.active, true);
  assert.equal(run.env.CT_COST_GIT, undefined);
  assert.equal(run.env.GIT_TRACE2_EVENT, undefined);
  assert.equal(finishRun(run).gitStarts, null);
});

test('CT_COST_GIT: unset when the user sets GIT_TRACE2_EVENT', { skip: SKIP }, (t) => {
  const run = startRun({ env: cleanEnv({ GIT_TRACE2_EVENT: '/u' }), files: [], root: '/r', enabled: true, tmpdir: tmp(t) });
  assert.equal(run.env.CT_COST_GIT, undefined);
  assert.equal(run.env.GIT_TRACE2_EVENT, '/u');
  finishRun(run);
});

test('AC3.1: an existing --require keeps its order and the counter is added once', { skip: SKIP }, (t) => {
  const run = startRun({ env: cleanEnv({ NODE_OPTIONS: '--require /a.js' }), files: [], root: '/r', enabled: true, tmpdir: tmp(t) });
  assert.equal(run.env.NODE_OPTIONS, `--require /a.js --require "${PRELOAD_PATH}"`);
  finishRun(run);
});

test('AC3.1: a preload path holding a space still counts', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const spaced = path.join(d, 'with space');
  fs.mkdirSync(spaced);
  const copy = path.join(spaced, 'preload.js');
  fs.copyFileSync(PRELOAD_PATH, copy);
  const tmpdir = tmp(t);
  const f = fixture(t, { tmpdir, env: cleanEnv(), preloadPath: copy });
  assert.ok(f.run.env.NODE_OPTIONS.includes(`"${copy}"`));
  const res = finishRun(f.run);
  assert.equal(res.processStarts, f.spawned + 1);
});

test('AC3.2: a nested run does not add the counter twice', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const outer = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir });
  const inner = startRun({ env: outer.env, files: [], root: '/r', enabled: true, tmpdir });
  assert.equal(inner.active, false);
  assert.equal(inner.env, outer.env);
  assert.equal(costFolders(tmpdir).length, 1);
  finishRun(outer);
});

test('AC4.1: the run folder is deleted after a passing run and a failing run', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const pass = fixture(t, { tmpdir, env: cleanEnv() });
  assert.equal(costFolders(tmpdir).length, 1);
  finishRun(pass.run);
  assert.deepEqual(costFolders(tmpdir), []);

  const failing = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir });
  spawnSync(process.execPath, ['-e', 'process.exit(1)'], { env: failing.env, windowsHide: true });
  finishRun(failing);
  assert.deepEqual(costFolders(tmpdir), []);

});

test('a root that is not a string gives counts and absolute posix perFile names, and does not throw', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const run = startRun({ env: cleanEnv(), files: [], root: null, enabled: true, tmpdir, git: '/nonexistent/git' });
  fs.writeFileSync(path.join(run.runDir, 'nodes.jsonl'), [
    { pid: 1, ppid: 0, cpuMs: 1, file: '/x/a', own: true },
    { pid: 2, ppid: 0, cpuMs: 2, file: '/x/b', own: true },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  const res = finishRun(run);
  assert.equal(res.nodeStarts, 2);
  assert.deepEqual(res.perFile.map((e) => e.file), ['/x/b', '/x/a']);
  assert.deepEqual(costFolders(tmpdir), []);
});

test('a line with a non-string file counts in nodeStarts but in no file, and does not throw', { skip: SKIP }, (t) => {
  const res = finishRun(synthetic(t, [
    { pid: 1, ppid: 0, cpuMs: 1, file: 5, own: true },
    { pid: 2, ppid: 0, cpuMs: 1, file: '/repo/a.js', own: true },
    { pid: 3, ppid: 0, cpuMs: 1, file: '/repo/b.js', own: true },
  ]));
  assert.equal(res.nodeStarts, 3);
  assert.deepEqual(res.perFile.map((e) => e.file).sort(), ['a.js', 'b.js']);
});

test('finishRun removes the run folder even when reading the run throws', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const run = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir });
  Object.defineProperty(run, 'root', { get() { throw new Error('boom'); } });
  assert.throws(() => finishRun(run), /boom/);
  assert.deepEqual(costFolders(tmpdir), []);
});

test('files.json holds the files exactly as given', { skip: SKIP }, (t) => {
  const files = ['/abs/one.test.js', '/abs/two dir/two.test.js'];
  const run = startRun({ env: cleanEnv(), files, root: '/r', enabled: true, tmpdir: tmp(t) });
  assert.equal(run.env.CT_COST_FILES, path.join(run.runDir, 'files.json'));
  assert.deepEqual(JSON.parse(fs.readFileSync(run.env.CT_COST_FILES, 'utf8')), files);
  finishRun(run);
});

test('the git probe runs once per git command and process; freshProbe forces another', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const calls = path.join(d, 'calls');
  const fake = path.join(d, 'fake-git');
  fs.writeFileSync(fake, `#!/bin/sh\necho x >> '${calls}'\n: > "$GIT_TRACE2_EVENT/trace-$$"\n`, { mode: 0o755 });
  const count = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).length : 0);
  const go = (extra = {}) => {
    const run = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir: tmp(t), git: fake, ...extra });
    const gitCounted = run.env.CT_COST_GIT === '1';
    finishRun(run);
    return gitCounted;
  };
  assert.equal(go(), true);
  assert.equal(go(), true);
  assert.equal(count(), 1, 'the second run reuses the verdict');
  assert.equal(go({ freshProbe: true }), true);
  assert.equal(count(), 2);
});

test('a git probe that outlives its timeout counts as failed: git counting off', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const slow = path.join(d, 'slow-git');
  // writes its trace file once it wakes: only the timeout (which kills the shell first) keeps the verdict false
  fs.writeFileSync(slow, '#!/bin/sh\nsleep 2\n: > "$GIT_TRACE2_EVENT/t"\n', { mode: 0o755 });
  const run = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir: tmp(t), git: slow, probeTimeoutMs: 200 });
  assert.equal(run.active, true);
  assert.equal(run.env.CT_COST_GIT, undefined);
  assert.equal(finishRun(run).gitStarts, null);
});

test('the git probe verdict is keyed by PATH too: another PATH probes again', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const fake = path.join(d, 'fake-git-path');
  fs.writeFileSync(fake, '#!/bin/sh\ncase "$PATH" in *good-path*) : > "$GIT_TRACE2_EVENT/t";; esac\n', { mode: 0o755 });
  const go = (PATH) => {
    const run = startRun({ env: cleanEnv({ PATH }), files: [], root: '/r', enabled: true, tmpdir: tmp(t), git: fake });
    const counted = run.env.CT_COST_GIT === '1';
    finishRun(run);
    return counted;
  };
  assert.equal(go('/usr/bin:/bin'), false);
  assert.equal(go('/usr/bin:/bin:/good-path'), true, 'a later PATH is not served the first verdict');
  assert.equal(go('/usr/bin:/bin'), false);
});

test('an inherited CT_COST_DIR that no longer exists is not nesting', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const stale = startRun({ env: cleanEnv({ CT_COST_DIR: path.join(tmpdir, 'gone') }), files: [], root: '/r', enabled: true, tmpdir });
  assert.equal(stale.active, true);
  assert.equal(stale.env.CT_COST_DIR, stale.runDir);
  finishRun(stale);
  const live = startRun({ env: cleanEnv({ CT_COST_DIR: tmpdir }), files: [], root: '/r', enabled: true, tmpdir });
  assert.equal(live.active, false, 'an existing folder is an outer run');
});

test('removeActiveRuns removes every unfinished run folder, and finishRun after it still works', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const a = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir });
  const b = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir });
  const done = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir });
  finishRun(done);
  assert.equal(costFolders(tmpdir).length, 2);
  removeActiveRuns();
  assert.deepEqual(costFolders(tmpdir), []);
  assert.doesNotThrow(() => finishRun(a));
  assert.doesNotThrow(() => finishRun(b));
});

test('AC5.1: enabled false adds no --require and makes no folder', () => {
  const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-pstarts-off-'));
  try {
    const env = cleanEnv({ NODE_OPTIONS: '--max-old-space-size=100' });
    const run = startRun({ env, files: [], root: '/r', enabled: false, tmpdir });
    assert.equal(run.active, false);
    assert.deepEqual(run.env, env);
    assert.deepEqual(fs.readdirSync(tmpdir), []);
    for (const x of [run, undefined, null]) {
      const res = finishRun(x);
      assert.equal(res, OFF_RESULT);
      assert.equal('perFile' in res, false);
      assert.deepEqual(res, { nodeStarts: null, gitStarts: null, processStarts: null });
    }
  } finally {
    fs.rmSync(tmpdir, { recursive: true, force: true });
  }
});

test('AC8.1: a root whose script is a test file reports no perFile entry', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const d = tmp(t);
  const a = path.join(d, 'a.test.js');
  const b = path.join(d, 'b.test.js');
  fs.writeFileSync(a, `require('node:child_process').spawnSync(process.execPath, [${JSON.stringify(b)}], { windowsHide: true });`);
  fs.writeFileSync(b, '');
  const run = startRun({ env: cleanEnv(), files: [a, b], root: d, enabled: true, tmpdir });
  spawnSync(process.execPath, [a], { env: run.env, windowsHide: true });
  const res = finishRun(run);
  assert.equal(res.nodeStarts, 2);
  // the root (a) is no file process; b is the only own file, so no perFile at all
  assert.equal(res.perFile, null);
});

// finishRun is a pure reader over the folder: write synthetic lines directly.
function synthetic(t, lines, { gitCounted = false } = {}) {
  const tmpdir = tmp(t);
  const run = startRun({ env: cleanEnv(), files: [], root: '/repo', enabled: true, tmpdir, git: '/nonexistent/git' });
  run.gitCounted = gitCounted;
  fs.writeFileSync(path.join(run.runDir, 'nodes.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return run;
}

test('perFile is null when only one file had a process of its own', { skip: SKIP }, (t) => {
  const run = synthetic(t, [
    { pid: 2, ppid: 1, cpuMs: 5, file: '/repo/a.js', own: true },
    { pid: 3, ppid: 2, cpuMs: 5, file: '/repo/a.js', own: false },
    { pid: 4, ppid: 1, cpuMs: 5, file: '/repo/b.js', own: false },
  ]);
  const res = finishRun(run);
  assert.equal(res.nodeStarts, 3);
  assert.equal(res.perFile, null);
});

test('perFile is null when the second own file is a non-string', { skip: SKIP }, (t) => {
  const res = finishRun(synthetic(t, [
    { pid: 2, ppid: 1, cpuMs: 5, file: '/repo/a.js', own: true },
    { pid: 3, ppid: 1, cpuMs: 5, file: 5, own: true },
  ]));
  assert.equal(res.nodeStarts, 2);
  assert.equal(res.perFile, null);
});

test('git starts are read from the folder each line names, so a reused pid does not double-count', { skip: SKIP }, (t) => {
  const run = synthetic(t, [
    { pid: 100, ppid: 1, cpuMs: 9, file: '/repo/a.js', own: true, gitDir: '100-aaaa' },
    { pid: 100, ppid: 1, cpuMs: 8, file: '/repo/b.js', own: true, gitDir: '100-bbbb' },
  ], { gitCounted: true });
  for (const [name, n] of [['100-aaaa', 2], ['100-bbbb', 1], ['100', 4]]) {
    const dir = path.join(run.runDir, 'git-files', name);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < n; i++) fs.writeFileSync(path.join(dir, `t${i}`), '');
  }
  const res = finishRun(run);
  const pf = Object.fromEntries(res.perFile.map((e) => [e.file, e.processStarts]));
  assert.deepEqual(pf, { 'a.js': 3, 'b.js': 2 });
});

test('perFile keeps the 10 highest cpuMs', { skip: SKIP }, (t) => {
  const lines = [];
  for (let i = 0; i < 12; i++) lines.push({ pid: 100 + i, ppid: 1, cpuMs: i * 10, file: `/repo/t${i}.test.js`, own: true });
  const res = finishRun(synthetic(t, lines));
  assert.equal(res.perFile.length, 10);
  assert.deepEqual(res.perFile.map((e) => e.cpuMs), [110, 100, 90, 80, 70, 60, 50, 40, 30, 20]);
  assert.equal(res.perFile[0].file, 't11.test.js');
});

test('stale ct-cost-* folders older than 24 h are removed by startRun; a fresh one is kept', { skip: SKIP }, (t) => {
  const tmpdir = tmp(t);
  const stale = path.join(tmpdir, 'ct-cost-old');
  const fresh = path.join(tmpdir, 'ct-cost-new');
  const other = path.join(tmpdir, 'unrelated-old');
  const live = path.join(tmpdir, 'ct-cost-live');
  for (const p of [stale, fresh, other, live]) fs.mkdirSync(p);
  fs.writeFileSync(path.join(live, 'nodes.jsonl'), '');
  const old = new Date(Date.now() - 25 * 3600 * 1000);
  fs.utimesSync(stale, old, old);
  fs.utimesSync(other, old, old);
  fs.utimesSync(live, old, old); // old folder mtime, fresh nodes.jsonl: a long live run
  const run = startRun({ env: cleanEnv(), files: [], root: '/r', enabled: true, tmpdir });
  assert.equal(fs.existsSync(live), true);
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(fresh), true);
  assert.equal(fs.existsSync(other), true);
  assert.equal(fs.existsSync(run.runDir), true);
  finishRun(run);
});
