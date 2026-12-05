# Perspective notes — round 2
Status: done

## 2.1 — user — serious
> NOTE: serious
> WHERE: Scene 3, Classify table ("no file or directory ... the whole suite"); anti-goal on short inner-loop runs
> NOTE-TEXT: The classifier counts only arguments that name an existing file or directory. The common narrow shapes in vitest and jest are name patterns, not paths (`npx vitest run total`, `npx jest cart`), and others select their own files (`--changed`, a declared `npm test` that picks files itself). An agent typing one of these is told it asked for the whole suite: in `shop-api` it gets "nothing ran; exit 3", and elsewhere it is put on the full lane.
> WHY: The agent following the inner-loop rule in its runner's normal idiom is refused or queued behind long runs. That breaks the anti-goal that a short run must not wait behind a long one, and teaches the agent the path is an obstacle.
Outcome: changed — an argument that is not an existing path is read as part of a test file's path, as vitest and jest read a bare word; a run is the whole suite only with no argument or options only; anything the path cannot read is "unknown" on the subset lane, never quick and never whole; a command that picks its own files is declared `picksFiles` (storyboard Scene 3 Classify, Scene 1)

## 2.2 — user — serious
> NOTE: serious
> WHERE: Scene 1 `commands`; Scene 2 row `pnpm vitest run`; Scene 8 "A spelling nobody declared"; goal "Every test run an agent starts"
> NOTE-TEXT: Coverage depends on the maintainer listing every spelling in advance, and a miss is silent ("nothing notices"). The example's own list omits `npx vitest` without `run`, `npm run test` and `npx vitest related`. An agent that was just refused or made to wait will find that a neighbouring spelling runs at once, unbounded and unrecorded.
> WHY: The maintainer cannot see which runs escaped, so the cost totals and the measure can fall while the machine load stays the same. Nothing in the verify report or the sweep tells them to add a line.
Outcome: changed — the hook notices a call that starts a known test runner or a `test*` package script and matches no declared command, and logs it as unrouted; the count and the spellings show at run close and in the sweep; init fills `commands` from the package's scripts and package manager (storyboard Scene 2, Scene 5, Scene 6, Scene 1; Frame, Goals)

## 2.3 — user — minor
> NOTE: minor
> WHERE: Scene 3, whole-suite answer and the trailing `test-run:` line; Scene 2 row with `2>&1 | tail -20`
> NOTE-TEXT: The storyboard shows agents piping test output through `2>&1 | tail -N`, yet the path's own lines go into that pipe. Under `tail -3` the whole-suite answer shows only the `--local` escape and "(nothing ran; exit 3)", with the exit code replaced by tail's 0. The cost and wait lines also land inside output the agent may be counting or parsing, and `CT_TEST_RUN_QUIET` is mentioned only in the script refusal.
> WHY: The agent sees the bypass command as the main instruction and takes it, or reads a zero exit as a run that happened. A JSON-reporter pipe breaks on a line the agent did not expect.
Outcome: changed — the whole-suite answer puts "nothing ran" first and ends on the instruction to name test files, with the override no longer last; the skills' rule says to type a test command on its own (storyboard Scene 3 The whole suite, Scene 7 step 5)

## 2.4 — user — minor
> NOTE: minor
> WHERE: Scene 6, "What makes it recur"
> NOTE-TEXT: The daily line goes to one session per repository per day, and that session "relays" it. On a machine with 20-24 sessions, most of them unattended pipeline runs, the storyboard does not say what such a session does with the line or how it reaches the maintainer.
> WHY: The day's one notice is spent in a session nobody reads, so the sweep recurs only when an attended session happens to start first, and expensive files stay unfiled.
Outcome: changed — as 2.25: the notice prints at every session start while it holds (storyboard Scene 6, What makes it recur)

## 2.5 — user — minor
> NOTE: minor
> WHERE: Scene 5, "The readout of the measure's first 14 days proposes a figure for each repository"; goal on the budget
> NOTE-TEXT: No scene shows the readout: who produces it, where the maintainer sees it, or how a repository outside the measure (`shop-api`, terminal-config) gets a proposal. The OVER line also appears only when the run closes, and nothing says what the maintainer or agent is meant to do on seeing it.
> WHY: The ceiling ships at 0 and stays there in any repository whose maintainer never meets a proposal. The budget then reads "no ceiling set" indefinitely and removes no work.
Outcome: changed — the sweep's report carries the test cost per pipeline run and a suggested ceiling for any repository it runs in; a run over the ceiling is listed where a run over verify-minutes is listed, and nothing is asked of the agent (storyboard Scene 6, Scene 5; Frame, Goals)

## 2.6 — user — minor
> NOTE: minor
> WHERE: Scene 8, "No permission rule, in a session that cannot ask"; Scene 4, missing-declaration lines
> NOTE-TEXT: When the key is declared but the rule is absent, a headless agent gets the harness's denial for `~/.claude-tweaks/bin/test-run -- ...`, a command it never typed, with no word on why or what fixes it. The verify report names a missing key and an uncovered check, but never a missing rule.
> WHY: Every test run in that session fails opaquely. The agent either stops testing or hunts for a spelling that is not routed, and the maintainer has no report line pointing at the one-line fix.
Outcome: changed — when the session cannot ask and no settings file holds the rule, the hook does not route; the call runs as typed and is logged as unrouted with that reason; init's update mode has a row for a key without the rule (storyboard Scene 2, Scene 1)

## 2.7 — smallest — minor
> NOTE: minor
> WHERE: Scene 3, "The whole suite" (the exit 3 answer under `localRuns: on-request`), and Scene 7 step 1
> NOTE-TEXT: No goal asks the path to refuse a run. Goal 4 gives it three duties (slot, bound, record) and goal 5 only has the skills state the whole-suite rule. The smallest version runs a typed whole suite on the full lane, bounded and recorded, as Scene 3 already does in a repository without `localRuns`. Dropping the refusal loses the only enforcement that reaches an agent that never loaded a skill.
> WHY: The refusal ships with routing, so it is live in both windows of the measure. The measure, which says it tests the rule, the budget and the sweep, then cannot show what the refusal removed, and an existing `localRuns` value gains a blocking effect on typed commands that the frame never names.
Outcome: changed — the answer is kept, because the frame's rule is that the whole suite runs only through the gate and Decision 0032 already keeps CI-covered suites off the machine; it now turns on in the release that puts the rule in the skills, after the first window, so the measure sees it, and the frame names it (storyboard Scene 3 The whole suite, Scene 7 step 5; Frame, Goals and Measure)

## 2.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 2, the second refusal (a scratch script that starts tests itself), with `CT_TEST_RUN_QUIET` and the bypass count in Scene 6
> NOTE-TEXT: The smallest version refuses only the wrapper shapes (`timeout`, `bash -c`, `xargs`) and lists a script that starts tests under Scene 8, beside the undeclared spelling that already passes unmeasured. That drops the script reader, the tracked-file test, the 256 KB rule and `CT_TEST_RUN_QUIET`. Dropping it loses slot-taking and cost lines for looped runs from a scratch script, such as a mutation loop.
> WHY: This is the one part that does work on Bash calls that are not test runs: every `node x.js` or `bash x.sh` needs a tracked-or-not answer and a file read. The storyboard does not say how that answer is reached without a process start, and coverage stays partial anyway (an unreadable script, or a script that starts another script, is allowed).
Outcome: changed — the boundary is by location: the hook reads only a script outside the checkout, decided by a path comparison and one file read with no process start; a script inside the checkout is not read, and that limit is stated (storyboard Scene 2, Scene 8)

## 2.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 3, "Classify" and "Slot": the subset lane and the "unknown" class
> NOTE-TEXT: The frame names two things, the suite slot and the quick lane from the non-goal on 5761; the storyboard has three lanes and does not say whether the subset lane exists today. The smallest version that keeps the anti-goal on short runs is two-way: a quick run, and everything else on the suite slot. Dropping the subset lane loses a five-file run's ability to start while a whole-suite run holds the full slot.
> WHY: If the subset lane is new, it adds a slot pool and a third classifier outcome that no goal needs, and it sits against the non-goal on changing slot counts.
Outcome: changed — the storyboard states that the full and subset lanes exist today and the quick lane comes with #5761, and that this order adds no lane and changes no slot count (storyboard Scene 3 Slot)

## 2.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 1, `workerEnv` beside `via` and `CT_TEST_WORKERS`
> NOTE-TEXT: The declaration carries three ways to hand a runner the worker bound: `CT_TEST_WORKERS` always set, `workerEnv` variables, and `{workers}` in `via`. The smallest version keeps `CT_TEST_WORKERS` and `via`, with an env-reading runner declaring `via` if it can carry an assignment, which the storyboard leaves unsaid. Dropping `workerEnv` loses a one-line declaration for runners such as vitest.
> WHY: Every key shipped in `verify-scope.json` is a contract that older and newer builds both read and that can only be removed by expand-contract, so a redundant key costs more than its build.
Outcome: declined — an assignment written inside `via` does not work under Windows' shell, which the gate uses there, so `workerEnv` is the form that works everywhere; the storyboard says when each is used

## 2.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 6, the "Runs of several files, not split per file" table and the 10-run list in the script's object
> NOTE-TEXT: Goal 3 asks the sweep to name test files and file them as issues; the multi-file table produces no finding and files nothing. The smallest version drops it and keeps the "Not ranked" line. Dropping it loses the view of how many core-hours sit in runs the sweep cannot attribute (the gate's unit check, `npx vitest run src/`).
> WHY: It widens the script's output contract and the sweep's report for a reading no goal or measure uses; the budget line in Scene 5 already names each run's most expensive multi-file command.
Outcome: declined — runs of several files are the load the order's evidence measured (one whole-suite run led 11 of 22 windows), and these ten rows are the maintainer's only view of them

## 2.12 — ownership — serious
> NOTE: serious
> WHERE: Scene 3 "Bound" and "One owner when runs nest", Scene 4 third bullet, against the goal "one plugin path"
> NOTE-TEXT: Two parts take the slot, set the bound and write the cost line (`test-run` and `verify.js`), but `workerEnv`, `via` and the classifier are described only as the path's. The gate's check command "is not routed a second time", so nothing says who applies `VITEST_MAX_FORKS` or `--maxWorkers={workers}` to a gate check, or who decides the lane and file count its cost line carries (Scene 6 shows "gate: unit, full, 640").
> WHY: The gate's whole-suite check is the most expensive run and may be the one run the declared bound never reaches. Otherwise the repository must repeat the bounded command in `checks.tests`, giving the same test command two owners that drift.
Outcome: changed — the path is one module with two entries, `test-run` and `verify.js`; a gate check that starts with a declared command gets the same `via`, `workerEnv`, classifier and cost line as the same command typed (storyboard Scene 3 One path two entries, Scene 4)

## 2.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 6 "What makes it recur", against the sweep's script call and issue filing
> NOTE-TEXT: Two parts decide "over the thresholds with no issue" from different state. The sweep script reads the cost log and GitHub's open issues; the session-start hook reads `files.json` (recent one-file runs only) and an unnamed local record of what "the sweep has recorded". Nothing says who updates that local record when an issue is closed, was filed from another machine, or was withheld by `health-open-cap`.
> WHY: The hook and the sweep will disagree. The hook either prints its line every day for files the sweep will never file, or stays silent for a file whose issue was closed while its cost came back.
Outcome: changed — one function over the cost log decides which files are over the thresholds, for the sweep and the hook alike; only the sweep reads GitHub and it writes its result beside the log; the hook compares against that result and also speaks when the last sweep is over 14 days old (storyboard Scene 6, What makes it recur)

## 2.14 — ownership — serious
> NOTE: serious
> WHERE: Scene 1, `~/.claude-tweaks/bin/test-run` "the plugin writes it at session start", against Scene 7 step 2 (sessions on two builds at once)
> NOTE-TEXT: The entry is one user-level file that every session rewrites at start to point at "the installed build", while Scene 7 has sessions on different builds live together. No part owns which build the file points at. A session whose hook and `verify.js` are build N can have its routed runs executed by build N+1's path, or the reverse, and the nesting mark, the entry's flags and the cost-line shape all cross that boundary.
> WHY: The last session to start silently changes the test path under every run in flight. That is the breakage the last anti-goal forbids, and the session mark in Scene 7 covers only the hook.
Outcome: changed — the hook names its own build in the routed call, each build registers its folder at user level, and the entry starts that build's path, so another session starting on a newer build changes nothing for a run in flight (storyboard Scene 2, Scene 1)

## 2.15 — ownership — minor
> NOTE: minor
> WHERE: Goals (budget ceiling "readout"), Scene 5 last paragraph, Scene 7 steps 2 and 4, Measure
> NOTE-TEXT: No part owns three time-triggered duties: producing the readout that proposes each repository's ceiling, recording the day the first window starts, and checking that the repository hook's "had to work" note has been empty for 14 days. The goal says the readout proposes a ceiling "for each repository", but the measure covers only claude-tweaks and dispatch, so a repository like `shop-api` has nobody to propose one.
> WHY: The ceiling ships at 0 and stays there, so the budget never flags anything. The hook deletion and the before-and-after comparison then depend on someone remembering.
Outcome: changed — the readout is one script call and a part of this order with its two dates; the sweep suggests a ceiling in any repository; deleting claude-tweaks' hook is a part with its condition and the command that checks it (storyboard Scene 7 steps 2, 4 and 6, Scene 6)

## 2.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 3 "Record" (the writer, `files.json`, 30-day deletion) and Scene 2 `CT_TEST_RUN_DIRECT=1`
> NOTE-TEXT: "The writer" of the cost log is really several parts: every `test-run` in every session and worktree of the repository, `verify.js`, and whatever writes the bypass line. A bypassed call "runs as typed", so only the hook sees it, yet the hook is not named as a writer. `files.json` is rewritten rather than appended, and no part owns keeping concurrent rewrites from losing each other's updates.
> WHY: `files.json` feeds two decisions, quick-lane eligibility and the daily check. With 20-24 sessions, lost updates make both decide on stale figures, and the bypass count the sweep reports has no stated producer.
Outcome: changed — `files.json` is gone; the log is append-only with one append of under 4 KB per line; its writers are named, the hook included for unrouted and bypass lines; the slow-file rule reads the last two days of the log (storyboard Scene 3 Record and Classify)

## 2.17 — ownership — minor
> NOTE: minor
> WHERE: Scene 1 permission rule ("the rule grants exactly this"), Scene 3 `--local`
> NOTE-TEXT: What the rule grants is owned by a file the agent can edit: the entry runs whatever the working copy's `testRuns.commands` and `via` say, and which copy it reads (the worktree's or the main checkout's) is unsaid. The same rule pre-approves `test-run --local`, so the agent takes the "on-request" decision that `localRuns` gives the user, with no ask.
> WHY: In a session that cannot ask, the agent can widen its own allowance by editing `via`, and can start the whole suite locally on its own claim that the user asked.
Outcome: changed — the storyboard says the rule grants what any allow rule for a test runner grants, running the repository's code, and that the entry reads the declaration of the checkout the call runs in; the whole suite by name moves to a second entry, `whole-suite`, that the rule does not cover, so the harness asks the user (storyboard Scene 1, Scene 3 The whole suite)

## 2.18 — token-cost — minor
> NOTE: minor
> WHERE: Scene 3 "The whole suite" answer, Scene 2 refusals, Scene 7 step 5
> NOTE-TEXT: Each refusal and each "nothing ran; exit 3" answer costs a full model turn plus 100-150 tokens of text, and the lesson lasts only for that agent's context. Repository documents that say to type the bare runner are deliberately left alone, no skill states the wrapper refusals (`timeout`, `env`, `bash -c`), and a subagent with a narrow prompt loads no skill. The refusal also reprints the typed command with no cap on its length, and the whole-suite answer lists the full gate command first.
> WHY: Every fresh subagent, and every session after compaction, pays the wasted turn again, so the cost grows with the number of agents, not with the number of repositories. An agent that takes the first option runs the whole gate and reads its report where a one-file run would have done.
Outcome: changed — a refusal reprints at most 200 characters of the command, the whole-suite answer is shorter, and the skills' rule names both refusals so a skilled agent meets neither; a fresh agent with no skill still pays one turn for a refused shape (storyboard Scene 2, Scene 3, Scene 7 step 5)

## 2.19 — token-cost — minor
> NOTE: minor
> WHERE: Measure; Scene 5 totals and budget line
> NOTE-TEXT: The measure and the budget read core-seconds only. The inner-loop rule moves the choice of which files to run onto the model (searching for the test files a change can break) and replaces one run with several narrower ones, each a model turn with its own output. `testRuns` is counted in `timing.json`, but nothing compares it, or the turns spent, between the two windows.
> WHY: The design can succeed on its measure while a pipeline run costs more tokens than before, and nobody would see it.
Outcome: changed — test runs per pipeline run is a second cross-check on the measure, printed by the readout (Frame, Measure; storyboard Scene 7 step 6)

## 2.20 — token-cost — minor
> NOTE: minor
> WHERE: Scene 3 "Slot" and the wait line
> NOTE-TEXT: Lanes are machine-wide across every repository and 20-24 sessions, and the wait line itself expects calls to time out. A timed-out call costs the wasted turn, then a background start, then a wait for the result: three or more turns for one run. The storyboard gives no slot count for the subset and full lanes and no wait estimate that would let the agent start in the background the first time.
> WHY: The turn cost of waiting grows with the number of sessions on the machine, and it now reaches every typed run in every declaring repository, not only gate runs in claude-tweaks.
Outcome: accepted-risk — every typed test run in every declaring repository queues on the same machine-wide lanes with two quick slots, so with 20 or more sessions a wait can cost an agent extra turns; slot counts stay a non-goal, and the sweep and the readout report the median wait per lane so a queue that grew is visible (storyboard Scene 8, Scene 6)

## 2.21 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, the sweep's filing and its printed report
> NOTE-TEXT: The script already holds every figure, the fixed direction text and the open-issue match. The storyboard does not say whether the script files the issues and renders the table, or the model writes out each issue body and re-prints the 30-row table it just read. It also does not say how much skill and shared-contract text the sweep loads before its one script call.
> WHY: If the model does the filing and rendering, each sweep pays the table twice (read, then written) plus output tokens for each finding, for text that needs no judgement, with only `health-open-cap` as a bound.
Outcome: changed — the script prints the finished report and the finished text of each issue; the model shows the report as it is and files the issues as written (storyboard Scene 6)

## 2.22 — token-cost — minor
> NOTE: minor
> WHERE: Measure and Scene 5, "the readout of the measure's first window proposes a figure for each repository"
> NOTE-TEXT: Nothing says what produces the readout. It covers the `timing.json` of every pipeline run in two 14-day windows in two repositories, which at this session count is hundreds of files. If a session reads them, the cost grows with the number of runs.
> WHY: Unlike the sweep, the readout has no stated "one script call, one capped object" bound, so the success check and the ceiling proposal may each cost a large read.
Outcome: changed — as 2.15: the readout is one script call per repository that prints one short object (storyboard Scene 7 step 6)

## 2.23 — token-cost — minor
> NOTE: minor
> WHERE: Scene 4, the "testRuns: not declared" and "starts with no declared command" lines
> NOTE-TEXT: These lines print on every verify report, which is at least twice per pipeline run, in every repository that has not declared the key, with no once-per-day or once-per-run bound like the session-start line has. They carry an instruction (`Propose the key: /claude-tweaks:init`) to an agent mid-run that cannot act on it.
> WHY: A repository that never adopts the key pays the lines on every gate run indefinitely, and an agent may spend turns relaying or acting on them inside an unrelated build.
Outcome: changed — the gate prints nothing about the key; `report.json` records it, and the line prints once per pipeline run at close, only when the run had test-like calls that were not routed (storyboard Scene 4, Scene 5)

## 2.24 — introduction — serious
> NOTE: serious
> WHERE: Scene 1, the entry `~/.claude-tweaks/bin/test-run` ("the plugin writes it at session start, at user level, and it starts the installed build's test path"), against the anti-goal on runs in flight on the previous release
> NOTE-TEXT: One user-level entry is shared by every session on the machine and rewritten at each session start, while the hook that routes into it belongs to each session's own build. The storyboard says nothing about a session whose hook is from one build and whose entry was last written by another. It also leaves unsaid what happens when a session gets the routing hook without a session start on that build, so the entry is not there.
> WHY: The first release is safe because older builds do not route. From the second release on, an in-flight session's typed test command can land in a path that reads its arguments differently, or in a missing file, and the anti-goal covers only `verify-scope.json` keys.
Outcome: changed — as 2.14; the hook also checks that the entry and its build's registration are there before it routes, writes them if not, and does not route if it cannot (storyboard Scene 2)

## 2.25 — introduction — serious
> NOTE: serious
> WHERE: Scene 6, "What makes it recur" (the session-start line, at most once a day per repository)
> NOTE-TEXT: The only thing that makes the sweep recur is one line, printed once a day, in whichever session happens to start first in that repository. With 20-24 sessions, most of them pipeline runs, subagent-driven or headless, nothing says that session has a maintainer reading it. Nothing says the line is repeated or shown anywhere else if nobody acts on it.
> WHY: The day's notice can be used up by an unattended session, so the maintainer never learns a file crossed the threshold and the "recurring sweep" goal silently does not recur.
Outcome: changed — the check is computed at most once a day and its line prints at the start of every session, attended or not, for as long as it holds, like the plugin's other session-start notices; running the sweep clears it (storyboard Scene 6, What makes it recur; Frame, Goals)

## 2.26 — introduction — minor
> NOTE: minor
> WHERE: Scene 1 permission rule, Scene 4 missing-declaration lines, Scene 8 "No permission rule, in a session that cannot ask"
> NOTE-TEXT: A repository can have the key without the rule (rule declined, or kept in a local settings file). The hook still routes there, and no report line says the rule is missing; the verify report checks only the key and command coverage. The gate keeps working because `verify.js` is not routed, so the half-installed state stays invisible.
> WHY: In a headless session, every typed test command that was allowed under its own name the day before is now refused by the harness. The only way out the storyboard gives the agent is `CT_TEST_RUN_DIRECT=1`, which teaches it to bypass.
Outcome: changed — as 2.6: a session that cannot ask is not routed without the rule and the miss is logged and counted; init's update mode has a row for a key without the rule (storyboard Scene 2, Scene 1)

## 2.27 — introduction — minor
> NOTE: minor
> WHERE: Scene 7 steps 1, 4 and 5, with Scene 3 "The whole suite"
> NOTE-TEXT: From the day a `localRuns: on-request` repository declares the key, a bare `npm test` stops running and exits 3. The build and test skills state the narrowest-test rule only after the first 14-day window. In between, plans already written, other plugins' skills and repository documents still tell agents to run the bare command and expect a pass.
> WHY: For two weeks or more the only introduction to the new habit is a non-zero exit and its message, which an agent following "run npm test, expect pass" can read as a failing step, and which points inner-loop agents at the full gate command.
Outcome: changed — as 2.7: the whole-suite answer and the skills' rule turn on in the same release, after the first window; until then a typed whole suite runs on the full lane (storyboard Scene 3 The whole suite, Scene 7 step 5)

## 2.28 — introduction — minor
> NOTE: minor
> WHERE: Scene 4 "testRuns: not declared", Scene 7 step 1, Scene 8 "A spelling nobody declared", against Why now
> NOTE-TEXT: Outside the three named repositories, the only way anyone learns the key exists is a line in the verify report, and nothing says that line reaches the maintainer rather than only the agent running the gate. After adoption, a spelling init did not propose passes unrouted and "nothing notices".
> WHY: The stated reason for doing this now is that other repositories should not grow the load unseen, yet a repository with no key or an incomplete first declaration keeps exactly that unseen load.
Outcome: changed — as 2.2: test-like calls are noticed in any repository with a verify declaration, with or without the key, and the run's closing lines tell the maintainer and name init (storyboard Scene 2, Scene 5, Scene 7 step 1)

## 2.29 — introduction — minor
> NOTE: minor
> WHERE: Scene 3 "Slot" (lanes and slots belong to the machine), with Scene 7 step 2
> NOTE-TEXT: Scene 7 covers the guard during the switch but not the slots. It is unsaid whether a session still on the previous build, and its gate runs, draws on the same machine-wide quick, subset and full slots or on whatever slots it used before.
> WHY: If the two builds count slots separately while both are live, the machine runs more concurrent test runs during the switch than either scheme allows, which is the saturation this order exists to remove.
Outcome: changed — the storyboard states that the slots are the same machine-wide lock folders every build has used since the gate got its slot, so a session on an older build queues in the same lanes (storyboard Scene 3 Slot)
