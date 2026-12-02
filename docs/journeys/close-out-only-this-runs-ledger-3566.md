---
files:
  - plugin/bin/lib/wrap-up/ledger-ownership.js
  - plugin/bin/lib/wrap-up/ledger-write.js
  - plugin/bin/lib/wrap-up/pack.js
  - plugin/bin/hooks.js
  - plugin/bin/wrap-up-engine.js
  - plugin/skills/wrap-up/SKILL.md
  - plugin/skills/wrap-up/residue-sweep.md
  - plugin/skills/wrap-up/cleanup-procedures.md
  - plugin/skills/wrap-up/review-console.md
---

# Close Out Only This Run's Ledger

**Persona:** a maintainer closing a `/claude-tweaks:flow` run with `/claude-tweaks:wrap-up` in a worktree branched from a `main` whose `docs/plans/` still holds finished runs' committed `*-ledger.md` files, expecting the Review Console's ledger flips and cleanup's ledger deletion to touch this run's ledger and nothing else.
**Goal:** every ledger read, flip, and delete at close-out resolves to the one `docs/plans` ledger this branch owns (added or changed against the merge base, or untracked), never one inherited from `main`, and is refused rather than guessed when ownership can't be computed.
**Entry point:** `/claude-tweaks:wrap-up` Phase 3's nothing-left-behind gate, then the Review Console's `wrap-up-engine.js finish-console --approve-all` and cleanup item 2's `hooks.js delete-ledger --run "$PIPELINE_RUN_DIR"`.
**Success state:** this run's ledger rows are flipped and the file leaves the branch (deleted, or moved to `{run-dir}/ledger.md` when rows stay open). Every inherited ledger under `docs/plans/` is byte-identical to `main`. `decisions.md` names this run's ledger path only.

## Steps

### 1. The gate re-counts this run's ledger after the residue sweep
- **URL:** `plugin/skills/wrap-up/SKILL.md` Phase 3 "Gate the read"; `node "${CLAUDE_PLUGIN_ROOT}/bin/wrap-up-pack.js" --run "$PIPELINE_RUN_DIR" --print ledger --json "$PIPELINE_RUN_DIR/wrap-up-pack-ledger.json"`
- **Action:** When the pre-sweep `pack.ledger` read 0 or `ok: false`, re-run the ledger probe into its own file and read `value.files` and `value.total`. A `docs/plans/*-ledger.md` glob is not a substitute.
- **Should feel:** Like asking "what does this branch owe?" rather than "what is in the folder?". Inherited ledgers show up by name under `unattributedFiles` and are never summed.
- **Should understand:** The `--json` path keeps `wrap-up-pack.json`'s other seven probes intact for the sub-steps that still read them. An `ok: false` re-run never counts as zero items: it falls back to `_shared/ledger-format.md`'s resolution rule, so a probe failure cannot silently skip the Resolve Gate.
- **Red flags:** `wrap-up-pack.json` reduced to a ledger-only pack after the re-count. A gate skipped with "No ledger items to resolve" while this run's ledger holds rows. Another run's open items being drilled at this run's gate.

### 2. The residue sweep writes into this run's ledger, or creates one
- **URL:** `plugin/skills/wrap-up/residue-sweep.md` "Writing findings to the ledger"
- **Action:** Decide whether a ledger exists for this run from `pack.ledger`'s `value.files`. If it is empty, create this run's ledger before adding the first finding.
- **Should feel:** Routine. Findings land in a file the branch already owns.
- **Should understand:** A non-empty `unattributedFiles` alongside an empty `files` means "no ledger yet", not "a ledger exists".
- **Red flags:** Residue findings appended to a ledger committed on `main` by an earlier run.

### 3. The Review Console flips rows in this run's ledger
- **URL:** `node "${CLAUDE_PLUGIN_ROOT}/bin/wrap-up-engine.js" finish-console --run-dir "$PIPELINE_RUN_DIR" --approve-all`
- **Action:** Approve the console. Before its first write, the verb's ledger pre-flight resolves the ledger via `resolveLedgerPath`: `{run-dir}/ledger.md` first, otherwise the single owned `docs/plans` ledger. It flips the named rows' Status and Resolution cells in memory, and step 3 writes them.
- **Should feel:** Like a single write to a known file. No `--ledger` flag is needed in the common case, even when `docs/plans/` holds a dozen older ledgers.
- **Should understand:** `ambiguous` now means the branch itself owns two or more ledgers. `unattributable` means no merge base resolved or git failed. In both cases the verb exits 1 naming the reason (`ledger pre-flight failed: … — nothing written`). It writes nothing: not `verify-expectations.json`, not the `decisions.md` lines, not the ledger. Pass `--ledger <path>` and re-run.
- **Red flags:** "candidate ledgers found" listing ledgers this branch never touched. A row flipped in a ledger whose `git log` shows only another run's commits.

### 4. Cleanup deletes this run's ledger and nothing else
- **URL:** `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" delete-ledger --run "$PIPELINE_RUN_DIR"` (`plugin/skills/wrap-up/cleanup-procedures.md` item 2)
- **Action:** Run the verb whatever the ledger holds. It reports `deleted ledger {path}` for a resolved owned ledger, and `relocated` after moving one with open rows to `{run-dir}/ledger.md`. If the branch owns none and `docs/plans/` holds no ledger at all, it reports `no ledger found for {run} — not found`. If the only ledgers there are inherited, the same line names them: `no ledger found for {run} — only inherited ledgers found: {paths} — not found`.
- **Should feel:** Safe to run unattended. In a worktree whose only ledger is inherited, it deletes nothing and says which inherited ledgers it left alone.
- **Should understand:** It prints `cannot attribute docs/plans ledgers to {run} (…) — pass --ledger <path> explicitly; ledger not deleted` when ownership can't be computed (for example, the run-state worktree is not a git checkout). An explicit `--ledger` is never ownership-filtered, only confined to the run dir or worktree, and a missing explicit path keeps the plain not-found line with no inherited list. A closed run has no `worktree`, so the verb reads the one kept as `worktreeAtClose`, never the caller's checkout: it prints `ledger kept` when another unfinished run records that checkout, or when the ledger there does not name this run.
- **Red flags:** `git status` after cleanup showing a deleted `docs/plans/*-ledger.md` that this branch never added. "not found" on a run whose own ledger is still on disk and was added on this branch. An `only inherited ledgers found` list naming a ledger this branch added — that ledger is this run's and should have been deleted. A close-out from the main checkout or a sibling worktree that moves or deletes a ledger belonging to another run.

### 5. The deletion reaches the PR head before the merge
- **URL:** `plugin/skills/wrap-up/review-console.md` "On approval" step 13 (`pr-first`); `plugin/skills/wrap-up/execution-and-verification.md`'s Branch finish; `plugin/skills/wrap-up/cleanup-procedures.md`'s "Item 2 lands before item 4's merge" paragraph
- **Action:** Under `pr-first`, step 13 runs after the console's last ledger writers (steps 7 and 11) and after step 12's wrap-up commit. It runs the delete and commits only the tracked `docs/plans/*-ledger.md` path. Phase 4's execution step then makes its own tree changes and commit, and its phase-exit push carries all of them to the PR head. Only then does its Branch finish run `_shared/pr-first-merge.md`.
- **Should feel:** After the PR merges, `git ls-tree --name-only origin/main docs/plans/` lists no ledger from this run. Nobody has to clean up residue by hand.
- **Should understand:** Any delete report other than `deleted` or `relocated` commits nothing for item 2, and the phase-exit push still carries step 12's commit. A run-dir ledger is gitignored, so there is nothing to commit. An Override console never reaches step 13, so the execution step runs item 2 itself, before its commit and push. The Branch finish merges only when phase-exit printed `push.state` `pushed` and `commit.clean` `true`; any other state lands on `pending-review` with one `SKIP` line. Under `local-merge`, item 2 commits in the execution step before item 4 and does not push.
- **Red flags:** The squash commit for a merged run still adds its own `*-ledger.md`. `finish-console` exits 1 with `no ledger found`, which means the delete ran before step 11. An Override run whose PR still carries its ledger. A merge logged while phase-exit reported `commit.dirty` paths.

## Origin
- Created during the build of #3566 (`resolveLedgerPath` scoped to branch-owned `docs/plans` ledgers through the ownership helper shared with the wrap-up ledger probe; wrap-up's post-sweep re-count re-runs the probe instead of globbing), run `2026-10-20T001914-record-3566`.
- Step 5 added by #3595: the `pr-first` merge moved to the Review Console's "On approval" step 13, so the ledger delete is committed and pushed after the console's last ledger writers and before the merge. Run `2026-10-20T124821-spec-3599-3602-3695-3696-3698-3699-3595`.
- Step 5 updated by #3813: the push and the `pr-first` merge moved out of step 13 into the execution step's Branch finish, after its own commit and phase-exit push, so no wrap-up change lands after the merge. Run `2026-10-30T152231-record-3813`; Override-console item 2 and the dirty-tree merge skip added in run `2026-11-16T000501-record-3813`.
- Updated during the build of #3684 (`finish-console` resolves the ledger and flips its rows in a pre-flight before any write, so an `ambiguous` or `unattributable` ledger refuses with nothing written), run `2026-10-20T185239-record-3684`.
- Step 4 updated during the build of #3686 (`delete-ledger`'s not-found report names inherited-only `docs/plans` ledgers via `describeRunLedgers`; both CLI `unattributable` arms now have direct tests), run `2026-10-24T082713-record-3686`.
- Steps 4 and 5 updated during the build of #5637 (the verb relocates a ledger with open rows and logs the one item-2 line; a closed run reads the worktree it recorded and refuses a checkout another unfinished run records), run `2026-12-02T180940-spec-5637`.
