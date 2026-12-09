---
files:
  - plugin/skills/wrap-up/needs-human-merge-ask.md
  - plugin/skills/wrap-up/summary-template.md
  - plugin/skills/wrap-up/review-console.md
  - plugin/skills/wrap-up/merge-mode.md
  - plugin/skills/flow/summary-template.md
  - plugin/skills/flow/multispec-review-console.md
  - plugin/bin/lib/hooks/pre-tool-use.js
  - tests/needs-human-merge-ask-conformance.test.js
---

# Answer a Needs-Human Merge Question

**Persona:** a maintainer who runs `/claude-tweaks:flow` sessions at `autonomy: unattended` and watches them from the Session Hub rather than from each session's own tab. A run finishes; its merge check (`assess-agent-autonomy` `merge-check`) said `needs-human` — sensitive paths, say — so the unattended Review Console left the PR open instead of merging.

**Goal:** decide the merge from wherever they are looking, with the reason in front of them, in one answer — and never find a run sitting idle in a tab with its merge question written as prose nobody saw.

**Entry point:** the end of wrap-up's Phase 4, right after the phase-trace report renders, in a session that holds `AskUserQuestion` (a top-level session, a hub-spawned one included).

**Success state:**
- One question, headed `Merge`, reaches the hub. It names the PR and, when merge-check's `RATIONALE:` line is in the session, why a human is needed.
- `Leave PR open` is the recommended option, so a hub that answers on its own never merges a PR the merge check routed to a human.
- A `Merge` answer merges through merge mode, tagged `human-approved`, and the flow summary then shows no resume row. A `Leave PR open` answer ends the run `pending-review` with the `/claude-tweaks:wrap-up #{n} merge` handoff still there for later.

## Steps

### 1. The unattended console leaves the PR open — and asks nothing
- **URL:** `wrap-up/review-console.md`'s Auto-resolution short-circuit (needs-human carve-out)
- **Action:** the run's console auto-resolves; because a `needs-human` merge-check verdict exists, its merge half resolves `leave-open`.
- **Should feel:** invisible — the console stays a zero-question bookend.
- **Should understand:** the console itself never asks; the decision it leaves owed is asked later by `needs-human-merge-ask.md`.
- **Red flags:**
  - A `"Review Console"`-headed question here (the #3712 hook denies it at `unattended` and the run stalls).
  - A merge despite the `needs-human` verdict.

### 2. The merge question arrives after the report
- **URL:** `wrap-up/needs-human-merge-ask.md`'s "The question", reached from `wrap-up/summary-template.md`'s header pointer
- **Action:** the agent checks the four conditions (pr-first with a PR, a leave-open nobody chose, a logged needs-human verdict, a human's turn) and asks exactly one `AskUserQuestion`: header `Merge`, options `Merge` and `Leave PR open (Recommended)`.
- **Should feel:** like a colleague asking one clear yes/no with the reason attached — low effort, informed.
- **Should understand:** what the merge check flagged (the `{reason}` from `RATIONALE:`, omitted rather than invented when absent), and that `Leave PR open` is the safe default.
- **Red flags:**
  - The question written as prose or as a Next Actions line instead of the question tool — the #4666 failure (PR #6897).
  - A second ask after an attended "Approve all, leave PR open", which was already the human's answer.
  - The ask firing in a Task subagent, a `/claude-tweaks:dispatch` call or a scheduled Routine, which have nobody to answer.
  - `Merge` marked Recommended.

### 3. Answer `Merge`
- **URL:** `wrap-up/merge-mode.md` from "Resolve the run"
- **Action:** the answer stands in for the typed `/claude-tweaks:wrap-up #{n} merge`; merge mode runs acceptance labeling, the merge-verification gate, the merge and the teardown. The agent logs `KEPT-PROMPT … merge confirmed by the AskUserQuestion answer` and prints `Needs-human merge ask: {merge-outcome} — PR #{pr}`.
- **Should feel:** done — one answer, no hand-run merge procedure.
- **Should understand:** the subject carries `human-approved`; if the PR went `DIRTY`, merge mode's Conflict path applies, and a failure still ends `pending-review` with a stated reason.
- **Red flags:**
  - `decisions.md` recording the human's answer as `AUTO`.
  - The flow summary still rendering a resume-to-merge row for a PR this answer merged.

### 4. Or answer `Leave PR open`
- **URL:** `flow/summary-template.md`'s "Merge rows are handoffs" paragraph
- **Action:** the agent logs the answer as `KEPT-PROMPT`, the run ends `pending-review`, and the summary's merge row stays as a handoff for later.
- **Should feel:** in control — nothing merged, and the way back is one paste-ready command.
- **Should understand:** the summary row is a handoff, not a second question.
- **Red flags:** the summary phrasing its merge row as a question.

### 5. A multi-spec bundle asks at its teardown
- **URL:** `wrap-up/needs-human-merge-ask.md`'s Multi-spec branch, at `flow/multispec-review-console.md` Shared teardown step 2
- **Action:** when the bundle recheck leaves the shared PR open on a needs-human verdict, the same question is asked before teardown steps 3-6; `Merge` runs that step's `_shared/pr-first-merge.md` procedure tagged `human-approved`, and its outcome replaces step 2's leave-open for the rest of teardown.
- **Should feel:** the same single question as a single-record run.
- **Should understand:** a bundle has no `/claude-tweaks:wrap-up #{n} merge` handoff, since merge mode binds one record.
- **Red flags:** teardown releasing claims with a `pr-opened` reason after a `Merge` answer merged the bundle.

## Origin
- Created during build of #6911 (run `2026-12-09T171940-spec-6911`). Observed on #4666 (PR #6897): the unattended console left the PR open on a needs-human verdict and the run ended with its merge decision in plain text in its own tab; the merge happened later through `/claude-tweaks:wrap-up #4666 merge` after a hub answer.
- Related: #3784 (merge mode), #3712 (the Review Console ask gate), #5833 (late needs-human verdict).
