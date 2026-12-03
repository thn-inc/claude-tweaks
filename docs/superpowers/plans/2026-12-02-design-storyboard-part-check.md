# Design Part Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before a design session's parts are filed, a fresh reader compares every drafted part body with `storyboard.md`, `design.md` and the other parts, and the session settles each disagreement in the part body (or asks the maintainer once, batched). Step 10 also states and offers `plan-at-specify`.

**Architecture:** The judgment, such as "this part lists `sent-back` as its own event kind while the storyboard writes it as `finished` with an `outcome`", is semantic, so a fresh reader makes it. It runs on the top tier with the design-reader exception, like steps 4, 6 and 7. Deterministic code does the rest. A new library module, `plugin/bin/lib/design-session/part-check.js`, composes the reader's prompt from the folder and the drafted units, and validates the reader's reply: every finding must name a part being filed, and a storyboard heading, `design.md` section or other part that exists. `design-session.js` gains `brief --reader part-check --units <file>` and a new `check-parts` verb. The check runs where part bodies exist, inside `/claude-tweaks:specify`'s decomposition on an approved parts list, before the blockers check. A later repository's run therefore checks its own parts in the same way. Design step 10 records the outcome in `## Filing` and states (and offers) `plan-at-specify`.

**Tech Stack:** Node 18+ CommonJS, `node --test`, zero runtime deps; markdown skill prose.

**Spec:** `.claude-tweaks/pipelines/2026-12-02T172613-spec-6399/work/6399-spec.md`

Scope keywords: part-check, check-parts

## Global Constraints

- Parts filed from a design session are checked against its storyboard before filing (spec Release Note).
- Readers settled by the storyboard are settled by the session; real decisions go to the maintainer in **one batched question** (spec Deliverable 1).
- The step runs for parts left for another repository too, when that repository's run files them (Deliverable 2): satisfied by placing the check in specify's decomposition, which that repository's run executes over its own `filing.file`.
- `## Filing` records parts checked, changes made, questions asked (Deliverable 4).
- From `.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md` (governs `plugin/bin/design-session.js`), verbatim: "**Adding a verb to an existing multi-verb CLI needs the same sweep: every list of the CLI's verbs, and every list of the input files they read, must gain the new entry.**" — the lists are `design-session.js`'s header comment, `USAGE`, `VERBS`, the `--units` scope guard, and `docs/plugin-structure.md` (the `plugin/bin/lib/design-session/` module row and the `node plugin/bin/design-session.js (…)` synopsis line).
- From the same file, verbatim: "**Filesystem reads in a new `plugin/bin/` CLI follow two rules no review is guaranteed to catch.** An existence or type check goes through `plugin/bin/lib/path-guard`'s `lstatType`, never a bare `fs.existsSync`".
- From `.claude/skills/parse-signal-discipline/SKILL.md` item 26, verbatim: "**A recogniser that must ignore a marker shown as code owes a rule the host format guarantees, not a home-made model of that format.** For markdown that rule is `plugin/bin/lib/markdown-blocks.js` (`fencedLineMask`, `findSection`, `extractSection`, `unclosedFenceLine`). A check that reads fenced blocks or `##` sections imports it rather than toggling on a backtick regex". The parser's "could not parse" (malformed) is a distinct result from "no findings".
- From `.claude/skills/shared-contract-extraction/SKILL.md`: re-measure `wc -c` on every near-rail file after each upstream merge. Rail is `RAIL_BYTES` = 52,500 B. Headroom on merge base: `plugin/skills/specify/decomposition-mode.md` 33,391 B (+~3 KB → ~36.4 KB, 16 KB headroom); `decomposition-mode-closeout.md`, `mechanical-handoff.md`, `design/step-10-file.md` (3,486 B), `design/SKILL.md` (15,979 B), `design/reader-briefs.md` (7,311 B) all far below.
- Commit style: `{Verb} {what} — {detail}`, ending with the line `Claude-Session: https://claude.ai/code/session_01UwjosH6jbNBkVQGJfKFsGa`. Stage specific files only. Every Bash call: absolute paths, one plain command, `git -C "{worktree}"`.
- Key-file departure: `plugin/skills/specify/red-team.md` is not modified. Red-team judges one record's body. The cross-part, storyboard-wide comparison belongs to the new decomposition step, which already sees every unit. Folding storyboard reading into red-team would run it per record, without the other parts.

## Review Focus

1. A storyboard that is not markdown (`storyboard.html`, an image): headings cannot be read, so a finding's `WHERE` is accepted unverified and marked `whereChecked: false`, never refused (Task 1 test).
2. A storyboard line that looks like a heading inside a fenced block is not a heading, so a `WHERE` naming it is malformed (Task 1 test).
3. A reply holding both `NO FINDINGS` and a finding, or no `STATUS:` line, is malformed, never read as "no findings" (Task 1 test).
4. A finding whose `PART` is an already-filed (read-only) unit is malformed: only this run's parts can change. A filed unit is allowed as the `WHERE` of an `AGAINST: part` finding (Task 1 test).
5. A units file whose every unit is `filed` (nothing to check) is refused by `brief` with reason `no-parts`, not composed into an empty prompt (Task 2 test).

---

### Task 1: part-check library — brief composition and reply validation

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/design-session/part-check.js`
- Modify: `plugin/bin/lib/design-session/brief.js` (export `namedStoryboard` and `readLeaf`; no behavior change)
- Modify: `plugin/skills/design/reader-briefs.md` (add a `<!-- brief:part-check:start -->` … `<!-- brief:part-check:end -->` block)
- Create: `tests/fixtures/design-session/part-check/` — `design.md`, `storyboard.md`, `units-disagree.json`, `units-agree.json`, `units-cross.json`, `reply-disagree.txt`, `reply-cross.txt`
- Test: `tests/bin-lib/design-session/part-check.test.js`

**Interfaces:**
- Consumes: `brief.js`'s `readBlocks(briefsText)`, `withoutDecisions(text)`, `namedStoryboard(folder, design, fsImpl)` → `{ ok: true, text } | refusal`, `readLeaf(file, fsImpl)`; `markdown-blocks.js`'s `fencedLineMask(lines)`; `notes.js`'s `splitLines`.
- Produces:
  - `storyboardHeadings(text: string) -> string[]`: the text of every ATX heading (`#` to `######`) outside fenced blocks, `#`s and trailing `#`s stripped, trimmed.
  - `designSections(text: string) -> string[]`: `design.md`'s `##` heading texts outside fences.
  - `composePartCheckBrief({ folder, units, briefsText }, fsImpl = fs) -> { ok: true, text } | { ok: false, reason, detail }`. `units` is `[{ name, body, filed? }]`, where `filed` is an `owner/name#N` string and marks a read-only unit. Refusal reasons: `no-frame` (no `design.md`), `no-storyboard`, `symlink` (same as `brief.js`), and `no-parts` (no unit without `filed`). The text is the `part-check` block, then `withoutDecisions(design.md)`, then the storyboard piece, then one `### Part: {name}` section per unit (`### Part: {name} (filed as {filed} — read-only)` for a filed one) holding its body.
  - `parsePartCheckReply(text, { parts: string[], filedParts: string[], storyboard: { headings: string[] | null }, designSections: string[] }) -> { ok: boolean, status: string | null, findings: Finding[], malformed: string[] }`. `Finding` = `{ part, against: 'storyboard'|'design'|'part', where, partSays, sourceSays, settle: 'source'|'decision', whereChecked: boolean }`. `storyboard.headings === null` means a non-markdown storyboard. `ok` is `malformed.length === 0 && status !== null`.

**Reply format** (fixed here; the `part-check` brief block states it word for word): blocks separated by blank lines, each starting with the line `FINDING`, then exactly these keyed lines in this order: `PART:`, `AGAINST:` (`storyboard` | `design` | `part`), `WHERE:`, `PART-SAYS:`, `SOURCE-SAYS:`, `SETTLE:` (`source` | `decision`). Instead of findings the reply may hold the literal line `NO FINDINGS`. The last non-empty line is `STATUS: {DONE|DONE_WITH_CONCERNS|NEEDS_CONTEXT|BLOCKED}`. Validation (each failure adds one human-readable string to `malformed`):
- `PART` must be in `parts` and not in `filedParts`.
- `AGAINST: storyboard` with markdown headings: `WHERE` (leading `#`s stripped, compared case-insensitive with whitespace collapsed) must equal one of `storyboard.headings`. A non-markdown storyboard has `whereChecked: false`. Otherwise `whereChecked: true`.
- `AGAINST: design`: `WHERE` must match one of `designSections` the same way.
- `AGAINST: part`: `WHERE` must be in `parts` (filed ones allowed) and differ from `PART`.
- Missing or misordered keys, an unknown `AGAINST` or `SETTLE` value, `NO FINDINGS` together with a finding, no `STATUS:` line, or text outside the format are each malformed.

The `part-check` brief block asks the reader to compare every non-filed part's deliverables, acceptance criteria, named shapes, fields and numbers against the storyboard, against `design.md`, and against every other part that pins the same shape. It reports only disagreements: a part saying X where the storyboard, design or another part says Y, including fields one side requires and the other omits. `SETTLE: source` means the storyboard or design text answers it; `decision` means the sources are silent or conflict.

- [ ] **Step 1: Write the fixtures and failing tests**

Fixture `storyboard.md` has `## A run that finishes` and `## Interrupted run`. Under `## Interrupted run`, a fenced example shows `EVENT finished` with `outcome: interrupted` and no `rewritten` field. A line `## Not a heading` sits inside a fenced block. `units-disagree.json`: one unit `Event log` whose body lists event kinds `started`, `sent-back`, `interrupted` and requires a `rewritten` field. `units-agree.json`: the same unit with a body matching the storyboard. `units-cross.json`: two units `Writer` and `Reader` that pin the event shape with different field names, plus one unit with `filed: "acme/tool#12"`. `reply-disagree.txt` is the reply the reader gives for `units-disagree.json`: two findings with `WHERE: Interrupted run`. `reply-cross.txt` has one `AGAINST: part` finding, `PART: Reader`, `WHERE: Writer`.

Tests (names carry the AC ids):
- `AC1.1: the brief carries the storyboard section and the disagreeing part body` — `composePartCheckBrief` over the fixture folder plus `units-disagree.json` returns `ok: true`. The text includes `## Interrupted run`, `outcome: interrupted`, `### Part: Event log` and `sent-back`.
- `AC1.1: the disagreement is reported naming the storyboard section` — `parsePartCheckReply(reply-disagree)` returns `ok: true` with 2 findings, each `{ part: 'Event log', against: 'storyboard', where: 'Interrupted run', whereChecked: true }`.
- `AC2.1: an agreeing part produces no finding` — the reply `NO FINDINGS\n\nSTATUS: DONE` for `units-agree.json` returns `{ ok: true, findings: [] }`.
- `AC3.1: two parts pinning one shape differently are a cross-part finding` — `parsePartCheckReply(reply-cross)` returns one finding `{ part: 'Reader', against: 'part', where: 'Writer' }`.
- `storyboardHeadings ignores a fenced heading` — the result excludes `Not a heading`, and a finding with `WHERE: Not a heading` is malformed.
- `non-markdown storyboard: WHERE is accepted unchecked` — `storyboard.headings: null` gives `whereChecked: false` and no malformed entry.
- `NO FINDINGS beside a finding is malformed`, `a reply with no STATUS line is malformed (ok false, status null)`, `a finding on a filed part is malformed`, `AGAINST part naming itself is malformed`, `unknown AGAINST value is malformed`.
- `a filed unit is shown read-only and allowed as WHERE` — the brief text contains `### Part: Old (filed as acme/tool#12 — read-only)`, and an `AGAINST: part` finding with `WHERE: Old` is valid.
- `no non-filed unit refuses no-parts`, `a missing storyboard refuses no-storyboard`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/design-session/part-check.test.js`
Expected: FAIL with `Cannot find module '../../../plugin/bin/lib/design-session/part-check'` (or the equivalent relative path the test uses).

- [ ] **Step 3: Implement** `part-check.js` per the Interfaces block, export `namedStoryboard` and `readLeaf` from `brief.js` (append them to its `module.exports`), and add the `part-check` block to `reader-briefs.md`. The block is a plain instruction to a reader that sees only its prompt, so it restates the reply format above, verbatim in substance. Parse keyed lines by exact prefix. Use `fencedLineMask` for both heading readers.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/bin-lib/design-session/part-check.test.js tests/bin-lib/design-session/brief.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git -C "{worktree}" add plugin/bin/lib/design-session/part-check.js plugin/bin/lib/design-session/brief.js plugin/skills/design/reader-briefs.md tests/fixtures/design-session/part-check tests/bin-lib/design-session/part-check.test.js
git -C "{worktree}" commit -m "Add the design part-check reader — brief and reply validation against the storyboard" -m "Claude-Session: https://claude.ai/code/session_01UwjosH6jbNBkVQGJfKFsGa"
```

### Task 2: design-session.js — `brief --reader part-check` and `check-parts`

**Role:** integration

**Files:**
- Modify: `plugin/bin/design-session.js` (header comment, `USAGE`, `VERBS`, `VALUE_FLAGS` gains `--reply`, the `--units` scope guard, the verb branches)
- Modify: `docs/plugin-structure.md` (the `plugin/bin/lib/design-session/` row gains `part-check.js`; the `node plugin/bin/design-session.js (…)` synopsis gains `brief … --reader part-check --units <file>` and `check-parts --folder <dir> --units <file> --reply <file>`)
- Test: `tests/bin-lib/design-session/cli.test.js`

**Interfaces:**
- Consumes: Task 1's `composePartCheckBrief`, `parsePartCheckReply`, `storyboardHeadings`, `designSections`, `brief.js`'s `namedStoryboard`/`readLeaf`.
- Produces (the prose in Tasks 3-4 calls these exact forms):
  - `design-session.js brief --folder <dir> --reader part-check --units <file>` → prints the prompt, exit 0. A refusal prints `{ ok: false, reason, detail }` and exits 1 (reasons `no-frame`, `no-storyboard`, `symlink`, `no-parts`). `--units` is required for `part-check` and refused for every other reader.
  - `design-session.js check-parts --folder <dir> --units <file> --reply <file>` → exit 0 prints `{ ok: true, checked, findings, whereUnchecked }`, where `checked` is the count of non-filed units and `whereUnchecked` is `true` when the storyboard is not markdown. Exit 1 prints `{ ok: false, reason: 'malformed-reply', malformed, status }`, or `{ ok: false, reason: 'no-frame' | 'no-storyboard' | 'symlink', detail }` (`no-frame`: `design.md` missing or not a regular file). Exit 2 means an unreadable `--units` or `--reply` file, units JSON that is not an array of `{ name: string, body: string, filed?: string }`, or a bad call.
  - The part-check units file has the blockers units file's shape (`{ name, risk, body, keyFiles }`) plus the optional `filed` key. Its own validation, separate from `check-blockers`' `readUnits`, needs only `name` and `body`. Extra keys are ignored. It is a separate file from the blockers check's, because filed units must never reach `check-blockers`.

- [ ] **Step 1: Write failing CLI tests** in `cli.test.js`, following that file's existing in-process `run(argv, deps)` pattern: `brief --reader part-check --units` prints a text containing `### Part: Event log`; `brief --reader builder --units f` exits 2 (`--units` scope); `brief --reader part-check` without `--units` exits 2; `brief --reader part-check` with an all-filed units file exits 1 with `reason: 'no-parts'`; `check-parts` over the Task 1 fixtures exits 0 with `checked: 1` and 2 findings for `reply-disagree.txt`; `check-parts` with a reply lacking `STATUS:` exits 1 with `reason: 'malformed-reply'`; `check-parts` on a folder with no `design.md` exits 1 with `reason: 'no-frame'`; `check-parts` accepts a units entry with no `risk`/`keyFiles` (a filed unit); `check-parts` with a missing `--reply` file exits 2; `--help` lists `check-parts`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/design-session/cli.test.js`
Expected: FAIL after Step 1 on the new tests (`unexpected argument 'check-parts'` / `--units applies only to the check-blockers verb`).

- [ ] **Step 3: Implement** the two branches. Read files through `readFileOrUsage`; read storyboard and design through `brief.js`'s exports (never a bare `fs.existsSync`). The `--units` guard becomes "check-blockers, check-parts, or brief with `--reader part-check`". `--reply` applies to `check-parts` only. Update the header comment's verb list and exit-code paragraph (`check-parts: reason malformed-reply, no-frame, no-storyboard, symlink`; `brief: … no-parts`), `USAGE` and `docs/plugin-structure.md` in the same commit.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/bin-lib/design-session/cli.test.js tests/bin-lib/cli-entry-conformance.test.js tests/bin-lib/exit-code-conformance.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git -C "{worktree}" add plugin/bin/design-session.js docs/plugin-structure.md tests/bin-lib/design-session/cli.test.js
git -C "{worktree}" commit -m "Add check-parts to design-session.js — the part-check brief and reply verdict on the CLI" -m "Claude-Session: https://claude.ai/code/session_01UwjosH6jbNBkVQGJfKFsGa"
```

### Task 3: specify decomposition runs the part check on an approved parts list

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/skills/specify/decomposition-mode.md` (new `### Part check (approved parts list)` directly above `### Blockers check (approved parts list)`; the blockers check's step 1 notes that it reads the units file the part check last wrote)
- Modify: `plugin/skills/specify/decomposition-mode-closeout.md` (Step 9 summary fence gains `### Part check (optional — render only on the approved branch)` with the line `Part check: {checked} parts checked, {changed} changed, {asked} asked`, directly above the Blockers check block; a sentence below the fence gives the `not run — {reason}` form)
- Modify: `plugin/skills/specify/mechanical-handoff.md` (Required inputs table gains a row `Part check result (omit unless the approved branch ran it)`: the `Part check:` line and every unit's body as settled, which Step 3 writes as given and never re-drafts; the dispatch prompt template gains the matching bracketed line)
- Modify: `docs/skill-graph.md` (the `/design` row of `/specify`'s section, line ~663: decomposition also runs the part check through `design-session.js brief --reader part-check` and `check-parts`, dispatching its reader per `/design`'s `## Model`, before the blocker check)
- Test: `tests/specify-part-check-conformance.test.js` (new; modelled on `tests/specify-blocker-check-conformance.test.js`)

**Interfaces:**
- Consumes: Task 2's CLI forms exactly; `/claude-tweaks:design` SKILL.md's `## Model` (the reader resolution and dispatch rules, cited by name, not restated); `_shared/subagent-output-contract.md`'s Re-prompt on violation.
- Produces: the result line `Part check: {checked} parts checked, {changed} changed, {asked} asked`, or `Part check: not run — {reason}` with `{reason}` one of `no storyboard`, `readers used`, `reply unusable`. Task 4's step 10 copies this line into `## Filing`.

The section's content, in order (wording is the implementer's; these decisions are fixed):
1. **When.** Only when `### Approved parts list (checked first)` exited 0, in the main thread, after `record-creation-subissues.md`'s Risk flags pre-pass has drafted every unit's body, and before `### Blockers check`. Settled bodies change the text the blockers check reads.
2. **Units file.** Write the part-check units file with the Write tool to its own session temp path, separate from the blockers check's units file: `[{name, risk, body, keyFiles}]` for every unit of `filing.file`. Add each part named in `filing.skipped` as a read-only unit `{name, body, filed}`. Its `filed` is that part's Issue mark (`owner/name#N`) from `check-approval`'s `parts[].issue`, since `filing.skipped` holds names only. Its body comes from `gh issue view {N} --repo {owner/name} --json body -q .body`. A failed fetch leaves that unit out and names it in the Step 9 summary.
3. **Brief and reader.** `design-session.js brief --folder "{folder}" --reader part-check --units "{units file}"`. Exit 1 `no-storyboard` → result line `Part check: not run — no storyboard`, then go on. Any other exit 1 or exit 2 → stop and show it. Resolve and dispatch one reader per `/claude-tweaks:design`'s `## Model`, a group of one, `--session-dir "{folder}"`. A `limit` step-down's "record the gap" writes `Part check: not run — readers used` and goes on to the blockers check.
4. **Verdict.** Write the reply verbatim with the Write tool to a session temp file. Run `design-session.js check-parts --folder "{folder}" --units "{units file}" --reply "{reply file}"`. Exit 1 `malformed-reply` → re-prompt the same agent once (`SendMessage`, Re-prompt on violation text plus the format). Still malformed → `Part check: not run — reply unusable`, tell the maintainer, go on. Any other exit 1 (`no-frame`, `no-storyboard`, `symlink`) or exit 2 → stop and show it, as in item 3.
5. **Settle.** Read each finding against the cited source yourself; the reader's `SETTLE` is a recommendation. A finding the session judges a misreading is dropped, with its reason listed in the summary. When the source answers it, rewrite this run's part body to agree with the source; a finding whose other side is a filed part changes only this run's part. The rest go into one batch table (`| # | Part | Against | Where | Part says | Source says | Recommended |`) with a recommendation and its reason on every row, then one `AskUserQuestion`: apply all recommended, or override specific rows. Write each answer into the part bodies, and append it to `design.md`'s `## Decisions` (`by: maintainer`). When an answer departs from the storyboard, correct the storyboard's text too: it is not part of the approval digest. Never edit `design.md`'s `## Frame`, `## Approaches` or `## Parts`. `parts.js`'s approval digest covers those three sections, so an edit would turn every later `check-approval` into `digest-mismatch`, on a step 10 resume or on another repository's run. A departure from those sections is recorded in `## Decisions` only.
6. **No human reachable.** Stage the batch as the blockers check's step 6 stages, and create without `ready` every part a staged row names.
7. **Result line.** `{changed}` counts parts whose body changed; `{asked}` counts rows put to the maintainer. Write the blockers check's units file (`filing.file` units only, never a `filed` unit) from the settled bodies before the blockers check. Step 9's summary carries the line.

- [ ] **Step 1: Write the failing conformance test** — `specify-part-check-conformance.test.js` reads the live files, the way the blockers-check suite does, and asserts:
  - `decomposition-mode.md` has `### Part check (approved parts list)` before `### Blockers check (approved parts list)`.
  - That section contains `design-session.js" brief --folder "{folder}" --reader part-check --units "{units file}"` and `design-session.js" check-parts --folder "{folder}" --units "{units file}" --reply "{reply file}"`, names `/claude-tweaks:design`'s `## Model`, and states one `AskUserQuestion` for the batch.
  - `decomposition-mode-closeout.md`'s fence contains `Part check: {checked} parts checked, {changed} changed, {asked} asked`.
  - `mechanical-handoff.md` has a `Part check result` row.
  - The section forbids editing `## Frame`, `## Approaches` and `## Parts` (it names the approval digest), and names a separate units file for the blockers check that holds no `filed` unit.

  Each assertion gets a go-red control that mutates the text (per `skill-prose-conformance-tests`).

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/specify-part-check-conformance.test.js`
Expected: FAIL (`### Part check (approved parts list)` not found).

- [ ] **Step 3: Write the prose** in the three files per the content list above.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/specify-part-check-conformance.test.js tests/specify-blocker-check-conformance.test.js tests/bin-lib/skill-audit/context-cost.test.js`
Expected: PASS, 0 failures. Then `wc -c plugin/skills/specify/decomposition-mode.md` prints under 52500.

- [ ] **Step 5: Commit**

```bash
git -C "{worktree}" add plugin/skills/specify/decomposition-mode.md plugin/skills/specify/decomposition-mode-closeout.md plugin/skills/specify/mechanical-handoff.md docs/skill-graph.md tests/specify-part-check-conformance.test.js
git -C "{worktree}" commit -m "Run the part check in specify's decomposition — part bodies settled against the storyboard before filing" -m "Claude-Session: https://claude.ai/code/session_01UwjosH6jbNBkVQGJfKFsGa"
```

### Task 4: design step 10 records the part check and states/offers plan-at-specify

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/skills/design/step-10-file.md`
- Modify: `plugin/skills/design/SKILL.md` (the `## Model` Readers line: "steps 4, 6 and 7" also covers step 10's part check, run inside `/claude-tweaks:specify`; the Session-folder sentence "writes nothing outside it except step 10, which files issues and commits through `/claude-tweaks:specify`" also names step 10's uncommitted, restored-after-filing `plan-at-specify` policy line)
- Modify: `plugin/skills/design/step-7-builder-check.md` (one sentence after the opening line: the builder sees no part bodies; step 10's part check compares them with the storyboard once `/claude-tweaks:specify` drafts them)
- Modify: `docs/journeys/run-a-design-session-for-an-order-6352.md` (the filing steps near the `check-blockers` bullet, line ~103: a bullet before it for the part check, its reader, and the one batched question; step 10's `Plan at specify` statement and offer; add `plugin/bin/lib/design-session/part-check.js` to its `files:` frontmatter)
- Test: `tests/design-skill-conformance.test.js` (extend)

**Interfaces:**
- Consumes: Task 3's result line forms.
- Produces: `## Filing` template:

```
## Filing
Status: done
Parent: {owner/name}#{N}
Blockers check: {checked} rows checked, {flagged} flagged — {kept|staged}
Part check: {checked} parts checked, {changed} changed, {asked} asked
Plan at specify: {on|off}
```

Step 10 changes (decisions fixed here):
- **New section between 1 (Check the approval) and 2 (File): "Planning at specify".** Run `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values plan-at-specify` and say the value in one line: `Plan at specify: {on|off} for this filing`. When it is `off` and `check-approval`'s `filing.file` holds more than one part, ask one `AskUserQuestion` with `Turn it on for this filing (Recommended)` (reason: plan review then finds each part's gaps during filing, while this session can still answer them, instead of one gap per build) or `File without planning`. Turning it on lasts **for this filing only** (settled at plan review, see the spec's `## Planning Decisions`):
  - Keep the file's current text, the file absent included. Add `plan-at-specify: on` to `{repo root}/.claude-tweaks/policy.yml`. When the resolve call's stderr warned of the `planning-decisions` conflict, also add `planning-decisions: asked-classes`.
  - Resolve again and state the new value, then append `- {date} — plan-at-specify turned on for this filing — by: maintainer` to `## Decisions`.
  - Once `/claude-tweaks:specify` returns, whether it filed or stopped, restore the kept text byte for byte (delete the file if it was absent) and append `- {date} — plan-at-specify restored after filing — by: model`.
  - The edit is never committed. A step 10 resume whose `## Decisions` holds a turned-on line with no restored line after it restores first, then states the value.
  - `File without planning` is appended to `## Decisions` too. A one-part order, or a value already `on`, only states it.
- **Section 2** names the part check as part of what `/claude-tweaks:specify` runs on an approved parts list (`decomposition-mode.md`'s `### Part check`), which settles or asks before any part is filed.
- **Section 3's template** becomes the block above. The `Part check:` line is the one from `/claude-tweaks:specify`'s Step 9 summary. It reads `Part check: not run — {reason}` when that summary printed that form, mirroring the existing `Blockers check: none — no blockers table` sentence. `Plan at specify:` is the value the filing ran with. A later repository's run adds its own `Blockers check:`, `Part check:` and `Plan at specify:` lines below the earlier ones.
- **Section 4** says that repository's run checks its own parts the same way.

- [ ] **Step 1: Write failing conformance assertions** in `design-skill-conformance.test.js`, next to the existing step 10 `## Filing` assertion (keep that one):
  - `AC4.1: step 10 states the plan-at-specify value used for the filing` — STEP10 contains `resolve-policy.js" --values plan-at-specify`, `Plan at specify: {on|off}` and `Turn it on for this filing (Recommended)`.
  - `step 10's Filing template carries the part check line` — STEP10 contains `Part check: {checked} parts checked, {changed} changed, {asked} asked` and `Part check: not run — {reason}`.
  - `step 10's plan-at-specify turn-on is for this filing only` — STEP10 contains `restore` and `never committed`.
  - SKILL's `## Model` names step 10's part check.

  Each assertion gets a go-red control in the file's existing `assert.throws(() => assertHas(mutate(...)))` style.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/design-skill-conformance.test.js`
Expected: FAIL after Step 1 on the new assertions.

- [ ] **Step 3: Write the prose** in the three files.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/design-skill-conformance.test.js tests/bin-lib/skill-audit/context-cost.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git -C "{worktree}" add plugin/skills/design/step-10-file.md plugin/skills/design/SKILL.md plugin/skills/design/step-7-builder-check.md docs/journeys/run-a-design-session-for-an-order-6352.md tests/design-skill-conformance.test.js
git -C "{worktree}" commit -m "Record the part check and plan-at-specify at design filing — step 10 states and offers planning" -m "Claude-Session: https://claude.ai/code/session_01UwjosH6jbNBkVQGJfKFsGa"
```

## AC coverage

| AC | Covered by |
|---|---|
| AC1.1 | Task 1 `AC1.1` tests (brief carries both texts; the reply's finding names `Interrupted run`); live-reader evidence below |
| AC2.1 | Task 1 `AC2.1` test; live-reader evidence below |
| AC3.1 | Task 1 `AC3.1` test |
| AC4.1 | Task 4 `AC4.1` test |
| AC5.1 | Common Step 5 full suite (`npm test -- --full`) |

**Live-reader evidence (controller, after Task 2, not an implementer task).** The tests prove the mechanics; whether a reader actually finds the fixture's disagreement is a model judgment. So the controller composes the fixture briefs with `design-session.js brief --reader part-check` (for `units-disagree.json` and `units-agree.json`), dispatches one fresh Agent per brief (the brief as its whole prompt), runs `check-parts` on each reply, and writes both outputs to `$PIPELINE_RUN_DIR/evidence/part-check-live.txt`. It then logs one `AC evidence` entry (`log-decision.js --status AUTO --step "AC evidence" --text-file`) carrying AC1.1/AC2.1, the command shape, and the finding counts (expected ≥1 naming `Interrupted run` for disagree, 0 for agree). A miss is reported as a miss, never retried until it passes.
