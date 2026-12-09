// Bash hook prefilter skip-path budget (#3074) — deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// hooks.json registers ONE unconditional Bash handler per tool-use event, so
// EVERY Bash tool call spawns `node bin/hooks.js` twice (pre + post; the exec-form
// registration, #6700). What keeps that affordable is the skip path:
// bash-prefilter.js decides before bin/hooks.js's heavy requires load. This pins
// that the skip path stays a thin layer over bare Node startup. Lives outside
// tests/ for the same reason perf/statusline-render.test.js does (wall-clock
// under sibling-suite load).
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HOOKS = path.resolve(__dirname, '..', 'plugin', 'bin', 'hooks.js');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-perf-prefilter-'));
// A fresh, non-policy git repo: the full-path payload (`git commit -m x`) makes the
// hook evaluate the commit, but nothing is committed. Never the claude-tweaks repo.
const REPO = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-perf-prefilter-repo-'));
execFileSync('git', ['init', '-q', REPO]);
// #6630: a folder in no git checkout, where a call that starts no test is a cache hit with no session file.
const NOGIT = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-perf-prefilter-nogit-'));

after(() => {
  fs.rmSync(SANDBOX, { recursive: true, force: true });
  fs.rmSync(REPO, { recursive: true, force: true });
  fs.rmSync(ROUTE_REPO, { recursive: true, force: true });
  fs.rmSync(NOGIT, { recursive: true, force: true });
});

// #6630: a call that starts no test skips only on a declared-words cache hit, so the session's file holds
// an entry for REPO's checkout (no declaration there, cached as absent).
const SESSION_ENV = { TMPDIR: SANDBOX, TEMP: SANDBOX };
{
  const { sessionFilePath, checkoutRoot } = require('../plugin/bin/lib/hooks/test-route');
  const root = checkoutRoot(REPO);
  const decl = path.join(root, '.claude-tweaks', 'verify-scope.json');
  fs.writeFileSync(sessionFilePath('perf', SESSION_ENV), JSON.stringify({ declaredWords: { [root]: { root, decl, mtimeMs: null, size: null, words: [] } } }));
}

const payload = (command) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: REPO, session_id: 'perf' });
const SKIP_PAYLOAD = payload('ls -la');
const FULL_PAYLOAD = payload('git commit -m x');
const NOGIT_SKIP_PAYLOAD = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls -la' }, cwd: NOGIT, session_id: 'perfnogit' });

// A declaring checkout with the permission rule, and a session whose routing is on, so `npm test a.test.js` takes
// the real routing path (decide, the rewrite, the printed updatedInput).
const ROUTE_REPO = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-perf-prefilter-route-'));
execFileSync('git', ['init', '-q', ROUTE_REPO]);
fs.mkdirSync(path.join(ROUTE_REPO, '.claude-tweaks'));
fs.writeFileSync(path.join(ROUTE_REPO, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({
  checks: { tests: { unit: 'npm test' } },
  rules: [{ match: '**', suites: ['unit'], static: true }],
  testRuns: { commands: [{ run: 'npm test' }], files: ['*.test.js'], ignore: [] },
}));
fs.mkdirSync(path.join(ROUTE_REPO, '.claude'));
fs.writeFileSync(path.join(ROUTE_REPO, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(ct-test-run:*)'] } }));
{
  const { sessionFilePath } = require('../plugin/bin/lib/hooks/test-route');
  fs.writeFileSync(sessionFilePath('perfroute', SESSION_ENV), JSON.stringify({ v: 1, routing: 'on', declaredWords: {} }));
}
const ROUTE_PAYLOAD = JSON.stringify({
  tool_name: 'Bash', tool_input: { command: 'npm test a.test.js' }, cwd: ROUTE_REPO, session_id: 'perfroute', permission_mode: 'default',
});

// CLAUDE_CONFIG_DIR names an empty fixture folder, so the routed call's permission rule comes from ROUTE_REPO's
// settings alone, never the developer's own user settings.
const CONFIG_DIR = path.join(SANDBOX, 'claude-config');
fs.mkdirSync(CONFIG_DIR);
const hookOpts = (input) => ({
  input, cwd: REPO, env: { ...process.env, ...SESSION_ENV, CLAUDE_CONFIG_DIR: CONFIG_DIR, PIPELINE_RUN_DIR: '' }, stdio: ['pipe', 'pipe', 'pipe'],
});

const runControl = () => execFileSync('node', ['-e', ''], { cwd: REPO });
// What an exec-form registration spawns: node hooks.js pre-tool-use.
const runHook = (input, cwd = REPO, extraEnv = {}) => {
  const opts = hookOpts(input);
  return execFileSync('node', [HOOKS, 'pre-tool-use'], { ...opts, cwd, env: { ...opts.env, ...extraEnv } });
};

const time = (fn) => {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
};

test('bin/hooks.js skip path is a thin layer: well under the full path, under an absolute ceiling', () => {
  // Budget basis (machine-specific: 16-core Windows box, Node 24, idle, best of 30):
  // bare `node -e ""` 54.8ms, skip path (`echo hi`) 57.8ms, full path (`git commit -m x`,
  // heavy requires + policy load) 106.5ms. So the skip path's own share is ~3ms and
  // the full path's is ~52ms. Absolute milliseconds drift with load, so the
  // discriminating assertion is the RATIO skipCost < fullCost / 2, which is
  // load-independent: each attempt runs an interleaved control/skip/full triplet, so
  // drift hits all three alike, and each series keeps its minimum over 15 attempts (a
  // min of per-attempt differences would let one slow control sample go negative). If the
  // early exit is disabled, skip pays the heavy requires too and skip ~ full, which
  // fails the ratio. The absolute ceiling (60ms) only catches a gross regression.
  let control = Infinity;
  let skip = Infinity;
  let full = Infinity;
  for (let i = 0; i < 15; i += 1) {
    control = Math.min(control, time(runControl));
    skip = Math.min(skip, time(() => runHook(SKIP_PAYLOAD)));
    full = Math.min(full, time(() => runHook(FULL_PAYLOAD)));
  }
  const skipCost = skip - control;
  const fullCost = full - control;
  assert.ok(
    skipCost < fullCost / 2,
    `skip path cost ${skipCost.toFixed(1)}ms is not under half the full path cost ${fullCost.toFixed(1)}ms `
    + `- the early exit may no longer be skipping the heavy requires`,
  );
  assert.ok(skipCost < 60, `skip path cost ${skipCost.toFixed(1)}ms above bare Node exceeds the 60ms ceiling`);
});

test('#6630: a call that starts no test in a folder outside any git checkout takes the skip path', () => {
  // Same ratio as the skip-path test above: a cwd in no checkout is a declared-words cache hit with no words,
  // so `ls -la` there must skip the heavy requires too. If the cache read missed there, skip ~ full.
  const { checkoutRoot } = require('../plugin/bin/lib/hooks/test-route');
  assert.strictEqual(checkoutRoot(NOGIT), null, 'precondition: NOGIT sits in no git checkout');
  let control = Infinity;
  let skip = Infinity;
  let full = Infinity;
  for (let i = 0; i < 15; i += 1) {
    control = Math.min(control, time(runControl));
    skip = Math.min(skip, time(() => runHook(NOGIT_SKIP_PAYLOAD, NOGIT)));
    full = Math.min(full, time(() => runHook(FULL_PAYLOAD)));
  }
  const skipCost = skip - control;
  const fullCost = full - control;
  assert.ok(skipCost < fullCost / 2, `non-git skip cost ${skipCost.toFixed(1)}ms is not under half the full path cost ${fullCost.toFixed(1)}ms`);
});

test('AC11.2: a routed call through the launcher stays under the full path\'s absolute ceiling', () => {
  // A routed call (`npm test a.test.js` in a declaring checkout) loads the full handler plus the declaration
  // reader, so it is judged against an absolute ceiling above bare Node, with the rewritten command asserted.
  // Budget basis (machine-specific: Apple M2 Max Mac14,6, Node 26.13.1, best of 15, 2026-12-08): bare
  // `node -e ""` 29.6ms, routed call 35.5ms above it (the full path, `git commit -m x`, was 34.9ms above it
  // in the same run). The 250ms ceiling is about 7x that, so only a gross regression (a super-linear read, a
  // spawned process per call) fails it.
  let control = Infinity;
  let routed = Infinity;
  for (let i = 0; i < 15; i += 1) {
    control = Math.min(control, time(runControl));
    routed = Math.min(routed, time(() => runHook(ROUTE_PAYLOAD, ROUTE_REPO)));
  }
  const out = runHook(ROUTE_PAYLOAD, ROUTE_REPO).toString();
  assert.ok(out.includes('ct-test-run -- npm test a.test.js'), `the call was not routed: ${out}`);
  const routedCost = routed - control;
  assert.ok(routedCost < 250, `routed call cost ${routedCost.toFixed(1)}ms above bare Node exceeds the 250ms ceiling`);
});

// #6858: the machine lane on the skip path. Both fixtures sit under SANDBOX so nothing touches the developer's lane.
const LANE_ON_HOME = path.join(SANDBOX, 'lane-on-home');
const LANE_OFF_HOME = path.join(SANDBOX, 'lane-off-home');
{
  const { writeMode } = require('../plugin/bin/lib/lane/mode');
  const { repositoryOf, tableFile } = require('../plugin/bin/lib/lane/paths');
  writeMode(LANE_ON_HOME, 'recording', Date.now(), { machine: 'perf', previous: 'off' });
  const repo = repositoryOf(REPO);
  fs.mkdirSync(path.dirname(tableFile(LANE_ON_HOME, repo.key)), { recursive: true });
  fs.writeFileSync(tableFile(LANE_ON_HOME, repo.key), JSON.stringify({ v: 1, repositoryKey: repo.key, repository: repo.repository, rows: {} }));
  fs.mkdirSync(LANE_OFF_HOME, { recursive: true });
}

// Same interleaved control/skip/full ratio as the first test, with the lane's environment set on the skip call.
function laneSkipCosts(env) {
  let control = Infinity;
  let skip = Infinity;
  let full = Infinity;
  for (let i = 0; i < 15; i += 1) {
    control = Math.min(control, time(runControl));
    skip = Math.min(skip, time(() => runHook(SKIP_PAYLOAD, REPO, env)));
    full = Math.min(full, time(() => runHook(FULL_PAYLOAD)));
  }
  return { skipCost: skip - control, fullCost: full - control };
}

test('AC13: the skip path with the lane recording and a table that lacks the command stays under half the full path', () => {
  const { skipCost, fullCost } = laneSkipCosts({ CT_LANE_HOME: LANE_ON_HOME, CT_LANE_TMP: path.join(SANDBOX, 'lane-on-tmp'), CI: '', CLAUDE_CODE_REMOTE: '' });
  assert.ok(skipCost < fullCost / 2, `lane-on skip cost ${skipCost.toFixed(1)}ms is not under half the full path cost ${fullCost.toFixed(1)}ms`);
  assert.ok(skipCost < 60, `lane-on skip cost ${skipCost.toFixed(1)}ms above bare Node exceeds the 60ms ceiling`);
});

test('AC14: the skip path with no mode file stays under half the full path', () => {
  const { skipCost, fullCost } = laneSkipCosts({ CT_LANE_HOME: LANE_OFF_HOME, CT_LANE_TMP: path.join(SANDBOX, 'lane-off-tmp') });
  assert.ok(skipCost < fullCost / 2, `lane-off skip cost ${skipCost.toFixed(1)}ms is not under half the full path cost ${fullCost.toFixed(1)}ms`);
  assert.ok(skipCost < 60, `lane-off skip cost ${skipCost.toFixed(1)}ms above bare Node exceeds the 60ms ceiling`);
});
