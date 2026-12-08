'use strict';
const test = require('node:test');
const { before, after } = test;
const assert = require('node:assert/strict');
const { scratchDir } = require('../../helpers/tmp-dir');
const { isolateGhCache } = require('../../helpers/gh-cache');
const { conditionalGetter, REFUSED_CODE } = require('../../../plugin/bin/lib/gh-cache/conditional-get');
const { READ_KINDS, splitRepo, parseObject, mapPull, readPullRest, readRollupRest, readHeadRunsRest } = require('../../../plugin/bin/lib/gh-cache/pr-state');
const { mapIssue, readIssueRest } = require('../../../plugin/bin/lib/gh-cache/issue-state');
const { HEAD_RUN_FIELDS, classifyRollup } = require('../../../plugin/bin/lib/pr-checks/classify');

// No reader here may reach the machine cache, whoever launches the file.
let restoreGhCache = null;
before(() => { isolateGhCache({ after: (f) => { restoreGhCache = f; } }); });
after(() => { if (restoreGhCache) restoreGhCache(); });

// Live captures (#6658 Task 5 probe): one PR whose CI had finished, one with a run in progress. Each holds
// the gh answers (gh pr view --json …statusCheckRollup, gh run list --commit --json …) and the REST answers
// for the same head, taken a few seconds apart.
const FIXTURES = {
  finished: require('../../fixtures/gh-cache/pr-state-finished.json'),
  'in progress': require('../../fixtures/gh-cache/pr-state-in-progress.json'),
};

const PULL_FIELDS = ['state', 'mergeStateStatus', 'mergeable', 'headRefOid', 'baseRefName', 'createdAt', 'isDraft'];
// Every CheckRun field gh returns except workflowName, which needs a workflow-run read the rollup readers do not make (pinned below).
const CHECK_RUN_FIELDS = ['__typename', 'name', 'status', 'conclusion', 'detailsUrl', 'startedAt', 'completedAt'];
const RUN_FIELDS = HEAD_RUN_FIELDS.split(',');

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const byKey = (rows, key) => [...rows].sort((a, b) => String(key(a)).localeCompare(String(key(b))));

// The fixture's REST bodies, served by path the way `gh api <path>` prints them.
function restRunner(f, calls = []) {
  const bodies = {
    [`repos/{owner}/{repo}/pulls/${f.pr}`]: f.rest.pull,
    [`repos/{owner}/{repo}/commits/${f.head}/check-runs?per_page=100`]: f.rest.checkRuns,
    [`repos/{owner}/{repo}/commits/${f.head}/status?per_page=100`]: f.rest.status,
    [`repos/{owner}/{repo}/actions/runs?head_sha=${f.head}&per_page=100`]: f.rest.runs,
  };
  return (args) => {
    calls.push(args);
    if (args.length === 2 && args[0] === 'api' && bodies[args[1]]) return `${JSON.stringify(bodies[args[1]])}\n`;
    throw new Error('unexpected ' + args.join(' '));
  };
}
const plainGetter = () => conditionalGetter({ repo: 'o/r', env: {}, dir: null });

for (const [label, f] of Object.entries(FIXTURES)) {
  test(`${label}: readPullRest reproduces gh pr view's pull fields`, () => {
    const calls = [];
    const pull = readPullRest({ getter: plainGetter(), run: restRunner(f, calls), pr: f.pr });
    assert.deepEqual(pull, pick(f.gh.prView, PULL_FIELDS));
    assert.deepEqual(calls, [['api', `repos/{owner}/{repo}/pulls/${f.pr}`]]);
  });

  test(`${label}: readRollupRest reproduces the statusCheckRollup entries (as a multiset by name)`, () => {
    const calls = [];
    const rollup = readRollupRest({ getter: plainGetter(), run: restRunner(f, calls), sha: f.head });
    const want = byKey(f.gh.prView.statusCheckRollup.map((e) => pick(e, CHECK_RUN_FIELDS)), (e) => e.name);
    assert.deepEqual(byKey(rollup.map((e) => pick(e, CHECK_RUN_FIELDS)), (e) => e.name), want);
    assert.equal(rollup.length, f.gh.prView.statusCheckRollup.length);
    assert.deepEqual(calls.map((a) => a[1]), [`repos/{owner}/{repo}/commits/${f.head}/check-runs?per_page=100`, `repos/{owner}/{repo}/commits/${f.head}/status?per_page=100`]);
  });

  // The pinned difference: gh's CheckRun.workflowName comes from GraphQL's checkSuite.workflowRun.workflow.name,
  // and a check-runs answer carries only check_suite.id. No classify.js rule reads a rollup entry's workflowName.
  test(`${label}: a REST rollup entry carries no workflowName, where gh's does`, () => {
    const rollup = readRollupRest({ getter: plainGetter(), run: restRunner(f), sha: f.head });
    assert.ok(f.gh.prView.statusCheckRollup.every((e) => typeof e.workflowName === 'string' && e.workflowName));
    assert.ok(rollup.every((e) => !('workflowName' in e)));
  });

  test(`${label}: readHeadRunsRest reproduces gh run list's HEAD_RUN_FIELDS rows (as a multiset by databaseId)`, () => {
    const calls = [];
    const rows = readHeadRunsRest({ getter: plainGetter(), run: restRunner(f, calls), sha: f.head });
    assert.deepEqual(byKey(rows, (r) => r.databaseId), byKey(f.gh.runList.map((r) => pick(r, RUN_FIELDS)), (r) => r.databaseId));
    assert.ok(rows.every((r) => JSON.stringify(Object.keys(r).sort()) === JSON.stringify([...RUN_FIELDS].sort())), 'exactly the gh row fields: no REST-only key such as path');
    assert.deepEqual(calls, [['api', `repos/{owner}/{repo}/actions/runs?head_sha=${f.head}&per_page=100`]]);
  });

  test(`${label}: classifyRollup reaches the same verdict on the REST-derived input as on the gh answers`, () => {
    const getter = plainGetter();
    const run = restRunner(f);
    const pull = readPullRest({ getter, run, pr: f.pr });
    const common = { localHead: f.head, hasPrCi: true, now: Date.parse(f.capturedAt) };
    const viaGh = classifyRollup({ ...common, rollup: f.gh.prView.statusCheckRollup, headRefOid: f.gh.prView.headRefOid, headRuns: f.gh.runList, prCreatedAt: f.gh.prView.createdAt });
    const viaRest = classifyRollup({ ...common, rollup: readRollupRest({ getter, run, sha: pull.headRefOid }), headRefOid: pull.headRefOid, headRuns: readHeadRunsRest({ getter, run, sha: pull.headRefOid }), prCreatedAt: pull.createdAt });
    assert.deepEqual({ ...viaRest, pending: [...viaRest.pending].sort() }, { ...viaGh, pending: [...viaGh.pending].sort() });
  });
}

test('the captured pair covers a finished and an in-progress head', () => {
  const verdict = (f) => classifyRollup({ rollup: f.gh.prView.statusCheckRollup, headRefOid: f.head, localHead: f.head, hasPrCi: true, headRuns: f.gh.runList, now: Date.parse(f.capturedAt), prCreatedAt: f.gh.prView.createdAt }).state;
  assert.equal(verdict(FIXTURES.finished), 'green');
  assert.equal(verdict(FIXTURES['in progress']), 'pending');
});

test('readPullRest maps the REST vocabularies onto gh\'s', () => {
  const read = (pull) => readPullRest({ getter: plainGetter(), run: () => JSON.stringify(pull), pr: 7 });
  const base = { state: 'open', merged: false, mergeable: true, mergeable_state: 'clean', draft: false, head: { sha: 'a'.repeat(40) }, base: { ref: 'main' }, created_at: '2026-12-05T10:00:00Z' };
  assert.deepEqual(read(base), { state: 'OPEN', mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', headRefOid: 'a'.repeat(40), baseRefName: 'main', createdAt: '2026-12-05T10:00:00Z', isDraft: false });
  assert.equal(read({ ...base, state: 'closed', merged: true }).state, 'MERGED');
  assert.equal(read({ ...base, state: 'closed', merged: false }).state, 'CLOSED');
  assert.equal(read({ ...base, mergeable: false }).mergeable, 'CONFLICTING');
  assert.equal(read({ ...base, mergeable: null }).mergeable, 'UNKNOWN');
  assert.equal(read({ ...base, mergeable_state: null }).mergeStateStatus, 'UNKNOWN');
  assert.equal(read({ ...base, mergeable_state: 'behind' }).mergeStateStatus, 'BEHIND');
  assert.equal(read({ ...base, draft: true }).isDraft, true);
});

// No StatusContext exists on the probed repository's PRs, so this side is pinned against the REST field
// names of `commits/{sha}/status` and the entry shape classify.js normalizes ({context, state, targetUrl, startedAt}).
test('a commit status becomes a StatusContext entry classify.js normalizes', () => {
  const sha = 'b'.repeat(40);
  const run = (args) => {
    if (args[1].includes('/check-runs?')) return JSON.stringify({ total_count: 0, check_runs: [] });
    return JSON.stringify({ state: 'failure', total_count: 2, statuses: [
      { context: 'ci/ext', state: 'failure', target_url: 'https://ci.example/1', created_at: '2026-12-05T10:00:00Z' },
      { context: 'ci/wait', state: 'pending', target_url: null, created_at: '2026-12-05T10:01:00Z' },
    ] });
  };
  const rollup = readRollupRest({ getter: plainGetter(), run, sha });
  assert.deepEqual(rollup, [
    { __typename: 'StatusContext', context: 'ci/ext', state: 'FAILURE', targetUrl: 'https://ci.example/1', startedAt: '2026-12-05T10:00:00Z' },
    { __typename: 'StatusContext', context: 'ci/wait', state: 'PENDING', targetUrl: '', startedAt: '2026-12-05T10:01:00Z' },
  ]);
  const v = classifyRollup({ rollup, headRefOid: sha, localHead: sha, hasPrCi: true });
  assert.equal(v.state, 'red');
  assert.deepEqual(v.failing, [{ name: 'ci/ext', url: 'https://ci.example/1' }]);
});

test('a truncated check-runs or status page returns null, never a partial rollup', () => {
  const f = FIXTURES.finished;
  for (const [label, bend] of [
    ['check-runs', (p, body) => (p.includes('/check-runs?') ? { ...body, total_count: body.check_runs.length + 1 } : body)],
    ['status', (p, body) => (p.includes('/status?') ? { ...body, total_count: body.statuses.length + 1 } : body)],
  ]) {
    const inner = restRunner(f);
    const run = (args) => JSON.stringify(bend(args[1], JSON.parse(inner(args))));
    assert.equal(readRollupRest({ getter: plainGetter(), run, sha: f.head }), null, label);
  }
});

// Paging (#6658 review): a head with more than 100 check runs or statuses reads every page, each through
// the getter as its own path; any later page failing or coming back short, or more than 10 pages, is null.
function pagedRollupRunner({ checkRuns = 0, statuses = 0, bend = (page, kind, body) => body } = {}) {
  const sha = 'd'.repeat(40);
  const calls = [];
  const page = (kind, total, n) => {
    const start = (n - 1) * 100;
    const items = Array.from({ length: Math.max(0, Math.min(100, total - start)) }, (_, i) => (kind === 'check-runs'
      ? { name: `job ${start + i}`, status: 'completed', conclusion: 'success', details_url: `https://ci.example/${start + i}`, started_at: '2026-12-05T10:00:00Z', completed_at: '2026-12-05T10:01:00Z' }
      : { context: `ctx ${start + i}`, state: 'success', target_url: null, created_at: '2026-12-05T10:00:00Z' }));
    return kind === 'check-runs' ? { total_count: total, check_runs: items } : { state: 'success', total_count: total, statuses: items };
  };
  const run = (args) => {
    calls.push(args);
    const m = /^repos\/\{owner\}\/\{repo\}\/commits\/d{40}\/(check-runs|status)\?per_page=100(?:&page=(\d+))?$/.exec(args[1]);
    if (args.length !== 2 || !m) throw new Error('unexpected ' + args.join(' '));
    const n = m[2] ? Number(m[2]) : 1;
    return JSON.stringify(bend(n, m[1], page(m[1], m[1] === 'check-runs' ? checkRuns : statuses, n)));
  };
  return { sha, run, calls };
}

test('a two-page check-runs answer yields the full rollup, each page read through the getter as its own path', () => {
  const p = pagedRollupRunner({ checkRuns: 150, statuses: 2 });
  const tags = [];
  const tagging = { get: (apiPath, run, opts) => { tags.push(opts && opts.read); return run(['api', apiPath]); } };
  const rollup = readRollupRest({ getter: tagging, run: p.run, sha: p.sha });
  assert.equal(rollup.length, 152);
  // #6729: page 2 carries page 1's tag, so a recorded page 2 counts as a check-runs read.
  assert.deepEqual(tags, [{ kind: READ_KINDS.CHECK_RUNS, sha: p.sha }, { kind: READ_KINDS.CHECK_RUNS, sha: p.sha }, { kind: READ_KINDS.STATUSES, sha: p.sha }]);
  assert.deepEqual(rollup.filter((e) => e.__typename === 'CheckRun').map((e) => e.name), Array.from({ length: 150 }, (_, i) => `job ${i}`));
  assert.deepEqual(p.calls.map((a) => a[1].replace(/^.*\/commits\/d{40}\//, '')), ['check-runs?per_page=100', 'check-runs?per_page=100&page=2', 'status?per_page=100']);
});

test('a two-page status answer yields every commit status', () => {
  const p = pagedRollupRunner({ checkRuns: 1, statuses: 130 });
  const rollup = readRollupRest({ getter: plainGetter(), run: p.run, sha: p.sha });
  assert.equal(rollup.filter((e) => e.__typename === 'StatusContext').length, 130);
});

test('a later page that comes back short, fails or is malformed returns null, never a partial rollup', () => {
  // Reading stops at the bad page: the page paths requested end at page=2, with no page=3 (a null after
  // reading on to MAX_PAGES would look the same from the return value alone).
  const CR = 'check-runs?per_page=100';
  const ST = 'status?per_page=100';
  const cases = {
    'short second page': [(n, kind, body) => (n === 2 && kind === 'check-runs' ? { ...body, check_runs: body.check_runs.slice(0, 10) } : body), [CR, `${CR}&page=2`]],
    'empty second page': [(n, kind, body) => (n === 2 && kind === 'check-runs' ? { ...body, check_runs: [] } : body), [CR, `${CR}&page=2`]],
    'failing second page': [(n, kind, body) => { if (n === 2 && kind === 'check-runs') throw new Error('HTTP 502'); return body; }, [CR, `${CR}&page=2`]],
    'malformed second page': [(n, kind, body) => (n === 2 && kind === 'check-runs' ? { message: 'oops' } : body), [CR, `${CR}&page=2`]],
    'short second status page': [(n, kind, body) => (n === 2 && kind === 'status' ? { ...body, statuses: body.statuses.slice(0, 5) } : body), [CR, `${CR}&page=2`, `${CR}&page=3`, ST, `${ST}&page=2`]],
  };
  for (const [label, [bend, paths]] of Object.entries(cases)) {
    // 250 entries: three full-or-partial pages exist, so a reader that did not stop would ask for page=3.
    const p = pagedRollupRunner({ checkRuns: 250, statuses: 250, bend });
    assert.equal(readRollupRest({ getter: plainGetter(), run: p.run, sha: p.sha }), null, label);
    assert.deepEqual(p.calls.map((a) => a[1].replace(/^.*\/commits\/d{40}\//, '')), paths, label);
  }
});

test('a refused later page rethrows the refusal (REFUSED_CODE), never a null that reads as a failed read', () => {
  const refusal = Object.assign(new Error('budget low'), { code: REFUSED_CODE, resetAt: '2026-12-07T03:00:00Z' });
  const p = pagedRollupRunner({ checkRuns: 150, statuses: 2, bend: (n, kind, body) => { if (n === 2 && kind === 'check-runs') throw refusal; return body; } });
  assert.throws(() => readRollupRest({ getter: plainGetter(), run: p.run, sha: p.sha }), (e) => e === refusal);
});

test('more than 10 pages (1,000 entries) returns null after reading 10 pages', () => {
  const p = pagedRollupRunner({ checkRuns: 1001 });
  assert.equal(readRollupRest({ getter: plainGetter(), run: p.run, sha: p.sha }), null);
  assert.equal(p.calls.filter((a) => a[1].includes('/check-runs?')).length, 10);
  const exact = pagedRollupRunner({ checkRuns: 1000 });
  assert.equal(readRollupRest({ getter: plainGetter(), run: exact.run, sha: exact.sha }).length, 1000);
});

test('a malformed answer throws; a non-sha never reaches gh', () => {
  const sha = 'c'.repeat(40);
  const getter = plainGetter();
  assert.throws(() => readRollupRest({ getter, run: () => JSON.stringify({ total_count: 1, check_runs: {} }), sha }), /check_runs/);
  assert.throws(() => readHeadRunsRest({ getter, run: () => JSON.stringify({ message: 'nope' }), sha }), /workflow_runs/);
  assert.throws(() => readPullRest({ getter, run: () => 'not json', pr: 7 }));
  assert.throws(() => readPullRest({ getter, run: () => 'null', pr: 7 }), /not a JSON object/);
  const never = (args) => { throw new Error('unexpected ' + args.join(' ')); };
  for (const bad of ['abc1234', 'c'.repeat(39), `${'c'.repeat(40)}&per_page=1`, null]) {
    assert.throws(() => readRollupRest({ getter, run: never, sha: bad }), /40-hex/, String(bad));
    assert.throws(() => readHeadRunsRest({ getter, run: never, sha: bad }), /40-hex/, String(bad));
  }
  for (const bad of [0, -1, 1.5, '7', '7/files', null]) {
    assert.throws(() => readPullRest({ getter, run: never, pr: bad }), /positive integer/, String(bad));
  }
});

// With a temp cache, the second read of an unchanged answer sends the stored ETag and the 304 is served
// from the cache: same pull fields, same rollup, same rows.
test('with the cache on, a second read sends If-None-Match on every REST read and a 304 returns the same result', () => {
  for (const f of Object.values(FIXTURES)) {
    const getter = conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-ghc-prstate-'), agent: false });
    const plain = restRunner(f);
    const calls = [];
    const run = (args) => {
      calls.push(args);
      if (args[0] !== 'api' || args[1] !== '-i') throw new Error('unexpected ' + args.join(' '));
      const apiPath = args[args.length - 1];
      if (args[2] === '-H') {
        throw Object.assign(new Error('exit 1'), { stdout: `HTTP/2.0 304 Not Modified\r\nEtag: "${apiPath}"\r\n\r\n`, stderr: 'gh: HTTP 304\n' });
      }
      return `HTTP/2.0 200 OK\r\nEtag: W/"${apiPath}"\r\nContent-Type: application/json\r\n\r\n${plain(['api', apiPath])}`;
    };
    const readAll = () => {
      const pull = readPullRest({ getter, run, pr: f.pr });
      return { pull, rollup: readRollupRest({ getter, run, sha: pull.headRefOid }), rows: readHeadRunsRest({ getter, run, sha: pull.headRefOid }) };
    };
    const first = readAll();
    assert.equal(calls.length, 4);
    assert.ok(calls.every((a) => !a.includes('-H')), 'the first read has no ETag to send');
    const second = readAll();
    assert.deepEqual(second, first);
    assert.equal(calls.length, 8);
    for (const a of calls.slice(4)) assert.deepEqual(a.slice(2, 4), ['-H', `If-None-Match: W/"${a[4]}"`]);
  }
});

// ---- an explicit repo (#6658): the driver's cwd is not the record's repository ----

test('splitRepo parses owner/name and HOST/owner/name and rejects anything else', () => {
  assert.deepEqual(splitRepo('o/r'), { host: null, owner: 'o', name: 'r' });
  assert.deepEqual(splitRepo('ghe.example.com:8443/o/r.x'), { host: 'ghe.example.com:8443', owner: 'o', name: 'r.x' });
  for (const bad of ['', 'o', 'a/b/c/d', 'o/r r', 'o/r;x', 'h@st/o/r', 'h:x/o/r', '/o/r', 'o//r', '../x', 'o/..', './r', 'h/./r', null, 7, undefined]) {
    assert.throws(() => splitRepo(bad), /not an owner\/name/, String(bad));
  }
});

for (const [label, repo] of [['owner/name', 'o/r'], ['HOST/owner/name', 'ghe.example.com/o/r']]) {
  test(`an explicit ${label} names the repository literally in every path, and never the host`, () => {
    const f = FIXTURES.finished;
    const paths = [];
    const run = (args) => { paths.push(args[1]); return '{"workflow_runs":[],"check_runs":[],"statuses":[],"total_count":0}'; };
    const getter = plainGetter();
    try { readPullRest({ getter, run, pr: f.pr, repo }); } catch { /* the stub body is not a pull; the path is what is asserted */ }
    readRollupRest({ getter, run, sha: f.head, repo });
    readHeadRunsRest({ getter, run, sha: f.head, repo });
    assert.deepEqual(paths, [
      `repos/o/r/pulls/${f.pr}`,
      `repos/o/r/commits/${f.head}/check-runs?per_page=100`,
      `repos/o/r/commits/${f.head}/status?per_page=100`,
      `repos/o/r/actions/runs?head_sha=${f.head}&per_page=100`,
    ]);
  });
}

test('a rejected repo string throws before any call', () => {
  const f = FIXTURES.finished;
  const run = () => { throw new Error('must not be called'); };
  for (const repo of ['o/r;x', 'a/b/c/d', 'o']) {
    assert.throws(() => readPullRest({ getter: plainGetter(), run, pr: f.pr, repo }), /not an owner\/name/);
    assert.throws(() => readRollupRest({ getter: plainGetter(), run, sha: f.head, repo }), /not an owner\/name/);
    assert.throws(() => readHeadRunsRest({ getter: plainGetter(), run, sha: f.head, repo }), /not an owner\/name/);
  }
});

// A caller that already holds an answer body (gh-read.js, after the agent's getDetailed) maps it without a fetch.
test('parseObject, mapPull and mapIssue map a held body exactly as the readers do', () => {
  const pull = { state: 'open', merged: false, mergeable: true, mergeable_state: 'clean', draft: false, head: { sha: 'a'.repeat(40) }, base: { ref: 'main' }, created_at: '2026-12-05T10:00:00Z' };
  const body = JSON.stringify(pull);
  assert.deepEqual(mapPull(parseObject(body, 'repos/o/n/pulls/7'), 7), readPullRest({ getter: plainGetter(), run: () => body, pr: 7 }));
  const issueBody = JSON.stringify(require('../../fixtures/gh-cache/issue-6727-rest.json'));
  const gh = require('../../fixtures/gh-cache/issue-6727-gh.json');
  assert.deepEqual(mapIssue(parseObject(issueBody, 'repos/o/n/issues/6727'), 6727), pick(gh, Object.keys(gh)));
  assert.deepEqual(mapIssue(parseObject(issueBody, 'x'), 6727), readIssueRest({ getter: plainGetter(), run: () => issueBody, issue: 6727 }));
  for (const bad of ['null', '[]', '7', '"s"']) assert.throws(() => parseObject(bad, 'repos/o/n/pulls/7'), /^Error: gh api repos\/o\/n\/pulls\/7: not a JSON object$/, bad);
  assert.throws(() => parseObject('not json', 'p'), SyntaxError);
  assert.throws(() => mapPull({ head: {} }, 7), /^Error: pulls\/7: no state$/);
  assert.throws(() => mapIssue({ title: 't' }, 9), /^Error: issues\/9: no state$/);
});

test('a pull answer with no state string throws, never reads as a state', () => {
  const f = FIXTURES.finished;
  for (const body of [{ head: { sha: f.head } }, { state: null, head: { sha: f.head } }, { state: 3 }]) {
    assert.throws(() => readPullRest({ getter: plainGetter(), run: () => JSON.stringify(body), pr: f.pr }), /no state/);
  }
});

// #6727: `fresh` rides on the pull read only. #6729: every read carries its `read` tag (kind, and pr or sha).
test('readPullRest forwards fresh (false by default) to the getter, and every reader tags its read with its kind', () => {
  const f = FIXTURES.finished;
  const seen = [];
  const getter = { get: (apiPath, run, ...rest) => { seen.push({ apiPath, rest }); return run(['api', apiPath]); } };
  const run = restRunner(f);
  readPullRest({ getter, run, pr: f.pr });
  readPullRest({ getter, run, pr: f.pr, fresh: true });
  readRollupRest({ getter, run, sha: f.head });
  readHeadRunsRest({ getter, run, sha: f.head });
  const pull = { kind: READ_KINDS.PULL, pr: f.pr };
  assert.deepEqual(seen.slice(0, 2).map((s) => s.rest), [[{ fresh: false, read: pull }], [{ fresh: true, read: pull }]]);
  const byKind = (kind) => seen.slice(2).filter((s) => s.rest[0] && s.rest[0].read.kind === kind);
  for (const kind of [READ_KINDS.CHECK_RUNS, READ_KINDS.STATUSES, READ_KINDS.WORKFLOW_RUNS]) {
    assert.ok(byKind(kind).length >= 1, kind);
    assert.ok(byKind(kind).every((s) => s.rest.length === 1 && s.rest[0].read.sha === f.head && !('fresh' in s.rest[0])), kind);
  }
  assert.equal(byKind(READ_KINDS.CHECK_RUNS).length + byKind(READ_KINDS.STATUSES).length + byKind(READ_KINDS.WORKFLOW_RUNS).length, seen.length - 2, 'no untagged read');
});
