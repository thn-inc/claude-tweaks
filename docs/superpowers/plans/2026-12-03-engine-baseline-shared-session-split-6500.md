# Engine Baseline: Split Shared Sessions by Working Folder — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `tools/engine-baseline.js` counts the record runs built in shared `/dispatch` sessions. It splits a session's tokens between its runs by each transcript entry's `cwd`, instead of leaving every such run out as `shared-session`.

**Architecture:** `readUsage` gets an opt-in `keepCwd` option, so each row carries its line's `cwd`. In `baseline.js`, `selection` now groups the run directories by session: a record run in a shared session is kept unless it cannot be split. `computeBaseline` reads each session's transcripts once, attributes every usage row to the run whose worktree holds its `cwd` (the deepest one wins), and pools the rest. Each record is written with its attributed tokens, the session's unattributed pool, the number of runs the pool is shared by, and three point fields.

**Tech Stack:** Node 18+, CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-03T041245-record-6500/work/6500-spec.md` (record #6500)

Scope keywords: shared-session, served that run alone, holdsOtherWork, selectRuns, readUsage, validateBaseline, baselineOf

## Global Constraints

- "Keep the module free of process starts." (spec, Technical Approach): `baseline.js` requires nothing that loads `child_process`. `headless-worker-launch` says: "`tests/bin-lib/engine/spawn-scan.test.js` reads only the required module's own text for a `child_process` load, so a module that starts processes two requires away passes it. Walk the module's own requires before adding it." Add no new require except `../timing/transcript` (already required) and `../shared-primitives` (already required).
- "A session is read once, not once per run." (spec, Technical Approach): cache the session's read rows per `sessionId` inside one `computeBaseline` call.
- "`readUsage` … extend the read (or add a sibling reader there) so each usage entry keeps its `cwd` … (additive; other callers unchanged)": `cwd` appears on rows only when the caller passes `keepCwd: true`.
- "`isPathContained` with `orEqual`" decides containment. `bin-source-scan-conformance` says: "Passing a stored path that may be relative (a field read from an events file or a JSON record) to `isPathContained` | `isAncestorOrSelf` calls `path.relative`, which resolves a relative argument against `process.cwd()`, so the verdict depends on where the process runs. Refuse a non-absolute path before the call (`path.isAbsolute`), counting it on the fail-closed side. A test of that refusal discriminates only when its relative fixture is relative to `process.cwd()` and points inside the root, so the unguarded call would answer contained". A relative or non-string `cwd`, or a relative worktree, is never passed to `isPathContained`. Such an entry is unattributed, and such a worktree attributes nothing.
- `transcript-payload-verification` says: "`mergeUsage` … `readUsage`, `context-gauge.js`, the cost report and review replay all fold through it, so a new reader calls it rather than re-deriving the max." Keep the per-`message.id` max inside `readUsage`. `cwd` is taken from the line that creates the id's first row. A probe on 2026-12-03 over two real drain sessions (75 transcript files, 5,485 assistant lines) found every line carrying a string `cwd` and no `message.id` whose lines had two different values.
- `windows-checkout-test-parity` says: "Running a `/`-only regex over a path a transcript recorded natively, or stripping a worktree prefix from it with `startsWith(worktree)` | A win32 transcript records `Read` paths with `\`". Containment goes only through `isPathContained`, never `startsWith`.
- Public repository: no local path, account or person name in the PR, in comments or in committed fixtures. Fixtures use `scratchDir` paths.
- `validateBaseline` keeps `v: 1`. The new `RULE` makes every earlier `baseline.json` invalid ("that is wanted", spec Gotchas).

## Rulings on what the spec leaves open (logged on #6500 as was / now / why)

1. **A session's runs** (`members`) are the session's *record runs*: every directory, archived or live, whose name builds a record per `recordsOfRunName` (`-record-N`, `-record-N-standalone`, `-spec-A-B…`) and whose run-state names the `sessionId` the record's transcript is read from (as `sessionId` or `owner.sessionId`). Only their worktrees attribute entries, and the pool is shared equally among them, including members that are not counted themselves (a spec run, a member with no worktree). Every other directory naming the session — `dispatch-standalone`, `tidy-standalone`, `release-standalone` — is the session's own work, like the drain's main-checkout work: its entries are unattributed and it takes no share. (Plan review: the spec's Technical Approach says "Build, per shared session, the set of its record runs' worktrees once".)
2. **The split applies only to a session of two or more members.** For a session of one record run, `no-worktree` and `nothing-attributed` do not apply: the run is counted whole (AC6.1). Its attributed tokens and its unattributed pool are listed separately, with `sessionRuns: 1`. That includes a session whose other directories are only standalone skill runs (a drain of one record), which the old rule left out.
3. **Ad-hoc directories:** the #6488 rule is generalized and kept as one `shared-session` case. An ad-hoc directory naming the session leaves the session's record runs out when its events record a `commit` from a folder under none of the members' worktrees, or when its `events.jsonl` is there and cannot be read. Such a commit is work belonging to no record run, and its entries cannot be told apart from the drain's own work. A commit under any member's worktree is no longer other work. Real archive, 2026-12-03: 70 of 208 sessions that ran two or more record runs have such a commit.
4. **Work in two transcripts:** the session's record runs are left out as `shared-session` when any member's `sessionId` and `owner.sessionId` differ: that member's work is in another session's transcript, so the session cannot be split from this one. A record run whose own second id is named by any other directory also stays `shared-session`. The real archive has 0 runs whose two ids differ.
5. **Nested and duplicate worktrees:** an entry goes to the member whose worktree is the deepest one containing its `cwd`. When two members hold that same deepest worktree, the entry is unattributed.
6. **Check order** (the first reason recorded wins): `no-session` → `shared-session` (rule 4, then rule 3) → `no-worktree` → `no-pr` → `unreadable-manifest` / `driver-lane`; after reading the transcript, `unreadable-transcript` → `nothing-attributed` (two or more members) or `no-usage` (one member).

## Check B classification (no change)

These are scope-keyword hits outside the plan; each was read and needs no change:
- `readUsage` callers. Their rows are unchanged because `keepCwd` is opt-in: `plugin/bin/lib/driver/{lens-workers,worker}.js`, `plugin/bin/review-lens-workers.js`, `plugin/bin/lib/run-manifest/{cost,roles}.js`, `plugin/bin/lib/timing/{context-gauge,run-timing,turn-class}.js`, and their tests (`tests/bin-lib/driver/lens-workers.test.js`, `tests/bin-lib/run-manifest/{cost,roles}.test.js`, `tests/bin-lib/timing/{at-close,run-timing}.test.js`, `tests/helpers/close-timing.js`, `tests/bin-lib/reconcile/archive-merged.test.js`), `docs/plugin-structure.md` and `docs/reference/dispatch-cost-baseline.md`.
- `validateBaseline` readers: `plugin/bin/lib/engine/report.js` and `period.js` read only top-level fields (see Task 2's consumers line).
- Matches on the name `selectRuns` in `tools/review-replay*.js` refer to an unrelated function of that name in `tools/review-replay/archive.js`.
- `tests/hooks-dispatcher.test.js` uses the string `'shared-session'` as a session-id constant, unrelated.
- Older plans (`docs/superpowers/plans/2026-11-22-…`, `2026-12-01-engine-report.md`, `2026-12-02-engine-baseline-adhoc-runs-6488.md`) are historical records.

## Review Focus

1. A transcript `cwd` relative to `process.cwd()` that points inside a run's worktree must be unattributed, not attributed (Task 2 test `a relative cwd is unattributed`).
2. A run whose worktree lies inside another run's worktree gets its entries, and the outer run does not (Task 2 test `the deepest worktree wins`).
3. Two runs of a session holding the same worktree: neither gets that worktree's entries (Task 2 test `a worktree held by two runs attributes to neither`).
4. A live (in-flight) run of the same session takes a share of the pool (Task 2 test `a live run of the session takes a share`).
5. An ad-hoc commit in another member's worktree no longer leaves the session out (Task 2 test `an ad-hoc commit under another run's worktree of the session is not other work`). Entries under a `tidy-standalone` directory's worktree in that session are unattributed, and that directory takes no share (Task 2 test `a standalone skill run of the session takes no share and attributes nothing`).

---

### Task 1: `readUsage` keeps each row's `cwd` when asked

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/timing/transcript.js` (`readUsage`, its header comment)
- Test: `tests/bin-lib/timing/transcript.test.js`

**Interfaces:**
- Produces: `readUsage(filePath, { fsImpl?, worktree?, signal?, keepCwd? })`. With `keepCwd: true`, every row gains `cwd: string | null`: the line's `cwd` when it is a non-empty string, else `null`. Without it, rows are unchanged (no `cwd` key).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/timing/transcript.test.js`:
  - `readUsage with keepCwd gives each row its line's cwd`. A transcript of one user line (`cwd: '/a'`), two assistant lines with the same `message.id` (both `cwd: '/a/wt'`), and one assistant line with no `cwd`. Assert `rows.map(r => r.cwd)` deep-equals `['/a', '/a/wt', '/a/wt', null]`, and that the first assistant row's `outputTokens` is the max of the two lines.
  - `readUsage without keepCwd adds no cwd key`. The same file read with no option: `rows.every(r => !('cwd' in r))`.
- [ ] **Step 2: Run it to verify it fails**
  Run: `node --test --test-name-pattern="keepCwd" tests/bin-lib/timing/transcript.test.js`
  Expected: FAIL (the rows have no `cwd`)
- [ ] **Step 3: Implement.** In `readUsage`'s row construction, when `keepCwd` is true set `row.cwd = typeof entry.cwd === 'string' && entry.cwd ? entry.cwd : null`. Document the option in the function's header comment.
- [ ] **Step 4: Run the file to verify it passes**
  Run: `node --test tests/bin-lib/timing/transcript.test.js`
  Expected: PASS
- [ ] **Step 5: Commit** `git add` both files, then commit: `Keep each usage row's cwd on request — readUsage keepCwd for the engine baseline (#6500)`

### Task 2: The baseline splits a shared session between its runs

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/baseline.js` (`selection`, `holdsOtherWork`, `computeBaseline`, `recordErrors`, `validateBaseline`; a new pure `attribute`)
- Modify: `tests/bin-lib/engine/baseline.test.js` (new cases, and the existing ones below rewritten)
- Modify: `tests/bin-lib/engine/report.test.js` (`baselineOf` builds records of the new shape)
- Waived `tools/engine-baseline.js`: read only; it calls `computeBaseline` and writes the object it returns, so the new fields reach `baseline.json` with no change. Step 4's whole-file run of `baseline.test.js` covers it through `run(argv, deps)`.

**Consumers (consumer-enumeration check):** `selectRuns` is used only by `baseline.test.js` (pick-one: it keeps its `{ runId, record, sessionId, pr }` shape, so `selection`'s richer `kept` entries are mapped back to those four fields). `baseline.json` records are read by `report.js` (`readJson(…, validateBaseline)`, then top-level `median`, `records.length`, `date`, `rule`, `weights` and `thin` only: list-all over records only through `validateBaseline`) and built by `report.test.js`'s `baselineOf`. Both are covered here.

**Interfaces:**
- Consumes: `readUsage(path, { keepCwd: true })` from Task 1.
- Produces:
  - `attribute(rows, runs) -> { byRun: Map<runId, tokens>, unattributed: tokens }`. `rows` are `{ cwd, model, inputTokens, outputTokens, cacheCreate, cacheRead, role }` rows. `runs` is `[{ runId, worktree: string|null }]`. `tokens` is the `tokensOf` shape `{ [modelKey]: { input, output, cacheWrite, cacheRead } }`. Export it.
  - The `baseline.json` record shape: `{ record, pr, mergedAt, runId, sessionId, tokens, unattributedTokens, sessionRuns, attributedPoints, unattributedPoints, points, unweighted }`.
    - `tokens`: the run's attributed tokens.
    - `unattributedTokens`: the session's whole pool.
    - `sessionRuns`: the number of runs the pool is shared by, an integer of 1 or more.
    - `attributedPoints = pointsOf(tokens, weights)`.
    - `unattributedPoints = pointsOf(unattributedTokens, weights) / sessionRuns`.
    - `points = attributedPoints + unattributedPoints`.
    - `unweighted`: every key of `tokens` or `unattributedTokens` that is not weighted, sorted.
  - New skip reasons `no-worktree` and `nothing-attributed`.

- [ ] **Step 1: Write the failing tests** in `baseline.test.js`. Fixture runs carry `extra: { worktreeAtClose: wt(n) }`, and transcript lines carry a top-level `cwd` (extend `line` with an optional `cwd`). Tests:
  - `AC1.1: a session of two record runs yields one record per run, each with its own worktree's tokens and an equal share of the rest`. Session `drain`, runs 5 and 6. Lines: one under `wt(5)`, one under `path.join(wt(6), 'plugin')`, one in the main checkout. Assert each record's `tokens` holds only its own line, both records' `unattributedTokens` deep-equal the main-checkout line, `sessionRuns === 2`, `points === attributedPoints + unattributedPoints`, and `unattributedPoints` is half the pool's points.
  - `AC2.1: subagent transcripts are attributed by their entries' cwd` and `AC2.2: a subagent whose entries span two runs' worktrees splits per entry`: one `agent-x.jsonl` with one line under each worktree.
  - `AC3.1: runs whose entries interleave in time are attributed by folder, not by time`: lines alternate between `wt(5)` and `wt(6)` with increasing timestamps.
  - `AC4.1: a cwd that only shares a name prefix with a worktree is not attributed to it`: runs with worktrees `…/dispatch-record-56` and `…/dispatch-record-5602`, and a line under `-5602` goes to record 5602 only.
  - `AC5.1: a run of a shared session with no worktree is left out as no-worktree` and `AC5.2: a run of a shared session with no entry in its worktree is left out as nothing-attributed`. Assert `skipped` holds the reason, and that the other run still counts with `sessionRuns === 2`.
  - `AC6.1: a session that served one run alone gives the same points as before`. Reuse `addQualifying` (no worktree, no `cwd`): `points === 1.35`, `tokens` deep-equals `{}`, `unattributedTokens` holds the opus line, and `sessionRuns === 1`. A second variant has a worktree and one line inside it plus one outside: same total points, split across the two fields.
  - `AC7.1: on the real shape (archived runs with worktreeAtClose, a drain of two runs, main and subagent transcripts, ad-hoc directories) the tool writes a baseline.json with a non-null median that validateBaseline accepts`: rewrite the existing `the real archive's shape …` test so records 5 and 6 are counted.
  - The five Review Focus tests by the names given there.
  - `validateBaseline rejects points that are not the sum of the attributed and unattributed points`, `… a sessionRuns below 1`, `… unattributedTokens with a bad count`, `… unweighted naming a key in neither tokens nor unattributedTokens`: added to the malformed-field table.
  Rewrite these existing tests for the new rule: `a session shared by two runs is left out` (now both are kept, by `selectRuns`); `a session that also served a run of another name is left out` (now kept, unless it is a record built in several runs); `two record runs in one session are both left out …` (now kept); `a same-session tidy, release, dispatch or record-N standalone directory still leaves the run out` (now kept: with a tidy, release or dispatch directory it is a one-member session counted whole with `sessionRuns: 1`; with `record-5-standalone` it is a two-member session, split, with `sessionRuns: 2`); `the ad-hoc 'held other work' cases` (a commit outside every member's worktree still leaves the run out; the row `commit from another worktree` changes meaning only when that worktree is a member); `a session that also serves a live run beside the archive is left out` (now kept); `every record-shaped run the selection leaves out …` (record 2's session has a spec-run member whose `sessionId` is another session, which is ruling 4: it stays `shared-session`); `subagent transcripts count with the session` (assert `tokens` plus `unattributedTokens`). In `report.test.js`, `baselineOf` gives each record `unattributedTokens: {}`, `sessionRuns: 1`, `attributedPoints: p` and `unattributedPoints: 0`.
- [ ] **Step 2: Run them to verify they fail**
  Run: `node --test --test-name-pattern="AC1.1|AC5.1|AC6.1" tests/bin-lib/engine/baseline.test.js`
  Expected: FAIL (the two-run session is left out as shared-session, and records have no `unattributedTokens`)
- [ ] **Step 3: Implement in `baseline.js`:**
  - `selection`: build `membersBySession: Map<sessionId, [{ runId, worktree, twoIds }]>` from every record-building directory (ruling 1: `recordsOfRunName(name).length > 0`), archived and live, de-duplicated by run id as today. Keep the existing all-directory id count only for ruling 4's own-second-id check. Apply ruling 6's order: a record run is left out as `shared-session` by ruling 4, then by ruling 3. Next comes `no-worktree`: two or more members, and the run's own `priorWorktree` null. Kept entries add `worktree` and `members` (`[{ runId, worktree }]`). `selectRuns` maps them back to `{ runId, record, sessionId, pr }`.
  - `holdsOtherWork(adhocDir, worktrees, fsImpl)`: a commit counts as other work unless its `dir` is absolute and contained in one of the absolute member `worktrees`.
  - `attribute`: for each assistant row with tokens, take the absolute member worktrees containing its absolute `cwd`, keep those of the greatest `path.resolve(…).length`, and give the row to that run only when exactly one run holds that worktree; otherwise it goes to `unattributed`. Key and sum tokens as `tokensOf` does (move the per-row add into a shared helper, so `tokensOf` and `attribute` use one code path).
  - `computeBaseline`: read each qualifying session's files (`[transcript, ...agentFiles(...)]`, with `keepCwd: true`) once per `sessionId`, through a `Map` cache. Then for each record run, call `attribute` against its `members`, and set the record's `sessionRuns = members.length`. Any read failure gives `unreadable-transcript` for every record of that session. In a session of two or more runs, an empty `byRun` entry gives `nothing-attributed`; with one run, both token sets empty gives `no-usage`. Write the record shape from Interfaces.
  - `recordErrors`: check `unattributedTokens` like `tokens`, `sessionRuns` as a positive integer, `attributedPoints` and `unattributedPoints` as non-negative finite numbers, `points === attributedPoints + unattributedPoints` (the error is `${at}.points must be attributedPoints plus unattributedPoints`), and `unweighted` keys from either token set (`${at}.unweighted must list keys of tokens or unattributedTokens`).
- [ ] **Step 4: Run the files to verify they pass**
  Run: `node --test tests/bin-lib/engine/baseline.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/spawn-scan.test.js`
  Expected: PASS
- [ ] **Step 5: Commit** `git add` the three files, then commit: `Split a shared session's tokens between its runs by working folder — engine baseline (#6500)`
- [ ] **Step 6: Real-input probe (orchestrator, right after this task).** Run the tool on the real archive, writing to a scratch engine folder that holds a copy of the machine's `weights.json`, with one `--config-dir` per account config folder. Independent count: over the same archive, count the record-shaped directories whose `sessionId` is named by two or more non-ad-hoc directories, and reconcile that with the `shared-session` count plus the split records. Write the output to `$PIPELINE_RUN_DIR/evidence/baseline-probe.txt` and log one `AC evidence` entry (AC10.1).

### Task 3: The counting rule says the same everywhere

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/baseline.js` (`RULE`, module header, `selection`'s comments)
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt` (the `counting rule:` line)
- Modify: `docs/engine-setup.md` (`## The baseline`: the paragraph that begins "A record counts only when its session served that run alone", and the record-listing sentence)
- Modify: `docs/journeys/set-up-the-engines-first-repository-6389.md` (the ad-hoc "Should understand" bullet and the two `shared-session` red flags)
- Modify: `docs/engine-files.md` (the `baseline.js` entry's per-record field list gains `unattributedTokens`, `sessionRuns`, `attributedPoints`, `unattributedPoints`)
- Test: `tests/bin-lib/engine/baseline.test.js`

**Interfaces:** none new.

- [ ] **Step 1: Write the failing test** `AC8.1: RULE, the report fixture and docs/engine-setup.md state the split`. Assert that the fixture's `counting rule:` line equals `RULE`, and that `RULE` and the docs' baseline section each contain `working folder`, `no-worktree`, `nothing-attributed` and `shared equally`.
- [ ] **Step 2: Run it to verify it fails**
  Run: `node --test --test-name-pattern="AC8.1" tests/bin-lib/engine/baseline.test.js`
  Expected: FAIL
- [ ] **Step 3: Write the text.** Set `RULE` to exactly:
  `The thirty most recently merged size:low records that v6's session lane built one record to a run, ordered by their pull request's merge time; tokens by kind and model from the session transcript and its subagent transcripts, the largest value per message, weighted per million tokens with weights.json; tokens of a model weights.json has no entry for are listed but add no points; the median of the records' points. A session that ran several record runs is split by working folder: each entry goes to the record run whose worktree holds its folder, and the entries under no record run's worktree are shared equally among the session's record runs; a run of such a session with no worktree is left out as no-worktree, one with no entry of its own as nothing-attributed, and all of its runs as shared-session when one of them was run from another session's transcript. A session's runs are also left out as shared-session when an ad-hoc standalone run opened in the session committed outside every record run's worktree or its events cannot be read.`
  Copy it into the fixture's `counting rule:` line. Rewrite the module header and the docs paragraph to state the same, naming the five rulings above in plain words. The docs say that `baseline.json` lists, per record, the attributed points, the share of unattributed points and their sum, which is what the median uses. Update the journey bullets to match.
- [ ] **Step 4: Run to verify it passes**
  Run: `node --test tests/bin-lib/engine/baseline.test.js tests/bin-lib/engine/report.test.js`
  Expected: PASS
- [ ] **Step 5: Commit** `git add` the six files, then commit: `State the shared-session split in the counting rule, docs and journey (#6500)`

### Task 4 (orchestrator): The count on this machine

Not a code task. After Task 3, re-run Task 2 Step 6's command. The new `RULE` means the probe output must be re-taken. Record the following in the PR body, without any path, account or person name: records counted, the median, the share of unattributed points across the counted records (`sum(unattributedPoints) / sum(points)`), and, when fewer than thirty are counted, the dominating skip reason. Also record the ad-hoc ruling's count (rule 3). This is AC10.1.

Waived AC9.1: `npm test` passing is Common Step 5's verification run and `/claude-tweaks:test`'s gate, not a test step.
Waived AC10.1: the PR-body statement is written by this orchestrator task from the probe's evidence file, not by a test.
