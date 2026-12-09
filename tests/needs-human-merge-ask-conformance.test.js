'use strict';
// #6911: the needs-human merge question is one AskUserQuestion on a human's turn (the #4666 finding:
// the ask had been left to prose). Reads live prose: these files are the declared contract ([IL-80] carve-out).
// The plugin/skills walks are absence sweeps (a banned phrase, a second copy): only a reintroduction turns them red.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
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
  'outcome-line': /`Needs-human merge ask: \{merge-outcome\} — PR #\{pr\}`/,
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
  placement: /The phase-trace report stays the last step wrap-up's Phase 4 renders; this ask runs after it/,
  'reason-source': /`\{reason\}` being merge-check's `RATIONALE:` line rendered earlier in this session/,
  'reason-omitted': /the question omits ` \(\{reason\}\)` — never invent one/,
  'multispec-parent-dir': /reads the same four conditions against `\$MULTISPEC_PARENT_DIR`/,
  'multispec-placement': /asks at `flow\/multispec-review-console\.md`'s Shared teardown step 2, right after that step's recheck leaves the bundle PR open on a needs-human verdict and before steps 3-6/,
  'multispec-outcome-carries': /That pr-first-merge outcome replaces step 2's leave-open outcome for the rest of Shared teardown \(steps 3-6\): a `merged` outcome gives step 3 its `merged:` release reason and `\$LINK` \(the merge commit sha\), and lifts step 6's "leave PR open" rule that keeps the worktree/,
  'multispec-leave-open-description': /the `Leave PR open` description reading `"End the run pending-review; PR #\{pr\} stays open for a human merge"`/,
  'multispec-human-approved': /with `tag: human-approved` in place of `fast-lane`/,
  'multispec-leave-open': /`Leave PR open` continues teardown as today/,
  'dry-run-never-asks': /A `--dry-run` wrap-up or a run whose verify exited 3 \(`BLOCKED`\) never asks/,
  'other-result-leaves-open': /Any other result — the question dismissed or denied, a tool error, or a free-text reply — is `Leave PR open`/,
  'only-merge-merges': /only a `Merge` answer merges/,
  'log-failure': /a second failure never blocks or changes the answer's action/,
  'multispec-any-spec': /\(c\) the needs-human line in the parent's `decisions\.md` or in any one spec's \(an unreadable file counts as carrying none\)/,
  'contract-row': /the post-report stop `_shared\/auto-mode-contract\.md`'s "What `auto` does NOT silence" table lists/,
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
  'multispec-review-console.md Shared teardown step 2': ['plugin', 'skills', 'flow', 'multispec-review-console.md'],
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

const HEADER_LINE = /`header`: `"Merge"`/;
const filesHoldingHeader = (entries) => entries.filter(([, text]) => HEADER_LINE.test(text)).map(([rel]) => rel);
const walkMd = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const full = path.join(dir, e.name);
  if (e.isDirectory()) return walkMd(full);
  return e.name.endsWith('.md') ? [full] : [];
});

test('AC2.1: the question is stated once', () => {
  const entries = walkMd(path.join(ROOT, 'plugin', 'skills')).map((f) => [
    path.relative(ROOT, f).split(path.sep).join('/'), readText(f)]);
  assert.deepStrictEqual(filesHoldingHeader(entries), ['plugin/skills/wrap-up/needs-human-merge-ask.md']);
  const extra = [...entries, ['plugin/skills/x/extra.md', 'the `header`: `"Merge"` again']];
  assert.strictEqual(filesHoldingHeader(extra).length, 2);
});

test('AC1.2, AC3.1: no merge-decision line tells the agent to report it in plain text', () => {
  const BAD = /merge[^\n]{0,80}in plain text|in plain text[^\n]{0,80}merge/i;
  for (const f of walkMd(path.join(ROOT, 'plugin', 'skills'))) {
    const bad = readText(f).split('\n').filter((l) => BAD.test(l));
    assert.deepStrictEqual(bad, [], path.relative(ROOT, f));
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
  assert.match(text, PTR, 'pointer present');
  const mutated = text.replace(PTR, 'x');
  assert.notStrictEqual(mutated, text);
  assert.doesNotMatch(mutated, PTR);
});

const AUTO_HEAD = '## Auto-resolution short-circuit (`consoleAutoResolve`)';
const PTR_TEXT = 'is asked by `needs-human-merge-ask.md`';
const pointerSentence = (raw) => {
  const start = raw.indexOf(AUTO_HEAD);
  assert.notStrictEqual(start, -1, 'review-console.md carries the Auto-resolution short-circuit heading');
  const end = raw.indexOf('\n## ', start + AUTO_HEAD.length);
  return flat(raw.slice(start, end === -1 ? raw.length : end)).split(/(?<=\.)\s/).find((s) => s.includes(PTR_TEXT));
};

test('review-console Auto-resolution pointer sentence names no AskUserQuestion (the pointer adds no ask)', () => {
  const raw = read('plugin', 'skills', 'wrap-up', 'review-console.md');
  const sentence = pointerSentence(raw);
  assert.ok(sentence, 'the pointer sentence is in the Auto-resolution section');
  assert.doesNotMatch(sentence, /AskUserQuestion/);
  const mutated = raw.replace(PTR_TEXT, PTR_TEXT + ' through an `AskUserQuestion` call');
  assert.notStrictEqual(mutated, raw);
  assert.match(pointerSentence(mutated), /AskUserQuestion/);
});

test('the multi-spec Leave PR open description is stated exactly once', () => {
  const DESC = /"End the run pending-review; PR #\{pr\} stays open for a human merge"/g;
  const count = (t) => (t.match(DESC) || []).length;
  assert.strictEqual(count(ASK), 1);
  const doubled = ASK + ' "End the run pending-review; PR #{pr} stays open for a human merge"';
  assert.notStrictEqual(doubled, ASK);
  assert.throws(() => assert.strictEqual(count(doubled), 1), assert.AssertionError);
});

const sliceBetween = (text, from, to) => {
  const start = text.indexOf(from);
  assert.notStrictEqual(start, -1, `missing ${from}`);
  const end = text.indexOf(to, start + from.length);
  return text.slice(start, end === -1 ? text.length : end);
};
const SCOPED_CITES = {
  'wrap-up summary-template.md report header': [['plugin', 'skills', 'wrap-up', 'summary-template.md'], /`needs-human-merge-ask\.md` runs after this report renders/],
  'review-console.md carve-out': [['plugin', 'skills', 'wrap-up', 'review-console.md'], /the merge decision this leaves owed is asked by `needs-human-merge-ask\.md`/],
  'merge-mode.md confirmation': [['plugin', 'skills', 'wrap-up', 'merge-mode.md'], /A `Merge` answer to `needs-human-merge-ask\.md`'s question is the same confirmation/],
  'flow summary-template.md merge rows': [['plugin', 'skills', 'flow', 'summary-template.md'], /the merge decision itself is asked by `wrap-up\/needs-human-merge-ask\.md`/],
  'multispec-review-console.md Shared teardown step 2': [['plugin', 'skills', 'flow', 'multispec-review-console.md'], /An owed needs-human merge is asked here per `wrap-up\/needs-human-merge-ask\.md`/,
    (t) => sliceBetween(t, '2. **Finish the shared branch.**', ' 3. Release each issue claim')],
  'auto-mode-contract.md does-not-silence row': [['plugin', 'skills', '_shared', 'auto-mode-contract.md'], /\| The needs-human merge ask \(`wrap-up\/needs-human-merge-ask\.md`, #6911\) \|/,
    (t) => sliceBetween(t, '## What `auto` does NOT silence', '## Forbidden under auto')],
  'autonomy-ceiling.md zero-click sentence': [['plugin', 'skills', '_shared', 'autonomy-ceiling.md'], /a human present at the end is asked the owed merge once, after the report \(`wrap-up\/needs-human-merge-ask\.md`\)/],
};

test('AC2.1: each citing site carries the merge-rule citation in its own step or section', () => {
  for (const [name, [p, re, within]] of Object.entries(SCOPED_CITES)) {
    const text = flat(read(...p));
    const scope = within ? within(text) : text;
    assert.match(scope, re, name);
    const mutated = scope.replace(re, 'x');
    assert.notStrictEqual(mutated, scope, name);
    assert.doesNotMatch(mutated, re, name);
  }
  const ms = flat(read('plugin', 'skills', 'flow', 'multispec-review-console.md'));
  const [, re, within] = SCOPED_CITES['multispec-review-console.md Shared teardown step 2'];
  const sentence = ms.match(re)[0];
  const moved = ms.replace(sentence, '') + ' ' + sentence;
  assert.notStrictEqual(moved, ms);
  assert.match(moved, re);
  assert.doesNotMatch(within(moved), re);
});

test('AC1.2, AC3.1: no merge-decision line asks for the decision as prose or a Next Actions line', () => {
  const BAD = [
    /merge[^\n]{0,80}(in plain text|as prose|as a Next Actions line)|(in plain text|as prose|as a Next Actions line)[^\n]{0,80}merge/i,
    /ask (the user|them)[^\n]{0,40}whether to merge/i,
  ];
  const isBad = (l) => BAD.some((re) => re.test(l));
  const ASK_FILE = path.join(ROOT, 'plugin', 'skills', 'wrap-up', 'needs-human-merge-ask.md');
  for (const f of walkMd(path.join(ROOT, 'plugin', 'skills'))) {
    if (f === ASK_FILE) continue;
    const bad = readText(f).split('\n').filter(isBad);
    assert.deepStrictEqual(bad, [], path.relative(ROOT, f));
  }
  for (const line of [
    'Report the merge decision to the user in plain text.',
    'Ask the merge question as prose in the run tab.',
    'Write the merge question as a Next Actions line.',
    'Ask the user whether to merge the PR.',
  ]) assert.ok(isBad(line), line);
  assert.ok(!isBad('Report the run status in plain text.'));
});

test('the multi-spec Leave PR open description is stated once across plugin/skills', () => {
  const DESC = /"End the run pending-review; PR #\{pr\} stays open for a human merge"/g;
  const count = (t) => (t.match(DESC) || []).length;
  const texts = walkMd(path.join(ROOT, 'plugin', 'skills')).map((f) => flat(readText(f)));
  const total = (ts) => ts.reduce((n, t) => n + count(t), 0);
  assert.strictEqual(total(texts), 1);
  const extra = [...texts, 'the description "End the run pending-review; PR #{pr} stays open for a human merge" again'];
  assert.strictEqual(total(extra), 2);
});
