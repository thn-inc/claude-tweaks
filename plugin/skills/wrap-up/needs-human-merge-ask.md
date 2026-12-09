# Needs-Human Merge Ask

Read after the phase-trace report renders (`summary-template.md` in this directory names it). This file is the one place the rule is stated (#6911): when a run ends leave-open on a `needs-human` merge verdict and a human is present, the merge decision is asked as one real question, never as prose. `review-console.md`, `merge-mode.md`, and `/claude-tweaks:flow`'s `summary-template.md` and `multispec-review-console.md` cite it.

## When it applies

All four must hold:

- (a) `integration-model: pr-first` (resolved per `_shared/integration-model.md`) and `run-state.json` carries a `pr`.
- (b) The Review Console's merge half ended leave-open without a human choosing it: `console.json`'s `merge.resolution` reads `leave-open`, or `console-resolve.js --recheck-merge` printed `recheck-merge leave-open`. An attended "Approve all, leave PR open" is a human's answer and owes nothing.
- (c) This run's `decisions.md` carries `assess-agent-autonomy verdict needs-human` or the verdict-not-confirmed line's `treated as needs-human`.
- (d) It is a human's own turn, by the human-turn sentence in `merge-mode.md`'s "What it is": a session that holds `AskUserQuestion` asks (a top-level session, a hub-spawned one included, whose question reaches the hub); a Task subagent (a `/claude-tweaks:dispatch` call included) or a scheduled Routine skips this file and ends `pending-review` as today.

A `--dry-run` wrap-up or a run whose verify exited 3 (`BLOCKED`) never asks, whatever the four read: its report is not a finished run, and a `Merge` answer would merge for real.

Under `MULTISPEC_REVIEW_DEFER=1` the per-spec wrap-up skips this file; the bundle's ask is the multi-spec branch below.

## The question

Ask exactly one `AskUserQuestion` call:

- `header`: `"Merge"` — never `"Review Console"`, the header `pre-tool-use.js`'s ask gate (#3712) denies under `consoleAutoResolve`.
- `question`: `"PR #{pr} needs a human merge decision: merge-check said needs-human ({reason}). Merge it now?"`, `{reason}` being merge-check's `RATIONALE:` line rendered earlier in this session; when no such line is in context, the question omits ` ({reason})` — never invent one.
- `multiSelect`: `false`.
- Two options, `Merge` (description `"Merge PR #{pr} now — this answer is the human merge confirmation"`) and `Leave PR open` (description `"End the run pending-review; /claude-tweaks:wrap-up #{n} merge merges it later"`, `{n}` being the run's record number, `config.yml`'s `spec:`), exactly one marked `(Recommended)` — always `Leave PR open (Recommended)`: the needs-human verdict routed this merge to a human, and a hub that answers a question itself picks the recommended option.

## On the answer

- `Merge`: log via `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "{run-dir}" --status KEPT-PROMPT --section "/wrap-up" --step "Needs-human merge ask" --text "merge confirmed by the AskUserQuestion answer" --reversibility "low (merge)"` (`{run-dir}` per `_shared/timing-render.md`'s archive-path rule), then follow `merge-mode.md` from its "Resolve the run" section — this answer is the human merge confirmation, so `{tag}` = `human-approved`. Merge mode's own outcome (`merged`, `armed` or `pending-review`) becomes the run's merge outcome: the phase-trace report is not re-rendered; print one line `Needs-human merge ask: {merge-outcome} — PR #{pr}` after it, and a `/claude-tweaks:flow` parent's Pipeline Summary reads that outcome from the merge lines merge mode logs to `decisions.md`.
- `Leave PR open`: log the same way (`--status KEPT-PROMPT`) with `--text "left open by the AskUserQuestion answer" --reversibility high`; the run ends `pending-review`.
- Any other result — the question dismissed or denied, a tool error, or a free-text reply — is `Leave PR open`, logged the same way with `--text "left open: no Merge answer"`: only a `Merge` answer merges.

A `log-decision.js` call here that exits non-zero is retried once; a second failure never blocks or changes the answer's action, and is named in one line after the report.

## Multi-spec branch

A `/claude-tweaks:flow` multi-spec run reads the same four conditions against `$MULTISPEC_PARENT_DIR`: (a) its `run-state.json` carries the bundle `pr`; (b) its `console.json` or the `--recheck-merge` output; (c) the needs-human line in the parent's `decisions.md` or in any one spec's (an unreadable file counts as carrying none); (d) unchanged. It asks at `flow/multispec-review-console.md`'s Shared teardown step 2, right after that step's recheck leaves the bundle PR open on a needs-human verdict and before steps 3-6 — the same one question, logged with `--run "$MULTISPEC_PARENT_DIR" --section "/flow"`, the `Leave PR open` description reading `"End the run pending-review; PR #{pr} stays open for a human merge"`. `Merge` runs that step's own `_shared/pr-first-merge.md` procedure with `tag: human-approved` in place of `fast-lane` — the answer is the human merge confirmation — then prints the outcome line. That pr-first-merge outcome replaces step 2's leave-open outcome for the rest of Shared teardown (steps 3-6): a `merged` outcome gives step 3 its `merged:` release reason and `$LINK` (the merge commit sha), and lifts step 6's "leave PR open" rule that keeps the worktree. `Leave PR open` continues teardown as today.

## Never in plain text

A merge decision owed on a human's turn is asked only through this question, never as prose or a Next Actions line. The `/claude-tweaks:wrap-up #{n} merge` and resume-to-merge rows `/claude-tweaks:flow` renders are handoffs left after a `Leave PR open` answer or a headless run, not the ask.

## Placement

The phase-trace report stays the last step wrap-up's Phase 4 renders; this ask runs after it, adding only its one outcome line, so a `/claude-tweaks:flow` parent's Pipeline Summary reads the final outcome. In a multi-spec run it runs at Shared teardown step 2 instead (above). It is the post-report stop `_shared/auto-mode-contract.md`'s "What `auto` does NOT silence" table lists, so it never stops a run mid-flow.
