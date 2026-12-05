# Remove the claude-tweaks test-run hook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delete this repository's own direct-test-run hook (`tools/direct-test-run-guard.{js,sh}`, its registration, its tests) once its recorded removal condition holds, and re-point everything that cited it.

**Architecture:** The contract step of an expand-contract change. The plugin's hook (declared by #6634's `testRuns` key) now routes direct test runs; this repo's hook stands down and writes a note per call it still acted on. Task 1 proves the condition and stops the build if it does not hold. Tasks 2-4 delete, move the one non-guard pin, sweep, and settle four open issues.

**Tech Stack:** Node 18+, `node --test` via `node tools/run-tests.js`, markdown docs, `.claude/settings.json`, GitHub issues via `gh`.

**Spec:** `specify-plan-body-6640.md` (record #6640); the order's design is `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, section "claude-tweaks' own hook".

## Global Constraints

- Removal condition (spec, Prerequisites): `node tools/direct-test-run-guard.js --acted --days 14` exits 0, at least 14 days after the pull request that closed #6634 merged. When it exits non-zero or fewer than 14 days have passed, **nothing is built**.
- `removal-condition-execution` skill, verbatim: "Run it and put the result in the PR." / "Delete the step; never renumber the survivors" / "Add `.claude/skills` to the roots: project skills restate plugin contracts" / "Identifiers (the date, the step number, the guard's name) are what acceptance greps check. The concept the removed thing introduced has words of its own." / "Post both to the PR as soon as the check has run, before the first deleting commit is pushed". Its Decision Framework: leave `docs/incident-log.md`, `CHANGELOG.md`, `docs/superpowers/plans/*`, `docs/plans/*-ledger.md`; rewrite live docs, code comments, test titles.
- Governing-skill check: the project skills under `.claude/skills/` naming a touched file are `removal-condition-execution`, `windows-checkout-test-parity`, `shell-scanner-bash-differential` (quoted here) and `skill-prose-conformance-tests`/`verify-scope-rule-kind` (no applicable rule: no skill prose is pinned by a new test, and no rule kind is added to `verify-scope.json`, only a file token removed).
- `windows-checkout-test-parity` skill, verbatim: a test measuring a tracked non-skill file against a budget must "Read it through `tests/helpers/read-skill.js`'s `readText()` first, so the count is of LF bytes regardless of the checkout's line endings."
- `shell-scanner-bash-differential` skill: its `tools/direct-test-run-guard.sh (#5794)` section ("is a different kind of twin: a sh prefilter…") describes only the deleted file and goes with it.
- `.claude/**` is a merge-sensitive path and an impact rule: editing `.claude/settings.json` selects the full suite.
- `docs/incident-log.md`, `CHANGELOG.md`, `docs/plans/*-ledger.md`, `docs/superpowers/plans|specs/**` and `.claude-tweaks/pipelines/**` keep their historical mentions (no live code reads them).
- No `plugin/**` file changes; the plugin's hook and the path are out of scope.
- Commit style: `{Verb} {what} — {detail}`.

## Review Focus

- The 150-line cap on `CLAUDE.md` loses its only line-count test when the guard's test file goes; the replacement must fail at 151 lines, pass at 150, and count a file with and without a trailing newline the same way the old one did.
- A session on a build older than the path still depends on this hook; the note being empty does not prove none exists.
- A doc sentence that said "the guard denies" is re-pointed at the plugin's hook, which the spec says reroutes without denying (unverified at authoring: the plugin hook's source is not in this checkout; Task 3 reads it before any sentence is written); copying "denies" over would be false.
- Journeys link each other by filename; retiring the journey file would leave dangling links.
- `tools/test-durations.json` must not keep a name no test file has (`tests/run-tests-shard.test.js` fails on a stale entry).

## Probe record (done at authoring against checkout aeab601cb5)

- Spec Gotchas contain no bullet starting "ASSUMPTION — verify at build:"; no premise table is owed.
- `tools/direct-test-run-guard.js` at this commit has **no** `--acted` flag or stand-down (`grep -n "acted\|--days" tools/direct-test-run-guard.js` prints nothing), and `testRuns` appears only in `tools/engine-measure.js` and old plans. So #6634 has not landed here: the trigger command is **unverified shape-only** and the build starts blocked on #6634. The build checkout must be taken from a commit that includes #6634.
- `tests/claude-md-budget.test.js` already exists and holds only the **byte** budget (`BUDGET_BYTES = 24576`). The 150-line pin (`AC13.1`, with a local `lineCount`) is at `tests/direct-test-run-guard.test.js:1406,1452-1456`. The move therefore **adds** a test to the existing file; it creates nothing.
- `.claude/settings.json`: the guard is the only entry under `hooks.PreToolUse` (matcher `Bash`), and `hooks` is the file's last key. Removal takes out the whole `hooks` key; other keys stay byte-identical.
- `tools/test-durations.json` is generated by `node tools/run-tests.js --record-durations tools/test-durations.json` (`tools/test-durations-reporter.js`); its entry is line 755, `"tests/direct-test-run-guard.test.js": 1726`.
- Absence-grep control (AC3 command, run at the base commit): it prints 22+ matches in `tools/`, `tests/`, `perf/`, `docs/`, `.claude/`, `.gitattributes`, `.claude-tweaks/verify-scope.json`, so it can match its target. The `':!…'` exclusions are the plan correction per #4579; they only remove history copies.
- Full list of non-history files naming the guard at the base (the sweep list, derived from the grep, not from the spec): `.claude-tweaks/verify-scope.json`, `.claude/settings.json`, `.claude/skills/shell-scanner-bash-differential/SKILL.md` (lines 78, 326, 334, 337), `.claude/skills/windows-checkout-test-parity/SKILL.md` (lines 207, 208), `.gitattributes:13`, `docs/REGISTRY.md:20` (hits on `docs/hooks.md`'s description line), `docs/donts.md:23`, `docs/hooks.md:63`, `docs/journeys/declare-a-verify-scope-1924.md:57`, `docs/journeys/run-several-test-files-through-the-runner-5547.md`, `docs/plugin-structure.md:179-180`, `perf/direct-test-run-prefilter.test.js`, `tests/direct-test-run-guard.test.js`, `tools/direct-test-run-guard.{js,sh}`, `tools/test-durations.json:755`.
- Files that mention the guard in other words (no filename): `tests/tmp-dir-cleanup-conformance.test.js:4` and `tests/helpers/tmp-dir.js:6` ("allowed by the direct-test-run guard, #5547"), `docs/journeys/run-the-suite-alongside-sibling-sessions-3969.md:27,103` ("a repo-local guard steers multi-file direct runs to"), `tools/run-tests.js:20,1129` and `tests/run-tests-isolation.test.js:1300` (cite #5547 for the runner's own file-operand form; the runner stays, so these are no-change).
- No test pins the moved/removed prose of `docs/hooks.md`'s repo-hook paragraph or `docs/donts.md`'s clause: a content grep of `tests plugin tools perf .claude` for "repo-local hook outside this dispatcher", "denies the direct form", "maintainer-side PreToolUse guard" and "blocked a direct test run" hits only the guard's own files and the journey.

## Decisions settled at planning

- **Journey:** rewrite in place, keeping its filename (`run-several-test-files-through-the-runner-5547.md` is linked from `run-the-suite-alongside-sibling-sessions-3969.md` and `keep-loopback-suites-out-of-the-engines-test-step-6453.md`). Rewrite rule: steps describe what a session sees from the plugin's hook (reroute, no deny); `files:` frontmatter lists `tools/run-tests.js` and `tests/run-tests-isolation.test.js` plus the plugin hook module named by `grep -rn "testRuns" plugin/bin` at build. If that grep finds no plugin hook module, stop: Task 1's condition does not hold.
- **Plugin hook behavior is read, not assumed:** before writing any doc sentence about it, read the plugin hook's source and its tests; write only what they pin. Task 1 Step 1 records which branch applies: **reroute-only** (the plugin hook never denies) or **can-deny**. Reroute-only: the deleted `AC12.1` check ("every documented node --test command is one the guard allows") is dropped on the ground that nothing denies. Can-deny: Task 2 keeps an equivalent check against the plugin's own classifier (Task 2 Step 1b) instead of dropping it.
- **Parity of coverage:** the classifier's table tests go with the file. The loss of that coverage is accepted, because the plugin's own tests pin the plugin's routing; state that in the PR and name the plugin test file that does.
- **Issue dispositions** (#5810, #5755, #5754, #5752): read each; the test for "concern still holds" is whether the issue describes behavior (a shape misclassified, a prefilter cost, a message) that is reproducible by a command run against the plugin's hook. Holds: comment re-pointing at the plugin hook and leave open (add no new work here). Does not hold, or describes only the deleted file: comment "the file is gone (removed in {PR})" and close. Record the verdict per issue in the PR.
- **settings.json:** remove the whole `hooks` key (no empty containers).
- **Older-build safety:** the registration is read by Claude Code from this checkout, not by the plugin; a run in flight on an older plugin build does not consume it. The only dependent is a session on a build older than the path, covered by Task 1's old-build check, which maps each live session to its loaded build from that session's own file (`claude-tweaks-test-route-<session id>.json` in the machine's temporary folder, whose `build` field the plugin's session start writes; the shape is unverified here because #6634 is not in this checkout, so Task 1 Step 3 reads the plugin's writer first). A live session with no such file, or whose build cannot be read, counts as old and the build stops. State both in the PR with `[IL-85]`'s removal condition.
- **14-day clock anchor:** the merge of the pull request that closed #6634 (the spec's Trigger). The release that carries the plugin hook and the stand-down is not a stop condition; it is only quoted, with its date, beside the merge date in the PR, and it names the reference build for the old-build check.

---

### Task 1: Prove the removal condition (gate; nothing is deleted here)

**Role:** judgment
**Review risk:** high

**Files:**
- Read: `tools/direct-test-run-guard.js` (must contain `--acted`)
- Read: `plugin/bin/lib/hooks/` (the plugin hook module, its tests, and the session-start writer of `claude-tweaks-test-route-<session id>.json`)
- Waived `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`: read for the stand-down rule; no change.

**Interfaces:**
- Produces: a recorded condition result (command, output, exit code, #6634 merge date, release tag and date, old-build check result) posted to the PR before Task 2's first commit is pushed.

- [ ] **Step 1: Confirm the checkout carries #6634, and read how the note works.** `grep -n "acted" tools/direct-test-run-guard.js` must print matches, and `grep -rn "testRuns" plugin/bin` must print the plugin hook. If either prints nothing, stop BLOCKED: #6634 has not landed. Then read, in `tools/direct-test-run-guard.js`, how `--acted` treats a missing note and where the note lives (expected: `<git-common-dir>/claude-tweaks-test-costs/repo-hook-acted.jsonl`, one file for every worktree; the guard writes it only when it acts, so a missing note is an empty note, not a failure), and read the plugin hook's source and tests. Record two results: the note's path and missing-note behavior, and the branch that applies (**reroute-only** or **can-deny**, per Decisions). If `--acted` errors on a missing note instead of treating it as empty, or the stand-down is absent from the guard, stop BLOCKED.
- [ ] **Step 2: Run the condition, then prove it ran on a real window.** From the main checkout of this repository: `node tools/direct-test-run-guard.js --acted --days 14; echo "exit $?"`. Expected: no lines, `exit 0`. Any other result: stop, change nothing, leave the record as is. Exit 0 is accepted only after all three of these hold, because a missing note, a note under another RUN_ROOT or worktree, or a late-started note also prints nothing: (a) the command ran in this repository (`git rev-parse --show-toplevel` and `git rev-parse --git-common-dir` printed, the latter matching the note path from Step 1); (b) the stand-down is in the guard at HEAD (the Step 1 grep); (c) the stand-down has been on the integration branch since the merge of #6634's pull request, at least 14 days ago: `gh pr view <the PR that closed #6634> --json mergedAt` and `git log --format='%H %cs' -- tools/direct-test-run-guard.js` (the commit that added the stand-down is on the integration branch, dated at least 14 days before today). Fewer than 14 days since the merge: stop. The release tag and its date (`gh release list`) are recorded for the PR and for Step 3, and are not a stop condition.
- [ ] **Step 3: Old-build check.** The reference build is the first plugin release containing the plugin hook and the stand-down (the release tag recorded in Step 2). Read the plugin's session-start writer (found in Step 1) to confirm the file name and the `build` field, then for every live session find its id and read `claude-tweaks-test-route-<session id>.json` in the machine's temporary folder (`ps -axo pid,command | grep -i "[c]laude"` lists the processes; `ls "${TMPDIR:-/tmp}"/claude-tweaks-test-route-*.json` lists the files; read each file's `build`). A live session with no such file, or whose build cannot be read, counts as old. Any session on a build older than the reference build, or counted as old: stop and report which sessions and why; do not delete.
- [ ] **Step 4: Post the result.** AC1.1: put the `--acted --days 14` command, its output (no lines), exit code 0, the Step 2 proofs (a)-(c), the three dates (#6634 merge, release tag, release date) and the old-build result into the PR body (also the Deliverable "condition's own check"), before pushing any deleting commit. The PR quotes the release and its date beside the merge date. Check: `gh pr view <PR> --json body --jq .body` contains `exit 0`.

### Task 2: Move the line pin, delete the hook, its registration and config entries

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tests/claude-md-budget.test.js` (add the line-cap test)
- Create (only on the **can-deny** branch recorded in Task 1 Step 1): `tests/documented-test-commands-plugin-hook.test.js`
- Delete: `tools/direct-test-run-guard.js`
- Delete: `tools/direct-test-run-guard.sh`
- Delete: `tests/direct-test-run-guard.test.js`
- Delete: `perf/direct-test-run-prefilter.test.js`
- Modify: `.claude/settings.json` (drop the `hooks` key)
- Modify: `.gitattributes` (drop line 13)
- Modify: `.claude-tweaks/verify-scope.json` (drop the file from `journeys`' command; leave the other twelve files and rule order untouched)
- Modify: `tools/test-durations.json` (drop line 755; do not re-record, which rewrites every weight; its producer is `tools/test-durations-reporter.js`, read in the Probe record)
- Modify: `tests/tmp-dir-cleanup-conformance.test.js` (line 4 comment: reword "allowed by the direct-test-run guard, #5547" to "run directly outside the runner, #5547"; behavior unchanged)
- Modify: `tests/helpers/tmp-dir.js` (line 6 comment, same rewording)
- Waived `tools/run-tests.js`: cites #5547 for its own operand form, which stays; read at Step 5 to confirm no mention of the hook.
- Waived `tests/run-tests-isolation.test.js`: line 1300 describes the runner's drop-in form, which stays.

**Interfaces:**
- Produces in `tests/claude-md-budget.test.js`: `lineCount(text: string): number` (a trailing newline does not add a line; the exact body of the old helper at `tests/direct-test-run-guard.test.js:1406`) and `assertWithinLines(text: string, cap: number): void`, which throws `${n} lines` past `cap`. Both the positive and the control tests call `assertWithinLines`.

- [ ] **Step 1: Write the tests** in `tests/claude-md-budget.test.js`, reading through `readText` (already imported): `test('AC5.1: lineCount ignores one trailing newline', …)` asserting `[lineCount('a\nb\n'), lineCount('a\nb')]` deep-equals `[2, 2]`; `test('AC5.2: a 150-line text passes and a 151-line text throws', …)` using `'x\n'.repeat(150)` (passes) and `'x\n'.repeat(151)` (`assert.throws` with `assertWithinLines`, the same function); `test('AC5.3: CLAUDE.md is 150 lines or fewer', …)` calling `assertWithinLines(readText(<CLAUDE.md>), 150)`.
- [ ] **Step 1b: Branch step (only when Task 1 recorded can-deny).** Create `tests/documented-test-commands-plugin-hook.test.js`: collect every `node --test ...` command documented in `docs/**/*.md` and `CLAUDE.md` (read through `readText`) and assert that the plugin's own classifier (the exported function Task 1 Step 1 named, required from `plugin/bin/lib/hooks/`) returns its allow verdict for each; the assertions live in one function that both the positive test and the negative control call. Go-red proof: the control feeds that same function the command `node --test tests/a.test.js tests/b.test.js` (a form the classifier denies) and expects it to throw; confirm the control fails when the classifier call is stubbed to always allow, then revert. Also run it with the real classifier, expected PASS. On the reroute-only branch this step is skipped and the PR says why, citing the plugin source read in Task 1.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/claude-md-budget.test.js` (plus `tests/documented-test-commands-plugin-hook.test.js` on the can-deny branch). Expected: PASS (the cap already holds). Go-red proof: temporarily change the cap in the AC5.2 151-line case to 151 and confirm AC5.2 fails, then revert; record in the PR.
- [ ] **Step 3: Delete** the four files with `git rm`, then remove the `hooks` key from `.claude/settings.json` (valid JSON, other keys byte-identical: `git diff` shows only that block), `.gitattributes:13`, the `journeys` command's `tests/direct-test-run-guard.test.js` token (and its separating space), and `tools/test-durations.json` line 755 (keep the JSON valid).
- [ ] **Step 4: Reword the two comments** in `tests/tmp-dir-cleanup-conformance.test.js` and `tests/helpers/tmp-dir.js` (read both in full first for any other stale reference; the Gotchas name them).
- [ ] **Step 5: Verify.** `node plugin/bin/verify.js` must read the declaration with `ok: true` and the `journeys` check must run without the deleted file (AC6.1, AC6.2). `git ls-files tools/direct-test-run-guard.js tools/direct-test-run-guard.sh tests/direct-test-run-guard.test.js perf/direct-test-run-prefilter.test.js` prints nothing (AC2.1). `node -e "JSON.parse(require('fs').readFileSync('.claude/settings.json','utf8'))"` exits 0 and `git diff -- .claude/settings.json` shows only the removed `hooks` block (AC4.1, AC4.2). `node tools/run-tests.js tests/run-tests-shard.test.js tests/claude-md-budget.test.js tests/tmp-dir-cleanup-conformance.test.js` passes. Run in this checkout; redirect the output to a file.
- [ ] **Step 6: Commit** `git add -A tools tests perf .claude .claude-tweaks/verify-scope.json .gitattributes` then `git commit -m "Remove the repo test-run hook — its removal condition held; line cap moved to claude-md-budget"`.

### Task 3: Sweep docs and project skills

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `docs/donts.md` (line 23)
- Modify: `docs/hooks.md` (line 63, delete the whole repo-hook bullet)
- Modify: `docs/plugin-structure.md` (lines 179-180, delete both entries)
- Modify: `docs/REGISTRY.md` (line 20; read the row, edit only if it names the repo hook)
- Modify: `docs/journeys/declare-a-verify-scope-1924.md` (line 57)
- Modify: `docs/journeys/run-several-test-files-through-the-runner-5547.md` (rewrite per the decision above)
- Modify: `docs/journeys/run-the-suite-alongside-sibling-sessions-3969.md` (lines 27, 103)
- Modify: `.claude/skills/shell-scanner-bash-differential/SKILL.md` (lines 78, 326, 334-337 and the section they belong to)
- Modify: `.claude/skills/windows-checkout-test-parity/SKILL.md` (lines 207, 208)
- Waived `docs/incident-log.md`: history; names the guard, kept, and excluded from the Step 5 sweeps.
- Waived `docs/journeys/keep-loopback-suites-out-of-the-engines-test-step-6453.md`: line 74 only links the journey by filename, which is kept; read at Step 3 to confirm.

**Interfaces:**
- Consumes: the plugin hook's observed behavior from reading its source and tests (Decisions section); no doc sentence says it denies.

- [ ] **Step 1: Rewrite the `docs/donts.md` rule's tail.** Keep "Don't run two or more test files, a loop over test files, or a script that spawns `node --test` outside `tools/run-tests.js`" and its reason; replace "`tools/direct-test-run-guard.js` denies the direct form (#5547)" with the plugin hook routing the direct form to the runner (name the hook module found in Task 1). The rule and its `[IL-nn]` tag stay.
- [ ] **Step 2: Delete** the `docs/hooks.md` repo-hook bullet and the two `docs/plugin-structure.md` entries (no renumbering anywhere). `docs/journeys/declare-a-verify-scope-1924.md` step-4 line 57: replace with a dated line saying the eleventh file was removed with the guard (#6640); the journey's suite count words ("names an eleventh file", ten/eleven) are re-counted against the new `journeys` command (three forms: the number, any bucket sentence, the cardinal word; grep `-e 'eleventh' -e 'eleven' -e 'twelve' -e 'thirteen' -e '13 '` over that journey and `docs/` for `journeys` suite counts).
- [ ] **Step 3: Rewrite the 5547 journey** for the plugin's hook per the rule above: persona, goal and success state stay; step 1 (single file untouched), step 2 (multi-file reroute) re-sourced from the plugin hook; drop the sh-prefilter and `.claude/settings.json` claims; the deleted `AC12.1` parenthetical goes. In `run-the-suite-alongside-sibling-sessions-3969.md:27` and `:103` replace "a repo-local guard" with "the plugin's hook"; keep the dated history line 103 as history but append nothing false.
- [ ] **Step 4: Edit the two project skills.** Delete the `tools/direct-test-run-guard.sh (#5794)` section and its bullet list in `shell-scanner-bash-differential` (the heading before it at line 76-78 "A new consumer of the segment walker is replayed over recorded commands" is general and stays; reword only the `direct-test-run-guard.js` example at line 78 to a neutral "a classifier built on the walker"); in `windows-checkout-test-parity` drop the `#5794 AC5.1` and the `tests/direct-test-run-guard.test.js`/`perf/direct-test-run-prefilter.test.js` citations (rows 207-208), keeping each row's general lesson with a different cited test or none.
- [ ] **Step 5: Run the sweeps** (each must print only history paths, per the Decision Framework):
  - AC3.1: `git grep -n -F "direct-test-run-guard" -- . ':!.claude-tweaks/pipelines' ':!docs/superpowers/plans' ':!docs/superpowers/specs' ':!docs/plans/*-ledger.md' ':!docs/incident-log.md' ':!CHANGELOG.md'` prints nothing.
  - `git grep -n -i -e 'repo-local guard' -e 'repo-local hook' -e 'direct-test guard' -e 'direct test run' -e 'direct-test-run' -e 'prefilter' -e 'PROGRAM_WORDS' -e '#5794' -e 'dtrg' -- . ':!.claude-tweaks/pipelines' ':!docs/superpowers' ':!docs/plans/*-ledger.md' ':!docs/incident-log.md' ':!CHANGELOG.md' ':!plugin'` — classify each hit (history stays, others rewrite). `prefilter` also names the plugin's unrelated prefilters; those stay.
  - `git grep -n -e 'run-several-test-files-through-the-runner'` — every link still resolves.
- [ ] **Step 6: Run the full suite** `npm test -- --full > {scratch}/full.txt 2>&1`; conformance tests pin prose. Re-run any failing file alone before judging.
- [ ] **Step 7: Commit** `git commit -m "Re-point docs and project skills off the removed test-run hook — plugin hook is the enforcer"`.

### Task 4: Settle the four issues and close out the PR

**Role:** judgment
**Review risk:** high

**Files:**
- None in the repo (GitHub state only).

- [ ] **Step 1: Read #5810, #5755, #5754 and #5752** (`gh issue view N --comments`). Apply the decision test above to each.
- [ ] **Step 2: Comment on each** with the verdict (`gh issue comment N --body-file {file}`): "the file is gone (removed in {PR})" then either close (`gh issue close N`) or re-point at the plugin's hook and leave open. Re-fetch labels and state right before each write (siblings may have closed one).
- [ ] **Step 3: Record in the PR** the four verdicts (AC for the Deliverable), the hand check of AC7.1 (a typed `node --test tests/a.test.js tests/b.test.js` in this repository, in a session on a current build, is routed by the plugin hook; paste what the session saw), the `[IL-85]` removal condition, the accepted loss of the classifier's table coverage naming the plugin test file that pins routing, and that the excluded grep paths are history only.

## Spec coverage

| Clause | Where |
|---|---|
| AC1.1 | Task 1 Step 4 |
| AC2.1 | Task 2 Step 5 |
| AC3.1 | Task 3 Step 5 (first sweep bullet) |
| AC4.1 | Task 2 Step 5 |
| AC5.1 | Task 2 Step 1 and Step 2 |
| AC6.1 | Task 2 Step 5 |
| AC7.1 | Task 4 Step 3 (hand check, no automated check exists for a live session's routing) |

Waived AC3.2: it is the spec's dated observation that the search matched at 2026-12-05, not a behavior; the Probe record's absence-grep control re-runs it at the base commit and records the matches.

Deliverables: the check run (Task 1), deletions (2), registration (2), verify-scope and durations (2), the line pin (2), docs and skills (3), the four issues (4).
