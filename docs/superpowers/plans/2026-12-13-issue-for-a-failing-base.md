# Issue for a failing base Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When main fails on the engine's machine, the engine files one spec-shaped failing-base issue per repository and set of failing tests, then follows the base with comments, a reopen, or a close.

**Architecture:** A new module `plugin/bin/lib/engine/base-issue.js` renders the issue (six forms) and its comments, and carries out the decision table against GitHub. `base-state.js` calls its three entry points (`onFailing`, `onRetried`, `onPassed`) from `enterFailing` and `retryFailing`, keeps `failing.issue`, `failing.filedTests` and `failing.installTail` in `bases.json`, and prints the "issue #N is filed" line inside `failingBlock`, which `engine status` (status.js) and the loop (loop.js) both already print.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's GitHub client (`github.api(args, call)`, `pulls.must`).

**Spec:** `.claude-tweaks/pipelines/2026-12-13T091129-spec-7001/work/7001-spec.md` (record #7001)

**Scope keywords:** base-issue, engine-base-failed, engine-base-comment, filedTests, installTail

## Global Constraints

- `plugin/bin/lib/engine/status.js` and `plugin/bin/lib/engine/loop.js` are deliberately unchanged: both print `baseState.failingBlock(...)` (status.js:295, loop.js:624, and `sayBlock` inside base-state), so the issue line lives in `failingBlock` once (Task 5) and their suites only verify it. The record's Key Files listed them as modified; the record body is corrected to this.

- Labels: the module may add only `size:low` and `type:bug`, at filing, and may remove only `ready`, at a reopen. No call adds `ready`, `auto:build` or `auto:merge`.
- The issue marker is `<!-- engine-base-failed {repoName} {sha7} {main|machine|cannot-tell} -->`, written only through `markerLine` (base-failed-marker.js) and always the body's last line. The comment marker is `<!-- engine-base-comment {repoName} {kind} {key hash} -->`, kind one of `changed`, `reopened`, `passed`, `still-failing`, always the comment's last line.
- The body must pass `shapeGate` (plugin/bin/lib/issues/materialize-format.js) with `ok: true` in all six forms: `## Current State` (with `### Key Files` under it), `## Deliverables`, `## Acceptance Criteria`, `## Release Note`, none empty, no placeholder marker.
- The body and comments leave the machine (a public repository): every failing line and install line goes through the event scrubber `pathScrubber(dir)` (item-state.js; engine folder → `<engine folder>`, home → `~`) and then `redactOrWithhold` (plugin/bin/lib/walkthrough/redact.js). Never name the machine, an account or a host in the body.
- The verdict key is base-state's `verdictKey(failure, tests)` over `failing.tests` as stored (before base-issue's redaction or 10-line cut). `changed` is not part of it. `failing.filedTests` holds that key string, and `failing.filedChanged` the verdict (`formOf`) the issue was filed or last commented for.
- Write order: every action posts its comment first and changes the issue's state after it. Before posting, read the issue's comments; skip the post when the engine's own last comment carries the same comment marker.
- Claim rule: `claim.readClaim({ github, slug, number, host, machine, now })` is read once per action, just before its state change. It answers `own`, `foreign`, `absent`, `unreadable`. "Another lane's live claim" is `foreign` (the record says `claimed`: readClaim's real value is `foreign`), or `unreadable` while the issue carries `bot:in-progress` (claim.js `IN_PROGRESS_LABEL`). Then the engine comments only. `host` is `os.hostname()` and `machine` is `lock.readMachineId(dir)`, the values status.js passes.
- A GitHub failure inside base-issue never throws into base-state: every entry point catches `claim.GithubError` and a `NoCredentialError`, prints one line through `say` (scrubbed with the caller's printer, cut with `files.collapse(…, 300)`) and returns. Nothing is written for the failed step, so the next call (onRetried, every hour) does it again. Any other error propagates. A write helper that answers `{ ok: false, detail }` instead of throwing (`pulls.postComment`, `pulls.reopenIssue`, `pulls.removeLabel`) stops that action at once: one line through `say` naming the step and the detail, no later step of the action, nothing recorded.
- Do not read `base-tests.json` (#6618's cache) to decide anything.
- Auth: see Task 4 Step 3's `Proof(auth):` line.
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."

Governing project skills (quoted verbatim; read each in full under `.claude/skills/` before editing):

- `engine-github-call-naming`: "**The name as a string literal at the call site.** `github.api(args, 'read a pull request')`, `pulls.must(github, what, args, 'read a pull request')` … A name held in a variable is an offender." · "a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`." · "The "no file of the engine compares an actor with the engine's login by itself" test fails on `=== me`, `=== viewerLogin(...)` or `=== github.login()` on either side of the operator in any engine file but claim.js." · "a new `pulls.js` export that calls GitHub also goes into its `PULLS_CALLS` map" (this plan adds no pulls.js export).
- `engine-label-reads`: "any `lib/engine/*.js` whose raw text holds `LABELS.READY` (comments included), even only to list issues, is a hit of `tests/ready-gate-callers-conformance.test.js`'s grep, and that file's `READY_PATH_ROSTER` must classify it" · "Running only the touched module's suites — The tree-walking scans (grant-reads, ready-gate callers) are not selected".
- `engine-output-path-scrubbing`: "| Publishing a model's text with only the path scrub | A secret or a long text in the model's words reaches a public issue or the events file |" · "| Scrubbing a published comment with `sayScrub` because a spec named it | The engine folder's real location reaches a public issue. |" · "a library function whose result field can reach both an event and a printed line returns it unscrubbed, and each consumer scrubs for its own audience."
- `engine-crash-and-signal-tests`: "| Asserting only the second run's result | A duplicate event, a second worker or a lost token block still ends `tested` |" — the crash tests assert the whole call log of both runs, not only the end state.
- `windows-checkout-test-parity`: none of its rules apply beyond using `path.join` in tests; this part spawns nothing and builds no display path.

## Review Focus

1. A body over GitHub's 65,536-character limit (thousands of failing lines, long Key Files list): the body is cut to fit and still ends with the marker line and passes shapeGate — Task 3 test "a huge failing set still fits and keeps the marker last".
2. A failing line holding a home path or a token-shaped value: the body shows `~` and `[REDACTED]` (or the withheld text), never the raw value — Task 3 test "the body scrubs paths and redacts secrets".
3. A filing whose create call failed after GitHub made the issue (timeout): the next call's read-back finds it and no second issue appears — Task 4 test "a crash after filing gives one issue".
4. Failing lines that name no test file (`not ok - the test command failed and named no failing test`): `### Key Files` still has one bullet and the body passes shapeGate — Task 3 test "no test file named still gives a Key Files bullet".
5. Comments that are not the engine's (a human writes after the engine's last comment with the same marker): the engine's dedupe reads only its own last comment — Task 4 test "a human comment between does not unblock a repeat".

---

### Task 1: The install step's last 20 lines reach `bases.json`

**Files:**
- Modify: `plugin/bin/lib/engine/test-step.js` (`installFirst`'s `result.outcome === 'failed'` branch)
- Modify: `plugin/bin/lib/engine/base-state.js` (`runBaseAt`, `enterFailing`, `retryFailing`)
- Test: `tests/bin-lib/engine/base-state.test.js` (and `tests/bin-lib/engine/test-step.test.js` if it pins installFirst's result shape)

**Interfaces:**
- Produces: `installFirst`'s failed result gains `installTail: string[]` (the install output's last 20 non-empty trimmed lines, raw). `runBaseAt`'s install-failure result gains `installTail: string[]` (each line through `ctx.scrub` when given, then `files.collapse(line, 300)`; `[]` for every other outcome). The failing entry gains `installTail` (`[]` for a tests failure), written by `enterFailing` and refreshed by `retryFailing` on every failed run. It is not part of `verdictKey`. Task 1 also exports base-state's `factLines(then, now) -> string[]` (unchanged), for Task 3.

- [ ] **Step 1: Write the failing tests** in base-state.test.js: "an install failure keeps the install's last 20 lines" — a fake `runInstallCommand` answering `{ outcome: 'failed', code: 1, output: 25 numbered lines }`, then `runBaseAt` returns `failure: 'install'`, `tests: []`, `installTail` equal to lines 6..25; and "the verdict key ignores installTail" — `verdictKey('install', [])` is the same for two runs whose tails differ, so `retryFailing` answers `'same'` and the stored `installTail` is the second run's.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/base-state.test.js` — Expected: FAIL (installTail undefined).
- [ ] **Step 3: Implement** the three changes above. `retryFailing`'s `stamped` takes `installTail: r.installTail`; `enterFailing` takes an `installTail = []` argument, and run-item.js's `testPhase` passes the run's `installTail` where it now passes `failure`, `tests` (its fresh `runBaseAt` result, else `[]`).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/base-state.test.js tests/bin-lib/engine/test-step.test.js tests/bin-lib/engine/run-item.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add` the named files; message `Keep the install step's last 20 lines in bases.json — #7001`.

### Task 2: `parseBaseFailedMarker`

**Files:**
- Modify: `plugin/bin/lib/engine/base-failed-marker.js`
- Test: `tests/bin-lib/engine/base-failed-marker.test.js`

**Interfaces:**
- Produces: `parseBaseFailedMarker(line: string) -> { repoName, sha, changed } | null` — null for anything `MARKER_RE` refuses (trimmed line, CRLF-tolerant as `hasBaseFailedMarker` is). Built from `MARKER_RE` with capture groups, so the reader and the writer cannot drift.

- [ ] **Step 1: Write the failing test** "parseBaseFailedMarker reads what markerLine writes, for all three values": for each of `CHANGED_VALUES`, `parseBaseFailedMarker(markerLine('claude-tweaks', 'a0f99e6123', v))` deep-equals `{ repoName: 'claude-tweaks', sha: 'a0f99e6', changed: v }`, and `hasBaseFailedMarker` of that line is true; `parseBaseFailedMarker('<!-- engine-base-failed x a0f99e6 later -->')` and `parseBaseFailedMarker('text')` are null.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/base-failed-marker.test.js` — Expected: FAIL (not a function).
- [ ] **Step 3: Implement** and export it.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `Read the failing-base marker's fields — #7001`.

### Task 3: The issue's title, body and comments (pure rendering)

**Files:**
- Create: `plugin/bin/lib/engine/base-issue.js` (rendering half)
- Test: `tests/bin-lib/engine/base-issue.test.js`

**Interfaces:**
- Consumes: base-state's `failingCount`, `testIdOf`, `verdictKey` and the failing entry's fields; Task 1's `installTail`; `markerLine`.
- Produces (all pure, exported):
  - `formOf(failing) -> 'main'|'machine'|'cannot-tell'` — base-state's rule: no `lastPassed` reads as `cannot-tell`, else `failing.changed`.
  - `issueTitle(failing) -> string`
  - `issueBody(failing, { repoName, number|null, held, pulls|null, scrub }) -> string` — `pulls` is `{ numbers: number[], more: number, count: number }` or null (the fallback sentence); `number` null renders the pre-number dispatch line (below).
  - `DISPATCH_PENDING` — the exact pre-number line text, and `withNumber(body, n) -> string` replacing it with the numbered form.
  - `commentText(kind, failing, { repoName, held, scrub, claimed }) -> string` and `commentMarker(repoName, kind, failing) -> string`; key hash = the first 12 hex chars of sha256 of `verdictKey(failing.failure, failing.tests) + '|' + formOf(failing)`.
  - `listLines(failing, scrub) -> string[]` — tests: at most 10 lines, each `testIdOf`-trimmed source line scrubbed and redacted, then `... {n} more`; install: `installTail` scrubbed and redacted (at most 20).

Exact copy (from the record; `{n}` is `failingCount(failing.tests)`, `{sha7}` the first 7 of the sha, `{held}` the item count passed in):

- Titles — main: `Main fails in the engine: {n} tests under the test sandbox` / install `Main fails in the engine: the install step`; machine: `The engine's machine changed: {n} tests fail there at main and at the last base that passed` / install `The engine's machine changed: the install step fails there at main and at the last base that passed`; cannot-tell with no `lastPassed`: `Main fails on the engine's machine: {n} tests, and no base has passed there yet` / install `Main fails on the engine's machine: the install step, and no base has passed there yet`; cannot-tell with a `lastPassed` that could not be run again (a gap in the record, settled here): `Main fails on the engine's machine: {n} tests, and the last base that passed there could not be run again` / the install variant likewise.
- Body order (every form): the "What you can do" lead (the drawn paragraph for the form; the install forms' first line is `Main changed: the install step fails.` or `The machine changed, not main: the install step fails.` followed by the same lead), blank line, `## Current State` with the form's paragraph, then `Failing, with the first line of each failure:` (install: `The install step's last lines:`) and `listLines` indented two spaces, then `### Key Files` with one bullet per distinct failing test file (the leading path token of each `testIdOf` id ending in `.test.js`, `.test.mjs`, `.test.cjs`, `.spec.js` or `.js`), else the single bullet `- none named by the failing output`, then `{held} items of this repository wait for this. No question was asked.` (`1 item … waits` for one); `## Deliverables` holding `- [ ] Make the failing tests pass on the engine's machine at main`; `## Acceptance Criteria` holding the Done-when line(s); `## Release Note` holding `No user-visible change: the engine's test setup is repaired`; the marker last.
- Current State paragraphs — main: `Main at {sha7} fails {n} tests on the engine's machine that pass in the "engine sandbox" check. The last base that passed there, {lp7}, still passes, so the cause is among the {count} pull requests merged between them: #a, #b.` (more than 20: the first 20 then `and {more} more`; `pulls` null or `count` 0: ends `still passes, so the cause is in a change merged between them.`); machine: `Main at {sha7} fails {n} tests on the engine's machine. The last base that passed there, {lp7}, fails the same {n} now, so the machine changed.` then `Differs from the last pass, on {day}: git 2.47.1 → 2.48.0, the system 27.2 → 27.3` (facts joined by commas; base-state's `factLines` wording — export it rather than copy it); cannot-tell: `Main at {sha7} fails {n} tests on the engine's machine. No base has passed there yet, so the engine cannot tell whether main or the machine changed.` (with a `lastPassed` that could not run: `The last base that passed there, {lp7}, could not be run again, so the engine cannot tell whether main or the machine changed.`). Install forms say `fails its install step` in place of `fails {n} tests`. Machine sub-cases (Planning Decisions): `lastPassedRun.same === false` → `…, {lp7}, fails {m} now, so the machine changed.` (`{m}` = `lastPassedRun.tests`); `lastPassed === base` → `Main at {sha7} passed on the engine's machine on {day} and fails now, so the machine changed.`
- The "What you can do" leads are the record's drawn blocks verbatim (main: 4 lines from `Main changed. What you can do:`; machine: the two-bullet block; cannot-tell: the two-bullet block plus the dispatch line). The dispatch sentence is ``/claude-tweaks:dispatch #{number}` builds it at once, also in a session on an older release.`` in every form (main: at the end of its lead; machine: as its own line after the bullets, so every form keeps it); before the number exists it reads `DISPATCH_PENDING` = ``/claude-tweaks:dispatch` with this issue's number builds it at once, also in a session on an older release.``.
- Done-when — main: `Done when: these {n} tests pass on the engine's machine at main. A session cannot run that machine: it works from the failures above.` (the sentence about the fix pull request is not written by this part); machine and cannot-tell: `Done when: a base passes on the engine's machine, after the machine is repaired or after a change to these tests or to the refused-suites file has merged.`.
- Comment first lines — record's Deliverable 1 verbatim: `changed` with a new set: `The base {sha7} fails other tests now: {n} tests ({verdict}).` + listLines (install: `The base {sha7} fails other tests now: the install step ({verdict}).`); `changed` with the same set: `The engine now reads this as: {verdict}.` where `{verdict}` is `main changed` / `the machine changed` / `the engine cannot tell whether main or the machine changed`; `reopened`: `The fix merged and main at {sha7} still fails the same {n} tests on the engine's machine. This issue is open again and ready is off.` + listLines, and when `claimed` the second sentence is `A session holds a claim on this issue, so the engine leaves its state to that session and you.` (Planning Decisions, the spec's first line); `passed`: `Main at {sha7} passes on the engine's machine. The engine goes on with the {held} items of this repository.`, plus `A session holds a claim on this issue, so the engine leaves its state to that session and you.` when `claimed`; `still-failing` (hand-closed): `Main at {sha7} still fails these tests on the engine's machine. This issue was closed by hand, so the engine leaves it closed.`. Every comment ends with its `commentMarker` line.
- The body is cut to 65,536 characters by shortening the failing list and the Key Files bullets (never the sections or the marker).

- [ ] **Step 1: Write the failing tests** in base-issue.test.js:
  - "the main body carries walk 4b's lines in order" — fixture: base `a0f99e6…`, lastPassed `f3c2d10…`, 11 failing lines (first `not ok 1 - tests/bin-lib/run-liveness.test.js › a live pid reads as live        ps: operation not permitted`), held 7, pulls `{ numbers: [6930, 6933, 6941, 6944], more: 0, count: 4 }`, number 6990: assert the title equals `Main fails in the engine: 11 tests under the test sandbox`, the body contains each drawn line in order (indexOf strictly increasing), contains `  ... 10 more`, does not contain `The engine runs these tests`, and its last line is `<!-- engine-base-failed claude-tweaks a0f99e6 main -->`.
  - "every form passes shapeGate" — the six forms × {number null, number set}: `shapeGate(body)` deep-equals `{ ok: true, missing: [] }`; every body contains `/claude-tweaks:dispatch` and `### Key Files`.
  - "the machine and cannot-tell bodies" — the exact Current State paragraphs above, both machine sub-cases, the marker ending `machine` / `cannot-tell`, and the facts line `git 2.47.1 → 2.48.0, the system 27.2 → 27.3`.
  - "the install forms" — first line `Main changed: the install step fails.`, the titles above, the list is the last 20 `installTail` lines.
  - "the pull request sentence falls back" — pulls null and count 0 both give `still passes, so the cause is in a change merged between them.`; 23 numbers give 20 then `and 3 more`.
  - Review Focus 1, 2, 4 tests named there (a 5,000-line set fits under 65,536 and keeps the marker last and shapeGate ok; a line with the home directory and `ghp_` + 36 alnum shows `~` and no token; the no-test-file line gives `- none named by the failing output`).
  - "comments carry their first line and marker" — each kind's first line verbatim, the marker last, and the key hash equal for the same set and verdict, different when either changes.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/base-issue.test.js` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the rendering functions. Scrub through `pathScrubber(dir)` (the caller passes `scrub`), then `redactOrWithhold(line).text` per line.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `Render the failing-base issue and its comments — #7001`.

### Task 4: Filing, the decision table and the claim rule

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/base-issue.js` (GitHub half)
- Modify: `tests/ready-gate-callers-conformance.test.js` (a `READY_PATH_ROSTER` row: `'plugin/bin/lib/engine/base-issue.js': 'not a ready path: removes the label from a failing-base issue it reopens'`, if base-issue.js holds `LABELS.READY`)
- Test: `tests/bin-lib/engine/base-issue.test.js`

**Interfaces:**
- Consumes: Task 2's `parseBaseFailedMarker`; Task 3's renderers; `period.fileIssue(github, slug, { title, body, labels })` (throws `GithubError` on refusal); `pulls.must`, `pulls.viewerLogin`, `pulls.engineMatcher`, `pulls.comments`, `pulls.postComment`, `pulls.reopenIssue`, `pulls.removeLabel`, `pulls.closingPull`; `claim.readClaim`, `claim.IN_PROGRESS_LABEL`.
- Produces:
  - `onFailing(ctx, { repo, failing, held, record, say }) -> Promise<void>`, `onRetried(…same…)`, `onPassed(…same…)` — `ctx` is base-state's ctx (`dir, github, now`); `record(patch)` writes `{ issue?, filedTests?, filedChanged? }` into the repository's failing entry (Task 5 supplies it); `say(line)` prints.
  - `pullsBetween(github, slug, from, to) -> { numbers, more, count } | null` — `compare two commits` on `repos/{slug}/compare/{from}...{to}`; null when the call fails, `status !== 'ahead'`, or `total_commits > commits.length`; else for each commit `find the pull request of a commit` (`repos/{slug}/commits/{sha}/pulls`), keeping the pull whose `merge_commit_sha` is that commit, distinct, in compare order; any failed lookup → null.

Behaviour (record's decision table and deliverables):
- Read-back: `list issues` on `repos/{slug}/issues?state=open&creator={login}&per_page=100` (paginated, `-q '.[]'`, as period.js's `markedIssue`), the first non-PR issue with a body line `parseBaseFailedMarker` reads whose `repoName` is the repository's name.
- Filing (no open issue found, and `failing.issue` unset or naming a closed issue whose set differs): `fileIssue` with labels `['size:low', 'type:bug']` and the body rendered with `number: null`; `record({ issue: n, filedTests: key, filedChanged: formOf(failing) })` at once; then `edit the body of an issue` (`PATCH repos/{slug}/issues/{n}`, `-f body=…`) to `withNumber(body, n)`. A read-back hit whose body still holds `DISPATCH_PENDING` gets that edit, and is recorded, instead of a new filing. A refused filing is tried again after a read-back, first without `type:bug`, then without both labels; a success prints `{repo}: the failing-base issue #{n} is filed without the label {label}, which GitHub refused` once per refused label.
- State read: `read an issue` on `repos/{slug}/issues/{n}` gives `state` and label names.
- onFailing / onRetried with an issue: open + same set + same verdict (`filedTests` equals the key and `filedChanged` equals `formOf(failing)`) → nothing; open + set or verdict changed → `changed` comment, `record({ filedTests: key, filedChanged: formOf(failing) })`; closed + same set + `closingPull` answers a number → `reopened` comment, then (claim allowing) reopen and remove `ready`; closed + same set + no closing pull → `still-failing` comment only; closed + other set → file a new issue. onRetried with no `failing.issue` runs the filing path (a filing that failed earlier is retried every hour).
- onPassed with an issue: `passed` comment (claim line when claimed), then close (`close an issue`, `PATCH … -f state=closed -f state_reason=completed`) if open and the claim allows. No issue: nothing.
- Dedupe: before every post, `pulls.comments` and `engineMatcher`; the engine's own last comment ending in the same `commentMarker` line skips the post (the state change still runs).

- [ ] **Step 1: Write the failing tests** with a fake `github` that serves the endpoints above from an in-memory issue table and records every `api(args, call)` (shape: read `tests/bin-lib/engine/engine-world.js`'s `makeGithub` and reuse it if it serves these routes; else a local fake with the same `api` result shape, `login()` and `engineMatcher`), and a `readClaim` seam (base-issue takes `ctx.readClaim` when given, else `claim.readClaim`). Tests, each asserting the full call log:
  - "filing twice with a crash before failing.issue is written gives one issue" (record throws on its first call; second onFailing finds it by read-back, edits the pending dispatch line, files nothing).
  - "an open issue and a new set give one comment and no new issue; the same set again gives nothing".
  - "a verdict change with the same set gives one comment and no edit".
  - "a closed issue, same set, after a merge: reopened, comment holds the new output, ready removed" and "… with a foreign claim: comment only, still closed, labels unchanged".
  - "a base that passes: one comment and closed" and "… with a foreign claim: one comment naming the claim, still open".
  - "hand-closed, same set: one still-failing comment, twice gives one; no reopen, no filing".
  - "closed, other set: a new issue".
  - "unreadable claim with bot:in-progress: comment only"; "unreadable without it: acts"; "own and absent: act".
  - "a refused type:bug files without it and prints the line".
  - "pullsBetween: ahead lists distinct merged pulls; diverged, truncated or a failed read give null".
  - "no call adds ready, auto:build or auto:merge" — over every test's call log, no `labels[]=ready|auto:build|auto:merge` and no `add a label` call.
  - "a GitHub failure prints one line and throws nothing".
  - "a refused comment stops the action: no reopen, no close, no label change, nothing recorded" (the fake answers the comment POST with a failure).
  - Review Focus 3 and 5 tests.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/base-issue.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the entry points and `pullsBetween` (the PR list is read only at filing, for the main form).

  Proof(auth): the hub token's six permissions already hold every call this part makes. Each call name is a string literal at its call site and an existing key of `CALL_PERMISSIONS` (claim.js: `list issues`, `read an issue`, `file an issue`, `edit the body of an issue`, `comment on an issue`, `read the comments of an issue`, `close an issue`, `reopen an issue`, `remove a label`, `compare two commits`, `find the pull request of a commit`, `read the history of an issue`). No row is added, so `tests/bin-lib/engine/call-permissions.test.js` and `tests/engine-identity-proof.test.js` stay green unchanged, and Task 4's test asserts the fake saw no label add of `ready`, `auto:build` or `auto:merge`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/base-issue.test.js tests/bin-lib/engine/call-permissions.test.js tests/ready-gate-callers-conformance.test.js tests/bin-lib/engine/grant-reads.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `File and follow the failing-base issue — #7001`.

### Task 5: base-state calls the issue, and the block shows it

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/base-state.js`
- Test: `tests/bin-lib/engine/base-state.test.js`, `tests/bin-lib/engine/status.test.js`

**Interfaces:**
- Consumes: Task 4's `onFailing`, `onRetried`, `onPassed`.
- Produces: `recordIssue(dir, repo, patch, { say }) -> boolean` (sets `issue`/`filedTests`/`filedChanged` on the failing entry when one exists; false otherwise); `failingBlock` prints the issue line when `failing.issue` is an integer. Calls: `enterFailing` → `onFailing` after `recordFailing` and before `sayBlock` (so the first block shows the issue); `retryFailing` → `onFailing` when `settle` returns `'changed'`, `onRetried` when it returns `'same'` or on the plain same-verdict path, nothing for `'interrupted'` or `'unrunnable'`; `onPassed(failing)` after `recordPass` and before `clearFailing` (a crash between leaves the state failing, and the next pass repeats an idempotent close). `held` is `itemsHeld(ctx.dir, repo)`.

Issue line copy (record ACs; `#N` is `failing.issue`):
- main form: a new third line ``  issue #N is filed · add `ready` and the grant, and the session lane builds the fix at its next pull`` between the detection's second and third lines;
- machine form: the detection's third line (the `differs from…` or `no recorded fact differs…` line) gains `issue #N is filed · ` after its two-space indent;
- cannot-tell form: ``  issue #N is filed · add `ready` and the grant, or repair the machine`` after the second line.

- [ ] **Step 1: Write the failing tests**: base-state.test.js — the three issue-line placements (exact arrays, extending the AC9.1/AC10.1 fixtures with `issue: 6990` / `6991` / `6992`); `enterFailing` calls onFailing once and its printed block holds the issue line; `retryFailing` routes `'same'` to onRetried, a changed set to onFailing, a pass to onPassed before the failing entry is cleared, and an interrupted run to none (stub the three through a seam such as `ctx.baseIssue`). status.test.js — "a failing state with an issue prints the issue line" through `engine status` with `failingEntry({ issue: 6990 })`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/base-state.test.js tests/bin-lib/engine/status.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/base-state.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/run-item.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Call the failing-base issue from the base state and show it — #7001`.

### Task 6: engine-files.md and the whole engine suite

**Files:**
- Modify: `docs/engine-files.md` — in the `bases.json` row, add `installTail`, `issue` (the failing-base issue's number), `filedTests` (the verdict key it was filed or last commented for) and `filedChanged` (the verdict it was filed or last commented for) to the failing-state field list; beside the other engine markers, the issue marker `<!-- engine-base-failed {repo} {sha7} {main|machine|cannot-tell} -->` and the comment marker `<!-- engine-base-comment {repo} {kind} {key hash} -->` with the `base-issue.js` writer.
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

- [ ] **Step 1: Run** `node --test tests/bin-lib/engine/engine-files-doc.test.js` after the doc edit — Expected: PASS (add an assertion there only if the file already pins each `bases.json` field or marker by name).
- [ ] **Step 2: Run** `npm test -- tests/bin-lib/engine` and `node --test tests/ready-gate-callers-conformance.test.js tests/engine-identity-proof.test.js` — Expected: every test passes.
- [ ] **Step 3: Commit** — `Document the failing-base issue's keys and markers — #7001`.
