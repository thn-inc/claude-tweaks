# Engine status shows what waits for a pull — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `engine status` lists, per repository, what waits for the session lane's next pull (count, the oldest with its reason and age, the last session claim and its release against the engine's), plus a one-line summary inside the "not with the engine" block.

**Architecture:** The door already finds the session lane's items (`status.js` `doorRows`). Task 1 widens the door's reader so each item also carries its label events and its given-back comment's time. Task 2 adds `claim-history.js`, which reads session claims from the `claims-registry` branch history. Task 3 adds `pull-wait.js`: the item's "since", the oldest item, and the exact block and summary text, all as pure functions over the read facts, plus `lastSessionClaim`. Task 4 wires these into `statusLines`. Task 5 documents it.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's injected `github.api(args, call)` client, and the fake world `tests/bin-lib/engine/engine-world.js`.

**Spec:** `.claude-tweaks/pipelines/2026-12-13T183439-spec-7028/work/7028-spec.md` (record #7028). Design: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md`, walk "0. Before it is switched on" ("The first day, and the way back") and walk "3a. The door" (the "not with the engine" block).

## Global Constraints

- `engine status` never waits and never writes (its header comment): the new reads take no lock, create no file, and use only calls already in `CALL_PERMISSIONS` with `contents: read` (`'read the claims branch'` for the commits list, `'read the claim'` for a claim file read at a commit). No new table row, so the identity proof's roster is unchanged.
- Releases are compared only with the engine's own release (`files.engineVersion()`), never a fixed one, and never a release of another repository. A claim with no release counts as older. `compareVersions` (`plugin/bin/lib/changelog.js`) is called only on two `X.Y.Z` values. `claims.isOlderRelease(claimed, own)` in `plugin/bin/lib/issues/claims.js` already implements "missing counts as older", so use it when the engine's release is `X.Y.Z`. When the engine's own release is not `X.Y.Z` (`plugin-version.isReleaseVersion` false), compare nothing: print the claim's release with no comparison, and leave out the older-release sentence.
- A claim names no account or machine. The block never prints a claim's `host`, `sessionId` or `machine`.
- The window is 7 days (`7 * 24 * 3600 * 1000` ms before `now`).
- Ages use `accept.ageText(ms)` ("26 h", "31 h", "N min", "N days"). The lead column is `"  waits for the session lane's next pull".padEnd(45)`. 45 is `COUNT_LEAD.length` in status.js (measured: both are 45).
- Shared files: sibling parts of order #6997 also change `status.js` and `docs/engine-setup.md`. Before the merge, bring the branch up to date with main and keep both parts' additions. When a test or doc pins a count or a whole listing, take main's value and add this part's.
- **Governing skill `engine-github-call-naming`, quoted:** "**The name as a string literal at the call site.** `github.api(args, 'read a pull request')`, `pulls.must(github, what, args, 'read a pull request')` ... a call passes only when one top-level argument is a literal the table holds. A name held in a variable is an offender." "**The fake world answers it.** `tests/bin-lib/engine/engine-world.js`'s `makeGithub` serves the engine's calls in tests; a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged."
- **Governing skill `engine-label-reads`, quoted:** "`ready` is not a grant: its presence is the fact. But any `lib/engine/*.js` whose raw text holds `LABELS.READY` (comments included), even only to list issues, is a hit of `tests/ready-gate-callers-conformance.test.js`'s grep, and that file's `READY_PATH_ROSTER` must classify it ... The check runs both ways." Also: "Hand it the `events` already read through `pulls.issueEvents`, and `buildGrant` the same `events`, so one read serves the grant and the other label."
- **Governing skill `parse-signal-discipline`:** a commit whose message is not a claim message is "doesn't apply" (it is not read). A claim blob that does not parse is skipped by the spec's own rule. A failed read is never folded into either: it throws `GithubError`, and the block says "could not be read".
- **`engine-output-path-scrubbing`** does not apply: the new lines carry repository slugs, issue numbers, ages and releases, never a path of this machine.
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."

Scope-keyword hits that change nothing here: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md` (the design), `docs/superpowers/plans/2026-12-12-door-as-one-function.md` and `docs/superpowers/plans/2026-12-12-give-back-act.md` (finished plans, kept as history), `plugin/bin/lib/engine/admit.js` (a `gatherDoor` caller whose suite Task 1 runs). The journeys and `docs/plugin-structure.md` are Task 5's reads.

Scope keywords: not with the engine, givenBackLines, readGivenBackComment, gatherDoor

## Review Focus

1. **Real claims volume:** `claims-registry` held 216 commits (108 claim messages) in the 7 days before 2026-12-13. The spec's Technical Approach picks "the newest session claim by `claimedAt`" and its Gotchas price the read at "one paginated commits list plus one read per claim written in the 7 days", so status reads every claim in the window and picks the newest `claimedAt` (plan review, cross-task row: commit order and `claimedAt` order can disagree under clock skew or a retried commit; Task 3 test "the newest claimedAt wins over commit order"). The claims are read only for a repository where at least one item waits.
2. **Engine claims interleaved with session claims:** the newest commits may be the engine's own claims (`Claim #N for <engine run id>`). They are read, classified as the engine's by run id, and skipped. Test: Task 2 "an engine claim is not a session claim".
3. **Release and tombstone commits** (`Release claim on issue #N`, `Release #N for …`, `Release claim issue-N.json — …`) are never read. Test: Task 2 "release commits are not read".
4. **An engine whose own release is not X.Y.Z** (a dev build) must not throw out of `compareVersions`. Test: Task 3 "AC2.1 variant: an engine release that is not X.Y.Z compares nothing".
5. **A claims read failure with items waiting:** the summary line keeps the count and the oldest and ends `· the last session claim here could not be read`; the full block keeps its heading and every line under it becomes `  (could not be read: …)`; the exit code is 1. Test: Task 4 "AC9.1".

## Plan review decisions

The plan review (Common Step 1.6) asked two needs-human questions. The orchestrating session of order #6997 answered them for hub item 1496; the answers are final:

1. **Reading A (AC9):** when `engine status` cannot read the claims, every line under the pull block's heading becomes `  (could not be read: {reason})`, as it does when the issues cannot be read. Not taken: keeping the count and oldest line and replacing only the claim and closing lines.
2. **Reading A (AC8/AC9):** when the claims cannot be read, the "not with the engine" summary line keeps the count and the oldest and ends `· the last session claim here could not be read`. Not taken: the whole summary line becoming `(could not be read: {reason})`.

The same review's other rows are applied below: the last session claim is the newest by `claimedAt` over every claim read (Technical Approach), a claim whose `claimedAt` does not parse is not ranked, Task 3 carries `Review risk: high`, and `givenBackAt` feeds "since" only for a `given-back` item (AC7).

---

### Task 1: The door's reader hands status the label events and the given-back comment's time

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/door.js` (`readGivenBackComment`, `gatherDoor`'s `out`)
- Test: `tests/bin-lib/engine/door.test.js`
- Read, run unchanged: `tests/bin-lib/dispatch/door-github.test.js`, `tests/bin-lib/engine/admit.test.js` (the other `gatherDoor` callers: `plugin/bin/lib/dispatch/door-github.js`, `plugin/bin/lib/engine/admit.js`). The return-shape widening is additive. `grep -n "givenBack" tests/bin-lib/engine/door.test.js` shows the existing tests read `f.givenBack.id` or compare `f.givenBack` to `null`, never the whole object, so none goes stale.

**Interfaces:**
- Produces: `readGivenBackComment(github, slug, number)` → `{ id, body, at } | null`. `at` is the comment's `createdAt` (an ISO string or null), so `facts.givenBack.at` exists. `gatherDoor(...)` → its existing object plus `events`: the `pulls.issueEvents` rows it read, or `null` when the issue was not in line (no read).

- [ ] **Step 1: Write the failing tests** in `door.test.js` beside the given-back tests (~line 400), reusing that block's `world`/`note`/`GB`/`read` helpers:
  - `test('gatherDoor hands back the events it read, and null for an issue not in line', …)`: for an in-line issue, `gatherDoor(...).events` is an array that deep-equals the world's events for it, and the call makes exactly one `/events` read. For a not-ready issue it is `null` and no `/events` read is made.
  - `test('a given-back comment carries its posting time', …)`: `read(note(world(), GB())).givenBack.at` strictly equals the comment's `created_at` as the world serves it.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/bin-lib/engine/door.test.js`. Expected: FAIL (`events` undefined; `at` undefined).
- [ ] **Step 3: Implement.** In `readGivenBackComment`, keep `at: c.createdAt` on `found`. In `gatherDoor`, hoist `events` (null when `!inLine`) and add it to `out`. Change nothing else.
- [ ] **Step 4: Run them and see them pass,** and run the other callers' suites. Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/dispatch/door-github.test.js tests/bin-lib/engine/admit.test.js`. Expected: PASS, 0 failures.
- [ ] **Step 5: Commit** `door.js` and `door.test.js`: "Give the door's reader the label events and the given-back comment's time — #7028".

### Task 2: Session claims from the claims branch's history

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/claim-history.js`
- Create: `tests/bin-lib/engine/claim-history.test.js`
- Modify: `tests/bin-lib/engine/engine-world.js` (claim commits, and two routes)

**Interfaces:**
- Consumes: `claim.ENGINE_RUN_ID`, `claim.GithubError`, `claim.checkSlug` (`./claim`); `CLAIMS_BRANCH`, `claimFilePath`, `claimRelease` (`../issues/claims`); `pulls.must`, `pulls.json` (`./pulls`, both exported).
- Produces: `sessionClaims(github, slug, { since })` → `[{ issue: number, runId: string | null, claimedAt: string | null, release: string | null, commit: string }]`, newest commit first, session claims only, every claim commit in the window read. `since` is an ISO string. Throws `GithubError` on a failed list or claim read. Also export `CLAIM_MESSAGE = /^Claim (?:issue )?#(\d+)\b/`.

Reads (both run once against thn-inc/claude-tweaks on 2026-12-13, read-only. The list returned 216 lines of `{"date":…,"message":"Claim issue #7018","sha":"615c20de…"}`. The claim read returned `{"content":"{\n  \"runId\": \"2026-12-13T183436-spec-7018\", …, \"release\": \"6.197.0\"\n}","sha":"544148c8…"}`):
1. List: `pulls.must(github, what, [`repos/${slug}/commits?sha=${CLAIMS_BRANCH}&since=${encodeURIComponent(since)}&per_page=100`, '--paginate', '-q', '.[] | {sha: .sha, message: .commit.message, date: .commit.committer.date}'], 'read the claims branch')`. Its lines go through the same one-JSON-per-line split `pulls.js` uses.
2. Per commit whose `message` matches `CLAIM_MESSAGE` (any other message, such as a release, is not read): `pulls.must(github, what, [`repos/${slug}/contents/${claimFilePath(n)}?ref=${sha}`, '-q', '{content: (.content | @base64d), sha: .sha}'], 'read the claim')`, then `pulls.json`. Parse `content` as JSON. If it does not parse, is not an object, or is a tombstone (`released: true`), skip it. If its `runId` matches `ENGINE_RUN_ID`, it is the engine's: skip it. Otherwise (any other `runId`, or none) it is a session claim, with `release: claimRelease(content)`. The call names are literals at the call site, as quoted in Global Constraints.

Engine-world (the default behaviour of every other test stays the same): on each successful claims PUT, also push `{ sha, message: fields.message, date: <the world's now as ISO>, path, content }` to `w.claimCommits` (initialised `[]` in the world object). Add a GET route for `repos/o/n/commits?sha=claims-registry…` that answers `w.claimCommits` newest first, filtered by `since`, one `{sha, message, date}` JSON per line (the fake ignores `-q` and answers the projected shape, as its other routes do). Make the existing `contents/claims/issue-N.json` GET route answer a `?ref=` naming a commit sha from that commit's content (404 for an unknown sha), and keep `?ref=claims-registry` (and no ref) answering the current blob. Add `w.claimCommitsDown` (the list answers `gh: Server Error (HTTP 502)`) for failure tests.

- [ ] **Step 1: Write the failing tests** in `claim-history.test.js` against a small fake `{ api(args, call) }` that records `[args, call]` (no engine-world needed):
  - `'five claims cost six reads: one list and one read per claim'`: 5 session claim commits (`Claim issue #N`) → `calls.length === 6`. Calls[0]'s name is `'read the claims branch'` and the rest are `'read the claim'`. The result is 5 entries, newest first.
  - `'release commits are not read'`: commits `Release claim on issue #1`, `Release #2 for 2026-12-01T100000-engine-2` and `Release claim issue-3.json — issue-closed`, plus one `Claim issue #4` → 2 calls, and a result of `[#4]`.
  - `'an engine claim is not a session claim; a blob with no runId or any other runId is'`: `runId: '2026-12-01T100000-engine-9'` is excluded. A `runId: '2026-12-01T100000-spec-8'` and a blob without `runId` are included.
  - `'a blob that does not parse and a tombstone are skipped'`.
  - `'the release is read with claimRelease: X.Y.Z or null'`: `release: '6.199.0'` → `'6.199.0'`. `release: 'dev'` and an absent release → `null`.
  - `'a failed list or claim read throws GithubError'`: `{ failure: null, status: 502 }` on the list, and separately on a claim read.
  - `'the list asks for the branch and the window'`: calls[0][0][0] contains `sha=claims-registry` and `since=` + `encodeURIComponent(since)`.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/bin-lib/engine/claim-history.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `claim-history.js`, with a header comment naming the reads and the cost (one list, plus one read per claim commit in the window), and add the engine-world changes.
- [ ] **Step 4: Run them and see them pass,** plus the call-name scan and the identity proof's fake-world test. Run: `node --test tests/bin-lib/engine/claim-history.test.js tests/bin-lib/engine/call-permissions.test.js tests/engine-identity-proof.test.js tests/bin-lib/engine/claim.test.js`. Expected: PASS, 0 failures.
- [ ] **Step 5: Commit**: "Read session claims from the claims branch's history — #7028".

### Task 3: What waits for a pull, and its lines

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/pull-wait.js`
- Create: `tests/bin-lib/engine/pull-wait.test.js`
- Modify: `tests/ready-gate-callers-conformance.test.js` (a `READY_PATH_ROSTER` row for `bin/lib/engine/pull-wait.js`: `'not a ready path: reads when the ready label was last put on (engine status)'`)

**Interfaces:**
- Consumes: Task 1's `events` and `facts.givenBack.at`, and `gatherDoor`'s `grant.at`. Task 2's `sessionClaims`. `door.REASON_WORDS`, `readGivenBack` (`./given-back-marker`), `ageText` (`./accept`), `isReleaseVersion` (`../plugin-version`), `isOlderRelease` (`../issues/claims`), `LABELS` (`../issues/record-vocabulary`), `files.msOf`.
- Produces:
  - `sinceOf({ events, grantedAt, givenBackAt })` → ISO string | null. The latest of: the newest `labeled` event of `LABELS.READY` in `events` (any actor), `grantedAt`, and `givenBackAt`. Null and unparseable values are ignored.
  - `oldestOf(items)` → the item with the smallest `since`. Of two with the same since, the lower `number` wins. An item with `since === null` sorts after every dated one. Items are `{ number, reason, givenBack?, since }`, `doorRows`' item shape plus `since`.
  - `reasonText(item)` → `'given back at Plan'` / `'given back at Build'` when `reason === 'given-back'` and `readGivenBack(item.givenBack)` reads (its `.station`), `'given back'` when it does not read, and otherwise `door.REASON_WORDS[item.reason]`.
  - `lastSessionClaim(github, slug, { now })` → `{ issue, claimedAt, release } | null`: of `sessionClaims(github, slug, { since: <now − 7 days, ISO> })`, the claim with the newest `claimedAt` (spec Technical Approach). A claim whose `claimedAt` does not parse as a date (not a string, or `Date.parse` gives NaN) is not ranked; of two with the same `claimedAt`, the newer commit (earlier in the list) wins. Null when no claim is ranked. It throws what `sessionClaims` throws.
  - `blockLines({ repo, items, last, engineRelease, now })` → string[], the full block. `last` is `lastSessionClaim`'s value, or `{ error }` when it could not be read.
  - `summaryLine({ items, last, now })` → one string, the line for the "not with the engine" block.
  - `LEAD = "  waits for the session lane's next pull".padEnd(45)`, `HEADING = "waits for the session lane's next pull"`.

Exact text (from the spec's ACs; `{age}` is `ageText(now − since)`, `{cage}` is `ageText(now − claimedAt)`):
- No item: `[`${HEADING} · ${repo}   none`]` (one line, three spaces).
- Otherwise: line 1 `${HEADING} · ${repo}`, then line 2 `  {n} item(s) · the oldest: #{N}, {reasonText}, {age} ago`. The word is "item" for 1 and "items" otherwise. When the oldest has `since === null`, `, {age} ago` is left out.
- Line 3 and the end:
  - `last === null`: `  no session has claimed an item here in the last 7 days`, then `  The engine starts no session: a pull is yours to start, or your routine's.`
  - `last.error`: every line under the heading, line 2 included, becomes the one line `  (could not be read: {error})`, so the block is `[`${HEADING} · ${repo}`, `  (could not be read: ${error})`]` (plan review decision 1, AC9).
  - Older (engine release X.Y.Z and `isOlderRelease(last.release, engineRelease)`): `  the session lane last claimed an item here {cage} ago: #{issue}, from {plugin X | no recorded release}, older than this engine's {engineRelease}`, then `  A session on that release leaves these. The engine starts no session: a pull is yours to start, or your routine's.`
  - Not older, or an engine release that is not X.Y.Z: `  the session lane last claimed an item here {cage} ago: #{issue}, from {plugin X | no recorded release}`, then `  The engine starts no session: a pull is yours to start, or your routine's.`
- Summary: `${LEAD}none`; `${LEAD}{n} · the oldest #{N}, {age} · the last session claim here {cage} ago`; `… · no session claim here in the last 7 days`; and with `last.error`, `… · the last session claim here could not be read`. It never names a release.

- [ ] **Step 1: Write the failing tests** in `pull-wait.test.js` (pure; `now = '2026-12-13T12:00:00Z'`, engine `'6.201.0'`):
  - `'AC1.1: three items, one given back at Plan 26 h ago, the last session claim 31 h ago from 6.199.0'`: `blockLines` deep-equals the four storyboard lines verbatim (repo `thn-inc/claude-tweaks`, #5302 given back with a body from `give-back.givenBackComment({ where: 'plan', need: 'network', … })`, two `screen-path` items older-numbered or newer-dated, and `last = { issue: 5288, claimedAt: now − 31 h, release: '6.199.0' }`).
  - `'AC2.1: a claim from the engine\'s own release or a later one names it with no comparison, and the block ends with its last sentence only'`: run with `'6.201.0'` and with `'6.202.0'`.
  - `'AC2.1 variant: an engine release that is not X.Y.Z compares nothing'`: `engineRelease: 'dev'` → line 3 has no "older than", and nothing throws.
  - `'AC3.1: a claim with no release reads "from no recorded release, older than this engine\'s 6.201.0"'`.
  - `'AC4.1: no session claim in 7 days: the third line, and no older-release sentence'`.
  - `'AC5.1: no item: one line ending in "   none"'`.
  - `'AC6.1: the summary line as walk 3a draws it'`: `"  waits for the session lane's next pull     3 · the oldest #5302, 26 h · the last session claim here 31 h ago"`.
  - `'AC8.1: the summary with no item reads none'`, `'AC8.2: items and no claim end "· no session claim here in the last 7 days"'`, `'AC8.3: the summary never names a release'` (an older claim's summary has no `6.199.0` and no `plugin`).
  - `'AC7.1: since is the latest of the ready put-on, the grant and the give-back comment'`: three cases, each making a different source the latest. The ready `unlabeled` events and other labels are ignored.
  - `'the oldest: a tie on since goes to the lower issue number'`, and `'an item whose given-back comment no longer reads is "given back"'`.
  - `'the newest claimedAt wins over commit order'`: a fake `github` returns 3 session claim commits whose newest commit carries the oldest `claimedAt`, and a fourth whose `claimedAt` is `'not a date'`. The result is the claim with the newest parseable `claimedAt`, the call count is 5 (one list, four claims), and the list URL's `since` is `now − 7 days`. With only the undated claim, the result is `null`.
  - `'AC9 (plan review decision 1): a claims read failure leaves the heading and one could-not-be-read line'`: `blockLines` with items and `last = { error: 'gh: Server Error (HTTP 502)' }` deep-equals `['waits for the session lane\'s next pull · thn-inc/claude-tweaks', '  (could not be read: gh: Server Error (HTTP 502))']`.
  - `'AC9 (plan review decision 2): the summary with a claims failure keeps the count and the oldest'`: `summaryLine` ends `· the last session claim here could not be read` and still carries `3 · the oldest #5302, 26 h`.
- [ ] **Step 2: Run and see them fail.** Run: `node --test tests/bin-lib/engine/pull-wait.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `pull-wait.js`** (the functions above, and a header comment). Add the roster row.
- [ ] **Step 4: Run and see them pass.** Run: `node --test tests/bin-lib/engine/pull-wait.test.js tests/ready-gate-callers-conformance.test.js`. Expected: PASS, 0 failures.
- [ ] **Step 5: Commit**: "Say what waits for the session lane's next pull — #7028".

### Task 4: The block in `engine status`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/status.js` (`doorRows` items gain `since`; `statusLines` prints the summary line and the block)
- Test: `tests/bin-lib/engine/status.test.js`

**Interfaces:**
- Consumes: Task 1 (`got.events`, `got.grant.at`, `got.facts.givenBack.at`) and Task 3 (`sinceOf`, `lastSessionClaim`, `blockLines`, `summaryLine`).
- Produces: `doorRows` items `{ number, reason, givenBack, since }`.

Wiring:
1. In `doorRows`, a session item adds `since: sinceOf({ events: got.events, grantedAt: got.grant.at, givenBackAt: v.reason === 'given-back' && got.facts.givenBack ? got.facts.givenBack.at : null })` (AC7: the comment's time counts "for a given-back item" only).
2. In `statusLines`, for each door block with no `error` and with `items.length > 0`, read `last` with `lastSessionClaim(github, b.repo, { now })` and catch a `READ_FAULTS` error as `{ error: collapse(err.message, 200) }`, setting `code = 1`. With no items, read no claims and use `last = null`.
3. The "not with the engine" block becomes `[...doorCountLines, ...givenBackLines, summaryLine(...), ...(more ? [MORE_LINE] : [])]`. Then push `''` and `blockLines({ repo, items, last, engineRelease: version(), now })`. For a block whose `doorRows` read failed, the "not with the engine" block is unchanged (no summary line), and the pull block is `[`${HEADING} · ${repo}`, `  (could not be read: ${b.error})`]` (its code is already 1).

- [ ] **Step 1: Write the failing tests** in `status.test.js`'s given-back group (~line 1374), using `givenWorld`, `blockOf` and `gbBody` there, and session claim commits planted in `w.claimCommits` (session `runId`, `claimedAt`, `release`):
  - `'AC1.1 (status): engine status prints the pull block after the not-with-the-engine block'`: one given-back item and one screen-path item, and a session claim 31 h old from `6.0.0` → the block after the blank line deep-equals `pullWait.blockLines(...)`'s storyboard form with `VERSION` as the engine's release, and `code === 0`.
  - `'AC6.1 (status): the not-with-the-engine block ends with the summary line'`.
  - `'AC5.1 (status): no item: the block is one line, and no claim is read'` (no `commits?` call among the recorded calls).
  - `'AC9.1: a claims read that fails prints (could not be read: …) in place of the block\'s lines and exits 1'` (`w.claimCommitsDown = true`): the pull block is its heading plus the one could-not-be-read line, and the summary line ends `· the last session claim here could not be read`. `'AC9.2: nothing is waited for'`: the same call returns synchronously and leaves the engine folder byte-identical (`snapshot` before and after).
  - `'AC9.1: an issues read that fails prints the pull block\'s could-not-be-read line and exits 1'`.
  - `'AC7.1 (status): an item\'s age is its latest of the ready put-on, the grant and the given-back comment'`: one item whose `ready` labeled event is newer than its grant.
- [ ] **Step 2: Run and see them fail.** Run: `node --test tests/bin-lib/engine/status.test.js`. Expected: FAIL in the new tests.
- [ ] **Step 3: Implement the wiring.** Then update every existing expectation that listed a "not with the engine" block. `grep -n "not with the engine" tests/bin-lib/engine/status.test.js` gives 8 sites. Each gains the summary line, then `''` and its pull block (`… · acme/widgets   none` when no item waits). Take each site's value as main has it, and add only these lines.
- [ ] **Step 4: Run and see them pass.** Run: `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/pull-wait.test.js tests/bin-lib/engine/claim-history.test.js`. Expected: PASS, 0 failures.
- [ ] **Step 5: Commit**: "Show what waits for the session lane's next pull in engine status — #7028".

### Task 5: Document it

**Role:** integration

**Files:**
- Modify: `docs/engine-setup.md` (a new `## What waits for the session lane` section, immediately before `## The first day`)
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js`
- Read, change only if they reproduce the "not with the engine" block's full listing: `docs/plugin-structure.md`, `docs/journeys/read-an-item-the-engine-gave-back-7017.md`, `docs/journeys/pause-resume-and-read-the-engine-6388.md` (`grep -n "not with the engine"` in each). A sample that prints the whole block gains the summary line. A sentence that only names the block is unchanged.

**Interfaces:** none.

- [ ] **Step 1: Write the failing test** `'#7028: the setup steps say what engine status shows about the session lane\'s next pull'`: `section(text, '## What waits for the session lane')` includes each of `"waits for the session lane's next pull"`, `'the last 7 days'`, `'claims-registry'`, `'no recorded release'`, `"older than this engine's"`, `'The engine starts no session'`, `'exits 1'`.
- [ ] **Step 2: Run and see it fail.** Run: `node --test tests/bin-lib/engine/engine-setup-doc.test.js`. Expected: FAIL (missing heading).
- [ ] **Step 3: Write the section** in the doc's voice (one or two paragraphs, no person, account or machine, which the doc's scan pins). Cover: what counts as waiting (the door's session-lane items: open, `ready`, granted, unclaimed); since when (the latest of the three times); the oldest and its reason; the last session claim, read from the `claims-registry` branch's history over the last 7 days, and its release against the engine's own, with a claim with no recorded release counting as older; why an older release matters (a session on it leaves given-back and newly refused small items with no lane); that the engine starts no session; that a read that fails says "could not be read" and `engine status` exits 1. Include the storyboard's four-line example block in a fenced block.
- [ ] **Step 4: Run and see it pass.** Run: `node --test tests/bin-lib/engine/engine-setup-doc.test.js`. Expected: PASS.
- [ ] **Step 5: Commit**: "Document the session lane's next pull in the engine setup — #7028".
