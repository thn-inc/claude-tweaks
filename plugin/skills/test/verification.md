# Shared Verification Procedure

Canonical verification procedure used by `/claude-tweaks:build` (Common Step 5), `/claude-tweaks:test` (Step 1), `/claude-tweaks:deepen` (Step 5), and `/claude-tweaks:simplify`. This file is the single source of truth — all four skills reference it instead of duplicating the logic.

## Step 1: Resolve Commands

Read CLAUDE.md for the project's specific verification commands. Look for:

- Type check command (e.g., `pnpm typecheck`, `tsc --noEmit`, `mypy`)
- Lint command (e.g., `eslint .`, `ruff check`, `golangci-lint run`)
- Test command (e.g., `pytest`, `jest`, `go test ./...`)
- Any project-specific test scripts or configurations

If CLAUDE.md doesn't document verification commands, scan `package.json` scripts, `Makefile`, `pyproject.toml`, `Cargo.toml`, or equivalent for the project's stack.

## Step 2: Execute

**Before running anything below, check whether verification can be skipped.** This is the first thing to evaluate in this step, not a caveat to discover after the runner has already been invoked — a `/flow` pipeline call that skips straight to the command below without checking this first defeats the whole point of the skip.

### Skip-if-recent (for /flow pipelines)

`/claude-tweaks:test full` never takes this skip, by signal or by stamp (`test/SKILL.md`'s Whole suite here). <!-- local-run: by-name -->

When running inside a `/claude-tweaks:flow` pipeline and the previous step already ran verification successfully (indicated by `VERIFICATION_PASSED=true` in the pipeline context), check the accompanying `VERIFICATION_SHA` (set by `build/SKILL.md` Common Step 5) against the current `git rev-parse HEAD`:

- **Match** — `skip this procedure entirely` and note: "Verification skipped — passed in previous pipeline step." This prevents redundant type check + lint + test runs when `/flow` chains build → test. It is the expected branch after a moved base too: build's Pre-verification catch-up (`_shared/pre-verification-catchup.md`) merges the integration branch in before its own run, so `VERIFICATION_SHA` already names the merged HEAD, and a later bookkeeping-only commit takes the Mismatch branch below, which re-selects from the stamp's anchor.
- **Mismatch** (`VERIFICATION_SHA` present but different from `HEAD`) — the tree changed since build's verification. Do not classify the delta by hand and skip: run the scoped invocation (Re-verify scoping below), so the runner classifies the delta since the last full pass (the stamp's `fullSha`, as only a full run advances it; a bookkeeping-only delta since a clean, passing non-full stamp, `scoped` included, is measured from that pass and resolves to `none`) against `.claude-tweaks/verify-scope.json`. **Every path bookkeeping-only** (e.g. the shipped declaration's `docs/plans/*-ledger.md` and `.claude-tweaks/pipelines/**` rules — a run ledger commit, a materialized `work/*-spec.md`) resolves to `none`: no suite runs, the runner prints `still-verified: bookkeeping-only delta ({paths})`, and it re-stamps HEAD. That re-stamp is the point (#3284): a skip that never reaches the runner leaves the pass stamp at `VERIFICATION_SHA`, which `--stamp-status` never reports as verifying the moved HEAD, so a dispatched group's second call (no conversation signal) re-triggers `/claude-tweaks:test` at review Step 1.5. **Any other delta** runs the suites its paths map to, noting: "Verification re-run — tree changed since build's pass ({old-sha} → {current-sha})." A project with no declaration runs the full procedure below (the scoped invocation is a usage error without one).
- **Signal absent** (`VERIFICATION_PASSED` unset, or `VERIFICATION_SHA` missing — the second call of a dispatched group, whose conversation never saw the first call's signal) — read the runner's own artifact instead (#1921), one plain command:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/verify.js" --stamp-status
```

  It prints one JSON object — `{present, sha, head, dirty, scope, fullSha, match, verifiedHead, baselineAdjudicated, preExistingAdjudicated, reportPath, suiteComposed, generatedExempt, liveGeneratedExempt, scopeError}` — and exits 0 in every case (status is data, not failure). `verifiedHead: true` (a clean HEAD covered by a full pass — `match: true` — or by a baseline-adjudicated pass (Baseline adjudication below; `match: false`), or by a passing scoped run whose `fullSha` is still an ancestor of HEAD) → skip with the note `Verification skipped — runner stamp {sha} ({scope}) verifies HEAD; report: {reportPath}` and log an `AUTO` decision per `_shared/auto-decision-log.md` (`--step "Skip-if-recent (runner stamp)"`). Any other state → consult the scoping table below: with a declaration and a usable anchor the re-verify sites run scoped; otherwise run the full procedure and note why (`Verification re-run — runner stamp {absent | {sha} ≠ HEAD {head} | dirty tree | scope {scope}}`). The conversation signal keeps precedence when present; the stamp is the path for a caller that has none. Fail-open: a missing or stale stamp is never a reason to trust a skip, only a matching one is.

**Note:** Skipping verification does not skip QA. When `/claude-tweaks:test` skips this procedure — by conversation signal or by a matching runner stamp — and QA stories exist, it still runs QA story validation separately.

**Not skipped — execute.** Run every resolved check through the deterministic runner — one plain command at the invocation level (no `;`, `&&`, or pipe chains):

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/verify.js" --run "$PIPELINE_RUN_DIR" --default-suite-slots {slots} --cmd types="tsc --noEmit" --cmd lint="eslint ." --cmd tests="npm test"
```

**Suite slots (#5119).** Before any run invocation below, resolve the project's slot count once, as its own plain command (no `$(...)`, per the worktree-guard note below), and paste the printed integer as `{slots}`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values verify-suite-slots
```

The runner queues for a machine-wide slot before it runs a check; `suite-slots.md` in this skill's directory has the lanes, the resolution order and the held-slot environment. Read-only modes (`--stamp-status`, `--changed-files`) take no slot and reject the flag.

**Pipeline sites add the baseline flags.** With `$PIPELINE_RUN_DIR` set, append `--baseline`/`--baseline-cmd` (and any `--cmd-env`) for each check the declaration gives a `retry.{check}` template — exact form under Baseline adjudication below.

`--run` names the pipeline run so the runner appends its `verify` event to that run's `events.jsonl` (#1928, the tasks→test boundary in `bin/phase-timing.js`); an unset `$PIPELINE_RUN_DIR` passes an empty value and writes no `verify` event, and a run dir outside the main checkout is refused on stderr without failing the run; the event's `flakyRetried` lists retried test *file paths* (the pass stamp's shape), not check names.

Substitute the project's own commands from Step 1, one `--cmd <name>=<command>` per resolved check, and omit any stage the project doesn't have (`--cmd tests="npm test"` alone is still a valid shape — in this repo the whole set is `npm test -- --full`, run with `--local` since the repo declares `localRuns`). The reserved names `types`, `lint`, and `tests` get the ordering policy: `types` and `lint` run concurrently, `tests` starts only after every supplied one of them exits 0, and a stage-1 failure reports `tests` as `skipped: fail-fast`. Any other name runs serially after the known stages under the same fail-fast — a monorepo with several independent typecheck commands must not name them `types-core`/`types-worker`/`types-web`: each would be skipped as `fail-fast` whenever `tests` fails for a reason unrelated to any of them (except on a `--baseline` run — see Baseline adjudication). Combine them into one `--cmd types="tsc -p core && tsc -p worker && tsc -p web"`, or give each its own `verify.js` invocation, so they still get the fail-fast-before-tests treatment (#2341). The runner resolves its own paths (#1921): inside a git checkout, logs land under `{git-dir}/claude-tweaks-verify/` and the suite-count stamp at `{git-dir}/claude-tweaks-test-count.json` — the checkout's own git dir (`git rev-parse --git-dir`), so a concurrent session's run can never clobber it; outside a checkout it falls back to a fresh directory under the OS tmpdir with no count stamp — so `flakyHits` is not persisted and the `flaky-allowlist` escalation never renders. `--log-dir` and `--count-stamp` still override when passed explicitly. Hence no `$(...)` in the invocation above: the worktree Bash-shape guard (`_shared/scratch-worktree.md` §7) refuses two in one command. `--git-dir` on a run redirects logs and the count stamp only — it never writes the pass stamp. <!-- local-run: defines -->

**Foreground rule.** Run the runner in the foreground of the calling agent — never with `run_in_background`, and never start a second attempt while one is running (`[IL-108]`; #1904). A run that needs to outlive the agent's turn is a sign the check set is wrong, not a reason to background it. One exception, for the orchestrating session only: when the full resolved set is known to run past the calling tool's foreground ceiling (Claude Code's Bash tool caps a foreground call at 600s; this repo's full `npm test` takes ~16 minutes on a Windows checkout), run the same single command with `run_in_background` and start nothing that depends on its result until that command exits. How to wait depends on the session: in an interactive session the harness re-invokes the session when a `run_in_background` command exits, so ending the turn is the wait; in a headless session nothing re-invokes it, so wait with the Monitor tool's until-loop on the background command's completion. Never wait on `report.json` alone — it may be a stale file from an earlier run. Then read the outcome from the runner's stdout and `report.json`. A dispatched subagent never backgrounds it — its turn cannot wait on a notification — and a second attempt never starts while the first runs. A dispatched subagent's single repeat of a CI wait that ended on its timeout (the Push first paragraph below) is not a second attempt: the first call has ended. **Pass an explicit `timeout` above the suite's typical duration.** The calling tool's default foreground window (commonly ~120s) silently backgrounds a still-running command rather than erroring — a suite that runs longer must set `timeout` accordingly, or the "foreground" run demotes itself with no signal beyond a shorter-than-expected tool result (#2688). The suite slot's queue wait (`suite-slots.md`) counts against that timeout too: with fewer slots than concurrent sessions, a run can queue behind several full suites before its checks start. So set a `verify.js` call's `timeout` to the 600s foreground ceiling above. A call that comes back timed out or backgrounded while stderr shows the `waiting for a test-suite slot` line was queued, not hung. A dispatched subagent then does not retry or start a second attempt: it ends the unit with `STATUS: BLOCKED`, quoting that waiting line (holder pid and cwd), so the dispatcher re-runs it once the slot frees.

**A targeted run never stamps.** A partial `--cmd` set (types only, a scoped test path) must pass `--no-stamp` — the runner trusts the caller's `--cmd` flags as the complete set, so without it a partial run leaves a false `scope: "full"` stamp. A targeted run is an explicit local request, so it also passes `--local` when the project's declaration sets `localRuns`: without `--scope` it names a CI-declared check, which that key refuses with exit 2 unless `--local` is passed. <!-- local-run: targeted -->

`--cmd` values are opaque strings executed by the child shell. If a compound value (e.g. `--cmd tests="a && b"`) trips a worktree session's command text-shape guard (see `_shared/scratch-worktree.md`'s "## 7. Shell constraint"), split it into two `--cmd` checks instead.

**cwd assumption (#2376).** Every `--cmd` spawns with the invoking process's own cwd — the runner never changes directory on its own. In a monorepo where the package/workspace root isn't the git repo root (a nested pnpm/npm/yarn workspace, a Cargo workspace member, etc.), a command like `pnpm --filter app lint` run from the repo root can **silently no-op and exit 0** rather than failing — `pnpm --filter` outside any workspace matches zero packages and treats that as success, which is a materially worse failure mode than a loud error since a passing check set then looks trustworthy when it never ran. Pass `--cwd <dir>` (e.g. `--cwd packages/app`) to run every `--cmd` in that directory instead of baking a `cd`/`-C`/`--filter`-workspace-root prefix into each command string by hand. `--cwd` is rejected alongside `--stamp-status`/`--changed-files` (both read-only, no check to place anywhere) the same way `--run` already is. It must stay inside the invoking checkout (#3799): a `--cwd` in another repository or worktree exits 2 before any check runs, since the stamp and report belong to the checkout verify.js runs from — to verify that checkout, run verify.js from inside it.

**Per-check environment variables (#2779).** To set a variable for one check's process only, pass `--cmd-env <name>=<KEY=VALUE>` (repeatable; `<name>` is that check's `--cmd` name) — never a `KEY=VALUE` prefix inside the `--cmd` string, which `cmd.exe` rejects on Windows. The variable is merged over the inherited environment for that check alone, and a `<name>` matching no `--cmd` is a usage error (exit 2).

### Reading the result

The runner's stdout is already bounded — one table row per check plus at most one ≤100-line failing region per failed check (plus the short informational `Pre-existing:` lines below), never raw check output. Its exit code is the gate: 0 when every non-skipped check passed, when a failing run was baseline-adjudicated with nothing attributable (Baseline adjudication below), or when every failing file was covered by the declared `preExisting` allowlist (Declared pre-existing failures below) — `report.json`'s `pass` stays raw, and that exit verdict is recorded beside it as `effectivePass` (#3316). It writes `{log-dir}/report.json`: per-check `{command, exitCode, durationMs, logPath, summary, failingRegion}` — plus, after a flaky retry (#1925), `flakyRetried`/`retryFailed`/`retryAttempts`/`retryDecision` (plus `counts` where a test summary parses; a skipped check carries `{skipped: "fail-fast"}` in place of an exit code), and top-level `pass`, `startedAt`, `durationMs`, `sha`, and `dirty` (plus `testCountRegression` — see below — when one fired), and `flakyEscalation` when an allowlisted file has hit the escalation threshold. The recorded `exitCode` is the check command's own — judge each check by it, never by grep side effects. Each check's full output is in its own `{log-dir}/{name}.log` for a recovery read of last resort; read the failing region the runner already extracted, never `cat` the log. After a flaky retry, `summary`, `counts`, and `logPath` still describe the **original failing run** — the retry outcomes live only in `retryAttempts` — so Step 3's Details column shows the pre-retry counts next to a `pass (flaky-retried: …)` status; the CAVEAT line is what disambiguates the two. Each check also carries a `cost` (CPU time) and the report a `testRuns` block; `test-cost.md` in this skill's directory has the fields and the log.

### Suite-count regression caveat (#881)

When a count stamp is in play (passed explicitly, or the in-checkout default), the runner compares the `tests` check's own parsed count (`counts.tests`) against the count persisted at that path by the previous run, and rewrites the stamp with this run's count regardless of outcome. A **drop** — this run's count strictly lower than the previous one — never fails the run (the `tests` check's `exitCode` alone still decides pass/fail); it surfaces as a `CAVEAT:` line in the runner's stdout, distinct from the pass/fail table, and as a `testCountRegression: {previousTests, currentTests, droppedBy}` field on `report.json`. Present that line verbatim in Step 3's report when it fires — a quieter suite reads identical to a clean pass otherwise (IL-84: an enumerated glob silently excluded a whole test directory while `npm test` still exited 0). A steady or higher count, or no previous stamp (first run — bootstrap), produces no caveat. A legitimate test removal also drops the count; the caveat flags it for a human to judge, not to block on. When the `tests` check's own output fails to parse a count at all (an unrecognized runner format — `sniffFamily` returned `generic`, or a family's summary line didn't match) and a count stamp is in play, the comparison is never silently disabled: the runner prints `CAVEAT: tests counts unparsed (family {family}) — count-stamp comparison skipped; see {logPath}` and `report.json`'s check entry carries `countsUnparsed: { family }` — present that line verbatim too (#1837).

### Re-verify scoping (#1923)

The runner owns execution and scope (`verify.js --scope`, #1922); this table owns *when* a site asks for scope. Every site below cites this table — none restates it.

| Site | Mode |
|------|------|
| Build Common Step 5 (`/claude-tweaks:build`) | scoped (the impact subset via [impact-selection.md](impact-selection.md) when the declaration has `impact`; taken from the PR's CI job via [ci-source.md](ci-source.md) when it has `ci`; full without a declaration; no stamp yet, an `impact`/`ci` declaration diffs from the merge-base) |
| Build's pre-review catch-up re-run after a `merged` or resolved `conflict` outcome (`/claude-tweaks:build`, `_shared/pre-review-catchup.md`) | scoped |
| In-pipeline `test` after build, `VERIFICATION_SHA` ≠ HEAD (`/claude-tweaks:flow`) | scoped (`none` on a bookkeeping-only delta) |
| Second call's auto-inserted `test` (`/claude-tweaks:flow`) | scoped against `fullSha` |
| Polish re-verify (`/claude-tweaks:test skip-qa`, `/claude-tweaks:flow`) | scoped |
| Review-fix re-verify (`/claude-tweaks:review` Step 3 Routing) | scoped |
| Multi-spec spec-N `test` step (`/claude-tweaks:flow` multi-spec) | scoped (`none` on a bookkeeping-only delta) |
| Standalone `/claude-tweaks:test` | full without `localRuns`; scoped under it |
| `/claude-tweaks:review` Step 1.5 standalone auto-trigger | scoped when it passes `--source review`, else as standalone `/claude-tweaks:test` |
| `/claude-tweaks:test affected` | the shared changed-file set (`verify.js --changed-files`) |

`--changed-files --ignore-stamp` (#3048) skips the stamp anchor and resolves the base from `--base`/`--integration-branch` (same exit 1 and base-equals-HEAD warning). `affected`, `qa affected`, and scoped re-verify (`--scope`, the same stamp-anchored base) keep the anchor; this skill's pipeline QA story selection and its design CLI gate pass it, so a stamp written before bookkeeping commits never narrows them to those commits.

**Scoped invocation.** A "scoped" site runs Step 2's command with the declaration and the integration branch added — one plain command (shown for a declaration whose `checks.tests` is a single command string):

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/verify.js" --run "$PIPELINE_RUN_DIR" --default-suite-slots {slots} --scope .claude-tweaks/verify-scope.json --integration-branch {ref} --baseline origin/{ref} --cmd types="tsc --noEmit" --cmd lint="eslint ." --cmd tests="npm test"
```

`{ref}` resolves via `_shared/integration-branch.md`'s ladder (the runner has no `origin/HEAD` fallback and exits 2 without it when no usable stamp anchor exists). **When `checks.tests` maps suites** (`#3022`), no `--cmd` is required — each selected suite, and `types`/`lint` when declared, runs its declared command; omit the `--cmd` flags unless one check needs a one-off override (same name wins over the declared command; `tests` is not itself a declared suite in map form, and naming it is a usage error, exit 2). The runner refuses a set missing a required check from either source (exit 2 naming it). **A missing `--scope` file is a usage error** (exit 2, naming the resolved path) — a silent full-run fallback hid stale or mistyped paths (#3017); with no usable stamp anchor (none yet, or one stranded by a rebase or force-push) a run whose declaration has an `impact` or a `ci` block diffs against `--integration-branch`'s merge-base; otherwise, and for an explicit `--base`, it forces `full`. A scoped stamp is never a full pass (`--stamp-status`'s `match` stays `false`), but it does verify HEAD: Skip-if-recent and `/claude-tweaks:review` Step 1.5 read `verifiedHead`, so the next gate never re-triggers a passing scoped run.

**CI source (#4347).** When the declaration has a `ci` block, a `--scope` run takes a suite's full run from the PR's CI job on HEAD instead of running it here — HEAD must be pushed and be the open PR's head, on a clean tree (or one dirty only in inert paths) — and, without the declaration's `localRuns` key, falls back to the local run with a named reason otherwise, except `head-not-pushed`, which exits 3 under any declaration (under the key every reason exits 3 or needs `--local`). A CI-sourced pass does not cover macOS, Node 22 or Windows. Read [ci-source.md](ci-source.md) when the declaration declares `ci` or a report carries `ci`. <!-- local-run: ci-no-answer -->

**Push first, and exit 3 (#5370).** With a `ci` block, a `pr-first` worktree run pushes its branch immediately before each scoped invocation, after any commit or catch-up merge that moves HEAD, including a commit `/test` itself makes (flow's story step committing a story file): `git -C "{worktree-path}" push origin {branch}` (`_shared/pr-early-run-lifecycle.md`'s Step 2 push form). CI answers only for the open PR's head. Decide the first call's form from the roster, then handle the call's outcome by the branch that matches how it ended.

**First call: which runs never push.** A run with no PR to push to passes `--local` on its first call: <!-- local-run: unpushed -->

- `local-merge`, `current-branch` (`_shared/integration-model.md`'s resolution)
- a parallel-wave member, which never pushes (`flow/multispec-parallel-waves.md`)
- a standalone run on a branch with no open PR (the Standalone rule below)
- a run on the integration branch itself (the release's delta review, `release/execute.md`)
- a pre-push run (an implementer's affected set, the express lane)

**Outcome: the call ended on its timeout.** A call that times out is never exit 3 and never triggers `--local`. CI's wait (`waitSeconds`, 900 s by default) can outlast the 600 s foreground ceiling: <!-- local-run: defines -->

- Orchestrator: the orchestrating session takes the Foreground rule's exception above.
- Subagent: a dispatched subagent, which cannot hold a Bash call past 600 s, runs the call with a 600 s timeout and, when that call consults CI (a scoped call without `--local`, under a declaration with a `ci` block) and the tool result shows it ended on the timeout with no check started (no check rows, no `waiting for a test-suite slot` line), runs the same command once more, the Foreground rule's one allowed repeat. The CI run keeps going, and `verify.js` waits on CI before it takes a suite slot or starts a check, so the second call finds it finished or nearly finished.
- A call moved to the background instead of ended ends the unit `BLOCKED`, as in the slot case, and so does a `--local` call that ends on its timeout or a repeat that also does. <!-- local-run: defines -->

**Outcome: the call exited 3.** A scoped run exits 3 on `head-not-pushed` under any declaration, and on every other reason CI cannot answer only under `localRuns: "on-request"`. It exits 3, which is never a test failure: stderr's first line names the check and the reason (`no verdict yet for check "{check}" — CI could not answer ({reason})`). Branch on the reason:

- In a `pr-first` worktree run with a run dir set, on `head-not-pushed` push and re-run once.
- In that same run, on `no-open-pr-at-head` open or record the PR (`_shared/pr-early-run-lifecycle.md`'s Run start) and re-run once.
- Outside that case, every other scoped call takes the Standalone rule's no-push path below.
- On a second exit 3, or any other reason, re-run with `--local` and, when a run dir is set (the Standalone path has none), log one entry under the calling skill's section: `AUTO {time} — Verification: no CI verdict for suite "{suite}" ({reason}); re-ran with --local on this machine. Reversibility: high.` <!-- local-run: ci-no-answer -->

This adds no stop in `auto` mode, and fix mode never reads exit 3 as a failure.

**Baseline on the same invocation (#3511).** When the declaration gives a `retry.{suite}` template, a scoped site adjudicates a failure on this same command — the `--baseline origin/{ref}` shown above — never by abandoning the scoped form for a second, unscoped full run; `--baseline-cmd` resolves per the `--scope` resolution rule in Baseline adjudication below. With no `retry` template, drop `--baseline` (the runner refuses it, exit 2).

**After an integration-branch merge.** A run that merged `{ref}` into its own branch after its last full pass would otherwise re-verify every file the merge brought in. The scoped invocation's existing `--integration-branch {ref}` narrows that: when a usable stamp anchor exists and a merge commit after it has `{ref}` history as its other parent, the runner drops every changed path whose content at HEAD equals `{ref}`'s tip (working-tree edits always stay), and keeps the anchor as the base. A path the branch itself touched as of that anchor is never trusted on `{ref}`'s content alone — it stays selected even when HEAD now matches `{ref}` (e.g. a merge conflict resolved in `{ref}`'s favour). Narrowing declines when HEAD has no commit ahead of `{ref}` (the integration tip itself, or behind it on that line), or when HEAD's committed tree equals `{ref}`'s (a branch whose only commit merges `{ref}`, even with a dirty edit). The runner also drops it when the narrowed set selects no suite. `{ref}`'s tip must not vouch for itself, and narrowing never earns a zero-suite stamp. A delta whose paths map to no suite at all still selects `none` (or `static-only`, when a path is static-checked) over the full set and still stamps. So does an empty test-impact subset, since the rule covers merge narrowing only (#4638). No call site changes — every scoped site already passes the flag. It is a deliberate tradeoff, never silent: the merged-in files are trusted on the premise that `{ref}`'s tip already passed its own CI, and `report.json`'s `scope.mergeNarrowing` (`{ref, excluded, excludedFiles}`, `null` when no qualifying merge was found or narrowing declined — a narrowing that runs and excludes nothing is still a non-null `{excluded: 0}`) plus a `merge-narrowed:` stdout line record what was skipped. A tool-scoped declaration (`checks.tests` containing `{base}`) substitutes `{base}` = the anchor into its tests command, so the tool itself still runs every merged-in file's tests — narrowing saves nothing there, which errs toward over-verifying, never under.

**Standalone is always full — without `localRuns`.** A site is scoped-eligible only when `$PIPELINE_RUN_DIR` is set (or a parent passed `--source {parent}`, the fallback signal for a caller with no run dir); with neither signal the invocation is standalone — a human asked for the suite and gets the suite; without `localRuns`, never pass `--scope` there. Under `localRuns: "on-request"` a standalone invocation runs the scoped invocation instead, without the baseline flags (Baseline adjudication below), and wherever this file says to run the full procedure for a project with that declaration, the scoped invocation is what runs. Standalone never pushes: with no open PR at the branch (`gh pr view --json state --jq .state` prints no `OPEN`, exits non-zero, or `gh` is absent) its first call passes `--local`; with one, on exit 3 it re-runs once with `--local` and prints the reason and the hint `push the branch and re-run to take the suite from CI`. <!-- local-run: unpushed --> <!-- local-run: ci-no-answer --> It never stops without a verdict. The whole suite runs on this machine only when someone asks for it by name: `/claude-tweaks:test full` (`verify.js --local`, no `--scope`). <!-- local-run: by-name -->

**Report and log.** Step 3 logs one `AUTO` decision per `_shared/auto-decision-log.md`: `AUTO {time} — Verification scoped: {mode} — {n} changed file(s) since {base-short}: {path → rule, …}; suites: {list|none}{; merge-narrowed vs {ref}: {k} merge-identical path(s) excluded}. Reversibility: high.` (the `{path → rule}` pairs come straight from `report.json`'s `scope.matched` — each entry's `rule` is the index of the declaration rule that matched, rendered as that rule's `match` glob, or `null` rendered as `unmatched (fail-closed)`). `matched` is empty whenever no file was classified — a full run forced by an absent declaration or a stale anchor, or a delta of zero files — render `n/a (full run)` / `n/a (no changes)` rather than an empty list. The braced merge-narrowed clause is present only when `report.json`'s `scope.mergeNarrowing` is non-null — `{ref}` and `{k}` are its `ref` and `excluded`.

### Pre-existing failures (multi-spec batches)

In a multi-spec `/flow` run, `flow/multi-spec.md`'s pre-flight verify sweep runs this procedure once against the unmodified base, before spec 1's build begins, and records any failures to the parent run directory's ledger (phase `test`, status `open`). Before diagnosing a verification failure for an individual spec, check that ledger for an existing entry describing the same failure — if found, cite it (`Pre-existing — see ledger #{N}, batch pre-flight sweep`) instead of independently re-deriving the same root cause. Only diagnose failures not already covered by the sweep.

### Isolating pre-existing failures by file, not by keyword grep

A failure count that falls within a documented baseline range (e.g. "239-241 fail on this host")
is not, by itself, proof that none of those failures are new. Confirm it by extracting each
failing test's **source file path** — node's test runner prints one in the stack trace
(`at TestContext.<anonymous> (path/to/file.test.js:N)`) — and checking that none of those paths
are files this build's diff changes or adds, never by grepping the failure summary text for a
component-name or path-fragment substring. A test's assertion message has no obligation to
mention the file or component it protects: a real CI-visible regression from record #1579
(`dispatch/SKILL.md` exceeding the then-40 KB per-invocation ceiling) surfaced in local output as
`no SKILL.md exceeds the 40 KB per-invocation ceiling` with an actual array entry
`['dispatch 41.4 KB']` — a keyword grep for `dispatch-SKILL` (a plausible-looking but wrong
guess at the failure's own vocabulary) found zero hits and let the regression through a run that
otherwise reported `TEST_PASSED=true`, undetected until the hosted CI check caught it
independently. Diff the **set of failing file paths** against a baseline run's own set (or,
absent a baseline run, against this build's own changed/added test files) — a substring search
over free-text failure messages is not a substitute. When no file path can be extracted at all
(a `no-parse` `retryDecision.reason` — an unrecognized output format), this by-file diff has
nothing to isolate; `flake-handling.md`'s Whole-suite re-run path is the fallback for that
case.

Once the by-file diff has isolated a genuinely new failing file, **attribute it by reproducing its
failure mechanism, not by commit proximity.** Read the assertion's own message — the
actual-vs-expected values — and reproduce the failure before naming a cause. A commit that touched
the same directory is a hypothesis, not evidence; an assertion whose actual value is empty,
`undefined`, or `-1` is reporting a broken *lookup*, not broken content, and almost never points at
the commit that changed the content. On a shared multi-spec branch this matters twice over, because
the candidate-commit pool includes every sibling spec's work plus anything that arrived by
catch-up merge, so a plausible-looking commit is always available to blame. One multi-spec run
recorded `tests/demo-visual-decision-adoption.test.js` as caused by the single commit on the branch
that touched `demo/`; the real cause was a bare-LF `indexOf` in the test itself, reproducible on an
unmodified checkout, and the assertion's own message (`Input: ''`) named the empty extraction
immediately. A wrong attribution is worse than none — it closes the question and ships into the
run ledger as a fact.

### Baseline adjudication (#3043)

On a checkout whose suite carries a known environment-specific failure baseline, the runner adjudicates a failing run against the commit the branch forked from, `git merge-base HEAD {ref}`, so a test red at the fork point that the integration branch has since fixed stays baseline — this replaces the hand-run by-file comparison above for pipeline sites. Every pipeline site — any invocation with `$PIPELINE_RUN_DIR` set (including `/claude-tweaks:review` Step 1.5's re-trigger; never `/claude-tweaks:test full`, which passes no baseline flags) — appends, for each check `.claude-tweaks/verify-scope.json` gives a `retry.{check}` template, `--baseline origin/{integration-branch} --baseline-cmd {check}="{template}"`, plus any `--cmd-env` the per-file runs need (they inherit nothing the suite's own wrapper sets) — in this repo's unscoped form, which needs `--local` under its `localRuns` and which no pipeline site runs (pipeline sites append the same flags to the scoped invocation): <!-- local-run: defines -->

    node "${CLAUDE_PLUGIN_ROOT}/bin/verify.js" --run "$PIPELINE_RUN_DIR" --default-suite-slots {slots} --cmd tests="npm test -- --full" --cmd-env tests=CT_HOOKS_GIT_TIMEOUT_MS=60000 --local --baseline origin/main --baseline-cmd tests="node --test {file}"
<!-- local-run: defines -->

That block is the unscoped (explicit `--cmd`) form. **Under `--scope`** `--baseline-cmd` is optional: each declared suite takes an explicit `--baseline-cmd {name}=…` when one is given, else the declaration's `retry.{name}` template (explicit always wins; `types`/`lint` and other `--cmd` names have no fallback and need an explicit one); a `--baseline-cmd` may name a `--cmd` or any declared suite, and one that names no `--cmd` or declared suite is a usage error (exit 2), as is `--baseline` with no `--baseline-cmd` and no declared `retry` template. A `--baseline` run (scoped or not) runs every suite even after one fails — only a `types`/`lint` failure still skips the suite tier — so adjudication sees every suite's evidence.

Standalone runs never pass it. No `retry` template → no `--baseline`; the by-file procedure above still applies. An unresolvable `--baseline` ref exits 2 before any check runs. A passing run is unaffected: adjudication runs only when a check fails, and prints `Baseline: not adjudicated — {reason}` and exits 1 when it cannot classify with evidence — a fail-fast skip, a spawn error, a check with no numeric exit (signal-killed), a failing check with no `--baseline-cmd`, an unreadable check log, no extractable failing test file (no-parse), output outside the spec/tap families (no failure-accounting guard), unparsed summary counts (a truncated log), spec entries that do not add up to `ℹ fail N` plus `ℹ cancelled N` (a cancelled test is listed but not counted as failed), a failing entry or TAP `not ok` block that names no test file (unclassified failure), a failing entry or TAP `not ok` block that names only paths absent from this checkout (absent-from-checkout), a failing file the shell cannot be handed safely, a base that already contains HEAD, a ref sharing no merge-base with HEAD (a shallow clone whose fork point is not fetched included), a working directory that does not resolve under the repository root as git spells it, or an adjudicator error. An empty `--baseline` value is a usage error (exit 2).

Otherwise it takes each failing check's failing test files, runs each file that exists at the base in a scratch detached worktree of the base commit, and re-runs every such file once in isolation at HEAD. The verdicts need evidence, not just an exit code:

- **baseline** — a single-file base log and a single-file isolated HEAD log, compared test by test.
  - **What counts as base evidence.** The base log is held to the same accounting guards, with `ℹ cancelled 0`. A base failure that timed out or was cancelled makes the whole base log unproven.
  - **The comparison.** The isolated run must pass the same guards, name only that file, and not be a file-level failure. Any runner-level `ℹ Error:` diagnostic (async work outliving its test) disqualifies a log. It must fail only tests that also fail at base, compared by suite path (`X > works`) between the two test trees. Each path and failing leaf name must occur once in its tree. A suite or parent test counts only when it failed in its own right, never for a failure inherited from its child. Names are read byte-for-byte, and a tree whose nesting does not close cleanly (a suite name spanning lines) is no evidence.
  - **What it cannot see.** The comparison is by test identity, not failure reason. A test that already fails at base covers any failure of that same test at HEAD — a Windows CRLF failure and a new assertion failure in that test read alike. Node itself also hides a file's non-zero `process.exitCode` when a test in the file fails. Only test failures are adjudicated: a check whose non-zero exit also comes from something else (a coverage threshold, a post-step chained into the command) while its test failures are all baseline reads as a pass. The base-contains-HEAD refusal checks ancestry, so a base that absorbed this branch through a squash merge is not caught. The stamp means "no new failing test", and the hosted CI check stays the authoritative gate.
  - **Waived full-run failures.** Every full-run failure the isolated run did not reproduce must show its own `✔` pass there. Absence (a child killed mid-file, a skip, a filter) is no evidence.
  - **Load failures.** A test file that does not load at all has no tests to compare. It is baseline only when all of the following hold:
    - the failure is wholly file-level at base and in the full run
    - the file is unchanged since base
    - it fails at the same sites (a load failure at `1:1` never covers a file-scoped hook failure)
    - its isolated HEAD log is the base log once roots and durations are removed — the same error, not merely the same site
    - HEAD resolves no dependencies — no `node_modules` at its directory or any ancestor, no `NODE_PATH` (the scratch worktree carries no untracked dependencies)
  - A file whose waived list is non-empty prints `CAVEAT: baseline-in-isolation: {file} — in isolation at HEAD it failed only tests that also fail at base; passed there, waived from the full run: {tests}; see {log}` — present it verbatim in Step 3.
- **flaky** — the isolated HEAD run exited 0, its log passes the accounting guards with `ℹ cancelled 0`, and it shows tests > 0, pass > 0, fail = 0. Every test that failed in the full run must show its own `✔` pass there, unless the file failed there only at file level (killed or timed out, #4424). An all-skipped or `echo` run is not clean. Each prints `CAVEAT: baseline-flaky: {file} — failed in the full run, passed in isolation at HEAD; see {log}` — present it verbatim in Step 3.
- **attributable** — everything else, including every file absent at base.

Reruns (#5150): the per-file reruns run one at a time in every phase unless the declaration's `concurrency.reruns` allows more (`suite-slots.md` has the block). A check that timed out has no numeric exit, so it is refused before adjudication and is never evidence. Timeout evidence is a failing check's log carrying a non-zero cancelled count, an inconclusive marker in its failing region, or a declared `timeoutPatterns` substring; evidence on a failing check forces every phase serial, and a rerun that times out, or whose own log carries any of that evidence, forces the later phases serial. `used` records each phase's limit, `null` for a phase that spawned no rerun; `reason` is `default-serial`, `declared`, `timeout-evidence: {check}` or `phase-timeout: {phase}`. A back-off from a declared limit, once a phase it governs spawned reruns, prints `Baseline: reruns backed off to one at a time from declared reruns {n} — {reason}` — present it verbatim in Step 3.

The base checkout lives at `<os tmpdir>/ct-verify-base/<repo-key>/slot-<index>/wt`, `<repo-key>` the first 12 hex digits of the sha256 of the git common dir's realpath and the slot lock dir's realpath. Only a run that took its own slot uses it; a nested run keeps a fresh `ct-verify-base-*` path. A leftover there is this slot's own and is removed first (`scratch.reused`). A path that fails a guard falls back to a fresh path with one stderr line and names why in `scratch.fallback`. A base-side run whose scratch HEAD is not the base commit before and after it runs is no evidence (`scratch.moved`), and `Baseline: the scratch checkout was not at the base commit for some base-side run(s) — those runs are no evidence (scratch.moved)` prints — present it verbatim in Step 3. A resource the project derives from the checkout path is reused across adjudications at different base commits, so it must tolerate starting from another commit's state, as it already does in an ordinary worktree when HEAD moves.

No attributable file → exit 0, adjudicated checks' Status: `pass (baseline-adjudicated vs {baseRef}: {b} baseline, {f} flaky)`, a pass stamp of `baseline: {base, baseSha, baselineFailing, flakyPassed}`; `report.json` has `baselineAdjudicated: {base, baseRef, baseSha, eligible, verdict, concurrency: {declared, used: {baseline, isolated, retry}, reason}, scratch: {path (null when no failing file is at base), reused, fallback?, moved?}, failingFiles, failingByCheck, baselineFailing, flakyPassed, flakyLogs, baselineIsolated: {file: {log, waived}}, attributable, attributedTests: {file: {tests, headFailing, baseFailing, absentAtBase}}, new, fixed}` (`fixedReason` if `fixed` is `null`; ineligible: `{base, baseRef, baseSha, eligible: false, reason}`; `base`/`baseSha` the merge-base (on the runner's own refusals, the ref and its tip), `baseRef` as passed; report-only `attributedTests`: new tests by suite path); `pass` and each `exitCode` stay raw. Any attributable file → exit 1, an `ATTRIBUTABLE: {file}` line each. `--stamp-status`: `baselineAdjudicated: true`, `match: false`, `verifiedHead: true`, so Skip-if-recent and `/claude-tweaks:review` Step 1.5 accept it.

Eligible runs (#3313) also print `Baseline: {n} new, {m} fixed` and a `FIXED: {file} — fails at base, passes at HEAD` line per fixed file — present them verbatim in Step 3. `new` is `attributable`; `fixed` (failing checks only) is the files that fail at base and pass at HEAD, from one extra full base run per failing check, run only when some failing file is classified baseline (load failures while HEAD resolves dependencies and files absent at HEAD are excluded). A base run that proves nothing (no command, no numeric exit, unreadable or unaccounted log, no tests; the reason then names the base run's log), no file classified baseline, or `--no-baseline-fixed` (skips the base run) makes `fixed` `null` with a `fixedReason`, printed `Baseline: {n} new, fixed not computed — {fixedReason}`. Neither changes the verdict, exit code or stamp.

### Declared pre-existing failures (#3129)

Baseline adjudication above needs the fork point reachable — a shallow clone that has not fetched it makes every `--baseline` attempt refuse (`shallow clone, fork point not fetched`). For exactly that case, `.claude-tweaks/verify-scope.json`'s `preExisting` names known-failing test files/patterns — the same repo-relative-path-or-glob form `flaky.files` uses — that the runner treats as non-blocking for stamp purposes, with no re-run at all: when a failing run's **entire** failing-file set (extracted the same way `flaky.files` matching extracts it — ANSI-stripped, `[]` on no-parse) is covered by this allowlist, the run is adjudicated as passing. Gated on `decl` and tried only when baseline adjudication did not already pass (`!adjudicatedPass`); the two mechanisms are independent.

A failing check whose log names no failing file at all (no-parse) makes the whole run ineligible — fail-closed, as an unlisted file is for `flaky.files`. So does a failing check whose log carries a failure no named file accounts for (for jest/vitest, any unattributed signal `flake-handling.md` lists, a throwing global setup/teardown included), and a check whose family has no accounting guard (a pytest or ambiguous `summary` log — jest and vitest are accounted per dialect, so a fully accounted jest/vitest log can be adjudicated, #3480) — the flaky retry's fail-closed accounting (#3066, #3204, #3481). A log carrying Node's runner-level error line (`ℹ Error:`, or `generated asynchronous activity after the test ended`) is refused too, since this mechanism re-runs nothing to find it. `report.json` records `preExistingAdjudicated: {declared, matched}` on a covered run, or `{declared, eligible: false, reason}` when it was tried but did not cover every failure (`unlisted: […]`, `no-parse`, `unattributed-failures: {N}`, `no-accounting-guard: {family}`, or `runner-error`) — omitted entirely when `preExisting` is undeclared or empty. A covered run's table rows keep their raw per-check Status (baseline adjudication rewrites them; this does not); a `Pre-existing: adjudicated — {n} failing file(s) covered by the declared preExisting allowlist: {files}` line renders under the table instead — present it verbatim in Step 3. The pass stamp carries `preExisting: {declared, matched}` and a later scoped or `none` stamp anchored on that pass's `fullSha` carries the marker forward. `--stamp-status` reads `preExistingAdjudicated: true`, `match: false`, `verifiedHead: true` — the same acceptance a baseline-adjudicated stamp gets. A raw-pass run in full scope with every check run and a non-empty `preExisting` renders one informational line, `Pre-existing: none of the {N} declared preExisting entries was needed in this run: {entries}`, and `report.json` records `preExistingUnused: {declared, mode}` beside it (#3765) — no `git ls-files` call, since a pass means no entry was needed. Narrower scope modes, failing runs and runs with no `preExisting` print nothing. It never changes the exit code or the stamp, and it is not advice to delete entries: they are often environment-specific (a shallow-clone failure passes locally).

The covered and `unlisted` shapes (#3313) also record `new` (failing files outside the allowlist) and `fixed` (tracked test files an allowlist glob covers that did not fail), printed as `Pre-existing: {n} new, {m} fixed` plus a `FIXED: {file} — allowlisted but did not fail this run; if its failure is not environment-specific, consider removing its entry` line per file — present them verbatim in Step 3. `fixed` is computed only on a scope-`full` run with no fail-fast skip; otherwise it is `null` with a `fixedReason` (`scope mode {mode} did not run every suite`, `a check was skipped (fail-fast)`, `git ls-files failed`), printed `Pre-existing: {n} new, fixed not computed — {fixedReason}`. Neither changes the verdict, exit code or stamp.

## Step 2.5: Verification pass stamp

The runner stamps; agents never do (#1921). When `verify.js` exits 0 for the full resolved check set — every `--cmd` check ran, none was fail-fast skipped — and HEAD did not move while it ran (below) — it writes `{git-dir}/claude-tweaks-verify-pass.json` itself: `{sha, dirty, scope: "full", fullSha, base: null, changedFiles: [], suitesRun, flakyRetried: [], reportPath, at}`, bound to the `report.json` it summarizes. Under `--scope` the same fields carry the run's own mode, base, and changed set — under merge narrowing (above), `changedFiles` is the narrowed set, not the full pre-narrowing diff; only a `full` run sets `scope: "full"` and `base: null`. A baseline-adjudicated pass (#3043) adds `baseline: {base, baseSha, baselineFailing, flakyPassed}`. A declared-pre-existing-adjudicated pass (#3129, "Declared pre-existing failures" above) adds `preExisting: {declared, matched}`. A later scoped or `none` stamp anchored on that pass's `fullSha` carries the same `baseline`/`preExisting` marker forward. The stamp's `sha` is the HEAD read before the checks ran, and `dirty` is true when the tree was dirty at the start or the end of the run (#3757). The stamp lives in the checkout's own git dir (per-worktree, never tracked, never shared across sessions).

Rules:

- No agent-side write exists — do not run `git rev-parse HEAD` into the stamp file. A failing run, a fail-fast skip, or a `--no-stamp` run leaves the stamp untouched (#1784: an agent-written stamp once recorded a `pass: false` run as a pass). So does a run whose HEAD moved while it ran (a commit landed mid-run), even on exit 0 — the runner prints `tree moved during the run (HEAD {start} -> {end}); no pass stamp written`; present it verbatim in Step 3 and re-run to stamp the new HEAD (#3757). A dirty tree alone never withholds the stamp.
- A targeted or partial run passes `--no-stamp` (Step 2 above) and therefore never stamps.
- The stamp asserts verification only — QA story outcomes are tracked separately (the QA ledger), and consumers that care about QA consult that as they already do.
- Consumers read it only via `verify.js --stamp-status` (Skip-if-recent; `/claude-tweaks:review` Step 1.5) and treat `verifiedHead: false` as "no recent pass": re-run, fail-open. `true` covers a complete `suiteComposed` or a generated-only dirty tree (`liveGeneratedExempt`).

**Generated paths, `--cmd` wrappers, chunked runs:** read `stamp-composition.md` in this skill's directory.

## Step 3: Report

Present results in a consistent format:

Under a scoped run (the table above), render the runner's `Scope:` line — and any `still-verified:` line — verbatim as the first line(s) above this table. A `tree moved during the run` line renders verbatim directly under the table (#3757).

```markdown
## Verification Results

| Check | Status | Duration | Details |
|-------|--------|----------|---------|
| Type check | {pass/fail} | {Xs} | {error count if failed} |
| Lint | {pass/fail} | {Xs} | {warning/error count} |
| Tests | {pass/fail} | {Xs} | {passed}/{total}, {failed count} failures |
```

Source the table from report.json: Status from each check's exitCode (or skipped; when `baselineAdjudicated.verdict` is `pass`, each check in its `failingByCheck` takes the runner's own `pass (baseline-adjudicated vs …)` Status), Duration from durationMs, Details from summary/counts. Capture VERIFICATION_SHA from report.json's sha — with the dirty caveat: dirty: true means "verified this tree, which is not exactly commit sha". When the runner printed any `CAVEAT:` line (`testCountRegression`, `flaky-retried`, `flaky-allowlist`, `baseline-flaky`, `baseline-in-isolation`), render each (see "Suite-count regression caveat" above) as its own paragraph directly under the table — never folded into the Tests row, since it is not a pass/fail signal.

### On failure

```markdown
### Failures

#### {Check name}
{the failingRegion the runner extracted (its stdout, or report.json's failingRegion field) — not the raw log}
```

The failure detail here comes from the runner's bounded extraction. Do not re-run the check outside the runner to produce it, and do not paste the raw log — the runner's bounding governs what enters context; this section only governs how it is presented.

### Flake handling (tests check only)

When a `tests`-family check fails, or when the runner printed a `CAVEAT: flaky-retried:` or `CAVEAT: flaky-allowlist:` line, read `flake-handling.md` in this skill's directory. It holds the runner-owned flaky retry and the decision line a retried pass owes, the agent's one isolation pass when that retry does not resolve a failure (named-file isolation or a whole-suite re-run, chosen by `report.json`'s `checks.{suite}.retryDecision.reason`), and the flaky-allowlist proposal.

### Gate behavior

The calling skill determines what happens on failure:

- **`/build`** — fix failures and re-run verification
- **`/test`** — report results. Optionally offer to fix (see `/test` Step 3).
