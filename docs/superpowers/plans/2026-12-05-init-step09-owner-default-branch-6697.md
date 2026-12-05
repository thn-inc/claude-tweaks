# init Step 9: align the local branch with the owner's default (#6697) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before `/claude-tweaks:init` Step 9 creates a GitHub repo, compare the local branch name with the owner's default branch and, when they differ, offer to rename the local branch (recommended) or keep it.

**Architecture:** A prose-only change to one interactive bootstrap step file (new sub-step 5a, edits to sub-steps 6 and 7 and the failure table), one summary sentence in `init/SKILL.md`, and one prose-conformance test that pins each new fact and proves each pin can go red.

**Tech Stack:** Markdown skill prose; `node --test` with `node:assert/strict`.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T213540-spec-6697/work/6697-spec.md` (materialized from GitHub issue #6697)

## Global Constraints

- Org default lookup, verbatim: `gh api orgs/{owner} --jq '.default_repository_branch // empty'`. Personal account, or an org call that fails or prints nothing → `main`, GitHub's default for new repositories.
- Current branch, verbatim: `git symbolic-ref --short HEAD`; non-zero exit (detached HEAD) skips 5a silently.
- Existing-branch probe, verbatim: `git show-ref --verify --quiet refs/heads/{default}`; exit 0 → no question, print `A local branch '{default}' already exists, so '{current}' stays the branch to push.`
- Question copy, verbatim: `question` `"This branch is '{current}', but {source} is '{default}'. Rename it before creating the repo?"`, `header` `"Branch name"`, `multiSelect` `false`; Option 1 `label` `"Rename to '{default}' (Recommended)"`, `description` `"Runs git branch -m {current} {default} just before the repo is created, so the new repo's default branch is '{default}'."`; Option 2 `label` `"Keep '{current}'"`, `description` `"The new repo's default branch will be '{current}'."`. `{source}` is `{owner}'s default branch` or `GitHub's default branch`.
- Sub-step 6 push clause, verbatim: `", pushing branch '{branch}'"`.
- Rename in sub-step 7, before `gh repo create`: `git branch -m {current} {default}` when the existing `git rev-parse HEAD` call exits 0, else `git symbolic-ref HEAD refs/heads/{default}`. Keep sub-step 7's plain-call shape (no variable assigned after a `git` call and referenced later — `_shared/scratch-worktree.md` §7). A failed rename reports its stderr and ends Step 9 without creating the repo.
- From `.claude/skills/skill-prose-conformance-tests/SKILL.md`, quoted: "When one region must state many facts, use a missing-facts predicate and prove each fact returns exactly itself." and "Pin each step's own clause instead of the shared token, and assert it occurs exactly once in the region" and "New prose has no pre-change bytes — mutate the live text in memory, and match the failure to its own assertion".
- Size: the step file is 8,354 bytes and `init/SKILL.md` 41,814 bytes; neither is near `RAIL_BYTES`, so no headroom remedy is needed.

## Review Focus

- A user who cancels at sub-step 6 after choosing Rename: the branch must be unchanged (the rename lives in sub-step 7 only) — pinned by AC4.2's slice test.
- A repo with no commits yet (unborn branch): `git branch -m` is unreliable there, so the `symbolic-ref` path must be present — pinned by AC5.1.
- An org that hides `default_repository_branch`: `// empty` must turn a missing field into the `main` fallback rather than the string `null` — pinned by AC1.1.
- A permission error that sends the user back to sub-step 3 after a rename already ran: 5a must re-run for the new owner — pinned by AC8.1.
- A detached HEAD: no question, no crash — pinned by AC3.1.


---

### Task 1: Sub-step 5a, sub-step 6/7 edits, failure rows, SKILL.md summary, and their conformance test

**Role:** integration

Proof(auth): the `auth` flag is a classifier match on the words "permission error" in Deliverable 4 (the existing sub-step 7 permission-error path that returns to sub-step 3); this change adds no credential, token, scope or permission handling. Task 1's AC8.1 pin proves the only permission-related behavior touched — returning to sub-step 3 re-runs 5a — and the diff contains no `gh auth` change (`git diff origin/main -- plugin/skills/init/bootstrap/step-09-establish-github-remote.md` shows the existing `gh auth status` / `gh auth login --web` lines untouched).

**Files:**
- Modify: `plugin/skills/init/bootstrap/step-09-establish-github-remote.md`
- Modify: `plugin/skills/init/SKILL.md` (the `### Step 9: Establish GitHub Remote (Optional)` paragraph)
- Test: `tests/init-github-remote-default-branch-conformance.test.js`

**Interfaces:**
- Consumes: `readText` from `tests/helpers/read-skill.js`; `missingFactsOf`, `assertEachPatternGoesRed` from `tests/helpers/conformance-asserts.js`.
- Produces: nothing other tasks use.

- [ ] **Step 1: Write the failing test** `tests/init-github-remote-default-branch-conformance.test.js`

Header comment: pins #6697 per `skill-prose-conformance-tests`. Define `slice(text, startMarker, endMarker)` returning the text from `startMarker` up to `endMarker`, asserting both exist and start < end. Slices of the step file:
- `SUB_5A` = from `**5a. Align the branch name.**` to `**6. Final confirmation.**`
- `SUB_6` = from `**6. Final confirmation.**` to `**7. Execute.**`
- `SUB_7` = from `**7. Execute.**` to `**8. Downstream effect.**`
- `FAILURE_TABLE` = from `**Failure handling summary:**` to end of file
- `SUB_3` = from `**3. Choose owner.**` to `**4. Confirm name.**`
- `STEP9_SUMMARY` = from `### Step 9: Establish GitHub Remote (Optional)` to `### Step 10` in `init/SKILL.md`

For each slice, a `[pattern, fact]` list; each test asserts `missingFactsOf(list)(slice)` deep-equals `[]` and then runs `assertEachPatternGoesRed(slice, list, missingFactsOf(list))`. Facts, one per pattern, each pattern written to match exactly once in its slice:

`SUB_5A`:
- `AC1.1: org default lookup` — matches the literal `gh api orgs/{owner} --jq '.default_repository_branch // empty'`
- `AC1.1: main fallback for a personal account or unreadable org default` — a personal account / fails or prints nothing → `main`
- `AC2.1: rename option first and Recommended` — `Rename to '{default}' (Recommended)` appearing before `Keep '{current}'` (one regex spanning both labels in order)
- `AC2.2: keep option` — `"The new repo's default branch will be '{current}'."`
- `AC3.1: no question when names match` — same-name clause
- `AC3.1: detached HEAD skips 5a` — `git symbolic-ref --short HEAD` plus its non-zero-exit/detached skip
- `AC3.2: existing default branch prints notice` — `git show-ref --verify --quiet refs/heads/{default}` and the exact notice line
- `AC4.1: rename deferred to sub-step 7` — the held-not-acted sentence naming sub-step 7

`SUB_6`:
- `AC7.1: confirmation names the branch` — `", pushing branch '{branch}'"`
- `AC4.2: Cancel changes nothing` — 5a's held rename survives no Cancel: a clause in sub-step 6 or 5a stating Cancel leaves the branch untouched (place it in `SUB_5A` if the prose puts it there; pin it in whichever slice holds it, once)

`SUB_7`:
- `AC4.1: rename runs before gh repo create` — `git branch -m {current} {default}` occurs before `gh repo create` (index comparison inside the slice, its own test with message `rename must precede gh repo create`)
- `AC5.1: unborn branch uses symbolic-ref` — `git symbolic-ref HEAD refs/heads/{default}`
- `AC6.1: failed rename ends Step 9 with no repo` — failed rename → stderr reported, Step 9 ends, repo not created

`SUB_3` (or `SUB_7`'s permission-error sentence, wherever the prose states it — pin once):
- `AC8.1: returning to sub-step 3 re-runs 5a`

`FAILURE_TABLE`:
- `AC9.1: detached HEAD row`, `AC9.1: owner default unreadable row`, `AC9.1: rename fails row` — one pattern per row, each anchored on the row's leading `| `.

`STEP9_SUMMARY`:
- `AC10.1: Step 9 summary mentions the branch-name offer` — a clause naming renaming the local branch to the owner's default branch.

Ordering control for the AC4.1 index test: build a mutated `SUB_7` with the rename paragraph moved after the `gh repo create` fence, assert it differs from the original, and assert the index check throws with message `rename must precede gh repo create`.

AC11.1 is satisfied by this file running green and by `assertEachPatternGoesRed` proving each pin goes red when its clause is removed.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/init-github-remote-default-branch-conformance.test.js`
Expected: FAIL — `**5a. Align the branch name.**` marker not found.

- [ ] **Step 3: Edit `plugin/skills/init/bootstrap/step-09-establish-github-remote.md`**

Insert `**5a. Align the branch name.**` between sub-steps 5 and 6, carrying every Global Constraints line for 5a (lookup, fallback and source wording, same-name skip, detached-HEAD skip, existing-branch notice, the `AskUserQuestion` copy, held-not-acted with the Cancel clause). Change sub-step 6's `{push_clause}` to `", pushing branch '{branch}'"` with `{branch}` = the name after a chosen rename. In sub-step 7, before the `gh repo create` fence, add the rename: `git branch -m {current} {default}` when the existing `git rev-parse HEAD` call exited 0, else `git symbolic-ref HEAD refs/heads/{default}`, each as its own plain call; a failed rename reports stderr and ends Step 9 with no repo created. Extend the permission-error sentence: returning to sub-step 3 re-runs sub-step 5a for the new owner against the branch's current name. Add three failure-table rows (detached HEAD → no branch question; owner default unreadable → compare against `main`; rename fails → report stderr, nothing created). Keep the existing `gh auth` lines untouched.

- [ ] **Step 4: Edit `plugin/skills/init/SKILL.md`'s Step 9 paragraph** — add one clause: before creating the repo, it offers to rename the local branch to the owner's default branch when they differ.

- [ ] **Step 5: Run the test to verify it passes**

Run: `node --test tests/init-github-remote-default-branch-conformance.test.js`
Expected: PASS, all tests.

- [ ] **Step 6: Commit**

```bash
git add plugin/skills/init/bootstrap/step-09-establish-github-remote.md plugin/skills/init/SKILL.md tests/init-github-remote-default-branch-conformance.test.js
git commit -m "Offer to align the local branch with the owner's default before init creates a repo — refs #6697"
```

---

## Self-review

- **Spec coverage:** Deliverables 1-7 and AC1-AC11 are all in Task 1's Steps 1, 3 and 4.
- **Placeholders:** none.
