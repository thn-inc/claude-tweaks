'use strict';
// The engine's failing-base marker (#6999's contract, carried by #7012, whose door reads it).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const MOD = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine', 'base-failed-marker.js');
const { markerLine, hasBaseFailedMarker, CHANGED } = require(MOD);
const SHA = 'a0f99e6c1b2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f';
const MAIN = '<!-- engine-base-failed claude-tweaks a0f99e6 main -->';
const CANNOT = '<!-- engine-base-failed claude-tweaks a0f99e6 cannot-tell -->';

test('markerLine writes the main and the cannot-tell line exactly', () => {
  assert.strictEqual(markerLine('claude-tweaks', SHA, 'main'), MAIN);
  assert.strictEqual(markerLine('claude-tweaks', SHA, 'cannot-tell'), CANNOT);
});

test('hasBaseFailedMarker finds the line among others, with CRLF line ends and with leading spaces', () => {
  const lf = `Title\n\nSome text.\n${MAIN}\nmore\n`;
  assert.strictEqual(hasBaseFailedMarker(lf), true);
  assert.strictEqual(hasBaseFailedMarker(lf.replace(/\n/g, '\r\n')), true);
  assert.strictEqual(hasBaseFailedMarker(`x\n   ${MAIN}\n`), true);
  assert.strictEqual(hasBaseFailedMarker(`x\n${CANNOT}`), true);
});

test('round trip: each value with a sha of 7, 12 and 40 characters', () => {
  for (const changed of ['main', 'machine', 'cannot-tell']) {
    for (const n of [7, 12, 40]) assert.strictEqual(hasBaseFailedMarker(markerLine('claude-tweaks', SHA.slice(0, n), changed)), true, `${changed} ${n}`);
  }
});

test('every CHANGED value round-trips through the reader', () => {
  for (const changed of CHANGED) assert.strictEqual(hasBaseFailedMarker(markerLine('claude-tweaks', SHA, changed)), true, changed);
});

test('markerLine throws for a 6-character, an uppercase or a non-hex sha, an unknown value and a bad repository name', () => {
  for (const sha of ['a0f99e', 'A0F99E6', 'a0f99e6z']) assert.throws(() => markerLine('claude-tweaks', sha, 'main'), TypeError, sha);
  assert.throws(() => markerLine('claude-tweaks', SHA, 'other'), TypeError);
  for (const repo of ['owner/name', 'has space', '']) assert.throws(() => markerLine(repo, SHA, 'main'), TypeError, repo);
});

test('hasBaseFailedMarker is false inside a longer line, for another value, for a missing or non-string body and for another marker', () => {
  for (const body of [`see ${MAIN} here`, '<!-- engine-base-failed claude-tweaks a0f99e6 other -->', undefined, null, 42, '<!-- engine-question claude-tweaks#5 q1 test -->']) {
    assert.strictEqual(hasBaseFailedMarker(body), false, String(body));
  }
});

test('requiring the module loads no other file', () => {
  const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(MOD)}); process.stdout.write(JSON.stringify(Object.keys(require.cache)))`], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), [MOD]);
});
