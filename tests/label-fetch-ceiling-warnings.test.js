// tests/label-fetch-ceiling-warnings.test.js
//
// Conformance for #4564: GitHub caps a label-filtered `gh issue list` at 1000 results whatever
// `--limit` says, so a truncation warning that compares the row count with
// `=== Number(process.env.FETCH_LIMIT)` stays silent once backlog-fetch-limit is set above 1000.
// Every label-filtered warning in _shared/trust-table.md (the three `--label parent-issue` sites)
// and backlog/refine-mode.md (the `--label ready` grant fetch) now compares
// `>= Math.min(Number(process.env.FETCH_LIMIT), 1000)` and names the 1000-result ceiling.
//
// The prose is the contract (an agent runs these fences), so the live files are read. Each warning
// `if` block is extracted and run in a vm context; the same runs against the frozen pre-change
// block must stay silent at 1000 rows under a 1500 limit, so a vacuous pin goes red here.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const vm = require('vm');
const { readText } = require('./helpers/read-skill');

const SKILLS_DIR = path.join(__dirname, '..', 'plugin', 'skills');
const TRUST = readText(path.join(SKILLS_DIR, '_shared', 'trust-table.md'));
const REFINE = readText(path.join(SKILLS_DIR, 'backlog', 'refine-mode.md'));

const CHECK = (v) => `if (${v}.length >= Math.min(Number(process.env.FETCH_LIMIT), 1000)) {`;
const OLD_CHECK = (v) => `if (${v}.length === Number(process.env.FETCH_LIMIT)) {`;
// refine-mode.md's message omits the word "GitHub": the fence guard's git-text detectors match the
// substring `git` case-insensitively and refuse a fence that also redirects into a variable.
const CEILING = 'the GitHub 1000-result ceiling on a --label fetch';
const CEILING_REFINE = 'the 1000-result ceiling on a --label fetch';

// The warning blocks exactly as they read before #4564.
const PRE_CHANGE_TRUST = `  if (parents.length === Number(process.env.FETCH_LIMIT)) {
    console.error('WARNING: fetched exactly ' + parents.length + ' parent-issue records (the configured backlog-fetch-limit) — older parent issues were dropped, so their sub-issues may silently re-enter cell totals as ungraded evidence. Raise backlog-fetch-limit in .claude-tweaks/policy.yml and re-run before reading any verdict.');
  }`;
const PRE_CHANGE_REFINE = `  if (issues.length === Number(process.env.FETCH_LIMIT)) {
    console.error('WARNING: fetched exactly ' + issues.length + ' ready-labeled issues (backlog-fetch-limit) — there may be more. See .claude-tweaks/policy.yml.');
  }`;

// Every `if (<v>.length …FETCH_LIMIT…) { … }` warning block in `text`, as source strings.
function warningBlocks(text, v) {
  const re = new RegExp(`^ *if \\(${v}\\.length [^\\n]*FETCH_LIMIT[^\\n]*\\{\\n[^\\n]*\\n *\\}`, 'gm');
  return [...text.matchAll(re)].map((m) => m[0]);
}

// Runs one block with `rows` rows bound to `v` and FETCH_LIMIT=`limit`; returns the stderr lines.
function runBlock(block, v, rows, limit) {
  const errors = [];
  vm.runInNewContext(block, {
    [v]: Array.from({ length: rows }, (_, i) => ({ number: i + 1 })),
    process: { env: { FETCH_LIMIT: String(limit) } },
    console: { error: (m) => errors.push(m) },
  });
  return errors;
}

function assertCapCases(block, v, where) {
  const warns = (rows, limit) => runBlock(block, v, rows, limit).some((m) => m.startsWith('WARNING:'));
  assert.ok(warns(1000, 1500), `${where}: 1000 rows under a 1500 limit is the --label ceiling and must warn`);
  assert.ok(!warns(999, 1500), `${where}: 999 rows under a 1500 limit must not warn`);
  assert.ok(warns(200, 200), `${where}: a fetch at a sub-1000 limit must warn`);
  assert.ok(!warns(199, 200), `${where}: a fetch under a sub-1000 limit must not warn`);
  assert.ok(warns(1000, 1000), `${where}: a fetch at the default 1000 limit must warn`);
}

const SITES = [
  { name: 'trust-table.md', text: TRUST, v: 'parents', count: 3, frozen: PRE_CHANGE_TRUST, ceiling: CEILING },
  { name: 'refine-mode.md', text: REFINE, v: 'issues', count: 1, frozen: PRE_CHANGE_REFINE, ceiling: CEILING_REFINE },
];

for (const { name, text, v, count, frozen, ceiling } of SITES) {
  test(`${name}: every label-filtered truncation warning compares against the 1000-result ceiling`, () => {
    const blocks = warningBlocks(text, v);
    assert.equal(blocks.length, count, `${name}: expected ${count} FETCH_LIMIT warning blocks, found ${blocks.length}`);
    assert.ok(!text.includes(OLD_CHECK(v)), `${name}: no exact-equality FETCH_LIMIT check may remain`);
    for (const [i, block] of blocks.entries()) {
      const where = `${name} site ${i + 1}`;
      assert.ok(block.includes(CHECK(v)), `${where}: must compare >= Math.min(FETCH_LIMIT, 1000)`);
      assert.ok(block.includes(ceiling), `${where}: the message must name the 1000-result ceiling`);
      assertCapCases(block, v, where);
    }
  });

  test(`${name}: the pins go red against the pre-change text`, () => {
    // The helper finds the frozen block, so its shape is the one the live search relies on.
    const [old] = warningBlocks(frozen, v);
    assert.equal(old, frozen);
    assert.ok(!old.includes(CHECK(v)));
    assert.ok(!old.includes(ceiling));
    assert.throws(() => assertCapCases(old, v, 'pre-change'), { message: /1000 rows under a 1500 limit/ });
    // A file still carrying the old block fails the no-exact-equality pin.
    assert.ok(`${text}\n${frozen}`.includes(OLD_CHECK(v)));
  });
}
