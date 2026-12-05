# Perspective notes — round 1
Status: done

## 1.1 — user — serious
> NOTE: serious
> WHERE: Scene 1 (the `checks.tests` bullet), Scene 2 (`npm test` denial), Scene 3 (lane bullet), Scene 5 (budget line)
> NOTE-TEXT: The agent cannot tell where "whole suite" starts. Scene 1 says every command under `checks.tests` (so `npx vitest run`) always runs everything, Scene 3 says a run that names no file takes the subset lane, and Scene 5 shows `npx vitest run src/` with 212 files going through the path. Nothing tells the agent which test files a change can break, and forms such as `npx vitest run -t name` or `npx vitest related <src>` are not placed on either side.
> WHY: An agent unsure which files matter will name a directory and run nearly the whole suite through the path, which the Scene 5 example already shows as the run's biggest cost. The rule "the whole suite runs only through the gate" then steers nothing, and agents get denials they cannot predict.
Outcome: changed — one rule decides, read from the files a run names: no test file or directory named is the whole suite, otherwise the lane follows how many declared test files the arguments expand to; a name filter alone is the whole suite, `vitest related` with a source file is "unknown" (storyboard Scene 3, Classify table; Scene 1 `files`)

## 1.2 — user — serious
> NOTE: serious
> WHERE: Scene 3, the quick-lane wait line, against the anti-goal "a one-file inner-loop run must not wait behind a long run"
> NOTE-TEXT: The storyboard shows a quick-lane run waiting, but not how many quick slots there are, what a slot is keyed by, or what bounds the run holding it. One file can be `payment.e2e.test.ts` at 212 core-seconds. It also does not show what the agent sees when its Bash call times out while still waiting for a slot.
> WHY: With 20-24 sessions, the one-file run that started instantly yesterday now queues behind an unknown pid. An agent that times out gets no test result and no instruction, and will retry or work around the path.
Outcome: changed — slots are keyed by the machine with two quick slots, a test file whose one-file runs take over 30 seconds leaves the quick lane, and the wait line says what to do when the Bash call times out (storyboard Scene 3, Classify and Slot); the anti-goal now reads "a short inner-loop run" (Frame, Anti-goals)

## 1.3 — user — minor
> NOTE: minor
> WHERE: Scene 6 table and its "not judged" line; Scene 7 "the sweep reports gate runs only"
> NOTE-TEXT: The table reads as "the most expensive test files", but it can only rank files that were run alone or in small groups. Whole-suite gate runs and large subset runs carry no per-file figure, and how a two-to-four-file run is split is not said. In a repository with no `testRuns` key the sweep has gate runs only, so it is unclear what it can name at all, and nothing says what makes a row one of the "2 findings".
> WHY: The maintainer will read a ranking by how often agents happened to run a file alone as a ranking by cost, and issues get filed on that basis. A repository relying on the gate alone gets a sweep that cannot deliver the goal's promise.
Outcome: changed — the table says it ranks files from runs that named one file, lists runs of several files separately, names the thresholds and marks which rows are findings; without `testRuns` the sweep says it can name no file (storyboard Scene 6, Scene 8)

## 1.4 — user — minor
> NOTE: minor
> WHERE: Scene 2, the three denials and the "untouched" line
> NOTE-TEXT: Only clean hits and clean misses are shown. Not shown: a spelling nobody declared (`npm run test:unit`, `pnpm vitest`, `node_modules/.bin/vitest`), a declared command that is not a run (`npx vitest --version`, `--watch`, `list`), a command that only mentions the text (`grep "npm test"`, a commit message), or a piped or `cd … &&` form and what replacement it gets. No way out of a wrong denial is shown.
> WHY: The maintainer believes every test run is covered while undeclared spellings pass unseen and unmeasured. An agent hit by a false denial is handed a replacement command that makes no sense and has no next step.
Outcome: changed — the scene shows a version call, a mention in a commit message and a grep, an undeclared spelling, a piped `cd … &&` line, and `CT_TEST_RUN_DIRECT=1` as the way out of a wrong refusal (storyboard Scene 2)

## 1.5 — user — minor
> NOTE: minor
> WHERE: Scene 1 "no hook, no tool, no settings entry"; Scene 2 replacement commands; Scene 3 "the skills state the rule from the start"
> NOTE-TEXT: The replacement is `node "<full installed plugin path>/bin/test-run.js" -- …`, a command no existing allow rule for `npx vitest` or `npm test` covers, and whose path changes with each plugin version. Nothing says whether it runs without a permission prompt. Nothing says how an agent that follows the rule "from the start" learns the full path before its first denial, nor how a subagent that never saw the skill learns the rule.
> WHY: The person at the keyboard may be asked to approve every inner-loop run (23 in the Scene 5 example), or an unattended run stalls on the prompt. Each subagent otherwise pays one denied call to discover the command.
Outcome: changed — the hook routes a declared test command itself, so the agent keeps typing what it knows; one user-level entry whose location never changes, and one permission rule that init proposes with the key (storyboard Scene 1, Scene 2; Frame, Goals)

## 1.6 — user — minor
> NOTE: minor
> WHERE: Scene 5, the budget lines and `timing.json` totals
> NOTE-TEXT: `test-cpu-minutes 14.2 of 10` sits directly under `verify-minutes 1.0 of 37`, yet one is CPU time and the other wall time. The same quantity appears as core-s, cpuMs, testCpuMinutes, core-min and core-hours across scenes. Scene 1 declares no budget, so the reader cannot tell where "10" came from or how to change it, nor whether the gate's checks (including `types`, which is not a test) count toward it.
> WHY: A maintainer in a new repository sees OVER on a figure they never set and cannot compare with the line above it. The flag then either fires on every run and gets ignored, or is misread as wall time.
Outcome: changed — core-seconds on every surface, each budget line names its unit and its policy key, the ceiling ships at 0 (none) until the baseline readout proposes one, and `types` and `lint` are costed but not in the test total (storyboard Scene 5; Frame, Goals)

## 1.7 — smallest — serious
> NOTE: serious
> WHERE: Measure, read against scenes 1 to 3 and 6
> NOTE-TEXT: The measure is read only in claude-tweaks and dispatch, and the frame says claude-tweaks already has a guard. Between the two windows, the only parts that can lower median core-seconds there are the inner-loop rule in the skills and dispatch gaining a guard. The any-repository declaration, `workerEnv`, the init proposal, the budget flag and the sweep (whose fixes are a non-goal) cannot show in it.
> WHY: A version a fraction of this size would score the same, so the measure cannot tell whether the larger parts worked, and nothing in the frame tests the any-repository goals at all.
Outcome: changed — the Measure says it tests whether the inner-loop rule, the budget and the sweep lower the load in the two repositories that have it, and that the any-repository goals are checked by dispatch and terminal-config running on a declaration alone (Frame, Measure; storyboard Scene 7)

## 1.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 2, the scratch script denial
> NOTE-TEXT: The goal denies "a direct run of a command the repository declared". Denying `node /tmp/scratch/mutants.js` for what the file contains is a second, larger mechanism, because the guard must find and read the script behind a Bash call and match test commands in its text. The smallest version drops it and loses the bound and the cost record on runs a script starts, such as a mutation loop.
> WHY: It is the biggest piece of the guard with the weakest backing in the goals. Its boundary is unstated (shell scripts, package.json scripts, a script that calls another), so it can grow without end or deny a script that only mentions the command.
Outcome: changed — kept, because a script-started mutation loop is the measured top offender, with its boundary stated: only a script the call names, not tracked by the repository, at most 256 KB, unreadable means allowed (storyboard Scene 2)

## 1.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 1, `via` and the claude-tweaks declaration
> NOTE-TEXT: `via` exists for one repository and leaves claude-tweaks with two layers: the plugin's `test-run.js` and its own `tools/run-tests.js`, which is also listed as a declared command. If the plugin path takes the slot, sets the worker bound and records cost for `node --test`, the smallest version needs no `via`. If it does not, the storyboard never says which layer does each job there.
> WHY: The goals say one plugin path and "no hook or tool of its own", and claude-tweaks is one of the two measured repositories. A field with one user and an unstated split risks a slot taken twice, or a cost recorded twice or not at all.
Outcome: changed — kept, with the split stated: `via` only names the command the path starts, the path alone takes the slot and writes the cost line, and `{workers}` lets a runner that takes its worker count as a flag use it too (storyboard Scene 1; Scene 3, Bound and One owner)

## 1.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 2 `npm test` denial and `wholeSuite` in scene 1, against scenes 3 and 5
> NOTE-TEXT: The whole-suite denial is a second denial type keyed on a spelling, yet scene 3 lets a run that names no file through the path on the subset lane, and scene 5 shows a 212-file run going through it. The smallest version has one denial (every declared command gets the `test-run.js` replacement) and leaves the whole-suite rule to the skill text and the budget flag. It loses only the hard redirect for the marked spellings.
> WHY: The field and the second message add schema and guard code without closing the case they exist for.
Outcome: changed — `wholeSuite` and the second refusal are gone; a run that names no file is the whole suite and takes the full lane, and in a repository with `localRuns: on-request` the path points it at the gate, with `--local` when the user asked for it by name (storyboard Scene 1, Scene 3 The whole suite)

## 1.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 6, the per-file table and the "not judged" line
> NOTE-TEXT: The cost log holds one figure per run, so per-file cost is exact only for one-file runs. The table also needs a split for runs of two to four files and "per-file figures" from the runner, and no scene or declaration key shows either. The smallest sweep ranks from one-file runs only and reports the rest as not judged, losing files that only ever run inside larger runs.
> WHY: A per-runner output parser is an unstated part that no goal names, and it would have to be written again for each runner a repository uses.
Outcome: changed — no runner output is parsed and no run is split; per-file figures come from runs that named one file, and from the counter's per-file tag where the runner starts one node process per test file (storyboard Scene 3 Record, Scene 6)

## 1.12 — smallest — minor
> NOTE: minor
> WHERE: Scenes 3 to 6, process starts by program name and `testProcessStarts` in the totals
> NOTE-TEXT: The first goal asks for process starts, and the storyboard carries them on six surfaces (per-run line, cost log, report column, `report.json`, `timing.json` totals, sweep). No budget and no measure reads them, and they are `null` for any runner that is not node. The smallest version keeps the count in the cost log for the sweep alone, or records CPU only and loses the "512 git processes" kind of diagnosis in issue text.
> WHY: Counting starts by program name is likely the costliest part of measuring and the one most exposed to the anti-goal on added load, for a figure with one reader.
Outcome: changed — process starts left the per-run line, and the counter ships switched on only if it adds under 2% to a run's CPU in a measurement during the build; the report and `timing.json` keep them because the order asks for both (storyboard Scene 3, Scene 4, Scene 5)

## 1.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 1 (`via` and claude-tweaks' declaration), Scene 3, and the goal "one plugin path that takes the suite slot, applies the worker bound and records the run's cost"
> NOTE-TEXT: The storyboard shows three things that could hold the slot, set the worker bound and write the cost line: `test-run.js`, `verify.js` for gate checks, and a repository's own runner named by `via`. It never says which one does so when they nest. In claude-tweaks a typed `node --test` is steered to `node tools/run-tests.js`, which is itself a declared command and carries no `workerEnv`. No scene shows what a slot is keyed by (machine, repository or worktree), though the frame says the design answers that.
> WHY: A nested run either takes two slots and writes two cost lines, or takes none. A slot keyed per repository would also leave 20-24 sessions across repositories unbounded on the one machine the problem is about.
Outcome: changed — the outermost plugin entry (`test-run`, or `verify.js` for a gate check) takes the slot, sets the bound and writes the one cost line, and anything nested does none of it; slots belong to the machine (storyboard Scene 3, One owner and Slot; Scene 4)

## 1.14 — ownership — serious
> NOTE: serious
> WHERE: Scene 1 (`checks.tests` beside `testRuns.commands`), Scene 2 denials, Scene 3 lane rule, Scene 5 budget line, Scene 7
> NOTE-TEXT: Three parts each decide "is this the whole suite": the `wholeSuite` flag, membership in `checks.tests`, and the lane rule that sends a run naming no file to the subset lane. They disagree. `npx vitest run` is a `checks.tests` command that "always runs everything", yet the same prefix with a file is treated as a narrow run, and Scene 5 shows `npx vitest run src/` (212 files) going through the subset lane. `npm run test:e2e` is known under `checks.tests` but absent from `commands`, and with no `testRuns` key the guard is off even though `checks.tests` is known.
> WHY: "The whole suite runs only through the gate" has no single owner, so a whole-suite run can pass through the path as a subset run. The denied set also depends on which of two keys the maintainer happened to fill.
Outcome: changed — one classifier in the path owns "is this the whole suite"; `wholeSuite` is gone and `checks.tests` no longer decides; a test check no declared command covers, and a missing key, are named in the verify report (storyboard Scene 3 Classify, Scene 4)

## 1.15 — ownership — serious
> NOTE: serious
> WHERE: Scene 3 (lane choice "one to four test files", the `files` field) and Scene 5 ("212 files")
> NOTE-TEXT: The lane decision, the logged `files` list and the "212 files" figure all need something to turn a runner's arguments into a set of test files. `testRuns.commands` declares only the command prefix, and nothing says how a directory, a name filter or a non-vitest runner's arguments are read. No part owns that reading.
> WHY: A run whose single argument is a filter or directory matching hundreds of files counts as one file and takes the quick lane. That is the long run in the quick lane the anti-goal forbids.
Outcome: changed — the declaration gains `files`, the globs that name test files, and the classifier expands file and directory arguments against them; a name filter is not a file (storyboard Scene 1, Scene 3 Classify)

## 1.16 — ownership — serious
> NOTE: serious
> WHERE: Scene 3 cost-log line (`run`, `worktree`), Scene 5 `timing.json` totals and budget lines, and the measure
> NOTE-TEXT: Nothing shown owns tying an inner-loop run to a pipeline run: the log line carries a `run` id, but no scene says where `test-run.js` gets it or what happens to a line with none. Nor does anything say which part computes `timing.json`'s totals: from the shared cost log, or from `report.json`. It is also unstated whether the gate's `unit` check is counted under verify-minutes, test-cpu-minutes or both.
> WHY: The measure is read from these totals. Unattributed runs fall out of every budget, and gate checks can be counted twice or not at all, so the before/after comparison is not trustworthy.
Outcome: changed — the timing derivation owns the totals: at run close it sums the cost-log lines from the run's worktree within the run's lifetime, so a line needs no run id; a gate test check counts its wall time under verify-minutes and its CPU under the test total; a run outside any pipeline run enters no total (storyboard Scene 5, Scene 3 Record)

## 1.17 — ownership — serious
> NOTE: serious
> WHERE: Scene 6 table and "not judged" line, against the Scene 3 log schema and Scene 7 "the sweep reports gate runs only"
> NOTE-TEXT: The sweep's output is cost per test file, but every producer shown writes one total per run or per check. No field in the log or `report.json` carries per-file figures, and "whose runner gave no per-file figures" implies a per-file source that no scene declares or owns. Runs of two to four files are neither split nor listed as not judged.
> WHY: Gate runs are whole-suite, so in a repository without `testRuns` the sweep can name no file. Elsewhere the costliest multi-file runs are the ones it cannot attribute, and those are what the sweep exists to find.
Outcome: changed — as 1.11 and 1.3: the per-file sources are named, runs of several files are listed unsplit, and the limit for a repository without `testRuns` or with a shared-process runner is stated (storyboard Scene 6, Scene 8)

## 1.18 — ownership — minor
> NOTE: minor
> WHERE: Scene 3 cost-log location (`<git-common-dir>/claude-tweaks-test-costs/`) and Scene 6 "A recurring `/claude-tweaks:test-health`"
> NOTE-TEXT: The cost log is state local to one clone on one machine, written by two tools, and nothing owns its retention or pruning. Nothing owns the recurrence either: what schedules the sweep and on which machine. It also files repository-wide issues from one machine's log, with "2 findings" from three rows and no stated owner of the threshold.
> WHY: A sweep scheduled anywhere but the clone holding the log reads nothing and reports a clean window. Two machines can file diverging figures for the same file, and the log grows unbounded.
Outcome: changed — the writer deletes day files older than 30 days, thresholds live in the policy key `test-health-thresholds`, and issues are keyed by file path so two machines meet in one issue (storyboard Scene 3 Record, Scene 6, Scene 8)

## 1.19 — token-cost — serious
> NOTE: serious
> WHERE: Scene 6, the sweep "reads the repository's cost log for the window"; Scene 3, the log line format
> NOTE-TEXT: Neither piece says whether a script aggregates the log or the model reads it. The example window is 1,412 lines, each carrying the full command and a `files` array that reaches 212 paths for a subset-lane run. The printed table also ends in "…" with no row cap, in a repository that may have thousands of test files.
> WHY: If the model reads the log, the sweep's token cost grows with every test run in the window and can pass a context window in a busy repository such as claude-tweaks with 20-24 sessions. Nothing in the frame or storyboard bounds it.
Outcome: changed — a gather script aggregates the log and the model reads only its capped answer (20 files, 10 runs of several files, totals); a log line carries file paths for quick runs only and a command cut at 300 characters (storyboard Scene 6, Scene 3 Record)

## 1.20 — token-cost — serious
> NOTE: serious
> WHERE: Scene 2, "A Bash call that holds no declared test command ... is untouched", and the three denial examples
> NOTE-TEXT: The storyboard shows only denials whose printed replacement fits. It does not show a call that holds a declared command without being a plain test run: `git commit -m "fix npm test flake"`, `grep -rn "node --test" docs/`, `npx vitest --version`, or `cd pkg && npx vitest run a.test.ts | tail`. No bound on repeated denials of the same agent is stated.
> WHY: A denial whose replacement cannot be pasted costs a full model turn at the session's whole context for each retry. An agent trying variants can loop with no stated stop, in every repository that declares `testRuns`.
Outcome: changed — the hook matches declared words only where a command starts, never as an argument; routing costs no turn; every command a refusal prints is accepted by hook and path; one logged way out replaces retrying variants (storyboard Scene 2)

## 1.21 — token-cost — minor
> NOTE: minor
> WHERE: Goals, "The build and test skills state the inner-loop rule"; Scene 2, first denial; Scene 3, "the agent follows from the start"
> NOTE-TEXT: The rule and the `{plugin}` path reach only an agent that loaded the build or test skill. A dispatched subagent, or a session after compaction, learns them by being denied. For the one-file case the replacement is the same command behind a fixed prefix, yet the design spends a denied call and a retyped command on it.
> WHY: Each such agent pays at least one wasted turn plus about 100 tokens of denial text. That scales with the number of subagents per build rather than being paid once.
Outcome: changed — covered by 1.5: a fresh agent is routed, not refused, and needs no skill to be routed (storyboard Scene 2, Scene 7)

## 1.22 — token-cost — minor
> NOTE: minor
> WHERE: Scene 3, the `test-run:` stderr line and the `node "{plugin}/bin/test-run.js" --` prefix; Scene 2, the scratch-script denial
> NOTE-TEXT: Every run adds the full plugin path to the command the model writes and a cost line of roughly 45 tokens to what it reads, though nothing asks the agent to act on that line. A scratch script told to "start each run through the test path" prints one such line per inner run. It is also denied only at run time, after the agent paid to write it.
> WHY: The overhead is small per run (23 runs in the example) but multiplies inside a loop: a mutation script with 200 runs puts 200 cost lines into context. No quiet mode or per-call cap is stated.
Outcome: changed — the cost line is one short line with the lane and core-seconds, the detail is in the log only, and `CT_TEST_RUN_QUIET=1` drops the line inside a script (storyboard Scene 3, Scene 2)

## 1.23 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, "files each finding as a `by:test-health` issue ... deduplicated against open ones", the "Direction:" sentence, and "recurring"
> NOTE-TEXT: A "Direction" such as "build the fixture repository once per file" needs the model to read each flagged test file. Deduplication needs the open `by:test-health` issues read on every sweep. No cap on findings per sweep, no cadence, and no cheap exit when nothing new crossed the threshold is stated.
> WHY: Fixing the files is a non-goal, so open findings accumulate and the dedupe read grows with them. A recurrence that files nothing still costs a full session in every repository.
Outcome: changed — directions are fixed texts chosen by the threshold crossed, `health-open-cap` bounds filing, the gather reports which findings already have an open issue, and a sweep with nothing over the thresholds ends after one script call (storyboard Scene 6)

## 1.24 — token-cost — minor
> NOTE: minor
> WHERE: Scene 2, the `npm test` denial pointing to `verify.js`; Scene 4, the report
> NOTE-TEXT: An agent that wanted one whole-suite answer is sent to the full gate, which also runs the type check and takes the e2e verdict from CI (201 s in the example). Neither piece says how much gate output reaches the agent's context or how the agent waits out the CI check.
> WHY: If the wait is polled or the gate prints each check's full runner output, the redirect turns one test call into several turns and a larger read each time an agent reaches for the whole suite.
Outcome: declined — the gate is unchanged by this order: one call, one line per check, full runner output on disk, and the CI verdict waited for inside the call

## 1.25 — introduction — serious
> NOTE: serious
> WHERE: Goals, "claude-tweaks moves to the plugin's guard and drops its repository-level one"; Scene 1, "deletes its repository-level hook"; Anti-goals, last item
> NOTE-TEXT: Nothing says in what order the plugin guard ships and the repository hook is deleted, or what a session still on the previous plugin build sees in between. That build ignores `testRuns`, so once the hook is gone it has no guard at all. A session on the new build before the deletion gets two guards answering with two different replacement commands.
> WHY: The compatibility anti-goal covers only the `verify-scope.json` keys, so the switch itself can leave claude-tweaks, the loudest repository, unguarded or double-denied for as long as mixed plugin versions are live.
Outcome: changed — the plugin guard ships first; the repository hook stays, stands down in a session whose plugin build routes test runs and works as today in a session on the previous build, and is deleted in a later part once it has had nothing to do for 14 days (storyboard Scene 7; Frame, Goals)

## 1.26 — introduction — serious
> NOTE: serious
> WHERE: Goals, "A repository gets all of this from its verify declaration, which `/claude-tweaks:init` proposes"; Scene 7, "A repository with no `testRuns` key: the guard is off there"
> NOTE-TEXT: The only way shown to get the key is an init proposal, and a repository that already ran init has no stated reason to run it again. Dispatch, named in the measure, is in that position. With the key missing the guard is off silently: no line in the verify report, sweep or budget output says the repository has not declared its test commands.
> WHY: The stated reason for doing this now is to catch other repositories before the load grows unseen. Every already-initialized repository stays exactly as unseen for inner-loop runs until someone happens to re-run init.
Outcome: changed — init's update mode proposes the key and the rule in a repository that already ran init, the verify report says when the key is missing, and dispatch and terminal-config get the key as parts of this order (storyboard Scene 1, Scene 4, Scene 7; Frame, Goals)

## 1.27 — introduction — serious
> NOTE: serious
> WHERE: Measure, "for the 14 days after the last part lands, against the 14 days after the measurement part lands"
> NOTE-TEXT: The measure assumes parts land in sequence, but the pieces do not say whether inner-loop runs are already written to `timing.json` in the baseline window. Until the guard and path land, they are still direct or go through the repository's own runner. If they are not written, the later window counts a class of runs the baseline never saw.
> WHY: Introducing the guard would raise the recorded median even when real load fell, so the order of introduction alone could make the result read as a regression or hide the gain.
Outcome: changed — the first window starts when routing is live in both repositories, so both windows record every run (Frame, Measure; storyboard Scene 7)

## 1.28 — introduction — minor
> NOTE: minor
> WHERE: Scene 6, "A recurring `/claude-tweaks:test-health` reads the repository's cost log"; Scene 3, cost log under `<git-common-dir>`
> NOTE-TEXT: Nothing says what makes the sweep recur in a given repository or who sets that up; Scene 1 says nothing else is installed. The log it reads lives inside one machine's git directory, so a sweep scheduled anywhere else finds no log.
> WHY: The sweep runs only when someone remembers to type it. A scheduled run off the machine would report zero findings, which reads as a clean repository.
Outcome: changed — the cost log exists only on the developer machine, so the session-start hook checks in code at most once a day and prints one line naming the sweep when a file is over the thresholds with no issue (storyboard Scene 6, What makes it recur; Frame, Goals)

## 1.29 — introduction — minor
> NOTE: minor
> WHERE: Scene 1, "no hook, no tool, no settings entry"; Scene 2, the replacement commands
> NOTE-TEXT: Every replacement is a new command shape, `node "{plugin}/bin/test-run.js" -- …` with the full plugin path. Nothing says whether existing permission allow rules for `npx vitest` or `npm test` carry over, or what an unattended session does when the new shape is not allowed.
> WHY: On day one the denied command's replacement may itself stop for a permission prompt on every inner-loop run, or be refused in a headless run. That swaps a silent direct run for an interruption.
Outcome: changed — as 1.5: one entry whose location never changes, one permission rule proposed with the key, and the case of a session that cannot ask is stated (storyboard Scene 1, Scene 8)

## 1.30 — introduction — minor
> NOTE: minor
> WHERE: Goals, "The build and test skills state the inner-loop rule"; Scene 2
> NOTE-TEXT: Only two skills carry the rule. An agent working from anything else that names the direct command learns it by being denied, once per fresh agent; examples are a plan already written, a repository's own instructions, or a subagent given a narrow prompt. The pieces do not say whether repository documents that tell agents to type `npm test` or the bare runner are updated when the key is accepted.
> WHY: The old habit stays written down beside the new guard, so the denial becomes a routine extra round trip instead of a rare correction.
Outcome: changed — no document is rewritten: a bare runner typed with files is routed, and without files the path answers with where the whole suite runs (storyboard Scene 7, Scene 3)
