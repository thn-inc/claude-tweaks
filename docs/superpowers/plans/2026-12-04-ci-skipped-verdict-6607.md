# CI-skipped verdict (#6607) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** verify.js recognises a CI job skipped under a template name as the declared job, names a skip by what is known, and, when the project sets `"ciSkipped": "not-needed"`, takes a skip in a successful run on a ready PR as CI's verdict instead of running the suite locally.

**Architecture:** `plugin/bin/lib/verify/ci-source.js` gains a pure template-name matcher, three skip outcomes and one extra REST read (the PR's ready-for-review events) that runs only when a verdict is still possible. `declaration.js` parses one new top-level key. `verify.js` passes the key through and reports the new outcome. Two skill documents and their conformance pins follow the renamed reason.

**Tech Stack:** Node 18+ CommonJS, `node --test`, `gh api` (REST only) through the module's injectable runner.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T210415-spec-6607/work/6607-spec.md`

Scope keywords: ci-job-skipped, ci-job-not-found

Waived AC13.1: the whole suite runs at the build's final verification and in the PR's CI, not inside a task.

## Global Constraints

- The new key is top-level: `"ciSkipped": "not-needed"`. Never a key inside a `ci` source (`CI_KEYS` rejects unknown keys there, and installed older builds read committed declarations).
- Reasons, exact strings: `ci-job-skipped`, `ci-job-skipped-on-draft`, `ci-job-skipped-before-ready`, `ci-job-not-found` (unchanged).
- stdout line, exact: `CI: {suite} — not needed per {workflow} / {job} run {id} on HEAD (skipped, {url})` (drop `, {url}` when the run has no `html_url`, as the existing `taken from` line does).
- `ci-source.js` stays REST-only with gh's `{owner}/{repo}` path placeholders. `tests/bin-lib/verify/ci-source.test.js`'s test `only REST endpoints with {owner}/{repo} placeholders are called (#4347)` pins it.
- Ready-event read, exact argv (run once against real PRs on 2026-12-04, see Task 1): `['api', 'repos/{owner}/{repo}/issues/{n}/timeline?per_page=100', '--paginate', '--jq', '.[] | select(.event == "ready_for_review") | .created_at']`, `{n}` being `Number(pr.number)`. The query parameter is in the path, so the call stays a GET.
- Every `gh` call in `ci-source.js` goes through the module's own `gh`/`ghJson` wrappers inside `fetchCiVerdict` (timeout bound, three-attempt retry on a timeout, `gh-unavailable` on `ENOENT`). No new `execFileSync` site.
- Commit message style: `{Verb} {what} — {detail}`, ending with the line `Claude-Session: https://claude.ai/code/session_011SMTg9jr82nte75YeSWFob`. Reference the record as `refs #6607`, never a closing keyword.
- Tests: add to the existing test files named in each task, sized like their neighbours. Use `scratchDir` from `tests/helpers/tmp-dir` as those files do.
- Project maturity is `established`: for any task modifying pre-existing behavior, write a full characterization test covering edge cases before changing it — published or external consumers may depend on them.
- Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same.

Governing project skills, quoted:

- `.claude/skills/verify-scope-rule-kind` (Adding a top-level behavior key): "**`declaration.js` validates the value and any key it depends on.** `localRuns` accepts only `"on-request"` and is an error without a `ci` block; the parsed declaration always carries the key (`null` when absent), pinned in `tests/bin-lib/verify/declaration.test.js`. A top-level key needs no compatibility value, since an older reader ignores it." and "**Every reader of the parsed declaration, not only `verify.js`.** `git grep -l readDeclaration -- plugin/bin tools` lists them". That grep lists `acceptance-packet.js`, `init-verify-scope.js`, `lib/init/ci-workflow-review.js`, `lib/init/verify-scope-starter.js`, `lib/review-context/size-proxy.js`, `qa-stamp.js`, `residue.js`, `verify.js`, `tools/run-tests.js`. Only `verify.js` acts on `ciSkipped` (it hands it to `fetchCiVerdict`); the others read rules, suites or `localRuns` and need no change. `/init` does not offer the key (that is #6452's ground).
- Same skill, site list: "the `ci` subset, `ciEventEntries`, is hand-listed the same way, so a new CI entry field also touches `tests/bin-lib/verify/ci-cli.test.js`'s event `deepStrictEqual` pins". Decision: `notNeeded` is written only when true (`notNeeded: true`), on the `ci` object and on the event entry, so every existing pin stays as it is. `plugin/bin/lib/timing/derive.js` copies the event's `ci` array whole and needs no change.
- Same skill: "**Every unreadable or unprovable input falls back to the full command with a named reason.** Add the reason to the `fallback` vocabulary and to the doc's reason table in the same change." Task 3 adds both new reasons to the table.
- `.claude/skills/gh-api-module-pattern`: "Tests never touch real `gh`: fake runners branch on the `args` shape … and `throw new Error('unexpected ' + args.join(' '))` on anything unhandled — a wrong endpoint fails loudly instead of passing silently. Record values inside the runner, assert after it returns." and "**Any `-f`/`-F` field flips `gh api`'s default method from `GET` to `POST`.** … a REST *read* that needs a query parameter … puts the parameter in the path".
- `.claude/skills/suite-slot-test-env`: "A helper that spawns `verify.js` and is given no env defaults the child to `{ ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }`, never bare `process.env`" — Task 2's CLI tests use the file's existing `fakeGhEnv`, which already does this.

## Review Focus

- Two listed jobs share one template name (`Test (${{ matrix.package }})` twice): the first skipped one is used; the outcome is the same as with one. (Task 1 test.)
- A PR marked ready, then converted back to a draft: the draft check decides (`ci-job-skipped-on-draft`) even though a ready event exists. (Task 1 test.)
- Several ready events: the latest one is the bound. (Task 1 test.)
- A job name with `${{` and no closing `}}` is literal text, never a template. (Task 1 test.)
- A not-needed verdict's log holds no test counts: a run after an earlier counted pass still exits 0. (Task 2 test.)

---

### Task 1: The CI reader — template match, skip reasons, the not-needed verdict

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/ci-source.js`
- Test: `tests/bin-lib/verify/ci-source.test.js`
- Create: `perf/ci-job-template-linearity.test.js`

**Interfaces:**
- Produces: `matchesJobTemplate(templateName: string, declared: string): boolean`, exported from `ci-source.js`.
- Produces: `fetchCiVerdict({ …, ciSkipped = null })` — a new optional argument, `'not-needed'` or `null`.
- Produces on the returned `ci` object: `notNeeded: true` only on a not-needed verdict (the key is absent otherwise); `conclusion: 'skipped'`; `fallback` one of the reasons above.
- Produces on a not-needed verdict: `{ used: true, ci, result: { name: suite, command: 'ci: {workflow} / {job} — run {id} (skipped: not needed)', exitCode: 0, durationMs: 0, logPath, notNeeded: true } }`. The log file `{logDir}/{suite}.log` is one line naming the run URL (the run id when there is no URL), the listed job name and that CI skipped it as not needed; no job-log request is made.

Decisions the code must follow:

1. `matchesJobTemplate`: split `templateName` into literal parts around each `${{ … }}` expression by scanning with `indexOf('${{')` / `indexOf('}}')` (an opening with no close is literal text). No expression found → `false`. Otherwise `declared` must start with the first part and end with the last part without the two overlapping, each expression must stand for at least one character, and the middle parts must be found left to right, each search starting one past the previous match. Build no `RegExp` from either name. There is no length cap: the whole match is worst-case linear in the two names' lengths, so the middle-part search is a linear-time substring search written in this module (Knuth–Morris–Pratt or equivalent), never `String.prototype.indexOf`, whose worst case is not linear (a part `'b' + 'a'.repeat(k)` searched in `'a'.repeat(n)`).
2. Job lookup in the poll loop: exact name first, as today. Only when the run is `completed` and no job has the exact name, take the first job with `status: 'completed'`, `conclusion: 'skipped'` and `matchesJobTemplate(job.name, source.job)`. Neither found in a completed run → `ci-job-not-found`, as today.
3. A verdict is possible only when `ciSkipped === 'not-needed'` and the PR is provably not a draft: `pr.draft === false`, read from the `commits/{sha}/pulls` entry already fetched. A missing or non-boolean `draft` proves nothing and never allows a verdict. A skipped job in a run that is not yet `completed` keeps the loop polling only when a verdict is possible; otherwise it ends the wait at once, as today.
4. After the loop, for `job.conclusion === 'skipped'`, in this order:
   - `pr.draft === true` → `ci-job-skipped-on-draft`.
   - `pr.draft !== false` (missing or not a boolean), or `ciSkipped !== 'not-needed'`, or `run.status !== 'completed'`, or `run.conclusion !== 'success'` → `ci-job-skipped`.
   - Read the ready events (Global Constraints argv, through the `gh` wrapper). Any thrown read (`gh-unavailable` included), or any output line that `Date.parse` cannot read → `ci-job-skipped-before-ready`. No lines → the PR was never a draft; the run counts. Otherwise the bound is the latest event; `Date.parse(run.created_at)` unreadable or earlier than the bound → `ci-job-skipped-before-ready`.
   - Else the not-needed verdict.
5. Every other conclusion keeps today's handling (`ci-run-cancelled`, `ci-job-{conclusion}`, success, failure).

Probe record (2026-12-04, real `gh`): the ready-event argv against `thn-inc/dispatch` PR 3048 printed `2026-12-04T20:11:43Z` (its inert-skip run 47416083031 has `created_at` `2026-12-04T20:11:46Z`, conclusion `success`; its draft-time run 47416023669 has `created_at` `2026-12-04T20:11:25Z`, conclusion `cancelled`); against `thn-inc/claude-tweaks` PR 6608, a draft never marked ready, it printed nothing and exited 0. `repos/thn-inc/dispatch/commits/529ec779c932/pulls` returned `draft: false` on the PR entry. Run 47416083031's job list: `changes` success, `static` skipped, `Test (${{ matrix.package }})` skipped twice, `Test (${{ matrix.package }}, shard ${{ matrix.shard }}/${{ matrix.total }})` skipped.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/verify/ci-source.test.js`, using the file's `fakeGh`, `clock`, `call`, `PULLS`, `PR`. Add fixtures: pulls routes with `draft: true` and with `draft: false` (every verdict-path test uses the `draft: false` one; the file's existing `PULLS` has no `draft` field and stays as it is); a runs route whose run carries `conclusion` and `created_at`; a jobs route listing `{ name: 'changes', conclusion: 'success' }` and `{ id: 77, name: 'Test (${{ matrix.package }})', status: 'completed', conclusion: 'skipped' }`; a timeline route (`/\/issues\/7\/timeline\?per_page=100$/`) returning a string of lines. `TEMPLATE_SOURCE = { workflow: 'test.yml', job: 'Test (packages/core)', waitSeconds: 60, pollSeconds: 20 }`.

  - `'AC1.1: a skipped matrix job under its template name is ci-job-skipped, not ci-job-not-found'` — success run, template job skipped, no `ciSkipped`, PR not draft → `v.ci.fallback === 'ci-job-skipped'`, `v.ci.jobId === 77`.
  - `'AC2.1: the same run on a draft PR is ci-job-skipped-on-draft'` and `'AC2.2: an exact-name skipped job on a draft PR is ci-job-skipped-on-draft'`.
  - `'AC3.1: a declared name no listed job instantiates stays ci-job-not-found'` — `Tset (packages/core)` and `Test (packages/core) extra` against the template job.
  - `'AC3.2: a template-named job that is not skipped is never matched'` — same job with `conclusion: 'success'` → `ci-job-not-found`.
  - `'AC4.1: under ciSkipped a skipped job in a successful run on a never-draft PR is the verdict'` — twice (template name, exact name), timeline route returns `''`: `v.used === true`, `v.result.exitCode === 0`, `v.result.durationMs === 0`, `v.ci.conclusion === 'skipped'`, `v.ci.notNeeded === true`, `v.ci.fallback === null`, no call matching `/\/logs/`, and the log file contains `https://example.test/runs/41`.
  - `'AC5.1: a run created before the ready event is ci-job-skipped-before-ready'` — timeline `'2026-12-04T20:11:43Z\n'`, run `created_at: '2026-12-04T20:11:25Z'`.
  - `'AC5.2: a run created at or after the ready event is the verdict'` — `created_at` `'2026-12-04T20:11:43Z'` and `'2026-12-04T20:11:46Z'`.
  - `'AC5.3: a failed or unreadable ready-event read is ci-job-skipped-before-ready'` — the route throws `new Error('HTTP 502')`; and the route returns `'not-a-date\n'`; and a ready event exists but the run has no `created_at`.
  - `'AC6.1: a skipped job in a run that did not conclude success is ci-job-skipped'` — run `conclusion: 'failure'`, key set, PR not draft; assert no timeline call.
  - `'AC7.1: under the key a draft PR is ci-job-skipped-on-draft with no ready-event request'` — pulls `draft: true`, timeline route present and returning a ready event; assert the reason and that no call matches `/timeline/`.
  - `'AC8.1: without the key no ready-event request is made and a skip is never a verdict'` — verdict-eligible fixtures, `ciSkipped` omitted → `ci-job-skipped`, no `/timeline/` call.
  - `'a PR entry with no draft field never gets the verdict'` — key set, successful run, skipped job, the file's existing `PULLS` (no `draft`) → `ci-job-skipped`, no `/timeline/` call; the same with `draft: null`.
  - `'a gh that disappears before the ready-event read is ci-job-skipped-before-ready'` — the timeline route throws an error with `code: 'ENOENT'`.
  - `'a skipped job in a run still in progress waits for the run only when a verdict is possible'` — exact-name skipped job; the runs route returns `status: 'in_progress'` first and `completed`/`success` on the second hit. With the key and a ready PR: verdict after two run reads. Without the key: `ci-job-skipped` after one run read.
  - `'two jobs sharing one template name give the same outcome as one'`, `'the latest of several ready events is the bound'` (two lines; a run between them → before-ready).
  - `'AC11.1: matchesJobTemplate matches literal parts in order and builds no pattern from the names'` — `matchesJobTemplate('Test (${{ matrix.package }})', 'Test (packages/core)') === true`; `('Test (${{ a }}, shard ${{ b }}/${{ c }})', 'Test (apps/web, shard 1/3)') === true`; `('Test (a+b) [${{ x }}]', 'Test (a+b) [1]') === true` and `('Test (a+b) [${{ x }}]', 'Test (aab) [1]') === false`; `('Test (${{ x }})', 'Test ()') === false`; `('Test (${{ x', 'Test (${{ x') === false` (no expression); `('static', 'static') === false`; a long pair matches correctly (`'Test (${{ x }})'` against `'Test (' + 'p'.repeat(5000) + ')'` is `true`; with the closing `)` removed from the declared name it is `false`); `('a${{x}}ba${{y}}c', 'aXbaYc') === true` and `('a${{x}}ba${{y}}c', 'aXbYc') === false` (the middle part must be found whole).
  - Extend the existing REST-only test's fixture set with one verdict run so its loop also covers the timeline call.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/verify/ci-source.test.js`
Expected: FAIL — `matchesJobTemplate is not a function`, and `'ci-job-not-found' !== 'ci-job-skipped'` in the AC1.1 test.

- [ ] **Step 3: Implement** in `plugin/bin/lib/verify/ci-source.js` per the five decisions above. Update the header comment's "nothing here ever reports a pass it did not read from a completed, successful CI job at exactly HEAD" sentence to name the second exception (the declared not-needed verdict). Export `matchesJobTemplate`.

- [ ] **Step 4: Write `perf/ci-job-template-linearity.test.js`**, modelled on `perf/ci-log-controls-linearity.test.js` (same header comment form, `performance.now()` timing): time the shapes a non-linear search is slow on, at growing sizes, and assert each call returns the expected boolean in under 1,000 ms: the template `'P${{x}}b' + 'a'.repeat(k) + '${{y}}S'` against `'P' + 'a'.repeat(2 * k) + 'S'` for `k` of 100,000, 200,000 and 400,000 (expected `false`; a quadratic search needs tens of billions of comparisons at the largest size); `'a${{x}}'.repeat(50000) + 'z'` against `'a'.repeat(200000) + 'z'` (expected `true`); and `'${{x}}'.repeat(100000)` against `'a'.repeat(100000)` (expected `true`).

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/verify/ci-source.test.js` then `node --test perf/ci-job-template-linearity.test.js`
Expected: PASS, 0 failures in both.

- [ ] **Step 6: Prove each guard.** For each of these, delete the guard in a scratch copy of the change, run the named test, see it fail, restore: the draft check (AC7.1), the run-conclusion check (AC6.1), the ready-event bound (AC5.1), the key check (AC8.1), the skipped-conclusion condition on the template match (AC3.2). Report the five red results in the task reply; commit nothing from this step.

- [ ] **Step 7: Commit**

```bash
git add plugin/bin/lib/verify/ci-source.js tests/bin-lib/verify/ci-source.test.js perf/ci-job-template-linearity.test.js
git commit -m "Read a skipped CI job as skipped, and as CI's verdict under ciSkipped — refs #6607"
```

### Task 2: The declaration key and verify.js's report of the verdict

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/declaration.js`
- Modify: `plugin/bin/verify.js`
- Test: `tests/bin-lib/verify/declaration.test.js`
- Test: `tests/bin-lib/verify/ci-cli.test.js`

**Interfaces:**
- Consumes: Task 1's `fetchCiVerdict({ …, ciSkipped })`, `ci.notNeeded` and `result.notNeeded`.
- Produces: a not-needed check's table row has the Summary `not needed: CI skipped the job` and carries no `countsFamily`, so no `counts unparsed` caveat is printed for a suite that deliberately did not run (`enrich` in `verify.js` reads `result.notNeeded`, never the log text).
- Produces: `decl.ciSkipped` — `'not-needed'` or `null`, always present on a parsed declaration.
- Produces: the stdout line in Global Constraints; `notNeeded: true` on the verify event's `ci` entry only when it applies (`ciEventEntries`).

- [ ] **Step 1: Write the failing declaration tests** in `tests/bin-lib/verify/declaration.test.js`, beside the `localRuns` tests and using their `readJson`, `EXAMPLE`, `LOCAL_RUNS_CI`:

  - `'AC9.1: ciSkipped "not-needed" beside a ci block parses'` — `decl.ciSkipped === 'not-needed'`.
  - `'AC9.2: any other ciSkipped value, and the key with no ci block, fail naming the key'` — for `'needed'`, `true`, `null`, `''`: `errors` deep-equals ``[`ciSkipped: must be "not-needed" when present, got ${JSON.stringify(bad)}`]``; with no `ci` block: `['ciSkipped: needs a ci block — "not-needed" reads a CI job the workflow skipped as its verdict, and no suite declares a ci source']`.
  - `'AC9.3: an absent ciSkipped parses to null'` — with and without a `ci` block.
  - `'AC9.4: an unknown key inside a ci source still fails'` — `ci: { tests: { workflow: 'test.yml', job: 'test', ciSkipped: 'not-needed' } }` → an error starting `ci.tests: unknown key(s) "ciSkipped"`.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test tests/bin-lib/verify/declaration.test.js`
Expected: FAIL — `undefined !== 'not-needed'` in the AC9.1 test.

- [ ] **Step 3: Implement the key** in `plugin/bin/lib/verify/declaration.js`, directly after the `localRuns` block and in its form (same comment form naming #6607 and why the key is top-level); add `ciSkipped` to the returned `decl`.

- [ ] **Step 4: Run the declaration tests to verify they pass**

Run: `node --test tests/bin-lib/verify/declaration.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Write the failing CLI tests** in `tests/bin-lib/verify/ci-cli.test.js`. Extend the file's `FAKE_GH` script: under `FAKE_GH_MODE=skipped` the jobs route returns each `FAKE_GH_JOBS` name with `conclusion: 'skipped'`, the run carries `conclusion: 'success'` and `created_at: '2026-10-25T17:27:00Z'`, and the route `issues/7/timeline?per_page=100` prints `process.env.FAKE_GH_READY || ''`; in that mode the pulls entry carries `draft: false`, or `draft: true` under `FAKE_GH_DRAFT=1`. Existing modes keep their output byte for byte.

  - `'AC10.1: under ciSkipped a not-needed verdict runs no suite, prints the not-needed line, and stamps a CI-sourced pass'` — `repoWith({ declExtra: { ciSkipped: 'not-needed' } })`, mode `skipped`, `--cmd` with `localMarkerCmd(marker)`: exit 0; the marker file does not exist; stdout matches `/^CI: tests — not needed per test\.yml \/ test run 41 on HEAD \(skipped, https:\/\/example\.test\/runs\/41\)$/m`; `reportOf(r).ci[0]` has `used: true`, `notNeeded: true`, `conclusion: 'skipped'`; `stampOf(r).source === 'ci'`; the calls file holds no `/logs` line.
  - `'AC10.2: the same holds under localRuns "on-request"'` — `declExtra: { ciSkipped: 'not-needed', localRuns: 'on-request' }`: exit 0 (not 3), marker absent, the same stdout line.
  - `'under the key a draft PR still runs the suite here and names ci-job-skipped-on-draft'` — `FAKE_GH_DRAFT=1`: exit 0, the marker exists, stdout has `CI: tests — ran locally (ci-job-skipped-on-draft)`, stderr has `CI could not answer suite "tests" (ci-job-skipped-on-draft) — running it on this machine`.
  - `'without the key a skipped job runs the suite here as ci-job-skipped and asks for no ready event'` — no `ciSkipped`: marker exists, `ran locally (ci-job-skipped)`, the calls file holds no `timeline` line.
  - `'the verify event carries notNeeded only on a not-needed verdict'` — with a run dir (`ciRunDir`, `--run`): the event's `ci` deep-equals `[{ suite: 'tests', used: true, fallback: null, dirtyExempt: null, notNeeded: true }]`.
  - `'a not-needed verdict after an earlier counted pass exits 0 and prints no counts caveat'` — run once in mode `green` with a real CI log (`ciLogOf(r, ['tests/ok.test.js'])`), commit one more file on the branch, run again in mode `skipped` with the key: exit 0; stdout has no line matching `/counts unparsed/`; the table row for `tests` matches `/\| tests \| pass \| [^|]* \| not needed: CI skipped the job \|/`; `reportOf(r).checks.tests` has no `countsUnparsed` key (the field the report writes for an unparsed count; `countsFamily` itself is always stripped before the report is written, so asserting on it could never fail).

- [ ] **Step 6: Run them to verify they fail**

Run: `node --test tests/bin-lib/verify/ci-cli.test.js`
Expected: FAIL — the AC10.1 test's marker file exists (the suite ran locally) and stdout lacks the `not needed per` line.

- [ ] **Step 7: Implement in `plugin/bin/verify.js`**: pass `ciSkipped: decl.ciSkipped` in the `fetchCiVerdict` call; in the stdout loop over `ciAttempts`, print the Global Constraints line for an attempt with `notNeeded`; in `ciEventEntries`, add `notNeeded: true` only when the attempt carries it; in `enrich`, give a `result.notNeeded` check the Summary above and no `countsFamily`. Extend the comment block above the CI loop with one sentence for #6607.

- [ ] **Step 8: Run the CLI tests to verify they pass**

Run: `node --test tests/bin-lib/verify/ci-cli.test.js`
Expected: PASS, 0 failures (every pre-existing test in the file included).

- [ ] **Step 9: Commit**

```bash
git add plugin/bin/lib/verify/declaration.js plugin/bin/verify.js tests/bin-lib/verify/declaration.test.js tests/bin-lib/verify/ci-cli.test.js
git commit -m "Add the ciSkipped declaration key and report the not-needed verdict — refs #6607"
```

### Task 3: Documents and their conformance pins

**Role:** integration

**Files:**
- Modify: `plugin/skills/test/ci-source.md`
- Modify: `plugin/skills/_shared/ci-skips-drafts.md`
- Modify: `docs/journeys/skip-ci-on-draft-prs-5153.md`
- Modify: `docs/journeys/take-the-full-suite-verdict-from-ci-4347.md`
- Test: `tests/ci-skips-drafts-conformance.test.js`

Headroom (measured on the merge base): `plugin/skills/test/ci-source.md` is 9,255 bytes and `plugin/skills/_shared/ci-skips-drafts.md` 7,790 bytes, against the 52,500-byte rail.

Sweep (the retirement and behavior-change sweeps): `git grep -n -e 'ci-job-skipped' -e 'ci-job-not-found' -e 'no job named' -e 'job-level skip' -e 'after one poll' -- plugin docs/journeys .claude/skills tests ':!plugin/bin/lib/verify/ci-source.js'` printed, on the merge base: `plugin/skills/test/ci-source.md` lines 62 and 76; `plugin/skills/_shared/ci-skips-drafts.md` line 51; `docs/journeys/skip-ci-on-draft-prs-5153.md` line 33; `docs/journeys/take-the-full-suite-verdict-from-ci-4347.md` line 26 ("every verify falls back with `ci-job-skipped` after one poll"); `tests/ci-skips-drafts-conformance.test.js` lines 58 and 161; `tests/bin-lib/verify/ci-cli.test.js` lines 520 and 544 and `tests/bin-lib/verify/ci-source.test.js` line 139 (all three pin `ci-job-not-found` for a job that is truly absent and stay as they are); and `tests/bin-lib/wait-for/cli.test.js` line 139 (unrelated: another CLI's "after one poll"). `ci-source.md` line 64 (the `ci-job-{conclusion}` row) names `skipped` without the reason literal and is edited too. The existing pins are `/ci-job-skipped/` and `` /`ci-job-skipped`/ ``; the first also matches the new reason, so it must become the exact new literal.

- [ ] **Step 1: Write the failing tests** — change the pins first, in `tests/ci-skips-drafts-conformance.test.js`: line 58's pattern becomes `/ci-job-skipped-on-draft/` with the label `coexistence: a job-level draft skip falls back on ci-job-skipped-on-draft`; line 161's becomes `` /`ci-job-skipped-on-draft`/ `` with the label `ci-source: a job-level draft skip falls back on ci-job-skipped-on-draft`. Then add three tests beside `CI_SOURCE_FACTS`:

  - `'AC12.1: ci-source.md documents the ciSkipped key, both new reasons and the not-needed line'` — the whole file text matches each of: `` /"ciSkipped": "not-needed"/ ``, `` /\| `ci-job-skipped-on-draft` \|/ ``, `` /\| `ci-job-skipped-before-ready` \|/ ``, `/not needed per \{workflow\} \/ \{job\} run \{id\} on HEAD \(skipped, \{url\}\)/`.
  - `'AC12.2: ci-skips-drafts.md names ci-job-skipped-on-draft as the reason a job-level draft skip gives'` — its Coexistence section matches `` /falls back on `ci-job-skipped-on-draft` after one poll/ ``.
  - `'AC12.3: no document says a job-level draft skip falls back on plain ci-job-skipped'` — reads the four documents above and asserts none matches ``/falls back (?:on|with) `ci-job-skipped`/`` (the closing backtick directly after `skipped` keeps the new reason from matching). Give it a go-red control in the same test: the same assertion function, run over the text `` falls back on `ci-job-skipped` after one poll ``, must throw.

- [ ] **Step 2: Run the conformance file to verify it fails**

Run: `node --test tests/ci-skips-drafts-conformance.test.js`
Expected: FAIL — the coexistence and ci-source draft-skip pins and the AC12.1 test.

- [ ] **Step 3: Edit the documents.**

  `plugin/skills/test/ci-source.md`:
  - After the "Local runs on request" section, add a section `## A job CI skipped` that states, in the file's own voice: the key and its one value; validation (only that value, needs a `ci` block, errors start `ciSkipped:`, top-level so an older build ignores it); what it declares (when this project's CI skips a declared job in a successful run, CI decided the suite was not needed for the change — do not set it when a job-level `if:` skips for any other reason, such as a label or an actor); the three conditions for the verdict (run completed with conclusion `success`; PR not a draft; run created at or after the PR's last ready-for-review event, any run when it was never a draft); what the verdict does (suite does not run here, counts as a CI-sourced pass, no job log is downloaded, the suite's log names the run; under `localRuns: "on-request"` it is a verdict, not exit 3); that a matrix job skipped by a job-level `if:` is listed under its unexpanded name and is matched to the declared name through its literal parts; and that on a draft PR a skip is never a verdict.
  - Fallback reasons table: change the `ci-job-not-found` cause to "The completed run has no job named `job`, and no skipped job whose template name the declared name fits."; add rows for `ci-job-skipped-on-draft` ("The declared job was skipped and the PR is a draft.") and `ci-job-skipped-before-ready` ("Under `ciSkipped`, the run was created before the PR was last marked ready, or the ready event could not be read."); keep the `ci-job-{conclusion}` row and say `skipped` there means a skip that is not a verdict.
  - The stdout paragraph: add the `not needed per` line.
  - "CI that skips draft PRs": the job-level draft skip now falls back on `` `ci-job-skipped-on-draft` `` after one poll.

  `plugin/skills/_shared/ci-skips-drafts.md`, Coexistence paragraph: "every verify falls back on `ci-job-skipped-on-draft` after one poll"; add one sentence that `ciSkipped` (`test/ci-source.md`) never reads a draft-time skip as a verdict.

  `docs/journeys/skip-ci-on-draft-prs-5153.md` line 33 and `docs/journeys/take-the-full-suite-verdict-from-ci-4347.md` line 26: the same reason rename, nothing else.

- [ ] **Step 4: Run the conformance file and the skill-prose suites that read these files**

Run: `node --test tests/ci-skips-drafts-conformance.test.js`
Expected: PASS, 0 failures.

Then run: ``git grep -n -F -e 'falls back on `ci-job-skipped`' -e 'falls back with `ci-job-skipped`' -- plugin docs tests .claude/skills ':!docs/superpowers/plans' ':!docs/plans/*-ledger.md' ':!.claude-tweaks/pipelines'``
Expected: no output. (Control, run on the merge base on 2026-12-04: the command printed four lines — `docs/journeys/skip-ci-on-draft-prs-5153.md:33`, `docs/journeys/take-the-full-suite-verdict-from-ci-4347.md:26`, `plugin/skills/_shared/ci-skips-drafts.md:51` and `plugin/skills/test/ci-source.md:76`; the exclusions were added per #4579.)

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/test/ci-source.md plugin/skills/_shared/ci-skips-drafts.md docs/journeys/skip-ci-on-draft-prs-5153.md docs/journeys/take-the-full-suite-verdict-from-ci-4347.md tests/ci-skips-drafts-conformance.test.js
git commit -m "Document ciSkipped and the renamed draft-skip reason — refs #6607"
```
