# Heavy-run lane probes

Local paths are replaced with placeholders, cuts in quoted output are marked with `...` or `…`, and terminal-screen lines are as captured (spaces lost).

**Result: all six measured probes pass — `subagent-interactive`, `repl-mode`, `identical-calls`, `short-process-build`, `bang-command` and `linux`.** Approach A holds in a subagent of an interactive session and in a REPL-mode session, and a person's `!` command does not pass through the hook. The first runs of `short-process-build` and `linux` failed: once-a-second sampling of only the live processes missed most of a build's CPU when the build is many short processes (94.4% of the default load, 81.5% of `npm test` in this checkout, 97.6% on Linux). The reading was changed to also read each process's finished-children CPU, and on the re-run it missed 3.4% of the default load, 1.3% of `npm test` and 1.9% on Linux. The `room-rule` row reports figures, not a verdict: over 20.27 sampled hours a core was idle in 44.2% of seconds, and a run of 8, 41 or 150 s had a core idle throughout 37.6%, 27.5% and 16.7% of the time (#6882).

- **Date measured:** 2026-12-08; the `room-rule` shares were reported on 2026-12-09 (#6882), after 20.27 sampled hours
- **Claude Code:** `claude --version` printed `2.1.325 (Claude Code)` before the runs and `2.1.339 (Claude Code)` after them: an auto-update landed mid-run, and every probe session's banner shows `v2.1.339`, so the session probes ran on 2.1.339. The sampling and Docker runs started no Claude Code session.
- **Host:** macOS (Darwin 27.2.0), 12 cores; Linux runs in the `node:20` image under Docker (server 29.10.1) on the same Mac
- **Surface:** interactive `claude` sessions driven through a pty, top-level and Task-dispatched subagent, with and without Code Mode (REPL mode), for record #6853

## Already probed

Earlier probes, quoted here and not re-measured:

- 2026-12-07, headless main session; 2026-12-08, subagent of a headless session: a PreToolUse hook's waiting time is not taken from the Bash call's time limit (a hook that waited 20 s before an 8 s command under a 10 s limit returned normally); a waiting hook does not hold up a parallel call in the same session; PostToolUse carries `duration_ms` and the same `tool_use_id` as the PreToolUse before it; a subagent's hooks carry its agent id.
- 2026-12-07: each Bash call is its own shell process, a child of the session's own `claude` process, and its command line holds the call's text (`/bin/zsh -c source <shell snapshot> ... && eval '<the call's text>' < /dev/null && pwd -P >| <cwd file>`).

## Setup

`<scratchpad>` stands for the session scratch directory, `<worktree>` for this checkout, `~` for the home directory, `<config dir>` for the account's Claude Code config directory and `<session>` for a session id.

A python3 `pty.fork()` driver (scratch, uncommitted) follows `docs/hooks.md`'s "Measured: hook holds and socket reach" recipe: in `<scratchpad>/proj` it starts `claude --permission-mode bypassPermissions --settings <scratchpad>/<settings file>` with the environment `HOME PATH TERM USER LOGNAME CLAUDE_CONFIG_DIR=<config dir> LANE_PROBE_LOG=<log>` (plus `LANE_PROBE_CLAIM=1` for identical calls), sets a 160x50 window, answers the folder trust dialog (Down, Enter), types the prompt, reads the screen until the reply holds `ZZEND` or a time limit passes, sends `/exit`, waits up to 30 s and kills only the pid it forked if still alive (no run needed it), and keeps the pty text. In the first runs (all of Steps 1–4 below except the two re-runs in identical-calls) the driver also set `CLAUDE_PID=<the pid it forked>` itself, so those runs cannot show whether Claude Code exports it; the re-runs did not set it. `CLAUDE_CONFIG_DIR`, `USER` and `LOGNAME` are needed: without them the session showed `Not logged in · Please run /login`.

The account's own settings set `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`, so each scratch settings file sets that variable in its `env` block: `"0"` for the Bash sessions, `"1"` for the REPL-mode sessions. The hook registration, `<hook>` being `{"type":"command","command":"node \"<worktree>/tools/lane-probes/hook-log.js\""}`:

```json
{"env":{"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE":"0"},
 "hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[<hook>]}],"PostToolUse":[{"matcher":"Bash","hooks":[<hook>]}]}}
```

The REPL-mode file has `"1"` and adds a second PreToolUse hook, `printenv > <scratchpad>/hookenv-$$.txt`. Matcher `Bash` fired for REPL-mode shell calls, so the `*` variant was not needed. The user-level plugins installed on the machine loaded as usual.

## Results

| Probe | Date measured | Claude Code version | Platform | Verdict |
|---|---|---|---|---|
| subagent-interactive | 2026-12-08 | 2.1.339 (Claude Code) | macOS (Darwin 27.2.0) | pass |
| repl-mode | 2026-12-08 | 2.1.339 (Claude Code) | macOS (Darwin 27.2.0) | pass |
| identical-calls | 2026-12-08 | 2.1.339 (Claude Code) | macOS (Darwin 27.2.0) | pass |
| short-process-build | 2026-12-08 | 2.1.339 (Claude Code); no session ran | macOS (Darwin 27.2.0) | pass |
| bang-command | 2026-12-08 | 2.1.339 (Claude Code) | macOS (Darwin 27.2.0) | pass |
| linux | 2026-12-08 | 2.1.339 (Claude Code); no session ran | Linux (`node:20` under Docker on macOS) | pass |
| room-rule | 2026-12-09 | 2.1.339 (Claude Code); no session ran | macOS (Darwin 27.2.0) | 20.27 h: a core idle 44.2% of seconds; runs of 8 s 37.6%, 41 s 27.5%, 150 s 16.7% |

## subagent-interactive

Pass. A first attempt gave no result: launched without `USER`/`LOGNAME`, the session printed `Not logged in · Please run /login` and ran no call for about 7 minutes until the driver's time limit; it was discarded and re-run with them. The main agent of an interactive Bash session dispatched one general-purpose subagent, which made `echo SLOWMARK-A; date +%s` and `echo FAST-B; date +%s` as parallel Bash calls, then `echo SLOWMARK-C; sleep 8; date +%s` with `timeout` 10000. Every hook line carries `"agent":"a732179ba4b477551","agentType":"general-purpose"`.

- wait outside the time limit: yes
- parallel call not held up: yes
- hook lines carry a non-null `agent`: yes

`node tools/lane-probes/judge.js --log <scratchpad>/sub.log`:

```text
wait-outside-time-limit: yes (SLOWMARK-C: hook waited 20.0 s, command 8.0 s, time limit 10.0 s, not interrupted)
parallel-call-held-up: no (FAST-B ended 19.5 s before SLOWMARK-A's hook)
```

SLOWMARK-C's lines from the log:

```text
{"t":1796726264941,"phase":"start","ev":"PreToolUse","id":"toolu_01EtAxxRdxAJLJsSYvCwiQ46","cmd":"echo SLOWMARK-C; sleep 8; date +%s","agent":"a732179ba4b477551","ppid":34143,"timeout":10000,"agentType":"general-purpose"}
{"t":1796726284943,"phase":"end","ev":"PreToolUse",...}
{"t":1796726293004,"phase":"start","ev":"PostToolUse",...,"duration":8021,"interrupted":false}
```

## repl-mode

Pass. Launched with `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`; the session banner printed `Code Mode (experimental) is on` and the session listed its tools as REPL and Poll (pty: `MytoolsareREPLandPoll.Everythingelse,suchasshellcommands,fileeditsandsub-agents,runsasJavaScriptinsideREPL.`). One REPL script ran `await Promise.all([$\`echo SLOWMARK-A; date +%s\`, $\`echo FAST-B; date +%s\`])`, then `await $("echo SLOWMARK-C; sleep 8; date +%s", 10000)`, then a script printing the ancestor chain. The Bash-matched hooks fired for each shell call.

- wait outside the time limit: yes
- parallel call not held up: yes
- shell is a direct child of the `CLAUDE_PID` process with the call's text in its command line: yes

```text
wait-outside-time-limit: yes (SLOWMARK-C: hook waited 20.0 s, command 8.0 s, time limit 10.0 s, not interrupted)
parallel-call-held-up: no (FAST-B ended 20.0 s before SLOWMARK-A's hook)
```

Ancestor chain of the call `sh <scratchpad>/chain.sh` (`ps -o pid=,ppid=,command= -p <pid>` per step, as the session reported it, up to the `claude` process; `CLAUDE_PID=30562`):

```text
84668 84660 sh <scratchpad>/chain.sh
84660 30562 /opt/homebrew/bin/zsh -c source …shell-snapshots/snapshot-zsh-1796726332935-s58rqz.sh … eval 'sh <scratchpad>/chain.sh' …
30562 30509 claude --permission-mode bypassPermissions --settings <scratchpad>/settings-repl.json
```

What tells a REPL-mode session apart: no hook payload field or env variable states the mode outright. Two signals were seen: the hook's environment holds `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` (but that is the request, and a session can fall back to the ordinary tools — one launch printed `Code Mode (experimental) isn't available … Starting with the ordinary tools`), and the payload's `tool_use_id` starts `repl_` (for example `repl_5310c97f-d9b1-4d28-8009-6800a60fdfd1`) where a Bash session's starts `toolu_`; hooks fire under matcher `Bash` in both.

## identical-calls

Pass. In a subagent of the interactive session with `LANE_PROBE_CLAIM=1`, two parallel Bash calls of `sleep 3; echo IDENTICAL`, five runs with one log each, each judged:

```text
run 1: identical-calls: 2 calls, 2 shells, each shell claimed once: yes
run 2: identical-calls: 2 calls, 2 shells, each shell claimed once: yes
run 3: identical-calls: 2 calls, 2 shells, each shell claimed once: yes
run 4: identical-calls: 2 calls, 2 shells, each shell claimed once: yes
run 5: identical-calls: 2 calls, 2 shells, each shell claimed once: yes
REPL mode: identical-calls: 2 calls, 2 shells, each shell claimed once: yes
```

In the subagent runs the two PreToolUse hooks started about 0.55 s apart (run 1: `1796726423870` and `1796726424424`), not always in the same wall-clock second; in the REPL-mode run they started 1 ms apart (`1796726548089`, `1796726548090`), so that run is the strict same-second case.

Run 1: both hooks' `ppid` is `14347`, which is `CLAUDE_PID` (the driver's forked `claude`); the claimed shells are `19066` and `19352`, whose parent is `14347` (the claimer only takes children of `--session`). REPL-mode run: hooks' `ppid` `70648` = `CLAUDE_PID`; shells `71027` and `71026`, parent `70648`.

Re-runs with the driver not setting `CLAUDE_PID` (the runs above had it injected by the driver); the block below is a summary of the runs, not raw output: Claude Code exports `CLAUDE_PID` to hooks itself, equal to the session's `claude` process pid, and the claim still passed.

```text
REPL-mode re-run: claude pid (forked by the driver) 93476; hook printenv: CLAUDE_PID=93476; hook ppid 93476
identical-calls: 2 calls, 2 shells, each shell claimed once: yes   (shells 98534, 98576, children of 93476)
subagent re-run:  claude pid (forked by the driver) 22772; hook printenv: CLAUDE_PID=22772; hook ppid 22772, agent ad06f62ef0716f5f2
identical-calls: 2 calls, 2 shells, each shell claimed once: yes   (shells 35393, 35649, children of 22772)
```

So the watcher can take the session pid from the hook's `CLAUDE_PID`; the hook's own `ppid` gave the same pid in every run, also in a subagent.

Method that passed: each PreToolUse spawns a detached claimer that polls every 50 ms for up to 30 s for a child of the session's `claude` process that is a shell (`sh`, `bash`, `zsh`, `dash`) whose command line contains the call's text, in pid order, and takes the first one for which it can exclusively create `shell-<pid>.claim` (open flag `wx`; `EEXIST` means another claimer has it). Process reader per platform: macOS `ps -axww -o pid=,ppid=,time=,command=` with `LC_ALL=C`; Linux `/proc/<pid>/stat` fields 14/15 (utime/stime) and `/proc/<pid>/cmdline`. This pass covers call text with no single quote and no newline only: the shell's command line holds the text inside `eval '<text>'`, so a `'` appears escaped there and never matches the claimer's `command.includes(text)` (the Watcher must match the escaped form), and on macOS a multi-line text breaks the one-line-per-process parse of `ps` output (the claimer then gives `shellPid` null after 30 s), so a Watcher must read multi-line command lines another way.

Measured at the Watcher's build (#6857, 2026-12-09, macOS Darwin 27.2, Claude Code's Bash tool): `ps -axww -o command=` prints each `'` inside the `eval '<text>'` argument as `'"'"'` (not `'\''`), and a newline in the text as the four characters `\012` on the same line, so a multi-line call text does not break the one-line parse. `plugin/bin/lib/lane/shell-claim.js`'s `findShell` matches the text verbatim, with either quote escape, and in the `\012` form, preferring a shell whose command holds a form's whole `eval '<form>' <` argument; `proc-read.js`'s `listProcesses` still joins continuation lines.

## short-process-build

Pass, on the re-run with finished-children CPU (2026-12-08). `claude --version` on the re-run date printed `2.1.339 (Claude Code)`; the sampling runs started no Claude Code session.

- default build (`node tools/lane-probes/cpu-sampling.js`, folder `<worktree>`): missed 3.4% — pass
- real build (`node tools/lane-probes/cpu-sampling.js --command "npm test"`, folder `<worktree>`): missed 1.3% — pass

```text
sampled 130.6 core-s · operating system 135.3 core-s · missed 3.4% · verdict: pass · live only 4.9 core-s (missed 96.4%)
sampled 1468.5 core-s · operating system 1487.3 core-s · missed 1.3% · verdict: pass · live only 243.0 core-s (missed 83.7%)
```

Why the reading changed: the first run (same day, live processes only) failed, missing 94.4% of the default load and 81.5% of `npm test`:

```text
sampled 8.0 core-s · operating system 144.5 core-s · missed 94.4% · verdict: fail
sampled 296.9 core-s · operating system 1607.8 core-s · missed 81.5% · verdict: fail
```

As a check that the sampler was not broken, the same script on one long busy process came within 3.0%, and on two within 5.9% (`sampled 1.3 core-s · operating system 1.4 core-s · missed 3.0% · verdict: pass`; `sampled 4.7 … 5.0 core-s · missed 5.9%`): the miss was processes that start and end between samples. The `live only` figure on the re-run shows the same miss (96.4%, 83.7%); the verdict is judged on the finished-children figure.

No dispatch worktree on this machine has a pnpm workspace with a `web` package (the `web` packages found are plain `next build` apps in another project's `/flow` worktrees with no workspace root), so the real build is `npm test` in this checkout.

Method that passed, for Watcher (#6857): once a second the sampler lists the descendants of the run's shell alive at that instant (the shell wrapper itself excluded), reads each one's own CPU plus the CPU of its finished, waited-for children (cutime/cstime), and sums them over those processes; the run's figure is the largest such per-second sum. A per-pid maximum would be wrong: a child counted at its own peak is counted again once it ends and is reaped into its parent's finished-children CPU. The per-pid last-seen own CPU feeds only the `live only` figure.

- Reader per platform: Linux `/proc/<pid>/stat` fields 14/15 (utime/stime) and 16/17 (cutime/cstime), in clock ticks from `getconf CLK_TCK` (read once); macOS `ps -axww -o pid=,ppid=,time=,command=` with `LC_ALL=C` for the process list, and `proc_pid_rusage` (flavor `RUSAGE_INFO_V1`) for own and finished-children CPU.
- How the macOS call is made: one `/usr/bin/osascript -l JavaScript -e <script> <pid> <pid> …` call per reading over all the run's pids, the script using `ObjC.bindFunction` for `proc_pid_rusage` and `mach_timebase_info` (to turn mach ticks into time), pids in descendantsOf's breadth-first order (parent before child) so a child reaped between reads cannot count twice; on Linux the values come from listProcesses in ascending-pid (readdirSync) order, so parent-before-child holds only while a child's pid exceeds its parent's, and after pid wraparound a child can be read before its parent and count twice in that sample (the max over samples keeps it, accepted: one sample stays one instant).
- What one reading costs: measured on this Mac (20 calls each; the 3-pid set includes pid 1, which is not readable, so 2 were read; the 3-pid case appears twice because it was re-run after the 200-pid set), one osascript process started per reading; Linux starts no process per reading:

  ```text
  3 pids (2 read): 20 calls, median 35.5 ms, range 33.4-51.7 ms
  200 pids (200 read): 20 calls, median 61.8 ms, range 59.4-76.1 ms
  3 pids (2 read): 20 calls, median 36.6 ms, range 34.5-46.1 ms
  ```

- What it still misses: a run's last second (work after the final sample), processes that outlive the shell (never waited for, so never in a parent's children figure), and work inside Docker (the container's processes are not descendants of the shell).

Two small biases in the sampling tools: `room-samples` divides a second's idle time by a fixed 1000 ms, so an interval that drifts past 1 s reads slightly high (it barely moves the `>=` threshold); `cpu-sampling` keys CPU by pid, so a reused pid overwrites an earlier process's figure (negligible at 2000 processes; it affects only the live-only figure, since the judged figure comes from the per-sample finished-children totals, not the by-pid map).

The operating system's figure is the shell's `times` for the run. Bias: `times` counts only waited-for descendants, so the true CPU is at least the operating system figure and the true missed share at least the one printed.

## bang-command

Pass. The driver typed `! echo BANGMARK`, then asked the agent to run `echo BANGCONTROL`. The log holds only the control call:

```text
bang-command-through-hook: no
{"t":1796726590896,"phase":"start","ev":"PreToolUse","id":"toolu_016jWKzJvgpWCQztvHooVDJv","cmd":"echo BANGCONTROL","agent":null,"ppid":76673}
```

Transcript lines showing BANGMARK's output:

```text
! echo BANGMARK
BANGMARK
Theecho BANGMARKcommandranandprintedBANGMARKwithnoerrors.Whatwouldyouliketodonext?
```

## linux

Pass, on the re-run with finished-children CPU (2026-12-08). This covers a `node:20` container under Docker on this Mac (a Linux kernel in Docker's VM), not a Linux host.

- `docker run --rm -v <worktree>:/repo:ro node:20 node /repo/tools/lane-probes/cpu-sampling.js`: missed 1.9% — pass
- `docker run --rm -v <worktree>:/repo:ro node:20 node /repo/tools/lane-probes/shell-claim.js --self-test`: `yes` — pass

```text
sampled 37.1 core-s · operating system 37.8 core-s · missed 1.9% · verdict: pass · live only 0.3 core-s (missed 99.2%)
identical-calls: 2 calls, 2 shells, each shell claimed once: yes
```

Why the reading changed: the first run (same day, live processes only) failed on the platform-independent short-process miss `short-process-build` also showed, not a Linux reader fault:

```text
sampled 1.7 core-s · operating system 70.2 core-s · missed 97.6% · verdict: fail
```

The `/proc` reads worked then too: the same sampler on one 6 s busy process printed `sampled 5.0 core-s · operating system 6.0 core-s · missed 16.5% · verdict: pass`.

## room-rule

Measured: 20.27 kept hours of one-second idle-core samples on this 12-core Mac (`sysctl -n hw.ncpu` printed `12`). The figures are reported only; no capacity, weight or room rule changes from them here.

- **Sampling start:** 2026-12-08T08:32:37.883Z (the first sample)
- **Sampling end:** 2026-12-09T05:25:07.323Z (the last sample the report read; the sampler keeps running until its 24 hours end at about 2026-12-09 08:32 UTC, and samples after the report are not counted)
- **Hours sampled, as printed:** 20.27, out of 20.87 wall-clock hours: the file holds 75,028 samples in that span (20.84 hours at one per second; the sampler's ticks run slightly over 1 s), and the excluded intervals below drop 2,063 of them (34.4 minutes). No two consecutive samples are more than 1.5 s apart (the largest step is 1.08 s), so the machine did not sleep during sampling.
- **Cores:** 12

The report, run at 2026-12-09 05:25 UTC from this checkout:

`node tools/lane-probes/room-samples.js --report ~/.cache/claude-tweaks-lane-probes/room-samples.jsonl --exclude ~/.cache/claude-tweaks-lane-probes/synthetic-load.jsonl`:

```text
hours sampled: 20.27 (first 2026-12-08T08:32:37.883Z, last 2026-12-09T05:25:07.323Z)
seconds with a core idle: 44.2%
runs of 8 s: 37.6% (27424 of 72923 start seconds)
runs of 41 s: 27.5% (19984 of 72725 start seconds)
runs of 150 s: 16.7% (12015 of 72071 start seconds)
```

A second counts as having room when at least one core's worth of idle time fell in it (`idleCores >= 1`); a run of L seconds counts when every second in it had room.

### Excluded intervals

The probe runs' own load, from `~/.cache/claude-tweaks-lane-probes/synthetic-load.jsonl` (19 rows, all on 2026-12-08). `--report` drops every sample from each row's start to 60 s after its end:

| Start (UTC) | End (UTC) | Length | What |
|---|---|---|---|
| 2026-12-08T09:41:49.460Z | 2026-12-08T09:41:53.107Z | 3.6 s | task-2 step 5 cpu-sampling smoke |
| 2026-12-08T10:20:08.079Z | 2026-12-08T10:20:34.074Z | 26.0 s | task-5 step 5 short-process-build default |
| 2026-12-08T10:20:34.180Z | 2026-12-08T10:28:08.170Z | 454.0 s | task-5 step 5 short-process-build npm test |
| 2026-12-08T10:28:08.255Z | 2026-12-08T10:29:10.146Z | 61.9 s | task-5 step 6 linux cpu-sampling |
| 2026-12-08T10:29:10.460Z | 2026-12-08T10:29:13.105Z | 2.6 s | task-5 step 6 linux shell-claim self-test |
| 2026-12-08T10:29:20.845Z | 2026-12-08T10:29:27.933Z | 7.1 s | task-5 step 5 short-process-build sanity long process |
| 2026-12-08T10:29:44.947Z | 2026-12-08T10:36:40.858Z | 415.9 s | task-5 step 1 subagent-interactive |
| 2026-12-08T10:37:12.777Z | 2026-12-08T10:38:27.117Z | 74.3 s | task-5 step 1 subagent-interactive |
| 2026-12-08T10:38:40.722Z | 2026-12-08T10:39:57.377Z | 76.7 s | task-5 step 2 repl-mode |
| 2026-12-08T10:40:13.669Z | 2026-12-08T10:42:42.936Z | 149.3 s | task-5 step 3 identical-calls |
| 2026-12-08T10:42:51.313Z | 2026-12-08T10:43:18.689Z | 27.4 s | task-5 step 4 bang-command |
| 2026-12-08T10:43:26.115Z | 2026-12-08T10:43:32.772Z | 6.7 s | task-5 step 6 linux sanity long process |
| 2026-12-08T10:51:35.970Z | 2026-12-08T10:51:58.573Z | 22.6 s | task-5 step 3 identical-calls re-run without driver CLAUDE_PID |
| 2026-12-08T10:52:08.852Z | 2026-12-08T10:52:34.214Z | 25.4 s | task-5 step 3 identical-calls subagent re-run without driver CLAUDE_PID |
| 2026-12-08T11:31:46.483Z | 2026-12-08T11:32:03.893Z | 17.4 s | task-8 step 1 default build |
| 2026-12-08T11:32:04.126Z | 2026-12-08T11:36:32.505Z | 268.4 s | task-8 step 1 npm test |
| 2026-12-08T11:36:37.667Z | 2026-12-08T11:36:43.042Z | 5.4 s | task-8 step 2 linux cpu-sampling |
| 2026-12-08T11:36:43.277Z | 2026-12-08T11:36:43.505Z | 0.2 s | task-8 step 2 linux shell-claim self-test |
| 2026-12-08T11:45:26.267Z | 2026-12-08T11:45:29.960Z | 3.7 s | task-8 fix osascript reading cost |

### What ran during sampling

From `~/.cache/claude-tweaks-lane-probes/load-log.jsonl`, one line every 10 minutes from 2026-12-08T08:34:43Z to 2026-12-09T05:14:43Z (125 lines), written by a scratch companion logger (`load-logger.js` in the same folder: `os.loadavg()` and `ps -axo command=` counts):

- **Load average:** 1-minute 2.09 to 381.49 (median 27.75), 5-minute 3.03 to 383.09, 15-minute 3.84 to 326.01. Readings above 60 fell between 2026-12-08 21:14 UTC and 2026-12-09 03:54 UTC (31 of the 41 readings in that window), and it peaked at 381.49 at 2026-12-09 01:14 UTC.
- **`claude` processes:** 17 to 35 at each reading.
- **Headless workers** (`claude … -p` command lines): 0 to 4; non-zero in 18 of the 125 readings, the most (4) at 2026-12-08 12:44 UTC.
- **Maintainer's description of the machine's use:** none was given.

The share of seconds with room fell from 69.0% at the interim report this section quoted before (9.51 hours, run at 2026-12-08 18:38 UTC) to 44.2%: the overnight hours carried the heavy load above.

### Departure from #6853's Technical Approach

#6853 planned the samples to come from the committed `room-samples.js --sample`. They came instead from a scratch sampler, `~/.cache/claude-tweaks-lane-probes/early-room-sampler.js`, started on 2026-12-08 at 08:32 UTC ahead of the committed script so the 20-hour clock ran during that build, as `node early-room-sampler.js <room-samples.jsonl> 24`. It writes the same `{t, idleCores}` line with the same arithmetic as `--sample`; the committed `--report` read its file. The sampler, in full:

```js
'use strict';
// Early room sampler for #6853 (lane probes): same line format and arithmetic as the spec's
// room-samples.js --sample — one {t, idleCores} line per second, idleCores = sum over cores of
// idle ms in the second / 1000. Started ahead of the committed script so the 20-hour clock runs
// during the build.
const fs = require('fs'); const os = require('os');
const out = process.argv[2]; const hours = Number(process.argv[3] || 24);
const end = Date.now() + hours * 3600e3;
let prev = os.cpus().map(c => c.times.idle);
const tick = () => {
  const now = Date.now();
  const cur = os.cpus().map(c => c.times.idle);
  let idle = 0; for (let i = 0; i < cur.length; i++) idle += Math.max(0, cur[i] - (prev[i] || 0));
  prev = cur;
  fs.appendFileSync(out, JSON.stringify({ t: now, idleCores: Math.round(idle / 1000 * 1000) / 1000 }) + '\n');
  if (now >= end) process.exit(0);
};
setInterval(tick, 1000);
```
