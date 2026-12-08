# Correct skill-authoring guidance that calls an exclusion list enough for double-quoted slots (#4666) Implementation Plan

**Goal:** docs/skill-authoring.md's Resume-line worked example says an exclusion list is "enough because the slots sit inside double quotes"; the shipped code uses allowlists, and the guidance must say so and why.

**Spec:** `.claude-tweaks/pipelines/2026-12-08T220755-spec-4666/work/4666-spec.md` (materialized from GitHub issue #4666)

---

### Task 1: Reword the worked example to name allowlists, pin it, and refresh the worker-document hash

**Files:**
- Modify: `docs/skill-authoring.md`
- Test: `tests/untrusted-text-into-command-conformance.test.js`
- Modify: `docs/workers/skill-text.md` (its first line `Source: docs/skill-authoring.md sha256 {hex}` goes stale when docs/skill-authoring.md changes; `tests/bin-lib/engine/conventions.test.js` pins it)

- [ ] **Step 1: Failing test** — add phrase pins to `RULE_PINS` in tests/untrusted-text-into-command-conformance.test.js for the corrected wording (slots are allowlists, not exclusion lists; an exclusion list is not enough inside double quotes; `!` history expansion; control bytes; a pointer to `parseResumeLine` in `plugin/bin/lib/flow/pr-body.js`). Run `node --test tests/untrusted-text-into-command-conformance.test.js` — Expected: FAIL.
- [ ] **Step 2: Implement** — in docs/skill-authoring.md's "Untrusted text into a shell or paste command" section, replace "free of `` ` ``, `$`, `"`, `\` and line breaks — enough because the slots sit inside double quotes —" with wording that the `{dir}` and `{target}` slots are allowlists of permitted characters, then say why an exclusion list is not enough (bash `!` history expansion runs inside double quotes; a control byte reaches the terminal) and point at `parseResumeLine`. Refresh docs/workers/skill-text.md's `Source:` sha256 to the new file's hash, and, since the worker summary carries the same rule in its untrusted-text bullet, add the allowlist point there in one short clause.
- [ ] **Step 3: Run** `node --test tests/untrusted-text-into-command-conformance.test.js tests/bin-lib/engine/conventions.test.js` — PASS.
- [ ] **Step 4: Commit** — one commit, message drawn from the spec title, `refs #4666`.

Scoring (orchestrator, not this task): editing docs/workers/skill-text.md stales `plugin/engine/scored.json` (`tests/bin-lib/engine/scored-stamp.test.js`). The orchestrating session runs `node tools/engine-replay-score.js <replay set>` after the last edit to docs/skill-authoring.md on this branch and commits the rewritten stamp; never hand-edit `scored.json`.

---

## Self-review

- **Spec coverage:** the Deliverable (reword, explain, point at parseResumeLine) and all three Acceptance Criteria (wording, test pin, npm test) are covered by Task 1 plus the scoring step that keeps the stamp test green.
- **Placeholders:** none.
