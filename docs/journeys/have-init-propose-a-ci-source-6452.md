---
files:
  - plugin/bin/init-verify-scope.js
  - plugin/bin/lib/init/ci-source-proposal.js
  - plugin/bin/lib/init/ci-source-jobs.js
  - plugin/bin/lib/init/ci-workflow-review.js
  - plugin/bin/lib/merge-verification.js
  - plugin/skills/init/bootstrap/step-06-6-verify-scope.md
  - plugin/skills/init/update-mode.md
  - plugin/skills/_shared/ci-skips-drafts.md
  - plugin/skills/test/ci-source.md
---

# Have Init Propose a CI Source for a Suite CI Already Runs

**Persona:** A maintainer whose repository already runs its test suite in a pull-request workflow, and whose pipeline runs still execute that same suite on the developer machine at every verify because `.claude-tweaks/verify-scope.json` names no `ci` source for it.
**Goal:** Have `/claude-tweaks:init` find the PR job that already runs each declared suite, propose it as the suite's `ci` source together with `"localRuns": "on-request"`, and learn what is left to declare by hand — without init ever guessing a job that might not report.
**Entry point:** `/claude-tweaks:init` on a project with at least one PR-triggered workflow — bootstrap Step 6.6 on a first run, Update Mode's Verify-Scope Drift row on a re-run.
**Success state:** Every suite a PR job runs verbatim, unconditionally and on every PR head has a `ci` source; `localRuns` is declared with it; each suite init could not judge is listed with its reason and candidate jobs; `ciSkipped` and `draftPr` are written only after an explicit yes; nothing in `.github/workflows/` changed.

## Steps

### 1. Read the `CI sources` block
- **URL:** `node "${CLAUDE_PLUGIN_ROOT}/bin/init-verify-scope.js" --root .` (what Step 6.6 runs before its question)
- **Action:** Run it and read the block printed under the proposed declaration.
- **Should feel:** Like a second opinion that shows its working — each proposed line names one suite, one workflow file and one job; each line it would not propose says why.
- **Should understand:** A suite is proposed only when exactly one PR job runs its command verbatim as the first line of a step (or through `npm test` / `npm run {s}` and the pnpm and yarn forms for a root script with the same text), with nothing that could leave the job green on a failing suite or without a run on some PR head. Anything else is listed as not proposed with a reason ending `— not judged` and the candidate jobs: a step under `if:`, `working-directory:` or `defaults:`; `continue-on-error`, or a shell other than `bash` or `sh`; a job with no `shell:` whose suite command is not its last line unless `runs-on:` is a plain `ubuntu-` or `macos-` value; a step list not fully read (a step alias or merge key); a workflow whose only PR trigger is `pull_request_target`; a job whose own `if:` reads the draft flag or an output of a job it does not wait on; a matrix job; a `paths:` or `types:` filter that drops PR heads; more than one job running it. A workflow the reader could not read is named under `not read:` and never counts as "no job runs it".
- **Red flags:** A proposal for a job behind a step-level `if:` or `continue-on-error`; a suite silently missing from both lists; a workflow file name or job name breaking the block's lines (every repository-derived value is printed on one escaped line).

### 2. Accept the sources, then answer two separate questions
- **URL:** `plugin/skills/init/bootstrap/step-06-6-verify-scope.md` — `--write --apply ci`, then `--apply localRuns`, then `--apply ciSkipped`, then `--apply draftPr`
- **Action:** Take the recommended write (the starter with the proposed sources). Answer the `localRuns` question, and — only when the block offers each — the `ciSkipped` question and the `draftPr` question.
- **Should feel:** Separate decisions, never one bundle: the sources, where full runs happen, what a skipped job means, and whether a verify may mark a draft PR ready.
- **Should understand:** `"localRuns": "on-request"` is what moves full runs off this machine: with it, a verify CI cannot answer stops with no verdict instead of running the suite here, and the whole suite runs locally only when asked for by name. `ciSkipped: "not-needed"` declares that a skip of the job on a ready PR means the suite was not needed; it is offered only when every `if:` of the job tests nothing but job outputs and each job it waits on has no `if:`, `needs:` or `uses:` of its own; its question has no recommended answer, and it does nothing while the PR is a draft. In `auto` mode Step 6.6 writes `ci` and `localRuns`, logs the sources, and never writes `ciSkipped` — it logs the command that applies it. `"draftPr": "mark-ready"` is offered only when a workflow a `ci` source names skips draft PRs: it lets a verify mark the draft PR ready (`gh pr ready {n}`, undo `gh pr ready {n} --undo`) so CI gives a verdict; marking ready is an outward-facing change, so its question has no recommended answer and `auto` mode never writes it, logging the command that applies it instead (#5173).
- **Red flags:** `ciSkipped` or `draftPr` written without a yes; `localRuns`, `ciSkipped` or `draftPr` applied with no `ci` block (the CLI refuses with exit 1 and writes nothing); an existing declaration rewritten by the bootstrap step (it is left to Update Mode).

### 3. On a re-run, read the report lines and apply key by key
- **URL:** `plugin/skills/init/update-mode.md` § Verify-Scope Drift — `node "${CLAUDE_PLUGIN_ROOT}/bin/init-verify-scope.js" --root . --drift --json`, then `--apply ci`, `--apply localRuns`, `--apply ciSkipped`, `--apply draftPr`
- **Action:** Run `/claude-tweaks:init` again. Read the `verify-scope:` lines and answer one question per key, in the order `ci`, `localRuns`, `ciSkipped`, `draftPr`.
- **Should feel:** Like a report first — each line states what running without the key costs before anything is offered.
- **Should understand:** The lines are: suites a PR job runs that declare no `ci` source; `ci` declared without `"localRuns": "on-request"` (a verify CI cannot answer then runs the suite here with no stop and no log entry); a job CI can skip, with what `ciSkipped` would change; a workflow a `ci` source names that skips draft PRs, with what `draftPr` would change; and the suites no PR job runs verbatim, to declare by hand. `--apply` adds only what is absent, keeps every existing value, the file's line endings and indentation, validates the result before writing, and prints one `added …` line per addition or `nothing to add`. An accepted `ci` offer re-reads the drift once so the `localRuns` question arises in the same run. These lines do not count toward the drift total, so a declined offer never forces the full pass on later re-runs. In a mode that asks nothing, the commands are printed and nothing is written.
- **Red flags:** The same question asked twice in one run; an offer line counted as drift; `--apply` changing a source that was already declared; `--apply` writing through a `verify-scope.json` symlink or a `.claude-tweaks` that resolves outside the checkout (both are refused, nothing written).

### 4. Read what the workflow review says about a source that can skip
- **URL:** `node "${CLAUDE_PLUGIN_ROOT}/bin/ci-workflow-review.js" --root .` (Step 22, or Update Mode's CI Workflow Review row) and `plugin/skills/_shared/ci-skips-drafts.md` § Coexistence with the `ci` verification source
- **Action:** For a declared source whose job runs only on another job's output, read the two findings and the section they cite.
- **Should feel:** Specific about cost — the finding says which suite, which gating job, and what happens at a verify.
- **Should understand:** `ci-source-job-skipped-on-job-output` means a skip of that job leaves no verdict unless `ciSkipped` is declared; `draft-skip-behind-job-output` means the gating job (or a job it needs) reads the PR's draft flag, so on a draft PR the suite runs on this machine at every verify whatever `ciSkipped` says — the saving on drafts needs the workflow to run the suite on drafts; `ci-source-job-not-in-workflow` means the declared job name matches no job a PR run shows. A workflow whose anchors and aliases cannot change what is read is reviewed normally; one with a step alias is read with that job's steps marked not fully known.
- **Red flags:** A workflow with harmless anchors reported unread; a draft read behind the gating job going unreported; the review editing a workflow.

### 5. Declare by hand what init would not judge
- **URL:** `plugin/skills/test/ci-source.md` § Declaration
- **Action:** For each `not judged` suite, open the candidate job, confirm it runs the suite on every PR head and fails when the suite fails, and add the `ci` entry to `.claude-tweaks/verify-scope.json`.
- **Should feel:** Like finishing a short list, not auditing the tool — every candidate is named.
- **Should understand:** Init declines whenever it cannot show the job reports for every head and cannot go green on a failing suite; a human who can see the whole workflow may still declare the source. A source that never reports costs the wait (`waitSeconds`) on every verify, which is why init never guesses.
- **Red flags:** A hand-declared source naming a job behind a `paths:` filter with no always-reporting job; `ciSkipped` declared for a job whose `if:` can skip for a reason other than a job output.

## Origin
- Created during build of #6452 (init proposes a `ci` block and `"localRuns": "on-request"` when a PR workflow job already runs the declared tests, reports `ci` without `localRuns`, and the CI workflow review learns the job-output-gated shape): Steps 1-5 built in this session.
- Steps 2-3 updated at wrap-up of #5173: the `draftPr` offer, asked after `ciSkipped` and never written in `auto` mode.
- Related journeys: `declare-a-verify-scope-1924.md` (the starter and the drift verb this extends), `review-an-existing-ci-workflow-at-init-5162.md` (the review's findings table), `keep-ci-declared-suites-off-this-machine-5369.md` (what `localRuns` does at a verify), `take-the-full-suite-verdict-from-ci-4347.md` (the `ci` source at a verify).
