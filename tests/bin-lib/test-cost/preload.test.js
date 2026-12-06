'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PRELOAD = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'test-cost', 'preload.js');
const { decide } = require(PRELOAD);
const SKIP = process.platform === 'win32' ? 'POSIX-only counter' : false;

const SCRUB = ['CT_COST_DIR', 'CT_COST_FILES', 'CT_COST_FILE', 'CT_COST_SEEN', 'CT_COST_GIT', 'GIT_TRACE2_EVENT'];
function baseEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of SCRUB) delete env[k];
  return { ...env, NODE_OPTIONS: `--require "${PRELOAD}"`, ...extra };
}
function tmp(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-preload-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function run(args, env, cwd) {
  return spawnSync(process.execPath, args, { env, cwd, encoding: 'utf8', windowsHide: true });
}
function lines(dir) {
  const f = path.join(dir, 'nodes.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

test('AC6.1: an unwritable run folder leaves exit code and output unchanged', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const blocker = path.join(d, 'regular-file');
  fs.writeFileSync(blocker, 'x');
  const r = run(['-e', "console.log('ok');process.exitCode=3"], baseEnv({ CT_COST_DIR: path.join(blocker, 'sub') }));
  assert.equal(r.status, 3);
  assert.equal(r.stdout, 'ok\n');
  assert.equal(r.stderr, '');
});

test('AC5.1 (preload half): does nothing when CT_COST_DIR is unset', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const r = run(['-e', "console.log('ok');process.exitCode=3"], baseEnv(), d);
  assert.equal(r.status, 3);
  assert.equal(r.stdout, 'ok\n');
  assert.equal(r.stderr, '');
  assert.deepEqual(fs.readdirSync(d), []);
});

const FILE = '/repo/tests/a.test.js';
const POS = () => ({ argv1: FILE, execArgv: [], env: { CT_COST_SEEN: '1' }, files: new Set([FILE]) });

test('decide: the positive case is a file process that owns its file', () => {
  assert.deepEqual(decide(POS()), { file: FILE, own: true, isRoot: false });
});

test('decide: an inherited CT_COST_FILE marker wins and is not own', () => {
  const a = POS();
  a.env.CT_COST_FILE = '/repo/tests/other.test.js';
  assert.deepEqual(decide(a), { file: '/repo/tests/other.test.js', own: false, isRoot: false });
});

test('decide: no CT_COST_SEEN makes the root, never a file process', () => {
  const a = POS();
  a.env = {};
  assert.deepEqual(decide(a), { file: null, own: false, isRoot: true });
});

test('decide: the --test runner is never a file process', () => {
  const a = POS();
  a.execArgv = ['--test'];
  assert.deepEqual(decide(a), { file: null, own: false, isRoot: false });
});

test('decide: --test-timeout=0 alone does not make a runner', () => {
  const a = POS();
  a.execArgv = ['--test-timeout=0', '--test-isolation=process'];
  assert.deepEqual(decide(a), { file: FILE, own: true, isRoot: false });
});

test('decide: a script outside the declared files is not a file process', () => {
  const a = POS();
  a.files = new Set(['/repo/tests/b.test.js']);
  assert.deepEqual(decide(a), { file: null, own: false, isRoot: false });
});

function fixtureRun(t, script, envExtra) {
  const d = tmp(t);
  const scriptPath = path.join(d, 'a.test.js');
  fs.writeFileSync(scriptPath, script);
  const filesJson = path.join(d, 'files.json');
  fs.writeFileSync(filesJson, JSON.stringify([scriptPath]));
  const runDir = path.join(d, 'run');
  fs.mkdirSync(runDir);
  // startRun makes git-files; the preload only makes a folder inside it
  if (envExtra && envExtra.CT_COST_GIT === '1') fs.mkdirSync(path.join(runDir, 'git-files'));
  const env = baseEnv({ CT_COST_DIR: runDir, CT_COST_FILES: filesJson, ...envExtra });
  return { d, scriptPath, runDir, env, r: run([scriptPath], env) };
}

test('AC8.1: a root whose script is a declared test file writes file:null and its child inherits no CT_COST_FILE', { skip: SKIP }, (t) => {
  const script = `const c = require('node:child_process').spawnSync(process.execPath, ['-e', 'console.log(String(process.env.CT_COST_FILE))'], { encoding: 'utf8', windowsHide: true });
process.stdout.write(c.stdout);`;
  const { runDir, r } = fixtureRun(t, script, {});
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'undefined\n');
  const ls = lines(runDir);
  assert.equal(ls.length, 2);
  const root = ls.find((l) => l.ppid === process.pid);
  const child = ls.find((l) => l !== root);
  assert.ok(root, JSON.stringify(ls));
  assert.equal(child.ppid, root.pid);
  for (const l of [root, child]) assert.deepEqual([l.file, l.own], [null, false]);
});

test('a file process marks its children and points GIT_TRACE2_EVENT at its own folder', { skip: SKIP }, (t) => {
  const script = `const c = require('node:child_process').spawnSync(process.execPath, ['-e', 'console.log(process.env.CT_COST_FILE + "|" + process.env.GIT_TRACE2_EVENT)'], { encoding: 'utf8', windowsHide: true });
process.stdout.write(c.stdout);`;
  const on = fixtureRun(t, script, { CT_COST_SEEN: '1', CT_COST_GIT: '1' });
  const gitDir = path.join(on.runDir, 'git-files');
  assert.deepEqual(fs.readdirSync(gitDir).length, 1);
  const own = lines(on.runDir).find((l) => l.own);
  assert.ok(own);
  assert.match(own.gitDir, new RegExp(`^${own.pid}-[a-z0-9]+$`), 'pid plus a random suffix, so a wrapped pid gets its own folder');
  assert.equal(on.r.stdout, `${on.scriptPath}|${path.join(gitDir, own.gitDir)}\n`);
  assert.ok(fs.statSync(path.join(gitDir, own.gitDir)).isDirectory());

  const off = fixtureRun(t, script, { CT_COST_SEEN: '1', GIT_TRACE2_EVENT: '/untouched' });
  assert.equal(off.r.stdout, `${off.scriptPath}|/untouched\n`);
  assert.equal(fs.existsSync(path.join(off.runDir, 'git-files')), false);
});

test('a worker thread writes no line', { skip: SKIP }, (t) => {
  const script = `const { Worker } = require('node:worker_threads');
new Worker('process.exit(0)', { eval: true });`;
  const { runDir, r } = fixtureRun(t, script, { CT_COST_SEEN: '1' });
  assert.equal(r.status, 0);
  assert.equal(lines(runDir).length, 1);
});

test('a file process whose run folder is gone creates nothing', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const scriptPath = path.join(d, 'a.test.js');
  fs.writeFileSync(scriptPath, 'process.exitCode = 0;');
  const filesJson = path.join(d, 'files.json');
  fs.writeFileSync(filesJson, JSON.stringify([scriptPath]));
  const runDir = path.join(d, 'run-already-removed');
  const r = run([scriptPath], baseEnv({ CT_COST_DIR: runDir, CT_COST_FILES: filesJson, CT_COST_SEEN: '1', CT_COST_GIT: '1' }));
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.equal(fs.existsSync(runDir), false, 'the removed run folder is not recreated');
});

test('a test file reached through a symlinked directory is still its file process', { skip: SKIP }, (t) => {
  const d = tmp(t);
  const realDir = path.join(d, 'real');
  fs.mkdirSync(realDir);
  const realScript = path.join(realDir, 'a.test.js');
  fs.writeFileSync(realScript, 'process.exitCode = 0;');
  const link = path.join(d, 'link');
  fs.symlinkSync(realDir, link);
  const filesJson = path.join(d, 'files.json');
  fs.writeFileSync(filesJson, JSON.stringify([realScript]));
  const runDir = path.join(d, 'run');
  fs.mkdirSync(runDir);
  const r = run([path.join(link, 'a.test.js')], baseEnv({ CT_COST_DIR: runDir, CT_COST_FILES: filesJson, CT_COST_SEEN: '1' }));
  assert.equal(r.status, 0);
  const ls = lines(runDir);
  assert.equal(ls.length, 1);
  assert.equal(ls[0].own, true);
  assert.equal(ls[0].file, realScript);
});
