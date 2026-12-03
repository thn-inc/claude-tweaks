'use strict';
// The reader behind Merge's fact "no serious finding open" (#6386): findings.js's noOpenFinding (the Review part's, #6385),
// and the detail facts.js's noOpenFindingFact gives for each answer it reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { noOpenFinding, FINDINGS_FILE } = require('../../../plugin/bin/lib/engine/findings');
const { noOpenFindingFact } = require('../../../plugin/bin/lib/engine/facts');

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
const both = (dir) => ({ reader: noOpenFinding(dir), ...noOpenFindingFact({ itemDir: dir }) });

test('the fact passes for a valid file with no open finding, for each other state', () => {
  for (const findings of [[finding('f1', 'listed')], [finding('f1', 'fixed')], [finding('f1', 'filed #12')], [finding('f1', 'filing')], []]) {
    assert.deepEqual(both(folder(doc(findings))), { reader: true, ok: true, detail: 'findings file: none open' }, JSON.stringify(findings));
  }
});

test('the fact fails for an open finding and names it', () => {
  assert.deepEqual(both(folder(doc([finding('f1', 'listed'), finding('f2', 'open'), finding('f3', 'open')]))), { reader: false, ok: false, detail: 'findings f2, f3 are open' });
  assert.equal(noOpenFindingFact({ itemDir: folder(doc([finding('f2', 'open')])) }).detail, 'finding f2 is open');
});

test('the fact cuts a long finding id', () => {
  const r = noOpenFindingFact({ itemDir: folder(doc([finding(`f${'x'.repeat(100)}`, 'open')])) });
  assert.equal(r.ok, false);
  assert.ok(r.detail.length < 90, r.detail);
  assert.match(r.detail, /\.\.\. is open$/);
});

test('the fact fails for a missing file', () => {
  const r = both(folder());
  assert.deepEqual([r.reader, r.ok], [false, false]);
  assert.match(r.detail, /no findings file/);
});

test('the fact fails for an invalid file, in one line', () => {
  for (const text of ['{not json', JSON.stringify({ v: 1, findings: [] })]) {
    const r = both(folder(text));
    assert.deepEqual([r.reader, r.ok], [false, false], text);
    assert.match(r.detail, /not valid/);
    assert.doesNotMatch(r.detail, /\n/);
  }
});

test('the fact refuses a link', () => {
  const real = folder(doc([]));
  const dir = folder();
  fs.symlinkSync(path.join(real, FINDINGS_FILE), path.join(dir, FINDINGS_FILE));
  const r = both(dir);
  assert.deepEqual([r.reader, r.ok], [false, false]);
  assert.match(r.detail, /not valid/);
});
