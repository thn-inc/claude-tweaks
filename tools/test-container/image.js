'use strict';

// The test image's source directory, hashed and built (#6645). `contentHash` names an image by what is in
// its directory, so an unchanged directory reuses the image it built before; `build` shells to
// `docker build`; `ciTag` is the one spelling of the tag CI's build job saves and `run` looks for.
// Maintainer tooling: nothing under tools/ ships.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Every file under `dir`, as posix-relative paths in sorted order.
function listFiles(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(dir, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out.sort();
}

// sha256 over each file's relative path, byte length and bytes, so a rename, an added or a removed file,
// or one changed byte changes the result.
function contentHash(dir) {
  const hash = crypto.createHash('sha256');
  for (const rel of listFiles(dir)) {
    const bytes = fs.readFileSync(path.join(dir, ...rel.split('/')));
    hash.update(`${rel}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

function defaultDocker(args, opts = {}) {
  const r = spawnSync('docker', args, { encoding: 'utf8', windowsHide: true, ...opts });
  if (r.error) return { status: 1, stdout: '', stderr: String(r.error.message) };
  return { status: r.status === null ? 1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function build(dir, tag, deps = {}) {
  const docker = deps.docker || defaultDocker;
  const r = docker(['build', '-t', tag, dir]);
  if (r.status !== 0) throw new Error(`docker build failed (status ${r.status}): ${r.stderr}`);
}

function ciTag(hash) {
  return `ct-tests-ci:${hash}`;
}

module.exports = { contentHash, build, defaultDocker, ciTag };
