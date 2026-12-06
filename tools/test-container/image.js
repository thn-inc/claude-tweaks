'use strict';

// The test image's source directory, hashed and built (#6645). `contentHash` names an image by what is in
// its directory, so an unchanged directory reuses the image it built before; `build` shells to
// `docker build`; `ciTag` is the one spelling of the tag CI's build job saves and `run` looks for.
// Every file in the directory is content, an editor's or Finder's stray file included.
// Maintainer tooling: nothing under tools/ ships.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Every file and symlink under `dir`, as { rel, symlink } with posix-relative paths in sorted order.
// A symlink is listed, never followed.
function listEntries(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) out.push({ rel, symlink: true });
    else if (entry.isDirectory()) out.push(...listEntries(dir, rel));
    else if (entry.isFile()) out.push({ rel, symlink: false });
  }
  return out.sort(byRel);
}

function byRel(a, b) {
  return a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0;
}

// sha256 over each entry's relative path and what git tracks of it: a symlink's target string, or a
// file's owner-executable bit (one bit, never the full mode, which differs by umask between machines),
// byte length and bytes. A rename, an added or removed file, a retargeted symlink, a chmod +x or one
// changed byte changes the result.
function contentHash(dir) {
  return hashEntries(listEntries(dir).map(({ rel, symlink }) => {
    const abs = path.join(dir, ...rel.split('/'));
    if (symlink) return { rel, symlink: true, target: fs.readlinkSync(abs) };
    return { rel, symlink: false, exec: !!(fs.statSync(abs).mode & 0o100), bytes: fs.readFileSync(abs) };
  }));
}

// The one hashing rule, shared by a directory on disk (`contentHash`) and a git tree (setup.js's
// `originContentHash`). entries: [{ rel, symlink: true, target } | { rel, symlink: false, exec, bytes }].
function hashEntries(entries) {
  const hash = crypto.createHash('sha256');
  const sorted = [...entries].sort(byRel);
  for (const e of sorted) {
    if (e.symlink) {
      hash.update(`${e.rel}\0link\0${e.target}\0`);
      continue;
    }
    hash.update(`${e.rel}\0${e.exec ? 'x' : '-'}\0${e.bytes.length}\0`);
    hash.update(e.bytes);
  }
  return hash.digest('hex');
}

const CAPTURE_MAX_BUFFER = 256 * 1024 * 1024;
const STDERR_TAIL_BYTES = 4096;

// Runs docker with stderr streaming live and a bounded stderr tail kept, which spawnSync cannot do alone:
// this child runs docker with its stdout sent to our stderr and its stderr teed to our stderr, then prints
// the last STDERR_TAIL_BYTES of docker's stderr on its own stdout. argv: [node, 'docker', ...dockerArgs].
// When the parent dies (a SIGKILL of `run` gives it no chance to clean up) this process is re-parented, which
// its once-a-second check sees: it kills docker with SIGKILL and exits 1, so nothing outlives the run.
const STREAM_WRAPPER = `
const { spawn } = require('child_process');
const c = spawn(process.argv[1], process.argv.slice(2), { stdio: ['ignore', 2, 'pipe'], windowsHide: true });
let tail = Buffer.alloc(0);
c.stderr.on('data', (d) => { process.stderr.write(d); tail = Buffer.concat([tail, d]).subarray(-${STDERR_TAIL_BYTES}); });
c.on('error', (e) => { process.stdout.write(Buffer.concat([tail, Buffer.from(String(e.message))])); process.exit(1); });
c.on('close', (s) => { process.stdout.write(tail); process.exit(s === null ? 1 : s); });
const parent = process.ppid;
setInterval(() => {
  if (process.ppid === parent) return;
  try { c.kill('SIGKILL'); } catch (_) { /* already gone */ }
  process.exit(1);
}, 1000).unref();
`;

// `makeDocker(spawn)` builds the runner `build` and later callers use: (args, { streamToStderr }) ->
// { status, stdout, stderr }. With `streamToStderr: true` docker's output goes live to this process's
// standard error (never standard output) and `stderr` holds only its tail; otherwise output is captured.
function makeDocker(spawn = spawnSync) {
  return function docker(args, opts = {}) {
    const { streamToStderr = false, ...spawnOpts } = opts;
    const r = streamToStderr
      ? spawn(process.execPath, ['-e', STREAM_WRAPPER, 'docker', ...args], {
          encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 2], ...spawnOpts,
        })
      : spawn('docker', args, { encoding: 'utf8', windowsHide: true, maxBuffer: CAPTURE_MAX_BUFFER, ...spawnOpts });
    if (r.error) {
      const failed = { status: 1, stdout: '', stderr: String(r.error.message) };
      return r.error.code ? { ...failed, errorCode: r.error.code } : failed;
    }
    const status = r.status === null || r.status === undefined ? 1 : r.status;
    if (streamToStderr) return { status, stdout: '', stderr: r.stdout || '' };
    return { status, stdout: r.stdout || '', stderr: r.stderr || '' };
  };
}

const defaultDocker = makeDocker();

function build(dir, tag, deps = {}) {
  const docker = deps.docker || defaultDocker;
  const r = docker(['build', '-t', tag, dir], { streamToStderr: true });
  if (r.status !== 0) throw new Error(`docker build failed (status ${r.status}): ${r.stderr}`);
}

function ciTag(hash) {
  return `ct-tests-ci:${hash}`;
}

// The `--mount` value that bind-mounts the main checkout read-only at its own path. Docker parses it as
// CSV: a field holding a comma or a double quote is quoted, with the quote doubled.
function mountSpec(main) {
  if (!/[",]/.test(main)) return `type=bind,src=${main},dst=${main},readonly`;
  const field = (s) => `"${s.replace(/"/g, '""')}"`;
  return `type=bind,${field(`src=${main}`)},${field(`dst=${main}`)},readonly`;
}

module.exports = { contentHash, hashEntries, build, defaultDocker, makeDocker, ciTag, mountSpec };
