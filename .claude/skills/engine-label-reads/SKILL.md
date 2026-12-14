---
name: engine-label-reads
description: Use when engine code (`plugin/bin/lib/engine/`) reads whether an issue holds a label whose word counts — `auto:build`, `auto:merge`, or a label made to count later — or reads the project card's guarded list, or when a test gives an engine issue such a label. Covers reading the label through admin-labels.js, the grant-reads source scan and its allowed files, unreadable versus ungranted, the guarded globs read through facts.guardedGlobs, and the admin `labeled` event the fake world seeds. Keywords - engine, grant, auto:build, auto:merge, admin-labels, labelState, buildGrant, grantStates, grantVerdict, noticeNotCounted, grant-reads, hasLabel, guarded, guardedGlobs, ENGINE_GUARDED, engine-world, BUILD_ADMIN, w.grants.
---

# Engine label reads

## Overview

A grant label counts only as the last change an account with admin rights today made to it (#6812). Its presence on the issue says nothing: anyone with triage rights can put it on. `plugin/bin/lib/engine/admin-labels.js` is the one place that turns an issue's label history into a state, so Merge (`facts.grant`), Admit and the loop cannot disagree about who may grant. The engine's own code and the project card are always guarded at Merge, and the guarded list is likewise built in one place.

## Key Patterns

### Read a grant through admin-labels.js

- one issue's `auto:build`: `buildGrant({ github, slug, number, permissions })`; it throws `GithubError` when a labeler's permission cannot be read.
- many issues: `grantStates({ github, slug, numbers, labels, permissions })` -> `Map<number, Map<label, state | null>>`, fifty issues per GraphQL call, each issue's last hundred label changes.
- from events already in hand: `labelState(events, label, permissionOf, isEngine)` (pure).
- one issue's two grant states to a verdict: `grantVerdict(build, merge)` -> `'unreadable' | 'granted' | 'ungranted'`. The loop and `engine check` share it; do not re-derive the rule.
- a change that was not counted: `noticeNotCounted(say, number, label, state, seen)` prints one line per deciding change.

Pass one `permissions` Map across issues in a pass so a login is asked once. The readers compare actors with the engine through `pulls.engineMatcher`; see `engine-github-call-naming` for what that asks of a client fake.

### Null is "not read", never "not granted"

A `grantStates` entry is null when its batch failed, a permission read null, or the window is full (`hasPreviousPage`) with no counted change in it. Treat it as unreadable and say so (the loop names those issues on its own line); never fold it into ungranted, which would drop a real grant silently, nor into granted.

### The grant-reads scan

`tests/bin-lib/engine/grant-reads.test.js` walks every `lib/engine/*.js` with comments stripped and fails:

- an `.includes(` or `hasLabel(` call whose arguments name `AUTO_BUILD`, `AUTO_MERGE`, `LABELS.AUTO_*` or a literal `'auto:build'`/`'auto:merge'`, in any file but `admin-labels.js` and `facts.js` (`small-route.js` left the allowed list when #7013 removed `isSmallRoute`: the queue pull now asks the door, which reads grants through admin-labels.js);
- a `.guarded` member read in any file but `facts.js`, and in `check.js` but on its one `listOf(card.guarded)` line.

Its header names its recall limits (a label reached through another local, a computed member, a wrapper other than `hasLabel(`): the scan is a floor, not a proof, so a review still reads a new label read. Making another label count means widening `GRANT_TOKEN` there, adding a planted row to its go-red self-test, and reading the label through `grantStates`'s `labels`.

### Labels whose absence reads as off (set-aside, the priorities)

`set-aside` and `priority:high|medium|low` count like a grant, as an admin's last change (#6816), but an issue with no counted change of them is off, not unread:

- many issues: name the label in both `labels` and `unseenAsOff` of `grantStates` (the loop's `SIX` and `UNSEEN_OFF`). A full window with no counted change then keeps `{ on: false, at: null }`; a failed batch or an unreadable permission is still null.
- one issue: `issueLabelState({ github, slug, number, label, permissions, events })` returns the state and sets `unreadable` instead of throwing, so the caller decides (admit throws `unreadableError(slug, number, login, 'set-aside label')`). Hand it the `events` already read through `pulls.issueEvents`, and `buildGrant` the same `events`, so one read serves the grant and the other label.
- a second one-issue reader, on a held turn: `answers.js`'s `setAsideHand` (#7015) reads `set-aside` for an item admitted with the setting line on through the same `issueLabelState`, throws the same `unreadableError` when `unreadable` is set, and prints the uncounted notice through `noticeNotCounted(s.sayLine, …)`. A new one-issue reader of a counted label keeps that shape: unreadable throws, never reads as off.

`GRANT_TOKEN` in grant-reads covers `SET_ASIDE`, `'set-aside'` and the three priority literals, so a presence read of them fails the scan as `auto:build` does. `tests/bin-lib/engine/set-aside-label-scan.test.js` separately fails any `plugin/bin` code or `plugin/skills` prose that removes `set-aside`: only an admin takes it off.

### The `ready` label needs a `READY_PATH_ROSTER` row, both ways

`ready` is not a grant: its presence is the fact. But any `lib/engine/*.js` whose raw text holds `LABELS.READY` (comments included), even only to list issues, is a hit of `tests/ready-gate-callers-conformance.test.js`'s grep, and that file's `READY_PATH_ROSTER` must classify it (`'not a ready path: reads the label …'`, as `door.js`, `status.js`, `check.js` and `loop.js` are). The check runs both ways: a read moved out of a file leaves that file's row stale, which fails too, so moving a read edits two rows (#7012 dropped `admit.js`'s row, added `door.js` and `status.js`, and met the scan twice, the second time only on CI). How to classify a hit is `blocker-surface-parity` item 7.

### Guarded globs

`facts.ENGINE_GUARDED` lists the engine's own files and the project card; `facts.guardedGlobs(card)` is the card's list plus those. Read the guarded list only through `guardedGlobs`.

The card's `guarded:` list and policy key `merge-sensitive-paths` are one list held twice. `tests/bin-lib/engine/project-card.test.js` fails when their globs differ (`listsAgree`) or when a concrete path in its `ORDER_GUARDED` list misses either matcher (`offLists`). A new guarded path therefore lands on the card, in `.claude-tweaks/policy.yml` and in the test's `GUARDED` (and `ORDER_GUARDED`, for a path the factory order guards) in one change.

### Read the setting lines through the door

Whether the small or the wider route is on is the door's to say: a parsed flat file goes through `door.settingOf(flat, …)`, the default branch's head through `door.readSetting`. `settingOf` turns `engine-takes-wider: on` into `setting.wider` only together with `engine-takes-small: on`, so code that tests `flat['engine-takes-wider'] === 'on'` itself disagrees with the door whenever the small line is off. A pass that reacts to a change of the settings file counts only pull requests whose base is the default branch, the branch `readSetting` reads; a pull request into another branch does not switch anything (#7030's review found both in `setting-pr.js`).

### The fake world grants by default

`tests/bin-lib/engine/engine-world.js` gives every issue that carries `auto:build` one `labeled` event by `build-admin` (who reads `admin`) in both its REST events and its GraphQL label events, unless the test gives that label history of its own (`w.events_` rows or `w.grants[number]`, `event: 'unlabeled'` for a removal). A test of an ungranted or unreadable case must therefore write its own history for the label; adding the label alone yields a granted issue.

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| `issue.labels.includes(LABELS.AUTO_BUILD)` in an engine file | Counts a label anyone with triage rights put on; grant-reads fails it |
| Treating a null grant state as ungranted | Drops a real grant on a transient read failure, with no line saying the state was not read |
| Reading `card.guarded` directly | Misses the engine's own guarded globs; the scan fails it |
| Testing a "no admin grant" case by leaving out a history | engine-world seeds an admin grant for every `auto:build` issue, so the test sees it granted |
| Giving a test issue `set-aside` or a priority label with no history of it | engine-world seeds an admin change only for `auto:build`; with no `w.grants` or `w.events_` row the label reads as off, so the item stays in line |
| Leaving a set-aside or priority label out of `unseenAsOff` | A full window with no counted change reads null, so a long-lived issue drops out as unread instead of standing in line or aside |
| Running only the touched module's suites | The tree-walking scans (grant-reads, ready-gate callers) are not selected; #6812's build met two such failures (3dce39c77f) |
| Filtering a listed issue set with `.includes(LABELS.AUTO_BUILD)` because `listOpenIssues`'s `labels:` matches any label | grant-reads fails it; ask the list for the grant label alone and check `ready` locally, leaving the grant to the door (status.js `doorRows`, #7012) |
| Testing `engine-takes-wider` in a parsed settings file directly | Ignores `engine-takes-small`, which `door.settingOf` also requires, so the code and the door disagree on what is switched on (#7030) |
| Handing `noticeNotCounted` the item runner's `s.say` | The notice already names the item and `s.say` prefixes `#N` again, so the line names it twice; pass `s.sayLine`, as `run-item.js` does for admit and `answers.js`'s `setAsideHand` does (#7015 review) |

## Reference

- Code: `plugin/bin/lib/engine/admin-labels.js`, `plugin/bin/lib/engine/facts.js` (`grant`, `ENGINE_GUARDED`, `guardedGlobs`), `plugin/bin/lib/engine/loop.js`, `plugin/bin/lib/engine/check.js`, `plugin/bin/lib/engine/admit.js`
- Tests: `tests/bin-lib/engine/admin-labels.test.js`, `tests/bin-lib/engine/grant-reads.test.js`, `tests/bin-lib/engine/engine-world.js`
- Related skills: `engine-github-call-naming` (`engineMatcher`, call names such as `read the grant history`), `bin-source-scan-conformance` (the stripper and go-red rules the scan follows)
