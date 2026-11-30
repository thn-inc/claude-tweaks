# Staged: Delete 52 completed plans — docs/superpowers/plans/

Finding: [plan] 52 plans whose related records are all CLOSED and which no repo file cites (plan-citation-check.md); policy superpowers-plans-retention: prune-after-wrapup routes each to Delete (auto-apply tier).

Why staged, not applied: open record #5638 ("Measure plan files reaching main in the 14 days after prune-after-wrapup"), due 2026-11-30, counts tracked plans whose record closed more than 7 days ago (its Acceptance Criteria). These 52 files are that measurement's evidence that wrap-up is not pruning; deleting them first would make #5638 pass falsely. Approve after #5638 is measured.

Proposed: git rm the 52 plans below in one commit (scratch worktree, housekeeping PR under pr-first).

Re-verify at apply: each plan still uncited (git grep -lF basename, excluding docs/superpowers/plans/ and .claude-tweaks/), every related record still CLOSED.

Rows:
- docs/superpowers/plans/2026-10-26-close-dead-runs-report-only.md
- docs/superpowers/plans/2026-11-02-prior-attempt-tombstone-evidence.md
- docs/superpowers/plans/2026-11-16-acceptance-target-resolution.md
- docs/superpowers/plans/2026-11-16-changelog-max-releases.md
- docs/superpowers/plans/2026-11-16-foreground-wait-rule-once.md
- docs/superpowers/plans/2026-11-16-tiebreak-chunked-dispatch.md
- docs/superpowers/plans/2026-11-16-tiebreak-tier-by-severity.md
- docs/superpowers/plans/2026-11-16-wait-for-d3-6.md
- docs/superpowers/plans/2026-11-17-fixture-one-process-init.md
- docs/superpowers/plans/2026-11-21-review-replay-effort-arm.md
- docs/superpowers/plans/2026-11-22-implementer-tier-escalation.md
- docs/superpowers/plans/2026-11-22-review-lens-selection.md
- docs/superpowers/plans/2026-11-23-learned-skills-resumed-land-merged-pr.md
- docs/superpowers/plans/2026-11-23-station-transition-capture.md
- docs/superpowers/plans/2026-11-24-driver-exit-outcomes.md
- docs/superpowers/plans/2026-11-24-floor-map-emission-4-replanning.md
- docs/superpowers/plans/2026-11-24-hold-state-and-blocker-snapshots.md
- docs/superpowers/plans/2026-11-24-label-protocol-outcomes.md
- docs/superpowers/plans/2026-11-24-learned-skills-rebuild.md
- docs/superpowers/plans/2026-11-24-review-lens-worker-dispatch.md
- docs/superpowers/plans/2026-11-25-build-sdd-shell-constraint-4243.md
- docs/superpowers/plans/2026-11-25-ci-source-gh-timeout-retry-5437.md
- docs/superpowers/plans/2026-11-25-flow-double-review-measurement.md
- docs/superpowers/plans/2026-11-25-key-files-remaining-producers-6282.md
- docs/superpowers/plans/2026-11-25-micro-plan-gate-limit-5463.md
- docs/superpowers/plans/2026-11-25-proposal-bundling.md
- docs/superpowers/plans/2026-11-25-qa-stamp-bookkeeping-delta.md
- docs/superpowers/plans/2026-11-25-review-debate-substance-filter.md
- docs/superpowers/plans/2026-11-25-scoped-stamp-anchor.md
- docs/superpowers/plans/2026-11-25-sdd-ruling-route.md
- docs/superpowers/plans/2026-11-25-slice-child-bundles.md
- docs/superpowers/plans/2026-11-25-test-impact-fetch-keep-fresher-map-4128.md
- docs/superpowers/plans/2026-11-25-verify-ci-inert-dirty-paths.md
- docs/superpowers/plans/2026-11-25-verify-head-not-pushed-fail-fast.md
- docs/superpowers/plans/2026-11-25-windows-regression-auto-close.md
- docs/superpowers/plans/2026-11-25-worktree-cd-prefix-prose.md
- docs/superpowers/plans/2026-11-26-agent-noun-guard-refusal-4521.md
- docs/superpowers/plans/2026-11-26-anchor-harness-isolation-refusal.md
- docs/superpowers/plans/2026-11-26-budget-worker-stop.md
- docs/superpowers/plans/2026-11-26-guard-refusals-derive-refusal-prefix.md
- docs/superpowers/plans/2026-11-26-no-work-launch-streak.md
- docs/superpowers/plans/2026-11-26-plan-review-answers.md
- docs/superpowers/plans/2026-11-26-pr-event-settle-window.md
- docs/superpowers/plans/2026-11-26-prune-residue-keep-on-failure-4209.md
- docs/superpowers/plans/2026-11-26-run-cost-manifest.md
- docs/superpowers/plans/2026-11-26-run-manifest-roles.md
- docs/superpowers/plans/2026-11-26-shaped-body-per-record.md
- docs/superpowers/plans/2026-11-26-trust-gated-breadcrumbs-4284.md
- docs/superpowers/plans/2026-11-26-windows-stub-skip.md
- docs/superpowers/plans/2026-11-27-design-skill.md
- docs/superpowers/plans/2026-11-27-model-resolver-design-exception.md
- docs/superpowers/plans/2026-11-27-planning-decisions-asked-classes-6350.md

Commands:
git rm docs/superpowers/plans/2026-10-26-close-dead-runs-report-only.md docs/superpowers/plans/2026-11-02-prior-attempt-tombstone-evidence.md docs/superpowers/plans/2026-11-16-acceptance-target-resolution.md docs/superpowers/plans/2026-11-16-changelog-max-releases.md docs/superpowers/plans/2026-11-16-foreground-wait-rule-once.md docs/superpowers/plans/2026-11-16-tiebreak-chunked-dispatch.md docs/superpowers/plans/2026-11-16-tiebreak-tier-by-severity.md docs/superpowers/plans/2026-11-16-wait-for-d3-6.md docs/superpowers/plans/2026-11-17-fixture-one-process-init.md docs/superpowers/plans/2026-11-21-review-replay-effort-arm.md docs/superpowers/plans/2026-11-22-implementer-tier-escalation.md docs/superpowers/plans/2026-11-22-review-lens-selection.md docs/superpowers/plans/2026-11-23-learned-skills-resumed-land-merged-pr.md docs/superpowers/plans/2026-11-23-station-transition-capture.md docs/superpowers/plans/2026-11-24-driver-exit-outcomes.md docs/superpowers/plans/2026-11-24-floor-map-emission-4-replanning.md docs/superpowers/plans/2026-11-24-hold-state-and-blocker-snapshots.md docs/superpowers/plans/2026-11-24-label-protocol-outcomes.md docs/superpowers/plans/2026-11-24-learned-skills-rebuild.md docs/superpowers/plans/2026-11-24-review-lens-worker-dispatch.md docs/superpowers/plans/2026-11-25-build-sdd-shell-constraint-4243.md docs/superpowers/plans/2026-11-25-ci-source-gh-timeout-retry-5437.md docs/superpowers/plans/2026-11-25-flow-double-review-measurement.md docs/superpowers/plans/2026-11-25-key-files-remaining-producers-6282.md docs/superpowers/plans/2026-11-25-micro-plan-gate-limit-5463.md docs/superpowers/plans/2026-11-25-proposal-bundling.md docs/superpowers/plans/2026-11-25-qa-stamp-bookkeeping-delta.md docs/superpowers/plans/2026-11-25-review-debate-substance-filter.md docs/superpowers/plans/2026-11-25-scoped-stamp-anchor.md docs/superpowers/plans/2026-11-25-sdd-ruling-route.md docs/superpowers/plans/2026-11-25-slice-child-bundles.md docs/superpowers/plans/2026-11-25-test-impact-fetch-keep-fresher-map-4128.md docs/superpowers/plans/2026-11-25-verify-ci-inert-dirty-paths.md docs/superpowers/plans/2026-11-25-verify-head-not-pushed-fail-fast.md docs/superpowers/plans/2026-11-25-windows-regression-auto-close.md docs/superpowers/plans/2026-11-25-worktree-cd-prefix-prose.md docs/superpowers/plans/2026-11-26-agent-noun-guard-refusal-4521.md docs/superpowers/plans/2026-11-26-anchor-harness-isolation-refusal.md docs/superpowers/plans/2026-11-26-budget-worker-stop.md docs/superpowers/plans/2026-11-26-guard-refusals-derive-refusal-prefix.md docs/superpowers/plans/2026-11-26-no-work-launch-streak.md docs/superpowers/plans/2026-11-26-plan-review-answers.md docs/superpowers/plans/2026-11-26-pr-event-settle-window.md docs/superpowers/plans/2026-11-26-prune-residue-keep-on-failure-4209.md docs/superpowers/plans/2026-11-26-run-cost-manifest.md docs/superpowers/plans/2026-11-26-run-manifest-roles.md docs/superpowers/plans/2026-11-26-shaped-body-per-record.md docs/superpowers/plans/2026-11-26-trust-gated-breadcrumbs-4284.md docs/superpowers/plans/2026-11-26-windows-stub-skip.md docs/superpowers/plans/2026-11-27-design-skill.md docs/superpowers/plans/2026-11-27-model-resolver-design-exception.md docs/superpowers/plans/2026-11-27-planning-decisions-asked-classes-6350.md
