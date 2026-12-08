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

- an `.includes(` or `hasLabel(` call whose arguments name `AUTO_BUILD`, `AUTO_MERGE`, `LABELS.AUTO_*` or a literal `'auto:build'`/`'auto:merge'`, in any file but `admin-labels.js`, `facts.js` and `small-route.js` (shared with v6's queue pull, which stays on label presence);
- a `.guarded` member read in any file but `facts.js`, and in `check.js` but on its one `listOf(card.guarded)` line.

Its header names its recall limits (a label reached through another local, a computed member, a wrapper other than `hasLabel(`): the scan is a floor, not a proof, so a review still reads a new label read. Making another label count means widening `GRANT_TOKEN` there, adding a planted row to its go-red self-test, and reading the label through `grantStates`'s `labels`.

### Guarded globs

`facts.ENGINE_GUARDED` lists the engine's own files and the project card; `facts.guardedGlobs(card)` is the card's list plus those. Read the guarded list only through `guardedGlobs`.

### The fake world grants by default

`tests/bin-lib/engine/engine-world.js` gives every issue that carries `auto:build` one `labeled` event by `build-admin` (who reads `admin`) in both its REST events and its GraphQL label events, unless the test gives that label history of its own (`w.events_` rows or `w.grants[number]`, `event: 'unlabeled'` for a removal). A test of an ungranted or unreadable case must therefore write its own history for the label; adding the label alone yields a granted issue.

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| `issue.labels.includes(LABELS.AUTO_BUILD)` in an engine file | Counts a label anyone with triage rights put on; grant-reads fails it |
| Treating a null grant state as ungranted | Drops a real grant on a transient read failure, with no line saying the state was not read |
| Reading `card.guarded` directly | Misses the engine's own guarded globs; the scan fails it |
| Testing a "no admin grant" case by leaving out a history | engine-world seeds an admin grant for every `auto:build` issue, so the test sees it granted |
| Running only the touched module's suites | The tree-walking scans (grant-reads, ready-gate callers) are not selected; #6812's build met two such failures (3dce39c77f) |

## Reference

- Code: `plugin/bin/lib/engine/admin-labels.js`, `plugin/bin/lib/engine/facts.js` (`grant`, `ENGINE_GUARDED`, `guardedGlobs`), `plugin/bin/lib/engine/loop.js`, `plugin/bin/lib/engine/check.js`, `plugin/bin/lib/engine/admit.js`
- Tests: `tests/bin-lib/engine/admin-labels.test.js`, `tests/bin-lib/engine/grant-reads.test.js`, `tests/bin-lib/engine/engine-world.js`
- Related skills: `engine-github-call-naming` (`engineMatcher`, call names such as `read the grant history`), `bin-source-scan-conformance` (the stripper and go-red rules the scan follows)
