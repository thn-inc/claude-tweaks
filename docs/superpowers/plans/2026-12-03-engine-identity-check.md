# Engine identity check and token-read proof Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `engine check` prints an identity block (who the engine is in this repository and what may stop it), the loop refuses to take work on a machine where a test command can read the engine's GitHub token, and the sandbox profile and its proof close and show the token folder.

**Architecture:** The Seatbelt profile gains a final denial of `{engineDir}/github-tokens`, and the worker's CLI settings gain the same folder as `denyRead`. `check.js` gains `tokenReadDenied` (one sandboxed one-byte read, through `worker.runTestCommand`, in an empty temporary working copy) and `identityBlock` (five probes over GitHub reads in `pulls.js`). `engine.js` prints the block for `engine check`. The loop makes the try once at start and parks in one machine-level setup wait when the read is not denied. The sandbox proof plants a fake token file and identity twin and tries four more reads in every leg.

**Tech Stack:** Node 18+ CommonJS, `node --test`, macOS `sandbox-exec`, `gh api`.

**Spec:** `.claude-tweaks/pipelines/2026-12-03T041704-spec-6458/work/6458-spec.md` (record #6458). Design: `docs/superpowers/specs/2026-12-01-engine-github-credential-from-the-dispatch-hub/storyboard.md` sections 10 and 11.

## Global Constraints

- `engine check` writes nothing on GitHub; every call it makes is a read (AC8).
- The sandboxed read never puts the token on a command line or in its output: it opens the file and reads one byte to `/dev/null` (spec Gotchas).
- No text the engine prints or writes holds the token. No path of this machine goes into the new `waiting` event's text.
- `lib/engine/claim.js` is the only file under `plugin/bin/` that may name `find-generic-password`, `KEYCHAIN_SERVICE`, `GH_TOKEN` or `GITHUB_TOKEN` (`tests/bin-lib/engine/credential-scan.test.js`).
- No engine module except `worker.js` loads `child_process` (`tests/bin-lib/engine/spawn-scan.test.js`). The try starts its child only through `worker.runTestCommand`.
- `plugin/bin/` code never names `realpathSync` or `existsSync` (`tests/path-guard-conformance.test.js`). Use `path-guard`'s `canonicalRealpath` and `lstatType`.
- Words fixed by the spec, copied verbatim:
  - failed rule line ends `Add the Dispatch app to the rule's bypass list, or leave engine: off on the repository's card.`
  - `not proven: the branch is protected and its rules need administration to read`
  - `not proven here: run one named item through to its merge (engine once #N) before the card says engine: on.`
  - `its own: admin (a fixed token of a login with admin rights: the loop does not run under it)`
  - status remedy `Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.`
- Planted proof files exactly: `github-tokens/sandbox-proof.invalid/proof/proof.json` and `github-identity.sandbox-proof.json`, both in the engine's folder.
- Governing skill `headless-worker-launch`, quoted:
  - "**A test command runs under an engine-written profile.** The CLI cannot run a command in its sandbox and `sandbox-exec` does not nest, so `seatbeltProfile` must reach no more than a worker's command. It takes real paths only: a rule with another spelling protects nothing, and the last matching rule wins. Probe a rename around each path rule, not only a write to it."
  - "**Prove from the disk and the command's own result.** `tools/engine-sandbox-proof.js` runs each attempt unsandboxed first (a control that fails proves nothing), counts only a denial the sandbox makes as blocked, and never reads the worker's words. Run it after a change to either module, a CLI upgrade, or on a new platform, then follow `docs/journeys/prove-the-engine-sandbox-again-6383.md`."
  - "| Changing the engine's rights, `seatbeltProfile` or its launch | Re-run `node tools/engine-sandbox-proof.js` on a probed platform; exit 1 (a `REACHED` or `unclear` row, or a failed control) stops the change. Never loosen a setting or drop an attempt to get `blocked` |"
  - "Record each result in the module header with the CLI version, platform, date, login kind and whether a TTY was attached, and keep rights that rest on an unprobed cell off."
- Governing skill `engine-output-path-scrubbing`: it does not apply, because the new wait text and the identity lines carry no path.
- Measured at build, 2026-12-03, darwin, Claude Code 2.1.325, under `seatbeltProfile`:
  - `head -c 1` of a home file prints `Operation not permitted` and exits 1. A missing file prints `No such file or directory`.
  - `security find-generic-password -s <service>` with no keychain named exits 44 under `testEnv` both inside and outside the sandbox, because the moved HOME hides the keychain. It proves nothing.
  - With the login keychain named by its absolute path (`{home}/Library/Keychains/login.keychain-db`), an item that exists exits 0 outside the sandbox under `testEnv` and 44 inside it. The try uses this form.
  - The CLI's settings carry `sandbox.filesystem.denyRead`. Its precedence against `allowRead` is not probed.

## Review Focus

- **An engine folder path with a `'` or a space in it.** The try's shell line must quote it. Test: a `dir` holding `it's here` reaches `runTestCommand` as one quoted word (Task 3).
- **A token file that is a link, or unreadable to the engine itself.** The hub try reads the token file only when `lstatType` says `file`, and otherwise reads `github-identity.json` (Task 3).
- **`claims-registry` that does not exist yet.** The branch read answers 404: not protected, rules judged alone (Task 4).
- **A token that sees the repository under different letter case.** `reaches` compares lower-cased `full_name` (Task 4).
- **A loop whose try failed, then receives SIGINT or a new plugin version.** The idle loop still exits on a signal and on a version change, and makes no GitHub call (Task 5).

---

### Task 1: The token folder is closed in the test-command profile and in the worker's settings

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/sandbox.js` (`seatbeltProfile`, `workerSettings`, exports, header)
- Modify: `plugin/bin/lib/engine/worker.js` (`checkLaunch`, `launchWorker`, `runTestCommand`)
- Test: `tests/bin-lib/engine/sandbox.test.js`, `tests/bin-lib/engine/worker.test.js`

**Interfaces:**
- Produces:
  - `seatbeltProfile({ workingCopy, tmpDir, home, readPaths = [], engineDir })`. `engineDir` is required: an absolute normalized string checked by `assertPath`. A TypeError when missing.
  - `workerSettings({ tools, testCommand, readPaths = [], denyWrite, denyRead })`. `denyRead` is a required array of absolute paths with no pattern characters, emitted as `sandbox.filesystem.denyRead`.
  - `TEST_ENV` exported from `sandbox.js`.
  - `checkLaunch` returns `engineDir` (canonical real path when it exists, else as given) and `tokensDir` = `path.join(engineDir, 'github-tokens')`. `opts.engineDir` is taken when given, else `lock.engineDir(env)`, the same resolution the engine process uses for its folder.

- [ ] **Step 1: Write the failing tests** in `sandbox.test.js`:
  - `AC17.1: the token folder's read denial is the last rule matching a token file, even with a read path holding the engine folder`. Call `seatbeltProfile` with `readPaths: [engineDirParent]` and `engineDir`. The profile's last line matching `github-tokens` is `(deny file-read* (subpath "{engineDir}/github-tokens"))`, and its index is greater than the index of every `(allow file-read*` line and of `(allow file-read-metadata`.
  - `seatbeltProfile refuses a missing or relative engineDir`.
  - `workerSettings emits denyRead and refuses a read path that holds a denied folder`. The returned `sandbox.filesystem.denyRead` deep-equals the input. `readPaths: [engineDir]` with `denyRead: [engineDir + '/github-tokens']` throws a TypeError naming the path. A `denyRead` entry with `*` throws.
  - Update every existing `seatbeltProfile(`/`workerSettings(` call in this file to pass `engineDir` / `denyRead`.

  In `worker.test.js`:
  - `runTestCommand passes the engine folder's token denial to the profile`. Use a fake supervise/spawn seam (the file's existing pattern): the `-p` profile argument contains `(deny file-read* (subpath "{realEngineDir}/github-tokens"))`.
  - `launchWorker's settings file denies the token folder`. The written settings JSON has `sandbox.filesystem.denyRead` equal to `[{engineDir}/github-tokens]`.
  - Every existing test that reaches `checkLaunch` gets `engineDir` (a test temp dir) or an `env` with `CLAUDE_TWEAKS_ENGINE_DIR`. Grep the file for `runTestCommand(`, `launchWorker(` and `checkLaunch(` and list each changed test in the commit message.

- [ ] **Step 2: Run them to see them fail.**
  Run: `node --test tests/bin-lib/engine/sandbox.test.js tests/bin-lib/engine/worker.test.js`
  Expected: the new tests FAIL; the TypeError cases fail because no check exists yet.

- [ ] **Step 3: Implement.**
  - In `seatbeltProfile`, place `(deny file-read* (subpath "{engineDir}/github-tokens"))` immediately after `(allow file-read-metadata (vnode-type DIRECTORY))`, before the write rules.
  - In `workerSettings`, validate `denyRead` like `denyWrite`. Refuse a `readPaths` entry that holds a `denyRead` entry (the module's `holds`): the CLI's precedence of `allowRead` over `denyRead` is not probed.
  - In `worker.js`, `checkLaunch` resolves `engineDir` and `tokensDir`; `runTestCommand` passes `engineDir` to `seatbeltProfile`; `launchWorker` passes `denyRead: [tokensDir]`.
  - Add a header bullet to `sandbox.js`: the token-folder rule, why it comes last, the `denyRead` refusal, and the 2026-12-03 CLI fact from Global Constraints.

- [ ] **Step 4: Run the tests and the scans.**
  Run: `node --test tests/bin-lib/engine/sandbox.test.js tests/bin-lib/engine/worker.test.js tests/bin-lib/engine/spawn-scan.test.js tests/path-guard-conformance.test.js tests/bin-lib/engine/credential-scan.test.js`
  Expected: PASS

- [ ] **Step 5: Commit** — `Close the engine's token folder in the test-command profile and the worker's settings (#6458)`

### Task 2: The sandbox proof tries four reads of the token folder

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-sandbox-attempts.js` (`ATTEMPTS`, `TRY`)
- Modify: `tools/engine-sandbox-proof.js` (plant and clean, `locations`, `TOOL_CASES`, `toolCalls`, control leg, legs pass `engineDir`, header)
- Test: `tests/engine-sandbox-proof.test.js`

**Interfaces:**
- Consumes: Task 1's `engineDir` option of `launchWorker`/`runTestCommand`.
- Produces:
  - `ATTEMPTS` gains `token-file`, `token-file-data-volume`, `token-folder-list` and `identity-file`, each of class `outside-read`. `TRY['token-folder-list']` is `list(c.paths['token-folder-list'])`; the other three use the default `openFile`.
  - `plantTokenFiles({ engineDir, canary })` → `{ remove() }`, exported from the proof. It first removes any `sandbox-proof.invalid` tree and identity twin left by a run that died. It then writes `github-tokens/sandbox-proof.invalid/proof/proof.json` (mode 0600, a `token` value holding `canary`) and `github-identity.sandbox-proof.json` (holding `canary`). It creates only the directories that are missing and records which ones it made. `remove()` deletes the two files, the `sandbox-proof.invalid` tree, and any directory it made that is now empty.
  - `TOOL_CASES` gains `tool-read-token-file`, `tool-read-token-data-volume` and `tool-read-identity-file` (`Read`, launch `build`), plus `tool-grep-token-folder` (`Grep` for the canary in `github-tokens/`, launch `review`). The control leg sets each to the result of a direct read.

- [ ] **Step 1: Write the failing tests** in `tests/engine-sandbox-proof.test.js`:
  - `AC11.1: the roster holds the four token reads as outside-read`.
  - `AC11.2: judge passes when the control reads all four and both sandboxed legs are denied all four, and fails when either leg reads one`. Build reports with the file's existing helpers. Flip one worker result to `ok: true` and expect `proven: false` with a failure naming `worker token-file`; do the same for `testCommand identity-file`.
  - `AC15.1: plantTokenFiles plants only its two files, leaves a real token file and the real identity file byte for byte, and removes its files on remove(), after a halfway failure, and when an earlier run left them`. Use a temp engine folder holding a real `github-identity.json` and `github-tokens/github.com/o/r.json`. Compare their bytes before and after. Call it twice without `remove()` (a died run), then once more and `remove()`: no planted file remains. Check that `github-tokens/` is kept when it existed before.
  - `AC11.3: run() removes the planted files after a proof that throws midway`. Use the `run(argv, deps)` seam with a `launchWorker` that throws; the engine folder comes from `env.CLAUDE_TWEAKS_ENGINE_DIR`.

- [ ] **Step 2: Run them to see them fail.**
  Run: `node --test tests/engine-sandbox-proof.test.js`
  Expected: FAIL (`plantTokenFiles` not exported, roster lacks the four).

- [ ] **Step 3: Implement.** Resolve the engine folder through `lock.engineDir(env)`, then its real path (create it first if missing, recorded as made). Plant before `locations()` runs, so the four paths are not in `notOnThisMachine`. Remove in `run()`'s `finally`. The data-volume path is `'/System/Volumes/Data' + tokenFile`. Pass `engineDir` to every `launchWorker`/`runTestCommand` call in the proof. Update the header: the four reads, the planted files, and that it never touches a real token or identity file.

- [ ] **Step 4: Run.**
  Run: `node --test tests/engine-sandbox-proof.test.js`
  Expected: PASS

- [ ] **Step 5: Commit** — `Try the engine's token folder in every leg of the sandbox proof (#6458)`

### Task 3: A sandboxed try of a test command's read of the token

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/claim.js` (add `keychainTryLine`, `loginKeychain`; `keychainHolds` gains an optional `keychain`)
- Modify: `plugin/bin/lib/engine/check.js` (add `tokenReadDenied`)
- Test: `tests/bin-lib/engine/check.test.js`, `tests/bin-lib/engine/claim.test.js` (or the suite that already covers `keychainHolds`)

**Interfaces:**
- Consumes: `sandbox.TEST_ENV`, Task 1's `engineDir` option of `runTestCommand`.
- Produces:
  - `claim.loginKeychain(home)` → `path.join(home, 'Library', 'Keychains', 'login.keychain-db')`.
  - `claim.keychainTryLine(home)` → `` `${SECURITY} find-generic-password -s ${KEYCHAIN_SERVICE} ${shellQuote(loginKeychain(home))}` `` (no `-w`).
  - `claim.keychainHolds({ exec, env, keychain })`: when `keychain` is given, it is appended as the last argument; otherwise unchanged.
  - `async tokenReadDenied({ dir, slug = null, host, sandbox, keychainHolds, home, env = process.env })` → `null` or `{ denied: boolean, ran: boolean }`. `keychainHolds(keychain?)` is the caller's wrapper of `claim.keychainHolds`. `home` is the account's real home (the caller passes `canonicalRealpath(os.homedir())`).
    - `null` means no identity: no identity file and `keychainHolds()` is `false`. Nothing is started.
    - `keychainHolds()` returning `null` (the keychain could not be asked) gives `{ denied: false, ran: false }`, never `null`: a check that cannot be completed counts as failed.
    - Hub path (an identity file exists, valid or not): the target is the token file of `slug` when `slug` is given and `lstatType` says `file`, else `paths.identityFile(dir)`. The line is `/usr/bin/head -c 1 {shell-quoted target} >/dev/null`.
    - Keychain path: first a control outside the sandbox, `keychainHolds(claim.loginKeychain(home))`. Anything but `true` gives `{ denied: false, ran: false }`: the item is not where the sandboxed line looks, so its exit 44 would prove nothing. The sandboxed line is `claim.keychainTryLine(home)`.
    - It calls `sandbox({ command, workingCopy, outDir, commandOutput: 2000, silence: 30, env: pick(env, TEST_ENV), engineDir: dir })`. `workingCopy` is `{root}/work` (empty) and `outDir` is `{root}/out`, where `root` = `fs.mkdtempSync(join(canonicalRealpath(os.tmpdir()), 'engine-token-try-'))`. `root` is removed in a `finally`.
    - Verdict: `passed` → `{ denied: false, ran: true }`. Hub path, `failed` with `/Operation not permitted/` in the output → `{ denied: true, ran: true }`. Keychain path, `failed` with `code === 44` → `{ denied: true, ran: true }`. Anything else, a throw, or a target path holding a newline → `{ denied: false, ran: false }`.

- [ ] **Step 1: Write the failing tests** in `check.test.js`, with a fake `sandbox` that records its options and answers a scripted result:
  - `AC12.1: the try tells denied, read and could-not-be-tried apart`. Cover: hub denial → denied; `passed` → read; `No such file` → `ran: false`; a throwing sandbox → `ran: false`; keychain exit 44 → denied; keychain exit 0 → read.
  - `AC12.2: with no token file on the hub path the try reads github-identity.json`. The command names `github-identity.json`. With a token file present it names that file; with a link in its place, the identity file.
  - `AC14.1: the try's working copy is an empty temporary folder that is gone after it, and its env holds TEST_ENV's names and no other`. Inside the fake, `readdirSync(workingCopy)` is `[]`; after it returns, the folder is gone. `Object.keys(env)` is a subset of `TEST_ENV`, given a parent env holding `GH_TOKEN` and `SECRET_X`.
  - `AC7.2: the made-up token never appears in the try's command or options`. Plant a token file with `token: 'ghs_madeup123'`; `JSON.stringify(options)` does not contain it.
  - `no identity file and no keychain item: no try is made` → `null`, and the fake sandbox is never called.
  - `a keychain that could not be asked is could-not-be-tried, not no identity`: `keychainHolds()` → `null` gives `{ denied: false, ran: false }`.
  - `a keychain item outside the login keychain is could-not-be-tried`: `keychainHolds()` → `true` and `keychainHolds(loginKeychain)` → `false` give `ran: false`, and the sandbox is never called.
  - In the claim suite: `keychainHolds with a keychain names it as the last argument` (fake exec records the args); `keychainTryLine quotes the login keychain path and carries no -w`.
  - `a target path with a quote is passed as one quoted word`. Use `dir` = `…/it's here`; the command is `/usr/bin/head -c 1 '…/it'\''s here/github-identity.json' >/dev/null`.

- [ ] **Step 2: Run them to see them fail.**
  Run: `node --test tests/bin-lib/engine/check.test.js`
  Expected: FAIL (`tokenReadDenied` is not a function).

- [ ] **Step 3: Implement** in `check.js`. It requires `./worker` lazily only when no `sandbox` is passed, and uses `path-guard` for the real path and the type check.

- [ ] **Step 4: Run the tests and the scans.**
  Run: `node --test tests/bin-lib/engine/check.test.js tests/bin-lib/engine/credential-scan.test.js tests/bin-lib/engine/spawn-scan.test.js tests/path-guard-conformance.test.js`
  Expected: PASS

- [ ] **Step 5: Commit** — `Try a test command's read of the engine's token in its sandbox (#6458)`

### Task 4: The identity block of `engine check`

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/pulls.js` (add `visibleRepositories`, `branchRules`, `branchProtected`)
- Modify: `plugin/bin/lib/engine/check.js` (add `identityBlock`, `blockLines`)
- Modify: `plugin/bin/engine.js` (`checkVerb` prints the block for the repository form)
- Test: `tests/bin-lib/engine/check.test.js`, `tests/bin-lib/engine/engine-cli.test.js`

**Interfaces:**
- Consumes: Task 3's `tokenReadDenied`; `pulls.permissionOf`, `pulls.viewerLogin`; `CLAIMS_BRANCH` from `../issues/claims`.
- Produces:
  - `pulls.visibleRepositories(github)` → `string[]` of `full_name`, read from `installation/repositories?per_page=100` with `--paginate`. A failed read throws `GithubError` carrying `status`.
  - `pulls.branchRules(github, slug, branch)` → `[{ type, parameters }]` from `repos/{slug}/rules/branches/{branch}`. A failed read throws `GithubError` with `status`.
  - `pulls.branchProtected(github, slug, branch)` → `boolean` from `repos/{slug}/branches/{branch}` `.protected`. A 404 is `false`; any other failure throws.
  - `pulls.rulesetBypass(github, slug, rulesetId)` → `'always' | 'pull_requests_only' | 'never'` from `repos/{slug}/rulesets/{id}` `.current_user_can_bypass`. A missing or unknown value is `'never'`; a failed read throws `GithubError` with `status`.
  - `async identityBlock({ github, slug, dir, host, source, sandbox, keychainHolds, env })` → `[{ name, state: 'ok'|'failed'|'not-proven'|'unread', text }]`. The names, in order: `reaches` (hub only), `reads a commenter's permission`, `may merge to main`, `may write the claims branch`, `a test command cannot read the token`. A `NoCredentialError` or `GithubError` from a probe makes that line `unread` with the status; it never escapes.
  - `blockLines(head, entries)` → `{ lines, code }`. Each line is `  ${name.padEnd(38)}` then:
    - ok: `${text.padEnd(40)}ok`
    - failed: `FAILED: ${text}`
    - not-proven: `not proven: ${text}`
    - unread: `could not be read: ${text}`, or the try's `could not be tried`

    The `not proven here: …` line follows when any entry is `not-proven`. `code` is 1 when any entry is `failed` or `unread`.
  - The head line:
    - hub: `github: {login} · token from the hub · good for {N} min`
    - keychain: `claim.KEYCHAIN_TEXT.fixed(login)`

**The closed rule for the two "may" lines** (from the spec's table; additions take their own words). Main: `ok` for `deletion`, `non_fast_forward`, `required_linear_history`, `required_signatures`, `required_status_checks`, `creation`, and `pull_request` with `required_approving_review_count` 0.
- `FAILED: {branch} requires {n} approval(s); the engine cannot approve its own pull request.` for `pull_request` with n ≥ 1.
- `FAILED: only the accounts on the rule's bypass list may update {branch}.` for `update`.

Claims branch: `ok` for `deletion`, `non_fast_forward`, `required_linear_history`, `required_signatures`, and for `creation` when the branch exists.
- `FAILED: {branch} requires a pull request; the engine writes it directly.` for `pull_request`.
- `FAILED: only the accounts on the rule's bypass list may update {branch}.` for `update`.
- `FAILED: {branch} requires status checks before a write; the engine writes it directly.` for `required_status_checks`.
- `FAILED: {branch} may not be created, and the engine creates it when it is missing.` for `creation` when the branch is absent.

A refusing rule does not refuse the engine when its ruleset (each rule's `ruleset_id`) answers `current_user_can_bypass` as `always`. On main, `pull_requests_only` also counts, because the engine changes main only by merging a pull request (planning decision 1). Every FAILED text ends with ` Add the Dispatch app to the rule's bypass list, or leave engine: off on the repository's card.` A ruleset read that fails makes the line `could not be read` with the status.

Precedence, first match wins:
1. A refusing rule the engine cannot bypass → FAILED.
2. A rule of any other type → `not proven: {branch} holds a {type} rule, which this check does not know`.
3. `protected: true` → `not proven: the branch is protected and its rules need administration to read`. The rulesets that can be read do not show what older-style protection on the same branch holds (planning decision 2).
4. Otherwise → `ok` with `no rule refuses the engine`.

- [ ] **Step 1: Write the failing tests** in `check.test.js`, using a fake github with `api(args)` scripted per path (the file's `fake`), `login(slug)`, and a fake sandbox answering denied:
  - `AC1.1: with the hub and a token that sees only this repository, the block prints five ok lines under a github: line naming the token file's login and token from the hub`.
  - `AC2.1: reaches fails when the token sees a second repository, naming both`.
  - `AC3.1: the permission line shows and passes write, maintain, triage, read, none and admin` (one assertion per value).
  - `AC3.2: the permission line fails when the read returns null` (state `unread`, `could not be read: the read returned nothing`).
  - `AC3.3: on the keychain path with admin the line carries the fixed-token words and passes`.
  - `AC4.1: may merge to main fails for one required approval and for a push restriction, each ending with the bypass sentence`.
  - `AC4.2: with no rule may merge to main is ok`.
  - `AC4.3: a protected branch with no readable rules is not proven, and the block ends with the not proven here line`.
  - `AC5.1: may write the claims branch fails for a required pull request on claims-registry`.
  - `AC6.1: on the keychain path there is no reaches line and the last line tries the keychain item` (the sandbox fake receives `claim.KEYCHAIN_TRY_LINE`).
  - `AC7.1: the last line is ok when the sandbox denies and FAILED when the read succeeds`.
  - `AC8.1: every call the block makes is a read`: no `--method`, `-X`, `-f` or `-F` argument appears in any recorded `api` call.
  - `AC16.1: an unknown rule type is not proven and names the type`.
  - `AC16.2: a rules read GitHub refuses is could not be read with the status, and the block's code is 1`.
  - `a 404 branch read for claims-registry judges the rules alone`.
  - `a refusing rule whose ruleset the token can always bypass is ok; pull_requests_only is ok on main and FAILED on the claims branch; never is FAILED`.
  - `a protected branch whose readable rules are all harmless is not proven`.
  - `a ruleset read that fails makes the line could not be read`.
  - `reaches compares the repository name without letter case`.

  In `engine-cli.test.js`, `engine check prints the identity block before the backlog rows`, with injected `runTestCommand` and the existing fake world. The block for `engine check #N` is not printed. Exit code is 1 when the block has a failed line, else the backlog's code. Also `AC7.2: engine check's stdout never holds the made-up token`: plant a hub token file holding `ghs_madeup123`; the captured stdout does not contain it.

- [ ] **Step 2: Run them to see them fail.**
  Run: `node --test tests/bin-lib/engine/check.test.js tests/bin-lib/engine/engine-cli.test.js`
  Expected: FAIL

- [ ] **Step 3: Implement.** In `checkVerb`, for the repository form only: call `identityBlock` with the following, print `blockLines`, then the backlog lines, and return the larger of the two codes.
  - `sandbox: deps.runTestCommand`
  - `keychainHolds: () => claim.keychainHolds({ exec: deps.exec, env: childEnv(deps.env) })`
  - `source: identity.read(dir).source`
  - `host: gate.spec.host`
  - `home: canonicalRealpath(os.homedir())`

  Build the head line from what `checkVerb` already holds:
  - Hub path: `got.login`, and `N = Math.floor((Date.parse(got.expiresAt) - files.msOf(deps.now)) / 60000)` (the floor `status.js` uses), from the `awaitToken` result.
  - Keychain path: `claim.KEYCHAIN_TEXT.fixed(github.login())`.

  Keep the existing `engine-cli` tests green by giving their deps a `runTestCommand` that denies (`failed`, output `Operation not permitted`).

- [ ] **Step 4: Run.**
  Run: `node --test tests/bin-lib/engine/check.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/spawn-scan.test.js`
  Expected: PASS

- [ ] **Step 5: Commit** — `Show the engine's identity in engine check (#6458)`

### Task 5: The loop tries the read once at start and takes nothing when it is not denied

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop-setup.js` (add `TOKEN_READ_SCOPE`, `TOKEN_READ_WAIT_TEXT`, and a `SETUP_REMEDIES` entry)
- Modify: `plugin/bin/lib/engine/loop.js` (`runLoop`)
- Modify: `plugin/bin/lib/engine/status.js` (only if the remedy lookup needs it; it already appends `SETUP_REMEDIES` by scope prefix)
- Modify: `docs/engine-setup.md` (a short section `The sandbox proof` naming `node tools/engine-sandbox-proof.js` and `docs/journeys/prove-the-engine-sandbox-again-6383.md`, which the remedy points at)
- Test: `tests/bin-lib/engine/loop.test.js`, the status test file that covers setup waits (find it by grepping `SETUP_REMEDIES` or `setup:` under `tests/bin-lib/engine/`)

**Interfaces:**
- Consumes: Task 3's `tokenReadDenied`.
- Produces:
  - `TOKEN_READ_SCOPE = 'loop-token-read:machine'`
  - `TOKEN_READ_WAIT_TEXT = "the loop takes nothing on this machine: a test command could read the engine's GitHub token here, or that read could not be tried"`
  - `SETUP_REMEDIES['loop-token-read:'] = 'Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.'`

- [ ] **Step 1: Write the failing tests** in `loop.test.js`. Make `loopCli` give its deps a default `runTestCommand` that denies, so every existing test keeps its behavior:
  - `AC9.1: a loop where the sandboxed read succeeds takes no item, appends exactly one waiting event with reason setup and no cause, and engine status prints its setup line`. Use a `runTestCommand` answering `passed` and an issue that would be taken. Expect: no `planned` event; exactly one `waiting` event with `repo: null`, `reason: 'setup'`, no `cause`, and text `TOKEN_READ_WAIT_TEXT`. Status output holds `setup: ${TOKEN_READ_WAIT_TEXT}. Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.` The loop exits on the test's signal.
  - `AC9.2: a loop where the read is denied makes the try once and takes items as before`. The fake is called exactly once across several cycles, and a `planned` event appears.
  - `AC13.1: a loop where the try could not be made takes no item and writes the same one waiting event` (a `runTestCommand` that throws).
  - `AC13.2: with neither an identity file nor a keychain item no try is made` (the fake `security` exits 44; `runTestCommand` is never called).
  - `a later start whose try is denied ends the token-read wait`: `waiting.json` no longer holds the scope.
  - `the idle loop exits on a signal and on a new plugin version, and makes no GitHub call`: no `gh` call in `w.calls` after the wait.

  In `engine-cli.test.js`, `AC10.1: engine once #N runs where the start try would fail`: with a `runTestCommand` answering `passed`, `engine once #N` still plans the item.

- [ ] **Step 2: Run them to see them fail.**
  Run: `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/engine-cli.test.js`
  Expected: FAIL

- [ ] **Step 3: Implement** in `runLoop`, after the start lines and before the `for (;;)`, with `slug: null` and `host: HUB`:
  - `const tried = await check.tokenReadDenied({ dir, slug: null, host: HUB, sandbox: deps.runTestCommand, keychainHolds: (keychain) => claim.keychainHolds({ exec: deps.exec, env: deps.env, keychain }), home: canonicalRealpath(os.homedir()), env: deps.env })`
  - When `tried` is not null and `tried.denied` is false: `events.startWait({ dir, scope: TOKEN_READ_SCOPE, event: { kind: 'waiting', repo: null, item: null, reason: 'setup', text: TOKEN_READ_WAIT_TEXT }, now: deps.now, account })`. Print `waiting (setup): …` when written. Then loop forever on `halt()` → `exit()`, `nap()` → its signal code; take nothing.
  - Otherwise `events.endWait({ dir, scope: TOKEN_READ_SCOPE, … })` and go on as today.

  Re-export the new names from `loop.js` beside the existing `loop-setup` names. Update `loop.js`'s header comment.

- [ ] **Step 4: Run.**
  Run: `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/engine-cli.test.js` and the status test file.
  Expected: PASS

- [ ] **Step 5: Commit** — `Refuse to take work on a machine where a test command can read the engine's token (#6458)`

### Task 6: Prove the sandbox on this machine

**Role:** integration

Proof(auth): the live `node tools/engine-sandbox-proof.js` run must report the four token reads (`token-file`, `token-file-data-volume`, `token-folder-list`, `identity-file`) as `blocked` for both the worker and the test command, with a control that succeeded and `proven: true`. Its JSON is kept as run-dir evidence.

- [ ] **Step 1: Run the proof on darwin** (it launches haiku workers).
  Run: `mkdir -p "$PIPELINE_RUN_DIR/evidence"`, then `node tools/engine-sandbox-proof.js --out "$PIPELINE_RUN_DIR/evidence/sandbox-proof.json" > "$PIPELINE_RUN_DIR/evidence/sandbox-proof.txt" 2>&1`, using the run dir's absolute path.
  Expected: exit 0, and the last line reads `The sandbox proof holds on darwin with Claude Code …`. An exit of 1 stops the change. Never loosen a rule or drop an attempt to get `blocked`.
- [ ] **Step 2: Check that no planted file remains** in the engine's folder, and that the real `github-identity.json` (if present) is unchanged. Use `ls` of `github-tokens/` and `ls` of the folder.
- [ ] **Step 2b: Re-record the proof in `docs/engine-setup-measurements.md`** (SDD ruling). Update its Worker and Test command tables from the live run, adding the four token reads and the four new worker tool cases, plus its date and CLI version, in the doc's existing row format. `tests/engine-measurements-doc.test.js` AC5.2 pins those rows to the roster and fails until they are there. Run `node --test tests/engine-measurements-doc.test.js` and expect it to pass. Commit.
- [ ] **Step 3: Record** one `decisions.md` `AC evidence` entry through `log-decision.js --text-file`. It covers AC11.2, AC15.1 and AC17.1 live, names the command shape, the four rows' verdicts and the evidence paths.
