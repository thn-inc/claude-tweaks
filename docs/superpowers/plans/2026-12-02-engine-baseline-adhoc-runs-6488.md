# The engine baseline counts no records: a session-lane run's own standalone run marks its session as shared (#6488) Implementation Plan

**Goal:** Leave a session's ad-hoc standalone run directories out of the baseline's shared-session check unless they hold another record's work.

**Spec:** `.claude-tweaks/pipelines/2026-12-02T181452-record-6488/work/6488-spec.md` (materialized from GitHub issue #6488)

---

### Task 1: Leave same-session ad-hoc directories out of the shared-session check

**Files:**
- Modify: `plugin/bin/lib/engine/baseline.js`
- Modify: `docs/engine-setup.md`
- Test: `tests/bin-lib/engine/baseline.test.js`
- Test: `tests/bin-lib/engine/fixtures/report-expected.txt`
- Waived `tools/engine-baseline.js`: read — the CLI the fixture case runs

Corrected premise (measured on the archive): an archived run's run-state has `worktree: null`; its path is in `worktreeAtClose`. The run's own worktree is therefore `state.worktree`, else `state.worktreeAtClose`; a run with neither has no own worktree.

- [ ] **Step 1: Failing test** — write the tests the spec's `## Acceptance Criteria` describe in `tests/bin-lib/engine/baseline.test.js`, and run them before Step 2. A test already green at base proves nothing about this fix: add an assertion that goes red, or say in the report why none can. The cases:
  - a record run plus a same-session `{ts}-adhoc-standalone` directory with no `events.jsonl` is kept; so is one whose `commit` events all name the run's own worktree or a folder under it, with the own worktree in `worktreeAtClose` and, in a second case, in `worktree`; so is one whose events are only `skill_invoked` and `session-end`; so is one with a live (beside-the-archive) ad-hoc directory;
  - two record runs in one session are both left out, with and without an ad-hoc directory;
  - left out as `shared-session`: an ad-hoc `commit` event from another worktree, from the main checkout, from a folder that only shares the own worktree's name prefix, with no `dir`, or for a run with neither `worktree` nor `worktreeAtClose`; an ad-hoc `events.jsonl` that is present but unreadable (a directory of that name) or holds a line that does not parse; each of these for a live ad-hoc directory too;
  - a same-session `tidy-standalone`, `release-standalone`, `dispatch-standalone`, or `record-{N}-standalone` directory still leaves the run out;
  - one case in the real archive's shape through the CLI (`run(w.argv(), io.deps)`): several record runs, each with one or more ad-hoc directories, a drain session of two record runs, and a run whose ad-hoc directory pushed from another worktree; assert the counted records, the `shared-session` skips, a non-null `median`, and `validateBaseline`.
- [ ] **Step 2: Implement** — satisfy every `## Deliverables` item against the files above. In `selection`, collect the ad-hoc directories (a name ending in `-adhoc-standalone`, archived or live) per session id instead of adding them to `sessionCount`; when a record run is checked, it is `shared-session` when a session id it names is named by another counted directory, or when one of those ids' ad-hoc directories holds other work. An ad-hoc directory holds other work when its `events.jsonl` exists and cannot be read or parsed, or records a `commit` event whose `dir` is not the own worktree or under it. Read through `fsImpl`; start no process; compare paths so that a shared name prefix does not count as under. State the rule in the header comments (`selectRuns`, `sessionIdsOf` or the module header) and in `RULE`; update `report-expected.txt`'s rule text and `docs/engine-setup.md`'s baseline section.
- [ ] **Step 3: Run** the test(s) from Step 1 — PASS. Also run `tests/bin-lib/engine/report.test.js`, `tests/bin-lib/engine/engine-setup-doc.test.js`, `tests/path-guard-conformance.test.js` and `tests/windows-hide-spawn-conformance.test.js`.
- [ ] **Step 4: Commit** — one commit, message drawn from the spec title, `refs #6488`.

---

## Self-review

- **Spec coverage:** every `## Deliverables` item and every `## Acceptance Criteria` item is covered by Task 1's Files/Steps above; the maintainer-machine count (Deliverable 5) is run by the controller after the task and reported in the pull request.
- **Placeholders:** none.
