# Wait for CI Without Polling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `wait-for.js ci --pr` becomes the CI wait of record #6729: it reads through the hub-backed read path, re-reads every 10 s (hub) or 60 s (GitHub), ends in one of six named endings with one actionable line, and the PreToolUse hook refuses (when switched on) or hints against typed `gh` watch commands.

**Architecture:** `pr-checks.js`'s envelope gains `source` (where the answer came from), `checkCounts` and a `read-refused` state; a new pure module `plugin/bin/lib/wait-for/ci-endings.js` maps an envelope to an ending, an interval and a line; `plugin/bin/lib/wait-for/index.js` wires them into the existing window/poll loop. The hook adds `watch: true` to the ask for a watch command, composes its own refusal line, and keeps a per-session count file for the hint. Skill text names the wait instead of watch commands. Every change is expand-only: keys and states are added, nothing is renamed.

**Tech Stack:** Node 18+ (CI runs Node 20), `node --test`, markdown skill files.

**Spec:** `.claude-tweaks/pipelines/2026-12-06T225048-spec-6729/work/6729-spec.md` (record #6729). Prerequisite #6727 ("Read path and hook ask the agent") is merged (`3aceb365b2`); its fixture `tests/fixtures/github-read-wire.json` already holds `readAskWatch` (`watch: true`, `detail: "run watch"`) and `readAnswerWatchRefused` (`reason: "watch"`) — the spec's Gotcha 1 assumption holds, verified while authoring.

Scope keywords: --watch, gh run watch, POLL_MS, DEFAULT_WINDOW_SECONDS, read-failed, FAILED_PR_STATES, CI_STATES, buildAsk, typedReads, 20-minute window, CI polls every 30 s

## Global Constraints

- Expand-only (CLAUDE.md expand-contract; spec Technical Approach): `source`, `checkCounts`, `resetAt` and the state `read-refused` are added to `pr-checks.js`'s envelope; `ending`, `line`, `resetAt`, `source` and the `bound` value `budget` are added to `wait-for.js`'s output. No existing key is renamed or changes value; `state`, `changed` and the exit codes keep their meaning. `pr-checks.js` exits 0 in every state.
- Values copied from the spec: hub interval **10 000 ms**, GitHub interval **60 000 ms**, `ci --run` keeps **30 000 ms**; `ci` window default **1800 s**, `agents`/`pid` keep **1200 s**, cap **3600 s**; `no-checks` after **360 s** from the window's first read; `stuck` on the **third** deadline close of one head commit; hint on the **third** `gh pr checks {n}` within **300 s**.
- The refusal/hint line, exactly: `use the wait: node "{plugin root}/bin/wait-for.js" ci --pr {n} waits for CI without polling GitHub` (`ci --run {id}` for `gh run watch {id}`; `<number>` when the command names none; `{plugin root}` from `pluginRoot(env)`, `pre-tool-use.js:64`).
- The count file: `{os temp dir}/ct-gh-checks-{session id}.json`, shape `{ "{pr or _}": [epoch seconds, …] }`.
- The hook never breaks a session (`docs/hooks.md`): every error, an unreadable count file, a transport error and a slow agent let the command run.
- Tests run only the named files per task (`node --test <path>`); the whole suite runs on the PR's CI. Commit messages: `{Verb} {what} — {detail}`, no conventional-commit prefix.
- `RAIL_BYTES` is 52,500 B (`plugin/bin/lib/skill-audit/budgets.js`). Two composed bundles are also near it (plan-audit's composed rows): `pr-scan` (`tidy/scan-procedures.md:302`, includes `_shared/github-pr-scan.md`) at 52,487 B, and `review-dispatch` (`plugin/bin/lib/compose-context/phases.js:40`: `_shared/subagent-dispatch-core.md` + `_shared/run-dir-resolution.md`) at 52,496 B. So Task 5's edit to `github-pr-scan.md` is net +1 B (52,426 → 52,427 B; bundle 52,488 B) and Task 13's edit to `subagent-dispatch-core.md` is net −7 B — neither may grow beyond that. Measured while authoring: `release/execute.md` 48,155 B; `_shared/subagent-dispatch-core.md` 38,815 B; `wrap-up/review-console-interactive.md` 29,566 B; `dispatch/close-out-update.md` 22,814 B; `_shared/pr-check-gate.md` 7,873 B; `dispatch/settle-parked.md` 5,990 B.

### Governing project skills (quoted verbatim)

- `pre-tool-use-gate-exemptions` (Tasks 10-11): "**A deny on a call that skill prose prescribes fails OPEN on every unprovable answer, and the same change sweeps every prose route into that call.**" The watch deny is that case; the prose routes into `gh pr checks --watch` / `gh run watch` are `dispatch/close-out-update.md:17,144` (Task 12), `release/execute.md:322` (Task 13) and `_shared/pr-first-merge-appendix.md:86` (quotes output only, runs nothing — no change). Its Anti-Patterns row: "A new gate returning a non-deny `hookSpecificOutput` (`ask`, `additionalContext`, an `allow`) | … Keep a non-deny note in `systemMessage`, or merge the rewrite into the gate's output and test both fields" — plan review settled the hint on the spec's reading ("returns the same line as context with the allowed call"), so Task 11 takes the row's second remedy: the hint is `hookSpecificOutput.additionalContext`, with the guard normalizer's rewrite merged into the same `hookSpecificOutput`, and a test asserts both fields. Its fail-CLOSED bullets govern scoping exemptions; none is added.
- `hook-event-in-process-tests` (Tasks 10-11), rule 2: "A function only hook events reach takes `env` with no default and throws `TypeError` without it"; rule 5: "It cannot see a native `os.tmpdir()` or `os.homedir()` call … Point `TMPDIR` (`TEMP` on Windows) and `HOME` in the passed env at directories in the test's fixture and assert where each file landed". The count file's directory is `envTmpdir(env)` (`plugin/bin/lib/session-tmp.js`, as `contract-retries.js:30` uses it), never a bare `os.tmpdir()`.
- `windows-checkout-test-parity` (Task 11): "Take `platform` and `env` as parameters, never stub `process.platform`". The count file's no-follow open uses `constants.O_NOFOLLOW || 0` and skips the uid check where `process.getuid` is absent, exactly as `wait-for/marker.js:58-75` does.
- `skill-prose-conformance-tests` (Tasks 4, 5, 12, 13): "**A go-red check asserts the presence check fails on the mutated text, never that the removed token is gone.**" Every new prose pin factors its assertion into one function, and its control runs that same function on the mutated text.
- `prose-code-twin-pin` (Task 4): "a test only asserting that individual literal strings are *present* somewhere is not" a pin. `pr-checks.js`'s `DEGRADED` (`:167`) is the code twin of `pr-check-gate.md`'s fail-open bullet; Task 4 pins the bullet against every state the CLI logs as SKIP.
- `gh-api-module-pattern`: no task adds a `gh` spawn or changes a timeout, so `call-bounds.md` has no applicable rule; `pr-checks.js` keeps its `run(argv, overrides)` seam.

## Review Focus

1. **A hub `checkedAt` in the future or unparseable** (clock skew between hub and machine): the line never prints a negative age (`checked 0 s ago` at least), and an unparseable `checkedAt` makes `source.from` `github` — pinned in Task 2 and Task 6.
2. **The head moves mid-window** (a push lands while waiting): `stuck` counts only closes whose `head` equals the current one, and `source` is `github` when the hub's check-runs `commit` differs from the envelope's `headRefOid` — pinned in Task 2 (AC2.2) and Task 8 (AC6.2).
3. **A refusal on a later page or a corroborating read** (check-runs page 2, the ready-run read): page 2+ of the rollup already returns `null` (`gh-cache/pr-state.js:131`) and a refused ready-run read returns a string reason, so both stay `read-failed` — a failed read to the wait, never a hang. Task 7 keeps "a failed read after a good one counts in readFailures" green.
4. **Two `gh pr checks` in one command** (`gh pr checks 5 && gh pr checks 5`): each segment counts once — Task 11 test.
5. **A watch command with no number** (`gh pr checks --watch`, `gh run watch`): the refusal line names `<number>` — Task 10 test.

---

### Task 0: Background-call probe — ORCHESTRATOR — not dispatched

**Files:**
- Modify: `docs/reference/blocking-wait-probe.md` (written by the orchestrator under a heading `## Background-call probe (#6729)`, one row each for `Top-level session` and `Task-dispatched subagent`)

Placeholder: the orchestrator is running the spec's Task 0 (start `wait-for.js pid --pid <a live pid>` as a background Bash call that runs past 180 s, in a top-level session and in a Task-dispatched subagent; record whether it ran past 180 s and whether the model was woken once when it exited; read #5984 first). The orchestrator fills this block in before Tasks 9 and 12 are dispatched:

```
TASK0-RESULT (orchestrator, 2026-12-07): top-level = safe; subagent = safe
FORM-TOP-LEVEL: background --until-deadline
FORM-SUBAGENT: background --until-deadline
```

Measured on 2.1.325 (Claude Code) (docs/reference/blocking-wait-probe.md, section "Background-call probe (#6729)"): in a Task-dispatched subagent and in a top-level headless `claude -p` session, a background Bash call running two back-to-back `wait-for.js pid --max-seconds 150` calls ran 300-301 s, was not stopped at 180 s, and the model was woken exactly once when it exited. An interactive top-level session, measured afterwards as plan review asked, held too: 300 s, woken once (the probe doc's interactive row). Task 9's USAGE FORM sentence, verbatim:

```
                       Measured safe as a background Bash call in a top-level session and in a
                       Task-dispatched subagent: it runs past 180 s and wakes the caller once when it
                       exits (docs/reference/blocking-wait-probe.md). A caller that cannot start a
                       background call omits the flag and re-issues on bound "call".
```

Task 12 uses the **background** form — provided the interactive top-level measurement that plan review asked for (Planning Decisions in the spec) also holds; the orchestrator runs it before dispatching Tasks 9 and 12 and switches Task 12 to the foreground form, and narrows Task 9's FORM sentence, if it does not.

When both initiators are `unsafe`, Task 9 is not dispatched (the spec builds `--until-deadline` only for initiators where both held), AC10 is waived with the Task 0 result as its reason, and Task 12 uses the foreground form.

---

### Task 1: Sync detailed read on the conditional getter

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/gh-cache/conditional-get.js:315-351` (`get`), `:396` (returned object), header `:45-55`
- Test: `tests/bin-lib/gh-cache/conditional-get.test.js`

**Interfaces:**
- Produces: `getter.getDetailedSync(apiPath, run, { fresh = false } = {}) -> { body, from: 'hub' | 'github', commit, checkedAt, changedAt }` — the sync twin of `getDetailed` (`:391`). `get` keeps its exact behavior and returns `getDetailedSync(...).body`.

- [ ] **Step 1: Write the failing tests** in `conditional-get.test.js`, modelled on the `getDetailed` case at `:731` with `askSync` on the injected agent:

```js
test('getDetailedSync: a hub answer carries from hub and the answer\'s commit, checkedAt, changedAt', () => {
  // agent.askSync returns { ...wire.readAnswerHub, commit: SHA, checkedAt: '2026-12-06T09:14:00Z', changedAt: '2026-12-06T09:10:00Z' }
  assert.deepEqual(hub.getDetailedSync(ISSUE, fakeRun([]).run),
    { body: wire.readAnswerHub.body, from: 'hub', commit: SHA, checkedAt: '2026-12-06T09:14:00Z', changedAt: '2026-12-06T09:10:00Z' });
});
test('getDetailedSync: a GitHub answer and a plain path carry from github and nulls', () => { /* commit, checkedAt, changedAt null; 'rate_limit' body is run's raw output */ });
test('get returns exactly the body getDetailedSync returns, for a hub and a GitHub answer', () => {});
test('getDetailedSync passes fresh to the ask', () => { /* askSync records ask.fresh === true for { fresh: true } */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/gh-cache/conditional-get.test.js`
Expected: FAIL with "getDetailedSync is not a function"

- [ ] **Step 3: Implement.** Move `get`'s body into a private `readSync(apiPath, run, fresh)` that returns `detailOf(...)` (`:310`) on every path: plain → `detailOf(run(['api', apiPath]), null)`; source hit → `detailOf(answer.body, null)`; hub → `detailOf(hubBody(next.hub, apiPath), next.hub)`; direct → `detailOf(settle(...), null)`. `get = (apiPath, run, { fresh = false } = {}) => readSync(apiPath, run, fresh).body`; add `getDetailedSync` to the returned object. Refusal and report behavior unchanged. One header sentence names `getDetailedSync`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/gh-cache/conditional-get.test.js`
Expected: PASS (existing cases included)

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/gh-cache/conditional-get.js tests/bin-lib/gh-cache/conditional-get.test.js
git commit -m "Add getDetailedSync to the conditional getter — the sync read reports where its answer came from"
```

---

### Task 2: `source` on the pr-checks envelope

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/pr-checks/source.js`
- Create: `tests/bin-lib/pr-checks/source.test.js`
- Modify: `plugin/bin/pr-checks.js:21-27` (header), `:77-85` (USAGE), `:204-209` (`report`), `:304-313` (getter wrapper in `run`)
- Modify: `tests/bin-lib/pr-checks/cli.test.js:776-831` (characterization) and new AC2 cases
- Modify: `docs/plugin-structure.md:83` (lib row: `source.js`), `:388` (CLI row's `prints {…}` list — pinned equal to USAGE by `cli.test.js:1136-1165`)

**Interfaces:**
- Consumes: Task 1's `getDetailedSync`.
- Produces (`source.js`): `GITHUB_SOURCE = Object.freeze({ from: 'github', commit: null, checkedAt: null })`; `recordingGetter(getter) -> { get(apiPath, run, opts), records: Array<{ apiPath, from, commit, checkedAt }> }`; `answerSource(records, { pr, headRefOid }) -> { from: 'hub' | 'github', commit: string | null, checkedAt: string | null }`.
- Produces (envelope): every `pr-checks.js` line carries `source: {from, commit, checkedAt}` last (before `logged` under `--run`). Tasks 6-7 read `envelope.source.from` and `envelope.source.checkedAt`.

- [ ] **Step 1: Write the failing tests.** `source.test.js`:

```js
const H = 'c'.repeat(40);
const PULL = 'repos/{owner}/{repo}/pulls/7';
const RUNS1 = 'repos/{owner}/{repo}/commits/' + H + '/check-runs?per_page=100';
const RUNS2 = RUNS1 + '&page=2';
const STAT = 'repos/{owner}/{repo}/commits/' + H + '/status?per_page=100';
const WF = 'repos/{owner}/{repo}/actions/runs?head_sha=' + H + '&per_page=100';
const hub = (apiPath, checkedAt, commit = null) => ({ apiPath, from: 'hub', commit, checkedAt });
test('AC2.1 (unit): all three kinds from the hub give from hub, the oldest checkedAt string as given, and the check-runs commit', () => {
  assert.deepEqual(answerSource([hub(PULL, '2026-12-06T09:14:10Z'), hub(RUNS1, '2026-12-06T09:14:05Z', H), hub(WF, '2026-12-06T09:14:08Z')], { pr: 7, headRefOid: H }),
    { from: 'hub', commit: H, checkedAt: '2026-12-06T09:14:05Z' });
});
test('AC2.2 (unit): GitHub for any one kind, a missing kind, a check-runs commit other than headRefOid, a GitHub page 2 (RUNS2), or an unparseable checkedAt give GITHUB_SOURCE', () => {});
test('AC2.3 (unit): a statuses record from GitHub (STAT) and records for another sha (the base tip) change nothing', () => {});
test('recordingGetter forwards opts only when given, records getDetailedSync answers, records a get-only getter as github, and records nothing on a throw', () => {});
```

`cli.test.js`: add `const GITHUB_SOURCE = { from: 'github', commit: null, checkedAt: null }`; the two characterization assertions (`:818`, `:829`) expect `JSON.stringify({ ...body, source: GITHUB_SOURCE })` (`logged` after it under `--run`). Add:

```js
test('AC2.1: --pr with hub answers for the pull, check-runs and workflow-runs prints source.from hub and the oldest checkedAt', () => {
  // deps.ghCache = { getDetailedSync(apiPath, runCall) { const body = runCall(['api', apiPath]); /* hub for pulls/7, check-runs (commit HEAD), actions/runs with checkedAt 10Z/05Z/08Z; github for status */ }, get() { throw new Error('not used'); } }
  // j.source deepEqual { from: 'hub', commit: HEAD, checkedAt: '2026-12-06T09:14:05Z' }
});
test('AC2.2: any one of the three answered by GitHub prints source github with null commit and checkedAt', () => { /* loop over the three kinds */ });
test('AC2.3: the statuses read answered by GitHub changes neither verdict', () => {});
test('AC2.4: every key the envelope had before keeps its value and order, in both modes', () => { /* Step 1b */ });
```

- [ ] **Step 1b: The public-contract proof test.** For every state in `PR_LINES` and `RUN_LINES` (`cli.test.js:797-811`), run the CLI, parse the printed line, delete only the added keys (`source` now; Task 3 adds `checkCounts` to this strip list), and assert `deepStrictEqual(rest, expected)` and `deepStrictEqual(Object.keys(rest), Object.keys(expected))`, where `expected` is the pre-change body (plus `logged` under `--run`).
  Proof(public-contract): the AC2.4 test strips only the added keys (source, checkCounts) from every characterized --pr and --run state line and deepStrictEquals the remainder, values and key order, against the pre-change RUN_LINES/PR_LINES bodies; Task 7's "pre-existing output keys keep their values" test strips ending, line and source from a ci --pr green read and deepStrictEquals the rest, and the whole line of an unchanged ci --run and agents call, against the pre-change objects (target, state, changed, elapsedSeconds, deadlineEpoch, window, readFailures, conclusion).

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/pr-checks/source.test.js tests/bin-lib/pr-checks/cli.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/pr-checks/source'" and characterization lines lacking `source`

- [ ] **Step 3: Implement.**
  - `answerSource` groups records by path: pull = `apiPath` ending `/pulls/{pr}`; check-runs = containing `/commits/{headRefOid}/check-runs?` (every page); workflow runs = containing `/actions/runs?head_sha={headRefOid}&`. `hub` only when each group is non-empty, every record in the three groups has `from === 'hub'` and a `checkedAt` `Date.parse` reads, and every check-runs record's `commit === headRefOid`; then `commit = headRefOid` and `checkedAt` = the original string with the smallest `Date.parse`. Otherwise a fresh copy of `GITHUB_SOURCE` (also for a null `pr` or `headRefOid`).
  - `recordingGetter(base)`: `get(apiPath, run, opts)` calls `base.getDetailedSync` when it is a function, else `base.get` and records `from: 'github'`; passes `opts` only when not `undefined` (keeps `cli.test.js:1342-1356`'s arity assertions); pushes the record after the call returns; returns the body.
  - `pr-checks.js` `run`: the lazy wrapper (`:310-313`) also forwards `getDetailedSync` to the conditional getter; then `deps.ghCache = recordingGetter(deps.ghCache)`. `report` builds `{ failing: [], pending: [], headRefOid: null, localHead: null, pr: null, ...body, source }` with `source = Array.isArray(deps.ghCache && deps.ghCache.records) ? answerSource(deps.ghCache.records, { pr: out.pr, headRefOid: out.headRefOid }) : { ...GITHUB_SOURCE }`; `logged` is still assigned after.
  - USAGE `:79` and header `:21`: insert `source` right before `logged? (--run only)`, and one line `source: {from: hub|github, commit, checkedAt} — hub only when the pull, check-runs and workflow-runs reads were all answered by the hub for headRefOid`. `docs/plugin-structure.md:388`: the same key in its `prints {…}` list plus that clause; `:83`: `source.js — answerSource/recordingGetter (#6729)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/pr-checks/source.test.js tests/bin-lib/pr-checks/cli.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/pr-checks/source.js tests/bin-lib/pr-checks/source.test.js plugin/bin/pr-checks.js tests/bin-lib/pr-checks/cli.test.js docs/plugin-structure.md
git commit -m "Add source to the pr-checks envelope — hub only when the pull, check-runs and runs reads all came from the hub"
```

---
### Task 3: `checkCounts` on the pr-checks envelope

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/pr-checks/classify.js:291` (export a new pure function; `classifyRollup` untouched)
- Test: `tests/bin-lib/pr-checks/classify.test.js`
- Modify: `plugin/bin/pr-checks.js:296-301` (final `report`), USAGE `:77-85`
- Modify: `tests/bin-lib/pr-checks/cli.test.js:797-811` (bodies) and the AC2.4 strip list
- Modify: `docs/plugin-structure.md:83`, `:388`

**Interfaces:**
- Produces: `checkCounts({ rollup, headRuns }) -> { total, finished, running } | null` in `classify.js` (null when `rollup` is not an array). Envelope key `checkCounts` on every verdict envelope (`pr-checks.js:301`), absent on failed and refused reads. Task 6 reads `checkCounts.total` (finished line), `.finished` (deadline line) and `.running` (failed line). Needed because a `red` envelope carries `pending: []` (`classify.js:234` returns before pending is computed) and `pending`'s value must not change.

- [ ] **Step 1: Write the failing tests.** `classify.test.js`:

```js
test('checkCounts: distinct names over the rollup and the head runs; running = names with any entry not COMPLETED', () => {
  const rollup = [
    { __typename: 'CheckRun', name: 'a', status: 'COMPLETED', conclusion: 'FAILURE' },
    { __typename: 'CheckRun', name: 'b', status: 'COMPLETED', conclusion: 'FAILURE' },
    { __typename: 'CheckRun', name: 'c', status: 'IN_PROGRESS', conclusion: '' },
  ];
  assert.deepEqual(checkCounts({ rollup, headRuns: [] }), { total: 3, finished: 2, running: 1 });
  assert.deepEqual(checkCounts({ rollup: [], headRuns: undefined }), { total: 0, finished: 0, running: 0 });
  assert.equal(checkCounts({ rollup: undefined }), null);
});
```

`cli.test.js`: add `checkCounts` to the `RUN_LINES` bodies right after `headRunCount` — green, red, inherited-red `{ total: 1, finished: 1, running: 0 }`; pending `{ total: 1, finished: 0, running: 1 }`; stale `{ total: 1, finished: 1, running: 0 }` (no `headRunCount`, so last before `source`); no-ci `{ total: 0, finished: 0, running: 0 }`; read-failed, gh-absent, no-pr none. Add `checkCounts` to the AC2.4 strip list.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/pr-checks/classify.test.js tests/bin-lib/pr-checks/cli.test.js`
Expected: FAIL with "checkCounts is not a function"

- [ ] **Step 3: Implement** `checkCounts` over `[...rollup.map(normalizeEntry), ...(headRuns || []).map(normalizeHeadRun)]` (names `!= null`); in `classifyPr` spread `checkCounts: checkCounts({ rollup: view.statusCheckRollup, headRuns })` after `...runCount` at `:301` when non-null. USAGE, header and doc row: `checkCounts?` right after `headRunCount?`, with the line `checkCounts: {total, finished, running} over the head's checks and runs, present on a verdict`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/pr-checks/classify.test.js tests/bin-lib/pr-checks/cli.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/pr-checks/classify.js tests/bin-lib/pr-checks/classify.test.js plugin/bin/pr-checks.js tests/bin-lib/pr-checks/cli.test.js docs/plugin-structure.md
git commit -m "Add checkCounts to the pr-checks envelope — how many checks finished and how many still run"
```

---

### Task 4: `read-refused` state and `--fresh` on pr-checks

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/pr-checks.js:87-106` (parseArgs), `:167` (`DEGRADED`), `:227-233` and `:246-250` and `:295` (refusals), `:317-320` (pass fresh), USAGE `:77-85`, header `:14-27` and `:50-60`
- Modify: `tests/bin-lib/pr-checks/cli.test.js:875-896` (degrade cases), `:1342-1356` (fresh), `:1399-1415` (refusal)
- Modify: `plugin/skills/_shared/pr-check-gate.md:79-85`
- Modify: `tests/pr-check-gate-conformance.test.js:51-56`
- Modify: `docs/plugin-structure.md:388`

**Interfaces:**
- Produces: envelope `{ state: 'read-refused', pr, localHead, reason: <refusal text>, resetAt: <string|null>, …, source }` (`resetAt?` follows `reason?` in USAGE). `pr-checks.js --pr <n> --fresh` reads the pull with `{ fresh: true }`. Task 7's runner passes `--fresh`.

- [ ] **Step 1: Write the failing tests.**

```js
test('AC15.1: --pr 5 with a refusing read prints read-refused with the refusal resetAt and text, exit 0', () => {
  // replaces the #6727 "AC9.1 (AC9.4, pr-checks)" case at :1399, same refusal fixture
  assert.equal(run(['--pr', '5'], h.deps), 0);
  const j = h.json();
  assert.equal(j.state, 'read-refused'); assert.equal(j.resetAt, refused.resetAt); assert.equal(j.reason, refused.text); assert.equal(j.pr, 5);
  // any other failure keeps read-failed and its "PR read failed:" prefix (existing :1412-1414)
});
test('a refused head-runs read is read-refused on a non-red verdict and stays red on a red one', () => { /* ghCache.get throws the refusal only for the actions/runs path */ });
test('--pr 7 --fresh reads the pull with fresh true and no other read carries fresh', () => { /* recordingGhCache from :1336 */ });
test('--fresh with --run is exit 2', () => { /* stderr names "--fresh is valid only with --pr" */ });
```

In `each degrade state logs the SKIP line` (`:877-884`) add a `read-refused` case whose deps override `ghCache.get` to throw the refusal, expecting the line text `read-refused: {refused.text}`.

`tests/pr-check-gate-conformance.test.js`: factor the fail-open assertions (`:52-55`) into `assertFailOpen(bullet)`; its state list adds `'`read-refused`'` and it matches `/\*\*`read-failed`\*\*,? or \*\*`read-refused`\*\*/` (AC15.1: the gate names `read-refused` beside `read-failed`). Go-red: `assert.throws(() => assertFailOpen(bullet.replace(' or **`read-refused`**', '')))`. Twin pin: every state the CLI logs as `SKIP` (`no-pr`, `gh-absent`, `no-ci`, `read-failed`, `read-refused` — the cases of the degrade test above) is named in the bullet.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/pr-checks/cli.test.js tests/pr-check-gate-conformance.test.js`
Expected: FAIL with "'read-failed' !== 'read-refused'" and "unknown argument: --fresh"

- [ ] **Step 3: Implement.**
  - parseArgs: `--fresh` sets `o.fresh = true`; `o.fresh && o.run !== null` → `{ error: '--fresh is valid only with --pr' }`. `run` `:319` → `classifyPr(deps, o.pr, null, null, { fresh: o.fresh === true })`.
  - A helper `refusedBody(n, localHead, e)` returns `{ state: 'read-refused', pr: n, localHead, reason: errText(e), resetAt: e.resetAt ?? null }`. The `readView` catch (`:229-233`) reports it on `e.code === REFUSED_CODE` (replacing #6727's read-failed-with-text branch). The head-runs catch (`:248-250`) also keeps the error; `:295` reports `refusedBody(...)` in place of read-failed when that error is a refusal (same "not red" rule).
  - `DEGRADED` gains `'read-refused'` (SKIP text `condition: pr-checks.js read-refused: {text} → fallback: local verification only`).
  - USAGE: usage line `--pr <n> [--fresh]`; `resetAt?` after `reason?`; state list and SKIP list add `read-refused`; one line `--fresh (--pr only): the pull request read asks the hub to check with GitHub now`. Header comment `:14-27`, `:50-60` and `docs/plugin-structure.md:388` the same.
  - `pr-check-gate.md:79`: `- **`no-pr`**, **`gh-absent`**, **`no-ci`**, **`read-failed`** or **`read-refused`** (and exit 2/3) — fail open`; `:84`: ``read-failed` and `read-refused` are never read as green` plus one clause: ``read-refused` is the machine's GitHub budget refusing the read (`resetAt` says until when)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/pr-checks/cli.test.js tests/pr-check-gate-conformance.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/pr-checks.js tests/bin-lib/pr-checks/cli.test.js plugin/skills/_shared/pr-check-gate.md tests/pr-check-gate-conformance.test.js docs/plugin-structure.md
git commit -m "Report a refused read as read-refused and add --fresh to pr-checks --pr — the gate routes it as read-failed"
```

---

### Task 5: Envelope readers name `read-refused`

**Role:** transcription

**Files:**
- Modify: `plugin/skills/_shared/github-pr-scan.md:43` (net +1 B; see the byte note in Global Constraints)
- Modify: `plugin/skills/dispatch/settle-parked.md:57`
- Modify: `plugin/skills/wrap-up/review-console-interactive.md:47`
- Modify: `tests/display-ci-readers-conformance.test.js:15-58`, `:146-160`
- Waived `tests/bin-lib/skill-audit/context-cost.test.js`: run in Step 4 to prove the composed `pr-scan` bundle stays under the rail (`composedRailViolations`) — read only.
- Waived `plugin/bin/lib/driver/steps.js`: `readCiState` (`:1687-1705`) already maps a state outside `CI_STATES` to `read-failed` — read only.
- Waived `plugin/bin/lib/wrap-up/pack.js`: `:810-819` passes the envelope through as `pack.pr.value.ci`; the console prose edited here decides — read only.
- Waived `plugin/skills/review/code-mode-steps.md`: `:111` routes "not `red`" through `pr-check-gate.md` (Task 4) — read only.
- Waived `github-pr-scan.md`'s item 1 and item 9 scripts (`:72-80`, `:198-202`): `STATUS_BY_STATE.get(state) || 'unavailable'` and the green/no-ci keep-list already fall through — no change.

- [ ] **Step 1: Write the failing tests.** In `assertCiPairings` (`:57`) the read-failed regex becomes `/`read-failed`\/`read-refused`\/`gh-absent` → `unavailable`/`; in `assertPrScanCiPairings` (`:155`) it becomes `/`read-failed`\/`read-refused`\/`gh-absent` → `CI unavailable`/`; the settle-parked needle list (`:42`) and the console needle list (`:21`) add `'read-refused'`. Go-red controls: run `assertCiPairings` and `assertPrScanCiPairings` on the live slice with `'`read-refused`/'` removed and expect a throw (the existing pending→passing control at `:46-49` stays).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/display-ci-readers-conformance.test.js`
Expected: FAIL on the new `read-refused` regexes and needle

- [ ] **Step 3: Edit the three lines exactly.**
  - `github-pr-scan.md:43`: ``read-failed`/`gh-absent` → `CI unavailable`, never passing. The rollup alone reads a partial head run as passing, so this reads the head-sha runs too.` → ``read-failed`/`read-refused`/`gh-absent` → `CI unavailable`, never passing. Head-sha runs are read too: the rollup alone reads a partial run as passing.` (net +1 B; the trimmed sentence has no test pin — `git grep -n -F "partial head run as passing" -- tests` printed nothing while authoring)
  - `settle-parked.md:57`: ``read-failed`/`gh-absent` → `unavailable`.` → ``read-failed`/`read-refused`/`gh-absent` → `unavailable`.`
  - `review-console-interactive.md:47`: ``read-failed`, `gh-absent`, `no-pr`, or a `pack.pr` with` → ``read-failed`, `read-refused`, `gh-absent`, `no-pr`, or a `pack.pr` with`
  Then `wc -c plugin/skills/_shared/github-pr-scan.md` prints 52427.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/display-ci-readers-conformance.test.js tests/bin-lib/skill-audit/context-cost.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/_shared/github-pr-scan.md plugin/skills/dispatch/settle-parked.md plugin/skills/wrap-up/review-console-interactive.md tests/display-ci-readers-conformance.test.js
git commit -m "Name read-refused in the CI readers — it reads as unavailable, like read-failed"
```

---

### Task 6: The endings table as a pure module

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/wait-for/ci-endings.js`
- Create: `tests/bin-lib/wait-for/ci-endings.test.js`

**Interfaces:**
- Produces (pure, no I/O):
  - `CI_PR_POLL_MS = Object.freeze({ hub: 10000, github: 60000 })`, `NO_CHECKS_SECONDS = 360`, `STUCK_WINDOWS = 3`, `MERGE_TAIL = 'the merge step re-reads GitHub itself, so do not re-check by hand'`
  - `prVerdict(envelope) -> { kind: 'end', ending: 'failed' | 'finished' } | { kind: 'wait', noChecks: boolean } | { kind: 'refused', resetAt: string | null, reason: string } | { kind: 'failed-read', reason: string }`
  - `isNoChecks(envelope) -> boolean` — `no-ci`, or `pending` with `pending` an empty array and `headRunCount === 0`
  - `nextPollMs(envelope | null) -> number` — 10000 when `envelope.source.from === 'hub'`, else 60000
  - `headOf(envelope) -> string | null` — `headRefOid` when 40-hex
  - `ciLine(ending, { envelope, nowMs, resetAt, reason }) -> string`
  - `stuckCount(waits, { key, head, window }) -> number` — earlier windows (id ≠ `window`) whose open record has `target: 'ci'` and `key`, and whose **first** close record has `reason: 'deadline'` and `head === head` (a close without `head` is not counted)

The table (closed rule. Exhaustive: these rows are the complete set for `ci --pr`. Refused with a named remedy: any other state is a failed read whose reason is exactly `unknown pr-checks state {state}`. Amendment, not escalation: a plan review that finds another state adds its row here and its test):

| state | `prVerdict` |
|---|---|
| `red`, `inherited-red` | `{ kind: 'end', ending: 'failed' }` |
| `green` | `{ kind: 'end', ending: 'finished' }` |
| `pending` | `{ kind: 'wait', noChecks: isNoChecks(e) }` |
| `no-ci` | `{ kind: 'wait', noChecks: true }` |
| `read-refused` | `{ kind: 'refused', resetAt: e.resetAt ?? null, reason: e.reason when a string, else '' }` |
| `read-failed`, `gh-absent` | `{ kind: 'failed-read', reason: 'the PR checks read is {state}' + (': ' + e.reason when a string) }` (today's wording, `index.js:181`) |
| anything else (`stale`, `no-pr`, …) | `{ kind: 'failed-read', reason: 'unknown pr-checks state {state}' }` |

The lines (exact; `{sha7}` = first 7 of `headRefOid`, or `the PR head` when null; `{src}` = `from the hub, checked {n} s ago` with `n = max(0, round((nowMs - Date.parse(checkedAt)) / 1000))` when `source.from === 'hub'` and `checkedAt` parses, else `read from GitHub`):
- `finished`: `CI finished for {sha7}: all {total} checks passed · {src} · {MERGE_TAIL}` (`all checks passed` without `checkCounts`)
- `failed`: `CI failed for {sha7}: {failing names joined ', '} failed, {running} still running · {src} · {MERGE_TAIL}` (`running` = `checkCounts.running`, else `pending.length`)
- `no-checks`: `No checks for {sha7}: nothing ran for this commit within 360 s · {src} · stop waiting`
- `budget-low`: `GitHub budget low until {resetAt, or 'the reset' when null}: {reason} · then run the wait again`
- `deadline`: `CI still running for {sha7}: {finished} of {total} checks finished when the window closed · {src} · decide whether to wait again` (without `checkCounts`: `{pending.length} checks still running when the window closed`)
- `stuck`: `CI still running for {sha7} after 3 windows on this commit · {src} · report it and do not wait again`

- [ ] **Step 1: Write the failing tests** — one table-driven test over every row above (`stale` → `unknown pr-checks state stale` named `AC9.1 (unit)`), plus:

```js
const H = '9f2c1ab' + '0'.repeat(33);
const NOW = Date.parse('2026-12-07T10:00:02Z');
test('AC5.1 (unit): the finished line reads exactly like the spec example', () => {
  const e = { state: 'green', headRefOid: H, failing: [], pending: [], checkCounts: { total: 7, finished: 7, running: 0 }, source: { from: 'hub', commit: H, checkedAt: '2026-12-07T10:00:00Z' } };
  assert.equal(ciLine('finished', { envelope: e, nowMs: NOW }),
    'CI finished for 9f2c1ab: all 7 checks passed · from the hub, checked 2 s ago · the merge step re-reads GitHub itself, so do not re-check by hand');
});
test('AC4.1 (unit): the failed line names every failing check and how many still run', () => { /* failing a, b; running 1 → includes 'a, b failed, 1 still running' */ });
test('a GitHub source, a future checkedAt and an unparseable checkedAt', () => { /* 'read from GitHub'; 'checked 0 s ago'; 'read from GitHub' */ });
test('AC8.1 (unit): the budget-low line holds the reset time and the refusal text and ends with then run the wait again', () => {});
test('isNoChecks: no-ci, and pending with no entry and headRunCount 0; never with a pending name, headRunCount above 0 or no headRunCount', () => {});
test('AC1.1 AC1.2 (unit): nextPollMs is 10000 for a hub source and 60000 for github, a missing source and null', () => {});
test('stuckCount: counts earlier deadline-first closes with the same key and head; ignores a done-first close, another head, a close without head, another key and the current window', () => {});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/wait-for/ci-endings.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/wait-for/ci-endings'"

- [ ] **Step 3: Implement the exports under Interfaces.** A header comment states the closed rule and that the module is pure.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/wait-for/ci-endings.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/wait-for/ci-endings.js tests/bin-lib/wait-for/ci-endings.test.js
git commit -m "Add the CI wait's endings table — one ending, interval and line per pr-checks state"
```

---
### Task 7: Wire the endings, intervals and fresh first read into the wait

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/wait-for/index.js:38-50` (requires, constants), `:173-214` (`readProblem`/`FAILED_PR_STATES` → `prVerdict`; the `ci` target), `:218-252` (`resolveWindow`), `:283-319` (ctx, `print`, loop)
- Modify: `plugin/bin/lib/wait-for/marker.js:3-11` (header), `:157-177` (`validWait` accepts `first-read`)
- Modify: `plugin/bin/wait-for.js:59-62` (runner passes `--fresh`)
- Modify: `tests/bin-lib/wait-for/cli.test.js:465-475`, `:511-533`, `:742-771`, `:874-895` and new cases
- Modify: `tests/bin-lib/wait-for/marker.test.js`

**Interfaces:**
- Consumes: Task 6's exports; Task 4's `--fresh` and `read-refused`; `REFUSED_CODE` from `../gh-cache/conditional-get`; Task 2's `source` and Task 3's `checkCounts` on the envelope.
- Produces: `resolveWindow(...)` returns `{ ...record, opened: boolean, firstReadAt: number | null }` (`opened` true when this call appended the open record; `firstReadAt` = `at` of the window's `first-read` record). Waits-file record `{ kind: 'first-read', window, at }` (epoch seconds). A `ci` poll result may carry `end: { exit, bound? }` and `nextMs`. Output keys for `ci --pr`: `ending`, `line`, `source`, plus `resetAt` with `budget-low`; `ci --run` gains `ending`/`line`/`resetAt` only with `budget-low`.

The `ci` poll, in order:
1. `fresh = opts.pr !== undefined && ctx.win.opened && ctx.scratch.reads === 0`; `ctx.scratch.reads += 1`; query `{ pr, fresh: true }` only when `fresh`, else `{ pr }` / `{ run }` as today.
2. A runner throw with `err.code === REFUSED_CODE` (the `--run` path), or a `--pr` envelope whose `prVerdict` is `refused`, returns `budget-low` at once — also on the first read: `{ changed: false, state: 'read-refused', extra: { readFailures, ending: 'budget-low', line, resetAt, source? }, end: { exit: 3, bound: 'budget' } }`. No close record, no `first-read` record, `readFailures` unchanged.
3. Shape problems keep today's text; for `--pr` a `failed-read` verdict's `reason` is the problem. A problem on the first read throws `CI read failed: {problem}` (exit 2, as today); later it adds to `readFailures` and the next `--pr` interval is 60000.
4. A good `--pr` read: when `ctx.win.firstReadAt === null`, append `{ kind: 'first-read', window, at: Math.floor(deps.now() / 1000) }` and set it.
5. `--pr` verdict on the last good envelope: `end` → `{ changed: true, …, extra: { …, ending, line }, end: { exit: 0 } }`; `wait` with `noChecks` and `Math.floor(deps.now() / 1000) >= firstReadAt + NO_CHECKS_SECONDS` → ending `no-checks`, exit 0; otherwise `{ changed: false, …, nextMs: nextPollMs(read) }`. `extra.source = last.source ?? null`.
6. `--run` otherwise unchanged (`POLL_MS.ci` 30000).

The loop: `if (res.end) { print(res, res.end.bound); return res.end.exit; }` before the `changed` check; sleep `Math.min(res.nextMs ?? POLL_MS[opts.target], deadlineMs - t, callEnd - m)`.

- [ ] **Step 1: Write the failing tests.** An envelope helper `env(over)` returns `{ state: 'pending', failing: [], pending: ['test'], headRefOid: H, headRunCount: 1, checkCounts: { total: 1, finished: 0, running: 1 }, source: HUB(c), ...over }` with `HUB(c) = { from: 'hub', commit: H, checkedAt: new Date(c.now() - 2000).toISOString() }` and `GH = { from: 'github', commit: null, checkedAt: null }`.

```js
test('AC1.1: hub envelopes sleep 10 000 ms between reads', async (t) => { /* [pending x3, green], hub → c.sleeps deepEqual [10000, 10000, 10000] */ });
test('AC1.2: github envelopes sleep 60 000 ms between reads', async (t) => { /* [pending, pending, green], source GH, --max-seconds 150 → [60000, 60000] */ });
test('AC1.3: ci --run sleeps 30 000 ms whatever its answers carry', async (t) => { /* run answers carrying source hub → [30000, 30000] */ });
test('AC3.1 AC3.2: the first read of a new window is fresh; later reads and a joining call are not', async (t) => {
  // call 1 (--max-seconds 100, GH pending): queries[0] deepEqual { pr: 7, fresh: true }; every later query deepEqual { pr: 7 }
  // call 2 joins the open window: its queries[0] deepEqual { pr: 7 }
});
test('AC4.1: red with two failing checks while a third runs ends failed at once, naming both and one still running', async (t) => {
  // env({ state: 'red', failing: [{ name: 'lint' }, { name: 'unit' }], pending: [], checkCounts: { total: 3, finished: 2, running: 1 } })
  // code 0, out.ending 'failed', c.sleeps.length 0, out.line includes 'lint', 'unit' and '1 still running'
});
test('AC4.2: inherited-red ends failed the same way', async (t) => {});
test('AC5.1: green ends finished with sha7, the source phrase and the merge tail', async (t) => {
  // hub: line includes H.slice(0, 7) and 'from the hub, checked'; GH: 'read from GitHub'; both end with MERGE_TAIL; code 0; ending 'finished'
});
test('AC7.1: no-ci, and pending with no entry and headRunCount 0, end no-checks only once 360 s passed since the first read', async (t) => {
  // --window-seconds 3600 --max-seconds 150, GH: calls 1 and 2 exit 3 bound 'call'; call 3 exits 0 ending 'no-checks'; c.now() - T >= 360000
});
test('AC7.2: pending with one check entry never ends no-checks', async (t) => { /* same schedule, pending ['test'], headRunCount 0 → three exit 3 bound 'call' */ });
test('AC8.1: a read-refused envelope ends budget-low: exit 3, bound budget, resetAt and the line', async (t) => {
  // [pending, { state: 'read-refused', reason: refused.text, resetAt: refused.resetAt, source: GH }] → code 3, bound 'budget', ending 'budget-low',
  // out.resetAt === refused.resetAt, line includes refused.resetAt and refused.text, ends with 'then run the wait again'
});
test('AC8.2: a refusal on the first read is budget-low too, and writes no close and no first-read record', async (t) => {});
test('AC9.1: a stale envelope is a failed read with the reason unknown pr-checks state stale', async (t) => { /* first read → code 2, stderr includes 'unknown pr-checks state stale' */ });
test('ci --run: a refused read ends budget-low with the refusal resetAt, on the first read and on a later one', async (t) => { /* replaces the #6727 case at :874 */ });
test('pre-existing output keys keep their values', async (t) => {
  // all with --window-seconds 1200 (Task 8 moves the ci default):
  // ci --pr 7, first read green: out minus { ending, line, source } deepStrictEqual { target: 'ci', state: 'green', changed: true, elapsedSeconds: 0, deadlineEpoch: T / 1000 + 1200, window: 1, readFailures: 0 }
  // ci --run 99, [in_progress, completed success]: out deepStrictEqual { target: 'ci', state: 'completed', changed: true, elapsedSeconds: 30, deadlineEpoch: T / 1000 + 1200, window: 1, readFailures: 0, conclusion: 'success' }
  // agents --ids a with a final stop present: out deepStrictEqual its #5602 shape (no added key)
});
```

Update existing cases: `:465` expects sleeps `[60000, 40000]` and 3 queries (a sourceless envelope reads as GitHub); `:511` expects queries `[{ pr: 7, fresh: true }, { pr: 7 }, { pr: 7 }]`; the `:523` loop covers `['red', 'inherited-red', 'green']` only (no-ci and stale move to AC7.1 and AC9.1); `:754` expects timeouts `[120000, 60000, 20000]`; `:763` expects `[80000, 20000]`. Beside `:742`: `runRealRunner({ pr: 7, fresh: true }, …)` args end `['--pr', '7', '--fresh']`. `marker.test.js`: a `first-read` line round-trips through `readWaits`; one with a non-integer `at` or no `window` is dropped.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/wait-for/cli.test.js tests/bin-lib/wait-for/marker.test.js`
Expected: FAIL (e.g. sleeps `[30000, 30000, 30000]` where `[10000, 10000, 10000]` is expected; `out.ending` undefined)

- [ ] **Step 3: Implement** the poll and loop above. `marker.js` `validWait` adds `case 'first-read': return isStr(v.window) && Number.isInteger(v.at);` and its header lists the kind. `wait-for.js` runner args: `[pr-checks.js path, '--pr', String(query.pr), ...(query.fresh === true ? ['--fresh'] : [])]`. Remove `FAILED_PR_STATES` (module-internal, not exported); after the change `git grep -n FAILED_PR_STATES -- plugin tests` prints nothing.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/wait-for/cli.test.js tests/bin-lib/wait-for/marker.test.js tests/bin-lib/wait-for/ci-endings.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/wait-for/index.js plugin/bin/lib/wait-for/marker.js plugin/bin/wait-for.js tests/bin-lib/wait-for/cli.test.js tests/bin-lib/wait-for/marker.test.js
git commit -m "Wait for CI by the answer's source — 10 s from the hub, 60 s from GitHub, named endings"
```

---

### Task 8: A 30-minute CI window, the deadline line and `stuck`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/wait-for/index.js:41-44` (constants), `:52-82` (USAGE), `:109` (per-target default), `:307-313` (deadline branch), header `:3-36`
- Modify: `plugin/bin/lib/wait-for/marker.js:9` (header: close record `[,"head"]`)
- Modify: `tests/bin-lib/wait-for/cli.test.js`
- Modify: `docs/plugin-structure.md:138` (lib row: `ci-endings.js`), `:390` (CLI row: endings, intervals, window 1800, `bound: budget`)
- Modify: `docs/journeys/block-on-a-child-agent-ci-or-process-5602.md:35-36` (no longer true: `no-ci` returns at once; "CI polls every 30 s")

**Interfaces:**
- Consumes: Task 6's `stuckCount`, `headOf`, `ciLine`, `STUCK_WINDOWS`; Task 7's `ctx.scratch.good`.
- Produces: `CI_DEFAULT_WINDOW_SECONDS = 1800` (exported beside `DEFAULT_WINDOW_SECONDS`, which stays 1200 for `agents`/`pid`); deadline close record `{ kind: 'close', window, reason: 'deadline', at, head? }` (`head` only for `ci --pr` with a 40-hex head). An open window keeps the deadline it was opened with (the default applies only to a new open record — unchanged code path).

- [ ] **Step 1: Write the failing tests**

```js
test('AC11.1 AC11.2: ci --pr defaults to an 1800 s window, agents to 1200 s', async (t) => { /* out.deadlineEpoch === T / 1000 + 1800; agents T / 1000 + 1200 */ });
test('AC6.1 AC6.2: deadline on the first and second window of one head, stuck on the third, deadline again after the head changes', async (t) => {
  // argv ['ci', '--pr', '7', '--window-seconds', '60', '--max-seconds', '150'], GH pending envelopes, head H, then H2
  // calls 1, 2: code 3, bound 'deadline', ending 'deadline', line includes 'checks finished when the window closed'
  // call 3: code 3, bound 'deadline', ending 'stuck', line includes 'report it and do not wait again'
  // call 4 (runner now returns headRefOid H2): ending 'deadline'; every close record carries its head (readWaits)
});
test('AC6.3: a close record with no head is not counted', async (t) => {
  // seed two open + close(deadline, no head) windows for key pr:7 → the next deadline is ending 'deadline'
  // control: the same seed with head H → ending 'stuck'
});
test('AC8.3: after budget-low the window stays open and a later deadline on that commit counts as the first', async (t) => {
  // call A: [pending, read-refused] → bound 'budget'; call B joins (same deadlineEpoch, window 1), reads pending to the deadline → ending 'deadline';
  // exactly one close record for that window
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/wait-for/cli.test.js`
Expected: FAIL with a deadlineEpoch 1200-vs-1800 mismatch and `ending` undefined on a deadline

- [ ] **Step 3: Implement.** parseArgs default `windowSeconds: target === 'ci' ? CI_DEFAULT_WINDOW_SECONDS : DEFAULT_WINDOW_SECONDS`. Deadline branch: `head = opts.pr !== undefined ? headOf(ctx.scratch.good) : null`; the close gets `...(head ? { head } : {})`; for `--pr`: `earlier = head ? stuckCount(readWaits(sessionId, { tmpDir }), { key, head, window: win.window }) : 0`, `ending = earlier >= STUCK_WINDOWS - 1 ? 'stuck' : 'deadline'`, and `ending` and `line` go into `res.extra` before `print(res, 'deadline')`. USAGE `:53` → `[--window-seconds <n>=1800 for ci, 1200 for agents and pid (<=3600)]`; `:62-63` → `ci --pr`'s endings (`failed`, `finished`, `no-checks` exit 0; `deadline`, `stuck` exit 3 bound deadline; `budget-low` exit 3 bound budget) and intervals (10 s hub, 60 s GitHub; `--run` 30 s); `:72-78` output keys add `ending`, `line`, `source`, `resetAt` and the `bound` value `budget`; keep the sentence "150 s, and a ci call up to 170 s" (pinned at `cli.test.js:774`). `wait-for.js:5` header and both docs rows the same. Journey `:35-36`: `ci --pr` ends on an ending (`no-ci` after 360 s) and reads every 10 s (hub) or 60 s (GitHub); `ci --run` every 30 s.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/wait-for/cli.test.js tests/bin-lib/wait-for/ci-endings.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/wait-for/index.js plugin/bin/lib/wait-for/marker.js tests/bin-lib/wait-for/cli.test.js docs/plugin-structure.md docs/journeys/block-on-a-child-agent-ci-or-process-5602.md
git commit -m "Give the CI wait a 30-minute window and a stuck ending — the third deadline on one head says report it"
```

---

### Task 9: `--until-deadline` (form follows Task 0)

**Role:** integration

The form this task builds follows Task 0's recorded result (`TASK0-RESULT` above), which the orchestrator fills in before dispatch: `--until-deadline` is for the initiators Task 0 recorded as safe for a background call; USAGE names the background form for those and the foreground re-issued form for the rest. Not dispatched when Task 0 found neither initiator safe.

**Files:**
- Modify: `plugin/bin/lib/wait-for/index.js:52-82` (USAGE), `:93-132` (parseArgs), `:280-281` (`callEnd`)
- Modify: `plugin/bin/wait-for.js:4-13` (header)
- Modify: `tests/bin-lib/wait-for/cli.test.js`
- Modify: `docs/plugin-structure.md:390`
- Waived `docs/reference/blocking-wait-probe.md`: written by the orchestrator in Task 0; this task's AC16 test only reads it.

**Interfaces:**
- Produces: `opts.untilDeadline === true`; with it `callEnd = Infinity` (the window deadline and the endings still end the call; a ci read's timeout stays `min(callEnd, deadline) + POLL_GRACE_MS`, so it is deadline-bound).

- [ ] **Step 1: Write the failing tests**

```js
test('AC10.1 AC10.2: --until-deadline reads past the call bound and ends only on an ending; without it the call ends at bound call', async (t) => {
  // GH pending x5 then green: ['ci', '--pr', '5', '--until-deadline'] → code 0, ending 'finished', c.now() - T > 100000
  // ['ci', '--pr', '5'] with the same runner → code 3, bound 'call'
});
test('AC10.3: --until-deadline with agents or pid, or with --max-seconds, is exit 2 with the usage', async (t) => {
  // ['agents', '--ids', 'a', '--until-deadline'], ['pid', '--pid', '42', '--until-deadline'], ['ci', '--pr', '5', '--until-deadline', '--max-seconds', '50'] → code 2, stdout ''
});
test('AC16.1: the probe doc holds Task 0 for both initiators and USAGE names the form it allows', () => {
  // docs/reference/blocking-wait-probe.md includes '## Background-call probe (#6729)', 'Top-level session' and 'Task-dispatched subagent'
  // USAGE includes Task 0's FORM sentence (the indented block under TASK0-RESULT), verbatim
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/wait-for/cli.test.js`
Expected: FAIL with "unknown flag: --until-deadline"

- [ ] **Step 3: Implement.** parseArgs, before the unknown-flag check: `--until-deadline` takes no value; a repeat is `--until-deadline given more than once`; `target !== 'ci'` → `--until-deadline is only for ci`; with `--max-seconds` → `--until-deadline and --max-seconds cannot be combined`. USAGE gains (the orchestrator fills the bracket from Task 0 before dispatch):

```
  --until-deadline     ci only: no call bound; the call runs until an ending (deadline, stuck and
                       budget-low included) and prints one line. Start it as a background Bash call.
                       {Task 0's FORM sentence, verbatim — the indented block under TASK0-RESULT}
```

The `wait-for.js` header and the docs row name the flag and the same form.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/wait-for/cli.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/wait-for/index.js plugin/bin/wait-for.js tests/bin-lib/wait-for/cli.test.js docs/plugin-structure.md
git commit -m "Add --until-deadline to wait-for.js ci — one background call for the whole CI wait"
```

---
### Task 10: The hook asks a watch as a watch and refuses it with the wait

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/gh-cache/agent-ask.js:85-89` (`buildAsk` takes `watch`)
- Modify: `plugin/bin/lib/hooks/gh-read-gate.js:155-169` (`groupRead` marks a watch), `:262-333` (`checkGhReadGate`), `:335` (exports), header `:3`
- Modify: `plugin/bin/lib/hooks/pre-tool-use.js:2653-2654` (deps comment), `:2673` (pass `pluginRoot`)
- Modify: `tests/bin-lib/hooks/gh-read-gate.test.js:62`, `:79`, `:102-106`, `:321-330`
- Modify: `tests/hooks-gh-read-gate.test.js:63-77`
- Waived `tests/fixtures/github-read-wire.json`: the spec's Gotcha asks to verify it holds `readAskWatch` (`watch: true`) and `readAnswerWatchRefused` (`reason: "watch"`); verified while authoring (both present), and this task's tests quote both objects — read only.

**Interfaces:**
- Produces: `buildAsk({ url, api, origin, fresh, session, detail, watch })` adds `watch: true` only when `watch === true` (the fixture's `readAskWatch`: "sent only as true"). `typedReads` returns `{ url, api, detail, watch: true }` for `gh run watch …`, and for `gh pr checks …` whose words — before `--`, and not a flag's value per `readArgs`'s `at` — hold `--watch` or `--watch=true`; every other read is unchanged (no `watch` key). `waitTarget(read) -> 'ci --pr {n}' | 'ci --pr <number>' | 'ci --run {id}' | 'ci --run <number>'` (from the URL's `/pulls/(\d+)$` or `/actions/runs/(\d+)$`) and `waitLine(root, target) -> 'use the wait: node "' + root + '/bin/wait-for.js" ' + target + ' waits for CI without polling GitHub'`, both exported for Task 11. `checkGhReadGate` takes `deps.pluginRoot` (default the literal `${CLAUDE_PLUGIN_ROOT}`).
- Deny rule: for a read with `watch: true`, an answer where `agentAsk.isAnswer(answer) && answer.answer === 'refused' && answer.reason === 'watch'` returns `{ deny: waitLine(root, waitTarget(read)) }` — the agent's `text` is ignored. Every other answer, an answer `isAnswer` rejects, `NO_ANSWER`, `NO_GATE` and a throw keep today's handling (a budget refusal still denies with its own text).

- [ ] **Step 1: Write the failing tests.** In-process (`gh-read-gate.test.js`): the `AC13_ROWS` tuple takes an optional fifth `watch` value and the `:104` assertion adds `watch: true` when it is set; rows `:62` (`gh run watch 123`) and `:79` (`gh pr checks -i 10 5 --watch`) set it; new rows `gh pr checks 5 --watch=true` (watch), `gh pr checks 5 --watch=false` and `gh pr checks 5 -- --watch` (no `watch` key). Replace `:321-330`:

```js
const LINE = (target, root = '${CLAUDE_PLUGIN_ROOT}') => 'use the wait: node "' + root + '/bin/wait-for.js" ' + target + ' waits for CI without polling GitHub';
test('AC12.1 AC12.2 AC12.3 (in-process): a watch refusal denies watch commands with the composed line; a plain gh pr checks runs', () => {
  // 'gh pr checks 5 --watch' → { deny: LINE('ci --pr 5') }; 'gh pr checks --watch' → LINE('ci --pr <number>');
  // 'gh run watch 77' → LINE('ci --run 77'); 'gh pr checks 5' → {}; readAnswerRefused on 'gh issue view 5' still denies with its text
});
test('AC12.4 (in-process): another reason, no reason, a shape isAnswer rejects ({ answer: "refused", reason: "watch" } without text) and a throwing askSync let the watch run', () => {});
test('the deny line uses deps.pluginRoot', () => { /* deps.pluginRoot '/p/root' → LINE('ci --pr 5', '/p/root') */ });
```

Real entry (`hooks-gh-read-gate.test.js`; `gateEnv(agent)` plus `CLAUDE_PLUGIN_ROOT: '/p/root'`), replacing the #6727 "AC15.2" case:

```js
test('AC12.1 AC12.2 AC12.5: readAnswerWatchRefused denies gh pr checks 5 --watch, --watch=true and gh run watch 77; the ask carries watch true', ...);
  // reason includes 'wait-for.js" ci --pr 5' (and 'ci --run 77');
  // agent.asks[0] deepEqual { ...wire.readAskWatch, url: 'https://api.github.com/repos/acme/widgets/pulls/5', api: 'graphql', detail: 'pr checks' }
test('AC12.3 AC12.5: gh pr checks 5 runs under readAnswerWatchRefused and its ask has no watch key', ...);
test('AC12.4: a go_ahead answer and a never-acknowledging agent let the watch commands run', ...);
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/gh-read-gate.test.js tests/hooks-gh-read-gate.test.js`
Expected: FAIL (rows missing `watch: true`; `{}` where a deny is expected)

- [ ] **Step 3: Implement** per Interfaces. The ask passes `watch: read.watch === true`. `pre-tool-use.js:2673`: `checkGhReadGate(ctx, { pluginRoot: pluginRoot(ctx.env), ...deps })`; add `pluginRoot` to the deps list in the comment at `:2653` and in the comment above `checkGhReadGate` (`gh-read-gate.js:282-285`), and change that comment's "`refused` with reason `watch` … the command runs" outcome.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/hooks/gh-read-gate.test.js tests/hooks-gh-read-gate.test.js tests/bin-lib/gh-cache/agent-ask.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/gh-cache/agent-ask.js plugin/bin/lib/hooks/gh-read-gate.js plugin/bin/lib/hooks/pre-tool-use.js tests/bin-lib/hooks/gh-read-gate.test.js tests/hooks-gh-read-gate.test.js
git commit -m "Refuse a typed gh watch command with the wait — the hook asks it as a watch and writes its own line"
```

---

### Task 11: The hint on a third `gh pr checks`

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/hooks/checks-count.js`
- Modify: `plugin/bin/lib/hooks/gh-read-gate.js:311-329` (after the ask loop)
- Modify: `tests/bin-lib/hooks/gh-read-gate.test.js` (hint cases and `countCheck` unit cases)
- Modify: `docs/hooks.md:171-181` ("GitHub read gate": the watch ask, the composed refusal, the hint, the count file and their fail-open cases)
- Modify: `plugin/bin/lib/hooks/pre-tool-use.js` (`run()` / `withGuardRewrite` `:2715-2724`: a gate result's `context` becomes `hookSpecificOutput.additionalContext`, merged with the guard rewrite)
- Moved to Task 13: `docs/plugin-structure.md:31` (`typedReads` `{ url, api, detail, watch? }`; `checks-count.js`) — keeps this task at five files.

**Interfaces:**
- Consumes: Task 10's `waitLine`, `waitTarget`.
- Produces: `checksCountPath(sessionId, { env }) -> string | null` (null for an id outside `SESSION_ID_RE` from `../wait-for/marker`); `countCheck(sessionId, key, { env, nowSec, windowSec = 300, constants = fs.constants }) -> number | null` — reads the file the way `wait-for/marker.js:93-123` reads (a symlink, a non-file, an unreadable, replaced or foreign-owned file → `null`), treats a missing file or unparseable / non-object JSON as `{}`, drops every key's entries older than `nowSec - windowSec`, appends `nowSec` under `key`, writes with `O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW | O_NONBLOCK` and mode `0o600` (foreign-owner check on the fd before writing), and returns that key's count; any throw → `null`. `env` is required (`ctxLib.assertEnvObject`); the directory is `envTmpdir(env)`.
- Gate rule: after the asks, when no deny was returned and the payload's `session_id` is non-empty, each read with `detail === 'pr checks'` counts once under the number from `/\/pulls\/(\d+)$/` or `_`; the first count `>= 3` returns `waitLine(root, waitTarget(read))` as `context` (beside any slowed-read `notice`, which stays `systemMessage`), returned even when no hold happened. `pre-tool-use.js` turns a gate result's `context` into `hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext }` on the allowed call, and `withGuardRewrite` merges the guard normalizer's rewrite into that same `hookSpecificOutput` instead of returning early when one is present (pre-tool-use-gate-exemptions' second remedy). A lost update between two hooks is accepted. (Plan review, low: a watch command the agent let run also has `detail` `pr checks` and counts toward the hint; kept — it is a typed `gh pr checks`.)

- [ ] **Step 1: Write the failing tests** (ctx env `baseEnv({ TMPDIR: dir, TEMP: dir, TMP: dir })` on a fresh `scratchDir`; answers `readAnswerGoAhead`; `now` advancing 10 s per call):

```js
test('AC13.1 AC13.2: the third gh pr checks 5 within 300 s runs with the hint line; the first two carry none', () => {
  // {}, {}, { context: LINE('ci --pr 5') }; the file is path.join(dir, 'ct-gh-checks-' + SESSION + '.json')
});
test('AC13.1 through the hook: the third call returns hookSpecificOutput.additionalContext with the line, and a call the guard normalizer rewrites keeps its updatedInput beside it', () => {
  // run() on a third `gh pr checks 5` → json.hookSpecificOutput.additionalContext === LINE('ci --pr 5'), no permissionDecision deny
  // the same with a Bash command the guard normalizer respells → hookSpecificOutput carries both updatedInput and additionalContext
});
test('AC13.3: a third gh pr checks 6 in the same window carries none', () => { /* 5, 5, 6 → third {} */ });
test('AC13.4: an unwritable count-file dir, or a count file replaced by a symlink, gives no hint and blocks nothing', { skip: process.platform === 'win32' && 'chmod/symlink' }, () => {
  // chmod 0o500 dir → three {}; a symlink at the path to another file → three {} and the target's bytes unchanged
});
test('no session id gives no hint and writes no file', () => {});
test('countCheck drops entries older than 300 s and keeps keys apart', () => {});
test('countCheck treats unparseable JSON as empty and rewrites it', () => {});
test('two gh pr checks 5 in one command count twice', () => {});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/hooks/gh-read-gate.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/hooks/checks-count'" (or `{}` where the notice is expected)

- [ ] **Step 3: Implement** per Interfaces. `docs/hooks.md`: the outcomes bullet now says a `refused` answer with `reason: "watch"` on a watch command (`gh pr checks … --watch` / `--watch=true`, `gh run watch`, asked with `watch: true`) denies with the composed line (exact text from Global Constraints) and any other answer runs; a new bullet "The hint" (count file path and shape, 300 s, third, returned to the model as `additionalContext` with the allowed call, fail-open on no session id or an unreadable, unwritable or symlinked file). `docs/plugin-structure.md:31` as listed.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/hooks/gh-read-gate.test.js tests/hooks-gh-read-gate.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/hooks/checks-count.js plugin/bin/lib/hooks/gh-read-gate.js plugin/bin/lib/hooks/pre-tool-use.js tests/bin-lib/hooks/gh-read-gate.test.js docs/hooks.md
git commit -m "Hint the wait on a session's third gh pr checks in five minutes — the command still runs"
```

---

### Task 12: close-out-update.md waits with the wait (form follows Task 0)

**Role:** integration

The form this text names follows Task 0's recorded result (`FORM-TOP-LEVEL` above), which the orchestrator fills in before dispatch: the background `--until-deadline` call when Task 0 found it safe for a top-level session (and Task 9 shipped), else the foreground call re-issued until an ending.

**Files:**
- Modify: `plugin/skills/dispatch/close-out-update.md:17`, `:141-145`
- Modify: `tests/close-out-pr-state-contract-conformance.test.js:186-191` (pins), `:298-305` (`PINS_4317`, if it lists `watch-timeout`), `:355-360` (mutations)
- Waived `plugin/skills/_shared/pr-first-merge-appendix.md`: `:86` quotes `gh pr checks {n} --watch --fail-fast`'s output as a signature and runs nothing — read only.

Failure-path table for the new step-6 call (the text written in Step 3 must route every row):

| Call | Failure mode | Next move | Log line |
|---|---|---|---|
| `wait-for.js ci --pr {number}` (either form) | exit 0, `ending` `finished` / `failed` / `no-checks` | continue to `close-out.md` step 1's read, which decides | none (the read reports) |
| same, foreground form | exit 3, `"bound":"call"` | re-issue the same call (joins its window) | none |
| same | exit 3, `ending` `deadline` / `stuck` | stop the candidate | `stopped: CI pending after update` with the output's `line` |
| same | exit 3, `"bound":"budget"` (`budget-low`) | stop the candidate | `stopped: CI pending after update` with the output's `line` (it names the reset time) |
| same | exit 2 | the file's existing rule (`close-out-update.md:14-15`): stops the candidate | `stopped: update failed — command failed` |

- [ ] **Step 1: Write the failing tests.** Re-point the step-6 pins: `head-before-ci` and `head-run-first` take the second anchor `'wait-for.js" ci --pr {number}'`; `empty-runs-continue`'s regex reads `so continue to the wait and step 1's read`; `head-after-ci` takes the first anchor `'wait-for.js" ci --pr {number}'`; `watch-timeout` becomes `wait-ending`, matching `/`node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/wait-for\.js" ci --pr \{number\}[^`]*`[\s\S]{0,400}`deadline`, `stuck` or `budget-low`[\s\S]{0,80}`stopped: CI pending after update`/` plus the chosen form's literal (`--until-deadline` and `background`, or `re-issued while it exits 3 with `"bound":"call"``), with its mutation row dropping the ``deadline`, `stuck` or `budget-low`` clause. Add:

```js
const PRE_CHANGE_STEP6 = '   Then wait with `gh pr checks {number} --watch` as its own Bash call with an explicit long timeout (the tool\'s maximum) — the one place close-out waits,';
function assertNoWatch(text) { assert.ok(!text.includes('--watch'), 'close-out-update.md names no --watch'); }
test('AC14.1: step 6 names wait-for.js ci --pr and the file holds no --watch', () => {
  assert.match(stepSpan(UPDATE, 6), /wait-for\.js" ci --pr \{number\}/); // the file's own step-span helper
  assertNoWatch(UPDATE);
  assert.throws(() => assertNoWatch(PRE_CHANGE_STEP6)); // go-red on the frozen pre-change line
});
test('AC16.1 (close-out): step 6 names the form Task 0 allows', () => { /* the chosen form's literal, as above */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/close-out-pr-state-contract-conformance.test.js`
Expected: FAIL with "pin head-before-ci" and "close-out-update.md names no --watch"

- [ ] **Step 3: Edit.** `:17`: ``gh pr update-branch`, `gh run list` and `gh pr checks --watch` have no MCP mapping` → ``gh pr update-branch`, `gh run list` and `wait-for.js ci --pr`'s `gh api` reads have no MCP mapping`. `:141` "A watch started straight after a push" → "A wait started straight after a push"; `:143` "so continue to the watch and step 1's read" → "so continue to the wait and step 1's read"; the `:144-145` sentence becomes ONE of (the orchestrator picks per Task 0):
  - background: `Then wait with `node "${CLAUDE_PLUGIN_ROOT}/bin/wait-for.js" ci --pr {number} --until-deadline`, started as one background Bash call — the one place close-out waits, since the update itself created the pending state — and read the `ending` of the one JSON line it prints: `finished`, `failed` or `no-checks` continue below; `deadline`, `stuck` or `budget-low` stop the candidate (`stopped: CI pending after update`, with the output's `line`).`
  - foreground: `Then wait with `node "${CLAUDE_PLUGIN_ROOT}/bin/wait-for.js" ci --pr {number}` as its own foreground Bash call with no `timeout`, re-issued while it exits 3 with `"bound":"call"` — the one place close-out waits, since the update itself created the pending state — and read its `ending`: `finished`, `failed` or `no-checks` continue below; `deadline`, `stuck` or `budget-low` stop the candidate (`stopped: CI pending after update`, with the output's `line`).`
  The following "re-check `headRefOid` … since a push may have landed during the wait" clause stays.

- [ ] **Step 4: Verify.**

Run: `git grep -n -F -e '--watch' -- plugin/skills/dispatch/close-out-update.md`
Expected: no output, exit 1. (Absence-grep control, run while authoring this plan on the unchanged file: it printed lines 17 and 144.)

Run: `node --test tests/close-out-pr-state-contract-conformance.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/dispatch/close-out-update.md tests/close-out-pr-state-contract-conformance.test.js
git commit -m "Wait for CI in close-out with wait-for.js ci --pr — read its ending instead of a watch's exit"
```

---

### Task 13: Release recovery line and the dispatch-core sentence

**Role:** transcription

**Files:**
- Modify: `plugin/skills/release/execute.md:322`
- Modify: `plugin/skills/_shared/subagent-dispatch-core.md:119-125`
- Modify: `docs/plugin-structure.md:31` (moved from Task 11: `typedReads` `{ url, api, detail, watch? }`; the `checks-count.js` module)
- Modify: `tests/foreground-execution-instruction.test.js:902-912` (`BOUNDED_POLLING`)
- Modify: `tests/release-block-prose-conformance.test.js` (one new case)
- Waived `tests/bin-lib/skill-audit/context-cost.test.js`: run in Step 4 to prove the composed `review-dispatch` bundle stays under the rail — read only.

- [ ] **Step 1: Write the failing tests.** `BOUNDED_POLLING` gains `[/To\s+wait\s+for\s+a\s+pull\s+request's\s+CI,\s+call\s+`ci\s+--pr`,\s+never\s+a\s+watch\s+command\s+or\s+a\s+sleep\s+loop/, 'a pull request CI wait is ci --pr, never a watch or a sleep loop']`, `[/3\s+with\s+`"bound":"budget"`\s+means\s+call\s+again\s+after\s+its\s+`resetAt`/, 'exit 3 with a budget bound means call again after resetAt']` and `[/Its\s+bound\s+is\s+its\s+window\s+\(30\s+minutes\s+for\s+`ci`/, 'the ci window is 30 minutes']` (the existing `missingFactsOf` / `assertEachPatternGoesRed` test at `:915-919` covers both, go-red included; each pattern must match exactly once in the paragraph). `release-block-prose-conformance.test.js`:

```js
function assertRecoverWait(text) { assert.match(text, /hook is still running; recover: node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/wait-for\.js" ci --run \{databaseId\}/); }
test('the still-running PARTIAL line recovers with wait-for.js ci --run, not gh run watch', () => {
  const t = readText(EXECUTE_MD); // plugin/skills/release/execute.md, through the file's existing reader
  assertRecoverWait(t);
  assert.ok(!t.includes('gh run watch'));
  assert.throws(() => assertRecoverWait('PARTIAL: v{version} is tagged and released but the release: published hook is still running; recover: gh run watch {databaseId} --repo {owner}/{repo}'));
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/foreground-execution-instruction.test.js tests/release-block-prose-conformance.test.js`
Expected: FAIL naming the two new facts and the recover line

- [ ] **Step 3: Edit.** Before editing, `git grep -n -F "20-minute window and its output line" -- tests plugin` (authoring run: only `subagent-dispatch-core.md:125`; none of the other phrases this step trims has a test pin either). `execute.md:322` → `PARTIAL: v{version} is tagged and released but the release: published hook is still running; recover: node "${CLAUDE_PLUGIN_ROOT}/bin/wait-for.js" ci --run {databaseId}`. In `subagent-dispatch-core.md`'s Bounded polling paragraph (`:115-133`) make exactly these two replacements — net −7 B, measured while authoring (the `review-dispatch` composed bundle sits 4 B under the rail, so the paragraph must not grow); every `BOUNDED_POLLING` pattern still matches exactly once (checked while authoring):
  - `ends the wait unresolved. Its bound is its 20-minute window and its output line is its log line;` →
    `ends the wait unresolved. To wait for a pull request's CI, call `ci --pr`, never a watch command or a sleep loop; 3 with `"bound":"budget"` means call again after its `resetAt`. Its bound is its window (30 minutes for `ci`, 20 for `pid`) and its output line is its log line;`
  - `Cap the loop to a fixed iteration count rather than leaving it open-ended; `release/execute.md`'s re-render poll already uses 20-second intervals for up to 15 attempts (5 minutes) and is a reasonable default to copy rather than re-derive. When the bound is exhausted without the condition resolving, that is a **re-arm**, not a failure: run the same bounded loop again as an explicit new attempt and say so, rather than silently extending the original wait or escalating to backgrounding instead.` →
    `Cap the loop at a fixed iteration count (`release/execute.md`'s re-render poll: 20-second intervals, 15 attempts). An exhausted bound is a **re-arm**, not a failure: run the same bounded loop again as an explicit new attempt and say so, never silently extending the original wait or escalating to backgrounding.`
  Keep the file's existing line wrapping style (hard-wrapped near 100 columns); the byte count is what is fixed.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/foreground-execution-instruction.test.js tests/release-block-prose-conformance.test.js tests/bin-lib/skill-audit/context-cost.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add docs/plugin-structure.md plugin/skills/release/execute.md plugin/skills/_shared/subagent-dispatch-core.md tests/foreground-execution-instruction.test.js tests/release-block-prose-conformance.test.js
git commit -m "Name the CI wait in the release recovery line and dispatch core — never a watch command or a sleep loop"
```

---

## Acceptance-criterion coverage

| Clause | Task (test) |
|---|---|
| AC1.1, AC1.2, AC1.3 | Task 7 (units: Task 6) |
| AC2.1, AC2.2, AC2.3, AC2.4 | Task 2 (Task 3 extends the AC2.4 strip list) |
| AC3.1, AC3.2 | Task 7 (the `--fresh` flag itself: Task 4) |
| AC4.1, AC4.2 | Task 7 (line unit: Task 6) |
| AC5.1 | Task 7 (exact example: Task 6) |
| AC6.1, AC6.2, AC6.3 | Task 8 |
| AC7.1, AC7.2 | Task 7 |
| AC8.1, AC8.2 | Task 7 |
| AC8.3 | Task 8 |
| AC9.1 | Task 7 (unit: Task 6) |
| AC10.1, AC10.2, AC10.3 | Task 9 |
| AC11.1, AC11.2 | Task 8 |
| AC12.1, AC12.2, AC12.3, AC12.4, AC12.5 | Task 10 |
| AC13.1, AC13.2, AC13.3, AC13.4 | Task 11 |
| AC14.1 | Task 12 |
| AC15.1 | Task 4 |
| AC16.1 | Task 0 (the doc), Task 9 (USAGE), Task 12 (close-out) |
