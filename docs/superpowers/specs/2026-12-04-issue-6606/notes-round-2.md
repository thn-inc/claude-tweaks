# Perspective notes — round 2
Status: done

## 2.1 — user — serious
> NOTE: serious
> WHERE: Scene 1 (output printed only when the container run ends), with scenes 5 and 6 and the anti-goal "never leave a run without a verdict"
> NOTE-TEXT: Until a container run ends, the person sees one line, whether the run is queued for a slot, running, or stuck. Scenes 5 and 6 cover Docker unreachable and `docker exec` exiting, but no scene covers a Docker that stalls without exiting. Nothing says what Ctrl-C prints of the tests that had already run.
> WHY: On a `--full` run the person cannot tell minutes of progress from a hang, and a failure in the first seconds stays hidden until the end. A stalled Docker leaves them with no verdict and no fallback line, which is the case the anti-goal forbids.
Outcome: changed — storyboard scenes 1 and 6: a container run prints one progress line every 30 seconds, a signal prints the output so far, and a container that produces nothing for 5 minutes is stopped and the same files run on macOS

## 2.2 — user — serious
> NOTE: serious
> WHERE: Scene 8 ("nobody runs a command to keep it working", "No line names a command to run") against scene 5 ("the runner never starts Docker or a container")
> NOTE-TEXT: A run starts the build for a new Dockerfile, but nothing says who starts the `ct-tests-{hash}` container for the new image. The same gap applies when the container has been removed, for example by a Docker reset or prune. The fallback line tells the person neither that this is permanent nor that `on` must be run again.
> WHY: After the first Dockerfile change or container removal, every run falls back to macOS indefinitely. The line is one that agents read past, so the saving is lost until someone happens to run `status`.
Outcome: changed — storyboard scenes 5 and 8: one set-up step owns the image and the container; `on` runs it, and a run that finds the image or container missing starts it in the background under one lock and itself runs on macOS without waiting

## 2.3 — user — serious
> NOTE: serious
> WHERE: Scene 4 (the mixed run's log) against the goal "in the output format of a host run"
> NOTE-TEXT: The same command as scene 3 prints TAP (`TAP version 13`, `# tests`) here, while scenes 1, 3 and 6 print the `✔` / `ℹ tests` format. So the format depends on whether a `*.macos.test.js` file was selected. The scene also does not show a failing mixed run, so it is unsaid whether the closing line names which side failed.
> WHY: A person or script reading the summary gets two formats from one command, and the stated goal is not met for mixed runs. A macOS-side failure could be read as "the failure CI would report" when CI never runs those files.
Outcome: changed — storyboard scene 4: a run happens on one side only; a selection that includes a `*.macos.test.js` file runs wholly on macOS in the host's format, the joined log is gone, and a local `--full` therefore runs on macOS

## 2.4 — user — minor
> NOTE: minor
> WHERE: Scenes 1 and 3, the `--host` hint in the routing line and the closing failure line
> NOTE-TEXT: The hint gives a bare flag, not a command. After `npm test` the natural retry is `npm test --host`, which npm keeps for itself, so the run goes to the container again without complaint. "`--host` reruns it" also reads as rerunning the one failed test, and invites treating a green macOS rerun as settling a failure CI will still report.
> WHY: The person retries, sees the same container line, and does not know why. Or they take the macOS pass as the verdict and are surprised by CI.
Outcome: changed — storyboard scenes 1 and 3: no run line names `--host`; a failing container run ends with a line that says where it ran and names no command; `--host` is described in `--help` and `docs/test-container.md`

## 2.5 — user — minor
> NOTE: minor
> WHERE: Scenes 2 and 7 (silent host runs) and scene 8 (`on` and `status` only)
> NOTE-TEXT: A run stays silently on macOS for five different reasons: below break-even, never switched on, writes into the checkout, nested, or outside the mount. The only place the reason appears is a line in `~/.claude-tweaks/test-runs.jsonl`. No `off` is shown, and nothing shows what `on` prints when Docker is not running.
> WHY: Someone who expected a container run cannot find out why they did not get one. Someone whose container misbehaves has no shown way to switch routing off for the machine short of `--host` on every call.
Outcome: changed — storyboard scene 8: `off` is added, `on` without Docker is shown, and `status` lists the last runs with the reason each stayed on macOS

## 2.6 — user — minor
> NOTE: minor
> WHERE: Scene 8, "A branch that edits the Dockerfile runs on macOS until it merges"
> NOTE-TEXT: The person changing the image gets no local run in their own image through the runner. That includes whoever writes the first Dockerfile to clear the 114 failures. The line tells them only that CI proves it at merge.
> WHY: Their only feedback loop is a full CI round per attempt, unless they know to copy the `docker build` / `docker run` commands from scene 9 by hand, which nothing tells them.
Outcome: changed — storyboard scene 8: `node tools/test-container.js run …` runs tests in an image built from this worktree's own `tools/test-container/`; it is also the command CI runs (scene 9)

## 2.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8, the image lifecycle (one image per content of `tools/test-container/`, a build started by the first test run under a shared lock, old and new images side by side, removal after 14 days)
> NOTE-TEXT: No goal needs this. The smallest version keeps one image, built by `test-container.js on`; a worktree whose `tools/test-container/` content differs from it runs on macOS with a line, as scene 8 already does for a branch that edits the Dockerfile. Dropping it loses "nobody runs a command to keep it working" and the container's saving between a Dockerfile change reaching main and the next `on`.
> WHY: A build lock, several live containers and last-use tracking get built for an event whose frequency the frame never states. It also makes the test runner start a build, which scene 5 says the runner never does.
Outcome: changed — storyboard scene 8: one image at a time, built from the content `tools/test-container/` has on `origin/main` as last fetched; a worktree with any other content runs on macOS with one line; side-by-side images and the 14-day removal are gone; the automatic rebuild stays, because a manual one would lose the saving silently after each Dockerfile change

## 2.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 4, the single joined log for a mixed run (`tools/merge-shard-logs.js`)
> NOTE-TEXT: Goal 4 needs the `*.macos.test.js` files to run on the host, not a joined log. The smallest version runs them as a second host run after the container part, each in the host reporter, and exits with the worse code. Dropping the join loses the single summary.
> WHY: The join as drawn prints TAP (`# tests 1265`) where scenes 1 to 3 print the host format (`ℹ tests`). Every run that selects a macOS file then departs from the "output format of a host run" in goal 1, at the cost of an extra step.
Outcome: changed — storyboard scene 4: a run happens on one side only; a selection that includes a `*.macos.test.js` file runs wholly on macOS in the host's format, the joined log is gone, and a local `--full` therefore runs on macOS

## 2.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 1, "Container runs queue for a slot among themselves… Host runs keep their own slots"
> NOTE-TEXT: A second slot pool is a part no goal or measure asks for. The smallest version takes a slot by today's rule wherever the run ends up. Dropping the second pool loses container runs starting while host runs hold the slots.
> WHY: Two pools are a second queueing behaviour to build and test. The measure counts core-seconds per file, not waiting time, so it cannot show whether the second pool earned its place.
Outcome: changed — storyboard scenes 1 and 6: one pool of slots as today; the runner takes its slot before it chooses a side and keeps it through a host rerun; the separate container lane is gone

## 2.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 3, the closing line "1 test failed in the Linux test container, the platform CI tests on; `--host` reruns it on macOS"
> NOTE-TEXT: The opening line already says where the run happened and names `--host`, and no goal asks for a second statement. Dropping the closing line loses the reminder next to the summary, where a reader of only the tail of a long log would see it.
> WHY: It is the one place a failing container run's tail differs from a host run's, so anything that reads the last line of a failed run sees a format the host never prints.
Outcome: declined — agents read the tail of a log, and three serious round-1 notes (1.1, 1.13, 1.18) asked for the place a run happened to sit next to the summary; the line stays, without its `--host` hint

## 2.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8, `test-container.js status` and the `why` field of the run record
> NOTE-TEXT: The measure reads side, file count, wall time and CPU from `test-runs.jsonl`; it needs neither the `status` report nor `why`. The image table in `status` exists only because of the side-by-side images. Dropping both loses the at-a-glance count of fallbacks by cause.
> WHY: A reporting command and a free-text field get built and kept current though the frame's measure never reads them, and each fallback already prints its own line at the time of the run.
Outcome: declined — the recorded reason is the only way the sandboxed share (2.23) and the silent host runs (2.5) become visible; `status` stays, without the image table

## 2.12 — ownership — serious
> NOTE: serious
> WHERE: Storyboard scene 8 ("After that nobody runs a command to keep it working") against scene 5 ("The runner never starts Docker or a container")
> NOTE-TEXT: Nothing owns the container's life after the one `on` call. The runner starts an image build but may not start a container, and `on` runs once per machine, so no part starts the container for a newly built image, restores one that was removed, or removes a 14-day-unused image and stops its container. The run-log line also carries no image id, so nothing owns the "last used" state that removal and `status` read, and nothing clears the temporary files and orphaned processes left inside a container that lives for weeks.
> WHY: After main's first Dockerfile change, worktrees with the new content have an image but no container, so every run falls back to macOS for good and the saving ends silently. The alternative is the runner starting containers, which breaks scene 5's promise.
Outcome: changed — storyboard scenes 5 and 8: one set-up step owns the image and the container; `on` runs it, and a run that finds the image or container missing starts it in the background under one lock and itself runs on macOS without waiting; there is one image, so nothing tracks last use; each run's log line carries the image id

## 2.13 — ownership — serious
> NOTE: serious
> WHERE: Storyboard scene 8, "When main's Dockerfile changes…" and "A branch that edits the Dockerfile runs on macOS until it merges"
> NOTE-TEXT: The runner must tell a worktree that carries main's new `tools/test-container/` content from a branch's own edit, since both are simply content with no image yet. No part owns the reference for "main's content": local main, the remote's main and the main checkout's files on disk can each differ.
> WHY: With the wrong reference a branch's unproven Dockerfile gets built and used, and its verdicts are printed as "the platform CI tests on". Or a stale local main sends every freshly rebased worktree to macOS under the "this branch changes the test image" line.
Outcome: changed — storyboard scene 8: one image at a time, built from the content `tools/test-container/` has on `origin/main` as last fetched; a worktree with any other content runs on macOS with one line; side-by-side images and the 14-day removal are gone; the runner never builds content that differs from `origin/main`'s

## 2.14 — ownership — serious
> NOTE: serious
> WHERE: Goal "CI runs the suite in the same image as the container"; storyboard scenes 3, 8 and 9
> NOTE-TEXT: The image has two builders and no single owner. The Mac builds it once per Dockerfile content and keeps it for as long as it is used, while CI runs `docker build` afresh in every shard. The only shared identity is the Dockerfile's content hash, and nothing owns that two builds of that content are the same image.
> WHY: The image CI proved is CI's build, not the one on the Mac. A base image or package that moves between builds makes the local verdict differ from CI's, while scene 3's closing line still says a container failure is the one CI would report.
Outcome: changed — storyboard scene 9: the Dockerfile pins everything it installs (base image by digest, packages by snapshot date, Node and git by exact version and checksum), so two builds of one content hold the same versions; the CPU architecture still differs between CI and the Mac, and scene 9 says so

## 2.15 — ownership — minor
> NOTE: minor
> WHERE: Storyboard scene 1 ("Container runs queue for a slot among themselves… Host runs keep their own slots") with scenes 4 and 6
> NOTE-TEXT: Slots are owned per side, but a run that changes side or spans both has no stated owner. Scene 6's fallback and scene 4's macOS part do not say whether they queue for a host slot or what happens to the container slot they held. The storyboard also does not say where the container pool's state lives or who sets its size.
> WHY: When Docker dies, every in-flight container run reruns on macOS at once. If those reruns bypass the host slots, the machine is saturated at exactly the moment the design is meant to protect it.
Outcome: changed — storyboard scenes 1 and 6: one pool of slots as today; the runner takes its slot before it chooses a side and keeps it through a host rerun; the separate container lane is gone

## 2.16 — ownership — minor
> NOTE: minor
> WHERE: Frame "Measure"; storyboard scene 8, the `test-runs.jsonl` lines and scene 2's break-even
> NOTE-TEXT: The host-to-VM ratio and the break-even threshold both come from one outside measurement, and no part stores, re-measures or applies them. `status` prints run counts, not core-seconds per file. A `"side":"both"` line sums VM and host CPU into one `cpu_s`, so the ratio cannot be applied to its VM share.
> WHY: The log is described as all the measure reads, yet the measure cannot be computed from it. A break-even nobody owns stays at its first value if the ratio shifts, leaving the "short run never costs more" anti-goal unguarded.
Outcome: changed — storyboard scene 8: `report` owns the measure — it measures the host-to-VM ratio on a fixed sample each time and prints core-seconds per test file per side from the log; the log keeps its newest 5,000 lines; the break-even is one named constant (scene 2); a run is on one side only, so no line sums VM and host CPU

## 2.17 — ownership — minor
> NOTE: minor
> WHERE: Goal "in the output format of a host run"; storyboard scene 4 against scenes 1 and 3
> NOTE-TEXT: The output format has two owners. A single-side run prints the `node --test` reporter's output (`ℹ tests`), while a mixed run prints what `tools/merge-shard-logs.js`, a CI tool, produces (`TAP version 13`, `# tests`). Scene 4 also does not show which part owns the closing "where it failed" line when the two sides disagree.
> WHY: Callers invoked "exactly as today", such as `verify.js`, get a different format whenever the selection happens to include one `*.macos.test.js` file, and a mixed-run failure does not say which platform produced it.
Outcome: changed — storyboard scene 4: a run happens on one side only; a selection that includes a `*.macos.test.js` file runs wholly on macOS in the host's format, the joined log is gone, and a local `--full` therefore runs on macOS

## 2.18 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 4 (mixed run, "one log holding both parts"), against the goal "in the output format of a host run"
> NOTE-TEXT: The mixed run prints a TAP log (`TAP version 13`, `# tests 1265`), while scenes 1-3 print the one-line-per-test reporter output. Node's TAP output carries a subtest line and a diagnostic block per test, so a run's output grows several-fold as soon as the selection includes one `*.macos.test.js` file. Nothing in the design bounds or converts the merged log.
> WHY: An agent reading a mixed run's output pays several times the tokens of the same run without the macOS files, the cost scales with test count, and it recurs on every run touching macOS-only areas.
Outcome: changed — storyboard scene 4: a run happens on one side only; a selection that includes a `*.macos.test.js` file runs wholly on macOS in the host's format, the joined log is gone, and a local `--full` therefore runs on macOS

## 2.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scenes 1 and 3 (the `--host` hint on the routing line and on the closing failure line)
> NOTE-TEXT: Every container run names `--host`, and every failing run ends with "`--host` reruns it on macOS". Nothing says when a host rerun is warranted, or that it reruns the whole selection, not the one failed test. An agent iterating on a failing test is handed a suggested next step each time.
> WHY: Agents tend to follow a command named in a failure line, so failing runs risk being run and read twice, doubling output tokens on the runs that repeat most.
Outcome: changed — storyboard scenes 1 and 3: no run line names `--host`; a failing container run ends with a line that says where it ran and names no command; `--host` is described in `--help` and `docs/test-container.md`

## 2.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 8 (`~/.claude-tweaks/test-runs.jsonl` and `status`), and the frame's Measure
> NOTE-TEXT: The measure is core-seconds per test file, container against host, but `status` prints only run counts, so the figure has to be computed from the raw JSONL. The file gains one line per run and nothing trims it, unlike images, which are removed after 14 days.
> WHY: If an agent computes the measure, it reads a file that grows with every run on the machine (hundreds of lines per fortnight in the example), and the cost keeps growing after the two-week window ends.
Outcome: changed — storyboard scene 8: `report` owns the measure — it measures the host-to-VM ratio on a fixed sample each time and prints core-seconds per test file per side from the log; the log keeps its newest 5,000 lines; the break-even is one named constant (scene 2)

## 2.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 5 (the "not reachable" line, also printed inside the engine's Seatbelt sandbox)
> NOTE-TEXT: The line quotes Docker's raw error with no stated length bound, and Docker errors can be long or multi-line. Inside the sandbox, an unreachable socket is the permanent expected state, yet every above-break-even run by every worker prints it worded as a fault.
> WHY: The line repeats on each sandboxed run, and wording that reads as a fault can draw a worker into spending turns on a condition it cannot change.
Outcome: changed — storyboard scene 5: the fallback line carries one of a fixed set of short reasons and never Docker's own error text; a run inside the sandbox prints and records `Docker is out of reach from this sandbox`, apart from an outage

## 2.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 1 ("A container run prints its test output when it ends… Until then only the `running in the Linux test container` line shows")
> NOTE-TEXT: A container run is silent until its summary, and the design states no upper bound on that silence for a large run such as `--full`. A caller whose tool timeout fires first gets one line and no partial results.
> WHY: An agent that times out or polls a backgrounded run learns nothing from each check and must rerun in full, where a host run today would have shown how far it got.
Outcome: changed — storyboard scenes 1 and 6: a container run prints one progress line every 30 seconds, a signal prints the output so far, and a container that produces nothing for 5 minutes is stopped and the same files run on macOS

## 2.23 — introduction — serious
> NOTE: serious
> WHERE: Scene 5, "The same line appears when the run starts inside the engine's Seatbelt sandbox", against the frame's "why now" (local process load is the factory's bottleneck)
> NOTE-TEXT: Every run started inside the engine's sandbox stays on macOS for good, and neither piece says what share of the Mac's test load those runs are. They are also logged as "fell back: Docker not reachable", the same reason as a real outage.
> WHY: If the factory's own runs are mostly sandboxed, switching routing on changes nothing for the heaviest callers. The status line would then show a permanent fallback count that cannot be told apart from Docker being down.
Outcome: accepted-risk — runs that start inside the engine's Seatbelt sandbox stay on macOS, and their share of the load is unknown (one sandboxed whole-suite run was seen 14 minutes in on 2026-12-05; the engine's log held 84 events); the reason is recorded apart from an outage (scene 5), so the first week shows the share, and routing the engine's Test step is captured as its own record after this order is filed

## 2.24 — introduction — minor
> NOTE: minor
> WHERE: Scene 9 (CI tests in the same image) and scene 4 (the test that refuses a macOS-only test outside `*.macos.test.js`)
> NOTE-TEXT: Local routing is opt-in per machine with a host fallback, but CI's move to the image and the read-only checkout hits every open pull request at once, with no side-by-side period. Nothing says how open branches are carried over, or that CI's move lands before local routing claims "the platform CI tests on".
> WHY: On the day it merges, open branches with a checkout-writing test or a self-skipping macOS test go red for reasons outside their diff. If routing is switched on before CI uses the image, the closing line of scene 3 states something not yet true.
Outcome: changed — storyboard scene 10: the arrival order — test moves first, then a CI job running the suite in the image beside today's shards, then the `test` job switches after a week of passes on main, then routing, then `on`

## 2.25 — introduction — minor
> NOTE: minor
> WHERE: Scene 8, `tools/test-container.js on` and `status`
> NOTE-TEXT: The storyboard shows how to switch routing on and how to inspect it, but no way to switch it off for the machine. `--host` is per call, and no agent session will add it by itself.
> WHY: If routing misbehaves in the first days, or the two-week measure comes out against it, every concurrent session keeps routing. The only stop is an undocumented one such as killing the container.
Outcome: changed — storyboard scene 8: `off` switches routing off for the machine and removes the container and its image

## 2.26 — introduction — minor
> NOTE: minor
> WHERE: Scene 1, "A container run prints its test output when it ends"
> NOTE-TEXT: Today a run streams results as tests finish; after the switch a routed run shows one line and then nothing until the end. In scene 6 that silence lasts through a dead container run plus the host rerun.
> WHY: People and agents who read progress to tell a slow run from a hung one will see a routed run as hung and may interrupt or time it out. That is likeliest on `--full`, the longest run.
Outcome: changed — storyboard scenes 1 and 6: a container run prints one progress line every 30 seconds, a signal prints the output so far, and a container that produces nothing for 5 minutes is stopped and the same files run on macOS

## 2.27 — introduction — minor
> NOTE: minor
> WHERE: Goal "Tests that need macOS still run on the host, so no test loses its local coverage" and scene 4
> NOTE-TEXT: Today every local run is also a macOS run of whatever it selects. After the switch only files already named `*.macos.test.js` run on macOS, and the refusal test catches only tests that skip themselves, not tests that would fail on macOS alone.
> WHY: The routine macOS pass over the rest of the suite stops on day one without being named as a replaced behaviour. A macOS-only regression is then first seen at the release's `--host` whole-suite run.
Outcome: changed — the frame's fourth goal and storyboard scene 7 name what is replaced: only tests marked macOS-only keep a routine macOS run; a macOS-only regression in an unmarked test is first seen at the release's whole-suite `--host` run

## 2.28 — introduction — minor
> NOTE: minor
> WHERE: Scene 8, "A machine where `on` was never run sees no change and no new line" and "No line names a command to run"
> NOTE-TEXT: Nothing shown tells a Mac user the container exists or where `on` is documented. Once on, a container that is gone for good (removed, not merely stopped) shows only as the per-run "not reachable" line, which names no remedy.
> WHY: A second Mac never gets the saving. On the first Mac, routing can degrade to all-host indefinitely, and the maintainer finds out only by choosing to run `status`.
Outcome: changed — storyboard scenes 5 and 8: one set-up step owns the image and the container; `on` runs it, and a run that finds the image or container missing starts it in the background under one lock and itself runs on macOS without waiting, so a removed container is set up again by the next run; `docs/test-container.md` and the Commands section of `CLAUDE.md` name the tool (scene 8)
