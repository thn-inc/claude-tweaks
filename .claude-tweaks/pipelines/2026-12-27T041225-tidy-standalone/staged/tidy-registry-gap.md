# Staged: docs/REGISTRY.md gap (2nd week unresolved)

`docs/reference/skill-description-audit.md` exists (added in #7016, `ff49aa7d0`) and is actively
cited from `docs/skill-authoring.md:282` ("Model-version prompting notes checklist... run against
`docs/reference/claude-quality-levers.md`'s effort/verbosity levers" — the audit doc itself, dated
2026-10-20, names its own re-run trigger as "Claude model bumps"), but it has no row in
`docs/REGISTRY.md`'s table — a registry gap per Step 4.6.

Proposed row (for human sign-off, not applied):

| Doc | Covers | Auto-detect |
|---|---|---|
| docs/reference/skill-description-audit.md | Skill-description trim audit against vendor model guidance (#2799) — scope, agree/disagree table, re-run trigger | *(no auto-detect — hand-curated, revisited on a Claude model bump per the doc's own stated trigger)* |

**Status:** first staged 2026-12-20 (`.claude-tweaks/pipelines/2026-12-20T041232-tidy-standalone/staged/tidy-registry-gap.md`). Re-checked 2026-12-27 (`grep skill-description-audit docs/REGISTRY.md` still empty) — unresolved. This is a one-line, high-reversibility addition; still not auto-applied since the exact wording is a judgment call /tidy leaves to the human conservative-mode sign-off path. Second week staged with no action taken.
