# Template-row supersession in the PR-check gate (#6659) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A CANCELLED/ACTION_REQUIRED/STALE check row listed under an unexpanded matrix template name (`Test (${{ matrix.package }})`) stops holding `pr-checks.js` and the merge gate once a strictly newer row whose name is an expansion of that template exists.

**Architecture:** Move `matchesJobTemplate` (+ `templateParts`, `kmpFind`) out of `lib/verify/ci-source.js` into a new shared `plugin/bin/lib/ci-job-template.js`. `lib/pr-checks/classify.js` gains one exported pass, `supersededTemplateRows(rows)`, which `heldChecks` runs before choosing held groups, and which the merge gate's inline `node -e` (`_shared/pr-first-merge.md` Step 2.5) calls on `gh pr checks --json name,state,startedAt,workflow` rows. Prose twins in `pr-first-merge.md` and `pr-check-gate.md` state the rule; a conformance test pins them.

**Tech Stack:** Node 18+ CommonJS, `node --test`, markdown skill prose.

**Spec:** `.claude-tweaks/pipelines/2026-12-07T015417-record-6659/work/6659-spec.md` (record #6659)

Scope keywords: matchesJobTemplate, HELD_CONCLUSIONS

## Global Constraints

- Module placement (CLAUDE.md): `plugin/bin/lib/{name}/` for multi-file modules, flat siblings; a single-file shared module lives directly at `plugin/bin/lib/ci-job-template.js` (the spec names this path).
- The matcher moves **verbatim** — `templateParts`, `kmpFind`, `matchesJobTemplate` bodies byte-identical to `ci-source.js` at base `610323a99b`; no RegExp is built from either name (#6607, `regex-scan-linearity`: the new supersession pass adds no regex; it is pairs of template groups × rows, each pair linear).
- `ci-source.js` stops exporting `matchesJobTemplate` (spec Deliverable 1); no re-export facade — the only importer is `lib/init/ci-source-jobs.js` (proving grep: `git grep -n -E "matchesJobTemplate|templateParts|kmpFind" -- plugin tests` at base lists ci-source.js, ci-source-jobs.js:26/408, ci-source-jobs.test.js:56-57, ci-source.test.js:12/662-679 and nothing else; no skill prose requires it).
- `lib-module-split` rule, quoted: "Prose and code that describe where things live now lie." — sweep `docs/plugin-structure.md` lines 83 and 110 and code comments naming the old location.
- `prose-code-twin-pin` rule, quoted: "If a twin exists, does a conformance test pin the two equal?" — the new prose sentence names `supersededTemplateRows`, and a conformance test pins that the export exists and both prose files state the rule.
- `_shared/pr-first-merge.md` is a contract a live run on the previous release reads (spec Gotchas): the `gh pr checks` field addition is additive; the HELD bullet keeps its `(held; code twin `HELD_CONCLUSIONS`)` text and its ``conclusion` in … →` token span (pinned by tests/pr-check-gate-conformance.test.js AC2.1 and tests/merge-verification-gate-conformance.test.js:154).
- Byte rail: RAIL_BYTES = 52,500. `pr-first-merge.md` is 37,278 B at base (+~600 B planned → ~37.9 KB, ~14.6 KB headroom); `pr-check-gate.md` is 7,873 B (+~300 B).
- Commit style: `{Verb} {what} — {detail}`, every message ends `refs #6659` (never closes/fixes).
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or \"improve\" adjacent code; edit in place rather than rewrite when the result is the same."

Waived plugin/bin/lib/gh-cache/pr-state.js: read while planning (Task 2's Interfaces rely on it) — REST check-run rollup entries carry `startedAt` (Go zero time when absent) but no `workflowName`, so on `pr-checks.js` reads the workflow restriction only applies when both rows name one; no change needed.

## Review Focus

1. Zero-time rollup rows: REST check-runs with no `started_at` map to `0001-01-01T00:00:00Z` (pr-state.js GO_ZERO_TIME) — that parses to a finite, very old time, so a cancelled template row with zero time is superseded by any real expanded row; an expanded row with zero time never supersedes anything newer. Test: Task 2 "zero-time template row is superseded by a dated expansion".
2. A row with the template's own literal name is never its own superseder (`matchesJobTemplate(t, t)` returns true because `${{ x }}` satisfies an expression slot). Test: Task 2 "identical template name in a newer row does not supersede".
3. A newer row that is itself template-named (a later cancelled run of a different template) never supersedes — only an expanded name counts (fail closed). Test: Task 2 "a newer template-named row does not supersede".
4. Cross-workflow false supersession (spec Gotcha 1): when both rows name a workflow (`workflowName` or gh pr checks' `workflow`), they must be equal. Test: Task 2 "rows naming different workflows never supersede".
5. Unparseable start time on the expanded row (key `-Infinity`) never supersedes (strictly newer is impossible). Test: Task 2 "an undated expanded row does not supersede".

---

### Task 1: Shared matcher module `plugin/bin/lib/ci-job-template.js`

**Role:** integration

**Files:**
- Create: `plugin/bin/lib/ci-job-template.js`
- Create: `tests/bin-lib/ci-job-template.test.js`
- Modify: `plugin/bin/lib/verify/ci-source.js` (delete the comment block + `templateParts`/`kmpFind`/`matchesJobTemplate` at lines ~140-196; add require; drop `matchesJobTemplate` from `module.exports` at ~680)
- Modify: `plugin/bin/lib/init/ci-source-jobs.js:26` (require path)
- Modify: `tests/bin-lib/verify/ci-source.test.js` (drop `matchesJobTemplate` from the line-12 import; remove the two tests at ~662-680, which move)
- Modify: `tests/bin-lib/init/ci-source-jobs.test.js:56-59` (AC6.4 expected path)
- Modify: `perf/ci-job-template-linearity.test.js:19` (require `../plugin/bin/lib/ci-job-template`; the perf suite is outside `npm test`, run it by path)
- Modify: `docs/plugin-structure.md` line 110 (ci-source.js's "#6607: matchesJobTemplate finds…" clause → names `../ci-job-template.js`) and add one entry line `plugin/bin/lib/ci-job-template.js → …` beside the other flat `plugin/bin/lib/*.js` entries (e.g. near line 175's merge-verification.js)

**Interfaces:**
- Produces: `require('../ci-job-template')` (from `lib/verify/`, `lib/init/`, `lib/pr-checks/`) → `{ matchesJobTemplate(templateName: string, declared: string): boolean }`. Only `matchesJobTemplate` is exported.

- [ ] **Step 1: Write the failing test** — `tests/bin-lib/ci-job-template.test.js`: move the two existing tests from `tests/bin-lib/verify/ci-source.test.js` (`'AC11.1: matchesJobTemplate matches literal parts in order and builds no pattern from the names'` and `'matchesJobTemplate never matches a template with no literal text'`) byte-for-byte, importing `const { matchesJobTemplate } = require('../../plugin/bin/lib/ci-job-template');`. Add:

```js
test('AC7.2: ci-source.js no longer exports matchesJobTemplate; ci-source-jobs and classify import the shared one', () => {
  assert.equal('matchesJobTemplate' in require('../../plugin/bin/lib/verify/ci-source'), false);
});
```
  and change AC6.4 in `tests/bin-lib/init/ci-source-jobs.test.js` to `test('AC7.1: matchesJobTemplate has one definition under plugin/', …)` expecting `['plugin/bin/lib/ci-job-template.js']` (keep the existing git grep call).

- [ ] **Step 2: Run to verify failure**
  Run: `node --test tests/bin-lib/ci-job-template.test.js tests/bin-lib/init/ci-source-jobs.test.js`
  Expected: FAIL — `Cannot find module '../../plugin/bin/lib/ci-job-template'` and AC7.1 deepEqual mismatch.

- [ ] **Step 3: Create the module** — `'use strict';`, a header comment (`// plugin/bin/lib/ci-job-template.js — …`, then the existing explanatory comment block from ci-source.js verbatim, plus one line naming its consumers: verify/ci-source.js, init/ci-source-jobs.js, pr-checks/classify.js), the three functions verbatim, `module.exports = { matchesJobTemplate };`. In ci-source.js delete those three functions and their comment block, add `const { matchesJobTemplate } = require('../ci-job-template');` with the other requires, and remove `matchesJobTemplate, ` from `module.exports`. In ci-source-jobs.js change the require to `require('../ci-job-template')`. Remove `matchesJobTemplate, ` from ci-source.test.js's import and delete the two moved tests there.

- [ ] **Step 4: Verify pure move + tests pass**
  Run: `node --test tests/bin-lib/ci-job-template.test.js tests/bin-lib/init/ci-source-jobs.test.js tests/bin-lib/verify/ci-source.test.js perf/ci-job-template-linearity.test.js`
  Expected: PASS.
  Pure-move scratch check (do not commit): for each of `templateParts`, `kmpFind`, `matchesJobTemplate`, the function source text in the new file equals the one in `git show 610323a99b:plugin/bin/lib/verify/ci-source.js` (write a scratch node script with the Write tool under the session scratchpad; compare by `Function.prototype.toString` of the base module loaded from a temp copy, or by slicing text from `function name(` to the matching closing line). Expected: 3/3 identical.
  Run: `git grep -n -E 'matchesJobTemplate|templateParts|kmpFind' -- plugin docs` — every hit is the new module, ci-source.js's call at the `listed.find` line, ci-source-jobs.js's require + call, and docs lines you updated.

- [ ] **Step 5: Commit**
  `git add` the nine files by path; `git commit -m "Move matchesJobTemplate to lib/ci-job-template.js — one shared matcher for verify, init and pr-checks; refs #6659"`

### Task 2: Template supersession in `lib/pr-checks/classify.js`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/pr-checks/classify.js` (header comment: one bullet for #6659; `heldChecks`; new `supersededTemplateRows`; `module.exports`)
- Test: `tests/bin-lib/pr-checks/classify.test.js` (append tests after the existing #3467 block, ~line 250)
- Modify: `tests/merge-watch-ready-run.test.js:69` (sandbox also copies `plugin/bin/lib/ci-job-template.js` to `{dir}/bin/lib/ci-job-template.js`, since classify.js now requires `../ci-job-template` — keeps this task's commit green)
- Modify: `docs/plugin-structure.md` line 83 (append one clause: `supersededTemplateRows` (#6659) — a held row named by an unexpanded `${{ … }}` template is dropped from held/pending when a strictly newer row's name is an expansion of it)

**Interfaces:**
- Consumes: `matchesJobTemplate` from `require('../ci-job-template')` (Task 1).
- Produces: `supersededTemplateRows(rows: Array<object>): Set<string>` exported from classify.js. Each row needs `name` (string); its ordering key is `row.key` when that is an array `[time, id]`, else derived exactly as `heldChecks` does today (time = first present of `startedAt`, `run_started_at`, `createdAt`, `created_at` via `Date.parse`, NaN → `-Infinity`; id = `databaseId ?? id` if finite, else `-Infinity`); its workflow is `row.workflow` when a string, else `row.workflowName` when a string, else none. Returns the set of names N such that N includes `'${{'`, and some row R with `R.name !== N`, `!R.name.includes('${{')`, `matchesJobTemplate(N, R.name)`, not both rows naming different non-empty workflows, and `key(R)` strictly greater (lexicographic on [time, id]) than the max key of N's group. Rows with a non-string or empty name are ignored. Non-array input → empty Set.

- [ ] **Step 1: Write the failing tests** in classify.test.js (import `supersededTemplateRows` in the line-4 destructure). Fixtures: `const TPL = 'Test (${{ matrix.package }}, shard ${{ matrix.shard }}/${{ matrix.total }})';` `const EXP = ['Test (packages/core, shard 1/3)', 'Test (packages/core, shard 2/3)', 'Test (packages/core, shard 3/3)'];` `const at = (r, startedAt) => ({ ...r, startedAt });` with `T1`/`T2` from the existing block. Tests (rollup-shaped rows via the existing `run(...)` helper):
  - `'AC1.1: a CANCELLED template row superseded by newer expanded SUCCESS rows reads green'` — rollup `[at(run(TPL,'COMPLETED','CANCELLED'),T1), ...EXP.map((n)=>at(run(n,'COMPLETED','SUCCESS'),T2))]` → `state 'green'`, `'held' in r === false`.
  - `'AC1.2: … and pending is empty'` — same input via classifyRollup with `headRuns: []`: `assert.deepEqual(r.pending ?? [], [])` (green results carry `pending: []`).
  - Every test below that pins behaviour which must not change (AC2.1, AC3.1, AC4.1, AC4.2) also asserts a **superseding control** in the same test body — the AC1.1 rollup (template CANCELLED T1, expansions SUCCESS T2) reads `'green'` — so reverting the supersession change turns the control half red and the test fails (AC8.1 as written: "Each new test fails when its production change is reverted").
  - `'AC2.1: expanded rows started before the template row leave it held'` — template at T2, expansions at T1 → `state 'pending'`, `r.held.map(h=>h.name)` deepEquals `[TPL]`, `r.pending` deepEquals `[TPL]`; plus the superseding control.
  - `'AC3.1: newer rows with a different literal prefix do not supersede'` — expansions renamed `'Lint (packages/core, shard 1/3)'` etc. at T2 → `'pending'`, held `[TPL]`; plus the superseding control.
  - `'AC4.1: a non-template CANCELLED row is held as before'` — rollup `[at(run('test','COMPLETED','CANCELLED'),T1), at(run('test-2','COMPLETED','SUCCESS'),T2)]` → `'pending'`, held names `['test']`; plus the superseding control.
  - `'AC4.2: the tie-at-max fail-closed rule is unchanged'` — `bothOrders(hr('test','completed','success'), hr('test','completed','cancelled'))` → `['pending','pending']` (re-asserts the existing rule beside the new pass); plus the superseding control.
  - `'AC5.1: a newer expanded FAILURE row is red'` — template CANCELLED T1 + one expansion FAILURE T2 → `'red'`, failing names `[EXP[0]]`.
  - Review Focus tests: `'zero-time template row is superseded by a dated expansion'` (template `startedAt: '0001-01-01T00:00:00Z'`, expansions T2 → green); `'identical template name in a newer row does not supersede'` (CANCELLED T1 + SUCCESS T2 both named TPL → the group's newest is SUCCESS → green; and a CANCELLED TPL at T2 + a CANCELLED other-template `'Test (${{ matrix.package }})'`… use instead: `supersededTemplateRows([{name: TPL, startedAt: T1}, {name: TPL, startedAt: T2}])` → empty Set); `'a newer template-named row does not supersede'` (`supersededTemplateRows([{name:'Test (${{ a }})',startedAt:T1},{name:TPL,startedAt:T2}])` → empty Set); `'rows naming different workflows never supersede'` (gh-pr-checks shape `{name, state, startedAt, workflow}`: TPL CANCELLED T1 workflow 'ci', EXP SUCCESS T2 workflow 'other' → Set empty; same with workflow 'ci' on both → Set `{TPL}`; one side without workflow → Set `{TPL}`); `'an undated expanded row does not supersede'` (expansion without startedAt → Set empty).
  - `'supersededTemplateRows reads gh pr checks rows'` — `[{name: TPL, state: 'CANCELLED', startedAt: T1, workflow: 'ci'}, ...EXP.map((name)=>({name, state:'SUCCESS', startedAt:T2, workflow:'ci'}))]` → `[...set]` deepEquals `[TPL]`; non-array input → size 0.

- [ ] **Step 2: Run to verify failure**
  Run: `node --test tests/bin-lib/pr-checks/classify.test.js`
  Expected: FAIL — `supersededTemplateRows is not a function` and AC1.1 state `'pending'` ≠ `'green'`. (AC2.1/AC3.1/AC4.x pass already — they pin today's behavior that must not change.)

- [ ] **Step 3: Implement** — extract the existing key computation in `heldChecks` into a local `orderKey(raw)` (same rules, used by both); add `supersededTemplateRows` per the Interfaces contract; in `heldChecks`, while grouping, also push `{ name: row.name, key, workflow }` into a flat list (`workflow` from `raw.workflowName ?? raw.workflow` when a string), compute `const superseded = supersededTemplateRows(flat)` after grouping, and skip any group whose name is in `superseded` when choosing held rows. `classifyRollup` needs no change (held feeds pending). Add `supersededTemplateRows` to `module.exports`. Header comment: one bullet `- `supersededTemplateRows` (#6659): …` under the `held` bullet.

- [ ] **Step 4: Run to verify pass**
  Run: `node --test tests/bin-lib/pr-checks/classify.test.js tests/pr-check-gate-conformance.test.js tests/merge-watch-ready-run.test.js`
  Expected: all PASS (the sandbox copy above keeps merge-watch-ready-run.test.js green).

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/pr-checks/classify.js tests/bin-lib/pr-checks/classify.test.js tests/merge-watch-ready-run.test.js docs/plugin-structure.md`; `git commit -m "Supersede held template-named check rows in classify.js — a newer expansion of a cancelled matrix template no longer holds the gate; refs #6659"`

### Task 3: Merge gate held read + prose twins

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/skills/_shared/pr-first-merge.md` line 159 (held bullet: append one sentence), line 192 (`--json name,state` → `--json name,state,startedAt,workflow`), line 200 (same field list), line 201 (inline `node -e`)
- Modify: `plugin/skills/_shared/pr-first-merge-appendix.md:91` (last sentence's `--json name,state` → `--json name,state,startedAt,workflow`, plus "and drops held template rows `supersededTemplateRows` marks superseded")
- Modify: `plugin/skills/_shared/pr-check-gate.md` Classification authority paragraph (lines 11-25): one sentence on held + supersession
- Test: `tests/pr-check-gate-conformance.test.js` (new twin test)
- Test: `tests/merge-watch-ready-run.test.js` (line 234's `'--json name,state'` locator still matches the new line — leave it; new AC6 tests)
- Modify: `tests/session-tmp-root-migration.test.js:194` (regex `--json name,state >` → `--json name,state,startedAt,workflow >`)
- Read, no change: `plugin/bin/lib/learned-skills/drain.js`
- Read, no change: `plugin/bin/lib/release-preflight/pack.js`
- Test: `tests/display-ci-readers-conformance.test.js` (run in Step 4, no edit expected)
- Test: `tests/merge-verification-gate-conformance.test.js` (run in Step 4, no edit expected)
- Why no change: drain.js:99 and pack.js:389 read `HELD_CONCLUSIONS` per row for their own display/drain verdicts, not the PR-check gate or merge gate the spec scopes (Deliverables 2-3); `tests/display-ci-readers-conformance.test.js:243` pins the HELD set, which is unchanged; `tests/merge-verification-gate-conformance.test.js:131,154` pin the RC=1 bullet and the held line's `(held; code twin `HELD_CONCLUSIONS`)` text — both kept; run it in Step 4.

**Byte budget (blocking).** `pr-first-merge.md` is composed into the `merge` bundle with `pr-checklist-refresh.md` (`plugin/bin/lib/compose-context/phases.js:35`), already at 52,456 of the 52,500-byte rail at base — 44 B headroom. The exact edits in Step 3 were measured against base: held sentence +161, lines 189-192 rewrite −92, line 199 comment drop −102, line 200 field list +19, line 201 +40 → net **+26 B** (bundle ≈ 52,482). Use the Step 3 text verbatim; any wording change must keep the net ≤ +40 B. Measure with the worktree's own `node plugin/bin/plan-audit.js docs/superpowers/plans/2026-12-07-pr-checks-template-supersession.md --repo-root .` — every `headroom.composed[]` entry for step `merge` must have `max` ≤ 52500 — and `node --test tests/bin-lib/skill-audit/context-cost.test.js` must pass. If it is still over: STOP and report BLOCKED with the measured bytes; never cut the held sentence or the code-twin name to fit.

**Interfaces:**
- Consumes: `supersededTemplateRows`, `FAILING_CONCLUSIONS`, `HELD_CONCLUSIONS` from classify.js (Task 2).

- Proof(public-contract): the merge gate's held read changes only by additive `--json` fields (`startedAt,workflow`) and by excluding superseded template rows from the HELD check; FAILING_CONCLUSIONS still reads every row, so red never weakens — pinned by Task 3's extract-and-run tests (AC6.1 prints the incoming RC, AC6.2 prints 8) and Task 2's AC5.1 red-wins test.

Verbatim command run once (read-only, 2026-12-07): `gh pr checks 6772 --json name,state,startedAt,workflow` → `[{"name":"test","startedAt":"2026-12-06T23:06:49Z","state":"SUCCESS","workflow":"test"},{"name":"shard 1/4",…,"workflow":"test"},…]` — all four fields exist; `state` is the uppercase conclusion.

- [ ] **Step 1: Write the failing tests.**
  - merge-watch-ready-run.test.js (sandbox already copies ci-job-template.js from Task 2): add a helper `heldReadLine(fence)` returning the single fence line containing `HELD_CONCLUSIONS` (assert exactly one), and run it as `RC=0\n{substituted line}\necho "RC=$RC"` under each present shell with `{pr-checks-json-path}` written from a fixture. Tests:
    - `'AC6.1: the held re-read keeps the incoming RC when a cancelled template row was superseded by newer expansions'` — fixture gh rows `[{name: TPL, state:'CANCELLED', startedAt:T1, workflow:'ci'}, ...EXP at T2 SUCCESS workflow 'ci']` → `RC=0`.
    - `'AC6.2: the held re-read prints 8 when the expansions are older than the cancelled template row'` → `RC=8`; the same test also runs the AC6.1 fixture as a control and asserts `RC=0`, so reverting the gate change fails it.
    - `'AC6.3: a failing row still prints 1'` — add an EXP row `state:'FAILURE'` at T2 → `RC=1`.
  - pr-check-gate-conformance.test.js: `'AC4 twin: both gate prose files state template supersession and name its code twin'` — the held bullet (`heldLine(MERGE)`) includes `supersededTemplateRows`, `strictly newer` and `expands a held`; pr-check-gate.md's text includes `supersededTemplateRows` and `strictly newer`; `typeof supersededTemplateRows === 'function'` from classify; go-red control: the held line with `supersededTemplateRows` removed fails the includes. Also `'the merge-gate held re-read requests startedAt and calls supersededTemplateRows'` — the bounded-watch fence's `--json` line includes `name,state,startedAt,workflow` and the `HELD_CONCLUSIONS` line includes `supersededTemplateRows(`.

- [ ] **Step 2: Run to verify failure**
  Run: `node --test tests/merge-watch-ready-run.test.js tests/pr-check-gate-conformance.test.js tests/session-tmp-root-migration.test.js`
  Expected: AC6.1 FAIL (RC=8), conformance twin tests FAIL, session-tmp test FAIL after you change its regex (do that edit in this step).

- [ ] **Step 3: Edit the prose.**
  - Line 201 becomes exactly:
```
    RC=$(node -e "const c=require(process.argv[2]),r=require(process.argv[1]),u=c.supersededTemplateRows(r);console.log(r.some((x)=>c.FAILING_CONCLUSIONS.includes(x.state))?'1':r.some((x)=>!u.has(x.name)&&c.HELD_CONCLUSIONS.includes(x.state))?'8':process.argv[3])" -- "{pr-checks-json-path}" "${CLAUDE_PLUGIN_ROOT}/bin/lib/pr-checks/classify.js" "$RC") || { RC=2; break; }
```
  - Line 199: drop the trailing comment, leaving `  if [ "$RC" -le 1 ]; then`.
  - Line 200: field list `--json name,state,startedAt,workflow`.
  - Lines 189-192 (from `` `gh pr checks` and key on its exit code `` through `(appendix Signatures (g)):`) become exactly these three lines (line 188 still ends `Poll`):
```
`gh pr checks` and key on its exit code (Task 0): `0` all green, `8` a check still pending, `1` a check
failed (the Red path, at any minute). On `0`/`1` (gh's `CANCELLED`/`ACTION_REQUIRED` codes) the loop
re-reads the `--json` rows: `FAILING_CONCLUSIONS` → `1`, `HELD_CONCLUSIONS` → `8` (appendix Signatures (g)):
```
  - Held bullet (line 159) — append after the existing sentence (one space, then this text, on the same line), keeping the existing text unchanged:
```
A strictly newer entry whose name expands a held `${{ … }}` template entry supersedes it (same workflow if both name one; code twin `supersededTemplateRows`).
```
  - pr-check-gate.md Classification authority paragraph: add after the StatusContext normalization sentence (wrap at the paragraph's ~100-column width):
```
A held check (newest run cancelled, action_required or stale) reads pending, except one named by an unexpanded `${{ … }}` matrix template once a strictly newer check's name expands it — the merge gate's same rule, code twin `supersededTemplateRows`.
```
  - Appendix (g) last sentence per Files.

- [ ] **Step 4: Run to verify pass**
  Run: `node --test tests/merge-watch-ready-run.test.js tests/pr-check-gate-conformance.test.js tests/session-tmp-root-migration.test.js tests/merge-verification-gate-conformance.test.js tests/bin-lib/pr-checks/classify.test.js tests/bin-lib/skill-audit/context-cost.test.js tests/display-ci-readers-conformance.test.js`
  Expected: PASS. Byte check per the Byte budget paragraph above (composed `merge` max ≤ 52500).

- [ ] **Step 5: Commit** — the six files by path; `git commit -m "Read held merge-gate checks through supersededTemplateRows — gh pr checks now requests startedAt and workflow; prose twins in pr-first-merge and pr-check-gate; refs #6659"`

## Spec coverage map

| Spec item | Task |
|---|---|
| Deliverable 1, AC7.1, AC7.2 | Task 1 |
| Deliverable 2, AC1.1, AC1.2, AC2.1, AC3.1, AC4.1, AC4.2, AC5.1 | Task 2 |
| Deliverable 3, Deliverable 4, AC6.1, AC6.2 | Task 3 |
| AC8.1 (each new test fails when its production change is reverted) | Each task's Step 2 red run against the unchanged production code — behaviour-preserving tests (AC2.1, AC3.1, AC4.1, AC4.2, AC6.2) carry a superseding control so they go red too; the controller logs one AC evidence entry |
