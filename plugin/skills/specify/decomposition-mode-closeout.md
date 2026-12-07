# Specify — Decomposition Mode, Steps 3-9 (record creation through completion)

Continues `decomposition-mode.md` in this same directory — that file's interactive Steps 1, 2,
2.6, 2.5, and 2.5d resolve the decomposition shape, the collapse decision, and (for frontend
specs) design intent. This file picks up from there: record creation, linking, the multi-persona
red-team pass, self-review, deletion of the consumed design doc, and the Step 9 summary/commit —
every step from here on is mechanical, safe for a subagent dispatched via `mechanical-handoff.md`'s
canonical dispatch prompt to run unattended having read only this file. Step numbering matches
`decomposition-mode.md`'s own numbering exactly (Steps 1-9 together, unchanged across the split —
originally #611's Step 4/5 boundary, moved to the interactive/mechanical boundary at #832), so a
cross-reference naming a step by number still resolves regardless of which of the two files it
lands in.

---

## Step 3: Create the records

When Step 2.6 kept the parent, records are created **parent-first**: the parent's number has to exist before any sub-issue can link to it. Under collapse (Step 2.6), there is no parent — every produced record is created independently, using deterministic fingerprints for idempotent resume across partial or concurrent runs exactly as today. **Decomposition mode only** — shaping mode never reaches this step. Read `record-creation.md` in this skill's directory for the Idempotency (resume path) map and Parent record creation (skipped under collapse), then `record-creation-subissues.md` (#1346's split) for Sub-issue creation — including the origin-set carve-out where a 1-unit collapse's "create" is an in-place write onto the origin record (body composition — including the `Visual-reference:` line when Step 2.5b-ii accepted a variant — Type, Scoring, Ceremony, slug/fingerprint derivation, and both drivers' write calls), plus write-path resilience and the body size ceiling.

## Step 4: Link and order

Every record this run is going to create now has a number (a parent's, under a kept parent; every unit's own, under collapse). This pass wires the relationships between them and absorbs the last of the design doc's context, before Step 7 (on the approved branch the design folder is kept, never deleted) deletes it. Read `record-creation-linking.md` in this skill's directory (#1346's split of `record-creation.md`) for the full procedure: Linking (branches on driver and `work-links`), and Decision Rationale / Assumptions / Cross-Spec Promises absorption.

**Approved parts list (Step 2's approved branch) — write back the earlier repositories' symbolic blockers.** After linking, for each `filing.writeBack` entry `{ issue, waitsOn, line }`, replace the entry's `line`, the exact text the earlier run wrote, in that issue's body with `Blocked by {thisRepository}#{N}` (`{N}` the sub-issue this run filed for `waitsOn`). That issue was created without `ready` because of its symbolic line: once all its entries are replaced, add `ready` back only when `node "${CLAUDE_PLUGIN_ROOT}/bin/ready-gate.js"` exits 0 on the composed body (written to a session temp file first); on exit 1 `ready` stays off; on exit 2 the write-back fails for that issue, which Step 9's report names with its number; an issue this check keeps without `ready` is named in Step 9's summary with its number and the reason. The reason is the printed `reasons`, and the gate covers the symbolic line, an Open Questions section and an unresolved `<!-- ambiguity:` marker alike. Under `github-issues` that is one `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue {n} --repo {owner/name} --json body` read and one `gh issue edit {n} --repo {owner/name} --body-file` write per issue (with `--add-label ready` when `ready` comes back), the body composed whole and written once; `{n}` and `{owner/name}` come from the entry's `issue`. A line that is not there is left alone and named in Step 9's summary. Under `local-files` there is no other repository's store to edit, so each entry is listed in Step 9's summary instead, with the `ready` it would restore.

---

## Step 5: Multi-Persona Red-Team

Before deleting the design doc (on the approved branch the design folder is kept, never deleted), dispatch persona-instantiated agents in one parallel batch per sub-issue record — not the parent, which is never built directly — to surface ambiguities, gaps, and unstated assumptions. **Persona count depends on the sub-issue's own `ceremony:*` label** (stamped in Step 3): `ceremony:fast-lane` dispatches **one** persona (Skeptical Reviewer only); `ceremony:standard` dispatches all **three** (Implementer / Maintainer / Skeptical Reviewer), unchanged from before. See `red-team.md` for which persona(s) to dispatch for each tier.

**Freshly-created sub-issues only.** Skip this dispatch for a sub-issue resumed via Step 3's Idempotency map whose fetched body already shows zero unresolved `<!-- ambiguity: -->` markers and no `## Open Questions` section — that sub-issue completed red-team and self-review in a prior run, and re-dispatching would duplicate findings against content already resolved. Dispatch normally for every sub-issue actually created in this run, and for any resumed sub-issue that still carries unresolved markers or an open `## Open Questions` table from an interrupted prior run.

Each agent's input is a record reference, never inlined content: `work-backend: github-issues` — the sub-issue's number plus a `gh-read.js issue` read instruction; `work-backend: local-files` — the sub-issue's record file path. Never both in the same dispatch. Findings are written **back into the record body** — inline `<!-- ambiguity: ... -->` HTML comments next to flagged sentences, or rows in an appended `## Open Questions` table — via compose-then-write-once, the same discipline every write in this skill uses, after the per-persona dedup and severity floor in `red-team.md`'s write-back procedure. A decision-worthy finding (critical, or one whose resolution would change the sub-issue's Deliverables/Acceptance-Criteria scope) is staged for the Review Console with the sub-issue's `ready` cleared, rather than left for Step 6 to self-resolve. No mid-flow prompt — Step 6 Self-Review picks up everything below that bar.

**Delegated subagent with no run directory (`mechanical-handoff.md`'s dispatch, no Review Console to stage into).** `red-team.md`'s write-back step 5 asks the human when no run directory resolved, but a delegated subagent has no human to ask. Leave the finding as the inline `<!-- ambiguity: ... -->` marker (or `## Open Questions` row) it already is, with `ready` cleared as step 5 already requires, and report it in Step 9's `### Staged for caller` section (below) instead of a stage write. Plain interactive `/specify` is unaffected: it still asks per `red-team.md`. The caller resolves each row with `bin/resolve-ambiguity.js` (#2699) — see Step 9's template for the exact fields it needs.

Read `red-team.md` in this skill's directory for the dispatch prompt (Template A block must remain inlined verbatim in the dispatch prompt at runtime per the Subagent Contract), the persona lens questions, and the write-back procedure.

---

## Step 6: Record Self-Review

Before deleting the design doc (on the approved branch the design folder is kept, never deleted), look at every record you wrote with fresh eyes — including the red-team findings just written in Step 5. Fix issues inline — no subagent, no separate review pass. This is also the last chance to catch content the design doc captured but no sub-issue implements.

"Wrote" means created or edited in this run. A sub-issue resumed via Step 3's Idempotency map, skipped by Step 5 (already clean), and unedited this run needs no fresh pass — its prior run completed one. Scope checks 1-5 below to sub-issues this run created, plus any resumed one Step 5 dispatched against or Step 4's linking edited.

> **Parallel execution (conditional):** When N ≥ 3 sub-issue records are produced, run scope and ambiguity checks concurrently — `gh issue view` per sub-issue under `work-backend: github-issues`, `Read` per record file under `work-backend: local-files` — plus `Grep` over the fetched bodies for placeholder patterns.

1. **Placeholder scan** — search for the failure patterns in `spec-template.md`'s "No Placeholders" section, over every record body (every sub-issue, plus the parent when Step 2.6 kept one). Any `TBD`, vague acceptance criteria, undefined types, "standard error handling", or "similar to sub-issue N" — fix them now. Also confirm every `<!-- ambiguity: ... -->` marker Step 5's red-team wrote has been resolved and **deleted**, with one exception: a marker whose finding Step 5 staged for the Review Console stays — that sub-issue's `ready` is already cleared, and its resolution is the console's decision, not this step's. On every sub-issue that remains `ready`, zero may remain: a `ready` sub-issue still carrying one fails `_shared/work-record.md`'s spec-shaped structural check, which treats `<!-- ambiguity:` as an unresolved placeholder marker exactly like `TBD`/`TODO`.
2. **Internal consistency** — across the sub-issues in this decomposition, do referenced types, model names, and endpoint signatures match? A function called `clearLayers()` in sub-issue 42 but `clearFullLayers()` in sub-issue 43 is a bug.
3. **Scope check** — is each sub-issue genuinely a single work unit (3-8 tasks)? If one is doing two things, split it now. If two are doing the same thing, merge them. On the approved branch this check does not apply to approved parts: a scope concern on a part goes through `decomposition-mode.md`'s no-gate rule, which the dispatch prompt's `Approved parts` line states, and the part stays as approved.
4. **Ambiguity check** — could any acceptance criterion be interpreted two different ways? Pick one and make it explicit.
5. **Design-doc coverage** — re-read the design doc with each sub-issue open. If you find a requirement the doc captured but no sub-issue implements, add it to the right sub-issue now — the doc is about to be deleted in Step 7 (kept on the approved branch).

When all five checks come back clean, proceed to Step 7. No need to re-review after fixing.

<!-- plan-at-specify:start -->
**Planning at specify (#6057).** Under `work-backend: github-issues` only, resolve `plan-at-specify` once: `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values plan-at-specify`. Only when it prints `on`, and only in specify's own session, read `planning.md` in this skill's directory and run its `## Decomposition` entry now, before Step 7. A subagent whose dispatch prompt says its caller plans skips this paragraph: `mechanical-handoff.md`'s caller runs the entry after the handoff returns. Step 9's summary then carries the `### Planning` section that entry names. Any other backend, any other output, or a failed call skips this paragraph and decomposition runs as written. Relay a stderr warning the call prints, which names a conflict with `planning-decisions`, as a one-line notice.
<!-- plan-at-specify:end -->

---

## Step 7: Delete Consumed Artifacts (only when fully decomposed)

The design doc has served its purpose **once every phase has been decomposed into sub-issue records and Step 6 Self-Review has confirmed coverage**. Behavior depends on the phase target:

| Decomposition mode | Delete design doc? |
|---|---|
| Approved parts list (Step 2's approved branch) | **No** — the design folder is kept, since it holds the evidence and the notes. Mark each part this run filed `{thisRepository}#{N}` and each part in `filing.leftFor` `left for {owner/name}` (never a part in `filing.skipped`): write the marks to a session temp JSON file with the Write tool and run `mark-filed`; Step 9's `git add` stages the marked `design.md`. |
| No `phase-N` argument; doc has 0 phase sections (single-phase) | Yes — fully consumed |
| No `phase-N` argument; doc has N phase sections; all decomposed in this run | Yes — fully consumed |
| `phase-N` argument; only that phase decomposed | **No** — design doc retained for remaining phases. Add a `## Phase N: Specified` marker after the phase heading instead, listing the record numbers it produced. |
| `phase-N` argument; this was the last un-specified phase | Yes — fully consumed (run delete after marker bookkeeping confirms all phases marked) |

The marks file is one JSON object, `{ "{part name}": "{owner/name}#{N}" | "left for {owner/name}" }` (`{N}` the numeric record id under `local-files`); each mark names the part's own repository. The file is written at the path `node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value design-marks.json` prints, then:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/design-session.js" mark-filed --folder "{folder}" --marks "{marks file}"
```

Exit 1 (an unknown or conflicting mark) writes nothing: fix the marks and rerun. Exit 2 is a bad marks file or a symlinked `design.md`: stop and show stderr. The `git rm` block below does not run on this branch, and Step 7 makes no commit of its own: Step 9's commit stages the marked `design.md`.

```bash
# Full decomposition (all phases or single-phase):
git rm docs/superpowers/specs/YYYY-MM-DD-{topic}-design.md

# Partial decomposition (phase-N only): commit the marker, keep the doc
git add docs/superpowers/specs/YYYY-MM-DD-{topic}-design.md
git commit -m "Mark phase-{N} specified in design doc"
```

When fully consumed, do NOT keep these around. They create dangling references and stale artifacts. The sub-issue records are the durable artifact.

(Step 8 — the old backlog-entry deletion — is retired: a captured record is shaped in place, so there is nothing to delete.)

---

## Step 9: Summary and Commit

Present a summary. The `Collapse outcome` line below renders in every decomposition run, collapse taken or not — not only when a parent was skipped:

```markdown
## Specification: {design doc topic}

### Work Units Created
| Record | Title | Type | Blocked by | Est. tasks |
|--------|-------|------|------------|------------|
| {ref} | {title} | {type} | {refs or —} | {count} |

**Collapse outcome:** {parent kept | collapsed: 2 units, independent | collapsed: 1 unit} — {one-line reason, e.g. "no `Blocked by` or internal-conflict signal between the two units" / "single work unit, no parent needed"}

### Part check (optional — render only on the approved branch)
Part check: {checked} parts checked, {changed} changed, {asked} asked

### Blockers check (optional — render only on the approved branch)
Blockers check: {checked} rows checked, {flagged} flagged — {kept|staged}

### Existing Records Modified
- {ref} "{title}" — {what was added/changed}

### Artifacts Removed
- Design doc: `docs/superpowers/specs/{filename}` (absorbed into the records this run produced)

### Left for another repository (optional — render only on the approved branch, when `filing.leftFor` is not empty)
- {part name} — left for {owner/name}; copy the design folder, as this step commits it, into that repository's checkout and rerun `/claude-tweaks:design {argument}` there: it resumes at step 10

### Teardown (optional — render only when the check below finds the branch net-empty)
{one paste-ready line, see below}

### Diagram suggestions (optional — render only when Step 2.5d emitted any)
- {one or two `**Diagram suggestion:** …` blocks emitted by Step 2.5d}

### Staged for caller (optional — render only when a decision-worthy finding was left unresolved)
| Record | Flagged text | Suggested resolution |
|--------|-------------|----------------------|
| {ref} | {the whole `<!-- ambiguity: ... -->` comment, or the whole `## Open Questions` table row, verbatim — never just the flagged sentence, which leaves the marker behind} | {the resolution the red-team persona proposed, or "—" if none was proposed} |
```

The `Part check:` line reads `Part check: not run — {reason}` when the part check did not run (`no storyboard`, `no parts to check`, `readers used`, `reply unusable` or `reader {status}`); below it, name each filed part whose body could not be fetched and each finding dropped as a misreading, with its reason. The `Blockers check:` line reads `Blockers check: none — no blockers table` when the check printed that.

**Under the approved branch** (`{argument}` is `check-approval`'s `designSlug` with each `-` read as a space, which slugs back to the same design folder) the summary's Artifacts line reads `Design folder kept: {path} (parts marked filed)` in place of `### Artifacts Removed`, and the Actions Performed row `Deleted design doc` reads `Marked design folder`. The `### Left for another repository` block lists each part in `filing.leftFor` with its repository and the rerun line `/claude-tweaks:design {argument}` (in that repository's checkout, from a copy of the folder as this step commits it; its `status` reads that repository, finds the part marked `left for` it and resumes at step 10), and the summary also names each `filing.writeBack` line Step 4 did not find, each issue whose `ready` Step 4 kept off (`{owner/name}#{n} — ready stays off: {each of the gate's printed `reasons`} remains`), each issue whose write-back failed on `ready-gate.js` exit 2 (`{owner/name}#{n} — write-back failed: "{the gate's stderr line}"`), and under `local-files` each entry it listed instead of editing. With an empty `filing.file` the summary says nothing was filed here and lists the left and skipped parts.

**Resolving a `### Staged for caller` row.** Decide the resolution (an `AskUserQuestion` call or your own judgment), then apply it with `bin/resolve-ambiguity.js`, one row at a time, since each row re-fetches the body the previous one wrote. `{n}` below is the bare issue number: `#{n}` would start a bash comment.

```bash
RA_BODY="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value resolve-ambiguity-body.txt)"
RA_MARKER="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value resolve-ambiguity-marker.txt)"
RA_RESOLUTION="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value resolve-ambiguity-resolution.txt)"
RA_OUT="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value resolve-ambiguity-out.txt)"
node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue {n} --raw body --fresh > "$RA_BODY" && echo "$RA_MARKER $RA_RESOLUTION"
```

Write the row's Flagged text to `$RA_MARKER` and your resolution to `$RA_RESOLUTION` with the Write tool, never through the shell, because record text carries backticks, `$` and quotes a shell would run or rewrite. For an Open Questions row, first fold its answer into the right section of `$RA_BODY`, then use an empty resolution file: that deletes the row, and the section goes with its last row. Then apply and write back:

```bash
RA_BODY="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value resolve-ambiguity-body.txt)"
RA_MARKER="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value resolve-ambiguity-marker.txt)"
RA_RESOLUTION="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value resolve-ambiguity-resolution.txt)"
RA_OUT="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value resolve-ambiguity-out.txt)"
node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-ambiguity.js" "$RA_BODY" --marker-file "$RA_MARKER" --resolution-file "$RA_RESOLUTION" --out "$RA_OUT" && gh issue edit {n} --body-file "$RA_OUT"
```

Exit 3 means the text is not in the body, or occurs more than once: nothing was written and the `&&` skips the write-back, so re-read the body and pass the whole comment or row. Exit 2 is a malformed call or an unreadable or unwritable file. Add `ready` back (`gh issue edit {n} --add-label ready`) only when the CLI printed `"readyRestorable":true`, the ready-grant gate's verdict (`readyGate`, the gate `bin/ready-gate.js` runs), meaning the body passes the spec-shaped check `ready` asserts (`_shared/work-record.md`), no `## Open Questions` heading is left, and no `Blocked by: … (left for …)` line remains (a part left for another repository keeps `ready` off until that repository's run rewrites the line). The CLI is a pure local transform: without `gh`, fetch and write back with the MCP `issue_read`/`create_or_update_file` equivalents, and under `local-files` copy the record's body (`local-store.js`'s `readRecord`) into `$RA_BODY`, then write the CLI's output back with `writeRecord`, setting `facets.stage` to `ready` in that same call only when `readyRestorable` is `true` (the mirror of how `red-team.md`'s step 5 cleared it).

`{ref}` is `#{N}` under `work-backend: github-issues`, the bare record id under `local-files` — same convention as Step 1's Overlap Analysis (`overlap-resolution.md`).

**`needs:definition` origin closure.** When `$ORIGIN_RECORD_NUM` is set (this run was reached via the `needs:definition` redirect — `specify/SKILL.md`'s Resolve-the-input case 1), what happens to the origin record depends on this run's collapse decision (Step 2.6):

- **Parent kept, or 2-unit collapse** — every unit this run produced is a record distinct from the origin. Close the origin now, using the same number list the Work Units Created table above already assembled: post a comment on `$ORIGIN_RECORD_NUM` in that table's own list format, "Superseded by decomposition: #{ref1}, #{ref2}, ..." (`work-backend: github-issues`: `gh issue comment "$ORIGIN_RECORD_NUM" --body "..."` then `gh issue close "$ORIGIN_RECORD_NUM"`; `local-files`: append the note to the record body and mark it closed via `local-store.js`). This is unchanged from before collapse existed, for the parent-kept case; the 2-unit-collapse case closes the origin the identical way, just naming two ordinary records instead of a parent plus two leaves.
- **1-unit collapse** — the single work unit and the origin are the same thing, so there is no second record to point the origin at and **this step closes nothing**. Step 3 already ran its origin-set carve-out to shape the origin record in place as that unit's own create — body plus `{design-doc-slug}:{unit-slug}` fingerprint, `record-creation-subissues.md`'s Sub-issues section (#1346's split of `record-creation.md`) — so Steps 4-7 all ran against a real, existing record. The origin is never closed in this branch; it lives on, now shaped.

When `$ORIGIN_RECORD_NUM` is unset (every other entry path — cases 2-5), this whole paragraph is a no-op, unchanged from before.

### Actions Performed

| Action | Detail | Ref |
|--------|--------|-----|
| Operational | {parent kept: "Created parent record {parent-ref} + {N} sub-issue records"} / {2-unit collapse: "Created 2 independent records (no parent), cross-linked via `**Related:**` — {ref1}, {ref2}"} / {1-unit collapse, `$ORIGIN_RECORD_NUM` set: "Shaped origin record {ref} in place (no new record created)"} / {1-unit collapse, `$ORIGIN_RECORD_NUM` unset: "Created 1 standalone ready record (no parent) — {ref}"} | `{hash}` (local-files) / `—` (github-issues — creates already landed via API, no commit) |
| Operational | Deleted design doc | `{hash}` |

**Commit whatever this run wrote to disk — the skill's terminal action, run whether or not anything ends up staged.** This covers only artifacts that are files: the design-doc deletion/marker from Step 7 (on the approved branch, the marked `design.md`), and — under `work-backend: local-files` — the sub-issue record files (plus the parent's, when Step 2.6 kept one) plus Step 4's linking edits, composed and written across Steps 3-4 but not yet committed. A clean `github-issues` run has nothing to commit for the records themselves — every create and edit already landed via the API in Steps 3-5, the same no-commit case Shaping mode documents — **except** any sub-issue (or the whole batch, if a kept parent itself fell back) that Step 3's write-path resilience wrote to `local-store.js` after a `gh` failure; that file needs this commit exactly like a `local-files` record does. A full (non-`phase-N`) decomposition may therefore have nothing staged beyond the design doc's `git rm`; a `phase-N` run already committed its own marker back in Step 7, so it may have nothing staged at all. None of this affects durability — a sub-issue is durable the moment its create/write call lands, not when this step commits it. What used to be true of spec files no longer applies: sub-issues don't need to exist in committed history before a pipeline can run them; `/claude-tweaks:flow #N` (or a local record id) materializes a sub-issue into a build-time file only when a pipeline actually runs it (spec 20's contract), independent of this commit.

```bash
git add specs/ docs/   # local-files driver: record files (sub-issues + any kept parent) + link edits; docs/: design-doc removal/marker, or the marked design.md on the approved branch
git status --porcelain   # empty is a valid outcome (github-issues, or a phase-N run) — commit only if something is staged
git commit -m "{message describing the sub-issues created}"   # skip when nothing is staged
git log --oneline -1   # verify it landed when a commit was made (see _shared/git-discipline.md)
```

By the time Next Actions renders, any commit from this step has already happened.

**Net-empty teardown line (#613).** Once the commit above lands (or confirms nothing to stage), check whether this run's own design-doc deletion left the current branch net-empty vs. its own fork point — the canonical shape when a scratch worktree/branch existed only to carry the design doc through decomposition, invisible to `/tidy`'s merged-only worktree scan (`tidy/scan-procedures.md`'s net-empty override, `tidy/step-6-auto.md`'s Delete row). Run the same check `tidy/step-6-auto.md`'s "Net-empty branches (#613)" section defines, canonically, for the paired case — that section, not this one, is the statement of record for the procedure (`_shared/integration-branch.md`-resolved `{base}`, `git diff --quiet "$(git merge-base {base} HEAD)" HEAD`, and a `merge-base` failure falling through as non-zero, never mistaken for net-empty) — applied here with `HEAD` standing in for `{branch}`. Exit 0 (no diff) → render the Teardown section above with one paste-ready line: `git branch -D {branch}` when this run ran directly on the checkout, or `git worktree remove {worktree-path} && git branch -D {branch}` when it ran inside a linked worktree (detect via `worktree-detect.js`'s `isLinkedWorktree`, `_shared/integration-branch.md` rank 5's snippet). Never run this line — Step 9 only prints it. Non-zero (real content) → omit the Teardown section entirely.
