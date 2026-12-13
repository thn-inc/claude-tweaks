# Flow — Claim the Targets (Step 2.8)

Loaded by `/claude-tweaks:flow` Step 2.8, after materialize's shape gate (2.7) and before the
Config Manifesto (Step 3). Relocated from `skills/dispatch/claim-outcomes.md` — the posture
logic below is unchanged from that file; only the call site moved, per #463's identity
unification (claim identity is `basename($PIPELINE_RUN_DIR)`, never a separate variable).

**The one call.** `SKILL.md` Step 2.8 claims every target in one call, and carries its exit branches:
`node "${CLAUDE_PLUGIN_ROOT}/bin/claim-targets.js" --run-id "$(basename "$PIPELINE_RUN_DIR")" --targets {n}[,{m}…] --steps {steps} [--keep-going] --run "$PIPELINE_RUN_DIR"`
With `--steps`, the CLI applies the step-list skip-guard below itself. This file is that call's spec. Read it
on a non-zero exit, for a non-empty `skipped` array's cards, for the `gh`-absent MCP procedure, or for a direct
invocation's identity mint and file-overlap warning.

## Skip-guard

Skip this step entirely (log nothing beyond a one-line note, proceed straight to Step 3) when
any of:

- The project's `work-backend` is `local-files` (per `_shared/work-record-config.md`'s config
  key table) — no claim infrastructure exists on that backend.
- The input has not yet resolved to a record reference (topic-name mode, before resolution —
  `SKILL.md`'s Input resolution case 2, still mid-search).
- **Every** named target's claim already shows `claim.runId === basename($PIPELINE_RUN_DIR)` —
  read each target's claim blob (`_shared/issue-claims.md`'s "Reading claim state") and compare.
  This catches a resume invocation whose step list still contains `build` or `test` (so the
  condition below doesn't apply) where this same run already holds the claim from an earlier,
  interrupted pass — e.g. `PIPELINE_RUN_DIR="{run-dir}" /claude-tweaks:flow {target} test` resuming
  after a build-gate failure that left the claim held per `failure-cards.md`. The resumed
  invocation inherits the same `PIPELINE_RUN_DIR` the original claim was written under, so the
  blob still reads `'live'`/`'stale'` under this run's *own* identity and "Reading claim state"
  exposes a non-null `claim` to compare against — without this check, the claim attempt below
  would read that as contested and self-block a run that already owns the record. If a target's
  claim-blob read is itself unreadable or fails during this check, treat that target as **not**
  already owned by this run — fall through to the claiming procedure below, whose own fail-closed
  handling (`'unreadable'` fails closed to contested) then applies; a read failure at this
  skip-guard stage must never cause an incorrect skip of a target this run doesn't verifiably
  already own.
- **The resolved step list (`SKILL.md` Step 1, item 4) contains neither `build` nor `test`** — a
  teardown-only or resume-from-review-onward invocation has nothing left to build, so there is
  nothing left to lock. `claim-targets.js --steps` applies this guard itself: it claims nothing and
  exits 0 with `skipGuard: "no-build-or-test"`. This covers the invocation shapes that would otherwise reach the claim
  attempt below with no self-owned `runId` to match against the condition above: a dispatched
  group's *second* Task call (`review,polish,wrap-up` — already claimed by the first call's
  Step 2.8 run), and any `wrap-up`-only invocation, whether a human resuming a parked run
  (`PIPELINE_RUN_DIR="{run-dir}" /claude-tweaks:flow "{target}" wrap-up` per
  `dispatch/SKILL.md`'s Reporting section) or the failure-path teardown-only call
  (`dispatch/two-call-gate.md` section 5's identical invocation shape).

  Keying this on step-list shape rather than on claim state is deliberate, and closes a real
  window. Settle releases the claim before the teardown call reaches this step, so that call would
  otherwise find no `runId` to match and fall through to a reclaim — but between Settle's release
  and that reclaim the record sits genuinely unclaimed and re-eligible, and a concurrent
  `dispatch next` firing could claim it first. This step would then see `'live'` under someone
  else's `runId` and contest, stopping the pipeline before Step 3 with wrap-up never run and the
  worktree never torn down, stalling `dispatch/SKILL.md`'s sequential per-group worktree loop
  (`[IL-116]` forbids a raw removal as an escape hatch). Skipping Step 2.8 outright for any
  `wrap-up`-only step list closes that window entirely rather than narrowing it.

  Skipping loses no safety: `wrap-up`'s own Section E release step still ownership-checks
  (`claim.runId === basename($PIPELINE_RUN_DIR)`) before releasing and correctly no-ops when this
  run doesn't own the claim — this only stops re-acquiring a lock nobody needs for a run that will
  only run cleanup. The condition is also deliberately broad, so it matches a human directly
  invoking `/flow #{n}` with a hand-picked non-build/test step list (e.g. `review,polish`) against
  a record this run has never claimed. That's intentional: a step list lacking both `build` and
  `test` has nothing to build regardless of who invoked it, so there is no work here a lock would
  need to protect.

Otherwise, proceed below.

## Resolve this run's identity

Step 2.8 runs *before* Step 3 (Config Manifesto) would otherwise create or adopt a run
directory, so the claim needs an identity to claim under before one necessarily exists yet:

- **`$PIPELINE_RUN_DIR` already set** (a dispatched run — `dispatch/SKILL.md` Step 4 mints the
  group's directory, mkdir-only, before either Task call) — use it as-is. Do not create
  anything; Step 3 will adopt this same directory per `steps-and-gates.md`'s
  Adopting-an-inherited-run-directory case 1 or 2.
- **`$PIPELINE_RUN_DIR` unset** (a direct human invocation) — mint it now, the same mkdir-only
  operation `dispatch/SKILL.md` Step 4 performs for a dispatched group: run
  `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" resolve-run-dir --spec-slug "{spec-slug}" --create`
  (`_shared/pipeline-run-dir.md`'s Anchoring section — mkdir only; Step 3 writes `config.yml`/
  `decisions.md` when it adopts the now-set `PIPELINE_RUN_DIR` per case 2). Export the printed
  path as `PIPELINE_RUN_DIR` for the rest of this pipeline invocation. `{spec-slug}` follows `_shared/run-dir-resolution.md`'s SPEC_SLUG conventions
  (`spec-{N}` single, dash-joined multi with the load-bearing `spec-` prefix, or a topic slug). The directory's own ISO-timestamp prefix is
  minted by `resolve-run-dir` itself per `_shared/run-dir-resolution.md`'s ISO-timestamp rule
  (`date -u`) — this step never composes the timestamp by hand.

Either way, `basename($PIPELINE_RUN_DIR)` is this run's claim identity for every target below.

## File-overlap warning (never a gate)

**Skip this check entirely when `$PIPELINE_RUN_DIR` was already set on entry** (a dispatched
run, per "Resolve this run's identity" above): dispatch already applied its `neighbour-in-flight`
guard and builds per record (`dispatch/design-notes.md`), so a note advising a co-build would
contradict it. The rest of this section is for a direct human invocation.

Before claiming, check whether any named target file-overlaps an open, unclaimed record. Read
the same open-queue set `dispatch/SKILL.md` Step 2 uses (open + no `bot:*`, not filtered to
`auto:build` here — this is informational, not a selection), then run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/preflight-records.js" {target} [{target} …] {other-open-issue} [{other-open-issue} …] [--repo [host/]owner/name]
```

passing every named target together with that open-queue's issue numbers as positional
arguments — read its `directOverlaps` output field (`[{a, b, files}]`, one entry per pair of
records sharing a key file, from `directOverlaps` in `bin/lib/issues/grouping.js` over each
fetched record's key files); not `overlapGroups`, whose transitive groups would chain records
that share nothing with each other. Read the CLI's `--help` for the remaining flags. On a hit —
a `directOverlaps` pair with exactly one side among the named targets — surface one line per
such pair:

```
Note: #{target} overlaps open #{other} (untracked file overlap: {files}) — consider
/claude-tweaks:flow #{target},#{other} to claim and build them together.
```

Proceed with only the named target(s) regardless — this is a warning, never a gate, and never
auto-expands the human's explicitly named list. With `gh` unavailable, or on any non-zero exit,
skip the warning — no retry, no stop — and write one `SKIP`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/flow" --status SKIP --step "Step 2.8 file-overlap warning (skipped)" --text "condition: preflight-records.js exited non-zero or gh unavailable → fallback: overlap warning not computed; claim proceeds on the named targets only." --reversibility n/a
```
No new grouping computation is added to flow: this reuses the `bin/preflight-records.js`
primitive that `multi-spec.md`'s pre-flight already calls; flow gains no queue-wide knowledge
beyond this one warning check.

## Claim every named target, all-or-abort

Per `_shared/issue-claims.md`'s group-claim rule: claim **all** named targets before proceeding
to Step 3 for any of them. One invocation claims the whole list:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/claim-targets.js" --run-id "$(basename "$PIPELINE_RUN_DIR")" \
  --targets {n}[,{m}…] --steps {steps} [--keep-going] --run "$PIPELINE_RUN_DIR" [--resume-pr "$RESUME_PR"]
```

`{steps}` is the resolved step list (`SKILL.md` Step 1, item 4), comma-joined. Pass `--keep-going`
only when this run is in `keep-going` mode (below); a default-mode run (single- or multi-target)
omits the flag. Pass `--resume-pr` only for `RESUME_PR=<url>` — exit 3's in-flight variant below
states what it changes. The CLI implements `_shared/issue-claims.md`'s "The
lock" steps 1-6 — read, classify, and the create-only/conditional/contested branch — via
`bin/lib/issues/claim-store.js`, the one contents-API implementation this CLI and
`reconcile/release-merged.js`'s release path both delegate to: the absent branch that
`_shared/issue-claims.md`'s bash prose renders as the `__ABSENT__` sentinel is, inside the CLI, a
404-status read (a normal outcome for a never-claimed target) — same classification, different
mechanism — and the `@base64d`+sha single-read (one `gh api` call decoding GitHub's
newline-embedded base64 and keeping the blob sha the conditional write needs) live inside that
one module, not restated here. It classifies each
read exactly per `_shared/issue-claims.md`'s "Failure posture" table: `'absent'` → create-only
write; `'tombstone'`/`'stale'` → conditional write (a legitimate re-claim, not a contest) unless
the in-flight check below finds an open PR (exit 3);
`'live'` → contested, holder identity attached; `'unreadable'` → fails closed to contested with no
holder identity (`null`). It also applies the per-target self-owned check first, scoped to
`'live'`/`'stale'` blobs: a target whose live or stale claim blob already reads
`claim.runId === basename($PIPELINE_RUN_DIR)` — this run resuming after a partial interruption —
lands in the JSON envelope's `alreadyOwned` array rather than being reclaimed or contested against
itself, since `classifyClaimBlob` has no self-claim exemption and would otherwise classify this
run's own `'live'` blob as contested against itself. A self-owned `'tombstone'` is not routed to
`alreadyOwned` — a released claim is not still held, so it falls through to the ordinary
`'tombstone'`/`'stale'` conditional-write branch and is legitimately re-claimed like any other
tombstone. On a
successful claim it bootstraps `bot:in-progress` (per `_shared/label-bootstrap.md`) and posts the
claim comment (`claimPayload`'s `commentBody`) for that target — best-effort: a label or comment
failure is logged to stderr and never un-claims the target. An `alreadyOwned` target gets the same
`bot:in-progress` re-assert (no second comment) — a resumed claim may never have been labeled, and
the queue pull's `bot:*` pre-filter and dispatch's second-call state-check both read that label.

**Log the claim (mandatory, #2492).** Immediately after this call exits 0, for every target in
its `claimed` array (both transports — the CLI's own JSON envelope on the `gh` path, the manual
MCP procedure's own successful writes on the `gh`-absent path), write one `decisions.md` entry so
a successful Step 2.8 always leaves a local, durable trace independent of a fresh `gh`/MCP read
against `claims-registry`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --status AUTO \
  --section "/flow" --step "Step 2.8" --reversibility high \
  --text "claimed #{n} (bin/claim-targets.js, transport: {git|contents-api|mcp})"
```

On the `gh` path, `claim-targets.js` itself already writes this exact line — via `--run` on the
invocation above — for every target in its `claimed` array (#2775), so the `log-decision.js` call
just shown is required only for the `gh`-absent MCP procedure's own successful writes.

For a target the MCP procedure reclaimed through `_shared/issue-claims.md`'s resume exception
(`RESUME_PR`, #4588), the hand-logged `--text` carries the suffix the CLI writes for it —
`claimed #{n} (bin/claim-targets.js, transport: mcp, resume-pr: {url})`, `{url}` being the
`RESUME_PR` value.

This does not itself guarantee the CLI/procedure was invoked — an agent that skips the claim call
above skips this log line too, for the same reason. It exists so a **later** phase (`/wrap-up`'s
Review Console, a `/tidy` sweep, or a human auditing `decisions.md`) can tell "Step 2.8 ran and
claimed cleanly" apart from "Step 2.8 was silently skipped" without a live registry read, and so
`checkBookkeepingStampsGate` (see the backstop note below) has a local signal to check against.

**Mechanical backstop (closed by #2526).** Like its sibling bookkeeping stamps —
`record-worktree` and, under `integration-model: pr-first` (`_shared/integration-model.md`),
the PR-early draft-PR open — this step's `decisions.md` claim-log line is enforced by
`bin/lib/hooks/pre-tool-use.js`'s `checkBookkeepingStampsGate`: once the run's materialize commit
lands, its `hasLoggedClaim` check denies the next covered write (and in particular the
phase-exit `git push`) until every materialized record carries that line (added in #2526,
shortly after #2492 below first documented the gap — both landed 2026-09-20).

**Historical gap (pre-#2526, confirmed root cause of #2401's investigation).** Before #2526
landed, this step was prose-only, with no code path enforcing it independent of the
orchestrating agent's own compliance — #2492 confirmed this the hard way: a
`/flow #{n} build,test` dispatch completed a full build and test pass with no
`claims/issue-{n}.json` blob ever written on `claims-registry`, and none of this file's own
skip-guard conditions applied to that dispatch shape — the call was simply never made.
Record #2329 is a second, earlier instance of the identical failure mode: its materialize
commit landed 2026-09-14 (run `2026-09-14T040051-record-2329`), six days before #2526's fix
(2026-09-20) — at build time there was no mechanical gate to have caught the missing claim.
`bin/claim-targets.js`'s own write path was never the gap (`tests/bin-lib/claim-targets/claim-targets.test.js`
already covers the create-only/conditional/contested/transient/unverified-write-back cases in
depth, including the exact write-then-verify race #2073 closed).

This CLI is the `gh` transport only — its `deps.gh`/`deps.ghApi` shell to real `gh` (per
`gh-api-module-pattern`'s injectable-runner convention). In a `gh`-absent environment
(`_shared/github-write-transport.md`'s MCP routing), this CLI does not apply: follow
`_shared/issue-claims.md`'s "The lock" steps 1-6 directly via the MCP contents-API calls, per
target, exactly as before this CLI existed — read them from the composed `claims` bundle (`node "${CLAUDE_PLUGIN_ROOT}/bin/compose-context.js" --run "$PIPELINE_RUN_DIR" --step claims "${CLAUDE_PLUGIN_ROOT}/skills/_shared/issue-claims.md"`, then `$PIPELINE_RUN_DIR/context/claims.md`; the run directory always exists here, set or minted mkdir-only by "Resolve this run's identity" above, and the composer needs only the directory, not `config.yml`); if the compose command is unavailable or exits non-zero, read the named source files directly.

**Read back the `bot:in-progress` add (MCP, #3131).** On the MCP path nothing reports a failed
label add the way the CLI's `labelFailures` does, and a hold whose label never landed is invisible
to `/dispatch`'s label pre-filter (#1350 was re-selected that way). So after each target's claim
write succeeds, read the labels back (`issue_read`, `get_labels`). A failed read counts as absent.
When `bot:in-progress` is absent, retry the add once through `mergeLabelNames`'s
read-then-merge-then-write (`bin/lib/issues/label-write.js`, `add: ['bot:in-progress']` — never a
bare one-label array, per `_shared/github-write-transport.md`'s Full-replace hazard), then read
back once more. Still absent: trace it and move on — the claim is never aborted, since the label
stays best-effort and the claim read stays the authoritative hold check:
`node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/flow" --status SKIP --step "Step 2.8 bot:in-progress projection (degraded)" --text "condition: label still absent on #{n} after one mergeLabelNames retry → fallback: claim kept; dispatch's label pre-filter will not see this hold" --reversibility n/a`.

**Confirming the manual MCP path actually landed (#1728).** The hand-run procedure above has no CLI enforcing that every step actually ran, so before this call (or a `build,test`-scoped headless dispatch call) reports `DONE`/`build-test-ok`, run `node "${CLAUDE_PLUGIN_ROOT}/bin/verify-run-bookends.js" --run "$PIPELINE_RUN_DIR" --targets {n}[,{m}…]` — a mechanical, `gh`-independent check (it reads the claim via git, never `gh`) confirming this run's `worktree` stamp, its `pr` stamp under `pr-first`, a committed `work/{n}-spec.md`, a canonical `Step 2.8: claimed #{n}` line and a live claim per target, by direct inspection rather than trusting the manual procedure was followed correctly. Dispatch's first-call template requires the same check on every transport (#2912). Exit 0 → proceed. Exit 1 → the named bookend(s) in its `missing` array were never confirmed: run each `missing` entry's `remedy`, re-run the check, and report `BLOCKED`/`build-test-blocked` instead of a false `DONE`/`build-test-ok` only if it still exits 1, per this issue's own Acceptance Criteria. Exit 2 → a malformed invocation, not a missing bookend: correct the `--run`/`--targets` arguments and re-run — never `DONE` on it. A `verify-run-bookends: degraded —` stderr line (exit 0 or 1; the run's `config.yml` carries no valid `integration-model` pin, per `_shared/integration-model.md`) is logged as a `SKIP` decision by the check itself; only when its JSON says `logged: false`, log it via `log-decision.js --status SKIP --text-file "{text-file}"`, where `{text-file}` holds `condition: {stderr line} → fallback: PR-bookend check not run` per `_shared/auto-decision-log.md`'s Text from git or a user paragraph (the stderr line interpolates the config path), never treated as a failure or a missing bookend.

**Branch on exit code:**

- **0** — every target claimed (default mode), or every non-skipped target claimed
  (`--keep-going` — see below). Proceed to Step 3. A failed stale-claim open-PR check (#4423)
  does not change this: that target reclaims, with one stderr warning.
- **3** — contested. The CLI ran without `--keep-going` and stopped at the first target it could
  not claim; stdout carries `{contested: [{issue, holder}], released, releaseFailed}` —
  `released` lists every target *this invocation* had already claimed and successfully released
  before hitting the contest (empty for a single-target run, or when the contested target was
  first in the list); `releaseFailed` (`[{issue, error}]`, empty when none) names any of those
  targets whose fresh read or tombstone write failed during that release — still claimed under
  this run's identity, left to expire via the claim's own TTL rather than dropped silently. The
  CLI already attempted the all-or-abort release — nothing further to release here. Gather
  liveness evidence (below) and render the contest card using the reported `holder`.
- **3 (in-flight variant, #315)** — stdout instead carries `{inFlight: [{issue, link}], released,
  releaseFailed}` when the stopped target's blob was a `pr-opened:` tombstone whose linked PR
  `gh pr view` still reports `OPEN` (`_shared/issue-claims.md`'s in-flight detection, moved from
  `claim-engine.js` into `claim-store.js`'s `tombstoneInFlightPr` — see #787), or a `'stale'`
  claim whose run's marker sits on an open PR (#4423, `claim-store.js`'s `staleClaimInFlightPr`)
  — a build for this issue already exists, not a competing claim. There is no `holder` to
  report; skip the liveness-evidence steps below and render instead:

  ```markdown
  ## Flow: Claim in-flight

  #{target} already has an open PR ({link}) from a prior build — not re-claiming.
  Next: resolve or merge that PR before dispatching a fresh build.
  ```

  No `AskUserQuestion` from this card itself — same as the contest card, this file never asks.

  **Resume exception (#4588).** Only an invocation carrying `RESUME_PR=<url>` (`dispatch resume`)
  forwards `--resume-pr "$RESUME_PR"`; without it this stop is unchanged (#4423). With it, a
  `'stale'` claim whose in-flight link is exactly `<url>` is re-claimed by the ordinary conditional
  write instead of stopping here, and the envelope gains `resumedPr: [{issue, link}]` — branch on
  the exit code, never on `resumedPr`. A `pr-opened:` tombstone still stops (close-out owns it); a
  `'stale'` claim whose link differs from `<url>` still stops too (another build's PR). Both
  render the card above.

  **Route into the existing build's resume/merge-decision machinery (#958), when a human can act
  on it.** Skip this routing entirely when `DISPATCH_HEADLESS=1` was set on this Task call's
  invocation (`dispatch/settle-and-merge.md`'s Claim-contest special case already self-reports and
  stops for this exact stop shape — nobody headless is present to answer a resume confirmation);
  the card above is the terminal output for that form. Otherwise, parse the PR number from the
  trailing path segment of `link` (already validated same-repo-PR-URL-shaped by
  `tombstoneInFlightPr` or `staleClaimInFlightPr` before this branch is ever reached) and save
  the body with `gh pr view {number} --json body --jq .body > "{body-file}"` (its own Bash call),
  `{body-file}` being what `node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value
  pr-body-{number}.md` prints. Read the `claude-tweaks-run: {run-id}` marker from that file
  (`_shared/pr-early-run-lifecycle.md`'s dual-marker scheme — the plain-text form, since this read
  has no preference for the HTML-comment one). **Validate `{run-id}` before using it for anything**: a PR body is editable by
  anyone with write access to it, so this value is exactly as untrusted as `link`, and gets the
  same reject-rather-than-sanitize treatment `tombstoneInFlightPr` already applies there — require
  it to match `^\d{4}-\d{2}-\d{2}T\d{6}-[a-z0-9][a-z0-9-]*$` (the canonical run-id shape,
  `_shared/run-dir-resolution.md`'s ISO-timestamp + spec-slug convention) with no `/` or `..`
  anywhere in it; a value that doesn't match is treated identically to no marker found. Once
  `{run-id}` validates, run `node "${CLAUDE_PLUGIN_ROOT}/bin/pr-resume-line.js" --body-file
  "{body-file}" --run-id "{run-id}"`. It parses the line under the PR body's last `### Resume`
  heading with `pr-body.js`'s `parseResumeLine`, the parser twin of the composer
  `_shared/pr-early-run-lifecycle.md` Step 3 uses, so this file states no grammar of its own, and
  prints one JSON line: a `resume` verdict, a `resolve` of `no-resume-line` or
  `resume-line-shape`, or a `failure`. No marker found, the marker fails that validation, `gh`
  unavailable, the resolved `$RUN_ROOT/.claude-tweaks/pipelines/{run-id}` directory absent (a
  foreign PR, or one whose run dir was already reaped), or a `resolve` verdict or a `failure` from
  the CLI — the card above is the terminal output; there is nothing safe to route into. A failed
  `gh pr view`, a non-zero CLI exit, or stdout that is not one JSON line also leaves that card
  standing. Route onward only on a `resume` verdict: follow
  `dispatch/resume-confirmation.md`'s full "Confirm before resuming" procedure now, passing the
  `resume` verdict's own `target` (the found run's actual record composition, single- or
  multi-spec, `flow/multi-spec.md`'s "Multi-spec runs share one PR" — never substitute this claim
  loop's own single stopped target for it; the two coincide only in the common single-record
  case) and the validated `{run-id}`'s resolved directory as `{run-dir}`. That file's own
  freshness probe (`check-resume-freshness`) is what tells a genuinely still-running build
  (`BLOCKED` — report the line verbatim and stay stopped, exactly as an unresolved run-id would)
  apart from one that only looks in-flight because its tombstone hasn't caught up yet (`OK` — its
  own `AskUserQuestion` offers Resume); this call site makes no freshness judgment of its own, and
  asks nothing directly — either the headless skip above or `resume-confirmation.md`'s own gate
  owns every user-facing decision here.
- **4** — transient `gh` failure, same fail-fast/all-or-abort shape as exit 3: stdout carries
  `{transient: [{issue, error}], released, releaseFailed}`, release already attempted. Render the
  transient-failure card below. Also covers a pre-claim repo-slug resolution timeout (#3065) — a
  `gh repo view` timeout is retried once, then, if it still fails, reported here with every
  requested target listed in `transient` and empty `released`/`releaseFailed` (nothing was claimed
  yet); stderr names the timeout and the `gh-timeout-ms`/`CLAUDE_TWEAKS_GH_TIMEOUT_MS` override.
  Also covers a `claims-registry` branch still missing after a successful bootstrap (#4495) —
  `error: 'claims-branch-missing'`, or a bootstrap that hit a secondary rate limit,
  `error: 'claims-branch-bootstrap-rate-limited'`, or a network failure (a primary rate limit included),
  `error: 'claims-branch-bootstrap-network-failure'` — all rendered on the same transient-failure card.
- **5** (#2073) — a claim write reported success but the post-write read-back never confirmed it
  (a live claim carrying this run's `runId`) — same fail-fast/all-or-abort shape as exit 3/4: stdout
  carries `{unverified: [{issue}], released, releaseFailed}`. The CLI first retries the contents-API
  read-back a bounded number of times (`verifyClaimLandedWithRetry`) before calling a write
  unverified. On the default all-or-abort path it then also attempts to release the unverified
  target's own write, so the target is named in `released` when that release lands, or in
  `releaseFailed` when it does not (a failed release leaves that claim to its TTL). Under
  `--keep-going` the unverified target's release is skipped and its write stays as the write left
  it (`_shared/issue-claims.md`'s Post-write verification paragraph). (#4265) Every release in this
  abort re-reads the blob and tombstones it only when it is live under this run's `runId`; any other
  state — a competing run's live claim included — is left untouched (label kept) and named in
  `releaseFailed` as `{issue, error: "not this run's live claim (<state>)"}`, `<state>` being `live`,
  `absent`, `stale`, `tombstone` or `unreadable`. Render:

  ```markdown
  ## Flow: Claim unverified

  #{target}'s claim write reported success, but re-reading it did not confirm a live claim under
  this run. Next: re-run the claim step, or use `/claude-tweaks:tidy` to inspect and, if warranted,
  repair the blob.
  ```

  No `AskUserQuestion` — same as the contest and transient cards, nothing to choose between.
- **6** (#4495) — the `claims-registry` branch was missing on origin and creating it was refused
  — a permission error, a ruleset, `gh` absent; a network failure is exit 4 instead — also under
  `--keep-going`: stdout carries `{branchMissing: {branch, reason}, released, releaseFailed}`,
  stderr carries the remedy. Render:

  ```markdown
  ## Flow: Claims branch missing

  The `claims-registry` branch is missing on origin and could not be created: {reason}.
  Next: create `claims-registry` on origin from the default branch, then re-run.
  ```

  No `AskUserQuestion` — nothing to choose between.
- **7** (#4899) — GitHub refused a claim read or write for permissions (a plain HTTP 401/403 — a
  rate-limited 403 is exit 4), also under `--keep-going`: stdout carries
  `{permissionDenied: {issue, operation, reason}, released, releaseFailed}`, stderr carries the
  remedy. Render:

  ```markdown
  ## Flow: Claim permission denied

  GitHub refused the claim {operation} for #{target}: {reason}.
  Next: check the token's access to this repository and the `claims-registry` branch.
  ```

  `{target}` is `permissionDenied.issue`; `{operation}` and `{reason}` are the same-named fields.
  No `AskUserQuestion` — nothing to choose between. A dispatched run (`dispatched: true`) also
  reports `OUTCOME: build-test-blocked` (`OUTCOME: blocked` on a second call), `ISSUE #{n}: failed:claim-permission-denied` and
  `STATUS: BLOCKED`, which stops the dispatching firing (`dispatch/SKILL.md`'s Claim permission stop). This is the `gh` transport only:
  the gh-absent MCP claim procedure does not reach this stop, and a refused claim there stays the transient `## Flow: Claim failed` card (#4899).
- **2** — malformed invocation or missing dependency (a bad `--run-id`/`--targets` value, `gh`
  absent, or a non-timeout repo-slug resolution failure — a real auth error or 404, never a
  timeout, which is exit 4 instead per #3065) — a bug in this call, not a claim outcome. The
  exception is an origin host the origin-host gate refuses (`claim-targets: unknown-host —
  {refusal}`, #4794): that is an environment stop, not a bug in the call — the refusal text names
  its remedy (export `GH_HOST` as the host the origin really reaches, per the refusal), and nothing
  was claimed. Treat as a hard stop. The gh-absent MCP claim procedure does not reach that refusal; it claims
  on the GitHub MCP's host.

**On exit 3, 4, 5, 6, or 7** — release nothing further (the CLI's `released`/`releaseFailed` already covers
the attempt; a non-empty `releaseFailed` is not this step's problem to retry — the named claim
simply rides out its TTL). When this
invocation minted the run dir itself (`PIPELINE_RUN_DIR` was unset on entry) and it still holds no
`config.yml` (never adopted), remove the minted directory immediately — an empty mint left in
place sorts newest and steals the hook fallback resolver's attribution until the reconciler's
`orphaned-mint` sweep catches it (~24h); a dispatch-minted dir (`PIPELINE_RUN_DIR` set on entry)
belongs to the caller and is left in place. Then stop the pipeline before Step 3 (no worktree,
nothing else left behind).

Before rendering the exit-3 card, gather holder-liveness evidence — read-only, best-effort, never
more than a few seconds; absence of any artifact is evidence, not an error, and the card must
render a verdict either way — never block on the lookup:

  1. The reported `holder` JSON already carries the identity fields (`runId`, `sessionId`,
     `claimedAt`, `ttlHours`, `host`) — no extra read needed (`null` on `'unreadable'`; render
     the card's holder fields as `unknown` in that case).
  2. **Same host?** Compare the blob's `host` to `hostname` — string equality only, no
     network probing. Different → verdict is **Remote holder**; skip steps 3-4.
  3. **Worktree match:** derive the bare `spec-{ids}` portion of the holder's `runId` (strip
     the `{ISO-timestamp}-` prefix — e.g. runId `…T210742-spec-686-687` → `spec-686-687`) and
     grep `git worktree list` for it, locked or not — it matches both the native
     `.claude/worktrees/flow-spec-{ids}` naming (illustrated above) and the documented
     git-fallback naming (`.worktrees/flow/spec-{ids}`, `.worktrees/spec-{ids}`). Match the id
     list as a **whole token**, never a bare substring: a hit counts only when the character
     after it is not a digit and not a hyphen followed by a digit — `spec-72` must not match
     `spec-720-…`, and `spec-720-721` must not match `spec-720-721-722-…` (a different run's
     worktree). If more than one line still matches, list every match in the card's worktree
     slot and treat the step as matched for verdict purposes.
  4. **Transcript freshness:** the holder's transcript lives at
     `~/.claude/projects/<project-slug>/<sessionId>.jsonl` (path rule per
     `feedback/session-evaluation.md` — slug is the session's absolute cwd with `/`, space,
     and `.` each replaced by `-`). A session inside a linked worktree writes under the
     *worktree's* slug, not the main checkout's — check the main-checkout slug AND the
     worktree-derived slug (from step 3's match, when one exists) before declaring no
     transcript. Take the file's mtime.
  5. **Verdict:** transcript mtime within the last 60 minutes (a judgment default, not a
     protocol constant) → **Live sibling**; same host but no transcript activity within that
     window (or no transcript found) → **Stale holder**; different host → **Remote holder**. The
     worktree match from step 3 still counts for a Stale-holder verdict: a matched worktree
     (locked or not) means the holder may still be alive even without a findable transcript, so
     the card's Stale-holder next step must not recommend reclaim in that case — it directs the
     user to inspect the matched worktree instead.

  ```markdown
  ## Flow: Claim contested

  #{target} is already claimed by run {holder-runId} (session {holder-sessionId}, host:
  {holder-host}, claimed {holder-claimedAt}, expires {holder-claimedAt + holder-ttlHours}).

  {one of:
    - Live sibling on this machine — {worktree-path-or-"no worktree found"}, last active
      {age}. Next: wait for it to finish or release; re-run afterward.
    - Remote holder ({holder-host}). Next: inspect that session on its own machine, or wait
      for the claim to expire.
    - Stale holder — no activity since {transcript-mtime-or-"unknown (no transcript found)"}.
      Next: {if step 3 matched a worktree: a worktree for this run still exists — inspect it
      before any reclaim; a locked worktree usually means a live session. | else:
      `/claude-tweaks:tidy` to sweep and reclaim, or wait for the TTL to expire.}}
  ```

  No `AskUserQuestion` — there is nothing to choose between here; the pipeline cannot proceed
  with a target it cannot claim.

The `released` array's write (default mode, no `--keep-going`) uses the reason
`never-started: file-overlap group partial claim` internally, per `_shared/issue-claims.md`'s
Failure-posture table — the CLI's own `ABORT_REASON`, not something this flow step writes itself.

**`--keep-going`** — the CLI never exits 3, 4, or 5 (it still exits 6 — a missing, uncreatable
claims branch fails every target alike — and 7 — a refused claim read or write, with the same token
for every target); a per-target contest, transient failure, or unverified
write is downgraded to a `skipped` entry in the exit-0 JSON envelope
(`{issue, reason: 'contested', holder}`, `{issue, reason: 'transient', error}`,
`{issue, reason: 'unverified'}` (#2073), or, for a pr-opened tombstone whose linked PR is still open
(#315) or a stale claim whose run marker sits on an open PR (#4423), `{issue, reason: 'in-flight',
link}`) and the CLI proceeds to the remaining targets rather
than releasing and aborting — consistent with `--keep-going`'s existing meaning elsewhere in flow
(`multi-spec.md`): continue past a per-target failure rather than aborting the whole run. Drop each
skipped target from the target list for Step 3 onward. For a `reason: 'contested'` entry, gather
liveness evidence (steps 1-5 above) and render the contest card using that entry's `holder`; for a
`reason: 'transient'` entry, render the transient-failure card below; for a `reason: 'unverified'`
entry, render the claim-unverified card above (no `holder`); for a `reason: 'in-flight'` entry,
render the in-flight card above using that entry's `link`. Each renders as one informational block
per skipped target, not a pipeline stop, since the run proceeds with the remainder.

**A transient `gh` failure during claim (exit 4, not a classification-based contest)** — a network
timeout, a transport error, or any other unclassified failure the CLI hit while reading, writing,
or posting for a target — gets the identical all-or-abort treatment as a classification-based
contest above: the difference is only the message, which names the transient failure instead of a
holder identity (there is no holder to report):

```markdown
## Flow: Claim failed

#{target} could not be claimed due to a transient failure ({error-summary}), not a competing
claim. Retry once the underlying `gh`/MCP issue clears.
```

This supersedes, for this file specifically, `_shared/issue-claims.md`'s general Failure-posture
line "Any other `gh`/MCP failure during claim: drop that issue, log, continue" — that line was
written for independent-batch contexts (dispatch's old multi-group loop, `/tidy`'s sweep) where
dropping one issue and continuing is safe because each issue in that context is independent. This
section's group-claim **all-or-abort** invariant is exactly the case that general line doesn't
fit: silently proceeding to Step 3 with one named target unclaimed reopens the double-build race
this step exists to prevent.

## Local-ahead-of-origin ride-along stop (#1780)

Not a Step 2.8 claim-time stop — this one fires later, during `build`'s Common Step 1 worktree
creation (`_shared/worktree-setup.md`'s Post-creation catch-up, "Headless ride-along check"),
after this run's targets are already claimed above. Registered here anyway, alongside "Claim
contested"/"Claim in-flight" earlier in this file, since it is the identical static-card,
no-`AskUserQuestion`, `DISPATCH_HEADLESS=1`-only stop shape those two use.

When the Post-creation catch-up's Headless ride-along check finds the new worktree branch ahead
of `origin/{integration-branch}` (a non-zero `git rev-list --count
"origin/{integration-branch}..HEAD"`), stop and render:

```markdown
## Flow: Local-ahead-of-origin ride-along

This worktree's branch is ahead of origin/{integration-branch} by {N} commit(s) that predate
this record's own work:

{one line per captured commit, from `git log --oneline "origin/{integration-branch}..HEAD"`}

Nobody is present in this headless run to judge whether this content belongs in #{target}'s PR.
Next: push or stash the local commit(s) first, then re-dispatch this record.
```

No `AskUserQuestion` — same as the contest and in-flight cards above, nothing to choose between
in a headless run.

**Headless self-report.** This stop is `DISPATCH_HEADLESS=1`-only by construction, so always read
`_shared/headless-self-report.md` and follow its dedup-and-file procedure (caller = `dispatch`),
using failing-check-name `flow-step-2.5-headless-local-ahead` and this card's own text as the
diagnostic body — mirroring the claim-contest/in-flight wiring above exactly (same file
lookup/dedup/self-file mechanics). `dispatch/settle-and-merge.md`'s Settle procedure is where this
actually runs: unlike the claim-contest/in-flight stops above, this record has already been
claimed by the time worktree creation reaches this check, so Settle's ordinary
ownership-check-then-release (steps 1-2) also applies here, unmodified — see that file's own
"Headless ride-along special case" for the combined sequence.
