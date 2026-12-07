'use strict';
// #4347: fetchCiVerdict's CI-run read, through a fake gh runner — never the network.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { scratchDir } = require('../../helpers/tmp-dir');
const { isolateGhCache, wireFixture } = require('../../helpers/gh-cache');
const os = require('os');
const path = require('path');

const { GH_BATCH_TIMEOUT_MS } = require('../../../plugin/bin/lib/shared-primitives');
const { fetchCiVerdict, reuseCiVerdict, describeFallback, createCiOnce, READY_EVENT_SKEW_MS, READY_READBACK_ATTEMPTS, READY_READBACK_INTERVAL_MS, matchesJobTemplate, normalizeCiLog, LOG_TIMEOUT_MS, GH_MAX_ATTEMPTS, GH_RETRY_BACKOFF_MS,
  RATE_LIMIT_MAX_WAIT_MS, RATE_LIMIT_BACKOFF_MS, NO_RUN_GRACE_MAX_SECONDS, isRateLimited,
} = require('../../../plugin/bin/lib/verify/ci-source');

const SHA = 'a'.repeat(40);
const SOURCE = { workflow: 'test.yml', job: 'test', waitSeconds: 60, pollSeconds: 20 };

// The default getter must never read the machine cache, whoever launches the file.
let restoreGhCache = null;
before(() => { isolateGhCache({ after: (f) => { restoreGhCache = f; } }); });
after(() => { if (restoreGhCache) restoreGhCache(); });

function tmpDir() { return scratchDir('ct-ci-source-'); }

// A fake gh: `routes` maps an endpoint matcher to a response (string → JSON
// body, function → called per hit, Error → thrown). Unknown calls throw loudly.
function fakeGh(routes, cmdRoutes = []) {
  const calls = [];
  const timeouts = [];
  const runner = (args, opts) => {
    calls.push(args.join(' '));
    timeouts.push(opts && opts.timeout);
    // `cmdRoutes` answers a non-api command (`pr ready`, `run rerun`) matched on its whole argv.
    if (args[0] !== 'api') {
      for (const [re, resp] of cmdRoutes) {
        if (re.test(args.join(' '))) {
          const v = typeof resp === 'function' ? resp(args) : resp;
          if (v instanceof Error) throw v;
          return v;
        }
      }
    }
    assert.strictEqual(args[0], 'api');
    for (const [re, resp] of routes) {
      if (re.test(args[1])) {
        const v = typeof resp === 'function' ? resp(args) : resp;
        if (v instanceof Error) throw v;
        return typeof v === 'string' ? v : JSON.stringify(v);
      }
    }
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  return { runner, calls, timeouts };
}

function clock() {
  let t = 1000;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}

const PULLS = [/\/commits\/a{40}\/pulls$/, [{ number: 7, state: 'open', head: { sha: SHA } }]];
const PR = [/\/pulls\/7$/, { number: 7, mergeable_state: 'clean' }];
const RUNS = [/\/actions\/workflows\/test\.yml\/runs\?head_sha=a{40}/, { workflow_runs: [{ id: 41, head_sha: SHA, status: 'completed', html_url: 'https://example.test/runs/41' }] }];
function jobs(conclusion, status = 'completed') {
  return [/\/actions\/runs\/41\/jobs/, { jobs: [{ id: 99, name: 'test', status, conclusion, started_at: '2026-10-25T17:27:00Z', completed_at: '2026-10-25T17:30:30Z', html_url: 'https://example.test/job/99' }] }];
}
const LOG = '2026-10-25T17:27:01.1234567Z ✖ failing tests:\n2026-10-25T17:27:02.0000000Z test at /home/runner/work/claude-tweaks/claude-tweaks/tests/a.test.js:3:1\n';

// gh 2.103.3 refuses a job log carrying terminal escapes unless --allow-escape-sequences is passed (#5369).
const ESCAPE_REFUSAL = 'the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway';
function logRoute(body) {
  return [/\/jobs\/99\/logs$/, (args) => {
    if (!args.includes('--allow-escape-sequences')) return Object.assign(new Error(ESCAPE_REFUSAL), { stderr: ESCAPE_REFUSAL });
    return body;
  }];
}

function call(over, { runner, clk = clock(), source = SOURCE } = {}) {
  const logDir = tmpDir();
  return fetchCiVerdict({
    suite: 'tests', source, headSha: SHA, logDir, localRoot: '/local/root', runner, sleep: clk.sleep, now: clk.now, ...over,
  }).then((v) => ({ v, logDir }));
}

test('a green CI job on HEAD is used: exit 0, log written, run id and url recorded (#4347)', async () => {
  const { runner } = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('2026-10-25T17:30:00.0Z ℹ tests 3\n')]);
  const { v, logDir } = await call({}, { runner });
  assert.strictEqual(v.used, true);
  assert.strictEqual(v.result.exitCode, 0);
  assert.strictEqual(v.result.name, 'tests');
  assert.strictEqual(v.result.durationMs, 210000);
  assert.strictEqual(v.ci.runId, 41);
  assert.strictEqual(v.ci.runUrl, 'https://example.test/runs/41');
  assert.strictEqual(v.ci.prNumber, 7);
  assert.strictEqual(v.ci.fallback, null);
  assert.strictEqual(fs.readFileSync(path.join(logDir, 'tests.log'), 'utf8'), 'ℹ tests 3\n\n');
});

test('reuseCiVerdict copies the log and renames the suite (#6656)', async () => {
  const { runner } = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('2026-10-25T17:30:00.0Z L\n')]);
  const { v, logDir } = await call({}, { runner });
  const before = JSON.stringify(v);
  const copy = reuseCiVerdict(v, 'lint', logDir);
  assert.strictEqual(copy.ci.suite, 'lint');
  assert.strictEqual(copy.result.name, 'lint');
  assert.strictEqual(copy.result.logPath, path.join(logDir, 'lint.log'));
  assert.strictEqual(fs.readFileSync(copy.result.logPath, 'utf8'), fs.readFileSync(v.result.logPath, 'utf8'));
  assert.strictEqual(JSON.stringify(v), before, 'the original verdict is unchanged');
  assert.strictEqual(copy.ci.runId, v.ci.runId);
  const none = { used: false, ci: { suite: 'tests', fallback: 'no-run' } };
  assert.deepStrictEqual(reuseCiVerdict(none, 'lint', logDir), { used: false, ci: { suite: 'lint', fallback: 'no-run' } });
  assert.strictEqual(none.ci.suite, 'tests');
});

test('a red CI job is used with exit 1 and its log normalized to the local checkout (#4347)', async () => {
  const { runner } = fakeGh([PULLS, PR, RUNS, jobs('failure'), logRoute(LOG)]);
  const { v, logDir } = await call({}, { runner });
  assert.strictEqual(v.used, true);
  assert.strictEqual(v.result.exitCode, 1);
  const log = fs.readFileSync(path.join(logDir, 'tests.log'), 'utf8');
  assert.match(log, /^✖ failing tests:\ntest at \/local\/root\/tests\/a\.test\.js:3:1\n/);
});

test('HEAD that is not an open PR head falls back at once, never polling (#4347)', async () => {
  const { runner, calls } = fakeGh([[/\/commits\/a{40}\/pulls$/, [{ number: 7, state: 'open', head: { sha: 'b'.repeat(40) } }]]]);
  const { v } = await call({}, { runner });
  assert.deepStrictEqual([v.used, v.ci.fallback], [false, 'no-open-pr-at-head']);
  assert.strictEqual(calls.length, 1);
});

test('an unpushed HEAD (commit unknown to GitHub) falls back as head-not-pushed (#4347)', async () => {
  const err = new Error('gh: No commit found for SHA (HTTP 422)');
  const { runner } = fakeGh([[/\/commits\//, err]]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'head-not-pushed');
});

test('a conflicted (dirty) PR falls back at once — it gets no pull_request runs (#4347)', async () => {
  const { runner, calls } = fakeGh([PULLS, [/\/pulls\/7$/, { number: 7, mergeable_state: 'dirty' }]]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'pr-conflicted');
  assert.ok(!calls.some((c) => c.includes('actions/')), 'no run lookup for a conflicted PR');
});

test('no CI run for the head sha within the wait falls back after bounded polling (#4347)', async () => {
  const clk = clock();
  const { runner, calls } = fakeGh([PULLS, PR, [/\/actions\/workflows\//, { workflow_runs: [] }]]);
  const { v } = await call({}, { runner, clk });
  assert.strictEqual(v.ci.fallback, 'no-ci-run-within-wait');
  assert.strictEqual(calls.filter((c) => c.includes('/runs?')).length, 6, 'polls at 0, 20, 40, 60 s, then the grace window at 90, 120 s, then stops');
  assert.strictEqual(v.ci.waitedMs, 120000);
});

test('a run still in progress is polled until its job completes (#4347)', async () => {
  let hits = 0;
  const { runner } = fakeGh([PULLS, PR, RUNS,
    [/\/actions\/runs\/41\/jobs/, () => { hits += 1; return jobs(hits < 3 ? null : 'success', hits < 3 ? 'in_progress' : 'completed')[1]; }],
    logRoute('ok\n')]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, true);
  assert.strictEqual(hits, 3);
});

test('a cancelled CI job falls back (#4347)', async () => {
  const { runner } = fakeGh([PULLS, PR, RUNS, jobs('cancelled')]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-run-cancelled');
});

test('a completed run with no job of the declared name falls back (#4347)', async () => {
  const { runner } = fakeGh([PULLS, PR, RUNS, [/\/actions\/runs\/41\/jobs/, { jobs: [{ id: 1, name: 'lint', status: 'completed', conclusion: 'success' }] }]]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-job-not-found');
});

test('gh not installed falls back as gh-unavailable (#4347)', async () => {
  const runner = () => { const e = new Error('spawn gh ENOENT'); e.code = 'ENOENT'; throw e; };
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'gh-unavailable');
});

function timeoutErr(over = {}) { return Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }, over); }
function recSleep() { const waits = []; return { waits, sleep: async (ms) => { waits.push(ms); }, now: () => 1000 }; }

test('#5437: a timed-out read is retried once after 1s and then succeeds', async () => {
  const good = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('ok\n')]);
  let n = 0;
  const runner = (args, o) => { if (/\/pulls$/.test(args[1]) && n++ === 0) throw timeoutErr(); return good.runner(args, o); };
  const clk = recSleep();
  const { v } = await call({}, { runner, clk });
  assert.strictEqual(v.used, true);
  assert.deepStrictEqual(clk.waits, [GH_RETRY_BACKOFF_MS[0]]);
});

test('AC4.3: a timeout is retried up to 5 attempts with 1s, 2s, 5s, 15s backoff; a bare signal counts as a timeout (#5437)', async () => {
  assert.strictEqual(GH_MAX_ATTEMPTS, 5);
  assert.deepStrictEqual(GH_RETRY_BACKOFF_MS, [1000, 2000, 5000, 15000]);
  for (const err of [timeoutErr(), Object.assign(new Error('spawnSync gh ETIMEDOUT'), { signal: 'SIGTERM' })]) {
    let n = 0;
    const clk = recSleep();
    const { v } = await call({}, { runner: () => { n++; throw err; }, clk });
    assert.strictEqual(v.ci.fallback, `gh-error after ${GH_MAX_ATTEMPTS} attempts: spawnSync gh ETIMEDOUT`);
    assert.strictEqual(n, GH_MAX_ATTEMPTS);
    assert.deepStrictEqual(clk.waits, GH_RETRY_BACKOFF_MS);
  }
});

test('#5437: ENOENT, a missing commit and a non-timeout error are never retried', async () => {
  const cases = [
    [Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }), 'gh-unavailable'],
    [Object.assign(new Error('x'), { stderr: 'gh: No commit found for SHA (HTTP 422)' }), 'head-not-pushed'],
    [Object.assign(new Error('x'), { stderr: 'HTTP 500 boom' }), 'gh-error: HTTP 500 boom'],
    // 404 is a repo gh cannot see, not an unpushed sha (422): never head-not-pushed (#5800)
    [Object.assign(new Error('x'), { stderr: 'gh: Not Found (HTTP 404)' }), 'gh-error: gh: Not Found (HTTP 404)'],
  ];
  for (const [err, want] of cases) {
    let n = 0;
    const clk = recSleep();
    const { v } = await call({}, { runner: () => { n++; throw err; }, clk });
    assert.strictEqual(v.ci.fallback, want);
    assert.strictEqual(n, 1);
    assert.deepStrictEqual(clk.waits, []);
  }
});

test('#5437: a timeout on a poll read does not end the wait', async () => {
  const good = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('ok\n')]);
  let n = 0;
  const runner = (args, o) => { if (/\/runs\?head_sha/.test(args[1]) && n++ === 0) throw timeoutErr(); return good.runner(args, o); };
  const { v } = await call({}, { runner, clk: recSleep() });
  assert.strictEqual(v.used, true);
});

// #6656: a rate-limited read waits for the limit's reset (or backs off) before any local run.
const RATE_LIMITED = 'gh: API rate limit exceeded for user ID 1. (HTTP 403)';
function rateLimitErr() { return Object.assign(new Error('x'), { stderr: RATE_LIMITED }); }
function rateLimitedPulls(resetRoute, { failures = Infinity } = {}) {
  const good = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('ok\n')]);
  let n = 0;
  const calls = [];
  const runner = (args, o) => {
    calls.push(args.join(' '));
    if (args[1] === 'rate_limit') return resetRoute(args);
    if (/\/pulls$/.test(args[1]) && n++ < failures) throw rateLimitErr();
    return good.runner(args, o);
  };
  return { runner, calls };
}

test('AC4.1: a rate-limited read waits until the reported reset, then succeeds', async () => {
  const clk = clock();
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); await clk.sleep(ms); };
  const { runner, calls } = rateLimitedPulls((args) => {
    assert.deepStrictEqual(args, ['api', 'rate_limit', '--jq', '.resources.core.reset']);
    return String(Math.floor((clk.now() + 120000) / 1000));
  }, { failures: 1 });
  const { v } = await call({}, { runner, clk: { now: clk.now, sleep }, source: { ...SOURCE, waitSeconds: 600 } });
  assert.strictEqual(v.used, true);
  assert.ok(waits.some((w) => w >= 120000 && w <= 122000), `a reset wait in [120000, 122000]: ${waits}`);
  assert.strictEqual(calls.filter((c) => c.startsWith('api rate_limit')).length, 1);
});

test('AC4.2: a reset beyond the cap backs off 30s then 60s and falls back naming the attempts', async () => {
  assert.strictEqual(RATE_LIMIT_MAX_WAIT_MS, 600000);
  assert.deepStrictEqual(RATE_LIMIT_BACKOFF_MS, [30000, 60000]);
  const clk = recSleep();
  const { runner } = rateLimitedPulls(() => String(Math.floor((clk.now() + 3600000) / 1000)));
  const { v } = await call({}, { runner, clk });
  assert.deepStrictEqual(clk.waits, [30000, 60000]);
  assert.match(v.ci.fallback, /^gh-error after 3 attempts: gh: API rate limit exceeded/);
});

test('a backoff that does not fit the remaining wait budget is never slept: fall back at once (#6656)', async () => {
  const clk = recSleep();
  const { runner } = rateLimitedPulls(() => '0');
  const { v } = await call({}, { runner, clk, source: { ...SOURCE, waitSeconds: 20 } });
  assert.deepStrictEqual(clk.waits, []);
  assert.strictEqual(v.ci.fallback, `gh-error: ${RATE_LIMITED}`);
});

test('an unreadable or past reset never sleeps negative or NaN (#6656)', async () => {
  const resets = [
    () => { throw new Error('rate_limit read failed'); },
    () => '0',
    () => 'not a number',
    () => '',
  ];
  for (const reset of resets) {
    const clk = recSleep();
    const { runner } = rateLimitedPulls(reset);
    const { v } = await call({}, { runner, clk });
    assert.ok(clk.waits.length > 0);
    for (const w of clk.waits) assert.ok(Number.isFinite(w) && w > 0, `sleep ${w}`);
    assert.match(v.ci.fallback, /^gh-error after 3 attempts: /);
  }
});

test('at most 3 rate-limit retries per gh call, even when every reset is near (#6656)', async () => {
  const clk = recSleep();
  const { runner, calls } = rateLimitedPulls(() => String(Math.floor((clk.now() + 5000) / 1000)));
  const { v } = await call({}, { runner, clk });
  assert.strictEqual(clk.waits.length, 3);
  assert.strictEqual(calls.filter((c) => /\/pulls$/.test(c)).length, 4);
  assert.match(v.ci.fallback, /^gh-error after 4 attempts: /);
});

test('the rate-limit wait budget shrinks as the wait elapses (#6656)', async () => {
  const clk = clock();
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); await clk.sleep(ms); };
  const { runner } = rateLimitedPulls(() => { throw new Error('rate_limit read failed'); });
  const { v } = await call({}, { runner, clk: { now: clk.now, sleep } });
  assert.deepStrictEqual(waits, [30000], 'the 60 s backoff no longer fits the ~30 s left');
  assert.match(v.ci.fallback, /^gh-error after 2 attempts: gh: API rate limit exceeded/);
});

test('a secondary rate limit backs off without reading the primary reset (#6656)', async () => {
  const SECONDARY = 'You have exceeded a secondary rate limit (HTTP 403)';
  const clk = recSleep();
  let resetReads = 0;
  const good = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('ok\n')]);
  let n = 0;
  const runner = (args, o) => {
    if (args[1] === 'rate_limit') { resetReads++; return String(Math.floor((clk.now() + 5000) / 1000)); }
    if (/\/pulls$/.test(args[1]) && n++ === 0) throw Object.assign(new Error('x'), { stderr: SECONDARY });
    return good.runner(args, o);
  };
  const { v } = await call({}, { runner, clk });
  assert.strictEqual(v.used, true);
  assert.strictEqual(resetReads, 0);
  assert.deepStrictEqual(clk.waits, [30000]);
});

test('a rate-limited poll in the grace window waits, bounded by the grace end, then succeeds (#6656)', async () => {
  const clk = clock();
  const start = clk.now();
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); await clk.sleep(ms); };
  const good = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('ok\n')]);
  const runner = (args, o) => {
    if (args[1] === 'rate_limit') throw new Error('rate_limit read failed');
    if (/\/runs\?head_sha/.test(args[1])) {
      if (clk.now() < start + 90000) return JSON.stringify({ workflow_runs: [] });
      if (clk.now() === start + 90000) throw rateLimitErr();
    }
    return good.runner(args, o);
  };
  const { v } = await call({}, { runner, clk: { now: clk.now, sleep } });
  assert.strictEqual(v.used, true);
  assert.strictEqual(waits[waits.length - 1], 30000, 'one 30 s backoff fits the 30 s left in the grace window');
});

test('a run found in the grace window is polled at pollSeconds again (#6656)', async () => {
  const clk = clock();
  const start = clk.now();
  let jobReads = 0;
  const good = fakeGh([PULLS, PR, RUNS, [/\/actions\/runs\/41\/jobs/, () => { jobReads++; return jobs(null, 'in_progress')[1]; }]]);
  const runner = (args, o) => {
    if (/\/runs\?head_sha/.test(args[1]) && clk.now() < start + 90000) return JSON.stringify({ workflow_runs: [] });
    return good.runner(args, o);
  };
  const { v } = await call({}, { runner, clk, source: { ...SOURCE, pollSeconds: 10 } });
  assert.strictEqual(v.ci.fallback, 'ci-run-incomplete-within-wait');
  assert.strictEqual(jobReads, 4, 'job reads at 90, 100, 110, 120 s');
  assert.strictEqual(v.ci.waitedMs, 120000);
});

test('isRateLimited reads the error text: primary, secondary and 429 limits only (#6656)', () => {
  assert.strictEqual(isRateLimited(rateLimitErr()), true);
  assert.strictEqual(isRateLimited(Object.assign(new Error('x'), { stderr: 'gh: HTTP 429 Too Many Requests' })), true);
  assert.strictEqual(isRateLimited(Object.assign(new Error('x'), { stderr: 'You have exceeded a secondary rate limit (HTTP 403)' })), true);
  assert.strictEqual(isRateLimited(new Error('gh: api rate limit exceeded')), true);
  assert.strictEqual(isRateLimited(Object.assign(new Error('x'), { stderr: 'gh: Not Found (HTTP 404)' })), false);
  assert.strictEqual(isRateLimited(timeoutErr()), false);
  assert.strictEqual(isRateLimited(null), false);
});

test('AC4.4: no run within the wait gets one grace window before falling back', async () => {
  assert.strictEqual(NO_RUN_GRACE_MAX_SECONDS, 300);
  const clk = clock();
  const start = clk.now();
  const good = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('ok\n')]);
  const runner = (args, o) => {
    if (/\/runs\?head_sha/.test(args[1]) && clk.now() < start + 60000 + 30000) return JSON.stringify({ workflow_runs: [] });
    return good.runner(args, o);
  };
  const { v } = await call({}, { runner, clk });
  assert.strictEqual(v.used, true);

  const clk2 = clock();
  const none = fakeGh([PULLS, PR, [/\/actions\/workflows\//, { workflow_runs: [] }]]);
  const { v: v2 } = await call({}, { runner: none.runner, clk: clk2 });
  assert.strictEqual(v2.ci.fallback, 'no-ci-run-within-wait');
  assert.strictEqual(v2.ci.waitedMs, (60 + 60) * 1000);
});

test('the grace window is capped at NO_RUN_GRACE_MAX_SECONDS and polls at least every 30 s (#6656)', async () => {
  const clk = clock();
  const { runner, calls } = fakeGh([PULLS, PR, [/\/actions\/workflows\//, { workflow_runs: [] }]]);
  const { v } = await call({}, { runner, clk, source: { ...SOURCE, waitSeconds: 600, pollSeconds: 10 } });
  assert.strictEqual(v.ci.fallback, 'no-ci-run-within-wait');
  assert.strictEqual(v.ci.waitedMs, (600 + 300) * 1000);
  assert.strictEqual(calls.filter((c) => c.includes('/runs?')).length, 61 + 10, '61 polls in the wait, 10 in the grace');
});

test('a run incomplete at the deadline gets no grace window (#6656)', async () => {
  const clk = clock();
  const { runner } = fakeGh([PULLS, PR, RUNS, jobs(null, 'in_progress')]);
  const { v } = await call({}, { runner, clk });
  assert.strictEqual(v.ci.fallback, 'ci-run-incomplete-within-wait');
  assert.strictEqual(v.ci.waitedMs, 60000);
});

test('a run that appears in the grace window but stays incomplete falls back at the grace end (#6656)', async () => {
  const clk = clock();
  const start = clk.now();
  const good = fakeGh([PULLS, PR, RUNS, jobs(null, 'in_progress')]);
  const runner = (args, o) => {
    if (/\/runs\?head_sha/.test(args[1]) && clk.now() < start + 90000) return JSON.stringify({ workflow_runs: [] });
    return good.runner(args, o);
  };
  const { v } = await call({}, { runner, clk });
  assert.strictEqual(v.ci.fallback, 'ci-run-incomplete-within-wait');
  assert.strictEqual(v.ci.waitedMs, 120000);
});

test('a red job whose log cannot be fetched falls back — nothing names its failures (#4347)', async () => {
  const { runner } = fakeGh([PULLS, PR, RUNS, jobs('failure'), [/\/jobs\/99\/logs$/, new Error('HTTP 410')]]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-log-unavailable');
});

test('only REST endpoints with {owner}/{repo} placeholders are called (#4347)', async () => {
  const { runner, calls } = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('')]);
  await call({}, { runner });
  assert.ok(calls.length >= 4);
  for (const c of calls) assert.match(c, /^api repos\/\{owner\}\/\{repo\}\//);
  const verdict = fakeGh([PULLS_READY, PR, runsRoute(), SKIP_JOBS, TIMELINE('')]);
  await call({ ciSkipped: 'not-needed' }, { runner: verdict.runner, source: TEMPLATE_SOURCE });
  assert.ok(verdict.calls.some((c) => c.includes('/timeline')));
  for (const c of verdict.calls) assert.match(c, /^api repos\/\{owner\}\/\{repo\}\//);
});

// #6607: a matrix job CI skipped is listed under its unexpanded template name.
const TEMPLATE_SOURCE = { workflow: 'test.yml', job: 'Test (packages/core)', waitSeconds: 60, pollSeconds: 20 };
const PULLS_DRAFT = [/\/commits\/a{40}\/pulls$/, [{ number: 7, state: 'open', draft: true, head: { sha: SHA } }]];
const PULLS_READY = [/\/commits\/a{40}\/pulls$/, [{ number: 7, state: 'open', draft: false, head: { sha: SHA } }]];
function runsRoute(over = {}) {
  return [/\/actions\/workflows\/test\.yml\/runs\?head_sha=a{40}/, {
    workflow_runs: [{ id: 41, head_sha: SHA, status: 'completed', conclusion: 'success', event: 'pull_request', created_at: '2026-12-04T20:11:46Z', html_url: 'https://example.test/runs/41', ...over }],
  }];
}
function skipJobs(templateConclusion = 'skipped', name = 'Test (${{ matrix.package }})') {
  return [/\/actions\/runs\/41\/jobs/, { jobs: [
    { id: 5, name: 'changes', status: 'completed', conclusion: 'success' },
    { id: 77, name, status: 'completed', conclusion: templateConclusion },
  ] }];
}
const SKIP_JOBS = skipJobs();
const EXACT_SKIP_JOBS = [/\/actions\/runs\/41\/jobs/, { jobs: [{ id: 77, name: 'Test (packages/core)', status: 'completed', conclusion: 'skipped' }] }];
function TIMELINE(body) { return [/\/issues\/7\/timeline\?per_page=100$/, body]; }
const noTimeline = (calls) => assert.ok(!calls.some((c) => /timeline/.test(c)), 'no ready-event request');
const KEY = { ciSkipped: 'not-needed' };

test('AC1.1: a skipped matrix job under its template name is ci-job-skipped, not ci-job-not-found', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute(), SKIP_JOBS]);
  const { v } = await call({}, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
  assert.strictEqual(v.ci.jobId, 77);
});

test('AC2.1: the same run on a draft PR is ci-job-skipped-on-draft', async () => {
  const { runner } = fakeGh([PULLS_DRAFT, PR, runsRoute(), SKIP_JOBS]);
  const { v } = await call({}, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped-on-draft');
});

test('AC2.2: an exact-name skipped job on a draft PR is ci-job-skipped-on-draft', async () => {
  const { runner } = fakeGh([PULLS_DRAFT, PR, runsRoute(), EXACT_SKIP_JOBS]);
  const { v } = await call({}, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped-on-draft');
});

test('AC3.1: a declared name no listed job instantiates stays ci-job-not-found', async () => {
  for (const job of ['Tset (packages/core)', 'Test (packages/core) extra']) {
    const { runner } = fakeGh([PULLS_READY, PR, runsRoute(), SKIP_JOBS]);
    const { v } = await call({}, { runner, source: { ...TEMPLATE_SOURCE, job } });
    assert.strictEqual(v.ci.fallback, 'ci-job-not-found', job);
  }
});

test('AC3.2: a template-named job that is not skipped is never matched', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute(), skipJobs('success')]);
  const { v } = await call({}, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.ci.fallback, 'ci-job-not-found');
});

test('AC4.1: under ciSkipped a skipped job in a successful run on a never-draft PR is the verdict', async () => {
  for (const jobsRoute of [SKIP_JOBS, EXACT_SKIP_JOBS]) {
    const { runner, calls, timeouts } = fakeGh([PULLS_READY, PR, runsRoute(), jobsRoute, TIMELINE('')]);
    const { v, logDir } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
    const timelineCalls = calls.filter((c) => /timeline/.test(c));
    assert.deepStrictEqual(timelineCalls, ['api repos/{owner}/{repo}/issues/7/timeline?per_page=100 --paginate --jq .[] | select(.event == "ready_for_review") | .created_at']);
    assert.strictEqual(timeouts[calls.indexOf(timelineCalls[0])], GH_BATCH_TIMEOUT_MS);
    assert.strictEqual(v.used, true);
    assert.strictEqual(v.result.exitCode, 0);
    assert.strictEqual(v.result.durationMs, 0);
    assert.strictEqual(v.result.notNeeded, true);
    assert.strictEqual(v.result.command, 'ci: test.yml / Test (packages/core) — run 41 (skipped: not needed)');
    assert.strictEqual(v.ci.conclusion, 'skipped');
    assert.strictEqual(v.ci.notNeeded, true);
    assert.strictEqual(v.ci.fallback, null);
    assert.ok(!calls.some((c) => /\/logs/.test(c)), 'no job-log request');
    assert.match(fs.readFileSync(path.join(logDir, 'tests.log'), 'utf8'), /https:\/\/example\.test\/runs\/41/);
  }
});

test('a verdict-less ci object never carries notNeeded', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute(), SKIP_JOBS]);
  const { v } = await call({}, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(Object.hasOwn(v.ci, 'notNeeded'), false);
});

test('AC5.1: a run created before the ready event is ci-job-skipped-before-ready', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute({ created_at: '2026-12-04T20:11:25Z' }), SKIP_JOBS, TIMELINE('2026-12-04T20:11:43Z\n')]);
  const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped-before-ready');
});

test('AC5.2: a run created at or after the ready event is the verdict', async () => {
  for (const created_at of ['2026-12-04T20:11:43Z', '2026-12-04T20:11:46Z']) {
    const { runner } = fakeGh([PULLS_READY, PR, runsRoute({ created_at }), SKIP_JOBS, TIMELINE('2026-12-04T20:11:43Z\n')]);
    const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
    assert.strictEqual(v.used, true, created_at);
    assert.strictEqual(v.ci.notNeeded, true);
  }
});

test('AC5.3: a failed or unreadable ready-event read is ci-job-skipped-before-ready', async () => {
  const cases = [
    [TIMELINE(new Error('HTTP 502')), {}],
    [TIMELINE('not-a-date\n'), {}],
    [TIMELINE('2026-12-04T20:11:43Z\n'), { created_at: undefined }],
  ];
  for (const [timeline, over] of cases) {
    const { runner } = fakeGh([PULLS_READY, PR, runsRoute(over), SKIP_JOBS, timeline]);
    const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
    assert.strictEqual(v.used, false);
    assert.strictEqual(v.ci.fallback, 'ci-job-skipped-before-ready');
  }
});

test('a gh that disappears before the ready-event read is ci-job-skipped-before-ready', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute(), SKIP_JOBS, TIMELINE(Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }))]);
  const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped-before-ready');
});

test('AC6.1: a skipped job in a run that did not conclude success is ci-job-skipped', async () => {
  const { runner, calls } = fakeGh([PULLS_READY, PR, runsRoute({ conclusion: 'failure' }), SKIP_JOBS, TIMELINE('')]);
  const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
  noTimeline(calls);
});

test('AC7.1: under the key a draft PR is ci-job-skipped-on-draft with no ready-event request', async () => {
  const { runner, calls } = fakeGh([PULLS_DRAFT, PR, runsRoute(), SKIP_JOBS, TIMELINE('2026-12-04T20:11:43Z\n')]);
  const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped-on-draft');
  noTimeline(calls);
});

test('AC8.1: without the key no ready-event request is made and a skip is never a verdict', async () => {
  const { runner, calls } = fakeGh([PULLS_READY, PR, runsRoute(), SKIP_JOBS, TIMELINE('')]);
  const { v } = await call({}, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
  noTimeline(calls);
});

test('a PR entry with no draft field never gets the verdict', async () => {
  for (const pulls of [PULLS, [PULLS[0], [{ number: 7, state: 'open', draft: null, head: { sha: SHA } }]]]) {
    const { runner, calls } = fakeGh([pulls, PR, runsRoute(), SKIP_JOBS, TIMELINE('')]);
    const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
    assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
    noTimeline(calls);
  }
});

test('a skipped job in a run still in progress waits for the run only when a verdict is possible', async () => {
  const mk = () => {
    let hits = 0;
    const runs = [runsRoute()[0], () => { hits += 1; return runsRoute(hits < 2 ? { status: 'in_progress', conclusion: null } : {})[1]; }];
    return { runs, hits: () => hits };
  };
  const waited = mk();
  const withKey = fakeGh([PULLS_READY, PR, waited.runs, EXACT_SKIP_JOBS, TIMELINE('')]);
  const a = await call(KEY, { runner: withKey.runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(a.v.used, true);
  assert.strictEqual(waited.hits(), 2);
  const plain = mk();
  const noKey = fakeGh([PULLS_READY, PR, plain.runs, EXACT_SKIP_JOBS, TIMELINE('')]);
  const b = await call({}, { runner: noKey.runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(b.v.ci.fallback, 'ci-job-skipped');
  assert.strictEqual(plain.hits(), 1);
});

test('a skip in a run that is not a pull request run is ci-job-skipped, with no ready-event request', async () => {
  for (const over of [{ event: 'push' }, { event: undefined }]) {
    const { runner, calls } = fakeGh([PULLS_READY, PR, runsRoute(over), EXACT_SKIP_JOBS, TIMELINE('')]);
    const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
    assert.strictEqual(v.used, false, JSON.stringify(over));
    assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
    noTimeline(calls);
  }
});

test('a pull_request_target run is a pull request run', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute({ event: 'pull_request_target' }), EXACT_SKIP_JOBS, TIMELINE('')]);
  const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.used, true);
  assert.strictEqual(v.ci.notNeeded, true);
});

test('a skipped job in an in-progress push run is final at once, not waited on', async () => {
  let hits = 0;
  const runs = [runsRoute()[0], () => { hits += 1; return runsRoute({ event: 'push', status: 'in_progress', conclusion: null })[1]; }];
  const { runner, calls } = fakeGh([PULLS_READY, PR, runs, EXACT_SKIP_JOBS, TIMELINE('')]);
  const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
  assert.strictEqual(hits, 1);
  noTimeline(calls);
});

test('a skipped job named by an expression alone is never matched, so the declared job is ci-job-not-found', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute(), skipJobs('skipped', '${{ matrix.target }}'), TIMELINE('')]);
  const { v } = await call(KEY, { runner, source: { ...TEMPLATE_SOURCE, job: 'unit-tests' } });
  assert.strictEqual(v.ci.fallback, 'ci-job-not-found');
});

test('two jobs sharing one template name give the same outcome as one', async () => {
  const twice = [/\/actions\/runs\/41\/jobs/, { jobs: [
    { id: 77, name: 'Test (${{ matrix.package }})', status: 'completed', conclusion: 'skipped' },
    { id: 78, name: 'Test (${{ matrix.package }})', status: 'completed', conclusion: 'skipped' },
  ] }];
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute(), twice, TIMELINE('')]);
  const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.used, true);
  assert.strictEqual(v.ci.jobId, 77);
});

test('the latest of several ready events is the bound', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsRoute({ created_at: '2026-12-04T20:30:00Z' }), SKIP_JOBS, TIMELINE('2026-12-04T20:00:00Z\n2026-12-04T21:00:00Z\n')]);
  const { v } = await call(KEY, { runner, source: TEMPLATE_SOURCE });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped-before-ready');
});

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

test('AC9.1: the job-log download passes --allow-escape-sequences after the path, and the escape-refusing fake answers it (#5369)', async () => {
  const { runner, calls } = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('ok\n')]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, true);
  assert.strictEqual(calls.filter((c) => c.includes('/logs')).length, 1);
  assert.strictEqual(calls.find((c) => c.includes('/logs')), 'api repos/{owner}/{repo}/actions/jobs/99/logs --allow-escape-sequences');
});

test('AC9.2: a gh that rejects the flag as unknown gets exactly one retry without it (#5369)', async () => {
  const unknown = 'unknown flag: --allow-escape-sequences';
  const { runner, calls, timeouts } = fakeGh([PULLS, PR, RUNS, jobs('failure'), [/\/jobs\/99\/logs$/, (args) => (args.includes('--allow-escape-sequences') ? Object.assign(new Error(unknown), { stderr: unknown }) : LOG)]]);
  const { v, logDir } = await call({}, { runner });
  assert.deepStrictEqual(calls.filter((c) => c.includes('/logs')), [
    'api repos/{owner}/{repo}/actions/jobs/99/logs --allow-escape-sequences',
    'api repos/{owner}/{repo}/actions/jobs/99/logs',
  ]);
  assert.deepStrictEqual(timeouts.filter((_, i) => calls[i].includes('/logs')), [LOG_TIMEOUT_MS, LOG_TIMEOUT_MS]);
  assert.strictEqual(v.used, true);
  assert.match(fs.readFileSync(path.join(logDir, 'tests.log'), 'utf8'), /\/local\/root\/tests\/a\.test\.js/);
});

test('#5369: a retry that fails is not retried again — exactly two log calls, then the fallback', async () => {
  const unknown = 'unknown flag: --allow-escape-sequences';
  const { runner, calls } = fakeGh([PULLS, PR, RUNS, jobs('failure'), [/\/jobs\/99\/logs$/, (args) => (args.includes('--allow-escape-sequences') ? Object.assign(new Error(unknown), { stderr: unknown }) : new Error('HTTP 410'))]]);
  const { v } = await call({}, { runner });
  assert.strictEqual(calls.filter((c) => c.includes('/logs')).length, 2);
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-log-unavailable');
});

test('#5369: a refusal other than the unknown-flag one is not retried', async () => {
  const { runner, calls } = fakeGh([PULLS, PR, RUNS, jobs('failure'), [/\/jobs\/99\/logs$/, new Error('HTTP 410')]]);
  await call({}, { runner });
  assert.strictEqual(calls.filter((c) => c.includes('/logs')).length, 1);
});

test('AC9.3: under localRuns "on-request" a red job with no downloadable log is a CI failure naming the run URL (#5369)', async () => {
  const { runner } = fakeGh([PULLS, PR, RUNS, jobs('failure'), [/\/jobs\/99\/logs$/, new Error('HTTP 410')]]);
  const { v, logDir } = await call({ localRuns: 'on-request' }, { runner });
  assert.strictEqual(v.used, true);
  assert.strictEqual(v.ci.logUnavailable, true);
  assert.strictEqual(v.ci.fallback, null);
  assert.strictEqual(v.result.exitCode, 1);
  assert.strictEqual(fs.readFileSync(path.join(logDir, 'tests.log'), 'utf8'),
    'CI run https://example.test/runs/41 failed (job https://example.test/job/99); its log could not be fetched (HTTP 410). Run verify.js with --local to reproduce the failure on this machine.\n');
});

test('AC4.1: without the key a red job with no log still falls back, and a green one carries no logUnavailable (#5369)', async () => {
  const red = await call({}, { runner: fakeGh([PULLS, PR, RUNS, jobs('failure'), [/\/jobs\/99\/logs$/, new Error('HTTP 410')]]).runner });
  assert.strictEqual(red.v.ci.fallback, 'ci-log-unavailable');
  const green = await call({ localRuns: 'on-request' }, { runner: fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('ok\n')]).runner });
  assert.strictEqual(Object.hasOwn(green.v.ci, 'logUnavailable'), false);
});

test('#5369: under the key a green job whose log cannot be fetched carries no logUnavailable and keeps the passed body', async () => {
  const { runner } = fakeGh([PULLS, PR, RUNS, jobs('success'), [/\/jobs\/99\/logs$/, new Error('HTTP 410')]]);
  const { v, logDir } = await call({ localRuns: 'on-request' }, { runner });
  assert.strictEqual(v.used, true);
  assert.strictEqual(v.result.exitCode, 0);
  assert.strictEqual(Object.hasOwn(v.ci, 'logUnavailable'), false);
  assert.strictEqual(fs.readFileSync(path.join(logDir, 'tests.log'), 'utf8'), 'CI job https://example.test/job/99 passed; its log could not be fetched.\n');
});

test('normalizeCiLog strips the timestamp prefix and remaps both runner roots (#4347)', () => {
  const out = normalizeCiLog('2026-10-25T17:27:01.1234567Z at /home/runner/work/x/x/tests/a.js:1\nD:\\a\\x\\x\\tests\\b.js\nplain', '/r/');
  assert.strictEqual(out, 'at /r/tests/a.js:1\n/r\\tests\\b.js\nplain');
});

test('normalizeCiLog drops every terminal control from a CI log but SGR colour and tabs (#5369)', () => {
  const ESC = '\x1b';
  const raw = [
    `2026-10-25T17:27:01.1234567Z ${ESC}]0;owned title${ESC}\\not ok 1 - a`,
    `${ESC}]52;c;cGF5bG9hZA==\x07clip`,
    `${ESC}[2J${ESC}[1Acursor${ESC}[?25l`,
    `${ESC}[31mred${ESC}[0m\tkept`,
    `bell\x07 cr\r back \x9b2J c1`,
    `${ESC}]8;;https://x.test${ESC}\\link${ESC}]8;;${ESC}\\ unterminated ${ESC}]2;tail`,
  ].join('\n');
  assert.strictEqual(normalizeCiLog(raw, ''), [
    'not ok 1 - a',
    'clip',
    'cursor',
    `${ESC}[31mred${ESC}[0m\tkept`,
    'bell cr back 2J c1',
    'link unterminated ',
  ].join('\n'));
});

// #6658: unchanged polls are answered by a 304 and the conditional cache.
const { conditionalGetter } = require('../../../plugin/bin/lib/gh-cache/conditional-get');
const okResp = (etag, body) => `HTTP/2.0 200 OK\r\nEtag: ${etag}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(body)}`;
const notModifiedErr = (etag) => Object.assign(new Error('exit 1'), {
  stdout: `HTTP/2.0 304 Not Modified\r\nEtag: ${etag}\r\n\r\n`, stderr: 'gh: HTTP 304\n',
});
const RUN_IN_PROGRESS = { workflow_runs: [{ id: 41, head_sha: SHA, status: 'in_progress', html_url: 'https://example.test/runs/41' }] };

function pollingRunner() {
  const argvs = [];
  let runsReads = 0;
  let jobsReads = 0;
  const runner = (args) => {
    argvs.push(args);
    const target = args[args.length - 1];
    if (/\/commits\/a{40}\/pulls$/.test(target)) return okResp('W/"p"', PULLS[1]);
    if (/\/pulls\/7$/.test(target)) return okResp('W/"pr"', PR[1]);
    if (/\/workflows\/test\.yml\/runs\?/.test(target)) {
      runsReads++;
      if (runsReads === 1) return okResp('W/"r1"', RUN_IN_PROGRESS);
      throw notModifiedErr('"r1"');
    }
    if (/\/actions\/runs\/41\/jobs/.test(target)) {
      jobsReads++;
      return okResp('W/"j' + jobsReads + '"', jobsReads === 1
        ? { jobs: [{ id: 99, name: 'test', status: 'in_progress', conclusion: null }] }
        : { jobs: [{ id: 99, name: 'test', status: 'completed', conclusion: 'success' }] });
    }
    if (/\/jobs\/99\/logs$/.test(target)) return '2026-10-25T17:30:00.0Z ok\n'; // the log read is not cached
    throw new Error('unexpected ' + args.join(' '));
  };
  return { runner, argvs };
}

test('AC1.1: a repeated CI-source poll whose answer did not change is served by a 304 and the cache', async () => {
  const { runner, argvs } = pollingRunner();
  const ghCache = conditionalGetter({ repo: 'o/r', env: {}, dir: tmpDir(), agent: false });
  const sleeps = [];
  const clk = clock();
  const { v } = await call({ ghCache }, { runner, clk: { now: clk.now, sleep: async (ms) => { sleeps.push(ms); await clk.sleep(ms); } } });
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  const runsReads = argvs.filter((a) => /\/workflows\/test\.yml\/runs\?/.test(a[a.length - 1]));
  assert.strictEqual(runsReads.length, 2, 'the 304 is answered with one runner call, no retry');
  assert.deepStrictEqual(runsReads[1].slice(0, 4), ['api', '-i', '-H', 'If-None-Match: W/"r1"']);
  assert.deepStrictEqual(sleeps, [20000], 'only the poll sleep ran; the 304 was not retried');
});

test('AC1.1: with the cache off the recorded argv is the plain read, no -i', async () => {
  const { runner, calls } = fakeGh([PULLS, PR, RUNS, jobs('success'), logRoute('')]);
  const ghCache = conditionalGetter({ repo: 'o/r', env: { CT_GH_CACHE_DIR: 'off' } });
  assert.strictEqual(ghCache.enabled, false);
  await call({ ghCache }, { runner });
  assert.deepStrictEqual(calls, [
    `api repos/{owner}/{repo}/commits/${SHA}/pulls`,
    'api repos/{owner}/{repo}/pulls/7',
    `api repos/{owner}/{repo}/actions/workflows/test.yml/runs?head_sha=${SHA}&per_page=20`,
    'api repos/{owner}/{repo}/actions/runs/41/jobs?per_page=100',
    'api repos/{owner}/{repo}/actions/jobs/99/logs --allow-escape-sequences',
  ]);
});

test('AC1.2: with the cache enabled a missing-commit 422 on the pulls read is head-not-pushed, never cached', async () => {
  const dir = tmpDir();
  const ghCache = conditionalGetter({ repo: 'o/r', env: {}, dir, agent: false });
  const missing = Object.assign(new Error('gh: No commit found for SHA (HTTP 422)'), {
    stderr: 'gh: No commit found for SHA: ' + SHA + ' (HTTP 422)', stdout: 'HTTP/2.0 422 Unprocessable Entity\r\n\r\n{}',
  });
  const calls = [];
  const runner = (args) => { calls.push(args); throw missing; };
  const { v } = await call({ ghCache }, { runner });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'head-not-pushed');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(fs.readdirSync(dir).length, 0, 'a failure is never stored');
});

// #5173: the verdict comes from any run at HEAD that ran the declared job, and a
// cancelled post-ready run is named instead of read as a plain skip.
const READY_AT = '2026-12-06T21:00:25Z\n';
function headRun(id, over = {}) {
  return { id, head_sha: SHA, status: 'completed', conclusion: 'success', event: 'pull_request', created_at: '2026-12-06T21:00:27Z', html_url: `https://example.test/runs/${id}`, ...over };
}
function runsAt(...runs) { return [/\/actions\/workflows\/test\.yml\/runs\?head_sha=a{40}/, { workflow_runs: runs }]; }
function jobOf(runId, conclusion, status = 'completed') {
  return { id: runId * 10, name: 'test', status, conclusion, started_at: '2026-12-06T21:01:00Z', completed_at: '2026-12-06T21:02:00Z', html_url: `https://example.test/job/${runId * 10}` };
}
function runJobs(runId, conclusion, status = 'completed') {
  return [new RegExp(`/actions/runs/${runId}/jobs\\?`), typeof conclusion === 'function' ? () => ({ jobs: [conclusion()] }) : { jobs: [jobOf(runId, conclusion, status)] }];
}
function jobLog(runId) { return [new RegExp(`/actions/jobs/${runId * 10}/logs$`), 'ok\n']; }
const noStateChange = (calls) => assert.ok(!calls.some((c) => c.startsWith('pr ready') || c.startsWith('run rerun')), 'no state-changing gh call');

test('AC1.1, AC1.2: a skipped job in the newest run does not hide a success in an older run at HEAD', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51)), runJobs(52, 'skipped'), runJobs(51, 'success'), jobLog(51)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  assert.strictEqual(v.result.exitCode, 0);
  assert.strictEqual(v.ci.runId, 51);
  assert.strictEqual(v.ci.jobId, 510);
  assert.strictEqual(Object.hasOwn(v.ci, 'draft'), false);
});

test('AC2.1: an older run\'s failure is the verdict', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51)), runJobs(52, 'skipped'), runJobs(51, 'failure'), jobLog(51)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  assert.strictEqual(v.result.exitCode, 1);
  assert.strictEqual(v.ci.runId, 51);
});

test('AC3.1, AC3.2, AC3.3: a cancelled post-ready run is ci-ready-run-cancelled, with no state-changing call', async () => {
  const { runner, calls } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51, { conclusion: 'cancelled' })),
    runJobs(52, 'skipped'), runJobs(51, 'cancelled'), TIMELINE(READY_AT)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-ready-run-cancelled');
  assert.strictEqual(v.ci.cancelledRunId, 51);
  assert.strictEqual(v.ci.draft, false);
  assert.strictEqual(describeFallback(v.ci), 'ci-ready-run-cancelled — run 51 was cancelled after PR #7 became ready; re-run it: gh run rerun 51');
  assert.strictEqual(calls.filter((c) => /timeline/.test(c)).length, 1);
  noStateChange(calls);
});

test('AC4.1, AC4.2: a draft skip names the PR and the remedy', async () => {
  const { runner } = fakeGh([PULLS_DRAFT, PR, RUNS, jobs('skipped')]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped-on-draft');
  assert.strictEqual(v.ci.prNumber, 7);
  assert.strictEqual(v.ci.draft, true);
  assert.strictEqual(describeFallback(v.ci),
    'ci-job-skipped-on-draft — PR #7 is a draft and CI skips drafts — mark it ready (gh pr ready 7) for a CI verdict, or declare "draftPr": "mark-ready"');
});

test('describeFallback: a draft skip with no PR number is the reason alone; every other reason is unchanged', () => {
  assert.strictEqual(describeFallback({ fallback: 'ci-job-skipped-on-draft', prNumber: null }), 'ci-job-skipped-on-draft');
  for (const reason of ['ci-job-skipped', 'ci-job-skipped-before-ready', 'ci-run-cancelled', 'ci-job-not-found', 'gh-error: x']) {
    assert.strictEqual(describeFallback({ fallback: reason, prNumber: 7 }), reason);
  }
});

test('a push run that ran the job answers for a newer PR run that skipped it', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51, { event: 'push' })), runJobs(52, 'skipped'), runJobs(51, 'success'), jobLog(51)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  assert.strictEqual(v.ci.runId, 51);
});

test('a cancelled push run is not a cancelled ready run', async () => {
  const { runner, calls } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51, { event: 'push', conclusion: 'cancelled' })),
    runJobs(52, 'skipped'), runJobs(51, 'cancelled'), TIMELINE(READY_AT)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
  noTimeline(calls);
});

test('a cancelled run created before the ready event, or an unreadable ready-event read, is not a cancelled ready run', async () => {
  for (const [timeline, created_at] of [[TIMELINE(READY_AT), '2026-12-06T21:00:20Z'], [TIMELINE(new Error('HTTP 502')), undefined]]) {
    const over = { conclusion: 'cancelled', ...(created_at ? { created_at } : {}) };
    const { runner } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51, over)), runJobs(52, 'skipped'), runJobs(51, 'cancelled'), timeline]);
    const { v } = await call({}, { runner });
    assert.strictEqual(v.used, false);
    assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
    assert.strictEqual(Object.hasOwn(v.ci, 'cancelledRunId'), false);
  }
});

test('a cancelled post-ready run comes before the ciSkipped not-needed verdict', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51, { conclusion: 'cancelled' })),
    runJobs(52, 'skipped'), runJobs(51, 'cancelled'), TIMELINE(READY_AT)]);
  const { v } = await call(KEY, { runner });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-ready-run-cancelled');
});

test('a pending declared job in the newest run is still waited on', async () => {
  let runsReads = 0;
  const runs = [runsAt()[0], () => { runsReads++; return runsAt(headRun(52, { status: 'in_progress', conclusion: null }), headRun(51))[1]; }];
  const { runner } = fakeGh([PULLS_READY, PR, runs, runJobs(52, null, 'in_progress'), runJobs(51, 'success'), jobLog(51)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-run-incomplete-within-wait');
  assert.strictEqual(v.ci.runId, 52);
  assert.ok(runsReads > 1, 'the first poll did not decide');
});

test('a pending declared job in an older run keeps the wait going', async () => {
  let hits = 0;
  const older = runJobs(51, () => { hits++; return hits < 2 ? jobOf(51, null, 'in_progress') : jobOf(51, 'success'); });
  const { runner } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51, { status: 'in_progress', conclusion: null })), runJobs(52, 'skipped'), older, jobLog(51)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  assert.strictEqual(v.ci.runId, 51);
  assert.strictEqual(hits, 2);
});

test('a cancelled post-ready run with the higher id is ci-ready-run-cancelled', async () => {
  const { runner, calls } = fakeGh([PULLS_READY, PR, runsAt(headRun(52, { conclusion: 'cancelled' }), headRun(51)),
    runJobs(52, 'cancelled'), runJobs(51, 'skipped'), TIMELINE(READY_AT)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-ready-run-cancelled');
  assert.strictEqual(v.ci.cancelledRunId, 52);
  noStateChange(calls);
});

test('a cancelled newest run with no other run that skipped the job stays ci-run-cancelled', async () => {
  const { runner, calls } = fakeGh([PULLS_READY, PR, runsAt(headRun(52, { conclusion: 'cancelled' }), headRun(51, { conclusion: 'cancelled' })),
    runJobs(52, 'cancelled'), runJobs(51, 'cancelled'), TIMELINE(READY_AT)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-run-cancelled');
  noTimeline(calls);
});

test('without any cancelled run no ready-event request is made', async () => {
  const { runner, calls } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51)), runJobs(52, 'skipped'), runJobs(51, 'skipped'), TIMELINE('')]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
  noTimeline(calls);
});

test('an older queued run that lists no declared job yet keeps the wait going', async () => {
  let hits = 0;
  const older = [/\/actions\/runs\/51\/jobs\?/, () => { hits++; return { jobs: hits < 2 ? [] : [jobOf(51, 'success')] }; }];
  const { runner } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51, { status: 'queued', conclusion: null })), runJobs(52, 'skipped'), older, jobLog(51)]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  assert.strictEqual(v.ci.runId, 51);
  assert.strictEqual(hits, 2);
});

test('a wait that ends on a pending older run names that run, not the skipping one', async () => {
  const { runner } = fakeGh([PULLS_READY, PR, runsAt(headRun(52), headRun(51, { status: 'in_progress', conclusion: null })), runJobs(52, 'skipped'), runJobs(51, null, 'in_progress')]);
  const { v } = await call({}, { runner });
  assert.strictEqual(v.ci.fallback, 'ci-run-incomplete-within-wait');
  assert.strictEqual(v.ci.runId, 51);
  assert.strictEqual(v.ci.runUrl, 'https://example.test/runs/51');
});

// #5173: under "draftPr": "mark-ready" a draft PR is marked ready, and a cancelled
// ready run is re-run, at most once per guard (one verify.js invocation).
const MARK = { draftPr: 'mark-ready' };
const MARKED_AT = '2026-12-06T22:00:00Z\n';
const BEFORE_MARK = { created_at: '2026-12-06T21:59:00Z' };
const AFTER_MARK = { created_at: '2026-12-06T22:00:02Z' };
const PR_READY = [/^pr ready 7$/, ''];
const MARK_NOTICE = 'CI: PR #7 was a draft — marked it ready for a CI verdict (undo: gh pr ready 7 --undo)';
const count = (calls, re) => calls.filter((c) => re.test(c)).length;

test('AC5.1, AC5.2, AC5.3: a draft PR under draftPr is marked ready once, then only post-ready runs decide', async () => {
  let polls = 0;
  const runs = [runsAt()[0], () => { polls++; return (polls < 2 ? runsAt(headRun(51, BEFORE_MARK)) : runsAt(headRun(52, AFTER_MARK), headRun(51, BEFORE_MARK)))[1]; }];
  const notices = [];
  const { runner, calls } = fakeGh([PULLS_DRAFT, PR, runs, runJobs(51, 'skipped'), runJobs(52, 'success'), jobLog(52), TIMELINE(MARKED_AT)], [PR_READY]);
  const { v } = await call({ ...MARK, onNotice: (s) => notices.push(s) }, { runner });
  assert.strictEqual(count(calls, /^pr ready 7$/), 1);
  assert.ok(calls.indexOf('pr ready 7') < calls.findIndex((c) => c.includes('actions/workflows/')), 'marked before the first runs read');
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  assert.strictEqual(v.ci.runId, 52);
  assert.strictEqual(v.ci.markedReady, true);
  assert.strictEqual(v.ci.draft, true);
  assert.deepStrictEqual(notices, [MARK_NOTICE]);
});

test('AC5.2: a run created before the ready event never decides', async () => {
  const { runner } = fakeGh([PULLS_DRAFT, PR, runsAt(headRun(51, BEFORE_MARK)), runJobs(51, 'skipped'), TIMELINE(MARKED_AT)], [PR_READY]);
  const { v } = await call(MARK, { runner });
  assert.strictEqual(v.used, false);
  assert.ok(['ci-run-incomplete-within-wait', 'no-ci-run-within-wait'].includes(v.ci.fallback), v.ci.fallback);
});

test('a mark whose ready event cannot be read back is ci-mark-ready-failed, never a wait on unfiltered runs', async () => {
  for (const [timeline, reason] of [[TIMELINE(''), 'ci-mark-ready-failed: ready event unreadable: no ready_for_review event'],
    [TIMELINE(new Error('HTTP 502')), 'ci-mark-ready-failed: ready event unreadable: HTTP 502']]) {
    const notices = [];
    const { runner, calls } = fakeGh([PULLS_DRAFT, PR, runsAt(headRun(51, BEFORE_MARK)), runJobs(51, 'skipped'), timeline], [PR_READY]);
    const { v } = await call({ ...MARK, onNotice: (s) => notices.push(s) }, { runner });
    assert.strictEqual(v.ci.fallback, reason);
    assert.strictEqual(v.ci.markedReady, true);
    assert.deepStrictEqual(notices, [MARK_NOTICE]);
    assert.strictEqual(count(calls, /actions\//), 0);
  }
});

test('a read-back holding only an earlier ready event is ci-mark-ready-failed, never a draft-time verdict', async () => {
  const markAt = Date.parse('2026-12-06T22:00:00Z');
  let t = markAt;
  const clk = { now: () => t, sleep: async (ms) => { t += ms; } };
  const { runner, calls } = fakeGh([PULLS_DRAFT, PR, runsAt(headRun(51, { created_at: '2026-12-06T21:30:00Z' })), runJobs(51, 'skipped'), TIMELINE(READY_AT)], [PR_READY]);
  const { v } = await call({ ...MARK, ...KEY }, { runner, clk });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-mark-ready-failed: ready event unreadable: no ready_for_review event at or after the mark');
  assert.strictEqual(count(calls, /actions\//), 0);
  assert.strictEqual(READY_EVENT_SKEW_MS, 60000);
  // An event within the skew allowance before the mark's start is the new one.
  t = markAt + READY_EVENT_SKEW_MS;
  const ok = await call({ ...MARK, ...KEY }, { runner: fakeGh([PULLS_DRAFT, PR, runsAt(headRun(52, AFTER_MARK)), runJobs(52, 'success'), jobLog(52), TIMELINE(MARKED_AT)], [PR_READY]).runner, clk });
  assert.strictEqual(ok.v.used, true, JSON.stringify(ok.v.ci));
});

test('a read-back holding an unparseable ready stamp is ci-mark-ready-failed', async () => {
  const { runner, calls } = fakeGh([PULLS_DRAFT, PR, runsAt(headRun(52, AFTER_MARK)), runJobs(52, 'success'), jobLog(52), TIMELINE('not-a-date\n' + MARKED_AT)], [PR_READY]);
  const { v } = await call(MARK, { runner });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-mark-ready-failed: ready event unreadable: no ready_for_review event at or after the mark');
  assert.strictEqual(count(calls, /actions\//), 0);
});

test('a read-back empty on the first read and holding the ready event on the second decides as usual', async () => {
  let reads = 0;
  const timeline = [TIMELINE('')[0], () => (++reads < 2 ? '' : MARKED_AT)];
  const clk = clock();
  const slept = [];
  const sleep = async (ms) => { slept.push(ms); await clk.sleep(ms); };
  const { runner, calls } = fakeGh([PULLS_DRAFT, PR, runsAt(headRun(52, AFTER_MARK)), runJobs(52, 'success'), jobLog(52), timeline], [PR_READY]);
  const { v } = await call(MARK, { runner, clk: { now: clk.now, sleep } });
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  assert.strictEqual(v.ci.runId, 52);
  assert.strictEqual(v.ci.markedReady, true);
  assert.strictEqual(reads, 2);
  assert.strictEqual(count(calls, /^pr ready/), 1);
  assert.deepStrictEqual(slept.slice(0, 1), [READY_READBACK_INTERVAL_MS]);
});

test('a read-back still empty after READY_READBACK_ATTEMPTS reads, or past the wait budget, is ci-mark-ready-failed', async () => {
  assert.ok(READY_READBACK_ATTEMPTS > 1 && READY_READBACK_INTERVAL_MS > 0);
  const routes = () => [PULLS_DRAFT, PR, runsAt(headRun(52, AFTER_MARK)), runJobs(52, 'success'), jobLog(52), TIMELINE('')];
  const bounded = fakeGh(routes(), [PR_READY]);
  const { v } = await call(MARK, { runner: bounded.runner });
  assert.strictEqual(v.ci.fallback, 'ci-mark-ready-failed: ready event unreadable: no ready_for_review event');
  assert.strictEqual(count(bounded.calls, /timeline/), READY_READBACK_ATTEMPTS);
  assert.strictEqual(count(bounded.calls, /actions\//), 0);
  // A wait budget shorter than one interval leaves no room for a second read.
  const short = fakeGh(routes(), [PR_READY]);
  const s = await call(MARK, { runner: short.runner, source: { ...SOURCE, waitSeconds: (READY_READBACK_INTERVAL_MS - 1) / 1000 } });
  assert.strictEqual(s.v.ci.fallback, 'ci-mark-ready-failed: ready event unreadable: no ready_for_review event');
  assert.strictEqual(count(short.calls, /timeline/), 1);
});

test('AC5.4: two suites sharing one guard make one gh pr ready call', async () => {
  const notices = [];
  const once = createCiOnce();
  // The mark took effect, so the second suite's PR read says draft:false. Run 53
  // was created before the mark: only the post-ready filter keeps its red job out.
  let pullsReads = 0;
  const pulls = [PULLS_DRAFT[0], () => [{ ...PULLS_DRAFT[1][0], draft: ++pullsReads < 2 }]];
  const { runner, calls } = fakeGh([pulls, PR, runsAt(headRun(53, BEFORE_MARK), headRun(52, AFTER_MARK), headRun(51, BEFORE_MARK)),
    runJobs(53, 'failure'), jobLog(53), runJobs(52, 'success'), jobLog(52), TIMELINE(MARKED_AT)], [PR_READY]);
  const onNotice = (s) => notices.push(s);
  const a = await call({ ...MARK, once, onNotice, suite: 'a' }, { runner });
  const b = await call({ ...MARK, once, onNotice, suite: 'b' }, { runner });
  assert.strictEqual(pullsReads, 2);
  assert.strictEqual(count(calls, /^pr ready/), 1);
  for (const { v } of [a, b]) {
    assert.strictEqual(v.used, true, JSON.stringify(v.ci));
    assert.strictEqual(v.ci.runId, 52);
    assert.strictEqual(v.result.exitCode, 0);
    assert.strictEqual(v.ci.markedReady, true);
    assert.strictEqual(v.ci.draft, true);
  }
  assert.deepStrictEqual(notices, [MARK_NOTICE]);
});

test('a later suite after a mark whose read-back failed gets the same ci-mark-ready-failed, never a not-needed verdict', async () => {
  // The first suite marked the PR but could not read the ready event back; the
  // second suite's PR read then says draft:false. Its run skipped the job in a
  // successful pull request run, which without the guard reads as not needed.
  for (const [timeline, reason] of [
    [TIMELINE(''), 'ci-mark-ready-failed: ready event unreadable: no ready_for_review event'],
    [TIMELINE(READY_AT), 'ci-mark-ready-failed: ready event unreadable: no ready_for_review event at or after the mark'],
  ]) {
    let t = Date.parse('2026-12-06T22:00:00Z');
    const clk = { now: () => t, sleep: async (ms) => { t += ms; } };
    let pullsReads = 0;
    const pulls = [PULLS_DRAFT[0], () => [{ ...PULLS_DRAFT[1][0], draft: ++pullsReads < 2 }]];
    const once = createCiOnce();
    const { runner, calls } = fakeGh([pulls, PR, runsAt(headRun(51)), runJobs(51, 'skipped'), timeline], [PR_READY]);
    const a = await call({ ...MARK, ...KEY, once, suite: 'a' }, { runner, clk });
    const b = await call({ ...MARK, ...KEY, once, suite: 'b' }, { runner, clk });
    assert.strictEqual(pullsReads, 2);
    assert.strictEqual(count(calls, /^pr ready/), 1);
    for (const { v } of [a, b]) {
      assert.strictEqual(v.used, false, JSON.stringify(v.ci));
      assert.strictEqual(v.ci.fallback, reason);
      assert.strictEqual(Object.hasOwn(v.ci, 'notNeeded'), false);
      assert.strictEqual(v.ci.markedReady, true);
      assert.strictEqual(v.ci.draft, true);
    }
  }
});

test('AC6.4: a gh pr ready that throws is ci-mark-ready-failed', async () => {
  const err = Object.assign(new Error('x'), { stderr: 'GraphQL: Resource not accessible by integration (markPullRequestReadyForReview)\nmore' });
  const notices = [];
  const { runner, calls } = fakeGh([PULLS_DRAFT, PR, runsAt(headRun(51)), runJobs(51, 'skipped'), TIMELINE(MARKED_AT)], [[/^pr ready 7$/, err]]);
  const { v } = await call({ ...MARK, onNotice: (s) => notices.push(s) }, { runner });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-mark-ready-failed: GraphQL: Resource not accessible by integration (markPullRequestReadyForReview)');
  assert.strictEqual(count(calls, /^pr ready/), 1);
  assert.strictEqual(count(calls, /actions\//), 0);
  assert.deepStrictEqual(notices, []);
});

test('a post-ready run that still skips after mark-ready is not ci-job-skipped-on-draft', async () => {
  const fixture = () => fakeGh([PULLS_DRAFT, PR, runsAt(headRun(52, AFTER_MARK)), runJobs(52, 'skipped'), TIMELINE(MARKED_AT)], [PR_READY]);
  const { v } = await call(MARK, { runner: fixture().runner });
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
  assert.strictEqual(v.ci.markedReady, true);
  const withKey = await call({ ...MARK, ...KEY }, { runner: fixture().runner });
  assert.strictEqual(withKey.v.used, true, JSON.stringify(withKey.v.ci));
  assert.strictEqual(withKey.v.ci.notNeeded, true);
});

// AC3's runs: 52 skipped the job, 51 (created after the ready event) was cancelled.
// After `run rerun 51` the listing shows attempt 1 once more, then attempt 2.
function cancelledReadyFixture({ rerun = '' } = {}) {
  const state = { rerun: false, after: 0 };
  const runs = [runsAt()[0], () => {
    if (state.rerun) state.after++;
    const fresh = state.rerun && state.after >= 2;
    return runsAt(headRun(52), headRun(51, fresh ? { run_attempt: 2 } : { conclusion: 'cancelled', run_attempt: 1 }))[1];
  }];
  const jobs51 = runJobs(51, () => (state.rerun && state.after >= 2 ? jobOf(51, 'success') : jobOf(51, 'cancelled')));
  const cmd = [/^run rerun 51$/, () => { if (rerun instanceof Error) throw rerun; state.rerun = true; return rerun; }];
  return { state, ...fakeGh([PULLS_READY, PR, runs, runJobs(52, 'skipped'), jobs51, jobLog(51), TIMELINE(READY_AT)], [cmd]) };
}

test('AC6.1, AC6.2: a cancelled ready run is re-run once and its new attempt decides', async () => {
  const { runner, calls } = cancelledReadyFixture();
  const { v } = await call(MARK, { runner });
  assert.strictEqual(count(calls, /^run rerun 51$/), 1);
  assert.strictEqual(v.used, true, JSON.stringify(v.ci));
  assert.strictEqual(v.ci.runId, 51);
  assert.strictEqual(v.ci.rerunOf, 51);
  const jobReads = count(calls, /\/actions\/runs\/51\/jobs/);
  assert.ok(jobReads >= 2, String(jobReads));
  assert.strictEqual(count(calls, /^pr ready/), 0);
});

test('two suites sharing one guard make one gh run rerun call and both wait for the new attempt', async () => {
  const once = createCiOnce();
  const { runner, calls } = cancelledReadyFixture();
  const a = await call({ ...MARK, once, suite: 'a' }, { runner });
  const b = await call({ ...MARK, once, suite: 'b' }, { runner });
  assert.strictEqual(count(calls, /^run rerun/), 1);
  for (const { v } of [a, b]) {
    assert.strictEqual(v.used, true, JSON.stringify(v.ci));
    assert.strictEqual(v.ci.runId, 51);
    assert.strictEqual(v.ci.rerunOf, 51);
  }
});

test('a re-run run is never its own cancelled ready run, even listed twice under one id', async () => {
  // After the rerun the listing carries run 51 twice: its new attempt (whose job
  // skipped) and a stale cancelled entry. Runs are compared by id, so the stale
  // entry is the same run, not a second cancelled ready run.
  let rerun = false;
  const runs = [runsAt()[0], () => (rerun
    ? runsAt(headRun(52), headRun(51, { run_attempt: 2 }), headRun(51, { conclusion: 'cancelled', run_attempt: 1 }))
    : runsAt(headRun(52), headRun(51, { conclusion: 'cancelled' })))[1]];
  const jobs51 = runJobs(51, () => jobOf(51, rerun ? 'skipped' : 'cancelled'));
  const { runner, calls } = fakeGh([PULLS_READY, PR, runs, runJobs(52, 'skipped'), jobs51, TIMELINE(READY_AT)], [[/^run rerun 51$/, () => { rerun = true; return ''; }]]);
  const { v } = await call(MARK, { runner });
  assert.strictEqual(count(calls, /^run rerun/), 1);
  assert.strictEqual(v.ci.rerunOf, 51);
  assert.strictEqual(v.ci.fallback, 'ci-job-skipped');
  assert.strictEqual(Object.hasOwn(v.ci, 'cancelledRunId'), false);
});

test('AC6.3: a rerun that throws is ci-rerun-failed', async () => {
  const err = Object.assign(new Error('x'), { stderr: 'HTTP 403: Must have admin rights to Repository.\nsecond line' });
  const { runner, calls } = cancelledReadyFixture({ rerun: err });
  const { v } = await call(MARK, { runner });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, 'ci-rerun-failed: HTTP 403: Must have admin rights to Repository.');
  assert.strictEqual(count(calls, /^run rerun/), 1);
});

test('draftPr on a ready PR with nothing cancelled changes nothing', async () => {
  for (const routes of [
    () => [PULLS_READY, PR, runsAt(headRun(52), headRun(51)), runJobs(52, 'skipped'), runJobs(51, 'success'), jobLog(51), TIMELINE(READY_AT)],
    () => [PULLS_READY, PR, runsAt(headRun(52), headRun(51)), runJobs(52, 'skipped'), runJobs(51, 'skipped'), TIMELINE(READY_AT)],
  ]) {
    const plain = fakeGh(routes());
    const keyed = fakeGh(routes());
    const without = await call({}, { runner: plain.runner });
    const withKey = await call(MARK, { runner: keyed.runner });
    noStateChange(keyed.calls);
    assert.deepStrictEqual(keyed.calls, plain.calls);
    assert.deepStrictEqual(withKey.v.ci, without.v.ci);
  }
});

// Review of #5173: a PR that was never a draft has no ready event, so no run of
// it was created from a draft-time payload and no cancelled run is its ready run.
test('a never-draft PR (no ready event) has no cancelled ready run: ci-job-skipped, the not-needed verdict, and no rerun under draftPr', async () => {
  const routes = () => [PULLS_READY, PR, runsAt(headRun(52), headRun(51, { conclusion: 'cancelled' })), runJobs(52, 'skipped'), runJobs(51, 'cancelled'), TIMELINE('')];
  const plain = await call({}, { runner: fakeGh(routes()).runner });
  assert.strictEqual(plain.v.used, false);
  assert.strictEqual(plain.v.ci.fallback, 'ci-job-skipped');
  assert.strictEqual(Object.hasOwn(plain.v.ci, 'cancelledRunId'), false);
  const keyed = await call(KEY, { runner: fakeGh(routes()).runner });
  assert.strictEqual(keyed.v.used, true, JSON.stringify(keyed.v.ci));
  assert.strictEqual(keyed.v.ci.notNeeded, true);
  assert.strictEqual(keyed.v.ci.runId, 52);
  const marked = fakeGh(routes(), [[/^run rerun/, '']]);
  const m = await call(MARK, { runner: marked.runner });
  assert.strictEqual(m.v.ci.fallback, 'ci-job-skipped');
  assert.strictEqual(Object.hasOwn(m.v.ci, 'rerunOf'), false);
  noStateChange(marked.calls);
});

// #6727: a refused read (the machine's read gate said no) is a failed read: the CI source falls back with
// the gate's text in its reason, and no gh call is made or retried.
test('AC9.3 (AC9.4, ci-source): a refused read falls back with the refusal text and sends no gh call', async () => {
  const refused = wireFixture().readAnswerRefused;
  const refusal = Object.assign(new Error(refused.text), { code: 'GITHUB_READ_REFUSED', api: refused.api, percent: refused.percent, resetAt: refused.resetAt });
  let asked = 0;
  const ghCache = { getAsync: async () => { asked++; throw refusal; } };
  const calls = [];
  const { v } = await call({ ghCache }, { runner: (args) => { calls.push(args); throw new Error('unexpected gh'); } });
  assert.strictEqual(v.used, false);
  assert.strictEqual(v.ci.fallback, `gh-error: ${refused.text}`);
  assert.strictEqual(asked, 1, 'a refusal is not retried');
  assert.strictEqual(calls.length, 0);
});
