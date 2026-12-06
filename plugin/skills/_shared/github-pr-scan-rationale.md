# GitHub PR Scan — Rationale Appendix

Cited from `_shared/github-pr-scan.md`; holds the why behind rules stated there, never a rule an agent must follow.

## Item 1 — the awaiting-review row carries a command

From item 1's awaiting-review row, on why it carries a command though it is "informational": "informational" describes the *severity*, not whether the row carries a command: the trailing `gh pr view {n} --web` is what a human runs to actually look at the PR, and its absence was a confirmed gap (a bare summary sentence with zero per-PR follow-up), not a deliberate no-command finding.

## Item 9 — the `bot:blocked`/`bot:parked` exclusion

The `bot:blocked`/`bot:parked` exclusion is what keeps this sweep from un-parking a parked run: a record carries `bot:blocked` because dispatch hit its retry ceiling, or `bot:parked` because `_shared/pr-first-merge.md`'s Step 2.5 (Merge-verification gate) took the red path, and both mean a human owes a re-triage before anything arms that PR — a later-green rollup does not retract the park.

## Item 9 — the `allow_auto_merge` state on every row

From item 9's closing note in `github-pr-scan.md`, after "Every row carries the repo's `allow_auto_merge` state": (`ALLOW_AUTO_MERGE`, read once in item 9's first fence in `github-pr-scan.md` via `gh api repos/{owner}/{repo} -q .allow_auto_merge`) whenever it's `false`, so a recommendation to "arm" never implies a live `--auto` arm will succeed on a repo where it can't — the degrade path still applies.

## Item 9 — the re-read exclusion before the arm

From item 9's closing note in `github-pr-scan.md`, after "the `bot:blocked`/`bot:parked` exclusion": why the exclusion is re-read before the arm: the list-time snapshot can be stale — a record parked between the scan and the arm, or one whose labels the classifier's loop failed to fetch and defaulted to `[]`, would otherwise look unblocked. The binding rule is in `tidy/actions-github-issues.md`'s `## Arm ready PR` re-verify paragraph.

## Item 9 — SKIPPED and NEUTRAL checks never block

A job whose own `if:` condition is false (e.g. a default-branch-only cleanup job) reports SKIPPED on every feature-branch PR, permanently — treating that as non-green made the green filter unsatisfiable for any PR carrying such a job. NEUTRAL is the same shape from another CI provider.

## Item 8 — pending authorization is origin-agnostic

The count matches `/claude-tweaks:backlog refine`'s own origin-agnostic `ready`-queue pull (`skills/backlog/refine-mode.md`), which no longer tiers any health-skill origin specially.

## Item 4 — the closed query is `--search is:unmerged`

`--state closed` also returns merged PRs (47 of its 50 rows in one sweep), so the `--search is:unmerged` filter spends the `{resolved-limit}`-row window on PRs closed without merging.

## Item 9 — candidate filters, verbatim

A partial run reads green in the rollup alone, so a candidate needs the `pr-checks.js --pr` verdict. A PR with an open thread is not ready regardless of CI or age. A housekeeping-marker PR is granted by `housekeeping-auto-merge` alone, with no record grant needed. The re-read before the write holds whether the PR is armed interactively or via `/claude-tweaks:tidy`'s Step 6/7 batch approval.

## Transport and scope inlining, verbatim

A scope whose items are entirely PR-backed (`current-pr`) degrades per-item with an explicit, documented message instead of a blanket skip at check 2 — the outcome for that scope's data is the same, but the routing decision is explicit and item-scoped rather than an implicit whole-scope short-circuit. Taking the first-listed `body-text` branch on a `native` repo returns zero sub-issues from every parent and makes both scopes silently wrong (see each scope's own resolution sub-section for the failure it produces).

## Detection Ladder stub and item 11 transport, verbatim

The Detection Ladder was extracted for the re-read cut: a consumer needing only the three-check gate no longer has to load this file's full 39 KB to get it. Item 11 reuses item 9's already-fetched PR list for its own filter, but its mergeability re-check (`resolvePrStateByNumber`, gh-CLI-only by design — see that function's own header comment) has no MCP fallback of its own.

## Item 9 — the residue-sweep marker, and the gh-absent posture

A `<!-- wrap-up-residue-pr -->` PR has the same low-judgment, purely-mechanical shape as a tidy Step-7 commit, and is gated by the identical `housekeeping-auto-merge` lever. The Transport section is one shared rule stated once, not restated per scope: the same posture `/tidy` Step 4.7 already applies to its own `gh`-absent case.

## Item 11 — flag-only, never auto-rebase

The lower-risk default consistent with this scope's report-only posture (`/tidy`'s documented posture for most of its scans) — an unattended rebase changes PR content without the PR author present and would need the same unconditional-at-every-`autonomy`-tier confirmation gate `dispatch/resume-confirmation.md` already establishes elsewhere in this codebase, not a weaker one just because it's a background sweep. This check's job is detection only: it feeds a human, or #2364's own close-out process, which already reuses `assess-agent-autonomy`'s `merge-check` and `_shared/pr-first-merge.md` for the approved-and-ready case and, with the human present, may offer a re-verified update (`dispatch/close-out-update.md`) — this check never re-implements that merge path or performs that update.

## Anti-pattern — a self-scheduled per-PR check-in loop

The parentheticals cut from the scan's sentence, verbatim: `--auto` "(which merges the moment checks pass, with no session watching)" and the sweep "(which catches the cases `--auto` alone can't: unarmed PRs and unsettled claims), neither of which depends on any session surviving." A per-PR loop dies with the session that started it and duplicates what the sweep already covers on a schedule nothing has to remember to run.
