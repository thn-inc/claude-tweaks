'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { scratchDir } = require('../../helpers/tmp-dir');
const P = require('../../../plugin/bin/lib/lane/paths');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');

test('AC15.1: every location resolves under CT_LANE_HOME and CT_LANE_TMP when set', () => {
  const env = { CT_LANE_HOME: '/x/home', CT_LANE_TMP: '/x/tmp' };
  const home = P.laneHome(env, '/hd');
  const tmp = P.laneTmp(env, '/t');
  assert.equal(home, '/x/home');
  assert.equal(P.modeFile(home), path.join('/x/home', 'mode.json'));
  assert.equal(P.logDir(home), path.join('/x/home', 'log'));
  assert.equal(P.lockPath(home), path.join('/x/home', 'lane.lock'));
  assert.equal(P.weightsDir(home), path.join('/x/home', 'weights'));
  assert.equal(tmp, '/x/tmp');
  assert.equal(P.entriesDir(tmp), path.join('/x/tmp', 'entries'));
});

test('AC15.1: defaults are <HOME>/.claude-tweaks/lane and <tmpdir>/ct-lane, never CLAUDE_PLUGIN_ROOT', () => {
  const a = P.laneHome({ HOME: '/h', CLAUDE_PLUGIN_ROOT: '/plug' }, '/hd');
  assert.equal(a, path.join('/h', '.claude-tweaks', 'lane'));
  assert.equal(P.laneHome({ USERPROFILE: '/u' }, '/hd'), path.join('/u', '.claude-tweaks', 'lane'));
  assert.equal(P.laneHome({}, '/hd'), path.join('/hd', '.claude-tweaks', 'lane'));
  const t = P.laneTmp({ CLAUDE_PLUGIN_ROOT: '/plug' }, '/t');
  assert.equal(t, path.join('/t', 'ct-lane'));
  assert.ok(!a.includes('/plug') && !t.includes('/plug'));
});

test('an empty CT_LANE_HOME or CT_LANE_TMP falls back to the default', () => {
  assert.equal(P.laneHome({ CT_LANE_HOME: '', HOME: '/h' }, '/hd'), path.join('/h', '.claude-tweaks', 'lane'));
  assert.equal(P.laneTmp({ CT_LANE_TMP: '' }, '/t'), path.join('/t', 'ct-lane'));
});

test('AC15.2: the entries folder is created through ensureOwnDir naming CT_LANE_TMP', () => {
  const bad = scratchDir('ct-lane-');
  fs.writeFileSync(path.join(bad, 'entries'), 'x');
  assert.throws(() => P.ensureEntriesDir(bad), /set CT_LANE_TMP to a directory this user owns/);
  const tmp = path.join(scratchDir('ct-lane-'), 'fresh');
  const dir = P.ensureEntriesDir(tmp);
  assert.equal(dir, path.join(tmp, 'entries'));
  assert.ok(fs.statSync(dir).isDirectory());
  if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
});

test('AC15.2: ensureEntriesDir names CT_LANE_TMP for a symlinked entries folder', { skip: process.platform === 'win32' }, () => {
  const tmp = scratchDir('ct-lane-');
  const real = scratchDir('ct-lane-real-');
  fs.symlinkSync(real, path.join(tmp, 'entries'));
  assert.throws(() => P.ensureEntriesDir(tmp), /set CT_LANE_TMP to a directory this user owns/);
});

test('tableFile names the table by the first 16 hex characters of sha256(repositoryKey)', () => {
  const want = path.join('/h', 'weights', crypto.createHash('sha256').update('/r/.git').digest('hex').slice(0, 16) + '.json');
  assert.equal(P.tableFile('/h', '/r/.git'), want);
});

test('machine cuts only a trailing .local and reports the given core count', () => {
  assert.deepEqual(P.machine({ hostname: 'mac.local', cores: 10 }), { name: 'mac', capacity: 10 });
  assert.equal(P.machine({ hostname: 'box', cores: 2 }).name, 'box');
  assert.equal(P.machine({ hostname: 'a.local.b', cores: 2 }).name, 'a.local.b');
});

test('withLaneLock creates the home folder and runs fn under the lock', () => {
  const home = path.join(scratchDir('ct-lane-'), 'not', 'yet');
  const out = withLaneLock(home, () => {
    assert.ok(fs.statSync(P.lockPath(home)).isDirectory());
    return 42;
  });
  assert.equal(out, 42);
  assert.throws(() => fs.statSync(P.lockPath(home)), { code: 'ENOENT' });
});

test('withLaneLock throws when the home folder is a file', () => {
  const home = path.join(scratchDir('ct-lane-'), 'file');
  fs.writeFileSync(home, 'x');
  let ran = false;
  assert.throws(() => withLaneLock(home, () => { ran = true; }), (e) => typeof e.code === 'string');
  assert.equal(ran, false);
});

test('withLaneLock refuses a second holder while the first holds it', () => {
  const home = path.join(scratchDir('ct-lane-'), 'h');
  withLaneLock(home, () => {
    assert.throws(() => withLaneLock(home, () => 1, { waitMs: 0 }), { code: 'LOCK_TIMEOUT' });
  });
});

const cp = require('child_process');
const { gitRepo, linkedWorktreeOf, fixtureGit } = require('../../helpers/git-fixtures');

// Ground truth runs hermetic (git-ground-truth-test-env rule 2), with the discovery variables removed.
const HERMETIC = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete HERMETIC[k];
const gitCommon = (cwd) => fs.realpathSync(path.resolve(cwd,
  cp.execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd, env: HERMETIC, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()));
const PATHS_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/paths.js');
const adminOf = (wt) => /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(wt, '.git'), 'utf8'))[1].trim();

test('AC6.1: repositoryKey answers <main>/.git from the main checkout, a subfolder and a linked worktree', () => {
  const main = fs.realpathSync(gitRepo());
  fs.mkdirSync(path.join(main, 'sub'));
  const wt = linkedWorktreeOf(main);
  const want = path.join(main, '.git');
  assert.equal(P.repositoryKey(main), want);
  assert.equal(P.repositoryKey(path.join(main, 'sub')), want);
  assert.equal(P.repositoryKey(wt), want);
});

test('AC6.1: repositoryKey and repositoryOf start no process (child_process stubbed to throw)', () => {
  const main = fs.realpathSync(gitRepo());
  const wt = linkedWorktreeOf(main);
  const names = ['spawn', 'spawnSync', 'execFileSync', 'execFile', 'execSync', 'exec', 'fork'];
  const saved = names.map((n) => cp[n]);
  for (const n of names) cp[n] = () => { throw new Error('process started: ' + n); };
  try {
    assert.equal(P.repositoryKey(wt), path.join(main, '.git'));
    assert.equal(P.repositoryOf(wt).worktreeRoot, wt);
  } finally {
    names.forEach((n, i) => { cp[n] = saved[i]; });
  }
});

test('AC6.1: repositoryKey and repositoryOf are null outside any repository', () => {
  const out = scratchDir('ct-lane-norepo-', { realpath: true });
  assert.throws(() => gitCommon(out)); // git agrees: not a repository
  assert.equal(P.repositoryKey(out), null);
  assert.equal(P.repositoryOf(out), null);
});

test('AC6.2: repositoryOf names the main checkout folder, the worktree folder and the worktree root', () => {
  const main = fs.realpathSync(gitRepo());
  const wt = linkedWorktreeOf(main);
  const key = path.join(main, '.git');
  assert.deepEqual(P.repositoryOf(wt), { key, repository: path.basename(main), worktree: path.basename(wt), worktreeRoot: wt });
  assert.deepEqual(P.repositoryOf(main), { key, repository: path.basename(main), worktree: path.basename(main), worktreeRoot: main });
});

test('AC6.3: parity with git rev-parse --git-common-dir from a main checkout, a linked worktree, a relative gitdir: and a submodule', () => {
  const main = fs.realpathSync(gitRepo());
  fs.mkdirSync(path.join(main, 'sub'));
  const wt = linkedWorktreeOf(main);
  // a relative gitdir:, read from a subfolder so resolving it against the cwd would be wrong
  const rel = linkedWorktreeOf(main);
  fs.writeFileSync(path.join(rel, '.git'), 'gitdir: ' + path.relative(rel, adminOf(rel)).split(path.sep).join('/') + '\n');
  fs.mkdirSync(path.join(rel, 'deep'));
  // a submodule: <super>/.git/modules/mod is its common directory
  const sup = fs.realpathSync(gitRepo());
  fixtureGit(['-C', sup, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', main, 'mod']);
  const mod = path.join(sup, 'mod');
  for (const cwd of [main, path.join(main, 'sub'), wt, path.join(rel, 'deep'), mod]) {
    assert.equal(P.repositoryKey(cwd), gitCommon(cwd), cwd);
  }
  const modKey = path.join(sup, '.git', 'modules', 'mod');
  assert.deepEqual(P.repositoryOf(mod), { key: modKey, repository: 'mod', worktree: 'mod', worktreeRoot: mod });
});

test('AC6.3: parity holds from a cwd reached through a symlink', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, () => {
  const main = fs.realpathSync(gitRepo());
  fs.mkdirSync(path.join(main, 'sub'));
  const link = path.join(scratchDir('ct-lane-link-'), 'link');
  fs.symlinkSync(main, link);
  for (const cwd of [link, path.join(link, 'sub')]) assert.equal(P.repositoryKey(cwd), gitCommon(cwd), cwd);
  assert.equal(P.repositoryOf(path.join(link, 'sub')).worktreeRoot, main);
});

test('a .git file with no gitdir: line, or naming a folder that is not there, reads as null and never as the enclosing repository', () => {
  const main = fs.realpathSync(gitRepo());
  for (const [dir, text] of [['nogit', 'not a gitfile\n'], ['gone', 'gitdir: ../nowhere\n']]) {
    fs.mkdirSync(path.join(main, dir));
    fs.writeFileSync(path.join(main, dir, '.git'), text);
    assert.equal(P.repositoryKey(path.join(main, dir)), null, dir);
  }
});

test('a named pipe at .git or at commondir reads as null without blocking', { skip: process.platform === 'win32' && 'no mkfifo on Windows' }, () => {
  const main = fs.realpathSync(gitRepo());
  const wt = linkedWorktreeOf(main);
  fs.rmSync(path.join(adminOf(wt), 'commondir'));
  cp.execFileSync('mkfifo', [path.join(adminOf(wt), 'commondir')], { windowsHide: true });
  fs.mkdirSync(path.join(main, 'pipe'));
  cp.execFileSync('mkfifo', [path.join(main, 'pipe', '.git')], { windowsHide: true });
  // in a child, so a blocking open fails through the spawn timeout instead of hanging this file
  const r = cp.spawnSync(process.execPath, ['-e',
    'const P=require(process.argv[1]);process.stdout.write(JSON.stringify([P.repositoryKey(process.argv[2]),P.repositoryKey(process.argv[3])]))',
    PATHS_JS, wt, path.join(main, 'pipe')], { encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [null, null]);
});

test('an empty commondir, or a .git file longer than the read bound, reads as null', () => {
  const main = fs.realpathSync(gitRepo());
  const wt = linkedWorktreeOf(main);
  const big = linkedWorktreeOf(main);
  // a gitdir that does resolve, padded past the read bound, so only the bound makes the answer null
  fs.writeFileSync(path.join(big, '.git'), 'gitdir: ' + '/.'.repeat(2100) + adminOf(big) + '\n');

  fs.writeFileSync(path.join(adminOf(wt), 'commondir'), '\n');
  assert.equal(P.repositoryKey(wt), null);
  assert.equal(P.repositoryKey(big), null);
});

test('a stat error other than ENOENT/ENOTDIR reads as null and does not walk up', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'needs POSIX permissions and a non-root user' }, () => {
  const main = fs.realpathSync(gitRepo());
  const inner = path.join(main, 'locked', 'inner'); // the locked folder itself is the cwd: its realpath works, its .git stat is EACCES
  fs.mkdirSync(inner, { recursive: true });
  fs.chmodSync(path.join(main, 'locked'), 0);
  try {
    assert.equal(P.repositoryKey(path.join(main, 'locked')), null);
  } finally {
    fs.chmodSync(path.join(main, 'locked'), 0o755);
  }
});
