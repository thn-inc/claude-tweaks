'use strict';
// #4471: checkResumeFreshness and checkPassReentry's parent-liveness check both read the
// resume ladder from run-liveness's resumeVerdict. Feed both the same evidence and assert
// their verdict kinds agree, so a rung dropped from either caller's mapping goes red.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { checkResumeFreshness } = require('../plugin/bin/lib/hooks/resume-freshness');
const { checkPassReentry } = require('../plugin/bin/lib/flow/consolidated-pass');
const { resumeVerdict, runLiveness } = require('../plugin/bin/lib/run-liveness');

const NOW = Date.parse('2026-06-01T12:00:00Z');
const OLD = Date.parse('2026-01-01T00:00:00Z');
const WT = scratchDir('ct-resume-agree-wt-');
const thrower = (message) => () => { throw new Error(message); };

function makeRun(status) {
  const tmp = scratchDir('ct-resume-agree-');
  const runDir = path.join(tmp, '.claude-tweaks', 'pipelines', '2026-08-01T090000-spec-11-12');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'manifest.yml'), [
    'multispec:', '  parent: .claude-tweaks/pipelines/2026-08-01T090000-spec-11-12/', '  specs:',
    '    - id: 11', '      status: complete', '      subdir: spec-11/', '',
  ].join('\n'));
  fs.writeFileSync(path.join(runDir, 'config.yml'), 'mode: auto\n');
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status, sessionId: 'parent', worktree: WT }));
  return runDir;
}

function resumeKind(probes) {
  const r = checkResumeFreshness(makeRun('interrupted'), { sessionId: 'me', now: NOW, probes });
  return r.safe ? 'clear' : r.verdict === 'indeterminate' ? 'indeterminate' : r.verdict;
}

function passKind(probes) {
  const r = checkPassReentry(makeRun('active'), {
    sessionId: 'me',
    deps: { probes, checkBranchLanded: () => ({ landed: false }) },
  });
  if (r.reason === 'eligible') return 'clear';
  assert.equal(r.reason, 'parent-live');
  if (/^worktree lock in-use$/.test(r.detail)) return 'locked';
  if (/^worktree recently committed to$/.test(r.detail)) return 'recent-commit';
  if (/^indeterminate: /.test(r.detail)) return 'indeterminate';
  return `unmapped:${r.detail}`;
}

const rows = [
  ['lock error', { lockInUse: thrower('lock unknown'), lastCommitAt: () => OLD }, 'indeterminate'],
  ['commit error', { lockInUse: () => false, lastCommitAt: thrower('git failed') }, 'indeterminate'],
  ['no-commits', { lockInUse: () => false, lastCommitAt: () => null }, 'indeterminate'],
  ['lock positive', { lockInUse: () => true, lastCommitAt: () => OLD }, 'locked'],
  ['commit positive', { lockInUse: () => false, lastCommitAt: () => Date.now() - 1000 }, 'recent-commit'],
  ['all negative', { lockInUse: () => false, lastCommitAt: () => OLD }, 'clear'],
];

for (const [label, probes, kind] of rows) {
  test(`both callers read ${label} as ${kind}`, () => {
    assert.equal(resumeKind(probes), kind);
    assert.equal(passKind(probes), kind);
  });
}

test('recent-commit carries the commit age on the evidence entry, with no side channel', () => {
  const run = makeRun('interrupted');
  const result = runLiveness(run, { now: NOW, probes: { lockInUse: () => false, lastCommitAt: () => NOW - 5000 } });
  const v = resumeVerdict(result);
  assert.equal(v.kind, 'recent-commit');
  assert.equal(v.commitAgeMs, 5000);
  const r = checkResumeFreshness(run, { sessionId: 'me', now: NOW, probes: { lockInUse: () => false, lastCommitAt: () => NOW - 5000 } });
  assert.equal(r.ageMs, 5000);
});

test('resumeVerdict fails closed on missing evidence', () => {
  assert.equal(resumeVerdict(null).kind, 'indeterminate');
});
