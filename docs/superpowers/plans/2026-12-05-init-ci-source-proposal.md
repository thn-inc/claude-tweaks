# Init CI-Source Proposal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/claude-tweaks:init` proposes a `ci` block (and offers `localRuns` and `ciSkipped`) for `.claude-tweaks/verify-scope.json` from the PR workflow job that already runs a declared suite, and the CI workflow review reads workflows with YAML anchors and reports a `ci` source whose job is missing or skipped on another job's output.

**Architecture:** Two existing line-based workflow readers gain additive fields. A new pre-pass in `merge-verification.js` rewrites harmless anchors and aliases in the `jobs:` region to plain text, so the readers keep one behaviour. A new pure module lists the jobs a pull request run shows (reusable-workflow callees included); the review's three new checks and a new pure proposal module both sit on that list. `init-verify-scope.js` prints the proposal and applies it with `--apply`.

**Tech Stack:** Node 18+ (CI runs Node 20), `node --test`, no runtime dependencies, no YAML library.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T075223-spec-6452/work/6452-spec.md` (record #6452). Read it with this plan; the spec's Deliverables carry the exact detail and reason strings.

**Scope keywords:** `readWorkflowFacts`, `readWorkflowShape`, `readCiSources`, `reviewWorkflows`

## Global Constraints

- This record does not change `plugin/bin/verify.js`, `plugin/bin/lib/verify/ci-source.js` or `plugin/bin/lib/verify/declaration.js`. `matchesJobTemplate` is imported from `plugin/bin/lib/verify/ci-source.js`; no second template matcher is written.
- Called with no option, `readWorkflowShape` and `readWorkflowFacts` behave exactly as today: every existing field keeps its value for every existing input, and a `jobs:` region with any anchor or alias still gives `anchor or alias in jobs:`. Only the init modules read the normalised text. `/claude-tweaks:ci-health` (`plugin/bin/lib/ci-audit/`, `plugin/bin/ci-audit.js`) gets no verdict change.
- The proposal and the review never read run history, never call `gh`, never spawn a process.
- Workflow files are read only through `readWorkflowSet` (`plugin/bin/lib/init/ci-workflow-review.js`). No new bare `fs.existsSync` / `fs.realpathSync` / `fs.statSync` in `plugin/bin/` (`tests/path-guard-conformance.test.js`); read a file with read-and-catch.
- `--apply` adds members and never changes or removes an existing value. `ciSkipped` is never written without being named in `--apply`.
- Fixtures are written in the tests from the shapes in the spec's Current State. No committed test reads another repository. The read-only probes against sibling repositories in Tasks 2 and 6 are run by the orchestrating session, never committed, and never pass `--write` or `--apply`.
- Detail, reason, warning and report strings are the spec's, byte for byte (Deliverables 4, 5, 8).
- Commit style: `{Verb} {what} — {detail}` (imperative, no conventional-commit prefix), ending with the line `Claude-Session: https://claude.ai/code/session_019fFofU2GGH1en4vQ3mu1YS`. Stage files by explicit path.
- Run one test file with `node --test path/to/file.test.js` from the worktree root. Never run `npm test` in a task; the full suite is the orchestrator's, in CI.
- Windows parity: every new scan splits lines on `/\r?\n/` as the two readers do; a test of the normaliser includes one CRLF copy of a fixture built from the LF text (`text.replace(/\n/g, '\r\n')`) with the same verdict.

Project skill rules that govern these files, quoted verbatim:

- `parse-signal-discipline` item 30: "**A reader that feeds several independent checks owes each could-not-read reason the field it concerns, so a consumer suppresses only the checks that read that field.**" and "Pin one reason per region against a check that does not read that region: it must still report."
- `parse-signal-discipline` item 28: "**A parser that fails closed owes a cheap precondition that proves the signal absent, so its gaps cost only on inputs that could hold the signal.**"
- `gh-api-module-pattern` (CLI wrapper contract): "A new CLI's own test therefore carries what the scan cannot see: its in-process cases go through `runCli`/`runCliSync`, and each path-taking flag gets a relative-path case under an injected `cwd` that differs from the real one." and "Above the guard and in everything `run` calls there is no `process.exitCode`, `process.exit()`, `process.chdir()` or write to `process.env`."
- `regex-scan-linearity`: "Runs on text no caller bounds | Probe it, pin it in `perf/`", "Wall-clock budgets live in `perf/{name}-linearity.test.js`, run by `npm run test:perf`, never by `npm test`.", "Assert the verdict as well as the time", "Each case goes red when its fix is reverted. Prove it once by reverting.", and "Put a many-lines case (`'git x\n'.repeat(40000)`) beside the one-long-line case."
- `bin-source-scan-conformance`, `policy-key-addition`, `shared-contract-extraction`, `verify-scope-rule-kind`, `work-record-facet-rename`, `prose-code-twin-pin`: they name these modules only in worked examples about other changes (a spawn option, a policy key, a rule kind, a facet rename); no rule of theirs applies here.

Byte headroom (Read-limit rail `RAIL_BYTES` = 52,500 B, measured on the merge base): `plugin/skills/init/update-mode.md` 43,446 B (9,054 B left; keep Task 7's addition under 3,000 B so the file stays below 90% of the rail, 47,250 B); `plugin/skills/init/SKILL.md` 41,303 B (Task 7 changes one sentence); the other four skill files are under 13,000 B.

## Review Focus

1. A workflow whose anchors are harmless today but whose alias sits one column off (a `<<:` at a job's key column, an alias inside `needs:`) must stay unread, never half-read: Task 2's fatal cases and its fail-closed post-check.
2. A `ci` source that names a workflow by its `name:` or repo path instead of its file name must resolve the same as by file name: Task 3 `resolveSource` cases.
3. A project with no `.github/workflows`, or one whose directory cannot be listed, must not print "no PR workflow job runs this command": Task 5 `unreadable` case and Task 6's unlistable-directory case.
4. `--apply` on a hand-formatted file (tabs, four spaces, no trailing newline, CRLF) must keep every existing value and say it reformatted: Task 6's formatting cases.
5. A suite command that differs from the workflow step only by surrounding whitespace matches; one that differs by an extra argument does not: Task 5's matching cases.

---

### Task 1: Reader additions

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/ci-audit/workflow-facts.js`
- Modify: `plugin/bin/lib/merge-verification.js` (`readJobs`, `readWorkflowShape`, `emptyWorkflowShape`)
- Test: `tests/bin-lib/ci-audit/workflow-facts.test.js`
- Test: `tests/merge-verification-workflow-shape.test.js`
- Modify (deepEqual pins on job or step objects, found by the grep in Step 1): `tests/bin-lib/ci-audit/*.test.js`, `tests/ci-health-skill-agnostic.test.js`, `tests/bin-lib/init/ci-workflow-review.test.js`

**Interfaces:**
- Produces, `readWorkflowFacts(text)`: each job gains `uses: string|null` (the job-level `uses:` value as one plain or quoted line; `null` when the job has no `uses:` key; the empty string when the key is present but its value is empty or not one readable line) and `defaults: boolean` (the job has a job-level `defaults:` key). Each listed step gains `conditional: boolean` (the step has an `if:` key) and `workdir: boolean` (the step has a `working-directory:` key). The result gains `defaultsDeclared: boolean` (a top-level `defaults:` key at column 0), `false` on every early-return shape.
- Produces, `readWorkflowShape(text)`: each job gains `draftReference: boolean` — some line of that job (its id line up to the line before the next job id line) that is not a `#` comment line matches `DRAFT_REF` after `stripCommentQuoteAware`, the same rule `readPullRequestWorkflow` uses for the whole file.

- [ ] **Step 1: List the pins the widened shapes touch**

Run: `git grep -n -E "deepEqual|deepStrictEqual" -- tests/bin-lib/ci-audit tests/ci-health-skill-agnostic.test.js tests/merge-verification-workflow-shape.test.js tests/bin-lib/init/ci-workflow-review.test.js` and open each hit that compares a whole job or step object returned by either reader. Those literals gain the new fields in Step 5; an assertion on a single field is left alone.

- [ ] **Step 2: Write the failing tests**

In `tests/bin-lib/ci-audit/workflow-facts.test.js`:

```js
test('AC1.1: a job with uses: gives that value and steps: []', () => {
  const r = readWorkflowFacts('on: pull_request\njobs:\n  validate:\n    name: Validate\n    uses: ./.github/workflows/x.yml\n  plain:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n');
  assert.deepEqual(r.unparsed, []);
  assert.equal(r.jobs[0].uses, './.github/workflows/x.yml');
  assert.deepEqual(r.jobs[0].steps, []);
  assert.equal(r.jobs[1].uses, null);
  const odd = readWorkflowFacts('on: pull_request\njobs:\n  odd:\n    uses:\n  plain:\n    runs-on: x\n    steps:\n      - run: a\n');
  assert.deepEqual(odd.unparsed, []);
  assert.deepEqual(odd.jobs.map((j) => j.uses), ['', null]);
});

test('AC1.2: a step with if: and working-directory: is conditional and has a workdir', () => {
  const r = readWorkflowFacts('on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n        if: matrix.part == \'web\'\n        working-directory: sub\n      - run: npm run lint\n');
  assert.deepEqual(r.jobs[0].steps.map((s) => [s.conditional, s.workdir]), [[true, true], [false, false]]);
});

test('AC1.3: defaults and defaultsDeclared are true only when declared', () => {
  const none = readWorkflowFacts('on: pull_request\njobs:\n  t:\n    runs-on: x\n    steps:\n      - run: a\n');
  assert.equal(none.defaultsDeclared, false);
  assert.equal(none.jobs[0].defaults, false);
  const job = readWorkflowFacts('on: pull_request\njobs:\n  t:\n    runs-on: x\n    defaults:\n      run:\n        working-directory: sub\n    steps:\n      - run: a\n');
  assert.equal(job.defaultsDeclared, false);
  assert.equal(job.jobs[0].defaults, true);
  const top = readWorkflowFacts('on: pull_request\ndefaults:\n  run:\n    shell: bash\njobs:\n  t:\n    runs-on: x\n    steps:\n      - run: a\n');
  assert.equal(top.defaultsDeclared, true);
  assert.equal(top.jobs[0].defaults, false);
});
```

In `tests/merge-verification-workflow-shape.test.js`:

```js
test('AC1.4: draftReference is true for the job whose step env reads the draft flag, false for its siblings', () => {
  const r = readWorkflowShape([
    'on: pull_request', 'jobs:',
    '  changes:', '    runs-on: x', '    steps:', '      - run: ./detect.sh', '        env:', '          DRAFT: ${{ github.event.pull_request.draft }}',
    '  test:', '    needs: changes', "    if: needs.changes.outputs.suite == 'true'", '    runs-on: x', '    steps:', '      - run: npm test',
    '  lint:', '    runs-on: x', '    steps:', '      # github.event.pull_request.draft', '      - run: npm run lint', '',
  ].join('\n'));
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(r.jobs.map((j) => [j.id, j.draftReference]), [['changes', true], ['test', false], ['lint', false]]);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/ci-audit/workflow-facts.test.js tests/merge-verification-workflow-shape.test.js`
Expected: FAIL — the four new tests fail on `undefined` fields; every other test passes.

- [ ] **Step 4: Implement the fields**

`workflow-facts.js`: in `readJobs`, a job-level `uses` key is read with `readScalar`; an empty or unreadable value gives `uses: ''` and never a `fail`, because today such a job is read with no reason and every existing field must keep its value for every existing input, a job-level `defaults` key sets `defaults: true`; the job literal starts `uses: null, defaults: false`. In `readSteps`, `cur` tracks `conditional` and `workdir`, set by an `if` / `working-directory` key at the step's key column, and `finish()` copies them into the listed step. `readWorkflowFacts` sets `defaultsDeclared` from one pass over the top-level lines (the same top-level test `jobsRegion` uses, key `defaults`), also when `jobs` ends up `[]`. Update the header comment's field list.

`merge-verification.js`: `readJobs` records each job's first line index; after the walk, each job's `draftReference` is computed over `[its id line, next job's id line or region end)`. The job literal starts `draftReference: false`. Update the reader's header comment.

- [ ] **Step 5: Extend the deepEqual pins from Step 1, run the affected files**

Run: `node --test tests/bin-lib/ci-audit/ tests/ci-health-skill-agnostic.test.js tests/merge-verification-workflow-shape.test.js tests/bin-lib/init/ci-workflow-review.test.js`
Expected: PASS. AC1.5: every pre-existing assertion about an existing field or reason passes with only added fields in whole-object literals; no pre-existing expected reason or verdict changed. AC2.1: the pre-existing `anchor or alias in jobs:` cases pass unchanged.

- [ ] **Step 6: Commit**

`git add` the files above by path; message: `Add job uses, defaults, step if and working-directory to the workflow readers — additive fields for init's CI-source proposal (#6452)`.

---

### Task 2: Anchor and alias normaliser for the `jobs:` region

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/merge-verification.js` (new exported function, beside `regionReasons`)
- Test: `tests/merge-verification-workflow-shape.test.js`
- Modify: `perf/workflow-shape-linearity.test.js`

**Interfaces:**
- Produces: `normalizeJobAnchors(text) -> { fatal: boolean, text: string|null, partialStepJobs: string[] }`, exported from `plugin/bin/lib/merge-verification.js`. `fatal: true` gives `text: null, partialStepJobs: []`. Otherwise `text` has the same number of lines as the input, differs from it only on rewritten lines, and `partialStepJobs` lists (file order, deduped) the ids of jobs whose step list is not fully known. Never throws; a non-string input is `fatal: true`.

Behaviour, inside the `jobs:` region only (lines outside it are returned untouched, so anchors in `on:`, `name:` and `concurrency:` keep today's reasons):

- A text whose `jobs:` region holds no line `hasAnchorOrAlias` flags (block-scalar content skipped exactly as `regionReasons` skips it), no `jobs:` key, or a tab in the region's indentation: returned unchanged, `fatal: false`, `partialStepJobs: []` (the readers report their own reasons).
- Position is found by indentation, the way `readJobs` and `walkSteps` find it: the job-id column, each job's key column, the job-level key a deeper line sits under, and under `steps:` the step-item column and the step's key column.
- Fatal: an anchor, alias or `<<:` on a job-id line or at the job-id column; a `<<:` at a job's key column; an anchor or alias on the line of a job-level `if`, `name`, `needs`, `uses`, `strategy`, `steps`, `concurrency`, `defaults` or `timeout-minutes` key; any flagged line under a job-level `needs:` or `strategy:` key; any flagged line the walk cannot place.
- Step list not fully known (job id returned, file still read): a step item that is an alias; a `<<:` at a step's key column; an anchor or alias on a step's `if`, `run`, `uses` or `working-directory` line.
- Harmless: an anchor that opens a step item; an anchor or alias as the value of any other job-level key; an anchor or alias as the value of any other key at a step's key column (`with`, `env`, `id`, `name`: the init modules read none of them); any flagged line deeper under such a key or deeper than a step's key column.
- Fail-closed post-check: after rewriting, `regionReasons` over the rewritten `jobs:` region must hold no `anchor or alias in jobs:`; if it does, return `fatal: true`.

Rewrites (indentation and any leading `- ` kept; a rewritten line carries no trailing comment):

| Input line content | Output |
|---|---|
| `- *x` as a step item | `- name: aliased step` |
| `- &x` (nothing after) | `-` |
| `- &x key: v` | `- key: v` (then the rest is judged as that key line) |
| `key: &x` | `key:` |
| `key: &x v` | `key: v` |
| `key: *x` | `key: {}` |
| `key: [ … ]` or `key: { … }` holding an anchor or alias | `key: {}` |
| `- &x v` below a step's key column or under an unread job key | `- v` |
| `- *x` below a step's key column or under an unread job key | `- {}` |
| `<<: …` at a step's key column or deeper | `merged: {}` |

- [ ] **Step 1: Write the failing tests**

In `tests/merge-verification-workflow-shape.test.js`, with one shared fixture and a `readWorkflowFacts` import from `plugin/bin/lib/ci-audit/workflow-facts`:

```js
const DISPATCH_SHAPE = [
  'name: CI',
  'on:', '  pull_request:', '  push:', '    branches: [main]',
  'concurrency:', '  group: ci-${{ github.ref }}', '  cancel-in-progress: true',
  'jobs:',
  '  changes:', '    name: Detect changes', '    runs-on: ubuntu-latest',
  '    outputs:', '      suite: ${{ steps.d.outputs.suite }}',
  '    steps:',
  '      - &step-checkout', '        uses: actions/checkout@v4',
  '      - id: d', '        run: ./detect.sh',
  '        env:', '          DRAFT: ${{ github.event.pull_request.draft }}',
  '  test:', '    name: Test (${{ matrix.package }})', '    needs: changes',
  "    if: ${{ needs.changes.outputs.suite == 'true' }}",
  '    runs-on: ubuntu-latest',
  '    strategy:', '      matrix:', '        package: [packages/core, apps/web]',
  '    services: &test-services', '      postgres:', '        image: postgres:16',
  '    steps:',
  '      - *step-checkout',
  '      - &step-carry', '        name: Carry', '        run: ./carry.sh',
  '      - run: pnpm --filter ${{ matrix.package }} test',
  '  test-shard:', '    name: Shard', '    needs: [changes]',
  "    if: ${{ needs.changes.outputs.suite == 'true' }}",
  '    runs-on: ubuntu-latest',
  '    services: *test-services',
  '    steps:',
  '      - *step-checkout',
  '      - *step-carry',
  '',
].join('\n');

test('AC3.1: the dispatch shape is not fatal and returns the alias-step jobs', () => {
  const n = normalizeJobAnchors(DISPATCH_SHAPE);
  assert.equal(n.fatal, false);
  assert.deepEqual(n.partialStepJobs, ['test', 'test-shard']);
  assert.equal(n.text.split('\n').length, DISPATCH_SHAPE.split('\n').length);
});

test('AC3.2: both readers read the normalised text: ids, names, needs, if: as written, anchored steps listed', () => {
  const { text } = normalizeJobAnchors(DISPATCH_SHAPE);
  const shape = readWorkflowShape(text);
  const facts = readWorkflowFacts(text);
  assert.deepEqual(shape.unparsed, []);
  assert.deepEqual(facts.unparsed, []);
  assert.deepEqual(shape.jobs.map((j) => [j.id, j.if]), [
    ['changes', null],
    ['test', "${{ needs.changes.outputs.suite == 'true' }}"],
    ['test-shard', "${{ needs.changes.outputs.suite == 'true' }}"],
  ]);
  assert.deepEqual(facts.jobs.map((j) => [j.id, j.name, j.needs]), [
    ['changes', 'Detect changes', []],
    ['test', 'Test (${{ matrix.package }})', ['changes']],
    ['test-shard', 'Shard', ['changes']],
  ]);
  assert.deepEqual(facts.jobs[0].steps.map((s) => s.value), ['actions/checkout@v4', './detect.sh']);
  assert.deepEqual(facts.jobs[1].steps.map((s) => s.value), ['./carry.sh', 'pnpm --filter ${{ matrix.package }} test']);
  assert.deepEqual(facts.jobs[2].steps, []);
});

test('AC2.1: called as today, both readers still report anchor or alias in jobs:', () => {
  assert.ok(readWorkflowShape(DISPATCH_SHAPE).unparsed.includes('anchor or alias in jobs:'));
  assert.ok(readWorkflowFacts(DISPATCH_SHAPE).unparsed.includes('anchor or alias in jobs:'));
});

const job = (lines) => ['on: pull_request', 'jobs:', ...lines, ''].join('\n');
const FATAL = {
  'a: *j': job(['  base: &j', '    runs-on: x', '    steps:', '      - run: a', '  a: *j']),
  '<<: at the job-id column': job(['  <<: *base', '  a:', '    runs-on: x', '    steps:', '      - run: a']),
  "<<: at a job's key column": job(['  a:', '    <<: *base', '    runs-on: x', '    steps:', '      - run: a']),
  'if: *c': job(['  a:', '    if: *c', '    runs-on: x', '    steps:', '      - run: a']),
  'name: &n x': job(['  a:', '    name: &n x', '    runs-on: x', '    steps:', '      - run: a']),
  'needs: *n': job(['  a:', '    needs: *n', '    runs-on: x', '    steps:', '      - run: a']),
  'an alias inside a needs: block list': job(['  a:', '    needs:', '      - *n', '    runs-on: x', '    steps:', '      - run: a']),
  'an alias inside strategy:': job(['  a:', '    strategy:', '      matrix: *m', '    runs-on: x', '    steps:', '      - run: a']),
  'steps: *s': job(['  a:', '    runs-on: x', '    steps: *s']),
};
for (const [label, text] of Object.entries(FATAL)) {
  test(`AC4.1: the normaliser is fatal for ${label}`, () => {
    assert.deepEqual(normalizeJobAnchors(text), { fatal: true, text: null, partialStepJobs: [] });
  });
}

test('step-level anchors and merge keys mark the job partial and leave it readable', () => {
  for (const line of ['        <<: *common', '        if: *cond', '        run: &r npm test', '        uses: *u', '        working-directory: *w']) {
    const n = normalizeJobAnchors(job(['  a:', '    runs-on: x', '    steps:', '      - name: s', line]));
    assert.equal(n.fatal, false, line);
    assert.deepEqual(n.partialStepJobs, ['a'], line);
    assert.deepEqual(readWorkflowShape(n.text).unparsed, [], line);
  }
});

test('harmless anchors leave partialStepJobs empty: a step opened by an anchor, a with: alias, an unread job key', () => {
  const n = normalizeJobAnchors(job(['  a:', '    runs-on: x', '    env: &e', '      A: 1', '    steps:', '      - &s run: npm test', '        with: *w', '      - uses: x/y@v1', '        with:', '          <<: *w']));
  assert.equal(n.fatal, false);
  assert.deepEqual(n.partialStepJobs, []);
  assert.deepEqual(readWorkflowFacts(n.text).jobs[0].steps.map((s) => s.value), ['npm test', 'x/y@v1']);
});

test('a text with no anchor in jobs:, a tab in jobs:, block-scalar script text and CRLF line ends', () => {
  const plain = job(['  a:', '    runs-on: x', '    steps:', '      - run: |', '          echo *.js &', '          wait']);
  assert.deepEqual(normalizeJobAnchors(plain), { fatal: false, text: plain, partialStepJobs: [] });
  const tab = job(['  a:', '\t  runs-on: x', '    services: *s']);
  assert.deepEqual(normalizeJobAnchors(tab), { fatal: false, text: tab, partialStepJobs: [] });
  const crlf = normalizeJobAnchors(DISPATCH_SHAPE.replace(/\n/g, '\r\n'));
  assert.equal(crlf.fatal, false);
  assert.deepEqual(crlf.partialStepJobs, ['test', 'test-shard']);
  assert.deepEqual(normalizeJobAnchors(42), { fatal: true, text: null, partialStepJobs: [] });
});

test('an anchor in on: keeps its reason after normalising', () => {
  const n = normalizeJobAnchors('on:\n  pull_request: &pr\n    types: [opened]\njobs:\n  a:\n    runs-on: x\n    services: *s\n    steps:\n      - run: a\n');
  assert.equal(n.fatal, false);
  assert.deepEqual(readWorkflowShape(n.text).unparsed.filter((r) => r.includes('anchor')), ['anchor or alias in on:']);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/merge-verification-workflow-shape.test.js`
Expected: FAIL — `normalizeJobAnchors is not a function`.

- [ ] **Step 3: Implement `normalizeJobAnchors(text)` in `plugin/bin/lib/merge-verification.js`**

One forward pass over the region's lines with a persistent index, reusing `leadSpaces`, `isSkippable`, `DASH`, `splitKey`, `stripCommentQuoteAware`, `blankQuotedSpans`, `hasAnchorOrAlias`, `blockScalarColumn`, `JOB_ID` and `regionReasons`. No regex that can restart inside a long run (the anchor token test is anchored at a value start, as in `hasAnchorOrAlias`). Split and join lines with the input's own line ends (keep a trailing `\r` on rewritten lines when the input line had one). Add it to `module.exports` and to the file's workflow-shape header comment.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/merge-verification-workflow-shape.test.js`
Expected: PASS.

- [ ] **Step 5: Guard-deletion proof**

For each of the fatal rules and the fail-closed post-check, delete that one branch, run the file, see the test named for it go red, restore. Report the red test name per deleted branch in the task report. A rule whose deletion leaves the file green needs an input on which only that rule decides; add it.

- [ ] **Step 6: Pin linearity in `perf/workflow-shape-linearity.test.js`**

Add two cases with the file's existing budget helper, each asserting the verdict as well as the time: `20,000 jobs with a services: alias are normalised in one forward pass` (each job `services: *s` plus one `- *c` alias step; assert `fatal === false` and `partialStepJobs.length === 20000`) and `a 200,000-character alias-free line in jobs: stays linear` (one `run:` value of `'&a '.repeat(66666)` inside a quoted string; assert the text comes back unchanged). Add the two shapes to the file's header list. Run: `node --test perf/workflow-shape-linearity.test.js`. Expected: PASS.

- [ ] **Step 7: Commit**

Message: `Add normalizeJobAnchors — read workflows whose jobs: anchors cannot change what the readers read (#6452)`.

- [ ] **Step 8: Controller step — real-input probe (run by the orchestrating session, not the implementer)**

Run the committed normaliser and both readers over `/Users/thomasholknielsen/Code Workspaces/dispatch/.github/workflows/ci.yml` (read-only, a scratch `node -e` that prints `fatal`, `partialStepJobs`, both readers' `unparsed`, and each job's id, name, needs and `if:`), and pair it with independent counts over the same file: `grep -c -E '^[[:space:]]+- \*' ` (alias step items) and `grep -n -E '^  [A-Za-z_-]+:[[:space:]]*$'` (job ids). Reconcile: every job id the grep lists is in the readers' job list; every job holding an alias step item is in `partialStepJobs`. Write the output to `$PIPELINE_RUN_DIR/evidence/normaliser-dispatch.txt` and one `AC evidence` decision entry.

---

### Task 3: The jobs a pull request run shows

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/init/ci-source-jobs.js`
- Modify: `plugin/bin/lib/init/ci-workflow-review.js` (Step 3: `classifyDraftCondition` and `CONCURRENCY_ONLY` move out and are imported back; no behaviour change)
- Test: `tests/bin-lib/init/ci-source-jobs.test.js` (new)

**Interfaces:**
- Consumes: `normalizeJobAnchors`, `readWorkflowShape` (`../merge-verification`); `readWorkflowFacts` (`../ci-audit/workflow-facts`); `matchesJobTemplate` (`../verify/ci-source`); `classifyDraftCondition` — see Step 3 for where it lives.
- Produces:
  - `listCiJobs(workflows) -> row[]`, `workflows` being `readWorkflowSet(...).workflows` (`{workflow, text}` or `{workflow, unreadable}` entries). One row per entry, in input order:
    `{ workflow, basename, name, state, reason, prTrigger, types, prFilters, partialStepJobs, unopened, listed }`
    - `state`: `'read'` (text read, normaliser not fatal, `readWorkflowShape` has no reason other than the four concurrency-only ones, `readWorkflowFacts` has no reason outside the concurrency ones) or `'unread'` with `reason` (the entry's `unreadable`, or the readers' reasons joined with `; `; a fatal normaliser gives `anchor or alias in jobs:`). An unread row has `prTrigger: null` unless the shape's PR trigger was read, `listed: []`.
    - `name`: the workflow `name:` or `null`. `basename`: the file name. `types`, `prFilters`: the shape's.
    - `partialStepJobs`: the normaliser's, for this file.
    - `unopened`: `[{file, reason}]` — a job with a non-local `uses` (`reason: 'remote reusable workflow not opened'`, `file` the `uses` value), a local callee file that is missing from the set (`'reusable workflow file not found'`) or is itself `unread` (its reason), a callee job that has `uses` (`'nested reusable workflow not opened'`), or a job whose `uses` is the empty string (`file: ''`, `'reusable workflow not read'`). Empty when every job was opened.
    - `listed`: `[]` unless `state === 'read'` and `prTrigger === true`; else one listed job per job with no `uses`, and one per callee job for a job whose `uses` is `./.github/workflows/{file}` with that file in the set and `read`.
  - listed job: `{ name, templated, template, gate, gatedBy, draftBehind, ifs, jobId, calleeFile, calleeJobId, steps, stepsKnown, defaults }`
    - `name`: the job's `name:` else its key; for a callee job `{caller name} / {callee name}`.
    - `templated`: a part of the name holds `${{` or a job in it declares a matrix. `template`: `null` when not templated; else each part as written when it holds `${{`, `{part} (${{ matrix }})` when that part's job declares a matrix and its name holds no expression, the part otherwise, parts joined with ` / `.
    - `ifs`: the job-level `if:` texts, caller first. Each `if:` classifies as `draft` (`classifyDraftCondition` gives `skip`), else `needs-output` (it matches `/\bneeds\.([A-Za-z_][A-Za-z0-9_-]*)\.outputs\./`), else `other`; no `if:` at all is `always`. `gate` is the first of `draft`, `needs-output`, `other`, `always` that any of the job's `if:` gives.
    - `gatedBy`: the ids from every `needs-output` `if:`, deduped, in order. `draftBehind`: one of those ids is a job, in the file that `if:` sits in, whose shape job has `draftReference`.
    - `steps`: the facts steps of the job that holds them (the callee's for a callee job). `stepsKnown`: that job is not in its file's `partialStepJobs`. `defaults`: that job declares `defaults:` or its file has `defaultsDeclared`.
  - `draftGatingJobs(listedJob) -> string[]`: the `gatedBy` ids whose job reads the draft flag.
  - `resolveSource(source, rows) -> { workflows: row[], jobs: listedJob[] }`: `workflows` are the rows where `source.workflow` equals the row's `basename`, `workflow` (repo path) or `name`; `jobs` are their listed jobs whose `name === source.job`, or which are `templated` and `matchesJobTemplate(job.template, source.job)`.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/init/ci-source-jobs.test.js`, with a helper `set(files)` that maps `{ 'ci.yml': text }` to `[{ workflow: '.github/workflows/ci.yml', text }]` and the Task 2 `DISPATCH_SHAPE` text copied in as a local fixture:

```js
test('AC5.1: a nameless job is named by its key', () => {
  const [row] = listCiJobs(set({ 'ci.yml': 'on: pull_request\njobs:\n  verify:\n    runs-on: x\n    steps:\n      - run: node tests/verify-suite.mjs go\n' }));
  assert.equal(row.state, 'read');
  assert.deepEqual(row.listed.map((j) => [j.name, j.gate, j.templated, j.stepsKnown]), [['verify', 'always', false, true]]);
});

test('AC5.2: a job in a local reusable workflow is named caller / callee and carries both if:', () => {
  const rows = listCiJobs(set({
    '_pr-validate.yml': "on: workflow_call\njobs:\n  detect-changes:\n    runs-on: x\n    steps:\n      - run: ./d.sh\n  validate-onboarding:\n    name: Unit Tests\n    needs: detect-changes\n    if: needs.detect-changes.outputs.app_changed == 'true'\n    runs-on: x\n    steps:\n      - run: npm test\n",
    'pr-validate.yml': "on:\n  pull_request:\n    branches: [main]\njobs:\n  validate:\n    name: Validate\n    if: github.actor != 'bot'\n    uses: ./.github/workflows/_pr-validate.yml\n",
  }));
  const caller = rows.find((r) => r.basename === 'pr-validate.yml');
  assert.deepEqual(caller.unopened, []);
  assert.deepEqual(caller.listed.map((j) => j.name), ['Validate / detect-changes', 'Validate / Unit Tests']);
  const unit = caller.listed[1];
  assert.deepEqual(unit.ifs, ["github.actor != 'bot'", "needs.detect-changes.outputs.app_changed == 'true'"]);
  assert.deepEqual([unit.gate, unit.gatedBy, unit.draftBehind], ['needs-output', ['detect-changes'], false]);
  assert.deepEqual(rows.find((r) => r.basename === '_pr-validate.yml').listed, []);
});

test('AC5.3: a remote uses: marks the workflow as having jobs not opened', () => {
  const [row] = listCiJobs(set({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    uses: org/repo/.github/workflows/x.yml@v1\n  b:\n    runs-on: x\n    steps:\n      - run: a\n' }));
  assert.deepEqual(row.unopened, [{ file: 'org/repo/.github/workflows/x.yml@v1', reason: 'remote reusable workflow not opened' }]);
  assert.deepEqual(row.listed.map((j) => j.name), ['b']);
});

test('AC5.4: an expression name and a matrix job named Tests are both templated', () => {
  const [row] = listCiJobs(set({ 'ci.yml': 'on: pull_request\njobs:\n  t:\n    name: Test (${{ matrix.package }})\n    strategy:\n      matrix:\n        package: [a, b]\n    runs-on: x\n    steps:\n      - run: a\n  m:\n    name: Tests\n    strategy:\n      matrix:\n        os: [ubuntu]\n    runs-on: x\n    steps:\n      - run: a\n' }));
  assert.deepEqual(row.listed.map((j) => [j.templated, j.template]), [[true, 'Test (${{ matrix.package }})'], [true, 'Tests (${{ matrix }})']]);
});

test('AC6.1, AC6.2, AC6.3: resolveSource matches a template, a matrix job, and nothing for a misspelt name', () => {
  const rows = listCiJobs(set({ 'ci.yml': DISPATCH_SHAPE, 'm.yml': 'name: Matrix\non: pull_request\njobs:\n  m:\n    name: Tests\n    strategy:\n      matrix:\n        os: [ubuntu]\n    runs-on: x\n    steps:\n      - run: a\n' }));
  assert.deepEqual(resolveSource({ workflow: 'ci.yml', job: 'Test (packages/core)' }, rows).jobs.map((j) => j.name), ['Test (${{ matrix.package }})']);
  assert.deepEqual(resolveSource({ workflow: 'm.yml', job: 'Tests (ubuntu)' }, rows).jobs.map((j) => j.name), ['Tests']);
  assert.deepEqual(resolveSource({ workflow: 'ci.yml', job: 'Tset (packages/core)' }, rows).jobs, []);
  // Review Focus 2: by repo path and by workflow name:
  assert.equal(resolveSource({ workflow: '.github/workflows/m.yml', job: 'Tests (ubuntu)' }, rows).jobs.length, 1);
  assert.equal(resolveSource({ workflow: 'Matrix', job: 'Tests (ubuntu)' }, rows).jobs.length, 1);
  assert.deepEqual(resolveSource({ workflow: 'absent.yml', job: 'x' }, rows), { workflows: [], jobs: [] });
});

test('AC6.4: matchesJobTemplate has one definition under plugin/', () => {
  const hits = execFileSync('git', ['grep', '-n', '-E', 'function matchesJobTemplate\\(', '--', 'plugin'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(hits.map((h) => h.split(':')[0]), ['plugin/bin/lib/verify/ci-source.js']);
});

test('gates: the dispatch shape gives needs-output behind a draft-reading job, with alias-step jobs marked', () => {
  const [row] = listCiJobs(set({ 'ci.yml': DISPATCH_SHAPE }));
  const byName = Object.fromEntries(row.listed.map((j) => [j.name, j]));
  assert.deepEqual([byName['Detect changes'].gate, byName['Detect changes'].stepsKnown], ['always', true]);
  const t = byName['Test (${{ matrix.package }})'];
  assert.deepEqual([t.gate, t.gatedBy, t.draftBehind, t.stepsKnown], ['needs-output', ['changes'], true, false]);
  assert.deepEqual(draftGatingJobs(t), ['changes']);
  assert.deepEqual(row.partialStepJobs, ['test', 'test-shard']);
});

test('gate order: a draft skip wins over needs-output, other over always; defaults flow from job and file', () => {
  const [row] = listCiJobs(set({ 'ci.yml': "on: pull_request\ndefaults:\n  run:\n    shell: bash\njobs:\n  d:\n    if: github.event.pull_request.draft == false && needs.c.outputs.x == 'true'\n    runs-on: x\n    steps:\n      - run: a\n  o:\n    if: github.event_name != 'push'\n    runs-on: x\n    steps:\n      - run: a\n" }));
  assert.deepEqual(row.listed.map((j) => [j.name, j.gate, j.defaults]), [['d', 'draft', true], ['o', 'other', true]]);
});

test('unread and non-PR workflows list nothing: an unreadable entry, a fatal alias, a push-only workflow, a missing callee', () => {
  const rows = listCiJobs([
    { workflow: '.github/workflows/gone.yml', unreadable: 'dangling symlink — not read' },
    { workflow: '.github/workflows/fatal.yml', text: 'on: pull_request\njobs:\n  a:\n    if: *c\n    runs-on: x\n' },
    { workflow: '.github/workflows/push.yml', text: 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: a\n' },
    { workflow: '.github/workflows/call.yml', text: 'on: pull_request\njobs:\n  a:\n    uses: ./.github/workflows/missing.yml\n' },
  ]);
  assert.deepEqual(rows.map((r) => [r.basename, r.state, r.listed.length]), [['gone.yml', 'unread', 0], ['fatal.yml', 'unread', 0], ['push.yml', 'read', 0], ['call.yml', 'read', 0]]);
  assert.equal(rows[0].reason, 'dangling symlink — not read');
  assert.equal(rows[1].reason, 'anchor or alias in jobs:');
  assert.deepEqual(rows[3].unopened, [{ file: './.github/workflows/missing.yml', reason: 'reusable workflow file not found' }]);
});
```

`REPO_ROOT` is `path.join(__dirname, '..', '..', '..')`; `execFileSync` comes from `child_process` with `windowsHide: true` in its options.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/init/ci-source-jobs.test.js`
Expected: FAIL — `Cannot find module '…/plugin/bin/lib/init/ci-source-jobs.js'`.

- [ ] **Step 3: Implement `plugin/bin/lib/init/ci-source-jobs.js`**

Pure: no `fs`, no spawn. `classifyDraftCondition` lives in `ci-workflow-review.js`, which Task 4 makes require this module; to avoid a require cycle, move `classifyDraftCondition` with its helpers (`D`, `SKIP`, `DRAFT_ONLY`, `splitTopLevelAnd`) into this module unchanged, export it here, and have `ci-workflow-review.js` import it and keep re-exporting it under the same name (its existing export and tests stay). The concurrency-only reason set is likewise defined once: export `CONCURRENCY_ONLY` from `ci-workflow-review.js`'s current definition by moving it here and importing it there. File header comment: what the module lists, that it is pure, and that it holds no YAML reading of its own.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/init/ci-source-jobs.test.js tests/bin-lib/init/ci-workflow-review.test.js`
Expected: PASS (the second file proves the moved `classifyDraftCondition` kept its behaviour).

- [ ] **Step 5: Commit**

Message: `Add ci-source-jobs — the jobs a pull request run shows, their gates, and resolveSource (#6452)`.

---

### Task 4: The review reads through the normaliser and gains three checks

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/init/ci-workflow-review.js`
- Modify: `plugin/bin/ci-workflow-review.js`
- Modify: `plugin/skills/init/bootstrap/step-22-ci-workflow-review.md` (the check table gains the three rows in this task, so `tests/init-ci-workflow-review-conformance.test.js`'s row-for-row test stays green at this commit; the surrounding prose is Task 7's)
- Test: `tests/bin-lib/init/ci-workflow-review.test.js`
- Test: `tests/bin-lib/init/ci-workflow-review-cli.test.js`

**Interfaces:**
- Consumes: `normalizeJobAnchors`; `listCiJobs`, `resolveSource`, `draftGatingJobs`, `classifyDraftCondition`, `CONCURRENCY_ONLY` (Task 3).
- Produces:
  - `reviewWorkflows({ workflows, ciSources, ciSkipped })` — `ciSkipped` is the declaration's value (`'not-needed'`) or `null`/absent. Return shape unchanged: `{ reviewed, findings, unparsed, skipped }`.
  - `CHECKS` gains, after the five and in this order, `'ci-source-job-not-in-workflow'`, `'ci-source-job-skipped-on-job-output'`, `'draft-skip-behind-job-output'`, each with the remedy ``'Coexistence with the `ci` verification source'``.
  - `readCiSources(root, opts)` returns `ciSkipped` beside `ciSources` on every `ok: true` result (`null` when the file is absent or the key is not declared).
  - Exported constant `STEP_ALIAS_REASON = 'step alias in jobs: step-level if: not counted'`.

Rules:
- Each text entry is normalised first. Not fatal: the shape is read from the normalised text and the row keeps `partialStepJobs`. Fatal: the shape is read from the original text, so the workflow is `unparsed` with `anchor or alias in jobs:` as today.
- Check 5 applicability is one predicate (`push` trigger on every branch, no tag-only filter, no job-level `if:` — the first four lines of today's `checkPushStepGated`). A row with a non-empty `partialStepJobs` where the predicate holds gets `STEP_ALIAS_REASON` as a check-5-only reason: it is named in that row's `unparsed` entry (joined after the others, as `concurrencyReasons` are), check 5 is not run, every other check runs. Where the predicate does not hold the reason is dropped.
- The three new checks run per row with no whole-row reason and a PR trigger, after the five, over `listCiJobs(workflows)` computed once, and only when that workflow's `listCiJobs` row has `state === 'read'`. A row the shape reader read but the job list did not (a `readWorkflowFacts` reason) gets a reason for these three checks alone, `jobs not listed: {row reason}`, named in its `unparsed` entry beside the others, and only when a declared source names that workflow; the five checks still run, and with no source naming it the reason is dropped. For each declared source naming the row's workflow (file name, repo path or `name:`), in declaration order, with `{job}` the declared job:
  - `ci-source-job-not-in-workflow`: `resolveSource` gives no job and the row's `unopened` is empty. Per-source text: `ci source {suite} names job {job}; no job of this workflow shows that name (jobs: {names})`, `{names}` the row's listed job names joined with `, `.
  - `ci-source-job-skipped-on-job-output`: a resolved job has gate `needs-output` and `ciSkipped` is not declared. Per-source text: `ci source {suite} (job {job}) runs only when job(s) {gatedBy} allow it; without ciSkipped a skipped job runs the suite on this machine`.
  - `draft-skip-behind-job-output`: a resolved job has gate `needs-output` and `draftBehind`, with or without `ciSkipped`. Per-source text: `ci source {suite} (job {job}) runs only when job(s) {gatedBy} allow it; job {id} reads the PR's draft flag, and on a draft PR a skip is never a verdict`, `{id}` being `draftGatingJobs(job)` joined with `, `, `{gatedBy}` joined with `, `.
  - One finding per workflow and check; its detail joins the per-source texts with `; `. A gate of `other`, `always` or `draft` gives none of the three.
- `plugin/bin/ci-workflow-review.js`: pass `decl.ciSkipped` to `reviewWorkflows`; update the header comment (eight checks, the normaliser, the step-alias reason). Report lines need no new code: findings already print through the table and `--drift` lines.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/init/ci-workflow-review.test.js`, with `DISPATCH_SHAPE` (Task 2's text) as a local fixture, `wf(name, text)` giving `{ workflow: '.github/workflows/' + name, text }`, and `SRC = [{ suite: 'core', workflow: 'ci.yml', job: 'Test (packages/core)' }]`:

```js
const checksOf = (r) => r.findings.map((f) => f.check);

test('AC7.1, AC7.2, AC7.3: the dispatch shape is not unparsed and gives the two job-output findings, none of the five', () => {
  const r = reviewWorkflows({ workflows: [wf('ci.yml', DISPATCH_SHAPE)], ciSources: SRC, ciSkipped: null });
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(checksOf(r), ['ci-source-job-skipped-on-job-output', 'draft-skip-behind-job-output']);
  assert.equal(r.findings[0].detail, 'ci source core (job Test (packages/core)) runs only when job(s) changes allow it; without ciSkipped a skipped job runs the suite on this machine');
  assert.equal(r.findings[1].detail, "ci source core (job Test (packages/core)) runs only when job(s) changes allow it; job changes reads the PR's draft flag, and on a draft PR a skip is never a verdict");
  for (const f of r.findings) assert.equal(f.remedy, 'Coexistence with the `ci` verification source');
});

test('AC7.4: with ciSkipped declared only draft-skip-behind-job-output remains', () => {
  const r = reviewWorkflows({ workflows: [wf('ci.yml', DISPATCH_SHAPE)], ciSources: SRC, ciSkipped: 'not-needed' });
  assert.deepEqual(checksOf(r), ['draft-skip-behind-job-output']);
});

const NO_DRAFT_READ = DISPATCH_SHAPE.replace('          DRAFT: ${{ github.event.pull_request.draft }}', '          BASE: ${{ github.base_ref }}');

test('AC8.1: with the draft read removed and ciSkipped declared there are no findings', () => {
  const r = reviewWorkflows({ workflows: [wf('ci.yml', NO_DRAFT_READ)], ciSources: SRC, ciSkipped: 'not-needed' });
  assert.deepEqual([r.findings, r.unparsed], [[], []]);
});

test('AC8.2: with the draft read removed and no ciSkipped only ci-source-job-skipped-on-job-output fires', () => {
  const r = reviewWorkflows({ workflows: [wf('ci.yml', NO_DRAFT_READ)], ciSources: SRC, ciSkipped: null });
  assert.deepEqual(checksOf(r), ['ci-source-job-skipped-on-job-output']);
});

const PLAIN = "on: pull_request\nconcurrency:\n  group: x\n  cancel-in-progress: true\njobs:\n  build:\n    runs-on: x\n    steps:\n      - run: a\n  gated:\n    if: github.event_name != 'push'\n    runs-on: x\n    steps:\n      - run: a\n";

test('AC9.1: a source naming a job no listed job shows lists the workflow job names', () => {
  const r = reviewWorkflows({ workflows: [wf('ci.yml', PLAIN)], ciSources: [{ suite: 'tests', workflow: 'ci.yml', job: 'test' }], ciSkipped: null });
  assert.deepEqual(checksOf(r), ['ci-source-job-not-in-workflow']);
  assert.equal(r.findings[0].detail, 'ci source tests names job test; no job of this workflow shows that name (jobs: build, gated)');
});

test('AC9.2: the same source against a workflow with a remote uses: job gives no finding', () => {
  const text = `${PLAIN}  remote:\n    uses: org/repo/.github/workflows/x.yml@v1\n`;
  const r = reviewWorkflows({ workflows: [wf('ci.yml', text)], ciSources: [{ suite: 'tests', workflow: 'ci.yml', job: 'test' }], ciSkipped: null });
  assert.deepEqual(r.findings, []);
});

test("AC9.3: a source whose job has if: github.event_name != 'push' gives no finding", () => {
  const r = reviewWorkflows({ workflows: [wf('ci.yml', PLAIN)], ciSources: [{ suite: 'tests', workflow: 'ci.yml', job: 'gated' }], ciSkipped: null });
  assert.deepEqual(r.findings, []);
});

const PUSH_ALL = (on) => `on:\n${on}jobs:\n  a:\n    runs-on: x\n    steps:\n      - *shared\n      - run: a\n        if: github.ref == 'refs/heads/main'\n`;

test('AC10.1: a push-on-every-branch workflow with an alias step is unparsed for check 5 alone and still gets the other checks', () => {
  const r = reviewWorkflows({ workflows: [wf('ci.yml', PUSH_ALL('  push:\n  pull_request:\n'))], ciSources: null, ciSkipped: null });
  assert.deepEqual(r.unparsed, [{ workflow: '.github/workflows/ci.yml', reason: 'step alias in jobs: step-level if: not counted' }]);
  assert.deepEqual(checksOf(r), ['no-cancel-in-progress-concurrency']);
});

test('AC10.2: the same alias step under a push trigger that names branches adds no unparsed entry', () => {
  const r = reviewWorkflows({ workflows: [wf('ci.yml', PUSH_ALL('  push:\n    branches: [main]\n  pull_request:\n'))], ciSources: null, ciSkipped: null });
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(checksOf(r), ['no-cancel-in-progress-concurrency']);
});

test('several sources on one workflow share one finding per check, joined with "; "', () => {
  const two = [...SRC, { suite: 'web', workflow: 'CI', job: 'Test (apps/web)' }];
  const r = reviewWorkflows({ workflows: [wf('ci.yml', DISPATCH_SHAPE)], ciSources: two, ciSkipped: 'not-needed' });
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].detail.split('; ci source ').length, 2);
});

test('a fatal alias keeps today\'s whole-workflow unparsed reason and gets no check', () => {
  const fatal = reviewWorkflows({ workflows: [wf('ci.yml', 'on: pull_request\njobs:\n  a:\n    if: *c\n    runs-on: x\n')], ciSources: SRC, ciSkipped: null });
  assert.deepEqual(fatal.unparsed.map((u) => u.reason), ['anchor or alias in jobs:']);
  assert.deepEqual(fatal.findings, []);
});

test('a source naming a job of a local reusable workflow whose file is unparsed gives no not-in-workflow finding', () => {
  const caller = wf('pr.yml', 'on: pull_request\nconcurrency:\n  group: x\n  cancel-in-progress: true\njobs:\n  validate:\n    name: Validate\n    uses: ./.github/workflows/_callee.yml\n');
  const callee = wf('_callee.yml', 'on: workflow_call\njobs:\n  a:\n    if: *c\n    runs-on: x\n');
  const r = reviewWorkflows({ workflows: [callee, caller], ciSources: [{ suite: 'tests', workflow: 'pr.yml', job: 'Validate / Unit Tests' }], ciSkipped: null });
  assert.deepEqual(r.findings, []);
});

test('a workflow the shape reader reads but the job list does not gives no source finding and names why', () => {
  // a step with both run: and uses: is unreadable to readWorkflowFacts only
  const text = 'on: pull_request\nconcurrency:\n  group: x\n  cancel-in-progress: true\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: a\n        uses: x/y@v1\n';
  const named = reviewWorkflows({ workflows: [wf('ci.yml', text)], ciSources: [{ suite: 'tests', workflow: 'ci.yml', job: 'test' }], ciSkipped: null });
  assert.deepEqual(named.findings, []);
  assert.deepEqual(named.unparsed, [{ workflow: '.github/workflows/ci.yml', reason: 'jobs not listed: job a steps not read' }]);
  const unnamed = reviewWorkflows({ workflows: [wf('ci.yml', text)], ciSources: [], ciSkipped: null });
  assert.deepEqual([unnamed.findings, unnamed.unparsed], [[], []]);
});

test('CHECKS lists the eight checks in report order', () => {
  assert.deepEqual(Object.keys(CHECKS).slice(5), ['ci-source-job-not-in-workflow', 'ci-source-job-skipped-on-job-output', 'draft-skip-behind-job-output']);
});
```

In `tests/bin-lib/init/ci-workflow-review-cli.test.js`, one in-process case built like the file's existing fixture-directory cases: a root holding `.github/workflows/ci.yml` (the dispatch shape) and a `verify-scope.json` declaring suite `core` with `ci.core = {workflow: 'ci.yml', job: 'Test (packages/core)'}` and `ciSkipped: 'not-needed'`; assert `--drift` prints exactly one finding line, starting `ci-workflow-review: .github/workflows/ci.yml — draft-skip-behind-job-output: ` and ending ``(remedy: `_shared/ci-skips-drafts.md` § Coexistence with the `ci` verification source)``, then `findings: 1`; and the same root without `ciSkipped` prints two finding lines and `findings: 2`. A `readCiSources` unit case asserts `ciSkipped: 'not-needed'` and `ciSkipped: null` for the two declarations, and `ciSkipped: null` with `ciSources: null` for an absent file.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/init/ci-workflow-review.test.js tests/bin-lib/init/ci-workflow-review-cli.test.js`
Expected: FAIL — AC7.1 reports the workflow unparsed with `anchor or alias in jobs:`.

- [ ] **Step 3: Implement the review changes**

As the Rules above state. Keep `reasons` (whole-row) and `concurrencyReasons` as they are and add the check-5-only list beside them, so each check-specific reason suppresses only its own check (parse-signal-discipline item 30). Update the module's header comment.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/init/ tests/merge-verification-workflow-shape.test.js`
Expected: PASS.

- [ ] **Step 5: Re-prove the checks downstream of the new reasons**

Mutate, one at a time, and name the red test in the task report: the `unopened` guard of `ci-source-job-not-in-workflow` (AC9.2 red), the `ciSkipped` condition (AC7.4 and AC8.1 red), the `draftBehind` condition (AC8.1 red), the check-5 applicability predicate (AC10.2 red), the check-5-only suppression (AC10.1 red). Restore each.

- [ ] **Step 6: Commit**

Message: `Review ci sources against the jobs a PR run shows — three checks, anchors read through the normaliser (#6452)`.

---

### Task 5: The CI-source proposal

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/init/ci-source-proposal.js`
- Test: `tests/bin-lib/init/ci-source-proposal.test.js` (new)

**Interfaces:**
- Consumes: `listCiJobs` rows, `resolveSource`, `draftGatingJobs` (Task 3).
- Produces: `proposeCiSources({ tests, toolScoped, ci, localRuns, ciSkipped, rows, rootScripts, extraUnreadable }) -> { proposed, notProposed, localRuns, ciSkipped, unreadable, prWorkflows }`
  - Inputs: `tests` is the declaration's `checks.tests` (a command string, a `{suite: command}` map, or `null`); `toolScoped` a boolean; `ci` the declared `{suite: {workflow, job}}` map or `null`; `localRuns` / `ciSkipped` the declared values or `null`; `rows` from `listCiJobs`; `rootScripts` the root `package.json` scripts object (may be `{}`); `extraUnreadable` an optional `[{workflow, reason}]` the caller already knows (Task 6 passes the `.github/workflows` entry when the directory could not be listed), placed first in `unreadable` and counted by rule 2 below like any other entry.
  - `proposed`: `[{ suite, workflow, job, warnings }]` in suite order; `workflow` is the row's `basename`, `job` the listed job's `name`.
  - `notProposed`: `[{ suite, reason, candidates }]` in suite order; `candidates` are listed job names.
  - `localRuns`: `true` when the result would have a `ci` block (a declared source or a proposed one) and `localRuns` is not declared.
  - `ciSkipped`: `[]` when `ciSkipped` is declared; else the proposed suites whose job has gate `needs-output`, then the already-sourced suites for which `resolveSource` gives a job with gate `needs-output` (with or without `draftBehind`), in suite order.
  - `unreadable`: `[{ workflow, reason }]` — every `unread` row whose PR trigger is not known to be absent (`prTrigger !== false`), every `unopened` entry of a PR row (`workflow` its `file`), and every PR row with a non-empty `partialStepJobs` (`reason: 'step alias in jobs: steps not fully read'`).
  - `prWorkflows`: the number of rows with `prTrigger === true`, read or not. Update Mode prints its fourth report line only when this is above zero.

Rules:
- Suites: each key of a `tests` map, or the single suite `tests` for a command string; none when `toolScoped` or `tests` is `null`. A suite with a declared `ci` source is never proposed and never listed.
- A step runs a suite when `step.kind === 'command'`, `step.value` is a string, and `step.value.trim()` equals the suite's command trimmed, or equals `npm test`, `pnpm test` or `yarn test` while `rootScripts.test` trimmed equals the command trimmed, or equals `npm run {s}`, `pnpm run {s}` or `yarn run {s}` for a key `{s}` of `rootScripts` whose text trimmed equals the command trimmed.
- A step with `conditional` or `workdir`, and every step of a listed job with `defaults`, never matches. When its first line would otherwise match, its job is a near-match: a candidate only.
- For a suite, with `matches` the listed jobs of PR rows that hold a matching step and `near` the near-match jobs, the first rule that applies decides:
  1. `matches` is empty and `near` is not: `a step runs it under a step-level if:, a working-directory or defaults: — not judged`, candidates `near`.
  2. `matches` is empty and `unreadable` is not: `not judged: {file} was not read`, `{file}` the unreadable entries' `workflow` values joined with `, `, candidates `[]`.
  3. `matches` is empty: `no PR workflow job runs this command`, candidates `[]`.
  4. More than one job in `matches`: `more than one job runs it`, candidates `matches`.
  5. The job is `templated`: `the job's name depends on a matrix or an expression — declare it by hand as {template}`.
  6. The row's `prFilters` hold `paths` or `paths-ignore`: `the workflow has a paths filter, so some PRs get no run and each verify would wait out waitSeconds`.
  7. The row's `types` lack `synchronize`: `the workflow does not run on a push to the PR`.
  8. Gate `draft`: `the job skips draft PRs`.
  9. Gate `needs-output` with `draftBehind`: `job {id} reads the PR's draft flag and decides whether this job runs`, `{id}` being `draftGatingJobs(job)` joined with `, `.
  10. Otherwise proposed. Rules 5-9 give that one job as the candidate.
- Warnings of a proposed suite, in this order: gate `other` gives `job-level if: {text} can skip the job; a skipped job leaves no verdict`, `{text}` the job's `ifs` joined with `; `; a row whose `prFilters` hold `branches` or `branches-ignore` gives `runs only for PRs into the filtered branches`.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/init/ci-source-proposal.test.js`, with `DISPATCH_SHAPE` (Task 2's text) as a local fixture, `rowsOf(files)` = `listCiJobs` over `{name: text}` and `P = (over) => proposeCiSources({ tests: null, toolScoped: false, ci: null, localRuns: null, ciSkipped: null, rows: [], rootScripts: {}, ...over })`:

```js
const ALWAYS = 'on: pull_request\njobs:\n  verify:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v4\n      - run: node tests/verify-suite.mjs go\n      - run:   node tests/verify-suite.mjs zsh  \n';

test('AC11.1: a nameless always-run job running two suite commands verbatim proposes both, offers localRuns, no ciSkipped', () => {
  const r = P({ tests: { go: 'node tests/verify-suite.mjs go', zsh: 'node tests/verify-suite.mjs zsh' }, rows: rowsOf({ 'ci.yml': ALWAYS }) });
  assert.deepEqual(r.proposed, [
    { suite: 'go', workflow: 'ci.yml', job: 'verify', warnings: [] },
    { suite: 'zsh', workflow: 'ci.yml', job: 'verify', warnings: [] },
  ]);
  assert.deepEqual([r.notProposed, r.localRuns, r.ciSkipped, r.unreadable], [[], true, [], []]);
});

const CALLEE = (step) => `on: workflow_call\njobs:\n  detect-changes:\n    runs-on: x\n    steps:\n      - run: ./d.sh\n  validate-onboarding:\n    name: Unit Tests\n    needs: detect-changes\n    if: needs.detect-changes.outputs.app_changed == 'true'\n    runs-on: x\n${step}`;
const CALLER = 'on:\n  pull_request:\n    branches: [main]\njobs:\n  validate:\n    name: Validate\n    uses: ./.github/workflows/_pr-validate.yml\n';
const SCRIPTS = { test: 'node --test tests/' };

test('AC12.1: npm test in a callee job behind a job output proposes caller / callee and offers ciSkipped', () => {
  const rows = rowsOf({ '_pr-validate.yml': CALLEE('    steps:\n      - run: npm test\n'), 'pr-validate.yml': CALLER });
  const r = P({ tests: 'node --test tests/', rows, rootScripts: SCRIPTS });
  assert.deepEqual(r.proposed, [{ suite: 'tests', workflow: 'pr-validate.yml', job: 'Validate / Unit Tests', warnings: ['runs only for PRs into the filtered branches'] }]);
  assert.deepEqual([r.ciSkipped, r.localRuns], [['tests'], true]);
});

for (const [label, step] of Object.entries({
  'working-directory: sub': '    steps:\n      - run: npm test\n        working-directory: sub\n',
  'a step-level if:': '    steps:\n      - run: npm test\n        if: always()\n',
  'a job defaults:': '    defaults:\n      run:\n        working-directory: sub\n    steps:\n      - run: npm test\n',
})) {
  test(`AC12.2: the same step with ${label} is not judged, with that job as its candidate`, () => {
    const rows = rowsOf({ '_pr-validate.yml': CALLEE(step), 'pr-validate.yml': CALLER });
    const r = P({ tests: 'node --test tests/', rows, rootScripts: SCRIPTS });
    assert.deepEqual(r.proposed, []);
    assert.deepEqual(r.notProposed, [{ suite: 'tests', reason: 'a step runs it under a step-level if:, a working-directory or defaults: — not judged', candidates: ['Validate / Unit Tests'] }]);
  });
}

const ONE = (on, jobHead) => `${on}jobs:\n  t:\n${jobHead}    runs-on: x\n    steps:\n      - run: npm run check\n`;
const REASONS = [
  ['AC13.1', 'two jobs running the command', 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: npm run check\n  b:\n    runs-on: x\n    steps:\n      - run: npm run check\n', 'more than one job runs it', ['a', 'b']],
  ['AC13.2', 'a matrix job', ONE('on: pull_request\n', '    name: Tests\n    strategy:\n      matrix:\n        os: [ubuntu]\n'), "the job's name depends on a matrix or an expression — declare it by hand as Tests (${{ matrix }})", ['Tests']],
  ['AC13.3', 'a paths filter on the PR trigger', ONE('on:\n  pull_request:\n    paths: [src/**]\n', ''), 'the workflow has a paths filter, so some PRs get no run and each verify would wait out waitSeconds', ['t']],
  ['AC13.4', 'types: [opened]', ONE('on:\n  pull_request:\n    types: [opened]\n', ''), 'the workflow does not run on a push to the PR', ['t']],
  ['AC13.5', 'a job-level draft skip', ONE('on: pull_request\n', '    if: github.event.pull_request.draft == false\n'), 'the job skips draft PRs', ['t']],
  ['AC13.6', 'a gating job that reads the draft flag', "on: pull_request\njobs:\n  changes:\n    runs-on: x\n    steps:\n      - run: ./d.sh\n        env:\n          D: ${{ github.event.pull_request.draft }}\n  t:\n    needs: changes\n    if: needs.changes.outputs.suite == 'true'\n    runs-on: x\n    steps:\n      - run: npm run check\n", "job changes reads the PR's draft flag and decides whether this job runs", ['t']],
];
for (const [id, label, text, reason, candidates] of REASONS) {
  test(`${id}: not proposed — ${label}`, () => {
    const r = P({ tests: 'vitest run', rows: rowsOf({ 'ci.yml': text }), rootScripts: { check: 'vitest run' } });
    assert.deepEqual(r.proposed, []);
    assert.deepEqual(r.notProposed, [{ suite: 'tests', reason, candidates }]);
  });
}

test('an already-sourced suite whose job is gated on a job output is offered ciSkipped, draft read behind it or not', () => {
  const rows = rowsOf({ 'ci.yml': DISPATCH_SHAPE });
  const over = { tests: { core: 'pnpm --filter core test' }, ci: { core: { workflow: 'ci.yml', job: 'Test (packages/core)' } }, rows };
  assert.deepEqual([P(over).ciSkipped, P(over).localRuns, P(over).proposed, P(over).notProposed], [['core'], true, [], []]);
  assert.deepEqual(P({ ...over, ciSkipped: 'not-needed' }).ciSkipped, []);
});

test('AC14.1: a suite that already has a ci source is never proposed or listed', () => {
  const rows = rowsOf({ 'ci.yml': ALWAYS });
  const r = P({ tests: { go: 'node tests/verify-suite.mjs go', zsh: 'node tests/verify-suite.mjs zsh' }, ci: { go: { workflow: 'ci.yml', job: 'verify' } }, rows });
  assert.deepEqual(r.proposed.map((p) => p.suite), ['zsh']);
  assert.deepEqual(r.notProposed, []);
  const declared = P({ tests: { go: 'x', zsh: 'y' }, ci: { go: { workflow: 'ci.yml', job: 'verify' }, zsh: { workflow: 'ci.yml', job: 'verify' } }, localRuns: 'on-request', rows });
  assert.deepEqual([declared.proposed, declared.notProposed, declared.localRuns], [[], [], false]);
});

test('AC14.2: a tool-scoped checks.tests gives an empty proposal', () => {
  const r = P({ tests: 'vitest related {base}', toolScoped: true, rows: rowsOf({ 'ci.yml': ALWAYS }) });
  assert.deepEqual(r, { proposed: [], notProposed: [], localRuns: false, ciSkipped: [], unreadable: [], prWorkflows: 1 });
});

test('AC14.3: an unparsed PR workflow gives not judged for an unmatched suite and is listed in unreadable', () => {
  const rows = listCiJobs([{ workflow: '.github/workflows/ci.yml', text: 'on: pull_request\njobs:\n  a:\n    if: *c\n    runs-on: x\n' }]);
  const r = P({ tests: 'npm run x', rows });
  assert.deepEqual(r.notProposed, [{ suite: 'tests', reason: 'not judged: .github/workflows/ci.yml was not read', candidates: [] }]);
  assert.deepEqual(r.unreadable, [{ workflow: '.github/workflows/ci.yml', reason: 'anchor or alias in jobs:' }]);
});

test('no workflow at all, a push-only workflow, and a fully read PR workflow with no match all read as no job', () => {
  for (const rows of [[], rowsOf({ 'p.yml': 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: npm run x\n' }), rowsOf({ 'ci.yml': ALWAYS })]) {
    assert.deepEqual(P({ tests: 'npm run x', rows }).notProposed, [{ suite: 'tests', reason: 'no PR workflow job runs this command', candidates: [] }]);
  }
  assert.deepEqual([[], rowsOf({ 'p.yml': 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: a\n' }), rowsOf({ 'ci.yml': ALWAYS })].map((rows) => P({ tests: 'npm run x', rows }).prWorkflows), [0, 0, 1]);
});

test('matching: surrounding whitespace matches, an extra argument does not, a later line of a block does not', () => {
  const rows = rowsOf({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: npm run check -- --ci\n      - run: |\n          echo start\n          npm run check\n' });
  assert.deepEqual(P({ tests: 'npm run check', rows }).proposed, []);
  const ws = rowsOf({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: "  npm run check "\n' });
  assert.deepEqual(P({ tests: ' npm run check', rows: ws }).proposed.map((p) => p.job), ['a']);
});

test('a gate of other proposes with its warning; a remote uses: and an alias-step job are unreadable', () => {
  const other = rowsOf({ 'ci.yml': "on: pull_request\njobs:\n  a:\n    if: github.event_name != 'push'\n    runs-on: x\n    steps:\n      - run: npm run check\n" });
  assert.deepEqual(P({ tests: 'npm run check', rows: other }).proposed[0].warnings, ["job-level if: github.event_name != 'push' can skip the job; a skipped job leaves no verdict"]);
  const remote = rowsOf({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    uses: org/repo/.github/workflows/x.yml@v1\n' });
  assert.deepEqual(P({ tests: 'npm run check', rows: remote }).notProposed[0].reason, 'not judged: org/repo/.github/workflows/x.yml@v1 was not read');
  const alias = rowsOf({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - *shared\n' });
  assert.deepEqual(P({ tests: 'npm run check', rows: alias }).unreadable, [{ workflow: '.github/workflows/ci.yml', reason: 'step alias in jobs: steps not fully read' }]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/init/ci-source-proposal.test.js`
Expected: FAIL — `Cannot find module '…/plugin/bin/lib/init/ci-source-proposal.js'`.

- [ ] **Step 3: Implement `plugin/bin/lib/init/ci-source-proposal.js`**

Pure, no `fs`. The reason and warning strings are module constants or small builders, exported as `REASONS` so Task 6's output and Task 7's prose test read one source. Header comment: inputs, the exact-command rule, and why a wrong proposal is expensive (spec Gotcha "A wrong proposal is expensive").

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/init/ci-source-proposal.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

Message: `Add ci-source-proposal — propose a ci source only for one always-reporting job that runs the exact command (#6452)`.

---

### Task 6: `init-verify-scope.js` prints the proposal and applies it

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/init-verify-scope.js`
- Modify: `plugin/bin/lib/init/verify-scope-starter.js` (`composeStarter`)
- Test: `tests/bin-lib/init/init-verify-scope-cli.test.js`
- Test: `tests/bin-lib/init/verify-scope-starter.test.js`

**Interfaces:**
- Consumes: `readWorkflowSet`, `guardOpts` (`./lib/init/ci-workflow-review`); `listCiJobs` (Task 3); `proposeCiSources` (Task 5); `readDeclaration`; `writeFileAtomic` (`./lib/atomic-write`).
- Produces:
  - `composeStarter({ workspace, rootScripts, bookkeeping, apply })` — optional `apply: { ci, localRuns, ciSkipped }`: `ci` a `{suite: {workflow, job}}` map (omitted or empty: no `ci` key), `localRuns: true` adds `"localRuns": "on-request"`, `ciSkipped: true` adds `"ciSkipped": "not-needed"`. Key order of the result: `checks`, `rules`, `ci`, `localRuns`, `ciSkipped`. Without `apply` the result is today's, deep-equal.
  - CLI usage: `usage: init-verify-scope.js --root <dir> [--write | --drift] [--apply <ci,localRuns,ciSkipped>] [--json]`.
  - The `ci` object: `{ proposed, notProposed, localRuns, ciSkipped, unreadable, prWorkflows }` as `proposeCiSources` returns it, with `unreadable` also carrying `{ workflow: '.github/workflows', reason }` when `readWorkflowSet` is not `ok` (passed to `proposeCiSources` as `extraUnreadable`, so the suites read `not judged`).

Behaviour:
- Workflows are read once per invocation with `readWorkflowSet(root)`; root scripts are `detectWorkspace`'s `rootScripts`. A `readWorkflowSet` error gives rows `[]` plus the `.github/workflows` unreadable entry, so no suite reads as "no job". Every `unreadable` entry prints `warning: skipped {workflow} — {reason}` on stderr, after the existing `skipped` warnings.
- The declaration the proposal is computed against: the existing file's (through `readDeclaration`) when it exists and is valid; the composed starter's when no file exists. An existing file that is invalid: with no `--apply`, proposal mode prints `warning: ci proposal skipped — existing declaration invalid` on stderr, `ci` is `null` in JSON, exit 0 as today; with `--apply`, its errors go to stderr and the exit is 1.
- Proposal mode, text: when the `ci` object holds anything (a proposed or not-proposed suite, an offer, an unreadable entry), a block follows the `written`/`exists`/`not written` line:
  ```
  CI sources:
    {suite}: {workflow} / {job}
      warning: {warning}
    {suite}: not proposed — {reason}{ (jobs: a, b) when candidates exist}
    localRuns: "localRuns": "on-request" is not declared — apply with --apply localRuns
    ciSkipped: CI can skip the job behind {suites} — apply with --apply ciSkipped
  ```
  With nothing to say the block is absent, so today's output is unchanged for a project with no suites and no workflows. `--json` adds `ci` to the payload (always present, `null` only in the invalid-file case).
- `--drift --json`: the payload gains `ci` (against the existing file) and `ciWithoutLocalRuns` (the suites with a `ci` source when `localRuns` is not declared, else `[]`). `--drift` text output is unchanged.
- `--apply <list>`: a comma list of `ci`, `localRuns`, `ciSkipped`. A missing value, an empty item or any other token is a usage error (exit 2), and so is `--apply` with `--drift`.
  - With `--write` and no existing file: the starter is composed with the proposed sources (when `ci` is named) and the named keys, validated, then created with the existing `wx` write. With `--write` and an existing file: `exists … (left unchanged)`, nothing applied, exit 0, as `--write` behaves today.
  - Without `--write`, on an existing valid file: add the proposed source for each suite that has none (when `ci` is named) and each named key that is absent. Never change or remove an existing value. No file: stderr `init-verify-scope.js: no declaration at {path} — pass --write to create it`, exit 1.
  - `localRuns` or `ciSkipped` named while the result has no `ci` block: stderr `init-verify-scope.js: --apply {key}: needs a ci block — nothing written`, exit 1, file byte-identical (or not created).
  - The candidate text is validated by `readDeclaration(targetPath, { readFileSync: () => candidate })` before any write; an invalid result prints its errors, writes nothing, exits 1.
  - The write is `writeFileAtomic`. The file is rewritten as `JSON.stringify(value, null, indent)` plus the file's own trailing newline (present or absent), `indent` being the leading whitespace of the file's first indented line (two spaces when there is none). When the original text is not exactly that serialisation of its own parsed value, the output adds `reformatted: {path} was not in JSON.stringify form`.
  - Output: one line per addition (`added ci.{suite}: {workflow} / {job}`, `added localRuns: "on-request"`, `added ciSkipped: "not-needed"`), or `nothing to add` (and then no write). `--json` adds `applied` (the same additions as strings `ci.{suite}`, `localRuns`, `ciSkipped`) and `reformatted` (boolean) to the payload.
- Header comment and `USAGE` updated; exit codes 0/1/2 keep their meaning.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/init/verify-scope-starter.test.js`:

```js
test('composeStarter applies ci, localRuns and ciSkipped after rules, and is unchanged without apply', () => {
  const workspace = { tool: null, packages: [], rootScripts: { test: 'node --test' }, skipped: [] };
  const base = composeStarter({ workspace });
  assert.deepEqual(Object.keys(base), ['checks', 'rules']);
  const applied = composeStarter({ workspace, apply: { ci: { tests: { workflow: 'ci.yml', job: 'verify' } }, localRuns: true, ciSkipped: true } });
  assert.deepEqual(Object.keys(applied), ['checks', 'rules', 'ci', 'localRuns', 'ciSkipped']);
  assert.deepEqual([applied.ci, applied.localRuns, applied.ciSkipped], [{ tests: { workflow: 'ci.yml', job: 'verify' } }, 'on-request', 'not-needed']);
  assert.deepEqual({ checks: applied.checks, rules: applied.rules }, base);
  assert.deepEqual(Object.keys(composeStarter({ workspace, apply: { ci: {}, localRuns: false, ciSkipped: false } })), ['checks', 'rules']);
});
```

In `tests/bin-lib/init/init-verify-scope-cli.test.js`, through the file's `runCliSync` wrapper, with a helper `project({ scripts, workflows, decl })` that builds a scratch root (`package.json` with the scripts, `.github/workflows/{name}` files, and `.claude-tweaks/verify-scope.json` when `decl` is given, written as `JSON.stringify(decl, null, 2) + '\n'`), `ALWAYS_WF` = an always-run PR workflow with nameless job `verify` running `node --test`, `DECL` = `{ checks: { tests: 'node --test' }, rules: [] }`, and `GATED_WF` = a PR workflow whose job `t` has `needs: changes` and `if: needs.changes.outputs.s == 'true'` and runs `node --test`, beside a `changes` job with no draft read:

```js
test('AC15.1: --write --apply ci,localRuns creates a readDeclaration-valid file holding the proposed ci and localRuns', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const r = run(['--root', root, '--write', '--apply', 'ci,localRuns', '--json']);
  assert.equal(r.code, 0);
  const parsed = readDeclaration(path.join(root, '.claude-tweaks', 'verify-scope.json'));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.decl.localRuns, 'on-request');
  assert.deepEqual([parsed.decl.ci.tests.workflow, parsed.decl.ci.tests.job], ['ci.yml', 'verify']);
  assert.deepEqual(JSON.parse(r.stdout).applied, ['ci.tests', 'localRuns']);
});

test('AC15.2: --apply localRuns on a file with ci and no localRuns adds only that key', () => {
  const decl = { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify', waitSeconds: 1200 } } };
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl });
  const r = run(['--root', root, '--apply', 'localRuns']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'added localRuns: "on-request"\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), 'utf8')), { ...decl, localRuns: 'on-request' });
});

test('AC15.3: --apply ci on a file with one of two proposed suites already sourced adds only the other', () => {
  const wf = 'on: pull_request\njobs:\n  verify:\n    runs-on: x\n    steps:\n      - run: node a.js\n      - run: node b.js\n';
  const decl = { checks: { tests: { a: 'node a.js', b: 'node b.js' } }, rules: [], ci: { a: { workflow: 'other.yml', job: 'mine' } } };
  const root = project({ scripts: {}, workflows: { 'ci.yml': wf }, decl });
  const r = run(['--root', root, '--apply', 'ci']);
  assert.equal(r.stdout, 'added ci.b: ci.yml / verify\n');
  const after = JSON.parse(fs.readFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), 'utf8'));
  assert.deepEqual(after.ci, { a: { workflow: 'other.yml', job: 'mine' }, b: { workflow: 'ci.yml', job: 'verify' } });
});

test('AC15.4: --apply ciSkipped on a file with no ci block exits 1 naming ciSkipped and leaves the file byte-identical', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: {}, decl: DECL });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  const before = fs.readFileSync(file);
  const r = run(['--root', root, '--apply', 'ciSkipped']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--apply ciSkipped: needs a ci block — nothing written/);
  assert.ok(before.equals(fs.readFileSync(file)));
});

test('AC15.5: --apply with --drift exits 2', () => {
  const root = project({ scripts: {}, workflows: {} });
  for (const args of [['--drift', '--apply', 'ci'], ['--apply'], ['--apply', 'ci,,localRuns'], ['--apply', 'everything']]) {
    assert.equal(run(['--root', root, ...args]).code, 2, args.join(' '));
  }
});

test('AC15.6: a file written by --write and then extended by --apply differs only by the added members', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  run(['--root', root, '--write']);
  const first = fs.readFileSync(file, 'utf8');
  const r = run(['--root', root, '--apply', 'ci,localRuns']);
  assert.doesNotMatch(r.stdout, /reformatted/);
  const second = fs.readFileSync(file, 'utf8');
  const { ci, localRuns, ...rest } = JSON.parse(second);
  assert.equal(`${JSON.stringify(rest, null, 2)}\n`, first);
  assert.deepEqual([ci, localRuns], [{ tests: { workflow: 'ci.yml', job: 'verify' } }, 'on-request']);
  assert.equal(run(['--root', root, '--apply', 'ci,localRuns']).stdout, 'nothing to add\n');
});

test('AC16.1, AC16.2: --drift --json names the sourced suites in ciWithoutLocalRuns, and gives [] with localRuns', () => {
  const ci = { tests: { workflow: 'ci.yml', job: 'verify' } };
  const without = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: { ...DECL, ci } });
  const a = JSON.parse(run(['--root', without, '--drift', '--json']).stdout);
  assert.deepEqual(a.ciWithoutLocalRuns, ['tests']);
  assert.deepEqual([a.ci.proposed, a.ci.localRuns], [[], true]);
  const withKey = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: { ...DECL, ci, localRuns: 'on-request' } });
  assert.deepEqual(JSON.parse(run(['--root', withKey, '--drift', '--json']).stdout).ciWithoutLocalRuns, []);
});

test('AC16.3: workflow files are read only through readWorkflowSet', () => {
  const src = fs.readFileSync(CLI, 'utf8');
  assert.match(src, /readWorkflowSet\(/);
  assert.doesNotMatch(src, /readdirSync|\.ya\?ml|\.yml|\.yaml/);
});

test('proposal mode prints the CI sources block, and nothing extra when there is nothing to say', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': GATED_WF } });
  const r = run(['--root', root]);
  assert.match(r.stdout, /\nCI sources:\n  tests: ci\.yml \/ t\n  localRuns: "localRuns": "on-request" is not declared — apply with --apply localRuns\n  ciSkipped: CI can skip the job behind tests — apply with --apply ciSkipped\n$/);
  const bare = project({ scripts: {}, workflows: {} });
  assert.doesNotMatch(run(['--root', bare]).stdout, /CI sources/);
  assert.deepEqual(JSON.parse(run(['--root', bare, '--json']).stdout).ci, { proposed: [], notProposed: [], localRuns: false, ciSkipped: [], unreadable: [], prWorkflows: 0 });
});

test('an unparsed workflow is warned about on stderr and never reads as no job', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': 'on: pull_request\njobs:\n  a:\n    if: *c\n    runs-on: x\n' } });
  const r = run(['--root', root, '--json']);
  assert.match(r.stderr, /warning: skipped \.github\/workflows\/ci\.yml — anchor or alias in jobs:\n/);
  assert.equal(JSON.parse(r.stdout).ci.notProposed[0].reason, 'not judged: .github/workflows/ci.yml was not read');
});

test('a .github/workflows that is a regular file is unreadable, not empty', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: {} });
  fs.mkdirSync(path.join(root, '.github'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github', 'workflows'), 'not a directory');
  const ci = JSON.parse(run(['--root', root, '--json']).stdout).ci;
  assert.equal(ci.unreadable[0].workflow, '.github/workflows');
  assert.equal(ci.notProposed[0].reason, 'not judged: .github/workflows was not read');
});

test('--apply keeps a hand-formatted file\'s values, uses its indentation and says it reformatted', () => {
  const decl = { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify' } } };
  for (const [label, text, indent, newline] of [
    ['four spaces, no trailing newline', JSON.stringify(decl, null, 4), '    ', ''],
    ['tabs', `${JSON.stringify(decl, null, '\t')}\n`, '\t', '\n'],
    ['one line', `${JSON.stringify(decl)}\n`, '  ', '\n'],
  ]) {
    const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
    const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const r = run(['--root', root, '--apply', 'localRuns']);
    assert.equal(r.code, 0, label);
    assert.equal(fs.readFileSync(file, 'utf8'), `${JSON.stringify({ ...decl, localRuns: 'on-request' }, null, indent)}${newline}`, label);
    assert.equal(/reformatted/.test(r.stdout), label === 'one line', label);
  }
});

test('--apply on an invalid or absent declaration exits 1 and writes nothing; --write --apply leaves an existing file alone', () => {
  const absent = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const a = run(['--root', absent, '--apply', 'ci']);
  assert.equal(a.code, 1);
  assert.match(a.stderr, /no declaration at .* — pass --write to create it/);
  const existing = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: DECL });
  const file = path.join(existing, '.claude-tweaks', 'verify-scope.json');
  const before = fs.readFileSync(file);
  const w = run(['--root', existing, '--write', '--apply', 'ci,localRuns']);
  assert.equal(w.code, 0);
  assert.match(w.stdout, /exists: .* \(left unchanged\)/);
  assert.ok(before.equals(fs.readFileSync(file)));
  const refused = project({ scripts: { test: 'node --test' }, workflows: {} });
  assert.equal(run(['--root', refused, '--write', '--apply', 'localRuns']).code, 1);
  assert.throws(() => fs.readFileSync(path.join(refused, '.claude-tweaks', 'verify-scope.json')), /ENOENT/);
});

test('a relative --root resolves against the injected cwd for --apply too', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify' } } } });
  const r = run(['--root', path.basename(root), '--apply', 'localRuns'], { cwd: path.dirname(root) });
  assert.equal(r.stdout, 'added localRuns: "on-request"\n');
});
```

Add one `spawnCli` smoke case: `--write --apply ci,localRuns` on the `ALWAYS_WF` project exits 0 and the file parses. `run` is the file's existing in-process wrapper; pass `cwd` the way case `AC9.1` in that file does.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/init/init-verify-scope-cli.test.js tests/bin-lib/init/verify-scope-starter.test.js`
Expected: FAIL — `unknown flag: --apply` (exit 2 where 0 is expected), and `composeStarter` ignoring `apply`.

- [ ] **Step 3: Implement**

As Behaviour above. The existing-file text is read once with read-and-catch (`fs.readFileSync` in `try`), never `existsSync` then read. All output goes through `d.stdout` / `d.stderr`; no `process.exitCode` inside `run`.

Proof(public-contract): every pre-existing case in `tests/bin-lib/init/init-verify-scope-cli.test.js` — the stdout lines, the JSON keys `declaration, written, existed, path, skipped` and `declared, missingSuites, extraSuites, skipped`, and the exit codes — passes unedited, the new JSON keys are additions only, a project with no suites and no workflows prints byte-identical text, and `--apply` validates its candidate with `readDeclaration` before any write, so a file this CLI writes is always one `verify.js` accepts.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/init/ tests/path-guard-conformance.test.js tests/bin-lib/cli-entry-conformance.test.js tests/bin-lib/exit-code-conformance.test.js`
Expected: PASS, with no pre-existing case in `init-verify-scope-cli.test.js` edited.

- [ ] **Step 5: Commit**

Message: `Print and apply the CI-source proposal from init-verify-scope.js — a CI sources block, drift fields and --apply (#6452)`.

- [ ] **Step 6: Controller step — real-input probe (run by the orchestrating session, not the implementer)**

Read-only, never `--write` or `--apply`: run `node plugin/bin/init-verify-scope.js --root "{repo}" --drift --json` and `node plugin/bin/ci-workflow-review.js --root "{repo}" --drift` for each of `terminal-config`, `azure-ai-template`, `crm-plus`, `omnidocs`, `marketing-cloud`, `memenu-app`, `recommender-system`, `baymax-medical-helper`, `engagement-api`, `dispatch` and this repository under `/Users/thomasholknielsen/Code Workspaces/`. Reconcile against counts the CLIs did not compute: the proposed job names against the job names GitHub listed for those repositories' runs on 2026-12-04 (`verify`; `Validate / Unit Tests & Onboarding Smoke`), and per repository the number of declared suites (`jq` over its `verify-scope.json`) against `proposed + notProposed + already sourced`. Write the output to `$PIPELINE_RUN_DIR/evidence/sibling-probe.txt` and one `AC evidence` decision entry; a mismatch is a defect to fix before Task 7.

---

### Task 7: Init skill text and its conformance pins

**Role:** integration

**Files:**
- Modify: `plugin/skills/init/bootstrap/step-06-6-verify-scope.md`
- Modify: `plugin/skills/init/update-mode.md` (Verify-Scope Drift row and the paragraph after it; CI Workflow Review row)
- Modify: `plugin/skills/init/bootstrap/step-22-ci-workflow-review.md`
- Modify: `plugin/skills/init/SKILL.md` (Step 22's paragraph)
- Test: `tests/init-ci-workflow-review-conformance.test.js`
- Test: `tests/bin-lib/init/init-verify-scope-cli.test.js` (prose-to-code pin, below)

**Interfaces:**
- Consumes: the CLI flags and JSON fields of Task 6; `CHECKS` (Task 4); `REASONS` (Task 5).

Text to write (the spec's Deliverables 7 and 8 are the source; the four Update Mode report lines are copied from Deliverable 8 byte for byte):

- `step-06-6-verify-scope.md`: section 1 says the command also prints a `CI sources` block (what a proposed line, a not-proposed line, the `localRuns` line and the `ciSkipped` line mean, and that an unreadable workflow is a `warning: skipped` line, never "no job"). Section 2: the table gains the `CI sources` block. Interactive: the write question's recommended option runs `--write --apply ci` when the block proposes a source (plain `--write` otherwise); then, only when the write the user chose included `ci` (a plain `--write`, a skipped write, or a block with no proposed source asks neither follow-up question, since `--apply localRuns` and `--apply ciSkipped` are refused without a `ci` block), and when the block carries the `localRuns` line, one separate `AskUserQuestion` (recommended yes) whose text says what the key changes — the spec's Current State paragraph "What `localRuns` changes", including that a pipeline still re-runs with `--local` when CI skipped the job and logs it — applied with `--apply localRuns`; then, when the block carries the `ciSkipped` line, another with no recommended option, whose text says the key declares that a skip means the suite was not needed, must not be set when the `if:` can skip for another reason, and does nothing while the PR is a draft — applied with `--apply ciSkipped`. `auto`: `--write --apply ci,localRuns` when a source is proposed (plain `--write` otherwise), one `AUTO` line naming the sources, never `ciSkipped`, and when the block carries the `ciSkipped` line one `SKIP` line naming the command `node "${CLAUDE_PLUGIN_ROOT}/bin/init-verify-scope.js" --root . --apply ciSkipped`. Section 3 gains: never writes `ciSkipped` without a yes; never edits an existing declaration (Update Mode's job).
- `update-mode.md` Verify-Scope Drift: the Detection cell names the two new JSON fields; the Surfacing cell gains the four report lines, each only when it applies (the fourth only when `ci.prWorkflows` is above zero), one more line per not-proposed suite with candidates and per warning, and the `warning: skipped {file} — {reason}` lines for `ci.unreadable`. A paragraph after the table: interactive, one question per applicable key in the order `ci`, `localRuns`, `ciSkipped`, each applied on yes with `--apply`; in a mode that asks nothing the lines carry the paste-ready `--apply` command and nothing is written; a declined offer is asked again on the next run and recorded nowhere; these lines do not count toward Phase 1u.6's Total drift count and are listed where the CI Workflow Review row's lines are listed (the Quick Audit block on the early exit, the report-only block on the full pass).
- `update-mode.md` CI Workflow Review row's Signal cell, `step-22-ci-workflow-review.md`'s check table and its "Read the result" bullet (a workflow unparsed only for `step alias in jobs: step-level if: not counted` got every check but the step-gated push check), and `init/SKILL.md` Step 22's sentence: name the three new checks.

- [ ] **Step 1: Find every pin on the prose being changed**

Run: `git grep -n -F -e 'Write starter (Recommended)' -e 'wrote starter .claude-tweaks/verify-scope.json' -e 'not in workspace; packages' -e 'got every check but concurrency' -e 'draft-skip-with-ci-source' -- tests plugin docs` and list each hit outside the four files above in the task report as re-pointed or unaffected. Then `git grep -n -i -e 'five checks' -e 'the five' -- plugin/skills plugin/bin docs/plugin-structure.md docs/skill-graph.md tests/init-ci-workflow-review-conformance.test.js`: a count of the review's checks becomes eight (Task 8 owns the two `docs/` files).

- [ ] **Step 2: Write the failing tests**

In `tests/init-ci-workflow-review-conformance.test.js`, following that file's read-the-file-then-assert style, with each positive test's assertions in one function a go-red control also calls on mutated text:

```js
test('AC17.1: step-06-6 names the CI sources block, the three separate decisions and the auto branch that never writes ciSkipped', () => { assertStep066(read(STEP_066)); });
test('AC17.1: each step-06-6 fact can go red', () => {
  for (const cut of ['CI sources', '--write --apply ci', '--apply localRuns', '--apply ciSkipped', 'does nothing while the PR is a draft']) {
    assert.throws(() => assertStep066(read(STEP_066).split(cut).join('')), undefined, cut);
  }
});
test('AC17.2: update-mode.md carries the four Verify-Scope report lines verbatim and keeps them out of the drift total', () => { assertDriftRow(read(UPDATE_MODE)); });
test('AC17.2: each Verify-Scope report line can go red', () => {
  for (const line of FOUR_LINES) assert.throws(() => assertDriftRow(read(UPDATE_MODE).split(line).join('')), undefined, line);
});
test('AC17.3: step-22, init/SKILL.md Step 22 and the CI Workflow Review row name the three new checks', () => {
  for (const file of [STEP_22, INIT_SKILL, UPDATE_MODE]) for (const check of NEW_CHECKS) assert.ok(read(file).includes(`\`${check}\``), `${file}: ${check}`);
});
```

`FOUR_LINES` are the four report lines of spec Deliverable 8 as string literals; `assertDriftRow` also requires `do not count toward Phase 1u.6's Total drift count`, `ciWithoutLocalRuns` and `--apply`; `assertStep066` requires the five cut strings plus `"localRuns": "on-request"`, `SKIP` and `re-runs with \`--local\``; `NEW_CHECKS` is `Object.keys(CHECKS).slice(5)`. The file's existing `step-22's check table matches CHECKS row for row` test already fails until the table gains the three rows.

In `tests/bin-lib/init/init-verify-scope-cli.test.js`: `the --apply commands step-06-6 and update-mode.md print are accepted by the CLI` — extract every `--apply {list}` from the two files' text and assert `parseArgs(['--root', '.', '--apply', list])` does not throw.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test tests/init-ci-workflow-review-conformance.test.js`
Expected: FAIL — AC17.1, AC17.2, AC17.3 and the check-table row test.

- [ ] **Step 4: Write the prose**

As listed above. Fully-qualified `/claude-tweaks:{skill}` wherever a skill is named in instruction text. No em-dash-free rewrite of neighbouring text; touch only the rows and sentences named.

- [ ] **Step 5: Run the tests and the byte check**

Run: `node --test tests/init-ci-workflow-review-conformance.test.js tests/bin-lib/init/init-verify-scope-cli.test.js tests/bin-lib/skill-audit/` then `wc -c plugin/skills/init/update-mode.md plugin/skills/init/SKILL.md`.
Expected: PASS; `update-mode.md` under 47,250 bytes.

- [ ] **Step 6: Commit**

Message: `Offer the CI-source proposal in init Step 6.6 and Update Mode — three separate decisions, report lines outside the drift total (#6452)`.

---

### Task 8: Shared contracts and documents

**Role:** integration

**Files:**
- Modify: `plugin/skills/_shared/ci-skips-drafts.md` (§ Coexistence with the `ci` verification source)
- Modify: `plugin/skills/test/ci-source.md` (§ Declaration)
- Modify: `docs/plugin-structure.md` (the `plugin/bin/lib/init/` entry, the `merge-verification.js` entry, the two CLI lines, the `ci-audit` reader entry if it lists fields)
- Modify: `docs/skill-graph.md` (init section: the `ci-skips-drafts.md` and `bin/ci-workflow-review.js` rows; a row for `bin/init-verify-scope.js`'s new use if the section lists that CLI)
- Test: `tests/ci-skips-drafts-conformance.test.js`
- Test: `tests/init-ci-workflow-review-conformance.test.js`

**Interfaces:**
- Consumes: the check ids (Task 4), field names (Tasks 1-3), CLI flags (Task 6).

Text to write:

- `ci-skips-drafts.md` § Coexistence: after the two-shape list, two further shapes a `ci` declaration can meet — (a) the declared job runs only when another job's output allows it (a change-detection job): a skip leaves no verdict and the suite runs on this machine, unless the project declares `"ciSkipped": "not-needed"` (`test/ci-source.md` § A job CI skipped), reported as `ci-source-job-skipped-on-job-output`; (b) that gating job reads the PR's draft flag: on a draft PR a skip is never a verdict, with or without `ciSkipped`, so under `pr-first`, where a run's PR stays a draft until merge, every verify during the pipeline runs the suite on this machine, reported as `draft-skip-behind-job-output`; the remedy is to let the suite run on drafts. The sentence "With a job-level skip it degrades harmlessly: …" is replaced by one that states the cost: with a job-level skip every verify on a draft PR falls back on `ci-job-skipped-on-draft` after one poll and runs the suite on this machine, and `ciSkipped` never reads a draft-time skip as a verdict. The paragraph names `ci-source-job-not-in-workflow` beside `draft-skip-with-ci-source` as what init's review reports.
- `test/ci-source.md` § Declaration: one sentence after the field table — `/claude-tweaks:init` proposes this block from the PR workflow job that already runs the suite's command, and offers `localRuns` and `ciSkipped` with it (`init/bootstrap/step-06-6-verify-scope.md`; Update Mode's Verify-Scope Drift for an existing declaration).
- `docs/plugin-structure.md`: `ci-source-jobs.js` and `ci-source-proposal.js` in the `plugin/bin/lib/init/` entry; `ci-workflow-review.js`'s "five checks" becomes eight with the three ids, `readCiSources`' `ciSkipped`, the step-alias reason; `merge-verification.js`'s reader (3) gains `jobs[…, draftReference]` and `normalizeJobAnchors`; the facts reader's fields; `init-verify-scope.js`'s usage line, `--apply`, the `ci` object and `ciWithoutLocalRuns`.
- `docs/skill-graph.md`: the init rows say the review's module also reads through `normalizeJobAnchors`, `readWorkflowFacts` and `bin/lib/init/ci-source-jobs.js`, that three of its findings cite § Coexistence, and that Step 6.6 and Update Mode's Verify-Scope Drift run `bin/init-verify-scope.js` with `--apply`.

- [ ] **Step 1: Find every pin on the text being changed**

Run: `git grep -n -F -e 'degrades harmlessly' -e 'Declaring both is a misconfiguration' -e 'ci-job-skipped-on-draft' -e 'five checks' -- tests plugin docs` and `git grep -n -E 'jobs\[\{id, if, stepIfCount, concurrency\}\]' -- docs tests plugin`. List each hit in the task report as changed, re-pointed or unaffected. Hits under `docs/journeys/` that count the review's checks are updated in place; `CHANGELOG.md` is history and stays.

- [ ] **Step 2: Write the failing tests**

In `tests/ci-skips-drafts-conformance.test.js`, in that file's fact-list style (one assertion function, one go-red control per fact):

```js
test('AC17.4: § Coexistence describes both job-output shapes and no longer calls the draft fallback harmless', () => { assertCoexistence(coexistenceSection()); });
test('AC17.4: each § Coexistence fact can go red', () => {
  for (const fact of COEXISTENCE_FACTS) assert.throws(() => assertCoexistence(coexistenceSection().split(fact).join('')), undefined, fact);
  assert.throws(() => assertCoexistence(`${coexistenceSection()} it degrades harmlessly`));
});
```

`COEXISTENCE_FACTS` = `` '`ci-source-job-skipped-on-job-output`' ``, `` '`draft-skip-behind-job-output`' ``, `` '`ci-source-job-not-in-workflow`' ``, `'runs the suite on this machine'`, `` '`"ciSkipped": "not-needed"`' ``; `assertCoexistence` requires each fact and `doesNotMatch(/harmless/)`; `coexistenceSection()` is the text from that `##` heading to the next. Add `'ci-source.md § Declaration points at init\'s proposal'` asserting the section holds `step-06-6-verify-scope.md`.

In `tests/init-ci-workflow-review-conformance.test.js`, update `STRUCTURE_FACTS`' `reader: the shape fields` pattern to the new job fields (`jobs\[\{id, if, stepIfCount, concurrency, draftReference\}\]`) in the same commit as the docs line, and extend the two docs tests: `docs/plugin-structure.md` names `ci-source-jobs.js`, `ci-source-proposal.js`, `normalizeJobAnchors`, `--apply` and `ciWithoutLocalRuns`; `docs/skill-graph.md`'s init section names `ci-source-jobs.js`.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test tests/ci-skips-drafts-conformance.test.js tests/init-ci-workflow-review-conformance.test.js`
Expected: FAIL — AC17.4 and the two docs tests.

- [ ] **Step 4: Write the text**

As listed above. Reason names and wording follow #6607's merged text in both files (`ci-job-skipped-on-draft`, `ci-job-skipped-before-ready`, `ci-job-skipped`).

- [ ] **Step 5: Run the tests**

Run: `node --test tests/ci-skips-drafts-conformance.test.js tests/init-ci-workflow-review-conformance.test.js tests/bin-lib/skill-audit/ tests/skill-graph-conformance.test.js`
Expected: PASS (drop a path from the command if it does not exist in this checkout, and say so in the report).

- [ ] **Step 6: Commit**

Message: `Document the job-output shapes of a ci source — ci-skips-drafts § Coexistence, ci-source § Declaration, structure and graph docs (#6452)`.

---

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1 (reader additions) | 1 |
| Deliverable 2 (normaliser) | 2 |
| Deliverable 3 (listed jobs, `resolveSource`) | 3 |
| Deliverable 4 (review through the normaliser, three checks, `readCiSources`) | 4 |
| Deliverable 5 (proposal) | 5 |
| Deliverable 6 (CLI output, drift fields, `--apply`, unreadable) | 6 |
| Deliverable 7 (Step 6.6) | 7 |
| Deliverable 8 (Update Mode) | 7 |
| Deliverable 9 (documents) | 7, 8 |
| AC1.5 (pre-existing reader assertions still hold) | 1, Step 5: the two reader test files run with no pre-existing assertion on an existing field or reason edited |
| AC17.5 (the conformance suites that pin these files pass) | 7 Step 5 and 8 Step 5 run both suites; AC16.3's path-guard half is Task 6 Step 4 |
| AC18.1 (`npm test -- --full` passes) | Waived AC18.1: the full suite is run by PR CI on the pushed branch and by `/claude-tweaks:build` Common Step 5's verification, not by a plan task (Global Constraints). |

Decisions this plan makes where the spec is silent, for the reviewer to judge: a workflow with a job whose step list is not fully known is listed in the proposal's `unreadable` (its alias step could run a suite command), so an unmatched suite reads `not judged`, never "no job"; `--write --apply` on an existing file applies nothing (as `--write` alone); `--apply` without `--write` on an absent file exits 1; the `CI sources` text block is omitted when it would be empty.
