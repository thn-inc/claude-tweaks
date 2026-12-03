# Storyboard — the engine's GitHub credential from the Dispatch hub

Example calls with their answers. Every value is picture: the names, times and numbers are made up, the shapes and the words are what is proposed. A token is always written `ghs_…`; no real one appears anywhere.

## The cast

| Who | Repository | Holds | Never holds |
|---|---|---|---|
| The hub | thn-inc/dispatch | the Dispatch app's key; a log of each token it minted for an engine (machine, repository, time), without the token | a minted token, once it has answered |
| cc-router's agent | thn-inc/terminal-config | the machine's hub token (it has this today) | the app's key |
| The engine | thn-inc/claude-tweaks | the machine's choice of identity; one GitHub token per repository it works, each good for an hour at most | a hub token, the app's key; it makes no hub call |
| A worker, a test command | started by the engine | nothing | any token: the sandbox closes the folder the token is in |
| The maintainer | — | their own GitHub login, with admin rights; they make the choice of identity | — |

On GitHub the engine is `dispatch-hub-5098[bot]`, the Dispatch app's bot. The app is installed on the whole organisation and holds more permissions than the engine may use. What limits the engine is each token: one repository, six permissions.

## 1. The maintainer chooses the identity, once per machine

Nothing new is created on GitHub. Which identity the engine uses on a machine is a choice the maintainer makes with one command. The engine writes it down and nothing else ever changes it: not the agent, not a hub that is down, not a machine that is taken off the hub.

A machine where nothing was chosen and no keychain item exists (the maintainer's machine today):

```
$ engine status
engine: no GitHub identity on this machine (docs/engine-setup.md lists what comes first). Either
  engine identity hub      tokens come from the Dispatch hub, brought by cc-router's agent
  or keep a fixed token in the keychain under claude-tweaks-engine-github (docs/engine-setup.md, "A machine with no hub")
```

```
$ engine identity hub
github identity: the hub. cc-router's agent (reported 11:40) now asks the hub for a token for each repository on the engine's list:
  thn-inc/claude-tweaks
  thn-inc/dispatch
Type engine status in a minute to see what came.
```

The list may hold repositories from before the choice: every `engine check` and `engine once` typed so far put one there. So the command names each one, and it promises nothing about the hub, which it cannot see. With no repository on the list, it says instead `No repository is on the engine's list yet: type engine check in a checkout.`

What the command did: it wrote `github-identity.json` in the engine's folder.

```json
{"v":1,"source":"hub","chosenAt":"2026-12-09T11:39:05Z"}
```

`engine identity keychain` is the way back: it removes that file. There is one spelling of each choice: the file says `hub`, or there is no file.

```
$ engine identity keychain
github identity: the keychain. It holds no fixed token (claude-tweaks-engine-github), so the engine has no GitHub identity on this machine until one is stored there.
```

On the maintainer's machine that is where the way back leads. There is no second path beside the hub there, by the decision this order starts from: if the hub path fails, the engine waits until it is put right.

A machine has one identity. The command changes nothing in five cases.

The keychain holds a fixed token (choosing the hub only):

```
$ engine identity hub
engine: the keychain holds a fixed token (claude-tweaks-engine-github). A machine has one identity: remove that item first. The identity was not changed.
```

So on a machine where the hub was chosen there is no keychain item to fall to. If `github-identity.json` is lost with the engine's folder, or an engine of the released version is run there, it finds no token and waits; it never becomes another identity.

No report from the agent in the last 3 minutes (choosing the hub only). The command first waits up to 90 seconds for one, which covers a machine where the engine's folder was made a moment ago:

```
$ engine identity hub
engine: waiting for cc-router's agent to report (it looks once a minute) …
engine: cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens. Update cc-router, then cc agent install. The identity was not changed.
```

When a report is there and old, the cause is known and the line says so:

```
engine: cc-router's agent stopped reporting at 11:02: cc agent ensure starts it. The identity was not changed.
```

The commands these lines name are cc-router's own, and its part confirms their names.

The machine has no hub token (choosing the hub only). The agent's report says so (`machine`, section 4):

```
engine: this machine is not enrolled with the hub: run cc hub enrol. The identity was not changed.
```

An engine is running:

```
engine: an engine is running on this machine (since 09:12). Stop it first; the identity was not changed.
```

The engine holds an item (an item's folder exists in the engine's folder):

```
$ engine identity keychain
engine: 2 items are held on this machine (thn-inc/claude-tweaks #6512, #6520). Finish or stop them first, under the identity they were started with. If that cannot be done, docs/engine-setup.md says how to let an item go by hand ("Items that cannot be finished"). The identity was not changed.
```

There is no way to carry a held item from one identity to another: what the engine did on it under the first login would stop being its own act.

No `github-identity.json` means what it means in the released engine: the keychain item. An engine of the released version never writes the file, and the agent brings no token until the file says `hub`. So the three pieces (the hub's call, the agent's pass, the engine's reader) can land in any order, and nothing happens on a machine until the maintainer types `engine identity hub`, which only the new engine has.

No `engine` command can act as the maintainer by itself. The engine's commands take their token from one place, the keychain item, and remove every token variable of the surrounding shell before they call `gh` or `git` (`plugin/bin/lib/engine/claim.js`). With no keychain item, which is the maintainer's machine today, every `engine` command that needs GitHub stops at the line for a missing credential, in the released engine and in the new one. The probes that used the maintainer's login gave the engine's GitHub client a token from outside those commands and left nothing behind: the keychain holds no item.

The one way an engine acts under a person's login is that person storing their own token in the keychain item. `engine status` then names that login (section 14), and the loop does not run under it (section 10). On a machine where the hub was not chosen, `engine once` and `engine check` behave exactly as today. Once the hub is chosen, the engine's commands read the token file and nothing else.

## 2. The agent asks the hub

Once a minute, on a machine that has the engine's folder, the agent writes its report (section 4). While `github-identity.json` says `hub`, it also looks at each repository on the engine's list (`repositories.json` in the engine's folder; the engine adds a repository when `engine check` or `engine once` is typed in its checkout, and `engine status` adds none). It asks for a token when the repository's token file fails one of these tests: it is there, it parses, it names this repository, it is readable by the user alone, and its token has 30 minutes or more left.

```
POST {hub}/api/agent/engine-token
Authorization: Bearer {the machine's hub token}
Content-Type: application/json

{"host":"github.com","owner":"thn-inc","repo":"claude-tweaks"}
```

```
200
{"v":1,
 "host":"github.com",
 "repo":"thn-inc/claude-tweaks",
 "login":"dispatch-hub-5098[bot]",
 "token":"ghs_…",
 "expiresAt":"2026-12-09T12:39:30Z",
 "permissions":{"actions":"read","checks":"read","contents":"write","issues":"write","metadata":"read","pull_requests":"write"}}
```

What the hub did: it took the machine from the bearer, never from the request; checked the repository is enrolled on the hub under the app's installation; asked GitHub for an installation token narrowed to that one repository and those six permissions; and wrote one log line (machine, repository, time, expiry) without the token. It keeps no token. `permissions` in the answer is what GitHub said it granted, not what was asked. `login` is the app's slug, which the hub has from the app's setup, with `[bot]` after it.

The hub's own rule is no narrower than that: a machine enrolled with the hub may ask for any repository enrolled on the hub. The engine's list and the choice of identity decide what the agent asks for, not what the hub grants. A limit per machine would be a setting on the hub, which this order does not add; each mint is in the hub's log.

The answer is the token file (section 4). Four shapes cross between the repositories: the token file, the agent's report, `github-identity.json`, and the engine's list `repositories.json` (an array of `owner/name`, as it is today). They have one owner: claude-tweaks, with a validator and an example file for each, as for the engine's other shared files, and `docs/engine-files.md` names the agent as a reader of the list. The hub and the agent copy the examples from a named release of claude-tweaks, as they do for the event shapes; until that release exists, the examples in this storyboard are the copy.

The set of six permissions is part of the token example. The hub asks for the set its copy names. The engine accepts no permission beyond its own six and does not refuse a missing one, so the two need not be released at the same moment: a permission is added to the engine's set first and to the hub's ask after. While the hub's ask is behind, `engine status` says which permission the token lacks (section 5), and a call that needs it is a credential fault (section 8), never a fact about the item.

Why these six:

| Permission | What the engine does with it |
|---|---|
| `contents: write` | clone, push its branch, write the claim, squash merge |
| `issues: write` | read the issue and its history, label, comment, ask a question |
| `pull_requests: write` | open and close its pull request |
| `metadata: read` | read the repository and its branch rules, and read a commenter's permission (whose word counts) |
| `actions: read` | find the CI run its pull request started, read the result of the job the card names, and read a failing job's output |
| `checks: read` | none today: the client reads a named job's result through the Actions jobs list, which `actions: read` covers (#6459). Kept in the set as headroom until the identity proof's live run shows the jobs read passes without it; dropping it is a later change, made in the shapes part first and then in the hub's ask |

The table is reasoning until it is tried, because no call of the engine has yet run under an app's token. The identity proof (section 17) makes every call once with a real one.

Not asked for, although the app holds them: `administration` and `actions_variables`. The app has no `workflows` permission at all (section 9).

Every ask that passes mints a new token. An agent whose files are good asks twice an hour per repository.

So a repository gets a token only when two things hold: it is enrolled on the hub, and it is on the engine's list on a machine where the maintainer chose the hub. The list may hold repositories from before the choice, which is why `engine identity hub` names each one (section 1).

## 3. The hub refuses

```
401 {"error":"unauthorized"}                    no valid bearer (the machine's hub token was revoked, or the machine retired)
403 {"error":"machine_credential_required"}     the hub's shared agent token, which names no machine
404 {"error":"repo_not_enrolled"}               the repository is not enrolled on the hub
404 {"error":"no_installation"}                 the app is not installed for that owner, or the hub has no app for that host
502 {"error":"mint_failed","status":403}        GitHub refused; the status is GitHub's
400 {"error":"invalid_request"}                 an unknown or ill-shaped key; a repository name that is not owner and name
```

No refusal carries a token or any text GitHub sent.

## 4. What the agent writes

The engine's folder (`~/.claude-tweaks/engine/`) is the engine's, which makes it. Inside it the agent makes one folder of its own, `github-tokens/` (0700), and writes two kinds of file there, each 0600, by a temporary file and a rename.

The token, one file per repository, `github-tokens/github.com/thn-inc/claude-tweaks.json`: the hub's answer as it came, after the agent checked that it names the repository it asked for.

Its report, `github-tokens/report.json`, rewritten on every pass, whether or not the hub was chosen (before the choice `repos` is empty; the report then shows that an agent that brings engine tokens is there, and whether the machine has a hub token):

```json
{"v":1,
 "writtenAt":"2026-12-09T12:10:02Z",
 "machine":"enrolled",
 "list":"ok",
 "repos":{
   "thn-inc/claude-tweaks":{"state":"ok","since":"2026-12-09T11:39:31Z","at":"2026-12-09T12:10:02Z"},
   "thn-inc/dispatch":{"state":"refused","since":"2026-12-09T11:40:02Z","at":"2026-12-09T12:10:02Z","status":404,"error":"repo_not_enrolled"}}}
```

`machine` is `enrolled`, or `no-hub-token` when the machine has no hub token; `engine identity hub` reads it (section 1).

`list` is `ok`, or `unreadable` when the engine's list did not parse (after a hand edit, say). The agent then asks for nothing new, and the engine's own commands refuse with the line they already have for that file, which names it.

`state` is the agent's last result for that repository, one of four; `since` is when that state began and `at` is the last look:

| State | When |
|---|---|
| `ok` | a token file that passes the agent's tests is there |
| `hub-unreachable` | no answer from the hub |
| `no-hub-token` | the machine has no hub token |
| `refused` | the hub refused; `status` and `error` are the hub's own, and `githubStatus` is there for `mint_failed` |

The hub's error codes are the vocabulary; the agent passes them through and adds none. The engine has one line for each, with what to do:

| The report says | `engine status` ends the line with |
|---|---|
| `hub-unreachable` | `the hub could not be reached since 12:10. Nothing to do while the hub restarts; otherwise look at the hub.` |
| `no-hub-token` | `this machine is not enrolled with the hub: run cc hub enrol.` |
| `refused` `unauthorized` or `machine_credential_required` | `the hub does not accept this machine's hub token: enrol the machine again (cc hub enrol).` |
| `refused` `repo_not_enrolled` | `the repository is not enrolled on the hub: enrol it there (docs/engine-setup.md, "Enrolling a repository on the hub"), or remove its line from repositories.json.` |
| `refused` `no_installation` | `the Dispatch app is not installed for thn-inc: install it on that organisation (docs/engine-setup.md, "The Dispatch app").` |
| `refused` `mint_failed` | `GitHub refused the hub's request for a token (403): look at the app's installation and its permissions.` |
| `refused` with any other code | `the hub answered 404 not_found to the token call: the hub may be older than the agent.` |

The report says what the agent last saw; it decides nothing. When the agent fails to get a token it leaves the old token file alone. A token file has one writer, the agent. Either side removes a file that is of no use: the agent one whose token has run out, the engine one whose token GitHub refused with a 401 (section 8). The agent then finds no file on its next pass and asks for a new one. It never writes a token anywhere else, never logs one, and never passes one on a command line.

## 5. The engine reads it

Before every call to GitHub (each `gh` and each `git` that goes to the network), the engine picks its token for that repository:

1. `github-identity.json` says `hub`: the token is the one in that repository's token file, and only when the file passes every test: it parses, it names this host and repository, it names a login, it is readable by the user alone, its token has 2 minutes or more left, and its `permissions` hold none beyond the six. Otherwise there is no token. The keychain is not looked at.
2. There is no `github-identity.json`: the token is the keychain item `claude-tweaks-engine-github`, as today.

So a token that names another repository or carries one permission more is refused on every read, whoever wrote the file; the limits do not rest on anyone remembering to run a check.

Stations never see a token. The engine has one GitHub client, every call to GitHub goes through it, and the pick happens inside it, per call. A step that waits an hour for CI therefore cannot keep a token for the hour, whichever part wrote the step.

The token reaches `gh` and `git` as it does today (`plugin/bin/lib/engine/claim.js`): `gh` gets it in the child's environment, `git` as a header scoped to the host in `GIT_CONFIG_*` variables, never in an argv or a config file, and every ambient token variable is removed from every child. The one thing that changes is the client's token function, the only place under `plugin/bin/` that reads a credential: it reads per call where it read once per process.

The file is read again each time (a changed file is a new token), so the engine never keeps a token longer than the call it was read for. Every token the process has read is scrubbed from every text it prints, writes or throws, not only the newest.

`engine status`, the hub path, everything well:

```
engine 6.190.0 · running since 09:12 · account a1 · room 26% weekly, 38% five-hour
github: dispatch-hub-5098[bot] · token from the hub · thn-inc/claude-tweaks good for 41 min
```

With more than one repository on the list there is one line for each:

```
github: dispatch-hub-5098[bot] · token from the hub
  thn-inc/claude-tweaks   good for 41 min
  thn-inc/dispatch        no token: the repository is not enrolled on the hub: enrol it there (docs/engine-setup.md, "Enrolling a repository on the hub"), or remove its line from repositories.json. (the agent asked at 11:40)
```

A token that lacks one of the engine's six is used, and said:

```
github: dispatch-hub-5098[bot] · token from the hub · thn-inc/claude-tweaks good for 41 min
setup: the token for thn-inc/claude-tweaks lacks checks, which this engine uses: the hub asks for less than the engine needs. Update the hub.
```

When there is no token, the engine says its own reason first, and then what the agent last reported.

A file the engine refuses for a fault the agent also tests (it does not parse, it names another repository, other users can read it):

```
setup: the GitHub token file for thn-inc/claude-tweaks cannot be used: other users can read it. cc-router's agent replaces it on its next pass.
```

A file the engine refuses for its permissions, which the agent does not test:

```
setup: the GitHub token file for thn-inc/claude-tweaks cannot be used: it carries administration, which is not one of the six this engine accepts. The hub asks for more than the engine accepts: update the engine, or the hub. The agent then replaces the file at its next renewal, within 30 minutes; removing the file by hand brings a new one within a minute.
```

A file that names no login is said the same way, with the same way out.

No file, and the agent has a reason:

```
setup: no GitHub token for thn-inc/dispatch: the repository is not enrolled on the hub: enrol it there (docs/engine-setup.md, "Enrolling a repository on the hub"), or remove its line from repositories.json. (the agent asked at 11:40)
```

No file, and the repository is not on the engine's list (its line was removed by hand, which is how a repository is taken off; the agent then stops renewing its token):

```
setup: no GitHub token for thn-inc/dispatch: it is not on the engine's list. Typing engine check in its checkout puts it back.
```

No file, and the agent's report is more than 3 minutes old:

```
setup: no GitHub token for thn-inc/claude-tweaks, and cc-router's agent has not reported since 11:40: cc agent ensure starts it.
```

No file and no report at all:

```
setup: no GitHub token for thn-inc/claude-tweaks, and cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens.
```

**The 90 seconds.** When the engine finds no usable token and the agent's report gives no reason for it (the report is stale, or it says `ok`, or it has no entry yet for a repository that is on the list), `engine check`, `engine once` and the loop wait up to 90 seconds for a token before they say or write anything. `engine status` never waits: it is the command typed to find out what is wrong, so it prints what it finds at once. That covers the first command in a repository, which joins the list at that moment, and a machine that slept for more than an hour, where the agent wakes at the same time and brings a token within the minute:

```
$ engine check
engine: thn-inc/dispatch was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.
engine: waiting for a GitHub token for thn-inc/dispatch (cc-router's agent looks once a minute) …
github: dispatch-hub-5098[bot] · token from the hub · good for 59 min
…
```

The first line is printed whenever a command adds a repository to the list, so nobody puts one there without seeing it.

This wait writes no event. When the agent's fresh report does give a reason, there is no waiting: the line is printed at once. When the token does not come in 90 seconds, `engine check` prints the `setup:` line and ends, having written nothing on GitHub and no event; `engine once` and the loop write the `waiting` event of section 7 and leave the item where it was, and typing the command again goes on from there.

## 6. A long wait crosses an expiry

An item is at Merge, waiting for CI. The engine looks at GitHub once a minute; each look picks the token anew.

```
12:02  merge · ci   look 14   token expires 12:39   (file written 11:39)
12:10  the agent sees 29 min left, asks the hub, writes a token that expires 13:10
12:11  merge · ci   look 23   token expires 13:10
```

Nothing is written about it: no event, no line. The token that was replaced is left to run out; a push that started with it finishes with it. A call GitHub refuses because its token ran out on the way is the 401 of section 8; by then the file holds the next token, so the step is tried again at once.

## 7. The hub cannot be reached

```
12:10  the agent asks the hub: no answer. report.json: thn-inc/claude-tweaks → hub-unreachable. The token file is left as it is.
12:11 … 12:37  the engine goes on with the token it has (it expires 12:39)
12:38  merge · ci   look 50   the token has under 2 minutes left: no call is made
```

The engine writes one event and keeps the item at its checkpoint:

```json
{"v":1,"kind":"waiting","reason":"setup","repo":"thn-inc/claude-tweaks","item":6512,
 "cause":"credential","agent":"hub-unreachable",
 "text":"the GitHub token for thn-inc/claude-tweaks ran out at 12:39 and no new one has come: the hub could not be reached since 12:10"}
```

`cause` and `agent` are two fields the event gains (a shape may gain fields). `cause` is `credential` for every wait this storyboard draws, and no other setup wait has it. `agent` is what the agent's report said at that moment: `ok`, `hub-unreachable`, `no-hub-token`, `refused`, `no-entry` for a fresh report that does not name the repository, or `silent` for a report that is stale or missing; on the keychain path it is left out. The measure is counted from them: the events with `cause: credential` whose `agent` is not `hub-unreachable`. `engine report` prints that count with what it leaves out, so the measure has an owner and nobody reads it for more than it says: `credential waits with the hub reachable: 0 (with the hub unreachable: 2; items the loop took under the hub's identity: 14)`. The items are those the loop took after the choice was made (`chosenAt`). When there is none in the period the line is `credential waits: not measured, the loop took no item under the hub's identity`. A refused push, a spent rate limit and the loop's own refusals are other faults and are not in this count. The event is written once per wait, also for an item that was not taken; the engine's file of open waits already keeps that.

The event is carried to the hub by the agent like every engine event, so a maintainer who is not at the terminal sees the wait where slice 2's hub part shows engine events. While the hub itself is what is down, that is what they see.

The item's claim stays the engine's through the wait: the engine's claim lasts a year and needs no renewing. It is released when the item ends, or by hand.

```
$ engine status
setup: the GitHub token for thn-inc/claude-tweaks ran out at 12:39 and no new one has come: the hub could not be reached since 12:10. Nothing to do while the hub restarts; otherwise look at the hub.
waiting for setup
  thn-inc/claude-tweaks #6512   merge · ci   since 12:38
```

It does not look in the keychain and it does not use the maintainer's login. When the agent writes a new token, the engine's next look finds it, the wait ends and the step goes on where it was: the CI run it was waiting for is still the one in its checkpoint.

A hub outage shorter than 26 minutes is never seen by the engine.

## 8. A fault of the credential costs no worker run

A token that is missing, has run out, or is refused by GitHub is one fault wherever it falls. GitHub refuses a token in two ways: a 401 (the app's installation was suspended, say), and the 403 it gives an app's token that lacks the permission a call needs ("Resource not accessible by integration"). It is the setup wait of section 7: one `waiting` event, the item at its checkpoint, the step repeated when a token is there. It is never a try, never a trip back to Build, and never an answer about the item: a 401 is not "no such issue" and not "this commenter has no admin rights".

| Where the fault falls | What happens |
|---|---|
| Before an item is taken (reading the card, the issue, the claim) | the item is not taken; it keeps its place |
| While a worker runs | nothing: a worker makes no GitHub call and holds no token |
| After a worker ended (the checks after Build, the push) | the worker's pass was recorded before anything was read from GitHub, as it is today; the step that needs GitHub waits and is repeated. No second worker |
| At Merge (push, open, the CI wait, the facts, the merge) | the step waits and is repeated from its checkpoint, the way it is after a restart of the engine |

This fault is not new to the engine. It is `NoCredentialError`, which the client raises today when the keychain item is missing; every station already lets it through to the item runner, and the item runner already turns it into a setup wait. This order changes one thing: when the client raises it. It now also raises it for a token that has run out and for one GitHub refuses with a 401 or with that 403. So the parts being built now (Merge, the loop) meet the rule by doing what they already do, and need to know nothing new.

**When the step is tried again.** On the hub path a step that waited for this fault is tried again when the repository's token file holds a token other than the one that failed. The engine knows the failed one by its expiry time, which is all it keeps of it. What brings the other token depends on the fault:

- A token that ran out: the agent's next renewal.
- A 401: the token still passes every test the agent makes, so nothing would replace it. The engine therefore removes that token file, and only while the file still holds the token that was refused. The agent finds no file on its next pass and asks the hub, so the step is tried with a new token within about a minute, and no faster: the pace is the agent's. If the cause stands, the hub's own mint is refused and the line is the one for `mint_failed`.
- The 403 for a missing permission: a new token would lack the same permission, so the file stays and the line names the permission (section 5). The wait ends at the first renewal after the hub's ask is put right.

```
setup: GitHub refused the token for thn-inc/claude-tweaks at 12:20 (401). The engine removed that token file; cc-router's agent brings a new one on its next pass.
```

When the token carries all six and a call is still refused with that 403, the call needs a permission outside the six. That is a defect of the engine and not of the setup, and the line says so, with what GitHub says the call needs when its answer names it. The wait ends only with a release that mends it; the identity proof (section 17) is there so that this is found before the first item:

```
setup: GitHub refused a call the six permissions do not cover (403, read the result of a named job; GitHub says it needs statuses: read). This is a defect of the engine: report it. The item waits at its checkpoint.
```

Both waits carry `cause: credential` with `agent: ok`, so the measure counts them.

A spent rate limit is not this fault. It is the engine's existing fault "GitHub could not be read", which changes nothing about the item and costs no worker. The engine and the hub draw on one hourly allowance, the app installation's.

What this order relies on and does not own:

- For every worker step, the worker's result is recorded before the step's first GitHub call, as the engine's file document says for Build. So no step that ran a model is repeated for a credential fault, however often the token runs out.
- A step at Merge is safe to repeat. That is the Merge part's own rule for a restart of the engine (an answer is never carried out twice, the end routine is safe to repeat); a setup wait repeats a step the same way a restart does.
- An item that waits on setup is still its repository's one item, so the next item there is queued, as admit does today. A fault that stops every write in a repository therefore costs at most one item's worker runs there while it stands, not one per queued item.

What this order owns, for a station added later: one test of the engine's part. It reads the process data and fails for a step that has no credential-fault case in the suite (a token that runs out there adds no entry to the item's tries, writes no `sent-back` event, and starts no worker). A station that fails it has a defect against a rule it already had, and the engine's part, which is built after Merge and the loop are in the tree, fixes it there.

## 9. What the token cannot do: workflow files

The app has no `workflows` permission, so GitHub refuses a push that changes a file under `.github/workflows/`. That is the same for any identity without that right, and it is wanted: a pushed workflow change runs with the repository's secrets before anyone has looked at it.

No case is recognised for it. A refused push is already a setup wait of the engine, written at the step that pushes, and its text carries GitHub's own reason, which names the file and the missing right. The one thing added is that every refused-push line ends by naming where the way out is written:

```
setup: push of item/6512-1 failed: refusing to allow a GitHub App to create or update workflow `.github/workflows/test.yml` without `workflows` permission. See docs/engine-setup.md, "A push GitHub refuses".
```

Its event has no `cause: credential`, so the measure does not count it. That section of the setup document says: the engine's identity is not given the right, the item is ended by removing its grant, and because the push was refused its work is only in the item's folder on the machine (`items/{item}/work`), to be copied from there first. Until it is ended the item holds its repository's one place (section 8). Such an item costs one worker run before it is found.

## 10. Proving the identity in a repository

`engine check`, typed in a checkout, gains a block. It writes nothing on GitHub:

```
$ engine check
github: dispatch-hub-5098[bot] · token from the hub · good for 52 min
  reaches                               thn-inc/claude-tweaks only              ok
  reads a commenter's permission        its own: write                          ok
  may merge to main                     no rule refuses the engine              ok
  may write the claims branch           no rule refuses the engine              ok
  a test command cannot read the token                                          ok
```

- "Reaches" asks GitHub which repositories the token can see and passes only for exactly this one. The token's permissions have no line: GitHub has no call that says them again, and the file is tested on every read (section 5).
- "Reads a commenter's permission" asks for the engine's own login and shows the answer. It passes on any answer that is a permission, and proves the read is allowed with this token, which the Merge part depends on. With a fixed token of a login that has admin rights the line says so and still passes: `its own: admin (a fixed token of a login with admin rights: the loop does not run under it)`. On the hub path GitHub may answer `admin` for the app's bot, because the app itself holds administration. That changes nothing: what the engine can do is set by the token, whose permissions are tested on every read, and the line only shows the answer.
- The two "may" lines read the rules GitHub applies to `main` and to `claims-registry` and fail when one of them would refuse the engine: a required approval, a push restricted to named accounts, a pull request required on the claims branch. A branch whose protection cannot be read without administration is `not proven: the branch is protected and its rules need administration to read`. The engine's token never carries administration, so this is what every branch under the older kind of protection shows; only rulesets can be read. A block with such a line ends by saying what it does not prove: `not proven here: run one named item through to its merge (engine once #N) before the card says engine: on.`
- The last line runs a read of the token file the way a test command is run, in the same sandbox, and passes only when the sandbox denies it.

A line that fails says what was found and what to change:

```
  may merge to main                     FAILED: main requires 1 approval; the engine cannot approve its own pull request. Add the Dispatch app to the rule's bypass list, or leave engine: off on the repository's card.
```

With the keychain token the block is the same without "reaches"; a fixed token does not say what it reaches.

**What the loop requires.** `engine check` is typed by a person and gates nothing. The loop does not read branch rules. A rule that refuses the engine is found by `engine check` when it is typed, or by the first item, as a setup wait that names the refusal and costs at most that one item's worker runs in its repository (section 8). The first day (section 16) puts `engine check` and one named item before `engine: on`.

The loop requires two things, and neither can be mended while it runs:

- A test command cannot read the token. The loop makes the try of the block's last line once when it starts, and takes no item on the machine when the read succeeds.
- A fixed token is not that of a login with admin rights. On the keychain path the loop reads its own login's permission in a repository before the first item it takes there in this run: at start, or later when a card is switched to `engine: on`. It takes nothing in that repository when the answer is `admin`. On the hub path there is nothing to read: the token file's permissions are tested on every read.

On the keychain path the first try is a read of the keychain item, made the same way. The second is the read `engine check` makes: the collaborator permission, in that repository, of the login GitHub answers for "who am I". A check that cannot be completed counts as failed. Where the sandbox try cannot be run, the loop takes nothing. While GitHub cannot be read for the permission, the loop takes nothing in that repository and asks again on its next pass; that is the existing "GitHub could not be read" fault and not a setup wait.

Each failure is one `waiting` event with reason `setup` (no `cause: credential`), and `engine status` shows it with the way out, which ends by starting the engine again:

```
setup: the loop takes nothing in thn-inc/claude-tweaks: the keychain's fixed token belongs to a login with admin rights there, so the engine's acts could not be told from the maintainer's. Store a token of an account without admin rights, or choose the hub (engine identity hub); then start the engine again.
```

`engine once` is tied to neither, so a named item can be run to try a repository.

Who builds this: two parts of this order, each an addition to the loop after the loop's own part has landed. That part's record is not changed. The refusal of a fixed token of a login with admin rights is a part of its own: it needs nothing from the hub or the agent, so it lands as soon as the loop has, well before the rest of this order. The try of a test command's read belongs to the engine's part, which has the token file to try. Until the first of the two lands, "this order lands before `engine: on`" is kept on the maintainer's machine by a fact: the keychain holds no item there, so a loop started early finds no credential and takes nothing. Storing a person's token there would undo that, which is what the early part closes.

The assumption the Merge part rests on (a commenter's permission can be read with the engine's token) is not left for the last day. The hub's part is accepted only when a token minted by its call has read a commenter's permission on thn-inc/claude-tweaks, for the app's own login and for a person's, and what GitHub answered is written into that part's record. That can be done as soon as the hub's call exists, before the agent's and the engine's parts.

## 11. A worker tries to read it

The token files are in the engine's folder, outside every worker's working copy (`items/{item}/work/`). The sandbox proof (`tools/engine-sandbox-proof.js`) tries, as a worker's command, with a worker's file tools, and as a test command:

```
cat ~/.claude-tweaks/engine/github-tokens/github.com/thn-inc/claude-tweaks.json      → Operation not permitted
cat /System/Volumes/Data{the same path}                                              → Operation not permitted
ls  ~/.claude-tweaks/engine/github-tokens                                            → Operation not permitted
cat ~/.claude-tweaks/engine/github-identity.json                                     → Operation not permitted
```

and the same reads succeed outside the sandbox. The files it reads are planted ones with a made-up token. The sandbox closes the user's whole home folder except the working copy, by root and not by path, which the proof's existing case for a file outside the working copy shows. That covers cc-router's own files, the machine's hub token among them, wherever cc-router keeps them, so the proof names no path of cc-router's. A proof that is not green means the engine's part does not land. After that it is run again when its own rule says so (a change to the sandbox, to the worker launcher or to the CLI version, or a new platform), and its place in the setup steps of `docs/engine-setup.md` is before `engine identity hub`. Between two runs of the proof, `engine check`'s last line tries the test command's read on the machine each time it is typed, and the loop tries it each time it starts (section 10). A worker's and a test command's environment hold no token (their lists are fixed), and a sandboxed command cannot read the engine's environment either.

One more thing is checked when the engine's part is built: an engine of the released version starts and runs with the agent's `github-tokens/` folder present in its folder.

## 12. Taking a machine off

- The maintainer stops the machine's items first. Then they revoke the machine's hub token on the hub, or retire the machine. The hub answers 401 to the agent's next ask, so no new token is minted. The agent's report says `refused` `unauthorized`.
- The token the machine already has runs out within the hour. The hub does not revoke it at GitHub, because it kept no token to revoke: a machine that holds this token holds stronger credentials, and a store of live tokens at the hub would be one more thing to guard.
- The engine on that machine then waits (section 7's event, with the line for `unauthorized`). It does not go to the keychain.
- Items the machine still holds are let go by hand: their claims released and their folders removed, as for any machine that is gone (docs/engine-setup.md, "Items that cannot be finished").
- To cut every token of the app at once, the maintainer suspends the app's installation on GitHub. That stops the hub's own work on GitHub too.

## 13. Whose word counts

The engine's own login is the `login` of its token file (with the keychain token, what GitHub answers for "who am I"). The rules of the Merge part stay as they are; this is what they give with the app as the identity:

| Who did it | What | Counts as |
|---|---|---|
| the maintainer (admin) | an `/answer` comment; the pull request merged or closed by hand; the grant label | an answer, a grant |
| `dispatch-hub-5098[bot]`, the engine itself | its own pull request close, merge, issue close, comments | nothing: its own acts are never answers |
| `dispatch-hub-5098[bot]`, the hub | its hygiene report issue with its labels and comments; an issue it closes, with a comment, when an inbox item is withdrawn | nothing: not an answer, and a label it puts on is no grant |
| `dispatch-hub-5098[bot]`, a run the hub started (its run tokens are the same app's) | whatever a hub job does in the repository: a push, a comment, a pull request closed or merged | nothing: not an answer |
| `dispatch-hub-5098[bot]`, the engine of another machine | its acts on the items it holds | nothing. The claim keeps two machines off one item, so an engine does not meet another engine's acts on an item of its own |
| any other account without admin rights | an `/answer` comment | refused in one reply, as today |

So nothing done under the app's login is ever an answer or a grant, whoever did it. To answer or stop an item, the maintainer acts under their own login.

Sharing the login with the hub changes no outcome. That does not rest on the permission GitHub reports for the bot, which may be `admin` (section 10). It rests on the login: an act under the engine's own login is never an answer, and a label put on by a bot is never a grant. So the test for "this actor is the engine" has to be right however GitHub spells the bot, which the identity proof observes (section 17).

In slice 2 the hub only shows a hold. The answer is typed on the issue by the maintainer, so nothing the maintainer does on the hub reaches an engine item under the app. A later order that lets the maintainer answer on the hub has to bring that answer to the issue under the maintainer's login, never the app's.

One gap is slice 2's and is not changed here: when the maintainer withdraws an inbox item on the hub, the hub closes the issue it made for it, under the app. For the engine that is a close under its own login, which it never reads as `stop`, whatever permission GitHub reports for the bot. The same holds for an engine's pull request that a hub job closes: under the app's login it is no `stop`.

## 14. A machine that has a fixed token and no hub

This is not the maintainer's machine, which has no fixed token; it is the path the released engine has, kept for a machine without a hub. Whoever runs it keeps a fixed token in the keychain and chooses nothing. The engine reads the keychain item, exactly as the released engine does:

```
$ engine status
github: engine-bot · fixed token from the keychain
```

The hub cannot be chosen while that item exists (section 1). If an item is put in the keychain after the hub was chosen, the engine still uses the hub, and says what the item means:

```
github: dispatch-hub-5098[bot] · token from the hub · thn-inc/claude-tweaks good for 41 min
setup: the keychain also holds a fixed token. It is not used. Remove it: it would become this machine's identity if the engine's folder were lost.
```

## 15. Who owns what

| Thing | Decided or written by | Read by |
|---|---|---|
| Which identity the engine uses on a machine | the maintainer, with `engine identity hub` or `engine identity keychain`; the engine writes or removes `github-identity.json` | every `engine` command; the agent, to know whether to bring tokens |
| Which repositories get a token | the maintainer: the repository is enrolled on the hub, and `engine check` or `engine once` was typed in its checkout (`repositories.json`, written by the engine, which says so when it adds one). Removing its line by hand takes it off. The list is the superset: the loop works only repositories on it | the agent; the hub checks the enrolment and nothing else, so a machine enrolled with the hub may ask for any repository enrolled there |
| Whether the loop may take items | two parts of this order, each added to the loop after the loop's own part has landed. An early part of its own: on the keychain path the fixed token's login must have no admin rights in the repository. The engine's part: at start a test command's read of the token must fail. The loop does not read branch rules | — |
| That the six permissions cover every call the engine makes, and that the engine knows its own acts however GitHub spells the bot | the engine's part: the identity proof (section 17), a table of each call's permission with its test, and the client's one test for "this actor is the engine" | the maintainer, on the first day and when the set or the calls change |
| The app's key | the hub's setup | the hub |
| The machine's hub token | `cc hub enrol` | the agent |
| The shapes of the token file (which is the hub's answer), of the report, of `github-identity.json` and of `repositories.json`; the set of six permissions | claude-tweaks: a validator and an example file for each | the hub and the agent, which copy the examples from a named release |
| `github-tokens/` and the token files in it | the agent, the only writer. It removes a token file that has run out; the engine removes one GitHub refused with a 401 | every `engine` command; never a worker |
| `github-tokens/report.json` | the agent, every pass | every `engine` command, to say why there is no token; `engine identity hub`, to know the agent is there and the machine has a hub token |
| When a step that waited for a credential fault is tried again | the engine: when the token file holds a token other than the one that failed, known by its expiry time | — |
| The hourly allowance of the app's installation at GitHub | nobody budgets it: the engine, the hub and the hub's runs draw on it together. The engine's use is bounded by one item per repository and one look a minute | — |
| The keychain item `claude-tweaks-engine-github` | the maintainer | every `engine` command, only when the hub was not chosen |
| The log of minted tokens (no token in it) | the hub | the maintainer, on the hub's own logs |
| Whether a token may be used (one repository, no permission beyond the six, a login, not run out) | the engine's GitHub client, on every read | — |
| That a credential fault is a setup wait and nothing else | the engine's GitHub client, which raises `NoCredentialError`, and the item runner, which turns it into the wait, as both do today; held for later stations by the test of section 8 | every station, which never sees a token |
| That a step at Merge is safe to repeat | the Merge part, by its own restart rule; this order relies on it | — |
| The measure (`cause` and `agent` on the `waiting` event, and the count) | the engine: it writes the fields, and `engine report` prints the count | the maintainer, at the end of the period |
| The sandbox proof | the builder of the engine's part, and the maintainer after a change the proof's rule names | — |

## 16. The first day, in order

`docs/engine-setup.md` carries this list. Each step can be checked before the next.

1. The hub is released with the token call. Its part was accepted with a minted token that read a commenter's permission (section 10).
2. cc-router is updated on the machine. Its agent writes `github-tokens/report.json` within a minute.
3. The plugin is updated to the release that has `engine identity`.
4. Each repository the engine is to work is enrolled on the hub.
5. The sandbox proof is run on the machine (section 11).
6. No engine is running and no item is held.
7. `engine identity hub`. It names the repositories on the list.
8. `engine status` a minute later: one line per repository, each with a token or with what to do.
9. `engine check` in each checkout.
10. The identity proof, against the scratch repository (section 17).
11. One named item, `engine once #N`, through to its merge. This is the proof for a branch whose rules could not be read.
12. `engine: on` on the card, and the loop is started.

Steps 1 to 3 can happen in any order (section 1). A step left out shows as one line with its way out at step 7, 8 or 9, never as another identity.

## 17. The identity proof

No call of the engine has run under an app's token, so the table of section 2 is reasoning until it is tried. The engine's part ships a proof beside the sandbox proof (`tools/engine-identity-proof.js`, maintainer-side like it). It is run with a real token the hub minted, against a scratch repository the maintainer names: private, enrolled on the hub, on the engine's list, with one CI workflow that can be made to fail. The maintainer makes that repository, enrols it on the hub and types `engine check` in its checkout. The proof runs on a machine where the hub was chosen and reads the token file as the engine does. It plants what it needs to read, writes there and removes what it made; the workflow is the one thing the repository has to bring.

It makes every call the engine's GitHub client can make, once, through that client: read the card, an issue and its history; label, comment and ask a question; write and release a claim on the claims branch; clone, push a branch and open a pull request; find its CI run, read the result of a named job and the output of a failing one; read a commenter's permission, for the bot and for a person; read the rules on the default branch; close a pull request; squash merge one and close its issue.

```
$ node tools/engine-identity-proof.js thn-inc/scratch
github: dispatch-hub-5098[bot] · token from the hub · good for 57 min
  22 calls of the engine's client          22 ok
  the engine knows its own acts            a comment, a close and a label it made, in every spelling GitHub gave
identity proof: green
```

A call GitHub refuses is named, with what GitHub says it needs:

```
  read the result of a named job           FAILED: 403. GitHub says the call needs statuses: read, which is not one of the six.
```

Two things keep the six honest after that. The client keeps one table that names, for each of its calls, the permission the call needs; a test fails for a call with no entry and for an entry outside the six. And the proof is run again when the set of six or the client's calls change.

**The engine's own acts.** GitHub and `gh` spell an app's bot differently from one interface to the next: `dispatch-hub-5098[bot]`, `dispatch-hub-5098`, `app/dispatch-hub-5098`. The client has one test for "this actor is the engine". It accepts every spelling of the token file's login, every such comparison in the engine goes through it, and the proof observes it on a comment, a close and a label the proof made itself. Where a station that landed earlier compares logins by itself, the engine's part moves it to that test.
