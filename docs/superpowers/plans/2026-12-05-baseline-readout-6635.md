# Baseline Readout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read the first cost window in claude-tweaks and dispatch, post both readout objects on the order's parent issue in one comment, get the two ceilings chosen, and check refusals and bypasses stay under 5% of test calls.

**Architecture:** A read-and-report part. It runs the installed plugin's `bin/test-cost.js readout` (delivered by #6633) with the cwd at each repository's main checkout and reports through one GitHub comment. No file in either repository changes. The installed plugin's script is used because dispatch does not carry claude-tweaks' `plugin/bin/`.

**Tech Stack:** `node "{plugin}/bin/test-cost.js" readout`, `gh` (issue comments, issue create).

**Spec:** record #6635 (`specify-plan-body-6635.md`); the order's design, `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, "The sweep and the readout" and "The order of arrival" (that file is not committed at the planned commit, so read it from the order's branch).

## Global Constraints

- A window starts the day routing is live in both repositories, lasts 7 days, and runs on until it holds 100 pipeline runs with a `timing.json` in that repository.
- Refusals and bypasses must stay under 5% of test calls.
- Medians, not means; split nothing by hand (the readout reports what it counted and left out).
- This part changes no file in either repository.
- Paste readout objects unedited; the final readout compares against them.
- One baseline comment carries everything (objects, command lines, candidates, share, cross-check, follow-up link). No posted comment is edited afterwards; later results go in new comments.

## Review Focus

- Readout run in a worktree's own folder: run folders live under the main checkout, so it prints an empty or partial window. Run only with the cwd at each main checkout.
- `{plugin}` is the installed plugin's folder (the resolved `${CLAUDE_PLUGIN_ROOT}`); a checkout-relative `plugin/bin/...` path does not exist in dispatch.
- `--from` differs per repository: the spec says one date, the later go-live day (see Task 1 for the stated reading).
- Window "complete" but `complete: false` in the object: do not post as baseline.
- Dispatch go-live comment never arrives: stop at Task 1 and report, do not guess a date.
- Share over 5% with an undefined denominator: Task 3 names the fields from the printed object, not an assumption; a missing field is BLOCKED, never "not run".

---

### Task 1: Establish go-live day and window completeness

**Files:**
- Waived `{plugin}/bin/test-cost.js`: the build runs it and does not read or change it; Task 2 Step 2 reads its printed output.
- Waived `.claude-tweaks/verify-scope.json`: read only, to date the claude-tweaks go-live; Task 1 Step 1 reads it.

**Interfaces:**
- Produces: `FROM` (a `YYYY-MM-DD`, the later of the two go-live days), `PLUGIN` (the installed plugin folder), and the verdict "both windows complete" or "not yet".

- [ ] **Step 1: Date the claude-tweaks go-live.** Take the later of (a) the day `testRuns` landed on `main` in `.claude-tweaks/verify-scope.json` (`git log -S testRuns --format=%cs -- .claude-tweaks/verify-scope.json`, oldest line) and (b) the day the release holding the path and the hook was installed on the machine that runs the pipelines, read from the plugin's install record: the installed build's folder under `~/.claude/plugins/cache/claude-tweaks-marketplace/claude-tweaks/` and that folder's creation date (`stat -f %SB -t %F {folder}`), cross-read against `~/.claude/plugins/installed_plugins.json` when it lists the plugin. Set `PLUGIN` to that folder. The comment cites this record (folder path and date). Behavioral-claim note: that the installed build holds the hook is unverified from the checkout; confirm the folder's `bin/test-cost.js` exists, and stop and report if not.
- [ ] **Step 2: Read the dispatch go-live day** from the comment the dispatch part wrote on record #6635 (`gh issue view 6635 --comments`). The dispatch blocker has no record id; if no such comment exists, stop and report "dispatch go-live not posted", with no readout run.
- [ ] **Step 3: Set `FROM` to the later of the two days** and use that one date for both repositories, as the spec states. Also state in the final comment each repository's own go-live day beside it, so the reader sees how far apart they were.
- [ ] **Step 4: Check the window is not read early.** Run Task 2 Step 1 once per repository; if either object prints `complete: false`, stop: the baseline is read only when both are complete (7 days and 100 pipeline runs each). Report the dates and counts printed and end.

### Task 2: Run both readouts and verify them

**Files:**
- Waived `{plugin}/bin/test-cost.js`: run only, never edited.

**Interfaces:**
- Consumes: `FROM`, `PLUGIN`.
- Produces: two readout objects (claude-tweaks, dispatch) with `complete: true`, saved to scratch files; the resolved command line; the contamination verdict; the ceiling candidates.

- [ ] **Step 1: Run the readout with the cwd at each main checkout** (not a worktree): `node "$PLUGIN/bin/test-cost.js" readout --from $FROM`, once with the cwd at the claude-tweaks main checkout and once with the cwd at the dispatch main checkout. Save each output unedited to a scratch file, and keep the resolved command line (with `$PLUGIN` and `$FROM` expanded) for the comment.
- [ ] **Step 2: Verify** both objects print `complete: true` (AC1.1) and note the printed counts of runs with no data. Contamination check: find the release-two tag (the release that holds the release-two settings parts named on #6625; `git tag --sort=-creatordate` and `gh release list` in claude-tweaks). When it exists, confirm each window's last run date, read from the printed object, precedes the tag date; a window reaching or passing it is contaminated, so stop and report, not a baseline. When no release-two tag exists yet, write "no release-two tag exists yet" in the comment. If the object prints no last-run date, stop and report BLOCKED.
- [ ] **Step 3: Compute the ceiling candidates** from each object per repository: the 90th percentile and the largest run of core-seconds per pipeline run, taken from the printed fields, not recomputed by hand. Name the object fields used for the comment.

### Task 3: The 5% check, the per-spelling counts, the cross-check and the follow-up

All of this is done before the comment is posted, so the one comment carries it.

**Files:**
- Waived `{plugin}/bin/test-cost.js`: run only; Task 3 Step 1 reads its printed object.
- Waived the cost-log files each readout counted (the per-run `timing.json` and cost log under each main checkout's `.claude-tweaks/pipelines/`): read only; Task 3 Step 2 groups their lines.

**Interfaces:**
- Consumes: the two objects from Task 2, `FROM`.
- Produces: per-repository share, per-spelling counts, the commonest refused spelling, a follow-up record link when over 5%, the cross-check result.

- [ ] **Step 1: State the share per repository** as the `refused` plus `bypass` lines over all cost-log lines in the window, using the counts the printed object carries; name in the comment which fields were used. When the object lacks these fields, stop and report BLOCKED; never post with the check "not run".
- [ ] **Step 2: Count by spelling.** Group the window's `refused` and `bypass` cost-log lines by `spelling` (each repository's cost log, lines dated on or after `FROM`), count each spelling, and take the commonest refused spelling as the follow-up record's scope. Keep the counts for the comment and the follow-up body.
- [ ] **Step 3: When either share is over 5%,** file the follow-up record now, before posting, via `/claude-tweaks:capture` with a spec-shaped body naming the refused and bypassed spellings with their counts (Step 2) and the commonest refused shape; record its number for the comment, and keep #6635 open until that record has landed and a fresh readout is under 5% (AC3.2). The fresh readout is a new comment on the parent issue over a new window of the same rule (7 days, 100 runs); the baseline comment stays as the baseline of record, since later comparison is against the first window.
- [ ] **Step 4: Cross-check** saturated five-minute windows against the 2026-12-04 measurement when machine-load monitoring has figures for the window; otherwise record "not available" for the comment.

### Task 4: Post the one comment and record the maintainer's choice

**Files:**
- No file is created or changed; Task 4 Step 3 verifies that.

**Interfaces:**
- Consumes: everything from Tasks 1-3.
- Produces: one baseline comment on #6625, then a new comment holding the chosen ceilings.

- [ ] **Step 1: Post one comment on the order's parent issue (#6625)** with `gh issue comment 6625 --body-file {file}`: both objects as printed, the `--from` date and each repository's own go-live day with the install record cited, the resolved command lines from Task 2 Step 1, the contamination verdict (Task 2 Step 2), per repository the two candidate values for `run-test-core-seconds-ceiling` (AC2.1) with the fields used, the share per repository with its fields (AC3.1), the per-spelling counts and the follow-up record link when either share is over 5%, the cross-check result, and a request that the maintainer choose the two ceilings. State the accepted risk: no control group, so the baseline is only what the window held. Do not edit this comment afterwards.
- [ ] **Step 2: Verify the post** with `gh issue view 6625 --comments`: exactly one comment holds both objects (AC1.1), the candidates (AC2.1), the share per repository (AC3.1: the refusals-and-bypasses share is stated per repository), and when either share is over 5% a link to the follow-up record for the commonest refused shape, with #6635 staying open until a later readout shows both under 5% (AC3.2: when either is over 5%, a follow-up record for the commonest refused shape exists and is linked from the comment, and this record is not closed before a later readout shows both under 5%).
- [ ] **Step 3: Verify no file changed** in either checkout: `git status --porcelain` is empty in each (AC4.1).
- [ ] **Step 4: Record the maintainer's choice.** After the maintainer answers, post the two chosen values as a new comment on the parent issue (AC2.1). Do not set them in any policy file; the release-two settings parts do that.

## Acceptance coverage

- AC1.1: Task 2 Step 2 and Task 4 Step 2. AC2.1: Task 2 Step 3, Task 4 Steps 1 and 4. AC3.1: Task 3 Step 1 and Task 4 Step 2. AC3.2: Task 3 Step 3 and Task 4 Step 2. AC4.1: Task 4 Step 3.

## Open points for the maintainer

- Release two stays blocked until this record closes, not only when the 5% check fails. The spec says release two waits for this readout; the plan reads that as waiting until the baseline is posted and ceilings chosen. The contamination question (a run made under release-two behavior inside the window) is checked at Task 2 Step 2 by confirming the window's last run date precedes release two's tag date, or stating in the comment that no such tag exists yet.
