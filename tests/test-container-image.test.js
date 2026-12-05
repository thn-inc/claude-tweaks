'use strict';

// tools/test-container/image.js: the content hash of the test image's source directory and the
// `docker build` call that tags it (#6645). Docker is never run: `build` takes a fake runner.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { contentHash, build, ciTag, makeDocker } = require('../tools/test-container/image');

const FILES = {
  'Dockerfile': 'FROM node:20\nRUN true\n',
  'entry.js': 'console.log("hi");\n',
  'lib/helper.sh': '#!/bin/sh\necho helper\n',
};

function makeTree(files = FILES) {
  const dir = scratchDir('ct-image-');
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  return dir;
}

const HEX64 = /^[0-9a-f]{64}$/;

test('AC7.1: two copies of the directory hash the same', () => {
  const a = contentHash(makeTree());
  const b = contentHash(makeTree());
  assert.match(a, HEX64);
  assert.strictEqual(a, b);
});

test('AC7.2: one changed byte in any file changes the hash', () => {
  const base = contentHash(makeTree());
  for (const rel of Object.keys(FILES)) {
    const dir = makeTree({ ...FILES, [rel]: FILES[rel].replace(/.$/s, 'X') });
    assert.notStrictEqual(contentHash(dir), base, `changing ${rel} must change the hash`);
  }
});

test('AC7.3: an added file changes the hash', () => {
  const base = contentHash(makeTree());
  assert.notStrictEqual(contentHash(makeTree({ ...FILES, 'extra.txt': 'x' })), base);
});

test('AC7.4: a removed file changes the hash', () => {
  const base = contentHash(makeTree());
  const { 'entry.js': _gone, ...rest } = FILES;
  assert.notStrictEqual(contentHash(makeTree(rest)), base);
});

test('a rename with the same bytes changes the hash', () => {
  const { 'entry.js': bytes, ...rest } = FILES;
  const renamed = makeTree({ ...rest, 'main.js': bytes });
  assert.notStrictEqual(contentHash(renamed), contentHash(makeTree()));
});

test('contentHash of an empty directory is a stable 64-char hex', () => {
  const a = contentHash(scratchDir('ct-image-empty-'));
  assert.match(a, HEX64);
  assert.strictEqual(a, contentHash(scratchDir('ct-image-empty-')));
});

test('swapping two files contents without renaming them changes the hash', () => {
  const swapped = makeTree({ ...FILES, 'Dockerfile': FILES['entry.js'], 'entry.js': FILES['Dockerfile'] });
  assert.notStrictEqual(contentHash(swapped), contentHash(makeTree()));
});

test('retargeting a symlink changes the hash', (t) => {
  const dir = makeTree();
  try {
    fs.symlinkSync('entry.js', path.join(dir, 'link'));
  } catch (e) {
    t.skip(`cannot create symlinks here: ${e.code}`);
    return;
  }
  const before = contentHash(dir);
  fs.unlinkSync(path.join(dir, 'link'));
  fs.symlinkSync('Dockerfile', path.join(dir, 'link'));
  assert.notStrictEqual(contentHash(dir), before);
});

test('chmod +x on a file changes the hash', { skip: process.platform === 'win32' && 'Windows has no executable bit to set' }, () => {
  const dir = makeTree();
  const before = contentHash(dir);
  fs.chmodSync(path.join(dir, 'entry.js'), 0o755);
  assert.notStrictEqual(contentHash(dir), before);
});

test('build calls docker build with the directory and tag, asking the runner to stream', () => {
  const calls = [];
  const docker = (args, opts) => {
    calls.push([args, opts]);
    return { status: 0, stdout: '', stderr: '' };
  };
  build('/some/dir', 'ct-tests:abc', { docker });
  assert.deepStrictEqual(calls, [[['build', '-t', 'ct-tests:abc', '/some/dir'], { streamToStderr: true }]]);
});

test("build throws with docker's stderr on a non-zero status", () => {
  const docker = () => ({ status: 1, stdout: '', stderr: 'no such base image' });
  assert.throws(() => build('/d', 't', { docker }), /no such base image/);
});

test('the runner captures with a large maxBuffer when not streaming', () => {
  let seen;
  const spawn = (cmd, args, opts) => {
    seen = { cmd, args, opts };
    return { status: 0, stdout: 'out', stderr: 'err' };
  };
  const r = makeDocker(spawn)(['images']);
  assert.deepStrictEqual(r, { status: 0, stdout: 'out', stderr: 'err' });
  assert.strictEqual(seen.cmd, 'docker');
  assert.deepStrictEqual(seen.args, ['images']);
  assert.ok(seen.opts.maxBuffer >= 64 * 1024 * 1024);
  assert.strictEqual(seen.opts.windowsHide, true);
});

test('the runner streams through a child that keeps stderr off captured stdout and returns its tail', () => {
  let seen;
  const spawn = (cmd, args, opts) => {
    seen = { cmd, args, opts };
    return { status: 2, stdout: 'last stderr lines', stderr: null };
  };
  const r = makeDocker(spawn)(['build', '-t', 'x', '/d'], { streamToStderr: true });
  assert.deepStrictEqual(r, { status: 2, stdout: '', stderr: 'last stderr lines' });
  assert.strictEqual(seen.cmd, process.execPath);
  assert.deepStrictEqual(seen.args.slice(2), ['docker', 'build', '-t', 'x', '/d']);
  assert.strictEqual(seen.opts.stdio[2], 2, 'the child inherits our stderr, never our stdout');
  assert.strictEqual(seen.opts.windowsHide, true);
});

test('the runner maps a spawn error to status 1 with its message, in both modes', () => {
  const spawn = () => ({ error: new Error('spawn docker ENOENT'), status: null });
  assert.deepStrictEqual(makeDocker(spawn)(['info']), { status: 1, stdout: '', stderr: 'spawn docker ENOENT' });
  assert.deepStrictEqual(makeDocker(spawn)(['build'], { streamToStderr: true }), {
    status: 1, stdout: '', stderr: 'spawn docker ENOENT',
  });
});

test('the runner maps a null status (killed child) to 1', () => {
  assert.strictEqual(makeDocker(() => ({ status: null, stdout: '', stderr: '' }))(['info']).status, 1);
});

test('ciTag returns ct-tests-ci:{hash}', () => {
  assert.strictEqual(ciTag('abc123'), 'ct-tests-ci:abc123');
});
