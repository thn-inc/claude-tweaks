# Lost-cwd trail seed may count the engine folder's .claude-tweaks segment and deny a pipelines/ raw in an engine worker (#6577) Implementation Plan

**Goal:** Stop the lost-cwd trail seed in `plugin/bin/lib/hooks/git-command.js` from counting a `.claude-tweaks` segment that sits above the checkout root (the engine folder `~/.claude-tweaks/engine/items/<item>/…`), so the pipeline shadow guard no longer denies a lost raw `pipelines/…` that names no checkout's `.claude-tweaks/pipelines`.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T170149-spec-6577/work/6577-spec.md` (materialized from GitHub issue #6577)

**Probe at the integration-branch tip (574219bd58, Deliverable 1 — defect confirmed):** with `past` = 16 groups `{ cd /aN; }; `, `mkdirTargets(past + 'mkdir pipelines/2026-x', '/h/.claude-tweaks/engine/items/i/repo')` returns a lost target with `rel: '.claude-tweaks/pipelines/2026-x'` and `namesPipelinesSegment(rel) === true` (what `checkPipelineShadowGuard`, `pre-tool-use.js` ~793, denies on). The same command from `/r` gives `rel: 'pipelines/2026-x'`, `false`. Cause: `forEachShellSegment`'s overflow seed (`git-command.js` ~3021) runs `spellTrail(x, 0)` over each known cwd's whole absolute path, so the engine folder's own `.claude-tweaks` counts as trail step 1.

---

### Task 1: Anchor the lost-cwd trail seed below the checkout root, with engine-shaped tests

**Files:**
Modify: `plugin/bin/lib/hooks/git-command.js` (the overflow seed in `forEachShellSegment`, and whatever option plumbing `fileWriteTargets`/`mkdirTargets` need to carry an anchor)
Modify: `plugin/bin/lib/hooks/pre-tool-use.js` (`checkPipelineShadowGuard` passes the session checkout's root to the two scanner calls, lazily)
Test: `tests/hooks-gate-coverage.test.js` (scanner-level engine-shaped case, in the `#4303 cwd cap` block near the existing `lostRels` assertions ~3349-3355)
Test: `tests/hooks-pipeline-shadow-guard.test.js` (guard-level case with a real checkout under a `.claude-tweaks` ancestor, beside the existing `#4303` lost-cwd tests ~305-420)

Design (recommended; deviate only with a stated reason):
- Give the walk an optional, lazily evaluated anchor — e.g. an `opts.checkoutRoot` thunk, the same shape as the existing `opts.overflowCwd` thunk — so `git-command.js` stays free of I/O and nothing is computed unless a collapse happens.
- In the overflow seed, for each known cwd string `x`: when the anchor resolves and `x` is the anchor or lies under it (use the walk's `pathImpl`, so win32 paths compare correctly), spell only `pathImpl.relative(anchor, x)`; otherwise spell the whole path as today (fail closed — a cwd outside the session's checkout keeps today's behavior).
- `checkPipelineShadowGuard` supplies the anchor as the session checkout's root (`wtDetect.repoInfo(ctx.cwd, {}, { env: ctx.env }).repoRoot`, evaluated only when the thunk is called; an indeterminate/absent root yields no anchor → today's behavior).
- Preserve every existing fail-closed verdict: a known cwd inside the checkout's own `.claude-tweaks` (seed 1) or `.claude-tweaks/pipelines` (seed 2) must still seed the trail; relative cds after the collapse still advance it exactly as now.

- [ ] **Step 1: Failing test** — (a) in `tests/hooks-gate-coverage.test.js`, assert that with an engine-shaped start cwd (`/h/.claude-tweaks/engine/items/i/repo`) and the anchor set to that checkout root, a lost `mkdir pipelines/2026-x` has `rel` `pipelines/2026-x` (not `.claude-tweaks/pipelines/2026-x`), while a lost `mkdir .claude-tweaks/pipelines/2026-x` and a start cwd of `<repo>/.claude-tweaks` with `mkdir pipelines/2026-x` still spell the whole segment; (b) in `tests/hooks-pipeline-shadow-guard.test.js`, build a real git checkout under a scratch folder that has a `.claude-tweaks` ancestor (`<tmp>/.claude-tweaks/engine/items/i/repo`, using the file's existing fixture helpers and cleanup pattern), run `pre.run` with `${groups(20)}mkdir -p pipelines/2026-x` from it and assert it is allowed, and assert `${groups(20)}mkdir -p .claude-tweaks/pipelines/2026-x` from it is still denied. Run both new tests at base (before Step 2) and quote the failing output in the report — that output is AC1's "result at the integration-branch tip".
- [ ] **Step 2: Implement** — the design above.
- [ ] **Step 3: Run** the new tests — PASS; then run `node --test tests/hooks-gate-coverage.test.js tests/hooks-pipeline-shadow-guard.test.js` in full — every existing case still passes (AC2).
- [ ] **Step 4: Commit** — one commit, `Anchor the lost-cwd trail seed below the checkout root — engine folder's .claude-tweaks no longer counts (refs #6577)`.

---

## Self-review

- **Spec coverage:** Deliverable 1 is the probe above (defect confirmed); Deliverable 2 and AC1/AC2 are Task 1's Steps 1-3.
- **Placeholders:** none.
