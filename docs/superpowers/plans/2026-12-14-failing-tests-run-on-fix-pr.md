# Failing tests run on the fix pull request — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While a repository's base fails on the engine's machine, the engine runs the failing-base issue's tests at the head of each open pull request from a branch of the repository that closes that issue, and comments the result on that pull request once per head commit.

**Architecture:** A new module `plugin/bin/lib/engine/fix-run.js` owns one cycle per repository: list the closing pull requests (one new GraphQL call in `pulls.js`), apply the fork rule, finish any uncommented row, run each new head through base-state.js's `runBaseAt` (widened with optional `baseRef` and `command`) in the repository's base working copy, put the copy back, record the row under `fixRuns` in `bases.json`, comment, mark it commented. `loop.js`'s `retryBases` calls it after the failing-base retries, one repository at a time.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's fake GitHub (`tests/bin-lib/engine/engine-world.js`) and fake `runTestCommand`.

**Spec:** `.claude-tweaks/pipelines/2026-12-14T063155-spec-7002/work/7002-spec.md` (record #7002)

Scope keywords: fixRuns, engine-fix-run

## Global Constraints

- Comment first lines, verbatim from the spec: `On the engine's machine at {sha7}: the {n} tests pass` · `On the engine's machine at {sha7}: {k} of the {n} tests still fail` · `On the engine's machine at {sha7}: the tests could not be run` · `On the engine's machine at {sha7}: the install step and the tests pass` · `On the engine's machine at {sha7}: the install step still fails`. Plural always (the issue's own "these N tests" form).
- Not-run line, verbatim: `  not run here: {file}` (two leading spaces).
- Every comment's last line is its marker: `<!-- engine-fix-run {repoName}#{pr} {head sha7} -->`, `repoName` being the slug's name part (base-issue.js's `nameOf`). The marker is an HTML comment and is not shown; "exactly this comment" in AC1 means the shown text.
- The new call name, verbatim: `'find the pull requests that close an issue': entry('pull_requests', 'read')`.
- The Done-when sentence, verbatim: `The engine runs these tests on a pull request that closes this issue and comments the result there, before the merge.`
- Operand rule, verbatim: each test file must match `^[A-Za-z0-9_./-]+$`, not start with `-`, hold no `..` segment, and exist in the checkout at the head (a regular file, `lstat`, never a link); a file one of the card's `--exclude-from` lists names is left out too. Every refused file is a `not run here` line.
- Fork rule: run only when `headRepository.nameWithOwner` equals the repository's slug compared case-insensitively; a null or missing head repository means no run and no comment. Fail closed.
- Never run anything when `failing` is null or has no integer `issue`, except to finish a row already recorded and not commented.
- engine-github-call-naming (quoted): "Add `'what the call does': entry(permission, level)` to `CALL_PERMISSIONS`." · "The name as a string literal at the call site. … A name held in a variable is an offender." · "The proof makes it. … a new `pulls.js` export that calls GitHub also goes into its `PULLS_CALLS` map" · "The fake world answers it. … a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged." · "Checking `r.stdout` for a GraphQL NOT_FOUND read through the client's `api` | Real gh exits 1 for a GraphQL error, so `api` hands back `{ stdout: null, failure, status, error }`".
- engine-output-path-scrubbing (quoted): "The `waiting` or `held` event leaves the machine … so it holds no path of this machine. The line printed to the terminal is for the person who has to fix something, so it keeps the path they must act on." · "a library function whose result field can reach both an event and a printed line returns it unscrubbed, and each consumer scrubs for its own audience." · "A line that has no event beside it … still passes its path text through `s.sayScrub`". A PR comment leaves the machine: every line in it goes through the event scrubber (`ctx.scrub`) and then `redactOrWithhold`, as base-issue.js's `publish` does.
- engine-crash-and-signal-tests (quoted): "A GitHub write before its move names itself first, or is read back" · "`end.js` sets `ending.commented` before the closing comment, so a repeat never posts it twice; a kill between them loses the comment instead". This part reads back instead (the marker), so a kill between the post and `commented: true` neither repeats nor loses the comment.
- docs/engine-setup.md is not under `plugin/skills/**`; no byte rail applies.

## Settled gaps in the record (corrected in the record body, named in the PR body)

1. **The issue's failing lines name no file on real output.** Probe (node v26.13.1, `tools/run-tests.js` and `node --test --test-reporter=tap` on a scratch failing file): the failing lines read `✖ inner fails (0.65ms)` / `not ok 1 - inner fails`; the file is only on a separate `test at tests/x.test.js:1:149` line or the TAP `location:`. The `file › name` shape exists only in the tests' fixtures. So: the files are base-issue.js's `keyFiles(failing)` (the leading path token of each id, the same list the issue's Key Files show); **when that list is empty, the run is the card's base command whole (`baselineCommand`) and k is counted from its output** — the record's own fallback for a runner that takes no operands. Logged as a premise reversal.
2. **n** is `failingCount(failing.tests)` (distinct test ids, the count the issue's Done-when line names), not `failing.tests.length`: the spec reporter names each failure twice.
3. **Key Files said `failing.fixRuns`**; the Deliverables and AC9 say beside `failing`, surviving its clear. `fixRuns` sits on the repository's entry.
4. **Prerequisites said the issue part "comments on both"**; Non-Goals and the storyboard say the pull request only. Pull request only.
5. **Install case with the install passing and tests failing** has no form in the record: `On the engine's machine at {sha7}: the install step passes and the tests fail`, then the failing lines.

Waived AC14.2: it is the suite run in Task 5 Step 4 (`npm test -- tests/bin-lib/engine`), not a test of its own.
Waived plugin/bin/lib/engine/sandbox.js: read only; the run goes through `runTest` and its sandbox unchanged (Task 2's `runBaseAt`).
Waived tools/run-tests.js: read only; its file-operand and `--exclude-from` support was probed at plan time (Spec Step 3 assumption log).

## Review Focus

1. A pull request whose head moved between the GraphQL read and the fetch (a push mid-cycle): `baseCopyAt` answers `lost` → the could-not-run comment for that head, and the next cycle runs the new head. Test in Task 4.
2. The card read fails or refuses: no run, one printed line, nothing recorded. Test in Task 4.
3. A `postComment` failure: the row stays `commented: false` and the next cycle reads the comments for the marker before posting. Test in Task 4.
4. An engine stop (signal) mid-run: `runBaseAt` answers `interrupted`, the row stays `running`, nothing is commented, the next start runs it again. Test in Task 4.
5. A stale `running` row whose head is no longer the pull request's head is dropped, never commented. Test in Task 4.

---

### Task 1: The closing-pull-requests call

**Role:** integration
**Files:**
- Modify: `plugin/bin/lib/engine/pulls.js` (new export `closingPulls`)
- Modify: `plugin/bin/lib/engine/claim.js` (`CALL_PERMISSIONS` row)
- Modify: `docs/engine-setup.md` (the permissions table row for the new call)
- Modify: `tools/engine-identity-proof.js` (make the call in "the remaining calls of the client")
- Modify: `tests/engine-identity-proof.test.js` (`PULLS_CALLS`)
- Modify: `tests/bin-lib/engine/engine-world.js` (graphql route for the query)
- Test: `tests/bin-lib/engine/pulls.test.js`
- Test: `tests/bin-lib/engine/call-permissions.test.js`
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js`

**Interfaces:**
- Produces: `pulls.closingPulls(github, slug, issue) -> [{ number: int, headRefName: string, headSha: string, headRepo: string|null }]` — open pull requests only, in GitHub's order; throws `GithubError` on a refusal or an answer that is not the expected shape.

Live probe (run once, read-only, by the plan author):
`gh api graphql -f query='query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ closedByPullRequestsReferences(first:50, includeClosedPrs:false){ nodes{ number headRefName headRefOid headRepository{ nameWithOwner } } } } } }' -f owner=thn-inc -f name=claude-tweaks -F number=7002` → `{"data":{"repository":{"issue":{"closedByPullRequestsReferences":{"nodes":[{"number":7145,"state":"OPEN","headRefName":"worktree-flow-record-7002","headRefOid":"f6af07c4…","headRepository":{"nameWithOwner":"thn-inc/claude-tweaks"}}]}}}}}`.

- [ ] **Step 1: Write the failing tests** in `pulls.test.js`: `AC14.1: closingPulls sends one graphql call named 'find the pull requests that close an issue'` (assert the args hold `graphql`, `closedByPullRequestsReferences`, `includeClosedPrs: false`, `owner=`, `name=`, `-F number=7` and the call name); `closingPulls maps headRefOid to headSha and headRepository.nameWithOwner to headRepo`; `a null headRepository maps to headRepo null`; `a GraphQL error (exit 1, JSON on stdout, gh's line on stderr) throws GithubError`; `an issue node of null throws GithubError`. In `call-permissions.test.js` nothing new is written: its table and literal scans cover the row once it exists.
- [ ] **Step 2: Run the tests to verify they fail**

  Run: `node --test tests/bin-lib/engine/pulls.test.js`
  Expected: FAIL (`closingPulls is not a function`).
- [ ] **Step 3: Implement** `closingPulls` with `github.api(['graphql', '-f', `query=…`, '-f', `owner=…`, '-f', `name=…`, '-F', `number=…`], 'find the pull requests that close an issue')` (first: 50), reading failures as issues.js's `listOpenIssues` does; add the `CALL_PERMISSIONS` row beside `'find the pull request of a commit'`; add the row to docs/engine-setup.md's table in the same shape as its neighbours; add `closingPulls: 'find the pull requests that close an issue'` to `PULLS_CALLS`; make the call in the proof's `the remaining calls of the client` on the proof's own issue (`c.v.issue`, an empty list is an answer); give engine-world's graphql handler a route that answers this query from a `w.closingPulls[issue]` list (default `[]`), leaving every other query's answer unchanged.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/pulls.test.js tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/engine-setup-doc.test.js tests/engine-identity-proof.test.js` — Expected: PASS. (AC14.1)
- [ ] **Step 5: Commit** `Add the closing-pull-requests call — engine reads the open pull requests that close an issue (#7002)`

### Task 2: fixRuns in bases.json, and runBaseAt's head and command

**Role:** integration
**Review risk:** high
**Files:**
- Modify: `plugin/bin/lib/engine/base-state.js`
- Test: `tests/bin-lib/engine/base-state.test.js`

**Interfaces:**
- Produces: `fixRunsOf(dir, repo, issue = null, { say }) -> row[]` (`[]` when none; `issue` null lists every issue's rows, so rows recorded before `failing` cleared are still found); `recordFixRun(dir, repo, row, { say }) -> boolean` — replaces the row with the same `pr` and `head` under `entry.fixRuns[String(row.issue)]`, else appends; `dropFixRun(dir, repo, { issue, pr, head }, { say }) -> boolean`. A row is `{ issue, pr, head, outcome: 'running'|'passed'|'failed'|'setup', notRun: string[], at: iso, failing: string[], n: int, k: int|null, install: boolean, detail: string|null, commented: boolean }`.
- Produces: `runBaseAt(ctx, { repo, commit, card, baseRef?, command? })` — `baseRef` defaults to `ctx.github.defaultBranch(repo)`; `command` is a string, or a function `(workDir) => string|null` called once the copy is at `commit` and before `runTest`; `null` returns `{ outcome: 'unrunnable', failure: null, tests: [], detail: 'no test command to run', endedAt }`, and a throw from it returns `unrunnable` with `files.faultText(err)` as the detail (the copy is already at `commit`; nothing runs). Default `command` is `baseTest.baselineCommand(card)`. Return shape unchanged.

- [ ] **Step 1: Write the failing tests**: `AC9.1: recordFixRun keeps one row per pr and head, and clearFailing leaves fixRuns` (record a running row, record its outcome, `clearFailing`, read back one row with the outcome); `recordFixRun on a blocked bases.json writes nothing and answers false`; `dropFixRun removes only the named row`; `runBaseAt passes baseRef to baseCopyAt and runs the command a function returns for the work folder` (fake `exec`/`runTestCommand` as the existing runBaseAt tests do; assert the command run and the `baseRef` fetched); `runBaseAt with a command function returning null runs nothing and answers unrunnable`; `runBaseAt with a command function that throws answers unrunnable with the error's text`; `fixRunsOf with no issue lists the rows of every issue, also after clearFailing`.
- [ ] **Step 2: Run the tests to verify they fail**

  Run: `node --test tests/bin-lib/engine/base-state.test.js`
  Expected: FAIL.
- [ ] **Step 3: Implement** the three helpers through `update()` (fixRuns created on first write; `update`'s entry default gains nothing), and the two optional `runBaseAt` parameters.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/base-state.test.js tests/bin-lib/engine/run-item-base-compare.test.js tests/bin-lib/engine/run-item-failing-base.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `Keep fix runs in bases.json — fixRuns beside failing, runBaseAt at any branch (#7002)`

### Task 3: Choosing the files and writing the comment

**Role:** integration
**Review risk:** high
**Files:**
- Create: `plugin/bin/lib/engine/fix-run.js` (pure part)
- Modify: `plugin/bin/lib/engine/base-issue.js` (export `nameOf` if not exported; no behaviour change)
- Test: `tests/bin-lib/engine/fix-run.test.js`

**Interfaces:**
- Consumes: `base-issue.keyFiles`, `base-issue.listLines`, `base-verdict.{testIdOf, idSet, failingCount}`, `base-test.baselineCommand`, `files.codeSpan`, `redactOrWithhold`.
- Produces: `excludedFiles(card, workDir) -> Set<string>` (every `--exclude-from <path>` in `card.tests.affected`, each list read from `workDir`, `#` and blank lines skipped; an unreadable list throws, and the run becomes a setup fault with detail `the exclude list {path} cannot be read`); `chooseFiles(failing, workDir, excluded) -> { files: string[], notRun: string[] }`; `commandFor(card, failing, workDir) -> { command: string|null, notRun: string[], whole: boolean }` — `failure: 'install'` or no key file → `{ command: baselineCommand(card), whole: true }`; key files but none runnable → `command: null`; else `card.tests.affected + ' ' + files.join(' ')`; `countAgain(issueTests, runLines) -> int` (issue ids found among the run's ids); `commentOf(row, { repoName, scrub }) -> string`; `markerOf(repoName, pr, head) -> string`.

- [ ] **Step 1: Write the failing tests** (all in `fix-run.test.js`, a temp `workDir` with real files):
  - `AC8.1: the command is tests.affected followed by the failing test files` — with the repository's own card and failing lines `not ok 1 - tests/bin-lib/run-liveness.test.js › a`, `not ok 2 - tests/bin-lib/ps-tree.test.js › b`, both files present → exactly `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt tests/bin-lib/run-liveness.test.js tests/bin-lib/ps-tree.test.js`.
  - `AC8.2: with failure install the command is the card's base command alone`.
  - `failing lines that name no file run the card's base command whole` (settled gap 1; lines `not ok 1 - inner fails`).
  - `AC11.1: a file starting with -, holding .., or absent at the head is not passed and is listed as not run` (three lines; also a name with a space, and a symlink).
  - `a file an --exclude-from list names is not passed and is listed as not run`.
  - `AC1.1: all pass reads exactly "On the engine's machine at 4be0c11: the 11 tests pass" before the marker` (row: passed, n 11, notRun []).
  - `AC2.1: some still fail: first line, one line per failing test with its first failure line, at most 10 then "... 2 more", scrubbed of the engine folder and the home` (12 run lines holding `{dir}/x` and `{home}/y`; assert `<engine folder>` and `~`, no raw path).
  - `AC3.1: could not be run: first line and the Test step's one-line detail`.
  - `a passed run with a file left out is the failing form with its not-run line`; `install forms: passes, still fails with its last line redacted, passes with tests failing`.
  - `every comment ends with <!-- engine-fix-run claude-tweaks#45 4be0c11 -->`.
  - `countAgain counts each issue id once, whatever the runner's marker and duration`.
- [ ] **Step 2: Run the tests to verify they fail**

  Run: `node --test tests/bin-lib/engine/fix-run.test.js`
  Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the pure functions. Failing lines in the comment come from `listLines({ failure: 'tests', tests: row.failing }, scrub)` (its 10-line cut and `... {m} more`), each test line shown as `  ` + `codeSpan(line)`, the `... {m} more` line as `  ... {m} more`. `detail` and install lines go through `redactOrWithhold(scrub(x)).text` and `files.collapse(…, 300)`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/fix-run.test.js tests/bin-lib/engine/base-issue.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `Choose the fix run's files and write its comment (#7002)`

### Task 4: One fix-run cycle

**Role:** judgment
**Review risk:** high
**Files:**
- Modify: `plugin/bin/lib/engine/fix-run.js` (`cycle`)
- Test: `tests/bin-lib/engine/fix-run.test.js`

**Interfaces:**
- Consumes: Task 1's `closingPulls`; Task 2's `fixRunsOf`, `recordFixRun`, `dropFixRun`, `runBaseAt`; Task 3's functions; `pulls.comments`, `pulls.postComment`; `workspace.headAt`, `workspace.headTree`, `workspace.detachAt`, `workspace.restoreTree`; `baseState.baseDirOf`.
- Produces: `cycle(ctx, { repo, say }) -> Promise<'idle'|'ran'|'interrupted'>`; `ctx` is retryBases' `ctxOf(signal)` plus `readCard: () => card | throws`. Prints through `say`; GitHub errors (`GithubError`, `NoCredentialError`) are caught per pull request and said once, never thrown.

Order inside `cycle` (this order is the spec's write order):
1. Read `failing` and every row of `fixRuns` for the repository (`fixRunsOf(dir, repo)` with no issue). Nothing failing with an integer `issue` and no row with `commented: false` and `outcome !== 'running'` → `'idle'`, with no GitHub call.
2. Finish: each row with an outcome other than `running` and `commented: false`: read the pull request's comments; a comment holding its marker → mark it commented; none → post `commentOf(row)`, then mark. A failed read or post leaves it for the next cycle.
3. No failing issue → return. Else `closingPulls(own, repo, failing.issue)`.
4. Each pull request in order: `headRepo` null, or not equal to `repo` case-insensitively → say once per pr and head `{repo}: pull request #{pr} comes from a fork; the engine leaves it alone`, next. A row for this pr and head with an outcome other than `running` → next. Rows for this pr with `running` at another head → `dropFixRun`.
5. Read the card (once per cycle, lazily). A throw or refusal → say once, return.
6. Read the copy's earlier state (`headAt`/`headTree` of `baseDirOf(dir, repo)/work` when its `.git` exists; any error → none). `recordFixRun` the `running` row (`n = failingCount(failing.tests)`, `install = failing.failure === 'install'`). Then `runBaseAt(ctx, { repo, commit: headSha, card, baseRef: headRefName, command: (workDir) => { chosen = commandFor(card, failing, workDir); return chosen.command; } })` — the closure keeps `chosen` (its `notRun` and `whole`) for the row, and an `excludedFiles` throw inside it reaches `runBaseAt`'s catch as a setup fault — in `try/finally`: the `finally` puts the copy back (`detachAt` the earlier commit, `restoreTree` the earlier tree) when there was one; a failed put-back is said, never thrown over the run's own error.
7. `interrupted` → leave the row `running`, return `'interrupted'`. Else map: `passed` → `passed`; `failed` → `failed` (install failure: `detail` = its last install line); `unrunnable` → `setup` (`detail` = the raw detail, except when the closure returned `command: null`: then `none of the issue's test files can be run here`, replacing runBaseAt's `no test command to run`). An install failure at the head while `failing.failure` is `tests` (`r.failure === 'install'`, `row.install` false) → `setup`, `detail` = the install's last line: the tests were never run there. Set `k = countAgain`, `failing = r.tests`, `notRun`, `at`. `recordFixRun`, then `postComment`, then `recordFixRun` with `commented: true` on `ok`.

Failure-path table:

| Call | Failure | Next move | Line |
|---|---|---|---|
| `closingPulls` | GithubError / NoCredentialError | stop this repository's cycle | `{repo}: the pull requests that close issue #{n} could not be read ({detail}); tried again next cycle` (once per text) |
| `readCard` | refusal or throw | stop the cycle, nothing recorded | `{repo}: the project card could not be read ({detail}); the fix's tests are not run this cycle` |
| `runBaseAt` | throws | row stays `running`, copy put back, error rethrown to the loop only when it is not a WorkspaceError/GithubError; those become `setup` with `faultText(err)` | — |
| `comments` / `postComment` | refused | row stays `commented: false` | `{repo}: the fix-run comment on #{pr} could not be posted ({detail}); tried again next cycle` |

Proof(auth): `fix-run.test.js` asserts that a pull request whose head repository is another owner's, a null one, or a missing one never reaches `runTestCommand` (call count 0) and gets no comment; that every `runTestCommand` call's options carry no `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` or `GITHUB_ENTERPRISE_TOKEN` in `env`; and that the only fetch of the pull request's code is workspace.js's `git fetch` of `refs/heads/{headRefName}` (the fake exec's recorded argv), so the engine's token stays in engine code and a fork's code is never fetched.

- [ ] **Step 1: Write the failing tests** with a real git origin (`git init --bare` plus a pushed branch, as `run-item-base-compare.test.js` builds one), the engine-world fake GitHub (`w.closingPulls`), and a fake `runTestCommand`/`launchWorker`:
  - `AC1.1/AC5.1: a branch of the repository closing the issue is run once and commented once across two cycles`.
  - `AC2.1: some still fail posts the failing form` (fake runner output with 3 failing lines of the issue's 11).
  - `AC3.1: a setup fault posts the could-not-run form`.
  - `AC4.1: a fork's pull request gets no run and no comment` and `AC10.1: a null head repository gets no run; THN-INC/Claude-Tweaks gets a run`.
  - `AC5.2: a new head commit is run again`; `AC5.1: after an engine restart (a fresh cycle over the same folder) the same head is not run again`.
  - `AC6.1: a pull request that does not close the issue, or a repository whose base passes, gets no run`.
  - `AC7.1: the fake launcher is never called, and the working copy is at its earlier commit and tree after a pass, a failure, a setup fault and a thrown error` (four cases; read `rev-parse HEAD`, `HEAD^{tree}` and an untracked file's absence).
  - `AC9.1: fixRuns holds one row per run with its outcome, kept after the base passes`.
  - `AC12.1: a crash after the post and before commented gives no second comment after the restart` (make the `commented` write throw once; second cycle finds the marker and posts nothing).
  - `a post that failed is posted on the next cycle`; `an interrupted run leaves the row running and is run again`; `a running row of an older head is dropped`; `an install that fails at the head of a tests-failing issue posts the could-not-run form with the install's last line`; `a head that moved before the fetch posts the could-not-run form`; the Proof(auth) assertions above.
- [ ] **Step 2: Run the tests to verify they fail**

  Run: `node --test tests/bin-lib/engine/fix-run.test.js`
  Expected: FAIL (`cycle is not a function`).
- [ ] **Step 3: Implement** `cycle` per the order above.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/fix-run.test.js tests/bin-lib/engine/base-state.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `Run the failing tests on the fix pull request and comment the result (#7002)`

### Task 5: The loop calls it, and the issue says so

**Role:** integration
**Review risk:** high
**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`retryBases`)
- Modify: `plugin/bin/lib/engine/base-issue.js` (`doneWhenOf`)
- Test: `tests/bin-lib/engine/loop.test.js`
- Test: `tests/bin-lib/engine/base-issue.test.js`

**Interfaces:**
- Consumes: Task 4's `fixRun.cycle`.

- [ ] **Step 1: Write the failing tests**: in `loop.test.js`, `a failing repository with an open issue and a closing pull request: the loop runs its tests after the base retry and comments once` (assert the fake runner's command order: the base run first, then the fix run) and `a repository in skip gets no fix run`; in `base-issue.test.js`, `AC13.1/AC13.2: every form's Done-when lines end with the fix-run sentence` (the verbatim sentence from Global Constraints).
- [ ] **Step 2: Run the tests to verify they fail**

  Run: `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/base-issue.test.js`
  Expected: FAIL.
- [ ] **Step 3: Implement**: in `retryBases`, after the failing-retry `for` loop, a second loop over `list.repos` not in `skip` that builds `own` and `ctxOf(controller.signal)` as the retry loop does, adds `readCard: () => { const r = check.readCard({ github: own, slug: repo }); if (r.refusal) throw new Error(r.refusal); return r.card; }`, and awaits `fixRun.cycle(ctx, { repo, say: baseSayLine })` under the same `onSignal` handling, returning the signal's name when one stopped it; a `GithubError`/`NoCredentialError` building `own` is said once and the repository skipped, as the retry loop does. In `doneWhenOf`, append the sentence as its own line to every form; update the existing body assertions in `base-issue.test.js` that pin the Done-when lines.
- [ ] **Step 4: Run** `npm test -- tests/bin-lib/engine` — Expected: PASS. (AC14.2)
- [ ] **Step 5: Commit** `Run the fix pull request's tests each loop cycle — issue's Done-when says so (#7002)`
