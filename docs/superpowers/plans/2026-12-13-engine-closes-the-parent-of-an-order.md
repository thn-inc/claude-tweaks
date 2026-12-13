# Engine Closes the Parent of an Order Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Where `engine-takes-wider: on` is set, the engine closes an order's parent issue as completed, with one comment listing each part and the pull request that merged it, once every part is merged by either lane; `engine status` lists the orders it closed.

**Architecture:** A new module `plugin/bin/lib/engine/order-close.js` decides (`orderToClose`, over `order.js`'s one meaning of merged through a new sibling `mergedClosing` that also returns the merged pull request's number) and acts (`closeOrder`: the once-only marker read through `pulls.comments`/`pulls.issueEvents` among the engine's own comments, the parent's state read just before writing, the comment, then `issues.closeIssue`, then a row in `closed-orders.json`). Two callers look: `merge.js`'s `landStep` right after a part lands (`lookAfterLand`), and `loop.js`'s `runLoop` once an hour per repository (`lookRepo`). `status.js` prints the rows under "orders the engine closed".

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's `github.api(args, call)` seam (claim.js `createGithub`), the fake GitHub of `tests/bin-lib/engine/engine-world.js`.

**Spec:** `.claude-tweaks/pipelines/2026-12-13T112405-spec-7027/work/7027-spec.md` (record #7027)

**Scope keywords:** closeIssue, mergedClosing, orderToClose, closeOrder, lookRepo, lookAfterLand, recordClosed, readClosedOrders, CLOSED_ORDERS_FILE, ORDER_LOOK_MS, closed-orders.json, engine-order-closed

## Record corrections

- Key Files said `claim.js` `CALL_PERMISSIONS` "gains" the names "close an issue" and "read the parts of an order" → the table already holds `'close an issue': entry('issues', 'write')` (made today by `period.js` line 344 and by `tools/engine-identity-proof.js`) and `'list the parts of an order': entry('issues', 'read')` (order.js's `listParts`); "read the parts of an order" is no name the code uses. Decision: no new call name and no change to `claim.js`; `tests/bin-lib/engine/call-permissions.test.js` gains a test pinning every name this part calls, at its permission.
- Deliverables said the closer reads each part "through `mergedState`" and returns each part's `pr` → `mergedState` returns only a string (`'merged' | 'not-merged' | 'unreadable'`) and has callers that keep a string memo (`order.js` `waitsOn`, `status.js` line 527, `loop.js` `engineParts` through `door.readDoorFacts`). Decision: a sibling export `mergedClosing({ github, ref }) -> { state, pr }` shares the one read, and `mergedState` returns `mergedClosing(...).state` unchanged (no return-shape widening).
- The hourly look reads "the open issues with sub-issues in the open-issue list the loop already reads" → the loop's list (`candidatesOf`) is filtered to `labels: [ready]` and capped at `backlog-fetch-limit`, while a parent need not carry `ready` and the Deliverable says "There is no cap on the parents read". Decision: the hourly look makes its own `issues.listOpenIssues(github, slug)` call with no label filter and no limit (the same function and call name `'list open issues'`), and keeps the issues whose `subIssues > 0`.
- "Only in a repository where the setting line `engine-takes-wider: on` is on" → `door.settingOf` reads `wider` as `engine-takes-small: on` AND `engine-takes-wider: on`. Decision: the look reads `door.readSetting(github, slug).setting.wider` as it is (the door rows' read), and a policy file that cannot be read (`settingUnread`) is no look.
- Deliverables wrote each part as `#{n}` and its pull request as `#{pr}` → a part may sit in another repository (walk 2: "A part in the other repository is read the same way"), where `#{n}` would link to the wrong issue. Decision (decided by the user at plan review): a part and its pull request in another repository are written `owner/name#n`; in the parent's own repository the comment is exactly the AC1 frame.
- The once-only states are listed as "read at each look" without an order → Decision: each look reads the parts first and stops at the first part that is not merged (the Gotchas' "stop reading a parent at its first part that is not merged"), then the engine's marker and the events, then the parent's state, then writes. Consequence (decided by the user at plan review): a close-only retry also needs every part still merged; a reopened parent with a part not merged is left alone either way (AC5.1's outcome is unchanged).
- The marker of the engine's other comments names the repository's name alone (`engine-question claude-tweaks#5120`) → this record's AC5.1 writes the full `owner/name`; decision: `<!-- engine-order-closed thn-inc/claude-tweaks#7000 -->`, as AC5.1 has it.
- `closed-orders.json`'s `parts` is untyped in the record → decision: the integer count of the order's parts, all merged at the close, printed as `{parts} of {parts} parts merged`; `closedAt` is `files.isoOf(now)` (UTC, `Z`), shown as its first ten characters (the same `at.slice(0, 10)` the waits section prints).
- "right after the engine lands a part's pull request (its parent is checked at once)" with no stated source for the parent → the item's `admit.json` plan carries `order: { number, title, body }` for exactly the parts admitted behind the setting line (admit.js line 188). Decision: `landStep` reads the parent from `checkpoint.readAdmit(s.itemDir).order.number`; an item with no order makes no call at all, so every existing merge suite keeps its call counts. The parent is in the part's own repository (claim.js's issue read returns `parent{ number }` only).

## Global Constraints

From the spec (verbatim values):
- The comment: `Every part of this order is merged: #{n} (pull request #{pr}), ... The engine closes this issue. Reopen it if the order is not finished.`, then a newline and the marker line `<!-- engine-order-closed {repo}#{parent} -->`. A part closed by hand is listed as `#{n} (closed as completed)`.
- `closeIssue(github, slug, number, reason)`: one REST call (`PATCH repos/{slug}/issues/{number}` with `state: closed` and `state_reason: completed`), returning `{ ok: true }` or `{ ok: false, detail }` like `postComment`.
- `closed-orders.json` in the engine's folder: `{ v: 1, orders: [{ repo, number, parts, closedAt }] }`, `closedAt` an ISO 8601 time with a zone, at most 20 entries per `repo` with that repository's oldest dropped, written through a temporary file and a rename (`files.writeJsonAtomic`); a missing or invalid file is read as no closed orders.
- Status row: `  thn-inc/claude-tweaks #6980   5 of 5 parts merged · closed 2026-12-15` under the header line `orders the engine closed` (status.js's `row(...cells)`: two-space indent, cells joined by three spaces).
- This part adds no setting key, no event kind, no question, and no change to `plugin/bin/lib/issues/parent-gate.js` or `below-floor-parent-close.js`. Labels are never read by the closer (AC7).
- `plugin/bin/lib/engine/**` is guarded: the change stops at Merge for the maintainer.
- Shared files (`loop.js`, `status.js`, `docs/engine-files.md`, `claim.js`) change in sibling parts: bring the branch up to date with main before the merge and keep both parts' additions; where a test pins a count or a whole listing, take main's value and add this part's own.
- Every file under `plugin/bin/lib/engine/` this plan touches uses `files.writeJsonAtomic`, never a bare `fs.writeFileSync`, for the engine folder's files.

Governing project skills (quoted verbatim; `.claude/skills/{name}/SKILL.md`):

- `engine-github-call-naming` (order-close.js, issues.js, order.js, loop.js, merge.js make or route GitHub calls):
  - "**The name as a string literal at the call site.** `github.api(args, 'read a pull request')`, `pulls.must(github, what, args, 'read a pull request')`, `s.github.gitEnv({ remote: true, call: 'git fetch' })`. `tests/bin-lib/engine/call-permissions.test.js` scans `engine.js` and `lib/engine/*.js` for `api`, `must`, `apiJson`, period.js's `readJson` and `gitEnv` calls, and a call passes only when one top-level argument is a literal the table holds. A name held in a variable is an offender."
  - "a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`."
  - "| Comparing `actor.login === github.login()` | Misses two of the hub's three spellings; the comparison scan fails |"
  - "**The fake world answers it.** `tests/bin-lib/engine/engine-world.js`'s `makeGithub` serves the engine's calls in tests; a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged."
  - "Run the identity proof against the scratch repository (`docs/engine-setup.md`, step 10) after any change to the table, to a module that makes a call, or to the hub's six permissions."
- `engine-label-reads` (order-close.js lists issues): "But any `lib/engine/*.js` whose raw text holds `LABELS.READY` (comments included), even only to list issues, is a hit of `tests/ready-gate-callers-conformance.test.js`'s grep, and that file's `READY_PATH_ROSTER` must classify it". order-close.js names no label constant and reads no grant label, so its grant-reads rules do not apply; keep `LABELS.READY` out of order-close.js.
- `engine-crash-and-signal-tests` (closeOrder's post-then-close is a GitHub write outside any move):
  - "- **Read the remote state back.** `holds.ask` and `fileFinding` look for their marker line among the engine's own comments or issues before they post, and a repeat of a Merge trip reads the pull request's state rather than closing or opening it again."
  - "Each such call is a crash point in the enumeration above: stop after it and before its move, and assert one comment, one push and one closed or opened pull request."
- `engine-output-path-scrubbing` (the look's printed lines carry GitHub error text): "A line printed with no event still goes through `sayScrub`" and "A helper that prints through a `print` callback and gets no item state takes `sayScrub` as a parameter beside `print`". The look takes a `say` callback; `runLoop` hands `(l) => out(collapse(sayScrub(l), 300))` and `landStep` hands merge.js's `say(s, l)` (which runs `s.scrub`).
- `gh-api-module-pattern` (closeIssue's flags):
  - "| An **already-resolved** string bound to a GraphQL `String!` variable | `-f` | `-F` type-coerces an all-numeric name (`2048`) to an Int and GraphQL rejects it (#610) |"
  - "**Any `-f`/`-F` field flips `gh api`'s default method from `GET` to `POST`.**" — closeIssue passes `--method PATCH` explicitly and its two fields with `-f` (both strings).
- `windows-checkout-test-parity` (the marker reader parses a comment body): "When code parses text it reads from a tracked file (a workflow, a skill's markdown, a decisions log), add a CRLF case beside the LF one. Build it from the same string with `.replace(/\n/g, '\r\n')`, so the two cases differ only in line endings". A comment body is not a tracked file but can carry `\r\n`; the marker reader splits on `/\r?\n/` and Task 3 carries the CRLF case.
- `fact-validated-narration`: does not apply — its free-text rules govern model-written text posted to GitHub; this comment is composed by code from issue and pull request numbers only.
- `single-source-constant-guard`: does not apply — it governs skill-size numbers and closed string lists such as `NEEDS_WORDS`; this part adds neither.
- `blocker-surface-parity`: does not apply — no blocker form or blocker reader changes; the closer takes "merged" from order.js's one meaning (`mergedClosing` shares `mergedState`'s read).
- `lib-module-split`: does not apply — no module is split or moved; the new module is listed in `docs/plugin-structure.md` as the house does for every engine module (Task 6).
- `node-test-output-evidence`: does not apply — it governs `plugin/bin/lib/verify/`'s parser of test output; this part changes no test-output reader. Verification steps quote raw `node --test` output.

## Review Focus

1. A part in another repository (a cross-repository sub-issue): the comment names it `owner/name#n` and its pull request `owner/name#pr`, read through `github.for(thatRepository)` — test in Task 2.
2. An order with more than 100 parts: every page of sub-issues is read before the close decision — test in Task 2.
3. v6's reconciler closes the parent between the look's reads and its writes: the state read just before writing sees `CLOSED` and nothing is posted or closed — test in Task 3.
4. `closed-orders.json` missing, not JSON, `v` not 1, or a 21st close in one repository: read as none, or that repository's oldest dropped and no other repository's row — test in Task 3.
5. A look after a land that fails on a GitHub read: the land stays recorded, the run goes on to clean-up, and one scrubbed line says the order was not read — test in Task 5.

---

### Task 1: `mergedClosing` beside `mergedState` in order.js

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/order.js`
- Test: `tests/bin-lib/engine/order.test.js`

**Interfaces:**
- Consumes: nothing new.
- Produces: `order.mergedClosing({ github, ref: { repo, number } }) -> { state: 'merged' | 'not-merged' | 'unreadable', pr: number | null, prRepo: string | null }` — `pr` is the number of the merged closing pull request into the default branch (the first such node), `null` for a hand close as completed, for `not-merged` and for `unreadable`; `prRepo` is that pull request's own repository (`nameWithOwner`, read from a `repository{ nameWithOwner }` field added to `MERGED_QUERY`'s closing-PR nodes; a pull request may sit in another repository than its part — plan review), `null` whenever `pr` is `null`; for a number that is a pull request (`pullMergedState`'s path) `pr` is that number when merged. `mergedState` keeps its signature and its string return; its memo keeps strings.

Return-shape widening check (run before editing): `rg -n "mergedState\(" plugin tests` lists `plugin/bin/lib/engine/status.js:527`, `order.js` (`waitsOn`), and `tests/bin-lib/engine/order.test.js` (25 string assertions) — every one keeps reading a string, so none changes.

- [ ] **Step 1: Write the failing test** — append to `tests/bin-lib/engine/order.test.js` (its `fake`, `pr` and `REF` helpers):

```js
test('#7027: mergedClosing names the merged closing pull request, null for a hand close, and mergedState still answers a string', () => {
  const at = (issues) => order.mergedClosing({ github: fake({ issues }), ref: REF });
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'OPEN', pages: [[pr(8, false), pr(9, true)]] } }), { state: 'merged', pr: 9 });
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'OPEN', pages: [[pr(8, false)], [pr(12, true)]] } }), { state: 'merged', pr: 12 }, 'a later page');
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'CLOSED', stateReason: 'COMPLETED', pages: [[]] } }), { state: 'merged', pr: null });
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'CLOSED', stateReason: 'NOT_PLANNED', pages: [[]] } }), { state: 'not-merged', pr: null });
  assert.deepEqual(at({ 'acme/widgets#5': { state: 'OPEN', pages: [[pr(9, true, 'other')]] } }), { state: 'not-merged', pr: null });
  assert.deepEqual(order.mergedClosing({ github: fake({ fail: 'throw' }), ref: REF }), { state: 'unreadable', pr: null });
  assert.deepEqual(order.mergedClosing({ github: fake({ prs: { 'acme/widgets#5': { merged: true, base: { ref: 'main', repo: { default_branch: 'main' } } } } }), ref: REF }), { state: 'merged', pr: 5 });
  assert.strictEqual(order.mergedState({ github: fake({ issues: { 'acme/widgets#5': { state: 'OPEN', pages: [[pr(9, true)]] } } }), ref: REF }), 'merged');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/order.test.js`
Expected: FAIL after Step 1 — "order.mergedClosing is not a function"; every older test passes.

- [ ] **Step 3: Implement `mergedClosing` in `plugin/bin/lib/engine/order.js`**

Rename the private `readMergedState(github, ref)` to `readMerged(github, ref) -> { state, pr }` (every `return 'x'` becomes `{ state: 'x', pr: null, prRepo: null }`; the default-branch node test becomes a `.find` whose `number` is `pr` and whose `repository.nameWithOwner` is `prRepo`; `MERGED_QUERY`'s closing-PR nodes gain `repository{ nameWithOwner }`; `pullMergedState` returns `{ state, pr: state === 'merged' ? ref.number : null, prRepo: state === 'merged' ? ref.repo : null }`). Step 1's assertions carry `prRepo` too (`'acme/widgets'` for the merged rows, `null` otherwise), the test's `pr()` node helper gains a `repository: { nameWithOwner }` (defaulting to the part's repository), and one more assertion pins a closing pull request in another repository (`prRepo: 'acme/other'`). `mergedClosing = ({ github, ref }) => readMerged(github, ref)`; `mergedState` stores and returns `readMerged(github, ref).state`. Export `mergedClosing`; add one header bullet naming it and its return.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/order.test.js`
Expected: PASS, every test.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/order.js tests/bin-lib/engine/order.test.js
git commit -m "Add mergedClosing beside mergedState — the merged closing pull request's number for the order closer (#7027)"
```

### Task 2: `closeIssue`, `orderToClose` and the comment text

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/order-close.js`
- Create: `tests/bin-lib/engine/order-close.test.js`
- Modify: `plugin/bin/lib/engine/issues.js`
- Modify: `tests/bin-lib/engine/call-permissions.test.js`
- Waived plugin/bin/lib/engine/claim.js: read only — Step 3's last bullet reads `CALL_PERMISSIONS` back and the new call-permissions test pins it; no row changes (see Record corrections).

**Interfaces:**
- Consumes: Task 1's `order.mergedClosing`; `order.listParts({ github, slug, number }) -> { parts: [{ repo, number, state }] } | { none: true } | { missing: true }` (throws `GithubError`).
- Produces (order-close.js):
  - `issues.closeIssue(github, slug, number, reason = 'completed') -> { ok: true } | { ok: false, detail }` (issues.js, call name `'close an issue'`).
  - `markerOf(repo, parent) -> '<!-- engine-order-closed {repo}#{parent} -->'`.
  - `orderToClose({ github, slug, parent }) -> { close: true, parts: [{ repo, number, pr }] } | { close: false } | { close: false, unreadable: true }` — parts in `listParts` order; stops at the first part that is not merged; `unreadable: true` for a part whose state is `unreadable` or a `listParts` that threw `GithubError`; `{ none }` and `{ missing }` are `{ close: false }`.
  - `commentText({ repo, parent, parts }) -> string` — the frame, `\n`, the marker.
  - order-close.js loads `./issues`, `./pulls`, `./order`, `./door` lazily through a `lib()` as order.js does, so status.js (Task 6) loads it without the GitHub modules.

- [ ] **Step 1: Write the failing tests** — create `tests/bin-lib/engine/order-close.test.js` with this fake (later tasks append to the file):

```js
'use strict';
// order-close.js (#7027): the engine closes the parent of an order, over a fake client of one repository whose issues form
// an order tree; every call name is recorded in w.calls, every write in w.writes, and w.down[call] answers that call 502.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const orderClose = require(path.join(LIB, 'order-close'));
const issues = require(path.join(LIB, 'issues'));
const claim = require(path.join(LIB, 'claim'));
const SLUG = 'thn-inc/claude-tweaks';
const ENGINE = 'engine-bot';
const WIDER = 'engine-takes-small: on\nengine-takes-wider: on\n';
const MARKER = '<!-- engine-order-closed thn-inc/claude-tweaks#7000 -->';
const FRAME = 'Every part of this order is merged: #7001 (pull request #7040), #7002 (pull request #7041), #7003 (pull request #7042), #7004 (pull request #7043), #7005 (pull request #7044). The engine closes this issue. Reopen it if the order is not finished.';
const merged = (pr, repo) => ({ state: 'CLOSED', stateReason: 'COMPLETED', closing: [{ number: pr, merged: true, baseRefName: 'main' }], ...(repo ? { repo } : {}) });
// issues: number -> { state, stateReason, parent, closing: [{ number, merged, baseRefName }], labels, repo }
function fakeWorld({ issues: list = {}, comments = [], events = [], policy = WIDER, unreadable = [] } = {}) { /* ... */ }
const fiveMerged = (extra = {}) => ({ 7000: { state: 'OPEN', parent: null }, ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [7001 + i, { ...merged(7040 + i), parent: 7000 }])), ...extra });
```

`fakeWorld` routes by call name: `'list the parts of an order'` pages the issues whose `parent` is the asked number, 100 a page (cursor = offset); `'read whether a blocking part is merged'` answers `{ defaultBranchRef: { name: 'main' }, issue: { state, stateReason, closedByPullRequestsReferences } }` (a number in `unreadable` answers 502); `'read the comments of an issue'` and `'read the history of an issue'` answer one JSON object per line (`{ id, user: { login, type }, body, created_at, updated_at }`, `{ id, event, actor, created_at }`) for the asked number; `'comment on an issue'` appends a comment by `ENGINE` at `w.clock`; `'close an issue'` sets the issue `CLOSED`; `'list open issues'` answers the open issues with `parent` and `subIssues: { totalCount }` and keeps the query in `w.listQueries`. Each of the two writes is also kept in `w.writes` as `{ call, args }`; `w.lines` starts empty for a `say`; `w.clock` starts at `Date.parse('2026-12-15T10:00:00Z')`. Task 3 adds `tmpDir(t)`: `fs.mkdtempSync(path.join(os.tmpdir(), 'order-close-'))`, removed in `t.after`. `github.issue(slug, n)` records `'read an issue'` (`w.down['read an issue']` throws `GithubError`), `fileAtMain(slug, p)` records `file {p}` and returns `{ text: policy, sha7 }` for `.claude-tweaks/policy.yml` (`policy: null` → `null`; `policy: 'bad'` throws `new claim.GithubError(p, 'a directory')`), `engineMatcher: () => (actor) => claim.isEngineLogin(ENGINE, actor, 'fixed')`, `for: () => github`. Any other call throws.

Tests (each name carries its clause ids):

```js
test('AC1.1, AC1.2, AC1.4, AC1.5: five merged parts give the fixed sentence frame, then the marker line', () => {
  const w = fakeWorld({ issues: fiveMerged() });
  const o = orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 });
  assert.deepEqual(o, { close: true, parts: [0, 1, 2, 3, 4].map((i) => ({ repo: SLUG, number: 7001 + i, pr: 7040 + i })) });
  assert.equal(orderClose.commentText({ repo: SLUG, parent: 7000, parts: o.parts }), `${FRAME}\n${MARKER}`);
  assert.equal(orderClose.markerOf(SLUG, 7000), MARKER);
});
test('AC2.1: a part whose closing pull request is still open keeps the order open, and the reading stops there', () => {
  const w = fakeWorld({ issues: fiveMerged({ 7003: { state: 'OPEN', parent: 7000, closing: [{ number: 7042, merged: false, baseRefName: 'main' }] } }) });
  assert.deepEqual(orderClose.orderToClose({ github: w.github, slug: SLUG, parent: 7000 }), { close: false });
  assert.equal(w.calls.filter((c) => c === 'read whether a blocking part is merged').length, 3, 'stops at #7003');
});
test('AC3.1: a part closed as not planned with no merged pull request keeps the order open', () => { /* 7003: CLOSED, NOT_PLANNED, closing [] -> { close: false } */ });
test('AC3.2: a part closed by hand as completed counts as merged and is listed as (closed as completed)', () => {
  // 7003: CLOSED, COMPLETED, closing [] -> parts[2].pr === null, and the comment holds '#7003 (closed as completed), #7004'
});
test('AC4.1: a part whose merged state cannot be read keeps the order open, read as unreadable', () => {
  // unreadable: [7003] -> { close: false, unreadable: true }; a listParts 502 (w.down['list the parts of an order']) -> the same
});
test('a part in another repository is named owner/name#N, its pull request too', () => {
  // 7002: { ...merged(655, 'thn-inc/dispatch'), parent: 7000 } -> the comment holds '#7001 (pull request #7040), thn-inc/dispatch#7002 (pull request thn-inc/dispatch#655), #7003'
});
test('the parts of an order are read on every page', () => {
  // 150 merged parts under 7000 -> close: true with 150 parts; two 'list the parts of an order' calls
});
test('closeIssue sends PATCH repos/{slug}/issues/{n} with state=closed and state_reason=completed under close an issue', () => {
  const calls = [];
  const ok = { api: (args, call) => { calls.push([args, call]); return { stdout: '{}', failure: null, status: null }; } };
  assert.deepEqual(issues.closeIssue(ok, SLUG, 7000), { ok: true });
  assert.deepEqual(calls, [[['--method', 'PATCH', 'repos/thn-inc/claude-tweaks/issues/7000', '-f', 'state=closed', '-f', 'state_reason=completed'], 'close an issue']]);
  const no = { api: () => ({ stdout: null, failure: null, status: 403, error: 'gh: Forbidden (HTTP 403)' }) };
  const r = issues.closeIssue(no, SLUG, 7000);
  assert.equal(r.ok, false);
  assert.match(r.detail, /^closing #7000: /);
});
```

Append to `tests/bin-lib/engine/call-permissions.test.js`:

```js
test('#7027: every call the order closer makes is held at its permission', () => {
  for (const [name, permission, level] of [
    ['close an issue', 'issues', 'write'], ['comment on an issue', 'issues', 'write'], ['list the parts of an order', 'issues', 'read'],
    ['read whether a blocking part is merged', 'pull_requests', 'read'], ['read the comments of an issue', 'issues', 'read'],
    ['read the history of an issue', 'issues', 'read'], ['list open issues', 'issues', 'read'], ['read an issue', 'issues', 'read'],
    ['read a file on a branch', 'contents', 'read'],
  ]) assert.deepStrictEqual({ ...claim.CALL_PERMISSIONS[name] }, { permission, level }, name);
});
```

This guard passes at once (the table already holds every row); its discrimination is checked in Step 4 by deleting the `'close an issue'` row in a scratch copy and seeing it red.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/order-close.test.js`
Expected: FAIL — "Cannot find module '.../order-close'".

- [ ] **Step 3: Implement**

- `issues.closeIssue(github, slug, number, reason = 'completed')` in `plugin/bin/lib/engine/issues.js`, beside `closePull`: argv exactly as the test pins; `{ ok: false, detail: \`closing #${number}: ${why(r)}\` }` on failure; export it.
- `plugin/bin/lib/engine/order-close.js` with `markerOf`, `orderToClose`, `commentText`. A part's text is `#n` when `part.repo.toLowerCase() === slug.toLowerCase()`, else `${part.repo}#n`; its tail is `(pull request ${prSame ? '#' : part.prRepo + '#'}${pr})`, `prSame` meaning `part.prRepo` equals the parent's `slug` (case-insensitive), or `(closed as completed)` for `pr === null` — the pull request is named by its own repository (`prRepo` from Task 1), never by the part's (plan review). `orderToClose`'s `parts` rows carry `{ repo, number, pr, prRepo }`; a Task 2 test pins a same-repository part whose closing pull request lives in another repository. `orderToClose` catches only `GithubError` from `listParts` (a `NoCredentialError` passes through). Header comment: what the module owns, that every call is named in claim.js's table, that it makes two writes (`'comment on an issue'`, `'close an issue'`) and requires nothing that spawns at load.
- The closeIssue argv is a GitHub write with no safe read-only form, so it is not run live here: it is the endpoint and flag shape `period.js`'s module-local `closeIssue` (`state_reason=not_planned`) and the identity proof's `closeProofIssue` already send, with `completed` in place of `not_planned` — recorded as unverified live (see After the last task).
- Read back `claim.CALL_PERMISSIONS['close an issue']` (`{ permission: 'issues', level: 'write' }`) — the Gotchas' "ASSUMPTION — verify at build" — and record that the identity proof already makes `'close an issue'` (`tools/engine-identity-proof.js`, `closeProofIssue`), so the proof's roster needs no new row. Running the proof against the scratch repository (`docs/engine-setup.md` step 10) needs the maintainer's credentials: it is listed as an open risk, not done here.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/order-close.test.js`
Expected: PASS. Then `node --test tests/bin-lib/engine/call-permissions.test.js` PASS (the source scan sees the new literals `'close an issue'`, `'list open issues'`), and with `'close an issue'` removed from a scratch copy of the table the new test fails.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/issues.js plugin/bin/lib/engine/order-close.js tests/bin-lib/engine/order-close.test.js tests/bin-lib/engine/call-permissions.test.js
git commit -m "Add closeIssue and orderToClose — when every part of an order is merged, and the comment that says so (#7027)"
```

### Task 3: `closeOrder` — once only, then the closed list

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/order-close.js`
- Test: `tests/bin-lib/engine/order-close.test.js`

**Interfaces:**
- Consumes: Task 2's `orderToClose`, `commentText`, `markerOf`, `issues.closeIssue`; `issues.postComment`; `pulls.comments(github, slug, n) -> [{ id, login, type, body, createdAt, updatedAt }]`; `pulls.issueEvents(github, slug, n) -> [{ id, event, actor, createdAt }]`; `pulls.engineMatcher(github, slug)`; `github.issue(slug, n).state`; `files.isoOf`, `files.readText`, `files.writeJsonAtomic`; `shapes.isIsoTime`, `shapes.isSlug`.
- Produces:
  - `CLOSED_ORDERS_FILE = 'closed-orders.json'`, `KEEP_PER_REPO = 20`.
  - `closeOrder({ github, slug, parent, dir, now, say = () => {} }) -> { outcome, detail? }`, outcome one of `'closed' | 'not-merged' | 'unreadable' | 'reopened' | 'already-closed' | 'post-failed' | 'close-failed'`.
  - `readClosedOrders(dir) -> [{ repo, number, parts, closedAt }]` (file order; `[]` for a missing file, text that is not JSON, `v !== 1`, or any row that fails `isSlug`/positive integer `number`/positive integer `parts`/`isIsoTime`).
  - `recordClosed(dir, { repo, number, parts, closedAt })` — appends, keeps the newest 20 of that `repo`, writes `{ v: 1, orders }` atomically.

The order of one look, and what each failure does:

| Call | Failure | Next move | Line (`say`) |
|---|---|---|---|
| `orderToClose` | a part not merged / unreadable / parts read failed | stop: `not-merged` / `unreadable` | none |
| `pulls.comments` | `GithubError` | stop: `unreadable` | `{slug}: order #{parent} could not be read ({detail}); read again at the next look` |
| `pulls.issueEvents` (only when the engine's marker is there) | `GithubError` | stop: `unreadable` | the same |
| `github.issue(slug, parent)` | `GithubError` | stop: `unreadable` | the same |
| — | the parent is not `OPEN` | stop: `already-closed` | none |
| `issues.postComment` (no marker yet) | `{ ok: false }` | stop: `post-failed`; the next look posts then closes | `{slug}: order #{parent}: the closing comment could not be posted ({detail}); tried again at the next look` |
| `issues.closeIssue` | `{ ok: false }` | stop: `close-failed`; the next look finds the marker, no `reopened` after it, and closes only | `{slug}: order #{parent}: commented, but the issue could not be closed ({detail}); closed at the next look` |
| `recordClosed` | an fs error | outcome stays `closed` | `{slug}: order #{parent} is closed, but engine status cannot list it ({message})` |

On `closed`: `{slug}: order #{parent} is closed: every part is merged`. A `NoCredentialError` from any read passes through to the caller.

- [ ] **Step 1: Write the failing tests** — append to `tests/bin-lib/engine/order-close.test.js` (a `tmpDir(t)` helper makes the engine folder; `look = (w, dir) => orderClose.closeOrder({ github: w.github, slug: SLUG, parent: 7000, dir, now: () => new Date(w.clock), say: (l) => w.lines.push(l) })`):

```js
test('AC1.3: closeOrder posts the one comment, then closes the issue as completed, then records the close', (t) => {
  const w = fakeWorld({ issues: fiveMerged() }); const dir = tmpDir(t);
  assert.deepEqual(look(w, dir), { outcome: 'closed' });
  assert.deepEqual(w.comments.filter((c) => c.number === 7000).map((c) => [c.login, c.body]), [[ENGINE, `${FRAME}\n${MARKER}`]]);
  assert.deepEqual(w.writes.map((x) => x.call), ['comment on an issue', 'close an issue'], 'the comment before the close');
  assert.equal(w.issues.get(7000).state, 'CLOSED');
  assert.deepEqual(orderClose.readClosedOrders(dir), [{ repo: SLUG, number: 7000, parts: 5, closedAt: new Date(w.clock).toISOString() }]);
});
test('AC4.1: an unreadable part means no comment and no close; the next look, readable, closes', (t) => { /* unreadable [7003] -> 'unreadable', no writes; w.unreadable.clear() -> 'closed' */ });
test('AC5.1: a parent the maintainer reopened after the engine\'s marker is neither commented on nor closed', (t) => {
  // comments: { number: 7000, login: ENGINE, type: 'Bot', body: `${FRAME}\n${MARKER}`, createdAt: '2026-12-14T10:00:00Z' };
  // events: closed 2026-12-14T10:00:05Z by ENGINE, reopened 2026-12-14T12:00:00Z by 'maintainer'; 7000 OPEN
  // -> { outcome: 'reopened' }, w.writes [], 7000 OPEN
});
test('AC5.2: the marker in a comment by another login does not count: the engine posts its own comment and closes', (t) => {
  // the same comment with login 'someone', type 'User', and the reopened event -> 'closed'; one comment by ENGINE; 'read the history of an issue' never called
});
test('AC6.1: a close that failed after the comment is completed at the next look with no second comment', (t) => {
  // w.down['close an issue'] -> 'close-failed', one comment, 7000 OPEN; delete w.down[...] -> 'closed', still one comment, 7000 CLOSED
});
test('AC6.1: the marker line ending in CRLF still counts', (t) => { /* the engine's marker comment with .replace(/\n/g, '\r\n'), no reopened -> 'closed' with no second comment */ });
test('AC7.1: a parent above the risk floor carrying parent-issue is closed like any other, with no label read', (t) => {
  // 7000 labels ['parent-issue', 'risk:high'] -> 'closed'; w.calls holds no 'read the labels of an issue' and no 'read the grant history'
});
test('AC8.1: a failed comments read means no comment and no close; the next look closes', (t) => {
  // w.down['read the comments of an issue'] -> 'unreadable', no writes, one line /could not be read/; cleared -> 'closed'
});
test('a post that fails is retried at the next look: post, then close', (t) => { /* w.down['comment on an issue'] -> 'post-failed', no close; cleared -> 'closed', one comment */ });
test('a parent closed between the reads and the writes is left alone', (t) => { /* fiveMerged, 7000 CLOSED at github.issue -> 'already-closed', w.writes [] */ });
test('a failed events read after the marker means no close', (t) => { /* engine marker, w.down['read the history of an issue'] -> 'unreadable', no writes */ });
test('closed-orders.json: a missing, broken or foreign-version file reads as none; at most 20 per repository, its oldest dropped', (t) => {
  // readClosedOrders on no file, on 'not json', on { v: 2, orders: [] } -> []; 21 recordClosed for SLUG and 1 for 'acme/other'
  // -> SLUG keeps numbers 2..21 in file order, acme/other keeps its row; the file is written through a temp file (no '.tmp-' left in dir)
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/order-close.test.js`
Expected: FAIL — "orderClose.closeOrder is not a function" (Task 2's tests still pass).

- [ ] **Step 3: Implement `closeOrder`, `readClosedOrders` and `recordClosed` in `plugin/bin/lib/engine/order-close.js`**

The look follows the table above, in that order. The engine's marker comment is the newest comment whose author `pulls.engineMatcher(github, slug)` accepts (`isMine(c.login)`, the matcher made once before the loop) and one of whose lines, split on `/\r?\n/` and trimmed, equals `markerOf(slug, parent)`. With it, `reopened` is any `issueEvents` row `event === 'reopened'` whose `createdAt` is later than the marker comment's (`Date.parse`); a marker comment with no `createdAt` takes every `reopened` row as later. The parent's state is read with `github.issue(slug, parent)` immediately before the first write (the Gotchas' race with v6's reconciler). `closedAt` is `files.isoOf(now)`; `parts` is `o.parts.length`. `readClosedOrders` reads through `files.readText` (`null` for a missing file) inside a `try` (it throws for a directory or a link: read as none), never `fs.existsSync` (`tests/path-guard-conformance.test.js`); `recordClosed` writes through `files.writeJsonAtomic`.

Proof(auth): this part makes its two GitHub writes only under names CALL_PERMISSIONS already holds at issues: write — 'comment on an issue' (issues.postComment) and 'close an issue' (issues.closeIssue, PATCH state=closed state_reason=completed, the same endpoint period.js closes with) — so the engine's token gains no permission and claim.js refuses any other name before a child starts; and the once-only marker is trusted only from a comment whose author pulls.engineMatcher(github, slug) accepts (claim.js isEngineLogin against the engine's own login, in each of the hub's spellings), so a marker in another login's comment can neither suppress a close (AC5.2's test: the engine posts its own comment and closes) nor turn a fresh order into a close-only, while a reopen by anyone only stops the engine closing again (the fail-safe direction).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/order-close.test.js`
Expected: PASS. Then prove the once-only guards by reverting each in a scratch edit and re-running: drop the `isMine` filter → AC5.2 red; drop the `reopened` check → AC5.1 red; drop the state read → "a parent closed between the reads and the writes" red; post again on a marker → AC6.1 red.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/order-close.js tests/bin-lib/engine/order-close.test.js
git commit -m "Add closeOrder — comment, then close, once only by the engine's own marker, then closed-orders.json (#7027)"
```

### Task 4: The hourly look per repository

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/order-close.js`
- Modify: `plugin/bin/lib/engine/loop.js`
- Test: `tests/bin-lib/engine/order-close.test.js`
- Test: `tests/bin-lib/engine/loop.test.js`
- Test: `tests/bin-lib/engine/answer-read-engine.test.js` (runs `engine run`: no stub needed, its world has no policy file, so the look reads the policy file and stops; run unchanged)
- Test: `tests/bin-lib/engine/account-pick-engine.test.js` (drives the loop the same way; run unchanged)

**Interfaces:**
- Consumes: Task 3's `closeOrder`; `door.readSetting(github, slug) -> { setting: { small, wider }, settingUnread }`; `issues.listOpenIssues(github, slug) -> { issues: [{ number, subIssues }] }`.
- Produces: `ORDER_LOOK_MS = 60 * 60 * 1000`; `lookRepo({ github, slug, dir, now, say }) -> { looked: number }` — reads the setting first; `settingUnread` or `!setting.wider` returns `{ looked: 0 }` with no further call; else one unfiltered, uncapped `listOpenIssues`, then `closeOrder` for every listed issue with `subIssues > 0` (a `GithubError` from the list propagates; `NoCredentialError` passes through). `runLoop` gains `deps.lookOrders` (default `orderClose.lookRepo`), the test seam `deps.upkeep` already sets the pattern for.

- [ ] **Step 1: Write the failing tests**

Append to `tests/bin-lib/engine/order-close.test.js`:

```js
test('AC9.1: with the setting line absent lookRepo reads the policy file and nothing for parents', (t) => {
  for (const policy of [null, 'engine-takes-small: on\n', 'engine-takes-wider: on\n', 'bad']) {
    const w = fakeWorld({ issues: fiveMerged(), policy });
    assert.deepEqual(orderClose.lookRepo({ github: w.github, slug: SLUG, dir: tmpDir(t), now: () => new Date(w.clock), say: () => {} }), { looked: 0 }, String(policy));
    assert.deepEqual(w.calls, ['file .claude-tweaks/policy.yml'], String(policy));
  }
});
test('lookRepo lists every open issue, unfiltered and uncapped, and closes each order whose parts are merged', (t) => {
  // fiveMerged() plus order 7100 (OPEN) with one open part 7101, plus issue 7200 with no sub-issues
  // -> { looked: 2 }; 7000 CLOSED, 7100 OPEN; w.listQueries.every((q) => !/labels:/.test(q)); no 'read the comments of an issue' for 7200
});
```

Append to `tests/bin-lib/engine/loop.test.js` (its `loopWorld`, `loopCli`, `W`; the world's policy file is `w.files.set('.claude-tweaks/policy.yml', { text: 'engine-takes-small: on\nengine-takes-wider: on\n', sha7: 'bbbbbbb' })`):

```js
test('#7027: the loop looks at each repository\'s orders once an hour', async (t) => {
  const w = loopWorld(t, { granted: false });
  const looks = [];
  const c = loopCli(w, { lookOrders: ({ slug }) => { looks.push([slug, w.now]); return { looked: 0 }; }, onSleep: (_c, n) => { w.tick(30 * 60 * 1000); return n > 2 ? 'stop' : null; } });
  assert.strictEqual(await engineCli.run(['run'], c.deps), 130, textOf(c.out));
  assert.deepStrictEqual(looks, [[W.SLUG, W.START], [W.SLUG, W.START + 60 * 60 * 1000]]);
});
test('#7027 AC9.1: in the loop, with the setting line absent, no call is made for parents', async (t) => {
  // w.issues.set(7000, W.goodIssue({ number: 7000, title: 'The order', labels: [], subIssues: 1 })); part 7001 { parent: 7000, state: 'CLOSED', closingPulls: [{ number: 60, merged: true, baseRefName: 'trunk' }] }
  // no policy file -> no gh call whose args hold 'subIssues(first:100', no comment on 7000, 7000 OPEN
});
test('#7027: in the loop, with the setting line on, an order the session lane merged is closed with one comment', async (t) => {
  // the same world with the policy file -> one comment on 7000 by engine-bot whose body is
  // 'Every part of this order is merged: #7001 (pull request #60). The engine closes this issue. Reopen it if the order is not finished.\n<!-- engine-order-closed acme/widgets#7000 -->'
  // 7000 CLOSED; the line 'acme/widgets: order #7000 is closed: every part is merged' printed once; closed-orders.json holds the row
});
test('#7027: a failed order look prints one line and the loop goes on', async (t) => {
  // lookOrders throws new claim.GithubError('open issues of acme/widgets', 'boom') -> one line naming it, exit 130 on the second sleep
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/order-close.test.js`
Expected: FAIL — "orderClose.lookRepo is not a function". (`node --test tests/bin-lib/engine/loop.test.js` also fails its four `#7027` tests: `lookOrders` is never called.)

- [ ] **Step 3: Implement**

- `lookRepo` and `ORDER_LOOK_MS` in `order-close.js` as the Interfaces say.
- In `runLoop` (`plugin/bin/lib/engine/loop.js`), right after the Engine settings upkeep loop: a `Map` `ordersLookedAt` (repository → ms) made beside `settingsNoted`; for each repository of `list.repos` with no note and `mayTake(repo)` (the upkeep's own rule), when it has no entry or `files.msOf(deps.now) - entry >= ORDER_LOOK_MS`: set the entry first (a failed look waits the hour too, so a down GitHub is not asked every 30 seconds), then call `(deps.lookOrders || orderClose.lookRepo)({ github, slug: repo, dir, now: deps.now, say: (l) => out(collapse(sayScrub(l), 300)) })`. A `NoCredentialError` goes to `tokenGate.refused(repo, err)` as the upkeep's does; a `GithubError` prints `${repo}: the orders could not be read (${collapse(err.message, 200)}); looked at again in an hour` through `sayScrub`; anything else is thrown. Add a header bullet for the look. Require `./order-close` at the top (its GitHub modules load lazily).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/order-close.test.js`
Expected: PASS; then `node --test tests/bin-lib/engine/loop.test.js` PASS, every test (the world has no policy file by default, so every older loop test makes only one more `fileAtMain` read per repository per hour — run the whole file, not only the new tests); then `node --test tests/bin-lib/engine/answer-read-engine.test.js` and `node --test tests/bin-lib/engine/account-pick-engine.test.js` PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/order-close.js plugin/bin/lib/engine/loop.js tests/bin-lib/engine/order-close.test.js tests/bin-lib/engine/loop.test.js
git commit -m "Look at each repository's orders once an hour — a part the session lane merged closes its order too (#7027)"
```

### Task 5: The look right after a part lands

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/order-close.js`
- Modify: `plugin/bin/lib/engine/merge.js`
- Test: `tests/bin-lib/engine/merge.test.js`

**Interfaces:**
- Consumes: Task 3's `closeOrder`; `door.readSetting`; `checkpoint.readAdmit(itemDir)` (the admit plan; `order` is `{ number, title, body } | null`).
- Produces: `lookAfterLand({ github, slug, parent, dir, now, say }) -> { outcome }` — reads the setting first (`settingUnread` or `!wider` → `{ outcome: 'off' }`, no further call), then `closeOrder`; only a `GithubError` (by `err.name`) is caught and said as `${slug}: order #${parent} was not looked at after the land (${message}); the hourly look reads it`, returning `{ outcome: 'unreadable' }`; anything else is thrown — a `NoCredentialError` included, so a token refused right after a land reaches `landStep`'s existing refusal path exactly as Task 4's loop hands it to `tokenGate.refused` (plan review: one handling of a refused token for both looks). A Task 5 test pins that a `NoCredentialError` from the look is not swallowed.

Sole-site check: `rg -n "squashMerge\(" plugin/bin` shows `landStep` as the only caller of the merge (merge.js header: "`land` is the only caller of squashMerge"), so the look sits there once.

- [ ] **Step 1: Write the failing tests** — append to `tests/bin-lib/engine/merge.test.js` (import `goodIssue` from `./engine-world`; a helper `partOf(w, { order = true } = {})` after `opened(t)`: when `order`, rewrite `admit.json` in `w.itemDir` with `order: { number: 7000, title: 'The order', body: '' }`, `w.issues.set(7000, goodIssue({ number: 7000, title: 'The order', labels: [], subIssues: 1 }))`, `w.issues.get(7).parent = 7000`, and a getter `closingPulls` on #7 answering `[{ number: PR, merged: w.pulls.get(PR).merged === true, baseRefName: 'trunk' }]`):

```js
test('#7027 AC1.3: right after the land, an order whose every part is merged is closed with one comment', async (t) => {
  const w = await opened(t);
  partOf(w);
  w.files.set('.claude-tweaks/policy.yml', { text: 'engine-takes-small: on\nengine-takes-wider: on\n', sha7: 'bbbbbbb' });
  ciRun(w);
  const r = await go(w);
  assert.strictEqual(r.end, 'merged');
  const mine = w.comments.filter((c) => c.number === 7000);
  assert.deepStrictEqual(mine.map((c) => c.body), ['Every part of this order is merged: #7 (pull request #50). The engine closes this issue. Reopen it if the order is not finished.\n<!-- engine-order-closed acme/widgets#7000 -->']);
  const close = w.writes.filter((x) => x.method === 'PATCH' && x.path === 'repos/acme/widgets/issues/7000');
  assert.deepStrictEqual(close.map((x) => [x.fields.state, x.fields.state_reason]), [['closed', 'completed']]);
  assert.strictEqual(w.issues.get(7000).state, 'CLOSED');
  assert.ok(w.lines.some((l) => l.includes('acme/widgets: order #7000 is closed: every part is merged')), w.lines.join('\n'));
});
test('#7027 AC9.1: right after the land, with the setting line absent, no call is made for the order', async (t) => {
  // partOf(w), no policy file -> no w.calls gh entry whose args hold 'subIssues(first:100' or 'repos/acme/widgets/issues/7000/comments'; 7000 OPEN
});
test('#7027: an item whose admit plan names no order makes no order call after the land', async (t) => {
  // partOf(w, { order: false }): admit.json keeps order: null, with the policy file on -> no gh call whose args hold 'subIssues(first:100'
  // and none naming 'repos/acme/widgets/issues/7000/comments'; 7000 OPEN (only the admit-order guard decides here)
});
test('#7027: a failed look after the land leaves the land recorded and says one line', async (t) => {
  // partOf(w) with the policy file and w.commentReadsDown = true -> r.end 'merged', the checkpoint past merge · land, 7000 OPEN, one line /order #7000 could not be read/
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/merge.test.js`
Expected: FAIL after Step 1 — the four `#7027` tests fail (no comment on #7000, no policy read gate); every older test passes.

- [ ] **Step 3: Implement**

- `lookAfterLand` in `order-close.js` as the Interfaces say.
- In `landStep` (`plugin/bin/lib/engine/merge.js`), after the `say(s, \`... merged as ...\`)` line and before `return null`: read the admit plan with `checkpoint.readAdmit(s.itemDir)` inside a `try` (a damaged `admit.json` is no order); when `plan && plan.order && Number.isInteger(plan.order.number)`, call `orderClose.lookAfterLand({ github: s.github, slug: s.slug, parent: plan.order.number, dir: s.dir, now: s.now, say: (l) => say(s, l) })`. Nothing else in the land changes: the move is already written, so a kill during the look leaves the hourly look to close the order.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/merge.test.js`
Expected: PASS, every test. Then run the other suites that drive a land, unchanged by design (no order → no call): `node --test tests/bin-lib/engine/merge-run-again.test.js`, `node --test tests/bin-lib/engine/once.test.js`, `node --test tests/bin-lib/engine/accept.test.js` — PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/order-close.js plugin/bin/lib/engine/merge.js tests/bin-lib/engine/merge.test.js
git commit -m "Look at a part's order right after its land — the parent closes as soon as its last part merges (#7027)"
```

### Task 6: "orders the engine closed" in engine status, and the documents

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/status.js`
- Modify: `docs/engine-files.md`
- Modify: `docs/plugin-structure.md`
- Test: `tests/bin-lib/engine/status.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Consumes: Task 3's `readClosedOrders(dir)`, `recordClosed(dir, row)`, `CLOSED_ORDERS_FILE`.
- Produces: `SECTIONS.closed = 'orders the engine closed'`; the section printed right after the waits section (after `working` when there are no waits) only when `readClosedOrders(dir)` has rows, one `row(label({ repo, number }), \`${parts} of ${parts} parts merged · closed ${closedAt.slice(0, 10)}\`)` per row in file order. No GitHub call; no change to `code`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/bin-lib/engine/status.test.js` (require `order-close` from `LIB`; the row is written by the real writer):

```js
test('AC10.1: engine status prints the orders the engine closed as walk 2 draws them', (t) => {
  const w = world(t);
  orderClose.recordClosed(w.dir, { repo: 'thn-inc/claude-tweaks', number: 6980, parts: 5, closedAt: '2026-12-15T10:00:00.000Z' });
  const r = ask(w);
  const at = r.lines.indexOf('orders the engine closed');
  assert.ok(at > 0, r.lines.join('\n'));
  assert.deepStrictEqual(r.lines.slice(at - 1, at + 2), ['', 'orders the engine closed', '  thn-inc/claude-tweaks #6980   5 of 5 parts merged · closed 2026-12-15']);
  assert.strictEqual(r.lines.indexOf('working') < at, true, 'after working');
});
test('#7027: no orders section for a broken closed-orders.json', (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.dir, 'closed-orders.json'), 'not json');
  assert.ok(!ask(w).lines.includes('orders the engine closed'));
});
```

Append to `tests/bin-lib/engine/engine-files-doc.test.js`:

```js
test('#7027: the Paths table has a closed-orders.json row naming its shape, its cap, its writer and engine status', () => {
  const row = tableRows(docText(), 'Paths').find((cells) => cells[0] === '`closed-orders.json`');
  assert.ok(row, 'a Paths row for closed-orders.json');
  const rest = row.slice(1).join(' | ');
  for (const k of ['`{v: 1, orders}`', '`repo`', '`number`', '`parts`', '`closedAt`', 'at most 20', 'order-close.js', 'engine status']) assert.ok(rest.includes(k), k);
  assert.strictEqual(require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'order-close')).CLOSED_ORDERS_FILE, 'closed-orders.json');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: FAIL after Step 1 — AC10.1 finds no "orders the engine closed" line. (`node --test tests/bin-lib/engine/engine-files-doc.test.js` also fails its `#7027` test: no row.)

- [ ] **Step 3: Implement**

- `status.js`: require `./order-close`; add `SECTIONS.closed`; build the rows from `readClosedOrders(dir)`; splice `...(closedRows.length ? section(SECTIONS.closed, closedRows) : [])` right after the waits section in `lines`. AC6.1's existing assertion (no such line when nothing is written) stays as it is.
- `docs/engine-files.md` Paths table: one row after the `bases/{owner}-{name}/work/` row (anchor on that row's line end):
  `| \`closed-orders.json\` | In the engine's folder; the orders whose parent the engine closed (#7027), \`{v: 1, orders}\`, each \`{repo, number, parts, closedAt}\` (\`parts\` the count of the order's parts, all merged at the close; \`closedAt\` an ISO 8601 time with a zone), at most 20 per \`repo\`, that repository's oldest dropped. Written atomically after a close by the engine process that holds the lock; a missing file, one that does not parse, or one whose \`v\` is not 1 is read as no closed orders | the engine, through \`order-close.js\` | \`engine status\` ("orders the engine closed") |`
- `docs/plugin-structure.md`, the `plugin/bin/lib/engine/` entry: after the `order.js (#7026 — ...)` item insert `order-close.js (#7027 — the engine closes an order's parent: \`orderToClose\`, whether every part is merged and by which pull request, through order.js's \`mergedClosing\`; \`closeOrder\`, the one comment then the close, once only by the engine's own \`engine-order-closed\` marker; \`lookRepo\`, the loop's hourly look, and \`lookAfterLand\`, Merge's look after a part lands, both behind \`engine-takes-wider\`; \`closed-orders.json\`'s \`readClosedOrders\`/\`recordClosed\`, which \`engine status\` reads), `; and add `closeIssue` to the `issues.js (#6388 — ...)` item's list.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: PASS; then `node --test tests/bin-lib/engine/engine-files-doc.test.js` PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/status.js docs/engine-files.md docs/plugin-structure.md tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-files-doc.test.js
git commit -m "Print the orders the engine closed in engine status, and document closed-orders.json (#7027)"
```

## After the last task

- Bring the branch up to date with main (sibling parts change `loop.js`, `status.js`, `claim.js`, `docs/engine-files.md`); keep both parts' additions, then push and read the whole suite's verdict from the PR's CI (the tree-walking scans — `call-permissions`, `grant-reads`, `ready-gate-callers-conformance` — are not selected by a local impact run).
- Open risk handed to the maintainer: the identity proof against the scratch repository (`docs/engine-setup.md` step 10) is the only live check that `PATCH ... state_reason=completed` passes under the hub's six permissions; this plan verifies the table row and the proof's existing `'close an issue'` step, not a live call.
