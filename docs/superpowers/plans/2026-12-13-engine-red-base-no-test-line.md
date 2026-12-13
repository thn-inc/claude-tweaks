# Engine red base that names no failing test — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A base that fails without naming a failing test enters the failing state with one `NO_TEST_LINE` entry and a valid waiting event, and an engine folder already holding `{failure: 'tests', tests: []}` starts again without a hand edit.

**Architecture:** One small helper in `base-state.js` turns an empty failing list into `[NO_TEST_LINE]`. `runBaseAt` already does this inline; `testPhase`'s fresh red path (`run-item.js:755`) now calls the same helper. On the read side, `load()` in `base-state.js` is the one place every reader of `bases.json` passes through (`readBases`, `failingOf`, `update`, `syncWaits`; `status.js:294` reads through `readBases`). It reads a saved `failure: 'tests'` entry whose `tests` is empty or not an array as `[NO_TEST_LINE]`, and the next `update()` writes the corrected entry back.

**Tech Stack:** Node 18+ CommonJS, `node:test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-13T093048-spec-7101/work/7101-spec.md` (record #7101)

Scope keywords: NO_TEST_LINE

Waived AC3.1: proven by Task 2 Step 5's undo-and-rerun of each fix, with its red output kept as run-dir evidence; a committed test cannot revert its own fix.

## Global Constraints

- `NO_TEST_LINE` keeps its exact text: `'not ok - the test command failed and named no failing test'` (`base-state.js:195`).
- A `failure: 'install'` entry keeps `tests: []`. Install failures carry no tests, and `shapes.js` requires `failingTests: 0` for them (`failure install requires failingTests 0`). `status.test.js:1416` and `:1432` and `base-state.test.js:62` pin that shape.
- Governing skill `engine-output-path-scrubbing` (quoted): "a library function whose result field can reach both an event and a printed line returns it unscrubbed, and each consumer scrubs for its own audience." `NO_TEST_LINE` holds no path, so the substitution passes no scrubber. Keep it that way: never scrub the constant, and never substitute after a scrub step that would see it.
- Other project skills that name these files (`engine-replay-harness`, `engine-crash-and-signal-tests`, `headless-worker-launch`, `lib-module-split`) cover the Build and Review steps, worker launch, crash tests and module splits. This change touches none of those, so none of their rules apply.
- Project maturity is `established`: Task 1's test for an untouched install entry is the characterization test of existing behaviour.
- Scope and edit discipline: touch only what the task requires; a pre-existing bug you notice is a follow-up to report, not a fix to fold in.

## Review Focus

1. A saved `failure: 'install'` entry with `tests: []` must not gain `NO_TEST_LINE`: the event would then carry `failingTests: 1` on an install failure, which shapes.js rejects. Pinned in Task 1.
2. A saved `failure: 'tests'` entry whose `tests` field is missing or not an array (a hand-edited file) must read as `[NO_TEST_LINE]`, not crash `failingCount`. Pinned in Task 1.
3. Once the item path has saved `[NO_TEST_LINE]`, the next loop cycle's `retryFailing` re-runs the base through `runBaseAt`, which also yields `[NO_TEST_LINE]` for the same empty output. That must read as the same verdict, returning `'same'`, so no second judgment and no new waiting event start. Pinned in Task 2, by the retry half of its test.
4. `syncWaits` runs at every `engine run` start (`loop.js:626`, unguarded). After the fix, a second call writes nothing new: it returns `[]` and appends no event. Pinned in Tasks 1 and 2.
5. `load()` is read-only for a blocked file (unparseable, wrong version): the normalization must run only on a state that loaded, never on `emptyState()`, and must never trigger a write by itself. Covered by the existing test "syncWaits changes nothing while bases.json may not be read" (`base-state.test.js`), which must stay green.

---

### Task 1: Read a saved empty failing list as NO_TEST_LINE

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/base-state.js` (`load` at lines 34-55, `runBaseAt` at line 233, `module.exports` at line 442)
- Test: `tests/bin-lib/engine/run-item-failing-base.test.js`

**Interfaces:**
- Produces: `baseState.NO_TEST_LINE` (string, exported) and `baseState.namedTests(lines: string[]) -> string[]`, which returns `lines` when it is a non-empty array and `[NO_TEST_LINE]` otherwise. Task 2 calls `namedTests`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/run-item-failing-base.test.js` (require `events` and `shapes` from `LIB/engine`, and `fs`, beside the existing requires):

```js
test('AC2.1: a bases.json holding {failure: tests, tests: []} loads and syncs without throwing, as one NO_TEST_LINE', (t) => {
  const w = world(t);
  baseState.recordFailing(w.dir, SLUG, { base: 'a'.repeat(40), failure: 'tests', tests: [], changed: 'cannot-tell', lastPassed: null });
  const sync = () => baseState.syncWaits({ dir: w.dir, now: new Date(w.now), account: 'engine-bot' });
  assert.deepStrictEqual(sync(), [SLUG]);
  assert.deepStrictEqual(sync(), []); // the next start writes nothing new
  assert.deepStrictEqual(baseState.failingOf(w.dir, SLUG).tests, [baseState.NO_TEST_LINE]);
  const waits = waitingEvents(w).filter((e) => e.cause === 'base-failed');
  assert.strictEqual(waits.length, 1);
  assert.strictEqual(waits[0].failingTests, 1);
  assert.deepStrictEqual(shapes.validateEvent(waits[0]).errors || [], []);
});

test('a saved tests failure whose tests field is missing reads as one NO_TEST_LINE; an install failure keeps tests []', (t) => {
  const w = world(t);
  baseState.recordFailing(w.dir, SLUG, { base: 'a'.repeat(40), failure: 'tests', changed: 'cannot-tell', lastPassed: null });
  baseState.recordFailing(w.dir, 'acme/other', { base: 'b'.repeat(40), failure: 'install', tests: [], changed: 'cannot-tell', lastPassed: null });
  assert.deepStrictEqual(baseState.failingOf(w.dir, SLUG).tests, [baseState.NO_TEST_LINE]);
  assert.deepStrictEqual(baseState.failingOf(w.dir, 'acme/other').tests, []);
  assert.doesNotThrow(() => baseState.syncWaits({ dir: w.dir, now: new Date(w.now), account: 'engine-bot' }));
});
```

Read `w.now` and `waitingEvents` the way `status.test.js:1380` and `run-item-harness.js` already do. If `world(t)` lacks a field used here, take it from those files; do not add fakes.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "AC2.1|tests field is missing" tests/bin-lib/engine/run-item-failing-base.test.js`
Expected: FAIL. AC2.1 throws from `startWait` (`failure tests requires failingTests of at least 1`), and `baseState.NO_TEST_LINE` is `undefined`.

- [ ] **Step 3: Implement in `plugin/bin/lib/engine/base-state.js`**
  - Move `const NO_TEST_LINE` above `load`, and add `const namedTests = (lines) => (Array.isArray(lines) && lines.length ? lines : [NO_TEST_LINE]);` beside it.
  - In `load`, just before the final `return { state: parsed, blocked: false }`: for each entry in `parsed.repos` whose `failing` is an object with `failure === 'tests'`, set `failing.tests = namedTests(failing.tests)`. This is in memory only and writes nothing; any later `update()` writes the corrected entry back. Add a one-line comment naming #7101.
  - In `runBaseAt`, replace `lines.length ? lines : [NO_TEST_LINE]` with `namedTests(lines)`.
  - Export `NO_TEST_LINE` and `namedTests`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/run-item-failing-base.test.js tests/bin-lib/engine/base-state.test.js tests/bin-lib/engine/status.test.js`
Expected: PASS, every test.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/base-state.js tests/bin-lib/engine/run-item-failing-base.test.js
git commit -m "Read a saved empty failing list as NO_TEST_LINE — an engine hit by #7101 starts again"
```

### Task 2: The fresh red base in testPhase names NO_TEST_LINE

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js:755`
- Test: `tests/bin-lib/engine/run-item-failing-base.test.js`

**Interfaces:**
- Consumes: `baseState.namedTests(lines)` and `baseState.NO_TEST_LINE` from Task 1.

- [ ] **Step 1: Write the failing test** in `tests/bin-lib/engine/run-item-failing-base.test.js` (`failedOut` comes from `./run-item-harness`; `readText` from `../../helpers/read-skill`):

```js
test('AC1.1 AC1.2: a red base whose output names no failing test enters the failing state with one NO_TEST_LINE and a valid waiting event; the engine starts again', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('Error: Cannot find module ./setup\n'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  const saved = JSON.parse(readText(path.join(w.dir, 'bases.json'))).repos[SLUG].failing; // on disk, not through load()
  assert.deepStrictEqual([saved.failure, saved.tests], ['tests', [baseState.NO_TEST_LINE]]);
  const waits = waitingEvents(w).filter((e) => e.cause === 'base-failed');
  assert.strictEqual(waits.length, 1);
  assert.strictEqual(waits[0].failingTests, 1);
  assert.deepStrictEqual(shapes.validateEvent(waits[0]).errors || [], []);
  // the engine's start: syncWaits (loop.js:626) neither throws nor writes again
  assert.deepStrictEqual(baseState.syncWaits({ dir: w.dir, now: new Date(w.now), account: 'engine-bot' }), []);
  // AC1.2 and Review Focus 3: the next cycle re-runs the base, gets the same empty output, and reads it as the same verdict
  const waitsBefore = waitingEvents(w).length;
  w.tick(baseState.BASE_RETRY_MS);
  w.baseQueue.push(failedOut('Error: Cannot find module ./setup\\n'));
  assert.strictEqual(await baseState.retryFailing(ctx, { repo: SLUG, card }), 'same');
  assert.strictEqual(waitingEvents(w).length, waitsBefore);
});
```

`ctx` and `card` for `retryFailing` take the fields `testPhase` builds for its own `ctx` (`run-item.js`, just above the `enterFailing` call: `dir, github, exec, proc, signal, now, scrub, account, runTestCommand, runInstallCommand, openPackages`), taken from the world `w` the way `engine-world.js`'s own run deps are (its lines ~600-645). `card` is the project card the world serves (`cardText()` parsed the way `run-item` admits it). If a field cannot be built from `w`, report it; do not add a fake. The on-disk read is what makes this test fail without Task 2. With Task 1 alone, `load()` already repairs what readers see, but the saved file still holds `[]`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test --test-name-pattern "AC1.1 AC1.2" tests/bin-lib/engine/run-item-failing-base.test.js`
Expected: FAIL on the `saved.tests` assertion: `[]` where `[NO_TEST_LINE]` is expected.

- [ ] **Step 3: Implement** — at `run-item.js:755`, change `let tests = c.all;` to `let tests = baseState.namedTests(c.all);`. The install branch below it still sets `tests = []`, and the cached branch still takes `fresh.tests` from `runBaseAt`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/run-item-failing-base.test.js tests/bin-lib/engine/run-item-base-compare.test.js`
Expected: PASS, every test.

- [ ] **Step 5: Prove each fix discriminates (AC3.1)** — undo each change alone, without committing, and confirm its test goes red:
  - Undo Task 2's line and re-run the AC1.1 test: it fails on `saved.tests`.
  - Undo Task 1's `load` normalization (keep the exports) and re-run the AC2.1 test: it throws `failure tests requires failingTests of at least 1`.
  - Restore both and re-run Step 4.
  - Record the two red outputs to `$PIPELINE_RUN_DIR/evidence/revert-red.txt`, using `mkdir -p` first and an absolute path. Log one `AC evidence` decision entry for AC3.1 with `log-decision.js --text-file`, citing that path.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js tests/bin-lib/engine/run-item-failing-base.test.js
git commit -m "Name NO_TEST_LINE for a fresh red base that names no failing test — closes #7101's crash at the source"
```
