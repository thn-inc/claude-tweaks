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
  'leave-open-status': /`Leave PR open`: log the same way \(`--status KEPT-PROMPT`\)/,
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

const CITE = /needs-human-merge-ask\.md/;
const CITATION_SITES = {
  'wrap-up summary-template.md report header': ['plugin', 'skills', 'wrap-up', 'summary-template.md'],
  'review-console.md carve-out': ['plugin', 'skills', 'wrap-up', 'review-console.md'],
  'merge-mode.md confirmation': ['plugin', 'skills', 'wrap-up', 'merge-mode.md'],
  'flow summary-template.md merge rows': ['plugin', 'skills', 'flow', 'summary-template.md'],
};

test('AC2.1: every site that owes or renders the merge decision cites the ask file', () => {
  for (const [name, p] of Object.entries(CITATION_SITES)) {
    const text = read(...p);
    assert.match(text, CITE, name);
    const mutated = text.replaceAll('needs-human-merge-ask.md', 'x.md');
    assert.notStrictEqual(mutated, text, name);
    assert.doesNotMatch(mutated, CITE, name);
  }
});

const fs = require('fs');
const HEADER_LINE = /`header`: `"Merge"`/;
const filesHoldingHeader = (entries) => entries.filter(([, text]) => HEADER_LINE.test(text)).map(([rel]) => rel);
const walkMd = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walkMd(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []);

test('AC2.1: the question is stated once', () => {
  const entries = walkMd(path.join(ROOT, 'plugin', 'skills')).map((f) => [
    path.relative(ROOT, f).split(path.sep).join('/'), readText(f)]);
  assert.deepStrictEqual(filesHoldingHeader(entries), ['plugin/skills/wrap-up/needs-human-merge-ask.md']);
  const extra = [...entries, ['plugin/skills/x/extra.md', 'the `header`: `"Merge"` again']];
  assert.strictEqual(filesHoldingHeader(extra).length, 2);
});

test('AC1.2, AC3.1: no merge-decision line tells the agent to report it in plain text', () => {
  const BAD = /merge[^\n]{0,80}in plain text|in plain text[^\n]{0,80}merge/i;
  const dirs = [['plugin', 'skills', 'wrap-up'], ['plugin', 'skills', 'flow']];
  for (const dir of dirs) {
    const abs = path.join(ROOT, ...dir);
    for (const f of fs.readdirSync(abs).filter((n) => n.endsWith('.md'))) {
      const bad = readText(path.join(abs, f)).split('\n').filter((l) => BAD.test(l));
      assert.deepStrictEqual(bad, [], dir.join('/') + '/' + f);
    }
  }
  assert.match('Report the merge decision to the user in plain text.', BAD);
  assert.doesNotMatch('Report the run status in plain text.', BAD);
});

test('AC3.1: summary-template calls its merge rows handoffs, not the ask', () => {
  const SENT = /merge decision itself is asked by `wrap-up\/needs-human-merge-ask\.md`/;
  const text = flat(read('plugin', 'skills', 'flow', 'summary-template.md'));
  assert.match(text, SENT);
  const mutated = text.replace(SENT, 'x');
  assert.notStrictEqual(mutated, text);
  assert.doesNotMatch(mutated, SENT);
});

test('review-console carve-out pointer keeps the unattended branch question-free', () => {
  const PTR = /the merge decision this leaves owed is asked by `needs-human-merge-ask\.md`/;
  const text = flat(read('plugin', 'skills', 'wrap-up', 'review-console.md'));
  const m = text.match(PTR);
  assert.ok(m, 'pointer present');
  assert.doesNotMatch(m[0], /AskUserQuestion/);
  const mutated = text.replace(PTR, 'x');
  assert.notStrictEqual(mutated, text);
  assert.doesNotMatch(mutated, PTR);
});
