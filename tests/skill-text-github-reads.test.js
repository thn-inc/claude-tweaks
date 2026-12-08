'use strict';
// tests/skill-text-github-reads.test.js — #6728: skill text reads an issue, a pull request or a
// pull request's checks through the plugin's read path (gh-read.js, pr-checks.js --pr), and every
// occurrence of a typed gh issue view / gh pr view / gh pr checks that stays is decided once in
// docs/reference/github-read-text-inventory.md with one of five closed reasons. The checker lives in
// tests/helpers/github-read-inventory.js; SERVED_FIELDS is imported from plugin/bin/gh-read.js, never
// retyped. The synthetic tests below prove each violation the checker reports with a minimal pair
// built by hand (the helper, not the prose, is their subject); the live-corpus test holds the tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { scratchDir } = require('./helpers/tmp-dir');
const {
  INVENTORY_PATH, CLOSED_REASONS, MERGE_PATH_FILES, MCP_ROUTE_FILES, READ_STATES,
  findOccurrences, parseInventory, resolveRow, loadCorpus, violations,
} = require('./helpers/github-read-inventory.js');

const { sectionOf, missingFactsOf, assertEachPatternGoesRed } = require('./helpers/conformance-asserts.js');
const REPO_ROOT = path.resolve(__dirname, '..');
const SERVED = { issue: ['number', 'body', 'labels'], pr: ['headRefOid', 'state'] };
const GH_READ = 'node "$' + '{CLAUDE_PLUGIN_ROOT}/bin/gh-read.js"';
const PR_CHECKS = 'node "$' + '{CLAUDE_PLUGIN_ROOT}/bin/pr-checks.js"';
const HEADER = '| File | Line | Occurrence | Outcome |\n|---|---|---|---|\n';

const esc = (s) => s.replace(/\|/g, '\\|');
const row = (file, text, occurrence, outcome) => '| ' + file + ' | ' + esc(text) + ' | ' + occurrence + ' | ' + outcome + ' |\n';
const inv = (...rows) => '# GitHub read text inventory\n\n' + HEADER + rows.join('');
const check = (files, inventory) => violations({ files: new Map(Object.entries(files)), inventory, served: SERVED });
// One corpus file whose line 3 is the given line.
const doc = (line) => '# A\n\n' + line + '\nmore prose\n';
// Rows for every line naming gh-read.js (a \-continuation line excluded), so a test of one gh-read.js
// call check is not also a test of the row-completeness rule.
const rowsFor = (files) => Object.entries(files).flatMap(([file, text]) => {
  const lines = text.split('\n');
  const seen = new Map();
  return lines.flatMap((l, i) => {
    const key = l.trim();
    seen.set(key, (seen.get(key) || 0) + 1);
    const continued = i > 0 && /\\\s*$/.test(lines[i - 1]);
    return !continued && l.includes('gh-read.js') ? [row(file, key, seen.get(key), 'swapped')] : [];
  });
});
const checkRowed = (files) => check(files, inv(...rowsFor(files)));
const hasAt = (v, prefix, body) => v.some((l) => l.startsWith(prefix) && l.includes(body));

test('AC1.1: a swapped line reverted to gh issue view fails with file and line', () => {
  const swappedLine = 'Run ' + GH_READ + ' issue {n} --raw body';
  const inventory = inv(row('a.md', swappedLine, 1, 'swapped'));
  const original = doc(swappedLine);
  assert.deepEqual(check({ 'a.md': original }, inventory), []);
  const mutated = original.replace(swappedLine, 'Run gh issue view {n} --json body -q .body');
  assert.notEqual(mutated, original);
  const v = check({ 'a.md': mutated }, inventory);
  assert.ok(hasAt(v, 'a.md:3: ', 'types `gh issue view` with no inventory row'), v.join('\n'));
  assert.ok(hasAt(v, 'a.md: ', 'inventory row 1 names an occurrence that no longer exists'), v.join('\n'));
});

test('AC2.1: a kept reason outside the closed list fails naming the closed list', () => {
  const line = 'Run gh issue view {n} --json comments';
  // Each reason in a file where it is valid: merge step only in a merge-path file, no gh only in an
  // MCP-route file, the other three anywhere else.
  const validIn = { 'merge step': MERGE_PATH_FILES[0], 'no gh': MCP_ROUTE_FILES[0] };
  for (const reason of CLOSED_REASONS) {
    const file = validIn[reason] || 'plugin/skills/x.md';
    assert.deepEqual(check({ [file]: doc(line) }, inv(row(file, line, 1, 'kept: ' + reason))), [], reason);
  }
  const original = inv(row('plugin/skills/x.md', line, 1, 'kept: unserved'));
  const mutated = original.replace('kept: unserved', 'kept: because');
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'plugin/skills/x.md': doc(line) }, mutated), [
    'plugin/skills/x.md:3: kept reason "because" is not in the closed list — add a reason to `github-read-text-inventory.md`\'s closed list',
  ]);
});

test('AC4.1: a merge step row in a sixth file fails', () => {
  const line = 'Run gh pr view {n} --json state';
  const merge = MERGE_PATH_FILES[0];
  assert.equal(merge, 'plugin/skills/_shared/pr-first-merge.md');
  const files = { [merge]: doc(line), 'plugin/skills/x.md': doc(line) };
  const original = inv(row(merge, line, 1, 'kept: merge step'), row('plugin/skills/x.md', line, 1, 'kept: unserved'));
  assert.deepEqual(check(files, original), []);
  const moved = original.replace('| 1 | kept: unserved |', '| 1 | kept: merge step |');
  assert.notEqual(moved, original);
  assert.deepEqual(check(files, moved), ['plugin/skills/x.md:3: merge step is valid only in the five merge-path files']);
  const other = original.replace('| 1 | kept: merge step |', '| 1 | kept: unserved |');
  assert.notEqual(other, original);
  assert.deepEqual(check(files, other), [merge + ':3: an occurrence in a merge-path file must be kept: merge step']);
});

test('a no gh row outside the two MCP-route files fails', () => {
  const line = 'Run gh issue view {n} --json state';
  const mcp = MCP_ROUTE_FILES[1];
  assert.equal(mcp, 'plugin/skills/dispatch/mcp-transport.md');
  const files = { [mcp]: doc(line), 'plugin/skills/x.md': doc(line) };
  const original = inv(row(mcp, line, 1, 'kept: no gh'), row('plugin/skills/x.md', line, 1, 'kept: unserved'));
  assert.deepEqual(check(files, original), []);
  const moved = original.replace('| 1 | kept: unserved |', '| 1 | kept: no gh |');
  assert.notEqual(moved, original);
  assert.deepEqual(check(files, moved), ['plugin/skills/x.md:3: no gh is valid only in the two MCP-route files']);
});

test('only the File | Line | Occurrence | Outcome table is read — another table is never inventory rows', () => {
  const line = 'Run gh issue view {n} --json comments';
  const original = inv(row('a.md', line, 1, 'kept: unserved'));
  assert.deepEqual(check({ 'a.md': doc(line) }, original), []);
  const otherTable = '| Reason | Meaning |\n|---|---|\n| unserved | a field gh-read.js does not serve |\n\n';
  const withOther = original.replace('# GitHub read text inventory\n\n', '# GitHub read text inventory\n\n' + otherTable) + '\n' + otherTable;
  assert.notEqual(withOther, original);
  assert.deepEqual(check({ 'a.md': doc(line) }, withOther), []);
  assert.equal(parseInventory(withOther).length, 1);
  // The table ends at its first non-table line: a row after it is not read.
  const afterEnd = inv() + '\nprose\n' + row('a.md', line, 1, 'kept: unserved');
  assert.deepEqual(check({ 'a.md': doc(line) }, afterEnd), ['a.md:3: types `gh issue view` with no inventory row']);
});

test('every line naming gh-read.js needs an inventory row', () => {
  const line = 'Run ' + GH_READ + ' issue {n} --raw body';
  const original = inv(row('a.md', line, 1, 'swapped'));
  assert.deepEqual(check({ 'a.md': doc(line) }, original), []);
  const mutated = inv();
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': doc(line) }, mutated), ['a.md:3: names gh-read.js with no inventory row']);
  // Removing --fresh from a swapped, fresh line in the corpus while its row stays fails at file and line.
  const fresh = line + ' --fresh';
  const rows = inv(row('a.md', fresh, 1, 'swapped, fresh'));
  assert.deepEqual(check({ 'a.md': doc(fresh) }, rows), []);
  const edited = doc(fresh).replace(' --fresh', '');
  assert.notEqual(edited, doc(fresh));
  const v = check({ 'a.md': edited }, rows);
  assert.ok(v.includes('a.md:3: names gh-read.js with no inventory row'), v.join('\n'));
});

test('AC5.1: an unserved field on a gh-read.js line fails', () => {
  const original = doc('Run ' + GH_READ + ' issue {n} --json number,body');
  assert.deepEqual(checkRowed({ 'a.md': original }), []);
  const mutated = original.replace('--json number,body', '--json number,comments');
  assert.notEqual(mutated, original);
  assert.deepEqual(checkRowed({ 'a.md': mutated }), ['a.md:3: gh-read.js issue asks for unserved field comments']);
  // A served pr field through --raw, and a placeholder field list, are both clean.
  assert.deepEqual(checkRowed({ 'a.md': doc('SHA=$(' + GH_READ + ' pr {pr} --raw headRefOid)') }), []);
  assert.deepEqual(checkRowed({ 'a.md': doc('Run ' + GH_READ + ' issue {n} --json {fields}') }), []);
  // The kind decides the field list: headRefOid is served for pr, not for issue.
  const prRaw = doc('Run ' + GH_READ + ' pr {pr} --raw headRefOid');
  const issueRaw = prRaw.replace('gh-read.js" pr', 'gh-read.js" issue');
  assert.notEqual(issueRaw, prRaw);
  assert.deepEqual(checkRowed({ 'a.md': prRaw }), []);
  assert.deepEqual(checkRowed({ 'a.md': issueRaw }), ['a.md:3: gh-read.js issue asks for unserved field headRefOid']);
});

test('AC6.1: a swapped, fresh row without --fresh fails', () => {
  const line = 'Re-read it: ' + GH_READ + ' issue {n} --raw labels --fresh';
  const original = doc(line);
  assert.deepEqual(check({ 'a.md': original }, inv(row('a.md', line, 1, 'swapped, fresh'))), []);
  const mutatedLine = line.replace(' --fresh', '');
  const mutated = original.replace(line, mutatedLine);
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': mutated }, inv(row('a.md', mutatedLine, 1, 'swapped, fresh'))), ['a.md:3: swapped, fresh row lacks --fresh']);
});

test('--fresh is read across a \\-continuation', () => {
  const text = 'x\n' + GH_READ + ' issue {n} --raw labels \\\n  --fresh\n';
  const first = GH_READ + ' issue {n} --raw labels \\';
  const inventory = inv(row('a.md', first, 1, 'swapped, fresh'));
  assert.deepEqual(check({ 'a.md': text }, inventory), []);
  const mutated = text.replace('  --fresh', '  --raw labels');
  assert.notEqual(mutated, text);
  assert.deepEqual(check({ 'a.md': mutated }, inventory), ['a.md:2: swapped, fresh row lacks --fresh']);
});

test('the pr-checks.js clause ends at a ". " opening a sentence, not at "e.g. "', () => {
  const line = 'Run ' + PR_CHECKS + ' --pr {n} and branch on its `state`, e.g. a `green` state proceeds, `red` stops, `pending` waits, `read-failed` parks';
  assert.deepEqual(check({ 'a.md': doc(line) }, inv(row('a.md', line, 1, 'swapped'))), []);
  for (const cut of ['. E.g. a ', '. ']) {
    const mutated = line.replace(', e.g. a ', cut);
    assert.notEqual(mutated, line);
    assert.deepEqual(check({ 'a.md': doc(mutated) }, inv(row('a.md', mutated, 1, 'swapped'))),
      READ_STATES.map((s) => 'a.md:3: rewritten pr checks step does not name ' + s), cut);
  }
});

test('R1: swapped, fresh on a pr-checks.js line fails — it applies to gh-read.js lines only', () => {
  const line = 'Read ' + PR_CHECKS + ' --pr {n} — `green` merges, `red` stops, `pending` waits, `read-failed` parks.';
  const original = inv(row('a.md', line, 1, 'swapped'));
  assert.deepEqual(check({ 'a.md': doc(line) }, original), []);
  const mutated = original.replace('| swapped |', '| swapped, fresh |');
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': doc(line) }, mutated), ['a.md:3: swapped, fresh applies to gh-read.js lines only']);
});

test('a swapped row on a line naming neither read command fails', () => {
  const line = 'Run ' + GH_READ + ' issue {n} --raw body';
  const original = doc(line);
  assert.deepEqual(check({ 'a.md': original }, inv(row('a.md', line, 1, 'swapped'))), []);
  const otherLine = 'Run some-other.js issue {n} --raw body';
  const mutated = original.replace(line, otherLine);
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': mutated }, inv(row('a.md', otherLine, 1, 'swapped'))), ["a.md:3: swapped row's line names neither gh-read.js nor pr-checks.js"]);
});

test('AC7.1: a gh-read.js line with -q fails', () => {
  const original = doc('Run ' + GH_READ + ' issue {n} --json body');
  assert.deepEqual(checkRowed({ 'a.md': original }), []);
  for (const flag of [' -q .body', " --jq '.body'"]) {
    const mutated = original.replace('--json body', '--json body' + flag);
    assert.notEqual(mutated, original);
    assert.deepEqual(checkRowed({ 'a.md': mutated }), ['a.md:3: gh-read.js line carries -q/--jq'], flag);
  }
});

test('AC8.1/AC8.2: a rewritten pr checks step names green, red, pending and read-failed', () => {
  const line = 'Run ' + PR_CHECKS + ' --pr {n} and read its `state`: `green` proceeds, `red` stops on `failing`, `pending` waits, `read-failed` parks the run';
  const original = doc(line);
  assert.deepEqual(check({ 'a.md': original }, inv(row('a.md', line, 1, 'swapped'))), []);
  const noPending = line.replace('`pending` waits, ', '');
  const mutated = original.replace(line, noPending);
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': mutated }, inv(row('a.md', noPending, 1, 'swapped'))), ['a.md:3: rewritten pr checks step does not name pending']);
  // The resume-confirmation shape: the call's clause ends at "; " and every state sits after it.
  const later = line.replace(' and read its `state`: ', '; later a ready-run read: ');
  assert.notEqual(later, line);
  assert.deepEqual(check({ 'a.md': doc(later) }, inv(row('a.md', later, 1, 'swapped'))),
    READ_STATES.map((s) => 'a.md:3: rewritten pr checks step does not name ' + s));
  // A ". " closes the clause too.
  const afterPeriod = line.replace(' and read its `state`: ', '. Then: ');
  assert.notEqual(afterPeriod, line);
  assert.deepEqual(check({ 'a.md': doc(afterPeriod) }, inv(row('a.md', afterPeriod, 1, 'swapped'))),
    READ_STATES.map((s) => 'a.md:3: rewritten pr checks step does not name ' + s));
});

test('Review Focus 1 — mixed line: a line holding a kept call is one row, and that row is kept', () => {
  const line = 'Read ' + GH_READ + ' issue {n} --raw body, then gh issue view {n} --json comments';
  assert.equal(findOccurrences(doc(line)).length, 1);
  const original = inv(row('a.md', line, 1, 'kept: unserved'));
  assert.deepEqual(check({ 'a.md': doc(line) }, original), []);
  const mutated = original.replace('kept: unserved', 'swapped');
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': doc(line) }, mutated), ['a.md:3: types `gh issue view` but its row is not kept']);
});

test('Review Focus 2 — continuation: a \\-continued command is one occurrence keyed by its first line', () => {
  const first = 'gh pr view {pr-number} --repo {host}/{owner}/{repo} --json comments \\';
  const second = "--jq '.comments[] | .id'";
  const text = '```bash\n' + first + '\n  ' + second + '\n```\n';
  assert.deepEqual(findOccurrences(text), [{ line: 2, text: first }]);
  const original = inv(row('a.md', first, 1, 'kept: unserved'));
  assert.deepEqual(check({ 'a.md': text }, original), []);
  const mutated = inv(row('a.md', second, 1, 'kept: unserved'));
  assert.notEqual(mutated, original);
  assert.ok(hasAt(check({ 'a.md': text }, mutated), 'a.md:2: ', 'types `gh pr view` with no inventory row'));
  // The command's words split across the join are still found, at the first line.
  assert.deepEqual(findOccurrences('x\ngh -R {o}/{r} \\\n  issue view {n} --json comments\n').map((o) => o.line), [2]);
  // A gh-read.js call's flags on the continuation line are checked too, at the first line.
  const cont = 'x\n' + GH_READ + ' issue {n} \\\n  --json number,body\n';
  assert.deepEqual(checkRowed({ 'a.md': cont }), []);
  const contBad = cont.replace('number,body', 'number,comments');
  assert.notEqual(contBad, cont);
  assert.deepEqual(checkRowed({ 'a.md': contBad }), ['a.md:2: gh-read.js issue asks for unserved field comments']);
});

test('Review Focus 3 — duplicate text: occurrences 1 and 2 resolve to different lines, 3 is stale', () => {
  const line = 'Run gh issue view {n} --json comments';
  const text = '# A\n' + line + '\nprose\nprose\n' + line + '\n';
  assert.equal(resolveRow(text, line, 1), 2);
  assert.equal(resolveRow(text, line, 2), 5);
  assert.equal(resolveRow(text, line, 3), null);
  const original = inv(row('a.md', line, 1, 'kept: unserved'), row('a.md', line, 2, 'kept: unserved'));
  assert.deepEqual(check({ 'a.md': text }, original), []);
  const both1 = original.replace('| 2 | kept', '| 1 | kept');
  assert.notEqual(both1, original);
  assert.deepEqual(check({ 'a.md': text }, both1), ['a.md:5: types `gh issue view` with no inventory row']);
  const third = original + row('a.md', line, 3, 'kept: unserved');
  assert.deepEqual(check({ 'a.md': text }, third), ['a.md: inventory row 3 names an occurrence that no longer exists']);
});

test('Review Focus 4 — escaped pipe: a cell holding | is written \\| and unescaped by the parser', () => {
  const line = '| Read the record | `gh issue view {n} --json comments` |';
  const original = inv(row('a.md', line, 1, 'kept: unserved'));
  assert.ok(original.includes('\\| Read the record \\|'));
  assert.deepEqual(parseInventory(original).map((r) => r.text), [line]);
  assert.deepEqual(check({ 'a.md': doc(line) }, original), []);
  const unescaped = original.split('\\|').join('|');
  assert.notEqual(unescaped, original);
  const v = check({ 'a.md': doc(line) }, unescaped);
  assert.ok(hasAt(v, 'a.md:3: ', 'types `gh issue view` with no inventory row'), v.join('\n'));
  assert.ok(hasAt(v, INVENTORY_PATH + ': ', 'inventory row 1 is malformed'), v.join('\n'));
});

test('Review Focus 5 — repo flag: -R and --repo forms are occurrences; --repo carried to gh-read.js', () => {
  for (const line of ['Run gh -R {owner}/{repo} issue view {n} --json comments', 'Run gh --repo {host}/{owner}/{repo} pr view {n} --json comments']) {
    const original = inv(row('a.md', line, 1, 'kept: unserved'));
    assert.deepEqual(check({ 'a.md': doc(line) }, original), [], line);
    const mutated = inv();
    assert.notEqual(mutated, original);
    assert.ok(hasAt(check({ 'a.md': doc(line) }, mutated), 'a.md:3: ', 'with no inventory row'), line);
  }
  const swapped = doc('Run ' + GH_READ + ' issue {n} --repo {host}/{owner}/{repo} --json number,body');
  assert.deepEqual(checkRowed({ 'a.md': swapped }), []);
  const bad = swapped.replace('number,body', 'number,comments');
  assert.notEqual(bad, swapped);
  assert.deepEqual(checkRowed({ 'a.md': bad }), ['a.md:3: gh-read.js issue asks for unserved field comments']);
});

test('a wrapped command — a line ending mid-command with no \\ — is one occurrence keyed by its first line', () => {
  const first = 'members from the PR body (`gh pr';
  const text = 'x\n' + first + '\nview {n} --json body`) and fetch\n';
  assert.deepEqual(findOccurrences(text), [{ line: 2, text: first }]);
  const original = inv(row('a.md', first, 1, 'kept: unserved'));
  assert.deepEqual(check({ 'a.md': text }, original), []);
  const mutated = inv();
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': text }, mutated), ['a.md:2: types `gh pr view` with no inventory row']);
  // Every mid-command ending joins: gh, gh issue, gh pr, gh with -R/--repo and its value, a trailing backtick or space.
  for (const [a, b] of [['run `gh', 'issue view {n} --json state`'], ['run `gh issue', 'view {n} --json state`'],
    ['run `gh -R {o}/{r}', 'pr checks {n}`'], ['run gh --repo o/r issue ` ', 'view {n}']]) {
    assert.deepEqual(findOccurrences('x\n' + a + '\n' + b + '\n').map((o) => o.line), [2], a);
  }
  // A line ending in a whole word that only looks like the command's start is not joined into one.
  assert.deepEqual(findOccurrences('x\nrun `gh pr\nlist --json number`\n'), []);
  assert.deepEqual(findOccurrences('x\nthe sigh\nissue view of it\n'), []);
});

test('a wrapped join does not absorb a separate command that starts on the joined line — that command is its own occurrence', () => {
  const first = 'Read fresh via `gh pr';
  const second = 'checks {n}` (or `gh pr view {n} --json statusCheckRollup`), summarized';
  const original = 'x\n' + first + '\n' + second + '\n';
  assert.deepEqual(findOccurrences(original), [{ line: 2, text: first }, { line: 3, text: second }]);
  const rows = inv(row('a.md', first, 1, 'kept: unserved'), row('a.md', second, 1, 'kept: unserved'));
  assert.deepEqual(check({ 'a.md': original }, rows), []);
  const lessRows = inv(row('a.md', first, 1, 'kept: unserved'));
  assert.notEqual(lessRows, rows);
  assert.deepEqual(check({ 'a.md': original }, lessRows), ['a.md:3: types `gh pr view` with no inventory row']);
  // Its twin: the joined line holds no command of its own, so the wrap stays one occurrence.
  const single = original.replace('`gh pr view', '`pr view');
  assert.notEqual(single, original);
  assert.deepEqual(findOccurrences(single), [{ line: 2, text: first }]);
});

test('a wrapped line whose continuation holds a separate command is not an occurrence unless its own command is one', () => {
  const original = 'x\nrun `gh pr\nlist --json number`; then `gh pr view {n} --json state`\n';
  assert.deepEqual(findOccurrences(original).map((o) => o.line), [3]);
  const twin = original.replace('list --json number', 'view {n} --json number');
  assert.notEqual(twin, original);
  assert.deepEqual(findOccurrences(twin).map((o) => o.line), [2, 3]);
  // An indented continuation (a list item's wrap) still completes the wrapped command.
  const indented = 'x\n1. Read via `gh pr\n   checks {n}` (or `gh pr view {n} --json statusCheckRollup`)\n';
  assert.deepEqual(findOccurrences(indented).map((o) => o.line), [2, 3]);
});

test('--fresh is read as a quoted argv element', () => {
  const line = "const read = () => { try { return execFileSync(process.execPath, ['${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js', 'issue', ref, '--json', 'body', '--fresh']); } catch (e) { if (e.status === 4) process.exit(4); throw e; } };";
  const original = doc(line);
  assert.deepEqual(check({ 'a.md': original }, inv(row('a.md', line, 1, 'swapped, fresh'))), []);
  const mutatedLine = line.replace(", '--fresh'", '');
  const mutated = original.replace(line, mutatedLine);
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': mutated }, inv(row('a.md', mutatedLine, 1, 'swapped, fresh'))), ['a.md:3: swapped, fresh row lacks --fresh']);
});

test('a relative root resolves the corpus, the inventory and gh-read.js from that root', () => {
  const rel = path.relative(process.cwd(), REPO_ROOT) || '.';
  assert.ok(!path.isAbsolute(rel));
  let v;
  assert.doesNotThrow(() => { v = violations({ root: rel }); });
  assert.deepEqual(v, violations({ root: REPO_ROOT }));
});

test('a missing inventory is reported as missing', () => {
  const root = scratchDir('gh-read-inv-');
  try {
    assert.deepEqual(violations({ root, files: new Map(), served: SERVED }), [INVENTORY_PATH + ': inventory is missing']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a gh-read.js exit hidden behind ||, a pipe or 2>/dev/null needs an exit-4 branch on its line', () => {
  const guard = ' || { RC=$?; [ "$RC" -eq 4 ] && exit 4; X=; }';
  const pairs = [
    ['||', 'X=$(' + GH_READ + ' issue {n} --raw labels) || X=', 'X=$(' + GH_READ + ' issue {n} --raw labels)' + guard],
    ['a pipe', GH_READ + ' issue {n} --raw labels | grep -qx bot:blocked', 'X=$(' + GH_READ + ' issue {n} --raw labels)' + guard + "; printf '%s\\n' \"$X\" | grep -qx bot:blocked"],
    ['2>/dev/null', 'X=$(' + GH_READ + ' issue {n} --raw labels 2>/dev/null)', 'X=$(' + GH_READ + ' issue {n} --raw labels 2>/dev/null)' + guard],
  ];
  for (const [how, hidden, guarded] of pairs) {
    assert.deepEqual(checkRowed({ 'a.md': doc(guarded) }), [], how);
    assert.deepEqual(checkRowed({ 'a.md': doc(hidden) }), ['a.md:3: gh-read.js issue exit hidden behind ' + how + ' with no exit-4 branch'], how);
  }
  // Not hidden: a redirect, an if, a code span ending the call.
  for (const line of [GH_READ + ' issue {n} --raw body > "$F"', 'if ' + GH_READ + ' issue {n} --raw body; then', 'Run `' + GH_READ + ' issue {n} --raw body` | next']) {
    assert.deepEqual(checkRowed({ 'a.md': doc(line) }), [], line);
  }
});

test('the argv form of a gh-read.js call is seen: it needs a status === 4 branch, and its fields are checked', () => {
  const guarded = "const read = () => { try { return execFileSync(process.execPath, ['$" + "{CLAUDE_PLUGIN_ROOT}/bin/gh-read.js', 'issue', ref, '--json', 'body', '--fresh'], { encoding: 'utf8' }); } catch (e) { if (e.status === 4) process.exit(4); throw e; } };";
  assert.deepEqual(checkRowed({ 'a.md': doc(guarded) }), []);
  const unguarded = guarded.replace('if (e.status === 4) process.exit(4); ', '');
  assert.notEqual(unguarded, guarded);
  assert.deepEqual(checkRowed({ 'a.md': doc(unguarded) }), ['a.md:3: gh-read.js issue exit hidden behind a spawning program with no exit-4 branch']);
  const unserved = guarded.replace("'body'", "'comments'");
  assert.notEqual(unserved, guarded);
  assert.deepEqual(checkRowed({ 'a.md': doc(unserved) }), ['a.md:3: gh-read.js issue asks for unserved field comments']);
});

test('live corpus: every guarded gh-read.js call is seen by the hidden-exit check', () => {
  const corpus = loadCorpus(REPO_ROOT);
  const GUARDS = ['[ "$RC" -eq 4 ] && exit 4; ', 'if (e.status === 4) process.exit(4); '];
  const stripped = new Map();
  let guards = 0;
  for (const [f, text] of corpus) {
    let s = text;
    for (const g of GUARDS) { guards += s.split(g).length - 1; s = s.split(g).join(''); }
    stripped.set(f, s);
  }
  assert.ok(guards >= 6, 'the live corpus carries fewer exit-4 guards than the swap left: ' + guards);
  const hidden = violations({ root: REPO_ROOT, files: stripped }).filter((v) => v.includes('with no exit-4 branch'));
  assert.equal(hidden.length, guards, hidden.join('\n'));
});

test('a prose line ending in gh is not joined onto a following gh-read.js line', () => {
  const text = '# A\nThis step needs no `gh`\n' + GH_READ + ' issue {n} --raw body\n';
  assert.deepEqual(checkRowed({ 'a.md': text }), []);
  // A real wrap still joins: the join completes an occurrence neither line holds alone.
  assert.deepEqual(findOccurrences('# A\nThis step runs `gh\nissue view {n} --json comments`\n').map((o) => o.line), [2]);
});

test('a declared root that is missing fails loudly — the sweep never silently shrinks', () => {
  const root = scratchDir('gh-read-roots-');
  try {
    for (const r of ['plugin/skills', 'plugin/agents', 'plugin/workflows']) fs.mkdirSync(path.join(root, r), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs/reference'), { recursive: true });
    fs.writeFileSync(path.join(root, INVENTORY_PATH), inv());
    assert.deepEqual(violations({ root, served: SERVED }), []);
    fs.rmSync(path.join(root, 'plugin/workflows'), { recursive: true });
    assert.throws(() => loadCorpus(root), { message: 'plugin/workflows: swept root is missing' });
    assert.deepEqual(violations({ root, served: SERVED }), ['plugin/workflows: swept root is missing']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an inventory that cannot be read is a violation naming the error, never a throw', () => {
  const root = scratchDir('gh-read-inv-');
  try {
    fs.mkdirSync(path.join(root, INVENTORY_PATH), { recursive: true });
    assert.deepEqual(violations({ root, files: new Map(), served: SERVED }), [INVENTORY_PATH + ': inventory cannot be read (EISDIR)']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// AC10.1: the MCP route's single-issue row names gh-read.js issue beside gh issue view, so a swapped
// step in an environment without gh still finds its issue_read mapping.
const TRANSPORT_PATH = 'plugin/skills/_shared/github-write-transport.md';
const singleIssueRow = (text) => text.split('\n').find((l) => l.startsWith('| Get a single issue by number'));
function assertSingleIssueRow(text) {
  const line = singleIssueRow(text);
  assert.ok(line, 'github-write-transport.md has no "| Get a single issue by number" row');
  assert.ok(line.includes('gh issue view'), 'the single-issue row does not name gh issue view');
  assert.ok(line.includes('gh-read.js issue'), 'the single-issue row does not name gh-read.js issue');
}

test('AC10.1: the MCP single-issue row names gh-read.js issue', () => {
  const original = readText(path.join(REPO_ROOT, TRANSPORT_PATH));
  assertSingleIssueRow(original);
  const line = singleIssueRow(original);
  const mutated = original.replace(line, line.split('gh-read.js issue').join(''));
  assert.notEqual(mutated, original);
  assert.throws(() => assertSingleIssueRow(mutated), { message: 'the single-issue row does not name gh-read.js issue' });
  const noGh = original.replace(line, line.split('gh issue view').join(''));
  assert.notEqual(noGh, original);
  assert.throws(() => assertSingleIssueRow(noGh), { message: 'the single-issue row does not name gh issue view' });
});

// AC3.1: /flow's Resolution reads the record through gh-read.js, never a typed gh issue view.
const MATERIALIZE_PATH = 'plugin/skills/flow/materialize.md';
const MATERIALIZE_READ = 'gh-read.js" issue {n} --json number,title,body,labels,url';
const MATERIALIZE_GH_VIEW = 'gh issue view {n} --json number,title,body,labels,url';
function assertMaterializeRead(text) {
  assert.ok(text.includes(MATERIALIZE_READ), 'materialize.md does not read the record through gh-read.js');
  assert.ok(!text.includes(MATERIALIZE_GH_VIEW), 'materialize.md still names gh issue view {n} --json number,title,body,labels,url');
}

test('AC3.1: materialize reads the record through gh-read.js', () => {
  const original = readText(path.join(REPO_ROOT, MATERIALIZE_PATH));
  assertMaterializeRead(original);
  const reverted = original.split('node "${CLAUDE_PLUGIN_ROOT}/bin/' + MATERIALIZE_READ).join(MATERIALIZE_GH_VIEW);
  assert.notEqual(reverted, original);
  assert.throws(() => assertMaterializeRead(reverted), { message: 'materialize.md does not read the record through gh-read.js' });
  const both = original + '\n' + MATERIALIZE_GH_VIEW + '\n';
  assert.notEqual(both, original);
  assert.throws(() => assertMaterializeRead(both), { message: 'materialize.md still names gh issue view {n} --json number,title,body,labels,url' });
});

test('live corpus: every occurrence decided, every row resolves', () => {
  const corpus = loadCorpus(REPO_ROOT);
  const mergeOccurrences = MERGE_PATH_FILES.reduce((n, f) => {
    assert.ok(corpus.has(f), f + ' is not in the swept corpus');
    return n + findOccurrences(corpus.get(f)).length;
  }, 0);
  assert.ok(mergeOccurrences > 0, 'no occurrence found in the five merge-path files — the sweep is vacuous');
  const v = violations({ root: REPO_ROOT });
  assert.deepEqual(v, [], v.join('\n'));
  const rows = parseInventory(readText(path.join(REPO_ROOT, INVENTORY_PATH)));
  assert.equal(rows.filter((r) => r.outcome === 'kept' && r.reason === 'merge step').length, mergeOccurrences);
});

// AC9.1: docs/skill-authoring.md states the read-path rule.
const AUTHORING_PATH = 'docs/skill-authoring.md';
const AUTHORING_HEADING = '## Reading GitHub state in skill text';
const RULE_FACTS = [
  [/gh-read\.js" issue\|pr/, 'gh-read.js'],
  [/pr-checks\.js" --pr/, 'pr-checks.js --pr'],
  [/Add `--fresh`/, '--fresh'],
  ...MERGE_PATH_FILES.map((f) => [new RegExp('`' + path.basename(f).replace(/\./g, '\\.') + '`'), path.basename(f)]),
  [/\*\*exit 1\*\*/, 'exit 1'],
  [/\*\*exit 4\*\*/, 'exit 4'],
  ...CLOSED_REASONS.map((r) => [new RegExp('`' + r + '`'), 'reason ' + r]),
  [/github-read-text-inventory\.md/, 'github-read-text-inventory.md'],
];

test('AC9.1: skill-authoring states the read-path rule', () => {
  const section = sectionOf(readText(path.join(REPO_ROOT, AUTHORING_PATH)), AUTHORING_HEADING);
  const missingOf = missingFactsOf(RULE_FACTS);
  assert.deepEqual(missingOf(section), []);
  assertEachPatternGoesRed(section, RULE_FACTS, missingOf);
});
