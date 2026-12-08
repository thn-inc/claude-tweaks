'use strict';
const test = require('node:test');
const { before, after } = test;
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { run, parseArgs } = require('../../../plugin/bin/pr-checks');
const { HEAD_RUN_FIELDS } = require('../../../plugin/bin/lib/pr-checks/classify');
const { isolateGhCache, wireFixture } = require('../../helpers/gh-cache');
const { scratchDir } = require('../../helpers/tmp-dir');
const { cleanGitEnv } = require('../../helpers/git-fixtures');
const { startAgent, tempDir: agentTempDir, socketDirReason, WIN32_SOCKET_REACH } = require('../../helpers/agent-socket');
const { conditionalGetter, REFUSED_CODE } = require('../../../plugin/bin/lib/gh-cache/conditional-get');

// The default getter must never read the machine cache, whoever launches the file.
let restoreGhCache = null;
before(() => { isolateGhCache({ after: (f) => { restoreGhCache = f; } }); });
after(() => { if (restoreGhCache) restoreGhCache(); });

const HEAD = 'c'.repeat(40);
// #6729: every envelope carries source; a read no hub answered is GitHub's, with no commit or time.
const GITHUB_SOURCE = { from: 'github', commit: null, checkedAt: null };
// #3468: the settle window reads the clock and the PR's createdAt. Ordinary fixtures model a PR created
// long before the injected clock, so the window is closed and each keeps testing what it tested.
const OLD_ISO = '2026-11-26T09:00:00Z';
const NOW = Date.parse('2026-11-26T12:00:00Z');
const isCommitterRead = (a) => a[0] === 'api' && a[2] === '--jq' && a[3] === '.commit.committer.date';

const created = [];
test.after(() => {
  for (const dir of created) fs.rmSync(dir, { recursive: true, force: true });
});

// Fake-.git anchored fixture, same shape as tests/bin-lib/pr-bookkeeping/cli.test.js:
// a main checkout's .git is a directory; mainRoot is injected so resolveTarget never spawns git.
function fixture(runState, { spec = false } = {}) {
  const main = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-prchecks-cli-'));
  created.push(main);
  fs.mkdirSync(path.join(main, '.git'), { recursive: true });
  let runDir = path.join(main, '.claude-tweaks', 'pipelines', '2026-10-16T000001-record-1');
  fs.mkdirSync(runDir, { recursive: true });
  if (spec) {
    fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify(runState));
    runDir = path.join(runDir, 'spec-1');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active' }));
  } else if (runState) {
    fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify(runState));
  }
  return { main, runDir };
}

// #6658: pr-checks.js reads the PR, its check rollup and the head runs over REST
// (plugin/bin/lib/gh-cache/pr-state.js). The fakes in this file answer in the gh shapes they were
// written in (`gh pr view --json`, `gh run list --json`); restOverGh serves each of those REST reads
// from them, translated into the REST shape the live probe captured (tests/fixtures/gh-cache/pr-state-*.json),
// so every case below runs the REST path and keeps the verdict its GraphQL-shaped fake gave. The head
// rollup is served only for the sha the PR read returned; every other call — the base-tip reads, which the
// fakes answer in REST already, and the committer-date read — reaches the fake unchanged.
const PULL_PATH = /^repos\/\{owner\}\/\{repo\}\/pulls\/(\d+)$/;
const ROLLUP_PATH = /^repos\/\{owner\}\/\{repo\}\/commits\/([0-9a-f]{40})\/(check-runs|status)\?per_page=100$/;
const RUNS_PATH = /^repos\/\{owner\}\/\{repo\}\/actions\/runs\?head_sha=([0-9a-f]{40})&per_page=100$/;
const VIEW_ARGS = (n) => ['pr', 'view', n, '--json', 'headRefOid,statusCheckRollup,baseRefName,createdAt'];
const lowerOrNull = (v) => (v ? String(v).toLowerCase() : null);
const isStatusEntry = (e) => Boolean(e) && typeof e.context === 'string' && !('status' in e);
function parsedOr(raw) { try { return { ok: true, value: JSON.parse(raw) }; } catch { return { ok: false }; } }

function restOverGh(gh, apiCalls) {
  const rollups = new Map();
  return (args) => {
    apiCalls.push(args);
    if (args[0] !== 'api' || args.length !== 2) return gh(args);
    let m = PULL_PATH.exec(args[1]);
    if (m) {
      const raw = gh(VIEW_ARGS(m[1]));
      const p = parsedOr(raw);
      if (!p.ok || !p.value || typeof p.value !== 'object') return raw;
      const view = p.value;
      if (typeof view.headRefOid === 'string') rollups.set(view.headRefOid, view.statusCheckRollup);
      return JSON.stringify({ number: Number(m[1]), state: 'open', merged: false, mergeable: null, mergeable_state: 'unknown', draft: false, head: { sha: view.headRefOid }, base: { ref: view.baseRefName }, created_at: view.createdAt });
    }
    m = ROLLUP_PATH.exec(args[1]);
    if (m && rollups.has(m[1])) {
      const rollup = rollups.get(m[1]);
      if (!Array.isArray(rollup)) return JSON.stringify({ total_count: 1, check_runs: rollup, statuses: rollup });
      if (m[2] === 'status') {
        const statuses = rollup.filter(isStatusEntry).map((e) => ({ context: e.context, state: lowerOrNull(e.state), target_url: e.targetUrl ?? null, created_at: e.startedAt ?? null }));
        return JSON.stringify({ state: 'pending', total_count: statuses.length, statuses });
      }
      const checkRuns = rollup.filter((e) => !isStatusEntry(e)).map((e) => ({ name: e.name, status: lowerOrNull(e.status), conclusion: lowerOrNull(e.conclusion), details_url: e.detailsUrl ?? null, started_at: e.startedAt ?? null, completed_at: e.completedAt ?? null }));
      return JSON.stringify({ total_count: checkRuns.length, check_runs: checkRuns });
    }
    m = RUNS_PATH.exec(args[1]);
    if (m) {
      const raw = gh(['run', 'list', '--commit', m[1], '--limit', '100', '--json', HEAD_RUN_FIELDS]);
      const p = parsedOr(raw);
      if (!p.ok) return raw;
      const rows = p.value;
      if (!Array.isArray(rows)) return JSON.stringify({ total_count: 0, workflow_runs: rows });
      return JSON.stringify({ total_count: rows.length, workflow_runs: rows.map((r) => ({ id: r.databaseId, name: r.workflowName ?? r.name, status: r.status, conclusion: r.conclusion || null, html_url: r.url, run_started_at: r.startedAt, event: r.event, created_at: r.createdAt })) });
    }
    return gh(args);
  };
}

function makeDeps(main, over = {}) {
  const out = []; const err = []; const ghCalls = []; const apiCalls = [];
  const deps = {
    cwd: () => main,
    mainRoot: main,
    ghAvailable: () => true,
    hasPullRequestCi: () => true,
    git: (args) => {
      if (args.join(' ') === 'rev-parse HEAD') return `${HEAD}\n`;
      if (args.join(' ') === 'rev-parse --show-toplevel') return `${main}\n`;
      throw new Error('unexpected git ' + args.join(' '));
    },
    gh: (args) => {
      ghCalls.push(args);
      if (args[0] === 'pr' && args[1] === 'view') {
        return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://ci.example/test' }] });
      }
      if (args[0] === 'run' && args[1] === 'list') return '[]';
      throw new Error('unexpected gh ' + args.join(' '));
    },
    // The default reads as "no ready event": no requirement, so every pre-#5153 test is unchanged.
    readyRun: () => ({ readySince: null, workflows: [], headRuns: [] }),
    now: () => NOW,
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    ...over,
  };
  deps.gh = restOverGh(deps.gh, apiCalls);
  return { deps, out, err, ghCalls, apiCalls, json: () => JSON.parse(out.join('')) };
}

const PULL_READ = ['api', 'repos/{owner}/{repo}/pulls/7'];
const ROLLUP_READS = [['api', `repos/{owner}/{repo}/commits/${HEAD}/check-runs?per_page=100`], ['api', `repos/{owner}/{repo}/commits/${HEAD}/status?per_page=100`]];
const HEAD_RUNS_READ = ['api', `repos/{owner}/{repo}/actions/runs?head_sha=${HEAD}&per_page=100`];

test('parseArgs: --run required, unknown flag rejected', () => {
  assert.deepEqual(parseArgs(['--run', 'x']), { run: 'x', pr: null, section: null, fresh: false, help: false });
  assert.ok(parseArgs(['--bogus']).error);
});

test('parseArgs: --pr takes a positive integer; --pr with --run is an error', () => {
  assert.equal(parseArgs(['--pr', '12']).pr, 12);
  assert.ok(parseArgs(['--pr', 'abc']).error);
  assert.ok(parseArgs(['--pr', '0']).error);
  assert.ok(parseArgs(['--pr']).error);
  assert.ok(parseArgs(['--pr', '7', '--run', 'x']).error);
});

// #6658 review: the REST list pages (check-runs with their output text, untrimmed actions/runs) pass
// execFileSync's 1 MiB default maxBuffer, and an overflow throws ENOBUFS (read-failed on every poll).
// The real gh runner's own options literal carries the shared large bound, as ready-run.js's does.
test('the real gh runner passes maxBuffer: LARGE_MAX_BUFFER_BYTES in its own options literal', () => {
  const { readText } = require('../../helpers/read-skill');
  const src = readText(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'pr-checks.js'));
  const runner = src.split('\n').find((l) => /^\s*gh: \(args\) => execFileSync\('gh', /.test(l));
  assert.ok(runner, 'realDeps.gh found');
  assert.match(runner, /maxBuffer: LARGE_MAX_BUFFER_BYTES[,\s]/);
  assert.match(src, /const \{[^}]*\bLARGE_MAX_BUFFER_BYTES\b[^}]*\} = require\('\.\/lib\/shared-primitives'\);/);
});

test('--help prints usage and exits 0 without touching gh', () => {
  const { main } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main);
  assert.equal(run(['--help'], h.deps), 0);
  assert.match(h.out.join(''), /usage: pr-checks\.js --run <run-dir>/);
  assert.equal(h.ghCalls.length, 0);
});

test('missing --run is exit 2', () => {
  const { main } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main);
  assert.equal(run([], h.deps), 2);
});

test('a run dir that does not exist is exit 3', () => {
  const { main } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main);
  assert.equal(run(['--run', path.join(main, 'nope')], h.deps), 3);
});

test('red at HEAD: reads pr.number from run-state.json and reports the failing check', () => {
  const { main, runDir } = fixture({ pr: { number: 7, url: 'u' } });
  const h = makeDeps(main);
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'red');
  assert.equal(j.pr, 7);
  assert.equal(j.localHead, HEAD);
  assert.deepEqual(j.failing, [{ name: 'test', url: 'https://ci.example/test' }]);
  assert.deepEqual(h.apiCalls.slice(0, 4), [PULL_READ, ...ROLLUP_READS, HEAD_RUNS_READ]);
});

test('no pr in run-state.json is no-pr and never calls gh (local-merge / standalone fail-open)', () => {
  const { main, runDir } = fixture({ status: 'active' });
  const h = makeDeps(main);
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'no-pr');
  assert.equal(h.ghCalls.length, 0);
});

test('no run-state.json at all is no-pr', () => {
  const { main, runDir } = fixture(null);
  const h = makeDeps(main);
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'no-pr');
});

test('a per-spec spec-* run dir inherits pr from its parent run dir', () => {
  const { main, runDir } = fixture({ pr: { number: 9 } }, { spec: true });
  const h = makeDeps(main);
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().pr, 9);
  assert.equal(h.json().state, 'red');
});

test('gh absent is gh-absent and never calls gh pr view', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { ghAvailable: () => false });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'gh-absent');
  assert.equal(h.ghCalls.length, 0);
});

test('a gh pr view throw is read-failed, never green', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: () => { throw new Error('HTTP 502'); } });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-failed');
  assert.match(j.reason, /HTTP 502/);
});

test('unparseable gh output is read-failed', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: () => 'not json' });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'read-failed');
});

test('an unreadable local HEAD is read-failed', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { git: () => { throw new Error('not a git repo'); } });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'read-failed');
});

test('hasPullRequestCi receives the git toplevel, not cwd (#3013 F7)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const toplevel = path.join(main, 'nested-cwd-should-not-be-used');
  let received;
  const h = makeDeps(main, {
    cwd: () => path.join(main, 'somewhere-else'),
    git: (args) => {
      if (args.join(' ') === 'rev-parse HEAD') return `${HEAD}\n`;
      if (args.join(' ') === 'rev-parse --show-toplevel') return `${toplevel}\n`;
      throw new Error('unexpected git ' + args.join(' '));
    },
    hasPullRequestCi: (root) => { received = root; return true; },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(received, toplevel);
});

test('an empty rollup with no PR workflow is no-ci', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { hasPullRequestCi: () => false, gh: (args) => (args[0] === 'run' ? '[]' : JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [] })) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'no-ci');
});

test('a green rollup plus an in_progress head run is pending, not green (#3405)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const ghCalls = [];
  const h = makeDeps(main, {
    gh: (args) => {
      ghCalls.push(args);
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [{ __typename: 'CheckRun', name: 'deploy', status: 'COMPLETED', conclusion: 'SKIPPED' }, { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
      return JSON.stringify([{ name: 'test', workflowName: 'test', status: 'in_progress', conclusion: '', url: 'https://ci.example/r/1' }]);
    },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'pending');
  assert.deepEqual(j.pending, ['test']);
  assert.deepEqual(h.apiCalls.find((a) => RUNS_PATH.test(String(a[1]))), HEAD_RUNS_READ);
});

test('a failing gh run list is read-failed, never green (#3405)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, {
    gh: (args) => {
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
      throw new Error('HTTP 503');
    },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-failed');
  assert.match(j.reason, /^head runs read failed:/);
});

test('a failing gh run list does not mask a red rollup (#3405)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, {
    gh: (args) => {
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://ci.example/test' }] });
      throw new Error('HTTP 503');
    },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'red');
  assert.deepEqual(j.failing, [{ name: 'test', url: 'https://ci.example/test' }]);
});

test('a non-array gh run list output is read-failed, never green (#3405)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, {
    gh: (args) => {
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
      return JSON.stringify({ message: 'not a list' });
    },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-failed');
  assert.match(j.reason, /^head runs read failed:/);
});

test('a stale head skips gh run list, so a runs-read failure cannot turn stale into read-failed (#3405)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const ghCalls = [];
  const h = makeDeps(main, {
    gh: (args) => {
      ghCalls.push(args);
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: 'd'.repeat(40), statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
      throw new Error('HTTP 503');
    },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'stale');
  assert.equal(ghCalls.some((a) => a[0] === 'run'), false);
});

test('a green rollup plus a completed failing head run is red, naming that run (#3405)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, {
    gh: (args) => {
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
      return JSON.stringify([{ name: 'lint', workflowName: 'lint', status: 'completed', conclusion: 'failure', url: 'https://ci.example/r/2' }]);
    },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'red');
  assert.deepEqual(j.failing, [{ name: 'lint', url: 'https://ci.example/r/2' }]);
});

// --pr <n> (#3469): classify a PR by number with no run dir. git answers only
// `rev-parse --show-toplevel`; a `rev-parse HEAD` call throws, proving --pr never reads local HEAD.
function prDeps(main, over = {}) {
  return makeDeps(main, {
    git: (args) => {
      if (args.join(' ') === 'rev-parse --show-toplevel') return `${main}\n`;
      throw new Error('unexpected git ' + args.join(' '));
    },
    ...over,
  });
}

function prGh(headRun, ghCalls = []) {
  return (args) => {
    ghCalls.push(args);
    if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [{ name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }], baseRefName: 'main', createdAt: OLD_ISO });
    return JSON.stringify([headRun]);
  };
}

// #6658: the live captures (tests/fixtures/gh-cache/pr-state-*.json) served as REST alone, with no
// translation: --pr reaches the verdict classify.js gives on the same PR's gh pr view / gh run list answers.
test('--pr over the captured REST answers gives the verdict the captured gh answers give', () => {
  const { classifyRollup } = require('../../../plugin/bin/lib/pr-checks/classify');
  for (const name of ['pr-state-finished', 'pr-state-in-progress']) {
    const f = require(`../../fixtures/gh-cache/${name}.json`);
    const bodies = {
      [`repos/{owner}/{repo}/pulls/${f.pr}`]: f.rest.pull,
      [`repos/{owner}/{repo}/commits/${f.head}/check-runs?per_page=100`]: f.rest.checkRuns,
      [`repos/{owner}/{repo}/commits/${f.head}/status?per_page=100`]: f.rest.status,
      [`repos/{owner}/{repo}/actions/runs?head_sha=${f.head}&per_page=100`]: f.rest.runs,
    };
    const { main } = fixture(null);
    const h = prDeps(main, { now: () => Date.parse(f.capturedAt) });
    h.deps.gh = (args) => {
      if (args.length === 2 && args[0] === 'api' && bodies[args[1]]) return JSON.stringify(bodies[args[1]]);
      throw new Error('unexpected gh ' + args.join(' '));
    };
    assert.equal(run(['--pr', String(f.pr)], h.deps), 0, name);
    const want = classifyRollup({ rollup: f.gh.prView.statusCheckRollup, headRefOid: f.gh.prView.headRefOid, localHead: f.gh.prView.headRefOid, hasPrCi: true, headRuns: f.gh.runList, now: Date.parse(f.capturedAt), prCreatedAt: f.gh.prView.createdAt });
    const got = h.json();
    assert.equal(got.state, want.state, name);
    assert.deepEqual(got.failing, want.failing, name);
    assert.deepEqual([...got.pending].sort(), [...want.pending].sort(), name);
    assert.equal(got.headRefOid, f.head, name);
    assert.equal(got.headRunCount, f.gh.runList.length, name);
  }
});

test('--pr and --run together is exit 2 with no gh calls', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = prDeps(main);
  assert.equal(run(['--pr', '7', '--run', runDir], h.deps), 2);
  assert.equal(h.ghCalls.length, 0);
});

test('--pr with a non-integer is exit 2', () => {
  const { main } = fixture(null);
  for (const bad of ['abc', '0']) {
    const h = prDeps(main);
    assert.equal(run(['--pr', bad], h.deps), 2, bad);
    assert.equal(h.ghCalls.length, 0, bad);
  }
});

test('AC1.1: --pr reads a green rollup with an in-progress head run as pending', () => {
  const { main } = fixture(null);
  const ghCalls = [];
  const h = prDeps(main, { gh: prGh({ name: 'test', workflowName: 'test', status: 'in_progress', conclusion: '', url: 'u' }, ghCalls) });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'pending');
  assert.ok(j.pending.includes('test'));
  assert.equal(j.pr, 7);
  assert.equal(j.localHead, null);
  assert.deepEqual(h.apiCalls, [PULL_READ, ...ROLLUP_READS, HEAD_RUNS_READ]);
});

test('--pr green when rollup and head runs are complete', () => {
  const { main } = fixture(null);
  const h = prDeps(main, { gh: prGh({ name: 'test', workflowName: 'test', status: 'completed', conclusion: 'success', url: 'u', event: 'pull_request' }) });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'green');
  assert.equal(j.pr, 7);
  assert.equal(j.localHead, null);
});

test('--pr with gh absent is gh-absent and never calls gh', () => {
  const { main } = fixture(null);
  const h = prDeps(main, { ghAvailable: () => false });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'gh-absent');
  assert.equal(j.pr, 7);
  assert.equal(h.ghCalls.length, 0);
});

test('--pr: a failed head-runs read on a non-red verdict is read-failed', () => {
  const { main } = fixture(null);
  const h = prDeps(main, {
    gh: (args) => {
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [{ name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
      throw new Error('HTTP 503');
    },
  });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-failed');
  assert.match(j.reason, /^head runs read failed:/);
  assert.equal(j.pr, 7);
});

test('--pr: a red rollup still reads the base tip and can be inherited-red', () => {
  const { main } = fixture(null);
  const f = redWithBase(['test'], ['test']);
  const h = prDeps(main, f.over);
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'inherited-red');
  assert.equal(j.localHead, null);
  assert.equal(j.pr, 7);
});

test('--pr: a failed gh pr view is read-failed with a null localHead', () => {
  const { main } = fixture(null);
  const h = prDeps(main, { gh: () => { throw new Error('HTTP 502'); } });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-failed');
  assert.equal(j.localHead, null);
  assert.match(j.reason, /^PR read failed: HTTP 502/);
});

const BASE_SHA = 'e'.repeat(40);
// gh fake for a red PR (failing: given names) and a base tip failing `baseFailing` (as check-run names).
function redWithBase(prFailing, baseFailing, over = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: prFailing.map((n) => ({ __typename: 'CheckRun', name: n, status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: `https://ci.example/${n}` })) });
    if (args[0] === 'run' && args[3] === HEAD) return '[]';
    if (args[0] === 'api' && args[1] === 'repos/{owner}/{repo}/git/ref/heads/main') return JSON.stringify({ ref: 'refs/heads/main', object: { sha: BASE_SHA, type: 'commit' } });
    if (args[0] === 'api' && args[1] === `repos/{owner}/{repo}/commits/${BASE_SHA}/check-runs?per_page=100`) return JSON.stringify({ total_count: baseFailing.length, check_runs: baseFailing.map((n) => ({ name: n, status: 'completed', conclusion: 'failure' })) });
    if (args[0] === 'api' && args[1] === `repos/{owner}/{repo}/commits/${BASE_SHA}/status?per_page=100`) return JSON.stringify({ state: 'failure', total_count: 0, statuses: [] });
    if (args[0] === 'run' && args[3] === BASE_SHA) return '[]';
    throw new Error('unexpected gh ' + args.join(' '));
  };
  return { calls, over: { integrationBranch: () => 'main', gh, ...over } };
}

test('AC1.1: a PR red only on a check also red at the integration tip reads inherited-red, naming baseSha', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test']);
  const h = makeDeps(main, f.over);
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'inherited-red');
  assert.equal(j.baseSha, BASE_SHA);
  assert.deepEqual(j.failing, [{ name: 'test', url: 'https://ci.example/test', inherited: true }]);
  assert.deepEqual(h.apiCalls.find((a) => String(a[1]).includes(`head_sha=${BASE_SHA}`)), ['api', `repos/{owner}/{repo}/actions/runs?head_sha=${BASE_SHA}&per_page=100`]);
});

test('AC2.1: one inherited + one new failing check stays red; only the new one is attributable', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, redWithBase(['test', 'lint'], ['test']).over);
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'red');
  assert.deepEqual(j.failing.filter((x) => !x.inherited).map((x) => x.name), ['lint']);
});

test('AC3.1: a base read that throws leaves plain red (never green) with baseReason', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test']);
  const h = makeDeps(main, { ...f.over, gh: (args) => { if (args[0] === 'api') throw new Error('HTTP 502'); return f.over.gh(args); } });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'red');
  assert.match(j.baseReason, /HTTP 502/);
  assert.deepEqual(j.failing, [{ name: 'test', url: 'https://ci.example/test' }]);
});

test('an unresolvable integration branch is plain red and makes no base-tip read', () => {
  for (const integrationBranch of [() => null, () => { throw new Error('no origin'); }]) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const f = redWithBase(['test'], ['test'], { integrationBranch });
    const h = makeDeps(main, f.over);
    assert.equal(run(['--run', runDir], h.deps), 0);
    assert.equal(h.json().state, 'red');
    assert.ok(h.json().baseReason);
    assert.equal(f.calls.some((a) => a[0] === 'api' && !isCommitterRead(a)), false);
  }
});

test('#6658: the base tip read is a plain git/ref/heads/{ref} GET (no --jq) whose .object.sha is taken in JS', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test']);
  const h = makeDeps(main, f.over);
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'inherited-red');
  assert.deepEqual(f.calls.find((a) => a[1] === 'repos/{owner}/{repo}/git/ref/heads/main'), ['api', 'repos/{owner}/{repo}/git/ref/heads/main']);
});

test('#6658: with the cache on, the PR, rollup, head-run and base reads share one getter and the second run sends If-None-Match on each', () => {
  const ghCache = conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-prchecks-ghc-'), agent: false });
  const seen = [];
  for (const pass of [1, 2]) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const f = redWithBase(['test'], ['test']);
    // The 200 answers carry the bodies the plain reads would get (restOverGh over the same fake).
    const plain = restOverGh(f.over.gh, []);
    const gh = (args) => {
      if (args[0] !== 'api' || args[1] !== '-i') return f.over.gh(args);
      seen.push(args);
      const apiPath = args[args.length - 1];
      if (args.includes('-H')) throw Object.assign(new Error('exit 1'), { stdout: 'HTTP/2.0 304 Not Modified\r\nEtag: "x"\r\n\r\n', stderr: 'gh: HTTP 304\n' });
      return `HTTP/2.0 200 OK\r\nEtag: W/"${apiPath}"\r\n\r\n${plain(['api', apiPath])}`;
    };
    const h = makeDeps(main, { ...f.over, gh, ghCache });
    assert.equal(run(['--run', runDir], h.deps), 0);
    assert.equal(h.json().state, 'inherited-red', `pass ${pass}`);
  }
  const paths = (calls) => calls.map((a) => a[a.length - 1]);
  assert.deepEqual(paths(seen.slice(0, 8)), [
    'repos/{owner}/{repo}/pulls/7',
    `repos/{owner}/{repo}/commits/${HEAD}/check-runs?per_page=100`,
    `repos/{owner}/{repo}/commits/${HEAD}/status?per_page=100`,
    `repos/{owner}/{repo}/actions/runs?head_sha=${HEAD}&per_page=100`,
    'repos/{owner}/{repo}/git/ref/heads/main',
    `repos/{owner}/{repo}/commits/${BASE_SHA}/check-runs?per_page=100`,
    `repos/{owner}/{repo}/commits/${BASE_SHA}/status?per_page=100`,
    `repos/{owner}/{repo}/actions/runs?head_sha=${BASE_SHA}&per_page=100`,
  ]);
  assert.deepEqual(paths(seen.slice(8)), paths(seen.slice(0, 8)));
  assert.equal(seen.slice(0, 8).some((a) => a.includes('-H')), false);
  assert.equal(seen.slice(8).every((a) => a.includes('-H')), true);
});

test('#6658: a truncated head check-runs or status page is read-failed, never a verdict on part of the rollup', () => {
  for (const kind of ['check-runs', 'status']) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const h = makeDeps(main, { integrationBranch: () => null });
    const served = h.deps.gh;
    h.deps.gh = (args) => {
      const out = served(args);
      return String(args[1]).includes(`${HEAD}/${kind}?`) ? JSON.stringify({ ...JSON.parse(out), total_count: 101 }) : out;
    };
    assert.equal(run(['--run', runDir], h.deps), 0, kind);
    const j = h.json();
    assert.equal(j.state, 'read-failed', kind);
    assert.match(j.reason, /^PR read failed: check rollup incomplete/, kind);
    assert.equal(h.apiCalls.some((a) => RUNS_PATH.test(String(a[1]))), false, `${kind}: no head-runs read after a failed rollup read`);
  }
});

test('a non-sha base response is plain red and skips the check-runs read', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test']);
  const h = makeDeps(main, { ...f.over, gh: (args) => (args[1] === 'repos/{owner}/{repo}/git/ref/heads/main' ? 'Not Found\n' : f.over.gh(args)) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'red');
  assert.match(h.json().baseReason, /base sha unreadable/);
  assert.equal(f.calls.some((a) => String(a[1]).includes('/check-runs')), false);
});

test('M4: a JSON ref answer with no object.sha (a commit object\'s top-level sha does not count) is base sha unreadable', () => {
  for (const body of [{ sha: BASE_SHA }, { ref: 'refs/heads/main', object: {} }, [{ object: { sha: BASE_SHA } }]]) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const f = redWithBase(['test'], ['test']);
    const h = makeDeps(main, { ...f.over, gh: (args) => (args[1] === 'repos/{owner}/{repo}/git/ref/heads/main' ? JSON.stringify(body) : f.over.gh(args)) });
    assert.equal(run(['--run', runDir], h.deps), 0);
    assert.equal(h.json().state, 'red', JSON.stringify(body));
    assert.match(h.json().baseReason, /base sha unreadable/);
    assert.equal(f.calls.some((a) => String(a[1]).includes('/check-runs')), false);
  }
});

test('green, pending and stale verdicts never read the base tip', () => {
  const rollups = {
    green: { headRefOid: HEAD, rollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] },
    pending: { headRefOid: HEAD, rollup: [{ __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS', conclusion: '' }] },
    stale: { headRefOid: 'd'.repeat(40), rollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }] },
  };
  for (const [state, { headRefOid, rollup }] of Object.entries(rollups)) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const calls = [];
    const h = makeDeps(main, { integrationBranch: () => 'main', gh: (args) => { calls.push(args); if (isCommitterRead(args)) return `${OLD_ISO}\n`; return args[0] === 'pr' ? JSON.stringify({ headRefOid, statusCheckRollup: rollup, createdAt: OLD_ISO }) : '[]'; } });
    assert.equal(run(['--run', runDir], h.deps), 0);
    assert.equal(h.json().state, state);
    assert.equal(calls.some((a) => a[0] === 'api' && !isCommitterRead(a)), false);
  }
});

test('the PR\'s own baseRefName is the comparison base, not the resolver branch', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test']);
  const h = makeDeps(main, {
    ...f.over,
    integrationBranch: () => 'main',
    gh: (args) => {
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, baseRefName: 'dev', statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://ci.example/test' }] });
      if (args[0] === 'api' && args[1] === 'repos/{owner}/{repo}/git/ref/heads/dev') { f.calls.push(args); return JSON.stringify({ ref: 'refs/heads/dev', object: { sha: BASE_SHA, type: 'commit' } }); }
      return f.over.gh(args);
    },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'inherited-red');
  assert.equal(j.baseBranch, 'dev');
  assert.equal(f.calls.some((a) => a[1] === 'repos/{owner}/{repo}/git/ref/heads/dev'), true);
  assert.equal(f.calls.some((a) => a[1] === 'repos/{owner}/{repo}/git/ref/heads/main'), false);
});

test('with no baseRefName the integration-branch resolver is the fallback base', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, redWithBase(['test'], ['test']).over);
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'inherited-red');
  assert.equal(j.baseBranch, 'main');
});

test('a failed head-runs read plus a base comparison that concludes inherited-red is read-failed (partial read)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test']);
  const h = makeDeps(main, {
    ...f.over,
    gh: (args) => { if (args[0] === 'run' && args[3] === HEAD) throw new Error('HTTP 503'); return f.over.gh(args); },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-failed');
  assert.match(j.reason, /^head runs read failed:/);
});

test('AC3.1: any one failing base read — check-runs, statuses or base run list — leaves plain red, never inherited-red', () => {
  const failers = {
    'check-runs': (args) => args[0] === 'api' && String(args[1]).includes('/check-runs'),
    statuses: (args) => args[0] === 'api' && String(args[1]).includes('/status?'),
    'run list': (args) => args[0] === 'run' && args[3] === BASE_SHA,
  };
  for (const [label, fails] of Object.entries(failers)) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const f = redWithBase(['test'], ['test']);
    const h = makeDeps(main, { ...f.over, gh: (args) => { if (fails(args)) throw new Error(`HTTP 502 ${label}`); return f.over.gh(args); } });
    assert.equal(run(['--run', runDir], h.deps), 0);
    const j = h.json();
    assert.equal(j.state, 'red', label);
    assert.match(j.baseReason, new RegExp(`HTTP 502 ${label}`), label);
    assert.deepEqual(j.failing, [{ name: 'test', url: 'https://ci.example/test' }], label);
  }
});

test('a malformed base listing (check_runs not an array) is plain red with baseReason', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test']);
  const h = makeDeps(main, { ...f.over, gh: (args) => (args[0] === 'api' && String(args[1]).includes('/check-runs') ? JSON.stringify({ total_count: 1, check_runs: {} }) : f.over.gh(args)) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'red');
  assert.match(h.json().baseReason, /malformed base read/);
});

test('a truncated base listing (check-runs or statuses) is plain red naming the truncation, never inherited-red', () => {
  const truncators = {
    'check-runs': (args, body) => (String(args[1]).includes('/check-runs') ? JSON.stringify({ ...JSON.parse(body), total_count: 250 }) : body),
    statuses: (args, body) => (String(args[1]).includes('/status?') ? JSON.stringify({ ...JSON.parse(body), total_count: 31 }) : body),
  };
  for (const [label, bend] of Object.entries(truncators)) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const f = redWithBase(['test'], ['test']);
    const h = makeDeps(main, { ...f.over, gh: (args) => { const body = f.over.gh(args); return args[0] === 'api' ? bend(args, body) : body; } });
    assert.equal(run(['--run', runDir], h.deps), 0);
    const j = h.json();
    assert.equal(j.state, 'red', label);
    assert.match(j.baseReason, /truncated/, label);
  }
});

test('a base ref name with URL-significant characters is encoded per segment in the tip read', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test']);
  const h = makeDeps(main, {
    ...f.over,
    gh: (args) => {
      if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, baseRefName: 'release/v1#x', statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://ci.example/test' }] });
      if (args[0] === 'api' && args[1] === 'repos/{owner}/{repo}/git/ref/heads/release/v1%23x') { f.calls.push(args); return JSON.stringify({ ref: 'refs/heads/release/v1#x', object: { sha: BASE_SHA, type: 'commit' } }); }
      return f.over.gh(args);
    },
  });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'inherited-red');
  assert.equal(f.calls.some((a) => a[1] === 'repos/{owner}/{repo}/git/ref/heads/release/v1%23x'), true);
});

test('a workflow failing at the base tip only as a run row is inherited; a superseded failed run is not', () => {
  const cases = [
    { rows: [{ databaseId: 5, name: 'ci', workflowName: 'windows-regression', status: 'completed', conclusion: 'failure' }], state: 'inherited-red' },
    { rows: [
      { databaseId: 5, name: 'ci', workflowName: 'windows-regression', status: 'completed', conclusion: 'failure' },
      { databaseId: 9, name: 'ci', workflowName: 'windows-regression', status: 'completed', conclusion: 'success' },
    ], state: 'red' },
  ];
  for (const { rows, state } of cases) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const f = redWithBase(['windows-regression'], []);
    const h = makeDeps(main, { ...f.over, gh: (args) => (args[0] === 'run' && args[3] === BASE_SHA ? JSON.stringify(rows) : f.over.gh(args)) });
    assert.equal(run(['--run', runDir], h.deps), 0);
    assert.equal(h.json().state, state);
  }
});

// Characterization (#4026, pinned before the CLI logged its own decisions.md lines): every
// state's full stdout line, byte for byte, in both modes. The --pr lines' keys and states must
// not change without their consumers: _shared/github-pr-scan.md, dispatch/settle-parked.md and the
// wrap-up pack parse them and route on `state`, never on the free-text `reason` (#6658 reworded it).
const PASS = { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' };
const RUNNING = { __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS', conclusion: '' };
const viewGh = (view, runs = '[]') => (args) => {
  if (args[0] === 'pr') return JSON.stringify({ createdAt: OLD_ISO, ...view });
  return isCommitterRead(args) ? `${OLD_ISO}\n` : runs;
};
const STATE_OVERRIDES = {
  green: () => ({ gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [PASS] }) }),
  pending: () => ({ gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [RUNNING] }) }),
  stale: () => ({ gh: viewGh({ headRefOid: 'd'.repeat(40), statusCheckRollup: [PASS] }) }),
  red: () => ({}),
  'inherited-red': () => redWithBase(['test'], ['test']).over,
  'no-ci': () => ({ hasPullRequestCi: () => false, gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [] }) }),
  'read-failed': () => ({ gh: () => { throw new Error('HTTP 502'); } }),
  'gh-absent': () => ({ ghAvailable: () => false }),
};
const RED_FAILING = [{ name: 'test', url: 'https://ci.example/test' }];
const RUN_LINES = {
  green: { failing: [], pending: [], headRefOid: HEAD, localHead: HEAD, pr: 7, state: 'green', headRunCount: 0, checkCounts: { total: 1, finished: 1, running: 0 } },
  pending: { failing: [], pending: ['test'], headRefOid: HEAD, localHead: HEAD, pr: 7, state: 'pending', headRunCount: 0, checkCounts: { total: 1, finished: 0, running: 1 } },
  stale: { failing: [], pending: [], headRefOid: 'd'.repeat(40), localHead: HEAD, pr: 7, state: 'stale', checkCounts: { total: 1, finished: 1, running: 0 } },
  red: { failing: RED_FAILING, pending: [], headRefOid: HEAD, localHead: HEAD, pr: 7, state: 'red', baseSha: null, baseReason: 'integration branch unresolvable', baseBranch: null, headRunCount: 0, checkCounts: { total: 1, finished: 1, running: 0 } },
  'inherited-red': { failing: [{ ...RED_FAILING[0], inherited: true }], pending: [], headRefOid: HEAD, localHead: HEAD, pr: 7, state: 'inherited-red', baseSha: BASE_SHA, baseBranch: 'main', headRunCount: 0, checkCounts: { total: 1, finished: 1, running: 0 } },
  'no-ci': { failing: [], pending: [], headRefOid: HEAD, localHead: HEAD, pr: 7, state: 'no-ci', headRunCount: 0, checkCounts: { total: 0, finished: 0, running: 0 } },
  'read-failed': { failing: [], pending: [], headRefOid: null, localHead: HEAD, pr: 7, state: 'read-failed', reason: 'PR read failed: HTTP 502' },
  'gh-absent': { failing: [], pending: [], headRefOid: null, localHead: null, pr: 7, state: 'gh-absent' },
  'no-pr': { failing: [], pending: [], headRefOid: null, localHead: null, pr: null, state: 'no-pr' },
};
// --pr has no local HEAD and cannot be stale or no-pr.
const PR_LINES = Object.fromEntries(Object.entries(RUN_LINES)
  .filter(([s]) => s !== 'stale' && s !== 'no-pr')
  .map(([s, body]) => [s, { ...body, localHead: null }]));

test('characterization: --pr prints each state\'s envelope byte for byte', () => {
  for (const [state, body] of Object.entries(PR_LINES)) {
    const { main } = fixture(null);
    const h = prDeps(main, { integrationBranch: () => null, ...STATE_OVERRIDES[state]() });
    assert.equal(run(['--pr', '7'], h.deps), 0, state);
    assert.equal(h.out.join(''), `${JSON.stringify({ ...body, source: GITHUB_SOURCE })}\n`, state);
  }
});

// --run's envelope is the characterized one plus a trailing `logged` (#4026): true for every
// state the gate logs, false for green and red.
test('characterization: --run prints each state\'s envelope byte for byte, plus logged', () => {
  for (const [state, body] of Object.entries(RUN_LINES)) {
    const { main, runDir } = fixture(state === 'no-pr' ? { status: 'active' } : { pr: { number: 7 } });
    const h = makeDeps(main, { integrationBranch: () => null, ...(STATE_OVERRIDES[state] || (() => ({})))() });
    assert.equal(run(['--run', runDir], h.deps), 0, state);
    assert.equal(h.out.join(''), `${JSON.stringify({ ...body, source: GITHUB_SOURCE, logged: state !== 'green' && state !== 'red' })}\n`, state);
  }
});

// #4026: under --run the CLI writes the PR-check gate's decisions.md line itself — the line
// _shared/pr-check-gate.md told the caller to hand-log through log-decision.js (--step
// "PR-check gate"), as formatEntry renders it after the timestamp.
const decisionsOf = (runDir) => path.join(runDir, 'decisions.md');
const entriesOf = (runDir) => fs.readFileSync(decisionsOf(runDir), 'utf8').split('\n').filter((l) => l.startsWith('- '));
const afterStamp = (line) => line.replace(/^- [A-Z-]+ \d{2}:\d{2}:\d{2} /, '');

test('AC3.1: inherited-red under --run logs the caveat line the gate prose dictated', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, redWithBase(['test', 'lint'], ['test', 'lint']).over);
  assert.equal(run(['--run', runDir, '--section', '/test'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'inherited-red');
  assert.equal(j.logged, true);
  const entries = entriesOf(runDir);
  assert.equal(entries.length, 1);
  assert.match(entries[0], /^- AUTO \d{2}:\d{2}:\d{2} /);
  assert.equal(afterStamp(entries[0]), '— PR-check gate: PR #7 checks red at ccccccc, but every failing check (test, lint) is also failing on main at eeeeeee — inherited, passed with caveat. Reversibility: high.');
  assert.ok(fs.readFileSync(decisionsOf(runDir), 'utf8').startsWith('## /test\n'), 'the entry sits under the --section heading');
});

test('pending and stale log their caveat lines', () => {
  const cases = [
    ['pending', { gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [RUNNING, { ...RUNNING, name: 'lint' }] }) }, '— PR-check gate: PR #7 checks pending at ccccccc (test, lint) — passed with caveat. Reversibility: high.'],
    ['stale', STATE_OVERRIDES.stale(), '— PR-check gate: PR #7 checks stale at ddddddd (HEAD not yet pushed) — passed with caveat. Reversibility: high.'],
    // An empty rollup on a PR whose CI should report reads pending with no names: HEAD is pushed, no check has reported yet.
    ['pending', { gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [] }) }, '— PR-check gate: PR #7 checks pending at ccccccc (no check reported yet) — passed with caveat. Reversibility: high.'],
  ];
  for (const [state, over, line] of cases) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const h = makeDeps(main, over);
    assert.equal(run(['--run', runDir, '--section', '/review'], h.deps), 0, state);
    assert.equal(h.json().state, state);
    assert.equal(h.json().logged, true, state);
    const entries = entriesOf(runDir);
    assert.equal(entries.length, 1, state);
    assert.match(entries[0], /^- AUTO /, state);
    assert.equal(afterStamp(entries[0]), line, state);
    assert.ok(fs.readFileSync(decisionsOf(runDir), 'utf8').startsWith('## /review\n'), state);
  }
});

// The refusal the machine's read gate raises, from the wire fixture the hub contract pins.
function refusal() {
  const refused = wireFixture().readAnswerRefused;
  return Object.assign(new Error(refused.text), { code: REFUSED_CODE, api: refused.api, percent: refused.percent, resetAt: refused.resetAt });
}

test('each degrade state logs the SKIP line', () => {
  const skipLine = (stateText) => `— PR-check gate: condition: pr-checks.js ${stateText} → fallback: local verification only. Reversibility: n/a.`;
  const cases = [
    ['no-pr', { status: 'active' }, {}, 'no-pr'],
    ['gh-absent', { pr: { number: 7 } }, STATE_OVERRIDES['gh-absent'](), 'gh-absent'],
    ['no-ci', { pr: { number: 7 } }, STATE_OVERRIDES['no-ci'](), 'no-ci'],
    ['read-failed', { pr: { number: 7 } }, STATE_OVERRIDES['read-failed'](), 'read-failed: PR read failed: HTTP 502'],
    ['read-refused', { pr: { number: 7 } }, { ghCache: { get: () => { throw refusal(); } } }, `read-refused: ${wireFixture().readAnswerRefused.text}`],
    // A multi-line reason (gh stderr) is collapsed so the entry stays one decisions.md line.
    ['read-failed', { pr: { number: 7 } }, { gh: () => { const e = new Error('HTTP 502'); e.stderr = 'line one\nline two\n'; throw e; } }, 'read-failed: PR read failed: HTTP 502 line one line two'],
  ];
  for (const [state, runState, over, stateText] of cases) {
    const { main, runDir } = fixture(runState);
    const h = makeDeps(main, over);
    assert.equal(run(['--run', runDir, '--section', '/test'], h.deps), 0, stateText);
    assert.equal(h.json().state, state, stateText);
    assert.equal(h.json().logged, true, stateText);
    const entries = entriesOf(runDir);
    assert.equal(entries.length, 1, stateText);
    assert.match(entries[0], /^- SKIP \d{2}:\d{2}:\d{2} /, stateText);
    assert.equal(afterStamp(entries[0]), skipLine(stateText), stateText);
  }
});

test('with no --section the entry lands with no heading', () => {
  const { main, runDir } = fixture({ status: 'active' });
  const h = makeDeps(main);
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().logged, true);
  assert.ok(!fs.readFileSync(decisionsOf(runDir), 'utf8').includes('## '), 'no section heading');
  assert.equal(entriesOf(runDir).length, 1);
});

test('green and red log nothing', () => {
  for (const state of ['green', 'red']) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const h = makeDeps(main, { integrationBranch: () => null, ...STATE_OVERRIDES[state]() });
    assert.equal(run(['--run', runDir, '--section', '/test'], h.deps), 0, state);
    assert.equal(h.json().state, state);
    assert.equal(h.json().logged, false, state);
    assert.equal(fs.existsSync(decisionsOf(runDir)), false, state);
  }
});

test('--pr without --run keeps the envelope byte-identical (no logged key)', () => {
  for (const state of Object.keys(PR_LINES)) {
    const { main } = fixture(null);
    const h = prDeps(main, { integrationBranch: () => null, ...STATE_OVERRIDES[state]() });
    assert.equal(run(['--pr', '7'], h.deps), 0, state);
    assert.equal(Object.prototype.hasOwnProperty.call(h.json(), 'logged'), false, state);
    assert.equal(h.out.join(''), `${JSON.stringify({ ...PR_LINES[state], source: GITHUB_SOURCE })}\n`, state);
  }
});

// #6729: the envelope's `source` says whether the hub answered the pull, the check-runs and the workflow
// runs. hubFor names the reads (by kind) the fake getter reports as hub-answered, at the given checkedAt.
const PULL_KIND = (p) => /\/pulls\/\d+$/.test(p);
const RUNS_KIND = (p) => p.includes('/check-runs?');
const WF_KIND = (p) => p.includes('/actions/runs?');
function detailedCache(kinds) {
  return {
    get() { throw new Error('not used'); },
    getDetailedSync(apiPath, runCall) {
      const body = runCall(['api', apiPath]);
      const kind = Object.keys(kinds).find((k) => ({ pull: PULL_KIND, runs: RUNS_KIND, wf: WF_KIND })[k](apiPath));
      if (!kind) return { body, from: 'github', commit: null, checkedAt: null, changedAt: null };
      return { body, from: 'hub', commit: kind === 'runs' ? HEAD : null, checkedAt: kinds[kind], changedAt: null };
    },
  };
}
const ALL_HUB = { pull: '2026-12-06T09:14:10Z', runs: '2026-12-06T09:14:05Z', wf: '2026-12-06T09:14:08Z' };
function greenPrLine(cache) {
  const { main } = fixture(null);
  const h = prDeps(main, { integrationBranch: () => null, ...STATE_OVERRIDES.green() });
  if (cache) h.deps.ghCache = cache;
  assert.equal(run(['--pr', '7'], h.deps), 0);
  return h.json();
}

test('AC2.1: --pr with hub answers for the pull, check-runs and workflow-runs prints source.from hub and the oldest checkedAt', () => {
  const j = greenPrLine(detailedCache(ALL_HUB));
  assert.equal(j.state, 'green');
  assert.deepEqual(j.source, { from: 'hub', commit: HEAD, checkedAt: '2026-12-06T09:14:05Z' });
  assert.equal(Object.keys(j).at(-1), 'source');
});

test('AC2.2: any one of the three answered by GitHub prints source github with null commit and checkedAt', () => {
  for (const missing of Object.keys(ALL_HUB)) {
    const kinds = { ...ALL_HUB };
    delete kinds[missing];
    assert.deepEqual(greenPrLine(detailedCache(kinds)).source, GITHUB_SOURCE, `${missing} from GitHub`);
  }
});

test('AC2.3: the statuses read answered by GitHub changes neither verdict', () => {
  const viaHub = greenPrLine(detailedCache(ALL_HUB));
  const viaGithub = greenPrLine(null);
  const { source: s1, ...rest1 } = viaHub;
  const { source: s2, ...rest2 } = viaGithub;
  assert.equal(s1.from, 'hub');
  assert.equal(s2.from, 'github');
  assert.deepEqual(rest1, rest2);
  assert.equal(rest1.state, 'green');
});

test('AC2.4: every key the envelope had before keeps its value and order, in both modes', () => {
  const ADDED = ['source', 'checkCounts'];
  const strip = (j) => Object.fromEntries(Object.entries(j).filter(([k]) => !ADDED.includes(k)));
  for (const [state, body] of Object.entries(PR_LINES)) {
    const { main } = fixture(null);
    const h = prDeps(main, { integrationBranch: () => null, ...STATE_OVERRIDES[state]() });
    assert.equal(run(['--pr', '7'], h.deps), 0, state);
    const rest = strip(h.json());
    assert.deepStrictEqual(rest, strip(body), state);
    assert.deepStrictEqual(Object.keys(rest), Object.keys(strip(body)), state);
  }
  for (const [state, body] of Object.entries(RUN_LINES)) {
    const { main, runDir } = fixture(state === 'no-pr' ? { status: 'active' } : { pr: { number: 7 } });
    const h = makeDeps(main, { integrationBranch: () => null, ...(STATE_OVERRIDES[state] || (() => ({})))() });
    assert.equal(run(['--run', runDir], h.deps), 0, state);
    const expected = { ...strip(body), logged: state !== 'green' && state !== 'red' };
    const rest = strip(h.json());
    assert.deepStrictEqual(rest, expected, state);
    assert.deepStrictEqual(Object.keys(rest), Object.keys(expected), state);
    assert.deepStrictEqual(Object.keys(h.json()).slice(-2), ['source', 'logged'], `${state}: source sits right before logged`);
  }
});

test('--section without --run is a usage error', () => {
  const { main } = fixture(null);
  for (const argv of [['--section', '/test'], ['--pr', '7', '--section', '/test'], ['--section', '/test', '--pr', '7']]) {
    const h = prDeps(main);
    assert.equal(run(argv, h.deps), 2, argv.join(' '));
    assert.equal(h.ghCalls.length, 0, argv.join(' '));
    assert.match(h.err.join(''), /--section is valid only with --run/, argv.join(' '));
  }
  assert.match(parseArgs(['--run', 'x', '--section']).error, /--section needs a value/);
  assert.match(parseArgs(['--run', 'x', '--section', '']).error, /--section needs a value/);
  assert.match(parseArgs(['--run', 'x', '--section', '/te\nst']).error, /--section needs a value/);
  assert.equal(parseArgs(['--run', 'x', '--section', '/test']).section, '/test');
});

test('append failure reports logged:false and keeps exit 0', () => {
  for (const [state, runState, over] of [
    ['inherited-red', { pr: { number: 7 } }, STATE_OVERRIDES['inherited-red']()],
    ['pending', { pr: { number: 7 } }, STATE_OVERRIDES.pending()],
    ['no-pr', { status: 'active' }, {}],
  ]) {
    const { main, runDir } = fixture(runState);
    const h = makeDeps(main, { ...over, appendDecision: () => { throw new Error('disk full'); } });
    assert.equal(run(['--run', runDir, '--section', '/test'], h.deps), 0, state);
    assert.equal(h.json().state, state);
    assert.equal(h.json().logged, false, state);
    assert.equal(h.err.join('').trim().split('\n').length, 1, state);
    assert.match(h.err.join(''), /disk full/, state);
  }
});

// #5153: the ready-run inputs. pr-checks.js feeds readySince / readyWorkflows / the REST
// runs to classifyRollup, so /test's gate agrees with the merge gate on every head.
const CI_FILE = '.github/workflows/ci.yml';
const READY_AT = '2026-11-11T10:00:00Z';
const wfReady = { file: CI_FILE, prTrigger: true, types: ['opened', 'synchronize', 'reopened', 'ready_for_review'], draftReference: true, unparsed: false };
const wfDraftSkip = { file: CI_FILE, prTrigger: true, types: ['opened', 'synchronize', 'reopened'], draftReference: true, unparsed: false };
const restRun = (over = {}) => ({ id: 11, name: 'CI', path: CI_FILE, event: 'pull_request', created_at: '2026-11-11T10:05:00Z', status: 'completed', conclusion: 'success', html_url: 'https://github.example/runs/11', ...over });
const readyStub = (ready, calls = []) => (a) => { calls.push(a); return ready; };
const greenView = viewGh({ headRefOid: HEAD, statusCheckRollup: [PASS] });

test('ready-run: a green rollup with a ready workflow and no post-ready run is pending with awaitingReadyRun', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: greenView, readyRun: readyStub({ readySince: READY_AT, workflows: [wfReady], headRuns: [] }) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'pending');
  assert.deepEqual(j.pending, []);
  assert.deepEqual(j.awaitingReadyRun, [CI_FILE]);
});

test('ready-run: a completed successful post-ready REST run makes it green', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: greenView, readyRun: readyStub({ readySince: READY_AT, workflows: [wfReady], headRuns: [restRun()] }) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'green');
  assert.equal('awaitingReadyRun' in j, false);
});

test('ready-run: a draft-skip workflow without a ready trigger is folded into readyWorkflows and reads pending, never a new state', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: greenView, readyRun: readyStub({ readySince: READY_AT, workflows: [wfDraftSkip], headRuns: [] }) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'pending');
  assert.deepEqual(j.awaitingReadyRun, [CI_FILE]);
});

test('ready-run (Reading B): a draft-skip workflow with a completed successful post-ready synchronize run is green, the same verdict the merge gate\'s met gives', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: greenView, readyRun: readyStub({ readySince: READY_AT, workflows: [wfDraftSkip], headRuns: [restRun({ event: 'pull_request' })] }) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'green');
});

// readReadyRun wired to fakes: GraphQL answers `timeline`, git throws exit 128 (head not local).
function realReady({ timeline, gitCalls, ghCalls }) {
  const { readReadyRun } = require('../../../plugin/bin/lib/pr-checks/ready-run');
  const rdeps = {
    ghAvailable: () => true,
    repoTarget: () => ({ owner: 'o', repo: 'r' }),
    gh: (args) => {
      ghCalls.push(args);
      if (args[0] === 'api' && args[1] === 'graphql') return JSON.stringify({ data: { repository: { pullRequest: { timelineItems: { nodes: timeline } } } } });
      const e = new Error('HTTP 404'); e.stdout = JSON.stringify({ status: '502', message: 'Bad Gateway' }); throw e;
    },
    git: (args) => { gitCalls.push(args); const e = new Error('fatal: not a tree object'); e.status = 128; throw e; },
  };
  return (a) => readReadyRun(rdeps, a);
}

test('ready-run: no ready event and a head absent from the local object store leave the verdict unchanged', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const base = makeDeps(main, { gh: greenView });
  assert.equal(run(['--run', runDir], base.deps), 0);
  const gitCalls = []; const ghCalls = [];
  const { main: main2, runDir: runDir2 } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main2, { gh: greenView, readyRun: realReady({ timeline: [], gitCalls, ghCalls }) });
  assert.equal(run(['--run', runDir2], h.deps), 0);
  assert.deepEqual(h.json(), base.json());
  assert.equal(h.json().state, 'green');
  assert.equal(gitCalls.length, 1, 'requirementFirst: one local workflows read, which fails and leaves the timeline to decide');
  assert.equal(ghCalls.length, 1, 'only the timeline read');
});

test('ready-run: a ready event, a non-local head and both workflow sources unavailable is read-failed on a green rollup', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: greenView, readyRun: realReady({ timeline: [{ createdAt: READY_AT }], gitCalls: [], ghCalls: [] }) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-failed');
  assert.match(j.reason, /^ready-run read failed: workflows unreadable at c{40}/);
});

test('ready-run: a readyRun reason on a non-red verdict is read-failed with reason prefix "ready-run read failed:"; on a red verdict it stays red', () => {
  for (const ready of [() => ({ reason: 'gh absent' }), () => { throw new Error('boom'); }]) {
    const { main, runDir } = fixture({ pr: { number: 7 } });
    const h = makeDeps(main, { gh: greenView, readyRun: ready });
    assert.equal(run(['--run', runDir], h.deps), 0);
    assert.equal(h.json().state, 'read-failed');
    assert.match(h.json().reason, /^ready-run read failed: (gh absent|boom)/);
  }
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { integrationBranch: () => null, readyRun: () => ({ reason: 'gh absent' }) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'red');
});

test('ready-run: a readyRun reason plus a base comparison that concludes inherited-red is read-failed (partial read)', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const f = redWithBase(['test'], ['test'], { readyRun: () => ({ reason: 'x' }) });
  const h = makeDeps(main, f.over);
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'read-failed');
  assert.equal(h.json().reason, 'ready-run read failed: x');
});

test('ready-run: a null readyRun result is read-failed "no result", never "no requirement"', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: greenView, readyRun: () => null });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'read-failed');
  assert.equal(h.json().reason, 'ready-run read failed: no result');
});

test('ready-run: the pending gate line names pending checks first when they sit beside awaitingReadyRun', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [RUNNING] }), readyRun: readyStub({ readySince: READY_AT, workflows: [wfReady], headRuns: [] }) });
  assert.equal(run(['--run', runDir, '--section', '/test'], h.deps), 0);
  const j = h.json();
  assert.deepEqual(j.pending, ['test']);
  assert.deepEqual(j.awaitingReadyRun, [CI_FILE]);
  assert.equal(afterStamp(entriesOf(runDir)[0]), '— PR-check gate: PR #7 checks pending at ccccccc (test) — passed with caveat. Reversibility: high.');
});

test('ready-run: a stale head never calls readyRun', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const calls = [];
  const h = makeDeps(main, { ...STATE_OVERRIDES.stale(), readyRun: readyStub({ reason: 'x' }, calls) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'stale');
  assert.equal(calls.length, 0);
});

test('ready-run: --pr mode passes the PR head sha and the git toplevel as root', () => {
  const { main } = fixture(null);
  const calls = [];
  // cwd differs from the git toplevel, so passing cwd as root would be caught
  const h = prDeps(main, { cwd: () => path.join(main, 'sub'), gh: greenView, readyRun: readyStub({ readySince: null, workflows: [], headRuns: [] }, calls) });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  assert.deepEqual(calls, [{ pr: 7, sha: HEAD, root: main, requirementFirst: true }]);
});

test('ready-run: the pending gate line names "no run since ready: {files}" when only awaitingReadyRun holds it', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: greenView, readyRun: readyStub({ readySince: READY_AT, workflows: [wfReady], headRuns: [] }) });
  assert.equal(run(['--run', runDir, '--section', '/test'], h.deps), 0);
  assert.equal(h.json().logged, true);
  assert.equal(afterStamp(entriesOf(runDir)[0]), `— PR-check gate: PR #7 checks pending at ccccccc (no run since ready: ${CI_FILE}) — passed with caveat. Reversibility: high.`);
});

test('ready-run: a run present as a gh row and as a REST row counts once; no verdict changes (watch item)', () => {
  const ghRow = (over = {}) => ({ name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'failure', url: 'https://github.example/gh-row', ...over });
  const ready = (rows) => readyStub({ readySince: READY_AT, workflows: [wfReady], headRuns: rows });
  const view = (ghRows) => (args) => (args[0] === 'pr' ? JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [PASS] }) : JSON.stringify(ghRows));
  const go = (over) => { const { main, runDir } = fixture({ pr: { number: 7 } }); const h = makeDeps(main, { integrationBranch: () => null, ...over }); run(['--run', runDir], h.deps); return h.json(); };
  // failing in both shapes: one entry, the gh row's url (first seen)
  const red = go({ gh: view([ghRow()]), readyRun: ready([restRun({ conclusion: 'failure', html_url: 'https://github.example/rest-row' })]) });
  assert.equal(red.state, 'red');
  assert.deepEqual(red.failing, [{ name: 'CI', url: 'https://github.example/gh-row' }]);
  // pending in both shapes: named once; the post-ready run exists, so no awaitingReadyRun
  const pend = go({ gh: view([ghRow({ status: 'in_progress', conclusion: '' })]), readyRun: ready([restRun({ status: 'in_progress', conclusion: null })]) });
  assert.equal(pend.state, 'pending');
  assert.deepEqual(pend.pending, ['CI']);
  assert.equal('awaitingReadyRun' in pend, false);
  // green in both shapes
  assert.equal(go({ gh: view([ghRow({ conclusion: 'success' })]), readyRun: ready([restRun()]) }).state, 'green');
});

test('USAGE names awaitingReadyRun? among the envelope keys', () => {
  const { main } = fixture(null);
  const h = makeDeps(main);
  assert.equal(run(['--help'], h.deps), 0);
  assert.match(h.out.join(''), /prints \{[^}]*awaitingReadyRun\?[^}]*\}/);
});

// docs/plugin-structure.md's pr-checks.js row restates USAGE's envelope (`logged?` is described
// separately there) and must name the ready-run read that fills `awaitingReadyRun`.
function docsRowDrift(row, usage) {
  const keys = (s) => {
    const m = /prints \{([^}]*)\}/.exec(s);
    return m ? m[1].replace(' (--run only)', '').split(', ').filter((k) => k !== 'logged?') : null;
  };
  const problems = [];
  if (!row) return ['pr-checks.js row missing'];
  if (JSON.stringify(keys(row)) !== JSON.stringify(keys(usage))) problems.push(`envelope ${JSON.stringify(keys(row))} != USAGE ${JSON.stringify(keys(usage))}`);
  if (!row.includes('the ready-run read (`plugin/bin/lib/pr-checks/ready-run.js`')) problems.push('ready-run read not named');
  return problems;
}

test('docs/plugin-structure.md: the pr-checks.js row carries USAGE\'s envelope and names the ready-run read', () => {
  const { readText } = require('../../helpers/read-skill');
  const docs = readText(path.join(__dirname, '..', '..', '..', 'docs', 'plugin-structure.md'));
  const { main } = fixture(null);
  const h = makeDeps(main);
  assert.equal(run(['--help'], h.deps), 0);
  const usage = h.out.join('');
  const row = docs.split('\n').find((l) => l.startsWith('node plugin/bin/pr-checks.js '));
  assert.deepEqual(docsRowDrift(row, usage), []);
  // Controls: the pre-fix envelope (no awaitingReadyRun?) and a row without the ready-run read each go red alone.
  const noKey = row.replace('held?, awaitingReadyRun?, prEventSettle?, headRefOid', 'held?, headRefOid');
  assert.notEqual(noKey, row);
  assert.equal(docsRowDrift(noKey, usage).length, 1);
  assert.match(docsRowDrift(noKey, usage)[0], /^envelope /);
  const noRead = row.replace('the ready-run read (`plugin/bin/lib/pr-checks/ready-run.js`', 'a read');
  assert.notEqual(noRead, row);
  assert.deepEqual(docsRowDrift(noRead, usage), ['ready-run read not named']);
});

test('the pending gate-line phrase "no run since ready" appears in _shared/pr-check-gate.md (prose twin of gateEntry)', () => {
  const { readText } = require('../../helpers/read-skill');
  const prose = readText(path.join(__dirname, '..', '..', '..', 'plugin', 'skills', '_shared', 'pr-check-gate.md'));
  assert.match(prose, /'no run since ready: \{files\}' when only awaitingReadyRun holds it/);
});

// headRunCount (#5277): the head-runs read's row count rides the envelope whenever that read
// succeeded, so drive.js's CI step can tell "no run on this sha" from "runs unreadable".
const HEAD_RUN = { name: 'test', workflowName: 'test', status: 'completed', conclusion: 'success', url: 'https://ci.example/run', event: 'pull_request' };

test('headRunCount: a successful head-runs read puts its row count and the head sha on the envelope, in both modes', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const runs = JSON.stringify([HEAD_RUN, { ...HEAD_RUN, name: 'lint', workflowName: 'lint' }]);
  const viaRun = makeDeps(main, { gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [PASS] }, runs) });
  assert.equal(run(['--run', runDir], viaRun.deps), 0);
  assert.equal(viaRun.json().state, 'green');
  assert.equal(viaRun.json().headRunCount, 2);
  assert.equal(viaRun.json().headRefOid, HEAD);
  const viaPr = makeDeps(main, { gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [PASS] }) });
  assert.equal(run(['--pr', '7'], viaPr.deps), 0);
  assert.equal(viaPr.json().headRunCount, 0, 'an empty run list is a count of zero, not an absent count');
});

test('headRunCount: absent when the head-runs read failed or never ran', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const failed = makeDeps(main, { gh: (args) => { if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [PASS] }); throw new Error('HTTP 502'); } });
  assert.equal(run(['--run', runDir], failed.deps), 0);
  assert.equal(failed.json().state, 'read-failed');
  assert.equal('headRunCount' in failed.json(), false);
  const stale = makeDeps(main, STATE_OVERRIDES.stale());
  assert.equal(run(['--run', runDir], stale.deps), 0);
  assert.equal(stale.json().state, 'stale');
  assert.equal('headRunCount' in stale.json(), false, 'a stale head skips the runs read');
});

test('headRunCount: a failed ready-run read after a good head-runs read still carries the count', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [PASS] }, JSON.stringify([HEAD_RUN])), readyRun: () => ({ reason: 'gh absent' }) });
  assert.equal(run(['--run', runDir], h.deps), 0);
  assert.equal(h.json().state, 'read-failed');
  assert.equal(h.json().headRunCount, 1);
  assert.equal(h.json().headRefOid, HEAD);
});

// #3468: the PR-event settle window. pr-checks.js passes the clock (deps.now), the PR's createdAt
// and, only when the head sha has no workflow run, the head commit's committer date.
const SETTLE_CREATED = '2026-11-26T10:00:00Z';
const SETTLE_T0 = Date.parse(SETTLE_CREATED);
const PUSH_RUN = { databaseId: 1, name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'success', url: 'u', startedAt: SETTLE_CREATED, event: 'push', createdAt: SETTLE_CREATED };
const COMMIT_CALL = ['api', `repos/{owner}/{repo}/commits/${HEAD}`, '--jq', '.commit.committer.date'];

function settleGh({ view = {}, runs = [PUSH_RUN], commit = SETTLE_CREATED, calls = [] } = {}) {
  return (args) => {
    calls.push(args);
    if (args[0] === 'pr') return JSON.stringify({ headRefOid: HEAD, statusCheckRollup: [PASS], createdAt: SETTLE_CREATED, ...view });
    if (args[0] === 'run') return JSON.stringify(runs);
    if (args[0] === 'api') { if (commit instanceof Error) throw commit; return `${commit}\n`; }
    throw new Error('unexpected gh ' + args.join(' '));
  };
}

test('AC1.1: --pr with a green push-only rollup inside the window prints pending with prEventSettle', () => {
  const { main } = fixture(null);
  const h = prDeps(main, { now: () => SETTLE_T0 + 30000, gh: settleGh() });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'pending');
  assert.deepEqual(j.prEventSettle, { until: new Date(SETTLE_T0 + 60000).toISOString() });
});

test('AC2.1: --pr with a green push-only rollup after the window prints green', () => {
  const { main } = fixture(null);
  const h = prDeps(main, { now: () => SETTLE_T0 + 61000, gh: settleGh() });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  assert.equal(h.json().state, 'green');
  assert.equal('prEventSettle' in h.json(), false);
});

test('the PR read takes the pull\'s created_at and passes it as prCreatedAt', () => {
  const { main } = fixture(null);
  const h = prDeps(main, { now: () => SETTLE_T0 + 61000, gh: settleGh() });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  assert.deepEqual(h.apiCalls[0], PULL_READ);
  assert.equal(h.json().state, 'green');
  // A view with no createdAt and push-only runs fails closed: pending, until null.
  const noCreated = prDeps(main, { now: () => SETTLE_T0 + 3600000, gh: settleGh({ view: { createdAt: undefined } }) });
  assert.equal(run(['--pr', '7'], noCreated.deps), 0);
  assert.equal(noCreated.json().state, 'pending');
  assert.deepEqual(noCreated.json().prEventSettle, { until: null });
});

test('an empty head-run list reads the committer date via gh api commits/{sha}', () => {
  const { main } = fixture(null);
  const calls = [];
  const empty = prDeps(main, { now: () => SETTLE_T0 + 30000, gh: settleGh({ runs: [], calls }) });
  assert.equal(run(['--pr', '7'], empty.deps), 0);
  assert.equal(calls.filter((a) => a[0] === 'api').length, 1);
  assert.deepEqual(calls.find((a) => a[0] === 'api'), COMMIT_CALL);
  assert.equal(empty.json().state, 'pending');
  assert.deepEqual(empty.json().prEventSettle, { until: new Date(SETTLE_T0 + 60000).toISOString() });
  // Only when the runs list is empty: a run on the sha anchors the window, so no commit read.
  const withRun = [];
  const some = prDeps(main, { now: () => SETTLE_T0 + 30000, gh: settleGh({ calls: withRun }) });
  assert.equal(run(['--pr', '7'], some.deps), 0);
  assert.equal(withRun.some((a) => a[0] === 'api'), false);
  // A throwing or empty read fails closed to pending, until null -- never read-failed.
  for (const commit of [new Error('HTTP 502'), '']) {
    const h = prDeps(main, { now: () => SETTLE_T0 + 3600000, gh: settleGh({ runs: [], commit }) });
    assert.equal(run(['--pr', '7'], h.deps), 0);
    assert.equal(h.json().state, 'pending', String(commit));
    assert.deepEqual(h.json().prEventSettle, { until: null }, String(commit));
  }
});

test('without PR CI the committer-date read is skipped', () => {
  const { main } = fixture(null);
  const calls = [];
  const h = prDeps(main, { now: () => SETTLE_T0 + 30000, hasPullRequestCi: () => false, gh: settleGh({ runs: [], calls }) });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  assert.equal(calls.some(isCommitterRead), false);
  assert.equal(h.json().state, 'green');
});

test('a failed runs read skips the committer-date read', () => {
  const { main } = fixture(null);
  const calls = [];
  const gh = settleGh({ runs: [], calls });
  const h = prDeps(main, { now: () => SETTLE_T0 + 30000, gh: (args) => { if (args[0] === 'run') { calls.push(args); throw new Error('HTTP 502'); } return gh(args); } });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  assert.equal(calls.some((a) => a[0] === 'run'), true);
  assert.equal(calls.some(isCommitterRead), false);
  assert.equal('prEventSettle' in h.json(), false);
});

test('--run: the settle pending line names the window', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { now: () => SETTLE_T0 + 30000, gh: settleGh() });
  assert.equal(run(['--run', runDir, '--section', '/test'], h.deps), 0);
  assert.equal(h.json().state, 'pending');
  const text = fs.readFileSync(decisionsOf(runDir), 'utf8');
  assert.ok(text.includes(`no pull_request run yet (settle window until ${new Date(SETTLE_T0 + 60000).toISOString()})`), text);
  const closed = fixture({ pr: { number: 7 } });
  const unknown = makeDeps(closed.main, { now: () => SETTLE_T0 + 30000, gh: settleGh({ view: { createdAt: undefined } }) });
  assert.equal(run(['--run', closed.runDir, '--section', '/test'], unknown.deps), 0);
  assert.ok(fs.readFileSync(decisionsOf(closed.runDir), 'utf8').includes('no pull_request run yet (settle window until unknown)'));
});

test('the settle pending phrase appears in _shared/pr-check-gate.md (prose twin of gateEntry)', () => {
  const { readText } = require('../../helpers/read-skill');
  const prose = readText(path.join(__dirname, '..', '..', '..', 'plugin', 'skills', '_shared', 'pr-check-gate.md'));
  // Take the phrase from gateEntry's own output (until unreadable), so the pin follows the code, not a copy.
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main, { now: () => SETTLE_T0 + 30000, gh: settleGh({ view: { createdAt: undefined } }) });
  assert.equal(run(['--run', runDir, '--section', '/test'], h.deps), 0);
  const line = fs.readFileSync(decisionsOf(runDir), 'utf8');
  const m = /\((no pull_request run yet \(settle window until )unknown\)\)/.exec(line);
  assert.ok(m, line);
  assert.ok(prose.includes(`'${m[1]}{until or unknown})' when only prEventSettle holds it`), 'pr-check-gate.md must name the settle-window caveat gateEntry writes');
});

test('USAGE names prEventSettle? among the envelope keys', () => {
  const { main } = fixture(null);
  const h = makeDeps(main);
  assert.equal(run(['--help'], h.deps), 0);
  assert.match(h.out.join(''), /prints \{[^}]*prEventSettle\?[^}]*\}/);
});

// #6727: a run's own PR read asks for a fresh answer (the agent's cached copy may lag the run's own push);
// a --pr read is a poll of someone else's PR and takes the cache.
function recordingGhCache(h, reads) {
  h.deps.ghCache = {
    get: (apiPath, runCall, opts) => { reads.push({ apiPath, opts }); return runCall(['api', apiPath]); },
  };
}

test('AC7.3: pr-checks --run reads the pull with fresh true and --pr with false', () => {
  const PULL = 'repos/{owner}/{repo}/pulls/7';
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const viaRun = makeDeps(main); const runReads = [];
  recordingGhCache(viaRun, runReads);
  assert.equal(run(['--run', runDir], viaRun.deps), 0);
  assert.deepEqual(runReads.find((r) => r.apiPath === PULL).opts, { fresh: true });
  for (const r of runReads.filter((x) => x.apiPath !== PULL)) assert.equal(r.opts, undefined, `${r.apiPath} passes no fresh`);

  const viaPr = prDeps(main); const prReads = [];
  recordingGhCache(viaPr, prReads);
  assert.equal(run(['--pr', '7'], viaPr.deps), 0);
  assert.deepEqual(prReads.find((r) => r.apiPath === PULL).opts, { fresh: false });
  for (const r of prReads.filter((x) => x.apiPath !== PULL)) assert.equal(r.opts, undefined, `${r.apiPath} passes no fresh`);
});

// The same claim through the real run() wrapper and the default getter: a recording ghCache override
// would stay green if run() stopped forwarding opts. The pull's ask must carry the flag on the wire.
test('AC7.3 (wire): the real run() wrapper sends fresh true on --run and false on --pr to the agent', { skip: (process.platform === 'win32' && !WIN32_SOCKET_REACH) || socketDirReason(), timeout: 30000 }, async (t) => {
  const agent = await startAgent({ dir: agentTempDir(), onAsk: () => 'close' });
  t.after(() => agent.close());
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-prchecks-gc-'));
  created.push(cacheDir);
  // The four git-location variables too: run()'s default getter reads origin through process.env, so an
  // inherited GIT_DIR (a git hook, an exporting shell) would key the read on another repository.
  const GIT_LOCATION = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'];
  const saved = Object.fromEntries(['CT_GH_CACHE_DIR', 'CT_GITHUB_GATE', 'XDG_CONFIG_HOME', ...GIT_LOCATION].map((k) => [k, process.env[k]]));
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  process.env.CT_GH_CACHE_DIR = cacheDir;
  process.env.XDG_CONFIG_HOME = agent.env.XDG_CONFIG_HOME;
  delete process.env.CT_GITHUB_GATE;
  for (const k of GIT_LOCATION) delete process.env[k];
  const pullAsks = () => agent.asks.filter((a) => /\/pulls\/7$/.test(a.url));
  // askSync blocks this process, so the in-process fake agent records the ask only once the event loop
  // turns: poll for it (bounded) rather than sleeping a fixed time.
  const settle = async (n) => { for (let i = 0; i < 100 && pullAsks().length < n; i += 1) await new Promise((r) => setTimeout(r, 20)); };

  const { main, runDir } = fixture({ pr: { number: 7 } });
  // The default getter keys the cache on the checkout's origin; the fake .git has none, so give it one.
  // cleanGitEnv: an inherited GIT_DIR/GIT_WORK_TREE would init and add the remote to another repository.
  fs.rmSync(path.join(main, '.git'), { recursive: true, force: true });
  execFileSync('git', ['init', '-q'], { cwd: main, stdio: 'ignore', env: cleanGitEnv(), windowsHide: true });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/o/r.git'], { cwd: main, stdio: 'ignore', env: cleanGitEnv(), windowsHide: true });
  assert.equal(execFileSync('git', ['-C', main, 'remote', 'get-url', 'origin'], { encoding: 'utf8', env: cleanGitEnv(), windowsHide: true }).trim(),
    'https://github.com/o/r.git', 'the origin landed in the fixture checkout, not in an inherited GIT_DIR');
  assert.equal(run(['--run', runDir], makeDeps(main).deps), 0);
  await settle(1);
  assert.ok(pullAsks().length >= 1, 'the --run pull read asked the agent');
  assert.equal(pullAsks()[0].fresh, true);

  const before = pullAsks().length;
  assert.equal(run(['--pr', '7'], prDeps(main).deps), 0);
  await settle(before + 1);
  assert.ok(pullAsks().length > before, 'the --pr pull read asked the agent');
  assert.equal(pullAsks()[before].fresh, false);
});

test('AC15.1: --pr 5 with a refusing read prints read-refused with the refusal resetAt and text, exit 0', () => {
  const refused = wireFixture().readAnswerRefused;
  const { main } = fixture(null);
  const h = prDeps(main);
  h.deps.ghCache = { get: () => { throw refusal(); } };
  assert.equal(run(['--pr', '5'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-refused');
  assert.equal(j.pr, 5);
  assert.equal(j.reason, refused.text);
  assert.equal(j.resetAt, refused.resetAt);
  assert.equal(j.localHead, null);
  // Any other failure keeps its prefix.
  const other = prDeps(main, { gh: () => { throw new Error('HTTP 502'); } });
  assert.equal(run(['--pr', '5'], other.deps), 0);
  assert.match(other.json().reason, /^PR read failed: .*HTTP 502/);
});

// A refusal that only the head-runs read raises: every other path goes to the fake gh.
function refuseRunsOnly(h) {
  h.deps.ghCache = {
    get: (apiPath, runCall) => { if (/actions\/runs/.test(apiPath)) throw refusal(); return runCall(['api', apiPath]); },
  };
}

test('a refused head-runs read is read-refused on a non-red verdict and stays red on a red one', () => {
  const refused = wireFixture().readAnswerRefused;
  const { main } = fixture(null);
  const green = prDeps(main, STATE_OVERRIDES.green());
  refuseRunsOnly(green);
  assert.equal(run(['--pr', '7'], green.deps), 0);
  assert.equal(green.json().state, 'read-refused');
  assert.equal(green.json().reason, refused.text);
  assert.equal(green.json().resetAt, refused.resetAt);
  assert.equal(green.json().pr, 7);
  const red = prDeps(main, STATE_OVERRIDES.red());
  refuseRunsOnly(red);
  assert.equal(run(['--pr', '7'], red.deps), 0);
  assert.equal(red.json().state, 'red');
  // A runs read that fails for another reason still reads read-failed, never read-refused.
  const other = prDeps(main, STATE_OVERRIDES.green());
  other.deps.ghCache = { get: (apiPath, runCall) => { if (/actions\/runs/.test(apiPath)) throw new Error('HTTP 502'); return runCall(['api', apiPath]); } };
  assert.equal(run(['--pr', '7'], other.deps), 0);
  assert.equal(other.json().state, 'read-failed');
});

// Final review Important 2: a refusal on the ready-run read (its own getter) or on a later rollup page is
// read-refused with the refusal's resetAt, never read-failed.
const READY_YAML = 'name: ci\non:\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]\njobs:\n  test:\n    if: github.event.pull_request.draft == false\n    runs-on: ubuntu-latest\n';
// A real readReadyRun whose REST reads go to a getter: the workflows through the contents API (the head is not
// local), and `refuse` names the read that is refused.
function refusingReady(refuse) {
  const { readReadyRun } = require('../../../plugin/bin/lib/pr-checks/ready-run');
  const ghCache = {
    get: (apiPath) => {
      if (refuse.test(apiPath)) throw refusal();
      if (/\/contents\/\.github\/workflows\?/.test(apiPath)) return JSON.stringify([{ type: 'file', path: CI_FILE }]);
      if (/\/contents\/\.github\/workflows\/ci\.yml\?/.test(apiPath)) return JSON.stringify({ encoding: 'base64', content: Buffer.from(READY_YAML).toString('base64') });
      throw new Error('unexpected ' + apiPath);
    },
  };
  const rdeps = {
    ghAvailable: () => true,
    repoTarget: () => ({ host: 'github.com', owner: 'o', repo: 'r' }),
    gh: (args) => {
      if (args[0] === 'api' && args[1] === 'graphql') return JSON.stringify({ data: { repository: { pullRequest: { timelineItems: { nodes: [{ createdAt: READY_AT }] } } } } });
      throw new Error('unexpected gh ' + args.join(' '));
    },
    git: () => { const e = new Error('fatal: not a tree object'); e.status = 128; throw e; },
    ghCache,
  };
  return (a) => readReadyRun(rdeps, a);
}

test('a refused ready-run read (contents or runs) is read-refused with resetAt on a non-red verdict, and stays red on a red one', () => {
  const refused = wireFixture().readAnswerRefused;
  for (const refuse of [/\/actions\/runs\?/, /\/contents\//]) {
    const { main } = fixture(null);
    const h = prDeps(main, { gh: greenView, readyRun: refusingReady(refuse) });
    assert.equal(run(['--pr', '7'], h.deps), 0);
    const j = h.json();
    assert.equal(j.state, 'read-refused', String(refuse));
    assert.equal(j.reason, refused.text, String(refuse));
    assert.equal(j.resetAt, refused.resetAt, String(refuse));
    assert.equal(j.pr, 7);
  }
  const { main } = fixture(null);
  const red = prDeps(main, { ...STATE_OVERRIDES.red(), integrationBranch: () => null, readyRun: refusingReady(/\/actions\/runs\?/) });
  assert.equal(run(['--pr', '7'], red.deps), 0);
  assert.equal(red.json().state, 'red');
});

test('a refused later check-runs page is read-refused with resetAt, never read-failed', () => {
  const refused = wireFixture().readAnswerRefused;
  const { main } = fixture(null);
  const h = prDeps(main, STATE_OVERRIDES.green());
  const firstPage = JSON.stringify({ total_count: 101, check_runs: Array.from({ length: 100 }, (_, i) => ({ name: `job ${i}`, status: 'completed', conclusion: 'success', details_url: 'https://ci.example/x' })) });
  h.deps.ghCache = {
    get: (apiPath, runCall) => {
      if (/\/check-runs\?per_page=100&page=2$/.test(apiPath)) throw refusal();
      if (/\/check-runs\?per_page=100$/.test(apiPath)) return firstPage;
      return runCall(['api', apiPath]);
    },
  };
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-refused');
  assert.equal(j.reason, refused.text);
  assert.equal(j.resetAt, refused.resetAt);
});

test('a red verdict with one failing check while another still runs counts that one as running', () => {
  const { main } = fixture(null);
  const FAIL = { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://ci.example/lint' };
  const h = prDeps(main, { gh: viewGh({ headRefOid: HEAD, statusCheckRollup: [FAIL, RUNNING] }), integrationBranch: () => null });
  assert.equal(run(['--pr', '7'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'red');
  assert.deepEqual(j.failing.map((f) => f.name), ['lint']);
  assert.deepEqual(j.checkCounts, { total: 2, finished: 1, running: 1 });
});

// The default getter run() builds (no ghCache injected) must reach getDetailedSync, or every answer would read
// as GitHub. A fake agent in a child process answers every ask from the hub for the head commit.
test('with no ghCache injected, hub answers for the pull, check-runs and workflow runs make source from hub', { skip: (process.platform === 'win32' && !WIN32_SOCKET_REACH) || socketDirReason(), timeout: 30000 }, async (t) => {
  const { startAgentProcess } = require('../../helpers/agent-socket');
  const checkedAt = '2026-11-26T11:59:50Z';
  // One body every read can parse: a pull (state, head), an empty check-runs and statuses page, no workflow runs.
  const body = JSON.stringify({ state: 'open', head: { sha: HEAD }, base: { ref: 'main' }, created_at: OLD_ISO, total_count: 0, check_runs: [], statuses: [], workflow_runs: [] });
  const agent = await startAgentProcess({ dir: agentTempDir(), verdict: { answer: { ...wireFixture().readAnswerHub, body, commit: HEAD, checkedAt } } });
  t.after(() => agent.close());
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-prchecks-hub-'));
  created.push(cacheDir);
  const GIT_LOCATION = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'];
  const saved = Object.fromEntries(['CT_GH_CACHE_DIR', 'CT_GITHUB_GATE', 'XDG_CONFIG_HOME', ...GIT_LOCATION].map((k) => [k, process.env[k]]));
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  process.env.CT_GH_CACHE_DIR = cacheDir;
  process.env.XDG_CONFIG_HOME = agent.env.XDG_CONFIG_HOME;
  delete process.env.CT_GITHUB_GATE;
  for (const k of GIT_LOCATION) delete process.env[k];
  const { main } = fixture(null);
  fs.rmSync(path.join(main, '.git'), { recursive: true, force: true });
  execFileSync('git', ['init', '-q'], { cwd: main, stdio: 'ignore', env: cleanGitEnv(), windowsHide: true });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/o/r.git'], { cwd: main, stdio: 'ignore', env: cleanGitEnv(), windowsHide: true });
  const h = prDeps(main, { gh: (args) => { throw new Error('unexpected gh ' + args.join(' ')); } });
  assert.equal(h.deps.ghCache, undefined, 'no getter injected');
  assert.equal(run(['--pr', '7'], h.deps), 0);
  assert.deepEqual(h.json().source, { from: 'hub', commit: HEAD, checkedAt });
});

test('--pr 7 --fresh reads the pull with fresh true and no other read carries fresh', () => {
  const PULL = 'repos/{owner}/{repo}/pulls/7';
  const { main } = fixture(null);
  const h = prDeps(main); const reads = [];
  recordingGhCache(h, reads);
  assert.equal(run(['--pr', '7', '--fresh'], h.deps), 0);
  assert.deepEqual(reads.find((r) => r.apiPath === PULL).opts, { fresh: true });
  for (const r of reads.filter((x) => x.apiPath !== PULL)) assert.equal(r.opts, undefined, `${r.apiPath} passes no fresh`);
});

test('--fresh with --run is exit 2 naming "--fresh is valid only with --pr"', () => {
  const { main, runDir } = fixture({ pr: { number: 7 } });
  const h = makeDeps(main);
  assert.equal(run(['--run', runDir, '--fresh'], h.deps), 2);
  assert.match(h.err.join(''), /--fresh is valid only with --pr/);
  assert.equal(h.out.join(''), '');
});

test('USAGE names --fresh, resetAt? and read-refused', () => {
  const { main } = fixture(null);
  const h = makeDeps(main);
  assert.equal(run(['--help'], h.deps), 0);
  const usage = h.out.join('');
  assert.match(usage, /--pr <n> \[--fresh\]/);
  assert.match(usage, /prints \{[^}]*reason\?, resetAt\?[^}]*\}/);
  assert.match(usage, /state: [^\n]*read-failed \| read-refused \| no-pr/);
  assert.match(usage, /SKIP on [^\n]*read-refused/);
});
