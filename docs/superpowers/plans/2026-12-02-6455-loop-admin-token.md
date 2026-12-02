# Refuse the loop under an admin fixed token — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `engine run`'s loop reads its fixed token's own permission in a repository before the first item it picks there, and picks nothing in a repository where that answer is `admin`.

**Architecture:** One pure-ish decision function, `loopMayTake`, in `plugin/bin/lib/engine/loop.js`. A per-run gate object (`makeRepoGate`) in the same module keeps each repository's `ok`/`refused` verdict in memory for the run, starts and ends the two `setup` waits, and is handed to `makePicker` as a `may(repo)` predicate that `pick` checks last, so `pick` never returns a new item of a repository without `ok`; the same predicate rides on the `loop` object `runLoop` hands `engineMain` as `loop.may`, and `nextItem`'s checkpoint branches skip a held item of a repository without `ok`. `engine status` appends each wait's remedy sentence by its `waiting.json` scope.

**Tech Stack:** Node 18+, `node:test`, the engine's fake world (`tests/bin-lib/engine/engine-world.js`).

**Spec:** `.claude-tweaks/pipelines/2026-12-02T063040-record-6455/work/6455-spec.md` (record #6455). Design: `docs/superpowers/specs/2026-12-01-engine-github-credential-from-the-dispatch-hub/storyboard.md` section 10.

Scope keywords: loopMayTake, makeRepoGate, SETUP_REMEDIES

## Global Constraints

- Admin wait text, exactly: `the loop takes nothing in {owner/name}: the keychain's fixed token belongs to a login with admin rights there, so the engine's acts could not be told from the maintainer's`
- Admin status line, exactly: `setup: the loop takes nothing in {owner/name}: the keychain's fixed token belongs to a login with admin rights there, so the engine's acts could not be told from the maintainer's. Store a token of an account without admin rights; then start the engine again.`
- Unreadable wait text, exactly: `the loop takes nothing in {owner/name}: the permission of the engine's own login there could not be read from GitHub since {HH:MM}`
- Unreadable status line, exactly: `setup: the loop takes nothing in {owner/name}: the permission of the engine's own login there could not be read from GitHub since {HH:MM}. Check that the keychain's token can read the repository; the loop asks again on every pass.`
- Closed rule: `admin` → refused; `maintain`, `write`, `triage`, `read`, `none` → ok; `null`, a thrown error (a `GithubError` from `viewerLogin` included), or any other answer → unreadable.
- Token kinds: `fixed` reads; `hub` → `ok` with no GitHub call; anything else → `unreadable`.
- Unreadable becomes a wait only after 10 minutes of unreadable passes (`UNREADABLE_WAIT_MS = 10 * 60 * 1000`).
- The wait event is `{ kind: 'waiting', repo, item: null, reason: 'setup', text }` — no new kind, reason or field. Scopes: `loop-admin:{owner/name}` and `loop-unreadable:{owner/name}` (two scopes, because both waits have reason `setup` and `startWait` writes one event per scope and reason).
- `engine once` and named items are untouched. In loop mode the gate covers both ways the loop takes an item: a new pick (`makePicker`'s `pick`) and resuming an item it holds (the two checkpoint branches of `engine.js`'s `nextItem` that return a held item). A held item of a repository without `ok` is skipped, not dropped: it stays at its checkpoint. Edits to `plugin/bin/engine.js`: additive only — one `loop.may` guard per checkpoint branch, nothing else (other parts edit this file in parallel).
- The gate's verdicts: `ok`/`refused` are kept for the run; `unreadable` is kept for the rest of the current pass (cycle) only, so one pass makes at most one permission read per repository however many times `pick` or `nextItem` asks.
- Never print, log or commit a token. Public repo: no local paths or account names in code, tests or docs (the fake login `engine-bot` is fine).
- `viewerLogin` is read at most once per run (a thrown read is not cached; it is tried on the next pass).

## Review Focus

1. A repository that is never picked (all its candidates cooling) must not cost a permission read — `may` is checked last in `pick`, after the cooldown test. Test in Task 2.
2. A refused repository must not cool its items or count as progress — the picker just skips it; the other repository still gets its item in the same cycle (AC3). Test in Task 2.
3. An unreadable streak that recovers before 10 minutes writes no event and its in-memory start time is cleared, so a later streak starts its own 10 minutes. Test in Task 2.
4. A restart with the admin wait open in `waiting.json` and an answer of `admin` again writes no second event (AC10) — relies on `startWait`'s same-scope-same-reason no-op; test in Task 2.
5. A `viewerLogin` that throws on the first pass and succeeds on the second: the login is cached only from the success. Test in Task 1.

---

### Task 1: `loopMayTake` — the decision

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (add the function, its text builders and exports; require `./pulls`)
- Test: `tests/bin-lib/engine/loop.test.js` (append tests; do not edit existing tests)

**Interfaces:**
- Produces: `loopMayTake({ github, slug, tokenKind, login })` → `{ verdict: 'ok' | 'refused' | 'unreadable', text?: string }`. `login` is optional: a function `(github) => string` the caller memoizes; default `(g) => pulls.viewerLogin(g)`. `text` is present only on `refused` (the admin wait text for `slug`). Any thrown error inside (from `login` or `permissionOf`) → `{ verdict: 'unreadable' }` (design 10: a check that cannot be completed counts as failed).
- Produces: `adminWaitText(slug)`, `unreadableWaitText(slug, sinceIso)` (uses the module's existing `hhmm` from `./files`), constants `ADMIN_SCOPE_PREFIX = 'loop-admin:'`, `UNREADABLE_SCOPE_PREFIX = 'loop-unreadable:'`, `UNREADABLE_WAIT_MS`, and `SETUP_REMEDIES` = `{ 'loop-admin:': 'Store a token of an account without admin rights; then start the engine again.', 'loop-unreadable:': "Check that the keychain's token can read the repository; the loop asks again on every pass." }`.

- [ ] **Step 1: Write the failing tests** (a fake `github` with an `api(args)` that records calls and answers `user` and `repos/{slug}/collaborators/{login}/permission`):
  - `AC8.1: loopMayTake with tokenKind hub returns ok and makes no GitHub call` — `verdict === 'ok'`, recorded calls `[]`.
  - `AC8.2: a token kind that is neither fixed nor hub is unreadable` — `'keychain'`, `undefined`, `''` → each `unreadable`, no call.
  - `closed rule: admin refuses with the admin text; maintain, write, triage, read, none pass` — table over the six answers; for `admin`, `text === adminWaitText('acme/widgets')` and equals the Global Constraints string with `acme/widgets`. `maintain` comes from `{permission:'write', role_name:'maintain'}`.
  - `closed rule: a failed read, an unknown answer and a thrown login are unreadable` — permission endpoint failing (non-zero), answering `{permission:'owner'}`, and `login` throwing a `GithubError` → each `unreadable`.
  - `the default login is read from GitHub` — no `login` passed: one `user` call, then the permission call for that login.
  - `unreadableWaitText names the repository and HH:MM` — equals the Global Constraints string with the `hhmm` of the given ISO time.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/loop.test.js` — Expected: FAIL (`loopMayTake is not a function`).
- [ ] **Step 3: Implement** in `loop.js`: the function, the two text builders, the constants, and add them to `module.exports` (append to the existing export list; keep every existing name).
- [ ] **Step 4: Run** the same command — Expected: PASS, existing tests still pass.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/loop.js tests/bin-lib/engine/loop.test.js` then `git commit -m "Decide whether the loop may take items in a repository — loopMayTake (#6455)"`.

Proof(auth): `loopMayTake` reads the collaborator permission of the fixed token's own login and returns `refused` for `admin`, `unreadable` for any failed read or unknown answer and for an unknown token kind, so no answer it does not recognise lets the loop take an item.

### Task 2: the gate in the loop's picker

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`makePicker` gains a `may` option; new `makeRepoGate`; `runLoop` builds one gate per run, one `may` per cycle, and passes it into every `makePicker` call and onto the `loop` object as `may`)
- Modify: `plugin/bin/engine.js` (`workLoop`'s `nextItem`: in each of the two checkpoint branches that return a held item — the accept-phase branch and the general one — add `if (loop && loop.may && !loop.may(m[1])) continue;` before the `return`; nothing else in the file changes)
- Test: `tests/bin-lib/engine/loop.test.js` (append; in `loopWorld`, add one line so the existing loop tests keep picking: `if (!('engine-bot' in w.permissions)) w.permissions['engine-bot'] = 'write';` — `engine-bot` is the world's `user` login)

**Interfaces:**
- Consumes: Task 1's `loopMayTake`, text builders, scope prefixes, `UNREADABLE_WAIT_MS`; `events.startWait`/`events.endWait`/`events.accountName` (`./events`).
- Produces: `makePicker({ ..., may })` — `may(repo) → boolean`, default `() => true` (unit use only; Task 2's source scan requires `runLoop` to pass it). In `pick`, `may(item.repo)` is checked **last**, after `usedRepos`, `free` and the cooldown test, so a repository is asked only when it has an item to hand out.
- Produces: `makeRepoGate({ dir, out, now, account, tokenKind = 'fixed' })` → `{ cycle(github) → may(repo) → boolean }`. State for the run: `verdicts: Map<repo, 'ok'|'refused'>`, `unreadableSince: Map<repo, ms>`, `saidUnreadable: Set<repo>`, one memoized login (set only from a successful `viewerLogin`). Each `cycle(github)` call returns a fresh `may` with its own per-cycle `Set` of repositories found unreadable in that cycle.
  - cached `ok` → `true`, cached `refused` → `false`, already unreadable this cycle → `false`; no read in any of the three.
  - `ok`: cache; `endWait` both scopes of the repo; clear its unreadable state; `true`.
  - `refused`: cache; `endWait` the unreadable scope; `startWait` the admin scope with the event of Global Constraints; when `written`, `out('waiting (setup): ' + text)`; `false`.
  - `unreadable`: first of a streak → record `now()` and print once `{repo}: the permission of the engine's own login there could not be read from GitHub; nothing is taken there this pass` (the existing "GitHub could not be read" kind of line, no event); when `now - since >= UNREADABLE_WAIT_MS` → `startWait` the unreadable scope with `unreadableWaitText(repo, sinceIso)`, printed when written; `false`.
  - `unreadable` also adds the repo to the cycle's set.
- `runLoop`: one `makeRepoGate` before the `for (;;)`; each cycle, after `createGithub`, `const may = gate.cycle(github)`; that cycle's `makePicker` gets `may`, and the `loop` object handed to `engineMain` gets `may` beside `pick`/`ended`/`quiet`/`cooling`/`halt`.

- [ ] **Step 1: Write the failing tests** (end-to-end with `loopWorld` + `loopCli`, counting permission reads as `w.calls` gh entries whose args include `collaborators/engine-bot/permission`):
  - `AC1.1 AC1.2: under an admin fixed token the loop takes nothing in the repository, writes one setup wait, and reads once` — `w.permissions['engine-bot'] = 'admin'`, two cycles: no `planned` event, exactly one `waiting`/`setup` event with `repo === W.SLUG`, `item === null`, text containing `the loop takes nothing in ${W.SLUG}` and `admin rights`; one permission read.
  - `AC2.1 AC2.2: under a write token the loop takes items as before and reads the permission once` — two items across cycles, both `planned`, one permission read.
  - `AC3.1: admin in one repository and write in another: items are taken only in the other` — per-repository permission answers (extend the world's answer by repository only inside this test via `w.exec` wrapping, as `loopWorld` already wraps it).
  - `AC4.1: a failed permission read takes nothing, writes no event, and reads again on the next pass` — delete `w.permissions['engine-bot']` (404): no `planned`, no `waiting` event, two reads over two cycles.
  - `AC5.1: a card switched to engine: on after the loop started is checked before the first item there` — card off in cycle 1 (no read), on in cycle 2 (read happens before the `planned` event).
  - `AC6.1: engine once under the admin token is not refused` — `engine once #7` with `admin`: the item is planned exactly as without this part, no setup wait.
  - `AC10.1 AC10.2: a restart with the admin wait open: admin again writes no second event; write ends the wait and takes the item` — two `engine run` processes over one world.
  - `AC11.1: a login changed from write to admin while the loop runs is not read again` — flip to `admin` after cycle 1; cycle 2 still takes; one read.
  - `AC12.1 AC12.2 AC12.3: unreadable for 10 minutes gives one could-not-be-read wait; the first readable pass ends it and takes the item` — `w.tick` 5 min per sleep; one event at ≥10 min with `could not be read` and the `HH:MM` of the first failure; `engine status`'s line for it (Task 3 adds the remedy; assert here only the event); then restore `write`: the wait leaves `waiting.json` and the item is planned. Also an unknown answer (`owner`) behaves the same.
  - `AC4.2: one pass with two candidates in an unreadable repository reads the permission once` — two issues in A, permission 404, two `pick` calls in one cycle (the second after the first item ends, as `engineMain` asks again): one read in that cycle; unit test on `makeRepoGate` + `makePicker` with a counting fake github.
  - `the loop resumes no held item in a repository without ok, and resumes it once the answer is write` — `engine once #7` to a held-with-question state under `write` (as the existing AC1.1 test does), then `engine run` under `admin`: the held item's answer is not carried out (no `decided` event) and the admin wait is written; a later `engine run` under `write` ends the wait and carries the answer out. Also an item at Accept (the accept-phase branch) under `admin` is not read.
  - `engine once with an item held under admin still works it` — the held item, worked by `engine once #7` (no loop), is not gated: `decided` happens.
  - `Review focus: a repository whose only candidates are cooling costs no permission read` — unit test on `makePicker` with a `may` spy.
  - `Review focus: an unreadable streak that recovers before 10 minutes writes no event and resets` — unit test on `makeRepoGate` with a fake clock and fake github.
  - `Review focus: a viewerLogin that throws first is read again and cached from the success` — unit test on `makeRepoGate`.
  - `AC9.1: every picker the loop module builds is built with the gate` — read `plugin/bin/lib/engine/loop.js` through `tests/helpers/strip-comments.js`'s `stripComments`, check `stripperVerdict` per its contract; collect every `makePicker(` call outside the function's own definition and assert each argument object contains `may:`; collect every `.pick` reference and assert it is `picker.pick` of such a picker; assert the `loop:` object `runLoop` hands `engineMain` carries `may`. Then read `plugin/bin/engine.js` the same way, take `workLoop`'s `nextItem` body, and assert every `return { repo: m[1]` in it is preceded in its branch by `loop.may(`. Go-red: removing `may:` from `runLoop`'s call, or either `engine.js` guard, turns it red (run each once in a scratch copy, revert).
  - Guard discrimination: for each verdict branch of `makeRepoGate.may`, its test fails when that branch's line is deleted (state the mutation in the test's comment; prove each once).
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/loop.test.js` — Expected: FAIL (the new tests), existing pass.
- [ ] **Step 3: Implement** `makePicker`'s `may`, `makeRepoGate`, and `runLoop`'s wiring in `loop.js`; add `makeRepoGate` to the exports; add the two guard lines in `engine.js`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/once.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/loop.js plugin/bin/engine.js tests/bin-lib/engine/loop.test.js` then `git commit -m "Take nothing in a repository where the loop's fixed token has admin rights (#6455)"`.

### Task 3: `engine status` line and the setup document

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/status.js:145` (the setup-wait line: when the wait's scope key starts with a `SETUP_REMEDIES` prefix, print `setup: {text}. {remedy}`; every other setup wait unchanged)
- Modify: `docs/engine-setup.md` (one sentence under "## The engine's GitHub identity": `The loop does not run under a fixed token whose login has admin rights in the repository: it takes nothing there and \`engine status\` says why.`)
- Test: `tests/bin-lib/engine/status.test.js` (append)

**Interfaces:**
- Consumes: Task 1's `SETUP_REMEDIES`, `adminWaitText`, `unreadableWaitText`, scope prefixes (require `./loop` in `status.js`; `loop.js` does not require `status.js`, so no cycle — confirm with a `require` of both in the test).

- [ ] **Step 1: Write the failing tests:**
  - `AC7.1: with the admin wait open, engine status prints its setup line word for word` — write the wait via `events.startWait` with scope `loop-admin:acme/widgets`; `statusLines` contains exactly the Global Constraints admin line with `acme/widgets`.
  - `AC12.1: with the could-not-be-read wait open, engine status prints its setup line` — exact Global Constraints line.
  - `a setup wait of another scope keeps its line unchanged` — the existing `AC1.1: an open setup wait gives its setup line` already covers it; add no duplicate, and confirm it still passes.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/status.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the remedy append in `status.js` and the docs sentence.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-files-doc.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/status.js tests/bin-lib/engine/status.test.js docs/engine-setup.md` then `git commit -m "Say in engine status why the loop takes nothing in a repository (#6455)"`.

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1, 5, 8 (read before first take; others pass, read once; memory only) | 2 |
| Deliverable 2, 4, 9 (admin wait; unreadable per pass; 10-minute wait) | 2 |
| Deliverable 3 (status line) | 3 |
| Deliverable 6 (token kind) | 1 |
| Deliverable 7 (one take site, test) | 2 (AC9.1) |
| Deliverable 10 (docs sentence) | 3 |
| Closed rule | 1 |
