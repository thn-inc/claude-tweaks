# Needs-Human Merge Ask Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a `needs-human` merge-check leaves a run's PR open without a human having chosen that, the owed merge decision is asked through one `AskUserQuestion` call on a human's own turn — never in plain text — with the rule stated once in a new wrap-up sub-file and cited everywhere else.

**Architecture:** One new lazy-loaded sub-file, `plugin/skills/wrap-up/needs-human-merge-ask.md`, owns the rule (when it applies, the exact question, what each answer does, the never-plain-text rule, placement). Wrap-up's Phase 4 order runs it as its last step, after the phase-trace report, so `/claude-tweaks:flow`'s Pipeline Summary (rendered after wrap-up returns) reads the final outcome. A `Merge` answer enters `merge-mode.md` — the existing same-session merge of a parked PR — with the answer standing in for the typed confirmation. Four files cite the sub-file instead of restating it; one prose-conformance suite pins it.

**Tech Stack:** Markdown skill prose; `node --test` with `tests/helpers/read-skill.js` (`readText`) and `tests/helpers/conformance-asserts.js` (`missingFactsOf`, `assertEachPatternGoesRed`).

**Spec:** `.claude-tweaks/pipelines/2026-12-09T171940-spec-6911/work/6911-spec.md` (record #6911)

## Global Constraints

- The ask is exactly one `AskUserQuestion` call, single decision, exactly one option marked `(Recommended)` (spec Deliverable 2).
- Its `header` is `"Merge"` — never `"Review Console"`: `plugin/bin/lib/hooks/pre-tool-use.js`'s `checkReviewConsoleAskGate` (#3712) denies a question headed exactly `Review Console` whenever the ceiling grants `consoleAutoResolve` (this repo runs `autonomy: unattended`).
- The unattended console auto-resolve to leave-open stays question-free, and Next Actions handoff lines that are not a merge decision stay as they are (spec Deliverable 3). In particular `wrap-up/review-console.md`'s `## Auto-resolution short-circuit (\`consoleAutoResolve\`)` section must keep naming `AskUserQuestion` exactly twice (pinned by `tests/review-console-unattended-no-ask-conformance.test.js`) — any pointer added there must not contain the word `AskUserQuestion`.
- Rail: no `plugin/skills/**/*.md` file may exceed `RAIL_BYTES` = 52,500 B.
- Commit style: `{Verb} {what} — {detail}`, no conventional-commit prefix.

## Findings behind the design (Deliverable 1)

Every step that can render the merge question after a `needs-human` merge-check:

1. **Attended console** (`supervised`/`trusted`) — `wrap-up/review-console-interactive.md` asks through `AskUserQuestion` ("Approve all + merge" / "Approve all, leave PR open"). Already compliant; **verified, no change**.
2. **Auto-resolved console** (`unattended`) — `wrap-up/review-console.md`'s needs-human carve-out and `console-resolve.js` resolve the merge half to `leave-open` with no question; `wrap-up/auto-merge-short-circuit.md`'s "Any layer fails" writes the needs-human line this reads (**verified, no change**); `wrap-up/execution-and-verification.md`'s Branch finish lands on `pending-review` (**verified, no change**). Nothing then asks the human — the decision is owed and no skill step asks it.
3. **Flow summary** — `flow/summary-template.md` renders `/claude-tweaks:wrap-up {target} merge` (under `consoleAutoResolve`) as a plain-markdown Next Actions line.

**#4666 (PR #6897):** its archived `decisions.md` shows path 2 — `AUTO 00:36:04 — Auto-merge short-circuit: #4666 assess-agent-autonomy verdict needs-human`, then `console.json` `merge.resolution: leave-open` at ceiling `unattended`. With no skill step owning the owed question, the run ended with the merge decision in plain text in its own tab (path 3's row plus the session's own prose); the merge only happened later through `/claude-tweaks:wrap-up #4666 merge` after a hub answer (item 1069). The new sub-file fills that gap; path 3's row becomes a handoff that cites it.

## Review Focus

1. An attended "Approve all, leave PR open" is a human's answer — it must not trigger a second ask. (Task 1: `human-chose-not-owed` fact.)
2. A Task subagent (a `/claude-tweaks:dispatch` call included) or a scheduled Routine has nobody to answer — it must skip the ask and end `pending-review` as today; a hub-spawned top-level session does ask. (Task 1: `headless-skip` fact.)
3. A `"Review Console"` header would be denied by the #3712 hook at `unattended` and stall the run. (Task 1: `header` + `not-console-header` facts, and the `header is not Review Console` test.)
4. A hub that answers a question itself picks the Recommended option — recommending `Merge` would let it merge a PR merge-check routed to a human. (Task 1: `leave-open-recommended` fact; Planning Decisions in the spec.)
5. Restating the question in a second skill file would let the copies drift (AC2.1). (Task 2: `stated once` scan.)

---

### Task 1: The needs-human merge ask sub-file

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/skills/wrap-up/needs-human-merge-ask.md`
- Modify: `docs/plugin-structure.md:232-233` (wrap-up row: add `needs-human-merge-ask.md` to the file list after `merge-mode.md`, and one clause in the Phase 4 description saying it is read only when a needs-human leave-open is owed on a human's turn)
- Test: `tests/needs-human-merge-ask-conformance.test.js`

**Interfaces:**
- Produces: the file path `plugin/skills/wrap-up/needs-human-merge-ask.md` and its heading `# Needs-Human Merge Ask`, which Task 2's citations name; the test file's `ASK` constant (live text), `ASK_FACTS` map and `factsMissingFrom` helper, which Task 2 extends.

- [ ] **Step 1: Write the failing test**

Header comment: cite #6911 and the #4666 finding in two lines; state that it reads live prose because these files are the declared contract (the [IL-80] carve-out). Build `factsMissingFrom` / `assertEachFactGoesRed` exactly as `tests/wrap-up-merge-mode-conformance.test.js` lines 12-17 do. Facts (regexes over `flat(ASK)`, `flat = s => s.replace(/\s+/g, ' ')`):

```js
const ASK_FACTS = {
  'ask-tool': /exactly one `AskUserQuestion` call/,
  header: /`header`: `"Merge"`/,
  'not-console-header': /never `"Review Console"`/,
  'merge-option': /`Merge`/,
  'leave-open-option': /`Leave PR open`/,
  'one-recommended': /exactly one marked `\(Recommended\)`/,
  'leave-open-recommended': /always `Leave PR open \(Recommended\)`/,
  'outcome-line': /`Needs-human merge ask: \{outcome\} — PR #\{pr\}`/,
  'needs-human-trigger': /`assess-agent-autonomy verdict needs-human`/,
  'leave-open-trigger': /`recheck-merge leave-open`/,
  'human-chose-not-owed': /"Approve all, leave PR open" is a human's answer and owes nothing/,
  'headless-skip': /a Task subagent \(a `\/claude-tweaks:dispatch` call included\) or a scheduled Routine skips this file/,
  'hub-session-asks': /a hub-spawned one included/,
  'human-turn': /`merge-mode\.md`'s human-turn rule/,
  'merge-route': /follow `merge-mode\.md` from its "Resolve the run" section/,
  'confirmation': /this answer is the human merge confirmation/,
  'never-plain-text': /never as prose or a Next Actions line/,
  placement: /after the phase-trace report/,
};
```

Tests:
- `'AC1.1: the ask file states every fact of the needs-human merge question'` — `assert.deepStrictEqual(factsMissingFrom(ASK, ASK_FACTS), [])`.
- `'AC1.1 control: each ask fact goes red when removed'` — `assertEachFactGoesRed(ASK, ASK_FACTS)`.
- `'header is not Review Console'` — extract the header literal with `/\`header\`: \`"([^"]+)"\`/`, assert it equals `'Merge'` and `notStrictEqual` to `'Review Console'`; control: replace `\`header\`: \`"Merge"\`` with `\`header\`: \`"Review Console"\`` in a copy (assert the copy differs) and assert the extracted value then equals `'Review Console'` so the equality check would fail.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/needs-human-merge-ask-conformance.test.js`
Expected: FAIL with ENOENT for `plugin/skills/wrap-up/needs-human-merge-ask.md`

- [ ] **Step 3: Write `plugin/skills/wrap-up/needs-human-merge-ask.md`**

Sections, in order, with this exact copy for every phrase the facts pin:

- `# Needs-Human Merge Ask` — one paragraph: read by `SKILL.md`'s Phase 4 order; the one place this rule is stated (#6911); `review-console.md`, `merge-mode.md` and `/claude-tweaks:flow`'s `summary-template.md` cite it.
- `## When it applies` — all four must hold: (a) `integration-model: pr-first` and `run-state.json` carries a `pr`; (b) the Review Console's merge half ended leave-open without a human choosing it — `console.json`'s `merge.resolution` reads `leave-open`, or `console-resolve.js --recheck-merge` printed `recheck-merge leave-open`; an attended "Approve all, leave PR open" is a human's answer and owes nothing; (c) this run's `decisions.md` carries `assess-agent-autonomy verdict needs-human` or the verdict-not-confirmed line's `treated as needs-human`; (d) it is a human's own turn, by `merge-mode.md`'s human-turn rule: a session that holds `AskUserQuestion` asks (a top-level session, a hub-spawned one included, whose question reaches the hub); a Task subagent (a `/claude-tweaks:dispatch` call included) or a scheduled Routine skips this file and ends `pending-review` as today. Also skipped under `MULTISPEC_REVIEW_DEFER=1` — a multi-spec bundle has no same-session merge entry (`merge-mode.md` binds one record).
- `## The question` — exactly one `AskUserQuestion` call: `header`: `"Merge"` — never `"Review Console"`, the header `pre-tool-use.js`'s ask gate (#3712) denies under `consoleAutoResolve`; `question`: `"PR #{pr} needs a human merge decision: merge-check said needs-human ({reason}). Merge it now?"`, `{reason}` being the parenthesised reason on the logged verdict line; `multiSelect`: `false`; two options, `Merge` (description `"Merge PR #{pr} now — this answer is the human merge confirmation"`) and `Leave PR open` (description `"End the run pending-review; /claude-tweaks:wrap-up #{n} merge merges it later"`), exactly one marked `(Recommended)` — always `Leave PR open (Recommended)`: the needs-human verdict routed this merge to a human, and a hub that answers a question itself picks the recommended option.
- `## On the answer` — `Merge`: log via `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "{run-dir}" --status AUTO --section "/wrap-up" --step "Needs-human merge ask" --text "merge confirmed by the AskUserQuestion answer" --reversibility "low (merge)"` (`{run-dir}` per `_shared/timing-render.md`'s archive-path rule), then follow `merge-mode.md` from its "Resolve the run" section — this answer is the human merge confirmation, so `{tag}` = `human-approved`. Merge mode's own outcome (`merged`, `armed` or `pending-review`) becomes the run's merge outcome: the phase-trace report is not re-rendered; print one line `Needs-human merge ask: {outcome} — PR #{pr}` after it, and a `/claude-tweaks:flow` parent's Pipeline Summary reads that outcome from the merge lines merge mode logs to `decisions.md`. `Leave PR open`: log the same way with `--text "left open by the AskUserQuestion answer" --reversibility high`; the run ends `pending-review`.
- `## Never in plain text` — a merge decision owed on a human's turn is asked only through this question, never as prose or a Next Actions line; the `/claude-tweaks:wrap-up #{n} merge` and resume-to-merge rows `/claude-tweaks:flow` renders are handoffs left after a `Leave PR open` answer or a headless run, not the ask.
- `## Placement` — the last step of wrap-up's Phase 4, after the phase-trace report, so a `/claude-tweaks:flow` parent's Pipeline Summary reads the final outcome.

Then edit `docs/plugin-structure.md` as listed under Files.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/needs-human-merge-ask-conformance.test.js`
Expected: PASS (3 tests). Also run `node --test tests/skill-catalog-completeness.test.js` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/wrap-up/needs-human-merge-ask.md docs/plugin-structure.md tests/needs-human-merge-ask-conformance.test.js
git commit -m "Add the needs-human merge ask — one AskUserQuestion for an owed merge decision (#6911)"
```

### Task 2: Cite the ask from every site that renders or owes the merge decision

**Files:**
- Modify: `plugin/skills/wrap-up/SKILL.md` (`## Phase 4` **Order (#3672)** paragraph)
- Modify: `plugin/skills/wrap-up/review-console.md` (`## Auto-resolution short-circuit` needs-human carve-out sentence, ~line 91)
- Modify: `plugin/skills/wrap-up/merge-mode.md` (`## What it is`)
- Modify: `plugin/skills/flow/summary-template.md` (`### Next Actions`, after the merge-row paragraphs)
- Test: `tests/needs-human-merge-ask-conformance.test.js`

**Interfaces:**
- Consumes: Task 1's file path, `ASK_FACTS`, `factsMissingFrom`, `assertEachFactGoesRed`.

- [ ] **Step 1: Write the failing tests** (append to the Task 1 file)

```js
const CITE = /needs-human-merge-ask\.md/;
const CITATION_SITES = {
  'wrap-up SKILL.md Phase 4 order': ['plugin','skills','wrap-up','SKILL.md'],
  'review-console.md carve-out': ['plugin','skills','wrap-up','review-console.md'],
  'merge-mode.md confirmation': ['plugin','skills','wrap-up','merge-mode.md'],
  'flow summary-template.md merge rows': ['plugin','skills','flow','summary-template.md'],
};
```
- `'AC2.1: every site that owes or renders the merge decision cites the ask file'` — each site's live text matches `CITE`; control: for each site, a copy with every `needs-human-merge-ask.md` replaced by `x.md` (assert it differs) no longer matches.
- `'AC2.1: the question is stated once'` — walk `plugin/skills/**/*.md`; the files whose text matches `/\`header\`: \`"Merge"\`/` are exactly `['plugin/skills/wrap-up/needs-human-merge-ask.md']` (posix-joined relative paths); control: a synthetic list with one extra file holding that header makes the same predicate return two.
- `'AC1.2, AC3.1: no merge-decision line tells the agent to report it in plain text'` — over every `plugin/skills/wrap-up/*.md` and `plugin/skills/flow/*.md` file, no line matches `/merge[^\n]{0,80}in plain text|in plain text[^\n]{0,80}merge/i`; control: the predicate flags the synthetic line `Report the merge decision to the user in plain text.` and passes `Report the run status in plain text.`.
- `'AC3.1: summary-template calls its merge rows handoffs, not the ask'` — `flat(summary-template)` matches `/merge decision itself is asked by \`wrap-up\/needs-human-merge-ask\.md\`/`; control by removing that sentence.
- `'review-console carve-out pointer keeps the unattended branch question-free'` — the carve-out pointer sentence (`/the merge decision this leaves owed is asked by \`needs-human-merge-ask\.md\`/`) is present in `flat(review-console.md)`, and its matched text does not contain `AskUserQuestion`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/needs-human-merge-ask-conformance.test.js`
Expected: FAIL — the four citation sites do not name `needs-human-merge-ask.md` yet

- [ ] **Step 3: Add the citations**

- `wrap-up/SKILL.md` Phase 4 **Order** paragraph — append at the paragraph's end, after "only the closure line is withheld." (leave every phrase `tests/wrap-up-phase4-report-order-conformance.test.js` pins untouched — the report stays the last *rendered* step), add: `When it applies, \`needs-human-merge-ask.md\` runs last, after the report — the one ask for a merge decision a needs-human merge-check left owed.`
- `wrap-up/review-console.md` — directly after the needs-human carve-out's sentence ending "routing to a human.", add: `On a human's own turn, the merge decision this leaves owed is asked by \`needs-human-merge-ask.md\` after the phase-trace report; this short-circuit itself still asks nothing.` (no `AskUserQuestion` word — Global Constraints).
- `wrap-up/merge-mode.md` `## What it is` — after "The typed invocation is the human merge confirmation, so compose-subject's `{tag}` = `human-approved` (the same tag `dispatch/close-out.md` uses).", add: `A \`Merge\` answer to \`needs-human-merge-ask.md\`'s question is the same confirmation and enters this file at "Resolve the run".` Keep every phrase `tests/wrap-up-merge-mode-conformance.test.js` pins unchanged.
- `flow/summary-template.md` — new paragraph after "Every other ceiling keeps the row above.": `**Merge rows are handoffs (#6911).** On a human's own turn, the merge decision itself is asked by \`wrap-up/needs-human-merge-ask.md\` before this summary renders; either merge row above is the handoff left after a \`Leave PR open\` answer or a headless run — never phrase it as a question.`

- [ ] **Step 4: Run tests to verify they pass**

Run each, one per call:
`node --test tests/needs-human-merge-ask-conformance.test.js` — Expected: PASS
`node --test tests/review-console-unattended-no-ask-conformance.test.js` — Expected: PASS
`node --test tests/console-autoresolve-needs-human-carveout.test.js` — Expected: PASS
`node --test tests/wrap-up-merge-mode-conformance.test.js` — Expected: PASS
`node --test tests/wrap-up-phase4-report-order-conformance.test.js` — Expected: PASS
Then `wc -c plugin/skills/wrap-up/SKILL.md plugin/skills/wrap-up/review-console.md plugin/skills/wrap-up/merge-mode.md plugin/skills/flow/summary-template.md` — Expected: each under 52,500.

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/wrap-up/SKILL.md plugin/skills/wrap-up/review-console.md plugin/skills/wrap-up/merge-mode.md plugin/skills/flow/summary-template.md tests/needs-human-merge-ask-conformance.test.js
git commit -m "Cite the needs-human merge ask from Phase 4, the console carve-out, merge mode and the flow summary (#6911)"
```

## Notes for implementers

- Governing project skill: `.claude/skills/skill-prose-conformance-tests/SKILL.md` — "New prose has no pre-change bytes — mutate the live text in memory, and match the failure to its own assertion": every control mutates a copy, asserts the copy differs first, then runs the same check expecting the failure.
- Adjacent-task merge declined: merging Tasks 1-2 would put 7 files in one task, over the 5-file shape limit.
- Out of scope (multi-spec): a bundle's needs-human leave-open has no same-session merge entry; the sub-file says so and the run routes it as a follow-up record.
