'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { noOpenFinding, FINDINGS_FILE } = require('../../../plugin/bin/lib/engine/findings');

const readings = { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'nothing else' };
const finding = (id, state) => ({ id, inside: true, ship: true, where: 'a.js:1', text: 'a thing', state });
const doc = (findings) => ({ v: 1, readings, findings });

const made = [];
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

function folder(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findings-'));
  made.push(dir);
  if (text !== undefined) fs.writeFileSync(path.join(dir, FINDINGS_FILE), typeof text === 'string' ? text : JSON.stringify(text));
  return dir;
}

test('noOpenFinding passes for a valid file with no open finding, for each other state', () => {
  for (const findings of [[finding('f1', 'listed')], [finding('f1', 'fixed')], [finding('f1', 'filed #12')], []]) {
    const r = noOpenFinding(folder(doc(findings)));
    assert.equal(r.ok, true, JSON.stringify(findings));
    assert.equal(r.why, 'findings file: none open');
  }
});

test('noOpenFinding fails for an open finding', () => {
  const r = noOpenFinding(folder(doc([finding('f1', 'listed'), finding('f2', 'open'), finding('f3', 'open')])));
  assert.equal(r.ok, false);
  assert.equal(r.why, 'findings f2, f3 are open');
  assert.equal(noOpenFinding(folder(doc([finding('f2', 'open')]))).why, 'finding f2 is open');
});

test('noOpenFinding cuts a long finding id', () => {
  const r = noOpenFinding(folder(doc([finding(`f${'x'.repeat(100)}`, 'open')])));
  assert.equal(r.ok, false);
  assert.ok(r.why.length < 90, r.why);
  assert.match(r.why, /\.\.\. is open$/);
});

test('noOpenFinding fails for a missing file', () => {
  const r = noOpenFinding(folder());
  assert.equal(r.ok, false);
  assert.match(r.why, /no findings file/);
});

test('noOpenFinding fails for an invalid file', () => {
  for (const text of ['{not json', JSON.stringify({ v: 1, findings: [] })]) {
    const r = noOpenFinding(folder(text));
    assert.equal(r.ok, false, text);
    assert.match(r.why, /not valid/);
    assert.doesNotMatch(r.why, /\n/);
  }
});

test('noOpenFinding refuses a link', () => {
  const real = folder(doc([]));
  const dir = folder();
  fs.symlinkSync(path.join(real, FINDINGS_FILE), path.join(dir, FINDINGS_FILE));
  const r = noOpenFinding(dir);
  assert.equal(r.ok, false);
  assert.match(r.why, /not valid/);
});
