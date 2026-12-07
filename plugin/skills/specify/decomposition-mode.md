# Specify — Decomposition Mode (design doc to sub-issues, parent when Step 2.6 keeps one)

Loaded by `/claude-tweaks:specify` when Resolve-the-input lands on case 2 (a design doc path),
case 3 (a topic matching an existing design doc), case 4 (a bare topic, after `/superpowers:brainstorming`
produces the doc), or case 5 where the matched record's topic already has a design doc. Decomposes
one design doc into ready sub-issue records, plus a parent record when Step 2.6 keeps one.

Step numbering (Steps 1-9, including the 2.5 / 2.5d sub-steps) matches `SKILL.md`'s pre-split
numbering for every step that predates the split, so existing cross-references from other skills
and from this skill's own sub-files (`design-pre-steps.md`, `record-creation.md`, `red-team.md`,
`spec-template.md`) keep pointing at the right step. **Step 2.6 (Collapse Decision) is the one
addition** — a new step, not a renumbering, so no pre-existing cross-reference moved. Shaping mode never reaches any of them — it runs `shaping-mode.md` in
this skill's directory instead and exits straight to `SKILL.md`'s `## Next Actions`.

**Split across two files, at the interactive/mechanical boundary (#832; originally the Step 4/5
boundary under #611).** This file holds only the interactive steps — 1, 2, 2.6, 2.5, and 2.5d —
the ones that must run where a human can answer an `AskUserQuestion` call. Step 3 onward — record
creation, linking, the multi-persona red-team dispatch, self-review, deletion of consumed
artifacts, and the Step 9 summary/commit — is mechanical and now lives entirely in
`decomposition-mode-closeout.md` in this same directory. Step numbering is unchanged across the
split, so a cross-reference naming a step by number still resolves regardless of which of the two
files it lands in. A caller that has finished the interactive steps in the main thread can
delegate the rest to a subagent that loads only `decomposition-mode-closeout.md` — never this
file — using `mechanical-handoff.md`'s canonical dispatch prompt (this skill's directory) instead
of hand-authoring a bridge prompt per invocation. The default, single-threaded path is unchanged:
the same thread continues straight from Step 2.5d into `decomposition-mode-closeout.md`'s Step 3;
delegation is an option a caller reaches for, not the default behavior. When Step 9 completes,
return to `SKILL.md`'s `## Next Actions` block.

---

## Step 1: Understand the Landscape

### Approved parts list (checked first)

When the design doc is a file named exactly `design.md` inside a design session folder, `docs/superpowers/specs/{YYYY-MM-DD}-{slug}/`, run this before anything else in Step 1, `{folder}` being that folder. Any other design doc, a brainstorming `*-design.md` with a `## Parts` heading included, skips this check and runs Steps 1 and 2 as today.

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/design-session.js" check-approval --folder "{folder}"
```

It prints JSON on exit 0 and exit 1. `{argument}` below is its `designSlug` with each `-` written as a space, which slugs back to the same folder slug and so resumes the same design folder.

- **Exit 1**, by `reason`. `no-parts` → Steps 1 and 2 run as today. `no-repository` → when the session knows this checkout's `owner/name` (`gh repo view --json nameWithOwner -q .nameWithOwner`, or the cloud session's repository), run `check-approval` again with `--repository {owner/name}`; otherwise stop: `This checkout has no origin remote naming owner/name, so the parts' repositories cannot be matched.` Any other reason → stop before Step 1's reads: `The design is not approved ({reason}) — run /claude-tweaks:design {argument} to approve its parts, then decompose again.` **Exit 2** → stop and show stderr.
- **Exit 0** → the parts are this run's work units (Step 2's `### Approved parts as work units`), and the rule below holds from here to Step 9.
- **No gate changes an approved part.** No step applies an outcome that would drop, merge, rename or re-size an approved part, or add or remove one of its blockers — an overlap resolution (`overlap-resolution.md`), an implicit-dependency link, a red-team resolution, a scoring judgment. Before that part's record is created, the step stops and asks with one `AskUserQuestion`: `Keep the part as approved (Recommended)` / `Change it — the design goes back for a new approval`. Recommend keeping, because the maintainer approved exactly these parts. Keeping drops that outcome and the step goes on. Choosing the change stops decomposition and names `/claude-tweaks:design {argument}`. Records this run already created stay, with `ready` cleared; the stop message lists them and says that after the new approval a renamed part's old record must be closed or reused, since its fingerprint no longer matches. With no human reachable it stops all the same, before that part's record is written, and stages the question the way `red-team.md`'s write-back step 5 stages a decision-worthy finding; it never keeps going on its own. At Steps 4 and 5, once the record exists, the part's name, size and blockers stay as approved and the record's `ready` is cleared; the question is staged when a run directory resolved, or asked when a human is present, and with neither the finding's marker stays in the record and `ready` stays cleared. The change is never applied. The one exception is `### Blockers check`'s no-human branch: it creates the parts concerned without `ready` and goes on.

### Landscape reads

> **Parallel execution:** Use parallel tool calls aggressively — all reads and searches below are independent and should run concurrently. Front-load all I/O before analysis.

1. **The design doc** — understand what was decided, the scope, and the technical approach
2. **Open records** — the record store itself is the current landscape; there is no separate index file to read. Resolve this run's session-scoped temp paths once, per `_shared/session-tmp-root.md` (cited throughout this file and `record-creation.md` rather than restated):

   ```bash
   SPECIFY_ALL_ISSUES=$(node -e "
     const { sessionTmpPath } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/session-tmp.js');
     console.log(sessionTmpPath(process.env.CLAUDE_CODE_SESSION_ID, 'specify-all-issues.json') || require('path').join(require('os').tmpdir(), 'specify-all-issues.json'))
   ")
   SPECIFY_KEY_FILES=$(node -e "
     const { sessionTmpPath } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/session-tmp.js');
     console.log(sessionTmpPath(process.env.CLAUDE_CODE_SESSION_ID, 'specify-key-files.json') || require('path').join(require('os').tmpdir(), 'specify-key-files.json'))
   ")
   ```

   Query once, per driver, fetching the union of fields both this step and Step 3's Idempotency map need so Step 3 can reuse this same fetch instead of paying for a second round-trip: `work-backend: github-issues` — read through the session-scoped record snapshot (`_shared/record-queue-fetch.md`'s Session-scoped record snapshot section: `{Session-scoped record snapshot's read-fresh-or-fetch block, with {tmp-records-file} = $SPECIFY_ALL_ISSUES}`), then filter in-memory to `state === 'OPEN'` and run `parseRecordFacets` (`bin/lib/issues/record.js`) over each issue's `labels` for this step's Landscape/Overlap Analysis use. Reading `--state all` here (rather than `--state open`) is deliberate — Step 3's Idempotency map needs the closed records too, and reuses `"$SPECIFY_ALL_ISSUES"` directly instead of re-fetching (see Step 3). The snapshot's own `backlog-fetch-limit` cap (default 1000, superseding the previous hardcoded 500 this step used before the shared snapshot existed) matches the `--state all` convention `/code-health`/`/harness-health`/`/journey-health`/`/docs-health`/`/ci-health` already use for their own `--state all` fetches — a combined open+closed fetch capped too low can silently push older open issues out (pigeonhole: a fixed number of slots shared between both states, returned newest-first by default) — as of #1919 the snapshot block completes the open set with a second open-only fetch when this happens, so this step's Landscape/Overlap Analysis coverage is no longer narrowed versus an open-only fetch; only closed-record coverage stays capped at the limit. `work-backend: local-files` — `queryRecords('specs', {})` (`bin/lib/issues/local-store.js`), which returns parsed `facets` directly.
3. **Every open record's body** (from the query above) — scan for overlap with the design doc's scope; feeds the File Reference Map below.
4. **Recent git log** — check if any part of the design has already been implemented
5. **The codebase** — identify existing files, schemas, APIs, and patterns that the new work will build on. This context is critical for writing sub-issue records that `/superpowers:writing-plans` can act on. When a sub-issue's Technical Approach tells the builder to mirror an existing sibling pattern (e.g., "copy `{facet}`'s existing parse in `{file}` exactly"), grep for every other file implementing that same pattern (`grep -rn "facets\.{facet}\b"` or equivalent) and list all of them under Key Files — not just the file the cited instance happened to live in. A shared facet/field commonly has more than one parity implementation (e.g. a GitHub-label driver and a local-files driver); naming only one lets the other silently drift out of sync (`record #472`).

### File Reference Map

Extract the `### Key Files` subsection (under `## Technical Approach`, per `spec-template.md`'s record body template) from every open record's body to build a file→record map. Never let the raw record bodies re-enter the model's context for this step — call the existing extractor and redirect its output:

`work-backend: github-issues` (reads this run's session-scoped `specify-all-issues.json`, the same `--state all` snapshot Step 1 above already fetched — re-resolved here since a fresh bash invocation does not inherit Step 1's shell variables, `_shared/session-tmp-root.md`):

```bash
SPECIFY_ALL_ISSUES=$(node -e "
  const { sessionTmpPath } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/session-tmp.js');
  console.log(sessionTmpPath(process.env.CLAUDE_CODE_SESSION_ID, 'specify-all-issues.json') || require('path').join(require('os').tmpdir(), 'specify-all-issues.json'))
")
SPECIFY_KEY_FILES=$(node -e "
  const { sessionTmpPath } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/session-tmp.js');
  console.log(sessionTmpPath(process.env.CLAUDE_CODE_SESSION_ID, 'specify-key-files.json') || require('path').join(require('os').tmpdir(), 'specify-key-files.json'))
")
node -e "
  const { extractKeyFiles } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/grouping.js');
  const issues = require('$SPECIFY_ALL_ISSUES').filter((i) => i.state === 'OPEN');
  console.log(JSON.stringify(issues.map((i) => ({ id: i.number, keyFiles: extractKeyFiles(i) }))));
" > "$SPECIFY_KEY_FILES"
```

`work-backend: local-files` (over every file `queryRecords('specs', {})` returns, reference by record id instead of `#N`):

```bash
SPECIFY_KEY_FILES=$(node -e "
  const { sessionTmpPath } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/session-tmp.js');
  console.log(sessionTmpPath(process.env.CLAUDE_CODE_SESSION_ID, 'specify-key-files.json') || require('path').join(require('os').tmpdir(), 'specify-key-files.json'))
")
node -e "
  const { extractKeyFilesSection } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/grouping.js');
  const { queryRecords } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/local-store.js');
  const records = queryRecords('specs', {});
  console.log(JSON.stringify(records.map((r) => ({ id: r.id, keyFiles: extractKeyFilesSection(r.body) }))));
" > "$SPECIFY_KEY_FILES"
```

`"$SPECIFY_KEY_FILES"` is `[{id, keyFiles}]` — feed this into the file→record map, e.g.:

```
src/components/ShoppingList.tsx → #41, #45
src/api/items.ts → #41
src/pages/shopping.tsx → #45, #52
```

Records without a `Key Files` subsection contribute an empty `keyFiles` array and nothing to the map — a record still in `backlog` or `parked` isn't spec-shaped yet, so it has no such section; this is the documented absence case, not an error. "Non-completed" is automatic for local records: `queryRecords(dir, facetFilter)` (`bin/lib/issues/local-store.js`) auto-excludes closed records whenever the caller's `facetFilter` doesn't itself filter on the `closed` key, and this step's `queryRecords('specs', {})` call passes an empty filter, so it hits that default-exclude path — every file the query returns is by definition still open.

This map is used in Step 2 to detect implicit file-based dependencies when creating new sub-issues. If a new sub-issue will touch files that an open record also touches, that's an implicit dependency — even if neither one names the other yet.

### Overlap Analysis

For each major section/feature in the design doc, classify coverage against the open records found above:

| Coverage | Meaning |
|----------|---------|
| **Already exists** | An open record covers this fully |
| **Partial overlap** | An open record covers part of this |
| **Gap** | No open record addresses this |

**For each item with overlap:**

Read `overlap-resolution.md` in this skill's directory and resolve every overlap per its Auto mode (policy lookup) or Interactive mode (batch per-overlap decisions) section — whichever this run's mode selects. Skip the read when every item is a **Gap**.

For **Gap** items, proceed directly to Step 2 (decompose into work units).

On an approved parts list, each approved part is a design section here. A resolution whose outcome would drop, merge, rename or re-size an approved part, or add or remove one of its blockers — `skip` on a part, or a `companion` that adds a unit or a `Blocked by` link to a part — takes `### Approved parts list (checked first)`'s no-gate rule instead of auto-resolving; a resolution that touches no part, such as a link written on the existing record's side only, runs as today.

## Step 2: Decompose into Work Units

Break the design doc into self-contained work units, sized and shaped by the subsections below.

### Approved parts as work units

When `### Approved parts list (checked first)` (Step 1) exited 0, its JSON decides the work units:

- **The units.** The parts in `filing.file` are the work units, in table order: each unit's title is the part's `name`, its `size:` label the part's `size`, its unit slug the part's `slug`, and its blockers the part's resolved `blockers` — `sibling` → that sibling sub-issue's link in Step 4, `issue` → the `owner/name#N` ref as written, `symbolic` → the line `Blocked by: {ref}`, its printed `ref` (`{part name} (left for {owner/name})`) as is. A `symbolic` line names no issue and no resolvable state, so a sub-issue carrying one is created without `ready`; the later repository's run restores it when it writes the `owner/name#N` form. Skip `### Sizing Guidelines`, `### Decomposition Heuristics` (its rewrite-signal check included) and `--granularity`. Implicit Dependency Detection with its file-overlap check, Step 2.6 and Steps 3 to 9 still run, each under Step 1's no-gate rule.
- **Prerequisites from the rows.** Each part in `filing.file` carries `rows`, and its `## Prerequisites` is written from them. A `yes` row is a blocker, written with its `Why`. Each part writes the `Needs` of its own `no` rows from its own `rows` entry into its body, naming `otherPart` (and `otherRepository` when it is another repository), with the sentence that the two are built side by side; the other repository's run writes its own side from the same folder. A part with no rows has its `## Prerequisites` written as today.
- **Other repositories' parts.** Parts in `filing.leftFor` are not filed: Step 9's summary lists each as left for that repository's run, which rewrites its own `symbolic` blockers. Parts in `filing.skipped` are already filed, by a sibling repository's earlier run, and are never filed again.
- **The parent**, when Step 2.6 keeps one, carries `## Worth-it measure` followed by `measure` word for word (`record-creation.md`'s Parent record).

### Part check (approved parts list)

When `### Approved parts list (checked first)` exited 0, run this check in the main thread, after `record-creation-subissues.md`'s Risk flags pre-pass has drafted every unit's body, and before `### Blockers check`: the bodies it settles are the text the blockers check reads.

1. **Units file.** Write it with the Write tool to its own session temp path, separate from the blockers check's units file: one `{name, risk, body, keyFiles}` entry per unit of `filing.file`, built as the blockers check's step 1 builds them, risk judged first. Add each part named in `filing.skipped` as a read-only unit `{name, body, filed}`: `filed` is its `owner/name#N` from `check-approval`'s `parts[].issue` (`filing.skipped` holds names only), and `body` is `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue {N} --repo {owner/name} --raw body`. A failed fetch leaves that unit out, and Step 9's summary names it.
2. **Brief and reader.**

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/design-session.js" brief --folder "{folder}" --reader part-check --units "{units file}"
   ```

   Exit 1 `no-storyboard` → the result line is `Part check: not run — no storyboard`; go on to the blockers check. Exit 1 `no-parts` (every unit is filed, or `filing.file` is empty) → the result line is `Part check: not run — no parts to check`; go on to the blockers check. Any other exit 1, or exit 2 → stop and show it. Otherwise resolve and dispatch one reader with the printed brief per `/claude-tweaks:design`'s `## Model`, a group of one, with `--session-dir "{folder}"`. A `limit` step-down is not asked here: record the gap without asking, the result line being `Part check: not run — readers used`, and go on to the blockers check.
3. **Verdict.** Write the reply verbatim with the Write tool to a session temp file, then run:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/design-session.js" check-parts --folder "{folder}" --units "{units file}" --reply "{reply file}"
   ```

   Exit 1 `malformed-reply` → re-prompt the same agent once with `SendMessage`, using `_shared/subagent-output-contract.md`'s Re-prompt on violation text and the brief's output format, and run `check-parts` again. Still malformed → the result line is `Part check: not run — reply unusable`; tell the maintainer and go on. Exit 1 `reader-not-done` (the reader's status is `NEEDS_CONTEXT` or `BLOCKED`, whatever its findings say) → re-prompt the same agent once with `SendMessage`, then run `check-parts` again. Still not done → the result line is `Part check: not run — reader {status}`; tell the maintainer and go on to the blockers check. Any other exit 1 (`no-frame`, `no-parts`, `no-storyboard`, `symlink`) or exit 2 → stop and show it.
4. **Settle.** Read each finding against its cited source yourself, and when `check-parts` printed `whereUnchecked: true` (the storyboard is not markdown) check each finding's `where` by hand too; its `settle` is the reader's recommendation, not a ruling. Drop a finding you judge a misreading, and list it with its reason in the summary. When the source answers a finding, rewrite this run's part body to agree with it; when the other side is a filed part, only this run's part changes. Put the rest in one batch table (`| # | Part | Against | Where | Part says | Source says | Recommended |`), a recommendation and its reason on every row, then one `AskUserQuestion`: `Apply all recommended (Recommended)` / `Override specific rows`. Write each answer into the part bodies and append it to `design.md`'s `## Decisions` (`by: maintainer`); when an answer departs from the storyboard, correct the storyboard's text too, which no digest covers. Never edit `design.md`'s `## Frame`, `## Approaches` or `## Parts`: `parts.js`'s approval digest covers those three, so an edit turns every later `check-approval` into `digest-mismatch`, on a step 10 resume or another repository's run. A departure from them is recorded in `## Decisions` only.
5. **No human reachable.** Stage the batch as the blockers check's step 6 stages its question; every part a staged row names is held: created without `ready` whatever the blockers check then prints, `none — no blockers table` and `kept` included.
6. **Result line.** `Part check: {checked} parts checked, {changed} changed, {asked} asked`: `{checked}` is `check-parts`' `checked`, which leaves filed units out, `{changed}` counts parts whose body changed, `{asked}` the rows put to the maintainer. Step 9's summary carries it. Write the blockers check's units file (`filing.file` units only, never a `filed` unit) from the settled bodies before the blockers check.

### Blockers check (approved parts list)

When `### Approved parts list (checked first)` exited 0, run this check in the main thread, after `record-creation-subissues.md`'s Risk flags pre-pass has drafted every unit's body and key files, and before the first record is created. Judge every unit's risk first, per that file's Scoring; the create loop uses those risks unchanged. When Steps 3-9 are delegated, the handoff carries every unit's judged `risk`, and the delegated Step 3 takes it as written; the check itself runs before `mechanical-handoff.md`'s dispatch, right after the pre-pass, as the pre-pass itself does.

1. **The call.** When the part check ran, use the units file its step 6 last wrote, from the part check's settled bodies. Otherwise write the units file with the Write tool to a session temp path: `[{name, risk, body, keyFiles: [{path, change}]}]`, one entry per unit. `risk` is the judged risk without its `risk:` prefix. `keyFiles` come from the unit's `### Key Files` bullets: `path` is the bullet's first backticked span, and `change` is `new` or `modify` by the text after the dash (`modify` when it says neither). Then run:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/design-session.js" check-blockers --folder "{folder}" --units "{units file}"
   ```

2. **No table, or a bad call.** Exit 1 (`no-blockers-table`) decides that the folder has no blockers table → print `Blockers check: none — no blockers table`; decomposition runs as today. Exit 2 → stop and show stderr.
3. **Nothing flagged.** Exit 0 with no `flags` and no `uncarried` → every part is created as usual. The result line is `Blockers check: {checked} rows checked, {flagged} flagged — {kept|changed|staged}`, here ending `kept`.
4. **One batched question.** Otherwise render one batch table (`| # | Part | Other part | Kind | Blocks | Flag | Evidence |`, one row per flag, and one row per `uncarried` pair with Flag `not in the blockers table`), name `noKeyFiles` and `unmatched` below it, then one `AskUserQuestion`: `Keep the blockers as approved (Recommended)` / `Change them — the design goes back for a new approval`. One answer covers the whole batch.
5. **Keep or change.** Keep → every part is created as usual and the `uncarried` pairs get no link. Change → create no record and stop with the no-gate stop that names `/claude-tweaks:design {argument}`; the stop message carries the result line ending `changed`, and the check runs again on the re-approved order.
6. **No human reachable.** Stage the question the way `red-team.md`'s write-back step 5 stages a decision-worthy finding, and create without `ready` both parts of every row flagged `collide`, `maybe-code`, `maybe-loose` or `no-overlap`, and both parts of every `high-risk-beside` row. Every other part is created as usual, the units of an `uncarried` pair included. The result line ends `staged`.
7. The check never changes a blocker and never clears `ready` by itself.
8. Step 9's summary carries the result line.

### Sizing Guidelines

Defaults below apply under `--granularity standard` (the default when the flag is omitted). `--granularity fine` tightens Tasks per work unit to 2-4 and Files touched per task to 1-2, for a use case that wants smaller blast radius per sub-issue (an unfamiliar or high-risk surface). `--granularity coarse` relaxes Tasks per work unit to 6-12 and Files touched per task to 1-4, for a well-understood, low-risk refactor where fewer, larger sub-issues reduce coordination overhead. Dependency depth and cross-package scope targets are unaffected by `--granularity` in either direction.

| Criteria | Target (`standard`) |
|----------|--------|
| Tasks per work unit | 3–8 (what `/superpowers:subagent-driven-development` or `/superpowers:executing-plans` will execute) |
| Files touched per task | 1–3 |
| Dependency depth | Max 2 levels (A blocks B blocks C, but not deeper) |
| Cross-package scope | A work unit should touch at most 2-3 packages/modules |

### Decomposition Heuristics

**Check first — rewrite-signal against an existing subsystem.** Resolve `project-maturity` — `MATURITY=$(node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values project-maturity)`. The resolver's schema default is `greenfield`, and a value outside the four-item enum also resolves to `greenfield`; at `greenfield`/`pre-launch`, skip this check entirely. When `early-production` or `established`, scan the design doc's Deliverables/Overview for rewrite-shaped language ("replace," "rewrite," "rebuild," "migrate off," "delete and rebuild") naming a target that appears to already exist in the codebase (per Step 1's file/git-log reads) — not something this same design doc introduces fresh. Step 1's Landscape scan does not itself compute an outside-reference count, so before deciding, run one targeted grep for the named target's identifier across the codebase (excluding its own file) to confirm at least one reference from outside the file itself.

**Blast-radius qualifier (#2703).** A confirmed match doesn't automatically mandate the shape below — its rationale (old path stays working until the new one is verified) assumes a live consumer, which doesn't hold for dev/CI-only tooling. Fall through to the standard five heuristics instead, skipping the mandate, only when the doc's `Surface:` is `infra`/`backend` **and** its stated scope names no runtime consumer beyond this project's own dev/CI tooling (never an external-facing service or user-facing artifact). Narrowing, not weakening: an unclear/ambiguous doc still falls to the mandate below — never guess toward skipping. Otherwise, decompose along a strangler-fig boundary instead of the standard five:

| Maturity | Decomposition shape |
|---|---|
| `greenfield` / `pre-launch` (or missing) | Standard five heuristics, unchanged |
| `early-production` | Two sub-issues — implement the new path behind a flag, then a second sub-issue removing the old path once the flag is validated |
| `established` | Three sub-issues — parallel implementation, cutover, decommission, sequenced so the old path keeps working until cutover is verified |

An ambiguous match (rewrite language present, but neither Step 1's reads nor the targeted grep can confirm outside usage of the named target) falls through to the standard five heuristics below rather than forcing a strangler-fig shape onto something that may not need it. `--granularity` does not apply once this path is taken — the two/three-sub-issue counts above are fixed regardless of `fine`/`coarse`.

Otherwise, split along these natural boundaries (in priority order):

1. **Data layer** — database schema, migrations, data access methods
2. **API / business logic** — endpoints, services, validation
3. **UI / presentation** — components, pages, forms
4. **Infrastructure** — deployment, CI/CD, configuration
5. **Cross-cutting** — feature flags, permissions, monitoring

A design doc about "meal planning improvements" might become:
- Spec 73: Meal planning data layer (schema + data access + migration)
- Spec 74: Meal planning API (endpoints + services)
- Spec 75: Meal planning UI (components + pages)

Each is independently buildable with clear dependencies (73 → 74 → 75).

### What Makes a Good Work Unit

- **Self-contained**: An agent can `/claude-tweaks:build` it without needing context from other uncommitted work
- **Testable**: Has clear acceptance criteria that can be verified
- **Atomic**: Either fully done or not done — no meaningful "50% complete" state
- **Ordered**: Dependencies are explicit and minimal

### What Makes a Bad Work Unit

- Requires another in-progress spec to be half-done first
- Touches every layer (data + API + UI + infra) in a single spec
- Has vague acceptance criteria ("improve performance")
- Would decompose into 15+ tasks

### Implicit Dependency Detection

After decomposing into work units, before creating any records, build the input set — every new work unit plus every open record (from the file reference map in Step 1), each as `{id, keyFiles}` — and write it to this run's session-scoped key-files path (`_shared/session-tmp-root.md`; re-resolved here since a fresh bash invocation does not inherit Step 1's shell variables):

```bash
SPECIFY_KEY_FILES=$(node -e "
  const { sessionTmpPath } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/session-tmp.js');
  console.log(sessionTmpPath(process.env.CLAUDE_CODE_SESSION_ID, 'specify-key-files.json') || require('path').join(require('os').tmpdir(), 'specify-key-files.json'))
")
```

- **Every open record** — invert Step 1's File Reference Map (`file → [record refs]`) into one `{id, keyFiles}` entry per record ref, `keyFiles` being every file that mapped to it. Exclude a record whose body fingerprint matches a unit in this run's list: it IS that unit from a prior partial run — double-entry would fabricate a self-dependency signal and flip Step 2.6's verdict on resume.
- **Every new work unit from this decomposition** — its own `keyFiles` is the file list identified while applying the Decomposition Heuristics and drafting its own Key Files section (Step 1 item 5's codebase pass plus the design doc's Data/API Surface feed this; the same list that will populate the sub-issue's `### Key Files` subsection in Step 3). Use `{design-doc-slug}:{unit-slug}` as `id` — the same slug the fingerprint below uses — since these units have no record number yet. This is each unit's own *scope-only* list — Step 3's cross-reference pass (`record-creation-subissues.md`'s "Cross-reference forward/backward Key Files") adds to it afterward when a sibling unit's Gotchas/Prerequisites forward-references a facet this unit owns (record #490).

```bash
node -e "
  const items = ${WORK_UNIT_KEY_FILES_JSON}.concat(${OPEN_RECORD_KEY_FILES_JSON}); // both assembled above: [{id, keyFiles}]
  require('fs').writeFileSync('$SPECIFY_KEY_FILES', JSON.stringify(items));
"
node -e "
  const { groupByFileOverlap } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/grouping.js');
  const items = require('$SPECIFY_KEY_FILES'); // [{id, keyFiles}] — new work units + open records
  console.log(JSON.stringify(groupByFileOverlap(items).filter(g => g.length > 1)));
"
```

Each returned group of size > 1 is a set of records/work-units sharing at least one file, directly or transitively. Classify each new work unit's group membership:

| Overlap Type | Meaning | Action |
|-------------|---------|--------|
| Grouped with a **not-started** record (no `bot:in-progress`) | Potential conflict — both will modify the same files | Flag for a `Blocked by #N` link in Step 4, or reorder to avoid concurrent modification |
| Grouped with an **in-progress** record (`bot:in-progress`) | Active conflict — concurrent changes to the same files | Flag for a `Blocked by #N` link in Step 4 — wait for the in-progress record to finish |
| Grouped with another **new** work unit from this decomposition | Internal conflict within the batch | Flag the dependency between the two resulting sub-issues for Step 4's linking pass |

**Rail-headroom flag.** For any group whose shared file sits under `plugin/skills/**/*.md`, also read that file's current `wc -c` against `RAIL_BYTES` (52,500 B, the Read-limit rail in `plugin/bin/lib/skill-audit/budgets.js`) and flag the group when that file sits within 10% of it — at or above 47,250 B. This does not compute the group's actual post-change size — no work unit's insertion is drafted yet at decomposition time — it only surfaces the file's current headroom alongside the ordinary overlap row above, so a human or a later `/claude-tweaks:review` pass has the number in front of them before two sequential builds each add a little and the combination quietly crosses the line (`docs/incident-log.md` IL-140).

`work-backend: local-files` carries no bot-state signal (`_shared/work-record.md`: "the local driver carries no bot state") — every group membership with an existing local record collapses to the first row; there's no in-progress distinction available to make.

(Closed records are excluded from the input set entirely — no group they'd appear in needs action.)

On an approved parts list, a flagged link that the part's own `blockers` do not carry would change an approved part, so `### Approved parts list (checked first)`'s rule asks before Step 4 writes it.

On an approved list with a blockers table, a pair of new units that a blockers row carries (a `yes` row, or a `no` row with its `Needs`) is not asked about again; a pair of new units no row carries is the check's `uncarried` and joins its batched question instead of being asked one part at a time. A pair the check carries, settles or stages is left out of the groups passed to Step 4's linking pass, so Step 4 never clears `ready` on it. Overlaps with open records are asked as before.

Present any detected implicit dependencies as part of the Step 9 summary. These are flagged alongside the `Blocked by #N` relationships already noted from Overlap Analysis — both feed the same Step 4 linking pass, which is where the actual links get written, once every record's number exists.

> **Algorithm shared with /claude-tweaks:help:** both /specify and /help call the same `groupByFileOverlap` (`bin/lib/issues/grouping.js`) — /specify runs it at creation time; /help re-runs it at dashboard time to catch new conflicts from records that started building after /specify ran.

> **Why this matters:** `Blocked by #N` captures a logical dependency (B needs A's API); file overlap captures a physical one (both touch the same file). Missing the physical dependency leads to merge conflicts and duplicated work during concurrent builds.

## Step 2.6: Collapse Decision

Decide whether this decomposition gets a parent record at all: 1 work unit always collapses (no parent), 2 units keep a parent only when dependency-ordered, 3+ units never collapse. Read `collapse-decision.md` in this skill's directory for the full rules — the branch table, the ambiguity/early-production parent-keeping cases, the data-source constraint, and the resume-stable unit-set definition.

## Step 2.5: Design Pre-Steps (frontend specs only)

Before creating sub-issue records, run frontend detection and two design pre-steps when the design doc covers a frontend surface — these capture design context (`shape`) and creative direction (`design-intent:`) so the resulting specs carry both forward to `/build` and `/flow`'s polish phase. For the frontend-detection sniff rules, the shape pre-step auto/interactive behavior, and the design-intent question + answer-mapping table, read `design-pre-steps.md` in this skill's directory.

For non-frontend design docs (no frontend signals detected), skip this step entirely — set `surface: backend` (or `infra`) on each generated spec; do not write `design-intent:`.

## Step 2.5d: Diagram Suggestion (all surfaces)

**Unlike Step 2.5, this runs for every surface** — architecture, ER, sequence, and state diagrams help backend and infra specs equally.

Read the `diagram-suggestions` flag from CLAUDE.md per `diagram-suggestion.md`'s Gate section (this skill's directory) — the same gate shaping mode's Diagram suggestion step (`shaping-mode-readback.md`) reads. When the flag is `disabled` or missing, skip this step silently.

When `enabled`, run `diagram-suggestion.md`'s Detection against the design doc text plus the decomposed record titles, and render per its Output format — at most two recommendations, the two strongest matches, nothing when no signal matches.

Place the rendered recommendation(s) in the Step 9 summary under a `### Diagram suggestions` block. Advisory only — see `diagram-suggestion.md`'s Rendering section for the full interactive/headless split; this mode's own `{step-id}` for the headless log line is `Step 2.5d`.

---

## Delegate-or-continue decision (#2700)

Steps 1, 2, 2.6, 2.5, and 2.5d above have resolved. **Decide now, before opening anything else,**
whether the mechanical range (Step 3 onward) continues in this thread or delegates to a subagent —
placed here, before either branch's own files, so a delegating caller never reads (then discards)
the continuing-caller's files first.

**Delegating?** Your complete interface is `mechanical-handoff.md`'s Required-inputs table (this
skill's directory) plus `collapse-decision.md` (already read for Step 2.6) — compose the dispatch
prompt from those two alone. Do **not** open `decomposition-mode-closeout.md`, `record-creation.md`,
`record-creation-subissues.md`, `record-creation-linking.md`, `red-team.md`, or `spec-template.md`
yourself — the delegated subagent reads them independently, so reading them here spends context
on prose it will never execute (#2700).
The Required-inputs table already covers every input Steps 3-9 consume
(work units ← Step 2, collapse ← Step 2.6, dependency graph ← Steps 1-2, design pre-step answers
← Step 2.5, diagram suggestions ← Step 2.5d, design doc, run context) — nothing here is missing.

**Continuing in this same thread?** This branch is unaffected by the above. Continue at Step 3 in `decomposition-mode-closeout.md`
(this skill's directory) — record creation and linking, the
multi-persona red-team dispatch, record self-review, deletion of consumed artifacts, and the
Step 9 summary/commit.
