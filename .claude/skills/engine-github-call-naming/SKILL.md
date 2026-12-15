---
name: engine-github-call-naming
description: Use when adding, renaming or removing a GitHub call the engine makes — a `gh api` call through the client's `api` or a module's `must`, a remote git call through `gitEnv`, a claim-store call through `claimStoreApi` — or a forwarder that passes a call name on, or code that asks whether an actor is the engine itself. Covers the call table every call is named from, the call-site literal the source scan reads, the allow list for forwarders, the identity proof's roster, the fake world's route, and comparing an actor with the engine through `isEngine` and `engineMatcher`. Keywords - engine, CALL_PERMISSIONS, CallNameError, call name, api(args, call), gitEnv, GIT_CALLS, claimStoreApi, ghApi, ALLOW, forwarder, call-permissions, engine-identity-proof, roster, keychainOnly, 403 defect, isEngine, engineMatcher, isEngineLogin, bot spelling.
---

# Engine GitHub call naming

## Overview

Every call the engine makes to GitHub carries a name, a key of `CALL_PERMISSIONS` in `plugin/bin/lib/engine/claim.js`. The name says which of the hub token's six permissions the call needs and at what level. A 403 with all six held turns into the defect line, which names the call and what GitHub says it needs, and the identity proof (`tools/engine-identity-proof.js`) makes every named call once against a scratch repository (#6459). A call with no name, or a name the table does not hold, throws `CallNameError` before anything starts. A new call therefore lands in several places at once, and a test fails for each one it misses.

## Key Patterns

### Adding a call

1. **A table row.** Add `'what the call does': entry(permission, level)` to `CALL_PERMISSIONS`. The permission is one of the six and the level follows GitHub's fine-grained permission table for that endpoint, not intuition: the squash merge is `contents: write`, and a commenter's permission and the branch rule and ruleset reads are `metadata: read`. `keychainOnly` marks a call only the keychain path makes; the proof's roster skips it. A remote git call also goes into `GIT_CALLS`, since `gitEnv` accepts only those names.
2. **The name as a string literal at the call site.** `github.api(args, 'read a pull request')`, `pulls.must(github, what, args, 'read a pull request')`, `s.github.gitEnv({ remote: true, call: 'git fetch' })`. `tests/bin-lib/engine/call-permissions.test.js` scans `engine.js` and `lib/engine/*.js` for `api`, `must`, `apiJson`, period.js's `readJson` and `gitEnv` calls, and a call passes only when one top-level argument is a literal the table holds. A name held in a variable is an offender. `gitEnv({ remote: false })` reaches no remote and needs no name.
3. **A claim-store call passes its name as `ghApi`'s second argument.** `plugin/bin/lib/issues/claim-store.js` calls `ghApi(args, 'read the claim')`, and the engine hands it `{ ghApi: claimStoreApi(github) }`, which throws `CallNameError` on a missing or unknown name rather than making an unnamed call. The table test's "every table entry is made somewhere" reads claim-store.js too, so its literals count.
4. **The proof makes it.** The proof observes calls through the client's `onCall` and fails with `the proof made no such call` for any non-keychain row it did not make. Make the call in the group it belongs to, or in `the remaining calls of the client`. `tests/engine-identity-proof.test.js` runs the proof against the fake world and asserts the same roster; a new `pulls.js` export that calls GitHub also goes into its `PULLS_CALLS` map (or `PULLS_EXEMPT` when it makes no call of its own).
5. **The fake world answers it.** `tests/bin-lib/engine/engine-world.js`'s `makeGithub` serves the engine's calls in tests; a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged.

### Forwarders go on the allow list

A function that passes on a name its caller gave (`must`, `routeGithub`, `claimStoreApi`, period.js's `readJson`, workspace.js's `hardenedGit`) holds no literal. Add it to `ALLOW` in `call-permissions.test.js` by file, enclosing `function` declaration and the forwarded expression (`call`, or `{ remote, call }`). Inside an allowed function only a call whose argument is that exact expression passes, so a second, unnamed call in the same function is still an offender. The scan finds the innermost `function NAME(` declaration around a call, so an arrow-function forwarder is listed under the declaration that holds it (`routeGithub`'s `api: (args, call) => ...`).

Sharing a read with a client outside the engine (#7013's `plugin/bin/lib/dispatch/door-github.js`) shares only what comes after the call. `settleRead(what, r, opts)` and `parseRead` take a result, and `readDefaultBranch` and `readFileAtMain` take a `read` callback each client builds over its own `must`, with the name as a literal (`(what, args) => must(what, args, 'read the repository')`). The named `api(args, call)` stays in claim.js's own `function must(...)`, the allow-listed forwarder. #7013's review fix wave wrote `const must = (...) => mustRead((a) => api(a, call), ...)`: the call sat in an arrow whose innermost declaration was `createGithub`, so the scan flagged it (b3f1972bdc).

### Removing a call

When a module stops making a call, pin the module's own source (it holds no such call-name literal), not the name's absence from `CALL_PERMISSIONS`. The table belongs to every caller, and a sibling branch may add the name back for its own reads: #7029 removed `read a file at a commit` and pinned it absent from the table, #7030 merged with the same name for its setting reads, and the merge went red on the absence pin. Drop the table entry only when no caller is left.

### Asking whether an actor is the engine

On the hub path GitHub spells the app's one login three ways (`name[bot]`, `name`, `app/name`); the keychain path is a user account compared exactly. `isEngineLogin` in claim.js is the only comparison. Outside claim.js:

- one actor: `pulls.isEngine(github, slug, actor)`;
- a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`. The matcher reads the login and identity source on its first use and keeps them; `isEngine` reads them on every comparison (`holds.js`, `accept.js`, `take-out.js`).
- switching a reader from `isEngine` to `engineMatcher`: give every client fake that defines `isEngine` an `engineMatcher` mirroring it (`git grep -l isEngine -- tests`) and run those suites too — `pulls.engineMatcher` throws for a client without one, so a scoped test run that skips those suites stays green while they go red.
- a client that cannot know the engine's login (the session door's `plugin/bin/lib/dispatch/door-github.js`) declares `knowsEngine: false`, and its `isEngine` and `engineMatcher` answer false for every actor. A reader that must still believe someone there checks `github.knowsEngine === false` and asks a different question: the door's given-back read believes a marker comment's author with write access, through admin-labels.js's `commentWriteAccess` (#7116). A Bot is judged by the App it posted through (`pulls.comments`' `app`, holding `contents: write`), never by the collaborator permission read, which answers `none` for every App.

The "no file of the engine compares an actor with the engine's login by itself" test fails on `=== me`, `=== viewerLogin(...)` or `=== github.login()` on either side of the operator in any engine file but claim.js.

### After the change

Run the identity proof against the scratch repository (`docs/engine-setup.md`, step 10) after any change to the table, to a module that makes a call, or to the hub's six permissions. The fake-world tests prove naming and coverage, not that GitHub grants the call under the six.

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| Passing the call name in a variable at a call site | The source scan reads only literals; the call is an offender unless its function is an allow-listed forwarder |
| Guessing a row's permission from the endpoint's verb | GitHub decides per endpoint; the squash merge needs `contents: write`, not `pull_requests`, and a wrong row shows only as a 403 defect line on a real token |
| Calling claim-store's `ghApi` with one argument | `claimStoreApi` throws `CallNameError`; #6459's review fix wave had to name every claim-store call |
| Calling `isEngine` per comment inside a loop | Reads the login and identity source once per comparison; #6459's review moved the loops to `engineMatcher` |
| Comparing `actor.login === github.login()` | Misses two of the hub's three spellings; the comparison scan fails |
| Adding a row without making the call in the proof | The proof and its fake-world test fail with the call named as not made |
| Matching GitHub's wording in a `GithubError`'s message, or faking it with error text that lacks the real shape | The message is `exited with N` plus gh's stderr and stdout, collapsed to 80 characters, so GitHub's sentence does not survive; read the full `r.error` where the result is still in hand (pulls.js `refused()` sets `planRefusal` from it, #6619) and give a fake the live shape (engine-world.js's `bad()` does) |
| Telling a 401 from the integration 403 by a `NoCredentialError`'s message | `credentialRefusal` sets `status` (401 or 403) on the error. A call whose 403 is GitHub's answer for that one call (an installation token refused an edit of its own comment) catches it and checks `err.status === 403`, and lets everything else go on up (`end.js`'s `integrationRefusal`, #6955; pins `end.test.js` AC8.3d and AC8.3e) |
| Letting a refusal that is GitHub's answer fail a proof step, or counting it ok | A 404 for a missing ruleset and the plan's 403 on a private repository are answers that prove nothing; before #6619 the plan's 403 failed the proof on a private repository whose plan has no rulesets. Pass `c.step` the `answered404` or `answeredPlan` option so the answer is counted apart and printed with its note |
| Checking `r.stdout` for a GraphQL NOT_FOUND read through the client's `api` | Real gh exits 1 for a GraphQL error, so `api` hands back `{ stdout: null, failure, status, error }` with gh's JSON answer at the end of `error`, and a branch that waits for `issue: null` on stdout never runs against the real client. Read the error entries from the tail of `error` (order.js's `errorEntries` and `notFoundAtIssue`), and give a fake world the real shape — exit 1, the JSON on stdout, gh's error line on stderr — never a failure that also hands back stdout: #7026's review found `listParts`'s no-such-issue branch unreachable while its tests passed on such a fake (fixed in 466708700) |
| Teaching claim-store's `classifyGhApiError` a status only the engine acts on (a deleted issue's `(HTTP 410)`) | That classifier is shared with v6's claim code, which would start reading the status differently. Map the status in claim.js's `api` (#7001: a 410 becomes `failure: null, status: 410`, an answer like a 404) and undo it in `claimStoreApi` so claim-store still sees the shape it always did, with a comment at both places |

## Reference

- Code: `plugin/bin/lib/engine/claim.js` (`CALL_PERMISSIONS`, `GIT_CALLS`, `CallNameError`, `api`, `gitEnv`, `credentialRefusal`, `claimStoreApi`, `isEngineLogin`, `engineMatcher`), `plugin/bin/lib/engine/pulls.js` (`must`, `isEngine`, `engineMatcher`), `plugin/bin/lib/issues/claim-store.js`, `tools/engine-identity-proof.js`
- Tests: `tests/bin-lib/engine/call-permissions.test.js` (`ALLOW`, the table and comparison scans), `tests/engine-identity-proof.test.js` (`ROSTER`, `PULLS_CALLS`), `tests/bin-lib/engine/engine-world.js`
- Docs: `docs/engine-setup.md` (the six permissions and the identity proof)
- Related skills: `gh-api-module-pattern` (the gh seam outside the engine; claim.js is exempt from its host rule), `bin-source-scan-conformance` (the stripper and go-red rules the call scan follows), `engine-output-path-scrubbing` (the proof's printed lines)
