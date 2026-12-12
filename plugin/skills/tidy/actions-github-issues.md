# Tidy — Action Execution (`work-backend: github-issues`)

The actions documented here for the `github-issues` driver: four whose execution diverges by
backend (`Delete`, `Defer`, `Absorb`, `Open parent gate` — `actions-local-files.md` is their
twin) plus one that exists only on this backend, with no `local-files` counterpart at all
(`Sync to GitHub`). Everything else stays inline in `SKILL.md`'s Action Vocabulary table. Each
action is atomic — complete all its steps or none.

## Delete

(1) Comment explaining why (audit trail — never close silently), (2) `gh issue close {n} --reason "not planned"` — close-not-planned-with-comment.

## Defer

(1) Build the base payload via `recordPayload({..., parked: true})` (`bin/lib/issues/record.js`), first appending the trigger to the body as a `**Trigger:** {condition}` line, plus a `**Watched paths:** {paths}` line when the trigger names files (without the `**Trigger:**` line, tidy's Shape 2 would read a prose-trigger deferral as a kept task) — plain body text; `recordPayload` doesn't take a watched-paths field, the same way `/specify`'s metadata block is composed manually rather than passed through it — write to a temp file, (2) `gh issue edit {n} --body-file <temp file>`, (3) bootstrap the `parked` label if missing (per `_shared/label-bootstrap.md`'s canonical `LABELS_JSON` pair), then `gh issue edit {n} --add-label parked`, (4) if the trigger names a moment in time, attach a GitHub Milestone: `gh api repos/{owner}/{repo}/milestones --jq '.[].title'` to check existence, `gh api repos/{owner}/{repo}/milestones -f title="{name}"` to create if absent, `gh issue edit {n} --milestone "{name}"` to attach.

This is a multi-step GitHub-side sequence with no local file involved — if a later step fails after an earlier one succeeded, the record is left partially updated. Report exactly which step failed rather than assuming all-or-nothing (see `SKILL.md`'s Anti-Patterns).

## Absorb

Continuing from the shared step (1) in `SKILL.md`'s table: (2) comment naming the target (`Absorbed into #{M}.`), (3) `gh issue close {n} --reason "not planned"`.

## Open parent gate

The `[parent-gate]` findings this action resolves come from `_shared/github-pr-scan-acceptance.md`'s
`parent-gate` scope, which queries the `parent-issue` label and therefore only ever finds
`work-backend: github-issues` parents — `_shared/forge-detection.md`'s Detection Ladder (which that scope runs behind) gates on `gh` reachability,
not on the driver. The `local-files` driver has its own twin of this action
(`actions-local-files.md`'s `## Open parent gate`), fed by `step-1-records.md`'s Shape 7
instead; both run the same Parent-Gate Procedure, and the finding prefix is identical on either
driver.

Approving a `[parent-gate]` finding runs `wrap-up/verification-brief-parent-gate.md`
(`verification-brief.md`'s Parent-Gate Procedure) from **Enumerate the parent's sub-issues** onward,
using the **parent-side** entry shape that section documents (`$PARENT_NUM` is already known from the scan; re-fetch sub-issue state
and the parent's labels fresh, and re-run **Evaluate the gate** — do not reuse the scan's own
snapshot, since time has passed since Step 4.8 ran). If the re-verified gate no longer reads
`due` (another process already gated the parent, or a sub-issue reopened), this is a silent no-op —
skip it, don't error, and don't recommend `/claude-tweaks:accept #{n}` for it in the applied-report
either. If it still reads `due` and **Evaluate the gate** reads `exceeds: false` (below the
oversight floor), run that procedure's **Close the parent below the floor** instead of composing a
brief: it comments and closes the parent, writes no `demo:*` label, and a parent already closed is
a no-op; it stays staged, per the paragraph below. Otherwise compose the parent brief and apply the gate exactly as that
procedure's own **Compose the parent brief** and **Apply the gate** sections describe — posting
the brief comment before adding `demo:pending`, matching that same invariant.

This action is **staged, never auto-applied, at every aggressiveness tier** in auto mode
(`step-6-auto.md`'s `Open parent gate` row reads `Stage`/`Stage`/`Stage`) — it runs only after
`/tidy`'s own Step 6 batch approval, exactly like the other outward-facing GitHub mutations in
that table. Posting a comment and adding a label is an outward-facing GitHub API write, and
`_shared/auto-mode-contract.md` puts that out of auto-resolution's reach twice over: its
reversibility floor requires `high` — "undoable via file edit or `git revert`" — and its
never-reversible list separately forbids "network calls beyond reads (no API writes, no message
sends)" at every tier regardless of mode. Neither bar is clearable by this write, however
mechanical or precondition-only it is. The below-floor close is staged on different grounds: that contract's exception for its
comment and close covers only the Parent-Gate Procedure's sub-issue-side entries, and this
parent-side backstop is not one of them. Here it is an outward-facing write that
closes the parent and asserts every sub-issue is complete. `_shared/auto-mode-contract.md`'s
Never-reversible list states that exception's scope.

This action never applies `demo:approved` or `demo:changes-requested` — those two labels stay
exclusively `/claude-tweaks:accept`'s job, applied only after an explicit human verdict. Opening
the gate is the precondition for that verdict, not the verdict itself, which is why
an above-floor recommendation still ends with `/claude-tweaks:accept #{n}` even once the gate is
open. The below-floor close has no verdict to await, so its row does not end with it.

## Arm ready PR

The `[pr-unarmed]` findings this action resolves come from `_shared/github-pr-scan.md`'s
`repo-wide` scope item 9 — a `github-issues`-only action, since there is no PR concept under
`local-files`. Two grant flavors reach here (the housekeeping-marker PR and the record-linked PR),
both executed identically once staged and approved, except for the record-linked flavor's
acceptance-labeling guard below — beyond that, only `step-6-auto.md`'s tier gate distinguishes them
(housekeeping may auto-apply at `moderate`+; the record-linked flavor always stages).

**Re-verify before writing — never trust the scan's own snapshot.** Time has passed since Step
4.8 ran: re-fetch the PR's `isDraft`, `statusCheckRollup`, `autoMergeRequest`, and unresolved
thread count fresh, plus the head-sha workflow runs (`_shared/pr-first-merge.md` Step 2.5's
`gh run list --commit {headRefOid}` read — a head run not yet `completed` is not green), and
re-check the grant (every linked record still carries `auto:build` and `auto:merge`, or
`housekeeping-auto-merge` is still set) and that no linked record carries `bot:blocked` or
`bot:parked` before doing anything — a record parked between the scan and the arm, or one whose
labels the classifier's `gh issue view` loop failed to fetch and defaulted to `[]`, still blocks the arm. A PR carrying the `<!-- wrap-up-skills-pr -->` marker is never armed here — **Drain learned-skills PRs** takes it. If any gate no longer holds — a new
commit landed, a check regressed, a thread reopened, the grant was revoked — this is a silent
no-op: skip it, don't error, and don't report it as armed in the applied-report either, exactly as
`## Open parent gate`'s own re-verification note above states for its finding.

When judging `statusCheckRollup`, use the same non-blocking conclusion set
`_shared/github-pr-scan.md` item 9 defines (`SUCCESS`, `SKIPPED`, `NEUTRAL` — a `SUCCESS`-only
check treats a job whose own `if:` condition is false, e.g. a default-branch-only cleanup job,
as a permanent regression); do not re-derive it.

**Parked for local acceptance — record-linked flavor only, first.** Run `node "${CLAUDE_PLUGIN_ROOT}/bin/accept-park.js" parked --record {n}` on each `Fixes` record, never with `--run` (the repo-root policy is the sweep's authority). Any exit but 5 — hold, not armed: never run Step 3, never run the labeling guard below. Report `Held (not armed): PR #{n} — parked awaiting local acceptance` for exit 0 and `Held (not armed): PR #{n} — park state not confirmed (exit {code})` otherwise, and recommend `/claude-tweaks:accept #{record}`. Every `parked` exit 5: run `node "${CLAUDE_PLUGIN_ROOT}/bin/accept-park.js" decide --record {n}[,{m}…] --head {headRefOid}` over every `Fixes` record (the PR's head oid), also never with `--run` (control mode off prints `consulted:false` and reads no record; under control mode `decide` may append a tripwire flag to the record and fetches the head by oid when it is not local). Only exit 0 with `park:false` continues; `park:true` holds the same way, reporting `Held (not armed): PR #{n} — local acceptance target, never parked; recommend /claude-tweaks:accept #{record}` followed, when the decision's `tripwire.lines` is non-empty, by those lines verbatim (the tripwire's reason; the sweep posts no packet, so this report is where the maintainer reads it), and a non-zero exit holds as `park state not confirmed (exit {code})`. This pair is the record-linked arm's Step 2.9 gate.

**Acceptance labeling — record-linked flavor only, before Step 3.** Green says nothing about whether
acceptance labeling (`demo:pending`, the Try it walkthrough) landed, and the merge closes every `Fixes`
record. For a PR carrying the `claude-tweaks-run:` marker, apply `_shared/acceptance-labeling-landed.md`
before arming, running its live-state tier even when it resolves `no run dir`: tidy departs from
`dispatch/close-out.md` step 3, which stops that candidate there, because tidy never runs Step 1 and so
needs no run dir. A `landed` outcome continues to Step 3 below. Otherwise do not run Step 3, and never
run labeling from a tidy sweep: `wrap-up/verification-brief.md` needs the run's own inputs. Hold the PR
for a human instead, and never as a silent no-op; an `unreadable` outcome holds the PR too, never
passes it. Report `PR #{n} not armed — acceptance labeling not landed ({reason})`, with `{reason}` the
contract's not-landed outcome (`verify.json missing`, `acceptance-labeling: {result}`, `no run dir`, or
`unreadable: {verify.json | labels | comments}`), and recommend
`/claude-tweaks:dispatch close-out #{record}` ({record} = one of the PR's `Fixes` records), which runs
`_shared/pr-first-merge.md` Step 1 before it merges. When no run dir resolved, close-out stops on the same
missing run dir (whatever `{reason}` reports), so the recommendation instead names running that command from the checkout that holds
run `{run-id}` when a validated marker names one, or, when none does, a human acceptance pass via
`/claude-tweaks:accept #{record}` before merging by hand. Never put an unvalidated marker value or a
`verify.json` string that is not a bare word into the report or the logged text. Log the hold to this
tidy run's `decisions.md` whenever the run has one (`_shared/auto-decision-log.md`'s degrade-trace
`SKIP` — the arm was not performed, and the hold stays open for a human), with `{command}` the
recommendation just named and `--run` this tidy run's directory, not the PR's:
`node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "{run-dir}" --section "/tidy" --status SKIP --step "Step 7 Arm ready PR (skipped)" --text "condition: PR #{n} acceptance labeling not landed ({reason}) → fallback: held, not armed; recommended {command}" --reversibility n/a`.
Item 9 applies the same check at scan time and routes a not-landed record-linked PR to Yours (`step-6-auto.md`'s **Held PR — labeling not landed**), so this guard is the execution-time backstop. So a record-linked PR whose run dir has no `verify.json`, and whose `Fixes` records carry no
pending acceptance label (`_shared/work-record.md`), is held, not armed. The housekeeping-marker flavor (`<!-- tidy-housekeeping-pr -->` /
`<!-- wrap-up-residue-pr -->`) skips this check: it links no record, so there is nothing to label. A PR carrying either marker that does link a record (`closingIssuesReferences` non-empty) is not exempt, with or without `claude-tweaks-run:`: run the park check above, then this one, before Step 3.

If every gate still holds (and, for a record-linked PR, labeling has landed),
run `_shared/pr-first-merge.md`'s Step 3 (Attempt auto-merge) against this PR directly — that file
already defines the full degrade chain (`--auto` arm → immediate merge on repos without
auto-merge enabled → ready-and-comment on any other failure), so this
action does not reimplement it. The housekeeping-marker flavor composes with Step 3's record-less `--housekeeping` form (no `--tag`); the record-linked flavor with its `Fixes` records as `{issue-list}`. This is the one call site that reaches Step 3 from outside a build
or dispatch pipeline; the outcome vocabulary (`armed`/`merged`/`pending-review`) still applies —
log which outcome landed, since "armed" and "merged" are both legitimate results of the same call
and neither is a failure.

This action never runs Step 1 (Acceptance labeling) of `_shared/pr-first-merge.md` itself. It guards
on it instead (above), holding a record-linked PR whose labeling never landed. It never touches Step 2
(Mark the PR ready): item 9 only ever selects PRs that are already not draft, so that precondition
already holds by the time this action runs. Step 2.5
(Merge-verification gate) is satisfied the same way: this action's candidate is green *by
construction* — item 9's green-only selection plus the immediate re-verify above (which includes
Step 2.5's head-run `gh run list` read — a not-yet-completed head run is not green) — so the gate's
state read has already happened here and the lever never needs resolving. Should Step 3's arm be
unavailable, item 1's degrade branch that applies is the `off` one (an immediate merge of an
already-green PR), never the `wait` row.

## Release claim

Executor for a `[claim]` Release row from Step 4.7's claim audit (`scan-procedures.md`) — both
the `Blob classified 'stale'` and the `Issue closed (any claim state)` recommendation rows. A
`'stale'` row carrying an open marked PR (`scan-procedures.md` Step 4.7's Stale claim with an open
PR) is never a Release row: it is a Yours no-op, so this executor never receives it.
A row's PR disposition, appended by the open-linked-PR backstop, is the human's to act on:
`release-claim.js` never closes or touches the PR.
`node "${CLAUDE_PLUGIN_ROOT}/bin/release-claim.js" <n> --run <tidy-run-dir> --sweep --reason
"swept: stale claim"` (or `"swept: issue closed"`). `--sweep` is required — this run's `--run`
basename is never the crashed dispatcher's `runId`, so without it `release-claim.js`'s ordinary
ownership check refuses the release as `skipped-not-owner` (#2090). `--sweep` performs the same
read → classify → tombstone `PUT` → conflict re-verify → comment → best-effort `bot:in-progress`
removal sequence any release does, resolving the issue's own open/closed state itself; a `'stale'`
blob is releasable unconditionally, a `'live'` blob only when the issue reads closed. Never pass
`--remove-grants` here — grant retention on a swept release is the standing retry request
(`_shared/issue-claims.md`'s Grant revocation section), and this action doesn't opt out of it.

## Drain learned-skills PRs

The `[pr-unarmed]` findings this action resolves are the `<!-- wrap-up-skills-pr -->` PRs
`_shared/github-pr-scan.md` item 9 offers only under `learned-skills-auto-merge` — a
`github-issues`-only action. Run it once for the whole finding set, never per PR. The CLI acts on every open learned-skills PR, not only the listed candidates (it also reaches ones the scan did not offer, such as a PR younger than `pr-unarmed-age-hours`).

1. Resolve `{integration-branch}` by `_shared/integration-branch.md`'s Resolution ladder.
2. Resolve `{run-dir}`: tidy's own run dir (pipeline, or the Standalone auto fallback). An
   interactive standalone run has none, so first mint one with
   `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" resolve-run-dir --spec-slug tidy --standalone tidy --create`
   and use the printed path.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/bin/learned-skills-pr.js" drain --run "{run-dir}" --integration-branch {integration-branch}`
   with a Bash timeout of `1200000` ms, as `wrap-up/learned-skills-pr.md`'s drain watch does.

The CLI resolves `learned-skills-auto-merge` and re-checks green and gate-passed itself, so the
scan's candidate status is never trusted, and it writes its own `decisions.md` lines — hand-log
nothing. `{disabled:true}` is a silent no-op: report nothing. Without `gh` the call returns
empty lists, so there is nothing to report. Report each outcome from its JSON by section: `merged`
and `armed` go to **Applied automatically**; `conflicting` and every `leftOpen` reason (`red`,
`files-outside-skills`, and the rest) go to **Yours**, each with a paste-ready
`gh pr view {n} --web` line, because each needs a human.

- Exit 2 is a malformed call (an unanchored or missing `--run` included): re-resolve `{run-dir}`
  and `{integration-branch}`, then re-run once; a second exit 2 is the degrade case below (the SKIP line), merging nothing.
- Exit 1 (a listing or repo-read failure), or a second exit 2: nothing was merged. Log `SKIP {time} —
  Learned-skills drain (degraded): condition: drain exited {1|2} ({stderr line}) → fallback: the
  learned-skills PRs wait for a human. Reversibility: n/a.` through
  `log-decision.js --status SKIP --text-file` (the CLI throws before it logs, so this line is the
  only trace). Report it under **Yours**.
- A call the Bash timeout killed, or no JSON line: the outcome is unknown, since the CLI merges one
  PR at a time and prints its JSON only at the end, so some may have merged or armed. Log the same
  SKIP with `condition: drain killed or returned no output (merge state unknown)` and report it
  under **Yours** as unknown, never as nothing merged; the CLI's own `decisions.md` lines name any
  PR it merged before the kill.

This action never merges by any other route.

## Sync to GitHub

This action exists only on this backend — a local record carrying `unsynced: true` while `work-backend: github-issues` is what it fixes.

Build the payload via `recordPayload` (`bin/lib/issues/record.js`) from the local record's own facets — `type` (guessed the same way `/capture`'s Guessing-the-Type heuristic does, when `facets.type` was never stamped), `origin` when present (`facets.origin`; omitted for a human-shaped record, e.g. a `/specify` decomposition sub-issue, which carries no `by:*` label by design), `risk`/`size` when present, `ready: facets.stage === 'ready'`, `parked: facets.stage === 'parked'`. For a parked record, judge the trigger the same way Defer above does — file-shaped trigger → append `**Watched paths:**`; moment-in-time → attach/create a milestone after creation. A parked local record with no `**Trigger:**` or `**Watched paths:**` line is a kept task: sync it `parked` and add no milestone or trigger (`capture/SKILL.md`'s Owner capture paragraph). Bootstrap the labels the payload assembled (per `_shared/label-bootstrap.md`), then `gh issue create --title ... --body-file ... --label ...` (repeat `--label` per entry in `recordPayload`'s returned array; add `--type {t}` under `work-types: native`, or the matching `type:{t}` label under `work-types: labels`). Delete the local record file only after `gh issue create` confirms success — writing to GitHub first is deliberate: if the local record is removed first and the GitHub write fails, the item is lost entirely, not just unsynced.
