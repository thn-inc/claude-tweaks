# Phase 4 execution — Execute Approved Actions and Verify

Loaded by `/claude-tweaks:wrap-up`'s Phase 4 execution step when at least one approved action exists. Holds the dry-run preview branch, the `MULTISPEC_REVIEW_DEFER` skip list, the full apply list, the closing-keyword carrier commit, the `pr-first` Branch finish, and the verification checklist that gates the closure line.

**Dry-run mode.** When `--dry-run` was passed (Phase 1's Flags), skip actual execution entirely — print each planned cleanup / configuration / skill / acceptance-labeling action as a preview line instead of running it, skip the final commit and the closing line, and stop after the phase-trace report. This applies whether the Review Console rendered (which already previewed instead of applied — see `review-console.md`'s "Dry-run mode") or was skipped — and the console has only two skips: `MULTISPEC_REVIEW_DEFER=1`, and the empty-console fast path.

Execute the cleanup planned in Phase 4's cleanup-planning step (canonical list in `cleanup-procedures.md`) plus the configuration / skill updates approved at the Review Console — the console is the sole approval gate, in every mode. The 8 cleanup items, in execution order, are defined in `cleanup-procedures.md`'s canonical list — do not re-enumerate here. Filter rows by Condition.

**MULTISPEC_REVIEW_DEFER branch:** When `$MULTISPEC_REVIEW_DEFER=1` is set, this step SKIPS the state-changing cleanups marked deferred in `cleanup-procedures.md` (items 2 Open items ledger, 3 Design caches, 4 Git worktree, 6 Ephemeral dev server, 7 Issue claim release, 8 Pipeline run dir archival). Those defer to `/flow`'s consolidated multi-spec Review Console at end-of-run, which has authority to apply or override them across all specs in the run. This step still executes the idempotent cleanups (items 1 Execution plans, 5 Record/spec lifecycle) — those do not interact with parent-orchestrated cleanup. The skip list covers those six cleanup items and the **Archive the spec header (#3976)** paragraph below only; nothing else in this step is deferred by it. In particular, the **Acceptance labeling** bullet below still runs for every spec (its Try it block, the oversight-floor gate, `--oversight-exempt`); `_shared/pr-run-comments.md`'s "Multi-spec brief and timing comments (#2970)" section keys each spec's `timing` comment to its own marker on the shared PR, and each spec's packet lands on its own record. **Verify execution** still runs too: its `worktree-removed` and `run-dir-archived` rows read `skip (deferred to parent console)`, because the defer protocol (`review-console-appendix.md`) recorded those items in `verify-expectations.json`'s `deferred` list.

**`integration-model: pr-first` in `worktree` mode — one finish point after the last tree writer (#3813).** The cleanup pass above splits around the run's one branch finish, so every tree-changing wrap-up action reaches the PR head before `gh pr merge`: run items 1, 2, 3 and 5 now (item 2 reports `not found` or `ledger kept` when `review-console.md`'s "On approval" step 13 already removed the ledger; an Override console never reaches step 13, so item 2 runs and, on `deleted` or `relocated`, commits here, and the verb logs the one item-2 line), then the apply list below, its commit and the phase-exit push, then the Branch finish paragraph below — the merge or leave-open — and only then items 4, 6, 7 and 8, item 8 still last. Under `local-merge`, and in `current-branch` mode, the cleanup pass runs whole, here, before the apply list, as before.

After the cleanup, also apply (the `pr-first` confirm-only marks below hold only where `review-console.md`'s "On approval" steps 2-5 ran; an Override console runs none of them, so under Override apply each approved entry here as before):

- **Documentation** — apply the registry / doc edits collected by the Docs curation row and approved at the Console. **`pr-first`: confirm-only** — `review-console.md`'s "On approval" step 3 already applied them; confirm they landed, never apply them twice
- **Reference repairs** — apply the `[ref]` rows from the Broken references curation row that were **staged** and approved at the Console. Rows the console showed as **applied** are already committed — the controller's serial-commit pass made the `Initiative-Fix:` commit for that row under a `trusted`/`unattended` ceiling per `_shared/initiative-budget.md` (`curation-engine.md` section 4) — do not re-apply them and do not fold them into this step's commit; confirm them under Verify execution instead.
  - A staged repair approved here is applied from its own staged file, so the edit that lands is the diff the resolver checked: `git -C "{worktree root}" apply --check "{staged path}"`, then `git -C "{worktree root}" apply "{staged path}"`, always the `-C` form, since from a subdirectory `git apply` skips a path outside it and still exits 0. Never re-derive the edit from `Target:` or `summary`, and never hand-edit. The result is an ordinary edit in this step's commit, not an initiative fix, and carries no trailer: the trailer marks what was applied *without* approval, so putting it on an approved edit destroys the only signal that distinguishes the two.
  - On a row from an auto-resolved console (`console.json`'s `mode: auto-resolve`), first run `node "${CLAUDE_PLUGIN_ROOT}/bin/console-resolve.js" --run "{item-run-dir}" --check-repair "{staged path}" --full`, the whole hold rule rather than the floor alone, so a staged file rewritten since the resolver read it (a resumed sweep) cannot land unchecked; its exit 5 applies nothing and, on the `--full` path, runs the `--set-item` below with `--reason` the reason word it printed.
  - When the check fails on a file holding a diff, apply nothing and run `node "${CLAUDE_PLUGIN_ROOT}/bin/console-resolve.js" --run "{item-run-dir}" --set-item '{name}' --resolution pending --reason 'reference-repair-stale'`, `{item-run-dir}` being the directory whose `console.json` holds the row (a `spec-{N}` dir or the parent on a multi-spec run), so the row surfaces as residue for a human. On an `apply --check` failure the reason is that fixed literal, since git's stderr can carry a quote or `$` in a path; git's first stderr line goes to one `AUTO` via `log-decision.js --text-file` instead. A non-zero exit from that call means the rewrite may not stand: exit 5 is this CLI refusing, so the stored `approve` stands (a console it did not auto-resolve, a missing console, an id it cannot find, whether or not a human is present), and exit 3 is an unanchored `--run` or a failed write, where stderr says whether the rewrite landed before a `decisions.md` failure. On exit 5 or exit 3, name the row and its staged path in the Phase 4 report as not applied and log one `SKIP` via `log-decision.js --text-file` naming the exit and stderr.
  - A row the human gave a target (a no-diff repair's console-stop answer, or `target {#} {new}` on any row, `review-console-interactive.md`'s Reference repairs rows paragraph, whose target is the last `repair target {staged file name} → {target}` `AUTO` line in `{item-run-dir}`'s `decisions.md` when the session no longer holds it) composes its diff by `reference-sweep.md` Step 4's recipe against the staged file's `Target:` file into a session temp file with a `Hold: no` / `Target: {file}` header, leaving the staged file as it is; runs `node "${CLAUDE_PLUGIN_ROOT}/bin/console-resolve.js" --run "{item-run-dir}" --check-repair "{temp file}"`; and on exit 0 runs the same `apply --check` then `apply` against the temp file.
  - On exit 5 with `reference-repair-held` (a floor hit on the diff composed for the human's target), show the human each `hit {path} ({why})` line it printed and ask one `AskUserQuestion`, options `Apply anyway` and `Skip`: `Apply anyway` runs the same `apply --check` then `apply` against the temp file, logged as one `AUTO` naming the confirmed hits, via `log-decision.js --text-file` since the paths are diff text; `Skip` lands nothing and takes the not-applied report. With no human to ask (`unattended`), nothing lands and the row stays pending. Any other exit 5 on the temp file (`reference-repair-unclassified`, `reference-repair-unreadable`) lands nothing and takes the not-applied report.
  - On the staged file and on the temp file alike, any other exit from `--check-repair` (2 malformed, 3 unanchored `--run`, 1 or a crash) applies nothing, never reads as clear, takes the not-applied report and logs one `SKIP` via `log-decision.js --text-file` naming the exit and stderr. A file holding no `diff --git` line with no target named (a console ticked on the PR, which cannot ask; an `unattended` run never reaches `approve` on one) applies nothing and takes the same not-applied report.
- **CLAUDE.md, rules** — apply the edits collected by the CLAUDE.md & rules curation row and approved at the Console. **`pr-first`: confirm-only** — "On approval" step 5 already applied them
- **New docs from missing-doc detection** — for a `[doc] {file} — Create: …` row (wrap-up's own D2 gap-detection, `docs-health-integration.md`), scaffold the new file from the matching section of `skills/_shared/diataxis-genre-templates.md` and fill in real content from this work's session context, then register it in `docs/REGISTRY.md` if a registry exists. **A `[doc]` row for a genre with an unanswered `[{genre}-convention]` row is not yet actionable** — skip it this pass; it becomes actionable once that row resolves (see the Genre convention resolution bullet below). **`pr-first`: confirm-only** — "On approval" step 3 already scaffolded every approved D2 row except one skipped this way, which this step still applies once its convention row resolves
- **Docs-health restructural filings** — for restructural docs-health findings (`docs-health-integration.md`'s D1) approved at the Console, re-run `validate-findings` without `--dry-run` and file each surviving payload via `gh issue create`, per that file's filing procedure. **`pr-first`: confirm-only** — "On approval" step 3 already filed them; a second pass would create duplicate records
- **Decision records (ADRs)** — write the approved ADR files at the path the Decision records curation row resolved (`adr-curation.md` Step 3 — never a path recomputed here), using the ADR skeleton in `_shared/diataxis-genre-templates.md`, and add them to `docs/REGISTRY.md` if a registry exists. **A resolved path that already exists stops that row** — report it and leave the file untouched; never overwrite and never silently take the next free number. **`pr-first`: confirm-only** — "On approval" step 5 already wrote them
- **Genre convention resolution** — when a `[{genre}-convention]` row was answered (`[adr-convention]` from the Decision records curation row, a Diátaxis-genre row from the Docs curation row's D2 check, or `[journey-convention]` staged by `/claude-tweaks:journeys` Step 2 — `wrap-up/console-template.md`'s render template is genre-generic), first write the answer to `.claude-tweaks/policy.yml` as `doc-convention-{genre}: plugin` or `doc-convention-{genre}: project` (option 2 records `plugin`, since migration is how the repo conforms). For option 2 only, then execute the migration as one itemized batch: `git mv` each existing file to the plugin's grammar preserving its number/name, rewrite the matching `docs/REGISTRY.md` rows, and sweep the repo for inbound references to the old basenames (`grep -rl "{old-basename}" --include="*.md" .`) fixing each — for `[journey-convention]`, this batch also includes this run's own newly-created journey files, per `journeys/SKILL.md` Step 2's staging note. Report the file count moved and the reference count rewritten. Never migrate without that row's explicit approval. Resolving a D2 `[{genre}-convention]` row is what unblocks the matching `[doc]` row skipped above — apply it in the same pass once both are resolved
- **Skill updates** — apply patches and create new skills (items the Skills curation row staged, once approved) — a `staged/reflect-{n}.md` row is applied by `review-console.md` step 2's reflect clause, not as a patch. **`pr-first`: confirm-only** — "On approval" step 2 already applied them
- **Memory updates** — already written when resolved. The console executes, in every mode: for each `M#` item resolved to Apply — its Approve all default, an Override chunk answer, or `consoleAutoResolve`'s own auto-resolution (`review-console.md`'s Auto-resolution short-circuit) — `review-console.md`'s "On approval" step 8 wrote the memory file and appended its `MEMORY.md` index line per `_shared/learning-routing.md`'s "Memory write procedure (D4)" at batch approval or auto-resolution. This step does not write it again; it confirms it landed. That same resolution step also writes `verify-expectations.json`'s `memory` key in `$PIPELINE_RUN_DIR` — an empty array when nothing resolved to Apply for this run — see Verify execution below
- **Upstream feedback** — already filed when resolved to filed. The console executes, in every mode: for each `U#` item resolved to filed — an Override chunk answer, or `consoleAutoResolve`'s own auto-resolution (the one path where Approve all's own default is overridden to filed; see `review-console.md`'s Auto-resolution short-circuit) — `review-console.md`'s "On approval" step 9 invoked `/claude-tweaks:feedback --pre-confirmed` with the staged, already-scrubbed body at that moment — the console's own resolution satisfies `/feedback`'s confirm gate for that item unless its drift check finds the staged file changed since the console rendered it, in which case `/feedback` falls back to its own per-item confirm (`feedback/SKILL.md`'s Step 7) and files only after that. This step does not invoke `/feedback` again; it confirms the filing landed. That same resolution step also writes `verify-expectations.json`'s `upstream` key in `$PIPELINE_RUN_DIR` — an empty array when nothing resolved to filed for this run — see Verify execution below
- **Acceptance labeling** (record mode only — Phase 1's record identity; a materialized header is not required) — run `verification-brief.md`'s procedure, starting from its **Routing** section. This run closes exactly one record, so pass that record's own number as `$CLOSING_SUB_ISSUES` — the one-element closing sub-issue set that file's **Self-inclusion rule** reads (`/claude-tweaks:dispatch`'s group gate is the one caller whose set holds more than one). That file owns the routing decision, not this bullet: it sends a record with a resolvable parent to its Parent-Gate Procedure (the parent carries one gate for all its sub-issues, and this sub-issue gets none) and everything else through its Steps 1-4 — for `app-route`/`rendered-page` plans, gating on a clean visual-review pass via Step 2.5's safety net when `/review` only produced a recommendation, then handing the rendered acceptance packet to `/claude-tweaks:accept`'s automatic entry (`accept/automatic-entry.md`, read from that file's Step 4), which posts it when the record has none yet and, above the oversight floor, applies `accept:pending` (the Parent-Gate Procedure keeps `demo:pending` on the parent). Do not re-derive the parent condition here; the two call sites that bypass this step entirely (`review-console.md`'s auto-merge short-circuit and `dispatch/settle-and-merge.md`'s group gate) inherit it from that same record-mode determination, which is the point of it living there. **Gate the read:** when this run is record mode, read `verification-brief.md` in this skill's directory — that file's Routing section (cited earlier in this bullet) internally sends a resolvable-parent record to its Parent-Gate Procedure and every other record through its Steps 1-4, applying Step 2.5's `app-route`/`rendered-page` safety net once plan kind is known there. Conversation-based work has no work record to label — skip this bullet and do not read the file (that file's own header states the same restriction)

Commit with a message summarizing the wrap-up actions. When the run is `current-branch` mode,
include one `Fixes #{issue}` line per resolved issue in this commit message — it is the
closing-keyword carrier for current-branch runs (see `cleanup-procedures-execution.md` Section C); GitHub
closes the issues when the commit reaches the default branch. Resolve the issue set from
`{run-dir}/wrap-up-pack.json`'s `inputs.closingRecords` whenever it is an array (a multi-spec current-branch
run can resolve more than one; which records a run may close is defined once, at
`cleanup-procedures-execution.md`'s Section C step 2) — an empty array stamps no `Fixes` line.
Only when that field is `null` or the pack could not be produced,
fall back to this run's own identified record (Phase 1 — a `#`-prefixed argument, or a
branch/commit reference) as the single issue resolved. A run with neither — conversation-based
work — carries no closing keyword; there was never an issue to close.

**`worktree` mode under `integration-model: pr-first` (`_shared/integration-model.md`): no `Fixes` line here.** The run's draft PR
(`_shared/pr-early-run-lifecycle.md`) already carries one `Fixes #{n}` line per record, composed
at PR-open time — adding a second, differently-scoped set here would duplicate (and risk
disagreeing with) that authoritative list. This step's commit is an ordinary commit.

**Archive the spec header (#3976).** `worktree` mode under `integration-model: pr-first`, after the
commit above and before the Phase exit call below, as its own Bash call:
`node "${CLAUDE_PLUGIN_ROOT}/bin/archive-run-header.js" --run "{run-dir}"`. It `git mv`s the run's
tracked `work/` and `spec-{N}/work/` files to `archive/{run-id}/` in one commit on the run branch, so
the Phase exit push carries it and the merge lands the header already archived. It never stops
wrap-up: it logs its own line (`_shared/auto-decision-log.md`'s **CLIs that log their own
entries**); on any exit other than 0, log one `SKIP` and continue — reconcile's `archiveRunDir`
archives the header after the merge. Skip it under
`MULTISPEC_REVIEW_DEFER=1`: `flow/multispec-review-console.md`'s Shared teardown step 0 moves every
spec's header in one commit.

**Phase exit (any run with a run dir, `_shared/integration-model.md`):** one call pushes this
commit and flips wrap-up's PR checklist row —
`node "${CLAUDE_PLUGIN_ROOT}/bin/phase-exit.js" --run "{run-dir}" --phase wrap-up --worktree "{worktree-path}" --fixes {n}[,{m}...]`,
in any model or mode; it pushes only under `pr-first` in `worktree` mode. `{run-dir}` is the
archive path once cleanup item 8 archived the run directory (`_shared/git-discipline.md`'s
Post-push merge-state check) — routed per `_shared/git-discipline.md`'s Phase exit section
and `_shared/pr-checklist-refresh.md`'s Phase-checklist update section. This is the last phase-exit
push of the run; it does not mark the PR ready for merge or touch its draft state — that
transition belongs to the merge-path sub-issue, not this one (Non-Goals).

**Branch finish (`worktree` mode, `integration-model: pr-first`, #3813).** The run's one branch
finish, reached on every path through this step: after the commit and phase-exit push above, so
the PR head holds every wrap-up change, and before cleanup item 4 removes the worktree. Skip it
under `MULTISPEC_REVIEW_DEFER=1` — `/claude-tweaks:flow`'s Shared teardown finishes the shared
branch — and it is never reached after the auto-merge short-circuit, which merges on its own path
and bypasses this step. Merge only when the `phase-exit.js` call above printed `push.state`
`pushed` and `commit.clean` `true` (it still pushes when `commit.dirty` lists uncommitted paths):
any other state skips the merge, landing on `pending-review` as leave-open does, with one `SKIP`
line via `log-decision.js` naming the state or the `commit.dirty` paths and its reason — never
merge a remote head that lacks this step's commit. Otherwise route on the Review Console's merge half: "Approve all +
merge", or `console.json`'s `merge.resolution` `merge` (an attended "Approve all + merge" writes no `merge`
object — once the session no longer holds the choice, `decisions.md`'s `Review Console: terminal
decision approve-all-merge` line is the record). An attended "Approve all + merge" runs the merge procedure below without the re-check, so a human's choice is never re-judged; a stored `merge` is re-checked first. Before merging on a stored `merge`, run `node "${CLAUDE_PLUGIN_ROOT}/bin/console-resolve.js" --run "$PIPELINE_RUN_DIR" --recheck-merge`
(#5833): it re-reads `decisions.md` for a needs-human, malformed or, when the console stored `merge`, still-missing `merge-check`
verdict. Merge only when it exits 0 and prints `recheck-merge merge`. When it prints
`recheck-merge leave-open`, the CLI has already logged the verdict and rewritten a stored `merge` to `leave-open`,
so the run skips the merge and lands on `pending-review` as leave-open does. Any other exit skips
the merge too, with one `SKIP` line via `log-decision.js` naming the exit. An attended merge, or a stored `merge` the re-check
confirms, runs `_shared/pr-first-merge.md`'s procedure — read as one composed bundle: `node "${CLAUDE_PLUGIN_ROOT}/bin/compose-context.js" --run "$PIPELINE_RUN_DIR" --step merge "${CLAUDE_PLUGIN_ROOT}/skills/_shared/pr-first-merge.md" "${CLAUDE_PLUGIN_ROOT}/skills/_shared/pr-checklist-refresh.md"`,
then read `$PIPELINE_RUN_DIR/context/merge.md` (source files directly if compose is unavailable).
"Approve all, leave PR open", Override, and a console the empty-console fast path skipped carry
no merge decision: they skip the merge, landing on `pending-review`. Then run cleanup items 4, 6,
7 and 8 in canonical order (`cleanup-procedures-execution.md` Sections C, D, E, B) — item 4's
Section C step 3 finds the merge already routed.

**Leave-open mergeability re-check (`worktree` mode, `integration-model: pr-first`, #3483).** When
the Review Console's merge half resolved leave-open — `console.json`'s `merge.resolution` reads
`leave-open`, or an attended console chose "Approve all, leave PR open" — the merge path
(`_shared/pr-first-merge.md`) never runs, so the push above is the last time anything reads the PR
before a human opens it. A sibling merge that landed during the run can have left the PR `DIRTY`,
and GitHub then runs no `pull_request` workflow on it: the parked PR shows no test run, which reads
as "checks still pending" (#3298). Here the run takes the conflict that `_shared/git-discipline.md`'s
Post-push merge-state check otherwise leaves to the merge path at wrap-up's exit. Reuse the state
that check's `pr-merge-state.js --phase wrap-up` read just printed (`phase-exit.js`'s
`mergeState`) — never a second read — unless
it printed `unknown` (GitHub's mergeability computation, which that request started, not finished
straight after the push), exited 3 because cleanup item 8 (`cleanup-procedures.md`) had already
archived `$PIPELINE_RUN_DIR` (a resumed wrap-up — item 8 now runs after the Branch finish) — or never printed
one: `mergeState.exit` is `null` (the sub-CLI threw). Then take one read
of its own, as the last call of this execution step — after the `phase-exit.js` call, before the
Verify execution section:
`node "${CLAUDE_PLUGIN_ROOT}/bin/pr-merge-state.js" --run "{run-dir}" --phase wrap-up`, where
`{run-dir}` is `$PIPELINE_RUN_DIR` while it still resolves, or
`$RUN_ROOT/.claude-tweaks/pipelines/archive/{run-id}/` once item 8 archived it
(`_shared/timing-render.md`'s archive-path rule; the CLI exits 3 on a run dir that no longer
exists). The worktree is still there: under leave-open, `cleanup-procedures-execution.md` Section
C's step 4 stops with no merge commit. A late `unknown` is not read again. Route on the state in
every mode; only git's own auto-merge runs, so there is no judgment to surface:

- **`conflicting`** — run that section's Catch-up steps 1-5 against this worktree, with two
  substitutions. Step 4 never resolves a conflict: on a conflicted merge, list the conflicting
  paths (`git -C "{worktree-path}" diff --name-only --diff-filter=U`), then run
  `git -C "{worktree-path}" merge --abort` as its own Bash call, and skip step 5. And the steps'
  own log lines give way to one `mergeability:` line: a clean merge step 5 pushed logs
  `DIRTY → merged main as {after short}`; a conflict logs `DIRTY — conflict in {files}`; a merge
  that brought in nothing (step 5's stale-forge case) logs `DIRTY → nothing to merge (forge state
  stale)`; a catch-up that could not run — step 1's uncommitted changes, a failed fetch or push —
  logs `DIRTY — not caught up ({reason})`.
- **Any other state** — log `mergeability: {mergeStateStatus}` (`CLEAN`, `BLOCKED`, `UNKNOWN`, …),
  or the printed `state` when no `mergeStateStatus` was read (`read-failed`, `gh-absent`, `no-pr`),
  or `exit 2`/`exit 3` when the read printed nothing (the CLI prints no `state` on those exits);
  nothing else changes. The `SKIP` that check already wrote for a failed read stays as written.

Log with `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "{run-dir}" --status AUTO
--section "/wrap-up" --step "Leave-open mergeability re-check" --reversibility high --text-file
"{text-file}"`, the file holding `mergeability: {outcome}` per `_shared/auto-decision-log.md`'s Text
from git or a user paragraph — `{files}` and `{reason}` are git-supplied file names and error
text, so they never go in a double-quoted `--text`. The phase-trace report's Verdict line
(`summary-template.md`) and `/claude-tweaks:flow`'s resume-to-merge row
(`flow/summary-template.md`) name a `DIRTY` outcome, so a parked PR whose CI GitHub suppressed is
visible from the summary; any other outcome stays in `decisions.md` only. A merge outcome of
`merged`, `armed`, or the merge path's own `pending-review` skips this paragraph —
`_shared/pr-first-merge.md` Step 2.5 already read the state on that path.

### Verify execution

The verb reads `verify-expectations.json` from `$PIPELINE_RUN_DIR` — written by the Review Console at resolution time, always (see the Memory updates and Upstream feedback bullets above) — alongside repo and forge state. Run `wrap-up-engine.js verify --run-dir "$PIPELINE_RUN_DIR" --base {base}` and insert its output table **verbatim** — never summarized or paraphrased — as this section's evidence. `{base}` is the same base ref `summary-template.md`'s ladder already resolved for this run. `--run-dir` takes the run's original (pre-archive) `$PIPELINE_RUN_DIR` path even after Section B archived the run — the verb resolves the archived copy itself. An archive path under this checkout's own `.claude-tweaks/pipelines/archive/` is recognised and passes, but any archive path outside it makes `run-dir-archived` report `original path still present`.

On exit code 3, do NOT emit the closure line: surface `BLOCKED — {failing check row(s), verbatim}` in the phase-trace report's Verdict (which renders next, per `SKILL.md`'s Phase 4 order — `summary-template.md`'s #2550 carve-out still applies) and stop after the report. Only `fail` rows force this — `unknown` and `skip` rows are quoted in the closure line alongside a passing verdict instead; they do not block, but they are not silently dropped either. This is a structural property of the check registry, not a judgment call made here: a check that found genuinely unowned, pre-existing residue (e.g. `plans-ledger`'s "found, not owned" case, #2552) reports `skip` with the residue named in its detail, precisely so a run whose only non-passing rows are informational ones like this one closes normally instead of forcing `BLOCKED` for something outside the run's own scope.
