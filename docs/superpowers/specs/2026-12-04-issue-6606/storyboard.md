# Storyboard — test runs in a Linux container on the developer Mac

Example calls with their answers. Nobody types a new command to run tests: `npm test`, `node tools/run-tests.js …` and `verify.js` are called exactly as today. Once a Mac is switched on, every run of the test suite happens in a Linux container, and a run happens on one side only. One new tool, `tools/test-container.js`, switches the container on for a machine, reports on it, and runs tests in an image directly.

Nothing is copied into the container. It mounts the repository's main checkout, with the worktrees under it, read-only at the same path the files have on the Mac. The tests' temporary files stay inside the container. The mount is read-only so that a run in the container cannot write Linux-made files into the checkout or into a sibling worktree, and so that no test's writes cross the mount, where each would cost macOS file work.

There is one long-lived container, and each run enters it with `docker exec`. Starting a container per run costs 1.42 core-seconds before any test runs, against 0.17 for entering a running one (#6606).

Numbers in the examples are illustrative; the measured ones are in #6606.

## 1. A run goes to the container

```
$ npm test
run-tests.js: impact-selected 60 of 1559 test files for changes since 574219bd5 — `npm test -- --full` runs the whole suite here; CI runs it on every PR
run-tests.js: running in the Linux test container
✔ accept: park prose names the three outcomes (1.2ms)
…the same `node --test` output a host run prints, as the tests finish…
ℹ tests 1310
ℹ pass 1310
ℹ fail 0
$ echo $?
0
```

- The run reads the worktree's own files through the mount, so what is tested is what is on disk: committed, staged, unstaged and untracked files, with deleted files gone.
- The output is the container's own, passed straight through as the tests finish, as a host run's is.
- The runner takes its slot exactly as today, before the run starts, and keeps it until the run is over. There is one pool of slots, the one host runs use now.
- A signal to the runner (Ctrl-C, SIGTERM) stops the run inside the container too, and the runner exits with the code it gives today. A run inside the container also ends when its runner on the Mac is gone, however the runner died: it watches the connection the runner holds open.
- Environment variables set around the call reach the tests, except the ones that name places on the Mac (`PATH`, `HOME`, `TMPDIR` and the like). The person's git configuration and credentials do not reach them, as in CI.
- Concurrency follows today's rule, counted on the container's cores.

## 2. A short run goes there too

```
$ node tools/run-tests.js tests/lib.test.js tests/policy-keys.test.js
run-tests.js: running in the Linux test container
✔ deps: has() finds a binary on PATH (0.8ms)
…
```

There is no size rule. A very small run costs about 0.15 core-seconds and 0.2 s more in the container than on macOS (#6606). In return, rerunning one failing file through the runner runs it where it failed, and every run of the suite gives the same kind of verdict.

`verify.js`'s retry of a failing file is the exception for now. It runs the retry command in `.claude-tweaks/verify-scope.json`, `node --test {file}`, directly and so on macOS, and only for files on the scope's flaky list. Routing that retry through the runner is #5753's, which also covers a base checkout whose runner takes no file arguments; this order does not change the retry command. The sentence in `CLAUDE.md` about rerunning a file in isolation names the runner. A single file run with `node --test` directly is still allowed, as it is today, and is a macOS run.

## 3. A failing test: same output, and the last line says where it ran

```
$ node tools/run-tests.js --files-from /tmp/affected.txt
run-tests.js: running in the Linux test container
✖ resolveSlots: a non-numeric value falls back to 1 (2.1ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  2 !== 1
      at TestContext.<anonymous> (/Users/dev/claude-tweaks/.claude/worktrees/fix-slots/tests/bin-lib/suite-slot.test.js:88:10)
ℹ tests 412
ℹ pass 411
ℹ fail 1
run-tests.js: 1 test failed in the Linux test container, the image CI tests in
$ echo $?
1
```

The exit code and the reporter output are the ones a host run gives, and the paths name the worktree's own files because the container sees them at the same paths. The closing line says where the run happened and names no command. A failing run that happened on macOS on a switched-on Mac closes the same way, with its reason:

```
run-tests.js: 1 test failed on macOS — Docker is not running
```

A test that writes into the checkout fails in the container with a read-only error. Only when the output holds such an error, one more line follows:

```
run-tests.js: a test wrote into the checkout, which is read-only in the container (docs/test-container.md)
```

`--host` (scene 7) is described in `node tools/run-tests.js --help` and in `docs/test-container.md`.

## 4. macOS-only tests are their own suite

A test that only makes sense on macOS lives in a file named `*.macos.test.js`. Those files form a suite of their own, `macos`, declared in `.claude-tweaks/verify-scope.json` beside `tests` and `journeys`. It holds about ten tests today.

```
$ npm run test:macos
run-tests.js: running on macOS — macOS-only files (4)
✔ the Seatbelt profile refuses a write outside the item folder (41ms)
…
ℹ tests 10
ℹ pass 10
ℹ fail 0
```

- A run whose files are all macOS-only happens on macOS. `npm run test:macos` names all of them; naming one file runs that one:

```
$ node tools/run-tests.js tests/bin-lib/engine/worker.macos.test.js
run-tests.js: running on macOS — macOS-only files (1)
```

- `verify.js` runs the `macos` suite as its own check with its own verdict. The suite has no CI job, so `verify.js` runs it on this machine in every verify that selects it, the way it runs `journeys`.
- A run of the `tests` suite never contains a macOS-only file, so no run is ever split between the two sides. When a selection, a list or `--full` would hold macOS-only files beside others, the runner leaves them out and says so:

```
run-tests.js: left out 1 macOS-only file — `npm run test:macos` runs the macos suite
```

- A plain `npm test` already names suites it selected but does not run itself; `macos` appears in that line as `journeys` does today. So a hand-typed `npm test` no longer runs a macOS-only test; `verify.js` and `npm run test:macos` do.
- On a machine that is not a Mac the suite has nothing to run: its command prints `run-tests.js: the macos suite runs only on macOS — nothing to run` and exits 0. CI's Linux run does not run it.
- The macOS release check in CI (`.github/workflows/macos-release-check.yml`, #5881) runs the whole suite on a macOS runner against a commit on request. It runs the `macos` suite beside `--full`, so the macOS-only tests keep that run.

There is no list to keep. A test in the suite refuses a macOS-only test written anywhere else:

```
✖ a test that skips itself off macOS lives in a *.macos.test.js file (3.4ms)
  tests/bin-lib/engine/worker.test.js:1648 skips off macOS — move it to tests/bin-lib/engine/worker.macos.test.js
```

## 5. The container cannot be used: the run happens on the host (the failing case)

```
$ npm test
run-tests.js: impact-selected 60 of 1559 test files for changes since 574219bd5 — …
run-tests.js: running on macOS — Docker is not running
…the same output, from the host…
$ echo $?
0
```

The reason is one of a fixed set of short phrases, never Docker's own error text:

```
run-tests.js: running on macOS — Docker is not running
run-tests.js: running on macOS — Docker is out of reach from this sandbox
run-tests.js: running on macOS — the test container is being set up
run-tests.js: running on macOS — main's test image did not build
run-tests.js: running on macOS — this worktree is behind main's test image, until it merges main
run-tests.js: running on macOS — this worktree changes the test image (`test-container.js run` tests in it)
```

- Each of these is an ordinary run whose verdict counts, and none asks anything of the session that reads it. What each reason needs, and from whom, is in `status` (scene 8).
- The second is what a run prints when it can read this Mac's state file but Docker's socket refuses it, as inside a sandbox that hides the socket. Corrected on 2026-12-05, after planning #6648: the engine's own Seatbelt sandbox is not such a case. It moves `HOME` and denies reads of the account's home, so a sandboxed engine test step never finds the state file. It runs on macOS with no line and no log line, as on a Mac never switched on; the engine's own event log counts those runs and their durations.
- A run goes to the container when its worktree's `tools/test-container/` holds what the routed image was built from.
- The third appears when the worktree holds what `origin/main` holds, and the routed image is missing or built from older content, or the container is missing: the runner starts the one shared set-up step in the background (scene 8) and goes on without waiting for it.
- The last two are a worktree whose `tools/test-container/` matches neither the routed image nor `origin/main`. One that holds what its merge base with `origin/main` holds is behind; one that differs from its merge base too changes the image.
- Two of the reasons can only be cleared by a person: `Docker is not running` and `main's test image did not build`. For each, the first run of the day that falls back posts one macOS notification naming the reason and `test-container.js status`. It reaches the person at the Mac and adds nothing to any session's output.
- The runner asks Docker once, with a call that costs 0.04 s, before it sends a run. It never waits for Docker and never refuses a run.

## 6. Docker dies during a run: the same files run on the host

```
$ npm test
run-tests.js: running in the Linux test container
✔ accept: park prose names the three outcomes (1.2ms)
✔ accept: the packet names the record (0.9ms)
run-tests.js: the container run ended without a verdict (docker exec exited 137); what it printed above does not count — running the same 60 files on macOS
✔ accept: park prose names the three outcomes (4.0ms)
…
ℹ tests 1310
ℹ pass 1310
ℹ fail 0
$ echo $?
0
```

- A container run counts only when it ends with a test summary. A run that died has none, so the output holds one summary, the host run's, and the exit code is the host run's.
- While a run is in the container, the runner asks Docker every 30 seconds whether it still answers, and waits up to 60 seconds for each answer. A late answer counts as an answer, so a loaded Mac does not look like a dead Docker. Only when two questions in a row go unanswered does the runner stop the run and handle it the same way:

```
run-tests.js: Docker stopped answering; what the container run printed above does not count — running the same 60 files on macOS
```

- A test that hangs is not a stalled container: Docker still answers, so the run is left as it is, exactly as a hanging test is on the host today.
- The host rerun keeps the slot the run already holds, so a Docker crash does not start a crowd of host runs at once.

## 7. Runs that stay on the host

```
$ node tools/run-tests.js --full --host
run-tests.js: running on macOS — `--host` was given
```

- `--host`: for a run that exists to check macOS itself. The whole-suite command for the `tests` suite in `.claude-tweaks/verify-scope.json` becomes `node tools/run-tests.js --full --host`. So every whole-suite run asked for by name through `verify.js` stays a macOS run, as it is today: the release's run before the version bump, `/claude-tweaks:test full`, and dispatch's close-out verify. `verify.js` runs the `macos` suite beside it. `docs/decisions/0032-whole-suite-runs-in-ci-local-runs-on-request.md` is amended to say so. A hand-typed `npm test -- --full` goes to the container.
- A run of macOS-only files (scene 4): `running on macOS — macOS-only files (4)`.
- A run that writes into the checkout, one with a reporter destination or `--record-durations`: `running on macOS — this run writes into the checkout`. The container's view of the checkout is read-only. Recording durations therefore stays a host run, as it is today.
- A run from a checkout outside the mounted repository, such as a scratch clone elsewhere on disk: `running on macOS — this checkout is outside the mounted repository`.
- A run nested inside another test run. It prints no line, because tests read its output.
- A run from a worktree whose `tools/run-tests.js` predates routing. It prints no line, because it is the old code. A worktree gets routing when it merges main.

So on a switched-on Mac a run of the suite with no line about where it ran is a nested run or a run from an old worktree. Each reason is also written to the run log.

What this replaces: today every local run is a macOS run of whatever it selects. Once routing is on, a run of the `tests` suite is a Linux run, as CI's is. macOS is still exercised by the `macos` suite and by `--host` runs. A regression that shows only on macOS, in a test not marked macOS-only, is first seen at the next whole-suite run on macOS: one asked for by name on a Mac, which for most changes is the release's, or the macOS release check in CI, which runs against a commit on request (#5881).

## 8. The one new tool: `tools/test-container.js`

Switching routing on, once per machine, by a person at a terminal:

```
$ node tools/test-container.js on
image      built from tools/test-container/ as on origin/main (3f2a91c), 2 min 10 s
container  ct-tests started, /Users/dev/claude-tweaks mounted read-only
docker     8 CPUs and 25 GB for the VM
proof      the whole suite passed in the container, read through the mount, 8 min 50 s
baseline   340 runs on macOS over 9 days, 0.52 core-seconds per test file, saved
report     ratio 1.68, saved (the next one is due 2026-12-23)
this Mac now runs its test suite in the Linux test container
```

Before it switches routing on, `on` runs the whole suite once in the container from the checkout it is called in, read through the mount. CI proves the image on a fresh clone on a Linux runner; this run proves it on this Mac's files. `on` switches routing on only when it passes:

```
$ node tools/test-container.js on        # a test fails in the container on this Mac
…the failing tests, as a run prints them…
test-container.js: 3 tests failed in the container on this Mac — nothing changed
```

```
$ node tools/test-container.js on        # Docker is not running
test-container.js: Docker is not running — nothing changed

$ node tools/test-container.js on        # on a Linux or Windows machine
test-container.js: the container saves CPU only on macOS — nothing changed

$ node tools/test-container.js off       # called by a session, not from a terminal
test-container.js: `on` and `off` change every session's runs on this Mac, so only a person at a terminal runs them — nothing changed

$ node tools/test-container.js off
waiting for 1 run inside the container (engine-answers) … done
this Mac runs every test on macOS again; the container and its image are removed
```

A machine where `on` was never run sees no change and no new line. `docs/test-container.md` describes the tool, and the command reference in `docs/plugin-structure.md` lists it. `CLAUDE.md` gains no line.

What the tool keeps lives in `~/.claude-tweaks/test-container/`:

- `state.json`: the format version, whether routing is on and since when, the mounted repository's path, the routed image, the Docker VM's CPUs and memory as `on` found them, and the last set-up attempt with its result.
- `runs-2026-12.jsonl`: the run log, one file per month.
- `reports.jsonl`: the baseline `on` saved and every report.
- `setup.log`: the whole output of the last image build.

Only `test-container.js` writes `state.json`; a run only reads it. A run that finds a newer format version than it knows runs on macOS as a worktree behind main does.

After `on`, nobody runs a command to keep it working:

- There is one routed image at a time. It is built from the content `tools/test-container/` has on `origin/main`, as last fetched. That directory holds the Dockerfile and the set-up step's own code, so the image's content and the code that builds it are one compared thing.
- One set-up step owns building the routed image and starting the container. It is `test-container.js setup`: `on` runs it in the foreground, and a run whose worktree holds `origin/main`'s content and finds the image missing, the container missing, or the image built from older content starts the same command in the background and itself runs on macOS (scene 5).
- Only a worktree whose `tools/test-container/` matches `origin/main`'s starts the step, so the step always runs main's code. `tools/test-container.js` itself, with `status` and `report`, is not part of the compared content, so a fix to it moves no run to macOS.
- `on`, `off` and the step take one lock, shared by every session. Under the lock the step checks again that routing is on, and does nothing when it is off. `off` stops a build that is under way.
- The step builds the image while the old container keeps serving the worktrees that still hold the old content. Then it waits until no run is inside the container, at most 10 minutes, and replaces it. A run still inside after that ends without a verdict and is rerun on macOS (scene 6). `off` waits the same way. Whether a run is inside is read from the container's own process list; nothing on the Mac keeps count.
- The step records how it ended. A content whose build failed is tried again once a day, by the first run that finds the last attempt more than 24 hours old, and at once when `on` is run again or `origin/main`'s content changes. Until it builds, runs print `main's test image did not build`.
- Docker restarts the container after a Docker or machine restart.
- Inside the container each run uses its own temporary directory, removes it when it ends, and sweeps what dead runs left, as the host runner does today. The runner stops the whole process tree of a run it stops, and the container's init process reaps what is orphaned.

```
$ node tools/test-container.js status
routing    on since 2026-12-09
image      3f2a91c, tools/test-container/ as on origin/main — container running
docker     8 CPUs and 25 GB for the VM, as when routing was switched on
set-up     last run 2026-12-09 09:02, built and started
report     next one due 2026-12-23: node tools/test-container.js report
last runs  09:31  container  fix-slots       60 files  exit 0
           09:20  macos      fix-slots       60 files  exit 0  Docker is not running
           09:15  container  engine-answers   2 files  exit 1
           09:14  container  engine-answers  60 files  exit 1
           09:02  macos      fix-slots        4 files  exit 0  macOS-only files
14 days    498 in the container, 83% of the logged test CPU; 54 on macOS (macOS-only files 31, --host 12, Docker not running 9, no verdict 2)
```

`status` shows the last 5 runs. After a failed build it shows the last 10 lines of the build's output and the path of `setup.log`. Beside a reason that needs someone, it says what and who: `Docker is not running — start Docker Desktop`, `main's test image did not build — fix tools/test-container/ on main, or run on again`, and, while the step waits, the worktrees whose runs are still inside.

Each run appends one line to the month's log:

```
{"at":"2026-12-10T09:14:03Z","worktree":"engine-answers","side":"container","image":"3f2a91c","files":60,"wall_s":6.1,"cpu_s":8.4,"exit":1}
{"at":"2026-12-10T09:20:11Z","worktree":"fix-slots","side":"macos","files":60,"wall_s":27.9,"cpu_s":25.1,"exit":0,"why":"Docker is not running"}
```

- `cpu_s` is the CPU of the run's own processes: read inside the VM for a container run, on the host for a macOS run.
- The runner logs every run from the day the routing code arrives, before any machine is switched on. Those macOS runs are the baseline the measure compares with. `on` works the baseline figure out from them and saves it to `reports.jsonl`, so it does not depend on how long the log is kept.
- The log is only ever appended to. The first run of a new month deletes log files older than three months, whole; nothing rewrites a log file.
- A run that cannot write the log, such as one inside the sandbox, skips the line and is otherwise unaffected. `report`'s own sample runs and `test-container.js run` write no line.

The frame's measure is one command, so nobody reads the log by hand:

```
$ node tools/test-container.js report
ratio      1.68 host CPU seconds per VM CPU second (measured now: 40 sample files, 3 runs)
docker     8 CPUs and 25 GB for the VM, as when routing was switched on
sample     40 files: 20.7 core-seconds on macOS, 8.9 in the container at host cost
before on  340 runs on macOS, 0.52 core-seconds per test file
since on   498 runs in the container, 0.11 core-seconds per test file (0.065 in the VM × 1.68)
share      83% of the logged test CPU since on ran in the container (41,200 of 49,600 host core-seconds)
per day    5,900 host core-seconds of test runs a day before on, 3,540 since
engine     212 sandboxed test steps ran on macOS, 9 h 40 min in all (from the engine's event log; not in the figures above)
reruns     a failing run was followed by another run of the same worktree within 10 minutes 61 times before, 58 times since
saved to ~/.claude-tweaks/test-container/reports.jsonl
```

`report` measures the host-to-VM ratio itself, by #6606's method on a fixed sample, and saves each result. It takes a sample only while no other run is inside the container, since another run's CPU would be counted into the ratio, and tries again when one came in. When the container was never quiet it says so and uses the last ratio it saved. It reads the Docker VM's CPUs and memory and says when they differ from what `on` recorded, since a changed VM changes the ratio. `on` runs the first report; `status` says when the second is due.

The `sample` line is the like-for-like comparison: the same 40 files, run on macOS and in the container. `before on` and `since on` compare different mixes of test files, and the ratio from 40 files is applied to every container run as an estimate.

The `share` and `per day` lines are the frame's second figure: how much of the machine's test CPU moved, which the cost per file alone does not show. The `engine` line counts the engine's sandboxed test steps and their wall time from the `finished` events in `~/.claude-tweaks/engine/events.jsonl`; those runs stay on macOS and are not in the run log.

Running tests in an image directly:

```
$ node tools/test-container.js run tests/statusline.test.js
image      built from this worktree's tools/test-container/ (8b1d004), 2 min 4 s
✔ commonDirFromFs: a FIFO at .git returns null promptly (12ms)
…
image      8b1d004 removed
```

`run` builds an image from this worktree's own `tools/test-container/`, whatever `origin/main` holds, and runs the given files (or `--full`) in it with the checkout read-only. It uses a tag and a throwaway container of its own, never the routed image or the routed container, and removes its image when it ends; Docker's build cache keeps the next build quick. On a Mac it takes a slot like any run. It is how someone changing the image tests it before pushing, and it is the command CI runs.

## 9. CI tests in the same image, on the same architecture

```
# .github/workflows/test.yml, each shard, on an ARM runner (ubuntu-24.04-arm)
node tools/test-container.js run -- --shard 2/4
```

- CI's `test` job runs the suite through the same command, in an image built from the same files, with the checkout read-only as it is locally.
- The job runs on ARM runners, the architecture of the Mac's container, so CI builds and tests what the Mac builds. Linux on x86 then has no run before a merge; `test-impact-map.yml` still runs the whole suite on x86 Ubuntu on every push to main.
- The image holds zsh, so the zsh-only regression cases run in CI instead of skipping, which is what #4768 asks for.
- The image is built once per workflow run, by a job the shards wait for, and is kept in the workflow's cache under the hash of `tools/test-container/`. A run that does not change the image builds nothing, and no shard builds its own.
- A pull request that changes `tools/test-container/` is tested in the image it builds. That content reaches main only when the whole suite passes in its image, and a test that cannot pass in the image cannot merge.
- The Dockerfile pins everything it installs: the base image by digest, packages by snapshot date, Node and git by exact version and checksum. Node is the version CI tests on today (20), so a container run also uses CI's Node, not the Mac's.

The three test files that write into the checkout today (`tests/run-tests-exclude.test.js`, `tests/bin-lib/wrap-up/engine-verify.test.js`, `tests/bin-lib/exit-code-conformance.test.js`) write to the temporary directory instead.

## 10. The order it arrives in

1. The macOS-only tests move into `*.macos.test.js` files, with the `macos` suite, `npm run test:macos` and the test that refuses a misplaced one. The three checkout-writing test files move to the temporary directory. From this step a hand-typed `npm test` names the `macos` suite instead of running its tests, and `macos-release-check.yml` runs the `macos` suite beside the whole suite.
2. `tools/test-container/` and `test-container.js run` arrive, and CI's `test` job moves into the image on ARM runners, in one pull request. Its own CI run is the proof that the whole suite passes there. Going back is reverting that pull request.
3. The routing in `tools/run-tests.js`, with `on`, `off`, `status`, `report` and the doc, arrives. In the same pull request the scope file's whole-suite command gains `--host`, decision 0032 is amended, and `CLAUDE.md`'s sentence about rerunning a file names the runner. The scope file's retry command is left to #5753. Nothing is routed on any machine; the runner starts logging runs, all on macOS.
4. Once the log holds a week of macOS runs, and the macOS release check also runs after merges to main, the maintainer runs `on` from a terminal on their Mac. `on` proves the suite in the container on that Mac first (scene 8). That day starts the two-week measure. The check itself exists since #5881; running it after merges is a record of its own, captured when this order is filed.
5. Two weeks later the maintainer runs `report` and records the outcome on the order's parent record, #6642 (the measurements are on #6606, which the order was designed from): keep routing and announce it for other Macs, change it, or switch it off and remove it. Removing it includes reverting step 2's move of CI into the image.

A branch opened before step 1 or step 2 merged can hold a test that the new rules refuse and still show a green check from before. Such a branch merges main and passes CI again before it merges. One that does not shows as a red `test` job on main and is fixed there.

## Not in this order: other projects' checks

Other projects' checks, such as dispatch's vitest suites, are not routed and not measured here. A measurement of one of them would need:

- The check's own command run on macOS and in a Linux container holding that project's toolchain, on the same commit, several times each, with host-side CPU and wall time taken by #6606's method. CPU read inside the VM understates the host's cost.
- The number of processes the check starts and of files it creates, renames and removes per run. The gain measured here comes from those, and a runner that works in threads may start few.
- The project's dependencies installed for Linux inside the container, since native modules differ between the two systems, and the cost of reading a dependency tree through the mount.
- The share of the machine's load that project's checks cause, so that a gain per run can be read as a gain for the machine.
