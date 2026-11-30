# Design Blockers Table Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every blocker between the parts of a `/claude-tweaks:design` order a kind and a reason in a blockers table at step 8, check it against `Waits for`, and show the order's longest chain and waves before approval (record #6403).

**Architecture:** `plugin/bin/lib/design-session/parts.js` stays the one definition: its header comment gains the blockers table, and the module gains a blockers parser with agreement rules (reported through `parseParts`'s `errors`), pure order functions (chain, waves, totals), a digest that covers the table only when present, and `rows` on each `planFiling` entry. `plugin/bin/design-session.js` prints the new fields. Three skill files cite the header and use the output.

**Tech Stack:** Node 18+ CommonJS, `node:test`, zero npm deps.

**Spec:** `.claude-tweaks/pipelines/2026-11-30T062223-record-6403/work/6403-spec.md` (record #6403)

## Global Constraints

- The parts table and the `Waits for` grammar stay untouched; `Waits for` stays the only source of blocking — `planFiling`'s `blockers` are built from it alone, never from `Blocks`.
- With no blockers table the digest is byte-identical to today's: `95fbd390681e1992d4e0b11188deb449e74b0de8d12a305cd8620abffd703755` for `parts.test.js`'s `UNAPPROVED_FOUR` (measured on the merge base `39cab6e4ba`).
- Blockers header row is exactly `| Part | Other part | Kind | Blocks | Why | Needs |`; `Kind` ∈ `code`, `interface`, `overlap`; `Blocks` ∈ `yes`, `no`.
- Skill prose cites `parts.js`'s header comment and never restates either table's grammar (no prose line starting `| #`, `| Part |`, `Estimate:`, `Longest chain:` or `Waves:` outside a fence).
- The repo is public: no fixture or test names a local path, an account or a person.

## Review Focus

1. A blockers header with a typo in a later column (`| Part | Other part | Kind | Block | Why | Needs |`) must be a row error, never "table absent" (otherwise the digest silently takes the no-table path) — Task 1 test `AC2.11`.
2. A `Waits for` entry naming `#N` / `owner/name#N` needs no row and never appears in chain or wave lines — Task 1 test `external refs need no row`, Task 2 test `external refs add nothing to chain or waves`.
3. A parts table with row errors (unknown or later `Waits for` names) must not crash the order functions — Task 2 test `order functions ignore unresolvable Waits for entries`.
4. A blockers row whose parts are in another repository still lands in `rows` of the part filed here — Task 4 test `AC9.3`.
5. A design with blockers table but empty parts table/no rows must not throw in the `parts` verb — Task 4 test `parts verb on an empty blockers table`.

---

### Task 1: Blockers table — definition, parser, agreement rules

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/design-session/parts.js` (header comment; new constants and `parseBlockers`; `parseParts`)
- Test: `tests/bin-lib/design-session/parts.test.js`

**Interfaces:**
- Produces: `BLOCKERS_HEADER = ['Part', 'Other part', 'Kind', 'Blocks', 'Why', 'Needs']`, `KINDS = ['code', 'interface', 'overlap']` (exported).
- Produces: `parseParts(designText)` → `{ present, parts, errors, blockers: { present: boolean, rows: Row[], errors: string[] } }`. `errors` is the part-row errors followed by `blockers.errors` (so `checkApproval` and `status.js` see blocker errors with no change). `Row = { part, other, kind, blocks: 'yes'|'no', why, needs }` (cells trimmed; a none value `—`/`-`/empty in Why or Needs reads as `''`).
- Produces: `locateBlockers(designText)` → `{ present: boolean, header: lineIndex|null, inPartsRun: boolean, exact: boolean, rows: lineIndex[] }` (exported) — the one locator of the blockers table in the full text, used by `parseBlockers` (Task 1) and `partsDigest` (Task 3). `present` is true whenever a line whose first two `cellsOf` cells are `Part` and `Other part` is found in the `## Parts` section outside a fence (exact or not); `inPartsRun` is true when that line falls inside the parts table's own run of `|` lines (AC2.10); `rows` are the `|` lines after the header and its separator, up to the first non-`|` line (empty when `inPartsRun` or not `exact`).
- Produces: `locateTable(designText)` stops the parts table's rows at a line whose first two cells are `Part`, `Other part`, so the parts rows, the digest's part rows and `markFiled` all end there.
- Produces: `parseBlockers(designText, parts)` → `{ present, rows, errors }` (exported; `parseParts` calls it). When `inPartsRun`, it returns `{ present: true, rows: [], errors: [] }` — the AC2.10 error is `parseParts`'s alone, and no agreement errors are added on top.

- [ ] **Step 1: Write the header comment.** Add to `parts.js`'s header, after the parts-table block, the blockers table: where it sits (in `## Parts`, after the parts table with at least one non-table line between), the exact header row, one row per pair of parts that depend on each other or touch the same files, `Part` = the later row's name and `Other part` = the earlier row's, the three kinds' meanings exactly as the spec's second Deliverable states them (`code` always `yes`; `interface` waits for the earliest part that fixes the shape and is built beside the part it was first drawn behind; `overlap` `yes` unless the edits only add, then `no` with `Needs` saying how the part built second merges), the agreement rules (Step 3 list), that `Waits for` is the authority and `Blocks` a checked second copy, and that a `no` row's `Needs` is approved text. Also extend the digest paragraph (Task 3 fills its code). No skill prose restates any of it.

- [ ] **Step 2: Write the failing tests** in `parts.test.js`, using a helper `blockersTable(rows)` → `['', BLOCKERS_HEADER line, separator, ...rows]` appended after the parts rows' blank line and a helper `brow(part, other, kind, blocks, why, needs)`, over `FOUR_ROWS` (Parser; Decomposition branch ← Parser; Skill steps ← Parser; Docs and help ← Decomposition branch, Skill steps). Names carry the AC clause ids:
  - `AC1.1`: Docs and help waits for Skill steps with no `yes` row (other three rows present) → `parseParts(...).errors` contains one string matching `/row 4: Waits for entry 'Skill steps' has no blockers row with Blocks: yes/`.
  - `AC2.1` `yes` row with no `Waits for` entry (`brow('Skill steps','Decomposition branch','code','yes',…)`) → error matching `/blockers row \d+: Blocks: yes but 'Skill steps' does not wait for 'Decomposition branch'/`.
  - `AC2.2` `no` row whose pair has an entry → `/Blocks: no but 'Docs and help' waits for 'Skill steps'/`.
  - `AC2.3` `code` row with `Blocks: no` → `/a code row is always Blocks: yes/`.
  - `AC2.4` `no` row with empty `Needs` (and with `—`) → `/Blocks: no needs a non-empty Needs/`.
  - `planning decision: empty Why` (spec `## Planning Decisions`): a `yes` row with an empty `Why` (and with `—`) → `/Blocks: yes needs a non-empty Why/`.
  - `AC2.5` unknown part name → `/names unknown part 'Nope'/`.
  - `AC2.6` `Part` is the earlier row → `/'Parser' is the earlier row; Part must be the later row/`.
  - `AC2.7` unknown `Kind` (`shape`) → `/Kind 'shape' is not one of code, interface, overlap/`; unknown `Blocks` (`maybe`) → `/Blocks 'maybe' is not yes or no/`.
  - `AC2.8` two rows for one pair (either orientation) → `/a second row for the pair 'Docs and help' and 'Skill steps'/`.
  - `AC2.9` a `Why` cell holding `|` → `/blockers row \d+: expected 6 cells, found 7 — a '\|' inside Why or Needs splits the row/`.
  - `AC2.10` blockers table directly under the parts table (no blank line) → `parseParts` errors are exactly `['row 5: the blockers table header sits directly under the parts table — keep a non-table line between them']` (no `'#' is` error for the following lines and no agreement errors — the parts rows stop at that header), `parseParts(...).parts.length === 4`, and `blockers.present === true`.
  - `AC2.11` a header line starting `| Part | Other part |` but not exact (three cases: `Block` typo, `Why`/`Needs` swapped, `Needs` missing) → error naming the line `/blockers header '\| Part \| Other part .*' is not '\| Part \| Other part \| Kind \| Blocks \| Why \| Needs \|'/`, and `blockers.present === true` (never absent).
  - `AC3.1` no blockers table → `errors` deepEqual `[]`, `blockers` deepEqual `{ present: false, rows: [], errors: [] }`.
  - `external refs need no row`: a part waiting for `#7001` and `thn-inc/other#5` with a full table for its part entries → no errors.
  - `rows parse`: a valid table → `blockers.rows[0]` deepEqual `{ part: 'Decomposition branch', other: 'Parser', kind: 'code', blocks: 'yes', why: 'calls the parser', needs: '' }`.
  - `checkApproval` on a design with an AC1.1-style error → `reason: 'invalid-parts'`.

- [ ] **Step 3: Run to verify they fail**

Run: `node --test tests/bin-lib/design-session/parts.test.js`
Expected: FAIL (`BLOCKERS_HEADER` undefined / missing errors).

- [ ] **Step 4: Implement.** `locateBlockers` per Interfaces. `parseBlockers(designText, parts)`, from `locateBlockers`: not `exact` → the AC2.11 error and stop; more than one header → error `a second blockers table`; header not followed by a separator row → error. Rows run until the first non-`|` line. Per row (1-based `blockers row k`): cell count, names known, `Part` later than `Other part` (by `parts[].n`), `Kind`, `Blocks`, code-is-yes, no-needs-Needs, yes-needs-Why, duplicate unordered pair. Then agreement over `parts[].waitsFor` entries that name a part (skip `EXTERNAL_RE`): each has exactly one `yes` row `{part: p.name, other: w}` (AC1.1 message names `row {p.n}` and the entry); each `yes` row has its entry; no `no` row has one. Only when the table is present. In `parseParts`: when `locateBlockers(...).inPartsRun`, add the AC2.10 error (the data rows already ended there through `locateTable`) (`row {n}` = its 1-based data-row position); `parseParts` returns `errors: [...partErrors, ...blockers.errors]`. Errors from an unreadable header row (`header === null` etc.) return `blockers: { present: false, rows: [], errors: [] }`.

- [ ] **Step 5: Run to verify they pass**

Run: `node --test tests/bin-lib/design-session/parts.test.js tests/bin-lib/design-session/status.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 6: Commit** — `git add plugin/bin/lib/design-session/parts.js tests/bin-lib/design-session/parts.test.js`, message `Add the design blockers table parser and its agreement rules — refs #6403`.

### Task 2: Order functions — chain, waves, totals — and the #6381 fixtures

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/design-session/parts.js`
- Create: `tests/fixtures/design-session/order-6381-approved.md`, `tests/fixtures/design-session/order-6381-recut.md`
- Test: `tests/bin-lib/design-session/parts.test.js`

**Interfaces:**
- Consumes: `parseParts` → `parts`, `blockers.rows` (Task 1).
- Produces (all exported, pure, part names only; entries naming `#N`/`owner/name#N`, or a name that is unknown or not an earlier row, are ignored):
  - `waitsForInAll(parts)` → `{ [name]: string[] }` (transitive, names in table order).
  - `waves(parts)` → `string[][]` (wave 1 = parts waiting for no part; a part's wave = 1 + max wave of its blockers).
  - `longestChain(parts)` → `{ parts: string[], length: number, bySize: { 'size:low': n, 'size:medium': n, 'size:high': n } }`, blocker first.
  - `loosenable(parts, rows)` → `string[][]`: every chain of the longest length containing a consecutive pair `other → part` whose row is `Blocks: yes` with `Kind` not `code`, each listed whole, in table order.
  - `sideBySide(rows)` → the rows with `blocks: 'no'`.
  - `orderLines(chain, waveList)` → `{ chain: string, waves: string }`, exactly: `Longest chain: {L} {part|parts} — {n} size:low, {n} size:medium, {n} size:high: {A} → {B} → …` (with `L = 0`: `Longest chain: 0 parts.`) and `Waves: {W} {wave|waves} of {c1}, {c2}, … parts` (with none: `Waves: none.`).

- [ ] **Step 1: Write the fixtures.** Each is a full design text (`# …`, `## Frame` with a `Measure:` line, `## Approaches`, `## Builder check`, `## Parts` with `Status: done`, the parts table, a blank line, the blockers table) holding the twenty parts of `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/design.md`'s `## Parts` (names, sizes, repositories copied verbatim; Issue cells empty). A header comment line (`<!-- frozen copy of #6381's approved parts; see #6403 -->`) says it is frozen. `order-6381-approved.md`: `Waits for` exactly as approved, and one `code`/`yes` row per blocker. `order-6381-recut.md`, Waits for by row: 1 —; 2: 1; 3: 1, 2; 4: 3; 5: 3; 6: 5, 4; 7: 3; 8: 2; 9: 4, 8; 10: 1; 11: 1; 12: 3, 11; 13: 1; 14: 1; 15: 5, 4, 7, 12; 16: 15; 17: 3; 18: 15, 6; 19: 17, 15, 6; 20: 14 (numbers are row numbers; write the part names). Its blockers table: a `code`/`yes` row per entry, plus three `interface`/`no` rows with `Needs`: (5, 4) Merge needs only Review's findings-file shape, (15, 6) the loop needs only Accept's answer shape, (17, 15) the report needs only the loop's event shape. Every `yes` row carries a short non-empty `Why` (the planning decision). Both fixtures must parse with `errors: []`.

- [ ] **Step 2: Write the failing tests:**
  - `AC4.1`: approved fixture → `longestChain(parts)` deepEqual `{ length: 9, parts: [names of rows 1, 2, 3, 4, 5, 6, 15, 17, 19], bySize: {'size:low': 0, 'size:medium': 6, 'size:high': 3} }`.
  - `AC4.2`: recut fixture → `length: 6`, `parts` = rows 1, 2, 3, 4, 6, 18 (tie rule: earliest start, then earliest next part in table order), `bySize: {'size:low': 1, 'size:medium': 3, 'size:high': 2}`.
  - `AC5.1`: for every name, `lost = before[name] − after[name]` and `gained = after − before` over `waitsForInAll`; the names with non-empty `lost` are exactly rows 5, 15, 16, 17; `lost` of row 5 = [row 4]; of 15 = [row 6]; of 16 = [row 6]; of 17 = rows 4, 5, 6, 7, 11, 12, 15 in table order; `AC5.2`: every `gained` is empty (no part gained one).
  - `AC6.1`: recut → `waves(parts).map((w) => w.length)` deepEqual `[1, 5, 3, 5, 3, 3]`, and `orderLines(...).waves === 'Waves: 6 waves of 1, 5, 3, 5, 3, 3 parts'`.
  - `chain line`: recut `orderLines(...).chain` equals the literal `Longest chain: 6 parts — 1 size:low, 3 size:medium, 2 size:high: Fix the engine's file shapes as tested examples → Launch a sandboxed worker and count its tokens → Run one named item from Schedule through Test → Review an item and keep its findings → Ask for acceptance and carry out the three answers → Give Dispatch its project card`.
  - `loosenable`: recut fixture with the (5, 4) row turned `interface`/`yes` and `Waits for` of row 5 = `3, 4` → `loosenable` holds chains of the longest length through 4 → 5; with all `code` it is `[]`.
  - `sideBySide`: recut → three rows, pairs (5,4), (15,6), (17,15).
  - `external refs add nothing to chain or waves`: a part waiting only for `#7001` is in wave 1 and its chain length is 1.
  - `order functions ignore unresolvable Waits for entries`: a part waiting for `Nope` and for a later row → no throw; it sits in wave 1.
  - empty parts → `longestChain([])` `length: 0`; `orderLines` gives `Longest chain: 0 parts.` and `Waves: none.`.

- [ ] **Step 3: Run to verify they fail** — `node --test tests/bin-lib/design-session/parts.test.js` → FAIL (`longestChain` is not a function).

- [ ] **Step 4: Implement.** Parts wait only for earlier rows, so a single pass in table order computes waves and `waitsForInAll`. Chain: compute `L(p)` = 1 + max `L(d)` over dependents `d` of `p` in reverse table order; the start is the earliest part with the maximal `L`, and each next part is the earliest dependent `d` with `L(d) = L(current) − 1`. `loosenable` enumerates longest chains by the same `L` (DFS over dependents with `L(d) = L(cur) − 1`, starts with maximal `L`), keeping those with a qualifying pair.

- [ ] **Step 5: Run to verify they pass** — same command → PASS.

- [ ] **Step 6: Commit** — the two fixtures, `parts.js`, `parts.test.js`; message `Work out a design order's longest chain, waves and totals — refs #6403`.

### Task 3: Digest covers the blockers table

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/design-session/parts.js` (`partsDigest`, new `legacyPartsDigest`)
- Test: `tests/bin-lib/design-session/parts.test.js`

**Interfaces:**
- Produces: `legacyPartsDigest(designText)` (exported) — today's algorithm unchanged. `partsDigest(designText)` — equals `legacyPartsDigest` when no blockers header is found; otherwise the legacy input lines, then a fixed label line `### Blockers`, then the raw `cellsOf` cells (trimmed, not none-value-normalized, so `—` and `-` hash differently) of each line in `locateBlockers(...).rows`, joined with ` | `, in table order. Whenever `locateBlockers(...).present` (malformed header, or `inPartsRun`, included) the table-present path is taken — label line, then whatever rows were located (possibly none) — never the no-table path.

- [ ] **Step 1: Write the failing tests.** These are the risk proof:

Proof(public-contract): the approval digest is a contract older releases read — AC7.1 pins the no-table digest to the literal pre-change value 95fbd390...3755, and AC8.1 proves a table-present digest differs from legacyPartsDigest, so a previous-release session reads a new approval as digest-mismatch and refuses it rather than filing without the table.

  - `AC7.1`: `partsDigest(UNAPPROVED_FOUR) === '95fbd390681e1992d4e0b11188deb449e74b0de8d12a305cd8620abffd703755'`.
  - `AC7.2`: with a valid blockers table, changing any one cell of a blockers row (each of the six, one at a time) changes `partsDigest`.
  - `AC7.3`: changing an Issue mark, the `Estimate:` line, or a `Longest chain:`/`Waves:` line under the table leaves `partsDigest` unchanged.
  - `AC8.1`: for a design with a blockers table approved by `partsDigest`, `legacyPartsDigest` differs, and `checkApproval` on that text with its `## Parts` blockers table deleted (simulating the previous release's view) returns `reason: 'digest-mismatch'`.
  - `AC2.11 digest`: a malformed header's digest differs from the same text with the header line removed (no silent no-table path).

- [ ] **Step 2: Run to verify they fail** — `node --test tests/bin-lib/design-session/parts.test.js` → FAIL on AC7.2/AC8.1.

- [ ] **Step 3: Implement** `partsDigest` per the Interfaces block over Task 1's `locateBlockers` (one locator for the blockers table, used by both).

- [ ] **Step 4: Run** `node --test tests/bin-lib/design-session/parts.test.js tests/bin-lib/design-session/status.test.js` → PASS.

- [ ] **Step 5: Commit** — message `Cover the blockers table in the design approval digest — refs #6403`.

### Task 4: CLI output and filing rows

**Files:**
- Modify: `plugin/bin/lib/design-session/parts.js` (`planFiling`)
- Modify: `plugin/bin/design-session.js` (usage comment, `parts` and `check-approval` output)
- Modify: `docs/plugin-structure.md` (line 41's parts.js entry: name the blockers table, `parseBlockers`, the order functions, `legacyPartsDigest`, and `rows` beside `planFiling`'s fields)
- Test: `tests/bin-lib/design-session/cli.test.js`
- Test: `tests/bin-lib/design-session/parts.test.js`

**Interfaces:**
- Consumes: Tasks 1-3.
- Produces: `planFiling(parts, thisRepository, rows = [])` — each `file` entry gains `rows`: the `Row`s with `blocks: 'yes'` and `part === entry.name`, then the `Row`s with `blocks: 'no'` and `entry.name` on either side, in table order, each as `{ ...row, otherPart, otherRepository }` where `otherPart` is the row's name on the side that is not this entry and `otherRepository` that part's `Repository` cell as the table spells it (the spec's "naming the other part and its repository"). `blockers` unchanged (from `Waits for` only).
- Produces: `parts` verb JSON `{ present, parts, errors, estimate, blockers: {present, rows, errors}, chain, waves, waitsForInAll, loosenable, sideBySide, lines: {chain, waves} }`; exit rule unchanged (0 only when present and `errors` empty). `check-approval` passes `parseParts(designText).blockers.rows` to `planFiling`.

- [ ] **Step 1: Write the failing tests:**
  - cli `AC1.2`: a folder whose design has the AC1.1 mismatch → `parts` exits 1 and `errors` holds the message naming `row 4` and `'Skill steps'`.
  - cli `AC3.2`: a design with no blockers table → `parts` exits 0, `errors` `[]`, `blockers.present === false`, `lines.chain` starts `Longest chain: `.
  - cli `parts prints the order`: the recut fixture copied into a scratch folder as `design.md` → exit 0, `chain.length === 6`, `lines.waves === 'Waves: 6 waves of 1, 5, 3, 5, 3, 3 parts'`, `sideBySide.length === 3`.
  - cli `parts verb on an empty blockers table`: header and separator, no rows → no throw, exit per agreement errors.
  - parts `AC9.1`/cli `AC9.2`: an approved four-part design with rows `('Decomposition branch','Parser','code','yes','calls the parser','')`, `('Skill steps','Parser','code','yes','reads parsed parts','')`, `('Docs and help','Decomposition branch','code','yes','documents it','')`, `('Docs and help','Skill steps','overlap','no','', 'adds a section beside it')` with Docs and help waiting only for Decomposition branch → `check-approval --repository thn-inc/claude-tweaks` exits 0; `filing.file` entry Docs and help has `rows` = its yes row then its no row; Skill steps (earlier side of the `no` row) carries its yes row and the `no` row; Parser has `rows: []`; `blockers` of Docs and help is only `[{kind:'sibling', ref:'Decomposition branch'}]`.
  - parts `AC9.3`: the `no` row's other part in another repository → still in `rows` of the part filed here, with `otherPart` that part's name and `otherRepository` its repository; on the AC9.1 fixture Skill steps' `no` row has `otherPart: 'Docs and help'`.

- [ ] **Step 2: Run to verify they fail** — `node --test tests/bin-lib/design-session/cli.test.js tests/bin-lib/design-session/parts.test.js` → FAIL.

- [ ] **Step 3: Implement** per Interfaces; update the usage comment's `parts` and `check-approval` lines.

- [ ] **Step 4: Run** `node --test tests/bin-lib/design-session/ tests/bin-lib/issues/blocker-lines.test.js` → PASS.

- [ ] **Step 5: Commit** — message `Print a design order's blockers, chain and waves, and carry rows into filing — refs #6403`.

### Task 5: Skill prose — step 8, step 9, decomposition

**Files:**
- Modify: `plugin/skills/design/step-8-parts.md` (1,319 B now; rail 52,500 B)
- Modify: `plugin/skills/design/step-9-approve.md` (1,477 B)
- Modify: `plugin/skills/specify/decomposition-mode.md` (29,362 B; headroom ≈ 23 KB)
- Read: `docs/skill-authoring.md`
- Test: `tests/design-skill-conformance.test.js` (step 8 and step 9 tests near line 574)
- Test: `tests/specify-approved-parts-conformance.test.js`

**Interfaces:**
- Consumes: the `parts` verb fields and `lines` (Task 4); `filing.file[].rows` (Task 4).

- [ ] **Step 1: Read `docs/skill-authoring.md`**, and re-measure the three files with `wc -c` before editing (spec Gotcha); record the numbers in the commit message body.

- [ ] **Step 2: Write the failing prose tests** (`AC10.4`: one prose test per file pins a phrase of each, each with a go-red mutate control as the neighbouring tests do):
  - step 8 (`AC10.1`): pins, in order, the five actions — writing a row for every blocker and every pair sharing files; running the check and reading the longest chain; for each `interface` blocker on a long chain and each add-only `overlap` blocker, waiting for the earliest part that fixes the shape with `Blocks: no`, the entry out of `Waits for`, and `Needs`; running the check again and adding a direct blocker with its own row where a part lost something it still needs; showing the parts, blockers, chain before and after, and waves, naming side-by-side pairs with an expected high-risk part — plus the citation of `bin/lib/design-session/parts.js`'s header comment for the blockers table, writing `lines.chain` and `lines.waves` under the table exactly as printed, and a sentence that the chain is the chain of the declared blockers, not a verified fact. Keep the existing step-8 assertion that no prose line starts with `| #` or `Estimate:`, and extend its regex with `| Part |`, `Longest chain:` and `Waves:`.
  - step 9 (`AC10.2`): names the blockers table, the longest chain and the waves among what is shown; the approve option label is unchanged.
  - decomposition (`AC10.3`): `### Approved parts as work units` says each unit's `## Prerequisites` is written from its `rows`: a `yes` row as the blocker with its `Why`; a `no` row's `Needs` into both parts' bodies with the sentence that the two are built side by side; a part with no rows written as today.

- [ ] **Step 3: Run to verify they fail** — `node --test tests/design-skill-conformance.test.js tests/specify-approved-parts-conformance.test.js` → FAIL.

- [ ] **Step 4: Edit the three files.** Step 8: insert the five actions between "Work out the parts" and "Confirm" (in the existing `## 2. Check` section or a new section after it), citing the header and never restating either grammar; the "several parts wait for one part only for its shapes → may propose a first part that fixes them" sentence; Step 4 of the five is a judgment step (its parenthesised cases are examples). Step 9: add the blockers table, chain and waves to the Show list. Decomposition: extend the `**The units.**` bullet (or add a `**Prerequisites from the rows.**` bullet right after it).

- [ ] **Step 5: Run** `node --test tests/design-skill-conformance.test.js tests/specify-approved-parts-conformance.test.js tests/bin-lib/skill-audit/` → PASS.

- [ ] **Step 6: Commit** — message `Cut design parts for the shortest build chain at step 8 — refs #6403`.

### Task 6: Full suite (folded verification task)

- [ ] Run `npm test -- --full > {scratch}/full.log 2>&1` and confirm 0 failures (`AC11.1`: `npm test -- --full` passes). This task contributes only its runner check; Common Step 5's verification covers it.
