---
files:
  - plugin/skills/tidy/step-6-auto.md
  - plugin/skills/tidy/step-6-interactive.md
  - plugin/skills/tidy/SKILL.md
  - plugin/skills/tidy/scan-procedures.md
  - plugin/bin/stale-claim-pr.js
  - plugin/bin/pr-resume-line.js
  - plugin/bin/read-claims.js
  - plugin/skills/tidy/issue-claims-backstops.md
  - plugin/bin/dispatch-resume.js
  - plugin/skills/tidy/scan-execution.md
  - plugin/skills/tidy/collection-routing.md
  - plugin/skills/tidy/release-note-repair.md
  - plugin/bin/release-note-repair.js
  - plugin/bin/lib/reconcile/release-merged.js
  - plugin/bin/lib/reconcile/pr-state.js
  - plugin/bin/lib/reconcile/archive-branches.js
  - plugin/bin/lib/reconcile/prune-remote.js
  - plugin/bin/lib/reconcile/squash-provenance.js
  - plugin/bin/lib/reconcile/reap-merged.js
---

# Tidy Standalone-Auto Report: Verb-Grouped Sections and Reconcile-Converged Rows

**Persona:** claude-tweaks maintainer (or a scheduled tidy Routine firing) running periodic backlog hygiene on a `pr-first` project with `auto-mode: default-on`.
**Goal:** One report that separates what tidy already did, what it will do on a click, and what only the human can do — with every actionable line ending in a paste-ready command, and mechanical cleanups (issue-closed claim releases, abandoned-branch archival) already converged by reconcile rather than staged for approval.
**Entry point:** `/claude-tweaks:tidy` standalone in auto mode (no parent pipeline run dir), interactively or as the weekly scheduled Routine.
**Success state:** The report renders the four literal sections — **Applied automatically**, **Approve ({N})**, **Yours ({N})**, **Clean:** — empty sections omitted (Clean always present), each section's rows as aligned columns inside ```text fences, no line over 100 characters; reconcile-converged outcomes (released claims on closed issues, archived/deleted abandoned branches) appear under Applied with their reversibility token; Yours is grouped by the command the human runs and every group closes with a batch line, a paste block (one command per row), or a ref-less line — except the fixed final `review ({k})` group (findings whose follow-up is a path or prose rather than a command), which closes with no command line at all; a report over 40 lines arrives condensed with the full report at `{run-dir}/report.md`; Next Actions derives from Approve/Yours groups as plain markdown (Approve line first when non-empty, one line per Yours group carrying its batch line or first paste line, total handoff capped at four lines).

## Steps

### 1. Scans run — reconcile converges first
- **Action:** Before the scan batch dispatches, the main thread runs Step 4.5's Reconcile-first step — only when Step 4.5 is in scope (an unscoped run, or `--scope git`; a `--scope` that excludes it runs no reconcile), and never inside the Step 4.5 scan agent (#4468). It names all eleven checks with an explicit `--checks` list, because the unscoped call defers `archive-branches`, `remote-prune`, `ledger-residue` and `plan-refs` to a background pass (#4032) and this audit needs them converged inline. Under `pr-first`, the release check drops claims on merged-PR evidence (`merged: reconciled from PR #{n}`) only when that merged PR actually closes the record — its `closingIssuesReferences` name the issue, or its merge commit carries a line-anchored closing keyword for it (#3412; a merged-but-not-closing PR is a `pr-merged-not-closing` skip that keeps the claim) — or on issue-closed evidence (`issue-closed: reconciled from #{n}`), the archive-branches check deletes plugin-owned branches proven merged (cherry-equivalent, or squash-merged via the PR's own merge commit — #2252) and tags-then-deletes aged unmerged ones, the remote-prune check deletes remote plugin-owned branches carrying both signals (a MERGED PR and a merged-in-substance proof — cherry-equivalence or squash provenance) and no open PR — for this one destructive check any OPEN PR governs over a MERGED one (#664), so a branch with both can be prune-skipped remotely in the same pass that archives it locally, where the merged-wins tie-break still stands — after refreshing origin, and the reap check removes merged runs' worktrees — a locked worktree with a live owner, or a worktree a live session's hold names (`held`, or `held-unverifiable` when the hold cannot be verified, #4960), is reap's skip, reported with its reason, never broken; the plan-refs check deletes `refs/claude-tweaks/plans/{n}` on origin once record `n` is closed. Under `local-merge`, only `reap`'s legacy ancestry check and the `plan-refs` check run — everything else keeps staging. A GitHub-health preflight (`preflight.js`, ~2s — up to ~4s when its single retry-on-timeout fires, #2567, #820) can skip the entire requested check set before any of the above runs on an unreachable/degraded GitHub — that means this call converged nothing, not that there was nothing to converge. The 18 s wall-clock pass budget (`budget.js`) does not apply here: an explicit `--checks` call runs unbounded (#3026), so the call needs a generous timeout (150000ms+) instead; a failed shared fetch is likewise reported once for whichever of `mirror`/`red-tip`/`remote-prune` were requested together, not per check; and remote-prune carries a third check-level skip of its own: its bulk PR screen is all-or-nothing, so a `gh-absent` or `pr-screen-failed` screen skips the entire remote-prune check with that reason (#1082) — archive-branches deliberately does not, degrading to per-branch skips so its gh-independent archive-tag GC keeps running (#1083).
- **Expect:** No approval prompt for any of this — these are reconcile's background-convergence writes, outside the skill-side auto-mode contract; tidy only reports the results. The parallel scan agents then read already-converged state and stay read-only — they classify branches with containment probes and never delete a branch or remove a worktree (Step 7 does, on approved findings) — and each returns every finding as its own row: no row cap, no `+N more` count row, so the dispatcher never re-queries an agent to fill the report (#4468).
- **Red flags:** a scan agent's reply ending in a count row; a branch already gone before Step 6 renders, deleted at scan time; reconcile running on a `--scope claims` or `--scope github` sweep. A preflight skip is a check-set-wide `unknown`, not a clean pass — a report reading "nothing to converge" after one must not be trusted as "reconcile ran and found nothing" without also checking `decisions.md`/`events.jsonl` for the skip reason. A reconcile that failed outright (non-zero exit, timeout, no parseable JSON, or a `check: "all"` skip) with **Applied automatically** omitted, instead of rendering its one `Reconcile failed ({reason}) — worktree and branch findings below read unconverged state` line, or with no `SKIP … Step 4.5 reconcile` line in `decisions.md` (#4468).

### 2. Findings route by the table, not judgment
- **Action:** Each scan finding routes per `step-6-auto.md`'s tier table (default `moderate`): reversible git-tracked cleanups and the additive Release Note repair (`[release-note]`, snapshot first) auto-apply, every other outward-facing GitHub write stages, no-op findings surface with their command.
- **Expect:** The section a finding lands in is a stated function of its routing outcome (bucket mapping) — executed/converged → Applied; staged-executable → Approve; command-carrying no-ops → Yours; Keep/clean scans → Clean (counted, never itemized). Nothing renders information-only. A plan that a tracked repo file still cites is never deleted, even when its spec shipped: `git grep` of its basename (excluding `docs/superpowers/plans/` and `.claude-tweaks/`) finds the citation, and — wherever the citation check runs (`prune-after-wrapup`, `ask`, or `keep-forever` at 30 or more candidates) — the plan lands in Yours. Its row names the plan and every citing file, with a `git grep -nF -- '{basename}'` command, so the maintainer can annotate or remove the citation and let the next sweep delete it (#3101). Whether a `docs/superpowers/plans/` plan is deleted at all depends on `superpowers-plans-retention` (#4465). `prune-after-wrapup` deletes it. `keep-forever`, the default, keeps it, and stages one bulk `Prune plan (archive)` in Approve only once 30 or more uncited plans are past a 7-day cutoff. `ask` stages each one as `Prune plan (ask)`. The full flow is in `keep-recent-plans-and-approve-a-bulk-prune-4465.md`. Every `— {Action}` verb the scan emits has its own routing row, one per `remedy`, which `tests/tidy-scan-action-routing.test.js` pins (#3291). A clean, un-archived run dir (`— Archive`, `remedy: auto`) lands under Applied. One whose worktree a live session still holds (`remedy: record`) lands in Yours and is never moved. Release `— Backfill` rows follow the same split. Execution follows the `SKILL.md` Action Vocabulary's Archive and Backfill rows (#3904). An applied Archive runs `hooks.js archive-run --run "{run-dir}"` and reads its stdout, since the verb exits 0 on every printed report: only `claude-tweaks: archived {run-id}` is success, and any other output is reported as FAILED with its printed text; an unexpected exception instead prints no report, exits 1 and writes `claude-tweaks: archive-run: {message}` on stderr (#4932), reported as FAILED with that stderr line. An applied Backfill writes the CHANGELOG's own release-please heading, `## [X.Y.Z](compare-url) (date)`, and reads it back; the finding itself clears on the first `bin/residue.js` run after the commit (`ran: false` is unconfirmed, never cleared). Step 7.5's checklist then shows an `Archived: run {run-id}` or `Backfilled: v{version}` line for each. A stale issue claim whose run marker sits on an open PR is never released (#4423). It lands in Yours as an Auto no-op row, `Resume open PR {number} — {resume line}`, carrying the PR body's shaped `### Resume` line — its repository-relative run dir made absolute against the main checkout, from any cwd (#6421) — when it names that same run and that run's directory still exists, and, for a dispatched run (`record-{n}`), `/claude-tweaks:dispatch resume #{n}` when the directory is absent or archived; otherwise the row reads `Resolve open PR {number} before release`. Neither carries a `#` beside the record's own ref (One record per row), and the resume line takes its own command line (#4849). When the printed resume line is the `/claude-tweaks:dispatch resume #{n}` form, tidy runs `bin/dispatch-resume.js --issue {n}` first (`issue-claims-backstops.md`): exit 0 keeps the command, a `no-pr` refusal renders the Resolve row instead, any other refusal renders `{disposition}: dispatch-resume {n}` under a `node` group whose line prints that verdict, and exit 2 or 4 keeps the command with an `open linked PR unknown` note. A PR body's own resume line stands with no verdict run. The match and the Resume-line check both run in `bin/stale-claim-pr.js --resume` (#4596), which only ever hands back a line that is safe to paste: ASCII-allowlisted run dir and target, run dir ending in the matched run id, nothing after the command. That row supersedes item 10's `[unsettled]` row for the same record. Item 10's own `[unsettled]` row reads its resume line through `bin/pr-resume-line.js` (#4659), checked against the run id re-read from the claim blob. A line that fails that check, or a label-only candidate with no claim blob, gets the reconstructed `reconcile` command instead. Item 10 reads every claim in one batched git read (`bin/read-claims.js`, #4818), so a rate-limited sweep still sees its live claims. A claim blob, the registry, the `bot:in-progress` list or the PR list that could not be read shows as its own could-not-read `[unsettled]` row in Yours, never as "no claim": an unread registry suspends the label-only candidates, and an unread PR list suspends every candidate. A failed open-PR listing degrades the claim to Manual review, never to Release; so does any other CLI failure (a malformed listing entry, an `unknown-host` verdict for an origin the #4933 gate refuses, a non-zero exit). A stale claim with no marked open PR still stages as a Release, but an open PR that closes the record on a head the matcher does not read is no longer hidden behind it (#4849): the same verdict appends `PR #{number}: {disposition} — {remedy}` to the `[claim]` row's recommendation (exit 0 reads `resume`, a `no-pr` refusal appends nothing, exit 2 or 4 appends `open linked PR unknown (dispatch-resume exit {code})`). The Approve item's action line carries only the short form, `Release claim; PR #{number} disposition: {disposition}`, to stay inside the width gate. Approving the Release never closes or touches the PR.
- **Red flags:** item 10 reporting no live claims, or label-drift `[unsettled]` rows, after a registry read that failed or never finished; a stale claim staged for Release (or a needs-decision comment posted on it) while an open PR carries its run marker; a stale-claim Release row with no PR note while `dispatch-resume.js --issue {n}` names an open PR that closes the record; a close remedy printed in the Approve action line, past the width gate; two Yours rows for the same record from `[claim]` and `[unsettled]`; a Resume row pasting a resume line whose run dir does not match the claim's run; a run dir archived while a live session still holds its worktree; a run dir moved with a raw `mv` that skipped `archive-run`'s console-residue refusal; a backfilled heading written in the legacy `## vX.Y.Z — {summary}` form; an applied Archive or Backfill with no matching Step 7.5 line; a plan with a code or ADR citation listed under Applied as `deleted`; a `docs/superpowers/plans/` plan listed under Applied as `deleted` when `superpowers-plans-retention` is unset or `keep-forever`; a cited plan counted silently in Clean with no citing file named after the citation check ran (below 30 `keep-forever` candidates the check does not run, and a cited plan is a plain Clean Keep); a plan deleted after the citation grep exited with anything other than 0 or 1 (a grep that could not run keeps the plan as cited-unverified, in the same Yours row with the error in place of the citing files).

### 3. The report renders before any question
- **Action:** The hard gate requires the rendered report in the same response, above any `AskUserQuestion`.
- **Expect:** The conformance scan ran first — no `┌─┐` box art, but aligned columns inside ```text fences (the "no box-drawing tables" rule bans drawn borders, not alignment); no line over 100 characters, titles truncated to 50 with `…`; records as `#{N}` plus a title column (titles from the scan agents' own findings — no per-row `gh issue view`); Yours grouped by the command the human runs in the fixed order `specify`, `demo`, `git`, `capture`, `backlog refine`, then alphabetical, with the command-less `review ({k})` group last of all, one row per record and no `(likewise …)` shorthand, each group closing with one batch line (`flow`/`dispatch` — multi-ref `argument-hint`; a batch line that would pass 100 characters splits into consecutive within-width batch lines that together cover every row, never truncated) or a paste block of single commands, or one ref-less line when the command takes no record (`/claude-tweaks:backlog refine`); Clean as one `{scan}  {count} checked` line per scan; `{run-dir}/decisions.md` referenced by path exactly once. The interactive twin (`plugin/skills/tidy/step-6-interactive.md`) renders this identical template and is bound by the same Report rules and Yours grouping, differing only in its close: it presents the report and then calls `AskUserQuestion` with the "Approve ({N}) (Recommended)" / "Override specific items" options — which is the `AskUserQuestion` this step's hard gate orders the report above.

### 4. Next Actions close the loop
- **Action:** The plain-markdown `## Next Actions` block derives from the report: an "Approve ({N})" line first (bolded, recommended) when Approve is non-empty, then Yours *groups* — one line per group in report order, carrying the group's batch line, the first line of its paste block, or its ref-less line (total handoff capped at four lines) — then the help dashboard — no closing question.
- **Expect:** A finding class that keeps staging run after run reads as a missing routing rule (the principle stated once in `step-6-auto.md`'s preamble) — the Approve bucket should trend empty as routing rows (or reconcile checks) absorb recurring classes; the durable exception is outward-facing GitHub writes, forbidden at every tier by the auto-mode contract bar its one named carve-out (the Fill Release Note row).

### 5. A wide sweep condenses instead of flooding the chat
- **Action:** A full sweep whose report would exceed 40 lines (a dozen-plus Yours records across several groups is enough — every single-ref record costs a row plus a paste line) writes the whole report to `{run-dir}/report.md` and sends a ~20-line condensed report: Approve in full, Yours as group heads with counts (plus batch lines), Applied and Clean collapsed to counts, and a `Full report:` footer.
- **Expect:** Nothing is lost — every row and every paste block is in `report.md`; the condensed report is what the hard gate checks for, and Next Actions still derives from the groups. At 40 lines or fewer no `report.md` is written and the report arrives whole.

## Origin
- Created during build of #695 (tidy standalone-auto report shape)
- Updated during build of #2252 (Reconcile under squash): Step 1 now names the second merged-in-substance proof — squash provenance via the PR's own merge commit — beside cherry-equivalence for both branch checks; `plugin/bin/lib/reconcile/squash-provenance.js` added to `files:`
- Updated during build of #2828 (tidy Release-Note repair): Steps 2 and 4 name the Fill Release Note carve-out; `plugin/skills/tidy/release-note-repair.md` and `plugin/bin/release-note-repair.js` added to `files:`
- Updated during build of #3101 (tidy keeps a cited plan): Step 2 names the cited-plan Keep, routed to Yours with its citing files; `plugin/skills/tidy/collection-routing.md` added to `files:`
- Updated during build of #3412 (reconciler released a run's unfinished record when the run's PR merged without closing it): Step 1's release check now names the closing-evidence requirement and the `pr-merged-not-closing` skip; `plugin/bin/lib/reconcile/pr-state.js` added to `files:`
- Updated during build of #3291 (tidy routing rows for release Backfill and pipeline-run Archive): Step 2 names the per-remedy rows and the scan-verb coverage test
- Updated during build of #4032 (Cut hooks.js reconcile from ~63 s per call): Step 1's reconcile call names all nine checks explicitly, so it runs unbounded and the budget early exit no longer applies
- Updated during build of #3904 (Archive and Backfill rows added to tidy's Action Vocabulary): Step 2 names their execution recipes (`archive-run`, the release-please heading) and the Step 7.5 verification lines
- Updated during build of #4468 (tidy scan agents uncapped and read-only): Step 1 moves the reconcile to the main thread before the scan batch, scope-gated to Step 4.5, and names the uncapped, read-only scan agents; Step 3 names the within-width batch-line split; `plugin/skills/tidy/scan-execution.md` added to `files:`
- Updated during build of #4465 (tidy respects superpowers-plans-retention): Step 2 names the plan-retention routing; the example's auto-applied plan delete became a design-doc delete, since the default `keep-forever` never auto-deletes a plan
- Updated during build of #4423 (stale-claim open-PR check): Step 2 names the stale claim with an open marked PR as a Yours Resume/Resolve no-op row — never released, superseding item 10's `[unsettled]` row, with a failed listing degrading to Manual review
- Updated during build of #4596 (one stale-claim matcher CLI): Step 2 names `bin/stale-claim-pr.js --resume` as the match and paste-safe Resume-line check, with every CLI failure degrading to Manual review; `plugin/bin/stale-claim-pr.js` added to `files:`
- Updated during build of #4659 (Resume-line read through the shared parser): Step 2 now says item 10's `[unsettled]` resume line comes from `bin/pr-resume-line.js`, checked against the claim blob's run id, and falls back to the reconstructed `reconcile` command. `plugin/bin/pr-resume-line.js` added to `files:`
- Updated during build of #4673: a stale claim whose dispatched run (`record-{n}`) has its run dir absent or archived resumes through `/claude-tweaks:dispatch resume #{n}` (`stale-claim-pr.js --issue`).
- Updated during wrap-up of #4849: Step 2 names the `bin/dispatch-resume.js` verdict on a stale-claim Release row and on a dispatch-form Resume row. `plugin/skills/tidy/issue-claims-backstops.md` and `plugin/bin/dispatch-resume.js` added to `files:`
- Updated during build of #4932 (hooks.js VERBS exception exit): Step 2's applied Archive now names the exception exit, where `archive-run` prints no report, exits 1 and writes `claude-tweaks: archive-run: {message}` on stderr, reported as FAILED with that line
- Updated during build of #4818 (item 10 reads claims in one git batch): Step 2 names `bin/read-claims.js` and the could-not-read `[unsettled]` rows for an unread claim, registry, label list or PR list; `plugin/bin/read-claims.js` added to `files:`
- Updated during wrap-up of #4794 (host-qualified origin repo slug): Step 2's stale-claim failure list names the `unknown-host` verdict for a refused origin in place of "a non-github.com repo", since `stale-claim-pr.js` now matches PRs on a GitHub Enterprise host
- Updated during wrap-up of #4960 (session worktree hold): Step 1's reap check names the `held` and `held-unverifiable` skips beside the locked-worktree one
- Updated during wrap-up of #6055 (delete a closed record's plan ref in reconcile): Step 1's explicit reconcile names all eleven checks, the unscoped deferred set gains `plan-refs`, and `plan-refs` also runs under `local-merge`
- Updated during wrap-up of #6421 (repository-relative Resume-line run dir): Step 2's Resume row now prints the PR body's relative run dir resolved against the main checkout, rebuilt by `stale-claim-pr.js --resume` and `pr-resume-line.js`; a rebuilt line the allowlist parser rejects falls back to the body's own line

## Example render

An example of the post-#695 shape for a sweep with 3 auto-applied cleanups, no staged items, 16 Yours records across four groups, and six clean scans (fictional records). The 16 Yours records fit in 28 lines; the whole report is 49, so this render ships condensed, with this full form in `report.md`:

````markdown
## Tidy Report — 2026-08-16

**Applied automatically**
```text
released     #612  Reclaim net-empty branches after merge — reconci…   reconcile-converged
archived     #588  Retire the legacy effort:* label family             reconcile-converged
deleted      #601  Terminal track for design-wrapper — design doc      commit 3f9c1a2
```

**Yours (16)**
```text
/claude-tweaks:specify (6)
   #640  Backlog overview funnel: stage counts per lane                  ready, missing risk/size
   #652  Reconcile red-tip detection for stale mirror refs               ready, missing risk/size
   #655  Routine kickoff kernel self-heal fallback                       ready, missing risk/size
   #661  Dispatch two-call gate: settle before teardown                  ready, missing risk/size
   #663  Help dashboard trust table render                               ready, missing risk/size
   #670  Capture born-ready chain: --chained shaping                     ready, missing risk/size
   /claude-tweaks:specify #640,#652,#655,#661,#663,#670
/claude-tweaks:accept (5)
   #598  Merge verification policy key                                   closed, no acceptance
   #599  Reference card argument-hint pin                                closed, no acceptance
   #608  Specify native sub_issues linking                               closed, no acceptance
   #610  Specify native blocked_by linking                               closed, no acceptance
   #647  permittedGrants per-grant reasons                               closed, no acceptance
   /claude-tweaks:accept #598,#599,#608,#610,#647
git (2)
   #617  Design exhaust deferral gate                                    PR closed unmerged, wt kept
   #620  Revive needs-definition sweep                                   PR closed unmerged, wt kept
   git -C .claude/worktrees/design-exhaust-deferral-gate log --oneline -5
   git -C .claude/worktrees/revive-needs-definition log --oneline -5
/claude-tweaks:backlog refine (3)
   #571  Tidy reconcile routing for build+ worktrees                     bot:blocked, retry ceiling
   #574  Sweep backstop unarmed PR grant                                 bot:blocked, retry ceiling
   #589  Docs-health depth mismatch judge                                bot:blocked, retry ceiling
   /claude-tweaks:backlog refine
```

**Clean:**
```text
parked             3 checked
worktrees          9 checked
doc registry       —
design docs        2 checked
plans              4 checked
issue claims       12 checked
```

Full decision log: .claude-tweaks/pipelines/2026-08-16T203000-tidy-standalone/decisions.md
````

