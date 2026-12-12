---
files:
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/admin-labels.js
  - plugin/bin/lib/engine/settings.js
  - plugin/bin/lib/engine/shapes.js
  - plugin/bin/lib/engine/report.js
  - tests/bin-lib/engine/loop.test.js
---

# Set an Item Aside and Take Priority First

**Persona:** the maintainer of a repository the engine works in, an admin there, who wants the engine to leave one small item alone for now and to take the high-priority small items before the rest.
**Goal:** hold one item back from the engine with a label, have the engine take high-priority items first with one typed line, and see both in what the engine publishes.
**Entry point:** an open `size:low`, `ready` issue the maintainer has granted (`auto:build`), in a repository whose card says `engine: on`, with `engine run` going.
**Success state:** the set-aside item is not taken while the label stands, and takes its place in the line when it is put back. With priority first on, the `high` items come first in the next `line` event (`orderBy: priority`), and `engine report` names the day the order changed.

## Steps

### 1. Put `set-aside` on an issue
- **URL:** the issue's labels on GitHub
- **Action:** as an admin, add the label `set-aside` to a granted issue the engine has not taken yet.
- **Should feel:** a plain hold. One label, no comment needed, and the engine's word for it is the maintainer's own: set aside.
- **Should understand:**
  - Only the last change an admin made to the label counts. A non-admin putting it on changes nothing; a non-admin taking it off does not put the item back.
  - The label acts only before the engine takes the item. Once the engine holds the item, it has no effect until the item returns to the line.
  - Set aside is the maintainer's choice. "Held at {Station}" stays the engine's own word for its own questions.
- **Red flags:**
  - An item set aside by a non-admin's label.
  - An item the engine already works stopping because the label was added.

### 2. See the engine skip it
- **URL:** `events.jsonl`, the `line` event for the repository (and the refusal line of `engine once #N`)
- **Action:** wait one cycle and read the newest `line` event; or hand the item over with `engine once #N`.
- **Should feel:** accounted for. The item is neither lost nor taken; it is listed apart.
- **Should understand:**
  - The loop lists the repository's open `ready` issues. The set-aside item is in the event's `setAside` list and in neither `line` nor `waiting`. A `taken` field appears on the entry only when the engine already holds a checkpoint for the item.
  - `engine once #N` on an item with no checkpoint ends refused with reason `set-aside`: one `refused` event, nothing claimed.
  - An item the engine took before the label came goes on to its next step with no refusal.
  - When the label author's permission cannot be read, `admit` fails with a GitHub error and nothing is claimed, as for a failed label read.
  - A new `line` event is written only when what it lists changes (an item joins, leaves or moves in a list, or a count changes), once per change, not every 30 seconds.
- **Red flags:**
  - A set-aside item handed out by the picker.
  - A `line` event written every cycle on an unchanged backlog.
  - A refusal that claimed the item.

### 3. Put it back
- **URL:** the issue's labels on GitHub
- **Action:** as an admin, remove `set-aside`.
- **Should feel:** reversible. The item rejoins the line in its own place; no new grant is needed.
- **Should understand:** the next `line` event lists the item in `line` again, and the engine takes it in the order in force. If a non-admin removed the label, GitHub no longer shows it but the item stays set aside, and its `setAside` entry carries the removal in `notCounted`.
- **Red flags:** the item still in `setAside` after an admin took the label off; the item losing its grant when put back.

### 4. Post `/set priority-first on`
- **URL:** a new comment on the repository's Engine settings issue (label `engine-settings`)
- **Action:** post `/set priority-first on` as the first line. Give some of the granted items `priority:high` or `priority:low`.
- **Should feel:** one line for one repository's order. It arrives off; `/set priority-first off` puts today's order back.
- **Should understand:**
  - On, a repository's line is `priority:high` before medium before `priority:low` (no priority counts as medium), then today's order: granted to merge first, then the oldest grant.
  - A priority label counts only as an admin's last change; when more than one counts, the highest wins.
  - The setting is per repository. Another repository's items keep today's order; the loop still takes one item at a time per repository.
  - The line is read the usual way; see `change-an-engine-setting-with-a-set-line-6811.md`.
- **Red flags:**
  - A `priority:high` item only a non-admin labelled moving ahead.
  - Another repository's order changing.

### 5. See the order change
- **URL:** the next `line` event in `events.jsonl`, and `node plugin/bin/engine.js report`
- **Action:** read the newest `line` event, then run `engine report`.
- **Should feel:** confirmed in two places. The event says `orderBy: priority` and lists `line` in the new order; the report says when it changed.
- **Should understand:**
  - With the switch off, the event carries `wouldBe` and `moved`: the order the repository would have with priority first, and how many places differ. That tells the maintainer what switching on would change before doing it.
  - `larger` counts the ready medium and large items, which the engine does not take; `unread` lists a small item whose label history could not be read this pass.
  - `engine report` prints one line per change of a repository's order: `{owner/repo}: the line takes priority first since {date}`, and after `off`, `{owner/repo}: the line takes the oldest grant first again since {date}`.
- **Red flags:**
  - An order change with no new `line` event.
  - A report line for a repository whose order did not change.
  - More than one report line for one change.

## Origin
- Created during the build of #6816 (run `2026-12-08T064654-spec-6816`): the `set-aside` label, the `/set priority-first` order switch, the `line` event, and `engine report`'s order lines.
