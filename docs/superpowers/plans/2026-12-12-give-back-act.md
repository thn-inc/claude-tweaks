# Give-back act Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One function, `giveBack`, that hands an item the engine cannot finish back to the session lane in one act (event, marker comment, pull request closed, branch removed, claim released, folder removed), plus the door's mark 6 and the "given back" line of `engine status`.

**Architecture:** `plugin/bin/lib/engine/give-back.js` owns the comment's forms, the marker, its parser and the act's six safe steps, recorded on the checkpoint's `ending` exactly as `end.js`'s ends are; `end.js`'s `endFor` routes a resumed `ending.reason === 'given-back'` back into it, so a kill is resumed as any end is. The door reads the issue's comments only when marks 1 to 5 did not decide, and `engine status` reads the given-back line from the comment itself.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's fake GitHub world (`tests/bin-lib/engine/engine-world.js`).

**Spec:** `.claude-tweaks/pipelines/2026-12-12T194506-spec-7017/work/7017-spec.md` (record #7017). Storyboard walk "3b. Given back": `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md`.

## Global Constraints

- Marker line, exactly: `<!-- engine-given-back {repository name}#{n} {need} -->`; `{repository name}` is the name without its owner (`claude-tweaks#5302`), `{need}` a word of `GIVE_BACK_NEEDS`.
- `NEEDS_WORDS` (in `shapes.js`, the one place it is spelled; add it there if no sibling part has): `['network', 'tool', 'sandbox', 'protected', 'remove', 'rename', 'github', 'other']`. `GIVE_BACK_NEEDS = [...NEEDS_WORDS.filter((w) => w !== 'other'), 'large']`, exported from `give-back.js`.
- Need labels: `network` the network, `tool` a tool that is not there, `sandbox` what the test sandbox refuses, `protected` a path no worker may write, `remove` a file removed, `rename` a file renamed, `github` an edit on GitHub.
- Worker words (`words`, `built`) take Accept's text path exactly (`accept.js`'s `modelLine`): `holds.modelWords(redactOrWithhold(scrub(text)).text)` (`redactOrWithhold` from `../walkthrough/redact`, as end.js imports it — a secret-shaped string is withheld, since the comment is public and permanent), then `files.collapse(words, 200)`; when `modelWords` returns `null` the comment prints `(${holds.NO_READING})` — export `NO_READING` from `holds.js` rather than writing a second string.
- Points print with two decimals (`0.08`). The release named is `files.engineVersion()`.
- No card is posted at a give-back; no question is asked; `ready` and `auto:build` stay on the issue.
- Mark 6 is NOT behind the setting line: the door reads the given-back comment whatever `setting.wider` says. `giveBack` itself throws when the admitted plan's `wider !== true`.
- Shared files (end.js, door.js, shapes.js, events.jsonl, status.js, docs/engine-files.md) are also changed by sibling parts: where a test or doc pins a count or a whole listing, take the value on main and add this part's own (record Gotchas).
- From `.claude/skills/engine-crash-and-signal-tests`, verbatim: "`checkpoint.move` writes the checkpoint with `pending`, appends the event by its key, then clears `pending`; `replayPending` completes it. A new move goes through `mv`, never a checkpoint write followed by its own event append." and "A post, a push or a close on GitHub is not part of a move, so a kill between the write and the move that records it repeats the write or loses it. [...] a new write picks one: **Write the intent first.** [...]" — this plan picks *read back* for the comment (found by its marker before posting) and an idempotent API for the close and the deletion.
- From `.claude/skills/versioned-contract-release-fixture`, verbatim: "`FIELD_TYPES` (`assertTypesUnchanged`) | add a new field, under a name the shape's map does not already hold [...] | change a known field's types, or drop a shape" and "A new kind is also a contract change: it updates `docs/engine-files.md`'s kind count in both places it is stated, which `engine-files-doc.test.js` pins. Two more sites move with a new kind and no test pins them: the count in `docs/journeys/change-an-engine-file-shape-6382.md`'s "Should understand" line, and the Versions-and-change bullet's list". Never edit `tests/fixtures/engine/release-1/`.
- From `.claude/skills/engine-output-path-scrubbing`, verbatim: "`s.scrub` | the engine folder with `<engine folder>`, the home with `~` [...] | every event's `text`, and any other field written into an event". The given-back comment leaves the machine: its worker words go through `s.scrub`.
- From `.claude/skills/engine-github-call-naming`: this part adds no GitHub call — it reuses `pulls.comments` ('read the comments of an issue'), `pulls.postComment`, `issues.closePull`, `pulls.deleteBranch` ('delete a branch') and compares an actor with the engine only through `pulls.engineMatcher` ("comparing an actor with the engine through `isEngine` and `engineMatcher`").
- `.claude/skills/engine-label-reads`: no label is read by this part (the act only leaves labels alone), so its rules do not apply.

## Review Focus

1. A given-back comment edited by the maintainer (lines removed, marker kept): the door still gives `given-back`; `engine status` prints `#{n}  given back (its comment no longer reads as written)` rather than throwing — Task 5 test.
2. Worker words that try to forge a marker or a fence (`<!-- engine-given-back ... -->` inside `words`): `modelWords` turns `<` into `&lt;`, so the comment still has exactly one marker line, the last — Task 2 test.
3. An item given back at Plan with no pushed branch (`cp.branch` never pushed): `removeBranch` calls `deleteBranch` and a 404 counts as deleted — Task 3 test.
4. A failed comments read in the door: `GithubError` propagates from `readDoorFacts` (never a verdict); in `engine status` it becomes that repository's "could not be read" line — Task 4 test.
5. A resumed run that finds `ending.reason === 'given-back'` through `run-item.js`'s `endFor(s, cp.ending.reason)`: finishes the give-back from the stored arguments, never `endWithoutMerge` with an undefined `WHY` — Task 3 test.

---

### Task 1: The `given-back` event, the needs list and the checkpoint key

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`NEEDS_WORDS`, `EVENT_KINDS`, `EVENT_KIND_REQUIRED`, `FIELD_TYPES.event` `where`/`need`, `validateEvent`'s per-kind checks, `REFUSED_REASONS` += `'given-back'`, exports)
- Modify: `plugin/bin/lib/engine/checkpoint.js` (additive key `branchRemoved`: `true` when present; the header comment's `ending` line names reason `given-back` and its extra fields)
- Modify: `plugin/engine/examples/events.jsonl` (one `given-back` line, add-only)
- Modify: `docs/engine-files.md` (Event kinds table row `| `given-back` | `where`, `need`, `points` |`, the kind count in both places, refused reasons list += `given-back`, the Versions bullet's kind list)
- Modify: `docs/journeys/change-an-engine-file-shape-6382.md` ("Should understand" kind count)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/events.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Produces: `shapes.NEEDS_WORDS` (frozen array above); `'given-back'` in `EVENT_KINDS`; `EVENT_KIND_REQUIRED['given-back'] = ['where', 'need', 'points']`; `validateEvent` accepts `where` ∈ `['plan', 'build']`, `need` ∈ `[...NEEDS_WORDS.filter(w => w !== 'other'), 'large']` (computed in shapes.js from `NEEDS_WORDS`, not imported from give-back.js), `points` a finite number ≥ 0.

- [ ] **Step 1: Write the failing tests** — in `shapes.test.js`: `test('given-back event: kind, required fields and value checks', …)` asserting `EVENT_KINDS.includes('given-back')`, `NEEDS_WORDS` deep-equals the eight words, a valid event `{ ...base, kind: 'given-back', where: 'plan', need: 'network', points: 0.08 }` validates `{ ok: true }`, and each of `where: 'merge'`, `need: 'other'`, `need: 'nope'`, `points: -1`, a missing `points` fails; `need: 'large'` passes. In `events.test.js` (or wherever the example file is validated line by line): the example file holds exactly one `given-back` line and it validates. The existing `engine-files-doc.test.js` pin (doc kinds table equals `EVENT_KINDS`/`EVENT_KIND_REQUIRED`, kind count words) goes red once shapes.js changes and the doc does not.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 — (`given-back` not in `EVENT_KINDS`)

- [ ] **Step 3: Implement** the shapes.js additions (`where` and `need` as new `['string']` entries in `FIELD_TYPES.event` only if no existing event field uses those names with another type — grep first; `points` already exists as `['number']`), the checkpoint additive key, the example line (same key/at/account style as the `stopped` line, item 7003), and the doc rows and counts (take the count on main and add one).

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/events.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `git add` the files above by path; message `Add the given-back event and the needs list — #7017`.

### Task 2: The comment's forms, the marker and its reader

**Files:**
- Create: `plugin/bin/lib/engine/give-back.js` (pure part)
- Modify: `plugin/bin/lib/engine/holds.js` (add `NO_READING` to its exports; nothing else)
- Test: `tests/bin-lib/engine/give-back.test.js` (new)

**Interfaces:**
- Consumes: `shapes.NEEDS_WORDS` (Task 1).
- Produces (exported from `give-back.js`):
  - `GIVE_BACK_NEEDS` (frozen), `NEED_LABELS` (frozen map, the seven labels above)
  - `givenBackMarker(repoName, number, need) -> string`
  - `givenBackComment({ where, need, words, built, points, repoName, number, release, scrub = (t) => t }) -> string` — `where` `'plan'|'build'`; `need === 'large'` gives the proved-large form
  - `markerNeed(line, repoName, number) -> string | null` — the need when `line.trim()` is exactly this issue's marker with a `GIVE_BACK_NEEDS` word, else null
  - `readGivenBack(body) -> { station: 'Plan'|'Build', need, words: string|null, points: string } | null` — null when the first line, the `Spent {points} points.` sentence or the marker cannot be read

The three forms, exactly (two-space indent on every line between the first and the marker; `{label}` is `NEED_LABELS[need]`; `{words}`/`{built}` are the processed worker words of Global Constraints):

```
The engine gives this item back at Plan: the work needs something no engine worker may do.
  Needs, in the planner's words and not checked: {label}, {words}
  Spent {points} points. Nothing was built. The engine has released its claim.
  The item keeps `ready` and its grant. The session lane's queue takes it at its next pull, from plugin {release} on.
  The engine starts no session. A pull is yours to start, or your routine's; `/claude-tweaks:dispatch #{n}`
  builds this item at once.
  The engine does not take it again while this comment stands. Deleting the comment helps only before a session
  claims the item, and only if you have edited the issue so that the need is gone. Otherwise the planner gives
  it back again, for the price of another plan.
<!-- engine-given-back {repoName}#{n} {need} -->
```

At Build with a need: first line `The engine gives this item back at Build: the work needs something no engine worker may do.`, second line with `in the builder's words`, third line `Spent {points} points. Built, in the builder's words: {built}. The engine has released its claim.` (`Nothing was built.` when `built` is null), last sentence `Otherwise a builder gives it back again, for the price of another plan and build.` (wrapped at the same place as the Plan form's), rest identical.

Proved large: first line `The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.`, second line `Built, in the builder's words and not checked: {built}` (`Nothing was built.` when null), third line `Spent {points} points. The engine has released its claim.`, the same four tail lines with the Build last sentence, marker with `large`.

- [ ] **Step 1: Write the failing tests** in `give-back.test.js`:
  - `'AC1.1: the Plan form is exactly the drawn comment'` — `givenBackComment({ where: 'plan', need: 'network', words: 'to add the package \`yaml\` (task 2)', built: null, points: 0.08, repoName: 'claude-tweaks', number: 5302, release: '6.201.0' })` strictEqual the record's drawn block byte for byte (paste it as a template literal).
  - `'AC1.2: the release named is the one passed (files.engineVersion() at the caller)'` — release `'9.9.9'` appears as `from plugin 9.9.9 on.`
  - `'AC2.1: the proved-large form'` — first line as above, contains the processed `built` words and `Spent 1.25 points.`, last line `<!-- engine-given-back claude-tweaks#5302 large -->`
  - the Build-with-need form: first and third lines as above.
  - `'words are scrubbed, neutralized, one line, cut at 200'` — a 300-char words string with a newline yields one line ≤ 200 chars after the label; a words string containing `<!-- engine-given-back claude-tweaks#5302 network -->` leaves exactly one line equal to the marker (the last); a words string of only `#123` prints `(${holds.NO_READING})`; a words string holding a token-shaped secret (e.g. `ghp_` followed by 36 alphanumerics) does not appear in the comment (withheld by `redactOrWithhold`).
  - `markerNeed` cases (AC5.1, AC5.2 — a non-last line is never passed as the last line —, AC5.3): the marker with trailing spaces → `'network'`; another issue number → null; another repository name → null; need `other` → null.
  - `readGivenBack` round-trips each of the three forms: Plan → `{ station: 'Plan', need: 'network', words: 'to add the package \`yaml\` (task 2)', points: '0.08' }` (the words are the text after `not checked: {label}, `); large → `{ station: 'Build', need: 'large', words: null, points: … }`; a body whose middle lines were deleted → null.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/give-back.test.js`
Expected: FAIL (Cannot find module '…/give-back')

- [ ] **Step 3: Implement** the pure exports in `give-back.js` with a header comment in end.js's style describing the API. Require only `./shapes`, `./files`, `./holds` and `../walkthrough/redact` at the top (nothing that spawns); the stateful part (Task 3) requires its modules lazily if a require cycle with `end.js` appears.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/give-back.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Add the given-back comment forms and marker — #7017`.

### Task 3: The act — `giveBack`, `removeBranch` and the resume through `endFor`

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/give-back.js`
- Modify: `plugin/bin/lib/engine/end.js` (export `release`, `endWaits` and `ownRunId`; `endFor(s, reason)` routes `reason === 'given-back'` to `require('./give-back').resumeGiveBack(s)` (lazy require); the header comment names the given-back ending and points at give-back.js)
- Modify: `plugin/bin/lib/engine/claim.js` only if `releaseClaim`'s `reason` is a closed list there (grep; add `'given-back'` when it is)
- Test: `tests/bin-lib/engine/give-back.test.js`
- Test: `tests/bin-lib/engine/end.test.js`

**Interfaces:**
- Consumes: Task 1's event shape, Task 2's `givenBackComment`/`givenBackMarker`, `checkpoint.move`/`writeCheckpoint`/`readCheckpoint`/`readAdmit`, `pulls.comments`/`postComment`/`deleteBranch`/`engineMatcher`, `issues.closePull`, `end.release`, `end.endWaits`, `end.ownRunId`, `workspace.remove`.
- Produces:
  - `giveBack(s, cp, { where, need, words, spent, built }) -> { end: 'given-back', need, text }` — `s` the item state (`makeState`), `cp` its checkpoint; `spent` a number of points (the caller computes it from the item's tallies through `baseline.pointsOf`); `text` is `given back at Plan: needs {label}` / `given back at Build: needs {label}` / `given back at Build: proved large`, printed through `s.say`. A step that fails returns the same shape with `done: false` after printing why; the folder stays and the next run resumes.
  - `removeBranch(s, cp) -> { ok: true, cp } | { ok: false, detail }` — no-op returning `{ ok: true, cp }` when `cp.branchRemoved === true`; else `pulls.deleteBranch(s.github, s.slug, cp.branch)` and, on ok, `writeCheckpoint` with `branchRemoved: true`.
  - `resumeGiveBack(s) -> same as giveBack` — reads the checkpoint and calls `giveBack` with the arguments stored on `cp.ending`.

Steps of `giveBack`, each recorded and each skipped on a rerun once recorded:
0. No `cp.ending` and `checkpoint.readAdmit(s.itemDir).wider !== true` → throw `Error('a given-back comment is written only where the setting line is on')` before any write. A `cp.ending` with another reason → throw.
1. No `cp.ending`: one `checkpoint.move` with patch `{ ending: { reason: 'given-back', commented: false, where, need, words, built, points: spent }, question: null, held: null, worker: null, engine: null }` (clear only the fields present, as end.js does) and event `{ kind: 'given-back', repo, item, where, need, points: spent }`.
2. `!ending.commented`: read `pulls.comments`; if one by the engine's login (`pulls.engineMatcher`) has the marker as its last non-empty line (any text above it), post nothing; else `pulls.postComment` the comment. Then `writeCheckpoint` `ending.commented: true`. A failed post prints and returns `done: false`.
3. `Number.isInteger(cp.pr) && !ending.closed`: `issues.closePull`, then `ending.closed: true`.
4. `removeBranch(s, cp)`.
5. read the claim's own run id with `end.ownRunId(...)` (kept on `ending.claimRunId` before the release, so a rerun after a kill between the read and the release tombstones under the same id), then `end.release(...)` with reason `'given-back'` and that run id; when it fails and the claim is still this machine's → return `done: false`.
6. `end.endWaits`, then `workspace.remove(s.itemDir)`. No card, no `ready` removal, no kept streams.

- [ ] **Step 1: Write the failing tests** (seed with engine-world like end.test.js's `seedItem`, an admit file with `wider: true`, branch `item/7-1` pushed, PR 52 open, claimed):
  - `'AC3.1: after giveBack — one comment, branch gone, claim released, ready and auto:build kept, folder gone, one valid given-back event'` — and `'AC3.2: the call log orders comment, close, branch deletion, claim release'` using the world's GitHub call log (indexes strictly increasing); `deleteBranch`'s DELETE route called once.
  - `'AC3.3: a release before the comment fails the order test'` — the order assertion is a helper; a control test feeds it a log with release first and asserts it throws (go-red control).
  - `'AC3.4: a kill after each step and a rerun leaves the same end state'` — for k in 1..N (N counted on a first run by wrapping the world's GitHub writes and `checkpoint.writeCheckpoint`/`move`), throw at the k-th, then `endFor(makeState(...), 'given-back')` (the resume path) and assert one comment with the marker, one `given-back` event, branch deleted, claim released, folder gone.
  - `'AC4.1: giveBack with plan.wider false throws and writes nothing'` — admit `wider: false`; `assert.throws`; no event, no comment, checkpoint unchanged.
  - `'AC9.1: after the last step the loop reads nothing more of the item'` — after giveBack, close the issue in the world and run one loop pass over the repository with the loop's existing test seam (see `tests/bin-lib/engine/loop*.test.js`); zero GitHub calls name `/issues/7` or the claim of #7 beyond the listing. If the loop's seam cannot isolate it, assert the item has no checkpoint folder and no open wait, which is what the loop resumes from, and say so in the test's comment.
  - `'AC9.2: a kill before the last step is resumed as any end is'` — covered by AC3.4's rerun through `endFor`; name that test `'AC3.4 AC9.2: …'`.
  - `'AC9.3 AC9.4: after the comment is deleted the next admission starts from main'` — after giveBack, `checkpoint.readCheckpoint(itemDir) === null` and the folder is absent (AC9.4: nothing of the given-back visit is kept — no checkpoint, no admit file, no work folder).
  - `'no card is posted at a give-back'` — with a handoff card in the folder, no comment ends with `engine-card`'s marker.
  - `'removeBranch: a branch already gone counts as deleted, and a rerun does not call DELETE again'` (Review Focus 3).
  - `'an existing engine comment with the marker is not posted twice'` — seed a comment by the engine login ending in the marker with different text above; giveBack posts none. The same marker by another login does not count: giveBack posts.
  - In end.test.js: `'endFor routes a given-back ending to the give-back act'` (Review Focus 5).

Proof(irreversible-side-effect): the branch deletion, the comment and the claim release are each made at most once and in the order comment → close → deletion → release, proven by AC3.2's call-log order assertion, its go-red control AC3.3 and the kill-after-every-write rerun AC3.4 asserting one comment, one event and one DELETE; `giveBack` with `wider` false writes nothing (AC4.1).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/give-back.test.js`
Expected: FAIL (giveBack is not a function)

- [ ] **Step 3: Implement** `giveBack`, `removeBranch`, `resumeGiveBack` and the end.js routing/exports.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/give-back.test.js tests/bin-lib/engine/end.test.js tests/bin-lib/engine/call-permissions.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Add the give-back act — #7017`.

### Task 4: The door's mark 6

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/door.js`
- Test: `tests/bin-lib/engine/door.test.js`

**Interfaces:**
- Consumes: Task 2's `markerNeed`.
- Produces: `'given-back'` in `REASONS` (after `'failing-base'`), `REASON_WORDS['given-back'] = 'given back'`; `facts.givenBack`: `null` or `{ id, body }` of the newest matching comment (highest id); when `door.js` on main exports `MARKS` (sibling part "New door reasons behind the setting line"), mark 6 is added to it and to its test in this change; when it does not, the order is carried by `early()` alone.

Reader: in `gatherDoor`, build `facts` with `givenBack: null`; split `early` so that marks 1 to 5 (claim, closed/not ready/no grant, blocked, failing base — and `edit-left` if a sibling has added it) are one function; only when it returns null read `pulls.comments(github, slug, number)` (a `GithubError` propagates) and keep the newest comment by `pulls.engineMatcher(github, slug)` whose last non-empty line gives a non-null `markerNeed(line, slug.split('/')[1], number)`. Verdict: right after failing-base, `if (facts.givenBack) return session('given-back', `${where} was given back by the engine: it is the session lane's while that comment stands`)` — not behind `setting.wider`.

- [ ] **Step 1: Write the failing tests** in door.test.js (fake world with an engine-login comment ending in the marker):
  - `'AC6.1: given-back verdict with the setting line on'` and `'AC6.1: … and with it absent'` → `{ verdict: 'session', reason: 'given-back' }`
  - `'AC6.2: the same marker by another login is no match'`

Proof(auth): only a comment written by the engine's own login (`pulls.engineMatcher`) counts for mark 6, proven by AC6.2's test where a person's comment carrying the identical marker line yields the other marks' verdict, not `given-back`; and `giveBack`'s own duplicate check counts only the engine's comment (Task 3's "same marker by another login" test).

  - `'AC6.3: after the comment is deleted the verdict is what the other marks give'`
  - `'AC5.1: marker with trailing spaces matches'`, `'AC5.2: the marker followed by a further line does not match'`, `'AC5.3: another issue number or another repository does not match'`, `'AC5.4: two engine comments with the marker match once (newest kept)'`
  - `'AC7.1: marker comment and set-aside → given-back (mark 6 before mark 7)'`; `'AC7.2: open blocker and marker comment → waits (mark 4 before mark 6)'`
  - `'AC10.1: with marks 1 to 5 deciding the door makes no comments read'` — open blocker fixture; the world counts zero calls to `/issues/{n}/comments`.
  - `'a failed comments read throws GithubError'` (Review Focus 4).
  - If `MARKS` exists on main: its existing test gains the given-back case.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/door.test.js`
Expected: FAIL after Step 1 — (reason is not 'given-back')

- [ ] **Step 3: Implement** the reader stage and the verdict line; update door.js's header comment's reading order.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Add the door's given-back mark — #7017`.

### Task 5: The "given back" line of `engine status`

**Files:**
- Modify: `plugin/bin/lib/engine/status.js`
- Test: `tests/bin-lib/engine/status.test.js`

**Interfaces:**
- Consumes: Task 2's `readGivenBack`, `NEED_LABELS`; Task 4's `facts.givenBack`.
- Produces: `doorRows` items carry `givenBack: body | undefined`; `givenBackLines(items) -> string[]` exported.

Line, exactly: `'  given back'.padEnd(COUNT_LEAD.length)` (45 columns) then `#${n}  ${detail}`, where detail is `at Plan · needs the network (to add the package \`yaml\`) · 0.08 points` (station, `needs {label} ({words})`, `{points} points`) or, for `large`, `at Build · proved large · {points} points`; a comment `readGivenBack` returns null for prints `given back (its comment no longer reads as written)` as detail. The lines follow the block's count lines, one per given-back item in issue order.

- [ ] **Step 1: Write the failing tests:**
  - `'AC8.1: one given-back line per item in the not-with-the-engine block, as drawn'` — the block contains exactly `  given back                                 #5302  at Plan · needs the network (to add the package \`yaml\`) · 0.08 points` for a fixture comment with words `to add the package \`yaml\``.
  - proved-large line; the newest of two comments is the one shown; an edited comment prints the fallback (Review Focus 1); the count line counts `given back 1`.
  - Update any status test pinning the whole block or `REASON_WORDS` order (take main's value and add this part's).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: FAIL after Step 1 — (no given back line)

- [ ] **Step 3: Implement** `givenBackLines` and keep `facts` in `doorRows` (one `readDoorFacts` call per item, as today).

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Show given-back items in engine status — #7017`.

### Task 6: The marker's contract and the ending reason in the files document

**Files:**
- Modify: `docs/engine-files.md`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

- [ ] **Step 1: Write the failing test** `'the given-back marker contract is documented'` — the doc contains the marker literal `<!-- engine-given-back {repo name}#{n} {need} -->`, the sentence that only `giveBack` writes it and only where the setting line is on, that the door (mark 6) and `engine status` read it whatever the line says, the checkpoint `ending` reason `given-back` with its fields (`where`, `need`, `words`, `built`, `points`, `closed`) and the additive key `branchRemoved`; and that every word of `GIVE_BACK_NEEDS` appears in the marker paragraph.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL after Step 1 — (marker contract missing)

- [ ] **Step 3: Write the paragraph** beside the other engine markers (`engine-deputy`, `engine-card`), and the checkpoint key/ending lines.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Document the given-back marker — #7017`.

Scope keywords: GIVE_BACK_NEEDS, givenBackComment
