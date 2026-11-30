# Storyboard — one small item through the engine

A worked example. Every file, line and screen below is shown filled in, so its shape can be judged. Nothing here has been measured.

What is decided and what is only picture:

- **Decided: the shapes.** Every key, field, command, answer word, table row and rule.
- **Decided: where the shared files are.** In a repository, `.claude-tweaks/project-card.yml`. On a machine, the engine's folder `~/.claude-tweaks/engine/`, holding `events.jsonl`, `allowance.json`, `weights.json`, `baseline.json`, the lock, and one folder per item (`items/{repository name}-{issue number}/`) with its checkpoint, handoff card, findings file and workers' output. The order's first part pins these in the example files; after that they change only by adding the new beside the old.
- **Decided: the limits in the process data**, as the first version of that data: turns, context ceilings, tries, trips back, the five open questions, the silence and due times, and every material limit. They are data: changing one is a change to the process data, scored on the replay set first.
- **Picture only:** issue and pull request numbers, commit ids, dates and times, token counts, points, the fixed load, the weights, the counts in `engine check` and every number in the report, the workflow and job names on a card, and the paths of the engine's own code inside the plugin.

"Small" means the size label `size:low`.

## The cast

| Part | What it is here |
|---|---|
| The engine | A program in the plugin with no model in it. One process runs per machine, under a lock. It moves items and starts workers. It keeps nothing between steps that is not on disk: every step starts by reading the checkpoints, so resuming after a stop is the same path as going on. On GitHub it acts under its own identity, which can write but has no admin rights. |
| A worker | A fresh headless Claude process started for one step, and gone when the step ends. It runs inside the operating system's sandbox and has no route to GitHub. |
| cc-router's agent | The one thing always running on a machine. Where its setting says so, it starts the engine at login, starts it again whenever it exits, picks the account it runs under, tells it how much room that account has, and carries its event file to the hub. |
| The hub | Where the maintainer watches. It shows what the engine's events say. In this order it shows a question; it does not take the answer. |
| GitHub | The issue, its labels, the pull request, every question and every answer. |
| The maintainer | The only account with admin rights on the repository. Answers a question in a comment on its issue. |

## 1. Before anything runs

**The item.** Issue #7001 in claude-tweaks: "The queue pull reads one page too few when the last page is full." It is small, shaped (`ready`), and granted to build and to merge (`auto:build`, `auto:merge`). It has no parent and no open blocker.

**The project card**, one short file in each repository on the floor, `.claude-tweaks/project-card.yml`. The engine reads it from main, never from an item's branch, at the moment it admits the item. It reads `guarded` and `screens` from main again each time it checks them (sections 4 and 8), so a path added later binds every item not yet merged. This is claude-tweaks's:

```yaml
card: 1
engine: on                    # on: the loop takes items by itself. off: only items the maintainer names.
merge-grants-from: 2026-12-15 # a grant to merge put on before this day is asked at Merge (section 8)
tests:
  affected: npm test          # runs only the tests the change affects
  full: ci                    # the whole proof runs once, in CI
ci:
  workflow: test.yml
  job: test
  starts-on: pull-request
guarded:                      # a change here is held for the maintainer at Merge
  - .github/**
  - .claude-tweaks/policy.yml
  - .claude-tweaks/project-card.yml
  - CLAUDE.md
  - .claude/**
  - plugin/bin/engine.js      # the engine's own code, its process data and its briefs (example paths)
  - plugin/bin/lib/engine/**
  - plugin/engine/**
  - docs/workers/**           # what a worker is told about this repository
conventions:                  # handed to a worker when the files it will touch match
  - paths: plugin/skills/**
    read: docs/workers/skill-text.md      # a short version written for workers; the long one stays for people
  - paths: plugin/bin/lib/hooks/**
    read: docs/workers/hooks.md
screens: []                   # paths that are screens; this repository has none
```

Nobody merges a change to the card unasked, in either lane. The engine holds it as a guarded file. And the repository's settings carry the card's whole guarded list, with the settings file itself, under `merge-sensitive-paths`, a setting v6 already has: the merge check of v6's session lane stops for a human on any path listed there. Nothing in v6 changes. The card is the holder of the list; `engine check` names any path that is on one list and not the other (section 2).

The engine lives in this repository, so the card guards the engine too: its code, the process data, the briefs and the worker convention documents. A granted item that changes how items are checked is held for the maintainer like any other guarded change.

**The process**, one data file shipped with the plugin. The engine reads nothing else to know what to do next:

```json
{
  "process": "build-an-item", "version": 1,
  "routes": { "small": ["schedule", "build", "test", "review", "merge", "accept"] },
  "roundTrips": 2,
  "waitingForYou": 5,
  "worker": { "silence": 600, "commandOutput": 20000 },
  "stations": {
    "schedule": [ { "step": "admit", "by": "code" },
                  { "step": "claim", "by": "code" },
                  { "step": "workspace", "by": "code" } ],
    "build":    [ { "step": "implement", "by": "worker", "brief": "implement", "tier": "standard",
                    "tools": ["Read", "Write", "Edit", "Bash"], "turns": 60, "context": 120000, "tries": 2, "due": 1200,
                    "material": { "issue": 12000, "convention": 16000, "failing-output": 20000, "finding": 4000,
                                  "note": 2000, "earlier-try": 2000 } },
                  { "step": "commit", "by": "code", "back-to": "build" } ],
    "test":     [ { "step": "affected", "by": "code", "back-to": "build" } ],
    "review":   [ { "step": "read", "by": "worker", "brief": "review", "tier": "capable",
                    "tools": ["Read", "Grep", "Glob"], "turns": 30, "context": 80000, "tries": 2, "due": 900,
                    "back-to": "build", "material": { "diff": 60000, "finding": 4000, "earlier-try": 2000 } } ],
    "merge":    [ { "step": "open", "by": "code" },
                  { "step": "ci", "by": "code", "back-to": "build" },
                  { "step": "facts", "by": "code" },
                  { "step": "land", "by": "code" },
                  { "step": "clean-up", "by": "code" } ],
    "accept":   [ { "step": "ask", "by": "code", "back-to": "build" } ]
  }
}
```

A step is by code or by a worker, never both. Only two steps of the small route start a model. `context` is in tokens, the `material` limits in characters, `silence` and `due` in seconds. `due` is how long after a worker's start the hub may say "no word since"; it stops nothing, since a silent worker is stopped by `silence` and a busy one by its turns. `convention` is one total for all the documents an item is handed. `note` is the maintainer's note on a `change` answer. `earlier-try` is the engine's own account of a try that ended at a ceiling (section 4). `waitingForYou` is the most questions that may be open in one repository at a time.

A test shipped with the process data checks that its own numbers fit together: for each worker step, the fixed load measured at setup (9,800 tokens here), the brief, a full card and the largest allowed material of every kind (at three characters to a token) must together stay under half the step's context ceiling. For `implement` that is 9,800 + 900 + 1,340 + 18,670 = 30,710 of 60,000; for `read` it is 9,800 + 900 + 1,340 + 22,000 = 34,040 of 40,000.

**Two files on the machine.** `allowance.json`, written by cc-router's agent and read by the engine (section 12). And `~/.claude-tweaks/engine/weights.json`, written by the maintainer from the token measurement and read only by `engine report` (section 15):

```json
{"measured":"2026-11-28","unit":"weekly points per million tokens",
 "sonnet":{"input":0.16,"output":0.80,"cacheWrite":0.20,"cacheRead":0.004},
 "opus":  {"input":0.27,"output":1.35,"cacheWrite":0.34,"cacheRead":0.007}}
```

**Set up once, before the first item.** The order's first part does eight things and writes down how each was done:

- It measures what a bare worker loads at start in each repository (its fixed load), and runs one whole trial worker to see how much of its context is read from cache and how much is written again.
- It computes the v6 baseline (section 15).
- It sets up the engine's GitHub identity.
- It copies the card's guarded list, and the settings file itself, into `merge-sensitive-paths`.
- It proves the sandbox by trying, for a worker and for the test command alike (section 5): told to write to GitHub, or to read a credential, each must fail. If that cannot be proven, the order stops there.
- It writes the short convention documents the card points at. Each names the long document it was written from, with that document's hash, and a test in the repository fails when the long one has changed since, so the short one is read again and not left behind.
- It scores the two briefs and the short convention documents on the replay set before any item is built: the Build and Review workers are run over the replay set's small items that v6 already merged, and for each one it is written down whether the tests and CI passed the first time, and what Review missed that is known about the merged change. The maintainer reads that before the first item. A later change to a brief, a ceiling or a convention document is scored the same way before it ships.

The scoring is a small harness of its own. The replay set is the maintainer's and is kept outside this repository, so the harness takes its location as an argument. For each replay item (an issue's text, the commit it was built from, and the change that merged) it starts the Build worker from that commit with the issue as its material, runs the card's affected tests on the result, runs the Review worker on the worker's diff, and writes one line: whether the tests passed the first time, which files the worker changed beside the files the merged change touched, the tokens by kind, and the reviewer's findings. When it has run, it writes a stamp beside the process data: the hash of the process data, the briefs and the convention documents it scored, with the date. A test in the repository fails when that hash no longer matches the files, so a change to any of them cannot ship unscored. And since those files are guarded, every such change reaches the maintainer in both lanes.
- It proves that v6 leaves the engine's things alone: a test runs v6's queue pull, tidy scan and reconcile against a repository that holds each thing the engine leaves (section 17), and none of them may change anything.

## 2. What the maintainer can type

```
$ engine status
engine 7.0.0 · running since 08:02 · account a1 · room above your reserve: 26 weekly points, 38 five-hour points
setup: complete
working
  thn-inc/claude-tweaks #7001   build · implement   try 1   started 09:08, due by 09:28
  thn-inc/dispatch      #3010   merge · ci          waiting for run 5120
waiting for tokens
  (none)
waiting for you · answer in a comment on the issue, as its first line
  thn-inc/claude-tweaks #6990   accept          since yesterday 16:40
      /answer accept · /answer change <note> · /answer take-out <note>
  thn-inc/claude-tweaks #7002   held at merge   guarded file, since 09:01
      /answer merge · /answer change <note> · /answer stop
claimed by the engine, with no checkpoint on this machine
  (none)
```

When the floor is quiet for a reason, the second line gives it. Each of the first five is also an event, so the hub shows the same:

```
setup: docs/workers/skill-text.md is 19,400 characters; a convention document must fit 16,000
paused by you since 11:02 · 1 answer waits · `engine resume` to go on
paused by the engine since 03:14 · two silences in a row on build · implement (#7001)
    the two workers' output: ~/.claude-tweaks/engine/items/claude-tweaks-7001/workers/ · mend the setup, then `engine resume`
starting no worker: the allowance file is 14 minutes old
not admitting in thn-inc/claude-tweaks: 5 questions wait for you
no engine is running on this machine, silent since 03:14 · 1 answer waits on #7002 and is carried out when one next runs
```

The last line is not an event: no engine is there to write one. `engine status` works it out from the lock and from the age of the engine's liveness file (section 6). The hub shows the same state its own way, as "no word from the engine since" (section 10).

An issue claimed under the engine's identity for which this machine has no checkpoint (a wiped folder, or a crash between the claim and the first checkpoint) is listed, never released by itself. Naming it with `engine once` adopts it: it starts at Build under the same claim. Removing its grant ends it and releases the claim (section 13).

One item is worked at a time in a repository. An item that waits for the maintainer gives up its place.

```
$ engine check                                  # counts are examples
thn-inc/claude-tweaks: 790 open single issues
   60 small, ready and granted                 (each is checked in full when its turn comes)
        8 of them granted to merge before 2026-12-15, so each will be asked at Merge:
          #6801 Trim the claim comment to one line
          #6812 Say which label is missing when a grant is refused
          …
  264 small and ready, not granted             (grant them to add supply)
  306 not shaped
  117 medium or large                          (no route yet)
   23 claimed by a session
the v6 driver's own check admits 6 of these issues; the engine would take all 6
guarded paths: the card and `merge-sensitive-paths` hold the same list
```

The count is one list call on labels; no model reads anything and no issue body is read. What labels cannot say (a blocker, the body's size, a screen path, a guarded file) is checked per item:

```
$ engine check #7003
thn-inc/claude-tweaks #7003: refused · medium (no route yet)
$ engine check #7002
thn-inc/claude-tweaks #7002: would be taken · its key files include a guarded file, so you will be asked at Merge
```

```
$ engine once #7001                     # the maintainer names an item for the engine
$ engine once #7001 #7004 #7010         # several, worked one after another
$ engine once                           # no new item: go on with what the engine already holds
$ engine pause                          # section 13
$ engine pause --now                    # also kills the worker that is running
$ engine resume
$ engine report                         # section 15
```

`engine run` is the loop. The agent starts it at login. Until the agent does, the maintainer can type it in a terminal that stays open, and it is the same loop. There is no command for answering: an answer is a comment on the issue.

**One engine per machine.** Whichever engine process holds the machine's lock is the engine. When none is running, `engine once` becomes it, in this terminal:

```
$ engine once #7001
no engine is running on this machine: this terminal is the engine until it exits
#7001  admitted · claimed · branch item/7001-1
#7001  build · implement    worker started 09:08 (sonnet, medium) · due by 09:28
#7001  build · implement    passed · 38 turns · 6:02
#7001  test · affected      failed → back to build (trip 1 of 2)
…
#7001  merge · land         merged as 3c9e1aa (pull request #7051)
#7001  accept               asked on https://github.com/thn-inc/claude-tweaks/issues/7001
waiting for your answer on #7001 · looking once a minute · Ctrl-C leaves it safe
```

It stays up while an item it holds waits for an answer, and exits when it holds nothing. Ctrl-C, a closed terminal or a reboot loses at most the running step: the worker is killed and its tokens are counted, the item stays at its checkpoint, and the next engine to run on the machine goes on with it. That next engine is the loop, or `engine once` typed again. An answer written while no engine runs waits on the issue until then, and `engine status` says so.

Nothing watches an engine that was started from a terminal. It saves the list of named items in its folder, so `engine once` typed again goes on with the ones not yet taken. It finishes on the plugin version it started with and does not exit for a new one. If it hangs, `engine status` says since when it has been silent, and the maintainer stops it. From the loop on, the agent watches the engine (section 6).

When an engine is already running, `engine once` does not start a second one:

```
$ engine once #7004
handed to the running engine (since 08:02) · it is next in thn-inc/claude-tweaks · watch it with `engine status`
```

The request is one file in the engine's folder, which the running engine reads between steps, as it reads a pause. The command prints its one line and exits.

Until cc-router's agent arrives, `engine` is typed as the plugin's own file (`node …/plugin/bin/engine.js`). The agent brings a launcher with the short name, which finds the plugin version installed now each time it is called.

## 3. Schedule

Code only. The engine admits #7001: small, ready, granted to build, no open blocker, body within its size limit, no key file under a screen path, no other item being worked in this repository, fewer than five questions open there, and room on the account above the reserve (section 12). A grant to merge is not needed to be admitted; it is read at Merge (section 8). Left to itself, the loop takes items granted to merge first, oldest first, and then items granted only to build.

It reads the project card, and the convention documents that match the issue's key files, from main. It turns each worker step's tier into a model and an effort with the plugin's one existing resolver, and writes them on the checkpoint with the version of the process data. The item keeps no copy of the process data or the briefs: it reads them from the installed plugin (section 6 says what happens when they change under a waiting item).

It claims the item with the claim v6 already uses (a lock, and the label `bot:in-progress`). v6's queue pull leaves a claimed item alone, on every release, so the claim alone decides which lane builds an item: whichever claims first. Nothing is added to v6. A v6 claim carries its own time limit, which every v6 release reads from the claim; v6 writes 72 hours. The engine writes one year, so its claim does not lapse while an item is held, whether or not an engine is running. The engine releases the claim when the item merges, at a stop, or at a return to Shape. After the merge the issue is closed and nothing needs a claim (section 8).

It makes a working copy on a new branch `item/7001-1`; the last number is the run. No pull request yet.

It writes one event line per move to one file per machine, `~/.claude-tweaks/engine/events.jsonl`:

```json
{"v":2,"key":"9a1f…","at":"2026-12-09T09:08:01.120Z","repo":"thn-inc/claude-tweaks","item":7001,"order":null,"account":"a1","kind":"planned","station":"schedule","step":"admit","process":"build-an-item@1","route":"small","stations":["schedule","build","test","review","merge","accept"],"card":"3fa9c02","models":{"implement":"sonnet/medium","read":"opus/medium"},"mode":"loop"}
{"v":2,"key":"0c7e…","at":"2026-12-09T09:08:04.901Z","repo":"thn-inc/claude-tweaks","item":7001,"order":null,"account":"a1","kind":"finished","station":"schedule","step":"workspace","try":1,"outcome":"passed","ms":3781}
```

`mode` is `loop` for an item the loop took by itself and `named` for one the maintainer named with `engine once`. An event is written only when something moved. A check that changed nothing writes nothing.

## 4. Build

The engine starts one worker for `implement`.

**How a worker is launched.** Bare: no plugin, no MCP server, no slash command, a short tool list, none of the session settings of the machine. It runs under the account the engine was started under (section 12). It runs inside the operating system's sandbox, which gives it the item's working copy, no network route to GitHub, and no read access to any credential store on the machine. Everything written to GitHub is written by code.

**What it is given.** Code assembles its input from three things, in this order, and nothing else is added:

```
1. the brief for this step            from the installed plugin: briefs/implement.md     (about 900 tokens),
                                      ending with the card's few lines that map paths to convention documents
2. the handoff card                   empty on the first step: the issue's title stands in for it
3. the material for this step         the issue body (2,140 of 12,000 characters allowed)
                                      no convention: the issue's key files are under plugin/bin/lib/dispatch/
```

Each kind of material has a size limit in the process data, checked by code before the worker starts. An issue body over its limit is refused at admit. A failing output over its limit is handed over as its last part, with a line saying so. A diff over its limit is never cut (section 7). A convention document is never cut either: it must fit, and one that does not is a fault of the setup that `engine status` names (section 2). Open findings over their limit are never cut: the item is held (section 11). The maintainer's note over its limit is not cut: the engine asks for a shorter one (section 9). What a worker's own commands print is capped by its launch settings.

Another item, #7004, changes one sentence in a skill file. Its key files match `plugin/skills/**`, so its material also holds `docs/workers/skill-text.md` (9,200 characters), read from main at admit. That is how a bare worker learns this repository's rules for skill text. Every Build worker of the item is handed it, also on a trip back. And because every worker has the map of paths to documents, a worker whose change reaches a mapped path the issue did not name reads that document itself before it edits there.

The brief tells the worker three things about its own limits: to search a large file and read the part it needs; that it has 60 turns; and to write its card as soon as it has made its first edit and keep it up to date as it works, marked `STATUS: partial` with what is left until it is done. It is not asked to count its turns. So when a ceiling ends a worker, a card is there.

**What it leaves.** The worker edits, runs the one test it wrote, and ends with a card in a fixed template. Code refuses a card over 4,000 characters:

```
CARD
Item: thn-inc/claude-tweaks#7001 — queue pull reads one page too few when the last page is full
Did: the page loop in plugin/bin/lib/dispatch/queue-pull.js stopped on `length < size`; it now stops on an empty page.
Changed: plugin/bin/lib/dispatch/queue-pull.js (1 line), tests/bin-lib/dispatch/queue-pull-pages.test.js (new, 1 test)
Decided: kept the page size constant; the issue asks only for the stop rule. Reason: Non-Goals, line 2.
For the next step: the new test fails on the old line and passes on the new one (ran it both ways).
Open: nothing.
STATUS: done
```

The card stays on the machine, beside the checkpoint. It is what the next worker starts from.

**What code does next.** Code, not the worker, lists the files that really changed and checks two things. First the card's `screens`, read from main now: a changed file under a screen path holds the item here, before Test, Review and CI are paid for (section 11). Then the card's conventions: a change under a convention's paths whose document the worker was neither handed nor read (the engine sees its reads in the stream) sends the item back to Build with that document; it is a trip back like any other. Then code commits, pushes the branch (no pull request exists, so no CI starts), and saves the checkpoint:

```json
{"v":1,"item":"thn-inc/claude-tweaks#7001","process":"build-an-item@1","route":"small","card":"3fa9c02","branch":"item/7001-1",
 "models":{"implement":"sonnet/medium","read":"opus/medium"},
 "commit":"4f2c9d1","pushed":true,"last":{"station":"build","step":"commit","try":1},
 "roundTrips":0,"restarts":{},"worker":null,"pr":null,"at":"2026-12-09T09:14:09.003Z"}
```

**The events.** A worker step writes two: one when it starts, saying when it is due, and one when it ends.

```json
{"v":2,"key":"3d10…","at":"2026-12-09T09:08:05.000Z","repo":"thn-inc/claude-tweaks","item":7001,"order":null,"account":"a1","kind":"started","station":"build","step":"implement","try":1,"due":"2026-12-09T09:28:05Z"}
{"v":2,"key":"51be…","at":"2026-12-09T09:14:07.412Z","repo":"thn-inc/claude-tweaks","item":7001,"order":null,"account":"a1","kind":"finished","station":"build","step":"implement","try":1,"outcome":"passed","ms":362412,"worker":{"model":"sonnet","effort":"medium","turns":38,"firstTurn":12310,"rewritten":940,"tokens":{"input":12104,"output":9020,"cacheWrite":31377,"cacheRead":912551}}}
```

An event carries tokens by kind and model, and no cost. `firstTurn` is the size of the worker's context on its first turn, as measured. `rewritten` is counted by the engine turn by turn from the stream: the cache-write tokens of a turn beyond what the context grew by since the turn before. A fresh worker's first turn counts nothing, since nothing was there to read. It is the one number the report's cache guard needs, and it cannot be worked out from the totals. Points are worked out in one place only, `engine report`, from these tokens and the weights file.

**Counting tokens.** The engine reads the worker's output as it streams and keeps a running tally on disk (the largest value per message, never a sum of repeats). So every worker that was started ends in exactly one event with its tokens, however it ended.

**When a worker does not end well.** A visit to a worker step has two tries. Each row below uses one.

| What happened | What the engine does |
|---|---|
| It ends with a `partial` card, or reaches its turn or context ceiling | The second try starts from the card it left, and is handed the engine's own account of the first try, taken from the stream: the files it read with their sizes, and where it stopped (at most 2,000 characters). So it does not repeat the reads that filled the first. A second such end holds the item, and the question names what filled the context (section 11). |
| It ends without a valid card, or its process dies on its own | The second try starts fresh from the same input. Two such ends hold the item. |
| It prints nothing for `silence` seconds | The engine kills it: `finished`, outcome `interrupted`, with the tokens so far. Two silences in a row are a fault of the setup, not of the item: the engine pauses itself (section 13). |

When both tries are used by different rows, the item is held like any other. After the engine is resumed from a pause, the step starts with both tries again.

An item's spend has no ceiling of its own. What bounds it is counted in worker starts: two tries at each of two worker steps, on at most three passes (the first and two trips back), is at most twelve worker starts before the maintainer is asked. A `change` answer from the maintainer starts that count again. The report shows worker starts per merged item and the dearest item (section 15).

## 5. Test, and a trip back

Code runs the `tests.affected` command of the project card the item was admitted with. The command runs what a worker just wrote, so it runs inside the same sandbox as a worker: the item's working copy, no route to GitHub, no credential store. The engine's own process, which can read its credential, never runs an item's code. Here the tests fail once:

```json
{"v":2,"key":"77d0…","at":"2026-12-09T09:15:40.300Z","repo":"thn-inc/claude-tweaks","item":7001,"order":null,"account":"a1","kind":"finished","station":"test","step":"affected","try":1,"outcome":"sent-back","to":"build","reason":"tests-failed","ms":88120}
```

The item goes back to Build. A new worker gets the brief, the card, and as its material the failing output (its last 20,000 characters). It fixes an older test that pinned the old stop rule. Test passes on the second pass. The item has now made 1 of its 2 allowed trips back; the count is per item, whatever sent it back. A third would hold the item for the maintainer.

## 6. A reboot in the middle of Review

The machine restarts while the Review worker is reading. At login the agent starts the engine. The engine reads its checkpoints and finds #7001 with `last: test · affected` and a worker named for Review. It kills that worker if it is somehow still alive, checks that the working copy is at the checkpoint's commit (had it not been, the engine would rebuild it from the pushed branch), closes the dead worker's account from the tally on disk, and runs Review again from the start. Nothing before it is repeated. Nobody does anything.

```json
{"v":2,"key":"b81c…","at":"2026-12-09T09:31:11.640Z","repo":"thn-inc/claude-tweaks","item":7001,"order":null,"account":"a1","kind":"finished","station":"review","step":"read","try":1,"outcome":"interrupted","reason":"engine-restart","worker":{"model":"opus","effort":"medium","turns":6,"firstTurn":13940,"tokens":{"input":1900,"output":1210,"cacheWrite":22400,"cacheRead":71300}}}
{"v":2,"key":"d2a4…","at":"2026-12-09T09:31:12.008Z","repo":"thn-inc/claude-tweaks","item":7001,"order":null,"account":"a1","kind":"started","station":"review","step":"read","try":1,"due":"2026-12-09T09:46:12Z"}
```

A restart is never a trip back and never uses up a try. Its tokens are counted. A second restart in the middle of the same step is a fault of the setup: the engine pauses itself, and the item stays at its checkpoint (section 13).

**Who notices what.** The engine notices a dead or silent worker (section 4). From the loop on, cc-router's agent notices a dead or hung engine: the engine touches one small file every 30 seconds, which is not an event, and the agent starts the engine again when it has exited or when that file is two minutes old. When it replaces a hung engine it first kills that engine's whole process group, workers included, so no worker runs on uncounted. A new plugin version is the loop's own to notice: at the end of a step it sees that the installed version has changed and exits, and the agent starts the new one. An engine started from a terminal has nobody to start it again, so it does neither: section 2 says what it does.

**An item can wait longer than a release lasts.** The checkpoint carries the version of the process data the item last ran under. That version changes only when the process data or a brief changes, which most releases of the plugin do not do. When the installed one differs, a step that would start a worker does not start where the item stood: the item starts again at Build under the process as it is now, with its tiers resolved again, and no trip is counted. So one item's workers never run under two versions of a brief. A step that is code only (the facts, the merge, carrying out an answer) needs no brief and goes on from the checkpoint. A checkpoint's shape only ever gains fields, so one reader serves every item that waits.

## 7. Review

One read-only worker. Its input: the review brief, the card, and the whole diff of the branch against main. A diff over its limit is never cut, because a reviewer shown part of a change finds less: the item is held as too large for the small route.

The brief asks for three things beyond defects. Two are what the model merge check used to judge: whether the change alters an instruction an agent follows, and whether it touches something sensitive (locking, auth, an outside call). The third is one line saying whether the diff does what the issue asks and only that; it is quoted to the maintainer when the item is held (section 11).

These three are the reviewer's readings. They are a model's, so they hold nothing: a merge is held only by facts. They are written at the top of the findings file and on the Review step's `finished` event, and a yes on either of the first two is the first line of the acceptance question (section 9), where the maintainer's answer to one they do not want is `take-out`. A path that must never merge unasked belongs on the card's guarded list, which is a fact.

Findings are written to the same file in the item's folder, each with a state. Every finding answers two questions, and code routes it by the answers:

| Inside what this item changed? | Would the maintainer ship with it? | Where it goes | State |
|---|---|---|---|
| inside | yes | listed in the acceptance question | `listed` |
| inside | no | the item goes back to Build with the finding as material | `open`, until a later reviewer says `fixed` |
| outside | no (a real defect) | a new issue with the reviewer's evidence, not shaped: shaping is the maintainer's. Never only a digest line. | `filed #7044` |
| outside | yes | listed in the acceptance question, under "seen outside this item" | `listed` |

```json
{"readings":{"instruction":{"yes":false,"why":"no skill, brief or CLAUDE.md text is touched"},
             "sensitive":{"yes":false,"why":"a loop's stop rule; no lock, auth or outside call"},
             "asked":"The diff changes the stop rule and adds its test, as the issue asks, and nothing else."},
 "findings":[
  {"id":"f1","inside":true,"ship":true,"where":"tests/bin-lib/dispatch/queue-pull-pages.test.js:8","text":"the test's name says \"last page\" but it tests the empty page","state":"listed"},
  {"id":"f2","inside":false,"ship":false,"where":"plugin/bin/lib/dispatch/queue-pull.js:212","text":"a rate-limit error is swallowed","state":"filed #7044"}]}
```

After a trip back, the next reviewer is handed the `open` findings with the diff and says of each whether it is fixed. When the open findings are over their limit (4,000 characters) they are not cut: the item is held (section 11). The merge fact "no serious finding open" reads this file.

## 8. Merge

Code only, five steps.

1. **open**: the engine opens a pull request from `item/7001-1`. Its diff is the change and its test: 3 files, +21 −3. No plan, ledger or run file is in it; those live in the engine's folder and in the events. It closes the issue when it merges, as a v6 pull request does.
2. **ci**: the engine waits for the run this pull request started, not for a time window. Red sends the item back to Build with the failing job's output.
3. **facts**: code checks six facts and nothing else. This step is the only place a guarded file is decided. It goes by the real diff against the card on main as it is at this moment, not as it was when the item was admitted.

```
granted to merge        yes   (auto:merge on the issue, put on by an account with admin rights on 2026-12-16,
                               on or after the card's merge-grants-from; read now from the issue's history)
CI green                yes   (run 4411, job test, on this commit)
no conflict with main   yes
no guarded file         yes   (3 files, none match the project card on main, 3fa9c02)
no screen path          yes   (checked after Build too, section 4)
no serious finding open yes   (findings file: none open)
```

The first, fourth and fifth facts, when they fail, hold the item with a question (section 11). A grant to merge that was put on before the card's date counts as a grant to build only: it was given when v6's model check still stood before the merge, so the engine asks. A conflict with main sends the item back to Build to be brought up to date.

4. **land**: squash merge. The merge closes the issue. 5. **clean-up**: the working copy and the branch are removed, and the engine releases its claim. So the item now looks to every other reader as a merged v6 item does: a closed issue, no claim, and an item it blocked is free in both lanes. It is not finished: it waits at Accept.

**The pull request is the engine's.** It is opened when an item reaches Merge. It stays open while the item is held there, so the maintainer can read it. It is closed whenever the item leaves Merge without landing, and a new one is opened on the next pass. So nothing is ever pushed to an open pull request, and CI runs once per pass through Merge.

That is the whole mechanism, and it needs one thing of a repository: its CI starts on a pull request and not on every push to a branch. The card says so (`ci.starts-on: pull-request`), and this repository's test workflow already does. A repository whose CI starts on every push cannot be on the floor until its workflow is changed, by its own maintainer and not by the engine; `engine status` names that as a fault of the setup. No workflow file is changed by this order.

"Main moved while it waited" is one comparison: the checkpoint keeps the commit of main that CI ran against, and when the maintainer answers `merge` the engine compares it with main's head. If they differ, it closes the pull request, brings the branch up to date with main, and opens a new one, whose CI run is the second. A conflict there is a trip back to Build.

## 9. Accept

Accept is the item's last question, and it is the maintainer's. The engine posts it on the issue, which the merge has closed, under its own identity, from the cards, the findings and the events, and marks the item `accept:pending`. That is the label v6's own acceptance uses, and v6 already reads it apart from whether an issue is open or closed. GitHub notifies the maintainer as it does for any comment by someone else.

```
Built by the engine and already on main: pull request #7051, merged as 3c9e1aa
  https://github.com/thn-inc/claude-tweaks/pull/7051/files
Small route · 5 stations, 1 trip back (tests), 1 restart · 4 workers
What changed: the page loop now stops on an empty page (queue-pull.js, 1 line; 1 new test; 1 old test corrected).
Decided along the way: kept the page size constant (the issue's Non-Goals).
Review: 1 note left as is: the new test's name. 1 defect found outside this item, filed as #7044.
The reviewer's readings, a model's and not a check: changes no instruction an agent follows · touches nothing sensitive.
Guarded files: none touched.

Your verdict, as the first line of a comment on this issue:
  /answer accept              the item is done
  /answer change <note>       the issue is opened again; back to Build with your note, on a fresh branch from main;
                              a second pull request follows
  /answer take-out <note>     the engine reverts the merge through a pull request, opens the issue again,
                              removes `ready`, and the item returns to Shape
Your answer is carried out when the engine next runs on the machine. It replies here when it has.
```

When the reviewer said yes to either reading, that line comes first and says why:

```
The reviewer reads this change as touching something sensitive: "the retry now holds the claim lock across the network call."
  That is a model's reading and not a check. Nothing was held for it.
```

The maintainer comments `/answer accept`. The engine looks at a waiting item's issue once a minute. It reads only a comment whose first line starts with `/answer`; any other comment is discussion, which it leaves alone and does not reply to. It changes the label to `accept:approved`, replies with one line ("Accepted. #7001 is done."), and writes the verdict as an event, which is what ends "waiting for you" on the hub:

```json
{"v":2,"key":"aa31…","at":"2026-12-09T13:20:44.000Z","repo":"thn-inc/claude-tweaks","item":7001,"order":null,"account":"a1","kind":"decided","station":"accept","decision":"accept","by":"maintainer"}
```

**What the other two answers do, also days later.** `change` is a trip back from Accept: the engine claims the item and then opens the issue again, in that order, so no other lane can take it in between. Then a branch `item/7001-2` from main as it is now, a Build worker whose material is the maintainer's note, then Test, Review, Merge and Accept again. `take-out` is a revert pull request with its own CI run, landed by the engine on the strength of the verdict. Every answer carried out gets one line of reply on the issue saying what was done. If other merges have since changed the same lines and the revert no longer applies, the engine forces nothing. It says so on the issue and asks once more:

```
The merge of #7001 can no longer be taken out cleanly: #7019 and #7023 changed the same lines since.
  /answer change <note>       have a build undo it, with your note
  /answer accept              leave it in
```

**An answer the engine cannot use** gets one reply on the issue, so nothing sits parked on a typing mistake. This is a comment that starts with `/answer` and then says something the question does not take, or carries a note over 2,000 characters:

```
Not understood: "/answer accpet". This question takes, as the first line of a comment:
  /answer accept · /answer change <note> · /answer take-out <note>
```

```
Your note is 3,410 characters; a worker is handed at most 2,000. Put the detail in a comment of its own, which the
worker is not handed, or on the issue's body, and answer again with a shorter note.
```

**The same verdict through v6's door.** When an account with admin rights gives the verdict with v6's own acceptance, the label becomes `accept:approved` and the engine takes that as `accept`. When v6's acceptance asks for changes, it files its own follow-up record; the engine then ends the item as it stands and the report counts it as not accepted without a change.

An item nobody answers stays `accept:pending`. Nothing accepts it by silence. `engine status` and the hub list it with its age.

Between the merge and the answer the issue is closed and unclaimed, so what marks the item as the engine's is its checkpoint on the machine, which keeps the pull request and the merge commit, together with the label and the engine's own question on the issue. The limit of five open questions counts those checkpoints. v6's queue pull does not see the item at all: it reads open issues.

## 10. What the hub shows

The item's card on the hub, drawn only from the events above. Where there is no event there is no number.

```
claude-tweaks #7001   The queue pull reads one page too few…            small · engine · account a1
  Schedule  ✓ 0:04
  Build     ✓ 6:02 + 3:02     2 visits: 1 trip back from Test
  Test      ✓ 1:28 + 1:31
  Review    ✓ 0:48 + 2:40     restarted once (engine restart)
  Merge     ✓ 5:05            1 CI run
  Accept    ● waiting for you since 09:52            → the question is on the issue

  Tokens                input    output   cache write   cache read
  Build · implement     19,870   13,410        52,020    1,411,300   (2 workers · sonnet)
  Review · read          6,020    5,100        34,300      472,300   (2 workers, 1 interrupted · opus)
```

A step that has started and is past its `due` time with no `finished` event is shown as it is known: "Build · no word from the engine since 09:08". An item waiting for tokens reads "Review · waiting for tokens since 11:40". Above the items, the machine's line repeats what the engine's events say when the floor is quiet for a reason. When the events simply stop while an item is under way, the hub says that: "no word from the engine since 03:14".

An item no engine built has no engine events. The floor lists it as "built by a session, not measured", with no numbers.

## 11. A hold: the merge that touches a guarded file

Item #7002 asks for the Node version in the test workflow to go from 20 to 22. It is granted to merge. The engine admits and builds it like any other item. At Merge the facts step finds a guarded file, so the engine does not merge and does not park: it asks. It posts the question on the issue, writes a `held` event that carries the same text, and prints it in the terminal when `engine once` is the engine:

```
Held at Merge · claude-tweaks #7002 · a granted item changed a guarded file
  .github/workflows/test.yml  (+1 −1)   node-version: 20 → 22        pull request #7052, open
Checked by code: tests passed · CI green · no conflict · this is the only guarded file in the diff
The reviewer's reading, a model's and not a check: "The diff changes only node-version, as the issue asks."
The rule for this kind of hold: merge, if the diff is what you asked for. Nobody has judged that for you.

Answer as the first line of a comment on this issue:
  /answer merge            merge it. If main has moved since CI ran, the branch is brought up to date and CI runs once more first.
  /answer change <note>    close the pull request; back to Build with your note, then Test, Review and Merge again
  /answer stop             close the pull request and remove `ready`: the item returns to Shape. The branch is kept.
Your answer is carried out when the engine next runs on the machine. It replies here when it has.
```

Answers are words that say what they do, and a word means the same on every question. After `merge`, the same question is not asked again unless the guarded part of the diff has changed; a conflict found while bringing the branch up to date is a trip back to Build.

**Acting by hand on GitHub is an answer too**, when an account with admin rights did it, and each action has one meaning. The engine posts one line saying what it took the action to mean:

| Done by hand while the item is held | Taken as |
|---|---|
| The pull request merged | `merge` |
| The pull request closed without merging | `stop` |
| The issue closed | `stop`; the issue is left closed |

Once events are carried, the hub's needs-you list shows the same question with a link to the issue. In this order the hub shows it; the answer is given on the issue.

**Whose word counts.** The issue is the one place an answer lives, and the only place the engine reads one from. The engine posts under its own identity, which has no admin rights. Only a comment whose first line starts with `/answer`, from an account with admin rights on the repository, counts as an answer. Every other comment is discussion: the engine does not act on it and does not reply to it, so talking on an issue that has a question open draws nothing from the engine. So nothing the engine writes can answer its own question, no engine code ever uses the maintainer's login, and a worker cannot reach GitHub at all. An `/answer` comment from any other account gets one reply saying so.

One thing is as it is today and is not changed by this order: a session the maintainer runs on the machine acts under the maintainer's login, and could write such a comment.

```json
{"v":2,"key":"c44d…","at":"2026-12-09T10:02:10.000Z","repo":"thn-inc/claude-tweaks","item":7002,"order":null,"account":"a1","kind":"decided","station":"merge","decision":"merge","by":"maintainer"}
```

Every hold has this shape: what was found, what code checked, the rule for this kind of hold (fixed text, never written by a model), and the answers it takes with what each will do.

| What holds an item | The rule's answer |
|---|---|
| A guarded file in the diff, at Merge | `merge`, if the diff is what you asked for |
| The item is granted to build but not to merge, the grant to merge was removed, or it was put on before the card's `merge-grants-from` | none: "CI is green and the pull request is open; merge it?" This is how the maintainer says "build it, and let me look before it lands". |
| A screen path in the real diff, found right after Build (or at Merge, if the card gained the path meanwhile) | `stop`: there is no screen route yet |
| Open findings over the limit a worker can be handed | `stop`, to split it |
| A third trip back | `stop` |
| A worker reports a design-level gap (`STATUS: gap`, with the question it could not settle) | `change`, with the worker's own suggested reading as the note, named as the worker's |
| Two tries ended at a ceiling or with a partial card | `stop` to split it, when the change itself is large; when one large file filled the context, `change` with a note naming the part to read |
| Two tries ended without a valid card | `stop` |
| A diff too large to review | `stop`, to split it |

While held, the item's checkpoint stays as it is, it stays claimed, and it gives up its place in the repository. Nothing times out, and no answer is ever assumed. When five questions are open in a repository, holds and Accept together, the engine admits nothing more there until one is answered.

**Every end without a merge leaves the same things.** On `stop`, on a take-out, or when a grant is removed (section 13), the engine posts one closing comment naming the kept branch and its last commit, closes the pull request if there is one, removes the working copy and the checkpoint, and releases the claim if it still holds one. If the item is admitted again later, it starts on a fresh branch from main with the next run number.

## 12. A wait that is not a hold

cc-router's agent picks the account the engine runs under, starts the engine under it, and writes `~/.claude-tweaks/engine/allowance.json` for that same account. The engine only reads the file, launches every worker under the account it was started under, and starts none when the file names another:

```json
{"account":"a1","weeklyLeft":41.0,"fiveHourLeft":63.0,"reserve":{"weekly":15.0,"fiveHour":25.0},"readAt":"2026-12-09T11:39:30Z"}
```

`reserve` is the maintainer's own share, set in cc-router's settings and nowhere else: not on a project card and not as a flag. There is no default. A file with no reserve, or one the engine cannot read, counts as no file. Before each worker step the engine checks one plain thing: what is left is above the reserve, for the week and for the five hours. It estimates nothing and needs no weights.

This is a rule for when a worker may start, not a bound on what it then spends. A step that starts with room can take the account below the reserve by what that one step uses, the file may be ten minutes old, and other sessions spend from the same account meanwhile. The maintainer sets the reserve with that in mind, and the report shows the dearest single step.

When there is no room, the item waits. One event says so and one says when it went on. Nothing is asked and nothing is sent back:

```json
{"v":2,"key":"e90b…","at":"2026-12-09T11:40:00.000Z","repo":"thn-inc/claude-tweaks","item":7005,"order":null,"account":"a1","kind":"waiting","station":"review","step":"read","reason":"tokens"}
```

With no allowance file, or one older than ten minutes, no worker starts, and one event for the machine says so (`reason: no-allowance`). Before the agent writes the file, a hand run has to say so in words:

```
$ engine once #7001
refused: no allowance file. The engine cannot see how much room account a1 has.
Run it anyway, against your own share:  engine once #7001 --unchecked
```

`--unchecked` exists for the first watched item only (section 17, step 2). It ships with `engine once` and is removed, in a part of its own, once cc-router's agent writes the file. From then on a hand run with no fresh allowance file waits and says so, like the loop. A missing or old file is never a fault of the setup and never pauses the engine: items wait, and go on by themselves when a fresh file is there. The agent's writing of the file is its own part, apart from its starting and watching of the engine, which is why the loop can be typed by hand before the agent starts it.

## 13. Stopping it, and switching it off

```
$ engine pause
paused. The running step finishes (build · implement on #7001); nothing new starts. Survives a restart and a login.
$ engine pause --now
paused. The worker on build · implement (#7001) was stopped; its tokens are counted and the step starts again on resume.
$ engine resume
```

`--now` is the way to stop a worker that is going wrong or spending what the maintainer wants kept. It is counted like a restart: no try is used, and the item stays at its checkpoint.

A paused engine moves nothing: no worker, no merge, and no answer is carried out. `engine status` says how many answers wait. A pause and a resume are events, so the hub shows a paused machine as paused, with who paused it.

**The engine pauses itself on a fault of the setup**: two silences in a row, or two restarts in the middle of the same step. No item is held for it. The item stays at its checkpoint, and `engine resume` goes on from there once the setup is mended. Because a self-pause stops all work on the machine with nobody at it, the engine says so where GitHub notifies the maintainer, in one comment on the issue whose step faulted:

```
The engine has paused itself on its machine: two workers in a row went silent on build · implement of this item.
This is a fault of the setup, not of the item; nothing is held and no answer is needed here.
The two workers' output is on the machine, under the engine's folder for this item.
Nothing moves, in any repository, until `engine resume` is typed there.
```

To stop one item, remove its grant on the issue. The engine reads the issue's labels before every step; an item without `auto:build` is stopped there, with a `stopped` event, and ends as every end without a merge does (section 11). Nothing is merged. With the grant gone, the engine does not admit it again.

Switching off stops new work only. With `engine: off` on a project card, or the agent's setting turned off, nothing new is taken by the loop. The items the engine already holds stay as they are (one held before its merge stays claimed), and their answers are carried out by whichever engine next runs, the loop or `engine once`. No claim lapses while the machine is off.

## 14. The second repository

Dispatch gets its own project card and nothing else. The engine code is the same. Every value on the card below is an example of the shape; the real card is written in Dispatch's own repository.

```yaml
card: 1
engine: on
merge-grants-from: 2027-01-05
tests:
  affected: pnpm test:affected     # its own command; the engine only runs it
  full: ci
ci:
  workflow: ci.yml
  job: test
  starts-on: pull-request
guarded:
  - .github/**
  - .claude-tweaks/**
  - CLAUDE.md
  - .claude/**
  - "**/migrations/**"             # a database change is held for the maintainer
screens:                           # no screen route yet: an item that touches these is not built
  - web/**                         # example paths
  - ui/**
```

The engine refuses at admit any item whose key files are under a screen path, with reason `no screen route yet`. An item whose real diff turns out to touch one is held right after Build, before Test, Review and CI are paid for (sections 4 and 11).

## 15. Is it worth it: the report

```
$ engine report                                   # every number here is an example
items the loop took since its first on 2026-12-09 · 12 of 20 · day 9 of 28
  claude-tweaks 9 · dispatch 3
  merged 10 · waiting at Accept 1 · held 1 · stopped 0 · taken out 0
  models: implement sonnet/medium · read opus/medium · unchanged in the period
  weights of 2026-11-28

  median weekly points per merged item        0.052
  baseline: v6 session lane, small records    0.48     computed once on 2026-12-08: 14 records' transcripts,
                                                       largest value per message, the same weights;
                                                       that lane also plans, documents and reviews in full
  the bar: at most one fifth of the baseline  0.096    met so far

guards · read these with the bar; none of them is in the median
  total spend ÷ merged items                  0.071    every worker and try; the held item's 0.11 included · also under the bar
  questions asked of you per merged item      1.3      every hold and every acceptance question
  refused at admit                            41 of 101 small, ready, granted: body too long 9 · screen path 4 · blocked 28
  the loop's time                             working 31% · waiting for you 44% · waiting for tokens 9% · paused 4% · nothing to take 12%
  dearest item · dearest single step          0.19 (#7019, two trips back) · 0.06
  worker starts per merged item               median 2 · most 6
  trips back, by reason                       tests failed 3 · CI red 1 · a convention not read 1 · a finding 1 · your change 1
  points by kind of token                     implement: output 38% · cache write 33% · cache read 19% · input 10%
                                              read:      cache write 41% · output 31% · cache read 22% · input 6%
  context written again, not read from cache  3% of context tokens (the events' `rewritten`; the trial worker at setup: 2%)
  first turn of a worker                      implement 12,300 · read 13,900 tokens (fixed load at setup: 9,800)
  accepted without a change                   8 of 9 answered · 1 waiting
  held for a gap                              1 of 12
  old merge check on the merged diffs         not run yet: it is run once, when the period ends

small items merged in the period, by lane     engine 10 · v6 session lane 7
named by the maintainer, not counted above    4 items, median 0.049
```

The median counts merged items only, so an item that was held, stopped or taken out leaves it. That is why the total spend is printed against the same bar, and why the report shows what the engine refused and where the loop's time went: a good median over few, easy items is then seen for what it is. With fewer than ten merged items the report prints "too few items to read the bar" in place of "met" or "missed".

The report is the one place points are worked out: from the tokens in the machine's event file and the weights file, and it says so. Without a weights file it prints tokens only. The period counts from the first item the loop took by itself; items the maintainer named are reported apart. The baseline is the one number that does not come from an engine event: it is computed once, before the engine's first item, by the same counting rule and the same weights, and is always printed with how it was got. It is not shown on the hub.

How the baseline is got: the thirty most recent merged records labelled `size:low` that v6's session lane built one record to a run, and whose session transcripts are on the machine. For each, the tokens by kind and model are read from the transcripts' own usage figures, the largest value per message, and weighted. The median, the list of records, the date and the counting rule are written to `baseline.json` in the engine's folder, and the report reads that file. With fewer than ten such records the report prints the baseline as thin and the bar as not readable.

## 16. The end of the period, and what is gone

When the period ends (twenty items or four weeks), the old model merge check is run once over the merged pull requests: one session, the check v6 already has, at most twenty diffs. Its verdicts go in a file beside the events, and the report then prints how many it would have sent to a human and which of those Review had not raised. "Raised" has one place to be read from: the reviewer's readings on each item's Review event (section 7).

The maintainer reads the report and gives one of three answers:

| Answer | What follows |
|---|---|
| keep | The v6 driver is deleted, once `engine check` shows the engine would take every item the driver's own check admits. And small items become the engine's: v6's queue pull gains one reason to leave an item alone, "small and ready, in a repository whose card says `engine: on`". A session the maintainer points at one such item by its number still builds it. |
| another period | A named change is made first, and a new period of the same length starts. The driver stays until it ends. |
| stop | The engine is switched off on every project card. What it still holds is answered through (section 13). The driver stays, and removing the engine is its own order. |

Deleted on keep: `drive.js`, its modules and tests, the driver's own merge-check worker, and the `express-driver` settings. The settings go in two releases: first the keys leave the repository's settings file, so a session on an older release reads the default (off); the code that read them goes a release later. The release notes say the driver is going one release before it does.

Not deleted: v6's session lane, which keeps building everything the engine refuses, and the model merge check that lane uses.

**For anyone else who installs the plugin** the engine is not there to use in this order. It ships with no skill, no hook and no entry in the help; it does nothing in a repository without a project card, and nothing unattended on a machine that has not opted in. Making it something others can set up is a later order.

## 17. How it arrives

Three parties build this order, and each step says whose part it needs. The plugin's parts and the two others' are filed together; the hub's and the agent's are left for their own repositories and built there.

| Step | Needs from the plugin | Needs from cc-router's agent | Needs from the hub |
|---|---|---|---|
| 1 and 2 | the example files; the engine as `engine once`; setup | nothing | nothing |
| 3 | the allowance check, and `--unchecked` removed | the allowance file with the reserve; carrying the event file; the launcher | the item card and the questions, from events |
| 4 | nothing new | nothing new | nothing new |
| 5 to 7 | `engine run`; the report | not needed to start the period; to leave the loop unattended: starting the engine at login and after an exit, the liveness file's rule, its setting per machine | the machine's line |

The agent's part reaches a machine as any cc-router update does, and its setting is one line in cc-router's own settings on that machine, off unless set.

The loop has one hard need from outside the plugin: the allowance file, because the reserve is a goal. Nothing else the agent or the hub brings gates the period. Until the agent starts the engine, `engine run` typed in a terminal is the loop, with nothing watching it, as section 2 says. Until the hub shows the item card, `engine status` and `engine report` say the same from the machine's own event file. So if the other two repositories are late, the period can still start once the allowance file is written.

1. The event line, the handoff card, the checkpoint, the findings file, the project card, the weights file and the allowance file are fixed first, as example files that the engine, cc-router's agent and the hub each test against. The eight things of "Set up once" (section 1) are done.
2. One named item, watched: `engine once #N --unchecked` in claude-tweaks, typed as the plugin's own file. The terminal is the engine (section 2). This needs a project card on main; it does not need `engine: on`, which governs only what the loop takes by itself. The question is on the issue and in the terminal, and is answered on the issue.
3. cc-router's agent writes the allowance file, carries the event file, and brings the `engine` launcher. `--unchecked` is removed. The hub shows the item card and the questions.
4. Several named items in a row, nobody watching: `engine once #a #b #c`. This is the first unattended work, and the maintainer chooses every item in it. Nothing watches the engine yet (section 2).
5. The loop. On a machine where the agent's setting says so, the agent starts `engine run` at login and again whenever it exits; before the agent can, the maintainer types `engine run`. When the card on main is set to `engine: on`, its `merge-grants-from` is set to that day. A grant to merge put on before it was given when a model check still stood before the merge, so the engine asks at Merge for each such item, at most five questions at a time. A grant put on from that day on means the engine's six facts and nothing else. To take back a grant no longer trusted, remove `auto:merge`: the item is still built, and asked about. `engine pause` is the off switch. The period of the measure starts with the first item the loop takes.
6. Dispatch gets its project card, with its own date.
7. The period ends, the report is read, and the maintainer answers keep, another period, or stop (section 16).

While both lanes are on, whichever claims a small item first builds it, and its grant to merge then means that lane's merge check. The maintainer steers one item by naming it: to the engine with `engine once`, or to a v6 session by its number. The report shows how many each lane built. On `keep`, small items become the engine's (section 16).

**What a v6 session does when it meets what the engine leaves.** v6 is not changed in the period. The first three rows were read in v6's code; the last three are what is expected and are not yet proven. All six are pinned by the test of "Set up once": v6's queue pull, tidy scan and reconcile are run against a repository that holds each thing, and none may change anything. A row the test finds wrong is mended before the first item. The test is `tests/bin-lib/engine/coexistence.test.js` (#6391); it found all six rows hold.

| The engine leaves | A v6 session |
|---|---|
| An open issue under the engine's claim, with a year's time limit | The queue pull leaves a claimed item alone. It does so by the label `bot:in-progress`, which its eligibility check reads, not by the lock. An item whose label is missing, as after a failed label write, is selected by the queue pull, and only dispatch's claim lock, contested on the engine's live claim, then stops the build. So the engine's claim writes the label as well as the lock (found by #6391's test). |
| The same, seen by v6's tidy | Tidy keeps a live claim on an open issue and only lists it for the maintainer. |
| A closed issue | Reconcile releases a claim once its issue is closed. So the engine holds no claim on a closed issue: it releases at the merge. |
| A merged item waiting at Accept: a closed issue with `accept:pending` | The same state a merged v6 item is in while it waits for its verdict. v6's acceptance lists it, and a verdict given there counts (section 9). |
| An open pull request from the engine's identity, with no v6 run marker | No v6 run owns it, so none merges it. Tidy lists it for the maintainer. |
| A branch `item/N-R` on the remote, kept after an end without a merge | Not a branch of any v6 run; v6's branch clean-up works on its own runs' branches and on local ones. |

One thing stays as the maintainer accepted it: a session the maintainer runs acts under the maintainer's login. If the maintainer tells such a session to merge or close one of these, that is the maintainer's answer.

## Who owns what

| Thing | Written by | Read by |
|---|---|---|
| The issue's shape and grant labels | the maintainer; the engine removes `ready` only as the named effect of a `stop` or `take-out` answer | the engine, before every step |
| A question (a hold, or Accept) | the engine, under its own identity, as a comment on the issue and as a `held` event | the maintainer; the hub shows it |
| An answer | an account with admin rights on the repository: a comment on the issue whose first line starts with `/answer`; or, by hand, the pull request merged or closed, the issue closed during a hold, or v6's `accept:approved` label | the engine, from GitHub only; it replies with one line when it has carried the answer out |
| A grant to merge | an account with admin rights, on or after the card's `merge-grants-from`, as the issue's history shows | the engine, at the facts step |
| The reviewer's three readings, and the findings | the Review worker; code writes them to the findings file and the readings to the Review event | the facts step (open findings); the acceptance question; the end-of-period comparison |
| The engine's GitHub credential | set up once by the maintainer; kept in the machine's keychain | every `engine` command (`status` and `check` read GitHub too); never a worker, whose sandbox cannot read it |
| The maintainer's GitHub login | the maintainer | the maintainer's own tools and sessions; never the engine, never a worker |
| Which lane builds an item | the claim on the issue: whoever takes it first; the engine's carries a year's time limit and is released when the item merges or ends without a merge | the engine; v6's queue pull |
| A claim of the engine's with no checkpoint on the machine | nobody releases it unasked; `engine status` lists it | the maintainer, who adopts it by naming it or ends it by removing its grant |
| The pull request | the engine: opened at Merge, closed when the item leaves Merge without landing; its merge closes the issue | the maintainer; CI |
| The process data, the briefs, the engine's code | the plugin (shipped). In claude-tweaks, where their source lives, a change to them is guarded by the card | the engine, from the installed plugin; a checkpoint carries the version it last ran under; the hub learns a route from the `planned` event |
| The project card | main of the repository; a change is held by the engine as guarded and stopped by v6's merge check as a sensitive path | the engine: at admit, and `guarded` and `screens` again from main at each check of them |
| Which paths are held for the maintainer | the card's `guarded` list, on main; setup copies it into v6's `merge-sensitive-paths` | the engine's facts step; v6's merge check reads its copy; `engine check` names a difference |
| The worker convention documents | main of the repository; guarded by the card | the engine, from main at admit; a worker, by the card's map |
| Checkpoint, handoff card, findings file, token tally, per item, on the machine | the engine (the findings' text is the reviewer's) | the engine |
| The kept branch of an item that ended without a merge | the engine, which names it in the closing comment | the maintainer, whose it is from then on |
| `events.jsonl`, one per machine | the engine | cc-router's agent, which carries it, adding the machine's name |
| `weights.json` | the maintainer | `engine report` only |
| Which account the engine and its workers run under | cc-router's agent | the engine |
| `allowance.json`, with the reserve | cc-router's agent | the engine |
| Whether this machine runs the loop | cc-router's agent, from its setting on that machine | |
| Which process is the machine's engine | the lock: the loop, or `engine once` when no engine runs | every `engine` command |
| The `engine` launcher | cc-router's agent, from step 3 on | the maintainer; the agent |
| Whether a worker is alive | the engine | |
| Whether the engine is alive | from the loop on, cc-router's agent, by the liveness file. Before that nobody: `engine status` says since when a terminal's engine has been silent | the maintainer |
| When the engine exits for a new plugin version | the loop, at the end of a step; an engine started from a terminal does not | cc-router's agent, which starts the new one |
| The list of items the maintainer named and the engine has not yet taken | the engine, in its folder | the next `engine once` |
| The measure and its guards | `engine report`, from the machine's events, the weights, the one baseline and the old merge check's verdicts | the maintainer |
| What the floor shows | the hub, from events only | the maintainer |
