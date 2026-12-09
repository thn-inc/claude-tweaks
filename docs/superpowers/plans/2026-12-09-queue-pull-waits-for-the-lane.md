# Queue Pull Waits for the Lane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `queue-pull.js --rank --wait-lane <seconds>` waits, up to the bound, while the machine lane's `hold` is true for this repository, writes one `claim-held` line and prints one `pick:` line, then ranks exactly as `--rank` does today; the dispatch skill passes `--wait-lane 180` on a firing's first ranking only.

**Architecture:** A pure-by-injection `rankAfterLaneWait` beside `rankFromFiles` in `plugin/bin/lib/dispatch/queue-pull.js` owns the wait loop and a `formatPickLine` owns the one stdout line; the CLI `plugin/bin/queue-pull.js` parses `--wait-lane`, wires the lane's `repositoryOf`/`readState`/`appendClaimHeld` through lazily-requiring wrappers in `realDeps`, and prints the line. The skill's Loop paragraph and `next` bullet gain the flag; room for it in `dispatch/SKILL.md` comes from moving the inline Shipped-candidate report into its own sub-file.

**Tech Stack:** Node 18+ CommonJS, `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T174309-spec-6861/work/6861-spec.md` (record #6861)

**Scope keywords:** --wait-lane, rankAfterLaneWait, formatPickLine

## Global Constraints

- Exit codes stay the CLI's own: 0 success, 1 malformed invocation (usage on stderr), 2 missing gh, 3 reserved, 4 the pull stopped. A lane failure is never exit 4; exit 4 stays "a missing or malformed `dispatch-groups.json`" (and any other throw from ranking).
- `--rank` prints nothing on stdout when nothing was held. The one `pick:` line carries only the first record's number (`pick[0].number`), never the group.
- `rankFromFiles`'s bytes stay unchanged (AC6 parity table in `tests/bin-lib/dispatch/queue-pull.test.js`); `queue-pull-script.md` and `next-ranking.md` get no `--wait-lane`.
- `readState` is called in process, never through `ct-lane state` in a child process. This part reads `hold` and never re-derives it from `mode` or `congested`.
- Real `sleep` is a synchronous `Atomics.wait` (the lane's own default in `plugin/bin/lib/lane/weight.js`'s `laneDeps`); real `now` is `Date.now`.
- `--help` and a `--rank` call without `--wait-lane` never `require` anything under `plugin/bin/lib/lane/`.
- `plugin/skills/dispatch/SKILL.md` is 52,356 B on the merge base against `RAIL_BYTES` 52,500 B (`plugin/bin/lib/skill-audit/budgets.js`). Task 3's exact edits measure 52,407 B (93 B headroom); the remedy, moving the lazy Shipped-candidate report paragraph into `shipped-exclusion-report.md`, is part of Task 3. Do not add any other prose to `SKILL.md`.
- Governing skill `gh-api-module-pattern` (`.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md`), quoted verbatim: "Logic lives in an exported `run(argv, deps)`; every side effect (`runner`, `ghAvailable`, `remoteUrl`, `stdout`, `stderr`) goes through `deps` so tests inject fakes. **Every** `deps` call that can throw (e.g. `remoteUrl` outside a git repo) is try/caught into the documented exit-code contract — an un-wrapped deps call is where #610's one post-review high landed."
- Governing skill `skill-prose-conformance-tests`, quoted verbatim: "**A go-red check asserts the presence check fails on the mutated text, never that the removed token is gone.** `X.split(name).join('')` followed by asserting `name` is absent from the result passes for every input, so it reads as a red-proof and proves nothing. Mutate the text (remove the fact) and run the *same* presence check over it, expecting a failure, as `assertEachPatternGoesRed` in `tests/helpers/conformance-asserts.js` does."
- `suite-slot-test-env`, `lock-race-test-seam`: not applicable (no `verify.js`/`run-tests.js` child, no lock under test). The real-call test sets `CT_TEST_SUITE_SLOT_DIR` to a scratch dir only because `readState` lists slot holders, as `tests/bin-lib/lane/cli-state.test.js` does.

## Review Focus

1. A lane state answer that is truthy but has no boolean `hold` (e.g. `{ hold: 'yes' }`, `{}`) — only `hold === true` holds; anything else ranks at once. Test in Task 1.
2. `--wait-lane` with a huge value (`99999999999`) parses as a positive integer and the loop still never sleeps more than 1000 ms per step — covered by the per-sleep cap assertion in Task 1's AC3 test; the parser accepts it (Task 2).
3. A pick whose first record has no number (malformed groups file content `[[{}]]`) — the line prints `pick: #undefined`; instead print `pick: none` only for `null`, and use `pick[0] && pick[0].number` → when missing, print `pick: ?`. Test in Task 1.
4. `cwd` that no longer exists (deleted working dir): `repositoryOf` returns `null` (its `realpath` fails) → no wait. Covered by AC12's test (Task 1) at module level; the CLI reads `dep('cwd') || process.cwd()` only on the `--wait-lane` path.
5. A real clock that jumps backwards (`now()` smaller than `start`): `elapsed` negative → the loop keeps sleeping at most 1000 ms per step and ends at the bound once the clock passes it; no crash. Test in Task 1 with an injected clock that steps back once.

---

### Task 1: `rankAfterLaneWait` and `formatPickLine`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/dispatch/queue-pull.js` (add two functions after `rankFromFiles`, export both; nothing else in the file changes)
- Test: `tests/bin-lib/dispatch/queue-pull-wait-lane.test.js` (create)

**Interfaces:**
- Consumes: `rankFromFiles({ sessionId, priority }) → group | null` (existing, unchanged); the lane's `repositoryOf(cwd) → { key, repository, worktree, worktreeRoot } | null`, `readState({ repositoryKey, repository, now, deps }) → state | { unavailable }`, `appendClaimHeld({ repository, repositoryKey, waitedMs, cleared, deps }) → { written, … }` — all three received through `deps`, never required by this module.
- Produces:
  - `rankAfterLaneWait({ sessionId, priority, waitSeconds, cwd }, deps) → { pick, held }` where `held` is `null` (nothing held) or `{ waitedMs, cleared, boundMs }`. `deps = { repositoryOf, readState, appendClaimHeld, rankFromFiles, now, sleep, laneDeps }`; `laneDeps` (may be `undefined`) is passed as `deps` to `readState` and `appendClaimHeld`.
  - `formatPickLine({ pick, held }) → string | null` — `null` when `held` is `null`.

The loop, decided (the spec's Technical Approach steps 1-6):
1. `const repo = repositoryOf(cwd)`; `null` → `return { pick: rankFromFiles({ sessionId, priority }), held: null }`; `readState` is never called.
2. Each read: `const at = now(); state = readState({ repositoryKey: repo.key, repository: repo.repository, now: at, deps: laneDeps })` inside try/catch; a throw, a falsy answer, an answer with `unavailable`, or `state.hold !== true` counts as not holding. After the read, `t = now()`. The first read's `at` is `start`.
3. First read not holding → rank, `held: null`.
4. Otherwise loop: after each holding read compute `elapsed = t - start`; `elapsed >= boundMs` (`boundMs = waitSeconds * 1000`) ends the wait with `cleared: false, waitedMs: elapsed`; else `sleep(Math.min(1000, boundMs - Math.max(0, elapsed)))` and read again. A later read that is not holding ends it with `cleared: true, waitedMs: t - start`.
5. `appendClaimHeld({ repository: repo.repository, repositoryKey: repo.key, waitedMs, cleared, deps: laneDeps })` in try/catch; a throw or `{ written: false }` is ignored. Written before ranking.
6. `const pick = rankFromFiles({ sessionId, priority })` (a throw propagates) → `{ pick, held: { waitedMs, cleared, boundMs } }`.

`formatPickLine`: head `pick: #${n}` (`n = pick[0].number`), `pick: none` for `null`, `pick: ?` when `pick[0]` has no number; then three spaces; then `(waited ${dur(waitedMs)} for the machine lane to clear)` when cleared, else `(the machine lane stayed congested for ${dur(boundMs)}; claimed anyway)`. `dur(ms)`: `s = Math.round(ms / 1000)`; `s > 0 && s % 60 === 0` → `${s / 60} min`, else `${s} s`.

Test fixtures (in the test file): `PICK = [{ number: 6801, facets: { priority: null }, createdAt: '2026-01-01T00:00:00Z' }]`; a fake clock `clock = { t: 0 }`, `now: () => clock.t`, `sleep: (ms) => { sleeps.push(ms); clock.t += ms; }`; `readState` fakes that record each call's argument; `repositoryOf: () => ({ key: '/r/.git', repository: 'r', worktree: 'r', worktreeRoot: '/r' })`; `rankFromFiles: () => PICK` unless a test says otherwise.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/dispatch/queue-pull-wait-lane.test.js`:
  - `AC2.1 AC6.1: hold false on the first read — no sleep, no claim-held call, held null, formatPickLine null` (also: `readState` throws; returns `undefined`; returns `{ unavailable: 'x' }`; returns `{ hold: 'yes' }` and `{}` — Review Focus 1 — each: 0 sleeps, 0 `appendClaimHeld` calls, `held === null`, `rankFromFiles` called once).
  - `AC3.1 AC3.2 AC13.1: hold until 96 s — 97 reads, one per second, cleared at 96 s`: `readState` returns `{ hold: clock.t < 96000 }`; assert `calls.length === 97`, each call's keys are exactly `['repositoryKey','repository','now','deps']` with `now` equal to the clock at that read and `deps` the passed `laneDeps` object; every `sleeps` entry `<= 1000`; `appendClaimHeld` called once with `{ repository: 'r', repositoryKey: '/r/.git', waitedMs: 96000, cleared: true, deps: laneDeps }`; `held` deep-equals `{ waitedMs: 96000, cleared: true, boundMs: 180000 }`; `formatPickLine` gives `'pick: #6801   (waited 96 s for the machine lane to clear)'`.
  - `AC3.3: the claim-held call appends one lane log line`: same scenario with `appendClaimHeld` wrapping the real `require('../../../plugin/bin/lib/lane/state').appendClaimHeld` and `laneDeps = { env: { CT_LANE_HOME: <scratchDir> }, hostname: 'mac.local', now: () => Date.parse('2026-12-20T10:00:00Z') }`; read the one `.jsonl` file under `<home>/log/`; exactly one line, `JSON.parse` gives `event: 'claim-held'`, `waitedMs: 96000`, `cleared: true`, `repositoryKey: '/r/.git'`.
  - `AC4.1 AC4.2: hold forever with --wait-lane 180 — sleeps sum to exactly 180000, none above the time left`: assert `sleeps.reduce(+) === 180000`, each sleep `<= 180000 - (sum of earlier sleeps)`, `held` `{ waitedMs: 180000, cleared: false, boundMs: 180000 }`, line `'pick: #6801   (the machine lane stayed congested for 3 min; claimed anyway)'`, `appendClaimHeld` once with `waitedMs: 180000, cleared: false`, `rankFromFiles` once (after `appendClaimHeld` — record call order).
  - `AC4.3: --wait-lane 90 prints 90 s`: `waitSeconds: 90` → `'pick: #6801   (the machine lane stayed congested for 90 s; claimed anyway)'`.
  - `AC4.4: a wait that clears at 120 s prints 2 min`: `hold: clock.t < 120000` → `'pick: #6801   (waited 2 min for the machine lane to clear)'`.
  - `AC5.1: a null pick prints pick: none with the same parenthesis`: `rankFromFiles: () => null`, 96-second scenario → `'pick: none   (waited 96 s for the machine lane to clear)'`.
  - `AC5.2: a ranking throw after a wait propagates and the claim-held call was already made`: `rankFromFiles` throws `Object.assign(new Error('ENOENT groups'), { code: 'ENOENT' })`; `assert.throws` on `rankAfterLaneWait`; `appendClaimHeld` called once before it.
  - `AC6.2: appendClaimHeld throwing or returning { written: false } still ranks`: both variants → `rankFromFiles` called once, `held.cleared === true`, line printed.
  - `AC11.1 AC11.2: a read that fails after the wait began ends it cleared`: `readState` returns `{ hold: true }` until `clock.t === 40000`, then (three sub-cases) throws / returns `undefined` / returns `{ unavailable: 'gone' }` → `appendClaimHeld` once with `waitedMs: 40000, cleared: true`; line `'pick: #6801   (waited 40 s for the machine lane to clear)'`.
  - `AC12.1: repositoryOf null — readState never called, nothing held`: `repositoryOf: () => null`, `readState` that fails the test when called → `held === null`, 0 sleeps, 0 `appendClaimHeld`.
  - `Review Focus 3: a pick whose first record has no number prints pick: ?`: `formatPickLine({ pick: [{}], held: { waitedMs: 5000, cleared: true, boundMs: 180000 } })` → `'pick: ?   (waited 5 s for the machine lane to clear)'`.
  - `Review Focus 5: a clock that steps back once still ends at the bound`: clock that subtracts 5000 on the 3rd `now()` call, `hold` always true, `waitSeconds: 10` → terminates, every sleep `<= 1000`, `held.cleared === false`, `held.waitedMs >= 10000`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/dispatch/queue-pull-wait-lane.test.js`
Expected: FAIL (`rankAfterLaneWait is not a function`)

- [ ] **Step 3: Implement `rankAfterLaneWait` and `formatPickLine`** in `plugin/bin/lib/dispatch/queue-pull.js` per the loop above; add both to `module.exports`. Add one comment line above them naming #6861. No new `require` in this module.

- [ ] **Step 4: Run the tests to verify they pass, plus the module's own suite**

Run: `node --test tests/bin-lib/dispatch/queue-pull-wait-lane.test.js tests/bin-lib/dispatch/queue-pull.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/dispatch/queue-pull.js tests/bin-lib/dispatch/queue-pull-wait-lane.test.js
git commit -m "Add rankAfterLaneWait and formatPickLine — the lane wait before ranking (#6861)"
```

---

### Task 2: `--wait-lane` on the CLI

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/queue-pull.js` (header comment, `USAGE`, `VALUE_FLAGS`, `parseArgs`, `realDeps`, `run`'s rank branch)
- Modify: `docs/plugin-structure.md` (line 416, the `node plugin/bin/queue-pull.js …` command-reference line)
- Test: `tests/bin-lib/dispatch/queue-pull-wait-lane.test.js` (append)

**Interfaces:**
- Consumes: Task 1's `rankAfterLaneWait`, `formatPickLine`.
- Produces: `parseArgs` returns `waitSeconds` (a positive integer) on the rank-mode object only when `--wait-lane` was given (absent otherwise, so `parseArgs(['--rank'])` still deep-equals `{ mode: 'rank', transport: null, priority: null, inputs: {} }`). New `deps` keys the CLI reads: `rankAfterLaneWait`, `formatPickLine`, `repositoryOf`, `readState`, `appendClaimHeld`, `now`, `sleep`.

Decisions:
- `--wait-lane` joins `VALUE_FLAGS`, so the existing missing/empty/blank/dash-leading and repeated-flag refusals apply (`-5` is refused as dash-leading, `--wait-lane` twice as "given more than once"). The value must match `/^[1-9][0-9]*$/` and be `Number.isSafeInteger`, else `--wait-lane must be a whole number of seconds above 0, got: ${value}`. Outside rank mode: `--wait-lane applies only to --rank` (checked in the pull branch, beside `--priority applies only to --rank`).
- `USAGE`'s rank line becomes `queue-pull.js --rank [--priority high|medium|low] [--wait-lane <seconds>]`, plus one sentence after the `--rank picks …` sentence: `--wait-lane waits up to <seconds> while the machine lane holds this repository's claims, then ranks; it prints one pick: line when it waited.`
- `realDeps` gains wrappers that require on call, so `realDeps()` itself loads nothing new: `repositoryOf: (cwd) => require('./lib/lane/paths').repositoryOf(cwd)`, `readState: (a) => require('./lib/lane/state').readState(a)`, `appendClaimHeld: (a) => require('./lib/lane/state').appendClaimHeld(a)`, `rankAfterLaneWait: lib.rankAfterLaneWait`, `formatPickLine: lib.formatPickLine`, `now: Date.now`, `sleep: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }`.
- `run`'s rank branch: without `args.waitSeconds`, unchanged. With it: `const env = dep('env') || {}`; `const cwd = dep('cwd') || process.cwd()`; `const result = dep('rankAfterLaneWait')({ sessionId, priority: args.priority || undefined, waitSeconds: args.waitSeconds, cwd }, { repositoryOf: dep('repositoryOf'), readState: dep('readState'), appendClaimHeld: dep('appendClaimHeld'), rankFromFiles: dep('rankFromFiles'), now: dep('now'), sleep: dep('sleep'), laneDeps: { env } })`; `const line = dep('formatPickLine')(result)`; `if (line) out(line + '\n')`. Any throw falls to the existing catch (exit 4).
- Header comment: add `node bin/queue-pull.js --rank [--priority high|medium|low] [--wait-lane <seconds>]` to the synopsis and one paragraph: "--wait-lane (#6861): before ranking, read the machine lane's state for the repository the working folder belongs to (lib/lane/paths.js repositoryOf, lib/lane/state.js readState, in process) and, while its hold is true, re-read once a second up to the bound; then write one claim-held line, rank, and print one pick: line. A lane that cannot be read is not congested: no wait, no line, exit 0. The lane modules are required only on this path."
- `docs/plugin-structure.md` line 416: `| --rank [--priority high|medium|low]>` becomes `| --rank [--priority high|medium|low] [--wait-lane <seconds>]>`, and after "`--rank` runs `next-ranking.md`'s pick and writes `dispatch-next-pick.json`." add "`--wait-lane <seconds>` (#6861) first waits up to that many seconds while the machine lane's `hold` is true for this repository (`lib/lane/state.js`'s `readState`), writes one `claim-held` lane log line and prints one `pick:` line, then ranks the same way; a lane that cannot be read ranks at once with no output."

Test helpers (append to the Task 1 file): `cli = require('../../../plugin/bin/queue-pull.js')`; `cliRun(argv, deps)` capturing stdout/stderr exactly as `tests/bin-lib/dispatch/queue-pull.test.js` does (`cli.run(argv, { stdout, stderr, ...deps })`); `withSession(fn)` with `sessionPaths` from the module and a `dropSession` like that file's line 2843; groups fixture `[PICK]`.

- [ ] **Step 1: Write the failing tests** (append):
  - `AC1.1: --rank --wait-lane 180 and --rank --priority high --wait-lane 180 parse`: `cli.parseArgs` → `{ mode: 'rank', …, waitSeconds: 180 }` (and `priority: 'high'`); `parseArgs(['--rank'])` has no `waitSeconds` key.
  - `AC1.2 AC1.3: bad --wait-lane calls exit 1 with a queue-pull.js line and usage, and write no pick` — inside `withSession`, with a pre-existing pick file holding `'stale'`: argv `['--transport','gh','--wait-lane','180']`, `['--rank','--wait-lane','0']`, `['--rank','--wait-lane','-5']`, `['--rank','--wait-lane','1.5']`, `['--rank','--wait-lane','abc']`, `['--rank','--wait-lane','']`, `['--rank','--wait-lane','180','--wait-lane','90']`, `['--rank','--wait-lane','99999999999999999999']` → each `code === 1`, `stderr` starts with `queue-pull.js: ` and contains `usage:`, pick file still `'stale'`. Also `['--rank','--wait-lane','99999999999']` (Review Focus 2) parses with `waitSeconds: 99999999999`.
  - `AC1.4: --help prints a USAGE containing --wait-lane`: `cliRun(['--help'])` → `stdout.includes('--wait-lane')` and equals `cli.USAGE`.
  - `AC2.2: hold false — same pick bytes as plain --rank, no sleep, no lane line, empty stdout, exit 0`: in `withSession`, write groups `[PICK, OTHER]`; run plain `['--rank']` with `{ env }`, read the pick file bytes; run `['--rank','--wait-lane','180']` with `{ env, repositoryOf: () => REPO, readState: () => ({ hold: false }), appendClaimHeld: fail, sleep: fail }` (`fail` throws if called); assert `code 0`, `stdout ''`, identical pick bytes.
  - `AC3.4: the CLI prints exactly one pick: line after a 96-second wait`: injected fake clock/sleep/readState as Task 1 → `stdout === 'pick: #6801   (waited 96 s for the machine lane to clear)\n'`, `code 0`.
  - `AC5.3: a missing dispatch-groups.json after a wait exits 4 and the claim-held line was written`: `withSession` with no groups file, hold true until 3 s, recording `appendClaimHeld` → `code 4`, `stderr` starts `queue-pull: `, one `appendClaimHeld` call.
  - `AC6.3: readState throwing or returning nothing — exit 0, empty stdout, pick as plain --rank`.
  - `AC7.1 AC7.2: a worktree and its main checkout pass the same repositoryKey`: `main = gitRepo()`, `wt = linkedWorktreeOf(main)` (`tests/helpers/git-fixtures.js`); real `repositoryOf` (not injected), recording `readState` returning `{ hold: false }`; `cliRun` with `cwd: main` then `cwd: wt`; both recorded `repositoryKey` equal each other and `fs.realpathSync(path.join(main, '.git'))`.
  - `AC8.1 AC8.2 AC8.3 AC8.4: a real --wait-lane 180 call returns at once when the lane is recording, off, or holding under CI` (skip on win32: the lane is off there): fixture `laneFixture(mode, { ci })` builds scratch `home`/`tmp`/`slots` dirs, a `gitRepo()` cwd, a session with `dispatch-groups.json = [PICK]`, `writeMode(home, mode, Date.now(), { machine: 'mac', previous: 'off' })` under `withLaneLock`, one waiting entry of weight `2 * laneCapacity()` asked 120 s ago with `pid: process.pid` (the shape of `tests/bin-lib/lane/cli-state.test.js`'s `waiting()`), and one `run` line for `repositoryOf(cwd).key` (`weight: 1, wallMs: 360000`, asked one day ago, `worktree` = the repo's basename); spawn `process.execPath plugin/bin/queue-pull.js --rank --wait-lane 180` with `cwd`, `timeout: 20000`, env = `process.env` minus `CI`, `CLAUDE_CODE_REMOTE` and `CT_LANE_*`, plus `CT_LANE_HOME`, `CT_LANE_TMP`, `CT_TEST_SUITE_SLOT_DIR`, `CLAUDE_CODE_SESSION_ID` (and `CI: '1'` for the holding case). One shared `assertReturnsAtOnce(result)`: `status 0`, elapsed `< 5000` ms, `stdout ''`, no line containing `"event":"claim-held"` in any file under `<home>/log/`. Cases: `recording`, `off`, `holding` + `CI=1`.
  - `AC8 go-red control: the same fixture holding without CI does wait`: `laneFixture('holding')`, `--wait-lane 2` → `assert.throws(() => assertReturnsAtOnce(result))`, and directly: elapsed `>= 1500`, `stdout` matches `/^pick: #6801   \(the machine lane stayed congested for 2 s; claimed anyway\)\n$/`, exactly one `claim-held` line.
  - `AC10.1: docs/plugin-structure.md's queue-pull command-reference line names --wait-lane <seconds>`: the line of `docs/plugin-structure.md` starting `node plugin/bin/queue-pull.js` contains `--wait-lane <seconds>`; go-red: the same check over that line with `--wait-lane <seconds>` removed throws.
  - `Global constraint: --help and a plain --rank never load plugin/bin/lib/lane/`: spawn `node -e` that requires the CLI, calls `run(['--help'], { stdout(){} })` then `run(['--rank'], { stdout(){}, stderr(){}, env: { CLAUDE_CODE_SESSION_ID: <session> } })` over a session with a groups file, then prints `Object.keys(require.cache).filter(k => k.includes(path.join('lib','lane')+path.sep)).length` → `'0'`; control: the same child after `run(['--rank','--wait-lane','1'], …)` prints a count `> 0`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/dispatch/queue-pull-wait-lane.test.js`
Expected: FAIL (`--wait-lane` is an unknown argument; `waitSeconds` absent)

- [ ] **Step 3: Implement** the CLI changes and the `docs/plugin-structure.md` edit as decided above.

- [ ] **Step 4: Run to verify they pass, plus the CLI's existing suite and the plugin-structure readers**

Run: `node --test tests/bin-lib/dispatch/queue-pull-wait-lane.test.js tests/bin-lib/dispatch/queue-pull.test.js tests/bin-lib/cli-entry-conformance.test.js`
Expected: PASS

- [ ] **Step 5: Real-input probe (Real-input probe check).** Against this machine's real lane, from the worktree, with a throwaway session: write `[[{"number":1,"facets":{"priority":null},"createdAt":"2026-01-01T00:00:00Z"}]]` to the path `node plugin/bin/session-tmp-resolve.js --value dispatch-groups.json` prints under `CLAUDE_CODE_SESSION_ID=probe-6861`, then run `CLAUDE_CODE_SESSION_ID=probe-6861 node plugin/bin/queue-pull.js --rank --wait-lane 5` and `node plugin/bin/lane.js state`. Record in the task report: exit code, stdout, elapsed time and the lane's `mode`/`hold`. Expected on a lane that is off or recording: exit 0, empty stdout, under 2 s. Delete the throwaway session dir afterwards.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/queue-pull.js docs/plugin-structure.md tests/bin-lib/dispatch/queue-pull-wait-lane.test.js
git commit -m "Add --wait-lane to queue-pull.js --rank — waits for the machine lane before ranking (#6861)"
```

---

### Task 3: Dispatch skill text

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/skills/dispatch/SKILL.md` (Step 3: the Shipped-candidate report paragraph, the Loop paragraph, the `next` bullet)
- Create: `plugin/skills/dispatch/shipped-exclusion-report.md`
- Modify: `docs/plugin-structure.md` (line 253, the `| dispatch |` sub-file row: add `shipped-exclusion-report.md` after `open-pr-exclusion-report.md`)
- Modify: `tests/dispatch-queue-pull-cutover-prose.test.js`

**Interfaces:**
- Consumes: Task 2's flag and USAGE.
- Produces: nothing code-level.

Exact edits to `SKILL.md` (each anchor occurs once):

1. Replace the five-line paragraph starting `**Shipped-candidate exclusion report (refs #1984).** Read this run's session-scoped` (through `same convention as the reports above.`) with:
   `**Shipped-candidate exclusion report (refs #1984).** See \`shipped-exclusion-report.md\`, this skill's directory (same convention as the reports above; not a gate).`
   and create `shipped-exclusion-report.md` as `# Dispatch Step 3 — Shipped-Candidate Exclusion Report`, a blank line, `Referenced by \`skills/dispatch/SKILL.md\` Step 3 (refs #1984).`, a blank line, then the removed paragraph's text from `Read this run's session-scoped` to `same convention as the reports above.`, byte for byte (the existing pins — `tests/dispatch-shipped-candidate-prose.test.js` lines 49-50 — read only the heading and the queue line, which stay in `SKILL.md`).
2. Loop paragraph: replace
   `Loop: run the \`next\` ranking below (\`node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>]\` as \`next\` gives it; oversized,`
   with
   `Loop: run the \`next\` ranking below (the firing's first ranking, never a continuation's, runs \`node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>] --wait-lane 180\` as \`next\` gives it, Bash time limit 300000 ms; every later iteration runs it without \`--wait-lane\`; oversized,`
   and replace
   `this skill's dir; a non-zero exit stops the firing, quoting its stderr line, never a \`null\` pick)`
   with
   `this skill's dir; an empty \`dispatch-next-pick.json\` after the waiting call stops the firing as a \`--rank\` stop, never a \`null\` pick; a non-zero exit stops the firing, quoting its stderr line, never a \`null\` pick)`
3. `next` bullet: replace
   `Run \`node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>]\`, omitting`
   with
   `Run \`node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>] --wait-lane 180\` with a 300000 ms Bash time limit (the Loop's later iterations drop \`--wait-lane\`), omitting`

`firing-exclusion.md`, `queue-pull-script.md` and `next-ranking.md` are not edited. Measured: `SKILL.md` 52,407 B after all three edits (93 B under `RAIL_BYTES`).

Failure-path table (the skill's call, for the prose in edit 2/3):

| Call | Failure mode | Next move | Log line |
|---|---|---|---|
| `queue-pull.js --rank … --wait-lane 180` | exit 4 (groups missing/malformed) | stop the firing, quote stderr; Step 1's close-out runs | the existing stop report |
| same | exit 1 (malformed) | stop the firing, quote stderr (the Loop's non-zero-exit rule) | the existing stop report |
| same | Bash time limit passed, call moved to background, pick file empty | stop the firing as a `--rank` stop, never a `null` pick | the existing stop report |
| same | lane unreadable / not congested | none: exit 0, empty stdout, ranks at once | none |
| same | waited | dispatch the pick; the `pick:` line is the firing's report of the wait | the CLI's `claim-held` lane line |

Test changes in `tests/dispatch-queue-pull-cutover-prose.test.js` (Moved-prose pin check: the grep for `as \`next\` gives it`, `omitting \`--priority\` when no band is set` and `queue-pull.js" --rank` over `tests plugin` found pins only in this file):
- Line 173's clause becomes `'\`node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>] --wait-lane 180\` as \`next\` gives it'`; line 175's becomes `'Run \`node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>] --wait-lane 180\` with '`.
- The two `assertGoesRed(assertNoEmptyPriority, SKILL, null, …)` mutations replace `'--rank [--priority <band>]'` (no trailing backtick) instead of `'--rank [--priority <band>]\`'`.
- New `assertWaitLaneCalls(t)`: `loopLine(t)` and `nextBullet(t)` each have a `cliCalls` entry equal to `node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>] --wait-lane 180` and each contain `300000`. Test `AC9.1: the Loop and the next bullet pass --wait-lane 180 with a 300000 ms limit` → `assertGoesRed(assertWaitLaneCalls, SKILL, ' --wait-lane 180\` as \`next\` gives it', (t) => t.replace(' --wait-lane 180\` as', '\` as'))` and the same for the `next` bullet's ` --wait-lane 180\` with a 300000` and for `, Bash time limit 300000 ms`.
- New `assertFirstOnly(t)`: the Loop line matches `/the firing's first ranking, never a continuation's, runs [^;]*--wait-lane 180/` and `/every later iteration runs it without \`--wait-lane\`/`. Test `AC9.2 (first ranking only)` with `assertGoesRed` removing `; every later iteration runs it without \`--wait-lane\``, and a second control removing `, never a continuation's` (plan review: a continuation's first pick never waits — spec Skill text \"\`firing-exclusion.md\`'s continuation pick is the same firing and never waits\").
- New `assertEmptyPickStops(t)`: the Loop line matches `/an empty \`dispatch-next-pick\.json\` after the waiting call stops the firing as a \`--rank\` stop, never a \`null\` pick/`. Test `AC9.2 (empty pick file)` with `assertGoesRed` removing that clause.
- New `assertWaitLaneOnlyWhereAllowed(skill, others)`: every line of `skill` containing `--wait-lane` is `loopLine(skill)` or `nextBullet(skill)`; the `**\`#N\`** — direct.` bullet line contains no `--wait-lane`; `FIRING`, `queue-pull-script.md` and `next-ranking.md` (read from `plugin/skills/dispatch/`) contain no `--wait-lane`. Tests `AC9.3: the #N bullet and the continuation call carry no --wait-lane` (go-red: `--wait-lane` appended to the `#N` bullet line; to `FIRING`'s continuation call) and `AC9.5 AC9.6: every SKILL.md line with --wait-lane is the Loop or the next bullet, and the three other dispatch files carry none` (go-red: `--wait-lane` appended to the Zero-eligible-groups paragraph; to `queue-pull-script.md`'s text in memory; to `next-ranking.md`'s).
- In `every --flag in a queue-pull.js call is in the CLI usage text`: extend the flag list to `['--transport', '--rank', '--priority', '--wait-lane']` and rename the test `AC9.4: every --flag in a queue-pull.js call is in the CLI usage text`; AC9.4's other clause (the file passes with its anchors updated) is this task's Step 4.

- [ ] **Step 1: Write the failing test changes** above — tests `AC9.1`, `AC9.2 (first ranking only)`, `AC9.2 (empty pick file)`, `AC9.3`, `AC9.4`, `AC9.5 AC9.6`, with the updated anchors.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/dispatch-queue-pull-cutover-prose.test.js`
Expected: FAIL after Step 1 (AC9.1 and AC9.2 clauses are not in the live text yet)

- [ ] **Step 3: Make the three `SKILL.md` edits, create `shipped-exclusion-report.md`, add it to `docs/plugin-structure.md`'s dispatch row.** Then `wc -c plugin/skills/dispatch/SKILL.md` → `52407`.

- [ ] **Step 4: Run to verify they pass, plus the suites that read these files**

Run: `node --test tests/dispatch-queue-pull-cutover-prose.test.js tests/dispatch-shipped-candidate-prose.test.js tests/dispatch-near-dup-neighbour-prose.test.js tests/specify-near-duplicate-prose.test.js tests/bin-lib/skill-audit/budgets.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/dispatch/SKILL.md plugin/skills/dispatch/shipped-exclusion-report.md docs/plugin-structure.md tests/dispatch-queue-pull-cutover-prose.test.js
git commit -m "Pass --wait-lane 180 on a drain firing's first ranking — dispatch skill text (#6861)"
```

## Acceptance-criterion coverage

| AC | Covered by |
|---|---|
| AC1 | Task 2 AC1.1-AC1.4 |
| AC2 | Task 1 AC2.1, Task 2 AC2.2 |
| AC3 | Task 1 AC3.1-AC3.3, Task 2 AC3.4 |
| AC4 | Task 1 AC4.1-AC4.4 |
| AC5 | Task 1 AC5.1-AC5.2, Task 2 AC5.3 |
| AC6 | Task 1 AC6.1-AC6.2, Task 2 AC6.3 |
| AC7 | Task 2 AC7.1-AC7.2 |
| AC8 | Task 2 AC8.1-AC8.4 + go-red control |
| AC9 | Task 3 AC9.1-AC9.6 |
| AC10 | Task 2 (docs line) — AC10.1 asserted in Task 2's test: `docs/plugin-structure.md`'s line containing `node plugin/bin/queue-pull.js` contains `--wait-lane <seconds>` |
| AC11 | Task 1 AC11.1-AC11.2 |
| AC12 | Task 1 AC12.1 |
| AC13 | Task 1 AC13.1 |
