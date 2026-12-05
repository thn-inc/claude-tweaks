# Perspective notes — round 1
Status: done

## 1.1 — user — serious
> NOTE: serious
> WHERE: Storyboard 3 ("A failing test looks the same from either side") and 8 (the proof), against the goal "gives the same verdict and output as a host run"
> NOTE-TEXT: The proof is taken once, when the image is built, but tests are added and changed every day after it. A test that later fails in the container for a reason of the image prints exactly like a real failure, and nothing reruns it on macOS or marks it as container-only.
> WHY: The person or agent reading the red result debugs a failure that does not exist on the host, and only finds out if they think to add `--host` themselves.
Outcome: changed — storyboard scene 9: CI's test job runs the suite in the same image with the checkout read-only, so a container failure is the failure CI would give; scene 3: a failing container run ends with a line that says it ran in the container and that `--host` reruns it on macOS

## 1.2 — user — serious
> NOTE: serious
> WHERE: Storyboard 4, `tests/macos-suites.txt`, against the goal "no test loses its local coverage"
> NOTE-TEXT: Nothing says who keeps the list, or what happens when someone writes a new test that skips itself off macOS and does not add its file. Scene 1 already prints "skipped 10" from the container with no way to tell which skips would also happen on a host run.
> WHY: A new macOS-only test silently skips in every local run and the summary still reads green, so the author believes it ran.
Outcome: changed — storyboard scene 4: macOS-only tests live in `*.macos.test.js` files that run on the host, and a test in the suite refuses a macOS skip anywhere else; `tests/macos-suites.txt` is gone

## 1.3 — user — serious
> NOTE: serious
> WHERE: Storyboard 8, "the test image is out of date — node tools/test-container.js up" and "matches tools/test-container/Dockerfile"
> NOTE-TEXT: The storyboard does not say which worktree's Dockerfile the one shared image is compared with, or who is meant to act on the line. Runs come from many worktrees on different commits, and the line reaches whichever agent ran the tests.
> WHY: Either agents on older or newer branches each run `up` (a seven-minute build plus whole-suite proof on a saturated machine, flipping the image for everyone else), or nobody does and every run quietly stays on macOS until the maintainer happens to run `status`.
Outcome: changed — storyboard scene 8: an image belongs to one content of `tools/test-container/`, old and new images run side by side, one locked build starts automatically for content that is on main, `up` and the local proof are gone, and no runner line names a command

## 1.4 — user — minor
> NOTE: minor
> WHERE: Storyboard 4 and 6, against "the same verdict and output as a host run" and scene 3's "`verify.js` and a person clicking a stack line need nothing new"
> NOTE-TEXT: A split run prints two `ℹ tests / pass / fail` blocks, and a rerun after a dead container prints partial container output followed by the full host output. A host run prints one stream with one summary.
> WHY: Anyone reading the last summary block sees only the macOS part's counts (61 tests, fail 0) even when the container part failed, and in scene 6 a ✖ from the dead container part sits above a passing final summary.
Outcome: changed — storyboard scenes 1, 4 and 6: a container run prints its output when it ends, a run with both kinds is joined into one log with one summary, and a dead container run prints nothing, so every run prints one test stream

## 1.5 — user — minor
> NOTE: minor
> WHERE: Storyboard 1 and 2, the sync line "(7 changed files, 0.4 s)" and the break-even estimate; anti-goal "never make a short run cost more"
> NOTE-TEXT: Every example shows an already-synced worktree. The first run in a fresh worktree is never shown: what the line says, how long the first sync takes, and whether the break-even estimate counts it. Nor is it said what happens to a synced copy when its worktree is removed.
> WHY: The first run in a new worktree is the first moment a user meets this, and it may be the slow one with a line that does not explain the wait.
Outcome: changed — storyboard introduction and scene 1: the container mounts the checkout read-only at its own path and nothing is synced, so there is no first sync and no copy to remove

## 1.6 — user — minor
> NOTE: minor
> WHERE: Storyboard 1 and 3, "What was tested is the worktree as it is on disk"
> NOTE-TEXT: The sync is described in one direction only. Nothing says whether files a run writes (result or log files, updated durations, anything a later step reads from the worktree) appear in the worktree after a container run as they do after a host run.
> WHY: A person or tool that looks for a file the run normally leaves behind finds it missing or stale, with no line telling them the run happened elsewhere.
Outcome: changed — storyboard scene 7: a run that writes into the checkout (a reporter destination, `--record-durations`) stays on the host, because the container's view of the checkout is read-only

## 1.7 — smallest — serious
> NOTE: serious
> WHERE: Storyboard scenes 1, 3, 4 and 8 — "synced this worktree (7 changed files, 0.4 s)" and "4 worktrees synced"
> NOTE-TEXT: The per-worktree sync is the largest piece of machinery in the storyboard, and nothing says why it is needed. The smallest version mounts the worktree read-only at its own host path and keeps the tests' temp directories inside the container. That gives goal 2 (current state) and scene 3's identical paths with no sync state; the storyboard does not say whether the measured saving in issue 6606 survives a mount, or whether it was measured with a sync at all.
> WHY: A sync must get deletes, untracked files and edits made mid-run right, or it breaks the anti-goal of never giving a verdict for another tree; a mount cannot break it. If a mount keeps most of the saving, the design builds its riskiest part for nothing; if it does not, the storyboard should say so.
Outcome: changed — storyboard introduction and scene 1: the container mounts the checkout read-only at its own path and nothing is synced, so there is no first sync and no copy to remove; measured in #6606: 9.43 against 8.95 core-seconds for 50 files

## 1.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8 — the "last 14 days" block of `test-container.js status`, against the frame's Measure
> NOTE-TEXT: The measure needs only the line the runner records per run, and the storyboard never shows that line or where it is written. It shows instead a standing 14-day aggregation that no goal asks for. The smallest version keeps the recorded line and reads it once when the two weeks end; dropping the block loses an at-a-glance view of medians and fallback counts.
> WHY: The part the measure depends on stays undesigned, while a permanent report gets built for a two-week reading.
Outcome: changed — storyboard scene 8: the per-run line and its file are shown, and `status` keeps counts only

## 1.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 8 — "After a Docker restart the runner starts the container again by itself"
> NOTE-TEXT: No goal needs the runner to start the container; goal 5 only asks for a host fallback that says so. Starting the container with a Docker restart policy gives the same result with no runner code. Dropping it loses only the case where the container was stopped by hand, which scene 5's fallback line already covers.
> WHY: A start-the-container path in the runner is a second thing to do before a run, and sits against scene 5's promise that the run "never waits for Docker".
Outcome: changed — storyboard scenes 5 and 8: Docker restarts the container by its restart policy, and the runner never starts Docker or a container

## 1.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 2 — "The runner estimates a run from `tools/test-durations.json`"
> NOTE-TEXT: A fixed file-count threshold would meet the short-run anti-goal: the frame's example and the measure are both stated per test file. The duration estimate adds a dependency on a timings file that may be stale or lack new files. Dropping it loses correct routing for a run of a few very heavy files.
> WHY: The routing decision becomes harder to predict and test than the goal requires, and a missing or old duration entry needs its own rule.
Outcome: declined — two heavy engine files are the container's best case (82 against 23 core-seconds, #6606) and a file count would keep them on the host; scene 2 now says a file with no duration entry weighs the median, as it does for CI's shards

## 1.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 7 — "`CI` set, a platform other than macOS … never use the container"
> NOTE-TEXT: Scene 8 already says a machine where `up` was never run routes nothing, which covers CI and non-macOS machines without a rule. Only the nested-run guard does work the opt-in does not. Dropping the other two loses protection only on a Linux machine where someone ran `up` by hand.
> WHY: Two extra conditions in the routing decision need tests and a line of explanation each, for cases the opt-in already excludes.
Outcome: changed — storyboard scenes 7 and 8: the `CI` and platform conditions are gone from routing; `on` does nothing off macOS and CI is never switched on; the nested-run guard stays

## 1.12 — ownership — serious
> NOTE: serious
> WHERE: Storyboard 8 (`up`, `status`, "the test image is out of date") against storyboard 1 ("this worktree") and "4 worktrees synced"
> NOTE-TEXT: The image, the container `ct-tests` and the proof are one per machine, but the Dockerfile, the suite and `tests/macos-suites.txt` they are judged against live in each worktree. The storyboard does not say which worktree's Dockerfile "matches" refers to, whose tree the proof ran on, or what `up` in one worktree does to runs from the others.
> WHY: A branch that edits or predates the Dockerfile flips every other worktree to "out of date", or rebuilds the shared container under their runs. A proof earned on one tree then routes runs for trees it never saw.
Outcome: changed — storyboard scene 8: an image belongs to one content of `tools/test-container/`, old and new images run side by side, one locked build starts automatically for content that is on main, `up` and the local proof are gone, and no runner line names a command; scene 9: the merge gate proves each image, so no proof is tied to one worktree

## 1.13 — ownership — serious
> NOTE: serious
> WHERE: Storyboard 6 ("A container run counts only when it ends with a test summary") and storyboard 8 (proof), against the goal "the same verdict and output as a host run"
> NOTE-TEXT: Nothing owns the decision "this failure belongs to the image, not the code" once the proof has passed. The proof is re-earned only when the Dockerfile changes, and a container run that ends with a summary is final. The storyboard's own proof-failure list shows that image-caused failures look like ordinary test failures.
> WHY: A test added after the proof that fails only on Linux gives a red verdict where the host would be green. The agent then works on a failure that is not in its change, and no part notices or withdraws routing.
Outcome: changed — storyboard scene 9: CI's test job runs the suite in the same image with the checkout read-only, so a container failure is the failure CI would give; scene 3: a failing container run ends with a line that says it ran in the container and that `--host` reruns it on macOS

## 1.14 — ownership — serious
> NOTE: serious
> WHERE: Storyboard 4 (`tests/macos-suites.txt`) and the `ℹ skipped 10` line in storyboard 1, against the goal "no test loses its local coverage"
> NOTE-TEXT: Whether a test needs macOS is stated twice: by the skip condition inside the test file and by the list. No part is shown keeping the list equal to the skips, and nothing owns the skips a container run reports.
> WHY: A new macOS-only test whose file is not on the list skips itself in the container and the run is green. It loses its local coverage silently, which is the outcome that goal exists to prevent.
Outcome: changed — storyboard scene 4: macOS-only tests live in `*.macos.test.js` files that run on the host, and a test in the suite refuses a macOS skip anywhere else; `tests/macos-suites.txt` is gone

## 1.15 — ownership — serious
> NOTE: serious
> WHERE: Measure ("host-side core-seconds per test file … read from a line the runner records per run") and the "last 14 days" block in storyboard 8
> NOTE-TEXT: The runner owns recording the number, but a container run's host cost is spent in Docker Desktop's VM process, which the runner does not own or parent. Every concurrent run from every worktree shares it, along with any other container. No part is shown attributing that CPU to one run, and mixed runs (storyboard 4) and double-cost fallbacks (storyboard 6) have no stated place among the three rows.
> WHY: The 0.11 against 0.52 comparison would be built from a figure the runner cannot observe. The design could be judged a success on a number that leaves out the cost it moved.
Outcome: changed — the frame's Measure and storyboard scene 8: the runner records what it can observe (side, files, wall, the CPU of the run's own processes, inside the VM for a container run); a container run's host cost is that CPU times the host-to-VM ratio measured by #6606's method at the start and end of the window; a run on both sides and a fallback each have their own `side` and `why`

## 1.16 — ownership — minor
> NOTE: minor
> WHERE: Storyboards 4 and 6 (two summary blocks; partial container output followed by host output), against "`verify.js` … need nothing new" in storyboard 3
> NOTE-TEXT: The printed result has two producers in these cases. The one line that joins them is the runner's own stderr line, and storyboard 6 has none at all. The claim that consumers need nothing new is made only for the single-side case.
> WHY: A consumer that reads summary counts or `✖` lines instead of the exit code can take the first block as the whole run. It can also count a failure printed by a container run that was later discarded.
Outcome: changed — storyboard scenes 1, 4 and 6: a container run prints its output when it ends, a run with both kinds is joined into one log with one summary, and a dead container run prints nothing, so every run prints one test stream

## 1.17 — ownership — minor
> NOTE: minor
> WHERE: Storyboard 8 ("started container ct-tests", "the runner starts the container again by itself", "4 worktrees synced")
> NOTE-TEXT: Two parts start the container (`up`, and any runner after a Docker restart) and no part is shown stopping it. Synced worktree copies are created by the runner and removed by nothing, including when the worktree itself is deleted.
> WHY: Several runners starting after one Docker restart race to start the same named container. Copies of short-lived worktrees pile up inside the Docker VM until it runs short of disk, and runs then fall back to macOS.
Outcome: changed — storyboard scene 8: `on` and the one locked build are the only things that create a container, Docker's restart policy restarts it, an image unused for 14 days is removed, and nothing is copied per worktree

## 1.18 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard 3 (a failing test looks the same from either side) and the goal "gives the same verdict and output as a host run"
> NOTE-TEXT: A red from the container is taken as final, and the only line saying where the run happened is at the head of the output, far from the failure and summary an agent reads. The same-verdict promise rests on one proof per image, so a test added or changed after that proof can fail only on Linux. Nothing reruns such a failure on macOS or marks it as a container result.
> WHY: An agent that gets a Linux-only red starts a full debugging loop on a failure that does not exist on the host, which is the most expensive thing a test run can cause in tokens. Every session whose selection includes that file pays it again until someone notices the cause is the container.
Outcome: changed — storyboard scene 9: CI's test job runs the suite in the same image with the checkout read-only, so a container failure is the failure CI would give; scene 3: a failing container run ends with a line that says it ran in the container and that `--host` reruns it on macOS

## 1.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard 8, the line `the test image is out of date — node tools/test-container.js up`
> NOTE-TEXT: This line carries a runnable command and appears on every run in every session until `up` has been run. The design does not say whether an agent reading it should run `up` or leave it to the maintainer.
> WHY: Each concurrent agent that reads the line may leave its task to run a build and a whole-suite proof of about seven minutes. That cost grows with the number of sessions, not with the one Dockerfile change that caused it.
Outcome: changed — storyboard scene 8: an image belongs to one content of `tools/test-container/`, old and new images run side by side, one locked build starts automatically for content that is on main, `up` and the local proof are gone, and no runner line names a command

## 1.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard 6 (Docker dies during a run)
> NOTE-TEXT: The stream holds the container's partial output and then the full host output, so the reader gets up to twice the lines of a normal run. The design does not say whether the partial part is dropped, shortened or marked as void. It may also hold failures from the dying container that the host run then passes.
> WHY: An agent reading the output pays for up to double the tokens, growing with the size of the run (a `--full` run is 40,702 tests). It may also spend turns investigating failures the final verdict contradicts.
Outcome: changed — storyboard scenes 1, 4 and 6: a container run prints its output when it ends, a run with both kinds is joined into one log with one summary, and a dead container run prints nothing, so every run prints one test stream

## 1.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard 4, `tests/macos-suites.txt`
> NOTE-TEXT: The design does not say how the list stays current: derived by a scan, enforced by a test, or kept by a rule each agent must know when it writes a macOS-only test.
> WHY: If it is a rule in instruction text, every session that touches tests loads it. If it is nothing, a missed entry surfaces as an unexplained container failure and the agent pays for the investigation instead.
Outcome: changed — storyboard scene 4: macOS-only tests live in `*.macos.test.js` files that run on the host, and a test in the suite refuses a macOS skip anywhere else; `tests/macos-suites.txt` is gone; the rule is enforced by that test, not by instruction text

## 1.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard 8, the failed proof of `test-container.js up`, and the goal that the image passes the whole suite (114 tests fail in `hub-worker:latest`)
> NOTE-TEXT: A failed proof prints test names only, with no reason and no stated limit on how many are listed. Building the first image starts from 114 failures.
> WHY: Whoever fixes the image must rerun the failing files to see why they fail, then pay a full build and whole-suite proof per round. The token cost of reaching a passing image is unbounded in the design as written.
Outcome: changed — storyboard scenes 8 and 9: there is no local proof to print; an image that fails the suite shows as an ordinary failing CI log on the pull request that changed it

## 1.23 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard 2 (a short run stays on the host)
> NOTE-TEXT: Every short run on a set-up machine now prints a line explaining why it stayed on macOS. Short targeted runs are the most frequent kind, and the line gives the reader nothing to act on.
> WHY: It is a small fixed token cost added to the commonest run, repeated across every agent. A machine without `up` already shows that a silent host run is acceptable.
Outcome: changed — storyboard scene 2: a short run on the host prints no extra line

## 1.24 — introduction — serious
> NOTE: serious
> WHERE: Storyboard 8, the line `the test image is out of date — node tools/test-container.js up`, and the `up` command itself
> NOTE-TEXT: The stale-image line is printed to whoever runs tests, and most of those callers are agents, who will read it as an instruction. Nothing says who may run `up`, or what happens when several sessions run it at once. `up` rebuilds the image and runs the whole suite (about 7 minutes in the example).
> WHY: After any Dockerfile change, many sessions can each start a build plus a whole-suite proof on a machine that is already saturated. That is the load the design exists to remove, and it arrives through the design's own introduction path.
Outcome: changed — storyboard scene 8: an image belongs to one content of `tools/test-container/`, old and new images run side by side, one locked build starts automatically for content that is on main, `up` and the local proof are gone, and no runner line names a command

## 1.25 — introduction — serious
> NOTE: serious
> WHERE: Storyboard 8, `image ct-tests:3f2a91c — matches tools/test-container/Dockerfile`, with one container named `ct-tests` serving `4 worktrees synced`
> NOTE-TEXT: The image is matched against a Dockerfile, but each worktree has its own copy on its own branch, and there is one shared image. The storyboard does not say which Dockerfile counts, or what a worktree cut before or after a Dockerfile change sees.
> WHY: During every Dockerfile change, old and new branches run side by side. Either the stale worktrees fall back to macOS until rebased, or whichever one runs `up` flips the image away from the others, so routing flaps with no owner.
Outcome: changed — storyboard scene 8: an image belongs to one content of `tools/test-container/`, old and new images run side by side, one locked build starts automatically for content that is on main, `up` and the local proof are gone, and no runner line names a command

## 1.26 — introduction — serious
> NOTE: serious
> WHERE: Anti-goal on the engine's Seatbelt sandbox, and storyboard 5 ("The same line appears when the run starts inside the engine's Seatbelt sandbox")
> NOTE-TEXT: The frame blames machine saturation on agent load, yet sandboxed runs always fall back to the host. Neither piece says what share of local `tools/run-tests.js` runs start where Docker is reachable.
> WHY: If most load-producing runs start inside the sandbox, the feature reaches only a small remainder from day one. It would ship and be measured without cutting the load it was built for, and every sandboxed run would carry a permanent fallback line.
Outcome: accepted-risk — the share of local runs that start inside the engine's Seatbelt sandbox is unknown, so the container may reach fewer runs than hoped; each run's recorded `why` shows the share within the first week, and routing the engine's Test step is left for a later decision

## 1.27 — introduction — minor
> NOTE: minor
> WHERE: Storyboard 8 ("A machine where `up` was never run sees no change and no new line") and the Measure
> NOTE-TEXT: Activation is a one-time manual `up` that nothing announces: no line from the runner, and no named place where the step is written down. The two-week measure starts when the last part merges, not when `up` first succeeds.
> WHY: The feature can merge and stay off without anyone noticing. The measure window can then pass with few or no container runs to compare.
Outcome: changed — the frame's Measure: the window starts the day routing is switched on on the maintainer's Mac, and the order's last part is switching it on there

## 1.28 — introduction — minor
> NOTE: minor
> WHERE: Storyboards 1, 3 and 4, the sync clause (`synced this worktree (7 changed files, 0.4 s)`), and storyboard 2's break-even estimate
> NOTE-TEXT: Every example shows an incremental sync of a worktree the container already holds. The first run from a new worktree is not shown, and the break-even is described from test durations only.
> WHY: If work usually starts in a newly created worktree, the first container run is the common case on day one. Its sync cost could put a run above today's cost, which the anti-goal on short runs forbids.
Outcome: changed — storyboard introduction and scene 1: the container mounts the checkout read-only at its own path and nothing is synced, so there is no first sync and no copy to remove

## 1.29 — introduction — minor
> NOTE: minor
> WHERE: Storyboard 4, `tests/macos-suites.txt` ("lists the test files that hold a test which skips itself off macOS")
> NOTE-TEXT: The list creates a new duty for anyone who writes a test that skips itself off macOS. The storyboard does not say whether the list is generated, checked, or kept by hand, or how a test author learns of it.
> WHY: A new macOS-only test left off the list runs in the container, skips itself and reports green. It loses its local coverage silently, against the goal that no test does.
Outcome: changed — storyboard scene 4: macOS-only tests live in `*.macos.test.js` files that run on the host, and a test in the suite refuses a macOS skip anywhere else; `tests/macos-suites.txt` is gone
