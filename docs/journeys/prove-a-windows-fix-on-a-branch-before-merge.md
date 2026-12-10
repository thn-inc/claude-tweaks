---
files:
  - .github/workflows/windows-regression.yml
  - plugin/bin/verify.js
  - tools/windows-regression/file-issue.js
  - tests/helpers/root.js
  - tests/helpers/path-stub.js
  - .claude-tweaks/verify-scope.json
---

# Prove a Windows Fix on a Branch Before Merge

**Persona:** A claude-tweaks maintainer, or a `/claude-tweaks:flow` build agent, who is fixing a test that only fails on a Windows checkout. They work on macOS. The record's acceptance criteria require a real `windows-latest` run on the feature branch before merge, and a `path.win32` or CRLF simulation does not count.
**Goal:** Run the Windows guard against the feature branch and get a verdict that says whether the branch's tests pass on Windows. The verdict must not be skewed by the branch's own earlier commits.
**Entry point:** `gh workflow run windows-regression.yml --ref {branch}`.
**Success state:** The run's "Resolve the comparison base" step names the merge-base with `origin/main` as its base, so a test the branch fixed still fails at base and passes at HEAD. A green verdict then means the branch fixed it. A non-`main` ref never files, comments on or closes an issue. On a failing run the filer prints `fail on {ref} — not filing (main only)` and exits 1.

## Steps

### 1. Dispatch the workflow on the branch — `gh workflow run windows-regression.yml --ref {branch}`
- **Action:** Push the branch, then dispatch the workflow against it. Find the run with `gh run list --workflow windows-regression.yml --branch {branch}`.
- **Should feel:** Like an ordinary CI trigger: one command, and a run you can watch.
- **Should understand:** The run takes about as long as a post-merge run (twelve parallel shards; at six shards the slowest shard took 16.2 min and the run 17 min (run 48650841223), at eight 12.4 min and 13 min (run 48657593190); twelve shards plus four-at-a-time reruns target under 12 minutes, to be measured on `main` after merge), and it never opens or comments on an issue for a non-`main` ref.
- **Red flags:** The dispatch is rejected because the branch was never pushed, or the run starts against `main` instead of `{branch}`.

### 2. Read which commit the run compared against — the `windows` job's "Resolve the comparison base" step
- **Action:** Open the step log and read the `Comparison base: {sha} ({source})` line.
- **Should feel:** Unambiguous. The source in parentheses says which base was chosen and why.
- **Should understand:** A dispatch on a feature branch reads `merge-base with origin/main`, so the base is the tip of `main` that the branch forked from, before any of the branch's own commits. The only time a dispatch reads `HEAD^1 fallback` is when it runs on `main` itself (the merge-base would be HEAD) or when `origin/main` cannot be resolved.
- **Red flags:** A feature-branch dispatch that reads `HEAD^1 fallback`. That base is the branch's previous commit, so if the fix sits in an earlier commit of the same branch, the verdict compares the fix against itself and proves nothing (#3568).

### 3. Read the verdict and the per-file evidence — the `verify-report-{k}` artifacts, one per shard
- **Action:** Download them with `gh run download {id} -p 'verify-report-*'`, which gives one directory per shard. Find the shard that ran the fixed test file, then check it in that shard's `verify-report.json` and in its log under `verify-logs/`.
- **Should feel:** Like evidence you can quote into the PR, not a green badge you have to take on trust.
- **Should understand:** A test that fails at base and passes at HEAD is the fix working. A failure that also fails at base is pre-existing and is adjudicated, not attributed to the branch. The workflow passes `--no-baseline-fixed` (#3313), so the report never lists the fix under `baselineAdjudicated.fixed`: on an adjudicated run `fixed` is `null` with `fixedReason: "base full run disabled (--no-baseline-fixed)"`, and the step log prints `Baseline: {n} new, fixed not computed — base full run disabled (--no-baseline-fixed)` with no `FIXED:` line. The fixed file's own passing log is the evidence. `verify-logs/tests.log` is that shard's slice of the suite at the branch head. A file that failed there also gets two per-file logs, where `{file}` is its repo path with each `/` or `\` replaced by `+`: `tests-baseline-{file}.log` is the file run alone at the merge-base, and `tests-isolated-{file}.log` is the file run alone at the branch head (`tests-isolated-retry-{file}.log` when it was retried). The two share the same `{file}` suffix, so match on the `tests-isolated-` prefix: a match on the file name alone can land on the merge-base log. A file the branch fixed outright passes in `tests.log` and has no per-file log. A chmod-denial test's `ok` line ends `# SKIP win32: chmod does not deny access` in its log: `chmodDenialSkip` from `tests/helpers/root.js` skips it on purpose, because chmod never denies access on win32 (#4290), so it is neither a failure nor a fix. A PATH-stub test's line likewise ends `# SKIP win32: execFile resolves only .exe/.com on PATH, so a script stub is never spawned`: `STUB_SKIP` from `tests/helpers/path-stub.js` skips a test whose fake `git`/`gh` is a script (`#!/bin/sh` or `#!/usr/bin/env node`), because libuv never spawns one on win32 (#4285). Since #4433 a stub test skips only when its assertion needs the stub to answer; a stub test that keeps running on win32 carries a `// Runs on win32:` comment saying why its assertions hold whatever `git`/`gh` answers, so its `ok` line there is a real pass, not a vacuous one.
- **Red flags:** The fixed file shows up as baseline-adjudicated "pass" while its log still shows failures. That means the base already contained the fix, and step 2's source line will say why.

## Origin
- Created during the build of record #3568, which changed `workflow_dispatch` runs to baseline against the merge-base with the integration branch instead of `HEAD^1`.
- Step 3 extended by #3313: the workflow skips verify's `fixed` list with `--no-baseline-fixed`, so the report never names the fix.
- Step 3 extended by #4290: chmod-denial tests skip on win32 with one shared reason, so a skip line is expected, not a regression.
- Step 3 extended by #4285: PATH-stub tests skip on win32 with one shared reason, for the same reason.
- Step 3 extended by #4433: each stub test is judged by whether its assertion needs the stub; one that keeps running on win32 says why in a `// Runs on win32:` comment.
- Steps 1 and 3 extended by #5685: the run is sharded, so it downloads one `verify-report-<k>` directory per shard, and its verdict is the `file` job's single verdict across them.
- Related records: #3316 (the guard itself), #3517, #3518, #3523 (Windows fixes whose acceptance criteria require this dispatch).
