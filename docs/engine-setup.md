# Engine setup steps

The steps the maintainer carries out by hand before the engine takes its first item (#6389). Nothing here is created by the plugin: the identity, its credential, the weights file and the baseline live on the maintainer's machine or in GitHub's settings, never in a repository. Names are placeholders in braces.

## The engine's GitHub identity

The engine acts on GitHub as its own identity, a bot account or an app, so every comment, push and merge it makes is attributable to it and not to the maintainer.

1. Create the identity. Give it **write** access to `{owner}/{repo}` and nothing more: no **admin** rights on the repository, and no organisation scope (no organisation-level role, token scope or app installation beyond the one repository).
2. Keep its credential in the machine's login keychain; the engine's start-up try needs it there. Never put it in a file inside a repository, in `.claude-tweaks/`, or in a shell profile that is committed anywhere.
3. Verify the permission before the first item. The collaborator role GitHub shows for the identity must read `write`:

```
gh api repos/{owner}/{repo}/collaborators/{identity}/permission --jq .role_name
```

Any other answer (`admin`, `maintain`, `read`, `triage`) means the grant is wrong: fix it in the repository's collaborator settings and run the check again. The check reads `.role_name`, not `.permission`: the older `.permission` field folds `maintain` into `write` and `triage` into `read`, so it cannot tell a maintain grant from a write one.

When the identity is a GitHub App rather than an account, it is not a collaborator and this check does not apply. Check instead, in the app's settings, that its installation is limited to the one repository, with Contents, Issues and Pull requests write permission, Actions read permission (Merge reads the pull request's CI run, its jobs and their logs), and no Administration permission.

The loop does not run under a fixed token whose login has admin rights in the repository: it takes nothing there and `engine status` says why.

Before the card says `engine: on`, run `node plugin/bin/engine.js check` in the repository's checkout. Its identity block, printed before the backlog rows, shows the login and the token's source, what the token reaches, the engine's own permission as a commenter reads it, whether a rule stops a merge to main or a write to the claims branch, and whether a test command can read the token. Every line should end `ok`; the steps for each other answer are in `docs/journeys/check-who-the-engine-is-in-a-repository-6458.md`.

## The weights file

The engine counts a worker's tokens by model and turns them into points with `weights.json`. The maintainer writes it into the engine's folder (`$CLAUDE_TWEAKS_ENGINE_DIR`, else `~/.claude-tweaks/engine`) from the token measurement in `docs/engine-setup-measurements.md`, in the shape of `plugin/engine/examples/weights.json`. Re-measure and rewrite it after a Claude Code upgrade changes the fixed load. A rewrite gives the file a new `measured` date, and the engine's report reads the bar only against a baseline weighed with the same date: after a rewrite, run the baseline again (below), or the report shows `the baseline was weighed with other weights` and no verdict.

A model the file has no entry for is listed as `unweighted` in the baseline, with its tokens and no points. The baseline keys a Claude model by its family word (`opus`, `sonnet`, `haiku`, `fable`) and any other model by its full model id. If a key shows up as `unweighted`, add an entry under that key to `weights.json`, shaped like the `opus` one: a non-negative number for each of `input`, `output`, `cacheWrite` and `cacheRead` (for example `"haiku": {"input": …, "output": …, "cacheWrite": …, "cacheRead": …}`). Then run the baseline again. An entry missing one of the four, or holding anything but a non-negative number, is ignored and the key stays `unweighted`.

## The baseline

The baseline is the cost per merged `size:low` record of the session lane before the engine existed. The engine's report (`node plugin/bin/engine.js report`) compares its own cost per merged item against one fifth of it. Run it once, before the engine's first item, from the main checkout or any worktree of it:

```
node tools/engine-baseline.js
```

Defaults and overrides:

- `--archive {dir}`: the archive of finished runs it reads; default the main checkout's `.claude-tweaks/pipelines/archive`.
- `--config-dir {dir}`: a Claude config folder whose session transcripts it reads. Pass it once per account's config folder; default `$CLAUDE_CONFIG_DIR`, else `~/.claude`.
- `--engine-dir {dir}`: the engine's folder; default `$CLAUDE_TWEAKS_ENGINE_DIR`, else `~/.claude-tweaks/engine`.

It reads the archive, the transcripts and GitHub (through `gh`), reads `weights.json` from the engine's folder, and writes `baseline.json` there. It stops with exit 1 naming this document when `weights.json` is missing, and with exit 1 naming the problem when `weights.json` cannot be read, is not valid JSON, or does not match the weights shape; it also stops with exit 1 when it cannot find the main checkout or its archive. The file records the records counted, the date, the counting rule, and every record it left out with the reason.

A session that ran one record run counts that run whole. A session that ran several record runs is split by working folder:
- A session's runs are its record runs: the `-record-N`, `-record-N-standalone` and `-spec-…` directories, archived or still live. The drain's own `dispatch-`, `tidy-` and `release-standalone` directories take no share, and their entries are unattributed.
- Each transcript entry goes to the record run whose worktree holds its working folder. The deepest worktree wins. When two runs hold the same worktree, neither gets its entries. A relative or missing folder is unattributed.
- The entries under no record run's worktree are the session's pool. The pool is shared equally among the session's record runs, including a run the baseline does not count.
- In a session of two or more record runs, a run with no worktree is left out as `no-worktree`, and a run with no entry of its own as `nothing-attributed`. A lone record run is never left out for either reason. Its attributed tokens and its pool are listed apart, with `sessionRuns: 1`.
- All of a session's runs are left out as `shared-session` when one of them was run from another session's transcript. That is the case when its `sessionId` and `owner.sessionId` differ.
- A run is also left out as `shared-session` when its second session id is named by another directory.
- In any session, an `{ts}-adhoc-standalone` directory, which the hooks open in a session whatever it runs, leaves the session's runs out as `shared-session` in two cases.
  - Its `events.jsonl` records a `commit` from a folder under no record run's worktree. A relative folder cannot be placed, so it counts. A `commit` under any record run's worktree does not.
  - The file is there and cannot be read or parsed.

A run's worktree is the one its `run-state.json` names, or for an archived run the one it recorded at close.

`baseline.json` lists, per record, `tokens` (the attributed tokens), `unattributedTokens` (the session's whole pool), `sessionRuns`, `attributedPoints`, `unattributedPoints` (the record's share of the pool: the pool's points divided by `sessionRuns`) and `points`, their sum, which is what the median uses.

`baseline.json` holds the counting rule it was computed under, and the report accepts it only while that matches the installed plugin's rule. A plugin update that changes the rule leaves an earlier `baseline.json` invalid: the report shows `baseline.json is not valid (rule must be the counting rule)` and no bar. Run the baseline again (above) after such an update.

A result of fewer than ten records is thin: `baseline.json` says so, and the report shows the comparison as thin until the number is larger. `baseline.json` is written once, into the engine's folder on the maintainer's machine. It is never committed.

## Scoring the briefs on the replay set

Before the engine's first item, score its briefs, process data and short convention documents on past items whose outcome is known (#6390). Score them again after any change to one of them: the scoring stamp test fails until you do. Keep the replay set outside every repository. It is one folder per item, named by the issue number and holding `issue.md` (the issue text; its first `# ` heading is the title), `base` (one full commit id of this checkout, the state the item was built from) and `merged.diff` (the diff the item merged as). Each item is built, tested and reviewed by the engine's own steps in a throwaway clone at its base, and nothing is pushed. It runs only on a platform the engine's sandbox was proved on (`docs/engine-setup-measurements.md`). Run:

```
node tools/engine-replay-score.js {replay set}
```

Each item prints one JSON line. Compare the lines against the previous run's lines, which you also keep outside the repository. The harness decides nothing, so a cheaper brief that finds less shows up only in that comparison. When every item ran, the harness writes `plugin/engine/scored.json`. Commit it with the change it scored. A run where any item could not run writes no stamp and exits 1, naming each such item and its reason. The scoring line's keys and every reason an item cannot run are in `docs/journeys/score-the-briefs-on-the-replay-set-6390.md`.

## Switching the loop on

The project card ships `engine: off`, and `merge-grants-from: 9999-12-31`, a date later than any grant can be, so every grant to merge is asked at Merge until the loop is on.

When the identity, the weights file and the baseline are in place, and the briefs are scored, edit `.claude-tweaks/project-card.yml`: set `engine: on`, and set `merge-grants-from` to that day (`{YYYY-MM-DD}`). Grants given on or after that day may merge without asking; earlier ones are still asked.

Make the change through a pull request a human merges. The card is on its own guarded list, so the engine never edits it and a merge-sensitive-paths check holds the pull request for review.

The loop is `engine run`. Until the machine agent starts it at login, type it in a terminal that stays open: it works the repositories on the engine's list (any `engine` command typed once in a checkout adds that repository) whose card on main says `engine: on`, and a loop typed by hand never exits for a new plugin version (`docs/journeys/run-the-engine-loop-6393.md`). The machine agent starts the loop with `CLAUDE_TWEAKS_ENGINE_WATCHED=1`; only such a loop exits (code 0) at a step's end when the installed plugin version changes, so the agent can start the new one.

## The sandbox proof

When `engine run` starts, it tries once to read the engine's GitHub token from inside a test command's sandbox. On the hub it reads one byte of the engine's identity file (`engine check` reads the repository's token file). On the keychain it asks for the item without its secret; an item outside the login keychain makes the try "could not be tried". It prints nothing.

If the sandbox denies the read, the loop works as usual. If the read succeeds, or the engine cannot make the try, the loop takes no item. It writes one setup wait, and `engine status` shows it with this remedy: `Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.` The loop then idles. It still stops on a signal, and for a new plugin version when it is watched. It makes no GitHub call.

To fix it, run the sandbox proof from a checkout:

```
node tools/engine-sandbox-proof.js
```

Then follow `docs/journeys/prove-the-engine-sandbox-again-6383.md`. Start the engine again when the proof passes. The loop tries the read only at its start, so it does not notice a fix until it is restarted.

A machine with neither a hub identity nor a keychain item has no token to read. The loop makes no try there and runs as usual.
