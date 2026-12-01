'use strict';
// The engine's GitHub credential is read in one place (#6384): lib/engine/claim.js. No other file under plugin/bin/ may
// name the keychain call, the service constant, or a token variable, so the credential has one reader and one set of
// children it reaches. The scan reads each file comment-stripped (strings kept), so a name inside a comment is not a hit.
// Recall limits: a name built from pieces ('GH_' + 'TOKEN') or read through a computed key is not seen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');

const BIN = path.join(__dirname, '..', '..', '..', 'plugin', 'bin');
const OWNER = 'lib/engine/claim.js';
const NAMES = /find-generic-password|KEYCHAIN_SERVICE|GH_TOKEN|GITHUB_TOKEN/g;
// Files that name a token variable without being a credential reader, found by running this scan once over plugin/bin/
// (each is a literal inside a generated workflow or script text, or a variable deleted from a child's env):
const ALLOWED = {
  'lib/issue-branch-tracking.js': { count: 4, why: 'the generated workflow text sets GH_TOKEN from the workflow\'s own secrets.GITHUB_TOKEN, twice' },
  'lib/init/release-bootstrap.js': { count: 2, why: 'generated workflow text and a hint that name GITHUB_TOKEN' },
  'lib/learned-skills/rebuild.js': { count: 1, why: 'deletes GITHUB_TOKEN from a push\'s env' },
};
const FLOOR = 3; // the hits outside the owner today: fewer means the matcher has gone blind

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && /\.[cm]?js$/.test(entry.name)) out.push(full);
  }
  return out;
}

// -> { hits: number, verdicts: [string] } for one file's text
function scan(raw) {
  const kept = stripComments(raw);
  const verdict = stripperVerdict(raw, kept);
  return { hits: [...kept.matchAll(NAMES)].length, verdicts: verdict === 'ok' ? [] : [STRIPPER_VERDICT_MESSAGES[verdict]] };
}

test('the scan counts a name outside a comment and ignores one inside (go-red self-test)', () => {
  assert.equal(scan("run('security', ['find-generic-password', '-w']);").hits, 1);
  assert.equal(scan('const s = KEYCHAIN_SERVICE;').hits, 1);
  assert.equal(scan('env.GH_TOKEN = t; env.GITHUB_TOKEN = t;').hits, 2);
  assert.equal(scan('// find-generic-password GH_TOKEN\n/* KEYCHAIN_SERVICE GITHUB_TOKEN */\nconst a = 1;').hits, 0);
  assert.equal(scan('const GH_HOST = 1;').hits, 0);
  assert.deepEqual(scan("if (a) /'/.test(a); const b = 'p//q'; const c = 1;").verdicts.length > 0, true);
});

test('only lib/engine/claim.js reads the keychain or names a token variable under plugin/bin/', () => {
  const files = walk(BIN);
  assert.ok(files.length > 100, `walked ${files.length} files`);
  const offenders = [];
  let outside = 0;
  let owned = 0;
  for (const file of files) {
    const rel = path.relative(BIN, file).split(path.sep).join('/');
    const { hits, verdicts } = scan(readText(file));
    for (const v of verdicts) offenders.push(`${rel}: ${v}`);
    if (rel === OWNER) { owned = hits; continue; }
    outside += hits;
    const allowed = ALLOWED[rel];
    if (hits && !allowed) offenders.push(`${rel}: ${hits} credential name(s); read the credential only in ${OWNER}, or list the file with a reason`);
    else if (allowed && hits !== allowed.count) offenders.push(`${rel}: ${hits} hit(s), the allowlist says ${allowed.count} (${allowed.why}); update the entry`);
  }
  for (const rel of Object.keys(ALLOWED)) assert.ok(fs.existsSync(path.join(BIN, rel)), `allowlist entry ${rel} names no file`);
  assert.ok(outside >= FLOOR, `${outside} hits outside the owner, fewer than ${FLOOR}: the matcher has gone blind`);
  assert.ok(owned >= 3, `${OWNER} holds ${owned} credential names: the matcher cannot see the one reader`);
  assert.deepEqual(offenders, []);
});
