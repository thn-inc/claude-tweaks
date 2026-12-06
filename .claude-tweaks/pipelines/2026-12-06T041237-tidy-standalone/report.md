# Tidy Report — 2026-12-06 (standalone, scheduled run)

## Blocker

This session's GitHub access is scoped to `thomasholknielsen/claude-tweaks`, but the repository has been transferred to `thn-inc/claude-tweaks` (confirmed via the repo-listing tool). `gh api` calls against the old name fail (the proxy rejects GitHub's rename redirect), calls against the new name fail with 403 (not attached to this session), and attaching the new name was refused because a same-named checkout from the old owner already occupies this session's working directory. Plain `git fetch`/`push` against the old remote URL still work.

**Fix:** start a new session (or point the scheduled task's environment) at `thn-inc/claude-tweaks` instead of `thomasholknielsen/claude-tweaks`. Until then, no session on the old scope can read issue/PR state for this repo via `gh api`.

**Impact on this run:** every tidy check that needs an issue or PR state read (spec/plan staleness against their GitHub issue, cross-spec pattern mining from review/wrap-up commits) was skipped rather than guessed. Checks that only need the local filesystem and git ran normally.

## Actions

| # | Type | Item | Recommendation |
|---|------|------|---------------|
| 1 | Spec | `specs/1-dispatch-mcp-transport-gh-present-but-blocked-and-git-push-b.md` — now cites two independent live near-misses | Re-evaluate scope/priority — staged, see `staged/reprioritize-mcp-transport-gap.md` |

No other actionable items were found. `specs/INBOX.md`, `specs/DEFERRED.md`, and `specs/INDEX.md` do not exist — this project doesn't use that convention (per CLAUDE.md, specs are deleted on close-out). Git worktrees and `build/*` branches are clean (nothing beyond the main worktree). `docs/REGISTRY.md` shows no broken entries on inspection.

## Not evaluated (GitHub access blocked)

- 4 design docs under `docs/superpowers/specs/*-design.md`
- 35 execution plans under `docs/superpowers/plans/`

Both would normally be checked against their related GitHub issue's state (closed/merged → candidate for deletion per `superpowers-plans-retention: prune-after-wrapup`). Left untouched this run rather than guessed.

## Summary

- INBOX/Deferred/Index: not used by this project (no files)
- Specs: 1 total, staged for re-prioritization
- Plans/design docs: 39 total, not evaluated (GitHub access blocked)
- Git cleanup: 0 worktrees, 0 build branches

## Pending Review

- `staged/reprioritize-mcp-transport-gap.md` — needs a human decision on whether to promote the MCP-transport dispatch gap record out of "tangential".
