# Lane Readout Script Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `tools/lane-readout.js`, the maintainer script that reports the machine lane's daily coverage (`--coverage`) and, after both phases, the holding-vs-recording verdict, without writing anything.

**Architecture:** One CLI file under `tools/` with a `run(argv, deps)` seam and pure exported helpers, built in the shape of `tools/slot-waits.js`. It reads the lane's log and weights tables through `plugin/bin/lib/lane/`, the test-cost logs through `plugin/bin/lib/test-cost/log.js`, and the local transcript store directly (coverage's denominator). One in-process test file builds scratch lane homes, transcripts and cost lines.

**Tech Stack:** Node 18+ (CI runs Node 20), `node:test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T062911-spec-6865/work/6865-spec.md` (record #6865); storyboard `docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/storyboard.md` Scene 10 holds the two example outputs.

**Scope keywords:** lane-readout

## Global Constraints

- The script lives under `tools/` and is not shipped in the plugin (`plugin/` is the only payload).
- It never writes a file, never changes the lane's mode, tables or log, and starts no child process. No `fs.write*`, `fs.append*`, `fs.mkdir*`, `fs.rm*`, `child_process` anywhere in it.
- Day boundaries are UTC everywhere (log, transcripts, cost lines).
- Medians and percentiles are nearest-rank: `sorted[Math.ceil(p * n) - 1]`, median p = 0.5; an empty list gives `null` and prints `—`.
- Modules it requires, unchanged: `plugin/bin/lib/lane/log.js` (`readLines(home, { from, to })`, `RETENTION_DAYS` = 90), `plugin/bin/lib/lane/paths.js` (`laneHome`, `logDir`, `tableFile`, `machine`, `repositoryOf`), `plugin/bin/lib/lane/names.js` (`commandsOf`, `SEPARATOR`), `plugin/bin/lib/lane/table.js` (`NOT_HEAVY_DAYS` = 7), `plugin/bin/lib/test-cost/log.js` (`readLines(commonDir, { from, to })`, `RETENTION_DAYS` = 30).
- Seam: `run(argv, deps)` returns the exit code; `deps` holds `stdout`, `stderr`, `now`, `env`, `home`, `cores`, `laneHome`, `readdir`, `readFile`, `realpath` and `readCostLines`; every field defaults to the real one when absent.
- Exit codes: 0 rendered; 1 the lane's log or a transcript root unreadable for a reason other than absence; 2 usage error; 3 no verdict, or `--coverage` with no recording day.
- Governing project skill `transcript-payload-verification` (quoted): "Treat the transcript's real payloads as the reference shape — not the type declaration — when writing the parsing/handling code." and "Parse defensively (never throw on an unexpected shape) regardless of what the transcript showed". No other project skill under `.claude/skills/` names `tools/lane-readout.js`, `tools/slot-waits.js` or `tests/lane-readout.test.js`; `lock-race-test-seam` and `shell-scanner-bash-differential` name the lane's writers and `names.js`'s walker, which this plan only calls.
- Scope and edit discipline (verbatim, for every implementer): "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- Commit subjects follow `{Verb} {what} — {detail}`, no conventional prefixes; every commit body ends `refs #6865`.

## Build-time premise results (logged to decisions.md)

- **REPL-mode shell calls are virtual Bash lines.** The spec's Gotcha says REPL-mode shell commands do not appear as `Bash` tool calls. Measured: they do appear, as `tool_use` lines named `Bash` on an assistant line with `"isVirtual": true`, whose `tool_result` line carries the same `timestamp` (duration 0; 588 of 588 in one session, 5,360 of 5,360 in 7 recent transcripts). The readout skips every line with `isVirtual: true` and its header says REPL-mode sessions are outside coverage's denominator.
- **A session's plugin version.** True for 40 of 40 sampled top-level transcripts (first `claude-tweaks/<x.y.z>/` path). Most subagent transcripts (`<session>/subagents/agent-*.jsonl`) hold no such path, but their lines carry the parent's `sessionId`. So a session's version is the first such path across every line carrying that `sessionId`, top-level files read before subagent files.
- **askedAt vs tool_use timestamp** is unverified: no lane run line exists anywhere yet (the watcher, #6857, is not merged and the lane is off). The 2-second window is the named constant `MATCH_WINDOW_MS = 2000` so the first recorded call can check it.

## Decisions the spec leaves open (made here)

- A run line's day is the UTC day of its `askedAt`; a cost line's, of its `at`; a transcript call's, of its `tool_use` line's `timestamp`; an `outside-load` or `claim-held` line's, of its `at`.
- A run line's `commands` is read as an array; an entry that is an object contributes its `name`, a string itself. Compare two name lists as sorted arrays.
- A call whose `cwd` no longer exists (a reaped worktree): `repositoryOf(cwd)` answers null, so take the repository key from `repositoryOf` of the nearest existing ancestor of `cwd`, with `worktree: null` (matching then skips the worktree comparison) and `worktreeRoot = cwd` for `commandsOf`. With no existing ancestor in a repository, the call has no repository: it can still match a run line by time and names, and is otherwise placed by rule (e).
- With no session owning a matched run line, `minVersion` is null: then only sessions with no readable version are on an older build, and the not-seen line prints `(version unknown)` in place of `(<version>)`.
- A session's name is its last `customTitle` seen, else the first 8 characters of its `sessionId`.
- `fleet steps` counts non-virtual `tool_use` ids of every tool; a minute's busy actors are the transcript files holding any line timestamped in that minute.
- `started without room` and `claims held by queue pull` print `—` in the recording column (the lane holds nothing while recording).
- Not-heavy commands' call time gives a call's whole duration to each of its names; the printed name drops a leading `. · `.
- Every `Next:` sentence and the `Decide by` sentence are printed on the `days counted` line, joined with one space, as in the storyboard.
- Durations print as `<n> s` under 60 s (rounded), else `<n> min` (rounded).

## Files read, not changed

Waived plugin/bin/lib/lane/names.js: read only — Task 3 calls commandsOf.
Waived plugin/bin/lib/lane/paths.js: read only — Tasks 1, 3 and 6 call laneHome, logDir, tableFile, repositoryOf and machine.
Waived plugin/bin/lib/lane/log.js: read only — Task 1 calls readLines.
Waived plugin/bin/lib/lane/table.js: read only — Task 3 imports NOT_HEAVY_DAYS.
Waived plugin/bin/lib/test-cost/log.js: read only — Task 6 calls readLines and, in one test, appendRunLine.
Waived tools/slot-waits.js: read only — the pattern Task 1 follows for the seam and the header.
Waived tools/wait-polls.js: read only — the walk Task 2 follows.

## Review Focus

1. A transcript whose `cwd` is gone (worktree reaped after merge) — still gets a repository from its nearest existing ancestor and is judged against that repository's table (Task 3 test `reaped worktree`).
2. A transcript's last line half-written, or any line not JSON — skipped, nothing thrown, the rest of the file still read (Task 2 test `truncated line`).
3. A run line whose `waitedMs`, `wallMs` or `weight` is missing or not a number — adds nothing to any time, demand or interval figure and never yields `NaN` in output (Task 5 test `non-number figures`).
4. A `tool_use` with no `tool_result` (session killed mid-call) — not a call: no duration, not in any figure (Task 2 test `no result`).
5. A weights table that is unparseable or has `v` other than 1 — read as no rows, so the repository's unmatched calls are placed by rule (e) (Task 3 test `bad table`).

---

### Task 1: CLI skeleton, arguments, the lane's log, and phases

**Role:** integration

**Files:**
- Create: `tools/lane-readout.js`
- Create: `tests/lane-readout.test.js`

**Interfaces:**
- Produces: `USAGE` (string); `parseArgs(argv) -> { ok: true, coverage: boolean, day: string|null, byCommand: boolean, projectsDirs: string[], help: boolean } | { ok: false }`; `phases(runLines) -> { byDay: Map<string, 'recording'|'holding'|null>, recordingDays: string[], holdingDays: string[], recordingStart: string|null, lastDate: string|null }` (days sorted ascending); `readLane(deps) -> { ok: true, lines: object[] } | { ok: false, dir: string, code: string }`; `dayOf(ms) -> 'YYYY-MM-DD'`; `median(values) -> number|null`; `run(argv, deps) -> number`; `module.exports = { run, phases, ...later tasks' exports }`.
- Test helpers in `tests/lane-readout.test.js` that later tasks reuse: `laneHomeWith({ lines, tables, mode })` (writes `log/<day>.jsonl` grouped by the day of `askedAt`/`at`, `weights/` files at `tableFile(home, key)`, `mode.json`; returns the home), `call(argv, deps) -> { code, stdout, stderr }`, `runLine(overrides)` (a `v: 1`, `event: 'run'`, `ended: 'done'` line with `waitedMs: 0`, `wallMs: 60000`, `weight: 1`, `asker: 'main'`).

- [ ] **Step 1: Write the failing tests**

```js
test('AC1.1: --help prints the usage line and exits 0', () => {
  const r = call(['--help']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'usage: node tools/lane-readout.js [--coverage [--day <YYYY-MM-DD>]] [--by-command] [--projects-dir <dir>]... [--help]\n');
});
test('AC1.2, AC18.3: usage errors print the usage line on stderr and exit 2', () => {
  for (const argv of [['--nope'], ['--projects-dir'], ['--coverage', '--day'], ['--coverage', '--day', '2026-13-40'], ['--day', '2026-12-10']]) {
    const r = call(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.stderr, /^usage: node tools\/lane-readout\.js /);
    assert.equal(r.stdout, '');
  }
});
test('AC2.1: a day whose run lines all say recording is a recording day, holding likewise', () => { /* phases([...]) byDay */ });
test('AC2.2: a switch day (both modes) and a day with no run line belong to neither phase', () => {});
test('AC2.3, AC2.4: recording starts on the first recording day and the last date is that day plus 30 days', () => {
  // first recording day 2026-12-10 -> lastDate '2027-01-09', even with a later recording day after a holding day
});
test('AC18.4: --coverage with no recording day prints the no-recording line and exits 3', () => {
  // lane home with no log folder at all, and one with only holding lines
  // stdout === "no recording yet: the lane's log has no recording day.\n", code 3
});
test('AC18.2: a lane log folder unreadable for a reason other than absence exits 1', () => {
  // deps.readdir throws { code: 'EACCES' } for logDir(home); stderr names the folder and the code
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/lane-readout.test.js`
Expected: FAIL with "Cannot find module '../tools/lane-readout'"

- [ ] **Step 3: Implement**

Header comment states usage, every definition of the spec's Acceptance Criteria 2-15, the output forms, the exit codes, the REPL-mode limit (virtual Bash lines are skipped, so REPL-mode sessions are outside coverage), and the seam. `parseArgs`: `--day` must match `/^\d{4}-\d{2}-\d{2}$/` and round-trip through `Date.UTC` (so `2026-02-30` is refused); `--day` without `--coverage` is a usage error. `readLane`: `deps.readdir(logDir(home))`; ENOENT → `{ ok: true, lines: [] }`; another error → `{ ok: false }`, which `run` turns into `lane-readout: cannot read <dir> (<code>)` on stderr and exit 1; else `readLines(home, { from: dayOf(now - RETENTION_DAYS * DAY_MS), to: dayOf(now) })`. `phases` reads only `event: 'run'` lines, by the UTC day of `askedAt`; `lastDate` = `recordingStart` + 30 days. In `run`: no recording day → `--coverage` prints the no-recording line and exits 3; the verdict form prints `no verdict: 0 of 7 recording days count.` and exits 3.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/lane-readout.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tools/lane-readout.js tests/lane-readout.test.js
git commit -m "Add lane-readout CLI skeleton — usage, the lane's log, phases"
```

### Task 2: Transcript reader

**Role:** integration

**Files:**
- Modify: `tools/lane-readout.js`
- Test: `tests/lane-readout.test.js`

**Interfaces:**
- Consumes: `dayOf` (Task 1).
- Produces: `defaultRoots({ env, home, readdir }) -> string[]` (`$CLAUDE_CONFIG_DIR/projects` when set, `<home>/.claude/projects`, each `<home>/.claude-accounts/<name>/projects`); `readTranscripts(roots, deps, { explicit: boolean }) -> { ok: true, calls: Call[], sessions: Map<string, { name: string, version: string|null }>, minutes: Map<number, { tools: number, files: Set<string> }> } | { ok: false, path: string, code: string }`, where `Call = { id, sessionId, cwd, command, startMs, endMs, durMs, day }` (Bash only, non-virtual, with a result), sorted by `startMs`; `minutes` is keyed by the UTC minute's start in ms.

- [ ] **Step 1: Write the failing tests**

Transcript fixtures are hand-built `.jsonl` files under `<root>/<slug>/<session>.jsonl` and `<root>/<slug>/<session>/subagents/agent-x.jsonl`, with a `tool_use` assistant line `{ type: 'assistant', timestamp, sessionId, cwd, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }` and a `tool_result` user line `{ type: 'user', timestamp, sessionId, message: { content: [{ type: 'tool_result', tool_use_id: id }] } }`.

```js
test('AC3.1: a call lasts from its tool_use timestamp to its tool_result timestamp and falls on the tool_use day', () => {});
test('AC3.1: a tool_use id in two roots (a forked transcript) is counted once', () => {});
test('AC12.2: every non-virtual tool_use counts as a step in its UTC minute and every file with a line in that minute as a busy actor', () => {});
test('virtual Bash lines (isVirtual: true) are not calls', () => {});
test('truncated line: a half-written last line and a non-JSON line are skipped and the rest of the file is read', () => {});
test('no result: a tool_use with no tool_result is not a call', () => {});
test('session version: the first claude-tweaks/<x.y.z>/ path across a session\'s files, top-level first; a subagent file without one takes its session\'s', () => {});
test('session name: the last customTitle, else the first 8 characters of the session id', () => {});
test('Data surface: a --projects-dir that does not exist is named on stderr and skipped; an absent default root is skipped silently', () => {
  // stderr === 'lane-readout: <dir> does not exist; nothing read from it.\n'
});
test('AC18.2: a transcript root unreadable for a reason other than absence exits 1', () => {});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/lane-readout.test.js`
Expected: FAIL with "readTranscripts is not a function"

- [ ] **Step 3: Implement `defaultRoots` and `readTranscripts` in `tools/lane-readout.js`**

Walk as `tools/wait-polls.js` does: each root and each slug directory resolved with `deps.realpath` and read once; a file is a subagent file when its parent directory is named `subagents`; top-level files are read before subagent files, each list sorted. A file that vanishes between listing and read is skipped. Parse line by line with `JSON.parse` in a `try`; a `tool_use` counts at its first occurrence by id across all roots; a line with `isVirtual === true` contributes nothing. Wire it into `run` for both forms (roots = `--projects-dir` values when given, else `defaultRoots`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/lane-readout.test.js`
Expected: PASS

- [ ] **Step 5: Real-input probe and independent count**

Run against this machine's store, scratch only (never committed), and record the output in the ledger as an `ops` row:
`node -e "const r=require('./tools/lane-readout.js');const os=require('os');const d={env:process.env,home:os.homedir(),readdir:require('fs').readdirSync,readFile:require('fs').readFileSync,realpath:require('fs').realpathSync};const t=r.readTranscripts(r.defaultRoots(d),d,{explicit:false});console.log(t.ok,t.calls.length,t.sessions.size,t.calls.filter(c=>c.durMs>=30000).length)"`
Then count independently over one top-level transcript the probe read: the number of distinct non-virtual `Bash` `tool_use` ids with a result, using a one-off `node -e` that does not require the tool, and reconcile it with `readTranscripts([<that file's root>], …)` restricted to that session.

- [ ] **Step 6: Commit**

```bash
git add tools/lane-readout.js tests/lane-readout.test.js
git commit -m "Read transcripts in lane-readout — Bash calls, sessions, busy minutes"
```

### Task 3: Joining calls to the lane and placing each long call

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `tools/lane-readout.js`
- Test: `tests/lane-readout.test.js`

**Interfaces:**
- Consumes: `Call`, `sessions` (Task 2); run lines (Task 1).
- Produces: `MATCH_WINDOW_MS = 2000`, `LONG_CALL_MS = 30000`; `callContext(call, fsDeps) -> { names: string[], repo: { key: string, worktree: string|null } | null }`; `matchRuns(calls, runLines) -> Map<callId, runLine>`; `isJudged(row, tMs) -> boolean`; `compareVersions(a, b) -> -1|0|1`; `lowestRunVersion(calls, matches, sessions) -> string|null`; `place(call, lane) -> 'seen' | 'older' | 'measuring'` with `lane = { matches, sessions, minVersion, rowsFor(key) -> object }`; `coverageDay(calls, lane) -> { longMs, seenMs, olderMs, measuringMs, olderSessions: Array<{ name, ms }>, measuringNames: Set<string>, counts: boolean }` (`calls` = one day's calls; only those with `durMs >= LONG_CALL_MS` count). `rowsFor` reads the raw table file at `tableFile(home, key)` once per key through `deps.readFile` and returns its `rows` when it parses with `v: 1`, else `{}`.

- [ ] **Step 1: Write the failing tests**

```js
test('AC3.1: a 29.9 s call adds nothing to long-call time and a 30 s call adds its whole duration', () => {});
test('AC4.1, AC4.5: (a) a matched run line without the measuring mark places the call as seen', () => {});
test('AC4.2, AC4.6: (b) a matched run line with "measuring": true places it under commands still being measured', () => {});
test('AC4.3, AC4.4, AC4.7: (c) a session on a version lower than the lowest version among sessions with a lane run line, or with no readable version, places it under sessions started before the build', () => {});
test('AC4.8: (d) every command judged before the tool_use timestamp places it as seen; one judged a second after does not', () => {});
test('AC4.9: (e) a nominated, measuring or unknown command places it under commands still being measured', () => {});
test('AC4.10: a not-heavy judgement counts only within 7 days before the call; a heavy one has no age limit', () => {
  // isJudged({ state: 'not-heavy', judgedAt: t - 7d }, t) === true; t - 7d - 1 ms === false; heavy at t - 30d === true
});
test('AC4.5: rules apply in order a, b, c, d, e — a matched run line wins over an older session', () => {});
test('match: within 2 s and same repositoryKey and worktree; equal command names win over nearer askedAt; each run line matches one call', () => {});
test('reaped worktree: a call whose cwd is gone takes its repository from the nearest existing ancestor and is judged against that table', () => {});
test('bad table: an unparseable table or v: 2 reads as no rows', () => {});
test('AC5.1: a day counts at seen exactly 90% of long-call time and not at 89.99%', () => {});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/lane-readout.test.js`
Expected: FAIL with "matchRuns is not a function"

- [ ] **Step 3: Implement the join and placement**

`callContext`: `repositoryOf(cwd)`; when null, walk up `path.dirname` to the first ancestor that `deps.realpath` resolves and take `repositoryOf` of it (key only, `worktree: null`, `worktreeRoot = cwd`); `names = commandsOf(command, { cwd, worktreeRoot }).map((c) => c.name)`. `matchRuns`: calls in `startMs` order; candidates are unused `event: 'run'` lines with `|askedAt - startMs| <= MATCH_WINDOW_MS` and, when the call has a repository, equal `repositoryKey` (and equal `worktree` when the call's is not null); prefer equal sorted names, then nearest `askedAt`. `isJudged`: `heavy` with `judgedAt <= t`, or `not-heavy` with `judgedAt <= t` and `t - judgedAt <= NOT_HEAVY_DAYS * DAY_MS`. `counts`: `seenMs * 10 >= longMs * 9` and `longMs > 0` (integer comparison, no float share). `olderMs + measuringMs + seenMs === longMs` always.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/lane-readout.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tools/lane-readout.js tests/lane-readout.test.js
git commit -m "Place long calls in lane-readout — join to run lines, tables, older builds"
```

### Task 4: The coverage report

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/lane-readout.js`
- Test: `tests/lane-readout.test.js`

**Interfaces:**
- Consumes: `phases` (Task 1), `readTranscripts` (Task 2), `coverageDay`, `matchRuns`, `lowestRunVersion` (Task 3).
- Produces: `countDays(lane, calls, today) -> { perDay: Map<string, CoverageDay>, recordingCounted: string[], holdingCounted: string[] }` over the days from `recordingStart` to yesterday only — today never counts, in the rows, the totals or the verdict (Plan Review Clarifications) — (verdict form reuses it); `replayDay(runLines, recordingCounted) -> string|null`; `renderCoverage(...) -> string[]`.

- [ ] **Step 1: Write the failing tests**

```js
test('AC5.2: --coverage prints one row per day from recording start to yesterday in the storyboard\'s columns', () => {
  // header 'day         long-call time  seen by the lane  counts'
  // rows e.g. '2026-12-10          41.2 h               62%  no' and '2026-12-11          38.0 h               93%  yes'
});
test('AC5.2: --day prints that one day only', () => {});
test('AC5.3: a day with no long-call time prints 0.0 h, — and no', () => { /* '2026-12-12           0.0 h                 —  no' */ });
test('AC5.2: the seen share is rounded down, so 89.9% prints 89%', () => {});
test('AC5.4, AC5.5, AC5.6, AC5.7: the not-seen line names older sessions by most not-seen time with their version and the measuring share with distinct names', () => {
  // 'not seen on 12-12: 3.1% in 3 sessions started before the build (6.191.0): dispatch-drain-2, flow-hub-812, ct-release · 1.9% in commands still being measured (41 names)'
});
test('AC5.8: a 0.0% part is left out, and with both left out the line reads "not seen on <MM-DD>: nothing"', () => {});
test('AC5.9: the two parts\' shares add up to 100% minus the seen share on the exact figures (seenMs + olderMs + measuringMs === longMs), the printed figures being rounded', () => {});
test('AC6.1: a partial today at 100% seen is neither a row nor a counted day', () => {});
test('AC6.1, AC6.4: fewer than 7 counted recording days ends with the replay-wait line', () => {
  // 'recording days counted: 2 of 7. Next: the replay, when 7 days count. Decide by 2027-01-09 at the latest.'
});
test('AC6.2, AC6.4: 7 counted recording days name the replay day with the most lane weight asked for, the earliest on a tie', () => {
  // '... Next: the replay: node tools/lane-replay.js --day 2026-12-12 --pass today Decide by ...'
});
test('AC6.3, AC6.4: once a holding day exists the line counts holding days and names the readout', () => {
  // 'holding days counted: 1 of 7. Next: the readout, when 7 holding days count. Decide by ...'
});
test('AC17.1: 6 counted recording days print "recording days counted: 6 of 7." and the replay-wait line', () => {});
test('AC17.1: a 7th counted day prints "recording days counted: 7 of 7." and the replay command line', () => {});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/lane-readout.test.js`
Expected: FAIL (no coverage rows printed)

- [ ] **Step 3: Implement**

Row: `day.padEnd(10) + hours.padStart(16) + share.padStart(18) + '  ' + (counts ? 'yes' : 'no')`; hours `(ms / 3600000).toFixed(1) + ' h'`; share `Math.floor(seenMs * 100 / longMs) + '%'`, `—` when `longMs` is 0. Days from `recordingStart` to `dayOf(now - DAY_MS)`. The not-seen line is for the last day shown: shares `(ms * 100 / longMs).toFixed(1)`, sessions by not-seen ms descending then name, `<k>` = `measuringNames.size`. `replayDay`: the sum of `weight` (numbers only) over `event: 'run'` lines without `measuring`, by the day of `askedAt`, over counted recording days; most weight, earliest on a tie.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/lane-readout.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tools/lane-readout.js tests/lane-readout.test.js
git commit -m "Print the coverage report in lane-readout — rows, not-seen line, next step"
```

### Task 5: The verdict's conditions, equal demand and cost change

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `tools/lane-readout.js`
- Test: `tests/lane-readout.test.js`

**Interfaces:**
- Consumes: `countDays` (Task 4), `median` (Task 1).
- Produces: `doneLines(runLines, countedDays) -> object[]` (`event: 'run'` lines on counted days with `ended: 'done'`, measuring lines kept — `costChanges`' input, AC11); `heavyLines(runLines, countedDays) -> object[]` (the same without the `measuring` mark — AC9's heavy-run denominator and every time figure's input; a line whose `waitedMs` or `wallMs` is not a number stays in the heavy-run count and is left out of each time or interval figure individually); `costChanges(rec, hold) -> Array<{ name, recordingMs, holdingMs }>` (`rec`/`hold` are `doneLines` of the phase; only `perCommand` entries with a numeric `cpuMs` give figures); `firstCondition({ recording, holding, excluded: Set<string> }) -> { recordingMs: number|null, holdingMs: number|null, qualifying: { recording: number, holding: number }, lower: boolean }`; `secondCondition({ recording, holding }) -> { recording: { over, heavy, per100 }, holding: { over, heavy, per100 }, notHigher: boolean }`; `demandGroups(lines) -> Array<{ label, ms: number|null }>` for the labels `under 20`, `20 to 39`, `40 and over`; `byCommand(lines) -> Map<string, number|null>`.

- [ ] **Step 1: Write the failing tests**

```js
test('AC7.1, AC7.3: fewer than 7 counted recording days prints "no verdict: <n> of 7 recording days count." and exits 3', () => {});
test('AC7.2, AC7.3: 7 recording and fewer than 7 counted holding days prints "no verdict: <n> of 7 holding days count." and exits 3', () => {});
test('AC7.4: no qualifying window in a phase prints "no verdict: no 5-minute window with 10 or more runs in flight in the <phase> phase." and exits 3', () => {});
test('AC8.1, AC8.2: time to verdict is waitedMs + wallMs and the in-flight interval is [askedAt + waitedMs, askedAt + waitedMs + wallMs]', () => {});
test('AC8.3: a window qualifies when at one instant 10 intervals overlap; 10 intervals that never overlap all at once do not qualify it', () => {});
test('AC8.5: an interval straddling a window edge counts only at the instants it covers inside the window', () => {});
test('AC8.4: intervals are counted per run line, never per command, and only within one phase', () => {});
test('AC8.6: a run line belongs to the window holding its askedAt', () => {});
test('AC8.7: only ended done lines without the measuring mark enter the figures', () => {});
test('AC8.8: the pooled median leaves out run lines holding a cost-changed command', () => {});
test('AC8.9: the row prints both medians in seconds and "lower: yes" only when holding is strictly lower', () => {
  // /median time to verdict, 5-min windows with 10\+ runs in flight\s+84 s\s+52 s\s+lower: yes/ ; equal medians -> 'lower: no'
});
test('AC9.1, AC9.2: subagent calls over 5 min per 100 heavy runs, to one decimal, and "not higher: yes" when holding is at most recording', () => {
  // exactly 300000 ms is not over; 300001 is
});
test('AC10.1, AC10.2: windows grouped by heavy runs asked (under 20, 20 to 39, 40 and over) print "under 20     recording <s> s   holding <s> s"', () => {});
test('AC10.3, AC10.4: --by-command adds per-command medians per phase; neither table changes the verdict', () => {});
test('AC11.1: a command whose holding median cpuMs differs from its recording median by more than 20% is listed under "releases that changed run cost between the phases:"; exactly 20% is not', () => {});
test('AC11.1: a command with fewer than 3 figures in a phase is not compared and stays in the pooled figure; an empty list prints "none"', () => {});
test('AC15.1: both conditions met prints the keep line and exits 0', () => {
  // 'verdict: holding is faster above the knee and no more subagent calls crossed 5 minutes. This script changes nothing. Holding stays on here; which mode the plugin ships with is a later record.'
});
test('AC15.1, AC15.2: a failed condition prints the not-kept line naming the first failed condition and exits 0', () => {
  // 'verdict: holding is not kept (time to verdict is not lower above the knee). To switch it off: ct-lane mode recording'
  // second only: '(more subagent calls crossed 5 minutes)'
});
test('non-number figures: lines with missing or string waitedMs, wallMs or weight add nothing and no NaN is printed', () => {});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/lane-readout.test.js`
Expected: FAIL with "firstCondition is not a function"

- [ ] **Step 3: Implement**

Windows are `Math.floor(t / 300000) * 300000`. A window's peak overlap is a sweep over its intervals clipped to `[w, w + 300000)`, starts sorted before ends at the same instant. The verdict form prints, in order: the phase table (`phase       counted days  heavy runs  seen by the lane`, heavy runs with `toLocaleString('en-US')`, seen share pooled over the phase's counted days), the conditions block, the equal-demand block (`at equal demand (heavy runs asked for per 5 minutes)`, labels padded to 13), the per-command block when `--by-command`, the cross-checks (Task 6), the releases line, the verdict line.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/lane-readout.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tools/lane-readout.js tests/lane-readout.test.js
git commit -m "Compute the lane verdict in lane-readout — two conditions, demand, cost change"
```

### Task 6: Cross-checks, suites alongside and not-heavy commands

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/lane-readout.js`
- Test: `tests/lane-readout.test.js`

**Interfaces:**
- Consumes: `countDays`, `heavyLines`, `matchRuns` and the transcript `minutes`.
- Produces: `crossChecks(ctx) -> string[]` (the block's lines); `congestedMinutes(runLines, capacity) -> Set<number>`; `suitesAlongside(costLines) -> { alongside: { failed, n }, none: { failed, n }, perRepository: Map<string, { failed, n }> }` (`costLines` carry `repositoryKey` added by the caller); `notHeavyTop(calls, contexts, rowsFor) -> Array<{ name, ms, startsDocker }>`.

- [ ] **Step 1: Write the failing tests**

```js
test('AC12.1: short calls, live is the median duration of transcript Bash calls under 30 s with no lane run line', () => {});
test('AC12.3: started without room counts run lines with startedWithoutRoom: true', () => {});
test('AC12.4: main-session calls over 5 min counts asker main lines whose waitedMs + wallMs exceeds 300000', () => {});
test('AC12.5: congested minutes are those where the time-averaged weight of non-measuring lines over [askedAt, askedAt + waitedMs + wallMs] exceeds the core count; the row is the median over counted days', () => {
  // capacity from deps.cores; a line weighing 13 for a whole minute on 12 cores congests it, 12 does not; a half-minute weight 26 averages 13
});
test('AC12.6: cores busy outside the lane while congested is the median coresBusyOutside over outside-load lines in congested minutes', () => {});
test('AC12.8: claims held by queue pull, holding only: count, median waitedMs, and how many reached 180000', () => {});
test('AC13.1, AC13.3, AC13.4: a counted test-run or verify run line ran alongside when another repository line from a different worktree overlaps [at - wallMs, at]', () => {});
test('AC13.2, AC13.5: a cost line with a null or missing exitCode, or a numeric exitCode with a null or missing wallMs, is not counted; failed means exitCode not 0', () => {});
test('AC12.7, AC13.6: the row prints both figures and, in brackets, the alongside figure per repository', () => {
  // 'suites that failed: with another suite of the repository alongside 1 of 2 · with none alongside 0 of 1   (claude-tweaks 1 of 2)'
});
test('AC13.1: one test writes its cost lines through test-cost/log.js appendRunLine and reads them back through the default readCostLines', () => {});
test('retention: a recording start before the oldest kept cost day prints the no-longer-kept line', () => {
  // 'suites alongside: cost lines before <date> are no longer kept (<k> of <n> counted recording days)'
});
test('AC14.1: the three not-heavy commands with the most Bash call time print in hours, with (starts Docker) where marked', () => {
  // 'largest not-heavy commands by call time: gh pr checks <n> --watch 6.1 h · sleep <n> 2.2 h · docker compose run web-e2e 1.9 h (starts Docker)'
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/lane-readout.test.js`
Expected: FAIL with "suitesAlongside is not a function"

- [ ] **Step 3: Implement**

Capacity is `machine({ hostname: 'x', cores: deps.cores }).capacity` (`deps.cores` defaults to `os.availableParallelism?.() ?? os.cpus().length`). Demand per minute: each line adds `weight × overlapMs` to every minute it overlaps; demand = sum / 60000. Cost lines come from `deps.readCostLines(key, { from, to })` for each `repositoryKey` seen in run lines, `from` = the earliest counted day; the oldest kept day is `dayOf(now - RETENTION_DAYS * DAY_MS)` of the test-cost log (its `pruneOld` keeps a day file while `(today - t) / DAY_MS <= RETENTION_DAYS`). The repository's shown name is the run lines' `repository` for that key. The cross-check rows follow the storyboard's labels exactly: `short calls, live (sessions with durations)`, `fleet steps per minute at 30+ busy actors`, `started without room`, `main-session calls over 5 min`, `minutes per day the lane was congested`, `cores busy outside the lane while congested, median`, `suites that failed: …`, `claims held by queue pull`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/lane-readout.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tools/lane-readout.js tests/lane-readout.test.js
git commit -m "Add lane-readout cross-checks — congestion, suites alongside, not-heavy commands"
```

### Task 7: Read-only proof, the end-to-end readout, and the command reference

**Role:** integration

**Files:**
- Modify: `tools/lane-readout.js` (header only, if a definition is missing)
- Modify: `docs/plugin-structure.md` (the maintainer-tool block beside `node tools/step-yield-report.js`)
- Test: `tests/lane-readout.test.js`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the failing tests**

```js
test('AC16.1: the verdict form and --coverage leave the mode file, tables and log files byte-identical', () => {
  // hash every file under the scratch lane home before and after both forms
});
test('AC18.1: end to end: 7 counted days in each phase render the readout in the storyboard\'s order and exit 0', () => {
  // assert the order of: phase table, conditions block, 'at equal demand', 'cross-checks', 'largest not-heavy', 'releases that changed', 'verdict:'
});
test('AC19.1: docs/plugin-structure.md has one line beginning "node tools/lane-readout.js [--coverage" marked maintainer-side and not shipped, naming exits 0 to 3', () => {
  const lines = fs.readFileSync(path.join(__dirname, '..', 'docs', 'plugin-structure.md'), 'utf8').split('\n').filter((l) => l.startsWith('node tools/lane-readout.js [--coverage'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /maintainer-side, not shipped/);
  for (const code of ['0', '1', '2', '3']) assert.match(lines[0], new RegExp('\\b' + code + ' '));
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/lane-readout.test.js`
Expected: FAIL on AC19.1 (no such line)

- [ ] **Step 3: Add the command-reference line**

After the `node tools/step-yield-report.js` line in `docs/plugin-structure.md`:
`node tools/lane-readout.js [--coverage [--day <YYYY-MM-DD>]] [--by-command] [--projects-dir <dir>]...   # Lane readout (#6865, maintainer-side, not shipped) — `--coverage` prints, per UTC day from recording start to yesterday, how much of the transcripts' Bash time in calls of 30 s or more the lane ran through or had judged, the not-seen breakdown, the days counted, the next step and the last date; with no flag, after 7 counted days in each phase, the verdict on holding against recording, the equal-demand table and the cross-checks; reads the lane's log and tables, the test-cost logs and the transcripts, and writes nothing; exit 0 rendered, 1 the lane's log or a transcript root unreadable, 2 usage, 3 no verdict or no recording day; tests in tests/lane-readout.test.js`

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/lane-readout.test.js`
Expected: PASS

- [ ] **Step 5: Real-input run**

Run `node tools/lane-readout.js --coverage` and `node tools/lane-readout.js` on this machine (no lane log exists here, so expect `no recording yet: the lane's log has no recording day.` and `no verdict: 0 of 7 recording days count.`, both exit 3), and record both outputs and exit codes in the ledger as an `ops` row.

- [ ] **Step 6: Commit**

```bash
git add tools/lane-readout.js tests/lane-readout.test.js docs/plugin-structure.md
git commit -m "Document lane-readout and prove it read-only — byte-identical lane home"
```
