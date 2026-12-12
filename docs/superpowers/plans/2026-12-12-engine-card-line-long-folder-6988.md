# Make end.test.js's refusal-line tests pass at the engine's long item path (#6988) Implementation Plan

**Goal:** Four `tests/bin-lib/engine/end.test.js` tests fail whenever the host's temp folder is long (the engine's Test step on macOS); make the card-failure line keep the kept folder whole and give up detail room first, make the tests' expectations host-independent, and pin the rule with a deliberately long folder.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T095807-spec-6988/work/6988-spec.md` (materialized from GitHub issue #6988)

---

### Task 1: Let the kept folder win the card-failure line, and pin it with a test-chosen long folder

**Files:**
Modify: `plugin/bin/lib/engine/end.js`
Test: `tests/bin-lib/engine/end.test.js`
Waived plugin/bin/lib/engine/files.js: read only; `collapse`'s cut is why the floor is 3 (no change expected)

- [ ] **Step 1: Failing test** — write the test(s) the spec's `## Acceptance Criteria` describe, and run them before Step 2. A test already green at base proves nothing about this fix: add an assertion that goes red, or say in the report why none can. Concretely: (a) the new pinning test (Deliverable 3) against an exported pure line builder with literal folders — short folder: both details whole; long folder: line ends with the whole `it is kept in {folder}` clause, detail cut to the remaining room, line at most 300 chars; very long folder: detail is `...`. It is red at base (the builder does not exist yet, and the 50 floor cuts the folder's tail). (b) Rewrite `cardLine` (Deliverable 2) and AC8.3b's second half. Run `node --test tests/bin-lib/engine/end.test.js` with `TMPDIR` set to an existing path of at least 195 characters (e.g. `/private/tmp/ct-6988-repro/` + 60 `p` + `/.claude-tweaks/engine/items/thn-inc-claude-tweaks-6988/workers/test-abcdef12/ct-test-runs/ct-testrun-abcdef`, create it with mkdir -p first) and record which tests fail before Step 2.
- [ ] **Step 2: Implement** — satisfy every `## Deliverables` item against the files above: in `end.js` lower `detailRoom`'s floor from 50 to 3 and update its comment and the comment in `postCard` to state the rule (the folder wins; the detail gives up room first, down to the `...` mark); extract the card-failure line assembly into an exported pure function that `postCard` calls (one implementation). The edit-refused line and every other printed line must stay byte-identical (AC4).
- [ ] **Step 3: Run** the test(s) from Step 1 — PASS, both with the default `TMPDIR` and with the 195+ character `TMPDIR` (AC2). Also run `node --test tests/bin-lib/engine/pause.test.js` (AC4).
- [ ] **Step 4: Commit** — one commit, message drawn from the spec title, `refs #6988`.

Note: AC1's proof through the engine's Test step (`runTestCommand` under `seatbeltProfile` from an engine-length item folder) is run by the orchestrator after this task, not by the implementer. Never change the engine sandbox profile.

---

## Self-review

- **Spec coverage:** every `## Deliverables` item and every `## Acceptance Criteria` item is covered by Task 1's Files/Steps above (AC1's engine-path proof by the orchestrator, per the note).
- **Placeholders:** none.
