# Branches up to date in the engine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third engine setting, `branches-up-to-date` (off by default, rule 1), that brings an item's branch up to date with main before a worker's visit through the existing `bringUpToDate`, plus, off or on, a `branchState` fact on every visit event and `behindVisits` on every `held` event.

**Architecture:** The read (fetch the default branch once, ask whether the item's commit holds it) always runs before a Build visit of an item whose branch is pushed and before every Test run; the act (`bringUpToDate`, fed the read's fetch) runs only with the setting on rule 1 and a branch behind. Both live in `step-start.js`'s new `branchBeforeVisit`; `run-item.js` calls it and puts its fields on the visit event, in the same move that folds them into the checkpoint's `branchVisits` count, which the next `held` move publishes as `behindVisits` and resets.

**Tech Stack:** Node 18+ CommonJS (CI runs Node 20), `node --test`, real git in tests.

**Spec:** `.claude-tweaks/pipelines/2026-12-11T081511-spec-6957/work/6957-spec.md` (worktree copy; record #6957)

Scope keywords: five settings, eight lines

**Caller grep (sole-site check):** `rg -l -e bringUpToDate -e updateFromBase plugin tools tests` → `plugin/bin/lib/engine/{answers,run-item,step-start,workspace}.js`, `tools/engine-identity-proof.js`, `tests/bin-lib/engine/{decided-pickup,workspace}.test.js` (plus test files naming them). `answers.js`, `tools/engine-identity-proof.js` and `decided-pickup.test.js` are unchanged callers: `fetched` defaults to `false`, so their calls behave as today (criterion 15).

Waived tests/bin-lib/engine/release-compat.test.js: run unchanged in Task 1 Step 4 and Task 8 Step 4; never edited (release 1 is frozen).

**Execution:** per task (subagent-driven).

## Spec amendments (applied by this plan, logged at build)

- **D1 — decided by the user at planning (hub item 1279): only a passing Test run's `finished` event carries a Test run's `branchState`** (criterion 18 as written). A failed Test (its `tests-failed` `sent-back`, or a third-trip `held`) writes no visit event and is not counted; an update it pushed stays remembered on the checkpoint (`branchUpdate`), and the item's next visit event carries it (criteria 17, 18). Criterion 16's `Test failed right after an update: {t}` line is dropped: as written it could only read 0.
- **A2 — take-out's held event.** `plugin/bin/lib/engine/take-out.js` also writes a `held` event (reason `accept`); criterion 10 ("every `held` event") covers it, so it is in Task 6's Files though the spec's Key Files omit it.
- **A3 — a start that is not the checkpoint's commit.** A `change` answer to a hold raised at Build keeps a recorded start tree that may hold edits the commit does not. Merging main and taking the start from the merge would drop them. Under the spec's closed rule ("a result outside this list is `update-failed` with `cause: 'error'`"), when `cp.startTree` is not the tree of `cp.commit`, the act is not attempted and the visit event carries `update-failed` / `error`; the read itself still runs.
- **D2 — decided by the user at planning (hub item 1279): every `started` event at `build · implement` of an item that has a branch carries `branchState`.** The first `started` event of a visit runs the read (and the act); every later one in the same visit (a second try, or a launch repeated after an engine restart) carries the fields remembered on the checkpoint (`branchVisit: { visit, fields }`) with no new read and no new fold, so `behind` grows once per visit (criterion 10).
- **A5 — a remembered update and a later read that does not hold main.** When `cp.branchUpdate` is set and this visit's read finds the branch behind again (main moved after the update), the event carries what this visit found and did (`behind` with the setting off; with it on, its own act's result), and the fold sets `updated: true` from `cp.branchUpdate` in the same move, so criterion 11's line still names the merge that is on the branch. Only a visit event's move clears `branchUpdate`.

## Global Constraints

- The names in the spec's Data / API Surface are a public contract, written exactly: setting `branches-up-to-date`; lines `/set branches-up-to-date on rule {n}` and `/set branches-up-to-date off`; `set` values `on rule {n}` / `off`; fields `branchState` (`current`, `behind`, `brought-up-to-date`, `conflict`, `update-failed`, `unread`), `conflictFiles` (integer ≥ 1, only with `conflict`), `cause` (with `update-failed`: `moved`, `push-refused`, `pull-request-open`, `error`; with `unread`: `fetch-failed`, `error`), `behindVisits` (integer ≥ 0, on every `held` event); capability `{ name: 'branches-up-to-date', rule: 1 }`; found lines `its branch conflicts with main in {n} files` (`1 file` for one) and `its branch was brought up to date with main before this visit`.
- Settings-issue text, verbatim (criterion 14): line `/set branches-up-to-date on rule 1` with effect `the engine brings an item's branch up to date with main before a worker's visit, by rule 1`; line `/set branches-up-to-date off` with effect `the engine leaves every branch as it is`; the defaults sentence names `branches-up-to-date off`; paragraph `Rule 1 of "Branches up to date": before a worker's visit, the engine brings the item's branch up to date with main when it is behind and does not conflict. It adds no visit. A branch that conflicts is left as it is, and its next question says so.`
- Report lines, verbatim (criterion 16): `visits that started behind main: {b} of {v}`; `brought up to date before {n} visits · left as it was, a conflict: {c} · not updated: {f}`. The `Test failed right after an update: {t}` line is not printed (D1).
- Never a `decided` event for the act; never a `sent-back` written by this path; no try used, no trip counted, no wait on setup started, no pull request closed or opened by this path.
- The three existing callers of `bringUpToDate` keep their behaviour; this path's handling sits around `bringUpToDate`, never inside it (its new `fetched` option defaults to today's behaviour).
- Where code or a test counts the settings, it takes the count from `SETTING_NAMES`, never a literal.
- Every vocabulary in `shapes.js` is add-only; an event written by 6.194.0 still validates (`release-compat.test.js` stays green, `tests/fixtures/engine/release-1/` is never edited).
- Governing project skills, quoted verbatim:
  - `versioned-contract-release-fixture`: "Release 1 has shipped (v6.182.0), so `release-1/` and its literals are frozen: never edit or re-copy them. An example added later is listed in `AFTER_RELEASE_1` instead of copied, until the release that adds `release-2/` freezes it and empties the list." / "Every validator accepts unknown extra fields (`shapes.js` header), which is what makes adding a field safe for a copied older validator." / "`tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit."
  - `engine-crash-and-signal-tests`: "one `planned`, one `finished` and one commit per thing that happened once, and no event without its move;" / "`restarts`, `ends` and `roundTrips` in the checkpoint, not only the run's result;" / "A caller's own write that must happen only once a merge of main is about to be pushed goes in through `bringUpToDate`'s `beforePush` option, which runs just before that push, so an update that conflicts or finds the branch current never reaches it." / "**Branch on an exec result's `code` alone.** The engine's exec result sets `error` on every non-zero exit, so a test like `r.code === 1 && !r.error` (git's \"nothing to revert\") is never true. Check `r.code`."
  - `engine-github-call-naming`: "**The name as a string literal at the call site.** `github.api(args, 'read a pull request')`, `pulls.must(github, what, args, 'read a pull request')`, `s.github.gitEnv({ remote: true, call: 'git fetch' })`." This plan adds no new GitHub call: it reuses `pulls.pull` (the open pull request read), `pulls.branchHead` (inside `bringUpToDate`) and the existing `git fetch` call; a new call would need the table row and the proof per that skill.
  - `engine-output-path-scrubbing`: "A line printed with no event still goes through `sayScrub`" (heading rule). The new fields carry no text; the notice passes `settingsNotice`'s existing `holds.quiet` and `s.scrub`; any new `s.say` line with a path goes through `s.sayScrub`.
  - `git-ground-truth-test-env`: "**Prove both under the runner.** Run `node tools/run-tests.js --files-from <list>`, never only a bare `node --test`: the runner's env is part of the test's input." Applies to the real-git tests in Tasks 3–5.
  - `station-event-producer-addition`: none of its rules apply — it governs `station-events` emitters (`stations.js`), and this plan adds fields to engine `events.jsonl` events only. `lib-module-split`, `headless-worker-launch` and the report-adjacent `gh-api-module-pattern` / `driver-step-addition` skills: no module split, no worker launch or sandbox change, no gh-calling CLI change.

## Review Focus

1. **An engine restart, or a second try, in a Build visit** (another `started` event for the same visit): it carries the remembered `branchState` fields and `behind` grows once (D2). Test in Task 5.
2. **A `change` answer that kept an uncommitted start tree, setting on, branch behind**: nothing merged or pushed, the start tree's edits are what the worker starts from, `update-failed` / `error` (A3). Test in Task 4.
3. **The settings issue cannot be read** (a GitHub read fails): the setting counts as off, the read still runs and the visit carries `behind` or `current`; nothing is merged. Test in Task 2.
4. **A guarded file changed only on main, after an update**: the item is not held for it, since `refs/engine/base` moved to the merge's second parent. Test in Task 5.
5. **A Test that fails right after an update**: its `sent-back` carries no `branchState`, the update stays remembered, and the next Build visit's `started` event carries `brought-up-to-date`, so the next question says the branch was brought up to date (D1, criteria 11, 18). Test in Task 5.

---

### Task 1: The contract — event fields, setting name, checkpoint fields

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`SETTING_NAMES` ~285, `FIELD_TYPES.event` ~314, `validateEvent` ~566, exports ~1116)
- Modify: `plugin/bin/lib/engine/checkpoint.js` (`ADDITIVE` ~71, exports)
- Modify: `docs/engine-files.md` (the `Setting names:` line ~141 and any table `engine-files-doc.test.js` pins against `FIELD_TYPES` / `SETTING_NAMES`)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js` (run; edit only if it needs a new row listed)

**Interfaces:**
- Produces (shapes.js): `BRANCH_STATES` = frozen `['current', 'behind', 'brought-up-to-date', 'conflict', 'update-failed', 'unread']`; `BRANCH_CAUSES` = frozen `{ 'update-failed': ['moved', 'push-refused', 'pull-request-open', 'error'], unread: ['fetch-failed', 'error'] }`; `BEHIND_STATES` = frozen `['behind', 'brought-up-to-date', 'conflict', 'update-failed']` (the states a visit "started behind main" with); `SETTING_NAMES` gains `'branches-up-to-date'` (appended).
- Produces (checkpoint.js): `BRANCH_VISITS_ZERO` = frozen `{ behind: 0, updated: false, conflictFiles: null }`; `branchVisitsOf(cp) -> { behind, updated, conflictFiles }` (the zero value when absent); `foldBranchVisit(prev, fields, { remembered = false } = {}) -> { behind, updated, conflictFiles }` where `fields` is `{ branchState, conflictFiles?, cause? }`: `behind + (BEHIND_STATES.includes(state) ? 1 : 0)`, `updated || state === 'brought-up-to-date' || remembered` (A5), `conflictFiles` = the field when the state is `conflict`, else `null` (the newest visit's).
- Produces (checkpoint ADDITIVE keys): `branchVisits` (`{behind: count, updated: boolean, conflictFiles: null | integer ≥ 1}`), `branchUpdate` (`null | { commit: string }` — an update this path pushed that no visit event has named yet), `branchVisit` (`null | { visit: count, fields: { branchState: string, conflictFiles?, cause? } }` — the Build visit whose read already ran and the fields its `started` events carry, D2). `cp.updating` is not reused.

Proof(public-contract): every contract name is pinned by a test that fails on a rename — `shapes.test.js` (AC12 accept/refuse cases), `word.test.js` (AC13 entry), `settings.test.js` (AC1 set-event values, AC14 text), `engine-files-doc.test.js` (doc rows), and `release-compat.test.js` stays green unchanged, proving 6.194.0's events still validate (Tasks 1, 2, 8).

- [ ] **Step 1: Write the failing tests** in `shapes.test.js`, one `test` per clause, each calling `validateEvent` on a `started` event at `build · implement` built like the file's existing valid ones:
  - `AC12.1: validateEvent accepts branchState, conflictFiles, cause and behindVisits` — each of the six states (with `cause` where required), `conflict` with `conflictFiles: 2`, and a `held` event with `behindVisits: 0` → `ok: true`.
  - `AC12.2: refuses a branchState outside the six` (`'stale'` → `ok: false`), `conflictFiles` of `0`, `1.5` and `'2'` → refused, `conflictFiles: 1` beside `behind` → refused, `behindVisits: -1` and `2.5` → refused, `branchState: 'update-failed', cause: 'fetch-failed'` and `branchState: 'unread', cause: 'moved'` → refused, `branchState: 'current', cause: 'moved'` → refused (no cause word belongs to it).
  - `AC12.3: cause on an event without branchState keeps today's rules` — a `waiting` event with `cause: 'credential'` and a `held` event with `cause: 'tests-failed'` validate exactly as before (equal `ok` to the result without the new code: assert `ok: true`).
  - `SETTING_NAMES ends with branches-up-to-date` and `a decided set event naming branches-up-to-date validates`.
  - In a checkpoint describe block (same file or the file that already tests `checkpointErrors`): `AC10.5: a checkpoint without branchVisits reads as the zero value` (`branchVisitsOf({})` deep-equals `{ behind: 0, updated: false, conflictFiles: null }`), `foldBranchVisit` cases (`behind` then `brought-up-to-date` then `current` → `{ behind: 2, updated: true, conflictFiles: null }`; then `conflict` with 3 → `{ behind: 3, updated: true, conflictFiles: 3 }`; then `unread` → `conflictFiles: null`, `behind` unchanged; `remembered: true` with `behind` → `updated: true`), and a checkpoint with `branchVisits: { behind: -1, ... }` / `branchUpdate: { commit: 3 }` refused by `readCheckpoint`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 (the new cases; `BRANCH_STATES` undefined)

- [ ] **Step 3: Implement** the Interfaces above. In `FIELD_TYPES.event` add `branchState: ['string'], conflictFiles: ['integer'], behindVisits: ['integer']` (`cause` keeps `['string']`). In `validateEvent`, a block that runs only when `'branchState' in event` (state in `BRANCH_STATES`; `cause` present iff the state is a key of `BRANCH_CAUSES` and in its list; `conflictFiles` present iff `conflict`, an integer ≥ 1), and, independent of it, `conflictFiles` without `branchState: 'conflict'` refused and `behindVisits` an integer ≥ 0. The `SETTING_NAMES` comment ("The five settings …") stops counting. Update `docs/engine-files.md`' `Setting names:` line and whatever rows `engine-files-doc.test.js` pins to these exports.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/stand-in-shapes.test.js`
Expected: PASS, `release-compat.test.js` unchanged.

- [ ] **Step 5: Commit** — `git add` the five files; message `Add the branch-state fields and setting name to the engine's shapes — #6957 Task 1`.

### Task 2: The setting — grammar, text, notice, capability

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/branches-rule.js`
- Modify: `plugin/bin/lib/engine/settings.js` (header, `DEFAULTS`, `RULE_TEXTS`, `STAND_IN_TITLES`, `parseSetLine`, `DEFAULT_WORDS`, `LINES`, `renderText`, exports)
- Modify: `plugin/bin/lib/engine/word.js` (`KNOWS`)
- Modify: `docs/engine-files.md` (the settings issue's line table ~222, its defaults sentence ~233, the `knows` names list ~85-94, and the notice-marker sentence beside the deputy's)
- Modify: `docs/journeys/change-an-engine-setting-with-a-set-line-6811.md` (line 25: "the eight lines the engine takes for the five settings" → stop counting: "the lines the engine takes for each setting")
- Test: `tests/bin-lib/engine/settings.test.js`
- Test: `tests/bin-lib/engine/word.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Consumes: `shapes.SETTING_NAMES` (Task 1).
- Produces (`branches-rule.js`, shaped like `deputy-rule.js`, requiring only `./question`): `RULE` = frozen `{ name: 'branches-up-to-date', number: 1, text }` where `text` is the criterion-14 paragraph after its `Rule 1 of "Branches up to date": ` prefix; `noticeMarker(handed, runs)` = `question.noticeMarker('branches-up-to-date', handed, runs)`; `noticeText({ repoName, handed, runs }) -> string`, four lines: `"Branches up to date" is off in {repoName}: you handed over rule {handed}; this engine runs rule {runs}.`, `Rule {runs}: {text}`, `To switch it on: /set branches-up-to-date on rule {runs}`, the marker.
- Produces (settings.js): `branchesSetting(s) -> { on: boolean }` — never throws: `readSettings` throwing or returning `ok: false` → `{ on: false }`; value `{ on: true, rule: 1 }` → `{ on: true }`; `{ on: true, rule: N≠1 }` → posts through `settingsNotice(s, read.issue, { standIn: 'branches-up-to-date', text: noticeText(...), handed: N, runs: 1 })` and returns `{ on: false }`; off → `{ on: false }`.
- Produces (word.js): `KNOWS` gains `Object.freeze({ name: 'branches-up-to-date', rule: branches.RULE.number })`, appended.

Proof(auth): a `/set branches-up-to-date on rule 1` comment by a non-admin leaves `readSettings(...).values['branches-up-to-date']` at `{ on: false, rule: null }` and draws exactly one `REPLY_NOT_ADMIN` reply over two upkeep passes (Task 2, test `AC2.1`); only `judge`'s existing admin gate decides, unchanged.

- [ ] **Step 1: Write the failing tests**
  - settings.test.js: `AC1.1: on rule 1 sets branches-up-to-date` (`parseSetLine('/set branches-up-to-date on rule 1')` deep-equals `{ kind: 'set', setting: 'branches-up-to-date', value: { on: true, rule: 1 }, text: 'on rule 1' }`); `AC1.2: off sets it off` (`value: { on: false, rule: null }, text: 'off'`); `AC1.3: the stand-ins' reasons refuse on, on rule, on rule 0, on rule 1 now and sometimes` (each `kind: 'unusable'` with `why` equal to: `'on needs a rule: on rule {n}'`, `'on rule needs a rule number from 1 to 999'`, `'the rule is a whole number from 1 to 999'`, `'nothing may follow the rule number'`, `'branches-up-to-date takes on rule {n} or off'`); `AC1.4: the default is off and its set events are the stand-ins' shape` (`DEFAULTS['branches-up-to-date']` deep-equals `{ on: false, rule: null }`; an upkeep pass over an admin's `/set branches-up-to-date on rule 1` appends one `decided` event with `setting: 'branches-up-to-date', value: 'on rule 1'`, and over `off` one with `value: 'off'`); an unknown setting name's reason is `'the setting name is not one of the six settings'`, asserted as `` `the setting name is not one of the ${COUNT_WORDS[SETTING_NAMES.length]} settings` `` with the test's own word list, never the literal `six`.
  - `AC2.1 AC2.2: a non-admin's line changes nothing and draws one reply` (the Proof(auth) test: two upkeep passes over a write-permission commenter's `/set branches-up-to-date on rule 1`; `readSettings`' value stays the default and exactly one comment carrying `REPLY_NOT_ADMIN` and its reply marker is posted).
  - `AC3.1: on rule 2 leaves the setting off` (`branchesSetting` over a settings issue in force at `on rule 2` → `{ on: false }`); `AC3.2: one notice, found by its marker on later passes` (two calls post one comment on the settings issue whose last line is `<!-- engine-notice branches-up-to-date rule 2 to 1 -->` and whose first line is `"Branches up to date" is off in {repo}: you handed over rule 2; this engine runs rule 1.`).
  - Review Focus 3: `a settings issue that cannot be read counts as off` (the comments read throws a GithubError → `{ on: false }`, no throw).
  - `AC14.1: the text lists the two lines, the default and the rule paragraph` (`renderText({ slug, version })` contains, each as a full line, ``- `/set branches-up-to-date on rule 1`: the engine brings an item's branch up to date with main before a worker's visit, by rule 1``, ``- `/set branches-up-to-date off`: the engine leaves every branch as it is``, a defaults line containing `branches-up-to-date off`, and the exact criterion-14 paragraph).
  - word.test.js: `AC13.1: the word lists branches-up-to-date with rule 1` (`KNOWS` contains `{ name: 'branches-up-to-date', rule: 1 }`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/settings.test.js tests/bin-lib/engine/word.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** the Interfaces. In `parseSetLine`, `name === 'branches-up-to-date'` → `standIn(name, rest)`; the unknown-name reason takes its number word from `SETTING_NAMES.length` through a small `COUNT_WORDS` array (one to twelve); the header comment stops counting the settings. Add the two `LINES` rows after `priority-first`'s, the `RULE_TEXTS` entry `{ standIn: 'branches-up-to-date', number: 1, text: branches.RULE.text }`, `STAND_IN_TITLES['branches-up-to-date'] = '"Branches up to date"'`, `DEFAULT_WORDS['branches-up-to-date'] = 'off'`, and `, branches-up-to-date off` before the defaults sentence's period; `renderText`'s "eight lines" comment says the lines instead. Update `docs/engine-files.md` (two table rows, defaults sentence, a `knows` bullet "`branches-up-to-date` with `rule`, added by Branches up to date in the engine (#6957); the hub draws the "Branches up to date" block", and the notice marker `<!-- engine-notice branches-up-to-date rule {handed} to {runs} -->`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/settings.test.js tests/bin-lib/engine/word.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/accept-stand-in.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — the seven files; `Add the branches-up-to-date setting, its text and its capability — #6957 Task 2`.

### Task 3: The read in the working copy, sharing the update's fetch

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/workspace.js` (beside `updateFromBase`; exports)
- Test: `tests/bin-lib/engine/workspace.test.js`

**Interfaces:**
- Produces: `fetchBase({ exec, github, workDir, baseRef }) -> string` — the tracking ref `refs/remotes/origin/{baseRef}`, fetched with exactly `updateFromBase`'s fetch call (same args, same `call: 'git fetch'` name); throws `WorkspaceError('fetch-failed', …)` as `updateFromBase` does today. `holdsBase({ exec, github, workDir, baseRef, commit }) -> boolean` — `git merge-base --is-ancestor {tracking} {commit}` with no fetch; `code === 0` → true, `1` → false, else `WorkspaceError('git-failed')` (branch on `code` alone). `updateFromBase` gains `fetched = false`: true skips its own fetch and uses the tracking ref as it stands; it calls `fetchBase` otherwise (no behaviour change for today's callers).

- [ ] **Step 1: Write the failing tests** against real repositories built the way the file's `updateFromBase` tests build them (an origin with `main` and an item branch):
  - `AC4.1: holdsBase is false for a branch lacking main's commits and changes nothing` — after `fetchBase` + `holdsBase` on a branch behind main: `false`; HEAD, `git status --porcelain` and the origin's branch head equal before and after.
  - `AC4.3: holdsBase is true when the branch holds all of main`.
  - `AC8.1: a fetch that fails throws fetch-failed` (origin URL pointed at a missing path → `WorkspaceError` with `code: 'fetch-failed'`).
  - `AC8.4: updateFromBase with fetched: true makes no second fetch` — with an `exec` wrapper counting `fetch` argv calls: `fetchBase` then `updateFromBase({ fetched: true })` → exactly 1 fetch, and the merge still lands (`state: 'merged', pushed: true`).
  - `AC6.2: a conflicting update leaves HEAD and the working tree as they were` (real conflict: same line changed on main and branch → `state: 'conflict'`, HEAD equal, `git status --porcelain` empty, origin branch head equal).

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/workspace.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** `fetchBase`, `holdsBase` and `updateFromBase`'s `fetched` option; export both.

- [ ] **Step 4: Run tests to verify they pass** (under the runner, per `git-ground-truth-test-env`)

Run: `node tools/run-tests.js --files-from <(printf '%s\n' tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/run-item-update-from-main.test.js tests/bin-lib/engine/merge-run-again.test.js)`
Expected: PASS

- [ ] **Step 5: Commit** — `Let the engine read whether a branch holds main with one fetch — #6957 Task 3`.

### Task 4: The read and the act before a visit

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/step-start.js` (`bringUpToDate`'s options; new `branchBeforeVisit`; exports)
- Test: `tests/bin-lib/engine/step-start.test.js`
- Read, unchanged (criterion 15): `plugin/bin/lib/engine/answers.js` (the merge answer and `carryRunAgain` keep calling `bringUpToDate` without `fetched`) and its pin `tests/bin-lib/engine/decided-pickup.test.js`, run in Step 4

**Interfaces:**
- Consumes: `workspace.fetchBase`, `workspace.holdsBase`, `updateFromBase({ fetched })` (Task 3); `checkpoint.branchVisitsOf` (Task 1).
- Produces: `bringUpToDate(s, cp, { beforeMerge, beforePush, fetched = false })` — `fetched` passed through to `updateFromBase`. `branchBeforeVisit(s, cp, { on }) -> { branchState, conflictFiles?, cause? }` — never throws for a read or act failure (a `NoCredentialError` from the read is also mapped, to `unread` / `error`), never starts a wait, never writes an event. Order: `ensureCopy(s, cp)` (outside the try: its faults stay today's); read = `fetchBase` then `holdsBase({ commit: cp.commit })` — `fetch-failed` → `{ branchState: 'unread', cause: 'fetch-failed' }`, any other throw → `unread` / `error`; holds → `cp.branchUpdate ? 'brought-up-to-date' : 'current'`; behind and `!on` → `behind`; behind and on: `cp.startTree` not equal to `workspace.headTree(at(s))` → `update-failed` / `error` (A3); `cp.pr` set and `pulls.pull(s.github, s.slug, cp.pr).state === 'open'` → `update-failed` / `pull-request-open` (a failed read of it → `update-failed` / `error`); else `bringUpToDate(s, cp, { fetched: true })` mapped by the spec's closed rule — `current` → `current`, `merged` → one `put(s, { commit, base, pushed: true, startTree: workspace.headTree(at(s)), updating: null, branchUpdate: { commit } })` then `brought-up-to-date`, `conflict` → `{ branchState: 'conflict', conflictFiles: files.length }`, `moved` / `push-refused` → `update-failed` with that cause, a throw or any other result → `update-failed` / `error`. With `cp.branchUpdate` set and the branch behind again, the result is this visit's own (A5); a second `merged` replaces `branchUpdate.commit`. One `s.say` line on `brought-up-to-date` (`{station} · {step}      {branch} brought up to date with main at {sha7}; no visit added`) and on `conflict` (`… conflicts with main in {n} file(s); left as it was`).

Proof(irreversible-side-effect): the only write is `bringUpToDate` → `workspace.updateFromBase` (a `--no-ff` merge on the item's own branch, a non-force `git push` of that branch, never main), reached only when `branchesSetting` returns `on: true` (rule 1 handed over by an admin); tests assert with the setting off the remote branch head and working tree are byte-equal before and after (Task 4, `AC4.2`), on a conflict the same (Task 4, `AC6.1`), and that the main ref on the remote never moves (Task 5, `AC5.1`); the next question says it happened (Task 6, `AC11.1`).

- [ ] **Step 1: Write the failing tests** with the file's existing fake `s` over a real origin (and its fake GitHub's `branchHead` / `pull` routes):
  - `AC4.2: off and behind -> behind, nothing merged, pushed or changed` (origin branch head, local HEAD, `git status --porcelain` and the checkpoint equal before and after).
  - `AC4.4: holding main -> current`.
  - `AC5.2: on and behind without conflict -> brought-up-to-date, pushed, start taken from the merge` (origin branch head is a merge commit whose second parent is main's tip; checkpoint `commit` = it, `base` = main's tip, `startTree` = its tree, `branchUpdate.commit` = it, `updating: null`; `roundTrips` unchanged).
  - `AC6.1: on and a conflict -> conflict with conflictFiles, branch and working copy as before` (two conflicting files → `conflictFiles: 2`; heads and status equal).
  - `AC7.1: moved -> update-failed moved` (fake head ≠ `cp.commit`), `AC7.2: push refused -> update-failed push-refused` (origin rejects pushes via a `pre-receive` hook), `AC7.3: an unknown result -> update-failed error` (a `bringUpToDate` stub-free path: `pulls.branchHead` throws a GithubError → `error`), `AC7.4: no wait is started` (no `waiting` event and no `events.readWaiting` entry after each).
  - `AC8.2: the fetch fails -> unread fetch-failed, on or off`; `AC8.3: another read failure -> unread error` (`holdsBase` on a commit the copy lacks).
  - `AC17.1: a recorded update reads as brought-up-to-date once the branch is current` (checkpoint with `branchUpdate` set and the branch holding main → `brought-up-to-date`, nothing pushed).
  - `AC19.1: an open pull request -> update-failed pull-request-open, nothing pushed, the pull request neither closed nor opened` (fake `pull` route reports `open`; no `closePull` / create call made).
  - Review Focus 2: `an uncommitted start tree -> update-failed error, nothing merged` (A3).
  - `A5: a remembered update and a branch behind again -> this visit's own state` (off → `behind`; on → `brought-up-to-date` with `branchUpdate.commit` the new merge).
  - `the three callers' bringUpToDate without fetched fetch as before` (one fetch counted).

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/step-start.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** `branchBeforeVisit` and the `fetched` pass-through as specified in Interfaces.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node tools/run-tests.js --files-from <(printf '%s\n' tests/bin-lib/engine/step-start.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/merge-run-again.test.js tests/bin-lib/engine/decided-pickup.test.js)`
Expected: PASS

- [ ] **Step 5: Commit** — `Read and bring an item's branch up to date before a visit — #6957 Task 4`.

### Task 5: The visits — wiring Build and Test

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`startWorker` ~298, `implementPhase`, `testPhase` ~630, `tripBack`)
- Test: `tests/bin-lib/engine/run-item-update-from-main.test.js`

**Interfaces:**
- Consumes: `branchBeforeVisit` (Task 4), `settings.branchesSetting` (Task 2), `checkpoint.foldBranchVisit` / `branchVisitsOf` (Task 1).
- Produces: `startWorker(s, cp, where, { …, fields = {} })` spreads `fields` into the `started` event. The visit move's checkpoint patch, only on a visit event that runs the read (the first Build `started` of a visit, a passing Test `finished`): `{ branchVisits: foldBranchVisit(branchVisitsOf(cp), fields, { remembered: Boolean(cp.branchUpdate) }), branchUpdate: null }`, plus `branchVisit: { visit: cp.visit, fields }` on a Build visit — in the same `mv` as the event. A later `started` event of the same visit carries `cp.branchVisit.fields` and patches nothing (D2). `tripBack` and every hold are unchanged: they carry no fields and touch neither `branchVisits` nor `branchUpdate` (plan-review row 3).
- When the read runs: a Build visit — in `implementPhase`, after `accountFor` and before `establish`, when `cp.pushed === true` and `!(cp.branchVisit && cp.branchVisit.visit === cp.visit)` (an item's first visit has `pushed: false` — AC9; a visit already read carries its remembered fields — D2); the checkpoint is read again after it, and `establish` takes that one. A Test run — in `testPhase`, after the red-base block and before `ensureCopy`, every run; the checkpoint is read again after it. `on` is `settings.branchesSetting(s).on`, read only when the read runs.
- Visit events (D1, D2): every Build `started` of an item that has a branch, and the passing Test `finished`. A failed Test's `sent-back`, a third-trip `held`, a red base's wait and a stop write no fields.

- [ ] **Step 1: Write the failing tests** in `run-item-update-from-main.test.js`, driving `runItem` over its existing world with the settings issue's comments set per case:
  - `AC4.5: off, a second Build visit behind main carries branchState behind and the remote is unchanged` and `AC4.6: off, a Test run behind main carries behind on its finished event`.
  - `AC5.1 AC5.3 AC5.4: on, behind, no conflict: the visit starts from the merged commit, no sent-back, no try, no trip, the same number of started events as off` — compare `seq(w)` counts of `started` between an on run and an off run of the same world; the origin's `main` ref equal before and after (Proof(irreversible-side-effect)); the worker's launch saw HEAD = the merge.
  - `AC6.3: on, a conflict: the visit goes on, its started event carries conflict and conflictFiles`.
  - `AC7.5: on, the branch moved by another hand: update-failed moved and the visit goes on` (no `waiting` event).
  - `AC9.1: an item's first Build visit carries no branchState`.
  - `AC10.1: behind grows in the same move as the visit event` (after the event, `checkpoint.branchVisits.behind` = 1; `branchUpdate` null).
  - `AC15.1: the red-base Test, setting off, writes its events as before plus branchState on finished` — the existing red-base sequences in this file keep their expected events, with `branchState: 'current'` added to the passing `finished` event as the only change (D1); update those expectations explicitly.
  - `AC17.2: a kill between the update's push and the started event starts the visit once, carrying brought-up-to-date` — enumerate both crash points per `engine-crash-and-signal-tests` (after `beforePush`'s `updating` put and before the push lands; after the merged put and before the `started` move): one `started` event for the visit, `brought-up-to-date`, one merge commit on the origin branch.
  - `AC18.3 AC18.4: a Test run that ends in a setup fault or fails its tests writes no visit, and the next visit carries the pushed update` (on, behind; one case the test command cannot run → setup wait, one case the tests fail → `sent-back` with no `branchState`; the next visit event carries `brought-up-to-date`; `behind` counted once).
  - `AC18.1 AC18.2: a passing Test run's finished event carries its branchState, a failed run's sent-back carries none, and no Test run writes a started event` (D1).
  - Review Focus 1: `a restarted launch and a second try in a Build visit repeat the remembered branchState and count behind once` (D2).
  - `A5: a remembered update then a later visit behind again keeps the question's brought-up-to-date line`.
  - Review Focus 4: `after an update, a guarded file changed only on main does not hold the item`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/run-item-update-from-main.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** the wiring as in Interfaces.

- [ ] **Step 4: Run tests to verify they pass** — the whole engine suite, since every `started` / `finished` expectation is in reach:

Run: `node tools/run-tests.js --files-from <(ls tests/bin-lib/engine/*.test.js)`
Expected: PASS

- [ ] **Step 5: Commit** — `Bring the branch up to date before each Build visit and Test run — #6957 Task 5`.

### Task 6: The count and the lines on a question

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/item-state.js` (`postHold` ~306)
- Modify: `plugin/bin/lib/engine/holds.js` (`ask` ~157; new `branchLines`; exports)
- Modify: `plugin/bin/lib/engine/accept.js` (the acceptance question's move ~374)
- Modify: `plugin/bin/lib/engine/take-out.js` (its `held` move ~130; A2)
- Test: `tests/bin-lib/engine/holds.test.js`
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/accept-take-out.test.js`

**Interfaces:**
- Consumes: `branchVisitsOf`, `BRANCH_VISITS_ZERO` (Task 1).
- Produces: `holds.branchLines({ updated, conflictFiles }) -> string[]` — `conflictFiles` non-null → `its branch conflicts with main in ${n === 1 ? '1 file' : `${n} files`}` first, then `updated` → `its branch was brought up to date with main before this visit`; `ask(s, cp, desc)` appends `branchLines(branchVisitsOf(cp))` after `desc.found` in the posted question. `postHold`: its `held` event gains `behindVisits: branchVisitsOf(cp).behind` and its checkpoint patch `branchVisits: BRANCH_VISITS_ZERO`; `branchUpdate` is untouched (a hold is no visit). accept.js and take-out.js: `behindVisits: branchVisitsOf(cp).behind` on the `held` event and `branchVisits: BRANCH_VISITS_ZERO` in the same move.

- [ ] **Step 1: Write the failing tests**
  - holds.test.js: `AC10.2: every held event carries behindVisits, 0 when none`; `AC10.3: behindVisits counts the visits since the previous held event and the move resets the count` (checkpoint `branchVisits.behind: 2` → event `behindVisits: 2`, checkpoint after deep-equals `{ behind: 0, updated: false, conflictFiles: null }`); `AC10.4: a checkpoint without branchVisits gives behindVisits 0`; `AC11.1: a question after an update holds the brought-up-to-date line, whatever later visits found` (`updated: true, conflictFiles: null` → the exact line in the posted body); `AC11.2: a question after a conflict holds the conflict line` (3 → `its branch conflicts with main in 3 files`; 1 → `… in 1 file`); `AC11.3: a question with neither has neither line`; plan-review row 3: `a third-trip hold from Review after a Test conflict keeps the conflict line` (checkpoint `branchVisits: { behind: 1, updated: false, conflictFiles: 2 }`, a `finding` third-trip hold → the conflict line, `behindVisits: 1`, nothing folded).
  - accept.test.js: `AC10.6: the acceptance question's held event carries behindVisits and resets the count`. accept-take-out.test.js: `AC10.7: take-out's held event carries behindVisits`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/accept-take-out.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** as in Interfaces.

- [ ] **Step 4: Run tests to verify they pass** — the whole engine suite (held events are asserted widely):

Run: `node tools/run-tests.js --files-from <(ls tests/bin-lib/engine/*.test.js)`
Expected: PASS

- [ ] **Step 5: Commit** — `Count behind-main visits on each question and say so in it — #6957 Task 6`.

### Task 7: The report's figures

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (`figures` ~516, `render` ~587)
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Consumes: `BEHIND_STATES` (Task 1).
- Produces: `branchFigures({ facts, inWindow }) -> { visits, behind, updated, conflict, failed }` over the period's events that carry `branchState` (`behind` = state in `BEHIND_STATES`; `failed` = `update-failed`); `figures()` returns it as `branches`; `render` prints, after the guards block's blank line and before `answered for you`, `  visits that started behind main: {behind} of {visits}`, then only when `updated + conflict + failed > 0` `  brought up to date before {updated} visits · left as it was, a conflict: {conflict} · not updated: {failed}`, then a blank line. No `Test failed right after an update` line (D1).

- [ ] **Step 1: Write the failing tests** — `AC16.1: the report prints visits that started behind main` (events: two `started` with `behind` / `current`, one `finished` with `unread` → `visits that started behind main: 1 of 3`); `AC16.2: when the setting acted, the act line` (a `brought-up-to-date`, a `conflict`, an `update-failed` → `brought up to date before 1 visits · left as it was, a conflict: 1 · not updated: 1`); `D1: no Test failed right after an update line` (a passing `finished` with `brought-up-to-date` → the output holds no `Test failed right after an update`); `AC16.4: a visit an older engine wrote is in neither number` (a `started` without `branchState` → `0 of 0`; no act line when nothing acted).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** `branchFigures` and the lines.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/report.test.js tests/bin-lib/engine/report-measure.test.js tests/bin-lib/engine/report-stand-in.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Show behind-main visits in engine report — #6957 Task 7`.

### Task 8: The shared files' description and examples

**Role:** integration

**Files:**
- Modify: `docs/engine-files.md` (Event kinds: the visit events and their three fields; `behindVisits` on `held`; D1's visit events and D2's repeated `started` events; "Versions and change" untouched)
- Modify: `docs/plugin-structure.md` (the engine line ~165: settings.js "the one reader of the five settings" → "the one reader of the settings" and naming `branchesSetting`; step-start.js gains `branchBeforeVisit`; workspace.js gains `fetchBase` and `holdsBase`; the new `branches-rule.js` beside `deputy-rule.js`)
- Modify: `plugin/engine/examples/events.jsonl` (a `started` with `branchState: 'brought-up-to-date'`, a `finished` at `test · affected` with `branchState: 'conflict', conflictFiles: 2`, a `held` with `behindVisits: 1`)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`, `tests/bin-lib/engine/shapes.test.js` (the examples validate), `tests/bin-lib/engine/release-compat.test.js` (unchanged; `AFTER_RELEASE_1` only if a new example *file* is added — none is)

**Interfaces:**
- Consumes: every name from Tasks 1–7.

- [ ] **Step 1: Write the failing test** — in `engine-files-doc.test.js`, `AC14.2: the doc names branchState, conflictFiles, behindVisits and the six states` (each name appears in `docs/engine-files.md`; each `BRANCH_STATES` value and each `BRANCH_CAUSES` word appears in backticks).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Write** the doc paragraph (the Data / API Surface table, the visit events per criterion 18, D1 and D2, the act's event having `repo`, `item`, `station`, `step`, `at` and no `by`, and the facts-on-events reading rule) and the three example lines.

- [ ] **Step 4: Run tests to verify they pass** — the whole engine suite under the runner:

Run: `node tools/run-tests.js --files-from <(ls tests/bin-lib/engine/*.test.js)`
Expected: PASS

- [ ] **Step 5: Commit** — `Describe the branch-state fields in the engine's shared files — #6957 Task 8`.
