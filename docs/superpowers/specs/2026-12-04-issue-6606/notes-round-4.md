# Perspective notes — round 4
Status: done

## 4.1 — user — serious
> NOTE: serious
> WHERE: Storyboard scene 4 (the runner leaves a named macOS-only file out), against scene 2's promise that rerunning one failing file runs it where it failed
> NOTE-TEXT: When someone names only a macOS-only file, for example `node tools/run-tests.js tests/bin-lib/engine/worker.macos.test.js` after editing it, the runner leaves it out and nothing is left to run. The storyboard shows neither what that run prints after the "left out" line nor its exit code. It also shows no way to run one macOS-only file, only the whole suite through `npm run test:macos`.
> WHY: The person or agent who reruns the one file they changed gets a run of zero tests with an undefined verdict. If that verdict is exit 0, they take it as green for tests that CI and a plain `npm test` do not run either.
Outcome: changed — storyboard scene 4: a run whose files are all macOS-only happens on macOS, so naming one macOS-only file runs it; `npm run test:macos` names all of them; only a list that mixes them with other files leaves them out

## 4.2 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 8 (the set-up step "waits until no run is inside the container"; `off` prints "waiting for 1 run inside the container") together with scene 6 (a hanging test is left as it is)
> NOTE-TEXT: One hung run inside the container keeps the set-up step and `off` waiting with no end. Meanwhile every run on the Mac prints "the test container is being set up" and runs on macOS. Neither that line nor the `status` example names the run being waited for or what to do about it.
> WHY: The person sees "being set up" for hours or days and `off` never returns. They have to work out for themselves that an abandoned run in some other session is the cause.
Outcome: changed — storyboard scene 8: the set-up step and `off` wait at most 10 minutes for the container to be empty and then replace it, and a run still inside reruns on macOS by scene 6's rule; whether a run is inside is read from the container's own process list; `off` and `status` name the worktrees waited on; a run inside the container ends when its runner on the Mac is gone (scene 1)

## 4.3 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 7 ("Apart from `--host`, these print no line") against scene 8's "this Mac now runs its test suite in the Linux test container"
> NOTE-TEXT: On a switched-on Mac, a run from a scratch clone outside the mount, a nested run, or a run with a reporter destination goes to macOS with no line. Every other host run in scenes 5 and 7 states its reason. So an absent line can mean never switched on, an old worktree, or one of these silent cases, and the reader must know that.
> WHY: Someone told the Mac is switched on reads a silent green from a scratch clone as the Linux verdict CI gives. The `status` and `runs.jsonl` examples show no reason for these runs either.
Outcome: changed — storyboard scene 7: on a switched-on Mac each host run prints its reason (`macOS-only files`, `this run writes into the checkout`, `this checkout is outside the mounted repository`) and writes it to the run log; only a nested run and a run from a worktree older than routing print no line, and the scene says so

## 4.4 — user — minor
> NOTE: minor
> WHERE: Goal 4 and scene 7 ("the release's whole-suite `--host` run is the macOS check") against scene 4 ("A run of the `tests` suite never contains a macOS-only file")
> NOTE-TEXT: `node tools/run-tests.js --full --host` is called the whole-suite macOS check, yet by scene 4 it holds no macOS-only file. The "left out" line is promised only for a selection or a list, not for `--full`. No scene tells the releaser to also run `npm run test:macos`.
> WHY: The person cutting a release believes the whole suite ran on macOS while the roughly ten tests that exist only for macOS did not run.
Outcome: changed — the frame's fourth goal and storyboard scenes 7 and 10: the scope file's whole-suite command for the `tests` suite gains `--host` in step 3, so every whole-suite run asked for by name through `verify.js` (the release's, `/claude-tweaks:test full`, dispatch's close-out verify) stays a macOS run, with the `macos` suite run beside it; decision 0032 is amended in the same pull request; a hand-typed `npm test -- --full` goes to the container, and `--full` prints the left-out line (scene 4)

## 4.5 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 5, the fixed fallback phrases ("this worktree's tools/test-container/ differs from origin/main's", "Docker is not running")
> NOTE-TEXT: The fallback lines give a reason but no next step. "Differs from origin/main's" does not say to merge main, or to use `test-container.js run` if the image is being changed on purpose. "Docker is not running" is one line at the top of long output, usually read by an agent that cannot start Docker.
> WHY: After an image change lands, every open worktree silently stays on macOS until someone guesses the remedy. A Mac whose Docker never came back loses the whole saving, and the maintainer only learns that by running `status`.
Outcome: changed — storyboard scene 5: `differs from origin/main's` is split into `this worktree is behind main's test image, until it merges main` and `this worktree changes the test image`, each naming what ends it; the doc pointer leaves the build-failure line; the scene says none of the lines asks anything of the session; `status` says what each reason needs and from whom (scene 8)

## 4.6 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 3, the closing line "1 test failed in the Linux test container, in the image CI tests in; the checkout is read-only there (docs/test-container.md)"
> NOTE-TEXT: The closing line mentions the read-only checkout on every failure, including the example's plain assertion failure (`2 !== 1`), which has nothing to do with it. No scene shows a closing line for a failing run that fell back to macOS, so where a failed run happened is known only from a line far above the summary.
> WHY: A reader, especially an agent, chases a read-only cause for an ordinary failure. Someone reading only the end of a long failing run on the host cannot tell which side produced it.
Outcome: changed — storyboard scene 3: the closing line is short and says only where the run happened, on both sides (`1 test failed on macOS — Docker is not running` for a fallback run); the read-only pointer and the doc are named in one extra line only when the output holds a read-only error

## 4.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8, "After `on`, nobody runs a command to keep it working" (the background set-up step), with scene 5's phrases "the test container is being set up" and "the test image did not build"
> NOTE-TEXT: No goal asks for the image to rebuild itself. The smallest version has `on` build the image and start the container, and a run that finds either missing or older than `origin/main` runs on macOS and says to run `on` again. That drops the background step a run starts, the lock shared by every session, the wait-then-replace of a container in use, and the remembered failed build with its retry rule.
> WHY: Step 3 builds the hardest lifecycle code before step 5 decides whether routing is kept at all. Dropping it loses one thing: after a change to `tools/test-container/` on main, runs on that Mac stay on macOS until someone reruns `on`, and agents may not act on that line, which would thin the container sample during the two-week window.
Outcome: declined — the same proposal as 3.6: without the background set-up the saving ends silently after each image change until someone reruns `on`, and `on` is a person's command (4.25); the step keeps its lock, its recorded outcome and a 10-minute limit on its wait

## 4.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard intro "mounts the repository's main checkout ... read-only", with scene 3's closing line, scene 7's reporter-destination and `--record-durations` exception, scene 9's read-only CI checkout and the three rewritten test files
> NOTE-TEXT: The goals ask only that the container tests the worktree's current state; none asks for a read-only checkout. A plain mount would drop the three test-file rewrites, the "checkout is read-only there" pointer on every failing run, the host exception for runs that write into the checkout, and the read-only rule in CI.
> WHY: If read-only is load-bearing, the frame does not say so, and the storyboard carries four parts for an unstated need. Dropping it would lose protection against a container run writing Linux-made files into the checkout or a sibling worktree, and such writes would cross the mount and cost macOS file-change work.
Outcome: changed — the storyboard introduction states why the mount is read-only: a container run cannot write Linux-made files into the checkout or a sibling worktree, and no test's writes cross the mount

## 4.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8, the `report` command, `reports.jsonl`, the first ratio taken by `on`, and the "next one due" line in `status`
> NOTE-TEXT: The measure is taken once, on one Mac, with the ratio measured twice by a method the issue already describes. The smallest version keeps the runner's per-run log and has the maintainer take the two ratios by hand and do one calculation at step 5. That drops the built-in ratio measurement on a 40-file sample, the saved reports, and the due-date reminder.
> WHY: A permanent command is built for a single decision that may end in "switch it off and remove it". Dropping it loses repeatability on other Macs and the guard against forgetting or mis-doing the end-of-window ratio.
Outcome: declined — the measure decides whether routing is kept; taken by hand twice, three weeks apart, it is the step that gets skipped or done differently the second time, and other Macs would repeat it by hand

## 4.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8, the "reruns" line in `report`, the "last runs" and "14 days" lines in `status`, and the `worktree`, `exit` and `image` fields of `runs.jsonl`
> NOTE-TEXT: The measure needs each run's side, file count, wall time and CPU, and nothing in the goals or measure uses the rerun count, the run list or the 14-day tally. The extra log fields exist only to feed those lines.
> WHY: These are parts no goal needs. Dropping the rerun count and the run list loses nothing the frame asks for. Dropping the 14-day tally loses the only view of how often runs fall back to macOS, which the measure itself would not show.
Outcome: declined — the rerun count is the only sign that a container verdict causes extra work, the run list is where a fallback reason shows (the accepted risk 3.3 rests on `status`), and the 14-day tally is the only view of how often runs fall back

## 4.11 — ownership — serious
> NOTE: serious
> WHERE: Goal 4 and scene 7 (`--host`), against scene 4 and scene 10 (the order it arrives in)
> NOTE-TEXT: The frame makes the release's whole-suite `--host` run the only macOS check for every unmarked test, but no part owns making the release pass `--host`: scene 10 lists no change to the release procedure, and scene 4 says a local `--full` goes to the container like any other run. That run also never contains a macOS-only file, and nothing says the release runs the `macos` suite.
> WHY: Once routing is on, an unchanged release run becomes a Linux run with no line saying a macOS check was lost, so macOS-only regressions in unmarked tests are caught nowhere.
Outcome: changed — the frame's fourth goal and storyboard scenes 7 and 10: the scope file's whole-suite command for the `tests` suite gains `--host` in step 3, so every whole-suite run asked for by name through `verify.js` (the release's, `/claude-tweaks:test full`, dispatch's close-out verify) stays a macOS run, with the `macos` suite run beside it; decision 0032 is amended in the same pull request; a hand-typed `npm test -- --full` goes to the container, and `--full` prints the left-out line (scene 4)

## 4.12 — ownership — minor
> NOTE: minor
> WHERE: Scene 8, `state.json`, the set-up step and `off`
> NOTE-TEXT: The set-up step is said to own the routed image and container, yet `off` removes both, and only the step is said to hold the shared lock. Separately, "only `test-container.js` writes `state.json`; a run only reads it" sits beside a run starting the step that records its result there, and the storyboard never says which program the step is.
> WHY: An `off` that lands during a background build can be followed by the step starting the container again and overwriting the state. The Mac was told it runs everything on macOS, but keeps an image, a container or routing.
Outcome: changed — storyboard scene 8: the set-up step is `test-container.js setup`; `on`, `off` and the step take one lock; under it the step checks again that routing is on and does nothing when it is off, and `off` stops a build under way; so only `test-container.js` writes `state.json`

## 4.13 — ownership — minor
> NOTE: minor
> WHERE: Scene 8, `runs.jsonl`, and the frame's measure
> NOTE-TEXT: The runner appends to the log and `status`/`report` rewrite it to 5,000 lines, so two parts write one file and no part owns keeping the pre-`on` baseline for the three weeks the measure needs. Trimming belongs to commands nobody is required to run, on a log every machine writes from step 3. It is also unsaid whether `test-container.js run` and `report`'s own sample runs append lines.
> WHY: A `status` call can drop baseline lines or race an append, the log grows without bound on machines that never run `status`, and the "before on" figure the step 5 decision rests on can shrink or be polluted unnoticed.
Outcome: changed — storyboard scene 8: the run log is one file per month and is only appended to, the first run of a new month deletes files older than three months whole, and nothing rewrites a log file; `on` works the baseline figure out and saves it to `reports.jsonl`; `report`'s sample runs and `test-container.js run` write no line

## 4.14 — ownership — minor
> NOTE: minor
> WHERE: Scene 8, "waits until no run is inside the container", `off`'s "waiting for 1 run", and scene 6's hanging test
> NOTE-TEXT: "A run is inside the container" is state that the set-up step and `off` both wait on, but no part is named as keeping it or clearing it. A runner killed outright cannot stop its process tree in the container (init reaps but does not stop), and a hanging test is deliberately left alone.
> WHY: One session's hung or orphaned run blocks image replacement and `off` without limit. Every other session's runs go to macOS under "the test container is being set up" meanwhile, and orphaned processes use VM CPU with no slot held.
Outcome: changed — storyboard scene 8: the set-up step and `off` wait at most 10 minutes for the container to be empty and then replace it, and a run still inside reruns on macOS by scene 6's rule; whether a run is inside is read from the container's own process list; `off` and `status` name the worktrees waited on; a run inside the container ends when its runner on the Mac is gone (scene 1)

## 4.15 — ownership — minor
> NOTE: minor
> WHERE: Scene 8, the `state.json` contents, the mount line in `on`, and the background set-up step
> NOTE-TEXT: The state is per machine, but the mounted checkout path is not among the things `state.json` keeps, and the step is run by whichever worktree's copy of the code happens to start it. Only `tools/test-container/` is compared with `origin/main`; `tools/test-container.js` and the routing code are not.
> WHY: A step started from an older worktree or another clone can recreate the container with a different mount or older logic, and write shared state in an older shape that newer runs then read.
Outcome: changed — storyboard scenes 5 and 8: the content compared with `origin/main` is `tools/test-container/` and `tools/test-container.js` together, and only a worktree that matches starts the set-up step, so the step always runs main's code; `state.json` records the mounted repository's path and a format version, and a run that finds a newer version than it knows runs on macOS

## 4.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 1 "one pool of slots" and "counted on the container's cores"; the measure's host-to-VM ratio
> NOTE-TEXT: Slots are owned by the host pool and concurrency by the container's core count, but nothing owns the Docker VM's core and memory allotment that both depend on. `on` neither checks nor records it.
> WHY: A VM smaller than the slot pool assumes is oversubscribed or kills runs for memory (the exit 137 case), which sends them to a host rerun. A setting changed mid-window also changes the ratio the measure multiplies by.
Outcome: changed — storyboard scene 8: `on` records the Docker VM's CPUs and memory in `state.json`, `status` shows them, and `report` reads them again and says when they differ from what `on` recorded

## 4.17 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 5 (the fixed set of fallback reasons) and scene 8 ("until then runs print `the test image did not build`, and `status` shows the error")
> NOTE-TEXT: Two fallback reasons persist across many runs: `the test image did not build (docs/test-container.md)` lasts until `on` is run again or main changes, and `this worktree's tools/test-container/ differs from origin/main's` lasts until the worktree merges main. Neither line says the run is still valid or that the reader has nothing to do. The first also carries a doc pointer on every run.
> WHY: Each fresh agent session that sees the line can spend a side quest on it: opening the doc, running `status`, or attempting `on` or a merge of main. That cost repeats per session for as long as the condition lasts, and nothing in the design bounds it.
Outcome: changed — storyboard scene 5: `differs from origin/main's` is split into `this worktree is behind main's test image, until it merges main` and `this worktree changes the test image`, each naming what ends it; the doc pointer leaves the build-failure line; the scene says none of the lines asks anything of the session; `status` says what each reason needs and from whom (scene 8)

## 4.18 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 3, the closing line on a failing container run
> NOTE-TEXT: The closing line with its pointer to `docs/test-container.md` prints on every failing container run, though it exists only to explain a read-only error. The doc's size is not stated, and nothing limits the pointer to failures that actually show a read-only write.
> WHY: Failing runs are the most common run an agent reads closely. A pointer on each one invites a doc load per session for failures the doc cannot explain, so the cost grows with the number of failing runs.
Outcome: changed — storyboard scene 3: the closing line is short and says only where the run happened, on both sides (`1 test failed on macOS — Docker is not running` for a fallback run); the read-only pointer and the doc are named in one extra line only when the output holds a read-only error

## 4.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 6 (Docker dies or stops answering during a run)
> NOTE-TEXT: The dead container run's output stays in the stream, explicitly marked as not counting, and the full host run's output follows it. With stall detection taking 60 seconds, the discarded part can be nearly a whole run's output. The design bounds this at one rerun but not the size of the discarded part.
> WHY: The agent reading the result pays for up to twice a run's output, half of it declared worthless. On a 1,310-test run that is the largest single block of tokens in the storyboard, even if the case is rare.
Outcome: accepted-risk — when Docker dies or stops answering during a run, the output holds the dead run's lines followed by the whole macOS rerun, up to twice a run's output; output already passed through cannot be withdrawn

## 4.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 8, `status` ("`status` shows the error" and the `last runs` block)
> NOTE-TEXT: Scene 5 keeps Docker's own error text out of the run line, but `status` is said to show the build error with no stated limit. The number of `last runs` rows is not stated either; only the log's 5,000-line trim is.
> WHY: A failed Docker build can print a very long log. An agent sent to `status` by the fallback line would load all of it, when the last few lines usually hold the cause.
Outcome: changed — storyboard scene 8: `status` shows the last 5 runs, and after a failed build the last 10 lines of the build's output with the path of `setup.log`, which holds the rest

## 4.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 8 ("the Commands section of `CLAUDE.md` gains one line naming it")
> NOTE-TEXT: The new line goes into an always-loaded file, so every session and every subagent pays for it. The tool it names is run once per machine plus two reports, and the runner's own lines and `--help` already point at `docs/test-container.md`.
> WHY: This is a permanent per-session cost for a command almost no session runs. The storyboard gives no reason an agent needs it before a run's own output tells it where to look.
Outcome: changed — storyboard scenes 8 and 10: `CLAUDE.md` gains no line, reversing that part of 3.21; the tool is listed in `docs/plugin-structure.md`'s command reference and described in `docs/test-container.md`

## 4.22 — introduction — serious
> NOTE: serious
> WHERE: Goals, fourth bullet; scene 7; scene 10
> NOTE-TEXT: The frame makes the release's whole-suite `--host` run the only macOS check for every test not marked macOS-only. But the storyboard says nobody types a new command, and no step in the arrival order adds `--host` to the release procedure or to decision 0032. Scene 4 sends a local `--full` to the container like any other run, and a `--host --full` run of `tests` still leaves the `macos` files out.
> WHY: On a switched-on Mac, the release run called as it is today is a Linux run that prints a green summary. A macOS-only regression then reaches a release without those tests ever having run on macOS, and the only sign is one header line.
Outcome: changed — the frame's fourth goal and storyboard scenes 7 and 10: the scope file's whole-suite command for the `tests` suite gains `--host` in step 3, so every whole-suite run asked for by name through `verify.js` (the release's, `/claude-tweaks:test full`, dispatch's close-out verify) stays a macOS run, with the `macos` suite run beside it; decision 0032 is amended in the same pull request; a hand-typed `npm test -- --full` goes to the container, and `--full` prints the left-out line (scene 4)

## 4.23 — introduction — minor
> NOTE: minor
> WHERE: Scene 10, steps 1 and 2; scene 9
> NOTE-TEXT: Nothing says what happens to pull requests and worktrees already open when steps 1 and 2 land. A branch whose CI went green before the switch can carry a test that skips itself off macOS in an ordinary file, writes into the checkout, or fails only in the image. Scene 9's "cannot merge" holds only if that branch's CI runs again against the new main.
> WHY: With many branches in flight, main goes red right after the switch on tests no pull request was shown to fail. The people merging have no stated step, such as updating the branch and waiting for the new check, that would have caught it.
Outcome: changed — storyboard scene 10: a branch opened before step 1 or step 2 merged merges main and passes CI again before it merges; one that does not shows as a red `test` job on main and is fixed there, which is this repository's existing hazard for a stale green branch

## 4.24 — introduction — minor
> NOTE: minor
> WHERE: Storyboard opening paragraph; scene 2; scene 3
> NOTE-TEXT: Routing covers `npm test`, `tools/run-tests.js` and `verify.js`, and is silent on the habit of rerunning one file with `node --test` directly. Scene 3's closing line names no command, so that habit is the likely next move. It runs on macOS, with the Mac's Node and a writable checkout.
> WHY: A failure that shows only in the container passes on the direct rerun and gets read as a flake. Scene 2's promise that a rerun happens where the test failed holds only for someone who already knows to go through the runner.
Outcome: changed — storyboard scene 2 and scene 10 step 3: the scope file's retry command goes through the runner, and `CLAUDE.md`'s sentence about rerunning a file names the runner; a single file run with `node --test` directly stays allowed by the repository's guard, as today, and is a macOS run

## 4.25 — introduction — minor
> NOTE: minor
> WHERE: Scene 8, `on` and `off`; scene 10, steps 3 to 5
> NOTE-TEXT: From step 3 the tool is announced by a line in the Commands section of `CLAUDE.md`, which every session reads, and `on` and `off` change one machine-wide state for all sessions. Nothing says who may run them, or that `on` waits for the baseline week.
> WHY: A session that reads the line can switch the Mac on before step 4, or run `off` to get past a container-only failure. Either changes every other session's runs and starts or ends the two-week measure without the maintainer deciding it.
Outcome: changed — storyboard scenes 8 and 10: `on` and `off` run only from a terminal, and a session's call is refused with one line; `CLAUDE.md` no longer names the tool (4.21); `on` prints the baseline it saved

## 4.26 — introduction — minor
> NOTE: minor
> WHERE: Scene 4; scene 10, step 1
> NOTE-TEXT: From step 1, before any Mac is routed, a plain `npm test` stops running the macOS-only tests and only names the suite. They then run only through `verify.js` or `npm run test:macos`, and CI never runs them. What the `macos` check in `verify.js` reports on a Linux or Windows machine is not said.
> WHY: Anyone whose habit is `npm test` loses the Seatbelt-profile tests on day one, with one easily missed line as the notice. A session on a non-Mac machine gets a new check whose verdict is undefined.
Outcome: changed — storyboard scenes 4 and 10: on a machine that is not a Mac the `macos` suite's command prints one line and exits 0; the suite has no CI job, so `verify.js` runs it on this machine in every verify that selects it; scene 10 step 1 says a hand-typed `npm test` names the suite instead of running its tests
