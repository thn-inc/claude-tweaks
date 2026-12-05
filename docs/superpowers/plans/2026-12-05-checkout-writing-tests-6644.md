# Checkout-writing tests use the temporary directory (#6644) Implementation Plan

**Goal:** Three test files that write into the repository checkout while they run write under the temporary directory instead, so they pass with the checkout read-only.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T094811-spec-6644/work/6644-spec.md` (materialized from GitHub issue #6644)

---

### Task 1: Move the three files' scratch writes under the temporary directory

**Files:**
- Test: `tests/run-tests-exclude.test.js`
- Test: `tests/bin-lib/wrap-up/engine-verify.test.js`
- Test: `tests/bin-lib/exit-code-conformance.test.js`
- Modify: `tools/run-tests.js` (the one seam the spec's first Deliverable allows: `CT_RUN_TESTS_REPO_ROOT` in place of the fixed repository root, default unchanged)

- [x] **Step 1: Failing test** — the spec's Acceptance Criteria are the test: from a read-only copy of the checkout, each of the three files fails at base with a write error naming a path inside the copy (31, 5 and 1 failing tests).
- [x] **Step 2: Implement** — satisfy every `## Deliverables` checkbox against the files above.
- [x] **Step 3: Run** the three files from the read-only copy — PASS (31/31, 243/243, 8/8).
- [x] **Step 4: Commit** — `7d7d4b583` "Move three test files' scratch writes out of the checkout — refs #6644", made on the express lane before the run was handed to the pipeline.

---

## Self-review

- **Spec coverage:** every `## Deliverables` item and every `## Acceptance Criteria` item is covered by Task 1's Files/Steps above.
- **Placeholders:** none.
