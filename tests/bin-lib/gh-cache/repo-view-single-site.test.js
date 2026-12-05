'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripComments } = require('../../helpers/strip-comments');

// AC2.1 (#6658): `gh repo view` runs at most once per repository per machine per TTL across
// every CLI, so the argv `['repo', 'view', ...]` is spelled in exactly one module: the cached
// identity reader. Any other site reads identity through readRepoIdentity.
const BIN_ROOT = path.join(__dirname, '..', '..', '..', 'plugin', 'bin');
const SITE = path.join('lib', 'gh-cache', 'repo-identity.js');
const REPO_VIEW_ARGV = /['"]repo['"]\s*,\s*['"]view['"]/;

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function sendsRepoView(source) {
  return REPO_VIEW_ARGV.test(stripComments(source));
}

test('AC2.1: gh repo view is sent from one site across all plugin CLIs', () => {
  const sites = walk(BIN_ROOT)
    .filter((file) => sendsRepoView(fs.readFileSync(file, 'utf8')))
    .map((file) => path.relative(BIN_ROOT, file));
  assert.deepEqual(sites, [SITE]);
});

test('AC2.1 go-red: the checker flags an inline source carrying the repo view argv', () => {
  assert.equal(sendsRepoView("const out = run(['repo', 'view', '--json', 'name']);"), true);
  assert.equal(sendsRepoView('const out = run(["repo","view"]);'), true);
  assert.equal(sendsRepoView("// gh ['repo', 'view'] is read through the cache\nconst x = 1;"), false);
});
