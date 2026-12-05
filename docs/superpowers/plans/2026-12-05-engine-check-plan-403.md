# engine check on a plan without rulesets (#6619) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `engine check` (and the identity proof) treat GitHub's plan 403 on a private repository's rules read as "no rule can refuse the engine here", not as a fault.

**Architecture:** One predicate in `plugin/bin/lib/engine/pulls.js`, `planAllowsNoRules(github, slug, err)`, decides whether a caught error is that refusal: a `GithubError` with status 403 whose message carries GitHub's upgrade text, on a repository a visibility read reports private. `check.js`'s `mayLine` and the identity proof's `c.step` both ask it; every other error keeps its current path.

**Superseded during the build:** the plan refusal is not detected by a regex over the `GithubError` message. `pulls.js`'s `refused()` flags it from gh's full error text (`planRefusal`), and `planAllowsNoRules` keys on that flag, because the message is collapsed to 80 characters and real exec prefixes it with `exited with 1 `.

**Tech Stack:** Node 18+, `node --test`, the engine's `github.api(args, call)` client.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T053448-spec-6619/work/6619-spec.md`

## Global Constraints

- GitHub's message, verbatim from a live probe of a private repository (2026-12-05) on `rules/branches/{b}`, `rulesets` and `branches/{b}/protection`: `Upgrade to GitHub Pro or make this repository public to enable this feature.` Match it with `/Upgrade to GitHub \S+ or make this repository public to enable this feature/` (the plan's name varies by owner type).
- The same probe: `repos/{slug}/branches/{b}` answers 200 `{"protected":false}` on that repository, so `pulls.branchProtected` (check.js's older-style protection read) never answers the plan 403. Deliverable 2 is therefore "say so in the PR"; no code changes `branchProtected`.
- The line text for both "may" lines: `the plan allows no rulesets on this repository` (state `ok`).
- The identity proof's note for a plan-403 answer: `the plan allows no rulesets on this repository`.
- Any other 403, the plan message on a non-403 status, and the plan 403 on a public repository stay faults, unchanged.
- The visibility read: `pulls.must(github, what, [`repos/${slug}`, '-q', '.private'], 'read the repository')` — an existing call name, no new `CALL_PERMISSIONS` row. Its stdout is `true` or `false` plus a newline; anything else throws `GithubError(what, 'GitHub reported no visibility')`.
- Quoted from `.claude/skills/engine-github-call-naming/SKILL.md` (governs `pulls.js`, `check.js`, the identity proof and `engine-world.js`):
  - "**The name as a string literal at the call site.** `github.api(args, 'read a pull request')`, `pulls.must(github, what, args, 'read a pull request')`, `s.github.gitEnv({ remote: true, call: 'git fetch' })`. `tests/bin-lib/engine/call-permissions.test.js` scans `engine.js` and `lib/engine/*.js` for `api`, `must`, `apiJson`, period.js's `readJson` and `gitEnv` calls, and a call passes only when one top-level argument is a literal the table holds. A name held in a variable is an offender."
  - "**The proof makes it.** … `tests/engine-identity-proof.test.js` runs the proof against the fake world and asserts the same roster; a new `pulls.js` export that calls GitHub also goes into its `PULLS_CALLS` map (or `PULLS_EXEMPT` when it makes no call of its own)."
  - "**The fake world answers it.** `tests/bin-lib/engine/engine-world.js`'s `makeGithub` serves the engine's calls in tests; a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged."
- `engine-output-path-scrubbing` does not apply: no new text holds a path.
- Test names cite this record's clauses as `#6619 AC{n}.{c}` (check.test.js already uses bare `AC{n}.{c}` names for #6458's clauses).

## Review Focus

1. The plan 403 where the visibility read itself fails → the line is `could not be read` with the visibility read's own status, never ok (Task 1 test).
2. The plan 403 but the branch read says protected → `not proven` with the protected words, as today for a protected branch (Task 1 test).
3. GitHub's plan text on a 404, or a 403 with other text → unchanged fault (Task 1 tests, AC2/AC3).
4. The claims-branch line takes the same path as main's: both lines ok together, from one fake (Task 1, AC1 test).
5. The identity proof on a public repository answering the plan 403 → `FAILED: read the rules of a branch`, not green (Task 2 test).

---

### Task 1: The predicate and `engine check`'s "may" lines

**Files:**
- Modify: `plugin/bin/lib/engine/pulls.js` (new export beside `branchRules`, ~line 405-416; `module.exports`)
- Modify: `plugin/bin/lib/engine/check.js:305-347` (`mayLine`), plus a `PLAN_WORDS` constant beside `PROTECTED_WORDS` (:272)
- Modify: `tests/bin-lib/engine/check.test.js` (`idGithub` ~:903: a `private` option, `repos/{slug}` route, a `fail` value that can carry its own error text; new tests after AC16.2 ~:1125)
- Modify: `tests/bin-lib/engine/pulls.test.js` (predicate unit tests)
- Modify: `tests/engine-identity-proof.test.js:81-89` (`PULLS_CALLS` gains `planAllowsNoRules: 'read the repository'`)

**Interfaces:**
- Produces: `pulls.planAllowsNoRules(github, slug, err) -> boolean` — false without any call unless `err` is an `Error` with `name === 'GithubError'`, `status === 403` and a message matching the plan regex; then one visibility read; true only for `private === true`. A failed visibility read throws its `GithubError`.
- Produces: `PLAN_WORDS = 'the plan allows no rulesets on this repository'` in check.js (not exported).

- [ ] **Step 1: Write the failing tests**

In `idGithub`: option `isPrivate = true`; route `repos/{owner}/{name}` with `-q .private` in args → `{ stdout: \`${isPrivate}\n\`, failure: null, status: null }`; a `fail[p]` that is `{ status, error }` returns `{ stdout: null, failure: null, status, error }`. `const PLAN = { status: 403, error: 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)' };`

```js
test('#6619 AC1.1: the plan 403 on a private repository makes both may lines ok with the plan wording, and the block code 0', async (t) => {
  const b = await blockOf(t, { fail: { [`repos/${TRY_SLUG}/rules/branches/main`]: PLAN, [`repos/${TRY_SLUG}/rules/branches/claims-registry`]: PLAN } });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'ok', text: 'the plan allows no rulesets on this repository' });
  assert.deepStrictEqual(b.of(ID.claims), { name: ID.claims, state: 'ok', text: 'the plan allows no rulesets on this repository' });
  const { lines, code } = check.blockLines(HUB_HEAD, b.entries);
  assert.ok(lines.includes(okRow(ID.main, 'the plan allows no rulesets on this repository')), lines.join('\n'));
  assert.strictEqual(code, 0);
});
test('#6619 AC2.1: a 403 with any other message stays could not be read: GitHub answered HTTP 403, code 1', …);   // fail: { …/rules/branches/main: 403 } (the fake's own `gh: refused (HTTP 403)`) → state unread, text 'GitHub answered HTTP 403', the printed row `could not be read: GitHub answered HTTP 403`, code 1
test('#6619 AC3.1: the plan 403 on a public repository is still a fault', …);   // isPrivate: false + PLAN → unread, 'GitHub answered HTTP 403', code 1
test('#6619 the plan 403 with a visibility read that fails is could not be read with that read\'s status', …);   // PLAN + fail `repos/${TRY_SLUG}`: 502 → unread, 'GitHub answered HTTP 502'
test('#6619 the plan 403 on a branch that reads protected is not proven', …);   // PLAN + protectedBranches: ['main'] → { state: 'not-proven', text: 'the branch is protected and its rules need administration to read' }
```

In `pulls.test.js`, with a recording fake `api`: the plan 403 + `true` → true; + `false` → false; status 404 with the plan text → false and no call made; status 403 with `gh: Forbidden (HTTP 403)` → false and no call made; a non-`GithubError` → false; `-q .private` answering `null` → throws `GithubError` naming `GitHub reported no visibility`; the call's name is `'read the repository'` and its args are `['repos/acme/widgets', '-q', '.private']`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/check.test.js tests/bin-lib/engine/pulls.test.js`
Expected: FAIL — AC1.1, the visibility-failure and protected tests fail (lines unread); `planAllowsNoRules is not a function` in pulls.test.js. AC2.1 and AC3.1 pass at base (they pin today's behaviour against the new branch; each must go red when the regex or the private check is removed — confirm once by mutating the predicate to `return true` after the 403 test, then revert).

- [ ] **Step 3: Implement `planAllowsNoRules` and use it in `mayLine`**

`pulls.js`: a module-level `PLAN_REFUSAL` regex (Global Constraints) and the predicate, with a header comment naming #6619 and why such a repository has nothing to refuse the engine. Export it.

`check.js` `mayLine`: read rules as
```js
let rules;
try { rules = pulls.branchRules(github, slug, branch); } catch (err) {
  if (!pulls.planAllowsNoRules(github, slug, err)) throw err;
  rules = null;
}
```
iterate `rules || []`; after the `branchProtected` check return `{ state: 'ok', text: rules === null ? PLAN_WORDS : 'no rule refuses the engine' }`. Extend the comment above `mayLine` by one sentence on the plan 403.

Add `planAllowsNoRules: 'read the repository'` to `PULLS_CALLS` in `tests/engine-identity-proof.test.js`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/check.test.js tests/bin-lib/engine/pulls.test.js tests/engine-identity-proof.test.js tests/bin-lib/engine/call-permissions.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/pulls.js plugin/bin/lib/engine/check.js tests/bin-lib/engine/check.test.js tests/bin-lib/engine/pulls.test.js tests/engine-identity-proof.test.js
git commit -m "Treat the plan 403 on a private repository as no rules — engine check's may lines (refs #6619)"
```

### Task 2: The identity proof, and the docs

**Files:**
- Modify: `tools/engine-identity-proof.js:137-158` (`c.step`), `:362-371` (the rules group), the group line at `:619`
- Modify: `tests/bin-lib/engine/engine-world.js` (~:176 the `repos/{slug}` route; ~:361 and ~:368 the rules and ruleset routes)
- Modify: `tests/engine-identity-proof.test.js` (new test after ~:459)
- Modify: `docs/engine-setup.md` (the first-day list ~:240-242, the scratch-repository bullets ~:256, the paragraph after the sample ~:297)

**Interfaces:**
- Consumes: `pulls.planAllowsNoRules(github, slug, err)` (Task 1).
- Produces: `c.step(call, fn, { answered, answered404, answeredPlan })` — `answeredPlan` (default `null`, a string note) counts a plan-403 answer apart, like `answered404`, in `g.nPlan`, pushing the note to `g.notes` once per group (no duplicate notes).

- [ ] **Step 1: Write the failing test**

World: `w.planRules === true` makes `rules/branches/{b}` and `rulesets/{id}` answer `bad('gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)')`; the `repos/{slug}` route answers `${w.private === true}\n` when the args hold `.private`, else `trunk\n` as today. Defaults leave every other test's answers unchanged.

```js
test('#6619 on a private repository whose plan has no rulesets the rules reads are answered 403, counted apart, and the proof is green; on a public one they fail', async (t) => {
  const w = setup(t); w.planRules = true; w.private = true;
  const r = await proofRun(w);
  assert.equal(r.code, 0, r.out.join('\n'));
  assert.ok(r.out.some((l) => l === '  ' + 'read the rules on the default branch'.padEnd(44) + '1/3 ok, 2 answered 403 (the plan allows no rulesets on this repository)'), r.out.join('\n'));
  assert.equal(r.out[r.out.length - 1], 'identity proof: green');
  const pub = setup(t); pub.planRules = true; pub.private = false;
  const r2 = await proofRun(pub);
  assert.equal(r2.code, 1);
  assert.ok(lineOf(r2, 'FAILED: read the rules of a branch'), r2.out.join('\n'));
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test tests/engine-identity-proof.test.js`
Expected: FAIL — the private run prints `FAILED: read the rules of a branch`.

- [ ] **Step 3: Implement `answeredPlan`**

In `c.step`'s catch, after the `answered404` branch: when `answeredPlan !== null` and `pulls.planAllowsNoRules(c.github, c.slug, err)` → `g.nPlan++`, push the note once, return `null`; a throw from the predicate is the step's failure (`c.fail(call, thatErr)`). The group starts with `nPlan: 0` (:610); the group line appends `, {nPlan} answered 403` after the 404 part, the notes printed as today. The rules group passes `{ answeredPlan: PLAN_NOTE }` to `read the rules of a branch`, and to `read a ruleset` alongside its existing `answered404` (the stand-in id's read answers the same 403). `const PLAN_NOTE = 'the plan allows no rulesets on this repository';`

Docs, `docs/engine-setup.md`:
- After step 9 of the first day: on a private repository whose owner's plan has no rulesets, GitHub refuses the rules reads with a 403 naming the upgrade; `engine check` prints both "may" lines as `the plan allows no rulesets on this repository` and ok, since no rule there can refuse the engine. The same 403 on a public repository, or any other 403, still prints `could not be read`.
- At the scratch repository's ruleset bullet and the paragraph after the sample: such a repository cannot hold the ruleset; the proof prints the rules line as `1/3 ok, 2 answered 403 (the plan allows no rulesets on this repository)`, those two reads left out of `{ok}`, and is still green.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-identity-proof.test.js tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/check.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tools/engine-identity-proof.js tests/bin-lib/engine/engine-world.js tests/engine-identity-proof.test.js docs/engine-setup.md
git commit -m "Count the plan 403 apart in the identity proof, and document it — engine check on a plan without rulesets (refs #6619)"
```

## Spec coverage

| Spec item | Where |
|---|---|
| Deliverable 1 | Task 1 |
| Deliverable 2 (older-style read) | Global Constraints: `branches/{b}` answers 200, no plan 403 — stated in the PR body |
| Deliverable 3 (identity proof) | Task 2 |
| Deliverable 4 (docs) | Task 2 Step 3 |
| AC1.1 | Task 1 test `#6619 AC1.1` (block code 0 is the check's exit code for the identity block) |
| AC2.1 | Task 1 test `#6619 AC2.1` |
| AC3.1 | Task 1 test `#6619 AC3.1` |
| AC4.1 | Waived AC4.1: a live `engine check` in the thn-inc/dispatch master checkout, run centrally by the build after the tasks (not a task step); its output is quoted in the PR |
| AC5.1 | Common Step 5 final verification (`npm test`) |

## Self-review

- Spec coverage: every Deliverable and AC above has a row.
- Placeholders: none; the `…` test bodies name their inputs and assertions in the trailing comments.
- Types: `planAllowsNoRules(github, slug, err)` is the same signature in both tasks.
