// Lane command-name linearity budget (#6855) — deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// commandsOf (plugin/bin/lib/lane/names.js) names every command of a Bash call in the hook before
// the call runs, on text no caller bounds. The walker it reads was probed linear on these shapes
// (2026-12-08: 20000 segments 83 ms, a 200000-digit word 63 ms, 20000 unclosed $( 41 ms, 20000
// path words 31 ms); no super-linear shape was found in names.js's own work. Each test asserts the
// verdict as well as the time, so a fix that changes the answer is caught. Lives outside tests/
// because a wall-clock assertion flakes under sibling-suite load.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { commandsOf } = require('../plugin/bin/lib/lane/names');

const BUDGET_MS = 2000;
const ROOT = path.resolve('/wt');

function timed(call, exists = () => false) {
  const start = performance.now();
  const out = commandsOf(call, { cwd: ROOT, worktreeRoot: ROOT, exists });
  return { out, ms: performance.now() - start };
}

test('20000 segments: one name each, linear', () => {
  const { out, ms } = timed('npm test; '.repeat(20000));
  assert.equal(out.length, 20000);
  assert.ok(out.every((c) => c.name === '. \u00b7 npm test'));
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('one 200000-digit word: one <n>, linear', () => {
  const { out, ms } = timed('echo ' + '1'.repeat(200000));
  assert.deepEqual(out.map((c) => c.name), ['. \u00b7 echo <n>']);
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('20000 unclosed $(: one whole-call command, linear', () => {
  const { out, ms } = timed('echo ' + '$(a '.repeat(20000));
  assert.equal(out.length, 1);
  assert.equal(out[0].words.length, 20001);
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('20000 path words: one <files>, linear', () => {
  const { out, ms } = timed('pnpm vitest run ' + 'src/a.test.ts '.repeat(20000), () => true);
  assert.deepEqual(out.map((c) => c.name), ['. \u00b7 pnpm vitest run <files>']);
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('a bash -c word of 50000 path pieces: one <files>, linear', () => {
  const { out, ms } = timed('bash -c "' + 'a/b '.repeat(50000) + '"', (p) => !p.includes(' '));
  assert.deepEqual(out.map((c) => c.name), ['. \u00b7 bash -c <files>']);
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});
