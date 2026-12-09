---
files:
  - tools/lane-probes/hook-log.js
  - tools/lane-probes/proc-read.js
  - tools/lane-probes/shell-claim.js
  - tools/lane-probes/judge.js
  - tools/lane-probes/cpu-sampling.js
  - tools/lane-probes/room-samples.js
  - docs/reference/heavy-run-lane-probes.md
---

# Measure the Heavy-Run Lane's Premises Before Building It

**Persona:** the maintainer about to build the machine-wide heavy-run lane (#6852). Before any lane code is written, they must know whether a waiting PreToolUse hook stays outside a Bash call's time limit in a subagent of an interactive session and in REPL mode, whether a watcher can find each call's own shell, whether once-a-second sampling sees a build's CPU, and how often the machine has a core to spare.
**Goal:** one `## Results` row per probe in `docs/reference/heavy-run-lane-probes.md`, each `pass` or `fail` (the room rule: its shares from at least 20 kept hours in place of a verdict), with the raw evidence beside it, so the later parts read verdicts instead of re-measuring.
**Entry point:** a terminal on the machine, `claude` logged in, Docker running, and `tools/lane-probes/` in a checkout.
**Success state:** seven Results rows, every `fail` row carrying its consequence in the order's words, the room-rule row carrying its shares, no local path in the doc, and `git diff --name-only origin/main...HEAD -- plugin/` printing nothing.

## Steps

### 1. Log a throwaway session's hook firings — `tools/lane-probes/hook-log.js`
- **URL:** a scratch `--settings` file registering `node tools/lane-probes/hook-log.js` for PreToolUse and PostToolUse, `LANE_PROBE_LOG=<file>`, and a pty-driven `claude` session (`docs/hooks.md`'s recipe)
- **Action:** launch the session with the scratch settings (add `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` for REPL mode, `LANE_PROBE_CLAIM=1` to start a claimer per call), have it run the probe's calls (`SLOWMARK-A`, `FAST-B`, `SLOWMARK-C` with a 10 s limit; or two identical `sleep 3; echo IDENTICAL` calls), then `/exit`.
- **Should feel:** invisible to the session: the hook prints nothing and every call runs as it would without it.
- **Should understand:**
  - Every firing appends a `start` and an `end` line; a `SLOWMARK` PreToolUse sleeps 20 s between them, which is the wait being measured.
  - The claimer gets the session pid from `CLAUDE_PID`, which Claude Code exports to hooks itself; with it missing the hook logs a `shell-claim` line with `shellPid: null` and an `error` instead of starting one.
  - The hook goes in a scratch settings file only, never the real settings.
- **Red flags:**
  - Any hook output on stdout or stderr (a PreToolUse's JSON can decide the call).
  - A probe session left running after its probe.

### 2. Read the answers — `tools/lane-probes/judge.js`
- **URL:** `node tools/lane-probes/judge.js --log <file> [--question <name>]`
- **Action:** run it on each probe log.
- **Should feel:** decisive: one line per question, `yes`, `no` or `unknown (<what is missing>)`.
- **Should understand:**
  - A question prints only when its probe left lines in the log; `--question` forces one, and an empty answer for a probe is `fail` with `Not run:`.
  - `wait-outside-time-limit` needs a PostToolUse that was not interrupted and a `timeout` in force; `identical-calls: … yes` needs exactly one non-null, distinct shell per call.
- **Red flags:** a verdict read from the session's narration rather than from the log.

### 3. Prove the shell-finding — `tools/lane-probes/shell-claim.js --self-test`
- **URL:** `node tools/lane-probes/shell-claim.js --self-test`, on the Mac and in `docker run --rm -v <checkout>:/repo:ro node:20 …`
- **Action:** run it; it starts two identical shells and two claimers under its own pid and prints the judge's `identical-calls:` line.
- **Should feel:** like the same rule the real probe uses, not a second copy of it.
- **Should understand:** the match is a substring of the shell's command line, proven only for quote-free single-line call text; a call with a `'` or a newline needs the escaped form.
- **Red flags:** a claimer counting itself as a candidate shell.

### 4. Compare sampling with the shell's own figure — `tools/lane-probes/cpu-sampling.js`
- **URL:** `node tools/lane-probes/cpu-sampling.js [--command "<cmd>"] [--processes <n>]`
- **Action:** run the default build of 2000 short processes, then a real build, recording each run's start and end in `synthetic-load.jsonl` while the room sampler runs.
- **Should feel:** honest about its blind spot: the `live only` figure shows what sampling only the live processes misses (a process that starts and ends between two samples), and the judged figure recovers it through each process's finished-children CPU (`/proc` cutime/cstime on Linux, `proc_pid_rusage` on macOS).
- **Should understand:** `times` counts only waited-for descendants, so the true miss is at least the printed one; above 20% the row is `fail` and goes back to the maintainer. The readings come from `tools/lane-probes/proc-read.js`, which is also `shell-claim.js`'s process list: `/proc/<pid>/stat` on Linux, `ps` plus one `osascript` `proc_pid_rusage` call per reading on macOS.
- **Red flags:** shortening the sample interval or reading `times` differently to turn the row `pass`.

### 5. Sample the room for a working day — `tools/lane-probes/room-samples.js`
- **URL:** `room-samples.js --sample --out <file> [--hours <n>]`, then `--report <file> --exclude <synthetic-load.jsonl>`
- **Action:** leave the sampler running at least 20 hours of ordinary use, then report.
- **Should feel:** like a plain record of the machine's day: seconds with a core idle, and for runs of 8, 41 and 150 s the share of starts at which every sample had one.
- **Should understand:** `--exclude` drops the probes' own load plus 60 s after each; a dropped stretch or a gap over 1500 ms splits runs; `hours sampled` counts kept samples. For #6853 the 20-hour report moved to #6882, which filled the row with the shares and the `## room-rule` section with the window, the excluded intervals, the machine's load from `load-log.jsonl`, and the scratch sampler that produced the samples.
- **Red flags:** a report from under 20 hours recorded as the row's shares, or synthetic load left in the window.

### 6. Write the results — `docs/reference/heavy-run-lane-probes.md`
- **URL:** the doc's `## Results` table and one section per probe
- **Action:** record date, the Claude Code version as `claude --version` printed it, platform and verdict per row; quote raw evidence with paths replaced by placeholders.
- **Should feel:** readable alone: a later part reads its row and needs no other file.
- **Should understand:** `subagent-interactive` decides whether the order goes on; `linux` and `repl-mode` set the lane's Linux and REPL-mode constants; a `fail` row states its consequence in the order's words.
- **Red flags:** a verdict without quoted evidence, or a path from this machine in the doc.

## Origin
- Created during the build of #6853 (run `2026-12-08T082611-spec-6853`), the first part of the heavy-run lane order #6852.
- Updated during the build of #6882 (run `2026-12-09T051542-spec-6882`): the room-rule row moved from `pending` to its 20-hour shares.
