'use strict';
// #6911: the needs-human merge question is one AskUserQuestion on a human's turn (the #4666 finding:
// the ask had been left to prose). Reads live prose: these files are the declared contract ([IL-80] carve-out).
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEachPatternGoesRed } = require('./helpers/conformance-asserts');

const ROOT = path.join(__dirname, '..');
const read = (...p) => readText(path.join(ROOT, ...p));
const flat = (s) => s.replace(/\s+/g, ' ');

const factPairs = (facts) => Object.entries(facts).map(([name, re]) => [re, name]);
const factsMissingFrom = (text, facts) => missingFactsOf(factPairs(facts))(text);
const assertEachFactGoesRed = (text, facts) => {
  const pairs = factPairs(facts);
  assertEachPatternGoesRed(text, pairs, missingFactsOf(pairs));
};

const ASK = flat(read('plugin', 'skills', 'wrap-up', 'needs-human-merge-ask.md'));

const ASK_FACTS = {
  'ask-tool': /exactly one `AskUserQuestion` call/,
  header: /`header`: `"Merge"`/,
  'not-console-header': /never `"Review Console"`/,
  'merge-option': /Two options, `Merge` \(description/,
  'leave-open-option': /and `Leave PR open` \(description/,
  'one-recommended': /exactly one marked `\(Recommended\)`/,
  'leave-open-recommended': /always `Leave PR open \(Recommended\)`/,
  'outcome-line': /`Needs-human merge ask: \{outcome\} — PR #\{pr\}`/,
  'needs-human-trigger': /`assess-agent-autonomy verdict needs-human`/,
  'leave-open-trigger': /`recheck-merge leave-open`/,
  'human-chose-not-owed': /"Approve all, leave PR open" is a human's answer and owes nothing/,
  'headless-skip': /a Task subagent \(a `\/claude-tweaks:dispatch` call included\) or a scheduled Routine skips this file/,
  'hub-session-asks': /a hub-spawned one included/,
  'human-turn': /the human-turn sentence in `merge-mode\.md`'s "What it is"/,
  'kept-prompt-status': /--status KEPT-PROMPT --section/,
  'record-number': /`\{n\}` being the run's record number/,
  'merge-route': /follow `merge-mode\.md` from its "Resolve the run" section/,
  confirmation: /this answer is the human merge confirmation, so/,
  'never-plain-text': /never as prose or a Next Actions line/,
  placement: /Phase 4, after the phase-trace report, so/,
};

test('AC1.1: the ask file states every fact of the needs-human merge question', () => {
  assert.deepStrictEqual(factsMissingFrom(ASK, ASK_FACTS), []);
});

test('AC1.1 control: each ask fact goes red when removed', () => {
  assertEachFactGoesRed(ASK, ASK_FACTS);
});

test('header is not Review Console', () => {
  const HEADER_RE = /`header`: `"([^"]+)"`/;
  assert.strictEqual(ASK.match(HEADER_RE)[1], 'Merge');
  const mutated = ASK.replace('`header`: `"Merge"`', '`header`: `"Review Console"`');
  assert.notStrictEqual(mutated, ASK);
  assert.throws(() => assert.strictEqual(mutated.match(HEADER_RE)[1], 'Merge'), assert.AssertionError);
});
