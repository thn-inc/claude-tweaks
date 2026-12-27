# Auto-Decision Log — pipeline 2026-12-27T041225-tidy-standalone

Pipeline config snapshot:
- mode: auto (standalone-auto fallback — no parent pipeline run dir)
- tidy-aggressiveness: conservative (default; no override in `.claude-tweaks/policy.yml`)

Prior run: `.claude-tweaks/pipelines/2026-12-20T041232-tidy-standalone/` (one week ago). Its one auto-applied action (deleting 24 orphaned plan files) landed on `main` (`dc0ebc32d`). Its three staged items were re-checked this run — all three are **still unresolved, now entering their 2nd week staged with no action taken**.

## /tidy

- INFO 04:12 — Step 1/1.5: `specs/INBOX.md` and `specs/DEFERRED.md` do not exist. This project's `work-backend` is `github-issues` (CLAUDE.md), so the INBOX/DEFERRED file-based backlog is not in use here. No findings.
- CARRIED 04:12 — Step 2: `specs/1-dispatch-mcp-transport-gh-present-but-blocked-and-git-push-b.md` still carries `Defer-reason: tangential` despite two corroborating near-misses (last staged 2026-12-20, unchanged since). Still not started, last touched 2026-12-13. Re-staged: `staged/tidy-spec-1-reprioritize.md`.
- AUTO 04:12 — Step 3 (top-level `*-design.md`/trial doc): 5 design docs + 1 trial doc under `docs/superpowers/specs/*.md`, all "draft for approval" or "driving complete", last touched 2026-12-13 (2 weeks old, under the 4-week threshold). None meet a Delete criterion. Applied: Keep (no-op).
- CARRIED 04:12 — Step 3 (design-doc directories): all 8 directories flagged done-and-archived last run (`docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/` through `.../2026-12-10-one-click-answering-from-the-hub/`) are still present and still unpromoted/unverified — re-checked by directory existence this run, unchanged. Re-staged: `staged/tidy-design-docs-review.md`.
- INFO 04:12 — Step 3 (briefs): `docs/plans/*-brief.md` glob matched 0 files — this project's `docs/plans/` holds `*-ledger.md` files (a different artifact, owned by `/claude-tweaks:ledger`) instead of briefs. No findings.
- INFO 04:12 — Step 4: `docs/superpowers/plans/` and `~/.claude/plans/` do not exist. No findings.
- AUTO 04:12 — Step 4.5: `git worktree list` shows only the main working tree; `git branch --list "build/*"` is empty. No cleanup needed.
- CARRIED 04:12 — Step 4.6: `docs/reference/skill-description-audit.md` still has no explicit row/mention in `docs/REGISTRY.md` (confirmed absent by grep this run). Re-staged: `staged/tidy-registry-gap.md`. Rest of registry re-checked, no new breaks found.
- STAGED 04:12 — Step 2/ledger cross-check (new this run): 5 of 8 `docs/plans/*-ledger.md` files carry rows with `Status: open` (SDD-ruling and review-unconfirmed items staged for a Review Console, apparently never ratified/closed). Stage path: `staged/ledger-open-items.md`.
- INFO 04:12 — Step 5.5: cross-spec pattern detection needs `specs/INDEX.md` correlation, which doesn't exist (backlog is GitHub-issue-tracked here, not spec-file-tracked). Skipped as not applicable to this project's actual workflow.

No Delete, Merge, Defer or Promote actions were available to auto-apply this run — everything found was either already healthy (Keep) or required human judgment (staged below, three of four items now carried over unresolved from last week).
