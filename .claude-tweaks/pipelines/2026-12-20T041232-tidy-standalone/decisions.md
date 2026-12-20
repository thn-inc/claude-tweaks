# Auto-Decision Log — pipeline 2026-12-20T041232-tidy-standalone

Pipeline config snapshot:
- mode: auto (standalone /tidy, no parent pipeline run dir)
- tidy-aggressiveness: conservative (default — no `.claude-tweaks/policy.yml` override found)

## /tidy

- AUTO 04:12:40 — Step 7: deleted 24 orphaned plan files under `docs/superpowers/plans/` — each confirmed via (a) a merged `feat:`/`fix:`/`chore:` commit for the plan's referenced record #, and (b) an archived pipeline run dir at `.claude-tweaks/pipelines/archive/{run}-spec-{N}`. Matches Step 6's unconditional auto-apply bucket ("orphaned plans whose related spec is complete"). Spot-checked 3/24 (#2767, #6386, #7203) directly against `git show`/`git log` before trusting the scan agent's table. Reversibility: high (commit, this run).
- STAGED 04:12:41 — Step 3: 8 `docs/superpowers/specs/*` design-doc directories all read "Status: done" with their cited pipeline-run dirs already archived/absent (same shipped-and-cleaned-up signature as the auto-deleted plans). Not auto-applied: unlike plans, a design doc's close-out rule (CLAUDE.md) requires promoting durable reference content to `docs/reference/*.md` *before* deletion, and this read-only pass could not confirm that promotion happened for each one — getting that wrong destroys real work-product. Stage path: `staged/tidy-design-docs-review.md`. Reversibility: low until promotion is confirmed.
- STAGED 04:12:42 — Step 4.6: `docs/reference/skill-description-audit.md` exists and is actively cited (`docs/skill-authoring.md:282`) but has no entry in `docs/REGISTRY.md`'s table — a registry gap. Not auto-applied: choosing the right `Covers`/`Auto-detect` wording is a judgment call. Stage path: `staged/tidy-registry-gap.md`. Reversibility: high (one-line registry addition) but deferred to keep this run's own edits mechanical.
- STAGED 04:12:43 — Step 2/5: `specs/1-dispatch-mcp-transport-gh-present-but-blocked-and-git-push-b.md` carries `Defer-reason: tangential` but has now absorbed a second, independent corroborating incident (2026-09-18) whose own text says this should be "raised... toward worth prioritizing." Re-evaluating defer status requires human judgment (never auto-edit specs per the Action Vocabulary). Stage path: `staged/tidy-spec-1-reprioritize.md`. Reversibility: n/a (no edit proposed, just a flag).
- Scan coverage: INBOX, DEFERRED, specs/INDEX.md, git worktrees and `build/*` branches were all absent/empty this run — nothing to act on there.
