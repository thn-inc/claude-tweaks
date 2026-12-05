---
files:
  - plugin/bin/lib/verify/declaration.js
  - plugin/bin/lib/test-runs/declared.js
  - plugin/bin/lib/verify/report.js
  - plugin/skills/test/test-runs.md
---

# Declare a Repository's Test Runs

**Persona:** A developer who maintains a repository using claude-tweaks, with a `.claude-tweaks/verify-scope.json` already in place. Agents in their sessions start test runs by hand (`npm test`, `node --test x.test.js`, `go test ./...`), and nothing tells the plugin which commands those are.
**Goal:** Say once, in the repository, which commands start its tests, which files are test files, and which environment variables bound a runner's workers — or say that the repository declines.
**Entry point:** The `testRuns` key at the top level of `.claude-tweaks/verify-scope.json`, documented in `plugin/skills/test/test-runs.md`.
**Success state:** The declaration parses, `verify.js --scope` runs as before, and `report.json`'s `testRuns` block reads `declared: true` with `uncoveredChecks` naming only the `checks.tests` checks no declared `run` starts.

## Steps

### 1. Write the key
- **URL:** `.claude-tweaks/verify-scope.json`.
- **Action:** Add `"testRuns": { "commands": [{ "run": "npm test", "picksFiles": true }, { "run": "npm test -- --full", "suite": "tests" }], "files": ["tests/**/*.test.js"] }` beside `checks` and `rules` — or `"testRuns": false` to decline.
- **Should feel:** Like naming what the repository already does, not configuring a tool. Two required lists, two optional ones.
- **Should understand:**
  - `run` is the exact leading words of a test run, compared word by word; the longest `run` that matches a call wins, so `npm test -- --full` beats `npm test`.
  - `suite` names a suite under `checks.tests`; `via`, `picksFiles` and `from` are optional; `workerEnv` and `ignore` default to empty lists.
  - `false` means declined: nothing is routed, noticed or reported as not routed there.
  - The key lives at the top level only, so a plugin build older than it ignores it.
- **Red flags:**
  - Putting `testRuns` inside `ci`, `impact` or `concurrency` — those blocks reject unknown keys, including in the installed older build.

### 2. Run a scoped verify and read any error
- **URL:** the stderr of `node plugin/bin/verify.js --scope .claude-tweaks/verify-scope.json …`.
- **Action:** Run the gate as usual after editing the key.
- **Should feel:** Strict and complete: every mistake in one pass, each with its own line.
- **Should understand:**
  - A malformed `testRuns` makes the run exit 2 with the parser's messages, like any other invalid block — for example `testRuns.commands[1].run: duplicates commands[0].run`, `testRuns.commands[0].suite: unknown suite "e2e" (declared: tests)`, `testRuns.commands[0].from: must be a relative folder with no .. segment`, or `testRuns: unknown key(s) "extra" (allowed: commands, files, workerEnv, ignore)`.
  - `files` and `from` must be relative paths with no `..`, no leading slash or drive letter, and no surrounding whitespace.
- **Red flags:**
  - A typo in `testRuns` that parses silently.
  - Only the first error reported when there are several.

### 3. Check coverage in report.json
- **URL:** `{log-dir}/report.json`, key `testRuns`.
- **Action:** Open the report after a passing scoped run.
- **Should feel:** A quick confirmation that every check under `checks.tests` is one of the declared runs.
- **Should understand:**
  - `declared` is `true` for a declared object, `false` when declined, `null` when the key is absent.
  - `uncoveredChecks` names each `checks.tests` check whose command no declared `run` starts, after leading `NAME=value` words and `cd <dir> &&` are dropped. `[]` means every check is covered.
- **Red flags:**
  - A check listed as uncovered although a declared `run` is its command's first words.
  - `declared: true` for a repository that wrote `testRuns: false`.

## Origin
- Created during build of #6626 (the declaration part of the local-machine-cost order, `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/`). Nothing routes calls by the key yet; later parts of the order do.
- Related: `declare-a-verify-scope-1924.md` (the declaration this key extends) and `see-what-each-verify-check-cost-this-machine-6627.md` (the report's `testRuns` block).
