# Policy Schema — Canonical Config Lever Index

Every project-config lever claude-tweaks skills read, in one place — the way `_shared/work-record.md`'s Config Keys table indexes the work-record system's keys. `bin/lib/policy-schema.js` owns the same keys as data (name, type/enum, default) plus `auditPolicy(repoRoot)`, a deterministic validator. If this table and that file disagree, one of them has a bug — fix, don't fork.

`.claude-tweaks/policy.yml` is the canonical **and only** home for every lever below — no key in this table is read from CLAUDE.md. `worktree-always` is additionally enforced mechanically by `bin/lib/hooks/pre-tool-use.js`, which reads `policy.yml` directly. A recognized key still sitting in a project's CLAUDE.md no longer applies to anything; `auditPolicy()` reports it under `migratableKeys` and `/claude-tweaks:init --update`'s Config Home Drift check offers to move it. Sibling file: `.claude-tweaks/verify-scope.json` — `verify.js --scope`'s path-to-suite declaration (#1922); not a policy key, never read by `resolve-policy.js`.

## Canonical read path

`bin/resolve-policy.js` is THE canonical way skill prose reads any policy or run-config value:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" [--values | --all] [--run "$PIPELINE_RUN_DIR"] <key> [<key>…]
```

Carve-outs (which keys skip the `--run` overlay, and the in-process `worktree-always` read): moved to `_shared/policy-schema-coverage.md`'s "Canonical read path carve-outs" section (#5119, rail headroom). Cite that file, not this stub.

The `--values` and JSON output formats, the `${CLAUDE_PLUGIN_ROOT}` spelling, the precedence statement, the **Derived-default keys** (Shape A, Shape B) and `--all`: moved to `_shared/policy-schema-read-path.md` (#5216, rail headroom). Cite that file, not this stub.

## Metadata fields

The three human-facing fields every `POLICY_KEYS` row carries — `summary`, `category` and `tier`: moved to `_shared/policy-schema-read-path.md`'s Metadata fields section (#5216, rail headroom). Cite that file, not this stub. The mapping table below stays here.

| Section | Category |
|---------|----------|
| Worktree & execution | `pipeline-behavior` |
| Integration model | `merge-safety` |
| Project facts | `autonomy-trust` |
| Control mode | `autonomy-trust` |
| Dispatch & merge | `merge-safety` |
| Review | `pipeline-behavior` |
| Documentation | `housekeeping` |
| Harness-health budgets | `health-sweeps` |
| Health-sweep filing | `health-sweeps` |
| Code-health focus verticals | `health-sweeps` |
| Auto-mode levers | `pipeline-behavior` |
| Model profiles | `models` |
| Efficiency budgets | `housekeeping` |
| Deferral routing | `pipeline-behavior` |
| Additional levers | `housekeeping` |

## Key naming

Every key in `POLICY_KEYS` (and every `RENAMED_KEYS` replacement name) is a **flat kebab-case identifier** — `^[a-z0-9]+(-[a-z0-9]+)*$`, no dots. The full rule (why no dots, the `-floor`/`-ceiling`/`-cap` suffix vocabulary, one spelling per concept, renames only through `RENAMED_KEYS`, and the deliberate `auto-mode` keep verdict) lives in `_shared/policy-key-naming.md`; `tests/policy-key-naming.test.js` pins both files.

## Worktree & execution

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `worktree-always` | `policy.yml` only — no CLAUDE.md path exists | `/claude-tweaks:init`, `/claude-tweaks:build`, `_shared/git-discipline.md`; mechanically enforced by `bin/lib/hooks/pre-tool-use.js` | `false` (unenforced) | Whether covered operations must occur inside a linked git worktree — see `_shared/policy-schema-coverage.md` for exactly which |
| `execution-strategy` | `policy.yml` | `/claude-tweaks:build`, `_shared/git-discipline.md` | `subagent` | `/claude-tweaks:build`'s execution axis, one key with two value classes: `subagent`/`batched` set the default when no argument is passed (an explicit argument still overrides); `subagent-only`/`batched-only` lock the axis — the other value is not offered and a contradicting explicit argument is substituted with an inline notice (see build/SKILL.md's Execution axis paragraph). `execution.always` is a deprecated alias: `migrate` maps `subagent` → `subagent-only` and `batched` → `batched-only`; a malformed value null-migrates to the schema default (`subagent`, unlocked); when both keys are set, the `execution-strategy` line wins (uniform alias rule — the audit/init drift check surfaces the conflict) |
| `git-strategy` | `policy.yml` | `/claude-tweaks:build`, `/claude-tweaks:flow` | `worktree` | Default value of the Git axis when no argument is passed — matches /claude-tweaks:build's own documented default and /claude-tweaks:flow's intrinsic one. Set current-branch to opt a project out of worktree isolation by default; an explicit argument still wins, and worktree-always overrides both |

## Integration model

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `integration-model` | `policy.yml` | `/claude-tweaks:init` (Step 20 offer) | unset — computed at resolve time by `bin/resolve-policy.js`'s `detectIntegrationModel` (forge detection), never a schema literal | `pr-first`/`local-merge` — which backend a project integrates through. Explicit value validates and wins outright (ordinary enum validation, unconditional); detection runs only when the key is absent. See `_shared/integration-model.md` for the full resolution ladder, run-scoped pinning, and consumer table |
| `merge-verification` | `policy.yml` (per-run override via the Manifesto's `config.yml`, lever 11) | `/claude-tweaks:flow` Manifesto (lever row); merge-site consumers land in #560 | unset — derived at resolve time by `bin/lib/merge-verification.js` (wired through `bin/resolve-policy.js`), never a schema literal; see `_shared/policy-schema-coverage.md`'s derivation section | `merge-when-green`/`wait`/`off` — how much CI verification a merge into the integration branch requires. Explicit value validates and wins outright; derivation runs only when the key is absent — an invalid value surfaces as `invalid: true` (an empty `--values` line), never silently overwritten by derivation, exactly as `integration-model` above. `bin/resolve-policy.js` is the only resolution path — there is deliberately no in-process resolver twin (the merge sites read the lever through the CLI, `_shared/pr-first-merge.md` Step 2.5), so no second contract exists to diverge from it. `wait` is explicit-config-only (the ladder never derives it) — it is the runtime fallback merge sites degrade to when `--auto` arming is unavailable, not a default. Read via `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --run "$PIPELINE_RUN_DIR" --values merge-verification` |
| `merge-authorization` | `config.yml` only — the `/flow` `pre-authorize-merge` token or a live Manifesto `confirm`/`hybrid` override answer (lever 13); **never** `.claude-tweaks/policy.yml` (deliberate exclusion, see `_shared/auto-mode-contract.md`'s Bookend Architecture section) | `/claude-tweaks:flow` Manifesto (lever row); `wrap-up/review-console.md`'s Auto-merge short-circuit | `ask` | `ask`/`pre-authorized` — pre-authorizes, for this run only, that the run should merge itself once every HARD-GATE is green and the suite is proven. Read via `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --run "$PIPELINE_RUN_DIR" --values merge-authorization`; a `policy.yml` value is silently discarded by the resolver (falls back to `ask`, `source: default`) rather than winning as it would for every other lever — the one deliberate exception to the standard 4-level precedence chain. Its `POLICY_KEYS` row carries `policySourceExcluded: true` (#839), the generic flag both the resolver's discard and `auditPolicy()`'s `sourceExcludedKeys` finding key off — a project owner who sets it in `policy.yml` anyway gets a named, non-silent finding rather than a value that looks effective but never is. Registering a second such lever needs only that flag, no new code. |

## Project facts

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `project-maturity` | `policy.yml` (the machine flag; CLAUDE.md's Philosophy section holds a separate narrative description, not this flag) | `/claude-tweaks:init` Phase 3, `/claude-tweaks:build`, `/claude-tweaks:specify` | `greenfield` (absent or invalid value) | `greenfield`/`pre-launch`/`early-production`/`established` — scales `/build`'s test-discipline instruction and `/specify`'s decomposition strategy |
| `auto-mode` | `policy.yml` | `/claude-tweaks:flow`, `/claude-tweaks:tidy`, `/claude-tweaks:build` standalone | unset (each skill keeps its own default: `/flow` → `auto`; standalone `/build` and unattended `/tidy` → `interactive`) | `default-on` → `auto`, `default-off` → `interactive` (never for a `/flow` run whose run dir is bound `dispatched: true`, which resolves `auto`) — the default mode for an interactively typed `/claude-tweaks:flow`, standalone `/claude-tweaks:build`, and unattended `/claude-tweaks:tidy`; an explicit mode argument always wins |
| `integration-branch` | `policy.yml` only | `/claude-tweaks:routine`, `/claude-tweaks:dispatch`, `/claude-tweaks:wrap-up`, `/claude-tweaks:build`, `/claude-tweaks:flow`, `/claude-tweaks:assess-agent-autonomy`, plus the `SessionStart` worktree reaper (`bin/lib/hooks/worktree-reap.js` — the one non-skill consumer) — all via `_shared/integration-branch.md` | unset (each consumer keeps its own fallback; for the reaper that fallback is to reap nothing) | The branch where finished work lands and new work starts. Set it on any repo whose active development branch isn't its GitHub default — a `dev` → `staging` → `main` model — where the default is the one branch nothing should be measured against |
| `autonomy` | `policy.yml` | `/claude-tweaks:capture` (born-`ready` filing), `/claude-tweaks:backlog refine` (`refine-mode.md` Step 3's advisory trust consequence lines — the ceiling also decides whether that fetch runs at all, gated to `trusted`+ or `--trust` — and Step 3.6; its headless posture's machine-grant chain, `refine-headless.md`, reached via `--source routine\|sweep` or the deprecated `grant` alias), `/claude-tweaks:ledger`, `/claude-tweaks:wrap-up` (the bookkeeping capabilities below) — all via `_shared/autonomy-ceiling.md` | `supervised` | `supervised`/`trusted`/`unattended` — a **ceiling on autonomous action, not a level**. `bin/lib/issues/trust.js`'s per-class evidence (rendered read-only by `/claude-tweaks:help` and `/claude-tweaks:backlog overview`) moves the level; this lever only ever caps it — a class that has earned trust still cannot exceed the configured ceiling, and lowering the ceiling revokes immediately without destroying the evidence history. Resolved by `bin/lib/issues/autonomy.js` — `resolveCeiling` picks the tier by precedence, `permittedGrants` maps `(ceiling, trust row)` to a concrete permission set, and `bookkeepingPermissions(ceiling)` maps the ceiling alone (no trust row needed) to the bookkeeping capabilities `_shared/autonomy-ceiling.md`'s own table enumerates. `_shared/autonomy-ceiling.md` is the contract for all of this. `trusted` also unlocks born-`ready` filing for classes whose verdict is `clean`; `unattended` additionally unlocks machine-originated grants, gated behind the `grant-origination-enabled` opt-in below — `refine`'s headless posture is the one path that acts on it. At `supervised` — the default — trust is computed and displayed and never acted on, and none of the bookkeeping capabilities are unlocked |
| `trust-revert-window-days` | `policy.yml` | `bin/lib/issues/trust.js` (evidence engine), consumed by `_shared/trust-table.md`'s Fetch section | `14` | Minimum age in days since a closed record's tracker `closedAt` before its unreverted closing commit(s) count as known-good **operational** evidence in the trust table, alongside acceptance dispositions — see `_shared/autonomy-ceiling.md`. A malformed value (`0`, negative, non-integer) falls back to the default rather than throwing |
| `trust-evaluation-window-days` | `policy.yml` | `bin/lib/issues/trust.js` (verdict engine) | `30` | Lookback in days for a closed record to count toward its class's verdict. Unset: `30`; set: the integer; malformed (`0`, negative, non-integer): `30` with `invalid: true`. At or below `trust-revert-window-days`, only acceptance dispositions remain as evidence |
| `trust-follow-up-rate-max-percent` | `policy.yml` | `bin/lib/issues/trust.js` (verdict engine) | `30` | Follow-up share (percent) a class may show and still read clean. Unset: `30`; set: the integer; malformed (outside 0-100, non-integer): `30` with `invalid: true`. `0` restores zero tolerance |
| `grant-origination-enabled` | `policy.yml` | `/claude-tweaks:backlog refine`'s headless posture (via `bin/lib/issues/grant-gate.js`) | `false` | The reserved second opt-in `_shared/autonomy-ceiling.md` names (read as `grantOriginationEnabled` in `permittedGrants`) — `autonomy: unattended` alone never authorizes a machine-originated grant; this key is the other half. A human sets it deliberately in a project's `policy.yml`; no skill ever writes it |
| `fleet-daily-grant-cap` | `policy.yml` | `/claude-tweaks:backlog refine`'s headless posture (via `bin/lib/issues/grant-gate.js`) | unset (uncapped) | Positive integer capping how many machine grants the headless posture may issue per UTC day, counted from today-dated audit-comment markers. Absent means no cap — optional-when-absent, not a hard requirement of the machine-grant path |
| `risk-floor` | `policy.yml` | `/claude-tweaks:backlog refine`'s headless posture (via `bin/lib/issues/grant-gate.js` gate 5), `/claude-tweaks:accept`'s binary gate | `high` | `low`/`medium`/`high`/`always` — the risk tier at or above which `bin/lib/issues/oversight-floor.js`'s `exceedsOversightFloor` denies machine origination and requires a human review. `always` unconditionally denies regardless of the record's own tier. Shared with `size-floor` below — not prefixed `demo-`/`grant-`, since more than one consumer reads the same pair |
| `size-floor` | `policy.yml` | `/claude-tweaks:backlog refine`'s headless posture (via `bin/lib/issues/grant-gate.js` gate 5), `/claude-tweaks:accept`'s binary gate | `high` | `low`/`medium`/`high`/`always` — the size tier at or above which `exceedsOversightFloor` denies machine origination, symmetric with `risk-floor` above |
| `grant-sampling-every` | `policy.yml` | `/claude-tweaks:help` Stage 1 (`bin/lib/issues/grant-sampling.js`) | `10` | Flags every Nth machine-granted (audit-marker, like `fleet-daily-grant-cap`) merged record still pending acceptance, in Needs Attention, with a `/claude-tweaks:accept #{n}` action (#310) |

## Dispatch & merge

Canonical defaults for the keys in this section also live in `_shared/work-record.md`'s Config keys table — if the two disagree, that file wins for these specific keys (it's the older, most-cited source); update both together.

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `dispatch-retry-ceiling` | `policy.yml` | `/claude-tweaks:dispatch` | `3` | Consecutive autonomous build failures before `bot:blocked` + `auto:*` removal |
| `dispatch-batch-size` | `policy.yml` | `/claude-tweaks:dispatch` | `3` | Default drain budget — max groups one bare `/dispatch` drain firing attempts **sequentially**, one after another (never concurrently — see #155); remainder stays unclaimed in the queue for a later firing to select. Per-firing override: `--budget <n\|all>` |
| `dispatch-pick-max-concurrent` | `policy.yml` | `/claude-tweaks:dispatch` | `3` | Deprecated alias for `dispatch-batch-size` — still resolves, emits one warn-tier notice per invocation. Removal condition: `skills/dispatch/deprecated-aliases.md` |
| `dispatch-group-size-guard` | `policy.yml` | `/claude-tweaks:dispatch` | `10` | Caps how many members a dispatch group may have before the drain's ranking (bare, or its deprecated `next` alias) excludes it. Groups are per-record since #3278, so only a `ceremony:fast-lane` bundle larger than the guard can trip it — an oversized group still resolves normally via explicit `/dispatch #N`/`#N,#M` naming (a human present, explicitly naming it, is itself the required surfacing) |
| `dispatch-fastlane-bundle-cap` | `policy.yml` | `/claude-tweaks:dispatch` | `3` | Caps how many non-overlapping `ceremony:fast-lane` singleton groups `queue-pull-script.md` folds into one multi-spec group, sharing one preflight/wrap-up tail across the bundle instead of paying it per record — `0` turns bundling off, leaving every record its own group |
| `express-lane` | `policy.yml` | `/claude-tweaks:dispatch`, `/claude-tweaks:flow` (`_shared/express-lane.md`) | `true` | On unless a project sets it `false`: a small, low-risk singleton record builds, tests and merges-on-green in one agent instead of the full `/flow` frame |
| `express-review-sample-every` | `policy.yml` | `/claude-tweaks:dispatch`, `/claude-tweaks:flow` (`_shared/express-lane.md`) | `5` | Every Nth express-lane merge is sent through the normal review lenses after it lands, and what they find is filed as records. `0` and negative values are schema-invalid (`min: 1`) |
| `auto-merge-max-lines` | `policy.yml` | `/claude-tweaks:dispatch`, `/claude-tweaks:assess-agent-autonomy` | `40` | Auto-merge blast-radius guideline (lines) — a weighted input to the `merge-check` verdict, not a hard cutoff |
| `auto-merge-max-files` | `policy.yml` | `/claude-tweaks:dispatch`, `/claude-tweaks:assess-agent-autonomy` | `2` | Auto-merge blast-radius guideline (files) — same weighted treatment |
| `merge-sensitive-paths` | `policy.yml` | `/claude-tweaks:assess-agent-autonomy`, `/claude-tweaks:review` | `[]` (empty) | Comma-separated path globs forcing a hard needs-human floor in the `merge-check` verdict, and feeding `/review`'s diff-heuristic risk proxy |
| `work-links` | `policy.yml` | Work-record system (`/claude-tweaks:dispatch`, `/claude-tweaks:wrap-up`, etc.) | `body-text` | Native sub-issue/blocked-by APIs vs. `Blocked by #N` body-text lines |
| `commit-scope` | `policy.yml` | `bin/compose-subject.js` — every merge fence (`_shared/pr-first-merge.md` Step 3 and `_shared/local-merge-sequence.md` Step 1) | unset | One `type(scope):` token (`[A-Za-z0-9._/-]+`) for every merge subject, and the fallback when `commit-scope-paths` matches nothing or more than one scope. Precedence: an explicit `--scope` on the composer call, then a `commit-scope-paths` match, then this key, else unscoped |
| `commit-scope-paths` | `policy.yml` | same as `commit-scope` | `[]` (empty) | Comma-separated `{path-prefix}={token}` pairs (e.g. `plugin/bin/=bin, plugin/skills/=skills`); each file changed in the fence's `--range {base}...{head}` diff (local-merge fences) or in the PR itself via `--pr {n}` (`gh pr diff --name-only`, pr-first fences) takes its longest matching prefix, and the subject is scoped only when exactly one token results — zero or several fall back to `commit-scope`, with a stderr note naming the spanned scopes. Set while the composer call carries neither `--range` nor `--pr`, the composer exits 1 instead of composing an unscoped subject silently. A `=` inside a prefix or token is unsupported. Whitespace around `=` is trimmed |
| `pr-unarmed-age-hours` | `policy.yml` | `_shared/github-pr-scan.md`'s `repo-wide` scope | `24` | How long a green, gate-passed, granted PR may sit with `--auto` unarmed before the sweep surfaces `[pr-unarmed]` |
| `unsettled-age-hours` | `policy.yml` | `_shared/github-pr-scan.md`'s `repo-wide` scope | `24` | How long a live claim or stale `bot:in-progress` may sit with no PR progress before the sweep surfaces `[unsettled]` |
| `grant-veto-window-hours` | `policy.yml` | `/claude-tweaks:dispatch`'s Auto-merge gate (`dispatch/settle-and-merge.md`), `/claude-tweaks:wrap-up`'s Auto-merge short-circuit (`wrap-up/auto-merge-short-circuit.md`) | `24` | How long a machine-granted `auto:merge-pending` grant must sit unvetoed before either site matures it to `auto:merge` (#309). `0` and negative values are schema-invalid (`min: 1`) and surface in `auditPolicy`'s invalid-values report rather than silently resolving to the default — `grant-maturation.js`'s own runtime guard still floors any absent-or-invalid value to the 24h default as belt-and-braces |
| `learned-skills-auto-merge` | `policy.yml` only (`policyOnly`) | Read by the learned-skills drain (`/claude-tweaks:wrap-up`'s `learned-skills-pr.md`); `_shared/github-pr-scan.md` item 9 and `/claude-tweaks:tidy` Step 6 read it too | derived: `true` at `autonomy: unattended` unless `control-mode: on`, else `false` | When true, wrap-up's learned-skills PR merges once CI is green with no human review. Explicit value wins both ways; malformed → derived value with `invalid: true` |
| `housekeeping-auto-merge` | `policy.yml` | `/claude-tweaks:tidy` Step 7.5 (creation-time arm, primary — #581), `_shared/github-pr-scan.md`'s `repo-wide` scope (sweep backstop, tidy PRs only), `/claude-tweaks:wrap-up`'s `residue-sweep.md` (creation-time arm only, no sweep backstop — #435), and the three `ledger-residue` merge-path arm sites — `/claude-tweaks:dispatch`'s `close-out.md` step 7 and the drain end in `SKILL.md`, `_shared/pr-first-merge-post-merge.md` Step 4.2 (the removal PR; the sweep backstop covers it too, since the PR carries tidy's `<!-- tidy-housekeeping-pr -->` marker — #5637) | derived from `autonomy`: `true` at `trusted`/`unattended`, else `false` | When it resolves true, tidy arms a green, marker-stamped Step-7 PR at creation (Step 7.5) — or, if that failed or the PR pre-dates the grant, via the sweep backstop; otherwise it stages like any other unarmed PR. Residue-sweep reuses the same lever for its own `<!-- wrap-up-residue-pr -->`-marked PR (same "auto-arm a housekeeping PR" semantic) but only arms at creation — the sweep backstop does not recognize that marker. An explicit key wins over the derivation in both directions (#580) |

## Review

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `review-effort-floor` | `policy.yml` | `/claude-tweaks:review` | unset (no floor) | Project-level floor (`low`/`medium`/`high`/`xhigh`/`max`) that raises (never lowers) the resolved review-effort tier |

## Documentation

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `doc-convention-adr` | `policy.yml` | `/claude-tweaks:wrap-up`'s Decision records curation row, via `_shared/existing-convention-detection.md` | unset (detect and ask on conflict) | Which convention wins when this repo's existing decision records disagree with the plugin's. `plugin` conforms forward, `project` resolves form from the corpus and any project skill. Written *by* the plugin after the user answers once at the Review Console — never a key a project fills in up front. Records **which source wins**, not a grammar, which is what keeps it flat-encodable |
| `doc-convention-tutorial` | `policy.yml` | `/claude-tweaks:wrap-up`'s Docs curation row (D2), via `_shared/existing-convention-detection.md` | unset (detect and ask on conflict) | Same shape as `doc-convention-adr`, for the Tutorial genre — written after the user answers a `[tutorial-convention]` Review Console row |
| `doc-convention-how-to` | `policy.yml` | `/claude-tweaks:wrap-up`'s Docs curation row (D2), via `_shared/existing-convention-detection.md` | unset (detect and ask on conflict) | Same shape as `doc-convention-adr`, for the How-To genre — written after the user answers a `[how-to-convention]` Review Console row |
| `doc-convention-reference` | `policy.yml` | `/claude-tweaks:wrap-up`'s Docs curation row (D2), via `_shared/existing-convention-detection.md` | unset (detect and ask on conflict) | Same shape as `doc-convention-adr`, for the Reference genre — written after the user answers a `[reference-convention]` Review Console row |
| `doc-convention-explanation` | `policy.yml` | `/claude-tweaks:wrap-up`'s Docs curation row (D2), via `_shared/existing-convention-detection.md` | unset (detect and ask on conflict) | Same shape as `doc-convention-adr`, for the Explanation genre — written after the user answers a `[explanation-convention]` Review Console row |
| `doc-convention-journey` | `policy.yml` | `/claude-tweaks:journeys` Step 2, via `_shared/existing-convention-detection.md` | unset (detect and ask on conflict) | Same shape as `doc-convention-adr`, for the Journey genre. In a pipeline run, `/claude-tweaks:journeys` stages the conflict for the Wrap-Up Review Console's `[journey-convention]` row rather than asking mid-build (journeys is not part of `/claude-tweaks:wrap-up`'s curation engine, but the console still resolves this row); invoked standalone with no pipeline run directory, `/claude-tweaks:journeys` asks and writes the key directly |

## Harness-health budgets

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `harness-health-scoped-rule-budget` | `policy.yml` | `/claude-tweaks:harness-health` | `30` | Line-count budget for path-scoped `.claude/rules/*.md` files |
| `harness-health-always-loaded-budget` | `policy.yml` | `/claude-tweaks:harness-health` | `150` | Line-count budget for CLAUDE.md and unscoped rule files |

## CI-health thresholds

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `ci-health-thresholds` | `policy.yml` | `/claude-tweaks:ci-health` — passed to `ci-audit.js gather --thresholds` | unset (empty) | Comma-separated `id=positive-number` text overriding that checklist's thresholds and absolute floors (`<check>-floor-ms`, in milliseconds), e.g. `queue-wait=0.5,shard-skew=2` — write the pairs with no space around `=` or `,`. Unset resolves empty and the checklist defaults apply. A set value resolves verbatim whatever its contents; `parseThresholds` rejects an unknown id or non-positive number at gather time, so a bad pair is never silently dropped. Whitespace in the value is schema-invalid and resolves empty with `invalid: true` |

## Health-sweep filing

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `health-open-cap` | `policy.yml` | `/claude-tweaks:code-health`, `/claude-tweaks:harness-health`, `/claude-tweaks:docs-health`, `/claude-tweaks:journey-health`, `/claude-tweaks:ci-health` — via `bin/lib/health-core/digest.js` | `10` | Per-origin open-singleton-finding cap. At or above this count, a brand-new finding that would otherwise file its own issue is appended to that origin's digest issue instead (see each skill's FILE step). A regressed-reopen always bypasses the cap. `0` disables the throttle (unconditional filing, matching pre-#235 behavior); unset applies the default — 10 |

## Code-health focus verticals

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `experiment-flag-patterns` | `policy.yml` | `/claude-tweaks:code-health` `focus=experiment-cleanup` — `bin/lib/code-health/candidates-experiment-cleanup.js` | unset (`[]` — vertical inactive) | Comma-separated regex-source strings naming this repo's own feature-flag/experiment idiom — call-site patterns (e.g. `isEnabled\(['\"]([\w.-]+)['\"]`) or registry-entry patterns, each with a first capture group that is the flag identifier. Empty/absent means the generator is inactive: the focus run reports "no flag idiom configured" and never falls back to scanning the whole repo (IL-115 — absence of configuration is not a resolution failure). Example: `experiment-flag-patterns: isEnabled\(['\"]([\w.-]+)['\"]` |
| `experiment-flag-exclude` | `policy.yml` | `/claude-tweaks:code-health` `focus=experiment-cleanup` — `bin/lib/code-health/candidates-experiment-cleanup.js` | unset (`[]`) | Comma-separated kill-switch name substrings (case-insensitive) — a flag whose identifier matches any of these, or the shipped defaults `emergency`/`circuit`/`kill`, is never emitted as a candidate regardless of how many decision signals fired. Extends the defaults, never replaces them. Example: `experiment-flag-exclude: rollback,failsafe` |

## Auto-mode levers

These resolve from `policy.yml`. `/claude-tweaks:init` does not generate them into CLAUDE.md — omitting a lever means its default, so writing every lever out contradicts the "omit means default" principle.

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `scope-creep` | `policy.yml` | `/claude-tweaks:build` | `add-to-plan` | `add-to-plan`/`stop-and-ask`/`drop` |
| `overlap` | `policy.yml` (via `/flow` Manifesto only — no standalone direct-read site exists) | `/flow` Manifesto → `/claude-tweaks:specify` | `companion` | `companion`/`extend`/`skip`/`replace` |
| `design-intent` | `policy.yml` (via `/flow` Manifesto/`config.yml`; a standalone invocation with no pipeline run dir asks the user inline instead of reading CLAUDE.md) | `/claude-tweaks:specify` | `none` | `none`/`bold`/`quiet`/`minimal`/`delightful`/`onboarding` |
| `ui-stack` | `policy.yml` (via `/claude-tweaks:specify` Step 2.5c2; a standalone invocation with no policy value asks the user inline instead) | `/claude-tweaks:specify` → `/claude-tweaks:build`/`design-wrapper` | unset (no schema default) | Free-form string — the component library/styling approach a frontend build should use (e.g. `shadcn/ui + Tailwind`), or an explicit no-preference answer. Never a fixed enum: unlike `design-intent`, there is no closed set of UI stacks to enumerate |
| `design-variant-exploration` | `policy.yml` | `/claude-tweaks:specify` Step 2.5b-ii | `off` | `off`/`offer` — whether Step 2.5b-ii's layout-tournament (`design-wrapper explore`) and single-scaffold `live` offers fire at all during decomposition. `off` (the default) skips Step 2.5b-ii entirely, formalizing the already-observed behavior on a current Impeccable pin, where the tournament's own exact-pin availability check never passes anyway (`impeccable-plugin.md`'s Resolution). At `offer`, `explore` is presented only once the same exact-pin check has passed — an off-pin install renders as unavailable, naming both the installed and pinned versions, never as "Recommended" |
| `design-critique` | `policy.yml` (via `/flow` Manifesto/`config.yml`, or the resolver directly outside a pipeline run) | `/claude-tweaks:design-wrapper` `review` mode (Step 3.8 critic dispatch, #598) | `auto` | `off`/`auto`/`full` — how eagerly project-local craft critics run at review time; `auto` keys on `DESIGN.md` presence or a `Design-intent:` line, per `skills/design-wrapper/critics.md`. Critique only — writing-context assembly (`_shared/design-craft.md`) is untouched by every value |
| `leftover-default` | `policy.yml` (via `/flow` Manifesto/`config.yml` only — leftover routing is inherently pipeline-scoped, no standalone site exists) | `/claude-tweaks:wrap-up` | `defer` | `defer`/`backlog`/`drop` |
| `auto-fix-threshold` | `policy.yml` (via `/flow` Manifesto/`config.yml` only — no standalone direct-read site exists) | `/claude-tweaks:test` | `lint+type` | `lint-only`/`lint+type`/`lint+type+test` |
| `review-auto-apply-ceiling` | `policy.yml` (via `/flow` Manifesto/`config.yml` only — no standalone direct-read site exists) | `/claude-tweaks:review` | `low` | `none`/`low`/`medium` auto-apply ceiling — the maximum severity applied without asking (`medium` = Low and Medium auto-apply, High staged, Critical prompted); ceiling-conditional default at `unattended` — see `_shared/autonomy-ceiling.md` |
| `review-auto-apply-prose-exempt` | `policy.yml` — not Manifesto-collected (unlike its sibling `review-auto-apply-ceiling`); still resolves inside a piped `/flow` run via `--run "$PIPELINE_RUN_DIR"`, just with no `config.yml` entry to source from | `/claude-tweaks:review` | `true` | When `true`, a finding whose fix touches only `skills/**/*.md`/`docs/**/*.md` auto-applies one severity tier above the resolved `review-auto-apply-ceiling`, capped at `medium` — see `skills/review/step3-routing.md` |
| `review-lens-dispatch` | `policy.yml`, or a run's `config.yml` for that one review (Step 3 resolves it with `--run "$PIPELINE_RUN_DIR"`) | `/claude-tweaks:review` Step 3 | `task` | `task`/`workflow`/`worker` — `task` (also what unset and any malformed value resolve to) keeps the parallel Task lens dispatch; `workflow` opts Step 3 into `step3-workflow-dispatch.md`, one plugin workflow script running the lenses; a `dontAsk` or headless session also needs the allow rule `Workflow(claude-tweaks:review-lens-fanout)`, or every review there falls back to Task; `worker` opts into `step3-worker-dispatch.md`, headless `lens-reviewer` workers through `review-lens-workers.js`, usable inside a dispatched Task agent, darwin only today (elsewhere every review falls back to Task). Removed with its `task` value one minor release after the default flips to `workflow` (#5599); `worker` is a permanent third value, kept after that flip only if #6003's measurement shows it cheaper than `workflow` with no fewer confirmed findings |
| `review-lens-selection` | `policy.yml`, or a run's `config.yml` for that one review (Step 3 resolves it with `--run "$PIPELINE_RUN_DIR"`) | `/claude-tweaks:review` Step 3 | `tier` | `tier`/`adaptive` — `tier` (also what unset and any malformed value resolve to) dispatches the whole lens set the review-effort tier allows; `adaptive` dispatches the subset `bin/review-lens-select.js` picks, read from `step3-lens-selection.md` (#6001) |
| `specify-auto-continue` | `policy.yml` — no run dir exists at the check point (brainstorming completes before any pipeline run starts), so the resolver is invoked with no `--run` flag | `/claude-tweaks:specify` (the brainstorming → specify handoff) | `false` | When `true`, immediately invokes `/claude-tweaks:specify` on an approved, committed brainstorming design doc instead of waiting for a separate manual command — every one of `/specify`'s own decomposition-mode gates still runs, since this is the identical invocation a human would type by hand. See `skills/specify/SKILL.md`'s Auto-continue section |
| `design-ceremony` | `policy.yml` — no run dir exists at the check point (brainstorming completes before any pipeline run starts, same timing as `specify-auto-continue` above) | `/claude-tweaks:specify` (its three `/superpowers:brainstorming` invocation sites) and `/claude-tweaks:capture`'s `--route=brainstorm` (#2347) | `standard` | `fast-lane`/`standard` — on `fast-lane`, the calling skill prepends one consolidation sentence to the `/superpowers:brainstorming` Skill-tool call's `args`, asking the Architectural path to present its remaining design sections as one consolidated block once the decision-carrying questions are answered and the approach is chosen, instead of gating each section — brainstorming's own final approval gate is never removed. Composed via `bin/compose-brainstorm-args.js`; full procedure in `specify/brainstorming-ceremony.md`. **Naming note:** this key's `fast-lane` value is an unrelated, coincidental token collision with `ceremony-profile`'s own `fast-lane` value (`_shared/ceremony-profile.md`, a diff-derived per-run concept) — see that file's own note for the accept-and-document decision and `tests/ceremony-profile-roster.test.js`'s adjacency heuristic this collision triggers |
| `tidy-aggressiveness` | `policy.yml` | `/claude-tweaks:tidy` | `moderate` | `conservative`/`moderate`/`aggressive` |
| `superpowers-plans-retention` | `policy.yml` | `/claude-tweaks:wrap-up`'s cleanup-planning item 1 (`cleanup-procedures.md`) and `/claude-tweaks:tidy` Step 4 (`tidy/scan-procedures.md`) | `keep-forever` | `keep-forever` (wrap-up never deletes `docs/superpowers/plans/*.md`; tidy keeps them, staging one bulk prune only once enough uncited plans pass Step 4's Plan retention cutoff and threshold — ADR-0007) / `prune-after-wrapup` (delete this spec's own plan/spec file(s) as part of cleanup; tidy deletes Step 4's would-be-Delete plans) / `ask` (stage the decision — the Wrap-Up Review Console, or tidy's Approve section) |

## Express driver

Registered by #5218, #5222, #5224, #6018, #6019, #6020 and #6119; `bin/drive.js` reads ten of the eleven, the queue pull reads `express-driver-runner`, and `bin/express-lane.js` reads `protected-paths` too. Full canonical-home/owner-skill/default/meaning table: `policy-schema-express-driver.md` (split out per IL-70 for Read-rail headroom).

| Key |
|---|
| `express-driver` |
| `express-driver-wall-clock-minutes` |
| `express-driver-spend-ceiling-dollars` |
| `express-driver-review` |
| `express-driver-max-size` |
| `express-driver-max-key-files` |
| `express-driver-max-lines` |
| `express-driver-max-risk` |
| `express-driver-protected-paths` |
| `protected-paths` |
| `express-driver-runner` |
| `engine-takes-small` |

## Model profiles

Registered by #219; the resolver, `bin/lib/model-profiles/profiles.js` (`resolve()`), reads five of these eight (`model-stance`, `frontier-run-cap`, `model-ceiling`, `model-profiles`, `model-effort`); `express-driver-models` (#5917) picks the profile each pipeline driver worker role resolves through it; `implementer-tier` (#5996) chooses whether a build's implementer profile comes from the record's size and Key Files or from size alone; `research-mode` is unrelated to it. Full canonical-home/owner-skill/default/meaning table: `policy-schema-model-profiles.md` (split out per IL-70 — merged branch content pushed this file over its ceiling).

| Key |
|---|
| `model-stance` |
| `frontier-run-cap` |
| `model-ceiling` |
| `model-profiles` |
| `model-effort` |
| `express-driver-models` |
| `implementer-tier` |
| `research-mode` |

## Efficiency budgets

Registered by #4029; read by `readEfficiencyCeilings` in `bin/lib/policy.js` for `bin/phase-timing.js --check-budgets`. `0` disables a budget. Full table and the defaults' derivation: `policy-schema-efficiency-budgets.md`.

| Key |
|---|
| `fast-lane-run-round-trip-ceiling` |
| `fast-lane-run-procedure-kb-ceiling` |
| `fast-lane-run-verify-minutes-ceiling` |
| `standard-run-round-trip-ceiling` |
| `standard-run-procedure-kb-ceiling` |
| `standard-run-verify-minutes-ceiling` |

## Deferral routing

Registered by #5932 and #5933; read by `bin/deferral-route.js`. Full rows: `policy-schema-deferral-routing.md`.

| Key |
|---|
| `deferral-digest-reasons` |
| `filed-record-evidence` |
| `run-filed-record-cap` |

## Control mode

Built-in risk slugs: `migrations`, `auth`, `public-contract`, `irreversible-side-effect`. The rest of this section's intro (flat-key list syntax, login and slug entries, quoting rules): moved to `_shared/policy-schema-read-path.md`'s Control mode section (#5216, rail headroom). Cite that file, not this stub.

The canonical-home/owner/default/meaning table for these twelve keys moved to `_shared/policy-schema-read-path.md`'s Control mode section (headroom-forced, #5291). Cite that file, not this stub.

| Key |
|---|
| `control-mode` |
| `acceptance-target` |
| `deploy-reach` |
| `deploy-command` |
| `deploy-live-workflow` |
| `deploy-version-url` |
| `dev-base-url` |
| `dev-test-account` |
| `deploy-wait-seconds` |
| `deploy-poll-seconds` |
| `owned-owners` |
| `trusted-authors` |

The two risk keys keep their full rows here (`tests/risk-flags-refine-prose.test.js` pins their owner cells):

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `risk-categories` | `policy.yml` | `risk-flags.js`, `plan-audit.js` | `[]` | Extra lowercase slugs |
| `risk-path-globs` | `policy.yml`, block | `risk-flags.js`, `accept-park.js decide` | `{}` | Slug to glob list, indented: `slug: [a, b,]` (one trailing comma; may span lines) or `slug:` then `- a` lines. A slug is built-in or from `risk-categories`; a glob is a string (quote `{a,b}`, `k: v`; a quoted one is literal, no escapes). Rejected whole: a respelled key line, a column-0 row, quoted keys, `slug : [a]`, doubled-quote escapes. Read it only through the resolver, never `resolveValue` (contract: `_shared/policy-schema-coverage.md`): `null` with `invalid` means malformed, never unset |

## Additional levers

These levers resolve from `.claude-tweaks/policy.yml`, like every other lever in this file. `/claude-tweaks:init`'s CLAUDE.md template generates none of them — omitting a lever means its default. `backlog-fetch-limit` also appears in `_shared/work-record-config.md`'s table — if the two disagree, that file wins for that key, per the same rule the "Dispatch & merge" section states.

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `planning-decisions` | `policy.yml` only (`policyOnly`: the `--run` overlay never applies; not a Manifesto lever) | `build/plan-review.md`; classes in `_shared/planning-decisions.md` | `ask-all` | `ask-all` asks every plan-review gap; `asked-classes` settles low-level gaps itself and asks only high-impact ones. Unset or invalid (`invalid: true`) resolves `ask-all` (#6051) |
| `plan-at-specify` | `policy.yml` only (`policyOnly`: the `--run` overlay never applies; not a Manifesto lever) | `specify/shaping-mode.md`, `specify/planning.md`, `specify/decomposition-mode-closeout.md`, `specify/mechanical-handoff.md`, `build/SKILL.md`, `build/plan-reuse.md` | `off` | `on` has `/claude-tweaks:specify`'s shaping mode write, review and store a record's plan (`refs/claude-tweaks/plans/{n}`) before its one write, and decomposition mode plan each created non-parent sub-issue after Step 6 (#6057). A build of a record carrying a `Plan:` line reuses that plan when it still checks valid (`build/plan-reuse.md`, #6060). Unset or invalid (`invalid: true`) resolves `off`. `on` while `planning-decisions` resolves `ask-all` (unset and malformed included) resolves `off`, keeps its source and adds `conflict: "planning-decisions"`; `resolve-policy.js` then writes one stderr warning naming the conflict in every output mode (#6056) |
| `depth-survey` | `policy.yml` | `/claude-tweaks:flow` | unset (enabled) | `off` disables the end-of-run Depth Opportunities survey project-wide (mirrors the `no-deepen` per-run flag) |
| `creative-survey` | `policy.yml` | `/claude-tweaks:flow` | unset (enabled) | `off` disables the end-of-run Creative Opportunities survey project-wide (mirrors the `no-creative` per-run flag) |
| `declare-claude-tweaks` | `policy.yml` | `/claude-tweaks:init` (Steps 14-15), `/claude-tweaks:routine` (`fleet on` Step 2, `create` Step 7), the routine kernel (`_shared/routine-template-schema.md`) | `true` | `false` stops `/init` adding claude-tweaks to the committed `.claude/settings.json` (`enabledPlugins` and the `claude-tweaks-marketplace` entry; an entry already there stays) and keeps it out of `scripts/claude-cloud-setup.sh`, for a project that relies on a user-scope install. `superpowers@claude-plugins-official` stays required, and the fleet check prints an informational line at `false` instead of reporting a gap. At `false`, a routine firing with an empty plugin cache stops naming the opt-out rather than self-healing; `/init` Step 15 and `/routine create` print a one-time notice. Unset, and any value other than `true`/`false`, resolve `true` |
| `backlog-fetch-limit` | `policy.yml` | `/claude-tweaks:help`, `/claude-tweaks:tidy`, `/claude-tweaks:backlog` | `1000` | Cap on `gh issue list --limit` for every `_shared/record-queue-fetch.md` consumer and for every `gh issue list`/`gh pr list` fetch in `_shared/github-pr-scan.md` and `_shared/github-pr-scan-triage.md`, PR lists included — `gh` auto-paginates internally; this bounds how many rows before a truncation warning fires, not a hard cutoff on backlog size. The limit bounds closed-record coverage, never open completeness — when the `--state all` union hits the cap, `record-queue-fetch.md`'s read-fresh-or-fetch block completes the open set with a second `--state open` fetch (#1919), so the *open* set stays complete even when closed-record coverage is truncated at the newest `{limit}` |
| `record-snapshot-ttl-seconds` | `policy.yml` | `/claude-tweaks:backlog`, `/claude-tweaks:capture`, `/claude-tweaks:specify`, `_shared/trust-table.md`, `/claude-tweaks:help`, `/claude-tweaks:tidy`, `/claude-tweaks:visualize` | `300` | Freshness window for the session-scoped record snapshot (`_shared/record-queue-fetch.md`) — a consumer reads the cached `/tmp/ct-records-{session-id}.json` while its mtime is younger than this many seconds, and re-fetches once it ages past it |
| `gh-timeout-ms` | `policy.yml` | `bin/lib/shared-primitives.js` (every `gh` subprocess call routed through its `GH_TIMEOUT_MS`/`GH_BATCH_TIMEOUT_MS` exports or its `runClassified`/`runClassifiedAsync` runner functions) | `5000` | Bounds (1000-60000) how long one `gh` subprocess call may run before it is killed. It also sets a batched call's floor: `GH_BATCH_TIMEOUT_MS`, max(30000, this value), bounds every batched `gh` call outside reconcile, whose hook-path batches keep their own 15 s, and the exec seams of `bin/console-resolve.js`, `bin/lib/flow/preflight.js`, `bin/lib/release-preflight/pack.js` and `bin/lib/wrap-up/pack.js` (#5050). A call routed through `runClassified`/`runClassifiedAsync` with `retryOnTimeout: true` (`bin/lib/reconcile/release-merged.js`, `preflight.js`, `pr-state.js`, `ledger-residue.js`, `bin/lib/claim-targets/claim-targets.js`) is retried once at the same bound before its caller sees a failure; other consumers use the bound directly. `CLAUDE_TWEAKS_GH_TIMEOUT_MS` (an env var, not a policy key) takes precedence when both are set. The `GH_TIMEOUT_MS` export is resolved once per process and cached; `ghTimeoutMsAt(repoRoot, { env })` reads the same ladder uncached for a caller holding another root or env (`detectIntegrationModel`'s forge probe, via `resolveForgeProbeTimeoutMs`) — a GitHub Enterprise Server project, where a cold `gh` call routinely exceeds the 5s default, raises this instead of every call failing until `gh` warms up |
| `git-timeout-ms` | `policy.yml` | `bin/lib/issues/claims-git-cas.js` (its `defaultRunner`), `bin/pr-checks.js`, `bin/lib/compose-subject.js`, `bin/console-resolve.js` and `bin/lib/release-preflight/pack.js` (their `git` runners), among others — each via `bin/lib/shared-primitives.js`'s `GIT_TIMEOUT_MS` export | `30000` | Bounds (1000-120000) how long one `git` subprocess call on those runners may run before it is killed. Sized for the claims-registry fetch/show/push against the `claims-registry` branch, where a kill is classified as `transport-failure`; the `pr-checks.js` `rev-parse` and the composer's `git diff --name-only` are local reads it bounds harmlessly. `CLAUDE_TWEAKS_GIT_TIMEOUT_MS` (an env var, not a policy key) takes precedence over this when both are set. Resolved once per process and cached, same shape as `gh-timeout-ms` — a machine running several concurrent dispatch sessions against one remote, where a claims-branch fetch can exceed the default, raises this instead of a healthy-but-slow read failing closed. A timeout-shaped kill is reported with `timedOut: true` on the `transport-failure` result (`bin/verify-run-bookends.js` names the timeout in its missing-bookend reason when set) so a caller can tell "remote slow" from "remote unreachable" without a new failure kind |
| `scope-keywords-required` | `policy.yml` | `/claude-tweaks:build` | `false` | When `true`, `/build`'s plan-audit Check B refuses to start if any matched files aren't in the plan AND the plan/design has no `Scope keywords:` field — otherwise (default `false`) this is informational only, a warning |
| `branch-divergence-check` | `policy.yml` | `/claude-tweaks:build`, `/claude-tweaks:flow` | `true` | Pre-flight branch-divergence check — whether `/build`'s and `/flow`'s pre-flight step compares the current branch against its upstream and offers rebase-vs-continue; `false` skips this check. `merge-check` is a deprecated alias (identity `migrate`) — its collision with `/claude-tweaks:assess-agent-autonomy`'s `merge-check` verdict mode was resolved by this rename in #331 |
| `port-services` | `policy.yml` | `bin/lib/hooks/session-start.js` (`bin/lib/ports/ensure.js`) | `[]` (empty — port isolation off) | Comma-separated service names naming this checkout's own dev-server processes — the first maps to `PORT`, each later one to `{NAME}_PORT` (sanitized upper-snake-case), all offsets from one 10-port block SessionStart leases via `bin/lib/ports/registry.js` (#1791) and writes into `.env.local`/`.env`. Not an auto-mode lever — read directly by the hook, never a Manifesto question. An entry failing `^[a-z][a-z0-9-]*$` is dropped and reported, not fatal; more than 10 (the registry's `BLOCK_SIZE`) valid entries cannot fit one block and disables port isolation for the session entirely. The managed region's first line is `CLAUDE_TWEAKS_LEASE={base}` (#1927) — a stable per-checkout token a project may key non-port resources on, e.g. a test database name. |
| `release-hook` | `policy.yml` (seeded commented-out by `/claude-tweaks:init` Step 21) | `bin/release-local.js` (unit 4 of #2250) | unset | Shell command the local engine runs after `v{version}` is tagged — the project's publish/mirror/deploy hook. Not read under `pr-first`, where the `release: published` workflow is the hook (needs a PAT — `GITHUB_TOKEN`-created releases do not trigger it). Not a Manifesto lever — write it unquoted or in one matched pair of quotes; a `#` ends the value |
| `changelog-max-releases` | `policy.yml` | `bin/lib/release-notes-publish.js`, `bin/release-local.js` | `0` (never trim) | Newest releases CHANGELOG.md keeps; unset or `0` never trims, and a non-integer or negative value resolves to `0`. A trim leaves an `## Older releases` footer (older notes: its commit or the release's tag). Under `pr-first` it runs only where a `release: published` workflow runs `bin/release-notes-publish.js`; `bin/release-local.js` (`local-merge`) always. Opt in only once every session runs this release or newer. Not a Manifesto lever |
| `release-train` | `policy.yml` (seeded commented-out by `/claude-tweaks:init` Step 21) | `/claude-tweaks:release --train` (unit 6 of #2250) | `false` | `true` allows the unattended train to cut minor/patch releases without a click; honored only when `autonomy` resolves `unattended`, otherwise the run logs a refusal and behaves on-demand. Not a Manifesto lever |
| `release-tip-moves` | `policy.yml` | `/claude-tweaks:release` Step 5 (`execute.md`'s reviewed-tip comparison, #4041) | `2` | Each move of `origin/{branch}` past Step 3's reviewed tip runs one delta review; the move after the last allowed one holds the release `integration branch kept moving`. Floor `0`: it holds on the first move. Not a Manifesto lever |
| `specify-budget` | `policy.yml` | `/claude-tweaks:specify` | `5` | Default attempt-count budget for a bare `/specify` drain invocation with no `--budget` flag — sibling of `dispatch-batch-size` above; `n`/`all` semantics are canonical in `_shared/record-batch-input.md`'s `--budget` section (#1491) |
| `specify-decomposition-log` | `policy.yml` | `/claude-tweaks:specify` (decomposition mode, `record-creation-subissues.md`'s Ceremony tally) | `false` | When `true`, a decomposition batch carrying two or more `ceremony:standard` sub-issues appends one entry (batch size, those records' refs, session id/host/cwd) to `docs/specify-decomposition-log.md`, which Step 9's commit picks up — a watch-item record can then confirm the event happened without the session's transcript. At `false` the step is skipped outright: no tally, no file, no output (#3128) |
| `verify-suite-slots` | `policy.yml` only (`policyOnly`: the `--run` overlay never applies; not a Manifesto lever) | `/claude-tweaks:test` — passed to `bin/verify.js` as `--default-suite-slots {n}` (verify.js never reads `policy.yml`); `bin/test-run.js` (`ct-test-run`) reads it itself | `1` | Positive integer: how many suites and baseline adjudications may run at once machine-wide. A `concurrency.suiteSlots` declared in `.claude-tweaks/verify-scope.json` wins over it. Unset resolves `1`; `3` resolves `3`; a malformed value (`0`, `two`) resolves `1` with `invalid: true` in the full form |
