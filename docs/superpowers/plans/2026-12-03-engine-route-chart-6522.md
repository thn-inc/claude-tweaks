# Draw the route from the process data, and fail when the picture is out of date (#6522) Implementation Plan

**Goal:** Generate a Mermaid chart of the engine's stations, steps and trips back from `plugin/engine/process.json` into a committed `docs/engine-route.md`, and fail a test when the committed chart is out of date.

**Spec:** `.claude-tweaks/pipelines/2026-12-03T150704-spec-6522/work/6522-spec.md` (materialized from GitHub issue #6522)

---

### Task 1: Add the route-chart script, its generated document, its drift test and the doc bookkeeping

**Files:**
- Create: `tools/engine-route-chart.js`
- Create: `docs/engine-route.md` (written by running `node tools/engine-route-chart.js`, never by hand)
- Test: `tests/engine-route-chart.test.js`
- Modify: `docs/REGISTRY.md`
- Modify: `docs/plugin-structure.md`
- Modify: `docs/engine-files.md`
- Waived `plugin/engine/process.json`: read only, never changed (generator input for `docs/engine-route.md`)
- Waived `plugin/bin/lib/engine/shapes.js`: read only, `loadProcess` and `validateProcess` are imported, not changed

- [ ] **Step 1: Failing test** — write `tests/engine-route-chart.test.js` with the cases the spec's `## Acceptance Criteria` and Deliverable 3 describe: the committed `docs/engine-route.md` equals `renderRouteChart(loadProcess())` (failure message `docs/engine-route.md is out of date: run node tools/engine-route-chart.js`); a copy of the process data with one step changed renders differently; every step's node names `code` or `worker`; every `back-to` becomes a dashed `back` arrow to the named station; rendering twice gives identical output; running the CLI with `--out <tmp file>` leaves `plugin/engine/process.json` byte-identical. Read the committed file with `tests/helpers/read-skill`'s `readText`. Run it before Step 2 (it fails: the module does not exist).
- [ ] **Step 2: Implement** — satisfy every `## Deliverables` item: the renderer and CLI in `tools/engine-route-chart.js` (strict mode, `require.main === module` guard, exit 0/1/2, `--out <file>`, `validateProcess` errors on exit 1, node ids `{station}__{step}` with characters outside `[A-Za-z0-9_]` replaced by `_`, quoted node text, distinct shape and class for code and worker steps, station order per the spec's Technical Approach, route labels on station arrows only when there is more than one route, deterministic LF output with one trailing newline); generate `docs/engine-route.md` by running the script; add the `docs/REGISTRY.md` row, the `docs/plugin-structure.md` `tools/` entry and the `docs/engine-files.md` pointer. Do not touch `plugin/bin/lib/engine/`, `plugin/engine/briefs/`, `plugin/engine/process.json` or `docs/workers/`.
- [ ] **Step 3: Run** the test(s) from Step 1 — PASS. Also run the doc-registry and plugin-structure conformance suites that read the touched docs (`tests/*registry*`, `tests/*plugin-structure*`, if present) and `tests/bin-lib/engine/scored-stamp.test.js`.
- [ ] **Step 4: Commit** — one commit, message drawn from the spec title, `refs #6522`.

---

## Self-review

- **Spec coverage:** every `## Deliverables` item and every `## Acceptance Criteria` item is
  covered by Task 1's Files/Steps above.
- **Placeholders:** none.
