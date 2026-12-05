# Local Machine Cost Final Readout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the second-window cost readout in claude-tweaks and dispatch, and post the order's verdict as one comment on parent issue #6625.

**Architecture:** Read-only reporting. Two `test-cost.js readout` runs (one per main checkout, both through the installed plugin's copy of the script) feed one verdict comment. No repository file changes.

**Tech Stack:** Node CLI `bin/test-cost.js` in the installed claude-tweaks plugin (delivered by #6633; it is absent at commit aeab601cb5 and from the installed 6.186.0 build, so it is a blocking prerequisite), `gh`.

**Spec:** record #6641 (spec body `specify-plan-body-6641.md`); rules live in the order's design, `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, "The sweep and the readout" and the Frame's Measure.

## Global Constraints

- The part changes no file in either repository (AC5); the output is a comment on parent issue #6625.
- The measure is the median, never the mean, of core-seconds of local test runs per pipeline run.
- `--from` is the later of the two repositories' release-two go-live days; `--rule-from` is the release-two version.
- Per repository, the second window lasts as many days as that repository's first window, read from the `window.from` and `window.to` of that repository's baseline object on #6625. `--to` is `--from` plus that many days less one.
- Post both readout objects as printed (unedited, `complete: true`) with the exact command lines.
- The readout script is run from the installed plugin path, never from a checkout's source: `node "{INSTALLED}/bin/test-cost.js" readout …` with the cwd set to each repository's main checkout. dispatch has no `plugin/bin/test-cost.js` of its own. `{INSTALLED}` is resolved in Task 1 and the resolved path is written into the recorded command lines.
- First-window figures come from that repository's baseline object in the comment on #6625; second-window figures come from the new object. Nothing else is a source.
- The comparison is before and after, no control group; the first window already ran under routing. Say no more than that.
- Do not credit the budget line or the sweep with any change in the median.
- Dispatch declares no `localRuns`, so nothing is answered there; the rule is the only lever tested. State that beside dispatch's figures.
- No project skill under `.claude/skills/` governs a file this part touches, because it touches none.

## Review Focus

- A second window with many not-counted runs: report the not-counted share beside the verdict and read the window as incomplete evidence, never padded. A repository whose median did not fall gets its follow-up whatever that share. Test: Task 2 Step 3 and Task 3 Step 2 carry the not-counted figure and share per repository.
- Release-two versions that differ between the repositories: one `--rule-from` cannot serve both. Test: Task 1 stops and records the mismatch before any run.
- A readout printing `complete: false`, or a printed span that differs from that repository's first window: do not post as final. Test: Task 2 Step 3 gate.
- A baseline object missing or on a different schema from the second-window object. Test: Task 1 Step 3 and Task 2 Step 3 stop when the baseline comment lacks an object.
- A median that did not fall (any decrease counts as a fall): the repository gets a follow-up filed in that repository. Test: Task 3 Step 4.
- The any-repository check has no readout behind it. Test: Task 3 Step 1 reads the two committed declarations and states a result, never "not available".

## Spec Coverage Map

| Clause | Covered by |
|--------|-----------|
| AC1.1 | Task 2 Step 3 (objects with `complete: true`, flags, commands), Task 3 Step 3 (posted unedited) |
| AC2.1 | Task 2 Step 4 (figures from the two objects and the baseline objects only), Task 3 Step 2 |
| AC3.1 | Task 3 Step 1 |
| AC4.1 | Task 3 Step 4 |
| AC5.1 | Task 3 Step 5 |

## Task 1: Fix the inputs and confirm the baseline

**Files:**
- Read: comment on #6625 (baseline readout), comments on #6641 (the two release-two settings parts)

**Interfaces:**
- Produces: `FROM` (later go-live day, YYYY-MM-DD), `RULE_FROM` (release-two version), per repository `FIRST_DAYS` (days from the baseline object's `window.from` to `window.to`, inclusive) and `TO` (`FROM` plus `FIRST_DAYS` less one), `{INSTALLED}` (the installed plugin directory holding `bin/test-cost.js`), and the baseline objects.

- [ ] **Step 1: Verify prerequisites are met**

Run: `gh issue view 6633 --json state --jq .state` and the same for #6639, and for the dispatch release-two part (thn-inc/dispatch; the cross-repo issue ref is not on this record, so ask the maintainer for it if no comment on #6641 names it).
Expected: all closed and the dispatch part reported live. If not, stop: the trigger has not fired.
Probe at authoring: #6633, #6639, #6625 and #6641 all print `OPEN` and #6625 and #6641 carry 0 comments, so the trigger has not fired and nothing here has run; the plan has no live readout output to record.

- [ ] **Step 2: Read the release-two comments on #6641**

Run: `gh issue view 6641 --comments`
Expected: one version and one go-live day per repository. If the versions differ, stop and record the mismatch on #6641; do not pick one.

- [ ] **Step 3: Read the baseline comment on #6625**

Run: `gh issue view 6625 --comments`
Expected: both first-window objects with `complete: true`, each carrying `window.from` and `window.to`, plus the schema fields. If either repository's object is missing, stop and record that on #6625; do not rebuild a baseline. Note the schema fields so the second-window objects are compared on the same basis.

- [ ] **Step 4: Resolve `{INSTALLED}` and compute each repository's second-window dates**

`{INSTALLED}` is the directory of the installed claude-tweaks build at `RULE_FROM` or later: `ls -d "$HOME"/.claude/plugins/cache/claude-tweaks-marketplace/claude-tweaks/*/` and pick the highest version, then confirm `test -f "{INSTALLED}/bin/test-cost.js"`. If the file is absent, stop (installed build predates #6633).
Per repository: `FIRST_DAYS` from the baseline object, `TO` = `FROM` plus `FIRST_DAYS` less one. Wait until both `TO` days have passed.

## Task 2: Run both readouts

**Files:**
- Read only: main checkout of claude-tweaks and main checkout of dispatch (cwd for the run); the installed plugin's `bin/test-cost.js`

**Interfaces:**
- Consumes: `FROM`, `RULE_FROM`, `TO` per repository, `{INSTALLED}` from Task 1.
- Produces: two readout objects, plus per-repository medians, run counts and not-counted figures.

- [ ] **Step 1: Confirm the CLI's flags**

Run: `node "{INSTALLED}/bin/test-cost.js" --help` once.
Expected: usage naming `readout`, `--from`, `--to`, `--rule-from`. Use the exact flag spelling it prints in the next step. If `--to` is not printed, stop: the window length cannot be set.
Unverified at authoring: the script does not exist yet, so this command and Step 2's have no live probe.

- [ ] **Step 2: Run the readout in each main checkout**

Run, with the cwd set to claude-tweaks' main checkout, `node "{INSTALLED}/bin/test-cost.js" readout --from {FROM} --to {TO_claude-tweaks} --rule-from {RULE_FROM}`, then the same from dispatch's main checkout with `{TO_dispatch}`. Both use the one installed path.
Expected: an object with `complete: true` for each. Save each stdout verbatim to a scratchpad file, and record the resolved `{INSTALLED}` path in each exact command line.

- [ ] **Step 3: Gate each object**

Per repository: `complete` is `true`, and the printed `window.from` and `window.to` span the same number of days as that repository's baseline `window`. If either fails, stop and report the window as incomplete; do not post as final.
Covers AC1.1: both saved objects read `complete: true`, and the `--from` date, the `--rule-from` version and the exact command lines (with the resolved installed path) are recorded for the comment.

- [ ] **Step 4: Extract the figures**

Per repository: first-window figures from that repository's baseline object on #6625, second-window figures from the new object: median core-seconds per pipeline run in each window, the change, runs per window, each window's `from` and `to` dates, second-window runs not counted and their share of that window's runs. Take nothing from elsewhere.
Covers AC2.1: every figure in the comment traces to one of the saved second-window objects or to the baseline comment's object for that repository; check each figure against the scratchpad file or the baseline comment before composing.

## Task 3: Cross-checks, verdict, and posting

**Files:**
- Read: cross-check sources named by the design's "The sweep and the readout"; dispatch's and terminal-config's committed `.claude/settings.json` and verify declaration
- Create (outside the repo, scratchpad only): the comment body file

**Interfaces:**
- Consumes: Task 2's objects and figures.
- Produces: one comment on #6625; a follow-up record per repository whose median did not fall, filed in that repository.

- [ ] **Step 1: Write the cross-checks**

The three cross-checks, each as what it showed or "not available": test runs per pipeline run, and the turns the design cost agents (refusals, whole-suite answers, calls that ended waiting for a slot), both from the second-window object; the share of saturated five-minute windows is not in the readout's object, so take it from the baseline comment on #6625 if that comment carries it, otherwise state it as "not available".
The any-repository check reads, read-only, dispatch's and terminal-config's committed declaration (`.claude/settings.json` and the verify declaration) and confirms neither repository carries a hook or tool of its own for test runs (`git -C {repo} ls-files` for hook and tool files, and grep the settings for `hooks`). It states a result; "not available" is not allowed for it. If a repository cannot be read, stop rather than write that line.
Covers AC3.1: the comment body has a line for each of the three cross-checks and one for the any-repository check; the first three each state what they showed or "not available", the any-repository line states a result.

- [ ] **Step 2: Compose the verdict**

Per repository: each window's dates and run counts side by side, both medians, the change, the not-counted figure and its share. Any decrease of the median is a fall. Report the not-counted share beside the verdict, and where it is large say the evidence is incomplete; a median that did not fall still gets its follow-up whatever that share. Note beside dispatch that nothing is answered there. Do not compare with the baseline comment's ceilings.

- [ ] **Step 3: Post one comment on #6625**

Run: `gh issue comment 6625 --body-file {scratchpad body file}` with both objects unedited, the exact commands, the verdict, the cross-checks and the any-repository check.
Expected: one comment URL printed (AC1.1 is checked at Task 2 Step 3 against the saved objects; this step posts them unedited).

- [ ] **Step 4: File a follow-up for each repository whose median did not fall**

File each in the repository it concerns (dispatch's in thn-inc/dispatch, from dispatch's checkout; claude-tweaks' in thn-inc/claude-tweaks) via `/claude-tweaks:capture` as a spec-shaped record stating the figures and what the cross-checks point to; link each from the posted comment by editing it. No follow-up when every median fell.
Covers AC4.1: for each repository whose median did not fall, the follow-up record exists in that repository and the edited comment links it; when every median fell, the comment states that no follow-up was owed.

- [ ] **Step 5: Confirm no file changed**

Run: `git status --porcelain` in each main checkout (and in terminal-config's, which Step 1 read).
Expected: no output attributable to this part.
Covers AC5.1: no file in either repository is changed by this part.
