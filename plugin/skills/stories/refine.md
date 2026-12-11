# Stories — Refine (Step 5)

Loaded by `/claude-tweaks:stories` Step 5 **only when** `REFINE=true` (the default). When `refine=false` was passed in `$ARGUMENTS`, SKILL.md skips Step 5 entirely.

Refine validates a sample of newly-written stories against the live app, captures traces on failure, runs one self-correction round, and tags persistently-failing stories for manual review.

## 5a. Quick Validation Pass

1. Select a sample of stories to validate from the stories just written or regenerated (not unchanged existing stories):
    - All `priority: high` stories.
    - Up to 3 randomly selected `priority: medium` stories.
    - Skip `priority: low` stories in the validation sample.
    - **In update mode, always add existing stories tagged `needs-review`** — they are healing candidates: a previously-failing story that validates cleanly now gets its tag cleared (see 5c), and skipping them would leave the tag stale forever.
    - Maximum 10 stories total — but never at the expense of validating every `priority: high` story. When the high-priority set alone exceeds 10, validate all of them anyway, skip the medium-priority sampling for this run, and note the overflow explicitly in the refinement summary (the reported count reflects the actual, uncapped total) — never silently truncate the high-priority set (same "note the overflow, never silently truncate" rule `wrap-up/skill-curation.md` applies to its own cap).
    - When NEGATIVE is also active, include a mix of positive and negative stories.

2. For each selected story, compute its `resolved_url` by applying **Resolve each story's dispatch URL against `APP_URL`** in `qa-prompts.md` in the `/claude-tweaks:test` skill's directory (the rewrite `/test qa` applies before dispatch; its root-relative, differing-origin and matching-origin rules are defined there, not restated here). `APP_URL` is this `/stories` run's resolved URL (its `URL` input, else `_shared/dev-url-detection.md`'s auto-detected value), because update mode revalidates stories carried over from earlier runs and worktrees, where the recorded origin is stale. Also apply **Resolve every `navigate` step's URL the same way** from that same `qa-prompts.md` to each selected story, with the same `APP_URL`. A story those rules skip as `unresolved-secondary-origin` is **not validated**, neither a pass nor a fail: open no session for it, add nothing to FAILURES, give it no step 5b correction and no `needs-review` tag, and leave any tag it already carries (step 7a). Their cascade to dependents does not apply here: a sampled dependent is validated on its own terms. Then validate every other selected story against the live app using `playwright-cli`:
    a. `playwright-cli -s=<story-id> open <resolved_url>` (kebab-case session, derived from the story id), then start trace recording immediately: `playwright-cli -s=<story-id> tracing-start`. Tracing is record-then-stop — a failure with no recording started yields no trace.
    b. If the story declares `auth: { vault: "<name>" }`: `playwright-cli -s=<story-id> state-load .claude-tweaks/auth-state/<name>.json`, then `playwright-cli -s=<story-id> goto <resolved_url>` (the `goto` re-navigation is required — `state-load` alone does not apply to the already-open page, and re-navigating via `open` instead of `goto` relaunches the browser and discards the loaded state). A story with no `auth.vault` is unauthenticated for this validation — its subsequent steps are expected to fail for that reason, not a story defect.
    c. `playwright-cli -s=<story-id> snapshot` to get the accessibility tree.
    d. For each step, attempt execution. A `navigate` step takes the first branch below, then the verify assertion; every other step skips that branch.
       - **`navigate` step:** no locator check. Run `playwright-cli -s=<story-id> goto <resolved target>` (the URL step 2 resolved for this step). If the `goto` fails, record: `{ storyId, stepIndex, issue: "action_failed", action, error }`. Then take a fresh snapshot.
       - **Locator check (non-mutating):** search the **current snapshot** for an element matching the step's semantic locator (role + accessible name, testid, text, label, placeholder). Zero matches → record failure: `{ storyId, stepIndex, issue: "locator_unresolved", locator }`. More than one plausible match → record: `{ storyId, stepIndex, issue: "locator_ambiguous", locator, matchCount }` — flag for disambiguation. Exactly one → proceed. Never use `find` for this — Playwright CLI's `find` is read-only and text-only, so it cannot resolve role/testid/css locators at all; locator resolution goes through the `snapshot` output exclusively.
       - **Action execution:** run the step as two commands — first `playwright-cli -s=<story-id> snapshot` to resolve the step's semantic locator to an `eN` ref (a role/testid/css locator, or an action that clicks/fills, has no one-command equivalent under Playwright CLI's read-only, text-only `find`), then act on that ref: `click <eN>`, `fill <eN> "<text>"`, `check <eN>`, or `hover <eN>` per the step's action. If the act call errors, record: `{ storyId, stepIndex, issue: "action_failed", action, error }`. Take a fresh snapshot after the action — refs regenerate every snapshot and are never reused across steps.
       - **Verify assertion:** If the step has `verify` or is `assert_visible`, evaluate against the post-action snapshot. If the expected element/text is not present, record: `{ storyId, stepIndex, issue: "assertion_mismatch", expected, actual }`.
    e. **On any step failure:** stop the trace before closing — `playwright-cli -s=<story-id> tracing-stop`. `tracing-stop` takes no output-path argument — it auto-writes the trace under `.playwright-cli/traces/` (relative to the working directory). Immediately after `tracing-stop` returns, move the freshly-written trace file (the most recently modified one there, disambiguated by exact modification time if multiple sessions stop concurrently) to an absolute path under `.claude-tweaks/artifacts/traces/<story-id>/`, named `<timestamp>.trace`. Attach that path to the failure record. Then close the session.
    f. **On success:** `playwright-cli -s=<story-id> close` (recording ends with the session).

3. Collect all validation failures into a FAILURES list. Each failure record includes the trace path when one was captured. If step 2 skipped any story, log one line: "Refinement: {N} stories not validated (unresolved-secondary-origin): {ids}".

## 5b. Self-Correction Round

4. If FAILURES is empty:
    - Log: "Refinement: All {N} sampled stories validated successfully. No corrections needed." {N} counts only stories actually validated, never those skipped in step 2 (the same holds for step 6).
    - Proceed to the tag self-heal check (step 7a below), then skip to Step 6.

5. If FAILURES is non-empty:
    - For each failed story:
      a. Log the failure details: "Story '{storyId}' failed validation — Step {stepIndex}: {issue}. Trace: {tracePath}"
      b. Re-open the story's `resolved_url` in a fresh session and run `playwright-cli -s=<story-id> snapshot` to capture the current accessibility tree.
      c. Regenerate ONLY the failed story with corrected semantic locators, actions, and assertions based on the live snapshot. For ambiguous locators, prefer adding `name` (for `role`-only locators), switching to `testid` if available, or scoping by an enclosing `role: region` / `role: form`.
      d. Rewrite the corrected story into the YAML file, replacing the draft version.

6. Log the correction summary: "Refinement: {N} stories validated, {M} corrected. Trace files captured for {K} initial failures: .claude-tweaks/artifacts/traces/<story-id>/<timestamp>.trace."

## 5c. Persistent Failure Handling and Tag Self-Heal

7. If any stories still fail after the correction round:
    - Do NOT delete them. Keep them in the YAML.
    - Add a YAML comment above the story: `# REFINEMENT_WARNING: This story failed automated validation. Manual review recommended. Trace: .claude-tweaks/artifacts/traces/<story-id>/<timestamp>.trace`
    - Add tag `needs-review` to the story's tags array.
    - Log: "Refinement: {K} stories still failing after correction — tagged 'needs-review' for manual review. Traces are Playwright CLI traces — open via `npx playwright show-trace <path>`."

7a. **Tag self-heal:** for every validated story that carried a `needs-review` tag from a previous run and passed this validation pass (directly or after one correction), remove the `needs-review` tag and its `# REFINEMENT_WARNING` comment as part of the write. A story not validated (step 2) keeps its existing `needs-review` tag and `# REFINEMENT_WARNING` comment. The tag records "failed validation at generation time" — once a later validation passes, keeping it makes `/test qa`'s Story Hygiene section re-report a solved problem indefinitely. Log: "Refinement: cleared needs-review from {N} story(ies) that now validate."

8. Maximum one correction round. Do not loop further — the cap avoids runaway token usage on genuinely broken pages.
