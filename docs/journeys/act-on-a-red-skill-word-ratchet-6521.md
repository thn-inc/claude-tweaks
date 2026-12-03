---
files:
  - tools/skill-word-ratchet.js
  - tools/skill-word-baseline.txt
  - tests/skill-word-ratchet.test.js
  - docs/decisions/0042-skill-files-stop-growing.md
---

# Act on a Red Skill Word Ratchet

**Persona:** A claude-tweaks plugin maintainer whose branch adds a paragraph to a `plugin/skills/*/SKILL.md`, or adds a new skill. Their local `npm test` (or the CI shard) goes red on `tests/skill-word-ratchet.test.js`.
**Goal:** See which skill file grew and by how much. Then either remove the growth or record a deliberate increase with a date and a reason.
**Entry point:** `not ok … AC5.2: every SKILL.md is within its baseline limit`. The assertion lists one line per failing file, for example `plugin/skills/reflect/SKILL.md: 3742 words, limit 3518. Move the new text into a check or delete it, or allow it with this line in tools/skill-word-baseline.txt: "plugin/skills/reflect/SKILL.md 3742 exception YYYY-MM-DD: reason"`.
**Success state:** The test passes. Either the file is back at or under its limit, or its line in `tools/skill-word-baseline.txt` carries the new limit and a dated exception with a reason, committed on the branch.

## Steps

### 1. Read the failure line
- **URL:** the failing assertion's message, or `node tools/skill-word-ratchet.js`, which prints the same lines and exits 1.
- **Action:** Read each listed line: the file, its word count, its limit, and the exact baseline line that would allow the increase.
- **Should feel:** Like a precise receipt, not a lecture. The words added are the count minus the limit, and the fix is spelled out.
- **Should understand:**
  - A word is a run of characters outside ASCII whitespace, the same count `wc -w` gives, so `wc -w {file}` reproduces the number.
  - A new skill fails with `limit 0 (no baseline line)`. Its message gives a plain line, with no exception, because a new skill's line is its starting limit.
  - Only growth fails. A file that shrank never fails.
- **Red flags:**
  - A count that disagrees with `wc -w`.
  - A failure line that names no file or no limit.
  - A baseline syntax error (`tools/skill-word-baseline.txt:{line}: …`), which means the file itself was mis-edited, not that a skill grew.

### 2. Decide: cut the growth, or record an exception
- **URL:** `docs/decisions/0042-skill-files-stop-growing.md`.
- **Action:** Ask whether the new text belongs in the skill at all. A constraint the text states is better held by a check whose error says what to do, and a rule in text is deleted once its check exists.
- **Should feel:** Like a real choice with a default. Cutting is the default, and an exception is allowed but visible.
- **Should understand:**
  - Cutting means moving the text into a check, a sub-file or a decision record, or deleting it. Sub-files under `plugin/skills/` are not ratcheted, but moving text there to dodge the limit defeats the point (decision 0042's accepted gap).
  - An exception is the same baseline line with the limit raised to the new count, followed by `exception YYYY-MM-DD: reason`. A line with no date, an impossible date, or no reason fails the check.
- **Red flags:**
  - Running `node tools/skill-word-ratchet.js --write-baseline` to make the test green. That raises every limit to the current count and discards every exception. It exists only to create the initial file.
  - An exception whose reason is empty filler ("needed").

### 3. Apply the choice and re-run
- **URL:** the skill file, or `tools/skill-word-baseline.txt`.
- **Action:** Cut the text, or edit that one baseline line exactly as the failure message printed it, filling in today's date and a real reason. Then re-run `node tools/run-tests.js tests/skill-word-ratchet.test.js` and commit the skill and baseline changes together.
- **Should feel:** One small edit. The baseline is one line per file, so the diff shows exactly which limit moved and why.
- **Should understand:**
  - A local run (`CI` unset) rewrites a line whose file shrank down to the new count, and drops any exception that line carried. Commit that lowering with the branch: it may touch lines this branch did not cause, and each line is independent.
  - CI never writes the baseline. It reports stale lines as diagnostics only. Until a stale line is lowered and committed, that file has headroom up to its old limit (decision 0042's stale-line residual).
- **Red flags:**
  - A test that passes locally but fails in CI. Usually the local lowering of the baseline was not committed, or `main` moved and another branch's growth now overlaps.
  - A merge conflict on neighbouring baseline lines, resolved by taking one side wholesale. Keep both files' lines.

## Origin
- Created during build of #6521 (the growth-only word ratchet on `plugin/skills/*/SKILL.md`, decision 0042).
- Related: `act-on-a-red-skill-size-guard-3311.md` (the single-source guard that names the baseline as the second source of skill-size numbers), `act-on-a-red-read-limit-rail-3306.md` (the byte rail, which still blocks oversize).
