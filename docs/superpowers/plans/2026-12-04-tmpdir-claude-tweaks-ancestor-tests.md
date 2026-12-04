# Temporary-folder `.claude-tweaks` ancestor tests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the four tests that assume a fresh temporary folder has no `.claude-tweaks` ancestor pass whether or not it has one, while still exercising the no-ancestor case.

**Architecture:** The engine's Test step runs `tests.affected` under a Seatbelt profile whose only writable places (working copy, private TMPDIR, HOME) all sit under `~/.claude-tweaks/engine/items/<item>/`, so no real directory without a `.claude-tweaks` ancestor exists there. The no-ancestor case is therefore reached through a path the test controls: a nonexistent path at the filesystem root for the pure path function, and an injected `realpath` for the two callers that need a real run directory. The `ci-workflow-review` test's injected `realpath` stub has a defect of its own (it rewrites the first `/.claude-tweaks/` in a path, which is the engine's, not the fixture's) and is fixed in the test.

**Tech Stack:** Node 18+, `node --test`, `tools/run-tests.js`.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T150329-spec-6570/work/6570-spec.md`

Scope keywords: repoRootOf, checkBudgets, no .claude-tweaks ancestor, CT_SUFFIX

## Global Constraints

- Each of the four tests still checks what it checks today; the no-ancestor case is still exercised — never skipped when an ancestor exists.
- The code under test does not change unless the builder finds the test exposed a real defect in it, which the PR then names. The one product change here is an optional, test-only `realpath` injection seam (Task 2) with no behavior change when it is not passed; the PR names it as such. No code under test changes in Task 1.
- Product code reads `realpath` through `canonicalRealpath(p, { realpath })` (`plugin/bin/lib/path-guard/index.js:50`), which already accepts the option; do not add a second resolver.

## Review Focus

1. `realpath` absent (every production call) — `repoRootOf` and `checkBudgets` behave byte-for-byte as before; the existing live/archived `repoRootOf` assertions and every other `--check-budgets` test still pass unchanged.
2. The fixture root reached through `os.tmpdir()`'s unresolved form (macOS `/var` → `/private/var`) — the Task 1 stub must strip the fixture's own segment whether the path it is handed starts with the root or the root's realpath.
3. A run dir whose real path has a `.claude-tweaks` segment *below* the engine's (the existing `budgetTree` fixtures) — `lastIndexOf` still picks the fixture's; no change expected, covered by the existing tests.
4. Windows — `path.parse(os.tmpdir()).root` is `C:\`; the nonexistent root path must be built with `path.join`, never a literal `/`.

---

## Red command (every task)

The engine failure reproduces on any machine with a TMPDIR under a `.claude-tweaks` segment, through the runner (a direct `node --test` over several files is refused by the repo's guard):

```bash
mkdir -p /tmp/ct-6570-red/.claude-tweaks/tmp
TMPDIR=/tmp/ct-6570-red/.claude-tweaks/tmp node tools/run-tests.js tests/bin-lib/init/ci-workflow-review-cli.test.js tests/bin-lib/timing/budget.test.js tests/bin-lib/timing/cli.test.js
```

Run once at plan time on `0e0dd5255`: exit 1, `ℹ tests 119`, `ℹ pass 115`, `ℹ fail 4` — exactly the four tests the record names, nothing else.

---

### Task 1: Anchor the `ci-workflow-review` realpath stub on the fixture root

**Role:** integration

**Files:**
- Modify: `tests/bin-lib/init/ci-workflow-review-cli.test.js:469-480` (the `injected realpath, any platform` test)

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces: nothing other tasks use.

- [ ] **Step 1: Confirm the failing test (already red under the engine shape)**

Run: `mkdir -p /tmp/ct-6570-red/.claude-tweaks/tmp` then `TMPDIR=/tmp/ct-6570-red/.claude-tweaks/tmp node tools/run-tests.js tests/bin-lib/init/ci-workflow-review-cli.test.js`
Expected: FAIL — `✖ a .github or .claude-tweaks that resolves to the checkout root itself is inside and reviewed (injected realpath, any platform)`, `ci-workflow-review.js: could not resolve --root`, exit 1 for 0.

- [ ] **Step 2: Rewrite the stub**

Replace `fs.realpathSync.native(s.replace(suffix + path.sep, path.sep))` so the parent segment is stripped only where it sits directly under the fixture root: for each `base` of `[rootReal, root]`, when `s.startsWith(base + suffix + path.sep)`, resolve `base + path.sep + s.slice((base + suffix + path.sep).length)`; any other path resolves unchanged with `fs.realpathSync.native(s)`. Keep the `s.endsWith(suffix) ? rootReal` branch first and the test's name, loop and assertions unchanged. Update the stub's comment to say why it is anchored (the temporary folder may itself have a `.claude-tweaks` ancestor).

- [ ] **Step 3: Verify green in both shapes**

Run: the Step 1 command (engine shape), then `node --test tests/bin-lib/init/ci-workflow-review-cli.test.js` (default TMPDIR — one file, allowed directly).
Expected: both PASS, `ℹ fail 0`.

- [ ] **Step 4: Commit**

```bash
git add tests/bin-lib/init/ci-workflow-review-cli.test.js
git commit -m "Anchor the ci-workflow-review realpath stub on the fixture root — the first .claude-tweaks segment was the temporary folder's ancestor under the engine (#6570)"
```

### Task 2: Reach the timing no-ancestor case through a path the test controls

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/timing/budget.js:131-140` (`repoRootOf`), `:252-258` (`checkBudgets`)
- Modify: `plugin/bin/phase-timing.js:312` (the `checkBudgets` call's `deps`)
- Test: `tests/bin-lib/timing/budget.test.js:79-89` and `:173-179`
- Test: `tests/bin-lib/timing/cli.test.js:841-848`

**Interfaces:**
- Consumes: `canonicalRealpath(p, { fsImpl, realpath })` from `plugin/bin/lib/path-guard` (exists).
- Produces: `repoRootOf(runDir: string, { realpath }?: { realpath?: (p: string) => string }) -> string | null`; `checkBudgets({ runDir, totals, unattributed, deps })` reads optional `deps.realpath` and passes it to `repoRootOf`; `phase-timing.js` `run(argv, deps)` forwards `deps.realpath` (undefined in `realDeps`). Consumers of the changed signatures (grep, `plugin/` and `tools/`): `phase-timing.js:312` is the only `checkBudgets` caller; `repoRootOf` from this module has no caller outside `budget.js` (`hooks.js:977`'s `repoRootOf` is `run-integrity.js`'s, unrelated).

- [ ] **Step 1: Confirm the three failing tests (already red under the engine shape)**

Run: `mkdir -p /tmp/ct-6570-red/.claude-tweaks/tmp` then `TMPDIR=/tmp/ct-6570-red/.claude-tweaks/tmp node tools/run-tests.js tests/bin-lib/timing/budget.test.js tests/bin-lib/timing/cli.test.js`
Expected: FAIL — `ℹ fail 3`: `#4029: repoRootOf takes the parent of the last .claude-tweaks segment, for a live and an archived run dir`, `#4029 I2(b): no .claude-tweaks ancestor keeps budget.skipped plus the stderr line and writes no decisions.md`, `#4029: a run dir with no .claude-tweaks ancestor records budget.skipped and prints the reason to stderr`.

- [ ] **Step 2: Rewrite the three tests**

- `repoRootOf` test: keep the live/archived assertions; replace `bare` with a path that does not exist and has no `.claude-tweaks` segment: `path.join(path.parse(os.tmpdir()).root, \`ct-budget-bare-${process.pid}-${Date.now()}\`)`, and add `assert.equal(fs.existsSync(bare), false)` before `assert.equal(repoRootOf(bare), null)` (the fallback to `path.resolve` is what decides; a comment says why the path is not under the temporary folder).
- I2(b) test: keep `dir = scratchDir('ct-budget-noanc-')` (a real directory, so "writes no decisions.md" still means something) and pass `deps: { realpath: noAncestor(dir), gh: () => { throw … } }`, where `noAncestor(dir)` is a file-level helper returning `(p) => (p === dir ? path.join(path.parse(dir).root, 'ct-no-ancestor', path.basename(dir)) : fs.realpathSync.native(p))`; assertions unchanged.
- CLI test: keep `dir = tcRun()` and pass the same mapping through `runCli`'s `deps` (extend the file's `run(args, opts)` helper with an optional `deps` it forwards to `runCli`); assertions unchanged. Define its own `noAncestor` the same way in `cli.test.js`.

- [ ] **Step 3: Run the tests to verify they still fail (seam not yet threaded)**

Run: the Step 1 command.
Expected: FAIL — the I2(b) and CLI tests still fail (no `realpath` reaches `repoRootOf`); the `repoRootOf` test passes.

- [ ] **Step 4: Thread the seam**

`repoRootOf(runDir, { realpath } = {})` calls `canonicalRealpath(runDir, { realpath })`; `checkBudgets` calls `repoRootOf(runDir, { realpath: deps.realpath })`; `phase-timing.js:312` adds `realpath: deps.realpath` to the `deps` object it builds. Update `repoRootOf`'s header comment to name the optional `realpath` (a test seam; production never passes it).

- [ ] **Step 5: Verify green in both shapes**

Run: the Step 1 command (engine shape), then `node tools/run-tests.js tests/bin-lib/timing/budget.test.js tests/bin-lib/timing/cli.test.js` (default TMPDIR).
Expected: both PASS, `ℹ fail 0`.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/timing/budget.js plugin/bin/phase-timing.js tests/bin-lib/timing/budget.test.js tests/bin-lib/timing/cli.test.js
git commit -m "Reach the timing no-ancestor case through a path the test controls — an injected realpath for a real run dir (#6570)"
```

## Acceptance evidence (orchestrator, after Task 2 — not an implementer task)

| Clause | Evidence |
|---|---|
| AC1.1 | the scratch AC1 harness: clone this branch into `<engine-shaped folder ≥120 chars with a .claude-tweaks segment>/items/claude-tweaks-6570/work`, run the card's `tests.affected` verbatim through `plugin/bin/lib/engine/worker.js` `runTestCommand` with `outDir` the item folder (as `test-step.js` does), outcome `passed`; also the same command with `--full` appended, outcome `passed` |
| AC1.2 | the PR quotes both runs' `ℹ tests/pass/fail` totals |
| AC2.1 | Task 1 Step 3 and Task 2 Step 5 default-TMPDIR runs |
| AC3.1 | per test: revert that test's hunk (`git show HEAD:<file>` into an archive extract, never the worktree), run the red command, the named test fails again; quoted in the PR |
| AC4.1 | Common Step 5's verification (`npm test`) |

Waived AC5.1: not a criterion — the spec's `### Key Files` list sits under its Acceptance Criteria heading and parses as items; this file is Task 2's.
Waived AC6.1: not a criterion — Key Files entry (see AC5.1); this file is Task 2's.
Waived AC7.1: not a criterion — Key Files entry (see AC5.1); this file is Task 1's.

Check B classification (scope keywords): `plugin/bin/hooks.js`, `plugin/bin/lib/hooks/run-integrity.js`, `tests/run-integrity.test.js` and `plugin/bin/lib/flow/consolidated-pass.js` match `repoRootOf` through `run-integrity.js`'s own, unrelated `repoRootOf(runDir)` (`path.resolve(runDir, '..', '..', '..')`) — not a consumer of `budget.js`'s; `CHANGELOG.md` and this run's ledger only mention the keywords. None is in scope.

Full outputs go to `$PIPELINE_RUN_DIR/evidence/{ac1-affected,ac1-full,ac3-revert}.txt` (absolute path, `mkdir -p` first), each summarized by one `log-decision.js --status AUTO --step "AC evidence"` entry.

## Sweep (Deliverable 2)

Searched `tests/` and `tools/upstream-drift/tests/` for tests expecting no `.claude-tweaks`, `.git`, `.claude`, `package.json` or `node_modules` marker above `os.tmpdir()` or HOME, and for string surgery on the first such segment. None beyond the four flips under the engine: no `.git` or `package.json` sits above the engine's TMPDIR, and `tests/hooks-worktree-detect.test.js:65` (`findPolicyFile` → null) would flip only if a `policy.yml` existed under the real `~/.claude-tweaks`, which the sandbox cannot read. A product-code candidate (`plugin/bin/lib/hooks/git-command.js` lost-cwd trail seed over the whole absolute cwd) has no test that reaches it; it is ledger row 2, outside this diff.
