# Perspective notes — round 3
Status: done

## 3.1 — user — serious
> NOTE: serious
> WHERE: Storyboard scenes 2 and 3 (break-even routing; the failing run's closing line), against the goal "gives the verdict CI's Linux run gives"
> NOTE-TEXT: After a failure in the container, the natural next move is to rerun the one failing file alone. That rerun is below the break-even, so it goes silently to macOS and prints no line saying where it ran. The closing line names no command, and the only way shown to put one file back in the image is `test-container.js run`, which first builds an image for about two minutes.
> WHY: The same test fails in the 60-file run and can pass alone a moment later. The person reads that as a flake or as load, pushes, and CI fails. The verdict they trusted last was a macOS one that nothing labelled.
Outcome: changed — the frame's first goal and fourth anti-goal, and storyboard scene 2: there is no break-even; every run of the suite goes to the container, so a rerun of one failing file runs where it failed; a very small run costs about 0.15 core-seconds and 0.2 s more (measured, #6606)

## 3.2 — user — serious
> NOTE: serious
> WHERE: Storyboard scene 4 ("A run is never split between the two sides") and scene 7, against the goal "runs in a Linux container whenever that costs the machine less"
> NOTE-TEXT: One `*.macos.test.js` file in a selection sends the whole run to macOS, and a local `--full` always does. No line says so, and the storyboard does not say how often an impact selection includes such a file. The example puts the macOS-only file beside the engine's worker tests, which a selection touching the engine would pull in together.
> WHY: The largest runs are the ones that saturate the machine, and they get no relief. The person who switched routing on sees a 60-file run load the Mac as before, with nothing in its output explaining why.
Outcome: changed — storyboard scene 4 and the frame's fourth goal: macOS-only tests are their own `macos` suite, run on macOS by `verify.js` as its own check; a run of the `tests` suite never contains them, so no run is split or pulled to macOS, and a local `--full` goes to the container

## 3.3 — user — minor
> NOTE: minor
> WHERE: Storyboard scenes 5 and 8 (fallback lines; "No line from the runner names a command to run"; `status`)
> NOTE-TEXT: Each fallback line states a condition but not the way back: start Docker, or bring the worktree up to date with main. It is printed into the output of whichever session ran the tests. The maintainer learns that routing has stopped working only by thinking to run `status`, and its "last runs" rows carry no worktree or session to tell one run from another.
> WHY: Docker can stay down for days, or every worktree behind main can sit on macOS after an image change. The machine is saturated again and nobody who can fix it has been told.
Outcome: accepted-risk — routing can sit degraded (Docker down, worktrees behind main) until someone runs `status`, because no channel inside `tools/` reaches the maintainer; `status` rows now carry the worktree and the report's due date (scene 8)

## 3.4 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 6 (the stalled container: "produced nothing for 5 minutes — stopped it; running the same 60 files on macOS")
> NOTE-TEXT: A test that hangs because of the person's own change looks the same as a stalled container. They wait five minutes, read a line blaming the container, and then watch the same files start again on macOS, where the test hangs again. The storyboard does not say what the 30-second progress line shows during those five minutes, or what a caller with its own time limit gets if it gives up before the rerun ends.
> WHY: The person looks at Docker instead of their test, and the run costs five minutes plus a full host run. A caller that times out first has no verdict, which is what the anti-goal forbids from where they sit.
Outcome: changed — storyboard scenes 1 and 6: the container's output passes straight through as on the host; the held output, the progress line and the print-on-signal are gone; a dead run's partial output is followed by one line saying it does not count; storyboard scene 6: the runner checks every 30 seconds that Docker answers and moves a run to macOS only after 60 seconds without an answer; a hanging test is left as on the host; each run asks Docker once before it is sent (scene 5), so a dead Docker is not waited on twice

## 3.5 — user — minor
> NOTE: minor
> WHERE: Storyboard intro ("called exactly as today") and scene 1
> NOTE-TEXT: The examples show only arguments crossing into the container. Nothing says whether what the person sets around the call reaches the tests there: environment variables, Node options, their git identity and config, credentials.
> WHY: Someone who runs `SOME_VAR=1 npm test` as they do today gets a different result once the run is big enough to be routed, with no line telling them the setting did not arrive.
Outcome: changed — storyboard scene 1: environment variables set around the call reach the tests, except the ones that name places on the Mac; git configuration and credentials do not, as in CI

## 3.6 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8 ("After `on`, nobody runs a command to keep it working") and scene 5's third reason
> NOTE-TEXT: The background set-up step, started by any test run under a lock shared by every session, is the largest piece of machinery here and no goal asks for it. The goals need only that a missing or stale image sends the run to macOS with a reason; re-running `on` by hand would rebuild it. Dropping it loses unattended recovery: after an image change on main, runs stay on macOS until someone re-runs `on`.
> WHY: A cross-session lock, a background build and a container swap triggered from inside test runs get built and tested for an event that the pinned `tools/test-container/` should make rare.
Outcome: declined — without the background set-up the saving ends silently after each image change until someone reruns `on`, which two serious round-2 notes (2.2, 2.12) asked to close; the step now records its outcome and stops retrying a failed build (scene 8)

## 3.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard intro ("each run enters it with `docker exec`") and scene 8 (container `ct-tests`, restart after a Docker restart, "replaces the container")
> NOTE-TEXT: The storyboard does not say what one long-lived container buys over a container started per run from the same image. A per-run container would drop the "container missing" state, the restart rule, the container swap, and the scene 7 case of a checkout outside the mounted repository. It would lose whatever start-up cost the long-lived one saves, which raises the break-even and routes fewer runs.
> WHY: Without that cost stated, the design carries a second owned object (the container, besides the image) whose saving cannot be weighed against the states it adds.
Outcome: changed — the storyboard introduction states what the long-lived container buys: 1.42 core-seconds per run for a container started per run, against 0.17 for entering a running one (#6606)

## 3.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 1 (output printed at the end, progress line every 30 seconds, output so far printed on a signal) and scene 6 ("Nothing a dead or stopped run produced is printed")
> NOTE-TEXT: Holding the output back, the progress line with live test counts, and the print-so-far on a signal all exist to keep one stream when a container run dies. Passing the container's output straight through, as a host run does, would drop all three and still give one summary, since a dead run has none. It would lose a clean stream in the crash case: the dead run's partial lines would precede the host rerun's.
> WHY: Three parts, one of which parses the reporter stream live, are built for a rare case, and they make the ordinary container run behave less like the host run that goal 1 asks it to match.
Outcome: changed — storyboard scenes 1 and 6: the container's output passes straight through as on the host; the held output, the progress line and the print-on-signal are gone; a dead run's partial output is followed by one line saying it does not count

## 3.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8, `status` and `report`
> NOTE-TEXT: The measure needs the per-run log and two ratio readings, and `report` covers both. Nothing in the goals needs `status`, whose "last runs" and 14-day breakdown read the same log a second way. Dropping it loses a quick after-the-fact answer to why a silent run (below break-even, macOS-only files) stayed on macOS, though the log line still holds it.
> WHY: Two commands summarising one log over the same 14 days must be kept in agreement, for a view no goal or measure uses.
Outcome: declined — `status` is where a failed set-up, the reason a run stayed on macOS and the report's due date show; `report` owns the measure only

## 3.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 10, steps 2 and 3 (a non-gating job beside today's shards for a week, then the switch)
> NOTE-TEXT: Goal 3 is met the moment CI's `test` job runs in the image, and the pull request that makes that switch proves by its own run that the whole suite passes there. The week of a second whole-suite job on every open pull request is needed by no goal. Dropping it loses a week of flake evidence before the image gates merges.
> WHY: CI runs the suite twice per pull request for a week, and the two-week measure starts at least a week later than it could.
Outcome: changed — storyboard scene 10: the side-by-side job and its week are gone; one pull request moves CI's `test` job into the image and proves itself by its own run; going back is reverting it

## 3.11 — ownership — serious
> NOTE: serious
> WHERE: Scene 8, "There is one image at a time" and "One set-up step owns the image and the container", against `test-container.js run`
> NOTE-TEXT: Two parts build images. The set-up step owns "the" image, yet `run` builds another from the worktree's own `tools/test-container/`. Nothing says how the second is named, whether it takes the shared lock or a slot, whether it can displace the routed image, or who removes it (`off` removes "the container and its image").
> WHY: If `run`'s build lands on the routed image's name, every session's routed runs execute in an unmerged image while the runner still prints "in the image CI tests in". If it does not, worktree-built images pile up with no owner.
Outcome: changed — storyboard scene 8: `run` uses a tag and a throwaway container of its own, never the routed image or container, removes its image when it ends, and takes a slot like any run

## 3.12 — ownership — serious
> NOTE: serious
> WHERE: Goal "only an image that passes the whole suite reaches main", scene 9 "CI builds for x86, the Mac for ARM", and the background set-up step in scenes 5 and 8
> NOTE-TEXT: CI owns the verdict on the x86 build only. No part owns whether the same content builds on ARM or passes the suite there, although every routed local run uses the ARM build. The set-up step's outcome is also unowned: it is started detached by a run that does not wait, and no part records a failed build, backs off, or shows it in `status`.
> WHY: Content that cannot build on the Mac makes every run print "the test container is being set up again" and restart a two-minute build indefinitely. Content that builds but behaves differently on ARM gives local verdicts CI never checked, under a closing line that says otherwise.
Outcome: changed — storyboard scene 9: CI's `test` job runs on ARM runners, the architecture of the Mac's container, so CI builds and tests what the Mac builds; storyboard scene 8: the set-up step records how it ended, a content whose build failed is not retried until `on` is run again or `origin/main`'s content changes, `status` shows the error, and the step and `off` wait until no run is inside the container. Not verified: the suite on an ARM runner

## 3.13 — ownership — serious
> NOTE: serious
> WHERE: Storyboard intro ("The tests' temporary files stay inside the container"), scene 6 ("stopped it"), and scene 8 ("The step builds the image and replaces the container", `off`)
> NOTE-TEXT: Nothing owns what is inside the long-lived shared container: temporary files of finished or killed runs, and processes left when a runner dies without handling a signal. Runs hold a slot but not the set-up lock, so the set-up step and `off` replace or remove a container that other sessions' runs are executing in.
> WHY: Residue builds up until the next image change, and a full disk or leftover processes produce failing runs that end with a summary and so count as verdicts. Each replacement kills every in-flight container run and reruns it on macOS.
Outcome: changed — storyboard scene 8: the set-up step records how it ended, a content whose build failed is not retried until `on` is run again or `origin/main`'s content changes, `status` shows the error, and the step and `off` wait until no run is inside the container; each run inside the container uses and removes its own temporary directory and sweeps dead runs' leftovers, the runner stops a stopped run's whole process tree, and the container's init process reaps orphans

## 3.14 — ownership — minor
> NOTE: minor
> WHERE: Scene 8, "routing on since 2026-12-09", `~/.claude-tweaks/test-runs.jsonl` "keeps its newest 5,000 lines", and the status count "out of reach from a sandbox 12"
> NOTE-TEXT: The per-machine routing flag has no named home or owner, though the runner must tell "never switched on" from "on but container missing", and `off` can race a background set-up. The log is appended by every run in every session and trimmed by an unnamed part with no lock. Sandboxed runs are counted in it, although scene 4's own test says the Seatbelt profile refuses writes outside the item folder.
> WHY: A refused or interleaved write either breaks a sandboxed run (an anti-goal) or silently drops lines, so the 14-day counts the measure rests on are incomplete.
Outcome: changed — storyboard scene 8: `~/.claude-tweaks/test-container/state.json` holds the routing flag and is written only by `test-container.js`; a run that cannot write the run log (one inside the sandbox) skips the line; only `status` and `report` trim the log; the sandbox count is gone from `status`, and the engine's own event log counts those runs (scene 5)

## 3.15 — ownership — minor
> NOTE: minor
> WHERE: Scene 2 (estimate from `tools/test-durations.json`), scene 7 (`--record-durations` stays on the host), and scene 9 (CI checkout read-only)
> NOTE-TEXT: The routing decision reads a file it does not own, and the storyboard leaves that file without a producer. Recording durations is forced onto macOS locally and cannot write into CI's read-only checkout. The same holds for any CI run with a reporter destination.
> WHY: Durations go stale or become macOS timings, which skews both CI's shard balance and the break-even decision, with no part responsible for refreshing them.
Outcome: changed — storyboard scenes 2 and 7: routing no longer reads `tools/test-durations.json`; recording durations stays a host run that writes the file, as today

## 3.16 — ownership — minor
> NOTE: minor
> WHERE: Frame's Measure, scene 8 `report`, and scene 10 step 5
> NOTE-TEXT: `report` measures the host-to-VM ratio "now" and stores nothing, so the start-of-window ratio the frame requires lives only in terminal output. "It is run… again two weeks later" names nobody. No part owns acting on the result: changing the break-even constant, or noticing that runs have fallen back to macOS for days.
> WHY: The two-week figure is computed from the end ratio alone or never computed, and a routing that has quietly stopped saving CPU stays on with nobody responsible for seeing it.
Outcome: changed — storyboard scenes 8 and 10: `report` saves each result to `reports.jsonl`, `on` runs the first one, `status` says when the second is due, and the maintainer records the outcome on #6606; there is no break-even constant left to own

## 3.17 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard scenes 2 and 3 (short runs stay on the host with no extra line; the failure's closing line names no command)
> NOTE-TEXT: After a failure in a 60-file container run, the obvious next step is to rerun the one failing file. That rerun is below the break-even, so it happens on macOS and prints nothing to say so. Nothing in the design lets the caller see that the side changed, or keep a short rerun on the side that failed.
> WHY: A failure that shows only on Linux then fails in the large run and passes alone, which reads as a flake or an ordering bug. The agent pays for repeated runs, their full output and an investigation on false evidence, with no bound, and CI fails anyway.
Outcome: changed — the frame's first goal and fourth anti-goal, and storyboard scene 2: there is no break-even; every run of the suite goes to the container, so a rerun of one failing file runs where it failed; a very small run costs about 0.15 core-seconds and 0.2 s more (measured, #6606)

## 3.18 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 10, step 2 (the new CI job that does not gate merges and shows on every open pull request)
> NOTE-TEXT: The job appears among the checks of every open pull request for at least a week. Nothing in the check itself tells a session reading those checks that it does not gate.
> WHY: Whenever the job is red for a reason of the image, every session with an open pull request may fetch and read its log. That cost grows with the number of open pull requests and repeats per session.
Outcome: changed — storyboard scene 10: the side-by-side job and its week are gone; one pull request moves CI's `test` job into the image and proves itself by its own run; going back is reverting it

## 3.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 6 (a stalled container is stopped after 5 minutes, then the same files run on macOS)
> NOTE-TEXT: The design does not relate the 5-minute wait plus the host rerun to a caller's own time limit on a command. It also does not say whether "stopped it" means the run or the container, so later runs may or may not skip a container that just stalled.
> WHY: A caller whose limit is shorter gets a killed call with partial output and no verdict, then runs again. If the container still counts as usable, each later run in each session pays the same wait and the same repeat.
Outcome: changed — storyboard scene 6: the runner checks every 30 seconds that Docker answers and moves a run to macOS only after 60 seconds without an answer; a hanging test is left as on the host; each run asks Docker once before it is sent (scene 5), so a dead Docker is not waited on twice

## 3.20 — token-cost — minor
> NOTE: minor
> WHERE: Goals, fourth bullet, and scene 7 "What this replaces" (a macOS-only regression is first seen at the release's whole-suite `--host` run)
> NOTE-TEXT: The design accepts that such a regression surfaces at release, but not what finding it costs. By then it sits among every change merged since the last release, and the session that wrote the change is gone.
> WHY: The diagnosis is a search across many merged changes with their context reloaded from nothing. Its token cost grows with the number of merges per release, and nothing in the design bounds it.
Outcome: accepted-risk — a macOS-only regression in an unmarked test is found at the release's whole-suite `--host` run, among every change merged since the last release; a post-merge macOS run in CI, a twin of `windows-regression.yml`, is captured as its own record after this order is filed

## 3.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scenes 3 and 8 (`--host` is described in `--help` and `docs/test-container.md`; the Commands section of `CLAUDE.md` names the tool)
> NOTE-TEXT: The size of the `CLAUDE.md` addition and of `docs/test-container.md` is not stated, nor when a session is expected to read the doc. A session that needs `--host` after a container failure can only find it by loading one of them.
> WHY: The `CLAUDE.md` text is paid by every session, including those on machines where routing was never switched on. The doc is paid again by each session that hits a failure, so an unstated size is an unbounded recurring cost.
Outcome: changed — storyboard scenes 3 and 8: `CLAUDE.md` gains one line; the failing run's closing line points at `docs/test-container.md`, so a session loads the doc only after a container failure

## 3.22 — token-cost — minor
> NOTE: minor
> WHERE: Measure, and the `test-runs.jsonl` line in scene 8
> NOTE-TEXT: The measure counts CPU only. The log line holds side, file count, time and reason, but not the run's verdict or anything that ties a run to the one before it.
> WHY: A rise in runs per change — a rerun after a container failure, a `--host` rerun to confirm — cannot be seen in the two-week window. The token cost of routing therefore stays unmeasured while the CPU measure reports success.
Outcome: changed — storyboard scene 8: each log line carries the worktree and the exit code, and `report` counts failing runs followed by another run of the same worktree within 10 minutes, before and since

## 3.23 — introduction — serious
> NOTE: serious
> WHERE: Storyboard scenes 2 and 3 (a failing container run, then the short rerun)
> NOTE-TEXT: The habit of re-running one failing file, or narrowing a failure by running subsets, changes sides without saying so. A red result from the container is followed by a rerun below the break-even that happens on macOS "with no extra line". The failure line names no command, and the only stated way to run a short selection in the container (`tools/test-container.js run`) is found only through the docs.
> WHY: From the first day, a failure that shows only on Linux reads as red in the big run and green in the rerun, with nothing saying the two ran on different systems. It gets dismissed as a flake and comes back as a red CI run, so the local verdict stops matching CI's exactly where someone is acting on it.
Outcome: changed — the frame's first goal and fourth anti-goal, and storyboard scene 2: there is no break-even; every run of the suite goes to the container, so a rerun of one failing file runs where it failed; a very small run costs about 0.15 core-seconds and 0.2 s more (measured, #6606)

## 3.24 — introduction — minor
> NOTE: minor
> WHERE: Storyboard scene 9 (the three checkout-writing test files) against scene 4 (the test that refuses a misplaced macOS-only test)
> NOTE-TEXT: The macOS-only rule arrives with a suite test that tells the author what to move. The new rule that no test may write into the checkout arrives as a one-time move of three files, with no guard and no message. A new test that writes into the checkout passes every host run, including every short run on a Mac with routing on, and fails only in a large container run or in CI.
> WHY: Authors meet the rule as a read-only-filesystem error with no pointer to it. During step 2 such a test can merge under the old gating shards and turn the non-gating image job red on main, which pushes back the week step 3 waits for.
Outcome: changed — storyboard scenes 2 and 3: every local run is in the container, so a test that writes into the checkout fails in its author's own run, and the closing line names the read-only checkout and the doc; scene 10 no longer has a period where such a test can merge past a non-gating job

## 3.25 — introduction — minor
> NOTE: minor
> WHERE: Storyboard scene 10, steps 2 and 3 (the non-gating image job beside today's shards)
> NOTE-TEXT: The side-by-side period does not say who acts when the new job is red, or what a red there means to someone looking at their own pull request, where it "shows on every open pull request" but may fail because of the image. It also does not say whether a failure on main restarts the week, or how to go back once "the old shards go".
> WHY: A red check that nobody owns gets ignored or stalls people who read all checks as theirs. The step 3 switch then has no clear trigger, and no return path if the image job proves unreliable after the old shards are deleted.
Outcome: changed — storyboard scene 10: the side-by-side job and its week are gone; one pull request moves CI's `test` job into the image and proves itself by its own run; going back is reverting it

## 3.26 — introduction — minor
> NOTE: minor
> WHERE: Storyboard scene 10, steps 4 and 5, and the frame's Measure ("two weeks from the day routing is switched on")
> NOTE-TEXT: `on` changes every session on the Mac at once, including sessions mid-task whose earlier run was a macOS run and whose next is a Linux run. Worktrees still carrying the runner from before step 4 keep running on macOS, with no line and no record in `test-runs.jsonl`. The storyboard does not say how old worktrees pick up the routing, or that the first days of the window see only part of the machine's runs.
> WHY: The first-day picture is a mix of routed, unrouted and unrecorded runs that `status` and `report` cannot show. The saving looks smaller, or the window less representative, than it is.
Outcome: changed — storyboard scenes 7, 8 and 10: a worktree gets routing when it merges main; the runner logs every run from the day the routing code arrives, so runs before `on` are the baseline; `on` waits until the log holds a week of them

## 3.27 — introduction — minor
> NOTE: minor
> WHERE: Storyboard scene 8 ("A machine where `on` was never run sees no change and no new line") and scene 10, step 5
> NOTE-TEXT: The order of arrival ends when the two-week measure starts. Nothing says what follows it: whether routing stays opt-in per machine, becomes the default on Macs, or is switched off and removed if the measure does not show the cut. Any Mac other than the maintainer's learns the tool exists only by reading `docs/test-container.md` or the Commands section of `CLAUDE.md`.
> WHY: The goal is worded for any local run, but the introduction reaches one machine and then stops. Routing can stay a permanent one-machine experiment that nobody ever decides to keep or remove, and other Macs are never told.
Outcome: changed — storyboard scene 10, step 5: after two weeks the maintainer records on #6606 whether routing is kept and announced for other Macs, changed, or switched off and removed
