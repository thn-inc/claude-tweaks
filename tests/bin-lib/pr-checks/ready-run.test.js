'use strict';
// #5153 — the ready-run reader (plugin/bin/lib/pr-checks/ready-run.js) and its
// status-as-data CLI (plugin/bin/ready-run.js). Fake `gh` and `git` runners
// branch on argv shape and throw `unexpected …` on anything else; argv is
// recorded inside the runner and asserted after the call returns.
const test = require('node:test');
const { before, after } = test;
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { gitRepo, fixtureGit } = require('../../helpers/git-fixtures');
const { readPullRequestWorkflow } = require('../../../plugin/bin/lib/merge-verification');
const {
  STATES, READY_EVENT_QUERY, defaultDeps, readReadyRun, readyRunState, resolveReadyRun,
} = require('../../../plugin/bin/lib/pr-checks/ready-run');
const { run, parseArgs, USAGE } = require('../../../plugin/bin/ready-run');
const { isolateGhCache, wireFixture } = require('../../helpers/gh-cache');
const { scratchDir } = require('../../helpers/tmp-dir');
const { conditionalGetter } = require('../../../plugin/bin/lib/gh-cache/conditional-get');
const { readEntry } = require('../../../plugin/bin/lib/gh-cache/store');

// The default getter must never read the machine cache, whoever launches the file.
let restoreGhCache = null;
before(() => { isolateGhCache({ after: (f) => { restoreGhCache = f; } }); });
after(() => { if (restoreGhCache) restoreGhCache(); });

const SHA = 'a'.repeat(40);
const PR = 7;
const READY = '2026-11-11T00:45:28Z';
const BEFORE = '2026-11-11T00:29:06Z';
const AFTER = '2026-11-11T00:50:00Z';
const TARGET = { owner: 'o', repo: 'r', slug: 'o/r', host: 'github.com', ghRepo: 'o/r' };
const CI = '.github/workflows/ci.yml';

// A draft-skip job under the default activity types (no ready_for_review).
const DRAFT_SKIP_DEFAULT = 'name: ci\non:\n  pull_request:\njobs:\n  test:\n    if: github.event.pull_request.draft == false\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n';
// The same skip, but the workflow fires on ready_for_review.
const DRAFT_SKIP_READY = 'name: ci\non:\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]\njobs:\n  test:\n    if: github.event.pull_request.draft == false\n    runs-on: ubuntu-latest\n';
// A bare pull_request workflow with no draft reference: no ready-run requirement.
const BARE_PR = 'name: test\non:\n  pull_request:\njobs:\n  t:\n    runs-on: ubuntu-latest\n';
// An `on:` the reader cannot read: prTrigger true, unparsed true.
const UNPARSED = 'name: weird\nx: &anchor [push, pull_request]\non: *anchor\njobs: {}\n';

const wf = (file, text) => ({ file, ...readPullRequestWorkflow(text) });

function restRun(p, { event = 'pull_request', created = AFTER, status = 'completed', conclusion = 'success', id = 1, name = 'ci' } = {}) {
  return { id, name, path: p, event, status, conclusion, created_at: created, html_url: `https://github.com/o/r/actions/runs/${id}` };
}

// Serves ls-tree / cat-file from an in-memory map through parseLsTreeZ's input
// shape (`<mode> <type> <sha>\t<path>\0`). A value of { tree: true } is a
// sub-directory entry; anything else is a blob's text.
function fakeGit(files, calls) {
  const blobs = new Map();
  let i = 0;
  const entries = Object.entries(files).map(([p, v]) => {
    const sha = String(++i).padStart(40, '0');
    if (v && v.tree) return `040000 tree ${sha}\t${p}\0`;
    blobs.set(sha, v);
    return `100644 blob ${sha}\t${p}\0`;
  });
  return (args) => {
    calls.push(args);
    if (args[0] === 'ls-tree') return entries.join('');
    if (args[0] === 'cat-file' && args[1] === 'blob' && blobs.has(args[2])) return blobs.get(args[2]);
    throw new Error('unexpected git ' + args.join(' '));
  };
}

function throwingGit(calls, err = Object.assign(new Error('fatal: not a tree object'), { status: 128 })) {
  return (args) => { calls.push(args); throw err; };
}

function timelineBody(nodes) {
  return JSON.stringify({ data: { repository: { pullRequest: { timelineItems: { nodes } } } } });
}

// opts: ready (nodes, default one READY event), timeline (fn replacing the
// graphql answer), runs (rows or fn), total (total_count), contents (fn),
// commit (fn answering `git/commits/{sha}`).
function fakeGh(opts, calls) {
  const { ready = [{ createdAt: READY }], timeline, runs = [], total, contents, commit } = opts;
  return (args) => {
    calls.push(args);
    if (args[1] === 'graphql') return timeline ? timeline(args) : timelineBody(ready);
    if (typeof args[1] === 'string' && args[1].includes('/actions/runs?')) {
      if (typeof runs === 'function') return runs(args);
      return JSON.stringify({ total_count: total ?? runs.length, workflow_runs: runs });
    }
    if (typeof args[1] === 'string' && args[1].includes('/contents/') && contents) return contents(args);
    if (typeof args[1] === 'string' && args[1].includes('/commits/') && commit) return commit(args);
    throw new Error('unexpected ' + args.join(' '));
  };
}

function harness({ files = {}, git, gh = {}, repoTarget = () => TARGET, ghAvailable = () => true } = {}) {
  const ghCalls = [];
  const gitCalls = [];
  const deps = {
    gh: fakeGh(gh, ghCalls),
    git: git ? git(gitCalls) : fakeGit(files, gitCalls),
    repoTarget,
    ghAvailable,
  };
  return { deps, ghCalls, gitCalls };
}

const isRunsCall = (a) => typeof a[1] === 'string' && a[1].includes('/actions/runs?');
const isContentsCall = (a) => typeof a[1] === 'string' && a[1].includes('/contents/');

// gh's real 404 throw: exit 1, the JSON body on stdout, the summary on stderr.
function gh404(message) {
  return Object.assign(new Error(`Command failed: gh api repos/o/r/contents/.github/workflows?ref=${SHA}\ngh: ${message} (HTTP 404)\n`), {
    status: 1,
    stdout: JSON.stringify({ message, documentation_url: 'https://docs.github.com/rest/repos/contents#get-repository-content', status: '404' }),
    stderr: `gh: ${message} (HTTP 404)\n`,
  });
}

function contentsServing(files) {
  return (args) => {
    const [, url] = args;
    if (url === `repos/o/r/contents/.github/workflows?ref=${SHA}`) {
      return JSON.stringify([
        ...Object.keys(files).map((p) => ({ type: 'file', name: p.split('/').pop(), path: p })),
        { type: 'dir', name: 'sub', path: '.github/workflows/sub' },
        { type: 'file', name: 'README.md', path: '.github/workflows/README.md' },
      ]);
    }
    for (const [p, text] of Object.entries(files)) {
      if (url === `repos/o/r/contents/${p}?ref=${SHA}`) {
        return JSON.stringify({ type: 'file', path: p, encoding: 'base64', content: Buffer.from(text, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n') });
      }
    }
    throw new Error('unexpected ' + args.join(' '));
  };
}

const ARGS = { pr: PR, sha: SHA };

test('readReadyRun: a ready event but no workflow requiring a ready run → not-applicable with no runs read', () => {
  const h = harness({ files: { '.github/workflows/test.yml': BARE_PR } });
  const read = readReadyRun(h.deps, ARGS);
  assert.equal(read.readySince, READY);
  assert.deepEqual(read.headRuns, []);
  assert.deepEqual(read.workflows.map((w) => w.file), ['.github/workflows/test.yml']);
  assert.equal(readyRunState(read).state, 'not-applicable');
  assert.equal(h.ghCalls.filter(isRunsCall).length, 0);
  assert.equal(h.ghCalls.filter(isContentsCall).length, 0);
});

test('readReadyRun: the timeline argv passes owner/name with -f and number with -F, and the query asks last:1', () => {
  assert.equal(READY_EVENT_QUERY, 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){timelineItems(itemTypes:[READY_FOR_REVIEW_EVENT],last:1){nodes{...on ReadyForReviewEvent{createdAt}}}}}}');
  const h = harness({ gh: { ready: [] } });
  readReadyRun(h.deps, ARGS);
  assert.deepEqual(h.ghCalls, [['api', 'graphql', '-f', 'owner=o', '-f', 'name=r', '-F', 'number=7', '-f', `query=${READY_EVENT_QUERY}`]]);
});

test('readReadyRun: no ready event (never a draft, or still a draft) → no requirement with zero git calls and no runs read', () => {
  const h = harness({ git: (calls) => (args) => { calls.push(args); throw new Error('git must not be called'); }, gh: { ready: [] } });
  const read = readReadyRun(h.deps, ARGS);
  assert.deepEqual(read, { readySince: null, workflows: [], headRuns: [] });
  assert.equal(h.gitCalls.length, 0);
  assert.equal(h.ghCalls.length, 1);
  assert.equal(h.ghCalls[0][1], 'graphql');
  assert.equal(resolveReadyRun(h.deps, ARGS).state, 'not-applicable');
});

// #6729: pr-checks.js polls this read every 10 s; requirementFirst spares the uncached GraphQL timeline read
// when the local workflows have nothing to wait on, and changes nothing else.
test('readReadyRun requirementFirst: local workflows with no requirement skip the timeline read; otherwise the read is as without it', () => {
  const isGraphql = (a) => a[1] === 'graphql';
  const bare = harness({ files: { '.github/workflows/test.yml': BARE_PR } });
  const skipped = readReadyRun(bare.deps, { ...ARGS, requirementFirst: true });
  assert.deepEqual(skipped.readySince, null);
  assert.deepEqual(skipped.headRuns, []);
  assert.deepEqual(skipped.workflows.map((w) => w.file), ['.github/workflows/test.yml']);
  assert.deepEqual(bare.ghCalls, [], 'no timeline read, no runs read');
  assert.equal(readyRunState(skipped).state, 'not-applicable');

  // A workflow to wait on: the timeline is read, the local files once, and the answer matches the default order.
  const runs = [restRun(CI, { created: AFTER })];
  const req = harness({ files: { [CI]: DRAFT_SKIP_READY }, gh: { runs } });
  const withOpt = readReadyRun(req.deps, { ...ARGS, requirementFirst: true });
  assert.deepEqual(withOpt, readReadyRun(harness({ files: { [CI]: DRAFT_SKIP_READY }, gh: { runs } }).deps, ARGS));
  assert.equal(withOpt.readySince, READY);
  assert.equal(req.ghCalls.filter(isGraphql).length, 1);
  assert.equal(req.gitCalls.filter((a) => a[0] === 'ls-tree').length, 1, 'the local read is made once');

  // Local objects unreadable: the timeline decides, and no ready event is still no requirement.
  const noLocal = harness({ git: throwingGit, gh: { ready: [] } });
  assert.deepEqual(readReadyRun(noLocal.deps, { ...ARGS, requirementFirst: true }), { readySince: null, workflows: [], headRuns: [] });
  assert.equal(noLocal.ghCalls.filter(isGraphql).length, 1);
  assert.equal(noLocal.gitCalls.length, 1);
});

test('readReadyRun: the last ready event wins, and a body on a failed exit is still read', () => {
  const two = harness({ files: { [CI]: BARE_PR }, gh: { ready: [{ createdAt: BEFORE }, { createdAt: READY }] } });
  assert.equal(readReadyRun(two.deps, ARGS).readySince, READY);
  // gh exits non-zero on a GraphQL `errors` entry but still prints the body on stdout.
  const thrown = harness({
    files: { [CI]: BARE_PR },
    gh: { timeline: () => { throw Object.assign(new Error('Command failed: gh api graphql'), { status: 1, stdout: timelineBody([{ createdAt: READY }]), stderr: 'gh: partial\n' }); } },
  });
  assert.equal(readReadyRun(thrown.deps, ARGS).readySince, READY);
  // A failed exit whose body carries an empty `nodes` (and `errors`) is a failed read, never "no event".
  const emptyOnError = harness({
    files: { [CI]: DRAFT_SKIP_DEFAULT },
    gh: { timeline: () => { throw Object.assign(new Error('Command failed: gh api graphql\ngh: something failed\n'), { status: 1, stdout: JSON.stringify({ data: { repository: { pullRequest: { timelineItems: { nodes: [] } } } }, errors: [{ message: 'something failed' }] }), stderr: 'gh: something failed\n' }); } },
  });
  const failedEmpty = resolveReadyRun(emptyOnError.deps, ARGS);
  assert.equal(failedEmpty.state, 'read-failed');
  assert.equal(failedEmpty.reason, 'ready-event read failed: gh: something failed');
});

test('#6658: with the cache on, a repeated runs read sends If-None-Match and a 304 serves the cached rows', () => {
  const ghCache = conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-readyrun-ghc-'), agent: false });
  const seen = [];
  const body = JSON.stringify({ total_count: 0, workflow_runs: [] });
  const gh = (args) => {
    if (args[1] === 'graphql') return timelineBody([{ createdAt: READY }]);
    seen.push(args);
    if (args.includes('-H')) throw Object.assign(new Error('exit 1'), { stdout: 'HTTP/2.0 304 Not Modified\r\nEtag: "r1"\r\n\r\n', stderr: 'gh: HTTP 304\n' });
    return `HTTP/2.0 200 OK\r\nEtag: W/"r1"\r\n\r\n${body}`;
  };
  for (let i = 0; i < 2; i++) {
    const h = harness({ files: { '.github/workflows/test.yml': DRAFT_SKIP_DEFAULT } });
    const read = readReadyRun({ ...h.deps, gh, ghCache }, ARGS);
    assert.deepEqual(read.headRuns, []);
  }
  const url = `repos/o/r/actions/runs?head_sha=${SHA}&per_page=100`;
  assert.deepEqual(seen[0], ['api', '-i', url]);
  assert.deepEqual(seen[1], ['api', '-i', '-H', 'If-None-Match: W/"r1"', url]);
});

test('M2: the default getter keys on the target\'s host, so a GitHub Enterprise target never shares a github.com entry', (t) => {
  const dir = scratchDir('ct-readyrun-ghc-');
  const prior = { dir: process.env.CT_GH_CACHE_DIR, host: process.env.GH_HOST, gate: process.env.CT_GITHUB_GATE };
  process.env.CT_GH_CACHE_DIR = dir;
  // The default getter reads process.env: with the cache on it would ask the machine's agent unless the gate is off.
  process.env.CT_GITHUB_GATE = 'off';
  delete process.env.GH_HOST;
  t.after(() => {
    if (prior.gate === undefined) delete process.env.CT_GITHUB_GATE; else process.env.CT_GITHUB_GATE = prior.gate;
    process.env.CT_GH_CACHE_DIR = prior.dir;
    if (prior.host === undefined) delete process.env.GH_HOST; else process.env.GH_HOST = prior.host;
  });
  const body = JSON.stringify({ total_count: 0, workflow_runs: [] });
  const gh = (args) => (args[1] === 'graphql' ? timelineBody([{ createdAt: READY }]) : `HTTP/2.0 200 OK\r\nEtag: W/"r1"\r\n\r\n${body}`);
  const h = harness({ files: { '.github/workflows/test.yml': DRAFT_SKIP_DEFAULT }, repoTarget: () => ({ ...TARGET, host: 'ghe.example.com', ghRepo: 'ghe.example.com/o/r' }) });
  assert.deepEqual(readReadyRun({ ...h.deps, gh }, ARGS).headRuns, []);
  const url = `repos/o/r/actions/runs?head_sha=${SHA}&per_page=100`;
  assert.ok(readEntry(dir, 'conditional', `ghe.example.com/o/r::${url}`), 'stored under the GHE host');
  assert.equal(readEntry(dir, 'conditional', `github.com/o/r::${url}`), null);
});

test('#6658: a 404 on the workflows listing through an enabled getter still reads as no workflows after the commit read', () => {
  const ghCache = conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-readyrun-ghc-'), agent: false });
  const seen = [];
  const gh = (args) => {
    if (args[1] === 'graphql') return timelineBody([{ createdAt: READY }]);
    seen.push(args);
    const url = args[args.length - 1];
    if (url.includes('/contents/')) {
      throw Object.assign(new Error('Command failed: gh api'), { status: 1, stderr: 'gh: Not Found (HTTP 404)\n', stdout: `HTTP/2.0 404 Not Found\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ message: 'Not Found', status: '404' })}` });
    }
    if (url.includes('/git/commits/')) return `HTTP/2.0 200 OK\r\nEtag: W/"c"\r\n\r\n${JSON.stringify({ sha: SHA })}`;
    throw new Error('unexpected ' + args.join(' '));
  };
  const h = harness({ git: (calls) => throwingGit(calls) });
  const read = readReadyRun({ ...h.deps, gh, ghCache }, ARGS);
  assert.deepEqual(read, { readySince: READY, workflows: [], headRuns: [] });
  assert.equal(seen.length, 2);
  assert.match(seen[1][seen[1].length - 1], new RegExp(`/git/commits/${SHA}$`));
});

// #6727: a refused read (the machine's read gate said no) is a failed runs read: read-failed, with the
// gate's text in the reason, never a green or a "no runs" verdict.
test('AC9.3 (AC9.4, ready-run): a refused runs read is read-failed carrying the refusal text', () => {
  const refused = wireFixture().readAnswerRefused;
  const refusal = Object.assign(new Error(refused.text), { code: 'GITHUB_READ_REFUSED', api: refused.api, percent: refused.percent, resetAt: refused.resetAt });
  const h = harness({ files: { [CI]: DRAFT_SKIP_READY } });
  const ghCache = { get: () => { throw refusal; } };
  const env = resolveReadyRun({ ...h.deps, ghCache }, ARGS);
  assert.equal(env.state, 'read-failed');
  assert.ok(env.reason.includes(refused.text), env.reason);
  assert.equal(h.ghCalls.filter(isRunsCall).length, 0, 'no runs read reached gh');
});

test('readReadyRun: the runs read is a GET path with head_sha and per_page=100 and no -f/-F', () => {
  const h = harness({ files: { [CI]: DRAFT_SKIP_READY } });
  readReadyRun(h.deps, ARGS);
  const runsCalls = h.ghCalls.filter(isRunsCall);
  assert.deepEqual(runsCalls, [['api', `repos/o/r/actions/runs?head_sha=${SHA}&per_page=100`]]);
});

test('readReadyRun: a ready event and a non-local head read the workflows through the contents API at the ref', () => {
  const h = harness({ git: throwingGit, gh: { contents: contentsServing({ [CI]: DRAFT_SKIP_DEFAULT }) } });
  const env = resolveReadyRun(h.deps, ARGS);
  assert.equal(env.state, 'draft-skip-without-ready-trigger');
  assert.deepEqual(env.draftSkipWithoutReadyTrigger, [CI]);
  const contentsCalls = h.ghCalls.filter(isContentsCall);
  assert.deepEqual(contentsCalls, [
    ['api', `repos/o/r/contents/.github/workflows?ref=${SHA}`],
    ['api', `repos/o/r/contents/${CI}?ref=${SHA}`],
  ]);
  for (const c of contentsCalls) {
    assert.ok(c[1].endsWith(`?ref=${SHA}`));
    assert.ok(!c.includes('-f') && !c.includes('-F'));
  }
});

test('readReadyRun: a ready event with neither local objects nor the contents API is read-failed naming both causes and git fetch origin pull/{n}/head', () => {
  // Both errors in their real shape: the `Command failed:` argv line is dropped, the stderr kept.
  const gitErr = Object.assign(new Error('Command failed: git -C /r ls-tree -z --end-of-options x\nfatal: not a tree object\n'), { status: 128, stderr: 'fatal: not a tree object\n' });
  const h = harness({
    git: (calls) => throwingGit(calls, gitErr),
    gh: { contents: () => { throw Object.assign(new Error('Command failed: gh api repos/o/r/contents\ngh: HTTP 502\n'), { status: 1, stderr: 'gh: HTTP 502\n' }); } },
  });
  const env = resolveReadyRun(h.deps, ARGS);
  assert.equal(env.state, 'read-failed');
  assert.equal(env.reason, `workflows unreadable at ${SHA}: local objects (fatal: not a tree object); contents API (gh: HTTP 502) — run: git fetch origin pull/7/head`);
  assert.equal(h.ghCalls.filter(isRunsCall).length, 0);
});

test('readReadyRun: a contents-API 404 on the workflows listing at a commit that reads back is no workflows, never read-failed', () => {
  const h = harness({ git: throwingGit, gh: { contents: () => { throw gh404('Not Found'); }, commit: () => JSON.stringify({ sha: SHA }) } });
  const read = readReadyRun(h.deps, ARGS);
  assert.deepEqual(read, { readySince: READY, workflows: [], headRuns: [] });
  assert.equal(readyRunState(read).state, 'not-applicable');
  assert.equal(h.ghCalls.filter(isRunsCall).length, 0);
  // The confirming read is one GET path through the same seam, no -f/-F.
  // The Git Database read: same `sha`, no diff computed (a huge commit cannot fail it).
  assert.deepEqual(h.ghCalls.filter((a) => typeof a[1] === 'string' && a[1].includes('/commits/')), [['api', `repos/o/r/git/commits/${SHA}`]]);
  // A 404 naming the ref is an unresolved input, not an absent directory: fail closed.
  const noCommit = harness({ git: throwingGit, gh: { contents: () => { throw gh404(`No commit found for the ref ${SHA}`); } } });
  const env = resolveReadyRun(noCommit.deps, ARGS);
  assert.equal(env.state, 'read-failed');
  assert.match(env.reason, /^workflows unreadable at a{40}: local objects \(fatal: not a tree object\); contents API \(gh: No commit found for the ref a{40} \(HTTP 404\)\) — run: git fetch origin pull\/7\/head$/);
});

test('readReadyRun: a contents-API directory 404 whose commit does not read back is read-failed, never no workflows (private repo, no Contents access)', () => {
  const commitAnswers = [
    ['commit 404', () => { throw Object.assign(gh404('Not Found'), { message: `Command failed: gh api repos/o/r/git/commits/${SHA}\ngh: Not Found (HTTP 404)\n` }); }, /\(gh: Not Found \(HTTP 404\)\)/],
    ['commit throw', () => { throw Object.assign(new Error('Command failed: gh api\ngh: HTTP 502\n'), { status: 1, stderr: 'gh: HTTP 502\n' }); }, /\(gh: HTTP 502\)/],
    ['commit body unparseable', () => 'not json', /unconfirmed \(.+\)/],
    ['commit body names another sha', () => JSON.stringify({ sha: 'b'.repeat(40) }), /\(commit read returned no matching sha\)/],
  ];
  for (const [label, commit, cause] of commitAnswers) {
    const h = harness({ git: throwingGit, gh: { contents: () => { throw gh404('Not Found'); }, commit } });
    const env = resolveReadyRun(h.deps, ARGS);
    assert.equal(env.state, 'read-failed', label);
    assert.ok(env.reason.startsWith(`workflows unreadable at ${SHA}: local objects (fatal: not a tree object); contents API (.github/workflows Not Found and commit ${SHA} unconfirmed `), `${label}: ${env.reason}`);
    assert.match(env.reason, cause, label);
    assert.ok(env.reason.endsWith(' — run: git fetch origin pull/7/head'), label);
    assert.equal(h.ghCalls.filter(isRunsCall).length, 0, label);
  }
});

test('readReadyRun: a failed timeline read is read-failed unless the local workflows show no requirement', () => {
  const failing = () => { throw Object.assign(new Error('Command failed: gh api graphql\ngh: HTTP 502\n'), { status: 1, stdout: '', stderr: 'gh: HTTP 502\n' }); };
  // Local objects show a draft skip: a ready-run rule could apply, so fail closed.
  const skip = harness({ files: { [CI]: DRAFT_SKIP_DEFAULT }, gh: { timeline: failing } });
  const env = resolveReadyRun(skip.deps, ARGS);
  assert.equal(env.state, 'read-failed');
  assert.equal(env.reason, 'ready-event read failed: gh: HTTP 502');
  assert.equal(skip.ghCalls.filter(isContentsCall).length, 0);
  // Local objects with only a bare pull_request workflow: no rule can apply.
  const bare = harness({ files: { '.github/workflows/test.yml': BARE_PR }, gh: { timeline: failing } });
  const read = readReadyRun(bare.deps, ARGS);
  assert.equal(read.readySince, null);
  assert.deepEqual(read.headRuns, []);
  assert.equal(readyRunState(read).state, 'not-applicable');
  assert.equal(bare.ghCalls.filter(isRunsCall).length, 0);
  // A missing pullRequest (NOT_FOUND) is malformed, and takes the same local-only route.
  const nullPr = () => JSON.stringify({ data: { repository: { pullRequest: null } } });
  assert.equal(resolveReadyRun(harness({ files: { '.github/workflows/test.yml': BARE_PR }, gh: { timeline: nullPr } }).deps, ARGS).state, 'not-applicable');
  const malformed = resolveReadyRun(harness({ files: { [CI]: DRAFT_SKIP_DEFAULT }, gh: { timeline: () => 'not json' } }).deps, ARGS);
  assert.equal(malformed.state, 'read-failed');
  assert.match(malformed.reason, /^ready-event read failed: /);
  // An unparseable createdAt on the last node is malformed too.
  assert.equal(resolveReadyRun(harness({ files: { [CI]: DRAFT_SKIP_DEFAULT }, gh: { ready: [{ createdAt: 'soon' }] } }).deps, ARGS).state, 'read-failed');
  // The local read failing as well never reaches for the contents API.
  const noLocal = harness({ git: throwingGit, gh: { timeline: failing } });
  assert.equal(resolveReadyRun(noLocal.deps, ARGS).reason, 'ready-event read failed: gh: HTTP 502');
  assert.equal(noLocal.ghCalls.filter(isContentsCall).length, 0);
});

test('readReadyRun: a truncated runs page, a non-list runs body, gh absent and an unresolvable repo are each read-failed with their own reason', () => {
  const files = { [CI]: DRAFT_SKIP_READY };
  const reason = (opts) => resolveReadyRun(harness({ files, ...opts }).deps, ARGS).reason;
  assert.equal(reason({ gh: { runs: [restRun(CI)], total: 150 } }), 'runs read truncated: 1 of 150');
  assert.equal(reason({ gh: { runs: () => JSON.stringify({ total_count: 0, workflow_runs: null }) } }), 'runs read failed: not a list');
  // A page is whole only when total_count proves it: absent or non-integer fails closed.
  assert.equal(reason({ gh: { runs: () => JSON.stringify({ workflow_runs: [] }) } }), 'runs read failed: no total_count');
  assert.equal(reason({ gh: { runs: () => JSON.stringify({ total_count: '500', workflow_runs: [] }) } }), 'runs read failed: no total_count');
  assert.equal(reason({ gh: { runs: () => { throw Object.assign(new Error('Command failed: gh api\ngh: HTTP 500\n'), { status: 1, stderr: 'gh: HTTP 500\n' }); } } }), 'runs read failed: gh: HTTP 500');
  // A silent non-zero exit names its exit, never the `Command failed:` argv line.
  assert.equal(reason({ gh: { runs: () => { throw Object.assign(new Error(`Command failed: gh api repos/o/r/actions/runs?head_sha=${SHA}&per_page=100`), { status: 1, stderr: '' }); } } }), 'runs read failed: exit 1');
  assert.equal(reason({ ghAvailable: () => false }), 'gh absent');
  assert.equal(reason({ repoTarget: () => null }), 'repo unresolvable from origin');
  assert.equal(reason({ repoTarget: () => ({ refusal: 'origin host x.example is not a known GitHub host' }) }), 'repo unresolvable from origin: origin host x.example is not a known GitHub host');
  assert.equal(reason({ repoTarget: () => ({ ...TARGET, owner: '..' }) }), 'repo unresolvable from origin');
  assert.equal(reason({ repoTarget: () => ({ ...TARGET, repo: '.' }) }), 'repo unresolvable from origin');
  assert.equal(reason({ repoTarget: () => { throw new Error('boom'); } }), 'repo unresolvable from origin');
  // A caller that bypasses the CLI's validation never reaches gh with a bad value.
  const bad = harness({ files });
  assert.match(resolveReadyRun(bad.deps, { pr: 7, sha: 'HEAD&x=1' }).reason, /^invalid arguments: /);
  assert.match(resolveReadyRun(bad.deps, { pr: 0, sha: SHA }).reason, /^invalid arguments: /);
  assert.equal(bad.ghCalls.length, 0);
});

test('AC6.1: a draft-skip workflow with default types gives draft-skip-without-ready-trigger naming the file', () => {
  const files = { [CI]: DRAFT_SKIP_DEFAULT, '.github/workflows/README.md': 'not a workflow', '.github/workflows/sub': { tree: true } };
  const h = harness({ files });
  const env = resolveReadyRun(h.deps, ARGS);
  assert.equal(env.state, 'draft-skip-without-ready-trigger');
  assert.deepEqual(env.draftSkipWithoutReadyTrigger, [CI]);
  assert.deepEqual(h.gitCalls[0], ['ls-tree', '-z', '--full-tree', '--end-of-options', SHA, '--', '.github/workflows/']);
  assert.deepEqual(h.gitCalls.slice(1).map((a) => a.slice(0, 2)), [['cat-file', 'blob']]);
  // CRLF checkout bytes read the same.
  const crlf = harness({ files: { [CI]: DRAFT_SKIP_DEFAULT.replace(/\n/g, '\r\n') } });
  assert.deepEqual(resolveReadyRun(crlf.deps, ARGS).draftSkipWithoutReadyTrigger, [CI]);
});

test('AC6.2: a workflow declaring ready_for_review never gives draft-skip-without-ready-trigger', () => {
  const files = { [CI]: DRAFT_SKIP_READY };
  const none = resolveReadyRun(harness({ files }).deps, ARGS);
  assert.equal(none.state, 'awaiting');
  assert.deepEqual(none.awaitingReadyRun, [CI]);
  assert.deepEqual(none.readyWorkflows, [CI]);
  assert.deepEqual(none.draftSkipWithoutReadyTrigger, []);
  const met = resolveReadyRun(harness({ files, gh: { runs: [restRun(CI, { event: 'pull_request' })] } }).deps, ARGS);
  assert.equal(met.state, 'met');
  assert.deepEqual(met.awaitingReadyRun, []);
  // A run created before the ready event is a draft-time run and counts for nothing.
  const early = resolveReadyRun(harness({ files, gh: { runs: [restRun(CI, { created: BEFORE })] } }).deps, ARGS);
  assert.equal(early.state, 'awaiting');
  for (const env of [none, met, early]) assert.notEqual(env.state, 'draft-skip-without-ready-trigger');
});

test('readyRunState: red wins over draft-skip and awaiting; an unparsed workflow is awaited and listed in unparsed', () => {
  const A = '.github/workflows/a.yml';
  const B = '.github/workflows/b.yml';
  const C = '.github/workflows/c.yml';
  const workflows = [wf(A, DRAFT_SKIP_DEFAULT), wf(B, DRAFT_SKIP_READY), wf(C, UNPARSED)];
  const red = readyRunState({ readySince: READY, workflows, headRuns: [restRun(B, { conclusion: 'failure', id: 9, name: 'b' })] });
  assert.equal(red.state, 'red');
  assert.deepEqual(red.failing, [{ name: 'b', url: 'https://github.com/o/r/actions/runs/9' }]);
  assert.deepEqual(red.draftSkipWithoutReadyTrigger, [A]);
  assert.deepEqual(red.awaitingReadyRun, [C]);
  assert.deepEqual(red.unparsed, [C]);
  assert.deepEqual(red.readyWorkflows, [B, C]);
  const parked = readyRunState({ readySince: READY, workflows, headRuns: [restRun(B)] });
  assert.equal(parked.state, 'draft-skip-without-ready-trigger');
  assert.deepEqual(parked.awaitingReadyRun, [C]);
  const awaiting = readyRunState({ readySince: READY, workflows, headRuns: [restRun(A), restRun(B)] });
  assert.equal(awaiting.state, 'awaiting');
  assert.deepEqual(awaiting.awaitingReadyRun, [C]);
  assert.deepEqual(awaiting.unparsed, [C]);
  assert.deepEqual(awaiting.draftSkipWithoutReadyTrigger, []);
  // No readySince, or no requirement, is not-applicable whatever the runs say.
  assert.equal(readyRunState({ readySince: null, workflows, headRuns: [] }).state, 'not-applicable');
  assert.equal(readyRunState({ readySince: READY, workflows: [wf(CI, BARE_PR)], headRuns: [] }).state, 'not-applicable');
  assert.deepEqual(Object.keys(red), ['state', 'readySince', 'readyWorkflows', 'awaitingReadyRun', 'pending', 'failing', 'draftSkipWithoutReadyTrigger', 'unparsed']);
});

test('AC6.1 (Reading B): a draft-skip workflow without ready_for_review parks only while it has no post-ready run', () => {
  const files = { [CI]: DRAFT_SKIP_DEFAULT };
  const at = (runs) => resolveReadyRun(harness({ files, gh: { runs } }).deps, ARGS);
  const parked = at([restRun(CI, { created: BEFORE })]);
  assert.equal(parked.state, 'draft-skip-without-ready-trigger');
  assert.deepEqual(parked.draftSkipWithoutReadyTrigger, [CI]);
  // A later `synchronize` push ran it after ready: judged like any ready workflow.
  const met = at([restRun(CI, { created: BEFORE }), restRun(CI, { event: 'pull_request', created: AFTER, id: 2 })]);
  assert.equal(met.state, 'met');
  assert.deepEqual(met.draftSkipWithoutReadyTrigger, []);
  const running = at([restRun(CI, { status: 'in_progress', conclusion: null })]);
  assert.equal(running.state, 'awaiting');
  assert.deepEqual(running.pending, [CI]);
  assert.deepEqual(running.draftSkipWithoutReadyTrigger, []);
  const failed = at([restRun(CI, { conclusion: 'failure' })]);
  assert.equal(failed.state, 'red');
  assert.deepEqual(failed.draftSkipWithoutReadyTrigger, []);
});

test('real git: workflows are read at the sha from a committed fixture repo', (t) => {
  const repo = gitRepo();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.github', 'workflows', 'ci.yml'), DRAFT_SKIP_DEFAULT);
  fs.writeFileSync(path.join(repo, '.github', 'workflows', 'notes.txt'), 'not a workflow\n');
  fixtureGit(['-C', repo, 'add', '.github']);
  fixtureGit(['-C', repo, 'commit', '-q', '-m', 'ci']);
  const sha = String(fixtureGit(['-C', repo, 'rev-parse', 'HEAD'])).trim();
  // A later commit that drops the workflow: the read is at `sha`, not at HEAD.
  fixtureGit(['-C', repo, 'rm', '-q', '-r', '.github']);
  fixtureGit(['-C', repo, 'commit', '-q', '-m', 'drop']);
  const ghCalls = [];
  const deps = { ...defaultDeps(repo), gh: fakeGh({}, ghCalls), repoTarget: () => TARGET, ghAvailable: () => true };
  const read = readReadyRun(deps, { pr: PR, sha });
  assert.deepEqual(read.workflows.map((w) => w.file), [CI]);
  assert.equal(read.workflows[0].draftReference, true);
  assert.equal(readyRunState(read).state, 'draft-skip-without-ready-trigger');
  assert.equal(ghCalls.filter(isContentsCall).length, 0);
});

test('real git: a root below the repo top still lists the top-level .github/workflows (--full-tree), never an empty not-applicable', (t) => {
  const repo = gitRepo();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, '.github', 'workflows'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.github', 'workflows', 'ci.yml'), DRAFT_SKIP_DEFAULT);
  fs.writeFileSync(path.join(repo, 'plugin', 'x.txt'), 'x\n');
  fixtureGit(['-C', repo, 'add', '.github', 'plugin']);
  fixtureGit(['-C', repo, 'commit', '-q', '-m', 'ci']);
  const sha = String(fixtureGit(['-C', repo, 'rev-parse', 'HEAD'])).trim();
  // Without --full-tree git resolves the `.github/workflows/` pathspec against `git -C plugin`'s
  // cwd (plugin/.github/workflows/), which holds nothing: an empty listing that reads "no workflows".
  const deps = { ...defaultDeps(path.join(repo, 'plugin')), gh: fakeGh({}, []), repoTarget: () => TARGET, ghAvailable: () => true };
  const read = readReadyRun(deps, { pr: PR, sha });
  assert.deepEqual(read.workflows.map((w) => w.file), [CI]);
  assert.equal(readyRunState(read).state, 'draft-skip-without-ready-trigger');
});

test('readReadyRun: a runs listing past one page is read page by page until total_count is reached', () => {
  const rows = Array.from({ length: 150 }, (_, i) => restRun(CI, { id: i + 1 }));
  const pageOf = (args) => Number((/&page=(\d+)/.exec(args[1]) || [null, '1'])[1]);
  const h = harness({ files: { [CI]: DRAFT_SKIP_READY }, gh: { total: 150, runs: (args) => JSON.stringify({ total_count: 150, workflow_runs: rows.slice((pageOf(args) - 1) * 100, pageOf(args) * 100) }) } });
  const read = readReadyRun(h.deps, ARGS);
  assert.equal(read.headRuns.length, 150);
  assert.deepEqual(h.ghCalls.filter(isRunsCall), [
    ['api', `repos/o/r/actions/runs?head_sha=${SHA}&per_page=100`],
    ['api', `repos/o/r/actions/runs?head_sha=${SHA}&per_page=100&page=2`],
  ]);
  assert.equal(readyRunState(read).state, 'met');
});

test('readReadyRun: the runs paging stops at 10 pages and fails closed as truncated when rows are still missing', () => {
  const full = () => JSON.stringify({ total_count: 5000, workflow_runs: Array.from({ length: 100 }, (_, i) => restRun(CI, { id: i + 1 })) });
  const h = harness({ files: { [CI]: DRAFT_SKIP_READY }, gh: { runs: full } });
  const env = resolveReadyRun(h.deps, ARGS);
  assert.equal(env.state, 'read-failed');
  assert.equal(env.reason, 'runs read truncated: 1000 of 5000');
  assert.equal(h.ghCalls.filter(isRunsCall).length, 10);
});

test('readReadyRun: a non-list contents listing, a workflow file without base64 content, and a throwing ghAvailable each fail closed', () => {
  const reasonOf = (opts) => resolveReadyRun(harness(opts).deps, ARGS).reason;
  const listingNotList = reasonOf({ git: throwingGit, gh: { contents: () => JSON.stringify({ message: 'not a directory' }) } });
  assert.match(listingNotList, new RegExp(`^workflows unreadable at ${SHA}: local objects \\(fatal: not a tree object\\); contents API \\(contents listing is not a list\\)`));
  const noContent = (args) => (args[1] === `repos/o/r/contents/.github/workflows?ref=${SHA}`
    ? JSON.stringify([{ type: 'file', name: 'ci.yml', path: CI }])
    : JSON.stringify({ type: 'file', path: CI, encoding: 'none', content: '' }));
  assert.match(reasonOf({ git: throwingGit, gh: { contents: noContent } }), new RegExp(`contents API \\(${CI.replace(/\./g, '\\.')}: no base64 content\\)`));
  assert.equal(reasonOf({ ghAvailable: () => { throw new Error('probe exploded'); } }), 'gh absent');
});

// ---- CLI ----------------------------------------------------------------

function cli(argv, readerDeps, cwd = '/work') {
  const out = [];
  const err = [];
  const roots = [];
  const deps = {
    cwd: () => cwd,
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    readerDeps: (root) => { roots.push(root); return readerDeps; },
  };
  const code = run(argv, deps);
  return { code, out: out.join(''), err: err.join(''), roots };
}

test('CLI: malformed --pr/--sha/--root, a trailing bare flag, an empty value and an unknown arg each exit 2 with no gh or git call', () => {
  const cases = [
    [],
    ['--sha', SHA],
    ['--pr', '7'],
    ['--pr', '0', '--sha', SHA],
    ['--pr', '07', '--sha', SHA],
    ['--pr', 'abc', '--sha', SHA],
    ['--pr', '', '--sha', SHA],
    ['--pr', '7', '--sha', 'abc'],
    ['--pr', '7', '--sha', SHA.toUpperCase()],
    ['--pr', '7', '--sha', `${SHA}0`],
    ['--pr', '7', '--sha', ''],
    ['--pr', '7', '--sha', SHA, '--root', ''],
    ['--pr', '7', '--sha', SHA, '--root', '-x'],
    ['--pr', '7', '--sha', SHA, '--root'],
    ['--pr', '7', '--sha'],
    ['--pr'],
    ['--pr', '7', '--sha', SHA, '--bogus'],
    ['--pr', '7', '--sha', SHA, 'extra'],
  ];
  for (const argv of cases) {
    const h = harness({ files: { [CI]: DRAFT_SKIP_READY } });
    const r = cli(argv, h.deps);
    assert.equal(r.code, 2, `exit 2 for ${JSON.stringify(argv)}`);
    assert.equal(r.out, '', `no stdout for ${JSON.stringify(argv)}`);
    assert.match(r.err, /^ready-run\.js: /);
    assert.ok(r.err.includes(USAGE));
    assert.deepEqual(r.roots, []);
    assert.equal(h.ghCalls.length + h.gitCalls.length, 0);
  }
  assert.ok(parseArgs(['--pr', '7']).error);
  assert.deepEqual(parseArgs(['--pr', '7', '--sha', SHA, '--root', '/r']), { pr: 7, sha: SHA, root: '/r', direct: false, help: false });
  assert.deepEqual(parseArgs(['--pr', '7', '--direct', '--sha', SHA]), { pr: 7, sha: SHA, root: null, direct: true, help: false });
});

test('CLI: --help prints USAGE built from STATES and exits 0 without probing', () => {
  assert.ok(Object.isFrozen(STATES));
  assert.deepEqual([...STATES], ['not-applicable', 'met', 'awaiting', 'red', 'draft-skip-without-ready-trigger', 'read-failed']);
  assert.ok(USAGE.includes(`state: ${STATES.join(' | ')}`));
  for (const s of STATES) assert.ok(USAGE.includes(s), s);
  const h = harness();
  const r = cli(['--help'], h.deps);
  assert.equal(r.code, 0);
  assert.equal(r.out, USAGE);
  assert.deepEqual(r.roots, []);
  assert.equal(h.ghCalls.length + h.gitCalls.length, 0);
});

// The inputs that emit each state: the CLI test prints them, the coverage test drives them itself.
const STATE_CASES = [
  ['not-applicable', { gh: { ready: [] } }],
  ['met', { files: { [CI]: DRAFT_SKIP_READY }, gh: { runs: [restRun(CI)] } }],
  ['awaiting', { files: { [CI]: DRAFT_SKIP_READY } }],
  ['red', { files: { [CI]: DRAFT_SKIP_READY }, gh: { runs: [restRun(CI, { conclusion: 'failure' })] } }],
  ['draft-skip-without-ready-trigger', { files: { [CI]: DRAFT_SKIP_DEFAULT } }],
  ['read-failed', { ghAvailable: () => false }],
];

test('CLI: run prints exactly the core envelope plus pr and sha on one line, exit 0 in every state', () => {
  for (const [state, opts] of STATE_CASES) {
    const h = harness(opts);
    const r = cli(['--pr', '7', '--sha', SHA], h.deps);
    assert.equal(r.code, 0, state);
    assert.equal(r.err, '', state);
    assert.ok(r.out.endsWith('\n') && r.out.indexOf('\n') === r.out.length - 1, `one line for ${state}`);
    const printed = JSON.parse(r.out);
    assert.deepEqual(printed, { ...resolveReadyRun(harness(opts).deps, ARGS), pr: PR, sha: SHA });
    assert.equal(printed.state, state);
    assert.deepEqual(r.roots, ['/work']);
  }
  const rooted = cli(['--pr', '7', '--sha', SHA, '--root', '/elsewhere'], harness({ gh: { ready: [] } }).deps);
  assert.deepEqual(rooted.roots, ['/elsewhere']);
  // A removed cwd (a reaped worktree) is read-failed data, still exit 0, with nothing read.
  const out = [];
  const code = run(['--pr', '7', '--sha', SHA], {
    cwd: () => { throw Object.assign(new Error('ENOENT: process.cwd failed'), { code: 'ENOENT' }); },
    stdout: (s) => out.push(s),
    stderr: () => {},
    readerDeps: () => { throw new Error('reader must not be built'); },
  });
  assert.equal(code, 0);
  const gone = JSON.parse(out.join(''));
  assert.equal(gone.state, 'read-failed');
  assert.equal(gone.reason, 'checkout unreadable: ENOENT: process.cwd failed');
  assert.equal(gone.pr, PR);
});

test('CLI: the states its cases emit cover STATES exactly', () => {
  // Self-contained: drives each case itself, so it holds alone and after an earlier failure.
  const emitted = new Set(STATE_CASES.map(([, opts]) => resolveReadyRun(harness(opts).deps, ARGS).state));
  assert.deepEqual([...emitted].sort(), [...STATES].sort());
});
