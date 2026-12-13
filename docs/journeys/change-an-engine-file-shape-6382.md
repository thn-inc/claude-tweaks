---
files:
  - plugin/bin/lib/engine/shapes.js
  - plugin/engine/examples/*
  - docs/engine-files.md
  - tests/bin-lib/engine/release-compat.test.js
  - tests/bin-lib/engine/engine-files-doc.test.js
  - tests/bin-lib/engine/example-table.js
  - tests/bin-lib/engine/needs-list-scan.test.js
  - tests/fixtures/engine/release-1/*
---

# Change an Engine File Shape Without Breaking an Older Release's Files

**Persona:** A claude-tweaks maintainer building a later engine part. That part needs one more piece of information in a shared engine file, such as a new field on an event or a new waiting reason. They edit `plugin/bin/lib/engine/shapes.js` and an example under `plugin/engine/examples/`.
**Goal:** Add what the part needs so that every earlier release's files still validate against the new validators. A validator another repository copied from an earlier release can still reject a new file that uses a new value, so the release note names that change.
**Entry point:** `npm test` reports `not ok` in `tests/bin-lib/engine/release-compat.test.js` or `tests/bin-lib/engine/engine-files-doc.test.js`, or the maintainer opens `docs/engine-files.md` before editing.
**Success state:** The new field is optional and typed in `FIELD_TYPES`, every value it may take is listed, the release-1 examples still validate, and `docs/engine-files.md` names the change in the table or line the doc test reads. Both suites pass.

## Steps

### 1. Read the rule before editing
- **URL:** `docs/engine-files.md` (Event kinds, Required fields, Versions).
- **Action:** Find the shape being changed and its version key in the Required fields table's Version column (`v`; `card` for the project card; the `CARD {n}` first line for the handoff card; `version` for the process data).
- **Should feel:** Settled. A shape only gains fields, nothing is renamed, and every validator accepts unknown extra fields.
- **Should understand:**
  - A field that a release-1 file lacks can never become required. Release-1 files would then fail.
  - Closed value sets, such as refused reasons and waiting reasons, may gain a value but never lose one. The event kinds follow the same rule: removing a release-1 kind turns the compatibility test red, while adding one passes it. A new kind is still a contract change that needs a release note and a row in the Event kinds table.
  - A known field's type never changes.
  - A field that may ride only on some kinds or steps gets a placement check in `validateEvent` beside its type, naming the field in its error (`task is allowed only on started, finished and sent-back events`). A closed list several parts read, such as `NEEDS_WORDS`, is spelled once in `shapes.js`; a guard test fails on a second copy elsewhere under `plugin/bin`.
  - New example lines go on an item number the file does not use yet. Even so, the line-count pin in `shapes.test.js` and the report's checked-in output (`tests/bin-lib/engine/fixtures/report-expected.txt`) move, because the report adds up every item in the file. Take main's count and add your own lines; recompute the report output rather than hand-merging it: `report.test.js`'s AC1.1 builds it with `runOnce(exampleFolder())` and has no update switch, so check in the text that call returns.
  - A new shape gets its own example file, a row in `tests/bin-lib/engine/example-table.js`, and its file name in `AFTER_RELEASE_1` in `release-compat.test.js`. Release 1 has shipped, so the file is never copied into `release-1/`.
- **Red flags:**
  - Bumping `v` to "allow" a new required field. An older reader still meets files without it.
  - Editing the frozen `tests/fixtures/engine/release-1/` copies so the test passes.
  - Copying a new example into `release-1/` to clear `example {file} has no frozen copy`.

### 2. Read a red compatibility test
- **URL:** the failing assertion in `tests/bin-lib/engine/release-compat.test.js`.
- **Action:** Match the message to the rule it enforces:
  - `{LIST} gained required field {field}`: a field was made required.
  - `FIELD_TYPES.{shape}.{field} changed`: a known field's type changed.
  - `{SET} lost value {value}`: a value was removed from a closed set.
  - `a release-1 event kind was removed: {kind}`: an event kind that release 1 had is no longer in the closed set. Adding a kind is allowed.
  - A release-1 file name with a `{ ok: false, errors: [...] }` diff: an old example no longer validates.
  - `example {file} has no frozen copy: list it in AFTER_RELEASE_1 until a release freezes it`: a new example's table row has no matching entry in `AFTER_RELEASE_1`.
  - `AFTER_RELEASE_1 lists {file}, which is not in the example table`: a stale name was left behind after an example was renamed or removed.
  - `{file} is frozen in release 1 and also listed in AFTER_RELEASE_1`: a new example was copied into `release-1/`. Delete that copy and keep the name listed.
  - `release-1 file {file} has no validator in the example table`: a frozen file lost its table row.
- **Should feel:** Pinpointed. Each message names the list, shape or set and the field or value.
- **Should understand:** The event kinds are a closed set of eighteen. A new kind is a contract change: it needs a release note, and a copy of the validator in another repository rejects it until that copy is updated. A later release adds its own `release-2/` fixture directory beside `release-1/`; it never edits the release-1 snapshot.
- **Red flags:**
  - A message with no field or value named.
  - Widening a frozen literal in the test (`REQUIRED_1`, `FIELD_TYPES_1`, `VALUE_SETS_1`) to match the new code.

### 3. Bring the document in line
- **URL:** the failing assertion in `tests/bin-lib/engine/engine-files-doc.test.js`.
- **Action:** Add the new value or field to the table row or line the message names (for example `required fields of {kind}`, `waiting reasons` or `example versions`). Re-run both suites.
- **Should feel:** Mechanical. The doc tables are parsed and compared with the exported constants, so the message says which row disagrees.
- **Should understand:** The document and `shapes.js` are one contract written twice. The test exists so that neither one changes alone.
- **Red flags:**
  - Rewording the null-rule sentences the test quotes. They are pinned verbatim, so the test goes red even though nothing in the rule changed.
  - A new constant exported from `shapes.js` that the document never names.

## Origin
- Created during the build of #6382, which added the engine's shared file shapes as tested examples, validators, the `docs/engine-files.md` path and shape list, and the frozen release-1 fixture with its compatibility test.
- Updated during the build of #6456. It added the four hub-credential shapes after release 1 shipped, plus `AFTER_RELEASE_1` and its four coverage messages in `release-compat.test.js`.
- Updated during the build of #6807, which added the `word` kind: the compatibility test now fails only when a release-1 event kind is removed, and the closed set holds thirteen kinds.
- Updated during the build of #6816, which added the `line` kind: the closed set now holds fourteen kinds.
- Updated during the build of #6814, which added the `measured` kind: the closed set now holds fifteen kinds.
- Updated during the build of #6953, which added the `counted` kind: the closed set now holds sixteen kinds.
- Updated during the build of #6998, which added the `cleared` kind and the `base-failed` waiting cause with its five fields: the closed set now holds seventeen kinds.
- Updated during the build of #7020, which added the optional `task` and `tasks` event fields with their placement checks, the closed `NEEDS_WORDS` list and its guard test, and nine example lines for item 7010: a new item still moves the line-count pin and the report's checked-in output.
- Updated during the build of #7017, which added the `given-back` kind: the closed set now holds eighteen kinds.
