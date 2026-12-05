# GitHub PR Scan — Shared Procedure

Single source of truth for scanning GitHub pull-request and issue state. Consumed by `/claude-tweaks:help` (Stage 4.5, **`current-pr`** scope; Stage 4.6, **`triage-queue`** scope, held in `_shared/github-pr-scan-triage.md`; Stage 4.7, **`acceptance-queue`** scope; Stage 4.8, which inlines `_shared/forge-detection.md`'s Detection Ladder alone — its fetch and render come from `_shared/trust-table.md`, so it consumes no scope section below) and `/claude-tweaks:tidy` (Step 4.8, **`repo-wide`** scope; Step 4.8, **`acceptance-gap`** scope; Step 4.8, **`parent-gate`** scope). Subagents cannot read this file — the dispatcher inlines the relevant scope section and this file's Output Contract, plus `_shared/forge-detection.md`'s Detection Ladder, into the scan agent's prompt (the same pattern as `tidy/scan-procedures.md`). A scope section is inlined **whole**, its `work-links` resolution and fetch-limit sub-sections included: the `acceptance-gap` and `parent-gate` scopes each carry a `work-links: body-text` / `work-links: native` branch pair, and an agent that cannot resolve `work-links` cannot choose between them — taking the first-listed `body-text` branch on a `native` repo returns zero sub-issues from every parent and makes both scopes silently wrong (see each scope's own resolution sub-section for the failure it produces).

Every `gh issue list`/`gh pr list` call below takes `--limit {resolved-limit}` (`backlog-fetch-limit`), never a fixed number: `gh`'s implicit 30, or any fixed cap, truncates silently once the repo outgrows it (#4820). Each scope states its own Fetch limit rule, since a scope is inlined without this preamble.

## Detection Ladder (fail-open)

Extracted to `_shared/forge-detection.md` (the re-read cut: a consumer needing only the three-check gate no longer has to load this file's full 39 KB to get it). This heading stays as a stub so existing section references still resolve in one hop. Every scope section below still runs behind this ladder exactly as before — read `forge-detection.md` for the checks, the skip-row format, the fail-open posture, and the transport-aware check-2 note.

## Transport (gh-absent fallback)

`forge-detection.md`'s check 2 ("`gh` present → proceed via the `gh` CLI. `gh` absent → a consumer with a documented MCP fallback proceeds via that path instead of stopping") applies to every scope section below, at **item granularity**, not scope granularity — every scope here mixes issue-backed and PR-backed calls, so a scope-wide skip would still throw away the half that has a real fallback:

- **Issue-backed items** (`gh issue list`, `gh issue view`, `gh api .../contents/...` reads of committed blobs) — route through `_shared/github-write-transport.md`'s CRUD mapping (`list_issues` / `issue_read`) when `gh` is absent. These items run exactly as documented, on either transport.
- **PR-backed items** (`gh pr list`, `gh pr view`, `pr-checks.js --pr`, the review-thread `gh api graphql` query, `gh api repos/.../commits`) — `_shared/github-write-transport.md`'s CRUD mapping covers issues, not pull requests, so there is no MCP fallback for these. When `gh` is absent, that item degrades **individually**: emit its own finding row noting the skip (`{prefix} PR scan skipped (item) / no MCP fallback for PR reads`, using the scope's own Output Contract prefix) and continue with the rest of the scope's items rather than skipping the whole scope. A scope whose items are entirely PR-backed (`current-pr`) therefore still degrades per-item with an explicit, documented message instead of a blanket skip at check 2 — the outcome for that scope's data is the same, but the routing decision is explicit and item-scoped rather than an implicit whole-scope short-circuit.

This is the same posture `/tidy` Step 4.7 already applies to its own `gh`-absent case (`tidy/scan-procedures.md`) — one shared rule stated once here, not restated per scope below.

## Staleness Thresholds

Keyed on `updatedAt`. Same scale as /tidy's backlog-record audit:

| Age since last update | Classification |
|----------------------|----------------|
| < 2 weeks | Fresh |
| 2-4 weeks | Review |
| > 4 weeks | Stale |

## Scope: `current-pr` (consumed by /help Stage 4.5)

Deep scan of the current branch's PR only, plus one cheap repo-wide count. Every item below is PR-backed (see Transport above) — on `gh`-absent, this scope has no issue-backed item to fall back to, so it degrades per-item rather than resolving to a blanket "GitHub scan skipped" at check 2: item 1 emits `[pr] PR scan skipped (item) / no MCP fallback for PR reads` and items 2-4 are skipped as a consequence (each depends on item 1's PR number or is the same class of call).

**Fetch limit.** `{resolved-limit}` is the number `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values backlog-fetch-limit` prints, substituted literally into each command and block below, every occurrence; shell state does not survive between Bash calls. A fetch returning that many rows, or 1000 for a `--label` fetch (GitHub's cap), may be truncated: a block that checks prints a `WARNING:` line, and any other count at the cap is a floor, never a final count. Report every `WARNING:` line verbatim beside this scope's rows, never suppressed, and render a floor count as `{N}+`.

1. **PR lookup** — `gh pr view --json number,title,isDraft,reviewDecision,statusCheckRollup,closingIssuesReferences,url`. Non-zero exit means no PR for the current branch → emit one info row (`No open PR for current branch`), then run item 4 only.
2. **Unresolved review threads** — resolve `{owner}` and `{repo}` via `gh repo view --json owner,name -q '.owner.login + " " + .name'`, `{number}` from item 1, then run exactly:

   ```bash
   gh api graphql -f query='query($owner:String!,$repo:String!,$pr:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$pr){reviewThreads(first:100){nodes{isResolved}}}}}' -f owner='{owner}' -f repo='{repo}' -F pr={number} --jq '[.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not)] | length'
   ```

3. **CI checks** — `node "${CLAUDE_PLUGIN_ROOT}/bin/pr-checks.js" --pr {number}` (one JSON line, exit 0 in every state) → count from its `state`: `red`/`inherited-red` → failing (`failing.length`); `pending` → pending (`pending.length`); `green`/`no-ci` → passing (0 failing, 0 pending); `read-failed`/`gh-absent` → `CI unavailable`, never passing. The rollup alone reads a partial head run as passing, so this reads the head-sha runs too.
4. **Repo-wide stale count (maintenance signal only)** — `gh pr list --state open --json number,updatedAt --limit {resolved-limit}` → total open PRs + count stale per the thresholds above. This row is routed to the caller's maintenance-signals rendering, not the Current PR dashboard section.

Emit `[pr]` rows per the Output Contract.

## Scope: `repo-wide` (consumed by /tidy Step 4.8)

Full sweep of open PRs, `by:code-health`-labelled issues, `by:harness-health`-labelled issues, `by:journey-health`-labelled issues, `by:docs-health`-labelled issues, and `by:ci-health`-labelled issues. Backlog-record findings (stale, parked-trigger, unsynced, needs-scoring, `bot:blocked`, legacy-taxonomy, `bot:parked`) are `/tidy` Step 1's job now, not this scope's — `repo-wide` no longer queries the retired `backlog` label (see `tidy/step-1-records.md`).

**Transport split (see Transport above):** items 3, 5, 6, 7, and 8 are issue-backed (`gh issue list`) and run unchanged on either transport. Items 1, 2, 4, 9, 10, and 11 are PR-backed (`gh pr list`/`pr-checks.js --pr`/`gh api graphql`/`gh api repos/.../commits`) — on `gh`-absent, each degrades individually per the rule above rather than the whole scope skipping; item 10's claims-registry read (its first fetch) runs over git (`bin/read-claims.js`), not `gh`, and without git access to `claims-registry` it prints a registry `could-not-read` row and item 10 reports the registry unreadable, never empty, so only item 10's second (`bot:in-progress` list — issue-backed, routes via MCP too) and third (`gh pr list --state all`, PR-backed — degrades) fetches split the same way. Item 11 reuses item 9's already-fetched PR list for its own filter but its mergeability re-check (`resolvePrStateByNumber`, gh-CLI-only by design — see that function's own header comment) has no MCP fallback of its own, so it degrades the same way as every other PR-backed item here.

> **Parallel execution:** Use parallel tool calls aggressively — items 1, 3, 4, 5, 6, 7, 8, and the initial fetches of items 9 and 10 below, plus each open PR's own review-thread query in item 2, are independent gh/bash calls with no dependency on one another and should run concurrently. Item 9's per-candidate thread/link fetches and item 10's per-candidate PR-progress reads depend on their own item's earlier filter step, so only those later sub-steps are sequential. Item 11 depends on item 9's initial PR-list fetch (reused, not re-fetched) and runs after it.

**Fetch limit.** `{resolved-limit}` is the number `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values backlog-fetch-limit` prints, substituted literally into each command and block below, every occurrence; shell state does not survive between Bash calls. A fetch returning that many rows, or 1000 for a `--label` fetch (GitHub's cap), may be truncated: a block that checks prints a `WARNING:` line, and any other count at the cap is a floor, never a final count. Report every `WARNING:` line verbatim beside this scope's rows, never suppressed, and render a floor count as `{N}+`.

1. **Open PRs** — the fence below lists open PRs with `statusCheckRollup` and prints one `#{n} CI {status}` line per PR (`status` ∈ `passing` / `pending` / `failing` / `unavailable`):

   Resolve this item's session-scoped temp path first, per `_shared/session-tmp-root.md`:

   ```bash
   PR_SCAN_OPEN="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-open.json)"
   gh pr list --state open --json number,title,updatedAt,isDraft,reviewDecision,headRefName,url,statusCheckRollup --limit {resolved-limit} > "$PR_SCAN_OPEN"
   PLUGIN_ROOT="${CLAUDE_PLUGIN_ROOT}" node -e "
     // Only OK-or-held rollups get a pr-checks.js call: the rollup lists registered checks, pr-checks.js adds the head-sha runs (#3469).
     const { execFileSync } = require('child_process');
     const PR_CHECKS = require('path').join(process.env.PLUGIN_ROOT, 'bin', 'pr-checks.js');
     const NON_BLOCKING = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);
     const FAILURE = new Set(['FAILURE', 'TIMED_OUT', 'ERROR', 'STARTUP_FAILURE']);
     const HELD = new Set(['CANCELLED', 'ACTION_REQUIRED', 'STALE']);
     const STATUS_BY_STATE = new Map([['green', 'passing'], ['no-ci', 'passing'], ['pending', 'pending'], ['red', 'failing'], ['inherited-red', 'failing']]);
     require('$PR_SCAN_OPEN').forEach((pr) => {
       const checks = pr.statusCheckRollup || [];
       const verdict = (c) => c.conclusion || c.state;
       let status;
       if (checks.every((c) => NON_BLOCKING.has(verdict(c)) || HELD.has(verdict(c)))) { // held: pr-checks.js judges newest per check
         let state;
         try { state = JSON.parse(execFileSync('node', [PR_CHECKS, '--pr', String(pr.number)], { encoding: 'utf8' })).state; } catch (e) { state = 'read-failed'; }
         status = STATUS_BY_STATE.get(state) || 'unavailable';
       } else {
         status = checks.some((c) => FAILURE.has(verdict(c))) ? 'failing' : 'pending';
       }
       console.log('#' + pr.number + ' CI ' + status);
     });
   "
   ```

   Then classify each per the Staleness Thresholds. A PR that is simultaneously not draft, not yet `Stale` (< 4 weeks since `updatedAt` — the `Fresh` and `Review` bands), has zero unresolved review threads (item 2 below), and has CI `passing` gets its own finding, carrying a per-PR command rather than landing as summary-only: `[pr] PR #{n}: {title} — awaiting review — last updated {age} ago, CI {status}, 0 unresolved threads — gh pr view {n} --web`. This is informational only — see the Severity mapping and `tidy/SKILL.md`'s Step 6 routing below — but the row still carries its trailing `gh pr view {n} --web` command (why: `github-pr-scan-rationale.md`). A PR with CI `failing` or `pending`, or `reviewDecision: CHANGES_REQUESTED`, instead gets its own finding, regardless of staleness (a PR with CI `unavailable` gets neither, since CI is never called passing or failing): `[pr] PR #{n}: {title} — CI failing/pending or changes requested — CI {status}, review {reviewDecision}`. This is `high` severity per the Severity mapping below, not informational.
2. **Unresolved threads per open PR** — the same GraphQL query as `current-pr` item 2, once per open PR.
3. **Code-health issues** — `gh issue list --label by:code-health --state open --json number,title,labels,updatedAt,url --limit {resolved-limit}`.
4. **Merged/closed PRs with local remnants** — de-duplicate the union of the merged and closed results by `number`, so a PR present in both is one candidate and yields at most one finding; then cross-check each `headRefName` against the local branches. `--state closed` also returns merged PRs (47 of its 50 rows in one sweep), so the closed query adds `--search is:unmerged` to spend its `{resolved-limit}`-row window on PRs closed without merging; the merged query covers merged PRs, and the de-duplication stays as a guard. `{resolved-limit}` rows per state overrun one Bash result, so each list goes to a session-scoped file (`_shared/session-tmp-root.md`). Resolve the three paths once, substituting the printed literals for `{merged-path}`, `{closed-path}` and `{branches-path}` below:

   `node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" MERGED=pr-scan-merged.json CLOSED=pr-scan-closed.json BRANCHES=pr-scan-branches.txt`

   ```bash
   gh pr list --state merged --limit {resolved-limit} --json number,headRefName > "{merged-path}"
   ```

   ```bash
   gh pr list --state closed --search is:unmerged --limit {resolved-limit} --json number,headRefName > "{closed-path}"
   ```

   ```bash
   git -C "{REPO_ROOT}" branch --list --format='%(refname:short)' > "{branches-path}"
   ```

   The join block prints one `{state} PR #{n} {headRefName}` line per local remnant, once per `number` (a `[pr]` finding, per the Output Contract's merged/closed row) and, for a state whose list returned `{resolved-limit}` rows — older branches went unchecked — the `[pr]` cap row, which you report verbatim:

   ```bash
   node -e "
     const fs = require('fs');
     const local = new Set(fs.readFileSync('{branches-path}', 'utf8').split(/\r?\n/).filter(Boolean));
     const seen = new Set();
     [['merged', '{merged-path}'], ['closed', '{closed-path}']].forEach(([state, file]) => {
       const prs = JSON.parse(fs.readFileSync(file, 'utf8'));
       prs.filter((pr) => !seen.has(pr.number) && seen.add(pr.number) && local.has(pr.headRefName)).forEach((pr) => console.log(state + ' PR #' + pr.number + ' ' + pr.headRefName));
       if (prs.length >= {resolved-limit}) console.log('[pr] ' + state + ' PR list: {resolved-limit} rows (the cap) — older ' + state + ' branches unchecked — raise backlog-fetch-limit to check them');
     });
   "
   ```

5. **Harness-health issues** — `gh issue list --label by:harness-health --state open --json number,title,labels,updatedAt,url --limit {resolved-limit}`.
6. **Journey-health issues** — `gh issue list --label by:journey-health --state open --json number,title,updatedAt,url --limit {resolved-limit}`.
7. **Docs-health and ci-health issues** — `gh issue list --label by:docs-health --state open --json number,title,labels,updatedAt,url --limit {resolved-limit}`, then the same call with `--label by:ci-health`.
8. **Grant-queue counts** — one self-contained query feeds three maintenance-signal counts, per `_shared/work-record.md`'s record taxonomy. Not gated on `work-backend` — this scope only runs once the Detection Ladder already confirmed a reachable GitHub remote, regardless of which driver stores records:

   Resolve this item's session-scoped temp path first, per `_shared/session-tmp-root.md` (cited throughout this file rather than restated):

   ```bash
   PR_SCAN_RECORDS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-records.json)"
   gh issue list --state open --json number,title,labels --limit {resolved-limit} > "$PR_SCAN_RECORDS"
   node -e "
     const { parseRecordFacets } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/record.js');
     const { isPendingAuthorization } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/pending-authorization.js');
     const issues = require('$PR_SCAN_RECORDS');
     if (issues.length >= {resolved-limit}) console.error('WARNING: [queue] fetched ' + issues.length + ' open issues, the backlog-fetch-limit cap — these counts are a floor');
     const faceted = issues.map((i) => parseRecordFacets(i.labels));
     const withFacets = issues.map((i, idx) => ({ number: i.number, title: i.title, facets: faceted[idx] }));
     const pending = withFacets.filter((i) => i.facets.stage === 'ready' && isPendingAuthorization(i.facets)).length;
     const blocked = withFacets.filter((i) => i.facets.bot.blocked).length;
     const backlog = withFacets.filter((i) => i.facets.stage === 'backlog').length;
     console.log(JSON.stringify({ pending, blocked, backlog }));
   "
   ```

   - **Pending authorization** — `ready` ∧ no `auto:*` ∧ no `bot:*` (`bot:in-progress`, `bot:blocked`, or `bot:parked`). Origin-agnostic: any record any health skill, `/claude-tweaks:capture`, or a human filed counts, with or without a `by:*` label — matching `/claude-tweaks:backlog refine`'s own origin-agnostic `ready`-queue pull (`skills/backlog/refine-mode.md`), which no longer tiers any health-skill origin specially. This is a maintenance signal only — `/tidy` never grants authorization itself (`/claude-tweaks:backlog refine` owns that).
   - **`bot:blocked`** — records that hit their retry ceiling (a plan-review question is `needs:answer`, not counted); needs a human's renewed judgment at `/claude-tweaks:backlog refine` before re-entering the autonomous queue (same definition as `tidy/step-1-records.md`'s Shape 5). A record `_shared/pr-first-merge.md`'s Step 2.5 (Merge-verification gate) parked on a red or timed-out PR check carries `bot:parked` instead — a distinct label, since that path leaves `auto:*` grants intact (`tidy/step-1-records.md`'s Shape 5-parked) — and is not counted here.
   - **Backlog-state** — open records carrying neither `ready` nor `parked` — the default, unasserted state per `_shared/work-record.md`'s lifecycle spine.

   Surface all three as the `[queue]` Output Contract row below — bare counts only, per the Output Contract's own documented shape. No per-record enumeration is produced or needed here.

9. **Unarmed ready PR** — a green, gate-passed, granted or grantable, plugin-created PR whose `--auto` was never armed. "Plugin-created" is detected purely GitHub-side, from the PR body's `<!-- claude-tweaks-run: {run-id} -->` marker (stamped by `_shared/pr-early-run-lifecycle.md`'s PR-open template) or one of the two mechanical-housekeeping markers — `<!-- tidy-housekeeping-pr -->` (stamped by `/claude-tweaks:tidy` Step 7 at creation) or `<!-- wrap-up-residue-pr -->` (stamped by `wrap-up/residue-sweep.md`'s pr-first landing path — the same low-judgment, purely-mechanical shape as a tidy Step-7 commit, gated by the identical `housekeeping-auto-merge` lever) — no local run-dir join, so this check works from a fresh sandbox exactly like every other item here.

   A `<!-- wrap-up-skills-pr -->` PR (`wrap-up/learned-skills-pr.md`) is a candidate only when `learned-skills-auto-merge` resolves `true` — never under `housekeeping-auto-merge` or a linked record's `auto:merge` grant; an unset or unreadable key is not `true`, so the PR is not a candidate (fail closed). `/claude-tweaks:tidy` drains it (`tidy/actions-github-issues.md`'s `## Drain learned-skills PRs`); it is never armed by **Arm ready PR**; the drain decides.

<!-- when: transport=gh -->
   Resolve this item's session-scoped temp paths first, per `_shared/session-tmp-root.md`:

   ```bash
   PR_SCAN_UNARMED="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unarmed.json)"
   PR_SCAN_UNARMED_CANDIDATES="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unarmed-candidates.json)"
   UNARMED_AGE=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values pr-unarmed-age-hours)
   HOUSEKEEPING_GRANT=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values housekeeping-auto-merge)
   LEARNED_SKILLS_GRANT=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values learned-skills-auto-merge)
   ALLOW_AUTO_MERGE=$(gh api repos/{owner}/{repo} -q .allow_auto_merge 2>/dev/null)
   gh pr list --state open --json number,title,updatedAt,isDraft,body,autoMergeRequest,statusCheckRollup,closingIssuesReferences,url --limit {resolved-limit} \
     > "$PR_SCAN_UNARMED"

   UNARMED_AGE="$UNARMED_AGE" LEARNED_SKILLS_GRANT="$LEARNED_SKILLS_GRANT" node -e "
     const fs = require('fs');
     const AGE_HOURS = Number(process.env.UNARMED_AGE);
     const now = Date.now();
     const RUN_MARKER = /<!-- claude-tweaks-run: [^\s]+ -->/;
     const HOUSEKEEPING_MARKER = /<!-- (?:tidy-housekeeping-pr|wrap-up-residue-pr) -->/;
     const prs = require('$PR_SCAN_UNARMED');
     const candidates = prs.filter((pr) => {
       const isSkills = /<!-- wrap-up-skills-pr -->/.test(pr.body || ''); if (isSkills && process.env.LEARNED_SKILLS_GRANT !== 'true') return false;
       if (pr.isDraft || pr.autoMergeRequest) return false;
       const ageHours = (now - Date.parse(pr.updatedAt)) / 3600000;
       if (ageHours < AGE_HOURS) return false;
       const checks = pr.statusCheckRollup || [];
       // A job whose own if: condition is false (e.g. a default-branch-only
       // cleanup job) reports SKIPPED on every feature-branch PR, permanently --
       // treating that as non-green made this filter unsatisfiable for any PR
       // carrying such a job. NEUTRAL is the same shape from another CI provider.
       const NON_BLOCKING = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);
       const green = checks.every((c) => NON_BLOCKING.has(c.conclusion || c.state));
       if (checks.length && !green) return false;
       return isSkills || RUN_MARKER.test(pr.body || '') || HOUSEKEEPING_MARKER.test(pr.body || '');
     });
     fs.writeFileSync('$PR_SCAN_UNARMED_CANDIDATES', JSON.stringify(candidates));
   "

   PLUGIN_ROOT="${CLAUDE_PLUGIN_ROOT}" node -e "
     // The rollup lists only registered checks; pr-checks.js adds the head-sha runs (Step 2.5, #3469).
     const fs = require('fs');
     const { execFileSync } = require('child_process');
     const PR_CHECKS = require('path').join(process.env.PLUGIN_ROOT, 'bin', 'pr-checks.js');
     const kept = require('$PR_SCAN_UNARMED_CANDIDATES').filter((pr) => {
       let state;
       try { state = JSON.parse(execFileSync('node', [PR_CHECKS, '--pr', String(pr.number)], { encoding: 'utf8' })).state; } catch (e) { state = 'read-failed'; }
       if (state === 'green' || state === 'no-ci') return true;
       console.error('[pr-unarmed] PR #' + pr.number + ' not offered: CI ' + state);
       return false;
     });
     fs.writeFileSync('$PR_SCAN_UNARMED_CANDIDATES', JSON.stringify(kept));
   "
   ```

   Candidates also need a `green` or `no-ci` `pr-checks.js --pr` verdict; a partial run reads green in the rollup alone. The age/gate/marker filter above narrows to a small set before any further per-PR calls — unresolved threads (the same GraphQL query as `current-pr` item 2, run once per **candidate**, never against the full open-PR list) gate out any candidate that still has one, since a PR with an open thread is not ready regardless of CI or age. For each surviving candidate carrying the `claude-tweaks-run` marker (not the housekeeping one), fetch every linked record's labels — `closingIssuesReferences` names the numbers, not their labels. Re-resolve this fence's session-scoped paths (`_shared/session-tmp-root.md`; a fresh bash invocation does not inherit the prior fence's shell variable):

   ```bash
   PR_SCAN_UNARMED_CANDIDATES="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unarmed-candidates.json)"
   PR_SCAN_UNARMED_LINKS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unarmed-links.jsonl)"
   : > "$PR_SCAN_UNARMED_LINKS"
   node -e "
     const seen = new Set();
     require('$PR_SCAN_UNARMED_CANDIDATES').forEach((p) => (p.closingIssuesReferences || []).forEach((i) => seen.add(i.number)));
     [...seen].forEach((n) => console.log(n));
   " | while read -r N; do
     gh issue view "$N" --json number,labels --jq '{number: .number, labels: [.labels[].name]}' >> "$PR_SCAN_UNARMED_LINKS"
   done
   ```

   Classify each surviving candidate — granted when every linked record carries `auto:build` and `auto:merge` **and none carries `bot:blocked` or `bot:parked`** (a housekeeping-marker PR is granted instead by `housekeeping-auto-merge` alone, no record grant needed). The `bot:blocked`/`bot:parked` exclusion keeps this sweep from un-parking a parked run (why: `github-pr-scan-rationale.md`). Re-resolve this fence's session-scoped paths:

   ```bash
   PR_SCAN_UNARMED_CANDIDATES="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unarmed-candidates.json)"
   PR_SCAN_UNARMED_LINKS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unarmed-links.jsonl)"
   HOUSEKEEPING_GRANT=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values housekeeping-auto-merge)
   LEARNED_SKILLS_GRANT=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values learned-skills-auto-merge)
   ALLOW_AUTO_MERGE=$(gh api repos/{owner}/{repo} -q .allow_auto_merge 2>/dev/null)
   HOUSEKEEPING_GRANT="$HOUSEKEEPING_GRANT" LEARNED_SKILLS_GRANT="$LEARNED_SKILLS_GRANT" ALLOW_AUTO_MERGE="$ALLOW_AUTO_MERGE" node -e "
     const fs = require('fs');
     const HOUSEKEEPING = process.env.HOUSEKEEPING_GRANT === 'true';
     const LEARNED_SKILLS = process.env.LEARNED_SKILLS_GRANT === 'true';
     const ALLOW_AUTO_MERGE = process.env.ALLOW_AUTO_MERGE; // 'true' | 'false' | '' (probe failed — unknown)
     const armNote = ALLOW_AUTO_MERGE === 'false'
       ? ' (repo setting Allow auto-merge is OFF — arm will degrade per _shared/pr-first-merge.md Step 3, not fail)'
       : '';
     const candidates = require('$PR_SCAN_UNARMED_CANDIDATES');
     const links = fs.existsSync('$PR_SCAN_UNARMED_LINKS')
       ? fs.readFileSync('$PR_SCAN_UNARMED_LINKS', 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
       : [];
     const labelsByIssue = new Map(links.map((l) => [l.number, l.labels]));
     candidates.forEach((pr) => {
       const isHousekeeping = /<!-- (?:tidy-housekeeping-pr|wrap-up-residue-pr) -->/.test(pr.body || '');
       let granted;
       if (/<!-- wrap-up-skills-pr -->/.test(pr.body || '')) {
         if (LEARNED_SKILLS) { console.log('[pr-unarmed] PR #' + pr.number + ': ' + pr.title + ' — green, learned-skills-auto-merge on — drain per tidy/actions-github-issues.md'); return; }
         console.log('[pr-unarmed] PR #' + pr.number + ': ' + pr.title + ' — green, learned-skills-auto-merge off — a human merges or closes it'); return;
       } else if (isHousekeeping) {
         granted = HOUSEKEEPING;
       } else {
         const linked = (pr.closingIssuesReferences || []).map((i) => i.number);
         granted = linked.length > 0
           && linked.every((n) => ['auto:build', 'auto:merge'].every((l) => (labelsByIssue.get(n) || []).includes(l)))
           && !linked.some((n) => (labelsByIssue.get(n) || []).includes('bot:blocked') || (labelsByIssue.get(n) || []).includes('bot:parked'));
       }
       if (granted) {
         console.log('[pr-unarmed] PR #' + pr.number + ': ' + pr.title + ' — green and granted, --auto never armed — arm per _shared/pr-first-merge.md' + armNote);
       } else {
         console.log('[pr-unarmed] PR #' + pr.number + ': ' + pr.title + ' — green but ungranted — needs auto:build and auto:merge on every linked record (or housekeeping-auto-merge for a tidy PR) before it can arm' + armNote);
       }
     });
   "
   ```

   **Record-linked, granted rows — acceptance labeling first.** Before a granted record-linked row (a `claude-tweaks-run` marker PR, never the housekeeping or learned-skills flavor) is emitted as "arm now", apply `_shared/acceptance-labeling-landed.md` with its live-state tier even on `no run dir`, as `tidy/actions-github-issues.md`'s `## Arm ready PR` does. `landed` keeps the row above. Any not-landed or `unreadable` outcome replaces it with `[pr-unarmed] PR #{n}: {title} — green and granted, acceptance labeling not landed ({reason}) — recommend /claude-tweaks:dispatch close-out #{record}` ({record} = one of the PR's `Fixes` records; with no run dir, the alternative the arm action names). `tidy/step-6-auto.md` routes that row to Yours, never to **Arm ready PR**; the arm action's own guard stays as the execution-time backstop. Never put an unvalidated marker value into `{reason}`.

   Both outcomes share the `[pr-unarmed]` prefix — the row content distinguishes granted (recommends arming now) from ungranted (recommends granting first). Every row carries the repo's `allow_auto_merge` state (`ALLOW_AUTO_MERGE`) whenever it's `false` (why: `github-pr-scan-rationale.md`). **The list-time snapshot above is never trusted for the actual write**: grant labels, the `bot:blocked`/`bot:parked` exclusion (why: `github-pr-scan-rationale.md`), `housekeeping-auto-merge`, and gate status (CI/draft/threads) are all re-read immediately before `gh pr merge --auto` runs, whether armed interactively or via `/claude-tweaks:tidy`'s Step 6/7 batch approval.
<!-- /when -->

10. **Unsettled run** — a claimed or `bot:in-progress`-labeled issue whose pipeline shows no evidence of progress since it was claimed, past a threshold. Detected purely GitHub-side, in three fetches:

    Resolve this item's session-scoped temp paths first, per `_shared/session-tmp-root.md`:

    ```bash
    PR_SCAN_UNSETTLED_CLAIMS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unsettled-claims.jsonl)"
    PR_SCAN_UNSETTLED_LABELLED="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unsettled-labelled.json)"
    PR_SCAN_UNSETTLED_PRS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unsettled-prs.json)"
    UNSETTLED_AGE=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values unsettled-age-hours)

    # 1. Claims-registry: one batched git read (`bin/read-claims.js`, the reader
    #    tidy Step 4.7's backstops prefer). Tombstones and unparseable blobs drop
    #    out; a could-not-read row is kept, never read as absent (#4818).
    node "${CLAUDE_PLUGIN_ROOT}/bin/read-claims.js" > "$PR_SCAN_UNSETTLED_CLAIMS"

    # 2. bot:in-progress-labelled issues with no matching claim above (a claim/
    #    label drift case — release wrote the tombstone but the label never
    #    cleared, or the reverse). Anchored on the issue's own updatedAt, the
    #    best available timestamp once there is no claim blob to read a
    #    claimedAt from.
    gh issue list --label bot:in-progress --state open --json number,updatedAt --limit {resolved-limit} \
      > "$PR_SCAN_UNSETTLED_LABELLED"

    # 3. Every PR, to reverse-join by closingIssuesReferences (the same field
    #    GitHub computes from a PR's own `Fixes #{n}` line — no marker regex
    #    needed here, unlike item 9's plugin-created detection). `comments`/
    #    `commits` are excluded here — each costs ~10,000 GraphQL nodes per PR,
    #    and both together across `--state all` exceed GitHub's
    #    500,000-node ceiling above ~50 PRs (reproduced live). Progress is
    #    fetched per matched candidate only, below.
    gh pr list --state all --json number,url,createdAt,closingIssuesReferences --limit {resolved-limit} \
      > "$PR_SCAN_UNSETTLED_PRS"
    ```

    A live claim with `claimedAt` older than `unsettled-age-hours` qualifies; a `bot:in-progress` label with no matching claim entry above qualifies once its `updatedAt` clears the same threshold. For a qualifying candidate, find the PR whose `closingIssuesReferences` includes its issue number — a `refs #N`-only PR body is invisible to this field (GitHub populates it only from closing keywords) and reads as "no PR found" below (e.g. #2822 → #2805); not special-cased today. **No PR found** qualifies unconditionally — there is nothing to check progress against. A PR found qualifies only when its progress — the later of its last head-branch commit date and its last comment date, any actor, bot comments included — is **no more recent than the claim's `claimedAt`** (nothing has happened since the claim was taken, however active the PR looked when it was first opened); a PR with newer activity is not unsettled; it does not report:

    Re-resolve this fence's session-scoped paths (`_shared/session-tmp-root.md`; a fresh bash invocation does not inherit the prior fence's shell variables):

    ```bash
    PR_SCAN_UNSETTLED_CLAIMS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unsettled-claims.jsonl)"
    PR_SCAN_UNSETTLED_LABELLED="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unsettled-labelled.json)"
    PR_SCAN_UNSETTLED_PRS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unsettled-prs.json)"
    UNSETTLED_AGE=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values unsettled-age-hours) node -e "
      const fs = require('fs');
      const { execFileSync } = require('child_process');
      const AGE_HOURS = Number(process.env.UNSETTLED_AGE);
      const now = Date.now();
      let rows = [];
      try { rows = fs.existsSync('$PR_SCAN_UNSETTLED_CLAIMS') ? fs.readFileSync('$PR_SCAN_UNSETTLED_CLAIMS', 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []; } catch { rows = []; }
      // No terminator and no failure row: the read died before finishing (an empty file included).
      const registryRow = rows.find((r) => r.state === 'could-not-read' && r.number === null)
        || (rows.some((r) => r.state === 'complete') ? null : { reason: 'no completion row' });
      if (registryRow) console.log('[unsettled] claims-registry could not be read (' + registryRow.reason + ') — live claims unknown, label-only candidates not judged; re-run once readable');
      rows.filter((r) => r.state === 'could-not-read' && r.number !== null).forEach((r) => console.log('[unsettled] #' + r.number + ': claim blob could not be read (' + r.reason + ') — claim state unknown, not read as absent; re-run once readable'));
      const claimed = rows.filter((r) => r.state === 'live' || r.state === 'stale')
        .map((r) => ({ number: r.number, claimedAt: r.claimedAt, source: 'claim' }));
      // An unread claim is still a claim, not label drift; a tombstone or unparseable blob is not.
      const claimedNumbers = new Set(rows.filter((r) => r.state !== 'tombstone' && r.state !== 'unreadable').map((r) => r.number));
      const LIMIT = {resolved-limit};
      let labelled = [];
      if (!registryRow) {
        try {
          const labelRows = require('$PR_SCAN_UNSETTLED_LABELLED');
          if (labelRows.length >= Math.min(LIMIT, 1000)) console.error('WARNING: [unsettled] the bot:in-progress fetch reached its cap — issues past it are unchecked');
          labelled = labelRows
            .filter((i) => !claimedNumbers.has(i.number))
            .map((i) => ({ number: i.number, claimedAt: i.updatedAt, source: 'label' }));
        } catch { console.log('[unsettled] bot:in-progress list could not be read — label-only candidates not judged'); }
      }
      let prs = null;
      try { prs = require('$PR_SCAN_UNSETTLED_PRS'); if (!Array.isArray(prs)) prs = null; } catch { /* reported below */ }
      if (!prs) console.log('[unsettled] PR list could not be read — no candidate judged');
      const candidates = prs ? claimed.concat(labelled) : [];
      const PR_CAPPED = prs !== null && prs.length >= LIMIT;
      const OLDEST_PR = prs ? Math.min(...prs.map((pr) => Date.parse(pr.createdAt))) : NaN;
      function matchedPr(issueNumber) {
        return prs.find((pr) => (pr.closingIssuesReferences || []).some((i) => i.number === issueNumber));
      }
      // Per-candidate only — see the fetch comment above.
      function progressOf(prNumber) {
        let data;
        try {
          data = JSON.parse(execFileSync('gh', ['pr', 'view', String(prNumber), '--json', 'comments,commits'], { encoding: 'utf8' }));
        } catch (e) {
          // A gh failure (rate limit, auth, network, deleted PR) falls through to the same
          // 'silent' report as genuine staleness — log it so the two stay distinguishable.
          console.error('[unsettled] gh pr view failed for #' + prNumber + ': ' + (e.message || e));
          return null;
        }
        const commitDates = (data.commits || []).map((c) => c.committedDate || c.authoredDate).filter(Boolean);
        const commentDates = (data.comments || []).map((c) => c.createdAt).filter(Boolean);
        const all = commitDates.concat(commentDates);
        return all.length ? all.sort().pop() : null;
      }
      candidates.forEach(({ number, claimedAt, source }) => {
        const ageHours = (now - Date.parse(claimedAt)) / 3600000;
        if (ageHours < AGE_HOURS) return;
        const pr = matchedPr(number);
        if (!pr) {
          // A capped fetch only hides an older PR when its oldest row postdates this candidate's claim. A label's claimedAt
          // is its issue's updatedAt, an upper bound on the real claim time, so that comparison proves nothing for it.
          const PR_NOTE = PR_CAPPED && (source === 'label' || OLDEST_PR > Date.parse(claimedAt)) ? ' (the PR fetch hit backlog-fetch-limit — an older PR may exist)' : '';
          console.log('[unsettled] #' + number + ': no PR found ' + Math.round(ageHours) + 'h after claim' + PR_NOTE + ' — resume: node \"\${CLAUDE_PLUGIN_ROOT}/bin/hooks.js\" reconcile, then re-run /claude-tweaks:dispatch or /claude-tweaks:flow #' + number);
          return;
        }
        const progress = progressOf(pr.number);
        if (progress && Date.parse(progress) > Date.parse(claimedAt)) return;
        console.log('[unsettled] #' + number + ': PR #' + pr.number + ' silent ' + Math.round(ageHours) + 'h after claim — resume: read the Resume line in ' + pr.url + \"'s body (via bin/pr-resume-line.js), per _shared/pr-early-run-lifecycle.md\");
      });
    "
    ```

    `gh pr view`'s `commits`/`comments` lists are recent-first, so truncation drops only the oldest entries and the newest one this check needs survives; no `--limit` warning applies. The resume command for an `[unsettled]` row is not defined here: whoever reports one reads `_shared/github-pr-scan-unsettled-resume.md` before reporting its resume command, whether or not a PR exists — which says when the PR body's Resume line is reported and when the reconstructed `reconcile` command is.

11. **Stale pending-review PR** (#2367) — a `pending-review` PR (`dispatch/reporting.md`'s parking outcome: an open, non-draft, plugin-created PR — the same `claude-tweaks-run` marker item 9 detects, housekeeping-marker PRs excluded since those are mechanical, never a parked record — that has never been armed, `autoMergeRequest` absent) has no proactive mergeability re-check while it waits for a human; it can go from clean to conflicting purely from *other* records merging into the integration branch, discovered only at merge time. This scope's own schedule (independent of any single dispatch firing) is what re-checks it. A PR whose `Fixes` record `accept-park.js parked` exits 0 or 6 (unknown counts as parked) is excluded from this row: it is parked for local acceptance, which has no timeout and no nagging, and `/claude-tweaks:accept` re-checks its head and base at re-entry.

<!-- when: transport=gh -->
    Reuses `$PR_SCAN_UNARMED` from item 9 above (already fetched with `body`/`autoMergeRequest`) — no duplicate `gh pr list` call. Resolve this item's own session-scoped temp path first:

    ```bash
    PR_SCAN_UNARMED="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-unarmed.json)"
    PR_SCAN_STALE_PENDING="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-stale-pending.json)"
    node -e "
      const fs = require('fs');
      const RUN_MARKER = /<!-- claude-tweaks-run: [^\s]+ -->/;
      const prs = require('$PR_SCAN_UNARMED');
      const pending = prs.filter((pr) => !pr.isDraft && !pr.autoMergeRequest && RUN_MARKER.test(pr.body || ''));
      fs.writeFileSync('$PR_SCAN_STALE_PENDING', JSON.stringify(pending.map((p) => p.number)));
    "
    ```

    For each pending-review PR number, re-check mergeability by reusing `resolvePrStateByNumber` from `bin/lib/reconcile/pr-state.js` — the same function `/tidy`'s Merged/closed-branch check and the reconciler's own archive-merged sweep already use for their own PR-state reads, widened (#2367) to also carry `mergeable`/`mergeStateStatus`, rather than adding a third PR-state-reading code path:

    ```bash
    PR_SCAN_STALE_PENDING="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value pr-scan-stale-pending.json)"
    REPO_ROOT="{REPO_ROOT}" node -e "
      const { resolvePrStateByNumber } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/reconcile/pr-state.js');
      const numbers = require('$PR_SCAN_STALE_PENDING');
      numbers.forEach((n) => {
        const r = resolvePrStateByNumber(process.env.REPO_ROOT, n);
        if (r && typeof r === 'object' && r.mergeStateStatus === 'DIRTY') {
          console.log('[pr-stale] PR #' + n + ' — pending-review, gone stale: mergeStateStatus DIRTY (conflicts with the integration branch, purely from other records merging since it was parked) — update from the integration branch and re-verify (typecheck, lint, full test suite) before a human merges it');
        }
      });
    "
    ```

    **Flag-only, never auto-rebase.** Detection only — it feeds a human or `/claude-tweaks:dispatch`'s close-out (`dispatch/close-out-update.md`); this check never rebases, updates or merges (why: `github-pr-scan-rationale.md`).
<!-- /when -->

Findings and recommendations (tidy Action Vocabulary):

| Finding | Recommendation |
|---------|---------------|
| Open PR awaiting review, nothing wrong (item 1's first finding) | `gh pr view {n} --web` — informational, optional human look, no action required |
| Open PR has failing/pending CI or `CHANGES_REQUESTED` (item 1's second finding) | Investigate the CI failure or address the requested changes — local action |
| A PR whose `Fixes` record `accept-park.js parked` exits 0 or 6 (unknown counts as parked; parked for local acceptance, #4615) — checked before the stale row below | Yours, `/claude-tweaks:accept #{record}`, never Close — a park has no timeout, no nagging, and is never closed or reaped |
| Open PR stale (>4 weeks, no updates) | Close (GitHub) or Resume — judgment call |
| Open PR superseded (related spec complete, equivalent changes merged) | Close (GitHub) |
| Merged/closed PR whose head branch or worktree still exists locally | Corroborates Step 4.5 `[git]` cleanup — dispatcher merges at assembly |
| Unresolved review thread addressed by a later commit (evidence: commit touching the flagged lines) | Resolve thread |
| Unresolved review thread not addressed | Capture to backlog or run `/claude-tweaks:review` — local action |
| `by:{skill}` issue stale (>4 weeks, the flagged code/target/journey/doc has since changed or been removed) — `{skill}` is any of `code-health`/`harness-health`/`journey-health`/`docs-health`/`ci-health` | Close (GitHub) — superseded |
| `by:{skill}` issue still valid | Suggest `/claude-tweaks:backlog refine` or Capture to backlog — every health skill is report-only and never applies patches directly (see each skill's own SKILL.md Anti-Patterns table), so a still-valid issue always needs a human-routed fix regardless of which skill filed it |
| Unarmed ready PR, granted (item 9) | Arm `--auto` per `_shared/pr-first-merge.md` — local action, no new merge mechanics |
| Unarmed learned-skills PR, granted (item 9) | Drain via `/claude-tweaks:tidy` (`tidy/actions-github-issues.md`'s `## Drain learned-skills PRs`) — never armed by Arm ready PR |
| Unarmed ready PR, ungranted (item 9) | Grant `auto:build` and `auto:merge` on every linked record, or set `housekeeping-auto-merge` for a tidy PR — judgment call, never auto-granted by this sweep |
| Unsettled run (item 10) | Resume via the reported command, or release the claim and let a fresh dispatch pick the record back up — judgment call |
| Stale pending-review PR, `mergeStateStatus DIRTY` (item 11) | Update from the integration branch and re-verify (typecheck, lint, full test suite) before it can merge — flag-only, never auto-rebased by this sweep; a human acts on it, or accepts close-out's offered update |

Emit `[pr]` and `[gh-issue]` rows per the Output Contract. Backlog-record findings (the record-scan shapes: stale, parked-trigger, unsynced, needs-scoring, `bot:blocked`, legacy-taxonomy, `bot:parked`) no longer originate from this scope — see `tidy/step-1-records.md` for their findings table and `[backlog]`/`[parked]`/`[unsynced]`/`[scoring]`/`[blocked]`/`[legacy]`/`[bot-parked]` row prefixes. Items 9, 10, and 11 emit their own `[pr-unarmed]`, `[unsettled]`, and `[pr-stale]` prefixes instead — see the Output Contract below.

**Anti-pattern: a self-scheduled per-PR check-in loop.** Do not have a session poll or re-check a single PR's arm/CI/merge state on its own schedule to "make sure it merges" — that durability lives in GitHub's own `--auto` plus this scheduled sweep (why: `github-pr-scan-rationale.md`).

## Scope: `triage-queue` (consumed by /help Stage 4.6)

Extracted to `_shared/github-pr-scan-triage.md` (#4820, headroom-forced). This heading stays as a stub so existing section and item references (`triage-queue` item 3) still resolve in one hop: read that file's scope section, which runs behind this file's Detection Ladder and Transport rule.

## Scope: `acceptance-queue` (consumed by /help Stage 4.7)

Extracted to `_shared/github-pr-scan-acceptance.md` (#204 — this file was approaching the then-40 KB
ceiling). This heading stays as a stub so existing section references still resolve in one hop.
Read that file's own `acceptance-queue` scope section — it runs behind this file's Detection
Ladder and Transport rule (above) and reports per this file's Output Contract below, exactly as
before the split. Its calls are entirely issue-backed (`gh issue list`), so on `gh`-absent they
route through `_shared/github-write-transport.md`'s `list_issues` mapping unchanged, with no
per-item PR degrade needed.

## Scope: `acceptance-gap` (consumed by /tidy Step 4.8)

Extracted to `_shared/github-pr-scan-acceptance.md` (#204). Same stub convention as
`acceptance-queue` above — read that file's `acceptance-gap` scope section, behind this file's
Detection Ladder and Transport rule (above), reporting per this file's Output Contract below.
Its calls are entirely issue-backed (`gh issue list`, `gh api .../sub_issues`), so on `gh`-absent
they route through `_shared/github-write-transport.md`'s mapping unchanged.

## Scope: `parent-gate` (consumed by /tidy Step 4.8)

Extracted to `_shared/github-pr-scan-acceptance.md` (#204). Same stub convention as the two scopes
above — read that file's `parent-gate` scope section, behind this file's Detection Ladder and
Transport rule (above), reporting per this file's Output Contract below. Its calls are entirely
issue-backed (`gh issue list`, `gh api .../sub_issues`), so on `gh`-absent they route through
`_shared/github-write-transport.md`'s mapping unchanged.

## Output Contract

Two collection prefixes for PR/code-health/harness-health/journey-health/docs-health/ci-health findings, one grant-queue-metrics prefix (`repo-wide` scope only, unconditional — the grant-queue counts exist regardless of which driver stores records), one un-dispositioned-closed-record prefix (`acceptance-gap` scope, and `parent-gate`'s hand-closed-parent branch), and one un-gated-parent prefix (`parent-gate` scope only) — all emitted as standard Template A rows (`_shared/subagent-dispatch-core.md`) so existing dispatchers consume them unchanged:

- `[pr]` — pull-request findings: `[pr] PR #{n}: {title} — {issue} — {recommendation}`, or `repo-wide` item 4's capped-list row, verbatim as item 4 writes it
- `[gh-issue]` — code-health/harness-health/journey-health/docs-health/ci-health issue findings: `[gh-issue] #{n}: {title} — {issue} — {recommendation}`
- `[queue]` — grant-queue metrics (item 8 above, `repo-wide` scope only, derived from the single `gh issue list --state open` query already fetched): `[queue] {N} pending authorization, {M} bot:blocked, {K} backlog` — each count rendered `{N}+` when item 8's block warned that the fetch hit its cap
- `[acceptance-gap]` — closed records with no acceptance disposition (`acceptance-gap` scope above): `[acceptance-gap] #{n}: {title} — closed with no acceptance disposition — recommend /claude-tweaks:accept #{n}`
- `[parent-gate]` — decomposition parents with every sub-issue closed and no acceptance disposition on the parent (`parent-gate` scope above): `[parent-gate] #{n}: {title} — parent complete, no acceptance disposition — Open parent gate, then /claude-tweaks:accept #{n}`, or below the oversight floor: `[parent-gate] #{n}: {title} — parent complete below the oversight floor, still open — Open parent gate (closes it; no brief owed)`
- `[pr-unarmed]` — a green, gate-passed, plugin-created PR whose `--auto` was never armed, granted or not (`repo-wide` item 9; learned-skills PR: drain): `[pr-unarmed] PR #{n}: {title} — {granted-or-ungranted content} — {recommendation}`
- `[unsettled]` — a claimed or `bot:in-progress` issue whose pipeline shows no progress past the threshold (`repo-wide` item 10): `[unsettled] #{n}: {PR-silent-or-no-PR content} — resume: {command}`; an unreadable registry or blob is `[unsettled] claims-registry could not be read ({reason}) — …` or `[unsettled] #{n}: claim blob could not be read ({reason}) — …`, never a resume line; an unreadable label list or PR list is `[unsettled] bot:in-progress list could not be read — …` or `[unsettled] PR list could not be read — …`
- `[pr-stale]` — a `pending-review` PR whose `mergeStateStatus` has gone `DIRTY` since it was parked (`repo-wide` item 11, #2367): `[pr-stale] PR #{n} — pending-review, gone stale: mergeStateStatus DIRTY (...) — update from the integration branch and re-verify (...) before a human merges it`

Backlog-record findings (the record-scan shapes: stale, parked-trigger, unsynced, needs-scoring, `bot:blocked`, legacy-taxonomy, `bot:parked`) no longer emit from this scope — they are `/tidy` Step 1's `[backlog]` / `[parked]` / `[unsynced]` / `[scoring]` / `[blocked]` / `[legacy]` / `[bot-parked]` rows now (`tidy/step-1-records.md`).

Severity mapping (Template A Severity column):

| Signal | Severity |
|--------|----------|
| Failing CI or `CHANGES_REQUESTED` on any open PR (current branch's or repo-wide) | high |
| Unresolved review threads | medium |
| Stale open PR (>4 weeks) | medium |
| Open PR superseded (related work already merged) | medium |
| Merged/closed PR with local branch/worktree remnants | medium |
| `pending-review` PR gone stale, `mergeStateStatus DIRTY` (item 11) | medium |
| Code-health/harness-health/journey-health/docs-health/ci-health issue stale/superseded | medium |
| Code-health/harness-health/journey-health/docs-health/ci-health issue still valid, awaiting `/claude-tweaks:backlog refine` | low |
| Open PR awaiting review (not draft, not yet `Stale`, 0 unresolved threads, CI clean) | info |
| Closed record with no acceptance disposition (`acceptance-gap` scope) | info |
| Decomposition parent complete with no acceptance disposition (`parent-gate` scope) | info |
| Unarmed ready PR, granted (item 9) — actionable, mechanical: arm now | medium |
| Unarmed learned-skills PR, granted (item 9) — actionable, mechanical: drain now | medium |
| Unarmed ready PR, ungranted (item 9) — nothing to act on until a human grants it | info |
| Unsettled run (item 10) — a stuck claim silently blocks the record from being picked up again | medium |
| Fresh draft PR / no PR / scan skipped | info |
