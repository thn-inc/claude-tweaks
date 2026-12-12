# Ledger Format — Shared Contract

Canonical definition of the pipeline ledger's file format, status lifecycle, phase taxonomy, and resolve-gate procedure. Read by `/claude-tweaks:build`, `/claude-tweaks:test`, `/claude-tweaks:review`, `/claude-tweaks:wrap-up`, and `/claude-tweaks:flow` as a knowledge dependency — none of them invoke `/claude-tweaks:ledger` through the Skill tool; they read this file to learn the format, then read the ledger file directly, at the location this file's Location section resolves, and append and settle its rows through the Writer section (ledger Create and `hooks.js delete-ledger` keep their own paths). `skills/ledger/SKILL.md` is the thin skill for the two standalone human commands (`/claude-tweaks:ledger`, `/claude-tweaks:ledger resolve`) and cites this file rather than restating the contract.

## Ledger File Format

### Location

```
docs/plans/YYYY-MM-DD-{feature}-ledger.md
```

The `{feature}` name matches the execution plan or spec topic. One ledger per pipeline run.

**No-worktree run exception.** A run that will **never** have a worktree — a `current-branch` git strategy, or a wrap-up-only invocation with no build/test/review step left to create one — AND this project has `worktree-always: true` set (resolve via `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values worktree-always`) has nowhere to commit a `docs/plans/` write: the mechanical PreToolUse gate denies any tracked-path write from the main checkout, worktree or not. This is exactly the shape `wrap-up/residue-sweep.md`'s preamble runs in (a single-spec or final-spec wrap-up finding nothing left to build, so no build/test/review step ever created a worktree for this run). **Keyed on the resolved strategy or run shape, never on `run-state.json`'s momentary lack of a `worktree` field** (#3036): a `worktree`-strategy run has no `worktree` field until its worktree exists, and its ledger is created right after that (`build/worktree-setup.md` Step 4.6, or `flow/multi-spec.md`'s "Shared worktree" step 1), never through this exception. Without `worktree-always: true`, a no-worktree run can simply write `docs/plans/...` directly from the main checkout — nothing blocks it — so the alternate location below is never needed there. For the gated case only, create the ledger at:

```
{run-dir}/ledger.md
```

— inside this run's own pipeline directory (`.claude-tweaks/pipelines/{run-id}/`), which is already gitignored and commit-exempt (`_shared/auto-mode-contract.md`'s "Pipeline run directory" section) and already this run's own audit-trail home. Never committed, and never matched by the `docs/plans/*-ledger.md` fallback glob below. A run dir adopted already holding a `{run-dir}/ledger.md` written under the pre-#3036 rule keeps that file as its ledger for the rest of the run — the resolution rule below reads it consistently — rather than creating a second one; run dirs are per-run and archived at wrap-up, so no migration is needed.

**Resolution rule for a caller reading "the active ledger for this run" (#3687, #3897):** when a run dir resolves (`$PIPELINE_RUN_DIR` or the most-recent-matching run), run `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" resolve-ledger --run "{run-dir}"` — `{run-dir}` is the run dir just resolved, never a bare `$PIPELINE_RUN_DIR` that an inferred run leaves unset. It resolves through `bin/lib/wrap-up/ledger-write.js`'s `resolveLedgerPath`, as `hooks.js delete-ledger` and `finish-console` do, and its first line names one of four reports: `found` — the `this-run:` line is this run's ledger (`{run-dir}/ledger.md` when it exists, checked first and needing no record or merge base, else the one `docs/plans/` ledger this branch owns against the merge base or holds untracked); `none` — this run has no ledger yet, not a cue to look further; `ambiguous` — the `this-run:` lines are every `docs/plans/` ledger this branch owns: a reader reads them all, and a caller that deletes passes the one it means to `hooks.js delete-ledger --ledger`, and one that flips asks which one; `unattributable` — ownership could not be computed (no merge base, or git failed), and the `unattributed:` lines may be another run's. `other-run:` lines are other runs' ledgers — never read, flipped, or deleted as this run's (once the branch has merged, its own ledger reads as one of them). **Fallback, for a reader only:** on `unattributable`, or output with no report line (the verb refused its `--run`, printed usage, or is absent from this build), check `{run-dir}/ledger.md` first — if it exists, that is the ledger and the glob is not consulted — then read the `docs/plans/*-ledger.md` glob, knowing it also matches other runs' ledgers. Never substitute `delete-ledger` for it. A caller with no run dir at all uses that glob only, since there is no run to attribute ownership to. When a run dir resolves, a caller that flips or deletes ledger rows or files never takes this fallback: it stops, as `resolveLedgerPath` fails closed, since acting on an inherited ledger destroys another run's record. A row append takes the fallback only on the standalone, no-run-dir path — with a run dir it goes through the Writer section, which never guesses — and Create's already-exists check takes the fallback as written.

**Parallel-wave member exception (#2677).** Under `MULTISPEC_PARALLEL_WAVE=1` — a `/claude-tweaks:flow` `parallel` wave member building in its own isolated worktree — the ledger is `{run-dir}/ledger.md` too (`$PIPELINE_RUN_DIR` is that member's `spec-{N}/`), never a `docs/plans/` file, and the orchestrator folds its rows into the run's active ledger at merge-back (`flow/multispec-parallel-waves.md`).

### Format

```markdown
# Open Items — {spec title or design topic} (#{N}[, #{M}…])

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build/ops | Set `API_KEY` in environment — referenced in `src/api.ts` (reason-not-auto: auth-not-configured — `gh secret set` requires `gh auth login` first) | open | — |
| 2 | review | Missing validation on `updateUser` input | fixed | Added zod schema — `abc1234` |
| 3 | test | Login story fails — selector `.login-btn` not found | open | — |
```

**Heading and removal.** Create names every record the run builds as `#N` in the heading, so `reconcile`'s ledger-residue can attribute a ledger to its run. At wrap-up's item 2, `hooks.js delete-ledger` deletes a ledger with no row left to settle and moves one with a row still open (or `deferred` with nothing staged or recorded, or an unrecognized status) to `{run-dir}/ledger.md` (`relocated`), where this file's resolution rule, `finish-console` and `ledger-row` read it first — the rows stay open and the resolve gate still reports them; the verb logs the one item-2 line.

**A `|` inside a cell is written `\|`.** Every writer escapes it on append or rewrite — an agent appending an Item or Resolution that quotes a regex alternation, a table fragment, or an SDD `Ruling:` one-liner, and both `hooks.js ledger-row` and `finish-console`'s flips through `bin/lib/wrap-up/ledger-cells.js`'s `escapeLedgerCell` (the payload's `resolution` and `ledger-row`'s Item and Resolution text are passed raw — the CLI escapes them, so an agent escaping first double-escapes and leaves a stray backslash) — and every reader splits a row only on an unescaped `|`, then unescapes (`splitLedgerRow` / `ledgerRowCells`). GitHub renders `\|` in a table cell as a literal pipe, so the row still reads as written. A row carrying a raw `|` inside a cell no longer has five columns: `flipLedgerRow` refuses it rather than guess which cell is which, so `finish-console --approve-all` refuses before writing anything: it names the row and writes none of its three artifacts.

### Item Numbering

Items are numbered sequentially starting at 1. New items always get the next available number. Numbers are never reused — if item 3 is resolved, the next item is still 4.

### De-duplication on Append

Before appending, check existing items for semantic duplicates. If an item with the same phase and a substantially similar description already exists, skip the add and note "Duplicate — matches item #{N}" in the writing skill's own output — never silently skip.

### Writer

```
node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" ledger-row --run "{run-dir}" [--ledger <path>] --phase <phase> (--item <text> | --item-file <path>) --status <status> [--resolution <text> | --resolution-file <path>]
node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" ledger-row --run "{run-dir}" [--ledger <path>] --row <n> --status <status> [--resolution <text> | --resolution-file <path>]
```

These two shapes append a row and settle one by number; they cover row appends and settles only — ledger Create and `hooks.js delete-ledger` keep their own paths. A worktree session substitutes the literal plugin root for `${CLAUDE_PLUGIN_ROOT}`, since the worktree guard refuses a runtime variable as `node`'s script operand (`_shared/scratch-worktree.md` §7). The caller passes `--run` whenever it has a run dir, and decides the standalone branch before calling, never from the verb's `no pipeline run dir found` refusal: with no run dir at all the verb refuses, and the writer uses file operations as before. The verb runs under `{run-dir}/.ledger.lock`, re-reads the ledger and writes it atomically; stdout is one JSON line, `{"action":"appended"|"settled","row":N,"status":…,"ledger":…}`, whose `row` is the item number (plus `"incompleteDeferral":true` only when it applies). Item and Resolution text is passed raw, since the verb applies the Format section's pipe rule itself, and `--phase` takes any non-blank value. Text the site did not write itself — from git, a user, a finding, any other source — goes through `--item-file`/`--resolution-file`, a file written with the Write tool, per `_shared/auto-decision-log.md`'s Text from git or a user rule; argv is for short literal text the site wrote. A file is one line (trailing newlines trimmed); a file flag with its argv twin, an empty or unreadable file, or an interior newline exits 2. It refuses (exit 1, nothing written) a status outside the closed enum, a Resolution missing its requirement, a rewrite of a terminal row except an incomplete deferral, and a `--status open` other than on an open row or this file's refused-proposal reopen (whose new Resolution must carry `wrap-up/refused-proposals.md`'s note) — the requirements are the Status Lifecycle section's, not restated here; a `deferred` row accepted on its `Defer-reason:` alone comes back `incompleteDeferral: true`, for the resolve gate to settle. It does not de-duplicate (the De-duplication on Append check stays the writer's), and a value starting `--` is refused, so lead the text with a word. An omitted `--ledger` resolves per the Location section's resolution rule; a caller that already holds its ledger's path — a `parallel`-wave member's `LEDGER`, which may be a copy under its own worktree — passes it as `--ledger`. A row whose staged file is written in the same call (today only `build/dispatch.md`'s SDD-ruling carry-forward) goes through `bin/stage-item.js --ledger`; a row for a staged file written separately (review's `review-{n}.patch`, a record proposal) goes through `ledger-row` first, its JSON `row` filling the file's `Ledger:` field.

**Refusal rule, stated once for every writing site.** A refusal stops the write and is never worked around; nothing is written. A `LOCK_TIMEOUT` is retried once. A ledger refusal naming `ambiguous`, `unattributable`, `not-found` or `rejected` is re-run once with an explicit `--ledger` taken from `hooks.js resolve-ledger`'s candidates, and the row stays unwritten when no single candidate belongs to this run. A rule refusal (status, Resolution, terminal row) is re-run once with the arguments it names corrected, never with a refused status or Resolution swapped for a different one the verb accepts; an `origin repo unresolvable` refusal is such a correction — re-run once with the `PR #N` form it names. A `multiple candidate runs` refusal is retried once only when exactly one listed candidate is the caller's own run (not annotated as recorded by another session or worktree), with that candidate's `--run`; zero or two-plus own candidates leave the row unwritten, and a foreign candidate's line is never copied. A text-file usage error (exit 2) is a rule refusal too: an interior newline is corrected by rewriting the file as one line, its lines joined with `; ` (the same text, so the never-swap clause does not apply), and an empty or unreadable file or a file flag with its argv twin by correcting the call, each re-run once. Anything still refused — a harness refusal of the Bash call included — stays unwritten: surface the stderr and log `SKIP` with `condition: ledger-row exited {code}: {stderr} → fallback: row not written`. A writing site that cites this section never hand-edits a ledger row; the standalone no-run-dir path above is the only one without the verb (`/test`'s QA writes and `/flow`'s parallel-wave Ledger fold keep their own paths).

## Status Lifecycle

```
open → fixed         (item was addressed in code)
open → deferred      (staged as a work record proposal — parked, with origin, files, and trigger — resolved at the run's Queue writes surface)
deferred → open      (only when the Review Console refuses the staged proposal the row's Resolution names — the one exception in the Resolution-text requirements)
open → accepted      (intentional decision, with stated reason)
open → acknowledged  (for ops items — user is aware, requires action outside codebase; staged as a work record proposal — backlog — resolved at the run's Queue writes surface, same as deferred)
observation          (informational, non-blocking — e.g., QA caveats)
```

**Terminal statuses:** `fixed`, `deferred`, `accepted`, `acknowledged`, `observation` — these items are resolved and will not block the pipeline — except an incomplete `deferred` row (defined in the Resolution-text requirements below), which blocks like `open` (#3327).

**Non-terminal status:** `open` — these items block pipeline completion, as does an incomplete deferral (see the Resolution-text requirements below).

**The status enum is closed.** Those five terminal values plus `open` are the only values a Status cell may hold — there is no `resolved`, `staged`, `done`, or `closed` status. "Resolved" in this file's own prose describes the *condition* of a terminal item, never a value to write into the column; an item that is settled takes the terminal status that says *how* (`fixed`, `deferred`, `accepted`, `acknowledged`), and a staged proposal is `deferred` with the staging path in its Resolution text. Writing an out-of-enum value is counted separately (#2080) — `parseLedger` (`bin/lib/wrap-up/pack.js`) tracks it as `unrecognized`, distinct from `open` (blocking) and from a recognized terminal status, and `wrap-up/SKILL.md`'s nothing-left-behind gate surfaces a non-blocking warning naming the count and the distinct values found. `parseLedger` also counts a `deferred` row whose Resolution names neither a `staged/…` path nor a record reference (an issue/PR URL, or a `#N` that is not the run's own record and not an `item #N` ledger cross-reference) as `deferredUnstaged` (#3327), an incomplete deferral (defined in the Resolution-text requirements below), and `wrap-up/nothing-left-behind.md`'s fast path routes those rows to Phase 2 rather than treating them as resolved. `parseLedger` also counts a `build`-phase `deferred`/`open` row whose Resolution carries no single valid `Defer-reason:` (and names no `staged/…` path or record reference) as `missingDeferReason` (#3004); `wrap-up/SKILL.md` surfaces it as a non-blocking warning.

**Resolution-text requirements.** `open` moves only to a terminal status, and only with resolution text (`observation` excepted). Terminal statuses are final — a wrong fix gets a new item, never a reopen. The one exception: a `deferred` row whose Resolution names a staged record proposal that the Review Console refuses for want of a valid `Defer-reason:` returns to `open` — its deferral never completed (`wrap-up/refused-proposals.md`'s Ledger origin). Per status: `fixed` includes the commit hash, file reference, or resolving PR (`PR #N` or its URL); `deferred` includes origin, affected files, the trigger for when to revisit, and the staged proposal path (`staged/…`) or, once created, the record reference (`#N`, or the issue/PR URL) that carries it. In a multi-spec run, whose one ledger is shared by specs that each number their own `staged/` slots, that path is written spec-qualified — `spec-{N}/staged/{name}` — so it names one proposal. A `parallel` wave member writes it the same way into its own `spec-{N}/ledger.md`, because the fold copies its rows into the shared ledger with only their item numbers remapped (`flow/multispec-parallel-waves.md`'s Ledger fold). A `deferred` row whose Resolution names neither a `staged/…` path nor a record reference — an issue/PR URL, or a `#N` that is not the run's own record and not an `item #N` ledger cross-reference — is an *incomplete deferral* (#3327): the resolve gate treats it as `open` for Phase 1, the narrowing steps (`ledgerNarrowing`/`ledgerRouteRemainder`), and the Phase 2 table, and the write that settles it (e.g. Defer/Keep rewriting its Resolution to name the staged path, Accept/Drop setting `accepted`, or `fixed` via Phase 1 or Acknowledge) is its first complete terminal write, not a reopen of a terminal item. `accepted` includes the stated reason why this is acceptable.

User-facing "Drop" choice in the resolve gate maps to status `accepted` with reason `dropped per user` (see this file's Resolve Gate section, Phase 3, for the full disposition table).

## Phase Taxonomy

Each item is tagged with a phase indicating where it was discovered.

**Schema:**

```
Phase     ::= Skill | Skill "/" Qualifier
Skill     ::= "build" | "test" | "review" | "reflect" | "wrap-up" | "ops" | "flow" | "design"
Qualifier ::= "ops" | "skill" | "hindsight" | "qa"
```

The qualifier adds specificity when a skill produces multiple finding types, but is optional. Downstream filters (e.g. the Wrap-Up Review Console) parse the phase string by splitting on `/` — keep the format strict.

| Phase | Source | Typical Items |
|-------|--------|---------------|
| `ops` | `/claude-tweaks:build` | Manual steps from spec that survived auto-classification triage, or discovered at AC-verification time inside the build itself (only items with a `reason-not-auto` qualifier — see below) |
| `build` | `/claude-tweaks:build` | Architecture deviations, blocked work, shared constants |
| `build/ops` | `/claude-tweaks:build` | Operational requirements that survived the platform probe — auto-executable items do not appear here |
| `build/skill` | `/claude-tweaks:build` | Skill update candidates from build observations |
| `test` | `/claude-tweaks:test` | Standard verification failures (types / lint / tests) |
| `test/qa` | `/claude-tweaks:test` (QA mode) | QA story failures and observations from `qa-reporting.md` Phase 5.5 |
| `review` | `/claude-tweaks:review` | Code review findings (all categories) |
| `review/skill` | `/claude-tweaks:review` | Skill update candidates from review |
| `review/hindsight` | `/claude-tweaks:reflect` (hindsight mode, via /review) | Implementation hindsight findings |
| `wrap-up` | `/claude-tweaks:reflect` (full mode, via /wrap-up) | Reflection insights |
| `reflect` | `/claude-tweaks:reflect` (standalone) | Standalone reflection findings |
| `design` | `/claude-tweaks:flow` (polish phase, via `/claude-tweaks:design-wrapper`) | One entry per design-wrapper command invoked during polish — `fixed` for each `commands_invoked` entry (a command the wrapper actually dispatched), `observation` for each `staged_suggestions` entry (nothing ran; it awaits a human at the Review Console) |

> **Phase taxonomy:** Use the item description and category column to distinguish finding types within a phase. Sub-phases (`build/ops`, `build/skill`, `review/skill`, `review/hindsight`, `test/qa`) carry semantic meaning that downstream skills filter on — keep them distinct. Lens-specific review sub-phases (e.g., `review/convention`, `review/ux`, `review/coverage`) collapse into `review`; the lens is recorded in the entry body, not the phase.

### Required for `ops`-phase items (`ops`, `build/ops`)

All `ops`-phase items must embed a `(reason-not-auto: {value})` qualifier in the Item description. This forces the writer to justify why the pipeline cannot resolve the item rather than reflexively routing "outside the codebase" tasks to manual.

| Value | When to use |
|-------|------------|
| `no-cli` | Dashboard-only, physical, or vendor-side — no programmatic interface exists |
| `requires-judgment` | A name, value, or copy decision someone must make at execution time |
| `requires-signoff` | Security, legal, change-management, or product approval gates the action |
| `auth-not-configured` | A CLI exists but credentials aren't set up on this machine. After the user runs the login command, the item should be re-triaged — it often becomes auto-executable. |
| `live-verification` | The AC's own verification is itself a real, side-effecting, hard-to-reverse action against shared state (a live PR/merge/delete cycle, an irreversible external API call) — never executed inline during an autonomous run to prove the AC; deferred here instead. See `_shared/auto-mode-contract.md`'s Never-reversible list. Worked example: #683's AC4 (a live worktree/PR/merge/teardown cycle). |

Items without a `reason-not-auto` qualifier are classification errors (the spec writer or the build skill missed the triage). If you encounter one, propose the correct classification rather than appending as-is — most "outside the codebase" tasks have a CLI and should not land here.

## Resolve Gate (Nothing-Left-Behind)

The critical gate that prevents dropped work. Called by `/claude-tweaks:wrap-up`'s Phase 3 ledger gate and `/claude-tweaks:flow` Step 5 — the latter only when `wrap-up` is in that invocation's resolved step list (`flow/steps-and-gates.md`'s **Partial step lists**). That condition defers *when* the gate runs onto the invocation that reaches wrap-up; it does not silence it, and does not touch the `auto` rule below.

The gate runs in three phases. The agent does Phase 1 silently; Phases 2 and 3 always require explicit per-item user input. Throughout this gate, `open` includes an incomplete deferral (see the Resolution-text requirements) (#3327).

**`auto` mode does NOT silence this gate.** Per-item user input on the resolve gate is mandatory regardless of mode. For the full list of what `auto` silences (and what it does not), see `_shared/auto-mode-contract.md`. The one narrow exception is the autonomy ceiling's `ledgerNarrowing` bookkeeping capability (locked at `supervised`, unlocked from `trusted` up) — see `_shared/autonomy-ceiling.md` and the narrowing step at the top of Phase 2 below.

**The pipeline cannot complete with unresolved items.** This is a hard gate.

**Write-back contract.** Whatever procedure decides an `open` item's disposition — this gate's own Phase 1/2/3, a staged finding applied at the Review Console (`_shared/staged-patch.md`'s Write-back to the ledger), or an agent catching and correcting its own earlier misdiagnosis of an item later in the same run — updates that item's Status/Resolution columns in the ledger **file** at the point the decision is made. `decisions.md` is the audit trail of *why*; the ledger file is the source of truth for *what state the item is in*. A same-run misdiagnosis correction (an earlier read of an item turns out wrong, and a later step in this same run establishes the real disposition) is not a new item and not a reopen of a terminal one — it is the first terminal write for that item; log the correction to `decisions.md` for the record, but the ledger file itself only ever shows the corrected, final status.

**Live/shared run-dir ledgers.** A run-dir-scoped ledger (`{run-dir}/ledger.md`) is not guaranteed private to this session — another concurrent session (its own `/claude-tweaks:flow` or `/claude-tweaks:release` run) can be reading and re-verifying the same file in real time. Writing `fixed`/`accepted` there is a claim any such reader will check against the repository state visible to *them* — a committed, pushed, or merged ref (typically `origin/main`) — never against this session's own local, uncommitted worktree. Do not write a terminal status until the underlying change is actually committed, and, if it must be visible outside this worktree, pushed/merged: a status true only in local, uncommitted state is a false claim to any other reader of the same shared file.

---

### Phase 1 — Exhaust fixes (agent, silent)

**Re-check before attempting a fresh fix.** An item can already be resolved outside this run — the commit/issue/PR reference in its own Item text (or the `Ledger:` back-reference on a staged patch that already applied per `_shared/staged-patch.md`) may point at something that landed since this item was appended: a self-contained follow-up PR, a backlog issue filed by an earlier Phase 2/3 pass and since closed, or a Review Console apply this same run already logged. Check each `open` item's cited reference (`gh pr view` / `gh issue view` on any `#N` it names, or a `git log --grep` on any commit hash it names) before spending a fix attempt on it: already merged/closed/applied → skip straight to updating status (`fixed` with the resolving commit/PR, or the terminal status the closed reference itself establishes) and move to the next item, exactly as if Phase 1 had fixed it. This is the mechanism that covers a low-confidence finding deliberately left `open` for human attention that later gets fixed in a separate PR outside this gate's own view — no live auto-sync is needed (the fix is inherently post-hoc), only that this gate stops proposing a redundant fix (or a redundant Phase 2 drill question) for work that is already done.

**Exclusion: an item with an unapplied staged proposal.** An `open` item whose text carries its own `Ledger:` back-reference to an unapplied `staged/{name}` proposal (e.g. a `review-{n}.patch` from `/claude-tweaks:review`'s Step 3 Routing) is excluded from this phase's fix-exhaust and from Phase 2's per-item drill below, even when it would otherwise qualify under the Fix-now criteria — its resolution path is the Review Console's apply step (`_shared/staged-patch.md`), which is where the finding's own routing disposition (e.g. `review-auto-apply-ceiling`'s STAGED gate) is meant to get a human's explicit sign-off. Applying it silently here would bypass that gate for exactly the findings it was staged to protect.

For each remaining item with status `open`, attempt to fix it now. **The default is fix; defer is the exception.** Whether an item qualifies for fix-now, and which reasons for skipping a fix are never legitimate, are defined once in `_shared/deferral-gate.md` (its Fix-now criteria and Bad reasons to skip a fix sections) — apply that gate here exactly as written there. If the item qualifies, fix it, commit it, update status to `fixed` with the commit hash. Do this BEFORE presenting anything to the user. With a run dir, every status write in this phase — the `fixed` write after a fix and the re-check's update above — is `ledger-row --row {N}` (a non-zero exit: the Writer section).

---

### Phase 2 — Present remainder (per-item user input required)

#### Ledger narrowing (runs first, before the table below)

Resolve the `ceiling` per `_shared/autonomy-ceiling.md`'s existing precedence ladder. If
`bookkeepingPermissions(ceiling).ledgerNarrowing === true` (`bin/lib/issues/autonomy.js`), before
building the table below, check each remaining `open` item's Phase 1 blocker reason against
`bin/lib/issues/autonomy.js`'s `clearsFloor(blockerReason)`. For every item where it
returns `true`, unless the Own-record check below excludes it: auto-select `Route to a record → Keep (backlog)` — the only disposition this
capability ever authorizes from this drill; never `Fix anyway`, `Accept`, `Drop`, or `Defer →
parked` — compose the staged-proposal body exactly as Phase 3's `Keep` branch below already does (the staged header's `Defer-reason:` value is the reason that cleared the floor: the structured value itself when the check read one, else the structured twin of the matching regex group per `_shared/deferral-gate.md`'s floor-mapping table),
update ledger status to `deferred` (note `→ backlog`; the Resolution names the staged path, `staged/ledger-record-{slug}.md`, spec-qualified in a multi-spec run per the Resolution-text requirements) with `ledger-row --row {N}` (a non-zero exit: the Writer section), and log:

```
AUTO {time} — Ledger Phase 2: item #{N} auto-routed to backlog (defer-reason: {value}) — landing: born-ready. Reversibility: high.
```

**Standalone run (no pipeline run directory resolves — see `_shared/pipeline-run-dir.md`):**
there is no `staged/` directory or `decisions.md` to write to, and no Review Console to later
reconcile a staged file into a real record, as this `/claude-tweaks:ledger resolve` runs
outside any `/flow` or `/wrap-up` run, never because of the mode. Apply Phase 3's standalone
"create directly instead of staging" behavior inline here — create the record now via
the same dual-driver contract Phase 3 uses (`gh issue create` / `local-store.js`'s `writeRecord`),
and surface the auto-routing decision in this run's summary output in place of the `decisions.md`
entry above.

Remove the item from this phase's remaining set — it does not appear in the table below and does
not get an `AskUserQuestion` drill. Items whose blocker reason returns `false` (ambiguous, or
outside the five categories) fall through to the unchanged per-item drill below — the floor check
fails closed, exactly as if the capability were locked for that one item.

**Own-record check (#4413), for `ledgerNarrowing` and `ledgerRouteRemainder`.** Before auto-routing
an item, compare it with each record this run builds (the `#N`s in the ledger heading). When that
record stays open after this run (e.g. blocked externally) and already asks for the item's
outstanding work, never auto-route it, since the new record would duplicate that one: the item stays
`open` and falls through to the per-item drill below.

**`ledgerRouteRemainder` (`unattended` only) — the items the floor check above leaves behind.**
`ledgerNarrowing` (checked above) is `trusted`+; `ledgerRouteRemainder` is a stricter,
`unattended`-only capability that widens the *same* routing one step further — see
`_shared/autonomy-ceiling.md`. It is a separate mechanism from `queueWriteAutoFile` (which files
the *record itself* once staged, not whether an item gets routed here at all) — do not treat one
as an earlier unlock of the other. When `bookkeepingPermissions(ceiling).ledgerRouteRemainder ===
true`, after the narrowing check above, run the same `clearsFloor(blockerReason)` test again
against every item still `open` — items the narrowing step already routed are gone from this set
by construction, so this never double-routes one. For every item where it returns `true` and the
Own-record check does not exclude it: auto-select `Route to a record → Keep (backlog)` — the same restricted disposition
`ledgerNarrowing` uses and no other (`Fix anyway`, `Accept`, `Drop`, and `Defer → parked` are never
auto-chosen at any tier — this capability only widens *routing*, per the family's Non-Goals), stage
the record proposal exactly as Phase 3's `Keep` branch does, update status to `deferred` (note
`→ backlog`; the Resolution names the staged path, `staged/ledger-record-{slug}.md`, spec-qualified in a multi-spec run per the Resolution-text requirements) with `ledger-row --row {N}` as the narrowing step does (a non-zero exit: the Writer section), and log — one field set beyond `ledgerNarrowing`'s line, since the report (below, and
`wrap-up/summary-template.md`'s "Routed to backlog" section) needs the new record's own ref and a
short description to render a row from:

```
AUTO {time} — Ledger Phase 2: item #{N} auto-routed to backlog as {ref} (defer-reason: {value}) — landing: born-ready — "{one-line description}". Reversibility: high.
```

At `supervised`/`trusted` (this capability locked), and for any item whose blocker reason still
returns `false` even under this wider check, nothing changes here — the item falls through to the
unchanged per-item drill below. "Nothing stays unresolved" holds at `unattended` only, Own-record exclusions aside.

**Control mode — every remaining item converges (#4620).** When `node "${CLAUDE_PLUGIN_ROOT}/bin/console-resolve.js" --ceiling --run "$PIPELINE_RUN_DIR"` prints `control-mode on` and `consoleAutoResolve true`, no remaining item reaches the drill below. Write every item still `open` as `{ "id": "ledger-{N}", "source": "ledger", "text", "status": "open", "deferReason", "belowFloor" }` to a session-temp JSON file — `deferReason` per `wrap-up/residue-sweep.md`'s `remedy: record` mapping (omitted when none applies), `belowFloor` (the name is the converge-input contract's; it means the route printed `digest`, whichever `rule` — keep each item's `rule` for the Resolution below) `true` only when `node "${CLAUDE_PLUGIN_ROOT}/bin/deferral-route.js" --defer-reason {reason} [--severity {severity}] --size {size} --priority {priority} --risk {risk} [--evidence '{evidence}'] [--run "$PIPELINE_RUN_DIR"] --agent-raised` prints `digest` (`false` on `file`, `refused` or any other outcome; no `deferReason`: no call, `false`), `{severity}` the row's `severity={severity}` token (`review/step3-routing.md`), else `high` for a `review`-phase row, else omitted — and run `node "${CLAUDE_PLUGIN_ROOT}/bin/console-resolve.js" --converge "{file}" --run "$PIPELINE_RUN_DIR"`. It writes every carried item's decision fact first, so run it BEFORE writing any `carried` row: the ledger writer refuses that text until its fact exists. Then, per printed `state`:
- `filed`: stage the printed `proposal` as Phase 3's `Keep` branch does, and write the row `deferred` naming the staged path.
- `digested`: append the digest entry per `_shared/materiality-floor.md`, and write the row `accepted` with the Ledger Resolution `_shared/materiality-floor.md`'s digest-label table gives the printed `rule`.
- `carried`: write the row `deferred` with Resolution `carried to the acceptance packet as {factId}` — `pack.js`'s `LEDGER_CARRIED_RE`, a complete deferral.

A staged `filed` item is then a `ledger-record-*` console item: refused or failed at create, it takes `--set-item {id} --resolution carried --ledger …` (the console's one carry route), never `--converge` again. `filingFailed: true` is only for an item whose stage-item write failed before any staged file existed. Exit 2, 3 or 6, or any `failed` entry, stops with `flow/failure-cards.md`'s Generic gate failure card naming each item — never a question.

After Phase 1 (and, when the capability is unlocked, after the narrowing above), only items that qualify for
neither — Phase 1's fix-now criteria nor the narrowing's floor check — remain `open`. Present the
full table once, upfront — it is not re-rendered per item as the drill below proceeds:

```
### Unresolved Open Items

| # | Phase | Item | Why not fixed now |
|---|-------|------|-------------------|
| {N} | {phase} | {description} | {specific blocker — one of `_shared/deferral-gate.md`'s `Defer-reason:` values} |
```

Immediately below the table, before starting the drill, tell the user once: *"No item here has a safe default, so each gets its own question below — but if several should get the same treatment, say so in your answer to the first one (e.g. via 'Other') and I'll apply it to the rest."* This is the only place the hint appears — it is not repeated per item, and it is plain text, not a presented button (see Guardrail below).

Both `parked` and `backlog` are valid stage destinations for a new work record (see `_shared/work-record.md` for the full stage vocabulary) — the user picks per item. Rough guidance to surface alongside each row if helpful (not a rule):

- **`parked`** when the item has a clear trigger ("revisit after P5 ships," "when consumer X exists")
- **`backlog`** (no stage label) when the item is a captured idea without a specific trigger yet — to be triaged later

For each item, run a two-step drill, chunked per `_shared/batched-item-drill.md`'s contract (the old one-`AskUserQuestion`-per-item shape exceeded a reasonable call count for any batch bigger than a handful of items):

**Guardrail:** No chunk of this drill may gain a shared "apply to all" option answered once for the whole chunk — the checkbox state (Step 2a) or each item's own distinct question (Step 1, Step 2b) *is* the per-item choice. Bulk routing is user-initiated via `Other` only, never a presented default. See Anti-Patterns: "Bulk-resolving open items without per-item user input."

**Step 1 (always).** Step 1 is a genuine three-way choice (Fix anyway / Route to a record / Close out) — a checkbox can't represent "which of three sets," so this step uses **bundled single-select chunking**: up to 4 remaining items' separate single-select questions in one `AskUserQuestion` call (chunked per the shared contract), each item keeping its own distinct question and its own three options:

- `question`: `"How do you want to handle item #{N}: {short description}?"`, `header`: `"Item #{N}"`
- Option 1 — `label`: `"Fix anyway"`, `description`: `"Address it now even though it expands scope"`
- Option 2 — `label`: `"Route to a record"`, `description`: `"Defer (new record, parked) or keep (new record, backlog) — staged for per-item approval before the record is created"`
- Option 3 — `label`: `"Close out"`, `description`: `"Accept, acknowledge, or drop it"`

None of these three options carries `(Recommended)` — Phase 1 already fixed everything fixable; every remaining item is a genuine judgment call with no safe default. Restate the free-text override hint (shared contract) in this chunk's first question.

**Step 2a (only for items that chose "Route to a record" in Step 1) — genuinely binary, so this step uses multiSelect chunking**: one `multiSelect: true` `AskUserQuestion` call per chunk of ≤4 items in the "Route to a record" subset, one checkbox per item — checked = `Keep` (new record, backlog), unchecked = `Defer` (new record, parked). No item is pre-checked — every remaining item is inherently ambiguous (that's why it wasn't auto-routed by the narrowing step above), so there is no sensible default to pre-check toward.

- `question`: `"Where should these items go? (checked = Keep/backlog, unchecked = Defer/parked)"`, `header`: `"Route items"`

**Step 2b (only for items that chose "Close out" in Step 1) — three-way (Accept / Acknowledge / Drop), so this step keeps bundled single-select chunking**, same shape as Step 1: up to 4 items' separate single-select questions per `AskUserQuestion` call, chunked over the "Close out" subset:

- `question`: `"How should item #{N} be closed out?"`, `header`: `"Close item #{N}"`
- Option 1 — `label`: `"Accept"`, `description`: `"Intentional, with stated reason"`
- Option 2 — `label`: `"Acknowledge"`, `description`: `"Ops item requiring action outside the codebase — filed as a trackable backlog record"`
- Option 3 — `label`: `"Drop"`, `description`: `"No longer relevant"`

None of Step 1/2a/2b's options carries `(Recommended)` — every remaining item is a genuine judgment call with no safe default (Step 2a's binary encoding is a checkbox with no pre-check, not a recommendation).

**Step 1 must fully resolve (across however many chunked calls it took) before Step 2a/2b begin** — which items go to 2a vs. 2b isn't known until Step 1's responses return.

**Wait for the user's reply at every chunk.** Do NOT pre-classify items, do NOT pick "obviously correct" resolutions, do NOT auto-route to "apply all" — every remaining item gets an explicit per-item response (a checkbox state or its own distinct question), across however many chunks the drill takes. The user may bulk-route by answering any chunk's `Other` free-text field with a bulk instruction (e.g., Step 1 `Other`: "apply Route to a record + Defer to all remaining items"; Step 2b `Other`: "Drop the rest") — apply it to all remaining like-classified items and skip individual encoding for those. This is the direct replacement for the old `all: {choice}` free-text convention — but the request must come from them, never a presented button at any step, at any level of the drill.

---

### Phase 3 — Apply user decisions

For each item, apply the user-chosen disposition; with a run dir, every status update in this phase is written with `ledger-row --row {N}` (a non-zero exit: the Writer section). **Each new work record (`parked` or `backlog`) requires the user's explicit choice for that specific item — never bulk-write without their per-item input.** Creating the record itself is a second, separate approval from the per-item disposition choice (`_shared/auto-mode-card.md`'s work-record-creation row) — `Defer`, `Keep`, and `Acknowledge` therefore **stage a record proposal**, never create the record directly, mirroring `wrap-up/leftover-routing.md`'s Auto mode behavior:

- `Fix anyway` → return to Phase 1 for that item, fix, commit, mark `fixed`
- `Defer` → stage a record proposal at `{run-dir}/staged/ledger-record-{slug}.md` (`Title:`/`Type:`/`Labels:`/`Defer-reason:` header + body, same staging shape as `leftover-{slug}.md` — see `wrap-up/leftover-routing.md` step 3). The body is composed via `specShapedBody` exactly as `leftover-routing.md` step 1 does, mapped from the ledger's own evidence: `header` = `'Trigger: {user-stated trigger}'`; `currentState` = the ledger item's evidence and affected files; `keyFiles: [{ path, change }]` = the ledger item's affected files, per the Key Files path rule: repo-relative file paths only, taken from explicit file tokens the item names (never guessed from prose), a trailing `:{digits}` or `:{digits}-{digits}` line suffix and a `#symbol` suffix stripped, no directories, out-of-repo files dropped, and `keyFiles` omitted when the item names no file — so build's micro-plan gate and dispatch's file-overlap grouping can read the record; `deliverables` = the fix as stated; `acceptanceCriteria` = the item's own verification (a test name, a grep, an observable behavior; a grep asserting that nothing matches is first run against a tree that still holds its target and seen to match, with `grep -F` for literal code text); `filedBy: 'ledger resolve gate'`; `provenance: { origin: 'ledger resolve gate', deferReason }` (the item's vocabulary value, per `_shared/deferral-gate.md`); footer `_Filed by \`ledger resolve gate\` via specShapedBody._`. Labels: scored (`risk:*`/`size:*` per `_shared/work-record.md`'s Scoring axis) + `parked` — spec-shaped and scored but not `ready`. An item whose own text names an open choice takes the `openQuestion` path (`needs:definition`, no `ready`, no scoring) — the escape hatch is not withheld from any branch. Update ledger status to `deferred`, the Resolution naming the staged path (`staged/ledger-record-{slug}.md`, spec-qualified in a multi-spec run per the Resolution-text requirements). Resolves at the Review Console's Queue writes section (which creates the record); log line carries `— landing: parked (defer-reason: {value})`
- `Keep` → same composition (`keyFiles: [{ path, change }]` included, Defer's Key Files path rule), backlog landing: no `Trigger:` header, `ready: true` + scoring (born-ready per `_shared/work-record.md`'s born-shaped `/wrap-up` row), `Origin: ledger resolve gate`. Update ledger status to `deferred` (note `→ backlog`; the Resolution names the staged path, `staged/ledger-record-{slug}.md`, spec-qualified in a multi-spec run per the Resolution-text requirements). Same two-surface resolution as `Defer` above; log line carries `— landing: born-ready (defer-reason: {value})`
- A bundled `ledger-record-*` member (`wrap-up/proposal-bundling.md`) keeps status `deferred`, its Resolution re-pointed to `staged/bundle-{n}.md` — the second terminal-to-terminal move `settleRow` allows, beside the `carried` move, in both directions (bundle and un-bundle). Under control mode a bundle whose create fails or is carried settles every member's row through `console-resolve.js --set-item bundle-{n}.md --resolution carried … --ledger`; outside it a failed create follows `refused-proposals.md`'s failed-execution rewrite, and the rows keep naming the still-staged `staged/bundle-{n}.md`.
- **No pipeline run directory resolves** (truly standalone `/claude-tweaks:ledger resolve`, outside any `/flow` or `/wrap-up` run — see `_shared/pipeline-run-dir.md`): no Review Console will ever read a staged file, so create the record directly instead, using the same dual-driver contract the console would have used, composing via `specShapedBody` exactly as the branches above (`keyFiles: [{ path, change }]` included, Defer's Key Files path rule) — an item whose own text names an open choice still takes the `openQuestion` path and files `needs:definition` (a label with no `recordPayload` parameter — append it at the create call) — with the reason **required**: a direct create without a valid `Defer-reason:` in the composed body is the same hard-gate violation `wrap-up/refused-proposals.md` refuses at the console (`_shared/deferral-gate.md`, "staged in a run directory or created directly"). When `bookkeepingPermissions(ceiling).ledgerNarrowing === true`, apply Phase 2's narrowing check inline here too (no wrap-up runs on this path, so there is no Review Console to centralize the auto-file decision through).
- `Accept` → record the user's stated reason in Resolution column. Update status to `accepted`
- `Acknowledge` (ops items only) → **stages a record proposal**, composed via `specShapedBody` with the born-ready label shape (`risk:*`, `size:*`, `ready`), scored per `_shared/work-record.md`'s Scoring axis, `Type: task`, `filedBy: 'ledger resolve gate'`, `provenance: { origin: 'ledger resolve gate (acknowledged)', deferReason: 'blocked-external' }`; footer `_Filed by \`ledger resolve gate\` via specShapedBody._` — `deliverables` = the human action ("do X in the dashboard"), `acceptanceCriteria` = the observable outcome; `keyFiles: [{ path, change }]` = the files the ops action names, Defer's Key Files path rule; there is no separate Manual Steps section (`/build` Step 2.5 triages the deliverable at execution time). An ops action that itself names an open choice takes the `openQuestion` path like any other item. An ops item is action still outstanding, just not something the agent can perform, so unlike `Accept`/`Drop` it must not disappear once the ledger file is deleted at cleanup. Update ledger status to `acknowledged`. Same two-surface resolution as `Defer`/`Keep`; log line carries `— landing: born-ready (defer-reason: blocked-external)`
- `Drop` → mark as `accepted` with reason "dropped per user — no longer relevant"
