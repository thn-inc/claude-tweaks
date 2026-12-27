# Staged: design-doc close-out review (8 directories, 2nd week unresolved)

All 8 read "Status: done" and their cited pipeline-run dirs are already archived or absent — same
shipped-and-cleaned-up signature as the 24 plan files the 2026-12-20 run deleted outright. Held back
only because a design doc's close-out rule (CLAUDE.md) requires promoting durable reference content to
`docs/reference/*.md` first, and this pass couldn't confirm that happened per-directory.

| Directory | Covers | Why it looks done |
|---|---|---|
| docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/ | Factory v7 slice 2 ("code-run lane" skeleton) | design.md: "Status: done"; cited spec pipeline dirs absent |
| docs/superpowers/specs/2026-12-01-engine-github-credential-from-the-dispatch-hub/ | Engine GitHub credential work (#6386, #6388) | "Status: done"; cited `spec-6386`/`spec-6388` dirs absent (wrapped up) |
| docs/superpowers/specs/2026-12-04-issue-6606/ | Issue #6606 | "Status: done" |
| docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/ | Local machine cost / CPU saturation | "Status: done" |
| docs/superpowers/specs/2026-12-06-slice-3-hands-on-the-floor/ | Factory v7 slice 3 | "Status: done" |
| docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/ | Suite-slot extension (includes raw probe JSONL/txt files) | "Status: done" |
| docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/ | Factory v7 slice 4 | "Status: done" |
| docs/superpowers/specs/2026-12-10-one-click-answering-from-the-hub/ | One-click answering (#3547, #3548) | "Status: done"; cited `spec-3547`/`spec-3548` dirs absent |

**Before deleting any of these:** confirm each one's unique evidence/decisions already live in a
`docs/reference/*.md` (or an ADR under `docs/decisions/`) rather than only in the design doc itself —
especially 2026-12-07's, which carries raw probe data that may not be duplicated anywhere else.
`2026-11-18-pipeline-economy-phase-7-trial.md` and `phase-7-trial-reviews/` remain excluded from this
list — still actively cross-referenced and still showing a provisional (not final) verdict as of this run.

**Status:** first staged 2026-12-20 (`.claude-tweaks/pipelines/2026-12-20T041232-tidy-standalone/staged/tidy-design-docs-review.md`). Re-checked 2026-12-27 — all 8 directories still exist, unchanged. Second week staged with no action taken; the underlying `/wrap-up` process-fix suggestion (consumed artifacts not actually being deleted at wrap-up) also still stands.
