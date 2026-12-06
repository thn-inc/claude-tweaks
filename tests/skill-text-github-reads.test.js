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
  INVENTORY_PATH, CLOSED_REASONS, MERGE_PATH_FILES, READ_STATES,
  findOccurrences, parseInventory, resolveRow, loadCorpus, violations,
} = require('./helpers/github-read-inventory.js');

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
  for (const reason of CLOSED_REASONS) {
    const file = reason === 'merge step' ? MERGE_PATH_FILES[0] : 'plugin/skills/x.md';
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

test('AC5.1: an unserved field on a gh-read.js line fails', () => {
  const original = doc('Run ' + GH_READ + ' issue {n} --json number,body');
  assert.deepEqual(check({ 'a.md': original }, inv()), []);
  const mutated = original.replace('--json number,body', '--json number,comments');
  assert.notEqual(mutated, original);
  assert.deepEqual(check({ 'a.md': mutated }, inv()), ['a.md:3: gh-read.js issue asks for unserved field comments']);
  // A served pr field through --raw, and a placeholder field list, are both clean.
  assert.deepEqual(check({ 'a.md': doc('SHA=$(' + GH_READ + ' pr {pr} --raw headRefOid)') }, inv()), []);
  assert.deepEqual(check({ 'a.md': doc('Run ' + GH_READ + ' issue {n} --json {fields}') }, inv()), []);
  // The kind decides the field list: headRefOid is served for pr, not for issue.
  const prRaw = doc('Run ' + GH_READ + ' pr {pr} --raw headRefOid');
  const issueRaw = prRaw.replace('gh-read.js" pr', 'gh-read.js" issue');
  assert.notEqual(issueRaw, prRaw);
  assert.deepEqual(check({ 'a.md': prRaw }, inv()), []);
  assert.deepEqual(check({ 'a.md': issueRaw }, inv()), ['a.md:3: gh-read.js issue asks for unserved field headRefOid']);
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
  assert.deepEqual(check({ 'a.md': original }, inv()), []);
  for (const flag of [' -q .body', " --jq '.body'"]) {
    const mutated = original.replace('--json body', '--json body' + flag);
    assert.notEqual(mutated, original);
    assert.deepEqual(check({ 'a.md': mutated }, inv()), ['a.md:3: gh-read.js line carries -q/--jq'], flag);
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
  assert.deepEqual(check({ 'a.md': cont }, inv()), []);
  const contBad = cont.replace('number,body', 'number,comments');
  assert.notEqual(contBad, cont);
  assert.deepEqual(check({ 'a.md': contBad }, inv()), ['a.md:2: gh-read.js issue asks for unserved field comments']);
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
  assert.deepEqual(check({ 'a.md': swapped }, inv()), []);
  const bad = swapped.replace('number,body', 'number,comments');
  assert.notEqual(bad, swapped);
  assert.deepEqual(check({ 'a.md': bad }, inv()), ['a.md:3: gh-read.js issue asks for unserved field comments']);
});

test('a missing inventory is reported as missing', () => {
  const root = scratchDir('gh-read-inv-');
  try {
    assert.deepEqual(violations({ root, files: new Map(), served: SERVED }), [INVENTORY_PATH + ': inventory is missing']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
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
