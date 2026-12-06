# Storyboard — Serve the fleet's GitHub reads from the hub

What a session gets when it reads GitHub state once this exists, and what the maintainer sees. Each scene is one read as a session's code makes it, `get {GitHub URL}`, followed by the answer. Times, names and numbers are examples. The fleet in the scenes is three machines, `mac-studio`, `macbook` and `mac-mini`, with 80 sessions between them.

Who owns what:

- **The hub** (thn-inc/dispatch) owns the reader, which keeps GitHub's own answers for the repositories enrolled with it; the list of states the reader serves; the slow and refuse lines; the switches per machine; and the budget view. It hands the list and the lines to every agent that reports to it.
- **The machine's agent** (cc-router, in thn-inc/terminal-config) is the gate for GitHub reads on its machine. Writes and merges do not pass it. For each read it answers one of three things: the hub's answer, "go ahead" (at once or after a delay), or "refused". It does not make GitHub calls for sessions: on "go ahead" the caller reads GitHub itself with the user token, as today. The agent holds the machine's credential and asks the hub, so no session touches that credential. It counts the reads, reads the user token's remaining count once a minute (GitHub does not count that read), and reports to the hub once a minute. It ships with a safety net (slow under 15%, refuse at 5%) and takes the hub's lines whenever the hub sends them, whether hub answers are on for it or not. It has a switch on the machine that turns its gate off.
- **The read path** (claude-tweaks #6658) is the one place every scripted GitHub read of a session passes through. It asks the local agent. The agent has 200 ms to say "I have it"; after that the read path waits for the agent's answer, however long a delay takes. If the agent does not say so within 200 ms, or the machine has none, the read path reads GitHub directly, as today, and tells the agent afterwards so the read is counted. It hands the model only the fields that were asked for. It owns the wait (scene 6).
- **The hook** (claude-tweaks) catches a `gh` command a session types by hand (scene 11). It holds a list of `gh` read commands; anything not on the list is left alone.
- **The merge step** (claude-tweaks) reads GitHub itself before a merge (scene 7).

The wire between the read path, the hook, the agent and the hub is one new fixture file. It is written in thn-inc/dispatch, identical copies are kept in the other two repositories, and each side's tests quote it, as the agent wire is kept today. It is the first part of the order, and the other two repositories' sessions review it before anything is built on it.

With each answer the read path gets where it came from, which commit it is for, and when it was last checked with GitHub. The model gets the fields it asked for; with a check or CI result it also gets one clause, such as "for 9f2c1ab, from the hub, checked 8 s ago".

## 1. How it is introduced

```
0. The wire.                   Ships: the fixture all three repositories test against. Nothing else starts before it.
1. Count, with a safety net.   Ships: the agent's gate (terminal-config), and the read path and the hook (claude-tweaks).
                               No hub is needed. Every scripted read and every typed gh read is counted. For the three
                               named states the agent also counts how many distinct states the reads were for, so the
                               share of repeats is known in the first week.
                               claude-tweaks changes its own text to use the read path for the three named states in
                               place of gh issue view, gh pr view and gh pr checks.
                               The lines are a safety net only: slow under 15%, refuse at 5%.
                               The agent prints its counts on the machine; a refusal shows as a notification there.
                               terminal-config proves the agent acknowledges in 200 ms with 50 sessions on its machine.
2. The budget view.            Ships: the agents' reports to the hub, the page of scene 12, and the hub's lines and
                               switches. It can ship before, with or after step 1.
                               Done when the page's user-token total has matched GitHub's own count for a day.
3. The reader.                 Ships: the hub's reader for the three named states. It is not held back for the count.
                               The maintainer turns hub answers on for one machine; the reader's cap is 600 requests
                               a minute. Before any other machine, a proof run sends GitHub conditional requests on
                               the App for ten minutes, in an hour when the engine is idle: 300, 600 and 900 a minute
                               for two minutes each, then 1,000 for four, the rate 80 waiting sessions cause. It then
                               renews its token and replays 20 saved etags. It records what the requests cost and
                               whether GitHub answers with a limit. Free and no limit: the maintainer may raise the
                               cap up to the highest rate that ran clean (scene 9). A limit:
                               the cap stays or drops. "Not modified" charged: hub answers stay off for the other
                               machines and the order stops for the maintainer's decision. Otherwise the maintainer
                               turns hub answers on for the others, and can turn them off the same way. Once they have been
                               on for every machine for a week, the maintainer raises the lines on the page to slow
                               under 30%, refuse at 25%.
4. The wait.                   Ships: the wait (scene 6), the refusal of watch commands (scene 11), and a change to
                               claude-tweaks' own text, which today tells sessions to run watch commands and will name
                               the wait. The refusal is switched on per machine from the page, and applies only to a
                               session whose claude-tweaks has the wait.
```

After one week of counts the maintainer decides two things from them: whether typed reads get an order of their own, and whether any repeated GraphQL query joins the reader's list.

The measure's 30 days start only after a test week: seven days with the fleet at its working size in which the user token, REST and GraphQL, stayed above 25% in every hour. If a week fails that, the largest kinds of read the hub does not serve join the reader's list, or claude-tweaks stops making them, and the week is run again. That work is inside this order.

Steps 0, 1 and 4 touch the other two repositories; steps 1 and 4 are built there. This order files them as parts and depends on them. If claude-tweaks #6656 ships its CI polling before step 4, that polling passes the agent like any read and is counted.

The second Mac may start sessions before step 1 is in place. The fleet stays at 80 sessions in total, so the new machine spreads the load and does not add to it. Until the reader is in use, the protection is the safety net: reads stop at 5%, and writes and merges keep working.

A machine enrols with the hub as today, which gives its agent the hub's address and its credential, and then installs the claude-tweaks release. A machine added after step 3 has hub answers on from the start. A session started before the install keeps reading GitHub as today until it ends or the maintainer restarts it; its calls show in the view as spend that did not pass an agent.

## 2. The first read of an issue, then other sessions

The hub has never held issue 3234.

```
10:14:07  flow-spec-3301 on mac-studio
get https://api.github.com/repos/thn-inc/dispatch/issues/3234
→ 200 · from hub · read from GitHub just now                                     the hub paid 1 call on the App (thn-inc)
  body: { "number": 3234, "title": "Serve the fleet's GitHub reads…", "state": "open", "body": "…" }

10:14:52  dispatch-record-3240 on macbook
get https://api.github.com/repos/thn-inc/dispatch/issues/3234
→ 200 · from hub · checked with GitHub just now, unchanged since 10:14:07        GitHub answered "not modified": no cost
  body: the same

10:14:55  record-3188 on macbook
get https://api.github.com/repos/thn-inc/dispatch/issues/3234
→ 200 · from hub · checked with GitHub 3 s ago                                   no request to GitHub
```

The hub keeps GitHub's own answer. When it is asked, it first checks that answer with GitHub, unless it checked the same state within the last 10 s. GitHub answers "not modified" at no cost to the App when nothing changed, and the hub pays 1 call when something did. So an answer from the hub is never more than 10 s behind GitHub, or 60 s while the reader is at its cap (scene 9), and it always says when it was last checked.

The hub contacts GitHub only when it is asked, and never takes in notices from GitHub. The agent knows from the hub's list which reads to ask the hub for; for any other read it answers "go ahead" without asking. The body is GitHub's JSON, so the read path parses it as it parses a direct answer.

## 3. A change, and a read after a session's own write

```
10:20:02  Someone edits issue 3234 on GitHub. The hub is not told and does nothing.

10:21:10  record-3188 on macbook
get https://api.github.com/repos/thn-inc/dispatch/issues/3234
→ 200 · from hub · read from GitHub just now                                     changed: the hub paid 1 call on the App

10:25:00  flow-spec-3301 on mac-studio edits the issue body (a write, sent straight to GitHub)
10:25:01  flow-spec-3301 on mac-studio
get https://api.github.com/repos/thn-inc/dispatch/issues/3234   (fresh)
→ 200 · from hub · read from GitHub just now                                     a fresh read skips the 10 s window
```

The hub pays once per change, when someone next asks. A state nobody asks for costs nothing.

A script in claude-tweaks that has just written or pushed marks its next read "fresh", and the hub then checks with GitHub whatever its last check was. A fresh check that finds nothing changed costs nothing. No part records write times and no clocks are compared.

## 4. A pull request and its head commit

```
10:16:10  flow-spec-3301 on mac-studio
get https://api.github.com/repos/thn-inc/dispatch/pulls/3301
→ 200 · from hub · checked with GitHub just now, unchanged since 10:15:02        no cost
  body: { "number": 3301, "state": "open", "head": { "sha": "9f2c1ab…" }, … }
```

The session gets the head commit from the hub and asks for that commit's checks. The wait of scene 6 always reads the pull request fresh first, so a wait started right after a push waits on the new commit.

## 5. The checks and CI runs for a commit

```
10:16:20  flow-spec-3301 on mac-studio
get https://api.github.com/repos/thn-inc/dispatch/commits/9f2c1ab/check-runs
→ 200 · from hub · for commit 9f2c1ab · checked with GitHub just now, unchanged since 10:15:58       no cost
  body: { "total_count": 7, "check_runs": [ { "name": "static", "status": "completed", "conclusion": "success" },
          { "name": "Test (packages/core)", "status": "in_progress", "conclusion": null }, … ] }
```

The CI runs for a commit (`…/actions/runs?head_sha=9f2c1ab`) are read the same way. Answers are kept per commit, so the result of one commit can never be given for another. A commit pushed three seconds ago has no copy yet, so the hub reads GitHub and passes on what GitHub says, even when that is "no checks yet".

## 6. Waiting for CI

claude-tweaks owns the wait: its script, its intervals, its endings and its wording. This order requires two things of it. It relies on scene 5: an answer at most 10 s behind GitHub (60 s while the reader is at its cap), at no cost to the user token, with the App paying once per change however many sessions wait. And when it falls back to GitHub and the agent refuses its read, it ends with "budget low" and the reset time.

One way claude-tweaks may draw it:

```
10:16:21  flow-spec-3301 on mac-studio
wait for the CI of pull request 3301          (one call; reads the pull request fresh, then re-reads scene 5 every 10 s)
   10:16:21  → head is 9f2c1ab · 3 of 7 checks finished · from hub
   … 36 more reads of the hub. The hub asked GitHub 37 times: 25 "not modified" at no cost, 12 changes paid on the App …
   10:22:35  → every CI run of 9f2c1ab is complete · 7 of 7 checks, all success
the model is woken once, with:
   "CI finished for 9f2c1ab: all 7 checks passed · from the hub, checked 2 s ago ·
    the merge step re-reads GitHub itself, so do not re-check by hand"

failed        at least one check has failed: woken at once with every check that has failed so far
finished      every CI run of the commit is complete (GitHub marks a run complete only when all its jobs are)
deadline      30 min passed · 5 of 7 checks finished          the session decides whether to wait again
stuck         the third deadline on the same commit            the session reports it and does not wait again
no checks     6 min after the first read the commit has no checks and no CI runs
budget low    required by this order: the agent refused the wait's read; the line gives the reset time and says
              "run the wait again after the nudge"
```

If the hub stops answering or does not serve a read (scenes 9 and 10), the script goes on reading GitHub once a minute, through the agent's gate. That does not wake the model; the wake line then says "read from GitHub".

## 7. A merge decision reads GitHub itself

```
10:41:15  flow-spec-3301 on mac-studio, in the merge step
get https://api.github.com/repos/thn-inc/dispatch/commits/c44d902/check-runs
→ 200 · from GitHub · 1 call on the user token
```

The merge step is one place in claude-tweaks, and it calls GitHub directly: not through the agent, not through the hub. Nothing slows or refuses it. Its calls show in GitHub's own count of the user token.

A `gh pr merge` typed by hand is a write and is not touched. A session that types one after a hub answer rests on a result at most 10 s old for that exact commit (60 s while the reader is at its cap), as it rests on its own poll today. That is a named risk of this design.

## 8. The user token is running low: slow first, then refuse

The agent decides, from the user token's remaining count. REST and GraphQL are counted separately, and each has its own state. The scene shows the lines as they are once the reader is in use (slow under 30%, refuse at 25%); before that they are 15% and 5%.

```
10:35:40  sweep-standalone on macbook
get https://api.github.com/repos/thn-inc/dispatch/compare/master...c44d902   (a read the hub does not serve)
→ go ahead after 20 s · the run prints once: "GitHub's REST budget is low (28%): reads in this run are being slowed"
→ 200 · from GitHub · 1 call on the user token, made by the caller

10:51:10  sweep-standalone on macbook
get https://api.github.com/repos/thn-inc/dispatch/compare/master...5ab01ce
→ refused · the call fails with: "GitHub's REST budget is at 25%. No read is sent until it resets at 11:02.
                                   End your turn now; you will be nudged at 11:02. Do not retry or go around this."
   11:02  the agent nudges the session: "continue: GitHub's REST budget has reset"

10:51:11  flow-spec-3301 on mac-studio
get https://api.github.com/repos/thn-inc/dispatch/issues/3234
→ 200 · from hub · no cost
```

The rules:

```
slowed, then refused   a read that would spend the low budget and that the hub cannot answer, scripted or typed
not affected           writes, merges and the merge step's read, which do not pass the agent; every read the hub answers
slowed                 the delay grows as the budget falls, from 5 s at the slow line to 60 s near the refuse line.
                       One script run is never slowed for more than 2 min in total, and prints the reason once.
refused                the read fails like any failed read, with the reset time and what to do. A script or a subagent
                       fails with it. The agent keeps a list of the sessions it refused and nudges each one once after
                       the reset, spread over two minutes. A session with no turn to nudge fails as it does on a rate
                       limit today.
```

Two risks of this design are named here. At the refuse line every session with a read the hub cannot answer pauses in the same minute; it is a pause with an automatic resume, and the measure allows it in three hours of the 30 days. And a refusal costs each refused session a redone script or subagent and one cold turn.

With the lines at 30% and 25%, the 250 calls between the refuse line and the measure's 20% floor are the margin for writes and merges while reads are refused. If an hour breaks the margin, the maintainer raises the lines on the page, and every reporting agent takes them within a minute.

The same lines apply to GraphQL. A `gh api graphql` query that arrives when the user token's GraphQL budget is under the slow line is slowed, while REST reads run at full speed.

## 9. The App's budget is running low

```
10:52:10  flow-spec-3310 on macbook
get https://api.github.com/repos/thn-inc/dispatch/commits/5ab01ce/check-runs
→ not served · the App (thn-inc) is under 25% (1,190 of 5,000 left); the reader pays for nothing until 11:05
→ go ahead · 200 · from GitHub · 1 call on the user token, made by the caller
```

The hub owns the App's remaining count: GitHub states it on every reply to the hub's own calls. Under 25% the reader sends GitHub nothing: it cannot know a state is unchanged without asking, and asking costs one call when it has changed. It still answers an ask from a check it made within the last 10 s; for every other ask it says "not served", and the agent lets the read go to GitHub under scene 8's rules. The engine and the hub's runs also spend the App's allowance and are not slowed by anything here; that is a named risk of this design.

The reader also keeps its own requests to GitHub under a cap per minute: 600 until the proof run of scene 1, because GitHub documents a limit of 900 a minute and does not say a "not modified" reply is exempt; after the proof the maintainer sets it on the page. Requests go through a queue with at most 10 in flight. When a minute's requests reach the cap, every state is checked at most every 30 s; still at the cap a minute later, at most every 60 s; after a full minute under half the cap, every 10 s again. An answer still says when it was last checked, and a read marked "fresh" is checked at once whatever the cap.

## 10. When something does not answer

```
the agent does not say "I have it" in 200 ms,  the read path reads GitHub directly, as today. These reads are not slowed.
or its switch on the machine is off            The read path tells the agent of each one afterwards, and the view counts
                                               them as "agent did not answer in 200 ms". If the agent stays silent they
                                               show only as spend that did not pass an agent.

the hub does not answer the agent in 2 s       the agent answers "go ahead" for 60 s, then tries the hub again.
                                               The 2 s is paid once a minute per machine. Counting and slowing carry on,
                                               on the lines the agent last got.

the hub refuses the agent's credential         the agent answers "go ahead"; the view shows the machine as refused.

the repository is not enrolled                 the hub says "not served"; the agent answers "go ahead".

hub answers are switched off for a machine     the agent does not ask the hub. It still takes the hub's lines and reports.
```

In every case the session gets GitHub's own answer.

## 11. A `gh` command typed by hand

The hook in claude-tweaks sees each `gh` command a session types. If the command is on its list of reads (`gh issue view`, `gh pr view`, `gh pr checks`, `gh run list`, `gh run view`, a `gh api` GET, a `gh api graphql` query with no mutation, and the like), the hook asks the agent before the command runs. Anything else, every write included, runs untouched.

```
10:33:20  flow-spec-3299 on mac-studio types:  gh issue view 3234 --json body,title
→ the agent counts it and answers "go ahead" (or slows or refuses it, scene 8); gh then runs as typed, on the user token

from step 4, where the refusal is switched on and the session has the wait:
10:33:00  flow-spec-3299 on mac-studio types:  gh pr checks 3299 --watch        (the same for gh run watch)
→ refused, in one line: "use the wait: `ci-wait 3299` waits for CI without polling GitHub"     (the name is a placeholder)

10:40:10  flow-spec-3299 types gh pr checks 3299 for the third time in five minutes
→ go ahead, with one added line: "to wait for CI, use `ci-wait 3299`"
```

From step 1 claude-tweaks' own text uses the read path for the three named states, so a session that follows it does not type `gh issue view`, `gh pr view` or `gh pr checks`; the count shows how many still do.

A typed read is not answered by the hub. That is a non-goal of this order; after one week of counts the maintainer decides whether it gets an order of its own.

## 12. The budget view

A page on the hub. Drawing it makes no GitHub call. The maintainer sets four things on it: the lines, the switches per machine, the reader's cap per minute, and the start of the measure window.

```
GitHub budget                                                                  10:36

Identity            REST left        GraphQL left     Resets    State                      Lowest since 2026-12-01
user token          3,420 / 5,000    3,980 / 5,000    11:02     normal                     REST 24% · GraphQL 41%
App · thn-inc       4,655 / 5,000    4,890 / 5,000    10:51     normal                     REST 62%
App · memenu-io     4,990 / 5,000    5,000 / 5,000    10:58     normal                     REST 97%
  The user token's count is the lowest any agent reported in the last minute.

Lines: slow under [30]% · refuse at [25]%      (every reporting agent has taken them)

User token, this window                     REST calls   GraphQL calls
  spent, from GitHub's own count            1,580        1,020 points
  passed an agent                           1,269          412
     reads the hub does not serve             870          102     compare 310 · contents 240 · other 320 | free-form queries 102
     gh typed by hand                         330          310     | issue view 150 · pr view 100 · api graphql 60
     not enrolled                              57            0
     hub did not answer                        12            0
  did not pass an agent                       311      unknown     writes, merges, sessions started before the install
     agent did not answer in 200 ms            18            4     reported by the read path afterwards
  by machine                                                       mac-studio 700 / 226 · macbook 500 / 164 · mac-mini 69 / 22
  most GitHub calls                                                sweep-standalone 212 · flow-spec-3299 148 · record-3188 96

Machines                         hub answers    watch refusal
  mac-studio    agent reporting  [on]           [on]             44 sessions · 1,420 reads answered by the hub
  macbook       agent reporting  [on]           [on]             31 sessions ·   980 reads answered by the hub
  mac-mini      agent reporting  [off] 09:50    [off]             5 sessions
  A machine whose agent has not reported for 5 minutes shows "agent silent since 10:31".

App · thn-inc: 345 spent since the last reset at 09:51
  the reader this hour: asked GitHub 3,960 times: 3,819 "not modified" at no cost, 141 paid
  the floor today: 212 calls
  the reader's requests to GitHub: 66 a minute now · highest this hour 210 · cap [600] a minute

Reads answered by the hub this window: 2,400
Reads of the three named states this window: 2,460 for 310 distinct states
Refused reads this window: none
Measure window: starts [2026-12-01] · windows with a refused read: 1
  REST, reset 2026-12-03 14:02 · 9 sessions refused, 9 nudged, 9 resumed
```

A window is one budget's hour as GitHub counts it, from one reset to the next; REST and GraphQL each have their own. The user token's counts are kept per window, so "spent, from GitHub's own count" and "passed an agent" cover the same period. The reader's figures under the App are per clock hour.

GraphQL spend is shown in points only as GitHub's own total. The agent does not see what a query cost, so it counts GraphQL calls by kind.

When an agent reports a refused read, the user token's row says so, the page lists the refused sessions with whether each was nudged and has resumed, and the hub sends the maintainer one notification.
