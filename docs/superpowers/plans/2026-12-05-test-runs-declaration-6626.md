# Test-Runs Declaration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the top-level `testRuns` key to `.claude-tweaks/verify-scope.json` with a strict validator, one reader (`readDeclared`) and one matcher (`matchCommand`), so later parts read what a repository declared about its test runs.

**Architecture:** `readDeclaration` (`plugin/bin/lib/verify/declaration.js`) validates `testRuns` after `checks` and always returns `decl.testRuns` (`null` / `false` / object). `declaration.js` also defines and exports `splitWords`, the one tokenization. A new module `plugin/bin/lib/test-runs/declared.js` is a thin layer over `readDeclaration`, `resolveScopePath` and `splitWords`, so there is one parse of the file and requires run in one direction only (`declared.js` requires `declaration.js`, never the reverse). Nothing reads the key for behavior yet.

**Tech Stack:** Node 18+ CommonJS, `node:test`, no dependencies.

**Spec:** record #6626 (body at `/var/folders/3_/yhpy3n5s7lqbrwkb0t0k57pw0000gn/T/ct-session-0f670f24-7029-4240-bc3f-f8818db362f3/specify-plan-body-6626.md`); the order's design, "The declaration", is `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md` (in the main worktree, not in this checkout).

## Global Constraints

- `testRuns` is a top-level key only. Spec Gotcha, verbatim: "A new key inside an existing block (`ci`, `impact`, `concurrency`) breaks the previous release's reader, which checks each block's keys strictly."
- Probed fact (v6.186.0, the previous release): its `readDeclaration` has no top-level unknown-key check. `git grep -n -E "Object\.keys\(raw\)" v6.186.0 -- plugin/bin tools` prints nothing (exit 1); the control `git grep -n -F "Object.keys(raw.concurrency)" HEAD -- plugin/bin/lib/verify/declaration.js` matches line 253, so the form of search works on this tree. A build older than the key therefore ignores it. Ten files under `plugin/bin` and `tools` call `readDeclaration` (`git grep -l readDeclaration -- plugin/bin tools`; listed in Task 3); none spreads or pins the parsed object's keys (`git grep -n -E "\.\.\.decl\b|Object\.keys\(decl" -- plugin/bin tools` finds only `...decl.suites` spreads in `verify.js` and `packet-gather.js`).
- Expand-contract freeze: while the previous release is the `testRuns`-unaware reader, the shape of `testRuns` only grows by adding optional keys. Record this, with the removal condition "once no installed plugin build older than the release shipping `testRuns` can read the committed file", as a comment beside the validator and in `test-runs.md`.
- Decisions settled here (the spec's red-team items):
  - Tokenization: `run` and each `ignore` entry are split on runs of whitespace (`/\s+/` after trim); no shell quoting, no env-prefix handling (`FOO=1 npm test` matches nothing). An empty or all-whitespace `run` is an error. The matcher takes already-split words; an empty words list returns `null`.
  - `suite` semantics: optional; when given, it must name a suite declared under `checks.tests` (error otherwise). An explicit `suite` always wins over the implicit rule "a command whose `run` is a suite's check command". Combining `suite` with `picksFiles`, or with `via`, is allowed. Two commands whose normalized `run` words are equal are an error (duplicate `run`).
  - `via` is a non-empty string; a `via` without `{workers}` is valid, and `workerEnv` is independent of `via`.
  - `files` entries and `from` are non-empty strings that are relative: no leading `/` or `\`, no drive prefix (`C:`), no `..` segment (either separator). `files` globs use the repository's one dialect (`globToRegExp` in `plugin/bin/lib/issues/blast-radius.js`); a leading `!` (negation) is an error. `from` existence is not checked at parse time; consumers check it.
  - `workerEnv` names match `/^[A-Za-z_][A-Za-z0-9_]*$/`; `ignore` entries are non-empty after trim.
  - Reader contract: `readDeclared(root, { fs } = {})` returns `{ status }` with `status` one of `'no-declaration'` (file missing), `'absent'` (`decl.testRuns === null`), `'declined'`, `'invalid'` (plus `errors`, a non-empty string array), `'declared'` (plus `commands`, `files`, `workerEnv`, `ignore`). A non-ENOENT read failure, bad JSON, a validation failure and any thrown error are `'invalid'`; it never throws.
- Governing project skill `verify-scope-rule-kind`, quoted: "A top-level key needs no compatibility value, since an older reader ignores it." and "`git grep -l readDeclaration -- plugin/bin tools` lists them" (every reader gets the new field).
- Governing project skill `bin-source-scan-conformance`: new code under `plugin/bin/` takes its filesystem access through the injected `fs` seam and routes any path check through `plugin/bin/lib/path-guard`; no bare `fs.existsSync`/`fs.realpathSync`.
- Byte-pin check: `plugin/skills/test/verification.md` is 52,207 B against the 52,500 B rail (293 B headroom), so it takes no new prose. The one pointer line goes in `plugin/skills/test/SKILL.md` (27,369 B). `test-runs.md` is a new file, well under the rail.
- Behavioral claim carried from the spec, "a build older than the key ignores it": produced by the absence of any top-level key check in the previous reader (probe above) and pinned by Task 3's previous-release test.

## Review Focus

1. A `testRuns` of the wrong type (`true`, `null`, an array, a string): one error naming the type, never a crash. Pinned in Task 1.
2. Two invalid commands in one declaration: every error is reported in the one result, not only the first. Pinned in Task 1.
3. `commands` entries that are not objects, or `run` values with tabs, double spaces, or only whitespace: normalized or rejected, never matched wrongly. Pinned in Tasks 1 and 2.
4. A declaration file that is unreadable (a directory), is bad JSON, or has no `testRuns` key: the reader returns a status and never throws. Pinned in Task 2.
5. A `testRuns` key with a deliberately invalid shape inside a committed declaration read by the previous release: the previous reader still returns `ok: true`. Pinned in Task 3.

---

### Task 1: Validate `testRuns` in `readDeclaration`

**Files:**
- Modify: `plugin/bin/lib/verify/declaration.js` (a validator block after `checks`/`retry`, the `decl.testRuns` field in the returned `decl`, the freeze comment)
- Test: `tests/bin-lib/verify/declaration.test.js`

**Interfaces:**
- Consumes: the file-local `suites`/`declared` (names under `checks.tests`), `isPlainObject`, and `globToRegExp` is not needed here.
- Produces: `decl.testRuns` is `null` (key absent), `false` (declined) or `{ commands: Array<{ run: string, via: string|null, picksFiles: boolean, from: string|null, suite: string|null }>, files: string[], workerEnv: string[], ignore: string[] }`. A module-level `TEST_RUNS_KEYS = ['commands','files','workerEnv','ignore']` and `TEST_RUNS_COMMAND_KEYS = ['run','via','picksFiles','from','suite']` are exported for Task 2's tests. `splitWords(text: string): string[]` (trim, split on `/\s+/`, `[]` for blank) is defined and exported here: Task 1's duplicate-`run` check uses it, and Task 2's `declared.js` imports it from this module (no definition in `declared.js`, so no circular require). `run` in the parsed command is the trimmed original text, not the word array.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/verify/declaration.test.js`, reusing its `EXAMPLE`, `fakeFs` and `readJson`. Test names carry the acceptance clause id:
  - `AC1.1: a valid testRuns object parses ok with the four lists and defaults`: build the fixture from a copy of `EXAMPLE` whose `checks.tests` also declares a `tests` suite (`EXAMPLE` declares only `api` and `web`, and the spec's example object carries `suite: "tests"`, which Task 1's own unknown-suite check would otherwise reject); assert `decl.testRuns` deep-equals the spec's example object with `via/from/suite` defaulting to `null` and `picksFiles` to `false`, and `workerEnv`/`ignore` equal `[]` when omitted.
  - `AC2.1: testRuns false parses to false`; `AC2.2: no testRuns key parses to null` (`decl.testRuns === null`).
  - `AC3.1`: `testRuns: true`, `testRuns: null` and `testRuns: []` each give an error starting `testRuns: must be false or an object`.
  - `AC3.2`: missing `commands`, `commands: []` and `commands: 'npm test'` each give `testRuns.commands: must be a non-empty array of commands`; a missing `files` gives `testRuns.files: must be an array of relative globs`.
  - `AC3.3`: `commands: [{ picksFiles: true }]` and a `run` of `'   '` give `testRuns.commands[0].run: must be a non-empty string`.
  - `AC3.4`: `{ run: 'npm test', suite: 'nope' }` gives `testRuns.commands[0].suite: unknown suite "nope" (declared: api, web)`.
  - `AC3.5`: `from: 'a/../b'` and `from: '/abs'` and `files: ['../x/**']` and `files: ['!a']` each give their own error naming the path and the rule.
  - `AC3.6`: `testRuns: { commands: [...], files: [...], colour: 1 }` gives `testRuns: unknown key(s) "colour" (allowed: commands, files, workerEnv, ignore)`.
  - `AC3.7`: `commands: [{ run: 'npm test', extra: 1 }]` gives `testRuns.commands[0]: unknown key(s) "extra" (allowed: run, via, picksFiles, from, suite)`.
  - `AC3.1-3.7 together`: one declaration holding a bad `from`, an unknown suite and an unknown command key returns all three errors in one `errors` array.
  - Review-focus pins: a duplicate `run` (`'npm test'` and `'npm  test'`) is `testRuns.commands[1].run: duplicate of commands[0]`; `via: ''`, `picksFiles: 'yes'`, `workerEnv: ['1BAD']` and a non-array `ignore` each error; a `via` without `{workers}` is valid; a command that is not an object errors.
  - `splitWords('npm   test\t-- x')` equals `['npm','test','--','x']` and `splitWords('   ')` equals `[]` (the tokenization's home test).
  - `testRuns key set is pinned`: `Object.keys(readJson(EXAMPLE).decl).sort()` equals the full key list including `testRuns` (the guard against a consumer or a later change silently widening the parsed shape).
- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/verify/declaration.test.js`. Expected: the new tests FAIL (`decl.testRuns` is `undefined`); existing tests PASS.
- [ ] **Step 3: Implement** `validateTestRuns(raw.testRuns, declaredSuiteNames, suites)` as a file-local function in `declaration.js` returning `{ value, errors }`, called after the `retry` block so `suite` resolves against `declared`; push its errors into the shared `errors` array and set `decl.testRuns` to `value` only when no error was added by it (else `null` is irrelevant because the result is `ok: false`). Relative-path rule: one local helper `isRelativeNoDotDot(p)` (non-empty string, no leading `/` or `\`, no `^[A-Za-z]:`, no `..` segment on `[\\/]`), modeled on `isSafeMapPath`. Error strings are exactly those in Step 1. Define `splitWords` file-locally in `declaration.js`, use it for the duplicate-`run` comparison (normalized words joined by a single space), and add `splitWords`, `TEST_RUNS_KEYS` and `TEST_RUNS_COMMAND_KEYS` to `module.exports`. Add the freeze comment (growth only by optional keys; removal condition from Global Constraints) above the validator.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Revert-prove** each `AC3.x` test: delete its one check in the validator, confirm only that test goes red, restore. (Guard-branch discrimination: the duplicate-`run`, `from`, `files` negation and unknown-suite checks each have a fixture on which only that check decides, as the tests above use one defect per fixture.)
- [ ] **Step 6: Commit** `Add testRuns validation to the verify declaration — strict top-level key, reader field always present`.

### Task 2: The reader and the matcher

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-runs/declared.js`
- Test: `tests/bin-lib/test-runs/declared.test.js`

**Interfaces:**
- Consumes: `readDeclaration`, `resolveScopePath`, `DECLARATION_PATH`, `splitWords` from `plugin/bin/lib/verify/declaration.js`; the parsed `decl.testRuns` from Task 1.
- Produces:
  - `readDeclared(root: string, opts?: { fs?: { readFileSync } }): Result` where `Result` is `{ status: 'no-declaration' } | { status: 'absent' } | { status: 'declined' } | { status: 'invalid', errors: string[] } | { status: 'declared', commands, files, workerEnv, ignore }` (the arrays are those of `decl.testRuns`).
  - `matchCommand(commands: Array<{ run: string }>, words: string[]): object | null` returns the command whose `run` words are the longest leading match of `words`, or `null`.
  - `splitWords` is re-exported from `declaration.js` (defined in Task 1), so `require('.../test-runs/declared').splitWords` is the same function; `declared.js` does not define it.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/test-runs/declared.test.js`, using an injected fake `fs` like `fakeFs` in `tests/bin-lib/verify/declaration.test.js`:
  - `AC4.1: the longest run wins`: commands `npm test` and `npm test -- --full`; words `['npm','test','--','--full']` returns the second; words `['npm','test']` returns the first.
  - `AC4.2: whole words only`: `['npm','testx']` returns `null`; `['npm']` returns `null`.
  - `AC4.3: undeclared command returns null`; `[]` returns `null`; `['FOO=1','npm','test']` returns `null`.
  - `AC5.1: no verify-scope.json gives no-declaration`; a read of a directory path (EISDIR), bad JSON and a validation failure each give `invalid` with non-empty `errors`; a `fs` whose `readFileSync` throws a non-Error value gives `invalid` and does not throw (name this test `AC5.2: the reader never throws`; it covers the EISDIR, bad-JSON and non-Error cases, each asserted with `assert.doesNotThrow`).
  - `absent` for a declaration without the key, `declined` for `false`, `declared` carrying the four lists with defaults.
  - `splitWords` re-export: `declared.splitWords === require('.../verify/declaration').splitWords`.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/test-runs/declared.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `readDeclared` and `matchCommand` in `declared.js`, importing `splitWords` from `declaration.js` and re-exporting it. `readDeclared` resolves `resolveScopePath(DECLARATION_PATH, root, root)` and calls `readDeclaration(file, fs, { selfPath: DECLARATION_PATH })` inside try/catch; it adds no I/O of its own. `matchCommand` splits each `run` with `splitWords` and compares word-by-word, keeping the longest; ties cannot occur because Task 1 rejects duplicates.
- [ ] **Step 4: Run** the same command. Expected: PASS. Also run `node tools/run-tests.js tests/bin-lib/verify/declaration.test.js` (Task 1's module change feeds this one) and expect PASS.
- [ ] **Step 5: Real-writer probe.** Run the reader once against this checkout (`node -e "console.log(require('./plugin/bin/lib/test-runs/declared').readDeclared(process.cwd()))"` from the checkout root) and record the printed status in the build handoff. Expected: `{ status: 'absent' }`, because the committed file does not carry the key yet.
- [ ] **Step 6: Revert-prove** the longest-match rule (change to first-match) and the whole-word rule (change to `startsWith` on the joined string); each turns exactly its `AC4.x` test red. Restore.
- [ ] **Step 7: Commit** `Add the testRuns reader and command matcher — one status result, longest whole-word match`.

### Task 3: Previous-release proof and every reader of the declaration

**Files:**
- Modify: `tests/verify-scope-declaration.test.js` (generalize `loadReleaseReader` to take an entry path; add the two `AC6` tests)
- Audit (read only, `Waived` below): the ten files that call `readDeclaration`

**Interfaces:**
- Consumes: `loadReleaseReader(tag, dir, cwd)` and `withLatestReleaseReader` in that file; the previous release's `selectScope` from `plugin/bin/lib/verify/scope.js` at the tag.
- Produces: `loadReleaseModule(tag, dir, relPath, cwd = REPO_ROOT)`, the existing materializer with `READER_PATH` replaced by the `relPath` argument (`loadReleaseReader` calls it with `READER_PATH`), so the tag's `scope.js` loads the same way.

- [ ] **Step 1: Write the failing tests** (they pass once the loader is generalized; write them first against the old loader to see them fail on the missing function):
  - `AC6.1: the previous release's reader parses the committed declaration with a testRuns key added`: read `DECL`, add `testRuns` (the spec's valid example, suite `tests`), also an invalid `testRuns` (`{ commands: 3 }`) as a second fixture, write each to the temp dir, assert `assertReleaseReaderAccepts` passes for both.
  - `AC6.2: the previous release's scope selection returns the same suites with and without the key`: with the release `readDeclaration` and release `selectScope` (loaded by `loadReleaseModule(tag, dir, 'plugin/bin/lib/verify/scope.js')`), parse the committed file and the same file plus `testRuns`; for the changed-path sets `['plugin/bin/verify.js']`, `['tests/x.test.js']`, `['docs/README.md']`, `['tools/run-tests.js']` assert `selectScope({ decl, files, stamp: STAMP })` deep-equals across the two (impact context `null`, so impact rules fall back to full on both sides).
  - `the current reader sees the committed declaration unchanged`: `readDeclaration(DECL).decl.testRuns` is `null` today (the committed file does not declare the key; the three declaring parts add it).
- [ ] **Step 2: Run** `node tools/run-tests.js tests/verify-scope-declaration.test.js`. Expected before the loader change: the `AC6.2` test FAILS; after Step 3: PASS (the suite skips the release tests, with the reason named, in a clone with no `v*` tag).
- [ ] **Step 3: Generalize the loader** as described and re-run. Expected: PASS.
- [ ] **Step 4: Reader audit.** Confirm, from the output of `git grep -l readDeclaration -- plugin/bin tools` and `git grep -l -E "verify-scope|readDeclaration" v6.186.0 -- plugin/bin tools`, that no reader rejects or mishandles an unknown top-level key; AC6.1/AC6.2 are the pins. Record the file counts (10 callers at this commit) in the build handoff.
- [ ] **Step 5: Commit** `Pin the previous-release reader against a testRuns key — parse and scope selection unchanged`.

Waived plugin/bin/acceptance-packet.js: read-only audit in Task 3 Step 4, reads `decl.suites`, never the key set.
Waived plugin/bin/verify.js: read-only audit in Task 3 Step 4; nothing reads `testRuns` in this part, the report field belongs to the "Check cost in the verify report" part.
Waived plugin/bin/residue.js, plugin/bin/qa-stamp.js, plugin/bin/init-verify-scope.js, plugin/bin/lib/init/ci-workflow-review.js, plugin/bin/lib/review-context/size-proxy.js, tools/run-tests.js: read-only audit in Task 3 Step 4; each takes named fields (`ci`, `suites`, `localRuns`, `impact`), none spreads the declaration.
Waived plugin/bin/lib/init/verify-scope-starter.js: init proposing the key is the "Init proposes test runs" part (Non-Goals).
Waived plugin/bin/lib/verify/scope.js: read by Task 3's AC6.2 at the previous tag; this part does not change selection.

### Task 4: Reference sub-file and the documentation sites

**Files:**
- Create: `plugin/skills/test/test-runs.md`
- Modify: `plugin/skills/test/SKILL.md` (one pointer line)
- Modify: `docs/plugin-structure.md` (the `plugin/bin/lib/` listing gains a `test-runs/` entry; the `test` row of the per-skill sub-file table at line 209 gains `test-runs.md`; the `verify/` entry's declaration description names `testRuns`)
- Modify: `docs/getting-started.md` (the Verify scope paragraph gains one sentence on the key)
- Test: none new; the existing conformance suites run in Step 3.

**Interfaces:**
- Consumes: the design's "The declaration" text (read it from the main worktree path above).
- Produces: `test-runs.md` stating each key as the design states it (`false` declines; `commands` and its five fields; `files`; `workerEnv`; `ignore`), the settled decisions from Global Constraints (tokenization, `suite` precedence, duplicate `run`, relative-path rules, `via` and `workerEnv` independence), the permission rule `Bash(ct-test-run:*)` in `.claude/settings.json`, and the freeze note with its removal condition. First line is the "Read when ..." sentence the sibling sub-files use (`suite-slots.md` is the model).

- [ ] **Step 1: Write `test-runs.md`** in the shape of `suite-slots.md` (one-line "Read when" opener, `#` title, tables for the keys). The pointer line in `SKILL.md` sits beside its other lazy-load pointers and says to read `test-runs.md` when the declaration has a `testRuns` key.
- [ ] **Step 2: Update the three docs sites** named in Files. `docs/plugin-structure.md` lines are long single-line entries: add by appending to the existing line, never reflowing it.
- [ ] **Step 3: Prose-pin check.** Run `git grep -n -F "suite-slots.md" -- tests plugin docs` and `git grep -n -F "ci-source.md" -- tests` (one call each) and confirm no test enumerates the `test` skill's sub-files or its word budgets in a way the new file or the pointer line breaks; list any hit in the handoff. Then run `node tools/run-tests.js tests/skill-catalog-completeness.test.js tests/skill-conventions.test.js tests/bin-lib/verify/declaration.test.js tests/bin-lib/test-runs/declared.test.js tests/verify-scope-declaration.test.js` and expect PASS; CI runs the whole suite at the PR.
- [ ] **Step 4: Measure** `wc -c plugin/skills/test/test-runs.md plugin/skills/test/SKILL.md`; expected both under 52,500 B. Record the figures.
- [ ] **Step 5: Run the previous-release proof** in `tests/verify-scope-declaration.test.js` (AC6.1, AC6.2) and confirm it passes, not skipped.

Proof(public-contract): the previous release's `declaration.js` (v6.186.0, materialized by `tests/verify-scope-declaration.test.js`) returns `ok: true` for the committed declaration with a valid and with an invalid `testRuns` key added, and its `selectScope` returns identical suites for four changed-path sets with and without the key (AC6.1, AC6.2).

- [ ] **Step 6: Commit** `Document the testRuns key — test-runs.md reference, structure and getting-started entries`.

---

## Spec coverage map

| Spec item | Task |
|---|---|
| Deliverable 1, 2 (validator, defaults, strict keys) | Task 1 |
| Deliverable 3 (reader, matcher) | Task 2 |
| Deliverable 4 (reference sub-file, permission rule) | Task 4 |
| Deliverable 5 (every other site of `verify-scope-rule-kind`) | Tasks 3, 4 (reader audit, docs); `verify-scope-starter.js` waived above |
| AC1.1 | Task 1 |
| AC2.1, AC2.2 | Task 1 |
| AC3.1 through AC3.7 | Task 1 |
| AC4.1 through AC4.3 | Task 2 |
| AC5.1 | Task 2 |
| AC6.1, AC6.2 | Task 3 |

Waived `plugin/skills/test/verification.md` Re-verify scoping table and `tests/test-skill-affected-conformance.test.js` row pins: the key changes no scope selection, so no row is added; the 293 B headroom there is kept.

Waived `plugin/bin/lib/timing/derive.js` and `plugin/bin/verify.js` report fields: no `verify` event or `report.json` field is added in this part.

Waived `.claude/skills/verify-scope-rule-kind/SKILL.md` edit: its "top-level behavior key" list already covers this key shape; the one new fact, the `testRuns` freeze, lives in `declaration.js` and `test-runs.md`.
