# Init Proposes Test Runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/claude-tweaks:init` proposes the `testRuns` key and the permission rule `Bash(ct-test-run:*)` together, in a first run and in update mode, and records a decline as `testRuns: false`.

**Architecture:** Detection stays in `plugin/bin/lib/init/verify-scope-starter.js` beside `detectWorkspace`. Runner facts live in one new table module, so a new runner is one row. The CLI `plugin/bin/init-verify-scope.js` prints the proposal, and accepts or declines it through #6452's `--apply` mechanism. A new small module owns the `.claude/settings.json` edit so update mode can reach it. Skill prose in Step 6.6 and update mode asks the one question and lists the report-only cases.

**Tech Stack:** Node 18+ CommonJS, `node --test`, markdown skill files.

**Spec:** record #6632 body (`specify-plan-body-6632.md`), and the order's design `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md` under "The declaration" (not present in this checkout; it is on the order's branch).

## Global Constraints

- Plugin payload is the `plugin/` subtree only; `tests/` and `docs/` do not ship. New code goes under `plugin/bin/lib/init/`.
- `testRuns` shape (design, "The declaration"): `commands` is a list of `{ run, via?, picksFiles?, from?, suite? }`; `files` a list of globs relative to the checkout root; `workerEnv` a list of env var names; `testRuns: false` means declined. A build older than the key ignores it, so no compatibility value is needed (project skill `verify-scope-rule-kind`: "A top-level key needs no compatibility value, since an older reader ignores it.").
- The permission rule is exactly `Bash(ct-test-run:*)` in `permissions.allow` of the repository's `.claude/settings.json`.
- The declaration is project-owned: never rewrite keys this proposal does not own, and keep the file's formatting for untouched keys (AC3).
- Edit `.claude/settings.json` like `plugin/skills/init/bootstrap/step-08-5-dependency-read-permissions.md`: missing or malformed is `{}`, back up to `.bak` when the file exists, ensure `permissions.allow` is an array, append only entries missing by exact match, never touch `deny`.
- Parse-signal rule (project skill `parse-signal-discipline`): "that outcome must be distinguishable from 'this input legitimately does not need this check'". Hence the four separate "no bound" reasons in Task 3.
- Source-scan lint: `tests/path-guard-conformance.test.js` allows exactly one `existsSync` token in `init-verify-scope.js`. Add none there. New code reads with read-and-catch (as `readText` does) and routes any file-type or symlink decision through `plugin/bin/lib/path-guard` (`lstatType`), as `plugin/bin/lib/init/ci-workflow-review.js` does.
- Windows: `files` globs and `from` values are POSIX-form strings; filesystem paths use `path.join`. Tests assert exact strings, not `path.sep`.
- Commit style: `{Verb} {what} — {detail}`; end commit messages with the session attribution line the harness gives.
- Skill-file byte rail: `RAIL_BYTES` (52,500 B, `plugin/bin/lib/skill-audit/budgets.js`). Current sizes: `update-mode.md` 43,446 B, `SKILL.md` 41,303 B, `step-06-6-verify-scope.md` 3,837 B. Headroom for the largest growth (update-mode) is about 9,000 B; this plan adds under 2,500 B to it.

## Settled at planning (the record's red-team items)

- **Which settings file counts as "has the rule":** only the checkout's own `.claude/settings.json`. `.claude/settings.local.json` and user-level files are not read; the rule is project-level state, and the proposal only ever writes that file.
- **State matrix** (declaration = `.claude-tweaks/verify-scope.json`):

| Declaration | `testRuns` | Rule present | Interactive / update mode | `auto` |
|---|---|---|---|---|
| none | n/a | any | no `testRuns` question (nothing to add the key to); Step 6.6's starter offer comes first | report-only line, without the decline command (there is no declaration to decline into) |
| exists | absent | any | propose key and rule together | report-only list |
| exists | object | no | propose only the rule | report-only list |
| exists | object | yes | nothing | nothing |
| exists | `false` | any | nothing, never | nothing |

  A rule-only decline is not recorded: the proposal returns on the next update run until the rule exists. Re-enabling after `testRuns: false` is a hand edit (delete the key); the proposal text says so.
- **First run:** the starter write stays exactly as it is and does not include `testRuns`. After a declaration exists (just written or already there), `testRuns` is added by the same `--apply` path as in update mode. One write path, one place to prove byte preservation.
- **Edit method for the declaration:** #6452's `--apply` (textual insertion of a top-level key before the closing brace, other bytes untouched). This plan does not add a second way. Task 1 verifies that contract and stops the build if it reserializes.
- **Version source:** the installed runner's `node_modules/<package>/package.json` `version`, looked up from the command's `from` folder (else the root) and each parent up to the checkout root. Lockfiles are read for the package manager only. Not installed, version unreadable, a major the table has no row for (older or newer), and a runner that cannot be identified from the script are four distinct reasons; all four give no `workerEnv`/`via` and the "bound will not reach" text.
- **Top-level `workerEnv` with several versions:** `workerEnv` is the union (deduplicated, table order) of every command's table hit; setting a variable a given runner ignores is harmless. `via` is per command. Each command's own version and reason are in the proposal's `notes`.
- **`auto` cadence and declining from `auto`:** under `auto` the proposal is listed on every init and update run while the key is absent (non-blocking, not counted toward drift, so never a gate or a nag). A person declines it by running `/claude-tweaks:init` interactively, or `node "${CLAUDE_PLUGIN_ROOT}/bin/init-verify-scope.js" --root . --apply testRuns --decline`; the listed line names that command only when a declaration exists. `--apply testRuns --decline` with no declaration exits 1 with a message and writes nothing, as `--apply testRuns` does, so the no-declaration line never prints it.
- **The `auth` risk:** `Bash(ct-test-run:*)` is a prefix allow, so any arguments run without a prompt. The bound is that `ct-test-run` itself starts only commands the declaration lists and exits 2 otherwise (design, "The path" step 1). #6629 builds that, and its acceptance criterion 2 (an undeclared command starts nothing) is what the proposal's exposure sentence rests on. #6629 is not a prerequisite (decided by the user at planning: the prerequisites stay #6626 and #6452), so `ct-test-run` is absent from this checkout. The proposal text names the exposure rather than only saying "one permission rule is added". Task 1 Step 4 checks the sentence against `ct-test-run`'s source when the file is in the checkout at build time, and otherwise records that it could not, and the pull request body says the sentence was not checked against source.

## Review Focus

- A `package.json` that is missing, unparseable, or has no `scripts`: the proposal is `null` with a reason, never a crash and never an empty `commands` list written to the file.
- `.claude/settings.json` that is malformed JSON, has `permissions.allow` as a non-array, or is a symlink: the edit backs up, repairs only `allow`, and refuses a symlink rather than writing through it.
- A script such as `"test": "pnpm -r test"` or `turbo test`: proposed as typed, flagged as "runner not identified", never silently given a bound.
- A monorepo whose packages install different majors, or whose root has no `node_modules` at all (a fresh clone): per-command reasons, no throw.
- A declaration whose merged result would fail validation (a `suite` naming no declared suite, or a `testRuns` already present as an object): refused before any write, validator error printed, file unchanged.

---

### Task 1: Confirm the two blocking records landed

**Files:**
- Waived `plugin/bin/init-verify-scope.js`: read-only here; Step 2 reads it for #6452's `--apply`, and Task 5 modifies it.
- Waived `plugin/bin/lib/verify/declaration.js`: read-only here; Steps 1 and 3 read the `testRuns` validator and its `via` rule.
- Waived `ct-test-run`'s source (path found by `git ls-files | grep -i ct-test-run` at build time; absent when #6629 has not landed): read-only here; Step 4 reads it for the refusal of an undeclared command.

**Interfaces:**
- Produces: the exact name and signature of #6452's apply function and of the `testRuns` validator, which Task 5 consumes; the `via` shape the validator accepts, which Tasks 2 and 3 consume; and which of the two `ct-test-run` outcomes happened (Step 4), which the `Proof(auth)` line in Task 4 names.

- [ ] **Step 1: Read the validator**

Run: `grep -n "testRuns" plugin/bin/lib/verify/declaration.js`
Expected: matches that validate `testRuns` (an object with `commands`, or `false`). No matches means #6626 has not landed: stop and report NEEDS_CONTEXT.

- [ ] **Step 2: Read `--apply`**

Run: `grep -n "apply" plugin/bin/init-verify-scope.js plugin/bin/lib/init/verify-scope-starter.js`
Expected: an `--apply <keys>` flag and the function behind it. Confirm by reading that it inserts a top-level key textually and leaves every other byte alone. If it parses and reserializes, stop and report NEEDS_CONTEXT (do not relax AC3 and do not write a second editor). Note the function's name and signature for Task 5.

- [ ] **Step 3: Record the `via` shape**

Read the validator's `via` rule in `plugin/bin/lib/verify/declaration.js` and its tests. The spec describes `via` as a flag form (`-p {workers}`); the row in Task 2 stores whatever shape the validator accepts, whether that flag form or a whole command (`go test -p {workers}`). Write the accepted shape, verbatim, into the build report as `VIA_GO`; Task 2's row and test and Task 3's go-test assertion use it. If the validator accepts neither or states no shape, stop and report NEEDS_CONTEXT.

- [ ] **Step 4: Check the exposure sentence against `ct-test-run`**

Run: `git ls-files | grep -i ct-test-run`
Expected when #6629 has landed: a source file for `ct-test-run`. Read it and confirm it refuses an undeclared command (starts nothing, exits 2). Say in the build report which source lines show it. If it does not hold, change the exposure sentence in Task 5's printed text and Task 6's prose to say what the source does, and report DONE_WITH_CONCERNS.
When `ct-test-run` is not in the checkout: say so in the build report, and add one line to the pull request body, "The exposure sentence rests on #6629's acceptance criterion 2 and was not checked against `ct-test-run`'s source." Record which of the two happened; Task 4's `Proof(auth)` names it and claims no check that did not run.

- [ ] **Step 5: Record**

Write one line in the build's report naming both signatures, `VIA_GO`, and the Step 4 outcome. No commit.

### Task 2: Known-runner table

**Files:**
- Create: `plugin/bin/lib/init/test-runner-table.js`
- Test: `tests/bin-lib/init/test-runner-table.test.js`

**Interfaces:**
- Produces: `TABLE` (array of `{ runner, major, workerEnv?, via? }`, `major` is `null` for a runner outside node) and `lookupRunner(runner: string, major: number|null, table = TABLE): { workerEnv?: string[], via?: string } | null`. A `workerEnv` row holds an array of names.
- Initial rows (only facts the spec states): `{ runner: 'vitest', major: 5, workerEnv: ['VITEST_MAX_WORKERS'] }` and `{ runner: 'go test', major: null, via: VIA_GO }`, where `VIA_GO` is the `via` shape Task 1 Step 3 recorded as the one #6626's validator accepts (the spec's flag form is `-p {workers}`; use the validator's shape, not a guess). Write the literal into the row.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/init/test-runner-table.test.js`:
  - `AC1.1: vitest 5 resolves to workerEnv VITEST_MAX_WORKERS` — `lookupRunner('vitest', 5)` deep-equals `{ workerEnv: ['VITEST_MAX_WORKERS'] }`.
  - `AC2.1: a runner the table does not hold resolves to null` — `lookupRunner('mocha', 10)` is `null`.
  - `AC2.1: a held runner at a major it has no row for resolves to null, older and newer` — `lookupRunner('vitest', 4)` and `lookupRunner('vitest', 6)` are `null`.
  - `go test has one versionless row` — `lookupRunner('go test', null)` deep-equals `{ via: VIA_GO }` (the literal from Task 1 Step 3); `lookupRunner('go test', 1)` is `null`. Add one more test that the row's `via` passes #6626's validator when placed in a declaration's `commands[].via` (call `readDeclaration` over a temp declaration), so a shape mismatch fails here.
  - `lookupRunner takes an injected table` — a two-row table with one runner at majors 1 and 2 returns each row's own value.
- [ ] **Step 2: Run to verify red**

Run: `node --test tests/bin-lib/init/test-runner-table.test.js`
Expected: FAIL, cannot find module.
- [ ] **Step 3: Implement** `TABLE` and `lookupRunner` in `plugin/bin/lib/init/test-runner-table.js` (exact major match; no row returns `null`; return only the keys the row has). Header comment: one row per runner and major, and the vitest note that 5.1.0 reads `VITEST_MAX_WORKERS`, not the older per-pool variables.
- [ ] **Step 4: Run to verify green** — same command, Expected: PASS.
- [ ] **Step 5: Commit** — `git add plugin/bin/lib/init/test-runner-table.js tests/bin-lib/init/test-runner-table.test.js`; message `Add known-runner table — worker-bound variable or via form per runner and major`.

### Task 3: Compose the `testRuns` proposal

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/init/verify-scope-starter.js` (add beside `composeStarter`; do not change `detectWorkspace` or `composeStarter` return shapes — `tests/bin-lib/init/verify-scope-starter.test.js` line 96 deep-equals `detectWorkspace`'s whole result)
- Test: `tests/bin-lib/init/verify-scope-starter.test.js`

**Interfaces:**
- Consumes: `lookupRunner` (Task 2); `detectWorkspace(...)`'s `{ tool, packages, rootScripts }`; module-private `readText` and `suiteCommand`.
- Produces: `composeTestRuns({ root, workspace, fsImpl = fs }): { declaration: { commands: Array<{run, from?}>, files: string[], workerEnv?: string[] }, notes: Array<{ run, runner: string|null, major: number|null, bound: 'workerEnv'|'via'|'none', reason: string|null }> } | null` — `null` when no command was found. Also exports `RUNNER_REASONS` (the four reason strings) and `boundWarning(note): string|null`, the sentence "The worker bound will not reach {the runner behind `{run}`} ({reason}) until workerEnv or via is filled in."

Behavior the tests pin:
- Commands: each root script whose name starts with `test` becomes the typed spelling of the detected package manager (`npm test` for `test`, `{pm} run {name}` otherwise; pm from `workspace.tool`, else lockfile `pnpm-lock.yaml`/`yarn.lock`/`bun.lockb`|`bun.lock`, else npm). Each workspace package with a `test` script becomes `suiteCommand(tool, pkg)` with `from: pkg.path`. A script whose text starts with a known runner (`vitest`, `jest`, `mocha`, `pytest`, `node --test`, `cargo test`, `go test`) also adds that direct spelling (first two words for the two-word runners, the first word otherwise, plus a following `run` for vitest). A script with no known runner (`pnpm -r test`, `turbo test`) gets `runner: null`, reason `runner not identified from the script`.
- Version: for a node runner, read `node_modules/<runner>/package.json` from the command's `from` folder (root when none) up to the root; reasons `not installed`, `version unreadable`, `no table row for {runner} {major}`, `runner not identified from the script`. A non-node runner has `major: null`.
- `files`: scan the checkout (skip `node_modules`, `.git`, dot-directories, symlinks, depth cap 6 like `MAX_WALK_DEPTH`) for `*.test.{js,jsx,ts,tsx,mjs,cjs}`, `*.spec.*` the same, `test_*.py`, `*_test.py`, `*_test.go`. Glob per hit: `{top-level directory}/**/{pattern}` with the extension kept (`tests/**/*.test.js`), or `*.test.js` at the root for a root-level file. Sorted, deduplicated.
- `workerEnv`: union of table `workerEnv` hits, omitted when empty. A table `via` is set on that command as `via`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/init/verify-scope-starter.test.js`, using real temp directories under `scratchDir` like the neighbouring tests, fixtures built by writing files:
  - `AC1.1: vitest 5 fixture proposes the script command, its files, and VITEST_MAX_WORKERS` — root `package.json` `{ scripts: { test: 'vitest run' } }`, `node_modules/vitest/package.json` version `5.1.0`, `tests/a.test.js`, `tests/sub/b.test.js`. Expect `commands` to contain `{ run: 'npm test' }` and `{ run: 'vitest run' }`, `files` deep-equals `['tests/**/*.test.js']`, `workerEnv` deep-equals `['VITEST_MAX_WORKERS']`.
  - `AC2.1: an unheld runner gives no workerEnv, no via, and the bound warning` — script `mocha`, mocha installed at 10.0.0. `workerEnv` undefined, no command has `via`, `boundWarning(notes[i])` contains `will not reach`.
  - `AC2.1: each reason is its own text` — four fixtures (not installed; package.json without `version`; vitest at 4.0.0; script `pnpm -r test`) give four different `reason` strings, and `boundWarning` is non-null for each.
  - `AC8.1: two packages with different majors each use their own installed version` — pnpm workspace with `packages/a` and `packages/b` each with `test: 'vitest run'`, `packages/a/node_modules/vitest` at major 5 and `packages/b/node_modules/vitest` at major 4, real table; assert `notes` for `a` has `major: 5, bound: 'workerEnv'` and for `b` has `major: 4, bound: 'none'`.
  - `AC8.2: runner not installed anywhere carries no workerEnv and says the bound will not reach it` — script `vitest run`, no `node_modules`.
  - `go test via: a script wrapping go test proposes via with {workers}` — script `go test ./...`; the `go test` command has `via: VIA_GO` (the literal from Task 1 Step 3, the same value the table row holds).
  - `no scripts, no package.json, and an unparseable package.json give null, not an empty list` — three fixtures.
  - `composeStarter and detectWorkspace results are unchanged` — existing tests stay untouched and green (no new assertion needed).
- [ ] **Step 2: Run to verify red**

Run: `node --test tests/bin-lib/init/verify-scope-starter.test.js`
Expected: the new tests FAIL (`composeTestRuns is not a function`); the existing ones PASS.
- [ ] **Step 3: Implement** `composeTestRuns`, `boundWarning`, `RUNNER_REASONS` in `plugin/bin/lib/init/verify-scope-starter.js` and export them. Reads go through `fsImpl` with read-and-catch; per-package `package.json` scripts are read again in `composeTestRuns` (do not widen `detectWorkspace`). Update the header comment's last lines to mention the proposal.
- [ ] **Step 4: Run to verify green** — same command, Expected: all PASS.
- [ ] **Step 5: Real-input probe, scratch only.** Run `composeTestRuns` against this repository's own root from a scratch node script in the scratchpad directory, and record the printed `commands`, `files` and `notes` in the build report. Independent count: `git ls-files '*.test.js' | wc -l` against the number of files the `files` globs match (count with `git ls-files` per glob prefix); reconcile before moving on. Expected shape: the root `test` script is not identified as a known runner, so its note says `runner not identified from the script`.
- [ ] **Step 6: Commit** — `git add plugin/bin/lib/init/verify-scope-starter.js tests/bin-lib/init/verify-scope-starter.test.js`; message `Compose a testRuns proposal — commands, files and worker bound from the repository`.

### Task 4: The permission-rule edit

**Files:**
- Create: `plugin/bin/lib/init/test-runs-permission.js`
- Test: `tests/bin-lib/init/test-runs-permission.test.js`
- Waived `tests/path-guard-conformance.test.js`: not edited; Step 4 runs it to prove the new module adds no bare `existsSync`/`realpathSync`.
- Waived `.claude/settings.json`: this repository's own file is never edited by this plan; the module writes the consumer repository's file, and the tests use temp directories.

**Interfaces:**
- Produces: `RULE = 'Bash(ct-test-run:*)'`; `hasRule(root, fsImpl = fs): boolean` (reads only `{root}/.claude/settings.json`; malformed or missing is `false`); `ensureRule(root, fsImpl = fs): { changed: boolean, created: boolean, backedUp: boolean }`. A symlink or non-file at the settings path throws an `Error` whose message names the path and nothing is written.

Proof(auth): the rule is the one exact string `Bash(ct-test-run:*)`, added once to `permissions.allow` only, with `deny` byte-untouched; the proposal text names that the rule lets `ct-test-run` run any arguments unprompted while `ct-test-run` itself starts only declared commands (design "The path" step 1, built by #6629, whose acceptance criterion 2 is what that sentence rests on); and Task 1 Step 4 records either that `ct-test-run`'s source was read and refuses an undeclared command, or that it was absent from the checkout and the pull request body says the sentence was not checked against source, so no check is claimed that did not run.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/init/test-runs-permission.test.js` (real temp dirs):
  - `AC4.1: no settings file yields one holding only that rule` — file parses to `{ permissions: { allow: ['Bash(ct-test-run:*)'] } }`; `created: true`.
  - `AC4.1: a second ensure adds nothing` — second call `changed: false`, allow has the entry exactly once, file bytes identical to after the first call.
  - `AC4.1: an existing deny list and other allow entries are untouched` — `deny: ['Read(.env)']`, `allow: ['Read(node_modules/**)']` keep their values and order; the rule is appended last.
  - `AC4.1: an existing file is backed up to settings.json.bak` — `.bak` holds the previous bytes.
  - `a malformed settings file is treated as {} and backed up` and `a non-array permissions.allow is replaced by a fresh array`.
  - `a symlinked settings.json is refused and left alone`.
  - `hasRule is true only for the exact entry` — `Bash(ct-test-run:foo)` and a deny-listed copy do not count.
- [ ] **Step 2: Run to verify red** — `node --test tests/bin-lib/init/test-runs-permission.test.js`; Expected: FAIL, cannot find module.
- [ ] **Step 3: Implement** the module per the Global Constraints procedure (2-space JSON plus trailing newline for a new file; for an existing file, `JSON.stringify(obj, null, 2) + '\n'`). Type check through `plugin/bin/lib/path-guard` (`lstatType`), no bare `existsSync`/`realpathSync`.
- [ ] **Step 4: Run to verify green**, then run the source-scan suites: `node --test tests/path-guard-conformance.test.js tests/windows-hide-spawn-conformance.test.js`; Expected: PASS.
- [ ] **Step 5: Commit** — `git add plugin/bin/lib/init/test-runs-permission.js tests/bin-lib/init/test-runs-permission.test.js`; message `Add the ct-test-run permission edit — additive, deny untouched, symlink refused`.

### Task 5: CLI — print, accept, decline, report

**Review risk:** high

**Files:**
- Modify: `plugin/bin/init-verify-scope.js`
- Test: `tests/bin-lib/init/init-verify-scope-cli.test.js`

**Interfaces:**
- Consumes: `composeTestRuns`, `boundWarning` (Task 3); `ensureRule`, `hasRule` (Task 4); `readDeclaration(path, fsImpl)` from `plugin/bin/lib/verify/declaration.js` (it takes an `fsImpl` whose `readFileSync` can return the merged text, so a result is validated before it is written); #6452's apply function (name and signature recorded in Task 1).
- Produces CLI surface, added to `USAGE`:
  - `--apply testRuns` — compose the proposal, add it to the existing declaration through #6452's mechanism, validate, then `ensureRule`. Exit 0 written; exit 1 when the merged result fails validation (validator errors on stderr, nothing written, including no settings change) or no declaration exists.
  - `--apply testRuns --decline` — write `testRuns: false`, add no rule. With no declaration it exits 1 with a message ("no declaration to decline into; run init's starter first") and writes nothing, including no new file, the same as `--apply testRuns`.
  - `--rule` — only `ensureRule` (update mode, key present, rule missing). Refused with exit 2 combined with `--write` or `--drift`.
  - `--json` payload gains `testRuns: { proposal, missingRule, declined }`, and `--drift --json` gains the same object. `proposal` is the `composeTestRuns` result or `null`; `declined` is `true` only when the existing declaration has `testRuns: false`; `missingRule` is `true` only when the key is an object and `hasRule` is false. When the key already exists as an object or `false`, `proposal` is `null`.
  - The proposal text printed without `--json` states what accepting changes (declared test commands typed in this repository run through the suite-slot queue with a bounded worker count and are recorded, and one permission rule is added), names the exposure (the rule lets `ct-test-run` run any arguments without a prompt; `ct-test-run` starts only declared commands), prints each `boundWarning`, and says a repository re-enables after a decline by deleting the `testRuns` key.
- Exported for tests: `applyTestRuns({ root, proposal, decline }, deps): { ok: boolean, errors?: string[] }`, the function the flags call.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/init/init-verify-scope-cli.test.js` (in-process `run`, helper `scratchDir`, plus the existing `cli(...)`):
  - `AC1.1: the printed proposal holds the script command, the files, and workerEnv` — vitest 5 fixture from Task 3, stdout contains `"VITEST_MAX_WORKERS"` and the `files` glob.
  - `AC2.1: a runner the table does not hold prints that the bound will not reach it`.
  - `AC3.1: accepting leaves every other byte of an existing declaration as it was` — declaration written with 4-space indent, odd key order, and a trailing blank line; after `--apply testRuns`, removing the inserted `testRuns` text span from the new file yields the original bytes exactly. This is also the test that fails if the apply mechanism reserializes.
  - `AC3.2: the result parses with ok true` — `readDeclaration(path).ok === true`.
  - `AC4.1: accept adds the rule once; a second accept adds nothing, deny untouched, and a repo with no settings gets only the rule` — runs `--apply testRuns` twice; the second run exits 0 with the file unchanged.
  - `AC5.1: decline writes testRuns false and adds no rule` — the settings file does not exist afterwards.
  - `AC5.2: after a decline the drift report proposes nothing` — `--drift --json` gives `testRuns: { proposal: null, missingRule: false, declined: true }`.
  - `AC6.1: a declaration with no testRuns key lists the proposal under drift` — `proposal` non-null, `declined: false`.
  - `AC6.2: a declaration with the key and no rule lists only the rule` — `proposal: null, missingRule: true`; after `--rule`, `missingRule: false`.
  - `AC7.1: a proposal that would not validate is refused before any write, with the validator's error` — call `applyTestRuns` with a hand-built proposal whose command has `suite: 'ghost'`; result `ok: false`, errors non-empty, declaration bytes and settings unchanged.
  - `no declaration: --apply testRuns exits 1 and writes nothing` and `no declaration: --apply testRuns --decline exits 1 with the message, writes no declaration, and creates no .claude/settings.json` and `--rule with --write or --drift exits 2`.
  - Update every existing assertion that pins the full key set of the `--json` payload (grep `Object.keys` and `deepStrictEqual` over the parsed payload in this file) to include `testRuns`.
- [ ] **Step 2: Run to verify red** — `node --test tests/bin-lib/init/init-verify-scope-cli.test.js`; Expected: new tests FAIL, existing PASS except any key-set pin.
- [ ] **Step 3: Implement** the flags, `applyTestRuns`, and the `testRuns` JSON object in `plugin/bin/init-verify-scope.js`. Validation order: merge in memory through the apply mechanism, run `readDeclaration` over the merged text, write only on `ok`, then `ensureRule`. If the rule write fails after the declaration was written, exit 1 naming `--rule` as the retry. Update the file's header comment (exit codes, flags).
- [ ] **Step 4: Run to verify green** — same command, Expected: all PASS; then `node --test tests/path-guard-conformance.test.js` Expected PASS (no new `existsSync` here).
- [ ] **Step 5: Commit** — `git add plugin/bin/init-verify-scope.js tests/bin-lib/init/init-verify-scope-cli.test.js`; message `Wire the testRuns proposal into init-verify-scope — apply, decline, rule, drift report`.

### Task 6: Skill prose and docs

**Files:**
- Modify: `plugin/skills/init/bootstrap/step-06-6-verify-scope.md`
- Modify: `plugin/skills/init/update-mode.md` (add after the "Verify-Scope Drift" row table, before "CI Workflow Review")
- Modify: `plugin/skills/init/SKILL.md` (Step 6.6 summary line, 119-121)
- Modify: `docs/plugin-structure.md` (the `init/` module line ~110 and the `init-verify-scope.js` command line ~320)
- Modify: `tests/verify-scope-declaration.test.js` (one pin, near line 352)

**Interfaces:**
- Consumes: the CLI surface from Task 5.

- [ ] **Step 1: Pin first.** In `tests/verify-scope-declaration.test.js` beside the Step 6.6 existence pin, add `step 6.6 states the testRuns proposal rules` asserting `step-06-6-verify-scope.md` includes `--apply testRuns`, `testRuns: false`, `Bash(ct-test-run:*)` and the literal `report-only`, and `update-mode.md` includes `testRuns` inside its Verify-Scope section. Run `node --test tests/verify-scope-declaration.test.js`; Expected: the new test FAILS. Prove it can go red again by confirming it fails now (this is the go-red).
- [ ] **Step 2: Edit `step-06-6-verify-scope.md`.** Add a section `## 3. Propose test runs` (renumber the existing "What this step never does" to 4) holding: the detection command `node "${CLAUDE_PLUGIN_ROOT}/bin/init-verify-scope.js" --root . --json` and reading `testRuns`; the one question (`header: "Test runs"`, options `Accept (Recommended)` / `Decline`) with the Task 5 text; accept runs `... --root . --apply testRuns`, decline runs `... --root . --apply testRuns --decline`; the state matrix rows that stay quiet; and the `auto` rule: list the proposal as report-only, as update mode lists its rows, and write neither the key nor `testRuns: false`; the report-only line names `--apply testRuns --decline` only when a declaration exists, and prints no decline command when there is none (it changes how the repository's test commands run; recorded in the design's Decisions, 2026-12-05). Change the "Already declared" paragraph so `exists — left unchanged` still applies to the starter, and add that an existing declaration still gets the `testRuns` question. Keep every existing sentence the CLI test or prose pins reference.
- [ ] **Step 3: Edit `update-mode.md`.** Add a `### Test Runs Proposal` table (columns `Signal | Detection | Surfacing`) with two rows: key absent, using `--drift --json`'s `testRuns.proposal`; key present and rule absent, using `testRuns.missingRule`. Detection names `declared: false` (nothing to report), exit 1 (the declaration is invalid: its own finding), and `declined: true` (nothing, never). Surfacing is report-only in `auto`, and one `AskUserQuestion` otherwise, accept running `--apply testRuns` or `--rule`. State, as the CI Workflow Review rows do, that these rows do not count toward Phase 1u.6's Total drift count (a declined or deferred proposal lasts across runs and would force the full pass every time) and that their lines are listed in the Quick Audit block on the early exit.
- [ ] **Step 4: Edit `SKILL.md` Step 6.6 summary** to add "then proposes the `testRuns` key and `Bash(ct-test-run:*)` rule (accept, or decline as `testRuns: false`)". Edit the two `docs/plugin-structure.md` lines to name `test-runner-table.js`, `test-runs-permission.js`, the new flags and the `testRuns` JSON object.
- [ ] **Step 5: Sweeps and sizes.** Run `git grep -n -i -e "left unchanged" -e "create-if-absent" -e "Write starter" -- plugin/skills docs tests` and classify each hit in the build report as changed or no-change; run `wc -c` on the three skill files and record the headroom against `RAIL_BYTES`; read `docs/skill-graph.md` line 454 and record "no change".
- [ ] **Step 6: Run to verify green**

Run: `node --test tests/verify-scope-declaration.test.js tests/skill-size-single-source.test.js tests/bin-lib/skill-audit`
Expected: PASS. Then queue the whole suite once, redirected to a file (`npm test -- --full > {scratchpad}/full.txt 2>&1`) and read the failure count from the file; docs and skill prose are pinned by conformance tests, so a scoped run alone is not enough.
- [ ] **Step 7: Commit** — `git add plugin/skills/init docs/plugin-structure.md tests/verify-scope-declaration.test.js`; message `Propose test runs in init — Step 6.6 question, update-mode rows, auto stays report-only`.

---

## Spec coverage

| Spec item | Task |
|---|---|
| Known-runner table, lookup returns none for an unheld runner or version | 2 |
| `composeStarter` or beside it composes commands, files, worker bound | 3 |
| CLI prints, adds via #6452's apply, writes `testRuns: false`, validates before writing | 5 |
| Step 6.6 one question with what-accepting-changes text and the no-bound sentence | 5 (text), 6 (prose) |
| Accept adds the rule non-destructively, creating the file | 4, 5 |
| Update mode: key and rule, rule only, nothing for `false` | 5 (JSON), 6 (rows) |
| Gotcha: build on `--apply`, no second editor | 1, 5 |
| Gotcha: `auto` is report-only | 6 |
| Gotcha: wrapper scripts proposed as typed and flagged | 3 |
| Gotcha: the two pinned tests (`verify-scope-declaration`, `path-guard-conformance`) | 4, 5, 6 |
| AC1 to AC8 | cited by id in the test names above; AC8.1/8.2 in Task 3, AC1/AC2 in Tasks 2, 3, 5, AC3 to AC7 in Tasks 4, 5 |
