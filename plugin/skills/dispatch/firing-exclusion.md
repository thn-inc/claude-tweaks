# Dispatch Step 3 — This Firing's Re-selection Guard

Referenced by `skills/dispatch/SKILL.md` Step 3's Loop. A prior version of that loop assumed
"claimed/Settle-failed groups drop out automatically, via claim or `bot:blocked`" — false for two
real terminal shapes, both leaving a group's labels exactly as eligible as before the attempt:

- A claim-contest/in-flight/claims-branch-missing/claim-permission-denied pre-flight stop (`settle-and-merge.md`'s
  Claim-contest special case explicitly adds neither label, since there was nothing to release or
  classify).
- An ordinary build/test failure before `dispatch-retry-ceiling` is reached — the record keeps
  `auto:build` for up to two more genuine retries by design.

Without an explicit guard, the very next iteration of the *same* firing re-ranks the identical
group back to the top and reproduces the identical stop, burning the remaining budget on one stuck
record instead of reaching other eligible candidates.
A claim-permission-denied stop also ends the firing (`SKILL.md`'s Claim permission stop), so no next iteration runs. A render-failure stop ends the firing too (`SKILL.md`'s Render-failure stop, #5255), so no next iteration runs after it either.

## The rule

After each iteration, append one `{reason: 'firing', records: [number], detail: null}` entry per
that group's member issue number(s) to this run's session-scoped `dispatch-exclusions.json`
(`_shared/session-tmp-root.md`) via `appendExclusion` (`bin/lib/dispatch/exclusions.js` —
`appendExclusion` creates the file on its first call, same as every other reason's producer)
whenever this firing's attempt on that group did **not** end in a live-held or resolved
disposition:

- The first call's status line was not `DONE`/`DONE_WITH_CONCERNS`, or its `OUTCOME` was not
  `build-test-ok` (second call never dispatched) — append now. A `handoff` outcome is not this
  case: it is continued first, as the paragraph below says.
- The second call's `OUTCOME` was `failed`/`blocked` — Settle already released the claim, so the
  label-based pre-filter would let the group right back in — append now.

A call that handed off (`OUTCOME: handoff`, #4027) is judged on its last continuation's report
(`two-call-gate.md` section 8). The `handoff` itself is never appended: it holds a live claim and
this firing continues it. A refused handoff reports `build-test-blocked`/`blocked` and appends
like any other.

Do **not** append on `merged`/`armed`/`pending-review` (`pr-first`) or `ready-to-merge`
(`local-merge`'s own outcome vocabulary — see `_shared/integration-model.md`): those hold a live
claim (`bot:in-progress`) or are already resolved, so the ordinary claim/label mechanism already
excludes them from the next queue pull. Appending there would be redundant, not wrong — but the
point of this file is the two shapes that mechanism misses.

**A failed append stops the firing.** `appendExclusion` throws (message prefixed `appendExclusion:`)
rather than rewrite a corrupt, non-array or unreadable `dispatch-exclusions.json` from `[]`. When
the append exits non-zero, report its error line and stop the firing — never continue to the next
iteration: the next queue pull's truncation step reads the file through `readExclusions`, which
degrades it to `[]`, so no `firing` entry survives and the stuck group is re-selected. This is the
same stop every append site in the queue pull (`bin/lib/dispatch/queue-pull.js`) takes.

`queue-pull.js --rank` (the ranking, `bin/lib/dispatch/queue-pull.js`'s `rankNext`) reads this same file (absent or unreadable treated as `[]`, per
`readExclusions`'s own contract) and, via one `groupIsExcluded(g, entries, ['oversized', 'firing', 'driver-lane', 'engine-small', 'neighbour-in-flight'])`
call, excludes any matching group from the candidate pool — the same derivation that already
excludes an oversized group, not a separate one. `next`'s single-iteration alias never appends
`firing`-reason entries — there is no second iteration in the same firing for it to protect.

**A continuation reads this file before its first pick, not only appends to it afterward.** A
continuation of an existing firing — a session restart, a `continue` after compaction, any
resumption that re-enters `SKILL.md` Step 3's Loop — must run
`node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>]` (`--priority` as
`SKILL.md`'s `next` bullet says; it is what reads this file) for its very first candidate pick of
that continuation, and never
re-derive candidates from the raw `dispatch-groups.json` queue-pull output alone. The file is still
in place under the same session's temp root (`_shared/session-tmp-root.md`'s "Idempotency and
resume"), so skipping that read re-dispatches a group this same firing already drove to a stuck
outcome — the precise waste this file exists to prevent, and the one shape a continuation is most
likely to miss, since nothing in the raw queue pull looks any different.
