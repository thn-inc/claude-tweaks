# Auto-Decision Log

Audit trail for every decision auto-resolved in `auto` or `hybrid` mode. Read by `/wrap-up` Review Console to surface what was auto-decided so the user can override before the pipeline closes.

## Why this exists

Silent automation without an audit trail is a quality-killer — the user has no way to know what was decided on their behalf, no way to roll back, and no way to learn whether the auto-decisions matched their intent. The log fixes this:

- **Auditability** — every auto-decision has a written record with rationale
- **Reversibility** — the Wrap-Up Review Console can re-present any auto-decision for override
- **Calibration** — the user can see patterns ("auto keeps choosing X but I want Y") and update project policy

## Location

Per-pipeline run, inside the run directory (collision-safe across parallel pipelines):

```
.claude-tweaks/pipelines/{ISO-timestamp}-{spec-slug}/decisions.md
```

Skills locate the active log via `PIPELINE_RUN_DIR` env var or most-recent-matching-run lookup (see `auto-mode-contract.md`).

## File format

```markdown
# Auto-Decision Log — pipeline 2026-05-15T143207-spec-42

Pipeline config snapshot:
- mode: auto
- scope-creep: add-to-plan
- overlap: companion
- design-intent: none
- leftover-default: defer
- auto-fix-threshold: lint+type
- integration-model: pr-first

## /flow
- AUTO 14:31:02 — Manifesto: levers written to /Users/x/project/.claude-tweaks/pipelines/2026-05-15T143207-spec-42/config.yml. (#1826/#1810: `set-config.js --set` logs the absolute path itself, so a shadow-path write is never indistinguishable from no write at all.)
- SKIP 14:31:03 — Manifesto write skipped: interactive mode, no Manifesto this run. (#1826)
- SKIP 14:31:03 — Manifesto write skipped: case 1 adoption, config.yml already present. (#1826)

## /build
- AUTO 14:32:14 — Common Step 1.5: scope-creep detected (src/utils/cache.ts mentioned, not in plan). Applied policy `add-to-plan`. Reversibility: high (in worktree commit `abc1234`).
- AUTO 14:33:48 — Common Step 1 (worktree consent): pre-authorized by `auto` arg. Worktree created at `.worktrees/spec-42`.
- AUTO 14:34:02 — profile capable resolved opus/high via policy. Reversibility: n/a (dispatch-time model selection, not a code mutation).

## /review
- AUTO 14:41:02 — Step 3 Routing: applied low-severity Convention fix at src/auth/login.ts:42. Reversibility: high (commit def5678).
- STAGED 14:41:15 — Step 3 Routing: high-severity finding Concurrency at src/auth/session.ts:140. Stage path: staged/review-2.patch. Reversibility: high.
- KEPT-PROMPT 14:41:22 — Step 3 Routing: critical finding Security at src/auth/session.ts:88. Surfaced inline. Reversibility: high.

## /test
- AUTO 14:48:31 — Step 1 fix mode: auto-fixed 4 lint failures (per `auto-fix-threshold: lint+type`). Commit `ghi9012`. Reversibility: high.

## /stories
- AUTO 14:52:08 — Step 6: applied 2 journey link suggestions (mechanical mapping). Files: stories/login.yml, stories/logout.yml.

## /wrap-up
- AUTO 15:02:18 — Leftover routing: 2 sections routed to `defer` per policy (defer-reason: blocked-external, blocked-dependency). Detail: error-handling-edge-cases (cannot finish — external API spec), localization-pass (deferred to spec 45).
- AUTO 15:02:24 — Skills row: applied 1 additive change (new anti-pattern in `auth/SKILL.md`). Restructure to `session-management/SKILL.md` staged at `staged/wrap-up-skill-restructure.md` for review.
```

The snapshot header lists one `- {lever}: {value}` line per lever, then the `- integration-model: {v}` run-pin line (`_shared/integration-model.md`'s Run-scoped stability; absent when the pin was omitted).

An aggregate line lists one `defer-reason` value per item, comma-separated in item order; single-item lines carry exactly one value — the shape `wrap-up/summary-template.md` parses.

## Entry schema

**`bin/log-decision.js --run <run-dir> --status <STATUS> (--text "<message>" | --text-file <path>) [--spec <n>] [--step <text>] [--reversibility high|med|low|n/a[" (qualifier)"]] [--lever "<key>=<value> (<source>)"] [--section "/<skill>"]`** is the
canonical appender for this schema — it timestamps and status-prefixes `--text` (composed by the
caller per the shape below) and inserts it under the given `--section` heading (creating the section
if absent) or at end of file otherwise. Every consumer of this file writes through it instead of
hand-appending a formatted line per call site — with one documented exception: `FAILED`, which is
hand-composed by its six writers (see the `STATUS` row below).

**Batch form: `--entries`.** `bin/log-decision.js --run <run-dir> --entries <file> [--section "/<skill>"]` appends many entries under one lock: `<file>` holds a non-empty JSON array of `{ status, text, step?, spec?, reversibility?, lever?, section? }` (an element's `section` wins over `--section`), every element validated like the single-entry flags before any is written, and it takes none of `--status`/`--text`/`--text-file`/`--step`/`--spec`/`--reversibility`/`--lever`. Batch the model-judged entries a phase accumulates into one `--entries` call at phase end, before its `bin/phase-exit.js` call: resolve the file with `node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" DECISION_ENTRIES=decision-entries-{run-id}-{phase}.json`, write the JSON with the Write tool — never through the shell, so no entry text passes through shell quoting — and pass `--entries "{path}"`. An entry something reads before the phase ends (a line a hook gate releases on, such as `PR-early run lifecycle: … FAILED`) is still written at once.

**Text from git or a user: `--text-file`.** When the entry text interpolates anything git or a user supplied (a file name, an error message), never put it in a double-quoted `--text` — the shell expands `$(...)`, backticks and `$VAR` inside it. Instead resolve a session temp path with `node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" DECISION_TEXT=decision-text-{run-id}-{step-slug}.md` (it prints `DECISION_TEXT="{path}"`; see `_shared/session-tmp-root.md`), write the one-line text there with the Write tool, and pass `--text-file "{path}"`. The entry is identical to what `--text` writes. The file must hold one line; a `--text-file` with an interior line break exits 2. `--text` and `--text-file` are mutually exclusive. A STAGED reproduction entry naming more than one finding — a count (`10 findings`), a lens noun phrase (`lens "3f" findings a.js:1 and b.js:2`), `findings` after the `reproduction:` marker with at most four words between, or two `lens … finding` clauses — also exits 2 (the marker matches case-insensitively unless a quote character precedes it, the lens quotes are optional, and a phrase containing `no`, `zero` or `0` counts as no findings): each finding gets its own line with its lens and full `{path}:{line}`, the key a tiebreak verdict settles it by (`review/step3-tiebreak.md`); write several at once with `--entries`. The documented two-finding coincidence line (full path on both sides) is the one exception.

**Windows / Git Bash invocation note (#2549).** Under Git Bash (MSYS) on Windows with
`MSYS_NO_PATHCONV` unset, MSYS's automatic path-conversion rewrites a leading-slash `--section`
value into a Windows path before Node ever sees it (`--section "/reflect"` arrives as `--section
"C:/Program Files/Git/reflect"`). `bin/lib/log-decision/append.js`'s `normalizeSection` reverses
this shape before it reaches the decisions.md heading, so every `--section "/{skill}"` call site
below is already protected without changing its own invocation. Two ways to avoid the mangling
in the first place, either sufficient on its own: export `MSYS_NO_PATHCONV=1` before invoking, or
drop the leading slash (`--section reflect`) — the CLI adds it back internally.

Each entry follows this shape:

```
- {STATUS} {HH:MM:SS} — {step or location}: {short action}. {detail line if needed}. Reversibility: {high|med|low|n/a}{; commit ref or stage path}.
```

| Field | Required | Format |
|---|---|---|
| `STATUS` | yes | `AUTO` (auto-applied), `STAGED` (logged but not acted; needs Review Console), `KEPT-PROMPT` (auto would not apply; asked user inline), `SCANNED` (scan completed — reports scope/outcome, whether or not anything was found), `REFUSED` (a queue-write proposal blocked at creation — no valid `Defer-reason:`; see `wrap-up/refused-proposals.md`), `SKIP` (a documented conditional action was skipped or degraded — no staged artifact; see the Degrade-trace rule below), `FAILED` (a batch write attempt that errored — no "revert" or "no valid Defer-reason" semantics, so it's kept separate from `AUTO`/`REFUSED`; hand-composed by `backlog/refine-mode.md`, `backlog/refine-record.md`, `apply-refine-labels.js`, `release/bookkeeping.md`, `release/disposition.md` and `stash-guard.js` rather than gated through `append.js`'s `STATUSES`/`formatEntry`, a deliberate choice from #1072's review that extending that enum would touch multiple consumers; `decisions-classifier.js`'s `KIND_RE` and the wrap-up console's Empty-console fast path both recognize it on the read side) |
| `HH:MM:SS` | yes | Local time of the decision |
| Step or location | yes | Skill step name OR file:line if relevant |
| Short action | yes | One sentence: what was decided |
| Detail line | optional | Wraps to second line if needed; explain rationale |
| Reversibility | yes | `high` / `med` / `low` / `n/a` — drives Review Console sort order. `n/a` means nothing to revert: always on SCANNED, REFUSED, SKIP, and FAILED entries, and on an AUTO entry that changed nothing revertible (a detection, a dispatch-time model selection, a ledger creation). It is `log-decision.js`'s default when `--reversibility` is omitted |
| Commit ref / stage path | when reversible | `commit abc1234` or `stage path: staged/...` |

## Failure-cause completeness (test-gate entries)

A test-gate entry (any entry reporting a check-suite outcome — `/test`'s verification report, `/review` Step 1.5's standalone gate, or a multi-spec pre-flight sweep) that states a failure count and names specific failure causes must account for **every** failure in that count, not a subset that reads as complete. Two shapes satisfy this:

- **Full enumeration** — name every failure (by test file, category, or root cause) until the named list's count matches the stated total.
- **Explicit partial signal** — when full enumeration is impractical, state the count and point to the full log instead of a partial named list: `{N} failures — see full log at {path}`.

Never write a partial named list (e.g. "8 fail: {6 named categories}") with no signal that 2 are omitted — a reader has no way to distinguish a complete enumeration from a partial one. This bit `/wrap-up` on #994: a first `/flow` call's Step-4 test-gate entry named 6 of 8 failure categories, silently omitting 2; the gap surfaced only because a second, independent pass re-derived from raw output rather than trusting the entry.

## Lever attribution (optional trailing field)

A decision that consulted a policy/config lever may name it at the end of its entry:

```
- {STATUS} {HH:MM:SS} — {step or location}: {short action}. {detail line if needed}. Reversibility: {high|med|low|n/a}{; commit ref or stage path}. [lever: {key}={value} ({source})]
```

The bracketed field is **always last** — after the existing optional `{; commit ref or stage path}` element when that is present. Multiple levers are semicolon-separated inside one bracket pair. The lever field is optional; absence is valid and no reader may require its presence. Absence means "not lever-governed or not yet adopted" — never an error.

**"Consulted" means every lever whose value the logging site's own procedure read to make this decision — including levers read by a sub-skill this procedure invokes on this path** — a weighted or advisory input counts; a lever the procedure never read does not. The field cites levers consulted, not which one alone decided.

- **Source words:** `run-config | policy | factory | default` (matching `resolve-policy.js`'s envelope `source`), plus `arg` for a value set by an explicit CLI/skill argument override. No other source words.
- **Statuses:** any status (`AUTO`/`STAGED`/`KEPT-PROMPT`/`SCANNED`) whose decision consulted a lever carries the field; HARD-GATE stops and other non-policy decisions never carry it — attribution on a non-policy decision is noise that erodes the signal.
- **Keys are literal:** copy lever names from `POLICY_KEYS` (`bin/lib/policy-schema.js`) verbatim; never paraphrase.
- **List-valued levers** render the configured comma-joined string truncated at 60 chars with `…`; an unset list renders `[]`.
- **Table-cell rendering:** inside any markdown table cell the field renders as an inline code span (backticks), which neutralizes `|` and brackets — e.g. `` `[lever: scope-creep=add-to-plan (policy)]` `` as a suffix in the cell that carries the entry's detail.
- **One trailing annotation clause, optional:** after the semicolon-separated `key=value (source)` list, a logging site may append exactly one more semicolon-separated free-text clause — not a second `key=value` pair — when it needs to name *how* a lever was applied, not just its value. Example (`review/step3-routing.md`'s prose-exempt bump, #660): `[lever: review-auto-apply-ceiling=low (default); prose-exempt bump applied]`.

Worked examples:

```
- AUTO 14:32:14 — Step 1.5: scope-creep — added 2 files to plan (src/utils/cache.ts, src/utils/keys.ts). Reversibility: high (commit abc1234). [lever: scope-creep=add-to-plan (policy)]
- AUTO 15:41:09 — Auto-merge: group [42], assess-agent-autonomy verdict auto-merge for every member. Merge commit: def5678. Reversibility: high (git revert). [lever: auto-merge-max-lines=40 (default); auto-merge-max-files=2 (policy)]
- STAGED 14:41:15 — Step 3 Routing: medium-severity finding Convention at src/auth/login.ts:42. Stage path: staged/review-2.patch. Reversibility: high. [lever: review-auto-apply-ceiling=low (default)]
- KEPT-PROMPT 14:12:40 — Step 2.6 shape check: cross-task dependency chain > 3 deep. Surfaced inline.
```

The third example is a decision whose outcome was driven by the findings' own severity, not by the floor alone — the floor was still consulted, so it is still cited. The fourth is a non-policy decision (a HARD-GATE surface): no field.

**Adoption:** sites not yet writing the field adopt it when next touched — no compatibility shim, no deadline.

## Status semantics

| Status | Meaning | Review Console treatment |
|---|---|---|
| `AUTO` | Skill auto-applied the decision per policy. Action complete. | Shown in "Auto-applied" section. Override = revert commit or undo edit. |
| `STAGED` | Skill detected a decision-worthy item but did not act. Patch / proposal is written to the run's `staged/` directory. | Shown in "Pending Review" section. User chooses Apply / Skip / Modify per item. |
| `REFUSED` | Console blocked a reason-less queue-write proposal at creation; kept staged (or flipped its ledger item back to `open`). | Shown under "Refused — no defer reason". No default; human edits the staged header or drops via Override → Skip. |
| `KEPT-PROMPT` | Skill could not auto-resolve (floor failed or item is in "not silenced" list). Asked user inline. | Already resolved — informational entry only. |
| `SCANNED` | Skill ran its independent scan/gap-detection and is reporting the scan's scope and outcome — emitted on every run of a scanning step, whether or not the scan found anything actionable. Not itself a decision — the decision, if any, is a separate AUTO/STAGED entry. | Shown in "Auto-applied" section as an informational line (no action to override). |
| `SKIP` | A documented conditional action (a skill step whose text states a skip/no-op/degrade condition) was skipped or degraded during this run attempt — no staged artifact. Not itself a decision — see the Degrade-trace rule below. | Shown alongside `SCANNED` as an informational trace line (no action to override). |
| `FAILED` | A batch write attempt errored — the write was neither applied nor refused for a content reason, so nothing landed and nothing is staged. Hand-composed by its six writers (see the `STATUS` row above). | Shown in "Auto-applied" section as an informational failure line (no commit ref, nothing to revert). Decision-bearing for the Empty-console fast path — a log holding one never skips the console — but the remedy is the producing skill's own paste-ready retry, not an Override. |

One `STAGED` exception: `/review`'s reproduction and coordination `STAGED` lines (low-confidence, unconfirmed, contested, debate) need no `staged/` file — the console reads them from `decisions.md` itself (`plugin/bin/lib/console/resolve.js`'s `coordinationItems`); they stay `STAGED`, never `SKIP`.

## Degrade-trace rule (SKIP)

Applies whenever a documented conditional action is actually skipped or degraded during a run attempt. Two things it is **not**:

- **Not a normal run.** A step that executes as documented writes nothing — a clean pass is silent, exactly like `worktree-setup.md`'s post-creation catch-up (which logs only when the merge advanced the branch). Never log "ran fine."
- **Not `STAGED`'s territory.** `STAGED` and `SKIP` are disjoint by the presence of a staged artifact: a deferral that produces a proposal in `staged/` for the Review Console is `STAGED`, never `SKIP`, regardless of how the deferral is described in prose. `SKIP` covers only actions not performed with **no** staged artifact — a full skip or a degrade to a lesser fallback.

**Entry shape** — a specialization of the Entry schema above, where `{step or location}` carries the outcome-kind tag:

```
- SKIP {HH:MM:SS} — {step-name} ({skipped|degraded}): {condition that fired} → {fallback taken}. Reversibility: n/a.
```

`skipped` = the step did not run at all; `degraded` = the step ran, but to a lesser fallback than its documented default. Worked example — the pr-first draft-PR bootstrap's `local-merge` no-op (`integration-model` — `_shared/integration-model.md`), the #778 incident class this rule exists to make traceable instead of silent:

```
- SKIP 09:14:02 — Spec Step 1 draft-PR bootstrap (skipped): condition: integration-model=local-merge → fallback: no-op, no draft PR opened. Reversibility: n/a.
```

One line per documented conditional action per run attempt — append-only, same as every other status: a resumed or retried attempt that re-evaluates the same condition appends its own line, never a dedupe check.

Write via the canonical appender (`--section`/`--spec` as usual):

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --status SKIP \
  --section "/{skill-name}" --step "{step-name} ({skipped|degraded})" \
  --text "condition: {condition that fired} → fallback: {fallback taken}" --reversibility n/a
```

**No-run-dir carrier.** A standalone run with no `$PIPELINE_RUN_DIR` has no `decisions.md` to append to — list the skip inline in the handoff instead (`build/handoff-template.md`'s inline-skip listing) rather than dropping it silently.

**Self-adoption obligation.** This rule is not scoped to the conditional steps it is initially adopted in (`/build`'s Common Steps 1.7/4.5/5.5/6.5, Spec Steps 1/2.5, and Common Step 7's phase-exit push) — any *new* documented conditional action added to any skill after this rule lands adopts a SKIP-write instruction at introduction, not as a later follow-up.

## Append protocol

Skills append, never rewrite. Pattern:

1. Read the current contents (small file, cheap)
2. Append the new entry under the matching `## /{skill}` heading (create the heading if absent)
3. Write the full updated contents back

For the very first entry of a pipeline run, `/flow` (or the first standalone skill) writes the file header and the pipeline config snapshot. Subsequent entries are added under skill headings.

**One command per entry** (or per batch — `--entries`, Entry schema above). `bin/log-decision.js` performs steps 1-3 for a single entry — format
per the Entry schema above; when `--section` is passed, the entry is placed under the `## /{skill}`
heading (creating it when absent), otherwise appended at EOF. It refuses to write with exit `3`
when the run dir is missing, not anchored under `$RUN_ROOT` (`_shared/pipeline-run-dir.md`'s
Anchoring section — i.e. a worktree-local shadow, or a directory outside pipelines/), or unwritable, so a worktree-local shadow is
never written silently:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --status AUTO \
  --section "/{skill-name}" --step "{step or location}" --text "{short action}" --reversibility high \
  [--spec <n>] [--lever "<key>=<value> (<source>)"]
```

A text (`--text`, `--text-file`, or an `--entries` element) that begins with its own `--step` plus `:` exits `2` — the step prefix is written for you, so pass the text without it; so does a STAGED reproduction entry naming several findings (see the `--text-file` paragraph above).

Prefer it over composing the line by hand or via a scratch `node -e` at every AUTO/STAGED site.

**Staged proposal files** (the `staged/` directory a `STAGED` entry points at) are written the
same way — through a CLI, never a hand-rolled `fs.writeFileSync`:
`bin/stage-item.js --run <run-dir> --id <kind>-<n> --file <path>` copies the caller-composed
proposal at `<path>` into `<run-dir>/staged/<id><ext>` (extension taken from `<path>`), anchoring
`--run` under the main checkout the same way `bin/log-decision.js` does. `<kind>-<n>` is the same
item-id shape `_shared/console-on-pr.md`'s "Item ID scheme" assigns at render time; a caller
staging a new proposal composes its own descriptive id (e.g. `leftover-{slug}`,
`polish-suggestion-{n}`) — the console re-keys rows to `{kind}-{n}` only when it renders them, not
when they are written. This binds new and migrated call sites going forward — it is not a claim
that every existing `staged/` writer already goes through this CLI; several pre-date it (e.g.
`test/SKILL.md`'s `test-fix-*.patch`, `reflect/SKILL.md`'s `reflect-*.md`) and migrate on their own
schedule.

By default `<n>` is the caller's own responsibility and a collision silently overwrites — correct
when `<n>` is a stable identity key (e.g. materialize.js's `premise-satisfied-{issueNumber}`, where
re-staging the same issue is an intentional update). Pass `--allocate` when `<n>` is instead a
per-invocation counter that a sibling invocation in the same run dir could independently compute
too (#2770: `build/architecture-alignment.md`'s `build-deviation-{N}` restarted at 1 per
invocation and a second invocation clobbered the first's findings) — a collision then reallocates
to the next free `{kind}-{n}` in that run dir's `staged/` instead of clobbering. See
`bin/lib/stage-item/write.js`'s `writeStagedItem` for the full contract.

**CLIs that log their own entries.** A bin CLI given `--run` appends the entry for a decision it reports as data itself, through `lib/log-decision/append.js` — #4026 moved these ones there: `phase-exit.js`, `pr-merge-state.js`, `pr-checklist.js`, `pr-checks.js`, `set-config.js --set`, `closing-links.js`, `verify-run-bookends.js`, `console-filings.js`, `reflect-apply.js`, `review-coordination.js resolve-tiebreak`, `review-coordination.js categorise-reproduction --run`, `review-coordination.js log-reproduction-judgment`, `review-coordination.js settle-lens-replies --run`, `hooks.js delete-ledger`. The delete-ledger verb writes one item-2 line per run, whatever its outcome and none when the run already has one. #4025's `express-lane.js check` and `express-lane.js escalate` append the same way. #4304's `pre-review-catchup.js` appends the same way. #4559's `stash-guard.js compare` appends the same way. #4692's `post-merge-run.js` appends the same way. #3976's `archive-run-header.js` appends the same way. #4615's `accept-park.js park` appends the same way. A skill never re-logs an entry a CLI already wrote, and hand-logs it with `log-decision.js` only when the CLI reports the append failed — in its envelope (`logged: false` on a state that logs, `logFailed: true`, a `logFailures` element) or in a stderr line naming the failed `decisions.md` append (`could not append the decisions.md entry`, or `could not append the decisions.md entries` from a CLI that writes a batch, or `hooks.js delete-ledger`'s `decisions.md append failed … hand-log …`). `express-lane.js escalate` reports a failed append as a failed invocation instead — exit 3 with a `could not write decisions.md` stderr line — so its caller owes the rule-(a) entry below, not a re-log of the escalation. These stay with the caller, by rule:

- (a) an entry reporting a CLI's own failed invocation (`compose-subject.js` failing, a non-zero exit from `diff-facts.js`, `shadow-dup-proposal.js` or `phase-timing.js --check-budgets`, `record-worktree` not printing `worktree recorded`, `review-coordination.js write-findings` exit 3, `release-local.js`'s per-subprocess log) — a failing process cannot be trusted to have logged;
- (b) a CLI that runs before the run directory exists (`preflight-records.js`) — its caller logs once the run directory exists;
- (c) a read-only fact pack (`flow-preflight.js`, `wrap-up-pack.js`) — its contract is no writes beyond the pack;
- (d) a resolver called from many sites where no entry is owed (`resolve-policy.js`, `resolve-profile.js`);
- (e) an entry whose text depends on the caller's own retry state (`release-note-repair.js`'s second exit 4);
- (f) a lib module run through `node -e`, which is not a bin CLI (`merge-verdict.js`, `exclusions.js`, `first-call-artifact-check.js`).

**Regardless of worktree state.** `bin/log-decision.js` (above) is the sole append path a skill uses for `decisions.md` — unconditional, regardless of whether the session sits in a worktree or the main checkout. The run directory is always anchored to the main checkout (`_shared/pipeline-run-dir.md`'s Anchoring section); a worktree session's `Edit`/`Write`/heredoc/redirect attempts against a file under it are refused by the harness regardless of whether a worktree exists for this run — worktree existence was never the deciding factor, and there is no separate append shape for the worktree case.

## Reading the log (for /wrap-up Review Console)

The Review Console reads the log file for the current pipeline run:

1. Resolve `PIPELINE_RUN_DIR` env var, or find the most recent run matching the current spec
2. Read `{run-dir}/decisions.md`
3. Group entries by status: AUTO / STAGED / KEPT-PROMPT / SCANNED / REFUSED / SKIP / FAILED
4. List staged artifacts from `{run-dir}/staged/`
5. Present in the Review Console (see `/wrap-up`'s Phase 4)

## Archival on completion

On successful pipeline closure, `/wrap-up` moves the run directory to:

```
.claude-tweaks/pipelines/archive/{ISO-timestamp}-{spec-slug}/
```

The archive preserves the decision log, the staged directory (if any items were skipped at review), and the config snapshot. Users can review past pipelines or feed patterns back into project policy.

`/tidy` compacts archive entries older than 30 days: any standalone run directory (name matches `*-standalone`) under `.claude-tweaks/pipelines/` whose ISO-timestamp prefix is more than 30 days old gets its `decisions.md` content folded into `.claude-tweaks/pipelines/archive/index-{YYYY-MM}.md` (one monthly rollup file, appended per compacted run — keyed by the run's own timestamp so entries stay chronologically traceable), then the run directory itself moves to `.claude-tweaks/pipelines/archive/{run-id}/` — the same archive root completed pipeline runs already use. See `tidy/SKILL.md`'s "Archival compaction" subsection for the exact procedure.

**Abandoned non-standalone runs.** A `/flow`-orchestrated run directory (no `-standalone` suffix) that stops at an interactive HARD-GATE and is never resumed or wrapped up falls into neither bucket above — it doesn't reach `/wrap-up`'s successful-closure archival, and the standalone compaction rule's `*-standalone` name match structurally excludes it. `/tidy`'s compaction sweep also covers this case: a non-standalone run directory whose ISO-timestamp prefix is more than 30 days old AND whose `run-state.json` status is not `active` (`interrupted`, or the file is missing/unreadable — treat either as abandoned) is compacted the same way as a standalone run. The `status` check is the difference from the standalone rule (which compacts on age alone) — it exists so a genuinely long-running, still-active pipeline is never swept purely for being old.

## Anti-Patterns

| Anti-pattern | Why it fails |
|---|---|
| Skipping the log entry "to save tokens" | Silent automation without an audit trail is forbidden. Always log. The log is the contract. |
| Rewriting or editing prior entries | Append-only. Prior entries are history. |
| Logging the full reasoning chain | The entry is a one-liner. Detail line is optional and short. Long rationale belongs in the staged file under `{run-dir}/staged/`. |
| Reading the log to make decisions | The log is for the user (via Review Console). Skills don't read their own log to decide what to do — they read pipeline config and project policy. |
| Logging KEPT-PROMPT for decisions that were never auto candidates | KEPT-PROMPT is only for "auto would have applied but a floor failed." For decisions inherently not silenceable (capture routing), don't log — they're not auto-decisions. |
| Writing the log to `docs/plans/` or any git-tracked path | The log is runtime state. Pipeline runs are not committed history. Use `.claude-tweaks/pipelines/{run-id}/`. Carve-out: `*-tidy-standalone*` runs commit their own run directory by design (#1493 — the pr-first residue-survival mechanism; the narrow `.gitignore` carve-out is the implementation) — every other run's log remains uncommitted runtime state. `*-sweep-standalone*` runs share the identical carve-out (#1494 — sweep's Step 1 runs tidy inside the shared run dir). |

## Consumers

- `/wrap-up` Review Console — reads for display in Phase 4
- `plugin/bin/lib/calibration/tsv-reader.js` — parses logged terminal-decision entries for calibration analysis (surfaced via `/claude-tweaks:tidy`'s calibration read-out row)
