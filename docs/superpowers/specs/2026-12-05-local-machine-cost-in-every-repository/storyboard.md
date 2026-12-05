# Storyboard — local machine cost in every repository

Eight scenes in `shop-api`, a repository that is not claude-tweaks and tests with vitest. Every figure is made up for the example. `{plugin}` stands for the installed plugin's folder; real output prints the full path. `6.190.0` stands for the plugin build a session runs.

## Scene 1 — The repository declares its test runs

`/claude-tweaks:init` proposes two things, and the maintainer accepts them: one new top-level key in `.claude-tweaks/verify-scope.json`, and one permission rule in the repository's `.claude/settings.json`. The repository gets no hook and no tool of its own. The proposal says what accepting changes:

```
testRuns for shop-api
  commands    npx vitest run · npm test · npm run test:e2e    (from package.json and the npm lockfile)
  files       src/**/*.test.ts    (640 files today)
  workerEnv   VITEST_MAX_WORKERS    (the worker bound for the installed vitest 5, from the plugin's table of runners)
  rule        Bash(ct-test-run:*)  in .claude/settings.json

What accepting changes in this repository:
  - A typed test command is routed through the plugin's test path: bounded and recorded.
  - A run of five or more test files queues on this machine's test lanes, which every repository shares.
  - e2e is covered by CI and localRuns is on-request. Once the plugin's inner-loop rule is released,
    a typed run of the whole e2e suite is answered with the gate and not started.

Declining records "testRuns": false in the declaration. Nothing is then routed or noticed in this
repository, and the not-routed lines stop.
```

```json
{
  "checks": {
    "types": "tsc --noEmit",
    "tests": { "unit": "npx vitest run", "e2e": "npm run test:e2e" }
  },
  "ci": { "e2e": { "workflow": "ci.yml", "job": "e2e" } },
  "localRuns": "on-request",
  "testRuns": {
    "commands": [
      { "run": "npx vitest run" },
      { "run": "npm test" },
      { "run": "npm run test:e2e" }
    ],
    "files": ["src/**/*.test.ts"],
    "workerEnv": ["VITEST_MAX_WORKERS"]
  },
  "rules": [{ "match": "src/**", "suites": "*", "static": true }]
}
```

- `commands` lists the exact leading words that start a test run in this repository. `npx vitest run` is declared; `npx vitest --version` is therefore not a test run. When two declared commands match a call, the longer one wins.
- `files` lists the globs that name this repository's test files. It is what turns a run's arguments into a count of test files (Scene 3).
- `workerEnv` names the variables this repository's runner reads its worker count from. The path sets each one to the worker bound. It works under every shell, Windows' included. Init fills `workerEnv`, or a `via`, from a table of the runners the plugin knows; the table is checked against each runner's documentation when it is built, and goes by the installed runner's version: vitest 5 reads `VITEST_MAX_WORKERS`, and older versions read other names. For a runner the table does not hold, the proposal says so in place of the `workerEnv` line: `worker bound  none known for <runner>: runs are queued and recorded, and not bounded until a via is added`.
- `ci` and `localRuns` exist today and are unchanged.
- A plugin build older than the key ignores it.

Four optional fields on a command cover the other cases:

```json
{ "run": "npx jest", "via": "npx jest --maxWorkers={workers}" }
{ "run": "npx vitest run --changed", "picksFiles": true }
{ "run": "pnpm --filter @dispatch/core exec vitest run", "from": "hub/packages/core" }
{ "run": "npm test -- --full", "suite": "tests" }
```

- `via` is the command the path starts in place of the declared words, with `{workers}` standing for the worker bound. It is for a runner that takes its worker count as a flag, and for a repository with a runner of its own.
- `picksFiles` marks a command that chooses its own test files when typed with none. Typed bare, it is not the whole suite (Scene 3).
- `from` names the folder a command's file arguments are read from, when that is not the folder the call runs in. A workspace command needs it: the third line is dispatch's, where the runner starts in the package's folder.
- `suite` names the suite under `checks.tests` that a command runs whole when typed with no test file. The fourth line is claude-tweaks', where agents type `npm test -- --full` for the suite whose check command is `node tools/run-tests.js --full`.

claude-tweaks declares its own the same way. `node --test` reads its worker count from no variable, so `via` names the repository's runner, which applies the bound the path hands it. Its `npm test` runs only the tests a change can break:

```json
"testRuns": {
  "commands": [
    { "run": "node tools/run-tests.js --full" },
    { "run": "npm test -- --full", "suite": "tests" },
    { "run": "npm test", "picksFiles": true },
    { "run": "node tools/run-tests.js", "picksFiles": true },
    { "run": "node --test", "via": "node tools/run-tests.js" }
  ],
  "files": ["tests/**/*.test.js", "tools/upstream-drift/tests/**/*.test.js"]
}
```

The permission rule is `Bash(ct-test-run:*)`. `ct-test-run` is the one command every routed test run starts through (Scene 2). It is a small launcher in the plugin's own `bin` folder. Claude Code puts that folder on the Bash tool's PATH while the plugin is enabled, so the bare name is the same in every repository and every plugin release, and nothing is installed outside the plugin. Its messages and its cost lines keep the short label `test-run`. The command runs only commands declared by the checkout the call starts in. So the rule grants the declared test commands with any arguments, which is what any allow rule for a test runner grants: running the repository's own code.

A repository that ran init before this key existed gets the same proposal, key and rule together, as a row in init's update mode. A repository that has the key and not the rule gets a row for the rule.

A repository can say no. Declining the proposal writes `"testRuns": false`: the plugin then routes nothing and notices nothing there, and none of the not-routed lines of Scenes 5 and 6 appear. A declaring repository lists a spelling that looks like a test run and is not one under `testRuns.ignore` (`"ignore": ["npm run test:data"]`), and that spelling is then neither routed nor noticed. A plugin build older than the key ignores both.

## Scene 2 — A typed test command is routed, not refused

An agent in the middle of a build types the test command it knows:

```
$ npx vitest run src/cart/total.test.ts
```

The plugin's Bash hook already runs on every Bash call. It reads the declaration, finds declared words where a command starts, and rewrites the call before it starts:

```
ct-test-run -- npx vitest run src/cart/total.test.ts
```

The agent is not refused and types nothing new. It gets the run's output (Scene 3). An agent that never loaded a skill, such as a subagent with a narrow prompt, is routed the same way.

The bare name resolves to the session's own plugin build, because each session has its own build's `bin` folder on its PATH. A session's test runs therefore go through the same build as its hook and its gate, and another session starting on a newer build changes nothing for a run in flight. There is no file outside the plugin to write, replace or clean up, and the line a refusal prints for a scratch script stays right across plugin updates. The folder comes last on the PATH, after the user's own entries, so the name is one nothing else uses. The launcher finds node the way the plugin's hook launcher does, so a session with no node on its PATH still starts it.

Where a session's shell does not find the name, the first routed call fails with `command not found`. The plugin's hook for failed Bash calls, which already runs, sees that, stops routing for the rest of that session, and says so: `claude-tweaks: ct-test-run was not found on this session's PATH, so test runs are not routed in this session. Type the command again.` The command then runs as typed and is counted as unrouted.

The same holds when auto mode denies a routed call. The plugin registers a hook for denied calls (`PermissionDenied`), which runs only on a denial. It sees a denied `ct-test-run` call, stops routing for the rest of that session, and says so in one line.

| The agent types | What happens |
|---|---|
| `npx vitest run src/cart/total.test.ts` | Routed. |
| `cd packages/api && npx vitest run a.test.ts 2>&1 \| tail -20` | Routed in place. The rest of the line is kept: `cd packages/api && ct-test-run -- npx vitest run a.test.ts 2>&1 \| tail -20` |
| `CI=1 npm test -- src/cart/total.test.ts` | Routed in place, after the assignment. |
| `npx vitest --version` | Untouched. `npx vitest run` is the declared command and this is not it. |
| `git commit -m "fix npm test flake"`, `grep -rn "npx vitest run" docs/` | Untouched. The words are an argument here, not a command. |
| `pnpm vitest run a.test.ts` | Runs as typed, and is noticed: nobody declared this spelling (below). |
| `git status`, `ls`, `npm run build` | Untouched. |

No row above starts an extra process for a call that is not a test run: the hook was already running, and reading the declaration is one small file read.

**What the hook rewrites.** It routes a declared command wherever its scanner finds one at a command position: after `&&`, `||`, `;` or `|`, after assignments, and inside a loop or a subshell. So `for f in a.test.ts b.test.ts; do npx vitest run $f; done` becomes a loop of routed runs. A line the scanner cannot read to its end, such as one whose quoting it cannot follow, is left as typed and logged as unrouted, with that reason. The hook never rewrites a line it has not read whole. It builds on the Bash filtering and rewriting the plugin's hook already does for other commands (`bash-prefilter.js`, `guard-rewrite.js`), and the rewrite is tested against real bash on every shape in this scene.

**Which declaration counts.** The declaration that counts is that of the checkout the command runs in. The hook works that out from the line: it starts from the call's folder, which the hook's payload names and which follows earlier `cd` calls, follows each `cd` or `pushd` to a literal path that comes before the command, and reads that checkout's declaration. So a session that sits in the main checkout and types `cd .claude/worktrees/flow-spec-412 && npm test` is routed by the worktree's declaration. When the hook cannot tell where the command runs, as after a `cd` through a variable or a command substitution, it leaves the call as typed and logs it as unrouted, with that reason. The hook's log lines carry the checkout the command runs in, the same one the path's lines carry.

The entry checks again, from the folder it really starts in, because the permission rule lets it start only declared commands. The two can then disagree only in a call the hook did not write, such as an old line in a scratch script. The entry then starts nothing, and answers on standard output with the closing line every not-started answer has:

```
test-run: `npx vitest run` is not a declared test command in /Users/sam/code/other (testRuns in its verify-scope.json).
test-run: nothing ran (exit 2).
```

**A test run nobody declared is noticed.** The plugin carries a short list of test runner names (vitest, jest, mocha, pytest, `node --test`, `cargo test`, `go test`) and knows a package script whose name starts with `test`. A call that starts one of these and matches no declared command runs as typed, and the hook appends one line to the cost log that names the spelling. The list is used for noticing only, never for routing or refusing. This also works in a repository that has a verify declaration and no `testRuns` key. It stops for a spelling listed under `ignore`, and for the whole repository once it has declined (Scene 1). Scenes 5 and 6 show where the count surfaces.

**A session that could not run the routed call is not routed.** When the session's permission mode is one that does not ask the user (`auto` or `dontAsk`), and none of the settings files the hook reads holds the rule from Scene 1 (the repository's `.claude/settings.json` and `.claude/settings.local.json`, and the user's settings file), the hook leaves the call as typed and logs it as unrouted, with that reason. A session that can ask is routed, and the first routed run asks for permission like any new command. The harness owns the real decision and the hook only guesses it, so it guesses toward not routing: an unrouted run is still counted, while a routed call the harness then denies is lost work.

A refusal remains for two shapes the hook can see but cannot rewrite. The first is a declared command started by another program (`bash -c`, `sh -c`, `timeout`, `time`, `nice`, `env`, `xargs`):

```
$ timeout 120 npx vitest run src/cart/total.test.ts
```

```
claude-tweaks: this call starts the declared test command `npx vitest run` from inside `timeout`,
where it cannot be routed. Type the test command on its own:

npx vitest run src/cart/total.test.ts
```

The second is a scratch script that starts tests itself:

```
$ node /tmp/scratch/mutants.js
```

```
claude-tweaks: /tmp/scratch/mutants.js starts the declared test command `npx vitest run` itself,
where it takes no test slot and nothing records what it costs. Start each run through the entry
inside the script:

ct-test-run -- npx vitest run <file>

Not a test run? Start the call with CT_TEST_RUN_DIRECT=1. The call then runs as typed and is
written to the cost log as a bypass.
```

- The hook reads a script only when the call names it as the program or its first argument, the file lies outside the repository's checkout (a scratch or temporary folder), and it is at most 256 KB. Deciding that is a path comparison and one file read, with no process start. A script it cannot read is allowed. A script inside the checkout is not read: one that starts tests is the repository's own test command and belongs in `commands`.
- Every command a refusal prints is one the hook then lets through and the path accepts. A script in which every declared command already follows the entry is allowed. A refusal reprints at most 200 characters of the typed command.
- `CT_TEST_RUN_DIRECT=1` is the one way out of a refusal that is wrong.
- The hook writes one line to the cost log for each refusal and each bypass, so both are counted (Scenes 6 and 7).

## Scene 3 — What the path does with the run

```
$ npx vitest run src/cart/total.test.ts

 ✓ src/cart/total.test.ts (14 tests) 212ms

 Test Files  1 passed (1)
      Tests  14 passed (14)
```

The agent sees the runner's own output and exit code, and nothing after them: the path prints no cost line, so a `| tail -3` still ends on the runner's summary. What the run cost goes to the cost log. The path prints one line of its own, before the runner starts, only in three cases: the run has to wait, a run that named something did not get the quick lane, or, from release two, a typed run is the whole suite. When the path starts nothing, its answer goes to standard output and ends with a line that says nothing ran, so the end of the output says so even through a `| tail`.

**One path, two entries.** The path is one module in the plugin. It classifies a run, takes the slot, applies the bound and writes the cost line. It has two entries: `ct-test-run` for a typed run, and `verify.js` for a gate check. A gate check whose command starts with a declared command gets the same `via`, `workerEnv`, classifier and cost line as the same command typed. The entry that is outermost does the work once and marks the environment of everything it starts. The mark names the entry (`CT_TEST_RUN_ENTRY`), so a repository's own runner can tell a typed run from a gate check. Anything nested that sees the mark takes no slot, sets no bound and writes no cost line: a repository's own runner named by `via`, or a `ct-test-run` that a test itself starts.

**Classify.** The path reads what follows the declared words. Nothing else decides how large a run is: not the spelling of the command, and not `checks.tests`. The classifier belongs to this order and is the only thing that turns a command's arguments into a count of test files. The lanes, their locks, their slot counts and the wait log are not this order's: they belong to the slot code that exists today and to #5761. The path hands that code the file count and the lane it asks for, and gets a slot back.

| What follows the declared words | The run is | Lane |
|---|---|---|
| arguments that name 1 to 4 test files | a quick run | quick |
| arguments that name 5 or more test files, but not all of them | a subset run | subset |
| nothing, or options only; or arguments that name every test file | the whole suite | full |
| anything else | unknown | subset |

- An argument names test files in one of two ways. It is an existing file or directory, read from the folder the call runs in or from the command's `from` folder, and names the declared test files at or under it; this counts wherever the argument stands, so `npx vitest run --coverage src/cart/total.test.ts` is a quick run. Or it is part of a test file's path, which is how vitest and jest read a bare word: `npx vitest run total` names every declared test file with `total` in its path.
- An option is an argument that starts with `-`. A bare word right after an option that has no `=` may be that option's value, so it is not read as part of a path. `npx vitest run -t "adds tax"` and `npx vitest run --reporter dot` are therefore unknown, and `npx vitest run src/cart/total.test.ts -t "adds tax"` is a quick run.
- "Anything else" is an argument that matches no declared test file (a source file for `vitest related`, a typing mistake), a word the path cannot tell from an option's value, or a bare command declared `picksFiles`.
- When the path cannot tell, the run takes the subset lane. A run it cannot read never takes the quick lane and is never treated as the whole suite.
- A run that named something and is not quick is told why, in the one line before the runner starts: `test-run: subset lane: -t "adds tax" names no test file. Name the test file as well for the quick lane.` or `test-run: subset lane: src/pricing.ts is not a test file of this repository (testRuns.files).`

A test file that is slow is not a quick-lane file. The path looks at the file's one-file runs in the last two days of the cost log. When the median of the last five, or of as many as there are, took more than 30 seconds, a run that names the file takes the subset lane and says so: `test-run: subset lane: src/checkout/payment.e2e.test.ts runs 212 s, too long for the quick lane.` This is part of the classifier, which asks for the subset lane for such a file, and changes nothing in the quick lane itself. It is what the anti-goal means by test files that each run quickly.

**Slot.** Lanes and slots belong to the machine, not to a repository or a worktree. Every session in every repository draws on the same slots, because cores and process starts are what the runs compete for. The full and subset lanes exist today and the quick lane comes with #5761. This order adds no lane and changes no slot count: a run takes a slot under its own repository's count, as today, which is one per lane unless the repository declares more, and two in the quick lane. The slots are lock folders in the machine's temporary folder, the same ones every plugin build has used since the gate got its slot, so a session still on an older build queues in the same lanes.

- **A quick run never waits long.** It waits at most 20 seconds for a quick slot. Then it starts without one, still under the worker bound and still recorded, and its line says so: `test-run: quick lane full, started without a slot after 20 s.` This is the one rule this order adds to the quick lane.
- **A larger run waits for its lane**, as a gate run does today, and prints one line when it starts to wait: `test-run [subset lane]: waiting for a test slot (held by pid 48211 for 0.4 min). At this call's time limit Claude Code moves it to the background, where it keeps its place.` A waiting call is not lost at its time limit. Claude Code moves a foreground command that reaches its limit to the background, keeps it running, tells the agent not to start a second copy, and tells it when the command finishes. That is documented, and was measured in this repository on 2026-12-05. So the path only waits: it has no answer of its own for a long wait and needs no time limit from the hook.

The path writes a quick run's start without a slot to the wait log as an `unslotted` line, through #5761's writer.

**Bound.** The path sets `CT_TEST_WORKERS` and every `workerEnv` variable to the worker bound, and fills `{workers}` in `via`. The bound's formula is unchanged.

**The whole suite.** A typed whole-suite run takes the full lane, bounded and recorded like any other run. `npx vitest run` and `npm test` typed bare in `shop-api` do exactly that. From release two the path says so in one line before the runner starts, which costs no turn and reaches an agent that loaded no skill: `test-run: full lane: this is the whole suite (640 test files). To check one change, name the test files it can break.`

One case is different. `shop-api` declares `localRuns: on-request`, which today makes the gate keep its CI-covered suite, `e2e`, off this machine and take CI's verdict. From the release that also puts the inner-loop rule in the skills (Scene 7), the path applies the same rule to a typed command: a whole-suite run of a CI-covered suite is not started, and is answered with what to type. The typed command is that suite's check command, or its entry names the suite with `suite`:

```
$ npm run test:e2e

test-run: `npm run test:e2e` is the whole e2e suite. CI covers it and this repository keeps it off
this machine (localRuns: on-request).

The e2e verdict from CI, once this change is pushed (the gate reads it, and runs this repository's other checks):  node "{plugin}/bin/verify.js" --scope .claude-tweaks/verify-scope.json --integration-branch main
The whole suite here, when the user asked for it:  ct-whole-suite -- npm run test:e2e
To check one change here before that, name the test files it can break:  npm run test:e2e -- <file> [<file> ...]
test-run: nothing ran (exit 3).
```

- Where the repository declares a `picksFiles` command, the line about naming files offers it instead. In claude-tweaks it reads `To check this change, run the tests it can break:  npm test`.
- The answer goes to standard output and ends with the nothing-ran line, so a `| tail -3` still shows that nothing ran.
- `ct-whole-suite` is a second command in the same folder, for the whole suite by name, and arrives with the answer in release two. The gate's own way to ask, `--local`, is not used for this: it runs every check of the gate and skips CI for every suite, under a command that sessions run without a prompt. The entry starts the one typed command and nothing else, under a name the permission rule from Scene 1 does not cover. So the harness asks the user before it runs, and a session that cannot ask cannot start it.
- In a session whose permission mode approves commands without asking, no prompt would stand in the way. The plugin's hook refuses the agent's `ct-whole-suite` call there and names the user's own way: `claude-tweaks: the whole suite by name needs the user's go-ahead, and this session approves commands without asking. The user can start it by typing:  ! "{plugin}/bin/ct-whole-suite" -- npm run test:e2e` The refusal prints the full path, because nothing documents that the user's own `!` shell has the plugin's folder on its PATH.
- The prompt, or the user typing the command, is the only check that the user asked. A user who allows the entry for good has decided that for their sessions, and the plugin does not second-guess it.
- Every answer, and every run through `whole-suite`, is one line in the cost log, so both are counted (Scenes 6 and 7).
- Until that release, the same typed command runs on the full lane.

**Record.** Every run through the path, and every check the gate runs, appends one line to the repository's cost log, `<git-common-dir>/claude-tweaks-test-costs/2026-12-18.jsonl`:

```json
{"v":1,"at":"2026-12-18T10:42:07Z","tool":"test-run","build":"6.190.0","command":"npx vitest run src/cart/total.test.ts","scope":"files","fileCount":1,"files":["src/cart/total.test.ts"],"lane":"quick","workers":3,"wallMs":2900,"cpuUserMs":3100,"cpuSystemMs":1500,"processStarts":{"node":9,"git":0},"exitCode":0,"worktree":"/Users/sam/code/shop-api/.claude/worktrees/flow-spec-412"}
```

- The log is append-only. The path writes the run lines and the answer lines (`test-run`, `verify.js`, `whole-suite`). The hook writes the unrouted, refused and bypass lines, with the checkout the command runs in as their worktree, or the session's checkout when it cannot tell. Each line is one append of under 4 KB, so lines from sessions writing at the same moment do not mix. No file beside the log is rewritten.
- CPU is that of the run's whole process tree, split into user and system time.
- `files` lists the paths of a quick run only. A larger run carries `fileCount` alone, and `command` is cut at 300 characters.
- The line carries the worktree and the time, and no pipeline run id. Scene 5 says who ties a line to a pipeline run.
- The line carries the build whose path ran it and the worker bound that path set. It carries no wait: waits have one source, the wait log (Scene 6).
- Process starts are counted for node and git processes, through the environment alone. Where the runner starts one node process per test file (`node --test` does, vitest does not), the counter also tags each file's CPU and starts, and the line carries the 10 most expensive files of a larger run under `perFile`.
- The counter ships switched on only if, measured during the build on claude-tweaks' and dispatch's own suites, it adds under 2% to a run's CPU. Otherwise `processStarts` is `null` everywhere and the CPU figures stand alone.
- Whichever writer starts a new day's file deletes day files older than 30 days.

## Scene 4 — The verify report says what each check cost this machine

`verify.js` prints one more column per check, and `report.json` carries the same figures:

```
types   pass   18.4 s    23.6 core-s   process starts: node 2, git 0
unit    pass   41.0 s   212.8 core-s   process starts: node 96, git 310
e2e     pass   CI: ci.yml / e2e run 48102277 on HEAD — no local cost
```

```json
"checks": {
  "types": { "command": "tsc --noEmit", "exitCode": 0, "durationMs": 18400,
             "cost": { "cpuUserMs": 21900, "cpuSystemMs": 1700, "processStarts": { "node": 2, "git": 0 } } },
  "unit":  { "command": "npx vitest run", "exitCode": 0, "durationMs": 41000,
             "cost": { "cpuUserMs": 148300, "cpuSystemMs": 64500, "processStarts": { "node": 96, "git": 310 } } },
  "e2e":   { "ci": { "runId": 48102277 }, "exitCode": 0, "durationMs": 201000, "cost": null }
},
"testRuns": { "declared": true, "uncoveredChecks": [] }
```

- Every check gets a cost, in any repository with a verify declaration, whether or not it declares `testRuns`.
- A check whose verdict came from CI cost this machine nothing and says so with `cost: null`.
- The `unit` check starts with the declared command `npx vitest run`, so the gate ran it through the path (Scene 3): with `VITEST_MAX_WORKERS` set to the bound, on the full lane, with one cost line.
- `report.json` records whether `testRuns` is declared and which test checks start with no declared command. The gate prints nothing about either; Scenes 5 and 6 show where a person reads it.

## Scene 5 — The run's total, and a run over budget

When the pipeline run closes, `timing.json` carries the local test cost beside the verify minutes:

```json
"totals": {
  "verifyRuns": 2, "verifyMinutes": 1.0,
  "testRuns": 23, "testCoreSeconds": 852,
  "testProcessStarts": { "node": 1840, "git": 5120 },
  "unroutedTestCalls": 7,
  "testBuilds": ["6.190.0"]
}
```

The timing derivation owns these totals, and it is code: no model reads the log. When the run closes, it sums the cost-log lines written from the run's worktree between the run's start and its close: every `test-run` line, and the gate's lines for checks under `checks.tests`.

- `types` and `lint` checks are costed in the report (Scene 4) and are not in the test total.
- A gate test check is counted in both lines on purpose, in different units: its wall time under verify-minutes, its CPU under the test total.
- A run typed outside any pipeline run stays in the cost log for the sweep and enters no run's total.
- `testBuilds` lists the plugin builds whose path ran the counted lines, so a readout can tell which release a pipeline run's test runs went through (Scene 7).

The budget check reports the total next to the existing verify-minutes line, once per pipeline run. Each line names its unit and the policy key that holds its ceiling. It flags; it never stops or fails a run:

```
budget: verify-minutes       1.0 of 37 min wall      ok     standard-run-verify-minutes-ceiling
budget: test-core-seconds    852 of 600 core-s CPU   OVER   run-test-core-seconds-ceiling · 23 runs; most expensive: `npx vitest run src/checkout/` (subset lane, 212 files, 414 core-s)
test runs not routed: 7 · `pnpm vitest run` 5, `npm run test` 2 · for the maintainer: add the spelling to testRuns.commands or testRuns.ignore · do not edit the declaration in this run
```

- While test files are over the sweep's thresholds and the last sweep did not cover them, the closing lines also carry the sweep's notice from Scene 6.
- A run over the ceiling is listed where a run over verify-minutes is listed today. Nothing is asked of the agent; the line names the most expensive run so the maintainer sees what to narrow.
- The ceiling ships at 0, which means no ceiling, and the line then reads `852 core-s CPU · no ceiling set (run-test-core-seconds-ceiling)`. The readout suggests a figure and the maintainer sets it (Scene 7).
- The third line appears only when the run had test-like calls that were not routed, and names at most three spellings. In a repository without the key it reads `testRuns: not declared · 12 calls in this run looked like test runs and were not routed or measured · for the maintainer: /claude-tweaks:init proposes the key, or records that this repository does not want it`. A test check that starts with no declared command is named on the same line. The line is for the maintainer and says so, as the session-start lines do. In a repository that declined, it does not appear.

## Scene 6 — The sweep files the most expensive test files

`/claude-tweaks:test-health` is one script call, `node "{plugin}/bin/test-cost.js" sweep --days 14`. The script does the whole sweep in code. It reads the cost log and GitHub's open `by:test-health` issues, files each new finding itself, writes its report to a file beside the log, and prints three lines. The model reads those three lines and shows them. It never reads the log, the report or a test file, and the sweep starts no test run. Where the script cannot reach GitHub, it files nothing, and its first line says so: `… 2 test files over the thresholds: not filed, GitHub not reachable`. It records no result for those files, so the session-start line below keeps showing until a sweep that can file has run.

```
$ /claude-tweaks:test-health --days 14

test-health: 1,412 runs, 61.3 core-hours in 14 days · 2 test files over the thresholds: filed #734, #733 already open
not routed: 7 calls · `pnpm vitest run` 5, `npm run test` 2 · add the spelling to testRuns.commands or testRuns.ignore
report: /Users/sam/code/shop-api/.git/claude-tweaks-test-costs/report-2026-12-18.md
```

The report file:

```
Window 2026-12-04 to 2026-12-18 · 1,412 runs · 61.3 core-hours
Waits for a slot: quick median 0 s, 90th percentile 6 s, 3 started without a slot · subset median 14 s, 90th percentile 210 s, 9 calls ended while waiting · full median 96 s, 90th percentile 480 s, 2 ended while waiting
Turns this cost agents: 4 refusals · 6 whole-suite answers · 1 whole suite by name · 3 bypasses · 7 calls not routed
Thresholds (policy key test-health-thresholds): 1 core-hour in the window, and 60 core-s or 100 process starts per run
Over their worker bound: `npm run test:e2e` used 7.8 cores at the median under a bound of 3 · check its workerEnv or via

Test files, from runs that named one file:
file                               runs   core-s per run (median)   core-hours   process starts per run   finding
src/checkout/payment.e2e.test.ts    188                     212.0         11.1   node 41, git 0           yes, filed #734
src/sync/git-mirror.test.ts         240                      96.5          6.4   node 6, git 512          yes, open as #733
src/cart/total.test.ts              301                       4.6          0.4   node 9, git 0            no
(17 more rows; the list stops at 20)

Runs of several files, not split per file:
command                         lane     files   runs   core-hours
gate: unit                      full       640      9          5.9
npx vitest run src/checkout/    subset     212     31          3.6
(8 more rows; the list stops at 10)

Not ranked: a test file that only ever ran inside a larger run.
```

- Each figure has one source. Per-file figures come from the cost log: runs that named the file alone, and the per-file tag where the runner starts one node process per test file. Waits come from the wait log of #5761 and from nowhere else: an `unslotted` line is a quick run that started without a slot, and a call ended while waiting when its wait was queued and never acquired a slot. No runner's output is parsed and no multi-file run is split.
- The wait figures are in the report because they are the check on the anti-goal that a short run must not wait behind a long one.
- A command is over its worker bound when its runs' CPU time divided by their wall time, at the median, is more than the bound plus one. That is the one sign in any report that a `workerEnv` or a `via` did not reach the runner.
- When no file is over the thresholds, the first line reads `test-health: 1,412 runs, 61.3 core-hours in 14 days · nothing over the thresholds`.

Each finding is filed as a `by:test-health` issue in the repository the sweep ran in, born `ready` like the other health sweeps' issues. An issue is keyed by the file's path, through the health sweeps' fingerprint marker, so a second sweep, or a sweep on another machine, finds the open issue and files nothing. A file whose issue was closed while it stayed over the thresholds is filed again. The existing cap on a sweep's open issues (`health-open-cap`) applies.

```
#734  src/checkout/payment.e2e.test.ts: 11.1 core-hours in 14 days, 212 core-seconds per run

Current State
188 runs that named this file alone, median 212.0 core-seconds, 12% of it system time. Each run
starts 41 node processes. Measured on one developer machine.

Deliverables
Most of the cost is the test's own work. Split the file, or move what needs the whole
application into the CI-covered suite.

Acceptance Criteria
- A one-file run of src/checkout/payment.e2e.test.ts costs under 60 core-seconds, read from the cost log.
- No test case is removed or skipped: the same test names pass before and after.

Release Note
No user-visible change — test cost finding.
```

The script builds the body. The Deliverables text is fixed and chosen by which threshold the file crossed; a file over the process-start threshold gets the text about starting fewer processes.

**What makes it recur.** The cost log exists only on the developer machine, so no cloud routine can run this sweep. Two parts share the work, and each owns one thing:

- One function in the plugin decides which files are over the thresholds, from the cost log. The sweep script and the session-start hook both call it, so they cannot disagree about that.
- Only the sweep reads GitHub. Each time it runs it writes its result beside the log: the date, and every file that was over the thresholds with what became of it (filed, already open, or held back by the cap).
- The session-start hook calls the function at most once a day per repository and keeps the answer in one file beside the log, created exclusively, so exactly one session a day creates it and prints. It prints one line at the start of one session a day per repository, the first to start after the check, for as long as either holds: a file is over the thresholds that the last sweep's result does not list, or files are over the thresholds and the last sweep is more than 14 days old. The second case is there because only a new sweep can see an issue that was closed while its file stayed expensive. A sweep that finds nothing new records its date, and the line goes quiet for 14 days.

```
claude-tweaks: 2 test files are over the test-cost thresholds and the last sweep (2026-12-04) did not cover them. Relay this once. The user decides whether to run /claude-tweaks:test-health; do not run it yourself.
```

The same daily check covers calls that were not routed, from the plugin's first release with this order, also in a repository without the key and for work outside any pipeline run:

```
claude-tweaks: 12 calls in the last 14 days looked like test runs and were not routed or measured here (`pnpm vitest run` 9, `npm run test` 3). Relay this once. /claude-tweaks:init proposes the declaration, or records that this repository does not want it; do not run it yourself.
```

Both lines follow the plugin's existing session-start notices: the session that gets one relays it once and does not act on it. The not-routed line prints once a day per repository too. A pipeline run's closing lines carry the over-thresholds line for as long as it holds, beside the budget lines, so it reaches the place the maintainer reads at the end of a run. The not-routed line ends when the repository declares the spelling, lists it under `ignore`, or declines (Scene 1).

## Scene 7 — How it arrives

1. **Release one** is blocked by #5761, which brings the quick lane and the wait log. The plugin ships the cost figures, the path, the `ct-test-run` command, the hook that routes, notices and refuses, the wait line, the not-routed closing line and the not-routed session-start line. The build and test skills get one rule that is about how to type a test run, not about how narrow it is: type a test command on its own, not inside `timeout` or `bash -c`. Nothing is routed in a repository until it declares `testRuns`. Accepting the release includes two checks. A routed call finds `ct-test-run` in the foreground, background and subagent shells of a session. And with the rule in place it runs without a prompt in each permission mode, in a main session, a subagent and a headless run; a mode in which it does not is added to the modes the hook does not route in.
2. **claude-tweaks** adds the key and the permission rule in one change and keeps its repository hook. Before that change lands, the plugin's hook must pass the repository hook's own test shapes: every call the repository hook refuses today is routed or refused by the plugin's. The same change teaches `tools/run-tests.js` that a bare run started by `ct-test-run` still picks its files by impact; today a bare run under a held slot runs the whole suite. From then on the repository hook asks the session's plugin build, which it finds through a per-session file the plugin's session start writes, call by call, what it does with this call, and stands down whenever the plugin's hook handles it: routes it, refuses it, or lets it through as a logged bypass. It acts only on a call the plugin's hook leaves alone. It uses that build's own decision function, so the two cannot disagree. A session on an older build has no such function, and the repository hook works there as today. So every call has exactly one guard. The repository hook notes each call it acted on in a session whose build has the function; each note is a shape the plugin's hook does not cover yet. Deleting it is a part of this order, filed as its own record with its condition (the note has been empty for 14 days) and the one command that checks it.
3. **dispatch and terminal-config** each get the key and the permission rule as a part of this order. Each part's text carries the declaration itself: the `testRuns` object, the rule, and what the repository declares for `localRuns`, read from that repository when the parts are written. The maintainer accepts that text by approving this order; the part applies exactly that and asks nothing again. That the two repositories then run on the declaration alone, with no hook or tool of their own, is the check on the any-repository goal.
4. **The first window** starts the day routing is live in both claude-tweaks and dispatch. A window is 7 days, and runs on until it holds at least 100 pipeline runs in each repository. The part that lands dispatch's key writes that date into the readout part.
5. **The baseline readout**, when the first window closes, is one script call per repository, `node "{plugin}/bin/test-cost.js" readout --from <date>`, the same script and functions as the sweep. It reads the window's `timing.json` files, the cost log and the wait log in code and prints one short object: pipeline runs, how many of them recorded no routed run (a session on an older build, or a worktree from before the key), median and 90th percentile core-seconds per run, test runs per pipeline run, and the wait and turn counts from Scene 6. For the 90th percentile and for the window's largest run, it prints how many of the window's pipeline runs that figure would have flagged as a ceiling. It suggests the 90th percentile, which flags about one run in ten, and the maintainer sets the two ceilings knowing that. That is a named step of this part. The readout also prints refusals and bypasses as a share of all test calls. Above 5%, the next step of this part is to route the commonest refused shape, and release two waits for that.
6. **Release two** is blocked by the baseline readout. It turns on the inner-loop rule in the build and test skills, the path's one-line hint before a typed whole-suite run, the whole-suite answer with the `ct-whole-suite` command (Scene 3), the budget line and the sweep with its session-start line. The rule the skills state: run the narrowest test that can fail, by typing the repository's own test command with the test files the change can break; and expect a whole run of a CI-covered suite to be answered, not run. An agent that loaded no skill meets the rule in the path's lines before the run, which cost no turn. Init, also in update mode, proposes one line that states the rule for the repository's agent instructions, in the section init already owns there. Accepting the release includes that line and one sweep in each of the two repositories. Other repository documents that tell agents to type the bare runner are not rewritten.
7. **The second window** starts at the first pipeline run on a release-two build recorded in both repositories, and is as long as the first. The final readout counts a pipeline run in it only when every build in the run's `testBuilds` has the rule and the answer, and says how many runs it left out. It compares the two windows side by side, core-seconds per pipeline run next to test runs per pipeline run, so narrower runs bought with more runs are read in one line. What can move the figure is the rule, through narrower runs, and the answer, through CI-covered whole-suite runs that no longer start: claude-tweaks declares `localRuns: on-request` today. dispatch declares a `ci` source for its three suites and no `localRuns`, so the answer does not apply there and the rule is the only lever in dispatch. The budget and the sweep show where the rest of the cost is and lower the figure only when someone acts on what they show.

## Scene 8 — What it cannot do, and says so

- **No `testRuns` key.** Nothing is routed. The gate still records each check's cost, test-like calls are noticed and reported at run close and at session start, and the sweep lists gate checks only and can name no test file.
- **A spelling nobody declared, of a runner the plugin does not know.** It passes unrouted and unnoticed. The plugin's list covers the common runners and `test*` package scripts, and one line in `commands` adds any other.
- **Another spelling of a CI-covered suite.** Only the suite's own check command, and a command whose entry names the suite with `suite`, are answered. Any other command that happens to run the same suite runs on the full lane.
- **A script inside the checkout that starts tests.** It is not read. Its runs take no slot and are not recorded unless the repository declares the script as a command.
- **Many sessions, few slots.** Every run of five or more files in every declaring repository queues on the same machine-wide lanes, and so does every run the path cannot read. With 20 or more sessions such a run can wait longer than a foreground call lasts. Claude Code then moves the call to the background, where it keeps its place, and the agent is told when it finishes. The report counts those waits, and a quick run is never one of them.
- **A session with background tasks switched off** (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, or bare mode). A call that waits past its time limit is stopped there and loses its place.
- **One number of slots for the machine.** A lane lets through as many runs at once as the highest count any repository on the machine declares. Nothing in this order sets one number for the machine. claude-tweaks declares no count and runs at one per lane.
- **The whole suite by name.** The harness's permission prompt, or the user typing the command, is the only check that the user asked for it.
- **What the harness will allow.** The hook guesses it from the permission mode and three settings files, and does not route when it is unsure. A rule the harness reads from anywhere else leaves that session's runs unrouted, and counted as such. A routed call that auto mode denies stops routing for that session.
- **A session whose shell does not find `ct-test-run`.** The first routed call fails, routing stops for that session, and its test runs are counted as unrouted from then on.
- **A not-started answer read through a filter.** Every such answer ends with a line that says nothing ran. A `| tail` keeps it; a `| grep` can drop it, and any pipe drops the exit code.
- **What a turn costs.** The readouts count test runs and the turns this design cost agents. They do not price a turn in tokens.
- **No POSIX shell to run the check under.** The process tree cannot be timed: `"cost": { "unavailable": "no POSIX shell", "processStarts": { "node": 96, "git": 310 } }`.
- **A runner that is not node** (`pytest`, `cargo test`). CPU is recorded. Git starts are counted, and node starts read `null`, not 0.
- **A runner that shares one process between test files** (vitest, which dispatch uses). A multi-file run has no per-file figures, so a file that only ever runs inside larger runs is never ranked.
- **A test process that detaches a child and never waits for it.** That child's CPU is not in the figure. The report says so once, in its header.
- **Two pipeline runs open in one checkout at the same time.** Both count that checkout's lines. Each run has its own worktree wherever the repository requires one.
- **One machine's figures.** The cost log, and every figure in a filed issue, is from the machine the sweep ran on.
