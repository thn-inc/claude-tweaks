# Run this repository's test runs in a Linux container on the developer Mac — design

## Frame
Status: done

Problem: Local test runs saturate the developer Mac. The same tests cost 2-4x more CPU and 6-8x more wall time on macOS than in a Linux container on the same machine, because every process start and file change costs more on macOS and also drives system daemons (#6606).
Why now: The machine ran at a load average of 20-105 on 12 cores while this was measured (2026-12-04), and the maintainer named local process load the bottleneck of the factory on 2026-11-17 (#5888). The measurement shows the cut is available without changing what agents do.
Goals:
- A local run of the test suite through `tools/run-tests.js` runs in a Linux container, and gives the verdict CI gives, in the output of a host run.
- The container tests the worktree's current state, uncommitted changes included.
- CI runs the suite in the same image as the container, on the Mac's CPU architecture, so only an image that passes the whole suite reaches main. `hub-worker:latest` does not pass it: 114 tests fail there for reasons of the image (#6606).
- Tests marked macOS-only (`*.macos.test.js` files) are a suite of their own that always runs on the host. Every other test loses its routine macOS run; a whole-suite run asked for by name through `verify.js`, the release's among them, stays a macOS run and is the macOS check for those.
- When the container is unavailable, the run falls back to the host and says so.
Non-goals:
- Other projects' checks, such as dispatch's vitest suites. They are not measured and are less process-heavy; the design only says what a measurement of them would need.
- A second container runtime. Docker Desktop is the only one installed.
- Changing which runs happen locally. The CI-first rule (`docs/decisions/0032-whole-suite-runs-in-ci-local-runs-on-request.md`) stays as it is.
Anti-goals:
- Never cap, reduce or reschedule agents' work.
- Never give a verdict for a tree other than the worktree's current state.
- Never leave a run without a verdict because Docker is down or has crashed.
- Never make a short run cost noticeably more than it does today. A run in the container adds about 0.15 core-seconds and 0.2 s (#6606).
- Never break a run that starts inside the engine's Seatbelt sandbox, where Docker may be unreachable.
Measure: host-side core-seconds per test file for local `tools/run-tests.js` runs: the runs in the container after routing is switched on, against the macOS runs the runner logged before that day; and the share of all logged local test CPU that ran in the container, with the total host-side core-seconds of test runs per day before and since. The runner records each run's side, file count, wall time and the CPU of the run's own processes (inside the VM for a container run); a container run's host cost is that CPU times the host-to-VM ratio, measured by #6606's method at the start and end of the window — for two weeks from the day routing is switched on on the maintainer's Mac

## Storyboard
Status: done
Round: 4
File: storyboard.md

Example calls with their answers, because the result is a tool people and agents call: the same `npm test` and `tools/run-tests.js` calls as today, with one line saying where the run happened.

`storyboard.md` is the design as it stands: every line the runner and the tool print, the closed list of reasons a run happens on macOS (scenes 5 and 7), the state folder and the run-log line (scene 8), CI's command (scene 9) and the order of arrival (scene 10). The "Revised for round N" lists below are the history of how it got there. Where a line in them differs from `storyboard.md` or from a later list, the later text is current: the run log is monthly files (4.13), not a trimmed file (2.16); a failed build is tried again once a day (pre-mortem 1), not never (3.12); a run is matched with the routed image by `tools/test-container/` alone (pre-mortem 1), not together with `tools/test-container.js` (4.15); the progress line and the output-on-signal of round 3 are gone (3.4, 3.8).

### Build notes

What `storyboard.md` leaves to the builder, settled here:

- Matching a worktree with an image: "holds what the image was built from" compares the files of `tools/test-container/` on disk in the worktree, uncommitted changes and untracked files included, with the content the routed image was built from. `state.json` keeps that content's hash. There is one routed image and one routed container at a time; the old container is removed when the set-up step replaces it.
- The lock is `setup.lock` in the state folder, taken the way the suite slot is taken today: created exclusively, holding its owner's process id, and stale when that process is gone. A run that would start the set-up step and finds the lock held starts nothing and runs on macOS with `the test container is being set up`.
- A run inside the container is a process tree started by a runner's `docker exec`. At the 10-minute limit the step replaces the container, which ends those runs; each runner sees its run end without a summary and reruns the same files on macOS.
- A run ends when its runner is gone because the runner keeps the `docker exec`'s standard input open and the entry process inside the container stops its whole process group when that input closes. This mechanism is not yet tried; the image part, which owns the entry process, proves it by killing a runner outright.
- The mount is the repository's main checkout, read-only, at its own path, so a worktree under it and the git directory it points to in the main checkout's `.git` resolve at the same paths. A linked worktree elsewhere on disk is outside the mount and runs on macOS. Not yet tried: git commands run by tests in a linked worktree through the read-only mount, and git's ownership check on files owned by the Mac's user; the image part tries both, and sets the mounted path as a safe directory in the image's git configuration if the check refuses it.
- A run that writes into the checkout is recognised by its arguments before it starts: a reporter destination or `--record-durations`.
- The one Docker check before a run opens Docker's socket and asks for the routed container's state, with a 2-second limit. A permission refusal on the socket is `Docker is out of reach from this sandbox`; no socket, no answer in time, or a daemon that is not running is `Docker is not running`. The sandbox case is tried with the engine's Test-step harness before the routing part merges.
- The liveness question during a run asks the Docker daemon for the routed container's state. An answer that the container is not running ends the run the same way as no answer.
- A run that moves to macOS reruns every file it was given, never only the unfinished ones.
- The macOS notification is posted with `osascript -e 'display notification …'`. "The first run of the day" is tracked by a marker file per reason and date in the state folder, created exclusively; a run may create these markers, and still never writes `state.json`.
- The image: the official Node 20 image on Debian slim, pinned by digest, with `procps`, `jq`, `gawk`, `zsh`, the `en_US.UTF-8` locale, and a git of the version CI's runner has today, each pinned. Tests run as a user that is not root. The container is started with `--init` and the restart policy `unless-stopped`, with no CPU or memory limit of its own. Those are the causes of the 114 failures in `hub-worker:latest`: no init process, no `ps`, git 2.39.5, no locale, root, no `jq` or `gawk` (`evidence.md`).
- `on` and `off` count as run from a terminal when both standard input and standard output are terminals.
- `tools/test-container.js` exits 0 when it did what was asked, 1 when nothing changed or a proof failed, and 2 for a usage error.
- The ratio by #6606's method: host CPU of a sample run is the CPU of the command's own child processes plus the growth in CPU time of Docker's processes on the host (`ps -axo time=,comm=`, the Docker, virtualization and network helper processes) over the run, minus their idle growth over the same length of time; the ratio is that host CPU over the CPU the run's processes used inside the VM.
- The engine's sandboxed test steps are the `finished` events whose station is `test` in `~/.claude-tweaks/engine/events.jsonl`; `ms` is the wall time.
- CI: the build job saves the image with `docker save` into the workflow's cache under the hash of `tools/test-container/`; each of the 4 shards restores and loads it, and a shard that misses the cache builds the image itself.
- The test that refuses a misplaced macOS-only test scans every test file not named `*.macos.test.js` for a skip conditioned on the platform not being `darwin`.
- The environment variables kept from the container are one named list in the runner, starting with `PATH`, `HOME`, `TMPDIR`, `PWD`, `OLDPWD`, `SHELL`, `USER` and `LOGNAME`; the runner's own `CT_TEST_*` variables are set by the runner inside the container as it sets them on the host.
- Decision 0032 gains one item: on a Mac where routing is on, a run of the `tests` suite happens in the Linux test container, and the scope file's whole-suite command carries `--host`, so a whole-suite run asked for by name remains the macOS check before a version ships.

Revised for round 2, note by note:
- 1.5, 1.7, 1.28: the container mounts the checkout read-only at its own path; the sync, its line and "worktrees synced" are gone (introduction, scene 1).
- 1.1, 1.13, 1.18: CI's test job runs the suite in the same image (new scene 9), and a failing container run ends with a line saying where it ran (scene 3).
- 1.2, 1.14, 1.21, 1.29: macOS-only tests live in `*.macos.test.js` files, enforced by a test; the list is gone (scene 4).
- 1.3, 1.12, 1.19, 1.24, 1.25: one image per Dockerfile content, built once automatically under a lock, old and new side by side, no command in any runner line; `up` and the local proof are gone (scene 8).
- 1.4, 1.16, 1.20: every run prints one test stream with one summary (scenes 1, 4 and 6).
- 1.6: a run that writes into the checkout stays on the host (scene 7).
- 1.8, 1.15: the per-run record line and its file are shown, with what `cpu_s` means; `status` keeps counts only (scene 8).
- 1.9, 1.17: Docker's restart policy restarts the container; the runner starts nothing; unused images are removed (scenes 5 and 8).
- 1.11: routing has no `CI` or platform rule; `on` does nothing off macOS (scenes 7 and 8).
- 1.22: no local proof output; an image failure is an ordinary CI log (scenes 8 and 9).
- 1.23: a short host run prints no extra line (scene 2).
- 1.27: the measure window starts when routing is switched on (frame).
- 1.10 declined and 1.26 accepted as a risk: unchanged, except that scene 2 now names the rule for a file with no duration entry.

Revised for round 3, note by note:
- 2.3, 2.8, 2.17, 2.18: a run happens on one side only; a selection with a `*.macos.test.js` file runs wholly on macOS and the joined log is gone (scene 4).
- 2.1, 2.22, 2.26: a progress line every 30 seconds, output so far on a signal, and a 5-minute stall rule (scenes 1 and 6).
- 2.2, 2.12, 2.28: one set-up step owns the image and the container, started by `on` or in the background by a run that finds either missing (scenes 5 and 8).
- 2.7, 2.13: one image at a time, built from `origin/main`'s content; any other content runs on macOS (scene 8).
- 2.14: the Dockerfile pins everything it installs; the architecture difference is named (scene 9).
- 2.6: `test-container.js run` runs tests in this worktree's own image and is the command CI runs (scenes 8 and 9).
- 2.9, 2.15: one pool of slots as today, held through a host rerun (scenes 1 and 6).
- 2.4, 2.19: no `--host` hint in any run line (scenes 1 and 3).
- 2.5, 2.25: `off`, `on` without Docker, and the last runs with their reasons in `status` (scene 8).
- 2.16, 2.20: `report` owns the measure and the ratio; the log is trimmed; the break-even is one named constant (scenes 2 and 8).
- 2.21: fixed short fallback reasons, with the sandbox as its own reason (scene 5).
- 2.24: the order it arrives in (new scene 10).
- 2.27: what is replaced is named (scene 7 and the frame's fourth goal).
- 2.10 and 2.11 declined, 2.23 accepted as a risk: unchanged.

Revised for round 4, note by note:
- 3.1, 3.17, 3.23, 3.24: no break-even; every run of the suite goes to the container, and the failure line names the read-only checkout and the doc (scenes 2 and 3).
- 3.2: macOS-only tests are their own `macos` suite; a run of the `tests` suite never contains them (scene 4).
- 3.4, 3.8, 3.19: live output passed straight through, and a Docker liveness check in place of the 5-minute rule (scenes 1, 5 and 6).
- 3.5: which environment reaches the tests (scene 1).
- 3.7: what the long-lived container buys (introduction).
- 3.10, 3.18, 3.25: no side-by-side CI job; one pull request moves CI into the image (scene 10).
- 3.11: `run` has its own tag and throwaway container (scene 8).
- 3.12, 3.13: CI on ARM runners (scene 9); the set-up step records its outcome, stops retrying a failed build, and waits for runs inside the container; who cleans up inside it (scene 8).
- 3.14, 3.16, 3.22: the state folder and who writes it, saved reports, worktree and exit code in each log line, a rerun count in `report` (scene 8).
- 3.15: routing no longer reads the durations file (scenes 2 and 7).
- 3.21: one line in `CLAUDE.md` (scene 8).
- 3.26, 3.27: old worktrees, the baseline logged before `on`, and the decision after the two weeks (scenes 7, 8 and 10).
- 3.6 and 3.9 declined, 3.3 and 3.20 accepted as risks: unchanged, except that `status` rows carry the worktree.

Changed after round 4, the last round, note by note; no reader has read these changes:
- 4.1: a run whose files are all macOS-only happens on macOS (scene 4).
- 4.4, 4.11, 4.22: the scope file's whole-suite command gains `--host`, so a whole-suite run asked for by name stays a macOS run; decision 0032 is amended (scenes 7 and 10, and the frame's fourth goal).
- 4.2, 4.12, 4.14: one lock for `on`, `off` and the set-up step, a 10-minute limit on waiting for the container to empty, and a run inside that ends when its runner is gone (scenes 1 and 8).
- 4.3: each host run on a switched-on Mac prints and logs its reason (scene 7).
- 4.5, 4.17: the fallback phrases name what ends them, and `status` says what each needs (scenes 5 and 8).
- 4.6, 4.18: a short closing line on both sides; the read-only pointer only after a read-only error (scene 3).
- 4.8: why the mount is read-only (introduction).
- 4.13: monthly log files that are only appended to, and a baseline saved by `on` (scene 8).
- 4.15: the compared content includes `tools/test-container.js`; the state holds the mount path and a format version (scenes 5 and 8).
- 4.16: the Docker VM's CPUs and memory are recorded and shown (scene 8).
- 4.20: `status` shows 5 runs and 10 lines of a failed build (scene 8).
- 4.21, 4.25: `CLAUDE.md` gains no line; `on` and `off` run only from a terminal (scenes 8 and 10).
- 4.23: branches opened before steps 1 and 2 (scene 10).
- 4.24: the scope file's retry command and `CLAUDE.md`'s rerun sentence go through the runner (scenes 2 and 10).
- 4.26: the `macos` suite off macOS, and what a hand-typed `npm test` stops running (scenes 4 and 10).
- 4.7, 4.9 and 4.10 declined, 4.19 accepted as a risk: unchanged.
- Added without a note: a closing section on what a measurement of other projects' checks would need, which the frame's first non-goal promises.

## Perspectives
Status: done
- Round 1: notes-round-1.md — 12 serious, 17 minor
- Round 2: notes-round-2.md — 7 serious, 21 minor
- Round 3: notes-round-3.md — 7 serious, 20 minor
- Round 4: notes-round-4.md — 3 serious, 23 minor

## Approaches
Status: done

### A. One shared container, the checkout mounted read-only
One long-lived container that every run enters with `docker exec`; the tests read the worktree's own files through a read-only mount at the checkout's own path. This is what the storyboard shows. A run costs about 0.15 core-seconds more than on macOS before any test runs, so every run, short ones included, goes to the container (#6606).
Gives up: a writable checkout inside the container, so three test files are rewritten and a run that writes into the checkout stays on macOS. It takes on one container shared by every session, with a set-up step, a lock and the replacing of a container that has runs inside; most notes of rounds 3 and 4 landed there. Reading through the mount costs about 5% more CPU than a clone inside the VM (9.43 against 8.95 core-seconds for 50 files, #6606).

### B. A clone inside the VM, synced before each run
Each worktree has a clone on the container's own filesystem, and each run first sends the worktree's state into it as a thin pack through one `docker exec`. The tests get a writable checkout and read nothing through the mount, so no test file changes.
Gives up: short runs in the container. The sync costs 0.5-0.85 core-seconds per run (2 light files cost 0.84 against 0.36 on macOS, #6606), so the frame's fourth anti-goal brings the break-even rule back, and a rerun of one failing file happens on the other system than the run that failed. The verdict rests on the sync being exact; all 80 measured syncs matched, but the second anti-goal makes that the part that must never be wrong. Each worktree's clone costs 17.8 core-seconds to make and has to be cleaned up.

### C. A fresh container per run, the checkout mounted read-only
Each run starts its own container from the image (`docker run --rm --init`) and removes it when it ends. There is no long-lived container, so the set-up step, the lock, the replacing and the orphan handling shrink to building an image.
Gives up: short runs in the container. Starting a container costs 1.42 core-seconds before any test runs, against 0.17 for entering a running one (#6606), so the break-even rule comes back here too, with the same split between a run and its rerun. The checkout is read-only as in A.

Chosen: A — it is the only way where every run of the suite, short ones included, happens in the container and gives the same kind of verdict, and it tests the files on disk with no copy in between; B and C both bring back the break-even rule that was removed in round 3. Nothing in the frame or the storyboard changes, since the storyboard already shows A.

## Pre-mortem
Status: done

### 1. Routing quietly stopped routing, and for weeks most runs were macOS runs again with green verdicts
Likelihood: high — every fallback is silent by design and only `status` says what a reason needs; a build that failed once was never tried again; Docker itself is not restarted; any change to `tools/test-container.js` on main sent every open worktree to macOS; the old container served nobody during a rebuild
Disposition: changed — storyboard scene 5: a run goes to the container when its worktree's `tools/test-container/` holds what the routed image was built from, and the first run of the day that falls back for a reason only a person can clear posts one macOS notification; scene 8: the set-up step's code lives in `tools/test-container/` and `tools/test-container.js` is no longer compared, the old container keeps serving worktrees with the old content during a rebuild, and a failed build is tried again once a day

### 2. The measure passed and the Mac stayed saturated
Likelihood: high — the cost per test file reads the same whether 10% or 90% of test CPU was routed; the heaviest runs stay on macOS by design; sandboxed engine runs are not logged; the ratio came from a small sample on a loaded machine
Disposition: changed — the frame's Measure gains a second figure, the share of all logged local test CPU that ran in the container, with the total per day before and since; storyboard scene 8: `report` prints both, counts the engine's sandboxed test steps and their wall time from the engine's event log, and takes a ratio sample only while no other run is inside the container

### 3. The shared container's lifecycle misbehaved under real concurrency, and runs were paid for twice when the machine was busiest
Likelihood: medium — the liveness rule had no allowance for a host at load 20-105; a replacement after 10 minutes reruns what is still inside; the lock, the limit and the run that ends with its runner were changed after the last reader round
Disposition: changed — storyboard scene 6: a late answer from Docker counts, and a run moves only after two questions in a row go unanswered; the parts list marks the container's lifecycle as the high-risk part. The rest is an accepted risk: a run still inside the container when it is replaced, or when Docker kills it for memory, is rerun on macOS and paid for twice

### 4. The container's verdict was not CI's verdict
Likelihood: medium — CI proves the image on a fresh clone on a Linux runner; the Mac's case differs in a worktree under the main checkout read through a mount from the Mac's filesystem, with uncommitted files, and no step tested the whole suite that way
Disposition: changed — storyboard scenes 8 and 10: `on` runs the whole suite once in the container from the checkout it is called in, read through the mount, and switches routing on only when it passes

### 5. macOS-only regressions in ordinary tests piled up unseen and surfaced together at a release
Likelihood: medium — every test not marked macOS-only loses its routine macOS run, the refusing test only catches a test that skips itself off macOS, and the `macos` suite has no CI job
Disposition: accepted-risk — a macOS-only regression in an unmarked test is first seen at the next whole-suite run asked for by name, among every change merged since the last one (already accepted as 3.20). Changed beside it — storyboard scene 10, step 4: the maintainer switches routing on only once the post-merge macOS run in CI exists; that run stays a record of its own

### 6. CI was restructured for a local benefit before that benefit was measured
Likelihood: medium — CI moves in step 2 while the decision to keep routing comes at step 5; each shard built the image; the job moves to ARM runners only; nobody is named to keep the pins current
Disposition: changed — storyboard scene 9: the image is built once per workflow run and kept in the workflow's cache under the hash of `tools/test-container/`; scene 10, step 5: removing routing includes reverting the CI move. Two accepted risks: Linux on x86 has no CI run once the `test` job runs on ARM runners, and the Dockerfile's pins go stale until someone bumps them

## Builder check
Status: done

- The parts of the build, what each owns and the order they land in — answered in `storyboard.md` scene 10 and `## Parts` — by: conversation
- How many images and containers exist at once, and which rule matches a worktree to one — answered in `storyboard.md` scenes 5 and 8, and in `## Storyboard`'s first paragraph and Build notes (compared on disk; `tools/test-container.js` is not compared) — by: model
- The set-up step's mechanics: the lock, a run that finds it held, what a run inside is, the 10-minute limit, the run that ends with its runner, and the retry of a failed build — answered in `storyboard.md` scene 8 and `## Storyboard`'s Build notes — by: model
- What is mounted read-only and where, scratch files, the three rewritten test files, and how a run that writes into the checkout is recognised — answered in `storyboard.md`'s introduction and scenes 7 and 9, and `## Storyboard`'s Build notes — by: model
- The full routing and fallback table, the notification, the sandbox case, and what a moved run reruns — answered in `storyboard.md` scenes 5, 6 and 7, and `## Storyboard`'s Build notes — by: model
- The numbers of the Docker liveness check, and whether the progress line survives — answered in `storyboard.md` scene 6 and `## Storyboard`'s first paragraph and Build notes — by: model
- What the image contains — answered in `storyboard.md` scene 9, `evidence.md` and `## Storyboard`'s Build notes — by: model
- The command surface and formats of `tools/test-container.js` and the runner's lines — answered in `storyboard.md` scenes 1, 3 and 8, and `## Storyboard`'s Build notes (terminal rule, exit codes) — by: model
- How the Measure is computed — answered in `storyboard.md` scene 8 and `## Storyboard`'s Build notes (the ratio's method, the engine's events) — by: model
- The CI and host-run edits outside the new tool — answered in `storyboard.md` scenes 1, 2, 4, 7, 9 and 10, and `## Storyboard`'s Build notes — by: model

## Parts
Status: done

| # | Part | Size | Repository | Waits for | Issue |
|---|---|---|---|---|---|
| 1 | macOS-only tests as their own suite | size:medium | thn-inc/claude-tweaks | — | thn-inc/claude-tweaks#6643 |
| 2 | Checkout-writing tests use the temporary directory | size:low | thn-inc/claude-tweaks | — | thn-inc/claude-tweaks#6644 |
| 3 | The test image and CI inside it | size:high | thn-inc/claude-tweaks | Checkout-writing tests use the temporary directory | thn-inc/claude-tweaks#6645 |
| 4 | Container lifecycle on a Mac | size:high | thn-inc/claude-tweaks | The test image and CI inside it | thn-inc/claude-tweaks#6646 |
| 5 | The report for the measure | size:medium | thn-inc/claude-tweaks | Container lifecycle on a Mac | thn-inc/claude-tweaks#6647 |
| 6 | Local runs routed into the container | size:high | thn-inc/claude-tweaks | macOS-only tests as their own suite, Container lifecycle on a Mac | thn-inc/claude-tweaks#6648 |

What each part holds, by storyboard scene: part 1 is scene 4 and scene 10's step 1; part 2 is the three test files of scene 9; part 3 is `tools/test-container/`, `test-container.js run` and CI's `test` job (scenes 8 and 9, step 2); part 4 is `on`, `off`, the set-up step, `status` and the state folder (scene 8), and is the high-risk part; part 5 is `report`, the baseline and the saved reports (scene 8); part 6 is the runner's routing, its lines, the run log, `--host`, the scope file's two commands, decision 0032 and the doc (scenes 1, 2, 3, 5, 6, 7 and step 3). Steps 4 and 5 of scene 10 are the maintainer's, on #6606.

| Part | Other part | Kind | Blocks | Why | Needs |
|---|---|---|---|---|---|
| The test image and CI inside it | Checkout-writing tests use the temporary directory | code | yes | CI's run reads the checkout read-only, and these three test files fail there until they stop writing into it | — |
| Container lifecycle on a Mac | The test image and CI inside it | code | yes | It builds the routed image from `tools/test-container/` with the build code this part adds, and extends `tools/test-container.js` | — |
| The report for the measure | Container lifecycle on a Mac | code | yes | `on` runs the first report and saves the baseline, `status` shows when the next is due, and the report reads the state folder the lifecycle creates | — |
| Local runs routed into the container | Container lifecycle on a Mac | code | yes | The runner reads the state the lifecycle writes, starts its set-up step, and is proven end to end through `on` | — |
| Local runs routed into the container | macOS-only tests as their own suite | overlap | yes | Both change how `tools/run-tests.js` places the files of a run, and routing builds on the macOS-only rule | — |
| Local runs routed into the container | The test image and CI inside it | interface | no | — | Routing starts each run through the entry process the image part provides, which stops its process group when standard input closes, and changes nothing in `tools/test-container/` |
| Local runs routed into the container | The report for the measure | interface | no | — | Routing writes each run-log line exactly as storyboard scene 8 shows, because the report reads that shape; the part merged second adds its section to `docs/test-container.md` beside the other's |

Estimate: 6 parts — 1 size:low, 2 size:medium, 3 size:high. Tokens: not estimated — v6 records no per-size token use in its timing or model-profile data.
Longest chain: 4 parts — 1 size:low, 1 size:medium, 2 size:high: Checkout-writing tests use the temporary directory → The test image and CI inside it → Container lifecycle on a Mac → The report for the measure
Waves: 4 waves of 2, 1, 1, 2 parts

## Approval
Status: done
Approved: 2026-12-05 — digest sha256:128758850e6e92f9b6cdc74df51ed243c756d69d5dbe08a575a2aec978b8ddb7

## Filing
Status: done
Parent: thn-inc/claude-tweaks#6642
Blockers check: 7 rows checked, 3 flagged — kept
Part check: not run — readers used
Plan at specify: on

## Decisions

- 2026-12-04 — Frame confirmed as drafted, including the proposed Why now, Measure, non-goals, anti-goals and the goal that the container's image passes the whole suite first — by: maintainer
- 2026-12-04 — A run goes to the container only when that costs the machine less; a short run stays on the host — by: maintainer
- 2026-12-04 — storyboard form: example calls with their answers — by: maintainer
- 2026-12-04 — Round 1 storyboard confirmed: per-run estimate from the durations file, a committed list of macOS test files, `--host` for runs that check macOS itself, routing off until `up` has proven the image, host paths in the output — by: maintainer
- 2026-12-04 — round 1 notes: 1.10 declined, 1.26 accepted-risk, the other 27 changed (1.1-1.9, 1.11-1.25, 1.27-1.29) — by: maintainer
- 2026-12-04 — CI's test job runs the suite in the same image as the local container, replacing a local whole-suite proof; the frame's first goal, image goal and Measure are reworded to match — by: maintainer
- 2026-12-04 — A read-only mount of the checkout replaces the sync, after the measurement in #6606 — by: maintainer
- 2026-12-05 — Round 2 storyboard confirmed, including what no note asked for: container output printed when the run ends, a separate slot lane for container runs, signals reaching the container, a branch that edits the Dockerfile testing on macOS until it merges, images removed after 14 unused days, and the three checkout-writing test files moved to the temporary directory — by: maintainer
- 2026-12-05 — round 2 notes: 2.10 and 2.11 declined, 2.23 accepted-risk, the other 25 changed (2.1-2.9, 2.12-2.22, 2.24-2.28) — by: maintainer
- 2026-12-05 — A run happens on one side only: a selection with a `*.macos.test.js` file runs wholly on macOS, so a local `--full` stays on the host; the frame's fourth goal names the macOS coverage this gives up — by: maintainer
- 2026-12-05 — One pool of slots as today, reversing the separate container lane confirmed with the round 2 storyboard — by: maintainer
- 2026-12-05 — The engine's sandboxed test runs stay on macOS in this order; routing them is captured as its own record after filing — by: maintainer
- 2026-12-05 — Readers of round 2 and later are handed their brief as a file to read instead of as pasted text, because each brief is 14 KB; the brief is still the reader's only input — by: model
- 2026-12-05 — Round 3 storyboard confirmed, including `report` re-measuring the ratio on each run, `off` removing the container and its image, the run log keeping its newest 5,000 lines, and a week of passes on main before CI's `test` job switches to the image — by: maintainer
- 2026-12-05 — The conflict between the release's whole-suite `--host` run and #5838's plan to stop it is left open in this order; the storyboard is unchanged — by: maintainer
- 2026-12-05 — round 3 notes: 3.6 and 3.9 declined, 3.3 and 3.20 accepted-risk, the other 23 changed (3.1, 3.2, 3.4, 3.5, 3.7, 3.8, 3.10-3.19, 3.21-3.27) — by: maintainer
- 2026-12-05 — Every run of the suite goes to the container; there is no break-even. This reverses the 2026-12-04 decision that a short run stays on the host, after the measurement that a very small run costs about 0.15 core-seconds and 0.2 s more; the frame's first goal, fourth anti-goal and Measure are reworded to match — by: maintainer
- 2026-12-05 — macOS-only tests are their own `macos` suite in the verify scope, run on the host by `verify.js`; this replaces "a selection with a macOS file runs wholly on macOS" — by: maintainer
- 2026-12-05 — The container's output passes straight through, reversing the held output and progress lines confirmed with the round 3 storyboard — by: maintainer
- 2026-12-05 — CI's `test` job runs on ARM runners and moves into the image in one pull request, with no side-by-side week — by: maintainer
- 2026-12-05 — A post-merge macOS run in CI, a twin of `windows-regression.yml`, is captured as its own record after this order is filed — by: maintainer
- 2026-12-05 — Round 4 storyboard confirmed, including what no note asked for: the container runs Node 20 as CI does, `on` waits until the log holds a week of macOS runs and runs the first `report`, `verify.js` runs the `macos` suite on the host, and a run of the `tests` suite leaves out macOS-only files named on the command line — by: maintainer
- 2026-12-05 — round 4 notes: 4.7, 4.9 and 4.10 declined, 4.19 accepted-risk, the other 22 changed (4.1-4.6, 4.8, 4.11-4.18, 4.20-4.26) — by: maintainer
- 2026-12-05 — The scope file's whole-suite command for the `tests` suite gains `--host`, so every whole-suite run asked for by name through `verify.js` stays a macOS run at today's cost; the frame's fourth goal is reworded to match — by: maintainer
- 2026-12-05 — `on` and `off` run only from a terminal, and `CLAUDE.md` gains no line for the tool, reversing that part of 3.21 — by: maintainer
- 2026-12-05 — The set-up step and `off` wait at most 10 minutes for the container to empty, reversing the unlimited wait confirmed with the round 3 storyboard; the 10 minutes is the model's number — by: maintainer
- 2026-12-05 — continued past round 4 with open serious notes 4.1, 4.11, 4.22 — by: maintainer
- 2026-12-05 — approach A chosen, one shared container with the checkout mounted read-only, over a synced clone inside the VM (B) and a fresh container per run (C), because only A sends every run to the container and tests the files on disk — by: maintainer
- 2026-12-05 — pre-mortem: failures 1, 2, 3, 4 and 6 changed the design, failure 5 accepted with one change to step 4 — by: maintainer
- 2026-12-05 — The frame's Measure gains a second figure, the share of all logged local test CPU that ran in the container, with the total per day before and since — by: maintainer
- 2026-12-05 — The first run of the day that falls back for a reason only a person can clear posts one macOS notification; this narrows the risk accepted as 3.3 — by: maintainer
- 2026-12-05 — `on` runs the whole suite once in the container on that Mac and switches on only when it passes; this partly reverses the 2026-12-04 decision that CI's run replaces a local whole-suite proof — by: maintainer
- 2026-12-05 — The routing rule compares a worktree's `tools/test-container/` with the routed image, the set-up step's code lives in that directory, and `tools/test-container.js` is not compared; this corrects the change made for 4.15 — by: maintainer
- 2026-12-05 — accepted risk: a run still inside the container when it is replaced after 10 minutes, or when Docker kills it for memory, is rerun on macOS and paid for twice — by: maintainer
- 2026-12-05 — accepted risk: a macOS-only regression in a test not marked macOS-only is first seen at the next whole-suite run asked for by name, among every change merged since the last one — by: maintainer
- 2026-12-05 — accepted risk: Linux on x86 has no CI run once the `test` job runs on ARM runners — by: maintainer
- 2026-12-05 — accepted risk: the Dockerfile's pins go stale until someone bumps them — by: maintainer
- 2026-12-05 — builder check: `## Storyboard` names `storyboard.md` as the current design and the revision lists as history, with the four places where a later change replaced an earlier one — by: model
- 2026-12-05 — builder check: a worktree is matched with the routed image by the files of `tools/test-container/` on disk, and `state.json` keeps the content hash — by: model
- 2026-12-05 — builder check: the lock is `setup.lock` in the state folder, taken as the suite slot is; a run that finds it held starts nothing and runs on macOS — by: model
- 2026-12-05 — builder check: a run inside the container ends with its runner through the `docker exec`'s standard input closing; not yet tried, and the image part, which owns the entry process, proves it — by: model
- 2026-12-05 — builder check: the Docker check opens the socket with a 2-second limit, and a permission refusal reads as the sandbox reason; tried with the engine's Test-step harness before the routing part merges — by: model
- 2026-12-05 — builder check: the image is the official Node 20 Debian slim image with `procps`, `jq`, `gawk`, the `en_US.UTF-8` locale and CI's git version, a user that is not root, `--init`, `unless-stopped`, and no CPU or memory limit of its own — by: model
- 2026-12-05 — builder check: the notification uses `osascript`, with one marker file per reason and date; `on` and `off` need a terminal on both standard input and standard output; the tool exits 0, 1 or 2 — by: model
- 2026-12-05 — builder check: CI saves the image into the workflow's cache with `docker save`, and a shard that misses the cache builds it itself — by: model
- 2026-12-05 — builder check: the liveness question asks for the routed container's state, a moved run reruns every file, the misplaced-test check scans for a skip on the platform not being `darwin`, the kept-out environment variables are one named list, and decision 0032 gains one item — by: model
- 2026-12-05 — parts confirmed: six parts in four waves, with the container lifecycle and the routing as the high-risk parts, five blocking rows and two side-by-side interface rows; the chain of four was not loosened — by: maintainer
- 2026-12-05 — design approved: the frame, approach A, the six parts with their blockers and the estimate — by: maintainer
- 2026-12-05 — plan-at-specify turned on for this filing (was: file present, plan-at-specify absent, planning-decisions asked-classes) — by: maintainer
- 2026-12-05 — filing, overlap with open records: a macOS whole-suite check already exists in CI (#5881), which the evidence missed; part 1 also makes `macos-release-check.yml` run the `macos` suite, and the follow-up record becomes running that check after merges to main in place of a new workflow; the frame, the approach and the parts table are unchanged — by: maintainer
- 2026-12-05 — filing, overlap with #5753: part 6 leaves the scope file's retry command to #5753 and names it as related, with no blocker; this takes back that part of the change made for 4.24 — by: maintainer
- 2026-12-05 — filing, overlap with #4768: part 3's image holds zsh, and part 3 names #4768 as covered by it — by: maintainer
- 2026-12-05 — filing, file overlaps with other open records: the six parts are kept as approved, with no added blockers — by: maintainer
- 2026-12-05 — filing: the risk accepted as "Linux on x86 has no CI run" is narrower than recorded; `test-impact-map.yml` still runs the whole suite on x86 Ubuntu on every push to main, so x86 loses only the run before a merge — by: model
- 2026-12-05 — The storyboard gains a closing section on what a measurement of other projects' checks would need; no reader or maintainer note asked for its content — by: model
- 2026-12-05 — filing: the part check did not run, because the folder's 22 readers were used before filing; the blockers check ran (7 rows checked, 3 flagged) and the blockers were kept as approved — by: maintainer
- 2026-12-05 — filing: the risk flag `auth` on "Local runs routed into the container" was removed; the classifier matched the words "a permission refusal" on Docker's socket — by: maintainer
- 2026-12-05 — filing: the filing's red-team pass left 21 open questions on the six parts and cleared `ready`; each was answered in its part's body from the storyboard and these decisions, no part's name, size or blocker changed, and `ready` was restored — by: model
- 2026-12-05 — filing, red-team: the entry process's last standard-error line, `ct-test-entry: {"cpu_s":n,"exit":n}`, is how a caller knows a container run ended by itself and where its CPU comes from, since `docker exec` carries no other channel; a run with neither that line nor a reporter `ℹ fail` line ended without a verdict — by: model
- 2026-12-05 — filing, red-team: the routing decision is a total order of eleven rules, first match wins, written in the routing part — by: model
- 2026-12-05 — filing, red-team: `report` prints a `sample` line, the same 40 files run on macOS and in the container, as the like-for-like comparison; the ratio is the median of 3 sample runs — by: model
- 2026-12-05 — filing, red-team: the image's git is built from the upstream source at the version a current ARM runner has, read at the image part's first task; `run` refuses a checkout outside the main checkout and sweeps images a killed `run` left — by: model
- 2026-12-05 — filing, red-team: `on` run while routing is on changes nothing; the switch-on day is `routing.since` in `state.json`; every write of `state.json` happens under `setup.lock` as a rename; with no `origin/main` ref `on` and `setup` change nothing — by: model
- 2026-12-05 — filing, red-team: a macOS-only test is one of five listed forms, used by both the sweep and the refusing test; off macOS the `macos` check passes with nothing run — by: model
- 2026-12-05 — filing, red-team: the checkout-writing part may add the smallest seam to code a test drives when the test alone cannot redirect a write — by: model
- 2026-12-05 — filed: parent thn-inc/claude-tweaks#6642 with the parts #6643, #6644, #6645, #6646, #6647 and #6648, linked with the five approved blockers — by: model
- 2026-12-05 — #6606, the record the order was designed from, is closed as superseded by #6642 and its parts; the design folder goes to main through a pull request — by: maintainer
- 2026-12-05 — plan-at-specify restored after filing — by: model
- 2026-12-05 — The parts are planned after the design folder is on main, under the `plan-at-specify: on` resolution taken at filing, because the planners read a checkout of main and the parts cite the storyboard; #6644 takes the pipeline's plan-less lane and is not planned — by: model
- 2026-12-05 — correction after filing, found while planning #6648: the engine's Seatbelt sandbox moves `HOME` and denies reads of the account's home (`plugin/bin/lib/engine/sandbox.js`), so a sandboxed engine test step cannot read the state file and never prints the sandbox reason; it runs on macOS as on a Mac never switched on. The sandbox reason stays for sandboxes that can read the state file, and the routing part proves it with a state file planted where the moved `HOME` leads. Scene 5 is corrected; #6648 and #6652 carry the same text — by: model, the correction approved by the maintainer
