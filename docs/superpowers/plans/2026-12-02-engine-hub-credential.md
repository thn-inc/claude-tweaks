# Engine hub credential (#6457) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The engine's one GitHub client picks its token before every `gh` call and every network `git` call: from the hub's token file for that repository when `github-identity.json` says `hub`, from the keychain item otherwise, and it never falls back from one to the other.

**Architecture:** A new module, `plugin/bin/lib/engine/identity.js`, reads the identity file, the token files and the agent's report and turns every "no token" case into one reason with its words. `claim.js`'s `createGithub` becomes a client for one repository (`{ host, slug, dir }`) that asks `identity.tokenFor` per call on the hub path and throws `NoCredentialError` (now carrying `cause`, `agent`, `failedExpiresAt`) for no token, a 401 and the "Resource not accessible by integration" 403. A command that looks at several repositories gets a router (`claim.routeGithub`) that keeps one client per repository. The item runner already turns `NoCredentialError` into a setup wait; it now writes `cause`/`agent` on the event, keeps the failed expiry in `waiting.json`, and does not try the step again while the token file still holds the token that failed.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's injected `exec` (`plugin/bin/lib/engine-exec/exec.js`), the fake world `tests/bin-lib/engine/engine-world.js`.

**Spec:** `.claude-tweaks/pipelines/2026-12-02T142023-spec-6457/work/6457-spec.md` (record #6457). Design: `docs/superpowers/specs/2026-12-01-engine-github-credential-from-the-dispatch-hub/design.md` and `storyboard.md` (sections 1, 4, 5, 7, 8, 14 hold the words of every line printed here).

**Scope keywords:** createGithub, NoCredentialError, tokenFor, github-identity.json, github-tokens, report.json, routeGithub, viewerLogin, gitEnv, checkGit, waitFor, waitSetup, startWait, failedExpiresAt, credentialHold, makePicker, makeRepoGate, listCandidates, statusLines, SETUP_REMEDIES, identityCommand, awaitToken, addRepository, laneCount, render

**Premise-refs:** `plugin/bin/lib/issues/claim-store.js` (classifyGhApiError, lines 185-196), `plugin/bin/lib/engine/claim.js`, `plugin/bin/lib/engine/shapes.js` (validateGithubIdentity 608, validateGithubToken 638, permissionsBeyond 661, permissionsMissing 668, validateGithubTokenReport 701, WAIT_AGENT 257)

## Verified premises (spec Gotchas marked "verify at build")

1. **Construction sites know their repository — reversed in part.** The spec's line numbers are stale; the sites today are `plugin/bin/engine.js:117` (realDeps), `:246` (workLoop `githubFor(repo)`: knows it), `:383` (pauseLinesOf: `answersWaiting` hands each item's repo), `:397` (postMissingComment: the pause's item names it), `:452` (status: several repositories), `:475` (check: knows it), `:497`/`:503` (period: several repositories), `plugin/bin/lib/engine/report.js:662` (`githubFor(slug)`: knows it), and one the spec did not list, `plugin/bin/lib/engine/loop.js:339` (one client per loop cycle, handed to `listCandidates`, the repo gate and the old merge check: several repositories). Status, period and the loop pass one `github` deep into helpers that loop over repositories, so they get a router (`claim.routeGithub`) that makes one client per repository on first use, keyed by the slug each call names; their helpers keep their signatures.
2. **`gh api`'s 401 and the integration 403 are distinguishable without `--include` — confirmed, with one addition.** Probed live with a fake token (`gh api --hostname github.com repos/{a public owner/name}` and a GraphQL call): exit 1, stderr `gh: Bad credentials (HTTP 401)\n` for both. `classifyGhApiError` (`claim-store.js:193-194`) returns `{ failure: 'permission-denied', status: 401 }` for it. A REST 403 is `{ failure: 'permission-denied', status: 403 }` for every 403 that is not a rate limit, so the integration 403 is told apart by gh's stderr line, which `api()` already holds (`r.stderr`). The addition: GitHub's GraphQL interface answers that 403 inside a 200, which `gh` prints as `gh: Resource not accessible by integration` with no `(HTTP 403)` and `classifyGhApiError` classes as `network-failure`; and `issue()`'s `issueFailure` (`claim.js:166-186`) reads it as a `FORBIDDEN` error entry. Both are matched on stderr or on the error entry's `message`, never on stdout text (which can carry an issue body). Not probed live: no token that draws "Resource not accessible by integration" exists before the hub's part ships; the identity proof (part 7) makes that call. **This is a downgraded verification**: the 403 fixtures are shape-only.
3. **One place where a waiting item is taken up again — reversed.** There are three: `engine.js`'s `nextItem` (an item with a checkpoint, gated by `loop.cooling`, `engine.js:303-307`), the loop's picker (`makePicker.pick` / `ended`, `loop.js:184-213`, which cools a not-named item's non-stay-up wait for thirty minutes), and `engine once` naming the item again. All three end in `runItem`. So the rule is one function, `credentialHold(s)` in `run-item.js`, called once at `runItem`'s start before anything else; and the picker's `ended` does not cool a credential wait on the hub path (`retryCredential`), so the first pass after the file changes reaches `runItem`.

Rollout (the token files and the report have another producer, cc-router's agent, shipped separately): until that agent is on the machine there is no `report.json`, so `engine identity hub` refuses with the "has never reported" line and changes nothing, and a machine where nothing was chosen keeps the keychain path exactly as today. Nothing here can turn the hub path on before the agent writes its report; the order is storyboard section 16's.

Probe also run: `git ls-remote` against github.com with a refused token in the engine's header env (`GIT_TERMINAL_PROMPT=0`, `credential.helper=` empty, `core.askPass=` empty) exits 128 with stderr `fatal: could not read Username for 'https://github.com': terminal prompts disabled\n` (a public and a missing repository alike). That string is the fixture for git's authentication failure.

## Global Constraints

- Every printed line below is the storyboard's wording; `{repo}` is `owner/name`, `{hh:mm}` is `files.hhmm(iso)`, `{login}` the token file's `login`. No real token, path, account, e-mail or person in any committed file: fixtures use `example-hub-token-not-real-0001` / `…0002`, login `example-app[bot]`, repositories `acme/widgets` / `acme/gadgets`.
- Times: token usable only with `expiresAt - now >= 2 * 60 * 1000`; report fresh while `now - writtenAt < 3 * 60 * 1000`; the wait for a token or a report polls once a second (`sleep(1000)`) for at most `90 * 1000` ms of the injected clock.
- The keychain is read only by `claim.js`'s keychain path. On the hub path no `/usr/bin/security` call is made by any GitHub call; the only `security` call there is `claim.keychainHolds` (`find-generic-password -s <service>` without `-w`, which never reads the secret), made only by `engine identity hub` and `engine status`.
- `credential-scan.test.js`: only `lib/engine/claim.js` may name `find-generic-password`, `KEYCHAIN_SERVICE`, `GH_TOKEN` or `GITHUB_TOKEN`. So every line that names the keychain item (`claude-tweaks-engine-github`) is built in `claim.js` and exported as text (`claim.KEYCHAIN_TEXT`), never by another file reading the constant.
- `plugin/bin/engine.js` is being edited by a release and sibling parts: every edit there is additive (a new VERBS row, a new helper call, a changed argument object); no reformatting, no moved code.
- `identity.js` never requires `claim.js` (`claim.js` requires it); the `identity` verb gets `keychainHolds` as a dependency from `engine.js`.
- Path-guard scan: no `fs.existsSync`/`fs.realpathSync` under `plugin/bin/`; read files with `files.readText` (it refuses links and non-files), stat with `fs.lstatSync`.
- Windows: the engine's credential is macOS-only (`platform !== 'darwin'` is `NoCredentialError` on both paths, as the keychain path is today); tests pass `platform: 'darwin'`. File-mode tests skip on win32 (`{ skip: process.platform === 'win32' && 'file modes are POSIX' }`).
- Governing skills, quoted:
  - `engine-output-path-scrubbing`: "`waitFor` scrubs twice from the same input: `s.scrub` for the event, `s.sayScrub` for the line. Text that a caller already passed through `s.scrub` reaches the terminal as `<engine folder>/...`, and the person cannot act on it. `failure` in `plugin/bin/lib/engine/run-item.js` therefore hands `waitSetup` `faultText(err)`, not its own scrubbed `text`. A new caller of `waitFor` or `waitSetup` does the same."
  - `engine-crash-and-signal-tests` (the loop's token gate is a loop-level gate that writes waits): "**Cache after the write.** A verdict is cached only once its `startWait`/`endWait` calls return, so a failed write leaves nothing cached and the next ask reads again." / "**Let `startWait`'s `written` decide the line.** The scope key makes a repeat after a restart write no second event, so print only when `written` is true." / "**Answer from memory for what the gate has dropped.** … Keep a forgotten set that answers false until the list names the repository again."
  - `engine-crash-and-signal-tests`: "Ask `await stopped(signal)` (`plugin/bin/lib/engine/item-state.js`), which takes two whole event loop turns (`setImmediate`) first: before each phase, before each launch, and before anything is called a fault of the setup." (`failure` keeps doing this before the credential wait.)
  - `gh-api-module-pattern`: "Tests never touch real `gh`: fake runners branch on the `args` shape … and `throw new Error('unexpected ' + args.join(' '))` on anything unhandled — a wrong endpoint fails loudly instead of passing silently. Record values inside the runner, assert after it returns". And: "`lib/engine/claim.js` (exempt by name, #6384: the engine may not load a module that loads `child_process`, so it passes `--hostname` on every call and the host in that call's env)" — `identity.js` and every new code path keep that: no `child_process`, every child through the injected `exec`.
  - `windows-checkout-test-parity`: "Take `platform` and `env` as parameters, never stub `process.platform`".
  - `bin-source-scan-conformance`: "raw text reads in new suites (`readText`), … a chmod denial case with its own skip condition (`chmodDenialSkip` from `tests/helpers/root.js`) … Before a task that adds a `plugin/bin` module is called done, run the impact-selected set (`npm test`), not only the module's suites". New suites read text through `readText` from `tests/helpers/read-skill.js`.
  - `versioned-contract-release-fixture`: "`tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit." No shape in `shapes.js` changes here (the four shapes and `cause`/`agent` shipped with #6456); only `waiting.json`'s record, the engine's own file, gains a key, and its row in `docs/engine-files.md` says so (Task 5).
  - `lock-race-test-seam`, `station-event-producer-addition`, `regex-scan-linearity`: none apply — no lock or compare-and-swap changes, no station-events file, and the two new regexes are fixed literals with one `.*` over gh's one stderr line.

## Review Focus

1. A call through a router that names no repository (`gh api user`, a search) on the hub path: a `NoCredentialError` naming that the call named no repository, never a keychain read. Test in Task 4.
2. A token file that is a symlink, a directory or unreadable: the general "cannot be used" line, never a raw fs error thrown out of `engine status`. Test in Task 1.
3. A `report.json` that does not validate: read as no report (`silent`, the "never reported" words), never a crash. Test in Task 1.
4. "Resource not accessible by integration" inside an issue's body on a GraphQL answer's stdout is not a credential fault; only gh's stderr line or a `FORBIDDEN` error entry's `message` is. Test in Task 6.
5. Two repositories on the list whose token files were swapped (each names the other): both refused as "names another repository", and neither client sends the other's token. Test in Task 1 and Task 4.

## Task order and dependencies

Tasks run in the order numbered (several edit the same files). Interface dependencies (a task consumes what another produces) are at most three deep: 1 → 4 → 6/7/8/9/10/11/12.

| Task | Consumes | Files it shares with an earlier task |
|---|---|---|
| 1 identity readers | — | — |
| 2 refused-push suffix | — | — |
| 3 admin remedy | — | — |
| 4 the client per call | 1 | claim.js (1) |
| 5 credential waits | 1 | item-state.js, run-item.js, run-item.test.js (2) |
| 6 401 and 403 | 4 | claim.js, claim.test.js, workspace.js (4) |
| 7 one case per step | 4, 5 | claim.js (6) |
| 8 a client per repository | 4 | — |
| 9 engine identity | 1, 4 | identity.js (1), engine.js (8), engine-cli.test.js (8) |
| 10 engine status | 1, 4 | engine.js (9), status.test.js (3) |
| 11 check and once | 1, 4 | engine.js (10) |
| 12 the loop | 1, 4, 5 | loop.js (8), loop-setup.js, loop.test.js (3) |
| 13 engine report | 1 | report.js (8) |
| 14 verification | the tree | — |

## Coverage map

| Spec item | Task(s) |
|---|---|
| Deliverable: the choice (`engine identity hub|keychain`, five refusals) | 9 |
| Deliverable: the pick per call, the closed rule, missing permission used | 1, 4 |
| Deliverable: read per call, every token scrubbed | 4 |
| Deliverable: the login | 4, 8 |
| Deliverable: the fault (no token, 401, integration 403, keychain path, git auth) | 1, 6 |
| Deliverable: after a 401 / the 403; try-again rule; failed expiry in `waiting.json` | 5, 6, 12 |
| Deliverable: the 90 seconds (check, once, loop; status never waits) | 1, 10, 11, 12 |
| Deliverable: the added-to-the-list line | 11 |
| Deliverable: the event's `cause` and `agent` | 5, 12 |
| Deliverable: `engine status` lines; admin line names the hub | 3, 10 |
| Deliverable: `engine report` measure line | 13 |
| Deliverable: refused-push suffix | 2 |
| Deliverable: one test for every step, stations mended | 7 |
| Deliverable: a released engine is not disturbed | 10, 11 |
| AC1–AC5, AC21 | 4 (AC3 words: 1) |
| AC6, AC16 (throws only on the 403), AC17, AC18 | 6 (AC16 call made: 4; AC16 status line: 10) |
| AC7, AC19 | 5 (AC7 in the loop: 12) |
| AC8 | 7 |
| AC9, AC10 | 9 |
| AC11, AC15 (status), AC22 | 10 |
| AC12, AC15 (once) | 11 |
| AC13 | 13 |
| AC14 | 2 |
| AC20 | 12 |

Note on AC1.1 (covered by Task 4, except one assertion): the clause "`tests/bin-lib/engine/claim.test.js` passes unchanged" cannot hold beside AC17 and the Deliverable "The 401 and that 403 are this fault on both paths": `claim.test.js:521-522` pins a keychain-path `gh: Bad credentials (HTTP 401)` as `GithubError { status: 401, failure: 'permission-denied' }`. Task 6 changes that one assertion to `NoCredentialError`; every other case in the file stays as it is (Task 4 Step 4 runs the file unchanged first).

---

### Task 1: Identity readers and the no-token words

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/identity.js`
- Modify: `plugin/bin/lib/engine/paths.js`
- Modify: `plugin/bin/lib/engine/claim.js` (`NoCredentialError` only, lines 45-50, and its export)
- Test: `tests/bin-lib/engine/identity.test.js`
- Read: `plugin/bin/lib/engine/shapes.js:608-720` (the validators reused, never redefined), `plugin/engine/examples/github-token.json`, `plugin/engine/examples/github-token-report.json`, `plugin/engine/examples/github-identity.json`
- Waived `github-tokens/report.json`: a file in the engine's folder at run time, written by cc-router's agent, not a file of this repository; `report()` reads it and the tests write it from `plugin/engine/examples/github-token-report.json`.

**Interfaces:**
- Produces (`paths.js`): `identityFile(dir)`, `tokensDir(dir)`, `tokenFile(dir, host, slug)` (`<dir>/github-tokens/<host>/<owner>/<name>.json`; throws `ENGINE_REPOSITORIES_INVALID` for a host or slug with `..`, `/` in a segment, or an empty part), `reportFile(dir)` (`<dir>/github-tokens/report.json`).
- Produces (`claim.js`): `new NoCredentialError(detail, { text = null, cause = 'credential', agent, failedExpiresAt, noItem = false } = {})` — `message` is `text` when given, else today's `no GitHub credential: ${detail}; keychain service ${KEYCHAIN_SERVICE}`; properties `cause`, `agent` (only when given), `failedExpiresAt` (only when given), `noItem`. `noItem: true` is set by the keychain read's exit 44 (Task 4 uses it).
- Produces (`identity.js`), all synchronous unless marked:
  - constants `TOKEN_MIN_MS = 120000`, `REPORT_FRESH_MS = 180000`, `TOKEN_WAIT_MS = 90000`, `POLL_MS = 1000`, `USAGE_IDENTITY = 'usage: engine identity hub|keychain'`.
  - `read(dir) -> { source: 'keychain' } | { source: 'hub', chosenAt } | { source: 'hub', invalid: string }` (a file there that does not parse, does not validate, or cannot be read is `invalid`, never `keychain`).
  - `report(dir, { now }) -> { missing: true } | { fresh: boolean, writtenAt, machine, list, repos }` (a report that does not parse or validate reads as `{ missing: true }`).
  - `agentWord(dir, slug, { now }) -> 'ok' | 'hub-unreachable' | 'no-hub-token' | 'refused' | 'no-entry' | 'silent'`.
  - `tokenFor(dir, { host, slug, now }) -> { token, login, expiresAt, permissions, missing: string[] } | { none: { reason, text, row, agent, expiresAt? } }`; `reason` is one of `identity-invalid`, `missing`, `mode`, `unparseable`, `no-login`, `other-repository`, `other-host`, `beyond`, `expiring`, `general`. `text` is the line's words without `setup: `; `row` is the words after `no token: ` in a several-repository `github:` block; `expiresAt` only for `expiring`.
  - `waitsForToken(none) -> boolean`: `none.reason !== 'identity-invalid' && ['ok', 'no-entry', 'silent'].includes(none.agent)`.
  - `async awaitToken({ dir, host, slug, now, sleep, out }) -> null | tokenFor result`: `null` when `read(dir).source !== 'hub'`; else `tokenFor`; when it is `none` and `waitsForToken`, prints `engine: waiting for a GitHub token for {repo} (cc-router's agent looks once a minute) …` once and polls with `sleep(POLL_MS)` until a token or `TOKEN_WAIT_MS` of `now()` has passed; returns the last result.
  - `removeIfHolds(dir, { host, slug, token }) -> boolean`: unlinks the token file only while its parsed `token` equals `token`.
  - `unusedTokens(dir, { now }) -> number`: token files under `github-tokens/<host>/<owner>/` that validate and whose `expiresAt` is after `now` (`report.json` is not one).
  - `missingText(slug, missing) -> string`: `the token for {repo} lacks {names joined ', '}, which this engine uses: the hub asks for less than the engine needs. Update the hub.`

**The closed rule, in order** (first that applies wins; `onList` is `paths.readRepositories(dir).includes(slug)`, read once per call and `true` when the list cannot be read):

| reason | when | `text` |
|---|---|---|
| `identity-invalid` | `read(dir).invalid` | `github-identity.json in the engine's folder does not validate ({detail}), so the engine uses no GitHub token: type engine identity hub or engine identity keychain to choose again.` |
| `missing` | `lstat` says ENOENT | `no GitHub token for {repo}` + agent tail (below) |
| `general` | not a regular file, a link, or unreadable | `the GitHub token file for {repo} cannot be used. cc-router's agent replaces it on its next pass.` |
| `mode` | `mode & 0o077` | `the GitHub token file for {repo} cannot be used: other users can read it. cc-router's agent replaces it on its next pass.` |
| `no-login` | parses to an object whose `login` is absent or `''` | `the GitHub token file for {repo} cannot be used: it names no login. Update the engine, or the hub. The agent then replaces the file at its next renewal, within 30 minutes; removing the file by hand brings a new one within a minute.` |
| `unparseable` | does not parse, or `validateGithubToken` fails | `the GitHub token file for {repo} cannot be used: it does not parse. cc-router's agent replaces it on its next pass.` |
| `other-host` / `other-repository` | `host` / `repo` is not the client's | `…cannot be used: it names another host.` / `…: it names another repository.` + ` cc-router's agent replaces it on its next pass.` |
| `beyond` | `permissionsBeyond(permissions).length` | `the GitHub token file for {repo} cannot be used: it carries {names}, which {is not one|are not among the} six this engine accepts. The hub asks for more than the engine accepts: update the engine, or the hub. The agent then replaces the file at its next renewal, within 30 minutes; removing the file by hand brings a new one within a minute.` (one name: `it carries administration, which is not one of the six this engine accepts.`) |
| `expiring` | `expiresAt - now < TOKEN_MIN_MS` | `the GitHub token for {repo} ran out at {hh:mm expiresAt} and no new one has come` + agent tail |

Agent tail, for `missing` (lead `no GitHub token for {repo}`) and `expiring` (lead `the GitHub token for {repo} ran out at {hh:mm} and no new one has come`), `agent = agentWord(...)`:
- not on the list (`missing` only): `{lead}: it is not on the engine's list. Typing engine check in its checkout puts it back.`
- `silent`, no report: `{lead}, and cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens.`
- `silent`, stale: `{lead}, and cc-router's agent has not reported since {hh:mm writtenAt}: cc agent ensure starts it.`
- `ok` or `no-entry`: `{lead}: cc-router's agent has not brought one yet; it looks once a minute.`
- a reason state: `{lead}: {ending}`, and for `refused` also ` (the agent asked at {hh:mm entry.since})`, where `{ending}` is storyboard section 4's:
  - `hub-unreachable`: `the hub could not be reached since {hh:mm entry.since}. Nothing to do while the hub restarts; otherwise look at the hub.`
  - `no-hub-token`: `this machine is not enrolled with the hub: run cc hub enrol.`
  - `refused` `unauthorized` | `machine_credential_required`: `the hub does not accept this machine's hub token: enrol the machine again (cc hub enrol).`
  - `refused` `repo_not_enrolled`: `the repository is not enrolled on the hub: enrol it there (docs/engine-setup.md, "Enrolling a repository on the hub"), or remove its line from repositories.json.`
  - `refused` `no_installation`: `the Dispatch app is not installed for {owner}: install it on that organisation (docs/engine-setup.md, "The Dispatch app").`
  - `refused` `mint_failed`: `GitHub refused the hub's request for a token ({githubStatus}): look at the app's installation and its permissions.`
  - `refused`, any other code: `the hub answered {status} {error} to the token call: the hub may be older than the agent.`

`row` is `text` with a leading `no GitHub token for {repo}: ` removed (so a refused repository's row is `{ending} (the agent asked at {hh:mm})`, as storyboard 5 draws it) and `text` itself otherwise.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/identity.test.js`, each over a temp engine folder (`fs.mkdtempSync`), files written with `fs.writeFileSync(..., { mode: 0o600 })` from `plugin/engine/examples/` texts read with `readText` and re-pointed at `acme/widgets`:
  - `read: no file is the keychain; a valid file is the hub with chosenAt; a file that does not validate is the hub, invalid, never the keychain`.
  - `AC3.1, AC3.2, AC3.3, AC3.4, AC3.5, AC3.6, AC3.7, AC3.8: each refusal of the closed rule has its own words` — a table over `missing`, `unparseable` (`'{'`), `other-repository` (`repo: 'acme/gadgets'`), `no-login` (login deleted), `mode` (`0o644`, skipped on win32), `expiring` (`expiresAt` = now + 90 s), `beyond` (`permissions.administration = 'write'`); `assert.strictEqual(r.none.reason, …)` and `assert.strictEqual(r.none.text, <the table's text with acme/widgets>)`. Each fixture differs from a usable file in that one respect only, so deleting any one test of the rule turns exactly its row red.
  - `a token with exactly 2 minutes left is used; one with 119 seconds left is expiring`.
  - `a token file lacking checks is a token, with missing ['checks']` (AC16.1's data side).
  - `the agent tail: never reported, stopped reporting at, not on the list, fresh ok, and every section-4 state each print their words` — one row per state, including `unauthorized` and `machine_credential_required` sharing one ending, `mint_failed` with `githubStatus: 403`, and `refused` `not_found` 404 printing `the hub answered 404 not_found to the token call: the hub may be older than the agent.`
  - `agentWord: ok, refused, no-entry for a fresh report without the repo, silent for a stale or missing or invalid report` (Review Focus 3).
  - `a token file that is a link or a directory is the general line, never a thrown fs error` (Review Focus 2).
  - `two swapped token files each name another repository` (Review Focus 5).
  - `removeIfHolds removes the file only while it holds the given token`.
  - `unusedTokens counts files not run out and skips report.json and run-out ones`.
  - `awaitToken: returns at once when the hub is not chosen or the report gives a reason; otherwise prints the waiting line once and returns the token that appears at the third poll; with none after 90 s of the clock returns none` — `sleep` advances a fake clock by `ms` and writes the token file on its third call; assert the number of `sleep` calls is 3, and 90 in the none case.
  - `NoCredentialError keeps today's message without text, and carries text, cause, agent and failedExpiresAt when given`.
  - `paths: tokenFile refuses a slug or host with ..`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/identity.test.js`
Expected: FAIL with `Cannot find module '…/plugin/bin/lib/engine/identity'`

- [ ] **Step 3: Implement** `identity.js` (requires `node:fs`, `node:path`, `./files`, `./paths`, `./shapes` only), the four path helpers in `paths.js`, and the `NoCredentialError` options in `claim.js`. Validate with `shapes.validateGithubIdentity`, `validateGithubToken`, `validateGithubTokenReport`, `permissionsBeyond`, `permissionsMissing`. Read files with `files.readText` and catch its throw for the `general` reason; mode with `fs.lstatSync(file).mode`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/identity.test.js tests/bin-lib/engine/paths.test.js tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/credential-scan.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/identity.js plugin/bin/lib/engine/paths.js plugin/bin/lib/engine/claim.js tests/bin-lib/engine/identity.test.js
git commit -m "Add the engine's identity readers — the token file's tests and the words of every no-token case"
```

---

### Task 2: A refused push names where the way out is written

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/item-state.js` (`waitFor`, `waitSetup`, `SetupFault`)
- Modify: `plugin/bin/lib/engine/run-item.js:528` and `failure` (line 797)
- Modify: `plugin/bin/lib/engine/answers.js:283`
- Modify: `plugin/bin/lib/engine/take-out.js:172`
- Test: `tests/bin-lib/engine/run-item.test.js`

**Interfaces:**
- Produces: `PUSH_REFUSED_SUFFIX = ' See docs/engine-setup.md, "A push GitHub refuses".'` (exported from `item-state.js`); `waitFor(s, reason, text, { …, suffix = '' })` cuts the scrubbed text to `300 - suffix.length` and then appends `suffix`, for the event and the printed line alike; `waitSetup(s, text, where, opts = {})` passes `opts` on; `new SetupFault(message, where, { suffix } = {})`; `failure` passes `err.suffix` for a `SetupFault`.

- [ ] **Step 1: Write the failing test** `AC14.1: a setup wait for a refused push ends with the suffix, also when the push's own text is long` — in the world, make the remote refuse the push (the world's `pre-receive` hook or `w.hook` as run-item.test.js's push cases do) with a 280-character reason; assert the `waiting` event's `text` and the printed `waiting (setup): …` line both end with `PUSH_REFUSED_SUFFIX` and the event's text is at most 300 characters; and that a setup wait that is not a push (a missing project card) does not end with it.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "AC14.1" tests/bin-lib/engine/run-item.test.js`
Expected: FAIL after Step 1 (the text does not end with `See docs/engine-setup.md, "A push GitHub refuses".`)

- [ ] **Step 3: Implement** the suffix at the three refused-push sites: `run-item.js:528` (`waitSetup(s, …, COMMIT, { suffix: PUSH_REFUSED_SUFFIX })`), `answers.js:283` (same), `take-out.js:172` (`new SetupFault(…, ASK, { suffix: PUSH_REFUSED_SUFFIX })`). Then prove no other site makes a refused-push wait:

Run: `git grep -n -e "push-failed" -e "could not be pushed" -e "pushRevert(" -e "\.pushed\b" -- plugin/bin/lib/engine`
Expected (run at authoring time): the hits are `answers.js:283`, `run-item.js:525`/`:528`, `take-out.js:171`/`:172`, the `workspace.js` producers and comments (`:44`, `:356`, `:361`, `:537`, `:622`, `:623`, `:627`), `end.js:83` (closing text) and `step-start.js:54` (passes the checkpoint's flag); only the three sites above turn a failed push into a wait.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/accept.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/item-state.js plugin/bin/lib/engine/run-item.js plugin/bin/lib/engine/answers.js plugin/bin/lib/engine/take-out.js tests/bin-lib/engine/run-item.test.js
git commit -m "End every refused-push wait with where its way out is written — See docs/engine-setup.md, \"A push GitHub refuses\""
```

---

### Task 3: The admin-login line names the hub as a way out

**Role:** transcription

**Files:**
- Modify: `plugin/bin/lib/engine/loop-setup.js:12`
- Modify: `tests/bin-lib/engine/loop.test.js:1257`
- Modify: `tests/bin-lib/engine/status.test.js:776`
- Modify: `docs/journeys/run-the-engine-loop-6393.md:57`

- [ ] **Step 1: Write the failing test**: change `status.test.js:776`'s expected line to end `… Store a token of an account without admin rights, or choose the hub (engine identity hub); then start the engine again.` and `loop.test.js:1257`'s `'loop-admin:'` value to `'Store a token of an account without admin rights, or choose the hub (engine identity hub); then start the engine again.'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js`
Expected: FAIL after Step 1, on those two assertions

- [ ] **Step 3: Implement**: `SETUP_REMEDIES[ADMIN_SCOPE_PREFIX] = 'Store a token of an account without admin rights, or choose the hub (engine identity hub); then start the engine again.'`; the journey line at `:57` gains the same words.

- [ ] **Step 4: Run test to verify it passes**, then the sweep:

Run: `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js`
Expected: PASS

Run: `git grep -n -F "without admin rights; then start" -- plugin tests docs ':!docs/superpowers' ':!.claude-tweaks/pipelines'`
Expected: no output (control: the same command against `HEAD~1` of this task, `git grep -n -F "without admin rights; then start" HEAD~1 -- plugin`, prints `loop-setup.js:12`).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/loop-setup.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/status.test.js docs/journeys/run-the-engine-loop-6393.md
git commit -m "Name the hub in the admin-login setup line — or choose the hub (engine identity hub)"
```

---

### Task 4: The client picks its token before every call

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/claim.js` (`createGithub`, a new `routeGithub`, `keychainHolds`, `KEYCHAIN_TEXT`)
- Modify: `plugin/bin/lib/engine/pulls.js:66-74` (`viewerLogin`)
- Modify: `plugin/bin/lib/engine/workspace.js:125-127` (`git`: the credential only on remote calls)
- Modify: `tests/bin-lib/engine/engine-world.js`
- Test: `tests/bin-lib/engine/claim.test.js`

**Interfaces:**
- Consumes: Task 1's `identity.read`, `identity.tokenFor`, `NoCredentialError` options.
- Produces:
  - `createGithub({ exec, env, platform, host, slug = null, dir = null, now = () => new Date() })`. With `dir === null` the client is today's keychain client (every existing test builds it so). With `dir`, each call reads `identity.read(dir)`: `keychain` → today's keychain read, once per client, cached; `hub` → `identity.tokenFor(dir, { host, slug, now })` per call (a client with `slug === null` on the hub path throws `NoCredentialError` with text `the GitHub call names no repository, and a token from the hub is good for one repository only`); `none` → `throw new NoCredentialError(null, { text: none.text, agent: none.agent, failedExpiresAt: none.expiresAt })`. The keychain's exit 44 throws with `noItem: true`.
  - Client members: `host`, `slug`, `token()` (the pick; returns the token), `source()` → `'hub' | 'keychain'`, `api`, `gitEnv({ remote = true } = {})` (`remote: false` returns the environment with no credential and picks nothing), `scrub`, `issue`, `defaultBranch`, `fileAtMain`, `listBranches`, `login()` (hub: the picked file's `login`, no GitHub call; keychain: `gh api user`'s `login`, cached per client; a missing login is `GithubError('the engine\'s own account', 'GitHub reported no login')`).
  - A call whose arguments name another repository throws `GithubError('repository', 'this client is for {slug}; the call names {other}')` before any child is started. `repoOfArgs(args) -> string | null` (exported): the `repos/{owner}/{name}` prefix of the first argument that starts with `repos/` (scanning every argument, so a flag's value such as `--method POST` or `-H Accept:…` is never taken for the path), else a `graphql` call's `-f`/`-F` `owner=` and `name=` pair, else `null`.
  - Every token any client of this process has read (a module-level `Set`, with its `encodeURIComponent` and `x-access-token:` base64 forms) is scrubbed by every client's `scrub`.
  - `routeGithub({ host, make }) -> { host, token, api, issue, defaultBranch, fileAtMain, listBranches, login(slug), scrub, for(slug), gitEnv }`: `make(slug)` is called once per slug (a slug-less call uses `make(null)`); each method sends the call to the client of the slug it names; `gitEnv` throws `GithubError('repository', 'a router has no working copy')`.
  - `keychainHolds({ exec, env }) -> true | false | null` (`security find-generic-password -s <service>` with no `-w`: exit 0 true, 44 false, anything else null).
  - `KEYCHAIN_TEXT` (frozen; the lines that name the keychain item or speak of it, used by Tasks 9 and 10; the item's name comes from `KEYCHAIN_SERVICE`):
    - `noIdentity` (an array of storyboard 1's three lines): `engine: no GitHub identity on this machine (docs/engine-setup.md lists what comes first). Either` / `  engine identity hub      tokens come from the Dispatch hub, brought by cc-router's agent` / `  or keep a fixed token in the keychain under claude-tweaks-engine-github (docs/engine-setup.md, "A machine with no hub")`
    - `chosenEmpty`: `github identity: the keychain. It holds no fixed token (claude-tweaks-engine-github), so the engine has no GitHub identity on this machine until one is stored there.`
    - `chosenHeld`: `github identity: the keychain. The engine uses its fixed token (claude-tweaks-engine-github).`
    - `holdsRefusal`: `engine: the keychain holds a fixed token (claude-tweaks-engine-github). A machine has one identity: remove that item first. The identity was not changed.`
    - `beside`: `setup: the keychain also holds a fixed token. It is not used. Remove it: it would become this machine's identity if the engine's folder were lost.`
    - `unused`: `github-tokens/ holds tokens from the hub, and the hub is not chosen on this machine. They are not used. Choose the hub with engine identity hub, or leave them: cc-router's agent removes each when it runs out.`
    - `fixed(login)`: `github: {login} · fixed token from the keychain`
    A test pins each value as a literal (`KEYCHAIN_TEXT values are the storyboard's words`).
  - `pulls.viewerLogin(github, slug)`: `typeof github.login === 'function'` → `github.login(slug)`; otherwise today's `user` read and cache.
  - `engine-world.js`: `world(t, { hub: true })` writes `github-identity.json` and `github-tokens/github.test/acme/widgets.json` (mode 0600, token `HUB_TOKEN = 'example-hub-token-not-real-0001'`, login `example-app[bot]`, the six permissions, `expiresAt` = START + 60 min); `w.makeGithub` passes `slug: SLUG, dir, now: () => new Date(w.now)`; with `hub` the three fake reads (`issue`, `fileAtMain`, `listBranches`) call the real client's `token()` first, so a run-out token throws there too; `w.writeToken(patch)` rewrites the token file; `w.expireToken()` sets `expiresAt` to `w.now + 60 s`; export `HUB_TOKEN`.

- [ ] **Step 1: Write the failing tests** in `claim.test.js` (a `hubClient({ token, file, identity })` helper over a temp folder and a recording `exec` that throws `unexpected <file> <args>` on anything but `gh` and `git`):
  - `AC1.1, AC1.2: with no identity file no file under github-tokens/ is read and every call carries the keychain token` — a valid token file is planted; `fs.readFileSync` and `fs.lstatSync` are wrapped for the call to record paths; assert none is under `github-tokens`, and the `gh` env's `GH_TOKEN` is the keychain's.
  - `AC2.1, AC2.2, AC2.3: the hub's token reaches gh in the env and git in GIT_CONFIG_*, in no argv, with no security call` — one `api`, one `gitEnv()` (decode `GIT_CONFIG_VALUE_0`'s base64 and compare); assert no recorded argv contains `HUB_TOKEN`, and no call to `/usr/bin/security`.
  - `AC3.1, AC3.2, AC3.3, AC3.4, AC3.5, AC3.6, AC3.7, AC3.8: with the hub chosen each refusal throws NoCredentialError before any child starts, with its own words` — the seven files of Task 1's table; assert `exec` was never called and `err.message === identity.tokenFor(...).none.text`.
  - `AC4.1: a token file replaced between two calls is used by the second, and scrub hides both tokens` — `github.scrub('a example-hub-token-not-real-0001 b example-hub-token-not-real-0002')` is `'a *** b ***'`.
  - `AC5.1, AC5.2: on the hub path login() is the file's login and no user call is made; on the keychain path the user call is made` — assert via `pulls.viewerLogin(github)` and the recorded calls.
  - `AC16.1: a token file lacking checks is used for the call`.
  - `AC21.1: a client made for acme/widgets refuses a call naming acme/gadgets before any child starts` — REST path, a write call `['--method', 'POST', 'repos/acme/gadgets/issues', …]` (as `period.js` `fileIssue`/`closeIssue` make), and a GraphQL `-f owner=acme -f name=gadgets`.
  - `repoOfArgs finds the repository after a flag's value` — `['--method', 'POST', 'repos/acme/gadgets/issues']` and `['-X', 'PATCH', '-H', 'Accept: x', 'repos/acme/gadgets/issues/1']` both give `acme/gadgets`; and a router sends a `--method POST repos/acme/gadgets/…` call to the `acme/gadgets` client, never to `make(null)`.
  - `a router makes one client per repository and sends each call to the client of the repository it names; a call naming no repository on the hub path is NoCredentialError` (Review Focus 1, 5).
  - `a local git call through workspace never picks a token` — hub chosen, no token file; `workspace.headAt({ exec, github, workDir })` over a real temp repo does not throw `NoCredentialError`.
  - `keychainHolds: exit 0 true, exit 44 false, anything else null, and never passes -w`.
  - `the keychain's exit 44 is NoCredentialError with noItem true, and its message is today's`.
  - `KEYCHAIN_TEXT values are the storyboard's words` — each value asserted as the literal above.
  - **Proof(auth): one case drives a `gh` call, a `git` env and a refused call on the hub path through a recording exec, then asserts the hub token and its base64 header form appear in no started child's argv, in no returned or thrown text, and in no file of the temp engine folder other than its own token file, and that `/usr/bin/security` was never started.**

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/claim.test.js`
Expected: FAIL after Step 1 (`createGithub` ignores `dir`, so the hub cases send the keychain token; `routeGithub` and `keychainHolds` are not functions)

- [ ] **Step 3: Implement** in `claim.js`: a per-call `pick()` returning `{ token, login, expiresAt, permissions }` (keychain: `login` null), `ghEnv(picked)` / `gitEnv` built from it, `exchange` picking once per call, the module-level read-token set, `repoOfArgs` checked first in `api` and in `issue`/`defaultBranch`/`fileAtMain`/`listBranches` (they already take `slug`), `login`, `source`, `routeGithub`, `keychainHolds`, `KEYCHAIN_TEXT`. In `workspace.js`'s `git()`, call `github.gitEnv({ remote })` and keep the existing stripping. Update `viewerLogin` and `engine-world.js` as in Interfaces. Rewrite `claim.js`'s header comment (lines 2-13) where it says the token is "read once through /usr/bin/security and cached in the closure": the keychain token is read once per client, the hub's per call, and the scrub covers every token the process read.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/pulls.test.js tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/credential-scan.test.js tests/gh-host-seam-conformance.test.js`
Expected: PASS (claim.test.js with every pre-existing case unchanged)

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/claim.js plugin/bin/lib/engine/pulls.js plugin/bin/lib/engine/workspace.js tests/bin-lib/engine/engine-world.js tests/bin-lib/engine/claim.test.js
git commit -m "Pick the engine's GitHub token per call — the hub's token file for one repository, or the keychain"
```

---

### Task 5: A credential wait carries its cause and the agent's word, and waits for another token

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/item-state.js` (`waitFor`)
- Modify: `plugin/bin/lib/engine/events.js` (`startWait`)
- Modify: `plugin/bin/lib/engine/run-item.js` (`failure`, `runItem`, new `credentialHold`)
- Modify: `docs/engine-files.md:22`
- Test: `tests/bin-lib/engine/run-item.test.js`

**Interfaces:**
- Consumes: Task 1's `NoCredentialError` options, `identity.read`, `identity.tokenFor`.
- Produces:
  - `events.startWait({ dir, scope, event, now, account, validate, record = {} })`: a new wait's entry is `{ since, event, appended, ...record }`; a wait of the same reason already open gets `record`'s keys written onto its entry (one atomic write) and still writes no second event.
  - `waitFor(s, reason, text, { scope, where, taken, suffix, cause, agent, record })`: `cause`/`agent` go on the event (only when given), `record` to `startWait`; the result gains `cause` when given.
  - `failure`: a `NoCredentialError` → `waitSetup(s, faultText(err), err.where, { cause: 'credential', agent: err.agent, record: err.failedExpiresAt ? { failedExpiresAt: err.failedExpiresAt } : {} })`.
  - `credentialHold(s) -> result | null` (exported for the loop's tests): with the hub chosen and an open `setup:{repo}#{n}` wait whose event has `cause: 'credential'`, it returns `{ end: 'waiting', reason: 'setup', cause: 'credential', text: <the event's text>, taken: hasCheckpoint(s) }` — printing `waiting (setup): …` unless `deps.quietWaits` — while `identity.tokenFor(s.dir, { host: s.github.host || 'github.com', slug: s.slug, now: s.ctx.now })` is `none`, or its `expiresAt` equals the entry's `failedExpiresAt`; otherwise `null`. On the keychain path, or with no such wait, `null`. `runItem` calls it right after `makeState`, before reading the checkpoint.

- [ ] **Step 1: Write the failing tests** in `run-item.test.js` (a world with `hub: true` is Task 4's; here the fault comes from a fake `github` whose `issue` throws `new NoCredentialError(null, { text, agent, failedExpiresAt })`, and the token file is written by the test with `identity`'s path helper):
  - `a credential fault is one waiting event with reason setup, cause credential and the agent's word; the keychain path carries no agent`.
  - `AC7.1: an item that waited for a credential fault is not tried while the file holds the failed token (same expiresAt), and is tried on the next run once it holds another` — assert the fake's `issue` is not called on the held run (no read, no event), and is called after `w.writeToken({ token: …0002, expiresAt: +60 min })`.
  - `AC19.1, AC19.2, AC19.3: the failed expiry survives a restart; a second token with the same expiresAt is not tried` — the entry in `waiting.json` holds `failedExpiresAt` and no `token` key (read it with `readText` and assert the token string is absent from the whole file); a fresh `runItem` (new state, as a new process) does not try while the file is unchanged, nor with a new token of the same `expiresAt`, and does with another expiry.
  - `a wait that began with no token file keeps no failed expiry and is tried once a usable token is there`.
  - `startWait writes record keys beside the event, never in it, and an open wait of the same reason takes new record keys without a second event` (use the real `events.startWait`, then `events.readWaiting`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "credential|AC7|AC19|record keys" tests/bin-lib/engine/run-item.test.js`
Expected: FAIL after Step 1 (no `cause` on the event; the held run reads the issue again)

- [ ] **Step 3: Implement** as in Interfaces. In `docs/engine-files.md:22` the `waiting.json` cell becomes: `…; each entry is {since, event, appended}, and a credential wait's entry also holds failedExpiresAt, the expiry of the token that failed (never the token); a new reason for the same scope is a new wait`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/events.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/once.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/status.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/item-state.js plugin/bin/lib/engine/events.js plugin/bin/lib/engine/run-item.js docs/engine-files.md tests/bin-lib/engine/run-item.test.js
git commit -m "Write cause and agent on a credential wait — and keep the failed token's expiry to know when to try again"
```

---

### Task 6: GitHub's 401 and the integration 403 are the credential fault

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/claim.js` (`api`, `issue`, new `checkGit`)
- Modify: `plugin/bin/lib/engine/workspace.js:125-146` (`git`: `checkGit` after a remote call)
- Modify: `tests/bin-lib/engine/claim.test.js` (the new cases, and `:521-522`)
- Test: `tests/bin-lib/engine/workspace.test.js`

**Interfaces:**
- Consumes: Task 4's client (`pick`, `source`), Task 1's `identity.removeIfHolds`, `identity.agentWord`, `identity.missingText`.
- Produces: `api` and `issue` throw `NoCredentialError` (`cause: 'credential'`, `failedExpiresAt` = the picked token's `expiresAt` on the hub path, `agent: identity.agentWord(...)` on the hub path) when the call's classification is `status === 401`, or its stderr matches `/^gh: .*Resource not accessible by integration/m`, or (issue) a `FORBIDDEN` error entry's `message` is exactly `Resource not accessible by integration`. Any other failure is the `GithubError` it is today. `checkGit(r)`: after a remote git call that failed with stderr matching `/could not read Username for '[^']*': terminal prompts disabled|Authentication failed for /`, the same 401 fault; anything else returns. Texts:
  - hub, 401, the file still held the refused token (removed): `GitHub refused the token for {repo} at {hh:mm now} (401). The engine removed that token file; cc-router's agent brings a new one on its next pass.`
  - hub, 401, the file already holds another token (left in place): `GitHub refused the token for {repo} at {hh:mm now} (401). The token file already holds a newer one, which the next try uses.`
  - hub, 403, the token lacks some of the six: `identity.missingText(slug, missing)`; the file stays.
  - hub, 403, the token carries all six: `GitHub refused a call the six permissions do not cover (403, {the call's first path argument, or 'graphql'}). This is a defect of the engine: report it. The item waits at its checkpoint.`; the file stays.
  - keychain, 401 or that 403: `GitHub refused the keychain's fixed token (claude-tweaks-engine-github) at {hh:mm now} ({status}). Store a token GitHub accepts there; the step is tried again once the engine has been started again.` (built from `KEYCHAIN_SERVICE`); nothing removed.

- [ ] **Step 1: Write the failing tests.** Fixtures are the probed strings: `gh: Bad credentials (HTTP 401)\n` (REST and GraphQL), `fatal: could not read Username for 'https://github.com': terminal prompts disabled\n` (git, exit 128); and, shape-only, `gh: Resource not accessible by integration (HTTP 403)\n` and the GraphQL form (stdout `{"data":null,"errors":[{"type":"FORBIDDEN","message":"Resource not accessible by integration"}]}`, stderr `gh: Resource not accessible by integration\n`).
  - `AC6.1, AC6.2: a 401 on the hub path throws NoCredentialError and removes the token file only while it holds the refused token` — once with the file unchanged (gone after), once with the file rewritten to `…0002` by the fake exec during the call (kept).
  - `AC6.3: the integration 403 throws NoCredentialError and leaves the file`, REST and GraphQL.
  - `AC6.4: a 403 rate limit, a 403 Forbidden, a 404 and a 502 stay the GithubError they are today`.
  - `AC16.2: with a token lacking checks the client throws nothing until the 403, which names checks` — message equals `identity.missingText('acme/widgets', ['checks'])`.
  - `AC17.1, AC17.2: on the keychain path a 401 and the integration 403 throw NoCredentialError naming the keychain's fixed token, and no file is removed` — a planted token file under `github-tokens/` is still there.
  - `the words "Resource not accessible by integration" inside an issue body on stdout are not a credential fault` (Review Focus 4).
  - Change `claim.test.js:521-522`: the keychain-path `gh: Bad credentials (HTTP 401)` on `issue()` is now `assert.throws(…, (e) => e.name === 'NoCredentialError')` (see the AC1.1 waiver).
  - In `workspace.test.js`: `AC18.1, AC18.2: a push refused by git's authentication failure on the hub path throws NoCredentialError and removes the token file; a push refused for another reason is the push-failed value it is today` — a fake `exec` returning the probed git stderr, and one returning `remote: error: GH006: Protected branch update failed`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/workspace.test.js`
Expected: FAIL after Step 1 (a 401 returns `{ status: 401 }`, the token file stays)

- [ ] **Step 3: Implement** in `claim.js` one `credentialRefusal({ status, picked, what })` that does the removal (hub, 401) and builds the error, called from `api`, from `issue` before `issueFailure`, and from `checkGit` (which uses the pick `gitEnv` made for that call, kept only until `checkGit` reads it). In `workspace.js`'s `git()`, after a `remote` call: `if (r.code !== 0 && typeof github.checkGit === 'function') github.checkGit(r);`. `workspace.js`'s header (lines 7-12 and 43-44, "A push that fails is a value, not a throw") gains: a remote call GitHub refused with git's authentication failure throws `NoCredentialError`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/pulls.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/claim.js plugin/bin/lib/engine/workspace.js tests/bin-lib/engine/claim.test.js tests/bin-lib/engine/workspace.test.js
git commit -m "Read GitHub's 401 and the integration 403 as the credential fault — remove a refused token file, keep one that lacks a permission"
```

---

### Task 7: One credential-fault case for every step of process.json

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `tests/bin-lib/engine/credential-fault.test.js`
- Modify (only if its step's case is red, and only to let `NoCredentialError` through): `plugin/bin/lib/engine/admit.js:261-264`, `plugin/bin/lib/engine/facts.js:53`, `plugin/bin/lib/engine/end.js:98` and `:191`, `plugin/bin/lib/engine/claim.js:359-361` (`releaseClaim`)
- Read: `tests/bin-lib/engine/merge.test.js`, `tests/bin-lib/engine/accept.test.js`, `tests/bin-lib/engine/run-item.test.js` (their helpers that drive an item to a Merge phase and to Accept), `plugin/bin/lib/engine/shapes.js:185-186` (`knownSteps`)

**Interfaces:**
- Consumes: Task 4's `world(t, { hub: true })`, `w.expireToken()`, `w.writeToken()`, `HUB_TOKEN`; Task 5's event fields.

- [ ] **Step 1: Write the failing test.** `CASES` maps every `station.step` key to `{ arrange(w), expire }`, where `expire` makes the token run out at that step (the token file's `expiresAt` set to `w.now + 60 s`):
  - `schedule.admit`: before `runItem`.
  - `schedule.claim`: in a `deps.claimIssue` wrapper, before the real `claim.claimIssue`.
  - `schedule.workspace`, `build.commit`, `merge.open`, `merge.ci`, `merge.facts`, `merge.land`, `merge.clean-up`, `accept.ask`: in a `deps.beforeStep` wrapper when the checkpoint's phase is that step's (`checkpoint.phaseOf` / `merge.phaseOfMerge`), then the world's own gate.
  - `build.implement`, `review.read`: inside the worker's `act` (the worker ends normally; the next GitHub call faults).
  - `test.affected`: inside the test runner's `act`.
  One shared function `assertCredentialWait(w, before, { agent, workerSteps })` asserts: exactly one new `waiting` event with `reason: 'setup'`, `cause: 'credential'`, `agent` as given; `cp.ends` gains no entry beyond the worker's own (for worker steps) and none otherwise; no `sent-back` event; `w.launchCount + w.reviewLaunches.length` and `w.testRuns.length` grow by no more than the step's own one run. Then `w.writeToken({ token: 'example-hub-token-not-real-0002', expiresAt: <+60 min> })`, run again, and assert the step is passed with no second worker or test run.
  Tests:
  - `AC8.2: every step of process.json has a credential-fault case` — `assert.deepStrictEqual(Object.keys(CASES).sort(), [...shapes.knownSteps(shapes.loadProcess())].sort())`.
  - `AC8.2 control: a step missing from the cases fails the same assertion` — the same helper over `CASES` without `merge.land` throws.
  - `AC8.1: a token that runs out at {step} is one credential setup wait, no try, no sent-back, no worker` — one test per key, generated from `CASES`; agent `silent` (no report), except `merge.ci`, which writes a fresh report with `state: 'hub-unreachable'` and expects `agent: 'hub-unreachable'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/credential-fault.test.js`
Expected: FAIL for each step whose station catches the fault today. The candidates, read at authoring time: `admit.js:261-264` (a non-`GithubError` from the policy read becomes "the policy file is not usable", a wait with no `cause`), `facts.js:53` (a catch-all that turns the labeler's permission read into a failed fact, so a hold), `end.js:98` (`catch { return false; }`), `end.js:191` (prints and marks unread) and `claim.js:359-361` (`releaseClaim`'s catch-all, used at `merge.clean-up`). If every case passes at once, no station needs a mend: skip Step 3 and say so in the report.

- [ ] **Step 3: Mend each red step's station** with one line at the top of the catch that swallowed it: `if (err && err.name === 'NoCredentialError') throw err;` (for a bare `catch {`, name the error). Nothing else in the station changes: no try is counted, no decision changes. If a step is red for any other reason, or its swallowing catch is in a file not listed above, STOP and report `NEEDS_CONTEXT` with the step and the file:line.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/credential-fault.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/end.test.js tests/bin-lib/engine/facts.test.js tests/bin-lib/engine/claim.test.js`
Expected: PASS

- [ ] **Step 5: Commit** (only the files changed)

```bash
git add tests/bin-lib/engine/credential-fault.test.js plugin/bin/lib/engine/admit.js plugin/bin/lib/engine/facts.js plugin/bin/lib/engine/end.js plugin/bin/lib/engine/claim.js
git commit -m "Hold every step to the credential-fault rule — one setup wait, no try, no worker — and let the fault through where a station caught it"
```

---

### Task 8: A client per repository at every construction site

**Role:** integration

**Files:**
- Modify: `plugin/bin/engine.js:117`, `:246`, `:383`, `:397`, `:497`, `:503`
- Modify: `plugin/bin/lib/engine/report.js:659-664`
- Modify: `plugin/bin/lib/engine/loop.js:338-339`
- Modify: `plugin/bin/lib/engine/period.js:324` (`markedIssue`: `pulls.viewerLogin(github, slug)`)
- Test: `tests/bin-lib/engine/engine-cli.test.js`

**Interfaces:**
- Consumes: Task 4's `createGithub({ host, slug, dir })`, `routeGithub`, `viewerLogin(github, slug)`.
- Produces: `realDeps.createGithub = ({ host, slug = null, dir = null }) => claim.createGithub({ host, slug, dir })`. Every `deps.createGithub` call passes `dir` and, where one repository is meant, `slug`: workLoop's `githubFor(repo)` keyed by `${host} ${repo}`; `pauseLinesOf`'s getter keyed by the item's repo; `postMissingComment`'s slug from the pause's item (else `null`); `periodVerb` and `loop.js`'s cycle use `claim.routeGithub({ host: 'github.com', make: (slug) => deps.createGithub({ host: 'github.com', slug, dir }) })`; `report.js`'s `githubFor(slug)` keyed by host and slug. `statusVerb` and `checkVerb` are Tasks 10 and 11.

- [ ] **Step 1: Write the failing test** `every client the engine makes is for one repository or is a router` — `cliDeps(w, { createGithub: (o) => { made.push(o); return w.github; } })`; run `once` on item 7, `period`, `report` (over an events file naming two repositories) and a paused `once` with a waiting answer; assert every entry of `made` has `dir === w.dir` and `slug` an `owner/name` string or `null` only for the router's slug-less client, and that `once` made exactly one client for `acme/widgets`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "one repository or is a router" tests/bin-lib/engine/engine-cli.test.js`
Expected: FAIL after Step 1 (`slug` and `dir` undefined)

- [ ] **Step 3: Implement** the argument changes only (additive in `engine.js`: the call's object gains keys; the workLoop map key changes).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/once.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/period.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/pause.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/engine.js plugin/bin/lib/engine/report.js plugin/bin/lib/engine/loop.js plugin/bin/lib/engine/period.js tests/bin-lib/engine/engine-cli.test.js
git commit -m "Make the engine's GitHub client per repository at every construction site — a router where a command looks at several"
```

---

### Task 9: `engine identity hub` and `engine identity keychain`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/identity.js` (new `identityCommand`)
- Modify: `plugin/bin/engine.js` (a new `identity` row in `VERBS` and its `identityVerb`)
- Test: `tests/bin-lib/engine/engine-cli.test.js`
- Read: `plugin/bin/lib/engine/liveness.js:76-89` (`engineRunning`, read-only), `plugin/bin/lib/engine/checkpoint.js:198` (`readItems`)
- Waived `plugin/bin/lib/engine/lock.js`: the spec's "refuses while an engine is running by the machine's lock" is read through `liveness.engineRunning`, which reads the lock file with `lock.parseOwner` and writes nothing, so a refusal leaves the folder byte-identical; `lock.js` is unchanged.

**Interfaces:**
- Consumes: Task 1's `read`, `report`, `paths.readRepositories`; Task 4's `claim.keychainHolds`, `claim.KEYCHAIN_TEXT`.
- Produces: `async identityCommand(args, { dir, out, now, sleep, alive, bootId, keychainHolds, text }) -> exit code` (`text` is `claim.KEYCHAIN_TEXT`); `engine.js`'s `identityVerb(args, deps)` resolves `dir` with `lock.engineDir` and passes `keychainHolds: () => claim.keychainHolds({ exec: deps.exec, env: childEnv(deps.env) })`. Checks in this order, each refusal printing its line and returning 1 with the folder untouched:
  1. `args` not exactly `['hub']` or `['keychain']`: `usage: engine identity hub|keychain`, exit 2.
  2. an engine running (`engineRunning(...).running`): `engine: an engine is running on this machine (since {hh:mm owner.since}). Stop it first; the identity was not changed.`
  3. an item held (a non-dot folder under `items/`): `engine: {N} item{s} {is|are} held on this machine ({repo} #{a}, #{b}[; {repo2} #{c}]). Finish or stop them first, under the identity they were started with. If that cannot be done, docs/engine-setup.md says how to let an item go by hand ("Items that cannot be finished"). The identity was not changed.` (a folder whose checkpoint cannot be read is named by its folder name).
  4. `hub` only — `keychainHolds()` is `true`: `text.holdsRefusal` = `engine: the keychain holds a fixed token (claude-tweaks-engine-github). A machine has one identity: remove that item first. The identity was not changed.`; `null`: `engine: the keychain could not be asked whether it holds a fixed token. The identity was not changed.`
  5. `hub` only — no fresh report: print `engine: waiting for cc-router's agent to report (it looks once a minute) …`, poll `report` with `sleep(1000)` up to 90 s of `now()`; still none: `engine: cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens. Update cc-router, then cc agent install. The identity was not changed.` or, for a stale one, `engine: cc-router's agent stopped reporting at {hh:mm writtenAt}: cc agent ensure starts it. The identity was not changed.`
  6. `hub` only — `machine === 'no-hub-token'`: `engine: this machine is not enrolled with the hub: run cc hub enrol. The identity was not changed.`
  - `hub` success: unless the file already says `hub` (then it is kept, `chosenAt` unchanged), write `{"v":1,"source":"hub","chosenAt":<now ISO>}` with `files.writeJsonAtomic`; print `github identity: the hub. cc-router's agent (reported {hh:mm writtenAt}) now asks the hub for a token for each repository on the engine's list:`, then `  {repo}` per repository and `Type engine status in a minute to see what came.`, or, with an empty list, `No repository is on the engine's list yet: type engine check in a checkout.` in place of both. Exit 0.
  - `keychain` success: remove the file (`fs.rmSync(file, { force: true })`); print `text.chosenEmpty` = `github identity: the keychain. It holds no fixed token (claude-tweaks-engine-github), so the engine has no GitHub identity on this machine until one is stored there.` when `keychainHolds()` is not `true`, else `text.chosenHeld` = `github identity: the keychain. The engine uses its fixed token (claude-tweaks-engine-github).` Exit 0.

- [ ] **Step 1: Write the failing tests** in `engine-cli.test.js` (`listing(dir)` = every file under the folder with its bytes, recursively, before and after):
  - `AC9.1: engine identity hub writes the identity file and names every repository on the list, or says the list is empty`.
  - `AC9.2: each of the five refusals leaves the folder byte-identical and prints its line` — keychain holds (fake `keychainHolds` true), no report (after 90 s), `machine: 'no-hub-token'`, an engine running (a live lock owner), an item held (`items/widgets-7/checkpoint.json` from a real `checkpoint.writeCheckpoint`).
  - `AC9.3: engine identity keychain removes the file and prints its line, also when the keychain holds no item`.
  - `AC10.1, AC10.2: engine identity hub waits for the agent's report: it succeeds when a fresh enrolled report appears within 90 s, prints the never-reported line with none, and the stopped-reporting line for a report older than 3 minutes` — `sleep` advances `w.now` and writes `report.json` on its fifth call; assert the waiting line is printed once and the success line follows.
  - `engine identity with no argument or another word prints its usage and exits 2`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "identity" tests/bin-lib/engine/engine-cli.test.js`
Expected: FAIL after Step 1 (`engine identity` prints the usage lines of every verb)

- [ ] **Step 3: Implement** `identityCommand` and the `VERBS` row `identity: { run: identityVerb, usage: identity.USAGE_IDENTITY }`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/identity.test.js tests/bin-lib/engine/credential-scan.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/identity.js plugin/bin/engine.js tests/bin-lib/engine/engine-cli.test.js
git commit -m "Add engine identity hub|keychain — the maintainer's one choice of identity, refused while anything would change under it"
```

---

### Task 10: `engine status` says the identity, each repository's token and why there is none

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/status.js` (`statusLines` gains `identity`; new `identityLines`)
- Modify: `plugin/bin/engine.js:446-460` (`statusVerb`)
- Modify: `docs/journeys/pause-resume-and-read-the-engine-6388.md:27` (the status walk-through: the `github:` line after the header)
- Test: `tests/bin-lib/engine/status.test.js` (new cases; `:615` changes)
- Read: `plugin/bin/lib/engine/identity.js` (Task 1)

**Interfaces:**
- Consumes: Task 1's `read`, `tokenFor`, `unusedTokens`, `missingText`; Task 4's `routeGithub`, `keychainHolds`, `KEYCHAIN_TEXT`, `NoCredentialError.noItem`.
- Produces:
  - `identityLines({ dir, now, repos, host, source, login, keychainHolds, text }) -> { github: string[], setup: string[], noToken: Set<string>, code }`.
    - hub: `login` is the first usable token's. One repository: `github: {login} · token from the hub · {repo} good for {N} min` (`N = floor((expiresAt - now) / 60000)`), or `github: {login} · token from the hub · {repo} has no token`. Several: `github: {login} · token from the hub`, then per repository `  {repo padded to the longest + 3 spaces}good for {N} min` or `…no token: {none.row}`. With no usable token anywhere the head is `github: token from the hub`. `setup` gets `setup: {none.text}` per repository with none, `setup: {missingText}` per token lacking one of the six, and `text.beside` = `setup: the keychain also holds a fixed token. It is not used. Remove it: it would become this machine's identity if the engine's folder were lost.` when `keychainHolds()` is `true`. `noToken` holds the repositories with none.
    - hub, `invalid`: `github: no identity · github-identity.json does not validate`; `setup` the `identity-invalid` text once; every repository in `noToken`.
    - keychain: `github: {login()} · fixed token from the keychain` (a throw: `github: fixed token from the keychain (its login could not be read: {message})`, `code` 1); when `unusedTokens(dir, { now }) > 0`, one more `github` line, `text.unused` = `github-tokens/ holds tokens from the hub, and the hub is not chosen on this machine. They are not used. Choose the hub with engine identity hub, or leave them: cc-router's agent removes each when it runs out.`
  - `statusLines({ …, identity = null })`: with `identity`, its `github` lines follow the header, its `setup` lines open the floor, a `waiting.json` setup line equal to one already in the floor is not printed twice, and `cardLines`/`claimedRows` skip `identity.noToken`; without it, every line is as today.
  - `statusVerb`: builds the router; on the keychain path asks `router.token()` first — `noItem` prints `text.noIdentity`'s three lines and returns 1 (storyboard 1: `engine: no GitHub identity on this machine (docs/engine-setup.md lists what comes first). Either` / `  engine identity hub      tokens come from the Dispatch hub, brought by cc-router's agent` / `  or keep a fixed token in the keychain under claude-tweaks-engine-github (docs/engine-setup.md, "A machine with no hub")`); any other `NoCredentialError` keeps today's `engine status: refused · …`. It never sleeps and writes nothing.

- [ ] **Step 1: Write the failing tests** in `status.test.js` (hub cases over a world with `hub: true` and a second repository):
  - `AC11.1: for each row of section 4's table and each no-token case of section 5 status prints the line drawn there` — a table of report states and token files, each asserting `setup: {exact words}` in the floor (the 8 section-4 endings, the 7 file faults, not on the list, stale, never, and section 7's `the GitHub token for acme/widgets ran out at {hh:mm} and no new one has come: the hub could not be reached since {hh:mm}. Nothing to do while the hub restarts; otherwise look at the hub.`).
  - `AC11.1 (no wait): status returns without waiting in every case` — `sleep` throws if called; the folder is byte-identical after.
  - `AC11.2: with two repositories on the list it prints one line for each` — one good (`good for 41 min`), one refused `repo_not_enrolled` (row `no token: the repository is not enrolled on the hub: … (the agent asked at {hh:mm})`).
  - `AC16.1 (status): a token lacking checks prints the line for the missing permission`.
  - `section 14: the keychain path names its login; a keychain item beside a chosen hub is said`.
  - `AC22.1, AC22.2: on the keychain path a token file not run out prints the unused-tokens line; none, or only run-out ones, print nothing`.
  - `section 1: nothing chosen and no keychain item prints the first screen and exits 1` — replaces `:615`'s refusal assertion.
  - `AC15.1: with github-tokens/ and github-identity.json present, engine status reports neither as damaged or unknown` — assert no line names `github-tokens` or `github-identity.json` with `damaged`, `unknown`, `cannot be read` or `not valid`, on both paths.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: FAIL after Step 1 (no `github:` line; the section-1 case prints the refusal)

- [ ] **Step 3: Implement** as in Interfaces; the only `engine.js` edit is inside `statusVerb`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/credential-scan.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/status.js plugin/bin/engine.js docs/journeys/pause-resume-and-read-the-engine-6388.md tests/bin-lib/engine/status.test.js
git commit -m "Show the engine's GitHub identity in engine status — each repository's token, and why there is none"
```

---

### Task 11: `engine check` and `engine once` say when they add a repository, and wait for its token

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/engine.js` (`once`: lines 166 and before 182; `checkVerb`: lines 475-480)
- Test: `tests/bin-lib/engine/once.test.js`
- Test: `tests/bin-lib/engine/check.test.js`
- Waived `plugin/bin/lib/engine/check.js`: the spec's Key Files put "the wait for a token and the `setup:` line when none comes" there; they go in `engine.js`'s `checkVerb`, before `checkRepository`/`checkItem` run, beside the existing credential refusal that already lives there. `check.js` is unchanged, and its header's "the only file the command writes is repositories.json" stays true.

**Interfaces:**
- Consumes: Task 1's `read`, `awaitToken`; Task 4's `createGithub({ host, slug, dir })`.
- Produces: the line `engine: {repo} was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.` printed whenever `paths.addRepository` returns `true` in `once` (the hand-over branch and, before the engine's first turn, the engine branch) and in `checkVerb`. `once`, holding the lock, awaits `identity.awaitToken({ dir, host, slug, now: deps.now, sleep: deps.sleep, out })` before `engineMain`; whatever it returns, the item runs (a missing token is then the item's own credential wait). `checkVerb`: hub path — add the repository (and say so), await the token, and when it is still none print `setup: {none.text}` and return 1, writing no event and calling no GitHub; keychain path — today's order (`token()` refusal first, then the add, now with its line).

- [ ] **Step 1: Write the failing tests**:
  - `AC12.1: engine check in a repository not on the list prints the added line` (keychain world).
  - `AC12.2, AC12.3: engine check with the hub chosen and no token waits and goes on when the token appears within 90 s; with none it prints the setup line, writes no event and nothing on GitHub` — `sleep` advances `w.now` and writes the token on its fourth call; in the none case assert `events.jsonl` absent or unchanged and no recorded `gh` call with `--method`.
  - `engine once with the hub chosen and no token waits up to 90 s before taking the item, then writes the item's credential wait` — the event has `cause: 'credential'`, `agent: 'silent'`.
  - `engine once prints the added line once, also when it hands the item to a running engine`.
  - `AC15.1 (once): with github-tokens/ and github-identity.json present, engine once reports neither as damaged or unknown`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/once.test.js tests/bin-lib/engine/check.test.js`
Expected: FAIL after Step 1 (no added line; no wait)

- [ ] **Step 3: Implement** the additive calls in `once` and `checkVerb`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/once.test.js tests/bin-lib/engine/check.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/engine-signal.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/engine.js tests/bin-lib/engine/once.test.js tests/bin-lib/engine/check.test.js
git commit -m "Say when engine check or once adds a repository — and wait up to 90 seconds for its first token"
```

---

### Task 12: The loop under the hub's identity

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`runLoop`, `listCandidates`, `makePicker`, new `makeTokenGate`)
- Modify: `plugin/bin/lib/engine/loop-setup.js` (`CREDENTIAL_SCOPE_PREFIX = 'loop-credential:'`)
- Test: `tests/bin-lib/engine/loop.test.js`

**Interfaces:**
- Consumes: Task 1's `read`, `tokenFor`, `waitsForToken`; Task 5's `cause` on a turn's result; Task 8's router in `runLoop`.
- Produces:
  - `runLoop` reads `identity.read(dir).source` once at start and passes `tokenKind: source === 'hub' ? 'hub' : 'fixed'` to `makeRepoGate` (today it passes none, so the default `fixed` holds).
  - `makeTokenGate({ dir, out, now, account, host, tokenKind }) -> { pass(repos) -> Set<repo> }` (the repositories left out this pass; always empty on `fixed`). Per repository: a token → end its `loop-credential:{repo}` wait, forget its first-seen time; none with `waitsForToken` → remember the time of the pass that first found none, leave it out, and once 90 s have passed since then write the wait; none otherwise → write the wait at once. The wait is `events.startWait({ scope: 'loop-credential:{repo}', event: { kind: 'waiting', repo, item: null, reason: 'setup', cause: 'credential', agent: none.agent, text: collapse(none.text, 300) } })`, printed as `waiting (setup): {text}` only when `written`. A repository off the list has its wait ended. Nothing is cached before the write returns.
  - `listCandidates({ github, dir, grants, skip = new Set() })` reads no repository in `skip`.
  - `makePicker({ …, retryCredential = false })`: with it, a turn whose result has `cause: 'credential'` cools nothing and counts no strike.
  - Each cycle: `skip = tokenGate.pass(repos)`; `may = (repo) => !skip.has(repo) && gateMay(repo)` for the picker and `nextItem`.

- [ ] **Step 1: Write the failing tests**:
  - `AC20.1: a loop with repository A (no token, no reason) and B (a usable token) takes B's item on its first pass and writes A's setup wait only after 90 s` — the loop harness of `loop.test.js` with a hub world over two repositories; assert B's `planned` event on pass 1, no A wait after pass 1 or at 60 s, exactly one `loop-credential:acme/gadgets` wait with `cause: 'credential'`, `agent: 'silent'` at or after 90 s.
  - `a repository whose fresh report gives a reason is left out and its wait is written at once`.
  - `AC7.1 (the loop): on the hub path an item that waited for a credential fault is not cooled, and is tried on the first pass after the token file holds another token` — assert `runItem`'s issue read happens on that pass and not on the passes before.
  - `on the keychain path the token gate leaves nothing out and a credential wait is cooled as today`.
  - `a token gate wait write that fails caches nothing` — `waiting.json` made a directory, the pass throws, the block removed, the next pass writes exactly one wait (the crash-tests skill's rule).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "AC20|AC7|token gate|reason is left out" tests/bin-lib/engine/loop.test.js`
Expected: FAIL after Step 1 (A's card read prints a note; no `loop-credential:` wait)

- [ ] **Step 3: Implement** as in Interfaces.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/run-item.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/loop.js plugin/bin/lib/engine/loop-setup.js tests/bin-lib/engine/loop.test.js
git commit -m "Run the loop under the hub's identity — leave a repository with no token out of its passes and wait 90 seconds before saying so"
```

---

### Task 13: `engine report` prints the measure, with what it leaves out

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (`runReport`, `render`, new `credentialMeasure`)
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt`
- Modify: `docs/journeys/read-whether-the-engine-is-worth-it-6394.md:70` (the rows it lists gain the credential line)
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Consumes: Task 1's `identity.read`.
- Produces: `credentialMeasure({ events, facts, chosenAt }) -> { reachable, unreachable, taken }`: `taken` = loop items in the period (`facts.loop` with `inPeriod`) whose `takenAt >= chosenAt`; `reachable` / `unreachable` = `waiting` events with `cause: 'credential'` and `at >= chosenAt` whose `agent` is not / is `hub-unreachable`. With no `chosenAt` all three are 0. `render({ …, credential })` prints, after the `named by the maintainer, not counted above` row: `credential waits with the hub reachable: {reachable} (with the hub unreachable: {unreachable}; items the loop took under the hub's identity: {taken})`, or with `taken === 0` `credential waits: not measured, the loop took no item under the hub's identity`.

- [ ] **Step 1: Write the failing tests**:
  - `AC13.1: engine report counts credential waits by the agent's word and the loop's items after chosenAt` — an events file with three loop items (one before `chosenAt`), credential waits with `agent` `ok`, `silent`, `hub-unreachable` ×2, one before `chosenAt`, and a non-credential setup wait; expect `credential waits with the hub reachable: 2 (with the hub unreachable: 2; items the loop took under the hub's identity: 2)`.
  - `AC13.1 (K is 0): with no item taken under the hub's identity the line is not measured`.
  - The golden fixture `report-expected.txt` gains the not-measured line after the `named by the maintainer` row.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: FAIL after Step 1 (no credential line)

- [ ] **Step 3: Implement**, then sweep prose that lists the report's rows:

Run: `git grep -n -F "named by the maintainer, not counted above" -- docs plugin ':!docs/superpowers'`
Expected (run at authoring time): `docs/journeys/read-whether-the-engine-is-worth-it-6394.md:70` and `plugin/bin/lib/engine/report.js:575`; the journey's row list gains `credential waits …`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/report.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/fixtures/report-expected.txt docs/journeys/read-whether-the-engine-is-worth-it-6394.md
git commit -m "Print the credential-wait measure in engine report — with the hub unreachable and the items it counts over"
```

---

### Task 14: Verification

**Role:** integration

**Files:**
- Test: `tests/bin-lib/engine/` (every suite, run, none changed)

- [ ] **Step 1: Run the engine's suites together**

Run: `node --test tests/bin-lib/engine/`
Expected: PASS, with the raw summary lines (`# tests`, `# pass`, `# fail 0`) quoted in the report.

- [ ] **Step 2: Run the impact-selected set** (the repository scans a module's own suites never select):

Run: `mkdir -p "$PIPELINE_RUN_DIR/evidence"`, then `npm test > "$PIPELINE_RUN_DIR/evidence/npm-test.txt" 2>&1`, then `tail -20 "$PIPELINE_RUN_DIR/evidence/npm-test.txt"` (`$PIPELINE_RUN_DIR` resolved per `_shared/pipeline-run-dir.md`: an absolute path under the main checkout)
Expected: `# fail 0`. `npm test -- --full` is CI's; read the PR's CI before calling this done.

- [ ] **Step 3: Check `engine.js` stayed additive**

Run: `git diff --stat main -- plugin/bin/engine.js` and `git diff main -- plugin/bin/engine.js | grep -c '^-[^-]'`
Expected: the removed lines are only the changed `createGithub` argument objects, the workLoop map key, `statusVerb`'s body and `checkVerb`'s credential block; no moved or reformatted code.

- [ ] **Step 4: Check no secret or person reached a committed file**

Run: `git diff main --name-only`, then `git grep -n -e "ghs_" -e "/Users/" -e "@" -- {each path it printed}`
Expected: no hit but code text (an `@` in a JSDoc or a regex is read and kept); control: `printf 'ghs_x\n' | grep -c ghs_` prints `1`.

---

## Self-review notes

- Spec coverage: every Deliverable and AC is mapped above; AC1.1's "passes unchanged" is waived in part, with the reason.
- The spec's 8-task estimate became 14 because of the 5-file limit per task: the client (4), its faults (6) and the per-step test (7) each touch `claim.js`, and the four verbs share `engine.js`.
- `docs/engine-setup.md` gains no "A push GitHub refuses" section here (a Non-goal: the setup document is part 7's); the suffix names the section part 7 writes.
