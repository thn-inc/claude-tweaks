---
name: flow
description: Use when you want to run an automated build → test → review → polish → wrap-up pipeline on a work record without stopping between steps. Accepts record references (#N) only — design docs must be decomposed via /claude-tweaks:specify first.
argument-hint: "#N[,#M...] [worktree|current-branch] [no-stories] [no-polish] [no-deepen] [no-creative] [auto|interactive|hybrid|confirm] [keep-going] [parallel] [pre-authorize-merge] [cleanup-only] [step1,step2,step3]"
---

# Flow — Automated Pipeline

Run multiple lifecycle steps in sequence without stopping between them. Each step has a gate — if a gate fails, the pipeline stops and presents the failure.

```
/claude-tweaks:capture → /superpowers:brainstorming → /claude-tweaks:specify → /claude-tweaks:build → /claude-tweaks:test → /claude-tweaks:review → /claude-tweaks:design-wrapper polish → /claude-tweaks:wrap-up
                                                                                     ╰────────────────────────────────────── [ /claude-tweaks:flow ] automates this stretch ──────────────────────────────╯
                                                                                     ^^^^ YOU ARE HERE ^^^^   (polish + re-verify: frontend and not fast-lane)
```

## When to Use

- A spec is ready to build and you want to go from code to clean-slate in one command
- A brainstorming session produced a design doc, `/specify` decomposed it into specs, and you want to run those specs through the pipeline
- You trust the pipeline to catch issues at gates rather than stopping for manual checkpoints
- You want to batch a build + test + review + wrap-up session

### When NOT to Use

- The input is a design doc, not a spec — run `/claude-tweaks:specify {doc}` first
- The plan has tangled cross-task dependencies — tighten via `/claude-tweaks:specify` first. Don't rely on flow's shape gate (Step 2.6) to stop you: under flow's own default `auto` mode, a Step 2.6 hard-fail auto-resolves to "proceed anyway" with an `ops` ledger note rather than actually stopping the pipeline (it only stops in `interactive`/`hybrid` mode)
- When you expect significant review findings that need discussion

## Input

`$ARGUMENTS` is parsed as `#N[,#M...] [worktree|current-branch] [no-stories] [no-polish] [no-deepen] [no-creative] [auto|interactive|hybrid|confirm] [keep-going] [parallel] [pre-authorize-merge] [cleanup-only] [step1,step2,step3]` — see Syntax and Arguments below for what each token resolves to.

- `record-steps=#A:{steps};#B:{steps}` (producer-only) — one step list per record on a resumed multi-spec run; see `steps-and-gates.md`'s Per-record resume.

## Syntax

```
/claude-tweaks:flow #N[,#M...] [worktree|current-branch] [no-stories] [no-polish] [no-deepen] [no-creative] [auto|interactive|hybrid|confirm] [keep-going] [parallel] [pre-authorize-merge] [cleanup-only] [step1,step2,step3]
```

All bracketed tokens are optional and order-independent. `worktree` is the default git strategy when neither `worktree` nor `current-branch` is set. `keep-going` applies to multi-record runs only. Design doc paths are rejected at Step 2.7 — run `/claude-tweaks:specify` first.

**Flow defaults to `auto` mode** (its purpose is hands-off automation). In `auto` the Pipeline Config Manifesto runs as a **read-only FYI** — it computes and displays the policy levers, then proceeds without an approval stop. Pass `confirm` to re-enable the Manifesto approval gate, `interactive` for per-skill in-flow prompts, or `hybrid` for floor-gated prompts. See the mode arguments below.

### Arguments

| Argument | Required | Description |
|----------|----------|-------------|
| `#N[,#M...]` | Yes* | **Primary input.** One or more work record references (e.g. `#123` or `#123,#456`; grammar — notation, tokenization, classification — is `_shared/record-batch-input.md`'s contract) — a GitHub issue number under `work-backend: github-issues`, or (drop the `#`) a local record id under `work-backend: local-files`. Resolved, shape-gated, and materialized into `{run-dir}/work/{n}-spec.md` by `bin/materialize.js` (Steps 1 and 4; `materialize.md` in this skill's directory only on the failure or `work-backend: local-files` paths those steps name) — an unshaped record hard-stops the run with a pointer to `/claude-tweaks:specify #{n}`. `/flow` never selects or filters records — `/claude-tweaks:dispatch` does that and mints the run directory (`PIPELINE_RUN_DIR="{minted-run-dir}" /claude-tweaks:flow #{n}[,#{m}...]`); `/flow` claims its named targets itself at Step 2.8 (`claim-targets.md`), whether the invocation came from dispatch's hand-off or a human running `/flow #{n}` directly against any record carrying no live claim. `/wrap-up`'s Section E / `multispec-review-console.md` release step derives the claim's identity as `basename($PIPELINE_RUN_DIR)` — the same directory dispatch minted and flow adopted, not a separately threaded value. *Not required when a topic name is passed instead. **Design docs are not accepted** — run `/claude-tweaks:specify {design-doc}` first to decompose into records. See Step 2.7. |
| `worktree` | No | Use worktree git strategy — isolated workspace on a feature branch (this is the default for flow). See "Parallel Development with Worktrees" below. |
| `current-branch` | No | Override the default and commit directly on the current branch instead of creating a worktree. |
| `no-stories` | No | Skip automatic story generation even if UI files changed. By default, flow auto-generates stories when the build produces UI file changes. |
| `no-polish` | No | Skip the polish phase (and its re-verify gate) entirely. Overrides any explicit `polish` in the step list. Use when iterating fast on backend specs, when polish is not desired (one-off scripts, infrastructure-only changes), or when the user has already manually invoked Impeccable polish. The skill-load gate skips polish anyway on non-frontend specs; `no-polish` is the explicit user-facing escape hatch. |
| `no-deepen` | No | Skip the end-of-run **Depth Opportunities** survey. By default flow runs `/claude-tweaks:deepen`'s read-only analysis at the Pipeline Summary and surfaces shallow-module candidates as recommendations (it never refactors automatically — see Step 5). `no-deepen` skips the analysis entirely. Can also be defaulted off project-wide with `depth-survey: off` in `.claude-tweaks/policy.yml`. |
| `no-creative` | No | Skip the end-of-run **Creative Opportunities** survey. By default flow gates, then runs decline detection and the creative survey (`survey.md`) at the Pipeline Summary and surfaces ranked creative-command recommendations (it never runs the commands automatically — see Step 5). `no-creative` skips the survey call entirely. Can also be defaulted off project-wide with `creative-survey: off` in `.claude-tweaks/policy.yml`, mirroring `no-deepen`'s `depth-survey: off`. |
| `auto` | No | **Flow's default mode** — pipeline runs hands-off; Manifesto (Step 3) renders as a read-only FYI, no approval stop; silences branch-divergence-check, shape-check, and path-selection prompts. Full contract: `_shared/auto-mode-contract.md`. |
| `confirm` | No | Stay in `auto` but re-enable the Manifesto approval gate at Step 3; everything after approval still runs as `auto`. |
| `interactive` | No | Opt out of auto entirely — skills prompt in-flow as standalone; the Manifesto is skipped. Highest friction. |
| `hybrid` | No | Manifesto approval gate runs; downstream skills still prompt on reversibility/confidence-floor or severity-ceiling failures. Between `auto` and `interactive`. |
| `keep-going` | No | **Multi-spec only.** Continue the run after a HARD-GATE failure in one spec — remaining specs still run, committing into the same shared worktree. Failed specs surface in the consolidated Review Console's "Not run / Failed" footer. Use when specs are genuinely independent (no `blocked-by:` edges). The default is to stop on first failure because spec N+1 may build on spec N's correctness — `keep-going` inverts that safety, so it's opt-in. See `multi-spec.md`. On a single-spec/single-record run, `keep-going` has nothing to continue past — treat it as a no-op and note: "`keep-going` has no effect on a single-target run — it only applies when multiple specs/records are given." |
| `parallel` | No | **Multi-spec only, opt-in (#2677).** Build and test mutually independent records concurrently in per-spec worktrees, in dependency waves; review, polish and wrap-up stay sequential in the shared worktree, with one PR and one console. See `multispec-parallel-waves.md`. Without it, a multi-spec run is unchanged; it has no effect on a single-record run or under `interactive`. |
| `pre-authorize-merge` | No | Pre-authorizes this run's own merge (#2734): the Manifesto writes lever 13 `merge-authorization: pre-authorized` (source `arg`), so wrap-up's Auto-merge short-circuit merges once every HARD-GATE is green and `merge-check` returns `auto-merge` — no `confirm` gate, no final click (under `integration-model: pr-first` or `local-merge`). A human types it; no skill composes it. Ignored on a dispatch-bound run (`run-state.json` `dispatched: true` — rung 2's one-liner read, run for this check whatever rung decided the mode and fail-open on purpose, since a fresh human run has no `run-state.json` yet; a dispatched record's merge authority is its `auto:build` and `auto:merge` labels; the Manifesto logs a `SKIP`), and a no-op under `interactive` or on a multi-record run — treat it as one and note at Step 1: "`pre-authorize-merge` has no effect — {interactive mode runs no Manifesto | a multi-record run's consolidated console never auto-merges}." Rules: `manifesto.md`'s Merge authorization default. |
| `cleanup-only` | No | Valid only when the resolved step list includes `wrap-up` (e.g. `/claude-tweaks:flow {target} wrap-up cleanup-only`) — a dedicated teardown-only entry point (#298): the caller's teardown-only follow-up call needs `wrap-up`'s cleanup route (`[IL-116]`) but not its full review/reflection semantics. Under `cleanup-only`, `/claude-tweaks:wrap-up` skips Phases 1-4 (reflection, routing, settle, close) and runs only `cleanup-procedures.md`'s cleanup items; `/flow`'s own Step 5 treats the run the same way it already treats a step list where `wrap-up` is *absent* — skip the nothing-left-behind ledger gate and the Creative/Depth surveys, render the "Flow: Steps Complete" note (see `steps-and-gates.md`'s "Partial step lists" section). On a step list that does not include `wrap-up`, the flag is a no-op — note it in the pipeline output, the same convention `keep-going` uses for its own no-op case: "`cleanup-only` has no effect — `wrap-up` is not in the step list." **Does not exempt Step 1.5** — this flag is read only after Step 1's materialize hard gate has already run, so routing a teardown call through `/flow {target} wrap-up cleanup-only` for a record whose triggering failure *was* that gate reproduces the identical STOP rather than reaching cleanup (`#1766`). `/claude-tweaks:dispatch`'s own teardown call sidesteps this by invoking `/claude-tweaks:wrap-up {target} cleanup-only` directly, never through `/flow` — see `dispatch/two-call-gate.md` §5. |
| `[steps]` | No | Step argument(s). Single step = resume from that step onward. Comma-separated steps = run exactly those steps. Default (no steps): `build,test,review,polish,wrap-up` (re-verify is bundled with polish). |

**Full mode prose** — every fact behind the `auto`/`confirm`/`interactive`/`hybrid` rows above, and the per-mode Manifesto-behavior table (Step 3) — lives in `mode-table.md` in this skill's directory; read it before choosing a mode for anything beyond the common case.

Flow always uses **subagent** execution strategy — its purpose is hands-off automation. The `batched` option (which pauses for human review) is not available in flow; use `/claude-tweaks:build batched` directly instead.

### Input resolution

1. **Record reference(s)** (e.g., `#123` or `#123,#456`; under `work-backend: local-files`, drop the `#`) → **Record mode** — shape-gated by `bin/materialize.js --check` (Step 1) and materialized by `bin/materialize.js` (Step 4); an unshaped record stops the run with a pointer to `/claude-tweaks:specify #{n}`. Checked first, since a leading `#` (or, under `work-backend: local-files`, a bare id that resolves to an existing record) unambiguously means record mode. `/claude-tweaks:dispatch` is the primary caller of this form (`PIPELINE_RUN_DIR="{minted-run-dir}" /claude-tweaks:flow #{n}[,#{m}...]`) — a human can also run it directly against any record carrying no live claim. A single record runs the standard single-spec pipeline below, built from the materialized file. Multiple records (`#A,#B`) run **Multi-spec mode** (below), each materializing to its own file under the shared run's `spec-{id}/work/` subdirectory (see `materialize.md`'s Multi-record layout and `multi-spec.md`) — they run sequentially in one terminal (see Multi-Spec Sequential Flow below); for true parallel execution, use separate terminals with `worktree` mode, or the opt-in `parallel` token for in-run waves (`multispec-parallel-waves.md`). When `/claude-tweaks:dispatch` is the caller (a bundle group — see `dispatch/SKILL.md` Step 5), the run identity it minted and threaded in as `PIPELINE_RUN_DIR` is what every record's `/wrap-up` release step reads (`basename($PIPELINE_RUN_DIR)`) — no separate value to thread.
2. **Topic name** (e.g., `meal planning`) → search the configured `work-backend` for a matching record. If found, use record mode. If only a design doc exists at `docs/superpowers/specs/*-design.md`, **stop and route to `/claude-tweaks:specify`** (see Step 2.7) — design docs are no longer executable directly by `/flow`.
3. **Design doc path** → **rejected** at Step 2.7 with a routing message to `/claude-tweaks:specify`. Design-mode flow was removed because it bypassed the granularity contract — design docs describe multi-phase programs, not agent-sized work units.

### Automatic story generation

After build completes, flow checks the build output for UI file changes — the same trigger-extension/trigger-path rules as `/claude-tweaks:design-wrapper`'s Layer 3 sniff (for the canonical list, read `frontend-detection.md` in that skill's directory). If UI files changed and `no-stories` was not specified:

1. Auto-detect the dev server URL using `dev-url-detection.md` in `skills/_shared/`
2. Run `/claude-tweaks:stories` with the detected URL. When journey files exist in `docs/journeys/` (created by `/build` Common Step 6), the stories step ingests them before browsing — the `journey:` field is set on derived stories, source files are inherited from the journey's `files:` frontmatter, and browsing is enrichment rather than fresh discovery for journey-documented pages.
3. Generated stories feed into `/claude-tweaks:test` (which validates them as part of the test step)

If no UI files changed, or `no-stories` is set, the stories step is skipped.

### Examples

```
/claude-tweaks:flow 42                                              → full pipeline in worktree (default = auto): build, test, review, polish, wrap-up; Manifesto shown as FYI, no approval stop
/claude-tweaks:flow 42 confirm                                      → same, but stop at the Manifesto approval gate first (inspect/override levers), then run auto
/claude-tweaks:flow 42 interactive                                  → opt out of auto — per-skill in-flow prompts, no Manifesto
/claude-tweaks:flow 42 current-branch                               → full pipeline on current branch (no isolation)
/claude-tweaks:flow 42 no-stories                                   → full pipeline in worktree (skip stories even if UI changed)
/claude-tweaks:flow 42 no-polish                                    → full pipeline without polish phase
/claude-tweaks:flow 42 no-deepen                                    → full pipeline, skip the end-of-run depth-opportunities survey
/claude-tweaks:flow 42 no-creative                                  → full pipeline, skip the end-of-run creative-opportunities survey
/claude-tweaks:flow 42,45,48                                        → multi-spec sequential, all specs in one shared worktree
/claude-tweaks:flow 42,45,48 keep-going                             → multi-spec, continue past HARD-GATE failures (independent specs only)
/claude-tweaks:flow 42,45,48 parallel                               → multi-spec, independent records build+test concurrently in waves; one PR
/claude-tweaks:flow 42 pre-authorize-merge                          → full pipeline; this run merges itself once every gate is green — no confirm gate, no final click
/claude-tweaks:flow meal planning                                   → resolve to spec by name (rejected if only design doc exists)
/claude-tweaks:flow docs/superpowers/specs/migration-design.md      → REJECTED — run /specify first; flow only accepts record references and specs (auto does not silence this)
```

For resume-from-step and explicit-subset variants (`/flow 42 review`, `/flow 42 review,wrap-up`, etc.), see `steps-and-gates.md` ("Step Arguments" section) for the full enumeration.

## Allowed Steps, Step Arguments, and Gate Behavior

For the full Allowed Steps reference (which skills are pipeline-eligible), Step Arguments rules (resume vs explicit subset, auto-inserts, `no-polish` semantics), Gate Behavior table, and the canonical polish-phase decision tree, read `steps-and-gates.md` in this skill's directory.

### On Gate Failure

When a gate fails, the pipeline stops immediately and renders a failure card. Two card shapes exist (generic vs. "polish broke verification"); both templates and the picker live in `failure-cards.md` in this skill's directory. Load `failure-cards.md` only when a gate has actually failed — the success path uses Step 5's Pipeline Summary instead.

## Execution

### Step 1: Validate Input

0. **Normalize `PIPELINE_RUN_DIR` first.** A relative `.claude-tweaks/pipelines/…` value (a PR body's Resume line, #6421) becomes `$RUN_ROOT/<value>` (`resolve-run-dir --root-only`) — that absolute path is `$PIPELINE_RUN_DIR` for the rest of the run, children included, never the cwd's.
1. Parse `$ARGUMENTS` — extract record reference(s) (`#N` / `#A,#B`) or topic name, detect `worktree`, `current-branch`, `no-stories`, `no-polish`, `no-deepen`, `no-creative`, `keep-going`, `parallel`, `pre-authorize-merge`, `cleanup-only`, the mode keywords (`auto` / `interactive` / `hybrid` / `confirm`), plus optional step list. **Resolve the mode** in this order (first match wins):
   1. Explicit mode keyword in `$ARGUMENTS` — `interactive` / `hybrid` / `confirm` / `auto`. (`confirm` means "auto mode, but gate the Manifesto"; see Step 3.)
   2. **Dispatch binding → `auto`** (#3372). When `$PIPELINE_RUN_DIR` is set, resolves under `$RUN_ROOT` (`_shared/pipeline-run-dir.md`'s anchoring check, the rule Step 3's adoption applies, `[IL-127]`), and its `run-state.json` parses with `dispatched: true` (stamped by `/claude-tweaks:dispatch`'s `record-worktree --dispatch`), the mode is `auto` — whatever the `auto-mode` policy says. One fail-open read prints `dispatched` or nothing: `node -e 'try{const r=process.argv[2];if(r){const t=require(process.argv[1]+"/bin/lib/stage-item/write.js").resolveTarget({runDir:r});if(t.ok&&JSON.parse(require("fs").readFileSync(t.dir+"/run-state.json","utf8")).dispatched===true)console.log("dispatched")}}catch{}' "${CLAUDE_PLUGIN_ROOT}" "$PIPELINE_RUN_DIR"`. Any other outcome falls through to rung 3 unchanged and never stops the run: `PIPELINE_RUN_DIR` unset, a run dir that fails the `$RUN_ROOT` anchoring check, a missing or unparseable `run-state.json`, or `dispatched` absent or not `true`. Log nothing to `decisions.md` here — Step 3's adoption check tolerates only claim-log lines before the Manifesto, so the Manifesto's Mode row names this source instead (`manifesto.md`'s Source values).
   3. `auto-mode` policy — `AUTO_MODE=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values auto-mode)`: `default-off` → `interactive`; `default-on` → `auto`; empty (unset) → fall through.
   4. **Intrinsic default → `auto`.** Flow is hands-off by purpose — auto unless a param or `auto-mode: default-off` lowers it (never on a dispatch-bound run — rung 2).
2. Determine record mode (`#N` / `#A,#B`, or a bare id under `work-backend: local-files`) or topic-resolution mode (name) — per Input resolution above. A path argument is held until Step 2.7 (pre-flight) where it's checked against the design-doc rejection rule.
3. **Git strategy defaults to `worktree`** — same default as `/build`; flow never prompts. Resolution order:
   1. Explicit argument: `worktree` or `current-branch` in `$ARGUMENTS` — always wins
   2. Otherwise `GIT_STRATEGY=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values git-strategy)` — the policy setting, else the resolver's schema default `worktree` (see `/claude-tweaks:build` default resolution)

   Do NOT prompt for git strategy — resolve it silently from the above. This is passed through to `/claude-tweaks:build` and controls isolation. Flow always uses `subagent` execution — never prompted. Pass `subagent` as an explicit argument in the `/claude-tweaks:build` invocation (Step 4) rather than relying on `/build`'s own default-resolution chain — keeping flow's execution-strategy guarantee independent of `/build`'s own policy resolution.

   **Already inside an isolated worktree session.** No automatic check detects an invoking session already inside a linked worktree, so the `worktree` default would add a sibling worktree. An explicit `current-branch` argument is the escape hatch; nothing resolves it automatically, so weigh it as a judgment call.
4. Validate step list is in lifecycle order and apply the auto-inserts and override rules from `steps-and-gates.md` ("Step Arguments" section): auto-insert `test` before `review`, treat literal `re-verify` as a no-op, and drop `polish` when `no-polish` is set. A `record-steps=` token replaces the step list.
5. Shape-gate every target record now, one `node "${CLAUDE_PLUGIN_ROOT}/bin/materialize.js" {n} --check` per record (the hard gate only, no write; in parallel, every failure reported together) — this subsumes the design-doc rejection (2.7). Exit 1 (unshaped, or an invalid `Design-intent:`) stops the run before Step 2 with a pointer to `/claude-tweaks:specify #{n}`. Read `materialize.md` only on a non-zero exit (exit 2: unresolved, or `gh` absent → its `--record-json` path) or under `work-backend: local-files`.
6. If a path was given in the argument: it is rejected as a design doc (Step 2.7 enforces). If a topic name was given: resolve to a record; if only a design doc exists for that topic, stop and present the routing message.
7. If validation fails → **stop before starting**
8. **Create the open items ledger — here only when no new worktree is coming** (#3036): Step 1.3 resolved `current-branch` (no worktree is ever created or adopted for this run). Create it using `/claude-tweaks:ledger`'s create operation. The `{feature}` name matches the execution plan that build will create. This file tracks findings and operational tasks across all pipeline phases. See `/claude-tweaks:ledger` for status lifecycle and phase taxonomy. **Log the creation** (#1800) — only when Create actually wrote the file, never when it already existed — `review/code-mode-steps.md`'s QA Ledger Check reads this line to distinguish "the ledger was created" from "creation was skipped": `AUTO {time} — flow: created open-items ledger {path}. Reversibility: n/a.` **Otherwise** (every `worktree`-strategy run — whether this run will create a new worktree or adopt the one the session is already in): skip creation here. An untracked ledger written now would make the Adopt-or-create clean-tree check (`git status --porcelain`, `_shared/worktree-setup.md`) treat an already-isolated worktree as dirty and abandon it, and under `worktree-always` a `docs/plans/` write from the main checkout is denied regardless. The ledger is created right after the worktree exists instead — `build/worktree-setup.md` Step 4.6 (single-spec) or `multi-spec.md`'s "Shared worktree" step 1 (multi-spec) — and both log the same line. Any ledger-bound note Step 2 generates before that point (2.5's divergence `ops` entry, 2.6's shape-check `ops` entries) is logged to `decisions.md` as it occurs and appended to the ledger as an `ops` row by whichever step creates it.

### Step 2: Pre-flight Checks

A dispatch-capability preflight, five checks, then a route, before pipeline starts. Each check can return OK / WARNING / BLOCKED.
- 2.4 — Dispatch-capability preflight (#4555). When the step list includes `build`, on every entry — fresh, or a resume (a step-list resume or an adopted `PIPELINE_RUN_DIR`) — probe for an `Agent`/`Task` tool with `_shared/subagent-dispatch-core.md`'s no-`Agent` probe, before 2.5-2.8, so a host that can never build leaves no claim or draft PR behind. A step list without `build` skips it (review's run-level **Independence: degraded** caveat covers that run). None found → stop BLOCKED per `build/execution-mode-policy.md`'s No-dispatch host section (resume command, `SKIP` line, `build-test-blocked` under dispatch); never implement plan tasks inline.
- 2.5 — Branch-divergence check (branch ahead/behind)
- 2.6 — Shape check (structural coupling, hard-fail on cross-task deps)
- 2.7 — Design-doc rejection (granularity contract — records only, not design docs). **Path / topic input only** — a record reference is never a file path, so this ambiguity doesn't arise for `#N` input; `materialize.md`'s Step 1 hard gate is the equivalent granularity check there.
- 2.7b — Blocker landing, if invoked with one record; skipped under `work-backend: local-files`, an unresolved topic name, or a step list with neither `build` nor `test`: one `preflight-records.js {n} --blocker-landing` call (none under `body-text` if Step 1's `--check` gave `bodyBlockedBy: []`); an `open`/`unlanded`/`hollow` out-of-run blocker or failed call stops before 2.8 claims (`validation.md`).
- 2.8 — Claim the targets. Skip all of it — no mint, no call — under `work-backend: local-files`, an unresolved topic name, or a step list with neither `build` nor `test` (`--steps` below is the backstop). Otherwise a direct invocation (`$PIPELINE_RUN_DIR` unset) first mints the run dir and runs the file-overlap warning (`claim-targets.md`'s "Resolve this run's identity" and "File-overlap warning"). Then claim all targets in one call (`{steps}` = Step 1's step list, comma-joined; `--keep-going` only in `keep-going` mode):
  `node "${CLAUDE_PLUGIN_ROOT}/bin/claim-targets.js" --run-id "$(basename "$PIPELINE_RUN_DIR")" --targets {n}[,{m}…] --steps {steps} [--keep-going] --run "$PIPELINE_RUN_DIR" [--resume-pr "$RESUME_PR"]`
  Add the `--resume-pr` pair only when the invocation carries `RESUME_PR=<url>` (`dispatch resume`, #4588).
  Exit 0 → Step 3 (claimed, or already this run's). Exit 3/4/5/6/7 (contested or in-flight / transient / unverified / claims branch uncreatable / claim permission denied) → stop before the Config Manifesto. Exit 2 → the MCP path when `gh` is absent, else a hard stop. Read `claim-targets.md` only on a non-zero exit or a non-empty `skipped` array (its cards, cleanup, MCP procedure).
- 2.9 — Express route. `express-lane` resolves `true` (checked first: `resolve-policy.js --values express-lane`), one record reference, no step list (every `/claude-tweaks:dispatch` call passes one, so a dispatched call never enters it), `PIPELINE_RUN_DIR` unset on entry, mode `auto` and the `worktree` strategy → read `express-entry.md` in this skill's directory and follow it before Step 3: an eligible `express-lane.js gate` verdict takes `_shared/express-lane.md`'s single agent instead of Step 3 onward. Otherwise skip the read.

Any hard fail, rejection, or claim contest stops the pipeline before the Config Manifesto runs. Read `validation.md` in this skill's directory for 2.5-2.7b's detailed procedure.

### Step 3: Pipeline Config Manifesto (front-loaded policy)

**Adopt-if-set, before creating:** a `PIPELINE_RUN_DIR` set on entry is classified by `steps-and-gates.md`'s **Adopting an inherited run directory** (`flow-preflight.js`'s pack): case 1 has `config.yml` (adopted as-is); case 2 holds only Step 2.8's claim lines (a mint, initialized in place); case 3 holds other run content (recovered there); case 4 (missing or unanchored) and case 5 (unset) create fresh.

It runs after pre-flight passes, so a run that would not start collects no levers. In every mode except `interactive`, it computes the levers (scope-creep, overlap, design-intent, leftover-default, auto-fix-threshold, review-auto-apply-ceiling, tidy-aggressiveness, ceremony-profile, model-stance, merge-verification, design-critique, merge-authorization) from the precedence chain and writes `config.yml` + initializes `decisions.md` in `$RUN_ROOT/.claude-tweaks/pipelines/{ISO-timestamp}-{spec-slug}/`. What differs by mode is whether it **stops** — `auto` (default) is a read-only FYI, `confirm`/`hybrid` gate on approval, `interactive` skips the Manifesto entirely; the full per-mode Manifesto-behavior table lives in `mode-table.md` in this skill's directory.

**This is the first bookend** (`_shared/auto-mode-contract.md`) — informational in default `auto`, where the one user-facing stop is the end Review Console. After it, no downstream skill re-asks these levers; they read `config.yml`.

Export that directory — created or adopted — as `PIPELINE_RUN_DIR` so every downstream skill resolves this same run per `_shared/pipeline-run-dir.md`; a multi-spec run exports the per-spec `spec-{N}/` subdirectory instead of the parent (see `multi-spec.md`).

**`auto`, adoption case 2 or 5:** case 4, or a case 5 Step 2.8 did not mint, first creates the dir (after case 5's resume check): `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" resolve-run-dir --spec-slug "{spec-slug}" --create`, exporting the printed path. Judge each unlabeled record (`_shared/ceremony-check-invocation.md`; no `CEREMONY:` line → `failure-cards.md`'s gate `ceremony-check`), or skip it as `:skipped` under `manifesto.md`'s skip rule (another record labelled `ceremony:standard`, this one not `size:low`), then run this and print its stdout (the FYI table) verbatim:
`node "${CLAUDE_PLUGIN_ROOT}/bin/manifesto-write.js" --run "$PIPELINE_RUN_DIR" --mode auto --mode-source {arg|dispatch|policy|default} --ceremony {n}={fast-lane|standard}[:judged|:skipped][,…] [--pre-authorize-merge]`
`--mode-source` is Step 1's deciding rung; `--ceremony` takes each record's label, `:judged` when judged here, `:skipped` when skipped; `--pre-authorize-merge` only for the typed token. Exit 0 → Step 4. Exit 3 → case 1. Exit 2 on an already-headed `decisions.md` → case 3. Other exit 2, or exit 1 → finish by hand. Read `manifesto.md` only for `confirm`/`hybrid`, a case-1 or case-3 adoption, or a non-zero exit, and only after Step 2.8 passes (#724) — with `config.yml` present, as one composed bundle: `node "${CLAUDE_PLUGIN_ROOT}/bin/compose-context.js" --run "$PIPELINE_RUN_DIR" --step manifesto "${CLAUDE_PLUGIN_ROOT}/skills/flow/manifesto.md"`, then read `$PIPELINE_RUN_DIR/context/manifesto.md`; with no `config.yml` yet, read `manifesto.md` directly and never pre-write `mode` alone; if the compose command is unavailable or exits non-zero, read the named source files directly. Only `confirm`/`hybrid` also read `manifesto-confirm.md` — never open that companion file for an `auto` run (#657).

### Step 4: Run Pipeline

For each step in order:

1. **Announce** the step. **Single-spec runs (no multi-spec manifest):** narrate `## Flow: Running {step} ({N}/{total})` as free text ({N}/{total} = this step's position among the resolved step list) — a deliberate exception to the mechanical-coupling rule below, since there is no `manifest.yml` for a single-spec run to write, and therefore nothing to couple the banner to (#690). **Multi-spec runs:** do NOT narrate the banner — call `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" spec-status --run "$MULTISPEC_PARENT_DIR" --spec {n} --status running --phase {step}`, which writes this spec's `manifest.yml` status transition and prints the banner in the same call, so the banner can't silently stop firing independently of the mechanical state it's supposed to reflect. See `multi-spec.md`'s "Phase-progress banner and per-spec completion summary" section for the full command contract, including the wrap-up-exit completion line.
2. **Execute** the full skill as documented in its own SKILL.md. For `build` in record mode, materialize each record **inside the run's worktree**, created first (`materialize.md`'s worktree-first ordering), passing an unlabeled record's Manifesto-time ceremony verdict as `--ceremony` and the worktree-local run dir (worktree root for `$RUN_ROOT`):
   `node "${CLAUDE_PLUGIN_ROOT}/bin/materialize.js" {n} --run-dir "{worktree-local run dir}" [--ceremony {verdict}]`
   Exit 0 → commit `work/{n}-spec.md`. Read `materialize.md` only on a non-zero exit, a `premise`/`drift`/`template` envelope field that is non-null, or under `work-backend: local-files`. Then invoke `/claude-tweaks:build #{n}[,#{m}...]`, which reads that file as its spec. **This must be a literal `Skill`-tool invocation of `/claude-tweaks:build`, not a hand-rolled equivalent** (e.g. a bare `EnterWorktree` + `Agent` dispatch): under `pr-first` (`_shared/integration-model.md`), `/build`'s Spec Step 1 opens the draft PR right after the materialize commit (`build/worktree-setup.md` Step 6, `bin/pr-early-open.js`) — non-skippable; a hand-rolled run skips it until the bookkeeping-stamps hook (`docs/hooks.md`, `[IL-131]`) blocks the first edit. Hand-executing anyway? Run that Step 6 yourself first, before any implementation code.
3. **Check the gate** — if the step fails its gate, stop the pipeline
4. **Check the context cap** — runs outside `interactive`, never a `MULTISPEC_PARALLEL_WAVE=1` wave member, after a passing gate — after `build`'s automatic `stories` and `polish`'s re-verify — with at least one step still to run. A multi-spec run takes `multi-spec.md`'s Context cap section instead of this item's `--next-steps` form. A session whose own prompt does not start with the `[dispatch-prompt: {run-id} {call}]` marker (a human-typed or Routine `/flow`, even resuming a `dispatched: true` run; `context-handoff.md`'s branch rule) leaves `wrap-up` out of `--next-steps` and skips the check when `wrap-up` is the only step left. A top-level single-spec run gauges only when two or more steps remain before `wrap-up` (or before the end, with no `wrap-up`): a one-entry list would not work there, because a single step resumes from that step onward (`steps-and-gates.md`'s Step Arguments). A dispatched call gauges with any step left, even one: its continuation template's "Stop after the test gate" sentence holds a one-entry `test` list to exactly `test`:
   `node "${CLAUDE_PLUGIN_ROOT}/bin/context-gauge.js" --run "/abs/path/.claude-tweaks/pipelines/{run-id}" --next-steps {remaining steps, comma-joined}`
   Gauging before `build`'s automatic `stories` ran (UI files changed, no `no-stories`, per "Automatic story generation") adds `--stories-owed` and puts `stories` first in `--next-steps` (before `test`); without `stories` in the list the gauge writes no handoff and the run continues in place.
   The run dir is a literal absolute path, never `$PIPELINE_RUN_DIR`: the gauge finds its caller by the run id in the command text. Only `over: true` with a `handoff` path hands off — then read `context-handoff.md` in this skill's directory; anything else (`over: false`, `handoff: null`, exit 2, non-JSON output) means continue in this agent.
5. **Pass context forward** — each step's output feeds into the next:
   - Step 2.5 → `build` receives `MERGE_CHECK_PASSED=true UPSTREAM_SHA={sha}` when Step 2.5 ran (worktree strategy + `branch-divergence-check: true` — see `validation.md`'s "Memo stamp" note). `build/worktree-setup.md`'s own pre-flight check consults this and skips its otherwise-duplicate fetch-and-compare when the stamped upstream sha still matches. Absent (standalone `/build`, `current-branch` mode, or `branch-divergence-check: false`) → `/build` runs its own check, fail-open.
   - `build` → check output for UI file changes and, if applicable, run `stories` — see "Automatic story generation" above for the full detection/dev-URL/invocation rule (not restated here).
   - `stories` → `test` receives the stories directory
   - `build` → `test` receives `VERIFICATION_PASSED=true` and `VERIFICATION_SHA={sha}` (so test skips redundant types/lint/tests when the tree hasn't changed since — see `verification.md` in the `/claude-tweaks:test` skill). Test still runs QA if stories exist.
   - `test` → `review` receives `TEST_PASSED=true` and QA results. Flow invokes `/claude-tweaks:review` with no explicit mode token — `review/SKILL.md`'s own Input resolution "Flow-context default" note detects `$PIPELINE_RUN_DIR` being set and resolves to **full** mode (code + visual review) on its own; flow need not pass `full` — passing it explicitly is harmless and resolves identically. The review skill delegates visual review to `/claude-tweaks:visual-review`, which handles its own browser **and** dev-server resolution:
     - **Browser + reachable app:** `/visual-review` runs the full visual review. Dev URL resolution (`dev-url-detection.md`) applies worktree awareness (a port serving the *main* checkout is rejected) and, in auto + worktree (flow's default), **auto-starts an ephemeral dev server on a free port** so the browser reviews *this* worktree's code. QA data is consumed when available.
     - **No browser backend (`playwright-cli` not installed):** `/visual-review` reports the detection failure with install instructions. Review falls back to code mode. Flow notes: "Visual review skipped — no browser backend available."
     - **No reachable app and no dev command to start one:** `/visual-review` logs the gap and falls back to code mode. Flow notes: "Visual review skipped — no dev server and no start command."
     - The ephemeral server (if started) stays up for the rest of the run and is torn down by `/wrap-up` cleanup (Section D) — or, in multi-spec runs, once at the end by `/flow`.
   - `review` → `polish` (when `no-polish` not set and `ceremony-profile` is not `fast-lane` — roster tag `polish`, `_shared/ceremony-profile.md`) — gate and invoke per `steps-and-gates.md`'s Polish-phase decision tree. See "Polish phase execution" below for the dispatch logic.
   - `polish` → `re-verify` (only when polish modified code) — invoke `/claude-tweaks:test skip-qa`. See "Re-verify execution" below.
   - `polish` (or `re-verify`) → `wrap-up` receives the review summary, polish results, and verdict. Skill observations (`build/skill` and `review/skill` ledger entries) carry forward via the ledger file for wrap-up's Skills curation row.
6. **Ledger carries forward** — each step reads and appends to the open items ledger (see `/claude-tweaks:ledger` for all operations). Unlike conversation context (which may be compressed), the ledger is a file — it survives context window limits.

#### Polish + re-verify execution

Runs only when the polish phase actually dispatches. Read `polish-execution.md` in this skill's directory then — it carries the `/claude-tweaks:design-wrapper polish` invocation and its stop-the-pipeline error posture, the per-invocation ledger entry, the `AUTO`/`STAGED` `decisions.md` writes for `commands_invoked` and `staged_suggestions`, and the `/claude-tweaks:test skip-qa` re-verify plus its one-cycle cap. Skip the read when polish is skipped.

### Step 5: Present Pipeline Summary

**This whole step is conditional on `wrap-up` being in the resolved step list** — general, not caller-specific. A subset ending short of `wrap-up` (`build,test`, `build,test,review`, …) skips all of it — gate, both surveys, summary template — and renders the lightweight completion note in `steps-and-gates.md`'s **Partial step lists** section instead, which owns the rule and its rationale (an unfinished run must not assert completion; the ledger gate, never silenced by `auto`, cannot be answered headlessly mid-pipeline). Read it before rendering anything here.

**Nothing-left-behind gate** (`wrap-up` in the step list only)**:** Run the resolve gate from `/claude-tweaks:ledger`. If any item has status `open`, present it for resolution -- no item may remain `open`. The pipeline cannot complete with unresolved items.

**Creative Opportunities survey (v4.5.0).** Before rendering the summary, and when `no-creative` was not set (nor `creative-survey: off` in `.claude-tweaks/policy.yml`), gate the survey, then (on `proceed`) run decline detection (compares prior recommendations cache against the new diff to suppress repeatedly-declined items) and invoke it, per `survey.md`. Returned recommendations render as a Creative Opportunities block (template below) before Next Actions; empty or `{skipped}` returns omit the block. When `no-creative` is set, skip decline detection and the survey call entirely and omit the block — mirrors `no-deepen`'s handling of the Depth Opportunities survey below.

**Depth Opportunities survey.** Also before rendering the summary, run the depth survey — the responsible way a hands-off `/flow` captures `/claude-tweaks:deepen`'s value. After the pre-check passes (source modules changed, `no-deepen` not set), invoke `/claude-tweaks:deepen <changed-source-files>` with `$PIPELINE_RUN_DIR` set, which runs `/deepen`'s **analysis-only** path (module mapping + deletion test + leverage ranking — read-only). It returns ranked candidates **without applying any refactor** — at most, narrow collapse candidates stage validated `deepen-collapse-{n}.patch` proposals for the Review Console (`/deepen` Step 3's Auto mode, per `_shared/staged-patch.md`): staged, never applied in-run. Render the top candidates as a Depth Opportunities block (template below) before Next Actions; no candidates or a skipped pre-check omit the block. **`/flow` never runs the interactive interface-design step or modifies code for a depth candidate** — the block is a recommendation to run `/claude-tweaks:deepen` manually.

For both surveys' full procedures (wrapper/skill return handling, the depth pre-check and responsibility boundary) and the Creative Opportunities decline-detection algorithm, read `survey.md` in this skill's directory.

On successful completion of all steps (`wrap-up` in the step list), read `summary-template.md` in this skill's directory and render it — never on the failure path (see `failure-cards.md`).

---

## Multi-Spec Sequential Flow

When multiple record references are provided (e.g., `#42,#45,#48`), flow runs each record's pipeline **sequentially** in one terminal (the opt-in `parallel` token is the one exception — `multispec-parallel-waves.md`). Each completes its full pipeline (build → test → review → polish → wrap-up) before the next begins.

**Pre-flight enrichments (v4.6.4+):**
- **Dependency-aware ordering** — reads each target's `blocked-by:` dependency declaration (see `materialize.md`'s Populating the header), builds a DAG, hard-fails on cycles, and offers (or auto-applies in `auto` mode) topological re-ordering when the user's order violates the graph.
- **Merge-state gate (#2733)** — a target whose text requires an in-run prerequisite already merged to the integration branch is split out (with its in-run dependents) before claiming, logged, and given a re-run command — never asked; see `multispec-merge-gate.md`.
- **Pre-flight failure (#3351)** — a failed record pre-flight stops the run before claiming (one retry on a `gh` fetch failure), and a `gh`-absent run hands its MCP-fetched records in via `--records-json`; see `multispec-preflight-failure.md`.
- **Cross-spec conflict detection** — pre-flight scans each spec's `Files:` declarations; surfaces overlapping pairs as a footer line in the Pipeline Preview. Warning, not hard-fail.

**Failure handling:**
- **Default:** a HARD-GATE failure in one spec stops the remaining specs (compounding-risk safety).
- **`keep-going`:** opt-in flag that continues the run past HARD-GATE failures. Failed specs surface in the consolidated Review Console's "Not run / Failed" footer.
- **Shared worktree:** in `worktree` mode a sequential multi-spec run uses **one shared worktree for the whole run**, not one per spec. `/flow` creates it once up front (from the current local HEAD), runs every spec inside it (per-spec builds skip creation via `MULTISPEC_SHARED_WORKTREE=1`), and finishes the single branch once at the end. Per-spec worktrees apply only to separate-terminal parallel runs. Under the opt-in `parallel` token, a wave's independent records build and test in per-spec worktrees and merge back into the shared branch — see `multispec-parallel-waves.md`.

**Bookend architecture for multi-spec (v4.6.3+):** in `auto` or `hybrid` mode, per-spec Wrap-Up Review Consoles are **deferred** — `/flow` sets `MULTISPEC_REVIEW_DEFER=1` when invoking each spec's `/wrap-up`. After all specs complete (or `keep-going` finishes the run), `/flow` runs **one consolidated Review Console** that reads every per-spec `decisions.md` + `staged/` and surfaces all approvals in one batch. This preserves the bookend promise (Manifesto at start, one Review Console at end) regardless of N. See `multispec-review-console.md`.

For the full validation rules, dependency-ordering procedure, conflict-detection logic, run directory layout (per-spec sub-namespacing under one parent dir), environment variables passed to each per-spec invocation, and `keep-going` semantics, read `multi-spec.md`; the consolidated Multi-Spec Summary template lives in `multispec-summary.md`.

---

## Parallel Development with Worktrees

For the terminal-example syntax for true parallel execution, mode-selection guidance (worktree vs current-branch), the merge reconciliation procedure (merge order, conflict handling, conflict resolution prompt), and the post-merge summary template, read `worktree-merge.md` in this skill's directory.

---

## Next Actions

Next Actions in `/claude-tweaks:flow` are outcome-conditional and rendered as part of the Pipeline Summary (Step 5 success template) or Failure Card (see `failure-cards.md`). See `## Pipeline Summary template` above for the canonical markdown close-out block on success; see `failure-cards.md` for the per-failure-shape Next Actions blocks. There is no standalone Next Actions block here — the rendered block fires inside the success or failure template that matches the pipeline outcome.

## Component-Skill Contract

`/claude-tweaks:dispatch` is the only skill that invokes `/claude-tweaks:flow` as a caller (`PIPELINE_RUN_DIR="{minted-run-dir}" /claude-tweaks:flow #{n}[,#{m}...]` — see `dispatch/SKILL.md` Step 5, and the `/dispatch` section of `docs/skill-graph.md`). Unlike a nested component skill (`/simplify`, `/reflect`, `/deepen`, and the others this convention targets), `/flow` is never folded into a larger pipeline's own handoff — it creates and owns its own `PIPELINE_RUN_DIR` (Step 3) unless invoked with one already set to an existing (or minted-but-empty) run directory — both of dispatch's per-group Task calls do, and `/flow` adopts it either way (Step 3's cases 1 and 2) — and dispatch renders no console of its own that would supersede it (`dispatch/SKILL.md`'s Reporting section: a headless firing's durable trace is label state + `decisions.md`, not a rendered console). `/flow` therefore always renders its own outcome-conditional Next Actions (embedded in the success or failure template — see above), regardless of caller; there is no parent-vs-direct branch to detect.

## Anti-Patterns

| Pattern | Why It Fails |
|---------|-------------|
| Stopping the pipeline because the spec is "big" | Size isn't coupling — the Step 2.6 shape gate blocks on **structural** signals (cross-task deps, scope leak); under `auto`, further size-driven checks are forbidden (`_shared/auto-mode-contract.md`) |
| Inserting model-side reality-checks under `auto` | Concerns belong in the ledger or failure card, not blocking prompts — `_shared/auto-mode-contract.md` |
| Ignoring gate failures and restarting | Gates catch real problems — investigate before retrying |
| Running flow on specs with unmet prerequisites | Fails at build — check dependencies first |
| Hand-executing Step 4's materialize-and-commit prose without a literal `Skill`-tool call for `/claude-tweaks:build` | `/build`'s own Spec Step 1 is what opens the run's draft PR under `integration-model: pr-first` (`build/worktree-setup.md` Step 6) — a hand-rolled equivalent skips it silently and the gap surfaces only reactively, as a bookkeeping-stamps hook block on the first implementer edit (`[IL-131]`, #2732) |
| Using flow for interactive skills | Capture and specify need human decisions |
| Using `batched` execution in flow | Batched pauses for human review, contradicting flow's hands-off design — use `/claude-tweaks:build batched` |
| Ignoring open ledger items at pipeline end | The nothing-left-behind gate requires every item explicitly resolved |
| Treating `auto` as authorization to bulk-resolve the ledger | The resolve gate's Phase 2 is on `_shared/auto-mode-contract.md`'s "does NOT silence" list — every item needs explicit per-item user input |
| Creating a work record bypassing the Review Console's gate | Follows `_shared/auto-mode-contract.md`'s tiered stance (Approve-all / `consoleAutoResolve`) — pipeline phases never file directly outside it |
| Skipping test in the pipeline | Review depends on `TEST_PASSED` — skipping it reviews potentially broken code |
| Retrying polish after re-verify failure within the same flow run | The one-cycle cap prevents oscillation — surface the failure and require a fresh `/flow {spec} polish` to retry |
| Treating polish skip as a flow failure | Skips are normal (non-frontend spec, no Impeccable, `no-polish` flag, `ceremony-profile: fast-lane`, no audit findings + no refinement-set changes); the pipeline continues to wrap-up |
| Running re-verify without `skip-qa` | Browser QA is irrelevant after stylistic-only polish — `/test skip-qa` keeps the cycle fast; the Design CLI gate still runs |
| Using `no-polish` on a frontend spec by reflex | Polish is the value-add for frontend specs — set `no-polish` only when iterating fast or after a manual Impeccable polish |
| Auto-running creative commands surfaced in the Creative Opportunities block | Recommendations only — flow never executes Impeccable creative commands from survey output; the user invokes them |
| Applying a depth refactor inside flow | The depth survey never applies — at most it stages a validated collapse patch for the Review Console; architecture is low-reversibility, and the user (or an attended console) acts deliberately |
| Running the depth survey on a config-only or docs-only diff | Disproportionate cost — skip the survey when no source modules changed |
| Rendering the Depth Opportunities block when the survey found nothing | Empty means the abstractions are earning their keep, not that analysis was skipped — omit the block |
| Rendering the Creative Opportunities block when survey returned empty or skipped | Survey is heuristic — empty means "nothing matched the criteria," not "design is complete." Omit the block entirely |
| Skipping decline detection on re-runs of the same spec | The Creative Opportunities block becomes noise across iterations. Before survey: read the prior recommendations cache, compare to the new diff, increment declines for un-invoked recommendations |
