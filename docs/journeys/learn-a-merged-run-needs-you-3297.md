---
files:
  - plugin/bin/hooks.js
  - plugin/bin/lib/reconcile/archive-merged.js
  - plugin/bin/lib/reconcile/escalate-residue.js
  - plugin/skills/_shared/pr-first-merge-post-merge.md
  - plugin/skills/dispatch/settle-and-merge.md
  - plugin/skills/wrap-up/auto-merge-short-circuit.md
  - plugin/skills/wrap-up/cleanup-procedures-execution.md
---

# Learn That a Merged Run Still Needs You

**Persona:** A claude-tweaks maintainer who granted `auto:merge`, let a fast-lane `pr-first` run merge itself unattended, and next morning reads the closing report and `decisions.md` to decide whether anything is left to do. This is the #3130 shape: the PR merged, no review console was ever rendered, and `staged/reflect-1.md` and `staged/wrap-up-skill-1.md` sat unapproved.
**Goal:** Tell from the run's own report whether cleanup will finish by itself or whether staged proposals are waiting on a human, without opening `.claude-tweaks/pipelines/` by hand.
**Entry point:** `_shared/pr-first-merge-post-merge.md` Step 4.2's `node bin/hooks.js reconcile --checks mirror,release,archive,ledger-residue`, run right after the fast-lane auto-merge short-circuit merges the PR.
**Success state:** A run whose `staged/` still holds pending items is reported as `merged` with a "needs human action" note, never as cleanup that converges at the next trigger point. Reconcile keeps the run dir in place, and a run left untouched eventually surfaces in the consolidated `structurally-stuck` record. Wrap-up's own `archive-run` refuses to archive a run with pending items whose console an auto-merge replaced too, whether the wrap-up short-circuit or the dispatch bundle Auto-merge gate did it, naming each pending path.

## Steps

### 1. Reconcile names why it kept the run
- **Action:** `archiveMerged` finds the run's PR MERGED, no `console.json`, and a non-dotfile under `staged/` or any `spec-{N}/staged/`. It skips with `console-never-rendered-staged-pending`, never plain `console-never-rendered` (which now means only that staged state was not known). The summary line reads `skipped: 1 run dir (console-never-rendered-staged-pending 1)`.
- **Should feel:** Specific. The reason says what is waiting (staged items) and why nothing else will clear it (no console was rendered).
- **Should understand:** An empty or absent `staged/` still archives on #3249's fast path, unless the run still holds a can't-tell review finding with no `filed as #N` line in `decisions.md` (since #4679, no `digested` line either, for a `drop`-recommended finding the materiality digest took). Since #4171 that run skips with `cant-tell-unfiled` instead, carrying the unfiled ids and a remedy hint. An unreadable `staged` entry counts as pending, failing toward keeping the run.
- **Red flags:** A pending-staged MERGED run reported as plain `console-never-rendered`, or archived at all.

### 2. Step 4.2 decides about this run from the run itself
- **Action:** The merging agent first resolves where its run lives now: if `$PIPELINE_RUN_DIR` is gone and `.claude-tweaks/pipelines/archive/{run-id}/` exists, reconcile archived it, so its own check is clean and every later `decisions.md` line goes to that archive path (#3866). Otherwise it checks its own `$PIPELINE_RUN_DIR`: `console.json` absent and a non-dotfile under `staged/` or `spec-*/staged/`, where an unreadable `staged/` counts as pending to match reconcile's fail-closed read. If so, it logs `AUTO {time} — pr-first-merge Step 4.2: this run is console-never-rendered-staged-pending — needs human action …` and carries "needs human action" into the closing report. If its own check is clean but the summary still names the reason, it logs and reports "{N} other run dir(s) need human action" to the resolved path without claiming it for itself.
- **Should feel:** Trustworthy. The report talks about this run only when this run is the stuck one, and an old stuck run elsewhere in the repo never gets pinned on today's merge.
- **Should understand:** The outcome is still `merged`; the note is extra. A transient gh/network failure is still logged as "left for the next trigger point", because that case does converge. An archived run's note lives in `archive/{run-id}/decisions.md`; `log-decision.js` refuses (exit 3) the moved path.
- **Red flags:** "left for the next trigger point" printed for a run with pending staged items; "needs human action" attributed to this run when its own `staged/` is empty; a `.claude-tweaks/pipelines/{run-id}/` that reappears after the merge holding only a `decisions.md`.

### 3. A forgotten run escalates where a human looks
- **Action:** `console-never-rendered-staged-pending` is in `STRUCTURALLY_STUCK_REASONS`. Once the run dir sits untouched past the 7-day `STRUCTURALLY_STUCK_TTL_MS` and stays stuck for `RESIDUE_ESCALATE_THRESHOLD` consecutive passes, `trackStuckSkip` adds its path to the consolidated `structurally-stuck` record. That record names the remedy: apply or delete the files under `staged/` (and any `spec-*/staged/`), or write a resolved `console.json`, and the next reconcile archives the dir and drops it from the record. The remedy is written when the record is filed or reopened; a record that is already open is edited only inside its stuck-paths block, so a body a maintainer has shaped keeps their text (#2724).
- **Should feel:** Bounded. A run you forgot about can't sit unnoticed forever, and a run merged an hour ago doesn't page anyone.
- **Should understand:** A closed run escalates the same way: since #3668 the clean-status sweep tracks this reason too, but only for a run whose `decisions.md` carries an auto-merge path's own line and no `Review Console: terminal decision`. That line is the short-circuit's (`Fast-lane`/`Manifesto-authorized auto-merge: issue #N, assess-agent-autonomy verdict auto-merge`) or, since #3740, the dispatch bundle Auto-merge gate's (`Auto-merge gate: #N assess-agent-autonomy verdict auto-merge.` per member, or the local-merge `Auto-merge: group [...], assess-agent-autonomy verdict auto-merge for every member`). The gate's `verdict needs-human` line never counts, because a Review Console renders after it. A closed run that kept `staged/` after an in-terminal console stays untracked. The fast-lane short-circuit deliberately writes no `console.json`, because a PushNotification FYI is not an approval (`auto-merge-short-circuit.md`'s "Why no console.json" note).
- **Red flags:** A freshly merged, still-live run counted toward `structurally-stuck`; a newly filed or reopened stuck-record body with no remedy for this reason.

### 4. Wrap-up cleanup refuses to archive the pending proposals away
- **Action:** Wrap-up's cleanup (Section B) runs `close-run` then `node bin/hooks.js archive-run --run "$RUN_DIR"`. The verb finds no `console.json`, an auto-merge path's own line in `decisions.md` (the short-circuit's, or the dispatch bundle gate's), and pending items, and prints `claude-tweaks: archival refused — console-never-rendered-staged-pending (an auto-merge path — the wrap-up short-circuit or the dispatch bundle Auto-merge gate — rendered no console; pending: staged/reflect-1.md, staged/wrap-up-skill-1.md) — apply or delete …`. The run dir stays in `pipelines/`, and the agent carries the refusal into the closing report as needs-human-action rather than retrying.
- **Should feel:** Protective. The proposals the merge never showed you are named by path, not moved into `archive/` where nobody looks.
- **Should understand:** Only runs whose console an auto-merge path replaced are refused: the wrap-up short-circuit, or the dispatch bundle Auto-merge gate. A bundle in which one member's verdict passed and another's was needs-human still reads as replaced until its console writes `Review Console: terminal decision`, so the check errs toward keeping the run. A terminal run that kept `staged/` files after an in-terminal console, a fleet-approved close proposal, or a `tidy --approve` run still archives as before. A `.DS_Store`-only `staged/` counts as nothing pending. Since #4171 the same runs carry a second refusal, checked right after this one: with nothing pending, a run that holds a can't-tell finding with no `filed as #N` or `digested` line prints `archival refused — cant-tell-unfiled (…)`, naming each id and a paste-ready `console-filings.js` command with the real run dir (`keep-cant-tell-findings-through-a-console-less-auto-merge-4171.md`). That exclusivity covers these two refusals only: since #3945 `archive-run` also refuses any terminal run, short-circuit or not, whose `review-findings.json` lists a finding with no tiebreak verdict line (`tiebreak-coverage-missing`) or is present but malformed (`tiebreak-artifact-invalid`). Such a refusal is not this step's "ordinary resolved run refused" red flag (`clear-an-archive-refusal-for-an-untiebroken-finding-3945.md`).
- **Red flags:** A short-circuit or bundle-gate run with pending items archived (the #3130 shape); an ordinary resolved run refused; a refusal that names no paths.

## Origin
- Created during build of #3297 (post-merge reconcile reports a console-never-rendered run with pending staged items as converging later)
- Steps 1-3 built in this session
- Updated during build of #3668: step 3's closed-run escalation, step 4 (archive-run refusal) added
- Updated during build of #3866: step 2 routes post-reconcile log lines to the archived run path, so the run dir no longer reappears
- Updated during build of #3740: steps 3-4 also cover the dispatch bundle Auto-merge gate's console-less merge; the refusal text names both auto-merge paths
- Updated during wrap-up of #4171: steps 1 and 4 name the `cant-tell-unfiled` skip and refusal, which hold back an auto-merge run with nothing staged while a can't-tell finding is unfiled
- Updated during wrap-up of #4679: steps 1 and 4 accept a logged `digested` line as settling a can't-tell finding, as a `filed as #N` line does
- Related journeys: `keep-a-live-run-whose-reused-branch-backed-a-merged-pr-3416.md` (the same archive path's staged-items check), `recover-a-run-stranded-by-a-stale-pr-number-3543.md` (the other escalated skip reason), `trust-a-singleton-auto-merge-to-refuse-without-a-verdict-2941.md` (the fast-lane merge that leads here)
