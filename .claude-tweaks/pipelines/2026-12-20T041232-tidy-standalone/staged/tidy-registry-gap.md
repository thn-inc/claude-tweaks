# Staged: docs/REGISTRY.md gap

`docs/reference/skill-description-audit.md` exists (added in #7016, `ff49aa7d0`) and is actively
cited from `docs/skill-authoring.md:282` ("Model-version prompting notes checklist... run against
`docs/reference/claude-quality-levers.md`'s effort/verbosity levers" — the audit doc itself, dated
2026-10-20, names its own re-run trigger as "Claude model bumps"), but it has no row in
`docs/REGISTRY.md`'s table — a registry gap per Step 4.6.

Proposed row (for human sign-off, not applied):

| Doc | Covers | Auto-detect |
|---|---|---|
| docs/reference/skill-description-audit.md | Skill-description trim audit against vendor model guidance (#2799) — scope, agree/disagree table, re-run trigger | *(no auto-detect — hand-curated, revisited on a Claude model bump per the doc's own stated trigger)* |
