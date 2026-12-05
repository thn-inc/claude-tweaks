# Test Core-Seconds Budget Line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a fourth efficiency-budget metric, `test-core-seconds`, checked against a new repository-wide policy key `run-test-core-seconds-ceiling` (default 0 = off), flagged through the existing breach path and never blocking.

**Architecture:** `plugin/bin/lib/timing/budget.js`'s `METRICS` table gains a row that carries its own policy key (a row-level `policyKey`) instead of the `${profile}-run-${measure}-ceiling` shape; `evaluateBudgets`, `formatBudgetLine`, the staging path and the proposal text stay one code path. `policy.js`'s `readEfficiencyCeilings` returns a fourth field, `testCoreSeconds`, from the unprefixed key.

**Tech Stack:** Node 18+, `node --test`, plugin markdown contracts.

**Spec:** the record body for #6637 (`specify-plan-body-6637.md`); the order's rules are in `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, "The report, the totals and the budget".

## Global Constraints

- Key: `run-test-core-seconds-ceiling`, integer, `min: 0`, default `0` (no ceiling), tier `advanced`, category `housekeeping`.
- Metric: `test-core-seconds`, value = `totals.testCoreSeconds` as written, no rounding or rescaling of its own (#6631 defines the total: one decimal already).
- The line flags; it never stops a run. `phase-timing.js --check-budgets` exits 0 in every derivable case; add no gate.
- The same ceiling applies under `fast-lane` and `standard`.
- The proposal text names `run-test-core-seconds-ceiling` exactly, never a profile-prefixed key.
- Governing project skill `policy-key-addition`, quoted verbatim where it binds this plan:
  - "The core tier has an enforced cap of 12 (`tests/policy-schema-metadata.test.js`) and sits at it, so a new key is `advanced` unless it replaces a core one."
  - "`tests/policy-schema.test.js` pins `POLICY_KEYS.length`. Bump it in the same commit, and rewrite the `Last bump: {old} -> {new}, #{record}` line directly above the assertion ... The assertion beneath it, `new Set(POLICY_KEYS.map((k) => k.key)).size`, pins the unique-key count and takes the same bump".
  - "Every key needs a table row there that starts `` | `{key}` | `` ... and its summary must not be copied verbatim from the row's `summary`".
  - "Every new key gets this decision, even when the answer is neither flag. A key whose every consumer reads `policy.yml` directly, never through `resolve-policy.js --run`, is `policyOnly`".
  - "A `policyOnly` key is also named in the `policyOnly` bullet of `_shared/policy-schema-coverage.md`'s 'Canonical read path carve-outs'" and "in the step 3 Red flags list of `docs/journeys/resolve-a-policy-key.md`".
  - "A key that lands before its consumer opens its `summary` with `Not yet used. `" applies only if the consumer is a later PR; here the consumer (`budget.js`) lands in this PR, so no marker.
- Commit style: `{Verb} {what} — {detail}`; end commit messages with `Claude-Session: https://claude.ai/code/session_017vXcAenkz5rqm9FyUdspEh`.

## Premise probes (done at planning, against the checkout)

- No Gotchas bullet carried the "ASSUMPTION — verify at build:" prefix.
- `testCoreSeconds` does not exist in this checkout (`git grep testCoreSeconds -- plugin tests` finds nothing): #6631 produces it. This plan builds the reader against a `totals` object; tests hand `evaluateBudgets` a `totals.testCoreSeconds` directly. #6635 is a release-ordering constraint only (the key defaults to 0, so shipping early flags nothing); it does not gate the build. #6631 is a blocker of this part: Task 2 (its AC6.1 CLI test needs the real producer) cannot be built until #6631 is on the base, and until it ships every real run reads `unmeasured` for a nonzero ceiling.
- Sole-site proof, `git grep -n -e 'policyKey(' -e 'ceilingKey' -e 'METRICS' -- plugin tests`: the only budget consumers are `budget.js` lines 42-45 (the table), 52-53 (`evaluateBudgets`), 71 (`policyKey`), 97 and 110 (`budgetProposal`'s two uses). The other `METRICS` hits are `ci-audit/validate-finding.js` and its tests, an unrelated constant. `readEfficiencyCeilings` has one production caller, `budget.js:262`.
- Precedence settled: `evaluateBudgets` tests `ceiling === 0` before `!measured`, so a ceiling of 0 reads `disabled` even with `testCoreSeconds` absent; nothing is staged and no unmeasured SKIP line is logged (`checkBudgets` filters on status `unmeasured`).
- Malformed settled: `readEfficiencyCeilings` goes through `resolveValue`, so an absent, blank, non-integer or negative value resolves to the default `0` (existing test `#4029: readEfficiencyCeilings resolves defaults ...` shows `abc` falling back).
- Rail: `plugin/skills/_shared/policy-schema.md` is 52,417 B against `RAIL_BYTES` 52,500: 83 B headroom. The Efficiency budgets table there is key-only rows (`| \`key\` |`), so the new row costs 37 B and fits; write nothing longer there.
- Existing pins that the fourth metric changes and the spec's Key Files omit: `tests/bin-lib/timing/cli.test.js` lines 735, 781 and 783 (the exact budget line and the checks map). Pins on `evaluateBudgets`' result shape in `tests/bin-lib/timing/golden.test.js` (line 128) only compare two runs to each other and need no edit.

## Review Focus

- Ceiling 0 with `testCoreSeconds` absent: `disabled`, nothing staged, no SKIP line (Task 2 test).
- Malformed key (`-1`, `abc`, `1.5`): resolves 0, so the line reads `disabled` (Task 1 test).
- A value exactly equal to the ceiling is `ok`, one over is `breach` (Task 2 test).
- Existing three-key `ceilings` objects (tests, any caller) that omit `testCoreSeconds`: the row must not misreport; Task 2 fixtures add `testCoreSeconds: 0`.
- Both profiles read the same unprefixed key (Task 1 test).

---

### Task 1: Policy key and reader

**Files:**
- Modify: `plugin/bin/lib/policy-schema.js` (new row after `standard-run-verify-minutes-ceiling`, ~line 336; extend the #4029 comment above the six rows)
- Modify: `plugin/bin/lib/policy.js:176-189` (`readEfficiencyCeilings` and its comment)
- Modify: `tests/policy-schema.test.js:46-47` (count and `Last bump` line)
- Modify: `tests/policy.test.js:242-262` (ceilings objects)
- Modify: `plugin/skills/_shared/policy-schema-coverage.md` (the `policyOnly` bullet in "Canonical read path carve-outs")
- Modify: `docs/journeys/resolve-a-policy-key.md` (step 3 Red flags list)

**Interfaces:**
- Produces: policy key `run-test-core-seconds-ceiling` (integer, default 0, `policyOnly: true`); `readEfficiencyCeilings(repoRoot, profile)` returns `{ roundTrips, procedureKb, verifyMinutes, testCoreSeconds }` where `testCoreSeconds` is the same value for both profiles.

Who may set it: `readEfficiencyCeilings` reads `policy.yml` through `parsePolicy` and never a run config, so the key is `policyOnly: true` (the sibling six are not; decide from this key's own route). Say so in the comment above the row. The factory layer is not read by this consumer, same as the siblings; leave it out of `FACTORY_REFUSED_KEYS`.

- [ ] **Step 1: Write the failing tests**
  - In `tests/policy.test.js` change the four existing `deepStrictEqual` expectations to carry `testCoreSeconds: 0`. Add `test('AC7.1: an unset run-test-core-seconds-ceiling reads 0, and a malformed value reads 0 too', ...)`: `tmpRepo()` with no policy gives `readEfficiencyCeilings(repo, p).testCoreSeconds === 0` for both profiles, and policy lines `run-test-core-seconds-ceiling: -1`, `: abc`, `: 1.5` each give 0.
  - Add `test('AC5.1: one run-test-core-seconds-ceiling applies under fast-lane and standard', ...)`: policy `run-test-core-seconds-ceiling: 300` gives 300 for `'fast-lane'` and for `'standard'`; a profile-prefixed `fast-lane-run-test-core-seconds-ceiling: 9` in the same file changes neither.
  - Add an assertion that the registered row is `policyOnly: true`, `tier: 'advanced'`, `default: 0` (look up in `POLICY_KEYS`).
  - In `tests/policy-schema.test.js` set both counts to 128 and the comment to `// Last bump: 127 -> 128, #6637`. If "Test-health sweep" has merged first, recompute from the merged list (count the merged list, never sum deltas).
- [ ] **Step 2: Run to verify red.** Run: `node --test tests/policy.test.js tests/policy-schema.test.js` (redirect output to a file). Expected: the new and edited tests FAIL.
- [ ] **Step 3: Implement.** Add the `POLICY_KEYS` row: `key: 'run-test-core-seconds-ceiling', type: 'integer', min: 0, default: 0, policyOnly: true, category: 'housekeeping', tier: 'advanced'`, `summary` of at most 140 chars that does not contain the key (for example "Sets how many CPU core-seconds of test runs one run may use before it is flagged as over budget; 0 turns the check off."). In `readEfficiencyCeilings` return `testCoreSeconds: resolveValue('run-test-core-seconds-ceiling', policy['run-test-core-seconds-ceiling'])`, outside the profile-prefixed `read` helper, and update the two comments (it is no longer "three keys for one profile"). Add the key to the two `policyOnly` lists named above, each with `#6637`.
- [ ] **Step 4: Run to verify green.** Run: `node --test tests/policy.test.js tests/policy-schema.test.js tests/policy-schema-metadata.test.js tests/policy-key-naming.test.js`. Expected: PASS. `policy-key-naming` fails until Task 3's `policy-schema.md` row lands; do Task 3 Step 1 now if it is red, so each commit is green.
- [ ] **Step 5: Commit** `Add run-test-core-seconds-ceiling — policy key and reader`.

### Task 2: The `test-core-seconds` metric

**Files:**
- Modify: `plugin/bin/lib/timing/budget.js` (`METRICS` row, `policyKey`, header comment)
- Modify: `tests/bin-lib/timing/budget.test.js` (`CEILINGS`, metric list, line strings, new tests)
- Modify: `tests/bin-lib/timing/cli.test.js` (lines 735, 781, 783: budget line and checks map)

**Interfaces:**
- Consumes: `readEfficiencyCeilings(...).testCoreSeconds` (Task 1); `totals.testCoreSeconds` (#6631).
- Produces: `METRICS` rows may carry `policyKey: () => string`, which wins over `${profile}-run-${policyMeasure}-ceiling`. New row appended last: `{ metric: 'test-core-seconds', ceilingKey: 'testCoreSeconds', policyKey: () => 'run-test-core-seconds-ceiling', read: (t) => t.testCoreSeconds }`. Module-level `policyKey(profile, metric)` becomes: the row's own `policyKey()` when present, else the existing template. No second code path beside `evaluateBudgets`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/timing/budget.test.js`. Add `testCoreSeconds: 0` to `CEILINGS` and extend existing assertions to four metrics (`['round-trips','procedure-kb','verify-minutes','test-core-seconds']`, the `off` case's four `disabled`, the two `formatBudgetLine` strings gain ` · test-core-seconds —/0 disabled` or the measured form). New tests, named with their clause ids:
  - `AC1.1: ceiling 0 reads disabled and stages nothing, for any testCoreSeconds`: `evaluateBudgets` with `testCoreSeconds: 412.6` and ceiling 0 gives status `disabled`; with `checkBudgets` over a scratch run dir (copy the pattern of the existing `checkBudgets` tests near line 150-190) no `staged/` file exists. Also the absent-field case: ceiling 0, no `testCoreSeconds` in totals gives `disabled` and `decisions.md` has no `unmeasured` SKIP line mentioning test-core-seconds.
  - `AC2.1: 412.6 against 300 is a breach with both numbers, and the proposal names the unprefixed key`: check `{ metric: 'test-core-seconds', value: 412.6, ceiling: 300, status: 'breach' }`, the line contains `test-core-seconds 412.6/300 BREACH`, and `budgetProposal` text includes `` `run-test-core-seconds-ceiling` `` and does not match `/(fast-lane|standard)-run-test-core/`. Run it for `profile: 'fast-lane'` and `'standard'` (also covers `AC5.1` at the budget level).
  - `AC3.1: 120 against 300 reads ok`.
  - `AC4.1: a totals object with no testCoreSeconds reads unmeasured at a nonzero ceiling, never ok`.
  - `AC8.1: the metric value equals totals.testCoreSeconds of a fixture timing.json with no rounding`: read `tests/fixtures` JSON or write a scratch `timing.json` whose `totals.testCoreSeconds` is `412.6`, `JSON.parse` it, pass `.totals` to `evaluateBudgets`, assert `value === totals.testCoreSeconds` (`strictEqual`); repeat with `0.1` and `1234.5`.
  - `edge: a value equal to the ceiling is ok, one over is a breach`.
  - `invariant: every METRICS row's proposal key resolves to a registered policy key`: breach every metric (value above a ceiling of 1) in a `budgetProposal`, extract each backticked `*-ceiling` key from the text, and assert each is in `POLICY_KEYS` (this is the guard that a row-level key cannot name a key that does not exist; mutation: change the new row's key string and see red).
  In `tests/bin-lib/timing/cli.test.js` update line 735's regexp to end `· verify-minutes 2\/\d+ ok · test-core-seconds —\/0 disabled$`, line 781's expected map to add `'test-core-seconds': 'disabled'`, and line 783 likewise. Add `AC6.1: a test-core-seconds breach leaves the exit code unchanged`: always drive the real `phase-timing.js --check-budgets` CLI twice with `budgetTree(...)` over the same events fixture whose totals yield `testCoreSeconds` above 1 (take the fixture shape from `plugin/bin/lib/test-cost/totals.js` and its tests): once with `policy: 'run-test-core-seconds-ceiling: 1\n'` (breaching) and once with the ceiling at 0 (zero ceiling, `disabled`), and assert the two exit codes are equal (`strictEqual(breachStatus, zeroStatus)`) and both 0. There is no fallback branch: #6631 is a blocker of this part, so building Task 2 requires #6631 on the base; if `plugin/bin/lib/test-cost/totals.js` is absent from the base, stop and report NEEDS_CONTEXT rather than stub a producer. Never invent a producer.
- [ ] **Step 2: Run to verify red.** Run: `node --test tests/bin-lib/timing/budget.test.js tests/bin-lib/timing/cli.test.js tests/bin-lib/timing/golden.test.js`. Expected: new and edited tests FAIL; golden stays green.
- [ ] **Step 3: Implement** the `METRICS` row and `policyKey` change as specified in Interfaces; update the header comment's "per-ceremony-profile ceilings" sentence to say one row is repository-wide. Do not touch `evaluateBudgets`, `formatBudgetLine`, `checkBudgets` or the staging path: they already iterate `METRICS`.
- [ ] **Step 4: Run to verify green.** Run the same three files, then `node --test tests/bin-lib/timing/` . Expected: PASS. Revert-check: temporarily change the new row's `policyKey` string and confirm the invariant test goes red, then restore.
- [ ] **Step 5: Commit** `Add test-core-seconds budget metric — row-level policy key beside verify-minutes`.

### Task 3: Docs and journey

**Files:**
- Modify: `plugin/skills/_shared/policy-schema.md` (Efficiency budgets key table, ~line 206-215)
- Modify: `plugin/skills/_shared/policy-schema-efficiency-budgets.md` (intro and full table)
- Modify: `docs/journeys/see-where-a-runs-turns-went-and-catch-budget-regressions-4029.md` (steps 3 and the ceiling-setting step, ~lines 54 and 68-70)

- [ ] **Step 1: Add the index row** `| \`run-test-core-seconds-ceiling\` |` after `standard-run-verify-minutes-ceiling` in `policy-schema.md`. Measure first: `wc -c plugin/skills/_shared/policy-schema.md` must stay at or under `RAIL_BYTES` (52,500); the row adds 37 B to 52,417. If another part's row has used the headroom, move a section out per `shared-contract-extraction` before adding it.
- [ ] **Step 2: Add the full table row** to `policy-schema-efficiency-budgets.md`: key, `policy.yml`, `bin/phase-timing.js --check-budgets`, default `0`, and a meaning that is not the schema summary verbatim. State what the resolver returns: unset reads `0` (check off); a set integer at or above 0 is used as written, one value for both profiles; a blank, non-integer or negative value reads `0`; `0` disables the line, and it reads `disabled` even for a run with no `testCoreSeconds`. Edit the intro: the six keys are per profile, this seventh is repository-wide, and `readEfficiencyCeilings` returns it as `testCoreSeconds`. Do not add a "Where the defaults come from" derivation: the default is "off until a baseline readout suggests a value".
- [ ] **Step 3: Journey.** Update the budget-line example in step 3 to include `· test-core-seconds {v}/{c} {status}`, and the ceiling-setting step to name `run-test-core-seconds-ceiling` as the one unprefixed key and its off default. Behavior-change sweep (the old rule's phrases, not identifiers): `git grep -n -i -e 'six' -e 'per-profile' -e 'three metrics' -e 'every metric' -- plugin/skills/_shared/policy-schema-efficiency-budgets.md plugin/skills/_shared/policy-schema.md docs/journeys plugin/skills/wrap-up` and fix or classify each hit as no-change in the commit message.
- [ ] **Step 4: Run** `node --test tests/policy-key-naming.test.js tests/policy-schema-metadata.test.js tests/skill-size-single-source.test.js` and then the full suite once, centrally (`npm test -- --full > {scratch}/full.txt 2>&1`), per the repo rule that markdown edits are pinned by conformance tests. Expected: PASS (failure counts that vary run to run on identical code are machine load; re-run the single file).
- [ ] **Step 5: Commit** `Document run-test-core-seconds-ceiling — budget tables and journey`.

## Self-review notes

- Spec coverage: AC1-AC8 map to `AC1.1`-`AC8.1` test names (Tasks 1 and 2); deliverables 1-4 to Tasks 1-3. The Red-team items are settled in "Premise probes" and Review Focus.
- Waived tests/bin-lib/timing/golden.test.js: Task 2 Step 2 runs it to confirm it stays green; it only compares two runs and needs no edit.
- AC6.1 is covered at the CLI level only: Task 2 requires #6631 on the base and has no not-merged branch.
- Ordering: if "Test-health sweep" lands first, only the key count in `tests/policy-schema.test.js` and the `policy-schema.md` headroom need re-deriving.
