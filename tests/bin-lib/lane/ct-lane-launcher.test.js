'use strict';
// ct-lane launcher (#6854): tracked as an executable, the no-node branch prints
// the nothing-ran line and exits 127, and with node it runs lane.js. POSIX only:
// the launcher is a sh script and git modes mean nothing on a Windows checkout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { readText } = require('../../helpers/read-skill');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const LAUNCHER = path.join(ROOT, 'plugin', 'bin', 'ct-lane');
const POSIX = { skip: process.platform === 'win32' };

test('AC16.1: the launcher is tracked as mode 100755', POSIX, () => {
  const r = spawnSync('git', ['ls-files', '-s', '--', 'plugin/bin/ct-lane'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^100755 /);
});

test('AC16.2: with no node found it prints the nothing-ran line and exits 127', POSIX, () => {
  const base = scratchDir('ct-lane-launcher-');
  const emptyBin = path.join(base, 'bin');
  const home = path.join(base, 'home');
  fs.mkdirSync(emptyBin);
  fs.mkdirSync(home);
  try {
    const env = { PATH: emptyBin, HOME: home, CLAUDE_TWEAKS_NODE_CANDIDATES: '' };
    const r = spawnSync('/bin/sh', [LAUNCHER, 'mode'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 127);
    assert.equal(r.stdout, 'ct-lane: node was not found — nothing ran.\n');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('the launcher runs lane.js with node on PATH', POSIX, () => {
  const base = scratchDir('ct-lane-launcher-');
  const nodeBin = path.join(base, 'bin');
  fs.mkdirSync(nodeBin);
  fs.symlinkSync(process.execPath, path.join(nodeBin, 'node'));
  try {
    const env = { PATH: nodeBin, HOME: base, CT_LANE_HOME: path.join(base, 'lane'), CT_LANE_TMP: path.join(base, 'tmp') };
    const r = spawnSync('/bin/sh', [LAUNCHER, 'mode'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'off (as shipped). Nothing is recorded and nothing waits. To record: ct-lane mode recording\n');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('gitattributes keeps ct-lane LF', POSIX, () => {
  const text = readText(path.join(ROOT, 'plugin', '.gitattributes'));
  assert.ok(text.split('\n').includes('bin/ct-lane text eol=lf'));
});
