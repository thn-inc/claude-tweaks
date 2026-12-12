---
name: versioned-contract-release-fixture
description: Use when adding or changing a file shape that another repository or an earlier release reads — an engine example under plugin/engine/examples/, a validator, required list, closed value set or FIELD_TYPES entry in plugin/bin/lib/engine/shapes.js, or a tests/fixtures/engine/release-N/ directory — or when cutting a release that freezes one. Covers why tests over the live examples cannot catch a breaking change, the frozen fixture plus literal snapshots, the direction each pin checks, and the red results you must not fix by editing the frozen side. Keywords - release fixture, frozen, release-1, release-compat, compatibility, shapes.js, FIELD_TYPES, required list, value set, event kinds, shared file shape, breaking rename.
---

# Versioned contract release fixture

## Overview

A shape that other repositories copy (the engine's event, checkpoint, findings, weights, allowance, handoff-card and project-card files, the hub-credential GitHub identity, token, token report and repositories files, `docs/engine-files.md`) cannot be guarded by tests over its live examples. A rename changes the validator, the live example and the test together, and every suite stays green. #6382's final review showed exactly this. The guard is a copy nobody edits: `tests/fixtures/engine/release-1/` holds byte copies of the examples, and `tests/bin-lib/engine/release-compat.test.js` holds that release's required lists, value sets and field types as literals.

## Key Patterns

### Freeze the files and the vocabulary, both as literals

- The fixture directory holds byte copies of `plugin/engine/examples/`, plus a `README.md` that states the freeze rule. The test excludes the README by name and asserts each of the directory's other files has a row in `EXAMPLE_TABLE` (`tests/bin-lib/engine/example-table.js`, shared with `shapes.test.js`) and each table row is either frozen there or named in the test's `AFTER_RELEASE_1` list, so a new example still fails until it is named there.
- The snapshots (`REQUIRED_1`, `EVENT_KIND_REQUIRED_1`, `PROJECT_CARD_SECTIONS_1`, `EVENT_KINDS_1`, `VALUE_SETS_1`, `FIELD_TYPES_1`) are typed out in the test. Importing them from `shapes.js` would compare the code with itself.
- Each frozen file is read through `tests/helpers/read-skill.js`'s `readText` and must validate as `{ ok: true, errors: [] }`.

### What each pin allows

| Pin | A change may | A change may not |
|---|---|---|
| Required lists (`assertListsOnlyShrink`) | drop a required field | add a required field: a release-1 file lacks it |
| `FIELD_TYPES` (`assertTypesUnchanged`) | add a new field, under a name the shape's map does not already hold: the event map is one map for every kind, so a name another kind uses with a different type cannot be reused (#6998 renamed its `failing` count to `failingTests`, beside the deputy's `failing` list) | change a known field's types, or drop a shape |
| Closed value sets (`assertValueSetsKept`) | add a value | drop a value a release-1 file may hold |
| Event kinds (`assertKindsKept`) | add a kind | drop a kind a release-1 file may hold |

These pins check one direction: today's validators accept every frozen release's files. A validator copied into another repository from an earlier release reading today's files is a different direction. The release-note rule in `docs/engine-files.md` covers it (a new kind is rejected by an older copy until it re-copies), not this test. A dropped required field, a new value or a new event kind passes the pins but can still break such a copy (#6807's `word` kind), so a change like that needs a release note. A new kind is also a contract change: it updates `docs/engine-files.md`'s kind count in both places it is stated, which `engine-files-doc.test.js` pins. Two more sites move with a new kind and no test pins them: the count in `docs/journeys/change-an-engine-file-shape-6382.md`'s "Should understand" line, and the Versions-and-change bullet's list of kinds a validator copy made before them rejects (`word`, `line`, …). #6998's journey still said sixteen until review caught it.

### Before and after the release ships

- Release 1 has shipped (v6.182.0), so `release-1/` and its literals are frozen: never edit or re-copy them. An example added later is listed in `AFTER_RELEASE_1` instead of copied, until the release that adds `release-2/` freezes it and empties the list. A later release adds `release-2/` beside it with its own snapshot literals. The test names `RELEASE_1` only, so adding `release-2/` means extending it to check every release.

## Decision Framework

| `release-compat.test.js` goes red on | Do |
|---|---|
| `gained required field X` | Make X optional: add it to `FIELD_TYPES` and leave the required list alone |
| `FIELD_TYPES.{shape}.{field} changed` | Add a new field beside the old one; the old one keeps its type |
| `{SET} lost value V` | Keep V and add the new value beside it |
| A release-1 file's `{ ok: false, errors }` | The validator rejects an old file: fix the validator |
| `example {f} has no frozen copy` | A new example: list it in `AFTER_RELEASE_1` (never copy it into `release-1/`) |
| `AFTER_RELEASE_1 lists {f}…` | Remove the stale name: the example was renamed or deleted |
| `{f} is frozen in release 1 and also listed in AFTER_RELEASE_1` | A new example was copied into `release-1/`: delete that copy and keep the name listed |
| `release-1 file {f} has no validator in the example table` | A frozen file lost its `EXAMPLE_TABLE` row: restore the row, since today's validators must still read every release-1 file |
| `a release-1 event kind was removed: {kind}` | Keep the kind in `EVENT_KINDS`; a new kind goes beside it, never in its place |

## Project Conventions

- Every validator accepts unknown extra fields (`shapes.js` header), which is what makes adding a field safe for a copied older validator.
- `tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit.
- That test pins only the closed-list lines it names (`lineNames(text, 'Event kinds', 'Waiting causes:')` and its siblings). A new value set exported from `shapes.js` with its own doc line (`Base changed:`) stays unpinned until you add its `lineNames` assertion and a go-red case to the drift test; #6998's two new lines went in without them and review caught it.
- Its `tableRows` reads every `|` line under `## Event kinds` as a kind row, not only the first table's, so a new field's or object's keys there go in a bullet list, never a table (the held event's `about` keys, #6954).
- The test keeps a go-red case for each helper: a gained field, a changed type, a removed shape or set, each spliced into a copy of the exports.
- A line added to `plugin/engine/examples/events.jsonl` moves two counts beside the shape pins: `shapes.test.js` AC1.1's parsed-line count and the `events read N` line of `tests/bin-lib/engine/fixtures/report-expected.txt`, which `report.test.js` compares byte for byte. Update both in the commit that adds the line (#6953's example line left them behind and `report.test.js` went red a task later). A line dated after every existing example also moves that report's `day N of 28` and `the loop's time` lines (#6998's 2026-12-14 lines took day 1 to day 6 and tokens waiting from 49% to 98%).

## Common Operations

    node tools/run-tests.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/engine-files-doc.test.js
    git diff --no-index --stat plugin/engine/examples tests/fixtures/engine/release-1

The second command lists the files that differ since the freeze (a live example changed after release 1, e.g. `events.jsonl`) plus each example listed in `AFTER_RELEASE_1`, all expected until release 2 freezes them.

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| Guarding the shape only with tests over `plugin/engine/examples/` | A coordinated rename edits the example and the validator together and stays green (#6382 final review) |
| Importing the snapshot lists from `shapes.js` | The pin compares the code with itself and can never go red |
| Editing `release-1/` or widening `REQUIRED_1`, `FIELD_TYPES_1` or `VALUE_SETS_1` to make the test pass | It erases the record of what other repositories already copied (`docs/journeys/change-an-engine-file-shape-6382.md`) |
| Reading a frozen file with a raw `fs.readFileSync` | A CRLF checkout reads different bytes; use `readText` |
| A new kind's own test pinning the whole kind list or its count (`BASE_KINDS + 1`, a literal of main's kinds, `EVENT_KINDS.length === 15`) | The next kind any branch adds turns that feature's test red as well (#6814's `measured-kind.test.js`), one more site beside the count pin that already exists. The count is pinned once, in `shapes.test.js`, `engine-files-doc.test.js` holds the doc to `EVENT_KINDS.length`, and `release-compat.test.js` pins the kinds no change may drop; a kind's own test asserts only that its kind is present |

## Reference

- `plugin/bin/lib/engine/shapes.js`, `plugin/engine/examples/`, `tests/fixtures/engine/release-1/`
- `tests/bin-lib/engine/release-compat.test.js`, `tests/bin-lib/engine/example-table.js`, `tests/bin-lib/engine/engine-files-doc.test.js`
- `docs/engine-files.md` (Versions and change), `docs/journeys/change-an-engine-file-shape-6382.md`
