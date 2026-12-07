'use strict';
const { test } = require('node:test');
const assert = require('node:assert');

const { matchesJobTemplate } = require('../../plugin/bin/lib/ci-job-template');

test('AC11.1: matchesJobTemplate matches literal parts in order and builds no pattern from the names', () => {
  assert.strictEqual(matchesJobTemplate('Test (${{ matrix.package }})', 'Test (packages/core)'), true);
  assert.strictEqual(matchesJobTemplate('Test (${{ a }}, shard ${{ b }}/${{ c }})', 'Test (apps/web, shard 1/3)'), true);
  assert.strictEqual(matchesJobTemplate('Test (a+b) [${{ x }}]', 'Test (a+b) [1]'), true);
  assert.strictEqual(matchesJobTemplate('Test (a+b) [${{ x }}]', 'Test (aab) [1]'), false);
  assert.strictEqual(matchesJobTemplate('Test (${{ x }})', 'Test ()'), false);
  assert.strictEqual(matchesJobTemplate('Test (${{ x', 'Test (${{ x'), false);
  assert.strictEqual(matchesJobTemplate('static', 'static'), false);
  assert.strictEqual(matchesJobTemplate('Test (${{ x }})', `Test (${'p'.repeat(5000)})`), true);
  assert.strictEqual(matchesJobTemplate('Test (${{ x }})', `Test (${'p'.repeat(5000)}`), false);
  assert.strictEqual(matchesJobTemplate('a${{x}}ba${{y}}c', 'aXbaYc'), true);
  assert.strictEqual(matchesJobTemplate('a${{x}}ba${{y}}c', 'aXbYc'), false);
});

test('matchesJobTemplate never matches a template with no literal text', () => {
  assert.strictEqual(matchesJobTemplate('${{ matrix.target }}', 'unit-tests'), false);
  assert.strictEqual(matchesJobTemplate('${{ a }}${{ b }}', 'unit-tests'), false);
  assert.strictEqual(matchesJobTemplate(' ${{ a }}', ' x'), true);
});

test('AC7.2: ci-source.js no longer exports matchesJobTemplate; ci-source-jobs and classify import the shared one', () => {
  assert.equal('matchesJobTemplate' in require('../../plugin/bin/lib/verify/ci-source'), false);
});
