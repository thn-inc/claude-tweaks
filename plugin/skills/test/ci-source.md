CI-sourced full-suite verification — the `ci` block of `.claude-tweaks/verify-scope.json`, when `verify.js --scope` takes a check's verdict from the PR's CI job instead of running it here, and what it reports (#4347). Read when the declaration declares `ci`, or a report carries `ci`.

# CI-sourced full-suite verification

A declared suite's full run can come from the CI job that already runs it on every PR push. On a busy machine a local full run of this repo's suite took 55 minutes and more, while the same suite took 3.5 minutes in CI, and the merge gate (`_shared/pr-first-merge.md`'s merge-verification gate) requires that CI check green anyway.

## Declaration

```json
"ci": { "tests": { "workflow": "test.yml", "job": "test" } }
```

| Field | Meaning |
|-------|---------|
| key | A declared check: a test suite, or `types`/`lint` when declared. A tool-scoped `checks.tests` (`{base}`) cannot take one; `types`/`lint` beside it can. |
| `workflow` | The workflow file name under `.github/workflows/` (required). |
| `job` | The job's name as GitHub shows it (the job key when the job has no `name:`) (required). |
| `waitSeconds` | Positive integer, default 900: how long to wait for that job to finish on HEAD; a run that has not appeared by then gets one grace window of `min(waitSeconds, 300)` s more, so the worst case is about twice `waitSeconds`. |
| `pollSeconds` | Positive integer, default 20: the interval between reads while waiting. |

`/claude-tweaks:init` proposes this block from the PR workflow job that already runs the suite's command, and offers `localRuns`, `ciSkipped` and `draftPr` with it (`init/bootstrap/step-06-6-verify-scope.md`; Update Mode's Verify-Scope Drift for an existing declaration).

With no `ci` block nothing changes: no `gh` call, and `report.json`, the pass stamp, `--stamp-status` and stdout are what they were. A plugin build older than the key ignores it.

## When CI answers

Only a `--scope` run (not `--stamp-suite`, and not a `none` run) consults it, for every CI-declared check (a suite, or `types`/`lint`) the run selected. The CI job ran the whole suite, so it also stands in for an impact subset (`impact-selection.md`), and the stamp then covers the full suite. `report.json`'s `scope.impact` still records what selection chose. The runner then requires:

1. A clean tree at the start: CI never saw uncommitted edits. A tree dirty only in inert paths counts as clean: every dirty path (tracked, untracked, both sides of a rename) matches a declared `generated` glob, or its first matching rule has `suites: []`, `static: false` and no `impact`. A path no rule matches is never inert, and one non-inert path disqualifies the whole tree.
2. HEAD is the head commit of an open PR on GitHub (`repos/{owner}/{repo}/commits/{sha}/pulls`). So the caller pushes before running verify.js.
3. The declared job has completed in a `workflow` run for exactly that sha. The newest run is read first, but a job skipped in it does not hide a finished run of the same workflow at HEAD: the newest other run whose job concluded `success` or `failure` decides (§ A job CI skipped). While the declared job is still pending in any run at that sha, the runner polls in the foreground, up to `waitSeconds`.

The job's log is downloaded into the suite's own `{log-dir}/{suite}.log`. Every line's timestamp prefix is stripped, and the runner's checkout root (`/home/runner/work/{repo}/{repo}`) is rewritten to the local one, so the failing region, counts, flaky retry and `--baseline` adjudication read it exactly as they read a local run:

- **Green job:** the suite passes without running here. The pass stamp carries `source: "ci"` and `ci: {suite: {runId, runUrl}}`. `--stamp-status` reads it like a local stamp (`verifiedHead`, `match`) and adds `source`/`ci`. `deriveTestVerdict({ stampPath })` accepts it too.
- **Red job:** the suite fails with the CI log as its evidence. Under `--baseline`, adjudication re-runs only the failing files locally, at the fork point and in isolation at HEAD, and classifies them as it would a local failure. Without it, the failing region names the failing tests.

A check with no `ci` source runs locally as usual. One job may answer several checks (`static` answering both `types` and `lint`); the runner reads it once.

## Local runs on request

A project that wants CI's verdict or none, never a quiet local full run, adds one top-level key to the declaration. It is valid only together with a `ci` block; any other value, or the key with no `ci` block, fails validation with an error starting `localRuns:`.

```json
"localRuns": "on-request"
```

Under it, a `--scope` run takes each selected CI-declared check from CI. The first check CI cannot answer exits 3 before any check, retry or slot hold: no `report.json` is written (a stale one is removed) and no pass stamp. stderr names the check and the reason, then the two ways on: push and re-run, or pass `--local`. Each later selected CI-declared check is recorded `not-consulted`. Exit 3 is never a test failure; it means no verdict yet. A red job whose log cannot be downloaded fails the suite and names the run URL, so nothing falls back to a local run. The log download passes `--allow-escape-sequences` so the job log arrives intact, retried once without it for a `gh` that rejects the flag. A suite CI answered that then fails still gets its local flaky retry, after the no-verdict decision. <!-- local-run: defines -->

`--local` never consults CI and runs each selected check here, the impact subset or, when selection falls back, the full command; the run records `local-requested`. It means the same with or without the key. With neither `--scope` nor `--local`, a run naming a CI-declared check exits 2, because it would run that check here unasked. A `--stamp-suite` chunk never consults CI either (`stamp-composition.md`): under the key a chunk naming a CI-declared check (a suite, or a CI-sourced `types`/`lint`) is refused (exit 2) without `--local` and runs here with it. A check with no `ci` source needs no flag. <!-- local-run: defines -->

## A job CI skipped

A project whose CI skips a declared job when a change does not need the suite (a job-level `if:` that reads the changed paths) can take that skip as CI's verdict. It adds one top-level key to the declaration. It is valid only together with a `ci` block and takes one value; any other value, or the key with no `ci` block, fails validation with an error starting `ciSkipped:`. The key is top-level, so a plugin build older than it ignores it.

```json
"ciSkipped": "not-needed"
```

The key declares that when this project's CI skips the declared job in a successful run, CI decided the suite was not needed for that change. Do not set it when a job-level `if:` skips for any other reason, such as a label or an actor: the skip would then pass a suite nobody ran. A skipped job is a verdict only when all three hold:

1. The run was triggered by a pull request event (`pull_request` or `pull_request_target`) and completed with conclusion `success`.
2. The PR is not a draft.
3. The run was created at or after the PR's last ready-for-review event (any run counts when the PR was never a draft).

A skipped job in the newest run does not hide a finished run at HEAD: the runner takes the verdict from any run of the workflow at HEAD that ran the job, and a skip decides only when no such run exists. The suite then does not run here and counts as a CI-sourced pass. No job log is downloaded, and the suite's log file names the run. Under `localRuns: "on-request"` it is a verdict, not an exit 3. When any condition fails, the suite falls back with the reason in the table below. On a draft PR a skip is never a verdict, with or without the key.

A matrix job that a job-level `if:` skipped is listed by GitHub under its unexpanded name, for example `Test (${{ matrix.package }})`. The reader matches such a skipped job to the declared `job` through the template's literal parts, so `Test (packages/core)` finds it. A skipped job whose listed name is an expression alone, with no literal text, is never matched. A declared name that fits no listed job is still `ci-job-not-found`.

## Fallback reasons

Without `localRuns`, every other reason except `head-not-pushed` runs the suite locally, exactly as selected (its impact subset included), and says so on stderr when it is decided (`verify.js: CI could not answer check "{check}" ({reason}) — running it on this machine`); `report.json`'s `ci` entry for that suite names why in `fallback`. `head-not-pushed` exits 3 in both modes, and under `localRuns` every reason does (`## Local runs on request`):

| Reason | Cause |
|--------|-------|
| `dirty-tree` / `tree-state-unreadable` | The tree was dirty at the start in a path that is not inert (requirement 1), or its state could not be read. |
| `head-not-pushed` | GitHub does not know HEAD's commit. Exits 3 with or without `localRuns`, and never runs the suite here. |
| `no-open-pr-at-head` | No open PR has HEAD as its head. |
| `pr-conflicted` | The PR has conflicts (`mergeable_state: dirty`), so it gets no `pull_request` runs. |
| `no-ci-run-within-wait` | No run of `workflow` for HEAD appeared within `waitSeconds`, nor within one grace window after it (`min(waitSeconds, 300)` s). Typical causes: the workflow did not trigger, or Actions is down. |
| `ci-run-incomplete-within-wait` | The run did not finish within `waitSeconds`. |
| `ci-job-not-found` | The completed run has no job named `job`, and no skipped job whose template name the declared name fits. |
| `ci-job-skipped-on-draft` | The declared job was skipped and the PR is a draft. stderr and stdout name the PR and the remedy: `PR #{n} is a draft and CI skips drafts — mark it ready (gh pr ready {n}) for a CI verdict, or declare "draftPr": "mark-ready"`; `report.json`'s `ci` entry carries `prNumber` and `draft: true`. Never a verdict, even under `ciSkipped`. |
| `ci-ready-run-cancelled` | The PR is ready, but the pull-request run created after its last ready event was cancelled, so the job has no verdict. The line names the run: `re-run it: gh run rerun {id}`; `report.json`'s `ci` entry carries `cancelledRunId`. Under `draftPr` the runner re-runs it itself (its own section below). |
| `ci-mark-ready-failed: …` | Under `draftPr`, `gh pr ready` failed, or the ready event could not be read back afterwards (`ready event unreadable: …`). `…` is the first line of `gh`'s stderr. Not retried: it is a state change. |
| `ci-rerun-failed: …` | Under `draftPr`, `gh run rerun` of a cancelled ready run failed. `…` is the first line of `gh`'s stderr. Not retried. |
| `ci-job-skipped-before-ready` | Under `ciSkipped`, the run was created before the PR was last marked ready, or the ready event could not be read. |
| `ci-job-skipped` | The declared job was skipped and the skip is not a verdict: `ciSkipped` is absent, the run was not triggered by a pull request event, the run did not conclude `success`, or the PR's draft state could not be read. |
| `ci-run-cancelled` | The job was cancelled, for example by a newer push. |
| `ci-job-{conclusion}` | The job ended `timed_out`, or anything else that is neither success nor failure. A skipped job has its own rows above. |
| `ci-log-unavailable` | A red job's log could not be downloaded, so nothing names its failures (without `localRuns`). |
| `gh-unavailable` / `gh-error: …` | `gh` is not installed, or a read failed. A timed-out read is retried up to 5 attempts (1, 2, 5, 15 s backoff); a rate-limited read waits until the limit's reset when `gh api rate_limit` reports one within 10 minutes and the wait budget, else (and always for a secondary rate limit) backs off 30 s then 60 s; the reason then reads `gh-error after {k} attempts: …`. |
| `local-requested` | `--local` was passed, so CI was not consulted. |
| `not-consulted` | An earlier suite already left the run with no verdict (under `localRuns`, or on `head-not-pushed`), so CI was not asked about this one. |
<!-- local-run: defines -->

When the exemption applies, stdout prints `CI: tree dirty only in inert paths ({paths}) — taking CI verdicts on HEAD` once, before the first CI fetch (never under `--local`). Each `ci` entry in `report.json` and the verify event carries `dirtyExempt`: the inert paths on entries CI was consulted for under the exemption, else `null`. The pass stamp's dirty rule is unchanged: only declared `generated` paths are exempted there (`stamp-composition.md`), so a tree dirty in a bookkeeping-only path still stamps `dirty: true`. <!-- local-run: defines -->

stdout prints one line per CI-declared check before the table: `CI: {suite} — taken from {workflow} / {job} run {id} on HEAD ({conclusion}, {url})`, or `CI: {suite} — ran locally ({reason})`, or, for a skip taken as a verdict under `ciSkipped`, `CI: {suite} — not needed per {workflow} / {job} run {id} on HEAD (skipped, {url})`. A run with no URL prints `(skipped)` alone. The report table's Summary for that suite reads `not needed: CI skipped the job`, and `report.json`'s `ci` entry carries `notNeeded: true`. Under `localRuns`, a red job with no downloadable log prints `CI: {suite} — taken from {workflow} / {job} run {id} on HEAD ({conclusion}, {url}; its log could not be downloaded — pass --local to reproduce the failure here)`. <!-- local-run: defines -->

## Why a run is local

A skill paragraph that sends a local run (`--local`, or `/claude-tweaks:test full`) instead of taking CI's verdict states why in words and ends with `<!-- local-run: {reason} -->`, one reason from this table (`tests/local-run-reasons-conformance.test.js` holds every such paragraph to it): <!-- local-run: defines -->

| Reason | When |
|---|---|
| `unpushed` | The tree holds commits or edits CI never saw (pre-push runs). |
| `by-name` | A person asked for the whole suite here (`/claude-tweaks:test full`, the release run). |
| `ci-no-answer` | CI could not answer after a push and one re-run (a reason in the table above). |
| `no-ci-source` | The check has no `ci` source. |
| `targeted` | A deliberately partial check set that never stamps. |
| `platform` | A platform-specific risk CI's ubuntu/Node 20 job does not cover. |
| `defines` | The paragraph defines the flag itself; it sends no run. |
<!-- local-run: defines -->

## CI that skips draft PRs

The runner reads draft-PR CI, so a project picks one shape (`_shared/ci-skips-drafts.md`; the opt-in third, `draftPr`, is in the section below that marks a PR ready): CI that runs on draft PRs plus a `ci` declaration, where full-suite verdicts come from that CI and every phase push costs Actions minutes, or CI that skips drafts and no `ci` declaration, where verification runs locally and CI runs once at ready, which the merge gate waits for. Declaring both is a misconfiguration unless the declaration opts in with `"draftPr": "mark-ready"`: with a job-level draft skip every verify falls back on `ci-job-skipped-on-draft` after one poll, and with a workflow-level gate every verify stalls for `waitSeconds` plus its grace window before `no-ci-run-within-wait`.

## Marking a draft PR ready

A project whose CI skips drafts and that still wants CI's verdict during the pipeline can let the runner mark the PR ready. It adds one top-level key, never inside the `ci` block. It takes one value; any other value, or the key with no `ci` block, fails validation with an error starting `draftPr:`. The key is top-level, so a plugin build older than it ignores it.

```json
"draftPr": "mark-ready"
```

With the key, the first verify that finds its PR a draft runs `gh pr ready {n}` once per invocation, reads the PR's ready event back (re-read a few times within the wait budget, since GitHub's timeline can lag the mark), and prints `CI: PR #{n} was a draft — marked it ready for a CI verdict (undo: gh pr ready {n} --undo)`. Marking a PR ready is an outward-facing change (reviewers and required checks see it), which is why it is opt-in. From then on only a pull-request run created at or after the last ready event decides (never inferred from run id or creation order), and the PR is read as not a draft. When that run was cancelled, the runner runs `gh run rerun {id}` once and polls the same run id (a rerun keeps the id and replaces its jobs), taking the verdict only once its attempt number has risen. Without the key no `gh pr ready` or `gh run rerun` call is ever made.

## What the CI pass does not cover

The CI job runs on ubuntu with Node 20. A CI-sourced pass therefore does not cover this machine's platform: macOS, and Node 22. Windows is not covered either; `windows-regression.yml` still checks it after merge. A change whose risk is platform-specific still runs locally: the caller passes `--local`, and CI is not consulted (under `localRuns`, a run without `--scope` that names a CI-declared check needs `--local` too). <!-- local-run: platform -->
