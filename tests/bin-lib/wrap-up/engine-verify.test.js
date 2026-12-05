'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync: realExecFileSync } = require('node:child_process');
const { renderVerifyTable, runVerify, registerCheck, resolvePrNumber, resolveArchivedRunDir, resolvedIssueNumbers, resolveParent, gatherParentFacts } = require('../../../plugin/bin/lib/wrap-up/engine-verify');
const { evaluateParentGate } = require('../../../plugin/bin/lib/issues/parent-gate');
const { buildNativeSubIssuesQuery } = require('../../../plugin/bin/lib/issues/record');
const { resolveRecords } = require('../../../plugin/bin/lib/wrap-up/pack');
const { gitRepo, linkedWorktreeOf, cleanGitEnv, committedRepo } = require('../../helpers/git-fixtures');
const { _resetGhHostCache } = require('../../../plugin/bin/lib/repo-resolve');
const { readText } = require('../../helpers/read-skill');
const { captureGhTimeout } = require('../../helpers/gh-timeout-probe');

// Every tmp root this file creates is registered here and removed once, after the
// file's last test: the per-test try/finally removals cover only some call sites,
// and a test that throws before its cleanup would otherwise leak its roots.
const tmpRoots = [];
test.after(() => {
  for (const root of tmpRoots) fs.rmSync(root, { recursive: true, force: true });
});
function trackTmp(dir) {
  tmpRoots.push(dir);
  return dir;
}

function makeTmpDir(prefix) {
  return trackTmp(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

// plans-ledger's sdd-leftover check reads `cwd`'s own filesystem directly
// (not via deps.git), so any test whose assertions depend on an exact
// failing-row set or a specific exitCode -- but isn't itself exercising
// plans-ledger/design-caches -- must pass an isolated `cwd` (record #1222:
// plans-ledger/design-caches read `cwd`, distinct from `repoRoot`, which
// stays reserved for run-dir-archived's main-checkout lookups) rather than
// let it default to process.cwd(). This worktree's own working tree
// legitimately has real leftover docs/superpowers/plans and .superpowers/sdd
// entries at any given time (that's the exact vacuous-check bug the original
// #900 fix round closed for the main checkout, and #1222 closes for a
// worktree), so relying on the default would make those tests depend on live
// worktree state. Tests below that need only isolation (not a real
// cwd-vs-repoRoot divergence) pass this same tmp dir as both `repoRoot` and
// `cwd` -- the two params diverge only in the dedicated "scans `cwd`, not
// `repoRoot`" tests above, which prove the switch itself.
function makeCleanRepoRoot() {
  return makeTmpDir('verify-clean-reporoot-');
}

// #4551: acceptance-labeling reads `work-links` from the repo root's policy.yml,
// and the schema default is `body-text`. A fixture that fakes the native
// GraphQL parent / sub_issues calls must say so explicitly through this helper.
function writePolicy(repoRoot, raw) {
  fs.mkdirSync(path.join(repoRoot, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, '.claude-tweaks', 'policy.yml'), raw);
}

// A fresh repo root whose policy pins `work-links: native`, for the fixtures that
// fake the native GraphQL parent / sub_issues calls without needing any other policy key.
function makeNativeRepoRoot() {
  const repoRoot = makeCleanRepoRoot();
  writePolicy(repoRoot, 'work-links: native\n');
  return repoRoot;
}

// plans-ledger's "found, not owned" scoping (#2552) orders residue against
// the run dir's own creation time via filesystem timestamps -- a plain
// back-to-back mkdirSync sequence is ordered correctly in practice (this
// filesystem's statSync reports sub-millisecond birthtime/mtime, as probed
// directly), but a real, measurable gap removes any dependency on a given
// CI runner's filesystem clock resolution.
function busyWaitMs(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) { /* spin */ }
}

// resolveParent (#1841) resolves a record's native GraphQL parent instead of
// the invalid-on-gh<2.96 `gh issue view --json parent` REST call these
// acceptance-labeling fixtures used to fake by matching `args.includes('parent')`
// on that call's argv. The new call shape is
// `['api', 'graphql', '-f', 'query=...', '-f', 'owner=...', '-f', 'repo=...']`;
// these three helpers replace that old matcher across every fixture below.
function isGraphqlCall(args) {
  return args[0] === 'api' && args[1] === 'graphql';
}
function parentQueryNumber(args) {
  const queryArg = args.find((a) => typeof a === 'string' && a.startsWith('query='));
  const m = queryArg && queryArg.match(/issue\(number:(\d+)\)/);
  return m ? Number(m[1]) : null;
}
function parentGraphqlResponse(n, parentNumber) {
  return JSON.stringify({
    data: { repository: { [`i${n}`]: { number: n, parent: parentNumber ? { number: parentNumber, title: '', state: 'OPEN' } : null } } },
  });
}
// resolveParent resolves owner/repo via `deps.git(['remote', 'get-url', 'origin'], cwd)`
// before ever calling `deps.gh` -- every fixture that exercises acceptance-labeling
// past the gh-availability probe needs a `deps.git` that answers this call, or
// parseRepo(remote) fails closed and the check renders 'unknown' for the wrong
// reason. `extra` still drives that fixture's own git behavior for every other call.
function fakeOriginGit(extra) {
  return (args, cwd) => {
    if (args[0] === 'remote') return 'https://github.com/org/repo.git';
    return extra ? extra(args, cwd) : '';
  };
}

const SCHEMA_PROBE_ARGS = ['api', 'graphql', '-f', 'query={ __type(name: "Issue") { fields { name } } }'];
function sameArgs(args, want) {
  return args.length === want.length && args.every((a, i) => a === want[i]);
}

// #4805: acceptance-labeling reads a parent's gate facts through the shared core
// (issues/parent-gate.js's gatherGateFacts), whose gh call shapes this responder
// answers (the shapes tests/parent-gate-cli.test.js's makeGh fakes). Owner/repo is
// org/repo, which fakeOriginGit returns. `world`:
//   subs {parent: number[]}, bodies {n: text}, issues {n: {state, stateReason, labels}
//   | {raw}}, parentLabels {parent: string[]}, throwWhen(key) -> bool.
// Off github.com it first removes the `--hostname {host}` pair wherever it sits (trailing on
// the core's own reads, at position 2 on fetch-sub-issues.js's `api graphql --hostname host ...`),
// then matches the shapes with `--repo {slug}` in place of `--repo org/repo`. Returns undefined
// for any other call, so a fixture's own branches (--version, the native parent GraphQL,
// `labels,comments`, engine-verify's own `issue view N --repo org/repo --json body`) still
// answer. Call it before a fixture's generic `isGraphqlCall` branch: the page query also
// contains `issue(number:N)`.
function parentGateReply(args, world, { slug = 'org/repo', host = 'github.com' } = {}) {
  let argv = args;
  if (host !== 'github.com') {
    const at = argv.indexOf('--hostname');
    if (at !== -1 && argv[at + 1] === host) argv = [...argv.slice(0, at), ...argv.slice(at + 2)];
  }
  const key = argv.join(' ');
  if (world.throwWhen && world.throwWhen(key)) throw new Error(`boom: ${key}`);
  if (argv[0] === 'api' && argv[1] === 'graphql') {
    if (sameArgs(argv, SCHEMA_PROBE_ARGS)) {
      return JSON.stringify({ data: { __type: { fields: [{ name: 'subIssues' }] } } });
    }
    const q = String(argv[3]);
    const p = Number((/i(\d+):/.exec(q) || [])[1]);
    if (q.includes('subIssues(first:100)') && sameArgs(argv, ['api', 'graphql', '-f', `query=${buildNativeSubIssuesQuery([p])}`, '-f', 'owner=org', '-f', 'repo=repo'])) {
      const nodes = ((world.subs || {})[p] || []).map((number) => ({ number }));
      return JSON.stringify({ data: { repository: { [`i${p}`]: { number: p, subIssues: { nodes, pageInfo: { hasNextPage: false } } } } } });
    }
    return undefined;
  }
  const m = new RegExp(`^issue view (\\d+) --repo ${slug.replace(/\./g, '\\.')} --json (.+)$`).exec(key);
  if (!m) return undefined;
  const n = m[1];
  const fields = m[2];
  if (fields === 'body -q .body') {
    const body = (world.bodies || {})[n];
    return body === undefined || body === null ? '' : body;
  }
  if (fields === 'state,stateReason,labels,title,closedByPullRequestsReferences') {
    const i = (world.issues || {})[n];
    if (!i) return undefined;
    if (i.raw !== undefined) return JSON.stringify(i.raw);
    return JSON.stringify({
      state: i.state, stateReason: i.stateReason, title: `Title ${n}`, labels: i.labels.map((name) => ({ name })), closedByPullRequestsReferences: [],
    });
  }
  if (fields === 'labels -q [.labels[].name]') {
    return JSON.stringify((world.parentLabels || {})[n] || []);
  }
  return undefined;
}
// A gate world for one native parent from the old fixtures' sub-issue rows ({number, state, labels}); a
// lowercase state reads as GitHub's uppercase one, and a closed row defaults to COMPLETED.
function gateWorld(parent, subIssues, parentLabels = []) {
  return {
    subs: { [parent]: subIssues.map((s) => s.number) },
    issues: Object.fromEntries(subIssues.map((s) => {
      const state = s.state.toUpperCase();
      return [s.number, { state, stateReason: s.stateReason !== undefined ? s.stateReason : (state === 'OPEN' ? '' : 'COMPLETED'), labels: s.labels }];
    })),
    parentLabels: { [parent]: parentLabels },
  };
}
// The sub-issue page read, however a fixture's argv spells the host.
function isSubIssuesPage(args) {
  return args[0] === 'api' && args.some((a) => typeof a === 'string' && a.includes('subIssues(first:100)'));
}
const ORG_REPO = { host: 'github.com', owner: 'org', repo: 'repo' };
// bin/parent-gate.js's verdict for `argv` over the same world (a native world, run record 900 under
// parent 898 unless `parentOf` says otherwise) -> the parsed verdict. Fails the test on a non-zero exit.
function cliGateVerdict(world, argv, parentOf = { 900: 898 }) {
  const out = [];
  const err = [];
  const code = require('../../../plugin/bin/parent-gate').run(argv, {
    ghAvailable: () => true,
    remoteUrl: () => 'https://github.com/org/repo.git',
    runner: (args) => {
      const gate = parentGateReply(args, world);
      if (gate !== undefined) return gate;
      if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), parentOf[parentQueryNumber(args)] || null);
      throw new Error(`unexpected gh call: ${args.join(' ')}`);
    },
    repoRoot: () => '/repo',
    readPolicyRaw: () => 'work-links: native\n',
    readWorkBackend: () => 'github-issues',
    gateDeps: { env: {} },
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
  });
  assert.strictEqual(code, 0, err.join(''));
  return JSON.parse(out.join(''));
}

test('renderVerifyTable renders pass/fail bare and skip/unknown with folded detail', () => {
  const md = renderVerifyTable([
    { check: 'plans-ledger', result: 'pass', detail: '' },
    { check: 'worktree-removed', result: 'fail', detail: 'worktree still listed' },
    { check: 'memory-updates', result: 'skip', detail: 'nothing recorded' },
    { check: 'acceptance-labeling', result: 'unknown', detail: 'gh absent' },
  ]);
  assert.match(md, /\| plans-ledger \| pass \|/);
  assert.match(md, /\| worktree-removed \| fail \| worktree still listed \|/);
  assert.match(md, /\| memory-updates \| skip \(nothing recorded\) \|/);
  assert.match(md, /\| acceptance-labeling \| unknown \(gh absent\) \|/);
});

// #3358: a pass row can carry `ignored: skipped marker comment ...` notes --
// they must reach the rendered table, or the skip notice never reaches a human.
test('renderVerifyTable shows a pass row\'s non-empty detail in the Detail cell and leaves an empty one bare', () => {
  const note = 'ignored: skipped marker comment https://x/c1 by eve (NONE) — not an owner, member, or collaborator';
  const md = renderVerifyTable([
    { check: 'acceptance-labeling', result: 'pass', detail: note },
    { check: 'plans-ledger', result: 'pass', detail: '' },
  ]);
  const lines = md.split('\n');
  assert.strictEqual(lines.length, 4);
  assert.strictEqual(lines[2], `| acceptance-labeling | pass | ${note} |`);
  assert.strictEqual(lines[3], '| plans-ledger | pass |  |');
});

// A multi-line/pipe-containing detail (e.g. a raw multi-line git fatal
// error) is inserted verbatim into the wrap-up report per the spec -- an
// un-sanitized cell would corrupt the markdown table (record #900 fix
// round, I4).
test('renderVerifyTable sanitizes a multi-line/pipe-containing detail into a single safe cell', () => {
  const md = renderVerifyTable([
    { check: 'run-dir-archived', result: 'fail', detail: "git ls-files failed:\nfatal: not a | git repository\n(or any parent up to mount point /)" },
    { check: 'plans-ledger', result: 'unknown', detail: 'git status failed:\nfatal: some multi-line | error' },
  ]);
  const lines = md.split('\n');
  // header + separator + one line per row -- no extra lines from an embedded newline
  assert.strictEqual(lines.length, 4, `expected exactly 4 lines, got ${lines.length}:\n${md}`);
  for (const line of lines.slice(2)) {
    // every actual table row is exactly 3 pipe-delimited cells (4 pipe
    // characters: leading, two separators, trailing) once escaped
    // pipes are excluded -- an unescaped embedded '|' would add a
    // spurious 5th field.
    const unescaped = line.replace(/\\\|/g, '');
    assert.strictEqual((unescaped.match(/\|/g) || []).length, 4, `row has an unescaped '|' breaking its cell count: ${line}`);
  }
  assert.match(md, /git ls-files failed: fatal: not a \\\| git repository \(or any parent up to mount point \/\)/);
});

// Task 1's original version of this test asserted `rows` deepStrictEqual []
// on the premise that CHECKS was still empty at that point in the plan.
// Task 2 permanently registers real checks at module load (and Tasks 3-6
// register more), so "zero registered checks" is no longer a reachable state
// for this module in any test run — the assertion is rewritten to the
// structural invariant that survives every future check registration: one
// row per registered check, each with a valid result, and exitCode derived
// consistently from whether any row failed.
test('runVerify returns one row per registered check, each with a valid result', () => {
  const result = runVerify({ runDir: '/tmp/does-not-matter', base: 'main', deps: { git: () => '', gh: () => '' } });
  assert.ok(Array.isArray(result.rows));
  // At least the four checks Task 2 registers: plans-ledger, design-caches,
  // run-dir-archived, worktree-removed.
  assert.ok(result.rows.length >= 4);
  for (const row of result.rows) {
    assert.strictEqual(typeof row.check, 'string');
    assert.ok(['pass', 'fail', 'skip', 'unknown'].includes(row.result));
  }
  const expectedExit = result.rows.some((r) => r.result === 'fail') ? 3 : 0;
  assert.strictEqual(result.exitCode, expectedExit);
});

// AC1/AC2 fixture-level integration tests (record #900, Task 7). These call
// runVerify() with a real run-dir and assert on the literal exitCode. Helper
// fns writeSpecFile/writeExpectations (defined further down this file) are
// ordinary function declarations, hence hoisted, and are callable here.
//
// The brief's own transcribed AC1/AC2 code (task-7-brief.md) writes
// verify-expectations.json without deferring run-dir-archival, using
// originalPath (under .claude-tweaks/pipelines/{runId}) directly as runDir.
// Read against the real, current 'run-dir-archived' check (Task 2, unchanged
// since): that check independently re-derives originalPath from
// path.basename(runDir) and fails whenever it still exists on disk -- which
// it does here, since these fixtures create it and never archive it. Left
// as transcribed, that would make 'run-dir-archived' ALSO fail in both
// fixtures, alongside 'worktree-removed' in AC1 and contradicting AC2's "no
// fail rows" premise. Both fixtures below add `deferred: ['run-dir-archival']`
// to verify-expectations.json (the same real deferred-set mechanism
// 'design-caches'/'worktree-removed' already use, per Task 5) so
// 'run-dir-archived' skips instead of failing -- letting each fixture
// isolate exactly the one check under test, per AC1/AC2's literal wording.
test('AC1: fixture run-dir with one unexecuted approved action exits 3 naming that check; fixing it exits 0', () => {
  const runId = 'test-ac1-fixture-900';
  const originalPath = path.join(makeCleanRepoRoot(), '.claude-tweaks', 'pipelines', runId);
  // Simulate: everything else clean (run-dir-archival deferred to the parent
  // console, so that check doesn't also fail here), but the worktree row was
  // never removed.
  fs.mkdirSync(originalPath, { recursive: true });
  writeExpectations(originalPath, { version: 1, memory: [], upstream: [], deferred: ['run-dir-archival'] });
  const repoRoot = makeCleanRepoRoot();
  try {
    const fakeGitDirty = (args) => {
      if (args[0] === 'worktree') return `worktree /repo/.claude/worktrees/flow-${runId}\nbranch refs/heads/worktree-flow-${runId}\n\n`;
      return '';
    };
    const dirtyResult = runVerify({ runDir: originalPath, base: 'main', repoRoot, cwd: repoRoot, deps: { git: fakeGitDirty, gh: () => 'gh version 2.0.0' } });
    assert.strictEqual(dirtyResult.exitCode, 3);
    const failingRows = dirtyResult.rows.filter((r) => r.result === 'fail');
    assert.strictEqual(failingRows.length, 1, `expected exactly one failing check, got: ${failingRows.map((r) => r.check).join(', ')}`);
    assert.strictEqual(failingRows[0].check, 'worktree-removed');

    const fakeGitClean = () => '';
    const cleanResult = runVerify({ runDir: originalPath, base: 'main', repoRoot, cwd: repoRoot, deps: { git: fakeGitClean, gh: () => 'gh version 2.0.0' } });
    assert.strictEqual(cleanResult.exitCode, 0);
  } finally {
    fs.rmSync(originalPath, { recursive: true, force: true });
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

// #3373: a console that resolved the merge as `leave-open` leaves the PR open
// for a human, so the run dir and worktree legitimately remain -- both teardown
// checks render the pending-review skip instead of a fail.
const PENDING_REVIEW_DETAIL = 'pending-review — teardown follows the human merge';

function writeConsole(runDir, resolution) {
  fs.writeFileSync(path.join(runDir, 'console.json'), JSON.stringify({ resolved: true, merge: { resolution, reason: 'test' } }));
}

// Shared setup for the "teardown missing" cases: run dir present and the
// worktree still listed, with `prepare` deciding what console.json holds.
function verifyWithTeardownMissing(prepare) {
  const repoRoot = makeCleanRepoRoot();
  const runDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', '2026-01-01T000000-spec-3373');
  fs.mkdirSync(runDir, { recursive: true });
  prepare(runDir);
  const fakeGit = (args) => {
    if (args[0] === 'worktree') {
      return 'worktree /repo/.claude/worktrees/flow-spec-3373\nbranch refs/heads/worktree-flow-spec-3373\n\n';
    }
    return '';
  };
  try {
    return runVerify({ runDir, base: 'main', repoRoot, cwd: makeCleanRepoRoot(), deps: { git: fakeGit, gh: () => '' } });
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
}

test('#3373: run-dir-archived skips with the pending-review reason when console.json records leave-open and the original path is still present', () => {
  const result = verifyWithTeardownMissing((runDir) => writeConsole(runDir, 'leave-open'));
  const row = result.rows.find((r) => r.check === 'run-dir-archived');
  assert.strictEqual(row.result, 'skip');
  assert.strictEqual(row.detail, PENDING_REVIEW_DETAIL);
});

test('#3373: worktree-removed skips with the pending-review reason when console.json records leave-open and the worktree is still listed', () => {
  const result = verifyWithTeardownMissing((runDir) => writeConsole(runDir, 'leave-open'));
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'skip');
  assert.strictEqual(row.detail, PENDING_REVIEW_DETAIL);
});

test('#3373: leave-open still passes when teardown already happened', () => {
  const repoRoot = makeCleanRepoRoot();
  const runId = '2026-01-01T000000-spec-3373';
  const originalPath = path.join(repoRoot, '.claude-tweaks', 'pipelines', runId);
  const archivePath = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', runId);
  fs.mkdirSync(archivePath, { recursive: true });
  writeConsole(archivePath, 'leave-open');
  try {
    const result = runVerify({ runDir: archivePath, originalRunDir: originalPath, base: 'main', repoRoot, cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } });
    assert.strictEqual(result.rows.find((r) => r.check === 'run-dir-archived').result, 'pass');
    assert.strictEqual(result.rows.find((r) => r.check === 'worktree-removed').result, 'pass');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('#3373: merge resolution keeps run-dir-archived and worktree-removed failing when teardown is missing', () => {
  const result = verifyWithTeardownMissing((runDir) => writeConsole(runDir, 'merge'));
  assert.strictEqual(result.rows.find((r) => r.check === 'run-dir-archived').result, 'fail');
  assert.strictEqual(result.rows.find((r) => r.check === 'worktree-removed').result, 'fail');
  assert.strictEqual(result.exitCode, 3);
});

test('#3373: no console.json keeps both checks failing when teardown is missing', () => {
  const result = verifyWithTeardownMissing(() => {});
  assert.strictEqual(result.rows.find((r) => r.check === 'run-dir-archived').result, 'fail');
  assert.strictEqual(result.rows.find((r) => r.check === 'worktree-removed').result, 'fail');
});

test('#3373: malformed console.json keeps both checks failing', () => {
  const result = verifyWithTeardownMissing((runDir) => fs.writeFileSync(path.join(runDir, 'console.json'), '{not json'));
  assert.strictEqual(result.rows.find((r) => r.check === 'run-dir-archived').result, 'fail');
  assert.strictEqual(result.rows.find((r) => r.check === 'worktree-removed').result, 'fail');
});

test('#3373: a multi-spec parent run dir with a leave-open console.json keeps both checks failing', () => {
  const result = verifyWithTeardownMissing((runDir) => {
    writeConsole(runDir, 'leave-open');
    fs.writeFileSync(path.join(runDir, 'manifest.yml'), 'multispec:\n  specs: []\n');
  });
  assert.strictEqual(result.rows.find((r) => r.check === 'run-dir-archived').result, 'fail');
  assert.strictEqual(result.rows.find((r) => r.check === 'worktree-removed').result, 'fail');
});

test('#3373: leave-open does not excuse a missing archive path', () => {
  const repoRoot = makeCleanRepoRoot();
  const runId = '2026-01-01T000000-spec-3373';
  const originalPath = path.join(repoRoot, '.claude-tweaks', 'pipelines', runId);
  const consoleDir = makeTmpDir('verify-leave-open-archive-missing-');
  writeConsole(consoleDir, 'leave-open');
  try {
    const result = runVerify({ runDir: consoleDir, originalRunDir: originalPath, base: 'main', repoRoot, cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /archive path missing/);
  } finally {
    fs.rmSync(consoleDir, { recursive: true, force: true });
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('#3373: leave-open does not excuse an archived work/ dir that is not git-tracked', () => {
  const repoRoot = makeCleanRepoRoot();
  const runId = '2026-01-01T000000-spec-3373';
  const originalPath = path.join(repoRoot, '.claude-tweaks', 'pipelines', runId);
  const archivePath = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', runId);
  fs.mkdirSync(path.join(archivePath, 'work'), { recursive: true });
  writeConsole(archivePath, 'leave-open');
  try {
    const result = runVerify({ runDir: archivePath, originalRunDir: originalPath, base: 'main', repoRoot, cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /is not git-tracked/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('#3373 AC1: leave-open run exits 0 when every other check passes', () => {
  const runId = 'test-ac1-leave-open-3373';
  const repoRoot = makeCleanRepoRoot();
  const originalPath = path.join(repoRoot, '.claude-tweaks', 'pipelines', runId);
  fs.mkdirSync(originalPath, { recursive: true });
  writeExpectations(originalPath, { version: 1, memory: [], upstream: [] });
  writeConsole(originalPath, 'leave-open');
  try {
    const fakeGitDirty = (args) => {
      if (args[0] === 'worktree') return `worktree /repo/.claude/worktrees/flow-${runId}\nbranch refs/heads/worktree-flow-${runId}\n\n`;
      return '';
    };
    const result = runVerify({ runDir: originalPath, base: 'main', repoRoot, cwd: repoRoot, deps: { git: fakeGitDirty, gh: () => 'gh version 2.0.0' } });
    assert.strictEqual(result.exitCode, 0, `failing rows: ${result.rows.filter((r) => r.result === 'fail').map((r) => r.check).join(', ')}`);
    assert.strictEqual(result.rows.filter((r) => r.result === 'fail').length, 0);
    assert.strictEqual(result.rows.find((r) => r.check === 'run-dir-archived').result, 'skip');
    assert.strictEqual(result.rows.find((r) => r.check === 'worktree-removed').result, 'skip');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('AC2: gh absent renders acceptance-labeling unknown, exit code reflects only checks that ran', () => {
  const runId = 'test-ac2-fixture-900';
  const originalPath = path.join(makeCleanRepoRoot(), '.claude-tweaks', 'pipelines', runId);
  fs.mkdirSync(originalPath, { recursive: true });
  writeSpecFile(originalPath, '900', 900);
  writeExpectations(originalPath, { version: 1, memory: [], upstream: [], deferred: ['run-dir-archival'] });
  const repoRoot = makeCleanRepoRoot();
  try {
    const throwingGh = () => { throw new Error('command not found: gh'); };
    // carrier-commit's own textual match must pass via the branch log alone
    // here -- gh is entirely absent in this fixture, so carrier-commit's
    // ground-truth fallback (which also calls gh) would otherwise degrade
    // to a 'fail' row this test isn't exercising.
    const cleanGit = (args) => (args[0] === 'log' ? 'Fix wrap-up verify verb\n\nFixes #900\n' : '');
    const result = runVerify({ runDir: originalPath, base: 'main', repoRoot, cwd: repoRoot, deps: { git: cleanGit, gh: throwingGh } });
    const acceptanceRow = result.rows.find((r) => r.check === 'acceptance-labeling');
    assert.strictEqual(acceptanceRow.result, 'unknown');
    assert.match(acceptanceRow.detail, /gh absent/);
    // No 'fail' rows in this fixture -- exitCode reflects only what ran (0), unknown never blocks.
    const failingRows = result.rows.filter((r) => r.result === 'fail');
    assert.deepStrictEqual(failingRows, []);
    assert.strictEqual(result.exitCode, 0);
  } finally {
    fs.rmSync(originalPath, { recursive: true, force: true });
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

// #1841: a parent-resolution gather failure (GraphQL error, unresolvable
// owner/repo, an unparseable response) is a tooling gap, not a labeling
// mismatch -- it must render 'unknown', matching this file's other
// could-not-gather rows, and must never trip the overall exit-3 gate on its
// own (execution-and-verification.md's exit-3 rule only withholds closure on
// a real 'fail').
test('acceptance-labeling check renders unknown -- not fail -- when a parent-resolution gh call throws', () => {
  const runDir = makeTmpDir('verify-acceptance-parenterr-');
  const repoRoot = makeCleanRepoRoot();
  writePolicy(repoRoot, 'work-links: native\n');
  writeSpecFile(runDir, '900', 900);
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], deferred: ['run-dir-archival'] });
  const cleanGit = (args) => {
    if (args[0] === 'remote') return 'https://github.com/org/repo.git';
    // carrier-commit's own textual match must pass here so this fixture's
    // GraphQL-throwing gh fake (below) exercises acceptance-labeling's own
    // parent-resolution failure in isolation, never carrier-commit's
    // ground-truth fallback (which also calls gh api graphql).
    if (args[0] === 'log') return 'Fix wrap-up verify verb\n\nFixes #900\n';
    return '';
  };
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) throw new Error('gh: rate limited');
    return '';
  };
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: cleanGit, gh: fakeGh } });
    const row = result.rows.find((r) => r.check === 'acceptance-labeling');
    assert.strictEqual(row.result, 'unknown');
    assert.match(row.detail, /#900.*gh api graphql \(parent\) failed/);
    const failingRows = result.rows.filter((r) => r.result === 'fail');
    assert.deepStrictEqual(failingRows, [], `expected no fail rows, got: ${JSON.stringify(failingRows)}`);
    assert.strictEqual(result.exitCode, 0, 'a gather failure alone must not trip exit code 3');
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true });
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

// The 'runVerify returns one row per registered check' test further above
// re-derives its expected exitCode
// from the same rows array runVerify just returned, so it can't distinguish
// a bug in the exitCode derivation from correct behavior. This test pins the
// literal value: force
// one check to fail and assert exitCode === 3 as a hardcoded constant, proving
// the derivation actually produces 3 for a real fail case.
test('runVerify sets exitCode 3 when any check fails (forced-fail probe)', () => {
  const unregister = registerCheck('__test-exitcode-probe__', () => ({ result: 'fail', detail: 'forced' }));
  try {
    const runDir = makeTmpDir('verify-exitcode-probe-');
    const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
    assert.strictEqual(result.exitCode, 3);
  } finally {
    unregister();
  }
});

// plans-ledger/design-caches now scan `git status --porcelain` for untracked
// entries (record #900 fix round, C3) rather than slug-matching filenames --
// topic-slugged plan files (superpowers:writing-plans) essentially never
// share the run's own spec-identity slug, which made the old check vacuous.
// Every test below passes its own isolated repoRoot fixture, and asserts on
// the exact args/cwd `deps.git` was called with, to prove the check
// genuinely calls out to git status rather than falling back to some other
// (still-vacuous) heuristic.

test('plans-ledger check passes when git status reports no untracked entries and no sdd leftovers', () => {
  const runDir = makeTmpDir('verify-plans-ledger-clean-');
  const repoRoot = makeCleanRepoRoot();
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'pass');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('plans-ledger check fails when git status reports an untracked plan file, naming it', () => {
  const runDir = makeTmpDir('verify-plans-ledger-dirty-');
  const repoRoot = makeCleanRepoRoot();
  const calls = [];
  const fakeGit = (args, cwd) => {
    calls.push({ args, cwd });
    if (args[1] === 'status') return '?? docs/superpowers/plans/2099-01-01-some-topic.md\0';
    return '';
  };
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: fakeGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /2099-01-01-some-topic\.md/);
    const statusCall = calls.find((c) => c.args[1] === 'status');
    // '-uall' (not the default '-uno'): a wholly-untracked directory must
    // report each file individually, never collapse to one '?? {dir}/' line
    // the suffix/name filters could never match (record #900 whole-branch
    // re-review, finding #2).
    assert.deepStrictEqual(statusCall.args, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '-uall', '--', 'docs/superpowers/plans', 'docs/plans']);
    assert.strictEqual(statusCall.cwd, repoRoot, 'git status must run against cwd (the isolated fixture), not process.cwd()');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('plans-ledger check fails when a .superpowers/sdd/ leftover directory is present, naming it', () => {
  const runDir = makeTmpDir('verify-plans-ledger-sdd-');
  const repoRoot = makeCleanRepoRoot();
  const sddDir = path.join(repoRoot, '.superpowers', 'sdd', '2026-08-21-some-topic');
  fs.mkdirSync(sddDir, { recursive: true });
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /2026-08-21-some-topic/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

// ---- plans-ledger: "found, not owned" scoping (#2552 AC4) ----
//
// A gitignored .superpowers/sdd/*-archive leftover (or an untracked plan
// file) that predates this run's own run-dir creation was left by an
// earlier/concurrent session, never referenced by this run -- it is
// reported as informational ('skip'), not attributed to this run as a
// 'fail'.

test('plans-ledger check reports "found, not owned" (skip) for a .superpowers/sdd/ leftover that predates this run\'s own run dir', () => {
  const repoRoot = makeCleanRepoRoot();
  const oldSddDir = path.join(repoRoot, '.superpowers', 'sdd', '2020-01-01-ancient-topic');
  fs.mkdirSync(oldSddDir, { recursive: true });
  busyWaitMs(10);
  const runDir = makeTmpDir('verify-plans-ledger-not-owned-');
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'skip');
    assert.match(row.detail, /found, not owned/);
    assert.match(row.detail, /2020-01-01-ancient-topic/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(runDir, { recursive: true, force: true });
  }
});

test('plans-ledger check fails on a leftover newer than the run dir, naming it, without letting an older not-owned leftover mask it', () => {
  const repoRoot = makeCleanRepoRoot();
  const oldSddDir = path.join(repoRoot, '.superpowers', 'sdd', '2020-01-01-ancient-topic');
  fs.mkdirSync(oldSddDir, { recursive: true });
  busyWaitMs(10);
  const runDir = makeTmpDir('verify-plans-ledger-mixed-');
  busyWaitMs(10);
  const newSddDir = path.join(repoRoot, '.superpowers', 'sdd', '2026-08-21-fresh-topic');
  fs.mkdirSync(newSddDir, { recursive: true });
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /2026-08-21-fresh-topic/);
    assert.doesNotMatch(row.detail, /2020-01-01-ancient-topic/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(runDir, { recursive: true, force: true });
  }
});

test('design-caches check passes when cache dir does not exist', () => {
  const runDir = makeTmpDir('verify-design-caches-clean-');
  const repoRoot = makeCleanRepoRoot();
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'design-caches');
    assert.strictEqual(row.result, 'pass');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('design-caches check fails when an untracked *-audit.json cache file remains', () => {
  const runDir = makeTmpDir('verify-design-caches-dirty-');
  const repoRoot = makeCleanRepoRoot();
  fs.mkdirSync(path.join(repoRoot, 'docs', 'plans'), { recursive: true });
  const fakeGit = (args) => {
    if (args[1] === 'status') return '?? docs/plans/some-topic-audit.json\0';
    return '';
  };
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: fakeGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'design-caches');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /some-topic-audit\.json/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('design-caches check does not fail on a TRACKED file matching a cache suffix (only untracked counts)', () => {
  const runDir = makeTmpDir('verify-design-caches-tracked-');
  const repoRoot = makeCleanRepoRoot();
  fs.mkdirSync(path.join(repoRoot, 'docs', 'plans'), { recursive: true });
  // git status --porcelain never reports a clean, committed file at all --
  // so an empty status output (no '??' line) is exactly what a tracked
  // cache-suffixed file looks like to this check.
  const fakeGit = (args) => (args[1] === 'status' ? '' : '');
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: fakeGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'design-caches');
    assert.strictEqual(row.result, 'pass');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('run-dir-archived check fails when original path still exists', () => {
  const repoRoot = makeCleanRepoRoot();
  const pipelinesDir = path.join(repoRoot, '.claude-tweaks', 'pipelines');
  const runId = 'test-verify-archived-fail-900';
  const originalPath = path.join(pipelinesDir, runId);
  fs.mkdirSync(originalPath, { recursive: true });
  try {
    const result = runVerify({ runDir: originalPath, base: 'main', repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'fail');
  } finally {
    fs.rmSync(originalPath, { recursive: true, force: true });
  }
});

test('run-dir-archived check passes when original gone and archive exists with no work/ dir', () => {
  const runId = 'test-verify-archived-pass-900';
  const repoRoot = makeCleanRepoRoot();
  const archivePath = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', runId);
  fs.mkdirSync(archivePath, { recursive: true });
  try {
    const result = runVerify({
      runDir: path.join(repoRoot, '.claude-tweaks', 'pipelines', runId),
      base: 'main', repoRoot, deps: { git: () => '', gh: () => '' },
    });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'pass');
  } finally {
    fs.rmSync(archivePath, { recursive: true, force: true });
  }
});

test('worktree-removed check fails when a matching worktree is still listed', () => {
  const fakeGit = (args) => {
    if (args[0] === 'worktree') {
      return 'worktree /repo/.claude/worktrees/flow-spec-900\nbranch refs/heads/worktree-flow-spec-900\n\n';
    }
    return '';
  };
  const result = runVerify({ runDir: '/tmp/2026-01-01T000000-spec-900', base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'fail');
});

test('worktree-removed check passes when no matching worktree is listed', () => {
  const fakeGit = (args) => (args[0] === 'worktree' ? '' : '');
  const result = runVerify({ runDir: '/tmp/2026-01-01T000000-spec-900', base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'pass');
});

test('#3023: worktree-removed fails when the run\'s worktree is unlisted but its directory still exists on disk', () => {
  const runDir = path.join(makeTmpDir('verify-wt-'), '2026-01-01T000000-spec-901');
  const wtDir = makeTmpDir('verify-wt-dir-');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'closed', worktree: wtDir }));
  const result = runVerify({ runDir, base: 'main', repoRoot: makeCleanRepoRoot(), cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'fail');
  assert.ok(row.detail.includes(wtDir), `detail must name the path, got: ${row.detail}`);
});

test('#3023: worktree-removed passes when the worktree is unlisted and its directory is gone', () => {
  const runDir = path.join(makeTmpDir('verify-wt-'), '2026-01-01T000000-spec-902');
  const wtDir = path.join(makeTmpDir('verify-wt-gone-'), 'never-created');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'closed', worktree: wtDir }));
  const result = runVerify({ runDir, base: 'main', repoRoot: makeCleanRepoRoot(), cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'pass');
});

test('#3023: worktree-removed keeps list-only behavior when run-state.json records no worktree', () => {
  const runDir = path.join(makeTmpDir('verify-wt-'), '2026-01-01T000000-spec-903');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'closed' }));
  const result = runVerify({ runDir, base: 'main', repoRoot: makeCleanRepoRoot(), cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'pass');
});

test('#3023: worktree-removed reads a multi-spec run\'s worktree path from the parent run-state.json', () => {
  const parent = path.join(makeTmpDir('verify-wt-'), '2026-01-01T000000-spec-904-905');
  const specDir = path.join(parent, 'spec-904');
  const wtDir = makeTmpDir('verify-wt-dir-');
  fs.mkdirSync(specDir, { recursive: true });
  fs.writeFileSync(path.join(parent, 'run-state.json'), JSON.stringify({ status: 'closed', worktree: wtDir }));
  fs.writeFileSync(path.join(specDir, 'run-state.json'), JSON.stringify({ status: 'closed' }));
  const result = runVerify({ runDir: specDir, base: 'main', repoRoot: makeCleanRepoRoot(), cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'fail');
  assert.ok(row.detail.includes(wtDir));
});

// #3023 (final review F1): every sanctioned removal path closes the run
// first, and the close nulls `worktree` -- so the on-disk check must still
// see the path after a REAL closeRunState, not only a hand-written state.
test('#3023: worktree-removed still fails after a real closeRunState nulled run-state.json\'s worktree, and passes once the directory is gone', () => {
  const { closeRunState } = require('../../../plugin/bin/lib/hooks/close-run-state');
  const runDir = path.join(makeTmpDir('verify-wt-'), '2026-01-01T000000-spec-906');
  const wtDir = makeTmpDir('verify-wt-dir-');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active', worktree: wtDir, sessionId: 's-3023' }));
  const closed = closeRunState(runDir, { explicit: true, callerIdentity: { sessionId: 's-3023' }, checkLiveWorktree: false });
  assert.strictEqual(closed.status, 'closed');
  assert.strictEqual(closed.writeOk, true);
  const after = JSON.parse(fs.readFileSync(path.join(runDir, 'run-state.json'), 'utf8'));
  assert.strictEqual(after.worktree, null);
  const verify = () => runVerify({ runDir, base: 'main', repoRoot: makeCleanRepoRoot(), cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } })
    .rows.find((r) => r.check === 'worktree-removed');
  const present = verify();
  assert.strictEqual(present.result, 'fail');
  assert.ok(present.detail.includes(wtDir), `detail must name the path, got: ${present.detail}`);
  fs.rmSync(wtDir, { recursive: true, force: true });
  assert.strictEqual(verify().result, 'pass');
});

test('#3023: worktree-removed reads a closed multi-spec parent\'s worktreeAtClose when neither side still carries worktree', () => {
  const parent = path.join(makeTmpDir('verify-wt-'), '2026-01-01T000000-spec-907-908');
  const specDir = path.join(parent, 'spec-907');
  const wtDir = makeTmpDir('verify-wt-dir-');
  fs.mkdirSync(specDir, { recursive: true });
  fs.writeFileSync(path.join(parent, 'run-state.json'), JSON.stringify({ status: 'clean', worktree: null, worktreeAtClose: wtDir }));
  fs.writeFileSync(path.join(specDir, 'run-state.json'), JSON.stringify({ status: 'clean', worktree: null }));
  const result = runVerify({ runDir: specDir, base: 'main', repoRoot: makeCleanRepoRoot(), cwd: makeCleanRepoRoot(), deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'fail');
  assert.ok(row.detail.includes(wtDir));
});

// ---- multi-spec spec-{N}/ subdirectory resolution (record #900 fix round, C2/I2) ----
//
// A multi-spec `/flow` run exports the per-spec `spec-{N}/` subdirectory as
// `$PIPELINE_RUN_DIR`, while the worktree/branch and the archived layout are
// both named from the PARENT run's id, never the bare 'spec-{N}' leaf. The
// tests below prove the corrected resolution against that shape, and
// (worktree-removed) prove the OLD (pre-fix) logic would have wrongly
// reported 'pass' by asserting the failure directly against the same
// fixture shape the live whole-branch review hit.

test('worktree-removed check fails when the worktree/branch are named from the PARENT run id (multi-spec spec-{N}/ subdirectory)', () => {
  const parentId = '2026-08-21T075329-spec-343-900';
  const runDir = path.join(os.tmpdir(), parentId, 'spec-900');
  const fakeGit = (args) => {
    if (args[0] === 'worktree') {
      return 'worktree /repo/.claude/worktrees/flow-spec-343-900\nbranch refs/heads/worktree-flow-spec-343-900\n\n';
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  // Old (pre-fix) behavior: specSlugFromRunDir('spec-900') === 'spec-900',
  // which is not a substring of the worktree path/branch
  // ('flow-spec-343-900'/'worktree-flow-spec-343-900') -- match() would
  // find nothing and this row would wrongly report 'pass' even though the
  // worktree is still live. The fix derives the slug from the PARENT run id
  // ('spec-343-900') instead, which IS a substring, so this must fail.
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /flow-spec-343-900/);
});

test('run-dir-archived check passes when the archived copy is nested at archive/{parent}/spec-{N}/work/, tracked', () => {
  const parentId = 'test-archived-parent-900';
  const repoRoot = makeCleanRepoRoot();
  const runDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', parentId, 'spec-900');
  const archiveSpecDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', parentId, 'spec-900');
  const archivedWork = path.join(archiveSpecDir, 'work');
  fs.mkdirSync(archivedWork, { recursive: true });
  const fakeGit = (args) => (args[0] === 'ls-files' ? `${path.join(archivedWork, '900-spec.md')}\n` : '');
  try {
    const result = runVerify({ runDir, originalRunDir: runDir, base: 'main', repoRoot, deps: { git: fakeGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'pass');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('run-dir-archived check fails naming the original path when it is still present (multi-spec subdirectory)', () => {
  const parentId = 'test-archived-parent-901';
  const repoRoot = makeCleanRepoRoot();
  const runDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', parentId, 'spec-900');
  fs.mkdirSync(runDir, { recursive: true });
  try {
    const result = runVerify({ runDir, originalRunDir: runDir, base: 'main', repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /original path still present/);
    assert.match(row.detail, /spec-900/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('run-dir-archived check fails naming the correct NESTED archive path when it is missing (multi-spec subdirectory)', () => {
  const parentId = 'test-archived-parent-902';
  const repoRoot = makeCleanRepoRoot();
  // Original path does not exist (already "moved") but nothing was placed at
  // the correctly-nested archive path -- this must name the nested path
  // (archive/{parent}/spec-900), not a flattened archive/spec-900.
  const runDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', parentId, 'spec-900');
  try {
    const result = runVerify({ runDir, originalRunDir: runDir, base: 'main', repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /archive path missing/);
    const expectedArchivePath = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', parentId, 'spec-900');
    assert.match(row.detail, new RegExp(expectedArchivePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('run-dir-archived check still behaves as before for a single-spec (non-subdirectory) run dir (regression)', () => {
  const runId = 'test-archived-singlespec-900';
  const repoRoot = makeCleanRepoRoot();
  const archivePath = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', runId);
  fs.mkdirSync(archivePath, { recursive: true });
  try {
    const result = runVerify({
      runDir: path.join(repoRoot, '.claude-tweaks', 'pipelines', runId),
      base: 'main', repoRoot, deps: { git: () => '', gh: () => '' },
    });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'pass');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

// ---- resolveArchivedRunDir: real (ISO-timestamped) run ids (record #900
// whole-branch re-review, finding #1 -- Critical regression) ----
//
// archive-merged.js's archiveRunDir() archives to
// `archive/{path.basename(runDir)}` -- the FULL basename, ISO timestamp
// included. The fix-round's first pass built archiveRelativeId on top of
// runIdFromRunDir, which STRIPS that timestamp (correct for
// specSlugFromRunDir's worktree/branch substring matching, wrong here) --
// every real run id is timestamped, so that version could never locate any
// real archived run. Every prior archive-path test in this file used a
// timestamp-free parentId ('test-archived-parent-900', etc.), which never
// exercises the strip regex at all and masked the bug completely -- these
// tests use realistic timestamped ids specifically to close that gap.
test('resolveArchivedRunDir finds a real (ISO-timestamped) single-spec archived run', () => {
  const runId = '2026-01-01T000000-spec-18';
  const repoRoot = makeCleanRepoRoot();
  const archivePath = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', runId);
  fs.mkdirSync(archivePath, { recursive: true });
  try {
    const runDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', runId);
    const resolved = resolveArchivedRunDir(runDir, repoRoot);
    assert.strictEqual(resolved, archivePath, `expected the timestamped archive path, got: ${resolved}`);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('resolveArchivedRunDir finds a real (ISO-timestamped) multi-spec spec-{N}/ archived run, nested under the parent id', () => {
  const parentId = '2026-01-01T000000-spec-1-2';
  const repoRoot = makeCleanRepoRoot();
  const archiveSpecDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', parentId, 'spec-2');
  fs.mkdirSync(archiveSpecDir, { recursive: true });
  try {
    const runDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', parentId, 'spec-2');
    const resolved = resolveArchivedRunDir(runDir, repoRoot);
    assert.strictEqual(resolved, archiveSpecDir, `expected the nested timestamped archive path, got: ${resolved}`);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('run-dir-archived check passes for a real (ISO-timestamped) single-spec run once correctly archived', () => {
  const runId = '2026-01-01T000000-spec-19';
  const repoRoot = makeCleanRepoRoot();
  const archivePath = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', runId);
  fs.mkdirSync(archivePath, { recursive: true });
  try {
    const runDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', runId);
    const result = runVerify({ runDir: archivePath, originalRunDir: runDir, base: 'main', repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'pass', row.detail);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

// ---- run-dir-archived: invoked already pointed at the archive path (#2552
// AC1) ----
//
// Before the fix, this invocation shape had no way to pass: `originalRunDir`
// (the raw --run-dir CLI arg, never auto-substituted by resolveArchivedRunDir)
// equaled the archive path itself, so `fs.existsSync(originalPath)` was true
// and the check reported "original path still present" -- misreading the
// archive copy as the not-yet-archived original.

test('run-dir-archived check passes when --run-dir is pointed directly at the already-archived path (#2552 AC1)', () => {
  const runId = '2026-01-01T000000-spec-20';
  const repoRoot = makeCleanRepoRoot();
  const archivePath = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', runId);
  fs.mkdirSync(archivePath, { recursive: true });
  try {
    // Both runDir and originalRunDir are the archive path itself -- the
    // shape wrap-up-engine.js verify's CLI entry produces when --run-dir
    // names the post-archival path directly (resolveArchivedRunDir is a
    // no-op there, since the given path already exists).
    const result = runVerify({ runDir: archivePath, originalRunDir: archivePath, base: 'main', repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'pass', row.detail);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('run-dir-archived check passes when --run-dir is pointed at the archived path for a multi-spec spec-{N}/ subdirectory (#2552 AC1, nested shape)', () => {
  const parentId = 'test-archived-parent-903';
  const repoRoot = makeCleanRepoRoot();
  const archiveSpecDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', 'archive', parentId, 'spec-900');
  fs.mkdirSync(archiveSpecDir, { recursive: true });
  try {
    const result = runVerify({ runDir: archiveSpecDir, originalRunDir: archiveSpecDir, base: 'main', repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'run-dir-archived');
    assert.strictEqual(row.result, 'pass', row.detail);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

// ---- plans-ledger / design-caches: '-uall' collapsed-directory fix and
// dotfile exclusion (record #900 whole-branch re-review, findings #2/#4) ----

test('design-caches check catches an untracked *-audit.json inside a WHOLLY-untracked docs/plans/ directory (real git, no fake)', () => {
  // A real git repo, not a fake `deps.git`: the default `-uno` porcelain
  // mode collapses an entirely-untracked directory to one '?? docs/plans/'
  // line, which the suffix filter can never match -- '-uall' must be what
  // actually prevents that collapse, so this proves it against real git
  // output rather than a hand-written fixture that could just as easily
  // encode the wrong (collapsed) shape.
  const repo = trackTmp(gitRepo());
  try {
    fs.mkdirSync(path.join(repo, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'plans', 'some-topic-audit.json'), '{}');
    const realGit = (args, cwd) => realExecFileSync('git', args, { cwd, encoding: 'utf8' });
    const runDir = makeTmpDir('verify-design-caches-realgit-');
    const result = runVerify({ runDir, base: 'main', repoRoot: repo, cwd: repo, deps: { git: realGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'design-caches');
    assert.strictEqual(row.result, 'fail', row.detail);
    assert.match(row.detail, /some-topic-audit\.json/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

// ---- #3651 AC1.1: non-ASCII leftover names are read raw from `status -z` ----
//
// Without `-z` git C-quotes a non-ASCII name ("caf\303\251-ledger.md"), so the
// detail named a path no file has and the design-caches suffix filter saw a
// quote-terminated string. `core.quotepath true` is set explicitly in the
// fixture so a machine whose global config says `false` cannot make these
// pass vacuously.
function nonAsciiRepo() {
  const repo = trackTmp(gitRepo());
  realExecFileSync('git', ['config', 'core.quotepath', 'true'], { cwd: repo });
  return repo;
}

test('AC1.1: plans-ledger names an untracked docs/plans/café.md raw', () => {
  const repo = nonAsciiRepo();
  const runDir = makeTmpDir('verify-plans-ledger-nonascii-');
  busyWaitMs(10);
  try {
    fs.mkdirSync(path.join(repo, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'plans', 'café-ledger.md'), 'x');
    const realGit = (args, cwd) => realExecFileSync('git', args, { cwd, encoding: 'utf8' });
    const result = runVerify({ runDir, base: 'main', repoRoot: repo, cwd: repo, deps: { git: realGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'fail', row.detail);
    assert.ok(row.detail.includes('docs/plans/café-ledger.md'), row.detail);
    assert.ok(!row.detail.includes('\\303'), `C-quoted form leaked: ${row.detail}`);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(runDir, { recursive: true, force: true });
  }
});

test('AC1.1: design-caches flags an untracked docs/plans/café-audit.json', () => {
  const repo = nonAsciiRepo();
  const runDir = makeTmpDir('verify-design-caches-nonascii-');
  try {
    fs.mkdirSync(path.join(repo, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'plans', 'café-audit.json'), '{}');
    const realGit = (args, cwd) => realExecFileSync('git', args, { cwd, encoding: 'utf8' });
    const result = runVerify({ runDir, base: 'main', repoRoot: repo, cwd: repo, deps: { git: realGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'design-caches');
    assert.strictEqual(row.result, 'fail', row.detail);
    assert.ok(row.detail.includes('café-audit.json'), row.detail);
    assert.ok(!row.detail.includes('\\303'), `C-quoted form leaked: ${row.detail}`);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(runDir, { recursive: true, force: true });
  }
});

test('plans-ledger / design-caches ignore tracked-modification and rename records in -z status output (only ?? counts)', () => {
  const runDir = makeTmpDir('verify-status-z-nonuntracked-');
  const repoRoot = makeCleanRepoRoot();
  fs.mkdirSync(path.join(repoRoot, 'docs', 'plans'), { recursive: true });
  // " M" modified, "R " rename (new path first, original as its own NUL token),
  // then one real untracked cache file after them: the rename's trailing
  // original-path token must not be misread as a record of its own.
  const fakeGit = (args) => (args[1] === 'status'
    ? ' M docs/plans/tracked-audit.json\0R  docs/plans/new-audit.json\0docs/plans/old-audit.json\0?? docs/plans/fresh-audit.json\0'
    : '');
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: fakeGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'design-caches');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /1 cache file\(s\) remain: docs\/plans\/fresh-audit\.json$/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('plans-ledger check does not count .superpowers/sdd/.gitignore itself as a leftover', () => {
  const runDir = makeTmpDir('verify-plans-ledger-sdd-gitignore-only-');
  const repoRoot = makeCleanRepoRoot();
  const sddDir = path.join(repoRoot, '.superpowers', 'sdd');
  fs.mkdirSync(sddDir, { recursive: true });
  fs.writeFileSync(path.join(sddDir, '.gitignore'), '*\n');
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'pass', row.detail);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('plans-ledger check scans `cwd`, not `repoRoot`, for untracked plan-file leftovers', () => {
  const cwd = makeTmpDir('verify-plans-ledger-cwd-clean-');
  const repoRoot = makeTmpDir('verify-plans-ledger-cwd-reporoot-dirty-');
  const calls = [];
  const fakeGit = (args, dir) => {
    calls.push({ args, dir });
    if (args[1] === 'status' && dir === repoRoot) return '?? docs/superpowers/plans/leftover-at-reporoot.md\0';
    return '';
  };
  try {
    const result = runVerify({ runDir: '/tmp/verify-cwd-scoping-does-not-matter', base: 'main', repoRoot, cwd, deps: { git: fakeGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'pass', row.detail);
    const statusCall = calls.find((c) => c.args[1] === 'status');
    assert.strictEqual(statusCall.dir, cwd, 'plans-ledger must scan cwd, not repoRoot');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('design-caches check scans `cwd`, not `repoRoot`, for untracked cache-file leftovers', () => {
  const cwd = makeTmpDir('verify-design-caches-cwd-dirty-');
  const repoRoot = makeTmpDir('verify-design-caches-cwd-reporoot-clean-');
  fs.mkdirSync(path.join(cwd, 'docs', 'plans'), { recursive: true });
  const calls = [];
  const fakeGit = (args, dir) => {
    calls.push({ args, dir });
    if (args[1] === 'status' && dir === cwd) return '?? docs/plans/some-topic-audit.json\0';
    return '';
  };
  try {
    const result = runVerify({ runDir: '/tmp/verify-cwd-scoping-does-not-matter', base: 'main', repoRoot, cwd, deps: { git: fakeGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'design-caches');
    assert.strictEqual(row.result, 'fail', row.detail);
    assert.match(row.detail, /some-topic-audit\.json/);
    // plans-ledger (registered before design-caches) also issues a `status`
    // call in this same runVerify(), so a bare args[1] === 'status' find()
    // would silently grab its call instead -- design-caches's own status
    // call has a single `docs/plans` pathspec (7 args); plans-ledger's has
    // two pathspecs (8 args). Match on length to target design-caches alone.
    const statusCall = calls.find((c) => c.args[1] === 'status' && c.args.length === 7);
    assert.strictEqual(statusCall.dir, cwd, 'design-caches must scan cwd, not repoRoot');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('AC1 (live git): a plans-ledger leftover created in a worktree is caught by a verify run invoked from that same worktree, and is invisible from the main checkout', () => {
  const main = trackTmp(gitRepo());
  const wt = trackTmp(linkedWorktreeOf(main));
  trackTmp(path.dirname(wt)); // linkedWorktreeOf's ct-wtd-parent-* dir
  try {
    const realGit = (args, cwd) => realExecFileSync('git', args, { cwd, encoding: 'utf8' });
    // #3168: create the run dir before the leftover, with a real mtime margin
    // -- the plans-ledger check treats an artifact older than the run dir as
    // not owned ('skip'), and APFS's nanosecond mtimes make the reverse order
    // fail deterministically on macOS.
    const runDir = makeTmpDir('verify-ac1-livewt-');
    busyWaitMs(10);
    const plansDir = path.join(wt, 'docs', 'superpowers', 'plans');
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(path.join(plansDir, '2026-09-02-leftover-plan.md'), '# leftover\n');

    // Sanity check first: the main checkout's own git status must not see
    // the worktree-local leftover at all -- proving the pre-fix repoRoot-only
    // scan really was structurally blind to it, not just untested.
    const mainStatus = realGit(['status', '--porcelain=v1', '-uall', '--', 'docs/superpowers/plans', 'docs/plans'], main);
    assert.strictEqual(mainStatus.trim(), '', 'sanity: the main checkout must not see the worktree-local leftover');

    const result = runVerify({ runDir, base: 'main', repoRoot: main, cwd: wt, deps: { git: realGit, gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'plans-ledger');
    assert.strictEqual(row.result, 'fail', row.detail);
    assert.match(row.detail, /2026-09-02-leftover-plan\.md/);
  } finally {
    fs.rmSync(wt, { recursive: true, force: true });
    fs.rmSync(main, { recursive: true, force: true });
  }
});

function writeSpecFile(runDir, specId, record) {
  const workDir = path.join(runDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(workDir, `${specId}-spec.md`), `---\nrecord: ${record}\n---\n# ${specId}: title\n`);
}

test('carrier-commit check passes when a Fixes #{n} commit exists in range for every resolved issue', () => {
  const runDir = makeTmpDir('verify-carrier-pass-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = (args) => (args[0] === 'log' ? 'Fix wrap-up verify verb\n\nFixes #900\n' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass');
});

test('carrier-commit check fails when no matching commit exists for a resolved issue', () => {
  const runDir = makeTmpDir('verify-carrier-fail-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = () => '';
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /900/);
});

test('carrier-commit check skips when no resolved issues found (conversation-based work)', () => {
  const runDir = makeTmpDir('verify-carrier-skip-');
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'skip');
});

// ---- resolvedIssueNumbers' verify-expectations.json `issues` fallback (#1223) ----
//
// No materialized header under work/ -- a current-branch (non-materialized) record run.
// review-console.md's step 11 now populates `issues` in this case; these tests pin the
// read side (resolvedIssueNumbers) actually consuming it, no longer dead code.

test('carrier-commit check resolves issue numbers from verify-expectations.json issues key when no materialized header exists', () => {
  const runDir = makeTmpDir('verify-carrier-expissues-pass-');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], issues: [900] });
  const fakeGit = (args) => (args[0] === 'log' ? 'Fix wrap-up verify verb\n\nFixes #900\n' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass');
});

test('carrier-commit check fails naming the issue when resolved via expectations issues key and no carrier commit exists', () => {
  const runDir = makeTmpDir('verify-carrier-expissues-fail-');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], issues: [900] });
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /900/);
});

test('carrier-commit check prefers a materialized header over expectations issues when both are present', () => {
  const runDir = makeTmpDir('verify-carrier-header-priority-');
  writeSpecFile(runDir, '901', 901);
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], issues: [900] });
  const fakeGit = (args) => (args[0] === 'log' ? 'Fix wrap-up verify verb\n\nFixes #901\n' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass', row.detail);
});

// ---- #3365: resolvedIssueNumbers reads the worktree mirror ----
//
// The materialized header is committed in the worktree only, so a
// main-checkout run dir has no work/ before merge. These fixtures put the run
// dir under a real `.claude-tweaks/pipelines/{run-id}` path (worktreeMirror
// keys on that segment) and the header only under the worktree's mirror.

const mirrorRoots = [];
test.after(() => {
  for (const root of mirrorRoots) fs.rmSync(root, { recursive: true, force: true });
});

function mirrorFixture({ runId = '2026-10-17T075913-spec-3337', specSubdir = null, record = 3337, state }) {
  const root = makeTmpDir('verify-mirror-');
  mirrorRoots.push(root);
  const parentDir = path.join(root, 'main', '.claude-tweaks', 'pipelines', runId);
  const runDir = specSubdir ? path.join(parentDir, specSubdir) : parentDir;
  fs.mkdirSync(runDir, { recursive: true });
  const wtDir = path.join(root, 'wt');
  const mirrorWork = specSubdir
    ? path.join(wtDir, '.claude-tweaks', 'pipelines', runId, specSubdir, 'work')
    : path.join(wtDir, '.claude-tweaks', 'pipelines', runId, 'work');
  fs.mkdirSync(mirrorWork, { recursive: true });
  if (record !== null) {
    fs.writeFileSync(path.join(mirrorWork, `${record}-spec.md`), `---\nrecord: ${record}\n---\n# ${record}: title\n`);
  }
  fs.writeFileSync(path.join(parentDir, 'run-state.json'), JSON.stringify(state(wtDir)));
  if (specSubdir) fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active' }));
  return { root, runDir, wtDir };
}

test('#3365: resolvedIssueNumbers resolves a record from the worktree mirror when the run dir has no work/', () => {
  const { runDir } = mirrorFixture({ state: (wt) => ({ status: 'active', worktree: wt }) });
  assert.deepStrictEqual(resolvedIssueNumbers(runDir), [3337]);
});

test('#3365: resolvedIssueNumbers still falls back to expectations issues when neither location has a header', () => {
  const { runDir } = mirrorFixture({ record: null, state: (wt) => ({ status: 'active', worktree: wt }) });
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], issues: [900] });
  assert.deepStrictEqual(resolvedIssueNumbers(runDir), [900]);
});

test('#3365: resolvedIssueNumbers reads worktreeAtClose when a closed run nulled worktree', () => {
  const { runDir } = mirrorFixture({ state: (wt) => ({ status: 'closed', worktree: null, worktreeAtClose: wt }) });
  assert.deepStrictEqual(resolvedIssueNumbers(runDir), [3337]);
});

test('#3365: a multi-spec spec-{N}/ run dir inherits the parent run-state worktree for the mirror read', () => {
  const { runDir } = mirrorFixture({ specSubdir: 'spec-3337', state: (wt) => ({ status: 'active', worktree: wt }) });
  assert.deepStrictEqual(resolvedIssueNumbers(runDir), [3337]);
});

test('#3365: a closed multi-spec spec-{N}/ dir reads the parent worktreeAtClose for the mirror read', () => {
  const { runDir } = mirrorFixture({ specSubdir: 'spec-3337', state: (wt) => ({ status: 'closed', worktree: null, worktreeAtClose: wt }) });
  assert.deepStrictEqual(resolvedIssueNumbers(runDir), [3337]);
});

test('#3365: a parent run dir with only a manifest does not treat manifest ids as resolved records (Ruling R1)', () => {
  const { runDir, wtDir } = mirrorFixture({ record: null, state: (wt) => ({ status: 'active', worktree: wt }) });
  fs.writeFileSync(path.join(runDir, 'manifest.yml'), 'multispec:\n  parent: 3300\n  specs:\n    - id: 3337\n      status: not-run\n      subdir: spec-3337/\n');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], issues: [41] });
  // Precondition: this fixture must actually reach the manifest rung of
  // resolveRecords — otherwise the assertion below would pass regardless of
  // whether resolvedIssueNumbers' closingRecords call is even present
  // (a manifest with no `parent:` line fails to parse and resolveRecords
  // never gets past 'unavailable', making the whole test non-discriminating).
  const precondition = resolveRecords(
    { readdir: (p) => { try { return fs.readdirSync(p); } catch { return []; } }, readFile: (p) => fs.readFileSync(p, 'utf8') },
    runDir,
    wtDir,
  );
  assert.strictEqual(precondition.source, 'manifest', 'fixture does not reach the manifest rung — test would be non-discriminating');
  // #4108: the manifest rung's [] is a decision (close nothing), so the
  // expectations file's issues are not consulted.
  assert.deepStrictEqual(resolvedIssueNumbers(runDir), []);
});

const FS_RECORD_DEPS = { readdir: (p) => { try { return fs.readdirSync(p); } catch { return []; } }, readFile: (p) => fs.readFileSync(p, 'utf8') };

test('#4108: an unavailable resolution (closingRecords null) falls through to verify-expectations.json issues', () => {
  const runDir = makeTmpDir('verify-unavailable-fallthrough-');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], issues: [41] });
  assert.strictEqual(resolveRecords(FS_RECORD_DEPS, runDir, null).source, 'unavailable');
  assert.deepStrictEqual(resolvedIssueNumbers(runDir), [41]);
});

test('#4108: a config-rung (express) run reads closingRecords\' [] as close-nothing, not as a fall-through to verify-expectations.json issues', () => {
  const runDir = makeTmpDir('verify-config-rung-');
  fs.writeFileSync(path.join(runDir, 'config.yml'), 'integration-model: pr-first\nspec: 41\n');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], issues: [41] });
  assert.strictEqual(resolveRecords(FS_RECORD_DEPS, runDir, null).source, 'config', 'fixture must reach the config rung');
  assert.deepStrictEqual(resolvedIssueNumbers(runDir), []);
});

test('#3365: carrier-commit fails, not skips, for a mirror-resolved record with no closing keyword on branch or PR', () => {
  const { runDir } = mirrorFixture({ state: (wt) => ({ status: 'active', worktree: wt }) });
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /3337/);
});

// ---- carrier-commit PR-body fallback (record #900 fix round, C1) ----
//
// Under `worktree` mode + `integration-model: pr-first`, there is
// deliberately no `Fixes #{n}` commit on the branch -- the run's draft PR
// body carries that line instead. The four tests below pin the fallback:
// PR body has it -> pass; neither has it -> fail; gh unavailable when the
// fallback is actually needed -> unknown; branch log already has it -> pass
// without ever touching gh (proving no wasted call).

test('carrier-commit check passes via the PR body when the branch log has no carrier commit (pr-first)', () => {
  const runDir = makeTmpDir('verify-carrier-prbody-pass-');
  writeSpecFile(runDir, '900', 900);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const fakeGit = () => ''; // branch log: nothing found for any issue
  const prBodyCalls = [];
  const fakeGh = (args) => {
    if (args[0] === 'pr' && args[1] === 'view') {
      prBodyCalls.push(args);
      return JSON.stringify({ body: 'Some description.\n\nFixes #900\n' });
    }
    return ''; // other checks (e.g. acceptance-labeling) also call gh in this same runVerify pass
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass');
  assert.strictEqual(prBodyCalls.length, 1, 'PR body must be fetched exactly once');
  assert.deepStrictEqual(prBodyCalls[0], ['pr', 'view', '1199', '--json', 'body']);
});

test('carrier-commit check fails naming the issue when neither the branch log nor the PR body carries it', () => {
  const runDir = makeTmpDir('verify-carrier-prbody-fail-');
  writeSpecFile(runDir, '900', 900);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const fakeGit = () => '';
  const fakeGh = () => JSON.stringify({ body: 'Unrelated PR description, no closing keyword.' });
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /900/);
});

test('carrier-commit check renders unknown when the PR-body fallback is needed but gh is unavailable', () => {
  const runDir = makeTmpDir('verify-carrier-prbody-ghabsent-');
  writeSpecFile(runDir, '900', 900);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const fakeGit = () => '';
  const throwingGh = () => { throw new Error('command not found: gh'); };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: throwingGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'unknown');
  assert.match(row.detail, /1199/);
});

test('carrier-commit check passes from the branch log alone without ever calling gh for a PR body', () => {
  const runDir = makeTmpDir('verify-carrier-branchlog-nogh-');
  writeSpecFile(runDir, '900', 900);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const fakeGit = (args) => (args[0] === 'log' ? 'Fix wrap-up verify verb\n\nFixes #900\n' : '');
  const prBodyCalls = [];
  const fakeGh = (args) => {
    if (args[0] === 'pr' && args[1] === 'view') prBodyCalls.push(args);
    return ''; // other checks (e.g. acceptance-labeling) also call gh in this same runVerify pass
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass');
  assert.deepStrictEqual(prBodyCalls, [], 'carrier-commit must never fetch a PR body when the branch log already carries the commit');
});

// ---- carrier-commit widened closing-keyword set + ground-truth fallback (#2676) ----

test('carrier-commit check passes on a "Closes #N" commit (previously only "Fixes #N" matched)', () => {
  const runDir = makeTmpDir('verify-carrier-closes-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = (args) => (args[0] === 'log' ? 'Widen carrier-commit keywords\n\nCloses #900\n' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('carrier-commit check passes on a "Resolves #N" commit', () => {
  const runDir = makeTmpDir('verify-carrier-resolves-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = (args) => (args[0] === 'log' ? 'Widen carrier-commit keywords\n\nResolves #900\n' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('carrier-commit check matches case-insensitively ("FIXES #N")', () => {
  const runDir = makeTmpDir('verify-carrier-case-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = (args) => (args[0] === 'log' ? 'Widen carrier-commit keywords\n\nFIXES #900\n' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('carrier-commit check matches an owner/repo#N-qualified closing keyword', () => {
  const runDir = makeTmpDir('verify-carrier-ownerrepo-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = (args) => (args[0] === 'log' ? 'Widen carrier-commit keywords\n\nFixes org/repo#900\n' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('carrier-commit check never matches #N as a substring of a larger issue number', () => {
  const runDir = makeTmpDir('verify-carrier-substring-');
  writeSpecFile(runDir, '12', 12);
  const fakeGit = (args) => (args[0] === 'log' ? 'Closes #123, unrelated to #12\n' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail', 'Closes #123 must never satisfy issue #12');
});

test('carrier-commit check passes via the ground-truth fallback: a CLOSED issue with a real closing-PR reference, even with no textual match anywhere', () => {
  const runDir = makeTmpDir('verify-carrier-groundtruth-pass-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = fakeOriginGit(); // 'remote' resolves; 'log' (and everything else) returns '' -- no textual match at all
  const calls = [];
  const fakeGh = (args) => {
    calls.push(args);
    if (isGraphqlCall(args)) {
      return JSON.stringify({
        data: { repository: { i900: { number: 900, state: 'CLOSED', closedByPullRequestsReferences: { nodes: [{ number: 2000, state: 'MERGED' }] } } } },
      });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass', row.detail);
  assert.ok(calls.some((a) => isGraphqlCall(a)), 'expected the ground-truth fallback to have run a linked-PR GraphQL call');
});

test('carrier-commit check still fails via the ground-truth fallback when the issue is CLOSED but has no closing-PR reference', () => {
  const runDir = makeTmpDir('verify-carrier-groundtruth-noref-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = fakeOriginGit();
  const fakeGh = (args) => {
    if (isGraphqlCall(args)) {
      return JSON.stringify({ data: { repository: { i900: { number: 900, state: 'CLOSED', closedByPullRequestsReferences: { nodes: [] } } } } });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail', 'a manually-closed issue with no closing-PR reference must still be a genuine fail');
  assert.match(row.detail, /900/);
});

test('carrier-commit check still fails via the ground-truth fallback when a closing-PR reference exists but the issue is still OPEN', () => {
  const runDir = makeTmpDir('verify-carrier-groundtruth-open-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = fakeOriginGit();
  const fakeGh = (args) => {
    if (isGraphqlCall(args)) {
      return JSON.stringify({
        data: { repository: { i900: { number: 900, state: 'OPEN', closedByPullRequestsReferences: { nodes: [{ number: 2000, state: 'OPEN' }] } } } },
      });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail', 'an open issue must still fail even with an (unmerged) closing-PR reference');
});

test('carrier-commit check never runs the ground-truth fallback when the textual match already succeeded (no gh call at all)', () => {
  const runDir = makeTmpDir('verify-carrier-groundtruth-skip-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = (args) => (args[0] === 'log' ? 'Closes #900\n' : '');
  const calls = [];
  const fakeGh = (args) => { calls.push(args); return ''; };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass');
  // Other checks in this same runVerify pass (e.g. acceptance-labeling) also
  // probe `gh --version` -- scope this assertion to carrier-commit's own
  // ground-truth calls (a linked-PR GraphQL call or an `issue view`), never
  // all gh calls in the pass.
  assert.ok(!calls.some((a) => isGraphqlCall(a) || (a[0] === 'issue' && a[1] === 'view')),
    `the ground-truth fallback must never fire when the textual match already succeeded, got: ${JSON.stringify(calls)}`);
});

test('carrier-commit check: a genuinely missing carrier commit (no text match, no closing-PR reference, no CLOSED state) still fails -- the existing coverage is not weakened', () => {
  const runDir = makeTmpDir('verify-carrier-groundtruth-genuine-fail-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = fakeOriginGit();
  const fakeGh = (args) => {
    if (isGraphqlCall(args)) return JSON.stringify({ data: { repository: { i900: { number: 900, state: 'OPEN', closedByPullRequestsReferences: { nodes: [] } } } } });
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /900/);
});

test('carrier-commit check still fails when the batched response carries no issue state at all (older shape) and there is a closing-PR reference', () => {
  // #2934 Gotcha: a fake GraphQL response that predates this change (no
  // `state` on the issue node) must degrade to not-closed, never be
  // misread as CLOSED.
  const runDir = makeTmpDir('verify-carrier-groundtruth-nostate-');
  writeSpecFile(runDir, '900', 900);
  const fakeGit = fakeOriginGit();
  const fakeGh = (args) => {
    if (isGraphqlCall(args)) {
      return JSON.stringify({ data: { repository: { i900: { number: 900, closedByPullRequestsReferences: { nodes: [{ number: 2000, state: 'MERGED' }] } } } } });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'fail', 'a missing batched issueState must never be treated as CLOSED');
});

test('#2934: the carrier-commit ground-truth fallback issues exactly one gh call for N missing issues (no per-issue issue-view loop)', () => {
  const runDir = makeTmpDir('verify-carrier-groundtruth-onecall-');
  writeSpecFile(runDir, '900', 900);
  writeSpecFile(runDir, '901', 901);
  const fakeGit = fakeOriginGit();
  const calls = [];
  const fakeGh = (args) => {
    calls.push(args);
    if (isGraphqlCall(args)) {
      return JSON.stringify({
        data: {
          repository: {
            i900: { number: 900, state: 'CLOSED', closedByPullRequestsReferences: { nodes: [{ number: 2000, state: 'MERGED' }] } },
            i901: { number: 901, state: 'CLOSED', closedByPullRequestsReferences: { nodes: [{ number: 2001, state: 'MERGED' }] } },
          },
        },
      });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'carrier-commit');
  assert.strictEqual(row.result, 'pass', row.detail);
  // Scope to carrier-commit's own ground-truth calls -- other checks in this
  // same runVerify pass (acceptance-labeling's parent resolution, a
  // labels/comments issue view) also call gh, so a bare isGraphqlCall/
  // issue-view filter would count those too (same scoping note test 53
  // above already makes for its own assertion).
  const linkedPrQueryCalls = calls.filter((a) => isGraphqlCall(a) && a.some((v) => typeof v === 'string' && v.includes('closedByPullRequestsReferences')));
  const issueViewCalls = calls.filter((a) => a[0] === 'issue' && a[1] === 'view' && (a[2] === '900' || a[2] === '901') && a.includes('state'));
  assert.strictEqual(linkedPrQueryCalls.length, 1, `expected exactly one linked-PR GraphQL call for 2 missing issues, got: ${JSON.stringify(calls)}`);
  assert.strictEqual(issueViewCalls.length, 0, `expected zero per-issue "gh issue view {n}" calls, got: ${JSON.stringify(issueViewCalls)}`);
});

test('reference-repairs check skips when engine-state.json has no applied references findings', () => {
  const runDir = makeTmpDir('verify-refrepair-skip-');
  fs.writeFileSync(path.join(runDir, 'engine-state.json'), JSON.stringify({ version: 1, results: {} }));
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'reference-repairs');
  assert.strictEqual(row.result, 'skip');
});

test('reference-repairs check fails when Initiative-Fix commit diff touches a file not in the applied set', () => {
  const runDir = makeTmpDir('verify-refrepair-fail-');
  fs.writeFileSync(path.join(runDir, 'engine-state.json'), JSON.stringify({
    version: 1,
    results: { references: { findings: [{ action: 'applied', kind: 'broken-link', summary: 'fix', targetPath: 'docs/a.md' }] } },
  }));
  const fakeGit = (args) => {
    if (args[0] === 'log' && args.includes('--grep=Initiative-Fix:')) return 'def5678 Initiative-Fix: repair refs\n';
    if (args[0] === 'diff-tree' && args.includes('--name-only')) return 'docs/a.md\0docs/b.md\0';
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'reference-repairs');
  assert.strictEqual(row.result, 'fail');
  // Exact: a '\n'-split parse would fold both NUL-separated paths into one token.
  assert.strictEqual(row.detail, 'Initiative-Fix: commit touches unrelated file(s): docs/b.md');
});

test('reference-repairs check fails on the range path when an applied repair has no Initiative-Fix: commit in range', () => {
  const runDir = makeTmpDir('verify-refrepair-nocommit-');
  fs.writeFileSync(path.join(runDir, 'engine-state.json'), JSON.stringify({
    version: 1,
    results: { references: { findings: [{ action: 'applied', kind: 'broken-link', summary: 'fix', targetPath: 'docs/a.md' }] } },
  }));
  const calls = [];
  const fakeGit = (args) => {
    calls.push(args);
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'reference-repairs');
  assert.deepStrictEqual(row, { check: 'reference-repairs', result: 'fail', detail: 'no Initiative-Fix: commit found in range' });
  assert.ok(!calls.some((a) => a[0] === 'diff-tree'), `no commit to inspect, so no diff-tree call: ${JSON.stringify(calls)}`);
});

// ---- reference-repairs: pr-first verification via the PR's own (pre-squash)
// commit list (#2552 AC3/AC6) ----

test('reference-repairs check verifies via the PR\'s own commit list under pr-first, ignoring an unrelated file a squash commit on main would also show', () => {
  const runDir = makeTmpDir('verify-refrepair-prfirst-pass-');
  fs.writeFileSync(path.join(runDir, 'engine-state.json'), JSON.stringify({
    version: 1,
    results: { references: { findings: [{ action: 'applied', kind: 'broken-link', summary: 'fix', targetPath: 'docs/a.md' }] } },
  }));
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1200 } }));
  const gitCalls = [];
  const fakeGit = (args) => {
    gitCalls.push(args);
    if (args[0] === 'remote') return 'https://github.com/org/repo.git';
    throw new Error(`unexpected git call in pr-first path: ${args.join(' ')}`);
  };
  const fakeGh = (args) => {
    if (args[0] === 'pr' && args[1] === 'view') {
      return JSON.stringify({
        commits: [
          { oid: 'aaa1111', messageHeadline: 'Initiative-Fix: repair refs', messageBody: '' },
          { oid: 'bbb2222', messageHeadline: 'Unrelated feature change', messageBody: '' },
        ],
      });
    }
    if (args[0] === 'api' && args[1] === 'repos/org/repo/commits/aaa1111') return '["docs/a.md"]';
    throw new Error(`unexpected gh call: ${args.join(' ')}`);
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'reference-repairs');
  assert.strictEqual(row.result, 'pass', row.detail);
  // Never diffs the squash commit on main -- only the PR's own (pre-squash)
  // commit list, which is what lets this scenario tell the unrelated
  // bundled-in file apart from the actual repair.
  assert.ok(!gitCalls.some((a) => a[0] === 'log' || a[0] === 'diff-tree'), 'must not fall back to the local squash-commit diff under pr-first');
});

test('reference-repairs check still fails under pr-first when a repair genuinely did not land (no Initiative-Fix: commit on the PR)', () => {
  const runDir = makeTmpDir('verify-refrepair-prfirst-fail-');
  fs.writeFileSync(path.join(runDir, 'engine-state.json'), JSON.stringify({
    version: 1,
    results: { references: { findings: [{ action: 'applied', kind: 'broken-link', summary: 'fix', targetPath: 'docs/a.md' }] } },
  }));
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1201 } }));
  const fakeGit = (args) => (args[0] === 'remote' ? 'https://github.com/org/repo.git' : '');
  const fakeGh = (args) => {
    if (args[0] === 'pr' && args[1] === 'view') {
      return JSON.stringify({ commits: [{ oid: 'ccc3333', messageHeadline: 'Unrelated feature change', messageBody: '' }] });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'reference-repairs');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /no Initiative-Fix: commit found on PR #1201/);
});

// #5290 final review M5: a reference repair whose file a learned-skills capture took rides that PR's
// commit, with no Initiative-Fix: trailer and nothing on the run branch, so it is not this check's.
test('reference-repairs skips an applied repair that rode the learned-skills PR, calling neither git nor gh', () => {
  const runDir = makeTmpDir('verify-refrepair-ls-pr-');
  fs.writeFileSync(path.join(runDir, 'engine-state.json'), JSON.stringify({
    version: 1,
    results: { references: { findings: [{ action: 'applied', kind: 'broken-link', summary: 'fix', targetPath: '.claude/skills/x/SKILL.md', commit: 'abc1234', pr: 'https://github.com/o/r/pull/77' }] } },
  }));
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1202 } }));
  const calls = [];
  const record = (tool) => (args) => { calls.push(`${tool} ${args.join(' ')}`); return ''; };
  const result = runVerify({ runDir, base: 'main', deps: { git: record('git'), gh: record('gh') } });
  const row = result.rows.find((r) => r.check === 'reference-repairs');
  assert.deepStrictEqual(row, { check: 'reference-repairs', result: 'skip', detail: 'every applied reference repair rode the learned-skills PR, not the run branch' });
  assert.ok(!calls.some((c) => c.includes('--json commits') || c.includes('Initiative-Fix')), calls.join('\n'));
});

test('reference-repairs still judges the run-branch repairs beside one that rode the learned-skills PR', () => {
  const runDir = makeTmpDir('verify-refrepair-ls-mixed-');
  fs.writeFileSync(path.join(runDir, 'engine-state.json'), JSON.stringify({
    version: 1,
    results: { references: { findings: [
      { action: 'applied', kind: 'broken-link', summary: 'fix', targetPath: 'docs/a.md', commit: 'def5678' },
      { action: 'applied', kind: 'broken-link', summary: 'fix', targetPath: '.claude/skills/x/SKILL.md', commit: 'abc1234', pr: 'https://github.com/o/r/pull/77' },
    ] } },
  }));
  const fakeGit = (args) => {
    if (args[0] === 'log' && args.includes('--grep=Initiative-Fix:')) return 'def5678\n';
    if (args[0] === 'diff-tree') return 'docs/a.md\0';
    return '';
  };
  const row = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } }).rows.find((r) => r.check === 'reference-repairs');
  assert.strictEqual(row.result, 'pass', row.detail);
});

// ---- learned-skills-delivered (#5290 final review I2) ----
// A captured Skills-row edit exists only as {run}/learned-skills/{id}.patch until land or stage runs.
// The manifest goes where the writers put it (layout.js), so a moved layout cannot leave this check
// green on a skip.
const { manifestPath: learnedManifestPath } = require('../../../plugin/bin/lib/learned-skills/layout');
function writeLearnedManifest(runDir, entries) {
  fs.mkdirSync(path.dirname(learnedManifestPath(runDir)), { recursive: true });
  fs.writeFileSync(learnedManifestPath(runDir), typeof entries === 'string' ? entries : JSON.stringify(entries));
}
const learnedRow = (runDir) => runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });

test('learned-skills-delivered skips when the run captured nothing', () => {
  const runDir = makeTmpDir('verify-learned-none-');
  const row = learnedRow(runDir).rows.find((r) => r.check === 'learned-skills-delivered');
  assert.deepStrictEqual(row, { check: 'learned-skills-delivered', result: 'skip', detail: 'no learned-skills captures this run' });
});

test('learned-skills-delivered passes when every entry was landed, staged or superseded', () => {
  const runDir = makeTmpDir('verify-learned-done-');
  writeLearnedManifest(runDir, [
    { id: '1', status: 'landed', patch: '/gone/1.patch' }, { id: '2', status: 'staged', patch: '' }, { id: '3', status: 'superseded', patch: '/gone/3.patch' },
  ]);
  const row = learnedRow(runDir).rows.find((r) => r.check === 'learned-skills-delivered');
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('learned-skills-delivered fails on a captured entry and names each patch where it now lives', () => {
  const runDir = makeTmpDir('verify-learned-captured-');
  // Absolute paths from before the run dir was archived: the check names the copy beside the manifest.
  writeLearnedManifest(runDir, [
    { id: '1', status: 'captured', patch: '/original/run/learned-skills/1.patch' },
    { id: '2', status: 'landed', patch: '/original/run/learned-skills/2.patch' },
    { id: '3', status: 'captured', patch: '/original/run/learned-skills/3.patch' },
  ]);
  const result = learnedRow(runDir);
  const row = result.rows.find((r) => r.check === 'learned-skills-delivered');
  assert.strictEqual(row.result, 'fail');
  assert.strictEqual(row.detail, `2 captured learned-skills patch(es) never delivered: ${path.join(runDir, 'learned-skills', '1.patch')}, ${path.join(runDir, 'learned-skills', '3.patch')} — run learned-skills-pr.js land (pr-first) or stage (local-merge) with --run ${runDir}`);
  assert.strictEqual(result.exitCode, 3, 'a fail blocks the verdict');
});

// A null or unknown-status entry may be an undelivered edit: it fails, never reads as delivered.
test('learned-skills-delivered fails on an entry no writer produces, naming it', () => {
  for (const [bad, problem] of [
    [null, 'is not an object'],
    [{ id: '2', status: 'pending', patch: '/x/2.patch' }, 'has an unknown status ("pending")'],
    [{ id: '2', status: 'captured' }, 'is captured but names no patch file'],
  ]) {
    const runDir = makeTmpDir('verify-learned-malformed-');
    writeLearnedManifest(runDir, [{ id: '1', status: 'landed', patch: '/x/1.patch' }, bad]);
    const row = learnedRow(runDir).rows.find((r) => r.check === 'learned-skills-delivered');
    assert.strictEqual(row.result, 'fail', JSON.stringify(bad));
    assert.strictEqual(row.detail, `learned-skills manifest entry 1 ${problem}: ${learnedManifestPath(runDir)}`);
  }
});

test('learned-skills-delivered fails on an unreadable manifest', () => {
  const runDir = makeTmpDir('verify-learned-bad-');
  writeLearnedManifest(runDir, '{not json');
  const row = learnedRow(runDir).rows.find((r) => r.check === 'learned-skills-delivered');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /^learned-skills manifest unreadable: /);
});

test('acceptance-labeling check renders unknown (gh absent) when gh probe throws', () => {
  const runDir = makeTmpDir('verify-acceptance-ghabsent-');
  writeSpecFile(runDir, '900', 900);
  const throwingGh = () => { throw new Error('gh: command not found'); };
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: throwingGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'unknown');
  assert.match(row.detail, /gh absent/);
});

test('acceptance-labeling check passes when demo:pending label and a brief comment both present', () => {
  const runDir = makeTmpDir('verify-acceptance-pass-');
  writeSpecFile(runDir, '900', 900);
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args.includes('labels,comments')) {
      return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: [{ body: '## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' }] });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'pass');
});

test('acceptance-labeling check fails when demo:pending label missing', () => {
  const runDir = makeTmpDir('verify-acceptance-fail-');
  writeSpecFile(runDir, '900', 900);
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args.includes('labels,comments')) return JSON.stringify({ labels: [], comments: [] });
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'fail');
});

test('AC1.1: accept:pending satisfies the pending-label check', () => {
  const row = acceptanceLabelingRow(['accept:pending'], 'verify-acceptance-accept-pass-');
  assert.strictEqual(row.result, 'pass', row.detail);
});

// AC3.1: the check judges the record's resolved acceptance state (acceptanceOf's
// precedence), not the mere presence of one pending label.
function acceptanceLabelingRow(labelNames, dirPrefix) {
  const runDir = makeTmpDir(dirPrefix);
  let repoRoot;
  try {
    repoRoot = makeNativeRepoRoot();
    writeSpecFile(runDir, '900', 900);
    const fakeGh = (args) => {
      if (args[0] === '--version') return 'gh version 2.0.0';
      if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
      if (args.includes('labels,comments')) {
        return JSON.stringify({ labels: labelNames.map((name) => ({ name })), comments: [{ body: '## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' }] });
      }
      return '';
    };
    const result = runVerify({ runDir, base: 'main', repoRoot, deps: { git: fakeOriginGit(), gh: fakeGh } });
    return result.rows.find((r) => r.check === 'acceptance-labeling');
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true });
    if (repoRoot) fs.rmSync(repoRoot, { recursive: true, force: true });
  }
}

test('AC3.1: engine-verify agrees on mixed labels', () => {
  // A pending label that wins the precedence passes, whichever spelling carries it.
  assert.strictEqual(acceptanceLabelingRow(['accept:approved', 'demo:pending'], 'verify-acceptance-mixed-pass-').result, 'pass');
  assert.strictEqual(acceptanceLabelingRow(['demo:approved', 'accept:pending'], 'verify-acceptance-mixed-pass2-').result, 'pass');
  assert.strictEqual(acceptanceLabelingRow(['accept:pending', 'accept:approved'], 'verify-acceptance-mixed-pass3-').result, 'pass');
  assert.strictEqual(acceptanceLabelingRow(['accept:approved', 'accept:pending'], 'verify-acceptance-mixed-pass4-').result, 'pass');

  // A pending label outranked by a verdict fails with its own line, not the missing line.
  for (const labels of [['demo:pending', 'demo:changes-requested'], ['accept:pending', 'demo:changes-requested'], ['demo:pending', 'accept:changes-requested']]) {
    const row = acceptanceLabelingRow(labels, 'verify-acceptance-outranked-');
    assert.strictEqual(row.result, 'fail', labels.join('+'));
    assert.match(row.detail, /#900: pending label outranked by a verdict — run \/claude-tweaks:accept #900/, labels.join('+'));
    assert.doesNotMatch(row.detail, /missing demo:pending or accept:pending label/, labels.join('+'));
  }

  // No pending label at all keeps the existing missing line, even beside a verdict.
  for (const labels of [[], ['accept:approved'], ['demo:changes-requested'], ['accept:approved', 'demo:approved'], ['demo:approved', 'accept:approved']]) {
    const row = acceptanceLabelingRow(labels, 'verify-acceptance-nopending-');
    assert.strictEqual(row.result, 'fail', labels.join('+') || '(none)');
    assert.match(row.detail, /#900: missing demo:pending or accept:pending label/, labels.join('+') || '(none)');
    assert.doesNotMatch(row.detail, /outranked/, labels.join('+') || '(none)');
  }
});

// #2383: verification-brief.md's Oversight-floor gate legitimately skips
// demo:pending bootstrap for a non-parent record whose risk/size facets
// don't clear the configured floor -- it records that outcome into
// verify-expectations.json's `oversightExempt` array, and this check must
// render 'skip' for that record instead of the false-positive 'fail' it
// rendered before this fix (record #1841's own wrap-up, cited in #2383).
test('acceptance-labeling check skips (never fails) an issue listed in verify-expectations.json oversightExempt, even with no demo:pending label', () => {
  const runDir = makeTmpDir('verify-acceptance-oversightexempt-');
  writeSpecFile(runDir, '900', 900);
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], oversightExempt: [900] });
  const calls = [];
  const fakeGh = (args) => {
    calls.push(args);
    if (args[0] === '--version') return 'gh version 2.0.0';
    // Any other call -- parent resolution, labels, comments -- is a bug: an
    // exempted issue must never reach gh at all.
    throw new Error(`unexpected gh call: ${JSON.stringify(args)}`);
  };
  // carrier-commit's own textual match must pass via the branch log alone --
  // this fixture's assertion below is about acceptance-labeling never
  // calling gh beyond the probe, and carrier-commit's ground-truth fallback
  // (triggered only when its own textual match fails) also calls gh.
  const result = runVerify({
    runDir, base: 'main', deps: { git: fakeOriginGit((args) => (args[0] === 'log' ? 'Fix wrap-up verify verb\n\nFixes #900\n' : '')), gh: fakeGh },
  });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /oversight floor/);
  assert.strictEqual(calls.filter((a) => a[0] !== '--version').length, 0, 'an exempted issue must never call gh beyond the availability probe');
});

// A mixed run (one exempted record, one that genuinely needs checking) must
// only narrow the checked population -- the non-exempt issue's own
// pass/fail verdict is unaffected by its sibling's exemption.
test('acceptance-labeling check still fails a non-exempt issue when a sibling issue is oversight-exempt', () => {
  const runDir = makeTmpDir('verify-acceptance-oversightexempt-mixed-');
  writeSpecFile(runDir, '900', 900);
  writeSpecFile(runDir, '901', 901);
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], oversightExempt: [900] });
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args.includes('labels,comments')) return JSON.stringify({ labels: [], comments: [] });
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /#901/);
  assert.doesNotMatch(row.detail, /#900/);
});

test('acceptance-labeling check skips when no resolved issues found', () => {
  const runDir = makeTmpDir('verify-acceptance-skip-');
  const fakeGh = (args) => (args[0] === '--version' ? 'gh version 2.0.0' : '');
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'skip');
});

test('acceptance-labeling check resolves issue numbers from verify-expectations.json issues key when no materialized header exists', () => {
  const runDir = makeTmpDir('verify-acceptance-expissues-');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], issues: [900] });
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args.includes('labels,comments')) {
      return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: [{ body: '## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' }] });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('acceptance-labeling check redirects to a resolvable parent, never checking the sub-issue itself', () => {
  const runDir = makeTmpDir('verify-acceptance-parent-');
  writeSpecFile(runDir, '900', 900);
  const calls = [];
  const world = gateWorld(898, [{ number: 900, state: 'closed', labels: ['risk:high'] }], ['demo:pending']);
  const fakeGh = (args) => {
    calls.push(args);
    if (args[0] === '--version') return 'gh version 2.0.0';
    const gate = parentGateReply(args, world);
    if (gate !== undefined) return gate;
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), 898);
    if (args.includes('labels,comments')) {
      return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: [{ body: '## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' }] });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'pass');
  const issueCalls = calls.filter((a) => a[0] === 'issue' && a.includes('labels,comments'));
  assert.strictEqual(issueCalls.length, 1);
  assert.strictEqual(issueCalls[0][2], '898', 'the labels/comments check must target the parent #898, not the sub-issue #900');
});

test('acceptance-labeling check queries a shared parent exactly once for two sub-issues', () => {
  const runDir = makeTmpDir('verify-acceptance-dedup-');
  writeSpecFile(runDir, '900', 900);
  writeSpecFile(runDir, '901', 901);
  const calls = [];
  const world = gateWorld(898, [{ number: 900, state: 'closed', labels: ['risk:high'] }, { number: 901, state: 'open', labels: ['risk:high'] }], ['demo:pending']);
  const fakeGh = (args) => {
    calls.push(args);
    if (args[0] === '--version') return 'gh version 2.0.0';
    const gate = parentGateReply(args, world);
    if (gate !== undefined) return gate;
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), 898);
    if (args.includes('labels,comments')) {
      return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: [{ body: '## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' }] });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'pass');
  const issueCalls = calls.filter((a) => a[0] === 'issue' && a.includes('labels,comments'));
  assert.strictEqual(issueCalls.length, 1, 'parent #898 must only be checked once despite two sub-issues resolving to it');
  assert.strictEqual(row.detail, '');
});

// #3222: a resolvable-parent record's gate is read from the parent's sub-issues
// (parentGateState) and the oversight floor, not from the parent's demo:pending
// label alone. Every case resolves its parent to #898.
// `viewLabels` (default `parentLabels`) is what the check's own `labels,comments` read returns, apart
// from the core's shape-6 label read, so a test can make the two reads disagree.
function parentGateRow({ records, subIssues = [], parentLabels = [], viewLabels = parentLabels, parentComments = [], throwWhen, issuesOver = {}, policyRaw }) {
  const runDir = makeTmpDir('verify-acceptance-parentgate-');
  const repoRoot = makeCleanRepoRoot();
  writePolicy(repoRoot, 'work-links: native\n' + (policyRaw || ''));
  for (const n of records) writeSpecFile(runDir, String(n), n);
  const calls = [];
  const world = gateWorld(898, subIssues, parentLabels);
  Object.assign(world.issues, issuesOver);
  world.throwWhen = throwWhen;
  const fakeGh = (args) => {
    calls.push(args);
    if (args[0] === '--version') return 'gh version 2.0.0';
    const gate = parentGateReply(args, world);
    if (gate !== undefined) return gate;
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), 898);
    if (args.includes('labels,comments')) return JSON.stringify({ labels: viewLabels.map((name) => ({ name })), comments: parentComments });
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot, deps: { git: fakeOriginGit(), gh: fakeGh } });
  return { row: result.rows.find((r) => r.check === 'acceptance-labeling'), calls };
}

// Review finding (#4805): the gate state and the carriesPending/dispositionState decisions follow ONE
// label read, the check's own `labels,comments`. When the core's shape-6 read still shows the stale
// demo:pending (gated) but the check's read shows demo:approved, the row is the resolved skip, not a
// spurious "missing demo:pending".
test('#4805 the parent gate follows the labels,comments read, not the core\'s separate label read', () => {
  const { row } = parentGateRow({
    records: [900],
    parentLabels: ['demo:pending'],
    viewLabels: ['demo:approved'],
    subIssues: closedSubs3508('risk:high'),
  });
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /parent #898 already dispositioned/);
  assert.doesNotMatch(row.detail, /missing demo:pending/);
});

test('AC1.1/AC1.2: acceptance-labeling skips (never fails) a sub-issue whose parent gate is incomplete', () => {
  const { row } = parentGateRow({
    records: [900],
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:high'] },
      { number: 901, state: 'closed', labels: ['risk:high'] },
      { number: 902, state: 'open', labels: ['risk:high'] },
      { number: 903, state: 'open', labels: ['risk:high'] },
    ],
  });
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /parent gate #898 not due — 2 sibling sub-issue\(s\) open/);
});

test('AC2.1: acceptance-labeling still fails a due, above-floor parent missing demo:pending', () => {
  const { row } = parentGateRow({
    records: [900],
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:high'] },
      { number: 901, state: 'closed', labels: ['risk:high'] },
    ],
  });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#898: missing demo:pending or accept:pending label/);
});

test('AC3.1: acceptance-labeling skips a due parent below the oversight floor', () => {
  const { row } = parentGateRow({
    records: [900],
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:medium'] },
      { number: 901, state: 'closed', labels: ['risk:medium'] },
    ],
  });
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /parent #898 below oversight floor — closes after the merge lands \(Step 4\.0b\)/);
});

test('AC4.1: acceptance-labeling renders unknown when sub-issue enumeration throws, never reading the parent labels', () => {
  const { row, calls } = parentGateRow({
    records: [900],
    throwWhen: (key) => key.includes('subIssues(first:100)'),
  });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /#900: parent-gate gather failed for parent #898/);
  assert.strictEqual(calls.filter((a) => a[0] === 'issue' && a.includes('labels,comments')).length, 0);
});

test('acceptance-labeling renders unknown when sub-issue enumeration returns nothing', () => {
  const { row } = parentGateRow({ records: [900], subIssues: [] });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /no sub-issues enumerated for parent #898/);
});

test('acceptance-labeling counts every run sub-issue of a shared parent as closed, enumerating that parent once', () => {
  const { row, calls } = parentGateRow({
    records: [900, 901],
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:high'] },
      { number: 901, state: 'open', labels: ['risk:high'] },
      { number: 902, state: 'closed', labels: ['risk:high'] },
    ],
  });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#898: missing demo:pending or accept:pending label/);
  assert.strictEqual(calls.filter((a) => isSubIssuesPage(a)).length, 1, 'parent #898 must be enumerated once for two run sub-issues');
});

test('acceptance-labeling fails closed on an unscored sibling when the parent gate is due', () => {
  const { row } = parentGateRow({
    records: [900],
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:low'] },
      { number: 901, state: 'closed', labels: [] },
    ],
  });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#898: missing demo:pending or accept:pending label/);
});

test('acceptance-labeling reads the parent floor as the highest sub-issue risk tier, not the first or last valid one', () => {
  const { row } = parentGateRow({
    records: [900],
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:low'] },
      { number: 901, state: 'closed', labels: ['risk:high'] },
      { number: 902, state: 'closed', labels: ['risk:low'] },
    ],
  });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#898: missing demo:pending or accept:pending label/);
});

test('acceptance-labeling takes the oversight floor from policy.yml: risk-floor medium requires a due risk:medium parent to carry demo:pending', () => {
  const { row } = parentGateRow({
    records: [900],
    policyRaw: 'risk-floor: medium\n',
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:medium'] },
      { number: 901, state: 'closed', labels: ['risk:medium'] },
    ],
  });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#898: missing demo:pending or accept:pending label/);
});

// Clarification 4 (#4805): an invalid risk-floor is no longer a silent `high`; bin/parent-gate.js
// exits 2 on the same file, and so does this row (unknown), before any labels/comments read.
test('acceptance-labeling renders unknown when policy.yml sets an invalid risk-floor', () => {
  const { row, calls } = parentGateRow({
    records: [900],
    policyRaw: 'risk-floor: bogus\n',
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:medium'] },
      { number: 901, state: 'closed', labels: ['risk:medium'] },
    ],
  });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /invalid risk-floor "bogus"/);
  assert.strictEqual(calls.filter((a) => a.includes('labels,comments')).length, 0, 'no labels/comments read');
  // The CLI agrees on the same file: exit 2.
  const err = [];
  const code = require('../../../plugin/bin/parent-gate').run(['--parent', '898', '--work-links', 'native'], {
    repoRoot: () => '/repo',
    readWorkBackend: () => 'github-issues',
    readPolicyRaw: () => 'risk-floor: bogus\n',
    stdout: () => {},
    stderr: (s) => err.push(s),
  });
  assert.strictEqual(code, 2, err.join(''));
});

// Two run records under different parents: #898 is not due (open sibling #901)
// or, when otherParentLabels carries a verdict, already dispositioned, while
// #899 is due, so each row's detail must carry #898's skip reason alongside the
// due parent's outcome.
function twoParentRow({ dueParentLabels, dueParentComments, otherParentLabels = [] }) {
  const runDir = makeTmpDir('verify-acceptance-twoparents-');
  writeSpecFile(runDir, '900', 900);
  writeSpecFile(runDir, '910', 910);
  const parentOf = { 900: 898, 910: 899 };
  const subsOf = {
    898: [
      { number: 900, state: 'open', labels: ['risk:high'] },
      { number: 901, state: 'open', labels: ['risk:high'] },
    ],
    899: [
      { number: 910, state: 'open', labels: ['risk:high'] },
      { number: 911, state: 'closed', labels: ['risk:high'] },
    ],
  };
  const world = {
    subs: { 898: subsOf[898].map((s) => s.number), 899: subsOf[899].map((s) => s.number) },
    issues: { ...gateWorld(898, subsOf[898]).issues, ...gateWorld(899, subsOf[899]).issues },
    parentLabels: { 898: otherParentLabels, 899: dueParentLabels },
  };
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    const gate = parentGateReply(args, world);
    if (gate !== undefined) return gate;
    if (isGraphqlCall(args)) {
      const n = parentQueryNumber(args);
      return parentGraphqlResponse(n, parentOf[n]);
    }
    if (args.includes('labels,comments')) {
      if (args[2] === '899') return JSON.stringify({ labels: dueParentLabels.map((name) => ({ name })), comments: dueParentComments });
      return JSON.stringify({ labels: otherParentLabels.map((name) => ({ name })), comments: [] });
    }
    return '';
  };
  const repoRoot = makeCleanRepoRoot();
  writePolicy(repoRoot, 'work-links: native\n');
  const result = runVerify({ runDir, base: 'main', repoRoot, deps: { git: fakeOriginGit(), gh: fakeGh } });
  return result.rows.find((r) => r.check === 'acceptance-labeling');
}

test('acceptance-labeling pass detail carries the not-due skip reason of a sibling parent', () => {
  const row = twoParentRow({
    dueParentLabels: ['demo:pending'],
    dueParentComments: [{ body: '## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' }],
  });
  assert.strictEqual(row.result, 'pass', row.detail);
  assert.match(row.detail, /parent gate #898 not due — 1 sibling sub-issue\(s\) open/);
});

test('acceptance-labeling fail detail carries the not-due skip reason alongside the missing pending-label line', () => {
  const row = twoParentRow({ dueParentLabels: [], dueParentComments: [] });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#899: missing demo:pending or accept:pending label/);
  assert.match(row.detail, /parent gate #898 not due — 1 sibling sub-issue\(s\) open/);
});

// #3508: the parent path follows the Parent-Gate Procedure's four gate states.
// A resolved parent (a verdict label) owes nothing more; a gated parent owes the
// brief its gate posted whatever its risk tier -- only a `due` parent meets the floor.
const BRIEF_3508 = { body: '## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' };
// Sub-issues for a parent whose siblings are all done: #900 reads `open` on GitHub but is the
// run's own record (parentGateRow's `records: [900]`), which the check counts as closed.
function closedSubs3508(risk) {
  return [
    { number: 900, state: 'open', labels: [risk] },
    { number: 901, state: 'closed', labels: [risk] },
  ];
}
// Sub-issues with an open sibling beside the run's own record: the parent gate is not complete.
function openSubs3508(risk) {
  return [
    { number: 900, state: 'open', labels: [risk] },
    { number: 901, state: 'open', labels: [risk] },
  ];
}

test('AC1.1: #3508 a demo:approved parent with every sibling closed skips as already dispositioned', () => {
  const { row } = parentGateRow({ records: [900], parentLabels: ['demo:approved'], subIssues: closedSubs3508('risk:high') });
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /parent #898 already dispositioned/);
  assert.doesNotMatch(row.detail, /missing demo:pending/);
});

test('#3508 a below-floor resolved parent skips as dispositioned, not below the floor', () => {
  const { row } = parentGateRow({ records: [900], parentLabels: ['demo:approved'], subIssues: closedSubs3508('risk:medium') });
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /already dispositioned/);
  assert.doesNotMatch(row.detail, /below oversight floor/);
});

test('#3508 every verdict spelling with no pending label skips as dispositioned', () => {
  for (const parentLabels of [['accept:approved'], ['demo:changes-requested'], ['accept:changes-requested']]) {
    const { row } = parentGateRow({ records: [900], parentLabels, subIssues: closedSubs3508('risk:high') });
    assert.strictEqual(row.result, 'skip', `${parentLabels}: ${row.detail}`);
    assert.match(row.detail, /already dispositioned/, parentLabels.join());
    assert.doesNotMatch(row.detail, /outranked/, parentLabels.join());
  }
});

// Clarification 6 (#4805): a `resolved` parent that still carries a pending label a verdict outranks
// fails, above or below the floor, so a requested change stays visible at wrap-up. Deliberate
// divergence from bin/parent-gate.js, which calls every `resolved` parent a no-op.
test('#4805 a resolved parent still carrying a pending label fails as outranked, on either side of the floor', () => {
  for (const parentLabels of [['demo:pending', 'demo:changes-requested'], ['accept:pending', 'accept:changes-requested']]) {
    for (const risk of ['risk:high', 'risk:medium']) {
      const label = `${parentLabels.join('+')} at ${risk}`;
      const { row } = parentGateRow({ records: [900], parentLabels, subIssues: closedSubs3508(risk) });
      assert.strictEqual(row.result, 'fail', `${label}: ${row.detail}`);
      assert.match(row.detail, /#898: pending label outranked by a verdict — run \/claude-tweaks:accept #898/, label);
      assert.doesNotMatch(row.detail, /already dispositioned/, label);
      assert.doesNotMatch(row.detail, /below oversight floor/, label);
    }
    // The CLI calls the same parent `resolved`: the divergence is deliberate, not a disagreement on state.
    const verdict = cliGateVerdict(gateWorld(898, closedSubs3508('risk:high'), parentLabels), ['--parent', '898', '--closing', '900', '--work-links', 'native', '--risk-floor', 'high']);
    assert.strictEqual(verdict.state, 'resolved', parentLabels.join('+'));
  }
});

// AC3 (#4805): engine-verify's verdict for a parent whose sub-issues are all closed not-planned
// matches bin/parent-gate.js's for the same input, closeReason included, and its row follows from
// that verdict. Fixture A leaves the run record (900) out of the parent's native sub-issue list
// (AC3 as written: closeReason `not planned`); fixture B is the production shape, 900 listed
// and live OPEN, where self-inclusion makes closeReason `completed`. 900 carries the siblings' risk
// label in B: one unscored sub-issue exceeds the floor, which would turn world (a) into `exceeds: true`.
const AC3_FIXTURES = {
  A: (risk) => [{ number: 901, risk }, { number: 902, risk }],
  B: (risk) => [{ number: 900, risk, live: 'OPEN' }, { number: 901, risk }, { number: 902, risk }],
};
const AC3_WORLDS = {
  a: { risk: 'risk:low', open: [] },
  b: { risk: 'risk:high', open: [] },
  c: { risk: 'risk:low', open: [902] },
};
function ac3World(fixture, worldKey) {
  const { risk, open } = AC3_WORLDS[worldKey];
  const rows = AC3_FIXTURES[fixture](risk).map((s) => (s.live === 'OPEN' || open.includes(s.number)
    ? { number: s.number, state: 'OPEN', stateReason: '', labels: [s.risk] }
    : { number: s.number, state: 'CLOSED', stateReason: 'NOT_PLANNED', labels: [s.risk] }));
  return gateWorld(898, rows);
}
for (const fixture of Object.keys(AC3_FIXTURES)) {
  for (const worldKey of Object.keys(AC3_WORLDS)) {
    test(`AC3.1: engine-verify's verdict for fixture ${fixture} world (${worldKey}) matches bin/parent-gate.js's`, () => {
      const world = ac3World(fixture, worldKey);
      const gh = (args) => parentGateReply(args, world);
      const facts = gatherParentFacts(898, { gh }, process.cwd(), 'native', ORG_REPO);
      assert.strictEqual(facts.ok, true, JSON.stringify(facts));
      // The core evaluated as engine-verify's check evaluates it: the run's repository echoed as `repo` (#4824).
      const verdict = JSON.parse(JSON.stringify(evaluateParentGate({ ...facts.facts, closingSet: [900], riskFloor: 'high', slug: 'org/repo' })));
      const cli = cliGateVerdict(world, ['--sub-issue', '900', '--closing', '900', '--work-links', 'native', '--risk-floor', 'high']);
      assert.deepStrictEqual(verdict, cli);

      const { row } = ac3Row(world);
      if (verdict.state === 'incomplete') {
        assert.strictEqual(row.result, 'skip', row.detail);
        assert.match(row.detail, /parent gate #898 not due/);
      } else if (verdict.exceeds === false) {
        assert.strictEqual(row.result, 'skip', row.detail);
        assert.match(row.detail, /parent #898 below oversight floor/);
      } else {
        assert.strictEqual(verdict.state, 'due');
        assert.strictEqual(row.result, 'fail', row.detail);
        assert.match(row.detail, /#898: missing demo:pending or accept:pending label/);
      }

      // The literal values, so the table proves each case rather than assuming it.
      if (worldKey === 'a') {
        assert.deepStrictEqual(
          { state: verdict.state, exceeds: verdict.exceeds, closeReason: verdict.closeReason },
          { state: 'due', exceeds: false, closeReason: fixture === 'A' ? 'not planned' : 'completed' },
        );
      } else if (worldKey === 'b') {
        assert.deepStrictEqual({ state: verdict.state, exceeds: verdict.exceeds }, { state: 'due', exceeds: true });
      } else {
        assert.strictEqual(verdict.state, 'incomplete');
      }
    });
  }
}
// runVerify's acceptance-labeling row for run record 900 under native parent 898 over `world`.
function ac3Row(world) {
  const runDir = makeTmpDir('verify-acceptance-ac3-');
  writeSpecFile(runDir, '900', 900);
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    const gate = parentGateReply(args, world);
    if (gate !== undefined) return gate;
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), 898);
    if (args.includes('labels,comments')) return JSON.stringify({ labels: [], comments: [] });
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  return { row: result.rows.find((r) => r.check === 'acceptance-labeling') };
}

test('#3508 a reopened sub-issue under a resolved parent reads dispositioned, not not due', () => {
  const { row } = parentGateRow({ records: [900], parentLabels: ['demo:approved'], subIssues: openSubs3508('risk:high') });
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /already dispositioned/);
  assert.doesNotMatch(row.detail, /not due/);
});

test('AC2.1: #3508 a below-floor gated parent with no brief fails', () => {
  const { row } = parentGateRow({ records: [900], parentLabels: ['demo:pending'], subIssues: closedSubs3508('risk:medium') });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#898: no comment carries a confirmed Verification Brief or an acceptance packet/);
  assert.doesNotMatch(row.detail, /below oversight floor/);
});

test('#3508 a below-floor gated parent with a brief passes, never skips', () => {
  const { row } = parentGateRow({
    records: [900],
    parentLabels: ['demo:pending'],
    parentComments: [BRIEF_3508],
    subIssues: closedSubs3508('risk:medium'),
  });
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('#3508 a gated parent with an open sibling still has its brief checked', () => {
  const { row } = parentGateRow({ records: [900], parentLabels: ['demo:pending'], subIssues: openSubs3508('risk:medium') });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.doesNotMatch(row.detail, /not due/);
  assert.doesNotMatch(row.detail, /below oversight floor/);
});

test('#3508 a resolved parent\'s skip reason rides a failing row', () => {
  const row = twoParentRow({ otherParentLabels: ['demo:approved'], dueParentLabels: [], dueParentComments: [] });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#899: missing demo:pending or accept:pending label/);
  assert.match(row.detail, /parent #898 already dispositioned/);
});

test('#3508 a resolved parent\'s skip reason rides a passing row', () => {
  const row = twoParentRow({ otherParentLabels: ['demo:approved'], dueParentLabels: ['demo:pending'], dueParentComments: [BRIEF_3508] });
  assert.strictEqual(row.result, 'pass', row.detail);
  assert.match(row.detail, /parent #898 already dispositioned/);
});

// The procedure's gate-state table is the prose twin of this check's parent path.
// It compares each row's quoted result and detail with the row the check emits for
// that state, rather than asserting the literals are merely present.
const GATE_TABLE_HEADING = '**What the `acceptance-labeling` row does with each gate state.**';
const GATE_TABLE_END = '## Close the parent below the floor';
const GATE_TABLE_STATES = ['`incomplete`', '`resolved`, no pending label', '`resolved`, pending label carried', '`gated`', '`due`, `exceeds: false`', '`due`, `exceeds: true`'];
function gateTableFixture3508(state) {
  switch (state) {
    case '`incomplete`':
      return parentGateRow({ records: [900], subIssues: openSubs3508('risk:high') });
    case '`resolved`, no pending label':
      return parentGateRow({ records: [900], parentLabels: ['demo:approved'], subIssues: closedSubs3508('risk:high') });
    case '`resolved`, pending label carried':
      return parentGateRow({ records: [900], parentLabels: ['demo:pending', 'demo:changes-requested'], subIssues: closedSubs3508('risk:high') });
    case '`gated`':
      return parentGateRow({ records: [900], parentLabels: ['demo:pending'], subIssues: closedSubs3508('risk:medium') });
    case '`due`, `exceeds: false`':
      return parentGateRow({ records: [900], subIssues: closedSubs3508('risk:medium') });
    case '`due`, `exceeds: true`':
      return parentGateRow({ records: [900], subIssues: closedSubs3508('risk:high') });
    default:
      throw new Error(`no fixture for gate state ${state}`);
  }
}
function assertGateTableTwin(doc) {
  const start = doc.indexOf(GATE_TABLE_HEADING);
  assert.ok(start >= 0, 'the gate-state table heading is missing');
  const end = doc.indexOf(GATE_TABLE_END, start);
  assert.ok(end > start, 'the gate-state table is not followed by the close-below-the-floor section');
  const rows = doc.slice(start, end).split('\n').filter((l) => l.startsWith('| `')).map((l) => {
    const cells = l.split('|').slice(1, -1).map((c) => c.trim());
    return { state: cells[0], results: [...cells[1].matchAll(/`([^`]+)`/g)].map((m) => m[1]), detail: cells[2].match(/`([^`]+)`/)[1] };
  });
  assert.deepStrictEqual(rows.map((r) => r.state), GATE_TABLE_STATES);
  for (const r of rows) {
    const { row } = gateTableFixture3508(r.state);
    const emitted = row.detail.replace(/#898/g, '#P').replace('1 sibling', 'N sibling');
    // Only the gated row names a second outcome (the brief present); every other row names one.
    assert.strictEqual(r.results.length, r.state === '`gated`' ? 2 : 1, `${r.state}: result words ${r.results}`);
    assert.strictEqual(row.result, r.results[0], `${r.state}: result`);
    assert.strictEqual(emitted, r.detail, `${r.state}: detail`);
    if (r.state === '`gated`') {
      const { row: withBrief } = parentGateRow({ records: [900], parentLabels: ['demo:pending'], parentComments: [BRIEF_3508], subIssues: closedSubs3508('risk:medium') });
      assert.strictEqual(withBrief.result, r.results[1], `${r.state}: result with a brief`);
    }
  }
}
const PARENT_GATE_DOC_3508 = readText(path.join(__dirname, '../../../plugin/skills/wrap-up/verification-brief-parent-gate.md'));

// The go-red control rides the positive test, so a restored old condition in engine-verify.js
// fails this test on its first assertion rather than leaving a doc-only control green.
test('AC3.1: #3508 the procedure\'s gate-state table matches the row the check emits', () => {
  assertGateTableTwin(PARENT_GATE_DOC_3508);
  // Each mutant must differ from the doc, or the control would pass vacuously on an input it never changed.
  const reworded = PARENT_GATE_DOC_3508.replace('already dispositioned', 'already accepted');
  const dropped = PARENT_GATE_DOC_3508.split('\n').filter((l) => !l.startsWith('| `gated` |')).join('\n');
  const briefHalf = PARENT_GATE_DOC_3508.replace('`pass` with one', '`warn` with one');
  const droppedCarried = PARENT_GATE_DOC_3508.split('\n').filter((l) => !l.startsWith('| `resolved`, pending label carried |')).join('\n');
  for (const [name, mutant] of [['reworded detail', reworded], ['dropped row', dropped], ['reworded brief half', briefHalf], ['dropped pending-label-carried row', droppedCarried]]) {
    assert.notStrictEqual(mutant, PARENT_GATE_DOC_3508, `the ${name} mutant must differ from the doc`);
    assert.throws(() => assertGateTableTwin(mutant), undefined, `the ${name} mutant must fail the pin`);
  }
});

// #4551: work-links body-text fixture. bodies: { [n]: body string | null };
// states: { [n]: { state, labels: string[] } }. The parent gate's reads are the shared core's
// (parentGateReply); the record's own `issue view N --repo org/repo --json body` is this check's.
// A GraphQL call throws, so a native-only resolveParent renders `unknown` and
// every body-text test below goes red (AC8).
const TRUSTED_BRIEF = { body: '## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' };
const SUB_ISSUE_FIELDS = 'state,stateReason,labels,title,closedByPullRequestsReferences';
function isIssueViewCall(args, n, fields) {
  return args[0] === 'issue' && args[1] === 'view' && args[2] === String(n) && args[3] === '--repo' && args[4] === 'org/repo' && args[5] === '--json' && args[6] === fields;
}
function bodyCalls(calls, n) {
  return calls.filter((a) => isIssueViewCall(a, n, 'body'));
}
function bodyTextRow({ records, bodies, states = {}, parentLabels = [], parentComments = [], targetLabels = {}, policyRaw = 'work-links: body-text\n', bodyThrows = false, bodyThrowsFor = [], gitFor, gateDeps, ghHost = 'github.com' }) {
  const runDir = makeTmpDir('verify-acceptance-bodytext-');
  const repoRoot = makeCleanRepoRoot();
  if (policyRaw !== null) writePolicy(repoRoot, policyRaw);
  for (const n of records) writeSpecFile(runDir, String(n), n);
  const calls = [];
  const gitFake = (args) => {
    if (args[0] === 'remote') return gitFor ? gitFor(args) : 'https://github.com/org/repo.git';
    // carrier-commit's textual match must pass so its ground-truth fallback
    // (a linked-PR GraphQL call) never runs and muddies the no-GraphQL assertions.
    if (args[0] === 'log') return records.map((n) => `Fixes #${n}`).join('\n') + '\n';
    return '';
  };
  const world = {
    bodies,
    issues: Object.fromEntries(Object.entries(states).map(([n, s]) => [n, s.rawLabels !== undefined
      ? { raw: { state: s.state, stateReason: '', title: `Title ${n}`, labels: s.rawLabels, closedByPullRequestsReferences: [] } }
      : { state: s.state.toUpperCase(), stateReason: s.state.toUpperCase() === 'OPEN' ? '' : 'COMPLETED', labels: s.labels }])),
    parentLabels: Object.fromEntries(Object.keys(bodies).map((n) => [n, targetLabels[n] ? targetLabels[n].labels : parentLabels])),
  };
  const fakeGh = (args) => {
    calls.push(args);
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args) && !sameArgs(args, SCHEMA_PROBE_ARGS)) throw new Error('graphql must not be reached on body-text');
    const bodyRead = /^issue view (\d+) --repo \S+ --json body( -q \.body)?$/.exec(args.join(' '));
    if (bodyRead && (bodyThrows || bodyThrowsFor.includes(Number(bodyRead[1])))) throw new Error('gh: body fetch failed');
    const gate = parentGateReply(args, world, { slug: ghHost === 'github.com' ? 'org/repo' : `${ghHost}/org/repo`, host: ghHost });
    if (gate !== undefined) return gate;
    if (args[0] === 'issue' && args[1] === 'view') {
      const n = Number(args[2]);
      if (args[6] === SUB_ISSUE_FIELDS) throw new Error(`gh: no state for #${n}`);
      if (args[6] === 'body' && args.length === 7) {
        return JSON.stringify({ body: Object.prototype.hasOwnProperty.call(bodies, n) ? bodies[n] : '' });
      }
      if (args[6] === 'labels,comments') {
        const t = targetLabels[n];
        return t
          ? JSON.stringify({ labels: t.labels.map((name) => ({ name })), comments: t.comments || [] })
          : JSON.stringify({ labels: parentLabels.map((name) => ({ name })), comments: parentComments });
      }
    }
    return '';
  };
  const deps = { git: gitFake, gh: fakeGh, gateDeps };
  const result = runVerify({ runDir, base: 'main', repoRoot, deps });
  return { row: result.rows.find((r) => r.check === 'acceptance-labeling'), calls, deps, repoRoot };
}
const BODY_TEXT_AC2 = {
  records: [20],
  bodies: { 20: 'Surface: backend\nParent: #12\n', 12: '- [x] #20\n- [ ] #21\n' },
  states: { 20: { state: 'OPEN', labels: ['risk:high'] }, 21: { state: 'open', labels: ['risk:high'] } },
};

test('AC2.1/AC2.2: body-text resolveParent reads the Parent line and targets the parent', () => {
  const { row, calls, deps, repoRoot } = bodyTextRow(BODY_TEXT_AC2);
  assert.deepStrictEqual(resolveParent(20, deps, repoRoot, 'body-text', ORG_REPO), { ok: true, parent: 12 });
  assert.strictEqual(calls.filter(isGraphqlCall).length, 0, 'body-text must issue no GraphQL Issue.parent call');
  assert.doesNotMatch(row.detail, /#20: missing demo:pending or accept:pending label/);
  assert.ok(!calls.some((a) => isIssueViewCall(a, 20, 'labels,comments')), 'the run record #20 is never checked as a target; its parent #12 is');
});

test('AC3.1: body-text parent gate not due with one sibling open', () => {
  const { row } = bodyTextRow(BODY_TEXT_AC2);
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /parent gate #12 not due — 1 sibling sub-issue\(s\) open/);
});

test('body-text gatherParentFacts upper-cases state and reduces labels to names', () => {
  const { deps, repoRoot } = bodyTextRow(BODY_TEXT_AC2);
  const result = gatherParentFacts(12, deps, repoRoot, 'body-text', ORG_REPO);
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  assert.deepStrictEqual(result.facts.subIssues.map((s) => ({ number: s.number, state: s.state, labels: s.labels })), [
    { number: 20, state: 'OPEN', labels: ['risk:high'] },
    { number: 21, state: 'OPEN', labels: ['risk:high'] },
  ]);
});

test('AC4.1: body-text record with no Parent line is checked as its own target', () => {
  const { row, calls, deps, repoRoot } = bodyTextRow({ records: [20], bodies: { 20: 'Surface: backend\n' } });
  assert.deepStrictEqual(resolveParent(20, deps, repoRoot, 'body-text', ORG_REPO), { ok: true, parent: null });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#20: missing demo:pending or accept:pending label/);
  assert.ok(calls.some((a) => isIssueViewCall(a, 20, 'labels,comments')), 'the record is its own target');
  assert.ok(bodyCalls(calls, 20).length >= 1, 'expected a body fetch for #20');
  assert.strictEqual(calls.filter(isGraphqlCall).length, 0);
});

test('body-text record whose body is null resolves parent null', () => {
  const { calls, deps, repoRoot } = bodyTextRow({ records: [20], bodies: { 20: null } });
  assert.deepStrictEqual(resolveParent(20, deps, repoRoot, 'body-text', ORG_REPO), { ok: true, parent: null });
  assert.ok(bodyCalls(calls, 20).length >= 1);
  assert.strictEqual(calls.filter(isGraphqlCall).length, 0);
});

test('AC5.1: body-text body fetch throw renders unknown, never fail', () => {
  const { row } = bodyTextRow({ ...BODY_TEXT_AC2, bodyThrows: true });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /#20: gh issue view \(body\) failed/);
});

// The parent-body read is its own failure point: the run record's body read succeeds,
// so only the shared core's gather (gatherParentFacts' GhFailure catch) can turn this into `unknown`.
test('AC5.2: body-text parent body fetch throw renders unknown, never fail', () => {
  const { row, calls } = bodyTextRow({ ...BODY_TEXT_AC2, bodyThrowsFor: [12] });
  assert.ok(bodyCalls(calls, 20).length >= 1, 'the run record #20 body read succeeds first');
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /#20: parent-gate gather failed for parent #12 \(gh issue view 12: gh: body fetch failed\)/);
});

test('body-text reply with no string body is a gather failure, not a parentless record', () => {
  for (const reply of [{}, { body: 7 }, { body: ['Parent: #12'] }, null]) {
    const deps = { git: () => '', gh: () => JSON.stringify(reply) };
    const result = resolveParent(20, deps, process.cwd(), 'body-text', ORG_REPO);
    assert.strictEqual(result.ok, false, JSON.stringify(reply));
    assert.match(result.error, /could not parse body for #20|failed for #20/, JSON.stringify(reply));
  }
});

test('body-text unparseable body JSON is a gather failure, not a fail', () => {
  const calls = [];
  const deps = { git: () => '', gh: (args) => { calls.push(args); return 'not json'; } };
  const result = resolveParent(20, deps, process.cwd(), 'body-text', ORG_REPO);
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /^gh issue view \(body\) failed for #20 \(/);
});

test('body-text parent with no task list renders unknown', () => {
  const { row } = bodyTextRow({ records: [20], bodies: { 20: 'Parent: #12\n', 12: 'no task list' } });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /no sub-issues enumerated for parent #12/);
});

test('body-text sub-issue state fetch failure renders unknown', () => {
  const { row } = bodyTextRow({
    records: [20],
    bodies: { 20: 'Parent: #12\n', 12: '- [x] #20\n- [ ] #21\n' },
    states: { 20: { state: 'OPEN', labels: [] } },
  });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /#20: parent-gate gather failed for parent #12 \(gh issue view 21: gh: no state for #21\)/);
});

// Clarification 3: a malformed sub-issue reply stays a gather failure (the core's GhFailure), never a skip.
test('body-text sub-issue with a non-string state is a gather failure', () => {
  const world = { bodies: { 12: '- [ ] #21\n' }, issues: { 21: { raw: { labels: [], state: null } } } };
  const result = gatherParentFacts(12, { gh: (args) => parentGateReply(args, world) }, process.cwd(), 'body-text', ORG_REPO);
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /^parent-gate gather failed for parent #12 \(gh issue view 21: unexpected output/);
  assert.match(result.error, /state is not a string/);
});

// Review finding (#4805): only the core's GhFailure is a gather failure; any other throw is a bug and
// must propagate, not hide behind `unknown`. `parent: null` with no `subIssue` makes the core throw a
// TypeError before any gh read.
test('gatherParentFacts lets a non-GhFailure throw from the core propagate', () => {
  const calls = [];
  assert.throws(
    () => gatherParentFacts(null, { gh: (args) => { calls.push(args); return ''; } }, process.cwd(), 'native', ORG_REPO),
    (err) => err instanceof TypeError && /exactly one of subIssue and parent/.test(err.message),
  );
  assert.deepStrictEqual(calls, [], 'the core threw before any gh read');
});

test('body-text sub-issue with a malformed labels entry renders unknown as a parse failure, not a fetch failure', () => {
  for (const rawLabels of [[null], ['risk:high'], [{ name: 7 }], [{}], null, 'x']) {
    const { row } = bodyTextRow({
      records: [20],
      bodies: { 20: 'Parent: #12\n', 12: '- [x] #20\n- [ ] #21\n' },
      states: { 20: { state: 'OPEN', labels: [] }, 21: { state: 'OPEN', labels: [], rawLabels } },
    });
    assert.strictEqual(row.result, 'unknown', row.detail);
    assert.match(row.detail, /#20: parent-gate gather failed for parent #12/, JSON.stringify(rawLabels));
    assert.match(row.detail, /unexpected output/, JSON.stringify(rawLabels));
  }
});

test('body-text sub-issue with a missing or empty labels key still enumerates with labels []', () => {
  for (const reply of [{ state: 'open' }, { state: 'open', labels: [] }]) {
    const world = { bodies: { 12: '- [ ] #21\n' }, issues: { 21: { raw: reply } } };
    const result = gatherParentFacts(12, { gh: (args) => parentGateReply(args, world) }, process.cwd(), 'body-text', ORG_REPO);
    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.deepStrictEqual(result.facts.subIssues[0].labels, []);
    assert.strictEqual(result.facts.subIssues[0].state, 'OPEN');
  }
});

test('body-text parent shared by two run records is enumerated once', () => {
  const { calls, row } = bodyTextRow({
    records: [20, 21],
    bodies: { 20: 'Parent: #12\n', 21: 'Parent: #12\n', 12: '- [ ] #20\n- [ ] #21\n' },
    states: { 20: { state: 'OPEN', labels: ['risk:high'] }, 21: { state: 'OPEN', labels: ['risk:high'] } },
  });
  assert.strictEqual(bodyCalls(calls, 12).length, 1, 'parent #12 body fetched once');
  assert.strictEqual(calls.filter((a) => isIssueViewCall(a, 20, SUB_ISSUE_FIELDS)).length, 1);
  assert.strictEqual(calls.filter((a) => isIssueViewCall(a, 12, 'labels,comments')).length, 1, 'parent #12 checked once');
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#12: missing demo:pending or accept:pending label/);
});

test('AC6.1: explicit native issues no body fetch', () => {
  const { calls, row } = parentGateRow({
    records: [900],
    subIssues: [
      { number: 900, state: 'open', labels: ['risk:high'] },
      { number: 901, state: 'closed', labels: ['risk:high'] },
    ],
  });
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.strictEqual(calls.filter((a) => a.includes('--json') && a.includes('body')).length, 0, 'native issues no body fetch');
});

test('AC7.1: no policy.yml takes the body-text path', () => {
  const { row, calls } = bodyTextRow({ ...BODY_TEXT_AC2, policyRaw: null });
  assert.ok(bodyCalls(calls, 20).length >= 1, 'expected a body fetch');
  assert.strictEqual(calls.filter(isGraphqlCall).length, 0);
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /parent gate #12 not due — 1 sibling sub-issue\(s\) open/);
});

test('AC10.1/AC11.1: body-text Parent line absent from the parent task list is a logged mismatch, not a gate member, checked as its own target', () => {
  const { row, calls } = bodyTextRow({
    records: [20, 22],
    bodies: { 20: 'Parent: #12\n', 22: 'Parent: #12\n', 12: '- [x] #20\n' },
    states: { 20: { state: 'OPEN', labels: ['risk:high'] } },
    parentLabels: ['demo:pending'],
    parentComments: [TRUSTED_BRIEF],
    targetLabels: { 22: { labels: [], comments: [] } },
  });
  assert.match(row.detail, /#22: Parent: #12 line not in #12's task list — mismatch, not counted in #12's gate; checked as its own target/);
  assert.strictEqual(calls.filter((a) => isIssueViewCall(a, 22, SUB_ISSUE_FIELDS)).length, 0, '#22 never enters the gate');
  assert.strictEqual(bodyCalls(calls, 12).length, 1, 'parent #12 enumerated once');
  assert.ok(calls.some((a) => isIssueViewCall(a, 12, 'labels,comments')), 'the due gate makes #12 a checked target');
  assert.ok(calls.some((a) => isIssueViewCall(a, 22, 'labels,comments')), '#22 is checked as its own target');
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /#22: missing demo:pending or accept:pending label/);
  assert.doesNotMatch(row.detail, /#12: missing/, 'the due, labeled parent #12 passes');
});

test('AC11.2: a lone unlisted record with demo:pending and a confirmed brief passes with the mismatch note', () => {
  const { row, calls } = bodyTextRow({
    records: [22],
    bodies: { 22: 'Parent: #12\n', 12: '- [ ] #20\n' },
    states: { 20: { state: 'OPEN', labels: [] } },
    targetLabels: { 22: { labels: ['demo:pending'], comments: [TRUSTED_BRIEF] } },
  });
  assert.strictEqual(row.result, 'pass', row.detail);
  assert.match(row.detail, /#22: Parent: #12 line not in #12's task list — mismatch, not counted in #12's gate; checked as its own target/);
  assert.ok(!calls.some((a) => isIssueViewCall(a, 12, 'labels,comments')), '#12 is never a target');
});

test('body-text mismatch note rides a fail row alongside a not-due parent-gate skip', () => {
  const { row } = bodyTextRow({
    records: [20, 22],
    bodies: { 20: 'Parent: #12\n', 22: 'Parent: #12\n', 12: '- [ ] #20\n- [ ] #21\n' },
    states: { 20: { state: 'OPEN', labels: ['risk:high'] }, 21: { state: 'OPEN', labels: ['risk:high'] } },
    targetLabels: { 22: { labels: [], comments: [] } },
  });
  // #22 is unlisted: it is its own target and fails; the gate for #12 is not due.
  assert.strictEqual(row.result, 'fail', row.detail);
  assert.match(row.detail, /parent gate #12 not due/);
  assert.match(row.detail, /#22: Parent: #12 line not in #12's task list/);
});

// Item 3 (fix round): the target's `parent` flag must not depend on record
// order. Run records resolve in ascending order, so the two orderings of "a
// run record is also another run record's parent" are two fixtures: the parent
// sorts first (12 < 20: it is seen standalone before its child names it) or
// last (20 < 30: the child names it first). Both must gate the parent: #21 is
// still open, so the gate is not due, rather than #12/#30 being checked
// standalone and failing `missing demo:pending`.
const BODY_TEXT_ORDER_STATES = { 20: { state: 'OPEN', labels: ['risk:high'] }, 21: { state: 'OPEN', labels: ['risk:high'] } };
test('body-text: a run record that is also its sibling-run-record\'s parent is gated, parent sorted first', () => {
  const { row, calls } = bodyTextRow({
    records: [12, 20],
    bodies: { 12: '- [x] #20\n- [ ] #21\n', 20: 'Parent: #12\n' },
    states: BODY_TEXT_ORDER_STATES,
  });
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /parent gate #12 not due — 1 sibling sub-issue\(s\) open/);
  assert.doesNotMatch(row.detail, /missing demo:pending/);
  assert.strictEqual(bodyCalls(calls, 12).length, 2, 'once as #12\'s own record body, once as the parent task list; #12 is not re-enumerated');
});
test('body-text: a run record that is also its sibling-run-record\'s parent is gated, parent sorted last', () => {
  const { row } = bodyTextRow({
    records: [20, 30],
    bodies: { 20: 'Parent: #30\n', 30: '- [x] #20\n- [ ] #21\n' },
    states: BODY_TEXT_ORDER_STATES,
  });
  assert.strictEqual(row.result, 'skip', row.detail);
  assert.match(row.detail, /parent gate #30 not due — 1 sibling sub-issue\(s\) open/);
  assert.doesNotMatch(row.detail, /missing demo:pending/);
});

// Item 2 (fix round), characterization: under `native` the dedupe still runs
// before the enumeration. A run record (#898) that is also another run
// record's (#900) native parent is checked standalone, exactly as before this
// record: no sub-issue read is issued for it, so a failure there cannot turn
// the row `unknown`. (The parent-first order is native-only order-dependent --
// upgrading #898 to a gated parent would need the very sub-issue read this
// pins as absent; the native path is left byte-for-byte as it was.)
test('native: records [898, 900] with 900 under run record 898 check 898 standalone and issue no sub-issue page read', () => {
  const runDir = makeTmpDir('verify-acceptance-native-parentfirst-');
  const repoRoot = makeCleanRepoRoot();
  writePolicy(repoRoot, 'work-links: native\n');
  writeSpecFile(runDir, '898', 898);
  writeSpecFile(runDir, '900', 900);
  const calls = [];
  const fakeGh = (args) => {
    calls.push(args);
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) {
      const n = parentQueryNumber(args);
      return parentGraphqlResponse(n, n === 900 ? 898 : null);
    }
    if (isSubIssuesPage(args)) throw new Error('the sub-issue page must not be reached for a standalone-seen parent');
    if (args.includes('labels,comments')) return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: [TRUSTED_BRIEF] });
    return '';
  };
  const git = fakeOriginGit((args) => (args[0] === 'log' ? 'Fixes #898\nFixes #900\n' : ''));
  const result = runVerify({ runDir, base: 'main', repoRoot, deps: { git, gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'pass', row.detail);
  assert.strictEqual(calls.filter(isSubIssuesPage).length, 0, 'no sub-issue page read');
  assert.strictEqual(calls.filter((a) => a.includes('labels,comments') && a[2] === '898').length, 1, '#898 checked once, standalone');
  assert.strictEqual(calls.filter((a) => a.includes('labels,comments') && a[2] === '900').length, 0, '#900 is deduped into target #898');
});

// A parent whose enumeration fails is one gather failure, however many run
// records name it: the first record's line carries it, a later record naming
// the same parent adds no second line (the per-parent `cached` guard).
test('native: two run records under one parent whose sub-issue read throws yield exactly one failure line', () => {
  const { row } = parentGateRow({
    records: [900, 901],
    throwWhen: (key) => key.includes('subIssues(first:100)'),
  });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.strictEqual(row.detail.split('; ').length, 1, `expected one failure line, got: ${row.detail}`);
  assert.match(row.detail, /^#900: parent-gate gather failed for parent #898 \(/);
});

test('body-text: two run records under one parent with no task list yield exactly one failure line', () => {
  const { row, calls } = bodyTextRow({
    records: [20, 22],
    bodies: { 20: 'Parent: #12\n', 22: 'Parent: #12\n', 12: 'no task list' },
  });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.strictEqual(row.detail.split('; ').length, 1, `expected one failure line, got: ${row.detail}`);
  assert.match(row.detail, /^#20: no sub-issues enumerated for parent #12$/);
  assert.strictEqual(bodyCalls(calls, 12).length, 1, 'the failed enumeration is cached, not refetched for #22');
});

test('acceptance-labeling renders unknown when a sub-issue line carries no string state', () => {
  const { row } = parentGateRow({
    records: [900],
    subIssues: [{ number: 900, state: 'open', labels: ['risk:high'] }],
    issuesOver: { 900: { raw: { labels: [{ name: 'risk:high' }] } } },
  });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /#900: parent-gate gather failed for parent #898/);
  assert.match(row.detail, /unexpected output/);
});

test('acceptance-labeling check passes via the pr-first pointer+brief form (full brief on the PR, pointer on the issue)', () => {
  const runDir = makeTmpDir('verify-acceptance-prpointer-pass-');
  writeSpecFile(runDir, '900', 900);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args[0] === 'pr' && args[1] === 'view') {
      return JSON.stringify({ comments: [{ body: '<!-- run-comment: brief -->\n\n## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' }] });
    }
    if (args.includes('labels,comments')) {
      return JSON.stringify({
        labels: [{ name: 'demo:pending' }],
        comments: [{ body: 'Verification Brief posted to PR #1199: https://github.com/org/repo/pull/1199', authorAssociation: 'MEMBER' }],
      });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'pass');
});

test('acceptance-labeling check fails when the pr-first pointer is present but the PR carries no confirmed brief', () => {
  const runDir = makeTmpDir('verify-acceptance-prpointer-fail-');
  writeSpecFile(runDir, '900', 900);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ comments: [] });
    if (args.includes('labels,comments')) {
      return JSON.stringify({
        labels: [{ name: 'demo:pending' }],
        comments: [{ body: 'Verification Brief posted to PR #1199: https://github.com/org/repo/pull/1199', authorAssociation: 'MEMBER' }],
      });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /PR #1199/);
});

// #3358: a Verification Brief marker only counts when GitHub attests its
// author is an owner, member, or collaborator (comment-trust.js). An untrusted
// marker comment takes the same path as "no such comment" and is named in the
// row's detail as `ignored: ...`.
function acceptanceTrustRow({ issueComments, prComments, withPr }) {
  const runDir = makeTmpDir('verify-acceptance-trust-');
  writeSpecFile(runDir, '900', 900);
  if (withPr) fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const prViews = [];
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args[0] === 'pr' && args[1] === 'view') {
      // Other checks in this pass also run gh pr view (--json body / commits);
      // only the acceptance-labeling comments read is tracked.
      if (args.includes('comments')) prViews.push(args);
      return JSON.stringify({ comments: prComments || [] });
    }
    if (args.includes('labels,comments')) return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: issueComments });
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  return { row: result.rows.find((r) => r.check === 'acceptance-labeling'), prViews };
}

const TRUST_BRIEF_BODY = '## Verification Brief\n### Confirmed\n';
const TRUST_POINTER_BODY = 'Verification Brief posted to PR #1199: https://github.com/org/repo/pull/1199';
const TRUST_PR_BRIEF_BODY = '<!-- run-comment: brief -->\n\n## Verification Brief\n### Confirmed\n';

test('AC2.1: an issue brief authored NONE fails acceptance-labeling and names the ignored comment', () => {
  const { row } = acceptanceTrustRow({
    issueComments: [{ body: TRUST_BRIEF_BODY, url: 'https://x/c1', author: { login: 'eve' }, authorAssociation: 'NONE' }],
  });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /no comment carries a confirmed Verification Brief/);
  assert.match(row.detail, /ignored: skipped marker comment https:\/\/x\/c1 by eve \(NONE\)/);
});

test('AC2.1: an issue brief with no association at all fails closed and says "no association"', () => {
  const { row } = acceptanceTrustRow({
    issueComments: [{ body: TRUST_BRIEF_BODY, url: 'https://x/c1', author: { login: 'eve' } }],
  });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /ignored: skipped marker comment https:\/\/x\/c1 by eve \(no association\)/);
});

test('AC2.1: an untrusted pointer is not followed', () => {
  const { row, prViews } = acceptanceTrustRow({
    withPr: true,
    issueComments: [{ body: TRUST_POINTER_BODY, url: 'https://x/p1', author: { login: 'eve' }, authorAssociation: 'NONE' }],
    prComments: [{ body: TRUST_PR_BRIEF_BODY, url: 'https://x/pr1', author: { login: 'eve' }, authorAssociation: 'MEMBER' }],
  });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /ignored: skipped marker comment https:\/\/x\/p1 by eve \(NONE\)/);
  assert.deepStrictEqual(prViews, [], 'gh pr view must not run for an untrusted pointer');
});

test('AC2.1: an untrusted PR brief does not satisfy a trusted pointer', () => {
  const { row } = acceptanceTrustRow({
    withPr: true,
    issueComments: [{ body: TRUST_POINTER_BODY, url: 'https://x/p1', author: { login: 'bot' }, authorAssociation: 'MEMBER' }],
    prComments: [{ body: TRUST_PR_BRIEF_BODY, url: 'https://x/pr1', author: { login: 'eve' }, authorAssociation: 'NONE' }],
  });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /pointer to PR #1199 found but no confirmed Verification Brief on PR #1199/);
  assert.match(row.detail, /ignored: skipped marker comment https:\/\/x\/pr1 by eve \(NONE\)/);
});

test('AC2.2: the same issue brief authored MEMBER passes', () => {
  const { row } = acceptanceTrustRow({
    issueComments: [{ body: TRUST_BRIEF_BODY, url: 'https://x/c1', author: { login: 'eve' }, authorAssociation: 'MEMBER' }],
  });
  assert.strictEqual(row.result, 'pass');
  assert.strictEqual(row.detail, '');
});

test('AC2.2: the same pointer authored MEMBER is followed and passes', () => {
  const { row, prViews } = acceptanceTrustRow({
    withPr: true,
    issueComments: [{ body: TRUST_POINTER_BODY, url: 'https://x/p1', author: { login: 'eve' }, authorAssociation: 'MEMBER' }],
    prComments: [{ body: TRUST_PR_BRIEF_BODY, url: 'https://x/pr1', author: { login: 'eve' }, authorAssociation: 'MEMBER' }],
  });
  assert.strictEqual(row.result, 'pass');
  assert.strictEqual(row.detail, '');
  assert.strictEqual(prViews.length, 1);
});

test('AC2.2: the same PR brief authored COLLABORATOR satisfies a trusted pointer', () => {
  const { row } = acceptanceTrustRow({
    withPr: true,
    issueComments: [{ body: TRUST_POINTER_BODY, url: 'https://x/p1', author: { login: 'bot' }, authorAssociation: 'OWNER' }],
    prComments: [{ body: TRUST_PR_BRIEF_BODY, url: 'https://x/pr1', author: { login: 'eve' }, authorAssociation: 'COLLABORATOR' }],
  });
  assert.strictEqual(row.result, 'pass');
});

// #4611: the acceptance packet is the current form of the comment this check
// looks for; the brief forms above stay readable for records that predate it.
const PACKET_BODY = '<!-- acceptance-packet: v1 -->\n## Acceptance packet — #900';
const PACKET_V2_BODY = '<!-- acceptance-packet: v2 -->\n## Acceptance packet — #900';
const packetComment = (body, authorAssociation) => ({ body, url: 'https://x/ap1', author: { login: 'eve' }, authorAssociation });

test('#4611: a trusted acceptance packet under demo:pending passes', () => {
  const { row } = acceptanceTrustRow({ issueComments: [packetComment(PACKET_BODY, 'MEMBER')] });
  assert.strictEqual(row.result, 'pass');
  assert.strictEqual(row.detail, '');
});

test('#4611: a trusted packet on a pr-first run passes without reading the PR', () => {
  const { row, prViews } = acceptanceTrustRow({ withPr: true, issueComments: [packetComment(PACKET_BODY, 'MEMBER')] });
  assert.strictEqual(row.result, 'pass');
  assert.deepStrictEqual(prViews, []);
});

test('#4611: a packet authored NONE fails and names the skipped comment', () => {
  const { row } = acceptanceTrustRow({ issueComments: [packetComment(PACKET_BODY, 'NONE')] });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /#900: no comment carries a confirmed Verification Brief/);
  assert.match(row.detail, /ignored: skipped marker comment https:\/\/x\/ap1 by eve \(NONE\)/);
});

test('#4611: a trusted packet keeps the skip note of an untrusted one on the passing row', () => {
  const { row } = acceptanceTrustRow({
    issueComments: [
      packetComment(PACKET_BODY, 'NONE'),
      { ...packetComment(PACKET_BODY, 'MEMBER'), url: 'https://x/ap2' },
    ],
  });
  assert.strictEqual(row.result, 'pass');
  assert.match(row.detail, /ignored: skipped marker comment https:\/\/x\/ap1 by eve \(NONE\)/);
});

test('#4611: a trusted packet of an unknown schema version fails as unreadable, naming the version', () => {
  const { row } = acceptanceTrustRow({ issueComments: [packetComment(PACKET_V2_BODY, 'MEMBER')] });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /#900: acceptance packet comment is unreadable \(schemaVersion 2\)/);
});

test('#4611: an unreadable packet is not rescued by a legacy brief beside it', () => {
  const { row } = acceptanceTrustRow({
    issueComments: [packetComment(PACKET_V2_BODY, 'MEMBER'), packetComment(TRUST_BRIEF_BODY, 'MEMBER')],
  });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /unreadable \(schemaVersion 2\)/);
});

test('#4611: a legacy brief still passes beside an untrusted packet, with the skip note', () => {
  const { row } = acceptanceTrustRow({
    issueComments: [packetComment(PACKET_BODY, 'NONE'), { ...packetComment(TRUST_BRIEF_BODY, 'MEMBER'), url: 'https://x/b1' }],
  });
  assert.strictEqual(row.result, 'pass');
  assert.match(row.detail, /ignored: skipped marker comment https:\/\/x\/ap1 by eve \(NONE\)/);
});

test('#4611: the marker counts only as the whole first line', () => {
  for (const body of [`see ${PACKET_BODY}`, `${PACKET_BODY.split('\n')[0]} trailing\n## Acceptance packet — #900`, `\n${PACKET_BODY}`]) {
    const { row } = acceptanceTrustRow({ issueComments: [packetComment(body, 'MEMBER')] });
    assert.strictEqual(row.result, 'fail', body);
    assert.match(row.detail, /no comment carries a confirmed Verification Brief/, body);
  }
});

test('#4611: the none failure names both forms it looked for', () => {
  const { row } = acceptanceTrustRow({ issueComments: [] });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /#900: no comment carries a confirmed Verification Brief or an acceptance packet/);
});

test('#4611: an untrusted comment holding the marker and the brief is named once', () => {
  const both = `${PACKET_BODY}\n${TRUST_BRIEF_BODY}`;
  const note = 'skipped marker comment https://x/ap1 by eve (NONE)';
  const failing = acceptanceTrustRow({ issueComments: [packetComment(both, 'NONE')] }).row;
  assert.strictEqual(failing.result, 'fail');
  assert.strictEqual(failing.detail.split(note).length - 1, 1, failing.detail);

  const passing = acceptanceTrustRow({
    issueComments: [packetComment(both, 'NONE'), { ...packetComment(TRUST_BRIEF_BODY, 'MEMBER'), url: 'https://x/b1' }],
  }).row;
  assert.strictEqual(passing.result, 'pass');
  assert.strictEqual(passing.detail.split(note).length - 1, 1, passing.detail);
});

// Decision Q1's parent gate posts a legacy brief, and a record with sub-issues and no
// parent takes the no-parent path with a packet, so a resolved parent reads both forms.
function parentTargetRow(comments) {
  const runDir = makeTmpDir('verify-acceptance-parent-target-');
  const repoRoot = makeCleanRepoRoot();
  writePolicy(repoRoot, 'work-links: native\n');
  writeSpecFile(runDir, '900', 900);
  const world = gateWorld(898, [{ number: 900, state: 'closed', labels: ['risk:high'] }], ['demo:pending']);
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    const gate = parentGateReply(args, world);
    if (gate !== undefined) return gate;
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), 898);
    if (args.includes('labels,comments')) return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments });
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot, deps: { git: fakeOriginGit(), gh: fakeGh } });
  return result.rows.find((r) => r.check === 'acceptance-labeling');
}

test('#4611: a parent target passes on a v1 packet with no legacy brief', () => {
  const row = parentTargetRow([packetComment(PACKET_BODY, 'MEMBER')]);
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('#4611: a parent target with a v2 packet beside a legacy brief fails as unreadable', () => {
  const row = parentTargetRow([packetComment(PACKET_V2_BODY, 'MEMBER'), packetComment(TRUST_BRIEF_BODY, 'MEMBER')]);
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /#898: acceptance packet comment is unreadable \(schemaVersion 2\)/);
});

test('#4611: a parent target still passes on a legacy brief alone', () => {
  assert.strictEqual(parentTargetRow([packetComment(TRUST_BRIEF_BODY, 'MEMBER')]).result, 'pass');
});

test('#4611: a packet does not stand in for the pending label', () => {
  const runDir = makeTmpDir('verify-acceptance-packet-nolabel-');
  writeSpecFile(runDir, '900', 900);
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args.includes('labels,comments')) return JSON.stringify({ labels: [], comments: [packetComment(PACKET_BODY, 'MEMBER')] });
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /#900: missing demo:pending or accept:pending label/);
});

// #3333: in a multi-spec run the Verification Brief lands on the shared PR as
// `<!-- run-comment: brief:{n} -->`; acceptance-labeling reads that marker
// first and falls back to the plain `brief` marker (single-spec / pre-change).
const QUALIFIED_BRIEF = (n) => `<!-- run-comment: brief:${n} -->\n\n## Verification Brief\n### Confirmed\n`;
const MEMBER_POINTER = [{ body: TRUST_POINTER_BODY, url: 'https://x/p1', author: { login: 'bot' }, authorAssociation: 'MEMBER' }];
const memberPrComment = (body, url) => ({ body, url, author: { login: 'bot' }, authorAssociation: 'MEMBER' });

test('AC4.1: acceptance-labeling passes via a spec-qualified brief:{n} PR comment', () => {
  const { row } = acceptanceTrustRow({ withPr: true, issueComments: MEMBER_POINTER,
    prComments: [memberPrComment(QUALIFIED_BRIEF(900), 'https://x/pr1')] });
  assert.strictEqual(row.result, 'pass', row.detail);
});

test("AC1.1: a sibling spec's brief:{m} does not satisfy #n", () => {
  const { row } = acceptanceTrustRow({ withPr: true, issueComments: MEMBER_POINTER,
    prComments: [901, 9000].map((m) => memberPrComment(QUALIFIED_BRIEF(m), `https://x/pr${m}`)) });
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /pointer to PR #1199 found but no confirmed Verification Brief on PR #1199/);
  assert.match(row.detail, /looked for brief:900, then brief/);
});

test('AC3.1: acceptance-labeling falls back to the plain brief marker (single-spec / pre-change brief)', () => {
  const { row } = acceptanceTrustRow({ withPr: true, issueComments: MEMBER_POINTER,
    prComments: [memberPrComment(TRUST_PR_BRIEF_BODY, 'https://x/pr1')] });
  assert.strictEqual(row.result, 'pass', row.detail);
});

test('AC4.1: an untrusted brief:{n} falls back to a trusted plain brief and names the skipped comment', () => {
  const { row } = acceptanceTrustRow({ withPr: true, issueComments: MEMBER_POINTER, prComments: [
    { body: QUALIFIED_BRIEF(900), url: 'https://x/q1', author: { login: 'eve' }, authorAssociation: 'NONE' },
    memberPrComment(TRUST_PR_BRIEF_BODY, 'https://x/pr1'),
  ] });
  assert.strictEqual(row.result, 'pass', row.detail);
  assert.match(row.detail, /ignored: skipped marker comment https:\/\/x\/q1 by eve \(NONE\)/);
});

test('a trusted brief after an untrusted one passes and still names the skipped one', () => {
  const { row } = acceptanceTrustRow({
    issueComments: [
      { body: TRUST_BRIEF_BODY, url: 'https://x/c1', author: { login: 'eve' }, authorAssociation: 'NONE' },
      { body: TRUST_BRIEF_BODY, url: 'https://x/c2', author: { login: 'tom' }, authorAssociation: 'MEMBER' },
    ],
  });
  assert.strictEqual(row.result, 'pass');
  assert.match(row.detail, /^ignored: skipped marker comment https:\/\/x\/c1 by eve \(NONE\)/);
});

test('a failing row still names the comments a passing target skipped', () => {
  const runDir = makeTmpDir('verify-acceptance-trust-mixed-');
  writeSpecFile(runDir, '900', 900);
  writeSpecFile(runDir, '901', 901);
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args.includes('labels,comments')) {
      // #900 passes via a trusted brief after an untrusted one; #901 has no brief at all.
      if (args.includes('900')) {
        return JSON.stringify({
          labels: [{ name: 'demo:pending' }],
          comments: [
            { body: TRUST_BRIEF_BODY, url: 'https://x/c900', author: { login: 'eve' }, authorAssociation: 'NONE' },
            { body: TRUST_BRIEF_BODY, url: 'https://x/c900b', author: { login: 'tom' }, authorAssociation: 'MEMBER' },
          ],
        });
      }
      return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: [] });
    }
    return '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: fakeOriginGit(), gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'fail');
  assert.match(row.detail, /#901: no comment carries a confirmed Verification Brief/);
  assert.match(row.detail, /; ignored \(#900\): skipped marker comment https:\/\/x\/c900 by eve \(NONE\)/);
  assert.ok(
    row.detail.indexOf('#901:') < row.detail.indexOf('ignored (#900)'),
    'passing-target notes follow the failing lines'
  );
});

test('an untrusted comment that carries no brief marker is not named as ignored', () => {
  const { row } = acceptanceTrustRow({
    issueComments: [{ body: 'looks good to me', url: 'https://x/c1', author: { login: 'eve' }, authorAssociation: 'NONE' }],
  });
  assert.strictEqual(row.result, 'fail');
  assert.doesNotMatch(row.detail, /ignored/);
});

// A parent gather failure caused by an unresolvable owner/repo (git remote
// missing/unparseable) is the same tooling-gap class as a GraphQL throw --
// it must also render 'unknown', never 'fail', since resolveParent never
// even reaches `deps.gh` on this path.
test('acceptance-labeling check renders unknown when owner/repo cannot be resolved from the git remote', () => {
  const runDir = makeTmpDir('verify-acceptance-noremote-');
  writeSpecFile(runDir, '900', 900);
  const fakeGh = (args) => (args[0] === '--version' ? 'gh version 2.0.0' : '');
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git: () => '', gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'unknown');
  assert.match(row.detail, /#900.*could not resolve owner\/repo/);
});

// #4805 Clarifications 4, 5 and 8: any input bin/parent-gate.js refuses or cannot read renders
// `unknown`, never `skip` or a default, before the check reads anything from gh. The fixture's
// git log carries `Fixes #900`, so carrier-commit never falls back to its own gh reads.
function refusalRow({ origin = 'https://github.com/org/repo.git', policyRaw = 'work-links: native\n', policyAsDir = false, gateDeps }) {
  const runDir = makeTmpDir('verify-acceptance-refusal-');
  const repoRoot = makeCleanRepoRoot();
  if (policyAsDir) fs.mkdirSync(path.join(repoRoot, '.claude-tweaks', 'policy.yml'), { recursive: true });
  else writePolicy(repoRoot, policyRaw);
  writeSpecFile(runDir, '900', 900);
  const calls = [];
  const fakeGh = (args) => {
    calls.push(args);
    return args[0] === '--version' ? 'gh version 2.0.0' : '';
  };
  const git = (args) => {
    if (args[0] === 'remote') return origin;
    return args[0] === 'log' ? 'Fixes #900\n' : '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot, deps: { git, gh: fakeGh, gateDeps } });
  return { row: result.rows.find((r) => r.check === 'acceptance-labeling'), calls: calls.filter((a) => a[0] !== '--version') };
}
const NO_HOSTS_FILE = { env: {}, readFile: () => { throw new Error('ENOENT'); } };

test('acceptance-labeling renders unknown when the origin host is refused', () => {
  const { row, calls } = refusalRow({ origin: 'https://git.corp.invalid/org/repo.git', gateDeps: NO_HOSTS_FILE });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /is not a known GitHub host/);
  assert.deepStrictEqual(calls, [], 'no gh call beyond --version');
});

test('acceptance-labeling renders unknown for a non-parent body-text record when the origin is refused', () => {
  const { row, calls } = bodyTextRow({
    records: [20],
    bodies: { 20: 'Surface: backend\n' },
    gitFor: () => 'https://git.corp.invalid/org/repo.git',
    gateDeps: NO_HOSTS_FILE,
  });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /is not a known GitHub host/);
  assert.ok(!calls.some((a) => a.includes('labels,comments')), 'no labels/comments read');
  assert.ok(!calls.some((a) => a.includes('body')), 'no body read');
});

for (const origin of [
  'https://github.com/./repo.git',
  'https://github.com/../repo.git',
  'https://github.com/org/..',
]) {
  test(`acceptance-labeling refuses the dot-segment origin ${origin}`, () => {
    const { row, calls } = refusalRow({ origin });
    assert.strictEqual(row.result, 'unknown', row.detail);
    assert.match(row.detail, /#900: could not resolve owner\/repo/);
    assert.deepStrictEqual(calls, [], 'no gh call beyond --version');
  });
}

test('acceptance-labeling renders unknown when policy.yml sets an invalid work-links', () => {
  const { row, calls } = refusalRow({ policyRaw: 'work-links: bogus\n' });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /invalid work-links "bogus"/);
  assert.deepStrictEqual(calls, [], 'no gh call beyond --version');
});

test('acceptance-labeling renders unknown when policy.yml will not read', () => {
  const { row, calls } = refusalRow({ policyAsDir: true });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /cannot read \.claude-tweaks\/policy\.yml/);
  assert.deepStrictEqual(calls, [], 'no gh call beyond --version');
});

test('a failing sub-issue read renders unknown', () => {
  const { row, calls } = parentGateRow({
    records: [900],
    subIssues: closedSubs3508('risk:high'),
    throwWhen: (key) => key === 'issue view 901 --repo org/repo --json state,stateReason,labels,title,closedByPullRequestsReferences',
  });
  assert.strictEqual(row.result, 'unknown', row.detail);
  assert.match(row.detail, /#900: parent-gate gather failed for parent #898/);
  assert.strictEqual(calls.filter((a) => a.includes('labels,comments')).length, 0, 'no labels/comments read');
});

test('gatherParentFacts threads the spec\'s host into the core\'s --repo', () => {
  const calls = [];
  const spec = { host: 'ghe.example.com', owner: 'org', repo: 'repo' };
  const world = { bodies: { 12: '- [ ] #21\n' }, issues: { 21: { state: 'OPEN', stateReason: '', labels: ['risk:low'] } }, parentLabels: { 12: [] } };
  const gh = (args) => {
    calls.push(args);
    return parentGateReply(args, world, { slug: 'ghe.example.com/org/repo', host: 'ghe.example.com' });
  };
  const result = gatherParentFacts(12, { gh }, process.cwd(), 'body-text', spec);
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  assert.ok(calls.length > 0 && calls.every((a) => a.includes('--repo') && a[a.indexOf('--repo') + 1] === 'ghe.example.com/org/repo'), JSON.stringify(calls));
  assert.ok(calls.some((a) => a.includes('body')), 'the parent body was read through the host-qualified --repo');
});

// Clarification 7: one repository per check run. Every issue/pr read names the origin's repository,
// and every `gh api` read names its host, the native parent GraphQL read included.
const GHE_ORIGIN = 'https://ghe.example.com/org/repo.git';
const GHE_SLUG = 'ghe.example.com/org/repo';
function assertOneRepository(calls, label) {
  const views = calls.filter((a) => (a[0] === 'issue' || a[0] === 'pr') && a[1] === 'view');
  assert.ok(views.length >= 2, `${label}: expected issue/pr view calls, got ${JSON.stringify(calls)}`);
  for (const a of views) assert.strictEqual(a[a.indexOf('--repo') + 1], GHE_SLUG, `${label}: ${a.join(' ')}`);
  const apis = calls.filter((a) => a[0] === 'api');
  for (const a of apis) {
    const at = a.indexOf('--hostname');
    assert.ok(at !== -1 && a[at + 1] === 'ghe.example.com', `${label}: ${a.join(' ')}`);
  }
  return apis;
}

test('acceptance-labeling sends every read for one run to the origin repository (native)', () => {
  const runDir = makeTmpDir('verify-acceptance-onerepo-');
  writeSpecFile(runDir, '900', 900);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 77 } }));
  const calls = [];
  const world = gateWorld(898, closedSubs3508('risk:high'), ['demo:pending']);
  const fakeGh = (args) => {
    if (args[0] === '--version') return 'gh version 2.0.0';
    calls.push(args);
    const gate = parentGateReply(args, world, { slug: GHE_SLUG, host: 'ghe.example.com' });
    if (gate !== undefined) return gate;
    if (isGraphqlCall(args) && parentQueryNumber(args) !== null) return parentGraphqlResponse(parentQueryNumber(args), 898);
    if (args[0] === 'pr' && args.includes('comments')) return JSON.stringify({ comments: [{ body: '<!-- run-comment: brief -->\n\n## Verification Brief\n### Confirmed\n', authorAssociation: 'MEMBER' }] });
    if (args.includes('labels,comments')) {
      return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: [{ body: 'Verification Brief posted to PR #77: https://x/pull/77', authorAssociation: 'MEMBER' }] });
    }
    return '';
  };
  const git = (args) => {
    if (args[0] === 'remote') return GHE_ORIGIN;
    return args[0] === 'log' ? 'Fixes #900\n' : '';
  };
  const result = runVerify({ runDir, base: 'main', repoRoot: makeNativeRepoRoot(), deps: { git, gh: fakeGh, gateDeps: { env: { GH_HOST: 'ghe.example.com' } } } });
  const row = result.rows.find((r) => r.check === 'acceptance-labeling');
  assert.strictEqual(row.result, 'pass', row.detail);
  const apis = assertOneRepository(calls, 'native');
  assert.ok(apis.some((a) => a.some((x) => String(x).startsWith('query=') && String(x).includes('parent{'))), 'the parent GraphQL read was sent');
  assert.ok(calls.some((a) => a[0] === 'pr' && a[1] === 'view'), 'the PR-side brief was read');
});

test('acceptance-labeling sends every read for one run to the origin repository (body-text)', () => {
  const { row, calls } = bodyTextRow({
    records: [20],
    bodies: { 20: 'Surface: backend\nParent: #12\n', 12: '- [x] #20\n- [ ] #21\n' },
    states: { 20: { state: 'OPEN', labels: ['risk:high'] }, 21: { state: 'OPEN', labels: ['risk:high'] } },
    parentLabels: ['demo:pending'],
    parentComments: [TRUSTED_BRIEF],
    gitFor: () => GHE_ORIGIN,
    gateDeps: { env: { GH_HOST: 'ghe.example.com' } },
    ghHost: 'ghe.example.com',
  });
  assert.strictEqual(row.result, 'pass', row.detail);
  const apis = assertOneRepository(calls.filter((a) => a[0] !== '--version'), 'body-text');
  assert.deepStrictEqual(apis, [], 'body-text issues no api read');
  assert.ok(calls.some((a) => a.includes('body') && a.length === 7 && a[2] === '20'), 'the record body read was sent');
});

test('resolvePrNumber falls back to run-state.json one level up when absent at runDir itself (multi-spec subdir case)', () => {
  const parentDir = makeTmpDir('verify-prnum-parent-');
  fs.writeFileSync(path.join(parentDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const subDir = path.join(parentDir, 'spec-900');
  fs.mkdirSync(subDir);
  assert.strictEqual(resolvePrNumber(subDir), 1199);
});

test('resolvePrNumber returns null when neither runDir nor its parent has run-state.json', () => {
  const runDir = makeTmpDir('verify-prnum-none-');
  assert.strictEqual(resolvePrNumber(runDir), null);
});

test('resolvePrNumber returns null when run-state.json exists directly at runDir but carries no pr field', () => {
  const runDir = makeTmpDir('verify-prnum-nopr-');
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'ok' }));
  assert.strictEqual(resolvePrNumber(runDir), null);
});

test('resolvePrNumber (#2858): a per-spec run-state.json carrying only status still finds the parent PR', () => {
  const parentDir = makeTmpDir('verify-prnum-statusonly-');
  fs.writeFileSync(path.join(parentDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const subDir = path.join(parentDir, 'spec-900');
  fs.mkdirSync(subDir);
  fs.writeFileSync(path.join(subDir, 'run-state.json'), JSON.stringify({ status: 'active' }));
  assert.strictEqual(resolvePrNumber(subDir), 1199);
});

test('resolvePrNumber (#2858): a per-spec pr wins over the parent pr; a null per-spec pr falls back to it', () => {
  const parentDir = makeTmpDir('verify-prnum-precedence-');
  fs.writeFileSync(path.join(parentDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const subDir = path.join(parentDir, 'spec-900');
  fs.mkdirSync(subDir);
  fs.writeFileSync(path.join(subDir, 'run-state.json'), JSON.stringify({ pr: { number: 42 } }));
  assert.strictEqual(resolvePrNumber(subDir), 42);
  fs.writeFileSync(path.join(subDir, 'run-state.json'), JSON.stringify({ status: 'active', pr: null }));
  assert.strictEqual(resolvePrNumber(subDir), 1199);
});

test('resolvePrNumber (#2858): a non-spec run dir with no run-state.json does not read a parent directory that happens to hold one', () => {
  const parentDir = makeTmpDir('verify-prnum-gate-');
  fs.writeFileSync(path.join(parentDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const subDir = path.join(parentDir, '2026-10-04T000000-record-1');
  fs.mkdirSync(subDir);
  assert.strictEqual(resolvePrNumber(subDir), null);
});

test('resolvePrNumber (#2858): a parent carrying only prExempt resolves no PR', () => {
  const parentDir = makeTmpDir('verify-prnum-exempt-');
  fs.writeFileSync(path.join(parentDir, 'run-state.json'), JSON.stringify({ prExempt: 'initial-publish' }));
  const subDir = path.join(parentDir, 'spec-900');
  fs.mkdirSync(subDir);
  fs.writeFileSync(path.join(subDir, 'run-state.json'), JSON.stringify({ status: 'active' }));
  assert.strictEqual(resolvePrNumber(subDir), null);
});

function writeExpectations(runDir, data) {
  fs.writeFileSync(path.join(runDir, 'verify-expectations.json'), JSON.stringify(data));
}

test('memory-updates check renders unknown when expectations file is absent', () => {
  const runDir = makeTmpDir('verify-memory-noexp-');
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'memory-updates');
  assert.strictEqual(row.result, 'unknown');
  assert.match(row.detail, /expectations file missing/);
});

test('memory-updates check does not throw on a verify-expectations.json containing literal null, treating it as missing', () => {
  const runDir = makeTmpDir('verify-memory-nullexp-');
  fs.writeFileSync(path.join(runDir, 'verify-expectations.json'), 'null');
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'memory-updates');
  assert.strictEqual(row.result, 'unknown');
  assert.match(row.detail, /expectations file missing/);
});

test('memory-updates check skips when expectations.memory is present but empty', () => {
  const runDir = makeTmpDir('verify-memory-empty-');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [] });
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'memory-updates');
  assert.strictEqual(row.result, 'skip');
  assert.match(row.detail, /nothing recorded/);
});

test('memory-updates check passes when every recorded file and index line exist on disk', () => {
  const runDir = makeTmpDir('verify-memory-pass-');
  const memDir = makeTmpDir('verify-memory-target-');
  const memFile = path.join(memDir, 'insight.md');
  const indexFile = path.join(memDir, 'MEMORY.md');
  fs.writeFileSync(memFile, '# insight');
  fs.writeFileSync(indexFile, '- [insight](insight.md)');
  writeExpectations(runDir, { version: 1, memory: [{ file: memFile, indexFile }], upstream: [] });
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'memory-updates');
  assert.strictEqual(row.result, 'pass');
});

test('memory-updates check fails when recorded file is missing on disk', () => {
  const runDir = makeTmpDir('verify-memory-fail-');
  writeExpectations(runDir, { version: 1, memory: [{ file: '/tmp/does-not-exist-verify-900.md', indexFile: '/tmp/also-missing-900.md' }], upstream: [] });
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'memory-updates');
  assert.strictEqual(row.result, 'fail');
});

// TOCTOU hardening (record #900 whole-branch re-review, Step 3 lens 3c — both
// reproduction-pair agents independently found the same existsSync-then-read
// races). A directory in place of the expected file deterministically
// triggers the same EISDIR failure a delete-mid-read race would, without
// needing to actually race the filesystem.
test('memory-updates check fails (not throws) when the index file is a directory, not a file', () => {
  const runDir = makeTmpDir('verify-memory-toctou-');
  const memDir = makeTmpDir('verify-memory-toctou-target-');
  const memFile = path.join(memDir, 'insight.md');
  fs.writeFileSync(memFile, '# insight');
  const indexFile = path.join(memDir, 'MEMORY.md');
  fs.mkdirSync(indexFile); // a directory where readFileSync expects a file -- EISDIR
  writeExpectations(runDir, { version: 1, memory: [{ file: memFile, indexFile }], upstream: [] });
  assert.doesNotThrow(() => {
    const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'memory-updates');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /index file missing/);
  });
});

test('carrier-commit resolves no issue numbers (not throws) when work/ contains an unreadable entry', () => {
  const runDir = makeTmpDir('verify-toctou-workdir-');
  const workDir = path.join(runDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  // A directory named like a spec file -- readFileSync throws EISDIR, the
  // same failure class a mid-read prune/archive race would produce.
  fs.mkdirSync(path.join(workDir, '900-spec.md'));
  writeExpectations(runDir, { version: 1, memory: [], upstream: [] }); // no `issues` fallback either
  assert.doesNotThrow(() => {
    const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'carrier-commit');
    assert.strictEqual(row.result, 'skip', row.detail);
  });
});

test('runVerify contains a check function that throws as a fail row, never an uncaught exception', () => {
  const unregister = registerCheck('__test-throwing-check__', () => { throw new Error('boom'); });
  try {
    const runDir = makeTmpDir('verify-throwing-check-');
    const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === '__test-throwing-check__');
    assert.strictEqual(row.result, 'fail');
    assert.match(row.detail, /check threw: boom/);
    assert.strictEqual(result.exitCode, 3);
  } finally {
    unregister();
  }
});

test('expectations checks render unknown-unsupported-version for a bad version field', () => {
  const runDir = makeTmpDir('verify-badversion-');
  writeExpectations(runDir, { version: 99, memory: [], upstream: [] });
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'memory-updates');
  assert.strictEqual(row.result, 'unknown');
  assert.match(row.detail, /version 99 unsupported/);
});

test('upstream-feedback check passes via gh issue view when recorded url resolves', () => {
  const runDir = makeTmpDir('verify-upstream-pass-');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [{ url: 'https://github.com/org/repo/issues/42' }] });
  const fakeGh = (args) => (args[0] === '--version' ? 'gh version 2.0.0' : JSON.stringify({ number: 42 }));
  const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: fakeGh } });
  const row = result.rows.find((r) => r.check === 'upstream-feedback');
  assert.strictEqual(row.result, 'pass');
});

test('#4794: upstream-feedback makes no gh call under a GH_HOST naming another host, and keeps today\'s argv otherwise', () => {
  // runVerify runs every check and another one also probes `gh --version`, so this check's own probe is
  // isolated by differencing against a baseline run (same env, upstream empty: the check skips before any
  // gh call); its issue view is the only call carrying issue number 42.
  const run = (env, upstream = [{ url: 'https://github.com/org/repo/issues/42' }]) => {
    const runDir = makeTmpDir('verify-upstream-gh-host-');
    writeExpectations(runDir, { version: 1, memory: [], upstream });
    const calls = [];
    const fakeGh = (args) => { calls.push(args); return args[0] === '--version' ? 'gh version 2.0.0' : JSON.stringify({ number: 42 }); };
    const result = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: fakeGh, gateDeps: { env } } });
    return { calls, row: result.rows.find((r) => r.check === 'upstream-feedback') };
  };
  for (const GH_HOST of ['mine.example', ' ACME.ghe.com ']) {
    const { calls, row } = run({ GH_HOST });
    const baseline = run({ GH_HOST }, []).calls;
    assert.deepStrictEqual(calls.filter((a) => a.includes('42')), [], `no issue view under GH_HOST=${JSON.stringify(GH_HOST)}`);
    assert.deepStrictEqual(calls, baseline, 'no gh call at all from this check: the probe included, the run matches its upstream-empty baseline');
    assert.strictEqual(row.result, 'unknown');
    assert.match(row.detail, /check not run/);
    assert.doesNotMatch(row.detail, /export GH_HOST/);
  }
  for (const env of [{}, { GH_HOST: '' }, { GH_HOST: '  ' }, { GH_HOST: 'GitHub.com.' }]) {
    const { calls, row } = run(env);
    assert.deepStrictEqual(calls.filter((a) => a.includes('42')), [['issue', 'view', '42', '--repo', 'org/repo', '--json', 'number']], `today's argv for env ${JSON.stringify(env)}`);
    assert.strictEqual(row.result, 'pass');
  }
});

test('worktree-removed check skips when deferred set includes worktree', () => {
  const runDir = makeTmpDir('verify-deferred-worktree-');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], deferred: ['worktree'] });
  const fakeGit = () => { throw new Error('should not be called'); };
  const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
  const row = result.rows.find((r) => r.check === 'worktree-removed');
  assert.strictEqual(row.result, 'skip');
  assert.match(row.detail, /deferred to parent console/);
});

test('design-caches check skips when deferred set includes design-caches', () => {
  const runDir = makeTmpDir('verify-deferred-designcaches-');
  const cwd = makeCleanRepoRoot();
  const cacheDir = path.join(cwd, 'docs', 'plans');
  fs.mkdirSync(cacheDir, { recursive: true });
  const slug = path.basename(runDir);
  const strayCache = path.join(cacheDir, `${slug}-audit.json`);
  fs.writeFileSync(strayCache, '{}');
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], deferred: ['design-caches'] });
  try {
    const result = runVerify({ runDir, base: 'main', cwd, deps: { git: () => '', gh: () => '' } });
    const row = result.rows.find((r) => r.check === 'design-caches');
    assert.strictEqual(row.result, 'skip');
    assert.match(row.detail, /deferred to parent console/);
  } finally {
    fs.rmSync(strayCache, { force: true });
  }
});

test('runVerify short-circuits to an all-unknown row set when runDir is null, never invoking check fns', () => {
  // Throwaway check scoped to this one test — name chosen so it can't collide
  // with a real check name Tasks 2-6 register ('plans-ledger', etc). Its fn
  // throws if called, proving the null-runDir guard short-circuits before
  // reaching any registered check function.
  const unregister = registerCheck('__test-null-guard-probe__', () => {
    throw new Error('check fn must not be called when runDir is null');
  });
  try {
    const result = runVerify({ runDir: null, base: 'main', deps: {} });
    // A run that could not be located at all is not a clean pass -- exit 3,
    // same as any other failing check (record #900 fix round, I3).
    assert.strictEqual(result.exitCode, 3);
    const probeRow = result.rows.find((r) => r.check === '__test-null-guard-probe__');
    assert.deepStrictEqual(probeRow, {
      check: '__test-null-guard-probe__',
      result: 'unknown',
      detail: 'run dir not found at original or archive path',
    });
  } finally {
    unregister();
  }
});

// #790/[IL-127]: wrap-up-engine.js's run() rejects any --run-dir that doesn't
// resolve under the main checkout (bin/lib/hooks/worktree-detect.js's
// isAnchoredUnderRoot) for EVERY verb, including this new `verify` one — a
// bare os.tmpdir() path like /tmp/anything never anchors, so this test uses a
// real git-fixture repo (same builder as tests/wrap-up-engine-run-dir-anchoring.test.js)
// as both cwd and the --run-dir's ancestor, matching engine-cli.test.js's
// makeRunDir() convention, so the CLI actually reaches runVerifyVerb rather
// than failing the anchoring gate first.
//
// It only asserts the CLI's plumbing (table header renders); it does not
// assert exitCode 0, because real checks run here against a synthetic,
// non-pipeline run dir — e.g. 'run-dir-archived' legitimately fails (the
// fixture dir isn't under .claude-tweaks/pipelines/), which is exitCode 3 by
// design, not a bug. realExecFileSync throws on a non-zero exit, so the
// invocation is wrapped to recover stdout from the thrown error either way.
test('wrap-up-engine.js verify prints a check table for a real, anchored run dir', () => {
  const cliPath = path.join(__dirname, '../../../plugin/bin/wrap-up-engine.js');
  const repo = trackTmp(gitRepo());
  const runDir = fs.mkdtempSync(path.join(repo, 'verify-rundir-'));
  let out;
  try {
    out = realExecFileSync('node', [cliPath, 'verify', '--run-dir', runDir, '--base', 'main'], {
      encoding: 'utf8', cwd: repo,
    });
  } catch (err) {
    out = err.stdout;
  }
  assert.match(out, /\| Check \| Result \| Detail \|/);
});

// #1230: defaultGit spawned execFileSync with no `timeout` option, unlike
// the adjacent defaultGh -- a hung/slow `git` invocation could block the
// wrap-up verify step indefinitely. Reload the module with a spied
// child_process.execFileSync (a fresh require.cache entry so the spy is
// captured by the module's own top-level destructure) to inspect the real
// options object each function passes, rather than asserting on source text.
test('#1230: defaultGit and defaultGh both carry a timeout; git\'s is its own 5000 bound', () => {
  const cp = require('node:child_process');
  const originalExecFileSync = cp.execFileSync;
  const calls = [];
  cp.execFileSync = (...args) => {
    calls.push(args);
    return '';
  };
  const modPath = require.resolve('../../../plugin/bin/lib/wrap-up/engine-verify');
  const primitivesPath = require.resolve('../../../plugin/bin/lib/shared-primitives');
  const ENV_KEY = 'CLAUDE_TWEAKS_GH_TIMEOUT_MS';
  const hadEnv = Object.prototype.hasOwnProperty.call(process.env, ENV_KEY);
  const origEnv = process.env[ENV_KEY];
  delete require.cache[modPath];
  delete require.cache[primitivesPath];
  let fresh;
  try {
    process.env[ENV_KEY] = '12000';
    // eslint-disable-next-line global-require
    fresh = require('../../../plugin/bin/lib/wrap-up/engine-verify');
    fresh.defaultGit(['status'], '/tmp/does-not-matter');
    fresh.defaultGh(['--version'], '/tmp/does-not-matter');
  } finally {
    cp.execFileSync = originalExecFileSync;
    if (hadEnv) process.env[ENV_KEY] = origEnv; else delete process.env[ENV_KEY];
    delete require.cache[modPath];
    delete require.cache[primitivesPath];
  }
  assert.strictEqual(calls.length, 2);
  const [gitCall, ghCall] = calls;
  assert.strictEqual(gitCall[0], 'git');
  assert.strictEqual(ghCall[0], 'gh');
  assert.notStrictEqual(gitCall[2].timeout, undefined, 'defaultGit must set a timeout option');
  assert.notStrictEqual(ghCall[2].timeout, undefined, 'defaultGh must set a timeout option');
  assert.strictEqual(gitCall[2].timeout, 5000, 'git keeps its own local bound regardless of GH_TIMEOUT_MS');
  assert.strictEqual(ghCall[2].timeout, 12000, 'gh follows CLAUDE_TWEAKS_GH_TIMEOUT_MS');
});

test('#4856: defaultGh passes timeout 12000 under CLAUDE_TWEAKS_GH_TIMEOUT_MS=12000', () => {
  const modulePaths = [require.resolve('../../../plugin/bin/lib/wrap-up/engine-verify')];
  const seen = captureGhTimeout({
    envValue: '12000',
    modulePaths,
    exercise: (setEnv) => {
      setEnv();
      // eslint-disable-next-line global-require
      require('../../../plugin/bin/lib/wrap-up/engine-verify').defaultGh(['--version'], process.cwd());
    },
  });
  assert.strictEqual(seen, 12000);
});

// ---- #1477: the eleven remaining process.cwd() sites now thread the injected
// `cwd`, not the live process.cwd() -- each test below passes a distinct
// `repoRoot` and `cwd` fixture dir and asserts the captured deps.git/deps.gh
// call carries `cwd`, mirroring plans-ledger/design-caches' own
// `statusCall.cwd, repoRoot` assertion pattern (record #1222).

test('worktree-removed check runs git worktree list against the injected cwd, not repoRoot', () => {
  const runDir = makeTmpDir('verify-cwd-worktree-removed-');
  const repoRoot = makeCleanRepoRoot();
  const cwd = makeCleanRepoRoot();
  const calls = [];
  const fakeGit = (args, callCwd) => { calls.push({ args, cwd: callCwd }); return ''; };
  try {
    runVerify({ runDir, base: 'main', repoRoot, cwd, deps: { git: fakeGit, gh: () => '' } });
    const call = calls.find((c) => c.args[0] === 'worktree');
    assert.ok(call, 'expected a git worktree list call');
    assert.strictEqual(call.cwd, cwd);
    assert.notStrictEqual(call.cwd, repoRoot);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('carrier-commit check runs git log against the injected cwd, not repoRoot', () => {
  const runDir = makeTmpDir('verify-cwd-carrier-log-');
  const repoRoot = makeCleanRepoRoot();
  const cwd = makeCleanRepoRoot();
  writeSpecFile(runDir, '900', 900);
  const calls = [];
  const fakeGit = (args, callCwd) => { calls.push({ args, cwd: callCwd }); return ''; };
  try {
    runVerify({ runDir, base: 'main', repoRoot, cwd, deps: { git: fakeGit, gh: () => '' } });
    const call = calls.find((c) => c.args[0] === 'log' && c.args.includes('--format=%B'));
    assert.ok(call, 'expected a git log call for the resolved issue');
    assert.strictEqual(call.cwd, cwd);
    assert.notStrictEqual(call.cwd, repoRoot);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('carrier-commit check runs gh pr view (PR-body fallback) against the injected cwd, not repoRoot', () => {
  const runDir = makeTmpDir('verify-cwd-carrier-prbody-');
  const repoRoot = makeCleanRepoRoot();
  const cwd = makeCleanRepoRoot();
  writeSpecFile(runDir, '900', 900);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ pr: { number: 1199 } }));
  const calls = [];
  const fakeGh = (args, callCwd) => {
    calls.push({ args, cwd: callCwd });
    return JSON.stringify({ body: 'Fixes #900' });
  };
  try {
    runVerify({ runDir, base: 'main', repoRoot, cwd, deps: { git: () => '', gh: fakeGh } });
    const call = calls.find((c) => c.args[0] === 'pr' && c.args[1] === 'view');
    assert.ok(call, 'expected a gh pr view call');
    assert.strictEqual(call.cwd, cwd);
    assert.notStrictEqual(call.cwd, repoRoot);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('reference-repairs check runs git log and git diff-tree against the injected cwd, not repoRoot', () => {
  const runDir = makeTmpDir('verify-cwd-refrepairs-');
  const repoRoot = makeCleanRepoRoot();
  const cwd = makeCleanRepoRoot();
  fs.writeFileSync(path.join(runDir, 'engine-state.json'), JSON.stringify({
    version: 1,
    results: { references: { findings: [{ action: 'applied', kind: 'broken-link', summary: 'fix', targetPath: 'docs/a.md' }] } },
  }));
  const calls = [];
  const fakeGit = (args, callCwd) => {
    calls.push({ args, cwd: callCwd });
    if (args[0] === 'log' && args.includes('--grep=Initiative-Fix:')) return 'def5678 Initiative-Fix: repair refs\n';
    if (args[0] === 'diff-tree' && args.includes('--name-only')) return 'docs/a.md\0';
    return '';
  };
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd, deps: { git: fakeGit, gh: () => '' } });
    // The fake returns only the applied file, NUL-terminated: a pass proves the NUL parse (splitNul), not a '\n' split.
    const row = result.rows.find((r) => r.check === 'reference-repairs');
    assert.strictEqual(row.result, 'pass');
    const logCall = calls.find((c) => c.args[0] === 'log' && c.args.includes('--grep=Initiative-Fix:'));
    const diffCall = calls.find((c) => c.args[0] === 'diff-tree');
    assert.ok(logCall, 'expected a git log call');
    assert.ok(diffCall, 'expected a git diff-tree call');
    // -z so a non-ASCII path is read raw (not C-quoted); the sha is the fake log's one line.
    assert.deepStrictEqual(diffCall.args, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--end-of-options', 'def5678 Initiative-Fix: repair refs']);
    assert.strictEqual(logCall.cwd, cwd);
    assert.strictEqual(diffCall.cwd, cwd);
    assert.notStrictEqual(logCall.cwd, repoRoot);
    assert.notStrictEqual(diffCall.cwd, repoRoot);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('acceptance-labeling check runs its gh probe, issue view, and comments calls (via ghAvailable and resolveParent) against the injected cwd, not repoRoot', () => {
  const runDir = makeTmpDir('verify-cwd-acceptance-');
  const repoRoot = makeCleanRepoRoot();
  const cwd = makeCleanRepoRoot();
  writePolicy(repoRoot, 'work-links: native\n');
  writeSpecFile(runDir, '900', 900);
  const calls = [];
  const gitCalls = [];
  const fakeGit = (args, callCwd) => {
    gitCalls.push({ args, cwd: callCwd });
    return args[0] === 'remote' ? 'https://github.com/org/repo.git' : '';
  };
  const fakeGh = (args, callCwd) => {
    calls.push({ args, cwd: callCwd });
    if (args[0] === '--version') return 'gh version 2.0.0';
    if (isGraphqlCall(args)) return parentGraphqlResponse(parentQueryNumber(args), null);
    if (args.includes('labels,comments')) {
      return JSON.stringify({ labels: [{ name: 'demo:pending' }], comments: [{ body: '## Verification Brief\n### Confirmed', authorAssociation: 'MEMBER' }] });
    }
    return '{}';
  };
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd, deps: { git: fakeGit, gh: fakeGh } });
    const row = result.rows.find((r) => r.check === 'acceptance-labeling');
    assert.strictEqual(row.result, 'pass', row.detail);
    assert.ok(calls.length > 0, 'expected at least one gh call');
    for (const call of calls) {
      assert.strictEqual(call.cwd, cwd, `gh ${call.args.join(' ')} must run against the injected cwd`);
      assert.notStrictEqual(call.cwd, repoRoot);
    }
    const remoteCall = gitCalls.find((c) => c.args[0] === 'remote');
    assert.ok(remoteCall, 'expected resolveParent to resolve owner/repo via a git remote call');
    assert.strictEqual(remoteCall.cwd, cwd, 'git remote get-url must run against the injected cwd');
    assert.notStrictEqual(remoteCall.cwd, repoRoot);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('upstream-feedback check runs its gh probe and issue view (via ghAvailable) against the injected cwd, not repoRoot', () => {
  const runDir = makeTmpDir('verify-cwd-upstream-');
  const repoRoot = makeCleanRepoRoot();
  const cwd = makeCleanRepoRoot();
  writeExpectations(runDir, { version: 1, memory: [], upstream: [{ url: 'https://github.com/org/repo/issues/42' }] });
  const calls = [];
  const fakeGh = (args, callCwd) => {
    calls.push({ args, cwd: callCwd });
    return args[0] === '--version' ? 'gh version 2.0.0' : JSON.stringify({ number: 42 });
  };
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd, deps: { git: () => '', gh: fakeGh } });
    const row = result.rows.find((r) => r.check === 'upstream-feedback');
    assert.strictEqual(row.result, 'pass');
    assert.ok(calls.length >= 2, 'expected the gh probe and the issue view call');
    for (const call of calls) {
      assert.strictEqual(call.cwd, cwd, `gh ${call.args.join(' ')} must run against the injected cwd`);
      assert.notStrictEqual(call.cwd, repoRoot);
    }
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('#3388: probe checks registered by earlier tests do not leak -- a clean fixture at the end of the file exits 0', () => {
  const registeredNames = () => runVerify({ runDir: null, base: 'main', deps: {} }).rows.map((r) => r.check);
  const names = registeredNames();
  for (const probe of ['__test-exitcode-probe__', '__test-throwing-check__', '__test-null-guard-probe__']) {
    assert.ok(!names.includes(probe), `${probe} leaked into later runVerify calls`);
  }
  // unregister is identity-scoped and idempotent
  const before = registeredNames();
  const unregA = registerCheck('__test-dup__', () => ({ result: 'pass', detail: 'a' }));
  const unregB = registerCheck('__test-dup__', () => ({ result: 'pass', detail: 'b' }));
  try {
    unregA();
    unregA();
    const mid = registeredNames();
    assert.deepStrictEqual(mid, [...before, '__test-dup__']);
  } finally {
    unregA();
    unregB();
  }
  assert.deepStrictEqual(registeredNames(), before);

  const runId = 'test-3388-clean-tail';
  const repoRoot = makeCleanRepoRoot();
  const runDir = path.join(repoRoot, '.claude-tweaks', 'pipelines', runId);
  fs.mkdirSync(runDir, { recursive: true });
  writeExpectations(runDir, { version: 1, memory: [], upstream: [], deferred: ['run-dir-archival'] });
  try {
    const result = runVerify({ runDir, base: 'main', repoRoot, cwd: repoRoot, deps: { git: () => '', gh: () => 'gh version 2.0.0' } });
    assert.deepStrictEqual(result.rows.filter((r) => r.result === 'fail'), []);
    assert.strictEqual(result.exitCode, 0);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

// ---- carrier-commit shares the closing-keyword alternation (#3595 D3) ----

test('#3595 AC3.1: carrier-commit matches Fixes/Closes and rejects Refs through the shared CLOSING_KEYWORD_ALTERNATION', () => {
  const runDir = makeTmpDir('verify-carrier-shared-alt-');
  writeSpecFile(runDir, '900', 900);
  const verifyWithLog = (log) => {
    const fakeGit = (args) => (args[0] === 'log' ? log : '');
    const result = runVerify({ runDir, base: 'main', deps: { git: fakeGit, gh: () => '' } });
    return result.rows.find((r) => r.check === 'carrier-commit');
  };
  assert.strictEqual(verifyWithLog('x\n\nFixes #900\n').result, 'pass');
  assert.strictEqual(verifyWithLog('x\n\nCloses #900\n').result, 'pass');
  assert.strictEqual(verifyWithLog('x\n\nRefs #900\n').result, 'fail');
  const source = readText(path.join(__dirname, '../../../plugin/bin/lib/wrap-up/engine-verify.js'));
  assert.match(source, /\{[^}]*\bCLOSING_KEYWORD_ALTERNATION\b[^}]*\}\s*=\s*require\('\.\.\/issue-branch-tracking'\)/);
  assert.doesNotMatch(source, /CLOSING_KEYWORDS_PATTERN/);
});

// #5379: an injected process context reaches the git and gh children (the in-process CLI entry hands
// the engine its own `env`); absent, both inherit the real one. Two repos, A and B, tell them apart:
// only B holds `GIT_DIR`'s HEAD, so a child that reads B's HEAD got the injected env.
function commitRepo(prefix, file) {
  const repo = committedRepo({ prefix, file });
  trackTmp(repo.dir);
  return repo;
}

test('defaultGit: the git child gets ctx.env (#5379)', () => {
  const { defaultGit } = require('../../../plugin/bin/lib/wrap-up/engine-verify');
  const a = commitRepo('env-a-', 'a.txt');
  const b = commitRepo('env-b-', 'b.txt');
  assert.notStrictEqual(a.head, b.head);
  const env = { ...cleanGitEnv(), GIT_DIR: path.join(b.dir, '.git') };
  assert.strictEqual(defaultGit(['rev-parse', 'HEAD'], a.dir, { env }).trim(), b.head);
  assert.strictEqual(defaultGit(['rev-parse', 'HEAD'], a.dir).trim(), a.head, 'no ctx: the inherited environment, as before');
});

test('defaultGh: the gh child gets ctx.env (#5379)', { skip: process.platform === 'win32' && 'sh stub' }, () => {
  const { defaultGh } = require('../../../plugin/bin/lib/wrap-up/engine-verify');
  const a = commitRepo('env-gh-a-', 'a.txt');
  const stubDir = makeTmpDir('env-gh-stub-');
  fs.writeFileSync(path.join(stubDir, 'gh'), '#!/bin/sh\necho stubbed\n', { mode: 0o755 });
  // GH_HOST set makes ghOptions hand the options back untouched.
  const env = { ...cleanGitEnv(), PATH: stubDir + path.delimiter + process.env.PATH, GH_HOST: 'github.com' };
  assert.match(defaultGh(['--version'], a.dir, { env }), /stubbed/);
});

// With GH_HOST unset, ghOptions resolves the host from the origin remote: it must read it under the
// injected env (B's origin through GIT_DIR, while cwd is A, which has none) and look hosts.yml up in the
// injected env's gh config dir. A `gh` stub that prints $GH_HOST shows what the child was handed.
function hostEcho({ originUrl, hostsYml }) {
  const a = commitRepo('env-host-a-', 'a.txt');
  const b = commitRepo('env-host-b-', 'b.txt');
  b.git('remote', 'add', 'origin', originUrl);
  const stubDir = makeTmpDir('env-host-stub-');
  fs.writeFileSync(path.join(stubDir, 'gh'), '#!/bin/sh\necho "$GH_HOST"\n', { mode: 0o755 });
  const ghConfig = makeTmpDir('env-host-cfg-');
  if (hostsYml) fs.writeFileSync(path.join(ghConfig, 'hosts.yml'), hostsYml);
  const env = { ...cleanGitEnv(), GIT_DIR: path.join(b.dir, '.git'), GH_CONFIG_DIR: ghConfig, PATH: stubDir + path.delimiter + process.env.PATH };
  delete env.GH_HOST;
  delete env.GH_REPO;
  _resetGhHostCache();
  try {
    return require('../../../plugin/bin/lib/wrap-up/engine-verify').defaultGh(['--version'], a.dir, { env, stderr: () => {} }).trim();
  } finally {
    _resetGhHostCache();
  }
}

test('defaultGh: GH_HOST resolves from the origin read under ctx.env (#5379)', { skip: process.platform === 'win32' && 'sh stub' }, () => {
  assert.strictEqual(hostEcho({ originUrl: 'https://acme.ghe.com/o/r.git' }), 'acme.ghe.com');
});

test('defaultGh: the host lookup reads hosts.yml under the injected gh config dir (#5379)', { skip: process.platform === 'win32' && 'sh stub' }, () => {
  assert.strictEqual(hostEcho({ originUrl: 'https://git.corp.example/o/r.git', hostsYml: 'git.corp.example:\n' }), 'git.corp.example');
  assert.strictEqual(hostEcho({ originUrl: 'https://git.corp.example/o/r.git' }), '', 'a host no hosts.yml lists stays unset');
});
