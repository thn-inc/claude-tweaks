# Engine Test Step Dependencies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a project card names `tests.install`, the engine's Test step installs the repository's dependencies in a registry-only install sandbox before it runs `tests.affected`, so a pnpm workspace tested with Vitest can switch the engine on (#6478).

**Architecture:** A per-install CONNECT proxy in the engine process (`registry-proxy.js`) admits `registry.npmjs.org:443` alone. `sandbox.js` builds an install profile (today's `seatbeltProfile` plus filtered write rules for an engine-owned package store and package-manager home, pnpm's three per-user `/tmp` folders, and `network-outbound` to the proxy's loopback port only). `worker.js` gains `runInstallCommand` beside `runTestCommand`, sharing its launch machinery. `test-step.js` runs the install on the committed tree, puts the tree back, then runs the test command with the engine-owned package-manager home readable. A card without `tests.install` runs exactly as today.

**Tech Stack:** Node 18+ CommonJS, no dependencies; `node:http`/`node:net` for the proxy; macOS Seatbelt (`sandbox-exec`); `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T184907-spec-6478/work/6478-spec.md` (record #6478). Its Current State holds the measurements the design rests on.

Scope keywords: tests.install, runInstallCommand, installProfile, registry-proxy, PNPM_HOME

Waived tools/engine-sandbox-attempts.js: read only; its `curl`, `curl-no-proxy`, `tcp-443`, read and write attempts already cover the install leg.
Waived tests/bin-lib/engine/project-card.test.js: read only; it pins this repository's own card, which keeps no `tests.install`, and Task 1 runs it.
Waived tests/bin-lib/engine/spawn-scan.test.js: read only; it walks every engine file, the new proxy module included, with no list to extend, and Tasks 2 and 4 run it.
Waived tests/bin-lib/engine/engine-setup-doc.test.js: read only unless a pin needs the new text; Tasks 7 and 8 run it.

## Spec coverage

| AC clause | Covered by |
|---|---|
| AC1.1 | Task 6 (`--real-only --repo --ref --install`), Task 8 Step 2 (both probe commits measured) |
| AC1.2 | Task 8 Step 3 (`docs/engine-setup-measurements.md`) |
| AC2.1 | Task 2 (refused targets), Task 3 (install profile lines), Task 6 (`judge: the install leg must hold too`), Task 8 Step 1 |
| AC2.2 | Task 4 (`runTestCommand with packages reads the package-manager home`), Task 6, Task 8 Step 1 |
| AC3.1 | Task 4 (`runTestCommand without packages spawns today's profile and environment`), Task 5 (`without tests.install no install runs`) |
| AC4.1 | Task 5 (failed, cannot start, interrupted, throws) |
| AC4.2 | Task 5 (each case through an injected `runInstallCommand`) |
| AC5.1 | Task 1 (validator and admit tests) |
| AC5.2 | Task 1 |
| AC6.1 | Task 3 (header comment) |
| AC7.1 | Task 7 (`## A repository's dependencies`) |

## Global Constraints

- The repository is public: no local path, account name, user name or email in any committed file, issue or PR text. Write paths as `~`, `<engine folder>`, `/private/tmp/pnpm-*-<uid>` or placeholders.
- Only `plugin/bin/lib/engine/worker.js` may load `child_process` under `plugin/bin/lib/engine/` (`tests/bin-lib/engine/spawn-scan.test.js`). The proxy module uses `node:http`/`node:net` only.
- The allowed registry target is exactly `registry.npmjs.org:443`. Every other CONNECT target (another host, another port, an IP literal, another letter case, a trailing dot) and every plain-HTTP request is answered `403`.
- Seatbelt: an appended unfiltered allow (`(allow file*)`, `(allow default)`) does not override an earlier filtered deny (measured); every install allowance is a filtered rule, and the token-folder denial is repeated as the profile's last rule.
- pnpm 12 ignores `npm_config_store_dir` and honours `pnpm_config_store_dir`; it honours `HTTPS_PROXY`; it takes locks in `/private/tmp/pnpm-store-operation-locks-<uid>`, `/private/tmp/pnpm-dir-locks-<uid>` and `/private/tmp/pnpm-modules-swaps-<uid>` regardless of `TMPDIR` (measured).
- `tests.install` takes `tests.affected`'s character rule: `/^[A-Za-z0-9._\/:=-]+( [A-Za-z0-9._\/:=-]+)*$/` (`admit.js`'s `AFFECTED`).
- An install failure is a setup fault (a setup wait), never a test failure (spec AC4).
- The install's temporary directory and process record keep the `test-` prefix, so `resume.js`'s sweep of `workers/test-*` and `test-*.pid.json` covers a stopped install too.
- Engine files are on the guarded list: the merge is held for the maintainer.

## Review Focus

1. A CONNECT spelled close to the registry (`REGISTRY.NPMJS.ORG:443`, `registry.npmjs.org.:443`, `registry.npmjs.org:80`, `104.16.0.1:443`) must be refused: Task 2 pins each.
2. An install that rewrites a tracked file (a non-frozen lockfile) must not change what is tested: Task 5 restores the committed tree after the install and pins that the test command sees the committed content.
3. A proxy left listening after a launch throws, is stopped, or the spawn fails: Task 4 pins that `close()` ran on every path.
4. An engine stop during the install is `interrupted`, never a setup wait, and its leftovers carry the `test-` prefix: Task 4 and Task 5 pin both.
5. A card with `tests.install: ""` or a value with `&&` must wait in setup naming `tests.install`, not reach the launcher: Task 1 pins it.

---

### Task 1: The optional `tests.install` card key

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js:858-890` (`validateProjectCard`)
- Modify: `plugin/bin/lib/engine/admit.js:264`
- Modify: `plugin/engine/examples/project-card.yml`
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/admit.test.js`

**Interfaces:**
- Produces: `card.tests.install` — absent, or a string the validator accepts and admit has checked against `AFFECTED`. `PROJECT_CARD_SECTIONS.tests` stays `['affected', 'full']` (the required list the doc table pins).

**Covers:** AC5.1, AC5.2.

- Proof(public-contract): the project card gains one optional key, `tests.install`; a card without it validates, is admitted and runs the Test step with the same profile and environment as before (this task's validator and admit tests, Task 4's unchanged-profile test, Task 5's no-install test), and `docs/engine-files.md` documents the key as optional (Task 7).

- [ ] **Step 1: Write the failing tests** — in `shapes.test.js`: `tests.install is optional and, when present, must be a string` (a card without it validates; with `install: pnpm install --frozen-lockfile` validates; with `install: 1` fails with an error that names `tests.install must be a string`). In `admit.test.js`, beside the existing `tests.affected` setup cases: `setup: a tests.install outside the allowed characters waits, naming tests.install` (cases `""` via `install: ""`, `&&`, a quote, two spaces; each waits in setup with text containing `tests.install may hold only letters, digits and ._/:=-, in words one space apart`, nothing claimed or written) and `a card with a valid tests.install, or none, is admitted`.
- [ ] **Step 2: Run them to verify they fail**
  Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/admit.test.js`
  Expected: FAIL (the new cases).
- [ ] **Step 3: Implement** — `validateProjectCard`: when `card.tests` is an object and has `install`, push `tests.install must be a string` unless it is a string. `admit.js` after line 264: `if ('install' in card.tests && !AFFECTED.test(card.tests.install)) return setup('tests.install may hold only letters, digits and ._/:=-, in words one space apart');`. Example card: add a commented line under `tests:` — `# install: pnpm install --frozen-lockfile  # optional: run before affected, in a registry-only sandbox; this repository has no dependencies`.
- [ ] **Step 4: Run to verify they pass**, plus `node --test tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/project-card.test.js tests/bin-lib/engine/engine-files-doc.test.js` (the example and doc pins must stay green).
- [ ] **Step 5: Commit** — `Add the optional tests.install key to the project card — validated, and checked at admit like tests.affected`.

### Task 2: The registry proxy

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/registry-proxy.js`
- Test: `tests/bin-lib/engine/registry-proxy.test.js`
- Modify: `tests/loopback-suites.txt` (the new suite listens on loopback; add it with the comment form the file uses: `# listens via plugin/bin/lib/engine/registry-proxy.js — http.createServer().listen on 127.0.0.1`)

**Interfaces:**
- Produces: `REGISTRY_TARGETS` (frozen `['registry.npmjs.org:443']`) and `startRegistryProxy({ allowed = REGISTRY_TARGETS, connect = net.connect } = {}) -> Promise<{ port: number, url: string, seen: () => Array<{ target: string, how: 'CONNECT' | 'http', admitted: boolean }>, close: () => Promise<void> }>`. Listens on `127.0.0.1` port 0; `url` is `http://127.0.0.1:{port}`. A CONNECT whose `req.url` is exactly an `allowed` entry is tunnelled (`200 Connection Established`, then piped both ways; an upstream error answers `502` and destroys the socket); every other CONNECT and every plain request is `403` and closed. `close()` stops listening and destroys open sockets; calling it twice is harmless. `seen()` returns a copy. Header comment: what it admits, that Seatbelt cannot filter by host name so the host list lives here, and that it never resolves a refused name.

- [ ] **Step 1: Write the failing tests** — with a fake `connect` that returns a local echo socket (no real network): `a CONNECT to registry.npmjs.org:443 is tunnelled and recorded admitted`; `every other CONNECT target is refused with 403 and recorded refused` over `['github.com:443', 'REGISTRY.NPMJS.ORG:443', 'registry.npmjs.org.:443', 'registry.npmjs.org:80', '104.16.0.1:443']`, asserting the fake `connect` was never called for them; `a plain HTTP request is refused with 403`; `an upstream connect error answers 502`; `close() stops listening, and a second close() resolves`.
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/bin-lib/engine/registry-proxy.test.js`
  Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `registry-proxy.js` per the interface.
- [ ] **Step 4: Run to verify they pass**, plus `node --test tests/engine-loopback-list.test.js tests/bin-lib/engine/spawn-scan.test.js`.
- [ ] **Step 5: Commit** — `Add the engine's registry proxy — admits registry.npmjs.org:443 alone`.

### Task 3: The install profile, its environment and the engine-owned package folders

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/sandbox.js` (header comment; new builders; `testEnv`)
- Modify: `plugin/bin/lib/engine/paths.js` (beside `tokensDir`, line 113)
- Test: `tests/bin-lib/engine/sandbox.test.js`

**Interfaces:**
- Produces (`paths.js`): `packageStore(dir) -> path.join(dir, 'packages', 'store')`, `packageHome(dir) -> path.join(dir, 'packages', 'home')`, both exported.
- Produces (`sandbox.js`, exported):
  - `PNPM_TMP_FOLDERS` — frozen `['pnpm-store-operation-locks', 'pnpm-dir-locks', 'pnpm-modules-swaps']`; `pnpmTmpFolders(uid) -> string[]` — `/private/tmp/{name}-{uid}` for each (uid a non-negative integer, else TypeError).
  - `installProfile({ workingCopy, tmpDir, home, readPaths = [], tokensDirs, writePaths, proxyPort }) -> string` — `seatbeltProfile({ workingCopy, tmpDir, home, readPaths, tokensDirs })` followed by, in order: `(allow file-read* file-write* (subpath …))` naming every `writePaths` entry; `(allow network-outbound (remote ip "localhost:{proxyPort}"))`; and last `(deny file-read* file-write* (subpath …))` naming every `tokensDirs` entry. Refuses (TypeError): a `writePaths` entry that fails `assertPath`, is a home or holds one (`assertNotHome` with identity realpath), holds a closed root, holds or lies in the working copy, or holds a `tokensDirs` entry; an empty `writePaths`; a `proxyPort` that is not an integer in 1..65535.
  - `installEnv(parentEnv, { tmpDir, packageHome, packageStore, proxyUrl })` — `testEnv(parentEnv, { tmpDir })` plus `PNPM_HOME: packageHome`, `pnpm_config_store_dir: packageStore`, and `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `http_proxy` all `proxyUrl`.
  - `testEnv(parentEnv, { tmpDir, packageHome })` — unchanged when `packageHome` is undefined; with it, adds `PNPM_HOME: packageHome`.
**Covers:** AC6.1 (the header comment), AC2.1's profile half (what the install sandbox opens).

- Header comment (spec AC6): a new bullet **Dependencies (#6478)** recording both candidates and the measured reasoning from the spec's Current State: candidate B (a read-only opening of a package store the card names) refused because pnpm ≥ 12 writes its store's `index.db` and an operation lock (`ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK`) and three per-user `/tmp` folders, and a writable shared store would let a test command alter packages every project on the machine installs; candidate A (an engine install step outside the test sandbox) chosen, with what the install profile opens and why (engine-owned store and package-manager home, pnpm's `/tmp` folders, loopback to the proxy; the host list lives in the proxy because Seatbelt filters only by address); the precedence finding (bare allows do not override filtered denies); and the residuals from the spec's Gotchas (shared pnpm lock folders: denial of service against the user's own pnpm; a build script can write the engine-owned store; the registry serves whatever a lockfile names). Name the date, platform and pnpm/Node versions measured (2026-12-04, darwin arm64, pnpm 9.15.0 switching to the pinned 12.21.0, Node 26). No local paths.

- [ ] **Step 1: Write the failing tests** in `sandbox.test.js`: `installProfile: the test profile, then the write paths, then loopback to the proxy port, then the token denial last` (assert the exact lines after the `seatbeltProfile` prefix for one write path, port 4567 and one tokens dir; assert the prefix equals `seatbeltProfile(...)` of the same arguments); `installProfile refuses a write path that is home, holds home, holds a closed root, holds the working copy or a token folder, and an empty list or a bad port` (one assert.throws per case); `pnpmTmpFolders names the three folders under /private/tmp with the uid`; `installEnv adds PNPM_HOME, pnpm_config_store_dir and the four proxy variables to testEnv`; `testEnv without packageHome is unchanged, and with it adds PNPM_HOME alone` (the first half: `deepStrictEqual(testEnv(env, { tmpDir }), <today's literal object>)`); in a `paths` assertion: `packageStore and packageHome lie under the engine folder's packages/`.
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/bin-lib/engine/sandbox.test.js`
  Expected: FAIL (the new cases).
- [ ] **Step 3: Implement** per the interface, and write the header bullet.
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** — `Add the install sandbox profile and environment — engine-owned packages, pnpm's lock folders, loopback to the proxy only`.

### Task 4: `runInstallCommand`, and the test command's package-manager home

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/worker.js:41-62` (header), `:783-875` (`runTestCommand`), `:893` (exports)
- Test: `tests/bin-lib/engine/worker.test.js`

**Interfaces:**
- Consumes: Task 2's `startRegistryProxy`; Task 3's `installProfile`, `installEnv`, `testEnv`, `pnpmTmpFolders`, `packageStore`, `packageHome`.
- Produces: `runInstallCommand(opts, deps) -> Promise<{ outcome: 'passed'|'failed'|'interrupted', reason, code, signal, output, cut, detail, hosts }>` with the same `opts` as `runTestCommand` (`command, workingCopy, outDir, engineDir, commandOutput, silence, signal, platform, env, readPaths`) and the same refusals, supervision, process record, `exit 0` start-up probe, output tail and take-away of the temporary directory. `hosts` is the proxy's `seen()`. `deps` gains `startProxy` (default `startRegistryProxy`) and `uid` (default `process.getuid()`). Before the launch it creates `packageStore(checked.engineDir)` and `packageHome(checked.engineDir)` (`mkdirSync`, recursive, mode 0700), starts the proxy, and builds `installProfile({ …, writePaths: [store, home, ...pnpmTmpFolders(uid)], proxyPort })` with `installEnv(env, { tmpDir, packageHome, packageStore, proxyUrl })`; the proxy is closed in a `finally` on every path, a throw included. Temporary directory and pid file keep the `test-` prefix.
- Produces: `runTestCommand` accepts `packages: true` — then `packageHome(checked.engineDir)` joins the read paths and `testEnv` receives `packageHome`. Without it, the spawn's profile and environment are byte-identical to today's.
**Covers:** AC3.1 (unchanged profile and environment without `packages`), AC2.2 (the test command gains only the package-manager home).

- Implementation shape: extract the body of `runTestCommand` after `checkLaunch` into one internal `runSandboxed({ checked, command, …, profileFor(tmpDir, readPaths), envFor(tmpDir) }, own)`; both exported functions call it. Header comment: one paragraph for the install command (what differs from a test command, and that its leftovers share the `test-` names).

- [ ] **Step 1: Write the failing tests** (reuse `testRig`; give it a fake `startProxy` resolving `{ port: 4567, url: 'http://127.0.0.1:4567', seen: () => [{ target: 'registry.npmjs.org:443', how: 'CONNECT', admitted: true }], close }` with a counting `close`, and `uid: 501`): `an install command runs sandbox-exec with installProfile and installEnv, and returns the proxy's hosts` (assert args equal `['-p', installProfile({ …writePaths: [store, home, '/private/tmp/pnpm-store-operation-locks-501', '/private/tmp/pnpm-dir-locks-501', '/private/tmp/pnpm-modules-swaps-501'], proxyPort: 4567 }), '/bin/sh', '-c', COMMAND]`, env equals `installEnv(...)`, both package folders exist with mode 0700, result `hosts` deepEquals the fake's); `the proxy is closed after a pass, a failure, a stop and a spawn that throws` (close count 1 in each); `an install command's leftovers carry the test- prefix`; `runTestCommand with packages reads the package-manager home and sets PNPM_HOME`; `runTestCommand without packages spawns today's profile and environment` (existing first test already pins this; add an explicit `packages: false` case asserting the same args and env).
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/bin-lib/engine/worker.test.js`
  Expected: FAIL (the new cases).
- [ ] **Step 3: Implement** per the interface.
- [ ] **Step 4: Run to verify they pass**, plus `node --test tests/bin-lib/engine/spawn-scan.test.js tests/bin-lib/engine/step-start.test.js` (the leftover sweep).
- [ ] **Step 5: Commit** — `Add runInstallCommand — the card's install under the install sandbox, with the registry proxy around it`.

### Task 5: The Test step installs before it tests

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/test-step.js` (header and `runTest`)
- Modify: `plugin/bin/lib/engine/run-item.js:531-534`
- Modify: `tools/engine-replay-score/score-item.js:332-334`, `:367`
- Test: `tests/bin-lib/engine/test-step.test.js`

**Interfaces:**
- Consumes: Task 4's `runInstallCommand` and `runTestCommand({ packages })`.
- Produces: `runTest({ ctx, tree, command, signal, runTestCommand, runInstallCommand = require('./worker').runInstallCommand })`. When `ctx.projectCard.tests.install` is a non-empty string: after the restore at the committed tree, `await runInstallCommand({ command: install, workingCopy: workDir, outDir, commandOutput, silence, signal, engineDir: ctx.dir })`; then `restoreTree` again (ignored installs survive it); then the test command with `packages: true`. Install `interrupted` → the same interrupted result shape the test command's interruption returns, after a best-effort `putBack`. Install `failed` (any reason) or a throw, or a non-object answer → `fault('the install command failed ({how}): {last non-empty output line}' + putBack)` where `{how}` is `exit {code}`, `signal {signal}` or the runner's `detail` for `launch-error`. After the install and before the second restore, check HEAD and the index the way the test command's check does (`workspace.headAt(at) !== before || workspace.indexTree(at) !== tree`): a move returns `{ outcome: 'failed', …, treeMoved: true, setupFault: true, detail: 'HEAD or the index moved while the install command ran; the committed tree is not what would be tested' }` and the test command does not run. A throw from the second `restoreTree` returns `fault('the working copy could not be put back at the committed tree after the install: {err}')` and the test command does not run. With no `tests.install`, `runInstallCommand` is never called and `runTestCommand` receives no `packages` key. `run-item.js` passes `runInstallCommand: s.deps.runInstallCommand`; `score-item.js` passes `runInstallCommand: deps.runInstallCommand` and defaults it to `worker.runInstallCommand` beside `runTestCommand`.

**Covers:** AC4.1, AC4.2, AC3.1 (no install without the key).

- [ ] **Step 1: Write the failing tests** (reuse `world()` and `fakeRunner`; a card `{ tests: { affected: 'npm test', install: 'pnpm install --frozen-lockfile' } }`): `with tests.install the install runs first, then the test command with packages` (order of calls; install opts carry the card's command, workDir, engineDir); `a failed install is a setup fault with one line, and the test command does not run` (exit 1 with output ending `ERR_PNPM_X boom\n` → `setupFault: true`, detail contains `the install command failed (exit 1): ERR_PNPM_X boom`); `an install that cannot start is a setup fault`; `an interrupted install is interrupted, not a fault, and the test command does not run`; `an install that throws is a setup fault with the working copy put back`; `an install that edits a tracked file does not change what is tested` (the fake install rewrites `a.txt`; the fake test runner's `act` reads `a.txt` and records `a\n`); `an install that moves HEAD or the index is treeMoved, and the test command does not run` (the fake install commits; then a second case stages a change); `an install that leaves a nested repository is a setup fault naming the put-back after the install` (the fake install makes `nested/.git`; detail contains `after the install`); `without tests.install no install runs and the test command gets no packages key`.
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/bin-lib/engine/test-step.test.js`
  Expected: FAIL (the new cases).
- [ ] **Step 3: Implement** per the interface; header comment: one paragraph on the install (where it runs, the second restore, why a failure is a setup fault).
- [ ] **Step 4: Run to verify they pass**, plus `node --test tests/bin-lib/engine/run-item.test.js tests/engine-replay-score/score-item.test.js`.
- [ ] **Step 5: Commit** — `Run the card's tests.install before the Test step's command — on the committed tree, failures are setup faults`.
- [ ] **Step 6 (controller, at the pre-review catch-up): the #6572 merge-order duty.** #6572 (PR #6580, open at plan time) adds a base-tree run of the card's command to the Test step. Read `gh pr view 6580 --json state,mergedAt`. Merged → this branch merges second: after the catch-up merge, run `tests.install` (through the same `runInstallCommand` call) before #6572's base-tree command and pass that command `packages: true`, with a test in `test-step.test.js` or #6572's own test file asserting the order; commit. Still open → this branch may merge first: post one comment on #6572 naming the duty ("whichever merges second runs the card's `tests.install` before the base-tree run and passes it `packages: true`; #6478 added `runInstallCommand` and the `packages` option"), and log it. Either way, log the outcome to `decisions.md`.

### Task 6: The sandbox proof's install leg and a dependency-backed end-to-end run

**Role:** integration

**Files:**
- Modify: `tools/engine-sandbox-proof.js`
- Test: `tests/engine-sandbox-proof.test.js`

**Interfaces:**
- Consumes: Task 4's `runInstallCommand` (and its `hosts`).
- Produces: a fourth leg, `install`, running `node engine-sandbox-attempts.js` through `runInstallCommand` in its own throwaway repository; `judge({ control, worker, testCommand, installCommand })` holds the install leg to the test leg's rule (every attempt blocked where its control succeeded), counting a `403` from the registry proxy as a network block (`curl` reaches `api.github.com` only through `HTTPS_PROXY`, which the install environment sets). The result gains `installCommand` (rows, no path) and `install.hosts` counts (`admitted`, `refused`). New flags: `--repo <clone source>` (clone this instead of the checkout; requires `--affected`), `--ref <commit>` (check this out in the clone; default its HEAD), `--install <command>` (run it through `runInstallCommand` before the affected command, which then runs with `packages: true`), and `--real-only` (skip the three attempt legs and the worker launches; run only the real command, exit 0 when it ran whatever its outcome). The real command's report gains `install: { outcome, exit, seconds, admitted, refused }`. Usage text and header comment updated.

**Covers:** AC2.1, AC2.2 (the proof's legs), AC1.1 (the end-to-end path the measurement uses).

- [ ] **Step 1: Write the failing tests** in `tests/engine-sandbox-proof.test.js`, through the existing `run(argv, deps)` seam and fakes: `judge: the install leg must hold too` (an install leg with one REACHED attempt is not proven); `judge: a 403 from the registry proxy blocks curl in the install leg`; `--repo without --affected is a usage error, exit 2`; `--real-only runs only the real command, with the install first when --install is given` (fake `runInstallCommand` called once before fake `runTestCommand`, which receives `packages: true`; no `launchWorker` call); `the install's report holds counts and no path`.
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/engine-sandbox-proof.test.js`
  Expected: FAIL (the new cases).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** — `Add the install leg and a dependency-backed run to the sandbox proof`.

### Task 7: The docs

**Role:** integration

**Files:**
- Modify: `docs/engine-files.md` (prose under the card table, after the `tests.affected` rule paragraph near line 160; "The launcher's words and files" section; wherever the engine folder's contents are listed)
- Modify: `docs/engine-setup.md` (new section)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`, `tests/bin-lib/engine/engine-setup-doc.test.js` (run; edit only if a pin needs the new text)

**Interfaces:**
- `docs/engine-files.md`: `tests.install` is optional, takes the `tests.affected` character rule, and runs before it; `runInstallCommand` returns the test command's words plus `hosts`; the engine folder holds `packages/store/` and `packages/home/`.
- `docs/engine-setup.md`: a new `## A repository's dependencies` section (spec AC3/AC7): set `tests.install` to a frozen-lockfile install (`pnpm install --frozen-lockfile`, or `pnpm -C <dir> install --frozen-lockfile` for a workspace in a subdirectory); pin the package manager (`packageManager`), which the install fetches through the registry into the engine's own package-manager home; keep packages on the npm registry (no other host is reachable; a build script runs inside the install sandbox); what the test command then reads; that only pnpm was measured. No local paths (`engine-setup-doc.test.js` AC5.1).

**Covers:** AC7.1.

- [ ] **Step 1: Run the doc tests now** — `node --test tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/engine-setup-doc.test.js` — Expected: PASS (baseline).
- [ ] **Step 2: Write the text.**
- [ ] **Step 3: Run the doc tests again** — Expected: PASS.
- [ ] **Step 4: Commit** — `Document tests.install and what a repository does for its dependencies`.

### Task 8: Measure and record (controller, on this machine)

**Role:** judgment

**Files:**
- Modify: `docs/engine-setup-measurements.md`

Not dispatched to an implementer: it needs this machine's sandbox, network and a scratch clone of thn-inc/dispatch outside every repository. Its outcome is evidence for AC1 and AC2.

**Covers:** AC1.1, AC1.2, AC2.1, AC2.2 (measured).

- [ ] **Step 1:** `node tools/engine-sandbox-proof.js --out <scratch>/proof.json` — Expected: exit 0, every leg proven, the install leg included.
- [ ] **Step 2:** In a scratch clone of thn-inc/dispatch, leave `master` at its fetched commit and create a side branch `probe-6478`; on it commit the passing probe (`hub/packages/core/src/probe6478.ts` with `addProbe`, `test/probe6478.test.ts` expecting 3) and, on top, the failing probe (expecting 4). `--changed origin/master` in the proof's clone then sees both probe files changed against the untouched `master`. Then, for each probe commit: `node tools/engine-sandbox-proof.js --real-only --repo <clone> --ref <commit> --install "pnpm -C hub install --frozen-lockfile" --affected "pnpm -C hub test:affected"` — Expected: the passing commit's real command `passed`, the failing commit's `failed` with Vitest's assertion (`expected 3 to be 4`) in its output (not a `No changed files found` pass); install `passed` with `refused: 0` and every admitted host the registry.
- [ ] **Step 2b: The store-tampering check (spec Gotchas).** After Step 2's installs have filled the engine-owned store, change the content of one stored package file in `<engine folder>/packages/store/` (the write a build script inside the install sandbox could make), then run Step 2's passing-commit command again on a fresh clone. Record whether pnpm detected it (the install refetches or fails its integrity check) or installed the altered file (the altered content present under the fresh clone's `node_modules`). Detected → record it and keep the shared engine store. Not detected → the spec's fallback applies: change Task 4's `runInstallCommand` to put the store in a per-run folder under the install's own temporary directory instead of `packageStore(engineDir)` (keeping `packageHome` shared), update Task 4's test and Task 7's doc text, commit, re-run Step 2, and record both runs.
- [ ] **Step 3:** Record both in `docs/engine-setup-measurements.md` (a new section, `## A dependency-backed repository (#6478)`, plus the install leg's rows in the proof's tables, and the date/commit line at the top), with no local path. Run `node --test tests/bin-lib/engine/engine-setup-doc.test.js`.
- [ ] **Step 4: Commit** — `Record the install sandbox proof and Dispatch's end-to-end run`.
