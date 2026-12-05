# Perspective notes — round 3
Status: done

## 3.1 — user — serious
> NOTE: serious
> WHERE: Scene 3, Classify table and the slow-file rule, against the anti-goal that a short inner-loop run must not wait behind a long run
> NOTE-TEXT: The narrowest runs an agent types do not reach the quick lane. `npx vitest run -t "adds tax"`, one file after a flag that takes no value (`npx vitest run --coverage src/cart/total.test.ts`), and a file typed from a package folder that the root `files` globs do not match all read as unknown and take the one machine-wide subset slot. A slow file also holds a quick slot until five one-file runs of it are in the log. The cost line gives a reason only in the slow-file case, so the agent is never told that word order or a flag moved its run.
> WHY: An agent following "run the narrowest test that can fail" queues behind another session's 212-file run and cannot see how to retype the command, which is the wait the anti-goal forbids.
Outcome: changed — an existing declared test file counts wherever it stands in the call, paths are read from the folder the call runs in, one slow run is enough to leave the quick lane, and a run that named something and is not quick is told why before the runner starts; with 3.18 a quick run never waits long (storyboard Scene 3 Classify and Slot)

## 3.2 — user — serious
> NOTE: serious
> WHERE: Scene 3, The whole suite; Scene 7 step 5; Scene 1, what init proposes
> NOTE-TEXT: An agent whose repository documents say to run the bare runner gets "Nothing ran (exit 3)" in every session, because those documents are not rewritten. A session that cannot ask has only the gate command left, which runs the same suite plus the other checks. A user who is present in such a session and asks for the whole suite by name cannot get it, and is not told what to change. Init's proposal in Scene 1 does not say that accepting `testRuns` beside `localRuns: on-request` will later stop typed whole-suite runs after a plugin update.
> WHY: The answer can turn a whole-suite run into a larger gate run instead of a narrower one, and the maintainer meets a behaviour change they never agreed to at the moment they accepted the key.
Outcome: changed — the whole-suite answer applies only to a typed command that starts with the check command of a suite CI covers in a `localRuns: on-request` repository, where the gate takes CI's verdict; every other typed whole-suite run takes the full lane; init's proposal says what accepting the key changes (storyboard Scene 3 The whole suite, Scene 1; Frame, Goals)

## 3.3 — user — minor
> NOTE: minor
> WHERE: Scene 3, Slot and the wait line; Scene 8, "Many sessions, few slots"
> NOTE-TEXT: With 20 to 24 sessions, the frame's own case, a wait that outlasts the call is the usual experience and not an edge. The storyboard does not say whether a timed-out foreground call keeps its place in the lane. It does not say whether the agent sees the wait line before the timeout. Nothing at Scene 1 tells the maintainer that declaring the key puts this repository's runs behind every other repository's runs.
> WHY: An agent that retries in the foreground can time out repeatedly with nothing run, and the user sees a build that stalls on test calls without knowing the declaration caused it.
Outcome: changed — as 3.18; the storyboard says a call that ends while waiting loses its place, the skills tell agents to start a larger run in the background, and init's proposal says the lanes are shared by every repository (storyboard Scene 3 Slot, Scene 1, Scene 7 step 6)

## 3.4 — user — minor
> NOTE: minor
> WHERE: Scene 3, the trailing `test-run:` line on stderr; Scene 2, the routed `2>&1 | tail -20` row
> NOTE-TEXT: Agents commonly end a test call with `2>&1 | tail -n`, and the routed call keeps that pipe. The cost line, and the two wait lines when present, then take the last places in the tail and push the runner's own summary out. `CT_TEST_RUN_QUIET=1` is mentioned only in the scratch-script refusal.
> WHY: An agent that typed `| tail -3` to read pass or fail gets a lane and core-seconds figure in its place and has to run the test again.
Outcome: changed — the path prints nothing after the runner's output: no cost line and no quiet variable; it prints one line before the runner starts only when the run waited or did not get the quick lane (storyboard Scene 3)

## 3.5 — user — minor
> NOTE: minor
> WHERE: Scene 6, "What makes it recur" and the session-start line
> NOTE-TEXT: The line prints in every session, attended or not, until someone runs the sweep, and it ends with a slash command. The storyboard does not say whether an unattended agent should run the sweep and file issues itself, or only relay the line. With 20 or more sessions a day the maintainer gets the same line in each one, for each repository.
> WHY: Either unattended agents act on a line that reads like an instruction, or the maintainer learns to skip a notice repeated twenty times and the sweep does not recur.
Outcome: changed — the session-start lines carry the plugin's standing wording: relay once, the user decides, do not run it yourself (storyboard Scene 6, What makes it recur)

## 3.6 — user — minor
> NOTE: minor
> WHERE: Scene 5, the "test runs not routed" and "testRuns: not declared" lines; Scene 6, the report header; Scene 5 and 6, the `npx vitest run src/` rows
> NOTE-TEXT: The spelling to add and the missing-key message appear only in a pipeline run's closing lines; the sweep header gives a bare count ("7 calls not routed") with no spelling and no next step. A person who works in plain sessions in `shop-api` is never told. Separately, the examples show `npx vitest run src/` as a 212-file subset run although `files` is `src/**/*.test.ts` and the gate's unit check has 640 files, so a reader cannot tell whether that command is the whole suite and would be answered, not run.
> WHY: Unrouted runs stay unseen for the users least likely to notice them, and an agent that narrows `npm test` to `src/` cannot predict from the storyboard whether it will run.
Outcome: changed — the sweep's printed lines and a session-start line name the unrouted spellings and the next step, also outside pipeline runs; the example run is `npx vitest run src/checkout/` with 212 of 640 files (storyboard Scene 6, Scene 5)

## 3.7 — smallest — minor
> NOTE: minor
> WHERE: Scene 3, Record: the per-file tag (`perFile`, the 10 most expensive files of a larger run) and its use in Scene 6
> NOTE-TEXT: The goal asks the sweep to name the files "it can attribute a cost to", and runs that named one file alone already do that. The per-file tag is a second measuring mechanism (CPU per test-file process, not only a count of starts) that the storyboard already has to live without for vitest, and everywhere if the counter misses its 2% bar. Dropping it loses the ranking of files that only run inside larger runs in `node --test` repositories, which are the two with the load.
> WHY: The order carries a per-process CPU attribution path whose absence it must tolerate anyway, and it adds work to every test process against the "no meaningful load" anti-goal.
Outcome: declined — the order names per-test-file process counts as the prior art to build on, and the two repositories with the load run one process per test file, where whole-suite gate runs hold most of the cost

## 3.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 2, the second refusal shape (a scratch script outside the checkout is read for declared commands) and `CT_TEST_RUN_QUIET`
> NOTE-TEXT: The goal's "a shape the hook cannot route is refused" is met by the wrapper refusal alone (`timeout`, `bash -c`). Script reading covers only scripts outside the checkout, while Scene 8 says a script inside the checkout is never read, so "every test run" is unmet either way. Dropping it loses the slot, bound and cost record for runs started from scratch scripts, such as loops that run one file many times.
> WHY: Matching declared words in script text is the main source of wrong refusals (a script that only mentions `npm test`), each costing an agent a turn in every declaring repository, for partial coverage.
Outcome: declined — decided in rounds 1 and 2: a scratch script that loops over test runs is the measured top offender, and the one-variable way out covers a wrong refusal

## 3.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 3, Classify: "Or it is part of a test file's path, which is how vitest and jest read a bare word"
> NOTE-TEXT: The smallest classifier counts arguments that are existing files or directories against `files`, and sends everything else to the "unknown, subset lane" default the storyboard already defines. The bare-word rule applies one runner family's reading to every repository; `node --test`, the runner in the claude-tweaks example, does not read a bare word that way. Dropping it loses only the quick lane for `npx vitest run total`-style runs, which then take the subset lane.
> WHY: Each typed run with a bare word needs a walk of all declared test files and a substring match, for repositories the frame does not name; where the runner reads it differently, the lane is chosen from a wrong reading.
Outcome: declined — without the bare-word reading the normal vitest and jest way of naming one test leaves the quick lane (note 2.1); where a runner reads the word differently, the only effect is the lane

## 3.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 6, "What makes it recur": the second condition for the session-start line (files over the thresholds and the last sweep more than 14 days old)
> NOTE-TEXT: The goal names one condition: a file is over a threshold that the last sweep did not cover. The second condition is not in the goals, and the storyboard does not say what a repeat sweep does for files already filed, since an issue keyed by path files nothing twice. Dropping it loses a reminder when an issue was closed without the file getting cheaper, if that is its purpose.
> WHY: Every session in a repository with known, already-filed expensive files prints the notice again every 14 days until someone runs a sweep that may file nothing.
Outcome: changed — the storyboard says why the 14-day condition exists and what a repeat sweep does: it refiles a file whose issue was closed while it stayed over the thresholds, and otherwise records its date so the line goes quiet (storyboard Scene 6)

## 3.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 6 report: the table "Runs of several files, not split per file"; Scenes 6 and 7: median wait per lane in the sweep header and the readout
> NOTE-TEXT: No goal needs the multi-file table: the sweep files test files, and these rows produce no finding. Median wait per lane is not in the measure or its two cross-checks, and the wait log belongs to the non-goal #5761. Dropping the table loses the maintainer's view of what the gate's own checks cost in the window; dropping the wait figures loses the only stated check on the "short run must not wait" anti-goal, so that one may be worth keeping and saying why.
> WHY: The report and the readout carry figures that nothing acts on and no goal names, which widens what the sweep script and the readout must compute and keep stable.
Outcome: declined — the multi-file table shows the load the order's evidence measured (note 2.11), and the wait figures are the only check on the anti-goal that a short run must not wait; the report now says so

## 3.12 — ownership — serious
> NOTE: serious
> WHERE: Scene 7 step 2 (repository hook stands down in a marked session), against Scene 2 (when the plugin hook does not route)
> NOTE-TEXT: The stand-down is decided once per session by a mark that means "this build routes test runs". Whether a call is actually guarded is decided per call by the Bash hook, which leaves it as typed when the session cannot ask and lacks the permission rule, or when it cannot write the entry. Step 2 gives claude-tweaks the key but does not say it gets the rule.
> WHY: A marked session whose calls are not routed has neither guard, so "none has no guard" is false in the repository with the load. The repository hook's note stays empty in exactly those sessions, so the 14-day deletion condition passes while the guard is absent.
Outcome: changed — claude-tweaks' hook asks the session's plugin build, call by call, whether it routes this call, using that build's own decision function, and stands down only when it does; claude-tweaks gets the permission rule in the same change as the key (storyboard Scene 7 step 2; Frame, Goals)

## 3.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 3, the `whole-suite` entry ("on request of the user only")
> NOTE-TEXT: No part of the plugin owns the decision that the user asked for the whole suite. It is left to the harness's permission prompt, which exists only because the Scene 1 rule does not cover the entry. A session mode that approves without asking, or one "always allow" click, removes it, and the answer itself prints the exact command to the agent.
> WHY: In those sessions the agent types the printed command and the whole suite runs as before. The whole-suite answer then removes no work, and nothing shown records how often that happened, so the measure cannot tell.
Outcome: changed — every whole-suite answer and every run through `whole-suite` is logged and counted in the report and the readout, and the storyboard says plainly that the harness's prompt is the only check and that allowing the entry for good is the user's decision (storyboard Scene 3, Scene 6, Scene 8)

## 3.14 — ownership — minor
> NOTE: minor
> WHERE: Scene 2 (the hook "reads the declaration") against Scene 1 (the entry runs only commands "declared by the checkout the call runs in"), and Scene 5's sum by worktree
> NOTE-TEXT: Two parts each decide whether a call is a declared test command, and the storyboard does not say they read the same declaration. The hook decides before the call starts; the entry decides from the checkout the call lands in after any `cd`. The hook's unrouted and bypass lines likewise have no stated owner for their worktree field, which the timing derivation sums by.
> WHY: A call that changes into another worktree or repository can be routed by the hook and then refused by the entry, with no designed message. Unrouted counts can also land in the wrong run's total or the wrong repository's log.
Outcome: changed — the entry reads the declaration of the checkout the call starts in and has a designed answer when the command is not declared there; the hook writes its lines with the session's checkout as worktree (storyboard Scene 2, Scene 3 Record)

## 3.15 — ownership — minor
> NOTE: minor
> WHERE: Scene 6 report line "Pipeline runs: 64 · test cost per run … suggested figure", against Scene 3 (cost line carries no pipeline run id), Scene 5 and Scene 7 step 6
> NOTE-TEXT: The timing derivation owns the tie between a cost line and a pipeline run, and it lands only in `timing.json`. The sweep is said to read only the cost log and GitHub, yet prints per-pipeline-run medians and the suggested ceiling. The readout reads only `timing.json` yet prints median wait per lane, which the shown totals do not hold.
> WHY: Each of the two scripts must either read the other's source or re-derive a figure it does not own. The ceiling the maintainer sets and the measure's median can then be computed two ways and disagree.
Outcome: changed — one script, `test-cost.js`, with the verbs `sweep` and `readout` and the same functions; per-file and wait figures come from the cost log and the wait log, per-pipeline-run figures and the suggested ceiling from `timing.json` in the readout (storyboard Scene 6, Scene 7 step 5)

## 3.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 3, Slot ("Lanes and slots belong to the machine" and "one slot per lane unless a repository declares more")
> NOTE-TEXT: The lane is owned by the machine, but its slot count is declared by a repository. Nothing says whose count applies when two repositories that share the same lock folders declare different counts.
> WHY: The effective count depends on which repository's session asks. One repository's sessions can take a second slot while another's treat the lane as full, and the answer to the "what is a slot keyed by" question (issue 5169) stays half-given.
Outcome: changed — the storyboard states that a run takes a slot under its own repository's count, as today; making the count a machine setting is left outside this order (storyboard Scene 3 Slot)

## 3.17 — ownership — minor
> NOTE: minor
> WHERE: Scene 2, the entry and `~/.claude-tweaks/builds/` registrations; Scene 3, the `whole-suite` entry
> NOTE-TEXT: The user-level entry and the per-build registration are written by session start and again by the Bash hook, from every build. No part owns replacing an entry whose text differs, removing an old build's registration, or checking that the `whole-suite` entry exists (the hook's check names only `test-run`).
> WHY: A scratch script that hard-codes `-b 6.190.0`, or the printed whole-suite command, can point at an entry or build that no part guarantees is there. The failure would come from the shell and not from the plugin.
Outcome: changed — one function owns the two entries and the per-build registrations, writes what is missing, replaces an older entry and removes a registration whose build is gone; a call that names a build no longer installed runs on the newest one and says so (storyboard Scene 2)

## 3.18 — token-cost — serious
> NOTE: serious
> WHERE: Scene 3 "Slot" (the wait line) and Scene 8 "Many sessions, few slots"
> NOTE-TEXT: A wait that outlasts the call costs the agent the timed-out call, a background restart and at least one more turn to collect the result, and each of those turns re-reads the session's whole context. This cost grows with the number of sessions, since the lanes are machine-wide, the subset lane has one slot, and every run the path cannot read lands in it. Nothing bounds it, and the only figure reported is a median wait per lane, which hides the tail that times out.
> WHY: At the 20-24 sessions the problem statement describes, the design can turn CPU saturation into extra model turns in every repository that declares the key, and no report would show it.
Outcome: changed — a quick run waits at most 20 seconds for a quick slot and then starts without one, still bounded and recorded; the skills tell agents to start a run of five or more files in the background; the report gives median and 90th percentile waits and the calls that ended while waiting (storyboard Scene 3 Slot, Scene 6, Scene 7 step 6; Frame, Non-goals)

## 3.19 — token-cost — minor
> NOTE: minor
> WHERE: Measure and its cross-checks; Scene 5 `totals`; Scene 6 header line
> NOTE-TEXT: The measure is core-seconds, and the one cross-check that stands in for model turns counts test runs only. The turns the design itself adds that are not runs are counted nowhere: a whole-suite answer (exit 3), a refusal, and a call that ended while waiting for a slot. The log and the sweep header count only bypasses and unrouted calls.
> WHY: The measure can read as a win while tokens per pipeline run go up, and the readout has no figure that would say so.
Outcome: changed — refusals, whole-suite answers, whole-suite-by-name runs, bypasses and waits that ended a call are logged, and the report and the readout print them as the turns this cost agents (storyboard Scene 2, Scene 3 Record, Scene 6, Scene 7 step 5; Frame, Measure)

## 3.20 — token-cost — minor
> NOTE: minor
> WHERE: Scene 3 "The whole suite" and Scene 7 step 5 ("Repository documents that tell agents to type the bare runner are not rewritten")
> NOTE-TEXT: In a `localRuns: on-request` repository, every session and every subagent that follows such a document, or never loaded the build or test skill, pays one wasted turn plus the answer text, which carries two full install paths. The answer then leaves the agent to work out which test files to name, and does not offer a declared `picksFiles` command where the repository has one. Nothing records how often the answer was given.
> WHY: The cost recurs per agent for the life of the repository instead of once, and the file-picking moves from the machine to model reasoning, with no count that would prompt anyone to fix the document.
Outcome: changed — the answer is shorter, offers the repository's own `picksFiles` command where one is declared, and is counted; documents are still not rewritten (storyboard Scene 3 The whole suite)

## 3.21 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, "The model reads that output, shows the report as it is, and files the issues as written"
> NOTE-TEXT: The model is a courier here: it takes in the report and every issue text as tool output, then writes the report and each issue body out again as output tokens. The script already talks to GitHub to read open issues, yet the storyboard does not say the bodies reach the filing call as files rather than retyped text. The per-sweep cost is bounded only by the 20-row list and `health-open-cap`.
> WHY: Each finding is paid for twice at every sweep, output tokens being the dearer side, and a retyped body can drift from what the script wrote.
Outcome: changed — the script files the issues itself and writes the report to a file; the model shows three lines and files issue texts from files, unchanged, only where the script cannot reach GitHub (storyboard Scene 6)

## 3.22 — token-cost — minor
> NOTE: minor
> WHERE: Scene 2, the scratch-script refusal (`CT_TEST_RUN_QUIET=1`), with Scene 3's cost line and wait line
> NOTE-TEXT: A script that loops over runs through the entry prints one cost line per run unless the agent opts out. The storyboard does not say whether the opt-out also silences the two-line wait message, which can print on every iteration when the lane is busy. The same lines land inside a kept `2>&1 | tail -20`, where they take places from the runner's own last lines.
> WHY: Output the agent reads grows with the loop's length by default, and a displaced failure line costs a rerun to see it.
Outcome: changed — as 3.4: no cost line and no quiet variable; the wait message is one line (storyboard Scene 3)

## 3.23 — token-cost — minor
> NOTE: minor
> WHERE: Scene 5, "The timing derivation owns these totals" and the closing lines
> NOTE-TEXT: Scenes 6 and 7 say outright that the log and the `timing.json` files are read in code and the model sees one short output. Scene 5 does not say this for the close-of-run sum over a log that holds up to 30 days of lines of up to 4 KB each. The "not routed" closing line also lists spellings with no cap on how many.
> WHY: If any part of the close-of-run step has the model read the log, the cost grows with the repository's whole test history on every pipeline run, and the closing line grows with every undeclared spelling.
Outcome: changed — the storyboard states that the close-of-run sum is code, and the not-routed line names at most three spellings (storyboard Scene 5)

## 3.24 — introduction — serious
> NOTE: serious
> WHERE: Scene 7 step 5, read against the Measure and Scene 5's ceiling
> NOTE-TEXT: Step 5 is said to turn on the four things the measure tests, but in claude-tweaks and dispatch three of them arrive inert. The ceiling ships at 0, so the budget flags nothing until the maintainer sets it. The whole-suite answer needs `localRuns: on-request`, which Scene 7 never says either repository has or gets (and claude-tweaks' `npm test` is `picksFiles`). The sweep only files issues whose fixes are a non-goal. No step schedules the first sweep run, setting the ceiling, or declaring `localRuns` in the two measured repositories.
> WHY: The second window would then measure skill prose alone, and a flat median would read as the design failing when most of it was never switched on where it is measured.
Outcome: changed — the measure says it tests the rule and the answer, and that the budget and the sweep lower the figure only when acted on; setting the two ceilings and running one sweep in each repository are named steps; claude-tweaks' `localRuns` is stated and dispatch's part states dispatch's (Frame, Measure; storyboard Scene 7 steps 5 to 7)

## 3.25 — introduction — minor
> NOTE: minor
> WHERE: Scene 7 steps 4 to 6, and the Measure's two windows
> NOTE-TEXT: The first window's start date is written into the readout part only, so nothing holds the step-5 release until that date plus 14 days. The frame's second window, "after the last part lands", is ambiguous because the hook deletion and the readout are themselves parts that land at unrelated times. "Routing is live in both repositories" is also a fact about main, while routing follows each checkout's declaration and each session's build; runs from worktrees branched before the key, or sessions on the previous build, close inside the first window with only gate cost recorded.
> WHY: A step-5 part built as soon as it is ready leaves no baseline at all, and a baseline that undercounts inner-loop runs hides the reduction the measure exists to show, against the frame's claim that both windows record every run.
Outcome: changed — release two is blocked by the baseline readout; the second window is the 14 days after release two is live in both repositories; the readout reports how many pipeline runs recorded no routed run (Frame, Measure; storyboard Scene 7 steps 4 to 7)

## 3.26 — introduction — minor
> NOTE: minor
> WHERE: Scene 7 step 2, and the frame goal "the repository-level hook stands down wherever the plugin guard is active"
> NOTE-TEXT: The frame says "active", but the storyboard keys the stand-down on a mark set at session start. A marked session whose hook does not route (entry or registration cannot be written, per Scene 2) has no guard. A session that picks up the routing build after its start is unmarked and has two; Scene 2's write-if-missing check suggests that case exists. Nothing says the plugin guard catches every shape the repository hook catches today.
> WHY: "No session has two guards, and none has no guard" does not follow from the mechanism, and the failure lands in the one repository that carries the load, on release day, where the 14-day note cannot see it.
Outcome: changed — as 3.12: the stand-down is per call; before claude-tweaks switches, the plugin's hook must pass the repository hook's own test shapes (storyboard Scene 7 step 2; Frame, Goals)

## 3.27 — introduction — minor
> NOTE: minor
> WHERE: Scene 7 step 3 (dispatch and terminal-config "through init's update mode"), Scene 1's permission rule
> NOTE-TEXT: The key and rule arrive in the other two repositories as parts of the order, but Scene 1 has the maintainer accept init's proposal, and the rule is a permission grant in `.claude/settings.json`. The storyboard does not say who accepts it when the part is built by an agent, or that these parts are hand steps in other repositories.
> WHY: Either an unattended part stalls on a grant it cannot give itself, or an agent adds its own allow rule; and the first window cannot start until dispatch's part is done, so an unplanned human step sits on the critical path.
Outcome: changed — approving this order, which names dispatch and terminal-config, is the maintainer's acceptance of the key and the rule there; the parts apply exactly that (storyboard Scene 7 step 3; Frame, Goals)

## 3.28 — introduction — minor
> NOTE: minor
> WHERE: Scene 3 "The whole suite", Scene 7 step 5 ("Repository documents ... are not rewritten")
> NOTE-TEXT: An existing key, `localRuns: on-request`, which today only governs the gate's CI-covered suites, gains a second effect by plugin update: a typed whole-suite run stops starting and exits 3. A repository that accepted `testRuns` at step 1 is not told this is coming, init's proposal does not mention it, and repository documents that tell agents to type the bare runner stay as they are.
> WHY: The maintainer of a declaring repository learns of the change only when agents report exit 3, and every session there meets instructions that contradict the plugin's answer and spends a round trip on it.
Outcome: changed — as 3.2: the answer covers only the suites the gate already keeps off the machine, and init's proposal says it is coming (storyboard Scene 1, Scene 3)

## 3.29 — introduction — minor
> NOTE: minor
> WHERE: Scene 5's third closing line, Scene 7 step 1, Scene 8 "No `testRuns` key"
> NOTE-TEXT: A repository without the key learns the feature exists only from a pipeline run's closing line. Test-like calls typed outside a pipeline run are logged but surface nowhere: the sweep can name no test file there, so the session-start notice never fires. In an unattended run nobody is shown to read the closing line. Scene 7 also puts the budget line in step 5 while step 1 relies on the closing lines, so it is unclear whether the not-routed line ships in step 1.
> WHY: The frame's reason for acting now is that other repositories should not grow the load unseen; a repository worked mostly in ad-hoc or unattended sessions stays unrouted and unannounced, although the session-start channel that could say so already exists in the design.
Outcome: changed — a session-start line reports unrouted calls from release one, also in a repository without the key and for work outside pipeline runs; the not-routed closing line ships in release one too (storyboard Scene 6, Scene 7 step 1)
