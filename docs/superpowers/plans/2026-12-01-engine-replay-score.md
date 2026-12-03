# Engine Replay Scoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A maintainer-side harness that runs the engine's Build and Review workers on past items from a replay set given by path and prints one scoring line per item, plus a stamp beside the process data and a test that turns red when the process data, a brief or a convention document changes without a rescore.

**Architecture:** `tools/engine-replay-score.js` (CLI) drives three small modules under `tools/engine-replay-score/`: `replay-set.js` reads the set, `score-item.js` scores one item by calling the engine's own step functions (`build.runBuild`, `build.builtTree`, `test-step.runTest`, `review.runReview`, `findings.mergePass`) in a throwaway clone, and `stamp.js` computes, writes and checks `plugin/engine/scored.json`. The workers get today's briefs, process data and convention documents (what the stamp attests); only the code base is the replay commit's.

**Tech Stack:** Node 20 CommonJS, `node:test`, git; the engine modules under `plugin/bin/lib/engine/`.

**Spec:** `.claude-tweaks/pipelines/2026-12-01T114453-record-6390/work/6390-spec.md` (record #6390)

Scope keywords: engine-replay-score, scored-stamp

Waived plugin/engine/scored.json: written by the harness run (After the tasks), never by a task; Task 1's `checkStamp` reads it.
Waived plugin/engine/process.json: read only — hashed by Task 1's `stampHash` and loaded by Task 4's `loadProcess`.
Waived plugin/engine/briefs/implement.md: read only — hashed by Task 1, handed to the Build worker in Task 3 step 4 through `runBuild`.
Waived plugin/engine/briefs/review.md: read only — hashed by Task 1, handed to the Review worker in Task 3 step 7 through `runReview`.
Waived tools/review-replay.js: prior art read while planning; `tools/engine-measure.js` was the closer model and is cited instead.

## Global Constraints

- The replay set lives outside the repository. Its location is an argument and is written nowhere committed, and no absolute path is printed: every printed text passes `scrubOf` (Task 3), which replaces the replay set's directory with `<replay set>`, the throwaway directory with `<scratch>` and the home directory with `~`.
- Replay set layout (spec Gotchas): one folder per item holding `issue.md` (the issue text), `base` (the commit the item was built from, one line) and `merged.diff` (the change that merged). The harness takes the folder of such folders. The folder name is the issue number (`^\d+$`).
- Output line per item, one JSON object per line on stdout: `{item, testsFirstTime, filesChanged, filesBesideMerged, tokens: {input, output, cacheWrite, cacheRead}, findings}`. `findings` is the findings-file document `findings.mergePass` produces (`{v, readings, findings, pass}`).
- An item that cannot be run prints `{item, notRun: "<reason>"}` on stdout, is never skipped silently, and makes the exit code 1.
- The stamp covers `plugin/engine/process.json`, every file under `plugin/engine/briefs/` and every file under `docs/workers/`. Hash input: the sorted, repository-relative, `/`-separated names with LF-normalised contents (`conventions.js`'s `normalise`: BOM dropped, CRLF to LF). It is written only after a run in which every item ran, and records the item count and the date. It attests "scored", not "acceptable", and says so in its `note`.
- Scores come from nondeterministic workers: the harness prints its lines and decides nothing; the maintainer reads them against the previous run's lines kept outside the repository.
- The test command: the project card at the replay commit (`.claude-tweaks/project-card.yml` in the clone) when it exists, else the current card's `tests.affected`. An item whose command cannot run on its commit is reported with that reason.
- `tests/bin-lib/engine/scored-stamp.test.js` is added to the card's `guarded` list and to policy key `merge-sensitive-paths` in the same change (the two lists are pinned equal by `tests/bin-lib/engine/project-card.test.js`).
- New files under `tools/` are CommonJS (`tests/bin-lib/engine/report.test.js`'s AC5.1 scan judges every `tools/` file through the comment-stripper's compile oracle) and name neither `validateWeights` nor `pointsOf`.
- Quoted from `.claude/skills/headless-worker-launch/SKILL.md`: "**Rename before a recursive removal.** A sandboxed process that outlives its command can swap a directory for a link while the engine deletes by path. `takeAway` renames to a sibling the profile does not make writable, then removes that; when the rename fails, nothing is removed." The harness removes its throwaway directory the way `tools/engine-measure.js`'s `takeAway` does.
- Quoted from `.claude/skills/bin-source-scan-conformance/SKILL.md`: "raw text reads in new suites (`readText`), … a chmod denial case with its own skip condition (`chmodDenialSkip` from `tests/helpers/root.js`)". New suites read repository text with `tests/helpers/read-skill`'s `readText` and make temp roots with `tests/helpers/tmp-dir`'s `scratchDir`.
- `.claude/skills/engine-output-path-scrubbing/SKILL.md` governs engine event and terminal text under `plugin/bin/lib/engine/`; the harness writes no engine event, so its rules apply only through the scrub rule above.
- Commit style: `{Verb} {what} — {detail}`, ending with the line `Claude-Session: https://claude.ai/code/session_01UwjosEVDMdP78HqFRZpKUD`.

## Review Focus

1. A CRLF checkout of a scored file must hash like the LF one (CI runs on more than one platform). Task 1 pins it.
2. A new brief or `docs/workers/` file the stamp does not list must turn the test red, not only an edited one. Task 1 pins it.
3. A replay item folder with a missing `base` or `merged.diff`, or a `base` that is not a commit of this checkout, is reported per item and the remaining items still run. Tasks 2 and 3 pin it.
4. A run in which any item could not run must not write or touch the stamp. Task 4 pins it.
5. A worker's or git's text in a reason must not carry the replay set's or the scratch directory's absolute path. Tasks 3 and 4 pin it.

---

### Task 1: The stamp, its test, and the guarded lists

**Role:** integration

**Files:**
- Create: `tools/engine-replay-score/stamp.js`
- Create: `tests/bin-lib/engine/scored-stamp.test.js`
- Modify: `.claude-tweaks/project-card.yml` (add `tests/bin-lib/engine/scored-stamp.test.js` under `guarded:`)
- Modify: `.claude-tweaks/policy.yml` (append the same path to `merge-sensitive-paths`)
- Modify: `docs/engine-files.md` (one bullet beside the `process.json` and briefs bullets: `plugin/engine/scored.json`, what it attests and that `tools/engine-replay-score.js` writes it)

**Interfaces:**
- Produces (`tools/engine-replay-score/stamp.js`):
  - `STAMP_PATH = 'plugin/engine/scored.json'`
  - `scoredFiles(root: string) -> string[]`: `plugin/engine/process.json` plus every regular file under `plugin/engine/briefs/` and `docs/workers/` (recursive), repository-relative, `/`-separated, sorted.
  - `stampHash(root: string, names: string[]) -> string`: sha256 hex over, for each name in the given order, `${name}\0${n}\0${text}`, with `text` the LF-normalised content (`normalise` from `plugin/bin/lib/engine/conventions.js`) and `n` its UTF-8 byte length.
  - `writeStamp(root: string, { items: number, date: string }) -> object`: writes `{ note, hash, scored, items, date }` (2-space JSON, trailing newline) to `STAMP_PATH`, `scored` = `scoredFiles(root)`. `note` = `"Scored on the replay set, not judged acceptable: a ritual gate, not a regression check. Rewrite it only by running node tools/engine-replay-score.js <replay set>."`
  - `checkStamp(root: string) -> { ok: boolean, errors: string[] }`: errors, in this order: no stamp (`plugin/engine/scored.json does not exist: run node tools/engine-replay-score.js <replay set>`), a stamp that does not parse or lacks `hash`/`scored`, each file on disk the stamp does not list (`{name} is not in the stamp: score it`), each listed file that is gone (`{name} is in the stamp but does not exist`), and a hash that differs (`the scored files changed since they were scored: run node tools/engine-replay-score.js <replay set>`).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/scored-stamp.test.js`. A helper `tempRoot()` copies `plugin/engine/process.json`, `plugin/engine/briefs/*` and `docs/workers/*` from the repository into a `scratchDir` root (text read with `readText`). One assertion function `assertStampHolds(root)` runs `checkStamp(root)` and asserts `errors` deep-equals `[]` and `ok` is true; every positive and go-red test below calls it:
  - `AC2.1: the committed stamp matches the process data, the briefs and the convention documents` — `assertStampHolds(ROOT)`. (Red until the first scoring run writes `plugin/engine/scored.json`; see "After the tasks".)
  - `AC2.1: a written stamp holds on an untouched copy` — `writeStamp(tmp, { items: 3, date: '2026-12-01' })`, then `assertStampHolds(tmp)`; the file parses to keys `note, hash, scored, items, date` with `items === 3`.
  - `AC2.1 go-red: editing a copy of the process data, a brief or a convention document turns the check red` — for each of `plugin/engine/process.json`, `plugin/engine/briefs/review.md`, `docs/workers/hooks.md`: fresh `tempRoot()`, `writeStamp`, append `"\n"`-terminated text to that file, `assert.throws(() => assertStampHolds(tmp))`, and the one error is the hash-differs message.
  - `AC2.1 go-red: a new brief the stamp does not list turns the check red` — write `plugin/engine/briefs/plan.md` after `writeStamp`; errors include `plugin/engine/briefs/plan.md is not in the stamp: score it`.
  - `AC2.1: rewriting the stamp after the edit makes it hold again` — edit, `writeStamp`, `assertStampHolds(tmp)`.
  - `AC5.1: CRLF contents hash like LF` — build CRLF copies from the LF text (`text.replace(/\n/g, '\r\n')`) of every scored file in a temp root; `stampHash` over both roots is equal; a stamp written on the LF root holds on the CRLF root.
  - `AC5.1: the hash is fixed for fixed input` — two temp roots with identical contents give the same `stampHash`; `scoredFiles` names use `/` (`assert.ok(names.every((n) => !n.includes('\\')))`).
  - `AC3.1: the stamp and the stamp test name no absolute path` — `readText` of `tests/bin-lib/engine/scored-stamp.test.js` and, when it exists, `plugin/engine/scored.json`: neither matches `ABSOLUTE = /(^|[\s"'`(])(\/Users\/|\/home\/|[A-Za-z]:\\)/m`. Control in the same test: the matcher matches a string built at run time, `'"' + '/' + 'Users/someone/replay"'`, so the test file itself never holds the literal it scans for (the same rule for every control that scans its own file, Task 4 included).
  - `the card guards the stamp test and merge-sensitive-paths lists it` — `parseProjectCard` of `.claude-tweaks/project-card.yml` has `tests/bin-lib/engine/scored-stamp.test.js` in `guarded`, and the `merge-sensitive-paths` line of `.claude-tweaks/policy.yml` lists it.

- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/bin-lib/engine/scored-stamp.test.js`
  Expected: FAIL (`Cannot find module '../../../tools/engine-replay-score/stamp'`).

- [ ] **Step 3: Implement `tools/engine-replay-score/stamp.js`** per the Interfaces block (no child process; `fs` and `node:crypto` only), and add the path to the card's `guarded` list (with a comment `# the stamp test: a scored file changed unscored`) and to `merge-sensitive-paths` in `.claude-tweaks/policy.yml`. Add the `docs/engine-files.md` bullet.

- [ ] **Step 4: Run to verify**
  Run: `node --test tests/bin-lib/engine/scored-stamp.test.js tests/bin-lib/engine/project-card.test.js`
  Expected: every test passes except `AC2.1: the committed stamp matches …`, which fails with the no-stamp message (it passes once the first scoring run lands the stamp).

- [ ] **Step 5: Commit**
  `git add tools/engine-replay-score/stamp.js tests/bin-lib/engine/scored-stamp.test.js .claude-tweaks/project-card.yml .claude-tweaks/policy.yml docs/engine-files.md` then commit `Add the scoring stamp and its test — a scored file changed unscored turns red`.

### Task 2: Reading the replay set

**Role:** integration

**Files:**
- Create: `tools/engine-replay-score/replay-set.js`
- Create: `tests/engine-replay-score/replay-set.test.js`

**Interfaces:**
- Produces:
  - `readReplaySet(dir: string) -> { items: Item[] }`, throwing `Error('the replay set cannot be read')` when `dir` is not a readable directory. One entry per subdirectory, sorted by name (numeric when both are numbers). `Item` is `{ name, issue, title, base, mergedFiles }` or `{ name, notRun }`. Not-run reasons, first that applies: `the folder name is not an issue number`; `issue.md is missing`; `base is missing`; `merged.diff is missing`; `base does not hold one full commit id` (trimmed content must match `^[0-9a-f]{40}$`). A plain file at the top level is ignored.
  - `title`: the first line of `issue.md` with a leading `# ` removed when it starts with `# `, else `replay item {name}`.
  - `mergedFilesOf(diff: string) -> string[]`: every path a `--- a/…` or `+++ b/…` header names (both sides; `/dev/null` dropped; a C-quoted path decoded the way `findings.js`'s `newSidePath` decodes it), sorted and unique.

- [ ] **Step 1: Write the failing tests** (temp sets built with `scratchDir`):
  - `AC1.1: a well-formed item is read with its issue, title, base and merged files`.
  - `AC4.1: each missing or malformed part is a per-item reason, and the other items are still read` — one set holding a good item and one item per reason above; assert each `notRun` text exactly and that the good item is present.
  - `mergedFilesOf names added, deleted and renamed-by-pair files, and decodes a quoted path` — a diff with an added file (`--- /dev/null`), a deleted one (`+++ /dev/null`), a change, and `+++ "b/sp\303\251c.js"` → includes `spéc.js`.
  - `an unreadable replay set throws` — a path that does not exist.

- [ ] **Step 2: Run to verify they fail**: `node --test tests/engine-replay-score/replay-set.test.js` → FAIL (module not found).

- [ ] **Step 3: Implement `tools/engine-replay-score/replay-set.js`** per the Interfaces block.

- [ ] **Step 4: Run to verify they pass**: same command → PASS.

- [ ] **Step 5: Commit** `Read the replay set — one item per folder, a reason for each that cannot run`.

### Task 3: Scoring one item

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `tools/engine-replay-score/score-item.js`
- Create: `tests/engine-replay-score/score-item.test.js`
- Modify: `plugin/bin/lib/engine/admit.js` (add `keyFilesOf` to `module.exports`; additive only, nothing else in the file changes)

**Interfaces:**
- Consumes: `Item` from Task 2.
- Produces:
  - `scrubOf({ replayDir, scratch, home }) -> (text: string) -> string`: replaces each root (real and given spellings, longest first) with `<replay set>`, `<scratch>`, `~`.
  - `async scoreItem({ item, root, scratch, proc, card, models, scrub, deps, signal }) -> { line } | { notRun: string }`, where `card` is the current parsed project card, `models` is `{ implement: {model, effort}, read: {model, effort} }`, and `deps` carries the seams `{ launchWorker, runTestCommand, now }` (defaulting to the engine's own `launchWorker` and `runTestCommand`).

Steps of `scoreItem` (each failure returns `{ notRun }` with the reason passed through `scrub`, and later steps do not run):
1. Item folder `{scratch}/items/replay-{n}` (`itemDir`), working copy `{itemDir}/work`: `git clone --quiet --no-hardlinks {root} {work}`, then `git -C {work} checkout --quiet --detach {base}`. A failed checkout is `the base commit {base} is not in this checkout`.
2. The card: when `{work}/.claude-tweaks/project-card.yml` exists, `parseProjectCard` of it supplies `tests.affected` (a parse failure or no `tests.affected` is `the project card at the base commit has no usable tests.affected`); else the current card's. `projectCard = { ...card, tests: { ...card.tests, affected } }`.
3. Material: `issue` = the item's issue text; `convention` = for each `paths.conventionsFor(admit.keyFilesOf({ body: issue, labels: [] }), card.conventions)` entry, `{ read, text }` with `text` read from `root` (today's document). Write a checkpoint with `checkpoint.writeCheckpoint(itemDir, …)` holding the required fields (`v: 1, item: 'replay#{n}', process: '{proc.process}@{proc.version}', route: 'small', card: 'replay', branch: 'item/{n}-1', models: { implement, read } as 'model/effort', commit: null, pushed: false, last: { station: 'schedule', step: 'workspace', try: 1 }, roundTrips: 0, restarts: {}, worker: null, pr: null`) plus `base`, `starts: 0`, `startCard: null`.
4. Build: `build.runBuild({ ctx, try: 1, material })` with `ctx = { proc, itemDir, workDir, settingsDir: {scratch}/settings, outDir: itemDir, number, title, account: 'replay', model, effort, github, projectCard, launchWorker: deps.launchWorker, now: deps.now }`, `github = { gitEnv: () => env without GIT_* and without GH_TOKEN/GITHUB_TOKEN, scrub: (t) => String(t) }`. `refused` → `the {kinds} material is over its limit`; `setupFault` → `the Build step could not start: {detail}`; `outcome !== 'ended'` → `the Build worker ended {outcome} ({reason})`.
5. `build.builtTree({ ctx: { github, workDir, base }, workerStreams: [outputFile] })`: `incompleteStream` → `the Build worker's stream is incomplete`; `noChange` → `the Build worker changed nothing`.
6. Commit the tree locally (no push): `git commit-tree {tree} -p {base} -m "replay {n}"` with a fixed author/committer (`replay`, `replay@localhost`) in the env, then `git update-ref HEAD {commit}`. Then `testStep.runTest({ ctx: { github, workDir, itemDir, outDir: itemDir, proc, projectCard }, tree, signal, runTestCommand: deps.runTestCommand })`: `setupFault` → `the test command could not run on its commit: {detail}`; `interrupted` → `the test command was stopped ({reason})`. `testsFirstTime = outcome === 'passed'`.
7. Review: `diff = workspace.diffText({ github, workDir, base, commit })` (`too-large` or over `review.read`'s `material.diff` → `the diff is over the review material limit`), then `review.runReview({ ctx: { …build ctx, model/effort of read, card: build card text when valid else null }, try: 1, material: { diff } })`: setup fault, `outcome !== 'ended'`, or `reply.ok === false` → `the Review worker gave no usable reply ({why or outcome})`. `findings = findings.mergePass(null, reply.reply, { hunks: findings.hunksOf(diff), worker: name, workDir })`.
8. `line = { item: name, testsFirstTime, filesChanged: changed, filesBesideMerged: changed.filter((f) => !item.mergedFiles.includes(f)), tokens, findings }`, `tokens` the per-kind sum of the Build and Review launches' `block.tokens` (`input, output, cacheWrite, cacheRead`). Every string in `line` (the findings' `where` and `text`, the readings' `why` and `asked`) passes `scrub` before it is returned: `scrubDeep(value)` walks arrays and plain objects and scrubs each string.

A throw from any step is a reason too, never a throw out of `scoreItem`: each step is wrapped and a throw becomes `{ notRun }` with the step named and the error's first line, scrubbed: `the replay clone failed: {msg}` (step 1's clone), `the worker's tree could not be staged: {msg}` (step 5), `the local commit failed: {msg}` (step 6), `git diff failed: {msg}` (step 7, any `WorkspaceError` but `too-large`), and `the {step} step threw: {msg}` for any other.

Git calls from the harness go through `node:child_process` `execFileSync('git', ['-c', 'core.hooksPath=', '-c', 'init.templateDir=', …])` with an env stripped of `GIT_*`, as `tools/engine-measure.js` does; the engine's own calls go through its modules.

- [ ] **Step 1: Write the failing tests.** Fixture: a scratch git repo with one commit (`src/a.js`, `.claude-tweaks/project-card.yml` with `tests.affected: npm test`) as `root`, an `Item` pointing at its commit. Fakes: `launchWorker(opts)` that, for a build name, appends a line to `src/a.js` in `opts.workingCopy` and writes `opts.outDir/{name}.out.jsonl` holding one `{"type":"result","result":"done"}` line; for a review name, writes a result line whose `result` is a valid review reply JSON with one finding at `src/a.js:2`; both resolve `{ outcome: 'ended', reason: null, block: { tokens: { input: 10, output: 2, cacheWrite: 3, cacheRead: 4 } }, outputFile, tallyFile }`. `runTestCommand` resolves `{ outcome: 'passed', output: '' }`. Tests:
  - `AC1.1: a scored item gives the four fields` — `line.testsFirstTime === true`, `filesChanged` = `['src/a.js']`, `filesBesideMerged` = `['src/a.js']` when `mergedFiles` is `['src/b.js']` and `[]` when it is `['src/a.js']`, `tokens` = `{ input: 20, output: 4, cacheWrite: 6, cacheRead: 8 }`, `findings.findings[0].where === 'src/a.js:2'`.
  - `AC1.1: a failing first test run is testsFirstTime false` — `runTestCommand` resolves `failed`.
  - `the test command comes from the card at the base commit, else the current card` — record the `command` the fake `runTestCommand` receives: the base commit's card's value; with the card file deleted from the fixture commit, the current card's value.
  - `the workers get today's briefs` — the build fake's `opts.input` contains the first line of `plugin/engine/briefs/implement.md` from the repository; the review fake's contains the first line of `review.md`.
  - `AC4.1: each failure is a reason, never a throw` — one test per reason of steps 1, 2, 4, 5, 6 and 7 (a base not in the fixture repo; a base-commit card with no `tests.affected`; build fake `died`; build fake that edits nothing; `runTestCommand` resolving `failed` with reason `launch-error`; review fake with a non-JSON reply), each asserting the exact `notRun` text.
  - `AC4.1: a throw inside a step is a reason` — a fixture `root` that is not a git repository gives `the replay clone failed: …`; a `launchWorker` fake that leaves a `.git` directory under `src/` in the working copy gives `the worker's tree could not be staged: …` (nested repository); neither throws out of `scoreItem`.
  - `AC3.1: a finding's text is scrubbed` — the review fake's finding text names `{workDir}/src/a.js`; the returned `line.findings.findings[0].text` holds `<scratch>` and not the scratch path.
  - `AC3.1: a reason carries no scratch or home path` — a build fake resolving `{ outcome: 'died', reason: 'exit', detail: '<scratch dir>/x failed' }` surfaces through `the Build step …`/`ended died (exit)` with no `scratch` absolute path in it (assert `!notRun.includes(scratch)`), and `scrubOf` maps `{home}/a`, `{scratch}/b` and `{replayDir}/c` to `~/a`, `<scratch>/b`, `<replay set>/c`.

- [ ] **Step 2: Run to verify they fail**: `node --test tests/engine-replay-score/score-item.test.js` → FAIL (module not found).

- [ ] **Step 3: Implement `scrubOf` and `scoreItem`** in `tools/engine-replay-score/score-item.js`, and export `keyFilesOf` from `plugin/bin/lib/engine/admit.js`.

- [ ] **Step 4: Run to verify they pass**: `node --test tests/engine-replay-score/score-item.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/report.test.js` → PASS.

- [ ] **Step 5: Commit** `Score one replay item — Build, Test and Review through the engine's own steps`.

### Task 4: The CLI

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tools/engine-replay-score.js`
- Create: `tests/engine-replay-score/cli.test.js`
- Modify: `docs/plugin-structure.md` (one `tools/` entry beside `engine-measure.js`: usage, exit codes, tests path)

**Interfaces:**
- Consumes: `readReplaySet` (Task 2), `scoreItem`, `scrubOf` (Task 3), `writeStamp` (Task 1).
- Produces: `run(argv: string[], deps?) -> Promise<number>` and `module.exports = { run }`; `if (require.main === module)` runs it.

Behaviour of `run`:
- Usage: `node tools/engine-replay-score.js <replay set>`; `--help`/`-h` prints it (exit 0); no argument, more than one, or a `-`-led one prints it to stderr (exit 2).
- Refuses on a platform outside `PROBED_PLATFORMS` (`plugin/bin/lib/engine/sandbox.js`): stderr `engine-replay-score.js: the sandbox is not available on this platform`, exit 1. A replay set that cannot be read, or one with no items: stderr one line, exit 1, no stamp.
- Makes one throwaway directory with `fs.mkdtempSync` under the real home directory (the sandbox refuses a working copy under /tmp), scores the items in order (a throw out of `scoreItem` is caught and becomes `{ item, notRun: 'the harness failed on this item: {first line, scrubbed}' }`, and the next item still runs), prints each result as one JSON line on stdout as soon as it is known (`line` as is, or `{ item, notRun }`), and removes the throwaway directory with the rename-then-remove `takeAway` of `tools/engine-measure.js` in a `finally`.
- Models: `admit.modelsFor(loadProcess(), parsePolicyModelConfig(<root>/.claude-tweaks/policy.yml text))` split on `/` into `{ model, effort }`; current card: `parseProjectCard` of `<root>/.claude-tweaks/project-card.yml`.
- SIGINT/SIGTERM/SIGHUP abort the run through an `AbortController` (as `engine-measure.js` does); a stopped run writes no stamp and exits 1.
- After the loop: when every item gave a `line`, `writeStamp(root, { items: n, date: deps.now().toISOString().slice(0, 10) })` and stderr `scored {n} of {n} items; stamp written to plugin/engine/scored.json`, exit 0; otherwise stderr `scored {k} of {n} items; {n-k} could not run; no stamp written`, exit 1.
- Header comment (the usage note, spec Deliverable 4): how to run it; what the replay set must contain (the layout in Global Constraints); what each output line holds (the six keys); that the stamp attests scored, not acceptable, and that the maintainer compares lines against the previous run's lines kept outside the repository; exit codes 0/1/2; seam `run(argv, deps)`.
- `deps` seams: `stdout`, `stderr`, `env`, `platform`, `homeDir`, `now`, `rename`, `signals`, `root` (default the repository root), and `scoreItem` (default Task 3's).

- [ ] **Step 1: Write the failing tests** (a fake `scoreItem` in deps; a scratch `root` holding copies of the scored files and the card so `writeStamp` writes there, never into the repository):
  - `AC1.1: one JSON line per item, in order, with the six keys` — two items, fake returns lines; stdout has two lines that `JSON.parse` to objects with exactly `item, testsFirstTime, filesChanged, filesBesideMerged, tokens, findings`.
  - `AC4.1: an item that cannot run is reported with its reason and the exit is 1` — fake returns `{ notRun: 'the Build worker changed nothing' }` for one of three items; stdout carries `{"item":"…","notRun":"the Build worker changed nothing"}`, the other two lines are still printed, exit 1, and `plugin/engine/scored.json` does not exist in the scratch root.
  - `AC4.1: an item folder missing its base is reported from the reader, not skipped` — a real replay set folder with no `base`; stdout names it with `base is missing`; exit 1.
  - `AC2.1: a run in which every item ran writes the stamp` — exit 0, `checkStamp(scratchRoot).ok === true`, `items` equals the item count, `date` from `deps.now`.
  - `AC3.1: nothing printed names the replay set, the scratch directory or the home directory` — fake returns a `notRun` containing `scrub`'s input from a raw path; the joined stdout and stderr contain neither the replay set's absolute path nor `homeDir`.
  - `AC3.1: the harness, the stamp module and the tests hold no absolute path` — `readText` of `tools/engine-replay-score.js` and every file under `tools/engine-replay-score/` and `tests/engine-replay-score/` matched against the same pattern Task 1 uses, with its control.
  - `AC4.1: a scoreItem that throws is reported and the next item still runs` — the fake throws for the first of two items; stdout has `{"item":"…","notRun":"the harness failed on this item: …"}` then the second item's line; exit 1, no stamp.
  - `usage: no argument is exit 2, --help is exit 0`, and `an empty replay set is exit 1 with no stamp`.
  - `a signal stops the run with no stamp` — the fake `scoreItem` emits `SIGINT` on `deps.signals` and then resolves; exit 1, no stamp.

- [ ] **Step 2: Run to verify they fail**: `node --test tests/engine-replay-score/cli.test.js` → FAIL (module not found).

- [ ] **Step 3: Implement `tools/engine-replay-score.js`** per the behaviour above, and add the `docs/plugin-structure.md` entry.

- [ ] **Step 4: Run to verify they pass**: `node --test tests/engine-replay-score/cli.test.js` → PASS; then `npm test` (impact-selected) → only `AC2.1: the committed stamp matches …` fails, with the no-stamp message.

- [ ] **Step 5: Commit** `Add the replay scoring CLI — one line per item, a stamp only when every item ran`.

## After the tasks: the first scoring run (not a dispatched task)

`AC2.1: the committed stamp matches …` stays red until `plugin/engine/scored.json` is written by a real run on the maintainer's replay set: a stamp is written only by a run in which every item ran, and nothing in the build may hand-write one. This run spends real worker tokens on the maintainer's data outside the repository, so it is put to the maintainer as one question once the four tasks are merged into the branch; the stamp it writes is committed on this branch before merge.

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1 (harness, four fields, non-zero on an item that cannot run) | 2, 3, 4 |
| Deliverable 2 (stamp beside the process data) | 1, 4 |
| Deliverable 3 (stamp test; guarded) | 1 |
| Deliverable 4 (usage note in the header) | 4 |
| AC1.1 | 2, 3, 4 |
| AC2.1 | 1, 4 |
| AC3.1 | 1, 3, 4 |
| AC4.1 | 2, 3, 4 |
| AC5.1 | 1 |
