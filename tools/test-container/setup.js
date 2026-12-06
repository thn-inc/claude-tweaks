'use strict';

// The test container's set-up step (#6646). Two contracts hold this file together:
//   1. Everything in this directory is hashed into the image's identity (`contentHash`, `originContentHash`),
//      so an edit here, a comment included, is a new image.
//   2. A run inside the container is recognised by `ENTRY_MARKER` in its command line (`parseRuns`).
// Maintainer tooling: nothing under tools/ ships.

const path = require('path');
const { spawnSync } = require('child_process');
const { hashEntries } = require('./image.js');
const { ENTRY_MARKER } = require('./entry.js');

const WAIT_LIMIT_MS = 10 * 60 * 1000;
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 5000;
const CONTAINER = 'ct-tests';

const routedTag = (hash) => `ct-tests:${hash}`;

const IMAGE_DIR = 'tools/test-container';
const ORIGIN_MAIN = 'refs/remotes/origin/main';

function defaultGitBytes(args, cwd) {
  // A GIT_DIR, GIT_WORK_TREE or GIT_COMMON_DIR in the environment would redirect the read away from `cwd`.
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[name];
  const r = spawnSync('git', args, { cwd, env, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  // A spawn error (git not installed) propagates as is; a non-zero exit carries `status`.
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw Object.assign(new Error(`git ${args[0]} failed (status ${r.status}): ${String(r.stderr || '')}`), { status: r.status });
  }
  return r.stdout;
}

// The hash `contentHash` would give tools/test-container/ as origin/main last fetched holds it, or null
// when there is no such ref. Nothing fetches.
function originContentHash(gitBytes, cwd) {
  try {
    gitBytes(['rev-parse', '--verify', '--quiet', `${ORIGIN_MAIN}^{commit}`], cwd);
  } catch (e) {
    // null only when git ran and exited non-zero; a spawn error (no git) propagates.
    if (typeof e.status === 'number') return null;
    throw e;
  }
  const tree = gitBytes(['ls-tree', '-r', '-z', '--full-tree', ORIGIN_MAIN, '--', IMAGE_DIR], cwd).toString('utf8');
  const entries = [];
  for (const record of tree.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    const [mode, , sha] = record.slice(0, tab).split(' ');
    const file = record.slice(tab + 1);
    if (!file.startsWith(`${IMAGE_DIR}/`)) continue;
    const rel = file.slice(IMAGE_DIR.length + 1);
    if (mode !== '120000' && mode !== '100755' && mode !== '100644') continue;
    const bytes = gitBytes(['cat-file', 'blob', sha], cwd);
    if (mode === '120000') entries.push({ rel, symlink: true, target: bytes.toString('utf8') });
    else entries.push({ rel, symlink: false, exec: mode === '100755', bytes });
  }
  return hashEntries(entries);
}

// `docker top` output -> the entry processes in it. The arguments are joined with single spaces, so a
// path holding a space is not delimited: the checkout root is read from `mount` (or, with none, from the
// first ` /`) up to the marker.
function parseRuns(topStdout, mount) {
  const runs = [];
  const marker = `/${ENTRY_MARKER}`;
  const lines = String(topStdout).split('\n').slice(1);
  for (const raw of lines) {
    const line = raw.trim();
    const first = line.split(/\s+/, 1)[0];
    if (!/^\d+$/.test(first)) continue;
    const pid = Number(first);
    let at = -1;
    for (let from = line.indexOf(marker); from !== -1; from = line.indexOf(marker, from + 1)) {
      const after = line[from + marker.length];
      if (after === undefined || after === ' ') { at = from; break; }
    }
    if (at === -1) continue;
    let start = mount ? line.indexOf(mount) : -1;
    if (start === -1) start = line.indexOf(' /') + 1;
    if (start <= 0 || start > at) continue;
    runs.push({ pid, worktree: path.posix.basename(line.slice(start, at)) });
  }
  return runs;
}

function runsInside(docker) {
  const r = docker(['top', CONTAINER, '-eo', 'pid,args']);
  if (r.status !== 0) return null;
  return parseRuns(r.stdout, null);
}

module.exports = {
  WAIT_LIMIT_MS, RETRY_AFTER_MS, POLL_MS, CONTAINER, routedTag, defaultGitBytes, originContentHash, parseRuns, runsInside,
};
