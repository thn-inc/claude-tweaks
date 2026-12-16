---
files:
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/visit-size.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/release.js
  - plugin/bin/lib/engine/sandbox.js
  - plugin/bin/lib/engine/shapes.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/dispatch/engine-small.js
  - tests/bin-lib/engine/door.test.js
  - tests/bin-lib/engine/status.test.js
---

# See Why the Engine Left an Item to a Session

**Persona:** the operator of a repository that switched `engine-takes-wider: on` beside `engine-takes-small: on`, who reads `engine status` to learn which items the engine builds and which it leaves to the session lane, and why.
**Goal:** know, for each ready item the engine did not take, the one reason, and know which of those the operator can change.
**Entry point:** `node plugin/bin/engine.js status` (or `status --not-taken`) in a repository with the wider setting line merged and a mix of small, medium and large ready items.
**Success state:** every item left to a session is counted under one reason in the "not with the engine" block, the list names each item, and a medium item the engine takes has been taken only because the medium route's score met its bar.

## Steps

### 1. Read the count of reasons
- **URL:** the output of `engine status`, the "not with the engine" block of the repository
- **Action:** read the first line, "the session lane's, by the door's reason".
- **Should feel:** a sorted answer, not a pile. Each count has a plain-words label and the line says how to list the items.
- **Should understand:**
  - With the line on, the labels now include `a screen path`, `a path no worker may write`, `a scored file`, `large`, `too long` and `set aside`, for example: `a screen path 14 · a path no worker may write 5 · large 3 · too long 1 · set aside 1`.
  - `large` covers a `size:high` label and an item whose plan visit, or build task visit, is too large for a visit even with each large key file sent as its outline (#7198); the status line does not split them, the refusal text says which fired.
  - A `size:medium` item is counted as `not small` until the medium route has a score that met its bar in the engine's own release; after that it is the engine's.
  - An item that names no key files is the engine's, sized by its body alone.
- **Red flags:**
  - A reason with no label, or a count that does not match the list.
  - A medium item the engine took with no medium score in the release.

### 2. List the items and read each one's reason
- **URL:** `engine status --not-taken`
- **Action:** run it and find one item per reason.
- **Should feel:** traceable. One row per item, the reason in words, the number that opens the issue.
- **Should understand:**
  - The door reads the marks in one order and the first that matches decides: a claim, closed or not granted, `edit-left`, a blocker not yet merged, the failing-base marker, a given-back comment, `set-aside`, the parent of an order (`a part of an order`), then the key files and lengths (a screen path, a path no worker may write, a scored file, too long, too large for a plan or build task visit even with each large key file sent as its outline), then the size label.
  - A path no worker may write is one the engine's sandbox never lets a worker write (a `.claude/skills` or `.git` path at any depth); a scored file is one under the engine's scored files (the process data, the briefs, the worker conventions), whose change needs a score only the maintainer starts.
  - `set aside` is the maintainer's own label; an item with both `set-aside` and a screen path reads `set aside`.
  - Without `engine-takes-wider` the reasons are today's, and the new ones do not appear.
- **Red flags:**
  - An item with two matching reasons showing the later one.
  - A listed item the engine then builds.

### 3. Read a refusal on one item
- **URL:** `engine once #N`, or the `refused` event in `events.jsonl`
- **Action:** name an item the door left to a session and read the one `refused` event.
- **Should feel:** answered once, in words the operator can act on.
- **Should understand:**
  - The reason is one of `large`, `no-write-path`, `scored-file` or an earlier one. The refusal line names the path, or which visit is over (the plan visit or the build task visit), its size with every key file at its outline bound (the plan visit's also with its done-when lines), and what a visit may be sent (#7198); of the `refused` events only a `large` one carries that text, the others carry the reason alone.
  - A refusal at admit claims nothing.
  - A large item, or one naming a path no worker may write, goes to a session; to give it to the engine, the operator shortens the body or the conventions it falls under, splits the item, or changes the label; a large key file alone no longer makes an item large, since the visit sends it as an outline (#7198).
- **Red flags:**
  - A refusal that claimed the item.
  - A `large` refusal whose text does not say which cause fired.
  - A medium item refused `large` whose visit would fit with its large key files sent as outlines.

## Origin

- Created during the build of #7015 (run `2026-12-13T170928-spec-7015`): the door's reasons behind `engine-takes-wider`: medium items on the medium route once scored, `large`, `no-write-path`, `scored-file`, the `set-aside` stop, and the status words.
- Updated at wrap-up of #7015 (run `2026-12-13T170928-spec-7015`): step 2's reading order names the parent of an order between `set-aside` and the key files; step 3 says only a `large` `refused` event carries the refusal's text.
- Updated during the build of #7195 (run `2026-12-15T191731-spec-7195`): a key file too large to send is listed by path and size, so `large` means a plan or build task visit is over with every key file listed; the refusal names that visit, and the remedy is no longer narrowing the key files.
- Updated during the build of #7198: a key file over the whole-text limit is sent as its size and an outline instead of a list line, so `large` means a plan or build task visit is over with every large key file at its outline bound; the refusal line says so.
