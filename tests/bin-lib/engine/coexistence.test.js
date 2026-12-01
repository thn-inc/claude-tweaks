'use strict';
// v6 coexistence (#6391, storyboard 17): what an engine lane leaves behind (a long-TTL claim, the
// bot:in-progress label, an item/{issue}-{run} branch, an engine PR, accept:pending) meets v6's tools,
// and v6 changes nothing. One test per storyboard row (AC1); each asserts no label, claim, PR, branch or
// issue state changed (AC2), names the observed v6 behaviour in its failure message (AC3), changes no
// plugin/ file (AC4), and fakes every forge call (AC5).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const { claimPayload, releasePayload, isStale, classifyClaimBlob } = require(path.join(LIB, 'issues', 'claims'));
const { PASSES } = require(path.join(LIB, 'dispatch', 'queue-pull'));
const { releaseMerged } = require(path.join(LIB, 'reconcile', 'release-merged'));
const { createPrStateResolver } = require(path.join(LIB, 'reconcile', 'pr-state-cache'));
const { scratchDir, removeScratchDir } = require(path.join(ROOT, 'tests', 'helpers', 'tmp-dir'));
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));
const ACCEPTANCE_SCAN = path.join(ROOT, 'plugin', 'skills', '_shared', 'github-pr-scan-acceptance.md');
const { STUB_SKIP, installStub } = require(path.join(ROOT, 'tests', 'helpers', 'path-stub'));
const { pull4, cannedLanding } = require(path.join(ROOT, 'tests', 'bin-lib', 'dispatch', 'queue-pull-helpers'));
const {
  S1, ghRecord, withBody, QUEUE_ARGV, OPEN_NUMBERS_ARGV, IN_FLIGHT_ARGV,
} = require(path.join(ROOT, 'tests', 'bin-lib', 'dispatch', 'queue-pull-fixtures'));
const { pruneRemoteFixture, git } = require(path.join(ROOT, 'tests', 'bin-lib', 'reconcile', 'prune-remote-fixtures'));
const { pruneRemote } = require(path.join(LIB, 'reconcile', 'prune-remote'));
const { archiveBranches, inScope } = require(path.join(LIB, 'reconcile', 'archive-branches'));
const { probeBranches } = require(path.join(LIB, 'residue', 'probes', 'branches'));
const { hasRunMarker, composePrEarlyBody } = require(path.join(LIB, 'flow', 'pr-body'));
const { runIdFromPrBody } = require(path.join(LIB, 'dispatch', 'resume-eligibility'));
const { run: runStaleClaimPr } = require(path.join(ROOT, 'plugin', 'bin', 'stale-claim-pr'));
const { run: runListClaims } = require(path.join(ROOT, 'plugin', 'bin', 'list-claims'));
const { run: runReadClaims } = require(path.join(ROOT, 'plugin', 'bin', 'read-claims'));
const { listClaimEntries } = require(path.join(LIB, 'issues', 'claim-store'));
const { parseRepo, repoSlug } = require(path.join(LIB, 'repo-resolve'));

// The storyboard's six rows, by number.
const ROW = {
  1: 'an open issue under the engine claim',
  2: 'the engine-claimed open issue, seen by tidy',
  3: 'a closed issue',
  4: 'a merged item waiting at Accept',
  5: 'an engine pull request with no run marker',
  6: 'a kept item/7-1 branch',
};
// The engine's runId is deliberately not v6's RUN_ID_SHAPE: a v6 reader must cope with a foreign one.
const ENGINE = { login: 'engine-fixture[bot]', runId: 'engine-item-7-1', sessionId: 'engine-session-fixture', machine: '11111111-2222-4333-8444-555555555555', issue: 7, branch: 'item/7-1' };
const CLAIMED_AT = Date.parse('2026-12-01T00:00:00.000Z');
const NOW = CLAIMED_AT + 100 * 3600 * 1000; // past the 72-hour default, under the engine's one-year TTL

function engineClaim(issueNumber) {
  const { fileContent, claimPath } = claimPayload({
    issueNumber, runId: ENGINE.runId, sessionId: ENGINE.sessionId, ttlHours: 8760, machine: ENGINE.machine, now: CLAIMED_AT,
  });
  assert.strictEqual(JSON.parse(fileContent).machine, ENGINE.machine, 'every row below reads a claim with the engine\'s additive key');
  return { fileContent, claimPath };
}

// The same claim with ttlHours removed, so it falls back to the 72-hour default.
function claimWithoutTtl(claim) {
  const defaulted = JSON.parse(claim.fileContent);
  delete defaulted.ttlHours;
  return defaulted;
}

// The entries of a releaseMerged result list that name the engine's issue.
const for7 = (list) => list.filter((e) => e.issueNumber === ENGINE.issue);

// The mutating calls among gh argv arrays (and a `git push`).
const WRITE_FIELD_FLAGS = new Set(['-f', '-F', '--field', '--raw-field', '--input']);
function apiMethod(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-X' || argv[i] === '--method') return String(argv[i + 1] || '').toUpperCase();
    const m = /^(?:--method=|-X)(.+)$/.exec(argv[i]);
    if (m) return m[1].toUpperCase();
  }
  return null;
}
function isWrite(argv) {
  const [a, b] = argv;
  if (a === 'git') return b === 'push';
  if (a === 'issue') return ['edit', 'comment', 'close', 'reopen'].includes(b);
  if (a === 'pr') return ['create', 'edit', 'merge', 'close', 'comment', 'ready'].includes(b);
  if (a === 'label') return true;
  if (a === 'api') {
    const method = apiMethod(argv);
    if (method) return method !== 'GET';
    return argv.some((x) => WRITE_FIELD_FLAGS.has(x));
  }
  return false;
}
const writesIn = (calls) => calls.filter((argv) => Array.isArray(argv) && isWrite(argv));

// Runs fn with a PATH `gh` that logs its argv (one JSON line per call), prints `{}` and exits 0.
async function withGhSpy(fn) {
  const dir = scratchDir('ct-coexist-ghspy-');
  const log = path.join(dir, 'calls.jsonl');
  const logger = path.join(dir, 'log-argv.js');
  fs.writeFileSync(logger, `require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\nprocess.stdout.write('{}\\n');\n`);
  const restore = installStub('gh', `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(logger)} "$@"\n`);
  try {
    const result = await fn();
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    return { result, calls };
  } finally {
    restore();
    removeScratchDir(dir);
  }
}

// Applies one write to a fake forge state, so a before/after snapshot is evidence of its own: a label
// DELETE (`…/issues/{n}/labels/{name}`) removes the label from state.issues[n], and every write is
// appended to state.applied.
function applyWrite(state, argv) {
  (state.applied = state.applied || []).push(argv);
  for (const a of argv) {
    const m = /\/issues\/(\d+)\/labels\/([^/?]+)$/.exec(String(a));
    const issue = m && state.issues && state.issues[m[1]];
    if (issue) issue.labels = issue.labels.filter((l) => l !== decodeURIComponent(m[2]));
  }
}

// The reconcile ghApi fake over a forge `{ claims: { 'issue-N.json': { content, sha } }, issues: { N: { state, labels } } }`:
// answers the claims tree, claim contents and issue state; a label DELETE is recorded and applied to
// the forge; anything else is recorded in `unexpected` (an async caller may swallow the throw) and throws.
function forgeApi(forge) {
  const labelDeletes = [];
  const unexpected = [];
  const ok = (stdout) => ({ stdout, failure: null, status: null });
  const ghApi = (args) => {
    if (args.some((a) => String(a).includes('/labels/'))) {
      labelDeletes.push(args);
      applyWrite(forge, args);
      return ok('');
    }
    if (args[0].includes('/git/trees/claims-registry')) {
      return ok(JSON.stringify({ truncated: false, entries: Object.entries(forge.claims).map(([name, b]) => ({ name, sha: b.sha })) }));
    }
    const method = apiMethod(['api', ...args]);
    if (method && method !== 'GET') {
      unexpected.push(args);
      throw new Error(`unexpected ghApi ${args.join(' ')}`);
    }
    const contents = /\/contents\/claims\/(issue-\d+\.json)/.exec(args[0]);
    if (contents && forge.claims[contents[1]]) {
      const b = forge.claims[contents[1]];
      return ok(JSON.stringify({ content: b.content, sha: b.sha }));
    }
    const issue = /\/issues\/(\d+)$/.exec(args[0]);
    if (issue && forge.issues[issue[1]]) return ok(`${forge.issues[issue[1]].state}\n`);
    unexpected.push(args);
    throw new Error(`unexpected ghApi ${args.join(' ')}`);
  };
  return { ghApi, labelDeletes, unexpected };
}

const refsOf = (repoDir) => git(repoDir, 'for-each-ref', '--format=%(refname) %(objectname)');

// Throws the row's report line when the tool wrote anything or the snapshot moved.
function assertNoChange(row, { tool, writes, before, after, behaviour }) {
  if (writes.length === 0 && before === after) return;
  throw new assert.AssertionError({
    message: `row ${row} (${ROW[row]}): v6 ${tool} — ${behaviour}; writes: ${JSON.stringify(writes)}`,
    actual: { writes, after }, expected: { writes: [], after: before }, operator: 'assertNoChange',
  });
}

// S1({ full: true }) plus issue 7: open, ready, auto:build, size:low and bot:in-progress, so it is
// in the queue payload, the open-numbers pull and the in-flight pull.
function row1Scenario() {
  const scenario = S1({ full: true });
  const issue7 = ghRecord(ENGINE.issue, { body: withBody(ENGINE.issue), labels: ['ready', 'auto:build', 'size:low', 'bot:in-progress'] });
  const same = (e, argv) => e.argv && e.argv.join('\u0000') === argv.join('\u0000');
  const prepend = (stdout, item) => JSON.stringify([item, ...JSON.parse(stdout)]) + '\n';
  scenario.gh = scenario.gh.map((e) => {
    if (same(e, QUEUE_ARGV)) return { ...e, stdout: prepend(e.stdout, issue7) };
    if (same(e, OPEN_NUMBERS_ARGV)) return { ...e, stdout: prepend(e.stdout, { number: ENGINE.issue }) };
    if (same(e, IN_FLIGHT_ARGV)) {
      const { number, title, body, labels } = issue7;
      return { ...e, stdout: prepend(e.stdout, { number, title, body, labels }) };
    }
    return e;
  });
  return scenario;
}

test('AC1.1 AC2.1 AC3.1 row 1: an open issue under the engine claim — queue pull leaves it, reconcile leaves it, the claim is live past 72h', { skip: STUB_SKIP }, async (t) => {
  const claim = engineClaim(ENGINE.issue);
  const classified = classifyClaimBlob(claim.fileContent, NOW);
  assert.strictEqual(isStale(JSON.parse(claim.fileContent), NOW), false,
    `row 1 (${ROW[1]}): v6 isStale — returned true for the engine claim (ttlHours 8760) at NOW, past the 72-hour default`);
  assert.strictEqual(classified.state, 'live',
    `row 1 (${ROW[1]}): v6 classifyClaimBlob — returned ${JSON.stringify(classified)} for the engine claim at NOW, not state live`);
  // Control: the same claim on the 72-hour default is stale at NOW, so NOW lies past it.
  assert.strictEqual(isStale(claimWithoutTtl(claim), NOW), true,
    `row 1 (${ROW[1]}): v6 isStale control — returned false for the claim without ttlHours at NOW, so NOW is not past the 72-hour default`);

  // Queue pull, every pass (the neighbour-in-flight pass included).
  const scenario = row1Scenario();
  const pullBefore = JSON.stringify(scenario);
  const r = pull4(scenario, {
    passes: PASSES,
    claims: { [ENGINE.issue]: claim.fileContent },
    spawn: { 'dispatch-unlanded-blockers.js': cannedLanding([]) },
    // The tool runs at NOW, past the 72-hour default (the neighbour-in-flight pass reads deps.now()).
    deps: { now: () => new Date(NOW) },
  });
  assert.strictEqual(r.cap.order.includes('neighbour-in-flight'), true,
    `row 1 (${ROW[1]}): v6 queue pull — ran passes ${JSON.stringify(r.cap.order)}, without the neighbour-in-flight pass`);
  const grouped = r.json('dispatch-groups.json').flat().map((c) => c.number);
  const naming = r.json('dispatch-exclusions.json').filter((e) => (e.records || []).includes(ENGINE.issue));
  const pullBehaviour = `#7 ${grouped.includes(ENGINE.issue) ? 'was grouped' : 'was not grouped'}; exclusion reasons naming #7: ${JSON.stringify(naming.map((e) => e.reason))}`;
  const pullWrites = writesIn(r.ghCalls);
  for (const w of pullWrites) applyWrite(scenario, w);
  assertNoChange(1, {
    tool: 'queue pull',
    writes: grouped.includes(ENGINE.issue) ? [...pullWrites, ['<queue pull grouped #7>']] : pullWrites,
    before: pullBefore, after: JSON.stringify(scenario), behaviour: pullBehaviour,
  });

  // Reconcile's releaseMerged over a scratch repo with a github-shaped origin (never fetched).
  const forge = {
    claims: { [`issue-${ENGINE.issue}.json`]: { content: claim.fileContent, sha: 'engine-sha' } },
    issues: { [ENGINE.issue]: { state: 'OPEN', labels: ['ready', 'auto:build', 'size:low', 'bot:in-progress'] } },
  };
  const rel = await runReleaseMerged(t, forge);
  assertNoChange(1, {
    tool: 'reconcile (releaseMerged)', writes: rel.writes, before: rel.before, after: rel.after,
    behaviour: `released ${JSON.stringify(for7(rel.released))}, skipped ${JSON.stringify(for7(rel.skipped))}`,
  });

  // Detector control: a recorded write, and a moved snapshot, each throw the row's report line.
  assert.throws(() => assertNoChange(1, { tool: 'control', writes: [['issue', 'edit', '7', '--remove-label', 'bot:in-progress']], before: 'a', after: 'a', behaviour: 'x' }), { message: /^row 1 \(.+\): v6 control — x; writes: / });
  assert.throws(() => assertNoChange(1, { tool: 'control', writes: [], before: 'a', after: 'b', behaviour: 'x' }), { message: /^row 1 \(.+\): v6 control — x; writes: / });
});

// A scratch repo with a github-shaped origin (never fetched), cleaned up with t, and a pass-shared PR-state
// resolver that finds no PR; releaseMerged runs at NOW under a Date-only mock clock.
async function runReleaseMerged(t, forge) {
  const repo = scratchDir('ct-coexist-release-');
  t.after(() => removeScratchDir(repo));
  git(repo, 'init', '-q');
  git(repo, 'remote', 'add', 'origin', 'git@github.com:acme/w.git');
  const { ghApi, labelDeletes, unexpected } = forgeApi(forge);
  const prStates = createPrStateResolver({
    root: repo,
    deps: {
      fetchBatch: async () => null,
      byNumber: () => null, byBranch: () => null,
      byNumberAsync: async () => null, byBranchAsync: async () => null,
    },
  });
  const forgeBefore = JSON.stringify(forge);
  const refsBefore = refsOf(repo);
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  let spy;
  try {
    // releaseMerged reads Date.now() directly: fix only Date at NOW, so its async pool's timers stay real.
    assert.strictEqual(Date.now(), NOW, `the mock clock did not fix Date.now() at NOW, so releaseMerged would run at ${new Date(Date.now()).toISOString()}`);
    spy = await withGhSpy(() => releaseMerged({ cwd: repo, ghApi, prStates }));
  } finally {
    t.mock.timers.reset();
  }
  const spyWrites = writesIn(spy.calls);
  for (const w of spyWrites) applyWrite(forge, w);
  const { released, skipped } = spy.result;
  return {
    released, skipped, spyWrites, labelDeletes, unexpected,
    writes: [
      ...spyWrites, ...labelDeletes,
      ...unexpected.map((a) => ['<unexpected ghApi>', ...a]),
      ...(released.length ? [['<released>']] : []),
    ],
    before: forgeBefore + refsBefore, after: JSON.stringify(forge) + refsOf(repo),
  };
}

test('AC1.1 AC2.1 AC3.1 row 3: a closed issue — reconcile changes nothing once the engine released its claim, and releases a leftover claim', { skip: STUB_SKIP }, async (t) => {
  await t.test('A: claim already released', async (st) => {
    const tombstone = releasePayload({ issueNumber: ENGINE.issue, runId: ENGINE.runId, reason: 'merged', now: NOW }).tombstoneContent;
    const forge = {
      claims: { [`issue-${ENGINE.issue}.json`]: { content: tombstone, sha: 'tombstone-sha' } },
      issues: { [ENGINE.issue]: { state: 'CLOSED', labels: [] } },
    };
    const r = await runReleaseMerged(st, forge);
    assertNoChange(3, {
      tool: 'reconcile (releaseMerged)',
      writes: r.writes,
      before: r.before, after: r.after,
      behaviour: `released ${JSON.stringify(for7(r.released))}, skipped ${JSON.stringify(for7(r.skipped))}`,
    });

    // Queue pull: it lists only open issues (`--state open`), so a closed #7 never reaches it.
    const scenario = S1({ full: true });
    const pullBefore = JSON.stringify(scenario);
    const pr = pull4(scenario, {
      passes: PASSES,
      spawn: { 'dispatch-unlanded-blockers.js': cannedLanding([]) },
      deps: { now: () => new Date(NOW) },
    });
    const pullWrites = writesIn(pr.ghCalls);
    for (const w of pullWrites) applyWrite(scenario, w);
    assertNoChange(3, {
      tool: 'queue pull', writes: pullWrites, before: pullBefore, after: JSON.stringify(scenario),
      behaviour: `queue argv ${JSON.stringify(pr.ghCalls.find((a) => a[0] === 'issue' && a[1] === 'list' && a.includes('auto:build')))}; ${pullWrites.length} write(s)`,
    });
    const queueList = pr.ghCalls.find((a) => Array.isArray(a) && a[0] === 'issue' && a[1] === 'list' && a.includes('auto:build'));
    const wantedState = 'open';
    const stateOf = (a) => (a && a.includes('--state') ? a[a.indexOf('--state') + 1] : undefined);
    assert.strictEqual(stateOf(queueList), wantedState,
      `row 3 (${ROW[3]}): v6 queue pull — queue list argv ${JSON.stringify(queueList)}; fetches ${JSON.stringify(stateOf(queueList))} issues, so a closed #7 can reach the queue`);
  });

  await t.test('B: a leftover engine claim on a closed issue', async (st) => {
    const claim = engineClaim(ENGINE.issue);
    const forge = {
      claims: { [`issue-${ENGINE.issue}.json`]: { content: claim.fileContent, sha: 'engine-sha' } },
      issues: { [ENGINE.issue]: { state: 'CLOSED', labels: ['ready', 'auto:build', 'size:low', 'bot:in-progress'] } },
    };
    const r = await runReleaseMerged(st, forge);
    const released7 = for7(r.released);
    const claimFile = `claims/issue-${ENGINE.issue}.json`;
    const isClaimPut = (a) => apiMethod(a) === 'PUT' && a.some((x) => String(x).includes(claimFile));
    const isLabelDelete = (a) => apiMethod(a) === 'DELETE' && a.some((x) => /\/labels\/bot(:|%3A)in-progress$/i.test(String(x)));
    const observed = [
      ...r.spyWrites.map((a) => (isClaimPut(a) ? `PUT ${claimFile}` : `other ${JSON.stringify(a)}`)),
      ...r.labelDeletes.map((a) => (isLabelDelete(a) ? 'DELETE label bot:in-progress' : `other ${JSON.stringify(a)}`)),
      ...r.unexpected.map((a) => `unexpected ghApi ${JSON.stringify(a)}`),
    ];
    const behaviour = `released ${JSON.stringify(released7)}, skipped ${JSON.stringify(for7(r.skipped))}, tombstone argv ${JSON.stringify(r.spyWrites)}`;
    const report = `row 3 (${ROW[3]}): v6 reconcile (releaseMerged) — ${behaviour}; writes: ${JSON.stringify(observed)}`;
    assert.deepStrictEqual(observed, [`PUT ${claimFile}`, 'DELETE label bot:in-progress'], report);
    assert.strictEqual(released7.length, 1, report);
    // The released entry carries no reason; it travels in the tombstone PUT's content field.
    const putContent = r.spyWrites[0].find((x) => String(x).startsWith('content='));
    const tombstone = JSON.parse(Buffer.from(String(putContent).slice('content='.length), 'base64').toString('utf8'));
    assert.match(tombstone.reason, /^issue-closed: /, report);
  });
});

// Tidy's claim scan (scan-procedures.md Step 4.7) lists claims with bin/list-claims.js and reads their blobs with
// bin/read-claims.js (item 10 of _shared/github-pr-scan.md). Each runs in-process on fake deps that record every call.

// The fake git answers from forge.claims ({ 'issue-N.json': { content } }); blob shas are `sha:{file}`.
function readClaimsRun(forge) {
  const calls = [];
  const unexpected = [];
  const lsTree = Object.keys(forge.claims).map((f) => `100644 blob sha:${f}\tclaims/${f}\0`).join('');
  const catFile = (input) => Buffer.concat(Buffer.from(input).toString('utf8').split('\n').filter(Boolean).map((sha) => {
    const b = forge.claims[sha.replace(/^sha:/, '')];
    return b ? Buffer.from(`${sha} blob ${Buffer.byteLength(b.content)}\n${b.content}\n`) : Buffer.from(`${sha} missing\n`);
  }));
  const handlers = {
    fetch: () => '', 'rev-parse': () => 'tip-sha\n', 'ls-tree': () => lsTree, 'cat-file': (args, opts) => catFile(opts.input),
    // Only the scan's own scratch-ref cleanup (`update-ref -d refs/claims-scan-read/…`) is allowed.
    'update-ref': (args) => {
      if (args[1] !== '-d' || !String(args[2]).startsWith('refs/claims-scan-read/')) { unexpected.push(['git', ...args]); throw new Error(`unexpected git update-ref ${args.slice(1).join(' ')}`); }
      return '';
    },
  };
  const out = [];
  const err = [];
  const code = runReadClaims([], {
    runner: (args, opts = {}) => {
      calls.push(['git', ...args]);
      if (!handlers[args[0]]) { unexpected.push(['git', ...args]); throw new Error(`unexpected git ${args[0]}`); }
      return handlers[args[0]](args, opts);
    },
    now: () => NOW, stdout: (s) => out.push(s), stderr: (s) => err.push(s),
  });
  const rows = out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { code, rows, calls, unexpected, stderr: err.join('') };
}

const BACKSTOPS = path.join(ROOT, 'plugin', 'skills', 'tidy', 'issue-claims-backstops.md');
const BACKSTOP_MESSAGE = `row 2 (${ROW[2]}): tidy's bot:in-progress backstop no longer spares an issue with an active claim (claimed && !stale)`;
function assertBackstopSpares(text) {
  const step = sectionOf(text, /^### Backstop: missed `bot:in-progress` removal/m, /\n### /);
  assert.ok(/has no active claim \(`claimed &&\s+!stale`\) for its number/.test(step), BACKSTOP_MESSAGE);
}

test('AC1.1 AC2.1 AC3.1 row 2: tidy keeps a live engine claim on an open issue and only lists it', () => {
  const claim = engineClaim(ENGINE.issue);
  const forge = {
    claims: { [`issue-${ENGINE.issue}.json`]: { content: claim.fileContent, sha: 'engine-sha' } },
    issues: { [ENGINE.issue]: { state: 'OPEN', labels: ['ready', 'auto:build', 'size:low', 'bot:in-progress'] } },
  };
  const forgeBefore = JSON.stringify(forge);

  // list-claims.js: the listing, over the fake forge's claims tree.
  const { ghApi, labelDeletes, unexpected } = forgeApi(forge);
  const ghCalls = [];
  const listOut = [];
  const listErr = [];
  const listCode = runListClaims([], {
    ghAvailable: () => true,
    remoteUrl: () => 'git@github.com:acme/w.git',
    parseRepo, repoSlug, listClaimEntries,
    ghApi: (args) => { ghCalls.push(['api', ...args]); return ghApi(args); },
    stdout: (s) => listOut.push(s), stderr: (s) => listErr.push(s),
  });
  const listed = listOut.join('');
  const listBehaviour = `exit ${listCode}, printed ${JSON.stringify(listed)}, stderr ${JSON.stringify(listErr.join(''))}`;
  const listWrites = writesIn(ghCalls);
  for (const w of listWrites) applyWrite(forge, w);
  assertNoChange(2, {
    tool: 'list-claims.js',
    writes: [...listWrites, ...labelDeletes, ...unexpected.map((a) => ['<unexpected ghApi>', ...a])],
    before: forgeBefore, after: JSON.stringify(forge), behaviour: listBehaviour,
  });
  assert.strictEqual(listCode, 0, `row 2 (${ROW[2]}): v6 list-claims.js — ${listBehaviour}`);
  assert.ok(listed.split('\n').includes(`issue-${ENGINE.issue}.json`), `row 2 (${ROW[2]}): v6 list-claims.js — ${listBehaviour}`);

  // read-claims.js at NOW: the 8760-hour TTL is read from the claim, so #7 is live; without it, stale.
  const read = readClaimsRun(forge);
  const row7 = read.rows.find((r) => r.number === ENGINE.issue);
  const readBehaviour = `exit ${read.code}, row for #7 ${JSON.stringify(row7)}, stderr ${JSON.stringify(read.stderr)}`;
  const readWrites = writesIn(read.calls);
  assertNoChange(2, {
    tool: 'read-claims.js',
    writes: [...readWrites, ...read.unexpected.map((a) => ['<unexpected git>', ...a])],
    before: forgeBefore, after: JSON.stringify(forge), behaviour: readBehaviour,
  });
  assert.strictEqual(read.code, 0, `row 2 (${ROW[2]}): v6 read-claims.js — ${readBehaviour}`);
  assert.ok(row7 && row7.state === 'live', `row 2 (${ROW[2]}): v6 read-claims.js — ${readBehaviour}`);

  // Control: the same claim with ttlHours removed (the 72-hour default) is stale at NOW.
  const control = readClaimsRun({ claims: { [`issue-${ENGINE.issue}.json`]: { content: JSON.stringify(claimWithoutTtl(claim)) } } });
  const controlRow = control.rows.find((r) => r.number === ENGINE.issue);
  const controlReport = `row 2 (${ROW[2]}): v6 read-claims.js control (no ttlHours) — exit ${control.code}, row for #7 ${JSON.stringify(controlRow)}, stderr ${JSON.stringify(control.stderr)}`;
  assert.strictEqual(control.code, 0, controlReport);
  assert.ok(controlRow, controlReport);
  assert.strictEqual(controlRow.state, 'stale', controlReport);

  // The prose half: tidy's missed-bot:in-progress-removal backstop spares an issue with an active claim,
  // which is what leaves the engine's #7 alone. Pinned live, sliced to that backstop's own step.
  const backstops = readText(BACKSTOPS);
  assertBackstopSpares(backstops);
  const unspared = backstops.replace(/no active claim \(`claimed &&\s+!stale`\)/, 'no condition');
  assert.notEqual(unspared, backstops, 'control for the backstop clause matched nothing');
  assert.throws(() => assertBackstopSpares(unspared), { message: BACKSTOP_MESSAGE });
});

// Row 4: v6's acceptance listing has no code; it is the prose query in github-pr-scan-acceptance.md, the
// listing's declared contract. The fenced bash block carrying the accept:pending search is pinned live.
// The test runs no listing: it pins that the query selects a closed accept:pending issue and only reads.

const LISTING = {
  missing: `row 4 (${ROW[4]}): v6 acceptance listing — github-pr-scan-acceptance.md has no gh issue list block searching accept:pending, so the scan no longer lists #7`,
  state: `row 4 (${ROW[4]}): v6 acceptance listing — the accept:pending query is not --state all, so a closed #7 drops out of the scan`,
  read: `row 4 (${ROW[4]}): v6 acceptance listing — the accept:pending query block edits, closes or labels issues, so the scan changes state`,
};
function assertListing(text) {
  const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
  const block = blocks.find((b) => /gh issue list --search "label:demo:pending,accept:pending"/.test(b));
  assert.ok(block, LISTING.missing);
  assert.ok(/--state all\b/.test(block), LISTING.state);
  assert.ok(!/issue edit|issue close|--add-label/.test(block), LISTING.read);
}

test('AC1.1 AC2.1 AC3.1 row 4: a closed accept:pending issue is selected by the acceptance scan query and changed by nothing', { skip: STUB_SKIP }, async (t) => {
  const original = readText(ACCEPTANCE_SCAN);
  assertListing(original);

  // Controls: each pinned clause, altered in memory, throws its own message.
  const controls = [
    [LISTING.state, 'accept:pending" --state all', 'accept:pending" --state open'],
    [LISTING.missing, 'label:demo:pending,accept:pending', 'label:demo:pending'],
    [LISTING.read, '--json number,title --limit 200', '--json number,title --limit 200 --add-label x'],
  ];
  for (const [message, from, to] of controls) {
    const mutated = original.replace(from, to);
    assert.notEqual(mutated, original, `control for "${message}" matched nothing`);
    assert.throws(() => assertListing(mutated), { message });
  }

  // Reconcile: the engine released its claim at merge, so the claims tree is empty.
  const forge = { claims: {}, issues: { [ENGINE.issue]: { state: 'CLOSED', labels: ['accept:pending'] } } };
  const r = await runReleaseMerged(t, forge);
  assertNoChange(4, {
    tool: 'reconcile (releaseMerged)',
    writes: r.writes,
    before: r.before, after: r.after,
    behaviour: `released ${JSON.stringify(for7(r.released))}, skipped ${JSON.stringify(for7(r.skipped))}`,
  });

  // Reconcile with a leftover engine claim on that issue: it releases the claim and removes only bot:in-progress,
  // so it does reach #7's labels and still leaves accept:pending.
  const claim = engineClaim(ENGINE.issue);
  const leftover = {
    claims: { [`issue-${ENGINE.issue}.json`]: { content: claim.fileContent, sha: 'engine-sha' } },
    issues: { [ENGINE.issue]: { state: 'CLOSED', labels: ['accept:pending', 'bot:in-progress'] } },
  };
  const rl = await runReleaseMerged(t, leftover);
  const claimFile = `claims/issue-${ENGINE.issue}.json`;
  const observed = [
    ...rl.spyWrites.map((a) => (apiMethod(a) === 'PUT' && a.some((x) => String(x).includes(claimFile)) ? `PUT ${claimFile}` : `other ${JSON.stringify(a)}`)),
    ...rl.labelDeletes.map((a) => {
      const label = decodeURIComponent(String(a.find((x) => /\/labels\//.test(String(x))) || '').replace(/^.*\/labels\//, ''));
      return label ? `DELETE label ${label}` : `other ${JSON.stringify(a)}`;
    }),
    ...rl.unexpected.map((a) => `unexpected ghApi ${JSON.stringify(a)}`),
  ];
  assert.deepStrictEqual(observed, [`PUT ${claimFile}`, 'DELETE label bot:in-progress'],
    `row 4 (${ROW[4]}): v6 reconcile (releaseMerged) with a leftover claim — released ${JSON.stringify(for7(rl.released))}; writes: ${JSON.stringify(observed)}, so accept:pending is not left alone`);
});

// Rows 5 and 6 share one git fixture: a work repo and a local bare origin holding main plus an unmerged,
// pushed item/7-1 branch (what the engine lane leaves). Both repos are removed with t.

function itemBranchFixture(t) {
  const { dir, origin } = pruneRemoteFixture('base');
  t.after(() => { removeScratchDir(dir); removeScratchDir(origin); });
  git(dir, 'checkout', '-b', ENGINE.branch);
  fs.writeFileSync(path.join(dir, 'item-7.txt'), 'engine work\n');
  git(dir, 'add', 'item-7.txt');
  git(dir, 'commit', '-m', 'engine item 7');
  git(dir, 'push', 'origin', ENGINE.branch);
  git(dir, 'checkout', 'main');
  return { dir, origin };
}

// Every in-scope branch is screened and confirmed as `prFor(branch)` (null = no PR).
function prFakes(prFor) {
  const resolvePr = (root, branch) => prFor(branch);
  const resolvePrBulk = (root, branches) => new Map(branches.map((b) => [b, prFor(b)]));
  return { resolvePr, resolvePrBulk };
}

const ENGINE_PR_BODY = 'Built by the engine.\n\nFixes #7';
const ENGINE_PR = { number: 9, state: 'OPEN', author: { login: ENGINE.login }, headRefName: ENGINE.branch, body: ENGINE_PR_BODY };
const V6_RUN = '2026-11-30T050316-spec-7';

// Row 5's tidy PR-listing pin: the PR scan has no code entry point, so its declared contract is the live
// prose. Each fact is sliced to its own row or paragraph, so a copy elsewhere in the file cannot satisfy it.
const sectionOf = (text, startRe, endRe) => {
  const from = text.search(startRe);
  if (from < 0) return '';
  const rest = text.slice(from + 1);
  const to = rest.search(endRe);
  return to < 0 ? text.slice(from) : text.slice(from, from + 1 + to);
};
const PR_SCAN = {
  fresh: `row 5 (${ROW[5]}): v6 tidy PR scan — github-pr-scan.md no longer lists a fresh open PR as informational, so the engine PR is not just listed`,
  marker: `row 5 (${ROW[5]}): v6 tidy PR scan — "plugin-created" is no longer gated on the claude-tweaks-run marker, so the marker-less engine PR can be taken for a v6 run's`,
  stale: `row 5 (${ROW[5]}): v6 tidy PR scan — closing a stale open PR is no longer a judgment call, so the engine PR can be closed without one`,
  staged: `row 5 (${ROW[5]}): v6 tidy PR scan — scan-procedures.md Step 4.8 no longer keeps outward-facing actions non-autonomous, so tidy can change the engine PR`,
};
function assertPrScan(scanText, proceduresText) {
  const repoWide = sectionOf(scanText, /^## Scope: `repo-wide`/m, /\n## /);
  const freshRow = repoWide.split('\n').find((l) => l.startsWith('| Open PR awaiting review, nothing wrong')) || '';
  assert.ok(/informational, optional human look/.test(freshRow), PR_SCAN.fresh);
  const item9 = sectionOf(scanText, /^9\. \*\*Unarmed ready PR\*\*/m, /\n\d+\. \*\*/);
  const item11 = sectionOf(scanText, /^11\. \*\*Stale pending-review PR\*\*/m, /\n\d+\. \*\*|\n#{2,} /);
  assert.ok(/"Plugin-created" is detected purely GitHub-side, from the PR body's `<!-- claude-tweaks-run: \{run-id\} -->` marker/.test(item9)
    && /plugin-created PR — the same `claude-tweaks-run` marker item 9 detects/.test(item11), PR_SCAN.marker);
  const staleRow = repoWide.split('\n').find((l) => l.startsWith('| Open PR stale (>4 weeks')) || '';
  assert.ok(/\| Close \(GitHub\) or Resume — judgment call \|$/.test(staleRow), PR_SCAN.stale);
  const step48 = sectionOf(proceduresText, /^## Step 4\.8: /m, /\n## Step /);
  assert.ok(/outward-facing actions are never autonomous in \/tidy/.test(step48), PR_SCAN.staged);
}

test('AC1.1 AC2.1 AC3.1 row 5: an open engine pull request with no v6 run marker is owned by no v6 run and left alone', { skip: STUB_SKIP }, async (t) => {
  // Marker readers: the engine PR carries no run marker; the v6 PR path's own composer's body does.
  const r5 = `row 5 (${ROW[5]}): v6`;
  assert.strictEqual(hasRunMarker(ENGINE_PR.body), false, `${r5} hasRunMarker — returned true for the engine PR body`);
  assert.strictEqual(runIdFromPrBody(ENGINE_PR.body), null, `${r5} runIdFromPrBody — returned ${JSON.stringify(runIdFromPrBody(ENGINE_PR.body))} for the engine PR body`);
  const v6Body = composePrEarlyBody({ runId: V6_RUN, specSummary: 'a summary', target: '#7', nextStep: 'review', fixesLines: ['Fixes #7'], runDir: `/repo/.claude-tweaks/pipelines/${V6_RUN}` });
  assert.strictEqual(hasRunMarker(v6Body), true, `${r5} hasRunMarker control — returned false for a v6-composed body`);
  assert.strictEqual(runIdFromPrBody(v6Body), V6_RUN, `${r5} runIdFromPrBody control — returned ${JSON.stringify(runIdFromPrBody(v6Body))} for a v6-composed body, not ${V6_RUN}`);

  // Tidy's PR listing (prose): each pinned fact passes live and goes red, with its own message, when altered.
  const scan = readText(path.join(ROOT, 'plugin', 'skills', '_shared', 'github-pr-scan.md'));
  const procedures = readText(path.join(ROOT, 'plugin', 'skills', 'tidy', 'scan-procedures.md'));
  assertPrScan(scan, procedures);
  const onScan = (s) => assertPrScan(s, procedures);
  const onProcedures = (p) => assertPrScan(scan, p);
  const controls = [
    [PR_SCAN.fresh, scan, 'informational, optional human look', 'mandatory, optional human look', onScan],
    [PR_SCAN.marker, scan, '"Plugin-created" is detected purely GitHub-side, from the PR body', '"Plugin-created" is detected from the PR author', onScan],
    [PR_SCAN.marker, scan, 'the same `claude-tweaks-run` marker item 9 detects', 'any PR item 9 detects', onScan],
    [PR_SCAN.stale, scan, '| Close (GitHub) or Resume — judgment call |', '| Close (GitHub) — automatic |', onScan],
    [PR_SCAN.staged, procedures, 'outward-facing actions are never autonomous in /tidy', 'outward-facing actions run on their own in /tidy', onProcedures],
  ];
  for (const [message, text, from, to, call] of controls) {
    const mutated = text.replace(from, to);
    assert.notEqual(mutated, text, `control for "${message}" matched nothing`);
    assert.throws(() => call(mutated), { message });
  }
  // Move-out controls: a pinned fact taken out of its own section and left at the top of the file goes red.
  const movedOut = [
    [PR_SCAN.marker, scan, '"Plugin-created" is detected purely GitHub-side, from the PR body\'s `<!-- claude-tweaks-run: {run-id} -->` marker', onScan],
    [PR_SCAN.staged, procedures, 'outward-facing actions are never autonomous in /tidy', onProcedures],
  ];
  for (const [message, text, fact, call] of movedOut) {
    assert.ok(text.includes(fact), `move-out control for "${message}" matched nothing`);
    assert.throws(() => call(`${fact}\n\n${text.replace(fact, 'a fact moved away')}`), { message });
  }

  // Tidy's stale-claim PR helper: a stale engine claim (foreign runId) and a stale v6 claim whose run has no
  // marked PR both pair no run with the marker-less PR 9 and write nothing; a marked PR is the control.
  const staleClaimPr = (claimRunId, body) => {
    const ghCalls = [];
    const out = [];
    const deps = {
      ghAvailable: () => true,
      remoteUrl: () => 'https://github.com/acme/w.git',
      parseRepo,
      gh: (args) => { ghCalls.push(['pr', ...args]); return JSON.stringify([{ url: 'https://github.com/acme/w/pull/9', body, isCrossRepository: false }]); },
      // The engine leg is the shared engine claim blob (ttlHours 8760); the v6 leg is the same blob under a v6 run id.
      readFile: () => (claimRunId === ENGINE.runId ? engineClaim(ENGINE.issue).fileContent : JSON.stringify({ ...JSON.parse(engineClaim(ENGINE.issue).fileContent), runId: claimRunId })),
      stdout: (s) => out.push(s), stderr: () => {},
      gateDeps: { env: {}, readFile: () => { throw new Error('ENOENT'); } },
    };
    const code = runStaleClaimPr(['--claim-file', '/scratch/claim.json'], deps);
    return { code, verdict: JSON.parse(out.join('')), writes: writesIn(ghCalls) };
  };
  for (const claimRunId of [ENGINE.runId, V6_RUN]) {
    const r = staleClaimPr(claimRunId, ENGINE_PR_BODY);
    const behaviour = `exit ${r.code}, verdict ${JSON.stringify(r.verdict)} for a claim of run ${claimRunId}`;
    // The helper holds no forge state of its own, so the snapshot is a constant; its recorded gh writes are the evidence.
    assertNoChange(5, { tool: 'stale-claim-pr.js', writes: [...r.writes, ...(r.verdict.match ? [['<paired a run with PR 9>']] : [])], before: 'x', after: 'x', behaviour });
    assert.strictEqual(r.code, 0, `row 5 (${ROW[5]}): v6 stale-claim-pr.js — ${behaviour}`);
  }
  const marked = staleClaimPr(V6_RUN, v6Body);
  assert.strictEqual(marked.verdict.match, true, `row 5 (${ROW[5]}): v6 stale-claim-pr.js control: a marked PR matches the same claim; verdict ${JSON.stringify(marked.verdict)}`);

  // Reconcile: pruneRemote with PR 9 OPEN for item/7-1; both repos' refs and the forge calls stay as they were.
  // pruneRemote screens item/7-1 out of scope before any PR lookup (row 6 pins inScope), so PR 9 is never read
  // here: what leaves the branch alone is the scope, not the open PR.
  const { dir, origin } = itemBranchFixture(t);
  const before = refsOf(dir) + refsOf(origin);
  const fakes = prFakes((b) => (b === ENGINE.branch ? ENGINE_PR : null));
  const spy = await withGhSpy(() => pruneRemote({ cwd: dir, integration: 'main', dryRun: false, skipFetch: true, ...fakes }));
  const entry = spy.result.entries.find((e) => e.name === ENGINE.branch);
  assertNoChange(5, {
    tool: 'reconcile (pruneRemote)', writes: writesIn(spy.calls),
    before, after: refsOf(dir) + refsOf(origin),
    behaviour: `entry for ${ENGINE.branch} ${JSON.stringify(entry || "none (out of scope, not examined)")}, failure ${JSON.stringify(spy.result.failure)}`,
  });
});

test('AC1.1 AC2.1 AC3.1 row 6: a kept item/7-1 branch is not a v6 run branch — reconcile and the residue probe leave it', { skip: STUB_SKIP }, async (t) => {
  // Scope: item/{issue}-{run} is in no v6 branch scope; a v6 run branch is.
  assert.strictEqual(inScope(ENGINE.branch, []), false,
    `row 6 (${ROW[6]}): v6 inScope — returned true for ${ENGINE.branch}, so reconcile's branch scope covers it`);
  assert.strictEqual(inScope('worktree-flow-record-7', []), true,
    `row 6 (${ROW[6]}): v6 inScope control — returned false for a v6 run branch`);

  const { dir, origin } = itemBranchFixture(t);
  const before = refsOf(dir) + refsOf(origin);
  const fakes = prFakes(() => null);
  const spy = await withGhSpy(() => ({
    pruned: pruneRemote({ cwd: dir, integration: 'main', dryRun: false, skipFetch: true, ...fakes }),
    archived: archiveBranches({ cwd: dir, integration: 'main', dryRun: false, ...fakes }),
  }));
  const forItem = (r) => r.entries.find((e) => e.name === ENGINE.branch);
  assertNoChange(6, {
    tool: 'reconcile (pruneRemote, archiveBranches)', writes: writesIn(spy.calls),
    before, after: refsOf(dir) + refsOf(origin),
    behaviour: `pruneRemote ${JSON.stringify(forItem(spy.result.pruned) || "none (out of scope)")} (failure ${JSON.stringify(spy.result.pruned.failure)}), archiveBranches ${JSON.stringify(forItem(spy.result.archived) || "none (out of scope)")} (failure ${JSON.stringify(spy.result.archived.failure)})`,
  });

  const gitIn = (args) => {
    try { return git(dir, ...args); } catch (e) { return null; }
  };
  const probe = probeBranches({ scope: { ran: true }, integrationBranch: 'origin/main', run: gitIn });
  assert.strictEqual(probe.ran, true, `row 6 (${ROW[6]}): v6 residue probe did not run: ${probe.reason}`);
  const finding = probe.findings.find((f) => JSON.stringify(f).includes(ENGINE.branch));
  assertNoChange(6, {
    tool: 'residue probe (probeBranches)', writes: finding ? [['<finding>', finding]] : [],
    before, after: refsOf(dir) + refsOf(origin),
    behaviour: `finding for ${ENGINE.branch} ${JSON.stringify(finding)}, ${probe.findings.length} finding(s)`,
  });

  // Control: the probe reports in this fixture. A throwaway branch merged into origin/main is listed
  // (the probe is read-only), item/7-1 still is not, and the probe call itself moves no ref.
  git(dir, 'checkout', '-b', 'item/8-1');
  fs.writeFileSync(path.join(dir, 'item-8.txt'), 'merged work\n');
  git(dir, 'add', 'item-8.txt');
  git(dir, 'commit', '-m', 'engine item 8');
  git(dir, 'checkout', 'main');
  git(dir, 'merge', '--no-ff', '-m', 'merge item 8', 'item/8-1');
  git(dir, 'push', 'origin', 'main', 'item/8-1');
  const beforeControl = refsOf(dir) + refsOf(origin);
  const controlProbe = probeBranches({ scope: { ran: true }, integrationBranch: 'origin/main', run: gitIn });
  assert.strictEqual(controlProbe.ran, true, `row 6 (${ROW[6]}): v6 residue probe control did not run: ${controlProbe.reason}`);
  const names = (r) => r.findings.map((f) => f.subject);
  assert.ok(names(controlProbe).includes('origin/item/8-1'), `row 6 (${ROW[6]}): v6 residue probe control: the probe lists the merged branch; findings ${JSON.stringify(names(controlProbe))}`);
  assert.ok(!names(controlProbe).includes(`origin/${ENGINE.branch}`), `row 6 (${ROW[6]}): v6 residue probe control: the probe still does not name unmerged ${ENGINE.branch}; findings ${JSON.stringify(names(controlProbe))}`);
  assert.strictEqual(refsOf(dir) + refsOf(origin), beforeControl, `row 6 (${ROW[6]}): v6 residue probe control: the probe call moved a ref`);
});
