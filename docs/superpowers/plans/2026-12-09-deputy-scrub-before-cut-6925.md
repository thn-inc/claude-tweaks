# The deputy scrubs a failing line before it cuts it (#6925) Implementation Plan

**Goal:** A failing line keeps its file name at any engine folder length.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T201814-spec-6925/work/6925-spec.md` (materialized from GitHub issue #6925)

---

### Task 1: Scrub failing lines before cutting them

**Files:**
- Modify: `plugin/bin/lib/engine/base-test.js`
- Modify: `plugin/bin/lib/engine/deputy.js`
- Test: `tests/bin-lib/engine/deputy.test.js`

- [ ] **Step 1: Failing test** — in `tests/bin-lib/engine/deputy.test.js`, next to the test 'the failing lines the deputy was shown reach the call's record and its events with this machine's paths scrubbed', add a test built like it whose failing line is `'not ok 1 - reads ' + path.join(dir, 'p'.repeat(120), 'x.js')` and whose expected line is `'not ok 1 - reads ' + path.join('<engine folder>', 'p'.repeat(120), 'x.js')` (raw over 160 characters on any host, scrubbed under 160). Assert the held event's `deputy.failing` and `w.cp().deputyCall.failing`. Run it and see it FAIL before Step 2.
- [ ] **Step 2: Implement** — `failingLines(output, max = 3, scrub = (text) => text)` in `base-test.js` applies `scrub` to the trimmed line before `files.collapse(…, 160)`; `consider` in `deputy.js` passes `s.scrub` to it instead of mapping the cut result. Keep the other caller (`compareWithBase`) unchanged.
- [ ] **Step 3: Run** `node --test tests/bin-lib/engine/deputy.test.js tests/bin-lib/engine/base-test.test.js` — PASS. Also run the deputy tests with `TMPDIR` set to a directory whose path is about 170 characters (create it under /private/tmp first) and report that result.
- [ ] **Step 4: Commit** — one commit, "Scrub the deputy's failing lines before cutting them — a long engine item path keeps the file name, refs #6925".

---

## Self-review

- **Spec coverage:** every Deliverable and Acceptance Criterion is covered by Task 1.
- **Placeholders:** none.
