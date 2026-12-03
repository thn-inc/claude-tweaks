'use strict';
// The client's call table (#6459): every call the engine makes to GitHub has a name, and each name holds the permission
// of the engine's six it needs. A name the table does not hold is refused before any child starts.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const claim = require(path.join(LIB, 'engine', 'claim'));
const { ENGINE_PERMISSIONS } = require(path.join(LIB, 'engine', 'shapes'));

test('every entry names one of the six at a level the six cover', () => {
  const entries = Object.entries(claim.CALL_PERMISSIONS);
  assert.ok(entries.length > 40, `the table holds ${entries.length} entries`);
  for (const [name, e] of entries) {
    if (e.keychainOnly) continue;
    assert.ok(ENGINE_PERMISSIONS[e.permission] !== undefined, `${name}: ${e.permission} is not one of the six`);
    if (e.level === 'write') assert.strictEqual(ENGINE_PERMISSIONS[e.permission], 'write', `${name}: write on ${e.permission}`);
    else assert.strictEqual(e.level, 'read', name);
  }
  assert.strictEqual(entries.filter(([, e]) => e.keychainOnly).length, 1);
  assert.ok(Object.isFrozen(claim.CALL_PERMISSIONS));
  for (const [, e] of entries) assert.ok(Object.isFrozen(e));
});

test('the table holds the git network calls and the identity reads', () => {
  for (const name of ['git clone', 'git fetch', 'git push', 'list the repositories a token sees', 'read a branch', 'read the rules of a branch', 'read a ruleset']) {
    assert.ok(name in claim.CALL_PERMISSIONS, name);
  }
  for (const name of ['list the repositories a token sees', 'read a branch', 'read the rules of a branch', 'read a ruleset']) {
    assert.deepStrictEqual({ ...claim.CALL_PERMISSIONS[name] }, { permission: 'metadata', level: 'read' }, name);
  }
});

function client() {
  const calls = [];
  const exec = (file, args) => { calls.push({ file, args }); return { code: 0, signal: null, stdout: '0', stderr: '', error: null }; };
  const github = claim.createGithub({ exec, env: {}, platform: 'darwin', host: 'github.com', slug: 'acme/widgets' });
  calls.length = 0; // a keychain read of the token, if any, is not a gh child
  return { github, calls };
}

test('a call under a name the table does not hold throws CallNameError', () => {
  const { github, calls } = client();
  let err = null;
  try { github.api(['repos/acme/widgets'], 'no such call'); } catch (e) { err = e; }
  assert.ok(err instanceof claim.CallNameError, String(err && err.message));
  assert.ok(!(err instanceof claim.GithubError));
  assert.deepStrictEqual(calls.filter((c) => c.file === 'gh'), []);
});

test('gitEnv with remote and an unknown call throws CallNameError', () => {
  const { github } = client();
  assert.throws(() => github.gitEnv({ call: 'no such call' }), claim.CallNameError);
  assert.throws(() => github.gitEnv({ call: 'read an issue' }), claim.CallNameError); // a table name, but not a git one
});
