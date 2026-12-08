# Storyboard — one weighted lane for every heavy local run

Round 4, revised afterwards for that round's outcomes. No reader has read this revision. Example calls with their answers. Every figure is an example, not a measurement. The machine is the 12-core Mac unless a scene says otherwise.

How it works, in six lines:

- The plugin's Bash hook, which already runs before every Bash call, does the waiting. A call that holds a heavy command starts when the machine has room. The lane never changes a call's text and never prints into a call's output.
- A run waits in proportion to its own length: at most twice its usual run time, 4 minutes at the very most. Then it starts, with room or not.
- When the hook lets a heavy call start, it leaves a small **watcher** process behind. The watcher follows the call's shell, owns the weight the call holds, measures its CPU and writes the closing line in the lane's log, however the call ends.
- Today's suite slot stays. A repository that set a limit for its own suites keeps it there, and any run the lane does not hold for takes the slot as today.
- `ct-lane` is what a person or a script reads the lane with. A person types `! ct-lane` in any session.
- The lane's mode, weights and log are kept in the person's home folder, so they survive a restart. Live entries are in the temp folder, where the slot's are today.

Each machine's lane has a mode, and only a person changes it: **off** (how this order ships: nothing is recorded and nothing waits), **recording** (the lane recognises, weighs and logs every heavy run and nothing else changes) or **holding**. Scenes 1 to 9 show a machine that is holding. Scene 10 shows the switch and the experiment. Scene 11 shows how it arrives.

## Scene 1 — a type check on a free machine

A subagent in a dispatch worktree types a type check. The lane has room.

```
$ pnpm --filter web exec tsc --noEmit
$ echo $?
0
```

It starts at once. When it ends, the watcher writes one line to the lane's log:

```
{"v":1,"event":"run","askedAt":"2026-12-10T09:14:02Z","machine":"thomas-mbp","mode":"holding","repository":"dispatch","worktree":"flow-record-812","asker":"subagent","commands":[". · pnpm --filter web exec tsc --noEmit"],"weight":1,"waitedMs":0,"wallMs":8200,"cpuMs":11300,"ended":"done"}
```

- One call takes the lane once. A call with two heavy commands (`pnpm exec tsc --noEmit && pnpm vitest run`) holds the weight of the heavier one for the whole call. The watcher measures each command separately, by the process each one starts.
- Only the outermost entry takes the lane. The verify gate and the test path (`ct-test-run`) are typed through Bash like anything else, so the hook waits for them; started under a call that already holds, they take and log nothing in the lane. The one exception is a suite in a repository that set its own limit (Scene 5).
- A run belongs to the repository and worktree of the session that typed it, wherever the command points. A test run against a temp copy (`pnpm vitest run --root /tmp/copy-812`) uses dispatch's weights and shows as dispatch · flow-record-812.

## Scene 2 — a piped call on a full machine

```
$ cd apps/web && pnpm vitest run 2>&1 | tail -3
 Test Files  212 passed (212)
      Tests  1904 passed (1904)
   Duration  41.20s
$ echo $?
0
```

The call waited 38 seconds in the hook before it started. Nothing was added to its output, its text and its exit code are its own, and its time limit began when the command began. The agent sees no difference from a free machine, and the log line has `"waitedMs":38000`. Nothing is shown in the session either; a person who wonders why a call is slow to start asks `ct-lane` (Scene 7).

A call that fits the free room starts ahead of an earlier, heavier call that does not fit, until that earlier call has waited 60 seconds; after that nothing passes it.

There is no separate rule for small test runs. `pnpm vitest run src/board/board.test.ts` is a command of its own in the lane (Scene 3), weighs 1, fits early, and waits 20 seconds at most (Scene 4).

## Scene 3 — a command nobody declared

The lane learns what is heavy in three steps. Nobody keeps a list.

1. **Nominated by length.** The first time, `pnpm --filter web build` is unknown and runs as typed. The hook that runs after a call is told how long the call took. This one took 95 seconds, which is 5 seconds or more, so that hook adds the command to the repository's table as being measured. That is all a call's length decides.
2. **Measured without waiting.** The next three runs of a nominated command also run as typed and never wait. A watcher beside each one measures the CPU.
3. **Judged by cost.** A command is heavy when its runs cost 5 core-seconds or more. That figure does not change when the machine is full, so a command is never judged light because it ran slowly. Only a heavy command goes through the lane. A command judged not heavy is left alone for 7 days.

A command's name is the folder it runs in, relative to the worktree, and all of its words, with numbers replaced by `<n>` and file paths by `<files>`. A leading `cd` and variable assignments in front of the command are not part of the name. Two packages are two names. A test run that names files is a different command from one that names none.

```
$ ct-lane weights --repository dispatch
thomas-mbp (12 cores) · dispatch · 4 heavy commands (--all shows 5 more: 1 being measured, 4 not heavy)
command                                           weight  usual run  cost per run   runs  how it got here
. · pnpm --filter web exec tsc --noEmit                1        8 s     11 core-s    301  learned
. · pnpm --filter hub exec tsc --noEmit                1       22 s     27 core-s    111  learned
apps/web · pnpm vitest run                             4       41 s     96 core-s    988  learned
apps/web · pnpm vitest run <files>                     1        9 s      9 core-s  2,310  learned
$ ct-lane weights --repository dispatch --all
 …the four rows above, then:
. · pnpm --filter web build                            —          —             —      1  being measured: 1 of 3 runs, outside the lane
. · pnpm eslint <files>                                —        4 s      3 core-s     37  not heavy: under 5 core-s; looked at again from 12-17
. · pnpm --filter web dev                              —          —     40 core-s      2  not heavy: it idles (under half a core on a machine with room)
. · gh pr checks <n> --watch                           —       90 s      0 core-s      3  not heavy: under 5 core-s; looked at again from 12-17
. · docker compose run web-e2e                         —      3 min      2 core-s     12  not heavy as measured, but it starts Docker: its work runs where the lane cannot measure it
```

- **Who writes the table.** Three writers, each for its own rows, all under the lane's lock. The hook that runs after a call writes a nomination. The watcher that ends a run adds its measurement to the log and writes the judgement. The test path writes the rows of a repository's declared test commands when it runs them. The hook that runs before a call only reads the table.
- The first three measured runs judge a command. The hook treats a not-heavy row older than 7 days as unknown. Nobody edits the table, and nothing in `ct-lane` changes a row.
- A command's weight is the cores it used per second of run, per repository and per machine, taken only from runs measured while the machine had room: at least one core idle at every sample of the run. On a full machine that figure reads low, so those runs are not used for it. Until three such runs exist, a heavy command weighs 1. A command is left out for idling (under half a core while running) only on the evidence of such runs too.
- Its usual run time is the 90th percentile of its recent runs. A warm type check and a cold one weigh the same; the cold one holds its weight for longer.
- For a declared test command the weight is the workers the test path gave it at its last run, and the cost is the test path's own cost line, wherever it runs, in a container too. The hook takes the weight in that row; a row that was wrong is corrected the next time the test path writes it.
- A background call of a heavy command waits the same way before it starts. A command that never ends and stays busy holds its weight for as long as it runs. One that idles, like the dev server above, is not heavy.
- Known limit: the watcher measures the processes under the call. A learned command whose work runs inside Docker shows little CPU there, and its row says so. Declaring it as a test command is what makes it count.

## Scene 4 — the machine stays full

```
$ cd apps/web && pnpm vitest run
 …
$ echo $?
0
```

The lane had no room, so the run waited as long as the lane lets it and then started anyway. Nothing was printed into the call and nothing was refused. The log line says so:

```
{"v":1,"event":"run","askedAt":"2026-12-10T14:02:10Z", … ,"commands":["apps/web · pnpm vitest run"],"weight":4,"waitedMs":82000,"startedWithoutRoom":true,"wallMs":44000,"cpuMs":101000,"ended":"done"}
```

**How long a run waits.** At most twice its usual run time, and at least 20 seconds. Where the run fits, wait plus usual run stay inside 4 minutes 30 seconds, which is 30 seconds under a subagent's prompt cache. A run that cannot fit waits up to 4 minutes.

```
command                              usual run   waits at most
a one-file test run                        9 s            20 s
a type check                               8 s            20 s
the test run above                        41 s            82 s
a full suite                        2 min 30 s           2 min   (4 min 30 s less its run)
a build                                  6 min           4 min   (it cannot fit; nothing more is lost by waiting)
```

- No run is ever told to come back. A run that starts without room is counted in the lane's use, and the readout counts how often it happened (Scene 10). On a full machine such a run can still take much longer than usual; that is counted too.
- While a call waits, it is a live entry in the lane (the waiting hook), so it counts in demand and in the queue. If the person stops the call, the hook ends and the entry is dropped; asking again starts a new wait.
- A waiting hook does not hold up the session's other calls, and its waiting time is not taken from the call's time limit.
- While any heavy run is in flight, the watchers also log, once a minute, how many cores are busy outside the lane (other sessions' short calls, Docker, a person's own work). The lane does not use that figure in this order; the readout prints it (Scene 10).
- If the call has not started 30 seconds after the hook let it go (a permission prompt is open, or another hook refused it), the watcher gives the weight back. If the call starts later, it is counted from then.
- However the call ends (finished, stopped at its time limit, moved to the background and finished there, session gone), the watcher sees its shell end, removes its entry and writes the closing line. If the watcher itself is gone, the next reader of the lane removes the entry and writes the line with `"ended":"watcher-gone"` and no CPU. Removing an entry succeeds for one process only, and only that process writes the line, so it is written once.

## Scene 5 — a repository that set its own limit

A repository whose suites share one database set `concurrency.suiteSlots: 1`. That limit is not the lane's, and this order does not change it. The test path and the gate take the same slot they take today, inside the call, in the same lock directory and the same way on every build and in every mode.

```
$ npm test
 …today's wait line from the test path, naming the slot's holder, for as long as the slot is held…
 …then the suite's own output
```

- The limit is owned by the run's own entry and fails closed, as today: a lock directory it cannot use ends the run with an error and starts nothing.
- It has two sources, with today's precedence: `concurrency.suiteSlots`, then the `verify-suite-slots` policy key.
- For such a suite the order of the two waits is slot first, lane second. The hook leaves the call alone. The test path takes the slot as today, then takes the machine lane itself, with the wait rule of Scene 4, and holds its weight until the suite ends. So no machine weight is held while it waits for its slot.
- The wait for the slot is as long as it is today, and inside the call. Records #5168 and #5210, which are about that wait, are not taken in by this order and stay open.
- **Today's slot is also the fallback.** The test path skips the default slot only when it finds the lane holding for the call it runs under. Typed in a person's terminal, with the lane unavailable or off, where `CI` is set, or when the mode cannot be read, a suite takes the slot as today. A run is always limited by one of the two.
- claude-tweaks sets no limit of its own. On a machine that holds, its full suites run by weight, about two at once on 12 cores. Its test failures are known to vary with machine load, so the readout compares suites that ran alongside another suite of the same repository with those that did not (Scene 10); the test path's cost line gains the run's exit code for that.

## Scene 6 — dispatch reads the lane

Nothing is stored between runs. The answer is computed when it is asked for, from the live entries (an entry whose process is gone is removed first) and the last minute of the lane's log:

```
$ ct-lane state --repository dispatch
{"v":1,"machine":"thomas-mbp","at":"2026-12-10T14:05:20Z","mode":"holding","capacity":12,"running":12,"waiting":6,"waitingWeight":15,"demand":27,"demandLastMinute":24.5,"congested":true,"repositoryHeavy":true,"hold":true}
```

- **Demand** is the weight of every heavy run asked for and not finished, running or waiting. The lane is **congested** when demand, averaged over the last 60 seconds, is above capacity. It is clear as soon as that average is back at or under capacity.
- The signal is computed the same way on a machine that records. Nothing waits there, so demand is the weight of what is running.
- **repositoryHeavy** comes from the lane's own log: the repository's worktrees held a median of 5 core-minutes or more of lane weight each over the last 7 days. A repository with no heavy runs is never held. On a machine with no log yet, no repository reads as heavy.
- **hold** is true only when the mode is holding, the lane is congested and the repository is heavy.
- A reader that gets no answer treats the lane as not congested.

A drain firing asks before it picks its next record. One call waits for the lane and then ranks:

```
$ node bin/queue-pull.js --rank --wait-lane 180                (time limit 5 min)
pick: #6801   (waited 96 s for the machine lane to clear)
```

```
$ node bin/queue-pull.js --rank --wait-lane 180                (time limit 5 min)
pick: #6801   (the machine lane stayed congested for 3 min; claimed anyway)
```

- A firing waits once, 3 minutes at most, and then claims. That is one call and one turn, with 2 minutes of its time limit left for ranking. Queue pull writes each wait as a line in the lane's log (`"event":"claim-held"`).
- When `hold` is false the call returns at once, as it does today. On a machine that is off or records, that is always.
- Queue pull is the only holder. A design, specify or review session never reads the lane. A person who types `/claude-tweaks:dispatch #6801` is not held.
- The hub and cc-router do not read the lane in this order, and the hub's board is unchanged. `ct-lane state` is the one thing a later order has to carry to the hub.

## Scene 7 — the maintainer reads the lane

A person types `! ct-lane` in any session. The short form is one line, so it costs the session little.

```
$ ct-lane
thomas-mbp · 12 cores · holding · congested (demand 24.5 of 12 over the last minute) · 4 running, 6 waiting · today: 1,912 heavy runs, p90 wait 21 s, 3 started without room, 4 claims held
$ ct-lane --all
thomas-mbp · 12 cores · holding · congested (demand 24.5 of 12 cores over the last minute)

running (12 of 12 cores)
  6  npm test                                    claude-tweaks  dispatch-record-4786  1 min 30 s   (slot holder outside the lane, counted at its worker bound)
  4  apps/web · pnpm vitest run                  dispatch       flow-record-812       41 s
  1  . · pnpm --filter web exec tsc --noEmit     dispatch       flow-record-815       6 s
  1  . · pnpm --filter hub exec tsc --noEmit     dispatch       flow-record-816       19 s

waiting for the machine (6 calls, 15 cores)
  4  apps/web · pnpm vitest run                  dispatch       flow-record-820       1 min 10 s
  4  apps/web · pnpm vitest run                  dispatch       flow-record-822       45 s
  …

today: 1,912 heavy runs · median wait 0 s · p90 wait 21 s · 3 started without room · 4 claims held (median 2 min)
```

Every figure is counted from the lane's log. A slot holder that sits under a call the lane already holds for is not counted twice. Any other slot holder (an older build's suite, a suite typed in a person's terminal) is counted at its worker bound.

## Scene 8 — the second machine

Nothing is copied to the Mac Studio. Its lane sizes itself to 18 cores and learns its own weights. Like every machine it starts off, and a person switches it on:

```
$ ct-lane
studio · 18 cores · off. Nothing is recorded and nothing waits. To record: ct-lane mode recording
$ ct-lane mode recording
recording since 2026-12-20, set by a person. The lane recognises, weighs and logs heavy runs; nothing waits.
3 sessions started before this build run without the lane until they are restarted: studio-drain-1, flow-hub-830, ct-release
```

Switching it to holding is the two-step command of Scene 10. On a new machine a command runs outside the lane until three of its runs are measured there; declared test commands are known from their first run. Nothing moves work between machines, and nothing shows both machines in one view.

## Scene 9 — the lane cannot be used

```
$ pnpm vitest run
 …
$ echo $?
0
```

The run happens, at once, and nothing is put into the call's output or the session's messages for it. A suite the test path runs takes today's slot, because no lane entry holds for it (Scene 5).

A lane that could not be used is reported in two places. The line the plugin already prints at session start says so, once per session:

```
claude-tweaks: the machine lane is unavailable (EACCES: permission denied, open '/var/folders/…/ct-lane/entries/'). Heavy runs start without it.
```

And a person who asks is told the same, where a quiet machine would say not congested:

```
$ ct-lane
thomas-mbp · the machine lane is unavailable (EACCES: permission denied, open '/var/folders/…/ct-lane/entries/'). Heavy runs start without it and nothing is recorded.
```

## Scene 10 — is it worth it

The order ships the lane off on every machine. The experiment runs once, on the first machine, and starts when the maintainer types `! ct-lane mode recording` there.

**Only a person changes the mode.** The plugin's hook refuses an agent's call that would:

```
$ ct-lane mode holding                                          (typed by an agent)
ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ct-lane mode holding
```

While a machine records, the lane makes nothing wait, dispatch holds no claim, and today's three slot lanes keep holding test runs exactly as they do now.

The experiment uses two maintainer scripts in claude-tweaks' `tools/` folder. They are not part of the plugin. Two records remind the maintainer of its two steps: the replay and the switch after 7 counted recording days, and the readout after 7 holding days. They are marked hand-only, so dispatch never claims them and no agent runs them. They carry a last date, 30 days after recording starts: with no verdict by then, the maintainer decides by hand to go on or to close the order with recording and the signal only.

If commands typed in many forms keep the measuring share high and coverage under 90%, names are pooled by the program that did the work. That is decided in the first reminder record, not before.

**Coverage.** A recording day counts when, of the time spent in Bash calls of 30 seconds or more by transcript, 90% or more was spent in calls the lane ran through or had already judged. A run of a command that is still being nominated or measured counts as not seen. That is measured on the transcripts alone, not on the lane's own table. The maintainer restarts long-lived sessions when the build is installed, because a session started earlier runs the older hook. Any day, this says where the count stands and which sessions to restart:

```
$ node tools/lane-readout.js --coverage
day         long-call time  seen by the lane  counts
2026-12-10          41.2 h               62%  no
2026-12-11          38.0 h               93%  yes
2026-12-12          44.5 h               95%  yes
not seen on 12-12: 3.1% in 3 sessions started before the build (6.191.0): dispatch-drain-2, flow-hub-812, ct-release · 1.9% in commands still being measured (41 names)
recording days counted: 2 of 7. Next: the replay, when 7 days count. Decide by 2027-01-09 at the latest.
```

**The replay.** It takes the busiest 20 minutes of a recorded day and plays them twice: once as today, once with the lane holding. A stand-in replaces each recorded run, using the CPU that run used and arriving when it arrived, while a fixed short command runs throughout. It runs in a lane directory and a log of its own, so nothing of it enters the machine's log or weights, and it does not touch the machine's mode. The two passes are run separately, each needing about 20 quiet minutes. A pass that is stopped leaves nothing behind and is simply run again.

```
$ node tools/lane-replay.js --day 2026-12-12 --pass today
not started: the machine is not quiet (3 heavy runs live, 7.2 of 12 cores busy). Run it when nothing else is building.
$ node tools/lane-replay.js --day 2026-12-12 --pass today
quiet: no heavy run live, 0.8 of 12 cores busy. Starting; it stops if a real heavy run starts.
pass "today" done: 96 heavy runs, 24 min.
$ node tools/lane-replay.js --day 2026-12-12 --pass holding
pass "holding" done: 96 heavy runs, 21 min.
$ node tools/lane-replay.js --day 2026-12-12 --compare
the busiest 20 minutes (14:10 to 14:30, 96 heavy runs)     as today    holding
median time from first asking to verdict                       71 s       39 s
p90 time from first asking to verdict                         204 s      118 s
short command (git status), median                           410 ms     120 ms
started without room                                              —          4
gate: holding is no worse on time to verdict and on the short command.
```

**The switch.** It takes two steps, and the first shows what will change:

```
$ ct-lane mode holding
Not switched yet. Holding is unproven until the first machine's verdict. On this machine it changes two things:
- dispatch's queue pull holds claims while the lane is congested, for 3 minutes at most
- suites of these repositories, which set no limit, stop waiting for a slot and may run side by side: claude-tweaks, dispatch, terminal-config
  If a repository's suites share a database or a port, set concurrency.suiteSlots: 1 in its .claude-tweaks/verify-scope.json first.
To switch: ct-lane mode holding --confirm
$ ct-lane mode holding --confirm
holding since 2026-12-18, set by a person. No update changes it.
```

**The readout**, after 7 days of holding:

```
$ node tools/lane-readout.js
phase       counted days  heavy runs  seen by the lane
recording              7      13,410               94%
holding                7      12,960               96%

the verdict's two conditions                                  recording   holding
  median time to verdict, 5-min windows with 10+ runs in flight     84 s      52 s   lower: yes
  subagent calls over 5 min, per 100 heavy runs                      1.3       0.9   not higher: yes

at equal demand (heavy runs asked for per 5 minutes)
  under 20     recording 14 s   holding 14 s
  20 to 39     recording 46 s   holding 31 s
  40 and over  recording 97 s   holding 55 s

cross-checks                                                  recording   holding
  short calls, live (sessions with durations)                    380 ms    150 ms
  fleet steps per minute at 30+ busy actors                         114       131
  started without room                                                —        41
  main-session calls over 5 min                                      32        27
  minutes per day the lane was congested                            212       131
  cores busy outside the lane while congested, median               3.1       3.4
  suites that failed: with another suite of the repository alongside 9 of 61 · with none alongside 31 of 940   (claude-tweaks 7 of 22 · dispatch 2 of 39)
  claims held by queue pull                                           —        12   (median 2 min, 3 reached 3 min)
largest not-heavy commands by call time: gh pr checks <n> --watch 6.1 h · sleep <n> 2.2 h · docker compose run web-e2e 1.9 h (starts Docker)
releases that changed run cost between the phases: none

verdict: holding is faster above the knee and no more subagent calls crossed 5 minutes. This script changes nothing. Holding stays on here; which mode the plugin ships with is a later record.
```

- Had either condition failed: `verdict: holding is not kept (time to verdict is not lower above the knee). To switch it off: ct-lane mode recording`.
- Had too few days counted: `no verdict: 4 of 7 recording days count.`

## Scene 11 — how it arrives

**Any machine, on the day the build arrives.** Nothing happens. The lane is off: the hook does nothing for it, nothing is recorded, no watcher runs, and the suite slot works as today. Nothing is set up and no permission rule is needed, because the lane never changes a call's text.

**Switching it on.** A person types `! ct-lane mode recording`. The lane then covers sessions started after the build that has it was installed. Switching on is refused on Windows in this order. On Linux it is allowed and not yet probed.

**Sessions started before the build.** They run the older hook until they end, and the lane does not see their runs. On a machine that holds, covered runs can wait behind that unseen load, for their own wait bound at most. That is accepted for the days an update takes to reach every session.

**CI runners and cloud sandboxes.** Where `CI` is set, or in a cloud sandbox, the lane behaves as off whatever the mode.

**A session still on an older build.** It takes the slot as it does today and sees there what it sees today. A newer build takes the slot too whenever the lane does not hold for the run, and always for a repository that set a limit, so both builds read one store for that limit. The lane counts an older build's hold at its worker bound.

**The day a machine first holds.** The person who switches saw the affected repositories first (Scene 10). After that, two lines in gate reports keep a collision from looking like an ordinary failure. The first is printed once per repository that set no limit:

```
verify: this machine's lane now holds heavy runs, so this repository's suites no longer wait for a slot and may run side by side. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.
```

The second is printed whenever a test check fails in such a repository while another of its suites ran at the same time:

```
verify: these tests failed while another suite of this repository was running (flow-record-907, 10:02 to 10:09). This repository set no limit, so its suites run side by side on this machine. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.
```

A repository whose suites collide and that never set a limit can still fail from that day. That is accepted: the unset default was the machine's limit, and it already let a quick, a subset and a full run of one repository go side by side.

**Settings that stop limiting.** `CT_TEST_SUITE_SLOTS` and the two like it were read only by claude-tweaks' own test runner. Where the lane holds for a run, that runner prints one line when one is set and ignores it. The `verify-suite-slots` policy key stays a valid way to set a repository's limit.

**What agents are told.** Nothing new. A run that starts late looks the same to an agent as one that starts at once. Skill text about slot lanes, the wait line and the small-run rule is reworded so it is true in every mode, and nothing is added to dispatch prompts.

## What a reader of this should know is gone

- On a machine that holds, for a run the lane holds for in a repository that set no limit: the wait for a slot, the three slot lanes and the 20-second rule for small test runs.
- The unset default of one suite at a time as the machine's limit, on such a machine.
- From round 4 as the readers saw it: recording as the shipped mode and its arrival line, the 90-second bound with exit 75 and the claim on #5168 and #5210, the wait rule of 4 minutes less the usual run time, the status text and the line shown to a person after a wait, `ct-lane weights --forget`, and the 4-minute claim hold.

## Premises

Probed on 2026-12-07:

- The Bash hook sees shell calls made from a session in REPL mode.
- Each Bash call is its own shell process under the session's process, and its command line holds the call's text. That is how a watcher finds the call it follows.
- A hook's waiting time is not taken from the call's time limit: a call with a 10-second limit, an 8-second command and a hook that waited 20 seconds returned normally.
- A waiting hook does not hold up a parallel call in the same session: the second of two parallel calls ran while the first one's hook was still waiting.
- The hook that runs after a call is told how long the call took, and the hooks before and after a call carry the same call id.

The last three were probed in a headless main session on 2026-12-07 and again inside a subagent of a headless session on 2026-12-08, with the same results; the hooks of a subagent's call carry the subagent's id.

Read in the Claude Code documentation, not probed: a hook may run for 600 seconds by default; a hook that runs out of time lets the call proceed; a call that passes its time limit is moved to the background, not stopped; hooks run inside subagents and carry the agent's id; a subagent's prompt cache lasts 5 minutes.

Not yet probed:

These are probed in the order's first part, and every other part waits for it:

- The same two facts (waiting outside the time limit, not holding up other calls) in a REPL-mode session, and in a subagent of an interactive session.
- A command a person types with `!` is not an agent's tool call and does not pass through the hook.
- Reading the CPU of a call's processes once a second sees enough of a build that starts many short processes.
- Two watchers tell apart two identical calls that start in the same second.
- The watcher's way of reading a call's processes works on Linux.
