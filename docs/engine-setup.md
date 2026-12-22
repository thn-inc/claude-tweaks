# Engine setup steps

The steps the maintainer carries out by hand before the engine takes its first item (#6389). Nothing here is created by the plugin: the identity, its credential, the weights file and the baseline live on the maintainer's machine or in GitHub's settings, never in a repository. The one exception is the medium baseline, which the maintainer measures and commits as `plugin/engine/baseline-medium.json` ("The medium baseline", below). Names are placeholders in braces. "The first day" at the end puts the steps in order.

## The engine's GitHub identity

The engine acts on GitHub as its own identity, so every comment, push and merge it makes is attributable to it and not to the maintainer. A machine has one identity, chosen once, and nothing but the maintainer changes the choice: not the agent, not a hub that is down, not a machine that is taken off the hub.

There are two paths:

- **The hub** (`engine identity hub`). The Dispatch hub's app is the identity, and cc-router's agent on the machine brings the engine a short-lived token for each repository. This is the path the first day follows.
- **A fixed token in the keychain.** The path of the released engine, kept for a machine with no hub. It is described under "A machine with no hub".

On a machine where nothing was chosen and no keychain item exists, `engine status` says so and names both ways. `engine identity hub` chooses the hub: it writes `github-identity.json` in the engine's folder, says which repositories are on the engine's list, and promises nothing about the hub, which it cannot see. `engine identity keychain` is the way back: it removes that file. The choice changes nothing, and says why, in five cases: the keychain holds a fixed token (a machine has one identity: remove that item first), the agent has not reported in the last 3 minutes (the command waits up to 90 seconds for a report first), the machine has no hub token (`cc hub enrol` comes first), an engine is running (stop it first), or the engine holds an item (finish or stop it first, under the identity it was started with; if that cannot be done, see "Items that cannot be finished"). A held item is never carried from one identity to another: what the engine did on it under the first login would stop being its own act.

**What the agent brings.** Once a minute the agent looks at each repository on the engine's list (`repositories.json` in the engine's folder; `engine check` and `engine once` add the repository whose checkout they are typed in, and say so, and `engine status` adds none). It asks the hub for a token when the repository's token file is missing, does not parse, names another repository, is readable by anyone but the user, or has less than 30 minutes left. The hub answers from the machine's own hub token, checks that the repository is enrolled on the hub, and mints a token for that one repository with six permissions. It keeps no token and writes no secret to its log. An agent whose files are good asks about twice an hour for each repository.

**What the token may do.** Six permissions, and nothing else:

| Permission | The calls of the engine's client that use it |
|---|---|
| `contents: write` | clone, fetch, push its branch, read files, branches and the claim, write the claim, create and delete a branch, write a file on a branch, squash merge |
| `issues: write` | read an issue, its labels, comments and history, list and search issues, file, label, comment, close and reopen |
| `pull_requests: write` | open and close its pull request; find, read, list the files of and read the diff of a pull request; find the pull requests that close an issue |
| `metadata: read` | read the repository, a branch, its rules and a ruleset, list the repositories a token sees, and read a commenter's permission (whose word counts) |
| `actions: read` | find the CI run its pull request started, read the result of a named job, and read a failing job's output |
| `checks: read` | none today: the hub asks for it, and no call of the client uses it |

A write permission covers the reads of the same kind, which is why no row lists a read beside its write. The table is what the proof below checks, call by call, against the client's call table (`CALL_PERMISSIONS` in `plugin/bin/lib/engine/claim.js`).

The token never carries `administration`, `workflows` or `actions_variables`. The engine refuses, on every read, a token file that names another repository, names no login, is readable by others, carries a permission beyond the six, or has less than 2 minutes left. A token that lacks one of the six is used, and `engine status` says which one the hub should add.

**What `engine status` shows.** With the hub chosen and everything well, one line per repository:

```
engine {version} · running since 09:12 · account a1 · room 26% weekly, 38% five-hour
github: dispatch-hub-5098[bot] · token from the hub · thn-inc/claude-tweaks good for 41 min
```

When a repository has no token it says why, in the engine's own words first and then what the agent last reported: the repository is not enrolled on the hub, it is not on the engine's list, or the agent has not reported since a given time or never. `engine status` never waits. `engine check`, `engine once` and the loop wait up to 90 seconds for a token when the agent's report gives no reason, which covers the first command in a repository and a machine that slept. A token file the engine refuses for a fault the agent also tests is replaced on the agent's next pass; one it refuses for its permissions is replaced at the next renewal, within 30 minutes, and removing the file by hand brings a new one within a minute. A fixed token in the keychain beside the hub choice is not used, and `engine status` says to remove it: it would become the machine's identity if the engine's folder were lost.

**A fault of the token costs no worker run.** A token that is missing, has run out, or is refused (a 401, or the 403 GitHub gives an app's token that lacks the permission a call needs) is a setup wait: one `waiting` event, the item at its checkpoint, the step repeated when a token is there. It is never a try, and never an answer about the item. After a 401 the engine removes the token file it was refused with and the agent brings a new one within about a minute. After a 403 with all six permissions present, the call needs a permission outside the six: `engine status` says "a call the six permissions do not cover" and what GitHub says it needs. That is a defect of the engine, to report; the identity proof under "The first day" is there so it is found before the first item. A spent rate limit is none of this.

**Whose word counts.** The engine's own login is the `login` of its token file. The test for "this actor is the engine" accepts every spelling GitHub gives the bot (`{app}[bot]`, `{app}`, `app/{app}`), and every such comparison in the engine goes through it. The test is by login only, so the Dispatch app's slug must not be a person's login: the engine treats every actor whose login is the slug as itself. GitHub lets an app take a name only when no other account holds it, its owner's own excepted.

| Who did it | Counts as |
|---|---|
| the maintainer (an admin), with an `/answer` comment, a pull request merged or closed by hand, or a grant label | an answer, a grant |
| the app's login: the engine itself, the hub (its report issue, its labels, an issue it closes when an inbox item is withdrawn), a run the hub started, or another machine's engine | nothing |
| the maintainer (an admin), with a `/set` comment on the Engine settings issue | a setting |
| the maintainer (an admin), putting `set-aside` or a priority label on or taking it off | a hold, an order |
| any other account without admin rights, with an `/answer` comment | refused in one reply |
| any other account, with a `/set` comment on the Engine settings issue | refused in one reply |
| any account without admin rights, a bot, a deleted account or the engine itself, putting a grant label on or taking it off | nothing: the change is not counted |

A grant label (`auto:build`, `auto:merge`) counts only as the last change an admin made to it, on or off: the engine reads the issue's label events, skips every change that is not an admin's, and takes the last one left. A label a person without admin rights put on stays uncounted, and so does one a bot, a deleted account or the engine itself put on; when the newest such change goes against the counted state (a put-on while the label counts as off, a take-off while it counts as on), the engine says so once, in one line. Rights are judged when the engine reads, not when the label was changed, so an account that lost admin rights since no longer counts. An issue whose label events cannot be read is not taken that pass.

`set-aside` and the priority labels (`priority:high`, `priority:medium`, `priority:low`) count the same way: only an admin's last change to each counts. A counted `set-aside` keeps an item the engine has not taken yet out of its line (`engine once #N` refuses it with reason `set-aside`); once the engine holds the item, the label has no effect where `engine-takes-wider` is absent; where it is on, an admin's `set-aside` on a held item is a stop that keeps `ready`: the engine closes the question and the pull request, removes the item's branch, releases its claim and replies once, and the session lane's queue takes the item at its next pull. A counted priority orders a repository's line only while `/set priority-first on` is in force there, and the highest wins when more than one counts (#6816).

`edit-left` counts the other way round (#7019). It is the engine's own label, put on after an accept that left an edit on GitHub for the maintainer, and it counts only while its newest change is a put-on by the engine's login: a person who puts it on, or puts it back after taking it off, does not make it count. While it counts, the engine's verdict for the issue is `waits` with reason `edit-left`, whatever the setting line says, and `engine status` lists the issue under "yours to do". The maintainer clears it by closing the issue or by taking the label off.

So whatever is done under the app's login, whoever did it, is never an answer or a grant. To answer or stop an item, the maintainer acts under their own login. The permission GitHub reports for the bot may be `admin`, and nothing rests on it: the test is the login. A pull request a hub job closes is no `stop`, and an issue the hub closes for a withdrawn inbox item is a close under the engine's own login, which the engine never reads as one.

Before the card says `engine: on`, run `node plugin/bin/engine.js check` in the repository's checkout. Its identity block, printed before the backlog rows, shows the login and the token's source, what the token reaches, the engine's own permission as a commenter reads it, whether a rule stops a merge to main or a write to the claims branch, and whether a test command can read the token. Every line should end `ok`; the steps for each other answer are in `docs/journeys/check-who-the-engine-is-in-a-repository-6458.md`.

## A machine with no hub

This is the path of the released engine, kept for a machine with no hub. It is not the maintainer's machine. Whoever runs it keeps a fixed token in the login keychain under the item `claude-tweaks-engine-github` and chooses nothing; `engine status` then says `github: {login} · fixed token from the keychain`. The hub cannot be chosen while that item exists. Never put the token in a file inside a repository, in `.claude-tweaks/`, or in a shell profile that is committed anywhere.

The account or app behind the token gets **write** access to `{owner}/{repo}` and nothing more: no **admin** rights on the repository, and no organisation scope (no organisation-level role, token scope or app installation beyond the one repository). The engine's commands take their token from this one place and remove every token variable of the surrounding shell before they call `gh` or `git`, so no command acts as the maintainer unless the maintainer stores their own token there. Verify the permission before the first item. The collaborator role GitHub shows for the identity must read `write`:

```
gh api repos/{owner}/{repo}/collaborators/{identity}/permission --jq .role_name
```

Any other answer (`admin`, `maintain`, `read`, `triage`) means the grant is wrong: fix it in the repository's collaborator settings and run the check again. The check reads `.role_name`, not `.permission`: the older `.permission` field folds `maintain` into `write` and `triage` into `read`, so it cannot tell a maintain grant from a write one.

When the identity is a GitHub App rather than an account, it is not a collaborator and this check does not apply. Check instead, in the app's settings, that its installation is limited to the one repository, with Contents, Issues and Pull requests write permission, Actions read permission (Merge reads the pull request's CI run, its jobs and their logs), and no Administration permission.

The loop does not run under a fixed token whose login has admin rights in the repository: it takes nothing there and `engine status` says why.

## The Dispatch app

On the hub path the identity is the Dispatch hub's GitHub App (in the examples here `dispatch-hub-5098`, whose bot login is `dispatch-hub-5098[bot]`). Nothing new is created on GitHub for the engine: the app is installed on the organisation or account that owns the repositories, and the hub asks GitHub for an installation token narrowed to one repository and the six permissions of the table above. The app holds `administration` and `actions_variables` for the hub's own work, and has no `workflows` permission at all; the token the engine gets never carries any of them. If the engine says the app is not installed for an owner, install it on that organisation or account in GitHub's settings. Suspending the app's installation on GitHub cuts every token of the app at once, and stops the hub's own work there too.

## Enrolling a repository on the hub

A repository gets a token only when two things hold: it is enrolled on the hub under the app's installation, and it is on the engine's list on a machine where the hub was chosen. Enrol the repository on the hub (the hub's own enrol step, once per repository), then type `engine check` or `engine once` in its checkout: that puts it on the engine's list, and within a minute the agent brings its token. Any machine enrolled with the hub may ask for any repository enrolled there; the engine's list and the choice of identity decide what a machine asks for. A repository is taken off by removing its line from `repositories.json`, after which the agent stops renewing its token. If `engine status` says a repository is not enrolled on the hub, enrol it there, or remove its line.

## A push GitHub refuses

The app has no `workflows` permission, so GitHub refuses a push that changes a file under `.github/workflows/`. That is the same for any identity without that right, and it is wanted: a pushed workflow change runs with the repository's secrets before anyone has looked at it. Four facts follow.

- The refusal is a setup wait at the step that pushes, and its line carries GitHub's own reason, which names the file and the missing right, and ends by pointing here. Its event has no `cause: credential`:

```
setup: push of item/6512-1 failed: refusing to allow a GitHub App to create or update workflow `.github/workflows/test.yml` without `workflows` permission. See docs/engine-setup.md, "A push GitHub refuses".
```

- The engine's identity is not given the right. Do not add `workflows` to the app to get past one item.
- The item is ended by removing its grant. Waiting does not mend it.
- Because the push was refused, the item's work is only in its folder on the machine, `items/{item}/work` in the engine's folder. Copy it from there first, then end the item. Until it is ended the item holds its repository's one place, so the next item there stays queued. Such an item costs one worker run before it is found.

## Items that cannot be finished

An item held by an engine that is gone (a machine taken off the hub, a machine that will not come back, an identity that cannot be put right) is let go by hand, in three parts. (a) Release its claim: remove `claims/issue-{n}.json` on the repository's `claims-registry` branch, or write a released blob in its place. Removing the blob frees the claim, but it writes no tombstone and posts no release comment, which the engine's own release does. (b) Remove the `bot:in-progress` label from the issue; the engine's release removes it, and nothing else does. (c) Remove the item's folder, `items/{item}`, from the engine's folder, after copying anything wanted from `items/{item}/work`. Do this only when the item cannot be finished or stopped under the identity it was started with: a claim made by this machine is its own, and one made by another machine is released by hand.

## Taking a machine off

1. Stop the machine's items first.
2. Revoke the machine's hub token on the hub, or retire the machine. The hub answers 401 to the agent's next ask, so no new token is minted, and the agent's report says `refused`, `unauthorized`.
3. The token the machine already has runs out within the hour. The hub does not revoke it at GitHub, because it kept no token to revoke.
4. The engine on that machine then waits, with the line for `unauthorized`. It does not go to the keychain.
5. Items the machine still holds are let go by hand, as for any machine that is gone: see "Items that cannot be finished".
6. To cut every token of the app at once, suspend the app's installation on GitHub. That stops the hub's own work on GitHub too.

## The weights file

The engine counts a worker's tokens by model and turns them into points with `weights.json`. The maintainer writes it into the engine's folder (`$CLAUDE_TWEAKS_ENGINE_DIR`, else `~/.claude-tweaks/engine`) from the token measurement in `docs/engine-setup-measurements.md`, in the shape of `plugin/engine/examples/weights.json`. Re-measure and rewrite it after a Claude Code upgrade changes the fixed load. The deputy (#6815) reads the same file for its day's points, and a medium item's acceptance question prints its points from it (`points not known` without a readable file, #7025). The deputy is off by default; the maintainer switches it on in a repository with `/set deputy on rule 1` on the Engine settings issue, or with `/set deputy drafts rule 1` (#6956) for the middle level, where it writes its answer into the question and carries nothing out, and the engine's report tallies what he did with the drafts. Without a readable `weights.json` it neither answers nor drafts, and the hold is asked as usual. A rewrite gives the file a new `measured` date, and the engine's report reads the bar only against a baseline weighed with the same date: after a rewrite, run the baseline again (below), or the report shows `the baseline was weighed with other weights` and no verdict.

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

### The medium baseline

The medium route's bar needs the same measure for `size:medium` records: the median points per merged `size:medium` record of the session lane, counted by the same rule as above. Run it before the first switch-on, from the checkout that will carry the file:

```
node tools/engine-baseline.js --size medium
```

It takes the same `--archive`, `--config-dir` (once per account's config folder) and `--engine-dir` options and reads `weights.json` from the engine's folder, but it writes `plugin/engine/baseline-medium.json` into the checkout it runs from, and the maintainer commits that file. It exits 1 when no merged `size:medium` record qualifies. Only record and PR numbers, dates and points are kept in it, no session ids, transcript paths or token counts. A thin result (under ten records) is still committed; its `thin` field says so. If `weights.json` is rewritten before the switch-on, measure again, because the file records the weights' date and the engine's report, from the release that prints the medium route's bar, reads it only while that matches.

## What the report prints by route and for the door

Once the wider route is on in every repository the engine serves, `engine report` prints blocks of its own after the "credential waits" line, over a window of its own that is printed in the first of them: `by route · since the setting was merged in both repositories, {date} (medium items from {date} counted)`. Everything here is read; nothing is written. The window starts at the later of the two merges of the setting line `engine-takes-wider: on` into `.claude-tweaks/policy.yml` on main, and ends 28 days on or at the 20th medium item the engine merged, counted from the earlier merge, whichever comes first. Medium items merged between the two merges count in the medium column. A merge's time is the date of the commit on main that first held the line, which is the time the pull request was merged under squash merges. With the line merged in one repository only, the report prints the one line `the wider route is on in {repository} since {date}; the window opens when it is merged in the second repository` and none of the blocks; with it in none, `the wider route is not on in any repository`; with a merge that could not be read, `the setting's merge could not be read: {reason}`.

Where each number comes from:

| Block | Source |
|---|---|
| Merged by the engine, taken, given back, median points, spend, questions per merged item, waiting now, ceilings, dearest, cache | the engine's events (`events.jsonl`), weighed by the report's own weights; the small column from the later merge, the medium column from the earlier |
| Merged by the session lane, `an older release`, `given back` | GitHub: the issues closed as completed, sized `size:low` or `size:medium`, whose closing pull request merged and that the engine did not merge (one paged GraphQL search per repository); `an older release` is the claim's release read from the claims branch against this engine's |
| The baseline row and the bar | `baseline.json` in the engine's folder and `plugin/engine/baseline-medium.json`, read only while its weights date is `weights.json`'s and its rule is the installed plugin's. A missing file prints `no baseline for a medium item yet; the bar is not readable`, a refused one `baseline-medium.json is not valid ({reason}); the bar is not readable`, a thin one `the baseline is thin: {n} records; the bar is not readable` (the small column's bar is read only under the same rule as the measure block's: weights present, the baseline not thin and weighed with today's weights); either way the bar and all-in rows print no verdict |
| Scoring, all of it | `plugin/engine/scored.json`: every entry of every route, history first, labelled by its route, the items its runs scored, its attempt and its run count. The all-in row adds the medium items' building, the scoring and the given-back medium items at the baseline median, over the medium items the engine took that either lane merged, against half the baseline median. After the window's end the block still prints and the row has no verdict |
| The door | the engine's `given-back`, `refused`, `sent-back`, `held` and `decided` events, the session claims on the claims branch (the wait for a session pull), the issue history of the items stopped while held (the `set-aside` label, counted as an admin's last change of it), and the open issues labelled `edit-left` |
| Yours to do, main failed in the engine | the `waiting` and `cleared` events of a failing base and `bases.json` (its `fixRuns` rows: `points not recorded` when none carries a number), the failing-base issue found by the marker in its body, and the time it was labelled `ready` |
| The "engine sandbox" check | the first commit on main whose `engine-test-step.yml` holds the job, the workflow's failed runs in the window, and the bases `bases.json` records as passed on this machine (`lastPass` and `passes`) |

A source the report cannot read prints `not read ({reason})` in place of the figures that need it, and every other row still prints. The reads are one paged call per repository for each kind, and every call is a read the engine's six permissions already allow: `read the history of a file on main`, `search closed issues and their closing pull requests`, `read the claims branch`, `read the claim`, `read the history of an issue`, `list open issues`, `search issues` and `list the runs of a workflow`.

## Scoring the briefs on the replay set

Before the engine's first item, score its briefs, process data and short convention documents on past items whose outcome is known (#6390). Score them again after any change to one of them: the scoring stamp test fails until you do. Keep the replay set outside every other repository (the builder refuses one inside any checkout of this one). It is one folder per item, named by the issue number and holding `issue.md` (the issue text; its first `# ` heading is the title), `base` (one full commit id of this checkout, the state the item was built from) and `merged.diff` (the diff the item merged as). The replay set is its own git repository in your own workspace; the 17 small items and the 12 medium items live in it, and every change to it is committed there. An item folder may hold a `size` file (`medium`); a folder without one is a small item. `node tools/engine-replay-set.js {replay set}` builds the medium items by the rule fixed on 2026-12-11 (its `--before` and `--count` defaults), never rewrites a folder, and writes `rule.json`; a different rule in an existing `rule.json` is refused, so a rule change means a fresh replay set, and a rerun that no longer chooses a folder already in the set stops with nothing written. Read its list before the first score. Each item is built, tested and reviewed by the engine's own steps in a throwaway clone at its base, and nothing is pushed. The clone holds `refs/remotes/origin/main` at the base, as the engine's clone of the default branch does, so the card's `tests.affected` makes the engine's own test selection from the base. A failing test the unchanged base fails too is excused rather than held, and the line names it in `excusedTests`; a failure the item introduced is never excused (the journey below). It runs only on a platform the engine's sandbox was proved on (`docs/engine-setup-measurements.md`). Run:

```
node tools/engine-replay-score.js {replay set} [--route {name}] [--items small|medium] [--wider]
```

`--route` names a route in the process data (it defaults to the small route) and `--items` picks the items by size. `--wider` hands every Build the admitted plan's wider setting, so the builder's input carries `plugin/engine/briefs/needs.md` (the Needs lines, #7016) after the brief, as the engine does for a record that takes the wider route; without it the brief is as it was. It may be given once. An item's size is the word `small` or `medium` in an optional `size` file in its folder; with no file it is small. `--items` defaults to the route's own size, any other route needs an explicit `--items`, and another word exits 2. An item whose size is not known (a folder name that is no issue number, or a `size` file that holds another word, `size holds neither small nor medium`, or cannot be read) is in no selection: it prints its not-run line, is not counted in the selected total, and still blocks the stamp and makes the run exit 1. Each item prints one JSON line, and each now passes or fails: the rule, with the trips back to Build, is in the journey below. After the last line the score block prints on stderr. Compare the lines against the previous run's lines, which you also keep outside the repository. The harness judges each item's route by a fixed rule but gives no verdict on whether the change is good, so a cheaper brief that finds less shows up only in that comparison. When every item ran, the run is written into the route's own stamp in `plugin/engine/scored.json`: there is one stamp for each route, and a run on the same files adds a run to it, so a run cannot be thrown away. A run on changed files starts a new stamp. A route with a bar in `plugin/engine/bar.json` (today the medium route) needs two runs, one after the other, until one of its stamps has met its bar, and one run after that; a reader recomputes the verdict from the bar every time. `--wider` changes what the builder is handed and nothing about the stamp: a run with it adds to the route's stamp as a run without it does. A change to a brief that reaches the small route, such as the Needs fragment, is scored in both forms, the default run and then the run with `--wider` last, so the stamp's last run handed builders `needs.md`. The medium route may spend at most `attempts` (3) scored attempts before the first switch-on: a fourth is refused before anything runs, with `The medium route has had its 3 scored attempts and met its bar in neither. Medium items stay with the session lane in this order.` and exit 1. The medium route is compared with the small route's last run on the medium items, so score `--route small --items medium` first; a medium stamp started without it is under its bar (`the small route has not been scored on the medium items`) and still spends an attempt. That comparison run does not clear the small route's stamp test: a small stamp holding only runs on medium items fails until the small route is scored on its own items. `--route medium` replays the plan station before Build: the planner writes `plan.json`, and a plan end other than `written` (`ceiling` or `too-large`, or no valid plan in its tries) ends the item there as a fail, named `the plan station ended at {state}`. As in the engine (#7203), a planner title over 120 characters that is the reply's only fault is shortened and costs no try, and a refused plan or split try hands its reasons to the next try's visit. The medium run's models carry the small route's implement tier under the medium route's, and its points add the plan's tokens under the write tier's model. Then the engine's own plan check runs (#7022): a task whose build visit would not fit is split by a planner visit, at most `limits.medium.splits` times, a plan that leaves a done-when line uncovered or names no file for a task sends the planner back once with what it missed, and a written plan the engine would give back at Plan (too large, a path the door refuses, a need no engine worker may meet) fails the item as `given back`, its line carrying `givenBack` and `givenBackWords`, the words the engine's give-back act is handed for that verdict. A replan's tokens count with the plan's, and a split's under the split step's model. Then Build runs one task a visit (#7023): a fresh `build.task` worker builds each task in plan order, the card's `tests.affected` runs after each, and a failing task test is a trip back for that task, at most 2 for a task and 8 for the item, past which the item is held (scored on the tree it left, its `held` naming the task); a visit that does not fit or ended at the context ceiling is split by a planner visit, or, with no split left, the item is `given back` as large (the line again carrying `givenBackWords`: a Build card's `Needs:` give-back carries none); a task whose two tries both ended on a partial card is split too, the card's `Open:` text handed to the split as `work-left`, and with no split left the item is held as before. When every task is built the whole change is tested once before Review. Review then reads the change as the engine does (#7024): sized in tokens beside the brief, card, plan and open findings, read whole when it fits and otherwise cut at whole files in the diff's order, never held for its size, and with no room for the first file no Review worker starts. Each open note becomes a task of its own, one trip of the item each, all or nothing against `limits.medium.tripsPerItem` (with too few trips left for every note, no note is made a task and the item is held with the engine's Review hold words), and once the note tasks are built and tested each note's fix is read on its own, at most `limits.medium.fixReads` times. A run without `--route medium` builds as before, in one visit. A route with no row in the stamp table prints its score and writes no stamp. The stamp test says, in four lines, what changed and which route, the command to run, whether the last stamp met its bar (`met its bar: one run`, `is under its bar: two runs` or `has not met its bar yet: two runs`, with about how many points it costs) and that the tool writes the file and it is committed to the pull request. A `bar.json` that is there but does not parse stops the tool with exit 1 and fails the stamp test with a named line. Commit the stamp with the change it scored. If `scored.json` cannot be read or parsed, the tool refuses to score over it: restore it with `git checkout -- plugin/engine/scored.json`, then score. A run where any item could not run writes no stamp and exits 1, naming each such item and its reason. An issue over Build's material limit for the route is not such an item: no Build worker starts, as in the engine, and the item is scored as a fail whose line carries `overLimit` (`issue is {size} characters; the limit is {limit}`) and `failed: the issue is over the material limit (…)`; it counts in the selected total and does not block the stamp, so `--route small --items medium` scores every medium issue the small route cannot take. The scoring line's keys and every reason an item cannot run are in `docs/journeys/score-the-briefs-on-the-replay-set-6390.md`.

## Switching the loop on

The project card ships `engine: off`, and `merge-grants-from: 9999-12-31`, a date later than any grant can be, so every grant to merge is asked at Merge until the loop is on.

When the identity, the weights file and the baseline are in place, and the briefs are scored, edit `.claude-tweaks/project-card.yml`: set `engine: on`, and set `merge-grants-from` to that day (`{YYYY-MM-DD}`). Grants given on or after that day may merge without asking; earlier ones are still asked.

Make the change through a pull request a human merges. The engine guards its own files in code, whatever the card's `guarded` list says: the card, `plugin/bin/engine.js`, `plugin/bin/lib/engine/**` and `plugin/engine/**` are added to the card's list at Merge, so a pull request touching any of them is held for a human answer, and a merge-sensitive-paths check holds the pull request for review too.

The loop is `engine run`. Until the machine agent starts it at login, type it in a terminal that stays open: it works the repositories on the engine's list (any `engine` command typed once in a checkout adds that repository) whose card on main says `engine: on`, and a loop typed by hand never exits for a new plugin version (`docs/journeys/run-the-engine-loop-6393.md`). The machine agent starts the loop with `CLAUDE_TWEAKS_ENGINE_WATCHED=1`; only such a loop exits (code 0) at a step's end when the installed plugin version changes, so the agent can start the new one.

A worker that cannot log in (its account is signed out) makes the item wait on that account, as a setup wait that names it, and the try is not used. While that wait stands the loop admits no new item, because the fault is the machine's and a new item would meet it too, and `engine status` says `not admitting new items: a worker could not log in on account {account} ({owner/name}#N)`. The loop tries the waiting item again on the next cycle, then backs off while the login still fails (a minute, two, and so on, at most every 30 minutes), and the wait ends by itself once a later worker logs in. A wait whose item folder holds no readable checkpoint stops nothing. To fix it, sign that account in again: run `claude`, then `/login`, for that account.

## The comment on a settings pull request

A running engine comments once on a pull request that adds or removes the line `engine-takes-wider: on` in `.claude-tweaks/policy.yml`, and replies once after the merge. The comment comes before the merge, so the person merging has the facts in front of them. It says which direction the pull request switches the wider route (on or off), what the stamp of the engine's own plugin release says about the medium route, the door over the repository's granted, ready medium items as they are today (the engine's, the session lane's by reason, those that name no key files, those that wait or are claimed, and how many of the engine's will stop at Merge on a guarded path), when the session lane last claimed an item there, who pulled the queue in the last 7 days by the plugin release written on each claim, and, when the line goes on, a warning if a session on an older release is still pulling and the state of the measure's count. A claim names no account or machine. The comment ends with a marker the engine reads, so a pull request gets it once however often the loop passes.

After the merge the engine replies once. A pull request that turned the line on gets the reply that the wider route is on from the merge: when the measure's four weeks started, or, when other repositories have not switched it on yet, that the weeks run from the same merge in them. A pull request that turned the line off gets the removal form: the engine finishes the items it holds and takes no new medium item or part.

Which pull requests count: one whose own change to `policy.yml` (GitHub's patch, against the merge base) adds or removes a line naming `engine-takes-wider`, and whose base and head then read the line differently. A pull request that edits `policy.yml` for another reason gets no comment, even when its base has moved past a merge that added or removed the line. When GitHub gives no patch for the file (a binary or very large diff), the base and head alone decide. Only a pull request into the repository's default branch is read, since the engine reads the setting from the default branch; a pull request into any other branch gets no comment and no reply. The line counts as on only with `engine-takes-small: on` beside it, as the engine itself reads the setting. The reply compares the merge commit with its first parent. A squash merge and a merge commit are read exactly; a rebase merge of a pull request with several commits, whose line change sits in an earlier commit than the last, gets no reply.

The pass only reads and comments. The engine never merges, reverts, edits or blocks a settings pull request, and runs nothing from its head: the head's `policy.yml` is read as text on the base repository at the head's commit, so a pull request from a fork is read on the base repository and the fork is never touched. With no engine running there is no comment. The pass keeps its own memory in `setting-prs.json` in the engine's folder (see `docs/engine-files.md`); a lost file costs a re-read, not a second comment. The token needs nothing beyond the six permissions the engine already has: it reads contents and pull requests, and its one write is a comment on an issue.

## The sandbox proof

When `engine run` starts, it tries once to read the engine's GitHub token from inside a test command's sandbox. On the hub it reads one byte of the engine's identity file (`engine check` reads the repository's token file). On the keychain it asks for the item without its secret; an item outside the login keychain makes the try "could not be tried". It prints nothing.

If the sandbox denies the read, the loop works as usual. If the read succeeds, or the engine cannot make the try, the loop takes no item. It writes one setup wait, and `engine status` shows it with this remedy: `Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.` The loop then idles. It still stops on a signal, and for a new plugin version when it is watched. It makes no GitHub call.

To fix it, run the sandbox proof from a checkout:

```
node tools/engine-sandbox-proof.js
```

Then follow `docs/journeys/prove-the-engine-sandbox-again-6383.md`. Start the engine again when the proof passes. The loop tries the read only at its start, so it does not notice a fix until it is restarted.

With no flag, the proof runs the legs its verdict is judged on and nothing else. It does not run the repository's own tests. That default run is what a change to the sandbox or to a launch needs.

The proof has an install leg, which runs the same `runInstallCommand` the Test step runs, in the same install sandbox and behind the same proxy. These flags concern the repository's real affected command, which runs only when one of them is given:

- `--repo {clone source}`: clone this repository instead of the checkout. It needs `--affected`.
- `--ref {commit}`: the commit to clone; default the source's HEAD.
- `--install {command}`: the install command to run before `--affected`, as a card's `tests.install` would.
- `--real-only`: skip the attempt legs and run only the real launches.
- `--real`: after the judged legs, also run the project card's `tests.affected` in a clone, through `runTestCommand`. Its result is reported and changes no exit code. For this repository that command is nearly the whole suite and takes minutes on every core, so add it only when a record's acceptance names that measurement.
- `--affected {command}`: the same, with this command in place of the card's.

CI's `engine sandbox (macOS)` job runs `engine sandbox` itself, the card's baseline command under the profile, on every pull request (see "The sandbox check" below), so a change that breaks the Test step goes red at its own pull request.

A machine with neither a hub identity nor a keychain item has no token to read. The loop makes no try there and runs as usual.

## The sandbox check

`engine sandbox [--last-green <release>] [--command <cmd>] [--log <file>]` runs a checkout's whole test set the way the engine's Test step runs it, under the engine's macOS test sandbox. Type it in the checkout, at its root or in any folder under it. It needs no engine folder, no hub and no GitHub call, and it is the same run the `engine sandbox (macOS)` check makes in CI.

It clones the checkout standalone at its HEAD (uncommitted edits are not tested) into a temporary folder whose path is as long as an engine item's, reads the project card from that clone, and runs the card's `tests.baseline` through the Test step. `--command` runs that command in its place. A missing or invalid card exits 2 even with `--command`. `--log` writes the test command's output, then every printed line, to the file. `--last-green` names the engine release of the check's last green run, so the release line can say whether the release changed.

It prints:

- The verdict line: `engine sandbox (macOS) · engine {release} - passed` or `- failed`.
- The release line: the default branch has no earlier green run, the last green run used this release, or it used another release, which "may be the cause".
- When the command passed but its output reports failing tests, a line saying so. That run fails.
- When tests failed and the output is `node --test` output (TAP or spec), the failing tests, at most ten to a list, each with its file, name and first failure line. When the card's `tests.affected` takes files, each failing file is run once more outside the sandbox, and the tests fall into three lists: those that pass in the ordinary test job and fail under the sandbox ("pass in the ordinary test job" means the file passes when run alone outside the sandbox on the same machine), those that fail outside it too, and those that could not be run again. Any other output, and `node --test` output that names no failing test, gets its last twenty lines. A test whose rerun failed shows why after its failure line, as `(rerun failed: …)`.
- When a test fails, a hint on writing tests without what the sandbox refuses, and where a suite that cannot be is listed.
- The guard check: the settings file, `.claude-tweaks/policy.yml`, and every list the card's test commands name after `--exclude-from` must be in the checkout, in `merge-sensitive-paths` and on the card's guarded list. A miss prints a line and fails the run even when every test passed.

Text printed shows the temporary folder as `<clone>`, the checkout as `<checkout>` and the home as `~`. The temporary folder is removed when the run ends.

Exit codes:

- It exits 0 when the tests passed and the guard check held.
- It exits 1 when a test failed, a signal interrupted the run, or the guard check missed.
- It exits 2 for a usage error, a card that is missing or invalid, a platform other than macOS, or a setup fault: the clone, the install or the test command could not run, the sandbox could not start, or the `--log` file or temporary folder could not be written after a pass.

## The engine sandbox check

The check is the job `engine sandbox (macOS)` in `.github/workflows/engine-test-step.yml`. It runs on every pull request, on main after every merge, daily at 04:17 UTC and by hand. It runs `node plugin/bin/engine.js sandbox` from the pull request's own tree, passing `--log` and, when the lookup below finds one, `--last-green`, so a change to the sandbox, the card or the lists of skipped suites is checked by itself.

The workflow only calls the command. It holds no test list and no sandbox rule, and `tests/engine-sandbox-workflow.test.js` enforces that.

To fill `--last-green`, the job lists main's green runs, skips the ones a pull request made (a fork's pull request from a branch named main would otherwise match), and downloads the `engine-release` artifact of the newest. The artifact is uploaded only by a green run on main, so a red run on main uploads nothing and the next run compares against the last green release. A missing, expired or unreadable artifact, or a failed lookup, means the command runs without `--last-green`; the lookup never fails the job.

The check is required in main's branch rules from the merge that adds it. Making it not required is the way back, and it is the maintainer's call.

When it goes red after a runner or image change with no repository change, read its output first. Fix it by rewriting the test or by listing the suite under a known cause, never by widening the sandbox. A flaky test is fixed, never listed. Until it is fixed, whether to make the check not required is the maintainer's call.

On main, a run in progress is never cancelled. A run still pending when a newer merge's run joins the group may be superseded by it, and that newer run tests a main that contains the older merge. A pull request's run in progress is cancelled by the next push to it.

The name is pinned. Renaming the workflow, the job id or the job's display name `engine sandbox (macOS)` orphans the required check: it then waits forever for a run that never reports.

### The first run

The changed workflow first ran on 2026-12-13, on pull request #7088's head `27fb934` (run 49071181789, https://github.com/thn-inc/claude-tweaks/actions/runs/49071181789), on the runner image `macos-26-arm64` version 20261207.0551.1. It passed: `engine sandbox (macOS) · engine 6.196.0 - passed`, with no failing test, so nothing was rewritten or listed. The tests #6469 and #6933 named ran in it and passed on CI's machine; #6933's real-`ps` case is already listed as `tests/bin-lib/lane/watcher-real-ps.test.js`. The run took 61 min 24 s, so `timeout-minutes` is 125, twice that rounded up to the next 5 minutes.

## A repository's dependencies

A test command runs in a sandbox with no network, so a repository whose tests need installed packages must say how to install them. Set `tests.install` in `.claude-tweaks/project-card.yml` to a frozen-lockfile install:

```
tests:
  install: pnpm install --frozen-lockfile
```

For a workspace in a subdirectory, use `pnpm -C {dir} install --frozen-lockfile`. The value takes the character rule of `tests.affected` (`docs/engine-files.md`).

The Test step runs the install on the committed tree, before the test command. It then restores the tree again, so a tracked file the install edited does not reach the test, and runs the test command with the package manager home the install used readable and `PNPM_HOME` set. The package store and that home are made for each Test step, in `<item workers folder>/test-packages-<hex>/{store,home}`, and removed after the test command; nothing is shared between steps or items, so each dependency-backed Test step installs cold. Measured on Dispatch, that is 24 to 25 seconds per dependency-backed Test step, against 6 to 18 seconds with a shared store. An install that fails or cannot start is a setup wait with one line, never a test failure. A stopped install is interrupted. An install that moves HEAD or the index is a `tree-moved` fault, the same as a test command that moves them, and the item stays at its checkpoint.

Build runs the same install, once per Build visit before its first worker, into a folder of its own that both tries share and that is removed when Build ends (#6705). The worker's test command reads that package manager home with `PNPM_HOME` set to it; the user's own `PNPM_HOME` never reaches the worker. Build ends for the folder when the item leaves Build, when a new Build visit begins (a trip back, a process change), when the working copy is cloned again, and when the engine's pass over the item returns; a wait between the tries (an account pick, the material limits, an unaccounted process) returns that pass, so the next launch installs again. A failed install is a setup wait at `build · implement` (`build · task` on the medium route, #7023) with the install's line, and no try is used. A stopped install is interrupted, an install its runner stops for silence counts as a silence, as the Test step's does, and an install that moves HEAD or the index is a `tree-moved` fault. A dependency-backed item therefore installs at least twice, once for Build and once for Test; a trip back, a wait between the tries and a later engine run each add one. No engine Build install has been timed on its own: two scratch installs of Dispatch took 16 and 22 seconds (the second into a fresh folder, over the first's `node_modules`), and a Test-step install takes 24 to 25 seconds, as above. With the install, a Build worker's affected test command ran one Vitest file in 4.17 seconds (`docs/engine-setup-measurements.md`).

What the repository owes:

- **Pin the package manager** with `packageManager` in `package.json`. The install fetches the pinned version through the registry into the step's own package manager home (Build's or Test's, `<item workers folder>/test-packages-<hex>/home/`), beside its package store (`.../store/`). Neither is the user's own.
- **Keep every package on the npm registry.** The install runs behind a proxy on 127.0.0.1 that admits `registry.npmjs.org:443` and nothing else; any other host, and plain HTTP, is refused with a 403. A package that downloads a binary from another host in its build script fails the install.
- **Expect build scripts to run.** They run inside the install sandbox: the test profile, plus writes to the step's package store and home and to pnpm's three `/private/tmp/pnpm-*-{uid}` folders, and outbound to the proxy's port alone.

Two residuals follow from that sandbox, and the proof does not remove them. First, the three `/private/tmp` folders are fixed whatever `TMPDIR` is. The install sandbox may create, remove and replace entries in them, links included, and every pnpm the user runs, unsandboxed, uses those same folders. What that does to the user's own pnpm beyond holding its locks (a denial of service) was not probed. On 2026-12-04 the folders held only empty `.lock` files (`pnpm-store-operation-locks-<uid>`), and `pnpm-dir-locks-<uid>` and `pnpm-modules-swaps-<uid>` were empty between operations. Second, the registry serves whatever a lockfile names, so a lockfile is trusted as the repository's own.

The store and home are per Test step because a shared pair can be altered by a build script in a way pnpm does not detect. Measured on 2026-12-04 with pnpm 12.21.0: changing a file under the store's `v11/files/` was detected (pnpm refetched it); changing the same package's copy under `v11/dir-clone-cache/` was not (a fresh clone's `node_modules` got the altered file); and changing the pinned pnpm's own files under the package manager home was not (pnpm does not verify its own copy, and every later install and test command runs it).

Only pnpm was measured, on 2026-12-04 on darwin arm64, with pnpm 9.15.0 switching to the pinned 12.21.0 and Node 26. npm and yarn get the same sandbox and proxy, and are unmeasured. Before relying on one, run that repository's install and affected command through the sandbox proof: `node tools/engine-sandbox-proof.js --real-only --repo {clone} --ref {commit} --install "{tests.install}" --affected "{tests.affected}"` (`docs/journeys/give-the-engines-test-step-a-repositorys-dependencies-6478.md`).

## The account each worker runs under

With `cc-router` on the engine's `PATH` when the engine starts, the engine runs `cc-router engine account --model <the step's model>` before each worker step (Build, Review and the old merge check) and starts the worker with `CLAUDE_CONFIG_DIR` set to the folder it prints. When `cc-router` answers with no folder (`configDir` null: the primary account, whose folder is the default `~/.claude`), the worker starts with `CLAUDE_CONFIG_DIR` unset, even when the engine itself runs with it set; on macOS a set value selects a different keychain login than the unset default. The step's events, its tally and `engine status` name that account. The engine does not read `allowance.json` on this path, and it never picks another account itself. For Build and Review, exit 3 is a `tokens` wait carrying cc-router's reason, and any other failure is a `setup` wait that names it. The old merge check writes no waiting event: when the pick finds no room or fails, the check does not run, the loop prints `the old merge check waits for an account: {text}` once per change, and it asks again on the next cycle without counting a failed attempt. When it does run, its worker starts under the picked account.

This path needs a `cc-router` that has the `engine account` command (thn-inc/terminal-config#544): one built from terminal-config's `main` at or after #545, merged 2026-12-04. Release v2.12.0 and every earlier release lack it. With an older `cc-router` on the engine's `PATH`, every Build and Review step waits in setup, so install that `cc-router` first or keep `cc-router` off the engine's `PATH`.

The engine looks for `cc-router` once, at its start. Installing it while the engine runs is noticed at the next engine start. Removing it while the engine runs leaves each step waiting with "no longer on the engine's PATH".

Without `cc-router`, workers run under the account the engine was started under, and the `allowance.json` check applies as before.

`engine status` says `account picked per step · last step: {account}` when the running engine picks accounts per step. The engine records how it picks accounts in its lock file when it starts, and `engine status` and `engine check #N` follow that record, whatever their own `PATH` holds. When no engine is running, or the running one recorded nothing (an older engine), they judge by `cc-router` on their own `PATH`, and `engine status` adds `(no running engine has recorded how it picks accounts; judged by this terminal's PATH)`. The account is the one the newest `started` event in `events.jsonl` carries, or `none yet` when no step has started.

## What waits for the session lane

`engine status` ends each repository's "not with the engine" block with one line, and under it a block of its own, `waits for the session lane's next pull · {owner/name}`, for the items the door leaves to the session lane: open, `ready`, granted and not claimed. An item waits since the latest of three times: the `ready` label was last put on, the grant, and the give-back. The block counts the items, names the oldest with the door's reason (`given back at Plan` for a readable give-back) and how long it has waited, and says when a session last claimed an item here. That claim is the one with the newest `claimedAt` among every claim on the `claims-registry` branch in the last 7 days, read from the branch's history, with the release it was made under. When there is none it says `no session has claimed an item here in the last 7 days`. The block is one line ending `   none` when nothing waits. When the issue list was cut at the fetch limit, the block (like the "not with the engine" block) ends with the list-stopped line, so with nothing found it is two lines. The last-claim read costs one list of the `claims-registry` branch's commits plus one read per claim written in the last 7 days, so on a repository with many claims `engine status` takes noticeably longer (tens of seconds) while items wait; it reads nothing when no item waits.

The "not with the engine" block carries a one-line summary of the same, which never names a release:

```
  waits for the session lane's next pull     3 · the oldest #5302, 26 h · the last session claim here 31 h ago
```

It reads `none` when nothing waits, and ends `· no session claim here in the last 7 days` when there is no claim. When the claims cannot be read it keeps the count and the oldest and ends `· the last session claim here could not be read`, unlike the block, which becomes its heading plus the could-not-be-read line.

The release matters: a session on a release older than the engine's leaves every small item to the engine, so an item the engine gave back or newly refuses would wait with no lane. When the last claim came from an older release, the block names it, and a claim with no recorded release counts as older (`no recorded release`). A claim from the engine's own release or a later one blames no older release.

```
waits for the session lane's next pull · acme/widgets
  3 items · the oldest: #5302, given back at Plan, 26 h ago
  the session lane last claimed an item here 31 h ago: #5288, from plugin 6.199.0, older than this engine's 6.201.0
  A session on that release leaves these. The engine starts no session: a pull is yours to start, or your routine's.
```

A read that fails (the claims or the issues) shows the heading and one `  (could not be read: {reason})` line, and `engine status` exits 1.

## The first day

The steps in order. Each can be checked before the next.

1. The hub is released with the token call. Its part was accepted with a minted token that read a commenter's permission.
2. cc-router is updated on the machine. Its agent writes `github-tokens/report.json` within a minute.
3. The plugin is updated to the release that has `engine identity`.
4. Each repository the engine is to work is enrolled on the hub.
5. The sandbox proof is run on the machine (`node tools/engine-sandbox-proof.js`, above).
6. No engine is running and no item is held.
7. `engine identity hub`. It names the repositories on the list.
8. `engine status` a minute later: one line per repository, each with a token or with what to do.
9. `engine check` in each checkout. On a private repository whose owner's plan has no rulesets, GitHub refuses the rules reads with a 403 that names the upgrade. `engine check` then prints both "may" lines as `the plan allows no rulesets on this repository` and ok, since no rule there can refuse the engine. The same 403 on a public repository, or any other 403, still prints `could not be read`.
10. The identity proof, against the scratch repository (`node tools/engine-identity-proof.js`, below).
11. One named item, `engine once #N`, through to its merge. This is the proof for a branch whose rules could not be read.
12. `engine: on` on the card, and the loop is started.

Steps 1 to 3 can happen in any order. A step left out shows as one line with its way out at step 7, 8 or 9, never as another identity.

### The identity proof

No call of the engine had run under an app's token until the proof tried it, so the table of six permissions is reasoning until the proof has run. `tools/engine-identity-proof.js` is maintainer-side, like the sandbox proof, and ships in no installed plugin. It makes every call the engine's GitHub client can make, once, through that client, with the token the hub minted, and checks that the engine takes its own acts for its own in each spelling GitHub gives. Run it at step 10, and again after a change to the client's call table, to a module that makes a call, or to the hub's six permissions.

It writes to GitHub for real, so it starts only in a scratch repository. Make one and prepare it once:

- Private, enrolled on the hub, and on the engine's list (type `engine check` in its checkout).
- An empty file `.engine-scratch` at the root of the default branch. It is how the repository says it is a scratch one.
- The project card absent, or saying `engine: off`. An engine that is on would take the proof's issue.
- One branch ruleset on the default branch (any rule, for example a rule that blocks force pushes). Without one the proof has no ruleset to read, and prints that read as `answered 404 (no ruleset on the default branch)`: GitHub answered, but nothing was proved, so the call is not counted ok. The proof is still green. If the owner's plan has no rulesets, the repository cannot hold one: the proof prints the rules line as `1/3 ok, 2 answered 403 (the plan allows no rulesets on this repository)`, and is still green.
- One workflow, `.github/workflows/engine-scratch.yml`, on the default branch, whose job is named `scratch` and fails when the pushed commit holds a file `engine-scratch-fail`. The proof pushes one branch with that file and one without, and reads the failing job's result and output. A minimal example:

```yaml
name: engine-scratch
on: pull_request
jobs:
  scratch:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: test ! -e engine-scratch-fail
```

Run it from a checkout on a machine where the hub is the chosen identity, with the scratch repository's name:

```
node tools/engine-identity-proof.js {owner}/{scratch-repo} [--person {login}]
```

The label group also creates the `engine-settings` label twice (the second answer is GitHub's 422 naming `already_exists`, read as ok), edits the proof's issue body and edits the proof's comment, so `create a label`, `edit the body of an issue` and `edit a comment` are proved under the app's token. The `engine-settings` label stays on the scratch repository: no call deletes a label, and creating it is idempotent.

`--person` names the account whose permission the proof reads beside the bot's, as a person's `/answer` is judged; it defaults to the repository's owner. The proof checks before it writes anything. If a check fails it prints one line, `identity proof: cannot start: {reason}`, writes nothing and exits 2. Among the reasons: `github-identity.json` cannot be read or does not validate (both print as `does not validate`, with the cause); the hub is not the chosen identity; `repositories.json` cannot be read, or the repository is not on it; the token file cannot be read, or holds no token; `.engine-scratch` cannot be read on the default branch, or is not there; the project card cannot be read, does not parse, or does not say `engine: off`. A bad command line prints the usage line on its own and also exits 2.

It then prints the token's source and one line per group of calls, and ends (the output of a run against the test suite's fake GitHub, whose app is named `example-app`):

```
github: example-app[bot] · token from the hub · good for 60 min
  read the card, an issue and its history     6/6 ok
  label, comment and ask a question           8/8 ok
  write and release a claim                   3/3 ok
  clone, push a branch and open a pull request  6/6 ok
  find its CI run, read a named job and a failing job's output  4/4 ok
  read a commenter's permission, for the bot and for a person  1/2 ok, 1 answered 404 (nothing rests on the bot's own role)
  read the rules on the default branch        2/3 ok, 1 answered 404 (no ruleset on the default branch)
  close a pull request                        2/2 ok
  squash merge one and close its issue        4/4 ok
  the remaining calls of the client           29/29 ok
  the engine knows its own acts            a comment, a close and a label it made, in every spelling GitHub gave (example-app[bot], example-app, app/example-app)
  every call of the client                    60/60 made
identity proof: green
```

`{ok}/{made} ok` counts the calls GitHub answered as asked. A read GitHub answers with a 404 is an answer, not a refusal, and the run can still be green, but it proves nothing: the bot's own permission read (GitHub may answer 404 for an app's bot account) and the read of a ruleset when the default branch has none are printed as `{k} answered 404` and left out of `{ok}`; each line says why. A person with no collaborator role is an answer too, and counts ok. The sample above is the fake GitHub's, which has no ruleset: a scratch repository prepared as above, with its one branch ruleset, prints `3/3 ok` on the rules line. On a private scratch repository whose owner's plan has no rulesets, GitHub answers the rules read and the ruleset read with a 403 that names the upgrade; the proof counts both as `answered 403`, leaves them out of `{ok}`, and says why on the line. The same 403 on a public repository, or any other 403, is a refusal and fails the group.

A call GitHub refuses is named, with what GitHub says it needs, and the proof goes on with the next group:

```
  read the result of a named job           FAILED: 403. GitHub says the call needs statuses: read, which is not one of the six.
```

A line `FAILED: 403. GitHub refused it and did not say which permission it needs.` is the same defect without GitHub's answer. A group that needs what an earlier failure did not make prints `skipped: it needs {what}`. A call of the client the proof did not make is a failure too (`the proof made no such call`). Exit codes: 0 when every group is `ok` and the last line is `identity proof: green`; 1 when a call failed, or a cleanup step did (`identity proof: {n} call(s) failed: …`, or on SIGINT or SIGTERM `identity proof: interrupted; cleaned up`, or `…; cleanup failed: {steps}`, or an error the proof did not expect, as one line `identity proof: failed: {reason}`); 2 when it could not start; 130 on a second SIGINT or SIGTERM, which stops at once with `identity proof: interrupted again; cleanup was skipped`. A refused call means the six are not enough for that call: report it as a defect of the engine, and do not take an item until a release mends it.

What it leaves on the scratch repository. Whatever fails, short of a second interrupt, it closes its pull requests, deletes its branches (`engine-identity-proof/{stamp}-red` and `-green`) and its label, releases its claim and closes its issues, so nothing stays open or live. A `claims-registry` branch that its claim created is deleted at the end. What stays: the squash-merged file `engine-identity-proof/{stamp}.txt` on the default branch; the closed issues and pull requests; and, when the scratch repository already had a `claims-registry` branch, the proof's released claim file on it. Expect them on the next run. Nothing it prints holds a token.
