---
files:
  - tests/skill-text-github-reads.test.js
  - tests/helpers/github-read-inventory.js
  - docs/reference/github-read-text-inventory.md
  - docs/skill-authoring.md
  - plugin/bin/gh-read.js
---

# Read GitHub State in Skill Text

**Persona:** A claude-tweaks plugin maintainer editing a `plugin/skills/**/*.md` step that needs an issue's labels (or a PR's head sha).
**Goal:** Write the read so the hub serves it and the conformance test stays green.
**Entry point:** `node --test tests/skill-text-github-reads.test.js` goes red after the maintainer typed `gh issue view {n} --json labels` in a step. The failure reads `{file}:{line}: types \`gh issue view\` with no inventory row`.
**Success state:** The step names `gh-read.js` (`--fresh` when the read follows the step's own write, says live, or decides a merge path; an exit-4 branch when a pipe, `||` or `2>/dev/null` would hide it). Its inventory row is added and the test is green. Or the line is a kept row carrying one of the five closed reasons.

## Steps

### 1. Read the failure and decide whether the typed command belongs
- **URL:** the failing test's assertion message, then `docs/reference/github-read-text-inventory.md`'s opening paragraphs.
- **Action:** Open the file at the reported line. Ask whether the step reads a named state the hub serves (an issue's `labels`, `state`, `title`, `body`, or a PR's `state`, `isDraft`, `headRefOid`) or something it does not.
- **Should feel:** Pinpointed. The message names the file and the line, and the inventory says why the rule exists.
- **Should understand:**
  - The test lists every `gh issue view`, `gh pr view` and `gh pr checks` under `plugin/skills`, `plugin/agents` and `plugin/workflows`, and every line that names `gh-read.js`. An occurrence with no row fails, and so does a row whose line no longer exists.
  - A read of a named state goes through `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue|pr {n} --json …` (or `--raw {field}`) so the hub can serve it. A PR's checks go through `pr-checks.js --pr {n}`.
  - The closed list of kept reasons is `merge step`, `unserved`, `no gh`, `names, does not run` and `watch`. Only the five merge-path files take `merge step`, and every occurrence in them carries it.
- **Red flags:**
  - Adding a kept row to silence the test when the read is a plain labels or head-sha read.
  - Inventing a sixth kept reason. The test rejects it.

### 2. Rewrite the read through gh-read.js
- **URL:** `plugin/bin/gh-read.js` (its header) and `docs/skill-authoring.md`'s read-path guidance.
- **Action:** Replace the typed command with `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue {n} --json labels`. Add `--fresh` when the read comes after the same step's own write, the step says the read is live, or the read decides a merge path. When a pipe, `||` or `2>/dev/null` follows the read, add a branch that exits on code 4.
- **Should feel:** A one-line swap with no new concepts, and the `--fresh` and exit-4 rules each tied to a visible cue in the step's own text.
- **Should understand:**
  - A read is served from the snapshot, which can predate the step's own write, so a label just applied would read as missing. `--fresh` skips the snapshot. It is a `gh-read.js` flag only: `pr-checks.js --pr` takes none.
  - Exit 4 means the read was refused. The session's turn ends there; there is no fallback to a typed `gh` call. A pipe or `||` swallows exit 4 unless the step checks it, as in `|| { RC=$?; [ "$RC" -eq 4 ] && exit 4; … }`.
  - A field `gh-read.js` does not serve (`comments`, `statusCheckRollup`, a multi-field `--jq` filter) exits 2 and names the command that serves it. That makes the line a `kept: unserved` row, not a swap.
- **Red flags:**
  - A `--fresh` read left off after the step's own `gh issue edit`.
  - A read behind `2>/dev/null` or `|| true` with no exit-4 branch, so a refused read turns into an empty result and the step carries on.
  - Keeping the typed command in the same step "as a fallback" for exit 4.

### 3. Add the inventory row
- **URL:** `docs/reference/github-read-text-inventory.md` and `tests/helpers/github-read-inventory.js`.
- **Action:** Add a row `| File | Line | Occurrence | Outcome |`. The Line cell is the skill line's current trimmed text, with `|` inside it written `\|`. The Occurrence cell is the 1-based count of that text in the file. The Outcome is `swapped`, `swapped, fresh`, or `kept: {reason}` from the closed list. For a command continued with `\` onto the next line, key the row by its first line.
- **Should feel:** Bookkeeping with a clear contract. The helper that parses the table is the same one the test uses, so a malformed row fails loudly instead of being skipped.
- **Should understand:**
  - The row's Outcome has to match what the line now does: a line naming `gh-read.js` with `--fresh` is `swapped, fresh`, one without it is `swapped`.
  - Editing a kept line later means updating its row, since the key is the line's text.
- **Red flags:**
  - A row keyed by a paraphrase of the line, so the test reports both a missing row and a row with no line.
  - `kept: merge step` on a file outside the five merge-path files.
  - A new occurrence number that skips one, because a duplicate line elsewhere in the file was missed.

### 4. Re-run the test
- **URL:** `node --test tests/skill-text-github-reads.test.js`
- **Action:** Run the file, then the suites that pin the edited skill's prose.
- **Should feel:** Done. The one failure that started the journey is gone and nothing new appeared.
- **Should understand:** CI runs the whole suite on the PR, so a prose test elsewhere that quotes the old command shows up there and not in this one file.
- **Red flags:**
  - A different test failing on the edited line because it quoted the typed command; update that pin rather than the line.
  - Green only because the inventory row was deleted along with the line's text.

## Origin
- Created during build of #6728 (skill text uses the read path for named states): skill steps that read an issue, a PR or a PR's checks now run `gh-read.js` or `pr-checks.js --pr` instead of typed `gh issue view`, `gh pr view` and `gh pr checks`, with every occurrence's decision recorded in the inventory.
- Related: `serve-a-fleets-github-reads-from-the-hub-6727.md` (the hub side of the same read path).
