# CI that skips draft PRs

Under `pr-first`, every phase exit pushes to the run's draft PR (`_shared/git-discipline.md`'s Phase exit section). A project whose `pull_request` CI runs on drafts pays Actions minutes for each of those pushes. This file is the supported way to skip drafts and still have the merge gate (`_shared/pr-first-merge.md` Step 2.5) verify the head it merges.

## Workflow shape

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

jobs:
  test:
    if: github.event.pull_request.draft == false
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
```

The job-level condition skips every draft-time run; `ready_for_review` starts the run the gate waits for. How the gate reads this shape:

- **The ready event.** After `gh pr ready`, the gate reads the PR timeline's last `ReadyForReviewEvent`.
- **The ready run.** Each PR-triggered workflow that declares `ready_for_review` must then have a `pull_request`/`pull_request_target` run on the head created at or after that event. Until that run exists the verdict is pending. A post-ready run that concluded `skipped`, `cancelled`, `action_required` or `stale` does not count.
- **Matching by path.** Runs are matched to workflows by file path, so a missing or duplicated `name:` does not matter.
- **Where the condition lives.** Keep it on the job in the PR-triggered workflow itself (`if: ${{ !github.event.pull_request.draft }}` reads the same), not inside a reusable workflow (`uses:`) the gate never opens.
- **Unparsed files.** A workflow file the gate cannot parse counts as requiring a ready run, never as no requirement. With no ready run it parks with `checks-pending-timeout`, naming it `{file} unparsed`; the fix is a plain `on:` block: no `*alias`, `<<:` merge key or `${{ }}` expression, each flow list or mapping closed on its own line.

Rules for the shape:

- **Declare `ready_for_review` only alongside a draft skip.** A workflow that declares it without skipping drafts pays one extra wait per merge, for a second run on the same sha.
- **Keep `synchronize`.** `ready_for_review` belongs in `types` alongside `synchronize`, which the default types include. A workflow whose `types` lack `synchronize` never runs on a push made after undraft, so the gate keeps that workflow awaiting and parks with `checks-pending-timeout` until the types include it.
- **A draft skip needs `ready_for_review`.** A draft skip whose `types` lack `ready_for_review`, default types included, never runs after undraft, so the gate parks it as `draft-skip-without-ready-trigger`. It parks only while that workflow has no post-ready run: a later push that really runs CI (a `synchronize` run on the undrafted PR) clears it. The fix is adding `ready_for_review` to `types`.

The gate's 15-minute bounded watch is unchanged: a ready run that outlasts it parks with `checks-pending-timeout`.

## Pending-status pattern

Optionally, a small job that runs on drafts sets a commit status to `pending`, and the ready-time run flips it to `success` as its first step, so the rollup reads pending in the gap before the ready run registers. This gate does not need it, since it waits on the ready event itself. It is defence in depth for readers other than this gate, such as `_shared/github-pr-scan.md`'s `NON_BLOCKING` set, which reads draft-time `SKIPPED` results as green, and for adopters on older plugin versions.

## Path filters

A workflow-level `paths:` filter leaves a docs-only PR with no checks reported when no other workflow reports on that head. The bounded watch reads that as pending and parks after 15 minutes. When another workflow does report (for example the generated tracking workflow's `label-fix-branch`), the rollup is non-empty and the filtered-out CI simply never appears, unless that workflow declares `ready_for_review`: it then never creates the ready run the gate waits for, and the gate parks the PR with `checks-pending-timeout`. Use job-level conditions behind a small always-run job instead, so the CI workflow always reports.

## Coexistence with the `ci` verification source

A project picks one of three shapes (`test/ci-source.md`):

- **CI on drafts plus a `ci` declaration:** full-suite verdicts come from draft-PR CI, there are no local full-suite runs, and every phase push costs Actions minutes.
- **CI skips drafts and no `ci` declaration:** verification runs locally during the pipeline, and CI runs once at ready, which the gate waits for.
- **CI skips drafts plus a `ci` declaration with `"draftPr": "mark-ready"`:** the first verify on a draft PR marks it ready (`gh pr ready`, undo `gh pr ready {n} --undo`), re-runs a cancelled ready run once, and takes CI's verdict from the post-ready run (`test/ci-source.md`'s Marking a draft PR ready). The key is the project's opt-in to that outward-facing change; every phase push after it costs Actions minutes.

Declaring both is a misconfiguration only without that key. With a job-level skip every verify on a draft PR falls back on `ci-job-skipped-on-draft` after one poll and runs the suite on this machine, and `ciSkipped` (`test/ci-source.md`) never reads a draft-time skip as a verdict. With a workflow-level gate it costs a `waitSeconds` stall per verify. Init's CI-workflow review (`init/bootstrap/step-22-ci-workflow-review.md`, #5162) reports it as `draft-skip-with-ci-source` (not reported once the declaration carries `draftPr`), and a declared job the workflow does not contain as `ci-source-job-not-in-workflow`. Under `localRuns: "on-request"` (`test/ci-source.md`) neither shape degrades quietly: each of those verifies exits 3, and a pipeline site then re-runs once with `--local`, logging one `AUTO` line (`test/verification.md`'s Push first paragraph). <!-- local-run: ci-no-answer -->

Two further shapes a `ci` declaration can meet, both reported by the same review (#6452):

- **The declared job runs only when another job's output allows it** (a change-detection job): a skip leaves no verdict and the suite runs on this machine, unless the project declares `"ciSkipped": "not-needed"` (`test/ci-source.md`'s A job CI skipped). That key must not be set when the job's `if:`, or the `if:` of a job it waits on, can skip for another reason. It reads a skip as a verdict only in a successful pull-request run on a PR that is not a draft, created at or after the PR was last marked ready (that section's three conditions), so never a draft-time skip. Reported as `ci-source-job-skipped-on-job-output`.
- **That gating job reads the PR's draft flag:** on a draft PR a skip is never a verdict, with or without `ciSkipped`, so under `pr-first`, where a run's PR stays a draft until merge, every verify during the pipeline runs the suite on this machine. Reported as `draft-skip-behind-job-output`; the remedy is to let the suite run on drafts.

## Concurrency

Every phase exit pushes, so a PR's earlier CI runs are superseded within minutes (the measured share is in Why projects skip drafts below). A workflow-level `concurrency` block whose `cancel-in-progress` is `true` cancels the superseded run when the next push starts one:

```yaml
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true
```

The merge gate reads only runs on the head it merges (`_shared/pr-first-merge.md` Step 2.5), so a run cancelled on a superseded head costs it nothing. A scalar group (`concurrency: ci-${{ github.ref }}`), a block without `cancel-in-progress` or `cancel-in-progress: false` never cancels a running superseded run, and a group allows one running run at a time, so the newest head's run waits behind it, and under `queue: max` behind every superseded run still queued. That delays the merge gate, which waits on the head's run, and the wait counts against the gate's 15-minute bounded watch; meanwhile the superseded run holds a runner and bills Actions minutes. With the default `queue: single`, a superseded run still queued is cancelled; with `queue: max`, none is. With no `concurrency` at all, nothing is cancelled. Job-level `concurrency` cancels only the jobs that declare it, and init's CI-workflow review reads only the workflow-level block, so job-level `concurrency` alone is still reported.

In a workflow that also runs on `push` to the default branch, an unconditional `cancel-in-progress: true` also cancels a running default-branch run when the next merge lands. The usual guard is `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`. A `cancel-in-progress` expression is read as unparsed by init's CI-workflow review, which cannot evaluate it, on a PR workflow that pushes re-run (`types` undeclared or including `synchronize`), the only one this check applies to: the workflow is reported as `unparsed` (`cancel-in-progress expression not evaluated`), not as a finding, and that reason leaves only this check unknown: the review's other per-workflow checks still run on that workflow. A workflow-level `concurrency` block or `cancel-in-progress` value the review cannot read is reported the same way, under its own reason (`concurrency not read`, `cancel-in-progress value not read`, or a tab or an anchor or alias in the `concurrency:` block). On any other workflow these reasons are dropped, since this check does not read the value there.

## Why projects skip drafts

The Actions-minute cost of per-phase pushes. One private project measured 176 of 312 pull-request CI runs in 30 days on commits a later push superseded; those runs billed 3,120 minutes, 35% of its Actions usage.
