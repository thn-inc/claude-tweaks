# Test-runs declaration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the top-level `testRuns` key of `.claude-tweaks/verify-scope.json` valid, parsed and readable through one reader, and make the #6627 report read it through that reader.

**Architecture:** `readDeclaration` (plugin/bin/lib/verify/declaration.js) validates `testRuns` strictly after `checks` and always returns `decl.testRuns` (`null` | `false` | normalized object). A new module `plugin/bin/lib/test-runs/declared.js` is a thin layer over `readDeclaration` + `resolveScopePath`, returning a tagged outcome, plus a whole-word longest-leading-match matcher. `verify.js`'s `report.json` `testRuns` block (shipped by #6627, built first) switches from re-parsing the raw JSON to the validated `decl.testRuns` and this module's matcher.

**Tech Stack:** Node 18+ CommonJS, `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T154159-record-6626/work/6626-spec.md` (record #6626); order design: `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, "The declaration".

No `Scope keywords:` line: a first audit with `testRuns, readDeclaration, testRunsFor` matched 45 files — the `readDeclaration` readers Task 1 Step 5 audits read-only, design/journey/plan docs, and engine timing code using an unrelated `testRuns` total; none needs a change beyond the tasks below.

## Global Constraints

- `testRuns` goes at the top level only; `false` is the one non-object value accepted (spec Gotchas).
- `readDeclaration` must keep returning every error in one result (existing contract: "Every invalid field is reported, not just the first").
- Commit message style: `{Verb} {what} — {detail}`, ending with `refs #6626` (never `closes`/`fixes`), plus the trailer line `Claude-Session: https://claude.ai/code/session_017vXcAenkz5rqm9FyUdspEh`.
- Governing skill `.claude/skills/verify-scope-rule-kind/SKILL.md`, quoted verbatim:
  - "**`declaration.js` validates the value and any key it depends on.** `localRuns` accepts only `"on-request"` and is an error without a `ci` block; the parsed declaration always carries the key (`null` when absent), pinned in `tests/bin-lib/verify/declaration.test.js`. A top-level key needs no compatibility value, since an older reader ignores it."
  - "**Every reader of the parsed declaration, not only `verify.js`.** `git grep -l readDeclaration -- plugin/bin tools` lists them"
  - "**The committed declaration stays readable by the previous release.** The installed plugin build reads this repo's committed `.claude-tweaks/verify-scope.json` with older code."
  - Anti-pattern row: "Adding a key inside an existing block (`impact`, `ci`, `concurrency`) because a new top-level block needed no compatibility value | `readDeclaration` has no unknown-key check at the top level, so an older reader ignores a new block (#4347's `ci`, #5119's `concurrency`). Each block checks its own keys (`IMPACT_KEYS`, `CI_KEYS`, `CONCURRENCY_KEYS`), so a release that knows the block rejects the committed file over one new key inside it"
  - Items 3 (lazy load) and 4 (fallback reasons) of "The check", and "Adding an impact rule over a new path prefix", do not apply: `testRuns` selects no suites and reads nothing from disk or network beyond the declaration itself. `scope.js`, `impact-selection.md`, `verification.md`'s Re-verify scoping table and `verify-scope-starter.js` need no change (init proposing the key is a Non-Goal).
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- Maturity `established`: "For any task modifying pre-existing behavior, write a full characterization test covering edge cases before changing it — published or external consumers may depend on them."

## Planning decisions (settling the spec's red-team gotchas)

- **Words.** `run` and each `ignore` entry are split on runs of whitespace (`/\s+/`, trimmed); no shell quoting, no env-prefix stripping inside the declaration. The matcher takes an already-split words array; an empty or non-array input returns `null`. Env-prefix and `cd x &&` stripping stays the caller's job (report.js's existing `commandTokens`).
- **Duplicates.** Two commands whose `run` splits to the same words is an error (`testRuns.commands[i].run: duplicates commands[j].run`), so the longest match is always unique.
- **`suite`.** Must name a suite declared under `checks.tests`; when absent, the parsed command carries `suite: null`. No check against the implicit "run equals a suite's check command" rule here — resolving which suite a run means is the path's job (a later part); an explicit `suite` wins there. `suite` and `picksFiles` may combine.
- **`via`.** A non-empty string; `{workers}` optional (a `via` without it simply gets no bound substituted). `workerEnv` and `{workers}` are independent ways to pass the same bound.
- **Paths.** `from` and every `files` glob must be a non-empty relative path: not starting with `/` or `\`, no drive letter (`/^[A-Za-z]:/`), no `..` segment (split on `/` or `\`). `from` existence is a consumer concern, not checked at parse. Glob dialect is the one `rules[].match` uses (`globToRegExp` from `plugin/bin/lib/issues/blast-radius.js`); no negation syntax.
- **`workerEnv`.** Each entry matches `/^[A-Za-z_][A-Za-z0-9_]*$/`.
- **Strictness and expand-contract.** The `testRuns` object and each command check their keys strictly (`TEST_RUNS_KEYS`, `TEST_RUNS_COMMAND_KEYS`). Comment beside the validator: a later key inside `testRuns` breaks the release that first ships this validator, exactly as for `ci`/`concurrency`; extending it needs either a new top-level key or the committed declaration to omit the new key until no installed build older than the extension reads it (removal condition for that window).
- **Reader outcomes.** `readTestRuns(root, { fs } = {})` returns exactly one of:
  `{ status: 'no-declaration' }` (file missing — ENOENT) · `{ status: 'absent' }` · `{ status: 'declined' }` · `{ status: 'invalid', errors: string[] }` (any other read error, bad JSON, or validation errors — everything `readDeclaration` returns `ok: false` for, plus any thrown exception, caught, as `errors: [message]`) · `{ status: 'declared', commands, files, workerEnv, ignore }`. A `root` that is not a non-empty string is `invalid` with `errors: ['test-runs: root must be a non-empty path']`.

## Review Focus

1. A `testRuns` with an invalid shape now makes `readDeclaration` return `ok: false`, which makes every `verify.js --scope` run exit 2 for that repo (same as an invalid `ci` block) — Task 3 pins it in `cost-cli.test.js`.
2. A call matched by two entries whose words share a prefix but differ in token boundary (`npm test` vs `npm testx`) — whole-word matching, Task 2.
3. Duplicate `run` entries differing only in whitespace (`"npm  test"` vs `"npm test"`) — Task 1's duplicate check compares split words.
4. A Windows-shaped path in `from`/`files` (`C:\x`, `..\x`) — Task 1.
5. A `testRuns` command list holding a non-object entry (`"npm test"` as a bare string) — Task 1 reports `testRuns.commands[i]: must be an object`.

---

### Task 1: Validate `testRuns` in `readDeclaration`

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/verify/declaration.js` (new constants beside `CONCURRENCY_KEYS`; validator block after `concurrency`, before `rules`; `testRuns` added to the returned `decl`; export `TEST_RUNS_KEYS`, `TEST_RUNS_COMMAND_KEYS`)
- Test: `tests/bin-lib/verify/declaration.test.js`

**Interfaces:**
- Produces: `decl.testRuns` — `null` (key absent) | `false` | `{ commands: Array<{ run: string, via: string|null, picksFiles: boolean, from: string|null, suite: string|null }>, files: string[], workerEnv: string[], ignore: string[] }`. `TEST_RUNS_KEYS = ['commands', 'files', 'workerEnv', 'ignore']`, `TEST_RUNS_COMMAND_KEYS = ['run', 'via', 'picksFiles', 'from', 'suite']`.
- Error strings (exact, each its own entry):
  - `testRuns: must be false or an object of {commands, files, workerEnv?, ignore?}`
  - `testRuns: unknown key(s) "x" (allowed: commands, files, workerEnv, ignore)` (same JSON-quoted list format as `concurrency`)
  - `testRuns.commands: required — a non-empty array of {run, via?, picksFiles?, from?, suite?}` (missing, non-array or empty)
  - `testRuns.commands[i]: must be an object`
  - `testRuns.commands[i]: unknown key(s) "x" (allowed: run, via, picksFiles, from, suite)`
  - `testRuns.commands[i].run: must be a non-empty string` (judged after trimming: a whitespace-only `run` is this error; the same trim rule applies to `via` and each `ignore` entry)
  - `testRuns.commands[i].run: duplicates commands[j].run`
  - `testRuns.commands[i].via: must be a non-empty string when present`
  - `testRuns.commands[i].picksFiles: must be a boolean when present`
  - `testRuns.commands[i].from: must be a relative folder with no .. segment`
  - `testRuns.commands[i].suite: unknown suite "x" (declared: a, b)` (same `none` fallback as `retry`)
  - `testRuns.files: required — a non-empty array of test-file globs relative to the checkout root` (missing, non-array, or `[]`)
  - `testRuns.files: entries must be non-empty strings` (a non-string or `''` entry)
  - `testRuns.files: entries must be relative globs with no .. segment, got "x"`
  - `testRuns.workerEnv: must be an array of environment variable names` / `testRuns.workerEnv: "x" is not an environment variable name`
  - `testRuns.ignore: must be an array of non-empty leading-word strings`

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/verify/declaration.test.js`, using the file's `fakeFs` and `EXAMPLE` (suites `api`, `web`):
  - `AC1.1: a valid testRuns object parses ok with the four lists` — `testRuns: { commands: [{ run: 'pnpm test', picksFiles: true }, { run: 'pnpm test -- --full', suite: 'api' }, { run: 'go test', from: 'tui', via: 'go test -p {workers}' }], files: ['apps/**/*.test.ts'] }` → `ok: true`; `decl.testRuns` deep-equals `{ commands: [{ run: 'pnpm test', via: null, picksFiles: true, from: null, suite: null }, { run: 'pnpm test -- --full', via: null, picksFiles: false, from: null, suite: 'api' }, { run: 'go test', via: 'go test -p {workers}', picksFiles: false, from: 'tui', suite: null }], files: ['apps/**/*.test.ts'], workerEnv: [], ignore: [] }`.
  - `AC1.1: workerEnv and ignore default to [] and keep declared values` — with `workerEnv: ['VITEST_MAX_WORKERS'], ignore: ['zsh tests/']` both carried through.
  - `AC2.1: testRuns false parses to decl.testRuns === false`.
  - `AC2.2: no testRuns key parses to decl.testRuns === null` (EXAMPLE as is).
  - One test per clause of AC3, each asserting `ok: false` and that `errors` includes the exact string:
    - `AC3.1: testRuns that is neither false nor an object is an error` — `testRuns: 5`, `true`, `[]`, `null` → the "must be false or an object" error; plus one combined fixture carrying the suite, from, unknown-testRuns-key and unknown-command-key mistakes together, asserting all four strings appear in the same `errors` (all in one result).
    - `AC3.2: missing or empty commands is an error` — `{ files: ['a'] }` and `{ commands: [], files: ['a'] }`.
    - `AC3.3: a command with no run is an error` — `{ commands: [{ via: 'x' }], files: ['a'] }`.
    - `AC3.4: a suite that names no declared suite is an error` — `{ commands: [{ run: 'x', suite: 'nope' }], files: ['a'] }` → `unknown suite "nope" (declared: api, web)`.
    - `AC3.5: a from holding .. is an error` — `{ commands: [{ run: 'x', from: '../up' }], files: ['a'] }`.
    - `AC3.6: an unknown key inside testRuns is an error` — `{ commands: [{ run: 'x' }], files: ['a'], extra: 1 }`.
    - `AC3.7: an unknown key inside a command is an error` — `{ commands: [{ run: 'x', bogus: 1 }], files: ['a'] }`.
  - `Review focus: duplicate run words, Windows paths, bare-string commands and bad workerEnv are rejected` — `"npm  test"` + `"npm test"` → `testRuns.commands[1].run: duplicates commands[0].run`; `from: 'C:\\x'`, `from: '..\\x'`, `from: '/abs'`, `files: ['/abs/**']`, `files: ['../x/**']` → their errors; `commands: ['npm test']` → `testRuns.commands[0]: must be an object`; `workerEnv: ['1BAD']` → its error; `picksFiles: 'yes'`, `via: ''`, `via: '  '`, `ignore: ['']`, `ignore: ['  ']`, `run: '   '` → their errors; `files: []`, `files: [5]`, `files: ['']` → the files errors.
  - `the parsed decl key set is pinned (#6626)` — `Object.keys(r.decl).sort()` deep-equals the sorted list `checks, suites, toolScoped, retry, rules, flaky, preExisting, generated, impact, ci, localRuns, ciSkipped, subsetLaneSuites, concurrency, testRuns`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/verify/declaration.test.js`
Expected: FAIL — `decl.testRuns` is `undefined` and invalid shapes return `ok: true`.

- [ ] **Step 3: Implement the validator** in `declaration.js` after the `concurrency` block (it needs `declared`/`suites` from `checks`). Reuse the existing `isSafeMapPath`-style relative-path rule via a new local `isRelativeNoDotDot(p)` (no `{git-common-dir}` token handling). Collect every error; set `testRuns` to the normalized object only when no `testRuns.*` error was added (the `before = errors.length` pattern the `impact` block uses). Add the expand-contract comment from Planning decisions. Add `testRuns` to the returned `decl`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/verify/declaration.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Audit every `readDeclaration` reader.** Run `git grep -l readDeclaration -- plugin/bin tools`; read each hit (`acceptance-packet.js`, `init-verify-scope.js`, `lib/init/ci-workflow-review.js`, `lib/init/verify-scope-starter.js`, `lib/review-context/size-proxy.js`, `qa-stamp.js`, `residue.js`, `verify.js`, `tools/run-tests.js`) and confirm none spreads, serializes or pins the parsed `decl`'s exact key set. Record the audited list in the commit body (`Audited readDeclaration readers: …; none pins decl keys`). If one does, fix it in this task.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/verify/declaration.js tests/bin-lib/verify/declaration.test.js
git commit -m "Validate testRuns in readDeclaration — strict shape, decl.testRuns always present (refs #6626)"
```

Proof(public-contract): the committed verify-scope.json contract gains one top-level key only; Task 4 runs the latest release tag's declaration.js and scope.js over the committed declaration with and without a valid testRuns object and asserts ok:true and identical selected suites, and Task 1 pins the parsed decl's full key set.

### Task 2: The reader and the matcher

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-runs/declared.js`
- Test: `tests/bin-lib/test-runs/declared.test.js`

**Interfaces:**
- Consumes: `readDeclaration`, `resolveScopePath`, `DECLARATION_PATH` from `plugin/bin/lib/verify/declaration.js`; `decl.testRuns` from Task 1.
- Produces:
  - `readTestRuns(root: string, { fs }?: { fs?: object }) → { status: 'no-declaration' } | { status: 'absent' } | { status: 'declined' } | { status: 'invalid', errors: string[] } | { status: 'declared', commands, files, workerEnv, ignore }` — reads `resolveScopePath(DECLARATION_PATH, root, root)`, passes `fs` through as `readDeclaration`'s `fsImpl`; never throws.
  - `splitWords(text: string) → string[]` — trim, split on `/\s+/`, drop empties.
  - `matchCommand(commands: Array<{ run: string }>, words: string[]) → command | null` — the entry whose `splitWords(run)` is a whole-word leading prefix of `words` with the most words; `null` for none, an empty/non-array `words`, or a non-array `commands`. An entry whose `splitWords(run)` is empty (or whose `run` is not a string) is skipped, never a match for everything.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/test-runs/declared.test.js` (inject a `fakeFs` keyed by `path.join(root, '.claude-tweaks', 'verify-scope.json')`, like declaration.test.js's):
  - `AC4.1: the longest run wins when two entries match` — commands `[{ run: 'npm test' }, { run: 'npm test -- --full' }]`, words `['npm','test','--','--full']` → the second entry; words `['npm','test','x.test.js']` → the first.
  - `AC4.1: matches whole words only` — `['npm','testx']` → `null`.
  - `AC4.1: an undeclared command matches nothing` — `['go','test']` → `null`; `[]` → `null`; `matchCommand([{ run: '  ' }], ['go','test'])` → `null`.
  - `AC5.1: no verify declaration` — empty fakeFs → `{ status: 'no-declaration' }`.
  - `AC5.1: invalid carries the parser's errors` — a declaration whose `testRuns` is `5` → `status: 'invalid'` and `errors` includes `testRuns: must be false or an object of {commands, files, workerEnv?, ignore?}`; bad JSON → `invalid` with `could not parse JSON` in `errors[0]`.
  - `AC5.2: it never throws` — an fs whose `readFileSync` throws `EACCES` → `invalid`; an fs whose `readFileSync` throws a non-Error (`throw 'boom'`) → `invalid`; `readTestRuns(undefined)` → `invalid` with `test-runs: root must be a non-empty path`.
  - `the absent, declined and declared outcomes` — no key → `{ status: 'absent' }`; `false` → `{ status: 'declined' }`; a valid object → `status: 'declared'` with the four normalized lists.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/test-runs/declared.test.js`
Expected: FAIL — `Cannot find module '.../plugin/bin/lib/test-runs/declared.js'`.

- [ ] **Step 3: Implement** `declared.js` with a header comment (what the module is, #6626, the outcome tags). One `try` around the whole read.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/test-runs/declared.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/test-runs/declared.js tests/bin-lib/test-runs/declared.test.js
git commit -m "Add the test-runs reader and matcher — one tagged outcome, whole-word longest match (refs #6626)"
```

### Task 3: The verify report reads `testRuns` through the reader

**Role:** integration
**Review risk:** high

The spec's Prerequisites: "Whichever of the two parts is built second makes the report read them through this part's reader." #6627 shipped first (`plugin/bin/lib/verify/report.js` `testRunsFor`, `plugin/bin/verify.js` `declaredTestRuns`), so this part does it.

**Files:**
- Modify: `plugin/bin/lib/verify/report.js` (`testRunsFor` uses `matchCommand` from Task 2)
- Modify: `plugin/bin/verify.js` (drop `declaredTestRuns`'s raw re-parse; pass `decl ? decl.testRuns : null` and `decl ? decl.checks.tests : null`; remove `declFile` if it has no other use)
- Modify: `tests/bin-lib/verify/report.test.js`, `tests/bin-lib/verify/cost-cli.test.js`
- Modify: `plugin/skills/test/test-cost.md` (one clause: coverage is computed with the test-runs reader's matcher, pointing at `test-runs.md`)

**Interfaces:**
- Consumes: `matchCommand`, `splitWords` (Task 2); `decl.testRuns` (Task 1).
- Produces: `testRunsFor(testRuns: null|undefined|false|{commands}, checksTests) → { declared: null|false|true, uncoveredChecks: string[] }` — `null` and `undefined` both mean absent; the object case keeps today's tolerance of a malformed `commands` (non-array → no runs) since `testRunsFor` is exported.

- [ ] **Step 1: Characterize, then write the failing tests.**
  - `report.test.js`: keep every existing `testRunsFor` test passing unchanged; add `testRunsFor treats null as absent` (`testRunsFor(null, 'node --test')` → `{ declared: null, uncoveredChecks: [] }`).
  - `cost-cli.test.js`: the `declRepo({ testRuns: { commands: [{ run: 'node --test' }] } })` fixture now needs `files: ['**/*.test.js']` to be valid — add it. Add `an invalid testRuns makes a --scope run exit 2 naming the error` — `declRepo({ testRuns: 5 })`, `runCli(ARGS(r))` → `code === 2`, stderr includes `testRuns: must be false or an object`.

- [ ] **Step 2: Run to verify the new tests fail**

Run: `node --test tests/bin-lib/verify/report.test.js tests/bin-lib/verify/cost-cli.test.js`
Expected: FAIL after Step 1 — `testRunsFor(null, …)` reports `declared: true`; the invalid-testRuns run exits 0.

Departure from the spec's wording, stated: the spec says the report reads `testRuns` "through this part's reader". `verify.js` has already parsed the declaration with `readDeclaration` for `--scope`, so it reuses that `decl.testRuns` (one parse of the file, as the spec's Technical Approach asks) instead of calling `readTestRuns` for a second read; the shared parts are the validator (Task 1) and `matchCommand` (Task 2).

- [ ] **Step 3: Implement.** In `testRunsFor`, compute coverage as `matchCommand(validCommands, commandTokens(command)) !== null`, where `validCommands` keeps today's object/string filter; `commandTokens` stays in report.js. In `verify.js`, replace `testRuns: declaredTestRuns(declFile)` with `testRunsFor(decl ? decl.testRuns : null, decl ? decl.checks.tests : null)` and delete `declaredTestRuns` (and `declFile`, if unused afterwards).

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/verify/report.test.js tests/bin-lib/verify/cost-cli.test.js tests/test-cost-docs-conformance.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/verify/report.js plugin/bin/verify.js plugin/skills/test/test-cost.md tests/bin-lib/verify/report.test.js tests/bin-lib/verify/cost-cli.test.js
git commit -m "Read the report's testRuns through the test-runs reader — validated decl, shared matcher (refs #6626)"
```

### Task 4: Previous-release readers accept a declaration carrying `testRuns`

**Role:** integration

**Files:**
- Modify: `tests/verify-scope-declaration.test.js` (generalize `loadReleaseReader` to materialize any entry module; add the AC6 tests)

**Interfaces:**
- Consumes: the file's `latestReleaseTag`, `existsAtTag`, `removeReaderDir`, `withLatestReleaseReader`.
- Produces (test-local): `loadReleaseModule(tag, dir, rel, cwd = REPO_ROOT) → module` — the existing transitive-require materializer with `READER_PATH` replaced by `rel`; `loadReleaseReader` becomes `loadReleaseModule(tag, dir, READER_PATH).readDeclaration` so its #6332 test keeps passing.

- [ ] **Step 1: Write the failing tests**
  - `AC6.1: the latest release's declaration reader parses the committed declaration plus a testRuns object` — read `DECL`, add `testRuns: { commands: [{ run: 'npm test', picksFiles: true }, { run: 'npm test -- --full', suite: 'tests' }], files: ['tests/**/*.test.js'], workerEnv: [], ignore: ['zsh tests/'] }`, write to a fixture in `dir`, `assertReleaseReaderAccepts(reader, tag, fixture)`; same for `testRuns: false`.
  - `AC6.1: the latest release's scope selection picks the same suites with and without testRuns` — materialize the tag's `plugin/bin/lib/verify/scope.js` with `loadReleaseModule` into the same `dir`; for paths `['plugin/bin/verify.js']`, `['docs/plans/x-ledger.md']`, `['package.json']`, `['plugin/skills/test/SKILL.md']`, assert `selectScope({ decl: withKey, files, stamp: STAMP })` and `selectScope({ decl: withoutKey, files, stamp: STAMP })` give equal `mode` and `suites`, where both decls come from the release reader.
  - Both skip via `withLatestReleaseReader` when no tag is reachable.

- [ ] **Step 2: Run to verify the loader change is needed**

Run: `node --test tests/verify-scope-declaration.test.js`
Expected: FAIL after Step 1 — `loadReleaseModule is not defined` (the tests are written before the helper).

- [ ] **Step 3: Implement** `loadReleaseModule` by parameterizing the existing loader. If AC6.1 fails because the release reader rejects the key, stop and report BLOCKED (the spec's premise that older readers ignore top-level keys would be false).

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/verify-scope-declaration.test.js`
Expected: PASS (or the two AC6 tests skip with the no-tag reason in a tagless clone; in this checkout a `v*` tag is reachable, so they must pass, not skip).

- [ ] **Step 5: Audit the previous release's readers.** Run `git describe --tags --abbrev=0 --match "v*" HEAD`, then `git grep -l -E "verify-scope|readDeclaration" {tag} -- plugin/bin tools` and read each hit's use at that tag. Name the readers checked in the commit body; any that reads the raw JSON and rejects an unknown top-level key gets its own case in AC6.1's test.

- [ ] **Step 6: Commit**

```bash
git add tests/verify-scope-declaration.test.js
git commit -m "Pin previous-release readers over a declaration with testRuns — parse and scope selection unchanged (refs #6626)"
```

### Task 5: The key's reference and the structure docs

**Role:** integration

**Files:**
- Create: `plugin/skills/test/test-runs.md`
- Modify: `plugin/skills/test/test-cost.md` (already cites it from Task 3 — confirm only)
- Modify: `docs/plugin-structure.md` (the `test` row of the per-skill sub-file table gains `test-runs.md`; a new `plugin/bin/lib/test-runs/` module entry beside `plugin/bin/lib/test-cost/`)
- Create: `tests/test-runs-docs-conformance.test.js`

**Interfaces:**
- Consumes: Planning decisions above; design.md's "The declaration" bullets.

- [ ] **Step 1: Write the failing test** `tests/test-runs-docs-conformance.test.js`, modeled on `tests/test-cost-docs-conformance.test.js` (use `./helpers/read-skill`'s `readText`):
  - `test-runs.md states every key, false, and the permission rule` — regex facts for: `` `testRuns: false` ``, `` `commands` ``, `` `run` ``, `` `via` `` with `{workers}`, `` `picksFiles` ``, `` `from` ``, `` `suite` ``, `` `files` ``, `` `workerEnv` ``, `` `ignore` ``, `` `Bash(ct-test-run:*)` ``, "longest", the reader path `plugin/bin/lib/test-runs/declared.js`, an explicit `suite` winning over the implicit run-equals-check-command rule, `suite` combining with `picksFiles`, and `via` without `{workers}` being valid with `workerEnv` independent of it.
  - `test-cost.md points at test-runs.md` — `/test-runs\.md/`.
  - `docs/plugin-structure.md lists test-runs.md and the test-runs module` — the `| test |` row matches `/test-runs\.md/`; a line starts with `plugin/bin/lib/test-runs/` and names `declared.js`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/test-runs-docs-conformance.test.js`
Expected: FAIL — `ENOENT ... test-runs.md`.

- [ ] **Step 3: Write `test-runs.md`** — each key's meaning as design.md's "The declaration" states it (copy its wording for `commands`/`run`/`suite`/`via`/`picksFiles`/`from`/`files`/`workerEnv`/`ignore`/`testRuns: false`), the word-splitting rule, the path rule, duplicate-`run` rule, the reader's five outcomes, the three settled combination rules (an explicit `suite` wins over the implicit "run equals a suite's check command" rule; `suite` and `picksFiles` may combine; `via` without `{workers}` is valid and `workerEnv` is independent of it), and the permission rule `Bash(ct-test-run:*)` in the repository's `.claude/settings.json`. State that nothing reads the key for behavior yet beyond the report's coverage block. Then the two `plugin-structure.md` edits.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/test-runs-docs-conformance.test.js tests/test-cost-docs-conformance.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/test/test-runs.md docs/plugin-structure.md tests/test-runs-docs-conformance.test.js
git commit -m "Document the testRuns key — reference sub-file and structure entries (refs #6626)"
```

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1, AC1.1, AC2.1, AC2.2 | Task 1 |
| Deliverable 2, AC3.1-AC3.7 | Task 1 |
| Deliverable 3, AC4.1, AC5.1, AC5.2 | Task 2 |
| Deliverable 4 | Task 5 |
| Deliverable 5 (verify-scope-rule-kind sites) | Tasks 1, 3, 4, 5 (sites that do not apply: Global Constraints) |
| AC6.1 | Task 4 |
| Prerequisites (report reads through the reader) | Task 3 |
| Gotchas: reader audits (current and previous release) | Task 1 Step 5, Task 4 Step 5 |
