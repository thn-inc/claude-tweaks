# GitHub Write Transport — gh CLI locally, GitHub MCP tools in cloud Routines

Single source of truth for choosing between `gh` CLI and GitHub MCP tools for a plain
CRUD GitHub write (list-by-label, create, edit/label, comment, close). Flow's claim lock
(the one remaining hard compare-and-set case using this mapping) doesn't use it directly —
see `_shared/issue-claims.md`, built on the conditional-write pattern documented at the
bottom of this file. Health-state's cursor writes (`_shared/health-state.md`) no longer use
this file at all — they're plain Git Data API primitives (blob/tree/commit/ref) with no
GitHub-specific semantics, so they use `git` directly (fetch/hash-object/mktree/commit-tree/
push) rather than choosing between `gh` and MCP.

## Detection

`gh` present (`command -v gh` exits 0) → use it exactly as documented at each call site,
unchanged. `gh` absent → use the MCP tool from the mapping below. This is a capability
probe, not an environment classification — it holds regardless of *why* `gh` is missing.

## CRUD mapping

| Operation | gh CLI | GitHub MCP tool |
|---|---|---|
| List open issues by label | `gh issue list --label {label} --state open --json ...` | `list_issues` (filtered by label, state) — never `search_issues` for a find-by-marker/dedup lookup (see below) |
| Create an issue | `gh issue create --title ... --body ...` | `issue_write` (create mode) |
| Edit labels / body | `gh issue edit {n} --add-label/--remove-label/--body-file` | `issue_write` (update mode) |
| Comment | `gh issue comment {n} --body-file` | `add_issue_comment` — a body that starts with a `<!-- … -->` marker follows **Marker comments on the MCP path** below |
| Edit an existing comment | `gh api graphql` `updateIssueComment` by the comment's node ID (`specify/shaping-mode-stamping.md`'s live-comment mechanics) | `update_issue_comment` (github-mcp-server v1.12.2+, default `issues` toolset) — `comment_id` is the comment's numeric `id` from `issue_read` (get_comments mode), which carries no node ID; `body` is the whole new body, composed from that read (it strips only invisible characters, so the marker survives the prepend). A session whose tool list has no `update_issue_comment` treats the edit as unmapped (**A write sequence with an unmapped step** below). Source: github-mcp-server @9a72d8d, `pkg/github/issues.go:1593` (the tool) and `pkg/github/minimal_types.go:671` (the comment shape), probed for #6101 — re-probe there if the tool or its sanitizer changes |
| Close | `gh issue close {n} --reason ...` | `issue_write` (update mode, `state: closed` plus `state_reason` — `completed` for `--reason completed`, `not_planned` for `--reason "not planned"`; never pass `labels`, per **Full-replace hazard** below) |
| Get a single issue by number | `gh issue view {n} --json state,...` or `gh-read.js issue {n}` | `issue_read` (get mode); its `state_reason`, `labels`, `title`, `body` and `closed_by_pull_requests` (`references[].number`, up to 5) fields stand in for `gh`'s `stateReason`, `labels`, `title`, `body` and `closedByPullRequestsReferences`; MCP spells state values lowercase |
| List an issue's comments | `gh api repos/{owner}/{repo}/issues/{n}/comments?per_page=100` | `issue_read` (get_comments mode) — `perPage: 100`, then `page` 2, 3, … until a page returns fewer than 100 (the `gh` form is the single-page read the call sites run) |
| List an issue's native sub-issues | `gh api --paginate "repos/{owner}/{repo}/issues/{n}/sub_issues"` | `issue_read` (`get_sub_issues` mode) — `perPage: 100`, then `page` 2, 3, … until a page returns fewer than 100 |
| Get an issue's native parent | the sub-issue relationship read from the child's side | `issue_read` (`get_parent` mode) |
| Read the current identity's login | `gh api user --jq .login` | `get_me` (its `login` field) |
| Read the repo's default branch | `gh repo view --json defaultBranchRef -q .defaultBranchRef.name` | no MCP tool — read `git remote show origin`'s `HEAD branch:` line, `_shared/integration-branch.md` rank 5's own fallback, which needs neither transport; an empty or `(unknown)` branch counts as a failing read |

### Marker comments on the MCP path

**Compose a marker comment's body from the local source — the skill's literal template or a CLI's
stdout (`claims.js`'s `claimPayload`, a `bin/` composer) — never from text read back through an MCP tool.**
An escaped marker (`&lt;!-- … --&gt;`) renders as visible text and no find-by-marker lookup ever
matches it. Evidence (#3131): across the run-comment PRs since 2026-09-20 and #1350,
`performed_via_github_app` shows the `gh` CLI wrote 53 raw markers and 0 escaped ones, while the
`claude` app (this MCP path) wrote 9 raw and 5 escaped, interleaved in time. The escaped bodies
were not copied from a sanitized read: each holds exactly one `&lt;` and one `&gt;`, both in the
marker, with raw quotes everywhere else, and #1350's escaped claim mirror carries a fresh
`claimPayload` runId and timestamp no earlier read could have supplied. So the escaping happens on
the MCP write leg, intermittently, between local composition and storage — the cause (tool-call
serialization or the server) is not yet identified and needs a `gh`-absent reproduction. The "Edit an existing comment" row is the one exception: an edit must start from the comment's existing body, which exists only on the server. The write-leg escaping hazard still applies to it, so an edited marker may render as visible text; an escaped `needs-decision` marker on a just-resolved comment only drops it from find-by-marker lookups, which resolved comments already fall out of.

**Read back after posting, and repair once.** Read the new comment through `issue_read`
(`get_comments`). A body that comes back beginning `&lt;!--` was stored escaped (a raw marker never
reads back in that form). On that signature only, post the same locally composed body once more
and read back again; when the re-post is still escaped, trace it (`/{skill}` is the posting
skill's own section, e.g. `/review`):
`node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/{skill}" --status SKIP --step "Marker comment read-back (degraded)" --text "condition: comment {id} on #{n} stored with an escaped marker after one re-post → fallback: left as posted; invisible to find-by-marker" --reversibility n/a`.
When the re-post reads back clean, log `AUTO` naming the escaped original's comment id as an
orphan to delete by hand — MCP has no comment delete. A read-back call that fails outright counts
as not escaped: proceed without re-posting and log the failed read as a `SKIP` degrade line. A
standalone poster with no `$PIPELINE_RUN_DIR` uses `_shared/auto-decision-log.md`'s No-run-dir
carrier instead.

### Full-replace hazard

**`issue_write`'s labels field is a full replacement, never a merge — unlike `gh issue edit
--add-label`/`--remove-label`, which are inherently additive/subtractive.** A call passing
`labels: ["bot:in-progress"]` does not add that one label — it sets the issue's ENTIRE label
set to exactly that one-element array, silently deleting every other label the issue carried
(#2789: this wiped `risk:*`/`size:*`/`priority:*`/`ceremony:*`/`type:*`/`shaped:*` categorization
off two live issues in production). This applies to every `issue_write` call in `update` mode
that includes a `labels` parameter, regardless of how many labels are changing.

**The fix is always read-then-merge-then-write, never a bare single- or few-label array:**

1. Read the issue's current labels — `issue_read` (`get_labels` method), or the `labels` field
   already on a fresh `issue_read` (`get` method) response.
2. Compute the full desired array with `mergeLabelNames` (`bin/lib/issues/label-write.js`):
   ```bash
   node -e "const {mergeLabelNames}=require('\${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/label-write.js');
     console.log(JSON.stringify(mergeLabelNames(\$CURRENT_LABELS_JSON, {add: process.argv[1] ? [process.argv[1]] : [], remove: process.argv[2] ? [process.argv[2]] : []})))" "bot:in-progress" ""
   ```
3. Pass that COMPLETE array to `issue_write` — never a single-label or delta-only array.

Never assume a `labels` array read earlier in the same call chain is still fresh — a genuine
read-immediately-before-write is required, since a concurrent label change between the earlier
read and this write would otherwise be silently reverted by the stale array.

**A write sequence with an unmapped step refuses before its first write.** When an ordered sequence of writes (a plan, then a body, then a comment edit, then a label) includes any operation this file maps to no MCP call, or one whose mapped tool the session lacks, a `gh`-absent run checks before the sequence's first write and, when the step's tool is missing, refuses before writing anything, never part-way: a sequence that wrote its mapped steps and then stopped at the unmapped one leaves the record half-changed. `specify/planning-answer.md`'s Inputs check is the standing example: its Write step edits the hold comment, so a session with neither `gh` nor `update_issue_comment` refuses before storing the plan (#6059, #6101).

**Pull requests are not covered by this mapping.** Every row above is an issue operation — there
is no `list_pull_requests`/`pr_read`/`pr_write` row, and none is planned here: PR review-thread
reads (`gh api graphql`) and CI-check reads (`gh pr checks`) have no MCP equivalent today; PR
list/view reads (`gh pr list`/`gh pr view`) have one only through the two exceptions below. A
`gh`-absent consumer that needs a PR read degrades that read individually rather than treating
the missing mapping as a reason to skip everything it does — `_shared/github-pr-scan.md`'s
Transport section is the canonical example: issue-backed items in a scope route through this
file's `list_issues` row, PR-backed items in the same scope degrade per-item with a narrower
message instead. This resolves the gap deliberately (a documented per-item degrade) rather than
leaving it implicit. Two PR reads are documented exceptions, made directly rather than through
this table: `mcp__github__pull_request_read`
(`get`), used by `_shared/issue-claims.md`'s "The lock" step 4 tombstone check, by
`_shared/pr-checklist-refresh.md`, and by others; and `mcp__github__list_pull_requests`
(open PRs, #4423), used by that step 4's stale check and by `tidy/scan-procedures.md`'s Step 4.7
stale-claim audit.

**Exception: PR create/update (#929).** Create and update *are* covered, just not by a table
row — `gh pr create --body-file`/`gh pr edit --body-file` locally,
`mcp__github__create_pull_request`/`mcp__github__update_pull_request` when `gh` is absent.
Unlike every read-side gap named above, this is a write, and the MCP server's PR-body
sanitization (`_shared/pr-early-run-lifecycle.md`'s "Root cause" section) only ever touches
what a *read* returns to the LLM — `create_pull_request`/`update_pull_request` write the
`body` parameter straight through, unsanitized. A caller composing a PR body with
`_shared/pr-early-run-lifecycle.md`'s dual-marker scheme (HTML comment + plain-text
companion) can use either transport interchangeably for creation/update; only a *later read*
of that body needs to pick its marker form per-transport (`_shared/pr-checklist-refresh.md`'s
Phase-checklist update section).

**Never use `search_issues` (or `gh issue list --search`) for a find-by-marker/dedup lookup.**
Both ride an eventually-consistent search index — this caused three real duplicate-digest
production incidents when `tidy`'s Rolling digest briefly used `gh issue list --search`
(#1016, #1079, #1089). Always use the plain list-then-filter approach (`list_issues`/
`gh issue list`, no `--search`, then `findByMarker` in-process), on both transports.

**Sanctioned alternative for a marker *count* over a label-scoped set** (not a lookup by number —
a tally, like "how many issues carry today's marker in a comment"): list-then-read-comments,
never search. List the label-scoped issue set (the row above), then read each one's comments (the
"List an issue's comments" row below) and filter/count client-side. `/claude-tweaks:backlog
grant`'s Cap tracking section (`backlog/mcp-transport.md`) is the reference consumer — see that
file for the full bounded procedure and its accepted small undercount caveat.

**Sizing the list-then-filter window.** With `--search` gone, `--limit` (or `list_issues`' page
size) is the only thing narrowing the read — so an under-sized window silently reintroduces by
truncation the same dedup-miss the rule above prevents by dropping the index. Size it from the
scope of *this* list, never by copying another call site's number: a label-scoped lookup
(`_shared/headless-self-report.md`'s `--label by:{caller} --state open --limit 500`) is bounded by
that label's cardinality; an unscoped `--state all` lookup is bounded by the repo's whole issue
history. Measure before choosing —
`gh issue list --state all --limit 100000 --json number | jq length` — and read a result equal to
the cap as truncated, not complete. #1094 is the case: `findDuplicate`
(`bin/lib/feedback/file-feedback.js`) copied that 500 without the label, and truncated roughly
half of this repo's then-998 issues.

**Snapshot invalidation.** Every write in the Create / Edit labels / Close rows above changes
what a `gh issue list --state all` pull would return, so it stales the session-scoped record
snapshot (`_shared/record-queue-fetch.md`) if one exists for this session. Immediately after any
such write succeeds, on either transport, call
`require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/record-snapshot.js').invalidateSnapshot(process.env.CLAUDE_CODE_SESSION_ID)`
so the next consumer re-fetches instead of reading stale state. A no-op when no snapshot exists
for this session (nothing to invalidate) or when `$CLAUDE_CODE_SESSION_ID` is unset (a
snapshot-less caller was never caching in the first place).

## The conditional-write pattern (flow's claim lock)

Flow's claim lock (Step 2.8, `flow/claim-targets.md` — reached whether `/claude-tweaks:dispatch`
handed off the run or a human invoked `/flow` directly) needs "write this, but only if nothing
else wrote first." `gh`'s
ref-level compare-and-set (atomic create, fast-forward-only update) has no MCP equivalent —
but `create_or_update_file` carries the identical guarantee one level down, at the file-blob
level: omit its `sha` parameter and the write fails if the file already exists; supply a
stale `sha` and it fails on mismatch. The claim lock uses this primitive against a dedicated
branch, gated on the same detection check above — see `_shared/issue-claims.md` for the full
procedure. Health-state's cursor CAS is *not* this pattern (it is a plain non-force `git
push`) — see the note at the top of this file before adding it back here.

## Pacing scripted mutation sequences

Any scripted sequence of mutative calls through either transport follows
`_shared/github-rate-limit.md`'s burst-shape authoring rules. That file also owns recognizing
and classifying a rate-limit failure encountered on either transport — this file's CRUD
mapping and conditional-write pattern above are unaffected.
