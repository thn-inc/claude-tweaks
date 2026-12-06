# Container Lifecycle on a Mac Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a developer Mac one long-lived Linux test container, `ct-tests`, and the commands that own it: `tools/test-container.js on`, `off`, `setup` and `status`.

**Architecture:** A state module outside the hashed directory (`tools/test-container-state.js`) owns the state folder and the set-up lock. The set-up step (`tools/test-container/setup.js`, inside the hashed directory so it always runs main's code) reads the world from Docker every time, builds the routed image, replaces the container and records one of three results. `on`, `off` and `status` live in `tools/test-container-lifecycle.js`; `tools/test-container.js` stays the one entry: it parses the command, wires the stop signals to an abort signal, and calls them. Docker is reached through injected runners, so every rule is tested over a fake; the real-Docker checks are Task 9.

**Tech Stack:** Node 18+ (CommonJS, no dependencies), `node --test`, Docker CLI, git.

**Spec:** `.claude-tweaks/pipelines/2026-12-06T065432-spec-6646/work/6646-spec.md` (record #6646). Design: `docs/superpowers/specs/2026-12-04-issue-6606/storyboard.md` scene 8 and the Build notes in `design.md` of the same folder.

## Global Constraints

- No change to `tools/run-tests.js`. No `report`, no baseline, no run log, no macOS notification, no CPU or memory limit on the container, no cap on runs.
- Tests never touch the real `~/.claude-tweaks/test-container/` or the real Docker: the state directory comes from `CT_TEST_CONTAINER_STATE_DIR` (every test sets it, or passes `dir`, to a `scratchDir`), and Docker from the injected runner or the PATH stub.
- `tools/test-container.js` exit codes: 0 done, 1 nothing changed or a proof failed, 2 usage. A `setup` that ends without building because there is nothing for it to do (routing off, the 24-hour rule, the lock held, own content not main's, unknown state version) exits 0. No `origin/main` ref: exit 1, nothing written, whatever routing says (the check comes before the routing check). A failed build that `setup` recorded, and a container that did not start, also exit 0 with one line on standard error: the spec lists exit 1 for `on` and `off` refusing, a failed proof and no `origin/main`, and nothing else. `setup` in a directory that is not a checkout, or outside the main checkout, exits 2 with the lines `run` prints there today.
- Closed rule for the set-up step's written result: `built-and-started`, `build-failed`, `nothing-to-do`. Any other end (killed, a signal, Docker gone mid-step, a lost lock) writes nothing, and the next `setup` reads the world, never the last result.
- Constants in `tools/test-container/setup.js`: `WAIT_LIMIT_MS = 10 * 60 * 1000`, `RETRY_AFTER_MS = 24 * 60 * 60 * 1000`, `POLL_MS = 5000`, `CONTAINER = 'ct-tests'`. Routed image tag: `ct-tests:{contentHash}`.
- `origin/main` is read as last fetched (`refs/remotes/origin/main`); nothing fetches.
- Every file in `tools/test-container/` is hashed into the image's identity. This plan adds `setup.js` there and edits `entry.js` and `image.js`, so CI builds one new image for this branch (expected; the Dockerfile is not edited).
- Every write of `state.json` happens while the writer holds `setup.lock`, as a temporary file in the state folder followed by a rename. Readers take no lock.
- Messages: a refusal is `test-container.js: {text}` on standard error; the scene-8 lines (`image`, `container`, `docker`, `proof`, the closing line, `status`'s lines) go to standard output. Copy every quoted line in this plan byte for byte, the em dash (`—`) and the ellipsis (`…`) included.
- Commit messages: `{Verb} {what} — refs #6646`, ending with the line `Claude-Session: https://claude.ai/code/session_01UwjosHygiRbdtyWw2hYCbg`. Stage files by explicit path.
- Run tests with `node tools/run-tests.js <file>…` (never a bare `node --test` over several files, never the whole suite).
- Source scans that walk `tests/` and `tools/` (each fails the suite): hand git `GIT_CONFIG_GLOBAL: '/dev/null'` as that literal, never `os.devNull` (`tests/git-config-null-device-conformance.test.js`); make temporary directories with `scratchDir` from `tests/helpers/tmp-dir.js`, never a raw `mkdtemp` (`tests/tmp-dir-cleanup-conformance.test.js`); no test compares a wall-clock reading (`Date.now()`, `performance.now()`) with `<` or `>`: time is the injected `now`/`fakeClock`, and a real-process wait uses `waitFor(fn, ms)` from `tests/helpers/fake-docker.js` (`tests/wall-clock-budget-conformance.test.js`); no test skips itself when the platform is not `darwin`: the platform is the injected `platform` (`tests/macos-only-tests-conformance.test.js`). Every `spawn`/`spawnSync` passes `windowsHide: true`.
- Tests that use a PATH stub skip on win32 with `STUB_SKIP`/`STUB_SKIP_REASON` (`tests/helpers/fake-docker.js`); tests that send POSIX signals skip on win32.

Governing project skills, quoted verbatim where they bind this work:

- `test-image-change`: "`contentHash` in `tools/test-container/image.js` hashes every file under `tools/test-container/` (path, executable bit, length, bytes), so any edit there, a comment or a stray `.DS_Store` included, is a new image. CI's `build-image` job (`.github/actions/test-image/action.yml`) misses, builds and saves once under `test-image-{hash}`; every shard then loads it. After pushing such a change, read the shard logs for `image      {hash} loaded, not built` with the new hash, not just a green check".
- `test-image-change`: "`tools/test-container.js` refuses some checkout layouts, so its real-process tests give it a scratch repository as `cwd` (`makeFixtureCheckout` in `tests/test-container-run.test.js`; `git-ground-truth-test-env`)."
- `git-ground-truth-test-env`: "Give the child a scratch repository of its own as `cwd`: `makeFixtureCheckout` in `tests/test-container-run.test.js` runs `git init` under rule 2's hermetic env with `GIT_DIR`, `GIT_WORK_TREE` and `GIT_COMMON_DIR` removed, and copies in only the files the CLI reads".
- `lock-race-test-seam`: "A two-process "concurrent append" test stays green with the lock deleted." and "Delete the `withLock` wrapper (or the lock acquisition) and run the seam test: the interleaved append must succeed, the assertion on `LOCK_TIMEOUT` must fail. A race test not run against the lock-removed code has not been shown to test the lock." (Here the lock is `setup.lock` and the refusal is `{ taken: false }`, not `LOCK_TIMEOUT`.)
- `engine-crash-and-signal-tests`: "A crash point is every atomic write and every process start"; "A seam throws once | `dyingExec`, or a `now` that throws | Reaches synchronous points, but the engine's own `catch` may still write. Assert that the files are those of the kill, or copy them at the throw and put them back"; "Keep one real SIGKILL of a real child"; "Calling the handler, or aborting a controller, proves nothing about whether the engine lets the handler run." and "Never sleep for a guessed time".
- `engine-crash-and-signal-tests`: "An `await` that resolves at once runs microtasks only, so no signal handler runs and `signal.aborted` stays false." (Here: every wait in the set-up step is a real macrotask wait, and the abort flag is read after each one.)

## Review Focus

1. `state.json` that is not valid JSON, or not an object (a hand edit): reads as `{ unknownVersion: true }`; `on`/`off` refuse with one line, `setup` does nothing and exits 0, `status` says so. Nothing overwrites it. (Task 1, Task 6, Task 8)
2. A `setup.lock` whose owner pid is alive but is not a test-container process (the pid was reused after a crash): `off` never signals it; it prints one line naming the lock path and exits 1. (Task 7)
3. `off` when Docker is not running: it still writes routing off, says the container and image were not removed, and exits 0; a second `off` with Docker back removes them. (Task 7)
4. `on` in a checkout whose `tools/test-container/` is not what `origin/main` holds, or outside the main checkout: one refusal line each, exit 1, nothing built. (Task 6)
5. A proof run that ends non-zero with no `# fail N` summary (the runner crashed, Docker killed it for memory) while the container is unchanged: `on` prints `test-container.js: the proof run ended without a summary (exit {code}) — nothing changed`, removes what it made, exits 1. (Task 6)

## File Structure

| File | Responsibility |
|---|---|
| `tools/test-container-state.js` (new) | The state folder: paths, `readState`, `writeState`, the set-up lock |
| `tools/test-container/image.js` (modify) | `hashEntries`, the one hashing rule shared by a directory on disk and a git tree |
| `tools/test-container/entry.js` (modify) | Exports `ENTRY_MARKER` |
| `tools/test-container/setup.js` (new) | `originContentHash`, `parseRuns`, `runsInside`, `readWorld`, `buildImage`, `runSetup` |
| `tools/test-container-lifecycle.js` (new) | `on`, `off`, `status` and their line formatting |
| `tools/test-container.js` (modify) | Command parsing, the stop-signal wiring, the `setup` command, the proof client, dispatch |
| `tests/helpers/fake-docker-world.js` (new) | A stateful in-process fake of Docker and a fake clock |
| `tests/helpers/fake-docker.js` (modify) | The PATH stub answers `info`, `inspect`, `run -d`, `top` |
| `tests/test-container-state.test.js` (new) | State file and lock |
| `tests/test-container-setup.test.js` (new) | The set-up step's rules, kill points, real-process cases |
| `tests/test-container-lifecycle.test.js` (new) | `on`, `off`, `status` |
| `docs/test-container.md`, `docs/plugin-structure.md` (modify) | The lifecycle section; the new files |

`tools/test-container-lifecycle.js`, `tests/test-container-state.test.js` and `tests/helpers/fake-docker-world.js` are not in the spec's Key Files: the spec puts `on`, `off` and `status` in `tools/test-container.js`, which would grow past 700 lines. They stay outside the hashed directory, which is what the spec requires of them.

Recorded probes (run on 2026-12-06 against Docker Desktop on the maintainer's Mac, a throwaway `node:20-bookworm-slim` container):

- `docker info --format 'NCPU={{.NCPU}} Mem={{.MemTotal}}'` printed `NCPU=8 Mem=25159757824`.
- `docker top {name} -eo pid,args` printed a header line `PID                 COMMAND`, then one line per process, for example `22307               node -e setTimeout(()=>{},30000) /Users/x/Code Workspaces/repo/.claude/worktrees/w1/tools/test-container/entry.js --full`: the arguments are joined with single spaces, so a path holding a space is not delimited. On a removed container it printed `Error response from daemon: No such container: {name}` and exited 1.
- `docker inspect --type container {name} --format '{{json .}}'` fields used: `.Id`, `.State.Running` (`true`), `.Config.Image` (the tag the container was started from), `.Mounts` (`[]` here; a bind mount has `Source`, `Destination`, `RW`), `.HostConfig.RestartPolicy.Name` (`unless-stopped`), `.HostConfig.Init` (`true`), `.HostConfig.NanoCpus` (`0`), `.HostConfig.Memory` (`0`). On a missing container: exit 1, `Error response from daemon: No such container: {name}`.
- `docker image inspect {tag} --format '{{.Created}}'` printed `2026-04-22T01:48:20.724354564Z`; on a missing tag: exit 1, `No such image`.
- `docker images --format '{{.Repository}}:{{.Tag}}' ct-tests` printed nothing and exited 0 with no such image.
- Not probed with real Docker: that killing the `docker build` client with SIGTERM stops the build in the daemon. The tests prove the client is killed; Task 9 looks at the daemon side.

---

### Task 1: The state folder and the set-up lock

**Review risk:** high

**Files:**
- Create: `tools/test-container-state.js`
- Test: `tests/test-container-state.test.js`

**Interfaces:**
- Produces:
  - `stateDir(env = process.env) -> string`: `env.CT_TEST_CONTAINER_STATE_DIR` when set and non-empty, else `path.join(os.homedir(), '.claude-tweaks', 'test-container')`.
  - `paths(dir) -> { dir, state, lock, log }` (`state.json`, `setup.lock`, `setup.log`).
  - `emptyState() -> { v: 1, routing: { on: false, since: null }, mount: null, image: null, docker: null, setup: null }`.
  - `readState(dir = stateDir()) -> null | { unknownVersion: true } | object`: `null` for a missing file; `{ unknownVersion: true }` when `v !== 1`, when the text is not JSON, or when it is not a plain object.
  - `writeState(state, dir = stateDir()) -> void`: creates the folder (`recursive`), writes `{ ...state, v: 1 }` as JSON plus a newline to `state.json.{pid}.{random}.tmp` in the folder, renames it over `state.json`.
  - `readLockOwner(dir, { isAlive }) -> null | { pid, at, alive }`: `null` for a missing lock; an unparseable lock, or one with no positive integer `pid`, is `{ pid: null, at: null, alive: false }`.
  - `withSetupLock(fn, opts) -> Promise<{ taken: false, owner } | { taken: true, value }>`, `opts = { dir, pid = process.pid, now = Date.now, isAlive, waitMs = 0, sleep, onHeld }`. `fn(lock)` may be async; `lock = { stillHeld() -> boolean, write(state) -> void }`. `lock.write` throws an error with `code: 'LOCK_LOST'` unless `setup.lock` still names this pid, then calls `writeState`. The lock is released (unlinked, only if it still names this pid) after the promise `fn` returned has settled, on fulfilment and on rejection.
- Consumes: `isPidAlive` from `plugin/bin/lib/suite-slot.js` as the default `isAlive`.

Lock rules:

- Creating: write `{ "pid": n, "at": "ISO" }` to `setup.lock.{pid}.{random}.new`, `fs.linkSync` it to `setup.lock`, unlink the temporary name. `EEXIST` means someone holds it. The lock is therefore never visible empty.
- Held by a live owner: with `waitMs = 0`, return `{ taken: false, owner }` at once. With `waitMs > 0`, call `onHeld(owner)` once per distinct owner pid, `await sleep(250)`, and try again until `now()` passes the limit.
- Taking over an owner that is gone (or an unparseable lock): rename `setup.lock` to `setup.lock.stale.{pid}.{random}`; `ENOENT` means another taker moved it, so start over. Read the moved file. If its owner is alive (a faster taker had already replaced the stale lock, and this process moved that live lock), put it back with `fs.linkSync(moved, lock)`, unlink the moved name and treat the lock as held. Otherwise unlink the moved name and create as above. Never remove-then-create.
- Residual risk, stated in a comment: when the put-back finds a third process created the lock in between, two holders exist once; `lock.write`'s check then makes the one that lost the file write nothing.

- [ ] **Step 1: Write the failing tests** in `tests/test-container-state.test.js`. Every test passes a `scratchDir` as `dir`.

| Test name | Asserts |
|---|---|
| `stateDir reads CT_TEST_CONTAINER_STATE_DIR and falls back to ~/.claude-tweaks/test-container` | both branches, with an injected `env` |
| `readState returns null for a missing file and the written object after writeState` | round trip; the file ends with a newline and holds `"v": 1`; no `*.tmp` file is left |
| `readState reads an unknown version, invalid JSON and a non-object as unknownVersion` | `{ v: 2 }`, `not json`, `[]`, `"x"` each give `{ unknownVersion: true }` |
| `writeState replaces the file by rename: a reader never sees a partial file` | stub `fs.renameSync` to throw once: `state.json` still holds the old bytes |
| `withSetupLock runs fn under a lock that names its pid and removes it afterwards` | inside `fn`: `readLockOwner` gives `{ pid, alive: true }`; after: the lock file is gone |
| `the lock is still held while an async body is pending` | body awaits a promise the test resolves later; before resolving: lock file present and a second `withSetupLock` (other pid) returns `{ taken: false, owner: { pid } }`; go-red: a helper that releases when `fn` returns its promise fails this |
| `the lock is released when the body rejects` | rejection propagates; lock gone |
| `AC9.2: a lock whose owner process is gone is taken over` | hand-written lock with a dead pid (`isAlive: () => false` for it): taken, `fn` runs, no `setup.lock.stale.*` file left |
| `an unparseable lock is taken over` | `setup.lock` holding `{` |
| `two takers of one stale lock: the second, interleaved between the first's read and its rename, wins and the first is refused` | seam: `opts.hooks.afterRead` of taker A runs a complete `withSetupLock` take by taker B (whose body is still pending); A returns `{ taken: false, owner: { pid: B } }` and `setup.lock` names B. Go-red: with the re-read of the moved file deleted, A also returns `taken: true` |
| `waitMs polls until the owner releases, and onHeld is called once per owner` | fake `sleep` that releases the lock on its second call |
| `lock.write refuses with LOCK_LOST when the lock no longer names this pid` | body overwrites `setup.lock` with another pid, then calls `lock.write`; `state.json` unchanged |

`hooks.afterRead` is a test seam on `opts` (called after the lock file is read and before the rename); production passes none.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/test-container-state.test.js`
Expected: FAIL with `Cannot find module` for `tools/test-container-state.js`

- [ ] **Step 3: Implement `tools/test-container-state.js`** with the interface and lock rules above. Header comment: what the folder holds, who writes (`on`, `off`, `setup`, under the lock), that readers take no lock, and the residual risk.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/test-container-state.test.js`
Expected: PASS

- [ ] **Step 5: Show the two race tests go red**, as scratch edits that are reverted: (a) release the lock when `fn` returns instead of when its promise settles; (b) delete the re-read of the moved lock. Each must fail its named test. Report both outputs.

- [ ] **Step 6: Commit**

```bash
git add tools/test-container-state.js tests/test-container-state.test.js
git commit -F <message file>   # Add the test container's state folder and set-up lock — refs #6646
```

---

### Task 2: One hashing rule for a directory and for origin/main, and the entry marker

**Files:**
- Modify: `tools/test-container/image.js`
- Modify: `tools/test-container/entry.js`
- Create: `tools/test-container/setup.js`
- Test: `tests/test-container-setup.test.js`
- Test: `tests/test-container-image.test.js` (unchanged; its `contentHash` tests are the characterization tests of the refactor and must stay green)

**Interfaces:**
- Produces, in `image.js`: `hashEntries(entries) -> string`, `entries = [{ rel, symlink: true, target } | { rel, symlink: false, exec: boolean, bytes: Buffer }]`. It sorts by `rel` with the comparator `listEntries` uses and hashes exactly as `contentHash` does today (`{rel}\0link\0{target}\0`, or `{rel}\0{x|-}\0{length}\0` then the bytes). `contentHash(dir)` is rewritten to build entries and call it; its output for any directory is unchanged.
- Produces, in `entry.js`: `ENTRY_MARKER = 'tools/test-container/entry.js'` (exported; forward slashes always).
- Produces, in `setup.js`:
  - `WAIT_LIMIT_MS`, `RETRY_AFTER_MS`, `POLL_MS`, `CONTAINER`, `routedTag(hash) -> 'ct-tests:' + hash`.
  - `defaultGitBytes(args, cwd) -> Buffer` (spawnSync `git`, no encoding, `windowsHide: true`, `maxBuffer` 64 MB; throws on a spawn error or a non-zero status).
  - `originContentHash(gitBytes, cwd) -> string | null`: `null` when `gitBytes(['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main^{commit}'], cwd)` throws. Otherwise read `ls-tree -r -z --full-tree refs/remotes/origin/main -- tools/test-container`, and for each entry: mode `120000` is a symlink whose target is the blob's text; `100755` is `exec: true`; `100644` is `exec: false`; any other mode is skipped; bytes come from `cat-file blob {sha}`; `rel` is the path with the `tools/test-container/` prefix removed. Return `hashEntries(entries)`.
  - `parseRuns(topStdout, mount) -> [{ pid: number, worktree: string }]`: skips the header line; a line is a run when its command holds `/` + `ENTRY_MARKER` followed by a space or the line's end; the checkout root is the text from the first occurrence of `mount` (or, when `mount` is null or absent from the line, from the first ` /`) up to that marker; `worktree` is the root's basename.
  - `runsInside(docker) -> [{ pid, worktree }] | null`: `docker(['top', CONTAINER, '-eo', 'pid,args'])`; a non-zero status is `null`.
- Consumes: nothing from Task 1.

- [ ] **Step 1: Write the failing tests** in `tests/test-container-setup.test.js`:

| Test name | Asserts |
|---|---|
| `originContentHash equals contentHash for a directory committed as origin/main, with an executable file and a symlink` | a real scratch repository (hermetic env as `makeFixtureCheckout` in `tests/test-container-run.test.js`: `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR` removed; `-c core.autocrlf=false`, fixed author) with `tools/test-container/{Dockerfile, run.sh (0755), sub/a.txt, link -> Dockerfile}` committed and `refs/remotes/origin/main` set to `HEAD`; `strictEqual(originContentHash(defaultGitBytes, repo), contentHash(dir))`. Skips the symlink part where symlinks cannot be made (win32) |
| `originContentHash changes when origin/main's content changes and does not when only the worktree changes` | second commit editing one byte, ref moved: hash differs; an uncommitted edit: hash unchanged while `contentHash(dir)` differs |
| `originContentHash is null with no origin/main ref` | repository without the ref |
| `parseRuns finds an entry process, reads its worktree through a path that holds a space, and ignores other processes` | the probe's three lines, with mount `/Users/x/Code Workspaces/repo`: one run, `{ pid: 22307, worktree: 'w1' }`; a main-checkout run (`node /Users/x/Code Workspaces/repo/tools/test-container/entry.js a.test.js`) gives `worktree: 'repo'`; `sleep infinity` and a line naming `entry.json` give none |
| `a process started through the entry process is found by the marker` | start a real `node tools/test-container/entry.js` child in a fixture (as `makeFixture` in `tests/test-container-run.test.js`: a `tools/run-tests.js` that stays alive, `CT_TEST_ENTRY_TMP_ROOT` set), read `ps -o pid=,args= -p {pid}`, prefix a header line, and assert `parseRuns` returns that pid. Skip on win32. Kill the child in `finally` |
| `runsInside returns null when docker top fails` | fake docker returning status 1 |

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/test-container-setup.test.js`
Expected: FAIL with `Cannot find module` for `tools/test-container/setup.js`

- [ ] **Step 3: Implement** `hashEntries` (and `contentHash` over it), the `ENTRY_MARKER` export, and the `setup.js` functions above. `setup.js`'s header comment states the two contracts: everything in this directory is hashed into the image's identity, and a run inside the container is recognised by `ENTRY_MARKER` in its command line.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/test-container-setup.test.js tests/test-container-image.test.js tests/test-container-run.test.js`
Expected: PASS (the image and run suites unchanged and green)

- [ ] **Step 5: Commit** (`tools/test-container/image.js`, `tools/test-container/entry.js`, `tools/test-container/setup.js`, `tests/test-container-setup.test.js`): `Add the origin/main content hash and the entry marker — refs #6646`

---

### Task 3: The set-up step: decide, build, start, record

**Review risk:** high

**Files:**
- Modify: `tools/test-container/setup.js`
- Create: `tests/helpers/fake-docker-world.js`
- Test: `tests/test-container-setup.test.js`

**Interfaces:**
- Consumes: Task 1's `readState`, `withSetupLock`, `paths`; Task 2's `originContentHash`, `routedTag`, `runsInside`; `contentHash` from `image.js`.
- Produces, in `setup.js`:
  - `readWorld(docker, tag) -> { imageExists: boolean, builtAt: string | null, container: null | { id, running, image, mounts: [{ src, dst, rw }] } }` from `docker image inspect {tag} --format '{{.Created}}'` and `docker inspect --type container ct-tests --format '{{json .}}'`.
  - `buildImage({ dir, tag, logPath, signal, spawn = child_process.spawn }) -> Promise<{ status: number, aborted: boolean }>`: truncates `logPath`, runs `docker build -t {tag} {dir}` with standard output and standard error both appended to `logPath` and standard input ignored; when `signal` aborts it sends the child `SIGTERM`; resolves on `close` (a spawn error resolves `{ status: 1 }` with the message written to the log).
  - `runSetup({ root, main, force = false }, deps) -> Promise<Result>`, `deps = { docker, gitBytes, buildImage, dir, pid, now, sleep, isAlive, signal, onWait }`, `Result = { result, exit, written: boolean, hash?, built?, started?, containerId?, buildMs?, owner?, error? }`.
- Produces, in `tests/helpers/fake-docker-world.js`:
  - `makeWorld({ images = [], container = null, runs = [], cpus = 8, memBytes = 25159757824, dockerUp = true }) -> world` with `world.docker(args)` answering `info`, `image inspect`, `images`, `inspect`, `top`, `run -d`, `rm -f`, `rmi` in the shapes of the recorded probes; `world.buildImage(opts)` (writes `world.build.output` to `opts.logPath`, adds the tag to `world.images` when `world.build.status === 0`, resolves on `setImmediate`; with `world.build.hold = true` it resolves only when `opts.signal` aborts, with `{ status: 1, aborted: true }`); `world.calls` (an array of strings: `build {tag}`, `run {tag}`, `rm ct-tests`, `rmi {tag}`, `top`, …, in call order); `world.images` (a Set), `world.container` (`{ id, image, running, mount }` or `null`), `world.runs` (the `top` lines after the header); `world.before(verb, fn)` (called before the verb takes effect, with the call's arguments; may throw).
  - `fakeClock(startMs) -> { now, sleep, advance }`: `sleep(ms)` adds `ms` to the clock and resolves on `setImmediate` (a macrotask, so abort handlers and other promises run).

`runSetup`, in order. Everything from step 2 on runs inside `withSetupLock(…, { waitMs: 0 })`, and the abort flag (`deps.signal.aborted`) is read after every `await`: when set, return `{ result: 'aborted', exit: 1, written: false }` at once.

1. Lock held by a live owner: `{ result: 'lock-held', exit: 0, written: false, owner }`.
2. `readState`: `{ unknownVersion: true }` gives `unknown-version`, exit 0. A missing file is `emptyState()`.
3. `originHash = originContentHash(gitBytes, root)`: `null` gives `no-origin`, exit 1 (before the routing check, so acceptance criterion 13 holds with routing off or no state file).
4. Unless `force`: `routing.on !== true` gives `routing-off`, exit 0.
5. `contentHash(path.join(root, 'tools', 'test-container')) !== originHash` gives `not-main`, exit 0.
6. Unless `force`: `state.setup` with `result === 'build-failed'`, `hash === originHash` and `now() - Date.parse(at) <= RETRY_AFTER_MS` gives `retry-later`, exit 0.
7. `world = readWorld(docker, routedTag(originHash))`. The container is current when it is running, its `image` equals the tag, and it has a mount with `dst === main` and `rw === false`.
8. Image exists and container current: remove every other routed image (Task 4 adds this cleanup; in this task the step has none), write `nothing-to-do` (below) and return it, exit 0.
9. Image missing: `buildImage({ dir, tag, logPath: paths(dir).log, signal })`. Status non-zero and not aborted: write `setup: { at, result: 'build-failed', error: {the last non-empty line of setup.log}, hash: originHash }`, every other key of the state untouched; return `build-failed`, exit 0.
10. Replace the container: Task 4 adds the wait and the cleanup. In this task: `docker rm -f ct-tests` when a container exists, then `docker run -d --name ct-tests --init --restart unless-stopped --mount {mountSpec(main)} {tag} sleep infinity` (`mountSpec` moves from `tools/test-container.js` into `image.js`, which defines and exports it; `tools/test-container.js` imports it and no longer defines it, so the CSV quoting has one home). A start that fails: return `{ result: 'start-failed', exit: 0, written: false, error }`.
11. Write `built-and-started` and return it with `built`, `started: true`, `containerId` (the id `docker run -d` printed, trimmed), `buildMs`.

A written result sets, under the lock through `lock.write`: `image: { hash: originHash, builtAt }` (`builtAt` from `readWorld` after the step), `mount: main`, `setup: { at: new Date(now()).toISOString(), result, error: null, hash: originHash }`; `routing` and `docker` are never touched by `runSetup`.

- [ ] **Step 1: Write the fake world and the failing tests.** Each test builds a real scratch repository with `refs/remotes/origin/main` (the Task 2 fixture, factored into a local `makeRepo()`), a scratch state dir and a world.

| Test name | Asserts |
|---|---|
| `a first set-up builds, starts the container with init, unless-stopped and the read-only mount, and records built-and-started` | `world.calls` holds `build ct-tests:{hash}` then `run ct-tests:{hash}` and no `rm`; the `run` argv holds `-d`, `--name ct-tests`, `--init`, `--restart unless-stopped`, `--mount type=bind,src={main},dst={main},readonly`, and no `--cpus`, `--memory` or `-m`; state: `image.hash`, `mount`, `setup.result === 'built-and-started'`, `setup.hash`, `setup.error === null`; `routing` unchanged; exit 0 |
| `AC5.1: with routing off, set-up builds nothing and starts nothing, also when routing was switched off after it started and before it took the lock` | (a) state off: `world.calls` has no `build` and no `run`, `state.json` byte-identical; (b) the state is read under the lock: the test holds `setup.lock` under a live pid and calls `runSetup` (result `lock-held`), then rewrites `state.json` to routing off, releases the lock and calls `runSetup` again: `routing-off`, no `build`, no `run`. Go-red for (b): a `runSetup` that reads the state before taking the lock is given a `readState` spy asserting the lock names the set-up's pid at the read |
| `AC6.1: set-up in a checkout whose tools/test-container differs from origin/main's exits without building and writes nothing` | an uncommitted extra file in the directory: result `not-main`, exit 0, no `build`, `state.json` byte-identical |
| `AC13.2: with no origin/main ref set-up exits 1 and writes no state.json` | repository without the ref, no state file before: result `no-origin`, exit 1, no `state.json` after; and with a routing-off `state.json`: the same result, bytes identical |
| `AC8.1: a failed build records its last line and time in state.json and the whole output in setup.log` | `world.build = { status: 1, output: 'step 1\nstep 2\nboom: no space left\n' }`: `setup.result === 'build-failed'`, `setup.error === 'boom: no space left'`, `setup.at` is the clock's time, `setup.log` equals the whole output; `image`, `mount`, `routing` unchanged; no `run`; exit 0 |
| `AC8.2: a set-up started 23 hours after a failed build does nothing` | clock advanced 23 h: `retry-later`, no `build`, `state.json` byte-identical |
| `AC8.3: a set-up started 25 hours after a failed build builds` | clock advanced 25 h: `build` called |
| `AC8.4: a set-up started after origin/main's content changed builds at once` | new commit on the ref (and the worktree at it) 1 minute later: `build` called with the new tag |
| `force skips the routing check and the 24-hour rule` | routing off and a fresh `build-failed`: `force: true` builds |
| `an image that exists with a current container is nothing-to-do, and the state gains the image and mount it lacked` | world pre-seeded as after a kill between start and write: no `build`, no `run`; `setup.result === 'nothing-to-do'`, `image.hash` set |
| `an unknown state version is left alone` | `{ v: 2 }`: `unknown-version`, no docker call, bytes identical |
| `AC4.2: a set-up that finds the lock held exits 0 without building` | another pid holds the lock (alive): `lock-held`, exit 0, `world.calls` empty |
| `the lock is held from before the world is read until after state.json is written` | `world.before('build', …)` and `world.before('run', …)` each assert `readLockOwner` names the set-up's pid; after the call the lock is gone |
| `buildImage writes the whole output to the log and kills the build when the signal aborts` | real child through the PATH stub (`writeFakeDockerDir`, `FAKE_BUILD_HANG_MS`, `FAKE_BUILD_PID`): abort after the pid file appears; resolves `{ aborted: true }`; the pid is gone within 5 s (`waitFor`, `pidAlive`). Skip with `STUB_SKIP` |

`runSetup` takes an optional `deps.readState` (default: the state module's) so the AC5.1 spy can observe the read; production passes none.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/test-container-setup.test.js`
Expected: FAIL with `runSetup is not a function`

- [ ] **Step 3: Implement** `readWorld`, `buildImage`, `runSetup` (steps 1 to 11) and move `mountSpec`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/test-container-setup.test.js tests/test-container-run.test.js`
Expected: PASS

- [ ] **Step 5: Commit** (`tools/test-container/setup.js`, `tools/test-container/image.js`, `tools/test-container.js`, `tests/helpers/fake-docker-world.js`, `tests/test-container-setup.test.js`): `Add the set-up step: decide, build, start, record — refs #6646`

---

### Task 4: Replacing a container that has runs inside, cleanup, and the kill points

**Review risk:** high

**Files:**
- Modify: `tools/test-container/setup.js`
- Test: `tests/test-container-setup.test.js`

Waived .claude/skills/engine-crash-and-signal-tests/SKILL.md: read only; this task's kill harness (Step 1) and Task 5's signal tests follow it, and its binding rules are quoted in Global Constraints.

**Interfaces:**
- Consumes: Task 3's `runSetup`, the fake world and clock.
- Produces: `waitForRunsToEnd({ docker, now, sleep, signal, onWait, limitMs = WAIT_LIMIT_MS }) -> Promise<{ waitedMs, left: [{ pid, worktree }] }>` (exported; Task 7's `off` uses it): reads `runsInside`; `null` or empty returns at once; otherwise calls `onWait(runs)` once with the first non-empty list, then `await sleep(POLL_MS)` and reads again, until empty or `now() - start >= limitMs`; `left` is what was still inside at the limit. A set abort flag returns at once.
- Changes `runSetup` step 10: when a container exists and is running, `await waitForRunsToEnd(…)` first (a first set-up, or a container that is not running, does not wait). Adds `removeOtherImages(docker, tag)` and calls it whenever the container is current, before the state is written: in step 8 (the `nothing-to-do` path) and after the new container started. It gives `docker rmi` to each line of `docker images --format '{{.Repository}}:{{.Tag}}' ct-tests` other than the current tag; a failed removal is ignored (the next set-up tries again). A set-up killed at the `rmi` call therefore leaves an old image that the next set-up, which finds the container current, still removes.

- [ ] **Step 1: Write the failing tests**

| Test name | Asserts |
|---|---|
| `AC7.1: while a run is inside the old container, set-up does not replace it before the run ends` | world with an old container and image and one run line; a `world.before('top', …)` hook removes the run on its third call; `world.calls`: `build` first, then no `rm ct-tests` before the third `top`, then `rm`, `run`; the clock advanced `2 * POLL_MS` |
| `AC7.2: with a run that never ends, the container is replaced once 10 minutes have passed, and not before` | the run stays; at every `rm ct-tests` the hook asserts `clock.now() - start >= WAIT_LIMIT_MS`; exactly one `rm`; and the last `top` before it was at `< WAIT_LIMIT_MS + POLL_MS` |
| `a first set-up, with no old container, does not wait` | no `top` call |
| `the old image is removed after the new container starts` | `world.calls` ends `run ct-tests:{new}`, `rmi ct-tests:{old}`; `world.images` holds only the new tag |
| `a set-up that finds the container current still removes an old image` | world seeded with the current image, a current container and an old `ct-tests:{old}` image (as after a kill at the `rmi` call): `rmi ct-tests:{old}` is called, no `build`, no `run`, result `nothing-to-do` |
| `onWait receives the runs that are inside` | called once with `[{ pid, worktree }]` |
| `AC9.1: killed after taking the lock, the next set-up ends with one running container on the current content` | see the kill harness below, point `lock` |
| `AC9.1: killed after the build …` | point `build` (throw from a `world.before('rm', …)`/`before('run', …)` hook placed right after the build resolved) |
| `AC9.1: killed after removing the old container and before starting the new one …` | throw in `world.before('run', …)` after `rm ct-tests` took effect |
| `AC9.1: killed after starting the new container and before writing state.json …` | throw from a stubbed `fs.renameSync` on the `state.json` write |
| `killed at every docker call, build and state write of a replacing set-up, the next set-up converges` | count the points of one clean replacing run (every `world.docker` call, the `buildImage` call, the state rename), then for each point: kill there, run again, assert the end state |
| `an aborted set-up writes nothing more` | `world.build.hold = true`, abort the signal once `build` was called: result `aborted`, `state.json` byte-identical, no `run`, lock released |

Kill harness (one local helper `killAt(point)`): the seam throws a sentinel error once; at the throw the test copies `state.json` and `setup.lock` (bytes, or their absence); after `runSetup` rejects, it puts both back exactly as they were at the throw (the lock therefore still names the first pid), then runs `runSetup` again with another `pid` and `isAlive` false for the first. End state asserted every time: `world.container` is running on `ct-tests:{current hash}` with the mount; `world.images` holds exactly that tag; `state.json`'s `image.hash` is the current hash and `setup.result` is `built-and-started` or `nothing-to-do`; no `setup.lock` and no `setup.lock.stale.*` file is left.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/test-container-setup.test.js`
Expected: FAIL (`waitForRunsToEnd is not a function`; the AC7 and old-image tests fail on their assertions)

- [ ] **Step 3: Implement** `waitForRunsToEnd`, the wait in step 10 and the image cleanup.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/test-container-setup.test.js`
Expected: PASS

- [ ] **Step 5: Commit** (`tools/test-container/setup.js`, `tests/test-container-setup.test.js`): `Wait for runs inside before replacing the test container — refs #6646`

---

### Task 5: The `setup` command, the stop signals, and real processes

**Review risk:** high

**Files:**
- Modify: `tools/test-container.js`
- Modify: `tests/helpers/fake-docker.js`
- Test: `tests/test-container-setup.test.js`
- Test: `tests/test-container-run.test.js` (its `usage errors exit 2` and `parseArgs` tests are the characterization tests; extend the first with `['setup', 'x']`, `['status', 'x']`, `['on', 'x']`, `['off', 'x']`)

**Interfaces:**
- Consumes: `runSetup`, `buildImage`, `defaultGitBytes` (Task 3), `stateDir` (Task 1).
- Produces, in `tools/test-container.js`:
  - `parseArgs(argv)`: unchanged for `run`; `on`, `off`, `setup`, `status` return `{ kind: 'command', command }` and take no operands (`on` alone accepts none; any operand is `{ error: '{command} takes no arguments' }`).
  - `USAGE` gains one line per new command.
  - `resolveCheckout(d) -> { main, root } | { error }`: the two `rev-parse` calls and the outside-main test that `run` has inline today, extracted and used by `run` unchanged (same messages, same exit 2 for `run`).
  - `withStopSignals(d, fn) -> Promise<number>`: installs `SIGINT` and `SIGTERM` handlers on `d.proc` that record the signal and abort an `AbortController`; calls `fn(controller.signal)`; removes the handlers; resolves `SIGNAL_EXIT[signal]` when a signal arrived, else `fn`'s code.
  - `run(argv, deps)` stays the one entry: `setup` resolves the checkout (an `error` prints the line `run` prints for it today, `test-container.js: cannot resolve this git checkout (…) — nothing run` or `test-container.js: this checkout is outside the repository's main checkout — nothing run`, and exits 2, as `run` does), then `withStopSignals(d, (signal) => runSetup({ root, main }, { …, signal }))` and returns the result's `exit`. A `build-failed` result prints `test-container.js: main's test image did not build — see {setup.log path}` on standard error, and a `start-failed` result prints `test-container.js: the test container did not start ({error})`; both exit 0. Every other result prints nothing.
- Produces, in `tests/helpers/fake-docker.js` (the PATH stub): `info` prints `NCPU=8 Mem=25159757824`; `inspect` exits 1 with `Error response from daemon: No such container`; `top` exits 1; `run` with a `-d` argument prints a 64-hex id and exits 0 at once (a `run` without `-d` behaves as today). Update the header comment's table.

- [ ] **Step 1: Write the failing tests.** Real-process tests start `node tools/test-container.js setup` (the real repository's file) with `cwd` a scratch repository that has `refs/remotes/origin/main` and its `tools/test-container/` committed, `CT_TEST_CONTAINER_STATE_DIR` a scratch dir holding a routing-on `state.json`, and the PATH stub first on `PATH`. All skip with `STUB_SKIP`.

| Test name | Asserts |
|---|---|
| `parseArgs reads on, off, setup and status, and refuses operands` | shapes above |
| `setup over the stub builds, starts and records built-and-started, and prints nothing` | exit 0; `FAKE_DOCKER_LOG` holds one `build` and one `run -d` argv; state `setup.result`; stdout and stderr empty |
| `AC4.1: two setup processes started together: exactly one builds` | both started in the same tick with `FAKE_BUILD_HANG_MS=1500`; after both closed, `FAKE_DOCKER_LOG` holds exactly one `build` argv |
| `AC4.2: … and the other exits 0 without building` | same run: both exit codes are 0 |
| `a real SIGTERM during the build ends the build, writes nothing more, removes the lock and exits 143` | `FAKE_BUILD_HANG_MS=20000`, `FAKE_BUILD_PID`; wait for the pid file (the handshake: the build has started), send `SIGTERM` to the tool; exit code 143; the build pid is gone within 5 s; `state.json` byte-identical to before; no `setup.lock`. Skip on win32 |
| `a real SIGKILL during the build leaves a lock the next setup takes over` | same start, `SIGKILL` to the tool; `setup.lock` still names the dead pid; kill the stray fake build; a second `setup` (no hang) exits 0, `FAKE_DOCKER_LOG` holds a second `build`, state is `built-and-started`, no `setup.lock` left |
| `a failed build is recorded, names setup.log on standard error and exits 0` | `FAKE_BUILD_EXIT=1`: exit 0, stderr is the one line, state `setup.result === 'build-failed'`, `setup.log` holds `step 1` and `last-line-marker` |
| `setup in a checkout outside the main checkout exits 2 with the line run prints` | in-process, a fake `git` as `makeCheckout`'s, root outside main; no docker call, no state file |

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/test-container-setup.test.js tests/test-container-run.test.js`
Expected: FAIL (`unknown command "setup"` exits 2 in the real-process tests; the `parseArgs` test fails)

- [ ] **Step 3: Implement** the stub's new answers, `parseArgs`, `USAGE`, `resolveCheckout`, `withStopSignals` and the `setup` branch. Update the file's header comment.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/test-container-setup.test.js tests/test-container-run.test.js tests/test-container-image.test.js`
Expected: PASS

- [ ] **Step 5: Commit** (`tools/test-container.js`, `tests/helpers/fake-docker.js`, `tests/test-container-setup.test.js`, `tests/test-container-run.test.js`): `Add the setup command and its stop signals — refs #6646`

---

### Task 6: `on`

**Review risk:** high

**Files:**
- Create: `tools/test-container-lifecycle.js`
- Modify: `tools/test-container.js`
- Test: `tests/test-container-lifecycle.test.js`

**Interfaces:**
- Consumes: `runSetup`, `readWorld`, `routedTag`, `originContentHash`, `CONTAINER` (setup.js); `readState`, `withSetupLock`, `paths` (state); `contentHash`; `ENTRY_MARKER`. `tools/test-container-lifecycle.js` never requires `tools/test-container.js` (that would be a require cycle): it reaches `resolveCheckout` and `proof` only through `d`.
- Produces, in `tools/test-container-lifecycle.js`:
  - `on(d, signal) -> Promise<number>`, `d = { docker, gitBytes, git, buildImage, proof, dir, cwd, env, platform, pid, now, sleep, isAlive, stdin, stdout, stderr, resolveCheckout }`.
  - `formatDuration(ms)`: `42 s`, `2 min 10 s` (whole seconds).
  - `formatVm({ cpus, memBytes })`: `8 CPUs and 25 GB` (`Math.round(memBytes / 1e9)`).
  - `tailLines(text, n = 10) -> string[]`: the last `n` non-empty lines.
  - `localDate(ms)`: `YYYY-MM-DD` in local time.
- Produces, in `tools/test-container.js`: `proofRun({ root, env, d, signal }) -> Promise<{ code, failed: number | null }>`, the default `d.proof` (when `signal` aborts it kills the Docker client it started): on darwin without `CT_TEST_SUITE_SLOT_HELD=1` it takes the full-lane suite slot exactly as `run` does for flags (extract `run`'s slot block into a local `takeSlot(d, { laneFlags, fileCount, root, say })` and use it in both), then runs `docker exec -i -w {root} -e CT_TEST_IN_CONTAINER=1 {-e NAME for each set PASS_ENV name} ct-tests node {root}/tools/test-container/entry.js --full` through `runClient` with standard output piped: every chunk is written through to `d.stdout`, and the last 8 KB are kept; `failed` is the number in the last `# fail N` line of that tail, or `null`. `runClient` gains an optional `onStdout` argument that switches `stdio[1]` to `'pipe'`. The slot is released in `finally`. `run` dispatches `on` through `withStopSignals`.

`on`, in order (each refusal: the line on standard error, return 1, nothing else done):

1. `!(d.stdin.isTTY && d.stdout.isTTY)`: ``test-container.js: `on` and `off` change every session's runs on this Mac, so only a person at a terminal runs them — nothing changed``.
2. `d.platform !== 'darwin'`: `test-container.js: the container saves CPU only on macOS — nothing changed`.
3. `readState`: unknown version: `test-container.js: state.json has a format this checkout does not know — nothing changed`. `routing.on === true`: print `this Mac already runs its test suite in the Linux test container (since {routing.since})` on standard output and return 0.
4. `docker info --format 'NCPU={{.NCPU}} Mem={{.MemTotal}}'` non-zero (or `ENOENT`): `test-container.js: Docker is not running — nothing changed`.
5. `resolveCheckout`: an error, or a root outside main: `test-container.js: this checkout is outside the repository's main checkout — nothing changed` (or the cannot-resolve line).
6. `originContentHash` null: `test-container.js: no origin/main to build the test image from — nothing changed`. Own `contentHash` differs: `test-container.js: this checkout's tools/test-container/ is not what origin/main holds — nothing changed`.
7. `runSetup({ root, main, force: true }, …)`:
   - `lock-held`: `test-container.js: the set-up lock is held by process {pid} — nothing changed`.
   - `build-failed`: print `tailLines` of `setup.log` on standard error, then `test-container.js: main's test image did not build — nothing changed`. No proof.
   - `aborted`: return 1 (the signal's code comes from `withStopSignals`).
   - `start-failed`: `test-container.js: the test container did not start ({error}) — nothing changed`.
   - otherwise print `image      built from tools/test-container/ as on origin/main ({hash, 7 chars}), {formatDuration(buildMs)}` (or, when `built` is false, `image      {hash, 7 chars}, tools/test-container/ as on origin/main, already built`) and `container  ct-tests started, {main} mounted read-only` (or `container  ct-tests already running, {main} mounted read-only`). Remember `made = { container: started, image: built }` and the container's id (`readWorld(…).container.id`).
8. Read the VM again with the step-4 command, parse `NCPU` and `Mem`, print `docker     {formatVm} for the VM`.
9. Proof, with no lock held: `d.proof({ root, env, d, signal })`. A set abort flag after it: return 1 and write nothing.
10. After the proof, take the lock (`waitMs: 10000`). Not taken: print the lock-held line and return 1, leaving the container and image as they are (the next `on` finds them and reuses them, `built: false`); routing stays off. Under the lock, read the world again:
    - The container is missing, not running, has another id, or is not on `routedTag(hash)`: `test-container.js: the test container changed during the proof — nothing changed`; remove nothing; return 1. This is checked before the proof's code is looked at.
    - Proof `code !== 0`: `failed` a number: `test-container.js: {failed} tests failed in the container on this Mac — nothing changed`; `null`: `test-container.js: the proof run ended without a summary (exit {code}) — nothing changed`. Then `docker rm -f ct-tests` when `made.container`, `docker rmi {tag}` when `made.image`, and `lock.write` the state with `image: null`, `mount: null` for what was removed. Routing stays off. Return 1.
    - Proof passed: print `proof      the whole suite passed in the container, read through the mount, {formatDuration}`; read the state again; `lock.write({ …state, routing: state.routing.on ? state.routing : { on: true, since: localDate(now()) }, docker: { cpus, memBytes } })`; print `this Mac now runs its test suite in the Linux test container`; return 0.

- [ ] **Step 1: Write the failing tests** over the fake world, a real scratch repository, a scratch state dir, `stdin`/`stdout` objects with `isTTY: true` unless stated, and a fake `proof` that records its call into `world.calls` as `proof` and returns what the test sets.

| Test name | Asserts |
|---|---|
| `AC1.1: on without a terminal on standard input or standard output prints the terminal line, exits 1 and leaves state.json byte-identical` | both halves (`stdin.isTTY` false; `stdout.isTTY` false), exact line, no docker call, bytes |
| `AC2.1: on with the platform read as not darwin prints the macOS line and exits 1` | `platform: 'linux'`, exact line |
| `AC2.2: on with Docker not answering prints the Docker line and exits 1` | `makeWorld({ dockerUp: false })`, exact line |
| `AC3.1: on runs build, start container, read the VM, proof, write routing on, in this order` | `world.calls` filtered to `build`, `run`, `info` (the second one), `proof` is in that order, and `state.json`'s routing is still off inside the `proof` fake and on afterwards with `since` the clock's local date and `docker: { cpus: 8, memBytes: 25159757824 }`; stdout is the five scene lines in order (`image`, `container`, `docker     8 CPUs and 25 GB for the VM`, `proof`, the closing line); exit 0 |
| `AC3.2: when the proof run exits non-zero, state.json says routing off and the container and the image are removed` | proof `{ code: 1, failed: 3 }`: the `3 tests failed` line, `world.container === null`, `world.images` empty, `routing.on === false`, `image === null`; exit 1 |
| `a failing proof removes only what this on made` | world pre-seeded with the image and a current container (routing off): after a failing proof both remain |
| `the proof runs with no set-up lock held, and routing is written under it` | inside the `proof` fake no `setup.lock` exists; a `fs.renameSync` spy on the routing write sees the lock naming `on`'s pid |
| `AC13.1: with no origin/main ref on prints the no-origin line, exits 1 and writes no state.json` | exact line, no state file |
| `AC15.1: on run while routing is on prints the already-on line, exits 0 and leaves state.json byte-identical` | `this Mac already runs its test suite in the Linux test container (since 2026-12-09)`, no docker call |
| `AC16.1: with the container removed while the proof is under way, on prints the changed line, exits 1 and leaves routing as it found it` | the `proof` fake sets `world.container = null` and returns `{ code: 137, failed: null }`: exact line, no `rm`, no `rmi`, routing off; a second variant where the container was replaced by one with another id while the proof returned `{ code: 0 }` gives the same line |
| `AC17.1: when on's set-up ends with a failed build, on prints at most 10 lines of its output and the did-not-build line, runs no proof, leaves routing off and exits 1` | build output of 14 lines: stderr holds exactly the last 10 then the line; no `proof` in `world.calls` |
| `Review Focus 4: on in a checkout that differs from origin/main, or outside the main checkout, refuses with one line` | both lines, no `build` |
| `Review Focus 5: a proof that ends non-zero with no summary on an unchanged container` | `{ code: 137, failed: null }` with the container untouched: the without-a-summary line, container and image removed, exit 1 |
| `Review Focus 1: on with a state.json it cannot read refuses and leaves it` | `not json`: the format line, bytes identical |
| `a lock that cannot be taken after the proof leaves what on made and exits 1` | another live pid takes `setup.lock` inside the `proof` fake and keeps it; the `sleep` fake advances the clock: the lock-held line, no `rm`, no `rmi`, routing off, exit 1 |
| `since is set only by an on that switches routing from off to on` | another writer switches routing on (`since: '2026-12-01'`) during the proof: after `on`, `since` is still `2026-12-01` |
| `proofRun runs docker exec with the entry process and --full, passes env names by name, and reads the failure count` | in `tests/test-container-lifecycle.test.js`, over a fake `spawnRun` with a `stdout` emitter emitting `…\n# fail 3\n`: the argv equals `['exec', '-i', '-w', root, '-e', 'CT_TEST_IN_CONTAINER=1', '-e', 'GH_TOKEN', 'ct-tests', 'node', path.join(root, 'tools', 'test-container', 'entry.js'), '--full']` for an env holding `GH_TOKEN`; `failed === 3`; the chunk reached `d.stdout`; on darwin the full-lane slot was acquired before and released after (recording slot as in `tests/test-container-run.test.js`) |

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/test-container-lifecycle.test.js`
Expected: FAIL with `Cannot find module` for `tools/test-container-lifecycle.js`

- [ ] **Step 3: Implement** `tools/test-container-lifecycle.js` (`on` and the four format helpers), `proofRun`, `takeSlot`, `runClient`'s `onStdout`, and the `on` dispatch.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/test-container-lifecycle.test.js tests/test-container-run.test.js`
Expected: PASS

- [ ] **Step 5: Commit** (`tools/test-container-lifecycle.js`, `tools/test-container.js`, `tests/test-container-lifecycle.test.js`): `Add on: prove the suite in the container, then switch routing on — refs #6646`

---

### Task 7: `off`

**Review risk:** high

**Files:**
- Modify: `tools/test-container-lifecycle.js`
- Modify: `tools/test-container.js`
- Test: `tests/test-container-lifecycle.test.js`

**Interfaces:**
- Consumes: `waitForRunsToEnd` (Task 4), `withSetupLock` with `waitMs` and `onHeld` (Task 1), `readLockOwner`, `paths`.
- Produces: `off(d, signal) -> Promise<number>`; `d` gains `kill(pid, sig)` (default `process.kill`) and `commandOf(pid) -> string` (default: `ps -o command= -p {pid}` through spawnSync, `''` on failure). `run` dispatches `off` through `withStopSignals`.

`off`, in order:

1. Not a terminal: the terminal line of Task 6, return 1.
2. `readState` unknown version: the format line, return 1.
3. `withSetupLock(body, { waitMs: 60000, onHeld })`. `onHeld(owner)`: when `commandOf(owner.pid)` holds `test-container.js`, `kill(owner.pid, 'SIGTERM')` (this is how a build under way is stopped: the set-up process's own signal handling aborts the build and writes nothing); otherwise remember the owner as foreign. Not taken after the wait: foreign owner: `test-container.js: the set-up lock names process {pid}, which is not a test-container process — remove {lock path} and run off again`; else `test-container.js: the set-up step (process {pid}) did not stop — nothing changed`. Return 1.
4. Body, under the lock:
   - Docker answers (`docker info …` status 0): `waitForRunsToEnd` with `onWait(runs)` writing `waiting for {n} run{s} inside the container ({worktrees, unique, comma-separated}) …` without a newline, then ` done\n` when it emptied or ` still inside after 10 minutes\n` at the limit (`run` for one, `runs` otherwise). Then `docker rm -f ct-tests` when a container exists, and `docker rmi` for every `ct-tests:*` image listed. `lock.write({ …state, routing: { on: false, since: null }, image: null, mount: null, docker: null })`. Print `this Mac runs every test on macOS again; the container and its image are removed`.
   - Docker does not answer: `lock.write({ …state, routing: { on: false, since: null } })` and print `this Mac runs every test on macOS again; Docker is not running, so the container and its image were not removed — run off again when it is`.
   - Return 0. A missing state file is `emptyState()`; `off` with routing already off does the same work and prints the same lines.

- [ ] **Step 1: Write the failing tests**

| Test name | Asserts |
|---|---|
| `AC1.1: off without a terminal prints the terminal line, exits 1 and leaves state.json byte-identical` | both halves |
| `off waits for the run inside, names its worktree, removes the container and the image, and writes routing off` | one run that ends at the second `top`: stdout is exactly `waiting for 1 run inside the container (engine-answers) … done\n` then the closing line; `world.calls` ends `rm ct-tests`, `rmi ct-tests:{hash}`; state: routing off, `image`, `mount`, `docker` null; exit 0 |
| `off with two runs of two worktrees prints both, and after 10 minutes removes the container anyway` | `waiting for 2 runs inside the container (a, b) … still inside after 10 minutes` |
| `AC10.1: off during a build ends the build, and a set-up that then gets the lock does nothing` | start `runSetup` (pid A, its own `AbortController`) with `world.build.hold = true`; once `build` is in `world.calls`, run `off` with `commandOf: () => 'node tools/test-container.js setup'` and `kill: (pid, sig) => { assert pid === A; assert sig === 'SIGTERM'; controllerA.abort(); }`; the set-up resolves `aborted` having written nothing; `off` returns 0 with routing off; a further `runSetup` returns `routing-off` and `world.calls` holds exactly one `build` |
| `Review Focus 2: off never signals a lock owner that is not a test-container process` | live owner, `commandOf: () => '/usr/bin/some-daemon'`, a `sleep` that advances the clock: `kill` never called, the names-process line with the lock's path, exit 1, state bytes identical |
| `Review Focus 3: off with Docker not running writes routing off and says what was left` | exact second closing line; no `rm`; `image` kept in the state; a second `off` with Docker up removes the container and image |
| `off with nothing to remove and routing already off still exits 0` | empty world, no state file |

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/test-container-lifecycle.test.js`
Expected: FAIL with `off is not a function`

- [ ] **Step 3: Implement** `off` and its dispatch.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/test-container-lifecycle.test.js tests/test-container-setup.test.js`
Expected: PASS

- [ ] **Step 5: Commit** (`tools/test-container-lifecycle.js`, `tools/test-container.js`, `tests/test-container-lifecycle.test.js`): `Add off: stop a build, wait for runs, remove the container and image — refs #6646`

---

### Task 8: `status`, and the docs

**Review risk:** high

**Files:**
- Modify: `tools/test-container-lifecycle.js`
- Modify: `tools/test-container.js`
- Modify: `docs/test-container.md`
- Modify: `docs/plugin-structure.md:180`
- Test: `tests/test-container-lifecycle.test.js`

**Interfaces:**
- Consumes: everything above. `status` takes no lock, writes nothing, needs no terminal and runs on any platform.
- Produces: `status(d) -> Promise<number>` (always 0), lines on standard output, each label padded to 11 columns:

| Line | When |
|---|---|
| `routing    on since {since}` / `routing    off` | from the state (a missing file is off) |
| `routing    unknown: state.json has a format this checkout does not know — update this checkout` | unknown version; this is then the only line besides `docker` |
| `image      none` | `state.image` null |
| `image      {hash7}, tools/test-container/ as on origin/main — container running` | image hash equals `originContentHash`; the part after `—` is `container running`, `container not running` (exists, not running), `no container`, or `container state unknown` (Docker not answering) |
| `image      {hash7}, older than origin/main's tools/test-container/ ({originHash7}) — {container part}` | hashes differ |
| `image      {hash7} — {container part}` | no `origin/main` ref, or the checkout cannot be resolved |
| `docker     {formatVm} for the VM, as when routing was switched on` | live values equal `state.docker` |
| `docker     {formatVm live} for the VM now; {formatVm recorded} when routing was switched on` | they differ |
| `docker     {formatVm live} for the VM` | `state.docker` null |
| `docker     Docker is not running — start Docker Desktop` | Docker not answering |
| `set-up     never run` | `state.setup` null and no live lock owner |
| `set-up     last run {YYYY-MM-DD HH:MM local}, built and started` / `, nothing to do` | by `setup.result` |
| `set-up     last run {…}, main's test image did not build — fix tools/test-container/ on main, or run on again` then at most 10 lines of `setup.log`, each prefixed with 11 spaces, then `           full output: {setup.log path}` | `build-failed` |
| `set-up     running now, waiting for {n} run{s} inside the container ({worktrees})` | a live lock owner, a running container whose image is not `routedTag(originHash)`, that image exists, and `runsInside` is non-empty |
| `set-up     running now (process {pid})` | a live lock owner otherwise; replaces the `last run` line |

- [ ] **Step 1: Write the failing tests**

| Test name | Asserts |
|---|---|
| `status on a Mac that was never switched on prints routing off, image none, the live VM and set-up never run` | the four exact lines; no file created in the state dir |
| `status after on prints the four scene lines` | state as `on` leaves it: `routing    on since 2026-12-09`, the `image … as on origin/main — container running` line, the `as when routing was switched on` line, `set-up     last run …, built and started` (time matched with `/\d{4}-\d\d-\d\d \d\d:\d\d/`, the rest exact) |
| `AC12.1: status after a failed build shows at most 10 lines of build output and the path of setup.log` | `setup.log` with 14 lines: exactly the last 10, each indented 11 spaces, then the `full output:` line with the path; and a 3-line log shows 3 |
| `status beside a state that needs someone says what and who` | Docker down: `docker     Docker is not running — start Docker Desktop`; failed build: the `fix tools/test-container/ on main, or run on again` text |
| `status names the worktrees whose runs are still inside while the step waits` | a live lock owner, old container with two runs, new image present: the `waiting for 2 runs inside the container (a, b)` line |
| `status reads an older image, a changed VM and an unreadable state` | the three variant lines |
| `status runs without a terminal and writes nothing` | `isTTY` false; state dir bytes identical before and after |

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/test-container-lifecycle.test.js`
Expected: FAIL with `status is not a function`

- [ ] **Step 3: Implement** `status` and its dispatch.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/test-container-lifecycle.test.js tests/test-container-setup.test.js tests/test-container-state.test.js tests/test-container-run.test.js`
Expected: PASS

- [ ] **Step 5: Write the docs.**
  - `docs/test-container.md`: a new `## The routed container on a Mac` section between "How CI uses the image" and "Limits and accepted risks", with: the four commands and what each prints (the scene-8 lines as implemented, refusals included); the state folder (`state.json`'s fields with `setup.hash`, `setup.lock`, `setup.log`, who writes, `CT_TEST_CONTAINER_STATE_DIR` for tests); the set-up step's rules (one lock, main's content only, the old container serves while the image builds, the 10-minute wait, the three recorded results and that any other end writes nothing, the 24-hour retry, how `off` stops it); the exit codes; and `### Two contracts for an editor of tools/test-container/`: everything in the directory is hashed into the image's identity (so `setup.js` is part of it and only a worktree matching `origin/main` runs the step), and the set-up step recognises a run inside the container by `ENTRY_MARKER` in the entry process's command line (exported by `entry.js`, used by `setup.js`, pinned by the test "a process started through the entry process is found by the marker"). State that no run is routed until the routing part lands. Add to "Limits and accepted risks": a run that enters between the step's last look and the replacement ends without a verdict; a reused pid in `setup.lock` needs the file removed by hand before `off`.
  - `docs/plugin-structure.md` line 180: extend the `test-container.js` entry with the four commands and name `tools/test-container-state.js`, `tools/test-container-lifecycle.js`, `tools/test-container/setup.js` and the three test files.
  - Before editing, run `git grep -n -F -e 'entry.js — the process' -e 'Dockerfile, entry.js' -- tests plugin` and `git grep -n "test-container" -- tests/*conformance* tests/plugin-structure*`; re-point any test that pins the edited `docs/plugin-structure.md` text.

- [ ] **Step 6: Run the doc-pinning suites**

Run: `node tools/run-tests.js tests/test-container-image.test.js tests/test-container-run.test.js`
Expected: PASS (`assertPinned` still reads the doc's fixed-format lines)

- [ ] **Step 7: Commit** (the two source files, the test file, the two docs): `Add status and document the routed container's lifecycle — refs #6646`

---

### Task 9: Real Docker on the Mac (run by the controller, not dispatched)

**Files:**
- Modify: `docs/test-container.md` (the "Live checks" section)

This task has no failing-test step: it is the spec's real-Docker check for what an agent can run. It uses a scratch clone and a scratch state directory, so the real `~/.claude-tweaks/test-container/` is never touched; it does create and remove a real container named `ct-tests`, which nothing uses before the routing part lands. `on` and `off` need a person at a terminal, and the Docker Desktop restart stops every container on the Mac, so those stay with the maintainer:

Waived AC11.1: `on` runs only from a terminal; the maintainer's check, listed in the pull request's "Try it".
Waived AC11.3: restarting Docker Desktop stops the hub's containers; the maintainer's check.
Waived AC11.4: `off` runs only from a terminal; the maintainer's check.

- [ ] **Step 1:** Clone the branch into a scratch directory, set `refs/remotes/origin/main` to its `HEAD`, write a routing-on `state.json` into a scratch state directory, and run `node tools/test-container.js setup` there with `CT_TEST_CONTAINER_STATE_DIR` set. Expect exit 0 and `built-and-started` in `state.json`.
- [ ] **Step 2 (AC11.2):** `docker inspect ct-tests`: the read-only mount of the clone at its own path, `HostConfig.Init` true, restart policy `unless-stopped`, `NanoCpus` 0 and `Memory` 0.
- [ ] **Step 3 (AC14.1, AC14.2):** start a long test through the entry process (`docker exec -i ct-tests node {clone}/tools/test-container/entry.js {a scratch test that sleeps 45 s then passes}`), commit a one-byte change under `tools/test-container/` in the clone and move the ref, run `setup`: it builds, `status` names the clone's worktree while it waits, the container is replaced only after the run has ended, and the run printed its own verdict (`# pass 1`, exit 0).
- [ ] **Step 4:** send `SIGTERM` to a `setup` during a real build (after another one-byte change) and record whether the daemon's build stops (`docker ps`, the build's process in `docker top` of the builder, or the absence of the new tag after a minute).
- [ ] **Step 5:** remove the container and the `ct-tests:*` images with plain Docker commands; confirm `docker ps -a --filter name=ct-tests` and `docker images ct-tests` are empty.
- [ ] **Step 6:** write the commands and their results under "Live checks" in `docs/test-container.md`, log one `AC evidence` entry per criterion with the full output under `$PIPELINE_RUN_DIR/evidence/`, and commit. After the push, read the CI shard logs for `loaded, not built` with the branch's new hash and add the run number.

---

## Spec coverage

| Spec item | Task |
|---|---|
| State folder, one module, writes under the lock by rename | 1 |
| `setup`: lock, routing check, main's content only, build with output in `setup.log`, wait, replace, record | 2, 3, 4, 5 |
| Routed container: `ct-tests`, `--init`, `unless-stopped`, read-only mount, no limits | 3 (argv), 9 (real) |
| Failed build recorded; 24-hour rule | 3 |
| `on` | 6 |
| `off` | 7 |
| `status` | 8 |
| Docs and the two contracts; marker constant and its test | 2, 8 |
| Gotchas: closed result rule (3, 4), named constants (2), kill tests (4, 5), `on` holds no lock during the proof (6), no fetch (2), `setup.hash` (3), lock held until the work ended (1, 3), `on` reads the world again (6), signals through the one entry with a real signal (5), takeover without remove-then-create (1) | as marked |
| AC11.2 (`docker inspect ct-tests` on real Docker; the argv that produces it is pinned in Task 3's first test) | 9, Step 2 |
| AC14.1 (real Docker: `setup` builds, waits, replaces only after the run inside has ended) | 9, Step 3 |
| AC14.2 (real Docker: the run inside ends with its own verdict) | 9, Step 3 |
| ASSUMPTION (Docker Desktop restarts an `unless-stopped` container) | not probed: waived AC11.3, ledger row |
