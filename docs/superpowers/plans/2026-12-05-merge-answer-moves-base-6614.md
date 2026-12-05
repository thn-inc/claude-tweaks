# Merge Answer Moves the Base Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `merge` answer that brings an engine item up to date with main moves the checkpoint's `base` and `refs/engine/base` to the merge's second parent, and the update-from-main protocol both paths use lives in one helper.

**Architecture:** A new `bringUpToDate(s, cp, { beforeMerge })` in `plugin/bin/lib/engine/step-start.js` (beside `ensureCopy`, which it calls) carries the whole protocol: the branch-head check against `cp.commit` and `cp.updating`, `ensureCopy`, `workspace.updateFromBase` with `beforePush` writing `updating`, and, on a merge, `secondParent` plus `setBaseRef`. It answers one of five states. `run-item.js`'s `updateFromMain` and `answers.js`'s `carryMerge` call it and keep what they do after it: the waits, the conflict trip, `takeUpdate`, the pull request handling and the move. `workspace.js` is not the home: it is the git layer, takes no item state `s`, and requiring `step-start.js` from it would make a cycle (`step-start.js` requires `workspace.js`).

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's fake-GitHub/real-git world (`tests/bin-lib/engine/engine-world.js`).

**Spec:** `.claude-tweaks/pipelines/2026-12-05T022645-record-6614/work/6614-spec.md`

## Global Constraints

- Release Note (verbatim from the spec): "After a merge answer brings an engine item up to date with main, the engine compares later Test failures with the main the item now contains."
- What each caller does after the merge (`pr` handling, `takeUpdate`) stays at its caller (spec Deliverable 2).
- The base moves "in the same move that records the merged commit, as `run-item.js` `takeUpdate` does" (spec Deliverable 1): `refs/engine/base` is set first, then the one checkpoint write carries `commit` and `base` together.
- The kill tests in `tests/bin-lib/engine/run-item-base-kills.test.js` and the answers/merge tests stay green (AC3).
- Governing skill `engine-crash-and-signal-tests` (`.claude/skills/engine-crash-and-signal-tests/SKILL.md`), quoted rules that apply:
  - "A move is one checkpoint write that carries its event ... A new move goes through `mv`, never a checkpoint write followed by its own event append."
  - "**Write the intent first.** ... The merge answer's update in `answers.js` puts `updating` (through `beforePush`) before the push, so a branch head equal to it is the engine's own push and not a hand change."
  - "Each such call is a crash point in the enumeration above: stop after it and before its move, and assert one comment, one push and one closed or opened pull request."
- Governing skill `engine-github-call-naming`: no rule applies. No new GitHub call is added; `pulls.branchHead` keeps its own call-name literal (`'read a branch head'`), and `step-start.js` only calls that function.
- Governing skill `engine-output-path-scrubbing`: every new or moved line that `carryMerge` prints keeps going through `s.scrub`, as it does today. The `run-item.js` lines keep their current form.
- Commit style: `{Verb} {what} — {detail}`, ending with `refs #6614`.

## Review Focus

1. **Someone else's push onto the branch while no update is recorded (`updating` null), on the red-base path.** Today `updateFromMain` checks the head only when `updating` is set. It merges locally and then fails at the push. The shared helper checks the head every time, so this path now waits on setup without merging or pushing, which is how `carryMerge` already behaves. This is a deliberate behavior change. Task 1 pins it with a test.
2. **Resuming a merge answer whose push went out (`head === updating`).** `carryMerge` used to run `updateFromBase` again, so main moving again during the kill gap meant a second merge. Now it takes the pushed merge on, as `run-item.js` does. The next Merge pass's `ciOnMain` check catches main moving again. The existing test "a kill after the engine pushed its own update takes that update on" has to keep passing, with a `base` assertion added (Task 2).
3. **A kill between `beforePush` and the push on the merge-answer path.** `updating` is set and the remote is still `cp.commit`. The helper clears `updating`, merges again and pushes once. This window has no merge-path test today; Task 2 adds one.
4. **A `current` update (the branch already holds main).** `base` is not moved and no `base` key is written. Both callers keep the behavior they have today.
5. **A kill between `setBaseRef` and the caller's move.** The ref has moved but `cp.base` has not. On re-run, `updating` is still set and equals the head, so the helper sets the ref again and the move writes `base`. On the red-base path this is covered by the existing enumeration `AC10: a kill at each write and process start of the update ...` in `run-item-base-kills.test.js`, which now also crosses the helper's `update-ref`. That enumeration drives only the Test path, so Task 2 adds a merge-path kill test at this point.

---

### Task 1: The shared `bringUpToDate` helper, used by `run-item.js`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/step-start.js`: add `bringUpToDate` and export it. Also extend the header comment by one line naming it.
- Modify: `plugin/bin/lib/engine/run-item.js:526-562`: `takeUpdate` and `updateFromMain` call the helper. Update the comments above both functions.
- Test: `tests/bin-lib/engine/run-item-update-from-main.test.js`

**Interfaces:**
- Produces: `bringUpToDate(s, cp, { beforeMerge } = {})` in `step-start.js`, exported beside `ensureCopy`. Return values:
  - `{ state: 'moved' }`: the branch's head on GitHub (`pulls.branchHead(s.github, s.slug, cp.branch)`) is neither `cp.commit` nor a string `cp.updating`. Nothing else is done: no `beforeMerge`, no `ensureCopy`, no write.
  - `{ state: 'current', commit }`: the branch already holds the default branch. `updating` is written null.
  - `{ state: 'merged', commit, base }`: the merge is on GitHub. Either `updateFromBase` merged and pushed, or the head equals `cp.updating`, which is a killed update whose push went out; the copy is then put at that head with `ensureCopy(s, { ...cp, commit: head, pushed: true })`. In both cases `base = workspace.secondParent({ ...at(s), commit })` and `workspace.setBaseRef({ ...at(s), base })` has run. `updating` is left as it is, so the caller's move clears it.
  - `{ state: 'conflict', files }`: from `updateFromBase`.
  - `{ state: 'push-refused', detail }`: `updateFromBase` merged but `pushed !== true`. `detail` is its `detail` or null. `updating` stays as `beforePush` wrote it, as it does today.
- Order inside the helper:
  1. Read the head.
  2. Answer `moved` if the head is neither commit.
  3. If `updating` is a string and the head equals `cp.commit`, write `updating: null` and continue with `cp = { ...cp, updating: null }`.
  4. Call `beforeMerge()` if it was given.
  5. If the head equals `updating`, take the resumed `merged` path.
  6. Otherwise run `ensureCopy(s, cp)`, then `workspace.updateFromBase({ ...at(s), branch: cp.branch, baseRef: s.github.defaultBranch(s.slug), beforePush: (c) => put(s, { updating: c }) })`, and map its result.
- Produces: `takeUpdate(s, cp, commit, base)` in `run-item.js`. It makes one `put` of `{ commit, base, pushed: true, startTree, baseRed: null, updating: null }` and prints the same line it prints today. It no longer calls `secondParent` or `setBaseRef`.
- `updateFromMain(s, cp)` keeps its signature and its `null | { end }` result. It maps the helper's states as follows:
  - `moved`: today's wait text (`the branch ${cp.branch} moved on GitHub while the engine brought it up to date, and not by the engine`), `AFFECTED`, `{ replace: true }`.
  - `current`: `null`.
  - `conflict`: today's `put(s, { baseRed: null })`, then the conflict trip.
  - `push-refused`: today's wait with `PUSH_REFUSED_SUFFIX`, `replace: true`.
  - `merged`: `takeUpdate(s, cp, r.commit, r.base)`.

- [ ] **Step 1: Write the failing test**

Add the test to `run-item-update-from-main.test.js` beside "a branch that moved on GitHub by another hand while updating is recorded waits on setup":

```js
test('a branch that moved on GitHub by another hand with no update recorded waits on setup and merges nothing', async (t) => {
  const w = await redBaseWait(t);
  const branch = w.cp().branch;
  trunkCommit(w); // main moved too, so today's path merges and then has its push refused
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'by hand');
  const hand = w.sh(w.seed, 'rev-parse', 'HEAD');
  w.sh(w.seed, 'push', 'origin', `+HEAD:refs/heads/${branch}`);
  assert.strictEqual(w.cp().updating ?? null, null);
  const pushes = w.pushes.length;
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('moved on GitHub while the engine brought it up to date'), r.text);
  assert.deepStrictEqual([w.remoteBranch(branch), w.pushes.length, w.sh(w.workDir, 'rev-list', '--merges', '--count', 'HEAD')], [hand, pushes, '0']);
  assert.ok(!kinds(w).includes('sent-back'));
});
```

This follows the existing test "a branch that moved on GitHub by another hand while updating is recorded", but leaves `updating` null. Check `w.pushes`' shape in `engine-world.js` before you rely on its length. The assertions that matter: a `waiting`/`setup` end with the moved text, no new push from the engine, and no merge commit in the working copy.

- [ ] **Step 2: Run the test and check that it fails**

Run: `node --test --test-name-pattern="no update recorded" tests/bin-lib/engine/run-item-update-from-main.test.js`
Expected: FAIL after Step 1. Today the path merges locally and its push is refused, so either the text names the refusal, or the working copy carries a merge commit.

- [ ] **Step 3: Implement `bringUpToDate` in `step-start.js` and switch `run-item.js` to it**

`step-start.js` adds `const pulls = require('./pulls');` and imports `put` from `./item-state` beside `at`. Check that `node -e "require('./plugin/bin/lib/engine/run-item')"` and `node -e "require('./plugin/bin/lib/engine/answers')"` still load (no cycle).

Header comment for `bringUpToDate`: one paragraph saying it is the one update-from-main protocol the red-base Test and the merge answer share (#6614), and that a merge moves `refs/engine/base` to the merge's second parent before the caller's move records `commit` and `base` together.

- [ ] **Step 4: Run the update, kill and comparison suites**

Run: `node --test tests/bin-lib/engine/run-item-update-from-main.test.js tests/bin-lib/engine/run-item-base-kills.test.js tests/bin-lib/engine/run-item-base-compare.test.js tests/bin-lib/engine/run-item.test.js`
Expected: all pass, the new test included.

- [ ] **Step 5: Check that the new test discriminates**

Temporarily make the helper read the head only when `typeof cp.updating === 'string'`, which is today's run-item condition. Run the Step 2 command and confirm it FAILS. Then restore the code.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/engine/step-start.js plugin/bin/lib/engine/run-item.js tests/bin-lib/engine/run-item-update-from-main.test.js
git commit -m "Share the engine's update-from-main protocol — bringUpToDate in step-start, used by the red-base Test (refs #6614)"
```

---

### Task 2: `carryMerge` calls the helper and moves the base

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js:300-345` (`carryMerge`) and the header paragraph for `merge` (around lines 120-130): the move after a merge also moves `base` to the merge's second parent.
- Modify: `docs/engine-files.md:131`, the checkpoint keys paragraph. Add one sentence describing `base`: the default branch's commit the item branch was made from, moved to a merge's second parent (and `refs/engine/base` with it) whenever the engine brings main in, which happens on the update after a red base and on a `merge` answer. Then run `node --test tests/bin-lib/engine/engine-files-doc.test.js`.
- Modify: `.claude/skills/engine-crash-and-signal-tests/SKILL.md:33`. The sentence "The merge answer's update in `answers.js` puts `updating` (through `beforePush`) before the push" now names `bringUpToDate` in `step-start.js` as the one place both the merge answer and the red-base update put `updating` before the push.
- Test: `tests/bin-lib/engine/merge.test.js`

**Interfaces:**
- Consumes: `start.bringUpToDate(s, cp, { beforeMerge })` from Task 1, reached through `answers.js`'s existing `lazy().start`.
- `carryMerge` after the `ciOnMain` early return:
  - `const r = start.bringUpToDate(s, cp, { beforeMerge: () => state.closePullIfOpen(s, cp.pr, where) });`
  - `moved`: today's refusal block, unchanged (`refuse(REPLY.notCarried(why, ...))`, `state.put(s, { lastAnswer: self })`, the same `s.say`, `return null`). This replaces the inline `remote`/`ours` check.
  - `conflict`: today's block, unchanged.
  - `push-refused`: `return state.waitSetup(s, r.detail || \`the branch ${cp.branch} could not be pushed\`, where, { suffix: state.PUSH_REFUSED_SUFFIX })`.
  - `merged` and `current`: `replied()`, then the same `state.mv`, with `...(r.state === 'merged' ? { base: r.base } : {})` added beside `commit: r.commit`.

- [ ] **Step 1: Write the failing tests**

Add the tests to `merge.test.js` beside the merge-answer tests (after "AC2.2: a merge answer after main moved ..."). Use a local helper that seeds the base-verdict cache:

```js
const baseTest = require(path.join(LIB, 'engine', 'base-test'));
const { engineVersion } = require(path.join(LIB, 'engine', 'files'));
// A recorded base verdict, as compareWithBase writes it: the key's command is the one the item's Test step runs on its base.
function seedVerdict(w, base, outcome, command) {
  baseTest.record(w.dir, { repo: SLUG, base, command, version: engineVersion() }, { outcome, lines: outcome === 'failed' ? ['not ok 1 - x'] : [] }, Date.parse('2026-12-16T09:00:00Z'));
}
```

`SLUG` comes from `engine-world`. `command` is `baseTest.baselineCommand(card)` for the project card this world commits. Read it from the card the world writes (`cardText` / the world's project card) rather than typing the string twice. Every test below also asserts `w.baseRuns.length === 0`, which proves the seeded key matched.

```js
test('AC1.1: a merge answer whose update merged main moves base and refs/engine/base to the merge\'s second parent', async (t) => {
  const w = await heldGuarded(t);
  const trunk = trunkCommit(w);
  comment(w, '/answer merge');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  const cp = w.cp();
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${cp.commit}^2`), trunk);
  assert.deepStrictEqual([cp.base, w.sh(w.workDir, 'rev-parse', 'refs/engine/base')], [trunk, trunk]);
});

// AC2.1, two halves: after the merge answer and a ci-red trip back, the next failed Test reads the merged base's verdict. The old
// base carries the opposite verdict, so a base left behind gives the other outcome.
async function mergedThenRedCi(t, { oldVerdict, mergedVerdict }) { /* heldGuarded, trunkCommit, /answer merge, go (waiting ci);
   seedVerdict(old base, oldVerdict) and seedVerdict(trunk, mergedVerdict); a failed CI run on cp.commit (RUN + 1, its job log);
   w.queue.push(edit('src/a.js', 'mended')); w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 1 - x\n' } }); return { w, trunk } */ }

test('AC2.1: after a merge answer and a trip back, a failed Test against the merged base cached red waits', async (t) => {
  const { w, trunk } = await mergedThenRedCi(t, { oldVerdict: 'passed', mergedVerdict: 'failed' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.deepStrictEqual([w.cp().baseRed && w.cp().baseRed.base, w.baseRuns.length], [trunk, 0]);
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => e.reason), ['ci-red']);
});

test('AC2.1: after a merge answer and a trip back, a failed Test against the merged base cached green trips back', async (t) => {
  const { w } = await mergedThenRedCi(t, { oldVerdict: 'failed', mergedVerdict: 'passed' });
  w.queue.push(edit('src/a.js', 'mended again'));
  await go(w);
  assert.strictEqual(w.baseRuns.length, 0);
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.station, e.reason]).slice(0, 2), [['merge', 'ci-red'], ['test', 'tests-failed']]);
});

test('AC3.1: a kill between beforePush and the push of a merge answer merges again, pushes once and moves the base', async (t) => {
  const w = await heldGuarded(t);
  const old = w.cp().commit;
  const trunk = trunkCommit(w);
  comment(w, '/answer merge');
  let dead = false;
  const exec = (file, args, o) => {
    if (!dead && file === 'git' && args.includes('push')) { dead = true; throw new Error('killed before the push'); }
    return w.exec(file, args, o);
  };
  await go(w, { deps: { exec } });
  assert.ok(dead);
  assert.deepStrictEqual([typeof w.cp().updating, w.cp().commit, w.remoteBranch(w.cp().branch)], ['string', old, old]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  const cp = w.cp();
  assert.deepStrictEqual([cp.updating, cp.base, w.remoteBranch(cp.branch), w.sh(w.bare, 'rev-list', '--merges', '--count', `refs/heads/${cp.branch}`)], [null, trunk, cp.commit, '1']);
  assert.deepStrictEqual([replies(w), decisions(w)], [['Carried out: /answer merge.'], [['merge', 'maintainer']]]);
});
```

Also add the merge-path kill between the helper's `update-ref` and `carryMerge`'s move:

```js
test('AC3.1: a kill after the merge answer moved refs/engine/base and before its move: the re-run records base once, with one push, one reply and one decision', async (t) => {
  const w = await heldGuarded(t);
  const trunk = trunkCommit(w);
  comment(w, '/answer merge');
  let dead = false;
  const exec = (file, args, o) => {
    const r = w.exec(file, args, o);
    if (!dead && file === 'git' && args.includes('update-ref') && args.includes('refs/engine/base')) { dead = true; throw new Error('killed after update-ref'); }
    return r;
  };
  await go(w, { deps: { exec } });
  assert.ok(dead, 'killed after the base ref moved');
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'refs/engine/base'), trunk);
  assert.notStrictEqual(w.cp().base, trunk, 'the move that records base did not run');
  const pushes = w.pushes.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  const cp = w.cp();
  assert.deepStrictEqual([cp.base, cp.updating, w.sh(w.workDir, 'rev-parse', 'refs/engine/base'), w.pushes.length - pushes], [trunk, null, trunk, 0]);
  assert.deepStrictEqual([replies(w), decisions(w)], [['Carried out: /answer merge.'], [['merge', 'maintainer']]]);
});
```

Check how `update-ref` reaches `w.exec` (the argv the workspace's git caller passes) before relying on the matcher. The kill must land after the ref write and before `carryMerge`'s move.

Also extend the existing test "a kill after the engine pushed its own update takes that update on ..." with `assert.deepStrictEqual([after.base, w.sh(w.workDir, 'rev-parse', 'refs/engine/base')], [trunkSha, trunkSha])`, where `trunkSha` is the value `trunkCommit(w)` returns, kept in a `const`. That extension carries AC3.1's resumed half on the merge path. The run-item path's AC3.1 is the existing `run-item-base-kills.test.js` enumeration, which Task 1 already re-ran.

Fill in `mergedThenRedCi`'s body as its comment says. Follow "ci red closes the pull request and sends the item back with the failing job output" for the failed CI run and its log. A `{ result: ... }` entry is how `testQueue` takes a failed Test (`failedOut` in `run-item-harness.js`).

- [ ] **Step 2: Run the tests and check that they fail**

Run: `node --test --test-name-pattern="AC1.1|AC2.1|AC3.1" tests/bin-lib/engine/merge.test.js`
Expected: FAIL after Step 1:
- The update-ref kill test FAILS: no `update-ref` runs on the merge path today, so no kill lands.
- AC1.1 FAILS: `cp.base` is still the old base.
- Both AC2.1 tests FAIL with the opposite outcome, because the old base's verdict is read.
- AC3.1 FAILS on `cp.base`.

- [ ] **Step 3: Rewrite `carryMerge` around `start.bringUpToDate`, and update the header paragraph and the two prose sites listed under Files**

- [ ] **Step 4: Run the merge, answers and engine suites**

Run: `node --test tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/run-item-base-kills.test.js tests/bin-lib/engine/run-item-update-from-main.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/call-permissions.test.js`
Expected: all pass.

- [ ] **Step 5: Check that the tests discriminate**

Temporarily drop the `base` spread from `carryMerge`'s move. Run the Step 2 command and confirm AC1.1, both AC2.1 tests and AC3.1 FAIL. Restore the spread.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/engine/answers.js tests/bin-lib/engine/merge.test.js docs/engine-files.md .claude/skills/engine-crash-and-signal-tests/SKILL.md
git commit -m "Move the engine base on a merge answer's update — carryMerge shares bringUpToDate and records the merge's second parent (refs #6614)"
```

---

## Spec coverage

Waived plugin/bin/lib/engine/workspace.js: the spec names it as the helper's home only "if it fits", and it does not. It is the git layer, takes no item state, and requiring `step-start.js` from it would make a cycle. The build calls its existing `updateFromBase`, `secondParent` and `setBaseRef` unchanged.

| Spec item | Task |
|---|---|
| Deliverable 1: `carryMerge` moves `cp.base` and `refs/engine/base` in the move that records the commit | Task 2 |
| Deliverable 2: one helper for the head check, `ensureCopy` and `updateFromBase` with `beforePush`, called by both | Task 1 (helper, run-item) and Task 2 (answers) |
| AC1.1 | Task 2, test `AC1.1: ...` |
| AC2.1 (cached red waits, cached green trips back) | Task 2, the two `AC2.1: ...` tests |
| AC3.1 (kill between `beforePush` and the push, both paths) | Task 2, test `AC3.1: ...` plus the extended kill-after-push test; run-item path: `run-item-base-kills.test.js` and "a kill between beforePush and the push merges again and pushes once", re-run in Tasks 1 and 2 |
