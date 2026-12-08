# The engine's line, set-aside and priority-first Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the `set-aside` label, the off-by-default `priority-first` order switch, and a new `line` event that publishes each repository's line to the hub (record #6816).

**Architecture:** The loop's one backlog list call moves from #6812's `size:low` filter to `ready`; one `adminLabels.grantStates` call per pass reads six labels; `candidatesOf` partitions the result into candidates, waiting, set-aside, larger and unread; `orderCandidates` gains a per-repository priority rank; the loop writes a `line` event per repository when its canonical text changes. `admit` refuses a counted `set-aside` before any claim. `engine report` prints the day a repository's order changed.

**Tech Stack:** Node 18+ CommonJS under `plugin/bin/lib/engine/`, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-08T064654-spec-6816/work/6816-spec.md` (record #6816 body: Deliverables, Acceptance Criteria 1-19, Technical Approach, Gotchas). Read with this plan.

## Global Constraints

- The plugin payload is `plugin/` only. `plugin/engine/examples/events.jsonl` ships; `docs/` and `tests/` do not.
- Event kind `line`: `repo` set, `item` null. Required: `orderBy`, `line`, `waiting`, `setAside`, `larger`. Optional: `wouldBe`, `moved`, `note`, `capped`, `unread`. Entry fields in this order: `number`, `title`, `priority`, `merge`, `grantedAt`, `counted`, `notCounted`, `taken` (types: the spec's Data / API Surface tables, verbatim).
- New refused reason `set-aside`, text `{owner/repo}#{n} is set aside: put it back to have it taken`.
- Report lines, verbatim: `{owner/repo}: the line takes priority first since {YYYY-MM-DD}` and `{owner/repo}: the line takes the oldest grant first again since {YYYY-MM-DD}`.
- Cap line, verbatim: `{owner/repo}: more than 1000 ready issues; the oldest were not read this pass` (the number is `FETCH_LIMIT`, interpolated, never typed).
- Rank: `priority:high` 0, `priority:medium` or none 1, `priority:low` 2, only when the item's repository has `priority-first` on; 1 for every item of a repository that has it off. Total key: `(rank, merge first, oldest grant, unknown grant last, number, repository)`.
- Every count (event kinds, refused reasons, example lines, the doc's count word, kinds-table rows) is main's value at merge time plus this part's addition, never a literal copied from this plan (AC15).
- Entry `title` is cut to 100 characters with `collapse`; absent optional fields are left out, never written as `null`; an empty `notCounted` is left out.
- Commit style: `{Verb} {what} — {detail}`, each commit message ends with `(#6816)`.
- No new GitHub call and no new call name: the loop reuses `list open issues`, `read the grant history` and the reads inside `settings.readSettings`; `admit` reuses `pulls.issueEvents` and `pulls.permissionOf`. So `engine-github-call-naming`'s call table needs no row.

### Governing project skills (quoted verbatim; read the whole skill before the task)

`engine-label-reads` (Tasks 2, 3: `admin-labels.js`, `admit.js`, `loop.js`, `grant-reads.test.js`):

> A `grantStates` entry is null when its batch failed, a permission read null, or the window is full (`hasPreviousPage`) with no counted change in it. Treat it as unreadable and say so (the loop names those issues on its own line); never fold it into ungranted, which would drop a real grant silently, nor into granted.

> Pass one `permissions` Map across issues in a pass so a login is asked once.

> Making another label count means widening `GRANT_TOKEN` there, adding a planted row to its go-red self-test, and reading the label through `grantStates`'s `labels`.

> A test of an ungranted or unreadable case must therefore write its own history for the label; adding the label alone yields a granted issue.

> | Running only the touched module's suites | The tree-walking scans (grant-reads, ready-gate callers) are not selected; #6812's build met two such failures (3dce39c77f) |

`versioned-contract-release-fixture` (Task 1: `shapes.js`, `plugin/engine/examples/events.jsonl`):

> A dropped required field, a new value or a new event kind passes the pins but can still break such a copy (#6807's `word` kind), so a change like that needs a release note. A new kind is also a contract change: it updates `docs/engine-files.md`'s kind count in both places it is stated, which `engine-files-doc.test.js` pins.

> Release 1 has shipped (v6.182.0), so `release-1/` and its literals are frozen: never edit or re-copy them.

`bin-source-scan-conformance` (Task 6):

> A new suite that imports the stripper is itself a caller, and two hand-written lists must name it by test-file stem: the header comment of `tests/helpers/strip-comments.js` and `parse-signal-discipline` item 15. `tests/strip-comments-callers-twin.test.js` pins both to the tree, so a suite added without them goes red on its first full run (#4153's `owner-pid-probe` suite cost a fix commit and a second full run this way). Add the stem to both lists in the commit that adds the suite. If the suite reads a source file as text, read it through `readText` from `tests/helpers/read-skill.js`, not a raw `fs.readFileSync`: `raw-markdown-read` flags the raw read.

> A scan reports `misparsed` and `unparseable` as an offender, with `STRIPPER_VERDICT_MESSAGES[verdict]` as the text.

> `assert.deepEqual(offenders, [])` over the walk also passes when the matcher matches nothing. For a scan that matches compliant and non-compliant sites alike, assert a lower bound on matches across the tree, and make the message say what a low count means.

`engine-output-path-scrubbing` (Task 4: the `line` event's `note` text leaves the machine):

> `makeTokenGate` now builds the pair itself: `pathScrubber(dir)` for the event text and `pathScrubber(dir, { engineFolder: false })` for the printed line, each from the unscrubbed text, each cut to 300. A new gate whose text can hold a path does the same.

`skill-prose-conformance-tests` (Task 6 reads `plugin/skills/**/*.md` as prose):

> Read governed markdown through `tests/helpers/read-skill.js`'s `readText()`, never a private `fs.readFileSync(p, 'utf8')`.

Skills checked and not applicable: `engine-crash-and-signal-tests` (the `line` write is not a move of the step machine: a kill between the append and the in-memory Map update only republishes the same line after the restart, which a new process does anyway); `engine-github-call-naming` and `gh-api-module-pattern` (no new call); `station-event-producer-addition` (that is `.claude-tweaks/station-events.jsonl`, not the engine's events); `regex-scan-linearity` (covers `plugin/bin/` and `tools/`; Task 6's matchers live in `tests/`).

## Premises probed against main (folded in)

- Merged names, confirmed in the worktree: `plugin/bin/lib/engine/admin-labels.js` exports `labelState(events, label, permissionOf, isEngine)` -> `{ on, at, by, notCounted: [{ event, by, type, at }], unreadable }`, `buildGrant`, `grantStates({ github, slug, numbers, labels, permissions })` -> `Map<number, Map<label, labelState | null>>` (null per label, not per issue), `grantVerdict(build, merge)` and `noticeNotCounted`. `plugin/bin/lib/engine/settings.js` exports `readSettings(github, slug)` -> `{ ok: true, issue, values, from } | { ok: false, why }` with `values['priority-first']` boolean, default false. `plugin/bin/lib/engine/word.js` exports the frozen `KNOWS` of frozen `{ name }` entries; `docs/engine-files.md` already fixes the names `set-aside` and `priority-first` for this part (its "Names a part adds to `knows`" list), so the doc needs no knows change.
- `tests/bin-lib/engine/release-compat.test.js` already asserts only that every release-1 kind is kept (#6807's `AC4.1: every release-1 kind is still in EVENT_KINDS`), so AC15's last clause needs no edit there; Task 1 runs it.
- An issue is unread only when its `grantStates` batch failed or a label author's permission could not be read (AC6 names only these two causes). `grantStates` also gives null for a label whose window is full with no counted change of it; for `set-aside` and the three priority labels that null counts as off / no priority, so #6812's full-window test (`AC13.5: an issue in a failed batch, or with a full window and no counted change…`) stays unchanged (AC1.2, plan review). Task 3 gives `grantStates` an opt-in `unseenAsOff` list of labels: for a label on it, a full window with no counted change returns the `labelState` itself (`on: false`, `at: null`) instead of null; a null from a failed batch or an unreadable permission stays null. The grant labels keep #6812's rule (`grantVerdict` reads their null as `unreadable`).
- `candidatesOf`'s `items` keep their merged shape `{ repo, number, merge, grantedAt }` (an existing test compares it with `deepStrictEqual`); priority reaches `orderCandidates` through a `priorityOf` lookup, and the line facts travel in a new `lines` Map beside `items`.
- `readSettings` and the settings upkeep each list the Engine settings issue today (`settingsIssues`, labelled `engine-settings`). AC16 ("exactly one list open issues call per repository per pass, as before this change") is kept by adding no list call: the backlog list stays one call (now the `ready` query), and Task 3 lists the settings issues once per repository per pass in `listPass` and hands the numbers to both `readSettings` and `upkeep` through a new optional `numbers` argument, so the upkeep no longer lists them a second time (plan review).
- `grantVerdict` calls an issue with `auto:merge` counted on and `auto:build` not counted on `ungranted`, so it is in `waiting` (no counted build grant), not in `line`.
- Label removals (Gotcha, ASSUMPTION 1), confirmed: `git grep -n "labels/" -- plugin/bin/lib` and `git grep -n -e "--remove-label" -e "'DELETE'" -- plugin/bin`, each hit read. Every removal names a fixed label or a fixed list: `claim.js` (`bot:in-progress`), `pulls.removeLabel`'s callers (`accept.js` `accept:pending`/`accept:approved`, `end.js` `ready`, `take-out.js` `ready` and `accept:pending`), `reconcile/release-merged.js` and `release-claim/release.js` (`GRANT_LABELS`, `bot:in-progress`), `wrap-up/packet-post.js` (`PENDING_LABELS`), `plan-review-answer.js` (`needs:answer`), `claim-targets.js` (`bot:in-progress`), `issue-branch-tracking.js` (only `fix-on-*` labels), `apply-refine-labels.js` (only an action's `removeLabels`). No `--method PUT` on an issue's labels path. `mergeLabelNames` has no caller under `plugin/bin` (prose callers in `plugin/skills` only).
- cc-router's agent (Gotcha, ASSUMPTION 2), confirmed: its source (`thn-inc/terminal-config`, `tui/cmd/cc-router/agent_engine_events.go`) sends the complete lines past the hub's offset "as the file's own bytes" and never reads `kind` (a grep for `kind` in that file finds nothing); `agent_engine_events_test.go`'s `TestEngineEventsPostsRawBytes` carries a line of kind `nosuch`. `docs/engine-files.md`'s `events.jsonl` row states the same. A `line` event reaches the hub with no agent change.

## Review Focus

1. Two priority labels counted on at once: the highest wins; a `priority:high` put on only by a non-admin moves nothing (Task 3, AC4).
2. `set-aside` taken off by a non-admin after an admin put it on: the item stays set aside although GitHub shows no label, and `notCounted` carries the removal (Task 3, AC5).
3. A label state that cannot be read, in the loop (unread, in no list) and in `admit` (throws, nothing claimed, no `refused` event) (Tasks 2, 3).
4. A title edit republishes the line; the same facts handed in another order do not (Task 4, AC8 plus the reorder test).
5. A `line` event inside a repository-level tokens wait must not shorten it (Task 5, AC17).

---

### Task 1: The `line` kind and the `set-aside` reason in shapes, example and doc

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`EVENT_KINDS` :230, `EVENT_KIND_REQUIRED` :235, `REFUSED_REASONS` :251, `EVENT_VOCABULARY` :280, `FIELD_TYPES.event` :301, `validateEvent` :477)
- Modify: `plugin/engine/examples/events.jsonl`
- Modify: `docs/engine-files.md` (kinds count line :59 and table :61-75, `Refused reasons:` :115, "Versions and change" :272)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

Waived tests/bin-lib/engine/release-compat.test.js: #6807 already made it assert only that every release-1 kind is kept (its `AC4.1`); Step 6 runs it unchanged as AC15.4's check, and its frozen `release-1/` side is never edited.

**Interfaces:**
- Produces: `shapes.EVENT_KINDS` holding `line`; `shapes.REFUSED_REASONS` holding `set-aside`; `EVENT_KIND_REQUIRED.line = ['orderBy', 'line', 'waiting', 'setAside', 'larger']`; `EVENT_VOCABULARY.line = { orderBy: ['grant', 'priority'] }`; `validateEvent` accepting and rejecting `line` events per AC14. Task 4's writer appends through `events.appendEvent`, which validates with this.

- [ ] **Step 1: Write the failing tests in `tests/bin-lib/engine/shapes.test.js`**, one `test(...)` per clause id:
  - `AC14.1: validateEvent accepts the example line event`: `validateEvent(EVENTS.find((e) => e.kind === 'line'))` deep-equals `{ ok: true, errors: [] }`.
  - `AC14.2: a line event without orderBy, line, waiting, setAside or larger is rejected`: for each of the five, a copy without it gives exactly `['line event requires <field>']`; `AC14.2b: an orderBy that is not grant or priority is rejected` (`'oldest'` gives the vocabulary error).
  - `AC14.3: each broken entry is rejected`, a table, each row breaking one rule on a `line[0]` entry (and `taken` on a `setAside[0]` entry): `number: 1.5`, `title: 5`, `priority: 'urgent'`, `merge: 'yes'`, `grantedAt: 7`, a `counted` item without a string `label`, a `counted` item whose `on` is not a boolean, the same two for `notCounted`, `taken: 3`; each row's errors name the entry path (e.g. `line[0].title`). Also `taken` on a `line` entry is rejected, and a `line` event with a null `repo` or a non-null `item` is rejected.
  - `AC15.1: EVENT_KINDS gains exactly line and REFUSED_REASONS gains exactly set-aside, relative to main`: update the existing literal pins rather than add new ones — the list in `the closed reason and by vocabularies are enforced` (:191) gains `'set-aside'` at the end; the lists in `AC14.1: EVENT_KINDS is the same list as before the question block` (:1036) and `AC3.1: EVENT_KINDS gains exactly word` (:1084) gain `'line'` at the end, the two titles reworded to say `line` came from #6816; `an unknown event kind fails` (:161) asserts main's kind count plus one.
  - `AC15.2: the example file gains exactly a line event and a refused event with reason set-aside`: exactly one line of kind `line` and exactly one `refused` line with `reason: 'set-aside'`; `AC1.1: every event line in the example validates` (:47) asserts main's line count at merge plus two, and keeps asserting that every kind in `EVENT_KINDS` is present.
- [ ] **Step 2: Run the shapes suite**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 (`line` is not a kind, `set-aside` is not a reason, the example has no such lines)

- [ ] **Step 3: Implement in `plugin/bin/lib/engine/shapes.js`**: append `'line'` to `EVENT_KINDS` and `'set-aside'` to `REFUSED_REASONS` (append only, per the frozen-release rule); the required list and vocabulary from Interfaces; `FIELD_TYPES.event` gains `orderBy: ['string'], line: ['array'], waiting: ['array'], setAside: ['array'], larger: ['integer'], wouldBe: ['array'], moved: ['integer'], note: ['string'], capped: ['boolean'], unread: ['array']`. In `validateEvent`, beside the `word` block, a `line` block: `'line event requires a non-null repo and a null item'`; `lineEntryErrors(list, field, { taken })` over `line` and `waiting` (`taken: false`) and `setAside` (`taken: true`) checking every entry rule of the spec's entry table; `wouldBe` and `unread` items integers; `larger` and `moved` not negative. `validateEvent`'s return shape does not change.
- [ ] **Step 4: Example lines.** Append to `plugin/engine/examples/events.jsonl` one `line` event (repo set, item null, `orderBy: 'grant'`, one `line` entry with `counted` holding an `auto:build` change, one `setAside` entry with a `notCounted` removal, `larger`, `wouldBe` and `moved`) and one `refused` event with `reason: 'set-aside'` and the reason's text, in the file's existing key order and style.
- [ ] **Step 5: Doc and its pins.** In `docs/engine-files.md`: one Event kinds row `| `line` | `orderBy`, `line`, `waiting`, `setAside`, `larger` |`; a `line` paragraph below the table with the spec's field table and entry table, and its write rule in one sentence (written once after each start and on every change; a failed read keeps the last); `set-aside` appended to the `Refused reasons:` line; the count word one more than main's in both places it is stated (:59 and :272), which AC15.3 asks (`engine-files-doc.test.js` pins the table to `EVENT_KINDS` and the word to its length), and :272 names `line` beside `word` as a kind an older validator copy rejects until it re-copies. In `tests/bin-lib/engine/engine-files-doc.test.js`: move `COUNT_WORDS` (:137) to module scope and extend it through twenty; build the `'the kind count changed'` mutation (:221) from `COUNT_WORDS[S.EVENT_KINDS.length]` so it still changes the text whatever main's count is. Sweep every phrasing of the changed sets, three forms: `git grep -n -i -e 'thirteen' -e 'fourteen' -- docs/engine-files.md tests/bin-lib/engine plugin/bin/lib/engine` (count words), `git grep -n -e 'EVENT_KINDS.length' -e 'REFUSED_REASONS.length' -- tests plugin` (numeric counts), `git grep -n -F -e "'not-granted'" -- plugin/bin/lib/engine tests/bin-lib/engine docs/engine-files.md` (copies of the reason list). Classified today: `docs/journeys/change-an-engine-file-shape-6382.md`'s "closed set of thirteen" is updated in Task 6; `run-item.js:190` and `check.js:216` name single reasons and need no change (`check.js`'s fallback prints `refused · set-aside: {text}`).
- [ ] **Step 6: Run the pins**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/report.test.js`
Expected: PASS. `engine-files-doc.test.js` passing is AC19.1. `release-compat.test.js` passes unchanged: its `AC4.1: every release-1 kind is still in EVENT_KINDS` is AC15.4's check that the kinds only gain, and its frozen `release-1/` copy is not edited.

Proof(public-contract): events.jsonl and its validator are the contract other repositories copy; shapes.test.js AC14.1-AC15.2 run validateEvent over the shipped example's new line and refused lines and pin that EVENT_KINDS and REFUSED_REASONS keep every value main has with exactly one appended each, release-compat.test.js AC4.1 proves every release-1 kind is still accepted, cc-router's agent was read to carry an unknown kind's raw line, and the release note names the new kind line and the new reason set-aside.

- [ ] **Step 7: Commit** `git add plugin/bin/lib/engine/shapes.js plugin/engine/examples/events.jsonl docs/engine-files.md tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js` then commit `Add the line event kind and the set-aside refused reason — shapes, example, doc (#6816)`.

### Task 2: `admit` refuses a set-aside item before the claim

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/issues/record-vocabulary.js` (`LABELS.SET_ASIDE = 'set-aside'`)
- Modify: `plugin/bin/lib/engine/admin-labels.js` (new `issueLabelState`; `buildGrant` calls it)
- Modify: `plugin/bin/lib/engine/admit.js` (after the grant check at :239-241)
- Test: `tests/bin-lib/engine/admit.test.js`
- Test: `tests/bin-lib/engine/run-item.test.js`

Waived plugin/bin/lib/engine/run-item.js: only read; `admitPath` (:184) carries any refusal through `refused` (:144) unchanged, and `runItem` (:975) calls `admitPath` only when `readCheckpoint` is null (Step 4 re-reads both).

**Interfaces:**
- Produces: `LABELS.SET_ASIDE` (used by Tasks 3, 6).
- Produces: `issueLabelState({ github, slug, number, label, permissions = new Map() }) -> labelState` in `admin-labels.js`: one `pulls.issueEvents` read, the module's `cachedPermission` and `pulls.engineMatcher`; it returns `unreadable` set and never throws for it. `buildGrant` becomes `issueLabelState` with `label: BUILD_LABEL` plus its existing throw, result and error text unchanged.
- Produces: `admit(...)` returns `refusal(ctx, 'set-aside', `${where} is set aside: put it back to have it taken`)` when the counted `set-aside` is on, and throws `GithubError(`the set-aside label of ${where}`, `the labeler's permission could not be read (${oneLine(login)})`)` when `unreadable` is set. Order: gone, `engine-settings`, not-small, not-ready, not-granted, set-aside, then the rest as today; update the order line of `admit.js`'s header comment.

- [ ] **Step 1: Write the failing tests.** In `tests/bin-lib/engine/admit.test.js`, with a local `asideEvent(id, event, login, at)` row builder beside `buildEvent` (label `set-aside`): `AC7.1a: a counted set-aside refuses with reason set-aside and its text` (admin `labeled`: `r.refused === 'set-aside'`, the text verbatim, one `refused` event once `recordRefusal` runs); `AC7.2: nothing is claimed and the claims branch is untouched` (the fake's write log holds no claim write and no label write); `AC5.4a: a set-aside put on only by a non-admin does not refuse`; `AC5.3a: an admin's set-aside a non-admin took off still refuses`; `AC7.4: an unreadable set-aside state throws GithubError, writes no event and claims nothing` — its fixture has only the unreadable labeler's `labeled` row (no admin row), so deleting the `unreadable` branch turns only this test red (it would then pass admit). In `tests/bin-lib/engine/run-item.test.js`: `AC7.1: engine once #N on a set-aside item with no checkpoint ends refused with reason set-aside` (and AC7.2 again: exactly one refused event, no claim) and `AC7.3: the same item with a checkpoint goes on to its next step with no refusal and no event about the label` — the checkpoint made by running the item once before the label is added (the real writer, never hand-written JSON), the label then added to the world's label events.
- [ ] **Step 2: Run the two suites**

Run: `node --test tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/run-item.test.js`
Expected: FAIL after Step 1 (no `set-aside` refusal exists)

- [ ] **Step 3: Implement** `LABELS.SET_ASIDE`, `issueLabelState` and the `admit` check per Interfaces. When `say` is set, call `noticeNotCounted(say, number, LABELS.SET_ASIDE, aside, noticed)` as the grant check does.
- [ ] **Step 4: Run the suites and their neighbours**

Run: `node --test tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/admin-labels.test.js tests/bin-lib/engine/check.test.js tests/bin-lib/engine/grant-reads.test.js`
Expected: PASS (`buildGrant`'s own tests unchanged). Re-read `run-item.js` :975 to confirm `admit` is reached only with no checkpoint.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/issues/record-vocabulary.js plugin/bin/lib/engine/admin-labels.js plugin/bin/lib/engine/admit.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/run-item.test.js` then commit `Refuse a set-aside item at admit — before anything is claimed (#6816)`.

### Task 3: The ready list, six label states, set aside, the order switch and the cap

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`orderCandidates` :91, `candidatesOf` :109, `listCandidates` :155, `listPass` :181)
- Modify: `plugin/bin/lib/engine/admin-labels.js` (`grantStates`' `unseenAsOff` option)
- Modify: `plugin/bin/lib/engine/settings.js` (`readSettings`/`upkeep` take listed `numbers`; export `settingsIssues`)
- Test: `tests/bin-lib/engine/loop.test.js`
- Test: `tests/bin-lib/engine/grant-reads.test.js` (widen `GRANT_TOKEN` :31)

Waived plugin/bin/lib/engine/check.js: only read; its "medium or large" row (`rowFor`, :62) and its two-label `grantStates` call stay as they are (Step 5 classifies it).
Read, not changed: `plugin/bin/lib/engine/issues.js` — `listOpenIssues` (:61) is called with another label and returns `total` as today; not changed.
Read, not changed: `plugin/bin/lib/policy-schema.js` — `FETCH_LIMIT` still reads `backlog-fetch-limit`'s default; not changed.
Read, not changed: `plugin/bin/lib/engine/small-route.js` — `SMALL` is imported as today; not changed.
Modify: `plugin/bin/lib/engine/settings.js` — `readSettings(github, slug, { numbers } = {})` and `upkeep({ ..., numbers })` take the already-listed settings-issue numbers (the `settingsIssues` result) when handed them and list only when not; `settingsIssues` is exported.
Modify: `plugin/bin/lib/engine/admin-labels.js` — `grantStates({ ..., unseenAsOff = [] })`: for a label in `unseenAsOff`, a full window with no counted change keeps the `labelState` (`on: false`, `at: null`) instead of null; the batch-failed and unreadable-permission nulls are unchanged; `check.js`'s call passes no option and is unchanged.

**Interfaces:**
- Consumes: `issues.listOpenIssues(github, repo, { labels: [LABELS.READY], limit: FETCH_LIMIT }) -> { total, issues: [{ number, title, labels, parent, subIssues }] }`; `grantStates({ github, slug: repo, numbers, labels: SIX, permissions })` with `SIX = [LABELS.AUTO_BUILD, LABELS.AUTO_MERGE, LABELS.SET_ASIDE, 'priority:high', 'priority:medium', 'priority:low']` (the priority names built from `PRIORITIES`); `grantVerdict`; `settings.readSettings`; `checkpoint.readItems(dir)`.
- Produces: `orderCandidates(list, { priorityFirst = () => false, priorityOf = () => null } = {}) -> item[]` with the total key of Global Constraints; `priorityOf(item)` -> `'high' | 'medium' | 'low' | null`.
- Produces: `candidatesOf(github, repo, { permissions, checkpointOf = () => null })` -> `{ note }` for a card note (unchanged texts) or `{ items, unread, facts }`, where `items` keep their merged shape `{ repo, number, merge, grantedAt }` and `facts = { candidates, waiting, setAside, larger, capped, unread }`; `candidates`, `waiting` and `setAside` hold entries `{ number, title, priority, merge, grantedAt, counted, notCounted?, taken? }` (the spec's entry table): `priority` the highest counted-on priority or `null`; `merge` counted `auto:merge` on; `grantedAt` = `merge ? merge.at : build.on ? build.at : null`; `counted` = `{ label, on, at, by }` for each of the six whose `at` is not null; `notCounted` = each label's `labelState.notCounted` mapped to `{ label, on: event === 'labeled', at, by }`, left out when empty; both sorted by label, then `at`; `taken` = the checkpoint's `last.station`, only on a `setAside` entry of an issue this engine holds.
- Produces: `listCandidates({ ..., settingsOf = () => false, checkpointOf = () => null })` -> `{ items, notes, unread, repos, lines, settingsNumbers }`: `lines` is a `Map<repo, { priorityFirst, note } | { priorityFirst, facts }>` (one flat value per repository: `priorityFirst` beside `note` or `facts`, never nested), `priorityFirst` from `settingsOf(repo)`, set for every repository whose card or backlog was read (a card note included) and absent for a failed read, a credential refusal and a repository in `skip`. `settingsOf` runs inside the same `try` as `candidatesOf`. `listPass` lists the settings issues once per repository (`settings.settingsIssues(github, repo)`), keeps them in `settingsNumbers: Map<repo, number[]>`, and passes `settingsOf: (repo) => { const s = settings.readSettings(github, repo, { numbers: settingsNumbers.get(repo) }); return s.ok && s.values['priority-first'] === true; }` and `checkpointOf` over one `checkpoint.readItems(dir)` per pass keyed by `cp.item`; `runLoop` hands `numbers: list.settingsNumbers.get(repo)` to `upkeep`, which then lists nothing; a failed settings list leaves the repository out of `settingsNumbers`, and `readSettings`/`upkeep` then list it themselves as today. The repositories.json-unreadable branch returns `lines: new Map()` and `settingsNumbers: new Map()`.
- Partition (Task 4 and the tests rely on it): `single` = no parent, no sub-issues, not `engine-settings`; `larger` = count of single issues labelled `size:medium` or `size:high` (AC10 names no claim filter); `asked` = single `size:low` issues not carrying `bot:in-progress`, plus those carrying it that `checkpointOf` finds; `grantStates` is called with `unseenAsOff: [LABELS.SET_ASIDE, 'priority:high', 'priority:medium', 'priority:low']`; an asked issue with any of its six states null (a failed batch, an unreadable permission, or a grant label unseen in a full window) is `unread` and in no list; else counted `set-aside` on -> `setAside` (granted or not); else a claimed one is dropped; else `grantVerdict` `granted` -> candidate (and `items`), `ungranted` -> `waiting`. `capped` = `total > issues.length`. Priority labels are read only through the states, never with `.includes(`.
- Consumer classification (from Step 5's grep): `makePicker` is pick-one (walks the order, one item per repository per cycle: the order suffices); `runLoop` reads `list.items/notes/unread/repos` (unchanged) and Task 4 reads `list.lines`; `tests/bin-lib/engine/small-route.test.js` calls `listCandidates` with a fake that filters by the query's labels, so the `ready` query still gives it its two candidates; `check.js` builds its own partition.

- [ ] **Step 1: Write the failing tests in `tests/bin-lib/engine/loop.test.js`** (the `fakeGithub` history rows name any label, so set-aside and priority changes are rows with `name` set; a non-admin row uses `by: 'drive-by'` with `permissions: { maintainer: 'admin', 'drive-by': 'read' }`):
  - Existing-test edits: in `AC1.1: a repository whose card says engine: off…` (:262) the assertion becomes `labels:["ready"]`, message "the list asks for ready issues only" (AC1.2). No other existing `orderCandidates` or `listCandidates` test changes (AC1.2): `AC13.5: … full window …` (:368) passes unchanged, its issue #6's unseen `set-aside` and priority labels counting as off.
  - `AC6.2: a full window with an admin's set-aside inside it sets the issue aside; a full window with no change of set-aside or priority leaves it in line at rank medium; an unreadable permission on its set-aside change makes it unread` (three issues, one pass).
  - `AC1.1: priority-first false, or readSettings ok:false, gives the order of orderCandidates without options` (a fixture of mixed priorities over two repositories; `settingsOf` false, and a fake `readSettings` path that answers a failed comments read, both equal `orderCandidates(list)`).
  - `AC2.1: priority-first true hands out the priority:high item first in A`, `AC2.2: then no priority, then priority:low`, `AC2.3: no priority sorts with priority:medium and among them by today's order`: A holds a merge grant with `priority:low` (oldest), a build-only with `priority:high`, a build-only with none and a build-only `priority:medium`; `makePicker({ items, ... }).pick` called once per cycle across cycles hands out `high`, `medium|none by today's order`, `low`.
  - `AC3.1: A on and B off, B keeps today's order among itself`, `AC3.2: every item of B sorts as priority:medium`, `AC3.3: one pick cycle over the mixed list hands out at most one item per repository`.
  - `AC4.1: priority comes from the counted states`, `AC4.2: when two priorities count as on the highest wins`, `AC4.3: a priority:high put on only by a non-admin does not change the place`.
  - `AC5.1: set aside follows labelState's counted on` (the three cases below share one fixture builder), `AC5.2: an admin's set-aside: never handed out, not in line or waiting, in setAside`, `AC5.3: an admin put it on and a non-admin took it off: still set aside, the removal in notCounted`, `AC5.4: only a non-admin put it on, or no admin changed it: in line`.
  - `AC6.1: an issue in a failed grant-history batch is no candidate and in no list`, `AC6.2: its number is in unread` (also one whose only null state is `set-aside`, from a ghost labeler).
  - `AC10.2a: an item with a counted auto:merge and no counted auto:build is in waiting, not in line`; `AC10.5a: larger counts single ready size:medium and size:high issues`; `AC10.4a: an issue carrying bot:in-progress reaches setAside with taken when this engine holds its checkpoint, and is left out when it does not` (checkpoint written with `checkpoint.writeCheckpoint`, the real writer).
  - `AC13.1: 1,001 ready issues read 1,000`, `AC13.2a: the candidates come from those and facts.capped is true`, `AC13.3a: under the cap facts.capped is false` — built on the paging fake of `the issue list is bounded by backlog-fetch-limit's default…` (:314: a hundred a page, `totalCount` 1001), never on `fakeGithub`'s single page, which `listOpenIssues` would keep whole.
  - `AC16.1: no list call is added: one ready list call per repository per pass, and the settings issues listed once per repository per pass, shared by readSettings and the upkeep` (count every `list open issues` call through one `runLoop` pass with the real `settings.upkeep`: exactly one whose query holds `labels:["ready"]` and exactly one holding `labels:["engine-settings"]`) and `AC16.2: sixty small single ready issues make exactly 2 read the grant history calls` (the fake's `timelineCalls`).
  - In `tests/bin-lib/engine/grant-reads.test.js`: widen `GRANT_TOKEN` to also match `SET_ASIDE`/`LABELS.SET_ASIDE`, a literal `'set-aside'` and a literal `'priority:high|medium|low'`; add planted go-red rows `labels.includes(LABELS.SET_ASIDE)` and `hasLabel(issue, 'priority:high')` asserted flagged in a file outside the allowed list.
- [ ] **Step 2: Run the loop suite**

Run: `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/grant-reads.test.js`
Expected: FAIL after Step 1 (the list still asks for `size:low`; no priority, set-aside or facts exist)

- [ ] **Step 3: Implement** per Interfaces. Put this comment beside `orderCandidates` (AC3.4): an item of a repository with the switch off sorts at rank medium; that keeps one total order, and only which repository goes first in a cycle can differ, because `makePicker` hands out at most one item per repository per cycle (its `usedRepos`). Update `candidatesOf`'s header comment (the list is now `ready`, six labels).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/grant-reads.test.js tests/bin-lib/engine/small-route.test.js tests/bin-lib/engine/check.test.js tests/bin-lib/engine/admin-labels.test.js tests/bin-lib/engine/settings.test.js tests/ready-gate-callers-conformance.test.js`. Expected: PASS (`loop.js` stays classified in `READY_PATH_ROSTER` as a reader of `ready`; `admin-labels` and `settings` suites unchanged).
- [ ] **Step 5: Consumer enumeration** (write the output into the PR body): `git grep -n -e orderCandidates -e candidatesOf -e listCandidates -e listPass -- plugin tests`; classify each hit as in Interfaces. This is also the sole-site proof that `orderCandidates` is the one place the order is decided.
- [ ] **Step 6: Commit** `git add plugin/bin/lib/engine/loop.js plugin/bin/lib/engine/admin-labels.js plugin/bin/lib/engine/settings.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/grant-reads.test.js` then commit `Read the ready list and take set aside and priority into the order (#6816)`.

### Task 4: The `line` event, its write rule, the cap line and the two words the engine knows

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`runLoop` :305, after `listPass` at :473)
- Modify: `plugin/bin/lib/engine/word.js` (`KNOWS`)
- Test: `tests/bin-lib/engine/loop.test.js`
- Test: `tests/bin-lib/engine/word.test.js`

Read, not changed: `plugin/bin/lib/engine/events.js` — `appendEvent` (:105) is called, not changed; it completes `v`, `key`, `at`, `order`, `account` and validates with Task 1's rules.

**Interfaces:**
- Consumes: Task 3's `list.lines` and its entry shape; `orderCandidates`; `events.appendEvent({ dir, event, now, account })`; `pathScrubber` from `item-state.js`.
- Produces: `lineEventOf(repo, lineFacts, { scrub }) -> event` (exported for tests), `lineFacts` being one `list.lines` value as Task 3 produces it (`{ priorityFirst, facts }` or `{ priorityFirst, note }`): `kind: 'line'`, `repo`, `item: null`, `orderBy: priorityFirst ? 'priority' : 'grant'`; `line` = `orderCandidates(entries, { priorityFirst: () => priorityFirst, priorityOf: (e) => e.priority })` over `{ ...entry, repo }` of `facts.candidates` (repo stripped after), so it is the picker's walk for that repository; `waiting` and `setAside` by issue number; `wouldBe` and `moved` only with `orderBy: 'grant'` (`wouldBe` = the numbers of `orderCandidates(entries, { priorityFirst: () => true, priorityOf: (e) => e.priority })`, `moved` the count of positions `i` with `wouldBe[i] !== line[i].number`); `capped: true` only when `facts.capped`; `unread` only when non-empty. A note value gives `{ orderBy, note: scrub(note), line: [], waiting: [], setAside: [], larger: 0 }`.
- Produces: `canonicalLine(event) -> string` = `JSON.stringify` of an object built with keys `orderBy, note, line, waiting, setAside, larger, wouldBe, moved, capped, unread` (absent ones left out), each entry rebuilt in the entry-table key order, `counted`/`notCounted` sorted by label then `at`.
- Produces in `runLoop`: `lineSaid = new Map()` (repo -> canonical text) and `cappedSaid = new Set()`; after the notes are printed, for each `[repo, v]` of `list.lines` (`v` = `{ priorityFirst, facts }` or `{ priorityFirst, note }`): build `lineEventOf(repo, v, { scrub })`, compare, append and store when the text differs; a repository absent from `list.lines` keeps its entry. The cap line prints when `v.facts && v.facts.capped` and the repo is not in `cappedSaid` (then added); an uncapped read removes it. `scrub = pathScrubber(dir)` (the event audience).
- Produces: `KNOWS` gains `Object.freeze({ name: 'set-aside' })` and `Object.freeze({ name: 'priority-first' })`, appended after main's entries.

- [ ] **Step 1: Write the failing tests in `tests/bin-lib/engine/loop.test.js`** (through `engineCli.run(['run'], …)` over `loopWorld` unless noted; events read with `w.events()`):
  - Existing-test edit: `AC4.1: the loop touches the liveness file every 30 seconds` (:777) filters out `line` beside `word` in its "a touch writes no event" assertion (the first pass now writes one `line` event for the world's repository).
  - `AC8.2: the first pass writes exactly one line event, repo set, item null`; `AC8.3: a second pass over an unchanged backlog and setting writes none`; `AC8.4: a pass after one label change writes exactly one`; `AC8.5: a pass where only a title changed writes exactly one`; `AC8.6: a pass with a new permission cache giving the same states writes none`; `AC8.1: the write rule compares canonical text: the same facts handed in another order give the same text` (unit test of `canonicalLine` over two shuffled copies).
  - `AC9.1: a missing, invalid or engine: off card writes one line event with note, empty lists and larger 0, and no second one while the note stays the same`, `AC9.2: a failed list read or a token-gated repository writes no line event that pass`, `AC9.3: its last line event stands (the next unchanged pass writes none)`.
  - `AC10.1: line lists the candidates in the picker's walk` (equal to `orderCandidates` restricted to the repository), `AC10.2: waiting by issue number`, `AC10.3: setAside by issue number, granted or not`, `AC10.4: a claimed issue with no checkpoint here is not in setAside`, `AC10.5: larger`, `AC10.6: orderBy priority when the switch is on, else grant` (lineEventOf unit tests are enough for AC10.1-AC10.6 with Task 3's facts).
  - `AC11.1: wouldBe and moved only with orderBy grant`, `AC11.2: wouldBe is the repository's candidates sorted with the switch on`, `AC11.3: moved counts the differing positions`, `AC11.4: an empty line gives [] and 0`.
  - `AC12.1: a setAside entry for an item this engine holds carries taken, the station of its checkpoint's last step` and `AC12.2: an entry for an item not taken has no taken`.
  - `AC13.2: the line event carries capped true, and the cap line is printed once and again only after a pass without the cap` (four passes: capped, capped, uncapped, capped: the line text verbatim, counted in `textOf(c.out)`); `AC13.3: under the cap the line event has no capped field`.
  - In `tests/bin-lib/engine/word.test.js`: `AC13.1: KNOWS is frozen, its names are valid and unique, and the list is pinned` (:105) gains `'set-aside', 'priority-first'` after main's names; add `KNOWS holds set-aside and priority-first (Deliverable 7)`.
- [ ] **Step 2: Run the two suites**

Run: `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/word.test.js`
Expected: FAIL after Step 1 (no `line` event is written; `KNOWS` lacks the names)

- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Real-input probe and independent count** (run right after this task; record both outputs in the PR body): run the loop world for three passes with one label change between pass 2 and 3 through a scratch script that calls `engineCli.run(['run'], deps)` as `loopCli` does, writing to a temporary engine folder. Count the `line` events the loop reports writing, then independently `grep -c '"kind":"line"' <folder>/events.jsonl`; the two must both be 2. Then run `engine report` over that folder and confirm `of an unknown kind 0`. The probe's code stays scratch; its result does not: `mkdir -p "$PIPELINE_RUN_DIR/evidence"`, write both outputs to `$PIPELINE_RUN_DIR/evidence/line-probe.txt` with a plain redirect, and log one `decisions.md` entry with `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file "{text-file}"`, the text file holding one line: AC8 (line events written once and on change), the command shape, the two counts and the evidence path.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/word.test.js tests/bin-lib/engine/answer-read-engine.test.js tests/bin-lib/engine/account-pick-engine.test.js tests/bin-lib/engine/shapes.test.js`. Expected: PASS (the two other loop-running suites count words, not all events).
- [ ] **Step 6: Commit** `git add plugin/bin/lib/engine/loop.js plugin/bin/lib/engine/word.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/word.test.js` then commit `Publish each repository's line as a line event when it changes (#6816)`.

### Task 5: The report's order-change lines and the time split

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (`timeSplit`'s tokens-wait end test :212, `render` :505)
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Consumes: `readResult.events` (time order, ties by line), which holds `line` events since Task 1 made the kind known.
- Produces: `orderChanges(events) -> [{ repo, orderBy, date }]` (exported): per repository, its `line` events in order, the previous order starting at `grant`; each event whose `orderBy` differs from the previous gives one row, `date` = `e.at.slice(0, 10)` (UTC). `render` prints one line per row just above the `events read` line, with the two texts of Global Constraints and the repository through `safe`. `timeSplit`'s tokens-wait end test also skips `x.kind === 'line'`. No existing return shape grows (`figures` unchanged; `render` reads `readResult`).

- [ ] **Step 1: Write the failing tests in `tests/bin-lib/engine/report.test.js`**, the `line` events written with `events.appendEvent` (the real writer) into the example folder: `AC17.1: one line per change of orderBy, naming the repository, the new order and the UTC date of its first event`; `AC17.2: a first line event with priority prints a line`; `AC17.3: a first line event with grant prints none`; `AC17.4: no line events, no such line`; `AC17.5: a repository-level tokens wait, line events after it and a started event that ends it give the same split as the file without the line lines, and of an unknown kind 0` (compare the whole `the loop's time` line of both renders).
- [ ] **Step 2: Run the report suite**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: FAIL after Step 1 (no order-change line; a `line` event ends the tokens wait)

- [ ] **Step 3: Implement** `orderChanges`, the render lines and the end test per Interfaces.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/report.test.js tests/bin-lib/engine/engine-cli.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/report.js tests/bin-lib/engine/report.test.js` then commit `Print the day a repository's order changed in the engine report (#6816)`.

### Task 6: The set-aside tripwire and the count-word sweep

**Files:**
- Create: `tests/bin-lib/engine/set-aside-label-scan.test.js`
- Modify: `tests/helpers/strip-comments.js` (header caller list)
- Modify: `.claude/skills/parse-signal-discipline/SKILL.md` (item 15's caller list)
- Modify: `docs/journeys/change-an-engine-file-shape-6382.md` (its "closed set of thirteen" count, Task 1's sweep)

Read, not changed: `plugin/bin/lib/issues/label-write.js` — only required by the runtime test; `mergeLabelNames` (:33) is not changed.
Read, not changed: `plugin/bin/apply-refine-labels.js` — only read by Step 2's control grep.

**Interfaces:**
- Consumes: `stripComments`, `stripperVerdict`, `STRIPPER_VERDICT_MESSAGES` from `../../helpers/strip-comments`; `readText` from `../../helpers/read-skill`; `mergeLabelNames`; `LABELS.SET_ASIDE`.
- Produces: matcher functions `removeLabelSites(code)`, `deleteSites(code)`, `mergeRemoveSites(code)`, `putLabelsSites(code)`, `proseSites(text)`, each returning `[{ line, text }]`, shared by the walk and the self-tests.

- [ ] **Step 1: Write the tests of the new suite**, one `test(...)` per clause, each matcher a named function the walk and its self-test share:
  - `AC18.3: every .js file under plugin/bin is read through the shared comment stripper` (read with `readText`; a non-`ok` `stripperVerdict` is an offender with `STRIPPER_VERDICT_MESSAGES[verdict]`).
  - `AC18.4: no --remove-label argument followed by set-aside or LABELS.SET_ASIDE` (argv array element and command string both).
  - `AC18.5: no DELETE on a path ending /labels/set-aside or built with LABELS.SET_ASIDE` (its `encodeURIComponent` form included).
  - `AC18.6: no remove: list passed to mergeLabelNames holds either`.
  - `AC18.7: no --method PUT on an issues/{n}/labels path` (`-X PUT` too).
  - `AC18.8: no line of a plugin/skills .md file holds set-aside beside --remove-label, remove_label, DELETE or labels:` (read with `readText`; a CRLF copy of the fixture is matched too).
  - `AC18.9: a floor on the matched files and a go-red self-test per shape`: the walked `.js` and `.md` counts are each above zero; the matched `--remove-label` and label-`DELETE` sites (compliant ones included) are at least today's count, the message saying a lower count means the matchers stopped matching; one planted string per shape fed to the same matcher function asserts one site; a planted mis-parse (`if (b) /'/.test(b); const c = '--remove-label';`) is reported as an offender.
  - `AC18.10: mergeLabelNames(['ready', 'set-aside', 'size:low'], { add: ['auto:build'], remove: ['ready'] }) keeps set-aside`.
  - The suite's header carries AC18.1 and AC18.2: the session lane leaves the label where it is, and this is a tripwire for new code, not a proof about every path at run time; it names the recall limits (a label reached through another variable, a computed path, a model following prose at run time).
- [ ] **Step 2: Run the stripper's caller pin**

Run: `node --test tests/strip-comments-callers-twin.test.js`
Expected: FAIL after Step 1 (the new suite's stem `set-aside-label-scan` is in neither caller list)

- [ ] **Step 3: Add the stem** `set-aside-label-scan` to the header list in `tests/helpers/strip-comments.js` and to item 15's list in `.claude/skills/parse-signal-discipline/SKILL.md`, each in its sorted place. Update `docs/journeys/change-an-engine-file-shape-6382.md`'s "Should understand" count to the doc's new count word, and add one "Updated during the build of #6816" line under its history (the existing #6807 line stays as written: it is history).
- [ ] **Step 4: Absence-grep control** (record in the PR body): each matcher hits its planted target (Step 1's self-tests), and `git grep -n -F -e '--remove-label' -- plugin/bin/apply-refine-labels.js` prints line 286, the argument shape the flag matcher must see; the suite is then green on the real tree.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/set-aside-label-scan.test.js tests/strip-comments-callers-twin.test.js tests/raw-markdown-read-conformance.test.js`. Expected: PASS.
- [ ] **Step 6: Commit** `git add tests/bin-lib/engine/set-aside-label-scan.test.js tests/helpers/strip-comments.js .claude/skills/parse-signal-discipline/SKILL.md docs/journeys/change-an-engine-file-shape-6382.md` then commit `Pin that nothing removes the set-aside label — tripwire scan and count sweep (#6816)`. The whole-suite verdict comes from the PR's CI, never a local full run.

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1 (`LABELS.SET_ASIDE`) | 2 |
| Deliverable 2 (the `ready` list, six labels, partition) | 3 |
| Deliverable 3 (the order switch) | 3 |
| Deliverable 4 (`admit` refusal) | 2 |
| Deliverable 5 (the `line` event) | 1 (shape), 4 (writer) |
| Deliverable 6 (report) | 5 |
| Deliverable 7 (`KNOWS`) | 4 |
| Deliverable 8 (tripwire) | 6 |
| Deliverable 9 (shapes, example, doc, pins) | 1 |
| AC3.4 (the comment beside `orderCandidates`) | 3 (Step 3) |
| AC15.3 (doc row and count word) | 1 (Step 5) |
| AC15.4 (`release-compat.test.js`) | 1 (Step 6) |
| AC18.1, AC18.2 (tripwire scope, in the suite header) | 6 (Step 1) |
| AC19.1 (`engine-files-doc.test.js`) | 1 (Step 6) |

Read, not changed: `plugin/bin/lib/engine/pulls.js` — `issueEvents` (:238) and `permissionOf` (:390) are called through `admin-labels.js`, not changed.
Waived hub/packages/core/src/engineEvents.ts: in another repository; the Gotcha is a settled rationale and nothing here reads it.

## Self-review notes

- Every acceptance clause is cited by id in a test name or run step above; `plan-audit.js --spec` lists none uncovered.
- Types across tasks: Task 3's entry shape is what Task 1's `lineEntryErrors` checks and Task 4's `lineEventOf`/`canonicalLine` consume; `issueLabelState` (Task 2) is the only new `admin-labels.js` export.
- No literal count of kinds, reasons, example lines or table rows is copied: each pin is main's value at merge plus this part's one addition (two for the example file).
