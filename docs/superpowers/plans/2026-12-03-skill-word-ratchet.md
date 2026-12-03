# Skill Word Ratchet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the 42 `plugin/skills/*/SKILL.md` files unable to grow without a dated exception. A growth-only word-count ratchet runs through `tools/run-tests.js`.

**Architecture:** A maintainer-side module `tools/skill-word-ratchet.js` holds pure functions (count, parse, check, lower) and a thin CLI. A plain-text baseline `tools/skill-word-baseline.txt` holds one limit per skill file. `tests/skill-word-ratchet.test.js` runs the check over the real checkout: it fails on growth and lowers stale lines in a local run (never in CI). Decision 0042 records the amendment to 0024. The single-source guard names the baseline file.

**Tech Stack:** Node 18+ (CI runs Node 20), `node:test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-03T150842-spec-6521/work/6521-spec.md`. Read its `## Blocked / Future Work`: the `docs/skill-authoring.md` deliverable is **held** by maintainer ruling (hub item 289).

Scope keywords: only size limit

## Global Constraints

- Do NOT touch `docs/skill-authoring.md`, anything under `docs/workers/`, `plugin/engine/` (`scored.json`, `briefs/`, `process.json`) or `plugin/bin/lib/engine/`. The measured period after slice 2 must run on an unchanged engine, and `docs/workers/skill-text.md` (a scored engine file) is hash-pinned to `docs/skill-authoring.md` (`tests/bin-lib/engine/conventions.test.js`).
- Do not shorten any `SKILL.md`. The baseline is generated from the files exactly as they are.
- `.github/**` is guarded. Do not add a workflow; the check runs as a `tests/*.test.js` file picked up by `tools/run-tests.js`.
- A word is a maximal run of characters outside ASCII whitespace `[ \t\n\r\f\v]`. This matches `wc -w`. It was verified in this worktree: all 42 files match `wc -w` (total 158,079), and `reflect/SKILL.md` counts 3518 at `04302060ef^` and 3742 at `04302060ef`. Do not use JS `\s` (it also matches Unicode spaces).
- Baseline paths are repo-relative with `/` separators; `fs` paths stay native. Quoted from `.claude/skills/windows-checkout-test-parity/SKILL.md`: "When code parses text it reads from a tracked file (a workflow, a skill's markdown, a decisions log), add a CRLF case beside the LF one. Build it from the same string with `.replace(/\n/g, '\r\n')`, so the two cases differ only in line endings". Also: "`toPosix` at the producer with `fs` paths left native".
- Quoted from `.claude/skills/single-source-constant-guard/SKILL.md` (why Task 3 does not allowlist the new test): "Each entry must name a number that is about something other than the guarded artifact" and "Is the number about the guarded artifact? Yes: delete it, or move it into the single source." The ratchet's numbers are data in `tools/skill-word-baseline.txt`, outside the scanned `tests/`/`plugin/bin/` trees. The test file must declare no skill-size number and make no `<`/`>` comparison of a measure against a literal of 1024 or more.
- `tests/` scratch directories come from `tests/helpers/tmp-dir.js`'s `scratchDir(prefix)`; never a raw `mkdtemp` (`tests/tmp-dir-cleanup-conformance.test.js`).
- Writes to the real baseline go through `plugin/bin/lib/atomic-write.js`'s `writeFileAtomic`. A write that throws (read-only checkout, a sandbox that denies writes) never fails the test: it is reported in the result and printed as one `diag` line.
- Commit style: `{Verb} {what} — {detail}`. Every commit ends with `Claude-Session: https://claude.ai/code/session_01BXYWNbHR9ZfZ8uYQCmNdDv`.
Waived AC7.1: the `docs/skill-authoring.md` section is held by maintainer ruling (hub item 289); see the spec's Blocked / Future Work and ledger row 2.
Waived AC7.2: the Size paragraph lives in the held `docs/skill-authoring.md` (hub item 289). Decision 0042 states the ratchet-blocks-growth, rail-blocks-oversize split meanwhile.
Waived AC5.1: an exact match with no exception lines is a fact about this branch, not a lasting rule (a committed test would forbid the spec's own exception hatch). Checked once at Task 2 Step 4 and again at Step 4b after each update from main, both logged as AC evidence.
Waived AC4.1: proven by Task 2 Step 7's scratch proof, not a committed test; evidence goes to `$PIPELINE_RUN_DIR/evidence/ac4-proof.txt` and an `AC evidence` decisions entry.
Waived AC4.2: the same Task 2 Step 7 proof; its expected output line names reflect, limit 3518 and count 3742.
Waived AC4.3: quoted into the PR body at wrap-up from `$PIPELINE_RUN_DIR/evidence/ac4-proof.txt` (Task 2 Step 7).
Waived AC4.4: Task 2 Step 7 extracts with `git archive`, never a linked worktree.
Waived docs/skill-authoring.md: held (hub item 289); no step reads or edits it.
Waived plugin/engine/process.json: named by the spec only as a do-not-touch path; no step reads or edits it.
Waived tools/run-tests.js: only run (every Run step), never modified.
Scope-keyword hits deliberately left alone: `docs/journeys/act-on-a-red-read-limit-rail-3306.md` (its "only size limit" line is a dated "Updated during build of #3311" history note, true when written) and `docs/skill-authoring.md` (held, hub item 289).
Waived tests/helpers/tmp-dir.js: only required for `scratchDir` in Tasks 1-2, never modified.

## Review Focus

1. **A stale-high baseline on `main`** (a shrink merged with no local run): a later local run on any branch must lower the line and still pass, never fail. Pinned by Task 2's lowering test over a fixture tree.
2. **A write-protected checkout** (engine sandbox, read-only CI cache): a lowering write that throws must leave the test green and say so. Pinned by Task 2's `writeFile` throws test.
3. **A CRLF checkout** on Windows: counts and baseline parsing must match LF exactly. Pinned in Task 1 (count and parse).
4. **A malformed baseline line** (typo, duplicate path, bad date such as `2026-13-40`): it must fail and name the line number, never be read as "no limit". Pinned in Task 1.
5. **A deleted skill directory** whose line remains: it must be treated as stale (removed locally, noted in CI), never a failure. Pinned in Task 1 (`checkFiles`) and Task 2 (lowering).

---

### Task 1: Ratchet core — count, parse, check, lower

**Review risk:** high

**Files:**
- Create: `tools/skill-word-ratchet.js`
- Test: `tests/skill-word-ratchet.test.js`

**Interfaces:**
- Produces (all exported from `tools/skill-word-ratchet.js`):
  - `countWords(text: string) -> number`
  - `parseBaseline(text: string, display = BASELINE_REL) -> { entries: Map<string, { limit: number, exception: null | { date: string, reason: string }, line: number }>, errors: string[] }`. Blank lines and lines starting with `#` are skipped. A data line is `<path> <limit>` or `<path> <limit> exception <YYYY-MM-DD>: <reason>`. Anything else, a duplicate path, a non-calendar date or an empty reason gives an error string `{display}:<line>: <what is wrong>`.
  - `checkFiles({ counts: Map<string, number>, entries: Map, display = BASELINE_REL })` -> { failures: Array<{ path, limit, count, message }>, stale: Array<{ path, limit, count: number | null }> }`. A path in `counts` above its limit, or with no entry (limit 0), is a failure. A path whose count is below its limit, or whose entry has no file (`count: null`), is stale. Equal is neither.
  - `lowerBaseline(text: string, stale) -> string`. It rewrites each stale line to `<path> <count>`, dropping any exception, and removes lines whose `count` is `null`. Comments, blank lines and the order of untouched lines are kept. Output uses LF.
  - `BASELINE_REL = 'tools/skill-word-baseline.txt'`
- A failure `message` names the file, the limit, the count and the fix, exactly:
  `plugin/skills/{name}/SKILL.md: {count} words, limit {limit}. Move the new text into a check or delete it, or allow it with this line in {display}: "plugin/skills/{name}/SKILL.md {count} exception YYYY-MM-DD: reason"`.
  A new skill instead reads `plugin/skills/{name}/SKILL.md: {count} words, limit 0 (no baseline line). Add this line to {display}: "plugin/skills/{name}/SKILL.md {count}"`. A new skill needs no exception, because its line is its starting limit.
  `{display}` is the baseline path as the caller names it: repo-relative when the file is inside the root, otherwise the path as given. That way the AC4 proof's output names the scratch baseline it used.

- [ ] **Step 1: Write the failing unit tests** in `tests/skill-word-ratchet.test.js` (require `../tools/skill-word-ratchet`):
  - `countWords`: `'a b\tc\n d'` → 4; `''` → 0; the CRLF form built with `.replace(/\n/g, '\r\n')` of a three-line fixture equals its LF count; `'a b'` → 1 (NBSP is not ASCII whitespace, as in `wc -w`).
  - `test('AC3.2: an exception line without a date or a reason fails')` — `parseBaseline`: a plain line and an exception line parse (limit and `exception.date`/`exception.reason`); `'# c\n\n'` → no entries, no errors; each of these is an error naming its line number: `p 12 exception`, `p 12 exception 2026-12-03:`, `p 12 exception 2026-13-40: r`, `p twelve`, a duplicate `p`. CRLF baseline text parses the same as LF.
  - `test('AC1.1 AC1.2 AC1.3: a file over its limit fails naming file, limit and count')`: `checkFiles` with count 3742 and limit 3518 → one failure whose `message` contains `plugin/skills/reflect/SKILL.md`, `limit 3518` and `3742 words`.
  - `test('AC3.1: a SKILL.md with no baseline line fails and names the file')` → message contains the path, `limit 0 (no baseline line)` and the plain line `"plugin/skills/x/SKILL.md 120"`.
  - A `parseBaseline(text, 'scratch/b.txt')` error and a `checkFiles({ ..., display: 'scratch/b.txt' })` message both name `scratch/b.txt`.
  - `test('AC3.3: an exception line raises the limit')`: a limit-4100 exception entry with count 4000 → no failure, not stale.
  - `test('AC2.1: a file under its limit passes and is stale')`, plus a removed file (entry with no count) → stale with `count: null`, no failure.
  - `lowerBaseline`: lowers a stale line, drops an exception on a lowered line, removes a `count: null` line, and keeps a comment line and an untouched line byte-identical.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/skill-word-ratchet.test.js`. Expected: FAIL (`Cannot find module '../tools/skill-word-ratchet'`).
- [ ] **Step 3: Implement** the exports above in `tools/skill-word-ratchet.js`. Follow the header style of `tools/engine-baseline.js`: purpose, usage line, exit codes. `countWords` uses `/[^ \t\n\r\f\v]+/g`. The date check confirms the string round-trips through `new Date(Date.UTC(y, m - 1, d))`. Split baseline text on `/\r?\n/`.
- [ ] **Step 4: Run** `node tools/run-tests.js tests/skill-word-ratchet.test.js`. Expected: PASS.
- [ ] **Step 5: Go-red control.** Temporarily change `countWords`'s regex to `/\S+/g` and re-run. The NBSP test must fail. Restore it.
- [ ] **Step 6: Commit** both files: `Add the skill word ratchet core — count, parse, check, lower (#6521)`.

### Task 2: Baseline file, real-checkout check, CLI and the 04302060ef proof

**Review risk:** high

**Files:**
- Modify: `tools/skill-word-ratchet.js` (add `skillCounts`, `runRatchet`, CLI `run(argv, deps)`)
- Create: `tools/skill-word-baseline.txt`
- Test: `tests/skill-word-ratchet.test.js` (extends Task 1's file)

**Interfaces:**
- Consumes: Task 1's exports.
- Produces:
  - `skillCounts(root: string) -> Map<string, number>`: lists `path.join(root, 'plugin', 'skills')` with `readdirSync`. For each directory with a `SKILL.md`, the key is `plugin/skills/{dir}/SKILL.md` (a `/` template) and the value is its count.
  - `runRatchet({ root, baselinePath, ci: boolean, writeFile = writeFileAtomic }) -> { failures, stale, errors, wrote: boolean, writeError: string | null }`. It passes `display` (the baseline path relative to `root` with `/` separators when inside `root`, otherwise `baselinePath` as given) to `parseBaseline` and `checkFiles`. Baseline syntax errors are returned in `errors` and count as failures for the test. It lowers with `writeFile(baselinePath, lowerBaseline(...))` only when `!ci && stale.length > 0 && errors.length === 0`. A thrown write sets `writeError` to its message and never throws.
  - CLI: `node tools/skill-word-ratchet.js [--root <dir>] [--baseline <file>] [--write-baseline]`. `--root` defaults to the repo root and `--baseline` to `<root>/tools/skill-word-baseline.txt`. Check mode is read-only: it prints each failure message and each stale entry and exits 0 when there are no failures and no errors, 1 otherwise. `--write-baseline` writes a fresh baseline (a header comment explaining the format and exception syntax, then `path count` lines sorted by path) and exits 0. A bad flag exits 2.
- The test's `ci` value is `Boolean(process.env.CI)` (non-empty), the same rule as `tools/run-tests.js`.

- [ ] **Step 1: Write the failing tests:**
  - `test('AC1.1 AC1.3: adding a sentence to a SKILL.md fails the check on a fixture tree')`: a `scratchDir` with `plugin/skills/a/SKILL.md` and a baseline written by `--write-baseline` (through `run(argv, deps)`). Append one sentence, run `runRatchet({ ci: true })`, and expect one failure naming `plugin/skills/a/SKILL.md`.
  - `test('AC2.1 AC2.2 AC2.3: removing a sentence passes and lowers the fixture baseline line locally')`: shorten the fixture file and run `runRatchet({ ci: false })`. Expect no failures, `wrote: true`, and the fixture baseline line equal to the new count. The real `tools/skill-word-baseline.txt` is never passed.
  - `test('AC2.4: with CI set nothing is written and the run passes')`: same fixture with `ci: true` → `wrote: false`, no failures, and the baseline bytes unchanged.
  - `test('a lowering write that throws leaves the run green')`: inject a `writeFile` that throws `EPERM` → no failures, `writeError` contains `EPERM`.
  - `test('a deleted skill directory removes its line locally')`: remove the fixture's skill directory and run with `ci: false` → the line is gone.
  - `test('AC5.2: every SKILL.md is within its baseline limit')`: the real-checkout check. Call `runRatchet({ root: ROOT, baselinePath: path.join(ROOT, BASELINE_REL), ci })` and assert `[...errors, ...failures.map(f => f.message)]` deep-equals `[]`, joining the messages into the assertion text. Print stale entries and any `writeError` with `t.diagnostic`.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/skill-word-ratchet.test.js`. Expected: FAIL (missing exports or missing baseline file).
- [ ] **Step 3: Implement** `skillCounts`, `runRatchet` and the CLI (`run(argv, deps)` plus `if (require.main === module)`, the shape `tools/engine-baseline.js` uses).
- [ ] **Step 4: Generate the baseline:** `node tools/skill-word-ratchet.js --write-baseline`. Then check `node tools/skill-word-ratchet.js`. Expected: exit 0, one data line per `plugin/skills/*/SKILL.md`, and no exception line (AC5.1). Confirm exactness with a one-off read: the summed counts must equal a `wc -w` total taken at that moment over the same files (158079 at the plan's base). Log the result as an `AC evidence` entry naming AC5.1.
- [ ] **Step 4b: Re-check after every update from main.** Whenever this branch merges `origin/main` (the pre-verification catch-up, or the update before the merge gate), re-run `node tools/skill-word-ratchet.js`. A sibling merge may have grown a `SKILL.md` (a failure: that growth belongs to the sibling's PR, so stop and report it) or shrunk one (stale). On stale only, re-run `--write-baseline` (this branch carries no exception lines, so a rewrite loses nothing), commit `tools/skill-word-baseline.txt`, and re-log AC5.1's evidence.
- [ ] **Step 5: Run** `node tools/run-tests.js tests/skill-word-ratchet.test.js`. Expected: PASS, and `git status --porcelain` shows no change to `tools/skill-word-baseline.txt`.
- [ ] **Step 6: Go-red control on the real check.** Append one sentence to a copy of the tree made by `git archive HEAD plugin/skills tools` extracted into a scratch directory (never edit the worktree's skills). Run `node tools/skill-word-ratchet.js --root <extract>`. Expected: exit 1, naming that file.
- [ ] **Step 7: AC4 proof (AC4.1 AC4.2 AC4.3 AC4.4).** In a scratchpad node script (multi-step work stays out of the shell; the worktree guard refuses pipes and compound commands):
  1. `git archive 04302060ef^ plugin/skills` and `git archive 04302060ef plugin/skills` into two scratch directories (`execFileSync('git', ['archive', '--format=tar', rev, 'plugin/skills'])` piped to `tar -x -C dir` via `execFileSync('tar', [...], { input })`).
  2. `node tools/skill-word-ratchet.js --root <before> --write-baseline --baseline <scratch>/baseline.txt`.
  3. `node tools/skill-word-ratchet.js --root <after> --baseline <scratch>/baseline.txt`.
  Expected: exit 1, and the output contains `plugin/skills/reflect/SKILL.md: 3742 words, limit 3518`. Write the full output to `$PIPELINE_RUN_DIR/evidence/ac4-proof.txt` after `mkdir -p "$PIPELINE_RUN_DIR/evidence"`. `$PIPELINE_RUN_DIR` is `/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude-tweaks/pipelines/2026-12-03T150842-spec-6521`, an absolute path written with a plain Bash redirect. Then log one `AC evidence` entry: `node "{plugin-root}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file "{text-file}"`, with a one-line text file naming AC4, the command shape, the exit code and the evidence path. Quoting the command and its raw output in the PR body is done at wrap-up from that evidence file (AC4.3).
- [ ] **Step 8: Commit** `tools/skill-word-ratchet.js`, `tools/skill-word-baseline.txt` and `tests/skill-word-ratchet.test.js`: `Ratchet the skill files' word counts — baseline, real-checkout check, local lowering (#6521)`.

### Task 3: Decision 0042, the single-source guard and the prose sweep

**Files:**
- Create: `docs/decisions/0042-skill-files-stop-growing.md`
- Modify: `docs/decisions/0024-skill-size-limits-guard-platform-limits-only.md`
- Modify: `tests/skill-size-single-source.test.js`
- Modify: `docs/plugin-structure.md` (the `tools/` entry list, lines ~175-184; and line ~35's "the only size limit that blocks")
- Modify: `plugin/skills/build/plan-authoring-checks.md:29` (Byte-pin check)
- Modify: `.claude/skills/single-source-constant-guard/SKILL.md` (Overview and Reference)
- Modify: `docs/journeys/act-on-a-red-skill-size-guard-3311.md:34`
- Modify: `docs/journeys/compose-a-per-run-context-bundle-1988.md:122`
- Modify: `tests/tidy-report-rules.test.js:139` (comment only)

**Interfaces:**
- Consumes: `BASELINE_REL` and `parseBaseline` from `tools/skill-word-ratchet.js`.

- [ ] **Step 1: Write the failing guard test** in `tests/skill-size-single-source.test.js`: `test('AC6.1: decision 0042's growth-only word limits live only in tools/skill-word-baseline.txt, outside the scanned trees')`. Teach the scanner the baseline file (AC6, Reading A, plan review): add `const SECOND_SOURCES = new Map([['tools/skill-word-baseline.txt', "decision 0042's growth-only per-file word limits for plugin/skills/*/SKILL.md, data outside the scanned trees, read by tests/skill-word-ratchet.test.js"]]);` beside `SINGLE_SOURCE`. The new test iterates `SECOND_SOURCES`. For each entry it asserts the file exists, the reason is longer than 20 characters, `parseBaseline(text).errors` deep-equals `[]` with entries non-empty, and `docs/decisions/0042-skill-files-stop-growing.md` exists. Add one sentence to the file's header comment naming decision 0042 and `SECOND_SOURCES`. Do not add an `ALLOWLIST` entry: the new test file holds no size number, and an allowlist entry would exempt it from both rules.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/skill-size-single-source.test.js`. Expected: FAIL (0042 missing).
- [ ] **Step 3: Write decision 0042** in 0041's shape (Status accepted, Date 2026-12-03, Context: #6521 and the factory design's Amendments of 2026-12-03; then Context / Decision / Consequences / Alternatives considered). It must state:
  - Skill files stop growing: the 42 `SKILL.md` files are ratcheted by word count. Growth fails unless a dated exception line allows it, and a shrink lowers the line in a local run.
  - It amends 0024's rejection of per-file ceilings for growth only. It counts words, not bytes. It never fails on a lower count, so two merging branches cannot turn `main` red. The rail still blocks oversize.
  - The baseline file is the second source of skill-size numbers beside `budgets.js`, and it is data, not code.
  - The principle: a lesson a check can hold goes to a check, a rule in text is deleted when its check exists, when in doubt delete; one home per kind of knowledge (code, check, commit/issue/decision file, short convention document).
  - Consequences: sub-files are not ratcheted (accepted gap). Learned-skills PRs that grow a `SKILL.md` go red (decision 0040's merge-when-green no longer covers them). The `docs/skill-authoring.md` section is held until the measured period ends (hub item 289), because `docs/workers/skill-text.md` is hash-pinned to it.
  - Alternatives: a total-word budget (rejected: one file's growth hides behind another's cut), and a byte ceiling per file (0024's cliff).
- [ ] **Step 4: Add the 0024 pointer**: one line after the "Per-file ceilings tuned per file: rejected" bullet: `Amended by [0042](0042-skill-files-stop-growing.md): SKILL.md files carry a growth-only word ratchet; no byte ceiling returns.`
- [ ] **Step 5: Prose sweep** (the Behavior-change prose sweep; the ratchet makes "the rail is the only blocking size limit" false):
  - `docs/plugin-structure.md` line ~35: `the only size limit that blocks` → `the only byte limit that blocks; SKILL.md word growth is blocked by tools/skill-word-ratchet.js, decision 0042`. Add a `tools/` entry after `engine-sandbox-proof.js`: `skill-word-ratchet.js (#6521 — the growth-only word ratchet over plugin/skills/*/SKILL.md, decision 0042: `[--root <dir>] [--baseline <file>] [--write-baseline]`, exit 0 within limits, 1 growth, a new skill or a bad baseline line, 2 usage; limits in skill-word-baseline.txt, one `path count` line per file, an exception as `path count exception YYYY-MM-DD: reason`; tests/skill-word-ratchet.test.js runs it over the checkout, lowering a stale line only outside CI)`.
  - `plugin/skills/build/plan-authoring-checks.md:29`: replace `this is the only size limit that blocks: no per-file byte pin exists any more (decision 0024)` with `the only byte limit that blocks: no per-file byte pin exists (decision 0024; SKILL.md words: decision 0042)`. That is +14 B (measured with `Buffer.byteLength` at plan review), giving 52,490 of `RAIL_BYTES` 52,500. **Byte-pin check:** measure with `wc -c` after the edit; it must be at most 52,500. If it is over, shorten the replacement, never another sentence. Run `git grep -n -F "only size limit that blocks" -- tests plugin` first (prose-held pin); none is expected.
  - `docs/journeys/act-on-a-red-skill-size-guard-3311.md:34`: after `...enforced by the rail: suite in tests/bin-lib/skill-audit/context-cost.test.js.` append `Beside them, decision 0042's growth-only word limits for each SKILL.md live in tools/skill-word-baseline.txt (tests/skill-word-ratchet.test.js).`
  - `docs/journeys/compose-a-per-run-context-bundle-1988.md:122`: `the only size limit left` → `the only byte limit left`.
  - `tests/tidy-report-rules.test.js:139` (a comment): `the only size limit (decision 0024)` → `the only byte limit (decision 0024)`.
  - `.claude/skills/single-source-constant-guard/SKILL.md`: one Overview sentence and one Reference bullet naming decision 0042 and `tools/skill-word-baseline.txt` as the data home for per-file word limits, outside the guard's scope.
- [ ] **Step 6: Run** `node tools/run-tests.js tests/skill-size-single-source.test.js tests/skill-word-ratchet.test.js tests/bin-lib/skill-audit/context-cost.test.js`. Expected: PASS (the rail suite proves `plan-authoring-checks.md` is still within `RAIL_BYTES`).
- [ ] **Step 7: Go-red control:** temporarily rename the decision file; the AC6.1 test must fail. Restore it.
- [ ] **Step 8: Commit** the nine files: `Record decision 0042 and point the size guards at the word ratchet (#6521)`.
