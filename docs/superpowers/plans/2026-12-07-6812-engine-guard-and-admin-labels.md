# Guard the engine's own code and count label changes only from an admin — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The engine adds its own fixed guarded list to the card's at Merge, and every grant label it reads counts only as the last change an admin made to it.

**Architecture:** `facts.js` owns `ENGINE_GUARDED` and `guardedGlobs(card)`; Merge, Accept's record and `engine check` call it. A new `admin-labels.js` holds a pure `labelState` plus readers (`buildGrant`, `grantStates`); `facts.grant`, the six build-grant reads, the loop and `engine check` go through it, and `issues.grantHistory` is removed.

**Tech Stack:** Node 18+ CommonJS under `plugin/bin/lib/engine/`, `node --test`.

**Spec:** record #6812 (the spec body composed for that record; criteria below are cited as AC1-AC20).

**Scope keywords:** grantHistory, guardedGlobs, ENGINE_GUARDED, labelState, buildGrant, grantStates, issueLabels, candidatesOf, listPass, listCandidates

## Global Constraints

- `facts.ENGINE_GUARDED` is exactly `['.claude-tweaks/project-card.yml', 'plugin/bin/engine.js', 'plugin/bin/lib/engine/**', 'plugin/engine/**']`.
- No new refused reason, held reason or event kind: `shapes.REFUSED_REASONS`, the held reasons and the event kinds in `plugin/bin/lib/engine/shapes.js` stay unchanged. The hold reason stays `guarded-file`.
- Do not touch `plugin/bin/lib/engine/small-route.js` (v6's queue pull shares it) or `.claude-tweaks/project-card.yml`.
- Reuse registered call names `read the grant history`, `read the history of an issue`, `read a commenter's permission`; a new name needs `CALL_PERMISSIONS` and its test.
- Governing skill `engine-github-call-naming`: "The name as a string literal at the call site ... A name held in a variable is an offender." and "`tests/bin-lib/engine/engine-world.js`'s `makeGithub` serves the engine's calls in tests; a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged." Asking whether an actor is the engine: "`isEngineLogin` in claim.js is the only comparison" (outside claim.js use `pulls.isEngine(github, slug, actor)`).
- Governing skill `bin-source-scan-conformance`: scans import the shared comment stripper (`tests/helpers/strip-comments`: `stripComments`, `stripperVerdict`), report a mis-parse as an offender, floor the matched sites, and keep go-red self-tests.
- Public repository: no absolute local paths or personal names in any committed text.

## Review Focus

- A non-admin re-adding `auto:build` after an admin removed it must not revive the grant (Task 2, AC7.3; Task 3, AC8.3).
- Two label changes with equal `createdAt` and no ids keep the order handed in (Task 2, AC7.7).
- A login whose permission reads `write` today but which was admin when it labelled does not count (Task 2, AC18.3).
- A GraphQL batch that fails, or a full 100-node window with no counted change, gives `null`, never a fallback to the label as it stands (Task 5, AC13.5).
- A 60-issue pass makes exactly 2 `read the grant history` calls and one permission read per login (Task 5, AC13.4).

## Re-plan at build (base 7b058cdf3e)

The plan stored at specify (`refs/claude-tweaks/plans/6812`, 710b3876ad) failed `plan-store check` with `files`: #6807 (An engine says its version and what it knows) merged into main after planning and changed `plugin/bin/lib/engine/loop.js` (a `word` require at line 46 and `say()` calls in `runLoop`), `docs/engine-files.md` (the `word` kind, "thirteen kinds") and `tests/bin-lib/engine/loop.test.js`. None of those changes touch a function this plan edits: the `loop.js` line references below are moved by one (and by ten after line 393), and Task 6 keeps #6807's doc rows. Every task, interface and planning decision is unchanged.

## Premise probes (done at planning)

- REVERSED: the spec assumed no test outside `tests/bin-lib/engine/` calls `grantHistory` or passes `grants` to `listPass`. Corrected fact: no test outside that directory does, but inside it `tests/bin-lib/engine/check.test.js` calls `issuesModule.grantHistory` (line 556 and a `grantHistory` section of five tests at lines 562-613) and `tests/bin-lib/engine/loop.test.js:307-308` passes `grants` to `listCandidates`. Source sites: `plugin/bin/lib/engine/loop.js:126`, `check.js:150`, `issues.js:86,108`; `docs/plugin-structure.md` also names `grantHistory`. Task 5 migrates those tests (their cases move to `admin-labels.test.js` as `grantStates` cases) and the doc row.
- CONFIRMED: `engine-setup-doc.test.js` pins text in the paragraph this part edits: `section(..., "## The engine's GitHub identity").includes('never an answer or a grant')` (line 103) sits under the "Whose word counts" table, and line 61 pins the words `write` and `admin`. Keep both when editing. `engine-files-doc.test.js` pins list rows and the `merge-grants-from` and `tests.*` sentences, nothing about `guardedTouched`.
- Sole-site proof for guarded reads: `git grep -n "\.guarded\b" -- plugin/bin/lib/engine` prints exactly `check.js:164`, `check.js:180`, `facts.js:152`, `merge.js:243`, `merge.js:266`, `merge.js:316` (run at planning). Build-grant presence reads: `accept.js:290`, `admit.js:237`, `check.js:64`, `loop.js:116`, `merge.js:399`, `run-item.js:161,182`, and `small-route.js:15` (left alone). Merge-lane label reads by presence: `check.js:149`, `loop.js:119,121-122`; these only choose the lane and Task 5 moves them onto the `auto:merge` state.
- Real-input probe: Task 2, Step 5 runs the spec's read-only GraphQL timeline query against a real issue of this repository and reconciles `labelState`'s counts with a raw `jq` count.
- Absence-grep control (AC15.1): `git grep -n grantHistory -- plugin/bin tests` matches on the base commit (check.js, issues.js, loop.js, check.test.js), so the pattern can match; it must print nothing after Task 5.
- Consumer enumeration for `candidatesOf`/`listPass`/`listCandidates`: callers are `loop.js` (`:154`, `:179`, `:459`) and `loop.test.js`, `small-route.test.js` (no `grants`); all pick-one consumers of the list.

The `auth` proof is Task 6, Step 5.

## File Structure

- Create `plugin/bin/lib/engine/admin-labels.js`, `tests/bin-lib/engine/admin-labels.test.js`, `tests/bin-lib/engine/grant-reads.test.js`.
- Modify under `plugin/bin/lib/engine/`: `facts.js`, `merge.js`, `admit.js`, `run-item.js`, `accept.js`, `loop.js`, `check.js`, `issues.js`; docs `docs/engine-setup.md`, `docs/engine-files.md`, `docs/plugin-structure.md`; tests under `tests/bin-lib/engine/`: `facts`, `merge`, `merge-gate`, `admit`, `run-item`, `accept`, `loop`, `check`, `engine-world.js`.

## Tasks

### Task 1: The engine's own guarded list

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/facts.js` (constant, function, `noGuarded` pass text at ~114, line 152)
- Modify: `plugin/bin/lib/engine/merge.js` (lines 243, 266, 316)
- Modify: `plugin/bin/lib/engine/check.js` (line 180)
- Test: `tests/bin-lib/engine/facts.test.js`
- Test: `tests/bin-lib/engine/merge.test.js`
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/check.test.js`
- Waived `.claude-tweaks/project-card.yml`: read only; Step 4 runs `tests/bin-lib/engine/project-card.test.js`, which pins it, and neither changes
- Waived `plugin/bin/engine.js`: named only as an `ENGINE_GUARDED` glob; no task edits it
- Waived `tests/bin-lib/engine/project-card.test.js`: read only, run in Step 4

**Interfaces:**
- Produces: `facts.ENGINE_GUARDED` (frozen array) and `facts.guardedGlobs(card) -> string[]`: `card.guarded` (absent or not an array reads `[]`) then `ENGINE_GUARDED`, each glob once.

- [ ] **Step 1: Write failing tests**, named by criterion. `AC1.1`: `ENGINE_GUARDED` deepEquals the four globs and `guardedGlobs({ guarded: [] })` returns them. `AC1.2`: `guardedGlobs({ guarded: ['docs/**','plugin/engine/**'] })` is `['docs/**','plugin/engine/**','.claude-tweaks/project-card.yml','plugin/bin/engine.js','plugin/bin/lib/engine/**']`. `AC5.1`: `noGuarded` with non-matching files passes with detail `{n} files, none match the project card on the default branch, {sha7}, or the engine's own guarded files`. In `merge.test.js` (through `engine-world.js`) with a card whose `guarded` is `[]`: `AC2.1` a PR changing `plugin/bin/lib/engine/facts.js` is held `guarded-file` and the question names that path; `AC2.2` same for a PR changing only `.claude-tweaks/project-card.yml`; `AC2.3` neither lands without an answer; `AC3.1` after a `merge` answer the fact passes with "allowed by your answer" and the item lands; `AC3.2` a later change to the same file is asked again; `AC4.1` a PR changing `plugin/engine/process.json`, landed after a `merge` answer, records `guardedTouched: ['plugin/engine/process.json']`. `AC4.2` (accept.test.js): Accept's question carries ``Guarded files: `plugin/engine/process.json`, allowed by your answer at Merge.`` `AC6.1` (check.test.js): `engine check #N` for an item whose key files name `plugin/bin/lib/engine/loop.js`, card `guarded: []`, prints "its key files include a guarded file, so you will be asked at Merge".
- [ ] **Step 2: Run to verify failure:** `node --test tests/bin-lib/engine/facts.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/check.test.js`. Expected: FAIL (`guardedGlobs` is not a function; the hold tests fail).
- [ ] **Step 3: Implement** `ENGINE_GUARDED` and `guardedGlobs` in `facts.js` and export both. Replace `card.guarded` with `guardedGlobs(card)` at `facts.js:152`, `merge.js:243`, `merge.js:266` (the `partHash` argument), `merge.js:316` (`guardedGlobs(got.card)`; `got.card` already carries the widened list from `:243`, and `guardedGlobs` dedups) and `check.js:180` (`guardedGlobs(r.plan.projectCard)`). Leave `check.js:164` on `card.guarded` (it compares the card with `merge-sensitive-paths`). Change `noGuarded`'s pass text to AC5.1's wording.
- [ ] **Step 4: Run to verify pass:** the Step 2 command plus `node --test tests/bin-lib/engine/project-card.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** — `Guard the engine's own code at Merge — the engine's list added to the card's in code`.

### Task 2: `admin-labels.js` — the admin test for labels

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/admin-labels.js`
- Create: `tests/bin-lib/engine/admin-labels.test.js`
- Waived `plugin/bin/lib/engine/claim.js`: read only, for `CALL_PERMISSIONS` and `isEngineLogin` (the call names and the engine-login test are reused, so no row is added)
- Modify: `tests/bin-lib/engine/engine-world.js` (seed an admin's `labeled auto:build` event for every issue it creates with that label; serve `UNLABELED_EVENT`s and actor typenames from `w.grants`, near lines 221 and 395-416)

**Interfaces:**
- Produces: `labelState(events, label, permissionOf, isEngine = () => false) -> { on: boolean, at: string|null, by: string|null, notCounted: [{ event: 'labeled'|'unlabeled', by: string|null, type: string|null, at: string }], unreadable: string|null }`. Each `notCounted` entry carries the actor's `type` (`'User'`, `'Bot'`, `'Mannequin'`, `'Organization'` or any other typename; `null` for a deleted account), an addition to the spec's Data/API shape so the merge grant and the notice can tell a bot from a non-admin person (plan review). Rows are `pulls.issueEvents` rows `{ id, event, label, actor: { login, type }, createdAt }`. It orders a copy of the label's events by `createdAt`, then by `id` when both carry one, else in the order handed in, and keeps the last change by a `User` whose permission is `admin`. `notCounted` lists the changes after the counted one (all when none counted). A `null` actor, every non-`User` type, and any actor `isEngine(actor)` accepts go to `notCounted` with no `permissionOf` call; a `null` permission sets `unreadable` to the first such login; `NoCredentialError` passes through. The readers build `isEngine` from `pulls.isEngine(github, slug, actor)`.
- Produces: `buildGrant({ github, slug, number, permissions }) -> labelState` for `auto:build`, via `pulls.issueEvents` and `pulls.permissionOf`; `permissions` is an optional `Map<login, permission>` cache; throws `GithubError` when `unreadable` is set.
- Produces: `grantStates({ github, slug, numbers, labels, permissions }) -> Map<number, Map<label, labelState|null>>`: one GraphQL call per 50 numbers named `read the grant history`, `timelineItems(itemTypes:[LABELED_EVENT, UNLABELED_EVENT], last:100)` with `__typename createdAt actor { __typename login } label { name }` and `pageInfo { hasPreviousPage }`, rows converted to `issueEvents` shape (`event` from the typename, `actor.type` from the actor typename, `id` null). A failed batch (rate limit included), an unreadable permission, or a full window (`hasPreviousPage`) with no counted change of that label gives `null`. Numbers are integer-checked before entering the query text.
- Produces: `noticeNotCounted(say, number, label, state, seen = moduleSeen)`: the label as it stands is the direction of the newest `notCounted` entry (`labeled` is on); when `notCounted` is non-empty and that direction differs from `state.on`, it prints once per change (keyed by `number`, `label`, change time and login, in the `seen` Set, a module-level Set by default; tests pass a fresh Set so they stay independent) `#N  auto:build was {put on|taken off} by {login}, who has no admin rights: not counted` (`by {a deleted account}` for a `null` actor, `by {login}, a bot,` for a non-`User` type), naming the newest `notCounted` entry. It takes no `labelsNow`: the raw events already say how the label stands.

- [ ] **Step 1: Write failing tests** (`admin-labels.test.js`, a `permissionOf` stub recording calls). `AC7.1` admin `labeled`: on, that event's time and login. `AC7.2` admin labeled then non-admin unlabeled: on, `notCounted` holds the one removal. `AC7.3` only a non-admin `labeled`: off, `notCounted` holds it. `AC7.4` admin labeled then admin unlabeled: off, `at` the removal's time. `AC7.5` `Bot` actor and `null` actor in `notCounted`, `permissionOf` never called. `AC7.6` a `null` permission gives `unreadable: '{login}'`. `AC7.7` newest-first input equals oldest-first (time, then id); equal times with no ids keep the handed-in order. `AC7.8` the same cases for `priority:high`. `AC7.9` other labels' changes ignored. `AC18.1` deleted account (`actor: null`) in `notCounted`, `permissionOf` not called; `AC18.2` `buildGrant` over an issue whose only `labeled auto:build` came from a now-deleted account is not on; `AC18.3` a login reading `write` now does not count though it was admin then. `AC19.1` the engine's own login never counts even when `permissionOf` says `admin`. `AC20.1` admin put on, a non-admin with unreadable permission removed it: `unreadable` set and `buildGrant` throws `GithubError`. `grantStates` (for AC13.4-AC13.5): 60 numbers make exactly 2 `read the grant history` calls and one permission read per login; a failed batch gives `null` for its numbers and the next batch still runs; a full 100-node window with no counted change gives `null`; a non-integer number never reaches the query text. Move the five `grantHistory` cases of `check.test.js:562-613` here, re-pointed at `grantStates`.
- [ ] **Step 2: Run to verify failure:** `node --test tests/bin-lib/engine/admin-labels.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the four functions in `admin-labels.js` (`labelState` pure). Extend `engine-world.js` so every existing test keeps passing: for every issue the world creates carrying `auto:build`, seed both sources, an admin's `labeled auto:build` event in `w.events_` (REST) and a default `auto:build` row in `w.grants` (GraphQL), under one login that reads `admin` in every world whatever `granted` says; the GraphQL route emits `__typename` `LabeledEvent`/`UnlabeledEvent` and actor typename `User` by default, and `w.grants` rows may carry `event: 'unlabeled'` and an actor typename. A test that sets its own `w.events_` or `w.grants` keeps its rows (plan review).
- [ ] **Step 4: Run to verify pass:** the Step 2 command, then `node --test tests/bin-lib/engine/call-permissions.test.js tests/engine-identity-proof.test.js`. Expected: PASS.
- [ ] **Step 5: Real-input probe.** Run the spec's read-only `gh api graphql` timeline query against one labelled issue of this repository, convert the nodes with the same mapping, run `labelState`, and reconcile its counts with `jq` over the raw output. Write the output to `$PIPELINE_RUN_DIR/evidence/admin-labels-probe.txt` (created with `mkdir -p`) and log one `AC evidence` entry per the build skill's AC-evidence rule.
- [ ] **Step 6: Commit** — `Add the admin test for labels — labelState, buildGrant, grantStates`.

### Task 3: The merge grant on `labelState`

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/facts.js` (`grant`, ~lines 34-64)
- Modify: `plugin/bin/lib/engine/merge.js` (the `grant` input at line 239: wrap `permissionOf`)
- Test: `tests/bin-lib/engine/facts.test.js`
- Test: `tests/bin-lib/engine/merge.test.js`
- Modify: `tests/bin-lib/engine/merge-gate.test.js` (grant fixtures carry an admin's `labeled` event)

**Interfaces:**
- Consumes: `labelState` (Task 2). Produces: `grant({ events, labels, mergeGrantsFrom, permissionOf }) -> { ok, detail }`, signature and shape unchanged. `admin-labels.js` must not require `facts.js`. `grant` takes no engine-login input: at `merge.js`'s call (line 239) `permissionOf` is wrapped so a login for which `pulls.isEngine(s.github, s.slug, login)` is true reads `'none'` (non-null, non-admin) without a GitHub call, so the change is not counted and never `unreadable` (the engine-login test of AC19 applied to `auto:merge`; plan review).

- [ ] **Step 1: Write failing tests.** `AC8.1` admin put on, non-admin took off: passes, detail ends `; taken off since by an account without admin rights, not counted`. `AC8.2` admin took off last: fails `auto:merge was taken off by an account with admin rights`. `AC8.3` non-admin put on, no admin change: fails `auto:merge was put on by an account without admin rights`. `AC8.4` no change: fails `no auto:merge on the issue`. `AC8.5` unreadable permission: fails `the labeler's permission could not be read`. `AC8.6` the `merge-grants-from` date check reads the counted put-on time. `AC19.2` (merge.test.js, through `engine-world.js`): an `auto:merge` change made under the engine's own login is not counted even when GitHub reports `admin` for it, so the grant fact fails `auto:merge was put on by an account without admin rights`. Existing facts tests keep today's texts; `merge-gate.test.js` grant fixtures carry an admin's `labeled` event.
- [ ] **Step 2: Run to verify failure:** `node --test tests/bin-lib/engine/facts.test.js tests/bin-lib/engine/merge-gate.test.js tests/bin-lib/engine/merge.test.js`. Expected: FAIL on AC8.1, AC8.2 and AC19.2.
- [ ] **Step 3: Implement** `grant` over `labelState(events, 'auto:merge', permissionOf)`, keeping today's texts for the unchanged cases. With no counted put-on, the failure text follows the newest not-counted `labeled` entry: a `null` or non-`User` type keeps today's `auto:merge was put on by a bot or a deleted account` (so `facts.test.js`'s existing bot and deleted-account cases stay as they are), a `User` gives AC8.3's `auto:merge was put on by an account without admin rights` (plan review, Reading A).
- [ ] **Step 4: Run to verify pass:** the Step 2 command. Expected: PASS.
- [ ] **Step 5: Commit** — `Read the merge grant through the admin test for labels`.

### Task 4: The build grant at its six reads

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/admit.js` (line 237)
- Modify: `plugin/bin/lib/engine/run-item.js` (lines 161, 182)
- Modify: `plugin/bin/lib/engine/merge.js` (lines 398-399)
- Modify: `plugin/bin/lib/engine/accept.js` (line 290)
- Test: `tests/bin-lib/engine/admit.test.js`
- Test: `tests/bin-lib/engine/run-item.test.js`
- Test: `tests/bin-lib/engine/merge.test.js`
- Test: `tests/bin-lib/engine/accept.test.js`
- Waived `plugin/bin/lib/engine/end.js`: read only; `endFor(s, 'grant-removed')` is still the end an admin's removal takes
- Waived `tests/bin-lib/engine/merge-gate.test.js`: edited in Task 3, run in Step 4

**Interfaces:**
- Consumes: `buildGrant` and `noticeNotCounted` (Task 2).

- [ ] **Step 1: Write failing tests.** `AC9.1` Admit refuses `not-granted` with text `{slug}#{N} has no auto:build grant from an account with admin rights` for an issue carrying `auto:build` whose only `labeled` event is a non-admin's; `AC9.2` it admits an issue without the label when an admin put it on and a non-admin took it off. `AC10.1` before a step, a non-admin's removal appends no `stopped`/`grant-removed` event and prints `#N  auto:build was taken off by {login}, who has no admin rights: not counted` once across two steps; `AC10.2` an admin's removal ends the item with `grant-removed`; `AC10.3` the same holds at Merge's open, ci, facts and land steps; `AC10.4` `endUnheld` decides by `buildGrant`, and an unreadable read leaves the claim and the refusal standing as `run-item.js:161-164` does for a failed label read. `AC11.1` Accept's `change` answer is carried out when an admin put `auto:build` on and a non-admin took it off; `AC11.2` refused as today when an admin took it off. `AC12.1` an unreadable permission makes Admit and the grant check throw `GithubError`, the run ends with nothing changed.
- [ ] **Step 2: Run to verify failure:** `node --test tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/accept.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement:** each presence read becomes `buildGrant(...)` with one per-turn `permissions` Map kept on the step state; Admit's refusal text per AC9.1; `accept.js` keeps its refusal wording and reads `.on`; drop `AUTO_BUILD` imports that become unused; the notice prints through the existing output seam. The build-grant reads that print it through `noticeNotCounted` are Admit, `grantStep`, `runMerge` (open, ci, facts, land), `endUnheld` and Accept's `change` answer, each passing its own `say` and the `buildGrant` state; none passes `labelsNow` (plan review).
- [ ] **Step 4: Run to verify pass:** the Step 2 command plus `tests/bin-lib/engine/merge-gate.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** — `Count the build grant only from an admin at Admit, each step, Merge and Accept`.

### Task 5: The loop and `engine check` on `grantStates`; `grantHistory` retired

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (lines 101-132, 148-179, 343, 459; shifted by #6807's `word` require and `say()` calls, which this task leaves in place)
- Modify: `plugin/bin/lib/engine/check.js` (lines 60-65, 147-152)
- Modify: `plugin/bin/lib/engine/issues.js` (lines 78-108)
- Modify: `docs/plugin-structure.md` (the loop, check and issues rows)
- Test: `tests/bin-lib/engine/loop.test.js`
- Test: `tests/bin-lib/engine/check.test.js`
- Test: `tests/bin-lib/engine/admin-labels.test.js`

**Interfaces:**
- Consumes: `grantStates`. Produces: `candidatesOf(github, repo, { permissions })`, `listCandidates({ github, dir, permissions, ... })` and `listPass` without a `grants` argument (one permission cache per pass). The loop lists open `size:low` issues (one label filter, capped by `backlog-fetch-limit`), keeps those that are ready, single and unclaimed with its own checks (never `isSmallRoute`, which tests `auto:build`), and reads both labels' states by `grantStates`. Lane rules: the `auto:build` state decides whether an item is a candidate (off means not listed). A `null` state for either label means the issue is not listed this pass (spec: "An issue whose state comes back `null` ... is not a candidate this pass"; plan review, Reading A). The `auto:merge` state picks the lane: counted on puts the item in the merge lane, off puts it in the build lane. `grantedAt` is the lane's label's `at`, as today (`loop.js:128-130`).

- [ ] **Step 1: Write failing tests.** `AC13.1` `candidatesOf` lists a small, ready, single issue with no `auto:build` now when an admin put it on and a non-admin took it off; `AC13.2` does not list one whose `auto:build` only a non-admin put on; `AC13.3` `grantedAt` is the counted put-on time; `AC13.4` 60 listed issues make exactly 2 `read the grant history` calls and at most one permission read per login per pass; `AC13.5` an issue in a failed batch, or with a full window and no counted change, is not listed even if it carries `auto:build`. Lane tests (`AC13.6`-`AC13.8`, decisions of this plan): `AC13.6` `auto:build` counted on with an `auto:merge` state of `null` is not listed this pass; `auto:build` counted on with `auto:merge` off is listed in the build lane, with `grantedAt` the `auto:build` time; `AC13.7` `auto:merge` counted on but `auto:build` not counted is not listed; `AC13.8` both counted on is listed in the merge lane with `grantedAt` the `auto:merge` time. `AC14.1` `engine check` counts "small, ready and granted" and "small and ready, not granted" by the same test, with one line `{n} issues whose grant could not be read this time` after the rows; `AC14.2` its "granted to merge before {day}" line reads the counted `auto:merge` put-on time. `AC15.1` `git grep -n grantHistory -- plugin/bin tests` prints nothing; `AC15.2` the existing shapes tests still pin `REFUSED_REASONS`, the held reasons and the event kinds. Delete `check.test.js`'s `grantHistory` tests and `loop.test.js:307-308`'s `grants` use; their cases live in `admin-labels.test.js`.
- [ ] **Step 2: Run to verify failure:** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/check.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces; remove the `grants` map (`loop.js:343`, `:459`), `grantHistory` and its export.
- [ ] **Step 4: Run to verify pass:** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/check.test.js tests/bin-lib/engine/small-route.test.js tests/bin-lib/engine/admin-labels.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/accept.test.js` (run-item, merge and accept rerun because the world's GraphQL seed now feeds the loop). Expected: PASS. Then retirement sweep, one `-e` per phrasing: `git grep -n -F -e grantHistory -- plugin/bin tests` prints nothing, and `git grep -n -i -e grantHistory -e "grant history" -e "oldest grant first" -e "while the label stays on" -- docs ':!docs/superpowers' ':!docs/plans/*-ledger.md' ':!.claude-tweaks/pipelines'` lists only text rewritten in this task.
- [ ] **Step 5: Commit** — `Read the loop's and engine check's grants through grantStates — retire grantHistory`.

### Task 6: The source scan and the docs

**Files:**
- Create: `tests/bin-lib/engine/grant-reads.test.js`
- Modify: `docs/engine-setup.md` ("Whose word counts" table; the paragraph that says the card "is on its own guarded list")
- Modify: `docs/engine-files.md` (line 131, `guardedTouched`)
- Waived `tests/bin-lib/engine/engine-files-doc.test.js`: read only, run in Step 4
- Waived `tests/bin-lib/engine/engine-setup-doc.test.js`: read only before the doc edit (its pinned phrases are kept), run in Step 4

- [ ] **Step 1: Write failing tests** in `grant-reads.test.js`. `AC17.1`: the scan reads every `plugin/bin/lib/engine/*.js` file as text with comments stripped (the shared stripper), reports a `stripperVerdict` mis-parse as an offender, and fails when an `.includes(` call takes `AUTO_BUILD`, `AUTO_MERGE`, `LABELS.AUTO_BUILD`, `LABELS.AUTO_MERGE`, `'auto:build'` or `'auto:merge'` outside `admin-labels.js`, `facts.js` and `small-route.js`. `AC17.2`: the scan fails when a `.guarded` member is read outside `facts.js` and the one comparison line in `check.js`. `AC17.3`: self-tests run through the same assertion function as the positive scan: `labels.includes(LABELS.AUTO_BUILD)` planted as `run-item.js` text and `card.guarded` planted as `merge.js` text each go red, and each allowed file yields at least one site. Any remaining `.includes(LABELS.AUTO_MERGE)` in `check.js` or `loop.js` is a real offender to fix in Task 5, never an allowlist entry.
- [ ] **Step 2: Run:** `node --test tests/bin-lib/engine/grant-reads.test.js`. Expected: PASS once Tasks 1-5 are in; then revert one call site to see it red, and restore.
- [ ] **Step 3: Docs.** The "Whose word counts" table says a grant label counts only as the last change an admin made to it, on or off; a non-admin's, a bot's, a deleted account's and the engine's own change is not counted; rights are judged when the engine reads. Keep `never an answer or a grant` and the words `write` and `admin` that `engine-setup-doc.test.js` pins. Replace "is on its own guarded list" with the engine's own list guarded in code (the card, `plugin/bin/engine.js`, `plugin/bin/lib/engine/**`, `plugin/engine/**`). `docs/engine-files.md:131`: `guardedTouched` matches the card's guarded list and the engine's own.
- [ ] **Step 4: Verify:** `AC16.1` `node --test tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/project-card.test.js tests/bin-lib/engine/grant-reads.test.js tests/bin-lib/engine/call-permissions.test.js`. Expected: PASS. Then `git grep -n "\.guarded\b" -- plugin/bin/lib/engine` lists only `facts.js` and `check.js:164`. Behaviour-change prose sweep: `git grep -n -i -e "label presence" -e "on its own guarded list" -- docs plugin/skills` and list each hit as rewritten or no-change in the commit message.
- [ ] **Step 5: Proof for the `auth` risk flag.**
  Proof(auth): revert each of `ENGINE_GUARDED`, the non-admin filter in `labelState` and one `buildGrant` call site in turn and show the matching test go red (AC2.1, AC7.3, AC9.1), quoting the raw `node --test` output, then restore each.
- [ ] **Step 6:** Bring the branch up to date with main (docs and `accept.js`, `loop.js`, `merge.js` are shared with parts built side by side; keep both sides' changes, put this part's change on top where one function changed twice), push, and read criterion 16's three tests in the PR CI run.
- [ ] **Step 7: Commit** — `Add the grant-reads scan and document the engine's guarded list and label rule`.

## Self-Review notes

- Return-shape widening: `facts.grant`'s shape is unchanged; the loop's item shape is unchanged (`grantedAt` has a new source); `labelState` is new. Tests asserting `card.guarded` literals: `project-card.test.js` (card unchanged; rerun in Tasks 1 and 6).
- A reprint after a process restart is deliberately untested; AC10.1 pins the once-per-turn line.
- Spec coverage: Deliverable 1 Task 1; 2 Task 6; 3 Task 2; 4 Task 3; 5 Task 4; 6 Task 5; 7 Tasks 5-6. ACs 1-6 Task 1, 7/18-20 Task 2, 8 Task 3, 9-12 Task 4, 13-15 Task 5, 16-17 Task 6.
