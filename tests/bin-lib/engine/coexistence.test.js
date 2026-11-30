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
const { execFileSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const { claimPayload, releasePayload, isStale, classifyClaimBlob } = require(path.join(LIB, 'issues', 'claims'));
const { PASSES } = require(path.join(LIB, 'dispatch', 'queue-pull'));
const { releaseMerged } = require(path.join(LIB, 'reconcile', 'release-merged'));
const { createPrStateResolver } = require(path.join(LIB, 'reconcile', 'pr-state-cache'));
const { scratchDir } = require(path.join(ROOT, 'tests', 'helpers', 'tmp-dir'));
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));
const ACCEPTANCE_SCAN = path.join(ROOT, 'plugin', 'skills', '_shared', 'github-pr-scan-acceptance.md');
const { STUB_SKIP, installStub } = require(path.join(ROOT, 'tests', 'helpers', 'path-stub'));
const { pull4, cannedLanding } = require(path.join(ROOT, 'tests', 'bin-lib', 'dispatch', 'queue-pull-helpers'));
const {
  S1, ghRecord, withBody, QUEUE_ARGV, OPEN_NUMBERS_ARGV, IN_FLIGHT_ARGV,
} = require(path.join(ROOT, 'tests', 'bin-lib', 'dispatch', 'queue-pull-fixtures'));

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
const ENGINE = { login: 'engine-fixture[bot]', runId: 'engine-item-7-1', sessionId: 'engine-session-fixture', issue: 7, branch: 'item/7-1' };
const CLAIMED_AT = Date.parse('2026-12-01T00:00:00.000Z');
const NOW = CLAIMED_AT + 100 * 3600 * 1000; // past the 72-hour default, under the engine's one-year TTL

function engineClaim(issueNumber) {
  const { fileContent, claimPath } = claimPayload({
    issueNumber, runId: ENGINE.runId, sessionId: ENGINE.sessionId, ttlHours: 8760, now: CLAIMED_AT,
  });
  return { fileContent, claimPath };
}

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
    fs.rmSync(dir, { recursive: true, force: true });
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

const refsOf = (repoDir) => execFileSync('git', ['for-each-ref', '--format=%(refname) %(objectname)'], { cwd: repoDir, encoding: 'utf8' });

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
  assert.strictEqual(isStale(JSON.parse(claim.fileContent), NOW), false);
  assert.strictEqual(classifyClaimBlob(claim.fileContent, NOW).state, 'live');
  // Control: the same claim on the 72-hour default is stale at NOW, so NOW lies past it.
  const defaulted = JSON.parse(claim.fileContent);
  delete defaulted.ttlHours;
  assert.strictEqual(isStale(defaulted, NOW), true);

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
  assert.strictEqual(r.cap.order.includes('neighbour-in-flight'), true, 'the neighbour-in-flight pass ran');
  const grouped = r.json('dispatch-groups.json').flat().map((c) => c.number);
  const naming = r.json('dispatch-exclusions.json').filter((e) => (e.records || []).includes(ENGINE.issue));
  const pullBehaviour = `#7 ${grouped.includes(ENGINE.issue) ? 'was grouped' : 'was not grouped'}; exclusion reasons naming #7: ${JSON.stringify(naming.map((e) => e.reason))}`;
  const pullWrites = writesIn(r.ghCalls);
  for (const w of pullWrites) applyWrite(scenario, w);
  assertNoChange(1, {
    tool: 'queue pull',
    writes: grouped.includes(ENGINE.issue) || naming.length ? [...pullWrites, ['<queue pull touched #7>']] : pullWrites,
    before: pullBefore, after: JSON.stringify(scenario), behaviour: pullBehaviour,
  });

  // Reconcile's releaseMerged over a scratch repo with a github-shaped origin (never fetched).
  const repo = scratchDir('ct-coexist-row1-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/w.git'], { cwd: repo });
  const forge = {
    claims: { [`issue-${ENGINE.issue}.json`]: { content: claim.fileContent, sha: 'engine-sha' } },
    issues: { [ENGINE.issue]: { state: 'OPEN', labels: ['ready', 'auto:build', 'size:low', 'bot:in-progress'] } },
  };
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
  // releaseMerged reads Date.now() directly: fix only Date at NOW, so its async pool's timers stay real.
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  let spy;
  try {
    assert.strictEqual(Date.now(), NOW);
    spy = await withGhSpy(() => releaseMerged({ cwd: repo, ghApi, prStates }));
  } finally {
    t.mock.timers.reset();
  }
  const { released, skipped } = spy.result;
  const for7 = (list) => list.filter((e) => e.issueNumber === ENGINE.issue);
  const reconcileBehaviour = `released ${JSON.stringify(for7(released))}, skipped ${JSON.stringify(for7(skipped))}`;
  const spyWrites = writesIn(spy.calls);
  for (const w of spyWrites) applyWrite(forge, w);
  assertNoChange(1, {
    tool: 'reconcile (releaseMerged)',
    writes: [
      ...spyWrites, ...labelDeletes,
      ...unexpected.map((a) => ['<unexpected ghApi>', ...a]),
      ...(released.length ? [['<released>']] : []),
    ],
    before: forgeBefore + refsBefore, after: JSON.stringify(forge) + refsOf(repo), behaviour: reconcileBehaviour,
  });

  // Detector control: a recorded write, and a moved snapshot, each throw the row's report line.
  assert.throws(() => assertNoChange(1, { tool: 'control', writes: [['issue', 'edit', '7', '--remove-label', 'bot:in-progress']], before: 'a', after: 'a', behaviour: 'x' }), { message: /^row 1 \(.+\): v6 control — x; writes: / });
  assert.throws(() => assertNoChange(1, { tool: 'control', writes: [], before: 'a', after: 'b', behaviour: 'x' }), { message: /^row 1 \(.+\): v6 control — x; writes: / });
});

// A scratch repo with a github-shaped origin (never fetched), cleaned up with t, and a pass-shared PR-state
// resolver that finds no PR; releaseMerged runs at NOW under a Date-only mock clock.
async function runReleaseMerged(t, forge) {
  const repo = scratchDir('ct-coexist-row3-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/w.git'], { cwd: repo });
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
    spy = await withGhSpy(() => releaseMerged({ cwd: repo, ghApi, prStates }));
  } finally {
    t.mock.timers.reset();
  }
  const spyWrites = writesIn(spy.calls);
  for (const w of spyWrites) applyWrite(forge, w);
  return {
    released: spy.result.released, skipped: spy.result.skipped, spyWrites, labelDeletes, unexpected,
    before: forgeBefore + refsBefore, after: JSON.stringify(forge) + refsOf(repo),
  };
}

test('AC1.1 AC2.1 AC3.1 row 3: a closed issue — reconcile changes nothing once the engine released its claim, and releases a leftover claim', { skip: STUB_SKIP }, async (t) => {
  const for7 = (list) => list.filter((e) => e.issueNumber === ENGINE.issue);

  await t.test('A: claim already released', async (st) => {
    const tombstone = releasePayload({ issueNumber: ENGINE.issue, runId: ENGINE.runId, reason: 'merged', now: NOW }).tombstoneContent;
    const forge = {
      claims: { [`issue-${ENGINE.issue}.json`]: { content: tombstone, sha: 'tombstone-sha' } },
      issues: { [ENGINE.issue]: { state: 'CLOSED', labels: [] } },
    };
    const r = await runReleaseMerged(st, forge);
    assertNoChange(3, {
      tool: 'reconcile (releaseMerged)',
      writes: [
        ...r.spyWrites, ...r.labelDeletes,
        ...r.unexpected.map((a) => ['<unexpected ghApi>', ...a]),
        ...(r.released.length ? [['<released>']] : []),
      ],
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
    const stateOf = (a) => (a ? a[a.indexOf('--state') + 1] : undefined);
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
const { run: runListClaims } = require(path.join(ROOT, 'plugin', 'bin', 'list-claims'));
const { run: runReadClaims } = require(path.join(ROOT, 'plugin', 'bin', 'read-claims'));
const { listClaimEntries } = require(path.join(LIB, 'issues', 'claim-store'));
const { parseRepo, repoSlug } = require(path.join(LIB, 'repo-resolve'));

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
  const defaulted = JSON.parse(claim.fileContent);
  delete defaulted.ttlHours;
  const control = readClaimsRun({ claims: { [`issue-${ENGINE.issue}.json`]: { content: JSON.stringify(defaulted) } } });
  const controlRow = control.rows.find((r) => r.number === ENGINE.issue);
  const controlReport = `row 2 (${ROW[2]}): v6 read-claims.js control (no ttlHours) — exit ${control.code}, row for #7 ${JSON.stringify(controlRow)}, stderr ${JSON.stringify(control.stderr)}`;
  assert.strictEqual(control.code, 0, controlReport);
  assert.ok(controlRow, controlReport);
  assert.strictEqual(controlRow.state, 'stale', controlReport);
});

// Row 4: v6's acceptance listing has no code; it is the prose query in github-pr-scan-acceptance.md, the
// listing's declared contract. The fenced bash block carrying the accept:pending search is pinned live.

function assertListing(text) {
  const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
  const block = blocks.find((b) => /gh issue list --search "label:demo:pending,accept:pending"/.test(b));
  assert.ok(block, 'acceptance listing missing');
  assert.ok(/--state all\b/.test(block), 'acceptance listing not --state all');
  assert.ok(!/issue edit|issue close|--add-label/.test(block), 'acceptance listing is not a read');
}

test('AC1.1 AC2.1 AC3.1 row 4: a closed accept:pending issue is listed by the acceptance scan and changed by nothing', { skip: STUB_SKIP }, async (t) => {
  const original = readText(ACCEPTANCE_SCAN);
  assertListing(original);

  // Controls: each pinned clause, altered in memory, throws its own message.
  const wrongState = original.replace('accept:pending" --state all', 'accept:pending" --state open');
  assert.notEqual(wrongState, original);
  assert.throws(() => assertListing(wrongState), { message: 'acceptance listing not --state all' });
  const noToken = original.replace('label:demo:pending,accept:pending', 'label:demo:pending');
  assert.notEqual(noToken, original);
  assert.throws(() => assertListing(noToken), { message: 'acceptance listing missing' });
  const writing = original.replace('--json number,title --limit 200', '--json number,title --limit 200 --add-label x');
  assert.notEqual(writing, original);
  assert.throws(() => assertListing(writing), { message: 'acceptance listing is not a read' });

  // Reconcile: the engine released its claim at merge, so the claims tree is empty.
  const forge = { claims: {}, issues: { [ENGINE.issue]: { state: 'CLOSED', labels: ['accept:pending'] } } };
  const r = await runReleaseMerged(t, forge);
  const for7 = (list) => list.filter((e) => e.issueNumber === ENGINE.issue);
  assertNoChange(4, {
    tool: 'reconcile (releaseMerged)',
    writes: [
      ...r.spyWrites, ...r.labelDeletes,
      ...r.unexpected.map((a) => ['<unexpected ghApi>', ...a]),
      ...(r.released.length ? [['<released>']] : []),
    ],
    before: r.before, after: r.after,
    behaviour: `released ${JSON.stringify(for7(r.released))}, skipped ${JSON.stringify(for7(r.skipped))}`,
  });
});
