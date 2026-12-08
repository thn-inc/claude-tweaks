// `decide` (test-route) linearity budget (#6630) — a record, deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// plugin/bin/lib/hooks/test-route.js's decide reads a typed Bash line (any length a user or a model pastes) and
// a script's text (at most SCRIPT_MAX_BYTES = 262144 bytes, scanned with indexOf). Each shape below is one
// way the text can grow: many segments, an unterminated quote, a long chain of `cd` before the command, and a
// script of near-hits. Rows 1-3 end at a cap (rows 1 and 2 at the 65536-byte line cap, left as unread-line; row 3
// at the walk's cwd cap, left as checkout-unknown), so they prove each cap bails out in linear time, not that a
// line under the cap is read linearly; the later rows read a full-size script or a line just under the line cap
// to its end. No super-linear shape was found; each row asserts the verdict next to its clock. The
// verdict is asserted too so a fast wrong answer (an early bail-out) cannot pass. Wall-clock lives here, not in
// tests/ (tests/wall-clock-budget-conformance.test.js).
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decide } = require('../plugin/bin/lib/hooks/test-route');

const BUDGET_MS = 2000;
const SCRIPT_BYTES = 262144;

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-perf-test-route-')));
const root = path.join(base, 'repo');
fs.mkdirSync(path.join(root, '.git'), { recursive: true });
fs.mkdirSync(path.join(root, '.claude-tweaks'));
fs.mkdirSync(path.join(root, 'a'));
fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({
  checks: { tests: { unit: 'npm test' } },
  rules: [{ match: '**', suites: ['unit'], static: true }],
  testRuns: { commands: [{ run: 'npm test' }], files: ['*.test.js'], ignore: [] },
}));
fs.mkdirSync(path.join(root, '.claude'));
fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(ct-test-run:*)'] } }));
fs.mkdirSync(path.join(base, 'home'));
// A script outside the checkout (the script step reads those), whose text is SCRIPT_BYTES of near-hits.
const scriptText = 'npm tes'.repeat(Math.ceil(SCRIPT_BYTES / 7)).slice(0, SCRIPT_BYTES);
fs.writeFileSync(path.join(base, 'run.sh'), scriptText);
// A script whose every line holds the declared command inside a double-quoted string (the quote state is read
// once as the hits move forward).
fs.writeFileSync(path.join(base, 'quoted.sh'), 'echo "npm test"; '.repeat(Math.ceil(SCRIPT_BYTES / 17)).slice(0, SCRIPT_BYTES));

after(() => fs.rmSync(base, { recursive: true, force: true }));

const env = { TMPDIR: base, TEMP: base, HOME: path.join(base, 'home') };
const run = (command, extra = {}) => {
  const payload = { tool_name: 'Bash', tool_input: { command }, cwd: root, session_id: 's', permission_mode: 'default' };
  const start = performance.now();
  const value = decide(payload, { env, homeDir: () => path.join(base, 'home'), session: { routing: 'on' }, ...extra });
  return { value, ms: performance.now() - start };
};

test('decide: 20000 declared-test segments (a 200000-byte line) stay linear and are left as typed', () => {
  const { value, ms } = run('npm test; '.repeat(20000));
  assert.strictEqual(value.action, 'leave');
  assert.strictEqual(value.reason, 'unread-line');
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('decide: a 200000-character unterminated quote stays linear and is left as typed', () => {
  const { value, ms } = run('"'.repeat(200000));
  assert.strictEqual(value.action, 'leave');
  assert.strictEqual(value.reason, 'unread-line');
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('decide: 5000 chained cd words before a declared test stay linear and the call is left with checkout-unknown', () => {
  const { value, ms } = run(`${'cd a && '.repeat(5000)}npm test`);
  assert.strictEqual(value.action, 'leave');
  assert.strictEqual(value.reason, 'checkout-unknown');
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('decide: a 262144-byte script of near-hits is read once, scanned in linear time and allowed', () => {
  const reads = [];
  const real = (abs, max) => {
    reads.push([abs, max]);
    return fs.readFileSync(abs, 'utf8').slice(0, max);
  };
  const { value, ms } = run('sh ../run.sh', { readFile: (abs, max) => (abs.endsWith('run.sh') ? real(abs, max) : fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null) });
  assert.strictEqual(value.action, 'leave');
  assert.strictEqual(value.reason, undefined);
  assert.strictEqual(reads.length, 1, 'the script text was read');
  assert.strictEqual(reads[0][1], SCRIPT_BYTES);
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('decide: a 262144-byte script of quoted hits is read in linear time and allowed', () => {
  const { value, ms } = run('sh ../quoted.sh');
  assert.strictEqual(value.action, 'leave');
  assert.strictEqual(value.reason, undefined);
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});

test('decide: a line just under the line cap of substitutions holding near-hits is read to its end in linear time', () => {
  const command = 'X=$(npm tes); '.repeat(4600);
  assert.ok(command.length < 65536);
  const { value, ms } = run(command);
  assert.strictEqual(value.action, 'leave');
  assert.strictEqual(value.reason, undefined);
  assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
});
