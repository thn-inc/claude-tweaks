# Question Numbers Across Admissions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A second admission of an issue numbers its engine questions after every number the issue already holds, so each hold posts its own question and old answers are never read for it.

**Architecture:** A pure helper `holds.highestAsk` reads the highest `q{ask}` among the engine's own marker comments on the issue. `run-item.js`'s `admitPath` calls it once, before the claim, and writes the result as `asked` on the fresh checkpoint. Everything after admission (marker formats, the reuse-on-repeat lookup, `asking`/`withdraw`) is unchanged.

**Tech Stack:** Node 18+, `node:test`, the engine's fake GitHub world (`tests/bin-lib/engine/engine-world.js`).

**Spec:** `.claude-tweaks/pipelines/2026-12-04T170547-spec-6574/work/6574-spec.md` (record #6574)

Scope keywords: highestAsk

`accept.js` and `take-out.js` also number markers from `asked` (`askAccept`, `askAgain`); they need no change, because the seeded `asked` already continues their count. Their crash-repeat tests run unchanged in Task 2 Step 4.

Callers of `runItem` (the function whose admission gains a GitHub read), enumerated across `tests/` and `tools/`: `run-item`, `accept`, `accept-fixture`, `answers`, `merge`, `merge-gate`, `review`, `step-start`, `credential-fault`, `account-pick-run` (all under `tests/bin-lib/engine/`) and `tests/engine-replay-score/score-item.test.js` — every one drives it through `engine-world.js`, whose comments route already answers a GET (an empty list by default), so none needs a new stub.

## Global Constraints

- Marker formats are unchanged, byte for byte: `<!-- engine-question {repo}#{n} q{ask} {reason} -->`, `<!-- engine-accept {repo}#{n} q{ask} -->`, `<!-- engine-withdrawn {repo}#{n} q{ask} -->`.
- `answers.js` is not touched (#6573's PR #6576 rewrites it in parallel).
- Only the engine's own comments count: the identity check is `pulls.engineMatcher(s.github, s.slug)`, made once before the loop. From `.claude/skills/engine-github-call-naming/SKILL.md`, quoted: "a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`." and "The "no file of the engine compares an actor with the engine's login by itself" test fails on `=== me`, `=== viewerLogin(...)` or `=== github.login()` on either side of the operator in any engine file but claim.js."
- The comments read reuses `pulls.comments`, which already names its call (`'read the comments of an issue'`); no `CALL_PERMISSIONS` row, no `ALLOW` entry and no proof roster change. From the same skill, quoted: "The name as a string literal at the call site." — satisfied inside `pulls.comments`, not at the new caller.
- `.claude/skills/engine-crash-and-signal-tests` governs moves and checkpoint writes in the step machine; this change adds no move, no write and no `await`: the read is synchronous and happens before the claim, so a kill there leaves nothing to resume, and `asked` rides in the existing first `checkpoint.move`.
- Commit messages: `{Verb} {what} — {detail}`, ending with `Claude-Session: https://claude.ai/code/session_011SMTg9Rc1FfoJbzwgPxDsi`.

## Review Focus

1. A marker for issue `#70` (or `#7` in another repository) must not raise issue `#7`'s count — the regex must anchor `#{number} q`. Pinned in Task 1.
2. A comment by anyone other than the engine carrying a copied marker must not raise the count (a human quoting the question). Pinned in Task 1.
3. A repository name holding regex metacharacters (`my.repo`) must match only itself, not `myXrepo`. Pinned in Task 1.
4. A failed comments read at admission must change nothing (no claim, no checkpoint), the same as a failed issue read. Pinned in Task 2.
5. A marker inside a longer line (quoted mid-sentence) does not count; only a whole line is a marker, as `holds.ask`'s own lookup reads it. Pinned in Task 1.

---

### Task 1: `highestAsk` in holds.js

**Files:**
- Modify: `plugin/bin/lib/engine/holds.js` (new function beside `markerLine`; export it; comment on numbering across admissions)
- Test: `tests/bin-lib/engine/holds.test.js`

**Interfaces:**
- Produces: `highestAsk(comments: Array<{login: string|null, body: string}>, isMine: (login) => boolean, repoName: string, number: number) => number` — exported from `holds.js`.

Proof(auth): the AC2.1 test feeds a comment carrying an otherwise-counting marker from a login `isMine` rejects (`'someone'`), alone and beside an engine comment, and asserts it adds nothing; deleting the `isMine` filter turns exactly those assertions red. `highestAsk` takes the engine matcher (`pulls.engineMatcher`) and never compares a login itself.

- [ ] **Step 1: Write the failing tests** in `holds.test.js`, building marker lines with the real writers, never hand-typed (`holds.questionText(...)` for a question's last line; for accept/withdrawn use the same strings `take-out.js`'s `markerLine` and `holds.js`'s `withdrawnLine` produce — `require(path.join(LIB, 'engine', 'take-out')).markerLine('widgets', 7, 3)` for accept, and for withdrawn the literal `<!-- engine-withdrawn widgets#7 q4 -->` since `withdrawnLine` is not exported):

```js
const mine = (login) => login === 'engine-bot';
const c = (body, login = 'engine-bot') => ({ login, body });
const q = (reason, ask) => questionText({ ...input(reason), ask }); // ends in the real marker line

test('AC1.1, AC1.2: highestAsk takes the highest number across question, accept and withdrawn markers', () => {
  const { highestAsk } = require(path.join(LIB, 'engine', 'holds'));
  const { markerLine: acceptLine } = require(path.join(LIB, 'engine', 'take-out'));
  const three = [c(q('ceiling', 1)), c(q('third-trip-back', 2)), c(`Did this land?\n${acceptLine('widgets', 7, 3)}`)];
  assert.strictEqual(highestAsk(three, mine, 'widgets', 7), 3);                                      // AC1.1
  assert.strictEqual(highestAsk([...three, c('This question was withdrawn.\n<!-- engine-withdrawn widgets#7 q4 -->')], mine, 'widgets', 7), 4); // AC1.2
  assert.strictEqual(highestAsk([], mine, 'widgets', 7), 0);
});

test('AC2.1: highestAsk ignores another issue, another repository and a comment not by the engine', () => {
  const { highestAsk } = require(path.join(LIB, 'engine', 'holds'));
  const base = [c(q('gap', 2))];
  // each offender alone, so deleting any one guard turns exactly its assertion red
  assert.strictEqual(highestAsk([...base, c('<!-- engine-question widgets#8 q9 gap -->')], mine, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([...base, c('<!-- engine-question widgets#70 q9 gap -->')], mine, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([...base, c('<!-- engine-question other#7 q9 gap -->')], mine, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([...base, c('<!-- engine-question widgets#7 q9 gap -->', 'someone')], mine, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([c('<!-- engine-question widgets#7 q9 gap -->', 'someone')], mine, 'widgets', 7), 0);
});

test('highestAsk: a marker counts only as a whole line, and the repository name is matched literally', () => {
  const { highestAsk } = require(path.join(LIB, 'engine', 'holds'));
  assert.strictEqual(highestAsk([c('see <!-- engine-question widgets#7 q9 gap --> above')], mine, 'widgets', 7), 0);
  assert.strictEqual(highestAsk([c('<!-- engine-question myXrepo#7 q9 gap -->')], mine, 'my.repo', 7), 0);
  assert.strictEqual(highestAsk([c('<!-- engine-question my.repo#7 q5 gap -->')], mine, 'my.repo', 7), 5);
  assert.strictEqual(highestAsk([c('a\r\n<!-- engine-accept widgets#7 q6 -->')], mine, 'widgets', 7), 6);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test --test-name-pattern="highestAsk" tests/bin-lib/engine/holds.test.js`
Expected: FAIL after Step 1 — `highestAsk is not a function`.

- [ ] **Step 3: Implement `highestAsk(comments, isMine, repoName, number)` in `holds.js`** beside `markerLine`, and add it to `module.exports`. Split each engine comment's body on `/\r?\n/` (as `holds.ask` does), match each line against one anchored regex built once per call: `^<!-- engine-(?:question|accept|withdrawn) ${escaped repoName}#${number} q(\d+)(?: [^\n]*)? -->$`, with `repoName` escaped for regex metacharacters; return the maximum captured number, or 0. Only comments with `isMine(c.login)` are read. Add a comment above `markerLine` stating that question numbers continue across admissions of one issue: `asked` is seeded at admission from the issue's comments (`run-item.js` `admitPath`), because a checkpoint does not outlive its admission and a repeated number would find an earlier admission's question.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/holds.test.js`
Expected: PASS, every test in the file (the existing `ask posts once` and second-hold tests unchanged).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/holds.js tests/bin-lib/engine/holds.test.js
git commit -m "Add holds.highestAsk — the highest question number the engine's comments hold on an issue"
```

### Task 2: seed `asked` at admission

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`admitPath`; its `require('./holds')` line; add `const pulls = require('./pulls');`)
- Test: `tests/bin-lib/engine/run-item.test.js`
- Waived `tests/bin-lib/engine/merge.test.js`, `tests/bin-lib/engine/accept.test.js`: read-only for AC7.1 — run unchanged in Step 4, not modified.

**Interfaces:**
- Consumes: `holds.highestAsk(comments, isMine, repoName, number) => number` (Task 1); `pulls.comments(github, slug, n)` (rows `{id, login, type, body, createdAt, updatedAt}`); `pulls.engineMatcher(github, slug) => (login) => boolean`.
- Produces: the first checkpoint `admitPath` writes carries `asked: <number>`.

- [ ] **Step 1: Write the failing tests** in `run-item.test.js`, next to the `admit order` test. Seed the earlier admission's questions with the real writer (`require(path.join(LIB, 'engine', 'holds')).questionText`) posted by `'engine-bot'` (the world's engine login):

```js
const holdsMod = require(path.join(LIB, 'engine', 'holds'));
const oldQuestion = (reason, ask, id) => ({ number: 7, id, login: 'engine-bot', type: 'Bot', body: holdsMod.questionText({ reason, station: 'build', repoName: 'widgets', number: 7, ask, found: ['earlier'], checked: 'earlier', offers: holdsMod.offersFor(reason), pr: null }) });
const engineQuestions = (w) => w.comments.filter((c) => c.number === 7 && c.body.includes('<!-- engine-question'));

test('AC3.1: an issue admitted again numbers its question after the earlier admission\'s and posts it', async (t) => {
  const w = world(t);
  w.comments.push(oldQuestion('ceiling', 1, 10), oldQuestion('third-trip-back', 2, 11));
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  const posted = engineQuestions(w).filter((c) => c.id !== 10 && c.id !== 11);
  assert.strictEqual(posted.length, 1);
  assert.ok(posted[0].body.endsWith('<!-- engine-question widgets#7 q3 ceiling -->'), posted[0].body);
  assert.deepStrictEqual([w.cp().question.id, w.cp().asked], [posted[0].id, 3]);
  assert.notStrictEqual(w.cp().question.id, 10);
});

test('AC4.1: an answer to the earlier admission\'s question is not carried out at the new hold', async (t) => {
  const w = world(t);
  w.permissions.boss = 'admin';
  w.comments.push(oldQuestion('ceiling', 1, 10), { number: 7, id: 12, login: 'boss', type: 'User', body: '/answer change read the top part' });
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  await go(w);
  // the first pass posted exactly one engine comment: the new question, numbered after the old q1
  const added = w.comments.filter((c) => c.id !== 10 && c.id !== 12);
  assert.strictEqual(added.length, 1, JSON.stringify(added.map((c) => c.body.split('\n').pop())));
  assert.ok(added[0].body.endsWith('<!-- engine-question widgets#7 q2 ceiling -->'), added[0].body);
  const before = w.comments.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  assert.ok(!w.events().some((e) => e.kind === 'decided'));
  assert.strictEqual(w.comments.length, before, 'no reply to the old answer');
  assert.strictEqual(w.launches.length, 2, 'no trip back to Build');
});

test('AC5.1: a first admission writes asked 0 and its first hold is q1', async (t) => {
  const w = world(t);
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  let firstAsked;
  // onTaken runs right after admitPath's first checkpoint.move
  await go(w, { deps: { onTaken: () => { firstAsked = JSON.parse(readText(path.join(w.itemDir, 'checkpoint.json'))).asked; } } });
  assert.strictEqual(firstAsked, 0);
  assertAsked(w, 'ceiling'); // posts q1, cp.asked 1
});

test('AC6.1: a comments read that fails at admission claims nothing and creates no checkpoint', async (t) => {
  const w = world(t);
  w.commentReadsDown = true;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'github']);
  assert.strictEqual(w.blobs.size, 0, 'no claim');
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')), false);
  assert.deepStrictEqual(w.events(), [], 'nothing written, no wait-ended event either');
});
```

Check that `runWith(w, runItem, { deps })` merges `deps` over the world's own (the claim-lost test already passes `deps: { claimIssue }` this way); if the world already sets `onTaken`, chain to it.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test --test-name-pattern="AC3.1: an issue admitted again|AC4.1: an answer to the earlier|AC5.1: a first admission|AC6.1: a comments read" tests/bin-lib/engine/run-item.test.js`
Expected: FAIL after Step 1 — AC3.1 finds no posted question (the q1 ceiling lookup reuses comment 10); AC4.1 carries out the old change; AC5.1 reads `asked` undefined; AC6.1 claims the issue.

- [ ] **Step 3: Implement the seeding in `admitPath`** (`run-item.js`): right after the `if (a.waiting) { ... }` branch and **before** `endWaits(s, 'repo', MACHINE, 'item');` (which writes wait-ended events — a failed read must leave nothing written), compute `const asked = highestAsk(pulls.comments(s.github, s.slug, s.number), pulls.engineMatcher(s.github, s.slug), s.slug.split('/')[1], s.number);` and add `asked` to `first`. Import `highestAsk` on the existing `require('./holds')` line and add `const pulls = require('./pulls');`. A `GithubError` from the read propagates to `runItem`'s existing `faulted` handling (nothing claimed); add no try/catch.

- [ ] **Step 4: Run the engine suites to verify they pass**

Run: `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/call-permissions.test.js tests/engine-identity-proof.test.js`
Expected: PASS, 0 failures — AC7.1: the existing crash-repeat tests (`ask posts once`, merge.test.js's kill-after-post test, accept.test.js's repeat tests) pass unchanged.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js tests/bin-lib/engine/run-item.test.js
git commit -m "Seed the question count at admission — a second admission of an issue asks new questions"
```
