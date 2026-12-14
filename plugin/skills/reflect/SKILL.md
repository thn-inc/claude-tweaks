---
name: reflect
description: Use when you want to step back and evaluate recent work through structured lenses — approach correctness, structural debt, surprises, near-misses.
argument-hint: "[hindsight|full|light] [<spec-number>|<file-path>...]"
---

# Reflect — Structured Evaluation of Recent Work

Step back from implementation and evaluate what was built through structured lenses. Surfaces improvements, surprises, and patterns worth capturing — before they fade from context. Part of the workflow lifecycle:

```
/claude-tweaks:build → /claude-tweaks:test → /claude-tweaks:review → /claude-tweaks:wrap-up
                                                     │                        │
                                                     └──────── /claude-tweaks:reflect ────────┘
                                                       component called from review (Step 4, hindsight mode)
                                                       and wrap-up (Phase 1, full or light mode)
```

## When to Use

- After any implementation work — you want a second look before moving on
- During `/claude-tweaks:review` Step 4 — invoked in **hindsight** mode
- During `/claude-tweaks:wrap-up` Phase 1 — invoked in **full** mode, or **light** mode when the run's `ceremony-profile` is `fast-lane`
- After a small fix, when a full five-lens pass is more ceremony than the change warrants — invoke standalone in **light** mode for a cheap three-lens pass
- After a debugging session or refactor — capture what you learned
- After conversation-based work that had no formal review

## Modes

| Mode | Lenses | Invoked by | Best for |
|------|--------|------------|----------|
| **hindsight** | Approach, Structure, Consolidation, Convention, Skills | `/claude-tweaks:review` Step 4 | Pre-ship "should we change something?" gate |
| **full** | All five lenses (Surprises, Approach, Near-misses, Fresh start, Friction) + Tradeoff review | `/claude-tweaks:wrap-up` Phase 1 | Post-review knowledge capture |
| **light** | Near-misses, Fresh start, Friction (no tradeoff review) | `/claude-tweaks:wrap-up` Phase 1, when `ceremony-profile: fast-lane`; or direct invocation with the `light` keyword | Cheap post-review capture for a fast-lane record, or a quick standalone pass after a small fix |
| *(default)* | **full** when standalone | Direct invocation | General-purpose reflection |

## Input

`$ARGUMENTS` controls scope and mode.

### Standalone (invoked directly):

1. **Mode keyword** — `hindsight`, `full`, or `light` (default: `full`)
2. **Scope** — spec number, file paths, or omitted:
   - Spec number (e.g., `42`) → scope to files changed for that spec
   - File paths → scope to those files
   - No scope → resolve the file set per `_shared/scope-resolution.md`'s deterministic fallback ladder, then read those files' diffs

```
/claude-tweaks:reflect                     → full mode, scope from git diff
/claude-tweaks:reflect 42                  → full mode, scope from spec 42
/claude-tweaks:reflect hindsight           → hindsight mode, scope from git diff
/claude-tweaks:reflect hindsight 42        → hindsight mode, scope from spec 42
/claude-tweaks:reflect light               → light mode, scope from git diff
/claude-tweaks:reflect src/api/ src/db/    → full mode, scope to those directories
```

Standalone `light` mode runs the same three lenses as pipeline-invoked light mode (see `light-mode.md`), with no ceremony-profile to seed from or downgrade — there is no `config.yml` in a standalone invocation, so the escape-hatch/ceremony-downgrade behavior described in `light-mode.md` is simply a no-op here.

### Pipeline context (invoked by parent skill):

The parent skill passes:
- **Mode** — `hindsight` (from `/review`) or `full`/`light` (from `/wrap-up`; `light` when the run's
  `ceremony-profile` is `fast-lane`, `full` otherwise)
- **Scope** — changes already analyzed by the parent
- **Ledger phase** — `review/hindsight` (from `/review`) or `wrap-up` (from `/wrap-up`)
- **Seed context** (full and light modes only) — review summary, key learnings, tradeoffs accepted

When no ledger phase is provided (standalone), use `reflect` as the default phase.

## Step 1: Gather Context

> **Parallel execution:** Use parallel tool calls aggressively — all Read, Grep, and Bash operations for context gathering are independent and should run concurrently.

1. **Identify changed files** — from scope resolution above
2. **Read the changed files** — understand what was built
3. **Read git log** — understand the sequence of changes, commit messages, any false starts
4. **Check for existing context** — spec file, review summary, ledger entries

## Step 2: Run Lenses

Mode-specific lens procedures live in sub-files (a given invocation only uses one):

- **Hindsight mode** → see `hindsight-mode.md` in this skill's directory (5 evaluations, action gate)
- **Full mode** → see `full-mode.md` in this skill's directory (5 lenses + tradeoff review; superset of hindsight)
- **Light mode** → see `light-mode.md` in this skill's directory (3 lenses, no tradeoff review; narrowed subset of full, for `ceremony-profile: fast-lane` wrap-ups or standalone with the `light` keyword)

**Standalone-only `[Use: Frontier]` singleton (record #221).** When this run is **standalone** (per the Component-Skill Contract's component-invoked ⇒ no dispatch / standalone ⇒ dispatch rule below), the main thread assembles one artifact bundle — Step 1's gathered context (changed files, git log, existing spec/review/ledger context) and the resolved mode's lens file (`hindsight-mode.md` / `full-mode.md` / `light-mode.md`) inlined in full — and dispatches **one** Task agent (never a loop, never a parallel fan-out) to run every lens in that single pass, resolved via `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-profile.js" frontier --run-dir "$PIPELINE_RUN_DIR"` (`--unattended` in a headless context; degrades to Capable per the resolver's own preconditions, logged in its `source` — never re-enumerated here). Output template: the agent returns, per lens, the same finding shape Step 3 already routes (`{lens name, finding summary, category, evidence, costThisSession}` — a plain list, one entry per finding, empty list when a lens found nothing; `evidence` and `costThisSession` are the mode file's `Evidence:`/`Cost this session:` lines, #858). The dispatch structure never branches on which model the resolver returns — only the model differs. When this run is **component-invoked**, skip this dispatch entirely and run the lens procedure inline in the main thread exactly as today (no Task agent, no resolver call) — this is what "component-invoked ⇒ no dispatch" means mechanically.

**Transcript-judge integration (record #857).** The standalone singleton's artifact bundle above is joined by `_shared/transcript-judge.md`'s shared dispatch harness, consumer key `reflect`. The dispatch prompt additionally carries: the resolved transcript path, immediately followed by the shared contract's cross-session coverage-limit scope statement (main session's own transcript only — a dispatched Task agent's work is a named coverage gap, not silently included); the slicing guidance; and — when `readWatermark(path, { consumer: 'reflect' })` returns non-null for the resolved transcript path — `formatOffsetClause(...)`'s literal output as the conditional offset-clause item. Model profile stays `frontier` (parameterization point 3 — unchanged from the singleton dispatch above); watermark consumer key is `reflect` (parameterization point 4). `dismissedSubjects` for that item 5 (#1033, mirroring `session-evaluation.md`'s fix for feedback) is `bin/lib/declined-learning/store.js`'s `listDeclined({ source: 'reflect' })` mapped to each entry's `subject` text (skipping any entry with no `subject` — a pre-#1033 decline recorded before the field existed; a bare fingerprint is unmatchable in substance, per `watermark.js`'s own note, and the same resolution `reflect/full-mode.md`'s subject scan already applies) — computed live, immediately before composing the offset clause, never read off the watermark object `readWatermark` returned, for the same one-run-lag reason `session-evaluation.md` documents. Before this fix, reflect's own judge dispatch never populated this field at all, so item 5 always rendered "previously declined findings about: none" regardless of how many insights a human had actually declined via the "Don't capture" resolution.

**Skip check (record #1119).** Before the dispatch above, run `_shared/transcript-judge.md`'s Skip
check with consumer key `reflect` (stat the resolved transcript's current size, read the
watermark, call `isTranscriptUnchanged(watermark, currentBytes)`) — on the same branch where a
transcript path actually resolved; self-assessment is exempted per the shared procedure. Reflect
defines no full-reset override, so there is no bypass flag to check. When it signals `true`
(unchanged, no growth): skip the standalone singleton dispatch entirely, per the shared procedure
— no Task agent, no self-assessment. Report a pointer to the prior watermark's `filedRecords`
(below) at Step 5 instead of a fresh finding list: "session evaluation unchanged since
{evaluatedAt} — prior filings: {filedRecords, or "none" if empty}." When it signals `false` (grown,
or no watermark exists), proceed to the dispatch as described above.

**Watermark write timing.** Capture `bytesAtDispatch` before dispatch and the judge's return status at return time. The write itself executes **after** Step 3 routing completes, gated on that captured status being `DONE`/`DONE_WITH_CONCERNS` — never on `NEEDS_CONTEXT`/`BLOCKED`, never on the inline (self-assessment) path below, and never after a terminal dispatch failure — reflect opts out of `_shared/transcript-judge.md`'s self-assessment watermark write, because its inline fallback evaluates Step 1's gathered artifacts, not the session transcript, so a watermark there would claim transcript coverage it never had. Payload: `{ transcriptPath, bytesAtDispatch, evaluatedAt, filedRecords }`, where `filedRecords` holds one short summary per insight that Step 3 resolved to a **durable routed outcome** (a filed/queued record or a staged proposal — no-action insights excluded); empty array when nothing qualified. `dismissedSubjects` is deliberately not part of this written payload (mirroring `session-evaluation.md`: the value written for audit visibility is never treated as authoritative) — it is recomputed live on every dispatch per the paragraph above.

**Degradation binding.** A transcript-resolution failure or a terminal dispatch failure resolves to the existing inline lens procedure — named, per `_shared/transcript-judge.md`'s self-assessment path, with its `(self-assessment)` header tags on each block and the `record-failure` clause on terminal dispatch errors (`node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-profile.js" record-failure {model}`). That fallback is the same inline procedure the component-invoked path already runs unconditionally, not a new procedure invented for this integration.

**Component-invoked path is unaffected.** No dispatch, no transcript read, no watermark read or write — the transcript-judge integration is exclusively a property of the standalone singleton dispatch, never of the inline lens procedure a parent skill's `$PIPELINE_RUN_DIR`/`--source` signal selects.

## Step 3: Route Findings

### Auto mode (policy-driven routing — shared across every mode)

> **Canonical reference:** `_shared/auto-mode-contract.md` defines what `auto` may and may not silence — read it before adding or changing any auto-mode handling here. Every auto-resolution MUST write an entry to the auto-decision log per `_shared/auto-decision-log.md` (path: `{run-dir}/decisions.md`, canonical entry schema lives there). Silent automation without an audit trail is forbidden.

When a pipeline run directory exists, route findings by category without prompting:

**Classify first.** Route every insight through `skills/_shared/learning-routing.md` before applying any row below. A D4 (memory) or D5 (upstream) outcome is staged for approval and applied only via its own gate — the Review Console's batch "Approve all" at `supervised`/`trusted`, or auto-resolution under `consoleAutoResolve` at `unattended` — regardless of what the rows below would otherwise do. Each insight's `Cost this session:` line (#858) is a triage input to this classification and to any drop-with-reason decision — a high-cost insight (repeated retries, a reverted decision) weighs toward D1-D3 direct action; `unclear` is not itself a reason to drop. An insight the classifier routes to a **third-party** owner rather than to claude-tweaks is handed to `/claude-tweaks:feedback --upstream <owner/name>` inline — draft-only, nothing published — so it is never a `U#` Review Console row and never uses `--pre-confirmed`.

| Finding type | Default routing | Log entry |
|---|---|---|
| Safety regression (security, data loss, broken invariants — e.g., token expiry bug, auth bypass, dropped writes, resource leak, race condition on shared state) | KEPT-PROMPT — surfaces inline; cannot defer safety findings autonomously | `KEPT-PROMPT {time} — Step 3: safety finding "{summary}". Surfaced inline.` |
| Convention drift, code smell, simplification opportunity | STAGED — write to `staged/reflect-{n}.md` with a `**Destination:**` line (below). Resolves in the Review Console's Skill updates section. | `STAGED {time} — Step 3: convention finding "{summary}". Stage path: staged/reflect-{n}.md.` |
| Tangential idea (new feature, alternative design) | Routed first by `bin/deferral-route.js` (the routing paragraph below). On `digest`: a digest entry, nothing staged. Otherwise STAGED → backlog work-record candidate. Surfaces at the Wrap-Up Review Console's Queue writes section, following `_shared/auto-mode-contract.md`'s tiered stance — folded into the batch "Approve all" at `supervised`/`trusted`, auto-resolved with zero `AskUserQuestion` calls under `consoleAutoResolve` at `unattended`. | `STAGED {time} — Step 3: tangential idea "{summary}" — backlog candidate — landing: {born-ready|needs:definition} (defer-reason: tangential). Surface at the Queue writes gate.` On `digest`, `_shared/materiality-floor.md`'s Audit line instead. |
| Pattern observation, design tradeoff acknowledgment | STAGED — write to `staged/reflect-{n}.md` with a `**Destination:**` line (below). Resolves in the Review Console's Skill updates section. | `STAGED {time} — Step 3: pattern observation "{summary}". Stage path: staged/reflect-{n}.md.` |

Default behavior: **defer everything** to the Review Console. The exceptions are safety regressions, which always surface inline, and a tangential idea `bin/deferral-route.js` routes `digest`.

**Stage-file format** (`{run-dir}/staged/reflect-{n}.md`, via `bin/stage-item.js`):

```markdown
# Reflect — staged finding {n}

**Category:** {convention | tangential | observation}
**Destination:** {edit {repo-relative path} | record | decline {reason}}
**Severity:** {low | med | high}
**Reversibility:** {high | med | low}
**Source:** {full | hindsight | light} mode, lens "{lens name}"
**Causal:** {terminal | systemic — omit this line entirely when the finding did not go through a causal-depth chain walk}
**Files:** {comma-separated paths or "general"}

## Finding

{1-3 sentences. What was observed; why it might matter.}

## Suggested resolution

{Optional. Concrete change or routing recommendation.}

## Decision-log reference

{Copy the matching `STAGED …` line from `decisions.md` so the Console can cross-link.}
```

**Destination (observation/convention only).** Write exactly one `**Destination:**` line, chosen by reflect, on every `observation` or `convention` file; omit it on a `tangential` file. `edit {path}` when the fix is a small, clear change to a named skill file (a path with a `skills/` segment), a `rules/` file, or a `CLAUDE.md` — the console session makes the edit. `record` when it is real work beyond an edit — append a final `## Record proposal` section holding `Title:`/`Type:`/`Labels:`/`Defer-reason:` lines, a blank line, then the body composed via `specShapedBody` exactly as the tangential variant below composes it (`filedBy: 'reflect'`, `provenance.deferReason` from `_shared/deferral-gate.md`'s vocabulary, `openQuestion` → `needs:definition`). `decline {reason}` when no action is warranted. The Record proposal section sits in the body, not as a top header, so the file is never read as a Queue write. The Finding and the record body must never start a line with `**Destination:**` — the parser counts every line-start occurrence and two of them make the file malformed. The console classifies these files into Skill updates and `bin/reflect-apply.js` applies them; a file with no Destination line (staged before this line existed) is digested with Defer-reason `reflect-no-destination`; a malformed line stays in Pending review; a `record` whose `Defer-reason:` is invalid is refused (`wrap-up/refused-proposals.md`).

**Route a tangential idea before staging it (#5932).** Apply `_shared/materiality-floor.md`'s floor test with `node "${CLAUDE_PLUGIN_ROOT}/bin/deferral-route.js" --defer-reason {reason} --size {size} --priority {priority} --risk {risk} [--evidence '{evidence}'] [--run "$PIPELINE_RUN_DIR"] --agent-raised`, `{reason}` being `tangential` and each axis judged as the record would be scored (`high` when it cannot be judged). An idea whose Current State would claim a file lacks something runs the integration-branch probe below first; a finding main already closed is neither digested nor staged, and gets that paragraph's `not filed` line. On `digest`, append the idea to the digest container per that file (its Dedup check, then `materialityEntryLine`, `{file refs}` the files the finding names), log that file's Audit line through `log-decision.js --text-file`, and stage nothing: no `staged/reflect-{n}.md`, so the idea never reaches the Review Console's Queue writes section. A digest write that fails is staged as on `file` instead. On `file`, stage it as the next paragraph describes. On `refused` or any other outcome, stage it the same way, its `STAGED` line quoting what the command printed. Reflect's end-of-run summary states the digest comment URL and the count routed this run, per that file's "Digest URL and count surfacing" section.

For a **tangential** finding the route command above does not digest — the one category that becomes a Queue-writes record
proposal (see `review-console.md`'s "On approval" step 5 and `flow/multispec-review-console.md`,
both of which read a `Title:`/`Type:`/`Labels:` header off the staged file to create the record) —
prepend a 4-line header above the `# Reflect —` line, the same shape `wrap-up/leftover-routing.md`
step 3 writes for `leftover-{slug}.md`. The body below the header is composed via `specShapedBody`
(the finding → Current State, the proposed change → Deliverables, the observable outcome →
Acceptance Criteria, where an outcome stated as a search that returns nothing is one the author has run against a tree that still holds the target and seen match, using `grep -F` for literal code text; `header: ''`; `filedBy: 'reflect'`; `provenance: { origin: 'reflect {mode} from #{n}', deferReason:
'tangential' }`; footer `_Filed by \`reflect\` via specShapedBody._`; `keyFiles: [{ path, change }]` = the files the finding names, repo-relative file paths (no directories; drop any out-of-repo file) and omitted when none are named, so build's micro-plan gate and dispatch's file-overlap grouping can read the record) — with the `# Reflect —
staged finding {n}` title line and `**Category:**` line kept above it; a finding whose own text
names an open choice uses the composer's `openQuestion` variant and lands `needs:definition` (no
`ready`, no scoring). Labels: scored + `ready` (born-ready) on the AC path, per
`_shared/work-record.md`'s `/reflect` row:

```markdown
Title: {short work-record title}
Type: {bug | feature | task}
Labels: {comma-separated labels or "none"}
Defer-reason: tangential

# Reflect — staged finding {n}

**Category:** tangential

{specShapedBody output — Origin:/Defer-reason: provenance lines, then ## Current State / ## Deliverables / (## Acceptance Criteria | ## Open Question), ## Release Note, then, when `keyFiles` is passed, ## Technical Approach / ### Key Files, then the _Filed by `reflect` via specShapedBody._ footer}
```

The non-tangential format's `Severity:`/`Reversibility:`/`Source:`/`Files:`/`Decision-log reference` fields are dropped on the tangential variant — the composed sections carry that content, and nothing downstream reads those fields off a queue-write proposal.

Without this header the Console's record-creation step has nothing to read a title, type, or
labels from — it is required whenever `**Category:** tangential`, and omitted for `convention`/
`observation` findings (those are never Queue writes). The `Defer-reason: tangential` line is category-first by rule (`_shared/deferral-gate.md`): a tangential finding is by definition not a fix to the current work, so its reason is its category; the other five vocabulary values apply only to non-tangential findings.

**Integration-branch probe before an absence claim (#3987).** Before staging a tangential record whose Current State claims a skill, contract, or other repo file lacks something, probe the integration branch for that absence — the session may be running an installed plugin build older than the integration branch, and #3817 was filed nine hours after #3078 had already closed the same gap on main. Resolve `{integration-branch}` per `_shared/integration-branch.md`, run `git fetch origin '{integration-branch}'`, then probe for the named content, one command per Bash call: `git grep -n -F -e '{phrase}' 'origin/{integration-branch}' -- '{path}'` for content the finding says is missing, and `git log -S '{phrase}' --oneline 'origin/{integration-branch}' -- '{path}'` for a commit that added or deliberately removed it. Single-quote `{phrase}`, writing each `'` inside it as `'\''`; `-e` keeps a phrase that starts with `-` from being read as an option. Cite the probe command and its result in the record's Current State. When the probe finds the claimed content already on the integration branch, the finding is not filed: write one `decisions.md` line instead, `AUTO {time} — Step 3: tangential idea "{summary}" not filed — already on origin/{integration-branch} ({probe command} matched). Reversibility: n/a.` A `git log -S` hit on a commit this session's build predates means the content changed since — read that commit and re-judge the finding against it before staging. A probe that cannot run does not block staging; the record's Current State says the probe could not run — never that the content is absent. It could not run when there is no `origin`, the named file is outside this repository, `git fetch` exits non-zero (`origin/{integration-branch}` may then be stale, so do not probe it), or `git grep` or `git log` exits other than 0 or 1 (128 is a bad ref or pattern). A no-match is `git grep` exiting 1, or `git log -S` exiting 0 with no output.

Number `{n}` is a per-run sequence counter — increment it per staged file so stages in one run never collide.

### Interactive mode (batch user routing — differs by mode)

- **Hindsight mode** → see `hindsight-mode.md` (Implementation Hindsight batch table + recommendation rules)
- **Full mode** → see `full-mode.md` (Reflection Insights batch table + routing guide)
- **Light mode** → same mechanics as full mode (see `full-mode.md`'s Interactive mode section); only the lens set feeding the table narrows

## Step 4: Ledger Integration

**Write all findings to the open items ledger** (see `/claude-tweaks:ledger`):

| Context | Phase | Behavior |
|---------|-------|----------|
| Invoked by `/claude-tweaks:review` | `review/hindsight` | Write findings. Status: `open` for "Change now" (then `fixed` after changes); `deferred` for "Defer" and "Capture" (both result in a new backlog record — directly for Defer, via `/claude-tweaks:capture` for Capture); `accepted` for "Accept as-is" (state the reason in the entry body). |
| Invoked by `/claude-tweaks:wrap-up` | `wrap-up` | Write insights. Status: `open` for "Implement now" (then `fixed` once implemented); `deferred` for "Defer" and "Capture" (both result in a new backlog record — directly for Defer, via `/claude-tweaks:capture` for Capture); `accepted` for "Don't capture" (state the reason in the entry body, per the Anti-Patterns table). |
| Standalone, ledger exists | `reflect` | Write findings/insights to existing ledger, using the same status mapping as above. |
| Standalone, no ledger | *(skip)* | Present findings without ledger tracking. |

## Step 5: Report

When invoked directly (not by a parent skill), present findings and end with the Next Actions block below. When invoked by a parent, omit Next Actions — the parent handles flow control.

## Next Actions

When invoked directly (not by a parent skill), render as plain markdown (docs/skill-authoring.md's Skill handoffs convention):

**`/claude-tweaks:review {spec}`** — full code review (recommended)
`/claude-tweaks:test {spec}` — verify changes from reflection
`/claude-tweaks:wrap-up {spec}` — capture learnings and clean up

## Component-Skill Contract

This skill is a **component skill** — invoked by `/claude-tweaks:review` (Step 4, `hindsight` mode) and `/claude-tweaks:wrap-up` (Phase 1, `full` or `light` mode). Parent invocation is signaled by `$PIPELINE_RUN_DIR` being set (set by `/review`, `/wrap-up`, or other pipeline orchestrators) — or by an explicit `--source review` or `--source wrap-up` flag the parent passes instead. `/claude-tweaks:wrap-up` passes `--source wrap-up` on **every** run, standalone included, since its Phase 1 now creates a run directory unconditionally and `$PIPELINE_RUN_DIR` alone no longer distinguishes a pipeline from a standalone wrap-up; standalone `/review` passes `--source review` because it has no run directory of its own to set (per its own SKILL.md "always runs every step" including Step 4). When invoked by a parent (via either signal), omit the `## Next Actions` block — the parent owns the handoff. When invoked directly by a user (neither signal present), render Next Actions as shown above.

**Dispatch rule (record #221): component-invoked ⇒ no dispatch, standalone ⇒ dispatch.** The same two signals above — `$PIPELINE_RUN_DIR` set, or an explicit `--source` flag — that gate the Next Actions block also gate Step 2's Frontier-eligible singleton dispatch: either signal present means a parent already owns this run's dispatch budget, so Step 2 runs its lens procedure inline in the main thread with zero Task-tool dispatches of its own. Neither signal present (a direct, standalone invocation) means Step 2 dispatches its one singleton. This uses only the two documented signals — no new flag is added — and structurally prevents a `/wrap-up`-invoked `/reflect` from ever producing a dispatch of its own, since `--source wrap-up` is set on every wrap-up call, standalone included.

## Anti-Patterns

| Pattern | Why It Fails |
|---------|-------------|
| Accepting all hindsight findings as-is | "change now" items must be fixed at the action gate |
| Running full mode during review | Review needs the focused hindsight gate; full is for wrap-up or standalone |
| Skipping reflection for "simple" work | Simple work still surfaces surprises and near-misses |
| Silently dropping insights with no obvious destination | Every insight gets an explicit decision — even "don't capture" needs a reason |
| Generic findings ("improve error handling") | Cite the file, the pattern, the concrete change |
| Re-deriving insights already in Key Learnings | Use review's Key Learnings as seeds, don't re-analyze |
| Padding findings with praise before naming what's weak | Lead with the weakness — strengths are easy to see unaided |
| Manufacturing a finding to look thorough when the work is sound | "Nothing worth changing" is a valid outcome — don't invent one |
