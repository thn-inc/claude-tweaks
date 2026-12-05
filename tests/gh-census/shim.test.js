// tests/gh-census/shim.test.js
//
// #6658: tools/gh-census/gh-shim.sh records a call only while its window is open and never changes the real gh's result.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { scratchDir } = require('../helpers/tmp-dir');

const ROOT = path.join(__dirname, '..', '..');
const SHIM = path.join(ROOT, 'tools', 'gh-census', 'gh-shim.sh');
const { parseCensus } = require(path.join(ROOT, 'tools', 'gh-census', 'report.js'));

function setup(untilEpoch) {
  const dir = scratchDir('gh-census-');
  const stub = path.join(dir, 'real-gh');
  fs.writeFileSync(stub, '#!/bin/sh\nfor a in "$@"; do printf "%s|" "$a"; done\nexit 3\n', { mode: 0o755 });
  const census = path.join(dir, 'census');
  fs.mkdirSync(census);
  if (untilEpoch !== null) fs.writeFileSync(path.join(census, 'until'), `${untilEpoch}\n`);
  const r = spawnSync('/bin/sh', [SHIM, 'pr', 'view', '--jq', '', 'a\nb'], {
    env: { PATH: process.env.PATH, GH_CENSUS_REAL_GH: stub, GH_CENSUS_DIR: census, CLAUDE_CODE_SESSION_ID: 'sess-1' },
    encoding: 'utf8',
  });
  const log = path.join(census, 'calls.nul');
  return { r, log };
}

test('open window: real gh output and exit code pass through and one record round-trips', () => {
  const { r, log } = setup(Math.floor(Date.now() / 1000) + 600);
  assert.strictEqual(r.stdout, 'pr|view|--jq||a\nb|');
  assert.strictEqual(r.status, 3);
  const { records, torn } = parseCensus(fs.readFileSync(log));
  assert.strictEqual(torn, 0);
  assert.strictEqual(records.length, 1);
  assert.deepStrictEqual(records[0].argv, ['pr', 'view', '--jq', '', 'a\nb']);
  assert.strictEqual(records[0].session, 'sess-1');
});

test('closed window: no record, same stdout and exit code', () => {
  const { r, log } = setup(Math.floor(Date.now() / 1000) - 600);
  assert.strictEqual(r.stdout, 'pr|view|--jq||a\nb|');
  assert.strictEqual(r.status, 3);
  assert.strictEqual(fs.existsSync(log), false);
});

test('no until file: no record, same stdout and exit code', () => {
  const { r, log } = setup(null);
  assert.strictEqual(r.stdout, 'pr|view|--jq||a\nb|');
  assert.strictEqual(r.status, 3);
  assert.strictEqual(fs.existsSync(log), false);
});
