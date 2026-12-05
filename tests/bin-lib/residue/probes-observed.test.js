const { test } = require('node:test');
const assert = require('node:assert');
const { probeSuite, localRunsSkip } = require('../../../plugin/bin/lib/residue/probes/suite');
const { probeRelease } = require('../../../plugin/bin/lib/residue/probes/release');

const SCOPE = { ran: true, reason: null, base: 'a1b2c3d', headBranch: 'worktree-feat', branches: [], worktrees: [] };

test('a failing suite is reported as blast-radius residue', () => {
  const { findings, ran } = probeSuite({ scope: SCOPE, run: () => ({ code: 1, stdout: '# fail 1\nnot ok 3 - heading unique' }) });
  assert.strictEqual(ran, true);
  assert.strictEqual(findings[0].kind, 'suite');
  assert.strictEqual(findings[0].scope, 'blast-radius', 'a red suite at close time is this run\'s own concern regardless of who caused it');
});

test('a suite with more than 5 failing lines signals the cap instead of silently dropping the rest', () => {
  const stdout = ['# fail 8', ...Array.from({ length: 8 }, (_, i) => `not ok ${i + 1} - case ${i + 1}`)].join('\n');
  const { findings } = probeSuite({ scope: SCOPE, run: () => ({ code: 1, stdout }) });
  assert.match(findings[0].evidence, /\(\+3 more\)$/, `expected a +3 more cap signal, got ${JSON.stringify(findings[0].evidence)}`);
});

test('a suite with 5 or fewer failing lines carries no cap signal', () => {
  const stdout = ['# fail 3', 'not ok 1 - a', 'not ok 2 - b', 'not ok 3 - c'].join('\n');
  const { findings } = probeSuite({ scope: SCOPE, run: () => ({ code: 1, stdout }) });
  assert.ok(!findings[0].evidence.includes('more'), `expected no cap signal, got ${JSON.stringify(findings[0].evidence)}`);
});

test('a passing suite produces no findings', () => {
  assert.deepStrictEqual(probeSuite({ scope: SCOPE, run: () => ({ code: 0, stdout: '# pass 8' }) }).findings, []);
});

test('an unrunnable suite does not run, rather than reporting green', () => {
  const r = probeSuite({ scope: SCOPE, run: () => null });
  assert.strictEqual(r.ran, false);
  assert.deepStrictEqual(r.findings, []);
  assert.match(r.reason, /could not run/);
});

test('a timed-out suite does not run, rather than reporting green', () => {
  const r = probeSuite({ scope: SCOPE, run: () => ({ code: null, stdout: '', timedOut: true }) });
  assert.strictEqual(r.ran, false);
  assert.match(r.reason, /timed out/);
});

test('a buffer-overflowed suite run does not run, rather than reporting a fabricated failure', () => {
  const r = probeSuite({ scope: SCOPE, run: () => ({ code: null, stdout: '', bufferOverflowed: true }) });
  assert.strictEqual(r.ran, false);
  assert.deepStrictEqual(r.findings, []);
  assert.match(r.reason, /capture buffer/);
});

// #2257: generalized past the old manifest.name === 'claude-tweaks' gate and
// the current-manifest-version pointwise check — now a bootstrap-anchored
// sweep over every v* tag and CHANGELOG heading, with no manifest.name
// dependency at all. `mockRun(opts)` composes a fake `run(argv)` answering
// the five git calls the probe makes, in argv order: the bootstrap add-commit
// log, the manifest content at that commit, CHANGELOG.md at HEAD, the v*
// tag list, and the remote tag list from ls-remote.
function mockRun({ addLog = 'deadbeef', manifestAtBootstrap = '{".": "1.0.0"}', changelog = '', tags = '', remoteTags = null } = {}) {
  return (argv) => {
    const joined = argv.join(' ');
    if (joined.includes('log --diff-filter=A')) return addLog;
    if (/show \S+:\.release-please-manifest\.json/.test(joined)) return manifestAtBootstrap;
    if (joined.includes('CHANGELOG.md')) return changelog;
    if (joined.includes('tag -l')) return tags;
    if (joined.includes('ls-remote')) return remoteTags;
    return null;
  };
}

test('the release probe declines when .release-please-manifest.json was never bootstrapped', () => {
  const r = probeRelease({ scope: SCOPE, run: mockRun({ addLog: '' }) });
  assert.strictEqual(r.ran, false);
  assert.match(r.reason, /not applicable/);
  assert.match(r.reason, /never added/);
});

test('the release probe declines when the bootstrap manifest carries no single package version', () => {
  const r = probeRelease({ scope: SCOPE, run: mockRun({ manifestAtBootstrap: '{"pkg-a": "1.0.0", "pkg-b": "2.0.0"}' }) });
  assert.strictEqual(r.ran, false);
  assert.match(r.reason, /could not read a single package version/);
});

test('#2257 AC5: the probe runs and produces a meaningful (non-no-op) result on a non-claude-tweaks project — proving the manifest.name gate removal actually generalized it', () => {
  // No `manifest` argument at all — the new probe signature never reads one.
  // A fixture whose CHANGELOG is missing the v2.0.0 tag's heading proves the
  // check actually executed its comparison logic on this project, rather
  // than merely no longer refusing to run.
  const run = mockRun({
    manifestAtBootstrap: '{".": "1.0.0"}',
    changelog: '# Changelog\n\n## v1.0.0 — first\n',
    tags: 'v1.0.0\nv2.0.0\n',
  });
  const { ran, findings } = probeRelease({ scope: SCOPE, run });
  assert.strictEqual(ran, true);
  assert.ok(findings.length > 0, 'expected a real finding, not a no-op result');
  assert.ok(findings.some((f) => f.evidence.includes('v2.0.0')), 'the untagged-heading gap must name the specific version');
});

test('a tag missing its CHANGELOG heading is reported', () => {
  const run = mockRun({ changelog: '# Changelog\n\n## v1.0.0 — old\n', tags: 'v1.0.0\nv1.1.0\n' });
  const { findings } = probeRelease({ scope: SCOPE, run });
  assert.ok(findings.some((f) => f.evidence.includes('CHANGELOG.md') && f.evidence.includes('v1.1.0')), 'the missing changelog entry must be named');
});

test('a CHANGELOG heading missing its tag is reported', () => {
  const run = mockRun({ changelog: '# Changelog\n\n## v1.0.0 — old\n\n## v1.1.0 — untagged\n', tags: 'v1.0.0\n' });
  const { findings } = probeRelease({ scope: SCOPE, run });
  assert.ok(findings.some((f) => f.evidence.includes('no matching v1.1.0 tag')), 'the untagged heading must be named');
});

test('a version before the bootstrap anchor is never flagged, in either direction', () => {
  // Bootstrap anchor is 2.0.0 — a v1.x tag/heading pair with no counterpart
  // predates release-please adoption and must not be reported.
  const run = mockRun({
    manifestAtBootstrap: '{".": "2.0.0"}',
    changelog: '# Changelog\n\n## v1.5.0 — pre-bootstrap, untagged\n\n## v2.0.0 — bootstrap\n',
    tags: 'v2.0.0\n',
  });
  const { findings } = probeRelease({ scope: SCOPE, run });
  assert.deepStrictEqual(findings, []);
});

test('a complete tag/CHANGELOG set at or after the anchor produces no findings', () => {
  const run = mockRun({
    manifestAtBootstrap: '{".": "1.0.0"}',
    changelog: '# Changelog\n\n## v1.0.0 — first\n\n## v1.1.0 — second\n',
    tags: 'v1.0.0\nv1.1.0\n',
  });
  const { findings } = probeRelease({ scope: SCOPE, run });
  assert.deepStrictEqual(findings, []);
});

// A bootstrapped repo's CHANGELOG straddles two grammars: the pre-migration
// `## vX.Y.Z — {summary}` entries below the boundary, and release-please's
// `## [X.Y.Z](compare-url) (date)` / `## X.Y.Z (date)` above it. Recognizing only
// the legacy form would report every real release-please release as a tag with no
// CHANGELOG entry, permanently, starting with the first post-migration release.
test('a release-please-generated heading counts as this tag\'s CHANGELOG entry, in both URL and no-URL forms', () => {
  const run = mockRun({
    manifestAtBootstrap: '{".": "1.0.0"}',
    changelog: [
      '# Changelog',
      '',
      '## [1.2.0](https://github.com/acme/widget/compare/v1.1.0...v1.2.0) (2026-09-22)',
      '',
      '### Features',
      '',
      '* something ([abc1234](https://github.com/acme/widget/commit/abc1234))',
      '',
      '## 1.1.0 (2026-09-21)',
      '',
      '### Bug Fixes',
      '',
      '* something else',
      '',
      '## v1.0.0 — legacy grammar, pre-migration',
      '',
    ].join('\n'),
    tags: 'v1.0.0\nv1.1.0\nv1.2.0\n',
  });
  const { ran, findings } = probeRelease({ scope: SCOPE, run });
  assert.strictEqual(ran, true);
  assert.deepStrictEqual(findings, [], 'release-please headings must satisfy their tags, not read as missing entries');
});

test('a release-please-generated heading with no tag is reported, in both URL and no-URL forms', () => {
  const run = mockRun({
    manifestAtBootstrap: '{".": "1.0.0"}',
    changelog: [
      '# Changelog',
      '',
      '## [1.2.0](https://github.com/acme/widget/compare/v1.1.0...v1.2.0) (2026-09-22)',
      '',
      '## 1.1.0 (2026-09-21)',
      '',
      '## v1.0.0 — legacy grammar, pre-migration',
      '',
    ].join('\n'),
    tags: 'v1.0.0\n',
  });
  const { findings } = probeRelease({ scope: SCOPE, run });
  assert.ok(
    findings.some((f) => f.evidence.includes('no matching v1.2.0 tag')),
    `the untagged linked-form heading must be named, got ${JSON.stringify(findings.map((f) => f.evidence))}`,
  );
  assert.ok(
    findings.some((f) => f.evidence.includes('no matching v1.1.0 tag')),
    `the untagged bare-form heading must be named, got ${JSON.stringify(findings.map((f) => f.evidence))}`,
  );
});

test('the remote tag read is bounded by a timeout so an unreachable origin cannot hang the sweep (#2882)', () => {
  const base = mockRun({ tags: 'v1.0.0\n', changelog: '# Changelog\n\n## v1.0.0 — old\n', remoteTags: '' });
  let lsRemoteOpts;
  const run = (argv, opts) => {
    if (argv.includes('ls-remote')) lsRemoteOpts = opts;
    return base(argv);
  };
  probeRelease({ scope: SCOPE, run });
  assert.ok(lsRemoteOpts && Number.isInteger(lsRemoteOpts.timeout) && lsRemoteOpts.timeout > 0, `ls-remote must pass a positive timeout, got ${JSON.stringify(lsRemoteOpts)}`);
});

test('AC1: a tag on remote but not local is not reported as missing', () => {
  const run = mockRun({
    manifestAtBootstrap: '{".": "1.0.0"}',
    changelog: '# Changelog\n\n## v1.0.0 — old\n\n## v6.130.0 — new\n',
    tags: 'v1.0.0\n',
    remoteTags: 'abc123\trefs/tags/v1.0.0\nabc124\trefs/tags/v6.130.0\nabc124\trefs/tags/v6.130.0^{}\n',
  });
  const { findings } = probeRelease({ scope: SCOPE, run });
  const missingTagFindings = findings.filter((f) => f.evidence.includes('no matching v6.130.0 tag'));
  assert.deepStrictEqual(missingTagFindings, [], 'v6.130.0 should not be reported as missing since it exists on remote');
});

test('AC2: a tag absent from both local and remote is reported with remedy record', () => {
  const run = mockRun({
    manifestAtBootstrap: '{".": "1.0.0"}',
    changelog: '# Changelog\n\n## v1.0.0 — old\n\n## v1.1.0 — untagged\n',
    tags: 'v1.0.0\n',
    remoteTags: 'abc123\trefs/tags/v1.0.0\n',
  });
  const { findings } = probeRelease({ scope: SCOPE, run });
  assert.ok(findings.some((f) => f.evidence.includes('no matching v1.1.0 tag')), 'untagged heading must be reported');
  const untaggedFinding = findings.find((f) => f.evidence.includes('no matching v1.1.0 tag'));
  assert.strictEqual(untaggedFinding.remedy, 'record', 'missing tag finding should have remedy record');
});

test('a remote-only tag newer than HEAD\'s CHANGELOG is not reported as a missing heading (#2882)', () => {
  const run = mockRun({
    manifestAtBootstrap: '{".": "1.0.0"}',
    changelog: '# Changelog\n\n## v1.0.0 — old\n',
    tags: 'v1.0.0\n',
    remoteTags: 'abc123\trefs/tags/v1.0.0\nabc125\trefs/tags/v1.2.0\n',
  });
  const { findings } = probeRelease({ scope: SCOPE, run });
  assert.deepStrictEqual(findings, [], 'a tag this checkout never fetched cannot demand a CHANGELOG heading it has not merged yet');
});

test('AC3: when remote read fails, probe runs on local tags with reason naming the fallback', () => {
  const run = mockRun({
    manifestAtBootstrap: '{".": "1.0.0"}',
    changelog: '# Changelog\n\n## v1.0.0 — old\n\n## v1.1.0 — untagged\n',
    tags: 'v1.0.0\n',
    remoteTags: null,
  });
  const { ran, reason, findings } = probeRelease({ scope: SCOPE, run });
  assert.strictEqual(ran, true, 'probe should still run when remote read fails');
  assert.ok(reason && reason.length > 0, 'reason should name the fallback');
  assert.ok(findings.some((f) => f.evidence.includes('no matching v1.1.0 tag')), 'probe should still report missing tags using local list');
});

const CI1 = { tests: { workflow: 'test.yml', job: 'test', waitSeconds: 900, pollSeconds: 20 } };
test('AC7.1: under localRuns the suite probe is not run, naming the declared CI job (#5370)', () => {
  assert.deepStrictEqual(localRunsSkip({ localRuns: 'on-request', suites: ['tests'], ci: CI1 }), {
    ran: false, findings: [],
    reason: 'not run on this machine — the declaration\'s localRuns "on-request" takes tests (test.yml / test) from the PR\'s CI job; /claude-tweaks:test full runs it here',
  });
});
test('#5370: two ci suites are both named in the skip reason', () => {
  const r = localRunsSkip({ localRuns: 'on-request', suites: ['tests', 'e2e'], ci: { ...CI1, e2e: { workflow: 'e2e.yml', job: 'browser' } } });
  assert.match(r.reason, /takes tests \(test\.yml \/ test\), e2e \(e2e\.yml \/ browser\) from the PR's CI job/);
});
test('AC7.2: without the key, or with no declaration, the probe is not skipped (#5370)', () => {
  for (const decl of [null, { localRuns: null, suites: ['tests'], ci: CI1 }, { localRuns: null, ci: null }, { localRuns: 'on-request', suites: ['tests'], ci: {} }]) assert.strictEqual(localRunsSkip(decl), null, JSON.stringify(decl));
});
test('#6656: a ci block naming only types/lint does not skip the suite probe, and the reason names only suites', () => {
  const TYPES = { types: { workflow: 'ci.yml', job: 'types' }, lint: { workflow: 'ci.yml', job: 'lint' } };
  assert.strictEqual(localRunsSkip({ localRuns: 'on-request', suites: ['tests'], ci: TYPES }), null);
  const r = localRunsSkip({ localRuns: 'on-request', suites: ['tests'], ci: { ...TYPES, ...CI1 } });
  assert.match(r.reason, /takes tests \(test\.yml \/ test\) from the PR's CI job/);
});
