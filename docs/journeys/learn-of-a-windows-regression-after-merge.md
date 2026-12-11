---
files:
  - .github/workflows/windows-regression.yml
  - tools/windows-regression/file-issue.js
  - plugin/bin/lib/verify/extract.js
  - tools/run-tests.js
  - plugin/bin/verify.js
  - plugin/bin/lib/verify/baseline.js
  - .claude-tweaks/verify-scope.json
---

# Learn of a Windows Regression After Merge

**Persona:** claude-tweaks maintainer who develops on macOS, merges PRs gated only by the ubuntu `test` check, and has users installing the plugin on Windows.
**Goal:** Find out — without running anything on Windows and without slowing any PR — when a merge breaks a test only on a Windows checkout (a hard-coded `/` path, CRLF line endings, a `.cmd` launcher), and which PR did it.
**Entry point:** Merging a PR to `main` (or any direct push to `main`); nothing to invoke.
**Success state:** Either the `windows-regression` run on that commit goes green, or exactly one `type:bug` issue titled `Windows regression: {N} test file(s) newly failing after {sha}` names the newly failing files, the merged PR, and the run (or a comment on the open issue already covering it). When the report itself is missing or unreadable, the issue is instead titled `Windows regression: no verify report for {sha} (not adjudicated)`: that commit was never evaluated, and the next push compares against it. A red run with nothing filed means `gh` failed — the `file` job's log says so. Once a later full run on `main` no longer fails any of a record's listed files, that record closes itself (or, while a build holds it as `bot:in-progress`, gets one "files now pass" comment), so a fixed record never reaches the build queue again.

## Steps

### 1. Merge as usual — GitHub UI or `gh pr merge`
- **Action:** Merge the PR. The PR's own checks are unchanged — `windows-regression` never runs on `pull_request`, so the merge gate does not wait on a Windows job.
- **Should feel:** Invisible — no new check to wait for, no extra click.
- **Red flags:** A `windows-regression` check appearing on the PR, or the merge waiting on it.

### 2. The Windows run starts on the merge commit — Actions tab, `gh run list --workflow windows-regression.yml`
- **Action:** Nothing. The push to `main` starts one run per commit (concurrency keyed on the sha, never cancelled), comparing against the push's previous `main` tip.
- **Should feel:** Like background monitoring — a run you can look at, not one you have to.
- **Should understand:** The run's "Resolve the comparison base" step prints which commit it compares against and why (push event before, merge-base with origin/main for a manual dispatch, or the `HEAD^1` fallback). The suite runs as twelve parallel `windows` shards (`npm test -- --full --shard k/12`), and a `file` job reads all twelve reports as one verdict; at six shards the slowest shard took 16.2 min and the run 17 min (run 48650841223), at eight 12.4 min and 13 min (run 48657593190); twelve shards plus four-at-a-time reruns target under 12 minutes, to be measured on `main` after merge. Each shard job is capped at 90 minutes, its suite run at 20 (`--cmd-timeout`) and each per-file baseline, isolated or retry run at 10 (`--baseline-timeout`), so a hung test file ends as a named timeout, not a run that never finishes.
- **Red flags:** A skipped commit (no run for a merged sha); `npm test` dying before any test runs (run-tests.js's `--shard k/n: … use more shards` failure — a shard's file list overflowing the Windows command line); a `windows` shard cancelled at its 90-minute limit or dying before it uploads, which leaves no report for that shard. The filer names it in the issue under "Shards without a verdict" and the run is red, so a missing shard never reads as a pass.

### 3a. Green — nothing new broke on Windows
- **Action:** None. A raw pass, or failures that also fail on the base commit or pass in isolation (baseline-adjudicated), end green and file nothing.
- **Should feel:** Quiet. Pre-existing Windows failures do not page you on every merge.
- **Should understand:** Green or red is `verify.js`'s own verdict, recorded as `effectivePass` in `report.json`; the filer never re-derives it, and a report without that field counts only a raw pass.
- **Red flags:** An issue filed for a failure that also fails on the base commit.

### 3b. Red — one issue names what broke
- **Action:** Open the `type:bug` issue the `file` job created, or the comment it added to the open issue already naming this commit (a "(not adjudicated)" run that names files has its own issue per commit; only one naming no files comments on any open "(not adjudicated)" issue).
- **Should feel:** Actionable at a glance — which test files, which PR, where the log is — without opening the run.
- **Should understand:** Every attributable file is listed first, marked `(timed out — no evidence)` when its per-file run hit the timeout, and `— possible rename of an already-failing test` when base and HEAD fail the same number of tests in it and none of the newly failing tests exists at base (#3723). Then come the excerpts, each at most 12 lines.
  - **Per attributed test.** When the baseline comparison named the new tests (`baselineAdjudicated.attributedTests`, matched by suite path), the file gets one excerpt per test it attributed as new. There are at most 5 per file, plus a line counting the rest, and each opens at that test's own `not ok` line, never at a failure the base commit already had.
  - **Fallback.** Without that per-test attribution the file gets the old single excerpt, opening at the first line naming the file (or, for a file that crashed before its tests ran, at the stderr printed above its `not ok`). A label then says why: "Per-test attribution unavailable", or "No log block found for the {n} attributed test(s)".

  The body is capped at 60,000 characters, so a long one loses excerpts, never file names. The PR is the one merged with that commit, or "unknown". A "(not adjudicated)" title means the baseline comparison could not run, refused, or named no file, so the run failed closed with the raw failing output. The filer files at most one issue or comment per commit for an adjudicated failure; a not-adjudicated run that names attributable files files (or comments on) its own commit's issue, and only one naming no files falls back to an open "(not adjudicated)" issue, so one such issue can collect several commits' no-file runs. A shard whose report is missing or not adjudicated is named under "Shards without a verdict", and the run is red.
- **Red flags:** Two issues for one sha; an excerpt that omits the failing test's name; an excerpt that opens on another file's failing test instead of this file's own failure or stderr; an excerpt quoting a test that also failed at base while the issue claims per-test attribution; a rename presented as a plain regression when the failing count is unchanged; an issue filed from a non-`main` ref; a red run with no issue and no comment.

### 4. Route it like any defect — `/claude-tweaks:specify #{issue}`
- **Action:** The issue carries `type:bug`, not `ready`, so it is shaped through `/claude-tweaks:specify` and built with `/claude-tweaks:flow`.
- **Should feel:** Like any other bug in the queue — no special Windows process.
- **Red flags:** The issue arriving labelled `ready` (it would skip shaping).

### 5. A fixed record closes itself — the `file` job log on a later `main` run
- **Action:** Nothing. On every later `main` run with a readable report, after any filing, the `file` job lists the open `Windows regression: …` records and closes (`completed`) each one whose `### Newly failing test files` are all absent from that run's failing set, with a comment naming the run, the head sha and the files. A record a build has claimed (`bot:in-progress`) is not closed: it gets one comment carrying `<!-- windows-regression-files-pass -->`, and its claimant settles it.
- **Should feel:** Self-cleaning — a record fixed weeks ago is closed by the next green-for-those-files run, not by hand, and the dispatch queue never builds an already-fixed failure.
- **Should understand:** It closes only on a full-suite run (`--full`) with no timed-out file and a known failing set, never for a record whose listed file only passed on a flaky retry, never for a record with no parseable file list, never for a record titled "(not adjudicated)", and only when the commit the record was filed against (its title sha, or the latest re-comment by `github-actions`) is an ancestor of or identical to the run's head — so an older commit's slow run never closes a newer commit's regression. Each record left open for one of these reasons, and a run that skips closing altogether, prints one stderr line saying why. A `gh` failure while listing, comparing, closing or commenting is one stderr line and never changes the run's exit code.
- **Red flags:** A record closed while one of its files still fails at head; a record closed by a run whose commit is older than the one it was filed against; a second "files now pass" comment on the same claimed record; a red or green verdict that changed because a close failed; a record that stays open after a clean full run with no stderr line saying why.

## Origin

Record #3316 — post-merge Windows regression guard (PR #3390). Record #3404 — excerpts now read TAP structure from verify's shared `tapLines` classifier (`plugin/bin/lib/verify/extract.js`) instead of the filer's own boundary rules. Record #3568 — the base step names its third source, the merge-base with `origin/main` for a `workflow_dispatch` run (the branch-side flow is `prove-a-windows-fix-on-a-branch-before-merge.md`). Record #3723: excerpts follow the tests the baseline comparison attributed as new (`baselineAdjudicated.attributedTests`, by suite path), with a labelled first-match fallback, a 5-per-file cap, and a possible-rename note. Record #6222: on `main` the filer closes its own records whose files pass again (step 5), ancestor-gated, with one marker comment for a `bot:in-progress` record. Record #5685: the job runs as a `base` job, a matrix of `windows` shards and one `file` verdict across every shard's report (a missing or not-adjudicated shard is named in the issue); `verify.js --baseline-timeout` bounds each per-file rerun at 10 minutes, and the repo's verify-scope declaration reruns failing files four at a time (#5189).
