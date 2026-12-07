# Specify — Shaping Mode (one or more records)

Loaded by `/claude-tweaks:specify` when Resolve-the-input lands on case 1 (a work record reference,
or a comma-joined batch of them — `SKILL.md`'s `## Input`, "Comma-list batch form"), case 5 (a
backlog reference with no matching design doc), or the bare-drain headless entry path (including its
deprecated `next` alias) (`next-mode.md`'s
Shape step, which fetches the claimed record itself and hands it to this procedure directly — the
same in-process invocation `--chained` uses, never a recursive `Skill()` call). Each record already exists and IS the target —
there is nothing to decompose, and none of decomposition mode's Steps 1-9 (`decomposition-mode.md`
+ `decomposition-mode-closeout.md` in this skill's directory) ever run here.

**Batch = the same procedure, once per record.** A comma-list invocation has already resolved every
element (case 1's batch branch) before this file loads. Sniff every record's surface first (Step
2.5a needs only the fetched content) and resolve the one batched design-intent question (Metadata
block below), then run every section below independently for each record, in the order given: its
own six sections + `## Original request`, its own metadata block, its own
scoring/ceremony/framing/type stamps, its own compose-then-write-once call. Two things differ from a
single-record run and are stated where they apply below: interactive decisions raised per record
collapse into one batch table + one `AskUserQuestion` (Metadata block), and the Actions Performed
table renders one row per record. A failure shaping record *k* does not roll back records 1..k-1 —
each write already landed via the API (or on disk); report the failure on that record's own row and
keep shaping the rest.

This procedure is fully self-contained: once it completes, return to `SKILL.md`'s `## Next Actions`
block — except under `--chained`, or under the `next` form's headless posture (`next-mode.md`'s
Shape step), both of which return to the caller instead with no `## Next Actions` render (a comma
list never runs under `--chained` — `SKILL.md`'s `## Input` drops the flag with a notice first, and
`next` never shapes a comma list either — its own Flag rejection rejects it — so a batch always
reaches `## Next Actions`). Kept out of `SKILL.md` because shaping is now the primary path (`#N` record
references are the primary input) and it has no use for decomposition mode's much larger body.

**Parallel-safety.** Under `work-backend: github-issues`, shaping a record writes no local files — it edits the GitHub issue directly via `gh`, so no worktree is required (per `_shared/worktree-setup.md`'s "Forge-API-only invocations need no worktree") and multiple records may be shaped concurrently with zero collision risk. `work-backend: local-files` does write a tracked file (`writeRecord`) and is not safe to parallelize without isolation.

> **Parallel execution:** On a comma-list batch, the per-record resolution fetch (`gh-read.js issue` / local-store read) and Step 2.5a's surface sniff are independent per-record reads — the same fetches `flow/materialize.md`'s Resolution already parallelizes — and should run concurrently across every record in the batch. The per-record write calls (compose-then-write-once, `ceremony-check #{n}`, `framing-check #{n}`) and the single batched design-intent question stay sequential — not because cross-record writes collide (Parallel-safety above: they don't, each record's write targets its own issue), but because each is a multi-step invocation depending on that record's own already-resolved content and verdicts rather than a single independent read, and the loop itself never fans out (`SKILL.md`'s "a loop never a fan-out — no Task dispatch, one record at a time").

<!-- plan-at-specify:start -->
**Planning at specify (#6056).** Under `work-backend: github-issues` only, resolve `plan-at-specify` once per invocation, before the first record: `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values plan-at-specify`. Only when it prints `on`, read `planning.md` in this skill's directory now; it runs at the points the `plan-at-specify` blocks in `shaping-mode-stamping.md` and `shaping-mode-readback.md` name, plus a per-record hold-state capture before `shaping-mode-stamping.md`'s `needs:*` bullet, and on a batch it defers the writes and fans its planners and reviewers out, the one exception to the loop's no-fan-out rule above. Any other backend, any other output, or a failed call skips every `plan-at-specify` block and shaping runs as written. Relay a stderr warning the call prints, which names a conflict with `planning-decisions`, as a one-line notice.
<!-- plan-at-specify:end -->

---

### Edit the body into spec shape

Rewrite the record's body into seven sections, in this literal shape (`spec-template.md`'s own placement — `### Key Files` nested under `## Technical Approach`):

```
## Current State

{...}

## Deliverables

{...}

## Acceptance Criteria

{...}

## Release Note

{one plain-language, verb-first line — spec-template.md's Release Note guidance}

## Technical Approach

{...}

### Key Files

- `{path}` — {what changes or new file purpose}
- `{path}` — {what changes}

## Gotchas

{...}
```

`## Current State`, `## Deliverables`, `## Acceptance Criteria`, `## Release Note`, `## Technical Approach`, and `## Gotchas` are the core of the record body template `spec-template.md` documents — Current State, Deliverables, Acceptance Criteria, and Release Note are the structural minimum (`_shared/work-record.md`'s spec-shaped-body check re-verifies exactly these four are present and non-empty before the authorization gate will grant anything); Technical Approach and Gotchas can stay brief for a small record. `### Key Files` lists every file path the composed Technical Approach section references, plus — when the work renames a contract surface — every consumer file the rename-grep in `spec-template.md`'s `### Key Files` guidance turns up, plus — always — every generator module the generated-file grep in that same guidance turns up, with the generated entry annotated per that guidance. One bullet per path, in `spec-template.md`'s `- \`{path}\` — {what changes}` format. This is what `/flow`, `/dispatch`, and `/help` read for cross-spec file-overlap detection (`bin/lib/issues/grouping.js`'s `extractKeyFilesSection`) — omitting it silently disables that detection for this record (see Cross-spec conflict detection in `flow/multi-spec.md`). The template's fuller section list (Overview, Non-Goals, Prerequisites, and so on) is decomposition-mode scaffolding for multi-record output — a single shaped record doesn't need it.

Absorb the record's existing content into whichever section it belongs in — a human-filed or captured record's raw text usually becomes Current State plus Deliverables context, with Acceptance Criteria freshly written since raw captures rarely state them explicitly. A record already filed in this shape — every `by:code-health`/`by:harness-health`/`by:journey-health`/`by:docs-health`/`by:ci-health` record is spec-shaped and agent-sized by construction, per `_shared/work-record.md`'s born-ready rule — needs near-zero translation — but "already shaped" is never a by-eye judgment (#2841): write the record's fetched body to this run's session-scoped temp file with the marker `<!-- composed-for: #{n} -->` as its first line (its unmodified copy, `{tmp-prior-body}`, carries the same first line, so `cmp -s` still compares like with like) (`_shared/session-tmp-root.md` — the same `specify-shaped-body-{n}.md` path `shaping-mode-stamping.md`'s Compose-then-write-once fence resolves into `$SPECIFY_SHAPED_BODY`; resolve it in the same Bash call as the check, since no shell variable survives from one call to the next) and run `node "${CLAUDE_PLUGIN_ROOT}/bin/compose-record.js" --check "$SPECIFY_SHAPED_BODY"` on it (no `--record`: a read-only shape probe, not a write; the marker check runs at Compose-then-write-once's pre-write `--check`). Exit 0 → the live body is already spec-shaped: move on rather than rewriting content that's already correct. Any non-zero exit → it is not, whatever it looks like. Shape it through the sections below like any other record, and never report it `already shaped, no-op`. On exit 0, an explicit single-record invocation (a lone `#N`, a range with equal bounds, or `#N --chained`) still runs `shaping-mode-stamping.md`'s `### Risk flags` on the fetched body in that same file, with an unmodified copy as its `--prior-body-file` (the paths that section names); afterwards `cmp -s "{tmp-shaped-body}" "{tmp-prior-body}"` exits 0 when the two are byte-identical, and any non-zero exit (1 they differ, 2 a file is missing) counts as changed. When `settle` changed the body, the record is written as it stands, with no recomposition, through Compose-then-write-once and reports `shaped`: it enters Compose-then-write-once after this Risk flags run and skips that section's own `### Risk flags` run, since a second run would re-keep a removed flag the prior body still carries and log its removal again; when the body comes back byte-identical, it stays `already shaped, no-op`. On a comma list, a range with `A < B`, and bare drain (`--budget`, the deprecated `next` alias, `/claude-tweaks:sweep`'s `--source sweep`), an exit-0 record moves on untouched, as before.

**Feedback-filing deliverable check.** Before composing any Deliverable or Acceptance Criterion that directs `/claude-tweaks:feedback` to file an upstream report, classify the affected component against `_shared/learning-routing.md`'s classifier rule 1 using the `## Current State`/`## Technical Approach` content just drafted above: does it name a `/claude-tweaks:*` skill, a `skills/_shared/*` contract, or a `bin/*.js` behavior as the affected component? If yes, the Deliverable may proceed unchanged. If no — the drafted Current State itself places the subject outside the plugin (a third-party dependency, the Claude Code harness, or a corrected mis-attribution) — never emit that Deliverable/AC; such a filing is structurally unreachable (`feedback/SKILL.md` Step 2 stops before D5 is ever reached). Route the concern instead per `learning-routing.md`'s Non-claude-tweaks-upstream paragraph ("Report it to the user, name the owner, and stop") when the subject is a live third-party dependency worth flagging, or omit it from Deliverables entirely (a one-line note in `## Gotchas` is enough) when it doesn't warrant separate action. This mirrors `feedback/SKILL.md` Step 2's own "if it is not D5, stop" gate, applied here at composition time instead of at filing time.

One authoring constraint on the composed prose itself: never write the literal placeholder tokens `TBD`, `TODO`, or `<!-- ambiguity:` in authored prose anywhere in a composed body — not even as a *mention* (e.g. "…not as a TODO in the files"). `_shared/work-record.md`'s spec-shaped-body check, re-run by `/claude-tweaks:backlog refine`'s Step 3.5 and the grant gate, scans authored prose for these tokens; a bare mention there flags the record as carrying an unresolved placeholder and downgrades it back out of `ready`. Paraphrase instead ("a deferred-work comment", "an unresolved marker"). A token inside backticks — a fenced code block or an inline code span — is the one permitted exception (#1839): both checkers strip code spans before scanning, since that quotes content rather than authoring it (a Deliverables fence quoting the exact line a change replaces, say). A marker *inherited* inside the preserved `## Original request` copy is different — it is sanctioned: the spec-shaped-body checks exempt that section (#1240), and the verbatim copy must never be hand-edited to remove one.

Run `_shared/premise-verification.md`'s check against the composed `## Current State`/`### Key Files` before proceeding — this record's own delta on top of that shared rule: when a human-filed defect report names a specific affected file, function, or exact error string, the artifact-grep IS the premise-verification probe for that claim; a miss doesn't necessarily mean the report is wrong (the code may be newer, or the artifact may genuinely live elsewhere), but it's a fact-check worth doing at shaping time rather than discovering it mid-build, after a worktree and (under `pr-first`) a draft PR already exist (`#174`).

**Mandated decision-line status word (#3557).** When the composed spec mandates a literal `decisions.md` line — a Deliverable or Acceptance Criterion quoting the exact line a skill must log — check its status word against `_shared/auto-decision-log.md`'s Status semantics before the record is written or stamped `ready`. A `STAGED` line must name the `staged/` artifact it writes; a line that writes no staged artifact is never `STAGED`, and takes the Status semantics row that matches what it records (`AUTO` for an applied action, `SKIP` for a degrade trace, `SCANNED`/`KEPT-PROMPT`/`FAILED` per their rows). On a mismatch, rewrite the line to conform — the status word, or the missing `staged/` path — in the composed body before writing it; never stop mid-flow to ask. A conformant line is left as written.

**Near-duplicate candidate check (#1944), also before composition.** Run `findNearDuplicates`
(`bin/lib/issues/near-duplicate.js`) with this record as subject against every other open record
in this session's already-fetched snapshot (`_shared/record-queue-fetch.md` — invalidate first,
per that file's staleness rule, when this is not the first record shaped in the current
session/batch). This is a screen, not a verdict (memory: similarity scores are
normalization-sensitive) — the finder never blocks shaping on a single signal.

When it returns no candidates, proceed straight to composition below. When it returns one or
more, render a three-column table in the shaping output before proceeding —

| Record | Score | Signals |
|--------|-------|---------|
| #{n} | {score} | {signals, comma-joined} |

— render every candidate in the table, then split the hits mechanically — the table omits anchor counts, so never filter by eye. Resolve `$NEAR_DUP_HITS` first (`node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value specify-near-dup-hits.json` prints it), overwrite it with this record's finder output — never run against a file an earlier record left — then run the call below (its first line re-resolves the same path; the refusal step reuses the file):

```bash
NEAR_DUP_HITS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value specify-near-dup-hits.json)"
node -e "
const { isRelatedCandidate } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/near-duplicate.js');
const hits = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
console.log(JSON.stringify({ related: hits.filter(isRelatedCandidate).map((h) => h.number), rest: hits.filter((h) => !isRelatedCandidate(h)).map((h) => h.number) }));
" -- "$NEAR_DUP_HITS"
```

Append only `related` to the composed body's `**Related:**` line (creating the line if the record doesn't already carry one) — the hits `isRelatedCandidate` (`bin/lib/issues/near-duplicate.js`, #4702) accepts: at least 2 signals or 2 shared Current State anchors (`isStrongNearDuplicate`), or a `title-similarity` hit. Name `rest` on one line under the table, `Not added to Related (one signal, under 2 shared anchors): #a, #b`, so a human can still add one by hand. Omit that line when `rest` is empty, and leave `**Related:**` untouched (create no line) when `related` is empty. When the call exits non-zero or prints no JSON line, append nothing and name every hit on the `Not added to Related` line followed by `(split failed: {stderr})` — never fall back to appending every candidate or to filtering by eye. A candidate surfaced here is worth a human's
attention even when shaping proceeds normally.
A candidate in `deepOverlapHits` (`bin/lib/issues/near-duplicate.js`) has at least 3 shared Current State
anchors (`DEEP_OVERLAP_MIN`, #4701) and is a likely duplicate, so name it in the shaping output with its
shared-anchor count and read that record's body before stamping `ready`. The refusal call below prints every
such hit as `deep` (number and shared-anchor count); the finder ranks deeper overlap higher, but a deep hit
need not be the table's first row, so name every `deep` entry rather than reading only the top row. This call-out is in addition to the table and the `**Related:**` line and is
surface-only: shaping still proceeds, and a deep-overlap hit never refuses on its own.

Then decide refusal with `shapingRefusal` (`bin/lib/issues/near-duplicate.js`, #3141). It refuses
only on a hit scoring **at least 2 signals** (`MIN_REFUSAL_SCORE`, #3366), `title-similarity` among
them, whose candidate is `ready` **and** in flight: a live claim (`classifyClaimBlob` reads its `claims/issue-{n}.json` blob as `live`) or an
open linked PR (the same `closedByPullRequestsReferences` connection dispatch's open-PR exclusion
reads — `record.js`'s `buildLinkedPRQuery` / `partitionByOpenLinkedPR`). A score-1 candidate is
surfaced in the table (and on the `**Related:**` line when `isRelatedCandidate` accepts it) only; file and anchor overlap alone never refuse, and `bot:in-progress` is not evidence: it is a projection that outlives the
build. Build the state and decide in one call. First resolve this run's two session-scoped paths
(`_shared/session-tmp-root.md` — `NEAR_DUP_HITS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value specify-near-dup-hits.json)"` and `NEAR_DUP_SNAPSHOT="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value specify-near-dup-snapshot.json)"`
prints them) and write the finder's output and the candidates' snapshot entries there as JSON —
never as inline shell arguments, since a candidate title with an apostrophe breaks the quoting.
Then run the call below; its first line re-resolves the same two paths:

```bash
NEAR_DUP_HITS="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value specify-near-dup-hits.json)"
NEAR_DUP_SNAPSHOT="$(node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" --value specify-near-dup-snapshot.json)"
node -e "
const { shapingRefusal, buildShapingState, MIN_REFUSAL_SCORE, deepOverlapHits } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/near-duplicate.js');
const { createClaimReader } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/claim-store.js');
const { buildLinkedPRQuery, normalizeLabelNames } = require('${CLAUDE_PLUGIN_ROOT}/bin/lib/issues/record.js');
const { execFileSync } = require('child_process');
const fs = require('fs');
const [hits, snapshot] = [JSON.parse(fs.readFileSync(process.argv[1], 'utf8')), JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))];
const labelsByNumber = Object.fromEntries(snapshot.map((r) => [r.number, r.labels]));
const numbers = hits.filter((h) => Number.isInteger(h.number) && h.signals.length >= MIN_REFUSAL_SCORE && h.signals.includes('title-similarity') && normalizeLabelNames(labelsByNumber[h.number] || []).includes('ready')).map((h) => h.number);
const claimContentByNumber = {};
const unreadable = [];
let linkedPRRepoData = null;
if (numbers.length) {
  const claims = createClaimReader();
  for (const n of numbers) {
    const r = claims.read(n);
    if (r.failure) unreadable.push(n);
    claimContentByNumber[n] = r.failure ? null : r.content;
  }
  const [owner, repo] = (claims.repoSlug || '').split('/');
  if (owner && repo) {
    let out = null;
    try { out = execFileSync('gh', ['api', 'graphql', '-f', 'query=' + buildLinkedPRQuery(numbers), '-f', 'owner=' + owner, '-f', 'repo=' + repo], { encoding: 'utf8' }); } catch (e) { out = e.stdout || null; }
    try { linkedPRRepoData = JSON.parse(out).data.repository; } catch {}
  }
}
const state = buildShapingState({ numbers, labelsByNumber, claimContentByNumber, linkedPRRepoData, now: Date.now() });
const hit = shapingRefusal(hits, state);
const result = hit ? { refuse: true, hit, evidence: state[hit.number] } : { refuse: false };
if (unreadable.length) result.unreadable = unreadable;
const deep = deepOverlapHits(hits).map((h) => ({ number: h.number, sharedAnchors: h.sharedAnchors.length }));
if (deep.length) result.deep = deep;
console.log(JSON.stringify(result));
" -- "$NEAR_DUP_HITS" "$NEAR_DUP_SNAPSHOT"
```

Only a title-similar `ready` candidate scoring at least 2 signals can refuse, so the call reads claims and linked PRs for those
alone (one `git fetch` in total, chained through the first read's tip) and skips both reads when
there are none. A failed claim read (the git read falls back to the contents API) — including an unresolved repo
slug, which is never read as an absent claim — or a failed linked-PR query leaves that candidate
"not in flight" — never a refusal (a GraphQL error on one issue still keeps the partial `data` for
the others). A failed claim read also lands in the output's `unreadable` list; quote it beside
the candidate table. With no `gh` (MCP
transport), run the call unchanged: the git claim read still works wherever `git fetch` can read
the remote, and the GraphQL call falls into its `catch` — the per-item PR-read degrade
`_shared/github-write-transport.md` documents, since PR reads have no MCP equivalent. The screen
fails open: a non-zero exit or no JSON line on stdout means do not refuse — quote the stderr in
the shaping output beside the candidate table so the failure stays visible, and proceed to
composition. When `refuse: true` comes back, **stop shaping this record here**
— do not compose, stamp, or write `ready` for it. Instead, add the `needs:decision` label
(bootstrap per `_shared/label-bootstrap.md` if this repo has never stamped it before) and post
`_shared/work-record.md`'s canonical decision-comment, `{unit}` = `specify`:

```
<!-- needs-decision: specify -->
## Decision needed
**Proposed:** Absorb into #{candidate} — close this record as a duplicate rather than shaping it
**Why:** near-duplicate finder found `title-similarity` against #{candidate} (signals: {signals}),
which is `ready` with an in-flight build: {evidence} — "live claim by run {claimRunId}" or "open PR
#{openLinkedPR}"
**Command:** `gh issue close {n} --comment "Absorbed into #{candidate}"`
```

Report this record's Actions Performed row as `refused — proposed Absorb into #{candidate}`
rather than `shaped` — the same per-record failure-isolation posture a write/read-back failure
already uses on a batch (below): the rest of the batch keeps shaping. This is the one automatic
refusal the finder's signals authorize — and only in combination, never a single signal; every other candidate (no title-similar, `ready`,
in-flight match scoring at least 2 signals per `shapingRefusal`) is surfaced via the table and, when `isRelatedCandidate` accepts it, the `**Related:**` append only, mirroring the
refusal grounds an earlier sweep applied by hand for the same reason (#1944).

### Dependency-narration check

After composing `## Current State`/`## Deliverables` above, run `_shared/dependency-narration-check.md`'s check against that text — it catches a body that narrates another record's not-yet-merged follow-up as settled fact and, on a hit, auto-populates a `blocked-by:` edge onto this record before the compose-then-write-once call in `shaping-mode-stamping.md`. This record's own number is already known (it's the target being shaped), so the `work-links: native` branch runs its `bin/link-records.js` call immediately rather than waiting on a post-create step; the `body-text` branch's `Blocked by #{n}` line lands in the metadata block `shaping-mode-stamping.md`'s Metadata block subsection composes, the same placement `Parent: #N` already uses.

### Preserve the original request

Before editing, keep the record's fetched title and body exactly as they were. Append them to the composed body as their own section, using this exact heading — this is a rule, not a suggestion, and the section name is literal:

```
## Original request

{original title}

{original body, verbatim}
```

The shaped sections above are `/specify`'s editorial interpretation; `## Original request` is the record's ground truth if that interpretation ever needs to be checked or redone. The preserved copy is exempt from the spec-shaped-body placeholder check (#1240), so preservation stays byte-exact even when the original text carries a literal `TBD`/`TODO`/ambiguity marker.


**Split across three files (#1346, #2841).** This file holds the record-body edit into spec shape, the
spec-shape template, and preserving the original request. The metadata block, scoring/stage-label
stamping, and compose-then-write-once live in `shaping-mode-stamping.md`, this skill's directory;
read-back verification and Actions Performed live in `shaping-mode-readback.md`, which that file
hands off to. Continue in `shaping-mode-stamping.md` now — except for a record the Near-duplicate
candidate check refused above, which never composes or writes: read `shaping-mode-readback.md`
directly for that record's Actions Performed row.
