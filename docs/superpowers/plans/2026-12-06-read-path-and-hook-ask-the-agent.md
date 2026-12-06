# Read path and hook ask the agent — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before a GitHub read, the scripted read path (`conditional-get.js`) and the PreToolUse hook ask the machine's agent over a Unix-domain socket and act on its answer (hub body, go ahead after a delay, refused), falling back to a direct read on every failure; plus a `gh-read.js` command for an issue's or a pull request's named fields.

**Architecture:** One client (`agent-ask.js`) over one transport (`agent-transport.js`), used three ways: `getAsync` awaits it; the sync `get` and the hook ask through a short child (`agent-ask-child.js`, `spawnSync`) because their callers are synchronous; a NO_ANSWER report goes out through a detached child nobody waits for. Every shape on the wire is quoted from `tests/fixtures/github-read-wire.json`, a verbatim copy of thn-inc/dispatch's fixture.

**Tech Stack:** Node 18+ built-ins only (`net`, `child_process`, `Atomics.wait` for a sync sleep), `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-06T131517-spec-6727/work/6727-spec.md` (record #6727)

Scope keywords: conditionalGetter

Waived docs/journeys/run-many-sessions-under-one-github-rate-limit-6658.md: the journey for #6658's read path; `/claude-tweaks:build` Common Step 6 (`/claude-tweaks:journeys`) decides whether this change updates it — no plan task edits it.
Waived docs/superpowers/plans/2026-12-05-github-api-call-cuts.md: #6658's shipped plan, history.
Waived plugin/bin/lib/pr-checks/ready-run.js: read only — Task 5's AC9.3 test drives its existing failed-read path.
Waived plugin/bin/lib/verify/ci-source.js: read only — Task 5's AC9.3 test drives its existing failed-read path.
Waived plugin/bin/wait-for.js: read only — Task 5's AC9.2 test drives its existing failed-read path; its source does not change.
Waived docs/reference/github-reads.md: a thn-inc/dispatch file, read at plan time (Spec Step 3's transport assumption, confirmed and logged); nothing in this repository changes.
Waived plugin/skills/_shared/pr-first-merge.md: read at plan time for the spec's gate-authoring trace — its typed `gh pr view`/`gh pr checks` reads are on Task 7's list and pass the hook like any typed read; skill text changes belong to the part "Skill text uses the read path for named states".

## Global Constraints

- Node 18+, no npm dependencies (package.json has none; keep it that way).
- Socket path: `$XDG_CONFIG_HOME/cc/github-gate.sock`, else `~/.config/cc/github-gate.sock` (spec, confirmed against thn-inc/dispatch main `docs/reference/github-reads.md` "The wire" on 2026-12-06).
- Timeouts: `ackMs = 200`, `answerMs = 5000`; sync child killed at `2000 + ackMs + answerMs` ms; child `maxBuffer` 8 MB (answers up to 4 MB); per-process wait total 120 000 ms.
- `MAX_HOOK_HOLD_MS` is exactly one of `0`, `5000`, `20000`, `60000`, decided by Task 1's measurement.
- The wire is never retyped: every test builds its asks, answers and reports from the fixture objects (`readAsk`, `readAcknowledged`, `readAnswerHub`, `readAnswerGoAhead`, `readAnswerGoAheadSlowed`, `readAnswerRefused`, `readAnswerWatchRefused`, `directReadReport`), stripping only `$comment`.
- Refusal error: `code: 'GITHUB_READ_REFUSED'`, `message` = answer `text`, plus `api`, `percent`, `resetAt`.
- Hub non-2xx: throw `gh api {path}: HTTP {status}` with `status` and the answer's `body` as `stdout`.
- Every failure path (no agent, slow agent, unreadable answer, hook error) ends in the read going to GitHub as today. A hook deny is `permissionDecision: 'deny'` on stdout with exit 0 (`denyResult` in `pre-tool-use.js`); every error in the gate allows.
- Hook event code reads only the injected `ctx.env`, never `process.env` (the env tripwire in `tests/helpers/hook-event.js` rejects a real-`process.env` read).
- Every `spawn`/`spawnSync`/`execFileSync` under `plugin/bin` passes `windowsHide: true`; filesystem existence checks go through `plugin/bin/lib/path-guard` (`lstatType`), never a bare `fs.existsSync`.
- `bash-prefilter.js` stays dependency-light: the new rule is a word test, and neither `gh-read-gate.js` nor `agent-ask.js` is required from it.
- Take `platform` and `env` as parameters in the client, the transport and the gate (repository skill `windows-checkout-test-parity`).
- Test hermeticity: `tools/run-tests.js` sets `CT_GITHUB_GATE=off` for every file, beside its `CT_GH_CACHE_DIR=off`; `defaultTransport` with `env.CT_GITHUB_GATE === 'off'` returns no transport (NO_GATE). A test that exercises the gate builds its env explicitly without that key.
- Commit style for hand-written commits: `{Verb} {what} — {detail}`, ending with the `Claude-Session:` trailer the controller supplies.

Governing project-skill rules (quoted verbatim): see the `## Governing rules` appendix at the end of this plan — every task's implementer reads the sections naming its files.

## Measured facts this plan relies on (probed 2026-12-06)

- `GH_DEBUG=api` per command (gh, this machine): `gh issue view` → `/graphql`; `gh issue list` → `/graphql`; `gh pr view` → `/graphql`; `gh pr list` → `/graphql`; `gh pr checks` → `/graphql` ×4; `gh pr diff` → `/graphql` then `/repos/{o}/{r}/pulls/{n}`; `gh run list` → `/repos/{o}/{r}/actions/runs?…` + `/actions/workflows?…`; `gh run view` → `/repos/{o}/{r}/actions/runs/{id}?…`; `gh repo view` → `/graphql`; `gh label list` → `/graphql`; `gh release view` → `/repos/{o}/{r}/releases/latest`; `gh search issues` → `/graphql` + `/search/issues?…`; `gh api rate_limit` → `/rate_limit`. So a typed read's `api` is the budget gh actually spends (Task 7's table), not `rest` across the board.
- `gh issue view 6658 --json labels` items are `{id, name, description, color}` where `id` is REST's `node_id`; open issue 6727: `gh` `stateReason: ""` vs REST `state_reason: null`; `closedAt: null` both. So `readIssueRest` maps labels to `{ id: node_id, name, description, color }` and `stateReason` to `state_reason ? state_reason.toUpperCase() : ''` — the spec's `{ name, description, color }` would fail its own criterion 11 (logged as a premise refinement).
- `store.js`'s `repoKey({ cwd, repo, env })` gives `host/owner/name` from the origin remote with no `gh` call; `repo-identity.js` calls `gh repo view` on a miss — a GitHub read inside the read gate. The hook uses `repoKey` (the key `conditional-get.js` already uses), not `repo-identity.js` (premise refinement, logged).
- Fixture: `gh api repos/thn-inc/dispatch/contents/hub/apps/web/test/fixtures/github-read-wire.json -H "Accept: application/vnd.github.raw"` printed 38 157 bytes; last commit touching it `ee84fdf5458fdbba2acd34d37d32d9993e237b60` ("GitHub read wire fixture (#3342) (#3355)").
- Windows tests run only post-merge (`.github/workflows/windows-regression.yml`, `on: push: [main]` + `workflow_dispatch`): the win32 leg of Task 1's socket-reach measurement is a `gh workflow run windows-regression.yml --ref worktree-flow-record-6727` dispatch (Task 9).
- The plugin's `PreToolUse` registrations in `plugin/hooks/hooks.json` set no `timeout`, so Claude Code's default command-hook timeout applies — Task 1 measures what that means for 5/20/60 s holds; this plan does not change `hooks.json`.

## Review Focus

1. A Bash command holding two or more `gh` reads (`gh pr view 5 && gh pr checks 5`): asked once per read, one budget refusal denies the whole command, the hold is the largest delay capped at `MAX_HOOK_HOLD_MS`, notices deduplicated — Task 8 test.
2. A hook payload with no `session_id` or a non-string one (and a script with no `CLAUDE_CODE_SESSION_ID`): the ask still goes out with `session: ''`, so the read is counted and can be slowed or refused (spec `## Planning Decisions`, decided by the user) — Task 8 test, Task 4 test.
3. A socket path that exists but is not a socket / refuses connect (`ECONNREFUSED` on a stale file left by a dead agent): NO_GATE, no report, the read runs — Task 2 test.
4. An agent that writes the acknowledgement and the answer in one TCP chunk, or splits one line across chunks: the transport frames on `\n`, never on chunk boundaries — Task 2 test.
5. A `gh api` typed read with a `{owner}/{repo}` placeholder or a leading `/` (`gh api /repos/{owner}/{repo}/pulls/5`): expanded from the repo key, one `/` in the URL — Task 7 test.

---

### Task 1: Task 0 — measure hook holds and socket reach

**Role:** judgment

**Files:**
- Modify: `docs/hooks.md` (new `## GitHub read gate` section, sub-section `### Measured: hook holds and socket reach`)
- Scratch only (deleted at the end, whatever the result): a throwaway project under the session scratchpad.

**Interfaces:**
- Produces: the value of `MAX_HOOK_HOLD_MS` (one of 0, 5000, 20000, 60000) and the three local connect results, both written into `docs/hooks.md`; Task 7 copies the value into the constant.

- [ ] **Step 1: Build the scratch project.** A fresh directory with `git init`, and `.claude/settings.json` registering one `PreToolUse` hook for `Bash` whose command is a Node script that appends `start <ms>` to `hold.log`, sleeps `HOLD_MS` (env, read from a file the step rewrites per duration), appends `end <ms>`, then exits 0 with no output. Run Claude Code with `--permission-mode bypassPermissions` so no prompt intervenes.
- [ ] **Step 2: Measure holds of 5 s, 20 s and 60 s for each initiator.** Initiators: (a) a top-level session — `claude` driven through `tmux` (`tmux new-session -d`, `send-keys`, `capture-pane`) when `command -v tmux` succeeds, else record "not measured" and count it unsafe; (b) a Task-dispatched subagent — `claude -p --output-format stream-json "Use the Agent tool to dispatch a subagent that runs the Bash command: echo ran > ran-{d}.txt"`; (c) headless — `claude -p --output-format stream-json "Run the Bash command: echo ran > ran-{d}.txt"`. A hold is **safe** for an initiator when `ran-{d}.txt` exists, `hold.log` has the matching `end` line, and the transcript shows no hook error or timeout text. Keep each run's raw output.
- [ ] **Step 3: Measure socket reach locally.** A throwaway `net.createServer().listen(path)` at `{scratch}/xdg/cc/github-gate.sock`; connect to it (i) from the scratch hook's own process, (ii) from a Node script the Bash tool runs in a `claude -p` session started with the sandbox on (`--settings` with `"sandbox": {"enabled": true}`), (iii) record win32 as "measured in Task 9".
- [ ] **Step 4: Write `docs/hooks.md`'s measurement sub-section:** a table initiator × duration with safe/unsafe, the observed output verbatim (quoted blocks, trimmed to the lines that show the outcome), the two local connect results, and, if (ii) was denied, the sandbox setting a machine needs to allow the socket path (the exact settings key and value that made the connect succeed when retried). State `MAX_HOOK_HOLD_MS = {value}` = the longest duration safe for all three initiators, 0 if 5 s was not. When the value is 0, add the sentence that typed reads are counted and refused but never slowed, a departure from the storyboard's scene 8.
- [ ] **Step 5: Delete the scratch project** (`rm -rf` of its directory only) and verify it is gone (`ls` exits non-zero).
- [ ] **Step 6: Commit** `docs/hooks.md`: `Measure PreToolUse holds and socket reach for the GitHub read gate — Task 0 of #6727`.

Failure paths:

| Call | Failure | Next move | Log line |
|---|---|---|---|
| `claude -p` | auth/limit error, no transcript | retry once; then record "not measured" for that initiator (counts unsafe) | note in the doc table |
| `tmux` | absent | record (a) "not measured" (unsafe) | note in the doc table |
| sandboxed connect | denied | find the allow setting, retry once; record both results | doc |

### Task 2: Wire fixture, transport, and the test switch

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tests/fixtures/github-read-wire.json` (verbatim; Step 1)
- Create: `plugin/bin/lib/gh-cache/agent-transport.js`
- Create: `tests/bin-lib/gh-cache/agent-transport.test.js`
- Create: `tests/helpers/agent-socket.js` (fake agent server shared by Tasks 2–8)
- Modify: `tools/run-tests.js` (set `CT_GITHUB_GATE=off` where it sets `CT_GH_CACHE_DIR=off`, line ~911)
- Modify: `tests/run-tests-isolation.test.js` (its pinned env object at ~line 1928 gains `CT_GITHUB_GATE: 'off'`)
- Modify: `tests/helpers/gh-cache.js` (export `wireFixture()` returning the parsed fixture with every `$comment` key stripped)

**Interfaces:**
- Produces: `socketPath({ env, platform, homedir }) -> string`; `defaultTransport({ env, platform, net? }) -> null | { ask(message) -> { acknowledged: Promise<void>, answer: Promise<object> }, report(message) -> Promise<void> }` — `null` when `env.CT_GITHUB_GATE === 'off'`; a failed connect rejects `acknowledged` (and `answer`) with an error whose `code` is `'NO_GATE'`; `report` resolves on close and rejects with `code: 'NO_GATE'` on a failed connect.
- Produces (test helper): `startAgent({ dir, onAsk(ask) -> 'silent' | 'ack-only' | { ack: true, answer: object } | 'garbage' | 'close', onReport(report) }) -> Promise<{ path, env, asks: object[], reports: object[], close() }>`, where `env` is `{ XDG_CONFIG_HOME: dir }` and the socket is `{dir}/cc/github-gate.sock`.

- [ ] **Step 1: Copy the fixture** — `gh api repos/thn-inc/dispatch/contents/hub/apps/web/test/fixtures/github-read-wire.json -H "Accept: application/vnd.github.raw" > tests/fixtures/github-read-wire.json`; verify `wc -c` prints 38157 and `git hash-object` equals the blob sha `b44e1ffcfefb5f812b7334e666b81334e8cb9c75` the contents API reported. The dispatch commit `ee84fdf5458fdbba2acd34d37d32d9993e237b60` goes in the header comment of Task 3's `agent-ask.test.js` and the PR body.
- [ ] **Step 2: Write the failing tests** (skip the round-trip ones on win32 behind a module constant `WIN32_SOCKET_REACH = false`, revisited in Task 9):
  - `AC18.1: an ask round-trips the acknowledgement then readAnswerHub as one line, and a report closes with no reply` — server answers `wireFixture().readAnswerHub`; `await t.ask(readAsk).acknowledged`, `deepEqual(await answer, readAnswerHub)`; `await t.report(directReadReport)`; `deepEqual(agent.reports, [directReadReport])`.
  - `AC18.2: no socket file at the path rejects acknowledged with code NO_GATE`.
  - `AC18.3: XDG_CONFIG_HOME set and unset select the two documented paths` — `socketPath({ env: { XDG_CONFIG_HOME: '/x' }, platform: 'linux', homedir: () => '/h' }) === '/x/cc/github-gate.sock'`, unset → `'/h/.config/cc/github-gate.sock'` (use `path.posix`/`path.win32` per `platform`).
  - `AC18.4: the round-trip tests are skipped on win32 only while WIN32_SOCKET_REACH is false` — assert the skip expression.
  - Review Focus 3: a regular file at the socket path → `NO_GATE`.
  - Review Focus 4: a server writing `ack\nanswer\n` in one `write`, and one writing the answer line in three chunks, both yield the parsed answer.
  - `CT_GITHUB_GATE=off` → `defaultTransport` returns `null`.
- [ ] **Step 3: Run to verify they fail.** Run: `node --test tests/bin-lib/gh-cache/agent-transport.test.js` — Expected: FAIL (`Cannot find module '…/agent-transport'`).
- [ ] **Step 4: Implement `agent-transport.js`.** One connection per message; read to `\n` with a string buffer (answers up to 4 MB); `acknowledged` resolves when the first line parses as `{ acknowledged: true }` (any other first line rejects both promises with `code: 'BAD_LINE'`); `answer` resolves with the second line parsed; a socket error or close before a line rejects with `NO_GATE` when the connect itself failed, else `code: 'CLOSED'`. No timers here — timeouts are the client's. Header comment cites the wire (thn-inc/terminal-config#574 owns it).
- [ ] **Step 5: Run to verify they pass** (same command) — Expected: PASS.
- [ ] **Step 6: Commit** — `Add the GitHub read gate transport and the wire fixture — #6727`.

### Task 3: The client and the sync child

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/gh-cache/agent-ask.js`
- Create: `plugin/bin/lib/gh-cache/agent-ask-child.js`
- Create: `tests/bin-lib/gh-cache/agent-ask.test.js` (header comment: fixture copied at thn-inc/dispatch `ee84fdf5458fdbba2acd34d37d32d9993e237b60`)

**Interfaces:**
- Consumes: `defaultTransport`, `socketPath` (Task 2).
- Produces: `NO_GATE = 'NO_GATE'`, `NO_ANSWER = 'NO_ANSWER'`; `isAnswer(obj) -> boolean` (one of the fixture's answer shapes: `answer` ∈ `hub|go_ahead|refused`, `hub` with numeric `status` and string `body`, `go_ahead` with finite `delayMs >= 0`, `refused` with string `text`); `askAgent(ask, { transport, ackMs = 200, answerMs = 5000, timer }) -> Promise<answer | NO_GATE | NO_ANSWER>` (`timer(ms) -> Promise` default an unref'd `setTimeout`; the spec's `now` is replaced by `timer`, since a clock cannot fire a timeout); `reportDirectRead(report, { transport }) -> Promise<void>` (never throws); `buildAsk({ url, api, origin, fresh, session, detail }) -> object` (exactly the fixture `readAsk` keys, plus `detail` only when given); `agentClient({ env, platform, transport, spawnSync, spawn, execPath, ackMs, answerMs, lstatType }) -> { ask(ask) -> Promise<result>, askSync(ask) -> result, reportDetached(report) -> void }` — `lstatType(path)` defaults to `path-guard`'s `lstatType` and is the seam a sync-path test sets (`() => 'socket'`) so its stub child is reached.
- Produces (child protocol): `node agent-ask-child.js` reads one `readAsk` JSON on stdin, prints one line — the answer's JSON, `"NO_GATE"` or `"NO_ANSWER"` — exit 0 always; `node agent-ask-child.js --report` reads one `directReadReport` and sends it, exit 0 always.

- [ ] **Step 1: Write the failing tests:**
  - `AC5.1: a transport that never acknowledges resolves NO_ANSWER once ackMs passes` (inject `timer` resolving immediately for the ack race).
  - `AC5.3: acknowledged but no answer resolves NO_ANSWER once answerMs passes`.
  - `AC5.4: a failed connect (acknowledged rejects NO_GATE) resolves NO_GATE`; `transport: null` → `NO_GATE`.
  - An answer failing `isAnswer` (e.g. `{ answer: 'maybe' }`) → `NO_ANSWER`; each fixture answer passes `isAnswer`.
  - `AC5.2 (client half): reportDirectRead resolves undefined when transport.report throws or rejects`.
  - `AC7.1: buildAsk returns exactly the fixture readAsk's keys` (`deepEqual(Object.keys(buildAsk({...})).sort(), Object.keys(readAsk).sort())`); with `detail` adds only `detail`.
  - `AC6.2 (child parse): askSync reads empty stdout, non-JSON stdout, and a killed child (stub spawnSync returning { signal: 'SIGKILL' } / { error }) as NO_ANSWER`, and `"NO_GATE"` as `NO_GATE`; it passes `timeout: 2000 + ackMs + answerMs`, `maxBuffer: 8 * 1024 * 1024`, `windowsHide: true`, `input: JSON.stringify(ask)`.
  - `askSync` with no socket file at `socketPath(env)` returns `NO_GATE` without calling `spawnSync` (lstat pre-check via `path-guard`'s `lstatType`); with `env.CT_GITHUB_GATE === 'off'` likewise.
  - Child end-to-end on POSIX (skip win32 unless `WIN32_SOCKET_REACH`): `spawnSync(process.execPath, [child], { input, env: agent.env })` against `startAgent` answering `readAnswerGoAhead` prints that answer's JSON line.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test tests/bin-lib/gh-cache/agent-ask.test.js` — Expected: FAIL (`Cannot find module '…/agent-ask'`).
- [ ] **Step 3: Implement both files.** The child starts the 200 ms clock when it writes the ask (inside the child, so its own startup is not counted) by calling `askAgent` with `defaultTransport({ env: process.env, platform: process.platform })`. `reportDetached` spawns `[execPath, child, '--report']` with `detached: true`, `stdio: ['pipe', 'ignore', 'ignore']`, `windowsHide: true`, writes the report, ends stdin, `unref()`s, and swallows every error.
- [ ] **Step 4: Run to verify they pass** — Expected: PASS.
- [ ] **Step 5: Commit** — `Add the GitHub read gate client and its sync child — #6727`.

### Task 4: The getter asks the agent

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/gh-cache/conditional-get.js` (`conditionalGetter`, `get`, `getAsync`; new `getDetailed`)
- Modify: `tests/bin-lib/gh-cache/conditional-get.test.js`

**Interfaces:**
- Consumes: `agentClient`, `buildAsk`, `NO_GATE`, `NO_ANSWER` (Task 3).
- Produces: `conditionalGetter({ cwd, env, repo, dir, source = null, now, agent, sleepSync, sleep, session, stderr }) -> { enabled, get(apiPath, run, { fresh = false } = {}), getAsync(apiPath, run, { fresh = false } = {}), getDetailed(apiPath, run, { fresh = false } = {}) -> Promise<{ body, from: 'hub'|'github', commit, checkedAt, changedAt }> }`. `agent` default `agentClient({ env })`; `agent: false` never asks. `session` default `env.CLAUDE_CODE_SESSION_ID || ''`. `sleepSync(ms)` default `Atomics.wait` on a fresh `Int32Array(new SharedArrayBuffer(4))`; `sleep(ms)` default a `setTimeout` promise; `stderr` default `process.stderr.write`. Also export `REFUSED_CODE = 'GITHUB_READ_REFUSED'` and `WAIT_TOTAL_MS = 120000`.
- Ask point: only on the cached path (`!plain(apiPath)`), after a caller's `source` (asked first, as today; the agent is asked only when no `source` was passed), before `tolerateNotModified(run)` — the 304 logic is unchanged.

- [ ] **Step 1: Write the failing tests** (build the agent as `agentClient({ transport: fake })` for the async path; the sync path's agent as `agentClient({ env: {}, spawnSync: stubChild(answer), lstatType: () => 'socket' })` (the socket pre-check must pass for the stub to be reached); the cache dir via `tests/helpers/gh-cache.js`'s temp dir; asks/answers from `wireFixture()`):
  - `AC1.1: a 2xx hub answer resolves its body, run is never called, the cache dir gains no entry` (`getAsync('repos/{owner}/{repo}/issues/3234', run)`).
  - `AC1.2: a hub answer with status 404 rejects with status 404 and the answer body as stdout, as a direct 404 does` (compare with a direct 404 through `run`).
  - `AC2.1: go_ahead (delayMs 0) gives run the same args and returns the same value as an agent:false getter over the same cache`.
  - `AC3.1: a slowed answer calls the injected wait once with delayMs before run`; `AC3.2: two slowed reads print the notice once`; `AC3.3: once the total wait reached 120000 ms a further slowed answer waits 0` (inject `sleep`/`sleepSync` recorders; the total is per getter-module process state — expose `_resetWaitTotal()` for tests only).
  - `AC4.1: a refusal rejects with code GITHUB_READ_REFUSED, message = text, resetAt`; `AC4.2: run is never called`.
  - `AC5.1: never-acknowledging transport → run is called, then one report whose key set deep-equals the fixture directReadReport's, reason agent_no_answer`; `AC5.2: a throwing report leaves the read's result unchanged`; `AC5.3: ack then silence → NO_ANSWER after answerMs`; `AC5.4: failed connect → run called, no report`.
  - `AC6.1: one table-driven test runs the five cases of AC1–AC5 against the sync get with a stub child` (report goes through `reportDetached`, recorded by the stub).
  - `AC7.2: fresh is true in the ask only when the caller passed { fresh: true }`.
  - Review Focus 2: with no `CLAUDE_CODE_SESSION_ID` in `env`, the getter still asks, with `session: ''`; with it set, `session` is its value.
  - `AC8.1 (getter half): agent:false never calls the transport` (transport whose every method throws).
  - getDetailed: hub answer → `{ body, from: 'hub', commit, checkedAt, changedAt }` copied from the answer; GitHub → the three `null`, `from: 'github'`; plain path → `from: 'github'`.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test tests/bin-lib/gh-cache/conditional-get.test.js` — Expected: FAIL (the AC1.1 case calls `run`).
- [ ] **Step 3: Implement.** One shared `decide(result, apiPath)` returning `{ hub: answer } | { delayMs } | { refuse: answer } | { direct: true, report: boolean }`; `get` uses `agent.askSync` + `sleepSync` + `agent.reportDetached`, `getAsync` uses `await agent.ask` + `await sleep` + `agent.reportDetached` too (a report must not delay the read). The wait total and the notice-printed flag are module-level, shared by `get` and `getAsync`. Hub non-2xx throws exactly the shape `settle` throws. Update the module header's `source` paragraph: the agent now sits behind it.
- [ ] **Step 4: Run to verify they pass** — Expected: PASS. Also run `node --test tests/bin-lib/gh-cache/pr-state.test.js` (unchanged callers) — Expected: PASS.
- [ ] **Step 5: Commit** — `Ask the machine's agent before a conditional GET — #6727`.

### Task 5: Callers — fresh, the merge step's direct read, refusals

**Role:** integration

**Files:**
- Modify: `plugin/bin/pr-checks.js` (`run()`'s `deps.ghCache` wrapper forwards the third argument; `readView`/`classifyPr` take `{ fresh }`; `--run` passes `fresh: true` to the pull read only; a `GITHUB_READ_REFUSED` error's `reason` is its `message` exactly)
- Modify: `plugin/bin/lib/gh-cache/pr-state.js` (`readObject(getter, run, apiPath, opts)` and `readPullRest({ …, fresh })` forward `{ fresh }` to `getter.get`)
- Modify: `plugin/bin/lib/driver/merge.js:620` (`conditionalGetter({ …, agent: false })`)
- Test: `tests/bin-lib/pr-checks/cli.test.js`
- Test: `tests/bin-lib/driver/merge.test.js`
- Test: `tests/bin-lib/driver/run.test.js` (builds the merge step through `driver/merge.js`; run it, no change expected)
- Test: `tests/bin-lib/wait-for/cli.test.js`
- Test: `tests/bin-lib/verify/ci-source.test.js`
- Test: `tests/bin-lib/pr-checks/ready-run.test.js`
- Test: `tests/bin-lib/gh-cache/pr-state.test.js`
- Read only (source unchanged; their tests pin the refusal route): `plugin/bin/lib/pr-checks/ready-run.js`, `plugin/bin/lib/verify/ci-source.js`, `plugin/bin/wait-for.js`

**Interfaces:**
- Consumes: `REFUSED_CODE` (Task 4); a fake `ghCache` whose `get`/`getAsync` throw `Object.assign(new Error(readAnswerRefused.text), { code: 'GITHUB_READ_REFUSED', … })`.
- Callers unchanged in this task (no `fresh`): `wait-for.js`, `verify/ci-source.js`, `pr-checks/ready-run.js` — they already route any thrown read into their failed-read result; the tests pin that a refusal takes that route.

- [ ] **Step 1: Write the failing tests:**
  - `AC7.3: pr-checks --run reads the pull with fresh true and --pr with false` (a recording `ghCache` capturing the third argument for `repos/{owner}/{repo}/pulls/{n}`; every other read passes no `fresh`).
  - `AC8.1 (merge half): the merge step's getter is built with agent false` — in `merge.test.js`, construct through the real `conditionalGetter` path (no `deps.ghCache`) with a cache dir set and an env whose `XDG_CONFIG_HOME` points at a `startAgent` server whose `onAsk` records; assert `agent.asks` stays empty after a merge-step read.
  - `AC9.1: pr-checks --pr 5 with a refusing read prints state read-failed, reason = the refusal text, exit 0`.
  - `AC9.2: wait-for ci --run 7 counts a refused read in readFailures`.
  - `AC9.3: ci-source and ready-run return their failed-read result on a refusal` (one test each; ci-source's `CiFallback` reason, ready-run's `read-failed` state).
  - `AC9.4` is satisfied by the four tests above being one per caller (cite it in each name).
- [ ] **Step 2: Run to verify they fail.** Run: `node --test tests/bin-lib/pr-checks/cli.test.js` — Expected: FAIL (AC7.3: no third argument; AC9.1: reason prefixed `PR read failed:`).
- [ ] **Step 3: Implement** the four edits above; nothing else changes in these files.
- [ ] **Step 4: Run to verify they pass** — run each listed test file with `node --test {file}` — Expected: PASS.
- [ ] **Step 5: Commit** — `Pass fresh on a run's own PR read, keep the merge read direct, and report refusals as failed reads — #6727`.

### Task 6: `issue-state.js` and `gh-read.js`

**Role:** integration
Proof(public-contract): `gh-read.js` is a new public CLI and the read path's ask is a cross-repository wire, so the proof is twofold — (1) AC7.1's test deep-equals every sent ask's key set with the copied fixture's `readAsk`, and AC11's tests compare each of `SERVED_FIELDS`' seventeen values with `gh issue view --json` / `gh pr view --json` answers captured at the same moment, so a drift from either contract fails a named test; (2) the closed field rule is pinned by AC10.4/AC10.5's exit-2 tests naming the remedy command.

**Files:**
- Create: `plugin/bin/lib/gh-cache/issue-state.js`
- Create: `plugin/bin/gh-read.js`
- Create: `tests/bin-lib/gh-cache/gh-read-cli.test.js`
- Create: `tests/fixtures/gh-cache/issue-6658-rest.json`, `issue-6658-gh.json`, `issue-6727-rest.json`, `issue-6727-gh.json` (captured; Step 1), and a PR pair if `tests/fixtures/gh-cache/pr-state-finished.json` does not already carry `gh pr view --json` values for all seven pull fields
- Modify: `docs/plugin-structure.md` (rows for `gh-read.js`, `agent-ask.js`, `agent-ask-child.js`, `agent-transport.js`, `issue-state.js`, `gh-read-gate.js`; extend the `gh-cache/` paragraph and the command reference)

**Interfaces:**
- Consumes: `conditionalGetter(...).getDetailed` (Task 4); `readPullRest` (`pr-state.js`, called with an adapter getter `{ get: () => detailed.body }`).
- Produces: `readIssueRest({ getter, run, issue, repo, fresh }) -> { number, title, body, state, stateReason, labels, url, createdAt, closedAt, updatedAt }` and `mapIssue(restObject)` (labels `{ id: node_id, name, description, color }`; `state` upper case; `stateReason` = `state_reason ? upper : ''`; `url` = `html_url`); `gh-read.js` exports `SERVED_FIELDS = { issue: [those ten], pr: ['state', 'mergeStateStatus', 'mergeable', 'headRefOid', 'baseRefName', 'createdAt', 'isDraft'] }`, `run(argv, deps) -> Promise<exitCode>` with deps `{ stdout, stderr, env, cwd, ghAvailable, gh, getter, now }`.
- CLI: `gh-read.js issue <n> (--json <fields> | --raw <field>) [--repo [HOST/]owner/name] [--fresh]`, same for `pr`; exit 0 ok, 2 malformed (including an unserved field: one stderr line naming the field and the remedy — `statusCheckRollup` → `pr-checks.js --pr <n>`, any other → `gh issue view` / `gh pr view`), 4 refused (refusal text on stderr), 1 any other failed read including `gh` absent; never another way of reading. Hub stderr line: issue `from the hub, checked {n} s ago`; pr `for {sha7}, from the hub, checked {n} s ago`, `{sha7}` from the hub body's `head.sha`, `{n}` = `Math.max(0, Math.round((now() - Date.parse(checkedAt)) / 1000))`.

- [ ] **Step 1: Capture the fixtures** at one moment, per issue `N` in 6658 (closed, labelled) and 6727 (open): `gh api repos/thn-inc/claude-tweaks/issues/N > issue-N-rest.json` and `gh issue view N -R thn-inc/claude-tweaks --json number,title,body,state,stateReason,labels,url,createdAt,closedAt,updatedAt > issue-N-gh.json`. Inspect `pr-state-finished.json`; when it lacks any of the seven `gh pr view` fields, capture `gh api repos/thn-inc/claude-tweaks/pulls/6745` and `gh pr view 6745 -R thn-inc/claude-tweaks --json state,mergeStateStatus,mergeable,headRefOid,baseRefName,createdAt,isDraft` back to back. Public repository only.
- [ ] **Step 2: Write the failing tests:**
  - `AC10.1: issue 3234 --json body,title prints exactly those keys`; `AC10.2: --raw body prints the body alone`; `AC10.3: --raw labels prints one name per line`; `AC10.4: --json comments exits 2, stderr names comments and gh issue view`; `AC10.5: pr 12 --json statusCheckRollup exits 2, stderr names pr-checks.js --pr`.
  - `AC11.1: every SERVED_FIELDS value over the captured REST answer equals the captured gh answer` (issue 6658, issue 6727, the PR pair); `AC11.2: the captures are committed fixture files` (assert the paths exist).
  - `AC12.1: pr 12 --json state over a hub answer writes a stderr line starting "for " + head sha[0..7] and holding "from the hub, checked"`; `AC12.2: over a GitHub answer no such line`.
  - Exit 4 on a refusal with the text on stderr; exit 1 with `ghAvailable` false; exit 2 on no `--json`/`--raw`, both, or a non-integer number.
- [ ] **Step 3: Run to verify they fail.** Run: `node --test tests/bin-lib/gh-cache/gh-read-cli.test.js` — Expected: FAIL (`Cannot find module`).
- [ ] **Step 4: Implement** `issue-state.js` (reuse `pr-state.js`'s `splitRepo`/`repoBase` pattern — import, do not copy) and `gh-read.js` (runner seam per the `gh-api-module-pattern` CLI contract: export `run` and `realDeps`, the `require.main === module` entry guard as the file's last statement, `ghOptions` wrapping every `gh` spawn's options, `windowsHide: true` literal in each spawn — `tests/exit-code-conformance`-, `gh-host-seam-conformance`- and `windows-hide-spawn-conformance`-style scans walk `plugin/bin`).
- [ ] **Step 5: Run to verify they pass** — Expected: PASS.
- [ ] **Step 6: Commit** — `Add gh-read.js and the REST issue reader — #6727`.

### Task 7: The hook's list of typed reads and the prefilter

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/hooks/gh-read-gate.js` (`typedReads`, `MAX_HOOK_HOLD_MS`, `TYPED_READS` table)
- Create: `tests/bin-lib/hooks/gh-read-gate.test.js`
- Modify: `plugin/bin/lib/hooks/git-command.js` (export a frozen `GH_READ_GROUPS = { program: 'gh', groups: ['issue', 'pr', 'run', 'api', 'repo', 'label', 'release'] }` beside `GH_PR_LIFECYCLE`, the one spelling both the prefilter and the gate read)
- Modify: `plugin/bin/lib/hooks/bash-prefilter.js` (`shouldRunFull`: pre-tool-use runs full when a word case-folds to `gh` and another word is in `GH_READ_GROUPS.groups`; header comment updated)
- Test: `tests/hooks-bash-prefilter.test.js` (existing file; add the new cases, and corpus lines to its prefilter-vs-handler differential so the widened rule stays a superset)
- Modify: `tests/hooks-event-env-conformance.test.js` (add `plugin/bin/lib/hooks/gh-read-gate.js` to `EVENT_MODULES`, as `inflight-pr-gate.js` is)

**Interfaces:**
- Consumes: `forEachCommandSegment`, `commandWord`/`dropRedirections` as `ghPrLifecycleCalls` uses them (`git-command.js`); `repoKey` (`store.js`); `restUrl`'s base rule (`https://api.github.com` for `github.com`, else `https://{host}/api/v3`).
- Produces: `typedReads(command, { cwd, env, platform }) -> Array<{ url, api: 'rest'|'graphql', detail }>`; `MAX_HOOK_HOLD_MS` (Task 1's value).
- The list (closed; `{base}` from `--hostname`, else `env.GH_HOST`, else the repo key's host; `{o}/{r}` from `-R`/`--repo`, else `env.GH_REPO`, else `repoKey({ cwd: segmentCwd, env })`; no repo → the command is left alone):

| Command | URL | api | detail |
|---|---|---|---|
| `gh issue view <n>` | `{base}/repos/{o}/{r}/issues/<n>` | graphql | `issue view` |
| `gh issue list` | `{base}/repos/{o}/{r}/issues` | graphql | `issue list` |
| `gh pr view <n>` | `{base}/repos/{o}/{r}/pulls/<n>` | graphql | `pr view` |
| `gh pr checks <n>` | `{base}/repos/{o}/{r}/pulls/<n>` | graphql | `pr checks` |
| `gh pr diff <n>` | `{base}/repos/{o}/{r}/pulls/<n>` | graphql | `pr diff` |
| `gh pr list` | `{base}/repos/{o}/{r}/pulls` | graphql | `pr list` |
| `gh run list` | `{base}/repos/{o}/{r}/actions/runs` | rest | `run list` |
| `gh run view <id>` / `gh run watch <id>` | `{base}/repos/{o}/{r}/actions/runs/<id>` | rest | `run view` / `run watch` |
| `gh repo view [o/r]` | `{base}/repos/{o}/{r}` | graphql | `repo view` |
| `gh label list` | `{base}/repos/{o}/{r}/labels` | graphql | `label list` |
| `gh release view [tag]` / `gh release list` | `{base}/repos/{o}/{r}/releases/latest` or `/releases/tags/<tag>` / `/releases` | rest | `release view` / `release list` |
| `gh api <path>` (no `-X`/`--method` other than GET; no `-f`/`-F`/`--field`/`--raw-field`/`--input`) | `{base}/<path>` with `{owner}`/`{repo}` expanded, one leading `/` dropped | rest | `api` |
| `gh api graphql` with a readable `query=` value holding no `mutation` | `{base}/graphql` | graphql | `api graphql` |

  A listed command with no number is asked under the URL without it. `gh search …` stays off the list: it spends GitHub's separate search budget, which the wire's `api` (`rest` | `graphql`) cannot name — `docs/hooks.md` lists it as knowingly uncounted. The `api` column is the budget gh actually spends, per the measured facts above and the user's planning decision (spec `## Planning Decisions`); the URL is for counting only.

- [ ] **Step 1: Write the failing tests:**
  - `AC13.1: typedReads returns the expected { url, api, detail } per row` — one table-driven case per row above (cwd a temp git repo with `origin` = `https://github.com/acme/widgets.git`), plus one with `--hostname ghe.example.com` (`https://ghe.example.com/api/v3/…`), plus one after `cd {other-repo} &&` (the other repo's key), plus Review Focus 5 (`gh api /repos/{owner}/{repo}/pulls/5`); and the empty list for `gh pr merge 5`, `gh issue edit 5 --add-label x`, `gh pr create`, `gh api -X POST repos/o/r/issues`, `gh api repos/o/r/issues -f title=x`, `gh api graphql -f query='mutation { … }'`, `gh search issues foo`, and any read in a cwd with no origin and no `-R`.
  - `AC14.1: every command AC13.1 returns a read for is reported run by shouldRunFull('pre-tool-use', …)`; `AC14.2: gh --version, gh config list and ls are skip, and loading the prefilter for them loads neither gh-read-gate.js nor agent-ask.js` (child `node -e` that requires `bash-prefilter.js`, calls `earlyGate` with each payload, then prints whether `require.cache` holds either module's resolved path).
  - Each new prefilter rule gets a guard-discrimination case: `gh issue` alone (group, no verb) still runs full (superset), `issue view` without `gh` stays skip.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test tests/bin-lib/hooks/gh-read-gate.test.js` — Expected: FAIL (`Cannot find module`).
- [ ] **Step 3: Implement.** Walk segments with `forEachCommandSegment` the way `ghPrLifecycleCalls` does (lead word via `commandWord`, redirections dropped, basename case-folded with `.exe` stripped); `gh api` value flags to skip when finding the path: `-H/--header`, `-X/--method`, `-q/--jq`, `-t/--template`, `--cache`, `--hostname`, `-p/--preview`, `-f/-F/--field/--raw-field/--input` (the last five also disqualify); a `query=` value counts as readable only when it is a single literal token after `-f`/`-F`/`--raw-field`/`--field` in the same segment — and that form already disqualifies a REST call, so `gh api graphql` is a read only through `-f query=…` with no `mutation` (word-boundary, case-insensitive). No regex with nested quantifiers over the whole command (repository skill `regex-scan-linearity`).
- [ ] **Step 4: Run to verify they pass** — run `node --test tests/bin-lib/hooks/gh-read-gate.test.js`, `node --test tests/hooks-bash-prefilter.test.js`, `node --test tests/hooks-event-env-conformance.test.js`, `node --test tests/hooks-gate-coverage.test.js` (reads `shouldRunFull`) and `node --test tests/hooks-gh-pr-lifecycle-parser.test.js` (the sibling constant's pins) — Expected: PASS.
- [ ] **Step 5: Commit** — `Add the hook's list of typed gh reads and widen the Bash prefilter to it — #6727`.

### Task 8: The hook asks the agent

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/gh-read-gate.js` (add `checkGhReadGate(ctx, deps) -> { deny: string } | { notice: string } | {}`)
- Modify: `plugin/bin/lib/hooks/pre-tool-use.js` (`run()`: after `runInner`, when the outcome carries no `permissionDecision` and the tool is `Bash`, require `./gh-read-gate` lazily inside a `try`, call `checkGhReadGate(ctx, deps)`; `deny` → `denyResult(text)`; `notice` → pushed onto `notes` so it reaches `systemMessage`; any throw → nothing)
- Modify: `docs/hooks.md` (complete the `## GitHub read gate` section: the list, the outcomes, the fail-open rule, `MAX_HOOK_HOLD_MS`, the knowingly uncounted reads — a getter built with `agent: false`, a path `isCacheablePath` refuses, a getter whose cache is off (no cache dir or no repository key), a `gh` call spawned by a script, a `gh search` read, a read on a machine with no gate, a read made while the agent is silent and its report is lost)
- Test: `tests/bin-lib/hooks/gh-read-gate.test.js` (in-process cases), `tests/hooks-gh-read-gate.test.js` (new; through the real `hooks.js pre-tool-use` entry via `tests/helpers/hook-event.js`'s `runHookCli` with `env` carrying `XDG_CONFIG_HOME` of a `startAgent` server and no `CT_GITHUB_GATE`)

**Interfaces:**
- Consumes: `typedReads`, `MAX_HOOK_HOLD_MS` (Task 7); `agentClient`, `buildAsk` (Task 3); `denyResult` (pre-tool-use.js, passed in, as `inflight-pr-gate.js` takes it).
- `deps` seams: `agent` (default `agentClient({ env: ctx.env, platform })`), `sleepSync`, `maxHoldMs` (default `MAX_HOOK_HOLD_MS`).
- Outcomes per read (asked sequentially, `origin: 'typed'`, `fresh: false`, `session: ctx.input.session_id`, `detail` from the table): NO_GATE / NO_ANSWER / hub / `go_ahead` with `delayMs` 0 → run, no output (NO_ANSWER also `reportDetached`); `go_ahead` with a delay → hold `min(largest delayMs, maxHoldMs)` once after all asks, then run with the notice(s) deduplicated; `refused` with `reason: 'budget'` → stop asking, deny with its `text`; `refused` with `reason: 'watch'`, any other reason or none → run. No `session_id` string → ask with `session: ''` (spec `## Planning Decisions`).

- [ ] **Step 1: Write the failing tests:**
  - `AC15.1: readAnswerRefused denies gh issue view 5 with the answer text as the reason` (real entry; stdout JSON `hookSpecificOutput.permissionDecision === 'deny'`, exit 0).
  - `AC15.2: readAnswerWatchRefused and a refused answer with no reason allow gh pr checks 5 --watch` (real entry).
  - `AC15.3: a transport that throws allows the command` (real entry: server `onAsk` → `'garbage'`, and in-process `agent.askSync` throwing).
  - `AC15.4: a never-acknowledging agent allows once 200 ms passed and one directReadReport is sent` (real entry; poll `agent.reports` up to 3 s for the detached child's report; assert it deep-equals the fixture key set with `url` for issue 5).
  - `AC16.1: delayMs above maxHoldMs holds maxHoldMs and allows with the notice` (in-process, `sleepSync` recorder, `maxHoldMs: 50`); `AC16.2: maxHoldMs 0 allows at once with the notice` (`sleepSync` not called).
  - `AC16.3: MAX_HOOK_HOLD_MS equals the value docs/hooks.md records, and the doc holds three hold durations per initiator and the connect results` (parse the sub-section Task 1 wrote: the `MAX_HOOK_HOLD_MS = N` line, the 3×3 table, the connect lines).
  - Review Focus 1 (two reads: refusal on the second denies; two slowed answers hold once at the larger delay; one notice) and Review Focus 2 (no `session_id` → one ask whose `session` is `''`).
  - A Bash command with no typed read never builds the agent (`deps.agent` getter not touched).
  - No test asserts an elapsed wall-clock time (`tests/wall-clock-budget-conformance.test.js`): "once 200 ms passed" is asserted as the outcome (allowed, report sent), with the time bounded only by the injected or real timeout.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test tests/hooks-gh-read-gate.test.js` — Expected: FAIL (AC15.1: the command is allowed).
- [ ] **Step 3: Implement** as specified in Interfaces; the gate never throws out of `checkGhReadGate` (wrap the body; a throw returns `{}`).
- [ ] **Step 4: Run to verify they pass** — run both test files — Expected: PASS. Then `npm test` (impact-selected) — Expected: no new failures against the base.
- [ ] **Step 5: Commit** — `Ask the agent before a typed gh read in the PreToolUse hook — #6727`.

### Task 9: Win32 socket reach, perf, and the PR body

**Role:** integration

**Files:**
- Modify: `docs/hooks.md` (the win32 connect result; if Node on win32 cannot reach a Unix-domain socket, the sentence that the gate is off on Windows until thn-inc/terminal-config#574 offers a transport Node can reach there)
- Modify: `tests/bin-lib/gh-cache/agent-transport.test.js` and `agent-ask.test.js` (`WIN32_SOCKET_REACH` set to what the run found)

- [ ] **Step 1: Measure win32.** With the branch pushed, set `WIN32_SOCKET_REACH = true` in a commit on the branch, push, then `gh workflow run windows-regression.yml --ref worktree-flow-record-6727`; wait for the run (`gh run list --workflow windows-regression.yml --branch worktree-flow-record-6727 -L 1 --json databaseId,status,conclusion`, then `node plugin/bin/wait-for.js ci --run <id>` repeatedly until completed); download its artifact (`gh run download <id>`) and read `agent-transport.test.js`'s result in the verify report.
- [ ] **Step 2: Record and settle.** Write the result into `docs/hooks.md`; set `WIN32_SOCKET_REACH` to the finding (false when the round trip failed); commit `Record win32 socket reach for the GitHub read gate — #6727`.
- [ ] **Step 3: AC17.1 — run `npm run test:perf`** — Expected: every perf test passes (`perf/hooks-prefilter.test.js` covers the widened prefilter). Record the output to `$PIPELINE_RUN_DIR/evidence/test-perf.txt` (`mkdir -p` first) and log one `AC evidence` decisions.md entry per the plan-authoring AC-evidence rule.
- [ ] **Step 4: PR body additions** (handed to the controller, written at the PR checklist refresh): the fixture's dispatch commit `ee84fdf5458fdbba2acd34d37d32d9993e237b60`; Task 1's three hold results and `MAX_HOOK_HOLD_MS`; the three connect results; the sandbox setting if one is needed; any departure from storyboard scene 8; the premise refinements (labels carry `id`, `stateReason` `""`, typed-read `api` per measured budget, `repo view`/`label list`/`release` added to the list, `gh search` left off, `repoKey` in place of `repo-identity.js`, `CT_GITHUB_GATE=off` test switch).

Failure paths:

| Call | Failure | Next move | Log line |
|---|---|---|---|
| `gh workflow run` | refused / no permission | record win32 "not measured", keep `WIN32_SOCKET_REACH = false`, say so in the PR body | `SKIP` decisions.md: `condition: windows-regression dispatch refused → fallback: win32 reach unmeasured, gate treated as off on Windows` |
| Windows run | fails for unrelated files | read only `agent-transport.test.js`'s row; unrelated failures are not this part's | none |

## Spec coverage

| Spec item | Task |
|---|---|
| Task 0 holds / socket reach | 1, 9 |
| fixture copy | 2 |
| `agent-ask.js`, transport | 2, 3 |
| getter asks the agent, sync path, `getDetailed` | 4 |
| fresh on `--run`, merge `agent: false`, refusals at four callers | 5 |
| `issue-state.js`, `gh-read.js`, closed field rule | 6 |
| `gh-read-gate.js` list, closed list rule, prefilter | 7 |
| `pre-tool-use.js` outcomes, docs | 8 |
| AC1–AC18 | cited by id in Tasks 2–9 |

## Governing rules

Quoted verbatim from the project skills under `.claude/skills/` (and `docs/hooks.md`) that govern the files this plan creates or modifies; each `Applies to:` line names the files. Extracted by script, not retyped.

## Governing rules for the gh-cache agent transport + gh-read CLI + gh-read hook gate plan

Quotes are verbatim from `.claude/skills/*`, `docs/hooks.md` and the source-scan suites; each is tagged with its file:line so a quote can be re-found. Where a skill was read and does not apply, one line says why.

### gh-api-module-pattern

Applies to: `plugin/bin/gh-read.js`, `plugin/bin/lib/gh-cache/issue-state.js`, `agent-ask*.js`, `conditional-get.js`, `pr-checks.js`, `lib/driver/merge.js` (every `gh` shell-out, runner seam, fake-gh tests, REST-vs-`--json` shape).

_.claude/skills/gh-api-module-pattern/SKILL.md:12_

> - The module takes `runner(args)`, invoked as if `gh ${args.join(' ')}`, returning stdout; a throw is a failed call. Export `defaultRunner` = `execFileSync('gh', args, ghOptions(args, { encoding: 'utf8', windowsHide: true }))` — always an argv array, never a shell string (no injection surface, no quoting bugs).

_.claude/skills/gh-api-module-pattern/SKILL.md:13_

> - **Every real spawn passes `windowsHide: true` in a form `tests/windows-hide-spawn-conformance.test.js` can see.** The scan reads each `child_process` call's own argument text: it accepts a literal `windowsHide` key there, or a bare identifier as the whole options argument whose own `const X = { … }` literal names it (`plugin/bin/lib/merge-verification.js`'s `readDefaultBranch` `opts`, on its `git` call; `policy-schema.js`'s former `execOpts` was inlined into each call by #4578). A spread — `{ ...QUIET, timeout }` with the flag inside `QUIET` — satisfies neither and fails the full suite; `plugin/bin/pr-checks.js` shipped that shape and moved the key into each call (`8ead0c70b`).

_.claude/skills/gh-api-module-pattern/SKILL.md:15_

> - **Every `gh` spawn wraps its options in `plugin/bin/lib/repo-resolve.js`'s `ghOptions(args, …)`.** The seam injects `GH_HOST` for a GitHub Enterprise origin, so a spawn that skips it sends its call to github.com (#4505). It admits a non-github.com origin host only on a positive signal, `*.ghe.com` or a `hosts.yml` key, compared through `normalizeHost` (lower-cased, trailing dots stripped); an enterprise token alone admits nothing, because gh sends it to whatever `GH_HOST` names (#4854). Wrap the site's own options object and keep its `timeout`, `stdio`, `maxBuffer` and `windowsHide` literal inside it — `execFileSync('gh', args, ghOptions(args, { encoding: 'utf8', windowsHide: true }))` — so the windows-hide scan still sees the flag. A runner factory or helper that takes the wrap takes `ghOptions` itself (`makeDefaultRunner('gh', () => sharedPrimitives.GH_TIMEOUT_MS, ghOptions)`). `tests/gh-host-seam-conformance.test.js` enforces it: it flags a `'gh'` call argument whose call text does not name `ghOptions`, a `['gh', …]` argv array, and a `gh …` shell string passed to an exec/spawn callee, and keeps a per-file allow-list for the non-spawn `'gh'` literals it settled by reading the line.

_.claude/skills/gh-api-module-pattern/SKILL.md:18_

> - Tests never touch real `gh`: fake runners branch on the `args` shape (`isGraphQL`, `isPost`-style lazy helpers) and `throw new Error('unexpected ' + args.join(' '))` on anything unhandled — a wrong endpoint fails loudly instead of passing silently. Record values inside the runner, assert after it returns (an `AssertionError` thrown *inside* a runner can be swallowed by the module's own try/catch).

_.claude/skills/gh-api-module-pattern/SKILL.md:19_

> - **A fake `gh` that returns a fixed full row ignores the `--json` field list, so a test using it cannot see the list shrink.** When a module's correctness depends on a field it requests, assert the recorded argv's field list, or make the fake project only the requested fields, and prove the assertion red by reverting the field. #4580's `plugin/bin/lib/flow/pr-early-open.js` added `body` to `gh pr list --json number,url,state,isDraft,body`; reverting it left the whole file green, while real `gh` returns no `body` and the #3903 head-branch bug returns silently. The whole-branch review caught it, and the fix wave asserted the exact argv in `tests/bin-lib/flow/pr-early-open.test.js`.

_.claude/skills/gh-api-module-pattern/SKILL.md:47_

> - **Reduce `gh`'s raw `labels` and `state` to plain values where the module first reads them, never at each comparison.** `gh issue list --json labels` returns label objects (`{ id, name, description, color }`), not names, and `--json state` returns `OPEN`/`CLOSED` in capitals, while the REST `gh api` returns lowercase. A `labels.includes('wontfix')` or `state === 'closed'` on the raw answer is false for every issue and raises nothing: #5528's shared health-sweep loader (`plugin/bin/lib/health-core/issue-index.js`'s `loadIssueIndex`) left both raw, so a closed duplicate never reopened and a `wontfix` label was never honoured. The loader now lowercases `state` and reduces labels to names once, so every consumer of the index compares plain values. Use `plugin/bin/lib/issues/record-vocabulary.js`'s `normalizeLabelNames` (strings and objects both, nameless entries dropped; it throws on a non-array, so guard with `Array.isArray` when the shape is untrusted), or `-q '[.labels[].name]'` at the call when nothing else in the answer is needed (`plugin/bin/lib/issues/parent-gate.js`). Write a module-private reducer only when it must report what it drops, as `issue-index.js`'s `normalizeLabels` counts its nameless entries for a stderr line. Test with the shape `gh` really returns, label objects and capital state, not names. `plugin/bin/lib/health-core/digest.js`'s `isDigestIssue` still tests `labels.includes(digestLabel)` on the raw `gh issue list` array, which is this bug.

_.claude/skills/gh-api-module-pattern/SKILL.md:73_

> **A REST read that polls goes through the conditional getter.** `plugin/bin/lib/gh-cache/conditional-get.js`'s `conditionalGetter({ cwd, repo })` wraps any `run(args)` seam (#6658). It stores each REST answer's ETag and body per repository and path, and sends `If-None-Match` on the next read. GitHub then answers an unchanged read with a `304`, which does not count against the REST rate limit, and the getter returns the cached body. Under `gh api -i` a `304` arrives as exit 1 with the status line in stdout. The getter handles that, and it rethrows any other error with stdout reduced to the body, so callers see the same error shape as before the cache. `plugin/bin/lib/gh-cache/pr-state.js` builds the PR, check-run, status and run-list reads on it. Reuse those readers rather than polling `gh pr view` or `gh run list` (GraphQL, or never conditional). The getter caches nothing for GraphQL or `rate_limit`.

_.claude/skills/gh-api-module-pattern/SKILL.md:75_

> **A fake-`gh` test of a module whose reads go through `gh-cache/` switches the cache off first.** Otherwise the default getter resolves the checkout's real origin, reads and writes the machine-wide cache under `~/.claude-tweaks/gh-cache`, and sends `-i` argv the fake does not answer. Call `isolateGhCache(t)` per test, or `isolateGhCacheForFile()` once at a file's top level, from `tests/helpers/gh-cache.js` (#6658). Both set `CT_GH_CACHE_DIR=off`, which spawned children inherit. `tools/run-tests.js` sets the same switch for every file `npm test` runs, so a missing call stays green there and shows up only under a direct `node --test <file>`. Add the call whenever a suite's module gains a cached read.

#### gh-api-module-pattern / cli-wrapper-contract.md

Applies to: `plugin/bin/gh-read.js` (CLI entry contract, `run(argv, deps)`/`realDeps`, exit-code vocabulary incl. the 0/1/2/4 set, filesystem reads) and its CLI test.

_.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md:3_

> - Logic lives in an exported `run(argv, deps)`; every side effect (`runner`, `ghAvailable`, `remoteUrl`, `stdout`, `stderr`) goes through `deps` so tests inject fakes. **Every** `deps` call that can throw (e.g. `remoteUrl` outside a git repo) is try/caught into the documented exit-code contract — an un-wrapped deps call is where #610's one post-review high landed.

_.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md:4_

> - **A CLI that tests call in-process meets the entry contract** (#5374; `plugin/bin/resolve-policy.js` is the worked example). It exports `run` and `realDeps`; `argv` is `process.argv.slice(2)`, and `run` returns an integer exit code or a Promise of one. The script entry is the file's last statement: `if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);`. The standard io keys, each present only when the CLI uses it, are `stdout(text)`, `stderr(text)`, `cwd()`, `env` (a plain object, read-only), `stdin()` (the whole input as a string) and `homeDir()`. Above the guard and in everything `run` calls there is no `process.exitCode`, `process.exit()`, `process.chdir()` or write to `process.env`. A relative path is resolved against `deps.cwd()`, never left to `path.resolve` or `fs`: a file path the unconverted CLI handed to `fs` as written takes an unnormalized join (`resolveAgainst(deps.cwd(), p)`, `plugin/bin/lib/health-core/io.js`), so a trailing slash or a `..` after a symlink still reaches the kernel; `path.resolve(deps.cwd(), p)` only where the CLI already normalized or needs one absolute, normalized value, such as a root passed to `git -C` (#5380). Read `deps.cwd()` only where a relative path or a child process needs it: `realDeps.cwd()` is `process.cwd()`, which throws in a deleted working directory. An eager read therefore turns an absolute-path or no-path invocation that worked there into a failure; #5385's final review caught four converted CLIs doing this. Making the read lazy leaves a defaulted option `undefined`, so a message that echoed it names the resolved default instead (`release-bootstrap.js`'s `root is not a directory:`, #5385); `cwdOrUndefined(d)` in `plugin/bin/lib/health-core/io.js` is the degrade for a CLI that carries on without a cwd. Every child process is started with a `cwd` derived from `deps.cwd()` and with `env: deps.env`, and a library function on the CLI's path takes that `env` as an option whose default is the inherited environment, so a `gh` or `git` stub on an injected `PATH` is not skipped. A gh host or config lookup on the CLI's path (`gateOriginRepo`, `ghOptions`, the gh config dir) reads `GH_HOST`, `GH_CONFIG_DIR` and the home directory from the injected `env`/`homeDir` too — pass them through `injectedGhDeps(pickInjected(deps))` (`plugin/bin/lib/repo-resolve.js`; worked example `plugin/bin/lib/wrap-up/engine-verify.js`), since a `GH_HOST` set only in `deps.env` is otherwise ignored with no error. The process-wide timeout knobs are the named exception: `plugin/bin/lib/shared-primitives.js`'s shared `gh`/`git` timeouts read `CLAUDE_TWEAKS_GH_TIMEOUT_MS`, `CLAUDE_TWEAKS_GIT_TIMEOUT_MS` and the `gh-timeout-ms` / `git-timeout-ms` keys of the `policy.yml` at the real working directory once per process, `plugin/bin/lib/hooks/git-exec.js`'s `runGit` reads `CT_HOOKS_GIT_TIMEOUT_MS` from the real `process.env`, and `plugin/bin/lib/file-lock.js`'s lock wait reads `CLAUDE_TWEAKS_LOCK_WAIT_MS` on each acquire from the `env` passed to `withLock`/`acquireLock` (default: the inherited `process.env`), which is threaded today for `hooks.js`'s `ledger-row` (`appendRow`/`settleRow`, `tests/hooks-ledger-row.test.js` sets the wait through the injected env in-process). A caller that passes no `env` (`carryForward`, `log-decision` and `verify-expectations`) still reads the real environment. An in-process test cannot set the other knobs, or this one through such a caller, through `env`, so a test of those is a `spawnCli` test. Tests call the CLI through `tests/helpers/run-cli.js` (`runCli`, or `runCliSync` for a synchronous `run`), passing an absolute `cliPath`; the helper fails the test on a leaked `process.exitCode`, working directory, `process.env` key, signal listener, direct stdout/stderr write, or an `os.homedir()` call under an injected home; each converted CLI keeps one or two `spawnCli` smoke tests for the script entry, shebang and exit code. The helper's `env` defaults to `{}` and is the whole environment the CLI sees, so a CLI that starts `git` or `gh` needs `PATH` (and `SystemRoot` on Windows) in the `env` the test passes. Module-level state under `plugin/bin` (the forge probe's memos, for example) survives between in-process calls in one test file; a case that depends on it passes `fresh: true`, which clears `require.cache` under `plugin/bin` first. A result one test computes and another reuses (a spawned script run compared against an in-process call, say) goes through a memoized helper, never a file-level variable an earlier test assigns, so every test passes alone under `--test-name-pattern` (#5379, `tests/bin-lib/wrap-up/engine-cli.test.js`'s `scriptPlan()`). The helper fails closed: after merging `realDeps` with the test's fakes, it replaces a key named in `FAIL_CLOSED_KEYS` (`runner`, `gh`, `ghAvailable`, `runHook`, `spawn`, `runSuite`) that still holds the CLI's real value with a function that throws, and records the reach so a CLI that catches the throw still fails the test; `allowRealRunner: true` lifts it for one call. The list is by key name: a `realDeps` key that can start `gh` or an arbitrary command carries one of those names, and a record converting a CLI whose `realDeps` holds such a seam under another name (for example `execFileSync`, `runPremiseCheck`) adds that name to `FAIL_CLOSED_KEYS` in the same change. A git-only seam (`git`, `gitRunner`) is deliberately not on the list: it runs real git against the injected `cwd` and `env`, which is the behaviour under test. `tests/bin-lib/cli-entry-conformance.test.js` pins the three structural rules (exports `run`, has the guard, no `process.exitCode`/`process.exit(` above it) for every top-level `plugin/bin/*.js`, with a `NOT_YET` list that only shrinks; `hooks.js` is the one named `EXEMPT` entry there (its entry calls `process.exit(code)` and it has a require-time prefilter; the test names the reason and a proof file), kept apart from the `NOT_YET` list.

_.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md:14_

> - `require.main === module` guard sets `process.exitCode = run(...)` (never `process.exit`, which can truncate piped stdout). `--help` short-circuits before any availability probe. **This one is pinned mechanically, not by grep** — `tests/bin-lib/exit-code-conformance.test.js` (#1903) walks every `plugin/bin/**/*.js`, extracts the text each `require.main === module` guard governs, and fails on a direct `process.exit(...)` inside it. Three prior records (#1176, #1313, #1535) each closed one violation of this rule found by a manual sweep that missed another, which is why the sweep was replaced. A new guard needs no registration; a deliberate exception goes in that test's `ALLOWLIST` with its reason stated beside it (today: `bin/hooks.js`, whose event tail writes stdout through a synchronous `realDeps.stdoutSync` (`fs.writeSync(1, …)`) and whose verb stdout is a Promise around `process.stdout.write` that the flush sites await before the entry's `process.exit(code)`, and `bin/lib/statusline-wrapper-source.js`, which deliberately hard-stops on a child process's own exit code).

_.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md:18_

> - Exit codes are a documented contract, and this repo ships **four** base vocabularies — pick the one the CLI's sibling and its consuming prose already use, then spell it out in the file's header comment and `USAGE`:

_.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md:20_

>   - *Split-1/2* (`plugin/bin/resolve-blockers.js`, `plugin/bin/fetch-sub-issues.js`): 0 success, 1 malformed invocation, 2 missing dependency or unresolvable owner/repo, 3 the remote call itself failed.

_.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md:49_

> - **Filesystem reads in a new `plugin/bin/` CLI follow two rules no review is guaranteed to catch.** An existence or type check goes through `plugin/bin/lib/path-guard`'s `lstatType`, never a bare `fs.existsSync` — `tests/path-guard-conformance.test.js` (AC3.1) flags the token in any new `plugin/bin/lib/` file. A file the CLI is about to read is read directly with `ENOENT`/`ENOTDIR` caught as "absent", never checked for existence first (`docs/donts.md` `[IL-146]` — the check-then-read pair leaves a window a sibling session's archive or prune can land in). `plugin/bin/dispatch-resume.js` (#4588) missed both through its task reviews: the final SDD review's conformance sweep caught the first (commit 5614c7246), and review Step 3 caught the second in `classifyPriorRun`'s `run-state.json` read (commit 8308354f3).

#### gh-api-module-pattern / call-bounds.md and caching-and-locks.md (pointers, not quoted: 5 KB and 3 KB bullets)

Every `gh` call and network call owes an explicit bound imported from `plugin/bin/lib/shared-primitives.js` (`GH_TIMEOUT_MS`, `GH_BATCH_TIMEOUT_MS`, `GIT_TIMEOUT_MS`; never a retyped literal): read `.claude/skills/gh-api-module-pattern/call-bounds.md` bullet 2 before choosing the `gh-read.js`/`issue-state.js` timeout. A remembered failed/timed-out agent answer is a cached failure: read `.claude/skills/gh-api-module-pattern/caching-and-locks.md` bullet 3 (exact `ETIMEDOUT` check plus TTL, or an in-invocation memo that dies with the process).

### pre-tool-use-gate-exemptions

Applies to: `plugin/bin/lib/hooks/pre-tool-use.js`, `plugin/bin/lib/hooks/gh-read-gate.js` (a new gate, its deny/hold/notice outputs and its fail-open posture), and `gh-read.js` (a CLI that itself makes a `gh` call the hook cannot see).

_.claude/skills/pre-tool-use-gate-exemptions/SKILL.md:22_

> - **Every new exemption needs a regression test proven to go red on revert.** Write the test, revert only the code fix (`git checkout -- {file}` on that one file, not `git stash`), confirm the new test — and only the new test — fails, then restore the fix. A green suite alone is not evidence the test discriminates. On a case-insensitive fake, a positive "allow" case passes trivially under a revert to the real-fs `realpathSync` (the fake's paths do not exist on disk, so the old code resolves to null and fails open): pair every mis-cased allow with a mis-cased deny, and revert to a fake-aware JS-form `realpathSync` as well, since that echo-form revert is what turns the allow cases red (#3682, `tests/bin-lib/path-guard/pre-tool-use-identity.test.js`).

_.claude/skills/pre-tool-use-gate-exemptions/SKILL.md:36_

> - **A deny on a call that skill prose prescribes fails OPEN on every unprovable answer, and the same change sweeps every prose route into that call.** The fail-CLOSED bullet above governs exemptions, which are narrow allows carved out of a gate that otherwise denies. A deny whose own condition is the narrow case runs the other way: `checkDispatchConfigGate` already returns `{}` on an `indeterminate` `repoInfo`, and `checkReviewConsoleAskGate` (#3712, `[IL-167]`) is the first deny keyed on a non-Bash tool's input field (`AskUserQuestion`'s `tool_input.questions[].header`). The call it blocks is the human's own stop, so a wrong deny strands the run, while a wrong allow only falls back to the stall the gate exists to stop. It returns `{}` on no owned run, `fallback` attribution, an ad-hoc dir, any `classifyOwnership` verdict other than `'mine'`, a malformed `questions`, and a ceiling read that throws (a git failure throws there rather than letting `resolvePolicyConfig` guess `process.cwd()`), and it denies only when every one of those is proven. State the direction in the gate's header comment and give each fail-open condition its own test in `tests/hooks-pre-tool-use.test.js`. Then, because shipped prose tells the model to make the denied call, grep `plugin/skills/` for every route that reaches it (the call with the keyed field, and every link into the section that makes it) and either reroute or pin each one in the same change. #3712's build missed `wrap-up/review-console.md`'s exit-5 line, which still sent `console-resolve.js` exit 5 to "Present a real stop" (an ask the new gate denies) until review rerouted it. `tests/console-resolve-conformance.test.js` now pins that reroute, and `tests/review-console-header-conformance.test.js` pins the keyed header against both console prompts. A tool no existing PreToolUse matcher routes also needs its own `plugin/hooks/hooks.json` entry, pinned by a `tests/hooks-dispatcher.test.js` matcher case. Write it in the launcher form every registration uses, `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" pre-tool-use`, and add its row to `HOOKS_JSON_ROWS` in `tests/hooks-launcher.test.js`, which `hooks.sh AC1.1` compares against every registration. With no `node` found, the launcher denies only the tools its `tool_class` pattern names (Bash, Edit, Write, NotebookEdit) under `worktree-always`, so the new tool gets no deny there unless it joins that pattern; AskUserQuestion and ExitWorktree stay out of it so the model can still ask the user or leave the worktree (`docs/hooks.md`'s Node launcher bullet).

_.claude/skills/pre-tool-use-gate-exemptions/SKILL.md:46_

> **A CLI that makes a gated call itself is invisible to this hook, so it re-applies the gate's release conditions in its own code.** A PreToolUse hook sees only the tool call (`node …/phase-exit.js …`), never the `git push` that process spawns through `execFileSync`. `plugin/bin/lib/phase-exit/phase-exit.js`'s `prPushReleased` (#4026) therefore applies `checkBookkeepingStampsGate`'s no-PR release rule to its own push: the gate's PR-stamp branch and `prPushReleased` both call this file's exported `prStampReleased` (#4344), and `tests/bin-lib/phase-exit/pr-stamp-release-parity.test.js` pins the two callers together. A new release condition goes in that one function. `prPushReleased` keeps the gate's posture: a throw from `hasNoUpstreamYet` counts as not released by the first-publish rule (it reads as a tracked branch), so only `prExempt` or a logged degrade line can release that push, and otherwise it is skipped. Each side carries a comment naming the other (here, the one above the `!runState.pr` branch). A new CLI that makes a gated call itself copies this shape: call `prStampReleased`, never a copy of its conditions.

_.claude/skills/pre-tool-use-gate-exemptions/SKILL.md:64_

> | A new gate returning a non-deny `hookSpecificOutput` (`ask`, `additionalContext`, an `allow`) | `run()` hands every outcome to `withGuardRewrite`, which skips the guard normalizer's `updatedInput` whenever a `hookSpecificOutput` is already present (#4028; today only `denyResult` sets one). Such a gate silently turns off the rewrite for every Bash call it answers, and the harness worktree guard then refuses shapes the normalizer would have respelled. Keep a non-deny note in `systemMessage`, or merge the rewrite into the gate's output and test both fields |

### shell-scanner-bash-differential

Applies to: `gh-read-gate.js` (a new consumer of `git-command.js`'s `forEachCommandSegment`), `bash-prefilter.js` (word-test widening).

_.claude/skills/shell-scanner-bash-differential/SKILL.md:22_

> The gate's tradeoff is that a spurious deny is acceptable and a leak is not. A shape the scanner cannot place keeps its heredoc body visible, or resolves a relative target in the overflow cwd (`walkOptions` in `pre-tool-use.js` passes the main checkout). That is how the reader allowlist works: a non-reader on the opener line keeps the body, and `while read l; do …; done <<EOF` keeps it by design. Pin each fail-closed tradeoff as deliberate, so a later "fix" cannot quietly reopen it (`#4149: a shell loop on the opener line keeps its body (deliberate fail-closed tradeoff)`).

_.claude/skills/shell-scanner-bash-differential/SKILL.md:40_

> The scanner runs on every Bash call, so a super-linear shape stalls the session. Time repeated nests, unterminated `"$(` chains and many distinct `cd`s through `hooks.js pre-tool-use` itself, not just the function. #4149 found 12 s at 120 KB and 24 to 49 s at 40 KB that way. Bound them with a cap (`NEST_LEVEL_CAP`, the per-pass step budget, the 16-entry cwd cap), and pin each cap in `tests/` with a timing-free case (a budget-spending line that must leave the next body kept). Wall-clock budgets go in `perf/heredoc-scan-linearity.test.js`. A `ms < 750` assertion in `tests/` failed `npm test` under load. A regex run over a segment's text is the same hazard: `\S*` after an opener rescans the rest of the word from every `$(` or backtick, and #4548's `PGREP_SUBSTITUTION_RE` took 2.5 to 3 s on `kill ` plus 32,000 backticks or `$(` openers until its directory part excluded the delimiters (`` [^\s`()]* ``). Check what the narrower class stops matching: the first fix also excluded `$`, and `$($HOME/bin/pgrep node)` stopped warning. Those shapes are budgeted in `perf/process-kill-linearity.test.js`.

_.claude/skills/shell-scanner-bash-differential/SKILL.md:97_

> - A new guarded program word or parser needs its own line in the differential corpus in `tests/hooks-bash-prefilter.test.js` (`docs/hooks.md`, #3092). The prefilter and the six guard parsers must agree on every command in it. The process-kill family (`GUARDED_PROGRAM_WORDS.processKill`) is the one family the prefilter matches case-insensitively, through `CASE_INSENSITIVE_WORDS_BY_EVENT`, because `taskkill` and PowerShell cmdlets are case-insensitive on Windows; a new family keyed on such a program must register there too, or its uppercase spelling skips the prefilter and the gate is dead code (#4548).

_.claude/skills/shell-scanner-bash-differential/SKILL.md:349_

> | Asserting wall clock in tests/ | It flakes under sibling-suite load; the timing-free cap pin goes in tests/, the clock in perf/ |

### windows-checkout-test-parity

Applies to: `agent-transport.js` (`platform`/`env` params, socket path from `XDG_CONFIG_HOME`/`HOME`), `gh-read-gate.js`, every new test (fake `gh`, fixture homes, cwd, win32 pins).

_.claude/skills/windows-checkout-test-parity/SKILL.md:14-28_

> ### Take `platform` and `env` as parameters, never stub `process.platform`
>
> Put the platform translation in a function whose OS inputs are arguments:
>
> ```js
> // plugin/bin/lib/impeccable-engine/index.js
> function launchSpec(launcher, args, platform, env = {}) {
>   if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(launcher)) {
>     return { file: launcher, args, options: {} };
>   }
>   // ...builds `cmd.exe /d /s /c "<escaped line>"` with windowsVerbatimArguments
> }
> ```
>
> `plugin/bin/lib/reconcile/reap-merged.js`'s `longPathRemovalTarget(real, platform = process.platform)`, `plugin/bin/lib/verify/run.js`'s `platform = process.platform` option, `plugin/bin/lib/hooks/post-tool-use.js`'s `ctx.platform || process.platform`, `plugin/bin/lib/atomic-write.js`'s `writeFileAtomic(..., { platform = process.platform, ... })` and `plugin/bin/session-tmp-resolve.js`'s `formatPrintedPath(resolved, { platform = process.platform, sep = path.sep } = {})` have the same shape. The comment beside `longPathRemovalTarget` gives the reason: `process.platform` is process-global, so a stub leaks into every other test in the same worker. Tests pass `'win32'` and `'linux'` explicitly (`tests/bin-lib/verify/run.test.js`, `tests/hooks-post-tool-use-worktree-staleness.test.js`).

_.claude/skills/windows-checkout-test-parity/SKILL.md:116-120_

> | The platform difference | Pin it with |
> |---|---|
> | Code branches on the OS (`.cmd` launcher, long-path prefix, case-insensitive env keys) | A `platform` parameter defaulting to `process.platform`, plus exact-string assertions for `'win32'` and one other platform |
> | The branch already lives inside a stdlib module (`path.sep`, `path.isAbsolute`) | Inject the module itself (`path.win32`/`path.posix`) as a parameter, defaulting to the platform-native one — no platform string, no internal branch |
> | Code branches on a constant the platform lacks (`fs.constants.O_NOFOLLOW` is undefined on win32) | A `{ constants = fs.constants }` option the test overrides with `{ ...fs.constants, O_NOFOLLOW: undefined }` (`writeInsideRoot` in `plugin/bin/release-local.js`). The pre-change code ignores that option, so on a host that defines the constant the pin passes before the fix too: prove it by mutation (remove the new check, watch the pin fail), not by a pre-change run (#4282) |

_.claude/skills/windows-checkout-test-parity/SKILL.md:131_

> - A platform branch with no Linux-runnable pin is untested as far as the merge gate is concerned. Add the pin in the same change as the branch.

_.claude/skills/windows-checkout-test-parity/SKILL.md:164_

> | A test that puts a `#!/bin/sh` script named `gh` on `PATH` to fake the CLI | `execFileSync('gh')` never spawns an extensionless script on win32, so the test fails there for a reason that has nothing to do with the code under test. A test that writes such a stub skips with `{ skip: STUB_SKIP }` from `tests/helpers/path-stub.js` (#4285), not with a per-file constant, and a new single-stub test installs it with that file's `installStub`. The multi-stub `gh` wrappers in `pr-state`, `release-merged` and `archive-merged` (`tests/bin-lib/reconcile/`) still write theirs by hand; they carry `STUB_SKIP` all the same. A test that needs a `PATH` holding only real binaries (`git` but not `gh`) builds it with `pathWithOnly` from the same helper, and keeps running on Windows. Leave the tests that remove `gh` from `PATH` running: they pass on Windows. `tests/path-stub-helper.test.js` keeps `:`-joined PATHs out of `tests/`: join with `path.delimiter`. Judge each test by whether it writes a stub and whether its assertion depends on the stub running, not by its title. When a test that already ran on win32 gains a stub only some of its assertions read (a call count, say), keep the test running and guard just those assertions with `if (!STUB_SKIP)`; `{ skip: STUB_SKIP }` is for a test whose subject is the stub running (`tests/integration-model.test.js`, #5384). A test whose outcome needs the stub to fail (an exit-1 `gh` shim that makes a lookup fail) can pass on win32 only because the real, authenticated `gh` finds nothing: judge it by swapping the stub's answer, not only by whether the stub is called (the residue tests in `tests/reconcile-archive-residue.test.js`, #4433) |

_.claude/skills/windows-checkout-test-parity/SKILL.md:165_

> | Passing a POSIX literal such as `'/tmp'` as a spawn `cwd` or `repoRoot` | The directory does not exist on Windows, so the spawn fails with `ENOENT` and reads as a missing binary. Take a real directory from the OS: `os.tmpdir()` (#3506). A deliberately nonexistent path stays literal when the test is about that case |

### hook-event-in-process-tests

Applies to: `pre-tool-use.js` changes, `gh-read-gate.js`, the new hook tests (the in-process event test; the one test that spawns `node plugin/bin/hooks.js pre-tool-use` with a fake agent socket must be a real-process test with a reason comment and stays under the ceiling).

_.claude/skills/hook-event-in-process-tests/SKILL.md:12_

> 1. **Call the event through `runHookCli`, never `runCli` or `spawnCli`.** `runHookCli(['pre-tool-use'], { input: JSON.stringify(payload), cwd, env: hookEnv({ PIPELINE_RUN_DIR: runDir }) })` from `tests/helpers/hook-event.js`. It collects the event's JSON from `deps.stdoutSync`, which `runCli` neither fakes nor guards, and runs the call inside the env tripwire. `cwd` and `env` are required, and `env` is the whole environment the event sees. Build it with that file's `hookEnv`, which adds `CT_HOOKS_TEST_MODE: '1'` over `tests/helpers/git-fixtures.js`'s `hookEnv`. A `session-start` call passes `deps: { spawn: fakeSpawn }`, or `runCli` fails it on the real spawn.

_.claude/skills/hook-event-in-process-tests/SKILL.md:13_

> 2. **Who calls a helper decides how it takes `env`.** A function only hook events reach takes `env` with no default and throws `TypeError` without it: `ctxLib.assertEnvObject` (`plugin/bin/lib/hooks/context.js`) in the hook modules, an inline check of the same shape in `plugin/bin/lib/ports/ensure.js`, `plugin/bin/lib/superpowers-version.js` and `plugin/bin/lib/reconcile/background-spawn.js`. A helper that a verb or another CLI also calls takes an optional `env` whose default is the inherited environment, and a call without it builds exactly the options it built before: spread `env ? { env } : {}`, never set `env: undefined`. Every call from an event module passes `env`. Grep the function's callers across `plugin/bin` before choosing: a required `env` on a shared helper breaks every verb caller. `spawnBackgroundIfStale` is the one named exception, required although the `reconcile` verb also calls it.

_.claude/skills/hook-event-in-process-tests/SKILL.md:14_

> 3. **Inventory the live reads by running the tests, not by grepping.** Convert the tests first, run them, and fix each `hook event read process.env: <KEY>@<frame>` the tripwire reports at the `plugin/bin` frame it names. A grep of the event module misses reads in the helpers it reaches: #5377's implementers missed them in three tasks, and each surfaced only when a converted test ran. A `*` key is a child started without an `env` option. Run a new event test once under `npx -y node@20 --test` as well: CI runs Node 20, which can report a `*` read the local Node does not.

_.claude/skills/hook-event-in-process-tests/SKILL.md:16_

> 5. **Probe the tripwire's blind spots yourself.** It cannot see a native `os.tmpdir()` or `os.homedir()` call, a `process.cwd()` read, a `process.env` reference captured before it armed, or a read after the call resolved. Point `TMPDIR` (`TEMP` on Windows) and `HOME` in the passed env at directories in the test's fixture and assert where each file landed; `runCli`'s leak guard reports `os.homedir()` under an injected `HOME`, but nothing reports a temp-directory read. `plugin/bin/lib/hooks/repo-info-cache.js`'s `storePath` stays on `os.homedir()`; tests isolate that store with `CT_HOOKS_REPO_INFO_STORE`. The factory policy file (#6006) is isolated with `CT_FACTORY_POLICY_FILE`: `tools/run-tests.js` points it at a missing file and `tests/helpers/tmp-dir.js` sets it when unset. An absolute value wins over an injected `homeDir`, so a test that writes a factory file under an injected home must delete the variable from a copied `process.env`, or that file is silently never read.

_.claude/skills/hook-event-in-process-tests/SKILL.md:18_

> 7. **Keep both guards green by fixing, never by widening.** `tests/hooks-event-env-conformance.test.js` scans each module in `EVENT_MODULES` for `process.env` and `process.cwd()` (Scan A) and for a `repoInfo(`, `runGit(`, `writeRunState(`, `resolveIntegrationBranch(` or `preferRemoteTrackingRef(` call that does not name `env` in its own parentheses (Scan B), with a floor per call name per module: raise the floor when you add a call. `tests/hooks-event-process-ceiling.test.js` caps the converted files at `CEILING` (20) `spawnCli(HOOKS` call sites and refuses a raw spawn of `hooks.js` or a `spawnCli(` inside a loop body. Add a newly converted file to its `CONVERTED` list.

_.claude/skills/hook-event-in-process-tests/SKILL.md:24_

> | `tripwire: false`, or a new `TRIPWIRE_ALLOWED` key, to reach green | The reported read is the defect the test found; the allowlist holds two keys, each with its reason |

_.claude/skills/hook-event-in-process-tests/SKILL.md:28_

> | A `git` or `gh` stub on the real `PATH` instead of the passed env's | The event never sees it; on Windows find the key without spelling it (`Path`) |

### regex-scan-linearity

Applies to: `gh-read-gate.js` (scans unbounded Bash command text), `bash-prefilter.js` word test.

_.claude/skills/regex-scan-linearity/SKILL.md:14-22_

> ### Probe with an input built from the regex's own alphabet
>
> Feed the function a long run of characters its pattern accepts, without the terminator that ends a match, and time it. The inputs that exposed the four records:
>
> - a long token of the matched class with no terminator: `'a'.repeat(200000)` against `FINDING_PATH` (no `.ext`)
> - many repetitions of a separator a lazy group can stop at: `'a b:1 / '.repeat(25000)`
> - a long newline run under `/m`: `'\n'.repeat(40000)`
> - a long run of spaces inside one line, with a non-space after it: `` `a${' '.repeat(200000)}b` ``. The newline run above does not exercise this
> - a long repeated group: `'a.'.repeat(20000)`, `'/'.repeat(200)`

_.claude/skills/regex-scan-linearity/SKILL.md:28_

> 1. **An unanchored global regex restarting inside every long token.** `PATH_RE` in `plugin/bin/lib/log-decision/aggregate-reproduction.js` retried `FINDING_PATH` at each position of a dot-free token. Fix: a left-boundary lookbehind of the class, `(?<![A-Za-z0-9_./@+~%$\[\]()-])${FINDING_PATH}`, so a match starts only where a path can start. When only presence matters, test a fixed suffix instead of the whole pattern: `readsLocation` in `plugin/bin/lib/console/finding-path.js` tests `${FINDING_PATH_UNIT}\.[A-Za-z0-9]+:\d+`, which matches whenever the full pattern would.

_.claude/skills/regex-scan-linearity/SKILL.md:30_

> 3. **A `\s` that crosses newlines under `/m`.** `^\s*` restarts at every line and runs across blank-line runs. Fix: `[ \t]` (#3412).

_.claude/skills/regex-scan-linearity/SKILL.md:129_

> | A `ms <` assertion in `tests/` | `tests/wall-clock-budget-conformance.test.js` fails it, and it flakes under sibling-suite load |

_.claude/skills/regex-scan-linearity/SKILL.md:130_

> | A node:test `timeout` option as the linearity pin | A synchronous scan never yields to the event loop, so the timeout cannot fire before the scan ends; #6382's case passed with the quadratic trim restored. Pin it in `perf/` with a measured budget and watch it go red with the old expression |

### parse-signal-discipline

Applies to: `agent-transport.js`/`agent-ask.js` (agent unreachable, timed out, garbled, or "no cached answer" must be distinguishable and fall through to direct `gh`), `gh-read-gate.js` (command text it cannot parse must not read as "not a gh read"), `issue-state.js`, `agent-ask-child.js` (one-line stdout verdict).

_.claude/skills/parse-signal-discipline/SKILL.md:93-107_

> When mechanizing a prose heuristic into a deterministic check:
>
> 1. **Give "couldn't parse" its own return shape**, distinguishable at the type level from "doesn't
>    apply" — e.g. a tagged result (`{status: 'not-applicable'} | {status: 'unparseable', reason}
>    | {status: 'ok', value}`), a sentinel distinct from your "doesn't apply" value, or a thrown/
>    caught error the caller handles separately. Never reuse the same `null`/`undefined`/`[]` for
>    both.
> 2. **Surface the unparseable case as a warning**, not a silent skip — the caller (or the check's own
>    output) should name which input it could not confidently parse, so a human or a later pass can
>    look at it, rather than the input silently vanishing from the audit's results.
> 3. **Reserve the merged-falsy shortcut for genuine non-applicability only** — it's fine for a check
>    to return one clean "nothing here" value when the input plainly doesn't have the shape the check
>    looks for at all (e.g. no Step 2 heading whatsoever). The risk is specifically when the input
>    has *some* of the expected shape but not enough to parse confidently — that's the case that
>    needs its own signal.

_.claude/skills/parse-signal-discipline/fix-shape-late-items.md:83-101_

> 21. **A shared reader that already folded "could not ask" into its answer shape hands that fold to
>     every wrapper, so a verdict built on tagged probes must distrust the readers under them.**
>     `plugin/bin/lib/run-liveness/` (#3973) tags every probe positive, negative or error so that an
>     unanswered question can only push the verdict toward `unknown`, and the whole-branch review
>     still found three readers beneath it that answered in the wrong shape: `readRunState` returns
>     `null` for an absent file and for a corrupt one alike, so a damaged `run-state.json` read as a
>     legacy run and the legacy route could say `dead`; `isPidAlive` returns `false` for `ESRCH` and
>     also for the `ERR_INVALID_ARG_TYPE` that `process.kill` throws on a pid above int32, so an
>     unprovable pid became the death witness `gone`; and a worktree-lock lookup returned "free"
>     when `git worktree list` had no entry for a directory the caller had already established
>     exists. The SDD reviews had caught four siblings of the same class earlier in that build
>     (`existsSync` reading `EACCES` as absent, a failed `git log` read as no commits, a `NaN` age
>     read as old, a null start-time probe read as pid reuse). Before wrapping a shared reader or
>     liveness primitive in a verdict whose negative branch is destructive, ask of each one whether
>     its falsy answer can also mean "could not ask". Read the file directly where only `ENOENT`
>     means absent (item 11), bound the domain a primitive can answer before treating its `false` as
>     evidence, and throw on a lookup miss the caller's own precondition says cannot happen. Pin
>     each with a fixture the pre-fix code fails (`tests/bin-lib/run-liveness/index.test.js`,
>     `probes.test.js`).

### bin-source-scan-conformance

Applies to: every new `plugin/bin/**/*.js` file in the plan. The plan adds no scan suite; these existing scans read the new files, so each must pass them (see also the Source-scan suites section).

_.claude/skills/bin-source-scan-conformance/SKILL.md:12-16_

> - `tests/windows-hide-spawn-conformance.test.js`: every `child_process` call passes `windowsHide`.
> - `tests/git-status-optional-locks.test.js`: every read-only `git status` passes `--no-optional-locks`.
> - `tests/bin-lib/exit-code-conformance.test.js`: an entry point (a `require.main === module` guard, or a guard-less, export-less whole-script file) sets `process.exitCode` and never calls `process.exit(`; a guard-less file that exports is a library and is skipped.
> - `tests/path-guard-conformance.test.js`: no bare `realpathSync`/`existsSync` outside the per-file allowlist.
> - `tests/path-containment-conformance.test.js`: no hand-rolled `startsWith(… path.sep)` containment test, nor a `startsWith(<identifier bound to a path.sep expression>)` (#3892), and no bare `startsWith('..')` on a `path.relative` result (a child named `..foo` is contained, not outside); use `isPathContained`. `visual-decide/server.js` is the one exception: it keeps a builtins-only whole-segment copy (`rel.split(path.sep)[0] === '..'`) because #1202 AC 8 bars non-builtin imports there.

_.claude/skills/bin-source-scan-conformance/SKILL.md:23_

> - `tests/hooks-event-env-conformance.test.js` (#5377): a hook event module under `EVENT_MODULES` names neither `process.env` nor `process.cwd()`, and every `repoInfo(`, `runGit(`, `writeRunState(`, `resolveIntegrationBranch(` and `preferRemoteTrackingRef(` call names `env` at paren depth 0 of its own arguments, outside a nested call or an arrow or function body. It reads blank-mode text, reports `stripperVerdict` as an offender, floors each call name per module, and keeps a named `NAMED_EXCEPTIONS` map for a call that reaches its env under another name.

_.claude/skills/bin-source-scan-conformance/SKILL.md:51_

> The same blindness holds for the scans a new module and its suite must pass, not only for the suite that scans. #6384 added `plugin/bin/lib/engine/` modules whose own suites were green while the repository scans were red, and needed a separate fix commit (`64c6788ce5`): raw text reads in new suites (`readText`), a hand-rolled containment test in `build.js` (`isPathContained`), a chmod denial case with its own skip condition (`chmodDenialSkip` from `tests/helpers/root.js`), `claim.js`'s gh seam (`tests/gh-host-seam-conformance.test.js`) and `admit.js`'s label read (`READY_PATH_ROSTER` in `tests/ready-gate-callers-conformance.test.js`). A task's test set chosen by hand from the module's name selects none of these. Before a task that adds a `plugin/bin` module is called done, run the impact-selected set (`npm test`), not only the module's suites, and read the PR's CI: a scan of the whole tree may lie outside the selection too.

### single-source-constant-guard

Does not apply: it governs "only X may define Y" guards over skill-size numbers (`budgets.js`). `MAX_HOOK_HOLD_MS` is not a skill-size limit; avoid a `*BUDGET*`/`*CEILING*` name with a `_BYTES`/`_CHARS` suffix on any new constant or `tests/skill-size-single-source.test.js` rule (a) fires. No rule quoted.

### node-test-output-evidence

Mostly does not apply: it governs code that parses `node --test` reporter output as evidence for a verdict; the plan has none. One test-authoring row transfers.

_.claude/skills/node-test-output-evidence/SKILL.md:135_

> | Reading a test's `✔` as proof that its body ran, when the call takes more than one options argument | `test(name, optsA, optsB, fn)` ignores the fourth argument and reports a pass, so two safety tests of `plugin/bin/lib/engine/worker.js` passed over any code until a mutation showed it (#6383, `affa164e8a`). Merge the options into one object, and see each new test go red once |

### docs/hooks.md (never-break-a-session, tiers, output channels, prefilter, in-process entry)

Applies to: `pre-tool-use.js`, `gh-read-gate.js`, `bash-prefilter.js`, the new hook tests, and the docs/hooks.md edit itself. There is no hold-time rule in docs/hooks.md: no hook documents a sleep or a maximum hold, so `MAX_HOOK_HOLD_MS` is new surface the doc edit must state (the closest prior art for bounded waits in hook code is the launcher's and `HOOK_FORGE_PROBE_TIMEOUT_MS`'s "15 s hook worst case" wording in call-bounds.md, quoted above). The documented output channels are: `hookSpecificOutput.permissionDecision: 'deny'` (block tier), non-blocking `systemMessage` (warn tier), `additionalContext` (inform tier, SessionStart/UserPromptSubmit only), and `updatedInput` (guard normalizer, never beside a `permissionDecision`).

_docs/hooks.md:5_

> - **Never break a session**, scoped to harness-dispatched hook events. Every such path — including a PreToolUse deny — exits 0; no hook module ever sets a non-zero `exit`. A deny is communicated entirely via `hookSpecificOutput.permissionDecision: 'deny'` in the stdout JSON, not the process exit code (see `pre-tool-use.js`'s own header comment for why exit 2 doesn't work for this). New modules must pass the garbage-stdin invariant test in `tests/hooks-dispatcher.test.js`. The directly invoked CLI verbs (`record-worktree`, `resolve-run-dir`, `close-run`, …) are a separate contract and may exit non-zero on malformed or rejected input. An unexpected exception escaping a verb's handler writes `claude-tweaks: {verb}: {message}` on stderr and exits 1 (#4932); a harness hook event that throws still exits 0 through the entry catch. Two flag outcomes are the dispatcher's, not the verb's, and both are decided before the verb's handler or any run-dir resolution runs: `--help` or `-h` anywhere in the argument list prints `claude-tweaks: usage: {usage}` on stdout and exits 0; it wins over an undeclared flag in the same call (`reconcile --dryrun --help` prints usage and exits 0). An undeclared flag, or a value flag followed by a `--`-prefixed token, writes nothing on stdout, writes two stderr lines (`claude-tweaks: {verb}: unknown flag '{token}'` or `claude-tweaks: {verb}: {flag} needs a value, got '{token}'`, then `claude-tweaks: usage: {usage}`) and exits 1 (`hooks.js`'s `KNOWN_FLAGS`, #1012/#1143, #4777, #4834). So a caller that captures stdout as a value (`resolve-run-dir`'s path) gets an empty value, and a caller that stops on a non-zero exit (`check-pass-reentry`, `close-run`) stops.

_docs/hooks.md:12_

> - **Tiered posture per `_shared/auto-mode-contract.md`:** block (E1 wrong-checkout commit; the `worktree-always` policy gate; the Review Console ask gate — an `AskUserQuestion` whose question carries `header: "Review Console"` (exact match) is denied only when the session provably owns its run, which excludes fallback attribution, ad-hoc dirs, and any `classifyOwnership` verdict other than `mine`, and that run's ceiling grants `consoleAutoResolve`; it fails open in every other case, including a session whose cwd is the main checkout while the run's worktree is still live or after it was removed, which resolves to its ad-hoc twin (#2783) or classifies `indeterminate`, rationale in `[IL-167]`), warn (non-blocking systemMessage), inform (SessionStart additionalContext), log (append to the run dir's `events.jsonl`). What the `worktree-always` gate covers, what it deliberately doesn't, and its one `.claude-tweaks/pipelines/` exemption are stated once — in `plugin/skills/_shared/policy-schema-coverage.md`'s `worktree-always` coverage block, pinned to `pre-tool-use.js`'s exported `GATE_COVERAGE` by `tests/hooks-gate-coverage.test.js`. Don't restate the list here or anywhere else; five files did and all five went stale `[IL-93]`.

_docs/hooks.md:14_

> - **Ambiguity resolves to allow** — E1 denies only provable mismatches. A recorded worktree whose path no longer exists also resolves to allow (fail-open) — tear-down without close-run ends enforcement, not the session. Ownership counts toward provability: `record-worktree` stamps the recording session's id (`CLAUDE_CODE_SESSION_ID`), and a wrong-checkout commit from a *different* session is allowed with a warn (`wd-foreign-session` event) instead of denied; missing identity on either side falls back to deny.

_docs/hooks.md:28_

>   - **Normalize, never bypass.** A PreToolUse `updatedInput` is applied before the guard and the guard re-checks the rewritten command (`docs/reference/pretooluse-updatedinput-worktree-guard.md`, measured on Claude Code 2.1.302), so the output never carries `permissionDecision`: an `allow` would skip the permission prompt for the rewritten text, and a rewrite into a refused form is refused anyway. `guardRewriteOutput` builds the `hookSpecificOutput` both wiring sites emit.

_docs/hooks.md:32_

>   - **Wiring.** `bash-prefilter.js`'s `earlyGate` requires it lazily inside a try on a pre-tool-use skip and returns `{ raw, skip: true, json }`; `bin/hooks.js` prints that JSON with `writeSync` and exits 0. On the full path, `pre-tool-use.js`'s `run()` calls `withGuardRewrite` at both return sites: the merge applies on allow outcomes only (an outcome that already has a `hookSpecificOutput`, a deny included, is left as it is), keeps any `systemMessage`, and requires the module lazily inside a try so a load fault there never disables a deny gate (`tests/hooks-dispatcher.test.js` pins that a throwing load still denies).

Sibling gate worth reading before writing the new one (not quoted, 5.8 KB): docs/hooks.md line 60, "In-flight PR gate (block tier, #6143)", and plugin/bin/lib/hooks/inflight-pr-gate.js: a lazily required Bash gate that parses gh commands via git-command.js, fails open on every unprovable answer and loads its heavy modules only once the command holds a matching call.

### Source-scan suites

Suites under `tests/` that read `plugin/bin` (or `tests/`) as text and so will judge the plan's new and modified files. All go through `plugin/bin/lib/strip-comments.js` (via `tests/helpers/strip-comments.js`), so a regex literal right after `)` or `}` can mis-parse and fail as `misparsed`.

- `tests/windows-hide-spawn-conformance.test.js`: every `child_process` call under `plugin/bin/` (execFileSync/spawnSync/spawn/execFile, incl. an alias or `deps.x || execFileSync` fallback) names `windowsHide` in its own argument text, or passes a bare identifier whose own `const X = { … }` literal names it; a spread (`{ ...QUIET }`) fails.
  - Sanctioned form for this plan: `spawnSync(process.execPath, …)` in `conditional-get.js`, `execFileSync('gh', …)` in `gh-read.js`/`issue-state.js`, any `net` child spawn: write `windowsHide: true` literally in each call.
- `tests/gh-host-seam-conformance.test.js`: every `gh` spawn wraps its options in `repo-resolve.js`'s `ghOptions(args, …)` (flags a `'gh'` argument whose call text lacks `ghOptions`, a `['gh', …]` argv array, a `gh …` shell string); no file but `repo-resolve.js` (and `lib/engine/claim.js`) builds or assigns `GH_HOST`; any bare `parseRepo(` over an origin/remote read must be in its `NOT_ORIGIN` map; a CLI that takes `--repo` joins `PIN_WIRED`, an origin-gated one `ORIGIN_GATED` + a `CLI_TABLE` row in `tests/helpers/gh-host-seam.js`.
  - Sanctioned form for this plan: `gh-read.js` runner default (`execFileSync('gh', args, ghOptions(args, { encoding: 'utf8', windowsHide: true, timeout }))`) and `issue-state.js`; the agent ask must not spell `GH_HOST` assignment.
- `tests/path-guard-conformance.test.js`: counts TOKENS: no bare `realpathSync` / `existsSync` in `plugin/bin/lib/` outside per-file exact-count ALLOWLIST; existence/type checks use `plugin/bin/lib/path-guard`'s `lstatType`, containment of resolved paths `resolveWithin`/`resolveLeaf`/`canonicalRealpath`.
  - Sanctioned form for this plan: checking the socket path or cache dir exists in `agent-transport.js`: use `lstatType` (or just connect and handle `ENOENT`/`ECONNREFUSED`), never `fs.existsSync`.
- `tests/path-containment-conformance.test.js`: no hand-rolled `startsWith(root + path.sep)` (also via an identifier bound to a `path.sep` expression) and no `startsWith('..')` on a `path.relative` result under `plugin/bin/`; use `shared-primitives.js`'s `isPathContained`.
  - Sanctioned form for this plan: any socket-path-under-config-dir containment check.
- `tests/bin-lib/exit-code-conformance.test.js`: the text a `require.main === module` guard governs may not call `process.exit(`; set `process.exitCode` instead (floors files walked > 50; flags a guard the stripper blanked).
  - Sanctioned form for this plan: `gh-read.js` and `agent-ask-child.js` entries (the child must write its one line and set `process.exitCode`, not `process.exit`, to avoid truncated stdout).
- `tests/bin-lib/cli-entry-conformance.test.js`: every top-level `plugin/bin/*.js` exports `run`, ends with a `require.main === module` guard, and has no `process.exitCode`/`process.exit(` above the last guard (floor 120 files; `NOT_YET` list only shrinks; `hooks.js` is the one `EXEMPT`).
  - Sanctioned form for this plan: `plugin/bin/gh-read.js` is a new top-level CLI so must meet it (`module.exports = { run, realDeps }`; last statement `if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);`). `agent-ask-child.js` lives under `lib/gh-cache/`, not top level, so this scan does not walk it, but exit-code-conformance does.
- `tests/hooks-event-env-conformance.test.js`: listed hook event modules (`EVENT_MODULES`, includes `pre-tool-use.js` and the sibling gates `inflight-pr-gate.js`, `dispatch-prompt-gate.js`, `named-run.js`) name neither `process.env` nor `process.cwd()` in comment-stripped source, and every `repoInfo(`/`runGit(`/`writeRunState(`/`resolveIntegrationBranch(`/`preferRemoteTrackingRef(` call names `env`; per-call-name FLOORS per module.
  - Sanctioned form for this plan: `pre-tool-use.js` edits: read env/cwd from `ctx`. A new `gh-read-gate.js` is a gate module like `inflight-pr-gate.js`: add it to `EVENT_MODULES` (and a `FLOORS` row) so it is held to the same rule, and pass `env` from `ctx.env` into the agent transport.
- `tests/hooks-event-process-ceiling.test.js`: converted hook-event test files hold at most `CEILING` (20) `spawnCli(HOOKS` call sites in total, and no raw spawn of `hooks.js` or `spawnCli(` inside a loop; add newly converted files to its `CONVERTED` list.
  - Sanctioned form for this plan: the new `node plugin/bin/hooks.js pre-tool-use` + fake agent socket test is a real-process test: it spends one of the ceiling slots (check current count first) and needs a `// real process: <reason>` comment; everything else goes through `runHookCli`.
- `tests/hooks-bash-prefilter.test.js`: differential corpus: the Bash prefilter must be a superset of the guard parsers; every guarded program word/shape needs a corpus line, and every corpus command must produce a target through the real parsers.
  - Sanctioned form for this plan: `bash-prefilter.js` widening (`gh` + `issue|pr|run|api`): add a corpus line per widened shape and the new parser entry in `PARSERS_BY_EVENT`; the gate parser must be reachable from `GUARDED_PROGRAM_WORDS`.
- `tests/wall-clock-budget-conformance.test.js`: no `performance.now`/`Date.now`/`hrtime` comparison against a numeric literal or constant in any `tests/**/*.test.js` (budget goes in `perf/`, ALLOWLIST needs a reason).
  - Sanctioned form for this plan: tests of the hold time / socket timeouts: use injected clocks/sleep seams and a fake `sleep` that records ms; never assert elapsed real time. The linearity probe for the command scan goes in `perf/gh-read-gate-linearity.test.js`.
- `tests/raw-markdown-read-conformance.test.js`: every text-mode read of a repo-rooted tracked file in `tests/**/*.test.js` goes through `tests/helpers/read-skill.js`'s `readText` unless provably JSON.
  - Sanctioned form for this plan: any new test reading `docs/hooks.md` / source text.
- `tests/bin-lib/gh-cache/repo-view-single-site.test.js`: `gh repo view` argv is spelled in exactly one module (`gh-cache/repo-identity.js`); other sites call `readRepoIdentity`.
  - Sanctioned form for this plan: `gh-read.js` / `issue-state.js` must resolve the repo through `readRepoIdentity` or the existing getter, never spell `['repo', 'view', …]`.
- `tests/tmp-dir-cleanup-conformance.test.js`: a test file that calls `mkdtemp`/`mkdtempSync` rooted at tmpdir needs a removal call or the `tests/helpers/tmp-dir.js` helper.
  - Sanctioned form for this plan: new tests making a fake agent socket dir or fixture home.
- `tests/git-status-optional-locks.test.js and tests/git-path-read-conformance.test.js`: every read-only `git status` argv passes `--no-optional-locks`; every git path-list read passes `-z` (+ `--end-of-options` before a ref).
  - Sanctioned form for this plan: only if any new file shells out to git.
- `tests/skill-size-single-source.test.js`: no declaration or comparison of a skill-size number outside `plugin/bin/lib/skill-audit/budgets.js` (rule (a) names `*CEILING*`/`*BUDGET*` + `_BYTES`/`_CHARS`; `UPPER_CASE` size comparisons against a tainted value land in `unclassified`).
  - Sanctioned form for this plan: `MAX_HOOK_HOLD_MS` is safe (no `_BYTES`/`_CHARS`, not a size).

Other context found by grep (not a scan): sync sleeps in `plugin/bin` are written inline as `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)` (`lib/file-lock.js:27`, `lib/git-retry.js:27`, `lib/atomic-write.js:25`, `closing-links.js:182`, `lib/verify/run.js:90` take it as an injectable `sleep = (ms) => Atomics.wait(...)` parameter); copy that injectable shape so tests pass a recording `sleep`.
