# Parts of an order Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Behind the setting line `engine-takes-wider: on`, the door lets a part of an order through once every part that blocks it is merged (a third verdict, waits, until then), hands a part's builder the order's body, and `engine status` shows what waits for what plus a `--order N` view.

**Architecture:** A new module `plugin/bin/lib/engine/order.js` owns the one meaning of "merged" (`mergedState`), an item's blocking references (`blockingRefs`, `waitsOn`) and the order view's GitHub read (`listParts`). `door.js` reads the setting before the blockers and, when `setting.wider` is on, uses `waitsOn` instead of today's open-state `blockers` and stops refusing a part; every caller (admit, the loop's and `engine check`'s candidate lists, `engine status`) reads the door. The order's body travels as a new material kind `order`, cut (never refused) at 4,000 characters.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's injectable `github` client (`api(args, callName)`, `issue`, `fileAtMain`, `for(slug)`).

**Spec:** `.claude-tweaks/pipelines/2026-12-12T194620-spec-7026/work/7026-spec.md` (record #7026; design folder `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/`, storyboard walk 2 and the table "The marks on an issue" in walk 3a).

Scope keywords: part-of-an-order, USAGE_STATUS

## Record corrections this plan settles (the PR body says so)

The record predates Door as one function (#7012, merged as #7038). Where it disagrees with main, this plan takes main and the record's intent, and the record body is corrected to match:

1. **No `build.task` step exists** (it arrives with #7023 One task a visit): the `order` limit (4,000) goes on `build.implement` only.
2. **No `sizeVisit` exists** (#7014): "counted in the visit's size" means `buildInput`'s `sizes.material.order`, which `sizes.total` sums.
3. **`engine status --not-taken` exists**: a misused `--order` prints AC8's line exactly, `usage: engine status [--order N | --order owner/name#N]`; any other misuse prints the whole line, `usage: engine status [--not-taken | --order N | --order owner/name#N]`, so the flag #7012 added stays documented (Planning Decisions).
4. **The rules live in `door.js`**, not `admit.js`; `admit.js` already maps a `waits` verdict to a refusal and needs no logic change for the wait.
5. **`engine status --order` grouping:** only the three drawn headings, always printed in their order (`none` when empty). A part the door leaves out of the line (closed, not `ready`, no grant, claimed) is listed under the lane it would get were it in line, with what holds it after a comma: `#6998 small, merged`, `#7006 medium, not ready` (Planning Decisions).
6. **Where a blocking part is**, beyond the record's list: a blocking issue that is CLOSED without a merge reads `closed without a merged pull request`, and one that is ready, unclaimed and not waiting reads `with no lane yet: ready, not claimed`.
7. **The door's order behind the setting line follows the table**: with the line on, `set-aside` (row 7) and the key-file and length rows (row 8) are read before the size row (row 9), so `not-small` moves to the end; with it absent, main's order stays exactly.
8. **`door.test.js`'s AC3.1 test** (#7012's "with engine-takes-wider on, every fixture keeps its verdict") changes for exactly two fixtures, the part and the blocked item; `admit.test.js`'s expected values stay untouched (AC3.1 of this record).

## Global Constraints

- Behind the setting line only: with `engine-takes-wider` absent (or `engine-takes-small` off, which `settingOf` folds in), the door gives today's `part-of-an-order` and `blocked` verdicts with today's text, and `tests/bin-lib/engine/admit.test.js` passes without an edit to its expected values.
- The door's fixed order behind the setting line, first match deciding (without it, main's order stays exactly): 1 a claim, 2 closed or not `ready` or no grant, 3 the label `edit-left` (waits; sibling #7019), 4 a blocking part not merged (waits), 5 the failing-base marker, 6 the given-back comment (sibling #7017), 7 `set-aside`, 8 the key files and the lengths, 9 the size label. Siblings add rows in place, never reorder.
- "Merged": a pull request in the blocking issue's `closedByPullRequestsReferences` (always `includeClosedPrs: true`, `first: 100` and every further page) is `merged` with `baseRefName` equal to that repository's default branch, or the issue is CLOSED with `stateReason` `COMPLETED`. Any failed read is `unreadable` and keeps the item waiting. Re-read on every pass; nothing is cached across passes.
- The wait's reason word is `part-not-merged`; it applies to any item carrying blocking lines, part or not.
- An order's parent (sub-issues > 0, with or without its own parent) keeps the verdict `part-of-an-order` with the text "is the parent of {k} part(s)"; nested orders are not built as parts.
- `order` material: limit 4,000 characters on `build.implement`; handed after the part's own body under the heading "The order this part belongs to"; cut (never refused) with a first line saying how much was cut.
- `engine status --order` starts no visit, writes nothing to GitHub and no file in the engine's folder. `--order abc` and a bare `--order` print the usage line and exit 2; an issue with no sub-issues prints "#N is not an order: it has no parts" and exits 1.
- Live read recorded at build (Gotcha): `gh api graphql` on thn-inc/claude-tweaks#6998 with `closedByPullRequestsReferences(first:100,includeClosedPrs:true){ nodes{ number merged baseRefName } }` returned `{number:7037, merged:true, baseRefName:"main"}` and `defaultBranchRef{name}` `main` (logged to the run's decisions.md).
- Tests: commit tests only where the task asks for them, sized like the neighbouring test files. Type a test command alone, never inside `timeout`, `bash -c` or a script.
- Commit subjects: `{Verb} {what} — {detail}`, imperative, no conventional prefix.

Quoted from project skills that govern these files (verbatim):

- engine-github-call-naming: "**A table row.** Add `'what the call does': entry(permission, level)` to `CALL_PERMISSIONS`. The permission is one of the six and the level follows GitHub's fine-grained permission table for that endpoint, not intuition"
- engine-github-call-naming: "**The name as a string literal at the call site.** ... A name held in a variable is an offender."
- engine-github-call-naming: "**The proof makes it.** The proof observes calls through the client's `onCall` and fails with `the proof made no such call` for any non-keychain row it did not make."
- engine-github-call-naming: "**The fake world answers it.** `tests/bin-lib/engine/engine-world.js`'s `makeGithub` serves the engine's calls in tests; a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged."
- engine-label-reads: "Read the guarded list only through `guardedGlobs`."
- engine-label-reads: "any `lib/engine/*.js` whose raw text holds `LABELS.READY` (comments included), even only to list issues, is a hit of `tests/ready-gate-callers-conformance.test.js`'s grep, and that file's `READY_PATH_ROSTER` must classify it"
- engine-label-reads: "| Running only the touched module's suites | The tree-walking scans (grant-reads, ready-gate callers) are not selected |"
- versioned-contract-release-fixture: "| Closed value sets (`assertValueSetsKept`) | add a value | drop a value a release-1 file may hold |"
- versioned-contract-release-fixture: "`tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit."
- engine-output-path-scrubbing: does not apply — no new event text and no printed path; status lines print repository slugs and issue numbers only.
- gh-api-module-pattern: claim.js is exempt from its host rule (engine-github-call-naming's Reference); the engine's calls go through `github.api(args, callName)`, never a direct `execFileSync`.

## Review Focus

1. **A merged pull request on a branch other than the default** (a stacked PR merged into another PR's branch) must read `not-merged`: the part starts from main. Test in Task 1.
2. **More than 100 closing references** (a long-lived issue): the read must page on, not stop at the first page. Test in Task 1.
3. **A partial native `blockedBy` list** (`totalCount` above the nodes read) or a node with no repository must keep the item waiting, never pass it. Test in Task 1.
4. **A cycle** (#A blocked by #B, #B blocked by #A) in `engine status` must print one hop ("#B waits itself") and never loop. Test in Task 5.
5. **A part or order in another repository with no token** must read "state unknown" / "could not be read", never throw out of the status command. Tests in Tasks 5 and 6.

---

### Task 1: order.js — the one meaning of merged, the blocking references, the parts read

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/order.js`
- Create: `tests/bin-lib/engine/order.test.js`
- Modify: `plugin/bin/lib/engine/claim.js` (`CALL_PERMISSIONS`: two rows)
- Modify: `tools/engine-identity-proof.js` (make both calls), `tests/engine-identity-proof.test.js` (roster)
- Modify: `tests/bin-lib/engine/engine-world.js` (routes for both GraphQL reads; default behaviour unchanged)
- Test: `tests/bin-lib/engine/call-permissions.test.js` (runs unchanged; must pass)
- Modify: `docs/plugin-structure.md` (one line naming `order.js` beside `door.js`)

**Interfaces:**
- Produces:
  - `mergedState({ github, ref }) -> 'merged' | 'not-merged' | 'unreadable'`; `ref = { repo: 'owner/name', number: int }`. One GraphQL query per page through `typeof github.for === 'function' ? github.for(ref.repo) : github`, call name `'read whether a blocking part is merged'`: `repository(owner,name){ defaultBranchRef{ name } issue(number){ state stateReason closedByPullRequestsReferences(first:100, after:$cursor, includeClosedPrs:true){ pageInfo{ hasNextPage endCursor } nodes{ number merged baseRefName } } } }`. `-F number=` for the Int and `-f` for strings (the flags `door.js` `foreignState` uses). A GithubError or NoCredentialError, a non-zero status, a `failure`, unparseable JSON, a null issue or a null default branch → `unreadable`; any other error rethrows. Paging stops as soon as a node merged into the default branch is found.
  - `blockingRefs(issue, slug) -> Array<{ repo, number, text } | { text, unreadable: true }>`: the body's `Blocked by #N` lines (`record-dependencies.js` `parseDependencies`; repo = slug, text `#N`), `Blocked by owner/name#N` lines (`cross-repo-refs.js` `parseCrossRepoDependencies` + `parseCrossRepoRef`; text `owner/name#N`), symbolic blocking lines (the case `cross-repo-states.js` `bodyForeignBlockers` already recognises; entry `{ text: <the ref text it reports>, unreadable: true }`), then the native `issue.blockedBy` nodes (same-repo text `#N`, other repo `owner/name#N`; a node with no `repository.nameWithOwner` → `{ text: '#N (state unreadable)', unreadable: true }`; `totalCount > nodes.length` → `{ text: 'native blockers (state unreadable)', unreadable: true }`). Deduplicated by text, body order first. A number over GRAPHQL_INT_MAX is an unreadable entry.
  - `waitsOn({ github, slug, issue }) -> Array<{ repo, number, text, unreadable }>`: every entry that is unreadable or whose `mergedState` is not `merged`, in `blockingRefs` order; an `unreadable` `mergedState` sets `unreadable: true` and appends `' (state unreadable)'` to `text` (an entry with no repo or number keeps `repo: null, number: null`). `[]` means nothing holds the item.
  - `listParts({ github, slug, number }) -> { parts: Array<{ repo, number, state }> } | { none: true } | { missing: true }`: call name `'list the parts of an order'`, `repository(owner,name){ issue(number){ subIssues(first:100, after:$cursor){ pageInfo{ hasNextPage endCursor } nodes{ number state repository{ nameWithOwner } } } } }`, every page. A null issue → `{ missing: true }`; zero nodes → `{ none: true }`; a failed read throws `GithubError` (the caller prints it).
  - `CALL_PERMISSIONS` rows: `'read whether a blocking part is merged': entry('pull_requests', 'read')` (its answer is pull request facts) and `'list the parts of an order': entry('issues', 'read')`.

Proof(auth): every new GitHub call is a read with its own named row in CALL_PERMISSIONS (pull_requests:read, issues:read), a blocking reference in another repository is read only through github.for(thatRepo) so one repository's token never reads another, and order.js makes no write call; call-permissions.test.js's literal scan and the identity proof's roster both pass with the two new rows.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/order.test.js` with a small fake client that answers the two queries per `(repo, number, cursor)` and records every `api` call's args, call name and the client's repo:

```js
test('AC1.1: a blocking issue still open with a merged closing pull request into main is merged', ...);   // state OPEN, nodes [{number:9, merged:true, baseRefName:'main'}] -> 'merged'
test('AC1.2: closed as not planned with no merged pull request is not merged', ...);                      // CLOSED/NOT_PLANNED, nodes [{merged:false}] -> 'not-merged'
test('AC1.3: closed by hand as completed with no pull request is merged', ...);                           // CLOSED/COMPLETED, nodes [] -> 'merged'
test('AC1.4: a failed read is unreadable and waitsOn keeps the item waiting', ...);                       // api throws GithubError -> 'unreadable'; waitsOn -> [{ repo:'acme/widgets', number:5, text:'#5 (state unreadable)', unreadable:true }]
test('a merged pull request into a branch other than the default is not merged', ...);                    // merged:true, baseRefName:'feature' -> 'not-merged'
test('the read pages past the first hundred closing references', ...);                                    // page 1 hasNextPage, 100 unmerged; page 2 merged -> 'merged'; second call carries after=<endCursor>
test('every read passes includeClosedPrs: true and the call name', ...);                                  // query text contains 'includeClosedPrs:true'; call === 'read whether a blocking part is merged'
test('AC4.1: a cross-repository blocking line is read through that repository client', ...);              // body 'Blocked by thn-inc/dispatch#655' -> the github.for('thn-inc/dispatch') client made the call
test('blockingRefs reads body lines, cross-repo lines and native links, deduplicated', ...);
test('a partial native list and a node with no repository are unreadable entries', ...);                  // totalCount 3, nodes 1 -> 'native blockers (state unreadable)'
test('listParts pages, reports none for no sub-issues and missing for no issue', ...);
```

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/order.test.js` — Expected: FAIL (cannot find module `order`).
- [ ] **Step 3: Implement** `order.js` per Interfaces. Require only pure modules at load and the GitHub-touching ones lazily, as `door.js`'s `lib()` does (the file must require nothing that spawns). Add the two `CALL_PERMISSIONS` rows; make both calls once in `tools/engine-identity-proof.js` (the remaining calls of the client) and add them to `tests/engine-identity-proof.test.js`'s roster; add `engine-world.js` routes that answer both queries from the world's issues (an issue with no closing pull requests answers `nodes: []`; one with no parts answers `nodes: []`). Add the `order.js` line to `docs/plugin-structure.md`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/order.test.js tests/bin-lib/engine/call-permissions.test.js tests/engine-identity-proof.test.js tests/bin-lib/engine/claim.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `git add` the files above by path; `git commit -m "Add order.js — one meaning of merged, an item's blocking references and the parts read (#7026)"`

### Task 2: The door's wait for a part not merged, behind the setting line

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/door.js` (`REASONS`, `REASON_WORDS`, `early`, `gatherDoor`, the header's reading order; export `readSetting` and `settingOf`)
- Modify: `plugin/bin/lib/engine/shapes.js` (`REFUSED_REASONS` gains `'part-not-merged'`, add-only)
- Modify: `docs/engine-files.md` (the refused reasons line; the release note that a copied validator rejects the new value until it re-copies)
- Modify: `tests/bin-lib/engine/door.test.js` (AC3.1's two fixtures; new tests)
- Test: `tests/bin-lib/engine/admit.test.js` (new tests appended; no existing expected value edited)
- Test: `tests/bin-lib/engine/release-compat.test.js` (run; must pass)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js` (run; must pass)
- Test: `tests/bin-lib/engine/shapes.test.js` (run; must pass)
- Modify: `docs/journeys/run-one-named-item-with-engine-once-6384.md` (where it states the door's reading order and the part refusal: add that behind the setting line a part goes on to its size and a blocked item waits with `part-not-merged`)
- No change: `docs/superpowers/plans/2026-12-12-door-as-one-function.md` (a shipped plan, historical)

**Interfaces:**
- Consumes: `order.waitsOn({ github, slug, issue })` (Task 1).
- Produces: `gatherDoor`'s return gains `waits` (the `waitsOn` entries, `[]` without the setting line) and `facts.blockedBy` stays a `string[]` (the entries' `text` under wider, `blockers()`'s refs without); under `facts.setting.wider`, `verdict()` returns `{ verdict: 'waits', reason: 'part-not-merged', on: [...facts.blockedBy], text: '{repo}#{n} waits for {refs joined ", "}: a part before it is not merged' }`; `REASON_WORDS['part-not-merged'] = 'waits for a part before it'`; `door.readSetting(github, slug)` and `door.settingOf(flat, unread)` exported for Task 4.

Rules (the `early()` rows; `late()` unchanged):
- `facts.blockedBy.length` → waits, reason `facts.setting.wider ? 'part-not-merged' : 'blocked'`; without wider, the text is today's exactly.
- The part row: without wider, today's exactly (parent first, then sub-issues). With wider: `issue.subIssues > 0` → session `part-of-an-order` "is the parent of {k} part(s)" (also when it has a parent); a part (`parent !== null`, no sub-issues) falls through to the later rows.
- The order of the later rows under wider follows the table: failing-base (5), set-aside (7), the part-of-an-order parent row, body-too-long (8), then `late()`'s screen path and conventions (8), then the size row (9: `not-small`), then the engine's. Without wider, `early()` and `late()` keep main's order exactly. `gatherDoor`'s early-stop test follows the same order (under wider a not-small item goes on to the card stage, since its size is read last).
- `gatherDoor`: read the setting (or take the handed `policy`) before the blockers, still only for an in-line item; under wider `waits = order.waitsOn({ github, slug, issue })` and `facts.blockedBy = waits.map((w) => w.text)`; without it `facts.blockedBy = blockers({ github, slug, issue })`.

- [ ] **Step 1: Write the failing tests** — in `door.test.js` (pure facts):

```js
const WIDER = { setting: { small: true, wider: true } };
test('AC2.1: with the setting line on, a part with no blocking lines and size:low is the engine verdict on the small route', () => {
  assert.deepStrictEqual(verdict(issue({ parent: 3 }, WIDER), RELEASE), { verdict: 'engine', route: 'small' });
});
test('AC2.2: an item that waits is taken by neither lane even when it also carries set-aside (row 4 before row 7)', () => {
  const v = verdict(base({ ...WIDER, setAside: true, blockedBy: ['#5'] }), RELEASE);
  assert.deepStrictEqual([v.verdict, v.reason, v.on], ['waits', 'part-not-merged', ['#5']]);
});
test('several marks at once: the first in the table order decides', ...);
  // under wider: blocked + failing-base marker + set-aside + medium + a screen path -> waits part-not-merged; drop the blocker -> failing-base; drop the marker -> set-aside; drop set-aside -> screen-path; drop the screen path -> not-small
  // without wider, the same item minus the blocker and marker -> not-small (main's order kept)
test('with the setting line on, a parent of an order keeps part-of-an-order, also when it has a parent', ...); // text 'acme/widgets#7 is the parent of 2 part(s)'
test('with the setting line on, a medium part goes on to the size row', ...);                                 // ['session', 'not-small']
```

  and change AC3.1's loop so the fixtures `issue({ parent: 3 })` and `base({ blockedBy: ['#5'] })` expect `['engine', 'small']` and `['waits', 'part-not-merged']` under wider (every other fixture keeps its verdict). In `admit.test.js`, append (fake world from `door-world.js`, policy handed with both lines on, blocker #5 served by Task 1's route):

```js
test('AC3.1: with the setting line absent a part is refused part-of-an-order and a blocked item blocked, with today text', ...); // the existing expected strings, asserted again
test('AC1.1 (admit): with the setting line on, a part whose blocker has a merged closing pull request but is open is admitted', ...);
test('AC1.2 (admit): a blocker closed as not planned refuses the part with part-not-merged', ...);                // refused === 'part-not-merged', event.reason === 'part-not-merged'
```

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js` — Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement** the rules above in `door.js` (update the header's reading-order paragraph: the wait reason is `part-not-merged` behind the setting line, and the part row lets a part through there); add `'part-not-merged'` to `REFUSED_REASONS` and to the `docs/engine-files.md` line `engine-files-doc.test.js` pins. Follow the commit that added `failing-base` (find it with `git log --format=%h%x09%s -S"'failing-base'" -- plugin/bin/lib/engine/shapes.js`, then `git show` it).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/check.test.js` — Expected: PASS. Then `git diff HEAD -- tests/bin-lib/engine/admit.test.js` shows only added lines (no line starting with a single `-`).
- [ ] **Step 5: Commit** — `git commit -m "Make the door wait for a part not merged — behind engine-takes-wider, a part goes on to its size (#7026)"`

### Task 3: The builder of a part is given the order's body

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/claim.js` (`ISSUE_QUERY`: `parent{ number title body }`; `issue()` returns `order`)
- Modify: `plugin/bin/lib/engine/admit.js` (the plan gains `order`)
- Modify: `plugin/bin/lib/engine/run-item.js` (`writeMaterial` and `baseMaterial` carry `order`)
- Modify: `plugin/bin/lib/engine/worker-material.js` (`order` is cut keeping its head; its section heading)
- Modify: `plugin/engine/process.json` (`build.implement.material.order: 4000`, the key right after `issue`)
- Modify: `plugin/bin/lib/engine/checkpoint.js` only if its admit-plan validator rejects an unknown field (check `writeAdmit`/`readAdmit` first; add `order` as optional if it does)
- Test: `tests/bin-lib/engine/build.test.js`
- Test: `tests/bin-lib/engine/claim.test.js`
- Test: `tests/bin-lib/engine/admit.test.js`
- Test: `tests/bin-lib/engine/process-fit.test.js` (run; must pass)
- Test: `tests/bin-lib/engine/run-item.test.js` (run; must pass)
- Modify: `plugin/bin/lib/engine/build.js` only if `buildInput` needs it: it already sums every kind `materialSections` returns into `sizes.material` and `sizes.total`, so the heading and the cut live in `worker-material.js`
- Waived `tests/bin-lib/engine/scored-stamp.test.js`: goes red by design once `process.json` changes; the maintainer's score (ledger row 2, Manual Steps) re-stamps it. Step 4 runs it to confirm the one expected failure.

**Interfaces:**
- Produces: `github.issue(slug, n).order -> { number, title, body } | null` (null with no parent; `parent` number unchanged); admit's `plan.order -> { number, title, body } | null`, set only when `door.facts.setting.wider`, the item is a part (parent, no sub-issues) and the read gave one; the material value `order: '#{number} {title}

{body}'`; `CUT_KINDS` includes `'order'`.

Cut and heading (exact copy):
- An `order` over its limit keeps its first `limit` characters under the first line `[order: the last {n} characters are cut; the first {limit} follow]` (the other cut kinds keep their tail as today); `isBannerLine` recognises that line too.
- Its section is headed `### The order this part belongs to`; every other kind keeps `### {kind}`. Sections follow the step's limits order, so it comes right after `### issue`.
- `sizes.material.order` is the handed length after the cut and counts in `sizes.total`.

- [ ] **Step 1: Write the failing tests** in `build.test.js`:

```js
test('AC5.1: a part build input holds its own body, then "The order this part belongs to" and the order body', ...);
  // buildInput({ material: { issue: 'PART BODY', order: '#7000 Order

ORDER BODY', convention: [] }, ... }).text:
  // indexOf('PART BODY') < indexOf('### The order this part belongs to') < indexOf('ORDER BODY')
test('AC5.2: an order body over the limit is cut, its first line saying how much', ...);
  // order = 'A'.repeat(4000) + 'B'.repeat(500): the section starts '[order: the last 500 characters are cut; the first 4000 follow]' and holds no 'B'
test('AC5.3: the visit size counts the order material', ...);   // sizes.material.order === 4000 and sizes.total includes it
test('an order material is never refused for its length', ...);  // checkLimits(...).ok === true
```

  In `claim.test.js`: `issue()` maps `parent{ number:7000, title:'T', body:'B' }` to `order: { number: 7000, title: 'T', body: 'B' }` and no parent to `order: null`. In `admit.test.js` (append): with the setting line on, a part's `plan.order` is the parent's `{ number, title, body }`; with it absent, a single item's `plan.order` is null.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/build.test.js tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/admit.test.js` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.** Before editing, run `git grep -n -e "earlier-try" -- plugin/engine docs tests/bin-lib/engine` and update any list of material kinds it finds (the implement brief, `docs/engine-files.md`) so the new kind is named where the others are.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/build.test.js tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/worker.test.js` — Expected: PASS. Then `node --test tests/bin-lib/engine/scored-stamp.test.js` — Expected: only the "the committed stamp matches" test fails, with "the scored files changed since they were scored".
- [ ] **Step 5: Commit** — `git commit -m "Hand a part's builder the order's body — order material, cut at 4,000 characters and counted in the visit's size (#7026)"`

### Task 4: The candidate lists read the door for parts

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`candidatesOf`)
- Modify: `plugin/bin/lib/engine/check.js` (`readSingles`)
- Test: `tests/bin-lib/engine/loop.test.js`
- Test: `tests/bin-lib/engine/check.test.js`

**Interfaces:**
- Consumes: `door.readSetting(github, slug) -> { setting: { small, wider }, settingUnread }` and `door.settingOf(flat, false)` (Task 2); `door.readDoorFacts(...)` and `door.verdict(facts, release)` (Task 2's rows).
- Produces: with `setting.wider` on, each open `ready` part (parent, no sub-issues) is decided by the door: `door.verdict(door.readDoorFacts({ github, slug, number, permissions, host, machine, now, process }), { process })`, with the loop's own process data threaded into `candidatesOf` and the pass's `permissions` map. `loop.js`: a part whose verdict is the engine's is a candidate and an item (its `merge` and `grantedAt` from the same `grantStates` read as a single issue's); every other verdict puts it in no list, so a waiting part that also carries `set-aside` is in no list (row 4 before row 7). `check.js`: a part is counted with the single issues unless its verdict is `waits`. Single issues keep today's path; an order's parent stays out. With the line absent, both lists are today's exactly. A GithubError or DoorSetupError reading one part puts its number in `unread` (loop) or leaves it out (check) and the pass goes on.

- [ ] **Step 1: Write the failing tests**:

```js
// loop.test.js
test('with engine-takes-wider on, a small part whose blocking part is merged is a candidate', ...);
test('with engine-takes-wider on, a small part whose blocking part is not merged is not a candidate', ...);
test('with engine-takes-wider on, a waiting part that also carries set-aside is in no list', ...);
test('with engine-takes-wider absent, a part is not listed', ...);            // today's behaviour, asserted
test('an order parent is never a candidate', ...);
// check.test.js
test('engine check counts a part that does not wait among the single issues under engine-takes-wider', ...);
test('engine check leaves out a part that waits, and every part with the setting line absent', ...);
```

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/check.test.js` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.** In `candidatesOf`, read the setting once per repository after the card checks; in `readSingles`, derive it from the `flat` already read (`door.settingOf(flat, false).setting`).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/check.test.js tests/bin-lib/engine/grant-reads.test.js tests/ready-gate-callers-conformance.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "List parts that do not wait as candidates — loop and engine check read the door behind engine-takes-wider (#7026)"`

### Task 5: engine status — what waits for a part before it

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/status.js` (`doorRows` collects waits; the new section; the working row's order cell)
- Modify: `plugin/bin/lib/engine/claim.js` (`readClaim`'s `foreign` result gains `runId`, `engine: boolean` (its runId is an engine run id) and `at` (the claim's time from the blob), add-only)
- Test: `tests/bin-lib/engine/status.test.js`
- Test: `tests/bin-lib/engine/claim.test.js`

**Interfaces:**
- Consumes: Task 1 `waitsOn` entries (`{ repo, number, text, unreadable }`), through `gatherDoor(...).waits` in `doorRows` (switch it from `readDoorFacts` to `gatherDoor`); Task 2's `part-not-merged` verdict; Task 3's admit `plan.order` (through `checkpoint.readAdmit(itemDir)`).
- Produces: `doorRows` blocks gain `waits: [{ number, on: Array<{ repo, number, text, unreadable }> }]` (verdict `waits` with reason `part-not-merged`); `statusLines` prints, right after the `working` section and only when some repository has a waiting item, the section `waits for a part before it (neither lane takes these)` with one row per item: `row(label(item), 'waits for {refs} · {where}')`.

Row text (exact copy; the word ready below is printed between backticks, as AC6 draws it):
- `{refs}`: the `on` refs with `owner/name#N` shown as `owner/name #N`, joined `A`, `A and B`, `A, B and C`.
- `{where}`: one hop only (a chain or a cycle is never followed). Use the first ref that is in case 4 below if any ref is, otherwise the first ref; print the first case that applies to it:
  1. this machine's checkpoint of that item: `with the engine, at {Station} since {hh:mm}` (station of its last step, capitalised; time of its last event);
  2. a live claim whose runId is an engine run id, no checkpoint here: `with the engine on another machine, claimed {age} ago`;
  3. any other live claim: `with the session lane, claimed {age} ago`;
  4. the blocking issue's own `waitsOn` is non-empty: `{ref} waits itself`;
  5. CLOSED: `closed without a merged pull request`;
  6. not labelled ready: `with no lane for {d} days: not ready since a stop on {YYYY-MM-DD}` when the engine's own stop card (the comment whose last line is `<!-- engine-card {repoName}#{n} -->`, end.js `cardMarker`, written by the engine) is found (days = whole days since that comment, `1 day` singular; under a day `with no lane since today: not ready since a stop on {YYYY-MM-DD}`); otherwise `with no lane: not ready`;
  7. otherwise `with no lane yet: ready, not claimed`;
  8. an entry with `unreadable: true`, or any read of it failing: `state unknown` (and the status code becomes 1).
  When the named ref is not the first (case 4 preferred) or the item waits for more than one ref and the case does not name it, prefix `{ref} `: the drawn row "#7005 waits for #7003 and #7004 · #7004 waits itself" is the case-4 preference.
- `{age}`: `accept.js` `ageText` if it renders `3 h`; else `{m} min` under an hour, `{h} h` under two days, `{d} days` after.
- A working row of an item whose admit plan has `order` ends with the cell `a part of order #{number}`.
- `orders the engine closed` is not printed (Engine closes the parent of an order, #7027, writes them).

- [ ] **Step 1: Write the failing tests** in `status.test.js` with a world shaped like walk 2 (wider on; #7003 checkpointed at build with admit plan `order: { number: 7000, ... }`; #7004 blocked by #7003; #7005 blocked by #7003 and #7004; #7012 blocked by #7010, #7010 not ready with an engine stop card two days old; #7021 blocked by `thn-inc/dispatch#655`, held by a session claim three hours old):

```js
test('AC6.1: engine status prints the waits section as walk 2 draws it', () => {
  // lines include, in order:
  // the working row of #7003, ending with the cell 'a part of order #7000'
  // 'waits for a part before it (neither lane takes these)'
  // '  thn-inc/claude-tweaks #7004   waits for #7003 · with the engine, at Build since 09:40'
  // '  thn-inc/claude-tweaks #7005   waits for #7003 and #7004 · #7004 waits itself'
  // '  thn-inc/claude-tweaks #7012   waits for #7010 · with no lane for 2 days: not `ready` since a stop on 2026-12-14'
  // '  thn-inc/claude-tweaks #7021   waits for thn-inc/dispatch #655 · with the session lane, claimed 3 h ago'
  // and no 'orders the engine closed' line
});
test('a cycle prints one hop and ends', ...);                                   // #A blocked by #B, #B blocked by #A -> '#B waits itself'
test('a blocking issue in a repository with no token reads state unknown', ...);
test('with the setting line absent no waits section is printed', ...);
```

  Waived AC6.2 and AC6.3 (the "Examples, not fixed text" clause and the "printed only once Engine closes the parent of an order has closed one" clause): they qualify AC6.1's example rather than add behaviour; AC6.1's test pins the fixed parts and the absent heading.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/claim.test.js` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.** Keep status read-only (no lock, no file, no GitHub write). Read the blocking issue and its claim through `github.for(repo)` when the client has it.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/pause.test.js tests/ready-gate-callers-conformance.test.js tests/bin-lib/engine/grant-reads.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Show what waits for a part before it in engine status — where each blocking part is, one hop (#7026)"`

### Task 6: engine status --order N

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/status.js` (`orderLines`, `USAGE_STATUS`)
- Modify: `plugin/bin/lib/engine/door.js` (`gatherDoor`'s option `everything: true`: read the card stage whatever the early marks say, for any item, closed or not in line included)
- Modify: `plugin/bin/engine.js` (`statusVerb` parses `--order`)
- Test: `tests/bin-lib/engine/status.test.js`
- Test: `tests/bin-lib/engine/engine-cli.test.js`
- Test: `tests/bin-lib/engine/door.test.js`

**Interfaces:**
- Consumes: `order.listParts`, `order.mergedState` (Task 1); `door.gatherDoor`, `door.verdict`, `door.REASON_WORDS`; `facts.guardedGlobs(card)` (`plugin/bin/lib/engine/facts.js`).
- Produces: `USAGE_STATUS = 'usage: engine status [--not-taken | --order N | --order owner/name#N]'` and `USAGE_ORDER = 'usage: engine status [--order N | --order owner/name#N]'`; `orderLines({ dir, github, now, machine, proc, slug, number, longForm }) -> { lines, code }`.

Output (exact copy; headings padded to 26 after two spaces):

```
order #7000 · 5 parts · the door's verdict today
  the engine's              #7001 small · #7003 medium · #7004 medium, waits for #7003
  the session lane's        #7002 a scored file in its key files · #7005 a screen path, waits for #7003 and #7004
  will stop at Merge        #7003 and #7004 name a guarded path in their key files: yours to read
```

- Title: `order #{N}` (long form: `order {owner/name} #{N}`), `· {k} parts ·` (`1 part`), `the door's verdict today`.
- The three headings are always printed, in this order (empty → `none`); no other heading. A part in another repository is labelled `owner/name #N` and read through that repository's client.
- Per open part: `gatherDoor({ ..., everything: true })`, lane = `verdict({ ...facts, blockedBy: [] }, release)`, waits = `facts.blockedBy` (non-empty → `, waits for {refs}`, refs joined as in Task 5). Lane engine → `#N {size}` (`size:low` small, `size:medium` medium, `size:high` large) plus `, names no key files` when `keyFiles` is empty; lane session → `#N {word}` with `not-small` shown as the size word and every other reason as its `REASON_WORDS` entry; outside (the door's `verdict: null`) → the lane the door gives the facts with the line's marks taken as met (`state: 'OPEN'`, `ready` among the labels, `granted: true`, `claim: 'none'`), followed by what holds it: `, claimed` / `, not ready` / `, no grant`. Any open part whose key files match `guardedGlobs(card)` is also listed under `will stop at Merge` (one part: `#7003 names a guarded path in its key files: yours to read`).
- Closed part: listed the same way under the lane it would get, followed by `, merged` when `mergedState` is `merged`, otherwise `, closed` (`#6998 small, merged`).
- A read that fails (GithubError, NoCredentialError, DoorSetupError) for one part: `#N could not be read` under `the session lane's` and code 1; a failed `listParts`: `order #N could not be read ({message})`, code 1. `{ missing }` → `#N: no such issue`, code 1. `{ none }` → `#N is not an order: it has no parts`, code 1.
- `statusVerb`: `--order` must be followed by `N` (`/^#?[1-9]d*$/`, at most GRAPHQL_INT_MAX) or `owner/name#N`; anything else or a missing value → `USAGE_ORDER`, exit 2; `--order` together with `--not-taken`, extra arguments or an unknown flag → `USAGE_STATUS`, exit 2. A bare `N` with `repositories.json` holding other than one repository → `engine status --order: the engine's list holds {k} repositories; name one as --order owner/name#N`, exit 2.

- [ ] **Step 1: Write the failing tests**:

```js
test('AC7.1: engine status --order 7000 prints the door verdict for every part, grouped as walk 2 draws it', ...); // the exact lines above, for a world with those parts
test('AC8.1: engine status --order abc and a bare --order print the usage line and exit 2', ...);              // engine-cli.test.js; exactly 'usage: engine status [--order N | --order owner/name#N]'
test('engine status with an unknown flag prints the whole usage line with --not-taken', ...);                 // 'usage: engine status [--not-taken | --order N | --order owner/name#N]'
test('a closed part and a not-ready part are listed under the lane they would get, with merged / not ready', ...);
test('AC8.2: --order on an issue with no sub-issues prints "#N is not an order: it has no parts" and exits 1', ...);
test('AC8.3: --order makes no write to GitHub and no file in the engine folder', ...);
  // the fake github records every call: only reads (no --method POST/PATCH/PUT/DELETE in api args, no write method called); the engine folder's listing is identical before and after
test('a bare N with two repositories on the list asks for the long form and exits 2', ...);
test('a part in a repository with no token is listed as could not be read', ...);
test('gatherDoor everything: true reads the card for a not-small item', ...);                                // door.test.js with the admit world
```

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/door.test.js` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.** Reuse `doorRows`'s per-run `fileAtMain` cache so the card is read once per repository.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/grant-reads.test.js tests/ready-gate-callers-conformance.test.js` — Expected: PASS. Then run `git grep -n -e "usage: engine status" -- docs plugin tests` and update every doc line that quotes the old usage.
- [ ] **Step 5: Commit** — `git commit -m "Add engine status --order — the door's verdict for every part of an order, read only (#7026)"`
