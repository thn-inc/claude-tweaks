---
name: dispatch
description: "Use to select and dispatch authorized GitHub records to /flow — the gate-to-executor queue consumer. Drain (--budget) or #N direct. Keywords - dispatch, queue, claim, auto:build, auto:merge, bot:in-progress, bot:blocked, bot:parked, autonomous build, routine."
argument-hint: "[#N[,#M...]] [--budget <n|all>] [--priority high|medium|low] [--settle-parked] [close-out [#N[,#M...]]] [resume #N]"
---

# Dispatch — the Queue Consumer

The thin protocol wrapper between the authorization gate and the executor: select → mint run dir → invoke /flow (claims + executes) → settle. Sits outside the main brainstorm-to-build chain, downstream of the gate:

```
capture / code-health / harness-health / journey-health / docs-health / ci-health   (file records)
                              │
                              v
                /claude-tweaks:specify   (shapes to ready)
                              │
                              v
                  /claude-tweaks:backlog refine   (grants auto:build / auto:merge)
                              │
                              v
              [ /claude-tweaks:dispatch ]   <- utility (no fixed lifecycle position)
                              │
                              v
          /claude-tweaks:flow #{n}[,#{m}...]   (claims whole group, executes)
                              │
                              v
                    close-via-merge   (record closes)
```

## When to Use

- Something is already authorized (`auto:build`, optionally `+ auto:merge`) and you want to build it now — run bare `/dispatch` to drain up to `--budget` authorized groups headlessly, or `/dispatch #N` for a specific record.
- A scheduled Routine fires bare `/claude-tweaks:dispatch --budget 1` for a single, deterministic unit of headless work on a cadence.
- A prior dispatched build failed and you want the retry/ceiling bookkeeping to run — this happens automatically inside the Settle step (Step 6), not as a separate invocation.

Not for: granting authorization (`/claude-tweaks:backlog refine`'s job), deriving a spec, or building anything yourself. Dispatch only ever mints, hands off to `/claude-tweaks:flow` (which claims), and settles the result.

**Drain, without a console (refs #1492).** Bare `/dispatch` is the drain: it repeats single-group dispatch up to `--budget` times instead of a human picking a batch. Each group still dispatches and reports on its own (Step 5, Reporting) — no console aggregate (history: `design-notes.md`).

## Input

`$ARGUMENTS`:

| Argument | Behavior |
|---|---|
| *(none)* | Bare — headless drain: repeat the select-and-dispatch procedure (Step 3's ranking + Steps 4-6) over ranked authorized groups until `--budget <n\|all>` groups have been attempted or the ranked set is empty. Each iteration re-fetches the authorized queue fresh (Step 2) — dispatched groups leave it by claim, a Settle-failed group's records carry `bot:blocked`/claim markers, and a group parked by the merge-verification gate carries `bot:parked` (grants intact) — either way it is never re-selected, while still counting as one attempted budget unit. **No `AskUserQuestion` fires, full stop — not for a detected repo-wide infra outage** (#2365, see the Repo-wide infra outage stop paragraph below), **and not for queue size, an unusually large `--budget`, or any other reason this table doesn't name** (#2424): a bare invocation drains immediately, identically to a headless firing, whether a human is present or not. If you are about to render one anyway, that is not a judgment call this table left open — stop and re-read this row instead. |
| `next` (deprecated alias) | Deprecated alias for `--budget 1` — identical effect (one group selected by priority-then-age ranking), one warn-tier notice. Removal condition: `deprecated-aliases.md`. |
| `#N` | Direct — select + dispatch record `#N`'s group (the record itself, or the fast-lane bundle it was folded into) |
| `#N,#M,...` | Explicit list — select + dispatch each named record's group (the record itself, or the bundle it rides in), deduplicated; skips ranking/selection entirely since the set is already named |
| `--budget <n\|all>` (modifier) | Suffix bare drain only — per-firing override of `dispatch-batch-size` (canonical `n`/`all` semantics: `_shared/record-batch-input.md`'s `--budget` section). Combined with `next`/`#N,#M,...`: **rejected** (bare-drain-only; `next` already means `--budget 1`). Highest-precedence per `_shared/auto-mode-card.md`. |
| `--batch-size <n>` (deprecated alias) | Deprecated alias for `--budget <n>` — same effect, one warn-tier notice. Removal condition: `deprecated-aliases.md`. The old suffix `#N,#M,...` use is no longer accepted — rejected like `--budget` on an explicit list; explicit-list firings are capped by `dispatch-batch-size` alone. |
| `--concurrent <n>` (deprecated alias) | Two-hop deprecated alias for `--batch-size <n>` — same effect, one warn-tier notice. Removal condition: `deprecated-aliases.md`. |
| `--priority <high\|medium\|low>` (modifier) | Suffix bare drain (or its deprecated `next` alias) — restrict the candidate pool's representative-member band before ranking/selection runs (Step 3's ranking definition). Lets multiple differently-scheduled Routines each own a distinct slice of the queue. No effect on `#N`/`#N,#M,...`, which select by explicit name, not ranking. |
| `--settle-parked` (standalone form) | Batch-review every open `bot:parked` PR in one pass and let a human pick which subset to resume — human-present only, never invoked by a scheduled Routine (same posture as `backlog refine --reset-breaker`). **Mutually exclusive** with a ref (`#N`/`#N,#M,...`) or `--budget` — reject the combination with a one-line notice and perform no fetch. Read `settle-parked.md` in this skill's directory for the full fetch/freshness-probe/batch-confirm/sequential-resume procedure. |
| `close-out [#N[,#M,...]]` | A distinct mode, not a selection form for Steps 2-6 — closes out an already-`pending-review` PR (re-verify CI, convert draft to ready, detect staleness and offer a re-verified update, merge on confirmed approval, optional deploy) rather than selecting new work to build. Read `close-out.md` in this skill's directory and follow it in full; nothing else in this file applies once `close-out` is present. |
| `resume #N` | A distinct mode, like `close-out` — restarts a dispatched build that stalled before the test gate on its own still-open draft PR. Read `resume.md` in this skill's directory and follow it in full; Steps 2-3 (queue pull, selection) do not apply — the record is dispatched alone. |

**Repo-wide infra outage stop (#2365).** `settle-and-merge.md` Step 6 point 3 classifies each Settle failure as `correctness`/`ambiguous`/`transient` via `assess-agent-autonomy`'s `failure-check` mode, where `transient` means "infrastructure failure, not this record's fault." When **two or more groups in the same drain firing** land a `transient` classification — that repetition, not one transient failure, which that step already handles by preserving `auto:merge`/`auto:merge-pending` — stop the remaining drain immediately (attempt no further groups against `--budget`) and report the halt, never asking (the Input table's no-ask rule has no carve-out, not even here), in this firing's own end-of-run output naming which groups hit it and each one's `assess-agent-autonomy` rationale. Why it reuses Settle's classification: `design-notes.md`.

**Claim permission stop (#4899).** A group's call reporting `ISSUE #{n}: failed:claim-permission-denied` (`claim-targets.js` exit 7) stops the firing in every selection form, because every group uses the same token: attempt no further group, and report the record, the stop, and any named records after it as not attempted and unclaimed.

**Render-failure stop (#5255).** A `dispatch-prompt.js` non-zero exit for any call (`two-call-gate.md` §2) stops the firing in every selection form once that group's cleanup call returns: attempt no further group, and report the record, the stop, and any named records after it as not attempted (`reporting.md`). A headless firing (one that passes `--headless`, `task-prompt.md`) also sends one `PushNotification` naming the record and the stderr line. A denied-twice call is not this stop. Why: `design-notes.md`.

## Settle Parked

`--settle-parked` skips the rest of this file's Preflight/Workflow (queue
pull, ranking, group claiming, minting) and instead follows `settle-parked.md`
in this skill's directory end to end. Read that file now if
`--settle-parked` is the resolved form.

## Preflight

> The local-files stop paragraph below follows the canonical pattern in `_shared/local-files-preflight-stop.md` — do not weaken its enumeration, no-exception clause, or auto-mode disclaimer when editing.

Read the project's `work-backend` config key (per `_shared/work-record-config.md`, the key table's canonical home). **`work-backend: local-files`** — report that headless dispatch is github-issues only (GitHub's RBAC + atomic content writes are the mechanism this protocol depends on, not a policy choice) and **stop this turn completely**: do not invoke `/claude-tweaks:flow`, `/claude-tweaks:build`, or any other skill; do not claim, write, edit, or create any file; do not run any build, test, or git-committing command. Tell the user they can run `/claude-tweaks:flow` or `/claude-tweaks:build` manually against a chosen record if they want that work done — this is information for the user to act on, never an instruction for you to act on yourself. This holds with no exception when no interactive human is present to receive it, including a Routine-fired bare drain (or its deprecated `next` alias) (see Input table above): the absence of a human to hand this off to is not license to do the work in their place — it means the claim mechanism this protocol depends on is unavailable, so the correct behavior is to stop, not proceed. **This stop is also not superseded by this project's own documented auto-mode or hands-off-pipeline conventions elsewhere in CLAUDE.md** (e.g. `/claude-tweaks:flow` defaulting to `auto`, "skills MUST NOT invent new mid-flow stops"): those conventions govern behavior within a pipeline run that has already been authorized to proceed — they say nothing about whether this Preflight may authorize new work in the first place, which under `local-files` it explicitly cannot. A record that looks low-risk, well-scoped, or "ready" is not an exception. Only `work-backend: github-issues` proceeds past this point.

**Headless self-report (bare drain, incl. `next`).** Bare drain fires unattended — the unit a scheduled Routine fires with nobody present to read a stop message (see the Input table above). Before stopping on any Preflight failure (the `work-backend` checks above, or the Detection Ladder below), such a firing files a durable GitHub trace instead: read `_shared/headless-self-report.md` and follow it (caller = `dispatch`), then stop. It never softens the stop — it only leaves a record of it, deduplicated against any existing open report so repeated firings don't re-file.

Skip this entirely for the explicit `#N` / `#N,#M,...` forms — no Routine fires them, so they just report the failing check and stop; self-filing is bare-drain/`next`-only.

Before any `gh`/MCP command, run the Detection Ladder from `_shared/forge-detection.md` (checks 1-3:
GitHub remote exists, `gh` CLI installed, `gh` authenticated + repo reachable). Check 1 and
check 3 (evaluated against whichever transport check 2 selects) stay hard gates — there is no
meaningful degraded mode for a skill whose entire purpose is writing GitHub state. Check 2 no
longer gates on its own, nor does
a `gh`-present check 3 failure matching the GraphQL-blocked signature (`GitHub GraphQL is not
available`) — both route to the GitHub MCP path documented in `mcp-transport.md` in this skill's
directory (and, for Settle and the Auto-merge gate, in `settle-and-merge.md`), verified
end-to-end against a live cloud Routine run; any other check 3 failure hard-stops. Report
the specific failing check and stop for any real failure (headless self-report above still
applies for bare drain, incl. `next`).

**MCP transport details.** On either MCP route, read `mcp-transport.md` in this skill's directory
before any GitHub call: it carries check 3's own MCP equivalent (a bounded `list_issues` probe) and the MCP form of every `gh` call site in this
file.

## Workflow

### Step 1: Resolve this firing's run id

Resolve this firing's `$RUN_ID` once, before Step 2, via the standalone-auto run-dir resolution in `_shared/run-dir-resolution.md` (dispatch is on the allowlist) — `$RUN_ID` is that run directory's basename (e.g. `2026-07-14T140322-dispatch-standalone`). This value scopes only this firing's own `decisions.md` (queue pull, selection, per-group minting log) — it is never a claim's `runId` and never passed to a Task call. Each *group's* claim identity is a separate value, minted per group in Step 4 (`$GROUP_RUN_ID`) and passed to both of that group's Task calls as `PIPELINE_RUN_DIR` (a Task agent inherits no shell variables). Step 6's ownership check (`claim.runId === basename($PIPELINE_RUN_DIR)`) — performed inside whichever of that group's two Task calls handles its terminal outcome (the first call on a `build,test` failure, the second on every path that reaches wrap-up), never in this thread — compares against that group's own minted directory, not this firing's `$RUN_ID`.

**Note which resolution step actually fired (#2430)** — Step 3's drain-termination cleanup below needs it. `run-dir-resolution.md`'s "Most-recent matching directory" step (step 2 of its Resolution order) can land this firing on an already-existing standalone directory — one a still-running sibling session minted and still owns — before ever reaching the "Standalone auto fallback" step (step 4) that actually creates a fresh one. Remember, for the rest of this firing, whether `$RUN_ID` was **minted** (step 4 ran: the directory did not exist before this firing created it) or **adopted** (step 2 ran: the directory already existed).

**Every exit runs the close-out.** When `$RUN_ID` was **minted**, every exit after it closes that directory with `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" close-run --run "$RUN_ID"` — zero eligible groups, the repo-wide infra-outage stop, the Claim permission stop, a queue-pull stop (exit 4), the Render-failure stop, every `#N`/`#N,#M` stop or completion, and bare-drain loop termination (whose Step 3 bullet stays as that exit's instance). A dispatch directory records no owning session, so session end never marks it `interrupted`: left alone, it stays `active`. An **adopted** directory is never closed — report the skip line Step 3's bullet names instead.

### Step 2: Pull the authorized queue and group per record

First action, before the pool is read: `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" reconcile --json` — converges the main checkout toward origin (`bin/lib/reconcile`, #407) so the queue pull below reads already-current state instead of racing a stale mirror. `--json` is required (`queue-pull-notes.md`'s Reconcile call). Use an explicit, generous timeout (150000ms+) — an unscoped sweep once took ~2 min, backgrounding and stranding a firing (#1543). Stays unscoped (no `--checks`): narrowing risks skipping a check queue-pull needs. Log the JSON result to `decisions.md`. When the result's `console.ready` array is non-empty, follow `_shared/console-execution.md` for each entry before continuing to the queue pull.

Common to every selection form — group membership must be computed over the full current pool *before* anything is claimed (per `_shared/issue-claims.md`'s group-claim rule: group membership is computed over **unclaimed** records only, so two racing firings converge on the same winner instead of splitting a group between them).

The queue: **open + `auto:build` + no `bot:*` + no open `Blocked by #N` dependency + no open linked PR (#1224) + not already shipped by a `strong`-tier merged-PR mention (#1984) + no `unlanded`/`hollow` out-of-run blocker or malformed blocker declaration (#4792) + not left to the script job (`driver-lane`, #6119) + not left to the engine (`engine-small`, #6395) + unclaimed**. Dispatch never adds `auto:build`, `auto:merge`, or `ready` (the Auto-merge gate's promotion of an already-existing `auto:merge-pending` to `auto:merge` is maturation of a grant already present, not origination — see `settle-and-merge.md`) — see Anti-Patterns.

**False-positive posture (#1984).** A record whose full deliverable set is already shipped, but
whose resolving PR never carried a closing keyword, can only be excluded here when a **merged**
PR both mentions it AND either matches its title (Jaccard token similarity) or touches every path
in its own `### Key Files` — two independent signals, never one alone. That exclusion costs one
human approval (the staged Close proposal the queue pull stages, never an autonomous
close) — it is never silent and it never removes a candidate from `dispatch-groups.json` without
also naming the reason in this run's session-scoped `dispatch-exclusions.json` (`reason:
'shipped'`, `bin/lib/dispatch/exclusions.js`). A mention from a PR
opened before the record was created never counts (#4314): a record filed during a PR's build
is that PR's follow-up, not its target. A mention whose PR merged before the record's latest claim release rates `weak` at most (#4432): a run saw that merge and left the record open. Any release after the merge downgrades, whatever its reason (a shaping-only release, or the wrap-up release of a run whose own merge left the record open): the safe direction, since the build's already-shipped exit still catches a truly shipped record. A record shaped to `ready` or granted `auto:build` after the mentioning PR merged also rates that mention `weak` at most (#5722), whoever added the label: someone saw that merge and kept the record open; a missing or unreadable label time never downgrades. A `weak`-tier mention (the base signal alone, or any mention that predates the latest claim release or the latest `ready`/`auto:build` labeling) never blocks: the record stays fully eligible, with the mention carried forward as
build-time context. The residual false negative — a resolving PR that never mentions the record at
all, by number or otherwise, or one already open at filing that only says "refs #N" — is accepted:
there is no signal left to detect it from, and dispatch still discovers it at build time.

When Preflight took the MCP path (`gh` absent or GraphQL-blocked), write the inputs `mcp-transport.md` Step 2 names and run its `--transport files` call (every input flag). Otherwise run `node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --transport gh`. The `#N` forms add `--named <the numbers> --run "$RUN_ID"`. Either writes this run's session-scoped `dispatch-groups.json` (`_shared/session-tmp-root.md`), which every selection form below reads, plus `dispatch-exclusions.json` and the report files. Exit 2 (no `gh`): take the `files` path. Exit 4 (the pull stopped): stop the firing, quoting the stop line and, when it says `see error above`, the cause line(s) above it; Step 1's close-out runs. Exit 1 is a malformed call: fix it and re-run. Any other non-zero exit: stop as for exit 4. On a `--limit`-cap Warning, see `queue-pull-notes.md`.

The `bot:*` filter here is the cheap label-based pre-filter — labels are projection, not truth (`_shared/work-record.md`). The authoritative unclaimed check is `/claude-tweaks:flow`'s Step 2.8 atomic 201/422 claim attempt (`flow/claim-targets.md`). A group of size 1 is a **singleton**; size 2+ is a **bundle** — both dispatch the same way in Step 5, with a different `/claude-tweaks:flow` invocation shape only.

### Step 2.5: Answered resumes (bare form only)

Bare drain only: the `#N`, `#N,#M,...`, `close-out` and `resume` forms never run it. Read `answered-resumes.md` in this skill's directory and follow it: it resumes each `needs:answer` record a trusted human has answered, oldest question first, and each resumed record spends one `--budget` unit. The rest of `{budget}` goes to Step 3.

### Step 3: Select

**Self-check before any `AskUserQuestion` in this step (#2424).** Every stop this step and Step 2
render is named explicitly above and below — the exclusion/warning reports (informational, never
a gate), the Zero eligible groups case, and the Repo-wide infra outage stop. If you are about to
render an `AskUserQuestion` for anything else — confirming scope on a large queue, asking whether
to drain fully or start smaller, or any other reason not named in this file — stop: that is not a
documented case, and for a bare invocation specifically it is forbidden outright (Input table
above), human present or not. Re-read this file's Input table for the invocation form actually
given before rendering one.

**Zero eligible groups (all forms).** Step 2's `groups` array can legitimately be empty. This is not an error: report "nothing eligible this firing" and stop before Step 4 (Step 1's close-out still runs — the drain bullet below skips only the rest of Step 3, not that close) — do not proceed with a `null` pick (the ranking's `null` in this run's session-scoped `dispatch-next-pick.json`). A headless drain (or `next`) firing with no eligible groups is a cheap no-op, per `routine-template.yml`'s own notes — report nothing and exit cleanly, no self-report, no `PushNotification`.

**Blocked-exclusion report (refs #1101).** See `blocked-exclusion-report.md`, this skill's directory (same convention as the Open-PR exclusion report below; not a gate — the queue pull already excluded it).

**Not-spec-shaped exclusion report (refs #2829).** See `not-spec-shaped-exclusion-report.md`, this skill's directory (same non-gating convention as the reports above; no bypass, unlike Oversized) — runs first, ahead of Open-PR/Shipped-candidate below.

**Open-PR exclusion report (refs #1224).** See `open-pr-exclusion-report.md`, this skill's directory (same convention as the Blocked-exclusion report above; not a gate — the queue pull already excluded it).

**Shipped-candidate exclusion report (refs #1984).** Read this run's session-scoped
`dispatch-exclusions.json` (`bin/lib/dispatch/exclusions.js`'s `readExclusions`), filtered to `reason: 'shipped'` entries (`records: [number], detail: {pr,
signals}` each). Non-empty: render one line per entry — `#{number} excluded — already shipped by
merged PR #{pr} ({signals}); a Close proposal is staged in this firing's run dir for approval.` —
same convention as the reports above.

**Oversized-group report (refs #1228).** See `oversized-group-report.md`, this skill's directory (groups over the size guard stay selectable via `#N`/`#N,#M,...`; not a gate).

**Neighbour-in-flight report (refs #3278).** See `neighbour-in-flight-report.md`, this skill's directory (bare drain skips the record this firing; `#N`/`#N,#M,...` print the line and still dispatch).

**Driver-lane report (refs #6119).** See `driver-lane-report.md`, this skill's directory (bare drain skips the record under `express-driver-runner: script`; `#N`/`#N,#M,...` still dispatch it).

**Cross-PR root-cause overlap report (refs #1579).** See `cross-pr-overlap-report.md`, this skill's directory (warning only, never a gate).

**Near-duplicate candidate warning (refs #1944).** The queue pull logs one `AUTO — dispatch:
near-duplicate candidates across groups: #A / #B ({signals})` line per near-duplicate pair in
*different* groups. A weak pair only warns; a strong pair (`isStrongNearDuplicate`, #3520) is a
neighbour in the neighbour-in-flight guard, so a drain defers the later record while the
partner's claim is live, and persists to `dispatch-near-dup-pairs.json` for an explicit list's
predicted-conflict line and the drain-PR checks (`near-duplicate-pairs.md`, this skill's directory).

**Bare (drain)** `/dispatch` — headless, no `AskUserQuestion` (skip this and the rest of Step 3 if the zero-groups case above applies). Resolve `{budget}`: `--budget <n|all>` if present (or its deprecated `--batch-size <n>`/`--concurrent <n>` aliases, each with its own notice), else `dispatch-batch-size` (or its deprecated `dispatch-pick-max-concurrent` key, same notice) — CLI arg beats project policy per `_shared/auto-mode-card.md`. `n` = attempt count; `all` drains to empty. `--budget` + `next`/`#N,#M,...`: **rejected with one notice** (bare-drain-only; `next` already means `--budget 1`).

Loop: run the `next` ranking below (`node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>]` as `next` gives it; oversized, neighbour-in-flight, driver-lane, engine-small, and this-firing-excluded groups excluded via the unified `dispatch-exclusions.json` — maintain per `firing-exclusion.md`, this skill's dir; a non-zero exit stops the firing, quoting its stderr line, never a `null` pick) → dispatch the pick through Steps 4-6 → re-run Step 2's queue pull → repeat until `{budget}` attempts (counting the answered resumes), a queue-pull/`--rank` stop, the ranking returns `null`, or a Claim permission stop or Render-failure stop ends the firing. Report each iteration as it completes, plus a final line naming groups still eligible but undispatched at budget exhaustion.

**At loop termination (`{budget}` attempts spent, the ranking returns `null`, or a Claim permission stop, Render-failure stop or queue-pull/`--rank` stop), close this firing's own bookkeeping (#2430)** — logged, non-interactive, never an `AskUserQuestion` (`CLAUDE.md`'s Auto-Mode Contract):

- **When `express-lane` resolves `true`**, first run `node "${CLAUDE_PLUGIN_ROOT}/bin/express-lane.js" samples` and dispatch `express-prompt.md`'s review call per sampled PR, sequentially.
- **If Step 1 minted `$RUN_ID`** (never if it adopted an existing directory — see Step 1's note): `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" close-run --run "$RUN_ID"`. An adopted directory is left alone and the skip is reported in this firing's own end-of-run output — `run dir {basename} adopted from a prior run, not closed by this firing` — since closing it would end a sibling session's own run enforcement and event logging mid-flight.
- **Either way**, run `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" reconcile --checks mirror,release,archive,reap,ledger-residue` a second time. Scoped (#3026) to the checks this step needs, in order mirror → release → post-merge → archive → ledger-residue → reap (`post-merge` is not passed: `archive` pulls it in ahead of itself): an explicit `--checks` subset is never cut short by the hot-path budget, which the unscoped pass is (it defers `archive-branches`, `remote-prune`, `ledger-residue` and `plan-refs` to the background pass, #4032); `mirror` stays in: without its narrow fetch `archive` skips an asynchronously merged PR as `local-behind-merge`. This firing's dispatched groups may have merged PRs by drain end; their worktrees should be reaped now rather than left for a future session's SessionStart hook to discover. Use the same generous timeout as Step 2's call. Log the result to `decisions.md`, as Step 2's call does. When `ledger-residue` opens a removal PR and `housekeeping-auto-merge` resolves `true`, follow `tidy/step-7-5-worktree-always.md`'s **Arm now** on it; otherwise report its number, and a kept ledger's reason.

**`next` (deprecated alias for `--budget 1`)** — one warn-tier notice (removal condition: `deprecated-aliases.md`); no human decision. Pick exactly ONE group by this ordering: `priority:high` > `priority:medium` > `priority:low` > unprioritized, oldest-first within each band — **a group's rank is its highest-priority (then oldest) member**, taken as its representative. `--priority <band>` (Input table above), when present, filters to matching-band representatives before ranking. Also excludes oversized groups (#1228) outright — a headless firing can't see that report, so this ranking must never auto-select one. Run `node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>]`, omitting `--priority` when no band is set; it writes the pick (or `null`) to `dispatch-next-pick.json`. A non-zero exit (4: `dispatch-groups.json` missing or malformed) is never a `null` pick: stop the firing, quoting its stderr line; Step 1's close-out runs.

**`#N`** — direct. A record outside the `auto:build` pool gets the line Step 2 printed for it (`queue-pull-notes.md`'s Typed command section), and stops unless that line admitted it. Fetch issue `#N`, confirm it carries no `bot:*` label (re-verify against Step 2's live queue); if it doesn't qualify, report why (already claimed, or blocked) and stop. A record that clears those checks but is absent from Step 2's `dispatch-groups.json` was dropped by a removing exclusion in the queue pull: report its reason from this run's `dispatch-exclusions.json` by name, and stop — `not-spec-shaped` as `not-spec-shaped-exclusion-report.md`'s line and remedy, never as an open PR; `blocked`/`open-pr`/`target-missing`/`shipped`/`unlanded-blocker`/`malformed-blocker` as their Step 3 report lines; no entry at all as absent from this firing's queue, after `exclusions-unreadable-report.md` rules out an unreadable file. Otherwise take its group from Step 2's output — the record itself, or the fast-lane bundle it was folded into; when this run's `dispatch-exclusions.json` carries a `neighbour-in-flight` entry for it, print `neighbour-in-flight-report.md`'s line first and dispatch anyway.

**`#N[,#M,#O...]`** — explicit list (grammar: `_shared/record-batch-input.md`). Parse via `parseExplicitIssueList` (`bin/lib/issues/grouping.js`) → `{ numbers, invalid }` (report `invalid` in one message; proceed with `numbers`, never aborting over one bad element). Call `selectGroupsForExplicitList(numbers, groups, batchSize)` (same file) against Step 2's already-computed `groups` array, `batchSize` (`{batch}` below) being `dispatch-batch-size` passed as a plain integer, not an object; a value that is not a positive integer makes the call throw `TypeError` — stop the firing with one notice naming the value, claiming nothing. Report every entry in the returned `notFound` list with why it's excluded — the queue pull's typed-command line, already claimed, `bot:blocked`, `bot:parked` (merge-verification gate parked it; grants stay intact), or dropped by a removing exclusion (`blocked`, `open-pr`, `not-spec-shaped`, `target-missing`, `shipped`, `unlanded-blocker`, `malformed-blocker`), named as the `#N` bullet above names it — but do not abort the rest of the named set over one excluded entry. The returned `selectedGroups` are in named order — each group at the earliest position any member holds in the list, ties in pool order — already capped at `{batch}`; each proceeds to Step 4 in that order. Report every record in the returned `deferredByCap` as `#{n} deferred by dispatch-batch-size ({batch}) — name it in a later firing`; it stays unclaimed in the queue. A selected record with a `neighbour-in-flight` entry prints that report's line and still dispatches. Before Step 4, print and log `near-duplicate-pairs.md`'s predicted-conflict line for every strong pair across selected groups; both still dispatch. The selection is already explicit — Step 3's ranking never runs for this form; named order stands in for it.

### Step 4: Mint the selected group's run directory

**Sibling-session check, before any write** — run `check-sibling-sessions --record` per group
member and branch on its output; read `sibling-session-check.md` in this skill's directory and
follow it.

**Cross-PR overlap re-check against this drain's own in-flight PRs (refs #1985), for every group
after the first.** Read `drain-pr-overlap.md`'s "Step 4" section, this skill's directory, and
follow it before minting below — a warning only, never a gate.

**Mint this group's run directory.** This group's **representative record** is its
lowest-numbered member (the same rule `_shared/pr-early-run-lifecycle.md` already uses for a
bundle's PR title). Run `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" resolve-run-dir --spec-slug
"record-{representative}" --create` (`_shared/pipeline-run-dir.md`'s Anchoring section — mkdir
only: no `config.yml`, no `decisions.md`, and no claim written here either). The directory's
`{ISO-timestamp}` prefix is UTC, per `_shared/run-dir-resolution.md`'s ISO-timestamp rule
(`date -u`) — `resolve-run-dir` mints it, this step never composes it by hand. Call the result
`$GROUP_RUN_DIR`; `$GROUP_RUN_ID` is its basename. Log one line to this firing's own
`decisions.md` (Step 1's standalone dir, not this new one): `AUTO {time} — Step 4: minted {$GROUP_RUN_DIR} for group [{issue list}]{, naming it a fast-lane bundle when this group's member set
matches an entry in dispatch-fastlane-bundles.json — see reporting.md for the full wording}.`
A minted-but-never-claimed directory is reclaimed by
the reconciler's archive sweep (`bin/lib/reconcile/archive-merged.js`'s `orphaned-mint`
criterion) once its TTL elapses.

Nothing else happens in this step. Claiming, the `bot:in-progress` bootstrap, and the claim
comment all live in `/claude-tweaks:flow`'s Step 2.8 (`flow/claim-targets.md`), which the group's first Task
call reaches under the identity this mint establishes — handing both Task calls the same
directory to claim under is this step's whole purpose. Proceed to Step 5.

This group's membership (one record, or one fast-lane bundle) was already fixed by Step 2's queue
pull (`grouping.js`'s `buildDispatchGroups`). This step re-derives nothing.

### Concurrency note (Preflight reads, not claim correctness)

Two firings' Preflight reads are unsynchronized, so one can see different `work-backend` content than another. Accepted: `/claude-tweaks:flow`'s Step 2.8 atomic claim write (inside the first Task call), not the Preflight read and not Step 4's mint, is the correctness boundary, so no double-build follows. Why: `design-notes.md` in this skill's directory.

### Step 5: Dispatch — one group at a time, sequentially

> **Sequential execution, not parallel.** A Task-tool subagent is always launched cwd-pinned to the dispatching session's own worktree, so two groups can never safely run concurrently (see #155) — the dispatching session itself switches worktrees between groups, one at a time. Read `sequential-execution.md` in this skill's directory for the full mechanism and the module a regression here should be checked against.

**When the dispatching session itself is a cwd-pinned subagent (#447).** When `/claude-tweaks:dispatch` is itself a Task/Agent-tool subagent, its own cwd is pinned too, and its worktree-entry attempt is refused for the same reason a dispatched call's `EnterWorktree` is — one level higher up the chain. Detect this before Step 5's loop starts by checking this session's own context for the cwd-pinned signal, not by waiting for a failed entry. On detection: still create the group's worktree with a plain `git worktree add` (a filesystem operation, not a cwd repin), but since this session's cwd cannot move there, neither Task call can inherit a worktree cwd from it — instead prefix every command in both rendered prompts with an explicit `cd {worktree-path} &&` (the one edit allowed; a subagent's calls go unchecked), so nothing in the chain depends on a shell cwd nobody can set. A top-level dispatching session is unaffected.

Work through the selected group(s) in the order Step 3's selection already established — bare (incl. `next`): Step 5 processes exactly one group per drain iteration; Step 3's own loop is the driver — re-fetch, rank, dispatch, repeat — and owns the `{budget}`/remainder accounting, not this step. `#N,#M,...`: up to `dispatch-batch-size` groups; `#N`: exactly one. For each group in turn, **this dispatching session** creates and enters that group's worktree on `origin/{integration-branch}` — `git worktree add` then `EnterWorktree(path:)`, never `EnterWorktree(name:)`; read `sequential-execution.md`'s "Creating the group's worktree" — *before* dispatching that group's first Task call — every Task call dispatched for this group inherits that one cwd and must never create a worktree of its own. This session enters the next group's worktree only once this group's own dispatch sequence has reached its terminal point. Under `local-merge`, that also requires the worktree to have been torn down — always through wrap-up's own cleanup, never a raw removal (`[IL-116]`), which on a first-call failure means one further direct `/claude-tweaks:wrap-up {target} cleanup-only` call (`two-call-gate.md` section 5), or (on `OUTCOME: ready-to-merge`) Step 6's own merge-and-cleanup via `settle-and-merge.md`'s Dispatching-session merge execution (local-merge fallback) section. Under `pr-first` (`_shared/integration-model.md`), the group's worktree deliberately outlives the firing on every outcome (`settle-and-merge.md`'s outcome-independent worktree constraint): the reconciler reaps it on merged-PR evidence once no live session holds it (`reap-merged.js` skips own-cwd, locked and session-held worktrees), so this session enters the next group's worktree without waiting for teardown — per-group worktrees are distinct by construction, so nothing collides. Never share a worktree path across groups. There is no per-group timeout, same posture as existing parallel-Task dispatch sites (e.g. `/help`'s Stage 1-7). See `sequential-execution.md` for the wall-clock trade-off this implies. **Resumed-worktree check (#2838):** read `sibling-session-check.md`'s "Worktree-resume" section first.

The rendered prompts pass `PIPELINE_RUN_DIR="{minted-run-dir}"` (`$GROUP_RUN_DIR`, Step 4's mint)
inline on the `/claude-tweaks:flow` command line: a dispatched Task agent inherits no shell
environment from this session. Both of this group's Task calls receive the
identical value — there is no second, later run directory to bridge to. `/claude-tweaks:flow` Step 3 adopts
it (empty on the first call, initialized by the time the second call reads it), and
`/claude-tweaks:wrap-up`'s release step (`cleanup-procedures-execution.md` Section E) resolves the ownership check as
`basename($PIPELINE_RUN_DIR)` directly — the same directory the claim was written under, since
Step 4 minted this directory and `/claude-tweaks:flow`'s Step 2.8 (inside the first Task call) wrote the
claim's `runId` as this directory's own basename. See `_shared/issue-claims.md`'s
Identity section.

**Two Task() calls per group, not one.** The agent's job is now split: a first call runs `/claude-tweaks:flow {target} build,test auto` and stops; only on a clean `build-test-ok` outcome does a second, entirely fresh Task() call run `/claude-tweaks:flow {target} review,polish,wrap-up auto`. This gives the reviewing agent genuine conversational isolation from the build — a live dispatch test found build/test/review running in one continuous context, defeating `/claude-tweaks:review`'s own adversarial multi-lens contract.

**Singleton group** `[123]` — first call: `PIPELINE_RUN_DIR="{minted-run-dir}" /claude-tweaks:flow #123 build,test auto`. Second call (gated): `PIPELINE_RUN_DIR="{minted-run-dir}" /claude-tweaks:flow #123 review,polish,wrap-up auto`.

**Bundle group** `[123, 456]` — a granted record is already spec-shaped (`ready` + spec-shaped body per `_shared/work-record.md`); there is no per-member `/claude-tweaks:specify` pre-step to run first. First call: `PIPELINE_RUN_DIR="{minted-run-dir}" /claude-tweaks:flow "#123,#456" build,test auto`. Second call (gated): `PIPELINE_RUN_DIR="{minted-run-dir}" /claude-tweaks:flow "#123,#456" review,polish,wrap-up auto`.

**Driver route (#5232).** `express-driver` is read with `express-lane` in one `resolve-policy.js --values express-lane express-driver` call, once per firing; unless it resolves `off`, an unknown value or nothing, a singleton group first follows `driver-route.md` in this skill's directory, which may take the record before the Express lane below.

**Express lane (#4025).** When `express-lane` resolves `true` (`resolve-policy.js --values express-lane`, read once per firing) — read in the one `--values express-lane express-driver` call above, not a second one — a singleton runs `node "${CLAUDE_PLUGIN_ROOT}/bin/express-lane.js" gate --issue {n} --run "{minted-run-dir}"` after Step 4's mint and before `sibling-session-check.md`'s bind; any verdict but `eligible: true`, or any non-zero exit, is not eligible: take the normal path. An eligible singleton is bound without `--dispatch` — the #3225 config gate guards a `/flow`-framed run, and the express agent writes `config.yml` only once its PR exists — and `express-prompt.md`'s express call replaces the first call, rendered by Step 5's `dispatch-prompt.js` with `--call express --run "{minted-run-dir}" --issues {n}` (plus `--headless` per `express-prompt.md`) and passed on unchanged; a non-zero exit takes `two-call-gate.md`'s terminal path (§2). Then `sequential-execution.md`'s status-line check applies; `merged`/`armed`/`pending-review` end the group once `express-lane.js verify --run "{minted-run-dir}" --issue {n}` exits 0 (non-zero: `blocked`), reading the archived copy once a merge archived the dir; `express-escalated` → re-bind with `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" record-worktree --run "{minted-run-dir}" "{worktree}" --dispatch`, then the ordinary first call (same run dir, same worktree) and the normal path; `blocked` (the express call already ran Settle), `NEEDS_CONTEXT`/`BLOCKED` or a malformed status → `two-call-gate.md` §5 (a verify-derived `blocked` ran no Settle: its claim lapses via TTL, as §5's no-report gap states). After a `merged` outcome, and only when `express-lane` resolves `true`, run `express-lane.js samples --pr {pr}` in the `#N`/`#N,#M` forms (a bare drain's Step 3 sweep covers its merges) and finish `_shared/express-lane.md`'s own-PR check. It counts for `settle-and-merge.md`'s Drain-overlap hold like any auto-merge group.

**The gate between calls — read `two-call-gate.md` in this skill's directory and follow it.** The gate reduces to reading the first call's status line and `OUTCOME`: dispatch the second call only on `DONE`/`DONE_WITH_CONCERNS` **and** `OUTCOME: build-test-ok`. A call reporting `OUTCOME: handoff` (#4027) is neither: it crossed `/flow`'s context cap and is continued in a fresh Task call per `two-call-gate.md` section 8, which then gates on the last continuation's report. Anything else means the second call is never dispatched: leave Settle to the first call's own agent (it runs there, not in this thread — `settle-and-merge.md`), and tear down via `two-call-gate.md`'s terminal-path section.

Render each group's `Task()` prompts from `task-prompt.md` with `node "${CLAUDE_PLUGIN_ROOT}/bin/dispatch-prompt.js" --call first|second --run "{minted-run-dir}" --issues {n}[,{m}...]`; the CLI fills the Context pack (#1542). That file still holds four dispatcher steps: its `compose-context.js` `--phase` line before each render, the `--headless` decision, the effort line after each fenced template, and the #3212 model log after the first call. `cat` each envelope `chunks` file with one plain command and pass them, in order and joined by one newline, unchanged as the prompt, `profile.model` as `model` and `profile.launchEffort`, when not `null`, as `effort` — never paraphrase, summarize or fill it by hand (`_shared/subagent-output-contract.md`'s input discipline); the exact wording is load-bearing for the four-value status line and output format contracts downstream skills parse. A hook denies other text: resend it unchanged, once. A non-zero exit, or a second deny, takes `two-call-gate.md`'s terminal path (§2).

**Record this group's own PR into the firing's drain-PR list (refs #1985).** Read
`drain-pr-overlap.md`'s "Step 5" section, this skill's directory, and follow it once either Task
call returns — this is the list Step 4's own re-check (above) reads for every group dispatched
after this one.

### Step 6: Settle — on pipeline failure, and the Auto-merge gate

Two conditional branches that don't run on the common clean pending-review path — a `/flow` HARD-GATE failure (Settle), or a group whose every member carries `auto:build` with `auto:merge` or a matured `auto:merge-pending` reaching `/wrap-up`'s Review Console (Auto-merge gate). Settle's ownership check, `assess-agent-autonomy` failure classification, retry-ceiling counting, `bot:blocked` escalation, and the Auto-merge gate's two-layer check and acceptance labeling all run **inside the second Task call** — that call's dispatched prompt (`task-prompt.md`) cites `settle-and-merge.md`, conditionally, for whichever of those it needs; this dispatching session never reads it on their behalf and gains nothing by reading it up front (#2423) — except the driver route's `blocked` stop, which runs Settle here because no Task call exists for that group (the driver route's Outcome words).

**This dispatching session itself reads `settle-and-merge.md` only for the one piece of Step 6 that runs in its own thread, not the Task call's**: under `local-merge` (`_shared/integration-model.md`), on `OUTCOME: ready-to-merge`, read the **Dispatching-session merge execution (local-merge fallback)** section now and run it, right here in Step 6, before entering the next group's worktree — a Task-tool subagent cannot reach the main checkout (Step 5's sequential-execution note: cwd-pinned to its own worktree), so this split is structural, not optional. Under `integration-model: pr-first`, the second Task call performs the merge itself via `_shared/pr-first-merge.md` (`gh pr merge` needs no checkout), so this dispatching session never reads `settle-and-merge.md` for a `pr-first` group at all — every outcome on that path resolves from the Task call's own report (its status line and `OUTCOME`) alone. On any other `OUTCOME` (clean pending-review, or a failure the Task call already settled itself), this session has nothing left to read `settle-and-merge.md` for — move straight to the next group (none after a Claim permission stop or a Render-failure stop). A `handoff` is not one of these: continue the call per `two-call-gate.md` section 8 first, and route on its last continuation's `OUTCOME`.

## Reporting

Read `reporting.md` in this skill's directory for the per-firing output shape, the per-group timing line, headless self-report behavior, `pending-review` parking, resuming a parked run, and `PushNotification` firing rules.

## Configuration

Read `configuration.md` in this skill's directory for the policy-key table (`dispatch-retry-ceiling`, `auto-merge-max-lines`, `auto-merge-max-files`, `dispatch-batch-size`, `dispatch-group-size-guard`, and the deprecated `dispatch-pick-max-concurrent` alias — mirroring `_shared/work-record-config.md`'s canonical table), how to read them (`resolve-policy.js`), and per-firing CLI override precedence.

## Routine Configuration

`/dispatch` ships a routine template (`skills/dispatch/routine-template.yml`) whose prompt is `/claude-tweaks:dispatch --budget 1` — kept at one group per firing to preserve the fleet's existing cadence; Step 3's ranking is what resolves that single group headlessly. Instantiate it for the current project with:

```
/claude-tweaks:routine create dispatch
```

**Migration note.** A cloud Routine created from `/claude-tweaks:triage`'s old template still fires `triage dispatch` — that skill no longer exists; grants now live at `/claude-tweaks:backlog refine` (see Relationship below). This cannot be detected or fixed from inside a `/dispatch` run — a live routine referencing a retired prompt isn't visible here. If you have a routine scheduled before this skill existed, re-create it now via the command above; the old one keeps firing a prompt that no longer does anything until you replace or delete it.

## Next Actions

Render only when a human is present to answer — bare / `next` / `#N` / `#N,#M,...` all render this block when a human typed the command directly or a prior skill (e.g. `/claude-tweaks:backlog refine`'s Next Actions) invoked it on a human's behalf, never when this firing came from a scheduled Routine (nobody is present to answer, and an unanswered question at the very end of a headless run is just noise). When rendering, render as plain markdown (docs/skill-authoring.md's Skill handoffs convention):

**`/claude-tweaks:dispatch`** — drain more from the authorized queue (recommended)
`/claude-tweaks:routine create dispatch` — schedule a `--budget 1` dispatch drain as a recurring headless routine
`/claude-tweaks:help` — see the authorized-queue size and bot:blocked records

## Component-Skill Contract

`/claude-tweaks:dispatch` is never invoked as a pipeline component by another skill — a human runs one of its forms directly, or a scheduled Routine fires `/claude-tweaks:dispatch --budget 1` headlessly (see Routine Configuration above). See Next Actions above for the render/suppress rule.

`$PIPELINE_RUN_DIR` is not this skill's own state. Dispatch resolves its own standalone-auto run dir (per `_shared/run-dir-resolution.md`'s allowlist) purely to write its own `decisions.md` — the queue-pull/selection/minting audit trail for this firing, scoped to the firing as a whole (which may dispatch multiple groups in bare mode). That directory is distinct from the per-group run directory Step 4 mints, before `/flow`'s Step 2.8 claims it — the one that *becomes* the dispatched group's own `PIPELINE_RUN_DIR` once its first Task call invokes `/flow` and adopts it (`flow/steps-and-gates.md`'s Adopting-an-inherited-run-directory case 2).

## Anti-Patterns

| Pattern | Why It Fails |
|---------|--------------|
| Originating a fresh `auto:build`, `auto:merge`, or `ready` grant from inside dispatch | Machinery may only remove or downgrade grants, never originate them — the permission matrix's hard line (`_shared/work-record.md`). The Auto-merge gate's promotion of an already-`auto:merge-pending` record to `auto:merge` is the one exception, and it is maturation of an existing grant, not origination — nothing is added that wasn't already there |
| Claiming one member of a fast-lane bundle without the rest | The bundle shares one branch and PR — `_shared/issue-claims.md`'s group-claim rule requires every member before starting any |
| Letting a group auto-merge on a retry after a prior `correctness`-classified failure | A `correctness` or `ambiguous` classification unconditionally revokes `auto:merge` before the next retry; only `transient` preserves it |
| Treating a clean review as sufficient for auto-merge on its own | `merge-check` weighs diff content, review findings, and blast radius as one judgment — a large or structurally sensitive diff can verdict `needs-human` with zero findings, never `auto-merge` |
| Retrying a failed record indefinitely with no ceiling | Burns routine cycles on something stuck and never surfaces it — the retry ceiling forces a checkpoint |
| Building a session that shepherds every authorized group to completion in one run | Context rot — throughput comes from routine cadence × single-group firings, not session breadth |
| Filing, closing, or granting authorization on records from inside dispatch | Dispatch only *consumes* grants — filing belongs to the health skills/`/claude-tweaks:capture`, granting to `/claude-tweaks:backlog refine` |
| Deriving a spec per bundle member before invoking `/flow` | A granted record is already spec-shaped (`ready` + spec-shaped body), so `/flow #A,#B` materializes directly — don't reintroduce the deleted per-member `/specify` pre-step |
| Re-selecting a Settle-failed or merge-verification-parked group within the same drain firing | The per-iteration re-fetch excludes it (`bot:blocked`/`bot:parked`/claim markers); it counted as one attempted budget unit — move on |
| Resuming `--settle-parked`-selected PRs in parallel, or in a headless/Routine-fired context | Sequential-only by design (see `settle-parked.md`'s own Anti-Patterns); human-present-only, same posture as `backlog refine --reset-breaker` |
