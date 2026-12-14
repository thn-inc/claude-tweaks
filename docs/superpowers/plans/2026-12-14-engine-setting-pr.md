# Engine comment on the setting pull request (#7030) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A running engine comments once on an open pull request that adds or removes `engine-takes-wider: on` in a repository's `.claude-tweaks/policy.yml`, and replies once after its merge.

**Architecture:** A new module `plugin/bin/lib/engine/setting-pr.js` holds the pure texts (before comment, after reply) and the pass `settingPrPass`, which the loop calls once a cycle per repository after the hourly orders look. The pass reads only (open pull requests, their files, the settings file at base and head, the door over granted ready medium items, session claims of the last 7 days, the engine's own events for the count mark) and writes only issue comments, each found again by its marker line before it is posted. The pull requests it has commented on are kept in `setting-prs.json` in the engine's folder so a merge seen later (or after a restart) gets its reply.

**Tech Stack:** Node 18+, CommonJS, `node --test`, the engine's GitHub client (`github.api(args, call)`).

**Spec:** `.claude-tweaks/pipelines/2026-12-14T082325-spec-7030/work/7030-spec.md` (record #7030). Design: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md`, walk "0. Before it is switched on".

Scope keywords: setting-pr, sessionClaims, setting-prs.json

## Settled at build (record corrections, logged in decisions.md)

- **Fork head file.** The spec's ASSUMPTION said the head file is read on `head.repo` (the fork). Probed: a fork pull request's head commit is readable on the **base** repository at `head.sha` (both reads gave the same blob on a public repository's fork PR). The pass reads `repos/{slug}/contents/.claude-tweaks/policy.yml?ref={head.sha}` on its own repository, so the token needs nothing beyond `contents: read` and `pull_requests: read` there, and never touches the fork.
- **sessionClaims semantics.** The sibling part #7028 (PR #7122, open) already wrote `claim-history.js`: `sessionClaims` returns session claims only (engine claims, tombstones and unreadable blobs left out). This plan creates the same file with the same function and semantics, so whichever part merges first creates it; the comment's claim lines count session claims (the queue's pulls and the session lane's last claim), never the engine's.
- **Door facts.** The pass uses `door.gatherDoor` (whose `.facts` is `readDoorFacts`) because the guarded-path count needs the parsed card it returns; the head's setting is handed in as `policy` (the head's parsed flat lines), so `facts.setting.wider` is the head's value through `door.settingOf`.
- **"Does not parse".** `parseFlatLines` never fails, so a head file "does not parse" when a non-blank, non-comment, unindented line does not match `/^[a-zA-Z0-9_.-]+:/` (a line parseFlatLines would skip silently), or the contents read gives no text.

## Global Constraints

- The line is on only when the parsed value of `engine-takes-wider` is exactly `on`; absent or any other value is not on. Absent file = `{}`.
- The comparison release is always `files.engineVersion()`; never a fixed release.
- A claim whose release is null or not X.Y.Z counts as older (`isOlderRelease` from `plugin/bin/lib/issues/claims.js`).
- The count is open while `merged < 30` and fewer than 28 days have passed since `markedAt`; closing date = `markedAt` + 28 days (UTC date).
- Every posted text: event scrubber `pathScrubber(dir)` (from `./item-state`), then `neutralizeClosingPhrases` (`plugin/bin/lib/flow/closing-links.js`), then `@` followed by a letter or digit gets a zero-width space (`​`) after the `@`. Printed lines go through the loop's `sayScrub` printer.
- The engine never merges, reverts, edits or blocks a settings pull request, and runs nothing from its head.
- Governing skill `engine-github-call-naming` (verbatim): "1. **A table row.** Add `'what the call does': entry(permission, level)` to `CALL_PERMISSIONS`. The permission is one of the six and the level follows GitHub's fine-grained permission table for that endpoint, not intuition" · "2. **The name as a string literal at the call site.** … A name held in a variable is an offender." · "4. **The proof makes it.** … a new `pulls.js` export that calls GitHub also goes into its `PULLS_CALLS` map (or `PULLS_EXEMPT` when it makes no call of its own)." · "5. **The fake world answers it.** … a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged." · "a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`."
- Governing skill `engine-output-path-scrubbing` (verbatim rows): "Scrubbing a published comment with `sayScrub` because a spec named it | The engine folder's real location reaches a public issue" · "Printing an error message raw in a terminal-only line, because no event carries it | The home directory reaches the terminal unshortened; every printed path goes through `sayScrub`".
- Shared files (`claim.js`, `loop.js`, `docs/engine-setup.md`, `docs/plugin-structure.md`): edit in place, add beside siblings, never reorder.

## Review Focus

1. A repository with more than 100 open pull requests: the list is paginated (`--paginate`); a test serves two pages and the policy PR on the second.
2. A pull request that creates `.claude-tweaks/policy.yml` (absent at base) with the line, and one that deletes the file while the base had the line on: the first gets the on comment, the second the off comment (Task 4 tests).
3. An engine restarted between the comment and the merge (fresh memo, same folder): the reply is still posted once, from `setting-prs.json` (Task 4 test).
4. A pull request closed without merging: no reply, and its row is dropped from `setting-prs.json` (Task 4 test).
5. A kill after the comment is posted and before `setting-prs.json` is written: the next pass finds the marker and records it without posting again (Task 4 test).

---

### Task 1: The session claims reader

**Role:** integration

**Files:**
- Create: `plugin/bin/lib/engine/claim-history.js`
- Test: `tests/bin-lib/engine/claim-history.test.js`

**Interfaces:**
- Produces: `sessionClaims(github, slug, { since }) -> [{ issue: number, runId: string|null, claimedAt: string|null, release: string|null, commit: string }]`, newest commit first; `CLAIM_MESSAGE` (RegExp `/^Claim (?:issue )?#(\d+)\b/`).

- [ ] **Step 1: Write the failing tests** — port PR #7122's `tests/bin-lib/engine/claim-history.test.js` (read it with `gh api 'repos/thn-inc/claude-tweaks/contents/tests/bin-lib/engine/claim-history.test.js?ref=worktree-flow-record-7028' -q .content | base64 -d`). Keep its cases: session claim kept with release; engine claim (`ENGINE_RUN_ID`) left out; tombstone left out; release commits ignored; a 404 list answers `[]`; another failure throws `GithubError`. Add: a claim blob with no `release` gives `release: null`; both message forms (`Claim issue #12` and `Claim #12 for <runId>`) are read.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/claim-history.test.js` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** — PR #7122's `plugin/bin/lib/engine/claim-history.js` (same fetch command, ref `worktree-flow-record-7028`), with one change: define `CLAIM_MESSAGE = /^Claim (?:issue )?#(\d+)\b/` locally (with a comment that #7028 moves it to `issues/claims.js` as `CLAIM_COMMIT_MESSAGE`) instead of importing `CLAIM_COMMIT_MESSAGE`, which main does not export. Do not edit `plugin/bin/lib/issues/claims.js`.
- [ ] **Step 4: Run** the test file — Expected: PASS. Then `node --test tests/bin-lib/engine/call-permissions.test.js` — Expected: PASS (both calls `'read the claims branch'` and `'read the claim'` already exist).
- [ ] **Step 5: Real-input probe** — run once, read-only, against the real repository with the user's gh: a scratch `node -e` that builds `{ api: (args, call) => ... }` over `execFileSync('gh', ['api', ...args])` and calls `sessionClaims(github, 'thn-inc/claude-tweaks', { since: <now - 7 days ISO> })`. Independent count: `gh api 'repos/thn-inc/claude-tweaks/commits?sha=claims-registry&since=<same ISO>&per_page=100' --paginate -q '.[].commit.message' | grep -cE '^Claim (issue )?#[0-9]+'`; the reader's length must be ≤ that count, the difference being engine claims and tombstone-free reads. Record both numbers in the task report (scratch, not committed).
- [ ] **Step 6: Commit** — `git add plugin/bin/lib/engine/claim-history.js tests/bin-lib/engine/claim-history.test.js` · `git commit -m "Add the session claims reader — claim history for #7030"`

### Task 2: The new GitHub calls

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/pulls.js` (new `openPulls`, `fileAtCommit`; widen `pull`)
- Modify: `plugin/bin/lib/engine/claim.js` (`CALL_PERMISSIONS`: two rows)
- Modify: `tests/bin-lib/engine/engine-world.js` (routes), `tools/engine-identity-proof.js` (make both calls), `tests/engine-identity-proof.test.js` (`PULLS_CALLS`)
- Test: `tests/bin-lib/engine/pulls.test.js`, `tests/bin-lib/engine/call-permissions.test.js`

**Interfaces:**
- Produces: `pulls.openPulls(github, slug) -> [{ number, headSha, baseSha, title }]` (call `'list open pull requests'`, `repos/{slug}/pulls?state=open&per_page=100` with `--paginate`, `-q '.[]'` read through `lines` like `pullFiles`); `pulls.fileAtCommit(github, slug, path, sha) -> { text: string } | null` (call `'read a file at a commit'`, `repos/{slug}/contents/{path}?ref={sha}`; 404 → null; content decoded from base64; not a file → `GithubError`); `pulls.pull` gains `mergedAt` (`merged_at` or null); `pulls.commitParent(github, slug, sha) -> string|null` (call `'read a commit'`, `repos/{slug}/commits/{sha}`, the first entry of `parents`, null when there is none).
- Table rows: `'list open pull requests': entry('pull_requests', 'read')`, `'read a file at a commit': entry('contents', 'read')`, `'read a commit': entry('contents', 'read')`.

- [ ] **Step 1: Write failing tests** in `pulls.test.js`: `openPulls` over a two-page answer returns every row with `baseSha`/`headSha` and names call `'list open pull requests'`; `fileAtCommit` returns decoded text, null on a 404, throws `GithubError` on a 502 and on a directory answer; `pull` returns `mergedAt`; `commitParent` returns the first parent's sha, null for a root commit. In `call-permissions.test.js`: the three names are in the table with the rows above.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/pulls.test.js tests/bin-lib/engine/call-permissions.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the three exports, the widened `pull`, the three rows. Before widening `pull`, run `git grep -n "deepStrictEqual\|deepEqual" -- tests | grep -i "pull("` and update any assertion on its whole shape. Add the fake world's routes for `pulls?state=open` without `head=` (all open `w.pulls`, each with `base.sha`/`head.sha`) and for `contents/{path}?ref={sha}` (a per-sha file map `w.filesAt`, default empty → 404) and for `commits/{sha}` (a `w.commitParents` map) so every existing route answers as before; make the three calls in `tools/engine-identity-proof.js` in the pull-request group; add the three exports to `PULLS_CALLS`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/pulls.test.js tests/bin-lib/engine/call-permissions.test.js tests/engine-identity-proof.test.js tests/bin-lib/engine/loop.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — the six files · `"Add the open pull request and file-at-commit reads — calls for #7030"`

### Task 3: The comment and reply texts

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/setting-pr.js` (texts and helpers only in this task)
- Test: `tests/bin-lib/engine/setting-pr.test.js`

**Interfaces:**
- Produces (exported):
  - `WIDER_KEY = 'engine-takes-wider'`, `COUNT_OF = 30`, `COUNT_DAYS = 28`
  - `flatOrNull(text: string|null) -> object|null` (null text → `{}`; a bad line → null; else `parseFlatLines(text)`)
  - `lineOn(flat) -> boolean` (`undefined` or `null` → false)
  - `beforeMarker(slug, pr)` → `<!-- engine-setting-pr {name}#{pr} before -->`; `afterMarker(slug, pr)` → `... after -->` (`{name}` = the part of the slug after `/`)
  - `ago(fromIso, nowMs) -> string`: under 60 min `'{m} min'`, under 48 h `'{h} h'`, else `'{d} days'` (floors)
  - `beforeText(f) -> string` with `f = { slug, pr, direction: 'on'|'off', release, stamp: { verdict, runs: [{passes, of}] }, door: { total, engine, guarded, session: [[reason, n]], noKeyFiles, waits, unread }, claims: { last: {claimedAt}|null, current, older, lastOlder: {claimedAt, issue}|null }, count: { markedAt, merged }|null, nowMs }` — the text ends with the before marker as its last line.
  - `afterText({ slug, pr, direction, missing: string[], mergedAt }) -> string` — ends with the after marker.
  - `publish(text, scrub) -> string` — the Global Constraints chain.

**Exact copy** (rendered for the AC example; `{…}` are the fields):

```
This pull request switches the wider route {on|off} in {slug}: medium items, parts of an order,
and the door's new reasons.
{stamp line}
The door over this repository's {total} granted, ready medium items, as they are today:
  the engine's          41 · of those, 28 name a guarded path and will stop at Merge for you
  the session lane's     3 · a scored file 2 · a path no worker may write 1
  name no key files      7 · the engine's, and the plan names their files
  wait or are claimed    {n}                      ← only when waits > 0, no tail
{unread} of these items could not be read and are not counted above.   ← only when unread > 0
The session lane last claimed an item here {ago} ago.   | The session lane has not claimed an item here in the last 7 days.
Who pulled this repository's queue in the last 7 days, by the plugin release written on each claim:
  this engine's release, {release}, or later    41 claims
  an older release                             3 claims · the last {ago} ago ({YYYY-MM-DD}, on #{issue})
A session on a release older than the engine's still takes medium items, and leaves given-back items with no lane.
Update it before you merge. A claim names no account or machine. When the last older claim is from before
your last update, no older session is left.
The count since your mark of {YYYY-MM-DD} is open, at {merged} of 30 merged items; it closes at 30 or on {YYYY-MM-DD}.
Merged now, the medium items and parts the engine builds enter that count.
<!-- engine-setting-pr {name}#{pr} before -->
```

- Door rows: `'  ' + label.padEnd(20) + String(n).padStart(4)` then the tail (` · …`); session reasons ordered by count descending, then by `door.REASONS` order, worded by `door.REASON_WORDS`; a session row with 0 has no tail.
- Release rows: `w` = length of `this engine's release, {release}, or later`; `'  ' + label.padEnd(w) + String(n).padStart(6) + ' ' + (n === 1 ? 'claim' : 'claims')`; the older row's tail only when `older > 0`.
- Stamp line: verdict `'met'` → `The medium route of plugin {release} met its bar ({passes joined ' and '} of {of of the last run}, {runs.length} runs kept), so medium items go to the engine.`; verdict `'none'` or null → `The medium route of plugin {release} has no stamp, so medium items stay with the session lane.`; any other → `The medium route of plugin {release} is under its bar ({…same…}), so medium items stay with the session lane.` (`1 run kept` singular).
- Off form (Decided by the user at plan review, Reading A): the stamp line is `Once this merges, medium items stay with the session lane, whatever the stamp of plugin {release} says.` whatever the verdict; the door block and the claims block are printed as in the on form (the door computed with the head's line off).
- The three warning lines only when `direction === 'on'` and `older > 0`; the two count lines only when `direction === 'on'` and `count` is non-null and open.
- After reply: on, every other repository on: `The wider route is on in {slug} from this merge: medium items and parts of an order.` / `The measure's four weeks run from this merge, {mergedAt date}.`; on, some missing: line 1, then `The measure's four weeks have not started. They run from the same merge in {missing: 'a', 'a and b', 'a, b and c'}.` / `Medium items the engine merges here until then count toward the measure's 20.`; off: `The wider route is off in {slug} from this merge: the engine finishes the items it holds and takes no new medium item or part.` Each reply's last line is its marker.

- [ ] **Step 1: Write failing tests** — (a) the AC example (slug `thn-inc/claude-tweaks`, pr 7200, release `6.201.0`, runs `[{passes:10,of:12},{passes:9,of:12}]`, door `{ total:51, engine:41, guarded:28, session:[['scored-file',2],['no-write-path',1]], noKeyFiles:7, waits:0, unread:0 }`, last claim 3 h before now, current 41, older 3, lastOlder 5 days before now on #5288, nowMs at 2027-01-04T12:00:00Z so the date reads 2026-12-30, count null) equals the spec's block byte for byte plus the marker line; (b) count `{ markedAt: '2026-12-12T09:00:00Z', merged: 22 }` adds exactly the two storyboard lines, and merged 30, or nowMs 28 days after markedAt, leaves them out with every other line unchanged; (c) older 0 → `an older release` row reads `0 claims` with no tail and no warning lines; (d) unread 2, total 51, rows summing 49 → the unread line follows the door block; (e) stamp under bar and absent forms; (f) off form: its first line, the off stamp line for a met stamp, the door and claims blocks present, and no warning/count lines; (g) the three `afterText` forms, the second with `2027-01-12`; (h) `flatOrNull`: null → `{}`, `'engine-takes-wider: on'` → on, `'not yaml at all'` → null, indented and comment lines are fine; `lineOn` false for `'On'`, `'yes'`, absent, and for `lineOn(undefined)`; (i) `publish` turns `'fixes #12'` into its neutralized form, `@someone` into `@​someone`, and scrubs a planted engine-folder path.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/setting-pr.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the exports in `setting-pr.js` (header comment: what the module reads and writes, and that it never merges or runs anything from a head).
- [ ] **Step 4: Run** the test file — Expected: PASS.
- [ ] **Step 5: Commit** — `"Add the setting pull request texts — comment and reply for #7030"`

### Task 4: The pass

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/setting-pr.js` (add the pass and the state file)
- Test: `tests/bin-lib/engine/setting-pr.test.js`

**Interfaces:**
- Consumes: Task 1 `sessionClaims`; Task 2 `openPulls` (`baseSha`, `headSha`), `fileAtCommit`, `commitParent`, `pull` (`mergedAt`, `mergeCommit`); Task 3 texts; `pulls.pullFiles`, `pulls.comments`, `pulls.postComment`, `pulls.engineMatcher`; `issues.listOpenIssues`; `door.gatherDoor`, `door.verdict`, `door.readSetting`, `door.cachedFiles`; `paths.matchesAny`, `paths.readRepositories`; `stamps.routeVerdict`; `release.loadRelease`; `measure.markOf`, `measure.countSince`; `report.readEvents`, `report.itemFacts`, `report.isLand`; `files.engineVersion`, `files.readText`, `files.writeJsonAtomic`; `isOlderRelease`.
- Produces: `settingPrPass({ github, slug, dir, now, doorWho, say, scrub, memo, repos }) -> void` — `say(line)` prints (the caller scrubs for the terminal), `scrub` is the event scrubber for posted text, `memo` is a Map the caller keeps across cycles, `repos` defaults to `paths.readRepositories(dir)`. `readState(dir)` / `writeState(dir, state)` over `setting-prs.json` = `{ v: 1, prs: [{ repo, pr, direction, commentedAt, replied }] }` (missing, unparseable, or `v` ≠ 1 → no rows).

**The pass, in order** (one cycle, one repository):
1. `openPulls`. For each open PR not in state for this repo: skip when `memo` holds `{slug}#{n}` with this `headSha` and this `baseSha` as quiet (a moved base or head reads it again). `pullFiles`; no `.claude-tweaks/policy.yml` path → quiet. Read the file at `baseSha` and `headSha` (both on `slug`), `flatOrNull` each. Head null → `say` once per head sha `{slug}#{n}: the settings file at the pull request's head does not parse; read again next cycle` and do not memo it quiet. `lineOn(base) === lineOn(head)` → quiet.
2. Otherwise direction = head on ? `'on'` : `'off'`. Read the PR's comments; an engine comment (engineMatcher) whose last non-empty line is the before marker → write the state row, post nothing. Else gather (below), `postComment(github, slug, n, publish(beforeText(f), scrub))`, then write the state row.
3. Gather: `release = files.engineVersion()`; `rel = who.release ?? loadRelease({ process: who.process })` with `who = doorWho()`; `stamp = routeVerdict(rel.stamps, rel.bar, 'medium')`; items = `listOpenIssues(github, slug, { labels: ['ready'] })` filtered to `parent === null && subIssues === 0`, labelled `size:medium` and `auto:build`; `total` = their count. Per item `gatherDoor({ github: cachedFiles(github), slug, number, permissions, host: who.host, machine: who.machine, now, issue: undefined, policy: head, release: rel })` then `verdict(out.facts, rel)`; a `GithubError` or `DoorSetupError` → `unread += 1`. Engine verdict with empty `facts.keyFiles` → `noKeyFiles`; other engine verdict → `engine`, and `guarded` when some key file `matchesAny(f, out.card.guarded)`; session → by reason; waits or outside → `waits`. Claims: `sessionClaims(github, slug, { since: now - 7 days })`; `last` = newest `claimedAt`; `older` = `isOlderRelease(c.release, release)`; a failed claims read → the pass's failure line and no comment this cycle. Count: `report.readEvents(readText(dir/events.jsonl) ?? '', { process: who.process })`, `markOf(read.events, slug)`, `countSince({ facts: itemFacts(read.events), repo: slug, mark, isLand })`; `count = mark === null ? null : { markedAt: mark.markedAt, merged: countSince(...).merged }`; a read fault there (a throw) → count null (the comment is still posted).
4. Rows in state for this repo with `replied: false` and the PR not in the open list: `pull`. Closed unmerged → drop the row. Merged: target = `direction === 'on'`; reply only when `lineOn(flatOrNull(file at mergeCommit)) === target` and `lineOn(flatOrNull(file at commitParent(mergeCommit))) !== target` (the merge commit's first parent, never the pull's `base.sha`) (else mark replied with nothing posted). The after marker already among the engine's comments → mark replied. Else `missing` = every other repo of `repos` whose `door.readSetting(github, other)` has `settingUnread` or whose `.flat` is not `lineOn` (unread counts as missing); post `publish(afterText(...), scrub)` with `mergedAt`; mark replied.
5. Any `GithubError` outside the per-item door reads ends the pass with one `say` line `{slug}: the settings pull requests could not be read ({detail}); tried again next cycle`; a `NoCredentialError` is rethrown.

Proof(auth): the pass's only write call is `'comment on an issue'`; a test records every call name the pass makes over a full before-and-after run on the fake and asserts each is a `CALL_PERMISSIONS` key whose level is `read` except exactly `'comment on an issue'`, and that no call path names the fork's repository.

- [ ] **Step 1: Write failing tests** over a small fake client (an `api(args, call)` stub dispatching on the path, recording `call` names and posted bodies), each using a temp engine dir: (1) AC1 fixture (51 items; door outcomes injected by labelling the fake issues and cards, or by a `deps.gather` seam `(args) -> { facts, card }` defaulting to `gatherDoor` — prefer the seam) posts exactly the Task 3 AC text once; (2) a second pass posts nothing; a new head sha with changed counts posts nothing; (3) head file `'garbage line'` → no comment, one say line, same line not said again on the next pass, read again; (4) PR changing policy.yml without the line → no comment, and the second pass makes no files read (memo); (5) a fork PR (head repo another slug) gets the comment and no call path names the fork; (6) policy.yml created at head, and deleted at head with base on → on and off comments; (7) the line's addition reverted before merge (state row on, merge commit file without it) → no reply; (7b) main gained the line through another PR between this PR's last sync and its merge (merge commit and its first parent both on) → no reply, while `base.sha` alone would have said reply; (7c) a quiet PR whose base sha moves so the line now changes → commented on the next pass; (8) merged with the other repository's main on → second form; absent → first form naming it; (9) off PR merged → the off reply; (10) restart: fresh `memo`, same dir → reply posted once; (11) closed unmerged → row dropped, nothing posted; (12) comment posted then state write skipped (simulate by deleting the file) → next pass finds the marker, posts nothing, writes the row; (13) door unread for 2 of 51 → the unread line, comment still posted; (14) count mark fixture: an `events.jsonl` with a `decided` count-mark event `{ kind: 'decided', repo, item: null, decision: 'set', setting: 'count-mark', value: 'here', markedAt: '2026-12-12T09:00:00Z', settingsComment: 55 }` plus 22 merged loop items → the two lines present; value `'gone'` → absent; (15) the Proof(auth) call-name test; (16) open PR list on two pages.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/setting-pr.test.js` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement** `settingPrPass`, `readState`, `writeState` as above.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/setting-pr.test.js tests/bin-lib/engine/call-permissions.test.js` — Expected: PASS (the call scan reads `setting-pr.js` too: every call name is a literal).
- [ ] **Step 5: Commit** — `"Add the setting pull request pass — the engine comments before and replies after #7030"`

### Task 5: Wire the loop and document it

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (after the hourly orders look block in `runLoop`)
- Modify: `docs/engine-setup.md` (new section after "## Switching the loop on")
- Modify: `docs/engine-files.md` (a `setting-prs.json` row)
- Modify: `docs/plugin-structure.md` (setting-pr.js and claim-history.js in the engine lib list)
- Test: `tests/bin-lib/engine/loop.test.js`, `tests/bin-lib/engine/engine-setup-doc.test.js`

**Interfaces:**
- Consumes: `settingPrPass` (Task 4).
- Loop seam: `deps.settingPrPass || settingPr.settingPrPass`, called for each `repo` of `list.repos` with neither `list.notes.has(repo)` nor `!mayTake(repo)` (the orders look's guard), with `{ github, slug: repo, dir, now: deps.now, doorWho, say: (l) => out(collapse(sayScrub(l), 300)), scrub: eventScrub, memo: settingPrMemo }`; `settingPrMemo` is one Map made before the cycle loop. A thrown `GithubError` prints `{repo}: the settings pull requests could not be read ({detail}); tried again next cycle` through `sayScrub`; a `NoCredentialError` goes to `tokenGate.refused` as the settings upkeep's catch does; anything else is rethrown.

- [ ] **Step 1: Write failing tests** in `loop.test.js` beside the orders-look tests: the seam is called once per cycle per eligible repository with the same `memo` object each cycle; not called for a repository with a note; a `GithubError` from it prints the line and the cycle goes on. In `engine-setup-doc.test.js`: the doc has a heading `## The comment on a settings pull request` naming `engine-takes-wider` and `setting-prs.json`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/engine-setup-doc.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the loop call and the docs: engine-setup.md's section says what the engine posts (the before comment's parts, once; the after reply's two forms and the removal form), that it reads only and never merges, that with no engine running there is no comment, that a fork's head is read on the base repository, and that the token needs no permission beyond the six. Doc text names no person, account or machine (the doc test's scan).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/setting-pr.test.js` and `git grep -n "setting-pr.js" -- docs/plugin-structure.md` (1+ hit) — Expected: PASS.
- [ ] **Step 5: Commit** — `"Run the setting pull request pass in the loop — docs for #7030"`
