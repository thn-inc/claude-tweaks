'use strict';
// tests/specify-part-check-conformance.test.js — #6399 Task 3: /claude-tweaks:specify's decomposition runs
// the part check on an approved parts list, before the blockers check, settling every part's body against
// the storyboard. Pins decomposition-mode.md's `### Part check`, Step 9's line and the mechanical-handoff
// row. The prose is new, so every assertion proves go-red on a mutated in-memory copy
// (.claude/skills/skill-prose-conformance-tests/SKILL.md).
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
const HAND = read('plugin/skills/specify/mechanical-handoff.md');
const SUB = read('plugin/skills/specify/record-creation-subissues.md');
const GRAPH = read('docs/skill-graph.md');

const PC_HEAD = '### Part check (approved parts list)';
const BC_HEAD = '### Blockers check (approved parts list)';

function between(text, start, end, label) {
  const a = text.indexOf(start);
  assert.notEqual(a, -1, `${label}: start marker missing`);
  const b = text.indexOf(end, a + start.length);
  assert.notEqual(b, -1, `${label}: end marker missing`);
  return text.slice(a, b);
}
const PC = (text) => between(text, PC_HEAD, BC_HEAD, 'part check');
const GRAPH_ROW = (text) => between(text, '| `/design` | Decomposition', ' Parts for another repository are left', 'graph row');
const FENCE = (text) => text.split('```markdown')[1].split('```')[0];
const whole = (text) => text;

const lit = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
function pin(region, text, facts) {
  const list = facts.map((f) => [lit(f), f]);
  const missingOf = missingFactsOf(list);
  const body = region(text);
  assert.deepEqual(missingOf(body), [], 'missing facts');
  assertEachPatternGoesRed(body, list, missingOf);
}

const BRIEF_CALL = 'design-session.js" brief --folder "{folder}" --reader part-check --units "{units file}"';
const CHECK_CALL = 'design-session.js" check-parts --folder "{folder}" --units "{units file}" --reply "{reply file}"';
const LINE = 'Part check: {checked} parts checked, {changed} changed, {asked} asked';

test('the part check sits directly above the blockers check', () => {
  const order = (text) => {
    const pc = text.indexOf(PC_HEAD);
    const bc = text.indexOf(BC_HEAD);
    assert.notEqual(pc, -1, 'part check heading missing');
    assert.notEqual(bc, -1, 'blockers check heading missing');
    assert.ok(pc < bc, 'part check must come before the blockers check');
    // a heading is a `### ` not opening a backticked citation
    assert.equal(text.slice(pc, bc).split(/(?<!`)### /).length, 2, 'no heading between the two');
  };
  order(DM);
  // go-red: the heading gone, or moved below the blockers check, throws
  assert.throws(() => order(DM.replace(PC_HEAD, '### Something else')), /part check heading missing/);
  const section = PC(DM);
  const rest = DM.replace(section, '');
  const at = rest.indexOf('### Sizing Guidelines', rest.indexOf(BC_HEAD));
  const moved = rest.slice(0, at) + section + rest.slice(at);
  assert.throws(() => order(moved), /before the blockers check/);
});

test('the section names both CLI calls, the reader model, and one batched question', () => {
  pin(PC, DM, [
    BRIEF_CALL,
    CHECK_CALL,
    '`/claude-tweaks:design`\'s `## Model`',
    'then one `AskUserQuestion`',
    '| # | Part | Against | Where | Part says | Source says | Recommended |',
  ]);
});

test('both CLI calls are ones the CLI accepts', () => {
  assert.ok(PC(DM).includes(BRIEF_CALL) && PC(DM).includes(CHECK_CALL), 'calls not found in the section');
  const sub = (s) => s.replace('"{folder}"', '/d').replace('"{units file}"', '/u.json').replace('"{reply file}"', '/r.txt').split(' ');
  const brief = parseArgs(sub(BRIEF_CALL.replace('design-session.js" ', '')));
  assert.equal(brief.verb, 'brief');
  assert.deepEqual(brief.flags, { '--folder': '/d', '--reader': 'part-check', '--units': '/u.json' });
  const check = parseArgs(sub(CHECK_CALL.replace('design-session.js" ', '')));
  assert.equal(check.verb, 'check-parts');
  assert.deepEqual(check.flags, { '--folder': '/d', '--units': '/u.json', '--reply': '/r.txt' });
  // go-red: a misspelt flag is refused, so the parse measures the literal
  assert.throws(() => parseArgs(['check-parts', '--unit', '/u.json']), /unknown flag/);
  // go-red: with the heading gone the section cannot be found, so the literals are read from it
  assert.throws(() => PC(DM.replace(PC_HEAD, '### Something else')), /part check: start marker missing/);
});

test('the create loop runs the part check, then the blockers check, before the first create', () => {
  pin(whole, SUB, [
    'On an approved parts list, run `decomposition-mode.md`\'s `### Part check`, then its `### Blockers check`, after this pre-pass and before the first create, and create the parts either check\'s no-human branch names without `ready`.',
    'On an approved list the part check ran on, `$SUB_ISSUE_BODY` is that unit\'s settled body from the part check, written as given and never re-drafted.',
  ]);
});

test('a part the part check holds is created without ready whatever the blockers check prints', () => {
  pin(PC, DM, [
    'every part a staged row names is held: created without `ready` whatever the blockers check then prints, `none — no blockers table` and `kept` included.',
  ]);
  pin(whole, SUB, [
    '**No `ready` on a part the blockers check or the part check holds.**',
    'the run\'s summary names the check that held the part (`part check` or `blockers check`) as the reason',
  ]);
  pin(whole, HAND, [
    'the names of the parts it holds (none when nothing was staged)',
    'creates the held parts without `ready` whatever the Blockers check result says',
    'never redraft it; create these parts without `ready`: {names, or none}]',
  ]);
});

test('the delegated subagent\'s output format names the Part check block', () => {
  pin((t) => between(t, 'OUTPUT FORMAT (required):', 'Status line (required):', 'output format'), HAND, [
    '`### Part check` with its `Part check:` line (render only on the approved branch)',
    '`### Blockers check` with its `Blockers check:` line (render only on the approved branch)',
  ]);
});

test('the limit step-down is recorded without asking, and checked and whereUnchecked are read from check-parts', () => {
  pin(PC, DM, [
    'A `limit` step-down is not asked here: record the gap without asking',
    '`{checked}` is `check-parts`\' `checked`, which leaves filed units out',
    'when `check-parts` printed `whereUnchecked: true` (the storyboard is not markdown) check each finding\'s `where` by hand too',
  ]);
});

test('the section never edits the digest-covered sections and records a departure in Decisions', () => {
  pin(PC, DM, [
    'Never edit `design.md`\'s `## Frame`, `## Approaches` or `## Parts`',
    'approval digest',
    'recorded in `## Decisions` only',
  ]);
});

test('the blockers check gets its own units file with no filed unit', () => {
  pin(PC, DM, [
    'separate from the blockers check\'s units file',
    'Write the blockers check\'s units file (`filing.file` units only, never a `filed` unit) from the settled bodies',
  ]);
  pin((t) => between(t, BC_HEAD, '### Sizing Guidelines', 'blockers check'), DM, [
    'from the part check\'s settled bodies',
  ]);
});

test('the not-run forms cover every reason the brief and check-parts can refuse with', () => {
  pin(PC, DM, [
    '`Part check: not run — no parts to check`',
    '`Part check: not run — reader {status}`',
    'whatever its findings say) → re-prompt the same agent once with `SendMessage`, then run `check-parts` again. Still not done',
    '`Part check: not run — no storyboard`',
    '`Part check: not run — readers used`',
    '`Part check: not run — reply unusable`',
  ]);
});

test('the closeout lists every not-run reason', () => {
  pin(whole, CLOSE, ['(`no storyboard`, `no parts to check`, `readers used`, `reply unusable` or `reader {status}`)']);
});

test('Step 9 renders the part check line under an optional heading above the blockers check', () => {
  pin(FENCE, CLOSE, ['### Part check (optional — render only on the approved branch)', LINE]);
  const fence = FENCE(CLOSE);
  assert.ok(fence.indexOf('### Part check (') < fence.indexOf('### Blockers check ('), 'part check block above the blockers block');
  pin(whole, CLOSE, ['`Part check: not run — {reason}`']);
});

test('the mechanical handoff carries the part check result and the settled bodies', () => {
  pin(whole, HAND, [
    '| Part check result (omit unless the approved branch ran it) |',
    'every unit\'s body as settled',
    'never re-drafts',
    '[Part check result — omit unless the approved branch ran it:',
  ]);
});

test('skill-graph\'s /design row names the part check ahead of the blocker check', () => {
  pin(GRAPH_ROW, GRAPH, [
    'preceded by the part check, which runs through `design-session.js brief --reader part-check` and `check-parts`',
    'dispatches its reader per `/design`\'s `## Model`',
  ]);
});
