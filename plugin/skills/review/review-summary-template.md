# Review Summary Template

Present this summary after completing all review steps.

## Compact form — clean PASS

When **all** of the following hold, render the compact block below instead of the full template — a zero-findings review does not earn ten mostly-empty section headers:

- Verdict is PASS
- Every deliverable is `done` and every criterion `met` — a `partial`, `missing` or `unverifiable` item (Step 1 item 6) needs the full template's Spec Compliance tables
- Step 1 item 5's Current-State outcome is not `partial` — a diff that does not reach the outcome its record named needs the full template, even when every deliverable is `done` and every criterion `met`
- Zero findings in every category (code review, hindsight, visual, design quality, coverage, docs) and zero unresolved QA ledger entries. A non-empty skill load delta (3j) is informational and does not disqualify the compact form. A Coverage caveat (`step3-tier-variants.md`'s partner-died single-read degrade) is informational and does not disqualify the compact form either. An **Independence: degraded** line is informational the same way.
- Zero tradeoffs accepted, zero autonomous actions performed (no fixes, no simplifier changes, no ledger resolutions)
- No manual steps required
- No `/build` plan step left not run (the full template's "Not run by /build" section would be omitted)
- Zero untracked files and zero new listeners reported by the post-fan-out sweep (`step3-lens-dispatch.md`)
- Step 3.7's tiebreak (`step3-tiebreak.md`) had nothing to judge, or every verdict was `confirmed` or `drop`, and no Tiebreak caveat applies

```markdown
## Review: {spec number or description} — PASS (clean)

**Review effort:** {tier} ({derivation source, same format as the full template's Review effort line})
**Status:** Spec compliance {met | skipped — fast-lane | n/a — no spec} · Tests pass · QA {status} · Findings 0 · Hindsight clean · Simplification {none needed | skipped — /build simplified at {sha}} · Visual {status, one word} · Design Quality {skipped ({reason}) | 0 findings} · Fan-out leftovers 0
{only when the design wrapper returned decisions_layer:} **Decisions layer:** {bytes} across {files} file(s) — critics received {all of it | excerpts of {excerpted paths} | nothing, when `files` is 0}{; uncovered (never sent): {paths}}{; unreadable: {paths}} — or, when `unresolved` is present, **Decisions layer:** {bytes} across {files} file(s), resolver unavailable ({reason}) — critics received an instructed read of {the files found}. (`{bytes}` rendered with a `B` unit.)
{only when 3j printed a table:} **Skill load delta:** {N} entry point(s) moved (a grouped `{count} entries:` row counts as {count}) — largest ΔClosure {signed bytes} on {entry, or a grouped row's first name and "+{count−1} more"}
{only when a lens fell back to single-read coverage — `step3-tier-variants.md`'s partner-died paragraph:} **Coverage caveat:** {every affected lens with its reason, e.g. 3b (timed out), 3c (unavailable)} — single-read coverage, findings unconfirmed
{only when Step 3 found no Agent tool — `step3-tier-variants.md`'s run-level no-Agent note:} **Independence: degraded** — no Agent tool in this host; every lens and tiebreak was judged by the reviewer itself{only when this review runs in the same `/claude-tweaks:flow` call whose step list also ran `build` (omitted when that is unknown, e.g. a standalone review), append "; the reviewer is the same session that ran this build's implementation"}

### Key Learnings
{1-3 insights, or "No key learnings — straightforward review."}

### Next Actions
{resolved exactly as the full template's PASS branch below}
```

The compact form never suppresses information, only empty scaffolding: if any section of the full template would carry real content (a finding, an action, a tradeoff, a manual step, a recommendation beyond one word), render the full template instead. The verdict comment on the PR (`code-mode-steps.md` Step 7) and the Key Learnings handoff to `/claude-tweaks:wrap-up` are unchanged either way.

## Full template

```markdown
## Review: {spec number or description}

**Review effort:** {tier} (derived from {explicit argument | record labels: risk:{x} × size:{y} | diff heuristic: {reasoning} | label {a}, diff heuristic {b} (risk:{x} × size:{y}; {reasoning})})
{only when a lens fell back to single-read coverage — `step3-tier-variants.md`'s partner-died paragraph:} **Coverage caveat:** {every affected lens with its reason, e.g. 3b (timed out), 3c (unavailable)} — single-read coverage, findings unconfirmed
{only when Step 3 found no Agent tool — `step3-tier-variants.md`'s run-level no-Agent note:} **Independence: degraded** — no Agent tool in this host; every lens and tiebreak was judged by the reviewer itself{only when this review runs in the same `/claude-tweaks:flow` call whose step list also ran `build` (omitted when that is unknown, e.g. a standalone review), append "; the reviewer is the same session that ran this build's implementation"}

### Spec Compliance (spec-based only)
| Deliverable | Status |
|-------------|--------|
| {deliverable} | {done/partial/missing/unverifiable} |

| Acceptance Criterion | Status |
|---------------------|--------|
| {criterion} | {met/partially met/not met/unverifiable} |
(or: No spec — file/commit-based review.)
(or, when skipped: "Skipped — ceremony-profile: fast-lane.")

### Verification (from /test)
- Type check: {pass/fail}
- Lint: {pass/fail}
- Tests: {pass/fail}

### Not run by /build

{Include when `$PIPELINE_RUN_DIR/decisions.md` holds at least one line under its `## /build` heading that begins `- SKIP` and carries `not run by /build; surfaced for /review` — the line `build/dispatch.md`'s Folded verification task rule writes for a plan step `/build` could not run (`(skipped)`) or ran only in part (`(degraded)`). Omit otherwise: no run dir, or no such line. Other `/build` `SKIP` lines trace skipped pipeline steps, not plan verification — never list them here.}

| Plan step | Outcome | Condition |
|-----------|---------|-----------|
| {plan task} step "{step}" | {skipped/degraded} | {condition — for degraded, what did not run} |

> Each row is a verification the plan required that no phase ran. It is reported for a human to run or accept — not by itself a BLOCKED finding.

### QA Validation (from /test)
- **Status:** {ALL PASSED | PASSED WITH OBSERVATIONS (N stories, M caveats) | PARTIAL FAILURE (N passed, M failed) | ALL FAILED (M failed) | Skipped — no stories | Skipped — no dev server | Not run}{stale-QA qualifier or never-run suffix, when one applies}

Possible QA statuses (the four canonical values from qa-reporting.md's Status determination, plus /review's own Skipped/Not run variants):
- **ALL PASSED** — every story passed (PASS or PASS_WITH_CAVEATS), no failures
- **PASSED WITH OBSERVATIONS** — every story passed but at least one reported PASS_WITH_CAVEATS
- **PARTIAL FAILURE** — some stories passed, some failed
- **ALL FAILED** — no stories passed
- **Skipped** / **Not run** — QA did not execute

**Stale-QA qualifier (#3047):** when the review applied a fix wave — Step 3 Routing's, Step 6.7's, or both, all measured from one `{WAVE_BASE}` (`code-mode-steps.md` Step 3 Routing and `late-findings-routing.md`, Step 6.7's body) — that touched a story's `source_files` and its post-wave `/claude-tweaks:test qa affected` re-run did not happen or left such a story unexecuted (self-skipped with no dev server or browser, errored, stopped without running, or reported the story SKIPPED), append ` — ran before the review's fix wave ({N} commits since); stories touching changed files: {ids}` to the status — `{N}` is `git rev-list --count {WAVE_BASE}..HEAD` (when the wave also left uncommitted edits — `git diff --quiet HEAD` exits non-zero, or `git ls-files --others --exclude-standard` lists a file, since a Fix-now edit can leave only a new untracked file — render `({N} commits since, plus uncommitted edits)` instead — accepted (#3598): on a tree dirty before the wave, that check also counts the pre-wave edits and untracked files, so it can add the words but never hides a commit), `{ids}` the stories whose `source_files` the wave touched. When the re-run ran, report the status recomputed over all stories, unqualified (except under the never-run rule below); with no applied wave, or a wave touching no story file, the qualifier never renders. The verdict comment (`code-mode-steps.md` Step 7) copies this line verbatim.

**Never-run pre-wave status (#3598):** the qualifier attaches only to a status built from stories that actually ran. When the pre-wave status was `Skipped — no stories`, `Skipped — no dev server`, or `Not run`, there are no pre-wave per-story results to merge into. If the post-wave re-run executed stories, render its status over those stories, followed by ` — post-wave re-run only ({ids}); no pre-wave QA results`. If it executed none, keep the pre-wave status as it was, with no qualifier — there is no earlier pass to call stale.

### Code Review Findings (confirmed)
| Category | Finding | Severity | Action |
|----------|---------|----------|--------|
| {convention/security/error/perf/arch/test} | {finding} | {low/medium/high} | {fixed/captured/accepted} |
(or: No findings — code is clean.)

> This table lists `confirmed` findings — findings reproduced by both agents in the per-lens reproduction pair, reported independently by two different lenses at `review-effort: medium` (cross-lens corroboration, `step3-cross-lens-corroboration.md`), upgraded to `confirmed` after a cross-lens debate round (Step 3.5), or confirmed by Step 3.7's tiebreak. At `review-effort: xhigh`, `unconfirmed` findings the tiebreak left can't-tell also appear here, labeled `(low-confidence)`; at `max`, so do can't-tell `contested` findings, labeled `(contested — {verdicts})`. Every `unconfirmed`/`contested` finding goes to Step 3.7 (`step3-tiebreak.md`); its outcomes are in `### Tiebreak` below.

### Tiebreak
{Include when Step 3.7 (`step3-tiebreak.md`) judged at least one finding. Omit otherwise.}

**Verdicts:** {n} confirmed · {n} dropped · {n} digest · {n} console
{only when a verdict was read inline — `step3-tiebreak.md`'s Dispatched reviewer section:} **Tiebreak caveat:** {n} verdict(s) read inline by the reviewer, not an independent agent ({reason, e.g. no `Agent` tool, timed out})
{standalone review only — `step3-tiebreak.md`'s Standalone review section: the verdict lines, then each can't-tell finding of severity medium or higher, with the tiebreak's recommendation:}
- {path}:{line} — {claim} ({severity}) — Recommendation: {file | drop} — {reason}
{standalone review only, per finding whose `resolve-tiebreak` exited non-zero:}
- {path}:{line} — {claim} — no verdict (resolve-tiebreak exited {exit})

### Fan-out leftovers
{None | N untracked file(s) left by the review fan-out, reported (not deleted) by the post-fan-out sweep: {paths}; N new local listener(s) since the pre-dispatch snapshot, reported (not killed; ownership unattributed): {command}:{port}, …}

> Findings whose only evidence is one of these paths are downgraded to `unconfirmed` above, per `step3-lens-dispatch.md`'s post-fan-out sweep.

### Implementation Hindsight
- {finding} → {change now / capture / accept as-is — not an improvement because {reason}}
(or: No changes needed — approach is sound.)
(or, when skipped: "Skipped — ceremony-profile: fast-lane.")

### Tradeoffs Accepted
| Tradeoff | Rationale |
|----------|-----------|
| {what was accepted} | {why — the reasoning that made this acceptable} |
(or: No tradeoffs — all findings were addressed or trivial.)

> `/claude-tweaks:wrap-up` uses this section to decide whether accepted tradeoffs should be documented in CLAUDE.md, skills, or memory files. A tradeoff worth accepting once may be worth documenting as a project convention.

### Visual Review
- **Status:** {Completed (code + visual) | Completed (code + visual, QA-enriched) | Completed (code only — no browser) | Recommended — journeys affected | Recommended — UI changed (no journeys) | Skipped — no UI changes | Skipped — browser tools not configured}
- {If completed: summary of visual/UX findings and ideas from Reimagine step}
- {If completed with QA data: note QA data enrichment — caveats surfaced, page inventories consumed, findings confirmed/resolved}
- {If recommended: `/claude-tweaks:visual-review journey:{name}` or `/claude-tweaks:visual-review {url}`}
- {If skipped because `/claude-tweaks:visual-review` found no frontend surface: its reason (`Surface: {value}` or no UI trigger file in the diff) and the journeys whose `files:` overlapped the diff, copied from its suppressed line}
- {If skipped because Step 6's skill-load gate returned `skip`: the gate's `reason`, verbatim, and its `journeys` names}

### Design Quality (from /claude-tweaks:design-wrapper review)

{Include when the design wrapper returned `result: advisory` with findings, or when it returned `decisions_layer`. Omit when the wrapper skipped (non-frontend, no Impeccable, kill-switch disabled).}

{If the wrapper returned `decisions_layer`: render the same line as the compact block above — **Decisions layer:** {bytes} across {files} file(s) — critics received {all of it | excerpts of {excerpted paths} | nothing, when `files` is 0}{; uncovered (never sent): {paths}}{; unreadable: {paths}} — or, when `unresolved` is present, **Decisions layer:** {bytes} across {files} file(s), resolver unavailable ({reason}) — critics received an instructed read of {the files found}.}

{If the wrapper returned `score_trend`: render one line above the findings table — **Design Health:** {critique.current}/{critique.max} ({arrow}{delta} from {previous}/{max}, or "first captured score" when `previous` is null) · **Audit Health:** {audit.current}/{audit.max} ({same format}), where `{arrow}` is `↑` for a positive delta, `↓` for a negative delta (render the absolute value), or `→` for zero change. Omit either clause when that score type's key is absent from `score_trend`. Omit this line entirely when `score_trend` is absent from the wrapper's return.}

| File | Source | Severity | Category | Finding | Suggestion |
|------|--------|----------|----------|---------|------------|
| {file} | {critique/audit/finish-review/critic:{provider}} | {info/warning/error} | {category} | {message} | {suggestion if present} |

{Omit this table, the `critic:{provider}` note, and the "Findings are advisory" note below it when no finding renders in this table — the wrapper's `findings` is empty, or every entry is a `target: "decisions"` finding (the section then shows only the Decisions layer line, and the Design/Audit Health line when present).}

{`critic:{provider}` rows are `target: "code"` findings only — a `decisions` finding never renders in this table; it renders under the Decisions sub-heading below (standalone) or is staged for the Review Console (pipeline).}

> Findings are advisory — they inform the verdict but were not auto-applied. To action them inline, route through Step 3 Routing's resolution flow with category `Design Quality`. The Phase 1 design wrapper is read-only by design — code-modifying behavior ships in Phase 2's polish phase.

#### Decisions

{Include only when the wrapper returned `target: "decisions"` findings that were **not** staged (`decisions_staged` absent — standalone review). Omit this sub-heading entirely when there are none, or when they were staged for the Review Console.}

These challenge the project's DESIGN.md, not the diff — the wrapper never edits a decision file; act on the remedy or decline.

| Provider | File | Severity | Finding | Remedy |
|----------|------|----------|---------|--------|
| {provider} | {the finding's decision file} | {info/warning/error} | {message} | {the finding's remedy, verbatim} |

(or, when the wrapper skipped entirely — this whole section, Decisions sub-heading included: "Design Quality skipped — {skip reason from wrapper}.")

### Security Hardening (from Step 6.6, code-health's `focus=security-hardening`)

{Include when Step 6.6's pre-check found client/route files in scope and at least one candidate survived judgment. Omit when the pre-check skipped (no client/route files in the diff scope) or when candidates were found but none survived judgment (note the latter in the summary footer instead: "Security Hardening pass ran — no actionable findings.").}

| File | Kind | Severity | Finding |
|------|------|----------|---------|
| {file}:{line} | {client-secret / missing-ownership-check / unguarded-ai-endpoint} | {low/medium/high} | {message, per `criteria-security-hardening.md`'s calibration} |

> Findings are advisory — they inform the verdict but were not auto-applied. To action them inline, route through Step 3 Routing's resolution flow with category `Security Hardening`. Each row is a "flag for human review" signal, not a formal proof — confirm the underlying risk before treating a finding as settled (`criteria-security-hardening.md`'s "What NOT to flag").

### Agent Trust Scope (from Step 6.65, code-health's `focus=agent-trust-scope`)

{Include when Step 6.65's pre-check found `.claude/settings.json` or `.claude-tweaks/policy.yml` in scope and at least one candidate survived judgment. Omit when the pre-check skipped (neither config file in the diff scope), when the result was `notApplicable: true` (no `.claude-tweaks/policy.yml`), when zero candidates came back (note in the summary footer instead: "Agent Trust Scope pass ran clean."), or when candidates were found but none survived judgment (note in the summary footer instead: "Agent Trust Scope pass ran — no actionable findings."); whenever an accepted-risk ADR applies, also add the summary footer note: "Agent Trust Scope: accepted risk — ADR NNNN ({kind})." — in place of the "no actionable findings" note when nothing else survived judgment}

| File | Dimension | Severity | Finding |
|------|-----------|----------|---------|
| {file} | {registry-access / network-egress / credential-scope} | {low/medium/high} | {message, per `criteria-agent-trust-scope.md`'s calibration} |

> Findings are advisory — they inform the verdict but were not auto-applied. To action them inline, route through Step 3 Routing's resolution flow with category `Agent Trust Scope`. This audits the project's own committed `.claude/settings.json` permission posture only — never a claim about an agent's actual real-world reach (`criteria-agent-trust-scope.md`'s "What NOT to flag").

### App Store Readiness (from Step 6.66, code-health's `focus=app-store-readiness`)

{Include when Step 6.66's pre-check found mobile-app files in scope and at least one candidate survived judgment. Omit when the pre-check skipped (no mobile-app files in the diff scope), when the result was `notApplicable: true` (no mobile-app signal), or when candidates were found but none survived judgment (note the latter in the summary footer instead: "App Store Readiness pass ran — no actionable findings.").}

| File | Kind | Severity | Finding |
|------|------|----------|---------|
| {file}:{line} | {missing-apple-signin-parity / external-payment-no-iap / missing-account-deletion / incomplete-demo-login / unverified-ipad-layout / unlabeled-paid-screenshot / dead-support-privacy-link / coming-soon-placeholder / missing-ugc-report-path / broken-restore-purchases} | {low/medium/high} | {message, per `criteria-app-store-readiness.md`'s calibration} |

> Findings are advisory — they inform the verdict but were not auto-applied. To action them inline, route through Step 3 Routing's resolution flow with category `App Store Readiness`. Each row is a static-text signal for Apple App Store review risk, not a verified rejection — confirm against the actual code path before treating a finding as settled (`criteria-app-store-readiness.md`'s "What NOT to flag").

### Code Simplification
- {summary of simplifier changes, "No simplifications needed", or "skipped — /build simplified at {sha}"}

### Skill Load Delta
{3j's output, verbatim — one outcome line or the table (`step3-skill-load-delta.md`)}

### Manual Steps Required
| # | What | Where |
|---|------|-------|
| 1 | {description} | {source} |
(or: No manual steps — nothing to do outside the codebase.)

> These require action after merging. The pipeline detected them but cannot execute them.
> **In `/flow` pipeline context:** Skip this section — flow's pipeline summary handles it.

### Verdict
**{PASS}** or **{BLOCKED — issues need fixing}**

### Actions Performed

{Include when review fixed findings, simplified code, or resolved ledger items. Omit when review was purely observational.}

| Action | Detail | Ref |
|--------|--------|-----|
| Bug fix | {finding fixed} — `{file}` | `{hash}` |
| Simplified | {simplification} — `{file}` | `{hash}` |
| Ledger fix | {item resolved} ({phase}) — `{file}` | `{hash}` |

Generate from: git log since review start, findings with status `fixed`, ledger entries resolved during review.

### Next Actions

The signal-to-option lookup tables below stay as-is — the assistant's own resolution logic for picking which lines apply this run, never itself shown to the user. Only one branch (PASS or BLOCKED) is ever resolved per actual review run.

**When PASS:**

| Signal | Option |
|--------|--------|
| Always | `/claude-tweaks:wrap-up {N}` — capture learnings and clean up |
| Visual not done + journeys affected + browser | `/claude-tweaks:visual-review journey:{name}` — walk affected journey before wrapping up |
| Visual not done + UI changed + browser | `/claude-tweaks:visual-review {url}` — visual pass before wrapping up |

Once resolved, render as plain markdown (docs/skill-authoring.md's Skill handoffs convention):

**`/claude-tweaks:wrap-up {N}`** — capture learnings and clean up (recommended)
`/claude-tweaks:visual-review journey:{name}` — walk affected journey before wrapping up (when visual not done + journeys affected + browser available; or the `{url}` variant when journeys aren't affected but UI changed)

**When BLOCKED:**

| Signal | Option |
|--------|--------|
| Always | `/claude-tweaks:build {N}` — fix gaps listed above |
| Test failures | `/claude-tweaks:test` — re-verify after fixes |

Once resolved, render as plain markdown (docs/skill-authoring.md's Skill handoffs convention):

**`/claude-tweaks:build {N}`** — fix gaps listed above (recommended)
`/claude-tweaks:test` — re-verify after fixes (when test failures present)
```
