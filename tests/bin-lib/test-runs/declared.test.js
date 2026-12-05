'use strict';

const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');

const { readTestRuns, splitWords, matchCommand } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'test-runs', 'declared.js'));

const ROOT = '/repo';
const DECL_PATH = path.join(ROOT, '.claude-tweaks', 'verify-scope.json');

function fakeFs(files) {
  return {
    readFileSync: (p) => {
      if (!(p in files)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
      return files[p];
    },
  };
}

function declWith(extra) {
  return JSON.stringify({
    checks: { tests: { api: 'pnpm --filter api test' } },
    rules: [{ match: 'apps/api/**', suites: ['api'], static: true }],
    ...extra,
  });
}

test('AC4.1: the longest run wins when two entries match', () => {
  const commands = [{ run: 'npm test' }, { run: 'npm test -- --full' }];
  assert.strictEqual(matchCommand(commands, ['npm', 'test', '--', '--full']), commands[1]);
  assert.strictEqual(matchCommand(commands, ['npm', 'test', 'x.test.js']), commands[0]);
});

test('AC4.1: matches whole words only', () => {
  assert.strictEqual(matchCommand([{ run: 'npm test' }], ['npm', 'testx']), null);
});

test('AC4.1: an undeclared command matches nothing', () => {
  const commands = [{ run: 'npm test' }];
  assert.strictEqual(matchCommand(commands, ['go', 'test']), null);
  assert.strictEqual(matchCommand(commands, []), null);
  assert.strictEqual(matchCommand(commands, 'npm test'), null);
  assert.strictEqual(matchCommand('nope', ['npm', 'test']), null);
  assert.strictEqual(matchCommand([{ run: '  ' }], ['go', 'test']), null);
  assert.strictEqual(matchCommand([{ run: 5 }, {}], ['go', 'test']), null);
});

test('splitWords trims, splits on whitespace runs and drops empties', () => {
  assert.deepStrictEqual(splitWords('  npm   test\t-- x '), ['npm', 'test', '--', 'x']);
  assert.deepStrictEqual(splitWords('   '), []);
});

test('AC5.1: no verify declaration', () => {
  assert.deepStrictEqual(readTestRuns(ROOT, { fs: fakeFs({}) }), { status: 'no-declaration' });
});

test("AC5.1: invalid carries the parser's errors", () => {
  const r = readTestRuns(ROOT, { fs: fakeFs({ [DECL_PATH]: declWith({ testRuns: 5 }) }) });
  assert.strictEqual(r.status, 'invalid');
  assert.ok(r.errors.includes('testRuns: must be false or an object of {commands, files, workerEnv?, ignore?}'));
  const bad = readTestRuns(ROOT, { fs: fakeFs({ [DECL_PATH]: '{nope' }) });
  assert.strictEqual(bad.status, 'invalid');
  assert.match(bad.errors[0], /could not parse JSON/);
});

test('AC5.2: it never throws', () => {
  const eacces = { readFileSync: () => { const e = new Error('denied'); e.code = 'EACCES'; throw e; } };
  assert.strictEqual(readTestRuns(ROOT, { fs: eacces }).status, 'invalid');
  const boom = { readFileSync: () => { throw 'boom'; } }; // eslint-disable-line no-throw-literal
  const r = readTestRuns(ROOT, { fs: boom });
  assert.strictEqual(r.status, 'invalid');
  assert.ok(Array.isArray(r.errors) && r.errors.length === 1);
  assert.ok(r.errors[0].includes('boom'), r.errors[0]);
  const noRoot = readTestRuns(undefined);
  assert.strictEqual(noRoot.status, 'invalid');
  assert.deepStrictEqual(noRoot.errors, ['test-runs: root must be a non-empty path']);
  assert.strictEqual(readTestRuns('').status, 'invalid');
  const nowhere = path.join(os.tmpdir(), 'ct-test-runs-none-' + process.pid + '-' + Date.now());
  assert.deepStrictEqual(readTestRuns(nowhere, null), { status: 'no-declaration' });
});

test('the absent, declined and declared outcomes', () => {
  assert.deepStrictEqual(readTestRuns(ROOT, { fs: fakeFs({ [DECL_PATH]: declWith({}) }) }), { status: 'absent' });
  assert.deepStrictEqual(readTestRuns(ROOT, { fs: fakeFs({ [DECL_PATH]: declWith({ testRuns: false }) }) }), { status: 'declined' });
  const r = readTestRuns(ROOT, {
    fs: fakeFs({ [DECL_PATH]: declWith({ testRuns: { commands: [{ run: 'pnpm test', picksFiles: true }], files: ['apps/**/*.test.ts'], workerEnv: ['W'], ignore: ['zsh tests/'] } }) }),
  });
  assert.deepStrictEqual(r, {
    status: 'declared',
    commands: [{ run: 'pnpm test', via: null, picksFiles: true, from: null, suite: null }],
    files: ['apps/**/*.test.ts'],
    workerEnv: ['W'],
    ignore: ['zsh tests/'],
  });
});
