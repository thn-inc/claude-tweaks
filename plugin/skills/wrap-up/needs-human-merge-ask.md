# Needs-Human Merge Ask

Read after the phase-trace report renders (`summary-template.md` in this directory names it). This file is the one place the rule is stated (#6911): when a run ends leave-open on a `needs-human` merge verdict and a human is present, the merge decision is asked as one real question, never as prose. `review-console.md`, `merge-mode.md` and `/claude-tweaks:flow`'s `summary-template.md` cite it.

## When it applies

All four must hold:

- (a) `integration-model: pr-first` (resolved per `_shared/integration-model.md`) and `run-state.json` carries a `pr`.
- (b) The Review Console's merge half ended leave-open without a human choosing it: `console.json`'s `merge.resolution` reads `leave-open`, or `console-resolve.js --recheck-merge` printed `recheck-merge leave-open`. An attended "Approve all, leave PR open" is a human's answer and owes nothing.
- (c) This run's `decisions.md` carries `assess-agent-autonomy verdict needs-human` or the verdict-not-confirmed line's `treated as needs-human`.
- (d) It is a human's own turn, by the human-turn sentence in `merge-mode.md`'s "What it is": a session that holds `AskUserQuestion` asks (a top-level session, a hub-spawned one included, whose question reaches the hub); a Task subagent (a `/claude-tweaks:dispatch` call included) or a scheduled Routine skips this file and ends `pending-review` as today.

Also skipped under `MULTISPEC_REVIEW_DEFER=1` — a multi-spec bundle has no same-session merge entry (`merge-mode.md` binds one record).

## The question

Ask exactly one `AskUserQuestion` call:

- `header`: `"Merge"` — never `"Review Console"`, the header `pre-tool-use.js`'s ask gate (#3712) denies under `consoleAutoResolve`.
- `question`: `"PR #{pr} needs a human merge decision: merge-check said needs-human ({reason}). Merge it now?"`, `{reason}` being the parenthesised reason on the logged verdict line.
- `multiSelect`: `false`.
- Two options, `Merge` (description `"Merge PR #{pr} now — this answer is the human merge confirmation"`) and `Leave PR open` (description `"End the run pending-review; /claude-tweaks:wrap-up #{n} merge merges it later"`, `{n}` being the run's record number, `config.yml`'s `spec:`), exactly one marked `(Recommended)` — always `Leave PR open (Recommended)`: the needs-human verdict routed this merge to a human, and a hub that answers a question itself picks the recommended option.

## On the answer

- `Merge`: log via `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "{run-dir}" --status KEPT-PROMPT --section "/wrap-up" --step "Needs-human merge ask" --text "merge confirmed by the AskUserQuestion answer" --reversibility "low (merge)"` (`{run-dir}` per `_shared/timing-render.md`'s archive-path rule), then follow `merge-mode.md` from its "Resolve the run" section — this answer is the human merge confirmation, so `{tag}` = `human-approved`. Merge mode's own outcome (`merged`, `armed` or `pending-review`) becomes the run's merge outcome: the phase-trace report is not re-rendered; print one line `Needs-human merge ask: {outcome} — PR #{pr}` after it, and a `/claude-tweaks:flow` parent's Pipeline Summary reads that outcome from the merge lines merge mode logs to `decisions.md`.
- `Leave PR open`: log the same way (`--status KEPT-PROMPT`) with `--text "left open by the AskUserQuestion answer" --reversibility high`; the run ends `pending-review`.

## Never in plain text

A merge decision owed on a human's turn is asked only through this question, never as prose or a Next Actions line. The `/claude-tweaks:wrap-up #{n} merge` and resume-to-merge rows `/claude-tweaks:flow` renders are handoffs left after a `Leave PR open` answer or a headless run, not the ask.

## Placement

The last step of wrap-up's Phase 4, after the phase-trace report, so a `/claude-tweaks:flow` parent's Pipeline Summary reads the final outcome.
