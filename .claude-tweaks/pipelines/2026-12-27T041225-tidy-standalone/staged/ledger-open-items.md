# Staged: ledger open items needing Review-Console ratification

Invariant: these rows were open as of 2026-12-27 in the listed ledger files; the ledgers themselves last changed 2026-12-13.

Found during `/claude-tweaks:tidy`'s standalone scan of `docs/plans/*-ledger.md`. Five ledgers carry rows with `Status: open` — proposals (mostly "SDD ruling" entries and a batch of "review-unconfirmed" findings) that were staged for ratification at some pipeline run's Review Console but whose resolution never landed in the ledger:

| Ledger | Open rows | Nature |
|---|---|---|
| `docs/plans/2026-10-20-decision-line-status-word-ledger.md` | 2 | reflect proposals (#9, #10) |
| `docs/plans/2026-10-24-acceptance-labeling-landed-check-4045-ledger.md` | 6 | SDD rulings (#2-4, #15-17) |
| `docs/plans/2026-10-25-self-logging-clis-phase-exit-ledger.md` | 15 | SDD rulings (#25-33) + review-unconfirmed findings (#54-59) |
| `docs/plans/2026-11-11-merge-gate-ready-run-ledger.md` | 2 | SDD rulings (#11-12) |
| (also seen, not itemized) `docs/plans/2026-10-24-spec-3898-4012-4041-ledger.md`, `2026-11-02-risk-flags-at-intent-time-ledger.md` | — | similar "open" rows mixed with resolved ones |

Most of their referenced `staged/sdd-ruling-N.md` / `staged/review-unconfirmed-N.md` files no longer exist on disk (they lived in an ephemeral pipeline run directory under `.claude-tweaks/pipelines/` that has since been superseded or cleaned up), so the original proposal text for several rows is only recoverable from the ledger's own one-line summary column.

This isn't a `/tidy` action (Delete/Merge/Defer/Promote/Keep doesn't fit "unresolved ruling in a closed-looking ledger") — it needs a human (or a future `/claude-tweaks:ledger` or `/wrap-up` pass) to either ratify/reverse each row from its one-line summary, or explicitly accept them as permanently open with no further action, and update the `Resolution` column accordingly.

Recommended next step: a maintainer skim of the "open" rows above — most read as low-severity nits (materiality-floor-adjacent) already, so a bulk "accept, no action" pass may close most of them quickly.
