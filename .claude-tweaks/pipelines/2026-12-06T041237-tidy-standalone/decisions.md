# Tidy — Auto-Decision Log

Run: standalone (scheduled task, no parent pipeline run dir). Aggressiveness: conservative (default; no `tidy-aggressiveness` key in `.claude-tweaks/policy.yml`).

## Blocker encountered

BLOCKED — GitHub API access for this session is scoped to `thomasholknielsen/claude-tweaks`, but the repository has been transferred/renamed to `thn-inc/claude-tweaks` (confirmed via `list_repos`). `gh api repos/thomasholknielsen/claude-tweaks/...` fails ("Numeric-ID repository paths are not supported through this proxy" — the proxy following GitHub's rename redirect). `gh api repos/thn-inc/claude-tweaks/...` fails with 403 (not attached to this session). `add_repo(thn-inc, claude-tweaks)` refused: a same-named repo under the old owner is already checked out at this path; a new session must be started with `thn-inc/claude-tweaks` as the source to restore GitHub API access. Plain `git fetch`/`push` against the old URL still work (GitHub's git-protocol redirect covers those), so the checkout itself is current and usable — only `gh api` / GitHub REST-dependent checks are blocked this run.

Effect: Steps 2 (spec/issue state), 3-4 (design-doc/plan issue-linkage) and 5.5 (cross-spec pattern mining from review/wrap-up commits) could not verify any GitHub issue or PR state this run. No auto-deletes or auto-merges were applied to anything whose correctness depends on an issue/PR state read. This is a read-only diagnostic hold, not a judgment call — nothing was silently skipped without a record.

## Scans completed (local-only, no GitHub dependency)

- Step 1 / 1.5 / 2 (specs/INBOX.md, specs/DEFERRED.md, specs/INDEX.md): all three files are absent. Per CLAUDE.md, this project does not use the INBOX/DEFERRED/INDEX convention — `specs/` holds only live working files, closed-out specs get deleted. No action.
- `specs/` contains one file: `1-dispatch-mcp-transport-gh-present-but-blocked-and-git-push-b.md` — a `Defer-reason: tangential` record (per `deferral-digest-reasons` policy, tangential findings route to the digest rather than a backlog record, so this file's current form/location is itself slightly off-convention). Content: documents an MCP-transport fallback gap in dispatch for when `gh` is present-but-proxy-blocked and `git push` is also blocked. Notable: the file records a second independent corroborating incident (2026-09-18) of its Deliverable 3 finding (native `blockedBy` check has no MCP bridge, silently missed 3 real blockers), and explicitly flags itself as "worth prioritizing" given two live near-misses. STAGED — re-prioritization needs human judgment (this is a Re-evaluate-scope case, always staged even at aggressive).
- Step 4.5 (git worktrees / build branches): `git worktree list` shows only the main worktree; `git branch --list "build/*"` is empty. No cleanup needed.
- Step 4.6 (docs/REGISTRY.md): read in full. No entries pointing at non-existent files found by inspection; tier (3) looks consistent with project size. No action.
- Steps 3/4 (design docs / execution plans): 4 files under `docs/superpowers/specs/*-design.md`, 35 files under `docs/superpowers/plans/`. Classifying each against its related spec/issue requires GitHub issue-state reads (blocked this run — see above). Not auto-deleted or staged for deletion without that verification; left as-is pending a run with working GitHub access.

## Staged items

See `staged/reprioritize-mcp-transport-gap.md`.
