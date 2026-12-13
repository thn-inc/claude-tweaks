# The engine's shared files

The engine, cc-router's agent and the hub run in separate repositories and meet through files. This document names those files, says who writes and reads each, and lists the required fields of every shape. The shapes are decided; the values in the example files are only picture. The vocabularies below are pinned equal to the validators in `plugin/bin/lib/engine/shapes.js` by a test, so a change to one without the other fails.

## Paths

| File | Where | Written by | Read by |
|---|---|---|---|
| `.claude-tweaks/project-card.yml` | In a repository, on main | the maintainer | the engine |
| `~/.claude-tweaks/engine/` | The engine's folder on a machine | the engine | the engine |
| `events.jsonl` | In the engine's folder, one per machine | the engine | cc-router's agent, which carries it; `engine report`. The agent sends the file's raw complete lines without reading a line's `kind`, and the hub checks each line on its own and keeps one whose kind it does not know, so a `word` line reaches the hub and costs no other line |
| `edits-left.jsonl` | In the engine's folder, one per machine; add-only, one JSON line `{repo, item, edits, at}` per item whose window after an accept that left an edit closed (#7019): `repo` its owner/name, `item` its issue number, `edits` the checkpoint's `editLeft.edits` (the words as the question showed them, escaped for a GitHub comment) and `at` the ISO time of the close. It is appended just before the item's folder is removed, so the words outlive the checkpoint; a failed append is said on the terminal and the item finishes all the same. A reader skips a line it cannot parse, and an item's newest line wins; no file or a directory in its place is no kept words, and any other failed read (a link, say) is said once in yours to do, the words then read from the comments | the engine (`accept.js`'s `finish`, through `files.appendLine`) | `engine status`'s yours to do, after a kept checkpoint's `editLeft.edits` and before the engine's comments |
| `allowance.json` | In the engine's folder | cc-router's agent | the engine, only when it runs without cc-router; a file with no `reserve` fails its validator, while the engine's reader treats an invalid or missing file as no file |
| `weights.json` | In the engine's folder | the maintainer | `engine report`, the one place points are worked out from events; `tools/engine-baseline.js` once at setup, which weighs the baseline with the same weights through `baseline.js`'s `pointsOf`; and the deputy's day count (`deputy-day.js`), which weighs the deputy's own calls and trips through `baseline.js`' `pointsOf` (a test pins that no other module reads it, #6394, #6815) |
| `baseline.json` | In the engine's folder | setup, once | `engine report` |
| `plugin/engine/baseline-medium.json` | In the repository, guarded data (both guarded lists hold `plugin/engine/**`) | `tools/engine-baseline.js --size medium`, run by the maintainer before the first switch-on and committed | `engine report`, from the release that prints the medium route's bar |
| `base-tests.json` | In the engine's folder; the Test step's base verdicts, `{v, entries}`: each entry, `{repo, base, command, version, outcome, lines, at}`, is one run of the base commit's test command (at most 20 entries per repository, the oldest dropped), keyed by repository, base commit, command and engine version, so a later failure on the same base starts no run; a cached red verdict is read as the first word only: the base is run fresh in the repository copy before a failing state starts | the engine | the engine |
| `bases.json` | In the engine's folder; `{v: 1, repos}`, one entry per `owner/name`: `lastPass` (the last base that passed on this machine: `base`, `at`, `command`, `install`, `machine` with `git`, `system` and `node`) and `failing` (the repository's failing-base state: `since`, `base`, `changed`, `failure`, `lastPassed`, `tests`, `machineThen`, `machineNow`, `mainTestedAt`, `mainHead`, `triedAt`, `lastPassedRun` and `rejudge`), each `null` when there is none. A `failing` whose `failure` is `tests` always holds at least one line in `tests`: a base that failed without naming a failing test holds `not ok - the test command failed and named no failing test`, and an empty or missing `tests` an earlier engine wrote reads as that line and is written back on the next update (#7101). Written atomically; a file that does not parse, or whose `v` is not 1, is read as empty and never written over (#7000) | the engine, through `base-state.js` | the engine; `engine status` |
| `bases/{owner}-{name}/work/` | In the engine's folder; the repository's own working copy, where the base is tested apart from any item (`workspace.baseCopyAt`). It is removed when the repository leaves `repositories.json`, and is safe to delete: the next base test clones it again (#7000) | the engine | the engine |
| `period.json` | In the engine's folder; `engine period` answers and the keep phase | `engine period`, through `period.js` | `engine period`; `engine report`; the old merge check |
| `merge-check-verdicts.json` | In the engine's folder; the one-time old merge check, appended | the old merge check, through `period.js`'s `appendVerdicts` | `engine report` |
| `admission-comparison.json` | In the engine's folder; the two admissions compared before `keep` | `engine period keep`, through `period.js` | `engine period`; `engine report` |
| `lock` | In the engine's folder | the engine process that holds it | every `engine` command |
| `lock.take-{hash}` | Beside the lock, for the moment of a takeover; when a takeover failed it stays until a later takeover settles | the engine | the engine |
| `machine-id` | In the engine's folder, private to the user; this machine's id, a random uuid made once by whichever command comes first and never replaced by the engine. Without it a claim this machine made before is another machine's, and is released by hand | the engine | the engine |
| `claims/issue-{n}.json` | In the repository, on the branch `claims-registry`: v6's claim blob (`_shared/issue-claims.md`), with the engine's additive key `machine` (the `machine-id`) beside `host` (the machine's name, which changes with its network), and `release`, the plugin release of the code that wrote it (#7010; diagnostic only, no lock decision reads it). An engine claim is this machine's when `machine` is its own; one with no `machine` is judged by `host` | the engine (`claim.js`), v6 | the engine, v6's claim tools, which ignore `machine` and `release` |
| `waiting.json` | In the engine's folder; the waits that have started and not ended, so an event is written once per wait; each entry is `{since, event, appended}`, and a credential wait's entry also holds `failedExpiresAt`, the expiry of the token that failed (never the token); a setup wait of a worker that could not log in also holds `login`, the account it could not log in on (#6668); the scope is the item's, or `base:{owner/name}` for a repository's failing base, whose `waiting` event carries cause `base-failed` and whose end writes the `cleared` event; an end first stores the event it will write as the entry's `ending` record, appends it, and only then drops the entry, so a crash between the two finishes the end on the next one; a new reason or cause for the same scope is a new wait, and so is, for a wait started with `replace` (a red base at `test · affected`, and the push waits of the update that brings main in after one, #6572), a changed text or step: the open wait is ended first, so one scope can show two `waiting` events of the same reason in a row | the engine | the engine |
| `requests/` | In the engine's folder; one JSON file per hand-over request, `{repo, numbers}`, and `host` when the checkout it was typed in is not on github.com; an `unchecked` key written by an older `engine once` is ignored | `engine once` | the running engine, which consumes it |
| `named-items.json` | In the engine's folder; the saved list of named items with its position, entries `{repo, number, taken}`, and `host` when it is not github.com; an `unchecked` key written by an older `engine once` is ignored | `engine once` | the engine; `engine report`, read-only, for the host of each repository it reads (#6394) |
| `settings-taken.json` | In the engine's folder, per machine: `{v, repos}`, where each repository's entry is `{issue, taken, pending}`: `issue` is the number of the Engine settings issue in use, `taken` the comment last published for each setting, `{comment, voided, n}` (the comment's id, whether that edited line voided the setting, and how many times this machine has published the setting on this issue, which goes into the event's key so a change back to an earlier line is published again), and `pending` the `decided` set events written here with their keys before they are appended, `[{key, event}]`, so a kill between the write and the append loses none and repeats none | the engine, through the settings upkeep | the engine |
| `pause.json` | In the engine's folder; present while the machine is paused: `{by: 'maintainer'\|'engine', now, at}`, and for the engine's own pause `reason` (`silence`\|`restart`), `cause` (the fault's text), `item`, `host` (the item's host, always written; the retry of the comment builds its client from it), `step`, `commented` and, for a silence, `outputs`. Survives a restart and a login. A file that does not parse reads as a pause | `engine pause`, and the engine for its own pause | every `engine` command; `engine resume` removes it |
| `comment-posting` | In the engine's folder, for the moment an engine posts the self-pause comment: a create-only marker so two starts never both post it. Removed after the post; one a kill stranded is taken over once it is five minutes old | the engine | the engine |
| `liveness` | In the engine's folder; touched every 30 seconds by every engine process, the loop and `engine once` alike, from a worker thread. It is not an event | the engine | `engine status`; cc-router's agent, which treats it as stale after two minutes |
| `repositories.json` | In the engine's folder; `owner/name` entries | the engine | the loop (`engine run`); `engine status`; the engine, to check that its pause comment names a repository it knows; cc-router's agent, which asks the hub for a token for each listed repository |
| `github-identity.json` | In the engine's folder; the identity the maintainer chose, `{v, source, chosenAt}`. No file means the keychain | the engine | the engine; cc-router's agent |
| `github-tokens/{host}/{owner}/{name}.json` | In the engine's folder, under the agent's own `github-tokens/` (0700); one token file per repository, the hub's answer as it came, readable by the user alone (0600) | cc-router's agent | the engine, which removes the file after GitHub answers its token with 401, and only while the file still holds that token |
| `github-tokens/report.json` | Beside the token files; the agent's report, rewritten every pass | cc-router's agent | the engine |
| GitHub credential | The machine's keychain, service `claude-tweaks-engine-github` | setup | the engine; the setup part reads the service name from here |
| `items/{repository name}-{issue number}/` | In the engine's folder, one per item; `{repository name}` is the bare repository name, without the owner | the engine | the engine |
| `items/.gone-{hex}` | In the engine's folder, for a moment; an item's folder, renamed to be removed. One a kill stranded is removed when the next engine starts | the engine | nothing |
| `items/{item}/.gone-{hex}` | In the item's folder, for a moment; a replaced working copy, or a directory a worker left where its card belongs, renamed to be removed. One a kill stranded is removed at the item's next clone | the engine | nothing |
| `items/{item}/.cloning-{hex}` | In the item's folder while a clone is made, then renamed to `work/`. One a kill stranded is removed at the item's next clone | the engine | the engine |
| `kept-streams/{repository name}-{issue number}-{run}/` | In the engine's folder; an ended item's Build streams (`build-*.out.jsonl` and `build-*.tally.jsonl`), copied from `items/{item}/workers/` just before the item's folder is removed: at a changes-requested verdict, when an accept's 7-day window ends, or at an end without a merge. An end without a merge also keeps `work.patch` there (a binary diff from the last commit GitHub holds, the pushed commit, else the item's base, to the working copy's tree; not written when it is empty, at a take-out or with no working copy) and `handoff-card.txt` (#6898); a later run of the item never takes the run number of a kept folder, so an earlier end's files are not overwritten. No sweep removes it, and no rule removes it yet | the engine | the engine, which reads only the folders' names, to number a new run of the item (#6898); a person reading Build steps (#6519) or taking up a stopped item's work (#6898) |
| `.{name}.tmp-{pid}-{hex}` | Beside any file of the engine's folder, its `requests/` and an item's folder, for the moment before it is renamed or linked into place. One a kill stranded is removed when an engine starts, a minute or more later | the engine, and a command that hands over | nothing |
| `checkpoint.json` | In the item's folder | the engine | the engine |
| `handoff-card.txt` | In the item's folder | the engine | the engine |
| `admit.json` | In the item's folder; what admit read: title, body, key files, the convention documents, the card | the engine | the engine |
| `material.json` | In the item's folder; the next worker step's material | the engine | the engine |
| `plan.json` | In the item's folder; the plan the planner wrote, validated and scrubbed | the engine | the engine |
| `base-test.out` | In the item's folder; the output of the last base run, the test command run on the item's base commit after Test failed | the engine | a person |
| `work/` | In the item's folder; the working copy. A worker writes its card to `HANDOFF-CARD.txt` at the root of it (the engine copies it to `handoff-card.txt` and never stages it) | the engine, and a worker for the card | the engine |
| `findings.json` | In the item's folder; the text is the reviewer's, written by the engine; also carries `pass`, the worker whose reply it holds | the engine | the engine (Review, and Merge's fact no serious finding open) |
| `workers/` | In the item's folder; the workers' output | the engine | the engine |
| `settings/` | In the engine's folder; the launcher's `worker-{engine pid}-{hex}.settings.json` while a worker runs (a hard kill leaves them; the resume removes those of a dead engine) | the launcher | the launcher |
| `workers/{name}.tally.jsonl` | In the item's folder; one worker's running token tally, appended after every message | the engine | the engine, which reads a partial one after a restart |
| `workers/{name}.out.jsonl` | In the item's folder; every line one worker printed, without the `stream_event` lines | the engine; the text is the worker's | the engine |
| `workers/test-{tag}/` | In the item's folder, while a test command runs; its private temporary directory | the test command | the test command |
| `workers/test-packages-{hex}/{store,home}` | In the item's folder, while a Build or Test step with a card `tests.install` runs; both created at mode 0700, one pair per Build visit or Test step, never shared between them; the package store and the package manager's home. The Test step removes the whole folder after the test command, on every path. Build's pair is shared by the visit's tries and kept by the leftover sweep before each launch; Build removes it when the item leaves Build, when a new visit begins, when the working copy is cloned again, and when the engine's pass over the item returns. One a kill left is removed with the other `workers/test-*/` folders when the item resumes, or by a later engine run's first sweep. The install may write inside both but may not remove, rename or create either folder or the folder above them; the test command and the Build worker are handed the home by the real path it had before the install and refuse one that is no longer that folder (a link put in its place) | the install command, inside the install sandbox | the install command; the test command and the Build worker, which read the home (named in `PNPM_HOME`) and never write either |
| `workers/gone-{tag}/` | In the item's folder, for a moment; that directory, renamed to be removed | the engine | nothing |
| `workers/test-{tag}.pid.json` | In the item's folder, from a test command's start until its process is seen to have exited; that process as `{"pid","started"}`, `started` as in a tally | the engine | the engine, after a restart |

## Event kinds

The closed set of eighteen kinds. A line of `events.jsonl` is one JSON object with one of these kinds.

| Kind | Required fields |
|---|---|
| `planned` | `process`, `route`, `stations`, `card`, `models`, `mode` |
| `started` | `station`, `step`, `try`, `due` |
| `finished` | `station`, `step`, `try`, `outcome` |
| `sent-back` | `to`, `reason`; optional: note, the refusal's name |
| `interrupted` | — |
| `waiting` | `reason` |
| `decided` | `decision`, `by` |
| `held` | `text` |
| `stopped` | — |
| `refused` | `reason` |
| `paused` | `by`, `text` |
| `resumed` | `by`, `text` |
| `word` | `version`, `knows` |
| `line` | `orderBy`, `line`, `waiting`, `setAside`, `larger` |
| `measured` | `reading`, `final`, `merged` |
| `counted` | `markedAt`, `settingsComment`, `merged`, `questions` |
| `cleared` | `reason`, `cause`, `base` |
| `given-back` | `where`, `need`, `points` |

A `word` event is the engine's own word: it says which engine version runs and what that engine knows, and is not a move.

- `repo` and `item` are both null: the word is about the machine. A `word` event with either non-null fails.
- `version` is a non-empty string, the engine's version as `plugin.json` gives it, or `unknown`. No format is checked: it is shown and never compared.
- `knows` is an array of entries `{name, rule?}`. `name` is a string matching `^[a-z][a-z0-9-]*$`; `rule`, when present, is an integer of at least 1, the rule number of a stand-in. No name appears twice. The list is open: a reader accepts a name it does not know.

Names a part adds to `knows`, fixed so the hub can draw them:

- `answers-while-working`, added by Read answers every half minute while a worker runs (#6806); the hub draws "reads answers while working"; absent, "reads answers between jobs"
- `questions-carry-answers`, added by Questions carry their answers and the mark (#6808); the hub draws "its questions carry their answers"; absent, "its questions are answered on the issue"
- `run-again`, added by The answer Run again (#6809); the hub draws the answer Run again
- `settings-issue`, added by The Engine settings issue and its typed lines (#6811); the hub draws the typed setting lines
- `clean-accepts` with `rule`, added by The stand-in Clean accepts (#6813); the hub draws "reads stand-ins (rule 1)"
- `deputy` with `rule`, added by The deputy (#6815); the hub draws the deputy and its rule number
- `set-aside`, added by The engine's line: set aside and priority first (#6816); the hub draws "knows set aside"
- `priority-first`, added by The engine's line: set aside and priority first (#6816); the hub draws the order switch
- `questions-carry-card`, added by Held questions carry the worker's card and the item's title (#6954); the hub draws the worker's account on the answer card; absent, today's card
- `deputy-drafts`, added by The deputy's drafts level (#6956); the hub offers the level `drafts` only where every running engine names it
- `count-mark`, added by The count's mark in the engine (#6953); the hub draws the Count from now control
- `branches-up-to-date` with `rule`, added by Branches up to date in the engine (#6957); the hub draws the "Branches up to date" block

What the hub can rely on:

- The time of a machine's last word is the `at` of its newest event of any kind; its version and its list are those of its newest `word` event.
- A `word` event is written at the first pass of every `engine run` process unless a word under a minute old already carries the same version and list (a restart onto the same code within the minute adds no second word; a restart onto other code says its version at once), and the version and the list change only when the process is restarted onto other code, so the newest `word` event holds the running engine's version and list whatever was written after it.
- Between turns, a running loop writes some event at least every 90 s.
- During a worker turn of an engine whose list does not hold `answers-while-working`, there is no word until the turn returns; that engine reads answers between jobs.
- During a worker turn of an engine whose list holds `answers-while-working`, that engine reads answers every half minute; under `engine run` each half-minute tick also writes a `word` whenever no event of any kind is a minute old, so the time of its last word keeps moving while the worker runs. Under `engine once` no tick writes a word.
- One engine writes a folder's `events.jsonl` at a time, so the event needs no engine id.

A `decided` event for an `/answer` comment carries four optional fields. `answer` is the comment's id and `answeredAt` the time GitHub gave it; both are absent for a hand action (a merge or close by an admin), a verdict label and an event an older engine wrote, and `answeredAt` is also absent when GitHub gave the comment no time. `at` stays the time the answer took effect (for a take-out, the revert pull request's opening). `behind` is `{owner}/{repo}#{N}` when the answer was read while a worker ran and the item was then left at a step that runs one (a `change` answer's Build, a `run-again` answer's Test): a fact about the moment of pickup only, never read back as state. `mainMoved` is `true` when a `merge` answer found the default branch moved and brought it into the branch; it is absent otherwise.

When cc-router picked the account for a worker step, the step's `started` event, the `waiting` events written inside the step, and its closing `finished` or `interrupted` event carry that account in `account`. Every worker that was started ends in one event, the one the launcher's own outcome names: `finished` with `outcome` `ended` or `ceiling`, else `interrupted` with the launcher's reason. A check after it that cannot be made is a `waiting` event of its own.

A `decided` event by the stand-in "Clean accepts" (`by` `clean-accepts`, `decision` `accept`) may carry `rule`, the rule number it answered under; `count`, how many answers it gave that day in the repository on this machine, this one included; `comment`, the id of the comment it posted on the item's issue; and `text`, the line the engine wrote about it. The first four are absent on a maintainer's `decided` event. `notice`, an object, lives on the item's Accept `held` event (reason `accept`), or on the `held` event of a hold the deputy did not answer because of it (#6815), not on a `decided` one: the optional record of the comment the engine posted on the settings issue when the maintainer handed over a rule number it does not run, with `standIn` (`clean-accepts` or `deputy`), `handed` (the rule number handed over), `runs` (the rule number this engine runs) and `comment` (the id of the comment).

A `decided` event by the deputy (`by` `deputy`, #6815) carries three of those four, never `count`, and more: `hold`, the held reason it answered; `rule`, the deputy's rule number; `comment`, the id of its comment; `text`; `note`, the note its answer carries; `why`, its reason in one line; `quoted`, how many QUOTE lines its reply gave (quotes are checked against the card, the failing output and the found lines it was shown, never the item's own text); `points`, the spend of its call; and `failing`, at most three strings naming the failing tests it was shown. The `held` event it answers carries a `deputy` object `{rule, outcome, cause, reading, points, failing}`: `outcome` is one of `not-called`, `passed`, `failed`, `refused`, `drafted`; `points` is `null` exactly when `outcome` is `not-called` (a `failed` call records 0); `reading` is a string or `null`; `failing` holds at most three strings. `Decided by` and `Stand-in reasons` below are add-only like the other lists. The engine's comment carries the marker `<!-- engine-deputy {repo}#{n} q{ask} {hold} -->`, and the notice posted on the settings issue when a handed-over rule number is not the one the engine runs carries `<!-- engine-notice deputy rule {handed} to {runs} -->`; the notice for "Branches up to date" (#6957) carries `<!-- engine-notice branches-up-to-date rule {handed} to {runs} -->`. The deputy's instructions are `plugin/engine/deputy.md`. At the level `drafts` (#6956) a `held` event's `deputy` object has `outcome` and `cause` `drafted`, `reading` `null`, and `draft` (`{answer, note?, quotes}`: `answer` is `change` or `run-again`; `note`, for `change`, is one line of at most `noteMax` characters after the engine neutralized and scrubbed it, the same text as in the question; `quotes` are the lines it quoted); `draft` is present exactly when `outcome` is `drafted`. `day`, when the day's points were read for the hold, is `{date, used, limit}`: the UTC date, the points used that day on this machine before the call, and `deputy-points` in force. The drafted question carries `<!-- engine-deputy-draft {repo}#{n} q{ask} {hold} -->` directly before its own marker. A `decided` event by `maintainer` answering a drafted question carries `draftUse`; the `stopped` event of a drafted question nobody answered carries `draftUse` `not-used`; after `as-written` or `edited`, exactly one later event of the item carries `draftOutcome`: the land event (or, for a pull request merged by hand, the `decided` event of that hand merge, which carries `merged` too), the next non-Accept `held` event, the `stopped` event, or the `given-back` event (`draftOutcome` `given-back`, #7017), whichever comes first.

The engine's give-back comment (#7017) ends with the marker line `<!-- engine-given-back {repository name}#{n} {need} -->`: `{repository name}` is the repository's name without its owner (`claude-tweaks#5302`) and `{need}` is a word of `GIVEN_BACK_NEEDS` in `shapes.js`: `network`, `tool`, `sandbox`, `protected`, `remove`, `rename`, `github` or `large` (a build visit that ended at the ceiling with no split left). Only `giveBack` writes it, and only where the setting line is on; the door's mark 6 and `engine status` read it whatever the setting line says, as the last line of one of the engine's own comments on the issue. The act posts no card and asks no question, and `ready` and `auto:build` stay on the issue. A given-back item has a checkpoint `ending` with `reason` `given-back` and these fields: `where` (`plan` or `build`), `need`, `words` (the planner's or builder's raw words, or `null`; the comment scrubs, redacts or withholds and cuts them), `built` (the builder's raw words or `null`), `points` (the spend, a number), `commented` (true once the comment stands, found by its marker before it is posted), `closed` (true once the pull request is closed, absent when there is none) and `claimRunId` (the run id of the claim, kept before its release); the branch's deletion is recorded by the checkpoint's additive key `branchRemoved`.

A `decided` event with `decision` `accept` may also carry two optional fields, each absent when the verdict opened no window: `openUntil`, a string equal to the checkpoint's `afterAccept.until`, and `openTo`, an array of strings equal to `afterAccept.offers` (`change` and `take-out`, or `take-out` alone after the item's one visit). The hub reads them to say until when the item is open to the maintainer and to what; it works nothing out.

A `decided` event with `decision` `accept` carries `editsLeft` (#7019), an integer of at least 0: how many edits on GitHub were left for the maintainer, the distinct words of the item's card's `Needs: github ...; done-when: no` line as the acceptance question showed them, where the item was admitted with the setting line `engine-takes-wider` on; 0 when none was left. An accept an older engine wrote has no `editsLeft`, which a reader takes as not recorded. The words are never on the event, so the report counts edits left without reading GitHub. After such an accept, by the maintainer or a stand-in, the engine puts its own label `edit-left` on the issue, opens the issue again (its pull request's `Closes #N.` closed it at the merge), releases its claim and replies once; it opens the issue only when the latest `closed` event was the engine's own or carries the merge commit, so an issue the maintainer closed by hand stays closed. A window `change` or `take-out` takes `edit-left` off again before it goes on. The door reads the label only when its latest `labeled` event was made by the engine's login and no `unlabeled` event for it came later; its verdict is then `waits` with reason `edit-left`, whatever the setting line says, before any lane's verdict. The maintainer clears it by closing the issue or by taking the label off.

A visit event may carry the branch's state against the default branch (#6957), in three optional fields. A visit event is, for an item that already has a branch (an item's first Build visit, which creates the branch, carries none), a `started` event at `build · implement` and a passing Test run's `finished` event at `test · affected`: the Test step writes no `started` event, and a failed Test run's `sent-back` or third-trip `held` carries none. Every `started` event at `build · implement` of such an item carries them: the first of a visit reads the branch, and a later one in the same visit (a second try, or a launch repeated after an engine restart) repeats the fields remembered on the checkpoint, so a visit is counted once; a hold clears that memory. `branchState` is one of `current` (the branch holds all of the default branch), `behind` (it lacks commits the default branch has, and nothing was changed), `brought-up-to-date` (the setting "Branches up to date" is on and the engine merged the default branch into it and pushed before the visit; an update a failed Test run pushed rides the item's next visit event), `conflict` (the setting is on and the merge conflicts; the branch is left as it was), `update-failed` (the setting is on and the update was not made) and `unread` (the default branch could not be read). `cause` is required with `update-failed`, one of `moved`, `push-refused`, `pull-request-open`, `error`, and with `unread`, one of `fetch-failed`, `error`; no other state takes one. `conflictFiles` is an integer of at least 1, present exactly with `conflict`. The act, the update itself, writes no event of its own and never a `decided` one: the visit event it rides on, which has `repo`, `item`, `station`, `step` and `at` and no `by`, carries its result. A reader treats these as facts on the events, never as state: an event without `branchState` is a visit an older engine wrote, or a first visit, and is in no count. Every `held` event carries `behindVisits`, an integer of at least 0: how many of the item's visit events since its previous `held` event (since its admission when it has none) had `branchState` `behind`, `brought-up-to-date`, `conflict` or `update-failed`; 0 when none. An older engine's `held` event has no `behindVisits`.

Every event requires: `v`, `key`, `at`, `repo`, `item`, `order`, `account`, `kind`.

`repo` and `item` are present on every event but may be null: `item` is null for an event about a repository, and `repo` and `item` are both null for an event about the machine. A null `repo` with an `item` fails. A `refused` event is about one item, so its `repo` and `item` must not be null. This supersedes the earlier rule that `repo` and `item` are never null. `order` is null or an integer, as before.

A worker block requires: `model`, `effort`, `turns`, `firstTurn`, `tokens`.

Refused reasons: `body-too-long`, `screen-path`, `blocked`, `part-of-an-order`, `conventions-too-long`, `claimed`, `not-small`, `not-ready`, `not-granted`, `set-aside`, `failing-base`, `part-not-merged`, `given-back`, `edit-left`

Waiting reasons: `tokens`, `no-allowance`, `questions`, `setup`

Waiting causes: `credential`, `base-failed`

Waiting agent: `ok`, `hub-unreachable`, `no-hub-token`, `refused`, `no-entry`, `silent`

Base changed: `main`, `machine`, `cannot-tell`

Base failures: `tests`, `install`

A failing base (#6998) is a `waiting` event with `reason` `setup` and `cause` `base-failed`. It carries five fields, all required there: `changed` (`main`, `machine` or `cannot-tell`), `failure` (`tests` or `install`), `base` (the commit of main that failed, 40 lowercase hex characters), `lastPassed` (40 lowercase hex characters, or `null` exactly when `changed` is `cannot-tell`; it differs from `base`) and `failingTests` (a non-negative integer: at least 1 when `failure` is `tests`, 0 when it is `install`; not named `failing`, which is already the deputy's list). `changed`, `failure`, `base`, `lastPassed` and `failingTests` are allowed only beside `cause` `base-failed`. A failing base is about a repository, so `repo` is set and `item` is null. The `cleared` kind ends a failing base: `reason` `setup`, `cause` `base-failed` and `base` (the commit that passed, 40 lowercase hex characters), with `repo` set and `item` null and `text` optional.

Pause by: `maintainer`, `engine`

Decided by: `maintainer`, `clean-accepts`, `deputy`

The list only gains values; a reader that meets a `by` it does not know shows the answer under that name.

Pause reasons: `silence`, `restart`

Held reasons: `guarded-file`, `no-merge-grant`, `screen-path`, `findings-over-limit`, `third-trip-back`, `gap`, `ceiling`, `no-valid-card`, `diff-too-large`, `no-ci-run`, `accept`

Sent-back reasons: `tests-failed`, `convention-not-read`, `finding`, `ci-red`, `conflict`, `change`

Setting names: `clean-accepts`, `clean-accepts-limit`, `deputy`, `deputy-points`, `priority-first`, `count-mark`, `branches-up-to-date`

Mark reasons: `review-note`, `sensitive`, `not-read`, `guarded-file`, `guarded-not-recorded`, `screen-path`, `screen-not-recorded`, `changed-after-merge`, `history-unread`, `deputy-answered`, `not-the-acceptance`

Stand-in reasons: `needs-reading`, `off`, `not-handed-over`, `error`, `older-rule`, `over-limit`, `not-sure`, `drafted`

Draft uses: `as-written`, `edited`, `not-used`

Draft outcomes: `merged`, `held-again`, `stopped`, `given-back`

A `refused` or `waiting` event's `reason` must be one of its list, `paused` and `resumed` carry `by` from Pause by, and a `paused` event's `reason`, when present, is one of Pause reasons. The reasons of `held` and `sent-back` events are closed by Held reasons and Sent-back reasons; a `held` event's `reason` is optional, for readers of older files that have none, and a `sent-back` event's `reason` is required as before. A `held` event may carry a `question` block, optional, holding only the engine's own words: `rule` is the rule text the hold was raised with; `answers` lists the answers the question takes, in the engine's order, each as `word`, `usage` and `effect`, equal to the comment's `/answer` lines (an `effect` printed over two lines is one line here, the newline made a space); `usual` is `null` or `accept`, `accept` only on an `accept` hold that needs no reading, and `usualWhy` is then `null` and otherwise `null` or the engine's words for there being no usual answer; `needsReading` says whether the change needs a reading, and `why` lists its Mark reasons, empty exactly when `needsReading` is `false`; `markText` is the engine's one line for the mark; `standIn` is one of Stand-in reasons, why no stand-in answered, and `standInText` the engine's words for it, which a reader that meets a `standIn` code it does not know draws instead; `noteMax` is the longest note an answer may carry, counted in UTF-16 code units (JavaScript's `note.length`), so a reader counts a note the same way before it sends one. Mark reasons and Stand-in reasons are add-only: a new code is a contract change that needs a release note. A `waiting` event may carry `cause`, one of Waiting causes, and `agent`, one of Waiting agent; `agent` is allowed only beside `cause` (and not beside `base-failed`), and a `waiting` event with neither validates as before.

A `sent-back` event may carry `note`, optional (#7016), a non-empty string: the name of the entry in `plugin/engine/limits.json` whose refusal sent the item back, for now `ps`. Only a Test failure whose output holds a refusal that table names carries it; every other `sent-back` event is as before, and a reader that does not know `note` ignores it. The engine's words for the builder come from the table's `note`, not from the event.

A `held` event may carry `about`, optional, an object holding the worker's and the reviewer's own words and the item's title, written by an engine that names `questions-carry-card` in `knows`:

Its keys, each with when it is present, its type and its meaning:

- `title`: always; a string of at most 256 characters; the issue's title as read at admission, one line
- `card`: always; null, or an object; null means the item's folder holds no card, or, on a Build hold with reason `no-valid-card`, none that its tries left: the card in the folder is the one the tries started from
- `card.did`, `card.decided`, `card.open`: when the card has the label; a string; the card's text under `Did:`, `Decided:`, `Open:`
- `card.status`: when the card has the label; `done`, `partial` or `gap`; the card's `STATUS:`
- `reading`: a gap hold whose worker gave one; a string of at most 2,000 characters; the worker's own suggested reading
- `reviewerNote`: an acceptance with an open review note; a string of at most 2,000 characters; the open notes, one per line
- `openNotes`: with `reviewerNote`; an integer of 1 or more; how many notes are open, more than the lines of `reviewerNote` when it was cut

The four card texts together are at most the card's own limit (the process's `handoffCard`, 4,000 characters). The texts are the worker's and the reviewer's words, path-scrubbed and otherwise as written, so a reader draws them as text and derives nothing from them. The event's line stays under 60,000 bytes (UTF-8, after JSON escaping), because the hub stores no line over 65,536 bytes; when the line with `about` would pass that, `about` is left out whole. So an event with no `about` is from an engine that does not know this part, one whose line would have passed the bound, or one whose card could not be read, and a reader treats the worker's account as unknown in all three; `card: null` is the known fact that the worker left no card. Every key is optional for a reader and a key it does not know is ignored. `about` is on no wire allow-list, so it stays on the node.

A `decided` event with `decision` `set` says the engine took a line of the Engine settings issue. It is about a repository (`item` is null) and `by` is `maintainer`. It carries five optional fields: `setting`, one of Setting names; `value`, a string holding the line's words after the setting name (`on rule 1`, `off`, `20`, `0.10`; for a setting an edit voided, the words of its default); `settingsIssue`, the issue's number; `settingsComment`, an integer, the id of the comment in force; and `markedAt`, an ISO time, only on a `count-mark` set event whose line is not voided. A decided event without these fields validates as before.

## The line event

A `line` event is the engine's line for one repository: the items it will take, in the order it takes them, and those it holds back. It is about a repository, so `repo` is set and `item` is null; a `line` event with a null `repo` or a non-null `item` fails. It is written once after each start and again whenever the line changes (a label, a title or a setting); a pass that reads nothing new writes none, and a pass whose read fails keeps the last one standing (#6816).

| Field | Type | Meaning |
|---|---|---|
| `orderBy` | string, `grant` or `priority` | `grant`: the oldest grant first, merge grants before build grants. `priority`: the `priority-first` setting is on. When the engine did not read the setting this pass (a card note, or a repository its admin gate refuses this pass), the last `orderBy` it wrote for the repository stands, `grant` when it wrote none |
| `line` | array of entries | The candidates of this repository, in the order the picker walks them |
| `waiting` | array of entries | Small, ready, single, unclaimed issues with no counted build grant and no counted `set-aside`, by issue number |
| `setAside` | array of entries | Small, ready, single issues whose counted `set-aside` is on, granted or not, by issue number. An issue claimed by a session or another engine is left out |
| `larger` | integer, not negative | Open single `ready` issues labelled `size:medium` or `size:high` |
| `wouldBe` | array of integers, optional | Only with `orderBy` `grant`: the repository's candidates sorted with priority on |
| `moved` | integer, optional, not negative | Only with `wouldBe`: the number of positions where `wouldBe` and `line` differ |
| `note` | string, optional | The loop's note when the repository's card is missing, invalid or off; the lists are then empty and `larger` is 0 |
| `capped` | boolean, optional | `true` when the list stopped at its limit with more `ready` issues on GitHub |
| `unread` | array of integers, optional | Small, single `ready` issues whose label states could not be read this pass |

An entry of `line`, `waiting` or `setAside`, every field checked:

| Field | Type |
|---|---|
| `number` | integer |
| `title` | string, cut to 100 characters |
| `priority` | `high`, `medium`, `low` or `null` (the counted priority; `null` when none counts) |
| `merge` | boolean (counted `auto:merge` on) |
| `grantedAt` | string or `null` (when `merge`, the counted put-on time of `auto:merge`, else of `auto:build`) |
| `counted` | array of `{label, on, at, by}`: `label` and `at` strings, `on` a boolean, `by` a string or `null`; the counted change of each label the engine goes by that has one |
| `notCounted` | optional array of the same shape: the changes listed after the counted one |
| `taken` | optional string, only on a `setAside` entry: the station of this engine's checkpoint for the item |

## The measured event

A `measured` event is the engine's reading of how the stand-ins did in one repository: the numbers for the first 10, 20 or 30 items merged since a stand-in was switched on. It is about a repository, so `repo` is set and `item` is null; a `measured` event with a null `repo` or a non-null `item` fails (#6814).

| Field | Required | Type | Meaning | Across machines |
|---|---|---|---|---|
| `reading` | yes | integer, 10, 20 or 30 | the merged items the reading covers | identity |
| `final` | yes | boolean | 7 days have passed since the last of its items was accepted | per machine |
| `merged` | yes | integer | merged items in the reading (equals `reading`) | summed |
| `switchedOn` | no | string | S, the switch-on time | per machine |
| `unit` | no | `points` or `tokens` | the spend unit | per machine; only `points` readings are summed |
| `questions` | no | object | kind key → count | summed per key |
| `answers` | no | object | `by` value → count; a key is `maintainer`, `clean-accepts` or `deputy` | summed per key |
| `overruled` | no | integer | stand-in answers he overruled | summed |
| `spend` | no | object | cause key → spend | summed per key |
| `before` | no | object | `{merged, questions, spend}` for the items before S, `questions` and `spend` shaped as above | summed per field |
| `marked` | no | object | `{asked, marked, acceptedClean, notMarked}` | summed per field |
| `answerToEffect` | no | object | `{count, medianMs, mostMs}` | per machine |
| `waitingForYou` | no | integer | percent of the span | per machine |
| `perDay` | no | array | 7 entries `{date, spend, merged}` | summed per date |
| `leftOut` | no | integer | items this machine left out | summed |
| `finalOn` | no | string, `YYYY-MM-DD` | the day the reading turns final; absent while an item is not accepted | per machine |

Measure units: `points`, `tokens`.

Question kinds: `accept-marked`, `accept-unmarked`, `accept-no-mark`, `merge-no-grant`, `merge-guarded`, `hold`, `unknown`.

Spend causes: `change-at-hold`, `after-acceptance`, `deputy-calls`, `deputy-trips`, `rest`.

Question kinds are the keys of `questions` and `before.questions`; spend causes are the keys of `spend` and `before.spend`. A question's kind follows the held reason it was asked under: an Accept question by its mark (`accept-marked` needs no reading, `accept-unmarked` needs reading, `accept-no-mark` carries no mark), `no-merge-grant` as `merge-no-grant`, `guarded-file` and `screen-path` as `merge-guarded`, the other holds on the way to Merge (`findings-over-limit`, `third-trip-back`, `gap`, `ceiling`, `no-valid-card`, `diff-too-large`, `no-ci-run`) as `hold`, and any other reason as `unknown`. A spend cause is the decision that sent the item back: a `change` of yours at a hold (`change-at-hold`), an overrule or a take-out after an acceptance (`after-acceptance`), a call of the deputy's own (its `decided` event, its `held` event with a `deputy` object, or an `interrupted` event at `deputy · call`, each with a worker block: `deputy-calls`), every other worker event after the deputy's newest answer in its item (`deputy-trips`), and everything else (`rest`).

A reading is identified by the machine whose events file carried the event, together with `repo` and `reading`; for each such reading the newest `measured` event by `at` replaces every earlier one. Its `key` is a random event key and never identifies a reading.

Summed fields are counts and spend, which a reader may add across machines; per-machine fields are a ratio, a median, a time or a state, shown beside the machine and never added up.

## The counted event

A `counted` event is the engine's count of the items merged since the maintainer's mark, in one repository, and the questions asked of him in them. It is about a repository, so `repo` is set and `item` is null; a `counted` event with a null `repo` or a non-null `item` fails (#6953).

| Field | Required | Type | Meaning | Across machines |
|---|---|---|---|---|
| `markedAt` | yes | string, ISO time | the time of the mark this count runs from | identity |
| `settingsComment` | yes | integer | the id of the mark's comment, copied from the mark's `set` event | identity |
| `merged` | yes | integer, 0 or more | loop items merged at or after the mark | summed |
| `questions` | yes | object | kind key to count, keys as in the `measured` event's `questions` | summed per key |

A count is identified by the machine whose events file carried it, with `repo` and `markedAt`; the newest `counted` event by `at` replaces every earlier one of that identity.

The mark in force is the newest item-less `decided` set event for `count-mark`; `value: 'none'` is no mark. An item counts by when it merged. A question is one `held` event. A machine whose `word` lacks `count-mark` writes no `counted` event.

## The medium route's events

The medium route adds no event kind. It uses the existing kinds with new step names and two optional fields.

The plan station has three steps. `plan.write` is the planner's visit. `plan.check` is code: it has no worker block. Its outcome `split` sends the plan to `plan.split`, a planner visit that splits a task. The build station has one step on this route, `build.task`. These step names are fixed with the process data's. The process data (`plugin/engine/process.json`) now holds the medium route under these names, and a rename changes both.

The `task` field is an object `{ n, of }` on `started`, `finished` and `sent-back` events. `n` is the task's number in the plan. `of` is the plan's task count when the event was written. Both are positive integers, `n` is at most `of`, and extra keys are ignored.

The `tasks` field is a positive integer on a `finished` event at `plan.write` or `plan.split` only. It is the plan's whole task count after that step. A split's count replaces the one before.

A `change` answer to a hold at `plan.write` starts the plan visit again, never Build: its `sent-back` event is at `plan.write` with `to` `plan` and reason `change`, the move clears `planState`, `planInput` and `planSize` and counts no trip, and the note is kept in `material.json` and handed to the planner under `## The maintainer's note` (plan.write's `note` material, 2000 characters, as Build's). `isTripBack` in `shapes.js` is the one test of what counts as a trip back: a `sent-back` event whose `to` is not `plan`, so this send-back is not one.

`plan.json` (#7021) holds the plan as `{ v: 1, tasks: [...] }`, written by `plugin/bin/lib/engine/plan.js`. Each task is `{ n, title, files, doneWhen, tests, after, needs }`, with exactly those keys: `n` the task's position from 1, `title` a non-empty string of at most 120 characters, `files` repository-relative paths, `doneWhen` numbers of the item's `## Acceptance Criteria` list items (counted from 1), `tests` strings, `after` earlier task numbers, and `needs` a list of `{ word, words, doneWhen }` (`word` one of the Needs words, `words` at most 300 characters). `files` and `tests` are kept as the planner wrote them; each `title` and need's `words` is path-scrubbed, redacted and cut before the file is written, and a text that cannot be shown reads `a text that cannot be shown`.

```json
{ "v": 1, "tasks": [ { "n": 1, "title": "Add the parser", "files": ["plugin/bin/lib/x.js"], "doneWhen": [1, 2], "tests": ["tests/x.test.js"], "after": [], "needs": [] } ] }
```

The checkpoint carries three additive keys for the plan station: `planState` (`written`, `ceiling` or `too-large`), `planInput` (the sha256 of the planner visit's input text, so a resume can tell the visit is the same) and `planSize` (the visit's size part by part: `{ tokens, may, parts: [{ kind, name?, tokens }] }`, so a hold or a give-back can name the large part).

The plan brief, `plugin/engine/briefs/plan.md`, has five tokens, filled by `plan.js`: `{turns}` (the step's), `{tasks}` and `{planChars}` (the medium route's `limits.tasks` and `limits.plan`), `{titleMax}` (120) and `{wordsMax}` (300).

Whether a later `task.of` equals the latest `tasks` is the engine's to keep, not the validator's. Both fields only gain meaning and never change shape. The example lines are item 7010's in `plugin/engine/examples/events.jsonl`.

## The failing base

A failing base is one wait per repository: its scope is `base:{repo}`, so a repository has at most one open `base-failed` wait. Its `waiting` event and its `cleared` event pair by `repo`, `reason` and `cause`, within one machine's events file: `events.jsonl` is one per machine, so a pair is found by repo and machine together, never by repo alone. A reader takes the `at` of the `waiting` event as the start and the `at` of the next `cleared` event for the same `repo` as the end. A `base-failed` `waiting` event with no later `cleared` event is an open wait, which is valid. A newer `waiting` event for the same repository before a `cleared` one (the verdict or the failing tests changed) replaces the open one and keeps its start. Only the failing base writes `cleared`; the end of every other wait stays as today, with no event.

Writing `cleared` is the contract for the later part that sends these events (record #7000, "Failing base detection"): the code that ends the wait writes it through `endWait`, appended before the scope leaves `waiting.json`, so a crash between the two appends it on the next end. A replace (a changed verdict: end the wait, then start a new one) must not write `cleared` between the two `waiting` events. Removing `waiting.json` by hand is not supported and leaves the wait open in the log. The items of a failing repository wait with the text `waits for the failing base of {repo}: see engine status`, and nothing is removed by hand to end it: the engine tests main again each hour (`BASE_RETRY_MS`) and ends the wait when the base passes.

A reader may rely on these fields. The `waiting` event carries `changed`, `failure`, `base`, `lastPassed` and `failingTests`; the `cleared` event carries `reason`, `cause` and `base`; both carry `kind`, `repo` and `at`. `text` may be absent on either. `repo`, `at`, `account`, `key`, `v` and `order` come from the common event envelope that `completeEvent` fills, as for every event.

The `cleared` kind and the `base-failed` fields need a validator from this release or later: a reader that validates with an older release's validator refuses these lines, as the rule on a new set value says. A reader that only displays events skips a kind it does not know.

## The Engine settings issue

Each repository the engine runs in has one open issue labelled `engine-settings` and titled `Engine settings`; the oldest open issue with the label is the one in use. The engine opens it, writes its text and rewrites the text when a newer engine runs there. Its last line is the marker `<!-- engine-settings {version} -->`, `{version}` being `major.minor.patch`, optionally followed by a prerelease suffix. The marker's form is a contract: a later form is added beside this one, and readers keep reading this one. An engine rewrites the text only when the marker's version is lower than its own, and leaves it alone when its own version is unknown.

The maintainer changes a setting by typing one line as the first line of a comment on that issue. The line is lowercase, its words one or more spaces or tabs apart; a number has digits only, no sign, and a point needs a digit on both sides. An admin's comment that was not edited counts, and the newest such line for a setting is in force. A line the engine cannot read changes nothing, and the engine replies to it once.

| Line | Setting | Value |
|---|---|---|
| `/set clean-accepts on rule {n}` | `clean-accepts` | on, with rule `n`, a whole number 1 to 999 |
| `/set clean-accepts off` | `clean-accepts` | off |
| `/set clean-accepts limit {n}` | `clean-accepts-limit` | `n`, a whole number 0 to 1000, answers a day for each machine |
| `/set deputy on rule {n}` | `deputy` | answers, with rule `n`, a whole number 1 to 999 |
| `/set deputy drafts rule {n}` | `deputy` | drafts, with rule `n`, a whole number 1 to 999: the deputy writes its answer into the question |
| `/set deputy off` | `deputy` | off |
| `/set deputy points {x}` | `deputy-points` | `x`, a number 0 to 10 with at most three decimals, points a day for each machine |
| `/set priority-first on` | `priority-first` | on |
| `/set priority-first off` | `priority-first` | off |
| `/set count-mark here` | `count-mark` | the mark: the engine counts questions and merged items from this comment's time; a new mark restarts the count |
| `/set branches-up-to-date on rule {n}` | `branches-up-to-date` | on, with rule `n`, a whole number 1 to 999 |
| `/set branches-up-to-date off` | `branches-up-to-date` | off |

The `set` event's `value` is the line's words after the name (`drafts rule 1`); `values.deputy` carries `level` (`off`, `drafts`, `answers`) beside `on` and `rule`, `on` being `true` only at `answers`. An engine older than the drafts level reads `/set deputy drafts rule {n}` as a line it cannot read, so an earlier `on rule {n}` line stays in force there. To move from answers to drafts while an older engine still runs here, post /set deputy off first.

Defaults, in force when no line counts: `clean-accepts` off, `clean-accepts-limit` 20, `deputy` off, `deputy-points` 0.10, `priority-first` off, `count-mark` none, `branches-up-to-date` off. A default is published only when an edit voids a line; otherwise no event carries it.

The mark's time is the time of its comment (its creation time, not the edit time): the `count-mark` `decided` set event carries `value` `here` and that time as `markedAt`, an ISO time, never the time in `value`; an edited `count-mark` line voids the mark (value `none`, no `markedAt`).

Constraint from the hub's side: it draws a machine's line from its newest machine-level event, from a table of kind and reason sentences, and shows a pair the table does not hold as raw text. An item-less `decided` event never reaches an item's card, so before the hub knows this event a machine's line may read "decided" in raw text after the maintainer types a line, until that machine's next machine-level event; no question or item is touched. The hub reads only the event keys on its allow-list, so `setting`, `value`, `settingsIssue`, `settingsComment` and `markedAt` reach it only once its Stand-ins page adds them there.

## Required fields

| Shape | Version | Required fields |
|---|---|---|
| `checkpoint` | `v` | `v`, `item`, `process`, `route`, `card`, `branch`, `models`, `commit`, `pushed`, `last`, `roundTrips`, `restarts`, `worker`, `pr`, `at` |
| `checkpoint.last` | — | `station`, `step`, `try` |
| `worker block` | — | `model`, `effort`, `turns`, `firstTurn`, `tokens` |
| `finished worker block` | — | `rewritten` |
| `readings` | — | `instruction`, `sensitive`, `asked` |
| `question` | — | `rule`, `answers`, `usual`, `usualWhy`, `needsReading`, `why`, `markText`, `standIn`, `standInText`, `noteMax` |
| `question answer` | — | `word`, `usage`, `effect` |
| `handoff card` | `CARD {n}` | `Item:`, `Did:`, `Changed:`, `Decided:`, `For the next step:`, `Open:`, `STATUS:` |
| `findings` | `v` | `v`, `readings`, `findings` |
| `finding` | — | `id`, `inside`, `ship`, `where`, `text`, `state` |
| `weights` | `v` | `v`, `measured`, `unit` |
| `model weights` | — | `input`, `output`, `cacheWrite`, `cacheRead` |
| `allowance` | `v` | `v`, `account`, `weeklyLeft`, `fiveHourLeft`, `reserve`, `readAt` |
| `allowance.reserve` | — | `weekly`, `fiveHour` |
| `github identity` | `v` | `v`, `source`, `chosenAt` |
| `github token file` | `v` | `v`, `host`, `repo`, `login`, `token`, `expiresAt`, `permissions` |
| `github token report` | `v` | `v`, `writtenAt`, `machine`, `list`, `repos` |
| `report entry` | — | `state`, `since`, `at` |
| `refused report entry` | — | `error`, `status` |
| `project card` | `card` | `card`, `engine`, `merge-grants-from`, `tests`, `ci`, `guarded`, `screens` |
| `project card tests` | — | `affected`, `full` |
| `project card ci` | — | `workflow`, `job`, `starts-on` |
| `convention` | — | `paths`, `read` |
| `process data` | `version` | `process`, `version`, `routes`, `roundTrips`, `waitingForYou`, `worker`, `stations`, `handoffCard`, `fit` |
| `worker step` | — | `brief`, `tier`, `tools`, `turns`, `context`, `tries`, `due` |

The finished worker block's `rewritten` is in addition to the worker block's fields. The handoff card's labels each start a line, in this order, once.

The card may also carry one `Needs:` line between `Open:` and `STATUS:` (#7016), what the item needs that its working copy does not let a builder do. Its grammar is `Needs: {word} {words}`, `{word}` one of `github`, `sandbox`, `protected`, `network`, `tool`, `remove`, `rename`, `other`, and `{words}` the builder's own text; a `github` line ends `; done-when: yes` or `; done-when: no`, split at the last `; done-when: `. At most one such line, and the engine does not check it against anything. Any line starting `Needs:` between `Open:` and `STATUS:` is read as the Needs line, so one that does not parse (even if meant as Open text) makes the card invalid: the engine never guesses a need. It is not a required label: `CARD_LABELS` and `VERSIONS.handoffCard` stay as they were (`handoffCard` 1), and an older validator passes a card that has it. A second example, `plugin/engine/examples/handoff-card-needs.txt`, carries one. The brief fragment `plugin/engine/briefs/needs.md`, which tells a builder about the line, is appended to the Build brief only when the admitted plan's `wider` is true (pinned by `fit.briefs.needs`). A hold raised while the last card carries `Needs: other` shows `The builder says, not checked: {words}` after the model-words path.

`plugin/engine/limits.json` is the table of what the engine knows it cannot do: `{ v: 1, lines: [{ need, knows, outcome, refusals? }] }`, one line for each need word above except `other`, which is the open entry and has none. `refusals` is only on `sandbox`, each `{ name, pattern, note }`: `pattern` is a plain substring of a test's output, `note` the fixed text the engine hands back, read from the table and never composed in code; `name` is what a `sent-back` event's `note` carries. The Build step's material gains an optional kind `limit-note` (`build.implement.material`, 400 characters; the medium route's `build.task.material` carries the same kind and limit, #7014) holding that note for the next Build visit, and for a redo of that visit (`step-start.js`'s `buildAgain` starts one without rewriting `material.json`, and the refused test is still in the tree): it is set only on the sandbox trip and no trip carries it forward (`checkpoint.carriedMaterial`), and the maintainer's `note` slot is never written by the engine. An older engine that resumes an item whose `material.json` holds `limit-note` gives the unknown kind a limit of 0 and waits at setup (only when a machine is downgraded while it owns the item mid-trip), the way an older engine does with the `question.offers` run-again case. Every addition here is add-only.

The checkpoint's `restarts` holds counts keyed `{station}.{step}`, per visit, and one additive key `silences`: consecutive silent ends, reset by any other end. The checkpoint also carries these additive keys, each optional for a reader: `base`, `visit`, `starts`, `branchRemoved`, `startTree`, `startCard`, `ends`, `engine`, `bootId`, `committing`, `held`, `tested`, `reviewed`, `pending`, `ending`, `ciOnMain`, `question`, `lastAnswer`, `mergeCommit`, `allowed`, `asked`, `updating`, `asking`, `takeOut`, `pickup`, `verdict`, `guardedTouched`, `screenTouched`, `squashedByEngine`, `baseRed`, `changedAfterMerge`, `afterAccept`, `ciSeen`, `standIn`, `deputyCall`, `deputyAnswered`, `deputyDrafted`, `draftSent`, `branchVisits`, `branchUpdate`, `branchVisit`, `editLeft`, `askedEdits`. `base` is the default branch's commit the item's branch was made from; whenever the engine brings main in, which happens in three places, the update after a red base, a `merge` answer's update and a `run-again` answer's update, the move that records the new `commit` also moves `base` to the merge's second parent, with `refs/engine/base` moved to the same commit just before it. `ending` is `null` or `{reason, commented, claimRunId?, eventDue?, superseded?}`: an end without a merge has begun (`grant-removed`, `stop`, `take-out` or `given-back`, whose fields are in the give-back paragraph under Events; a `grant-removed`, `stop` or `take-out` end's `stopped` event is written unless `eventDue` is `true`, and a `given-back` end writes a `given-back` event instead, never a `stopped` one), and `commented` says its closing comment was posted; `eventDue` is set only by the move that records a `stop` (an answer or a hand action, with its `decided` event), and the end's first move writes the `stopped` event and drops it, so a kill between the two moves loses neither event; `claimRunId`, when present, is the run id of the claim the end began under, kept when the comment did not post so that the retry does not post it on an issue another claim has taken since; `superseded`, when present, is `true`: that retry found another claim standing and closed the pull request, so the comment is not posted (`commented` is written `true` with it) and no repeat of the end removes `ready` or releases a claim; an old checkpoint without it still loads; the next run finishes it (`end.js`). `ciOnMain` is the commit of the default branch CI ran against; `question` is the pending question's comment id, held reason, the answers it offers (which may hold `run-again`, offered on a `no-ci-run` hold and on a `third-trip-back` hold whose trips back were caused by a failed Test or a red CI run; an engine of an older release rejects a checkpoint whose `question.offers` holds `run-again` as invalid, because its list of answers lacks the word, so it lists that item as damaged and does not move it, and the newer engine that owns the item carries it on: only a downgrade on the owning machine reaches this, as when `accept` and `take-out` were added) and, when written, `where` (the step the hold was raised at, which the `decided` and `stopped` events name) (`null` or absent: no pending question; after a `change` answer it stays set until the answer's `decided` event is written, so a repeat writes a lost one; the end's first move clears it); `lastAnswer` is the id of the last comment read as an answer; `mergeCommit` is the squash commit, written at `land`; `allowed` is `{reasons, hashes}`, the held reasons a `merge` answer settled with the hash of the guarded and screen parts of the diff the question was asked about (recorded on `held` as `hashes` when the facts step raised the hold; a `held` without them approves no part, so the facts step asks again), cleared by any trip back to Build; `asked` is the count of questions posted on this item's issue, across admissions: an admission's first checkpoint seeds it with the highest `q{ask}` among the engine's own question, accept and withdrawn marker lines on the issue (`holds.js`'s `highestAsk`, read before the claim), so a second admission numbers its questions after the first's and never finds an earlier admission's question by its marker (#6574), and from the engine's own `engine-deputy` marker lines too (#6815); `updating` is `null` or the commit a `merge` answer is about to push when the default branch moved, written before the push, so a repeat takes on that commit as the branch's head and no other; the update that brings main into an item after a red base writes it the same way, before its push, with the same meaning; `baseRed` is `null` or `{base, command}`: the item's last Test failed and so did its base, running `command`, on this machine; the write that sets it also resets `restarts`' `test.affected` count and `silences`, as an end of the step does, so restarts and silences days apart are never counted together; it is cleared by a Test pass, by the update that brings main in, and by any trip back; `asking` is `null` or `{ask, reason}`, the question a hold is about to post, written before the post and cleared by the hold's move, so a repeat that finds it with no hold withdraws that question in one line. `pickup` is `null` or `{answer, answeredAt?, draftUse?}`: the comment a `change` answer was read from (its id and GitHub's time for it), written with the trip back and cleared by the `decided` move that clears `question`, so a kill between the two loses neither field on the event. `takeOut` is `null` or `{step, branch, commit, answer, answeredAt?, note?, pr?, mergeCommit?, probed?}`: Accept's take-out answer (comment id `answer`, its time `answeredAt`, which the event copies) is under way, `step` being the last of `pushing`, `opened`, `ci-green`, `merged`, `unready`, `reopened`, `red` done, each recorded before the next starts, so a repeat goes on from the recorded one; `probed` is the default branch's head sha a clean probe ran against (GitHub called the revert pull request unmergeable, yet a fresh revert on main applied), so a later pass whose `mergeable` is still false probes again only after main moves. `verdict` is `null`, `accept` or `changes-requested`, recorded by the Accept verdict's move; a changes-requested verdict is followed by the item's folder being removed, so only the removal is left, and an accept keeps the folder for its window (`afterAccept`). `guardedTouched` is `null` or the pull request's files that matched the card's guarded list or the engine's own (`facts.ENGINE_GUARDED`), read at `land` before the merge call (the card on main then still lacks the change) and recorded before it, so a kill between the merge and its move keeps the list; a `change` answer clears it; read by Accept's Guarded files line. `screenTouched` is `null` or the pull request's files that matched the card's screen paths, read at `land` before the merge call and recorded with `guardedTouched`; a `change` answer or a moved head clears it; a checkpoint from before it has no such key, which a reader takes as not recorded. `squashedByEngine` is `true` when `land` made the squash merge itself and `false` when the pull request was found merged already (by hand, or merged before a kill took land's move); a take-out reverts a one-parent merge commit of a pull request of more than one commit only when it is `true`, a checkpoint without the key falling back to GitHub's merger, and a `change` answer clears it. `changedAfterMerge` is a non-negative integer, read as 0 when absent: how many changes were carried out after the item's merge, raised in the write that trips the item back, never lowered; a count of 1 or more means the item has had its one visit, and every reader treats 1 and more alike. `afterAccept` is `null` or `{until, offers}`: the 7-day window an accept verdict opened, `until` being the ISO time it closes (a string `Date.parse` reads to a time) and `offers` a non-empty list of `change` and `take-out` with no repeat, the answers it takes; the verdict's move writes it, and a change or a take-out carried out in the window clears it. `standIn` is `null` or the stand-in's decision, written before its comment is posted and cleared by a `change` at Accept, by a take-out as its revert starts, and by the acceptance question asked once more: `{by, answer: true, rule, day, count, markText?, comment?}` when "Clean accepts" answered (`by` is `clean-accepts`, `day` the day it counted against, `markText` the mark's line as the decision read it, which a resumed comment shows, `comment` the id of its comment once posted), or `{by, answer: false, why, handed?, runs?, limit?}` when it did not (`why` is one of Stand-in reasons; `handed` and `runs` are the rule numbers of an `older-rule`; `limit`, an integer, is written only when `why` is `over-limit`). `deputyCall` is `null` or the deputy's call on one hold, written before each step of it: `{ask, hold, step, standIn, cause?, answer?, note?, why?, quotes?, points?, reading?, tally?, failing?, text?, posted?, desc?, day?}` with `step` one of `calling`, `passed`, `failed`, `decided`, `drafted`, `commented`, `refused` (`refused` is a `run-again` answer the engine would not carry out), `standIn` null or a stand-in reason, and `failing` at most three strings; `posted` is `true` once the `held` move that follows has written; `desc` is the hold's question as `{where, found, checked, cause?, pr?}`, kept from `decided` on, so a refused `run-again` posts the usual question after a restart. `question` may carry `id` `null` while `deputyCall.step` is `decided`, before the comment has an id; any other `question` needs an integer `id` of 1 or more. `deputyAnswered` is `null` or `{ask, hold, decision}` with `decision` `run-again` or `change`: the item's one deputy answer, which survives a stop and a new grant. `deputyCall.day`, when present, is the `{date, used, limit}` of the hold's `deputy.day`. `deputyDrafted` is `null` or `{ask, hold, answer}`, the item's one draft, seeded at admission from the engine's own `engine-deputy-draft` markers beside `deputyAnswered` and never read as an answer. `draftSent` is `null` or `true`, set by the move that writes `draftUse` `as-written` or `edited` and cleared by the move that writes `draftOutcome`. `ciSeen` is `null` or `{commit, runs}`: the card workflow's run ids of `commit` that existed when a `run-again` at CI found the branch up to date, which the CI and facts steps leave out and so never read; only the `run-again` move at CI writes it, and any run of another commit is read as before. A `decided` event's decision `run-again` means the hold was cleared and the step set to run again, not that it ran or passed; a `run-again` at a `no-ci-run` hold also ends the repository-wide setup wait (scope repo). A `question` of kind `accept` offers `accept`, `change` and `take-out` (`change` and `accept` when asked once more). `reviewed` is `true` once Review routed a pass with no finding open; Merge starts from it, and any trip back to Build clears it. `startTree` and `startCard` are what the running or next step starts from: the tree of the working copy, and the card, `null` when there is none. They are written in the same checkpoint write: at a visit's start, at a try that continues an earlier one, and when a worker passed. A worker's pass is judged from its tree and its stream and recorded before anything is read from GitHub; the checks after Build start from that record, so a failed read or a kill among them costs no second worker. `engine` is `null` or `{pid, bootId}`; `bootId` is `null` when the machine's boot id could not be read, and a reader compares boots with `sameBoot` in `lock.js`, which treats `null` as unknown. The checkpoint's own `bootId` is the boot of the last `engine` entry and stays when `engine` is cleared: the boot of the processes the item's files record. While a worker step runs, `worker` is `{name, step, try, tally}` (`tally` is the path of its tally file inside the item's folder), plus `account` when cc-router picked the account for the step and `engine` is set; while Test runs, only `engine` is. `last` is the last step that ended, and with `ends` (the visit's tries that ended badly, each `{outcome, reason, card}` and, where the next try needs it, `account`, `question` and `reading`) it says what comes next: `last.try` above the number of `ends` is a Build whose last try passed, and `build · implement` with try 0 is a visit that has not started a worker. `review · read` uses the same rule: `last.try` above the number of `ends` is a reviewer whose reply passed and waits to be routed. Test's pass empties `ends`, so Review's tries start from none. The three branch keys (#6957) feed the visit events' `branchState` and the `held` events' `behindVisits` above: `branchVisits` is `{behind, updated, conflictFiles}`, what the item's visits since its last question found (how many started behind main, whether one was brought up to date, and the newest visit's conflict size or `null`), read as `{behind: 0, updated: false, conflictFiles: null}` when absent and reset to that by each question's held move; `branchUpdate` is `null` or `{commit}`, an update a failed Test run pushed that no visit event has named yet, cleared by the visit event that carries it; `branchVisit` is `null` or `{visit, fields}`, the branch fields the visit's first `started` event at `build · implement` wrote, repeated by a later start in the same visit and cleared by a hold. `editLeft` is `null` or `{edits, step}` (#7019): the edits an accept left for the maintainer, `edits` the non-empty list of the worker's words as the question showed them, and `step` `null` or the last of `labelled`, `reopened`, `released`, `replied` done, each recorded before the next starts, so a repeat goes on from the step after it; the accept's move writes it with `step` `null`, only an accept that left an edit writes it, and a window `change` or `take-out` clears it once it has taken `edit-left` off. `askedEdits` is `null` or a list of strings (#7019): the edits the acceptance question showed (the stand-in's comment, which asks none, records them the same way before it is posted), empty when none was left; a read that fails records none and posts nothing, a fault of the setup the next pass retries; the accept carries out these and never reads the card again, and a `change`'s trip back clears it.

The number of open questions in a repository is recomputed from the checkpoints that are held, hold a pending `question`, or wait at Accept, and never stored, so it cannot drift from the questions themselves.

Token kinds: `input`, `output`, `cacheWrite`, `cacheRead`

A worker block's tokens carry each kind as a non-negative integer.

Finding states: `listed`, `open`, `fixed`, `filing`, `filed #N`

In `filed #N`, N is an issue number.

A `filing` finding is an outside defect not filed yet: the routing of its pass files it and writes `filed #N` at once. The issue's body ends in a marker line naming the item and the finding, so a restart finds an issue it already filed instead of filing it again.

Card statuses: `done`, `partial`, `gap`

A handoff card's STATUS line holds one of them.

GitHub identity sources: `hub`

Permission levels: `read`, `write`

Engine permissions: `contents: write`, `issues: write`, `pull_requests: write`, `metadata: read`, `actions: read`, `checks: read`

Report machine: `enrolled`, `no-hub-token`

Report list: `ok`, `unreadable`

Report states: `ok`, `hub-unreachable`, `no-hub-token`, `refused`

Engine values: `on`, `off`

The project card's `tests.affected` may hold only letters, digits and `._/:=-`, in words one space apart. It becomes an allow rule of a worker with Bash, so a launch of one is refused for any other value (a quote, `&&` or `*`, for example). The card's validator accepts such a value; the part that admits an item checks the rule.

The project card's `tests.baseline` is optional and follows the same rule. It is the command the Test step runs on the item's base when `tests.affected` fails on the item (else `tests.affected` runs there); when `tests.affected` selects tests by the change, set it to a command that runs the suite whole.

The project card's `tests.install` is optional, a string, and takes the same character rule (a refused value is the setup wait "tests.install may hold only letters, digits and ._/:=-, in words one space apart"). When it is set, the Test step runs it before `tests.affected`, on the committed tree, in the install sandbox, with a package store and package manager home made for that step alone, so every dependency-backed Test step installs cold. How a repository sets it up is in `docs/engine-setup.md`, under "A repository's dependencies".

The project card's merge-grants-from is a YYYY-MM-DD date. Its conventions list is optional; each entry is a convention.

Weight models: `sonnet`, `opus`. Validator rule: at least one of sonnet, opus is required; each one present is checked for the four model-weight fields, and every other key passes unvalidated.

A time (`chosenAt`, `expiresAt`, `writtenAt`, `since`, `at`) is a string in ISO 8601 with a time zone; anything else fails. A report entry needs `state`, `since` and `at`, whatever its state; `refused` needs `status` and `error` besides, and `githubStatus` (a number) may stand beside them. `error` is the hub's own code, any string. `repositories.json` is an array whose every entry is `owner/name`, each part made of letters, digits, `_`, `.` and `-` and neither part `.` or `..` (the same rule the engine uses for a repository it works in); the engine's own reader of it is not this strict. The token file's `permissions` may name any permission, each `read` or `write`: the engine refuses a file that carries one beyond Engine permissions (a name outside the set, a `write` where the set says `read`, or a level that is neither) and uses one that lacks one, a rule of the reader built from that set, not of the shape. The values of a `waiting` event's `agent` are the four report states as the report had them at the time of the wait, plus two the engine sets itself — `no-entry`: a report written in the last 3 minutes that does not name the repository; `silent`: a report that is older than that or missing. No error of the token file's validator holds a value from the file: an error names the field and what was expected. The token file's `repo` and each key of the report's `repos` follow the same `owner/name` rule as `repositories.json`, and a refused entry's `status` is a number, as `githubStatus` is.

## The launcher's words and files

What `launchWorker`, `runTestCommand`, `runInstallCommand` and `runPlainTestCommand` in `plugin/bin/lib/engine/worker.js` return and write. These words are the launcher's own; no validator in `shapes.js` checks them. `runPlainTestCommand` (#7003) runs a test command with no sandbox, for `engine sandbox`'s rerun of a failing file, and returns what `runTestCommand` does. `runInstallCommand` returns what `runTestCommand` does, plus `hosts`: what the install's proxy was asked for, one `{target, how, admitted}` entry per request. The install command's outcome uses the test command's table below; the Test step turns a failed or unstartable install into one setup wait, never a test failure, and an interrupted one stays interrupted. An install that moves HEAD or the index is a `tree-moved` fault, as a test command that moves them is, and the item stays at its checkpoint.

A `died` worker (reason `exit`) also carries `authFailed` when its stream held an `authentication_failed` line, it took no turn and no signal ended it: the error line, at most 200 characters, text the worker printed. The Build and Review steps turn it into a setup wait on the worker's account, whose `waiting.json` entry holds `login`, and never count it as a try (#6668).

| Outcome of a worker | Reasons |
|---|---|
| `ended` | null: a success result and exit 0; it says nothing about the work |
| `died` | `launch-error`: not started, or the engine could not go on recording it; `exit`: any other end |
| `ceiling` | `turns`, `context` |
| `interrupted` | `silence`, `engine-restart`, `pause` |

| Outcome of a test command | Reasons |
|---|---|
| `passed` | null: exit 0 |
| `failed` | null: any other exit, or a signal of its own; `launch-error`: the command or its sandbox could not be started, a fault of the setup |
| `interrupted` | `silence`, `engine-restart`, `pause` |

A tally is one JSON object per line, in this order:

- First line: `{"v":1,"model","effort","account"}`. `model` is the alias the launch asked for; `effort` is `default` when none was asked for.
- Process line, once, as soon as the worker runs: `{"pid","started"}`. `started` is the start time from the process listing, or null when two listings gave none; the run then goes on, its `detail` says so, and the next engine cannot kill that process. A file of an earlier version, and one of a worker that was not started, has no such line.
- Message line, for a message that is new or has grown: `{"id","model","main","u"}`. `main` is false for a subagent's message, and `u` holds the message's largest value of each token kind so far, so the last line of an `id` counts. `model` is the full model id, or null when it is not known yet.
- Closing line, once: `{"closed":true,"outcome","reason"}`. A file without it belongs to a worker whose engine was stopped.

The worker block made from a tally adds `rewritten` and `byModel`, the tokens of each kind under each model. Its `model` is the asked alias; the keys of `byModel` are full model ids, or the alias for a message that named none.

A hard kill of the engine can leave `test-{tag}/`, `test-packages-{hex}/`, `gone-{tag}/` and `test-{tag}.pid.json` in `workers/`, and `worker-*.settings.json` in the engine's settings directory, with no owner. A `test-{tag}.pid.json` also stays, with the engine running on, when the process was not seen to exit after a SIGKILL. The part that resumes an item first kills what a tally's process line or a pid file names (`killRecorded`) and then removes them. A Build visit's `test-packages-{hex}/` is held only in the memory of the engine that made it: the leftover sweep before each Build launch keeps the one its own visit has open, and the first sweep of a later engine run removes one a dead engine left.

## Versions and change

- Every version is an integer of at least 1. A reader accepts any such integer, including one larger than it knows, and rejects a missing, fractional, zero or string version.
- A shape only gains fields: the new goes beside the old, nothing is renamed, and every validator accepts unknown extra fields. A known field keeps its type and meaning.
- The event kinds are a closed set of eighteen kinds. A new kind is a contract change that needs a release note, and a copy of the validator in another repository rejects it until it re-copies: a validator copy made before `word`, `line`, `measured`, `counted`, `cleared` or `given-back` that checks `kind` rejects such an event until it re-copies. Two readers take it: the hub's event intake (`thn-inc/dispatch`, which takes it with "The Engines page") and cc-router's agent (`thn-inc/terminal-config`, on its next copy from a named release).
- Refused reasons are add-only. `edit-left` (#7019) is the newest: an accepted issue with an edit on GitHub left for the maintainer, which the door has wait whatever its size or the setting line. `given-back` (#7017) came before it: the engine gave the item back with a comment ending in the given-back marker, and the door leaves it to the session lane while that comment stands; `part-not-merged` (#7026) came before that: behind the `engine-takes-wider` setting line the door waits for a blocking part that is not merged; `failing-base` (#7012) before those: the engine's own issue for a failing base, which the door leaves to the session lane whatever its size. The one reader that validates events is the report (`report.js`, `readEvents`): a report of an older release counts a `refused` line with any of these new reasons as malformed, lists it under "malformed" and leaves it out of its counts, and aborts nothing. Admit's repeat check (`alreadyRefused`), the checkpoint and resume read events without validating them, so a run in flight on the previous release is not affected. A validator copied into another repository rejects a line with any of these reasons until it re-copies.
- The handoff card's first line is `CARD {n}`; a bare `CARD` fails. The card's limit counts the text with `\r\n` read as `\n`.
- Findings, weights and allowance carry a `v` the storyboard (the design's filled-in examples these shapes were copied from, `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/storyboard.md`) did not write; the project card keeps its `card` key and the process data its `version`.
- `sent-back` and `interrupted` are kinds of their own. The storyboard wrote both as outcomes of a `finished` event; `sent-back` requires `to` and `reason`.
- `rewritten` is required only on a `finished` worker block, and is optional on an interrupted worker block.
- `events.jsonl` is append-only history that outlives process versions, so a `finished` event for a step the process data does not know passes on its common and kind fields. A worker block it carries is still validated, including `rewritten`; only a step the process data knows as a worker step must carry one.
- The reviewer's `readings` ride on the `finished` event of the Review step's read step, and are validated when present.
- Text read from a file is split on `\r?\n`, so a Windows checkout with CRLF line endings reads the same as an LF one.
- A release that changes an example says so in its release note. The other two repositories, `thn-inc/terminal-config` and `thn-inc/dispatch`, copy the examples from a named release.
- `githubIdentity`, `githubToken`, `githubTokenReport` and `repositories` follow these rules: a reader accepts any integer `v` of at least 1, including one larger than it knows; a shape only gains fields, and every validator accepts unknown extra fields; a known field keeps its type and meaning, so a change of type or meaning is a new field, never the old name under a new `v`. Three of the four are written by the other two repositories and decided here; a shape one of them cannot meet is changed here first, in a release, and copied from it. The release that first carries these four examples is the named release: its release note lists them, and the hub and the agent write that release's tag and each file's git blob beside their copy, as they do for the event examples. Until it exists, the storyboard's examples are the copy.

Example versions: `event` 2, `checkpoint` 1, `handoffCard` 1, `findings` 1, `weights` 1, `allowance` 1, `projectCard` 1, `githubIdentity` 1, `githubToken` 1, `githubTokenReport` 1, `repositories` 1.

## Where the shapes live

- `plugin/engine/process.json` — the process data: stations, steps, limits, material kinds and the fit numbers. `routes` maps each route to its list of station names. A step's optional `routes` tag names the routes that run it at a shared station; an untagged step belongs to every route whose list names its station, and within a station a route runs its steps in file order. The optional `limits` block holds, per route, what is scoped to that route (`sendShare`, `tasks`, `tripsPerTask`, `tripsPerItem`, `splits`, `reviewReads`, `fixReads` and, in characters, `plan` and `card`); limits every route shares (`roundTrips`, `handoffCard`, `fit`) stay top-level. `plugin/bin/lib/engine/visit-size.js`'s `sizeVisit` sizes a visit from them at `fit.charsPerToken`. `fit.fixedLoad` is measured, not pictured, and `fit.trialRewrittenShare` (optional, a number from 0 to 1) is the re-written share of the trial worker's tokens; both come from `tools/engine-measure.js` and are written down in `docs/engine-setup-measurements.md`. The route is drawn from it in `docs/engine-route.md`, which `tools/engine-route-chart.js` writes and `tests/engine-route-chart.test.js` keeps current.
- `plugin/engine/briefs/{brief}.md` — the worker briefs, named by the process data's worker steps. `implement.md` (Build), `review.md` (Review) and `plan.md` (Plan, #7021) are here, and `needs.md`, a fragment appended to the Build brief only when the admitted plan's `wider` is true; a later part adds the others. The fit test measures each against its pinned size in `fit.briefs`.
- `plugin/engine/limits.json` — the limits table (#7016): one line per need word but `other`, the sandbox line's `refusals` the one list of what the engine hands back a note for; read through `plugin/bin/lib/engine/limits.js`.
- `plugin/engine/deputy.md` — the deputy's instructions for the current rule; written by a release, read by the engine for the deputy's call. Kept outside `briefs/`, so the scoring stamp does not hash it.
- `plugin/engine/scored.json` — the scoring stamps, one for each route. A route's stamp hashes that route's part of the process data (its stations, its steps, its limits, and what every route shares), its briefs, and `docs/workers/` for the small route only; once the medium route has a row, it adds its own briefs, and a named risk covers its convention documents. Each stamp holds the runs scored on those files: a run on the same files adds a run, so a run cannot be thrown away, and a run on changed files starts a new stamp and moves the old one to a history. A stamp attests those files were scored, not that they are acceptable. `tests/bin-lib/engine/scored-stamp.test.js` turns red for a route whose files changed without a rescore; its message names the file, the route and the command to run, and says whether the last stamp met its bar. Only `tools/engine-replay-score.js` writes it. The tool writes `v: 2`, and the committed file is that per-route form: the small route is scored again with the change that adds the medium route, and the medium route has no stamp until its briefs land.
- `plugin/engine/bar.json` — the bar a route's stamp has to meet, fixed by the maintainer: for each route `passes` of `of` items, the date it was `fixed`, the route it must beat (`beats`), and the scored `attempts` it may spend before the first switch-on (today the medium route: 9 of 12 medium items, beating the small route, 2 attempts). The stored verdict is informational; no reader uses it. Every reader (the stamp test, the score block, the door) recomputes it from the runs and this file, so raising the bar can turn a stamp that met its bar into one under it. A route needs two runs until one of its stamps has met its bar, and one run after that. A `bar.json` that is there but does not parse stops the tool (exit 1, nothing scored or written) and fails the stamp test with a named line.
- `plugin/engine/examples/` — one versioned example per shared file shape.
- `tests/fixtures/engine/release-1/` — the first release's examples, frozen. A later release adds a `release-2/` beside it, and `tests/bin-lib/engine/release-compat.test.js` checks every release against the current validators.
- `plugin/bin/lib/engine/shapes.js` — one validator per shape, the project-card reader, the fit check and `NEEDS_WORDS`, the closed `Needs:` list (`github`, `sandbox`, `protected`, `network`, `tool`, `remove`, `rename`, `other`), which no other module under `plugin/bin` spells.
- `plugin/bin/lib/engine/baseline.js` — `baseline.json`'s computation and its own validator, `validateBaseline`, outside `shapes.js`: `v` (1), `median`, `records` (each `record`, `pr`, `mergedAt`, `runId`, `sessionId`, `points`, `tokens`, `unattributedTokens`, `sessionRuns`, `attributedPoints`, `unattributedPoints`, `unweighted`), `date`, `rule`, `weights` (the weights file's measured date), `thin` (true exactly when fewer than ten records) and `skipped` (each `record`, `reason`). The maintainer writes it once with `tools/engine-baseline.js` (`docs/engine-setup.md`). `committedBaseline` projects a computed baseline to the form committed as `plugin/engine/baseline-medium.json`, and `validateCommittedBaseline` checks it; its fields are `v` (1), `size` (`size:medium`, or `size:low`), `median` (points per merged record), `count` (the records counted), `date`, `rule` (the counting rule), `weights` (the weights file's measured date), `thin` (true exactly when `count` is under ten), `records` (each `record`, `pr`, `mergedAt`, `points`) and `skipped` (each `record`, `reason`, sorted by record number). Fields are only added to, never renamed or retyped.
- `plugin/bin/lib/engine/period.js` — `period.json`, `merge-check-verdicts.json` and `admission-comparison.json`, with their own validators (`validatePeriod`, `validateVerdicts`, `validateComparison`), outside `shapes.js`.
- `plugin/bin/lib/engine/conventions.js` — the check on a convention's `read` document (`docs/workers/*.md`): its first line is `Source: {long document path} sha256 {hex}`, the hash of the long document's LF text, and the documents one item can be handed together stay within the process data's `convention` material limit.
- `plugin/bin/lib/engine/stamps.js` — the reader of `scored.json` and `bar.json`, with their own checks outside `shapes.js`: `readStamps` reads a `v` 1 or `v` 2 stamp file, `readBar` reads the bar, and `judge`, `evaluateRoute` and `routeVerdict` recompute a route's verdict from its runs, its frozen comparison run (`against`) and the bar on every read, never from a stored verdict. It is pure, with no file IO; `tools/engine-replay-score/stamp.js` writes the file.
- `tests/bin-lib/engine/shapes.test.js` and `tests/bin-lib/engine/process-fit.test.js` — the examples pass, broken ones fail, extra fields are tolerated, and the fit rule holds.
