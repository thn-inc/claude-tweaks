'use strict';
// The engine's setup-steps document (#6389): AC5.1 — it names no person, account or machine.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));

const DOC = path.join(ROOT, 'docs', 'engine-setup.md');

const SHAPES = [
  ['unix path', /(?:^|[\s"'(=:`<[])\/(?:Users|home)\/[^\s/`]+/],
  ['windows path', /[A-Za-z]:\\{1,2}Users\\/],
  ['e-mail address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]+/],
  ['@-account', /(?:^|[\s(])@[A-Za-z0-9][A-Za-z0-9-]*/m],
  ['.local host name', /\b[\w-]+\.local\b/],
];

// One message per line per shape hit, naming the shape.
function scanForPersonal(text) {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    for (const [name, re] of SHAPES) {
      if (re.test(line)) hits.push(`line ${i + 1}: ${name}`);
    }
  });
  return hits;
}

test('AC5.1: the setup steps name no person, account or machine', () => {
  assert.deepStrictEqual(scanForPersonal(readText(DOC)), []);
});

test('AC5.1 control: each personal shape is caught, by its own shape', () => {
  const cases = [
    ['/Users/someone/x', 'unix path'],
    ['see </Users/someone/x>', 'unix path'],
    ['see [/home/someone/x]', 'unix path'],
    ['C:\\Users\\someone', 'windows path'],
    ['C:\\\\Users\\\\someone', 'windows path'],
    ['name@example.com', 'e-mail address'],
    ['@someone', '@-account'],
    ['host.local', '.local host name'],
  ];
  for (const [line, shape] of cases) {
    assert.deepStrictEqual(scanForPersonal(line), [`line 1: ${shape}`], line);
  }
  const hits = scanForPersonal(`${readText(DOC)}\n${cases.map((c) => c[0]).join('\n')}`);
  assert.strictEqual(hits.length, cases.length, hits.join('\n'));
});

test('AC5.1 control: a relative path with home or Users in it is not a local path', () => {
  assert.deepStrictEqual(scanForPersonal('docs/home/x and src/Users/y'), []);
});

test('the setup steps cover the identity, the weights file, the baseline and switching on', () => {
  const text = readText(DOC);
  for (const h of ["## The engine's GitHub identity", '## The weights file', '## The baseline', '## Switching the loop on']) {
    assert.ok(text.split('\n').includes(h), `missing heading ${h}`);
  }
  for (const w of ['engine: on', 'merge-grants-from', 'weights.json', 'tools/engine-baseline.js', 'write', 'admin']) {
    assert.ok(text.includes(w), `missing ${w}`);
  }
});
