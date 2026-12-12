# Storyboard — factory v7 slice 4, the full route

Four items walked through as text, then the report, a table of who owns what, and the order it arrives in. Each walk shows what the engine posts on the issue or a pull request and what `engine status` or the report prints. Item numbers, dates, times, versions, points and counts are examples. The limits in the process data (8 tasks, 6 trips back, half of a visit for what it is sent, the bar of 9 of 12) are the values the order starts with.

Words kept from the engine as it is today: "Held at {Station}", "The rule for this kind of hold", "Answer as the first line of a comment on this issue", "Carried out", "Built by the engine and already on main".

Seven rules hold in every walk:

- **No new kind of question.** The questions the maintainer can get are today's kinds. This order adds lines to the engine's own comments. It changes no answer word and nothing an answer does.
- **One task, one visit, sized first.** On the wider route a worker does one task of a plan in one visit and is then gone. Code works out the size of every visit before it starts, the plan visit and a review read included. What a visit is sent, with the files it is told to read, may fill at most half of what a visit holds; the other half is for what the visit itself adds (test output, edits, a file the plan did not name). A visit that would pass that is split. A visit that still ends at the ceiling is never run again on the same input.
- **One door, one code.** Which lane an item belongs to is decided by one function in the plugin. The engine calls it, and the session lane's queue calls the same function. It reads two things and nothing else. From GitHub, at the head of main: the issue, the repository's setting, the sizes of the item's key files, and the pull requests of the parts that block it. From the caller's own release: the limits and the score stamp. So two callers on the same release get the same verdict, and nothing only one machine knows is read. A caller that cannot make one of these reads for an item, such as a session with no way to reach GitHub, gets the verdict waits for that item and prints how many items it could not read. The engine posts nothing on an item it does not take.
- **A lane never takes an item the other lane holds.** Giving back is the one handover: the engine releases its claim in the same act as its comment.
- **A limit of the worker is data.** Each known limit has a line in a table that is part of the engine's guarded data. No line of the table asks the maintainer a question, and no line makes the engine do for a worker what the worker may not do.
- **The engine never launches a session.** An item it does not take, or gives back, stays in the line, and the session lane's queue takes it at its next pull. A pull is started by the maintainer or by a routine he has set up, never by the engine. `engine status`, the report and the engine's own comments say what waits for a pull and since when.
- **Off until switched on.** The wider route is one setting line per repository, absent when it lands. Everything that changes which items the engine takes or keeps arrives behind that line. He merges it; the engine does not start or stop the route by itself.

## 0. Before it is switched on

**The score.** He reads the replay score first. An item of the set is a past item whose merged change is known. It passes when the route carries it to the acceptance question: no hold, no give-back, no visit that ended at the ceiling, the engine's Test step passes, and Review leaves no finding as is. Code judges all of that. The merged change's own tests are also laid over the route's tree and run, and the result is printed beside the score. It is not part of the bar, because those tests are tied to the names the merged change chose and would fail a good change that chose others. So the bar says that the route gets through, not that the change is right; Review and his accept stand behind that. The 12 medium items are picked by rule: the 12 most recent medium items merged in claude-tweaks before 2026-12-11, the day the bar was fixed, that pass the door's path rows and whose merged change touches tests. He reads the list before the first score. The tool replays claude-tweaks items only, so the set holds no dispatch item and the bar says nothing about dispatch. That is a named risk. The 12 medium items are scored once on today's small route, then twice on the medium route, so that a difference can be told from the spread between two runs.

```
replay score · 2026-12-20 · 12 medium items · this score cost 16.1 points (the small route 3.7 · the medium route 12.4)
                                        run 1        run 2        points per item (median)
today's small route, scored once        3 of 12      -            0.31     9 items ended at the ceiling
medium route: plan, one task a visit    10 of 12     9 of 12      0.52     12% of what visits were sent was read from another visit's cache
spread between the two runs             1 item
the merged change's own tests, laid over    8 of 12      8 of 12      printed, not part of the bar
the bar, fixed on 2026-12-11            9 of 12 in every run kept            met
beats the small route by more than the spread, in every run kept             met (by 7 and by 6)
pieces used                             the planner's split 5 items · a review read cut to fit 1 · given back at Plan 1
                                        a piece no item used is named here as not shown by this score
the set: 29 items (17 small, 12 medium), under version control in the maintainer's own workspace
stamps in the release: the small route 4c1e9a2 · the medium route 9d07b31 (2 runs kept)
```

Five things about a score:

- **He starts it.** A score runs on his machine, where the set is, from one command. The tool writes the stamp; nobody edits it. Every score is counted in the report, and the order's measure has a guard on it (walk 5).
- **One stamp for each route.** The small route's stamp covers what it covers today: the route's data, its briefs and the workers' conventions. The medium route's stamp covers that route's data and its own briefs (plan, task, review). A change to the conventions is scored on the small set, for under 1 point. Its effect on medium items is not scored until the medium route is next scored; that is a named risk.
- **A run cannot be thrown away.** The stamp keeps every run made on the same scored files, and the bar is met only if it is met in each. Running again unchanged adds a run and replaces none. A later change to the medium route's scored files starts a new stamp, against the same bar. It is scored with one run, for about 6 points, when the stamp before it met its bar. A route that has never met its bar is scored with two runs. He commits the stamp file the tool wrote to the pull request that changed the scored files, so the stamp merges and is released with the change it scores. The file is guarded, so that merge is his to read.
- **A route with no stamp yet needs none to change.** Until the medium route has its first stamp, the door gives no medium item, so a change to that route's scored files fails no test. The route is built unscored and scored once when it is complete.
- **A worker cannot clear a stamp.** An item whose key files include a scored file is not taken by the door. When a change does stale a stamp, the ordinary test job says what to do:

```
scored-stamp · plugin/engine/briefs/plan.md changed after the last score of the medium route
  A score is the maintainer's to start:  node tools/engine-replay-score.js <the replay set> --route medium
  The last stamp of this route met its bar: one run, about 6 points. (Under its bar this line says two runs.)
  The tool writes plugin/engine/scored.json. Commit it to this pull request. No worker can make this test pass.
```

**A score under its bar** looks like this, and has two ways on:

```
medium route: plan, one task a visit    10 of 12     8 of 12      0.52
the bar, fixed on 2026-12-11            9 of 12 in every run kept            not met (run 2)
stamps in the release: the small route 4c1e9a2 · the medium route 9d07b31 (2 runs kept, under its bar)
  The door of this release gives no medium item to the engine. A third run on the same files cannot change that.
  Change the route (a brief, a limit) and score the changed route with two runs, or leave medium items
  with the session lane. This was attempt 1 of 2: if the changed route misses its bar too, medium items
  stay with the session lane in this order. Parts of an order and the rest of this order do not wait for it.
```

Two scored attempts before the first switch-on are the most this order allows, so scoring is bounded also when the bar keeps being missed.

**The switch** is one new line in the repository's settings file, merged by him through a pull request:

```
.claude-tweaks/policy.yml
  engine-takes-small: on      # as today, untouched: it decides small items, for every release
  engine-takes-wider: on      # new: medium items, parts of an order, and the door's new reasons
```

The old line is not changed, renamed or removed. The new line does nothing where the old one is not on. With the new line absent, the engine and the queue do exactly what they do today. The settings file is on both guarded lists in claude-tweaks today, and the check keeps it on both in every repository (walk 4a). So the line cannot arrive unread inside an item's change: the engine stops such a change at Merge, and a session-lane merge of it is held for him.

**What he sees on that pull request, before he merges.** A running engine always comments once on a pull request that adds or removes the line. With no engine running there is no comment, and the pull request is still his alone to merge. It reads the release's stamp, the claims on the repository's issues and, when a count is open, the mark that the one-click answering order owns. It changes nothing:

```
This pull request switches the wider route on in thn-inc/claude-tweaks: medium items, parts of an order,
and the door's new reasons.
The medium route of plugin 6.201.0 met its bar (10 and 9 of 12, 2 runs kept), so medium items go to the engine.
The door over this repository's 51 granted, ready medium items, as they are today:
  the engine's          41 · of those, 28 name a guarded path and will stop at Merge for you
  the session lane's     3 · a scored file 2 · a path no worker may write 1
  name no key files      7 · the engine's, and the plan names their files
The session lane last claimed an item here 3 h ago.
Who pulled this repository's queue in the last 7 days, by the plugin release written on each claim:
  this engine's release, 6.201.0, or later    41 claims
  an older release                             3 claims · the last 5 days ago (2026-12-30, on #5288)
A session on a release older than the engine's still takes medium items, and leaves given-back items with no lane.
Update it before you merge. A claim names no account or machine. When the last older claim is from before
your last update, no older session is left.
The count since your mark of 2026-12-12 is open, at 22 of 30 merged items; it closes at 30 or on 2027-01-09.
Merged now, the medium items and parts the engine builds enter that count.
```

The last two lines appear only while a count is open. From this order on a claim carries the plugin release that wrote it; a claim without one is counted as older. The comparison is always with the engine's own release and never with a fixed one, because the door's verdict depends on the caller's release: every later release that changes a limit or a stamp can put the engine and a session that is not yet updated on different verdicts again. A claim in a public repository names no account and no machine, so finding the session behind an older claim stays his. That is a named risk.

After the merge the engine answers on the same pull request, so the start is a moment he chose and can see:

```
The wider route is on in thn-inc/claude-tweaks from this merge: medium items and parts of an order.
The measure's four weeks have not started. They run from the same merge in thn-inc/dispatch.
Medium items the engine merges here until then count toward the measure's 20.
```

On the second repository's pull request the reply ends "The measure's four weeks run from this merge, 2027-01-12."

**The first day, and the way back.**

- A medium item that a session already claimed stays with that session. The door skips a claimed item, as today.
- A session on a release older than the engine's does not know the new line or the door's new reasons, `edit-left` among them. It still takes medium items, at the session price, until it is updated; a claim prevents a double build, and the report counts medium items by the lane that built them.
- That older session also leaves every small item to the engine, including one the new door does not take or the engine gave back. Such an item would wait with no lane. `engine status` always lists what waits for the session lane's next pull, with the oldest item and the last claim a session wrote here. It names an older release only when that claim came from one:

```
waits for the session lane's next pull · thn-inc/claude-tweaks
  3 items · the oldest: #5302, given back at Plan, 26 h ago
  the session lane last claimed an item here 31 h ago: #5288, from plugin 6.199.0, older than this engine's 6.201.0
  A session on that release leaves these. The engine starts no session: a pull is yours to start, or your routine's.
```

- When the last claim came from the engine's own release or a later one, the block says so, blames no older release, and ends with its last sentence only.

- Switched off (the new line removed), the engine finishes the items it holds and takes no new medium item or part. A given-back comment keeps its item with the session lane whatever the setting says, and such a comment can exist only where the line was once on. Every item without one is treated exactly as today.
- Where the setting is on and no engine is running, the queue says what it left: "left for the engine: 37 items (24 small, 13 medium)". Naming an item (`/claude-tweaks:dispatch #N`) still builds it in a session, on any platform.

## 1. A medium item, start to finish

Item #5120, `size:medium`, ready and granted to build and to merge. `engine status` and the hub's floor show this while it moves:

```
08:02  schedule   the door: the engine's, on the medium route · the plan visit fits (it is sent about 41,000
                  tokens, the body and 6 key files included; a visit holds 120,000 and may be sent 60,000)
08:03  plan       a read worker writes the plan: 4 tasks, each with its files, its done-when lines, its tests,
                  the tasks it builds on, and what it needs that a worker may not do (here: nothing)
08:07  plan       checked by code: every done-when line of the item belongs to a task · every task names its files
                  · every visit is sent about 14,000 tokens before its files. The part all visits of this item
                  share (the conventions, the item, then the plan) comes first, in that order and the same bytes
                  each time, so a later visit can read it from cache while the cache still holds it
                  · task 2 would be sent about 71,000 tokens, more than 60,000 → the planner splits it
                  (split 1 of at most 2, made by a planner visit and checked again) · 5 tasks, of at most 8
08:10  build      task 1 of 5 · a fresh worker · test: passed
08:19  build      task 2 of 5 · test: passed
08:27  build      task 3 of 5 · test: 2 failed → back to build (trip 1 of 2 for this task, 1 of 6 for the item).
                  The fresh worker is sent the failing output and task 3's card, and reads those before any file
                  · test: passed
08:41  build      task 4 of 5 · test: passed
08:52  build      task 5 of 5 · test: passed
08:58  test       the whole change: affected tests passed
09:01  review     sized like any visit: the change is about 20,000 tokens (60,000 characters), 34,000 with what
                  the read is sent, under the 40,000 a review read may be sent → one read of the whole change · 1 note
09:06  build      code makes the note a task of its own, naming 2 files · test: passed (trip 2 of 6 for the item)
09:12  review     the fix is read · no note left
09:15  merge      pull request opened · CI green · granted · merged
09:16  accept     the question is posted
```

A card and a plan have size limits in the process data, so what a later visit is sent does not grow without bound. The engine keeps the plan with the item's other state between visits. Only a planner visit writes or splits a task. A split after a ceiling is a new planner visit, sized like any visit and taken from the item's 2 splits, and code checks the changed plan again before the next build. A review note becomes a task by code, from the note's text and the files it names, and is sized like any task. The plan check also applies the door's path reasons to the files the tasks name: a screen path, a path no worker may write or a scored file among them gives the item back at Plan. That is how an item whose issue names no key files is caught. The plan comes last in the shared part, so a changed plan changes only the end of it. No price in this order assumes a read from cache: the score and the report print the share that a visit read from another visit's cache, and the measure counts what was paid.

On the issue he sees the claim and then one comment, the acceptance question. It is today's comment with new lines (marked `+` here):

```
Built by the engine and already on main: pull request #7044, merged as 3fa91c2
  https://github.com/thn-inc/claude-tweaks/pull/7044/files
+ Medium route · 6 stations, 5 tasks, 2 trips back (tests failed, a finding), no restart · 10 workers
+   · 0.58 points
+ The plan: 1 the filter's parser · 2 the report reads it · 3 the summary line · 4 the journey document's
+   example · 5 the tests for a bad date
What changed: ...
Decided along the way: ...
Review: the whole change in one read · no note left as is. No defect found outside this item.
+ Left for you, which no worker may do: mark the digest entry #1426 as done by this item (an edit on GitHub).
+   No done-when line depends on it. After accept this issue is open, labelled `edit-left`, until you close it.
The reviewer's readings, a model's and not a check: changes no instruction an agent follows · touches nothing sensitive.
Guarded files: none touched.

Your verdict, as the first line of a comment on this issue:
  /answer accept              the item is done
  /answer change <note>       ...
  /answer take-out <note>     ...
```

After the accept the engine replies "Carried out: /answer accept. One edit is left for you; this issue stays open until you close it." The engine's pull request closes the issue at its merge, so at the accept the engine reopens it, whoever gave the accept: it puts its label `edit-left` on the issue and releases its claim. The label is a reason at the door (walk 3a), so neither lane takes the issue again while it waits for him. `engine status` and the report list such issues under "yours to do" (walks 3a and 5). An edit on GitHub that a done-when line depends on never gets this far: the planner names it and the item is given back at Plan (walk 3b).

**A hold on a medium item** is one of today's kinds, with today's two answers. There is no hold for a ceiling and none for spend. It names the task and what is already built, and it adds one line: how to hand the item to a session.

```
Held at Test · claude-tweaks #5120 · the tests still fail after the trips back the route allows
  task 3 of 5, from the plan: "the summary line" · done-when line 4
  2 trips back for this task, of at most 2 · failing: tests/report-summary.test.js › a week with no items
  tasks 1 and 2 are built and their tests pass
  so far: 8 workers · 0.41 points
Checked by code: the engine's Test step, 3 runs for task 3
The rule for this kind of hold: change with a note when you can see what the builder missed; stop when the item is wrong.

Answer as the first line of a comment on this issue:
  /answer change <note>    task 3 is tried again with your note; tasks 1 and 2 are kept.
  /answer stop             remove `ready`: the item returns to Shape. The engine removes its branch;
                           the cards of tasks 1 and 2 stay on this issue.
+ For a session instead: put the label `set-aside` on this issue. The engine takes that as a stop that keeps
+ `ready`: it closes this question, removes its branch and releases its claim. The session lane's queue takes
+ the item at its next pull, from main. Take the label off and the item is the engine's again, from the start.
<!-- engine-question claude-tweaks#5120 q1 test -->
```

The hold keeps every offer today's hold of its kind has, run again included; the block above draws only the two whose text changes. A `set-aside` on a held item is closed by the code that today takes a closed issue as a stop, so the question does not stay open and the count kept by kind reads it as a stop. The engine replies "Carried out: set aside by you. The item keeps `ready`." It posts no given-back comment: the label is the door's reason, and taking it off is the whole way back.

A hold can also carry the builder's own word on a limit the table does not name (walk 3c), as one line: "The builder says, not checked: needs `jq`, which is not on this machine".

What bounds a medium item, and what still stops it for him:

| What happens | Today, on the small route | On the medium route |
|---|---|---|
| The item is too large to plan, or one key file alone passes what a visit may be sent | (no plan) | The door works it out from the sizes of the body and the key files. Not taken, before any spend. |
| The plan visit ends at the ceiling | (no plan) | Not run again. The item is given back at Plan as large. |
| A task is too big for one visit | A try ends at the ceiling; after two, "Held at Build" | Code sees it in the plan and the planner splits the task, at most twice for an item. |
| A build visit ends at the ceiling all the same | One more try on the same input, then "Held at Build" | Not run again on the same input. The planner splits that task; with no split left the item is given back as large. No hold. |
| A build visit ends unfinished for another reason (its turns ran out) | One more try, then "Held at Build" | The same, for the task. |
| The plan needs more than 8 tasks | (no plan) | The item is large. The engine gives it back at Plan (walk 3b), and only the plan was paid for. |
| The tests fail | Two trips back for the item, then "Held at Test" | Two trips back for a task and six for the item, then "Held at Test", as drawn above. |
| A review read would not fit | The item is held as too large to review | The read is sized in tokens like any visit. A change that would not fit one read is cut at file boundaries, and the acceptance comment names the files that were not read. No hold for size. |
| A review note | Back to Build | A task of its own, made by code from the note and the files it names, sized like any task. It counts as a trip. |
| A guarded file, no grant, the acceptance | A question | The same question. Its card and its barriers are the one-click answering order's. |

So an item is bounded by counts that code enforces: at most 8 tasks, 2 tries for a planner visit and for a task, 2 trips back for a task and 6 for the item, 2 splits, one review read for the change, and one read for each fix. Every visit is bounded by its turn limit and by what it may be sent. Nothing is enforced against a number of points, and no answer raises anything. The counts allow far more visits than the 10 of this walk, and an item that uses them is dear; nothing stops it midway. That is a named risk, and it shows afterwards in the measure and in the report's dearest item.

## 2. A part of an order

Order #7000 has five parts. Today the engine refuses each one ("is a part of order #7000"). Now the door has three verdicts for any item: the engine's, the session lane's, or **waits**. A part waits while a part that blocks it is not merged, and neither lane takes an item that waits. When its blocking parts are merged, the part is the engine's or the session lane's like any item, on the small or the medium route by its size. A builder is given the part's body and, up to a limit that is counted in the visit's size, the order's own body. `engine status` says what waits for what, and where the blocking part is:

```
working
  thn-inc/claude-tweaks #7003   build · task 2 of 3      a part of order #7000
waits for a part before it (neither lane takes these)
  thn-inc/claude-tweaks #7004   waits for #7003 · with the engine, at Build since 09:40
  thn-inc/claude-tweaks #7005   waits for #7003 and #7004 · #7004 waits itself
  thn-inc/claude-tweaks #7012   waits for #7010 · with no lane for 2 days: not `ready` since a stop on 2026-12-14
  thn-inc/claude-tweaks #7021   waits for thn-inc/dispatch #655 · with the session lane, claimed 3 h ago
orders the engine closed
  thn-inc/claude-tweaks #6980   5 of 5 parts merged · closed 2026-12-15
```

Six things to know:

- **Merged has one meaning.** A blocking part is merged when a pull request that GitHub lists as closing its issue is merged. The state of the issue does not matter, so a part that is accepted with an edit left, and so still open, no longer blocks. A part he closed by hand as completed no longer blocks either. A blocking part that cannot be read keeps the item waiting.
- **The blocking list is on the waiting part's own issue:** its "Blocked by #N" lines and GitHub's own blocked-by links. He takes a part off the list by editing those. The verdict is worked out again on every pass from the issues as they are, so there is nothing to restart.
- **Each part is accepted on its own,** with today's question. The order adds no question.
- **The engine closes the parent** when every part is merged, by either lane, with one comment: "Every part of this order is merged: #7001 (pull request #7040), ... The engine closes this issue. Reopen it if the order is not finished."
- **A part that changes the engine's own code is read by him, whichever lane builds it.** Those paths are on the project card's guarded list, so the engine stops with "Held at Merge · a granted item changed a guarded file". The same paths are in the repository's setting `merge-sensitive-paths`, which today holds a session-lane merge for him to read. Every path this order guards (the limits table, the bar and the stamps, the baseline, the refused-suites file) goes on both lists, and a test fails when the two lists differ.
- **A part may be built by either lane.** The door asks only whether the blocking parts are merged, not who built them. A part in the other repository is read the same way from that repository, and follows that repository's own setting.

**What the engine will take of an order** is shown before its parts are built, by `engine status --order 7000`:

```
order #7000 · 5 parts · the door's verdict today
  the engine's              #7001 small · #7003 medium · #7004 medium, waits for #7003
  the session lane's        #7002 a scored file in its key files · #7005 a screen path, waits for #7003 and #7004
  will stop at Merge        #7003 and #7004 name a guarded path in their key files: yours to read
```

The verdicts are the door's, worked out from the issues as they are. The view starts no visit and decides nothing.

## 3. The door, an item given back, and the limits table

**3a. The door.** One function gives the verdict for an item: the engine's and on which route, the session lane's with the reason, or waits. The session lane's queue takes exactly the ready, granted items whose verdict is "the session lane's". The rows marked `*` apply only where the new setting line is present.

| The door's reason | Today | After |
|---|---|---|
| Not small `*` | The session lane's | A medium item is the engine's when the medium route of the caller's release met its bar; otherwise the session lane's. A large item is the session lane's, or he cuts it into an order. |
| Too large to plan: the body and the key files, or one key file alone, pass what a visit may be sent `*` | (does not exist) | The session lane's, as large |
| A part of an order `*` | The session lane's | Waits while a blocking part is not merged; then by its size (walk 2) |
| The label `set-aside`, put on by him `*` | Not the engine's; on an item the engine holds, no effect | The session lane's while the label is on. On an item the engine holds, the engine takes it as a stop that keeps `ready` (walk 1). Taking the label off undoes it. |
| A screen path in its key files | The session lane's | The same. The screen route is a later order. |
| A path no worker may write (the sandbox's own protected list; a workflow file GitHub refuses the engine's push for stays a setup wait), or a scored file, in its key files `*` | The engine's, and found during Build: a hold | The session lane's |
| The body or the conventions are too long | The session lane's | The same, at the route's own limit |
| Given back before (3b) | (does not exist) | The session lane's while the engine's comment stands, whatever the setting says |
| Names no key files `*` | The engine's when small, and a path found during Build is a hold | The engine's, by its size, with the plan visit sized from its body alone. The path reasons are applied to the files the plan names, and a hit gives the item back at Plan. A small item's builder names the need on its card (3b). |
| The engine's label `edit-left`: accepted, with an edit left for him `*` | (does not exist) | Waits. Neither lane takes it; he closes the issue. |
| The engine's own issue for a failing base, known by the marker in its body (walk 4b) | (does not exist) | The session lane's, whatever its size. The engine never builds it. This row has no star: it lands with the handling of a failing base. |

Nothing is posted for an item the engine does not take. He sees where items are in one place:

```
not with the engine · thn-inc/claude-tweaks
  the session lane's, by the door's reason   a screen path 14 · a path no worker may write 5 · large 3 · too long 1
                                             · set aside 1          list them: engine status --not-taken
  waits for a part before it                 4 (listed above)
  given back                                 #5302  at Plan · needs the network (to add the package `yaml`) · 0.08 points
  waits for the session lane's next pull     3 · the oldest #5302, 26 h · the last session claim here 31 h ago
yours to do · none of these is a question
  an edit left at Accept                     #5120  mark the digest entry #1426 as done by this item · open 2 days
  an issue for a failing base                none open
```

**The marks on an issue.** Every verdict comes from marks that can be read on GitHub. This is all of them, in the order the door reads them. The first that matches decides, and the two waits are read before any lane's verdict, so an item that waits is taken by neither lane whatever else it carries.

| Order | The mark | Who puts it on | Who takes it off | The door's verdict |
|---|---|---|---|---|
| 1 | A claim | The lane that takes the item | That lane, when it ends or gives back; a claim also runs out, as today | Skipped: a lane holds it |
| 2 | Closed, not `ready`, or no grant | The maintainer, as today | The maintainer | Not in the line |
| 3 | The label `edit-left` | The engine, at an accept with an edit left | Nobody; the maintainer closes the issue | Waits |
| 4 | A blocking line or link to a part that is not merged | Whoever shapes the part | The maintainer, by editing it; or the blocking part merges | Waits |
| 5 | The failing-base marker in the body | The engine, when it files the issue | Nobody; the issue closes | The session lane's |
| 6 | The engine's given-back comment | The engine, when it gives back | The maintainer, by deleting it | The session lane's |
| 7 | The label `set-aside` | The maintainer | The maintainer | The session lane's |
| 8 | The key files and the lengths (a screen path, a path no worker may write, a scored file, too long, too large to plan) | Shape, as today | An edit of the issue | The session lane's |
| 9 | The size label | Shape, as today | An edit of the issue | The engine's, on the small or the medium route; a large item is the session lane's |

Rows 4 and 7 are read as drawn only where the new setting line is on. Row 3 is read whatever the setting says, like row 6: the label can exist only where the line was once on, and without it an accepted issue with an edit left could be taken again after a switch-off. Row 5 lands with the handling of a failing base and has no switch. Row 6 is read whatever the setting says; such a comment can exist only where the line was once on. Nothing else decides a lane: no file on a machine, no memory of the engine's, no hub state.

**3b. Given back.** Some limits show only when the work is planned or done. A plan's task, and a worker's card, carry one line, `Needs:`, from a closed list. The planner is asked first, so on a medium item most needs show at Plan and cost the plan only. Item #5302's planner finds that the change needs a new package:

```
The engine gives this item back at Plan: the work needs something no engine worker may do.
  Needs, in the planner's words and not checked: the network, to add the package `yaml` (task 2)
  Spent 0.08 points. Nothing was built. The engine has released its claim.
  The item keeps `ready` and its grant. The session lane's queue takes it at its next pull, from plugin 6.201.0 on.
  The engine starts no session. A pull is yours to start, or your routine's; `/claude-tweaks:dispatch #5302`
  builds this item at once.
  The engine does not take it again while this comment stands. Deleting the comment helps only before a session
  claims the item, and only if you have edited the issue so that the need is gone. Otherwise the planner gives
  it back again, for the price of another plan.
<!-- engine-given-back claude-tweaks#5302 network -->
```

The same comment, with another first line, is used for the other reason to give back: the item proved large ("a build visit ended at the ceiling and the planner has no split left"). It says what was built and what was spent. An item he sets aside gets no such comment (walk 1).

A small item has no plan, so its builder names the need on its card and the item is given back at Build. The engine removes its branch in the same act, and the session lane starts from main. No card is posted at a give-back. The engine's comment carries the builder's own words on what it needs and what it had built, so nothing the one-click answering order owns is used for an event that order does not know. After a give-back the engine watches nothing: its comment stays on the issue, also when the issue closes. Giving back, the `Needs:` line and the queue's reading of the comment land together, in one release, behind the new setting line.

**3c. The limits table.** It is built from the notes he typed between 4 and 10 December. The table is guarded data of the engine, so a new line is a change he reads at Merge. The first two lines are wording in the brief and land without the switch; the others arrive behind the new setting line.

| The limit | How the engine knows | What happens | What he sees |
|---|---|---|---|
| Bash runs only the test command, alone in its call: no pipe, no second program | Always true | The brief's first lines say it and show the form of the command | Nothing |
| The whole suite is not the worker's to prove, and some tests fail inside a worker's sandbox with or without the change | Always true; the engine's Test step is the judge | The brief says so: show each done-when line by its own tests | Nothing |
| An edit on GitHub (a label, a mark on another issue) | `Needs: github`, with the edit in words and whether a done-when line depends on it | A done-when line depends on it: given back at Plan. Otherwise the item goes on, the edit is listed at Accept, and the issue stays open after the accept until he closes it. | The comment; or one line at Accept and an open issue under "yours to do" |
| A test of the item asks for something the test sandbox refuses | The refusal is in the test's output, for the refusals the table names | Back to Build with the engine's own note: write the test without it. It counts as a trip. A worker may not change the refused-suites file. A builder that cannot write the test without it says `Needs: sandbox`, and the item is given back. | Nothing, or the comment |
| A path no worker may write, or a scored file | The key files, at the door; `Needs: protected` | The session lane's at the door, or given back | `engine status`, or the comment |
| The network, a tool that is not there, a file to delete or rename | `Needs: network`, `tool`, `remove`, `rename` | Given back | The comment |

Every outcome that still costs him or the session lane is counted in the report: items given back, by need and by where, and edits left for him.

Three limits on the table itself:

- **The brief cannot grow with it.** The brief's lines on limits have a fixed size in the process data. The small route is scored again on its 17 items in both forms of the brief, without the `Needs:` lines and with them (under 2 points together), because these lines reach every small item.
- **The engine does not act for a worker.** No line lets the engine delete, rename or write on a worker's word. If the report shows that a need is common, a line that makes the engine act is an ordinary change to guarded data, with its own probe of what the act can reach, and he reads it.
- **A `Needs:` line is the worker's word and is not checked.** A wrong one sends an item to the session lane that the engine could have built, and that item is paid for twice. The measure has two guards on it: at most one in five of the medium items the engine takes is given back or stopped, and at most one in ten of the small items it takes is given back. The report prints both shares and what the given-back items then cost on the session lane, and that cost is part of the all-in guard (walk 5).

A limit the table does not name still ends in today's trips and today's hold. So that it is seen, the list has one open entry, `Needs: other`, with the worker's words. It gives nothing back and changes no route. The hold that follows shows the words as the builder's and not checked, and the report counts these holds and lists the words, so a limit that comes back is seen and can become a line of the table.

## 4. A day main fails in the engine

**4a. Before the merge.** Every pull request gets one more check. It builds on the tool and the workflow that #6946 adds: the engine's command takes over that tool's run in a clone at the engine's own path length, and that workflow is changed in place and its job renamed, so there is one workflow. CI only calls one engine command; the command is the engine's own Test step, run on the whole set of tests that step can choose from. So the sandbox's rules, the choice of tests and the list of suites left out (`tests/sandbox-refused-suites.txt`) are read by the same code in the check and on the engine's machine. In claude-tweaks the command comes from the pull request's own tree. In another repository the job installs the plugin's current release, so no release is named there and nobody has to move one.

```
engine sandbox (macOS) · engine 6.201.0 - failed
  main's last green run of this check used engine 6.201.0, the same release
  11 tests pass in the ordinary test job and fail under the engine's test sandbox:
    tests/bin-lib/run-liveness.test.js › a live pid reads as live        ps: operation not permitted
    ... 10 more
  Merged, this change would stop the engine's Test step in this repository.
  Write the tests without what the sandbox refuses. A suite that cannot be is listed in
  tests/sandbox-refused-suites.txt; that file is guarded, so the maintainer reads the change before it merges.
```

How it is introduced:

1. The pull request that adds the check also fixes, or lists in the refused-suites file, everything that fails under it on main that day, and shows the check green five times in a row on CI's machine, so a test that fails only now and then is found before it can block anyone. He reads that one change.
2. He makes the check required when he merges that pull request. From that merge a change like the one of 10 December does not reach main.
3. Both lanes treat it as any required check: red, no merge. A session that cannot run the sandbox, because it is not on macOS, works from the check's output, which names each failing test and what the sandbox refused.
4. An open pull request has not run the check yet, and a required check that has not run blocks the merge. It runs when the pull request is brought up to date with main, which both lanes do before a merge today.
5. The way back is his: he makes the check not required. The report counts how often the check was red while the base passed on the engine's machine, which is the sign that the check and not the change is wrong.
6. The check also runs on main, after every merge and once a day. In another repository the check changes with every plugin release, so a release can turn it red there with no change in that repository. Each run prints the engine release it used. When that differs from main's last green run, the second line reads "main's last green run of this check used engine 6.200.0: the release changed since, and may be the cause", and the daily run on main shows it with no pull request to blame.
7. The check's command also fails when `tests/sandbox-refused-suites.txt` or the settings file is missing from either of the repository's two guarded lists. So in dispatch as in claude-tweaks, a change to either file is read by him at its merge, whichever lane made it. The refused-suites file is the one the project card's test commands leave suites out by: `tests/sandbox-refused-suites.txt` in claude-tweaks, and `hub/packages/core/test/sandboxRefused.ts` in dispatch, where it is on neither guarded list today and the part that adds the check adds it to both.

**4b. When it happens anyway.** The check's machine is not the engine's machine, so the base can still fail there. Today the engine keeps a verdict that he clears by hand, and every item stops at setup with it. After this order the engine asks about no item and starts no visit in that repository while the base fails, with no exception. An answer that needs no worker and no test is still carried out, an accept or a stop. Nothing else moves, Merge included. It first finds out which of the two changed, by running the last base that passed. Then it files one issue, the same kind in every case. When no base has passed on the machine yet, the engine cannot tell which changed; the issue says so and offers both ways out. The issue is not `ready`, so no lane takes it until he says so, and its first lines say what he can do. It is filed in the shape the queue asks of any record, with the lines drawn below laid out under that shape's headings, or the queue would drop it as unshaped.

**Main changed** (the last base that passed still passes):

```
setup · thn-inc/claude-tweaks: main at a0f99e6 fails 11 tests on this machine
  the last base that passed here, f3c2d10, still passes: main changed
  issue #6990 is filed · add `ready` and the grant, and the session lane builds the fix at its next pull
  the engine starts no visit in this repository · 7 items keep their place, with no question
  it tests main again after every merge, and every hour
```

The issue, filed once for a repository and a set of failing tests:

```
Main fails in the engine: 11 tests under the test sandbox                              size:low · bug

Main changed. What you can do: add `ready` and the grant. The session lane's queue then takes this at its
next pull, whatever its size. The engine does not build it and starts no session: a pull is yours to start,
or your routine's. `/claude-tweaks:dispatch #6990` builds it at once, also in a session on an older release.

Main at a0f99e6 fails 11 tests on the engine's machine that pass in the "engine sandbox" check. The last base
that passed there, f3c2d10, still passes, so the cause is among the 4 pull requests merged between them:
#6930, #6933, #6941, #6944.

Failing, with the first line of each failure:
  tests/bin-lib/run-liveness.test.js › a live pid reads as live        ps: operation not permitted
  ... 10 more

Key files: tests/bin-lib/run-liveness.test.js, tests/bin-lib/ps-tree.test.js
7 items of this repository wait for this. No question was asked.
Done when: these 11 tests pass on the engine's machine at main. A session cannot run that machine: it works
from the failures above. The engine runs these tests on a pull request that closes this issue and comments
the result there, before the merge.
<!-- engine-base-failed claude-tweaks a0f99e6 main -->
```

Making it ready is one act, in place of one hold for every item. The door has a reason for this issue (walk 3a): it is the session lane's, whatever its size, and that line reaches the queue in the same release as the handling itself. A session on an older release leaves the issue, which is why the issue names the command that builds it at once.

The fix is not built blind. When a pull request that closes the issue is opened or updated from a branch of the repository itself, the engine runs the issue's failing tests at that pull request's head, on its own machine and with its own Test step, and comments the result there: "On the engine's machine at 4be0c11: the 11 tests pass", or the failures. It starts no worker for this, and it never runs a pull request from a fork. When the fix merges, the engine tests the new base by itself. If it passes, the other items go on and the engine says so on the issue. If the same tests still fail, the engine reopens the issue with the new output and takes `ready` off, so it is his again, as when it was filed. A later base that fails other tests adds a comment to the open issue. Nobody removes an entry by hand. While a session holds a claim on the issue, the engine only comments on it: it does not close it, reopen it or change a label, so one side at a time decides the issue's state.

**When the setup itself fails at main,** no test can run. That was 10 December. It is the same issue and the same path; its first line says "Main changed: the install step fails", and the failure output is the install step's.

**The machine changed** (the last base that passed now fails the same way). The issue names both ways out:

```
setup · thn-inc/claude-tweaks: main at a0f99e6 fails 11 tests on this machine
  the last base that passed here, f3c2d10, fails the same 11 now: this machine changed, not main
  issue #6991 is filed · differs from the last pass, on 2026-12-14: git 2.47.1 → 2.48.0 · the system 27.2 → 27.3
  the engine starts no visit in this repository until a base passes here · it tries again every hour
```
```
The engine's machine changed: 11 tests fail there at main and at the last base that passed    size:low · bug

The machine changed, not main. What you can do, one of two:
  - Repair the machine (git went from 2.47.1 to 2.48.0, the system from 27.2 to 27.3). The engine tries the
    base again every hour and closes this issue itself when it passes. If a session holds a claim on the
    issue by then, the engine only comments that the base passes, and leaves the rest to that session and you.
  - Make the repository fit the machine as it is now: add `ready` and the grant. The session lane then builds
    a change to these tests or to the refused-suites file, and you read it at its merge.
...
<!-- engine-base-failed claude-tweaks a0f99e6 machine -->
```

In every case the hub shows one board row, with how long the base has failed, and notifies him as it does for an engine question, once the hub runs a release that has the row (see the order of arrival). The engine closes its own issue when a base passes and no lane holds a claim on it. While the engine starts no visit, no item moves to the session lane except the fix; naming an item (`/claude-tweaks:dispatch #N`) still builds it in a session.

## 5. The report

The report gains a block by route and a block for the door. These are the numbers the order is judged by:

```
by route · since the setting was merged in both repositories, 2027-01-12 (medium items from 2027-01-09 counted)
                                        small       medium      of which parts of an order
  merged by the engine                  31          20          6
  merged by the session lane            4           3           0           an older release 2 · given back 5
  median points per merged item         0.025       0.55        0.52
  spend ÷ merged, stopped and given-back items included
                                        0.049       0.71        0.66
  baseline: the session lane, median    1.918       5.2         measured 2026-12-18, 30 records, guarded data
  the bar: at most one fifth            0.384 met   1.04 met
  both lanes' spend ÷ merged by either  0.26        1.30
  taken by the engine, then given back  2 of 34     3 of 24     guard, small items: at most 1 in 10             met
  then given back or stopped                        4 of 24     guard, medium items: at most 1 in 5             met
  questions of you per merged item      0.8         2.1
    at Accept                           0.5         0.9
    at Merge, on a guarded path         0.2         0.6
    Build-side                          0.1         0.6
    edits left for you                  0           0.2
    Build-side and edits left, together             0.8         guard: at most 0.9      met
  waiting for you now, and how long     2 · 3 h     6 · 5 h     the median wait at a question, in the window
  other acts asked of you in the window             a failing-base issue made ready 1 · scores started 2 · stamps committed 2
  visits that ended at a ceiling        0           build 1 of 104 · review 0 of 21 · plan 0 of 24 · a review read cut to fit 1
  dearest item                          0.146       1.31
  read from another visit's cache       -           9% of what visits were sent

scoring, all of it, before the switch-on and since
  the small route on the medium items 3.7 · the medium route, two runs 12.4 · the small route, both briefs 1.8
  · the medium route after a change to its plan brief, one run 6.2                                  24.1 points
all in, for the medium items the engine took
  building 14.2 · scoring 24.1 · the 3 given back, on the session lane, 15.6                       53.9 points
  ÷ the 23 of them merged by either lane           2.34        guard: at most half of 5.2, 2.60     met

the door · same period
  the session lane's, by reason         a screen path 14 · a path no worker may write 5 · large 3 · too long 1
                                        · set aside 1
  given back, by need                   network 2 · tool 1 · sandbox 1 · large 1 · remove or rename 0
    at Plan 2 · at Build 3              spent 0.44 on them · on the session lane the 3 medium ones cost about 16
                                        and the 2 small ones about 3.8
  set aside by you on a hold            0 · counted with the stopped items
  held with a need the table does not name   2 · "jq is not on this machine" 2
  left for you at Accept                an edit on GitHub 4 · 1 issue still open
  sent back with the engine's own note  the sandbox refuses ps 3
  waited for a session pull over a day  2 items · the longest 31 h · the last session claim then: an older release

yours to do, open now                   an edit left at Accept 1 (#5120, 2 days) · an issue for a failing base 0
main failed in the engine               main changed 1 time · issue #6990 · ready after 40 min · fixed by the session
                                        lane in 1 round, 2.1 points · 7 items kept their place 3 h 10 min · 0 questions
                                        · the machine changed 0 times
the "engine sandbox" check              required since it landed, 2026-12-16 · red before a merge on 3 pull requests
                                        · red while the base passed on the engine's machine 0 · red on main after a release 0
```

After the measure's window the report keeps printing scoring beside building; no bar stands on it then. The only brake on scoring after the window is that he starts each score. That is a named risk.

## Who owns what

| Owner | What it owns in this order |
|---|---|
| The engine's code and data (claude-tweaks) | The door, as one function with three verdicts and the inputs named in its rule. The routes as data, with their limits and the share of a visit that may be sent. The plan check and the sizing of every visit. The limits table. Giving an item back, releasing its claim and removing its own branch. Telling a changed main from a changed machine; filing, reopening and closing the issue for a failing base, and only commenting on it while a session holds its claim; running the failing tests on a pull request that closes that issue; starting no visit meanwhile. The label `edit-left`. The command the check runs, which also fails when the refused-suites file or the settings file is missing from a guarded list. The example files for the events both repositories share, kept beside the engine's event shapes. The session lane's baseline, measured once by a part of this order and kept in guarded data with its date and its number of records. The report. Its comments on a pull request that changes the setting, for which it reads the stamp, the claims and the count's mark and changes nothing. Closing an order's parent. |
| A worker | Writing the plan or splitting a task of it (a planner visit only), building one task, reading a change. It names what it needs; it decides nothing about the route and may not change the refused-suites file. |
| CI, in each repository | Calling the engine's command on every pull request, on main after every merge and once a day. It holds no copy of the sandbox's rules or of the choice of tests. |
| The session lane's queue (claude-tweaks) | Calling the door, and taking the ready, granted items whose verdict is "the session lane's", the fix for a failing base among them, when the maintainer or a routine of his starts a pull. Writing its plugin release on each claim. It keeps no rule of its own about size or parts; its own checks of blockers stay as they are. |
| The two guarded lists (each repository) | The project card's guarded list stops the engine at Merge. The setting `merge-sensitive-paths` holds a session-lane merge for him, as it does today. In claude-tweaks both name the same paths, a test fails when they differ, and a change to either is itself guarded. In every repository the check's command fails when the refused-suites file or the settings file is missing from either. |
| The hub (dispatch) | Two things. Its floor gets the plan station and the task of a visit: the floor places an item by a fixed list of stations and skips a visit at a station it does not know, so without this a medium item is missing from the floor while it is planned. Its board shows one row, with a notification, while the base fails on the engine's machine. It tests against the event examples in the plugin release it installs, and adds no way to answer. |
| The one-click answering order | The answer card, drafted notes, the passkey barriers, the stand-ins' replay, the count and its mark, bringing a branch up to date, the worker's card on the issue at a stop. This order changes none of them, and posts no card at a give-back. |
| The replay set | Kept by the maintainer in his own workspace, under version control, outside both repositories. |
| A score run | Started by the maintainer, on his machine. The score tool writes the stamp, which keeps every run on the same scored files, and he commits the stamp file to the pull request that changed them. The medium route gets at most two scored attempts before the first switch-on. |
| The stamps and the bar | Guarded files in claude-tweaks. A stamp is written only by the score tool; the bar changes only in a pull request he reads at its merge. |
| The maintainer | Starting the session lane's pulls, himself or by a routine. Updating the hub before the engine, and his sessions before the setting. The setting, and when it is merged. Making the check required when it lands, and not required as the way back. Making the issue for a failing base ready, or repairing the machine. The label `set-aside`. Closing an issue with an edit left for him. Deleting a given-back comment. Today's answers. |

## The order it arrives in

1. The event for a failing base and its cause, as an example file in claude-tweaks, beside the engine's event shapes.
2. The hub's board row and notification for a failing base. It reads the event of step 1, which nothing sends yet.
3. The failing base: main or the machine, the issue, no visit meanwhile, the failing tests run on the fix's pull request. In the same release the queue's own rule gets one line: an issue that carries the engine's failing-base marker is the session lane's, whatever its size. It has no switch. He updates the hub before the engine. Nothing checks which release a running hub has installed: with an older hub a failing base shows on the issue and in `engine status` only, which is quieter than today. That is a named risk.
4. The "engine sandbox" check, in claude-tweaks and then in dispatch, required from the merge that adds it (walk 4a).
5. The brief's wording on Bash and on the whole suite, with the small route scored again. With step 3 and step 4, these are the only changes to small items that have no switch.
6. The session lane's baseline for a medium item, measured from its run records and written into guarded data.
7. The replay set with its 12 medium items, under version control, and one stamp for each route. The small route is scored on the 12 medium items here, before the medium route is built. If it passes so many that no medium route could beat it by more than the spread, the set cannot tell the routes apart, and it is changed before anything is built on it.
8. A claim carries its release, and the two guarded lists name the same paths, with their test.
9. The door as one function with three verdicts, called by the queue; the line of step 3 moves into it. With the new line absent it gives the queue what its own rule gives after step 3, with one difference: an item the engine refuses for a standing reason (a screen path, a body or conventions too long) is now the session lane's, where today's rule leaves it to an engine that refuses it. Behind the new line, in one release: the new reasons, `set-aside`, the `Needs:` line, giving back, an edit left for him and its label.
10. The other events both repositories share (the plan station, the task of a visit), as example files; the event for an item given back arrives with giving back in step 9. With them comes the hub's floor part that reads them. Without the example files a change to an event breaks the hub's floor for every item.
11. The medium route, behind the new line. Its data lands after the stamp for each route (step 7), so it does not stale the small route's stamp. It is scored against its bar and against the small route's score of step 7, in at most two attempts.
12. Parts of an order, the view of an order's parts, and closing the parent.
13. He updates his sessions and, when the count has closed, merges the setting in a repository. The measure's four weeks start at that merge in the second repository.

Nothing in 1 to 12 changes what a repository with the engine off gets. Nothing in 6 to 12 changes which items a repository with only the old line sees taken, by either lane.
