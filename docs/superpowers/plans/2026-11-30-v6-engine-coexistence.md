# v6 Leaves the Engine's Things Alone — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One test file proving that v6's queue pull, tidy scan helpers and reconcile change nothing when they meet each of the six things the engine leaves (storyboard 17's table).

**Architecture:** A characterization test, `tests/bin-lib/engine/coexistence.test.js`, with one top-level `test()` per table row. Each row builds its state by hand: a fake forge (an injected `gh` runner or `ghApi`, plus a PATH `gh` spy for the one write that bypasses the seam), and for the branch rows a real local repository with a bare origin. Each row runs the v6 tools that the table names, using the seams their existing tests use. It then asserts zero mutating forge calls, an unchanged forge snapshot and unchanged git refs. Each row's failure message names the v6 behaviour it observed. No v6 file changes.

**Tech Stack:** Node 20+, `node:test`, `node:assert`, git CLI (local repos only).

**Spec:** `.claude-tweaks/pipelines/2026-11-30T050316-spec-6391/work/6391-spec.md` (record #6391); design: `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/storyboard.md` §§3, 9, 17.

## Spec coverage

| AC | Covered by |
|---|---|
| AC1.1 | the six `test('AC1.1 …')` rows, Tasks 1–5; counted in Task 6 Step 1 |
| AC2.1 | `assertNoChange` in every row, Tasks 1–5 |
| AC3.1 | `assertNoChange`'s report line, and its detector control in Task 1 |
| AC4.1 | Task 6 Step 2: `git diff --name-only origin/main...HEAD -- plugin/` is empty |
| AC5.1 | Task 6 Steps 3–4: no unfaked forge call, under `tools/run-tests.js` (what `npm test` runs) |

## Global Constraints

- No file under `plugin/` changes (AC4). A row that finds v6 changing something is a design finding. Do not edit v6 and do not weaken the assertion. Report it (see "A failing row" below).
- No network (AC5). Every `gh` call goes to an injected fake or a PATH stub. Every git remote is a local bare repository, except that the `releaseMerged` rows set a github-shaped `origin` URL that is never fetched (as `release-merged.test.js:922` does).
- The engine claim is `claimPayload({ issueNumber, runId, sessionId, ttlHours: 8760, now })` from `plugin/bin/lib/issues/claims.js`. The fixed clock is `CLAIMED_AT = Date.parse('2026-12-01T00:00:00.000Z')` and `NOW = CLAIMED_AT + 100 * 3600 * 1000`, which is past 72 hours and under a year.
- Fixture names follow the storyboard:
  - the claim plus label `bot:in-progress` (§3)
  - label `accept:pending` (§9)
  - branch `item/7-1` (`item/{issue}-{run}`, §3)
  - issue number `7`
  - the engine identity, a fixture login `engine-fixture[bot]`
  - the engine claim's `runId`, `engine-item-7-1`. This is deliberately not v6's `RUN_ID_SHAPE`: the engine's run id shape is not fixed by any example file, so a v6 reader must cope with a foreign one.
- "No change" means three things:
  - zero mutating calls on the fake forge: label add or remove, comment, claim blob PUT or DELETE, PR create, edit, merge or close, ref delete or push, and issue close or edit
  - an equal `JSON.stringify` snapshot of the fake forge before and after
  - equal `git for-each-ref --format='%(refname) %(objectname)'` output on every fixture repository before and after

  Local run-directory and session-file writes by the tools are out of scope.
- Match `tests/bin-lib/engine/` style:
  - start with `'use strict'`
  - add a header comment citing #6391, storyboard 17 and the ACs
  - `const test = require('node:test'); const assert = require('node:assert');`
  - require code through `path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', …)`
  - prefix test names with the AC ids they cover
- Governing skill `git-ground-truth-test-env` (the branch rows create real repositories), quoted:
  - "A fixture that needs a commit identity does not run `git config user.name` and `git config user.email` (two processes per repository, thousands per suite run, #5771). Use `initRepo(dir, { name, email })` or `writeIdentity(dir, { name, email })` from `tests/helpers/git-fixtures.js`: both write the `[user]` section with `fs`, in the bytes `git config` writes, and start no git process. An inline `-c user.name=... -c user.email=...` or `GIT_AUTHOR_*`/`GIT_COMMITTER_*` is also free."
  - "**Prove both under the runner.** Run `node tools/run-tests.js --files-from <list>`, never only a bare `node --test`: the runner's env is part of the test's input."
- Governing skill `skill-prose-conformance-tests` (row 4 pins the acceptance listing's prose), quoted:
  - "Read governed markdown through `tests/helpers/read-skill.js`'s `readText()`, never a private `fs.readFileSync(p, 'utf8')`."
  - "Reading the live file is correct there because updating that table *is* the intended response to a registry change." Applied here: the acceptance listing exists only as that prose query, so the prose is the declared contract.
  - "Prove each assertion on a mutated copy of the live text instead: delete or alter only the pinned clause, then assert the shared assertion helper throws **with that assertion's own message** … preceded by `assert.notEqual(mutated, original)` so a replace that matched nothing cannot pass as a control."
- Scope discipline, quoted from `/build`: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."

**A failing row.** If a row's v6 tool really changes state, or contradicts the storyboard's "A v6 session" column, the implementer does all of the following:
- leaves the assertion as written
- does not touch `plugin/`
- runs the test to capture its failure message (the report line)
- ends with `DONE_WITH_CONCERNS`, quoting that line verbatim

The orchestrator stops for the maintainer. It never merges a red row.

## Review Focus

1. **A foreign claim `runId`.** v6 readers that parse a claim's `runId` (`RUN_ID_SHAPE`, run-state joins in `releaseMerged`) must neither throw nor treat the engine claim as an orphan to sweep. Pinned by rows 1–3, which use `engine-item-7-1`.
2. **The clock between 72 hours and a year.** A v6 reader that falls back to the 72-hour default would read the engine claim as stale. Pinned in rows 1 and 2: `isStale` and `classifyClaimBlob` at `NOW`, and the stale-claim helper's verdict.
3. **Detector sensitivity.** A "no change" assertion that cannot go red proves nothing. Pinned in Task 1 by a control that feeds `assertNoChange` a recorded write and an altered snapshot, and asserts it throws with the row's report line.

---

### Task 1: Harness, and row 1 — an open issue under the engine's claim

**Role:** judgment
**Review risk:** high
**Files:**
- Create: `tests/bin-lib/engine/coexistence.test.js`
- Test: `tests/bin-lib/engine/coexistence.test.js`
- Waived `plugin/bin/lib/dispatch/queue-pull.js`: read only. Step 1 reads its eligibility filter (`facets.bot.inProgress`, about :668) and drives it through the existing harness.
- Waived `plugin/bin/lib/issues/claims.js`: read only. Step 1 imports `claimPayload`, `isStale` and `classifyClaimBlob`.
- Waived `plugin/bin/lib/reconcile/release-merged.js`: read only. Step 1 drives `releaseMerged`.

**Interfaces:**
- Consumes:
  - `pull(scenario, o)`, `pull4(scenario, o)` from `tests/bin-lib/dispatch/queue-pull-helpers.js`
  - `S0()` / `S1({ full })` from `tests/bin-lib/dispatch/queue-pull-fixtures.js`
  - `releaseMerged({ cwd, ghApi, prStates })`
  - `createPrStateResolver` as `release-merged.test.js` imports it
  - `STUB_SKIP` from `tests/helpers/path-stub.js`
- Produces (module-local, used by Tasks 2–5):
  - `ROW` — the six storyboard rows' titles, by number
  - `ENGINE` — `{ login, runId, sessionId, issue: 7, branch: 'item/7-1' }`
  - `CLAIMED_AT`, `NOW`
  - `engineClaim(issueNumber) -> { fileContent, claimPath }`, which calls `claimPayload` with `ttlHours: 8760`
  - `writesIn(calls: string[][]) -> string[][]`, the mutating-call classifier over gh argv arrays:
    - `issue edit|comment|close|reopen`
    - `pr create|edit|merge|close|comment|ready`
    - `label`
    - `api` with `-X`/`--method` other than GET, or with `-f`/`-F`/`--input` and no method
    - `git push`
  - `withGhSpy(fn) -> { result, calls: string[][] }`, a PATH `gh` stub that appends its argv (JSON, one line per call) to a temp file, prints `{}` and exits 0. It restores `PATH` in `finally`.
  - `refsOf(repoDir) -> string`
  - `assertNoChange(row: number, { tool, writes, before, after, behaviour })`. It throws an `AssertionError` whose message is the report line `row {n} ({ROW[n]}): v6 {tool} — {behaviour}; writes: {JSON writes}`. It fires when `writes` is non-empty or `before !== after`.

- [ ] **Step 1: Write the harness and the row 1 test**

`test('AC1.1 AC2.1 AC3.1 row 1: an open issue under the engine claim — queue pull leaves it, reconcile leaves it, the claim is live past 72h', …)`. It checks:
- `isStale(JSON.parse(engineClaim(7).fileContent), NOW) === false` and `classifyClaimBlob(engineClaim(7).fileContent, NOW).state === 'live'`.
- The control: the same claim with `ttlHours` deleted from its parsed JSON *is* stale at `NOW`. This proves `NOW` lies past the 72-hour default.
- **Queue pull:** `pull4` over a full-pass scenario derived from `S1({ full: true })`.
  - In the fixture's queue payload, issue `7` is OPEN and labelled `ready`, `auto:build`, `size:low` and `bot:in-progress`, and the claim reader answers `engineClaim(7).fileContent` for 7.
  - Assert `7` appears in no group (`r.json('dispatch-groups.json')`) and in no exclusion entry.
  - Assert `writesIn(r.ghCalls)` is `[]`. `fakeRun` already throws on any argv it does not know, so an unknown write fails loudly.
  - Behaviour string: whether `7` was grouped, and the exclusion reasons that name it.
- **Reconcile:** `releaseMerged` over a scratch repo (`git init`, then `git remote add origin git@github.com:acme/w.git`).
  - Use a `ghApi` fake whose claims tree lists `issue-7.json`, whose contents answer the engine claim, and whose `/issues/7` returns `OPEN\n`. Label DELETEs are recorded as writes, and anything else throws.
  - Pass a `prStates` resolver that answers no PR.
  - Run it inside `withGhSpy`.
  - Assert `released` is empty, `writesIn(spy.calls)` and the recorded DELETEs are `[]`, and the fake forge snapshot is unchanged.
  - Behaviour string: the `released`/`skipped` entries for 7.
- **Detector control (Review Focus 3).** `assert.throws(() => assertNoChange(1, { tool: 'control', writes: [['issue','edit','7','--remove-label','bot:in-progress']], before: 'a', after: 'a', behaviour: 'x' }), { message: /^row 1 \(.+\): v6 control — x; writes: / })`, and the same again with `writes: []` and `before: 'a'`, `after: 'b'`.

- [ ] **Step 2: Run the file under the runner**

Run: `node tools/run-tests.js --files-from {list file}`, where `{list file}` is a scratchpad file holding the one line `tests/bin-lib/engine/coexistence.test.js`.
Expected: row 1 passes, with 0 failures. If row 1 fails on real v6 behaviour, follow "A failing row".

- [ ] **Step 3: Prove the queue-pull leg can go red**

This is a scratch check and is not committed. Temporarily drop `bot:in-progress` from issue 7's labels in the scenario, run again, and see the "appears in no group" assertion fail with the row 1 report line. Then restore the label.

- [ ] **Step 4: Commit**

```bash
git add tests/bin-lib/engine/coexistence.test.js
git commit -m "Add v6 coexistence test row 1 — an engine-claimed open issue is left alone (#6391)"
```

### Task 2: Row 3 — a closed issue (case A released, case B a leftover claim)

**Files:**
- Modify: `tests/bin-lib/engine/coexistence.test.js`
- Test: `tests/bin-lib/engine/coexistence.test.js`

**Interfaces:**
- Consumes: everything Task 1 produces, plus `releasePayload` from `claims.js`.

- [ ] **Step 1: Write the row 3 test with two subtests**

`test('AC1.1 AC2.1 AC3.1 row 3: a closed issue — reconcile changes nothing once the engine released its claim, and releases a leftover claim', …)`. It has two subtests:
- **`t.test('A: claim already released')`.**
  - The claims tree lists `issue-7.json`, whose content is `releasePayload({ issueNumber: 7, runId: ENGINE.runId, reason: 'merged', now: NOW }).tombstoneContent`. `/issues/7` returns `CLOSED\n`.
  - `releaseMerged` runs inside `withGhSpy`.
  - Assert no release, no writes and an unchanged snapshot.
  - The queue-pull leg: `pull4` over the Task 1 scenario with issue 7 removed from the open queue payload. Assert `writesIn(r.ghCalls)` is `[]`.
- **`t.test('B: a leftover engine claim on a closed issue')`.** This is the expected v6 behaviour, and the safety net if the engine's release at merge failed.
  - A live engine claim, with `/issues/7` returning `CLOSED\n`.
  - Assert `released` names issue 7 with a reason matching `/^issue-closed: /`.
  - The only writes are one tombstone PUT seen by the spy, whose argv names `claims/issue-7.json`, and one `bot:in-progress` label DELETE.
  - Assert this exact set with `deepStrictEqual` on a normalised list. The message is the row 3 report line, built with the observed behaviour string.

- [ ] **Step 2: Run the file under the runner**

Run the Task 1 Step 2 command.
Expected: rows 1 and 3 pass.

- [ ] **Step 3: Commit**

```bash
git add tests/bin-lib/engine/coexistence.test.js
git commit -m "Add v6 coexistence test row 3 — reconcile on a closed issue, released and leftover claim (#6391)"
```

### Task 3: Row 2 — the engine-claimed open issue, seen by tidy's scan

**Review risk:** high
**Files:**
- Modify: `tests/bin-lib/engine/coexistence.test.js`
- Test: `tests/bin-lib/engine/coexistence.test.js`
- Waived `plugin/skills/tidy/SKILL.md`: read only. Step 1 reads it, `scan-procedures.md` and `issue-claims-backstops.md` to confirm which helpers the claim scan calls. Tidy has no code entry point (premise reversed at build). Per the spec's Gotchas fallback, this row drives the helpers the scan names.

**Interfaces:**
- Consumes: Task 1's helpers, and these `run(argv, deps)` exports:
  - `plugin/bin/list-claims.js`
  - `plugin/bin/read-claims.js`
- Each is driven with fake deps, in the way `tests/list-claims-cli.test.js` and `tests/read-claims-cli.test.js` drive them.
- `stale-claim-pr.js` is not driven here. It takes a claim the caller already judged stale (its `--claim-file` is "the stale claim blob's raw JSON text"), so tidy never calls it for a live claim. It is driven in Task 5, row 5.

- [ ] **Step 1: Write the row 2 test**

`test('AC1.1 AC2.1 AC3.1 row 2: tidy keeps a live engine claim on an open issue and only lists it', …)`. The state is the same as row 1's: open issue 7, a live engine claim and `bot:in-progress`. Drive each helper that tidy's claim scan calls (as `scan-procedures.md` and `issue-claims-backstops.md` name them), with the deps fakes recording every gh call:
- **`list-claims.js`:** assert exit 0, and that its output lists `claims/issue-7.json`. This is the listing.
- **`read-claims.js`:** assert exit 0, and that its row for issue 7 carries `state: 'live'` at `NOW`. Its state is `classifyClaimBlob(r.content, now).state` (read-claims.js:103), so this pins the 8760-hour TTL being read from the claim (Review Focus 2). The control: the same claim with `ttlHours` removed reports `'stale'`.
- For every helper: `writesIn(calls)` is `[]` and the forge snapshot is unchanged.
- The behaviour string per helper is what it printed for issue 7. If a helper's argv or deps differ from the names here, follow the helper's own test file, and keep every assertion.

- [ ] **Step 2: Run the file under the runner**

Run the Task 1 Step 2 command.
Expected: rows 1, 2 and 3 pass.

- [ ] **Step 3: Commit**

```bash
git add tests/bin-lib/engine/coexistence.test.js
git commit -m "Add v6 coexistence test row 2 — tidy's claim helpers keep and list a live engine claim (#6391)"
```

### Task 4: Row 4 — a merged item waiting at Accept (closed issue, `accept:pending`)

**Files:**
- Modify: `tests/bin-lib/engine/coexistence.test.js`
- Test: `tests/bin-lib/engine/coexistence.test.js`
- Waived `plugin/skills/_shared/github-pr-scan-acceptance.md`: read only. Step 1 reads it live as the declared contract of the acceptance listing.

**Interfaces:**
- Consumes: Task 1's helpers, `readText()` from `tests/helpers/read-skill.js`, and `releaseMerged`.

- [ ] **Step 1: Write the row 4 test**

`test('AC1.1 AC2.1 AC3.1 row 4: a closed accept:pending issue is listed by the acceptance scan and changed by nothing', …)`. It has three parts:
- **The listing.** Find the fenced `bash` block in the live `github-pr-scan-acceptance.md` that carries `gh issue list --search "label:demo:pending,accept:pending"`, through an `assertListing(text)` helper with its own messages:
  - `'acceptance listing missing'`
  - `'acceptance listing not --state all'`
  - `'acceptance listing is not a read'`, which fires if the block contains `issue edit`, `issue close` or `--add-label`.

  Assert it passes on the live text.
- **Message-matched controls.** (a) Replace `--state all` with `--state open` in memory. Assert `notEqual` against the live text, then `assert.throws(…, { message: 'acceptance listing not --state all' })`. (b) Delete the `accept:pending` token, then assert a throw with `'acceptance listing missing'`.
- **Reconcile.** `releaseMerged` with an empty claims tree (no claim on a closed issue; the engine released it at merge), inside `withGhSpy`. Assert no release, no writes and an unchanged snapshot. Behaviour string: `released`/`skipped`.

Waived: whether a verdict given in v6's acceptance counts. That belongs to the part "Ask for acceptance and carry out the three answers" (spec Gotchas).

- [ ] **Step 2: Run the file under the runner**

Run the Task 1 Step 2 command.
Expected: rows 1–4 pass.

- [ ] **Step 3: Commit**

```bash
git add tests/bin-lib/engine/coexistence.test.js
git commit -m "Add v6 coexistence test row 4 — a closed accept:pending issue is listed and left alone (#6391)"
```

### Task 5: Rows 5 and 6 — an engine pull request with no run marker, and a kept `item/7-1` branch

**Files:**
- Modify: `tests/bin-lib/engine/coexistence.test.js`
- Test: `tests/bin-lib/engine/coexistence.test.js`
- Waived `plugin/bin/lib/flow/pr-body.js`: read only. Step 1 reads `runMarkerHtml`, `runMarkerPlain` and `hasRunMarker` before writing the PR body fixture (spec Gotchas).
- Waived `plugin/skills/_shared/github-pr-scan.md` and `plugin/skills/tidy/scan-procedures.md`: read only. Step 1 reads them live as the declared contract of tidy's PR listing (Planning Decisions, row 5).

**Interfaces:**
- Consumes:
  - Task 1's helpers
  - `pruneRemoteFixture` / `git` from `tests/bin-lib/reconcile/prune-remote-fixtures.js`
  - `pruneRemote({ cwd, integration, dryRun: false, resolvePr, resolvePrBulk, … })` from `plugin/bin/lib/reconcile/prune-remote.js`
  - `archiveBranches` and `inScope(branch, worktrees)` from `plugin/bin/lib/reconcile/archive-branches.js`. `SCOPE_PATTERNS` is module-local and not exported, and AC4 forbids exporting it.
  - `probeBranches({ scope, integrationBranch, run })` from `plugin/bin/lib/residue/probes/branches.js`
  - `hasRunMarker` and `composePrEarlyBody({ runId, specSummary, target, nextStep, fixesLines })` from `pr-body.js`. `runMarkerHtml` is not exported.
  - `readText()` from `tests/helpers/read-skill.js`, for tidy's PR-scan prose
  - `runIdFromPrBody` from `plugin/bin/lib/dispatch/resume-eligibility.js`
  - `stale-claim-pr.js`'s `run`

- [ ] **Step 1: Write the shared branch fixture and the row 5 test**

The fixture is a local work repo and a bare origin. Build it with `pruneRemoteFixture` if it fits, else `initRepo` from `tests/helpers/git-fixtures.js` with an inline identity, never `git config user.*`. `main` has one commit. `item/7-1` has one more commit that is not on `main`, and is pushed to origin. Take `refsOf` snapshots of both repos.

`test('AC1.1 AC2.1 AC3.1 row 5: an open engine pull request with no v6 run marker is owned by no v6 run and left alone', …)`. The PR fixture is `{ number: 9, state: 'OPEN', author: { login: ENGINE.login }, headRefName: 'item/7-1', body: 'Built by the engine.\n\nFixes #7' }`. Then:
- **Marker readers.** Assert `hasRunMarker(body) === false` and `runIdFromPrBody(body) === null`. The control: a body from `composePrEarlyBody({ runId: '2026-11-30T050316-spec-7', … })`, the v6 PR path's own composer, makes both readers detect a run: `hasRunMarker` is `true` and `runIdFromPrBody` returns that id.
- **Tidy's PR listing (prose; Step 4.8 `repo-wide` scope).** Tidy's PR scan has no code entry point. Pin its declared contract on the live text through `readText()`, with an `assertPrScan(scanText, proceduresText)` helper that gives each fact its own message:
  - `'fresh PR not listed'`: `_shared/github-pr-scan.md` lists a non-stale PR as an informational `awaiting review` row
  - `'plugin-created not marker-gated'`: plugin-created detection is the `<!-- claude-tweaks-run:` marker, so a marker-less engine PR is never treated as a v6 run's PR (items 9 and 11)
  - `'stale PR close not judgment'`: a stale open PR's recommendation is `Close (GitHub) or Resume — judgment call`
  - `'tidy GitHub mutation not staged'`: `tidy/scan-procedures.md` Step 4.8 says its GitHub mutations "are never autonomous in /tidy"

  Assert it passes on the live text. Then add one message-matched control per fact: mutate only that clause in memory, `assert.notEqual` the mutated text against the live text, and expect exactly that fact's message.
- **Tidy's stale-claim PR helper.** `stale-claim-pr.js` `run`, with fake gh listing this PR and the engine claim for 7. Assert it pairs no run with PR 9, and writes nothing.
- **Reconcile.** `pruneRemote` with `resolvePr`/`resolvePrBulk` answering PR 9 OPEN for `item/7-1`, with pushes caught by a PATH spy or the fixture's own push wrapper. Assert both repos' refs are unchanged and there are no writes.

- [ ] **Step 2: Write the row 6 test**

`test('AC1.1 AC2.1 AC3.1 row 6: a kept item/7-1 branch is not a v6 run branch — reconcile and the residue probe leave it', …)`. The state is the same fixture with no PR (`resolvePr`/`resolvePrBulk` answer none). Then:
- **Scope.** Assert `inScope('item/7-1', []) === false`. The control: `inScope('worktree-flow-record-7', []) === true`.
- **Reconcile.** Run `pruneRemote` and `archiveBranches` over the fixture (non-dry-run, local only). Assert the refs of both repos are unchanged.
- **Residue probe.** Run `probeBranches({ scope: { ran: true }, integrationBranch: 'origin/main', run })`, with `run` executing real git in the work repo. Assert no finding names `item/7-1` (it is unmerged) and the refs are unchanged.
- The behaviour string for each tool is its returned record for `item/7-1` (deleted, archived, finding, or skipped with reason).

- [ ] **Step 3: Run the file under the runner**

Run the Task 1 Step 2 command.
Expected: all six rows pass.

- [ ] **Step 4: Commit**

```bash
git add tests/bin-lib/engine/coexistence.test.js
git commit -m "Add v6 coexistence test rows 5 and 6 — engine PR without a run marker and a kept item branch (#6391)"
```

### Task 6: Final checks — six tests, no v6 change, no network

**Files:**
- Test: `tests/bin-lib/engine/coexistence.test.js`

- [ ] **Step 1: Count the rows (AC1.1)**

Run: `grep -c -E "^test\('AC1\.1" tests/bin-lib/engine/coexistence.test.js`
Expected: `6`.

- [ ] **Step 2: No v6 change (AC4.1)**

Run: `git diff --name-only origin/main...HEAD -- plugin/`
Expected: no output. Control, run while authoring: `git diff --name-only c04c5fbe362ed8f8b6f810a9aa0d5f519395613e^ c04c5fbe362ed8f8b6f810a9aa0d5f519395613e -- plugin/` lists `plugin/bin/lib/engine/shapes.js` and eight more paths, so the command can match.

- [ ] **Step 3: No network (AC5.1)**

Run: `grep -n -E "github\.com|https?://" tests/bin-lib/engine/coexistence.test.js`
Expected: the only hits are the `git@github.com:acme/w.git` origin URL that the `releaseMerged` rows set and never fetch (as `release-merged.test.js:922` does). Every `releaseMerged`, `pruneRemote` and helper call in the file runs with an injected fake or inside `withGhSpy`, which you confirm by reading each row.

- [ ] **Step 4: Run under the runner, twice**

Run: `node tools/run-tests.js --files-from {list file holding tests/bin-lib/engine/coexistence.test.js}` twice. Expected: 0 failures both times, so the result is stable.
