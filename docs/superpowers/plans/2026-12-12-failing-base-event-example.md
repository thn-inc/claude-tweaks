# Event example for a failing base (#6998) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the shape of the engine's failing-base `waiting` event and the new `cleared` event that ends it, in the validator, the shared examples and `docs/engine-files.md`, before any code writes them.

**Architecture:** Add-only changes to `plugin/bin/lib/engine/shapes.js`: one more `WAIT_CAUSES` value, two closed sets, five typed optional fields whose rules live in `validateEvent` beside the existing "agent only beside cause" rule, and one new event kind. Five example lines join `plugin/engine/examples/events.jsonl`; `docs/engine-files.md` gains the lists, the kinds row and the pair's contract, and its pinning test follows.

**Tech Stack:** Node 20+, CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T140443-spec-6998/work/6998-spec.md` (record #6998)

Scope keywords: WAIT_CAUSES, base-failed

## Global Constraints

- Every validator change is add-only: no required list of an existing kind gains a field, no kind is removed, a closed set only gains values, no known field changes type (`tests/bin-lib/engine/release-compat.test.js` must pass unchanged).
- **Field rename (decided at plan time):** the spec's count field `failing` is named `failingTests` here. `FIELD_TYPES.event.failing` is already `['array']` (the deputy's failing list, #6815) and a known field's types are frozen; the spec's own Gotcha says that, when two parts give one field name different meanings, the part merged second renames its own. Every place the spec says `failing` for the count (the field list, the cross-field rules, the read set, the example lines) uses `failingTests`.
- `BASE_CHANGED` = `main`, `machine`, `cannot-tell`; `BASE_FAILURES` = `tests`, `install`; `WAIT_CAUSES` = `credential`, `base-failed`.
- A commit is 40 lowercase hex characters: `/^[0-9a-f]{40}$/`.
- Counts a test pins are written as the value on main plus this part's own, never a stale absolute: `EVENT_KINDS` is 16 on this base, so 17 after; the example file has 33 lines on this base, 38 after.
- The repo of all five example lines is `thn-inc/claude-tweaks`, `item` is `null`, `v` is 2, `account` is `a1`.

Waived tests/bin-lib/engine/example-table.js: read only — it already maps events.jsonl to validateEvent, so the new lines are validated without editing it.
Waived tests/bin-lib/engine/release-compat.test.js: run, never edited — AC11.1 requires it to pass unchanged.
Waived plugin/engine/scored.json: not touched — the example files are not scored files (spec Gotchas).

## Review Focus

- A `base-failed` wait with a null `repo` — the contract pairs waits by `repo`, so a null repo makes an unpairable line; refuse it (`base-failed waiting event requires a non-null repo and a null item`), the same shape as the `line`/`counted`/`measured` rule. Test in Task 1.
- `base` written in uppercase hex, or a 40-character non-hex string — refused by the commit regex, on both kinds. Test in Task 1.
- `lastPassed` present but `changed` missing — the missing field is reported, and the cross-field rule does not throw or report a second, misleading error. Test in Task 1.
- `failingTests` as a string (`"11"`) — refused by the type table, not silently coerced. Test in Task 1.
- The four non-`base` fields on a `cleared` line — a reader keys only on the read set; they are refused (allowed only beside a `waiting` event's `cause base-failed`) so the end-of-wait line stays a fixed shape. Test in Task 1.

---

### Task 1: Validator, its tests and the document's lists

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (the closed sets near `WAIT_CAUSES`, `EVENT_KINDS`, `EVENT_KIND_REQUIRED`, `EVENT_VOCABULARY`, `FIELD_TYPES.event`, `validateEvent`, `module.exports`)
- Modify: `docs/engine-files.md` (Event kinds table and lists, a new `## The failing base` section, Versions and change)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`
- Test: `tests/bin-lib/engine/measured-kind.test.js` (only if it pins the kind count — the spec cites line 46; on this base its asserts may have moved, grep `EVENT_KINDS`)

**Interfaces:**
- Produces (exported from `shapes.js`): `BASE_CHANGED` (frozen `['main','machine','cannot-tell']`), `BASE_FAILURES` (frozen `['tests','install']`), `BASE_FAILED_FIELDS` (frozen `['changed','failure','base','lastPassed','failingTests']`); `WAIT_CAUSES` now `['credential','base-failed']`; `EVENT_KINDS` gains `'cleared'` (appended last); `EVENT_KIND_REQUIRED.cleared` = `['reason','cause','base']`; `EVENT_VOCABULARY.waiting` gains `changed: BASE_CHANGED, failure: BASE_FAILURES`; `EVENT_VOCABULARY.cleared` = `{ reason: ['setup'], cause: ['base-failed'] }`.
- `FIELD_TYPES.event` gains `changed: ['string'], failure: ['string'], base: ['string'], lastPassed: ['null','string'], failingTests: ['integer']` (none of the five exists there today; grep to confirm before adding).

- [ ] **Step 1: Write the failing tests** (covers AC2.1, AC3.1, AC4.1, AC5.1, AC6.1, AC7.1, AC9.1, AC10.1, AC10.2; AC3.1's and AC6.1's `failing` is `failingTests` per Global Constraints) in `shapes.test.js`, one `test()` per bullet, using a helper `baseFailed(over)` = a valid waiting event (`kind: 'waiting', reason: 'setup', cause: 'base-failed', repo: 'thn-inc/claude-tweaks', item: null, changed: 'main', failure: 'tests', base: 'a'.repeat(40), lastPassed: 'b'.repeat(40), failingTests: 11`, plus the common envelope) and `cleared(over)` = `{ kind: 'cleared', reason: 'setup', cause: 'base-failed', item: null, base: 'c'.repeat(40), ... }`:
  - accepts `baseFailed()`; accepts `changed: 'cannot-tell', lastPassed: null`; refuses `changed: 'cannot-tell'` with a commit, `changed: 'main'` with `lastPassed: null`, `changed: 'machine'` with `lastPassed: null`.
  - refuses (`ok: false`) each of the five deleted one at a time; `changed: 'other'`; `failure: 'other'`; `base: 'a0f99e6'`; `base: 'A'.repeat(40)`; `failingTests: -1`; `failingTests: 1.5`; `failingTests: '11'`; `item: 5`; `repo: null`.
  - refuses a waiting event carrying each of the five with `cause: 'credential'` and with no cause, and its errors include `${field} is allowed only beside cause base-failed`.
  - refuses `failure: 'install', failingTests: 3`; `failure: 'tests', failingTests: 0`; `changed: 'machine', lastPassed` equal to `base`; accepts `failure: 'install', failingTests: 0`.
  - accepts `cleared()`, with and without `text`; refuses it without `reason`, without `cause`, without `base`, with `reason: 'tokens'`, `cause: 'credential'`, `base: 'a0f99e6'`, `item: 5`, and with `changed: 'main'` added.
  - with `lastPassed` set and `changed` deleted, the errors are exactly the missing-field error (no cross-field error beside it).
  - change `assert.strictEqual(EVENT_KINDS.length, 16)` to 17.
  In `engine-files-doc.test.js`: the existing "Waiting causes" pin compares with `S.WAIT_CAUSES` and needs no edit; add one mutation case beside `'a waiting cause added'` — `'base-failed removed from the waiting causes'` replacing `Waiting causes: \`credential\`, \`base-failed\`` with `Waiting causes: \`credential\`` — that must fail; assert (AC10.1, AC10.2) the `## The failing base` section contains `need a validator from this release or later` and `A reader that only displays events skips a kind it does not know`; and assert the document states `\`changed\`, \`failure\`, \`base\`, \`lastPassed\` and \`failingTests\` are allowed only beside \`cause\` \`base-failed\`` in the Event kinds section.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL after Step 1 (the base-failed cases and the kind count fail: `cleared` is not a kind and `base-failed` is not a cause)

- [ ] **Step 3: Implement in `shapes.js`** the Interfaces above, and in `validateEvent` next to the `agent is allowed only beside cause` line add `baseFailedErrors(event)` (a module-level function returning an error array):
  - `const bf = event.kind === 'waiting' && event.cause === 'base-failed'`. On a `waiting` event that is not `bf`, each of `BASE_FAILED_FIELDS` present gives `${field} is allowed only beside cause base-failed`. On a `cleared` event, each of the four other than `base` present gives the same message.
  - On `bf`: each of the five missing gives `base-failed waiting event requires ${field}`; `repo === null` or (`'item' in event` and `item !== null`) gives `base-failed waiting event requires a non-null repo and a null item`; on `cleared`, `item` other than null gives `cleared event requires a null item`.
  - `base` (both kinds) and a non-null `lastPassed` must match the commit regex: `${field} must be 40 lowercase hex characters`. `failingTests` integer below 0: `failingTests must not be negative`.
  - Cross-field rules only when both fields involved are present with valid types: `failure install requires failingTests 0`; `failure tests requires failingTests of at least 1`; `lastPassed must be null exactly when changed is cannot-tell`; `lastPassed must differ from base`.
  The vocabulary loop already refuses an out-of-set `changed`/`failure`/`reason`/`cause`; the type table already refuses wrong types.
  Then `docs/engine-files.md`: the kinds table gains `| \`cleared\` | \`reason\`, \`cause\`, \`base\` |`; "The closed set of sixteen kinds" and the Versions-and-change "closed set of sixteen kinds" both say seventeen, and that bullet's list of kinds an older validator copy rejects gains `cleared`; `Waiting causes: \`credential\`, \`base-failed\``; a paragraph after the Waiting agent line naming the five fields with their types and sets, the sentence the doc test asserts, and that `cleared` ends a failing base; a new `## The failing base` section (after `## The counted event`) carrying the spec's Deliverable 7 contract (scope `base:{repo}`, pairing by `repo`, `reason`, `cause`; start/end `at`s; an open wait is valid; a newer `waiting` replaces the open one and keeps its start; only the failing base writes `cleared`; `cleared` appended by `endWait` before the scope leaves `waiting.json`; hand-removing `waiting.json` is unsupported), Deliverable 8's read set (`kind`, `repo`, `at`, `reason`, `cause`, `changed`, `failure`, `failingTests`, `text`; envelope fields from `completeEvent`), and AC10.1/AC10.2: a reader validating with an older release's validator refuses these lines, while a display-only reader skips a kind it does not know (the release note half of AC10.1 is the record's own `## Release Note`, which the merge carries). Name `failingTests` and say why it is not `failing` in one clause.
  Proof(public-contract): `release-compat.test.js` passes unchanged (no required list gained a field, no kind removed, `WAIT_CAUSES` only gained `base-failed`, no field changed type), and `engine-files-doc.test.js` pins the document's Waiting causes list, kinds table and kind count to `shapes.js`, so the shared contract the hub copies is stated once and checked both ways.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/measured-kind.test.js`
Expected: PASS (AC11.1: `release-compat.test.js` passes with no edit to it)

- [ ] **Step 5: Commit**

`git add plugin/bin/lib/engine/shapes.js docs/engine-files.md tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js` (plus `measured-kind.test.js` if edited), commit `Add the failing-base wait and the cleared kind to the engine's event shapes — #6998`.

### Task 2: The five example lines

**Files:**
- Modify: `plugin/engine/examples/events.jsonl` (append five lines at the end)
- Test: `tests/bin-lib/engine/shapes.test.js` (AC7.1 list, the `waitingLines()` repo/item assertion)
- Test (adjust a count only if the new lines change it): `tests/bin-lib/engine/report.test.js`, `tests/bin-lib/engine/engine-cli.test.js`, `tests/bin-lib/engine/accept.test.js`, `tests/bin-lib/engine/measured-kind.test.js`

**Interfaces:**
- Consumes: Task 1's `validateEvent` accepting `base-failed` waits and `cleared`.

- [ ] **Step 1: Write the failing test** (covers AC1.1 through the existing example-table test, AC8.1, and AC12.1 through Step 4's seven-file run) — in `shapes.test.js`'s AC7.1 test, the example waiting events with a cause, mapped as `[e.cause, e.changed]`, become exactly `[['credential', undefined], ['base-failed','main'], ['base-failed','machine'], ['base-failed','cannot-tell'], ['base-failed','main']]` (keep the agent check for the credential line); and add `assert.strictEqual(EVENTS.filter((e) => e.kind === 'cleared').length, 1)`. Extend the `waitingLines()` repo/item assertion with four `[false, true]` entries and update its comment.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 (the examples carry no base-failed or cleared lines yet)

- [ ] **Step 3: Append the five lines** to `events.jsonl`, after the last line, each with `"v":2`, a `key` in the file's `"xxxx…"` style, `"repo":"thn-inc/claude-tweaks","item":null,"order":null,"account":"a1"`, and `at` values on 2026-12-14 in increasing order ending with the `cleared` line at `2026-12-14T10:40:00.000Z`. Commits: `base` a 40-hex value starting `a0f99e6`, `lastPassed` one starting `f3c2d10`, the cleared `base` one starting `4be0c11`. Fields and `text` verbatim from the spec's Deliverable 9:
  1. `changed: main, failure: tests, failingTests: 11` — "main at a0f99e6 fails 11 tests on this machine; the last base that passed here, f3c2d10, still passes: main changed"
  2. `changed: machine, failure: tests, failingTests: 11` — "main at a0f99e6 fails 11 tests on this machine; the last base that passed here, f3c2d10, fails the same 11 now: this machine changed, not main"
  3. `changed: cannot-tell, failure: tests, lastPassed: null, failingTests: 11` — "main at a0f99e6 fails 11 tests on this machine; no base has passed on this machine yet: the engine cannot tell whether main or this machine changed"
  4. `changed: main, failure: install, failingTests: 0` — "main at a0f99e6 fails its install step on this machine; the last base that passed here, f3c2d10, still passes: main changed"
  5. `kind: cleared, reason: setup, cause: base-failed` — "main at 4be0c11 passes on this machine: the engine goes on in this repository"
  Lines 1-4 are `kind: waiting, reason: setup, cause: base-failed`.

- [ ] **Step 4: Run the example readers**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/measured-kind.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/accept.test.js`
Expected: PASS (AC12.1 — the same seven files the spec names). Where a count one of them asserts moves because of the new lines, change only that count, as the value on this base plus the lines' contribution.

- [ ] **Step 5: Commit**

`git add plugin/engine/examples/events.jsonl tests/bin-lib/engine/shapes.test.js` (plus any reader test whose count moved), commit `Add the failing-base event examples — #6998`.
