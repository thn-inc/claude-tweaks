---
files:
  - .claude-tweaks/project-card.yml
  - .claude-tweaks/policy.yml
  - docs/engine-setup.md
  - docs/workers/skill-text.md
  - docs/workers/hooks.md
  - plugin/bin/lib/engine/conventions.js
  - plugin/bin/lib/engine/baseline.js
  - plugin/bin/lib/engine/identity.js
  - plugin/bin/lib/timing/transcript.js
  - tools/engine-baseline.js
  - tests/bin-lib/engine/project-card.test.js
  - plugin/engine/baseline-medium.json
---

# Set Up claude-tweaks as the Engine's First Repository

**Persona:** the maintainer of claude-tweaks, about to give the factory engine its first item. The project card is already on main with `engine: off`. The identity, the weights file and the baseline still have to be put in place by hand, on the machine the engine will run on.
**Goal:** an identity with write access and nothing more, a `weights.json` and a `baseline.json` in the engine's folder, the medium baseline committed as `plugin/engine/baseline-medium.json`, the briefs scored on the replay set, then the card switched on through a pull request that a human merges.
**Entry point:** `docs/engine-setup.md`, read top to bottom.
**Success state:**
- The identity's collaborator role reads `write` (or, for a GitHub App, its installation is limited to the one repository with no Administration permission).
- `node tools/engine-baseline.js` prints `baseline: {median} over {N} records[, thin] -> {engine dir}/baseline.json` and exits 0.
- `node tools/engine-baseline.js --size medium` prints `baseline: size:medium, median {points} points over {count} records, measured {date}; written to plugin/engine/baseline-medium.json`, exits 0, and the file is committed through a pull request a human merges.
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
  - On a machine with the Dispatch hub, the identity is chosen instead with `engine identity hub` (`choose-the-engines-github-identity-6457.md`): the hub's token for each repository on the engine's list replaces the keychain item, and a machine has one identity or the other.
  - On the hub path, `docs/engine-setup.md`'s "The first day" lists the twelve steps in order, and the identity proof against a scratch repository comes before the first named item (`prove-the-engines-identity-6459.md`).
  - A keychain credential goes in the login keychain: the loop's start-up try of a test command's read of the token names that keychain, and an item kept in another one makes the loop take nothing (`check-who-the-engine-is-in-a-repository-6458.md`, step 4).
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
  - A session of several record runs is split by working folder, and the pool of entries under no run's worktree is shared equally. An `{ts}-adhoc-standalone` directory the hooks opened in the session leaves its runs out as `shared-session` only when its events show a commit outside every record run's worktree or cannot be read.
  - Each record in `baseline.json` lists its own attributed points and its share of the unattributed points apart, with their sum, which is what the median uses. The share shows how much of a record's cost was spent outside every record run's worktree: a drain's own work, or a lone run's own work from the main checkout.
  - A `baseline.json` written before the counting rule last changed fails its check: `engine report` prints `baseline: baseline.json is not valid (rule must be the counting rule); the bar is not readable` until the command is run again.
- **Red flags:**
  - A record counted although an ad-hoc run of its session committed outside every record run's worktree, or although one of its session's record runs was run from another session's transcript.
  - No record counted, every run left out as `shared-session`: an ad-hoc directory committed outside every record run's worktree, or a run's work sits in another session's transcript.
  - A median printed with no records.
  - A run that was the only record run of its session left out as `nothing-attributed` or `no-worktree`: those reasons apply only to a session of two or more record runs.

### 4. Measure the medium baseline — `docs/engine-setup.md`, "The medium baseline"
- **URL:** `node tools/engine-baseline.js --size medium`, its stdout, its exit code, and `plugin/engine/baseline-medium.json` in the checkout it ran from
- **Action:** run it from the main checkout or a worktree of it, with one `--config-dir {dir}` for each account's Claude config folder, as in step 3. Read the printed count and median, then commit the file through a pull request.
- **Should feel:** like step 3 with a different filter: the same counting rule, applied to merged `size:medium` records, and a file small and public enough to commit.
- **Should understand:**
  - The file keeps only each counted record's number, pull request, merge time and points, plus every left-out record with its reason. It holds no session id, run id, token count, account or path.
  - It goes into the repository, under `plugin/engine/`, which both guarded lists hold, so its pull request stops at Merge for a human.
  - Fewer than ten records still writes the file, with `thin: true` and a second line, `the baseline is thin: {count} records; the report will say the bar is not readable`.
  - No qualifying medium record writes nothing and exits 1 with `baseline: no size:medium record qualifies; nothing written` on stderr.
  - The file names the `weights.json` date it was weighed with. Measure again after `weights.json` is rewritten, before the switch-on.
  - Without `--size`, or with `--size low`, the command is exactly step 3's.
- **Red flags:**
  - A hand-edited `baseline-medium.json`.
  - A session id, path or account name in the committed file.
  - A median printed with no records.

### 5. Score the briefs — `docs/engine-setup.md`, "Scoring the briefs on the replay set"
- **URL:** `node tools/engine-replay-score.js {replay set}`, then `plugin/engine/scored.json`
- **Action:** run it on a replay set of past items kept outside every repository, compare its lines with the previous run's, and commit the stamp it writes (`score-the-briefs-on-the-replay-set-6390.md`).
- **Should feel:** like a gate before the first item. The engine's briefs, process data and short convention documents have met past items whose outcome is known.
- **Should understand:** a run where any item could not run writes no stamp and exits 1. The stamp says the files were scored, not that the scores were good.
- **Red flags:** switching the loop on before a run in which every item ran.

### 6. Switch the loop on — `.claude-tweaks/project-card.yml`
- **URL:** a pull request that changes `engine:` and `merge-grants-from:` on the card
- **Action:** set `engine: on` and set `merge-grants-from` to today's date. Open the pull request and merge it by hand.
- **Should feel:** deliberate. The engine guards the card in code, whatever the card's `guarded` list says, so it never merges a change to it without the maintainer's answer; the card is also in `merge-sensitive-paths`, so v6's merge check holds the pull request for a human.
- **Should understand:**
  - `merge-grants-from: 9999-12-31` makes every grant to merge ask at Merge until that day.
  - The card's `guarded` list and `merge-sensitive-paths` must name the same paths. `tests/bin-lib/engine/project-card.test.js` fails when they differ. It also fails when a path factory v7 slice 4 guards (the stamps, the bar, the baseline, the limits table, the refused-suites file, the loopback-suites file, the settings file, the card) or any file under `plugin/engine/` is missed by either list's own matcher. Editing one list means editing the other in the same pull request. The test file is itself on both lists, so a change to it is held for the maintainer on either lane.
  - Once the card is on main, the loop is `engine run`. Until the machine agent starts it at login, type it in a terminal that stays open. It works the repositories on the engine list (any `engine` command typed once in a checkout adds that repository) whose card on main says `engine: on`; a loop typed by hand never exits for a new plugin version (`run-the-engine-loop-6393.md`).
  - The first `engine check` or `engine once` typed in a checkout puts its repository on the list and says so: `engine: {owner/name} was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.` On the hub path the command then waits up to 90 seconds for that token (`engine: waiting for a GitHub token for {owner/name} (cc-router's agent looks once a minute) …`) before it prints a `setup:` line and ends.
  - `engine check` in the checkout prints the identity block before its backlog rows: what the engine's login reaches, whether a rule on main or the claims branch refuses it, and whether a test command could read its token. Read it before the pull request is merged (`check-who-the-engine-is-in-a-repository-6458.md`).
  - When a test command on this machine could read the token, `engine run` prints `waiting (setup): the loop takes nothing on this machine: …` instead of taking items; run the sandbox proof (`docs/engine-setup.md`, "The sandbox proof") and start it again.
- **Red flags:** the engine, or an unattended merge, changing the card.

### Keeping the worker convention documents current (any later edit)
- **URL:** `docs/workers/skill-text.md` and `docs/workers/hooks.md`, each starting with `Source: {long document} sha256 {hash}`
- **Action:** after editing `docs/skill-authoring.md` or `docs/hooks.md`, re-read the short document, update it, and update the hash.
- **Should feel:** enforced. `tests/bin-lib/engine/conventions.test.js` fails, naming the remedy, until the hash matches again. It also fails when the documents one item can be handed exceed 16,000 characters. The short documents are also scored files, so `tests/bin-lib/engine/scored-stamp.test.js` fails until they are scored again (step 5).
- **Red flags:** the hash updated with no change to the short document.

## Origin
- Created during the build of #6389 (run `2026-11-30T183537-record-6389`). That build put the card on main with `engine: off`, copied its guarded list into `merge-sensitive-paths`, and wrote the two worker convention documents, the setup steps and the baseline command. Its real-input baseline run counted 4 records, so it was marked thin.
- Updated at wrap-up of #6393 (run `2026-12-01T160412-record-6393`), which added `engine run` and its setup paragraph: step 4 now says what starts the loop once the card is on.
- Updated at wrap-up of #6455 (run `2026-12-02T063040-record-6455`), which made the loop refuse a fixed token whose login has admin rights in the repository: step 1 now says what such a grant meets if it is not fixed.
- Updated during the build of #6457 (run `2026-12-02T142023-spec-6457`), which added the hub as the other identity: step 1 points to `engine identity hub`, and step 4 says what a repository's first `engine check` or `engine once` prints and waits for.
- Updated during the build of #6488 (run `2026-12-02T181452-record-6488`), which stopped a session's own ad-hoc directories from marking it as shared: step 3 now says which directories count.
- Updated during the build of #6500 (run `2026-12-03T041245-record-6500`), which splits a shared session between its record runs by working folder: step 3 now says how a session's tokens are shared out and what each record lists. Its real-input baseline run counted 30 records.
- Updated at wrap-up of #6458 (run `2026-12-03T041704-spec-6458`), which added `engine check`'s identity block and the loop's start-up token-read try: step 1 says the keychain credential goes in the login keychain, and step 4 says what `engine check` shows before the card is switched on and what `engine run` prints when the read is not denied.
- Updated at wrap-up of #6812 (run `2026-12-07T184122-spec-6812`): step 5 says the engine guards the card in code, not only through the card's own `guarded` list.
- Updated during the build of #6459 (run `2026-12-03T081827-spec-6459`), which rewrote `docs/engine-setup.md` for both identity paths and the first day, and added the identity proof: step 1 points to the first day and the proof.
- Updated during the build of #7011 (run `2026-12-12T181635-spec-7011`), which added the test that keeps the two guarded lists naming the same paths and put that test on both lists: step 5 says what it checks and that a change to one list needs the other.
- Updated at wrap-up of #6390 (run `2026-12-01T114453-record-6390`), which added the replay-set scoring and its stamp test: a new step 4 scores the briefs before the loop is switched on (switching it on, with #6458's additions, is now step 5), and the convention documents' upkeep now also needs a rescore.
- Updated during the build of #7006 (run `2026-12-12T193202-spec-7006`), which added the medium baseline: a new step 4 measures it with `--size medium` and commits `plugin/engine/baseline-medium.json` (scoring the briefs is now step 5 and switching the loop on step 6). Its real-input run counted 30 records.
