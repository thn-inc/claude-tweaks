# Release-two settings in claude-tweaks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Set this repository's test core-seconds ceiling, add the inner-loop line to `CLAUDE.md` through init's update mode, run the first test-health sweep, and post the release-two version and date on the Final readout record (#6639).

**Architecture:** Config and instruction edits only, nothing under `plugin/`. Two edits land in one PR (`.claude-tweaks/policy.yml`, `CLAUDE.md`), both merge-sensitive; the sweep result goes in the PR body; the Final readout comment is posted after the maintainer merges.

**Tech Stack:** YAML policy file, markdown, `node plugin/bin/resolve-policy.js`, `/claude-tweaks:init` update mode, `/claude-tweaks:test-health`, `gh`.

**Spec:** record #6639 (body composed for the plan); order design `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, "The order of arrival".

## Global Constraints

- Nothing under `plugin/` changes; `tests/`, `docs/` are not edited by this part.
- Policy key is `run-test-core-seconds-ceiling`; value is a whole number of core-seconds per pipeline run, copied from the baseline readout comment on parent issue #6625.
- The `CLAUDE.md` line comes from `plugin/skills/init/claude-md-template.md` via update mode, byte for byte; `CLAUDE.md` stays at or under 150 lines.
- A line in `CLAUDE.md` is a rule plus one clause of why; no narrative around the template's line (project CLAUDE.md "CLAUDE.md conciseness" rule).
- Both edited files are in `merge-sensitive-paths`: guarded merge path, held for the maintainer.
- Commit style: `{Verb} {what} — {detail}`; end with the session trailer.

## Review Focus

- Wrong build: the session runs a plugin older than the release holding #6636-#6638, so the key is unknown or the sweep is absent. Expected: stop before any edit. Pinned by Task 1's precheck.
- Ceiling not yet on the parent issue, or ambiguous (several comments). Expected: stop and ask, never guess a number.
- Update mode changes more than the one line (drifted sections). Expected: only the inner-loop line is accepted; the diff is reviewed hunk by hunk.
- `CLAUDE.md` over 150 lines after the add. Expected: one restatement trimmed, never a clause telling the reader what to do. Pinned by Task 2's `wc -l` and budget test.
- The sweep files a duplicate of an issue filed by hand. Expected: keep the sweep-filed issue (it carries the fingerprint marker), close the hand-filed one as its duplicate, log "already filed as #N".
- `CLAUDE.md` has 8 bytes of headroom under the 24,576 B budget. Expected: Task 2 Step 2 frees at least (added bytes minus 8) bytes, measured with `wc -c`; no room found means stop and ask.

## Premise probes (checkout aeab601cb5)

- `CLAUDE.md` is 150 lines now (`wc -l`); the pin is `tests/direct-test-run-guard.test.js` line 1452-1455 (`lines <= 150`); `tests/claude-md-budget.test.js` exists.
- The checkout has no `plugin/bin/test-cost.js`, no `plugin/skills/test-health`, and no `run-test-core-seconds-ceiling` in `policy-schema.js` or `policy.yml`: the three prerequisite parts are not in this checkout, so every probe below must run against the installed build, not this tree.
- `.claude-tweaks/policy.yml` comments follow `# name (#N): sentence with revert signal.` (e.g. line 12, `merge-sensitive-paths (#6389)`); both target files are in `merge-sensitive-paths` (line 13).

## Ordering and ownership

Tasks 1-3 are built in one worktree and one PR. Task 4 runs after the maintainer merges, posted by the session that holds the merge (or the maintainer); it cannot run earlier because the date is the merge day.

---

### Task 1: Precheck and ceiling in policy.yml

**Files:**
- Modify: `.claude-tweaks/policy.yml`
- Read (Waived): `plugin/bin/lib/policy-schema.js` — waived, the precheck step reads the key through `resolve-policy.js` of the installed build instead (this checkout lacks the key until the prerequisites merge).

**Interfaces:**
- Produces: `run-test-core-seconds-ceiling: {N}` in the policy file, consumed by Task 3's sweep run and the final readout.

- [ ] **Step 1: Precheck the build.** Find the installed version (`ls ~/.claude/plugins/cache/claude-tweaks-marketplace/claude-tweaks/`, newest) and confirm it holds #6636, #6637, #6638 (`ls {install}/bin/test-cost.js {install}/skills/test-health/SKILL.md`; `grep -c run-test-core-seconds-ceiling {install}/bin/lib/policy-schema.js` prints at least 1). If any is missing, stop: report NEEDS_CONTEXT naming the missing part. The release-two version is the first release tag that holds #6636, #6637 and #6638: find it from the tags (`gh pr view {N} --json mergeCommit` for each of the three, then the earliest tag from `git tag --contains {sha}` that contains all three). Check that the installed version is that tag or later (stop with NEEDS_CONTEXT if older). Record the tag, not the installed build's version, by writing the line `Release-two version: {tag}` into the PR body file `{scratch}/pr-body.md`; Task 3 Step 3 opens the PR from that file and Task 4 reads the version back from the PR body, so it survives the worktree and a different session.
- [ ] **Step 2: Read the ceiling.** `gh issue view 6625 --comments` and find the baseline readout comment naming the claude-tweaks ceiling. If zero or more than one candidate, stop and ask. Write the value into #6639's body first, then use it below as `{N}`.
- [ ] **Step 3: Add the key** to `.claude-tweaks/policy.yml` as a `# run-test-core-seconds-ceiling (#6639): flags (never stops) a pipeline run whose local test runs used more core-seconds than the value; revert: set it to 0 to switch the line off.` comment followed by `run-test-core-seconds-ceiling: {N}`, placed beside the other commented scalar keys, not inside a map.
- [ ] **Step 4: Verify AC1.1.** From the worktree: `node {install}/bin/resolve-policy.js --values run-test-core-seconds-ceiling` prints `{N}` (the installed build, because this checkout's `plugin/` lacks the key until the parts merge; if the PR's base already carries them, `node plugin/bin/resolve-policy.js ...` is the AC command and must print the same).
- [ ] **Step 5: Commit** `Set test core-seconds ceiling — release-two setting for claude-tweaks (#6639)`.

### Task 2: Inner-loop line in CLAUDE.md via init update mode

**Files:**
- Modify: `CLAUDE.md`
- Test: `tests/claude-md-budget.test.js` (run only)
- Test: `tests/direct-test-run-guard.test.js` (run only if the file still exists at the PR base; its 150-line pin)

**Interfaces:**
- Consumes: the inner-loop line in `plugin/skills/init/claude-md-template.md` (read it in the installed build; never retype it).

- [ ] **Step 1: Run `/claude-tweaks:init` in update mode** and accept only the `## claude-tweaks Pipeline` section's inner-loop line. Review the proposed diff hunk by hunk; reject any other hunk and note it in the PR.
- [ ] **Step 2: Make room, in lines and in bytes.** `CLAUDE.md` is at 150 lines and 24,568 B against the 24,576 B cap in `tests/claude-md-budget.test.js` (8 bytes of headroom). Measure `wc -c CLAUDE.md` before and after Step 1; the added line is the difference. Remove at least (added bytes minus 8) bytes by trimming one restatement elsewhere (never a clause telling the reader what to do) or merging two lines; prefer a line that restates a pointer already in `docs/`. Confirm `wc -c CLAUDE.md` prints 24,576 or less before the test runs. Raising `BUDGET_BYTES` is out of scope. If no restatement frees enough bytes, stop and ask.
- [ ] **Step 3: Verify AC2.1 and AC3.1.** AC2.1: re-run update mode; it reports no difference for `## claude-tweaks Pipeline`. AC3.1: `wc -l CLAUDE.md` prints 150 or less and `wc -c CLAUDE.md` prints 24,576 or less. `npm test -- --full > {scratch}/t.txt 2>&1` is not required; run `node --test tests/claude-md-budget.test.js` (and `tests/direct-test-run-guard.test.js` if present) and quote the pass lines. The budget test pins bytes, the guard test pins lines; if the guard is gone at the PR base, `wc -l` alone enforces lines.
- [ ] **Step 4: Commit** `Add inner-loop rule line — init update mode, CLAUDE.md (#6639)`.

### Task 3: First test-health sweep

**Files:** none modified; evidence goes in the PR body.

- [ ] **Step 1: Run `/claude-tweaks:test-health`** once, from the installed build, in this repository. If it has a dry-run or report-only flag, use it first. It files issues without asking; a partial run is resumed by re-running (the fingerprint marker dedups). Keep every run's three output lines, and after each run read the refs it filed from the sweep's result file beside the cost log.
- [ ] **Step 2: Record in the PR body** (AC4.1), in `{scratch}/pr-body.md`, every run's three output lines verbatim and the union of refs filed across all runs (from the result file beside the cost log), or the line saying none was over the thresholds. A sweep-filed issue that duplicates a hand-filed one: keep the sweep-filed issue (it carries the marker), close the hand-filed one as its duplicate, and log "already filed as #N". Findings left unresolved stay as the filed records; fixing test files is out of scope.
- [ ] **Step 3: Open the PR** from `{scratch}/pr-body.md` (release-two version line, sweep lines and refs, a link to the ceiling comment from Task 1, the session link last); it takes the guarded merge path and is held for the maintainer.
- [ ] **Step 4: Read the PR body back** (`gh pr view {PR} --json body --jq .body`): it shows the `Release-two version:` line, each run's three lines and the union of filed refs, or the line saying none was over the thresholds. If any is missing, edit the PR body and re-read.

### Task 4: Final readout comment (after merge)

**Files:** none.

- [ ] **Step 1: Find the Final readout record** (`gh issue list --search "Final readout" --json number,title` under parent #6625) and confirm exactly one match.
- [ ] **Step 2: After the maintainer merges**, post one comment: `Release two live in claude-tweaks: version {tag from the PR body's Release-two version line}, date {YYYY-MM-DD of the merge}.` The date is the merge day (`gh pr view {PR} --json mergedAt`), the version is the `Release-two version:` line read from the PR body (`gh pr view {PR} --json body --jq .body`), not the installed build's version.
- [ ] **Step 3: Verify AC5.1** with `gh issue view {N} --comments` showing the comment, and note in the PR that it was posted.

## Plan-authoring check notes

- AC coverage: AC1.1 is Task 1 Step 4; AC2.1 and AC3.1 are Task 2 Step 3; AC3.2 is the budget test run in Task 2 Step 3; AC4.1 is Task 3 Steps 2 and 4; AC5.1 is Task 4 Step 3. No test files are written (config-only part), so the clause ids are cited here as a coverage map.
- Verify-then-maybe-change: Gotchas "check which build" is Task 1 Step 1; the duplicate rule (keep sweep-filed, close hand-filed) is Task 3 Step 2; `tests/direct-test-run-guard.test.js` and `tests/claude-md-budget.test.js` are read in Task 2 Step 3. `plugin/bin/lib/policy-schema.js` is `Waived` in Task 1 (reason given there).
- Governing project skills: `policy-key-addition` governs adding a key to `POLICY_KEYS`, which this part does not do (the key arrives in #6637); no other `.claude/skills/` rule names `.claude-tweaks/policy.yml` values or `CLAUDE.md` edits. Not applicable.
- Behavioral claim: "flags, never stops" is carried from the spec and is unverified here; the installed build's `policy-schema.js` row for the key (Task 1 Step 1 reads it) is the place to confirm it before the comment is written.
- Verbatim-command run-once: the `gh` and `resolve-policy.js` commands depend on the not-yet-installed build and #6625's comment; they are shape-only and unprobed in this checkout. Absence-grep, pairing, return-shape, byte-pin (no skill files grow), and renumbering checks do not apply.
