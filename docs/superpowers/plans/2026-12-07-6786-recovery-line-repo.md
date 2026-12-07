# Recovery line names the repository for the release hook wait — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `wait-for.js ci --run` takes `--repo {owner}/{repo}` and reads that repository's run; the release skill's still-running recovery prints that form plus an operator line `gh run view {databaseId} --repo {owner}/{repo}`.

**Architecture:** `--repo` is parsed in `plugin/bin/lib/wait-for/index.js`, carried on the `ci` target's `--run` query, and used by `plugin/bin/wait-for.js`'s `runner` to read `repos/{owner}/{name}/actions/runs/{id}` with the owner and name written into the path (never the `{owner}/{repo}` placeholder, which gh expands from its own base repository) through a getter keyed on that explicit repo. The release skill and its conformance pin then name both lines.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-07T093241-spec-6786/work/6786-spec.md` (record #6786; owner's decision 2026-12-07: option (a) plus an operator line)

Scope keywords: wait-for.js" ci --run, still running; recover

## Global Constraints

- Every recovery command `release/execute.md`'s summary prints names `{owner}/{repo}` explicitly, the wait-for one included.
- No recovery line names `gh run watch` or a polling loop.
- `--repo` applies to `ci --run` only; `ci --pr`, `agents` and `pid` reject it.
- A `ci --run` call without `--repo` behaves exactly as today (same query shape `{ run }`, same `repos/{owner}/{repo}/actions/runs/{id}` path, same getter).

## Review Focus

1. `--repo` with a malformed value (`widgets`, `a/b/c`, `-x`, `acme/`) — exit 2 with an error naming `--repo`, never a read of some other repository. Test in Task 1.
2. `--repo` on `ci --pr` — exit 2 (`--repo is only for ci --run`), not silently ignored. Test in Task 1.
3. The explicit path must not keep the `{owner}/{repo}` placeholder: gh's own base-repo resolution would re-introduce the fork-layout bug. Test in Task 1 asserts the gh argv.
4. Two calls in one process with different `--repo` values must not share one getter (its cache key is the repository). Covered by keying `getterFor`'s map on the repo; a review point, not a test (a test reaching `getterFor` with a repo would use the real home cache and the machine's agent).
5. The release text keeps exactly one still-running PARTIAL line, and the operator line sits directly under it. Test in Task 2.

## Spec coverage

| AC clause | Task | Test |
|---|---|---|
| AC1.1 | 2 | `assertRecoverWait` pins `--repo {owner}/{repo}` on both still-running recover commands |
| AC2.1 | 2 | `!t.includes('gh run watch')` |
| AC3.1 | 2 | `assertRecoverWait` pins the wait-for line and the operator `gh run view` line |
| AC4.1 | 1 | `realDeps.runner with a repo reads that repository's run` asserts `['api', 'repos/acme/widgets/actions/runs/5']` |
| AC5.1 | 2 | the replaced release-block conformance test pins both lines |

---

### Task 1: `wait-for.js ci --run --repo`

**Files:**
- Modify: `plugin/bin/lib/wait-for/index.js` (`USAGE` ~line 61-110, `TARGET_FLAGS` ~line 114, `parseArgs` ~line 120-170, `ci.poll`'s `let query = { run: opts.run }` ~line 251)
- Modify: `plugin/bin/wait-for.js` (header usage comment line 4, `getterFor`, `runner`)
- Modify: `docs/plugin-structure.md:392` (the `wait-for.js` usage row: add `[--repo <owner>/<name> (ci --run only)]`)
- Test: `tests/bin-lib/wait-for/cli.test.js`

**Interfaces:**
**Review risk:** high

- Produces: CLI `node bin/wait-for.js ci --run <id> --repo <owner>/<name>`; `parseArgs` returns `opts.repo` (string) only when given; the `--run` runner query is `{ run }` without `--repo` and `{ run, repo }` with it.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/wait-for/cli.test.js`, following the file's existing `scripted`/`callWith` and `runRealRunner` helpers:
  - `ci --run --repo: the runner query carries the repo`: `callWith(['ci', '--run', '99', '--repo', 'acme/widgets'], …)` with scripted `[{ status: 'completed', conclusion: 'success' }]` → exit 0, `queries` deepEqual `[{ run: '99', repo: 'acme/widgets' }]`.
  - `ci --run --repo: a malformed or misplaced --repo exits 2`: for each argv `['ci','--run','9','--repo','widgets']`, `['ci','--run','9','--repo','a/b/c']`, `['ci','--run','9','--repo','acme/']`, `['ci','--run','9','--repo','../..']`, `['ci','--run','9','--repo','acme/..']`, `['ci','--run','9','--repo','./x']`, `['ci','--pr','9','--repo','acme/widgets']`, `['pid','--pid','9','--repo','acme/widgets']` → exit 2, and the runner is never called. Message for the `--pr` case contains `--repo is only for ci --run`.
  - `realDeps.runner with a repo reads that repository's run, not gh's base repo`: hermetic, the #6658 way — give `pollRun` an optional fourth parameter `query` (default `{ run: 7 }`) passed to `realDeps.runner`, build `conditionalGetter({ repo: 'acme/widgets', env: {}, dir: scratchDir('ct-waitfor-repo-'), agent: false })`, script one `HTTP/2.0 200 OK` answer with `{ status: 'completed', conclusion: 'success', id: 7 }`, call `pollRun(getter, answers, seen, { run: 7, repo: 'acme/widgets' })` → returns `{ status: 'completed', conclusion: 'success' }` and `seen[0]` deepEqual `['api', '-i', 'repos/acme/widgets/actions/runs/7']` (no `{owner}` placeholder). The existing #6658 test (default query, `repos/{owner}/{repo}/actions/runs/7`) and the no-repo `runRealRunner` assertion at line ~630 stay unchanged. Never let a test reach `getterFor` with a repo: that getter uses the real home cache dir and asks the machine's agent.
  - The existing `AC5.3` assertion `assert.deepEqual(queries, [{ run: '99' }, { run: '99' }])` must stay green unmodified — it pins that a no-repo query has no `repo` key.
- [ ] **Step 2: Run** `node --test tests/bin-lib/wait-for/cli.test.js` — Expected: FAIL on the three new tests (`unknown flag: --repo` / args mismatch).
- [ ] **Step 3: Implement.**
  - `index.js`: add `'--repo': 'repo'` to `TARGET_FLAGS.ci` only (so `pid`/`agents` already reject it as an unknown flag). In `parseArgs`'s ci branch, after the exactly-one-of check: when `raw.repo` is set, error `--repo is only for ci --run` if `opts.pr` is set, error `--repo must be <owner>/<name>: ${raw.repo}` unless it matches `/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/` and neither segment is exactly `.` or `..`, else `opts.repo = raw.repo`. In `ci.poll`: `let query = opts.repo ? { run: opts.run, repo: opts.repo } : { run: opts.run };`. In `USAGE`, add a line under `ci --run <id>`: `  --repo <owner>/<name>  ci --run only: read that repository's run, not the cwd's`, and add `[--repo <owner>/<name>]` to the synopsis's flag list.
  - `wait-for.js`: `getterFor(cwd, env, repo)` — include `repo` in the map key and pass it as `ciGetter({ cwd, env, repo })` (omit the property when `repo` is undefined). In `runner`'s `--run` branch, the path is `repos/${query.repo}/actions/runs/${id}` when `query.repo` is set, else today's `repos/{owner}/{repo}/actions/runs/${id}`; the getter is `ghCache || getterFor(cwd, env, query.repo)`. An explicit-repo read is a cached conditional read that asks the machine's agent, as every explicit-`repo` getter already does (`conditional-get.js`: "an explicit `repo` always"); that is intended. The wait window stays keyed on the run id alone (`ci.key`'s `run:${opts.run}`): GitHub run ids are global, so two repositories never share one. Add `[--repo <owner>/<name>]` to the header usage comment.
  - `docs/plugin-structure.md:392`: add the flag to the usage synopsis and one clause: `ci --run --repo <owner>/<name>` reads that repository's run.
- [ ] **Step 4: Run** `node --test tests/bin-lib/wait-for/cli.test.js tests/bin-lib/wait-for/ci-endings.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/wait-for/index.js plugin/bin/wait-for.js docs/plugin-structure.md tests/bin-lib/wait-for/cli.test.js`; message `Add --repo to wait-for.js ci --run — reads the named repository's run, refs #6786`.

### Task 2: Release recovery lines name the repository

**Files:**
- Modify: `plugin/skills/release/execute.md:322` (the still-running PARTIAL line, inside the three-line PARTIAL block)
- Modify: `docs/journeys/wait-for-a-prs-ci-without-polling-6729.md:59` (its sentence naming the release recovery line)
- Test: `tests/release-block-prose-conformance.test.js:998-1005`

**Interfaces:**
- Consumes: Task 1's `ci --run <id> --repo <owner>/<name>` CLI form.

- [ ] **Step 1: Write the failing test.** Replace the Task 13 (#6729) block's helper and test with:
  - `assertRecoverWait(text)` matching `/hook is still running; recover: node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/wait-for\.js" ci --run \{databaseId\} --repo \{owner\}\/\{repo\}\n  operator, outside a Claude session: gh run view \{databaseId\} --repo \{owner\}\/\{repo\}\n/`.
  - Test `the still-running PARTIAL line recovers with wait-for.js ci --run --repo, and an operator line with gh run view --repo (#6786)`: `assertRecoverWait(live('plugin/skills/release/execute.md'))`; `!t.includes('gh run watch')`; exactly one match of `/hook is still running; recover:/g`; go-red: `assert.throws` on the pre-fix line `…hook is still running; recover: node "${CLAUDE_PLUGIN_ROOT}/bin/wait-for.js" ci --run {databaseId}\n` (no `--repo`, no operator line).
- [ ] **Step 2: Run** `node --test tests/release-block-prose-conformance.test.js` — Expected: FAIL on the new test.
- [ ] **Step 3: Edit `execute.md`.** Replace line 322 with exactly these two lines (the second indented two spaces, inside the same fenced block, directly under the first):
```
PARTIAL: v{version} is tagged and released but the release: published hook is still running; recover: node "${CLAUDE_PLUGIN_ROOT}/bin/wait-for.js" ci --run {databaseId} --repo {owner}/{repo}
  operator, outside a Claude session: gh run view {databaseId} --repo {owner}/{repo}
```
  Add no other prose: the operator line's own label carries the explanation. Headroom: `execute.md` is 48 174 bytes against `RAIL_BYTES` 52 500 (91.8%, near the ceiling); this edit adds about 110 bytes, so the remedy named up front is to add nothing beyond these two lines.
  Journey line 59: change `The release recovery line names \`wait-for.js ci --run {databaseId}\`.` to `The release recovery line names \`wait-for.js ci --run {databaseId} --repo {owner}/{repo}\`, with \`gh run view {databaseId} --repo {owner}/{repo}\` for an operator outside a session.`
  Verified once read-only on 2026-12-07: `gh run view 47792121818 --repo thn-inc/claude-tweaks` exits 0.
- [ ] **Step 4: Run** `node --test tests/release-block-prose-conformance.test.js` — Expected: PASS; and `wc -c plugin/skills/release/execute.md` — Expected: below 52500.
- [ ] **Step 5: Commit** `git add plugin/skills/release/execute.md docs/journeys/wait-for-a-prs-ci-without-polling-6729.md tests/release-block-prose-conformance.test.js`; message `Name the repository in the release hook recovery lines — wait-for --repo plus an operator gh run view, refs #6786`.

Out of scope (noted for wrap-up, not built here): `plugin/bin/lib/hooks/gh-read-gate.js`'s "use the wait" hint for a `gh run watch -R x` command still does not suggest `--repo` (`docs/hooks.md:178` says `wait-for.js` reads the cwd's repository, which stays true for `ci --pr`).
