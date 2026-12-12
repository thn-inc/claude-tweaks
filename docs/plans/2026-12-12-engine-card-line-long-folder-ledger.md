# Open Items — Make end.test.js's refusal-line tests pass at the engine's long item path (#6988)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | review | Docs: .claude/skills/engine-output-path-scrubbing/SKILL.md:53 still stated the old detailRoom floor 50 / never-in-the-tail rule (gap-sweep, tiebreak-confirmed medium) | fixed | Fixed in ce7b4054e9 — rule updated to floor 3, kept folder wins; AC8.5 added as a pin |
| 2 | review | Coverage: cardFailureLine number argument pinned only for a one-digit item (gap-sweep, tiebreak cant-tell low) | fixed | Fixed in ce7b4054e9 — AC8.5 adds a #1007 case; hard-coding 7 turns it red (checked by reverting) |
