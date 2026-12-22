---
files:
  - plugin/bin/lib/engine/give-back.js
  - plugin/bin/lib/engine/plan-check.js
  - plugin/bin/lib/engine/given-back-marker.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/judge-try.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/engine/end.js
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/admin-labels.js
  - plugin/bin/lib/dispatch/door-github.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/engine/pull-wait.js
  - plugin/bin/lib/engine/shapes.js
  - tests/bin-lib/engine/give-back.test.js
---

# Read an Item the Engine Gave Back

**Persona:** the maintainer of a repository where the engine runs with both `engine-takes-small` and `engine-takes-wider` on. They find that the engine has handed one of their granted items back instead of building it.
**Goal:** understand why the engine gave the item back and what it spent, see which lane holds the item now, and decide whether to let a session build it or to edit the issue so the engine can take it again.
**Entry point:** a `ready` issue with an `auto:build` grant on which the engine has just posted its given-back comment. This happens at Plan, at Build on a builder's `Needs:` line, or at Build when a medium item proves large (a task visit at the ceiling or too large to send with no split left, a split visit's own end, a split that leaves more tasks than the route allows, or a plan that would change around the tasks already built).
**Success state:** the maintainer knows the need (or "proved large"), the station and the points spent. They see the item listed as given back in `engine status`, and they either start a session-lane pull (`/claude-tweaks:dispatch #N`) or delete the comment after editing the need away. Either way the next lane starts the item fresh from main.

## Steps

### 1. Read the given-back comment
- **URL:** the issue's comments on GitHub (the engine's own comment, whose last line is `<!-- engine-given-back {repository name}#{n} {need} -->`)
- **Action:** open the issue and read the engine's newest comment.
- **Should feel:** told plainly and once. There is no question to answer, no card and no buttons. It reads as one report of what happened and what it cost.
- **Should understand:**
  - The first line names the station: `at Plan`, `at Build`, or the proved-large line. The second line gives the need in the worker's own words, marked "not checked".
  - At Plan the engine's own plan check decides before any build visit starts (#7022). A large plan, at Plan or at Build, reads `The engine gives this item back: {cause}.`, the cause being one of "the plan needs more than 10 tasks", "the plan visit ended at the ceiling", "the plan visit is too large to start", "a task does not fit a visit and the planner has no split left", "the split visit ended at the ceiling" or "the split visit is too large to start"; at Build it may also be "a build visit ended at the ceiling and the planner has no split left" (a task's build visit at the context ceiling) or "the plan would change around the tasks already built" (a plan check that would replan or renumber around built tasks). A split's own give-backs (its visit at the ceiling or too large to start, or no split left) go at Build, naming the same cause, not at Plan, when the split began at Build while tasks were built, as does a plan check that would replan or split a task the split did not make then (`follow-a-medium-item-task-by-task-7023.md` step 3). A file the door refuses reads as need `protected`, with the words `{file}: {the door's reason}`. A need the planner named reads as the need, with `(task N)` after its words.
  - `Spent {points} points.` is the engine's whole spend on the item: every worker block since its newest `planned` event, earlier Build visits and any Test and Review after a trip back included, weighed with `weights.json` (0 without it). At Plan the line also says `Nothing was built.`; at Build it says what the builder did, in its own `Did:` and `Changed:` words. A medium item given back as large at Build (#7023, any of the Build causes above) names the tasks built instead, `Built, in the builder's words and not checked: task 1 ("{title}"); task 2 ("{title}")`, or `Nothing was built.` when none was.
  - The engine has already released its claim, closed the pull request and deleted its branch. The issue keeps `ready` and its grant.
  - The comment names the plugin release from which the session lane's queue reads it, and the `/claude-tweaks:dispatch #N` line that builds it at once.
  - The worker's words never carry a secret, a mention that notifies anyone, or a second marker. They are scrubbed, redacted, neutralized and cut at 200 characters.
- **Red flags:**
  - Two given-back comments for one give-back (a kill and a rerun posted twice).
  - A question or card posted with it.
  - `ready` or `auto:build` removed from the issue.
  - The engine's branch still on GitHub.
  - A plan given back as large at Plan whose comment gives the Build reason ("a build visit ended at the ceiling").
  - A plan check that posts a question or puts a hold on the item. The only hold it may leave is `no-valid-card`, after the planner's tries run out.

### 2. See the item in `engine status`
- **URL:** the terminal, `engine status`, in the "not with the engine · {repo}" block
- **Action:** run `engine status` on the engine's machine.
- **Should feel:** accounted for. The item is not lost between lanes: it shows in the count line as `given back 1` and on its own line underneath.
- **Should understand:**
  - The line reads `  given back                                 #5302  at Plan · needs the network (to add the package 'yaml') · 0.08 points`. A proved-large item reads `#N  at Build · proved large · {points} points`. A plan given back as large reads `#N  at Plan · large · {points} points`, and the run's own line for it reads `given back at Plan: large`.
  - Each line comes from the comment itself, since the item's folder on the engine's machine is gone. A comment edited out of shape still shows, with `given back (its comment no longer reads as written)`.
  - The engine reads nothing more of this item after the give-back's last step. It does not watch the issue.
  - The item also counts in the `waits for the session lane's next pull` block below, dated from the given-back comment; as the oldest it reads `the oldest: #5302, given back at Plan, {age} ago`, and the block names the last session claim's release against the engine's.
- **Red flags:**
  - The item listed as the engine's, or missing from the block.
  - A plan given back as large, with nothing built, listed `at Build · proved large` or `given back at Build`.
  - A line naming a person's quoted marker (a comment with the marker by another login counts for nothing).

### 3. Let the session lane take it, or hand it back to the engine
- **URL:** the issue on GitHub, or a session running `/claude-tweaks:dispatch #N`
- **Action:** either start a session-lane pull with `/claude-tweaks:dispatch #N`, or edit the issue so the need is gone and then delete the given-back comment.
- **Should feel:** the maintainer's choice, cheap either way. The comment is the only switch, and it is visible on the issue.
- **Should understand:**
  - While the comment stands, the door gives the item to the session lane with reason `given-back`, whatever the setting line says. The door reads the comment only when a claim, the issue's state, a blocker or a failing base has not already decided.
  - A blocker still waits first (mark 4 before mark 6), and given-back wins over `set-aside` (mark 6 before mark 7).
  - Deleting the comment helps only before a session claims the item, and only if the need is really gone. Otherwise the planner gives the item back again, at the price of another plan. After a give-back at Build, the comment says a builder gives it back again instead: at the price of another plan and build, or, for a small item, which has no plan, of another build.
  - When the engine takes the item again, it starts from main with a new checkpoint. Nothing of the given-back visit is kept.
  - A session's queue pull reads the same comment through its own door (#7116). The session cannot know the engine's login, so it believes a marker comment whose author has write access: a person whose repository permission is write, maintain or admin, or a GitHub App that posted as itself with contents: write, as the engine does on the hub path. With `engine-takes-small: on`, a given-back small item therefore gets no `engine-small` exclusion and the session lane takes it. A marker comment by anyone else is ignored. One whose author's permission cannot be read leaves the item unread for that pull, so it waits and the pull prints the unread Warning.
- **Red flags:**
  - The engine taking the item while the comment stands.
  - A session lane on an older release leaving a given-back item to the engine with no lane taking it (the mixed-release case the comment's release line warns about).
  - On a current release, the session queue's pull counting a given-back small item in `left for the engine`.

## Origin
- Updated during the build of #7222 (run `2026-12-22T070505-spec-7222`): step 1's Build large form names its cause on the first line, as the Plan form does, and a plan is given back as large past 10 tasks.
- Updated during the build of #7116 (run `2026-12-15T054004-spec-7116`): step 3 says how a session's queue pull believes the given-back comment (an author with write access), and adds a red flag. `files:` adds `plugin/bin/lib/engine/admin-labels.js` and `plugin/bin/lib/dispatch/door-github.js`.
- Updated at wrap-up of #7023 (run `2026-12-14T100426-spec-7023`): step 1 names the medium route's give-back as large at Build (the built tasks named by title) and the Build-time split's give-backs at Build.
- Updated during the build of #7022 (run `2026-12-14T082322-spec-7022`): step 1 gives the Plan give-backs the plan check makes (large causes, a refused path as need `protected`, a need with its task), and two red flags; step 2 gives the run line `given back at Plan: large`. `files:` adds `plugin/bin/lib/engine/plan-check.js`.
- Updated during the build of #7028 (run `2026-12-13T183439-spec-7028`): step 2 says the item counts in the `waits for the session lane's next pull` block. `files:` adds `plugin/bin/lib/engine/pull-wait.js`.
- Created during build of #7017 (factory v7 slice 4, the give-back act)
- Steps 1-3 built in this session
- Related specs: #6997 (the order), #7012 (Door as one function), #7020 (Event examples for the medium route), #7018 (giving back at Build on a builder's `Needs:` line, and the report's count of given-back items by need and by where)
