# Wrap-Up Review Console — reference appendix (#2546)

Rare-branch content split out of `review-console.md`'s operative head, read only when the head's
own citation points here. Nothing in this file runs on the common-case single-spec path.

## Multi-spec defer protocol — full procedure

Applies only when `MULTISPEC_REVIEW_DEFER=1` is set (by `/flow` multi-spec orchestration):

1. Do NOT present the console
2. Do NOT apply or revert any staged items — leave `staged/` and `decisions.md` untouched in the per-spec subdirectory
3. Append a final entry to this spec's `decisions.md`:
   ```
   AUTO {time} — Review Console deferred to multi-spec consolidated console. Per-spec staged items: {count}. Auto-decisions: {count}. Parent run dir: {MULTISPEC_PARENT_DIR}.
   ```
   `Auto-decisions` counts this spec's `AUTO` entries except `Phase exit` record lines (`AUTO … — Phase exit: {phase} phase exited at {sha}`, from `bin/phase-exit.js`), which trace phase boundaries, not decisions.
4. Write `verify-expectations.json` in this spec's own run directory (`$PIPELINE_RUN_DIR`, the per-spec `spec-{N}/` subdirectory) through the sanctioned writer — a direct Write there is refused from a worktree-isolated session (#2764): `node "${CLAUDE_PLUGIN_ROOT}/bin/set-verify-expectations.js" --run "$PIPELINE_RUN_DIR" --deferred design-caches,worktree,ephemeral-server,claim-release,run-dir-archival`, which leaves `{"version": 1, "memory": [], "upstream": [], "deferred": ["design-caches", "worktree", "ephemeral-server", "claim-release", "run-dir-archival"]}`. The five deferred cleanup items map 1:1 to `deferred`'s vocabulary (`cleanup-procedures.md`'s items 3/4/6/7/8). `memory`/`upstream` stay empty here — this spec's own M#/U# resolution never ran (deferred to the parent console); the parent's own consolidated run directory carries the real resolution once it completes, so a per-spec `verify` run against a `MULTISPEC_REVIEW_DEFER=1` spec will correctly render its `memory-updates`/`upstream-feedback` rows as `skip (nothing recorded)` rather than the more alarming `unknown (expectations file missing)` (a known, accepted limitation of per-spec verification under multi-spec defer, not a full resolution). The writer read-modify-writes, so an `oversightExempt` array `verification-brief.md`'s Oversight-floor gate already recorded in this same file is preserved. Exit 3 from that writer means the run dir is wrong — re-resolve `$RUN_ROOT` per `_shared/pipeline-run-dir.md` and retry; exit 2 is a malformed call to fix, never a reason to fall back to a direct Write.
5. Proceed to Phase 4's execution step, then the phase-trace report — the per-spec summary still renders, but its "Review Console" row reads `deferred — see multi-spec consolidated console`
6. Skip the run-directory archival in Phase 4's cleanup planning — the parent `/flow` orchestration owns archival of the multi-spec parent dir after its consolidated console completes

This is the *only* condition under which `/wrap-up` skips the Review Console when a run directory exists. Every single-spec run — in any mode — always runs the per-spec console.

## Auto-merge short-circuit — applicability detail

The maturation/applicability routing itself lives in `review-console.md`'s own "Auto-merge
short-circuit" section; this is the rationale behind its two "live, never the pack" clauses.

A pending `auto:merge-pending` label still routes to `auto-merge-short-circuit.md` so that file's
own maturation check can run (#309). `manifesto-authorized-merge.md`'s applicability check is the
`merge-authorization` lever (#715).

The grant read stays a **live** `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js" issue {n} --json labels --fresh` fetch, never the fact pack: a Phase
3 snapshot is minutes old by the time this routing decision runs, and a grant revoked in between
must not route a merge (#1930). `pack.recordLabels` in `{run-dir}/wrap-up-pack.json` is the
console's **audit snapshot** of those same labels only — render it beside the live verdict, never
in place of it. When the pack file is absent, or its field is `ok: false` (`gh-absent`, `no-forge`,
a failed query), omit the snapshot line entirely; a failure of the *live* read is still the
"Otherwise skip it entirely; do not read the file" branch, exactly as if the live labels didn't
carry the grant.

## Auto-resolution short-circuit — console-resolve.js execution detail

Full mechanics behind the `console-resolve.js` call in `review-console.md`'s "Auto-resolution
short-circuit" section. The CLI applies the stances in that section to every staged item
(`bin/lib/console/resolve.js`'s `SECTION_STANCES`, its prefix table `SECTION_MAP`) — a staged
patch is `git apply --check`ed first — stacked on the earlier patches in apply order, so a re-derived patch is judged at its position — and resolves to `stale — re-derive from Invariant:` when it
no longer applies, never applied blind, per `_shared/staged-patch.md`; an unrecognized staged
prefix lands in Pending review as `pending — unmapped-prefix`, never auto-approved; an
`sdd-ruling-*` item whose staged header does not show it safe lands as
`pending — sdd-ruling-deferral-no-defer-reason`, `pending — sdd-ruling-needs-human-decision`,
`pending — sdd-ruling-unclassified`, or `pending — sdd-ruling-unreadable` (the `sdd-ruling-*` bullet below); a `wrap-up-reference-*` item the initiative floor held (a `references` finding with
`hold: true`, a header carrying `Hold: yes` or a `Held:` line, or a staged diff naming a test file
or a merge-sensitive path — `reference-sweep.md` Step 4) lands as `pending — reference-repair-held`;
one whose finding or header is missing, duplicated or malformed, so the two cannot agree on
`Hold: no`, whose staged diff is missing or unparseable, or whose `merge-sensitive-paths` policy value cannot be read, lands as
`pending — reference-repair-unclassified`; one whose file cannot be read lands as
`pending — reference-repair-unreadable`; none is auto-approved; a staged item named by a `REFUSED` line in `decisions.md` is classified under **Refused — no defer reason**
before any prefix rule runs and resolves to `refused` — those rows are in the CLI's table like
every other row, and a `refused` item is never applied, at any tier, per `refused-proposals.md`.
The CLI also computes the merge half with both carve-outs (`merge.resolution` = `merge` |
`leave-open`, with the reason — it **never** runs the merge itself; a stored `merge` is not final
until the merge site's `--recheck-merge` confirms every member's passing verdict, and the resolve
names an unconfirmed half on stderr, #5833), appends one decisions block
(`AUTO {time} — Review Console: Console auto-resolved {n} item(s) at unattended
(console-resolve.js). Reversibility: per item.` plus one line per item), and writes
`{run-dir}/console.json` (`{resolved: true, mode: 'auto-resolve', at, ceiling, items, merge, droppedByTiebreak, filings, digests}` —
the write the reconciler's archival needs, #1854; `droppedByTiebreak` holds the read-only Dropped
by tiebreak block's rows, `filings` one `{item, fingerprint, title}` per planned can't-tell
filing, with no proposal text, #3949; `digests` one `{item, fingerprint}` per planned digest entry, #4679). That file may later gain an optional
`residueAcknowledgedAt`, written only by `console-residue.js --ack`/`--ack-all` (#3370); an item's stored resolution may later be rewritten by `console-resolve.js --set-item` (`refused-proposals.md`'s failed-execution rewrite — `apply` → `keep-staged`, adding `rewrittenFrom`/`rewrittenAt`, and dropping a stale `residueAcknowledgedAt`; a reference repair whose diff no longer applies at Phase 4 is rewritten `approve` → `pending — reference-repair-stale` the same way, per `execution-and-verification.md`'s Reference repairs bullet), and a `filings` entry whose fingerprint has no filed line in that dir's `decisions.md` reads as `filing-pending` residue (#4170), a `digests` entry with no digested line as `digest-pending` (#4679); and
`console-resolve.js --json` on a fresh resolution carries an `unresolved` array (the
`pending`/`keep-staged` items, `[]` when none); the idempotent re-render of an already-resolved
console prints the stored table and the `Needs a human` block as text whatever the flags.

### Resolution-to-step mapping

Each resolved value maps to exactly one execution step from `review-console.md`'s "On approval"
procedure — no row is left unrouted:

- `applied` — execute **nothing**. It is already in a commit; the row exists only so an override
  can revert it.
- `apply` on a **Pending review** item — step 1, which covers every staged item 5–7, not only the
  patches: a `.patch` via `_shared/staged-patch.md`'s `git apply` (a stale one takes the
  `Invariant:` re-derivation below), and a staged `.md` proposal (`polish-suggestion-*`,
  `visual-review-*`, `build-deviation-*`, `simplify-*`, `deepen-*`, `sdd-ruling-*`) applied
  as that step already describes for a non-patch item.
- A `design-decision-*` item never resolves `apply`: it carries no diff, so it stays `pending — design-decision-human-remedy`
  for a human to act on its `Remedy:` line (`record it in {file} — {route}`) — record the decision in the file it
  names by the route it states (`/claude-tweaks:design-wrapper explore` for the nudge); the plugin writes no decision file.
  A human who decides no record is needed settles it `dismissed`, reason `no-record-needed`: on an
  auto-resolved console, `node "${CLAUDE_PLUGIN_ROOT}/bin/console-resolve.js" --run "{item-run-dir}" --set-item '{name}' --resolution dismissed --reason no-record-needed`
  (exit 5: refused — not a pending `design-decision-*` item); interactively, the `no-record {#}` verb.
  A dismissed item is not residue.
- `apply` on an `sdd-ruling-*` item — ratify. It executes no code change, and what it writes
  depends on the staged header, classified by `bin/lib/console/sdd-ruling.js`'s
  `sddRulingRatifyAction` (#3942):
  - `accept` — a settled design decision (`Defers: no` with no `Defer-reason:` header line,
    or several `Defers:` lines, every one `no`, with no `Defer-reason:` line — agreeing lines
    ratify as one does, though the console-auto gate below holds them for a human).
    Still step 1: it writes the item's `Ledger:` row back to `accepted`, Resolution
    `ratified at Review Console — {the ruling's own "— why" clause, or "no — why clause on the ruling line" when it carries none}`
    — never an empty clause: `finish-console` rejects an `accepted` entry with no resolution text
    before writing anything (under Approve all,
    through `finish-console`'s existing `ledger` array — `review-console.md` step 11).
  - `file-record` — a deferral (`Defers: yes`, or any `Defer-reason:` header line) and, when a
    human ratifies (a tick, or Approve all at a human-present console), every ruling the
    console-auto gate below withholds — no `Defer-reason:` line, more than one, an invalid one,
    `needs-human-decision`, a missing `Defers:` line in a non-empty file, conflicting `Defers:`
    lines (`yes` and `no`), or a `Defers:` value other than `yes`/`no`: a human ratify of a
    gate-withheld ruling files the record too. Ratifying it files the deferred work, so it never
    ends as a bare `accepted` row: it composes a born-ready record proposal exactly as `reverse`
    does below (`specShapedBody`; Current State = the ruling and the finding it deferred;
    `keyFiles: [{ path, change }]` = the files the ruling's finding names, per
    `_shared/ledger-format.md`'s Key Files path rule (repo-relative file paths, a
    `:{digits}`/`:{digits}-{digits}` line suffix and a `#symbol` suffix stripped, omitted when the
    finding names no file); Deliverables = the deferred work; `Origin: SDD ruling ratified at Review Console`;
    `Defer-reason:` = the staged file's own `Defer-reason:` value when the header carries exactly
    one valid one (`needs-human-decision` included — the human's tick is the decision), else
    derived from `_shared/deferral-gate.md`'s Fix-now criteria exactly as `reverse` derives it
    below), stages it as `staged/ledger-record-sdd-ruling-{N}.md`, routes it
    through step 7 in the same pass, and — once step 7 has created the record — writes the row
    back to `deferred`, Resolution `ratified → #{new record}` (under Approve all, through
    `finish-console`'s `ledger` array, which refuses a `ratified` deferral with no record
    number). When step 7 declines or fails to create it, the row stays `open` with the cause
    logged — never `accepted`, never `deferred` without a record number.
  - Neither — a ruling whose staged file is empty, blank, or cannot be read
    (`sddRulingRatifyAction` returns `null`) is not ratifiable: nothing is filed or written, and
    the row stays `open` with the cause logged (on a PR console, `_shared/console-execution.md`'s
    Execution routing names it in `--filing-failed`).
  `reverse` (the Override vocabulary for a ruling row, `review-console-interactive.md`)
  composes a born-ready record proposal exactly as
  `_shared/ledger-format.md`'s Phase 3 `Keep` does (`specShapedBody`; Current State = the
  ruling and the finding it ruled on; `keyFiles: [{ path, change }]` = the files the ruling's
  finding names, per `_shared/ledger-format.md`'s Key Files path rule (repo-relative file paths,
  a `:{digits}`/`:{digits}-{digits}` line suffix and a `#symbol` suffix stripped, omitted when
  the finding names no file); Deliverables = the reversal;
  `Origin: SDD ruling reversed at Review Console`; `Defer-reason:` derived, never a constant:
  run `_shared/deferral-gate.md`'s Fix-now criteria against the reversed ruling's finding and
  stamp per that file's Deriving the value from the criteria — the closed fix wave is what
  makes a reversal whose criteria all hold that section's all-hold case, and a staged ruling
  with no finding text, or one that settled a design choice rather than a defect, carries too
  little to judge a criterion; a reversal files the fix the ruling declined, not a new idea),
  stages it as `staged/ledger-record-sdd-ruling-{N}.md`,
  routes it through step 7 in the same pass, and — once step 7 has created the record —
  writes the row back to `deferred`, Resolution `reversed → #{new record}`; when step 7
  declines or fails to create it (`refused-proposals.md`, a `gh` failure), the row stays
  `open` with the cause logged, so the nothing-left-behind gate surfaces it — never
  `deferred` without a record number, since terminal statuses are final. The console
  cannot change code for a reversal — the fix wave is closed — so filing is the only
  reverse action.
  Outside Approve all, an `accept` ratify writes the row directly at step 1
  per `_shared/staged-patch.md`'s Write-back to the ledger — the same per-item write that
  step already performs for a `.patch`; a `file-record` ratify and a `reverse` on any path
  write it at step 7, as above, never at step 1.
  Under `console-resolve.js --policy console-auto` (unattended) an `sdd-ruling-*` item resolves
  `apply` (ratify) only when its staged header shows it is safe (#3880): `Defers: no` with no
  `Defer-reason:` header line — a settled design decision, resolved exactly as before — or a
  deferral (`Defers: yes`, or any `Defer-reason:` header line) with exactly one `Defer-reason:`
  header line whose bare value is in `_shared/deferral-gate.md`'s vocabulary, other than
  `needs-human-decision`. A deferral without a valid reason resolves
  `pending — sdd-ruling-deferral-no-defer-reason`; a deferral whose one reason is
  `needs-human-decision` resolves `pending — sdd-ruling-needs-human-decision`, since its own
  reason says a human must decide (#4587); a header with no `Defers:`
  line, more than one, or a value other than `yes`/`no` resolves `pending — sdd-ruling-unclassified`,
  since the console cannot tell whether it defers; a staged file that cannot be read at all resolves
  `pending — sdd-ruling-unreadable` (the reconciler's gap names why: `no-staged-path`, `path-rejected`,
  `not-found`, or `read-failed`). None is ever auto-ratified, and the reconciler's
  `consoleAutoResolve` path withholds the same rows (`_shared/console-execution.md`).
  Not auto-ratifiable is not the same as not ratifiable: a human ratify of any of them is a `file-record`
  ratify (above) — `accept` for agreeing `Defers: no` lines — unless its staged file is empty,
  blank, or unreadable, which is not ratifiable.
  A `file-record` ruling that does auto-ratify resolves `apply` with the reason
  `ratify files a deferral record …`, and its record is filed at step 7 like a `Q#`; a failed
  filing follows `refused-proposals.md`'s failed-execution rewrite with `{name}` = the ruling
  item `sdd-ruling-{N}.md` — `console.json`'s item, never the derived
  `ledger-record-sdd-ruling-{N}.md` proposal — so the row stays `open`.
  A staged ruling's header may also carry `Class: behaviour`. A ruling the carry-forward labels `Class: procedural` (with `Defers: no` and no `Defer-reason:`) is never staged unless the route or an audit command fails — then it is staged with that header and ratifies like any other; otherwise procedural rulings never reach the console, and are logged in `decisions.md` as an `AUTO` line and an `observation` ledger row (#5449, `sddRulingRoute`).
- `apply` on a `Q#` item — step 7 (record creation), whose `refused-proposals.md` check still
  runs first (a `.shadow-dup` copy is composed by `shadow-dup-proposal.js` before that, as that step states); on an `M#` item — step 8 (the `_shared/learning-routing.md` memory write plus its
  `MEMORY.md` index line).
- `approve` — the curation steps: step 2 (Skill updates), step 3 (Documentation updates), step 4
  (Journey updates), step 5 (Configuration updates). A **Reference repairs** row has no numbered
  step of its own — it is applied by Phase 4's execution step, per
  `execution-and-verification.md`'s Reference repairs bullet, ahead of that step's Branch finish. Cleanup actions run at step 6.
  A **Reflection insights** row (`staged/wrap-up-reflect-insights.md`) runs at step 10. A Skill
  updates row for `staged/reflect-{n}.md` runs at step 2's reflect clause (`bin/reflect-apply.js`),
  not the Skills curation patch path.
- `filed` — on a `U#` item, step 9's `/claude-tweaks:feedback --pre-confirmed` filing (the `U#`
  divergence stated in review-console.md); on a Low-confidence or Contested item, step 7, its
  proposal composed by `console-filings.js` (review-console.md's "Can't-tell filings").
- `digested` — on a Low-confidence or Contested item, not step 7: post the digest line and log it per
  review-console.md's "Can't-tell filings". Nothing is filed for it.
- `dropped` — execute **nothing**. A tiebreak refuted the finding, or a human chose Approve all on
  its `drop` recommendation (`console-template.md`); its staged file stays in `staged/`, and the
  row is a final outcome, not residue.
- `carried` — execute **nothing** at the console: the item's decision fact is already in `{run-dir}/packet-facts/decisions.json` and reaches the human through the acceptance packet (`verification-brief.md`'s gather). It is terminal — not residue, so archival proceeds.
- `stale` — still step 1, but its re-derivation path only: rebuild the diff from the item's
  `Target:`/`Invariant:` preamble. Never `git apply` a diff the CLI already reported as failing
  `--check`, and never drop it silently.
- `dismissed` — execute **nothing**. A **Dismissed duplicates** row is a `.shadow-dup` copy
  byte-identical to its anchor (`shadow-dup-duplicate`): the anchor is its own item, routed on
  its own, and the copy stays in `staged/` like every other staged file. A Low-confidence or
  Contested staged file a later tiebreak verdict superseded — confirmed (the finding went through
  Step 3 Routing) or digested (the materiality digest holds it) — also resolves `dismissed`, as does
  one a cross-lens debate confirmed, or an inherited can't-tell partner (`covered by {carrier}`). A `design-decision-*` item a human settled `no-record-needed` resolves `dismissed` too.
- `keep-staged`, `pending`, and `refused` — execute **nothing**. They stay in `staged/`, are named
  in the closing pointer, and are never applied; `refused` rows have no default at any tier
  (`refused-proposals.md`).

**Retain `staged/` files** rather than deleting them — applied ones included (they stay as revert
artifacts, the same way the auto-merge short-circuit's own commit is still revertible).

## On approval — execution detail

Full detail behind `review-console.md`'s "On approval" step 11 (`verify-expectations.json`).

**`--file` writer (#2764):** never a direct Write into the run dir, which a worktree-isolated
session is refused — exit 3 from `set-verify-expectations.js` means the run dir is wrong
(re-resolve `$RUN_ROOT` per `_shared/pipeline-run-dir.md` and retry); exit 2 is a malformed call
to fix, never a reason to fall back to a direct Write.

**`--issues` form:** written on every resolution path: the `--issues` call on each non-Approve-all resolution (#3365), and the `issues` key of `finish-console`'s stdin payload under Approve all (#3394) — `engine-verify.js`'s
`resolvedIssueNumbers()` reads it only when no materialized header resolves (neither the run dir's
own `work/` nor the worktree mirror, which cleanup may already have removed by the time verify
runs), so it is harmless when a header resolves.

**`oversightExempt` preservation:** `verification-brief.md`'s Oversight-floor gate (#2383) may
have already read-modify-written this file earlier in the same run, once per exempted record;
both writers read-modify-write, carrying `oversightExempt` forward unchanged.

**Absent vs. empty file:** an absent file and an empty one are DISTINCT states to the `verify`
verb (`engine-verify.js`): absent means this write step itself didn't run, empty means it ran and
found nothing to record — write the file even when `memory`/`upstream` are both empty, consistent
with "no memory file is ever written" under `--dry-run`.

### Non-zero exit codes — full rationale

Exit code 4 (ceiling not granted) → skip the short-circuit section and proceed to "Present a real
stop," the ordinary path. Exit code 5 (this run's `console.json` is already a console rendered on
the PR and awaiting a human, or it will not parse — the CLI wrote nothing either way) → never
"Present a real stop": exit 5 only arises once the ceiling check passed, and an `unattended`
console never asks, human present or not (`[IL-167]` — `pre-tool-use.js` denies that question).
A rendered console is somebody's open decision and no flag overwrites it, so a console on the PR
follows `_shared/console-on-pr.md`'s Headless conclusion (report `pending-review` with the PR URL);
an unparseable one stops and reports the CLI's stderr, like exits 2 and 3. Exit codes 2 and 3 (malformed invocation / `--run` not anchored) → a
HARD-GATE failure: stop the wrap-up and report the CLI's stderr — an unattended run has nobody to
answer a real stop. Exit code 6 (a control-mode carry write failed) → stop with `flow/failure-cards.md`'s Generic gate failure card naming each item stderr lists. Send one consolidated `PushNotification` summarizing the run, at the same
point the auto-merge short-circuit sends its own FYI (`_shared/autonomy-ceiling.md`'s Notification
section) — one notification for the whole run, never one per item. End with the absolute path to
`decisions.md`, `console.json`, and any retained `staged/*` files, so the operator has a concrete
pointer even though nothing prompted at `unattended`.
