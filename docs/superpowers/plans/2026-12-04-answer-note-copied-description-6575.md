# engine answers: the question's own description of an answer is accepted as its note (#6575) Implementation Plan

**Goal:** `parseAnswer` refuses a note that is only the engine's own description of an answer (copied from the question) or the `<note>` placeholder, so a copied question line is never handed to Build as an instruction.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T170442-spec-6575/work/6575-spec.md` (materialized from GitHub issue #6575)

---

### Task 1: Refuse a note that is the question's own description text or the `<note>` placeholder

**Files:**
Modify: `plugin/bin/lib/engine/answers.js`
Test: `tests/bin-lib/engine/answers.test.js`
Modify: `docs/journeys/merge-an-item-and-answer-its-question-6386.md`

- [ ] **Step 1: Failing test** — write the test(s) the spec's `## Acceptance Criteria` describe (AC1-AC4 and AC6 as parse-level and held-item tests in `answers.test.js`; AC5's real-note cases), and run them before Step 2. A test already green at base proves nothing about this fix: add an assertion that goes red, or say in the report why none can.
- [ ] **Step 2: Implement** — satisfy every `## Deliverables` item against the files above.
- [ ] **Step 3: Run** the test(s) from Step 1 — PASS.
- [ ] **Step 4: Commit** — one commit, message drawn from the spec title, `refs #6575`.

---

## Self-review

- **Spec coverage:** every `## Deliverables` item and every `## Acceptance Criteria` item is
  covered by Task 1's Files/Steps above.
- **Placeholders:** none.
