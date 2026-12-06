'use strict';

// The test container's set-up step (#6646): the origin/main content hash, the entry marker and the
// `docker top` parser. Real-writer rule: the hash is compared with `contentHash` over a real scratch
// repository, and the marker is read from a real `node entry.js` child's `ps` line.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { scratchDir } = require('./helpers/tmp-dir.js');
const { waitFor, pidAlive } = require('./helpers/fake-docker.js');
const { contentHash } = require('../tools/test-container/image.js');
const { ENTRY_MARKER } = require('../tools/test-container/entry.js');
const {
  originContentHash, defaultGitBytes, parseRuns, runsInside, routedTag, CONTAINER, WAIT_LIMIT_MS, RETRY_AFTER_MS, POLL_MS,
} =require('../tools/test-container/setup.js');

const ENTRY = path.join(__dirname, '..', 'tools', 'test-container', 'entry.js');
const WIN32 = process.platform === 'win32';
const NO_SYMLINKS = WIN32 && 'symlinks and POSIX ps are not available on Windows';

const GIT_ENV = (() => {
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[name];
  return env;
})();

function git(repo, args) {
  const r = spawnSync('git', [
    '-c', 'core.autocrlf=false', '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false',
    ...args,
  ], { cwd: repo, env: GIT_ENV, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim();
}

// A scratch repository with tools/test-container/ committed and refs/remotes/origin/main set to HEAD.
function makeRepo({ symlink = true } = {}) {
  const repo = scratchDir('ct setup repo ', { realpath: true });
  git(repo, ['init', '-q']);
  const dir = path.join(repo, 'tools', 'test-container');
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM scratch\n');
  fs.writeFileSync(path.join(dir, 'run.sh'), '#!/bin/sh\necho hi\n');
  fs.chmodSync(path.join(dir, 'run.sh'), 0o755);
  fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'a\n');
  if (symlink) fs.symlinkSync('Dockerfile', path.join(dir, 'link'));
  fs.writeFileSync(path.join(repo, 'README'), 'outside\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'one']);
  git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  return { repo, dir };
}

test('originContentHash equals contentHash for a directory committed as origin/main, with an executable file and a symlink', () => {
  const { repo, dir } = makeRepo({ symlink: !NO_SYMLINKS });
  assert.strictEqual(originContentHash(defaultGitBytes, repo), contentHash(dir));
  if (!NO_SYMLINKS) assert.ok(fs.lstatSync(path.join(dir, 'link')).isSymbolicLink());
});

test('originContentHash changes when origin/main\'s content changes and does not when only the worktree changes', () => {
  const { repo, dir } = makeRepo({ symlink: !NO_SYMLINKS });
  const before = originContentHash(defaultGitBytes, repo);
  fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'b\n');
  assert.notStrictEqual(contentHash(dir), before, 'the worktree edit changes the directory hash');
  assert.strictEqual(originContentHash(defaultGitBytes, repo), before, 'an uncommitted edit leaves origin/main\'s hash alone');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'two']);
  git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  const after = originContentHash(defaultGitBytes, repo);
  assert.notStrictEqual(after, before);
  assert.strictEqual(after, contentHash(dir));
});

test('originContentHash is null with no origin/main ref', () => {
  const { repo } = makeRepo({ symlink: false });
  git(repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  assert.strictEqual(originContentHash(defaultGitBytes, repo), null);
});

test('originContentHash is null when git exits non-zero and throws when git cannot be started', () => {
  const exited = () => { throw Object.assign(new Error('git rev-parse failed'), { status: 1 }); };
  assert.strictEqual(originContentHash(exited, '/x'), null);
  const missing = () => { throw Object.assign(new Error('spawnSync git ENOENT'), { code: 'ENOENT' }); };
  assert.throws(() => originContentHash(missing, '/x'), { code: 'ENOENT' });
});

test('originContentHash reads the repository of cwd even with GIT_DIR set in the environment', () => {
  const { repo, dir } = makeRepo({ symlink: !NO_SYMLINKS });
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(repo, 'no-such-git-dir');
  try {
    assert.strictEqual(originContentHash(defaultGitBytes, repo), contentHash(dir));
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved;
  }
});

test('routedTag, CONTAINER and the time constants hold their recorded values', () => {
  assert.strictEqual(routedTag('abc'), 'ct-tests:abc');
  assert.strictEqual(CONTAINER, 'ct-tests');
  assert.strictEqual(WAIT_LIMIT_MS, 10 * 60 * 1000);
  assert.strictEqual(RETRY_AFTER_MS, 24 * 60 * 60 * 1000);
  assert.strictEqual(POLL_MS, 5000);
});

const TOP = [
  'PID                 COMMAND',
  '1                   /sbin/docker-init -- sleep infinity',
  '22307               node -e setTimeout(()=>{},30000) /Users/x/Code Workspaces/repo/.claude/worktrees/w1/tools/test-container/entry.js --full',
  '22310               node /Users/x/Code Workspaces/repo/tools/test-container/entry.json x',
  '22311               sleep infinity',
].join('\n');

test('parseRuns finds an entry process, reads its worktree through a path that holds a space, and ignores other processes', () => {
  const mount = '/Users/x/Code Workspaces/repo';
  assert.deepStrictEqual(parseRuns(TOP, mount), [{ pid: 22307, worktree: 'w1' }]);
  const main = ['PID COMMAND', `9 node ${mount}/tools/test-container/entry.js a.test.js`, '10 node /Users/x/Code Workspaces/repo/tools/test-container/entry.js'].join('\n');
  assert.deepStrictEqual(parseRuns(main, mount), [{ pid: 9, worktree: 'repo' }, { pid: 10, worktree: 'repo' }]);
  assert.deepStrictEqual(parseRuns('PID COMMAND\n11 sleep infinity\n12 node entry.json', mount), []);
});

test('parseRuns without a mount reads the root from the first path', () => {
  const top = 'PID COMMAND\n5 node /work/space/tools/test-container/entry.js';
  assert.deepStrictEqual(parseRuns(top, null), [{ pid: 5, worktree: 'space' }]);
  assert.deepStrictEqual(parseRuns(top, '/not/in/line'), [{ pid: 5, worktree: 'space' }]);
});

test('parseRuns skips a line whose first field is not a number', () => {
  const top = `PID COMMAND\nabc node /w/tools/test-container/entry.js`;
  assert.deepStrictEqual(parseRuns(top, '/w'), []);
});

test('a process started through the entry process is found by the marker', { skip: NO_SYMLINKS }, async () => {
  const cwd = scratchDir('ct-setup-fx-', { realpath: true });
  const tmp = scratchDir('ct-setup-tmp-', { realpath: true });
  fs.mkdirSync(path.join(cwd, 'tools'));
  fs.writeFileSync(path.join(cwd, 'tools', 'run-tests.js'), "require('fs').writeFileSync(process.env.FX_RUNNER_PID, String(process.pid)); setInterval(() => {}, 1000);\n");
  const pidFile = path.join(cwd, 'runner.pid');
  const child = spawn(process.execPath, [ENTRY], {
    cwd, env: { ...process.env, CT_TEST_ENTRY_TMP_ROOT: tmp, FX_RUNNER_PID: pidFile }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  const exited = new Promise((resolve) => child.on('close', resolve));
  child.stdout.resume();
  child.stderr.resume();
  const readRunnerPid = () => { try { return Number(fs.readFileSync(pidFile, 'utf8')) || null; } catch (_) { return null; } };
  try {
    const args = await waitFor(() => {
      const r = spawnSync('ps', ['-o', 'args=', '-p', String(child.pid)], { encoding: 'utf8', windowsHide: true });
      return r.status === 0 && r.stdout.includes(ENTRY_MARKER) ? r.stdout.trim() : null;
    }, 10000);
    assert.ok(args, 'ps never showed the entry process');
    const ps = spawnSync('ps', ['-o', 'pid=,args=', '-p', String(child.pid)], { encoding: 'utf8', windowsHide: true });
    const runs = parseRuns(`PID COMMAND\n${ps.stdout.trim()}`, null);
    assert.deepStrictEqual(runs.map((r) => r.pid), [child.pid]);
  } finally {
    // Ending stdin makes entry kill its whole process group; SIGKILL of entry alone would orphan the runner.
    child.stdin.end();
    const closed = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 10000))]);
    if (closed === null) try { child.kill('SIGKILL'); } catch (_) { /* gone */ }
    const runnerPid = await waitFor(readRunnerPid, 1000);
    if (runnerPid) {
      const gone = await waitFor(() => !pidAlive(runnerPid), 10000);
      if (!gone) try { process.kill(runnerPid, 'SIGKILL'); } catch (_) { /* gone */ }
      assert.ok(gone, 'the fixture runner outlived the entry process');
    }
  }
});

test('runsInside returns null when docker top fails', () => {
  const calls = [];
  const docker = (args) => { calls.push(args); return { status: 1, stdout: '', stderr: 'Error response from daemon: No such container: ct-tests' }; };
  assert.strictEqual(runsInside(docker), null);
  assert.deepStrictEqual(calls, [['top', 'ct-tests', '-eo', 'pid,args']]);
});

test('runsInside parses docker top output', () => {
  const docker = () => ({ status: 0, stdout: TOP, stderr: '' });
  assert.deepStrictEqual(runsInside(docker), [{ pid: 22307, worktree: 'w1' }]);
});
