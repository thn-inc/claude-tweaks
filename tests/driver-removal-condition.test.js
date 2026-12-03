'use strict';
// The v6 driver's removal condition (#6395), written in docs/driver.md's `## Removal (#6395)` and tied to the tree here:
// once plugin/bin/drive.js is gone, the settings no longer set an express-driver key, the changelog carries phase 1's
// release note, the doc names the first release, and nothing outside the driver still requires into it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO = path.join(__dirname, '..');
const { readText } = require('./helpers/read-skill');
const { PHASE1_RELEASE_NOTE, DRIVER_KEY_RE, withoutDriverKeys, driverRequirers } = require('../plugin/bin/lib/engine/period');
const { resolvePolicyKeys, auditPolicy } = require('../plugin/bin/lib/policy-schema');

// ---- helpers ----

const read = (rel) => readText(path.join(REPO, rel));
const git = (args, opts = {}) => execFileSync('git', args, { cwd: REPO, windowsHide: true, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts });

// The failures of the removal condition, one entry each; [] while the driver is still present.
function removalProblems({ driverPresent, policyText, changelogText, driverDoc, requirers }) {
  if (driverPresent) return [];
  const problems = [];
  if (String(policyText).split(/\r?\n/).some((l) => DRIVER_KEY_RE.test(l))) problems.push('the settings file still sets an express-driver key');
  if (!String(changelogText).includes(PHASE1_RELEASE_NOTE)) problems.push('CHANGELOG.md lacks the phase-1 release note');
  const section = /^## Removal \(#6395\)[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(String(driverDoc));
  if (!section || !/^First release:.*\bv\d+\.\d+\.\d+/m.test(section[1])) problems.push('docs/driver.md lacks a Removal (#6395) section with a First release: line naming a version');
  if (requirers.length > 0) problems.push(`files outside the driver still require into it: ${requirers.join(', ')}`);
  return problems;
}

const REAL_POLICY = read('.claude-tweaks/policy.yml');
const CLEAN_POLICY = 'engine-takes-small: on\n';
const GOOD_DOC = '# D\n\n## Removal (#6395)\n\nFirst release: v6.190.0\n\n## Next\n';

// ---- tests ----

test('removal tie: the committed tree satisfies the condition', () => {
  const problems = removalProblems({
    driverPresent: fs.existsSync(path.join(REPO, 'plugin/bin/drive.js')),
    policyText: REAL_POLICY,
    changelogText: read('CHANGELOG.md'),
    driverDoc: read('docs/driver.md'),
    requirers: driverRequirers(REPO, { dirs: ['plugin', 'tests', 'tools', 'perf'] }),
  });
  assert.deepEqual(problems, []);
  // the Removal section is there whether or not the driver is
  assert.match(read('docs/driver.md'), /^## Removal \(#6395\)$/m);
});

test('removal tie: driver deleted while a key is still set fails', () => {
  // a fixed settings text, not the live file: phase 1 removes the key from the committed policy
  const WITH_KEY = 'merge-sensitive-paths: CLAUDE.md\nexpress-driver: on\nengine-takes-small: on\n';
  const sets = (text) => text.split(/\r?\n/).some((l) => DRIVER_KEY_RE.test(l));
  assert.ok(sets(WITH_KEY), 'the fixture sets the key');
  assert.ok(!sets(withoutDriverKeys(WITH_KEY)), 'and phase 1 clears it');
  const problems = removalProblems({ driverPresent: false, policyText: WITH_KEY, changelogText: PHASE1_RELEASE_NOTE, driverDoc: GOOD_DOC, requirers: [] });
  assert.deepEqual(problems, ['the settings file still sets an express-driver key']);
});

test('AC7.1: driver deleted with no release note in the changelog fails', () => {
  const problems = removalProblems({ driverPresent: false, policyText: CLEAN_POLICY, changelogText: '# Changelog\n\n* something else\n', driverDoc: GOOD_DOC, requirers: [] });
  assert.deepEqual(problems, ['CHANGELOG.md lacks the phase-1 release note']);
});

test('removal tie: driver deleted with a placeholder First release line fails', () => {
  const doc = '## Removal (#6395)\n\nFirst release: not yet — engine period records it\n';
  const problems = removalProblems({ driverPresent: false, policyText: CLEAN_POLICY, changelogText: PHASE1_RELEASE_NOTE, driverDoc: doc, requirers: [] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /First release/);
});

test('removal tie: driver deleted with requirers left fails; with all clean passes', () => {
  const clean = { driverPresent: false, policyText: CLEAN_POLICY, changelogText: `x\n${PHASE1_RELEASE_NOTE}\n`, driverDoc: GOOD_DOC };
  assert.deepEqual(removalProblems({ ...clean, requirers: [] }), []);
  const left = removalProblems({ ...clean, requirers: ['plugin/bin/lib/engine/check.js'] });
  assert.equal(left.length, 1);
  assert.match(left[0], /plugin\/bin\/lib\/engine\/check\.js/);
});

test('driverRequirers: finds today\'s outside requirers', () => {
  const found = driverRequirers(REPO, { dirs: ['plugin'] });
  // a regression floor, not an exact count: 11 files (15 require lines) on 2026-12-02
  assert.ok(found.length >= 10, `expected at least 10 requirers, got ${found.length}: ${found.join(', ')}`);
  for (const p of ['plugin/bin/lib/engine/check.js', 'plugin/bin/review-lens-workers.js', 'plugin/bin/lib/policy-schema.js']) {
    assert.ok(found.includes(p), `${p} missing from ${found.join(', ')}`);
  }
});

// "The previous release" is the newest tag, newest first in `tags`, whose policy schema does not yet name
// `engine-takes-small`; once this change ships, the newest tag is no longer it. readSchema(tag) -> text or null.
function previousReleaseTag(tags, readSchema) {
  for (const tag of tags) {
    const text = readSchema(tag);
    if (typeof text === 'string' && !text.includes('engine-takes-small')) return tag;
  }
  return null;
}

function previousRelease() {
  try {
    const tags = git(['tag', '--merged', 'HEAD', '--sort=-v:refname', '--list', 'v*']).toString().split(/\r?\n/).filter(Boolean);
    return previousReleaseTag(tags, (tag) => {
      try { return git(['show', `${tag}:plugin/bin/lib/policy-schema.js`]).toString(); } catch { return null; }
    });
  } catch { return null; }
}

test('previousReleaseTag: passes over a newer tag whose schema names the key', () => {
  const schemas = { v3: 'knows engine-takes-small', v2: 'no such key', v1: 'no such key' };
  assert.equal(previousReleaseTag(['v3', 'v2', 'v1'], (t) => schemas[t]), 'v2');
  assert.equal(previousReleaseTag(['v3'], (t) => schemas[t]), null);
  assert.equal(previousReleaseTag(['v2', 'v1'], () => null), null);
});

const PREVIOUS = previousRelease();
test('AC5.1: the previous release still runs after the first release — the settings without the keys read with the previous release\'s parser',
  { skip: PREVIOUS === null ? 'no reachable v* tag whose policy schema predates engine-takes-small (shallow checkout)' : false }, (t) => {
    const tag = PREVIOUS;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'driver-removal-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const tar = git(['archive', '--format=tar', tag, 'plugin/bin/lib']);
    execFileSync('tar', ['-x', '-f', '-', '-C', tmp], { input: tar, windowsHide: true });
    const previous = require(path.join(tmp, 'plugin/bin/lib/policy-schema.js'));
    const keysAbsent = withoutDriverKeys(REAL_POLICY);
    assert.doesNotMatch(keysAbsent, /^express-driver/m);
    assert.match(keysAbsent, /^engine-takes-small: on$/m);

    let resolved;
    assert.doesNotThrow(() => { resolved = previous.resolvePolicyKeys(['express-driver', 'express-driver-runner', 'engine-takes-small'], { policyRaw: keysAbsent }); });
    assert.equal(resolved['express-driver'].value, 'off');
    assert.equal(resolved['express-driver'].source, 'default');
    assert.equal(resolved['express-driver-runner'].value, 'session');
    assert.equal(resolved['express-driver-runner'].source, 'default');
    // the previous release does not know the new key: the resolver reports it unknown, never throws
    assert.deepEqual(resolved['engine-takes-small'], { error: 'unknown-key' });
    // and its audit reports the line as an unrecognized key, not an invalid value
    const root = path.join(tmp, 'project');
    fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude-tweaks', 'policy.yml'), keysAbsent);
    const oldAudit = previous.auditPolicy(root);
    assert.ok(oldAudit.unrecognizedKeys.includes('engine-takes-small'), `previous audit: ${JSON.stringify(oldAudit)}`);
    assert.deepEqual(oldAudit.invalidValues, []);

    // today's release reads the same text with the new key known
    const today = resolvePolicyKeys(['express-driver', 'express-driver-runner', 'engine-takes-small'], { policyRaw: keysAbsent });
    assert.equal(today['engine-takes-small'].value, 'on');
    assert.equal(today['express-driver'].source, 'default');
    const nowAudit = auditPolicy(root);
    assert.deepEqual(nowAudit.unrecognizedKeys, []);
  });

function mergeBase() {
  try {
    git(['rev-parse', '--verify', '--quiet', 'origin/main']);
    return git(['merge-base', 'HEAD', 'origin/main']).toString().trim() || null;
  } catch { return null; }
}

test('AC6.1: v6 session lane merge check is untouched',
  { skip: mergeBase() === null ? 'no origin/main ref or merge base (shallow checkout); the PR whole-branch diff is the evidence' : false }, () => {
    const base = mergeBase();
    assert.doesNotThrow(() => git(['diff', '--quiet', base, 'HEAD', '--', 'plugin/skills/assess-agent-autonomy/merge-check.md', 'plugin/bin/lib/dispatch/merge-verdict.js']));
  });
