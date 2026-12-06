# Design-decisions scope and size model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give design-wrapper review a decisions layer with a scope model (project-declared scoped decision files) and a size model (a read-budget resolver that sends excerpts past the Read tool's limits), a silence rule that stops single-surface behaviour becoming `DESIGN.md` text, a project-routed remedy, and a "no record needed" console resolution — closing #6749, #6397 and #5895.

**Architecture:** A pure resolver module (`plugin/bin/lib/design-decisions/`) behind a thin CLI (`plugin/bin/design-decisions.js`) reports every part of the decisions layer with its size and a `full`/`excerpts` delivery derived from the Read tool's limits in `budgets.js`. Skill prose (review Step 3.8, pre-build Step 4) runs the CLI once and composes the critic brief from its JSON through a new lazily-read sub-file, so `review.md` stays under the Read rail. The console gains one id-prefix-scoped `pending` → `dismissed` rewrite; every existing contract an in-flight run reads stays as it is (expand-contract).

**Tech Stack:** Node 18+ CommonJS, `node --test`, markdown skill prose.

**Spec:** `.claude-tweaks/pipelines/2026-12-06T153010-spec-6749/work/6749-spec.md`

Scope keywords: design-decisions-dir, design-decision-remedy, decisions_layer, no-record-needed, design-decisions.js, decisions-layer.md

## Global Constraints

- Two new policy keys, verbatim names: `design-decisions-dir` (string, default empty, a path relative to the project root) and `design-decision-remedy` (string, default empty). "Empty default" is the resolver's `{ value: null, source: 'default' }` for an unset string key (probed: `node plugin/bin/resolve-policy.js ui-stack` prints `{"ui-stack":{"value":null,"source":"default"}}`, and `--values ui-stack` prints one empty line).
- Remedy line, verbatim: `Remedy: record it in {file} — {route}`; neutral default `{route}` is `edit it by hand, or run /impeccable:impeccable document` when `{file}` is `DESIGN.md` or the sidecar, and `edit it by hand` for a scoped file. The wrapper nudge keeps `Remedy: /claude-tweaks:design-wrapper explore`.
- Console resolution, verbatim: `dismissed`, reason `no-record-needed`, allowed only for an item id starting `design-decision-`, only from `pending`.
- Summary line, verbatim stem: `Decisions layer: {bytes} across {files} file(s) — critics received {all of it | excerpts of {paths}}`.
- Read-tool limits are never re-hardcoded: import `READ_TOKEN_CAP`, `READ_LINE_CAP`, `BYTES_PER_TOKEN`, `RAIL_BYTES` from `plugin/bin/lib/skill-audit/budgets.js`. The 2,000-character per-line truncation has no constant anywhere today (grep of `plugin/bin` and `tests` for `2000-char`/`LINE_CHAR` finds only unrelated caps), so Task 2 adds `READ_LINE_CHAR_CAP = 2000` to `budgets.js` beside `READ_LINE_CAP`.
- `tests/skill-size-single-source.test.js` forbids a size constant named `*CEILING*|*BUDGET*` + `_BYTES|_CHARS` with a digit in its value outside `budgets.js`; name the resolver's constant `FULL_READ_MAX_BYTES = RAIL_BYTES` (no digit), and keep any `plugin/skills` path string out of the resolver module and its tests.
- Expand-contract: `plugin/bin/lib/console/resolve.js`'s `[/^design-decision-/, SECTIONS.PENDING, 'design-decision-human-remedy']` row and reason stay byte-identical; `console/residue.js`'s `UNRESOLVED_RESOLUTIONS` stays exactly `pending`/`keep-staged`; `item-resolution.js`'s `REWRITE_FROM` and `REWRITE_ONLY_IN` stay byte-equal (pinned by `tests/bin-lib/console/item-resolution.test.js`). Only additions.
- The wrapper writes no decision file under any route — no `DESIGN.md`, no sidecar, no scoped file, nothing under `.impeccable/`.
- `/impeccable:impeccable document` is changed only where its meaning changes: the review remedy (review mode Step 5.5), the summary Decisions table, and the console appendix bullet. Writing-time and init references (`design-wrapper/modes/explore.md`, `design-wrapper/modes/pre-build.md`'s Canonical-paths bullet, `init/bootstrap/step-11-impeccable-design-integration.md`, `harness-health/SKILL.md`'s regenerate map, `build/design-prebuild.md`'s opening sentence) are no-change: they describe who writes `DESIGN.md`, which this record does not alter.
- Writing-time assemblers other than pre-build (`design-wrapper/modes/explore.md`, `flow/polish-execution.md`, `visual-review/standalone-followup.md`) keep loading `DESIGN.md` + sidecar only; Task 4 states that limit in `_shared/design-craft.md`'s class row (see Open risks in the reply — routed by the orchestrator, not this plan).
- CI on `main` was red at a51850b (file, perf) when the record was shaped: before treating a PR check failure as this change's, compare it with `main`'s run of the same job.
- Commit style: `{Verb} {what} — {detail}`, ending with the session attribution line the run supplies. Never commit `docs/superpowers/plans/` changes from a task.
- Rail: every grown `plugin/skills/**/*.md` is measured with `wc -c` against `RAIL_BYTES` (52,500) in its task's verify step. Measured at plan time: `_shared/policy-schema.md` 52,469 B (31 B headroom), `design-wrapper/modes/review.md` 46,702 B, `review/code-mode-steps.md` 47,524 B, `review/review-summary-template.md` 21,482 B, `_shared/design-craft.md` 8,595 B, `design-wrapper/modes/pre-build.md` 7,723 B, `wrap-up/review-console-appendix.md` 23,313 B, `wrap-up/review-console-interactive.md` 27,366 B.

### Governing-skill rules (quoted verbatim)

From `.claude/skills/policy-key-addition/SKILL.md` (governs `plugin/bin/lib/policy-schema.js`, `_shared/policy-schema.md`):
- "`summary`, `category` and `tier` are required (`tests/policy-schema-metadata.test.js`)."
- "The core tier has an enforced cap of 12 (`tests/policy-schema-metadata.test.js`) and sits at it, so a new key is `advanced` unless it replaces a core one."
- "`tests/policy-schema.test.js` pins `POLICY_KEYS.length`. Bump it in the same commit, and rewrite the `Last bump: {old} -> {new}, #{record}` line directly above the assertion — the test fails when that line's new value differs from the pin. The assertion beneath it, `new Set(POLICY_KEYS.map((k) => k.key)).size`, pins the unique-key count and takes the same bump"
- "Every key needs a table row there that starts `` | `{key}` | `` (`tests/policy-key-naming.test.js`), and its summary must not be copied verbatim from the row's `summary` (`tests/policy-schema-metadata.test.js`). State the value the resolver returns for unset, set and malformed input, from the code, not from intent."
- "**A key that lands before its consumer** opens its `summary` with `Not yet used. ` … "Lands" means merges: a key whose first consumer arrives in a later task of the same PR merges together with it, so it takes no marker"
- "**A `policyOnly` key** is also named in the `policyOnly` bullet of `_shared/policy-schema-coverage.md`'s "Canonical read path carve-outs", which lists every key carrying the flag" and "is also named in the step 3 Red flags list of `docs/journeys/resolve-a-policy-key.md`, which lists every `policyOnly` flat key with its record."
- "A key whose every consumer reads `policy.yml` directly, never through `resolve-policy.js --run`, is `policyOnly` … Say the decision in the comment above the row"
- "**`string`** is non-blank and whitespace-free by default. `allowWhitespace: true` opts a command-shaped value out of the whitespace rule … Add `closedQuote: true` beside it: `parseFlatLines` cuts at any `#`, so a quoted value holding one is cut mid-quote, and `closedQuote` makes the leftover unclosed quote invalid rather than a truncated command."
- "**Pin each new validation branch with its own assertion.**"
- "Measure `wc -c` on `_shared/policy-schema.md` against `RAIL_BYTES` … and plan the section move in the same task when the rows will not fit … Prefer one with no citers and no byte pins"

From `.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md` (governs `plugin/bin/design-decisions.js`):
- "It exports `run` and `realDeps`; `argv` is `process.argv.slice(2)`, and `run` returns an integer exit code or a Promise of one. The script entry is the file's last statement: `if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);`."
- "A relative path is resolved against `deps.cwd()`, never left to `path.resolve` or `fs` … (`resolveAgainst(deps.cwd(), p)`, `plugin/bin/lib/health-core/io.js`)"
- "Read `deps.cwd()` only where a relative path or a child process needs it"
- "A new CLI's own test therefore carries what the scan cannot see: its in-process cases go through `runCli`/`runCliSync`, and each path-taking flag gets a relative-path case under an injected `cwd` that differs from the real one."
- "*Payload-1/Invocation-2* … 0 success, 1 the invocation was well-formed but the stdin/file payload was not …, 2 malformed invocation (missing/unknown flags, an unknown verb)."
- "**Adding a CLI to a named exit-code family needs the same sweep: every list that names its siblings gains the new CLI.**"
- "**A value-taking flag given as the last argv element reads `undefined`, and a `!== null` presence check treats that as supplied.** … Validate the value inside `parseArgs`"

From `.claude/skills/parse-signal-discipline/SKILL.md` (governs the resolver):
- "**Give "couldn't parse" its own return shape**, distinguishable at the type level from "doesn't apply" … Never reuse the same `null`/`undefined`/`[]` for both."
- "**A raw fs read's error code owes the same split as a shell-out's exit code (item 8), one level lower.** `fs.readdirSync` throwing `ENOENT` ("this path doesn't exist") and throwing anything else (`EACCES`, `ENOTDIR`, `EIO`, a transient I/O hiccup) are not the same signal"
- "For markdown that rule is `plugin/bin/lib/markdown-blocks.js` (`fencedLineMask`, `findSection`, `extractSection`, `unclosedFenceLine`). A check that reads fenced blocks or `##` sections imports it rather than toggling on a backtick regex"
- "**A path field's pattern must accept a space.** … Separate list items on a delimiter a path cannot contain"
- "**A lenient reader in front of a strict validator turns "couldn't parse" into "not configured".**"

From `.claude/skills/regex-scan-linearity/SKILL.md` (the resolver scans files of unbounded size):
- "Wall-clock budgets live in `perf/{name}-linearity.test.js`, run by `npm run test:perf`, never by `npm test`."
- "The file header names the record, says it is deliberately not part of `npm test`, gives `Run with: npm run test:perf`, and lists each shape found with its pre-fix time."
- "Assert the verdict as well as the time"
- "Each case goes red when its fix is reverted. Prove it once by reverting."

From `.claude/skills/windows-checkout-test-parity/SKILL.md`: "| A path emitted as an ID in a report, JSON row or glob | `toPosix` at the producer, never on a path later opened with `fs` |" — the resolver's `rel` fields go through `plugin/bin/lib/shared-primitives.js`'s `relativeDisplayId(root, abs, pathImpl)`; `fs` reads use native paths.

From `.claude/skills/skill-prose-conformance-tests/SKILL.md` (governs every prose test below):
- "Read governed markdown through `tests/helpers/read-skill.js`'s `readText()`, never a private `fs.readFileSync(p, 'utf8')`."
- "Prove each assertion on a mutated copy of the live text instead: delete or alter only the pinned clause, then assert the shared assertion helper throws **with that assertion's own message**"
- "**When one region must state many facts, use a missing-facts predicate and prove each fact returns exactly itself.** … `tests/helpers/conformance-asserts.js` (`missingFactsOf`, `assertEachPatternGoesRed`)"
- "**Retargeting existing pins: diff the assertion inventory, not the plan's prose anchor list.** … give each one an explicit verdict — moved, retargeted (naming the new literal), or retired (with its own stated reason)."
- "When the assertion and the prose it pins are authored in the same change … copy the pinned literal out of the edit's own replacement text, never from memory"
- "**Pin a CLI call in prose through its argument, not only its flag** … Also check each `--flag` in the pinned line against the CLI's own `--help` usage"

From `.claude/skills/shared-contract-extraction/SKILL.md` (pointer-stub split of `_shared/policy-schema.md`; new consumer edges):
- "a **pointer-stub split** — move a whole section into a new sibling `_shared/*.md` file, leave a short pointer paragraph in the original naming the new file, and retarget any test that pins the moved text itself"
- "**Update the edges, once.** Every skill relationship is stated once in `docs/skill-graph.md` … adding nothing to any `SKILL.md`'s relationship prose."

## Review Focus

1. **A YAML comment inside `DESIGN.md`'s frontmatter** (`# brand tokens`) must not appear in the outline as a heading — the heading scan starts after the frontmatter range. Test: Task 2 `frontmatter comment is not a heading`.
2. **A heading inside a fenced code block** (```` ```md\n## Not a section\n``` ````) never starts a section or an outline entry. Test: Task 2 `fenced heading is not a section`.
3. **A CRLF `DESIGN.md`** (Windows `core.autocrlf` checkout): line count, longest line and frontmatter range are the LF file's, `bytes` is the raw size. Test: Task 2 `CRLF file measures as its LF text`.
4. **A changed path holding a space** (`src/routes/my page/+page.svelte`) is one path, matched by its glob, and its stem `+page` is searched. Test: Task 3 `a changed path with a space is one entry`.
5. **A `design-decisions-dir` that escapes the root** (`../shared-decisions`) or names a file is reported with its own status (`outside-root`, `not-a-directory`), never read and never silently treated as unset. Test: Task 2 `decisions dir statuses are distinct`.

---

### Task 1: Register the two policy keys and make room for them in `_shared/policy-schema.md`

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/policy-schema.js` (two `POLICY_KEYS` rows after the `design-critique` row, line ~176)
- Modify: `plugin/skills/_shared/policy-schema.md` (code-health section → stub; new `## Design decisions` stub)
- Create: `plugin/skills/_shared/policy-schema-design-decisions.md`
- Create: `plugin/skills/_shared/policy-schema-code-health-focus.md`
- Test: `tests/policy-schema.test.js`

**Interfaces:**
- Produces: `POLICY_KEYS` rows `{ key: 'design-decisions-dir', type: 'string', allowWhitespace: true, closedQuote: true, policyOnly: true, summary, category: 'pipeline-behavior', tier: 'advanced' }` and the same shape for `design-decision-remedy`; no `default` field (unset resolves `null`). `resolvePolicyKeys(['design-decisions-dir','design-decision-remedy'], { policyRaw, runConfigRaw })` returns `{ value, source, invalid? }` per key.

**Rail remedy (decided up front):** `policy-schema.md` has 31 B headroom; two rows cannot fit. Move the `## Code-health focus verticals` full table (1,361 B, no citers: `grep -rn -e "Code-health focus verticals" tests plugin docs` returns only the file itself, and no test reads its rows from this file) to the new sibling, leaving a key-only stub (the `## Deferral routing` stub is the house shape). Put the two new keys' full rows in their own sibling behind a key-only stub. Planned net: about −975 B, landing near 51,500 B (≈1,000 B headroom). Do not move the CI-health or Health-sweep sections: `tests/timing-nested-parent-roster.test.js`'s ALLOWLIST says `/claude-tweaks:ci-health` is "cited only in _shared/policy-schema.md".

- [ ] **Step 1: Write the failing tests** in `tests/policy-schema.test.js`

Rewrite the count pin (lines 46-48) to `// Last bump: 127 -> 129, #6749` and `129` in both assertions. Add:

```js
test('AC12.1: design-decisions-dir and design-decision-remedy resolve null from the default when unset', () => {
  const r = resolvePolicyKeys(['design-decisions-dir', 'design-decision-remedy'], { policyRaw: '' });
  assert.deepStrictEqual(r['design-decisions-dir'], { value: null, source: 'default' });
  assert.deepStrictEqual(r['design-decision-remedy'], { value: null, source: 'default' });
});
test('AC12.1: a set value resolves from policy, quotes stripped, spaces kept', () => {
  const raw = 'design-decisions-dir: docs/design/decisions\ndesign-decision-remedy: "hand-edit per docs/design/README.md"\n';
  const r = resolvePolicyKeys(['design-decisions-dir', 'design-decision-remedy'], { policyRaw: raw });
  assert.deepStrictEqual(r['design-decisions-dir'], { value: 'docs/design/decisions', source: 'policy' });
  assert.deepStrictEqual(r['design-decision-remedy'], { value: 'hand-edit per docs/design/README.md', source: 'policy' });
});
test('#6749: an unclosed quote and a blank quoted value are invalid, never a truncated value', () => {
  // assert both keys: value null, invalid true, for `"hand-edit # x` (parseFlatLines cuts at #) and `""`
});
test('#6749: both keys are policyOnly — a run config value never applies', () => {
  // runConfigRaw sets both; policyRaw sets neither → value null, source 'default'; and row.policyOnly === true for both
});
test('#6749: Code-health focus verticals rows live in their sibling; policy-schema.md keeps key-only stubs', () => {
  // policy-schema.md's "## Code-health focus verticals" section (sectionOf from tests/helpers/conformance-asserts.js)
  // has no "| Canonical home |" header and names policy-schema-code-health-focus.md; the sibling holds both full rows
  // (`| \`experiment-flag-patterns\` | \`policy.yml\` |`, same for experiment-flag-exclude). Same three facts for
  // "## Design decisions" → policy-schema-design-decisions.md and the two new keys.
});
```

Exact resolved shapes for the invalid case come from the code: run the two invalid inputs once through `resolvePolicyKeys` while writing the test and pin what it returns (`invalid: true` is expected per `isValidValue`'s closedQuote branch, `policy-schema.js:553`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/policy-schema.test.js`
Expected: FAIL after Step 1 — the count pin reads 127, and `resolvePolicyKeys` returns `{"error":"unknown-key"}`-shaped output for the new keys.

- [ ] **Step 3: Add the rows, the stubs and the siblings**

In `policy-schema.js`, a comment above the two rows states: policyOnly — `bin/design-decisions.js` reads both from `policy.yml` through `resolvePolicyConfig` with no run dir, so a `--run` overlay would report a value no consumer reads; `allowWhitespace` + `closedQuote` — a path may hold a space and the route is prose; factory-settable — neither executes anything nor names who is trusted. Summaries (not copied into any doc row): `design-decisions-dir` — "Points design review and pre-build at a project directory of scoped decision files, each naming the changed paths it governs."; `design-decision-remedy` — "Says how this project records a design decision review flagged; shown on each staged decision item's remedy line." No `Not yet used` marker (first consumer, Task 3, merges in the same PR).

`policy-schema.md`: replace the code-health table with

```
## Code-health focus verticals

Full rows: `policy-schema-code-health-focus.md` (moved for Read-rail headroom, #6749).

| Key |
|---|
| `experiment-flag-patterns` |
| `experiment-flag-exclude` |
```

and add, after `## Deferral routing`:

```
## Design decisions

Registered by #6749; read by `bin/design-decisions.js`. Full rows: `policy-schema-design-decisions.md`.

| Key |
|---|
| `design-decisions-dir` |
| `design-decision-remedy` |
```

Each sibling opens with the house comment (`<!-- Sibling of \`_shared/policy-schema.md\` — its "## …" lever-table detail, split out so the index file keeps headroom under the Read rail. -->`) and the section heading. `policy-schema-code-health-focus.md` carries the two moved rows byte-for-byte. `policy-schema-design-decisions.md` carries a five-column table (Key | Canonical home | Owner skill(s) | Default | Meaning): canonical home `policy.yml` only (`policyOnly`); owners — `design-decisions-dir`: design-wrapper review mode Step 3.8 (d) and pre-build mode Step 4 via `bin/design-decisions.js`; `design-decision-remedy`: review mode Steps 4 and 5.5 via the resolver's `remedyRoute`; default unset (`null`); meaning states what the resolver returns for unset, set (quotes stripped, whitespace kept) and malformed input (`null` with `invalid: true`), exactly as Step 1's tests pin, and for `design-decisions-dir` that each `*.md` file in the directory declares the changed files it governs with a frontmatter `covers:` list of repo-relative globs.

- [ ] **Step 4: Run tests to verify they pass, and measure**

Run: `node --test tests/policy-schema.test.js tests/policy-key-naming.test.js tests/policy-schema-metadata.test.js tests/resolve-policy-control-mode.test.js tests/timing-nested-parent-roster.test.js`
Expected: PASS
Run: `wc -c plugin/skills/_shared/policy-schema.md`
Expected: under 52500; record the number and its headroom in the commit body.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/policy-schema.js plugin/skills/_shared/policy-schema.md plugin/skills/_shared/policy-schema-design-decisions.md plugin/skills/_shared/policy-schema-code-health-focus.md tests/policy-schema.test.js
git commit -m "Register design-decisions-dir and design-decision-remedy — policyOnly string keys; code-health rows move to a sibling for rail headroom"
```

---

### Task 2: The decisions-layer resolver module, with the Read tool's per-line cap as a named constant

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/skill-audit/budgets.js` (add `READ_LINE_CHAR_CAP`)
- Modify: `tests/bin-lib/skill-audit/budgets.test.js` (pin it)
- Create: `plugin/bin/lib/design-decisions/index.js`
- Create: `tests/bin-lib/design-decisions/index.test.js`
- Create: `perf/design-decisions-linearity.test.js`

Waived tests/design-decisions.test.js: the spec's suggested name; replaced by `tests/bin-lib/design-decisions/index.test.js` (this task) and `cli.test.js` (Task 3), the house layout for a `plugin/bin/lib/` module (`tests/bin-lib/design-detect/` is the sibling precedent).

**Interfaces:**
- Consumes: `RAIL_BYTES`, `READ_LINE_CAP`, `READ_TOKEN_CAP`, `BYTES_PER_TOKEN` (`budgets.js`); `fencedLineMask(lines)` (`plugin/bin/lib/markdown-blocks.js`); `splitFrontmatterFence(content)` (`plugin/bin/lib/health-core/frontmatter-list.js`); `globToRegExp(glob)` (`plugin/bin/lib/issues/blast-radius.js`); `resolveLeaf`, `lstatType`, `canonicalRealpath`, `isAncestorOrSelf` (`plugin/bin/lib/path-guard`); `relativeDisplayId` (`plugin/bin/lib/shared-primitives.js`).
- Produces (all exported from `plugin/bin/lib/design-decisions/index.js`):
  - `FULL_READ_MAX_BYTES` (`= RAIL_BYTES`), `DESIGN_MD_CANDIDATES = ['DESIGN.md', 'docs/design/DESIGN.md', 'docs/DESIGN.md']`, `SIDECAR_REL = '.impeccable/design.json'`
  - `parseCovers(content) -> { status: 'ok', globs: string[] } | { status: 'missing', reason: string } | { status: 'unparseable', reason: string }`
  - `measure(text, bytes) -> { bytes, lines, longestLine, delivery: 'full' | 'excerpts' }`
  - `excerptOf(text, changedRel: string[]) -> { frontmatter: [start, end] | null, sections: [{ heading, start, end, matchedBy: string[] }], outline: [{ level, heading, start, end }], longLines: number[] }` (1-based inclusive line numbers)
  - `resolveDecisionsLayer({ root, changedFiles, decisionsDir }, { fsImpl } = {}) -> Layer`, where `Layer = { decisionsDir: { value, status: 'unset'|'ok'|'missing'|'not-a-directory'|'outside-root'|'unreadable', reason?, scanned }, parts: Part[], uncovered: [{ rel, reason }], unreadable: [{ role, rel, path, reason }], changedOutsideRoot: string[], totals: { files, bytes } }` and `Part = { role: 'design'|'sidecar'|'scoped', path, rel, status: 'ok', bytes, lines, longestLine, delivery, excerpt? (only when delivery is excerpts), covers? and matched? (scoped only) }`

**Decisions this task fixes (the implementer writes the bodies):**
- Budget: `full` iff `bytes <= FULL_READ_MAX_BYTES && lines <= READ_LINE_CAP && longestLine <= READ_LINE_CHAR_CAP`. Comment above `FULL_READ_MAX_BYTES`: Read's 25,000-token cap × 2.1 B/token (budgets.js's calibration) is `RAIL_BYTES`; Read returns at most 2,000 lines per call and truncates any line past 2,000 characters, so a byte-only budget misses the long-line case #6749's reporter hit.
- Lines: CRLF-normalized text, `text === '' ? 0 : split('\n').length - (endsWith('\n') ? 1 : 0)` (`skill-audit/rail.js`'s `lineCount` rule). `longestLine` in JS string length after stripping `\r`. `bytes` is the raw buffer length.
- `DESIGN.md`: the first of `DESIGN_MD_CANDIDATES` that resolves (via `resolveLeaf`) to a regular file inside the root; the sidecar the same at `SIDECAR_REL`. A candidate that exists but cannot be read (`readFileSync` throws, or `resolveLeaf` reports `unreadable`/`dangling`) goes to `unreadable` with its role and error code — never "absent".
- Scoped dir: `decisionsDir` null or `''` → `status: 'unset'`. Else join to root; `resolveLeaf` `missing` → `missing`; `unreadable`/`dangling` → `unreadable`; resolved outside `canonicalRealpath(root)` → `outside-root`; not a directory → `not-a-directory`; `readdirSync` throwing → `unreadable` with its code. `scanned` counts the `*.md` entries read (non-recursive, sorted by name). A file that will not read → `unreadable`; `parseCovers` `missing`/`unparseable` → `uncovered` with its reason; `ok` with no glob matching any changed file → not listed (counted only in `scanned`).
- `parseCovers`: `splitFrontmatterFence(content)` null → `missing` ("no frontmatter"). No `^covers:` line → `missing` ("no covers: key"); two → `unparseable`. Inline form `covers: [a, "b", 'c']` (must close with `]`, entries comma-split, trimmed, one matched quote pair stripped); block form `covers:` then `- glob` lines until the first non-item line. Any other scalar (`covers: src/**`) → `unparseable` ("covers: is not a list"); an empty list or an empty entry → `unparseable`. It never returns "covers everything".
- Glob helper (the spec's "check `risk-path-globs.js` before writing one"): checked at plan time — `plugin/bin/lib/risk-path-globs.js` exports only `parseRiskPathGlobs` (a policy-block parser, no matcher); the matcher already shipped is `issues/blast-radius.js`'s `globToRegExp` (`*` within a segment, `**` across, trailing `/**` matching the parent and below; imported the same way by `verify/declaration.js` and `test-runs/path.js`). No new glob code. Frontmatter: `health-core/frontmatter-list.js`'s `parseFrontmatterListField` folds "no key" and "empty list" into one `[]` and reads no inline `[…]` form, so only its `splitFrontmatterFence` is reused, under the `covers:`-only reader below.
- Changed files: each entry trimmed of a trailing `\r`; a blank or whitespace-only entry is dropped before any other step (plan review, #6749: an empty entry's empty stem would otherwise match nearly every section) — a test passes the list `"a.svelte\n\n"` and asserts exactly one changed entry and no section matched by an empty stem; an absolute path is made root-relative; anything resolving outside the root goes to `changedOutsideRoot` and is not matched. Matching uses the POSIX repo-relative path against `globToRegExp(glob)`.
- Excerpt: frontmatter range from `splitFrontmatterFence` (lines 1..closing fence). Headings: ATX only (`/^ {0,3}(#{1,6})[ \t]+(\S.*)$/`, text trimmed with `String.prototype.trim`, never a trailing `[ \t]*$` group), on lines that are neither inside a fence (`fencedLineMask`) nor inside the frontmatter range. A section is a leaf range: its heading line to the line before the next heading of any level, or EOF. A section matches when its text contains a changed file's repo-relative path (case-sensitive substring) or its basename stem (basename minus its last extension, compared lowercased, with no `[A-Za-z0-9_]` character immediately before or after) — `indexOf` loops, no regex built from the stem. `longLines` lists every line over `READ_LINE_CHAR_CAP` inside the frontmatter range or a matched section, ascending.
- `rel` fields come from `relativeDisplayId(root, abs, pathImpl)` (POSIX separators); `path` fields stay native absolute (`path.join(root, rel)`).
- No `fs.existsSync`/`fs.realpathSync` anywhere (`tests/path-guard-conformance.test.js`).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/design-decisions/index.test.js` (fixtures in `scratchDir` from `tests/helpers/tmp-dir.js`) and add `assert.strictEqual(READ_LINE_CHAR_CAP, 2000)` to `tests/bin-lib/skill-audit/budgets.test.js`'s platform-caps test.

```js
test('AC1.1: decisionsDir unset → exactly DESIGN.md and the sidecar, both full', () => {
  // root with DESIGN.md (small) and .impeccable/design.json; decisionsDir: null
  // parts.map(p => p.role) deepEqual ['design','sidecar']; rel 'DESIGN.md' and '.impeccable/design.json';
  // decisionsDir.status 'unset'; uncovered [] ; unreadable []; totals.files 2, totals.bytes = sum of both
});
test('AC2.1/AC2.2/AC2.3: one matched scoped file, one uncovered, nothing else', () => {
  // docs/design/decisions/checkout.md with `covers: ["src/routes/checkout/**"]`, docs/design/decisions/loose.md with no covers:,
  // docs/design/decisions/account.md covering src/routes/account/**; changedFiles ['src/routes/checkout/+page.svelte']
  // scoped parts: exactly one, rel 'docs/design/decisions/checkout.md', matched ['src/routes/checkout/+page.svelte']
  // uncovered deepEqual [{ rel: 'docs/design/decisions/loose.md', reason: 'no covers: key' }]; decisionsDir.scanned 3
});
test('AC3.1: a 300 KB DESIGN.md is excerpts with frontmatter, every matching section and the full outline', () => {
  // frontmatter (lines 1-4), 60 sections of padding, one "## Checkout" section naming src/routes/checkout/+page.svelte,
  // one "### Buttons" section whose body says "checkout buttons" (stem match on 'checkout' via a changed file checkout.svelte)
  // assert delivery 'excerpts', excerpt.frontmatter [1,4], sections' headings exactly the matching ones, outline length = heading count
});
test('AC3.2: one 30 000-character line in a small file is excerpts and lists that line', () => {
  // line 7 is 'x'.repeat(30000) inside a matching section → longLines [7], delivery 'excerpts'
});
test('AC3.3: 2001 short lines under the byte budget are excerpts', () => {});
test('AC3.4/AC3.5: exactly the budget, 2000 lines and a 2000-character longest line is full', () => {
  // build: one 2000-char line + 1999 lines padded so Buffer.byteLength === FULL_READ_MAX_BYTES, trailing '\n' (2000 '\n');
  // assert the fixture's own measures first (bytes === FULL_READ_MAX_BYTES, lines === 2000, longest === 2000), then delivery 'full'
});
test('#6749: each budget condition alone flips full to excerpts', () => {
  // three +1 twins of the AC3.4 fixture: one byte over (same lines/longest), 2001 lines (bytes ≤ budget, longest ≤ 2000),
  // a 2001-char line (bytes ≤ budget, lines ≤ 2000) — each 'excerpts'; deleting any one condition turns exactly one twin green
});
test('AC4.1: an unreadable scoped file is reported apart from a file that matched nothing', () => {
  // A: decisions dir holding broken.md as a DIRECTORY (EISDIR on read) → unreadable [{ role:'scoped', rel:'docs/design/decisions/broken.md', reason: /EISDIR/ }]
  // B: same dir with broken.md a readable file whose covers matches nothing → unreadable [], parts has no scoped entry
  // assert notDeepStrictEqual(A.unreadable, B.unreadable) and A.parts deepEqual B.parts
});
test('#6749: an unreadable DESIGN.md is unreadable, never absent', () => {
  // fsImpl wrapper whose readFileSync throws EACCES for DESIGN.md → unreadable [{ role:'design', code-bearing reason }], no design part
});
test('frontmatter comment is not a heading', () => {});           // Review Focus 1
test('fenced heading is not a section', () => {});                // Review Focus 2
test('CRLF file measures as its LF text', () => {});              // Review Focus 3: lines, longestLine, frontmatter equal LF twin; bytes = raw
test('decisions dir statuses are distinct', () => {});            // Review Focus 5: unset, missing, not-a-directory (a file), outside-root ('../x'), ok
test('parseCovers: inline, block, scalar, empty, duplicate key, no frontmatter', () => {
  // ok ['a/**','b/*.svelte'] for inline and block; unparseable for 'covers: src/**', 'covers: []', 'covers: [a, ]', two covers: lines;
  // missing for no frontmatter and for frontmatter without covers:
});
```

Each test body asserts exact values (no `>=` bounds). Every guard named in the Decisions list has one test where only that guard decides the outcome; the plan's reviewer mutates each (delete the guard, watch exactly its test go red).

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/design-decisions/index.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/design-decisions'"

- [ ] **Step 3: Implement `budgets.js`'s `READ_LINE_CHAR_CAP = 2000` (comment: "Read truncates any line longer than 2,000 characters") and the module per the Decisions list**, then write `perf/design-decisions-linearity.test.js` with the house header (record #6749, not part of `npm test`, `Run with: npm run test:perf`) and three timed `resolveDecisionsLayer`/`excerptOf` cases, each asserting its verdict as well as a budget: a 2 MB single line of `#` followed by 1,000,000 spaces and `x` (heading regex); 200,000 lines of `# a` (outline growth); a 1 MB line of `'buttonsx'.repeat(131072)` with changed file `src/Buttons.svelte` (stem scan with no boundary hit → no matched section). Measure each once, set the budget at about 5× the measured time, and prove each case red by temporarily restoring a quadratic shape (a `[ \t]*$` trailing group; a regex built from the stem with a lookbehind) — note the measured pre-fix time in the header.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/design-decisions/index.test.js tests/bin-lib/skill-audit/budgets.test.js tests/skill-size-single-source.test.js tests/path-guard-conformance.test.js`
Expected: PASS
Run: `node --test perf/design-decisions-linearity.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/skill-audit/budgets.js tests/bin-lib/skill-audit/budgets.test.js plugin/bin/lib/design-decisions/index.js tests/bin-lib/design-decisions/index.test.js perf/design-decisions-linearity.test.js
git commit -m "Add the decisions-layer resolver — scoped covers: matching and full/excerpts delivery from the Read tool's limits"
```

---

### Task 3: The `design-decisions.js` CLI, its exit-code family entry, and the policyOnly rosters

**Role:** integration

**Files:**
- Create: `plugin/bin/design-decisions.js`
- Create: `tests/bin-lib/design-decisions/cli.test.js`
- Modify: `.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md` (Payload-1/Invocation-2 roster gains the CLI)
- Modify: `plugin/skills/_shared/policy-schema-coverage.md` (policyOnly bullet, line ~102)
- Modify: `docs/journeys/resolve-a-policy-key.md` (step 3 Red flags list of policyOnly flat keys, plus one dated provenance bullet)

**Interfaces:**
- Consumes: `resolveDecisionsLayer` (Task 2); `resolvePolicyConfig` from `plugin/bin/lib/policy-schema.js`; `resolveAgainst` from `plugin/bin/lib/health-core/io.js`.
- Produces: `node plugin/bin/design-decisions.js --root <dir> --changed-files <path>` printing one JSON line: `{ root, decisionsDir: { …Layer.decisionsDir, invalid: bool }, remedyRoute: { value: string|null, invalid: bool }, parts, uncovered, unreadable, changedOutsideRoot, totals }`. An invalid `design-decisions-dir` sets `decisionsDir.status: 'invalid'` and passes `null` to the resolver. Exports `run(argv, deps)`, `realDeps` (`stdout`, `stderr`, `cwd`, `env`, `homeDir`) and `USAGE` (the string `--help` prints; Task 4's prose test checks each flag of the documented call against it). Exit codes (Payload-1/Invocation-2, header comment citing `wrap-up-engine.js`'s family): 0 printed; 1 `--root` is not a directory, the `--changed-files` file cannot be read, or `policy.yml` exists but cannot be read; 2 malformed invocation (unknown flag, a value flag with no value, missing `--changed-files`). `--help`/`-h` prints the usage line and exits 0. `--root` defaults to `deps.cwd()`; both path flags resolve with `resolveAgainst(deps.cwd(), p)`.
- Policy read: one `resolvePolicyConfig({ git: () => root, readFile, keys: ['design-decisions-dir', 'design-decision-remedy'], cwd: root, env: deps.env, homeDir: deps.homeDir() })`, where `git: () => root` makes the given `--root` the policy root (`locatePolicyFile` still falls back to the main checkout from a linked worktree) and `readFile` returns `null` on `ENOENT` and throws otherwise (→ exit 1). Key the invalid flags on the reply's `invalid`, never on `source`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/design-decisions/cli.test.js` (in-process through `runCliSync` from `tests/helpers/run-cli.js`, `env: { HOME: <empty scratch home> }`)

```js
test('AC1.1: with design-decisions-dir unset the output names exactly DESIGN.md and the sidecar', () => {});
test('AC2.1/AC2.2/AC2.3: design-decisions-dir from policy.yml selects the checkout file and reports loose.md uncovered', () => {
  // .claude-tweaks/policy.yml `design-decisions-dir: docs/design/decisions`; fixture as Task 2's AC2 test
});
test('#6749: design-decision-remedy surfaces as remedyRoute, quotes stripped', () => {
  // `design-decision-remedy: "hand-edit per docs/design/README.md"` → remedyRoute { value: 'hand-edit per docs/design/README.md', invalid: false }
});
test('#6749: an invalid design-decisions-dir reports status invalid, not unset', () => {});
test('a changed path with a space is one entry', () => {});   // Review Focus 4
test('relative --root and --changed-files resolve against the injected cwd', () => {});
test('exit 1: unreadable --changed-files; exit 1: --root not a directory; exit 2: unknown flag, trailing --root, no --changed-files', () => {});
test('--help prints usage and exits 0', () => {});
test('spawnCli smoke: shebang, one JSON line on stdout, exit 0', () => {});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/design-decisions/cli.test.js`
Expected: FAIL with "Cannot find module" for `plugin/bin/design-decisions.js`

- [ ] **Step 3: Implement the CLI**, add `plugin/bin/design-decisions.js` to `cli-wrapper-contract.md`'s *Payload-1/Invocation-2* bullet beside `implementer-tier.js` (one clause: its payload failure is an unreadable `--changed-files` file or `policy.yml`), add `` `design-decisions-dir`, `design-decision-remedy` (#6749) `` to the policyOnly bullet in `policy-schema-coverage.md` and to `resolve-a-policy-key.md`'s step 3 Red flags list, and append a provenance bullet there: "Step 3 updated during build of #6749 (`design-decisions-dir`, `design-decision-remedy`) — both keys are `policyOnly`, so step 3's red flag lists them".

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/design-decisions/cli.test.js tests/bin-lib/cli-entry-conformance.test.js tests/bin-lib/exit-code-conformance.test.js tests/path-guard-conformance.test.js tests/bin-lib/driver/run.test.js`
Expected: PASS

- [ ] **Step 5: Real-input probe (right after the reader ships), with an independent count**

Write the one-line list `src/lib/components/Buttons.svelte` to a scratchpad file, then:
Run: `node plugin/bin/design-decisions.js --root "<real-consumer-root>" --changed-files <scratch-list>` — `<real-consumer-root>` is a real consumer project on this machine whose `DESIGN.md` the controller names at run time; its path and name are never written into the repo, a commit body, or the PR.
Expected: one `design` part, `rel: "DESIGN.md"`, `bytes: 23714`, `lines: 343`, `longestLine: 727`, `delivery: "full"` — the plan-time independent counts (`wc -c`, a JS line split, and `awk` max length on the same file).
Then build a scratchpad project whose `DESIGN.md` is that file concatenated 10 times (`cat` ×10), and run the CLI on it with the same list.
Expected: `delivery: "excerpts"`, `bytes: 237140`, `lines: 3430`, `excerpt.frontmatter: [1, 134]`, `excerpt.outline.length: 250` (plan-time `grep -c '^#\{1,6\} '` gives 25 headings per copy, 0 inside the frontmatter), `excerpt.sections.length: 60` (plan-time awk over leaf sections finds 6 per copy naming `buttons` as a whole word), `excerpt.longLines: []`. Reconcile any difference before moving on: a different number is a resolver defect or a wrong premise, and it is recorded in the commit body either way. These are scratch checks — commit nothing from them.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/design-decisions.js tests/bin-lib/design-decisions/cli.test.js .claude/skills/gh-api-module-pattern/cli-wrapper-contract.md plugin/skills/_shared/policy-schema-coverage.md docs/journeys/resolve-a-policy-key.md
git commit -m "Add design-decisions.js — one JSON description of the decisions layer for a changed-file list"
```

---

### Task 4: Scoped files join the Decisions class, and review Step 3.8 briefs critics with what they can read

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/skills/design-wrapper/decisions-layer.md`
- Modify: `plugin/skills/_shared/design-craft.md` (The two source classes table, The authority rule, Subagent Contract compliance)
- Modify: `plugin/skills/design-wrapper/modes/review.md` (Step 3.8 (d), (e) items 3-5, (f))
- Test: `tests/design-wrapper-review-surface-gate-prose.test.js`

**Interfaces:**
- Consumes: the CLI's JSON (Task 3) — `parts[].{role, path, rel, delivery, covers, matched, excerpt}`, `uncovered`, `unreadable`, `decisionsDir.status`, `remedyRoute`.
- Produces: `decisions-layer.md` sections `## Run the resolver`, `## Output`, `## Failure handling`, `## Critic brief` (Task 5 adds `## Remedy line`; Task 8's pre-build cites `## Run the resolver` and `## Failure handling`).

**Rail remedy (decided up front):** `review.md` is 46,702 B. The excerpt template, the output field list and the failure table go in the new sub-file — read only when Step 3.8 reaches (d), and by pre-build Step 4 — so `review.md` carries one resolver call, the per-part rule in item 3, the silence rule in item 4 and the path rule in (f): about +2,200 B, to ≈48,900 B. Measure after Step 3; if `review.md` is over 49,500 B, move (e) item 3's per-part wording into `decisions-layer.md`'s Critic brief, keeping in item 3 only the instructed-read sentence, the "never a bare read-first instruction" clause and the citation.

**Assertion inventory for `tests/design-wrapper-review-surface-gate-prose.test.js`** (verdict per existing assertion):
- (b) gate tests (lines 29-59): unchanged.
- item 1 "an unnamed, uninstructed path reaches nothing" (63-67): unchanged.
- item 3 (69-75): anchor `3. The decisions layer from (d) as an **instructed read**` retargeted to `3. The decisions layer from (d)`; the "Read these files first … when both are listed." regex kept with `\s+` for the line break (AC1 keeps the sentence); the `subagent_type: general-purpose` … `Read` tool unconditionally regex kept with `\s+`; the absence sentence kept.
- no verbatim inlining (77-80): unchanged.
- (d) (82-87): "Resolve both to their **absolute paths** when present" retired — (d) no longer resolves the two paths itself; retargeted to the resolver call line and "each with its **absolute path**"; "instructed read of those paths, never the file content itself" kept.
- design-craft compliance (91-97): "an unnamed, uninstructed path" kept; "A **named** path paired with an … explicit "read this file first" instruction is not that case" kept with `\s+`; "Step 3.8 (e) item 3's instructed read of the decisions layer is the one consumer that takes this exception" kept with `\s+`, plus a new pin for the ranged-read clause.
- pre-build/explore inline unconditionally (99-103): kept with `\s+`.
- 35 KB prompt tests (105-187): unchanged; they extract item 4-6 by the anchors `4. The two questions, verbatim:`, `5. The status-line protocol and the findings template — this literal block:`, `6. The read-only constraint, verbatim:`, which this task keeps.
- CRLF test: unchanged.

- [ ] **Step 1: Write the failing tests** (append to `tests/design-wrapper-review-surface-gate-prose.test.js`, using `missingFactsOf`/`assertEachPatternGoesRed` from `tests/helpers/conformance-asserts.js`; copy each literal from Step 3's replacement text)

```js
test('AC1.2: item 3 keeps the two-file instructed read for full parts', () => {
  // item3 slice ('3. The decisions layer from (d)' → '4. The two questions'): the "Read these files first, before judging — DESIGN.md,
  // then .impeccable/design.json when both are listed." sentence occurs exactly once, before the "An `excerpts` part" clause
});
test('AC5.1/AC5.2: an excerpts part is path + line ranges + outline + partial statement, never a bare read-first', () => {
  // item 3 facts: /An `excerpts` part is sent as its absolute path, the line ranges to read with Read's offset\/limit, its heading outline, the long-line instruction, and the statement that the excerpt is partial/,
  //               /never a bare read-first instruction/
  // decisions-layer.md's "## Critic brief" excerpt block facts: /PARTIAL/, /offset\/limit/, /Outline/, /2,000 characters/, /Grep the whole file/
  // and the block contains no "Read these files first"; assertEachPatternGoesRed over both fact lists
});
test('AC6.1/AC6.2/AC6.3/AC6.4/AC6.5: item 4 states the silence rule, the behaviour search and the Evidence requirement', () => {
  // item 4 facts (one per clause):
  //  /Silence is a `decisions` row only for a sub-topic that binds more than one surface/
  //  /a single-surface behaviour that the diff's code and tests already pin is not a `decisions` row/
  //  /search the decision files by the behaviour in plain words — what the element does, its size, colour, timing, motion — not only by class, selector or component name/
  //  /Grep the whole of any file sent as excerpts, not only its sent ranges/
  //  /`Evidence` citing the nearest line you found, or stating that a behaviour search found none/
  // assertEachPatternGoesRed proves each clause alone
});
test('#6749: item 5 example decisions row cites its nearest line and a behaviour search', () => {});
test('AC8.1: (f) drops and counts a decisions row naming an undelivered file', () => {
  // (f) slice: /A `decisions` row whose `Path` .* is not a decision file the brief delivered .* is \*\*dropped\*\* and counted in the same `dropped_rows`/s
});
test('#6749: (d) runs the resolver once on Step 2\'s files', () => {
  // the full call literal: node "${CLAUDE_PLUGIN_ROOT}/bin/design-decisions.js" --root "{repo}" --changed-files "{CHANGED_LIST}"
  // plus checkFlags: each --flag in that line appears in the CLI's USAGE (require the CLI, read its exported USAGE or run --help in-process)
});
test('#6749: design-craft.md admits scoped files, keeps DESIGN.md authoritative, and names the ranged read', () => {
  // class row: /`design-decisions-dir`/, /`covers:`/; authority rule (c): /A scoped file extends `DESIGN.md` for the surfaces its `covers:` globs match/,
  // /on a direct conflict `DESIGN.md` wins/, /reported `uncovered` — never silently applied, never silently dropped/;
  // compliance: /a ranged read: the named path, the line ranges to read, a heading outline and a statement that the excerpt is partial/
});
test('#6749: decisions-layer.md failure table covers every resolver outcome', () => {
  // rows for exit 1, exit 2, unparseable stdout, decisionsDir non-ok status, an unreadable part, an uncovered file
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/design-wrapper-review-surface-gate-prose.test.js`
Expected: FAIL after Step 1 — `ENOENT` on `decisions-layer.md` and the new item 3/4/(f) facts missing.

- [ ] **Step 3: Write the prose**

`decisions-layer.md` (≈4 KB; header line: read by design-wrapper `review` mode Step 3.8 (d)/(e) and `pre-build` mode Step 4):
- `## Run the resolver` — the session temp list (`node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" CHANGED_LIST=design-decisions-changed.txt`, written with the Write tool, one path per line — probed: prints `CHANGED_LIST="<session tmp dir>/design-decisions-changed.txt"`, exit 0) and the call `node "${CLAUDE_PLUGIN_ROOT}/bin/design-decisions.js" --root "{repo}" --changed-files "{CHANGED_LIST}"`.
- `## Output` — the field list from Task 3's Interfaces, and the budget sentence: a part is `full` only when the Read tool can take it whole — at most the byte budget (Read's 25,000-token cap at 2.1 B/token), at most 2,000 lines, no line over 2,000 characters.
- `## Failure handling` — table (call → failure → next move → log line):

| Call | Failure | Next move | Log |
|---|---|---|---|
| resolver | exit 2 | fall back: resolve `DESIGN.md` (three-path lookup) and the sidecar by hand and send the fallback brief below; a plugin defect, so also surface it once in the run's output | `SCANNED {time} — {step}: decisions resolver exit 2 ({stderr first line}) — two-file layer, size unknown. Reversibility: n/a.` |
| resolver | exit 1 or any other non-zero | same fallback | same line with the exit code |
| resolver | exit 0, stdout not one JSON object | same fallback, reason `unparseable resolver output` | same line |
| resolver | `decisionsDir.status` not `ok`/`unset` | proceed with `DESIGN.md` and the sidecar; no scoped file | `SCANNED … design-decisions-dir {status}: {reason}` |
| resolver | a part in `unreadable` | send its unreadable sentence; it joins `decisions_layer.unreadable` | `SCANNED … decision file {rel} unreadable: {reason}` |
| resolver | a file in `uncovered` | never sent; it joins `decisions_layer.uncovered` | none (the summary line names it) |

- `## Critic brief` — the per-part entries, literal:
  - two-file full layer (today's): the absolute paths, then "Read these files first, before judging — DESIGN.md, then .impeccable/design.json when both are listed."
  - full scoped part: `{path} — a scoped decision file; it speaks only for the changed files its covers: globs match: {covers} (matched here: {matched}). Read it after DESIGN.md and the sidecar; where it and DESIGN.md conflict, DESIGN.md wins.`
  - excerpts part, this block:

```
{path} — PARTIAL: this file is over the Read tool's single-read limit; what follows is an excerpt, not the whole file.
Read these line ranges with Read's offset/limit: {start}-{end} (frontmatter), {start}-{end} ({heading}), …
Outline (every heading with its lines): {heading} {start}-{end}; …
Lines over 2,000 characters, which Read truncates: {N}, … — read each whole with Bash: sed -n '{N}p' "{path}" | cut -c1-20000, then cut -c20001-40000, and so on.
Before claiming this file is silent on anything, Grep the whole file — the ranges above are not all of it.
```

  - unreadable part: `{path} exists but could not be read ({reason}) — make no claim that it is silent.`
  - fallback (resolver failed): the two-file instructed read plus `Their size is unknown: Grep a file whole before claiming it is silent on anything.`

`design-craft.md`:
- Decisions row, Members: append "plus — when policy key `design-decisions-dir` names a directory — the project's scoped decision files there, each declaring the changed files it governs in a frontmatter `covers:` list of repo-relative globs (resolved by `bin/design-decisions.js`; only design-wrapper `review` mode Step 3.8 and `pre-build` mode load them — `explore`, polish and visual-review's follow-up load `DESIGN.md` and the sidecar only)". Character: "… Never written by anything in this plugin — upstream Impeccable owns `DESIGN.md` and the sidecar, and the project owns its scoped files."
- Authority rule, a third refinement: "- **(c) Scoped files.** A scoped file extends `DESIGN.md` for the surfaces its `covers:` globs match; on a direct conflict `DESIGN.md` wins, mirroring (b). A file whose `covers:` is missing or does not parse is reported `uncovered` — never silently applied, never silently dropped."
- Compliance: replace "(`modes/review.md` Step 3.8 (e) item 3's instructed read of the decisions layer is the one consumer that takes this exception; #1863)" with "(`modes/review.md` Step 3.8 (e) item 3's instructed read of the decisions layer is the one consumer that takes this exception, #1863 — for a part over the Read tool's single-read limit that read is a ranged read: the named path, the line ranges to read, a heading outline and a statement that the excerpt is partial, per `skills/design-wrapper/decisions-layer.md`, #6749)", and "this contract adds no size handling of its own" becomes "this contract's writing-time assembly adds no size handling of its own".

`review.md`:
- (d), replacing lines 238-241: "**(d) Decisions layer.** Resolve it with one resolver call per `../decisions-layer.md` (Run the resolver, Output, Failure handling): write Step 2's resolved file list to the session temp list, then run `node "${CLAUDE_PLUGIN_ROOT}/bin/design-decisions.js" --root "{repo}" --changed-files "{CHANGED_LIST}"`. Its JSON names `DESIGN.md` (three-path lookup, as in (b)), the root sidecar `.impeccable/design.json`, and — when policy key `design-decisions-dir` names a directory — each scoped decision file whose `covers:` globs match a changed file, per `../../_shared/design-craft.md`'s **The two source classes** (its Decisions row), each with its **absolute path**, size and `delivery` (`full` or `excerpts`). (e) item 3 sends the critic an instructed read of those paths, never the file content itself." — then the existing terminal-track sentence, then: "When the resolver reports no `DESIGN.md`, no sidecar and no scoped part, note it: (e) sends the literal absence sentence instead, and Step 4's absence-nudge conditions read this result."
- (e) item 3, replacing lines 262-269: "3. The decisions layer from (d), never inlined — one entry per part, composed per `../decisions-layer.md`'s **Critic brief**. A `full` part is an **instructed read** of its absolute path: `DESIGN.md`, then `.impeccable/design.json` when both exist, paired with the explicit instruction "Read these files first, before judging — DESIGN.md, then .impeccable/design.json when both are listed.", then each matched scoped file with its `covers:` globs. An `excerpts` part is sent as its absolute path, the line ranges to read with Read's offset/limit, its heading outline, the long-line instruction, and the statement that the excerpt is partial — never a bare read-first instruction. Both are a named path with an explicit read instruction, not the unnamed, uninstructed path item 1's rationale guards against — and every critic dispatched here runs as `subagent_type: general-purpose` (below), which carries the `Read` tool unconditionally, so the instructed read always resolves. When absent, send the literal sentence instead: "No DESIGN.md or sidecar exists for this project — emit no `decisions` rows"."
- (e) item 4, the quoted questions become: "1. Conformance: for each file, where does the diff fall short of what the decision files decided, or of your craft principles where they are silent? Report as `Target: code`. 2. Pushback: where does a decision the decision files record fall below your principles, or where are they silent on a sub-topic this diff exercised? Silence is a `decisions` row only for a sub-topic that binds more than one surface — two or more routes, pages or components among the changed files or the decision files; a single-surface behaviour that the diff's code and tests already pin is not a `decisions` row. Before you claim silence, search the decision files by the behaviour in plain words — what the element does, its size, colour, timing, motion — not only by class, selector or component name, and Grep the whole of any file sent as excerpts, not only its sent ranges. Report as `Target: decisions`, with `Path:Line` naming the decision file whose scope fits the sub-topic, as the brief lists it — a scoped file whose `covers:` matches every surface the sub-topic binds, otherwise `DESIGN.md` (or `.impeccable/design.json` for a sidecar-held token) — and `Evidence` citing the nearest line you found, or stating that a behaviour search found none."
- (e) item 5's second example row becomes: `| medium | decisions | DESIGN.md:18 | Type scale records no small-text floor while this diff ships captions on the checkout and account pages | Nearest line DESIGN.md:18, a \`typography:\` block with no \`min\`; a behaviour search for "caption", "small text" and "12px" found no other |`
- (f), after the Target hygiene sentence: "A `decisions` row whose `Path` (before `:Line`) is not a decision file the brief delivered — a part (d) reported, by its repo-relative or absolute path — is **dropped** and counted in the same `dropped_rows`, so an uncovered, unread or invented file never reaches staging."

- [ ] **Step 4: Run tests to verify they pass, and measure**

Run: `node --test tests/design-wrapper-review-surface-gate-prose.test.js tests/design-craft-emil-resolution.test.js tests/design-wrapper-review-stage-writers.test.js tests/subagent-contract-clauses.test.js tests/timing-nested-parent-roster.test.js tests/bin-lib/skill-audit/budgets.test.js`
Expected: PASS
Run: `wc -c plugin/skills/design-wrapper/modes/review.md plugin/skills/design-wrapper/decisions-layer.md plugin/skills/_shared/design-craft.md`
Expected: each under 52500; `review.md` at or under 49500 (else apply the rail remedy above before committing).

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/design-wrapper/decisions-layer.md plugin/skills/_shared/design-craft.md plugin/skills/design-wrapper/modes/review.md tests/design-wrapper-review-surface-gate-prose.test.js
git commit -m "Brief craft critics with what they can read — scoped decision files, read-budget excerpts and a cross-surface silence rule"
```

---

### Task 5: The remedy names the right file and the project's route; review output reports the layer's size

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/skills/design-wrapper/decisions-layer.md` (new `## Remedy line`)
- Modify: `plugin/skills/design-wrapper/modes/review.md` (Step 4 craft-critic adapter and nudge, Step 5.5 body + remedy table, Output to caller)
- Modify: `plugin/skills/review/review-summary-template.md` (compact block, Design Quality section, Decisions table)
- Modify: `plugin/skills/review/code-mode-steps.md` (the `{result: "advisory", …}` wrapper-result row, line 352)
- Test: `tests/design-wrapper-review-stage-writers.test.js`

**Interfaces:**
- Consumes: the resolver JSON's `remedyRoute`, `parts[].role/rel`, `totals`, `uncovered`, `unreadable` (Task 3), via `decisions-layer.md` (Task 4).
- Produces: a `target: "decisions"` finding gains `"remedy": "<text>"` (the nudge's is `/claude-tweaks:design-wrapper explore`); the review return gains `decisions_layer: { files, bytes, delivery: "full" | "excerpts", excerpted: [rel], uncovered: [rel], unreadable?: [rel], unresolved?: "<reason>" }` — after a resolver failure the five fields still come from the hand-resolved two-file fallback (`files` = how many of `DESIGN.md`/sidecar the three-path lookup found, `bytes` = their summed size from one `wc -c`, `delivery: "full"` because the fallback sends each whole by instructed read, `excerpted: []`, `uncovered: []`) with `unresolved` beside them (Settled at planning, AC10 as written); omitted when Step 3.8 did not dispatch or (d) found no decisions layer. Return-shape widening check: `grep -rn "craft_critics\|decisions_staged\|craft-critic" tests` finds no object-literal pin of the finding or return shape (only `tests/design-wrapper-review-surface-gate-prose.test.js:50`'s omission sentence and `tests/review-polish-disposition-conformance.test.js`'s write-back scope), so nothing is defanged.

**Rail:** `review.md` is ≈48,900 B after Task 4; this task adds ≈1,200 B (Step 4 `remedy` clause, a one-row table change, the `decisions_layer` JSON line and paragraph). The composition rule lives in `decisions-layer.md`, not in `review.md`. `code-mode-steps.md` grows ≈200 B to ≈47,700 B.

- [ ] **Step 1: Write the failing tests** (append to `tests/design-wrapper-review-stage-writers.test.js`; read the two `review/` files and `decisions-layer.md` through `readText`)

```js
test('AC7.1: with design-decision-remedy unset the critic remedy names its file and the neutral default by role', () => {
  // decisions-layer.md "## Remedy line": /record it in \{file\} — \{route\}/,
  // the table rows: /`design` \(`DESIGN\.md`\) or `sidecar` \| `edit it by hand, or run \/impeccable:impeccable document`/ and /`scoped` \| `edit it by hand`/
  // composed literals asserted from the rule: 'Remedy: record it in DESIGN.md — edit it by hand, or run /impeccable:impeccable document'
});
test('AC7.2: a set design-decision-remedy replaces the route for every file', () => {
  // /`remedyRoute\.value` \(policy key `design-decision-remedy`\) when it is a non-empty string/
});
test('AC7.3: the wrapper nudge keeps its explore remedy', () => {
  // step55 table row: /\| `wrapper` \| `Remedy: \/claude-tweaks:design-wrapper explore`/ and Step 4's nudge JSON has "remedy": "/claude-tweaks:design-wrapper explore"
});
test('#6749: the critic row no longer names /impeccable:impeccable document unconditionally', () => {
  // step55 does not match /\| any critic \| `Remedy: \/impeccable:impeccable document`/ (frozen pre-change row as the go-red control)
});
test('AC10.1: decisions_layer is in the return with its five fields and omitted otherwise', () => {
  // Output JSON line contains "decisions_layer": { "files": …, "bytes": …, "delivery": …, "excerpted": […], "uncovered": [] }
  // paragraph: /`decisions_layer` is built from Step 3\.8 \(d\)'s resolver output and is \*\*omitted entirely\*\* when Step 3\.8 did not dispatch, or \(d\) found no decisions layer/
  // and the failure form keeps the five fields with "unresolved": "<reason>" beside them (AC10 as written, Settled at planning)
});
test('AC10.2: the review summary renders one Decisions layer line in both forms', () => {
  // summary template: /\*\*Decisions layer:\*\* \{bytes\} across \{files\} file\(s\) — critics received \{all of it \| excerpts of \{excerpted paths\}\}/ occurs in the compact block and in the Design Quality section
  // code-mode-steps row: /A `decisions_layer` field .* renders the section's one `Decisions layer:` line/
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/design-wrapper-review-stage-writers.test.js`
Expected: FAIL after Step 1 — no `## Remedy line`, no `decisions_layer`.

- [ ] **Step 3: Write the prose**

`decisions-layer.md` `## Remedy line`: "A critic `decisions` finding's remedy is `record it in {file} — {route}`; review mode Step 4 composes it into the finding's `remedy`, and Step 5.5 writes it as the staged item's `Remedy:` line. `{file}` is the finding's decision file, repo-relative, exactly as the resolver reported it (`rel`). `{route}` is the resolver's `remedyRoute.value` (policy key `design-decision-remedy`) when it is a non-empty string; otherwise the neutral default for `{file}`'s role:" then the two-row table (`design` (`DESIGN.md`) or `sidecar` → `edit it by hand, or run /impeccable:impeccable document`; `scoped` → `edit it by hand` — upstream's `document` verb cannot edit a scoped file), then "`remedyRoute.invalid: true` reads as unset and logs one `SCANNED` line naming it. The absence-nudge keeps `/claude-tweaks:design-wrapper explore`. No route makes the wrapper write a decision file."

`review.md`:
- Step 4 craft-critic bullet "**`target`** … a `decisions` row keeps `DESIGN.md` or the sidecar path as `file`" becomes "… a `decisions` row keeps its decision file's repo-relative path as `file` and gains `remedy`, composed per `../decisions-layer.md`'s **Remedy line**"; the nudge JSON gains `"remedy": "/claude-tweaks:design-wrapper explore"`.
- Step 5.5: the body's `Remedy:` line is the finding's `remedy`; the table's critic row becomes `| any critic | \`Remedy: record it in {file} — {route}\`, composed per \`../decisions-layer.md\`'s **Remedy line** |`; the closing paragraph says the remedy names a route for a **human**, this mode never runs it, and it writes no decision file — no `DESIGN.md`, no sidecar, no scoped file, nothing under `.impeccable/` — under every route, the policy one included.
- Output to caller: add the `"decisions_layer"` example line and the paragraph quoted in Step 1 (fields: `files`/`bytes` from `totals`; `delivery` `excerpts` when any delivered part was excerpted, else `full`; `excerpted`/`uncovered` repo-relative arrays, empty when none; `unreadable` only when non-empty; after a resolver failure the same five fields from the hand-resolved two-file fallback (`bytes` from one `wc -c` of the files found, `delivery: "full"`, empty arrays) plus `"unresolved": "<reason>"`; `/claude-tweaks:review` renders its one `Decisions layer:` line).

`review-summary-template.md`:
- Compact block, after the Status line: `{only when the design wrapper returned decisions_layer:} **Decisions layer:** {bytes} across {files} file(s) — critics received {all of it | excerpts of {excerpted paths}}{; uncovered (never sent): {paths}}{; unreadable: {paths}} — or, when `unresolved` is present, **Decisions layer:** {bytes} across {files} file(s), resolver unavailable ({reason}) — critics received an instructed read of DESIGN.md and the sidecar.` (`{bytes}` rendered with a `B` unit).
- Design Quality section: the same line above the trend line; the include rule reads "… with findings, or when it returned `decisions_layer`".
- Decisions table: File column `{the finding's decision file}`, Remedy column `{the finding's remedy, verbatim}`; the intro sentence "the wrapper never edits DESIGN.md" becomes "the wrapper never edits a decision file".

`code-mode-steps.md` row 352: append "A `decisions_layer` field (present when Step 3.8 dispatched and a decisions layer exists) renders the section's one `Decisions layer:` line, per `review-summary-template.md`."

- [ ] **Step 4: Run tests to verify they pass, and measure**

Run: `node --test tests/design-wrapper-review-stage-writers.test.js tests/design-wrapper-review-surface-gate-prose.test.js tests/review-polish-disposition-conformance.test.js tests/skill-load-gate-conformance.test.js`
Expected: PASS
Run: `wc -c plugin/skills/design-wrapper/modes/review.md plugin/skills/review/code-mode-steps.md plugin/skills/review/review-summary-template.md plugin/skills/design-wrapper/decisions-layer.md`
Expected: each under 52500; record `review.md`'s headroom in the commit body.

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/design-wrapper/decisions-layer.md plugin/skills/design-wrapper/modes/review.md plugin/skills/review/review-summary-template.md plugin/skills/review/code-mode-steps.md tests/design-wrapper-review-stage-writers.test.js
git commit -m "Route design-decision remedies to the right file and the project's route — and report the decisions layer's size"
```

---

### Task 6: "No record needed" is a console resolution

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/console/item-resolution.js`
- Modify: `plugin/bin/console-resolve.js` (USAGE line 188, the `--resolution` check at line 272, `setItem`'s log text, header comment line 17)
- Test: `tests/bin-lib/console/item-resolution.test.js`
- Test: `tests/bin-lib/console/cli.test.js`

**Interfaces:**
- Produces (exported from `item-resolution.js`): `DISMISSED_RESOLUTION = 'dismissed'`, `DISMISS_REWRITE_FROM = Object.freeze(['pending'])`, `DISMISS_ID_PREFIX = 'design-decision-'`; `REWRITE_TARGETS` gains `'dismissed'`. `rewriteItemResolution` refuses a `dismissed` rewrite for an id not starting `DISMISS_ID_PREFIX` with `{ status: 'refused', why: 'item {id} is not a design-decision-* item, not rewritable to dismissed (only a design-decision-* item)' }`, and otherwise checks `DISMISS_REWRITE_FROM` as the from-list. The reason is fixed (plan review, #6749): a `dismissed` rewrite whose `reason` is not exactly `no-record-needed` is refused with `{ status: 'refused', why: 'a dismissed rewrite takes only reason no-record-needed' }` (exported `DISMISS_REASON = 'no-record-needed'`), and a test passes `reason: 'other'` and asserts the refusal and an unchanged console.json. `REWRITE_FROM`, `REWRITE_ONLY_IN`, `CARRY_REWRITE_FROM` unchanged.
- `console-resolve.js --run <dir> --set-item <id> --resolution dismissed --reason no-record-needed`: exit 0 rewrote (stdout `console-resolve.js: {id} rewritten pending → dismissed in {path}`; `decisions.md` text `Console item {id} ({section}): dismissed by a human — {reason}`), exit 5 refused, exit 3 write failure — the existing `--set-item` codes. Control mode never carries a `dismissed` request (`carryable` stays keep-staged/pending/carried). The carried-without-control-mode message at line ~659 stays byte-identical (`tests/bin-lib/console/control-mode-cli.test.js:250` pins it).
- Behavioral claim and its mechanism: "a dismissed item is not residue" — `console/residue.js`'s `UNRESOLVED_RESOLUTIONS = new Set(['pending', 'keep-staged'])` (line 26) does not hold `dismissed`, and `readRunResidue` lists only those.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/console/item-resolution.test.js`:

```js
test('AC9.1: a pending design-decision-3.md rewrites to dismissed with reason no-record-needed', () => {
  // console with { id: 'design-decision-3.md', section: 'Pending review', resolution: 'pending', reason: 'design-decision-human-remedy' }
  // r.status 'rewrote', from 'pending'; stored item resolution 'dismissed', reason 'no-record-needed', rewrittenFrom 'pending', rewrittenAt AT
});
test('AC9.2: dismissed is refused for every other prefix, by the prefix guard alone', () => {
  // pending items 'polish-suggestion-1.md', 'visual-review-1.md', 'sdd-ruling-1.md', 'plan-citation-1.md', 'wrap-up-reference-1.md',
  // 'leftover-1.md', 'xdesign-decision-1.md', 'design-decision' → each refused with the prefix why; file byte-identical
});
test('#6749: a design-decision item that is not pending is refused by the from-check alone', () => {
  // { id:'design-decision-3.md', resolution:'apply' } → refused, why names "only pending → dismissed"
});
test('#6749: REWRITE_FROM and REWRITE_ONLY_IN are unchanged; REWRITE_TARGETS adds dismissed', () => {});
```

In `tests/bin-lib/console/cli.test.js` (fixtures `mainCheckoutWithRun`, `baseDeps`, `readConsole`, `readRunResidue` already in the file):

```js
test('AC9.1/AC9.2: --set-item dismisses a pending design-decision item and console-residue no longer lists it', async () => {
  // before: readRunResidue(fx.runDir).consoles[0].items lists design-decision-3.md (pending)
  // run --set-item design-decision-3.md --resolution dismissed --reason no-record-needed → 0
  // readConsole item resolution 'dismissed'; decisions.md line /Console item design-decision-3\.md \(Pending review\): dismissed by a human — no-record-needed\./
  // readRunResidue(fx.runDir).consoles deepEqual []
});
test('AC9.2: --set-item dismissed on another prefix exits 5 and writes nothing', async () => {});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/console/item-resolution.test.js tests/bin-lib/console/cli.test.js`
Expected: FAIL after Step 1 — `--resolution must be one of …` usage error and no `dismissed` rewrite.

- [ ] **Step 3: Implement** the three constants and the guard in `item-resolution.js` (comment: dismissed is scoped by id prefix, not section, so it is its own pair beside `REWRITE_ONLY_IN`; `REWRITE_FROM` stays byte-equal for the suites that pin it), USAGE's `--resolution keep-staged|pending|carried|dismissed`, line 272's message naming `dismissed`, the `dismissed by a human` log text branch in `setItem`, and the header comment.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/console/item-resolution.test.js tests/bin-lib/console/cli.test.js tests/bin-lib/console/control-mode-cli.test.js tests/bin-lib/console/residue-cli.test.js tests/console-failed-execution-residue-conformance.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/console/item-resolution.js plugin/bin/console-resolve.js tests/bin-lib/console/item-resolution.test.js tests/bin-lib/console/cli.test.js
git commit -m "Let a human settle a design-decision item as dismissed — no-record-needed, design-decision-* only"
```

---

### Task 7: The console prose offers "no record needed" and states the new remedy — old items still render

**Role:** integration

**Files:**
- Modify: `plugin/skills/wrap-up/review-console-appendix.md` (the `design-decision-*` bullet, line 87; the `dismissed` bullet, line 197)
- Modify: `plugin/skills/wrap-up/review-console-interactive.md` (a `design-decision-*` rows paragraph beside the `sdd-ruling-*` and Reference repairs paragraphs)
- Modify: `plugin/bin/lib/console/resolve.js` (the comment above the `design-decision-` row only)
- Test: `tests/bin-lib/console/resolve.test.js`

**Interfaces:**
- Consumes: the `--set-item … --resolution dismissed --reason no-record-needed` shape (Task 6).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/console/resolve.test.js`

```js
test('#6749 expand-contract: an old-remedy and a new-remedy design-decision item both resolve pending with the human-remedy reason', () => {
  // one fixture run dir: design-decision-1.md body 'Remedy: /impeccable:impeccable document', design-decision-2.md body
  // 'Remedy: record it in DESIGN.md — edit it by hand, or run /impeccable:impeccable document'; resolveAll console-auto
  // both items: resolution 'pending', reason 'design-decision-human-remedy'
});
test('#6749: the appendix states the new remedy, the dismissal command, and drops the hand-edit ban', () => {
  // APPENDIX collapsed: includes 'pending — design-decision-human-remedy' (kept, line 2425's pin);
  // includes "--set-item '{name}' --resolution dismissed --reason no-record-needed"; includes 'record it in';
  // does not include 'never editing `DESIGN.md` by hand' (frozen pre-change bullet as the go-red control);
  // the dismissed bullet names a design-decision-* item settled no-record-needed
});
test('#6749: the interactive console offers no-record for a design-decision row', () => {
  // review-console-interactive.md: /`design-decision-\*` rows \(Pending review, #6749\)/ and /`no-record \{#\}`/ and /no-record-needed/
});
```

Update the #4038 fixture body at line 2409 to the new remedy text; its assertions stay as they are.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/console/resolve.test.js`
Expected: FAIL after Step 1 — the appendix still carries the hand-edit ban and no dismissal command.

- [ ] **Step 3: Write the prose**

Appendix line 87 bullet becomes: "A `design-decision-*` item never resolves `apply`: it carries no diff, so it stays `pending — design-decision-human-remedy` for a human to act on its `Remedy:` line — record the decision in the file it names by the route it states (`/claude-tweaks:design-wrapper explore` for the nudge); the plugin writes no decision file. A human who decides no record is needed settles it `dismissed`, reason `no-record-needed`: on an auto-resolved console, `node "${CLAUDE_PLUGIN_ROOT}/bin/console-resolve.js" --run "{item-run-dir}" --set-item '{name}' --resolution dismissed --reason no-record-needed` (exit 5: refused — not a pending `design-decision-*` item); interactively, the `no-record {#}` verb. A dismissed item is not residue." The `dismissed` bullet (line 197) gains: "… as does a `design-decision-*` item a human settled `no-record-needed`."

Interactive paragraph: "**`design-decision-*` rows (Pending review, #6749):** besides `skip {#}`, a design-decision row takes `no-record {#}` — the human's "no record needed": record the item's stored resolution as `dismissed`, reason `no-record-needed` (Task 6's contract), through the write path the interactive console already uses to persist a human's per-item choice — the implementer reads `review-console-interactive.md`'s override and finish procedure and names that path in the prose; on an `auto-resolve` console.json it is Task 6's `console-resolve.js --set-item {name} --resolution dismissed --reason no-record-needed` — then delete its staged file as `On override` step 2's skip does, and log the human's decision through `log-decision.js --run "{item-run-dir}" --text-file` with `--step 'Review Console'` under the status `_shared/auto-decision-log.md`'s Status semantics gives a human-chosen console resolution (never `AUTO`, which would claim the pipeline decided), its text `{staged file name} dismissed by a human — no-record-needed`. A prose test pins that the verb records `dismissed`/`no-record-needed`, not only a deletion (plan review, #6749). `modify {#}` on such a row is refused with a one-line notice (`` #{#} is a design decision — record it per its Remedy: line, or reply `no-record {#}` ``), since it carries no patch."

`resolve.js` comment above the row: "design-decision- (#4038): design-wrapper/modes/review.md Step 5.5 stages it with no diff and a `Remedy:` naming the decision file and the project's route for a human (the plugin writes no decision file), so there is nothing to apply — it resolves pending; a human may settle it `dismissed` (#6749, `item-resolution.js`)." The row itself is byte-identical.

Proof(public-contract): `resolve.js`'s `[/^design-decision-/, SECTIONS.PENDING, 'design-decision-human-remedy']` row is byte-identical (only the comment above it changes), and this task's expand-contract test stages an old-remedy item (`Remedy: /impeccable:impeccable document`) beside a new-remedy item in one run dir and asserts both resolve `pending` with reason `design-decision-human-remedy`; Task 6 only adds a `dismissed` target beside an unchanged `REWRITE_FROM`/`REWRITE_ONLY_IN` (pinned deepEqual in `tests/bin-lib/console/item-resolution.test.js`), and `UNRESOLVED_RESOLUTIONS` stays exactly `pending`/`keep-staged`, so a previous-release console reading a new run's staged files renders them exactly as before.

- [ ] **Step 4: Run tests to verify they pass, and measure**

Run: `node --test tests/bin-lib/console/resolve.test.js tests/control-mode-console-prose.test.js tests/console-shadow-dup-outcomes-conformance.test.js tests/proposal-bundling-conformance.test.js`
Expected: PASS
Run: `wc -c plugin/skills/wrap-up/review-console-appendix.md plugin/skills/wrap-up/review-console-interactive.md`
Expected: each under 52500.

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/wrap-up/review-console-appendix.md plugin/skills/wrap-up/review-console-interactive.md plugin/bin/lib/console/resolve.js tests/bin-lib/console/resolve.test.js
git commit -m "Offer 'no record needed' at the Review Console and state the routed remedy — old design-decision items still resolve pending"
```

---

### Task 8: Pre-build loads matched scoped files; the skill graph and structure doc name the resolver

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/skills/design-wrapper/modes/pre-build.md` (When this runs, Step 3's terminal note, Step 4 new bullet)
- Modify: `plugin/skills/build/design-prebuild.md` (line 56's `loaded` sentence)
- Modify: `docs/skill-graph.md` (design-wrapper section: one new resolver row; the `_shared/design-craft.md` pre-build row, line 282)
- Modify: `docs/plugin-structure.md` (design-wrapper sub-file row line 243; `_shared` row's design-craft clause line 270; a commands line after `design-detect.js`, line 474; the `--set-item` line 312)
- Create: `tests/design-wrapper-prebuild-scoped-decisions.test.js`

**Interfaces:**
- Consumes: the CLI (Task 3), `decisions-layer.md`'s Run the resolver and Failure handling (Task 4), the `dismissed` set-item shape (Task 6).

- [ ] **Step 1: Write the failing tests** in `tests/design-wrapper-prebuild-scoped-decisions.test.js` (`readText`, `missingFactsOf`, `assertEachPatternGoesRed`; `tests/helpers/plugin-structure-entry.js` for wrapped entries)

```js
test('AC11.1: pre-build runs the resolver on Key Files and loads each matched scoped part', () => {
  // Step 4 facts: /`### Key Files`/, the call literal node "${CLAUDE_PLUGIN_ROOT}/bin/design-decisions.js" --root "{repo}" --changed-files "{KEY_FILES_LIST}",
  // /`role: "scoped"` joins `loaded`/, /`context_size` stays the volume control/
});
test('AC11.1: no Key Files loads no scoped file and writes one missed note', () => {
  // /scoped decision files not loaded — the record names no Key Files/
});
test('#6749: uncovered, unreadable and a resolver failure each become a missed note', () => {});
test('#6749: build/design-prebuild.md says loaded carries matched scoped decision files', () => {});
test('#6749: skill-graph names the resolver edges from review and pre-build', () => {
  // design-wrapper section (slice '## design-wrapper' → '## dispatch') has a row starting '| `bin/design-decisions.js`' naming 'Step 3.8 (d)' and 'pre-build'
});
test('#6749: plugin-structure lists the CLI, the sub-file and the dismissed set-item shape', () => {
  // commandWithContinuations for 'node plugin/bin/design-decisions.js'; rowWithContinuations for '| design-wrapper |' includes 'decisions-layer.md';
  // the set-item command line includes 'keep-staged|pending|carried|dismissed'
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/design-wrapper-prebuild-scoped-decisions.test.js`
Expected: FAIL with the Step 4 facts and the skill-graph row missing.

- [ ] **Step 3: Write the prose**

`pre-build.md` Step 4, after the Sidecar bullet: "- **Scoped decision files:** write the spec's `### Key Files` paths (repo-relative, one per line) to a session temp list (`node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" KEY_FILES_LIST=design-decisions-key-files.txt`, written with the Write tool, as `../decisions-layer.md`'s Run the resolver describes) and run `node "${CLAUDE_PLUGIN_ROOT}/bin/design-decisions.js" --root "{repo}" --changed-files "{KEY_FILES_LIST}"`. Each `parts` entry with `role: "scoped"` joins `loaded` whole, whatever its `delivery` — `context_size` stays the volume control. Each `uncovered` or `unreadable` entry adds one `missed` note naming the file and its reason. With no Key Files, load no scoped file; run the resolver on an empty list, and add one `missed` note whenever the record names no Key Files, whatever `decisionsDir.status` says (unset included): `scoped decision files not loaded — the record names no Key Files` (AC11 as written; Settled at planning, #6749). A resolver failure loads no scoped file and adds one `missed` note naming the exit, per `../decisions-layer.md`'s Failure handling." "When this runs" lists "matched scoped decision files" in the project design context; the terminal-track sentence adds "or scoped file".

`design-prebuild.md` line 56: "… and the `.impeccable/design.json` sidecar and any matched scoped decision files from the wrapper's project-design-context step (the decisions layer). …"

`skill-graph.md`, design-wrapper section, after the `bin/resolve-policy.js` row: "| `bin/design-decisions.js` (`bin/lib/design-decisions/`) | `review` mode Step 3.8 (d) runs it once on Step 2's resolved files and composes each craft critic's decisions brief from its JSON (`decisions-layer.md`: a `full` part as an instructed read, an `excerpts` part as line ranges plus outline plus the partial-excerpt statement), and Steps 4 and 5.5 take the remedy route from its `remedyRoute`; `pre-build` mode Step 4 runs it on the record's Key Files and loads the matched scoped decision files. It reads `design-decisions-dir` and `design-decision-remedy` from policy itself. |". The `_shared/design-craft.md` pre-build row gains "and loads the matched scoped decision files the resolver reports".

`plugin-structure.md`: design-wrapper row adds `decisions-layer.md` to the file list and a clause "the decisions-layer resolver brief — resolver call, output, failure handling, critic brief and remedy line (`decisions-layer.md`), read by `review` mode Step 3.8 (d) and `pre-build` mode Step 4"; the `_shared` row's design-craft clause reads "decisions (`DESIGN.md` + `.impeccable/design.json` sidecar + any scoped decision files `design-decisions-dir` names)"; new commands line after `design-detect.js`: `node plugin/bin/design-decisions.js --root <dir> --changed-files <file>   # The design-wrapper decisions layer for a changed-file list (#6749) — DESIGN.md, the sidecar and the scoped decision files whose covers: globs match, each with bytes/lines and a full|excerpts delivery from the Read tool's limits, plus uncovered and unreadable files and the remedy route; logic in bin/lib/design-decisions/; exit 0 printed, 1 unreadable --changed-files/policy.yml or --root not a directory, 2 malformed`; the `--set-item` line reads `--resolution keep-staged|pending|carried|dismissed` and adds "or a `design-decision-*` item `pending` → `dismissed` (`no-record-needed`, #6749)".

- [ ] **Step 4: Run tests to verify they pass, and measure**

Run: `node --test tests/design-wrapper-prebuild-scoped-decisions.test.js tests/design-wrapper-prebuild-reference-selection.test.js tests/terminal-track.test.js tests/skill-catalog-completeness.test.js tests/skill-conventions.test.js`
Expected: PASS
Run: `wc -c plugin/skills/design-wrapper/modes/pre-build.md plugin/skills/build/design-prebuild.md`
Expected: each under 52500.

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/design-wrapper/modes/pre-build.md plugin/skills/build/design-prebuild.md docs/skill-graph.md docs/plugin-structure.md tests/design-wrapper-prebuild-scoped-decisions.test.js
git commit -m "Load matched scoped decision files at pre-build — and record the resolver's edges and CLI"
```

---

### Task 9: Journeys and the getting-started craft layer describe the scoped layer, the silence rule, the routed remedy and "no record needed"

**Role:** integration

**Files:**
- Modify: `docs/journeys/route-design-critique-findings.md` (frontmatter `files:`, Goal, step 1 and step 3, a provenance line)
- Modify: `docs/journeys/review-what-an-unattended-console-left-open-3370.md` (step 1 Should understand: the pending list)
- Modify: `docs/getting-started.md` (line 101, the Craft layer paragraph)
- Create: `tests/design-decisions-docs-conformance.test.js`
- Modify: `.claude-tweaks/verify-scope.json` (append the new test to `checks.tests.journeys`, since it reads `docs/journeys/`)

**Interfaces:**
- Consumes: Tasks 3-7's names, verbatim.

- [ ] **Step 1: Write the failing test** `tests/design-decisions-docs-conformance.test.js`

```js
test('#6749: the critique-findings journey describes the scoped layer, the silence rule, the routed remedy and no-record-needed', () => {
  // facts: /`design-decisions-dir`/, /binds more than one surface/, /record it in \{file\} — \{route\}/, /no-record-needed/,
  // frontmatter files: includes plugin/skills/design-wrapper/decisions-layer.md and plugin/bin/design-decisions.js
});
test('#6749: the residue journey lists a design-decision item and its dismissal', () => {
  // /`design-decision-human-remedy`/ and /`dismissed`.*`no-record-needed`/s inside step 1's Should understand line;
  // and the line still satisfies the existing assertRefusalJourney facts (no 'a shadow-dup copy')
});
test('#6749: getting-started names scoped decision files in the decisions class', () => {});
test('#6749: verify-scope lists this suite among the journey readers', () => {
  // JSON.parse(.claude-tweaks/verify-scope.json).checks.tests.journeys includes 'tests/design-decisions-docs-conformance.test.js'
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/design-decisions-docs-conformance.test.js`
Expected: FAIL with the journey facts missing.

- [ ] **Step 3: Write the docs**

Route journey: `files:` gains the decisions-layer sub-file and the resolver CLI (the paths Tasks 3 and 4 created); Goal says `decisions` findings reach a human "with a remedy that names the decision file and the project's route"; step 1 adds that Step 3.8 (d) runs the resolver and that critics receive a `full` part whole and an over-budget part as line ranges, an outline and a partial-excerpt statement; step 3's Action reads the `Remedy:` line as `record it in {file} — {route}` (the route from `design-decision-remedy`, else the neutral default) and adds "or settle it as no record needed (`no-record {#}` at the console, `--set-item … --resolution dismissed --reason no-record-needed` on an auto-resolved one)"; Should understand adds that silence is a `decisions` finding only when the sub-topic binds more than one surface; Red flags add a `decisions` row naming a file the brief did not deliver, and any decision file modified by the pipeline; a provenance line "Updated during build of #6749".

Residue journey: append to step 1's pending parenthetical, after the reference-repair clause: "; or a `design-decision-*` item — `design-decision-human-remedy` — which a human settles `dismissed` with reason `no-record-needed` through `console-resolve.js --set-item`, #6749".

`getting-started.md` line 101: "project **decisions** (`DESIGN.md`, Impeccable's `.impeccable/design.json` sidecar, and any scoped decision files a project names with `design-decisions-dir`, each covering the paths its `covers:` globs list)".

`verify-scope.json`: append ` tests/design-decisions-docs-conformance.test.js` to the `checks.tests.journeys` command string (edit with the Edit tool; keep the JSON valid).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/design-decisions-docs-conformance.test.js tests/console-shadow-dup-outcomes-conformance.test.js tests/verify-scope-declaration.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add docs/journeys/route-design-critique-findings.md docs/journeys/review-what-an-unattended-console-left-open-3370.md docs/getting-started.md tests/design-decisions-docs-conformance.test.js .claude-tweaks/verify-scope.json
git commit -m "Describe the scoped decisions layer, the silence rule, the routed remedy and no-record-needed in the journeys"
```

---

## Acceptance-criterion coverage

| AC clause | Task, test |
|---|---|
| AC1.1 | Task 2 `AC1.1: decisionsDir unset …`; Task 3 `AC1.1: with design-decisions-dir unset …` |
| AC1.2 | Task 4 `AC1.2: item 3 keeps the two-file instructed read …` |
| AC2.1-AC2.3 | Task 2 and Task 3 `AC2.1/AC2.2/AC2.3` tests |
| AC3.1-AC3.5 | Task 2 `AC3.1` … `AC3.4/AC3.5` tests plus the per-condition twins |
| AC4.1 | Task 2 `AC4.1: an unreadable scoped file …` |
| AC5.1-AC5.2 | Task 4 `AC5.1/AC5.2` |
| AC6.1-AC6.5 | Task 4 `AC6.1/AC6.2/AC6.3/AC6.4/AC6.5` |
| AC7.1-AC7.3 | Task 5 `AC7.1`, `AC7.2`, `AC7.3` |
| AC8.1 | Task 4 `AC8.1` |
| AC9.1-AC9.2 | Task 6 `AC9.1`, `AC9.2`, `AC9.1/AC9.2`; Task 7 adds the console prose for the offer |
| AC10.1-AC10.2 | Task 5 `AC10.1`, `AC10.2` |
| AC11.1 | Task 8 both `AC11.1` tests |
| AC12.1 | Task 1 `AC12.1` tests; Task 1 Step 4 runs the policy-schema conformance suites |

Waived AC13.1: PR CI on the final head is read from the PR's own checks at the run's merge gate, and the PR body's `Closes #6749`, `Closes #6397` and `Closes #5895` lines are written when the run composes the PR — both outside any plan task (a local `--full` run is never the verdict here).

Waived plugin/bin/lib/markdown-blocks.js: read only — Task 2 imports `fencedLineMask` from it; the file is unchanged.
