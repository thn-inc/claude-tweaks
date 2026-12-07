# Owner's Captures Kept — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person's stub `/claude-tweaks:capture` is born `parked` and stays out of every headless shaping path until a person runs `/claude-tweaks:specify #N`.

**Architecture:** Skill-prose change only. The owner-capture predicate is stated once in `capture/SKILL.md` and cited elsewhere. `parked` keeps one meaning, "deliberately on hold". A parked record with a trigger is a deferral; one with no trigger is a kept task. Readers that need the distinction (tidy Shape 2) branch on whether a trigger is present. Attention leaves out every parked record.

**Tech Stack:** Markdown skill files; `node --test` conformance suites that read live prose (house pattern: `tests/capture-born-ready-ceremony-conformance.test.js`, helper `tests/helpers/read-skill.js`'s `readText`).

**Spec:** `.claude-tweaks/pipelines/2026-12-07T094328-spec-6797/work/6797-spec.md` (record #6797)

Scope keywords: owner capture, kept task

## Global Constraints

- No new label. `plugin/skills/_shared/label-bootstrap.md` is not edited.
- No change to the Shaped-body branch (still born `ready`), to deferral stubs (still unstaged), or to the health skills' filings.
- Rail: `RAIL_BYTES` is 52,500 B (`plugin/bin/lib/skill-audit/budgets.js`). Base sizes: `capture/SKILL.md` 46,147 B (6,353 B headroom); `_shared/work-record.md` 46,513 B (5,987 B); `tidy/step-1-records.md` 41,497 B; `backlog/attention-mode.md` 29,855 B. Keep each addition under ~1,200 B. State the predicate once, in `capture/SKILL.md`, and cite it everywhere else.
- Commit subject style: `{Verb} {what} — {detail}`. No attribution lines.
- Risk flag `auth`: Task 3 carries its proof.

## Acceptance criteria coverage

AC1, AC2, AC3 and AC9 are covered by Task 1. AC5 and AC6 are covered by Task 2. AC4 and AC7 are covered by Task 3. AC8 is covered by Task 3 Step 6 (the controller writes it into the PR body; the build never runs the command).

## Review Focus

1. An agent's stub that carries only `--defer-reason=` (no `--source`/`--origin`) must NOT be parked. Task 1's test pins `--defer-reason=` and `Defer-reason:` in the predicate.
2. A `--source intake` batch (the owner's dump) must be parked per entry. Task 1's test pins `intake` in the predicate and the batch-mode citation.
3. Capture's `autonomy`-gated chain into `specify --chained` must not fire on an owner capture, because this repo runs `unattended`. Task 1's test pins the skip sentence.
4. A trigger-less parked record must not get tidy's "Re-evaluate or delete" at any age. Task 2's test pins the new Shape 2 row.
5. A kept capture carrying `needs:definition` must not appear in `/backlog attention`. Task 2's test pins the `parked` exclusion in the `needsRecords` filter.

---

### Task 1: Capture stamps `parked` on an owner capture

**Review risk:** high

**Files:**
- Modify: `plugin/skills/capture/SKILL.md`. Edit the line-20 "Backlog vs parked" note, the line-64 "Never stamp" sentence, and the chain's "Skip entirely" paragraph (about line 79). Add `--label parked` beside the `needs:definition` append (about line 285), add the `parked` bootstrap beside the `needs:definition` bootstrap (about line 192), and add a `stage: 'parked'` line beside the local-files `needsDefinition` line (about line 329).
- Modify: `plugin/skills/capture/batch-mode.md`, Per-entry loop paragraph.
- Modify: `plugin/skills/_shared/work-record-permission-matrix.md`, the `| **\`/capture\`** |` row.
- Modify: `plugin/skills/_shared/work-record.md:530`, the `/capture` role row.
- Test: `tests/capture-owner-kept-conformance.test.js` (create).

**Interfaces:**
- Produces: the paragraph heading `**Owner capture (born \`parked\`).**` in `capture/SKILL.md`. Tasks 2 and 3 cite it as "`capture/SKILL.md`'s Owner capture paragraph".

- [ ] **Step 1: Write the failing test.** `tests/capture-owner-kept-conformance.test.js`, using `readText` and a whitespace `collapse` as in `capture-born-ready-ceremony-conformance.test.js`. Tests:
  - `owner capture predicate is stated once in capture/SKILL.md with every producer signal`: the collapsed SKILL.md contains `**Owner capture (born \`parked\`).**` exactly once. The paragraph that starts there (up to the next blank line) contains each of `\`--source\` other than \`intake\``, `\`--origin=\``, `\`Origin:\``, `\`--defer-reason=\``, `\`Defer-reason:\``, `stub`, and `/claude-tweaks:specify #N`.
  - `github-issues filing appends --label parked and bootstraps it for an owner capture`: SKILL.md contains `Append \`--label parked\`` the `parked` triple copied verbatim from `_shared/label-bootstrap.md` (`["parked", "Stage: deliberately on hold until its trigger fires (milestone due or watched path change)", "2EA44F"]`; the test reads the triple from that file and asserts SKILL.md contains it).
  - `local-files filing sets stage parked for an owner capture`: SKILL.md contains `stage: 'parked'`.
  - `the born-ready chain never fires on an owner capture`: the collapsed SKILL.md contains `**Skip entirely for an owner capture**`.
  - `the never-stamp sentence no longer forbids parked on every stub`: the collapsed SKILL.md does not contain `Never stamp a scoring, \`parked\`, \`auto:*\`, or \`bot:*\` label on a fresh **stub** capture`.
  - `batch mode cites the owner-capture predicate per entry`: `batch-mode.md` contains `Owner capture` and `per entry`.
  - `permission matrix /capture row adds parked on an owner capture only`: the row split on ` | ` gives [0] actor, [1] Adds, [2] Removes, [3] Never; Adds (index 1) contains `\`parked\` (**only** on an owner capture`. Never (index 3) no longer starts with `\`parked\`, \`auto:*\`, \`bot:*\` — always`. The existing substring `scoring, \`ceremony:*\` and \`ready\` on the **new record** of any **stub** filing` stays.
- [ ] **Step 2: Run it.** `node --test tests/capture-owner-kept-conformance.test.js`. Expected: FAIL on every test.
- [ ] **Step 3: Edit the prose.** Put the Owner capture paragraph right after the line-64 paragraph and make it the only definition. Its copy: `**Owner capture (born \`parked\`).** A **stub** filing with no producer signal — no \`--source\` other than \`intake\`, no \`--origin=\`, no \`Origin:\` line, no \`--defer-reason=\` and no \`Defer-reason:\` line — is an owner capture: a person's idea, kept until they submit it. It is filed \`parked\` with no trigger, which every headless shaping path skips, and leaves that state when a person runs \`/claude-tweaks:specify #N\`. Any producer signal leaves the filing unstaged, as before (an agent's deferral still enters the drain); the Shaped-body branch is unchanged.`
  Rewrite the line-64 "Never stamp" sentence so `parked` is allowed on an owner capture. Rewrite the line-20 note: a person's capture lands `parked`, and a producer's lands in backlog. Put the chain's `**Skip entirely for an owner capture**` sentence beside the `needs:definition` skip. Add the label append, bootstrap and facet edits to the filing code. The stub branch types its labels by hand (`--label by:capture`, `type:$TYPE`, `needs:definition`), and `compose-record.js`'s printed `labels` are applied only on the Shaped-body branch. So the stub's `parked` is one more typed `--label parked`, not a `recordPayload({ parked: true })` field. The label set is the same either way, and the stub payload is unchanged. The gh-failure fallback (a local `createRecord` with `unsynced: true`) carries `stage: 'parked'` too, and Task 2 keeps the later Sync from adding a trigger to it. Apply the edit to the permission-matrix row and the work-record.md:530 role row (`Files raw backlog records (\`by:capture\`, Type only; an owner capture also \`parked\`)`). Add one sentence to batch-mode.md's Per-entry loop: the Owner capture predicate applies per entry, so a `--source intake` batch files every stub entry `parked`.
- [ ] **Step 4: Run it.** `node --test tests/capture-owner-kept-conformance.test.js tests/capture-born-ready-ceremony-conformance.test.js tests/deferral-gate-conformance.test.js tests/capture-absorb-default.test.js tests/capture-native-branch-guard-shapes.test.js`. Expected: PASS. Then `wc -c plugin/skills/capture/SKILL.md plugin/skills/_shared/work-record.md`: both must be below 52,500.
- [ ] **Step 5: Commit.** `git add` the four prose files and the test, then `git commit -m "Born-park an owner's stub capture — capture stamps parked, skips the chain"`.

### Task 2: Nothing wakes or nags a kept task

**Review risk:** high

**Files:**
- Modify: `plugin/skills/tidy/step-1-records.md`, the Shape 2 table (about lines 112-119).
- Modify: `plugin/skills/backlog/attention-mode.md:60` and the Step 1 prose at lines 15-22.
- Modify: `plugin/skills/tidy/actions-github-issues.md:199` (Sync to GitHub, the parked branch).
- Test: `tests/owner-kept-no-nag-conformance.test.js` (create).

**Interfaces:**
- Consumes: "`capture/SKILL.md`'s Owner capture paragraph" (Task 1).

- [ ] **Step 1: Write the failing test.** Tests:
  - `tidy Shape 2 keeps a trigger-less parked record at any age`: `step-1-records.md`'s Shape 2 section (from `### Shape 2` to `### Shape 3`) has a table row starting `| No trigger at all (no milestone, no \`**Watched paths:**\` line, no \`Trigger:\` line) — a kept task` whose recommendation cell contains `Keep, at every age`. The section also contains `Neither staleness row applies`.
  - `tidy Shape 2 still judges a triggered record by staleness`: the existing `| Neither trigger met, \`Stale\`` row remains, so deferrals keep today's behavior.
  - `tidy Shape 2 reads a trigger before calling a record kept`: the Shape 2 section contains `The no-trigger row applies only when none of the three trigger markers is present; a record carrying a \`Trigger:\` or \`**Trigger:**\` line, however vague, takes the prose-only row`.
  - `sync keeps a trigger-less parked local record trigger-less`: `tidy/actions-github-issues.md` contains `A parked local record with no \`**Trigger:**\` or \`**Watched paths:**\` line is a kept task: sync it \`parked\` and add no milestone or trigger`.
  - `attention leaves parked records out of the needs set`: `attention-mode.md` contains `const needsRecords = records.filter((r) => r.labels.some((l) => l.name.startsWith('needs:')) && !r.labels.some((l) => l.name === 'parked'));`.
  - `attention prose says why`: the Step 1 prose contains `a record carrying \`parked\` is left out of the \`needs:*\` set`.
- [ ] **Step 2: Run it.** `node --test tests/owner-kept-no-nag-conformance.test.js`. Expected: FAIL.
- [ ] **Step 3: Edit the prose.** Add the Shape 2 row above "Neither trigger met, not yet `Stale`", plus one sentence after the table: a kept task is the Owner capture paragraph's record; it waits for a person to submit it; it is never re-evaluated on a timer; a drop is proposed only on evidence (already shipped, a duplicate) and taken by a person. After the table, add the precedence sentence pinned above. Change the attention filter line and the Step 1 prose. In `actions-github-issues.md:199`, add the pinned sentence right after "For a parked record, judge the trigger the same way Defer above does". The sentence is an exception to that rule, not a rewrite of it. Do not touch `botParkedRecords`: `bot:parked` is a different label.
- [ ] **Step 4: Run it.** `node --test tests/owner-kept-no-nag-conformance.test.js tests/tidy-scan-dispatch-conformance.test.js tests/backlog-attention-rows.test.js tests/tidy-needs-worklist-rule.test.js tests/needs-worklist-rule-cross-consumer.test.js tests/node-e-snippet-syntax.test.js`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Keep a trigger-less parked record quiet — tidy keeps it, attention skips parked"`.

### Task 3: One meaning of `parked`, two forms, documented and pinned

**Files:**
- Modify: `plugin/skills/_shared/work-record.md:28-29`, the **parked** bullet.
- Modify: `plugin/skills/help/context-flow.md:147`.
- Test: `tests/owner-kept-parked-meaning-conformance.test.js` (create).

Proof(auth): `parked` still blocks headless authority after this change, unchanged. `plugin/skills/specify/next-mode.md`'s `EXCLUDE` set contains `'parked'` and `plugin/bin/lib/issues/build-authority.js` refuses `LABELS.PARKED`; Task 3's test asserts both strings.

- [ ] **Step 1: Write the failing test.** Tests:
  - `work-record parked definition names both forms`: the collapsed work-record.md's `- **parked** —` bullet contains `with a trigger` and `with none it is a kept task`, and cites `capture/SKILL.md`.
  - `help context-flow names kept tasks`: `context-flow.md` contains `a kept task (no trigger) waits for /claude-tweaks:specify #N`.
  - `submit path and headless refusal are unchanged (Proof(auth))`: `specify/shaping-mode-stamping.md` contains `\`parked\` present** — remove it`; `specify/next-mode.md` contains `const EXCLUDE = new Set(['ready', 'parked',`; `plugin/bin/lib/issues/build-authority.js` contains `names.includes(LABELS.PARKED)`.
  - `no kept label exists`: `_shared/label-bootstrap.md` contains no `"kept"` label triple.
- [ ] **Step 2: Run it.** Expected: the first two tests FAIL. The last two pass at base, as pins of unchanged behavior.
- [ ] **Step 3: Edit both lines.** The bullet: `**parked** — deliberately on hold; carries the \`parked\` label. With a trigger (milestone due date, watched paths, or a \`Trigger:\` line) it is a deferral that wakes on the trigger; with none it is a kept task — a person's capture (\`capture/SKILL.md\`'s Owner capture paragraph) waiting for them to run \`/claude-tweaks:specify #N\`.`
- [ ] **Step 4: Run it.** `node --test tests/owner-kept-parked-meaning-conformance.test.js tests/work-record-needs-decision-conformance.test.js tests/skill-catalog-completeness.test.js`. Expected: PASS.
- [ ] **Step 5: Caller and reader sweep, recorded in the PR.** Run `rg -n "claude-tweaks:capture" plugin/` and `rg -n "'parked'|LABELS.PARKED|stage === 'parked'" plugin/bin`. Compare against the two sweep lists in the spec's Technical Approach decisions 1 and 5. Name any new caller or reader in the commit body. A new reader that assumes a trigger is a failure: report it.
- [ ] **Step 6 (controller, not the implementer): PR body.** Append the spec's `## One-time step for an existing backlog` section to PR #6798's body word for word, dry-run listing first: Write the body file, then run `gh pr edit 6798 --body-file`. Confirm with `gh pr view 6798 --json body` that the body contains `# 1. Dry run: list what would be parked`.
- [ ] **Step 7: Commit.** `git commit -m "Document parked's two forms — deferral with a trigger, kept task without"`.
