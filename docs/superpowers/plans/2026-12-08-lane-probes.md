# Lane Probes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure the Claude Code hook and operating-system facts the heavy-run machine lane rests on, with throwaway maintainer probe scripts under `tools/lane-probes/`, and record the results in `docs/reference/heavy-run-lane-probes.md`.

**Architecture:** Six small Node CLIs, each a `run(argv, deps)` seam in the shape of `tools/typed-command-probe.js`: a probe hook that logs JSONL, a process reader for macOS and Linux, a prototype shell-claiming watcher, a judge that turns a probe log into answer lines, a CPU-sampling check against the shell's `times` figure, and a one-second idle-core sampler with a report. Then the probes run in throwaway sessions and a reference doc records them. Nothing under `plugin/` changes.

**Tech Stack:** Node 20+ (CI is Node 20), `node:test`, POSIX `/bin/sh`, `ps` on macOS, `/proc` on Linux, Docker `node:20`, python3 `pty` for driving interactive sessions.

**Spec:** `.claude-tweaks/pipelines/2026-12-08T082611-spec-6853/work/6853-spec.md` (record #6853)

## Global Constraints

- Nothing under `plugin/` is created or modified: `git diff --name-only origin/main...HEAD -- plugin/` prints nothing (AC10). Requiring `plugin/bin/lib/test-cost/measure.js` from a tool is fine; editing it is not.
- Every CLI: `'use strict'`, a header comment stating usage and exit codes, `module.exports = { run, ...pure helpers }`, and `if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps)` (or `run(...).then(c => { process.exitCode = c; })` when async); never `process.exit()` after writing stdout (the write can be cut short).
- Exit codes exactly as the spec fixes them: judge 0 printed / 1 log unreadable / 2 usage; cpu-sampling 0 / 2; room-samples 0 / 1 file unreadable / 2 usage; shell-claim 0 / 2.
- `hook-log.js` prints nothing on stdout or stderr and exits 0 on every path, errors included: any JSON a PreToolUse hook prints can be read as a decision about the call.
- The probe hook is registered only in a throwaway session's scratch settings file or scratch plugin, never in the user's real settings.
- Probe evidence in the doc replaces local paths with `<scratchpad>`, `~`, `<session>` (AC4), as `docs/reference/exec-form-hooks-probe.md` does. The doc never cites the uncommitted design folder (`docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/`).
- Room samples: the 20-hour sampling clock already started at 2026-12-08 08:32 UTC with a scratch sampler (`~/.cache/claude-tweaks-lane-probes/early-room-sampler.js` writing `~/.cache/claude-tweaks-lane-probes/room-samples.jsonl`; a companion `load-log.jsonl` beside it records load average and claude process counts every 10 minutes). Its line is `{"t":<ms>,"idleCores":<number>}` with `idleCores` = sum over cores of idle ms in the second / 1000, rounded to 3 decimals. `room-samples.js --sample` must write the identical shape and rounding so `--report` reads either. Do not stop or restart these processes.
- Governing project skill `regex-scan-linearity` (tools/ scans over unbounded text) applies to the `ps` line and `times` parsing; quoted: "Probe before review, not after." and "**A `\s` that crosses newlines under `/m`.** `^\s*` restarts at every line and runs across blank-line runs. Fix: `[ \t]`". Parse `ps` output one line at a time with an anchored, bounded pattern (`^[ \t]*(\d+)[ \t]+(\d+)[ \t]+(\S+)[ \t]+(.*)$` on a single line), never a `/m` regex over the whole output.
- **Spec reconciliation (judge output) — decided by the user at plan review (Reading A):** AC5 says the subagent fixture prints exactly two lines, while AC6 says a log with neither BANG marker prints `bang-command-through-hook: unknown (no control call)`. Both hold under this rule: by default the judge prints a question's line only when the log holds a line from that question's probe (hook questions: any `cmd` containing `SLOWMARK` or `FAST-B`; identical-calls: any `shell-claim` line; bang: any `cmd` containing `BANG`); an optional `--question <name>` prints that one question's line whatever the log holds, `unknown (...)` when its calls are missing. Within a printed probe, a missing call gives `<question>: unknown (<what is missing>)`. An empty judge output for a probe is that probe's row `fail` with `Not run:` (Task 5).
- **No synthetic load inside the sampling window unrecorded (spec Manual Steps: "do not run a replay or other synthetic load during it").** Every step that puts probe load on this machine while the room sampler runs (Task 2 Step 5; Task 5 Steps 1–6; any `cpu-sampling.js` or `npm test` run done as a probe) appends one line `{"start":<ms>,"end":<ms>,"what":"<step>"}` to `~/.cache/claude-tweaks-lane-probes/synthetic-load.jsonl` (start taken before the load begins, end after it stops). Task 6 reports with `--exclude` that file, which drops those seconds plus 60 s after each end. Ordinary development work in this build (implementers' focused test runs) is ordinary use and is not recorded.

## Review Focus

1. A probe log with a truncated or non-JSON line (a hook killed mid-append): the judge skips that line and still answers from the rest, never exits 1 (exit 1 is only for an unreadable file).
2. `ps` `time` values past one hour or one day (`1-02:03:04.05`, `75:12.34`): parsed to the right millisecond count, not dropped.
3. A Linux `/proc/<pid>/stat` whose command name holds spaces or a `)` (`1234 (my ) proc) S 1 ...`): fields are read after the **last** `)`; a process that exits between listing and reading is skipped, not a crash.
4. An operating-system CPU figure of 0 (an instant command) or a missing `times` figure: cpu-sampling prints `missed n/a · verdict: fail` rather than dividing by zero or printing `NaN`.
5. A room-samples file with a gap (machine asleep): runs never span two samples more than 1500 ms apart (AC8's second fixture), and a file with fewer samples than a run length reports `0.0% (0 of 0 start seconds)` for that length.

Each is pinned by a test in the task that owns the code.

---

### Task 1: The probe-log judge

**Role:** integration

**Files:**
- Create: `tools/lane-probes/judge.js`
- Test: `tests/lane-probes/judge.test.js`

**Interfaces:**
- Produces: `parseLog(text: string) -> object[]` (one object per JSON line, unparseable lines skipped); `identicalCalls(lines: object[]) -> { answer: 'yes'|'no'|'unknown', calls: number, shells: number, line: string }`; `judgeLines(lines: object[], { question?: string }) -> string[]`; `run(argv, deps) -> number` with `deps = { stdout, stderr, readFile }`. Question names: `wait-outside-time-limit`, `parallel-call-held-up`, `identical-calls`, `bang-command-through-hook`.

Rules (spec Technical Approach "How judge.js decides"): group lines by `id`; a call is the set of lines sharing an `id`, found by the `cmd` of its PreToolUse start line.
- `wait-outside-time-limit`: the call whose `cmd` contains `SLOWMARK-C`; hook wait = its PreToolUse end `t` − start `t`; command = PostToolUse `duration`; limit = `timeout`; seconds to one decimal. `yes` when a PostToolUse line exists and `interrupted` is not `true` (absent reads as not interrupted). Line: `wait-outside-time-limit: yes (SLOWMARK-C: hook waited 20.0 s, command 8.0 s, time limit 10.0 s, not interrupted)`; interrupted gives `no (... , interrupted)` with the same figures; no PostToolUse gives `no (SLOWMARK-C: no PostToolUse line)`; a PreToolUse with no `timeout` gives `unknown (SLOWMARK-C: no timeout field)` and a PostToolUse with no `duration` gives `unknown (SLOWMARK-C: no duration field)` (no `NaN`, no `yes` without a limit in force); no SLOWMARK-C call gives `unknown (no SLOWMARK-C call)`.
- `parallel-call-held-up`: `no` when FAST-B's PreToolUse end `t` is before SLOWMARK-A's PreToolUse end `t`: `parallel-call-held-up: no (FAST-B ended 19.8 s before SLOWMARK-A's hook)`; otherwise `yes (FAST-B ended <x> s after SLOWMARK-A's hook)`; a missing call gives `unknown (no FAST-B call)` / `unknown (no SLOWMARK-A call)`.
- `identical-calls`: the two PreToolUse start lines with the same `cmd` under 1000 ms apart; their claim lines are `ev: "shell-claim"` lines whose `callId` is one of the two ids. "shells" = distinct non-null `shellPid` values across those claim lines. `yes` needs exactly one claim line per call, both non-null and different. Line: `identical-calls: 2 calls, 2 shells, each shell claimed once: yes` (or `: no` with the counts as found); no such pair gives `identical-calls: unknown (no two identical calls under 1 s apart)`.
- `bang-command-through-hook`: `yes` when any PreToolUse line's `cmd` contains `BANGMARK`; else `no` when one contains `BANGCONTROL`; else `unknown (no control call)`.
- Default output order: the two hook questions, then identical-calls, then bang, each only when its probe's lines are present (Global Constraints' reconciliation). CLI: `node tools/lane-probes/judge.js --log <file> [--question <name>]`; an unknown flag, a missing `--log` or an unknown question name is exit 2 with a usage line on stderr.

- [ ] **Step 1: Write the failing tests** in `tests/lane-probes/judge.test.js`, driving `run` with a captured `stdout` and fixture text built in the test file:
  - `AC5.1: subagent fixture prints exactly the two hook lines` — fixture rebuilt from the spec's Gotchas figures: SLOWMARK-A PreToolUse start 1796714389871 end 1796714409872; FAST-B PreToolUse start 1796714390050 end 1796714390052, PostToolUse `duration` 194; SLOWMARK-C (`timeout` 10000) PreToolUse start 1796714411366 end 1796714431368, PostToolUse `duration` 8016; no `interrupted` fields; SLOWMARK-C's cmd `echo SLOWMARK-C; sleep 8; date +%s`. Assert stdout deep-equals the two exact lines of AC5 and exit 0.
  - `AC5.2: interrupted SLOWMARK-C prints no` — same fixture with `interrupted: true` on SLOWMARK-C's PostToolUse; first line starts `wait-outside-time-limit: no `.
  - `AC5.3: FAST-B ending after SLOWMARK-A prints held up` — FAST-B PreToolUse end moved to 1796714410372; second line starts `parallel-call-held-up: yes `.
  - `AC6.1: identical calls with distinct claims print yes` — two PreToolUse starts, cmd `sleep 3; echo IDENTICAL`, 300 ms apart, claim lines shellPid 501 and 502: line equals `identical-calls: 2 calls, 2 shells, each shell claimed once: yes`.
  - `AC6.2: same shellPid twice prints no` and `AC6.3: a null claim prints no` — each line ends `: no`.
  - `AC6.4: BANGMARK through the hook prints yes`, `AC6.5: only BANGCONTROL prints no`, `AC6.6: neither prints unknown (no control call)` (the last via `--question bang-command-through-hook` on the AC5 fixture).
  - `identicalCalls is exported and judges the same as the CLI` — call `identicalCalls(parseLog(fixture))` directly; `answer === 'yes'`.
  - `a SLOWMARK-C with no timeout prints unknown` — AC5 fixture with `timeout` removed from SLOWMARK-C's PreToolUse lines: first line equals `wait-outside-time-limit: unknown (SLOWMARK-C: no timeout field)`.
  - Review Focus 1: `a truncated JSON line is skipped` — append `{"t":17967` to the AC5 fixture; output unchanged, exit 0. `an unreadable log exits 1`; `a missing --log exits 2`.

- [ ] **Step 2: Run to see them fail**
  Run: `node --test tests/lane-probes/judge.test.js`
  Expected: FAIL — `Cannot find module '../../tools/lane-probes/judge'`

- [ ] **Step 3: Implement `tools/lane-probes/judge.js`** with the interfaces and rules above.

- [ ] **Step 4: Run to see them pass**
  Run: `node --test tests/lane-probes/judge.test.js`
  Expected: PASS, every test

- [ ] **Step 5: Commit** — `git add tools/lane-probes/judge.js tests/lane-probes/judge.test.js` then `git commit -m "Add lane-probes judge — answers hook, identical-call and bang questions from a probe log (#6853)"`

### Task 2: Process reader and CPU-sampling check

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tools/lane-probes/proc-read.js`
- Create: `tools/lane-probes/cpu-sampling.js`
- Test: `tests/lane-probes/cpu-sampling.test.js`
- Waived `plugin/bin/lib/test-cost/measure.js`: read only — cpu-sampling requires its `prepare` and `parseTimes` so both figures come from the same wrapper (spec Gotchas); not modified.

**Interfaces:**
- Produces (proc-read): `parsePsTime(token: string) -> number|null` (ms; `[dd-][hh:]mm:ss.cc`); `parsePsLine(line: string) -> { pid, ppid, cpuMs, command }|null`; `parseProcStat(text: string, clkTck: number) -> { ppid, cpuMs }|null` (fields after the last `)`: ppid = field 4, utime = 14, stime = 15, i.e. indices 1, 11, 12 of the post-paren split); `listProcesses({ platform?, execFile?, fs? }) -> Array<{ pid, ppid, cpuMs, command }>` (macOS: `ps -axww -o pid=,ppid=,time=,command=` with env `LC_ALL=C`; Linux: every numeric `/proc/<pid>` with `stat` and `cmdline` NULs read as spaces, clock ticks from `getconf CLK_TCK`, default 100; a process gone mid-read is skipped); `childrenOf(pid, list) -> list`; `descendantsOf(pid, list) -> list`.
- Produces (cpu-sampling): `formatResult(sampledCoreS: number, osCoreS: number|null) -> string`; `run(argv, deps) -> Promise<number>`.

cpu-sampling: builds the command (default: `--processes` N, default 2000, short processes eight at a time, each a `/bin/sh` arithmetic busy loop of 20000 iterations, e.g. `seq 1 N | xargs -P 8 -n 1 /bin/sh -c '<loop>' _`; or `--command "<cmd>"` verbatim), wraps it with `measure.js`'s `prepare(command, { timesFile })`, spawns `/bin/sh -c <wrapped>`, and once a second lists processes and records, per descendant pid of the wrapper shell (the wrapper itself excluded), the last-seen `cpuMs`. Sampled figure = sum of last-seen values. OS figure = `parseTimes` user + system from the times file. Prints `formatResult(...)`: `sampled <a> core-s · operating system <b> core-s · missed <c>% · verdict: pass|fail`, a/b/c to one decimal, missed = (b − a) / b × 100, pass when missed ≤ 20.0; b of 0 or null prints `missed n/a · verdict: fail`. Do not "fix" the miss of a process that starts and ends between samples: that miss is the measurement (spec Gotchas).

- [ ] **Step 1: Write the failing tests** in `tests/lane-probes/cpu-sampling.test.js`:
  - `AC7.1: 7.5 against 10 core-s misses 25.0% and fails` — `formatResult(7.5, 10)` contains `missed 25.0% · verdict: fail` and starts `sampled 7.5 core-s · operating system 10.0 core-s`.
  - `AC7.2: 8.0 against 10 core-s misses 20.0% and passes` — contains `missed 20.0% · verdict: pass`.
  - Review Focus 4: `a zero or missing OS figure prints n/a and fails` — `formatResult(0, 0)` and `formatResult(1, null)` contain `missed n/a · verdict: fail`.
  - Review Focus 2: `parsePsTime reads every ps time form` — `'0:01.50'` → 1500, `'75:12.34'` → 4512340, `'02:03:04.05'` → 7384050, `'1-02:03:04.05'` → 93784050, `'garbage'` → null.
  - `parsePsLine keeps a long command line whole` — `'  123   45   0:00.10 /bin/zsh -c source x && eval ' + 'a'.repeat(5000)` gives pid 123, ppid 45, cpuMs 100, command of length > 5000.
  - Review Focus 3: `parseProcStat reads after the last paren` — `'1234 (my ) proc) S 77 0 0 0 -1 0 0 0 0 0 250 50 0 0'` with clkTck 100 gives `{ ppid: 77, cpuMs: 3000 }`; `'garbage'` → null.
  - `descendantsOf walks grandchildren` over a hand-built list (1 → 2 → 3, 1 → 4, 5 unrelated): pids `[2, 3, 4]` in any order.

- [ ] **Step 2: Run to see them fail**
  Run: `node --test tests/lane-probes/cpu-sampling.test.js`
  Expected: FAIL — `Cannot find module`

- [ ] **Step 3: Implement `tools/lane-probes/proc-read.js` and `tools/lane-probes/cpu-sampling.js`** with the interfaces above. CLI: `node tools/lane-probes/cpu-sampling.js [--command "<cmd>"] [--processes <n>]`; a non-positive-integer `--processes`, both flags together, or an unknown flag is exit 2.

- [ ] **Step 4: Run to see them pass**
  Run: `node --test tests/lane-probes/cpu-sampling.test.js`
  Expected: PASS

- [ ] **Step 5: Smoke run on this machine** (scratch, not committed; record the run in `synthetic-load.jsonl` per Global Constraints)
  Run: `node tools/lane-probes/cpu-sampling.js --processes 200`
  Expected: one line matching `^sampled [0-9.]+ core-s · operating system [0-9.]+ core-s · missed (-?[0-9.]+%|n/a) · verdict: (pass|fail)$`, exit 0

- [ ] **Step 6: Commit** — `git add tools/lane-probes/proc-read.js tools/lane-probes/cpu-sampling.js tests/lane-probes/cpu-sampling.test.js` then `git commit -m "Add lane-probes process reader and CPU-sampling check (#6853)"`

### Task 3: Room samples and report

**Role:** integration

**Files:**
- Create: `tools/lane-probes/room-samples.js`
- Test: `tests/lane-probes/room-samples.test.js`

**Interfaces:**
- Produces: `idleCoresBetween(prevIdleMs: number[], curIdleMs: number[]) -> number` (sum of per-core idle deltas / 1000, rounded to 3 decimals, negative deltas as 0); `report(samples: Array<{t, idleCores}>) -> string[]`; `run(argv, deps) -> number|Promise<number>` with `deps = { stdout, stderr, readFile, appendFile, cpus, now, setInterval }`.

Report lines, in order: `hours sampled: <h, 2 decimals> (first <ISO>, last <ISO>)` (h = number of samples kept / 3600, each sample being one second, so gaps and excluded seconds do not count); `seconds with a core idle: <p, 1 decimal>%` (share of samples with `idleCores >= 1`); then for L in 8, 41, 150 exactly: `runs of <L> s: <p>% (<good> of <fit> start seconds)`. Split the series into segments wherever two consecutive samples are more than 1500 ms apart; within a segment of n samples the start positions that fit are 0..n−L; a start is good when all L samples have `idleCores >= 1`; fit and good are summed over segments; p = good / fit × 100, and `0.0%` when fit is 0. Keep one sliding count per segment (linear time; a day is 86 400 samples).

`--report <file> [--exclude <file>]`: the exclude file holds `{start, end}` JSON lines; a sample with `start <= t <= end + 60000` for any line is dropped before the report (a dropped stretch is a gap, so it splits runs); an unreadable exclude file is exit 1.

CLI: `--sample --out <file> [--hours <n>]` appends one `{t, idleCores}` line per second from `os.cpus()` idle times and stops after `--hours` (default 24; a value under 20 or not a number is exit 2); `--report <file>` prints the report (exit 1 when the file is unreadable; unparseable lines skipped). Anything else is exit 2.

- [ ] **Step 1: Write the failing tests** in `tests/lane-probes/room-samples.test.js`:
  - `AC8.1: 300-second fixture with a 60-second busy stretch` — samples t = 0, 1000, …, 299000 (plus a fixed epoch base), `idleCores` 0 for seconds 100–159, 2 otherwise. Assert the report contains `seconds with a core idle: 80.0%`, `runs of 8 s: 77.1% (226 of 293 start seconds)`, `runs of 41 s: 61.5% (160 of 260 start seconds)`, `runs of 150 s: 0.0% (0 of 151 start seconds)`.
  - `AC8.2: a step over 1500 ms splits the series` — 100 samples all 2, a 5000 ms step after the 50th: contains `runs of 41 s: 100.0% (20 of 20 start seconds)`.
  - Review Focus 5: `a series shorter than a run reports 0 of 0` — 5 samples: contains `runs of 8 s: 0.0% (0 of 0 start seconds)`.
  - `hours sampled counts samples` — the AC8.1 fixture's first line starts `hours sampled: 0.08 (first `.
  - `--exclude drops a stretch and splits runs` — the AC8.2 100-sample fixture without its step, with an exclude line covering samples 45–49 (`end` + 60 s reaching past sample 50 is fine: drop every sample with `start <= t <= end + 60000`): the kept samples split around the dropped ones and no 41-second run spans the drop; assert `hours sampled` reflects only the kept count.
  - `idleCoresBetween sums per-core idle deltas` — `idleCoresBetween([0, 1000], [500, 1900])` → 1.4; a counter that went backwards counts 0.
  - `--hours under 20 is refused` — `run(['--sample', '--out', f, '--hours', '19'], deps)` returns 2 and writes nothing; `an unreadable report file exits 1`.

- [ ] **Step 2: Run to see them fail**
  Run: `node --test tests/lane-probes/room-samples.test.js`
  Expected: FAIL — `Cannot find module`

- [ ] **Step 3: Implement `tools/lane-probes/room-samples.js`**

- [ ] **Step 4: Run to see them pass**
  Run: `node --test tests/lane-probes/room-samples.test.js`
  Expected: PASS

- [ ] **Step 5: Check it reads the running sampler's file** (scratch)
  Run: `node tools/lane-probes/room-samples.js --report ~/.cache/claude-tweaks-lane-probes/room-samples.jsonl`
  Expected: five lines, the first starting `hours sampled: `, exit 0

- [ ] **Step 6: Commit** — `git add tools/lane-probes/room-samples.js tests/lane-probes/room-samples.test.js` then `git commit -m "Add lane-probes room sampler and report (#6853)"`

### Task 4: Probe hook, shell-claim prototype, and the tools/ entry

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tools/lane-probes/hook-log.js`
- Create: `tools/lane-probes/shell-claim.js`
- Modify: `docs/plugin-structure.md` (the `tools/` entry, after `typed-command-probe.js`'s item)

**Interfaces:**
- Consumes: `listProcesses`, `childrenOf` (Task 2); `identicalCalls` (Task 1).
- Produces (hook-log): reads the hook payload JSON from stdin and appends, to `LANE_PROBE_LOG`, `{t, phase: 'start', ev, id, cmd, timeout, agent, agentType, ppid}` then (PreToolUse whose `cmd` contains `SLOWMARK`: after sleeping 20 s) `{..., phase: 'end'}`. Fields: `ev` = `hook_event_name`; `id` = `tool_use_id`; `cmd` = `tool_input.command`; `timeout` = `tool_input.timeout` when present; `agent` = `agent_id` or null; `agentType` = `agent_type` when present; `ppid` = `process.ppid`; PostToolUse adds `duration` (`duration_ms`, top level, else `tool_response.duration_ms`) and `interrupted` (`tool_response.interrupted` when present). With `LANE_PROBE_CLAIM=1`, a PreToolUse also spawns `shell-claim.js` detached (`detached: true, stdio: 'ignore'`, `unref()`) with `--session $CLAUDE_PID --call <id> --text <cmd> --log $LANE_PROBE_LOG --claim-dir <dirname(log)>/claims`. No output, exit 0, every error swallowed; no `LANE_PROBE_LOG` means do nothing.
- Produces (shell-claim): `isShellCommand(command: string) -> boolean` (first token's basename is `sh`, `bash`, `zsh` or `dash`, so a claimer whose own argv holds the text is never a candidate); `run(argv, deps) -> Promise<number>`. Before polling, `fs.mkdirSync(<claim dir>, { recursive: true })`. Every 50 ms for up to 30 s: children of `--session` that are shells and whose command line contains `--text`, in pid order; take the first whose `fs.openSync(<claim dir>/shell-<pid>.claim, 'wx')` succeeds (EEXIST = already claimed, skip; any other open or mkdir error appends `{t, ev: 'shell-claim', callId, shellPid: null, error: '<code>'}` and exits 0); append `{t, ev: 'shell-claim', callId, shellPid}` (null after 30 s). `--self-test`: in a temp dir, spawn two `/bin/sh -c 'sleep 3; echo IDENTICAL'` children, append two synthetic PreToolUse start lines (ids `self-1`, `self-2`, cmd `sleep 3; echo IDENTICAL`, `t` now) to a temp log, run two claimers as child processes with `--session <own pid>`, wait for both, print `identicalCalls(parseLog(log)).line`, exit 0. Missing flags = exit 2.

- [ ] **Step 1: Implement `tools/lane-probes/hook-log.js` and `tools/lane-probes/shell-claim.js`** with the interfaces above.

- [ ] **Step 2: Self-test the claimer on macOS**
  Run: `node tools/lane-probes/shell-claim.js --self-test`
  Expected: `identical-calls: 2 calls, 2 shells, each shell claimed once: yes`, exit 0

- [ ] **Step 3: Check the hook prints nothing and logs both phases** (scratch)
  Run: `printf '%s' '{"hook_event_name":"PreToolUse","tool_use_id":"t1","tool_input":{"command":"echo hi","timeout":5000}}' | LANE_PROBE_LOG=<scratch>/p.jsonl node tools/lane-probes/hook-log.js` then `cat <scratch>/p.jsonl`
  Expected: the first command prints nothing and exits 0; the log holds two lines, `phase` start then end, `id` `t1`, `timeout` 5000, `agent` null. Repeat with malformed stdin (`printf 'x'`): nothing printed, exit 0.

- [ ] **Step 4: Add the tools/ entry** to `docs/plugin-structure.md`, in the same one-item-per-tool style as its neighbours: `lane-probes/` (#6853) naming `hook-log.js` (throwaway PreToolUse/PostToolUse probe hook; env `LANE_PROBE_LOG`, `LANE_PROBE_CLAIM`; prints nothing, exit 0), `proc-read.js` (module: children, command lines and cumulative CPU on macOS and Linux), `shell-claim.js` (`--session <pid> --call <id> --text <text> --log <file> --claim-dir <dir>` or `--self-test`; exit 0 printed, 2 usage), `judge.js` (`--log <file> [--question <name>]`; exit 0 printed, 1 log unreadable, 2 usage; tests in tests/lane-probes/judge.test.js), `cpu-sampling.js` (`[--command "<cmd>"] [--processes <n>]`; exit 0 printed, 2 usage; tests in tests/lane-probes/cpu-sampling.test.js), `room-samples.js` (`--sample --out <file> [--hours <n>]` or `--report <file> [--exclude <file>]`; exit 0, 1 file unreadable, 2 usage; tests in tests/lane-probes/room-samples.test.js), and the results in docs/reference/heavy-run-lane-probes.md (AC12).

- [ ] **Step 5: Verify the entry** (AC12.1)
  Run: `grep -c 'lane-probes/' docs/plugin-structure.md` and `grep -o 'hook-log.js\|proc-read.js\|shell-claim.js\|judge.js\|cpu-sampling.js\|room-samples.js' docs/plugin-structure.md | sort -u`
  Expected: a count ≥ 1, and all six names listed

- [ ] **Step 6: Run the three suites and the docs conformance tests that read plugin-structure.md**
  Run: `node --test tests/lane-probes/` and `npm test` (impact-selected)
  Expected: PASS

- [ ] **Step 7: Commit** — `git add tools/lane-probes/hook-log.js tools/lane-probes/shell-claim.js docs/plugin-structure.md` then `git commit -m "Add lane-probes hook and shell-claim prototype — tools/ entry for lane-probes (#6853)"`

### Task 5: Run the session probes and write the results doc

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `docs/reference/heavy-run-lane-probes.md`
- Waived `tools/lane-probes/*.js`: run, not modified (a defect found while probing is fixed in its own commit with its test re-run)
- Waived `docs/hooks.md`: read only — its "Measured: hook holds and socket reach" section is the pty-driver recipe Steps 1–4 follow
- Waived `tools/test-container.js`: read only — the spec's `linux` probe runs the stock `node:20` image directly (Step 6), not the pinned test image; named here because the spec's Current State cites it as the existing Linux route

**Interfaces:**
- Consumes: every script from Tasks 1–4.

Every step below records its load interval in `~/.cache/claude-tweaks-lane-probes/synthetic-load.jsonl` (Global Constraints). A probe whose judge prints nothing for it is `fail` with `Not run:`.

Driving sessions: a scratch python3 `pty.fork()` driver (uncommitted, in the session scratchpad) as `docs/hooks.md`'s "Measured: hook holds and socket reach" section describes: launch `env -i HOME="$HOME" PATH="$PATH" LANE_PROBE_LOG=<log> [LANE_PROBE_CLAIM=1] [CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1] claude --permission-mode bypassPermissions --settings <scratch settings.json>` in a scratch directory (160x50 window), answer the folder trust dialog, type the prompt, read the screen until done or a time limit, send `/exit`, keep the pty transcript. The scratch settings register `node <worktree>/tools/lane-probes/hook-log.js` for PreToolUse and PostToolUse with matcher `Bash` (REPL mode: whatever matcher its shell calls fire under — record it). The same driver covers every probe below; record its setup in the doc's Setup section.

- [ ] **Step 1: subagent-interactive** — prompt the main agent to dispatch one subagent that runs `echo SLOWMARK-A; date +%s` and `echo FAST-B; date +%s` as parallel Bash calls, then `echo SLOWMARK-C; sleep 8; date +%s` with `timeout` 10000. Run `node tools/lane-probes/judge.js --log <log>`. Pass: `wait-outside-time-limit: yes` and `parallel-call-held-up: no`, and the hook lines carry a non-null `agent`.
- [ ] **Step 2: repl-mode** — same three calls from the session's JavaScript REPL (A and B in one `Promise.all`, then C with a 10000 ms limit), launched with `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` (confirm REPL mode from the tool list in the pty transcript — spec ASSUMPTION; if it does not put the session in REPL mode, look in `claude --help` and the docs; none found → row `fail` with `Not run:`). For one call record the shell's pid, parent and command line and each ancestor's up to the `claude` process (`ps -o pid=,ppid=,command= -p <pid>`), and a hook's `printenv`. Pass: both judge answers as in Step 1, and the shell is a direct child of the `CLAUDE_PID` process with the call's text in its command line; any other chain is `fail`, quoted as seen. Name the env variable or payload field that tells a REPL-mode session apart, or state none was found (AC11.3).
- [ ] **Step 3: identical-calls** — in a subagent of the interactive session with `LANE_PROBE_CLAIM=1`, two parallel Bash calls of `sleep 3; echo IDENTICAL`, five runs, one log each; judge each. Pass: all five print `: yes`. Run once in REPL mode and record it. For one run record each hook's `ppid` and each claimed shell's parent pid beside `CLAUDE_PID`.
- [ ] **Step 4: bang-command** — the driver types `! echo BANGMARK`, then asks the agent to run `echo BANGCONTROL`. Quote the transcript lines showing `BANGMARK`'s output. Pass: `bang-command-through-hook: no`; `yes` is `fail` (goes back to the maintainer); `unknown` or no BANGMARK output is `fail` with `Not run:`.
- [ ] **Step 5: short-process-build** — `node tools/lane-probes/cpu-sampling.js` (default build), and once with `--command` naming a real build of many short processes: `pnpm --filter web build` in a dispatch worktree of a project with a `web` package if one exists on this machine, else `npm test` in this checkout. Name the exact command and folder. Pass: missed ≤ 20% in both. State the bias direction: `times` counts only waited-for descendants, so the true CPU is at least the OS figure and the true missed share at least the one printed.
- [ ] **Step 6: linux** — `docker run --rm -v <worktree>:/repo:ro node:20 node /repo/tools/lane-probes/cpu-sampling.js` and `docker run --rm -v <worktree>:/repo:ro node:20 node /repo/tools/lane-probes/shell-claim.js --self-test` (spec ASSUMPTION: `/proc` reads work in the container — this run is the check). Pass: `verdict: pass` and the self-test line ending `yes`. State that this covers a `node:20` container under Docker on this Mac (a Linux kernel in its VM), not a Linux host.
- [ ] **Step 7: Write `docs/reference/heavy-run-lane-probes.md`** in the house shape of `docs/reference/blocking-wait-probe.md` and `docs/reference/exec-form-hooks-probe.md`: a result paragraph up front (when `subagent-interactive` fails, the first paragraph says so and that the order's build stops after this part — AC3.2); date, `claude --version` output, host and surface; `## Already probed` restating the Overview's facts with their dates (2026-12-07 headless main session; 2026-12-08 subagent of a headless session), labelled as earlier probes quoted here and not re-measured (AC2.1); `## Setup`; `## Results` — a table with exactly one row each for `subagent-interactive`, `repl-mode`, `identical-calls`, `short-process-build`, `bang-command`, `linux`, `room-rule`, columns date measured, Claude Code version as printed, platform, verdict (`pass`/`fail`; room-rule: `pending — sampling until <time>` until Task 6 fills its shares) (AC1.1–AC1.4); one section per probe with each check's own result, raw evidence with paths placeholdered (AC4.1), `Not run:` and the reason first when it could not run or gave no answer; for each `fail` row its consequence in the order's words (AC3.1): subagent-interactive "approach A does not work for most heavy runs; the choice of approach goes back to the maintainer, with approach B as the fallback"; repl-mode "the lane behaves as off in REPL-mode sessions"; linux "switching the lane on is refused on Linux"; bang-command and short-process-build "goes back to the maintainer". The identical-calls and short-process-build sections state the method that passed — 50 ms polling for up to 30 s, exclusive create of `shell-<pid>.claim`, the per-platform reader (`ps -axww -o pid=,ppid=,time=,command=` with `LC_ALL=C` on macOS; `/proc/<pid>/stat` fields 14/15 and `cmdline` on Linux) — and the results rows use the names later parts read (AC11.1, AC11.2).
- [ ] **Step 8: Verify the doc**
  Run: `grep -cE '^\| (subagent-interactive|repl-mode|identical-calls|short-process-build|bang-command|linux|room-rule) \|' docs/reference/heavy-run-lane-probes.md` and `grep -nE '/Users/|/home/' docs/reference/heavy-run-lane-probes.md` and `git diff --name-only origin/main...HEAD -- plugin/`
  Expected: 7; no output; no output (AC10.1)
- [ ] **Step 9: Commit** — `git add docs/reference/heavy-run-lane-probes.md` (plus any fixed tool file) then `git commit -m "Record lane probe results — subagent, REPL, identical calls, bang, sampling, Linux (#6853)"`

### Task 6: Room-rule row points at its follow-up

**Role:** mechanical

**Files:**
- Modify: `docs/reference/heavy-run-lane-probes.md` (the `room-rule` row, its section, and the result paragraph if it names the room rule)

Amended 2026-12-08 (hub answer 1025, human): the 20-hour room-rule measurement moved to #6882 so this part merges without waiting for the sample window. AC 9 and the Manual Step move with it.

- [ ] **Step 1: Interim report** — `node tools/lane-probes/room-samples.js --report ~/.cache/claude-tweaks-lane-probes/room-samples.jsonl --exclude ~/.cache/claude-tweaks-lane-probes/synthetic-load.jsonl`. Expected: five lines starting `hours sampled:` (under 20.00).
- [ ] **Step 2: Row** — the `room-rule` row's verdict cell reads exactly `pending — measured in #6882 (needs 20 sampled hours)`; the other cells stay.
- [ ] **Step 3: Section** — the `## room-rule` section's first paragraph says: pending; the 20-hour measurement (AC 9 of #6853) moved to #6882 on 2026-12-08 so this part could merge before the sample window closed; the sampler keeps running in `~/.cache/claude-tweaks-lane-probes/` and no later part reads the figure. Then the Step 1 output in a fenced block under the line `Interim report (not the 20-hour measurement):`, with the time it was run in UTC. Keep the existing sentence about `synthetic-load.jsonl`. No machine path other than `~/.cache/...`.
- [ ] **Step 4: Verify** — `grep -E '^\| room-rule \|' docs/reference/heavy-run-lane-probes.md` shows `pending — measured in #6882`; `grep -n '04:32' docs/reference/heavy-run-lane-probes.md` prints nothing; `grep -nE '/Users/|/home/' docs/reference/heavy-run-lane-probes.md` prints nothing.
- [ ] **Step 5: Commit** — `git commit -m "Point the room-rule row at #6882 — 20-hour measurement split out (#6853)" docs/reference/heavy-run-lane-probes.md`

### Task 7: Finished-children reading (design amendment, issue comment 7515383014)

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/lane-probes/proc-read.js`
- Modify: `tools/lane-probes/cpu-sampling.js`
- Modify: `tests/lane-probes/cpu-sampling.test.js`
- Modify: `docs/plugin-structure.md` (the lane-probes/ entry's proc-read.js and cpu-sampling.js descriptions only)

**Interfaces:**
- Consumes: `listProcesses`, `descendantsOf`, `parseProcStat` (Task 2); `formatResult` (Task 2).
- Produces (proc-read): `parseProcStat(text, clkTck) -> { ppid, cpuMs, childCpuMs }|null` (childCpuMs = (cutime + cstime) from fields 16 and 17, post-paren indices 13 and 14, in ms; a stat too short for them gives null); `decodeRusage(text: string) -> Map<pid, { cpuMs, childCpuMs }>` (the helper's output: first line the base64 `mach_timebase_info` struct (numer, denom as uint32 LE), then one line per pid `<pid> <rc> <base64 rusage_info_v1>`; own = u64 at byte 16 + 24, child = u64 at byte 96 + 104 (struct indices 0,1 and 10,11 after the 16-byte uuid), mach units × numer / denom / 1e6 → ms; a row with rc ≠ 0 or a short buffer is left out); `childTotals(pids: number[], { platform?, execFile?, fs? }) -> Map<pid, { cpuMs, childCpuMs }>` (Linux: from `/proc/<pid>/stat`; macOS: ONE `/usr/bin/osascript -l JavaScript` call for all pids per reading, the JXA source binding `proc_pid_rusage` (flavor 1, RUSAGE_INFO_V1, 320-byte buffer) and `mach_timebase_info` with `ObjC.bindFunction`, kept as a constant in proc-read.js (no new file), passed with `-e` when osascript hands argv to `run(argv)` that way, else via a temp file the call removes; an empty pid list makes no call; a failed call gives an empty Map).
- Produces (cpu-sampling): `formatResult(sampledCoreS, osCoreS, liveOnlyCoreS?) -> string` — with two arguments, unchanged (AC7 tests stand). With the third, the verdict line is judged on `sampledCoreS` (the finished-children figure) and ` · live only <l> core-s (missed <m>%)` is appended, l and m one decimal (`n/a` when the OS figure is 0/null). Per sample, the finished-children figure is the sum over the run's live descendants of the wrapper shell (wrapper excluded, as for the live figure) of `cpuMs + childCpuMs` from `childTotals`; the reported figure is its maximum over the samples. The live-only figure is computed as before.

Spec: "Design Amendment (2026-12-08, issue comment 7515383014)" in the spec copy.

- [ ] **Step 1: Write the failing tests** in `tests/lane-probes/cpu-sampling.test.js`:
  - `parseProcStat reads finished-children CPU` — `'1234 (my ) proc) S 77 0 0 0 -1 0 0 0 0 0 250 50 100 20'` at clkTck 100 gives `{ ppid: 77, cpuMs: 3000, childCpuMs: 1200 }`.
  - `decodeRusage converts mach units with the timebase` — a hand-built helper output (timebase numer 125, denom 3; one pid row with user 3e9, system 1e9, child user 6e9, child system 3e9 mach units) gives `cpuMs` 166666.667 → assert to the nearest ms, `childCpuMs` 375000; a row with rc -1 is left out.
  - `childTotals on linux reads cutime and cstime` — fake fs, two pids.
  - `childTotals on darwin makes one osascript call for all pids` — fake execFile records calls: exactly one, `/usr/bin/osascript` with `-l JavaScript` and both pids as arguments; returns a canned helper output; the Map holds both pids.
  - `formatResult judges the finished-children figure and prints live only beside it` — `formatResult(9.0, 10, 0.6)` equals `sampled 9.0 core-s · operating system 10.0 core-s · missed 10.0% · verdict: pass · live only 0.6 core-s (missed 94.0%)`.
- [ ] **Step 2: Run to see them fail** — `node --test tests/lane-probes/cpu-sampling.test.js`; Expected: FAIL on the new tests.
- [ ] **Step 3: Implement** the interfaces above; wire `run()` to print the three-argument line.
- [ ] **Step 4: Live check** — on this Mac, `childTotals([process.pid])` through a one-line node script returns a Map entry with a finite cpuMs (record the call's wall time over 5 calls); record the run in `synthetic-load.jsonl` when it puts load on the machine.
- [ ] **Step 5: Run to see them pass** — `node --test tests/lane-probes/cpu-sampling.test.js`, then `node tools/run-tests.js tests/lane-probes/judge.test.js tests/lane-probes/cpu-sampling.test.js tests/lane-probes/room-samples.test.js`.
- [ ] **Step 6: Update the docs/plugin-structure.md entry** for proc-read.js (adds finished-children totals: /proc fields 16-17, macOS proc_pid_rusage via osascript) and cpu-sampling.js (prints the finished-children figure judged and the live-only figure beside it).
- [ ] **Step 7: Commit** — `git commit -m "Read finished-children CPU in lane-probes — /proc cutime/cstime, proc_pid_rusage via osascript (#6853)"`

### Task 8: Re-run short-process-build and linux with the new reading

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `docs/reference/heavy-run-lane-probes.md`

- [ ] **Step 1: Re-run short-process-build** — `node tools/lane-probes/cpu-sampling.js` (default build) and `node tools/lane-probes/cpu-sampling.js --command "npm test"` in this checkout, each recorded in `synthetic-load.jsonl`. Pass: finished-children figure missed ≤ 20% in both.
- [ ] **Step 2: Re-run linux** — `docker run --rm -v <worktree>:/repo:ro node:20 node /repo/tools/lane-probes/cpu-sampling.js` and the shell-claim self-test, recorded. Pass: `verdict: pass` and the self-test `yes`.
- [ ] **Step 3: Update the doc** — new verdicts in the two Results rows; each section keeps its first measurement (94.4%, 81.5%, 97.6%) as the reason the reading changed; the `short-process-build` section states the method that passed for Watcher (#6857): the reader per platform, how the macOS call is made (one osascript call per reading over the run's pids, ObjC.bindFunction of proc_pid_rusage/mach_timebase_info), what one reading costs (measured time per call; one process started per reading), and what the reading still misses (a run's last second, processes that outlive the shell, work inside Docker). A row that still fails keeps its consequence ("goes back to the maintainer" / "switching the lane on is refused on Linux") and the run stops there.
- [ ] **Step 4: Verify** — the Step 8 checks of Task 5 (7 rows; no `/Users/`; no plugin/ diff).
- [ ] **Step 5: Commit** — `git commit -m "Record re-run of short-process-build and linux with finished-children CPU (#6853)"`

## Spec coverage map

| Clause | Where |
|---|---|
| AC1.1, AC1.2, AC1.3, AC1.4, AC1.5 | Task 5 Steps 1–8 (Results table, per-check results, `Not run:` rule); Task 6 (room-rule row, pending → #6882) |
| AC2.1 | Task 5 Step 7 (`## Already probed`) |
| AC3.1, AC3.2, AC3.3, AC3.4, AC3.5, AC3.6, AC3.7 | Task 5 Step 7 (consequences in the order's words, first-paragraph rule, row names) |
| AC4.1 | Task 5 Steps 7–8 (placeholders, `/Users/` grep) |
| AC5.1, AC5.2, AC5.3, AC5.4 | Task 1 Step 1 (tests in `tests/lane-probes/judge.test.js`) |
| AC6.1–AC6.7 | Task 1 Step 1 |
| AC7.1, AC7.2 | Task 2 Step 1 |
| AC8.1, AC8.2, AC8.3 | Task 3 Step 1 (the 300-second fixture; the 100-sample split fixture) |
| AC9.1 | moved to #6882 (Task 6 points the row there) |
| AC10.1 | Task 5 Step 8 |
| AC11.1, AC11.2 | Task 5 Steps 2, 7 |
| AC12.1 | Task 4 Steps 4–5 |
