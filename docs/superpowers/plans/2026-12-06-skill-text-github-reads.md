# Skill text uses the read path for named states — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every skill step that reads an issue, a pull request or a pull request's checks names the read path (`gh-read.js`, `pr-checks.js --pr`) instead of a typed `gh` call, and a committed inventory plus a conformance test hold every occurrence to one decided outcome.

**Architecture:** One shared test helper (`tests/helpers/github-read-inventory.js`) finds occurrences, parses the inventory and returns violations; the conformance test proves it on synthetic inputs and runs it over the live corpus. Five group tasks classify, swap and inventory the 91 files that type a read today (213 occurrence lines at plan time, 29 in the five merge-path files). A last task writes the authoring rule.

**Tech Stack:** Markdown skill prose, `node --test` (built-in), no new dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-06T223924-spec-6728/work/6728-spec.md` (record #6728)

## Global Constraints

- Occurrence pattern (one regex, owned by the helper): `gh` followed by optional `-R`/`--repo` and its value, then `issue view`, `pr view` or `pr checks`; a line ending in `\` is joined with the next and is **one** occurrence keyed by its first line. Swept roots: `plugin/skills`, `plugin/agents`, `plugin/workflows` (every file).
- Inventory: `docs/reference/github-read-text-inventory.md`, one table row per occurrence line: `| {file} | {line text, trimmed} | {occurrence} | {outcome} |`. `{occurrence}` is the count of lines in that file with the identical trimmed text, up to and including this one (1 for the first). `|` inside a cell is written `\|`. Outcome: `swapped`, `swapped, fresh` or `kept: {reason}`.
- Closed reasons (exactly five): `merge step` (only, and always, in the five merge-path files), `unserved`, `no gh` (`plugin/skills/_shared/github-write-transport.md`, `plugin/skills/dispatch/mcp-transport.md`), `names, does not run`, `watch`. Failure message for any other reason must contain: add a reason to `github-read-text-inventory.md`'s closed list.
- Five merge-path files — **no line of these is changed**: `plugin/skills/_shared/pr-first-merge.md`, `plugin/skills/_shared/pr-first-merge-appendix.md`, `plugin/skills/dispatch/close-out.md`, `plugin/skills/dispatch/close-out-update.md`, `plugin/skills/dispatch/settle-and-merge.md`.
- `SERVED_FIELDS` (verified at build, decisions.md Spec Step 3): issue `number,title,body,state,stateReason,labels,url,createdAt,closedAt,updatedAt`; pr `state,mergeStateStatus,mergeable,headRefOid,baseRefName,createdAt,isDraft`. The test imports it from `plugin/bin/gh-read.js` (`module.exports = { run, realDeps, parseArgs, SERVED_FIELDS }`, main guarded) — never a retyped list.
- **Classification rules** (a line, not a call, is the unit; a line that still types one of the three commands is a `kept` row):
  - in a merge-path file → `kept: merge step`;
  - in the two MCP-route files → `kept: no gh`;
  - prose that names the command without telling the session to run it (describes another step, an error message, a quoted output signature) → `kept: names, does not run`;
  - a watch command (`gh pr checks --watch`) → `kept: watch`;
  - a field outside `SERVED_FIELDS` (comments, reviews, files, commits, `statusCheckRollup`, …), a bare call with no `--json` (its default view prints comments), a filter that is more than one field, `gh pr checks --required` → `kept: unserved`; a call mixing served and unserved fields is kept whole;
  - a call with no number argument (`gh issue view --json labels`) whose fields are served takes the record number the step already names, written in as `{n}`; where the step names no record, the line is `kept: unserved`;
  - a `gh pr checks` call carrying `--repo`/`-R` → `kept: unserved` (`pr-checks.js` has no `--repo`; Planning Decisions);
  - otherwise swap → `swapped`, or `swapped, fresh` when inside the same numbered step or fenced block the text first writes to that same issue/PR (edit, label change, comment, push) and then reads it. `swapped, fresh` applies to `gh-read.js` lines only: a `pr-checks.js` read after a write is `swapped` (`pr-checks.js` has no `--fresh`; Planning Decisions).
- **Swap rules:** `gh issue view {n} --json {fields}` → `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue {n} --json {fields}`; `gh pr view {n} --json {fields}` → `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" pr {n} --json {fields}`; a `--repo`/`-R` value is carried over as `--repo`; a one-field filter becomes `--raw` (`--json body -q .body` → `--raw body`, `--json headRefOid -q .headRefOid` → `--raw headRefOid`, `--json labels -q '.labels[].name'` → `--raw labels`); no swapped line gains a `jq` or `node -e` step and no `gh-read.js` line carries `-q`/`--jq`; `swapped, fresh` appends `--fresh`. `gh pr checks {n}` → `node "${CLAUDE_PLUGIN_ROOT}/bin/pr-checks.js" --pr {n}`, and the step's text is rewritten by the spec's table: it names `green`, `red` (failing checks in `failing`), `inherited-red` where it read base failures, `pending`, `no-ci`, and `read-failed`/`gh-absent` for a failed read — each mapped to what the step already did for that outcome. A subagent prompt that tells the agent to run one of the commands is swapped the same way, with the plugin root written out as the dispatching skill already writes it for its other commands.
- Edit in place: change only the command text on a swapped line (and, for `pr checks`, that step's outcome wording). Don't reformat adjacent prose. **One exception (Planning Decisions, Reading B):** a swapped scripted read whose existing failure branch (`|| …`, or `2>/dev/null` on the call) would also catch exit 4 drops `2>/dev/null` on that call and gains an exit-4 branch ahead of the existing fallback — e.g. `STATE=$(node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue "$DEP" --raw state) || { RC=$?; [ "$RC" -eq 4 ] && exit 4; STATE=OPEN; …existing… }` — so a refused read stops with its stderr visible while exit 1 keeps the existing fallback. Known lines at plan time: `plugin/skills/dispatch/queue-pull-script.md:167`, `plugin/skills/backlog/refine-mode.md:399`; check every swapped line with a `||` or `2>/dev/null` for the same shape.
- Rail: `RAIL_BYTES` = 52,500 B (`plugin/bin/lib/skill-audit/budgets.js`), checked by `tests/bin-lib/skill-audit/context-cost.test.js` per file and per composed bundle. Plan-time sizes within 10% of the rail: `_shared/github-pr-scan.md` 52,426 (pr-scan bundle), `dispatch/queue-pull-script.md` 52,483, `test/verification.md` 52,500, `tidy/step-6-auto.md` 52,476, `tidy/scan-procedures.md` 51,615, `_shared/issue-claims.md` 50,974 (claims bundle), `wrap-up/cleanup-procedures-execution.md` 49,253, `release/execute.md` 48,155, `wrap-up/verification-brief-parent-gate.md` 47,580; Composed bundles (plan-audit headroom): `pr-scan` 52,487 B (13 B headroom — `_shared/github-pr-scan.md` swaps must be offset by cuts in that file), `merge` 52,456 B (44 B — `_shared/pr-checklist-refresh.md` composes into it), `claims` 50,512 B. A swap adds ~35 B per line. Remedy, named up front: cut provenance narrative from the same file (`docs/skill-authoring.md` "Instruction-prose diet") to fit; never move a section into a "read X now" split, never fence a raw file.
- Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same.
- Governing skill `skill-prose-conformance-tests` (applies to the test file), quoted verbatim:
  - "When the corpus sweep needs the same recognizer a shipped module already owns — a marker regex, a vocabulary, a grammar — export it and cite it."
  - "A go-red check asserts the presence check fails on the mutated text, never that the removed token is gone."
  - "Prove each assertion on a mutated copy of the live text instead: delete or alter only the pinned clause, then assert the shared assertion helper throws **with that assertion's own message** — `assert.throws(() => assertBlock(mutated), { message }, …)` — preceded by `assert.notEqual(mutated, original)` so a replace that matched nothing cannot pass as a control."
  - "When the assertion is a count, prove the counter — with a synthetic minimal pair, not a frozen excerpt."
  - "Pinning a skill file's size against a byte literal … Import `RAIL_BYTES` from `budgets.js` and assert against it" — this test pins no sizes.
  No other `.claude/skills/` skill names these files or the inventory.

## Review Focus

1. A line holding two commands, one swappable and one kept — one row (line-level key), `kept`; the swappable call may still be swapped. Test: Task 1 `mixed line`.
2. A command continued with `\` onto the next line — one occurrence, keyed by its first line (`_shared/pr-run-comments.md:231`, `:240`). Test: Task 1 `continuation`.
3. The same trimmed text twice in one file — occurrence numbers 1 and 2 resolve to different lines; a row with occurrence 3 is stale. Test: Task 1 `duplicate text`.
4. A line whose text contains `|` (a table row) — written `\|` in the cell and unescaped by the parser. Test: Task 1 `escaped pipe`.
5. `gh -R {owner}/{repo} issue view` / `--repo {host}/{owner}/{repo}` forms — matched by the pattern; `--repo` carried to `gh-read.js`. Test: Task 1 `repo flag`.

Waived plugin/bin/gh-read.js: read, not changed — verified at build (decisions.md Spec Step 3 assumption check) and required by Task 1's helper for SERVED_FIELDS.
Waived bin/gh-read.js: the spec's short form of plugin/bin/gh-read.js (same waiver).
Waived plugin/bin/lib/skill-audit/budgets.js: read, not changed — its RAIL_BYTES is checked by each group task's Step 5 (context-cost.test.js).
Waived plugin/skills/dispatch/close-out-update.md: a merge-path file this part never modifies (Task 4 gives its lines `kept: merge step`); the sibling part "Wait for CI without polling" owns its change.

Waived AC11.1: the whole suite on the pull request's CI is read by the pipeline's test/review steps after the phase-exit push, not by a plan task.

---

### Task 1: Inventory checker helper and conformance test

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `tests/helpers/github-read-inventory.js`
- Create: `tests/skill-text-github-reads.test.js`

**Interfaces:**
- Produces (`tests/helpers/github-read-inventory.js`, CommonJS):
  - `INVENTORY_PATH = 'docs/reference/github-read-text-inventory.md'`, `ROOTS = ['plugin/skills','plugin/agents','plugin/workflows']`, `CLOSED_REASONS` (the five strings, exact), `MERGE_PATH_FILES` (the five paths), `MCP_ROUTE_FILES` (the two paths), `READ_STATES = ['green','red','pending','read-failed']`.
  - `findOccurrences(text: string): Array<{line: number, text: string}>` — 1-based first line, trimmed first-line text, continuation joined.
  - `resolveRow(text: string, rowText: string, occurrence: number): number | null` — the 1-based line of the `occurrence`-th line whose trim equals `rowText`.
  - `parseInventory(md: string): Array<{row: number, file: string, text: string, occurrence: number, outcome: 'swapped'|'swapped, fresh'|'kept', reason: string|null}>` — table rows only, `\|` unescaped.
  - `loadCorpus(root: string): Map<string, string>` — repo-relative path → text for every file under `ROOTS`.
  - `violations(opts: {root?: string, files?: Map<string,string>, inventory?: string, served?: {issue: string[], pr: string[]}, readPrChecks?: boolean}): string[]` — defaults: `loadCorpus(root)`, the inventory file under `root`, `require(root + '/plugin/bin/gh-read.js').SERVED_FIELDS`. Each entry starts `{file}:{line}: ` (a stale row: `{file}: `). Message bodies (exact substrings the controls match):
    - `types \`{cmd}\` with no inventory row`
    - `types \`{cmd}\` but its row is not kept`
    - `inventory row {row} names an occurrence that no longer exists`
    - `kept reason "{reason}" is not in the closed list — add a reason to \`github-read-text-inventory.md\`'s closed list`
    - `merge step is valid only in the five merge-path files`
    - `an occurrence in a merge-path file must be kept: merge step`
    - `swapped, fresh row lacks --fresh` (a `swapped, fresh` row on a `pr-checks.js` line is itself a violation: `swapped, fresh applies to gh-read.js lines only`)
    - `swapped row's line names neither gh-read.js nor pr-checks.js`
    - `gh-read.js {kind} asks for unserved field {field}` (fields from `--json a,b` and `--raw f`; a token containing `{` is a placeholder and skipped; kind from `gh-read.js" issue|pr`)
    - `gh-read.js line carries -q/--jq`
    - `rewritten pr checks step does not name {state}` — for a `swapped` row whose line names `pr-checks.js`, each of `READ_STATES` must appear backticked in the **clause holding the call**: the text from the `pr-checks.js` call to the first `; `, `. ` (period then space) or end of line after it. (A heading-to-heading section is not enough: `dispatch/resume-confirmation.md:44` already carries `pending`, `red` and `read-failed` from an unrelated ready-run clause later on the same line.)
    - `inventory is missing` (`{INVENTORY_PATH}: ` prefix) when the file does not exist.

- [ ] **Step 1: Write the synthetic-input tests** in `tests/skill-text-github-reads.test.js`, each building a `files` Map and an `inventory` string by hand and calling `violations({files, inventory, served: {issue:['number','body','labels'], pr:['headRefOid','state']}})`:
  - `AC1.1: a swapped line reverted to gh issue view fails with file and line` — corpus line `Run node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue {n} --raw body` at line 3 with a `swapped` row is `[]`; replace it with `Run gh issue view {n} --json body -q .body` → violations include `a.md:3: types` … `with no inventory row` and `inventory row 1 names an occurrence that no longer exists`.
  - `AC2.1: a kept reason outside the closed list fails naming the closed list` — reason `because` → message contains `add a reason to \`github-read-text-inventory.md\`'s closed list`; each of the five `CLOSED_REASONS` on a valid line → `[]`.
  - `AC4.1: a merge step row in a sixth file fails` — `kept: merge step` in `plugin/skills/x.md` → `merge step is valid only in the five merge-path files`; a `kept: unserved` row in `plugin/skills/_shared/pr-first-merge.md` → `an occurrence in a merge-path file must be kept: merge step`.
  - `AC5.1: an unserved field on a gh-read.js line fails` — `--json number,comments` → `gh-read.js issue asks for unserved field comments`; `--raw headRefOid` on `pr` → `[]`; `--json {fields}` → `[]`.
  - `AC6.1: a swapped, fresh row without --fresh fails` → `swapped, fresh row lacks --fresh`.
  - `AC7.1: a gh-read.js line with -q fails` → `gh-read.js line carries -q/--jq`.
  - `AC8.1/AC8.2: a rewritten pr checks step names green, red, pending and read-failed` — a clause naming all four → `[]`; the same clause with `pending` removed → `rewritten pr checks step does not name pending` and only that state; a line whose call clause ends at `; ` and whose four states all sit after it → all four messages (the resume-confirmation shape).
  - Review Focus: `mixed line`, `continuation`, `duplicate text`, `escaped pipe`, `repo flag` (Review Focus items 1-5) — each a minimal pair: the compliant input → `[]`, the broken twin → its one named message.
  - Every control first asserts `assert.notEqual(mutated, original)` and matches its violation by its own message body.

- [ ] **Step 2: Write the live-corpus test** `live corpus: every occurrence decided, every row resolves` — `const v = violations({root: REPO_ROOT})`; floor: `findOccurrences` over `MERGE_PATH_FILES` totals > 0 and equals the count of `kept: merge step` rows; then `assert.deepEqual(v, [], v.join('\n'))`.

- [ ] **Step 3: Run the test to verify it fails**

Run: `node --test tests/skill-text-github-reads.test.js`
Expected: FAIL — module `./helpers/github-read-inventory.js` not found.

- [ ] **Step 4: Implement the helper** with the exports above. `findOccurrences` uses one regex `/\bgh(?:\s+(?:-R|--repo)\s+\S+)?\s+(issue view|pr view|pr checks)\b/`; `parseInventory` splits cells on `|` not preceded by `\`. Rows resolve by `resolveRow`; an occurrence line maps to its row by (file, resolved line).

- [ ] **Step 5: Run the test**

Run: `node --test tests/skill-text-github-reads.test.js`
Expected: every synthetic test PASS; the live-corpus test FAIL with `inventory is missing` (it turns green at Task 6).

- [ ] **Step 6: Commit**

```bash
git add tests/helpers/github-read-inventory.js tests/skill-text-github-reads.test.js
git commit -m "Add the GitHub-read inventory checker and its conformance test (#6728)"
```

### Task 2: Inventory and swap — `_shared`

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/skills/_shared/console-execution.md` (3 occurrence lines)
- Modify: `plugin/skills/_shared/console-on-pr.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/dependency-narration-check.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/express-lane.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/github-pr-scan-rationale.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/github-pr-scan-unsettled-resume.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/github-pr-scan.md` (8 occurrence lines)
- Modify: `plugin/skills/_shared/github-write-transport.md` (3 occurrence lines)
- Modify: `plugin/skills/_shared/issue-claims.md` (3 occurrence lines)
- Modify: `plugin/skills/_shared/ledger-format.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/materiality-floor.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/policy-schema-coverage.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/pr-checklist-refresh.md` (1 occurrence line)
- Modify: `plugin/skills/_shared/pr-early-run-lifecycle.md` (3 occurrence lines)
- Read (merge-path, never modified): `plugin/skills/_shared/pr-first-merge-appendix.md`
- Modify: `plugin/skills/_shared/pr-first-merge-post-merge.md` (1 occurrence line)
- Read (merge-path, never modified): `plugin/skills/_shared/pr-first-merge.md`
- Modify: `plugin/skills/_shared/pr-run-comments.md` (4 occurrence lines)
- Modify: `plugin/skills/_shared/scratch-worktree.md` (3 occurrence lines)
- Create: `docs/reference/github-read-text-inventory.md`
- Modify: `tests/skill-text-github-reads.test.js` (Step 0's AC10.1 test)

**Interfaces:**
- Consumes: `tests/helpers/github-read-inventory.js` (Task 1) — `violations`, `loadCorpus`, `findOccurrences`.
- Produces: inventory rows for every occurrence under `plugin/skills/_shared/` (53 occurrence lines at plan time).

**Also in this task:**
- Create `docs/reference/github-read-text-inventory.md` first: an `# GitHub read text inventory` heading; one paragraph saying what it lists (every `gh issue view` / `gh pr view` / `gh pr checks` occurrence under the three roots, keyed by file, trimmed line text and occurrence number; a `\`-continued command keyed by its first line), that `tests/skill-text-github-reads.test.js` enforces it, and that editing a kept line means updating its row; the closed list of five reasons, one bullet each, with the five merge-path file names under `merge step` and the two MCP files under `no gh`; then the table header `| File | Line | Occurrence | Outcome |`.
- `plugin/skills/_shared/github-write-transport.md`: the "Get a single issue by number" row names `gh-read.js issue {n}` beside `gh issue view {n}` (AC10.1). Pull requests stay outside the mapping. The file's own occurrences are `kept: no gh`.
- [ ] **Step 0: Write the failing test** `AC10.1: the MCP single-issue row names gh-read.js issue`: the line of `github-write-transport.md` starting `| Get a single issue by number` contains `gh-read.js issue` and `gh issue view`; control: strip `gh-read.js issue` from that line only → fails with its own message.

- [ ] **Step 1: List this group's occurrences**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const c=h.loadCorpus(".");for(const [f,t] of c){if(!process.argv.slice(1).some(p=>f.startsWith(p)))continue;for(const o of h.findOccurrences(t))console.log(f+":"+o.line+": "+o.text)}' plugin/skills/_shared/`
Expected: 53 lines (the plan-time count; a different count means the base moved — classify what is there).

- [ ] **Step 2: Run the group check to verify it fails**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const v=h.violations({root:"."}).filter(l=>process.argv.slice(1).some(p=>l.startsWith(p)));console.log(v.join("\n"));process.exit(v.length?1:0)' plugin/skills/_shared/`
Expected: FAIL — one `types … with no inventory row` line per occurrence.

- [ ] **Step 3: Classify each occurrence, swap the `swapped` ones, append the rows**

Decide each line by the Classification rules (Global Constraints), in file order. Swap per the Swap rules. Append one row per occurrence line to the inventory's table, files in path order, lines in file order; a swapped row's text is the line's **new** trimmed text.

- [ ] **Step 4: Update every test that pinned a changed line**

For each swapped line, `grep -rlF` its old command text (the exact `gh … view …` substring) in `tests/`; in each hit that pins that line, change only the command text to the new form. Run each touched test file: `node --test {file}`. Expected: PASS.

- [ ] **Step 5: Keep every changed file under the rail**

Run: `wc -c {each changed skill file}` and `node --test tests/bin-lib/skill-audit/context-cost.test.js`
Expected: every file ≤ 52,500 B, PASS. A file the swap pushes over: cut provenance narrative from the **same** file (`docs/skill-authoring.md`'s "Instruction-prose diet") until it fits — never drop operative text, never fence a raw file.

- [ ] **Step 6: Run the group check to verify it passes**

Run: the Step 2 command. Expected: exit 0, no output.

- [ ] **Step 7: Commit**

```bash
git add docs/reference/github-read-text-inventory.md {changed skill files} {changed test files}
git commit -m "Swap `_shared` GitHub reads to the read path — inventory rows for every occurrence (#6728)"
```

### Task 3: Inventory and swap — accept, assess-agent-autonomy, backlog, build, capture, challenge and design

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/skills/accept/SKILL.md` (2 occurrence lines)
- Modify: `plugin/skills/accept/automatic-entry.md` (1 occurrence line)
- Modify: `plugin/skills/accept/entry-paths.md` (6 occurrence lines)
- Modify: `plugin/skills/accept/verdict-interim.md` (1 occurrence line)
- Modify: `plugin/skills/assess-agent-autonomy/_gather-resilience.md` (1 occurrence line)
- Modify: `plugin/skills/assess-agent-autonomy/grant-check.md` (1 occurrence line)
- Modify: `plugin/skills/backlog/attention-mode.md` (1 occurrence line)
- Modify: `plugin/skills/backlog/grant-lane-decision.md` (2 occurrence lines)
- Modify: `plugin/skills/backlog/mcp-transport.md` (1 occurrence line)
- Modify: `plugin/skills/backlog/refine-headless.md` (3 occurrence lines)
- Modify: `plugin/skills/backlog/refine-mode.md` (6 occurrence lines)
- Modify: `plugin/skills/backlog/refine-record.md` (2 occurrence lines)
- Modify: `plugin/skills/backlog/refine-risk-flags.md` (2 occurrence lines)
- Modify: `plugin/skills/build/architecture-alignment.md` (1 occurrence line)
- Modify: `plugin/skills/build/plan-review.md` (1 occurrence line)
- Modify: `plugin/skills/capture/SKILL.md` (1 occurrence line)
- Modify: `plugin/skills/challenge/SKILL.md` (1 occurrence line)
- Modify: `plugin/skills/design/SKILL.md` (1 occurrence line)
- Modify: `plugin/skills/design/step-1-evidence.md` (2 occurrence lines)

**Interfaces:**
- Consumes: `tests/helpers/github-read-inventory.js` (Task 1) — `violations`, `loadCorpus`, `findOccurrences`.
- Produces: inventory rows for every occurrence under `plugin/skills/accept/`, `plugin/skills/assess-agent-autonomy/`, `plugin/skills/backlog/`, `plugin/skills/build/`, `plugin/skills/capture/`, `plugin/skills/challenge/`, `plugin/skills/design/` (36 occurrence lines at plan time).

- [ ] **Step 1: List this group's occurrences**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const c=h.loadCorpus(".");for(const [f,t] of c){if(!process.argv.slice(1).some(p=>f.startsWith(p)))continue;for(const o of h.findOccurrences(t))console.log(f+":"+o.line+": "+o.text)}' plugin/skills/accept/ plugin/skills/assess-agent-autonomy/ plugin/skills/backlog/ plugin/skills/build/ plugin/skills/capture/ plugin/skills/challenge/ plugin/skills/design/`
Expected: 36 lines (the plan-time count; a different count means the base moved — classify what is there).

- [ ] **Step 2: Run the group check to verify it fails**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const v=h.violations({root:"."}).filter(l=>process.argv.slice(1).some(p=>l.startsWith(p)));console.log(v.join("\n"));process.exit(v.length?1:0)' plugin/skills/accept/ plugin/skills/assess-agent-autonomy/ plugin/skills/backlog/ plugin/skills/build/ plugin/skills/capture/ plugin/skills/challenge/ plugin/skills/design/`
Expected: FAIL — one `types … with no inventory row` line per occurrence.

- [ ] **Step 3: Classify each occurrence, swap the `swapped` ones, append the rows**

Decide each line by the Classification rules (Global Constraints), in file order. Swap per the Swap rules. Append one row per occurrence line to the inventory's table, files in path order, lines in file order; a swapped row's text is the line's **new** trimmed text.

- [ ] **Step 4: Update every test that pinned a changed line**

For each swapped line, `grep -rlF` its old command text (the exact `gh … view …` substring) in `tests/`; in each hit that pins that line, change only the command text to the new form. Run each touched test file: `node --test {file}`. Expected: PASS.

- [ ] **Step 5: Keep every changed file under the rail**

Run: `wc -c {each changed skill file}` and `node --test tests/bin-lib/skill-audit/context-cost.test.js`
Expected: every file ≤ 52,500 B, PASS. A file the swap pushes over: cut provenance narrative from the **same** file (`docs/skill-authoring.md`'s "Instruction-prose diet") until it fits — never drop operative text, never fence a raw file.

- [ ] **Step 6: Run the group check to verify it passes**

Run: the Step 2 command. Expected: exit 0, no output.

- [ ] **Step 7: Commit**

```bash
git add docs/reference/github-read-text-inventory.md {changed skill files} {changed test files}
git commit -m "Swap accept, assess-agent-autonomy, backlog, build, capture, challenge and design GitHub reads to the read path — inventory rows for every occurrence (#6728)"
```

### Task 4: Inventory and swap — dispatch, feedback and flow

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `tests/skill-text-github-reads.test.js` (Step 0's AC3.1 test)
- Modify: `plugin/skills/dispatch/close-out-confirmation.md` (2 occurrence lines)
- Read (merge-path, never modified): `plugin/skills/dispatch/close-out-update.md`
- Read (merge-path, never modified): `plugin/skills/dispatch/close-out.md`
- Modify: `plugin/skills/dispatch/drain-pr-overlap.md` (4 occurrence lines)
- Modify: `plugin/skills/dispatch/grant-maturation-gate.md` (1 occurrence line)
- Modify: `plugin/skills/dispatch/mcp-transport.md` (1 occurrence line)
- Modify: `plugin/skills/dispatch/queue-pull-notes.md` (4 occurrence lines)
- Modify: `plugin/skills/dispatch/queue-pull-script.md` (3 occurrence lines)
- Modify: `plugin/skills/dispatch/resume-confirmation.md` (1 occurrence line)
- Modify: `plugin/skills/dispatch/resume.md` (1 occurrence line)
- Read (merge-path, never modified): `plugin/skills/dispatch/settle-and-merge.md`
- Modify: `plugin/skills/dispatch/task-prompt.md` (1 occurrence line)
- Modify: `plugin/skills/feedback/SKILL.md` (2 occurrence lines)
- Modify: `plugin/skills/flow/claim-targets.md` (3 occurrence lines)
- Modify: `plugin/skills/flow/materialize.md` (5 occurrence lines)
- Modify: `plugin/skills/flow/multispec-dependency-ordering.md` (2 occurrence lines)
- Modify: `plugin/skills/flow/multispec-preflight-failure.md` (1 occurrence line)

**Interfaces:**
- Consumes: `tests/helpers/github-read-inventory.js` (Task 1) — `violations`, `loadCorpus`, `findOccurrences`.
- Produces: inventory rows for every occurrence under `plugin/skills/dispatch/`, `plugin/skills/feedback/`, `plugin/skills/flow/` (44 occurrence lines at plan time).

**Also in this task:**
- `plugin/skills/flow/materialize.md` line 36's record fetch becomes `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue {n} --json number,title,body,labels,url`.
- `plugin/skills/dispatch/resume-confirmation.md:44`'s CI-status read (`gh pr checks {number}`) is a runnable read: swap it to `pr-checks.js --pr {number}` and rewrite the clause by the table — `green` → passing, `red`/`inherited-red` → failing (inherited said so), `pending` → pending, `no-ci` → no checks, `read-failed`/`gh-absent` → unavailable — keeping its existing `gh`-absent and Step 2.5 wording; its `gh pr view {number} --json statusCheckRollup` alternative is unserved: drop it from the swapped clause only if the rewritten clause no longer needs it, else the line stays `kept: unserved` (Review Focus item 1).
- [ ] **Step 0: Write the failing test** `AC3.1: materialize reads the record through gh-read.js`: `plugin/skills/flow/materialize.md` contains `gh-read.js" issue {n} --json number,title,body,labels,url` and no `gh issue view {n} --json number,title,body,labels,url`; control: revert the swapped text in memory → fails with its own message.
- The three merge-path files here (`close-out.md`, `close-out-update.md`, `settle-and-merge.md`) get `kept: merge step` rows only.

- [ ] **Step 1: List this group's occurrences**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const c=h.loadCorpus(".");for(const [f,t] of c){if(!process.argv.slice(1).some(p=>f.startsWith(p)))continue;for(const o of h.findOccurrences(t))console.log(f+":"+o.line+": "+o.text)}' plugin/skills/dispatch/ plugin/skills/feedback/ plugin/skills/flow/`
Expected: 44 lines (the plan-time count; a different count means the base moved — classify what is there).

- [ ] **Step 2: Run the group check to verify it fails**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const v=h.violations({root:"."}).filter(l=>process.argv.slice(1).some(p=>l.startsWith(p)));console.log(v.join("\n"));process.exit(v.length?1:0)' plugin/skills/dispatch/ plugin/skills/feedback/ plugin/skills/flow/`
Expected: FAIL — one `types … with no inventory row` line per occurrence.

- [ ] **Step 3: Classify each occurrence, swap the `swapped` ones, append the rows**

Decide each line by the Classification rules (Global Constraints), in file order. Swap per the Swap rules. Append one row per occurrence line to the inventory's table, files in path order, lines in file order; a swapped row's text is the line's **new** trimmed text.

- [ ] **Step 4: Update every test that pinned a changed line**

For each swapped line, `grep -rlF` its old command text (the exact `gh … view …` substring) in `tests/`; in each hit that pins that line, change only the command text to the new form. Run each touched test file: `node --test {file}`. Expected: PASS.

- [ ] **Step 5: Keep every changed file under the rail**

Run: `wc -c {each changed skill file}` and `node --test tests/bin-lib/skill-audit/context-cost.test.js`
Expected: every file ≤ 52,500 B, PASS. A file the swap pushes over: cut provenance narrative from the **same** file (`docs/skill-authoring.md`'s "Instruction-prose diet") until it fits — never drop operative text, never fence a raw file.

- [ ] **Step 6: Run the group check to verify it passes**

Run: the Step 2 command. Expected: exit 0, no output.

- [ ] **Step 7: Commit**

```bash
git add docs/reference/github-read-text-inventory.md {changed skill files} {changed test files}
git commit -m "Swap dispatch, feedback and flow GitHub reads to the read path — inventory rows for every occurrence (#6728)"
```

### Task 5: Inventory and swap — pipeline-smoke-test, release, review and specify

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/skills/pipeline-smoke-test/SKILL.md` (3 occurrence lines)
- Modify: `plugin/skills/release/bookkeeping.md` (3 occurrence lines)
- Modify: `plugin/skills/release/console.md` (1 occurrence line)
- Modify: `plugin/skills/release/execute.md` (7 occurrence lines)
- Modify: `plugin/skills/review/pr-body-deliverables.md` (2 occurrence lines)
- Modify: `plugin/skills/review/review-effort-derivation.md` (1 occurrence line)
- Modify: `plugin/skills/specify/SKILL.md` (4 occurrence lines)
- Modify: `plugin/skills/specify/decomposition-mode-closeout.md` (4 occurrence lines)
- Modify: `plugin/skills/specify/decomposition-mode.md` (1 occurrence line)
- Modify: `plugin/skills/specify/next-actions.md` (2 occurrence lines)
- Modify: `plugin/skills/specify/next-mode-shape.md` (2 occurrence lines)
- Modify: `plugin/skills/specify/next-mode.md` (1 occurrence line)
- Modify: `plugin/skills/specify/planning-answer.md` (1 occurrence line)
- Modify: `plugin/skills/specify/planning.md` (3 occurrence lines)
- Modify: `plugin/skills/specify/red-team.md` (1 occurrence line)
- Modify: `plugin/skills/specify/shaping-mode-readback.md` (1 occurrence line)
- Modify: `plugin/skills/specify/shaping-mode-stamping.md` (2 occurrence lines)
- Modify: `plugin/skills/specify/shaping-mode.md` (1 occurrence line)

**Interfaces:**
- Consumes: `tests/helpers/github-read-inventory.js` (Task 1) — `violations`, `loadCorpus`, `findOccurrences`.
- Produces: inventory rows for every occurrence under `plugin/skills/pipeline-smoke-test/`, `plugin/skills/release/`, `plugin/skills/review/`, `plugin/skills/specify/` (40 occurrence lines at plan time).

**Also in this task:** `plugin/skills/release/execute.md:148` describes Step 2.5's watch (`kept: names, does not run`). `plugin/skills/specify/red-team.md`'s persona-prompt record fetch is a subagent prompt: swap it with the plugin root written out as `specify` writes it for its other commands in that prompt.

- [ ] **Step 1: List this group's occurrences**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const c=h.loadCorpus(".");for(const [f,t] of c){if(!process.argv.slice(1).some(p=>f.startsWith(p)))continue;for(const o of h.findOccurrences(t))console.log(f+":"+o.line+": "+o.text)}' plugin/skills/pipeline-smoke-test/ plugin/skills/release/ plugin/skills/review/ plugin/skills/specify/`
Expected: 40 lines (the plan-time count; a different count means the base moved — classify what is there).

- [ ] **Step 2: Run the group check to verify it fails**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const v=h.violations({root:"."}).filter(l=>process.argv.slice(1).some(p=>l.startsWith(p)));console.log(v.join("\n"));process.exit(v.length?1:0)' plugin/skills/pipeline-smoke-test/ plugin/skills/release/ plugin/skills/review/ plugin/skills/specify/`
Expected: FAIL — one `types … with no inventory row` line per occurrence.

- [ ] **Step 3: Classify each occurrence, swap the `swapped` ones, append the rows**

Decide each line by the Classification rules (Global Constraints), in file order. Swap per the Swap rules. Append one row per occurrence line to the inventory's table, files in path order, lines in file order; a swapped row's text is the line's **new** trimmed text.

- [ ] **Step 4: Update every test that pinned a changed line**

For each swapped line, `grep -rlF` its old command text (the exact `gh … view …` substring) in `tests/`; in each hit that pins that line, change only the command text to the new form. Run each touched test file: `node --test {file}`. Expected: PASS.

- [ ] **Step 5: Keep every changed file under the rail**

Run: `wc -c {each changed skill file}` and `node --test tests/bin-lib/skill-audit/context-cost.test.js`
Expected: every file ≤ 52,500 B, PASS. A file the swap pushes over: cut provenance narrative from the **same** file (`docs/skill-authoring.md`'s "Instruction-prose diet") until it fits — never drop operative text, never fence a raw file.

- [ ] **Step 6: Run the group check to verify it passes**

Run: the Step 2 command. Expected: exit 0, no output.

- [ ] **Step 7: Commit**

```bash
git add docs/reference/github-read-text-inventory.md {changed skill files} {changed test files}
git commit -m "Swap pipeline-smoke-test, release, review and specify GitHub reads to the read path — inventory rows for every occurrence (#6728)"
```

### Task 6: Inventory and swap — test, tidy, walkthrough and wrap-up

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/skills/test/verification.md` (1 occurrence line)
- Modify: `plugin/skills/tidy/SKILL.md` (3 occurrence lines)
- Modify: `plugin/skills/tidy/actions-github-issues.md` (2 occurrence lines)
- Modify: `plugin/skills/tidy/console-backfill.md` (1 occurrence line)
- Modify: `plugin/skills/tidy/digest-sweep.md` (4 occurrence lines)
- Modify: `plugin/skills/tidy/issue-claims-backstops.md` (5 occurrence lines)
- Modify: `plugin/skills/tidy/release-note-repair.md` (3 occurrence lines)
- Modify: `plugin/skills/tidy/scan-procedures.md` (3 occurrence lines)
- Modify: `plugin/skills/tidy/step-6-auto.md` (1 occurrence line)
- Modify: `plugin/skills/walkthrough/SKILL.md` (1 occurrence line)
- Modify: `plugin/skills/wrap-up/SKILL.md` (1 occurrence line)
- Modify: `plugin/skills/wrap-up/auto-merge-short-circuit.md` (3 occurrence lines)
- Modify: `plugin/skills/wrap-up/cleanup-procedures-execution.md` (2 occurrence lines)
- Modify: `plugin/skills/wrap-up/merge-mode.md` (3 occurrence lines)
- Modify: `plugin/skills/wrap-up/review-console-appendix.md` (1 occurrence line)
- Modify: `plugin/skills/wrap-up/review-console.md` (2 occurrence lines)
- Modify: `plugin/skills/wrap-up/verification-brief-parent-gate.md` (2 occurrence lines)
- Modify: `plugin/skills/wrap-up/verification-brief.md` (2 occurrence lines)

**Interfaces:**
- Consumes: `tests/helpers/github-read-inventory.js` (Task 1) — `violations`, `loadCorpus`, `findOccurrences`.
- Produces: inventory rows for every occurrence under `plugin/skills/test/`, `plugin/skills/tidy/`, `plugin/skills/walkthrough/`, `plugin/skills/wrap-up/` (40 occurrence lines at plan time).

**Also in this task:** after Step 6, run the whole conformance test: `node --test tests/skill-text-github-reads.test.js` — Expected: PASS, live-corpus test included (AC1.1).

- [ ] **Step 1: List this group's occurrences**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const c=h.loadCorpus(".");for(const [f,t] of c){if(!process.argv.slice(1).some(p=>f.startsWith(p)))continue;for(const o of h.findOccurrences(t))console.log(f+":"+o.line+": "+o.text)}' plugin/skills/test/ plugin/skills/tidy/ plugin/skills/walkthrough/ plugin/skills/wrap-up/`
Expected: 40 lines (the plan-time count; a different count means the base moved — classify what is there).

- [ ] **Step 2: Run the group check to verify it fails**

Run: `node -e 'const h=require("./tests/helpers/github-read-inventory.js");const v=h.violations({root:"."}).filter(l=>process.argv.slice(1).some(p=>l.startsWith(p)));console.log(v.join("\n"));process.exit(v.length?1:0)' plugin/skills/test/ plugin/skills/tidy/ plugin/skills/walkthrough/ plugin/skills/wrap-up/`
Expected: FAIL — one `types … with no inventory row` line per occurrence.

- [ ] **Step 3: Classify each occurrence, swap the `swapped` ones, append the rows**

Decide each line by the Classification rules (Global Constraints), in file order. Swap per the Swap rules. Append one row per occurrence line to the inventory's table, files in path order, lines in file order; a swapped row's text is the line's **new** trimmed text.

- [ ] **Step 4: Update every test that pinned a changed line**

For each swapped line, `grep -rlF` its old command text (the exact `gh … view …` substring) in `tests/`; in each hit that pins that line, change only the command text to the new form. Run each touched test file: `node --test {file}`. Expected: PASS.

- [ ] **Step 5: Keep every changed file under the rail**

Run: `wc -c {each changed skill file}` and `node --test tests/bin-lib/skill-audit/context-cost.test.js`
Expected: every file ≤ 52,500 B, PASS. A file the swap pushes over: cut provenance narrative from the **same** file (`docs/skill-authoring.md`'s "Instruction-prose diet") until it fits — never drop operative text, never fence a raw file.

- [ ] **Step 6: Run the group check to verify it passes**

Run: the Step 2 command. Expected: exit 0, no output.

- [ ] **Step 7: Commit**

```bash
git add docs/reference/github-read-text-inventory.md {changed skill files} {changed test files}
git commit -m "Swap test, tidy, walkthrough and wrap-up GitHub reads to the read path — inventory rows for every occurrence (#6728)"
```

### Task 7: The authoring rule

**Role:** integration

**Files:**
- Modify: `docs/skill-authoring.md` (new section after "## Plugin-root references (`CLAUDE_PLUGIN_ROOT`)")
- Modify: `tests/skill-text-github-reads.test.js`

**Interfaces:**
- Consumes: `MERGE_PATH_FILES`, `CLOSED_REASONS` from the helper.

- [ ] **Step 1: Write the failing test** `AC9.1: skill-authoring states the read-path rule` — the section `## Reading GitHub state in skill text` (via `sectionOf` from `tests/helpers/conformance-asserts.js`) matches each of: `gh-read.js`, `pr-checks.js --pr`, `--fresh`, each of the five `MERGE_PATH_FILES` basenames, `exit 1`, `exit 4`, each `CLOSED_REASONS` entry, `github-read-text-inventory.md`; prove with `missingFactsOf`/`assertEachPatternGoesRed` (each strip returns exactly its own fact).

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test tests/skill-text-github-reads.test.js`
Expected: FAIL — section not found.

- [ ] **Step 3: Write the section** — one short paragraph (plus a five-item list if needed): skill text reads an issue or a pull request with `gh-read.js` and a pull request's checks with `pr-checks.js --pr`; the five kept reasons; the five merge-path files keep their typed reads because a merge decision reads GitHub itself; `--fresh` after the text's own write in the same step; a `gh-read.js` exit 1 takes the path the step already had for a failed `gh` call, exit 4 (a refused read, budget low) ends the session's turn as the refusal's text says, and a step never retypes the read as a `gh` call to get around either; editing a kept line means updating its row in `docs/reference/github-read-text-inventory.md`.

- [ ] **Step 4: Run the test and the merge-path diff check**

Run: `node --test tests/skill-text-github-reads.test.js` — Expected: PASS.
Run: `git diff --stat 3aceb365b21441feefa55aac09c16a6f3b940960 -- plugin/skills/_shared/pr-first-merge.md plugin/skills/_shared/pr-first-merge-appendix.md plugin/skills/dispatch/close-out.md plugin/skills/dispatch/close-out-update.md plugin/skills/dispatch/settle-and-merge.md` — Expected: no output (AC4.1). Record it: `mkdir -p "$PIPELINE_RUN_DIR/evidence"`, redirect the command's output to `"$PIPELINE_RUN_DIR/evidence/ac4-merge-path-diff.txt"`, and log one `decisions.md` entry via `log-decision.js --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file {file}` naming AC4, the command and "empty diff" with the evidence path.

- [ ] **Step 5: Commit**

```bash
git add docs/skill-authoring.md tests/skill-text-github-reads.test.js
git commit -m "Add the read-path rule to skill-authoring — gh-read.js, pr-checks.js --pr, --fresh, kept reasons (#6728)"
```
