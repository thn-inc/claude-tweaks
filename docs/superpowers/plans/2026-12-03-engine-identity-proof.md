# Engine Identity Proof Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the engine's GitHub client a name and a permission for every call, one test for "this actor is the engine", a defect line for a 403 the six permissions do not cover, a maintainer-side identity proof that makes every call once, and a setup document for both identity paths.

**Architecture:** `plugin/bin/lib/engine/claim.js` (the client) gains `CALL_PERMISSIONS`, a call name on `api(args, call)` and `gitEnv({ remote, call })`, `isEngine(actor)`, an `onCall` observer and a claim-store adapter. Every call site names its call. The stations compare actors only through `pulls.isEngine`. `tools/engine-identity-proof.js` drives the real client and the real modules against a named scratch repository; its tests drive it against the suite's fake world (`tests/bin-lib/engine/engine-world.js`), extended with the routes, refusals and bot spellings the proof needs.

**Tech Stack:** Node 20 (CI) / 18+, CommonJS, `node --test`, `gh api`, `git`.

**Spec:** `.claude-tweaks/pipelines/2026-12-03T081827-spec-6459/work/6459-spec.md` (record #6459); design folder `docs/superpowers/specs/2026-12-01-engine-github-credential-from-the-dispatch-hub/` (storyboard sections 2, 8, 9, 12, 13, 14, 16, 17).

## Global Constraints

- thn-inc/claude-tweaks is public: no local path, account name, e-mail, machine name or person's name in code, tests, docs or commit messages. The app slug in examples is `dispatch-hub-5098` (the storyboard's) or the fake world's `example-app`.
- Never print, log or commit a token. The proof reads the token only through the client and `identity.tokenFor`, and prints neither.
- `ENGINE_PERMISSIONS` is `plugin/bin/lib/engine/shapes.js:634` (`contents: write, issues: write, pull_requests: write, metadata: read, actions: read, checks: read`). Do not change it.
- The proof is maintainer-side: it lives under `tools/`, is not shipped (`plugin/` is the payload), and no `engine` command runs it.
- `claim.js` stays the only file under `plugin/bin/` that reads the keychain or names a token variable (`tests/bin-lib/engine/credential-scan.test.js`).
- Shell out only through the injected `exec` (`plugin/bin/lib/engine-exec/exec.js`), as today. A new source scan imports the shared comment stripper (see the repo skill `bin-source-scan-conformance`).
- Commit messages are `{Verb} {what} — {detail}`. Every commit says `refs #6459` in the body and ends with the line `Claude-Session: https://claude.ai/code/session_01QXpjcUWB21GAxk8DgL28gi`.
- Every new test is proven by reverting: the implementer reverts the production change, sees the new test fail, restores it, and quotes both runs.

## The call table (decided here; Tasks 1–5 use these exact names)

`CALL_PERMISSIONS` is a frozen object in `claim.js`: call name → `{ permission, level }`. One entry has `keychainOnly: true`. The names are the words a refusal's line shows, so they are plain phrases.

| Call name | permission: level | Made by |
|---|---|---|
| `read the engine's own account` | metadata: read, `keychainOnly: true` | `login()` keychain path, `pulls.viewerLogin` fallback |
| `read an issue` | issues: read | `client.issue` (GraphQL) |
| `read the state of an issue` | issues: read | `admit.foreignState` (GraphQL) |
| `list open issues` | issues: read | `issues.listOpenIssues` (GraphQL) |
| `read the grant history` | issues: read | `issues.grantHistory` (GraphQL) |
| `read the labels of an issue` | issues: read | `issues.issueLabels` |
| `read the history of an issue` | issues: read | `pulls.issueEvents` |
| `read the comments of an issue` | issues: read | `pulls.comments` |
| `list issues` | issues: read | `findings` (`issues?state=all`), `period.markedIssue`, `report.laneCount` |
| `search issues` | issues: read | `findings` (`search/issues`) |
| `file an issue` | issues: write | `findings`, `period.fileIssue` |
| `comment on an issue` | issues: write | `pulls.postComment`, `issues.postComment`, `claim.postComment` |
| `add a label` | issues: write | `pulls.addLabel`, `claim.ensureLabel` |
| `remove a label` | issues: write | `pulls.removeLabel`, `claim.releaseClaim` |
| `reopen an issue` | issues: write | `pulls.reopenIssue` |
| `close an issue` | issues: write | `period.closeIssue` |
| `find an open pull request` | pull_requests: read | `pulls.findOpenPull` |
| `find a merged pull request` | pull_requests: read | `period.mergedPull` |
| `read a pull request` | pull_requests: read | `pulls.pull`, `admit.localState` |
| `list the files of a pull request` | pull_requests: read | `pulls.pullFiles` |
| `read the diff of a pull request` | pull_requests: read | `pulls.pullDiff` |
| `find the pull request of a commit` | pull_requests: read | `pulls.closingPull` (`commits/{sha}/pulls`) |
| `open a pull request` | pull_requests: write | `pulls.openPull` |
| `close a pull request` | pull_requests: write | `pulls.closePull`, `issues.closePull` |
| `squash merge a pull request` | contents: write | `pulls.squashMerge` |
| `read the repository` | metadata: read | `client.defaultBranch`, claim-store's default-branch read |
| `read a file on a branch` | contents: read | `client.fileAtMain`, `pulls.proposeFileChange`'s read |
| `write a file on a branch` | contents: write | `pulls.proposeFileChange`'s PUT |
| `list branches` | contents: read | `client.listBranches` |
| `read a branch head` | contents: read | `pulls.branchHead`, claim-store's `git/ref/heads/{default}` read |
| `create a branch` | contents: write | `pulls.proposeFileChange`, claim-store's `POST git/refs` |
| `delete a branch` | contents: write | `pulls.deleteBranch` |
| `read the claim` | contents: read | claim-store's contents GET of `claims/issue-N.json` |
| `write the claim` | contents: write | claim-store's contents PUT |
| `read the claims branch` | contents: read | claim-store's `branches/claims-registry` read |
| `list releases` | contents: read | `period.releaseWith` |
| `compare two commits` | contents: read | `period.releaseWith` |
| `find the CI runs of a commit` | actions: read | `pulls.runsFor` |
| `read the result of a named job` | actions: read | `pulls.jobsOf` |
| `read the output of a failing job` | actions: read | `pulls.jobLog` |
| `read a commenter's permission` | metadata: read | `pulls.permissionOf` |
| `list the repositories a token sees` | metadata: read | `pulls.visibleRepositories` |
| `read a branch` | metadata: read | `pulls.branchProtected` |
| `read the rules of a branch` | metadata: read | `pulls.branchRules` |
| `read a ruleset` | metadata: read | `pulls.rulesetBypass` |
| `git clone` | contents: read | `workspace.cloneInto` |
| `git fetch` | contents: read | `workspace.finishCommit`, `fetchBranch`, `updateFromBase` |
| `git ls-remote` | contents: read | `workspace.commitAndPush` |
| `git push` | contents: write | `workspace.push`, `pushRevert` |

The permissions are reasoning (storyboard section 2) and the live proof settles them. Where GitHub's documentation for an endpoint disagrees, the implementer keeps the table's value and notes the endpoint in the task's report. Changing the set of six is out of scope.

## Review Focus

1. A proof that fails halfway (a call refused, an exception) still runs its cleanup, and a cleanup step that itself fails is printed as a line, not thrown. Task 5 tests a refusal in the middle of the run, then the cleanup.
2. The token never appears in the proof's stdout or stderr, nor in a refusal's line built from the `--include` replay's headers. Task 5 scans every captured output for the fake token.
3. An unknown call name fails loudly and is never swallowed as "GitHub could not be read". It throws `CallNameError`, not `GithubError`. Task 1 tests that it is not `instanceof GithubError` and that `pulls.must` lets it through.
4. `isEngine` returns false for `null`, `undefined`, `{}`, `{ login: '' }`, a login of another app's bot (`other-app[bot]`), and a person whose login merely contains the slug (`dispatch-hub-5098x`). Task 1 tests these.
5. A replay with `--include` that fails, prints no header, or prints an empty header leaves the bracketed clause out (AC12). Task 1 tests all three.

## AC coverage map

| AC clause | Task | Test |
|---|---|---|
| AC1.1 | 5 | `against the fake world it makes every call of the client once at least` |
| AC1.2 | 5 | the same test, failing for a pulls export the proof does not make |
| AC2.1 | 5 | `a refused call is named with what GitHub says it needs` |
| AC2.2 | 5 | `with every call answered it exits 0 and its last line is identity proof: green` |
| AC3.1 | 5 | `it leaves nothing behind`. Per the spec's Plan Review Clarifications, nothing the proof made stays open or live: branches deleted, labels removed, claim released, issue and pull requests closed. The one squash-merged file stays. |
| AC4.1 | 1 | `isEngine on the hub path accepts the three spellings` |
| AC4.2 | 1 | `isEngine on the keychain path is the exact login` |
| AC5.1 | 4 | `a comment by app/dispatch-hub-5098 is not an answer on the hub path` and `an issue closed by dispatch-hub-5098 is not a stop on the hub path` |
| AC5.2 | 4 | both proven red by reverting the task |
| AC6.1 | 4 | Step 4's `git grep` prints nothing |
| AC6.2 | 4 | Step 4's same command against the commit before Task 4 prints lines |
| AC6.3 | 4 | `no file of the engine compares an actor with the engine's login by itself` |
| AC7.1 | 1, 3 | `every entry names one of the six at a level the six cover` and `every GitHub call in the engine names a table entry` |
| AC8.1 | 1 | `a 403 integration refusal on a token with all six is the defect line, with what GitHub says it needs` |
| AC8.2 | 1 | `a token that lacks one of the six still gives the missing-permission line` |
| AC9.1 | 6 | the extended `engine-setup-doc.test.js` |
| AC10.1 | 6 | `the first day has twelve numbered steps in storyboard order` |
| AC11.1 | 5 | `it refuses to start and writes nothing` |
| AC11.2 | 5 | the same test's marker-and-no-card case |
| AC12.1 | 1 | `no header, a failed replay, or an empty header leaves the clause out` |
| AC12.2 | 1 | `a GraphQL answer carrying the integration refusal is the same line` |
| AC13.1 | 1, 3 | `a call under a name the table does not hold throws CallNameError`, `a call with no name throws`, `the table holds the git network calls and the identity reads` |

Waived tools/engine-sandbox-proof.js: read only, as the pattern the new proof follows (CLI seam, injected deps, relative requires); it is not changed.
Waived docs/engine-files.md: it lists no maintainer-side tools, so by the deliverable's own condition the setup document is the proof's only home.

---

### Task 1: The client's call table, named calls, `isEngine` and the defect line

**Review risk:** high (decides who counts as the engine; branches between the defect line and the missing-permission line; replays a refused call)

**Files:**
- Modify: `plugin/bin/lib/engine/claim.js`
- Test: `tests/bin-lib/engine/call-permissions.test.js` (create)
- Test: `tests/bin-lib/engine/claim.test.js` (add cases)

**Interfaces:**
- Produces (exported from `claim.js`): `CALL_PERMISSIONS`; `CallNameError`; `isEngineLogin(mine, actor, source)` (the pure predicate); `claimStoreApi(github)` (the adapter that names claim-store's calls).
- Produces (on the client from `createGithub`, and on `routeGithub`):
  - `api(args, call)`: `call` is a `CALL_PERMISSIONS` key. During this task an `undefined` call is still accepted; Task 3 makes it required.
  - `gitEnv({ remote = true, call })`: `call` is `git clone`, `git fetch`, `git ls-remote` or `git push` when `remote` is true.
  - `isEngine(actor)`: the router's form is `isEngine(actor, slug = null)`.
  - `createGithub({ ..., onCall })`: `onCall(call, outcome)` is invoked after every named call. `outcome` is `'ok'`, `'refused'` or `'failed'`. It defaults to a no-op.
- Produces (on `NoCredentialError`): the new properties `call` and `needs` (`string | null`). They are set on the defect line's error only.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/engine/call-permissions.test.js`:
- `every entry names one of the six at a level the six cover`: for each entry that is not `keychainOnly`, `ENGINE_PERMISSIONS[e.permission]` is defined. `e.level` is `'read'`, or `'write'` where the six say `'write'`.
- `the table holds the git network calls and the identity reads`: the keys include `git clone`, `git fetch`, `git push`, `list the repositories a token sees`, `read a branch`, `read the rules of a branch` and `read a ruleset`. Each of the last four is `metadata: read`.
- `a call under a name the table does not hold throws CallNameError`: a real client (built over a fake exec that answers `0`) is called with `api(['repos/acme/widgets'], 'no such call')`. It throws `CallNameError`, not `GithubError`, and no `gh` child was started.
- `gitEnv with remote and an unknown call throws CallNameError`.

In `tests/bin-lib/engine/claim.test.js` (hub mode, built over `engine-world.js`'s `world()` with `w.writeToken({ login: 'dispatch-hub-5098[bot]' })`, or the equivalent fake):
- `isEngine on the hub path accepts the three spellings`: true for `'dispatch-hub-5098[bot]'`, `'dispatch-hub-5098'`, `'app/dispatch-hub-5098'` and `{ login: 'dispatch-hub-5098', type: 'Bot' }`. False for `'boss'`, `'other-app[bot]'`, `'dispatch-hub-5098x'`, `null`, `{}` and `{ login: '' }`.
- `isEngine on the keychain path is the exact login`: the login is `engine-bot` (from `user`). True for `'engine-bot'`; false for `'engine-bot[bot]'` and `'app/engine-bot'`.
- `a 403 integration refusal on a token with all six is the defect line, with what GitHub says it needs`:
  - Setup: the first `gh api` exits 1 with stderr `gh: Resource not accessible by integration (HTTP 403)`. The replay, recognised by `--include` in its args, prints `HTTP/2.0 403 Forbidden\r\nX-Accepted-GitHub-Permissions: statuses=read\r\n\r\n{...}`.
  - Act: call `api(['repos/acme/widgets/actions/jobs/1'], 'read the result of a named job')`.
  - Assert: it throws `NoCredentialError` whose message is exactly `GitHub refused a call the six permissions do not cover (403, read the result of a named job; GitHub says it needs statuses: read). This is a defect of the engine: report it. The item waits at its checkpoint.` `err.call` is `'read the result of a named job'` and `err.needs` is `'statuses: read'`.
- `no header, a failed replay, or an empty header leaves the clause out`: three cases. Each message is `GitHub refused a call the six permissions do not cover (403, read the result of a named job). This is a defect of the engine: report it. The item waits at its checkpoint.` and `err.needs` is null.
- `a GraphQL answer carrying the integration refusal is the same line`: `api(['graphql', '-f', 'query=…', '-f', 'owner=acme', '-f', 'name=widgets'], 'list open issues')`. The exec exits 0 with stdout `{"data":null,"errors":[{"type":"FORBIDDEN","message":"Resource not accessible by integration"}]}`. Expected: the defect line with call `list open issues`. Assert the same line again with exit 1 and that stdout.
- `a token that lacks one of the six still gives the missing-permission line`: the token file's permissions are without `checks`, and the call is refused with the integration 403. Expected: the message is exactly `identity.missingText('acme/widgets', ['checks: read'])`, built in the test the way `identity.tokenFor`'s `missing` builds it.
- `onCall sees each named call and its outcome`: one ok call and one refused call give `[['read the repository','ok'],['read the result of a named job','refused']]`.
- `claimStoreApi names claim-store's calls`: through `readClaim`, `claimIssue` (with the claims branch missing, so `ensureClaimsBranch` runs) and `releaseClaim` against the fake world, `onCall` records every one of `read the claim`, `write the claim`, `read the claims branch`, `read the repository`, `read a branch head`, `create a branch`, `add a label`, `comment on an issue` and `remove a label`. No call is unnamed.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/claim.test.js`
Expected: FAIL. `CALL_PERMISSIONS` and `isEngine` are undefined, and the defect message lacks the call name.

- [ ] **Step 3: Implement in `claim.js`**

- `CALL_PERMISSIONS`: the table above, frozen, each value frozen.
- `class CallNameError extends Error` (`name = 'CallNameError'`). It is thrown by `named(call)` when `call` is a string that is not a key. In this task `undefined` passes; Task 3 makes it throw.
- `api(args, call)`: run `named(call)`, then the existing body. After the call, `onCall(call, 'ok' | 'refused' | 'failed')`, where `refused` is a thrown `NoCredentialError` (rethrown after the notify).
- For `graphql` args, `api` also treats an error entry with type FORBIDDEN and the exact message `Resource not accessible by integration` (`errorEntries(stdout)`) as the integration 403. This holds on exit 0 and on exit 1.
- `credentialRefusal({ status, picked, what, args })`, on the hub 403 with `picked.missing` empty:
  - Replay `args` once through `exchange` with `--include`. Remove `--paginate`, `--slurp`, and `-q` or `--jq` together with its value. A refused call changed nothing on GitHub, so the replay is safe.
  - Find the header line `/^x-accepted-github-permissions:\s*(.*)$/im` in the replay's stdout. Render its value with each `=` as `: `, trimmed. An empty value, no line, or a replay that throws or exits 0 means no clause.
  - `what` becomes the call name; for an unnamed call it stays the path, as today.
  - The returned error carries `call` and `needs`.
  - `issue()` passes `'read an issue'` and its own args.
- `gitEnv({ remote = true, call })`: when `remote`, run `named(call)` and require one of the four git names (else `CallNameError`). The `picked` property also carries `call`.
- `isEngineLogin(mine, actor, source)`:
  - `actor` is a string or `{ login }`; an empty or missing login is false.
  - On the hub path, normalise both logins (strip a leading `app/` and a trailing `[bot]`), then compare.
  - On the keychain path, compare the logins exactly.
- `client.isEngine(actor)` is `isEngineLogin(login(), actor, source())`. `routeGithub`'s `isEngine(actor, slug = null)` routes to `forSlug(slug).isEngine(actor)`.
- `claim.js`'s internal helper becomes `must(what, args, call, { allow404 } = {})`, so every internal call site carries its name as a literal argument.
- `login()`'s keychain read passes `read the engine's own account`. `defaultBranch` passes `read the repository`. `fileAtMain` passes `read a file on a branch`. `listBranches` passes `list branches`. `ensureLabel` passes `add a label`. `postComment` passes `comment on an issue`. `releaseClaim`'s DELETE passes `remove a label`.
- `claimStoreApi(github)` returns `(args) => github.api(args, nameOf(args))`. `nameOf` maps:
  - a GET of `/contents/claims/` to `read the claim`
  - a PUT of `/contents/claims/` to `write the claim`
  - `/branches/claims-registry` to `read the claims branch`
  - `repos/{slug}` with `.default_branch` to `read the repository`
  - `/git/ref/heads/` to `read a branch head`
  - a POST of `/git/refs` to `create a branch`
  - anything else to `CallNameError`
  
  Every `{ ghApi: github.api }` in this file becomes `{ ghApi: claimStoreApi(github) }`.
- Export `CALL_PERMISSIONS`, `CallNameError`, `isEngineLogin` and `claimStoreApi`.

- [ ] **Step 4: Run the tests to verify they pass, and the engine suites still pass**

Run: `node --test tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/credential-fault.test.js tests/bin-lib/engine/credential-scan.test.js tests/bin-lib/engine/pulls.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/claim.js tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/claim.test.js
git commit -m "Add the client's call table, named calls and isEngine — the defect line names the call and what GitHub says it needs"
```

### Task 2: Name the calls of `pulls.js`, `issues.js` and `workspace.js`

**Files:**
- Modify: `plugin/bin/lib/engine/pulls.js`
- Modify: `plugin/bin/lib/engine/issues.js`
- Modify: `plugin/bin/lib/engine/workspace.js`
- Test: `tests/bin-lib/engine/pulls.test.js`
- Test: `tests/bin-lib/engine/workspace.test.js`

**Interfaces:**
- Consumes: `api(args, call)`, `gitEnv({ remote, call })`, `client.isEngine` (Task 1).
- Produces:
  - `pulls.must(github, what, args, call)`: the name is the fourth argument.
  - `pulls.isEngine(github, slug, actor) -> boolean`, which calls `github.isEngine(actor, slug)` and throws a `TypeError` when `github.isEngine` is not a function. It has no fallback: a fake that lacks it is a test defect.
  - Each `pulls` and `issues` export passes its call name from the table.
  - `workspace.git({ ..., remote, call })` passes `call` to `gitEnv`.

- [ ] **Step 1: Write the failing tests**
- `pulls.test.js`, `every pulls call passes its call name`: a routed fake `api(args, call)` records `call` for one invocation of each pulls export that calls GitHub. The recorded names equal the table's "Made by" column for pulls, e.g. `jobsOf` gives `read the result of a named job` and `proposeFileChange` gives `find an open pull request`, `read a branch head`, `create a branch`, `read a file on a branch` and `write a file on a branch`.
- `pulls.test.js`, `isEngine asks the client`: `pulls.isEngine({ isEngine: (a, s) => a === 'x' && s === 'acme/widgets' }, 'acme/widgets', 'x')` is true. Without `isEngine` it throws `TypeError`.
- `workspace.test.js`, `each remote git call names itself`: a fake github whose `gitEnv({ remote, call })` records `call`. A clone, a push, an ls-remote and a fetch through `create`, `push`, `commitAndPush` and `finishCommit` record `git clone`, `git push`, `git ls-remote` and `git fetch`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/pulls.test.js tests/bin-lib/engine/workspace.test.js`
Expected: FAIL after Step 1. The recorded call is `undefined`.

- [ ] **Step 3: Implement**
- In `pulls.js`, `must` gains `call` and every export passes its name; `viewerLogin`'s fallback passes `read the engine's own account`.
- In `issues.js`, every call passes its name.
- In `workspace.js`, `git()` takes `call` and passes `gitEnv({ remote, call })`, and each remote call site passes its git name.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit** — subject: `Name every call of pulls, issues and the workspace — each passes its CALL_PERMISSIONS key`.

### Task 3: Name the remaining call sites and require a name

**Files:**
- Modify: `plugin/bin/lib/engine/admit.js`
- Modify: `plugin/bin/lib/engine/findings.js`
- Modify: `plugin/bin/lib/engine/period.js`
- Modify: `plugin/bin/lib/engine/report.js`
- Modify: `plugin/bin/lib/engine/claim.js` (`named(undefined)` now throws)
- Test: `tests/bin-lib/engine/call-permissions.test.js`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: no unnamed call is left. `api(args)` with no name throws `CallNameError`, and so does `gitEnv({ remote: true })` with no call.

- [ ] **Step 1: Write the failing tests** (in `call-permissions.test.js`)
- `every GitHub call in the engine names a table entry`: a source scan with the shared comment stripper over `plugin/bin/lib/engine/*.js` and `plugin/bin/engine.js`.
  - For every `.api(`, `must(` and `apiJson(` call it finds the matching `)` (bracket-depth matcher), splits the top-level arguments, and requires at least one of them to be a quoted literal that is a `CALL_PERMISSIONS` key. The position varies: `api(args, call)`, `pulls.must(github, what, args, call)`, `claim.js`'s `must(what, args, call, opts)`.
  - For `gitEnv({` with `remote` not `false`, it requires the `call:` property to be such a literal.
  - The definitions of `must` and `api` themselves are not calls; the matcher skips `function must(` and the client's `api(args, call) {` definition.
  - The positions `claimStoreApi`'s own `github.api(args, nameOf(args))` and the router's forwarding `api(args, call)` are listed by file and function name in an allow list.
  - An offender's file and line is reported. A floor of at least 40 matched sites guards against a matcher that matches nothing.
- `every table entry is made somewhere`: each key appears as a literal in some scanned file (claim-store's names inside `claimStoreApi`'s map).
- `the scan's matcher goes red`: a self-test runs the same scan over an in-memory source with `github.api(['x'])` (no name) and with `github.api(['x'], 'no such call')`, and expects two offenders.
- `a call with no name throws`: a real client's `api(['repos/acme/widgets'])` throws `CallNameError`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/call-permissions.test.js`
Expected: FAIL, with offenders in `admit.js`, `findings.js`, `period.js` and `report.js`, and the unnamed call not throwing.

- [ ] **Step 3: Implement**: name each remaining site per the table.
  - `period.js`'s `apiJson` and `readJson` pass names through.
  - `report.js` passes `list issues`.
  - `admit.foreignState` passes `read the state of an issue`, and `localState`'s pulls read passes `read a pull request`.
  - `named(undefined)` throws.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/ tests/engine-sandbox-proof.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit** — subject: `Require a call name on every GitHub call of the engine — a standing scan holds every site to the table`.

### Task 4: Every actor comparison goes through `isEngine`

**Review risk:** high (rewrites who counts for answers, grants and stops)

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js`
- Modify: `plugin/bin/lib/engine/holds.js`
- Modify: `plugin/bin/lib/engine/merge.js`
- Modify: `plugin/bin/lib/engine/accept.js`
- Modify: `plugin/bin/lib/engine/take-out.js`
- Test: `tests/bin-lib/engine/answers.test.js`
- Test: `tests/bin-lib/engine/call-permissions.test.js` (the standing comparison scan)

**Interfaces:**
- Consumes: `pulls.isEngine(github, slug, actor)` (Task 2).
- Produces: `answers.answerBatch(all, cp, mine)` and `accept.verdictFromLabels`/`labelVerdict(…, mine)` take a predicate `mine(actor) -> boolean` in place of the login `me`. `replier` may keep recording its own posted comment's login, but tests it with `mine`.

- [ ] **Step 1: Write the failing tests**
- `answers.test.js`, `a comment by app/dispatch-hub-5098 is not an answer on the hub path`: a hub-mode world whose token login is `dispatch-hub-5098[bot]` holds an open question. A comment `/answer go` by `app/dispatch-hub-5098` with type `Bot`, and the same comment by `dispatch-hub-5098` (the form without `[bot]`), give no answer and no reply.
- `answers.test.js`, `an issue closed by dispatch-hub-5098 is not a stop on the hub path`: the issue's `closed` event actor is `dispatch-hub-5098`. The hand-action read gives no `stop`. Locate the reader through `handAction`'s `issueEvents` read; if the closing read is `merge.closedByOther`, put this test in `merge.test.js` instead and list that file in the commit.
- Prove both by reverting: against the comparisons as they are before this task, both tests fail (AC5).
- `call-permissions.test.js`, `no file of the engine compares an actor with the engine's login by itself`: the scan strips comments from every `plugin/bin/lib/engine/*.js` except `claim.js`, then searches for `/(===|!==)\s*(pulls\.)?(viewerLogin\(|me\b)/` and `/\b(viewerLogin\([^)]*\)|\bme)\s*(===|!==)\s*(?!null\b|undefined\b)/`. A null check such as `loop.js`'s login cache (`if (me === null) …`) is not an actor comparison. It expects no hit. A self-test runs it on `c.login === me`, `x.login !== pulls.viewerLogin(g, s)` and `me === c.login`, expecting three hits, and on `if (me === null)`, expecting none.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/call-permissions.test.js`
Expected: FAIL after Step 1. The bot comment is read as an answer, and the scan finds hits in `answers.js`, `holds.js`, `merge.js`, `accept.js` and `take-out.js`.

- [ ] **Step 3: Implement**: replace each comparison the survey lists with `pulls.isEngine(s.github, s.slug, actor)` or with the `mine` predicate:
  - `answers.js`: 140, 160–163, 178, 181, 203–205, 330–333, 374–378
  - `holds.js`: 95–96, 108–110
  - `merge.js`: 112
  - `accept.js`: 178–179, 220, 237, 343–346, 379
  - `take-out.js`: 75, 108–109
  
  The `type !== 'User'` rules (`answers.js:81`, `facts.js:49`) stay as they are. Fakes that lack `isEngine` get one in their test file.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/`
Expected: PASS (0 failures).
Then run `git grep -n -P '(===|!==) *(pulls\.)?(viewerLogin\(|me\b)' -- plugin/bin/lib/engine/answers.js plugin/bin/lib/engine/holds.js plugin/bin/lib/engine/merge.js`
Expected: no output (AC6). Before this task, the same command run against the commit before Task 4 prints the lines.

- [ ] **Step 5: Commit** — subject: `Move every own-actor comparison to isEngine — the bot's three spellings are never an answer or a stop`.

### Task 5: The fake world's proof routes and `tools/engine-identity-proof.js`

**Review risk:** high (ordered real writes behind start checks, CI polling with a timeout, cleanup after a failure partway through)

**Files:**
- Modify: `tests/bin-lib/engine/engine-world.js` (additive; existing tests unchanged)
- Create: `tools/engine-identity-proof.js`
- Create: `tests/engine-identity-proof.test.js`

**Interfaces:**
- Consumes: `createGithub({ ..., onCall })`, `CALL_PERMISSIONS`, `isEngine`, `NoCredentialError.call/.needs` (Task 1); every named module call (Tasks 2–3); `identity.read`, `identity.tokenFor`, `paths.readRepositories`, `shapes.parseProjectCard` (existing; the implementer confirms each name in `identity.js`, `paths.js` and `shapes.js`).
- Produces: `node tools/engine-identity-proof.js {owner/name}`, with exit 0 for green, 1 when a call failed, and 2 when it could not start. Exports `run(argv, deps) -> Promise<number>`, `startCheck(deps) -> { ok: true } | { ok: false, reason }`, `GROUPS`, `SCRATCH_MARKER = '.engine-scratch'`, `SCRATCH_WORKFLOW = 'engine-scratch.yml'`, `SCRATCH_JOB = 'scratch'` and `SCRATCH_FAIL_FILE = 'engine-scratch-fail'`.

**Fake world additions** (opt-in, default off, so existing tests stay unchanged):
- `w.realReads = true`: `makeGithub` leaves the real `issue`, `fileAtMain` and `listBranches` in place. Routes are added for `ISSUE_QUERY`, the contents GET of any main-branch file in `w.files`, and `git/matching-refs/heads/…`.
- New routes:
  - `pulls?state=closed`
  - `commits/{sha}/pulls`
  - `releases`
  - `compare/{a}...{b}`
  - contents GET and PUT on a branch for non-claim files
  - `POST git/refs`
  - `-H Accept: application/vnd.github.diff` (a diff text)
  - `repos/{s}` honouring `-q .default_branch`
  - `search/issues`
  - `issues?state=all`
- `w.refuse = { call: /regex on the path/, needs: 'statuses=read' | null }`: a matching call exits 1 with stderr `gh: Resource not accessible by integration (HTTP 403)`. A matching replay carrying `--include` prints the status line and, when `needs` is set, an `X-Accepted-GitHub-Permissions: {needs}` header.
- `w.botSpellings = true` (hub mode): the engine's own acts are recorded with the token's login spelled per interface. REST comments and issue events use `example-app[bot]`. A GraphQL `timelineItems` actor uses `example-app`. A closed event made through `PATCH issues/N` uses `app/example-app`.

**The proof**:
- `run` refuses to start (exit 2, no write) unless `startCheck` passes. The checks are:
  - the hub is chosen and its file is valid;
  - the slug is on `repositories.json`;
  - `identity.tokenFor` returns a token for it;
  - the default branch holds `SCRATCH_MARKER`, read with `fileAtMain`;
  - the card at `.claude-tweaks/project-card.yml` is either absent, or read and parsed with `engine: off`.
  
  A card that says `on`, or a card or marker read that throws, refuses the start. A refusal prints one line `identity proof: cannot start: {reason}`.
- The first line printed is `github: {login} · token from the hub · good for {N} min`. `N` is whole minutes to `expiresAt`. The token is never printed.
- `GROUPS` is an ordered array of `{ title, run(ctx) }`. Their titles are the storyboard's groups:
  - `read the card, an issue and its history`
  - `label, comment and ask a question`
  - `write and release a claim`
  - `clone, push a branch and open a pull request`
  - `find its CI run, read a named job and a failing job's output`
  - `read a commenter's permission, for the bot and for a person`
  - `read the rules on the default branch`
  - `close a pull request`
  - `squash merge one and close its issue`
  - `the remaining calls of the client`
  
  The last group covers every other `CALL_PERMISSIONS` entry, made through the module function that owns it, or through `github.api(args, call)` where only period, findings or report owns it.
- Each group prints one line: `  {title padded to 44}{ok}/{made} ok`, or `FAILED: {call}: {403. GitHub says the call needs X, which is not one of the six. | the error's one line}`.
- The CI groups:
  - Push branch `engine-identity-proof/{stamp}-red` with `SCRATCH_FAIL_FILE` added, open its pull request, and poll `runsFor(SCRATCH_WORKFLOW)` up to `deps.ciTimeoutMs` (default 15 min). Use `deps.sleep` between polls.
  - Read `jobsOf` for the `SCRATCH_JOB` result, and read `jobLog` of the failing job.
  - Close that pull request. A second branch `…-green` adds `engine-identity-proof/{stamp}.txt` to a pull request, which is squash merged and closes the proof's issue (`Closes #N` in its body).
- The person for the permission read is `--person {login}` when given, else the slug's owner. A 404 (not a collaborator) counts as answered, not refused.
- The proof plants its own issue (`file an issue`) and the labels it reads.
- The own-acts line: for a comment, a close and a label the proof made, read back through `comments`, `issueEvents` and `grantHistory`, `github.isEngine(actor)` is true for each spelling seen. It prints `  the engine knows its own acts            a comment, a close and a label it made, in every spelling GitHub gave ({spellings joined with ", "})`. A false gives `FAILED: {spelling} is not taken for the engine`.
- Cleanup runs in `finally`, whatever failed:
  - close the proof's open pull requests;
  - delete its branches;
  - remove the labels it added;
  - release its claim;
  - close its issue if still open.
  
  A cleanup step that fails prints `  cleanup: {what} failed: {one line}` and makes the exit 1.
- The last line is `identity proof: green` (exit 0), or `identity proof: {N} call(s) failed: {names}` (exit 1).
- `deps` are `{ argv, env, stdout, stderr, now, sleep, exec, dir (the engine's folder), createGithub, workspaceRoot (a temp dir for the clone), ciTimeoutMs }`. `realDeps()` takes the engine folder the way `engine.js` does, with `paths.js`'s resolver.

Proof(auth): `node --test tests/engine-identity-proof.test.js` shows the proof exits 2 and makes no GitHub write (`w.writes` empty) when the hub is not chosen, when the repository is not on the list, when no usable token file is there, when `.engine-scratch` is missing or unreadable, or when the card says `engine: on` or cannot be read. It also shows that no run's stdout or stderr, green, refused or halfway-failed, contains the token file's token.

Proof(irreversible-side-effect): the same suite shows the proof's first write comes only after every start check passed on a repository carrying the `.engine-scratch` marker with an absent or `engine: off` card. After a green run, and after a run refused halfway, the fake world holds no open issue, open pull request, branch, label or live claim that the proof made. Its one lasting change is the squash merge of its own `engine-identity-proof/{stamp}.txt` into the scratch repository.

- [ ] **Step 1: Write the failing tests** in `tests/engine-identity-proof.test.js`. Each runs `run([SLUG], deps)` over a hub-mode world with `w.realReads = true`, `w.botSpellings = true`, `w.files` holding `.engine-scratch`, an `autoCi` run, and captured output.
- `against the fake world it makes every call of the client once at least` (AC1): the names `onCall` saw are a superset of every `CALL_PERMISSIONS` key without `keychainOnly`. The test also names every exported function of `pulls.js` that calls GitHub, i.e. every export but `must`, `json`, `lastClosed` and `isEngine`, each through its call name.
- `with every call answered it exits 0 and its last line is identity proof: green` (AC2).
- `a refused call is named with what GitHub says it needs` (AC2): with `w.refuse = { call: /actions\/runs\/\d+\/jobs/, needs: 'statuses=read' }`, the exit is 1, a line contains `read the result of a named job` and `GitHub says the call needs statuses: read`, and the last line names the call.
- `it leaves nothing behind` (AC3): after a green run and after the refused run above, there is no open issue the proof filed, no open pull request, no `engine-identity-proof/` branch on the bare repository, no label it added, and the claim blob is a tombstone.
- `it refuses to start and writes nothing` (AC11): seven cases, each exit 2 with `w.writes` empty:
  - the marker is missing;
  - the marker read fails, via `w.refuse` on the marker path;
  - there is no token file for the slug;
  - the card says `engine: on`;
  - the card read fails, via `w.refuse` on the card path;
  - the slug is not on the list;
  - the hub is not chosen.
  
  With the marker and no card, the proof starts.
- `the engine knows its own acts in every spelling` (deliverable 2): the own-acts line names `example-app[bot]`, `example-app` and `app/example-app`.
- `no output holds the token`: `HUB_TOKEN` is absent from every captured stdout and stderr in the tests above.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/engine-identity-proof.test.js`
Expected: FAIL (`Cannot find module '../tools/engine-identity-proof'`).

- [ ] **Step 3: Implement**: first the world additions, then the proof as specified above. Require plugin modules through `../plugin/bin/lib/engine/...`, as `tools/engine-sandbox-proof.js` does.

- [ ] **Step 4: Run to verify they pass, and the engine suites stay green**

Run: `node --test tests/engine-identity-proof.test.js tests/bin-lib/engine/`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit** — subject: `Add the engine's identity proof — every call of the client once, the engine's own acts in each spelling, cleanup on any failure`.

### Task 6: Rewrite `docs/engine-setup.md` for both identity paths and the first day

**Files:**
- Modify: `docs/engine-setup.md`
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js`

`docs/engine-files.md` lists no maintainer-side tools (survey section 8), so per the deliverable the setup document is the proof's only home, and `engine-files.md` is not changed.

- [ ] **Step 1: Write the failing test**: extend the required headings with:
  - `## A machine with no hub`
  - `## The Dispatch app`
  - `## Enrolling a repository on the hub`
  - `## A push GitHub refuses`
  - `## Items that cannot be finished`
  - `## Taking a machine off`
  - `## The first day`
  
  Keep the existing four headings and the personal-content scan. Add `the first day has twelve numbered steps in storyboard order`: the section's ordered list has exactly 12 items. Item 5 contains `sandbox proof`, item 7 contains `engine identity hub`, item 10 contains `tools/engine-identity-proof.js`, item 11 contains `engine once`, and item 12 contains `engine: on`. Add `the identity section says nothing under the app's login is an answer or a grant`: the section contains `never an answer or a grant`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/engine/engine-setup-doc.test.js`
Expected: FAIL after Step 1 (the new headings are missing).

- [ ] **Step 3: Write the document**. Keep the existing sections' facts (weights, baseline, switching the loop on, the sandbox proof). The new and rewritten sections:
- **The engine's GitHub identity**: the hub path first, from storyboard sections 1, 2, 5 and 13: the choice (`engine identity hub`), what the agent brings, what the token may do (the six), and what `engine status` shows. Then the sentence that nothing done under the app's login is ever an answer or a grant, whoever did it (the engine, the hub, a run the hub started, another machine's engine). The permission GitHub reports for the bot may be `admin` and nothing rests on it.
- **A machine with no hub**: storyboard section 14. The fixed keychain token `claude-tweaks-engine-github`, and the loop does not run under a login with admin rights.
- **The Dispatch app**: what is installed where. The token never carries administration, workflows or variables.
- **Enrolling a repository on the hub**: the repository is enrolled on the hub, and `engine check` or `engine once` is typed in its checkout.
- **A push GitHub refuses**: storyboard section 9, in its four facts. The identity is not given the right. The item is ended by removing its grant. Its work is only in `items/{item}/work`, so copy it from there first. Until then the item holds its repository's one place.
- **Items that cannot be finished**: release the claim by hand and remove the item's folder.
- **Taking a machine off**: storyboard section 12.
- **The identity proof**, a subsection under "The first day":
  - the scratch repository: private, enrolled, on the list, an empty `.engine-scratch` at the root of the default branch;
  - the workflow `.github/workflows/engine-scratch.yml`, whose job `scratch` fails when the pushed commit holds `engine-scratch-fail`, with a minimal example;
  - how to run it, its output, and what a refused call's line means.
- **The first day**: storyboard section 16's twelve steps verbatim in order, as a numbered list.

No person, account, machine or local path appears. The app slug `dispatch-hub-5098` is fine.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit** — subject: `Rewrite the engine setup document for both identity paths — the first day in twelve steps, the identity proof, a refused push`.
