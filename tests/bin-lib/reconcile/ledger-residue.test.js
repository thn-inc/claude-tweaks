'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const { scratchDir } = require('../../helpers/tmp-dir');
const os = require('os');
const path = require('path');
const { readText } = require('../../helpers/read-skill');
const { chmodDenialSkip } = require('../../helpers/root');
const { initRepo } = require('../../helpers/git-fixtures');
const {
  LEDGER_RESIDUE_MARKER, QUIET_SKIP_REASONS, residueLedgerPaths, removalBranchName, ledgerFeatureSlug, runDirNamesNumber,
  attributedRunDir, classifyLedgerCandidate, partitionByRemovalPrs, decideLedgerResidue, defaultListRunDirs,
  defaultListRemovalPrs, defaultCreatePr, referencingRecords, defaultListOpenRecords, ledgerResidue,
  attributedRunDirs, defaultListArchivedRunDirs, runFinished, saveOpenRows, classifyLocalLedgers,
} = require('../../../plugin/bin/lib/reconcile/ledger-residue');
const { writeRunState } = require('../../../plugin/bin/lib/hooks/context');
const { closeRunState } = require('../../../plugin/bin/lib/hooks/close-run-state');
const { reconcile, ALL_CHECKS } = require('../../../plugin/bin/lib/reconcile');
const { formatSummary } = require('../../../plugin/bin/lib/reconcile/format-summary');

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// A ledger in _shared/ledger-format.md's shape: heading, table header, rows.
function ledgerText({ heading = '# Open Items — #9001: a feature', rows = [['1', 'build', 'thing', 'fixed', 'done']] } = {}) {
  return [heading, '', '| # | Phase | Item | Status | Resolution |', '|---|-------|------|--------|------------|',
    ...rows.map((r) => `| ${r.join(' | ')} |`), ''].join('\n');
}

test('residueLedgerPaths: keeps only direct docs/plans/*-ledger.md entries, sorted', () => {
  const z = ['docs/plans/b-ledger.md', 'docs/plans/2689-visual-plan-flowchart.html', 'docs/plans/sub/x-ledger.md',
    'docs/plans/ledger.md', 'docs/plans/a b-ledger.md', ''].join('\0');
  assert.deepStrictEqual(residueLedgerPaths(z), ['docs/plans/a b-ledger.md', 'docs/plans/b-ledger.md']);
});

test('removalBranchName: deterministic, order-independent, build/ namespace', () => {
  const a = removalBranchName(['docs/plans/a-ledger.md', 'docs/plans/b-ledger.md']);
  assert.strictEqual(a, removalBranchName(['docs/plans/b-ledger.md', 'docs/plans/a-ledger.md']));
  assert.match(a, /^build\/ledger-residue-[0-9a-f]{8}$/);
  assert.notStrictEqual(a, removalBranchName(['docs/plans/a-ledger.md']));
});

test('runDirNamesNumber: whole dash-separated token after the timestamp, never a substring of the date', () => {
  assert.strictEqual(runDirNamesNumber('2026-10-21T233004-record-3812', 3812), true);
  assert.strictEqual(runDirNamesNumber('2026-10-21T233004-spec-3599-3602', '3602'), true);
  assert.strictEqual(runDirNamesNumber('2026-10-21T233004-record-3812', 21), false);
  assert.strictEqual(runDirNamesNumber('2026-10-21T233004-record-3812', 2026), false);
  assert.strictEqual(runDirNamesNumber('2026-10-21T233004-record-3812', 233004), false);
  assert.strictEqual(runDirNamesNumber('2026-10-21T233004-record-38120', 3812), false);
});

test('ledgerFeatureSlug: strips the date prefix and -ledger.md; an undated name keeps its stem', () => {
  assert.strictEqual(ledgerFeatureSlug('docs/plans/2026-10-20-qa-report-json-writer-ledger.md'), 'qa-report-json-writer');
  assert.strictEqual(ledgerFeatureSlug('docs/plans/odd-name-ledger.md'), 'odd-name');
});

test('attributedRunDir: #N tokens on the first line decide; the filename slug only when there are none', () => {
  const dirs = ['2026-10-21T233004-record-3812', '2026-10-20T101010-adhoc-qa-report-json-writer'];
  assert.strictEqual(attributedRunDir('docs/plans/2026-10-22-x-ledger.md', ledgerText({ heading: '# Open Items — #3812: x' }), dirs), dirs[0]);
  assert.strictEqual(attributedRunDir('docs/plans/2026-10-22-x-ledger.md', ledgerText({ heading: '# Open Items: #77, #3812' }), dirs), dirs[0]);
  assert.strictEqual(attributedRunDir('docs/plans/2026-10-22-x-ledger.md', ledgerText({ heading: '# Open Items — #21: x' }), dirs), null);
  // A #N token on the first line suppresses the slug fallback even when the slug would match.
  assert.strictEqual(attributedRunDir('docs/plans/2026-10-20-qa-report-json-writer-ledger.md', ledgerText({ heading: '# Open Items — #5' }), dirs), null);
  assert.strictEqual(attributedRunDir('docs/plans/2026-10-20-qa-report-json-writer-ledger.md', ledgerText({ heading: '# Open Items — qa' }), dirs), dirs[1]);
  assert.strictEqual(attributedRunDir('docs/plans/2026-10-20-other-ledger.md', ledgerText({ heading: '# Open Items — other' }), dirs), null);
});

test('classifyLedgerCandidate: signature, open rows, unrecognized status, run-dir scan, live run, record scan, referencing record — in that order', () => {
  const p = 'docs/plans/2026-10-22-x-ledger.md';
  const c = (text, runDirNames = [], loadOpenRecords = () => []) => classifyLedgerCandidate({ path: p, text, runDirNames, loadOpenRecords });
  assert.strictEqual(c(null), 'ledger-read-failed');
  assert.strictEqual(c('# ledger\n'), 'not-a-ledger');
  assert.strictEqual(c('# Open Items — x\n\nno table here\n'), 'not-a-ledger');
  assert.strictEqual(c(ledgerText().replace('# Open Items', '# Notes')), 'not-a-ledger');
  assert.strictEqual(c(ledgerText({ rows: [['1', 'build', 'a', 'fixed', 'x'], ['2', 'review', 'b', 'open', '—']] })), 'ledger-has-open-rows');
  assert.strictEqual(c(ledgerText({ rows: [['1', 'build', 'a', 'pending', 'x']] })), 'ledger-status-unrecognized');
  assert.strictEqual(c(ledgerText(), null), 'run-dir-scan-failed');
  assert.strictEqual(c(ledgerText(), ['2026-10-22T000000-record-9001']), 'run-live');
  assert.strictEqual(c(ledgerText(), ['2026-10-22T000000-record-9002']), null);
  // An omitted loader must fail closed. Passing undefined through `c` would trigger its default loader, so call the classifier directly.
  assert.strictEqual(classifyLedgerCandidate({ path: p, text: ledgerText(), runDirNames: [] }), 'record-scan-failed');
  assert.strictEqual(c(ledgerText(), [], () => null), 'record-scan-failed');
  assert.strictEqual(c(ledgerText(), [], () => 'gh-absent'), 'gh-absent');
  assert.strictEqual(c(ledgerText(), [], () => 'network-failure'), 'network-failure');
  assert.strictEqual(c(ledgerText(), [], () => [{ number: 5, body: `see ${p}`, labels: [] }]), 'referenced-by-open-record');
  assert.strictEqual(c(ledgerText(), ['2026-10-22T000000-record-9001'], () => { throw new Error('must not load'); }), 'run-live');
  assert.strictEqual(c(ledgerText(), null, () => { throw new Error('must not load'); }), 'run-dir-scan-failed');
  assert.strictEqual(c(ledgerText({ rows: [] })), null, 'a zero-row ledger has no open row');
  assert.strictEqual(c(ledgerText().replace(/\n/g, '\r\n')), null, 'CRLF blob still carries the signature');
});

test('defaultListRunDirs: a pipelines path that cannot be listed is a failed scan (null), never an empty one', () => {
  // ENOTDIR is not ENOENT: reading it as "no runs" would let a live run's ledger be proposed for removal.
  const root = scratchDir('ledger-residue-runs-fail-');
  fs.mkdirSync(path.join(root, '.claude-tweaks'));
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'pipelines'), 'not a directory');
  assert.strictEqual(defaultListRunDirs(root), null);
});

test('defaultListRunDirs: directories directly under pipelines/, archive excluded; absent pipelines dir is no runs', () => {
  const root = scratchDir('ledger-residue-runs-');
  assert.deepStrictEqual(defaultListRunDirs(root), []);
  const pipelines = path.join(root, '.claude-tweaks', 'pipelines');
  fs.mkdirSync(path.join(pipelines, 'archive', '2026-10-01T000000-record-1'), { recursive: true });
  fs.mkdirSync(path.join(pipelines, '2026-10-22T000000-record-2'));
  fs.writeFileSync(path.join(pipelines, 'stray-file'), '');
  assert.deepStrictEqual(defaultListRunDirs(root), ['2026-10-22T000000-record-2']);
});

const A = 'docs/plans/a-ledger.md';
const B = 'docs/plans/b-ledger.md';
const pr = (number, state, paths) => ({
  number, state, headRefName: `build/ledger-residue-${number}`, body: `${LEDGER_RESIDUE_MARKER}\n\n${paths.map((p) => `- \`${p}\``).join('\n')}`,
});

test('partitionByRemovalPrs: open governs every path; merged-named and closed-named are per path', () => {
  assert.deepStrictEqual(partitionByRemovalPrs([A, B], 'gh-absent'), {
    skips: [{ path: A, reason: 'gh-absent' }, { path: B, reason: 'gh-absent' }], removable: [],
  });
  assert.deepStrictEqual(partitionByRemovalPrs([A, B], [pr(4, 'CLOSED', [A]), pr(5, 'OPEN', [])]), {
    skips: [{ path: A, reason: 'removal-pr-open', prNumber: 5 }, { path: B, reason: 'removal-pr-open', prNumber: 5 }], removable: [],
  });
  assert.deepStrictEqual(partitionByRemovalPrs([A, B], [pr(4, 'CLOSED', [A])]), {
    skips: [{ path: A, reason: 'removal-pr-declined', prNumber: 4 }], removable: [B],
  });
  assert.deepStrictEqual(partitionByRemovalPrs([A, B], [pr(4, 'CLOSED', [A]), pr(6, 'MERGED', [A, B])]), {
    skips: [{ path: A, reason: 'removal-merged-but-present', prNumber: 6 }, { path: B, reason: 'removal-merged-but-present', prNumber: 6 }], removable: [],
  });
  assert.deepStrictEqual(partitionByRemovalPrs([A], [pr(4, 'CLOSED', [B])]), { skips: [], removable: [A] });
});

test('decideLedgerResidue: decision table over the removal-PR list', () => {
  const d = (paths, removalPrs, refExists, dryRun = false) => decideLedgerResidue({ paths, removalPrs, refExists, dryRun });
  assert.deepStrictEqual(d([], [], false), { skips: [], removable: [], branch: null, push: false, action: 'none', reason: null });
  assert.strictEqual(d([A], 'network-failure', null).action, 'none');
  assert.deepStrictEqual(d([A], 'network-failure', null).skips, [{ path: A, reason: 'network-failure' }]);
  assert.strictEqual(d([A], [pr(5, 'OPEN', [A])], true).skips[0].reason, 'removal-pr-open');
  assert.strictEqual(d([A], [], null).reason, 'ref-check-failed');
  assert.strictEqual(d([A], [], false, true).reason, 'dry-run');
  assert.deepStrictEqual(d([A], [], false), { skips: [], removable: [A], branch: removalBranchName([A]), push: true, action: 'open', reason: null });
  assert.strictEqual(d([A], [], true).push, false);
  // The branch hashes only the remaining set, so a declined path changes it.
  const declinedA = d([A, B], [pr(4, 'CLOSED', [A])], false);
  assert.deepStrictEqual(declinedA.removable, [B]);
  assert.strictEqual(declinedA.branch, removalBranchName([B]));
  assert.deepStrictEqual(declinedA.skips, [{ path: A, reason: 'removal-pr-declined', prNumber: 4 }]);
});

// A fake gh: matching-refs returns refsOut (one ref per line, as `--jq '.[].ref'` prints); each per-head pr list returns prsByHead[head].
function fakeGh({ refsOut, prsByHead }) {
  const calls = [];
  const exec = (bin, args, opts) => {
    calls.push({ bin, args, opts });
    if (args[0] === 'api') return refsOut;
    return JSON.stringify(prsByHead[args[args.indexOf('--head') + 1]] || []);
  };
  return { calls, exec };
}
const REFS_PATH = 'repos/{owner}/{repo}/git/matching-refs/heads/build/ledger-residue-';
const GH_TIMEOUT_MS = require('../../../plugin/bin/lib/shared-primitives').GH_TIMEOUT_MS;

test('defaultListRemovalPrs: enumerates heads by ref prefix, then one gh pr list per head; failures classified', () => {
  const { calls, exec } = fakeGh({
    refsOut: 'refs/heads/build/ledger-residue-abcd1234\nrefs/heads/build/ledger-residue-ffff0000\nrefs/heads/build/other\n',
    prsByHead: {
      'build/ledger-residue-abcd1234': [
        { number: 1, state: 'OPEN', headRefName: 'build/ledger-residue-abcd1234', body: 'x' },
        { number: 5, state: 'CLOSED', headRefName: 'fork/other-head', body: 'q' },
      ],
      'build/ledger-residue-ffff0000': [{ number: 2, state: 'CLOSED', headRefName: 'build/ledger-residue-ffff0000', body: 'y' }],
    },
  });
  assert.deepStrictEqual(defaultListRemovalPrs('/r', exec), [
    { number: 1, state: 'OPEN', headRefName: 'build/ledger-residue-abcd1234', body: 'x' },
    { number: 2, state: 'CLOSED', headRefName: 'build/ledger-residue-ffff0000', body: 'y' },
  ]);
  assert.strictEqual(calls.length, 3);
  assert.deepStrictEqual(calls[0].args, ['api', '--paginate', REFS_PATH, '--jq', '.[].ref']);
  assert.deepStrictEqual(calls[1].args, ['pr', 'list', '--head', 'build/ledger-residue-abcd1234', '--state', 'all', '--json', 'number,state,headRefName,body,isCrossRepository']);
  assert.deepStrictEqual(calls[2].args, ['pr', 'list', '--head', 'build/ledger-residue-ffff0000', '--state', 'all', '--json', 'number,state,headRefName,body,isCrossRepository']);
  for (const c of calls) {
    assert.strictEqual(c.bin, 'gh');
    assert.strictEqual(c.opts.cwd, '/r');
    assert.strictEqual(c.opts.timeout, GH_TIMEOUT_MS);
    assert.ok(!c.args.includes('--limit'), 'no recency window: no --limit on any call');
  }
  const enoent = Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' });
  assert.strictEqual(defaultListRemovalPrs('/r', () => { throw enoent; }), 'gh-absent');
  assert.strictEqual(defaultListRemovalPrs('/r', () => { throw new Error('HTTP 502'); }), 'network-failure');
});

test('defaultListRemovalPrs: a fork PR reusing a removal branch name is dropped', () => {
  const head = 'build/ledger-residue-abcd1234';
  const ours = { number: 1, state: 'OPEN', headRefName: head, body: 'x', isCrossRepository: false };
  const fork = { number: 2, state: 'CLOSED', headRefName: head, body: '- `docs/plans/a-ledger.md`', isCrossRepository: true };
  const { exec } = fakeGh({ refsOut: `refs/heads/${head}\n`, prsByHead: { [head]: [ours, fork] } });
  assert.deepStrictEqual(defaultListRemovalPrs('/r', exec), [ours]);
});

test('defaultListRemovalPrs: ref lines are filtered to refs/heads/ + BRANCH_PREFIX and deduplicated; blank lines and CRLF are tolerated', () => {
  const heads = ['build/ledger-residue-aaaa0001', 'build/ledger-residue-aaaa0002'];
  const { calls, exec } = fakeGh({
    refsOut: `\nrefs/heads/${heads[0]}\r\nrefs/tags/build/ledger-residue-tag\n\nrefs/heads/${heads[1]}\nrefs/heads/${heads[0]}\n`,
    prsByHead: Object.fromEntries(heads.map((head, i) => [head, [{ number: i + 1, state: 'OPEN', headRefName: head, body: '' }]])),
  });
  assert.deepStrictEqual(defaultListRemovalPrs('/r', exec).map((p) => p.number), [1, 2]);
  assert.strictEqual(calls.length, 3);
});

test('defaultListRemovalPrs: no matching refs -> [] with no per-head call', () => {
  const { calls, exec } = fakeGh({ refsOut: '', prsByHead: {} });
  assert.deepStrictEqual(defaultListRemovalPrs('/r', exec), []);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].args[0], 'api');
});

test('defaultListRemovalPrs: any per-head failure fails the whole list (fail closed)', () => {
  const refsOut = 'refs/heads/build/ledger-residue-aaaa0001\nrefs/heads/build/ledger-residue-aaaa0002\n';
  const good = JSON.stringify([{ number: 1, state: 'OPEN', headRefName: 'build/ledger-residue-aaaa0001', body: '' }]);
  const exec = (failure) => (bin, args) => {
    if (args[0] === 'api') return refsOut;
    if (args.includes('build/ledger-residue-aaaa0002')) return typeof failure === 'function' ? failure() : failure;
    return good;
  };
  assert.strictEqual(defaultListRemovalPrs('/r', exec(() => { throw new Error('HTTP 502'); })), 'network-failure');
  assert.strictEqual(defaultListRemovalPrs('/r', exec(() => { throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }); })), 'gh-absent');
  assert.strictEqual(defaultListRemovalPrs('/r', exec('not json')), 'network-failure');
  assert.strictEqual(defaultListRemovalPrs('/r', exec('{"a":1}')), 'network-failure');
  assert.strictEqual(defaultListRemovalPrs('/r', exec('"a string is iterable but not a PR list"')), 'network-failure');
});

test('defaultListRemovalPrs: a removal PR older than any recency window is still returned', () => {
  // The old design asked for the 100 newest PRs; a head's PRs are now fetched by head, so age is irrelevant.
  const old = { number: 7, state: 'CLOSED', headRefName: 'build/ledger-residue-0ld00000', body: 'declined long ago', createdAt: '2020-01-01T00:00:00Z' };
  const { exec } = fakeGh({
    refsOut: 'refs/heads/build/ledger-residue-0ld00000\n',
    prsByHead: { 'build/ledger-residue-0ld00000': [old] },
  });
  assert.deepStrictEqual(defaultListRemovalPrs('/r', exec), [old]);
});

test('defaultCreatePr: parses the PR URL gh prints; bad output and failures are classified, never thrown', () => {
  const calls = [];
  const exec = (bin, args, opts) => { calls.push({ bin, args, opts }); return 'Creating pull request...\nhttps://github.com/o/r/pull/123\n'; };
  const arg = { root: '/r', base: 'main', head: 'build/ledger-residue-x', title: 'T', body: 'B' };
  assert.deepStrictEqual(defaultCreatePr(arg, exec), { number: 123, url: 'https://github.com/o/r/pull/123' });
  assert.deepStrictEqual(calls[0].args, ['pr', 'create', '--base', 'main', '--head', 'build/ledger-residue-x', '--title', 'T', '--body', 'B']);
  assert.strictEqual(calls[0].opts.timeout, require('../../../plugin/bin/lib/shared-primitives').GH_TIMEOUT_MS);
  assert.strictEqual(defaultCreatePr(arg, () => 'no url here\n'), 'network-failure');
  assert.strictEqual(defaultCreatePr(arg, () => ''), 'network-failure');
  const enoent = Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' });
  assert.strictEqual(defaultCreatePr(arg, () => { throw enoent; }), 'gh-absent');
  assert.strictEqual(defaultCreatePr(arg, () => { throw new Error('HTTP 422'); }), 'network-failure');
});

function throwTimeout() {
  const error = new Error('boom');
  error.code = 'ETIMEDOUT';
  throw error;
}

test('timeout policy: defaultListOpenRecords retries once when the gh call times out', () => {
  const root = scratchDir('ledger-residue-timeout-records-');
  let calls = 0;
  const exec = () => { calls += 1; if (calls === 1) throwTimeout(); return '[]'; };
  assert.deepStrictEqual(defaultListOpenRecords(root, exec), []);
  assert.strictEqual(calls, 2);
});

test('timeout policy: defaultListRemovalPrs re-runs the whole enumeration once when the matching-refs read times out', () => {
  const head = 'build/ledger-residue-abcd1234';
  const pr = { number: 3, state: 'OPEN', headRefName: head, body: 'x', isCrossRepository: false };
  const fake = fakeGh({ refsOut: `refs/heads/${head}\n`, prsByHead: { [head]: [pr] } });
  let refsReads = 0;
  const exec = (bin, args, opts) => {
    if (args.some((a) => a.includes('matching-refs'))) {
      refsReads += 1;
      if (refsReads === 1) throwTimeout();
    }
    return fake.exec(bin, args, opts);
  };
  assert.deepStrictEqual(defaultListRemovalPrs('/r', exec), [pr]);
  assert.strictEqual(refsReads, 2);
});

test('timeout policy: defaultCreatePr never retries — a timed-out create may already have opened the PR', () => {
  let calls = 0;
  const exec = () => { calls += 1; throwTimeout(); };
  const arg = { root: '/r', base: 'main', head: 'build/ledger-residue-x', title: 'T', body: 'B' };
  assert.strictEqual(defaultCreatePr(arg, exec), 'network-failure');
  assert.strictEqual(calls, 1);
});

test('referencingRecords: namedTarget path, ledger filename, or feature slug in an open record\'s body', () => {
  const p = 'docs/plans/2026-10-22-widget-cache-ledger.md';
  assert.deepStrictEqual(referencingRecords(p, [{ number: 1, body: `Ledger ${p} still has follow-ups`, labels: [] }]), [1]);
  assert.deepStrictEqual(referencingRecords(p, [{ number: 2, body: 'see 2026-10-22-widget-cache-ledger.md', labels: [] }]), [2]);
  assert.deepStrictEqual(referencingRecords(p, [{ number: 3, body: 'the widget-cache work', labels: [] }]), [3]);
  assert.deepStrictEqual(referencingRecords(p, [{
    number: 4, body: '**Doc:** docs/plans/2026-10-22-widget-cache-ledger.md | stale', labels: [{ name: 'by:docs-health' }],
  }]), [4]);
  assert.deepStrictEqual(referencingRecords(p, [{ number: 5, body: 'unrelated body', labels: [] }]), []);
  assert.deepStrictEqual(referencingRecords(p, [{ number: 6, body: undefined, labels: [] }, { number: 7, body: 42, labels: [] }]), []);
  assert.deepStrictEqual(referencingRecords(p, [{ number: 9, body: 'widget-cache' }, { number: 3, body: 'widget-cache' }]), [3, 9]);
});

test('defaultListOpenRecords: gh issue list on the github-issues path; failures classified; a non-array is a network failure', () => {
  const root = scratchDir('ledger-residue-records-');
  const calls = [];
  const exec = (bin, args, opts) => { calls.push({ bin, args, opts }); return JSON.stringify([{ number: 1, body: 'b', labels: [] }]); };
  assert.deepStrictEqual(defaultListOpenRecords(root, exec), [{ number: 1, body: 'b', labels: [] }]);
  assert.strictEqual(calls[0].bin, 'gh');
  assert.deepStrictEqual(calls[0].args.slice(0, 4), ['issue', 'list', '--state', 'open']);
  assert.strictEqual(calls[0].args[calls[0].args.indexOf('--json') + 1], 'number,body,labels');
  const enoent = Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' });
  assert.strictEqual(defaultListOpenRecords(root, () => { throw enoent; }), 'gh-absent');
  assert.strictEqual(defaultListOpenRecords(root, () => { throw new Error('HTTP 502'); }), 'network-failure');
  assert.strictEqual(defaultListOpenRecords(root, () => '{"a":1}'), 'network-failure');
});

test('defaultListOpenRecords: work-backend local-files reads specs/ and never calls gh; a missing specs/ dir is no records', () => {
  const root = scratchDir('ledger-residue-local-');
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), 'work-backend: local-files\n');
  assert.deepStrictEqual(defaultListOpenRecords(root, mustNotCall('exec')), []);
  fs.mkdirSync(path.join(root, 'specs'));
  fs.writeFileSync(path.join(root, 'specs', '7-foo.md'), '# Foo\n\nsee x\n');
  assert.deepStrictEqual(defaultListOpenRecords(root, mustNotCall('exec')), [{ number: 7, body: 'see x', labels: [] }]);
});

test('defaultListOpenRecords: work-backend local-files fails closed (null) when a record file or the specs/ dir cannot be read',
  chmodDenialSkip('root ignores mode bits'), () => {
    const root = scratchDir('ledger-residue-unreadable-');
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), 'work-backend: local-files\n');
    const specs = path.join(root, 'specs');
    fs.mkdirSync(specs);
    const file = path.join(specs, '7-foo.md');
    fs.writeFileSync(file, '# Foo\n\nsee x\n');
    fs.chmodSync(file, 0o000);
    try {
      assert.strictEqual(defaultListOpenRecords(root, mustNotCall('exec')), null);
    } finally {
      fs.chmodSync(file, 0o644); // root-safe
    }
    fs.chmodSync(specs, 0o000);
    try {
      assert.strictEqual(defaultListOpenRecords(root, mustNotCall('exec')), null);
    } finally {
      fs.chmodSync(specs, 0o755); // root-safe
    }
  });

test('QUIET_SKIP_REASONS: expected and transient reasons only — open PRs, unresolved ledgers and write failures surface', () => {
  for (const r of ['dry-run', 'run-live', 'not-a-ledger', 'removal-pr-declined', 'gh-absent', 'network-failure', 'ref-check-failed']) {
    assert.ok(QUIET_SKIP_REASONS.has(r), r);
  }
  for (const r of ['removal-pr-open', 'ledger-has-open-rows', 'ledger-status-unrecognized', 'removal-merged-but-present',
    'commit-failed', 'committer-identity-unset', 'push-failed', 'pr-create-failed', 'ledger-read-failed', 'run-dir-scan-failed',
    'referenced-by-open-record', 'record-scan-failed']) {
    assert.ok(!QUIET_SKIP_REASONS.has(r), r);
  }
});

const LEDGER = 'docs/plans/2026-10-20-a b-ledger.md';

// A clone wired to a real bare origin, with ledgers and an unrelated plan file
// merged on main and pushed. `ledgers` maps a path under the clone to its text.
function makeRepo({ ledgers = { [LEDGER]: ledgerText() } } = {}) {
  const origin = scratchDir('ledger-residue-origin-');
  git(origin, 'init', '--bare', '-b', 'main');
  const dir = scratchDir('ledger-residue-');
  initRepo(dir, { branch: 'main', name: 't', email: 't@t' });
  fs.mkdirSync(path.join(dir, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'plans', 'keep.html'), '<p>keep</p>\n');
  for (const [p, text] of Object.entries(ledgers)) fs.writeFileSync(path.join(dir, p), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-m', 'init');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-u', 'origin', 'main');
  return { dir, origin };
}

function originRefs(origin) {
  return git(origin, 'for-each-ref', '--format=%(refname)', 'refs/heads/').split('\n').filter(Boolean);
}

function makeCreatePr(result = { number: 77, url: 'https://github.com/o/r/pull/77' }) {
  const calls = [];
  const fn = (arg) => { calls.push(arg); return result; };
  fn.calls = calls;
  return fn;
}

const mustNotCall = (name) => () => { throw new Error(`${name} must not be called`); };
const noRuns = () => [];
const noPrs = () => [];
const noRecords = () => [];

test('AC1.1: a resolved ledger merged onto origin/main is reported and a removal PR is opened', () => {
  const { dir, origin } = makeRepo();
  const headBefore = git(dir, 'rev-parse', 'HEAD').trim();
  const createPr = makeCreatePr();
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listRunDirs: noRuns, listOpenRecords: noRecords, refExists: () => false, createPr });
  const branch = removalBranchName([LEDGER]);
  assert.strictEqual(r.failure, null);
  assert.deepStrictEqual(r.entries, [{
    path: LEDGER, kind: 'ledger', action: 'pr-opened', reason: 'removal-pr-opened', branch, prNumber: 77, prUrl: 'https://github.com/o/r/pull/77',
  }]);
  // The removal commit landed on origin, one commit on top of origin/main's tip.
  const tip = git(origin, 'rev-parse', 'refs/heads/main').trim();
  const pushed = git(origin, 'rev-parse', `refs/heads/${branch}`).trim();
  assert.strictEqual(git(origin, 'rev-list', '--parents', '-n', '1', pushed).trim(), `${pushed} ${tip}`);
  const files = git(origin, 'ls-tree', '-r', '--name-only', branch).split('\n');
  assert.ok(!files.includes(LEDGER));
  assert.ok(files.includes('docs/plans/keep.html'));
  // createPr got the base/head and a body carrying the marker and the path.
  assert.strictEqual(createPr.calls.length, 1);
  const call = createPr.calls[0];
  assert.strictEqual(call.base, 'main');
  assert.strictEqual(call.head, branch);
  assert.strictEqual(typeof call.title, 'string');
  assert.ok(call.body.includes(LEDGER_RESIDUE_MARKER));
  assert.ok(call.body.includes(`\`${LEDGER}\``));
  // The clone is untouched.
  assert.strictEqual(git(dir, 'status', '--porcelain'), '');
  assert.strictEqual(git(dir, 'rev-parse', 'HEAD').trim(), headBefore);
});

test('AC2.1: an in-flight draft PR branch carrying its ledger is not flagged', () => {
  const { dir } = makeRepo({ ledgers: {} });
  git(dir, 'checkout', '-b', 'worktree-record-9');
  fs.writeFileSync(path.join(dir, 'docs', 'plans', '2026-10-22-y-ledger.md'), ledgerText());
  git(dir, 'add', '-A');
  git(dir, 'commit', '-m', 'wip ledger');
  git(dir, 'push', 'origin', 'worktree-record-9');
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns,
    listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r.entries, []);
  assert.strictEqual(r.failure, null);
});

test('referencing record: an open record naming the ledger path keeps it — skipped with the reason and the record numbers, nothing pushed', () => {
  const { dir, origin } = makeRepo();
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns,
    listOpenRecords: () => [{ number: 42, body: `Ledger \`${LEDGER}\` still has follow-ups`, labels: [] }],
    listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.strictEqual(r.failure, null);
  assert.deepStrictEqual(r.entries, [{ path: LEDGER, kind: 'ledger', action: 'skip', reason: 'referenced-by-open-record', records: [42] }]);
  assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
});

test('a failed open-record read keeps every ledger that reaches it with the classified reason — read once, nothing pushed', () => {
  for (const failure of [null, 'gh-absent', 'network-failure']) {
    const LEDGER2 = 'docs/plans/2026-10-21-second-ledger.md';
    const { dir, origin } = makeRepo({ ledgers: { [LEDGER]: ledgerText(), [LEDGER2]: ledgerText({ heading: '# Open Items — #14' }) } });
    let loads = 0;
    const r = ledgerResidue({
      cwd: dir, integration: 'main', listRunDirs: noRuns,
      listOpenRecords: () => { loads += 1; return failure; },
      listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
    });
    const reason = failure || 'record-scan-failed';
    assert.deepStrictEqual(r.entries.map((e) => [e.path, e.reason]), [[LEDGER, reason], [LEDGER2, reason]], String(failure));
    assert.strictEqual(loads, 1, `${failure}: a failed read is memoized, not retried per ledger`);
    assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
  }
});

test('the open-record list is fetched once per pass, however many ledgers reach the record scan', () => {
  const LEDGER2 = 'docs/plans/2026-10-21-second-ledger.md';
  const { dir } = makeRepo({ ledgers: { [LEDGER]: ledgerText(), [LEDGER2]: ledgerText({ heading: '# Open Items — #14' }) } });
  let loads = 0;
  ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns, listRemovalPrs: noPrs, refExists: () => false, createPr: makeCreatePr(),
    listOpenRecords: () => { loads += 1; return []; },
  });
  assert.strictEqual(loads, 1);
});

test('tidy alignment: an open-row ledger, an unrecognized-status ledger, a live run and a non-ledger are kept, never pushed', () => {
  const OPEN = 'docs/plans/2026-10-20-open-ledger.md';
  const ODD = 'docs/plans/2026-10-20-odd-ledger.md';
  const LIVE = 'docs/plans/2026-10-20-live-ledger.md';
  const FAKE = 'docs/plans/2026-10-20-fake-ledger.md';
  const { dir, origin } = makeRepo({
    ledgers: {
      [OPEN]: ledgerText({ heading: '# Open Items — #11', rows: [['1', 'review', 'x', 'open', '—']] }),
      [ODD]: ledgerText({ heading: '# Open Items — #12', rows: [['1', 'review', 'x', 'pending', '—']] }),
      [LIVE]: ledgerText({ heading: '# Open Items — #13' }),
      [FAKE]: '# Not a ledger\n',
    },
  });
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: () => ['2026-10-20T000000-record-13'], listOpenRecords: mustNotCall('listOpenRecords'),
    listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.strictEqual(r.failure, null);
  assert.deepStrictEqual(r.entries, [
    { path: FAKE, kind: 'ledger', action: 'skip', reason: 'not-a-ledger' },
    { path: LIVE, kind: 'ledger', action: 'skip', reason: 'run-live' },
    { path: ODD, kind: 'ledger', action: 'skip', reason: 'ledger-status-unrecognized' },
    { path: OPEN, kind: 'ledger', action: 'skip', reason: 'ledger-has-open-rows' },
  ]);
  assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
});

test('tidy alignment: only the removable ledger goes into the PR, and the branch hashes it alone', () => {
  const OPEN = 'docs/plans/2026-10-20-open-ledger.md';
  const { dir, origin } = makeRepo({
    ledgers: { [LEDGER]: ledgerText(), [OPEN]: ledgerText({ heading: '# Open Items — #11', rows: [['1', 'review', 'x', 'open', '—']] }) },
  });
  const createPr = makeCreatePr();
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listRunDirs: noRuns, listOpenRecords: noRecords, refExists: () => false, createPr });
  const branch = removalBranchName([LEDGER]);
  assert.deepStrictEqual(r.entries.map((e) => [e.path, e.reason]), [[LEDGER, 'removal-pr-opened'], [OPEN, 'ledger-has-open-rows']]);
  assert.strictEqual(createPr.calls[0].head, branch);
  assert.ok(!createPr.calls[0].body.includes(OPEN));
  const files = git(origin, 'ls-tree', '-r', '--name-only', branch).split('\n');
  assert.ok(!files.includes(LEDGER));
  assert.ok(files.includes(OPEN), 'an open-row ledger is never deleted');
});

test('an open removal PR skips every path without pushing, carrying its number', () => {
  const { dir, origin } = makeRepo();
  const createPr = makeCreatePr();
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: () => [pr(5, 'OPEN', ['docs/plans/other-ledger.md'])],
    refExists: mustNotCall('refExists'), createPr,
  });
  assert.strictEqual(r.failure, null);
  assert.deepStrictEqual(r.entries, [{ path: LEDGER, kind: 'ledger', action: 'skip', reason: 'removal-pr-open', prNumber: 5 }]);
  assert.deepStrictEqual(originRefs(origin).filter((n) => n.startsWith('refs/heads/build/')), []);
  assert.strictEqual(createPr.calls.length, 0);
});

test('a declined path stays declined after the residue set changes; the new path gets its own branch', () => {
  const NEW = 'docs/plans/2026-10-21-new-ledger.md';
  const { dir } = makeRepo({ ledgers: { [LEDGER]: ledgerText(), [NEW]: ledgerText({ heading: '# Open Items — #14' }) } });
  const createPr = makeCreatePr();
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: () => [pr(4, 'CLOSED', [LEDGER])], refExists: () => false, createPr,
  });
  assert.deepStrictEqual(r.entries.map((e) => [e.path, e.reason, e.prNumber]), [
    [LEDGER, 'removal-pr-declined', 4], [NEW, 'removal-pr-opened', 77],
  ]);
  assert.strictEqual(createPr.calls[0].head, removalBranchName([NEW]));
  assert.ok(!createPr.calls[0].body.includes(LEDGER));
});

test('a path a merged removal PR named but still present is reported, never re-proposed', () => {
  const { dir, origin } = makeRepo();
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: () => [pr(6, 'MERGED', [LEDGER])],
    refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r.entries, [{ path: LEDGER, kind: 'ledger', action: 'skip', reason: 'removal-merged-but-present', prNumber: 6 }]);
  assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
});

test('a removal-PR list failure is a per-path skip, never a throw', () => {
  const { dir } = makeRepo();
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: () => 'gh-absent', refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r.entries, [{ path: LEDGER, kind: 'ledger', action: 'skip', reason: 'gh-absent' }]);
});

test('refExists is asked about the remaining set\'s branch', () => {
  const { dir } = makeRepo();
  const seen = [];
  ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: noPrs, createPr: makeCreatePr(), dryRun: true,
    refExists: (root, branch) => { seen.push(branch); return false; },
  });
  assert.deepStrictEqual(seen, [removalBranchName([LEDGER])]);
});

test('branch already on origin without a PR: no re-push, PR still created', () => {
  const { dir, origin } = makeRepo();
  const createPr = makeCreatePr();
  const before = originRefs(origin);
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: noPrs, refExists: () => true, createPr });
  assert.strictEqual(createPr.calls.length, 1);
  assert.strictEqual(r.entries[0].action, 'pr-opened');
  assert.deepStrictEqual(originRefs(origin), before);
});

test('dry-run reports without writing', () => {
  const { dir, origin } = makeRepo();
  const createPr = makeCreatePr();
  let listCalls = 0;
  const r = ledgerResidue({
    cwd: dir, integration: 'main', dryRun: true, listRunDirs: noRuns, listOpenRecords: noRecords, refExists: () => false, createPr, listRemovalPrs: () => { listCalls += 1; return []; },
  });
  assert.deepStrictEqual(r.entries, [{ path: LEDGER, kind: 'ledger', action: 'skip', reason: 'dry-run', branch: removalBranchName([LEDGER]) }]);
  assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
  assert.strictEqual(createPr.calls.length, 0);
  assert.strictEqual(listCalls, 1);
});

test('pr create failure is a reported skip', () => {
  const { dir } = makeRepo();
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: noPrs, refExists: () => false, createPr: () => 'network-failure' });
  assert.strictEqual(r.entries.length, 1);
  assert.strictEqual(r.entries[0].action, 'skip');
  assert.strictEqual(r.entries[0].reason, 'pr-create-failed');
});

// Wraps the real git runner, failing the one subcommand named.
function gitFailing(dir, subcommand, error) {
  return (args, opts = {}) => {
    if (args[0] === subcommand) throw error;
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
  };
}

test('commit-tree failures: identity unset is its own reason, anything else is commit-failed; nothing is pushed', () => {
  for (const [stderr, reason] of [
    ['Author identity unknown\n\n*** Please tell me who you are.', 'committer-identity-unset'],
    ['Committer identity unknown\n\n*** Please tell me who you are.', 'committer-identity-unset'],
    ['fatal: not a valid object name', 'commit-failed'],
  ]) {
    const { dir, origin } = makeRepo();
    const err = Object.assign(new Error('Command failed: git commit-tree'), { stderr });
    const r = ledgerResidue({
      cwd: dir, integration: 'main', git: gitFailing(dir, 'commit-tree', err), listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: noPrs,
      refExists: () => false, createPr: mustNotCall('createPr'),
    });
    assert.deepStrictEqual(r.entries, [{ path: LEDGER, kind: 'ledger', action: 'skip', reason, branch: removalBranchName([LEDGER]) }], stderr);
    assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
  }
});

test('push failure is a reported skip and no PR is created', () => {
  const { dir } = makeRepo();
  const r = ledgerResidue({
    cwd: dir, integration: 'main', git: gitFailing(dir, 'push', new Error('rejected')), listRunDirs: noRuns, listOpenRecords: noRecords, listRemovalPrs: noPrs,
    refExists: () => false, createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r.entries, [{ path: LEDGER, kind: 'ledger', action: 'skip', reason: 'push-failed', branch: removalBranchName([LEDGER]) }]);
});

test('an unreadable blob is a per-path skip', () => {
  const { dir } = makeRepo();
  const r = ledgerResidue({
    cwd: dir, integration: 'main', git: gitFailing(dir, 'cat-file', new Error('boom')), listRunDirs: noRuns,
    listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r.entries, [{ path: LEDGER, kind: 'ledger', action: 'skip', reason: 'ledger-read-failed' }]);
});

test('missing origin/{integration} is a git-failure, not a throw', () => {
  const { dir } = makeRepo();
  const r = ledgerResidue({
    cwd: dir, integration: 'no-such-branch', skipFetch: true, listRunDirs: noRuns,
    listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r, { entries: [], failure: 'git-failure' });
});

test('fetch failure fails the whole check closed', () => {
  const { dir } = makeRepo();
  git(dir, 'remote', 'set-url', 'origin', '/no/such/path');
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRunDirs: noRuns,
    listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.strictEqual(r.failure, 'fetch-failed');
  assert.deepStrictEqual(r.entries, []);
});

test("index: ALL_CHECKS and BACKGROUND_CHECKS include 'ledger-residue'; dispatch sits between remote-prune and reap", () => {
  assert.ok(ALL_CHECKS.includes('ledger-residue'));
  assert.ok(require('../../../plugin/bin/hooks.js').BACKGROUND_CHECKS.includes('ledger-residue'));
  const src = readText(path.join(__dirname, '../../../plugin/bin/lib/reconcile/index.js'));
  const iBranches = src.indexOf("checks.includes('archive-branches')");
  const iRemote = src.indexOf("checks.includes('remote-prune')", iBranches);
  const iLedger = src.indexOf("checks.includes('ledger-residue')", iBranches);
  const iReap = src.indexOf("checks.includes('reap')", iBranches);
  assert.ok(iRemote > iBranches && iLedger > iRemote && iReap > iLedger, 'dispatch order: remote-prune < ledger-residue < reap');
});

test('index: requesting ledger-residue under pr-first sets result.ledgerResidue to an array; not requesting it leaves null', async () => {
  // Same shape as prune-remote.test.js's "actually reaches the remote-prune
  // dispatch": a real working origin, pr-first forced by policy, the
  // `gh api rate_limit` preflight stubbed. No ledger on main, so the check
  // reaches its dispatch and returns an empty array without any `gh` call.
  const { dir } = makeRepo({ ledgers: {} });
  fs.mkdirSync(path.join(dir, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude-tweaks', 'policy.yml'), 'integration-model: pr-first\nintegration-branch: main\n');
  const preflight = require('../../../plugin/bin/lib/reconcile/preflight');
  const originalHealth = preflight.ghHealthCheck;
  preflight.ghHealthCheck = () => ({ ok: true, reason: null });
  try {
    const withDispatch = await reconcile({ cwd: dir, checks: ['ledger-residue'] });
    assert.ok(Array.isArray(withDispatch.ledgerResidue), 'ledger-residue requested under pr-first must set ledgerResidue to an array, not stay null');
    const withoutDispatch = await reconcile({ cwd: dir, checks: ['mirror'] });
    assert.strictEqual(withoutDispatch.ledgerResidue, null, 'ledger-residue not requested must leave ledgerResidue null');
  } finally {
    preflight.ghHealthCheck = originalHealth;
  }
});

test('formatSummary renders ledger-residue taken and skipped lines', () => {
  const out = formatSummary({
    mirror: null, redTip: null, worktrees: null, claims: null, runs: null, branches: null, remoteBranches: null, console: null, skipped: null,
    ledgerResidue: [
      { kind: 'ledger', action: 'pr-opened', reason: 'removal-pr-opened' },
      { kind: 'ledger', action: 'pr-opened', reason: 'removal-pr-opened' },
      { kind: 'ledger', action: 'skip', reason: 'removal-pr-open' },
    ],
  });
  assert.ok(out.includes('removal PR opened: 2 residue ledgers'), out);
  assert.ok(out.includes('skipped: 1 residue ledger (removal-pr-open 1)'), out);
});

// ---- #5637: a finished run's ledger goes, its open rows saved into the run directory ----

const OPEN_ROWS = [['1', 'review', 'first', 'open', '—'], ['2', 'review', 'second', 'open', '—'], ['3', 'build', 'third', 'fixed', 'done']];
const RUN = '2026-10-20T000000-spec-3946-3949';
const RUN_LEDGER = 'docs/plans/2026-10-20-finished-ledger.md';
const openLedger = (heading = '# Open Items — #3946, #3949') => ledgerText({ heading, rows: OPEN_ROWS });
const pipelinesOf = (dir) => path.join(dir, '.claude-tweaks', 'pipelines');

// A run directory made by the real writers: status `clean` through closeRunState, anything else through writeRunState.
function makeRun(root, name, { archived = false, status = 'clean' } = {}) {
  const dir = archived ? path.join(pipelinesOf(root), 'archive', name) : path.join(pipelinesOf(root), name);
  fs.mkdirSync(dir, { recursive: true });
  if (status === 'clean') closeRunState(dir, { explicit: true });
  else if (status) writeRunState(dir, { status });
  return dir;
}

test('attributedRunDirs: every matching name in input order; attributedRunDir keeps returning the first', () => {
  const dirs = ['2026-10-21T233004-record-3812', '2026-10-22T000000-spec-3812-3813', '2026-10-22T000001-record-9'];
  const text = ledgerText({ heading: '# Open Items — #3812' });
  assert.deepStrictEqual(attributedRunDirs('docs/plans/x-ledger.md', text, dirs), [dirs[0], dirs[1]]);
  assert.strictEqual(attributedRunDir('docs/plans/x-ledger.md', text, dirs), dirs[0]);
  assert.deepStrictEqual(attributedRunDirs('docs/plans/x-ledger.md', ledgerText({ heading: '# Open Items — #77' }), dirs), []);
});

test('defaultListArchivedRunDirs: archived directories only; absent archive is none; an unlistable one is null', () => {
  const root = scratchDir('ledger-residue-archived-');
  assert.deepStrictEqual(defaultListArchivedRunDirs(root), []);
  makeRun(root, 'a-run', { archived: true });
  fs.writeFileSync(path.join(pipelinesOf(root), 'archive', 'stray-file'), '');
  assert.deepStrictEqual(defaultListArchivedRunDirs(root), ['a-run']);
  const bad = scratchDir('ledger-residue-archived-bad-');
  fs.mkdirSync(pipelinesOf(bad), { recursive: true });
  fs.writeFileSync(path.join(pipelinesOf(bad), 'archive'), 'not a directory');
  assert.strictEqual(defaultListArchivedRunDirs(bad), null);
});

test('runFinished: archived, a clean run-state (closeRunState) and a dead liveness verdict are finished; nothing else is', () => {
  const root = scratchDir('ledger-residue-finished-');
  makeRun(root, 'arch', { archived: true });
  makeRun(root, 'closed');
  const running = makeRun(root, '2026-10-20T000000-running', { status: 'running' });
  makeRun(root, 'bare', { status: null });
  const corrupt = makeRun(root, 'corrupt', { status: null });
  fs.writeFileSync(path.join(corrupt, 'run-state.json'), '{not json');
  assert.strictEqual(JSON.parse(readText(path.join(pipelinesOf(root), 'closed', 'run-state.json'))).status, 'clean');
  assert.strictEqual(runFinished(root, 'arch'), true);
  assert.strictEqual(runFinished(root, 'closed'), true);
  assert.strictEqual(runFinished(root, '2026-10-20T000000-running'), false, 'a running run with unknown liveness is not finished');
  assert.strictEqual(runFinished(root, 'bare'), false, 'no run-state.json');
  assert.strictEqual(runFinished(root, 'corrupt'), false, 'unreadable run-state.json');
  assert.strictEqual(runFinished(root, 'missing-entirely'), false);
  assert.strictEqual(runFinished(root, '../escape'), false);
  // Legacy dead witness: no owner block, no worktree, no events for longer than the legacy window.
  fs.writeFileSync(path.join(running, 'events.jsonl'), '');
  assert.strictEqual(runFinished(root, '2026-10-20T000000-running'), true, 'a dead liveness verdict reads as finished');
});

test('classifyLedgerCandidate with runFinished: an open-row ledger goes only when every attributed run is finished', () => {
  const p = 'docs/plans/2026-10-22-x-ledger.md';
  const text = openLedger('# Open Items — #9001');
  const live = ['2026-10-22T000000-record-9001'];
  const c = (extra) => classifyLedgerCandidate({ path: p, text, runDirNames: [], loadOpenRecords: () => [], ...extra });
  // finished: an archived dir, a finished non-archived dir
  assert.strictEqual(c({ archivedRunDirNames: live, runFinished: () => false }), null, 'archived attribution is finished');
  assert.strictEqual(c({ runDirNames: live, archivedRunDirNames: [], runFinished: () => true }), null);
  // kept
  assert.strictEqual(c({ runDirNames: live, archivedRunDirNames: [], runFinished: () => false }), 'run-live');
  assert.strictEqual(c({ runDirNames: live, archivedRunDirNames: live.map((n) => `${n}-2`), runFinished: () => false }), 'run-live');
  assert.strictEqual(c({ archivedRunDirNames: [], runFinished: () => true }), 'ledger-has-open-rows', 'nothing attributed');
  assert.strictEqual(c({ runDirNames: live, archivedRunDirNames: null, runFinished: () => true }), 'ledger-has-open-rows', 'archived listing failed');
  assert.strictEqual(c({ runDirNames: live, runFinished: () => true }), 'ledger-has-open-rows', 'archived listing omitted');
  assert.strictEqual(c({ runDirNames: live, archivedRunDirNames: [] }), 'ledger-has-open-rows', 'runFinished omitted keeps the older rule');
  assert.strictEqual(c({ runDirNames: null, archivedRunDirNames: [], runFinished: () => true }), 'ledger-has-open-rows');
  // An unreadable live-run listing keeps the ledger even when an archived run matches: a live run may be hiding in it.
  assert.strictEqual(c({ runDirNames: null, archivedRunDirNames: live, runFinished: () => true }), 'ledger-has-open-rows', 'live listing unreadable, archived match');
  // an unrecognized status stays its own reason, before the finished-run branch
  const odd = ledgerText({ heading: '# Open Items — #9001', rows: [['1', 'build', 'a', 'open', '—'], ['2', 'build', 'b', 'pending', '—']] });
  assert.strictEqual(classifyLedgerCandidate({
    path: p, text: odd, runDirNames: live, loadOpenRecords: () => [], archivedRunDirNames: [], runFinished: () => true,
  }), 'ledger-status-unrecognized');
});

test('classifyLedgerCandidate with runFinished: a finished run no longer keeps a ledger with no open rows; an unfinished one still does', () => {
  const p = 'docs/plans/2026-10-22-x-ledger.md';
  const live = ['2026-10-22T000000-record-9001'];
  const c = (runFinishedFn) => classifyLedgerCandidate({
    path: p, text: ledgerText(), runDirNames: live, loadOpenRecords: () => [], archivedRunDirNames: [], runFinished: runFinishedFn,
  });
  assert.strictEqual(c(() => true), null);
  assert.strictEqual(c(() => false), 'run-live');
  assert.strictEqual(classifyLedgerCandidate({ path: p, text: ledgerText(), runDirNames: live, loadOpenRecords: () => [] }), 'run-live');
});

// A ledger whose filename carries a record number (`…-3315-ledger.md`) and whose heading merely cites another (#2767).
const FILE_3315 = 'docs/plans/2026-10-22-windows-path-producers-3315-ledger.md';
const CITED_2767 = '2026-10-16T195708-spec-2767';
const OWN_3315 = '2026-10-22T000000-record-3315';
const OWN_3315_B = '2026-10-23T000000-record-3315';

test('classifyLedgerCandidate with runFinished: a heading citation alone never grants removal; any live match keeps the ledger', () => {
  const text = openLedger('# Open Items — found by the #2767 class map');
  const c = (extra) => classifyLedgerCandidate({
    path: FILE_3315, text, runDirNames: [], archivedRunDirNames: [], loadOpenRecords: () => [], ...extra,
  });
  // No run of the filename's own: a run the heading cites is not somewhere this ledger's rows may be saved.
  assert.strictEqual(c({ archivedRunDirNames: [CITED_2767], runFinished: () => true }), 'ledger-has-open-rows', 'heading match, archived');
  assert.strictEqual(c({ runDirNames: [CITED_2767], runFinished: () => true }), 'ledger-has-open-rows', 'heading match, finished non-archived');
  assert.strictEqual(c({ archivedRunDirNames: [OWN_3315], runFinished: () => false }), null, 'a filename match permits removal');
  // A heading match may only keep the ledger: live heading run + finished filename run.
  assert.strictEqual(c({ runDirNames: [CITED_2767], archivedRunDirNames: [OWN_3315], runFinished: (n) => n !== CITED_2767 }), 'run-live');
  // Two non-archived runs, one finished and one live, on the heading and on the filename: any live one keeps it.
  assert.strictEqual(c({ runDirNames: [CITED_2767, `${CITED_2767}-b`], archivedRunDirNames: [OWN_3315], runFinished: (n) => n === CITED_2767 }), 'run-live', 'two heading runs');
  assert.strictEqual(c({ runDirNames: [OWN_3315, OWN_3315_B], runFinished: (n) => n === OWN_3315 }), 'run-live', 'two filename runs');
  assert.strictEqual(c({ runDirNames: [OWN_3315, OWN_3315_B], runFinished: () => true }), null);
  // A filename without number tokens falls back to the heading's attribution, then the slug.
  const plain = (extra) => classifyLedgerCandidate({
    path: 'docs/plans/2026-10-22-x-ledger.md', text: openLedger('# Open Items — #9001'), runDirNames: [], archivedRunDirNames: [], loadOpenRecords: () => [], ...extra,
  });
  const r1 = '2026-10-22T000000-record-9001';
  assert.strictEqual(plain({ archivedRunDirNames: [r1], runFinished: () => true }), null, 'a heading match is the attribution when the filename has no number');
  assert.strictEqual(plain({ runDirNames: [r1, `${r1}-b`], runFinished: (n) => n === r1 }), 'run-live');
});

test('classifyLedgerCandidate: a ledger with no open rows is judged on the filename\'s runs too — and only with runFinished', () => {
  const zero = ledgerText({ heading: '# Open Items — a feature' });
  const c = (extra) => classifyLedgerCandidate({ path: FILE_3315, text: zero, runDirNames: [OWN_3315], loadOpenRecords: () => [], ...extra });
  assert.strictEqual(c({ archivedRunDirNames: [], runFinished: () => false }), 'run-live', 'a live filename run keeps a zero-row ledger');
  assert.strictEqual(c({ archivedRunDirNames: [], runFinished: () => true }), null);
  // runFinished omitted means today's behaviour: the heading's (or slug's) attribution only.
  assert.strictEqual(c({}), null, 'the filename\'s number is not read without runFinished');
  assert.strictEqual(classifyLedgerCandidate({
    path: FILE_3315, text: ledgerText({ heading: '# Open Items — #3315' }), runDirNames: [OWN_3315], loadOpenRecords: () => [],
  }), 'run-live', 'a heading match still keeps it');
});

test('classifyLedgerCandidate: an open-row ledger whose only match is a live heading run is run-live (quiet), not ledger-has-open-rows; a finished or absent one still is', () => {
  const text = openLedger('# Open Items — found by the #2767 class map');
  const c = (extra) => classifyLedgerCandidate({
    path: FILE_3315, text, runDirNames: [], archivedRunDirNames: [], loadOpenRecords: () => [], ...extra,
  });
  assert.strictEqual(c({ runDirNames: [CITED_2767], runFinished: () => false }), 'run-live', 'live heading run, no filename run');
  assert.strictEqual(c({ runDirNames: [CITED_2767], runFinished: () => true }), 'ledger-has-open-rows', 'finished heading run');
  // `every` over an empty attribution is true: nothing matched falls through to the own-run check.
  assert.strictEqual(c({ runFinished: () => false }), 'ledger-has-open-rows', 'no run matches at all');
  assert.strictEqual(c({ runDirNames: ['2026-10-22T000000-record-1111'], runFinished: () => false }), 'ledger-has-open-rows', 'only an unrelated run');
  assert.ok(QUIET_SKIP_REASONS.has('run-live'));
  assert.ok(!QUIET_SKIP_REASONS.has('ledger-has-open-rows'));
});

test('classifyLedgerCandidate: the zero-row branch keeps a ledger on a live heading run or any live filename run', () => {
  const zero = ledgerText({ heading: '# Open Items — found by the #2767 class map' });
  const c = (extra) => classifyLedgerCandidate({
    path: FILE_3315, text: zero, runDirNames: [], archivedRunDirNames: [], loadOpenRecords: () => [], ...extra,
  });
  // Drops-the-heading-matches mutation: the live heading run would not be read and the ledger would go.
  assert.strictEqual(c({ runDirNames: [CITED_2767, OWN_3315], runFinished: (n) => n !== CITED_2767 }), 'run-live', 'live heading run + finished filename run');
  // every -> some mutation: one finished filename run would hide the live one.
  assert.strictEqual(c({ runDirNames: [OWN_3315, OWN_3315_B], runFinished: (n) => n === OWN_3315 }), 'run-live', 'two filename runs, one live');
  assert.strictEqual(c({ runDirNames: [CITED_2767, OWN_3315, OWN_3315_B], runFinished: () => true }), null, 'all finished');
});

test('saveOpenRows: a write that fails after the file was created removes the truncated copy; a copy that was already there is never removed', () => {
  const root = scratchDir('ledger-residue-save-fail-');
  const text = openLedger();
  const dir = makeRun(root, RUN, { status: null });
  const realWrite = fs.writeFileSync;
  // A failure mid-write: part of the bytes land, then the call throws.
  fs.writeFileSync = (target, data, opts) => {
    realWrite(target, String(data).slice(0, 10), typeof target === 'string' ? opts : undefined);
    throw Object.assign(new Error('ENOSPC: injected'), { code: 'ENOSPC' });
  };
  let r;
  try { r = saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [dir] }); } finally { fs.writeFileSync = realWrite; }
  assert.deepStrictEqual(r, { ok: false, reason: 'write-failed' });
  assert.ok(!fs.existsSync(path.join(dir, 'ledger.md')), 'no truncated ledger.md left for a reader to resolve first');
  // The same call with the destination raced into existence: the open fails, creating nothing, and the other file stays.
  const raced = path.join(dir, 'ledger.md');
  const realOpen = fs.openSync;
  fs.openSync = (p, flags, ...rest) => {
    if (p === raced && flags === 'wx') { realWrite(raced, 'someone else\n'); const e = new Error('EEXIST: injected'); e.code = 'EEXIST'; throw e; }
    return realOpen(p, flags, ...rest);
  };
  try { r = saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [dir] }); } finally { fs.openSync = realOpen; }
  assert.deepStrictEqual(r, { ok: false, reason: 'write-failed' });
  assert.strictEqual(fs.readFileSync(raced, 'utf8'), 'someone else\n');
});

test('saveOpenRows: writes ledger.md when absent, the ledger basename when a different ledger.md is there, never overwrites', () => {
  const root = scratchDir('ledger-residue-save-');
  const text = openLedger();
  const dir = makeRun(root, RUN, { status: null });
  assert.deepStrictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [dir] }), { ok: true, dest: path.join(dir, 'ledger.md') });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'ledger.md'), 'utf8'), text, 'byte-identical');
  // identical bytes already there: ok, no write
  const before = fs.statSync(path.join(dir, 'ledger.md')).mtimeMs;
  assert.deepStrictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [dir] }), { ok: true, dest: path.join(dir, 'ledger.md') });
  assert.strictEqual(fs.statSync(path.join(dir, 'ledger.md')).mtimeMs, before);
  // a different ledger.md: the basename copy
  const other = openLedger('# Open Items — #3946 other');
  const r = saveOpenRows({ root, ledgerPath: RUN_LEDGER, text: other, dirs: [dir] });
  assert.deepStrictEqual(r, { ok: true, dest: path.join(dir, '2026-10-20-finished-ledger.md') });
  assert.strictEqual(fs.readFileSync(r.dest, 'utf8'), other);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'ledger.md'), 'utf8'), text, 'the existing ledger.md is untouched');
  // the same again: ok, no write; a third, different version: refused, nothing replaced
  assert.strictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text: other, dirs: [dir] }).ok, true);
  const third = saveOpenRows({ root, ledgerPath: RUN_LEDGER, text: openLedger('# Open Items — #3946 third'), dirs: [dir] });
  assert.strictEqual(third.ok, false);
  assert.strictEqual(fs.readFileSync(r.dest, 'utf8'), other);
});

test('saveOpenRows: a directory outside {root}/.claude-tweaks/pipelines/ is never written (sibling prefix, the directory itself, a ..-escape)', () => {
  const root = scratchDir('ledger-residue-save-outside-');
  const evil = path.join(root, '.claude-tweaks', 'pipelines-evil', RUN);
  fs.mkdirSync(evil, { recursive: true });
  fs.mkdirSync(pipelinesOf(root), { recursive: true });
  const escape = path.join(pipelinesOf(root), '..', 'elsewhere');
  fs.mkdirSync(escape, { recursive: true });
  for (const d of [evil, pipelinesOf(root), escape]) {
    assert.deepStrictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text: openLedger(), dirs: [d] }), { ok: false, reason: 'no-run-dir' }, d);
  }
  const gone = path.join(pipelinesOf(root), RUN);
  assert.deepStrictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text: openLedger(), dirs: [gone] }), { ok: false, reason: 'run-dir-missing' }, 'an absent run directory is named, and never created');
  assert.ok(!fs.existsSync(gone));
  assert.ok(!fs.existsSync(path.join(evil, 'ledger.md')));
  assert.ok(!fs.existsSync(path.join(escape, 'ledger.md')));
});

// A tracked shell: only `work/` content, as a clone of the repo has for a run it never held.
function makeShell(root, name, { archived = false } = {}) {
  const dir = archived ? path.join(pipelinesOf(root), 'archive', name) : path.join(pipelinesOf(root), name);
  fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'work', '1-spec.md'), '# spec\n');
  return dir;
}

test('saveOpenRows: the first directory in preference order receives the copy; a missing or out-of-tree directory is refused', () => {
  const root = scratchDir('ledger-residue-save-newest-');
  const older = makeRun(root, '2026-10-01T000000-spec-3946', { archived: true });
  const newer = makeRun(root, '2026-10-02T000000-spec-3946', { archived: true });
  const text = openLedger();
  const r = saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [newer, older] });
  assert.strictEqual(r.dest, path.join(newer, 'ledger.md'));
  assert.ok(!fs.existsSync(path.join(older, 'ledger.md')));
  assert.strictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [path.join(pipelinesOf(root), 'gone')] }).ok, false);
  assert.strictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [os.tmpdir()] }).ok, false);
  assert.strictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [] }).ok, false);
});

// Merges a removal branch into origin's main from the clone, as the removal PR's merge would.
function mergeRemoval(dir, branch) {
  git(dir, 'fetch', 'origin');
  git(dir, 'merge', '--no-edit', '--no-ff', `origin/${branch}`);
  git(dir, 'push', 'origin', 'main');
}

function tipFiles(origin) {
  return git(origin, 'ls-tree', '-r', '--name-only', 'main').split('\n').filter(Boolean);
}

test('AC2.1: an open-row ledger whose only run is archived is removed — rows saved to the archived dir, PR opened, none left after the merge', () => {
  // The shape of spec-3946-3949-3816-3950: archived, no console.json, open rows on the ledger.
  const NAME = '2026-10-20T000000-spec-3946-3949-3816-3950';
  const { dir, origin } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger('# Open Items — #3946, #3949, #3816, #3950') } });
  const archivedDir = makeRun(dir, NAME, { archived: true });
  const createPr = makeCreatePr();
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr });
  const branch = removalBranchName([RUN_LEDGER]);
  assert.deepStrictEqual(r.entries.map((e) => [e.path, e.action, e.reason]), [[RUN_LEDGER, 'pr-opened', 'removal-pr-opened']]);
  assert.strictEqual(fs.readFileSync(path.join(archivedDir, 'ledger.md'), 'utf8'), openLedger('# Open Items — #3946, #3949, #3816, #3950'));
  assert.ok(!git(origin, 'ls-tree', '-r', '--name-only', branch).split('\n').includes(RUN_LEDGER));
  mergeRemoval(dir, branch);
  assert.deepStrictEqual(tipFiles(origin).filter((f) => /^docs\/plans\/.*-ledger\.md$/.test(f)), []);
});

test('AC2.1: end to end for a finished non-archived run (clean) and a dead one; a live or unknown one keeps the ledger', () => {
  for (const [label, makeIt, removed] of [
    ['clean', (d) => makeRun(d, RUN), true],
    ['running, unknown', (d) => makeRun(d, RUN, { status: 'running' }), false],
    ['no run-state', (d) => makeRun(d, RUN, { status: null }), false],
    ['dead (legacy witness: no owner, no worktree, silent events.jsonl)', (d) => {
      const runDir = makeRun(d, RUN, { status: 'running' });
      fs.writeFileSync(path.join(runDir, 'events.jsonl'), '');
      return runDir;
    }, true],
  ]) {
    const { dir } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger() } });
    const runDir = makeIt(dir);
    const createPr = makeCreatePr();
    const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr });
    assert.strictEqual(r.entries[0].reason, removed ? 'removal-pr-opened' : 'run-live', label);
    assert.strictEqual(fs.existsSync(path.join(runDir, 'ledger.md')), removed, `${label}: rows saved only when proposed`);
    assert.strictEqual(createPr.calls.length, removed ? 1 : 0, label);
  }
});

test('AC2.1: an open-row ledger with no run directory, or with an unreadable archived listing, is kept as ledger-has-open-rows', () => {
  const { dir, origin } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger() } });
  const kept = (extra) => ledgerResidue({
    cwd: dir, integration: 'main', listOpenRecords: noRecords, listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'), ...extra,
  });
  assert.deepStrictEqual(kept({}).entries, [{ path: RUN_LEDGER, kind: 'ledger', action: 'skip', reason: 'ledger-has-open-rows' }]);
  assert.deepStrictEqual(kept({ listRunDirs: () => [RUN], listArchivedRunDirs: () => null, runFinished: () => true }).entries.map((e) => e.reason), ['ledger-has-open-rows']);
  assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
});

test('an unsaveable ledger is skipped as open-rows-not-saved and nothing is pushed; the other ledger still goes', () => {
  const OTHER = 'docs/plans/2026-10-21-other-ledger.md';
  const { dir, origin } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger(), [OTHER]: ledgerText({ heading: '# Open Items — #14' }) } });
  const runDir = makeRun(dir, RUN, { archived: true });
  // Two different copies already there: neither name is free.
  fs.writeFileSync(path.join(runDir, 'ledger.md'), 'someone else\n');
  fs.writeFileSync(path.join(runDir, path.posix.basename(RUN_LEDGER)), 'someone else too\n');
  const createPr = makeCreatePr();
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr });
  assert.deepStrictEqual(r.entries.map((e) => [e.path, e.reason]), [[RUN_LEDGER, 'open-rows-not-saved'], [OTHER, 'removal-pr-opened']]);
  assert.strictEqual(createPr.calls[0].head, removalBranchName([OTHER]));
  assert.strictEqual(fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8'), 'someone else\n');
  assert.ok(git(origin, 'ls-tree', '-r', '--name-only', removalBranchName([OTHER])).split('\n').includes(RUN_LEDGER), 'the unsaved ledger stays');
  assert.ok(!QUIET_SKIP_REASONS.has('open-rows-not-saved'));
});

test('an unwritable run directory skips the ledger as open-rows-not-saved and pushes nothing', chmodDenialSkip('root ignores mode bits'), () => {
  const { dir, origin } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger() } });
  const runDir = makeRun(dir, RUN, { archived: true });
  fs.chmodSync(runDir, 0o555);
  try {
    const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr: mustNotCall('createPr') });
    assert.deepStrictEqual(r.entries, [{ path: RUN_LEDGER, kind: 'ledger', action: 'skip', reason: 'open-rows-not-saved' }]);
    assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
  } finally {
    fs.chmodSync(runDir, 0o755); // root-safe
  }
});

test('dry-run saves nothing; an already-open removal PR saves nothing', () => {
  const { dir } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger() } });
  const runDir = makeRun(dir, RUN, { archived: true });
  const contents = fs.readdirSync(runDir).sort();
  const dry = ledgerResidue({ cwd: dir, integration: 'main', dryRun: true, listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr: mustNotCall('createPr') });
  assert.deepStrictEqual(dry.entries.map((e) => e.reason), ['dry-run']);
  assert.deepStrictEqual(fs.readdirSync(runDir).sort(), contents);
  const open = ledgerResidue({
    cwd: dir, integration: 'main', listOpenRecords: noRecords, listRemovalPrs: () => [pr(5, 'OPEN', [RUN_LEDGER])], refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(open.entries.map((e) => [e.reason, e.prNumber]), [['removal-pr-open', 5]]);
  assert.deepStrictEqual(fs.readdirSync(runDir).sort(), contents);
});

test('run liveness is asked once per run directory per pass, only for an attributed non-archived directory', () => {
  const A2 = 'docs/plans/2026-10-21-second-ledger.md';
  const { dir } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger(), [A2]: openLedger('# Open Items — #3946 again') } });
  const asked = [];
  makeRun(dir, RUN, { status: null });
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr: makeCreatePr(),
    listRunDirs: () => [RUN, '2026-10-20T000001-record-55'], listArchivedRunDirs: () => [],
    runFinished: (root, name) => { asked.push(name); return true; },
  });
  assert.deepStrictEqual(asked, [RUN]);
  assert.deepStrictEqual(r.entries.map((e) => e.reason), ['removal-pr-opened', 'removal-pr-opened']);
});

test('a deferred row with nothing staged blocks like an open row: saved with a finished run, kept with none', () => {
  const text = ledgerText({ heading: '# Open Items — #3946', rows: [['1', 'build', 'later', 'deferred', '—']] });
  assert.strictEqual(require('../../../plugin/bin/lib/wrap-up/ledger-delete').blockingRows(text, { excludeRecords: [] }), 1, 'the row blocks');
  // Every caller states the run's own records: leaving them out is an error, never a silent [].
  assert.throws(() => require('../../../plugin/bin/lib/wrap-up/ledger-delete').blockingRows(text), /excludeRecords .* is required/);
  const { dir } = makeRepo({ ledgers: { [RUN_LEDGER]: text } });
  const runDir = makeRun(dir, RUN, { archived: true });
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr: makeCreatePr() });
  assert.deepStrictEqual(r.entries.map((e) => e.reason), ['removal-pr-opened']);
  assert.strictEqual(fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8'), text);
  // No run directory at all: nowhere to save the row, so the ledger stays.
  const bare = makeRepo({ ledgers: { [RUN_LEDGER]: text } });
  const r2 = ledgerResidue({
    cwd: bare.dir, integration: 'main', listRemovalPrs: mustNotCall('listRemovalPrs'), listOpenRecords: noRecords, refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r2.entries.map((e) => e.reason), ['ledger-has-open-rows']);
});

// delete-ledger counts a deferral naming only the run's own record as blocking (excludeRecords), so residue must too:
// once the merge closes that record, nothing else carries the row, and removing the ledger unsaved loses it.
test('a deferred row naming only its own run\'s record blocks: saved before removal, live or archived, and tidy agrees', () => {
  const NAME = '2026-12-02T180940-spec-3898-5637';
  const FILE = 'docs/plans/2026-12-02-spec-3898-ledger.md';
  const withResolution = (resolution) => ledgerText({
    heading: '# Open Items — #3898', rows: [['1', 'review', 'later', 'deferred', resolution], ['2', 'build', 'thing', 'fixed', 'done']],
  });
  const own = withResolution('follow-up in #5637');
  for (const archived of [false, true]) {
    const { dir } = makeRepo({ ledgers: { [FILE]: own } });
    const runDir = makeRun(dir, NAME, { archived });
    const createPr = makeCreatePr();
    const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr });
    assert.deepStrictEqual(r.entries.map((e) => e.reason), ['removal-pr-opened'], `archived: ${archived}`);
    assert.strictEqual(fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8'), own, `archived: ${archived}: the row is saved first`);
    assert.ok(createPr.calls[0].body.includes(`\`${FILE}\` — 1 open row(s) saved to ${NAME}`), createPr.calls[0].body);
    const [entry] = classifyLocalLedgers({ root: dir, runRoot: dir, listOpenRecords: noRecords });
    assert.deepStrictEqual([entry.reason, entry.rows, entry.dirs], [null, 1, [runDir]], `archived: ${archived}: tidy saves it too`);
  }
  // A deferral another record carries is settled: nothing blocks, so nothing is saved.
  const { dir } = makeRepo({ ledgers: { [FILE]: withResolution('follow-up in #77') } });
  const runDir = makeRun(dir, NAME);
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr: makeCreatePr() });
  assert.deepStrictEqual(r.entries.map((e) => e.reason), ['removal-pr-opened']);
  assert.ok(!fs.existsSync(path.join(runDir, 'ledger.md')));
});

test('the removal PR body carries both markers and one path per bullet, with a saved-rows suffix; bodyLedgerPaths still reads it', () => {
  const PLAIN = 'docs/plans/2026-10-21-plain-ledger.md';
  const { dir } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger(), [PLAIN]: ledgerText({ heading: '# Open Items — #14' }) } });
  makeRun(dir, RUN, { archived: true });
  const createPr = makeCreatePr();
  ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr });
  const body = createPr.calls[0].body;
  assert.ok(body.includes(LEDGER_RESIDUE_MARKER) && body.includes('<!-- tidy-housekeeping-pr -->'));
  const bullets = body.split('\n').filter((l) => l.startsWith('- '));
  assert.deepStrictEqual(bullets, [`- \`${RUN_LEDGER}\` — 2 open row(s) saved to ${RUN}`, `- \`${PLAIN}\``]);
  assert.ok(!/were saved|saved into its run directory first/.test(body), 'the sentence never claims every ledger had rows saved');
  // A merged PR with this body still names both paths, so a still-present one reads removal-merged-but-present.
  const parted = partitionByRemovalPrs([PLAIN, RUN_LEDGER], [{ number: 9, state: 'MERGED', headRefName: 'build/ledger-residue-x', body }]);
  assert.deepStrictEqual(parted.skips.map((s) => [s.path, s.reason]), [[PLAIN, 'removal-merged-but-present'], [RUN_LEDGER, 'removal-merged-but-present']]);
});

test('AC1.1: a parked PR that carried its ledger to the tip leaves none after the close-out reconcile and its removal merge', () => {
  const { dir, origin } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger() } });
  makeRun(dir, RUN); // the parked run's close-out left its run-state `clean`
  const createPr = makeCreatePr();
  const r = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr });
  assert.strictEqual(r.entries[0].reason, 'removal-pr-opened');
  mergeRemoval(dir, createPr.calls[0].head);
  assert.deepStrictEqual(tipFiles(origin).filter((f) => /-ledger\.md$/.test(f)), []);
  const again = ledgerResidue({ cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr: mustNotCall('createPr') });
  assert.deepStrictEqual(again.entries, []);
});

test('AC1.2: the same path with every attributed run unfinished keeps the ledger run-live', () => {
  const { dir, origin } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger() } });
  makeRun(dir, RUN);
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr: mustNotCall('createPr'), runFinished: () => false,
  });
  assert.deepStrictEqual(r.entries.map((e) => e.reason), ['run-live']);
  assert.ok(tipFiles(origin).includes(RUN_LEDGER));
});

test('classifyLocalLedgers: the working tree\'s docs/plans ledgers through the same classifier, sorted, reason null = removable', () => {
  const root = scratchDir('ledger-residue-local-ledgers-');
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(root, 'docs', 'plans', name), text);
  put('b-ledger.md', openLedger());
  put('a-ledger.md', ledgerText({ heading: '# Open Items — #14' }));
  put('c-ledger.md', '# not a ledger\n');
  put('keep.html', '<p/>');
  makeRun(root, RUN, { archived: true });
  const local = (extra) => classifyLocalLedgers({ root, runRoot: root, listOpenRecords: noRecords, ...extra });
  assert.deepStrictEqual(local(), [
    { path: 'docs/plans/a-ledger.md', reason: null },
    // the removable open-row ledger carries its save targets (absolute, preference order) and its row count
    { path: 'docs/plans/b-ledger.md', reason: null, rows: 2, dirs: [path.join(pipelinesOf(root), 'archive', RUN)], runRoot: root },
    { path: 'docs/plans/c-ledger.md', reason: 'not-a-ledger' },
  ]);
  assert.deepStrictEqual(classifyLocalLedgers({ root: scratchDir('ledger-residue-local-none-'), runRoot: root, listOpenRecords: noRecords }), []);
  const refd = local({ listOpenRecords: () => [{ number: 3, body: 'see a-ledger.md', labels: [] }] });
  assert.deepStrictEqual(refd[0], { path: 'docs/plans/a-ledger.md', reason: 'referenced-by-open-record', records: [3] });
});

test('classifyLocalLedgers: an unreadable docs/plans is reported (not "no ledgers"), and an unresolvable run root keeps every ledger', () => {
  const root = scratchDir('ledger-residue-local-bad-');
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'plans'), 'not a directory');
  const bad = classifyLocalLedgers({ root, runRoot: root, listOpenRecords: noRecords });
  assert.strictEqual(bad.length, 1);
  assert.ok(bad[0].reason, 'a non-null reason keeps it');
  // No .git anywhere above a scratch dir: the main checkout cannot be resolved, so nothing is judged removable.
  const plain = scratchDir('ledger-residue-local-noroot-');
  fs.mkdirSync(path.join(plain, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(plain, 'docs', 'plans', 'a-ledger.md'), ledgerText({ heading: '# Open Items — #14' }));
  const kept = classifyLocalLedgers({ root: plain, listOpenRecords: noRecords });
  assert.deepStrictEqual(kept.map((e) => e.path), ['docs/plans/a-ledger.md']);
  assert.ok(kept.every((e) => e.reason), 'every ledger is kept when the run root is unknown');
});

test('classifyLocalLedgers inside a linked worktree reads run directories from the main checkout: a live run keeps its ledger', () => {
  const { dir: main } = makeRepo({ ledgers: {} });
  const wt = path.join(scratchDir('ledger-residue-wt-parent-'), 'linked');
  git(main, 'worktree', 'add', '-b', 'wt-branch', wt);
  fs.mkdirSync(path.join(wt, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'docs', 'plans', 'live-ledger.md'), openLedger());
  fs.writeFileSync(path.join(wt, 'docs', 'plans', 'done-ledger.md'), openLedger('# Open Items — #4001'));
  makeRun(main, RUN, { status: 'running' }); // live, in the MAIN checkout only (gitignored there, absent in the worktree)
  const finished = makeRun(main, '2026-10-21T000000-record-4001', {});
  const local = classifyLocalLedgers({ root: wt, listOpenRecords: noRecords });
  assert.deepStrictEqual(local.map((e) => [e.path, e.reason]), [['docs/plans/done-ledger.md', null], ['docs/plans/live-ledger.md', 'run-live']]);
  assert.deepStrictEqual(local[0].dirs, [fs.realpathSync(finished)]);
  assert.ok(!fs.existsSync(path.join(wt, '.claude-tweaks', 'pipelines')), 'nothing was looked up in the worktree');
  // The entry names the run root it resolved, so a caller saves through it: the linked worktree as `root` has no run directories.
  assert.strictEqual(fs.realpathSync(local[0].runRoot), fs.realpathSync(main));
  const rows = openLedger('# Open Items — #4001');
  assert.deepStrictEqual(saveOpenRows({ root: wt, ledgerPath: local[0].path, text: rows, dirs: local[0].dirs }), { ok: false, reason: 'no-run-dir' });
  const saved = saveOpenRows({ root: local[0].runRoot, ledgerPath: local[0].path, text: rows, dirs: local[0].dirs });
  assert.deepStrictEqual(saved, { ok: true, dest: path.join(local[0].dirs[0], 'ledger.md') });
  assert.strictEqual(fs.readFileSync(path.join(finished, 'ledger.md'), 'utf8'), rows);
  assert.strictEqual(local[1].runRoot, undefined, 'a kept ledger carries no save target');
});

test('runFinished: an archive twin is judged against the live directory\'s own state — bare existence only counts when no live directory exists', () => {
  const root = scratchDir('ledger-residue-twin-');
  const live = (name, status) => makeRun(root, name, { status });
  const twin = (name, status) => makeRun(root, name, { archived: true, status });
  // archiveRunDir creates the twin first and a failed attempt leaves it empty: the live run is not finished.
  live('2026-11-22T104903-record-6001', 'running');
  twin('2026-11-22T104903-record-6001', null);
  assert.strictEqual(runFinished(root, '2026-11-22T104903-record-6001'), false, 'running + empty twin');
  // A fresh `archiving` claim in the twin is an archive in progress, not a finished run.
  live('2026-11-17T181818-spec-5408-5722', 'interrupted');
  twin('2026-11-17T181818-spec-5408-5722', 'archiving');
  assert.strictEqual(runFinished(root, '2026-11-17T181818-spec-5408-5722'), false, 'interrupted + archiving twin');
  // A live directory with no run-state that is not a tracked shell is not finished either.
  makeRun(root, 'stateless', { status: null });
  fs.writeFileSync(path.join(pipelinesOf(root), 'stateless', 'decisions.md'), '# d\n');
  twin('stateless', 'clean');
  assert.strictEqual(runFinished(root, 'stateless'), false, 'live dir with content and no run-state, clean twin');
  // The one split state that counts: a tracked shell live, its twin clean.
  makeShell(root, 'split');
  twin('split', 'clean');
  assert.strictEqual(runFinished(root, 'split'), true, 'tracked shell + clean twin');
  makeShell(root, 'split-empty-twin');
  twin('split-empty-twin', null);
  assert.strictEqual(runFinished(root, 'split-empty-twin'), false, 'tracked shell + twin with no clean state');
  // A twin with a run-state that is not `clean` (an archive in progress) is no proof either.
  makeShell(root, 'split-archiving');
  twin('split-archiving', 'archiving');
  assert.strictEqual(runFinished(root, 'split-archiving'), false, 'tracked shell + archiving twin');
  // Bare existence counts only when there is no live directory at all.
  twin('gone', null);
  assert.strictEqual(runFinished(root, 'gone'), true);
  // The live directory's own clean state wins whatever the twin holds.
  live('own-clean', 'clean');
  twin('own-clean', 'archiving');
  assert.strictEqual(runFinished(root, 'own-clean'), true);
});

test('a tracked-shell archive directory is not an attributed run: the ledger stays and nothing is saved or pushed', () => {
  // Every clone carries archive/*/work/*-spec.md for runs it never held; saving ledger.md there is gitignored.
  const { dir, origin } = makeRepo({ ledgers: { [RUN_LEDGER]: openLedger() } });
  const shell = makeShell(dir, RUN, { archived: true });
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listOpenRecords: noRecords, listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r.entries, [{ path: RUN_LEDGER, kind: 'ledger', action: 'skip', reason: 'ledger-has-open-rows' }]);
  assert.deepStrictEqual(fs.readdirSync(shell), ['work']);
  assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
  // The same directory with real content (a run-state) qualifies.
  fs.writeFileSync(path.join(shell, 'run-state.json'), JSON.stringify({ status: 'clean' }));
  const ok = ledgerResidue({ cwd: dir, integration: 'main', listOpenRecords: noRecords, listRemovalPrs: noPrs, refExists: () => false, createPr: makeCreatePr() });
  assert.deepStrictEqual(ok.entries.map((e) => e.reason), ['removal-pr-opened']);
});

test('saveOpenRows refuses a tracked shell and prefers the directory holding the run\'s state only among that run\'s own directories', () => {
  const root = scratchDir('ledger-residue-save-shell-');
  const text = openLedger();
  const shellOnly = makeShell(root, '2026-10-20T000000-spec-1', { archived: true });
  assert.strictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [shellOnly] }).ok, false);
  assert.ok(!fs.existsSync(path.join(shellOnly, 'ledger.md')), 'nothing written into the shell');
  // A tie between a live directory and its archive twin: the live one is a tracked shell, so the twin holding the state gets it.
  const name = '2026-10-20T000000-spec-3946';
  const liveShell = makeShell(root, name);
  const twin = makeRun(root, name, { archived: true });
  const r = saveOpenRows({ root, ledgerPath: RUN_LEDGER, text, dirs: [liveShell, twin] });
  assert.strictEqual(r.dest, path.join(twin, 'ledger.md'));
  assert.ok(!fs.existsSync(path.join(liveShell, 'ledger.md')), 'ledger.md in a live shell would hide the pending tracked move');
  // The same run, live and archived, neither a shell: the state preference breaks that tie.
  const tie = path.join(pipelinesOf(root), '2026-10-23T000000-spec-3946');
  fs.mkdirSync(tie);
  fs.writeFileSync(path.join(tie, 'decisions.md'), '# d\n');
  const tieTwin = makeRun(root, '2026-10-23T000000-spec-3946', { archived: true });
  assert.strictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text: openLedger('# Open Items — #3946 t'), dirs: [tie, tieTwin] }).dest, path.join(tieTwin, 'ledger.md'));
  assert.ok(!fs.existsSync(path.join(tie, 'ledger.md')));
  // Two different runs: the state preference never overrides the run choice — the first in preference order wins.
  const bare = path.join(pipelinesOf(root), '2026-10-22T000000-spec-3946');
  fs.mkdirSync(bare);
  const stateful = makeRun(root, '2026-10-21T000000-spec-3946', { archived: true });
  assert.strictEqual(saveOpenRows({ root, ledgerPath: RUN_LEDGER, text: openLedger('# Open Items — #3946 x'), dirs: [bare, stateful] }).dest, path.join(bare, 'ledger.md'));
  assert.ok(!fs.existsSync(path.join(stateful, 'ledger.md')), 'the other run is untouched');
});

test('attribution also reads the filename\'s number tokens: a heading citation alone neither blocks nor picks the save directory', () => {
  const FILE = 'docs/plans/2026-10-22-windows-path-producers-3315-ledger.md';
  const text = openLedger('# Open Items — found by the #2767 class map');
  const CITED = '2026-10-16T195708-spec-2767';
  const OWN = '2026-10-22T000000-record-3315';
  const { dir } = makeRepo({ ledgers: { [FILE]: text } });
  const cited = makeRun(dir, CITED, { archived: true });
  const own = makeRun(dir, OWN, { archived: true });
  const run = (extra) => ledgerResidue({
    cwd: dir, integration: 'main', listRemovalPrs: noPrs, listOpenRecords: noRecords, refExists: () => false, createPr: makeCreatePr(), ...extra,
  });
  const r = run({});
  assert.deepStrictEqual(r.entries.map((e) => e.reason), ['removal-pr-opened']);
  assert.ok(fs.existsSync(path.join(own, 'ledger.md')), 'the filename-matched run receives the rows');
  assert.ok(!fs.existsSync(path.join(cited, 'ledger.md')));
  // Any live match on either keeps the ledger: the filename's run is live, the heading's is finished.
  const { dir: dir2 } = makeRepo({ ledgers: { [FILE]: text } });
  makeRun(dir2, CITED, { archived: true });
  makeRun(dir2, OWN, { status: 'running' });
  assert.deepStrictEqual(ledgerResidue({
    cwd: dir2, integration: 'main', listRemovalPrs: mustNotCall('listRemovalPrs'), listOpenRecords: noRecords, refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  }).entries.map((e) => e.reason), ['run-live']);
  // ...and the heading's run live, the filename's finished.
  const { dir: dir3 } = makeRepo({ ledgers: { [FILE]: text } });
  makeRun(dir3, CITED, { status: 'running' });
  makeRun(dir3, OWN, { archived: true });
  assert.deepStrictEqual(ledgerResidue({
    cwd: dir3, integration: 'main', listRemovalPrs: mustNotCall('listRemovalPrs'), listOpenRecords: noRecords, refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  }).entries.map((e) => e.reason), ['run-live']);
});

test('a heading citation alone keeps the ledger: no run of the filename\'s number means nowhere to save, and nothing is written or pushed', () => {
  const { dir, origin } = makeRepo({ ledgers: { [FILE_3315]: openLedger('# Open Items — found by the #2767 class map') } });
  const cited = makeRun(dir, CITED_2767, { archived: true });
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listOpenRecords: noRecords, listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r.entries, [{ path: FILE_3315, kind: 'ledger', action: 'skip', reason: 'ledger-has-open-rows' }]);
  assert.ok(!fs.existsSync(path.join(cited, 'ledger.md')), 'run 3315\'s rows never go into run 2767\'s directory');
  assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
});

test('the save targets are the filename\'s runs only, newest name first across live and archived directories', () => {
  const root = scratchDir('ledger-residue-save-order-');
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'plans', path.posix.basename(FILE_3315)), openLedger('# Open Items — #2767, #3315'));
  const oldArchived = makeRun(root, '2026-10-01T000000-record-3315', { archived: true });
  const newArchived = makeRun(root, '2026-10-05T000000-record-3315', { archived: true });
  const middleLive = makeRun(root, '2026-10-03T000000-record-3315');
  makeRun(root, '2026-10-30T000000-spec-2767', { archived: true }); // the heading's runs, newest of all
  makeRun(root, '2026-10-31T000000-spec-2767');
  const [entry] = classifyLocalLedgers({ root, runRoot: root, listOpenRecords: noRecords });
  assert.strictEqual(entry.reason, null);
  assert.deepStrictEqual(entry.dirs, [newArchived, middleLive, oldArchived]);
});

// #5637: a number token in the filename that is not a record number (`phase-2-…`) is ignored unless the heading cites it.
test('a filename number shorter than 3 digits is the ledger\'s own only when its heading cites it as #N', () => {
  const FILE = 'docs/plans/2026-10-22-phase-2-foo-ledger.md';
  const { dir, origin } = makeRepo({ ledgers: { [FILE]: openLedger('# Open Items — #9001') } });
  const unrelated = makeRun(dir, '2026-10-22T000000-record-5000-2', { archived: true });
  const r = ledgerResidue({
    cwd: dir, integration: 'main', listOpenRecords: noRecords, listRemovalPrs: mustNotCall('listRemovalPrs'), refExists: mustNotCall('refExists'), createPr: mustNotCall('createPr'),
  });
  assert.deepStrictEqual(r.entries, [{ path: FILE, kind: 'ledger', action: 'skip', reason: 'ledger-has-open-rows' }]);
  assert.ok(!fs.existsSync(path.join(unrelated, 'ledger.md')), 'the rows never go into an unrelated run\'s directory');
  assert.deepStrictEqual(originRefs(origin), ['refs/heads/main']);
  // The ignored token leaves the heading rule: a run the heading cites is that ledger's run.
  const root = scratchDir('ledger-residue-short-token-');
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, FILE), openLedger('# Open Items — #9001'));
  const cited = makeRun(root, '2026-10-22T000000-record-9001', { archived: true });
  makeRun(root, '2026-10-23T000000-record-5000-2', { archived: true });
  const [entry] = classifyLocalLedgers({ root, runRoot: root, listOpenRecords: noRecords });
  assert.deepStrictEqual([entry.reason, entry.dirs], [null, [cited]]);
});

test('a genuine short filename number still matches its run when the heading cites it', () => {
  const FILE = 'docs/plans/2026-10-22-foo-12-ledger.md';
  const root = scratchDir('ledger-residue-short-token-cited-');
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, FILE), openLedger('# Open Items — #12, #9001'));
  const own = makeRun(root, '2026-10-01T000000-record-12', { archived: true });
  makeRun(root, '2026-10-30T000000-record-9001', { archived: true });
  const [entry] = classifyLocalLedgers({ root, runRoot: root, listOpenRecords: noRecords });
  assert.deepStrictEqual([entry.reason, entry.dirs], [null, [own]], 'the filename\'s run alone receives the rows, not the heading\'s newer one');
});

test('a filename with only ignored number tokens and no heading citation never matches a run by slug', () => {
  const FILE = 'docs/plans/2026-10-22-spec-5-ledger.md';
  const root = scratchDir('ledger-residue-short-token-slug-');
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, FILE), openLedger('# Open Items — legacy title'));
  const unrelated = makeRun(root, '2026-10-22T000000-spec-57', { archived: true });
  const [entry] = classifyLocalLedgers({ root, runRoot: root, listOpenRecords: noRecords });
  assert.strictEqual(entry.reason, 'ledger-has-open-rows', '`spec-5` is a substring of `spec-57`, not its name');
  assert.ok(!fs.existsSync(path.join(unrelated, 'ledger.md')));
});

test('a deferred-unstaged ledger is judged on blocking rows: classifier keeps it without a run directory', () => {
  const text = ledgerText({ heading: '# Open Items — #9001', rows: [['1', 'build', 'later', 'deferred', '—']] });
  const p = 'docs/plans/2026-10-22-x-ledger.md';
  const base = { path: p, text, runDirNames: [], loadOpenRecords: () => [] };
  assert.strictEqual(classifyLedgerCandidate({ ...base, archivedRunDirNames: [], runFinished: () => true }), 'ledger-has-open-rows');
  assert.strictEqual(classifyLedgerCandidate({ ...base, archivedRunDirNames: ['2026-10-22T000000-record-9001'], runFinished: () => true }), null);
  assert.strictEqual(classifyLedgerCandidate(base), null, 'without runFinished the older rule holds');
});

// #5637: a ledger an open record cites is proposed for deletion by tidy (with Close rows), so its open rows need
// a save target exactly as a removable one's do. ledgerResidue itself never removes it.
test('classifyLocalLedgers: a referenced-by-open-record ledger with open rows carries rows, dirs and runRoot; one without rows carries none', () => {
  const root = scratchDir('ledger-residue-local-referenced-');
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(root, 'docs', 'plans', name), text);
  put('2026-10-20-cited-3946-ledger.md', openLedger());
  put('2026-10-20-cited-settled-ledger.md', ledgerText({ heading: '# Open Items — #14' }));
  const finished = makeRun(root, RUN, { archived: true });
  const cite = (n) => [{ number: n, body: 'see 2026-10-20-cited-3946-ledger.md and cited-settled-ledger.md', labels: [] }];
  const [withRows, settled] = classifyLocalLedgers({ root, runRoot: root, listOpenRecords: () => cite(77) });
  assert.deepStrictEqual(withRows, {
    path: 'docs/plans/2026-10-20-cited-3946-ledger.md', reason: 'referenced-by-open-record', records: [77], rows: 2, dirs: [finished], runRoot: root,
  });
  assert.deepStrictEqual(settled, { path: 'docs/plans/2026-10-20-cited-settled-ledger.md', reason: 'referenced-by-open-record', records: [77] });
  // The save target is real: saving through the entry lands the rows in the finished run's directory.
  const saved = saveOpenRows({ root: withRows.runRoot, ledgerPath: withRows.path, text: openLedger(), dirs: withRows.dirs });
  assert.deepStrictEqual(saved, { ok: true, dest: path.join(finished, 'ledger.md') });
});

test('classifyLocalLedgers: a cited ledger with open rows and no run of its own is kept as ledger-has-open-rows — no save target, no Delete', () => {
  const root = scratchDir('ledger-residue-local-referenced-norun-');
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'plans', 'a-ledger.md'), openLedger('# Open Items — #14'));
  const [entry] = classifyLocalLedgers({ root, runRoot: root, listOpenRecords: () => [{ number: 3, body: 'a-ledger.md', labels: [] }] });
  assert.deepStrictEqual(entry, { path: 'docs/plans/a-ledger.md', reason: 'ledger-has-open-rows' });
});
