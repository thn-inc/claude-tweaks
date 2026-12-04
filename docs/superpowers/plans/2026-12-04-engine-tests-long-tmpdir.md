# Engine tests independent of temporary-path length — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every engine test pass whatever the length of `os.tmpdir()` and `os.homedir()`, so the engine's own Test step stops failing every item (#6564).

**Architecture:** Test-only change. Each failing assertion expected a whole path inside a message the product caps (`files.collapse` at 200, `s.say`/`waitFor` at 300, `commitMessage` at 115 for item #7, `worker.js` `firstLine` at 256 bytes). Each test keeps its current exact assertion when the text fits under the cap, and, when it does not, asserts what the cap makes of it, so both regimes are checked. No file under `plugin/` changes.

**Tech Stack:** Node 18+ `node:test`, `node:assert`; runner `node tools/run-tests.js <files>`.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T074710-record-6564/work/6564-spec.md`

Scope keywords: cut200

## Global Constraints

- The code under test (the caps) does not change: no edits under `plugin/`.
- Each test still checks what it checks today: the message names the stream / checkpoint / allowance path / scrubbed path when it fits, and the cap is still exercised where the test meant to exercise it.
- Cut lengths in tests are literals (200, 300, 115, 256), never the product's own default, so a change to a product cap fails a test (`.claude/skills/engine-output-path-scrubbing/SKILL.md`, "Assert the scrubbed path with the platform's separator").
- Expected paths use `path.join`, never a literal `/`, where a path is built (win32 parity).
- Governing skill `.claude/skills/engine-output-path-scrubbing/SKILL.md` (names `allowance.test.js`, `run-item.test.js`, `engine-identity-proof.test.js`), quoted verbatim:
  - "The scrubber swaps only the root, so the rest of the path keeps the native separator. Build the expected event text with `path.join('<engine folder>', 'allowance.json')` and the expected line with `path.join(dir, 'allowance.json')`, never a literal `/` (`tests/bin-lib/engine/allowance.test.js`; a literal `/` was red on win32 in #6392's review)."
  - "Those joined paths appear whole only while the path is 200 characters or fewer. `waitingText` cuts the path at 200 (`collapse`'s default) before either scrubber runs, `waitFor` cuts the text at 300, and `s.say` cuts the printed line at 300. A root the 200 cut reaches is dropped whole, so only the `...` is left. The engine's test sandbox has a long temporary directory, so build the expected text with the same cuts: `cut200`, `shownPath` and `printedLine` in `tests/bin-lib/engine/allowance.test.js` (#6489). Keep the 200 a literal in the test, so a change to `collapse`'s default fails it."
  - The other skills naming these files (`engine-crash-and-signal-tests`, `engine-github-call-naming`, `headless-worker-launch`, `driver-*`, `gh-api-module-pattern`, `bin-source-scan-conformance`, `prose-code-twin-pin`, `skill-prose-conformance-tests`) govern crash windows, call naming, sandbox probing and source scans; no rule of theirs bears on an expected-text assertion, so none is quoted.
- Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same.

## The engine-shaped long environment (used by every task)

The engine's test command runs with `HOME=<tmp>/home` and `TMPDIR=<tmp>` (`plugin/bin/lib/engine/worker.js:263`), and `tools/run-tests.js` nests each run under `<tmp>/ct-test-runs/`. Reproduce it with a long `<tmp>`:

```bash
mkdir -p "$T/home"        # T = an existing absolute folder whose path is >= 180 characters
HOME="$T/home" TMPDIR="$T" node tools/run-tests.js <files>
```

Run every task's check at two lengths: `T` of 180–200 characters and `T` of about 255 characters (the second puts the 200-character cut inside the shared `<tmp>` prefix of the path and `HOME`, where the line scrubber drops the cut piece whole). Also run with the default environment.

Reproduced on this branch's base (2989e33bb2) under that environment at ~255 characters, these 11 tests fail, and all 2156 engine tests pass with the default environment:

| Test | File:line | Depends on |
|---|---|---|
| AC3.2: an unreadable checkpoint is a failed value, not a throw | `tests/bin-lib/engine/workspace.test.js:1275` | TMPDIR |
| AC3.3: a read error names the stream | `tests/bin-lib/engine/workspace.test.js:1287` | TMPDIR |
| a fresh machine: no engine folder prints the header… | `tests/bin-lib/engine/status.test.js:576` | TMPDIR |
| the pull request's title and body and the squash title are scrubbed… | `tests/bin-lib/engine/merge.test.js:539` | HOME |
| a refusal whose error message holds the home directory prints ~… | `tests/engine-identity-proof.test.js:261` | HOME |
| a setup fault thrown past the claim prints the real engine folder path… | `tests/bin-lib/engine/run-item.test.js:353` | TMPDIR |
| a held credential wait prints the line's form of its text… | `tests/bin-lib/engine/run-item.test.js:1576` | TMPDIR |
| a test command whose program or interpreter sits in the working copy opens no directory | `tests/bin-lib/engine/worker.test.js:1029` | TMPDIR (256-byte shebang read) |
| the text of a waiting and of a held event holds no path of this machine | `tests/bin-lib/engine/step-start.test.js:696` | HOME |
| AC2.1: with no allowance file a hand run waits and prints why once… | `tests/bin-lib/engine/allowance.test.js:120` | both (HOME shares the cut prefix) |
| AC7.1: a hand run with no allowance file waits, says why once… | `tests/bin-lib/engine/once.test.js:262` | both |

The first five are the spec's named tests (Deliverable 1); the other six are Deliverable 2's sweep, found by running all of `tests/bin-lib/engine/*.test.js` and `tests/engine-*.test.js` under the environment above.

## The two-regime rule (every task applies it)

For each failing assertion: compute the uncapped text the assertion is about (`whole`) from the test's own inputs, and choose the regime from `whole.length`, never from the output (a message cut that should have fitted must fail the fits branch, not slip into the capped one). If it fits under the product's cap, keep today's assertion unchanged. If it does not, assert the capped form: the message is the cap's length, ends in `...`, and what precedes `...` is the beginning of `whole` (or, where a scrubber runs after the cut, what that scrubber leaves of it — `...` alone when the cut piece is the beginning of a scrubbed root). Where a line or event scrubber runs over the cut text, compute the expected text by passing the literal-cut text through the product's own scrubber, `pathScrubber` from `plugin/bin/lib/engine/item-state.js` (`pathScrubber(dir)` for an event, `pathScrubber(dir, { engineFolder: false })` for a printed line). The scrubber's cut-piece rule is pinned by its own tests (`step-start.test.js`, "a path a lower module cut in its middle leaves no piece in the text of an event"), so these tests pin the cut and the naming. Write each regime check inline in its test; the one shared helper is Task 1's `cut`.

## Acceptance-criterion coverage

| Clause | Text | Covered by |
|---|---|---|
| AC1.1 | with `TMPDIR` set to an existing folder whose path is at least 180 characters, `node tools/run-tests.js` over the five test files passes, with the output quoted in the PR | Task 4 Step 5 (evidence `ac1-long-180.txt`, `ac1-long-255.txt`), in the engine-shaped environment the spec's Plan Review Clarifications line fixes as the meaning of "the long `TMPDIR`" |
| AC2.1 | the same files pass with the default `TMPDIR` | Task 4 Step 5 (evidence `ac2-default.txt`) |
| AC3.1 | reverting each test's change makes that test fail again under the long `TMPDIR` (shown in the PR) | each task's revert-proof step (evidence `ac3-revert-task{N}.txt`), in the engine-shaped environment (spec, Plan Review Clarifications) |
| AC4.1 | `npm test` passes | `/build` Common Step 5 verification (not a plan task) |

Waived AC5.1: a `### Key Files` bullet nested under the spec's Acceptance Criteria heading, not a criterion.
Waived AC6.1: a `### Key Files` bullet nested under the spec's Acceptance Criteria heading, not a criterion.
Waived AC7.1: a `### Key Files` bullet nested under the spec's Acceptance Criteria heading, not a criterion.
Waived AC8.1: a `### Key Files` bullet nested under the spec's Acceptance Criteria heading, not a criterion.

**Evidence destination (every AC step).** `RUN=/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude-tweaks/pipelines/2026-12-04T074710-record-6564` (absolute, the main checkout's run directory). `mkdir -p "$RUN/evidence"` first; write each run's full output there with a plain Bash redirect (`> "$RUN/evidence/{name}.txt" 2>&1`). Then write one line — the `AC{n}.1` id, the exact command shape, pass/fail counts, the evidence path — to a scratch text file with the Write tool and log it: `node /Users/thomasholknielsen/.claude/plugins/cache/claude-tweaks-marketplace/claude-tweaks/6.186.0/bin/log-decision.js --run "$RUN" --section "/build" --status AUTO --step "AC evidence" --text-file "{text-file}" --reversibility n/a`.

## Review Focus

1. A `T` length where the 200 cut lands inside the `<tmp>` prefix shared by the path and `HOME`: the printed line shows `...` alone (allowance, once, status). Checked by running at ~255 characters.
2. A `T` length just past the cap (180–200): the cut lands after the shared prefix and the piece survives the scrubber. Checked by running at 180–200 characters.
3. The default short environment: the fits branch must still run the exact assertion it ran before, not take the capped branch vacuously. Each task's revert proof under the default environment checks this.
4. win32 separators in any newly built expected path: `path.join`, never `/`.
5. A test that is green only because both branches are vacuous: each task's revert proof (AC3) must show the test red under the long environment with that test's change reverted.

---

### Task 1: Shared literal cut, workspace and status tests

**Files:**
- Create: `tests/bin-lib/engine/cut-text.js`
- Modify: `tests/bin-lib/engine/workspace.test.js:1275-1298` (AC3.2, AC3.3)
- Modify: `tests/bin-lib/engine/status.test.js:576-593`

**Interfaces:**
- Produces: `cut(text: string, max: number): string` in `tests/bin-lib/engine/cut-text.js` (CommonJS, `module.exports = { cut }`): returns `text` when `text.length <= max`, else `text.slice(0, max - 3) + '...'`. A literal mirror of `files.collapse`'s cut for the inputs these tests build (paths, no runs of spaces); the header comment says so and that `max` is always passed as a literal.

- [ ] **Step 1: Reproduce red.** Run the engine-shaped long environment (both lengths) over `tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/status.test.js`. Expected: AC3.2, AC3.3 and the fresh-machine status test fail; quote the failing lines.
- [ ] **Step 2: Write `cut-text.js`** with `cut` as specified.
- [ ] **Step 3: AC3.2.** `whole` is `${w.itemDir}: ${message}`, `message` being what `checkpointLib.readCheckpoint(w.itemDir)` throws on the `{` file (call it in the test and catch); the message `keepBuildStreams` returns is that, cut at 200 (`workspace.js:587,607`). Keep `typeof r.failed === 'string'` and `r.failed.length > 0`. Replace the `includes(w.itemDir) && includes('checkpoint.json')` assertion with: when `whole.length <= 200`, today's assertion; otherwise `r.failed === cut(whole, 200)`. Keep `noKept(w.dir)`.
- [ ] **Step 4: AC3.3.** Same rule with `whole = ${src}: EIO: i/o error, read` (the product's message is `${src}: ${err.message}`, `workspace.js:575`, and the test's mock throws that message), the fits branch keeping `includes(src) && includes('EIO')`.
- [ ] **Step 5: status.** The expected third line becomes `starting no worker: there is no allowance file at ${shown}; the engine cannot see how much room account primary has` with `shown = cut(path.join(fs.realpathSync(w.root), 'no-engine-here', 'allowance.json'), 200)`, passed through `pathScrubber(null, { engineFolder: false })` only if `engine status` scrubs that line — read where `allowance.waitingText`'s result is printed for `status` and match it; if status prints it unscrubbed, use `cut` alone.
- [ ] **Step 6: Green at every length.** Run both files under the default environment and both long lengths. Expected: all pass.
- [ ] **Step 7: Revert proof (AC3).** For each of the three tests, with only that test's change reverted (keep a scratch copy of the edited file outside the repo and put the old assertion back by hand; never `git stash`, which every worktree shares), run under the ~255 environment: the test fails. Restore and re-run green. Append each red run and the final green run to `$RUN/evidence/ac3-revert-task1.txt` and log one AC3.1 line per the Evidence destination; quote the red lines in your report. (Tasks 2–4 do the same into `ac3-revert-task{N}.txt`.)
- [ ] **Step 8: Commit** `tests/bin-lib/engine/cut-text.js tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/status.test.js`: `Make the keep-streams and fresh-status tests pass whatever the temporary path's length — #6564`.

### Task 2: Home-scrub tests — merge, identity proof, step-start

**Files:**
- Modify: `tests/bin-lib/engine/merge.test.js:539-548`
- Modify: `tests/engine-identity-proof.test.js:261-276`
- Modify: `tests/bin-lib/engine/step-start.test.js:696-708`

**Interfaces:**
- Consumes: `cut(text, max)` from `tests/bin-lib/engine/cut-text.js` (Task 1).

- [ ] **Step 1: Reproduce red** under the long environment (both lengths) over the three files; quote the failing lines.
- [ ] **Step 2: merge.** The title is `collapse(title, 120 - "(#7)".length - 1)`, so 115 for item #7, then scrubbed (`item-state.js:94-97`, `merge.js:71`). Keep `!f.body.includes(home)`. When `` `Fix ${home}/notes` `` is 115 characters or fewer, keep both exact `'Fix ~/notes (#7)'` assertions. Otherwise assert, for both `f.title` and the squash `commit_title`: it does not include `home`, it ends with `' (#7)'`, and it equals `` `${pathScrubber(null, { engineFolder: false })(cut(`Fix ${home}/notes`, 115))} (#7)` `` (the product scrubs with the engine folder too; with no engine-folder text in the title the home-only scrubber gives the same result — if it does not, use the scrubber the merge state uses).
- [ ] **Step 3: identity proof.** Keep `r.code === 2`, `r.out.length === 1`, `!r.all.includes(home)` and the `fatalLine(...)` assertion. Read how `tools/engine-identity-proof.js` caps its line, then apply the two-regime rule to the `cannot read ~${path.sep}engine${path.sep}scratch.txt` assertion: exact `includes` when the line is under the cap, else the line is the cap's length, ends in `...`, and contains no piece of `home`.
- [ ] **Step 4: step-start.** The event text is scrubbed, then cut at 300. `whole` is today's expected string; assert `text === cut(whole, 300)`. Leave the `held` assertions unchanged unless they fail at either length; if they do, apply the same rule.
- [ ] **Step 5: Green** under the default environment and both long lengths.
- [ ] **Step 6: Revert proof (AC3)** per test as in Task 1 Step 7.
- [ ] **Step 7: Commit** the three files: `Make the home-scrub tests pass whatever the home folder's length — #6564`.

### Task 3: Printed-line tests — allowance, once, run-item

**Files:**
- Modify: `tests/bin-lib/engine/allowance.test.js:100-140` (`shownPath` and the AC2.1 line assertion)
- Modify: `tests/bin-lib/engine/once.test.js:262-286`
- Modify: `tests/bin-lib/engine/run-item.test.js:353-362`, `tests/bin-lib/engine/run-item.test.js:1576` (and its body)

**Interfaces:**
- Consumes: `cut(text, max)` from Task 1.

- [ ] **Step 1: Reproduce red** under the long environment (both lengths) over the three files; quote the failing lines.
- [ ] **Step 2: allowance AC2.1 and once AC7.1.** The printed line runs `pathScrubber(dir, { engineFolder: false })` over the waiting text before the 300 cut (`item-state.js:150`); the expected line today models only the cuts. Pass the expected waiting text through that scrubber before `printedLine`/`collapse(…, 300)`, so a 200-cut piece that is the beginning of `HOME` shows as `...` alone. Keep the event-text assertions, `cut200` as a literal, and the `file.length <= 200` branch. In `once.test.js` keep `cut200` local or switch it to `cut(p, 200)`; do not change its other assertions.
- [ ] **Step 3: run-item 353.** A printed waiting line takes two 300 cuts: `waitFor` cuts the scrubbed text at 300 (`item-state.js:150`, `room = 300 - suffix.length`), then `s.say` cuts the whole line `#7  waiting (setup): …` at 300 (`item-state.js:79`), and `w.lines` holds what `s.say` printed. Read `waitSetup` for the exact text a setup fault prints; `whole` is that line uncut. When `whole.length <= 300`, keep today's `includes(\`${w.dir}/items/widgets-7/x\`)` assertion; otherwise assert some line equals `cut(\`#7  waiting (setup): ${cut(sayScrubbed, 300)}${suffix}\`, 300)` built the way the product builds it (`sayScrubbed` = `pathScrubber(w.dir, { engineFolder: false })` over the text). Keep the event assertion (it carries `<engine folder>` and fits).
- [ ] **Step 4: run-item 1576.** Read the test; apply the same rule to whichever assertion expects a whole `w.dir`-rooted path in a printed line.
- [ ] **Step 5: Green** under the default environment and both long lengths.
- [ ] **Step 6: Revert proof (AC3)** per test.
- [ ] **Step 7: Commit** the three files: `Make the printed-line tests pass whatever the temporary path's length — #6564`.

### Task 4: worker shebang test and the full sweep

**Files:**
- Modify: `tests/bin-lib/engine/worker.test.js:1048-1052`

- [ ] **Step 1: Reproduce red** under the long environment over `tests/bin-lib/engine/worker.test.js`; quote the failing line.
- [ ] **Step 2: Two regimes for the shebang.** `firstLine` reads at most 256 bytes (`worker.js:117-126`). In the closing "same seams do open a program's root outside" check: when `Buffer.byteLength(\`#!${interpreter}\n\`) <= 256`, keep `[path.join(r.dir, 'tools'), path.join(r.dir, 'lang')]`; otherwise expect `[path.join(r.dir, 'tools')]` — a cut shebang names no interpreter, so its root is not opened. The four cases above it expect `[]` and stay unchanged.
- [ ] **Step 3: Green** under the default environment and both long lengths.
- [ ] **Step 4: Revert proof (AC3)** for this test.
- [ ] **Step 5: Full sweep and AC1/AC2 evidence.** Run every engine test, `tests/bin-lib/engine/*.test.js tests/engine-*.test.js`, under the default environment and both long lengths. Expected: 0 failures each time. Any new failure is a test of the same kind: fix it under the two-regime rule in this task and add it to the commit. Then run the four files holding the spec's five tests (`tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/workspace.test.js tests/engine-identity-proof.test.js`) in the engine-shaped environment at 180–200 characters into `$RUN/evidence/ac1-long-180.txt`, at ~255 into `ac1-long-255.txt`, and with the default environment into `ac2-default.txt`; each run's `ℹ fail` must be 0. Log one AC1.1 and one AC2.1 line per the Evidence destination. The engine-shaped environment sets `HOME` as well as `TMPDIR`, as the engine does; the spec's Plan Review Clarifications line fixes that as what AC1 and AC3 mean by "the long `TMPDIR`".
- [ ] **Step 6: Commit** `tests/bin-lib/engine/worker.test.js` (and any sweep fix): `Make the shebang read test pass whatever the temporary path's length — #6564`.
