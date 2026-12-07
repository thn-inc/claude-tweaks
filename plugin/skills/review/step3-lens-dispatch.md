# Step 3 Lens Scope and Dispatch — /claude-tweaks:review

Read from `code-mode-steps.md`'s Step 3 before dispatching any lens. Holds the `review-effort` tier →
lens-scope mapping, the dispatch contract (context bundle, reproduction pairs, model profiles),
the canonical agent prompt (the "Per-lens Calibration + Output template" section below — moved
here from `step3-routing.md` so that file's findings-conditional lazy-load actually holds; it
used to be needed pre-dispatch, which made its "load only when findings exist" contract
structurally false), and the question list for lenses 3a-3g. The severity floor per lens stays
in `code-mode-steps.md`.

"Above" in the next section means `code-mode-steps.md`'s Step 3 preamble — the "skip lenses that don't
apply to the type of change" rule and the severity-floor table.

## Composed dispatch-contract bundle (#2019)

> Steps 3, 3.5, and 3.6 all cite the Subagent Contract's dispatch-facing sections (Working
> Directory Discipline, Foreground Execution Discipline, Read-only Reviewer Discipline, Model Selection, Failed-agent retrieval,
> the fan-out section) plus the run-directory resolution algorithm — never the whole `_shared/subagent-output-contract.md` or
> `_shared/pipeline-run-dir.md` files, which carry other content these steps never read. When a
> pipeline run directory exists, compose the narrower bundle once, before Step 3's first dispatch:
>
> ```bash
> node "${CLAUDE_PLUGIN_ROOT}/bin/compose-context.js" --run "$PIPELINE_RUN_DIR" --phase review-lens
> node "${CLAUDE_PLUGIN_ROOT}/bin/compose-context.js" --run "$PIPELINE_RUN_DIR" --phase review-lens-child
> ```
>
> then read `$PIPELINE_RUN_DIR/context/review-dispatch.md` once, whole, for every citation below and in
> `step3-routing.md`/`step3-debate-and-refutation.md` — composed once per review run, not
> re-composed per step. **Standalone** (no run directory, or the compose command is unavailable or
> exits non-zero): read `_shared/subagent-dispatch-core.md` and `_shared/run-dir-resolution.md`
> directly instead — the two files this bundle composes. The second line composes the lens agents'
> two on-demand bundles: `{run}/context/lens-child.md` (the output contract's Scratch rule, which every
> lens cites) and `{run}/context/lens-depth.md` (the architecture-depth criteria, which only lens 3e cites) —
> this thread reads neither; the citations below send each agent there, `{run}` filled in literally.

## Lens scope and dispatch

**Lens scope by `review-effort` tier** (resolved in Step 2.5): lower tiers dispatch fewer agent-based lenses, trading breadth for speed and higher-confidence-only output; higher tiers trade speed for broader coverage.

| Tier | Agent-dispatched lenses in scope |
|------|------|
| `low` | 3b, 3c |
| `medium` | 3b, 3c, 3a, 3f |
| `high` | 3b, 3c, 3a, 3f, 3d, 3e, 3g, 3h — every applicable lens. **Reproduces this skill's pre-existing default behavior** (plus 3g, added for #2750). |
| `xhigh` | Same lens set as `high` |
| `max` | Same lens set as `high` |

A lens outside the resolved tier's scope is never dispatched — it does not run and produces no findings. The pre-existing "skip a lens if it doesn't apply to this change type" rule (above) still applies on top of whichever set the tier allows — e.g. at `high`, Performance is still skipped for a docs-only diff. Lens 3h additionally requires QA data to be available at all (its own existing, effort-independent gate) — when QA data isn't available, 3h doesn't run even at `high`+. Lenses 3g-cov, 3i, 3i-diagram, and 3j are **not** gated by effort at all — they're main-thread/deterministic, not agent-dispatched, and stay gated only by their own existing data-availability conditions.

**Adaptive selection (opt-in, #6001).** Resolve `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values review-lens-selection` once (add `--run "$PIPELINE_RUN_DIR"` when a run directory exists). Read `step3-lens-selection.md` in this skill's directory only when it prints `adaptive`; it then replaces the set this table and the skip rule give. At `tier` the set above applies unchanged.

**Tier variants (`low`, `xhigh`, `max`).** When the resolved tier is `low`, `xhigh` or `max`, read `step3-tier-variants.md` in this skill's directory before dispatching: at `low` it holds the no-executable-content skip of 3b/3c and the Low-tier single-read dispatch rule, at `xhigh`/`max` the resolver's `effortLine` append. At `medium` and `high`, neither applies — do not read it for them.

Reproduction pairs (the 2-agent verification dispatch below) run for every lens that uses the reproduction-pair mechanism (3a-3g) and is in scope at the resolved tier, **at `medium` and above** — verification is never skipped there, only the initial lens set that gets a chance to flag something. (3h is never reproduction-paired, at any tier — see the "not dispatched as reproduction pairs" note below.)

**Hung or non-responsive single-read agent.** A dispatched single-read agent that produces no output at all — no status word, no findings table, not even a failure — is a different failure mode from the reproduction-pair partner-death case (`step3-tier-variants.md`, which has a named error signature to detect). Wait a bounded interval (2-3 minutes); a dispatched reviewer waits its keep-alive bound instead (the Foreground note below) and skips the nudge, then logs and caveats a silent agent per that note, not the line below. Otherwise, attempt one nudge via `SendMessage` to the same agent; if that also produces nothing, treat the dispatch as failed: the reviewing agent reads that lens's diff itself rather than polling indefinitely, and its findings enter `unconfirmed` for Step 3.7, since a reporter cannot judge its own finding. Log `STAGED {HH:MM:SS} — Single-read (low tier): lens "{lens}" agent produced no output after a bounded wait; reviewer read the lens itself. Reversibility: high.`, plus `step3-tier-variants.md`'s low-tier per-finding line for each finding it reports.

> **Working Directory Discipline:** Applies to every `Task()` dispatch in Step 3, Step 3.5, and Step 3.6 (reproduction, debate, refutation, and gap-sweep agents). Apply the Working Directory Discipline rule from the composed review-dispatch bundle (or, standalone, `_shared/subagent-dispatch-core.md`) before any git or path-sensitive command in the agent prompt. See also `_shared/git-discipline.md`. Inline the `SHELL DISCIPLINE:` line from that bundle's (or, standalone, `_shared/subagent-dispatch-core.md`'s) **One plain command per Bash call** rule verbatim into every such prompt, alongside the scope and outside the byte-identical Calibration/Output block below.
>
> **Read-only Reviewer Discipline:** Applies to the same dispatches. Lens, debate, refutation, and gap-sweep agents read and report only: they never run the project's test suites, builds, dev servers, or e2e runners, because mechanical verification belongs to `/claude-tweaks:test`. Inline the `READ-ONLY REVIEW:` line from that bundle's (or, standalone, `_shared/subagent-dispatch-core.md`'s) Read-only Reviewer Discipline section verbatim into every prompt, alongside the scope and `Path:Line` instructions, and never inside the byte-identical Calibration/Output block below.
>
> **Foreground Execution Discipline:** Applies to the same dispatches. Any command a reviewer does run — a read-only `git`/`grep` inspection, a throwaway probe under its `SCRATCH:` path, or the single targeted test case lens 3f's Vacuity-evidence diagnostic needs — runs in the foreground per that same bundle's (or, standalone, `_shared/subagent-dispatch-core.md`'s) Foreground Execution Discipline section. It never backgrounds a check and ends its turn waiting for a Monitor/background-task notification, since a dispatched agent cannot count on being re-woken by one. When the reviewer is itself a dispatched agent, at every tier (`low`, `medium`, `high`, `xhigh`, `max`), its own lens dispatches follow the nested-children rule in `_shared/subagent-dispatch-core.md`'s Foreground Execution Discipline, and a lens whose agents are unavailable (no `Agent` tool), time out at that section's bound, or lose a partner to a session limit gets the partner-died single-read treatment in `step3-tier-variants.md` (findings `unconfirmed`, logged).

> **No-`Agent` probe (run-level, #4555).** When Step 3 starts, probe once with `_shared/subagent-dispatch-core.md`'s no-`Agent` probe. None found → read `step3-tier-variants.md`'s run-level no-`Agent` note before any lens dispatch; found → skip it.

> **Full diff content is read here, in the lens agents — not in the main thread.** Step 2 deliberately holds only `--stat`/`--name-only`, so this dispatch is the first point at which actual diff content is read. Give each lens agent the shared context bundle's path (built below) plus the diff *scope* — the base/branch refs, or the own-work file set when the Merge-Provenance Check found merge commits. Do not inline diff text into the prompts from the main thread: every dispatched agent has its own context window, and re-inlining the diff N times reintroduces the cost Step 2 exists to avoid.

> **Parallel execution — assemble the shared context on disk, never in main-thread context.** Every lens needs the same files, so build the bundle once — its content never enters this thread — and hand every dispatched agent the same path. One plain command (the compound-shell recipe this replaces is refused by the harness worktree guard, and its fixed `/tmp` path collided across concurrent review sessions):
>
> ```bash
> node "${CLAUDE_PLUGIN_ROOT}/bin/build-review-context.js" build --base {base} --branch {branch}
> ```
>
> Append `--run "$PIPELINE_RUN_DIR"` when a pipeline run directory exists (the scratch dir then lives under `{run}/review-ctx`, per-run unique — no `tmp/` path segment, since a common `Read(**/tmp/**)` permissions.deny glob matches any `tmp/` segment and blocked lens agents from reading this bundle, refs #1213); without it the CLI mints a fresh unique directory under the system temp dir — never a fixed shared path. The CLI prints one JSON line — `{dir, contextPath, bytes, files, emptySections, oversizeSections, baselinePath, listenersPath}` — and only that line enters this thread. Carry the printed `dir` — written `{ctx-dir}` below and through Steps 3-3.6 — as a bare path: this skill's scratch (the status snapshots, `agent-scratch/`) lives there, so concurrent reviews can never clobber each other's files. `{ctx-id}` is `{ctx-dir}`'s parent-directory basename joined with `-` to `{ctx-dir}`'s own basename (under `--run` the own basename is always `review-ctx`, so the parent is what separates reviews). The orchestrator-written coordination inputs are not in `{ctx-dir}`: they go to the session-scoped temp dir (`_shared/session-tmp-root.md`) under `review-{ctx-id}-…` names, because under `--run` `{ctx-dir}` sits in the main checkout, where a worktree-isolated session is refused the `Write` tool there (the worktree-pinning guard), and a redirect into it is not a path to count on. When Step 2.5's record-label read already minted a scratch dir (`review-effort-derivation.md`, `mint --print-dir`, which prints that same bare path — `{ctx-dir}` is that path, not the default JSON line `mint` prints without the flag), pass `--dir {ctx-dir}` to reuse it instead of minting a second dir. When Step 2's Merge-Provenance Check produced an own-work file set, write that list to a file (one path per line) and add `--files-from {path}`.
>
> A section can legitimately come out empty (`emptySections` names them) — a deleted file, or an unreadable path. That degrades safely rather than silently: the full diff sits at the top of the same bundle, so the agent still sees that file's change, except where the hunk was elided (next sentences) — an elided hunk is read with `git diff {base}...{branch} -- '{path}'`, the exact command the stub gives. The diff ends at the first `===== {path} =====` line; the per-file sections follow it. A section over the 64 KB per-file cap, every readable markdown file's section, and every lockfile or `.jsonl` file's, is a one-line stub instead — a modified markdown file's hunk stays whole in the diff, and the live file holds the rest. The hunks elided to a marker line are those of every lockfile or `.jsonl` file, whatever its change type, and of any added or deleted file over the cap; `oversizeSections` names every stubbed or elided path. Any other modified file's hunks stay whole, an over-cap modified file included, unless the total budget in the next note needs them; a stub says where the content still lives — the diff above, the live file, or the `git diff` command for an elided or deleted path.
>
> **Over-budget bundle (#4220).** The whole bundle is held to a 256 KB total budget: when the diff and sections together exceed it, the CLI replaces the largest remaining hunks and inlined sections, largest first, with the same marker line and a one-line stub until the bundle fits, and names each in `oversizeSections` — so on a long branch any file's hunk, a modified file's included, can come back as a marker line. Tell each dispatched agent explicitly: for each path in its scope whose hunk the bundle shows as a marker line, read that change with `git diff {base}...{branch} -- '{path}'`, one path per call — never the whole branch diff in one read. This rule goes in the dispatch prompt alongside the scope, outside the byte-identical Calibration/Output-template block below.
>
> **Pre-dispatch listing (scratch-sweep baseline).** The `build` call above already wrote both baselines before any lens dispatch, at every tier: `{ctx-dir}/pre-dispatch-status.txt` (`git status --porcelain --untracked-files=all` at the repo toplevel, printed as `baselinePath`) and `{ctx-dir}/pre-dispatch-listeners.txt` (`lsof +c 0 -nP -iTCP -sTCP:LISTEN`, printed as `listenersPath`; `+c 0` disables the default 9-character COMMAND truncation so the later diff can match on the full command name). Never write either file by hand: under `--run`, `{ctx-dir}` sits in the main checkout, which a worktree-isolated session cannot write. `lsof` exits 1 with empty output when nothing is listening — that means "no listeners," not a failure. When `listenersPath` is `null` (`lsof` missing, timed out, or failed), skip the listener diff and log `SKIP {HH:MM:SS} — Review listener snapshot (skipped): lsof unavailable or failed → leftover-listener check not run. Reversibility: n/a.` The skip never blocks the review.
>
> **`Path:Line` must be file-native, never bundle-relative.** The bundle concatenates every changed file's diff content under one running line count, which does not match any target file's own line numbering. Tell each dispatched agent explicitly: when reporting a `Path:Line` finding, re-read that location in the live target file (`Read`/`grep -n`, not the bundle's own line count) and report the line number from there. Two reproduction-pair agents that independently found the identical real issue but each reported a different numbering scheme (bundle vs. file) will not satisfy the `line ±2` reproduction-match rule even though the finding is the same — observed on record #1488's review, where one agent reported line 37 and the other line 2739 for the same ~90-line file. This instruction goes in the dispatch prompt alongside the scope, not inside the byte-identical Calibration/Output-template block below.
>
> **Anchor a finding on the defect's own line.** Tell each dispatched agent explicitly: report a finding's `Path:Line` at the line where the defect itself is (coverage findings follow the next note) — not a caller, a use site, or the first line of the enclosing block — and when the defect spans several copies (a duplicated block, a value restated in more than one place), at its first occurrence: the earliest line in the first file the review bundle lists. Two agents of one reproduction pair that anchor the same defect on different lines (a definition and its use, or two copies of one block) can land outside `categorise-reproduction`'s line band and are scored as two different findings, recoverable only through Step 3.7's tiebreak (#3418: #3375's medium-tier review lost 11 of 13 two-agent findings to anchor or wording differences). This rule goes in the dispatch prompt alongside the scope and the `Path:Line` instruction, outside the byte-identical Calibration/Output-template block below.
>
> **Coverage findings anchor at the code under test.** Tell each dispatched agent explicitly: when reporting a coverage gap — a missing test, a missing case, or an existing test whose assertions cannot catch the regression it guards (a weak or missing assertion, a non-discriminating fixture) — anchor the finding at the production line the test should pin, never at the test file itself. When reporting a test-quality defect — a flaw in how the test is built that holds whatever it catches: a test that is refactor-coupled or polluting shared state — anchor that finding at the test line. A finding that fits both readings is a coverage gap and anchors at the production line, so both agents of a reproduction pair report the same `path` and `categorise-reproduction` can pair them. This rule goes in the dispatch prompt alongside the scope and the `Path:Line` instruction, outside the byte-identical Calibration/Output-template block below.
>
> **Scratch path (per dispatch).** Alongside the scope and `Path:Line` instructions above, give each dispatched lens agent a `SCRATCH: {ctx-dir}/agent-scratch/{agent-id}` line — `{agent-id}` a short per-dispatch identifier (e.g. `3b-a`, `3b-b` for lens 3b's reproduction pair) so sibling agents in the same fan-out never collide — and cite the Scratch rule — with the bundle composed, `{run}/context/lens-child.md`'s, `{run}` filled in literally, read on demand, never piecewise (if that bundle is absent, read `_shared/subagent-output-contract.md` directly); standalone, `_shared/subagent-output-contract.md`'s, read directly: any probe script or fixture the agent creates to verify its own work goes there, never in the repository tree, and is deleted before the status word. Tell the agent: never delete a parent, the session scratchpad or temp root, or any path outside that exact SCRATCH: path. A probe that needs a git repository creates it in the directory `git-fixture-` plus the last component of your SCRATCH: path, directly under the session scratchpad directory (`_shared/session-tmp-root.md`), instead of under `{ctx-dir}/agent-scratch/`, because `git init` at the run-dir path is refused from a worktree session; that one directory is the sole exception to the never-delete sentence above, and you delete exactly it, and nothing above it, before your status word. **Under `worktree-always` (or any `EnterWorktree`-isolated dispatch), `{ctx-dir}` resolves outside the agent's own worktree — instruct the agent inline to create and delete that file via Bash, one plain command per call — `mkdir -p` as its own call, the file written by one plain `printf` redirect or `node -e` call, `rm` as its own call; never a heredoc or an `&&` chain, a convention that avoids every shape the worktree guard refuses (`_shared/scratch-worktree.md` §7), nor a `;` sequence, and no shell variable carried between calls: every call spells out the scratch path as a literal absolute path (never a path held in a shell variable) — and never `Write`/`Edit`**, which the harness's worktree-pinning guard refuses outright for a path outside the agent's worktree (`_shared/subagent-output-contract.md`'s Scratch rule, #2245/#2595). This applies `_shared/subagent-dispatch-core.md`'s **One plain command per Bash call** rule (refused shapes: `_shared/scratch-worktree.md` §7); when `{ctx-dir}` is inside the agent's own worktree, `Write` works too.
>
> **Lens 3f scratch checkout.** Paste the review-dispatch bundle's **Discrimination checks in a scratch checkout** steps into lens 3f's prompt with `{plugin-root}`, `{worktree}`, `{base-sha}` (`git merge-base {base} HEAD`, resolved to a SHA when the bundle is built; HEAD when the scope is uncommitted work) and `{reviewed-sha}` (HEAD when the bundle is built) filled in literally; `{id}` is the agent's own token, lens plus pair member. When the review scope resolved from uncommitted work (`_shared/scope-resolution.md` rung 1), the checkout's `worktree add … HEAD` would lack the edits under review: tell 3f to skip steps 2–3 and take the No-git fallback outright, and Read picks up the working-tree files.
>
> **Code state comes from the live file, never from a plan's code listing.** Tell each dispatched agent explicitly: a plan or spec document's code blocks show code to add, not code that exists, so never infer that a function, export, or parameter is missing (or present) from one — before reporting any claim about current code, `Read` or `grep -n` the actual target file in the tree under review. On #3249's review, one agent of lens 3a's pair returned `BLOCKED`, naming functions and exports as missing at line numbers taken from the record's own materialized plan; every one already existed in the live files. This rule goes in the dispatch prompt alongside the scope and the `Path:Line` instruction, outside the byte-identical Calibration/Output-template block below.
>
> Do **not** `Read` the changed files into this thread to "front-load" them. `Read` places their full content in main-thread context, and each dispatched agent still reads its own copy regardless — so the front-load saves no I/O and costs the entire diff plus every touched file, the exact cost Step 2 exists to avoid. An agent needing more than the bundle (imports, schemas, callers) reads those itself, in its own context window.

> **Worker dispatch (opt-in, #6003).** When the `review-lens-dispatch` key, resolved once as the next paragraph says, prints `worker`, read `step3-worker-dispatch.md` in this skill's directory and run lenses 3a–3e and 3g as headless `lens-reviewer` workers through `review-lens-workers.js` as it says. Read that file only when the key resolves `worker`.
>
> **Workflow dispatch (opt-in, #5599).** Resolve `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values review-lens-dispatch` once (add `--run "$PIPELINE_RUN_DIR"` when a run directory exists). When it prints `workflow`, read `step3-workflow-dispatch.md` in this skill's directory and dispatch the agent lenses through the workflow `claude-tweaks:review-lens-fanout` as it says. Read that file only when the key resolves `workflow`; when it prints neither `workflow` nor `worker`, this file's Task dispatch applies unchanged.
>
> **Parallel execution (conditional):** At `medium` and above, when the diff spans 10+ files, dispatch each applicable lens (3a-3g) as a **reproduction pair** — 2 identical agents per lens (up to 14 Task agents total: 7 reproduction lenses × 2, at `high`+ where 3g is in scope — fewer at `medium`, where 3g is not yet in scope). When the diff is smaller, run each lens as a 2-agent reproduction pair sequentially in the main thread. At `low`, dispatch single agents per `step3-tier-variants.md`'s Low-tier single-read rule instead. Lenses 3g-cov, 3h, and 3i are not dispatched as reproduction pairs — they run as single agents (3h) or main-thread procedures (3g-cov, 3i). Dispatch shape: single-assistant-message rule (the composed review-dispatch bundle's, or standalone `_shared/subagent-dispatch-core.md`'s, fan-out section) applies.
>
> **Dispatch record (#5998).** With a run directory, record every agent lens's dispatch (pairs, low-tier single agents and 3h) once its verdict or failure is known, on this Task path and the workflow path alike: read `step3-lens-dispatch-record.md` in this skill's directory for the call and its field values.
>
> **Reproduction dispatch (Mode 1 — per lens):** For each lens, dispatch 2 agents in one batch with **byte-identical prompts** (same scope, same Template-A contract, same model profile). Independent runs — no agent sees the other's output. After both return, resolve the pair's paths with one plain call — `node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" A=review-{ctx-id}-lens-{LENS}-agentA.json B=review-{ctx-id}-lens-{LENS}-agentB.json H=review-{ctx-id}-lens-{LENS}-hold.json J=review-{ctx-id}-lens-{LENS}-judgment.json` — `Write` each agent's `findings` array to its printed path with the `Write` tool, and call with the literal printed paths as `{path-A}` and `{path-B}` (no shell variable survives across calls):
> ```bash
> node "${CLAUDE_PLUGIN_ROOT}/bin/review-coordination.js" categorise-reproduction "{path-A}" "{path-B}" --lens "{lens}" --run "$PIPELINE_RUN_DIR" --only confirmed
> ```
> It writes the `confirmed` findings' lines under `## /review` and prints `{confirmed, unconfirmed, entries, unlocated, logged}`; never type a pair line. When `unconfirmed` is empty no second call is needed. Otherwise run the absence-claim ground-truth check (below), wait at `medium` (below), then make the same call with `--only unconfirmed`, adding `--hold "{path-H}"` when the check refuted or corroboration promoted a finding: a JSON array of those whole `unconfirmed` entries from the first call's output, written with `Write` to the printed `H` path. On `logged: false` (this call or `log-reproduction-judgment`) nothing was written: repeat the call once, then `Write` the printed `entries` to a file and run `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --entries "{file}"` (each entry carries `section: "/review"`). A review resumed in a new session first reads `## /review` and skips a call whose lines are already there. Standalone (no run directory), drop `--lens`, `--run`, `--only` and `--hold`, and skip `log-reproduction-judgment`; nothing is logged.
>
> A dispatched lens agent that fails mid-flight is a different case from one that completes — see the composed review-dispatch bundle's (or, standalone, `_shared/subagent-dispatch-core.md`'s) "Failed-agent retrieval" section for how to read its result cheaply, without blocking on the full envelope.
>
> **Partner death or unavailable lens agent.** When one agent in a reproduction pair terminates early on a session limit, or a lens agent is unavailable or timed out (the Foreground note above), read `step3-tier-variants.md`'s partner-died paragraph in this skill's directory: its one retry, the single-read degrade, its log lines, and the coverage caveat. A pair whose two agents both return never reads it. A lens agent that replies `BLOCKED` or `NEEDS_CONTEXT` with a non-absence reason (an absence claim takes the ground-truth check below first) is re-prompted once via `SendMessage` with what the reason names as missing, when the dispatcher can supply it; a dispatched reviewer skips the re-prompt. When it cannot, or the re-prompt still ends `BLOCKED`/`NEEDS_CONTEXT`, the lens gets the same single-read coverage as a dead partner: findings `unconfirmed`, the paragraph's `STAGED` line with reason `blocked: {reason}` or `needs-context: {reason}`, and its coverage caveat in the Step 7 summary and PR verdict comment, naming the lens and the agent's stated reason, truncated.
>
> - Findings both agents report are `confirmed` (Mode 1's pairing rule, applied in code). A severity-straddled pair keeps the lower severity and carries `severityContested: true` — surface that flag in the routing entry.
> - Findings present in only one agent's output are `unconfirmed` and go to Step 3.7 (`step3-tiebreak.md`). At `medium`, make the `--only unconfirmed` call (the `not reproduced` and share-a-location lines) only after `step3-cross-lens-corroboration.md`'s pass has run.
> - **An unpaired absence claim gets a ground-truth check before it is staged.** When the side of a disagreement the other agent did not reproduce — a finding, or a `BLOCKED`/`NEEDS_CONTEXT` reply's stated reason — asserts that code is absent (a named function, export, parameter, or file does not exist at a named `path:line` or symbol), the reviewing agent runs one `grep -n` or `Read` for that name against the live target file, never the plan, spec, or bundle, before any STAGED write for it (the `--only unconfirmed` call), in every mode. This check only refutes; elevating is Step 3.7's tiebreak's job. Found — the named construct itself, in the claimed form (defined, exported, or taking that parameter), not a bare token match elsewhere → the claim is refuted: put the finding's entry in the hold file (a `BLOCKED`/`NEEDS_CONTEXT` reason has none), `Write` `{kind: "absence-refuted", path, symbol, command, foundAt: {path, line}}` to the printed `J` path (`{path-J}`), and run `node "${CLAUDE_PLUGIN_ROOT}/bin/review-coordination.js" log-reproduction-judgment "{path-J}" --lens "{lens}" --run "$PIPELINE_RUN_DIR"`. Not found, or an ambiguous hit → it stays `unconfirmed`. Any other disagreement keeps the `unconfirmed` default. At `medium`, run the check before the cross-lens pass, so a refuted claim never reaches it.
> - **Lens 3f vacuity findings need execution evidence, whatever the pair agreed.** After `categorise-reproduction --only confirmed`, check every `confirmed` lens 3f finding whose substance is "this test cannot fail" or "these cases are vacuous / pass trivially". When neither agent's Evidence field shows execution evidence (an observed run with its output, or a mutation that left the test green — lens 3f's Vacuity-evidence diagnostic), downgrade it to `unconfirmed`: pair agreement is no evidence here, since both agents can share one misread. Log it with `log-reproduction-judgment` as above, `--lens "3f"`, from `{kind: "vacuity-downgraded", path, line}`. Reading source alone never lifts this downgrade: the only way back to `confirmed` is the reviewing agent running the case itself and logging that run from `{kind: "vacuity-reconfirmed", path, line, command, output}`. The verb does not check the run happened: log only one you executed.
> - Findings at the same location (path exact, line ±2) but different substance stay `unconfirmed` (#1980), each carrying `nearLocation: { source, path, line }` naming the other side; a routing-table row for such an entry gains one extra clause: "same location as {source} finding at {path}:{line}, different substance".
>
> **Model profile (per lens):** 3a (Convention) and 3f (Test Quality) → [Use: Fast] — mechanical convention checks on isolated files. 3b-3e (Security, Errors, Performance, Architecture) and 3g (Ownability) → [Use: Standard] — multi-file analysis and cross-cutting findings. 3h (UX Analysis) → [Use: Capable] — judgment-heavy synthesis. Resolve each via `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-profile.js" {profile}` (contract § Model Selection).
>
> **Output template (each agent must follow exactly):** The Calibration block + OUTPUT FORMAT must be reproduced byte-identical in each dispatched agent's prompt — do NOT paraphrase. The canonical dispatch template is the "Per-lens Calibration + Output template" section below; inline it verbatim into every `Task()` call.

## Per-lens Calibration + Output template (dispatch contract)

The CALIBRATION filter and severity scale below are the canonical copy from `_shared/criteria-review-quality.md`, reproduced here because dispatched agents cannot read sibling files. Keep them byte-identical to the fragment.

The Calibration and Output template MUST be reproduced byte-identical in every dispatched per-lens reviewer agent's prompt. Do NOT adapt, summarize, or paraphrase — the cross-lens reproduction logic in Step 3.5 depends on every agent applying the same filter.

```markdown
CALIBRATION (required):
Only flag issues where:
- the user will hit a bug, broken state, or unsafe behavior
- the code will fail under realistic load, edge cases, or future maintenance
- a project convention is violated in a way that compounds (not isolated stylistic choices)

Do NOT flag:
- alternate naming you'd prefer ("`fetchUser` would read better as `getUser`")
- formatting, whitespace, or import ordering quibbles
- "could be DRYer" without a concrete second caller that proves the duplication is real
- hypothetical edge cases the spec didn't require ("what if the input is a 4GB string?")
- missing comments on self-explanatory code

When in doubt: would a calibrated senior engineer block a PR on this finding alone? If no, drop it.

OUTPUT FORMAT (required):
Return ONLY a markdown table, no preamble:

| Severity | Path:Line | Finding | Evidence |
|---|---|---|---|
| critical | src/auth.ts:42 | Missing token expiry check | uses `<` not `<=` |
| medium | src/api.ts:180 | Unhandled rejection | line 184: `await fetch(...)` no try/catch |

Severity scale: critical / high / medium / low / info
If no findings: return literal text "No findings."
Return at most 15 rows, highest severity first; if more were found, append a final row reading "+N more" with the count in place of N — never omit this row when findings exceed the cap.
Do not add narration, headers, or summaries before or after the table.

After the table, on its own trailing line — the last non-empty line of your reply — write exactly one of: DONE / DONE_WITH_CONCERNS / NEEDS_CONTEXT / BLOCKED, as `STATUS: {WORD}`.
WRONG: putting the status word first, before the table.
WRONG: adding narration or a summary after the status line — it must be the reply's final line.
Self-check before sending: is the very last non-empty line of your reply literally `STATUS: {WORD}`? If you were about to add a closing remark after it, delete it.
```

Each agent's reply ends with a trailing `STATUS: {WORD}` line — one of `DONE / DONE_WITH_CONCERNS / NEEDS_CONTEXT / BLOCKED` — as its last non-empty line, after the table. The dispatcher merges findings into the Step 3 Routing table (`step3-routing.md`) — Severity maps directly, Path:Line maps to the Affected column, Finding maps to the Finding column, and the dispatcher fills the Category column from the lens that produced it. Re-prompt once on format violation — check the status word's **position**, not merely its presence: a reply whose last non-empty line is not exactly `STATUS: {WORD}` (e.g. narration or a re-stated finding follows the status word) is a violation even though the literal token appears somewhere in the reply. Verify the reply's last non-empty line is exactly the canonical `STATUS: {WORD}` form before accepting it as compliant (#606's wrap-up: a lens agent's narration-then-DONE reply was initially accepted on token presence alone, caught only by the Friction lens's `contract-violation` event).

**Pass diff scope, not diff text.** When composing each prompt, give the agent the shared context bundle's path (built above) plus the base/branch refs (or the own-work file set when Step 2's Merge-Provenance Check found merge commits). Do not paste diff content into the prompt: Step 2 deliberately keeps only `--stat`/`--name-only` in the main thread, and inlining the diff into N lens prompts would pull the full diff back into main-thread context to compose them.

## Post-fan-out untracked-file sweep

Run once per review, comparing against the pre-dispatch listing captured above (`{ctx-dir}/pre-dispatch-status.txt`) — never once per lens or per agent; Step 3.7 re-runs it once for its own waves (`step3-tiebreak.md`). At **`low`/`medium`** tier, this file's own Step 3 reproduction/single-read dispatch is the only fan-out this review runs (`step3-debate-and-refutation.md` never loads at these tiers) — run the sweep now, before returning to Step 3 Routing (at `medium`, after the cross-lens corroboration pass). At **`high` and above**, skip running it here **only if `step3-debate-and-refutation.md` was actually loaded and read this run** — its own closing section runs the sweep once, after Step 3.5/3.6, using this same pre-dispatch listing. If, for any reason, that file was not loaded this run despite the tier resolving `high`+, run the sweep here instead rather than skipping it silently.

Procedure: `git status --porcelain --untracked-files=all`, diffed against the captured pre-dispatch listing. Any new untracked path outside `{ctx-dir}` is:
- reported by name in the review summary's `Fan-out leftovers` section (`review-summary-template.md`), rendered in the compact form too,
- logged to `decisions.md`: `STAGED {HH:MM:SS} — Review fan-out left {n} untracked file(s): {paths}. Not deleted. Reversibility: n/a.`,
- excluded from evidence a reviewer trusts — a finding whose only supporting evidence is one of these paths is downgraded to `unconfirmed`, with that reason noted in its entry.

Never delete anything here — report only. A path under `{ctx-dir}` is a sibling agent's or the skill's own scratch output, not a leftover, and is excluded from the diff. A reviewer cannot distinguish its own dispatched agents' leftovers from a concurrent implementer's in-flight untracked work in the same worktree, so the controller — not this sweep — decides what happens to a reported file.

**Leftover-listener check.** When `listenersPath` was non-null (this review's `build` call wrote `{ctx-dir}/pre-dispatch-listeners.txt`; a file left in a reused `{ctx-dir}` by an earlier build does not count), re-run `lsof +c 0 -nP -iTCP -sTCP:LISTEN` (same full-COMMAND-name form as the pre-dispatch snapshot; an empty, exit-1 result means no listeners, not a failure) and compare the two listings by command name and port (the `COMMAND` column and the port in `NAME`), never by PID or whole line, so a process that merely re-bound with a new PID is not counted as new. De-duplicate command:port pairs before counting `{n}` — a process listening on both IPv4 and IPv6 for the same port produces two rows that collapse to one pair. Any command:port pair absent from the pre-dispatch snapshot is a new listener that a lens agent may have left running (a dev server, mock server, or test runner, none of which leaves an untracked file for the diff above to see). It is:
- reported by command name and port in the review summary's `Fan-out leftovers` section,
- logged to `decisions.md`: `STAGED {HH:MM:SS} — Review fan-out left {n} new listener(s): {command:port list}. Not killed. Reversibility: n/a.`

Never kill anything here. The check is report-only, like the untracked-file diff. It cannot attribute ownership, because another session may have started a listener during the fan-out, so a reported listener is never proof that a lens agent misbehaved. The controller decides what happens to it.

**Agent-scratch cleanup check.** The `{ctx-dir}` exclusion above covers the skill's own scratch files (the pre/post-fan-out status snapshots) — it does not exempt `{ctx-dir}/agent-scratch/**` from scrutiny, because the Scratch rule's "delete what it created before its status word" is a self-reported promise (`_shared/subagent-output-contract.md`) with no verification elsewhere. As part of this same sweep, run `find {ctx-dir}/agent-scratch -type f 2>/dev/null`: any file still present means a dispatched agent did not honor that promise. Report it exactly like an untracked leftover above — named in the `Fan-out leftovers` section, logged to `decisions.md`, and excluded as sole evidence for a `confirmed` finding — the only difference is the path lives under `agent-scratch/` instead of outside `{ctx-dir}`.

## Lens definitions (3a-3g)

### 3a: Convention Compliance

- Does the code follow naming conventions documented in CLAUDE.md?
- Are project patterns followed (error handling, validation, logging)?
- Are shared utilities used instead of reinventing (check existing packages)?
- Are imports from the right packages (not duplicating types inline)?
- Does the code follow patterns documented in `.claude/skills/*.md`? Append a `review/skill` ledger entry when the code **diverges** from a skill (flag it in the findings table too — the code may be correct and the skill stale), **extends** a documented pattern with a new wrinkle worth capturing (enrichment), or establishes a reusable pattern in a domain **no skill covers** (tag the entry `[skill: NEW - {name}]` — hyphen, not em-dash, for tooling friendliness). Keep it to a one-line entry — `/claude-tweaks:wrap-up`'s Skills curation row does the deep analysis.
- **Duplicate-version files instead of in-place edits.** Does the diff introduce a new file or function with a version-suffix name pattern (`v2`, `-new`, `-copy`, `_updated`, or equivalent) sitting alongside an unremoved original the diff neither deleted nor fully migrated away from? A duplicate left beside a live original is dead code, and later edits lose track of which version is live (#2669). False-positive guard: do not flag a legitimate, deliberately versioned external-facing artifact (e.g. an API route intentionally versioned as `/v2/` for external consumers) — this targets abandoned/duplicated internal code, not a deliberate external contract.

### 3b: Security

- Input validation at system boundaries?
- No raw SQL or command injection risks?
- Authentication/authorization checks present where needed?
- No secrets or sensitive data in code?
- OWASP top 10 considerations?
- Does every path-based allow/exemption decision resolve the real path (leaf symlink followed, `..` normalized) before deciding, and fail closed when the path is unprovable? (#1678, `[IL-150]` — a raw-path exemption let a symlink bypass a worktree protection; see `docs/donts.md`'s matching rule.)
- For any path/URI/hostname/identity-keyed guard decision, has it actually been probed against the adversarial-input checklist `specify/red-team.md`'s path/URI/hostname/identity-guard detection step requires at shaping time (dot segments pre/post normalization, mount/scheme variants, uppercase schemes, percent-encoding, trailing slashes, substring-in-wrong-component) — cited from there rather than restated here so the shaping gate and this lens never drift into two separately-maintained lists? (#2777)
- In skill prose, does text the plugin did not write (a human's free-text answer, a PR/issue body or comment, a record field, a branch name) reach a shell command line or a rendered paste command by interpolation, instead of a `Write`-produced file (stdin or a path argument) or an argv array element passed with no shell, or a paste command rendered only when every part matches its composer's exact grammar? Flag untrusted text interpolated into a shell or paste command as a security finding. (#4465, #4423 — both caught only by this lens; rule: `docs/skill-authoring.md`'s "Untrusted text into a shell or paste command".)

### 3c: Error Handling

- Appropriate error types used (project's error class, not raw Error)?
- Edge cases handled (null, empty, malformed input)?
- Errors logged with sufficient context for debugging?
- User-facing errors safe (no internal details leaked)?
- No `fs.existsSync(...)`-then-`fs.readFileSync(...)` TOCTOU races — read directly and catch, treating a read failure the same as "absent," rather than checking existence first? (Recurred independently 4 times, most recently #1269, `[IL-146]` — see `docs/donts.md`'s matching rule for the write-time version of this callout.)
- Before staging a fix for an asymmetry between two similarly-shaped validators/gates (one handles a case the other doesn't), has the spec's own issue body (Non-Goals/Gotchas/Acceptance Criteria) been checked for an explicit statement that the asymmetry is deliberate? (#2580's hindsight: this lens flagged 3 findings from code-shape comparison alone — all 3 had already been addressed deliberately in the issue's own Gotchas paragraph — costing a full stage/verify/revert cycle before the mismatch traced back to the primary spec text.)
- For a prose guard that must fail closed (hold, never pass), does an `every`/`all` quantifier in its rule still hold over an empty set, and is a failed read a hold rather than a pass? (#3965: #3877's guard was vacuously true on an empty set. `specify/red-team.md`'s fail-closed guard detection asks the same at shaping time.)

### 3d: Performance

- No N+1 query patterns?
- Appropriate use of caching where applicable?
- No unnecessary re-renders (React)?
- Database queries have proper indexes?
- Pagination used for unbounded lists?
- **Polling instead of realtime push.** Does the diff introduce a fixed-interval polling loop (`setInterval`/recursive `setTimeout`, or an equivalent polling construct) against a data source that already exposes, or could reasonably expose, a realtime push/subscription mechanism (e.g. a Supabase/Convex subscription, a websocket, SSE)? Polling looks fine in testing but drains battery and degrades frame rate under real use (#2669). False-positive guard: do not flag polling against a data source with no realtime alternative available (e.g. a third-party REST API with no push option) — polling is the correct choice there.
- **Oversized or legacy-format images.** Does the diff add an image in a legacy format (e.g. BMP, uncompressed TIFF) or an oversized bitmap where a modern, smaller format (WebP/AVIF) or a vector format would serve — without any accompanying compression/conversion step? (#2692)
- **Unused loaded resources.** Does the diff add a script, stylesheet, or font load (a `<script>`/`<link>` tag, an import, a CDN reference) that nothing in the diff actually references or uses? (#2692)

### 3e: Architecture

- Right level of abstraction (not over/under-engineered)?
- Proper separation of concerns?
- Dependencies flow in the right direction?
- No circular dependencies introduced?
- Changes consistent with existing architecture?
- **Shallow modules?** Does any new module have an interface nearly as complex as its implementation (a pass-through wrapper, a module whose interface mirrors its single dependency)? Flag at most the 1-2 most leverage-worthy at medium severity — and when shallow abstractions or wrong boundaries are the theme, recommend `/claude-tweaks:deepen` for a dedicated depth pass rather than trying to resolve module-level restructuring inline here. (module-level depth criteria: with the bundle composed, `{run}/context/lens-depth.md`, `{run}` filled in literally, read on demand, never piecewise (if that bundle is absent, read `_shared/criteria-architecture-depth.md` directly); standalone, `_shared/criteria-architecture-depth.md`, read directly)

### 3f: Test Quality

- Tests verify behavior through the public interface, not implementation details? (No asserting on private methods, spying on internal collaborators, or checking intermediate data shapes that exist only because of the current implementation.)
- **Refactor-coupling diagnostic:** would this test break if you renamed an internal function or restructured the implementation *without changing behavior*? If yes, it's testing implementation, not behavior — flag it. The point of a test is to survive refactors and fail only when behavior breaks.
- **Discrimination diagnostic (new regression tests):** would this test still pass with the fix it was written for reverted? A fixture whose size or count incidentally clears an *unrelated* pre-existing threshold (a hub-path count, a batch-size cutoff) passes either way and proves nothing about the new rule — flag it, and require the fixture to neutralize that unrelated threshold (e.g. an options override) so only the rule under test decides the outcome. A green suite is not evidence here; the revert is. Judge it by reading the fixture against the threshold; under the Read-only Reviewer Discipline a lens agent never reverts and runs the suite to prove it. (#1420: 3 of 4 new `groupByFileOverlap` regression tests were green but non-discriminating until each pinned `{ hubPathMinCount: Infinity }`.)
- **Vacuity-evidence diagnostic (claims that a test cannot fail):** a finding whose substance is "this test cannot fail", "these cases are vacuous", or "this passes trivially" makes the opposite claim to the Discrimination diagnostic above, and needs the same kind of proof. Its Evidence field must show execution: the case run with its actual observed output (the command and what it printed), or the code under test mutated and the test shown staying green (the mutation and the passing run). Make any such mutation in a throwaway copy built per the review-dispatch bundle's **Discrimination checks in a scratch checkout** section, never in the shared tree other lens agents are reading. When that copy cannot be created, the finding has no evidence: never mutate the shared tree as a substitute. A comment, a docstring, a fixture name, or a reading of the code is not evidence for this claim, and neither is "I ran it and it was empty" with no output shown, nor a run that errored or crashed before producing output. A vacuity finding without that evidence is downgraded after reproduction (the Reproduction dispatch section's lens 3f bullet). (#3124: a pair took a wrong fixture docstring at face value, and the auto-applied fix deleted five valid parametrized cases.)
- **Test names read as specifications?** A good name states a capability ("user can checkout with a valid cart"), not an implementation path ("returns 200 when cart items quantity > 0 and user authed"). Flag names that describe internals.
- Edge cases and error paths tested?
- **Coverage findings anchor at the code under test:** When a finding is a coverage gap (missing test, missing case, or an existing test whose assertions cannot catch the regression it guards: a weak or missing assertion, a non-discriminating fixture), anchor it at the production line under test — a finding that fits both readings is a coverage gap; when it's a test-quality defect that holds whatever the test catches (refactor-coupled, or polluting shared state), anchor at the test line.
- Test data is realistic and follows schemas?
- No test pollution (shared mutable state)?
- Mocks are minimal and at the right level? (Mocking internal collaborators is a smell — prefer real objects or interface-level stand-ins.)

### 3g: Ownability

Scope: comprehension/ownership risk only — distinct from Convention Compliance (3a, which checks pattern/style adherence) and Architecture (3e, which checks structural soundness/abstraction level). Reads the diff alongside the record's own Deliverables/Technical Approach/Gotchas for stated rationale, not just the code in isolation.

- Does any non-obvious control flow, branching, or mechanism lack an explaining comment or a cross-reference to the spec/record section that motivates it?
- Does the record's own Deliverables/Technical Approach/Gotchas give no stated reason for the specific mechanism chosen here — the diff works, but no artifact (comment, commit message, or spec text) explains *why this shape* was picked over a simpler one?
- Is there a dense, multi-concern function or block with no narrative at all — the kind of code an on-call engineer paged at 3am would have to reverse-engineer from scratch, with no PR description or spec text to lean on?
- A finding here must name the specific missing artifact (no comment at `path:line`, no spec cross-reference, no commit rationale) — "this is hard to read" alone is not a finding; which explanation is absent, and where a reader would expect to find it, is.
