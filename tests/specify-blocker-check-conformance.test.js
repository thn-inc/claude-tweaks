'use strict';
// tests/specify-blocker-check-conformance.test.js — #6404 Task 3: /claude-tweaks:specify's decomposition
// runs the blocker check on an approved parts list that has a blockers table, before the first record is
// created, and records it at design filing. Pins decomposition-mode.md's `### Blockers check`, its no-gate
// exception and Implicit Dependency Detection paragraph, the pointer in record-creation-subissues.md, the
// mechanical-handoff row, Step 9's line and step-10-file.md. The prose is new, so every assertion proves
// go-red on a mutated in-memory copy (.claude/skills/skill-prose-conformance-tests/SKILL.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEachPatternGoesRed } = require('./helpers/conformance-asserts');
const { parseArgs } = require('../plugin/bin/design-session');

const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(path.join(ROOT, rel)).replace(/\s+/g, ' ');
const DM = read('plugin/skills/specify/decomposition-mode.md');
const CLOSE = read('plugin/skills/specify/decomposition-mode-closeout.md');
const SUB = read('plugin/skills/specify/record-creation-subissues.md');
const HAND = read('plugin/skills/specify/mechanical-handoff.md');
const STEP10 = read('plugin/skills/design/step-10-file.md');
const GRAPH = read('docs/skill-graph.md');

function between(text, start, end, label) {
  const a = text.indexOf(start);
  assert.notEqual(a, -1, `${label}: start marker missing`);
  const b = text.indexOf(end, a + start.length);
  assert.notEqual(b, -1, `${label}: end marker missing`);
  return text.slice(a, b);
}
const BC = (text) => between(text, '### Blockers check (approved parts list)', '### Sizing Guidelines', 'blockers check');
const IDD = (text) => between(text, '### Implicit Dependency Detection', '> **Algorithm shared', 'implicit dependency detection');
const NOGATE = (text) => between(text, '- **No gate changes an approved part.**', '### Landscape reads', 'no-gate rule');
const GRAPH_ROW = (text) => between(text, '| `/design` | Decomposition', ' Parts for another repository are left', 'graph row');
const whole = (text) => text;

// Each fact is a literal phrase; the texts are whitespace-collapsed, and each fact is proven alone to go red.
const lit = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
function pin(region, text, facts) {
  const list = facts.map((f) => [lit(f), f]);
  const missingOf = missingFactsOf(list);
  const body = region(text);
  assert.deepEqual(missingOf(body), [], 'missing facts');
  assertEachPatternGoesRed(body, list, missingOf);
}

const LINE = 'Blockers check: {checked} rows checked, {flagged} flagged — ';
const NONE_LINE = 'Blockers check: none — no blockers table';

test('AC6.1: the check runs after every unit is drafted and before the first record is created', () => {
  pin(BC, DM, [
    'in the main thread, after `record-creation-subissues.md`\'s Risk flags pre-pass has drafted every unit\'s body and key files',
    'and before the first record is created',
    'Judge every unit\'s risk first, per that file\'s Scoring; the create loop uses those risks unchanged',
  ]);
});

test('AC6.1: its flags are asked in one batched question', () => {
  pin(BC, DM, [
    'render one batch table (`| # | Part | Other part | Kind | Blocks | Flag | Evidence |`, one row per flag, and one row per `uncarried` pair with Flag `not in the blockers table`)',
    'then one `AskUserQuestion`: `Keep the blockers as approved (Recommended)` / `Change them — the design goes back for a new approval`',
    'One answer covers the whole batch.',
  ]);
});

test('AC6.1: keep creates every part as usual; change creates no record and stops naming design', () => {
  pin(BC, DM, [
    'Keep → every part is created as usual and the `uncarried` pairs get no link.',
    'Change → create no record and stop with the no-gate stop that names `/claude-tweaks:design {argument}`',
    'the check runs again on the re-approved order',
  ]);
});

test('AC6.1: with no human reachable both parts of every flagged row, high-risk-beside included, are created without ready', () => {
  pin(BC, DM, [
    'Stage the question the way `red-team.md`\'s write-back step 5 stages a decision-worthy finding',
    'both parts of every row flagged `collide`, `maybe-code`, `maybe-loose` or `no-overlap`, and both parts of every `high-risk-beside` row',
    'Every other part is created as usual, the units of an `uncarried` pair included.',
    'The check never changes a blocker and never clears `ready` by itself.',
  ]);
});

test('AC6.1: a pair the blockers table carries is not asked about again by the overlap detection', () => {
  pin(IDD, DM, [
    'On an approved list with a blockers table, a pair of new units that a blockers row carries (a `yes` row, or a `no` row with its `Needs`) is not asked about again',
    'a pair of new units no row carries is the check\'s `uncarried` and joins its batched question instead of being asked one part at a time',
    'Overlaps with open records are asked as before.',
  ]);
});

test('the no-gate rule names the blockers check\'s no-human branch as its exception', () => {
  pin(NOGATE, DM, [
    'The one exception is `### Blockers check`\'s no-human branch: it creates the parts concerned without `ready` and goes on.',
  ]);
});

test('the check runs in the main thread, before the mechanical handoff when Steps 3-9 are delegated', () => {
  pin(BC, DM, [
    'the check itself runs before `mechanical-handoff.md`\'s dispatch, right after the pre-pass, as the pre-pass itself does.',
  ]);
  pin(whole, HAND, [
    'Blockers check result (omit unless the approved branch ran it)',
    '`decomposition-mode.md`\'s `### Blockers check`, run in the main thread before this dispatch',
    'the `Blockers check:` line and the names of the parts to create without `ready` (none when kept)',
    '[Blockers check result — omit unless the approved branch ran it: the `Blockers check:` line; create these parts without `ready`: {names, or none}]',
  ]);
});

test('the check-blockers call is one the CLI accepts', () => {
  const m = BC(DM).match(/node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/design-session\.js" (check-blockers --folder "\{folder\}" --units "\{units file\}")/);
  assert.ok(m, 'call not found');
  const argv = m[1].replace('"{folder}"', '/d').replace('"{units file}"', '/u.json').split(' ');
  const out = parseArgs(argv);
  assert.equal(out.verb, 'check-blockers');
  assert.deepEqual(out.flags, { '--folder': '/d', '--units': '/u.json' });
  assert.throws(() => parseArgs(['check-blockers', '--unit', '/u.json']), /unknown flag/);
  assert.throws(() => parseArgs(['check-blockers', '--units']), /--units needs a value/);
});

test('record-creation-subissues.md points to the check from the risk-flags pre-pass', () => {
  pin(whole, SUB, [
    'On an approved parts list, run `decomposition-mode.md`\'s `### Part check`, then its `### Blockers check`, after this pre-pass and before the first create, and create the parts either check\'s no-human branch names without `ready`.',
  ]);
});

test('a part the blockers check holds is created without ready, mechanically, under both backends', () => {
  pin(whole, SUB, [
    '**No `ready` on a part the blockers check or the part check holds.**',
    'set `SUB_ISSUE_HELD=1` before the create fence below (empty for every other part)',
    'sets `SUB_ISSUE_GATE` to `1` right after the `ready-gate.js` call, only when it is `0`',
    'an exit 2 stays 2 and the create fails as above',
    'Both backends read it, so neither `--label ready` nor `stage: \'ready\'` is added',
    'the run\'s summary names the check that held the part (`part check` or `blockers check`) as the reason',
  ]);
});

test('a pair the check carries or settles leaves the groups Step 4 links from, delegated runs included', () => {
  pin(IDD, DM, [
    'A pair the check carries, settles or stages is left out of the groups passed to Step 4\'s linking pass, so Step 4 never clears `ready` on it.',
  ]);
  pin(whole, HAND, [
    'A pair the blockers check carries, settles or stages is left out of the Dependency graph row\'s file-overlap groups',
  ]);
});

test('the check runs on every approved branch and the CLI exit decides whether a table exists', () => {
  pin(BC, DM, [
    'exited 0, run this check in the main thread',
    'Exit 1 (`no-blockers-table`) decides that the folder has no blockers table',
  ]);
});

test('Step 9 renders the line under an optional heading, outside the fenced template', () => {
  const fence = CLOSE.split('```markdown')[1].split('```')[0];
  assert.ok(!fence.includes('approved branch only'), 'no approved-branch note inside the template');
  assert.ok(fence.includes('### Blockers check (optional — render only on the approved branch)'));
  pin(whole, CLOSE, ['The `Blockers check:` line reads `Blockers check: none — no blockers table` when the check printed that.']);
});

test('AC7.1: step-10-file.md names the Blockers check line, the same literal decomposition-mode.md defines', () => {
  const texts = [['decomposition-mode.md', BC(DM)], ['decomposition-mode-closeout.md', CLOSE], ['step-10-file.md', STEP10]];
  for (const [name, text] of texts) {
    assert.ok(text.includes(LINE), `${name} lacks the line literal`);
    assert.ok(text.includes(NONE_LINE), `${name} lacks the none line`);
  }
  pin(whole, STEP10, [
    'The `Blockers check:` line below the `Parent:` lines is the line from',
    'When decomposition stopped on the blockers check\'s change answer, write `## Filing` with `Status: in-progress` and the line ending `changed`, then stop: the order goes back for a new approval.',
    'the line reads `Blockers check: {checked} rows checked, {flagged} flagged — changed`',
    'Set `## Approval` back to `Status: in-progress` and remove its `Approved:` line, as step 9\'s approval rule does, so `status` resumes at step 9; change the blockers in step 8 first, then approve again in step 9.',
  ]);
});

test('skill-graph\'s /design row names check-blockers', () => {
  pin(GRAPH_ROW, GRAPH, ['through `design-session.js check-approval`, runs the blocker check through `check-blockers`']);
});

const HELD_LINE = 'SUB_ISSUE_GATE=$? if [ -n "$SUB_ISSUE_HELD" ] && [ "$SUB_ISSUE_GATE" = "0" ]; then SUB_ISSUE_GATE=1; fi';
const countOf = (text, s) => text.split(s).length - 1;

test('the held-part override sits inside both create fences, right after the gate call and before the exit-2 check', () => {
  assert.equal(countOf(SUB, HELD_LINE), 2);
  // go-red: with the line gone from one fence the count drops, so it measures the fences
  assert.equal(countOf(SUB.replace(HELD_LINE, 'SUB_ISSUE_GATE=$?'), HELD_LINE), 1);
  const at = SUB.indexOf(HELD_LINE);
  const exit2 = SUB.indexOf('if [ "$SUB_ISSUE_GATE" = "2" ]', at);
  assert.notEqual(exit2, -1);
  assert.equal(exit2, at + HELD_LINE.length + 1, 'the exit-2 check follows the override directly');
});

test('the delegated path carries the judged risk per unit and takes it, not judges it again', () => {
  pin(BC, DM, ['When Steps 3-9 are delegated, the handoff carries every unit\'s judged `risk`, and the delegated Step 3 takes it as written;']);
  pin(whole, HAND, [
    'Judged risk per unit (omit unless the approved branch ran the blockers check)',
    'Step 3 takes each unit\'s `risk` as given and never judges it again',
    '[Judged risk per unit — omit unless the approved branch ran the blockers check: {unit name: low | medium | high, one per unit}; take each as given, never judge it again]',
  ]);
  pin(whole, SUB, ['On an approved list the blockers check ran on, `risk` is the one the check used — taken, not judged']);
});

test('step 10 handles the change answer before the parts check, which opens with Otherwise', () => {
  const MSG = 'change answer must come before the parts check';
  const order = (text) => {
    const change = text.indexOf('When decomposition stopped on the blockers check\'s change answer');
    const parts = text.indexOf('Otherwise run `parts --folder "{folder}"`');
    assert.notEqual(change, -1, 'change paragraph missing');
    assert.notEqual(parts, -1, 'parts check missing');
    assert.ok(change < parts, MSG);
  };
  order(STEP10);
  // go-red: the two paragraphs swapped (the old order) throw the ordering message
  const change = STEP10.match(/When decomposition stopped on the blockers check's change answer.*?approve again in step 9\./)[0];
  const parts = STEP10.match(/Otherwise run `parts --folder.*?run section 2 again\./)[0];
  const swapped = STEP10.replace(change, '@@C').replace(parts, change).replace('@@C', parts);
  assert.notEqual(swapped, STEP10);
  assert.throws(() => order(swapped), { message: MSG });
  pin(whole, STEP10, ['the order goes back for a new approval. No part is checked.']);
});
