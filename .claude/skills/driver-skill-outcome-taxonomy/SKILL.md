---
name: driver-skill-outcome-taxonomy
description: Use when writing or reviewing a skill that drives engines it does not implement — merging, tagging, pushing, closing records through release-please, `gh pr merge`, a bin/ CLI or a fact pack — and its steps must report an outcome. Covers the four outcome words keyed on what physically landed, the gating-vs-shipped split for any value the engine decides, and the per-step recovery each word owes. Keywords - driver skill, outcome word, failed, HELD, PARTIAL, released, gating version, shipped version, provenance, bookkeeping failure, recovery.
---

# Driver-skill outcome taxonomy

A **driver skill** orchestrates engines it does not implement: it fetches, gates, invokes
release-please or `bin/release-local.js`, merges through `gh pr merge`, tags, then books records.
`plugin/skills/release/SKILL.md` is the shipped instance. Every review finding on #2256 that
survived refutation was a taxonomy or a provenance confusion — not a logic bug — which is what this
skill exists to prevent.

## The four outcome words, keyed on what physically landed

Pick the word from the *world*, never from the last step that ran:

| Word | Means | Test |
|---|---|---|
| `HELD` | A gate fired **before** the first mutating step | Nothing outside the run dir changed |
| `failed` | The mutating step was attempted and **nothing landed** | The remote is byte-identical to the pre-step state |
| `PARTIAL` | Something **landed**, a later step missed | A tag/merge/commit exists that no successful run would leave alone |
| `released` | Every step, including bookkeeping, landed | Nothing is left to retry |

Three rules follow from the table, and each cost a fix round on #2256:

- **Every mutating step needs a `failed`-vs-`PARTIAL` split, and an engine exit code rarely
  supplies it.** `bin/release-local.js` uses exit `1` for both "nothing written" and a named
  partial state; mapping `1` → `PARTIAL` unconditionally reports a landed release that never
  happened (ledger row 95). Split on the engine's *stderr prefix* or on a re-probe of the world,
  and say in the step which one you used.
- **A `failed` write inside a late per-record loop must reach the summary.** Define `released` over
  *all* steps, give the summary template a slot for the bookkeeping failure (`bookkeeping: {k} of
  {n} failed — {list}`), and never let Next Actions assert "the shipped records are closed"
  unconditionally (row 106).
- **Each word names its own recovery, and a re-run is almost never one.** A driver's Step 1 usually
  re-reads state, so a second invocation of a `PARTIAL` run finds an empty set and stops at
  nothing-to-do. Name the idempotent per-item writes instead (`gh issue comment`/`close`, a
  `markShipped`, `git tag … && git push`), and for a `HELD` name the command that clears the gate
  (row 107: "tag the commit that last set the manifest to `{base}`" — never the tip). A recovery command names every target it acts on, the
  repository included (`--repo {owner}/{repo}`), since whoever pastes it may sit in a fork layout or
  another checkout;
  one that runs only inside a Claude session (a `${CLAUDE_PLUGIN_ROOT}` path, a CLI that needs a
  session id) gets a plain operator line beside it. `release/execute.md`'s still-running-hook
  recovery prints `wait-for.js ci --run {databaseId} --repo {owner}/{repo}` and
  `gh run view {databaseId} --repo {owner}/{repo}` (#6786).

## Gating value vs shipped value

**Any value the engine, not the skill, decides has two lives.** The number the skill gated on is
the *gating* value; the number the engine returned is the *shipped* value. They are allowed to
differ — the pack never fetches, the engine reads config the pack does not, and a sibling run can
land in between (ledger rows 93, 104-105).

- Gate on the gating value; **verify and book the shipped one**, re-read from the engine after it
  acts.
- Reconcile the two **once**, at one named step, never per use site.
- Say which is which at every render: a console row, a commit subject, a `Shipped in v{x}` comment.
- The producing artifact carries the same rule from its own side — see
  `.claude/skills/run-directory-fact-packs/SKILL.md`'s "A pack proposes; it never decides".
- **An operator override splits the *validation*, not the two values.** A `--as`-style flag lets the
  skill pick the number, so the two are merely expected to agree — a disagreement is still `PARTIAL`.
  Split the checking by who can perform it: the skill validates the flag's shape before the run
  (`^\d+\.\d+\.\d+$`), the engine validates its semantics against state only the engine resolves
  (ahead of the derived base) and reports that on its existing *usage* exit code, so the driver's
  exit table absorbs it with no new outcome word (#2326, `plugin/skills/release/execute.md`'s `--as`
  passthrough). A skill that pre-checks the semantic half re-derives engine state it was told not to.

## Provenance of every rendered premise

A driver renders recommendations from data three layers away (a fact pack, a forge API, an engine's
stdout). Before a step renders a claim, name where the value came from and what a degraded field
means there:

- **Never re-derive a value the pack already resolved.** Reading `integration-model` afresh when the
  pack carries an `engine` field is how two steps disagree about which engine ran.
- **A degraded field stops the step; it is not a falsy default.** `engine`, `unreleased` and
  `proposedVersion` each have an absent-file and an `{ok: false}` branch.
- **Check the identity of a number before trusting its type.** `gh issue view N` succeeds on a
  *pull-request* number and returns the PR's title, so a `(#N)` commit-subject suffix from a default
  squash names the PR, not a record — only an `/issues/N` payload carrying `pull_request`
  distinguishes them (row 108).
- **Bind an adopted target to the identity the caller named before anything irreversible acts on
  it.** A lookup that adopts a run dir or record can return a neighbour. An inherited
  `PIPELINE_RUN_DIR` can name another run, and `resolve-run-dir --spec-slug` matches a whole
  `-`-delimited name segment: `spec-378` never reaches a `spec-3784` dir (#3865), but does reach
  `…-spec-378-379`. Re-read the target's own identity field and stop on a
  mismatch, naming both (`plugin/skills/wrap-up/merge-mode.md`'s `config.yml` `spec:` check, #3784).
- **A gate's own evidence is weaker than a direct read.** Screen with the bulk/cached value, then
  re-confirm per item before anything destructive.

## Anti-patterns

| Anti-pattern | Instead |
|---|---|
| Reporting a landed-but-unverified mutation as `HELD` | `HELD` means nothing landed; this is `PARTIAL` |
| Mapping one engine exit code to one outcome word | Split the ambiguous code on stderr or a re-probe |
| A snippet that rewrites the engine's exit (`cmd \|\| exit 4`) ahead of prose that branches on its codes | End it with a bare `\|\| exit`, which re-raises the engine's own code — `\|\| exit 4` turned `compose-record.js --check`'s exit 2 into 4 and made the non-gap branch unreachable (`plugin/skills/specify/shaping-mode-stamping.md`, `2042a3948`). Pin it by running the snippet against a fake CLI that exits 2; a `\|\| exit\b` regex also matches `\|\| exit 4` |
| "Re-run the skill" as the recovery for `PARTIAL` | Name the idempotent per-item writes |
| Booking the value the skill gated on | Book the value the engine returned |
| A per-record failure in the last loop with no summary slot | A `bookkeeping: {k} of {n} failed` line whenever k > 0 |
| A gate/precondition failure that exits before any mutating step, with no `decisions.md` entry | `HELD` is a real outcome too — log it with the gate's stated reason, the same as `failed`/`PARTIAL`/`released` (`plugin/skills/_shared/local-merge-auto-finish.md`'s composer-failure fix: a `compose-subject.js` shaping-defect exit used to leave the run silent — a bare, unlogged process exit — not a logged `HELD`) |
| Relaxing a run's own protection — `hooks.js close-run` clears its worktree assignment and E1 protection — while a step that can still abort lies ahead | Run every check that can fail without touching the tree first (branch guard, `compose-subject.js`, a `git merge-tree --write-tree` conflict pre-check), then close; any failure after `close-run` (guard race, merge, push) re-stamps the run with `hooks.js record-worktree --run` before the fallback renders. Otherwise the parked run reads as finished to the reconciler. The local-merge callers do this by running `plugin/skills/_shared/local-merge-sequence.md`, whose ordering `tests/local-merge-close-run-ordering.test.js` pins (#3762, #4073) |
| Treating a write call's success return as proof the change landed, when the transport reports no per-item failure (MCP `issue_write` has no `labelFailures`, so a silent no-op label add looks like success) | Read the world back after the write, retry once through the same write, then trace a still-missing result as `SKIP (degraded)` — never `STAGED`, which needs a `staged/` artifact (`_shared/auto-decision-log.md`'s Degrade-trace rule). `plugin/skills/flow/claim-targets.md`'s "Read back the `bot:in-progress` add" is the instance (#3131: #1350 was re-selected because its label never landed) |
| Repairing a defective landed mutation by rewriting what landed — force-push, `git reset` or `commit-tree`-and-push on the published integration branch to fix a garbled `gh pr merge` squash message | Leave it as landed, log it, and report `DONE_WITH_CONCERNS` naming the sha and the defect for a human: the PR's `mergeCommit`, landed-proofs and release tooling key on the commit the engine created, so a rewrite orphans them (`plugin/skills/_shared/pr-first-merge.md`'s "Never rewrite the integration branch", #3347) |
| Attributing a sweep engine's summary to this run — reconcile sweeps every run dir in the main checkout and returns reason counts with no paths, so a stuck reason in its summary can belong to an older run | Decide this run's state by reading its own artifacts directly; report a summary-only hit as "{N} other run dir(s)" without attributing it to this run (`plugin/skills/_shared/pr-first-merge-post-merge.md` Step 4.2's own-run `console.json` + `staged/` check, #3297) |
| Logging to the run dir after a step in the same procedure archived it — reconcile's `archive` check moves the run dir, so `log-decision.js --run "$PIPELINE_RUN_DIR"` exits 3 on the moved path, and a hand append recreates an un-archived dir holding one `decisions.md` | Finish every `decisions.md` write before the archiving call (`plugin/skills/wrap-up/merge-mode.md` branch 3), or, when a line must follow it, resolve where the run lives now and pass `$RUN_ROOT/.claude-tweaks/pipelines/archive/{run-id}/` as `--run` (`plugin/skills/_shared/pr-first-merge-post-merge.md` Step 4.2, #3866) |
| Re-entering an earlier gate with no stated bound — after an engine error the driver does not recognize, or after it resolves and pushes something itself | Allow one re-entry per invocation and name the outcome the second hit reports. An unbounded re-entry loops on a deterministic engine error, and on a base that keeps moving. #3784 shipped both re-entries unbounded, and SDD and its final review each caught one: `plugin/skills/wrap-up/merge-mode.md`'s branch-5 `CLEAN`-green re-entry now runs once, then reports `pending-review`; its Conflict path's attended push gets one attempt, then reports `pending-review`, reason `moving-target` |
| Writing a multi-clause gate's recovery one clause at a time, and adding a state only when review finds it | Before writing the prose, tabulate the gate's state space with one recovery per cell. For a checkout gate that is branch × behind × what is ahead (run-dir commits only, or shipped files) × fetch outcome. Give each cell its own fixture in the conformance suite. `plugin/skills/release/SKILL.md` Step 3 (#4012) settled its recovery three times: first one pull-and-push for every stop, then a split by failing clause (`92f5ac8ef`), then the cell that is behind and also ahead with shipped changes, which still printed a push (`828aca5ab`) |
| Extracting a prose gate into a CLI that returns the verdict for a branch the prose answers with an operator question (an interactive `Proceed`) | Report that branch's fact beside the verdict (`arrived` next to `merge`/`delta`/`held`) and let the prose gate it before routing, so a `Proceed` still has a verdict to continue with. #4152's first design returned `held` on an arrived major before any comparison, so an interactive `Proceed` had nothing to route on and every re-run held again; the final review caught it (`plugin/bin/lib/release-tip/check.js`, `e836498f8`) |
| Driver prose that routes an engine's outcome by hand-listing its raw action or reason words: which mean clean, which mean failed, which earn a re-run | Have the engine classify its own outcome, route the prose only on that field, and quote the raw word in the report. `plugin/bin/lib/reconcile/post-merge.js`'s `classifyEntry` gives every single-run entry a `verdict` and a `next`, plus `failedSteps` on a failed `ran` entry so a clean Step 4.0 is never reported failed, and `plugin/skills/wrap-up/merge-mode.md`'s Already merged section reads only those. Its clean set is an allowlist, so an unknown word classifies `failed` with `next` `none`, and `tests/bin-lib/reconcile/post-merge.test.js` collects the words `closing-links.js` emits from its source, so a new word fails until it is classified. #4692's first draft hand-listed the words and review moved the verdict into code (`d8762b5bb`, `af779917d`, `docs/donts.md` `[IL-168]`) |
| Giving one path an outcome classifier while a sibling path over the same entries keeps its own narrower test | Grep every reader of those entries and route them through the classifier in the same change, checking what it says of entries only the new reader sees. #4692 gave the single-run path `classifyEntry`, while `plugin/bin/hooks.js`'s background summary and `plugin/bin/lib/reconcile/format-summary.js` still tested `step40Failed`, so a `close-failed` run read as ran until #4897. Its `isFailedRun` keeps to `ran` entries, since `classifyEntry` reads a retrying `transient-failure` skip as failed |
| Reporting an engine's refusal by its exit code or reason word alone, when only its message names the remedy the user must act on | Relay the engine's own text beside the code. `stuck-open-prs.js`'s exit 2 covers a missing `gh`, an unreadable snapshot and an unknown origin host, and only `failed.message` names the `GH_HOST` opt-in, so `plugin/skills/backlog/attention-mode.md`'s note reads `(exit 2: {failed.message})` (#4951). `plugin/skills/wrap-up/merge-mode.md`'s `unknown-host` skip line carries the entry's `{detail}` (#4933) |
| Writing the report rule for a field the engine attaches to several entry kinds by listing those kinds, or by example reason words | Key the rule on the entry carrying the field, whatever its action, and render each element by its shape (a step-wide skip names no target). `plugin/bin/lib/reconcile/post-merge.js`'s `flattenStepFields` reads `parentFailures`/`stepSkips` off any entry; `plugin/skills/wrap-up/merge-mode.md`'s draft named `unreadable-policy`/`invalid-risk-floor` as the target-less skip, so a target-less `internal-error` had no rendering rule (#4798, `d6a45d6b4`) |
| Adding a best-effort step to an engine (a CHANGELOG trim beside a release) that can fail after, or between, the steps that decide the outcome word | Run it only once every outcome-deciding step has landed (commit, tag, push, hook), push its own commit through the same ancestry-checked path, and on any failure drop only its own commit (`reset --soft HEAD~1`), put back the file and the index, print one `{step}: failed ({reason})` line, and still report the outcome the earlier steps earned, so the driver's recovery text never meets the extra commit. Track how far it got (`written`, `committed`) so the undo touches only what it did, and say in the line when the undo failed too. `plugin/bin/release-local.js`'s `trimAfterRelease` (#5563): SDD moved the trim after the release push so the tag keeps the full file and a failed hook means no trim (ruling 5), and review found the pr-first twin, `commitTrimOnly` in `plugin/bin/lib/release-notes-publish.js`, swallowing a failed restore while still printing "file left untrimmed" (row 13, `6b69def51`) |

## When not to use

A skill that *implements* what it reports (a linter, a generator writing only into the run dir) has
one outcome — it worked or it threw. This taxonomy is for skills whose mutations are executed by
something else and must be described after the fact.

## Origin

Derived at wrap-up from the seven-spec run that shipped `/claude-tweaks:release` (#2251-#2258) —
ledger row 115 of `docs/plans/2026-09-11-release-skill-ledger.md` (resolved and removed), rulings 13, 14, 19, 20 and
review rows 104-108.
