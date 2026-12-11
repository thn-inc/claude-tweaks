---
files:
  - plugin/bin/lib/engine/settings.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/issues.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/check.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/dispatch/queue-pull.js
  - tests/bin-lib/engine/settings.test.js
---

# Change an Engine Setting With a `/set` Line

**Persona:** the maintainer, an admin of a repository the engine works in, who wants to switch a stand-in on or off, change its daily limit, or turn on "Take priority first" without editing a file or opening a pull request.
**Goal:** type one line on the repository's Engine settings issue and know whether the engine took it.
**Entry point:** the open issue titled "Engine settings" with the label `engine-settings`, which the running loop (`engine run`) opens in each repository it may take.
**Success state:** the newest line the maintainer typed for a setting is the value every engine reads for that setting. A line the engine did not take has one reply that says why. Each line it took appears in `events.jsonl` as a `decided` event with `decision: 'set'`.

## Steps

### 1. Find the issue
- **URL:** the repository's issues, label `engine-settings`
- **Action:** open the Engine settings issue. With none open, the loop creates the label and files the issue on its next cycle.
- **Should feel:** self-explanatory. The body lists the lines the engine takes for each setting, with their defaults, and says how a line counts.
- **Should understand:**
  - Each rule a stand-in runs is printed as a paragraph, for example `Rule 1 of "Clean accepts": it accepts when review left no note, …` or `Rule 1 of the deputy: where Test or CI failed three times or no CI run started it answers "run again"; …`; `/set clean-accepts on rule 1` and `/set deputy on rule 1` hand over exactly that rule (journeys `let-the-stand-in-accept-a-clean-item-6813` and `let-the-deputy-steer-a-held-item-6815`). `/set deputy drafts rule 1` hands over the same rule as a preview: the engine writes its answer into the question and he sends it (journey `preview-the-deputy-with-drafts-6956`).
  - Defaults: clean-accepts off, its limit 20 a day, the deputy off, its points 0.10 a day, "Take priority first" off, `count-mark` none, "Branches up to date" off.
  - The body ends in a marker `<!-- engine-settings {version} -->`. A newer engine rewrites the body. An older engine leaves it alone.
  - When two open issues carry the label, the one with the lower number counts. The loop prints a line naming both numbers.
  - A closed settings issue counts for nothing: the next cycle files a new one, and every setting is back at its default.
- **Red flags:**
  - Two engines of different versions rewriting the body in turn.
  - The issue showing up as an item: in the loop's queue, in `engine check`'s rows, in a `refused` event, in `/dispatch`'s queue, or in `/specify`'s drain.

### 2. Type a line
- **URL:** a new comment on the issue
- **Action:** post a comment whose first line is, for example, `/set deputy points 0.25`, `/set deputy on rule 1`, `/set deputy drafts rule 1` or `/set clean-accepts on rule 1`.
- **Should feel:** immediate and plain. One line, one setting, read the next time an engine asks for a value.
- **Should understand:**
  - Only the first line counts. A comment whose first line does not start with `/set` is not a setting.
  - The newest line for a setting wins. A line for one setting leaves the others as they were.
  - `/set deputy points {x}` takes 0 to 10 with up to three decimals: the points the deputy may start calls (drafts and answers) for in a day, for each engine machine.
  - Only an admin's line counts. A line from someone else or from a bot changes nothing, either way.
  - `/set count-mark here` marks the moment from which the engine counts your questions per merged item; the mark's time is the comment's own time, carried as `markedAt` beside `value` `here` (journey `count-your-questions-from-a-mark-6953`).
  - `/set priority-first on` changes the order the loop takes a repository's items in: `priority:high` before medium (and no priority) before `priority:low`, then today's order. `off` puts today's order back. The next `line` event in `events.jsonl` says `orderBy: priority` (or `grant`), and `engine report` names the day; see `set-an-item-aside-and-take-priority-first-6816.md`.
- **Red flags:**
  - A setting taken from a non-admin's or a bot's line.
  - `/set priority-first on` taken but the next `line` event still saying `orderBy: grant`.
  - A line for one setting changing another.

### 3. Read the reply to a line that was not taken
- **URL:** the engine's reply under the comment
- **Action:** read it.
- **Should feel:** answered once, never nagged. Each untaken line gets exactly one reply, ending in a marker that names the comment.
- **Should understand:**
  - A line that cannot be read: the reply says why and lists every line the engine takes.
  - A line from someone who is not an admin: the reply says only an admin can change a setting.
  - An admin's edited line: if it was the line in force, the setting is back to its default until a new comment sets it. If a newer line already replaced it, the reply says the edited line no longer counts and the newer line stays in force.
  - An engine older than the one that wrote the body does not reply to a line it cannot read, because that line may be one a newer engine takes.
- **Red flags:**
  - Two replies to one line from one machine.
  - A reply saying a stand-in is off while a newer line keeps it on.

### 4. See the lines the engine took
- **URL:** `events.jsonl` (or the hub's Stand-ins page once it reads these events)
- **Action:** look for the `decided` event with `decision: 'set'`, `by: 'maintainer'`, and the `setting`, `value`, `settingsIssue` and `settingsComment` fields.
- **Should feel:** traceable. One event per change in force, written once even if the engine was stopped halfway.
- **Should understand:**
  - The value is written in the line's own words: `on rule 1`, `drafts rule 1`, `off`, `20`, `0.10`.
  - A void (an admin's in-force line edited) is published once, with the default's words.
  - Defaults are not published. A setting with no `decided` set event reads its default.
  - Every engine decides from the comments each time. The event only shows the maintainer what was taken.
- **Red flags:**
  - The same event written twice after a restart.
  - A change back to an earlier line that is never published.

## Origin

- Created during the build of #6811 (run `2026-12-07T160942-spec-6811`).
- Updated during the build of #6813 (run `2026-12-08T064704-spec-6813`): step 1 says each rule a stand-in runs is printed as `Rule {n} of {stand-in}: …`.
- Updated during the build of #6816 (run `2026-12-08T064654-spec-6816`): step 2 says `priority-first` now changes the order the loop takes items in, and where to see it. `files:` adds `plugin/bin/lib/engine/report.js`.
- Updated during the build of #6815 (run `2026-12-08T154436-spec-6815`): step 1 shows the deputy's rule paragraph, step 2 the `/set deputy` lines.
- Updated during the build of #6956 (run `2026-12-11T081140-spec-6956`): the settings issue lists nine lines; step 1 and step 2 add `/set deputy drafts rule 1`, step 4 its value `drafts rule 1` (see `preview-the-deputy-with-drafts-6956`).
- Updated during the build of #6953 (run `2026-12-11T081515-spec-6953`): step 1 lists the six settings with `count-mark` none (ten lines once merged with #6956's drafts line), step 2 the `/set count-mark here` line; a mark's set event also carries `markedAt`.
