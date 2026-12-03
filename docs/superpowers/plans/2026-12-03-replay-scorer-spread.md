# Replay Scorer Spread Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The review replay's `score` and `score-reviews` report each repeated arm's run-to-run spread (lowest, highest, median) and a "better / worse / no difference" verdict against the reference arm, from one shared rule.

**Architecture:** A pure module, `tools/review-replay/spread.js`, defines `spreadOf` and `compareSpreads`. `score.js` tallies agreement per repeat (it already knows `slot.repeat`) and adds `byRepeat`, `spread` and `comparison` per arm. `reviews-score.js` derives `spread` from the `byRepeat` it already keeps and adds `comparison` per lens. Existing fields (`total`, `vsReference`, `byRepeat`'s shape in `score-reviews`) are unchanged.

**Tech Stack:** Node (CommonJS), `node:test`, `node:assert/strict`.

**Spec:** `.claude-tweaks/pipelines/2026-12-03T151447-spec-6518/work/6518-spec.md` (record #6518)

Scope keywords: vsReference, byRepeat

## Global Constraints

- The comparison rule, verbatim from the spec: `compareSpreads(candidate, reference)` returns `{ gap, verdict }` with `gap = candidate.median - reference.median`; the verdict is `no difference` when `|gap|` is at most the wider of the two ranges (`highest - lowest`), otherwise `better` when `gap > 0` and `worse` when `gap < 0`; when either side has fewer than 3 runs, `verdict` is `null` and `reason` is `fewer than 3 runs`.
- `spreadOf(scores)` returns `{ runs, lowest, highest, median }`.
- Nothing under `plugin/` changes; no brief, rubric or prompt template changes (spec AC7). The engine is frozen for the measured period.
- Pooled `total` and `vsReference` stay unchanged: the new fields only add to the output.
- No local path, account name or person name in committed text (the repository is public).
- Commit subjects use `{Verb} {what} — {detail}` (imperative, no conventional-commit prefix); every commit message ends with the line `Claude-Session: https://claude.ai/code/session_01BXYWNaSnvhfds2NYnQ2ahW`. Reference the record as `refs #6518` in the body.
- Governing project skills: `.claude/skills/regex-scan-linearity` (regex scans in `tools/review-replay/`) and `.claude/skills/transcript-payload-verification` (how `score.js` reads a judge's effort) name these files; neither applies, since this plan adds no regex scan and does not touch effort reading.
- Run tests with `node --test <file>` from the worktree root.

## Review Focus

1. A repeat with no judged finding (every slot notJudged) — it has no share; it is left out of `spread` (`runs` counts only repeats with a share) and still listed in `byRepeat` with `judged: 0`, `share: null`. Pinned in Task 2.
2. Floating-point at the boundary — `|gap|` equal to the wider range must read `no difference`, including non-binary-exact shares such as tenths (10 findings per repeat); the comparison carries a `1e-9` tolerance. Pinned in Task 1 with a tenths case.
3. Even run count — median is the mean of the two middle values, not the lower one. Pinned in Task 1.
4. The reference arm itself — carries `comparison: null` (mirrors `vsReference: null`), never a self-comparison. Pinned in Task 2 and Task 3.
5. Unsorted input — `spreadOf` must not depend on the order repeats arrive in, and must not mutate its argument. Pinned in Task 1.

---

### Task 1: The comparison rule

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tools/review-replay/spread.js`
- Test: `tests/review-replay/spread.test.js`

**Interfaces:**
- Produces: `spreadOf(scores: number[]) -> { runs: number, lowest: number, highest: number, median: number } | null` (null for an empty array); `compareSpreads(candidate: Spread|null, reference: Spread|null) -> { gap: number|null, verdict: 'better'|'worse'|'no difference'|null, reason?: 'fewer than 3 runs' }`; constant `MIN_RUNS = 3`. Exported as `module.exports = { spreadOf, compareSpreads, MIN_RUNS }`.
  - `gap` is `null` only when either side is `null`; when both exist but either has `runs < MIN_RUNS`, `gap` is computed and `verdict` is `null` with `reason: 'fewer than 3 runs'`. A `null` side also gives `verdict: null`, `reason: 'fewer than 3 runs'` (no spread was measured).

- [ ] **Step 1: Write the failing tests** in `tests/review-replay/spread.test.js` (all names cite `AC1.1`):
  - `spreadOf([0.5, 1, 0.75])` deep-equals `{ runs: 3, lowest: 0.5, highest: 1, median: 0.75 }`; the input array is unchanged afterwards (unsorted input, no mutation).
  - `spreadOf([0.25, 1, 0.5, 0.75])` has `median: 0.625` (even count).
  - `spreadOf([])` is `null`.
  - better: candidate `spreadOf([0.75, 1, 1])` vs reference `spreadOf([0.25, 0.5, 0.5])` → `{ gap: 0.5, verdict: 'better' }`.
  - worse: the same two swapped → `{ gap: -0.5, verdict: 'worse' }`.
  - no difference inside: candidate `spreadOf([0.5, 0.75, 1])` vs reference `spreadOf([0.25, 0.5, 0.75])` → `gap: 0.25`, `verdict: 'no difference'`.
  - boundary: candidate `spreadOf([1, 1, 1])` vs reference `spreadOf([0, 0.5, 0.5])` → `gap: 0.5`, wider range 0.5 → `verdict: 'no difference'`.
  - boundary in tenths (floating point): candidate `spreadOf([0.9, 0.9, 0.9])` vs reference `spreadOf([0.3, 0.6, 0.6])` → `verdict: 'no difference'` (in node `0.9 - 0.6` is `0.30000000000000004` against a range of `0.3`; live runs over 10 findings give tenths).
  - fewer than 3 runs: candidate with 2 runs vs reference with 3 → `verdict: null`, `reason: 'fewer than 3 runs'`, `gap` a number; and `compareSpreads(null, spreadOf([1, 1, 1]))` → `{ gap: null, verdict: null, reason: 'fewer than 3 runs' }`.

- [ ] **Step 2: Run to verify they fail**
Run: `node --test tests/review-replay/spread.test.js`
Expected: FAIL (`Cannot find module '../../tools/review-replay/spread'`)

- [ ] **Step 3: Implement `spreadOf` and `compareSpreads` in `tools/review-replay/spread.js`** with a header comment in the style of its siblings (`// tools/review-replay/spread.js — …`), stating the rule once. Sort a copy for `spreadOf`. Compare `Math.abs(gap) <= wider + EPSILON` with a module constant `EPSILON = 1e-9`, so a gap equal to the range up to floating-point error reads `no difference`; `gap` itself is reported unrounded.

- [ ] **Step 4: Run to verify they pass**
Run: `node --test tests/review-replay/spread.test.js`
Expected: PASS, every test

- [ ] **Step 5: Commit** both files: `Add the spread comparison rule for replay scorers — spreadOf and compareSpreads`

### Task 2: Spread and comparison in `score`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/review-replay/score.js` (`score()`, the per-arm entry and the slot loop around lines 236-300)
- Modify: `tools/review-replay.js` (header comment, the `score:` paragraph near lines 15-20)
- Modify: `docs/journeys/replay-archived-reviews-to-measure-a-tiebreak-change-5557.md` (step 4's Action and Should understand bullets)
- Test: `tests/review-replay/score.test.js`

**Interfaces:**
- Consumes: `spreadOf`, `compareSpreads` from Task 1 (`require('./spread.js')`).
- Produces, per arm in `score`'s JSON (`arms[name]`):
  - `byRepeat` — only when `arm.repeat > 1`: `{ [r]: { judged: number, agree: number, share: number|null } }` for every `r` in `1..arm.repeat`; `share = agree / judged`, `null` when `judged === 0`.
  - `spread` — only when `arm.repeat > 1`: `spreadOf` of the non-null shares, in repeat order (`null` when there are none).
  - `comparison` — always present: `null` on the reference arm; on any other arm `{ reference: <reference arm's spread or null>, own: <this arm's spread or null>, ...compareSpreads(own, reference) }`. An arm with `repeat === 1` has no `spread`, so its `own` is `null` and its verdict is `null`.
- Consumers of `score`'s output: the two whole-object assertions in `tests/review-replay/score.test.js` (`arms.one`, `arms.eight`, lines 25-50) gain `comparison` and must be updated deliberately; no other code reads this JSON (it is printed for the maintainer).

- [ ] **Step 1: Write the failing tests** in `tests/review-replay/score.test.js`:
  - Update `AC3.1/AC3.2` (line 13): `arms.one` gains `comparison: null`; `arms.eight` gains `comparison: { reference: null, own: null, gap: null, verdict: null, reason: 'fewer than 3 runs' }`. Neither gains `byRepeat` or `spread` (repeat 1).
  - New `AC2.1/AC2.4: an arm at repeat=3 prints byRepeat and spread`: `setup({ arms: ['--arm', 'name=one,chunk=1,profile=fast,repeat=3', '--arm', 'name=eight,chunk=8,profile=fast'] })`, replies set through `fullSet`'s overrides so repeat 1, 2 and 3 of `one` agree on 4, 3 and 2 of the 4 findings. Assert `arms.one.byRepeat` deep-equals `{ 1: { judged: 4, agree: 4, share: 1 }, 2: { judged: 4, agree: 3, share: 0.75 }, 3: { judged: 4, agree: 2, share: 0.5 } }` and `arms.one.spread` deep-equals `{ runs: 3, lowest: 0.5, highest: 1, median: 0.75 }`. (Build the repeat 2 and 3 agents the way `vsReference compares each repeat…` at line 426 builds its repeat-2 agents, with `armLabel('one', r, '<prompt>')`; read `helpers.js`'s `fullSet` and `FINDINGS` for the prompt names and the archived verdicts.)
  - New `AC2.2/AC2.4: two arms at repeat=3 print a comparison with both spreads and a verdict`: both arms at `repeat=3`; assert `arms.eight.comparison.reference` equals `arms.one.spread`, `arms.eight.comparison.own` equals `arms.eight.spread`, and `verdict` is the value `compareSpreads` gives for those two spreads (pick replies so it is `worse`, and assert the literal `'worse'`).
  - New `AC2.3/AC2.4: an arm at repeat=1 prints no spread and a comparison whose verdict is null`: may be the updated `AC3.1/AC3.2` assertions above; if so, name that test `AC2.3/AC2.4/AC3.1/AC3.2: …` instead of adding a duplicate.
  - New `a repeat with no judged finding has share null and is left out of the spread`: one arm at `repeat=3` where every repeat-3 agent has no reply (no agent started for those prompts) → `byRepeat[3]` is `{ judged: 0, agree: 0, share: null }`, `spread.runs === 2`; the exit code is 3 (notJudged), and the JSON is still printed.

- [ ] **Step 2: Run to verify they fail**
Run: `node --test tests/review-replay/score.test.js`
Expected: FAIL on the four new or updated tests; every other test passes

- [ ] **Step 3: Implement in `tools/review-replay/score.js`.** In the per-arm initializer add `comparison: null` (set later) and, when `arm.repeat > 1`, a `byRepeat` of zeroed `{ judged, agree }` per repeat. In the slot loop, beside `add(a.total, agree)`, add to `a.byRepeat[slot.repeat]` when present. After the loop and after the existing `vsReference` pairing: compute `share` per repeat and `spread`, then each non-reference arm's `comparison`. Keep the existing keys' order and add the new keys after `vsReference`.

- [ ] **Step 4: Update the prose.** `tools/review-replay.js`'s header paragraph for `score` gains one sentence naming `byRepeat`, `spread` and `comparison` (the verdict words and the 3-run minimum). The journey doc's step 4 Action gains a bullet for per-repeat agreement and spread, and Should understand gains one bullet stating the verdict rule and that it needs 3 runs on both sides.

- [ ] **Step 5: Run to verify they pass**
Run: `node --test tests/review-replay/score.test.js tests/review-replay/spread.test.js`
Expected: PASS, every test

- [ ] **Step 6: Commit** the four files: `Report per-repeat agreement, spread and a verdict in review-replay score — refs #6518`

### Task 3: Spread and comparison in `score-reviews`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/review-replay/reviews-score.js` (`lensEntry`, the vsReference pairing and the final assembly, lines 40-185)
- Modify: `tools/review-replay.js` (header comment, the `score-reviews:` paragraph near lines 48-58)
- Modify: `docs/journeys/replay-archived-lens-reviews-across-tiers-5991.md` (step for `score-reviews`, its Action at line 54 and the Should understand bullet at line 59 that names `byRepeat`)
- Test: `tests/review-replay/reviews-score.test.js`

**Interfaces:**
- Consumes: `spreadOf`, `compareSpreads` from Task 1.
- Produces, per arm and lens in `score-reviews`' JSON (`arms[name].lenses[lens]`):
  - `spread` — only when the entry has `byRepeat`: `spreadOf` of `caught / of` over repeats with `of > 0`, in repeat order (`null` when none). `byRepeat`'s own shape (`{ caught, of }`) is unchanged — an existing test pins it.
  - `comparison` — always present: `null` on the reference arm's lenses; on another arm's lens `{ reference: <the reference arm's same-lens spread or null>, own, ...compareSpreads(own, reference) }`. A lens the reference arm does not have compares against `null`.
- Only the role-`lens` path (`scoreReviews` before `BRANCH_SCORERS`) changes; the branch-role scorers are out of scope.

- [ ] **Step 1: Write the failing tests** in `tests/review-replay/reviews-score.test.js`:
  - `AC3.1/AC3.2: a lens at repeat=3 prints spread and a comparison against the reference arm's same lens`: modeled on `archived, new, vsReference, byRepeat and cost per arm` (line 284). Arms `near` at `repeat=3` and `far` at `repeat=3`; replies chosen so `near`'s per-repeat catch shares on lens `3a` are 1, 0.5, 0.5 and `far`'s are 1, 1, 1. Assert `near.lenses['3a'].spread` deep-equals `{ runs: 3, lowest: 0.5, highest: 1, median: 0.5 }`, `near.lenses['3a'].comparison` is `null` (reference), and `far.lenses['3a'].comparison` deep-equals `{ reference: <near's spread>, own: { runs: 3, lowest: 1, highest: 1, median: 1 }, gap: 0.5, verdict: 'no difference' }`.
  - In the existing line-284 test, add: `assert.ok(!('spread' in far))` and `assert.deepEqual(far.comparison, { reference: { runs: 2, lowest: 0, highest: 1, median: 0.5 }, own: null, gap: null, verdict: null, reason: 'fewer than 3 runs' })`.

- [ ] **Step 2: Run to verify they fail**
Run: `node --test tests/review-replay/reviews-score.test.js`
Expected: FAIL on the new and extended tests only

- [ ] **Step 3: Implement in `tools/review-replay/reviews-score.js`**: `lensEntry` adds `comparison: null`; after the vsReference pairing, compute each lens's `spread` from `byRepeat`, then each non-reference arm's lens `comparison`.

- [ ] **Step 4: Update the prose.** `tools/review-replay.js`'s `score-reviews` header paragraph gains one sentence naming `spread` and `comparison` per lens. The 5991 journey's `score-reviews` Action (line 54) names `spread` and `comparison` beside `vsReference`, and its Should understand gains one bullet: the spread is over `byRepeat`'s first-pass catch shares, and the verdict needs 3 runs on both sides.

- [ ] **Step 5: Run to verify they pass**
Run: `node --test tests/review-replay/reviews-score.test.js tests/review-replay/score.test.js tests/review-replay/spread.test.js`
Expected: PASS, every test

- [ ] **Step 6: Verify the scope (AC7.1, AC7.2)**
Run: `git diff --name-only origin/main...HEAD`
Expected: no path starting `plugin/`

- [ ] **Step 7: Commit** the four files: `Report per-lens spread and a verdict in review-replay score-reviews — refs #6518`

### Task 4: Identify judges whose task line the harness indents

**Role:** integration
**Review risk:** high

Added after the real-input probe (the live baseline right after Task 2): the harness now wraps a workflow agent's computed task in a preamble and indents every line of it by two spaces, so `IDENTITY_RE` (`/^Replay judge (\S+)\.$/m`, `tools/review-replay/schema.js:34`) matches nothing and `score` marks all 6 live judges `unidentified-agent` — AC4 cannot be met without this.

**Files:**
- Modify: `tools/review-replay/schema.js:34` (`IDENTITY_RE`)
- Test: `tests/review-replay/score.test.js` (beside the existing `agentIdentity reads the label from the first user entry…` test, line ~360)

**Interfaces:**
- Consumes: nothing new. `agentIdentity(transcriptText)` (score.js) and every `replaySlots` caller (`score`, `score-reviews`) read `IDENTITY_RE`; the change widens what it accepts, and its capture group stays the label.

- [ ] **Step 1: Write the failing test** `agentIdentity reads a label the harness indents inside its computed-task preamble`: a first user entry whose string content is the real shape — a first line `[Workflow harness — computed task] The task text below was computed at runtime by a workflow script. … The computed task text follows:` then `  Replay judge baseline|2|run-a--1.` then `  Read /x/prompt.md and follow it exactly; it is your whole task.` — gives `baseline|2|run-a--1`. Also assert a line with text before the phrase on the same line (`x Replay judge a|1|p.`) still gives `null`, so only leading spaces or tabs are accepted.

- [ ] **Step 2: Run to verify it fails**
Run: `node --test tests/review-replay/score.test.js`
Expected: FAIL on the new test only

- [ ] **Step 3: Implement** — `IDENTITY_RE` becomes `/^[ \t]*Replay judge (\S+)\.$/m`; update its comment to say the harness indents a workflow agent's computed task.

- [ ] **Step 4: Run to verify it passes**
Run: `node tools/run-tests.js tests/review-replay/score.test.js tests/review-replay/reviews-score.test.js tests/review-replay/workflow.test.js`
Expected: PASS, every test

- [ ] **Step 5: Commit**: `Identify replay judges whose task line the harness indents — refs #6518`

## Orchestrator work (not plan tasks)

These run in the orchestrating session, which has the Workflow tool and the factory workspace:

- Right after Task 2 lands (real-input probe): extract one arm `name=baseline,chunk=8,profile=capable,repeat=3` over 10 archived findings, run `replay.workflow.js`, score it, and log the printed `byRepeat`/`spread`, agents and tokens as AC evidence in the run's `decisions.md`, with the full output under the run's `evidence/`.
- The factory-workspace shaping scorer's `--repeat` and the 3-run baseline, outside this repository.
- One comment on #6518 with both measured spreads.

Waived AC4.1: run by the orchestrator through the Workflow tool, which an implementer subagent does not have.
Waived AC4.2: the orchestrator records it from the live run above.
Waived AC5.1: the shaping scorer lives outside this repository; the orchestrator changes and runs it.
Waived AC5.2: as AC5.1.
Waived AC6.1: the orchestrator posts the comment after both live runs.
