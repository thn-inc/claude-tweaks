'use strict';

// tools/test-container/image.js: the content hash of the test image's source directory and the
// `docker build` call that tags it (#6645). Docker is never run: `build` takes a fake runner.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { contentHash, build, ciTag } = require('../tools/test-container/image');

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

test('build calls docker build with the directory and tag', () => {
  const calls = [];
  const docker = (args) => {
    calls.push(args);
    return { status: 0, stdout: '', stderr: '' };
  };
  build('/some/dir', 'ct-tests:abc', { docker });
  assert.deepStrictEqual(calls, [['build', '-t', 'ct-tests:abc', '/some/dir']]);
});

test("build throws with docker's stderr on a non-zero status", () => {
  const docker = () => ({ status: 1, stdout: '', stderr: 'no such base image' });
  assert.throws(() => build('/d', 't', { docker }), /no such base image/);
});

test('ciTag returns ct-tests-ci:{hash}', () => {
  assert.strictEqual(ciTag('abc123'), 'ct-tests-ci:abc123');
});
