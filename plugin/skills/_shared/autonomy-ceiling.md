# Autonomy Ceiling

Single source of truth for the `autonomy` policy lever (`supervised` default | `trusted` |
`unattended`). Referenced, not restated, by every consumer: `_shared/work-record.md` (permission
matrix, Grant semantics, Born-ready rule), `_shared/work-record-permission-matrix.md` (the
`/capture` row's ceiling-gated `--chained` shaping clause), `_shared/auto-mode-contract.md` (never-reversible list),
`_shared/policy-schema.md` (lever table), `capture/SKILL.md` (the born-`ready` exception),
`backlog/refine-mode.md` (Step 3.6), `backlog/refine-lanes.md` (the `refineAutoApply` batch-confirm
short-circuit — see Bookkeeping capabilities below), `backlog/refine-headless.md` (the
machine-originated grant path — the "What it authorizes" table's `unattended` row, made live), `dispatch/settle-and-merge.md`
(Step 6.5's negative-evidence persist point — see Revocation below), `flow/manifesto.md` and
`review/step3-routing.md` (the review-auto-apply-ceiling ceiling-conditional default's two
computation sites — see that section below), `bin/lib/policy-schema.js`
(the `housekeeping-auto-merge` derived default — unset resolves `true` at `trusted`/`unattended`,
#580), and — for the bookkeeping capabilities this file also documents —
`_shared/ledger-format.md`'s Resolve Gate section (Phase 2 narrowing,
route remainder), `wrap-up/review-console.md` (queue-write auto-file, console auto-resolve),
`wrap-up/nothing-left-behind.md` (ops-ack auto-acknowledge), and `_shared/console-execution.md`
(the reconciler-side `consoleAutoResolve` caller — a second, later trigger point for the same
capability `wrap-up/review-console.md`'s own short-circuit uses from the live-session side),
and `flow/multispec-freshness.md` (the Unattended default's own HARD-GATE carve-out — a
run-modified-only, conflict-free boundary overlap auto-selects merge-plus-re-validate instead
of raising `AskUserQuestion`; documented at its own site rather than in the Bookkeeping
capabilities table below, since it gates a HARD-GATE from `auto-mode-contract.md`'s enumerated
list, not a `bookkeepingPermissions()` key).

**Exactly one actor acts on the ceiling-gated born-`ready` tier today: `/claude-tweaks:capture`.**
That sentence is about this lever's trust-gated tier only — it is not a statement about everything
the ceiling authorizes, and not the only road to born-`ready`: since #623, `/claude-tweaks:wrap-up`,
`/claude-tweaks:reflect`, `/claude-tweaks:review`, `/claude-tweaks:visual-review`, and (on its Shaped-body branch, #625) `/claude-tweaks:capture` file born-ready **by construction**
(`specShapedBody` composition — see `_shared/work-record.md`'s born-shaped rows), ceiling-independent
the same way health-skill filings are. The in-run initiative budget rides the same `trusted` value
with a different actor set and a different gate entirely (`_shared/initiative-budget.md`).
`/claude-tweaks:accept` follow-ups keep the `Never` column their own permission-matrix row states,
whatever this lever is set to; widening born-`ready` to a further actor means editing that actor's
row deliberately. `/claude-tweaks:backlog refine`
consumes the ceiling but grants nothing from it: it renders an advisory column and inherits
whichever records arrived born-`ready`.

Two modules implement it. `bin/lib/issues/autonomy.js` resolves the ceiling and maps
`(ceiling, trust row)` to a permission set; `bin/lib/issues/trust.js` supplies the evidence those
rows carry, from **two** sources — a closed record's acceptance disposition (demo-descent), and, when
no acceptance verdict exists, whether it was merged and stayed unreverted for at least
`trust-revert-window-days` (default 14, `_shared/policy-schema.md`) — **operational** evidence,
evaluated lazily against the record's tracker `closedAt` and an injected integration-branch git
log. Neither source is exclusive: a class's `dispositioned` count and the `MIN_VERDICTS` floor it
must clear can be made up of either kind of evidence, or both. Neither module applies a label —
they answer whether a caller may, and the caller acts.

## Revocation: negative evidence auto-revokes a class

The evidence sources above are positive-only. Two negative-evidence sources write against the
same cell and pin its verdict below `clean` — machine-granting for that class stops with no human
action, unconditionally at **every** ceiling tier, not just `unattended`:

1. **A `correctness`- or `ambiguous`-classified failure.** `/claude-tweaks:dispatch`'s Settle step
   (`dispatch/settle-and-merge.md` Step 6.5) already classifies every HARD-GATE failure via
   `/claude-tweaks:assess-agent-autonomy` `failure-check` mode. When the classification is
   `correctness`/`ambiguous`, the same comment Settle already posts (`Attempt N failed: {reason}`)
   carries a line-anchored `<!-- trust-negative-evidence: attempt=N classification=... -->` marker
   (`bin/lib/issues/retry.js`'s `attemptFailedCommentBody`) — a `transient` classification's path
   never carries it, by construction. `trust.js` reads the marker back from the record's comments
   the next time it grades that record's cell.
2. **A revert.** A closing commit `trust.js`'s operational-evidence path (above) would otherwise
   have counted known-good, but a revert was discovered against it (`resolveOperationalOutcome`'s
   `grade: 'bad'` result) — converts that record's contribution from known-good to known-bad on the
   same lazy read. No stored verdict to invalidate; recomputation covers it.

Either source is read as `trustRows`' `negativeEvidence` count on the cell. A cell with
`negativeEvidence > 0` cannot read `clean` regardless of how many positive (approved/operational)
outcomes it also holds — one known-bad outcome in the evaluation window is disqualifying, the
same zero tolerance `changesRequested` has (corrective follow-ups are a rate, below). Negative
evidence counts toward `dispositioned` (and therefore `MIN_VERDICTS`) exactly like every other real
outcome signal — a known-bad record is not an unknown one.

**Scope: applies only where no acceptance disposition already exists on the record** (the same
`disposition === 'none'` branch the operational-good path already used) — a record that reached
approved keeps that disposition; an earlier failed attempt on the way to an eventual
approval is not read as contradicting it. Changing dispatch's failure classification itself, its
retry ceilings, or its `auto:merge` revocation-on-retry is out of scope here — those are documented
in full in `dispatch/settle-and-merge.md` and unchanged; this section only makes that classification
durably visible to the trust table.

The marker's *absence* on a record means "no correctness/ambiguous failure since this shipped,"
never "no failures ever" — records built before this sub-issue landed carry no marker regardless of
their actual build history.

**Evaluation window and follow-up rate (#5291).** A class's evidence is graded over a trailing
window, not all time. A closed record counts toward a cell only when its `closedAt` falls inside
`trust-evaluation-window-days` (integer ≥ 1, default 30; the boundary is inclusive, a future
`closedAt` counts, and a closed record with no parseable `closedAt` is out of window). A record
outside the window forms no cell, but it is still scanned as a follow-up source. Corrective
follow-ups are judged as a rate — the share of the class's in-window records that shipped
(NOT_PLANNED closes excluded) which drew a corrective follow-up, where `followUpRecords` counts the
distinct such records — against `trust-follow-up-rate-max-percent`
(integer 0-100, default 30; `0` restores zero tolerance). `changesRequested` and `negativeEvidence`
keep zero tolerance inside the window: one of either still pins the cell below `clean`. That makes
recovery real — once the rejected or failed record ages out of the window, and the follow-up rate
is at or under the maximum, the class can read `clean` again. Gate 2's deny reason for a `mixed`
class names the failing conditions and the rate, so a refusal reads in plain words
(`plugin/bin/lib/issues/grant-gate.js`). `_shared/trust-table.md`'s "Evaluation window" section
carries the render and the fetch-limit bound. Read a `clean` verdict as "no negative outcome inside
the window", never as proof the class never had one.

**What this does not loosen.** `grant-origination-enabled` still gates every machine-originated
grant, and `fleet-daily-grant-cap` still bounds how many grants one calendar day can mint: a class
that reads `clean` earns eligibility for gate 2 only, not a grant.

**Removal condition.** The window-and-rate rule is a bridge: it exists so machine-originated grants
are reachable before the control mode of record #4623 lands. Re-decide it — retire it or keep it —
when #4623 ships.

## Revocation: the global merge-lane circuit breaker (#311)

A **second, independent, additive** layer over the class-scoped revocation above — not a
replacement for it. A class reading `clean` says nothing about whether this repo-wide breaker is
tripped, and a tripped breaker says nothing about any individual class's own trust cell; both can
be true, false, or any combination at once. Where the section above pins one *class* below `clean`,
this one gates *origination of new `auto:merge` grants, repo-wide*, regardless of class.

**Trip sources.** Any one of three signals, discovered against a record `/claude-tweaks:backlog
refine`'s headless posture (`skills/backlog/refine-headless.md`) itself granted `auto:merge`
to, trips the breaker:

- a closing commit later discovered reverted (reusing `trust.js`'s shipped
  `discoverClosingCommits`/`isClosingCommitReverted` — the same detector the class-scoped mechanism
  above uses, not a second implementation of the same git-log parsing);
- the record reopened after having been observed closed;
- the record's acceptance facet reads `changes-requested` (`_shared/work-record.md`).

**Machine-granted scope is load-bearing.** Only records the machine-grant unit itself granted
`auto:merge` to are ever watched (`merge-lane/watched.json`, seeded exclusively at that grant —
`bin/lib/issues/merge-lane-breaker.js`'s `writeWatched`, invoked from `refine-headless.md`'s Step 4). A
human adding `auto:merge` via `/claude-tweaks:backlog refine` and later having it reverted is a
real, already-handled event — the class-scoped mechanism above — but it never touches this
repo-wide breaker: conflating the two would let one human's own merge decision retroactively shut
off machine-granting for every other class.

**`auto:build` origination is never affected.** The breaker gates `evaluateGrantGate`'s `autoMerge`
output only (`bin/lib/issues/grant-gate.js`'s `policy.mergeLaneBreakerTripped`) — `grant` (the
`auto:build` decision) is computed and returned exactly as gates 1-5 already decided, tripped or
not. A record whose gate chain otherwise fully clears while the breaker is tripped still gets
`auto:build`; it simply never gets `auto:merge` from this path until reset.

**Fail-closed when unreadable, but only for that firing.** Durable state lives on the same
`health-state` git branch the four health skills already use
(`bin/lib/health-core/durable-state.js`'s extracted `createNamespacedState` primitive), under its
own `merge-lane/` namespace. `readBreakerState`'s read distinguishes "branch/file genuinely never
written" (empty defaults, `tripped: false`) from any other read failure (network/auth/timeout),
which resolves `tripped: true` for *that firing's* grant decisions only — it does not persist a
durable trip write. A transient read glitch self-corrects on the next firing rather than requiring
a human reset for a problem that was never real.

**Reset is reachable only from `refine` mode's interactive confirmation.** There is exactly one
write path that ever clears a trip: `/claude-tweaks:backlog refine`'s grant sub-stage, at its
start, best-effort-reads the breaker and — only when tripped — surfaces one `AskUserQuestion`
("Leave tripped (Recommended)" / "Reset — I've reviewed the cause") before its own grant-sweep
proceeds. Neither `refine-headless.md`'s Step 0.5 (the whole-run sweep that trips it) nor its Phase A-C
per-record loop ever writes `tripped: false` anywhere in their own procedure — a machine can trip
the breaker, but only a human, explicitly, can reset it.

**Scope boundary.** This breaker gates origination of *new* `auto:merge` grants only. It does not
retroactively strip `auto:merge` from records already granted before a trip fired — those stay
covered by `/claude-tweaks:dispatch`'s independent merge-time `merge-check` re-verification (the
two-layer design from #269, referenced above) and by the class-scoped revocation mechanism if their
own class is implicated. Whether a trip should *also* revoke already-granted-but-not-yet-merged
records is an open question left for a future record if operational evidence shows the gap matters.

## What it authorizes

| Ceiling | Unlocks — only for classes that have earned it |
|---|---|
| `supervised` | Nothing. Trust is recorded and displayed, never acted on. **The default**, and the state of any repo that has not opted in. |
| `trusted` | Four things. **(a)** Born-`ready` for agent-filed work whose provenance class carries a `clean` verdict — the filing chains straight into `/claude-tweaks:specify --chained` shaping (headless), skipping the *human* shaping round-trip but never the shaping itself and never the human grant gate; the capture turn pays the shaping cost, only at this ceiling with a `clean` verdict. Today that means `/claude-tweaks:capture` and no other actor. **(b)** The in-run initiative budget — up to three capped **pointer repairs** per run, applied instead of staged (`_shared/initiative-budget.md`). Unlike (a), this one is **not** trust-gated; see below. **(c)** Two bookkeeping capabilities — `ledgerNarrowing` and `queueWriteAutoFile` (see Bookkeeping capabilities below). **(d)** The `housekeeping-auto-merge` derived default — while that key is unset, `/claude-tweaks:tidy` arms a green, marker-stamped housekeeping PR's `--auto` at creation (Step 7.5, primary — #581) or via the Step 6/7 sweep backstop, instead of staging for a human (`_shared/policy-schema.md`'s lever row; code twin `bin/lib/policy-schema.js`'s `deriveHousekeepingAutoMerge`, #580). Ceiling-only like (c), not trust-gated, and **not** one of the `bookkeepingPermissions` capabilities; an explicit `housekeeping-auto-merge` value in `policy.yml` wins over the derivation in both directions. |
| `unattended` | Everything `trusted` allows, plus the `unattended`-only rows of the Bookkeeping capabilities table below (`opsAckAutoAcknowledge`, `consoleAutoResolve`, `refineAutoApply`, `ledgerRouteRemainder`) and machine-originated `auto:build`. **The `auto:build` half is shut behind its own opt-in** — see below. Also unlocks `flow/multispec-freshness.md`'s Unattended default — a narrow HARD-GATE carve-out documented at its own site, not part of the Bookkeeping capabilities table above since it is not a `bookkeepingPermissions()` key. |
| `train` | `/claude-tweaks:release --train` reads this row rather than introducing its own lever. At `unattended` (and only there, gated additionally on policy `release-train: true`), the train may merge and tag a minor or patch release whose Step 3 review came back clean or non-blocking. It never does four things at any ceiling, and the four do **not** share one outcome. The three that are evaluated **before** anything is merged or tagged — releasing past an open `release-block` record, landing a major bump on the effective version, and proceeding past a `review: blocking` verdict (`--allow-blocking` is not honoured under `--train`) — stage `release-held.md` in the run directory and exit `HELD`: nothing moved, and re-running the train after the gate is addressed is the right recovery (for the release block, once a human closes the record or removes the label). The release block is evaluated at Step 1.5, before any review, and re-read at Step 4 (`_shared/release-block.md`). The other two are evaluated at Step 4, and again at Step 5 when the integration branch moved since Step 3 (a blocking delta review, a major arrived commit); Step 5's `integration branch kept moving` stop is the same `HELD`, but its recovery is to pause merges or raise `release-tip-moves`. The fourth — a failed publish hook — can only be observed at Step 6, **after** Step 5 has already merged and tagged, so it is never `HELD`: that outcome asserts nothing landed, and here a tag exists. It is reported as `PARTIAL`, carrying Step 6's own named recovery command (`gh run rerun {databaseId}` under pr-first; the engine's exit-`5` stderr verbatim under local-merge), and Step 7's bookkeeping still runs — the tag landed, so the shipped records did ship. |
| `train (Routine firing)` | The scheduled Routine (`skills/release/routine-template.yml`, #2258) fires `/claude-tweaks:release --train` unattended; this row is what that *firing* may do, distinct from the `train` row above (what `--train` may do whenever invoked). Same ceiling, same two levers: at `unattended` with `release-train: true` a firing may merge the release PR (pr-first) or tag through `bin/release-local.js` (local-merge) — `release/execute.md`'s Step 5 dispatch, never re-derived here — for a minor or patch bump whose Step 3 review came back clean or non-blocking. Without both levers the firing is refused and — no human being present — the release skill stops before its Step 1 with outcome `failed` and the refusal line as its reason (SKILL.md's `## --train semantics`, Refusal): nothing read, nothing moved, and the firing reports it as blocked. It never releases past an open `release-block` record, never lands a major bump, never proceeds past `review: blocking`, and never treats a failed publish hook as clean: the first three are `HELD` with `release-held.md` in the firing's run directory as the only record (no Review Console renders in a firing), the fourth is `PARTIAL` with Step 6's recovery command in the firing's report. |

## Bookkeeping capabilities

The narrow, opt-in, logged, fully reversible bookkeeping behaviors in the table below, resolved by
`bin/lib/issues/autonomy.js`'s `bookkeepingPermissions(ceiling)`:

| Capability | Unlocked at | What it does |
|---|---|---|
| `ledgerNarrowing` | `trusted`+ | `_shared/ledger-format.md`'s Resolve Gate Phase 2 skips the per-item drill for an item whose Phase 1 blocker reason clears the floor (below), auto-selecting `Route to a record -> Keep (backlog)` only. Never `Fix anyway`, `Accept`, `Drop`, or `Defer -> parked` from this drill specifically. |
| `queueWriteAutoFile` | `trusted`+ | `wrap-up/review-console.md` creates a proposed record (from the above, from leftover routing, or from `/reflect`'s tangential-idea routing) directly, instead of waiting for a live per-item approval at the Review Console. Since #623, an auto-filed exhaust proposal is spec-shaped and born-ready **by construction** (`specShapedBody` composition, `_shared/work-record.md`'s born-shaped rows), so `refine-mode.md` Step 3.5's spec-shape gate never flags it back — prevented by construction rather than by chaining `/specify`. |
| `needsDecisionMarker` | `trusted`+ | a headless unit may write a `needs:*` label plus its explanatory comment as its residue channel, with no per-write approval — describing exactly what bare-drain `specify`'s existing `needs:definition` stamp and this record's new `needs:decision` stamp both already do. This documents existing behavior for `needs:definition` as much as it authorizes the new label. The `trusted`+ check reads the *acting unit's own* invocation-context ceiling (the `resolve-policy.js` call each unit's own Preflight already makes) — never a per-record override; there is no such thing as a record with its own ceiling. Prose-governed only — not one of `bookkeepingPermissions()`'s returned keys, since nothing here gates a live `AskUserQuestion` skip the way the other seven rows do. |
| `opsAckAutoAcknowledge` | `unattended` only | `wrap-up/nothing-left-behind.md`, wrap-up's Phase 3 ledger gate — auto-acknowledges every ops item instead of presenting the acknowledgment drill. Held to the higher tier deliberately: this is the one bookkeeping capability that skips acknowledging a post-merge infrastructure follow-up, not just a reversible ledger/queue item. |
| `consoleAutoResolve` | `unattended` only | Zero-click, never zero-render: the Review Console resolves every section (batch table, `M#`, `Q#`, `U#`) per its own defaults with zero `AskUserQuestion` calls, but the FULL console — every table, every row — still renders in the terminal output, with each row pre-stamped `AUTO-RESOLVED` in place of a live decision. Skipping the prompt is not license to skip the render; a silent short-circuit that emits only a summary/prose recap, with none of the console's own rows, is the defect this capability's contract explicitly forbids. Three sanctioned callers: `wrap-up/review-console.md`'s own short-circuit (before a console ever renders), `_shared/console-execution.md`'s reconciler-side executor (for a console already rendered on a PR, when the ceiling is raised or reconciled under a higher tier afterward), and `release/disposition.md`'s Approval section (`/claude-tweaks:release` Step 8's disposition batch table, rows stamped `AUTO-RESOLVED`, executed by that file's own routing table). The first two callers do not share an executor. The **live-session caller**'s zero-click resolution is executed by `bin/console-resolve.js` (#1932) — one process for every staged item, one decisions block, one `console.json`; the skill executes the returned resolutions. The **reconciler-side caller keeps** its own, `bin/lib/reconcile/console-execute.js`, since it acts on a console already rendered on a PR rather than resolving one from scratch. Every can't-tell item of severity medium or higher (the tiebreak's console outcome) resolves by its recommendation (#4679, reversing #3949's file-every-one rule): a `drop` resolves `digested` and its entry is posted to the materiality digest, deduplicated by its `console-finding` marker; every other item resolves `filed` as a `needs-verification` task. Both go through the Queue-writes path — the live-session caller per `wrap-up/review-console.md`'s "Can't-tell filings", the auto-merge short-circuit per `wrap-up/auto-merge-short-circuit.md`'s Can't-tell findings (which refuses the short-circuit instead when this capability is not granted), the reconciler-side caller per `_shared/console-execution.md`'s Execution routing (a finding row, ticked) — a filing deduplicated by `work-fingerprint` against every record, closed ones included (#3949), a digest entry against the digest's own comments. |
| `refineAutoApply` | `unattended` only | Zero-click, never zero-render, the same shape as `consoleAutoResolve`: `backlog/refine-lanes.md`'s batch-confirm `AskUserQuestion` (`<!-- refine-confirm-gate -->`) is skipped entirely, and the whole batch — priority/Related/flag-back/dependency-repair rows and grant rows alike — resolves as "Apply all recommended." The full lane render still happens on every run regardless, with every auto-applied row stamped `[auto-applied]` in place of a live decision. One sanctioned caller: `refine-lanes.md`'s confirm-gate section, checked before that `AskUserQuestion` would otherwise render. Session-scoped only — a human running the same session at a ceiling below `unattended` can reach the equivalent zero-click behavior for later batches by opting into `refine-lanes.md`'s own session-scope override (a live, one-time follow-up question, not this capability, and not persisted past the session). |
| `ledgerRouteRemainder` | `unattended` only | Extends `ledgerNarrowing` — a ledger item whose blocker reason misses the five-category floor also auto-routes to `Route to a record -> Keep (backlog)` (never `Fix anyway`/`Accept`/`Drop`). |
| `ownedUpstreamFiling` | control mode only, any ceiling | Under `control-mode: on`, the Review Console files a wrap-up upstream-feedback item (`U#`) with no per-item approval when its target repo is owned, and holds every other one as a decision fact. `bin/lib/issues/upstream-ownership.js`'s `upstreamFilingRoute` decides, judging the repo `/claude-tweaks:feedback` actually files into (a staged draft's header naming any other repo holds `external`); `bin/console-resolve.js --upstream-route` is its caller at every ceiling (at `unattended` the resolve shape routes in-process first and the per-item call repeats it idempotently, so a console only the reconciler-side executor resolves is routed too). It replaces only the `U#` default: an explicit decline (an unchecked Override item, an unticked PR row) still declines an owned item. `bookkeepingPermissions` returns it from control mode alone, so an explicit `supervised` ceiling still has it. |

None of the bookkeeping capabilities touch `Fix anyway`/`Accept`/`Drop` dispositions, HARD-GATEs, `BLOCKED`/`STOP`
conditions, or merge-conflict resolution — those stay fully human-gated at every tier.

### Orthogonal to the ceiling: the Manifesto's `merge-authorization` lever

`flow/manifesto.md`'s `merge-authorization` lever (#715) is **not** one of the bookkeeping
capabilities above, is **not** gated by the `autonomy` ceiling, and **no ceiling sets it** —
decided at #2734, so the absence is not re-discovered as a gap. It is available at every tier,
`supervised` included, and only a live, per-run human answer sets it: the `/flow`
`pre-authorize-merge` token typed on the invocation, or a Manifesto `confirm`/`hybrid` override —
never `policy.yml` (`flow/manifesto.md`'s Recommendation defaults row).

Why merge stops short of the ceiling when every `unattended` capability above does not:

- **The ceiling is a standing `policy.yml` value; this lever is `policySourceExcluded`.** Every
  capability above resolves reversible bookkeeping — a ledger row, a record filing, an ack. A merge
  is the run's one irreversible terminal action, and a standing default authorizing it is the
  non-interactive auto-grant `_shared/auto-mode-contract.md`'s Merge authorization lever row and
  never-reversible grant-origination entry rule out: a run never authorizes its own merge, and the
  only machine-originated merge grant is `/backlog refine`'s per-record, content-checked,
  double-opt-in `grant-origination-enabled` path.
- **`unattended` already merges what a human authorized.** `consoleAutoResolve` resolves the merge
  half to merge for a record carrying `auto:build` with `auto:merge` or a matured
  `auto:merge-pending`. Deriving
  `pre-authorized` from the ceiling would merge every `auto:build`-only record as well, erasing the
  build/merge grant split and overturning `wrap-up/review-console.md`'s ungranted-member carve-out
  (#1802, #1966), whose premise is that a withheld grant is itself a human decision.
- **The real gap was per-run.** A human running `/flow` in default `auto` who wanted this one run to
  merge had to reopen the whole Manifesto gate with `confirm`; `pre-authorize-merge` answers lever
  13 alone, live, without reopening the rest. A dispatch-bound run ignores the token.

So at `unattended` with `consoleAutoResolve` granted, a run ends with zero clicks either way:
merged when its record carries `auto:build` with `auto:merge` (or a matured
`auto:merge-pending`) or its `/flow` was
invoked with `pre-authorize-merge` (under `integration-model: pr-first`, `_shared/integration-model.md`), and otherwise parked at `pending-review` — never an
`AskUserQuestion` stall; a human present at the end is asked the owed merge once, after the report (`wrap-up/needs-human-merge-ask.md`). Both merge routes still pass `assess-agent-autonomy` `merge-check`.

### Floor rule (ledger narrowing)

`ledgerNarrowing` only narrows an item whose Phase 1 blocker reason matches one of the five
categories — the four `_shared/ledger-format.md`'s Resolve Gate Phase 1 already requires as
legitimate, plus `needs-verification` (#4679), which the Review Console's can't-tell filing stamps:

| Category | `Defer-reason:` value |
|---|---|
| External state | `blocked-external` |
| User product/design decision | `needs-human-decision` |
| Not-yet-built dependency | `blocked-dependency` |
| Scope expansion | `genuinely-larger` |
| Bounded verification task | `needs-verification` |

Implemented by `bin/lib/issues/autonomy.js`'s `clearsFloor(blockerReason)`, which since #696
resolves a structured `Defer-reason:` value only — an exact `DEFER_REASONS` member — never
free prose. Anything else — including an ambiguous or unrecognized reason — fails closed: ask,
exactly as if the capability were locked for that one item.

### Restricted-disposition rule

`ledgerNarrowing` only ever authorizes routing to a new **backlog** record (no `parked` stage, no
trigger to invent) from the ledger drill. Leftover routing is different: it follows whatever
disposition (`backlog` or `parked`) its own existing `leftover-default` auto-mode policy already
decided — this capability only changes whether *creating* that record needs a click, never which
disposition auto-mode policy already picked.

### Review-auto-apply-ceiling ceiling-conditional default

At the `unattended` ceiling, `review-auto-apply-ceiling`'s skill default is `medium` instead of the
project-wide `low` (see `_shared/policy-schema.md`'s lever row). An explicit CLI arg, run config, or
project-policy value still wins under the standard precedence chain (`_shared/auto-mode-contract.md`)
— the ceiling only moves the *default*, it never overrides a stated choice.

Two sites read the ceiling to compute this default, and they must stay in lockstep (refs #566):
`skills/flow/manifesto.md`'s Recommendation-defaults row computes it into every piped run's
`config.yml` (which resolves as `source: run-config` downstream), and
`skills/review/step3-routing.md`'s `source: default` branch computes it for a run directory whose
`config.yml` never set the lever (not `skills/review/SKILL.md`, which never mentions this lever). A
flat value at either site silently defeats the other — the manifesto row's own rationale spells out
the failure shape.

## Ceiling, not level

> `autonomy: supervised | trusted | unattended` caps what earned trust is *allowed* to unlock.
> Evidence moves the level; policy caps it. A class that has proven itself still cannot exceed the
> configured ceiling, and lowering the ceiling revokes immediately without destroying history.

The lever does not replace the existing policy levers and does not absorb them — it constrains
them. Nothing here loosens a floor that `_shared/auto-mode-contract.md` already sets.

## Precedence

Same resolution order as every other lever, implemented by `resolveCeiling`:

1. Explicit CLI arg
2. `config.yml` (this run's Manifesto answer)
3. `.claude-tweaks/policy.yml` project default
4. `control-mode: on` (`policy.yml` only — `control-mode` is `policyOnly`, a run's `config.yml` is not read for it) → `unattended`
5. Skill default: `supervised`

An unrecognized value at any level is **skipped, not honored and not thrown on** — resolution
continues to the next source, so a typo lands on whatever the next source says and in the worst
case on `supervised`. Matching is exact and case-sensitive: `Trusted` is not `trusted`, and
resolves to the default rather than to the tier it resembles.

`console-resolve.js --run <dir> --ceiling` is the query for the resolved tier. An invalid `autonomy` value suppresses rung 4 and resolves `supervised`, reported as `source invalid-autonomy`.

## Control mode (#4620)

**Composition.** `control-mode: on` implies the `unattended` capability set through `effectiveCeiling`, which composes it below any explicit `autonomy`. An explicit value wins and `--ceiling` reports `source explicit`. `bookkeepingPermissions(null, { controlMode: true })` is that set plus one capability, `ownedUpstreamFiling`, which no ceiling grants without control mode and control mode grants at every ceiling. The run reads it as `ceiling {tier} consoleAutoResolve {true|false} control-mode {on|off} source {...}`, and an unreadable policy exits 3.

**Hold over `unattended`.** Under control mode a `U#` files only when `upstreamFilingRoute` says `file`; any other target is held at every ceiling, `unattended` included, overriding `consoleAutoResolve`'s file-unconditionally `U#` stance, and an explicit check never files a held item. Outside control mode that stance is unchanged.

**Carry route.** Every item the console would leave `pending`, `keep-staged` or `refused` resolves `carried` and becomes a `decision` fact in `{run-dir}/packet-facts/decisions.json` (`_shared/acceptance-packet.md`'s Decision facts). Can't-tell items still file.

**Residue terminal states.** Each leftover ends in one of four. `resolved`. `filed`: a spec-shaped record with a valid `Defer-reason:`, authorized by `queueWriteAutoFile`. `digested`: a digest verdict (any rule in `_shared/materiality-floor.md`'s digest-label table), so the ledger row is `accepted` and names the digest. `carried`: the row is `deferred` and names the fact id, written only after `console-resolve.js --converge` has written that fact. A failed carry exits 6 and is a failure card naming the item.

**Memory writes.** They go through `console-resolve.js --memory-write` with a logged path, the prior sha256 and a reversible whole-file diff.

**HARD-GATEs.** Every HARD-GATE in `_shared/auto-mode-contract.md`'s "What `auto` does NOT silence" table, its merge-conflict resolution row included, still stops a control-mode run; the stop is reported with `flow/failure-cards.md`'s Generic gate failure card, never as a question. Nothing in the carry route or residue convergence applies to a HARD-GATE.

## Floor rule

A class earns nothing unless `permittedGrants` says so, which requires **all** of:

- The class's `kind` is one `bin/lib/issues/autonomy.js` recognizes as a class at all — `producer`,
  `side-effect`, or `human`. This is an allowlist, so any kind it has not been taught denies.
  `unstructured` is `provenance.js` reporting it could not reduce those records to a class;
  a bucket whose only shared property is that nobody knows what is in it has no coherent class to
  earn trust for, and `trust.js` pins its verdict independently so neither module can open it alone.
- The class is **agent-filed** — `producer` or `side-effect`. `human` is a real class and grades
  normally in the table, but born-`ready` authorizes an *agent's* filing, and a human-filed class
  has no agent filing to authorize; granting on it would license agent filings from evidence that
  humans generated. This is the load-bearing half of the check rather than a corner case:
  `human:human` is this repo's largest provenance and the first that will clear both floors.
- The class's verdict is `clean`. That in turn requires `total >= MIN_SAMPLES`, **and**
  `dispositioned >= MIN_VERDICTS` — a floor counted on real outcome evidence (an acceptance
  disposition, or a merged-and-unreverted operational close), not on how many records the class has
  closed — **and** no `changes-requested`, no negative evidence, and a corrective follow-up rate
  within `trust-follow-up-rate-max-percent`. A `mixed` verdict earns
  nothing; neither does `insufficient-evidence`.

Read `_shared/trust-table.md` for what those columns mean and for the Coverage figure that says
whether a verdict can be believed. A `clean` verdict at low coverage and one at high coverage are
different claims.

**The floor rule above governs born-`ready` and born-authorized. It does not govern the initiative
budget**, which is gated on the ceiling alone plus its own caps. That is deliberate, and it is the
first asymmetry under this lever, so it is stated here rather than left to be inferred:

`permittedGrants` asks *"has this class of agent-filed record proved itself?"* — a question only
history can answer, because the thing being authorized is a **judgment** (this record is
well-shaped) that nothing else checks. An initiative fix has **no class at all**: it is not a filed
record, it has no provenance, and it never appears in the trust table. Keying it on the provenance
of whatever record the run happens to be for would import a verdict about filing quality into a
decision about reference repair — two unrelated questions, which is the `[IL-101]` mistake in a new
place.

Its safety comes from somewhere else entirely: the change is mechanically verifiable (the old
target is gone, the new one exists), capped in count, files, and lines, causally tied to the run's
own diff, excluded from tests and merge-sensitive paths, committed separately, and reverted with
one `git revert`. Those caps are the gate. **Do not "fix" this by adding a trust-verdict
requirement** — no cell would ever satisfy it, since an unfiled repair generates no record and
therefore no verdict, and the budget would ship permanently inert.

### Reading the result

`permittedGrants` returns one `{ granted, reason }` object per grant, under `grants.bornReady` and
`grants.bornAuthorized`. A withheld grant's `reason` is always non-empty; a *partially* granted
result (`bornReady` granted, `bornAuthorized` still withheld) leaves the granted grant's `reason`
empty — render nothing rather than a placeholder. The one case where a *granted* grant's `reason`
is non-empty is the full grant (both `bornReady` and `bornAuthorized` granted): both carry the same
positive rationale text, since nothing else would explain *why* once `#666` removed the flat
top-level `reason` key that used to carry it (refs #647 for why the per-grant shape exists at all:
the old flat `reason` was a single string covering both decisions, so a *granted* `bornReady` could
carry the withheld `bornAuthorized`'s denial text).

## Why born-authorized is gated separately

`trusted`'s born-`ready` and `unattended`'s born-authorized differ in kind, not degree.

`ready` asserts a record is **spec-shaped**. It gets the record into a worklist; it authorizes
nothing, and `_shared/work-record.md`'s "labels are projection, not truth" rule means the gate
re-derives shape from the body before granting anyway. A wrongly-born-`ready` record costs a human
one flag-back.

`auto:build` **is** the authorization. Originating one from machinery contradicts the standing
invariant in `_shared/work-record.md`'s Grant semantics — that `auto:*` labels are only ever added
by an interactive human session — and that invariant is not theoretical: it was written after a
real run treated a low-risk, well-scoped, `ready` record as license to run a full build-to-close
lifecycle on its own judgment. An eval scenario was written because of that incident, though what
it could actually assert was narrower — the grant path was untestable in its sandbox (no live
`gh`, network blocked), so it pinned the `local-files` boundary rather than the grant invariant
itself; `docs/decisions/0036-evals-harness-and-benchmark-workflow-deleted.md` removed it. The
incident is the evidence.

So reaching the top tier is **not by itself** an amendment of that invariant. Machine-originated
grants need a second, explicit opt-in beyond setting `autonomy: unattended`
(`grantOriginationEnabled` in `permittedGrants`, set via the `grant-origination-enabled` key in
`policy.yml` — `_shared/policy-schema.md`). **`false` by default**, so a repo that has not opted in
gets exactly the pre-#269 behavior: the tier is defined so the ceiling is complete, and the grant
path behind it stays shut until a human amends that invariant deliberately, in `policy.yml`, rather
than as a side effect of raising a dial. `/claude-tweaks:backlog refine`'s headless posture
(`skills/backlog/refine-headless.md`, reached via `--source routine|sweep` or the deprecated
`grant` alias) is the one path that reads the opt-in and acts on it — it is
machinery, but it originates nothing on its own judgment: both keys are a human's deliberate
project-level configuration, and the posture's own gate chain (`bin/lib/issues/grant-gate.js`) still
requires a clean per-class trust verdict, agent-filed origin, a content-aware `grant-check` clear,
and no floor trip before a single grant is written.

## Logging

One `decisions.md` entry per ceiling-authorized action, in the shape every other auto-decision
uses:

```
AUTO {time} — {what}. Reason: {policy-source}. Reversibility: high.
```

Examples:

```
AUTO 15:04:22 — Filed #212 and chained /claude-tweaks:specify --chained shaping — born-ready (class producer:capture/elevated, verdict clean, ceiling trusted). Reversibility: high.
AUTO 15:06:03 — Ledger Phase 2: item #3 auto-routed to backlog (defer-reason: needs-human-decision). Reversibility: high.
AUTO 15:06:04 — Queue write: created record "Add OAuth refresh edge case" (parked, trigger: /auth provider docs land). Reversibility: high.
AUTO 15:06:05 — Ops acknowledgment: 2 items auto-acknowledged, staged for filing. Reversibility: high.
```

A ceiling-authorized action with no log entry is forbidden, exactly as for every other auto-resolved
decision — silent automation without an audit trail is the one thing `auto` never permits.

## Notification (bookkeeping capabilities)

One consolidated `PushNotification` per run, sent at the same point the existing auto-merge fast
lane sends its FYI (see `wrap-up/review-console.md`'s auto-merge short-circuit) — not one
notification per item. Summarize every action the bookkeeping capabilities resolved in the
run.

## Error handling (bookkeeping capabilities)

Every failure path fails toward asking, not toward silence:

- Record creation fails (`gh issue create` / `local-store.js` error) — leave the proposal
  staged, log the failure, let it render as a normal Queue write at the console.
- `PushNotification` fails or isn't configured — non-blocking; `decisions.md` and the Wrap-Up
  summary remain the durable record.
- Floor check is ambiguous — fails closed, ask exactly as if the capability were locked.
