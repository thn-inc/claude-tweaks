'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathRowsOf, testsTouched } = require('../../tools/engine-replay-score/build-set');

test('pathRowsOf: screen, protected at any depth, scored, else null', () => {
  const card = { screens: ['app/screens/**'] };
  const one = (f) => pathRowsOf({ files: [f], card });
  assert.deepEqual(one('app/screens/a.js'), { row: 'screen', path: 'app/screens/a.js' });
  for (const f of ['.git', 'x/.git/config', 'docs/.vscode/s.json', '.claude/settings.json']) {
    assert.deepEqual(one(f), { row: 'protected', path: f }, f);
  }
  assert.equal(one('.gitignore'), null);
  assert.equal(one('x.claude/settings.json'), null);
  assert.deepEqual(one('plugin/engine/process.json'), { row: 'scored', path: 'plugin/engine/process.json' });
  assert.deepEqual(one('docs/workers/hooks.md'), { row: 'scored', path: 'docs/workers/hooks.md' });
});

test('pathRowsOf: row order wins over file order', () => {
  const card = { screens: ['app/screens/**', 'x/.git/**'] };
  assert.deepEqual(pathRowsOf({ files: ['x/.git/c'], card }), { row: 'screen', path: 'x/.git/c' });
  assert.deepEqual(pathRowsOf({ files: ['a/.git', 'app/screens/b.js'], card }), { row: 'screen', path: 'app/screens/b.js' });
});

test('testsTouched keeps tests/**/*.test.js only', () => {
  assert.deepEqual(testsTouched(['tests/a.test.js', 'tests/helpers/x.js', 'src/a.test.js']), ['tests/a.test.js']);
});
