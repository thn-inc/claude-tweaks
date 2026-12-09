# Record the room-rule shares from 20 hours of room samples (#6882) Implementation Plan

**Goal:** Fill the `room-rule` row and `## room-rule` section of `docs/reference/heavy-run-lane-probes.md` with the shares `room-samples.js --report` prints over at least 20 kept hours.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T051542-spec-6882/work/6882-spec.md` (materialized from GitHub issue #6882)

---

### Task 1: Fill the room-rule row and section from the 20-hour report

**Files:**
Modify: docs/reference/heavy-run-lane-probes.md

- [ ] **Step 1: Failing test** — the Acceptance Criteria are document checks, not code tests: `grep -E '^\| room-rule \|' docs/reference/heavy-run-lane-probes.md` shows `pending` at base (red), and AC 1's report command must print `hours sampled:` of at least 20.00.
- [ ] **Step 2: Implement** — run AC 1's report command; fill the row (date, `claude --version`, platform, shares in place of a verdict) and the section (start/end, hours as printed, `sysctl -n hw.ncpu`, excluded intervals listed, load-log summary, maintainer description or none, scratch-sampler departure with the sampler quoted in full).
- [ ] **Step 3: Run** the grep from Step 1 — no `pending` on the row.
- [ ] **Step 4: Commit** — one commit, message drawn from the spec title, `refs #6882`.

---

## Self-review

- **Spec coverage:** the single Deliverable and AC 1-3 are covered by Task 1's Files/Steps above.
- **Placeholders:** none.
