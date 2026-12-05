'use strict';
// ct-test-run launcher (#6629): tracked as an executable, and the no-node
// branch prints the nothing-ran line and exits 127. POSIX only: the launcher is
// a sh script and git modes mean nothing on a Windows checkout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const LAUNCHER = path.join(ROOT, 'plugin', 'bin', 'ct-test-run');
const POSIX = { skip: process.platform === 'win32' };

test('AC10.1: the launcher is tracked as mode 100755', POSIX, () => {
  const r = spawnSync('git', ['ls-files', '-s', '--', 'plugin/bin/ct-test-run'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^100755 /);
});

test('AC10.2: with no node on PATH and no saved node path it exits non-zero with the nothing-ran line', POSIX, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-launcher-'));
  const emptyBin = path.join(base, 'bin');
  const home = path.join(base, 'home');
  fs.mkdirSync(emptyBin);
  fs.mkdirSync(home);
  try {
    const env = { PATH: emptyBin, HOME: home, CLAUDE_TWEAKS_NODE_CANDIDATES: '' };
    const r = spawnSync('/bin/sh', [LAUNCHER, '--', 'true'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 127);
    assert.equal(r.stdout, 'test-run: node was not found — nothing ran.\n');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
