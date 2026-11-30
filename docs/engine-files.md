# The engine's shared files

The engine, cc-router's agent and the hub run in separate repositories and meet through files. This document names those files, says who writes and reads each, and lists the required fields of every shape. The shapes are decided; the values in the example files are only picture. The vocabularies below are pinned equal to the validators in `plugin/bin/lib/engine/shapes.js` by a test, so a change to one without the other fails.

## Paths

| File | Where | Written by | Read by |
|---|---|---|---|
| `.claude-tweaks/project-card.yml` | In a repository, on main | the maintainer | the engine |
| `~/.claude-tweaks/engine/` | The engine's folder on a machine | the engine | the engine |
| `events.jsonl` | In the engine's folder, one per machine | the engine | cc-router's agent, which carries it |
| `allowance.json` | In the engine's folder | cc-router's agent | the engine; a file with no `reserve` fails its validator, while the engine's reader treats an invalid or missing file as no file |
| `weights.json` | In the engine's folder | the maintainer | `engine report` only |
| `baseline.json` | In the engine's folder | setup, once | `engine report` |
| `lock` | In the engine's folder | the engine process that holds it | every `engine` command |
| `items/{repository name}-{issue number}/` | In the engine's folder, one per item; `{repository name}` is the bare repository name, without the owner | the engine | the engine |
| `checkpoint.json` | In the item's folder | the engine | the engine |
| `handoff-card.txt` | In the item's folder | the engine | the engine |
| `findings.json` | In the item's folder; the text is the reviewer's, written by the engine | the engine | the engine |
| `workers/` | In the item's folder; the workers' output | the engine | the engine |
| `workers/{name}.tally.jsonl` | In the item's folder; one worker's running token tally, appended after every message | the engine | the engine, which reads a partial one after a restart |

## Event kinds

The closed set of twelve kinds. A line of `events.jsonl` is one JSON object with one of these kinds.

| Kind | Required fields |
|---|---|
| `planned` | `process`, `route`, `stations`, `card`, `models`, `mode` |
| `started` | `station`, `step`, `try`, `due` |
| `finished` | `station`, `step`, `try`, `outcome` |
| `sent-back` | `to`, `reason` |
| `interrupted` | — |
| `waiting` | `reason` |
| `decided` | `decision`, `by` |
| `held` | `text` |
| `stopped` | — |
| `refused` | `reason` |
| `paused` | `by`, `text` |
| `resumed` | `by`, `text` |

Every event requires: `v`, `key`, `at`, `repo`, `item`, `order`, `account`, `kind`.

`repo` and `item` are present on every event but may be null: `item` is null for an event about a repository, and `repo` and `item` are both null for an event about the machine. A null `repo` with an `item` fails. A `refused` event is about one item, so its `repo` and `item` must not be null. This supersedes the earlier rule that `repo` and `item` are never null. `order` is null or an integer, as before.

A worker block requires: `model`, `effort`, `turns`, `firstTurn`, `tokens`.

Refused reasons: `body-too-long`, `screen-path`, `blocked`, `part-of-an-order`, `conventions-too-long`, `claimed`, `not-small`, `not-ready`, `not-granted`

Waiting reasons: `tokens`, `no-allowance`, `questions`, `setup`

Pause by: `maintainer`, `engine`

Pause reasons: `silence`, `restart`

A `refused` or `waiting` event's `reason` must be one of its list, `paused` and `resumed` carry `by` from Pause by, and a `paused` event's `reason`, when present, is one of Pause reasons. The reasons of `held` and `sent-back` events are free text until a later part closes them.

## Required fields

| Shape | Version | Required fields |
|---|---|---|
| `checkpoint` | `v` | `v`, `item`, `process`, `route`, `card`, `branch`, `models`, `commit`, `pushed`, `last`, `roundTrips`, `restarts`, `worker`, `pr`, `at` |
| `checkpoint.last` | — | `station`, `step`, `try` |
| `worker block` | — | `model`, `effort`, `turns`, `firstTurn`, `tokens` |
| `finished worker block` | — | `rewritten` |
| `readings` | — | `instruction`, `sensitive`, `asked` |
| `handoff card` | `CARD {n}` | `Item:`, `Did:`, `Changed:`, `Decided:`, `For the next step:`, `Open:`, `STATUS:` |
| `findings` | `v` | `v`, `readings`, `findings` |
| `finding` | — | `id`, `inside`, `ship`, `where`, `text`, `state` |
| `weights` | `v` | `v`, `measured`, `unit` |
| `model weights` | — | `input`, `output`, `cacheWrite`, `cacheRead` |
| `allowance` | `v` | `v`, `account`, `weeklyLeft`, `fiveHourLeft`, `reserve`, `readAt` |
| `allowance.reserve` | — | `weekly`, `fiveHour` |
| `project card` | `card` | `card`, `engine`, `merge-grants-from`, `tests`, `ci`, `guarded`, `screens` |
| `project card tests` | — | `affected`, `full` |
| `project card ci` | — | `workflow`, `job`, `starts-on` |
| `convention` | — | `paths`, `read` |
| `process data` | `version` | `process`, `version`, `routes`, `roundTrips`, `waitingForYou`, `worker`, `stations`, `handoffCard`, `fit` |
| `worker step` | — | `brief`, `tier`, `tools`, `turns`, `context`, `tries`, `due` |

The finished worker block's `rewritten` is in addition to the worker block's fields. The handoff card's labels each start a line, in this order, once.

Token kinds: `input`, `output`, `cacheWrite`, `cacheRead`

A worker block's tokens carry each kind as a non-negative integer.

Finding states: `listed`, `open`, `fixed`, `filed #N`

In `filed #N`, N is an issue number.

Card statuses: `done`, `partial`, `gap`

A handoff card's STATUS line holds one of them.

Engine values: `on`, `off`

The project card's merge-grants-from is a YYYY-MM-DD date. Its conventions list is optional; each entry is a convention.

Weight models: `sonnet`, `opus`. Validator rule: at least one of sonnet, opus is required; each one present is checked for the four model-weight fields, and every other key passes unvalidated.

## Versions and change

- Every version is an integer of at least 1. A reader accepts any such integer, including one larger than it knows, and rejects a missing, fractional, zero or string version.
- A shape only gains fields: the new goes beside the old, nothing is renamed, and every validator accepts unknown extra fields. A known field keeps its type and meaning.
- The event kinds are a closed set of twelve kinds. A new kind is a contract change that needs a release note, and a copy of the validator in another repository rejects it until it re-copies.
- The handoff card's first line is `CARD {n}`; a bare `CARD` fails. The card's limit counts the text with `\r\n` read as `\n`.
- Findings, weights and allowance carry a `v` the storyboard (the design's filled-in examples these shapes were copied from, `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/storyboard.md`) did not write; the project card keeps its `card` key and the process data its `version`.
- `sent-back` and `interrupted` are kinds of their own. The storyboard wrote both as outcomes of a `finished` event; `sent-back` requires `to` and `reason`.
- `rewritten` is required only on a `finished` worker block, and is optional on an interrupted worker block.
- `events.jsonl` is append-only history that outlives process versions, so a `finished` event for a step the process data does not know passes on its common and kind fields. A worker block it carries is still validated, including `rewritten`; only a step the process data knows as a worker step must carry one.
- The reviewer's `readings` ride on the `finished` event of the Review step's read step, and are validated when present.
- Text read from a file is split on `\r?\n`, so a Windows checkout with CRLF line endings reads the same as an LF one.
- A release that changes an example says so in its release note. The other two repositories, `thn-inc/terminal-config` and `thn-inc/dispatch`, copy the examples from a named release.

Example versions: `event` 2, `checkpoint` 1, `handoffCard` 1, `findings` 1, `weights` 1, `allowance` 1, `projectCard` 1.

## Where the shapes live

- `plugin/engine/process.json` — the process data: stations, steps, limits, material kinds and the fit numbers. `fit.fixedLoad` is measured, not pictured, and `fit.trialRewrittenShare` (optional, a number from 0 to 1) is the re-written share of the trial worker's tokens; both come from `tools/engine-measure.js` and are written down in `docs/engine-setup-measurements.md`.
- `plugin/engine/briefs/{brief}.md` — where a later part puts the worker briefs; the fit test measures each against its pinned size in `fit.briefs`.
- `plugin/engine/examples/` — one versioned example per shared file shape.
- `tests/fixtures/engine/release-1/` — the first release's examples, frozen. A later release adds a `release-2/` beside it, and `tests/bin-lib/engine/release-compat.test.js` checks every release against the current validators.
- `plugin/bin/lib/engine/shapes.js` — one validator per shape, the project-card reader and the fit check.
- `tests/bin-lib/engine/shapes.test.js` and `tests/bin-lib/engine/process-fit.test.js` — the examples pass, broken ones fail, extra fields are tolerated, and the fit rule holds.
