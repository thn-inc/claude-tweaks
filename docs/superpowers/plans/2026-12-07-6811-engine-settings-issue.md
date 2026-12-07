# The engine settings issue and its typed lines Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The engine keeps one "Engine settings" issue per repository, reads the admin's `/set` lines on it into five settings, replies once to lines it does not take, and publishes each taken line as a `decided` event.

**Architecture:** One new module, `plugin/bin/lib/engine/settings.js`, owns the grammar, defaults, the reader (`readSettings`, reads only) and the upkeep (writes). The reader follows `answers.js` (first line only, `whoseWord`, an edited comment counts for nothing, the engine's own comments skipped). The loop calls `upkeep` once per cycle per allowed repository; the issue is kept out of every queue, row and admission by its label.

**Tech Stack:** Node 18+, CommonJS, `node --test`; GitHub calls through the engine client's `api(args, callName)`.

**Spec:** record #6811 (the composed body for this build; its Deliverables and Acceptance Criteria are cited below as `AC{n}`).

## Global Constraints

- Label `engine-settings` (also `LABELS.ENGINE_SETTINGS`), title `Engine settings`, marker last line `<!-- engine-settings {version} -->`, reply marker `<!-- engine-settings-reply {repo}#{issue} c{comment id} -->`.
- Setting names, exactly: `clean-accepts`, `clean-accepts-limit`, `deputy`, `deputy-points`, `priority-first`. Defaults: clean-accepts `{ on: false, rule: null }`, limit 20, deputy `{ on: false, rule: null }`, points 0.10, priority-first false.
- Grammar: first line only, lowercase, words one or more spaces/tabs apart, leading BOM and surrounding white space dropped; rule 1 to 999 whole; limit 0 to 1000 whole; points 0 to 10, at most three decimals, a point needs a digit on both sides; no sign.
- New call names, each `issues: write`: `'create a label'`, `'edit the body of an issue'`; the issue is filed with the existing `'file an issue'`.
- Only open issues count; the lowest-numbered open issue with the label is the one.
- Event: existing kind `decided`, `item: null`, `decision: 'set'`, `by: 'maintainer'`, new optional fields `setting`, `value` (string), `settingsIssue`, `settingsComment` (integers).
- Engine files are written with `files.writeJsonAtomic`; no bare `fs.existsSync`/`fs.realpathSync` under `plugin/bin/` (the path-guard source scan `tests/path-guard-conformance.test.js` refuses them; route through `plugin/bin/lib/path-guard` when a path check is needed).
- The five skill files this plan edits are guarded at Merge (`plugin/skills/**`), so the merge question goes to the maintainer. Expected.
- Governing project skills, quoted. From `engine-github-call-naming`: "A table row. Add `'what the call does': entry(permission, level)` to `CALL_PERMISSIONS`"; "The name as a string literal at the call site ... A name held in a variable is an offender."; "The proof makes it. The proof observes calls through the client's `onCall` and fails with `the proof made no such call` for any non-keychain row it did not make."; "The fake world answers it. `tests/bin-lib/engine/engine-world.js`'s `makeGithub` serves the engine's calls in tests; a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged."; "a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop". From `dispatch-queue-exclusion-addition`: "A pass change is made in the module and mirrored in the retained `queue-pull-script.md` ... so #5227's parity test stays green." Read `gh-api-module-pattern`, `bin-source-scan-conformance`, `skill-prose-conformance-tests` and `engine-output-path-scrubbing` before the task whose subject each covers.

## Review Focus

1. An admin line edited, then a newer unedited line: the newer one is in force again (AC21).
2. An unreadable permission for any login: no values at all, never the older lines (AC6).
3. A settings issue closed by hand: the next upkeep files a new one and every setting reads its default.
4. A kill between `settings-taken.json`'s pending write and the append: the event appears once (AC11).
5. An issue with many `/set` comments: one `permissionOf` call per login per read, not one per comment.

## Premise handled (Gotchas: "ASSUMPTION — verify at build")

GitHub's `POST repos/{slug}/labels` answering 422 with `already_exists` for an existing label, and an installation token with `issues: write` being allowed to create a label, **could not be proved at planning time** (the plan author may make no write call). It is carried as a stated risk, not a verified fact: Task 1 Step 6 makes the live identity proof the first real check. If it shows GitHub refuses, AC22 already covers the outcome (the upkeep stops for the repository and says so; settings read as defaults) and the build reports it. The 422 test is `r.status === 422 && /already_exists/.test(r.error)`: `r.error` is `ghErrorText` (message, stderr and stdout joined), which carries gh's JSON body. This is a stated downgrade of a live-contract verification, not a silent one.

## Plan-authoring check results

- **Return-shape widening:** Task 1 adds `author` to `claim.js`'s `issue()` return. Tests touched: `tests/bin-lib/engine/claim.test.js` fixtures near lines 370, 402, 482 (fake graphql payloads) and the exact-object expectation near 558-561. Other callers (`admit.js`, `merge.js`, `answers.js`, `old-check.js`) read named fields only.
- **Byte-pin check:** `plugin/skills/dispatch/queue-pull-script.md` is 52,483 B against `RAIL_BYTES` 52,500 (`plugin/bin/lib/skill-audit/budgets.js`): **17 B of headroom**. Task 5 must cut bytes elsewhere in that file (or move a lazy section to `queue-pull-notes.md`) before adding the drop, then record the new `wc -c`. Other files: `specify/next-mode.md` 28,118 B; `specify/SKILL.md` 43,812 B; `tidy/step-1-records.md` 42,084 B; `backlog/attention-mode.md` 30,144 B; each has room for a few hundred bytes.
- **Digest-roster scan (probed):** `grep -rnE "('digest'|\`digest\`)" plugin/bin plugin/skills | grep -E "EXCLUDE|parent-issue|bot:in-progress|exempt|guard"` gives nine files: `plugin/bin/recheck-followups.js`, `plugin/bin/lib/console/recheck.js`, `plugin/skills/_shared/materiality-floor.md`, `_shared/work-record-permission-matrix.md`, `tidy/step-1-records.md`, `tidy/SKILL.md`, `specify/shaping-mode-readback.md`, `specify/SKILL.md`, `specify/next-mode.md`. Four exclude the container (`next-mode.md`, specify `SKILL.md`, `step-1-records.md`, `recheck.js`); the other five are the spec's allowlist, matching.
- **Sole-site:** `loop.js` `candidatesOf`, `check.js` `readSingles` and `admit.js`'s size check were read; `readSingles` feeds both `checkRepository` and `compareAdmissions`, so one filter there covers rows and the admissions comparison.
- **Event field names (run once):** `grep -rnE "\b(setting|value|settingsIssue|settingsComment)\s*:" plugin/bin/lib/engine` hits only `shapes.js` (card parsing, `Object.defineProperty`), `check.js`, `old-check.js`, `claim.js` and `lock.js`; none builds an event. Task 2 re-runs it.
- **Identity proof (found at planning, absent from the spec):** `tests/engine-identity-proof.test.js` asserts every non-keychain row of `CALL_PERMISSIONS` is made by `tools/engine-identity-proof.js`; adding two call names turns it red unless the proof makes them. Task 1 covers it.

## File Structure

- Create `plugin/bin/lib/engine/settings.js`, `tests/bin-lib/engine/settings.test.js`, `tests/engine-settings-session-lane-conformance.test.js`.
- Modify (all under `plugin/bin/lib/engine/` unless a path says otherwise): the engine's `answers.js` (export `edited`), `issues.js` (`createLabel`, `editIssueBody`), `claim.js` (call names, `author` on `issue()`), `shapes.js`, `loop.js`, `check.js`, `admit.js`, `report.js`; and `plugin/bin/lib/issues/record-vocabulary.js`, `plugin/engine/examples/events.jsonl`, `tools/engine-identity-proof.js`, `docs/engine-files.md`, `docs/engine-setup.md`, `plugin/bin/lib/console/recheck.js`, `plugin/bin/lib/dispatch/queue-pull.js`, the five skill files named in Task 5, plus the tests named per task.

---

### Task 1: Calls, writers, issue author, identity proof

**Files:**
- Modify: `plugin/bin/lib/engine/claim.js`
- Modify: `plugin/bin/lib/engine/issues.js`
- Modify: `plugin/bin/lib/engine/answers.js`
- Modify: `plugin/bin/lib/issues/record-vocabulary.js`
- Modify: `tools/engine-identity-proof.js`
- Modify: `docs/engine-setup.md`
- Test: `tests/bin-lib/engine/call-permissions.test.js`
- Test: `tests/bin-lib/engine/claim.test.js`
- Test: `tests/engine-identity-proof.test.js`
- Test: `tests/bin-lib/engine/engine-world.js`

**Interfaces:**
- Produces: `issues.createLabel(github, slug, name) -> { ok: true } | { ok: false, detail }` (a 422 naming `already_exists` is `{ ok: true }`); `issues.editIssueBody(github, slug, n, body) -> { ok: true } | { ok: false, detail }`; `github.issue(slug, n)` gains `author: string | null`; `answers.edited(c) -> boolean` exported; `LABELS.ENGINE_SETTINGS === 'engine-settings'`.

- [ ] **Step 1: Failing tests.** `AC16.1: CALL_PERMISSIONS holds 'create a label' and 'edit the body of an issue', each issues: write` in `call-permissions.test.js`. `createLabel: a 422 naming already_exists is ok; a 422 without it, a 403 and a transport failure are failures` and `editIssueBody sends PATCH repos/{slug}/issues/{n} with the body` using a fake `github.api` that records `(args, call)` into an array asserted after the call. `issue() returns author` in `claim.test.js`, widening the three fake payloads (`author: { login }`) and the exact-object expectation. `answers exports edited`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/claim.test.js` — Expected: FAIL on the missing rows and `author`.
- [ ] **Step 3: Implement** the two table rows in `claim.js`; `createLabel` as `POST repos/{slug}/labels` with `-f name={name}` and the literal call name `'create a label'`; `editIssueBody` as `PATCH repos/{slug}/issues/{n}` with `-f body={body}` and the literal `'edit the body of an issue'`; reuse `failed`/`why` in `issues.js`; add `author{login}` to `ISSUE_QUERY` and `author: i.author ? i.author.login : null` to `readIssue`; export `edited`; add `ENGINE_SETTINGS` to `LABELS`.
- [ ] **Step 4: Identity proof.** In the group `label, comment and ask a question` of `tools/engine-identity-proof.js`, add steps making `'create a label'` for `engine-settings` (called twice; the second must be ok, which exercises the 422 path) and `'edit the body of an issue'` on the proof's own issue. The label is not removed (no delete call exists; creation is idempotent): say so in the proof's header comment. Add the fake-world routes in `engine-world.js` (`POST repos/{slug}/labels`: first create 201, then 422 with a body naming `already_exists`; `PATCH` of an issue's `body`) so no other test's default changes. Add a line to `docs/engine-setup.md`'s identity-proof section naming the two new calls.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/claim.test.js tests/engine-identity-proof.test.js tests/path-guard-conformance.test.js` — Expected: PASS.
- [ ] **Step 6: Live proof (the premise).** If the scratch repository of `docs/engine-setup.md`'s "The identity proof" is reachable from the build machine, run `node tools/engine-identity-proof.js` once and record the two new steps' output lines as an `AC evidence` decision-log entry (full output under `$PIPELINE_RUN_DIR/evidence/`). If it is not reachable, record "unverified: label creation and the 422 shape" explicitly. Never report the premise as confirmed without that output.
- [ ] **Step 7: Commit** `Add the calls the settings issue needs — create a label, edit a body, issue author (#6811)`.

### Task 2: Event fields, vocabulary, docs, example, report

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js`
- Modify: `plugin/bin/lib/engine/report.js`
- Modify: `plugin/engine/examples/events.jsonl`
- Modify: `docs/engine-files.md`
- Modify: `docs/engine-setup.md`
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/report.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Produces: `shapes.SETTING_NAMES` (frozen, the five names in Global Constraints order); event field types `setting: ['string']`, `value: ['string']`, `settingsIssue: ['integer']`, `settingsComment: ['integer']`; `EVENT_VOCABULARY.decided = { setting: SETTING_NAMES }`.

- [ ] **Step 1: Failing tests.** `shapes.test.js`: `AC15.1: validateEvent accepts the set decided event`; `AC15.2: refuses a setting outside the five names`; `AC15.3: refuses a non-integer settingsIssue`. `report.test.js`: `AC14.1: a decided set event in a repository does not end that repository's token wait` (a `waiting` `tokens` event, then the set event with `item: null` and the same `repo`, then a later real event: the wait span runs to the real event). `engine-files-doc.test.js`: `AC15.4: the Setting names: line equals shapes.SETTING_NAMES` and `AC15.5: Paths names settings-taken.json`, following the file's vocabulary-equality pattern near line 182.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/engine-files-doc.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.** `shapes.js` as in Interfaces (export `SETTING_NAMES`). `report.js`: in the `waiting`/token-wait span's `nextAfter` test add `&& !(x.kind === 'decided' && x.decision === 'set')`; `itemFacts` already skips item-less events. Add one `decided` set event line to `events.jsonl` in its neighbours' key style. `docs/engine-files.md`: `settings-taken.json` in Paths (`v`, `repos{ issue, taken, pending[{key, event}] }`, per machine); the `Setting names:` line; the set event under Event kinds; the issue's label, title, grammar table and defaults; the marker line's form as a contract ("a later form is added beside this one, and readers keep reading this one"); the hub constraint (the hub reads only allow-listed keys, so the four new fields reach it only once its Stand-ins page adds them; an item-less `decided` may read as raw text on a machine's line until that machine's next machine-level event). `docs/engine-setup.md`: a row in "Whose word counts": an admin's `/set` comment on the Engine settings issue is a setting; any other account's is refused in one reply.
- [ ] **Step 4: Run** the three files plus `node --test tests/bin-lib/engine/events.test.js` — Expected: PASS. Re-run the field-name grep from the check results and confirm it still finds no event-building hit.
- [ ] **Step 5: Commit** `Add the set event's fields and document the settings issue (#6811)`.

### Task 3: `settings.js` — grammar, defaults, reader, text

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/settings.js`
- Test: `tests/bin-lib/engine/settings.test.js`

**Interfaces:**
- Consumes: `answers.whoseWord`, `answers.edited`, `pulls.comments`, `pulls.engineMatcher`, `shapes.SETTING_NAMES`, `LABELS.ENGINE_SETTINGS`, `issues.listOpenIssues` (labels filter).
- Produces (the spec's API surface, exactly): `SETTINGS_LABEL`, `SETTINGS_TITLE`, `SETTING_NAMES`, `DEFAULTS` (frozen), `RULE_TEXTS = []`, `parseSetLine(body) -> {kind:'none'} | {kind:'unusable', why} | {kind:'set', setting, value, text}`, `findSettingsIssue(github, slug) -> number | null`, `readSettings(github, slug) -> {ok:true, issue, values, from} | {ok:false, why}`, `renderText({ slug, version, rules = RULE_TEXTS }) -> string`; plus `versionOf(body) -> {major, minor, patch} | null` (the marker parser) and `judge(github, slug, comments) -> [{ comment, verdict, parsed }]` with verdicts `skipped | taken | not-admin | not-user | edited | unusable | unreadable` (an edited admin line that does not parse gets `unusable`, not `edited`: it voids nothing per AC21, gets the unusable reply text, and gets no reply under AC24's newer marker), used by both `readSettings` and Task 4 so the event and a stand-in's value never differ.

- [ ] **Step 1: Failing tests** (a fake `api(args, call)` client like `answers.test.js`'s).
  - `AC1.1` to `AC1.8`: one test per example line of AC1, each in LF, CRLF and leading-BOM form; `text` keeps `0.10` while `value` is `0.1`.
  - `AC2.1: none for 'please /set deputy off', 'ok\n/set deputy off', '/settings deputy off', '/Set deputy off'`; `AC2.2: unusable with a non-empty why for an unknown setting, on with no rule, rule 0 / 1000 / 1.5, limit 1001 / -1, points 10.001 / 0.0001 / .1 / 1., a word after a complete line, '/set' alone`.
  - `AC3.1: readSettings with no issue gives exactly DEFAULTS`; `AC3.2: an issue with no /set comments gives DEFAULTS`.
  - `AC4.1: the newest taken line per setting wins`; `AC4.2: /set deputy points 0.5 after /set clean-accepts on rule 1 leaves clean-accepts on`.
  - `AC5.1: lines from the engine's login, a Bot, a non-User and a non-admin change nothing; the next older taken line or the default is in force`.
  - `AC6.1: comments come through pulls.comments (paginated) and a failed read is {ok:false, why}`; `AC6.2: newest means the highest comment id`; `AC6.3: the judging order (a) to (f)`, one case per rule; `AC6.4: permissionOf is called once per login per read` (ten comments by one login, one call counted in an array asserted after the read).
  - `AC21.5: an edited admin line that does not parse is judged unusable, voids nothing and the older line stays in force` (pins the verdict).
  - `AC21.1: an edited admin line that is the newest for its setting gives the default, not the older line` (on rule 1, off, edit the off: stand-in off); `AC21.2: an edited line that does not parse voids nothing`; `AC21.3: a newer unedited admin line is in force again`.
  - `AC9.1: versionOf parses 'engine-settings 6.190.0' and '6.190.0-rc.1' ignoring the suffix and gives null for any other last line`.
  - `AC7.3: renderText ends in the marker, lists the eight lines, adds one paragraph per RULE_TEXTS entry and shows its rule number on the on-rule lines`.
  - `from` names the in-force comment id per setting (null for a default); an edited voiding comment is the in-force comment for its setting.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/settings.test.js` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the signatures above. Grammar: one anchored match per row of the spec's table after normalizing the first line (strip BOM, trim, split on `[ \t]+`); numbers by `^\d+$` and `^\d+(\.\d{1,3})?$`. `readSettings`: `findSettingsIssue` through `issues.listOpenIssues(github, slug, { labels: [SETTINGS_LABEL] })` (lowest number); comments through `pulls.comments`, which throws a `GithubError` on a failed read: `readSettings` catches it and returns `{ ok: false, why }` (AC6), and a test pins that a thrown read never gives a partial list; judge in AC6's order with `pulls.engineMatcher` built once and `whoseWord` memoised per login; fold oldest to newest so a later comment overwrites.
- [ ] **Step 4: Run** the file and `node --test tests/bin-lib/engine/answers.test.js` — Expected: PASS.
- [ ] **Step 5: Go-red control.** Revert, one at a time, the edited-voids rule, the per-login memo and the admin check; each named test above goes red; restore.
- [ ] **Step 6: Commit** `Read the maintainer's /set lines into the five settings (#6811)`.

### Task 4: The upkeep and its place in the loop

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/settings.js`
- Modify: `plugin/bin/lib/engine/loop.js`
- Modify: `plugin/bin/lib/engine/paths.js`
- Test: `tests/bin-lib/engine/settings.test.js`
- Test: `tests/bin-lib/engine/loop.test.js`

**Interfaces:**
- Consumes: Task 1's `createLabel`, `editIssueBody`, `github.issue(...).author/.body`; `period.fileIssue(github, slug, { title, body, labels })`; `pulls.postComment` (`{ ok, id }`); `events.appendEvent`; `files.writeJsonAtomic`; Task 3's `judge`, `versionOf`, `renderText`.
- Produces: `upkeep({ github, slug, dir, now, account, version, say }) -> { issue, opened, rewritten, replied, published, failure? }` (`failure: { write, detail }` when a write was refused); the loop's per-cycle call.

- [ ] **Step 1: Failing tests** (an in-memory fake issue list, comments and body, counting every write).
  - `AC7.1: no issue: creates the label (a 422 naming already_exists counts as done), files one issue titled Engine settings with the label, body = renderText, last line the marker`; `AC7.2: a second upkeep files nothing`.
  - `AC8.1: two open issues with the label: the lower number is used, nothing filed, no label changed`; `AC8.2: the "{repo}: the Engine settings issue is #{used}; #{other} also carries engine-settings and is not read" line is printed once and again only when its text changes`; `AC23.1: an issue not opened by the engine's login prints "{repo}: the Engine settings issue #{used} was not opened by the engine"; the issue used is still the lowest`.
  - `AC9.2: version 'unknown' leaves the body`; `AC9.3: a last line that is no marker rewrites`; `AC9.4: a lower marker rewrites through 'edit the body of an issue'`; `AC9.5: an equal or higher marker leaves it, a prerelease suffix ignored on both sides`.
  - `AC10.1: one reply per untaken /set comment (unusable, not an admin's, edited), ending in the reply marker`; `AC10.2: the comments are re-read for the marker just before the post`; `AC10.3: a second upkeep over the same comments posts none`; `AC10.4: the three reply texts` (unusable says why and lists every line taken; non-admin says only an admin can change a setting; edited says the setting is back to its default until a new comment).
  - `AC24.4: an engine whose version is 'unknown' gives no reply to a line it cannot parse and leaves the body alone`.
  - `AC11.5: a published line that is then edited: the next upkeep writes one event with the setting back at its default (value in the default's words, voided), and the pass after that writes none`.
  - `AC24.1: a marker newer than the engine's version: no reply to an unparseable line, and it changes nothing`; `AC24.2: the same or an older marker replies as in AC10`.
  - `AC11.1: one decided event per setting whose in-force comment changed since last published, with repo, item null, decision 'set', by 'maintainer', setting, value as the line's words (on rule 1, off, 20, 0.10; a voided setting: its default's words), settingsIssue, settingsComment`; `AC11.2: a second upkeep appends none`; `AC11.3: a kill after the pending write and before the append, then a repeat, appends once` (make the real `appendEvent` path throw once after `settings-taken.json` holds the pending entry, run again, count lines in the real events file); `AC11.4: a changed issue number appends the old issue's pending events first, then starts taken empty`.
  - `AC22.1: a refused label creation, filing (a `GithubError` thrown by `fileIssue`, converted to `failure`), body edit or reply returns at that write with nothing after it attempted` (one case per write); `AC22.2` in `loop.test.js`: the loop prints one line naming the repository and the failed write, nothing on the same failure next cycle, its own line for a different one.
  - `loop.test.js`: `AC12.1: the loop runs upkeep once per cycle for each repository mayTake allows, after listPass and before the turn`; `AC12.2: an upkeep that throws a GithubError prints one line for the repository and the cycle's turn still runs`; a non-GithubError propagates.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/settings.test.js tests/bin-lib/engine/loop.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement `upkeep`** in the spec's order: find the issue (none: `createLabel`, then `period.fileIssue` with the label and `renderText`); read it with `github.issue` (body, author); rewrite when older per AC9's order; `judge` the comments once; reply to untaken lines (none for an unparseable line under AC24); publish newly taken lines. A refused write returns at once with `failure`. `period.fileIssue` and `pulls.comments` throw `GithubError` rather than returning a value, so upkeep wraps `fileIssue` and turns its throw into `failure: { write: 'file an issue', detail }`; the label, body-edit and reply writes return `{ ok: false, detail }` and become `failure` the same way; a thrown read of the comments is caught the same way (a failed read stops the upkeep for the repository, nothing written). Version comparison: an engine whose version is `'unknown'` counts as possibly older than the marker, so it leaves the body alone (AC9.2) and also gives no reply to a line it cannot parse, exactly as under AC24's newer marker. `settings-taken.json` records `{ comment, voided }` per setting under `taken` (`comment` the in-force comment id, `voided` true when that comment is an edited line that voided its setting); a setting counts as changed when either differs from what this machine last published, and the event key hashes `repo`, `settingsIssue`, `setting`, `settingsComment` and the voided flag, so `appendEvent` does not skip the void event. `settings-taken.json` is written with `writeJsonAtomic`: pending with keys first, each appended with `appendEvent`, then `pending` cleared and `taken` recorded. `loop.js`: create one map of its own, `settingsNoted`, once outside the cycle (never pruned by the `list.notes` sweep that prunes `noted`, which would reprint every cycle); after `listPass`, for each repo in `list.repos` where `mayTake(repo)`, call `upkeep` with a `say` that prints a line only when it differs from `settingsNoted.get(repo + ':' + kind)` and records it there, so the AC8.2 and AC23 lines and the AC22 failure lines each print once per text; wrap the call in a `try` that catches only `GithubError`. `upkeep` tests pass a `say` over their own persistent map across calls. `engine once` makes no upkeep call.
- [ ] **Step 4: Run** the two files plus `node --test tests/bin-lib/engine/events.test.js tests/bin-lib/engine/call-permissions.test.js` — Expected: PASS.
- [ ] **Step 5: Go-red control.** Delete in turn the pending-before-append order, the re-read before the reply post, the lowest-number choice and the return-at-the-failed-write; the matching test goes red each time; restore.
- [ ] **Step 6: Real-input probe.** Run `readSettings` over a real comment list: from the scratch repository after Task 1's live proof when reachable (post two `/set` lines by hand there), count the `/set` comments and their authors independently with `jq` over the raw `gh api` output, and record both counts in `$PIPELINE_RUN_DIR/evidence/`. If no real list is reachable, record the probe as shape-only.
- [ ] **Step 7: Commit** `Open, rewrite and reply on the settings issue and publish its lines (#6811)`.

### Task 5: Keep the issue out of every queue; session lane; conformance

**Files:**
- Create: `tests/engine-settings-session-lane-conformance.test.js`
- Modify: `plugin/bin/lib/engine/loop.js`
- Modify: `plugin/bin/lib/engine/check.js`
- Modify: `plugin/bin/lib/engine/admit.js`
- Modify: `plugin/bin/lib/console/recheck.js`
- Modify: `plugin/bin/lib/dispatch/queue-pull.js`
- Modify: `plugin/skills/dispatch/queue-pull-script.md`
- Modify: `plugin/skills/specify/next-mode.md`
- Modify: `plugin/skills/specify/SKILL.md`
- Modify: `plugin/skills/tidy/step-1-records.md`
- Modify: `plugin/skills/backlog/attention-mode.md`
- Test: `tests/bin-lib/engine/loop.test.js`
- Test: `tests/bin-lib/engine/check.test.js`
- Test: `tests/bin-lib/engine/admit.test.js`
- Test: `tests/bin-lib/dispatch/queue-pull.test.js`

**Interfaces:**
- Consumes: `LABELS.ENGINE_SETTINGS`.

- [ ] **Step 1: Failing tests.**
  - `AC13.1: candidatesOf never lists an engine-settings issue that also carries auto:build, ready and small` (`loop.test.js`); `AC13.2: engine check's rows count it in no row and the singles count excludes it` (`check.test.js`); `AC13.3: admit on it gives { ok: false, gone: true } with text "{repo}#{n} is the Engine settings issue, never an item" and writes no refused event` (`admit.test.js`).
  - `AC18.1: the eligible-pre-dep step drops an issue with engine-settings, auto:build, ready and small and keeps a sibling with the same labels but no engine-settings` (a fixture through `runPasses`/`makeContext`, assertions on arrays recorded in the fake after the run, per `dispatch-queue-exclusion-addition` row 10); `AC18.2: the parity suites pass with the same drop in the fence` (add one parity fixture reaching the drop).
  - In the conformance file (frozen mutation inputs, one shared assertion function that the go-red controls also call, per `skill-prose-conformance-tests`): `AC17.1: next-mode.md's EXCLUDE set holds engine-settings beside digest`; `AC17.2: SKILL.md's guard names engine-settings as a hard stop before the needs:definition check` (assert the order by index); `AC19.1: step-1-records.md gives engine-settings Keep at every age with the reason "the engine's settings issue, rewritten by the engine, never a record"`; `AC19.2: recheck.js EXCLUDED_LABELS holds engine-settings`; `AC20.1: attention-mode.md's script drops an engine-settings issue from records before needsRecords, botBlockedRecords and botParkedRecords`; `AC20.2: run on a snapshot with one engine-settings issue carrying needs:decision and bot:blocked, the script lists it in none of the three` (extract and run the `node -e` body as the existing attention-mode tests do; read how first); `AC25.1: the scan of plugin/bin/**/*.js and plugin/skills/**/*.md for lines with digest in quotes or backticks together with EXCLUDE, parent-issue, bot:in-progress, exempt or guard finds every such file naming engine-settings except the five allowlisted, each with its reason as the spec lists them`; `AC25.2: it fails when it finds fewer than the four digest roster files and when any of the seven roster files lacks engine-settings`; `AC25.3: a synthetic tree with a sixth excluding file lacking engine-settings makes the same assertion function throw`.
- [ ] **Step 2: Run** the listed files — Expected: FAIL. Absence control for AC25, before any edit: `grep -rnE "('digest'|\`digest\`)" plugin/bin plugin/skills | grep -E "EXCLUDE|parent-issue|bot:in-progress|exempt|guard" | grep -vF engine-settings` must print the nine lines of the Digest-roster result above (it matches on the pre-change tree; the search is scoped to `plugin/`, so none of the `:!` run-artifact exclusions is owed).
- [ ] **Step 3: Implement the code halves.** `candidatesOf`: drop `listed` entries carrying `LABELS.ENGINE_SETTINGS` before `isSmallRoute`. `readSingles`: the same filter on `all.issues` before `.slice(0, limit)`. `admit.js`: before the `small` refusal, return `{ ok: false, gone: true, text: \`${where} is the Engine settings issue, never an item\` }` when the label is present (`run-item.js` already ends the turn on `gone`). `recheck.js`: add the label to `EXCLUDED_LABELS`. `queue-pull.js` `eligible-pre-dep`: read how `parseRecordFacets` (`plugin/bin/lib/issues/record.js`) normalizes labels and drop an issue whose label names include `engine-settings`, whatever its grants.
- [ ] **Step 4: Implement the prose halves** (read each neighbouring `digest` text first, edit in place):
  - `queue-pull-script.md`: first cut at least the bytes the drop adds plus 100 B of margin from elsewhere in the file (trim restated prose, or move a lazy rationale into `queue-pull-notes.md` with a one-line pointer), then add the same drop to the `eligiblePreDep` filter chain (fence near line 156); `wc -c` must stay at or under 52,500: record the number. For every block cut, grep `tests/` and `plugin/` for two or three of its distinctive phrases and re-point each pin found (Moved-prose and Prose-held pin checks).
  - `next-mode.md`: `engine-settings` in the `EXCLUDE` set (line ~199) and in both prose lists (~138-140 and ~334-335).
  - `specify/SKILL.md`: the digest-container guard (line ~81) stops on `engine-settings` too, with its own stop message naming the Engine settings issue, still before the `needs:definition` check.
  - `tidy/step-1-records.md`: `Keep` at every age, with the reason "the engine's settings issue, rewritten by the engine, never a record", beside line ~85.
  - `backlog/attention-mode.md`: drop an issue carrying `engine-settings` from `records` before the three sets (line ~59).
  - Record each edited file's `wc -c` against `RAIL_BYTES`.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/ tests/bin-lib/dispatch/ tests/engine-settings-session-lane-conformance.test.js`; re-run Step 2's grep with `| grep -vF engine-settings` — Expected: only the five allowlisted files remain and every test passes. Go-red: in a scratch copy remove `engine-settings` from each of the seven roster files; the shared assertion throws for each.
- [ ] **Step 6: Whole-suite verdict and proof.** Push and read PR CI for the full-suite verdict (a scoped green misses the test-source scans). The proof line follows.

Proof(auth): readSettings gives no value for a login whose permission cannot be read, and ignores a non-admin, a bot and the engine's own login (AC5.1, AC6.3), pinned by tests that go through the real whoseWord path with a fake permission endpoint, and an edited admin line voids its setting (AC21.1).

- [ ] **Step 7: Commit** `Keep the settings issue out of queues, rows, admission and the session lane (#6811)`.

## Coverage map and waivers

Clauses not carried by a test name above are covered here (`AC{item}.{clause}`, split on sentence ends and `;`):

| Clause | Covered by |
|---|---|
| AC1.2, AC1.3, AC1.4, AC1.6, AC1.7 | Task 3 `AC1.1` to `AC1.8`: one test per example line of AC1, each id asserted on its own line |
| AC5.2 | Task 3 `AC5.1` (the parenthetical states why; the same test) |
| AC6.5, AC6.6, AC6.7, AC6.8, AC6.9, AC6.10 | Task 3 `AC6.3`, one case per rule (b) to (f) |
| AC6.11 | Task 3 `AC6.1` (a failed read gives `{ ok: false, why }`, which the stand-in parts consume) |
| AC10.5 | Task 4 `AC10.4` (the edited-line reply text) |
| AC14.2 | Task 2 Step 4 runs `report.test.js` unchanged beside the new case |
| AC16.2 | Task 1 Step 5 runs `call-permissions.test.js` |
| AC19.3 | Task 5 `AC19.2` |
| AC20.3 | Task 5 `AC20.1` |
| AC21.4 | Task 3 `AC21.3` |
| AC23.2, AC23.3 | Task 4 `AC8.2` and `AC23.1` (each line printed once, again only on a text change) |
| AC23.4 | Task 4 `AC23.1` (the lowest-numbered issue is still used) |
| AC24.3 | Task 4 `AC24.2` |

Waived tests/bin-lib/dispatch/queue-pull-oracle.js: read only; the parity suites run `queue-pull-script.md`'s fence through it (Task 5 Step 5).
Waived hub/packages/core/src/engineFloorFold.ts: lives in the hub repository outside this checkout; read at spec time, and its constraint is written into `docs/engine-files.md` in Task 2 Step 3.

## Self-review notes

- Spec coverage: Deliverables map to Tasks 3 and 4 (module, issue, rewrite, replies, events), 5 (queue exclusions, session lane), 2 (report, docs, shapes) and 1 (call names, label constant). AC1 to AC25 are cited by clause id in the test names above.
- Type consistency: `judge`'s verdict names and `versionOf` are defined in Task 3 and consumed by Task 4; `author` (Task 1) is consumed by Task 4 (AC23); `SETTING_NAMES` (Task 2) is consumed by Task 3.
- Tasks 1 and 2 stay apart because the identity proof and the event shape are independently reviewable; Task 5 stays one task because its code and prose halves share one conformance test.
