---
files:
  - .claude-tweaks/project-card.yml
  - .claude-tweaks/policy.yml
  - docs/engine-setup.md
  - docs/workers/skill-text.md
  - docs/workers/hooks.md
  - plugin/bin/lib/engine/conventions.js
  - plugin/bin/lib/engine/baseline.js
  - tools/engine-baseline.js
---

# Set Up claude-tweaks as the Engine's First Repository

**Persona:** the maintainer of claude-tweaks, about to give the factory engine its first item. The project card is already on main with `engine: off`. The identity, the weights file and the baseline still have to be put in place by hand, on the machine the engine will run on.
**Goal:** an identity with write access and nothing more, a `weights.json` and a `baseline.json` in the engine's folder, the briefs scored on the replay set, then the card switched on through a pull request that a human merges.
**Entry point:** `docs/engine-setup.md`, read top to bottom.
**Success state:**
- The identity's collaborator role reads `write` (or, for a GitHub App, its installation is limited to the one repository with no Administration permission).
- `node tools/engine-baseline.js` prints `baseline: {median} over {N} records[, thin] -> {engine dir}/baseline.json` and exits 0.
- A merged pull request sets `engine: on` and `merge-grants-from: {that day}` on the card.
- `engine run`, typed after the merge, prints `the loop is the engine on this machine, in this terminal · not watched: ...`.

## Steps

### 1. Give the engine its own identity — `docs/engine-setup.md`, "The engine's GitHub identity"
- **URL:** the repository's collaborator settings, then `gh api repos/{owner}/{repo}/collaborators/{identity}/permission --jq .role_name`
- **Action:** create the bot account or app, grant it write on the one repository, and store its credential in the keychain. Then run the permission check.
- **Should feel:** checkable, not trusted. One command answers whether the grant is right.
- **Should understand:**
  - Any answer other than `write` (`admin`, `maintain`, `read`, `triage`) is a wrong grant. Fix it before going on.
  - The check reads `.role_name`, not `.permission`: the older field folds `maintain` into `write`, so it cannot catch a maintain grant.
  - A fixed token whose login is left at `admin` is caught later too: the loop takes nothing in that repository under it, and `engine status` says why (`run-the-engine-loop-6393.md`, step 3).
  - A GitHub App is not a collaborator, so the command does not apply. Check in the app's settings instead that its installation covers the one repository, with Contents and Pull requests write and no Administration permission.
- **Red flags:**
  - The credential written to a file in a repository, in `.claude-tweaks/` or in a committed shell profile.
  - An organisation-level role or token scope.

### 2. Write the weights file — `docs/engine-setup.md`, "The weights file"
- **URL:** `{engine dir}/weights.json`, shaped like `plugin/engine/examples/weights.json`
- **Action:** write one entry per model family from the token measurement in `docs/engine-setup-measurements.md`. Each entry needs a non-negative number for each of `input`, `output`, `cacheWrite` and `cacheRead`.
- **Should feel:** like copying measured numbers, with no judgment call.
- **Should understand:**
  - A family the file has no complete entry for is still counted, but listed as `unweighted` with no points.
  - Adding `haiku` or `fable` entries weights the Fast and Frontier profiles.
- **Red flags:** a weight made up rather than taken from the measurement.

### 3. Compute the baseline — `node tools/engine-baseline.js`
- **URL:** the command's one-line stdout, its exit code, and `{engine dir}/baseline.json`
- **Action:** run it from the main checkout or any worktree of it (`--help` prints the usage line and exits 0). Add `--config-dir {dir}` once for each account's Claude config folder whose transcripts hold v6 sessions.
- **Should feel:** honest about how much it had to go on. The line says `thin` when fewer than ten records counted, and the file lists every left-out run with its reason.
- **Should understand:**
  - Exit 1 means one of these:
    - `weights.json` is missing; the message names `docs/engine-setup.md`.
    - `weights.json` cannot be read, is not a regular file, is not valid JSON, or does not match the weights shape; the message names the problem.
    - The archive or the main checkout was not found.
  - From a linked worktree, it reads the main checkout's archive, never a copy.
  - `baseline.json` stays on the machine and is never committed.
- **Red flags:**
  - A record counted whose run shared its session with another run, so its transcript holds more than one record's tokens.
  - A median printed with no records.

### 4. Score the briefs — `docs/engine-setup.md`, "Scoring the briefs on the replay set"
- **URL:** `node tools/engine-replay-score.js {replay set}`, then `plugin/engine/scored.json`
- **Action:** run it on a replay set of past items kept outside every repository, compare its lines with the previous run's, and commit the stamp it writes (`score-the-briefs-on-the-replay-set-6390.md`).
- **Should feel:** like a gate before the first item. The engine's briefs, process data and short convention documents have met past items whose outcome is known.
- **Should understand:** a run where any item could not run writes no stamp and exits 1. The stamp says the files were scored, not that the scores were good.
- **Red flags:** switching the loop on before a run in which every item ran.

### 5. Switch the loop on — `.claude-tweaks/project-card.yml`
- **URL:** a pull request that changes `engine:` and `merge-grants-from:` on the card
- **Action:** set `engine: on` and set `merge-grants-from` to today's date. Open the pull request and merge it by hand.
- **Should feel:** deliberate. The card is on its own guarded list and in `merge-sensitive-paths`, so v6's merge check holds the pull request for a human.
- **Should understand:**
  - `merge-grants-from: 9999-12-31` makes every grant to merge ask at Merge until that day.
  - Once the card is on main, the loop is `engine run`. Until the machine agent starts it at login, type it in a terminal that stays open. It works the repositories on the engine list (any `engine` command typed once in a checkout adds that repository) whose card on main says `engine: on`; a loop typed by hand never exits for a new plugin version (`run-the-engine-loop-6393.md`).
- **Red flags:** the engine, or an unattended merge, changing the card.

### Keeping the worker convention documents current (any later edit)
- **URL:** `docs/workers/skill-text.md` and `docs/workers/hooks.md`, each starting with `Source: {long document} sha256 {hash}`
- **Action:** after editing `docs/skill-authoring.md` or `docs/hooks.md`, re-read the short document, update it, and update the hash.
- **Should feel:** enforced. `tests/bin-lib/engine/conventions.test.js` fails, naming the remedy, until the hash matches again. It also fails when the documents one item can be handed exceed 16,000 characters. The short documents are also scored files, so `tests/bin-lib/engine/scored-stamp.test.js` fails until they are scored again (step 4).
- **Red flags:** the hash updated with no change to the short document.

## Origin
- Created during the build of #6389 (run `2026-11-30T183537-record-6389`). That build put the card on main with `engine: off`, copied its guarded list into `merge-sensitive-paths`, and wrote the two worker convention documents, the setup steps and the baseline command. Its real-input baseline run counted 4 records, so it was marked thin.
- Updated at wrap-up of #6393 (run `2026-12-01T160412-record-6393`), which added `engine run` and its setup paragraph: step 4 now says what starts the loop once the card is on.
- Updated at wrap-up of #6455 (run `2026-12-02T063040-record-6455`), which made the loop refuse a fixed token whose login has admin rights in the repository: step 1 now says what such a grant meets if it is not fixed.
- Updated at wrap-up of #6390 (run `2026-12-01T114453-record-6390`), which added the replay-set scoring and its stamp test: a new step 4 scores the briefs before the loop is switched on (switching it on is now step 5), and the convention documents' upkeep now also needs a rescore.
