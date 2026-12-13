# Limits Table and the Needs Line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make each known limit of an engine worker's environment data (`plugin/engine/limits.json`), let a builder name what it needs on one `Needs:` card line from a closed list, tell it so in a brief fragment only where the door reads `engine-takes-wider: on`, add the engine's own note when a changed test's failing output shows a sandbox refusal, and show a `Needs: other` card's words on a hold.

**Architecture:** A new data file and reader module (`limits.json`, `limits.js`) own the table and the `Needs:` grammar; `shapes.js` owns the closed word list and validates the optional card line by calling `parseNeeds` through a lazy require (no load-time cycle). The Build step appends a separate brief fragment when the admitted plan's `wider` is true; the Test step's failure path checks failure blocks of the item's changed test files for a refusal pattern before its base comparison; `holds.js` adds one line from the last card.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T194326-spec-7016/work/7016-spec.md` (record #7016)

Scope keywords: NEEDS_WORDS, parseNeeds, limits.json, needs.md, handoffCard

## Global Constraints

- The closed list, exactly and in this order: `github`, `sandbox`, `protected`, `network`, `tool`, `remove`, `rename`, `other`; lowercase, case-sensitive; spelled once, as `NEEDS_WORDS` in `plugin/bin/lib/engine/shapes.js` (frozen array); every other module imports it.
- `Needs:` grammar: `Needs: {word} {words}`, `{words}` trimmed and not empty for every word, `other` included. `github` only: the line ends with `; done-when: yes` or `; done-when: no`, split at the LAST `; done-when: `. Result `{ need, words, doneWhen }`, `doneWhen` boolean for github, `null` otherwise. The engine never guesses a need.
- `VERSIONS.handoffCard` stays 1. Every addition (card line, event field, example file) is optional and add-only.
- With `plan.wider` not true, the builder's input is byte-identical to today's.
- Refusal `pattern` is a plain substring, never a regular expression.
- The sandbox note's text lives only in `plugin/engine/limits.json`: each refusal is `{ name, pattern, note }`, and the engine hands back the matched refusal's `note` as written. No module composes or spells the note inline (plan review, decided for the owner: "a fixed note from the table").
- Do not hand-edit `plugin/engine/scored.json`. `tests/bin-lib/engine/scored-stamp.test.js` is expected red on this branch until the maintainer's score (ledger row 2); no task tries to make it pass.
- No step gets a wider right; no line makes the engine delete, rename or write on a worker's word.

## Review Focus

1. A `Needs:` line sitting inside the Open: section would be read as part of a gap card's question: `cardOpenReading` must end the section at the `Needs:` line (Task 2 test).
2. A failure block's file named as an absolute path (`test at /abs/work/tests/x.test.js:1:1`) must still match the changed relative path `tests/x.test.js` (Task 4 test).
3. A `Needs:` line with Windows line endings (`
`) parses the same as with `
` (Task 2 test).
4. A `Needs: other` whose words are only issue references (`#12`) leaves nothing to show: the hold carries no builder line rather than an empty quote (Task 5 test).
5. A card whose `Needs:` line comes before `Open:` or after `STATUS:` is invalid, never silently accepted (Task 2 test).

---

### Task 1: The limits table, the closed list and `parseNeeds`

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (add and export `NEEDS_WORDS` beside the other closed vocabularies)
- Create: `plugin/engine/limits.json`
- Create: `plugin/bin/lib/engine/limits.js`
- Test: `tests/bin-lib/engine/limits.test.js` (new)

**Interfaces:**
- Produces: `shapes.NEEDS_WORDS` (frozen array of the eight words); `limits.parseNeeds(line: string) -> { ok: true, need, words, doneWhen } | { ok: false, error: string }`; `limits.validateLimits(obj) -> { ok, errors: string[] }`; `limits.loadLimits(file = LIMITS_PATH) -> table` (throws with the errors joined when invalid); `limits.refusalsOf(table) -> [{ name, pattern, note }]` (the sandbox line's, `[]` when none); `limits.LIMITS_PATH`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/limits.test.js`:
  - `parseNeeds accepts each word of the closed list`: `parseNeeds('Needs: network to add the package yaml')` deep-equals `{ ok: true, need: 'network', words: 'to add the package yaml', doneWhen: null }`; the same shape for `sandbox`, `protected`, `tool`, `remove`, `rename`, `other` with words `'x y'`.
  - `parseNeeds table of cases`: `'Needs: other jq'` -> `{ ok: true, need: 'other', words: 'jq', doneWhen: null }`; `'Needs: github mark #1; see #2; done-when: no'` -> `{ ok: true, need: 'github', words: 'mark #1; see #2', doneWhen: false }`; `'Needs: github add the label; done-when: yes'` -> `doneWhen: true`; `ok: false` for `'Needs: git x'`, `'Needs:'`, `'Needs: Network x'`, `'Needs: other'`, `'Needs: other   '`, `'Needs: github mark #1'`, `'Needs: github mark #1; done-when: maybe'`, `'Needs: github ; done-when: yes'` (no edit words).
  - `the shipped table validates and has one line per word but other`: `loadLimits()` returns `v: 1` and its `lines.map(l => l.need)` sorted equals `NEEDS_WORDS.filter(w => w !== 'other')` sorted; `refusalsOf(loadLimits())` contains `{ name: 'ps', pattern: 'ps: operation not permitted', note: 'A test you changed needs `ps`, which the test sandbox refuses: write the test without it.' }`.
  - `validateLimits names the word`: a copy of the shipped table without the `tool` line fails with an error containing `tool`; one with `refusals: []` on the `network` line fails with an error containing `network`; one with a second `github` line fails with an error containing `github`; one with a line `need: 'git'` fails naming `git`; one with `need: 'other'` fails naming `other`; one whose sandbox refusal has no `note` (or `note: ''`) fails naming `sandbox`.
  - `limits.js spells no copy of the list`: the source of `limits.js` does not contain the string `'protected'` or `"protected"` (it imports `NEEDS_WORDS`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/limits.test.js`
Expected: FAIL (cannot find module `limits`)

- [ ] **Step 3: Implement.** `NEEDS_WORDS` in shapes.js with a one-line comment (add-only list; the brief fragment and `limits.json` follow it). `limits.json`: `{ "v": 1, "lines": [...] }`, one line each for github, sandbox, protected, network, tool, remove, rename, each with `need`, `knows`, `outcome`; texts in the spirit of storyboard walk 3c (`docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md`), using the record's two example lines verbatim for github and protected; the sandbox line carries `"refusals": [{ "name": "ps", "pattern": "ps: operation not permitted", "note": "A test you changed needs `ps`, which the test sandbox refuses: write the test without it." }]` and its `outcome` says the engine sends the item back to Build with the refusal's fixed note from this table, counted as a trip. `validateLimits` also requires `knows`/`outcome` non-empty strings and each refusal's `name`/`pattern`/`note` non-empty strings. `parseNeeds` trims a trailing ``, requires the line to start with `Needs: ` (or be exactly `Needs:` -> refused), takes the first space-delimited token as the word.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/limits.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `git add plugin/engine/limits.json plugin/bin/lib/engine/limits.js plugin/bin/lib/engine/shapes.js tests/bin-lib/engine/limits.test.js`, then `git commit -m "Add the limits table and parseNeeds — closed Needs list in shapes.js"`

### Task 2: The card's optional `Needs:` line

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`validateHandoffCard`, `cardOpenReading`)
- Modify: `plugin/bin/lib/engine/build.js` (`cardResult`)
- Create: `plugin/engine/examples/handoff-card-needs.txt`
- Modify: `tests/bin-lib/engine/example-table.js` (register the new example beside `handoff-card.txt`, validated by `validateHandoffCard`; check `tests/bin-lib/engine/release-compat.test.js` still passes — it reads release-1 examples)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/build.test.js`
- Test: `tests/bin-lib/engine/about.test.js` (must still pass: `plugin/bin/lib/engine/about.js` reads the reading through `cardOpenReading`)
- Test: `tests/bin-lib/engine/release-compat.test.js` (must still pass)

**Interfaces:**
- Consumes: `limits.parseNeeds` (Task 1), required lazily inside `validateHandoffCard` (`require('./limits')` in the function body: limits.js requires shapes.js at load).
- Produces: `cardResult(...)` results with a card text gain `need: { need, words, doneWhen } | null`; `shapes.cardNeed(text) -> { need, words, doneWhen } | null` (the parsed `Needs:` line of a card's text, `null` when it has none or it does not parse; Task 5 uses it).

- [ ] **Step 1: Write the failing tests**
  - shapes.test.js `a card may carry one Needs line between Open: and STATUS:`: the example card with `Needs: other needs jq` inserted before `STATUS:` is valid; with `Needs: git x` invalid; with two `Needs:` lines invalid; with the line before `Open:` invalid; after `STATUS:` invalid; the same valid card with `
` line endings valid.
  - shapes.test.js `cardOpenReading ends the Open section at a Needs line`: for lines `['Open: q?', 'Reading: r', 'Needs: other jq', 'STATUS: gap']` the section is `[' q?', 'Reading: r']`.
  - shapes.test.js `both example cards validate`: `plugin/engine/examples/handoff-card.txt` and `handoff-card-needs.txt` pass `validateHandoffCard`; `cardNeed` of the second is not null.
  - shapes.test.js `a frozen copy of today's validator accepts the Needs card`: paste the pre-change `validateHandoffCard` body (with its `CARD_LABELS`, `CARD_STATUSES` and the version check reduced to `Number(first[1]) >= 1`) into the test file and assert it returns no errors for `handoff-card-needs.txt`.
  - build.test.js `cardResult carries the need`: a card file with `Needs: github mark #1; done-when: yes` gives `need` deep-equal `{ need: 'github', words: 'mark #1', doneWhen: true }`; one without the line gives `need: null`; a gap card with a Needs line keeps its question free of the Needs words.
  - Check before finalizing: grep `tests/` for `deepEqual` / `deepStrictEqual` against a `cardResult`/`runBuild` card object (return-shape widening); update each hit to include `need`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/build.test.js`
Expected: FAIL after Step 1 (Needs card rejected / `need` undefined)

- [ ] **Step 3: Implement.** In `validateHandoffCard`, after the label loop: collect lines starting `Needs:`; more than one -> `'Needs: appears more than once'`; one whose index is not after the `Open:` line and before the `STATUS:` line -> `'Needs: must come between Open: and STATUS:'`; `parseNeeds` failure -> its error. `cardOpenReading` ends the section at the first `STATUS:` or `Needs:` line after `Open:`. `cardResult` adds `need: cardNeed(norm)` to a valid card's result. The new example card is the existing example with `Needs: other needs `jq`, which is not on this machine` before `STATUS:` and `STATUS: partial`.

- [ ] **Step 4: Run tests to verify they pass** (same command). Expected: PASS
- [ ] **Step 5: Commit** the six files: `git commit -m "Accept an optional Needs line on the handoff card — the card result carries the need"`

### Task 3: The brief fragment behind `plan.wider`

**Review risk:** high

**Files:**
- Create: `plugin/engine/briefs/needs.md`
- Modify: `plugin/engine/process.json` (`fit.briefs.needs`)
- Modify: `plugin/bin/lib/engine/shapes.js` (`checkFit`; `BRIEF_FRAGMENTS`)
- Modify: `plugin/bin/lib/engine/build.js` (`buildInput`, `runBuild`)
- Modify: `plugin/bin/lib/engine/run-item.js:407` (pass `wider` in the build ctx)
- Create: `tests/bin-lib/engine/fixtures/implement-brief-filled.txt`
- Test: `tests/bin-lib/engine/build.test.js`
- Test: `tests/bin-lib/engine/process-fit.test.js`

**Interfaces:**
- Consumes: `NEEDS_WORDS` (Task 1) — the fragment lists the words; a test pins that it names each.
- Produces: `buildInput({ ..., needs?: string })` — when `needs` is a string, it is filled with `fillBrief` (same values) and appended after the filled brief head, separated by one blank line, before the convention map; `ctx.wider === true` makes `runBuild` read `briefs/needs.md` (or `ctx.needsBrief` when given) and pass it. `shapes.BRIEF_FRAGMENTS = { implement: ['needs'] }`.

- [ ] **Step 1: Write the failing tests**
  - build.test.js `with wider off the builder's input is byte-identical to the committed fixture`: `buildInput` with the shipped process, the shipped `implement.md`, card `'#7016 Limits table and the Needs line'`, material `{ issue: 'ISSUE-BODY' }`, project card `{ tests: { affected: 'npm test --' }, conventions: [{ paths: 'docs/**', read: 'docs/a.md' }] }` and no `needs` equals `fixtures/implement-brief-filled.txt` byte for byte. Generate the fixture by running that call on the brief as it is on main BEFORE Step 3 changes build.js (commit the fixture with this test).
  - build.test.js `with wider on the input is the fixture's brief followed by the fragment`: with `needs: <needs.md text>` the text starts with the fixture text up to its first `

Conventions`, followed by `

` + the trimmed fragment.
  - build.test.js `runBuild appends the fragment only when ctx.wider is true`: using the file's existing runBuild fake-launcher harness, the launcher's `input` contains the fragment's first line for `wider: true` and not for `wider: false` or absent.
  - build.test.js `the fragment names every word of the closed list and the guarded suite list`: `needs.md` contains each of `NEEDS_WORDS` as `Needs: {word}`, contains `done-when: yes`, and names `tests/sandbox-refused-suites.txt`.
  - process-fit.test.js `checkFit counts the fragment for the builder step`: with `fit.briefs.needs` raised by 50000 the `build.implement` entry is not ok and `review.read` is unchanged; `checkFit(p, { measuredBriefs: { needs: 50000 } })` makes `build.implement` not ok; deleting `fit.briefs.needs` throws naming `needs`. Extend the existing "pinned brief sizes are never smaller than a written brief" test to also check every fragment of `BRIEF_FRAGMENTS`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/build.test.js tests/bin-lib/engine/process-fit.test.js`
Expected: FAIL after Step 1 (no needs.md / buildInput ignores `needs` / no fit.briefs.needs)

- [ ] **Step 3: Implement.** `needs.md`: a short block headed `Needs` telling the builder: when the item needs something it may not do here, write one line `Needs: {word} {your words}` on the card between `Open:` and `STATUS:`, one word of the list (each word with a few words on when to use it, `other` last), `github` in the form `Needs: github {the edit in words}; done-when: yes|no`; at most one such line; it is not checked; do not list a suite in `tests/sandbox-refused-suites.txt` (a guarded file); no tokens. `fit.briefs.needs`: the fragment's `tokensFor(length, 3)` rounded up to the next 50. `checkFit`: for each step, add `max(briefs[f], measuredBriefs[f] ?? 0)` for each `f` of `BRIEF_FRAGMENTS[step.brief] || []`, throwing `${name}: brief fragment "${f}" has no pinned size in fit.briefs` when unpinned. run-item.js line 407: add `wider: admitted.wider === true` to the ctx.

- [ ] **Step 4: Run tests to verify they pass** (same command). Expected: PASS
- [ ] **Step 5: Commit** the seven files: `git commit -m "Append the Needs brief fragment where the door read the wider setting on — fit counts its pin"`

### Task 4: The engine's note on a sandbox refusal

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/limits.js` (add `sandboxRefusal`)
- Modify: `plugin/bin/lib/engine/run-item.js` (`tripBack` takes `note`; `testPhase` failed branch)
- Modify: `plugin/bin/lib/engine/shapes.js` (a `sent-back` event's optional `note`)
- Test: `tests/bin-lib/engine/limits.test.js`
- Test: `tests/bin-lib/engine/run-item.test.js`
- Test: `tests/bin-lib/engine/shapes.test.js`

**Interfaces:**
- Consumes: `refusalsOf`, `loadLimits` (Task 1); `createFailureCollector` from `failing-output.js` (`feed(text)` then `result().blocks: [{ text, file }]`, `file` is `'(file not named)'` when unnamed); `workspace.changedFiles({ exec, github, workDir, base, tree })`.
- Produces: `limits.sandboxRefusal({ output: string, changed: string[], refusals, workDir?: string }) -> { name, pattern, note } | null` (the matched refusal as the table holds it); `tripBack(s, cp, { ..., note })` writes `note` on the `sent-back` event when given. No `SANDBOX_NOTE` helper: the note text is the table's.

- [ ] **Step 1: Write the failing tests**
  - limits.test.js `sandboxRefusal fires only for a changed test file's block`: a node spec-reporter output with a block `test at tests/a.test.js:3:1` / `✖ uses ps (2ms)` / an indented line `Error: ps: operation not permitted` and `changed: ['tests/a.test.js']` returns the ps refusal; `changed: ['tests/b.test.js']` returns `null`; the same block without its `test at` line returns `null`; the same block with `test at /work/tests/a.test.js:3:1` and `workDir: '/work'` returns the refusal; a TAP block with `location: 'tests/a.test.js:3:1'` returns it; a pattern that only appears with different case returns `null`.
  - shapes.test.js `a sent-back event may carry a note`: the event example plus `note: 'ps'` validates; `note: ''` and `note: 3` do not.
  - run-item.test.js (use the file's existing Test-step harness that drives a failed test run): `a changed test's sandbox refusal sends the item back with the engine's note` — the item's diff adds `tests/a.test.js` and the failing output holds the block above: one `sent-back` event with `reason: 'tests-failed'` and `note: 'ps'`, `roundTrips` 1, the next visit's material `note` equals the table's ps refusal `note` (`refusalsOf(loadLimits())` entry named `ps`), and no base comparison ran. `a refusal named by an absolute path under the working copy still fires` — the same output with `test at {the harness's workDir}/tests/a.test.js:3:1` gives the same `sent-back` event with `note: 'ps'`. `the same output in a file the item did not change trips as today` — no `note` key on the event. `a block with no file trips as today`. `after the trips are used the refusal ends in today's hold` — checkpoint with `roundTrips: 2`: a `held` event with reason `third-trip-back`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/limits.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 (`sandboxRefusal` undefined / note rejected / no note on the event)

- [ ] **Step 3: Implement.** `sandboxRefusal`: collect blocks with a collector whose `limit` is `Math.max(output.length, 1)`; for each block whose file is named, normalise it (strip a leading `workDir + '/'` when given, then to POSIX separators) and match it against `changed`; return the first refusal whose `pattern` is a substring of one of that block's lines (`String.prototype.includes`). The note is the matched refusal's `note`, read from the table, never composed in code. Event validation: `note` optional on `sent-back`, a non-empty string when present. In `testPhase`'s `r.outcome === 'failed'` branch, before the base comparison: compute `changed` with `workspace.changedFiles` (base `cp.base`, the tested `tree`; skip the check when `cp.base` is not a string), pass `workDir: testCtx.workDir` (the working copy the test command ran in — `test-step.js` runs it with `workingCopy: ctx.workDir`; never `s.dir`, which is the engine's own directory), and when `sandboxRefusal` fires return `tripBack(...)` with `material` adding `note: refusal.note` beside the failing output and `note: refusal.name`. A throw from the table read or `changedFiles` falls through to today's path (the note never makes a failure worse).

- [ ] **Step 4: Run tests to verify they pass** (same command). Expected: PASS
- [ ] **Step 5: Commit** the six files: `git commit -m "Send a changed test's sandbox refusal back with the engine's note — sent-back carries note"`

### Task 5: The builder's words on a hold after `Needs: other`

**Files:**
- Modify: `plugin/bin/lib/engine/holds.js` (`ask`, `questionText`)
- Test: `tests/bin-lib/engine/holds.test.js`

**Interfaces:**
- Consumes: `shapes.cardNeed(text)` (Task 2); `checkpoint.readCard(itemDir)` (the last card kept, `handoff-card.txt` in the item's folder).
- Produces: `questionText({ ..., builderSays?: string | null })`; `holds.builderLine(s, words) -> string | null`.

- [ ] **Step 1: Write the failing tests** in holds.test.js:
  - `a hold after a Needs: other card shows the builder's words above the rule line`: with the item folder's `handoff-card.txt` holding a valid card with `Needs: other needs `jq`, which is not on this machine`, the posted question contains the line `The builder says, not checked: needs `jq`, which is not on this machine` and that line's index is below `Checked by code:` and above `The rule for this kind of hold:`.
  - `no builder line for another need, no card, or a card without a Needs line`: `Needs: tool jq`, no card file, and the plain example card each give a question with no `The builder says` line.
  - `the builder's words take the model-words path`: words of 300 characters are cut to 200; words holding `#12 and @someone` show no `#12` reference and an `@` followed by a zero-width space; words that are only `#12` give no line.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/holds.test.js`
Expected: FAIL after Step 1 (no builder line)

- [ ] **Step 3: Implement.** In `ask`: read the card with `readCard(s.itemDir)` (a read failure or missing file is no card), take `cardNeed`, and when its `need` is `'other'` pass `builderSays: builderLine(s, need.words)`. `builderLine`: `modelWords(s.scrub(words))`; null -> null; else newlines to spaces, cut to 200 characters, prefixed `The builder says, not checked: `. `questionText` puts the line after the passage/draft lines and before the rule line.

- [ ] **Step 4: Run test to verify it passes** (same command). Expected: PASS
- [ ] **Step 5: Commit** `git commit -m "Show a Needs: other card's words on a hold — named as the builder's, not checked"`

### Task 6: The document and the guarded suite list

**Files:**
- Modify: `docs/engine-files.md`
- Modify: `docs/plugin-structure.md` (the `plugin/engine/` line: name `limits.json`, the `briefs/needs.md` fragment and the second card example)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`
- Test: `tests/bin-lib/engine/project-card.test.js`

**Interfaces:**
- Consumes: everything above (names only).

- [ ] **Step 1: Write the failing tests**
  - engine-files-doc.test.js `the document names the Needs line, the sent-back note and the limits table`: `docs/engine-files.md` contains `Needs:`, each word of `NEEDS_WORDS`, `plugin/engine/limits.json`, and the `sent-back` row's optional `note`; follow the file's existing pattern for pinning doc text.
  - project-card.test.js `a worker's change to the sandbox-refused list stops at Merge as a guarded file`: only if no existing test already asserts that `tests/sandbox-refused-suites.txt` is matched by the shipped card's `guarded` list through the same matcher Merge's facts step uses; if one exists, cite it in the commit message instead of adding a test.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/project-card.test.js`
Expected: FAIL after Step 1 (the document does not name the Needs line)

- [ ] **Step 3: Implement.** Document in `docs/engine-files.md`: the limits table (path, shape, one line per need word, `other` has none, `refusals` only on sandbox, a plain substring); the card's optional `Needs:` line (grammar, place, not checked, `VERSIONS.handoffCard` stays 1 and an older validator passes it); the brief fragment only behind `plan.wider`; the `sent-back` event's optional `note` (the refusal's name); every addition add-only. Match the file's existing style (rows of the event table, short prose). In `docs/plugin-structure.md`, extend the `plugin/engine/` line in place. `plugin/bin/lib/engine/about.js` also reads `cardOpenReading` (Task 2 changes where the Open section ends); `tests/bin-lib/engine/about.test.js` must still pass.

- [ ] **Step 4: Run tests to verify they pass** (same command). Expected: PASS
- [ ] **Step 5: Commit** `git commit -m "Document the limits table, the Needs line and the sent-back note — engine-files.md"`


### Task 7: The replay harness mirrors the new trip and can score the wider brief

**Review risk:** high

Added after the whole-branch review (controller ruling, `engine-replay-harness` project skill: a change to testPhase's order, conventionTrip or the Build input is made in the harness mirror in the same change; the spec's manual step scores the small route "in both forms of the brief, without the Needs lines and with them").

**Files:**
- Modify: `tools/engine-replay-score/score-item.js` (score()'s trip loop: the sandbox-refusal trip before the base comparison; buildVisits' conventionTrip mirror and every material carry drop `limit-note`; buildCtx carries `wider`)
- Modify: `tools/engine-replay-score.js` (a `--wider` flag: every Build gets `wider: true`, so the builder's input carries `plugin/engine/briefs/needs.md`; usage line and header comment name it)
- Test: `tests/engine-replay-score/score-item.test.js`, `tests/engine-replay-score/cli.test.js`

- [ ] **Step 1: Write the failing tests**: (a) a harness item whose failing Test output has a block for a changed test file holding `ps: operation not permitted` trips back to Build once with material `limit-note` equal to the table's ps refusal note, without running the base comparison, counted on the one trip counter; the same output for an unchanged file runs the base comparison as today; (b) the next visit after a convention trip that followed a sandbox trip carries no `limit-note`; (c) `--wider` makes the Build launch's input contain needs.md's `- Needs: other` line, and without it the input does not; (d) usage names `--wider`.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/engine-replay-score/score-item.test.js tests/engine-replay-score/cli.test.js` — Expected: FAIL
- [ ] **Step 3: Implement.** Reuse the engine's shared decision: `limits.sandboxRefusal`, `limits.refusalsOf(limits.loadLimits())`, and the item's changed files as the harness already computes them (or `workspace.changedFiles` when the harness has the same inputs); a throw falls through to today's path. The mirror's comment names `run-item.js` testPhase. The stamp rule is unchanged: only the default route and items write it, with or without `--wider`.
- [ ] **Step 4: Run** the same command — Expected: PASS
- [ ] **Step 5: Commit** `git commit -m "Mirror the sandbox-refusal trip in the replay harness — and score the wider brief with --wider"`

## Not in this plan (manual)

`plugin/bin/lib/engine/about.js` is read-only context for Task 2 (no change). `docs/superpowers/plans/2026-12-11-held-questions-carry-card.md` is an earlier plan the keyword sweep matched; no change.

The re-score of the small route in both forms of the brief (`node tools/engine-replay-score.js <replay set>`) and the commit of the `scored.json` it writes: the maintainer's (ledger row 2, reason-not-auto: requires-judgment).
