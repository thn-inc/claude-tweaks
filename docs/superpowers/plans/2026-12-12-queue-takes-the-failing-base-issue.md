# Queue Takes the Failing-Base Issue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The session lane's queue never leaves a record carrying the engine's failing-base marker to the engine, whatever its size.

**Architecture:** A new dependency-free module `plugin/bin/lib/engine/base-failed-marker.js` is the single definition of the marker's text (`markerLine` writes it, `hasBaseFailedMarker` reads it). `engineSmallExclusions` in `plugin/bin/lib/dispatch/engine-small.js` skips a singleton whose `g[0].body` carries the marker, so both callers (the module pull's `runEngineSmall` and the retained fence's `runFence`/`entriesFromFiles`) get the skip from one place. Four prose places gain one sentence each.

**Tech Stack:** Node 18+ CommonJS, `node:test`, `node:assert`.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T141747-spec-6999/work/6999-spec.md` (record #6999)

Scope keywords: engine-small, engineSmallExclusions, base-failed, failing-base

## Global Constraints

- Marker format, verbatim from the spec: `<!-- engine-base-failed {repoName} {first 7 of sha} {changed} -->`; reader regex per line, trimmed, CRLF read as LF: `^<!-- engine-base-failed [A-Za-z0-9_.-]+ [0-9a-f]{7,40} (main|machine|cannot-tell) -->$`.
- `changed` set is closed: `main`, `machine`, `cannot-tell`. `markerLine` throws on any other value, on a repository name outside `[A-Za-z0-9_.-]+`, and on a sha not matching `^[0-9a-f]{7,40}$` (uppercase refused, not folded).
- The marker module requires nothing but Node built-ins (`require('node:...')` only — zero requires is fine). It must never load `admit.js`, `small-route.js`'s callers or any other engine module.
- The marker moves a record only out of the `engine-small` exclusion; it adds no entry, writes nothing, changes no other pass or the pass order. It is never evidence of authorship or build permission: the grant (`auto:build`) stays the trust boundary.
- `plugin/skills/dispatch/queue-pull-script.md` is 52,363 B against `RAIL_BYTES` 52,500 (137 B headroom): its edit adds at most 70 B. Each new prose sentence goes after the existing description it extends, never replacing a pinned one.
- Governing project skill `dispatch-queue-exclusion-addition`, quoted rules that apply:
  - "Change the module, then mirror the script" (anti-pattern row "Changing only the retained `queue-pull-script.md`"). Here the mirror needs no code edit: the retained fence calls `require('…/dispatch/engine-small.js').runFence`, which runs the same `engineSmallExclusions`; only line 8's bullet prose changes.
  - "Trimming clauses from the retained `queue-pull-script.md` to fit a new bullet | The file sits at the Read rail … and a trimmed clause usually takes its consequence with it."
  - "A single-pass fixture over `makeContext`/`runPasses` records an unexpected call or argv in an array inside the fake and asserts on it … after `runPasses` returns: the module catches a step's throw as a step error, so an assertion inside the fake can never fail." The new pass tests assert after `pull()` returns, as the existing `engineSmallPull` tests do.
  - Site 11: "Nothing to edit for a non-removing reason" — no list edits; the reason `engine-small` is unchanged, so sites 1–13 need no new registration.
- Commit subjects: `{Verb} {what} — {detail}`.

## Review Focus

1. A body whose marker line carries trailing spaces or a tab, or a CRLF body: the line still matches (trim + CRLF→LF). Test in Task 1.
2. A marker with `Main`/`other` as `changed` or an uppercase sha: never read (closed set, case-sensitive). Test in Task 1.
3. A non-string body (`null`, a number, an object): `hasBaseFailedMarker` is false and never throws, so one odd record cannot fail the whole pass. Test in Task 1 and Task 2 (AC6).
4. A marked small record inside a two-record group: untouched, no entry, as today. Test in Task 2.
5. A marked record without `auto:build`: no way into the queue (the pool fetch filters on the label). Test in Task 2 (AC5).

---

### Task 1: The marker module

**Role:** integration

**Files:**
- Create: `plugin/bin/lib/engine/base-failed-marker.js`
- Test: `tests/bin-lib/engine/base-failed-marker.test.js`

**Interfaces:**
- Produces: `CHANGED_VALUES: readonly string[]` (`['main', 'machine', 'cannot-tell']`, frozen); `markerLine(repoName: string, sha: string, changed: string) -> string` (throws `TypeError` with a message naming the bad argument); `hasBaseFailedMarker(body: unknown) -> boolean`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/base-failed-marker.test.js` (`'use strict'`, `node:test`, `node:assert`, require the module via `path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine', 'base-failed-marker')`). `const SHA40 = 'a0f99e6c1b2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f'`.

```js
test('AC1.1: markerLine main is exact; the reader finds it among other lines, with CRLF and leading spaces', () => {
  const line = markerLine('claude-tweaks', SHA40, 'main');
  assert.equal(line, '<!-- engine-base-failed claude-tweaks a0f99e6 main -->');
  assert.equal(hasBaseFailedMarker(`Main fails.\n\n${line}\nmore text`), true);
  assert.equal(hasBaseFailedMarker(`Main fails.\r\n   ${line}\r\nmore\r\n`), true);
  assert.equal(hasBaseFailedMarker(`x\n${line} \t\ny`), true, 'trailing whitespace is trimmed');
});
test('AC2.1: markerLine cannot-tell is exact and read', () => {
  const line = markerLine('claude-tweaks', SHA40, 'cannot-tell');
  assert.equal(line, '<!-- engine-base-failed claude-tweaks a0f99e6 cannot-tell -->');
  assert.equal(hasBaseFailedMarker(`a\n${line}\n`), true);
});
test('AC3.1: round trip for every value and sha lengths 7, 12, 40', ...);   // loop CHANGED_VALUES x [SHA40.slice(0,7), SHA40.slice(0,12), SHA40]; assert hasBaseFailedMarker(markerLine('claude-tweaks', sha, v)) === true; assert.deepEqual([...CHANGED_VALUES], ['main', 'machine', 'cannot-tell'])
test('AC3.2: markerLine throws on a 6-char, an uppercase and a non-hex sha', ...); // 'a0f99e', 'A0F99E6', 'a0f99e6z' each assert.throws(..., TypeError)
test('markerLine throws on an unknown changed value and a bad repository name', ...); // 'other', 'Main', '' ; repo 'claude tweaks', 'a/b', ''; non-string args
test('AC4.1: the module source requires only node: built-ins', ...);
test('AC7.1: the reader refuses an inline marker, an unknown value, a non-string body and another engine marker', ...);
```

AC4.1 test: read the module source with `fs.readFileSync`, collect every `require\(\s*(['"`])([^'"`]+)\1\s*\)` match, assert every specifier starts with `node:`; go-red control in the same test: the same collector over `src + "\nrequire('../engine/admit');"` yields a non-`node:` specifier.

AC7.1 cases, each `false`: `'see <!-- engine-base-failed claude-tweaks a0f99e6 main --> here'`, `'<!-- engine-base-failed claude-tweaks a0f99e6 other -->'`, `'<!-- engine-base-failed claude-tweaks A0F99E6 main -->'`, `undefined`, `null`, `42`, `{}`, `'<!-- engine-question claude-tweaks#5 q1 test -->'`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/engine/base-failed-marker.test.js`
Expected: FAIL — `Cannot find module`.

- [ ] **Step 3: Implement the module.** Header comment (prose, a few lines) states: (a) it is the single definition of the engine's failing-base marker — the engine's filing code writes it with `markerLine`, the queue reads it with `hasBaseFailedMarker` (#6999); (b) it requires nothing but Node built-ins so `dispatch/engine-small.js` can load it without the engine's dependency tree; (c) trust: the marker only moves a record out of the `engine-small` exclusion; it is never evidence of who wrote the issue or that it may be built — the queue still takes only open records carrying the maintainer's `auto:build` grant, which stays the trust boundary; (d) extension rule: the set of `changed` values is closed (`main`, `machine`, `cannot-tell`) and a reader refuses a value it does not know, so a mistyped marker is not read; a new value is added to `hasBaseFailedMarker` in a release before any writer emits it (expand, then use). Reader: `typeof body !== 'string'` → `false`; else split `body.replace(/\r\n/g, '\n')` on `\n` and test each `line.trim()` against the Global Constraints regex (built from `CHANGED_VALUES` or written out — either, as long as the test pins it).

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/bin-lib/engine/base-failed-marker.test.js`
Expected: PASS, all tests.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/base-failed-marker.js tests/bin-lib/engine/base-failed-marker.test.js
git commit -m "Add the failing-base marker module — markerLine and hasBaseFailedMarker (#6999)"
```

### Task 2: The engine-small pass skips a marked record

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/dispatch/engine-small.js` (`engineSmallExclusions`'s singleton loop; one top-level require)
- Test: `tests/bin-lib/dispatch/queue-pull.test.js` (the "#6395: the engine-small pass" section, after the test `engine-small: omitting it excludes nothing …`)

**Interfaces:**
- Consumes: `hasBaseFailedMarker(body)`, `markerLine(repoName, sha, changed)` from Task 1.
- Produces: no new export in either module (spec: "no other change to either" caller); `engineSmallExclusions` keeps its signature and output shape.

- [ ] **Step 1: Write the failing tests.** In the section add `const MARKER = require('../../../plugin/bin/lib/engine/base-failed-marker').markerLine('claude-tweaks', 'a0f99e6c1b2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f', 'main');` and `const marked = (number, labels = SMALL_LABELS, changed = 'main') => ({ ...smallRec(number, labels), body: \`Main fails.\n\n\${…markerLine with changed…}\n\` });`.

```js
test('AC8.1: a marked small ready granted record is not left to the engine; the unmarked one is', () => {
  const r = engineSmallPull({ groups: [[smallRec(9101, SMALL_LABELS)], [marked(9107, SMALL_LABELS)]] });
  assert.deepEqual(entriesOf(r, 'engine-small'), [{ reason: 'engine-small', records: [9101], detail: { route: 'small' } }]);
  assert.ok(r.errs.includes('engine-small: left to the engine: #9101\n'), r.stderr);
  assert.ok(!r.stderr.includes('#9107'), r.stderr);
});
test('AC2.1: the cannot-tell marker also keeps a small ready granted record from the engine', ...); // groups [[marked(9107, SMALL_LABELS, 'cannot-tell')]] -> entries []
test('AC9.1: every small record marked -> no entry and no left-to-the-engine line', ...); // groups [[marked(9107, SMALL_LABELS)], [marked(9108, SMALL_LABELS)]]; entries []; assert.ok(!r.stderr.includes('engine-small: left to the engine'))
test('AC11.1: the marked record stays in dispatch-groups.json and bare drain can rank it', ...); // same groups as AC8.1; groupNumbers(r) deepEqual [[9101],[9107]]; rankNext(r.json('dispatch-groups.json'), r.json('dispatch-exclusions.json')).map(c => c.number) includes 9107 and not 9101
test('AC6.1: a small ready granted record with no string body is excluded as today', ...); // groups [[smallRec(9101, SMALL_LABELS)], [{...smallRec(9102, SMALL_LABELS), body: null}], [{...smallRec(9103, SMALL_LABELS), body: 7}]] -> records [9101, 9102, 9103]
test('AC5.1/AC5.2: a marked record without auto:build gets no way in', ...);
test('engine-small: a marked small record in a two-record group is untouched', ...); // groups [[marked(9108, SMALL_LABELS), smallRec(9109, ['auto:build','ready','size:medium'])]] -> entries []; groupNumbers deepEqual [[9108, 9109]]
test('AC12.1: the retained fence entriesFromFiles returns no entry for the marked record', ...);
```

AC5 test: (a) the pool fetch requires the grant — run `pull(S1())` (the default passes, which include the pool fetch) and assert one of its recorded `ghCalls` starts `['issue', 'list', '--label', 'auto:build']`; no export is added to `queue-pull.js`; (b) `engineSmallExclusions({ groups: [[marked(9110, ['ready', 'size:low'])]], keyOn: true, readCard: () => ({ ok: true, text: CARD_ON }), stderr })` returns `[]` and the input groups array is deep-equal to a copy taken before the call (the marker adds nothing and mutates nothing).

AC12.1 test: through the existing `runFence` export (no new export — it calls `entriesFromFiles` with the same arguments): write `[[smallRec(9101, SMALL_LABELS)], [marked(9107, SMALL_LABELS)]]` to a temp `groups.json` and `[]` to a temp `exclusions.json` (`fs.mkdtempSync(path.join(os.tmpdir(), …))`, removed in `t.after`), call `runFence({ exclusionsPath, groupsPath, integrationBranch: 'main', stderr: { write: (s) => errs.push(s) }, deps: { resolvePolicy: () => ({ 'engine-takes-small': { value: 'on' } }), run: () => CARD_ON } })`; assert it returns `0` and the exclusions file (read with `JSON.parse`) deep-equals `[{ reason: 'engine-small', records: [9101], detail: { route: 'small' } }]`.

AC10.1 needs no new test: the existing `engine-small: key off -> no exclusion and no card read` must stay green (Step 4 runs it).

- [ ] **Step 2: Run to verify the new tests fail**

Run: `node --test --test-name-pattern="engine-small|AC(2|5|6|8|9|11|12)" tests/bin-lib/dispatch/queue-pull.test.js`
Expected: AC8.1, AC2.1, AC9.1, AC12.1 FAIL (9107 is excluded today); AC6.1, AC11.1-ranking, two-record-group and AC5 may already pass (they pin today's behavior).

- [ ] **Step 3: Implement.** In `engine-small.js` add `const { hasBaseFailedMarker } = require('../engine/base-failed-marker');` beside the existing requires; in the singleton loop add `&& !hasBaseFailedMarker(g[0].body)` after `isSmallRoute(g[0])`; extend the loop's comment by one clause: a record carrying the engine's failing-base marker is the session lane's whatever its size (#6999). `module.exports` is unchanged.

- [ ] **Step 4: Run to verify they pass, the existing engine-small tests included**

Run: `node --test --test-name-pattern="engine-small|AC(2|5|6|8|9|10|11|12)" tests/bin-lib/dispatch/queue-pull.test.js`
Expected: PASS, 0 failures (includes `engine-small: key off …` and the AC4.1 registration test).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/dispatch/engine-small.js tests/bin-lib/dispatch/queue-pull.test.js
git commit -m "Keep the failing-base issue out of engine-small — the session lane takes it whatever its size (#6999)"
```

### Task 3: The four prose places

**Role:** transcription

**Files:**
- Modify: `plugin/skills/dispatch/queue-pull-notes.md` (end of the `## Engine-small pass (#6395)` paragraph, line 91)
- Modify: `plugin/skills/dispatch/driver-lane-report.md` (`## engine-small` paragraph, after the sentence ending "…says `engine: on`.")
- Modify: `plugin/skills/dispatch/queue-pull-script.md` (line 8, the `engine-small` bullet, after "Fails open.")
- Modify: `plugin/skills/_shared/policy-schema-express-driver.md` (the `engine-takes-small` row, after "…(non-removing: `#N` still dispatches it).")
- Modify: `docs/plugin-structure.md` (line 126's `engine-small.js (#6395 — …)` entry, and line 165's `plugin/bin/lib/engine/` module list — the repo lists every `plugin/bin/lib/` module there)

- [ ] **Step 1: Insert the sentences exactly**
  - notes, appended to line 91's paragraph: ` A record whose body carries the engine's failing-base marker line (\`bin/lib/engine/base-failed-marker.js\`, #6999) is never left to the engine, whatever its size: the pass skips it, so the session lane builds the engine's own issue for a failing base; the marker gives no way into the queue, which still needs \`auto:build\`.`
  - report, after "…says `engine: on`.": ` A record whose body carries the engine's failing-base marker is never left to the engine and never named in that line (#6999).`
  - script line 8, after "Fails open.": ` Never a record with the failing-base marker (#6999).` (≤ 70 B)
  - policy row, after "(non-removing: `#N` still dispatches it).": ` A record carrying the engine's failing-base marker is never left to the engine, at any value (#6999).`
  - plugin-structure line 126, inside the `engine-small.js` entry right after "…from the integration branch's project card (`readCardFromGit`, `git show` only, no `gh`)": `, skipping a record whose body carries the engine's failing-base marker (`engine/base-failed-marker.js`'s `hasBaseFailedMarker`, #6999)`
  - plugin-structure line 165, appended to the `plugin/bin/lib/engine/` module list in the same `name.js (…)` style as its neighbours: `base-failed-marker.js (the engine's failing-base issue marker, one definition: `markerLine` writes it, `hasBaseFailedMarker` reads it; the `changed` set is closed — `main`, `machine`, `cannot-tell`; Node built-ins only, so `dispatch/engine-small.js` loads it without the engine's dependency tree, #6999)`

- [ ] **Step 2: Check the rail**

Run: `wc -c plugin/skills/dispatch/queue-pull-script.md`
Expected: ≤ 52500.

- [ ] **Step 3: Run the prose and dispatch suites**

Run: `npm test -- tests/bin-lib/dispatch/*.test.js tests/bin-lib/engine/base-failed-marker.test.js tests/policy-schema.test.js tests/policy-protected-paths.test.js tests/dispatch-typed-authority-reasons.test.js tests/dispatch-unlanded-blocker-consumers-conformance.test.js tests/dispatch-queue-pull-cutover-prose.test.js tests/skill-size-single-source.test.js`
Expected: PASS, 0 failures (AC13.1: the parity tests run as part of `tests/bin-lib/dispatch/*.test.js`). Then `npm test` (impact-selected) for any other pin the edits touch; fix a pin by moving the new sentence after the pinned one, never by editing the pinned text.

- [ ] **Step 4: Commit**

```bash
git add plugin/skills/dispatch/queue-pull-notes.md plugin/skills/dispatch/driver-lane-report.md plugin/skills/dispatch/queue-pull-script.md plugin/skills/_shared/policy-schema-express-driver.md docs/plugin-structure.md
git commit -m "Say the failing-base issue is never left to the engine — four prose places and plugin-structure (#6999)"
```

## Spec coverage map

| AC | Where |
|---|---|
| AC13.1 | Task 3 Step 3's `npm test -- tests/bin-lib/dispatch/*.test.js tests/bin-lib/engine/base-failed-marker.test.js …` run, parity tests included |

## Check B (scope keywords) classification

Plan-audit's scope-keyword sweep listed files naming `engine-small`; each is classified here. Changed: `docs/plugin-structure.md` (Task 3). No change, with the reason:
- `plugin/skills/dispatch/SKILL.md` (line 113 "not left to the engine (`engine-small`, #6395)"; line 175's `Loop:` list), `firing-exclusion.md`, `next-ranking.md`, `mcp-transport.md` (card-read transport), `docs/skill-graph.md`, `docs/getting-started.md`, `plugin/bin/lib/dispatch/queue-pull.js` (PASSES row, `runEngineSmall` — it calls `engineSmallExclusions` unchanged), the three ranking/driver/CLI journeys, `tests/dispatch-queue-pull-cutover-prose.test.js`, `tests/ready-gate-callers-conformance.test.js`: they name the reason or its ranking skip, which is unchanged; none restates which records the pass takes beyond "left to the engine", which stays true.
- `docs/journeys/answer-the-end-of-the-engine-period-6395.md` line 44 and `plugin/bin/lib/policy-schema.js` line 129–130's summary: one-line summaries of phase 1; the four spec-named places carry the full rule (spec Deliverable 8 names exactly those four).
- `tests/bin-lib/dispatch/queue-pull-fixtures.js`, `queue-pull-helpers.js`, `queue-pull-oracle.js`, `queue-pull-parity-ac1.test.js`, `tests/bin-lib/engine/small-route.test.js`: fixtures carry no body, so the skip never fires there and parity holds (both twins call the same `engineSmallExclusions`); AC12.1 pins the fence's compute half directly.
- `docs/plans/…-ledger.md` and `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/*`: pipeline state and the design, not code.

Waived AC10.1: covered by the existing test `engine-small: key off -> no exclusion and no card read`, which Task 2 Step 4 runs.
