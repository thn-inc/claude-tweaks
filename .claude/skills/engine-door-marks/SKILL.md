---
name: engine-door-marks
description: Use when adding, moving or removing a mark or a reason in the engine door (`plugin/bin/lib/engine/door.js` `MARKS`, `REASONS`, `REASON_WORDS`), adding a fact the door reads in `gatherDoor`, or bringing a door branch up to date with a main where a sibling part added its own mark. Covers every site a mark or reason lands in, the tests that pin each one, the reader's early-stop stages, and why a fact the door cannot read must never read as the harmless value. Keywords - door, MARKS, CARRY, ONLY, factsWith, REASONS, REASON_WORDS, REFUSED_REASONS, Refused reasons, gatherDoor, beforeComments, early, card stage, setting line, engine-takes-wider, line on, line off, pathReason, routeOf, catch-up merge, add-only.
---

# Engine door marks

## Overview

The door (#7012) gives each item one verdict: the engine builds it, the session lane builds it with a reason, or it waits. `MARKS` in `plugin/bin/lib/engine/door.js` is the one statement of the reading order: the first mark that matches decides, and `walk` reads only the marks of the facts' setting line. Records keep adding marks and reasons (#7026 part-not-merged, #7017 given-back, #7019 edit-left, #7015 large, no-write-path and scored-file), and one mark lands in several files whose tests each pin a copy. #7015's two catch-up merges each had to redo all of them by hand for a sibling's mark.

## Key Patterns

### Adding a mark: every site in one change

1. **The `MARKS` entry, at its storyboard position.** `{ name, line?, card, comments?, read(facts, release, ctx) }`. `line: 'on' | 'off'` reads it only behind or without the `engine-takes-wider` setting line (absent: both). `card: true` needs the project card and convention documents; `comments: true` needs the issue's comments. Insert it in place; never reorder the marks around it (the header calls the order a contract).
2. **`tests/bin-lib/engine/door.test.js`'s `CARRY` row**, in the same position: `Object.keys(CARRY)` must equal the mark names in order. A mark whose verdict differs by line takes `{ off: [...], on: [...] }`. A mark that only one route reads behind the line (`too-long` small, `too-large` and `size` medium) also gets an `ONLY` entry, and `factsWith` must know how to put the mark on.
3. **Both literal lists of the "mark 8 order" test** (the line-on and the line-off walk), which spell the reading order out by name.
4. **A new reason** goes in `REASONS` and `REASON_WORDS` in door.js (`door.test.js` fails unless both hold the same keys), appended to `shapes.js`'s `REFUSED_REASONS` (admit turns a session or waits verdict into a `refused` event; `shapes.test.js` pins the list literally and `release-compat.test.js` only lets it grow), and on `docs/engine-files.md`'s `Refused reasons:` line (`engine-files-doc.test.js`) with a sentence in its "Refused reasons are add-only" bullet, since a validator copied before it rejects the line (`versioned-contract-release-fixture`). `REASON_WORDS`'s key order is the tie-break of `engine status`'s count line (`status.test.js` AC12).
5. **The reader's stage.** `gatherDoor` reads in stages and stops at the first that decides: the marks before the comments (`beforeComments`), then the comments, then the marks before the card (`early`), then the card stage. A mark's facts must be read before the stage that walks it, and a fact read only in a later stage stays null in `facts` when an earlier mark decided. A card-stage read the mark makes unnecessary (a size read for an item a path mark already decided) is gated on that mark, as #7015's review moved the key-file size reads behind the path marks (2b7b047b2b).

### A fact the door cannot read never reads as the harmless value

A failed or unclear read throws (`GithubError`, `unreadableError`, `DoorSetupError`) or is reported as unreadable; it never counts as no size, the line off or no stamp. Three #7015 fix rounds had this one cause: `sizeAtMain` counted every failed size read as 0 characters until only the two documented refusals (`refusal: 'path'`, `'not-file'`) did (e724ff1a9); a null release behind the line silently skipped the length marks until it failed loud (b6463f9784); and a set-aside read on a held turn first missed a pull request already merged (6745e938c1). When a mark adds a read, name which answers count as "no value" and make every other answer throw.

A size the door reads is GitHub's `size`, in bytes, while the engine decides what it sends on the text's length in characters, so a door bound that branches on a process-data threshold can put a file on the other side of that threshold from the engine. A door bound must stay an upper bound on what the engine sends for every setting of the process-data limits it reads, not just the shipped ones. #7198's review found `keyFileBound` below what is sent once `keyFileWhole` exceeded the outline bound (fixed in 375094a812). Pin a bound with a multibyte fixture and with the limits set apart, as `tests/bin-lib/engine/visit-size.test.js`'s "keyFileBound stays above what is sent when the size is in bytes" test does.

### Catch-up merges with a sibling's mark

A sibling part adds its mark in place, never reorders. When a merge from main conflicts on any of the listings above, keep main's entries and this branch's additions, each at its place in the marks table, in every listing at once: `MARKS`, `CARRY` (and `ONLY`), both order-test lists, `REASONS`, `REASON_WORDS`, `REFUSED_REASONS` and its pin in `shapes.test.js`, the doc line and its add-only bullet. Then run `door.test.js`, `shapes.test.js`, `release-compat.test.js`, `engine-files-doc.test.js` and `status.test.js` together; a listing missed in the merge shows up only there.

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| Adding a mark at the end of `MARKS` because it is new | The first match decides, so the position is the verdict; the storyboard decides where it goes |
| A new reason in `REASONS` but not `REFUSED_REASONS` | Admit writes a `refused` event the report then counts as malformed |
| Re-sorting `REFUSED_REASONS` or the doc line to match the marks | Both are add-only; a validator copied earlier reads them by value |
| Reading a mark's fact in the card stage while the mark is walked before it | `walk` throws on a null card, or the mark reads a null fact as "no mark" |
| Counting a failed read as 0, off or empty | The item goes to the engine on a fact nobody read (#7015's three fix rounds) |
| Resolving a catch-up merge listing by listing | One listing kept in main's order and another in the branch's fails only in a different suite |

## Reference

- Code: `plugin/bin/lib/engine/door.js` (`MARKS`, `REASONS`, `REASON_WORDS`, `walk`, `gatherDoor`, `pathReason`, `routeOf`), `plugin/bin/lib/engine/shapes.js` (`REFUSED_REASONS`), `plugin/bin/lib/engine/admit.js`, `plugin/bin/lib/engine/status.js`
- Tests: `tests/bin-lib/engine/door.test.js` (`CARRY`, `ONLY`, `factsWith`, the mark 8 order test), `tests/bin-lib/engine/shapes.test.js`, `tests/bin-lib/engine/release-compat.test.js`, `tests/bin-lib/engine/engine-files-doc.test.js`, `tests/bin-lib/engine/status.test.js`
- Docs: `docs/engine-files.md` (Refused reasons, Versions and change)
- Related skills: `engine-label-reads` (the grant and set-aside facts the early marks read), `blocker-surface-parity` (the blocked mark's rule), `versioned-contract-release-fixture` (the add-only reason list), `headless-worker-launch` (`PROTECTED_NAMES`, which the no-write-path mark reads)
