---
files:
  - plugin/skills/dispatch/close-out.md
  - plugin/skills/dispatch/close-out-update.md
  - plugin/skills/dispatch/close-out-confirmation.md
  - plugin/skills/_shared/pr-first-merge.md
  - plugin/skills/_shared/github-pr-scan.md
  - plugin/skills/_shared/pr-run-comments.md
  - plugin/bin/close-out-marker.js
  - plugin/bin/lib/dispatch/close-out-marker.js
  - tests/close-out-pr-state-contract-conformance.test.js
---

# Update a Conflicting or Behind Parked PR at Close-out

**Persona:** a maintainer closing out an approved `pending-review` PR with `/claude-tweaks:dispatch close-out #{n}`. The PR has fallen behind `main`, or now conflicts with it, because other records merged while it was parked.

**Goal:** bring the PR up to date and merge it in the same sitting, without the work turning into a hand-run catch-up. Close-out must not rewrite the branch, and must never merge a head the full suite hasn't passed.

**Entry point:** `/claude-tweaks:dispatch close-out #{n}` (or the bare form), reaching a candidate whose `mergeStateStatus` is `DIRTY`/`BEHIND` or whose `mergeable` is `CONFLICTING`. A `[pr-stale]` line from `/claude-tweaks:tidy`'s repo-wide scan, which item 11 only flags, is the usual tip-off.

**Success state:** the PR is updated by a merge of `origin/{base}`, never by a rebase or force-push. The full suite passes on the new HEAD through `verify.js`, CI is green on that HEAD, and the confirmation question names the update before anything merges. That merge is pinned to the verified head. If the maintainer declines the update offer, the PR is left exactly as it was. Declining the merge question after an update leaves the PR `pending-review` with the update still pushed. An update that is on GitHub but not yet verified is marked on the PR itself, so a re-run from any checkout re-verifies it before the merge question.

## Steps

### 1. Close-out finds the PR conflicting or behind
- **URL:** `dispatch/close-out.md` step 2, routing to `dispatch/close-out-update.md`
- **Action:** close-out re-reads CI, then mergeability.
- **Should feel:** a choice, not a dead end.
- **Should understand:** a `DIRTY`/`CONFLICTING` or `BEHIND` result now leads to an update offer rather than a stop. `BLOCKED` with nothing else wrong still proceeds as before.
- **Red flags:** a bare `stopped: mergeStateStatus DIRTY` with no offer; a recommendation to rebase.

### 2. Answer the update offer
- **URL:** `close-out-update.md` step 1 (`AskUserQuestion`, header "Update PR")
- **Action:** pick "Update from {base}", or decline ("Stop" on `DIRTY`, "Skip update" on `BEHIND`).
- **Should feel:** informed about what will happen to the branch. The question says the update merges `origin/{base}` in, pushes it and takes the suite's verdict from CI (with no ci source, runs the full suite here before the push), and re-reads CI. It also warns that pushing may dismiss existing approvals.
- **Should understand:** declining touches nothing. On `DIRTY` the candidate stops with `stopped: mergeStateStatus DIRTY — update declined`. On `BEHIND` close-out continues to labeling and the merge question as it always did, except on a re-run over an earlier unverified update (step 6). There, `BEHIND` offers only "Update" or "Stop", since that head has not been verified.
- **Red flags:** a decline that still pushes or changes the PR; an offer with no mention of the merge-not-rebase method; a "Skip update" offered over an unverified update.

### 3. The update runs in its own worktree
- **URL:** `close-out-update.md` steps 2-5
- **Action:**
  - Close-out pins `origin/{head}` to the PR's head sha and creates a detached `{main-checkout}/.worktrees/close-out-{number}`.
  - On `DIRTY` it merges `origin/{base}` and resolves conflicts, asking the maintainer when a resolution isn't clear-cut. On `BEHIND` it runs `gh pr update-branch` (never the rebase variant).
  - With a `ci` source for the suite, it first pushes any commits the PR lacks with a plain push (on `BEHIND` nothing, since `gh pr update-branch` already put the update on GitHub), then runs the scoped `verify.js` invocation on that pushed head and takes the suite's verdict from CI. A suite CI cannot answer (exit 3) is re-run once with `--local`, and the reason is reported. The gate needs `verifiedHead` at the pushed head.
  - With no ci source, it runs the full suite through `verify.js --local`, then pushes any commits the PR lacks with a plain push. `--local` is what lets that unscoped run go ahead under a declaration's `"localRuns": "on-request"`, which refuses an unscoped run naming a CI-declared suite without it.
- **Should feel:** careful: nothing reaches the merge question before the suite has passed on the new head, and a conflict that keeps both texts but drops one side's intent gets caught by the suite, not by luck.
- **Should understand:**
  - Before anything lands on GitHub, close-out posts a `close-out-update` comment on the PR marking the update as pending. That happens before `gh pr update-branch` on `BEHIND` and before the push on `DIRTY`. The comment names the update method, the conflicted files and the resolution commit. If close-out cannot write the comment, or the comment isn't found again afterwards, it stops before landing anything (`stopped: update failed — marker not written`).
  - A failed verification pushes nothing more. It keeps the worktree and prints `/claude-tweaks:dispatch close-out #{record}`. Re-running that resumes the verification instead of starting over. On `BEHIND`, and on the ci path, the update is already on GitHub, and the pending marker keeps any later run from merging it on CI alone.
  - On `BEHIND` close-out has nothing of its own to push. The push runs only for a `DIRTY` resolution or a fix made on a resume — before the verify on the ci path, after it with no ci source.
  - On `DIRTY`, close-out checks that the fetch of `origin/{base}` matches the live base tip before merging (`stopped: update failed — base not fetched`). A conflict close-out cannot resolve is aborted with nothing pushed: `stopped: update failed — conflict not resolved`. A rejected `gh pr update-branch` stops with `stopped: update failed — update-branch rejected`. When the PR head is unchanged on every one of up to three spaced reads, nothing landed: the marker is cleared (or, when an earlier update's marker was already pending, restored to what it said before this run's write) and the worktree removed.
  - A `close-out-update` marker whose status line close-out cannot recognise (for example one edited in the GitHub web UI) is never read as "no marker": the candidate stops with `stopped: update failed — marker unreadable`. A web-UI edit that only turns line endings into CRLF still reads as the marker it was.
  - A pending marker is read, written and extended by `bin/close-out-marker.js`, never composed by hand; a clear still rewrites the saved body's status line to `close-out-update: cleared ({reason})`, the rest kept. Conflicted file names reach it through a file, so a name like `app/routes/posts.$slug.tsx` is recorded exactly. A `pre-update-head` or resolution commit in the comment that is not a full 40-hex sha reads as `unknown` and is never pasted into a command. A conflicted path holding a comma or leading or trailing whitespace, or named exactly `none` or `unknown`, cannot be recorded by name, so that update's conflicted files are recorded as `unknown`.
  - A failed `git worktree add`, checkout or fetch stops the candidate (`stopped: update failed — command failed`). Close-out never carries on in another directory.
  - Without `gh`, close-out stops before offering anything (`stopped: update failed — gh absent`), because the update path has no MCP form.
  - A resume does not pick up a worktree left mid-merge or holding uncommitted tracked changes. It stops with `stopped: update failed — conflict not resolved` and keeps the worktree, for the maintainer to finish the merge in it or remove it. A worktree whose history has diverged from the PR head stops with `stopped: update failed — head moved`.
  - Any other command that fails stops the candidate with `stopped: update failed — command failed`.
- **Red flags:** a `git rebase` or a `--force` push; verification run from the main checkout instead of the update worktree; a worktree under `.claude/worktrees/`; a leftover `.worktrees/close-out-*` after a stop that should have torn it down; `stopped: update failed — verification` on a repo whose declaration sets `localRuns`, because the verify ran without `--local` and exited 2 before any check.

### 4. CI is re-read on the new HEAD
- **URL:** `close-out-update.md` step 6
- **Action:** close-out confirms the PR head equals the verified sha and waits for the head's checks. It then re-reads CI and mergeability.
- **Should feel:** like the one wait is worth it, because the update itself created the pending checks.
- **Should understand:**
  - Only `passing` CI on the verified head continues.
  - A head that moved during the wait stops with `stopped: update failed — head moved`.
  - `UNKNOWN` mergeability straight after a push gets a few re-reads before it counts.
  - A PR that is still `DIRTY`, or `BEHIND` again, stops with `stopped: mergeStateStatus {status} after update`. There is no second offer in the same run.
- **Red flags:** merging on the pre-update CI read; a stop on the first `UNKNOWN`.

### 5. Confirm and merge the verified head
- **URL:** `dispatch/close-out-confirmation.md`, then `close-out.md` step 5 → `_shared/pr-first-merge.md` Step 3
- **Action:** read the merge question and confirm.
- **Should feel:** that you are reviewing what changed. The question says the PR was updated by close-out, by which method, which files conflicted, and which resolution commit to look at.
- **Should understand:**
  - CI status and mergeability in the question are the post-update reads.
  - Close-out re-checks the head just before merging and passes the verified sha. Step 3 then appends `--match-head-commit`, so a merge, or the arming of one, is accepted only against the verified head.
  - The update note ends `review it before merging; any approval above predates it.` The approver the question names reviewed the head before the update, not the resolution.
  - Declining here leaves the PR `pending-review`, but an update that already ran stays pushed. Because this run verified that head, the decline clears the pending marker (`cleared (declined at confirmation gate)`). A `merged` outcome clears it too. An `armed` outcome leaves it pending until the merge lands.
- **Red flags:** a question still showing the pre-update `DIRTY` and recommending Skip; a merge without `--match-head-commit` after an update.

### 6. Re-run close-out after a pushed update that failed
- **URL:** `close-out.md` step 2 (reads the `close-out-update` marker for every candidate), then `close-out-update.md` step 2's Resume
- **Action:** run `/claude-tweaks:dispatch close-out #{n}` again, from the same checkout or a different clone, after an earlier run pushed an update whose verification or CI failed.
- **Should feel:** safe from any machine. The PR may look `CLEAN` now, but close-out remembers it was updated and not yet verified.
- **Should understand:**
  - A pending marker routes the run to the resume whatever `mergeStateStatus` says. With no local `.worktrees/close-out-{number}`, close-out adds a fresh one at the PR head and verifies it (CI's verdict with a ci source, else the full suite here) before the merge question.
  - The update clause reports the method, conflicted files and resolution commit the earlier run recorded on the marker. Those values are no longer derived from local history, which a pushed update has left. A second update on top of an unverified one appends to the marker instead of replacing it.
  - If the base has moved again (the PR is `DIRTY` or `BEHIND` once more), the resume goes back to the update offer instead of re-verifying into the same stop every time.
- **Red flags:** reaching the merge question on a head with no `verifiedHead` `verify.js` stamp after an update; an update clause naming `none` when the earlier run resolved conflicts; the same verify-then-stop loop on every re-run.

## Origin
- Updated during build of #6656 (with a `ci` source, step 3's update is pushed first and takes the suite's verdict from CI; `BEHIND` verifies the server-updated head; the local whole suite stays for a project with no ci source and a suite CI cannot answer).
- Updated during build of #5370 (step 3's verify passes `--local`, so a declaration's `"localRuns": "on-request"` no longer refuses the update's whole-suite run).
- Updated during build of #4331 (marker parsing, validation and accumulation moved into `bin/close-out-marker.js` and `bin/lib/dispatch/close-out-marker.js`; conflicted paths passed by file; the prior pending body saved before each write for the nothing-landed restore).
- Updated during build of #4317 (durable `close-out-update` resume marker on the PR, resume values from the marker, failed-command and base-fetch stops, gh-absent stop).
- Created during build of #4273. Observed on 2026-10-25 closing out #4028 (PR #4205): close-out stopped on `DIRTY`, the maintainer had to ask for the update by hand, and a cleanly-resolved three-file merge still broke one test that only the full suite caught.
