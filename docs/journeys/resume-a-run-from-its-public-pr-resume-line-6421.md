---
files:
  - plugin/bin/lib/flow/pr-early-open.js
  - plugin/bin/lib/flow/pr-body.js
  - plugin/bin/pr-resume-line.js
  - plugin/bin/stale-claim-pr.js
  - plugin/bin/lib/hooks/run-dir-resolve.js
  - plugin/bin/lib/run-dir-guard.js
  - plugin/skills/_shared/run-dir-resolution.md
  - plugin/skills/_shared/pipeline-run-dir.md
  - plugin/skills/flow/SKILL.md
  - plugin/skills/_shared/pr-early-run-lifecycle.md
---

# Resume a Run From Its Public PR's Resume Line

**Persona:** Maintainer of a public `pr-first` claude-tweaks repo. Their draft PRs are read by strangers, and a stopped run's PR is where they go to pick it back up — often from a Claude Code session that sits in a linked worktree rather than the main checkout. Before #6421, 17 of the last 30 merged PRs here published `PIPELINE_RUN_DIR="/Users/…"`, the operator's home path and account name.
**Goal:** Copy the PR body's Resume line into any session and have it resume the same run, without the PR ever showing where the repository lives on their machine.
**Entry point:** The `### Resume` section of a run's draft PR on GitHub — `PIPELINE_RUN_DIR=".claude-tweaks/pipelines/{run-id}" /claude-tweaks:flow "{target}" {next-step}`.
**Success state:** The pasted line adopts the run directory under the main checkout's `.claude-tweaks/pipelines/{run-id}`, whichever checkout the session sits in. The maintainer should feel that the line is portable and safe to publish: nothing in it is theirs.

## Steps

### 1. Run start writes a Resume line with no machine path — `bin/pr-early-open.js` → `composeResumeLine` (`bin/lib/flow/pr-body.js`), template in `_shared/pr-early-run-lifecycle.md`
- **URL:** `https://github.com/{owner}/{repo}/pull/{pr}`
- **Action:** A `pr-first` run opens its draft PR. `pr-early-open.js` passes its absolute `--run` dir to the composer, which writes it from `.claude-tweaks/` onward with forward slashes. An absolute dir with no `.claude-tweaks/pipelines` segment becomes the `{run-dir}` placeholder, never the path.
- **Should feel:** Unremarkable — the PR looks like every other one, minus the home directory.
- **Should understand:** Every composer caller goes through the same normalization, and a later body rewrite (`pr-checklist.js`'s repair, a handoff child) keeps the line byte-for-byte.
- **Red flags:** `/Users/`, `/home/` or a drive letter anywhere in a new PR's Resume line; a Resume line that changes between phase exits.

### 2. A reader resolves the line against the main checkout — `bin/pr-resume-line.js`, `bin/stale-claim-pr.js --resume`
- **URL:** —
- **Action:** `/claude-tweaks:tidy`'s unsettled-run report, or `/claude-tweaks:flow`'s tombstone-PR path, saves the PR body and runs `pr-resume-line.js --body-file {file} --run-id {run-id}` (or `stale-claim-pr.js --resume`). The CLI finds the main checkout from its cwd and prints `runDir` as the absolute main-checkout dir, with a `resume` command rebuilt from it — the same output from the main checkout and from a linked worktree.
- **Should feel:** Like the PR body and the terminal agree, with the terminal adding the one local detail the PR left out.
- **Should understand:** Only the composed `.claude-tweaks/pipelines/…` form is resolved; any other relative dir is passed through as the body wrote it. A rebuilt command that the allowlist parser would reject (a root holding `$`, a backtick or `!`) falls back to the body's own line. With no main checkout (run outside a repository) both fields stay relative.
- **Red flags:** A `runDir` that names the worktree's `.claude-tweaks/pipelines/…` instead of the main checkout's; a printed `resume` command built from an unsafe root.

### 3. Pasting the line adopts the run, from any checkout — `/claude-tweaks:flow` Step 1, `_shared/pipeline-run-dir.md`'s Anchoring section, `_shared/run-dir-resolution.md` step 1 (`bin/lib/hooks/run-dir-resolve.js`)
- **URL:** —
- **Action:** The maintainer pastes the Resume line into a session. Flow's Step 1 first replaces the relative value with `$RUN_ROOT/{value}` (`hooks.js resolve-run-dir --root-only`), so every later `--run "$PIPELINE_RUN_DIR"` — Step 2.8's claim, Step 3's preflight pack, each child skill — names the main checkout's run dir. The Node resolver and the shell snippet anchor the same form the same way, refusing `..` escapes out of `pipelines/`.
- **Should feel:** Identical to pasting an absolute line on one's own machine — `Resuming existing run directory: {path}` and the pipeline carries on.
- **Should understand:** A same-named shadow directory inside the linked worktree is never adopted, and a refused relative value is never re-read against the cwd ([IL-127]). Which values count as the anchored form is one predicate, `isRepoRelativeRunDir` in `bin/lib/run-dir-guard.js`, shared by this resolver and step 2's readers.
- **Red flags:** A new run directory minted when the pasted run exists in the main checkout; `shadow-env` on a correctly pasted relative line; decisions logged into a worktree copy.

### 4. An older PR still resumes — expand-contract in `RESUME_LINE_RE`
- **URL:** `https://github.com/{owner}/{repo}/pull/{older-pr}`
- **Action:** A run started on a release before #6421 left an absolute Resume line. The parser still accepts it, the readers return it unchanged, and pasting it adopts the run as before.
- **Should feel:** Like nothing changed for runs already in flight.
- **Should understand:** The absolute form is removed in its own record once two minor releases have shipped since #6421 and `gh pr list --state open --search '"PIPELINE_RUN_DIR=\"/" in:body'` finds no open PR here.
- **Red flags:** `resume-line-shape` on an older PR whose line was valid when it was written.

## Origin
- Created during build of #6421 (Keep the local run-dir path out of the PR body's Resume line), with #6510 folded in
- Steps 1-4 built in this session
- Related: `resume-a-run-on-a-pr-an-earlier-run-opened-4580.md` (the PR body a resumed run rebinds), `adopt-a-run-directory-from-one-preflight-pack-1931.md` (the adoption cases step 3 feeds)
