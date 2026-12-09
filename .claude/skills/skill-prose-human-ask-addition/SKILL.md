---
name: skill-prose-human-ask-addition
description: Use when shipped skill prose gains a new question asked of a human (an AskUserQuestion stop, a post-report ask, a needs-human gate) outside the Wrap-Up Review Console — where it must be registered, who may ask it, which header it may use, and what every non-answer does. Keywords - AskUserQuestion, human stop, human's own turn, headless, Task subagent, Routine, consoleAutoResolve, What auto does NOT silence, autonomy-ceiling, Review Console header gate, fail closed, dry-run, KEPT-PROMPT.
---

# Adding a human question to skill prose

`auto` forbids new mid-flow stops (CLAUDE.md's Auto-Mode Contract), so a new question is legitimate only as a registered exception. #3377 (`build/plan-review.md`), #6056 (`specify/planning.md`) and #6911 (`wrap-up/needs-human-merge-ask.md`) each added one. #6911's review still found five gaps after the build, listed below as the checklist.

## Checklist

1. **Register it in `_shared/auto-mode-contract.md`'s "What `auto` does NOT silence" table**, with a row that names the file, the record, why the decision is owed to a human, and where it runs. Then carve it out of `_shared/autonomy-ceiling.md`'s zero-click sentence for `consoleAutoResolve`. #6911 shipped both registrations missing until its review's gap sweep (ledger row 26). Pin the row inside its section with a section slice, not with a file-level match.
2. **Ask only on a human's own turn.** State who asks and who skips. A session that holds `AskUserQuestion` asks, a hub-spawned one included. A Task subagent (a `/claude-tweaks:dispatch` call included) or a scheduled Routine never asks, and ends in the existing parked state instead. Cite an existing human-turn sentence by location (`wrap-up/merge-mode.md`'s "What it is") rather than restating it.
3. **Pick a header the Review Console ask gate does not deny.** `pre-tool-use.js`'s `checkReviewConsoleAskGate` (#3712) denies a `"Review Console"`-headed question under `consoleAutoResolve`, so a question asked after an auto-resolved console needs its own header (#6911 uses `"Merge"`). The gate's hook side is `pre-tool-use-gate-exemptions`.
4. **Make every non-answer the safe option.** A dismissed or denied question, a tool error, or a free-text reply resolves to the option that changes nothing. Only the explicit irreversible answer acts (ledger row 19). Mark the safe option `(Recommended)`, because a hub that answers by itself picks the recommended option.
5. **Never ask on a run that is not finished.** A `--dry-run` or a run whose verify reported `BLOCKED` asks nothing, because an answer would act for real (ledger row 21).
6. **Log the answer as `KEPT-PROMPT`**, never `AUTO`, through `bin/log-decision.js`. State what a failed log call does: one retry, and a second failure never blocks or changes the answer's action (ledger row 20).
7. **Name the question in every place that lists the run's ordered stops**, such as the skill's own `SKILL.md` Order paragraph or Phase list, not only in the sub-file that asks it (ledger row 22). The consumer-list sweep is `shared-contract-extraction`'s step 1.
8. **State the question once.** Keep it in one file that the other sites cite, and pin that with a walk over `plugin/skills/` that finds the header line in exactly one file. Pin the absence of the prose route too: a scan for lines telling the agent to put the decision "in plain text", "as prose" or "as a Next Actions line" (`tests/needs-human-merge-ask-conformance.test.js`).

## Anti-patterns

- **Leaving the decision as prose or a Next Actions line.** Nobody can answer it there (#4666, the finding #6911 fixed). A Next Actions row is a handoff for after the question or for a headless run, not the question itself.
- **Reusing `"Review Console"` as the header** for a question asked outside the console. The #3712 gate denies it under `consoleAutoResolve` and the run stalls.
- **Treating any reply other than the explicit act as the act.**
