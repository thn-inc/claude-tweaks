---
files:
  - plugin/bin/lib/engine/settings.js
  - plugin/bin/lib/engine/branches-rule.js
  - plugin/bin/lib/engine/step-start.js
  - plugin/bin/lib/engine/workspace.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/holds.js
  - plugin/bin/lib/engine/report.js
---

# Keep the Engine's Branches Up to Date With Main

**Persona:** the maintainer of a repository the engine works in, whose items sit long enough between visits that main moves under them. A sibling item merges, and a held item's branch is now behind. They want the engine to merge main in before the next worker starts, not to find a stale branch at Test or at merge.
**Goal:** switch "Branches up to date" on, then see, on the questions and in the report, whether branches were behind, brought up to date, or left with a conflict.
**Entry point:** the repository's Engine settings issue (label `engine-settings`, journey `change-an-engine-setting-with-a-set-line-6811`).
**Success state:** the setting reads on under rule 1. Before every Build visit of an item with a pushed branch, and before every Test run, the engine reads the branch against main and, when it is behind and does not conflict, merges main in and pushes. A conflict shows on the item's next question. `engine report` counts the visits that started behind main.

## Steps

### 1. Switch it on
- **URL:** the Engine settings issue
- **Action:** comment `/set branches-up-to-date on rule 1`. Switch it off again with `/set branches-up-to-date off`.
- **Should feel:** like handing over a stand-in's rule. The body prints `Rule 1 of "Branches up to date": before a worker's visit, the engine brings the item's branch up to date with main when it is behind and does not conflict. …`, and the line hands over exactly that rule.
- **Should understand:**
  - The default is off. The defaults line ends `branches-up-to-date off`.
  - It is not a stand-in. It answers no question and writes no `decided` event; its act is the visit event that carries `brought-up-to-date`.
  - A rule number this engine does not run leaves it off. The issue gets one notice: `"Branches up to date" is off in {repo}: you handed over rule {n}; this engine runs rule 1.`, ending in the line that switches it on.
  - A settings issue that cannot be read counts as off, and the loop prints a line saying so.
- **Red flags:**
  - The setting acting under a rule number other than 1.
  - A `decided` event for the setting.

### 2. Let the engine read and update before each visit
- **URL:** the item's `started` event at `build · implement` and a passing Test run's `finished` event at `test · affected` (`events.jsonl`, `docs/engine-files.md`)
- **Action:** nothing to do. Before a Build visit of an item whose branch is pushed, and before each Test run, the engine fetches main once and asks whether the branch holds it. With the setting on and the branch behind, it merges main in and pushes.
- **Should feel:** invisible. The visit goes on whatever the read finds. The setting never holds an item, sends it back or waits.
- **Should understand:**
  - The read runs whether the setting is on or off. The event's `branchState` is one of `current`, `behind` (setting off), `brought-up-to-date`, `conflict` (with `conflictFiles`), `update-failed` (with `cause`: `moved`, `push-refused`, `pull-request-open`, `error`) or `unread` (with `cause`: `fetch-failed`, `error`).
  - An item with an open pull request is not updated: `update-failed` with `cause: 'pull-request-open'`.
  - A second try in the same visit, or a launch repeated after a restart, repeats the visit's first reading. It does not read again or count again.
  - A stop asked at the visit's start comes before any fetch, merge or push.
- **Red flags:**
  - A Build visit or Test run held, stopped or sent back by the read.
  - A conflicting branch with half a merge left in its tree.

### 3. Read what a question says about the branch
- **URL:** the item's next question (a hold, a take-out's ask again, or the acceptance question)
- **Action:** read the found lines under the question.
- **Should feel:** factual, and at the point of decision. A conflict is named before you answer, not discovered at merge.
- **Should understand:**
  - Two lines, exactly: `its branch conflicts with main in {n} files` (`1 file` for one) comes first, then `its branch was brought up to date with main before this visit`.
  - The lines cover the visits since the item's last question. Each question's `held` event carries `behindVisits`, the count of those visits that started behind main, and the count starts again at 0.
- **Red flags:**
  - A conflict line on a question after the conflict was resolved in a later visit.
  - The lines missing from the acceptance question of an item whose last visit was brought up to date.

### 4. Read the report's branch figures
- **URL:** `node plugin/bin/engine.js report`, the two lines after the guards block, before `answered for you · last 7 days`
- **Action:** read `visits that started behind main: {b} of {v}` and, when any visit was updated, conflicted or failed, `brought up to date before {u} visits · left as it was, a conflict: {c} · not updated: {f}`.
- **Should feel:** a check on whether the setting earns its keep. Many behind visits with the setting off is a reason to switch it on.
- **Should understand:**
  - The visits are the period's events that carry `branchState`. An event written by an older engine carries none and counts in neither number.
  - "Started behind" counts every state but `current` and `unread`.
  - The engine keeps no running total. Each fact sits on its own event, so the hub can add up any window.
- **Red flags:**
  - An `unread` visit counted as behind.
  - The second line printed when all three of its counts are 0.

## Origin
- Created during the build of #6957 (run `2026-12-11T081511-spec-6957`): the `branches-up-to-date` setting, the read and act before Build and Test visits, `branchState` and `behindVisits` on events, the two found lines, and the report's two lines.
