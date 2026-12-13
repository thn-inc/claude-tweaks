# Windows regression: sandbox-check tests assert macOS-only path spellings (#7087) Implementation Plan

**Goal:** Make the 5 `tests/bin-lib/engine/sandbox-check.test.js` tests that fail on Windows after #7003 hold on every host, without changing the macOS-only verb.

**Spec:** `.claude-tweaks/pipelines/2026-12-13T055949-spec-7087/work/7087-spec.md` (materialized from GitHub issue #7087)

---

### Task 1: Normalize git-printed paths in 2 tests and skip the 3 scrub-through-a-run tests on win32

**Files:**
Modify: tests/bin-lib/engine/sandbox-check.test.js
Test: tests/bin-lib/engine/sandbox-check.test.js

- [x] **Step 1: Failing test**: the 5 tests are the failing tests. They are red only on a win32 host (run 49066754720), and PR CI runs no Windows job. So the red state is reproduced under a `path.win32` preload replaying each failing assertion with the runner log's own paths: 2 of 3 fail, with byte-identical diffs to the CI log. On macOS and Linux they are green at base and after, because `path.resolve` of a normalized absolute posix path is the identity.
- [x] **Step 2: Implement**: `path.resolve` on the clone source operand and `head.cwd` (line 360) and on the clone operand (line 422). A `MACOS_PRINTED_PATHS` skip option on the three tests that assert a scrubbed working copy through a run (lines 534's run half, 865, 912). The pure `edgeScrubber` half of line 534 stays its own unskipped test. `plugin/bin/lib/engine/sandbox-check.js` is unchanged.
- [x] **Step 3: Run**: the whole file on macOS passes. The 5 tests under a `process.platform = 'win32'` preload: 3 pass, 3 skip with the stated reason.
- [x] **Step 4: Commit**: `5cd003338f` Fix sandbox-check tests that assert macOS-only path spellings on Windows — refs #7087.

---

## Self-review

- **Spec coverage:** Deliverables 1-3 → Step 2; Deliverable 4 (simulation proof in the PR body) → Step 1/3 evidence, posted with the PR body; AC1 → Step 3 (macOS run); AC2 → Steps 1 and 3; AC3 → Step 2 (no source diff); AC4 → the skip reason names AC18.1, which still runs.
- **Placeholders:** none.
