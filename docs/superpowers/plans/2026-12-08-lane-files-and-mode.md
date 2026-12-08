# Lane files and mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lay down the machine lane's files (paths, live entries, day log, lock, mode file) and `ct-lane mode`, the person's switch between off, recording and holding, shipped off.

**Architecture:** Five small modules under `plugin/bin/lib/lane/` (paths, entries, log, lock, mode), a top-level CLI `plugin/bin/lane.js` meeting the in-process entry contract with a subcommand table holding one `mode` row, and a POSIX `sh` launcher `plugin/bin/ct-lane` copied from `plugin/bin/ct-test-run`. Readers never create folders; only `ct-lane mode` writes `mode.json`.

**Tech Stack:** Node 18+ CommonJS, `node:test`, POSIX sh. No dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-08T192238-spec-6854/work/6854-spec.md` (record #6854). Read it beside this plan; its Data / API Surface section is the authority for every shape named below.

## Global Constraints

- Every lane file kind carries `"v":1`; a reader skips an entry or log line whose `v` is not 1; a `mode.json` whose `v` is not 1 is unreadable (off).
- A reader must never create the home or temp lane folders (AC 1). Create them only on a write.
- The mode file is the only switch. No environment variable or policy key switches the lane on; `CT_LANE_HOME` and `CT_LANE_TMP` move folders and nothing else.
- `CI` and `CLAUDE_CODE_REMOTE` count only when non-empty (`plugin/bin/lib/issues/build-authority.js`'s `isSet`).
- Do not touch `plugin/bin/lib/suite-slot.js`, its directory, file names or ticket shape. The lane's temp folder is `<tmpdir>/ct-lane`, a sibling of `<tmpdir>/ct-test-suite-slots`, never inside it.
- Only `lane.js`'s `mode` subcommand calls `writeMode`.
- Each log line is one `appendFileSync` of under 4096 bytes (newline included), so concurrent writers interleave whole lines.
- "Set no limit" must not read `verify-suite-slots`'s schema default of 1 as a limit: check `source !== 'default'`. Do not change `plugin/bin/test-run.js`'s `resolveSlots`.
- Probe constants (build-time reading of `docs/reference/heavy-run-lane-probes.md` `## Results`): `linux` row = `pass`, measured 2026-12-08 → `LINUX_SWITCH_ALLOWED = true`; `repl-mode` row = `pass`, measured 2026-12-08 → no REPL-mode off case (`REPL_MODE_OFF = false`). Each constant carries a comment naming its row and date. The code never reads the doc at run time.
- Source-scan suites over `plugin/bin/`: no bare `fs.existsSync` / `fs.realpathSync` (`tests/path-guard-conformance.test.js` counts the tokens) — use `lstatType` from `plugin/bin/lib/path-guard` (returns `{ type: 'missing'|'unreadable'|'symlink'|'file'|'directory'|'other', code }`) or a try/catch on the real call; every `child_process` call passes `windowsHide: true` (`tests/windows-hide-spawn-conformance.test.js`).
- Tests that make temp directories use `scratchDir(prefix)` from `tests/helpers/tmp-dir.js` (`tests/tmp-dir-cleanup-conformance.test.js`). Test commands are one literal file per `node --test` call (the repo's direct-test-run guard refuses more).
- Each test that covers an acceptance clause names it `AC{item}.{clause}` in its title.

Quoted verbatim from `.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md` (governs `plugin/bin/lane.js`):

> **A CLI that tests call in-process meets the entry contract** (#5374; `plugin/bin/resolve-policy.js` is the worked example). It exports `run` and `realDeps`; `argv` is `process.argv.slice(2)`, and `run` returns an integer exit code or a Promise of one. The script entry is the file's last statement: `if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);`. The standard io keys, each present only when the CLI uses it, are `stdout(text)`, `stderr(text)`, `cwd()`, `env` (a plain object, read-only), `stdin()` (the whole input as a string) and `homeDir()`. Above the guard and in everything `run` calls there is no `process.exitCode`, `process.exit()`, `process.chdir()` or write to `process.env`.

> **An injected side-effect dependency (an event emitter, a logger) lives in the exported `realDeps`, never only inside the `require.main` guard.** […] Put the real value in `realDeps`, list its key in `tests/helpers/run-cli.js`'s `FAIL_CLOSED_KEYS` so an in-process `runCli` test never reaches it, and give each CLI a one-line test that `realDeps` carries the key.

> **Passing `tests/bin-lib/cli-entry-conformance.test.js` is not meeting the entry contract.** […] A new CLI's own test therefore carries what the scan cannot see: its in-process cases go through `runCli`/`runCliSync` […].

> **A CLI that promises to write nothing pins that promise in-process, beside the spawn check, never with the spawn check alone.**

> `require.main === module` guard sets `process.exitCode = run(...)` (never `process.exit`, which can truncate piped stdout). `--help` short-circuits before any availability probe.

Quoted verbatim from `.claude/skills/lock-race-test-seam/SKILL.md` (governs the remove-once and lock tests): "A two-process \"concurrent append\" test stays green with the lock deleted. Node startup (tens of milliseconds) dwarfs the read-modify-write window (microseconds), so the two children never overlap and each takes the next free number serially." — so the 8-child test (AC 12) starts its children on a shared barrier, and the lock test uses an in-process seam.

`.claude/skills/windows-checkout-test-parity` applies to the launcher (mode bits mean nothing on a Windows checkout): launcher tests skip on win32, as `tests/bin-lib/test-runs/ct-test-run-launcher.test.js` does. `.claude/skills/suite-slot-test-env` does not apply: nothing here spawns `verify.js` or `tools/run-tests.js`.

## Decisions this plan makes where the spec is silent

- `ct-lane mode` with a mode file present prints the stored mode's line: `off since <day>, set by a person. Nothing is recorded and nothing waits.` / `recording since <day>, set by a person. The lane recognises, weighs and logs heavy runs; nothing waits.` / `holding since <day>, set by a person. No update changes it.` (`<day>` = UTC `YYYY-MM-DD` of `since`). The same line is what a switch prints.
- The sessions-started-before-this-build line prints only on the switch to recording (AC 4 as written; decided by the user at plan review — `## Plan Review Clarifications` in the spec). `holding --confirm` does not call the lister.
- `effectiveMode`'s off-causes are checked environment first: ci > cloud > windows > linux > repl > unreadable (decided by the user at plan review).
- The holding preview prints the note line (`  If a repository's suites share…`) in both forms of the second bullet; only the bullet text changes (AC 5's last sentence).
- `--help` / `-h` (anywhere as the only argument, or after `mode`) prints the usage line to stdout and exits 0.
- `writeMode` takes `(home, mode, now, { machine, previous })` — the spec's positional `(home, mode, now)` plus what the log line needs — and returns `{ record, logged }`, `logged` being `appendLine`'s result.
- The real session lister drops a `claude --chrome-native-host` process (a browser helper, not a session; seen in `ps` on this Mac, decisions.md "Spec Step 3 assumption").
- `listSessions` is added to `tests/helpers/run-cli.js`'s `FAIL_CLOSED_KEYS` (it starts `ps`/`lsof`), per the contract bullet quoted above.

## Real inputs

No lane data exists anywhere yet: every reader here reads files only this order writes. The real-writer rule is met by producing `mode.json` and log lines through `writeMode`/`appendLine` in tests, and entries through `writeEntry`. Weights tables have no writer in this part (Command names and the weights table builds it): the preview tests hand-write tables in the spec's table shape, a stated limit. The real session lister is run once against this Mac's `ps` after Task 5 (Step 7 there) and its output recorded in `decisions.md`.

## Review Focus

1. A `mode.json` that is a directory, empty, or JSON `null`/an array: `readMode` throws `ModeUnreadableError` for empty/null/array/non-object (unreadable, exit 1 on status, off for `effectiveMode`); a directory gives EISDIR, which `readMode` rethrows and `effectiveMode` maps to unreadable. Tests in Task 4.
2. `CT_LANE_HOME=''` (set but empty) falls back to the default home, never to the cwd. Test in Task 1.
3. A log day file whose name is not a date (`notes.jsonl`, `2026-13-40.jsonl`) is never pruned and never read. Test in Task 3.
4. A host name with no `.local` suffix, or `.local` in the middle (`a.local.b`), is kept whole; only a trailing `.local` is cut. Test in Task 1.
5. Two `ct-lane mode` switches at once leave one `mode.json` and two `mode` log lines whose `previous` chain is consistent: proven with an in-process seam (a second switch attempted from inside the first's locked section is refused with `LOCK_TIMEOUT`). Test in Task 5.

---

### Task 1: Lane paths and lock

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/lane/paths.js`
- Create: `plugin/bin/lib/lane/lock.js`
- Test: `tests/bin-lib/lane/paths.test.js`

**Interfaces:**
- Consumes: `ensureOwnDir(dir, overrideVar)` from `plugin/bin/lib/suite-slot.js`; `withLock(lockPath, fn, { failClosed, waitMs, env })` from `plugin/bin/lib/file-lock.js`.
- Produces (paths.js): `laneHome(env, homedir) → string`; `laneTmp(env, tmpdir) → string`; `entriesDir(tmp) → string`; `ensureEntriesDir(tmp, env) → string` (creates `entriesDir(tmp)` through `ensureOwnDir` with override var `'CT_LANE_TMP'`, returns the path); `modeFile(home)`, `logDir(home)`, `lockPath(home)`, `weightsDir(home)`, `tableFile(home, repositoryKey)`; `machine({ hostname, cores }) → { name, capacity }`; constants `HOME_VAR = 'CT_LANE_HOME'`, `TMP_VAR = 'CT_LANE_TMP'`, `TABLE_RUNS_KEPT = 20`; JSDoc typedefs `LaneTable` and `LaneTableRow` copied field for field from the spec's "Table file" bullet. `machine`'s `hostname` is a string and `cores` an integer, both supplied by the caller (`lane.js`'s `realDeps` computes `os.availableParallelism()`, else `os.cpus().length`).
- Produces (lock.js): `withLaneLock(home, fn, { waitMs, env } = {}) → fn's result` — `fs.mkdirSync(home, { recursive: true })` first (a file at `home` throws there), then `withLock(lockPath(home), fn, { failClosed: true, waitMs, env })`, so a lock that cannot be taken throws (`LOCK_TIMEOUT` or the mkdir error) instead of running `fn` unlocked.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/paths.test.js`:
  - `AC15.1: every location resolves under CT_LANE_HOME and CT_LANE_TMP when set` — env `{ CT_LANE_HOME: '/x/home', CT_LANE_TMP: '/x/tmp' }`: `laneHome` = `/x/home`, `modeFile` = `/x/home/mode.json`, `logDir` = `/x/home/log`, `lockPath` = `/x/home/lane.lock`, `weightsDir` = `/x/home/weights`, `laneTmp` = `/x/tmp`, `entriesDir` = `/x/tmp/entries` (use `path.join` for expected values).
  - `AC15.1: defaults are <HOME>/.claude-tweaks/lane and <tmpdir>/ct-lane, never CLAUDE_PLUGIN_ROOT` — env `{ HOME: '/h', CLAUDE_PLUGIN_ROOT: '/plug' }` → `/h/.claude-tweaks/lane`; env `{ USERPROFILE: '/u' }` → `/u/.claude-tweaks/lane`; env `{}` with homedir `'/hd'` → `/hd/.claude-tweaks/lane`; `laneTmp({}, '/t')` = `/t/ct-lane`; no result contains `/plug`.
  - `Review focus 2: an empty CT_LANE_HOME or CT_LANE_TMP falls back to the default`.
  - `AC15.2: the entries folder is created through ensureOwnDir naming CT_LANE_TMP` — in a `scratchDir`, write a plain file at `<tmp>/entries`; `ensureEntriesDir(tmp, env)` throws a message matching `/set CT_LANE_TMP to a directory this user owns/`; on a fresh tmp it returns `<tmp>/entries` and the directory exists with mode `0o700` (skip the mode assertion on win32).
  - `tableFile names the table by the first 16 hex characters of sha256(repositoryKey)` — `tableFile('/h', '/r/.git')` = `path.join('/h', 'weights', crypto.createHash('sha256').update('/r/.git').digest('hex').slice(0, 16) + '.json')`.
  - `machine cuts only a trailing .local and reports the given core count` — `machine({ hostname: 'mac.local', cores: 10 })` → `{ name: 'mac', capacity: 10 }`; `'box'` → `'box'`; `'a.local.b'` → `'a.local.b'` (Review focus 4).
  - `withLaneLock creates the home folder and runs fn under the lock` — home under a `scratchDir` that does not exist yet; inside `fn` assert `lockPath(home)` is a directory; returns `fn`'s value; afterwards the lock directory is gone.
  - `withLaneLock throws when the home folder is a file` — a file at `home`; `assert.throws` with an error carrying a string `code`; `fn` never ran.
  - `withLaneLock refuses a second holder while the first holds it` — inside the first call's `fn`, call `withLaneLock(home, () => 1, { waitMs: 0 })` and assert it throws `code === 'LOCK_TIMEOUT'` (the lock-race seam).

- [ ] **Step 2: Run, expect failure**

Run: `node --test tests/bin-lib/lane/paths.test.js`
Expected: FAIL — `Cannot find module '../../../plugin/bin/lib/lane/paths'`

- [ ] **Step 3: Implement `paths.js` and `lock.js`** with the Interfaces above. Header comment on `paths.js` names the order (#6852) and states that readers never create these folders. No `existsSync`.

- [ ] **Step 4: Run, expect pass**

Run: `node --test tests/bin-lib/lane/paths.test.js`
Expected: PASS, every test

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/paths.js plugin/bin/lib/lane/lock.js tests/bin-lib/lane/paths.test.js
git commit -m "Add the lane's paths and lock — locations, machine, table shape (#6854)"
```

### Task 2: Live entries and remove-once

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/lane/entries.js`
- Test: `tests/bin-lib/lane/entries.test.js`

**Interfaces:**
- Consumes: `writeFileAtomic`/`renameWithRetry` from `plugin/bin/lib/atomic-write.js` (read its signatures before use); `isPidAlive(pid)` from `plugin/bin/lib/suite-slot.js` as the default for `readEntries`'s `isPidAlive`.
- Produces: `newEntryId({ now, pid }) → '<ms>-<pid>-<random>'`; `writeEntry(dir, entry) → path` (writes `<id>.json.tmp-<process.pid>` then renames to `<id>.json`; refuses an entry without `v: 1` and a string `id` by throwing `TypeError`); `readEntries(dir, { isPidAlive } = {}) → [{ path, entry, alive }]` (sorted by file name; `[]` when `dir` is absent, never creating it); `updateEntry(path, patch) → entry` (shallow merge, `v` and `id` not overridable, temp file + rename); `takeForRemoval(path) → entry | null` (rename to `<id>.json.removing-<process.pid>`; ENOENT → `null`; the winner reads, unlinks and returns the parsed entry). The entry shape is the spec's `entries.js` block.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/entries.test.js` (each in its own `scratchDir`):
  - `writeEntry then readEntries round-trips an entry` — a full spec-shaped entry; `readEntries` returns one row, `entry` deep-equals what was written, `alive: true` for `pid: process.pid`; no `.tmp-` file remains.
  - `AC13.1: readEntries reads only <id>.json files` — beside a good entry, a `notes.txt` and `x.json.bak`: only the good entry is returned.
  - `AC13.2: it skips a half-written temporary file, an unparseable file and an entry whose v is not 1` — `a.json.tmp-<livePid>` holding half JSON, `b.json` holding `{`, `c.json` holding a `v: 2` entry: none returned, none deleted.
  - `AC13.3: an entry whose pid is dead is marked alive: false and left on disk` — inject `isPidAlive: (p) => p !== 999999` with `pid: 999999`: `alive: false`, file still present.
  - `AC13.4: tmp- and removing- files of a dead pid are deleted, a live pid's are left` — `d.json.tmp-999999`, `e.json.removing-999999` (dead via the injected `isPidAlive`) are gone after `readEntries`; `f.json.tmp-<process.pid>` and `g.json.removing-<process.pid>` remain. A non-numeric suffix (`h.json.tmp-x`) is left alone.
  - `updateEntry rewrites the whole entry and keeps v and id` — patch `{ state: 'running', startedAt: '…', v: 9, id: 'other' }` → state/startedAt changed, `v` 1 and `id` unchanged on disk.
  - `takeForRemoval returns the entry once and null after` — first call returns the entry, file gone; second call `null`.
  - `AC12.1: takeForRemoval from 8 child processes at once hands the entry to exactly one` — write one entry; spawn 8 children (`spawn(process.execPath, ['-e', script], { windowsHide: true })`) whose script requires the absolute path of `entries.js`, busy-waits until `Date.now() >= goAt` (a shared timestamp ~1500 ms ahead, passed in argv, so all eight are started and waiting), calls `takeForRemoval(path)` and prints `JSON.stringify(result)`. Await all exits; exactly one stdout parses to the entry (deep-equal), seven to `null`; `AC12.2:` the entry file and any `.removing-` file are gone.

- [ ] **Step 2: Run, expect failure**

Run: `node --test tests/bin-lib/lane/entries.test.js`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `entries.js`** per the Interfaces. File-name match `/^([A-Za-z0-9._-]+)\.json$/` for entries and `/^[A-Za-z0-9._-]+\.json\.(?:tmp|removing)-(\d+)$/` for residue (both anchored, no nested quantifiers). Residue deletion ignores ENOENT and writes no log line.

- [ ] **Step 4: Run, expect pass**

Run: `node --test tests/bin-lib/lane/entries.test.js`
Expected: PASS

- [ ] **Step 5: Prove AC12 discriminates** — in a scratch copy only (never the worktree), change `takeForRemoval` to read-then-unlink without the rename and run the AC12 test a few times; record in the task report whether it went red. If it cannot be made red, say so in the report (a non-atomic body may still pass when the children happen to serialize); the barrier is what gives it a chance.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/lane/entries.js tests/bin-lib/lane/entries.test.js
git commit -m "Add the lane's live entries — write, read, update, remove-once (#6854)"
```

### Task 3: The lane's day log

**Role:** integration

**Files:**
- Create: `plugin/bin/lib/lane/log.js`
- Test: `tests/bin-lib/lane/log.test.js`

**Interfaces:**
- Consumes: `logDir(home)` (Task 1).
- Produces: `appendLine(home, line, { now } = {}) → { written: true } | { written: false, reason }` (never throws; `line` is an object without `v`, which `appendLine` puts first as `v: 1`; the day file is the UTC day of `line.at || line.askedAt`, else of `now()`); `readLines(home, { from, to }) → object[]`; constants `MAX_LINE_BYTES = 4096`, `COMMAND_CUT = 300`, `RETENTION_DAYS = 90`; JSDoc typedefs for the four line shapes (`run`, `outside-load`, `claim-held`, `mode`) copied from the spec. Follow `plugin/bin/lib/test-cost/log.js`'s `appendRunLine`/`readLines`/`pruneOld` structure (mkdir recursive, `wx` create, prune only when the create succeeded, one `appendFileSync`). Shrinking: cut each element of `commands` (and each `perCommand[].name`) to 300 characters; if the line is still ≥ 4096 bytes return `{ written: false, reason: 'oversize' }`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/log.test.js`:
  - `AC14.1: appendLine writes one line to <home>/log/<UTC day>.jsonl` — a `mode` line with `at: '2026-12-20T23:30:00.000Z'` lands in `log/2026-12-20.jsonl` as exactly one line ending `\n`, parsing to `{ v: 1, event: 'mode', … }` with `v` the first key.
  - `AC14.2: a commands string is cut to 300 characters and the line stays under 4096 bytes` — a `run` line with `commands: ['x'.repeat(1000)]` → stored `commands[0].length === 300`, line bytes < 4096; a line whose other fields alone exceed 4096 bytes returns `{ written: false, reason: 'oversize' }` and writes nothing.
  - `AC14.3: readLines skips unparseable lines and lines whose v is not 1` — a day file with a good line, `{oops`, and a `v: 2` line → one line returned.
  - `AC14.4: the first append of a day prunes files more than 90 days old and keeps one exactly 90 days old` — pre-create `2026-09-20.jsonl` (91 days before 2026-12-20) and `2026-09-21.jsonl` (90 days), plus `notes.jsonl` and `2026-13-40.jsonl` (Review focus 3); append a line dated 2026-12-20 → `2026-09-20` gone, the other three kept. A second append the same day (file exists) prunes nothing: re-create an old file between the two appends and assert it survives the second.
  - `AC14.5: readLines returns the lines of the day files from from to to, both included` — lines on 12-18, 12-19, 12-20, 12-21; `readLines(home, { from: '2026-12-19', to: '2026-12-20' })` returns the 12-19 and 12-20 lines in day order.
  - `AC14.6: readLines throws a TypeError for any other form` — `from: '2026-12-1'`, `to: 20261220`, missing `to`: each `assert.throws(…, TypeError)`.
  - `AC14.7: readLines returns [] when the log folder is absent` — and the home folder is still absent afterwards.
  - `appendLine never throws` — home is a file: returns `{ written: false, reason }` with a string reason.

- [ ] **Step 2: Run, expect failure**

Run: `node --test tests/bin-lib/lane/log.test.js`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `log.js`** per the Interfaces. Day files match `/^(\d{4}-\d{2}-\d{2})\.jsonl$/` and a date that does not round-trip through `Date` (`2026-13-40`) is neither pruned nor read.

- [ ] **Step 4: Run, expect pass**

Run: `node --test tests/bin-lib/lane/log.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/log.js tests/bin-lib/lane/log.test.js
git commit -m "Add the lane's day log — appendLine, readLines, 90-day pruning (#6854)"
```

### Task 4: The mode file, effectiveMode and the holding preview

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/lane/mode.js`
- Test: `tests/bin-lib/lane/mode.test.js`

**Interfaces:**
- Consumes: `modeFile`, `weightsDir`, `laneTmp` (Task 1); `appendLine` (Task 3); `writeFileAtomic` from `plugin/bin/lib/atomic-write.js`.
- Produces:
  - `MODES = ['off', 'recording', 'holding']`; `LINUX_SWITCH_ALLOWED = true` and `REPL_MODE_OFF = false`, each with the comment `// docs/reference/heavy-run-lane-probes.md ## Results row "linux" (resp. "repl-mode"): pass, measured 2026-12-08`.
  - `class ModeUnreadableError extends Error` (`code = 'MODE_UNREADABLE'`).
  - `readMode(home) → { mode, since, setBy }`: ENOENT → `{ mode: 'off', since: null, setBy: null }`; text that is not valid JSON, not a plain object, `v !== 1`, or `mode` not in `MODES` → throws `ModeUnreadableError` (message names what is wrong); any other read error is rethrown. Never creates anything.
  - `writeMode(home, mode, now, { machine, previous }) → { record, logged }`: `record = { v: 1, mode, since: new Date(now).toISOString(), setBy: 'person' }` written with `writeFileAtomic(modeFile(home), JSON.stringify(record))` (key order exactly `v, mode, since, setBy`, no trailing newline); then `logged = appendLine(home, { event: 'mode', at: record.since, machine, mode, previous }, { now: () => now })`. A write failure throws; a log failure is returned, not thrown. Callers hold `withLaneLock`.
  - `effectiveMode({ home, env, platform, replSession = false }) → { mode, offBecause }`: in order, `env.CI` non-empty → `{ mode: 'off', offBecause: 'ci' }`; `env.CLAUDE_CODE_REMOTE` non-empty → `'cloud'`; `platform === 'win32'` → `'windows'`; `!LINUX_SWITCH_ALLOWED && platform === 'linux'` → `'linux'`; `REPL_MODE_OFF && replSession` → `'repl'`; then `readMode`: thrown (any error) → `'unreadable'`; stored `off` (file or absent) → `{ mode: 'off', offBecause: null }`; else `{ mode, offBecause: null }`.
  - `holdingPreview({ home, readLimit }) → { noLimit: string[], notChecked: string[] }`: lists `weightsDir(home)` (absent → both empty, nothing created); for each `*.json` table that parses with `v === 1` and a string `repositoryKey`/`repository` (others skipped silently): key's last path part not exactly `.git` → `notChecked`; else `readLimit(path.dirname(key))`: throws → `notChecked`, `false` → `noLimit`, `true` → neither. Names are the stored `repository`, de-duplicated, sorted with `localeCompare` (`en`).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/mode.test.js` (home and tmp under `scratchDir`, passed as `CT_LANE_HOME`/`CT_LANE_TMP` paths that do not exist yet):
  - `AC1.1: with no mode file effectiveMode is off with offBecause null` — env `{}`, platform `'darwin'` → `{ mode: 'off', offBecause: null }`.
  - `AC1.2: reading the mode creates nothing under the home or temp lane folder` — after `readMode`, `effectiveMode` and `holdingPreview`, `lstatType(home).type` and `lstatType(tmp).type` are both `'missing'`.
  - `writeMode writes the record and a mode log line` — `writeMode(home, 'recording', Date.parse('2026-12-20T10:00:00Z'), { machine: 'mac', previous: 'off' })`: file text equals `'{"v":1,"mode":"recording","since":"2026-12-20T10:00:00.000Z","setBy":"person"}'`; `readLines(home, { from: '2026-12-20', to: '2026-12-20' })` deep-equals `[{ v: 1, event: 'mode', at: '2026-12-20T10:00:00.000Z', machine: 'mac', mode: 'recording', previous: 'off' }]`; `readMode` returns `{ mode: 'recording', since: '2026-12-20T10:00:00.000Z', setBy: 'person' }`.
  - `AC9.1: CI non-empty reads off with offBecause ci whatever the stored mode` — stored holding (via `writeMode`), env `{ CI: 'true' }` → `{ mode: 'off', offBecause: 'ci' }`.
  - `AC9.2: CLAUDE_CODE_REMOTE non-empty reads off with offBecause cloud`.
  - `AC9.3: win32 reads off with offBecause windows`.
  - `AC9.4: a mode.json that is not valid JSON or has an unknown mode reads off with offBecause unreadable` — three files: `{`, `{"v":1,"mode":"sideways"}`, `{"v":2,"mode":"recording"}`.
  - `AC9.7: several off-causes resolve environment first` — `{ CI: 'true' }` on `'win32'` → `'ci'`; `{ CLAUDE_CODE_REMOTE: '1' }` with an unreadable `mode.json` → `'cloud'`; `{}` on `'win32'` with an unreadable `mode.json` → `'windows'` (plan review clarification).
  - `AC9.5: CI='' does not make it off` — stored recording, env `{ CI: '', CLAUDE_CODE_REMOTE: '' }` → `{ mode: 'recording', offBecause: null }`.
  - `AC8.3: linux is allowed (the probe doc records linux pass)` — `LINUX_SWITCH_ALLOWED === true` and stored recording on `'linux'` reads recording.
  - `AC9.6: no REPL-mode off case (the probe doc records repl-mode pass)` — `REPL_MODE_OFF === false` and `replSession: true` with stored recording reads recording.
  - `AC18.1: readMode throws ModeUnreadableError for invalid JSON, v other than 1 and an unknown mode` — plus empty text, JSON `null` and `[]` (Review focus 1).
  - `Review focus 1: a mode.json that is a directory is rethrown by readMode and unreadable for effectiveMode`.
  - `AC19.1: the holding preview lists repositories without a limit and leaves out keys not ending in .git` — hand-written tables (spec table shape) for `claude-tweaks`, `dispatch`, `terminal-config` (keys `/r/<name>/.git`), `limited` (key `/r/limited/.git`), `bare` (key `/r/bare.git`), `gone` (key `/r/gone/.git`), with an injected `readLimit` returning true for `/r/limited`, throwing for `/r/gone`, false otherwise → `{ noLimit: ['claude-tweaks', 'dispatch', 'terminal-config'], notChecked: ['bare', 'gone'] }`; assert `readLimit` was called with `/r/claude-tweaks` (the key's parent) and never for `bare`. A table file whose name is not its key's hash is still read by its stored key (identity from content).

- [ ] **Step 2: Run, expect failure**

Run: `node --test tests/bin-lib/lane/mode.test.js`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `mode.js`** per the Interfaces.

- [ ] **Step 4: Run, expect pass**

Run: `node --test tests/bin-lib/lane/mode.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/mode.js tests/bin-lib/lane/mode.test.js
git commit -m "Add the lane's mode file, effectiveMode and holding preview (#6854)"
```

### Task 5: The ct-lane CLI and its mode subcommand

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lane.js`
- Modify: `tests/helpers/run-cli.js` (add `'listSessions'` to `FAIL_CLOSED_KEYS`, line 62)
- Test: `tests/bin-lib/lane/cli-mode.test.js`

**Interfaces:**
- Consumes: Tasks 1–4; `readDeclaration`, `resolveScopePath`, `DECLARATION_PATH` from `plugin/bin/lib/verify/declaration.js`; `resolvePolicy`, `callerDeps` from `plugin/bin/resolve-policy.js` (lazy `require` inside `readLimit`, as `test-run.js`'s `resolveSlots` does).
- Produces: `run(argv, deps) → 0|1|2`; `realDeps` with keys `stdout`, `stderr`, `env`, `platform`, `now()`, `homedir()`, `tmpdir()`, `hostname()`, `cores()`, `listSessions()`, `readLimit(mainCheckout)`; `SUBCOMMANDS` (an object: name → handler `(args, deps) → code`, today `{ mode }`; later parts add rows); `USAGE = 'usage: ct-lane mode [off|recording|holding [--confirm]]'`; `listSessionsWith({ runPs, readCwd, buildTimeMs }) → { ok: true, sessions: [{ pid, startedMs, name }] } | { ok: false, reason }` (exported for test; `realDeps.listSessions` wires `runPs` = `execFileSync('ps', ['-A', '-o', 'pid=,lstart=,command='], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 })`, `readCwd` = `lsof -a -d cwd -p <pid> -Fn` on darwin (the `n`-prefixed line) or `fs.readlinkSync('/proc/<pid>/cwd')` on linux, `buildTimeMs` = mtime of `path.join(__dirname, '..', '.claude-plugin', 'plugin.json')`).

**Output copy (exact):**
- status, no file: `off (as shipped). Nothing is recorded and nothing waits. To record: ct-lane mode recording`
- mode lines (status with a file, and after a switch): see "Decisions" above; `<day>` = `since.slice(0, 10)`.
- sessions: `<N> sessions started before this build run without the lane until they are restarted: <a>, <b>, …` (oldest `startedMs` first; `N` ≥ 1; use `1 session started before this build runs without the lane until it is restarted: <a>` for one); lister failure: `could not list the sessions started before this build (<reason>). Restart long-lived sessions so they run the lane.`
- holding preview: AC 5's block verbatim; the not-checked line `  Not checked, because their checkout is gone or unreadable: <names>` sits after the note line, before `To switch: ct-lane mode holding --confirm`.
- refusal, stderr, exit 2: `ct-lane: switching the lane on is refused on Windows in this order. Nothing changed.`
- unavailable, stderr, exit 1: `ct-lane: the machine lane is unavailable (<code>: <message>). Nothing changed.`
- unreadable status, stderr, exit 1: `ct-lane: the mode file is unreadable (<message>). The lane behaves as off. To reset it: ct-lane mode off`
- log failure after a switch, stderr, exit stays 0: `ct-lane: the mode line could not be logged (<reason>).`
- usage, stderr, exit 2: `USAGE`.

**Flow of `mode`:** parse (`[]` → status; `['off'|'recording']` → switch; `['holding']` → preview; `['holding','--confirm']` → switch; anything else → usage) → platform refusal for a switch to recording/holding on win32 (and linux only if `!LINUX_SWITCH_ALLOWED`) → for a switch: `withLaneLock(home, () => { previous = readMode→mode, or 'off' on any throw; return writeMode(home, value, deps.now(), { machine: machine(...).name, previous }) })`; any throw → exit 1 unavailable line → print the mode line → if the new mode is `recording`, call `deps.listSessions()` (try/catch: a throw is a failure with `err.message`) and print the sessions line or nothing → if `logged.written === false`, the stderr log line → 0. Preview: `holdingPreview({ home, readLimit: deps.readLimit })` and print; never takes the lock or writes. `readLimit`: throws when `fs.readdirSync(mainCheckout)` throws; `true` when `r.ok && r.decl && r.decl.concurrency.suiteSlots != null` (`r` being `readDeclaration`'s result — a missing `verify-scope.json` returns `{ ok: true, decl: null }` and falls through to the policy check, as `test-run.js:39` guards it), or `resolvePolicy({ keys: ['verify-suite-slots'] }, callerDeps({ cwd: mainCheckout, env: deps.env, stderr: () => {} }))` returns `code === 0` with `result['verify-suite-slots'].source !== 'default'`; else `false`.

**listSessions failure paths:**

| call | failure | next move | output |
|---|---|---|---|
| `ps` | non-zero exit / missing | `{ ok: false, reason: err.message }` | the could-not-list line; switch stands |
| `plugin.json` stat | ENOENT etc. | `{ ok: false, reason }` | the could-not-list line |
| `lsof` / `/proc` cwd | any | name the session `pid <pid>` | not a failure |

`listSessionsWith` parsing: split each `ps` line on whitespace; token 0 pid, tokens 1–5 `lstart` (parsed with `Date.parse`), the rest the command; keep a line whose first command word's base name is `claude` and whose command does not contain `--chrome-native-host`; keep every match with `startedMs < buildTimeMs`; skip lines that do not parse. No regex over whole lines.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/cli-mode.test.js`, calling `runCliSync(LANE, argv, { env, deps })` with `env = { CT_LANE_HOME: home, CT_LANE_TMP: tmp }`, and fake deps `{ platform: 'darwin', now: () => Date.parse('2026-12-20T10:00:00Z'), hostname: () => 'mac.local', cores: () => 8, listSessions: () => ({ ok: true, sessions: [] }), readLimit: () => false }` unless a case says otherwise (read `tests/helpers/run-cli.js`' header for the option names and the returned shape):
  - `AC2.1: ct-lane mode with no mode file prints the as-shipped line and exits 0`; and nothing is created (home absent afterwards).
  - `AC3.1: ct-lane mode recording prints the recording line first and exits 0` — stdout's first line is `recording since 2026-12-20, set by a person. The lane recognises, weighs and logs heavy runs; nothing waits.`; `AC3.2:` `mode.json` text equals `{"v":1,"mode":"recording","since":"2026-12-20T10:00:00.000Z","setBy":"person"}`; `AC3.3:` the day log holds exactly `{"v":1,"event":"mode","at":"2026-12-20T10:00:00.000Z","machine":"mac","mode":"recording","previous":"off"}`.
  - `AC4.1: the switch to recording names the sessions started before this build` — lister returns `studio-drain-1`, `flow-hub-830`, `ct-release` (ascending `startedMs`) → second line `3 sessions started before this build run without the lane until they are restarted: studio-drain-1, flow-hub-830, ct-release`; `AC4.2:` with `[]` stdout is the one mode line; `AC4.3:` lister `{ ok: false, reason: 'ps exited 1' }` → `could not list the sessions started before this build (ps exited 1). Restart long-lived sessions so they run the lane.` and `mode.json` says recording, exit 0; a lister that throws behaves the same with its message.
  - `AC20.1: sessions are listed oldest start first` — lister returns them out of order; output order is by `startedMs`.
  - `AC20.2: listSessionsWith names a session whose working folder cannot be read pid <pid>` — fake `runPs` output with three `claude …` lines (one `/Users/x/.local/bin/claude --resume`), one `claude --chrome-native-host` line, one `node foo` line, one session started after `buildTimeMs`; `readCwd` returns `/w/flow-hub-830` for one pid and throws for another → sessions named `flow-hub-830` and `pid <n>`, the helper, the node line and the late session absent; `runPs` throwing → `{ ok: false, reason }`.
  - `AC5.1: ct-lane mode holding prints the preview exactly and exits 0` — real fixture repos (each `git init` in a `scratchDir`, run with `windowsHide: true`): `claude-tweaks`, `dispatch`, `terminal-config` with nothing set; `declared` with `.claude-tweaks/verify-scope.json` = `{"checks":{"tests":"true"},"concurrency":{"suiteSlots":1}}` (confirm `readDeclaration` returns `ok` for it; adjust the fixture to the smallest valid declaration if not); `policied` with `.claude-tweaks/policy.yml` = `verify-suite-slots: 2\n`; a table per repo in `<home>/weights/` with key `<repo>/.git`. This case does not fake `readLimit` (it runs the real one; pass `env` with `PATH` and `HOME` set to a scratch home so no personal policy is read). stdout equals AC 5's five lines verbatim plus a trailing newline; `AC5.2:` with `mode.json` pre-written as recording, its bytes are identical after; `AC5.3:` with only `declared`/`policied` tables, the second bullet is `- no repository seen on this machine is without a suite limit`.
  - `AC19.2: the preview prints the not-checked line after the note line` — add a table keyed `/nowhere/gone/.git` and one keyed `<scratch>/bare.git` → line `  Not checked, because their checkout is gone or unreadable: bare, gone` after the note line; `AC19.3:` a repository whose policy.yml sets nothing is listed (covered by `claude-tweaks` in AC5.1 — assert `resolvePolicy` there resolves `verify-suite-slots` with `source: 'default'` and value 1 in one direct call, so the case is not vacuous).
  - `AC5.4: the holding preview writes nothing` — trap the fs mutation family (each of `writeFile`, `appendFile`, `mkdir`, `rm`, `unlink`, `rename`, `copyFile`, `open` in sync form) with a recording function that throws, run `mode holding` and bare `mode` in-process, restore in `finally`, assert no call recorded.
  - `AC6.1: ct-lane mode holding --confirm switches and logs previous` — stored recording, clock 2026-12-18 → stdout first line `holding since 2026-12-18, set by a person. No update changes it.`, exit 0, `mode.json` mode holding, a `mode` log line with `previous: 'recording'`; stdout is that one line, and a counting `listSessions` fake was called zero times (sessions line on recording only).
  - `AC7.1: ct-lane mode off prints the off line and exits 0 on every platform` — for `'darwin'`, `'linux'`, `'win32'`: `off since 2026-12-20, set by a person. Nothing is recorded and nothing waits.`.
  - `AC8.1: on win32 switching on is refused with exit 2 and nothing written` — `mode recording` and `mode holding --confirm`: stderr `ct-lane: switching the lane on is refused on Windows in this order. Nothing changed.`, exit 2, home absent afterwards. `AC8.2:` on `'linux'` `mode recording` switches (exit 0), since the probe doc records `pass`.
  - `AC10.1: an unwritable home folder exits 1 with the unavailable line` — a plain file at `home`; stderr matches `/^ct-lane: the machine lane is unavailable \([A-Z]+: .+\)\. Nothing changed\.\n$/`, exit 1, stdout empty.
  - `AC11.1: an unknown value, a stray flag and bare ct-lane print the usage line to stderr with exit 2` — `['mode','sideways']`, `['mode','holding','--force']`, `[]`, plus `['mode','recording','--confirm']`: stderr `usage: ct-lane mode [off|recording|holding [--confirm]]\n`, exit 2, nothing written. `--help` prints it to stdout with exit 0.
  - `AC18.1: an unreadable mode file makes ct-lane mode exit 1 with the reset hint` — `mode.json` = `{`, then `{"v":2,"mode":"off"}`, then `{"v":1,"mode":"sideways"}`: stderr starts `ct-lane: the mode file is unreadable (` and ends `). The lane behaves as off. To reset it: ct-lane mode off\n`, exit 1; `AC18.2:` then `mode recording` exits 0, replaces the file, and logs `"previous":"off"`.
  - `a log failure after the switch keeps the switch and warns` — make `<home>/log` a plain file before switching: exit 0, `mode.json` written, stderr `ct-lane: the mode line could not be logged (<reason>).`.
  - `Review focus 5: a second switch attempted inside the first's lock is refused` — in-process: fake `now` whose first call (made inside the locked section by `writeMode`'s caller) runs `withLaneLock(home, () => {}, { waitMs: 0 })` and captures its error; assert `LOCK_TIMEOUT`, then one `mode.json` and one log line. (If `now` is read before the lock, place the seam on `hostname` instead — whichever dep the implementation reads inside `withLaneLock`; state which in the test comment.)
  - `realDeps carries listSessions and readLimit` — `typeof realDeps.listSessions === 'function'` and `typeof realDeps.readLimit === 'function'`.
  - `spawn smoke: node plugin/bin/lane.js mode exits 0 with the as-shipped line` — `spawnCli` with `CT_LANE_HOME`/`CT_LANE_TMP` in a scratch dir.

- [ ] **Step 2: Run, expect failure**

Run: `node --test tests/bin-lib/lane/cli-mode.test.js`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `plugin/bin/lane.js`** per the Interfaces, Output copy and Flow; header comment states the exit codes (0 printed or switched, a holding preview included; 1 the lane is unavailable — its folder or mode file cannot be read or written; 2 usage, or switching on refused on this platform) and that only this file writes `mode.json`. Dispatch through `SUBCOMMANDS` (bare `ct-lane` is usage until Lane views adds its row). Last statement: the `require.main === module` guard. Add `'listSessions'` to `FAIL_CLOSED_KEYS` in `tests/helpers/run-cli.js`.

- [ ] **Step 4: Run, expect pass**

Run: `node --test tests/bin-lib/lane/cli-mode.test.js`
Expected: PASS

- [ ] **Step 5: Run the entry and source-scan suites**

Run each, one per call: `node --test tests/bin-lib/cli-entry-conformance.test.js`, `node --test tests/bin-lib/exit-code-conformance.test.js`, `node --test tests/path-guard-conformance.test.js`, `node --test tests/windows-hide-spawn-conformance.test.js`, `node --test tests/tmp-dir-cleanup-conformance.test.js`
Expected: PASS each (AC16.3 — the entry scan passes with `plugin/bin/lane.js` present).

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lane.js tests/bin-lib/lane/cli-mode.test.js tests/helpers/run-cli.js
git commit -m "Add ct-lane mode — a person's switch for the machine lane, shipped off (#6854)"
```

- [ ] **Step 7: Real-input probe (controller, after the task review)** — run `node -e` requiring the worktree's `plugin/bin/lane.js` and printing `realDeps.listSessions()` once on this Mac; record the session count and whether every name is a folder base name or `pid <n>` in `decisions.md` (AC evidence). It reads only; `CT_LANE_HOME` is not touched.

### Task 6: The ct-lane launcher and the structure doc

**Role:** integration

**Files:**
- Create: `plugin/bin/ct-lane` (mode 100755)
- Modify: `plugin/.gitattributes` (append `bin/ct-lane text eol=lf`)
- Modify: `docs/plugin-structure.md` (Structure tree after line 100 `plugin/bin/lib/test-runs/`; `## Commands` block from line 274)
- Test: `tests/bin-lib/lane/ct-lane-launcher.test.js`

**Interfaces:**
- Consumes: `plugin/bin/lane.js` (Task 5).

- [ ] **Step 1: Write the failing test** `tests/bin-lib/lane/ct-lane-launcher.test.js`, a copy of `tests/bin-lib/test-runs/ct-test-run-launcher.test.js` retargeted: `AC16.1: the launcher is tracked as mode 100755` (`git ls-files -s -- plugin/bin/ct-lane` matches `/^100755 /`); `AC16.2: with no node found it prints the nothing-ran line and exits 127` (run `/bin/sh <launcher> mode` with `PATH` an empty dir, a scratch `HOME`, `CLAUDE_TWEAKS_NODE_CANDIDATES: ''` → status 127, stdout `ct-lane: node was not found — nothing ran.\n`); `the launcher runs lane.js with node on PATH` (PATH holding a dir with a symlink to `process.execPath` named `node`, `CT_LANE_HOME`/`CT_LANE_TMP` scratch → exit 0, stdout the as-shipped line); `gitattributes keeps ct-lane LF` (`plugin/.gitattributes` contains the line `bin/ct-lane text eol=lf`). All skip on win32.

- [ ] **Step 2: Run, expect failure**

Run: `node --test tests/bin-lib/lane/ct-lane-launcher.test.js`
Expected: FAIL — launcher missing

- [ ] **Step 3: Create the launcher** — copy `plugin/bin/ct-test-run` byte for byte, then change only: the header comment (names `bin/lane.js` and #6854, run as `ct-lane mode …`), the variable `test_run_js` → `lane_js` pointing at `$dir/lane.js` (every use), and the last message to `ct-lane: node was not found — nothing ran.` Then `git add plugin/bin/ct-lane` and `git update-index --chmod=+x plugin/bin/ct-lane` (also `chmod 755` on disk). Append `bin/ct-lane text eol=lf` to `plugin/.gitattributes`.

- [ ] **Step 4: Update `docs/plugin-structure.md`** — a Structure line after `plugin/bin/lib/test-runs/` in that tree's style: `plugin/bin/lib/lane/              → The machine lane's files and mode (#6854): paths.js (laneHome/laneTmp under CT_LANE_HOME/CT_LANE_TMP, else ~/.claude-tweaks/lane and <tmpdir>/ct-lane; entries, log, lock, weights and table-file locations; machine name and capacity; the weights-table row shape), entries.js (one <id>.json per live call — writeEntry, readEntries, updateEntry, takeForRemoval remove-once), log.js (<home>/log/<UTC day>.jsonl — appendLine, readLines, 90-day pruning), lock.js (withLaneLock over file-lock.js) and mode.js (mode.json — readMode, writeMode, effectiveMode, holdingPreview); entered through bin/lane.js and its node-resolving launcher bin/ct-lane` (AC17.1 — names all five modules); and in `## Commands`, beside the `ct-test-run`/`test-run.js` entry if there is one (else at the block's end), a line in the block's style: `plugin/bin/ct-lane mode [off|recording|holding [--confirm]]   # the person's switch for the machine lane (#6854); bare: prints the mode; holding without --confirm previews and switches nothing. Exit 0 printed or switched, 1 the lane is unavailable (folder or mode file unreadable/unwritable), 2 usage or switching on refused on this platform` (AC17.2). Read the block first and match its format.

- [ ] **Step 5: Run, expect pass**

Run: `node --test tests/bin-lib/lane/ct-lane-launcher.test.js`
Expected: PASS. Then (AC17.1, the doc entries) `git grep -n 'lib/lane/' docs/plugin-structure.md` shows the Structure line and `git grep -n 'ct-lane mode' docs/plugin-structure.md` the Commands line.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/ct-lane plugin/.gitattributes docs/plugin-structure.md tests/bin-lib/lane/ct-lane-launcher.test.js
git commit -m "Add the ct-lane launcher and document lib/lane and ct-lane mode (#6854)"
```

## Spec coverage

AC1 → Task 4; AC2, AC3, AC4, AC5, AC6, AC7, AC8.1–8.2, AC10, AC11, AC18, AC19.2–19.3, AC20 → Task 5; AC8.3, AC9 → Task 4; AC12, AC13 → Task 2; AC14 → Task 3; AC15 → Task 1; AC16.1–16.2, AC17 → Task 6; AC16.3 → Task 5 Step 5; AC19.1 → Task 4. Deliverables 1–6 → Tasks 1–5; Deliverable 7 → Tasks 5–6; Deliverable 8 → every task, Task 6 for the doc.

Waived AC17.1: a documentation line, not behavior — checked by Task 6 Step 5's two `git grep` commands; no committed test (the repo keeps no conformance test for plugin-structure.md's lib/ tree lines).

Waived `plugin/bin/test-run.js`: read only, for `resolveSlots`' calls that Task 5's `readLimit` mirrors; not changed (spec Gotchas).
Waived `plugin/bin/lib/issues/build-authority.js`: read only, for the non-empty `isSet` reading Task 4 copies.
Waived `docs/reference/heavy-run-lane-probes.md`: read at plan time (Global Constraints' probe constants); not changed.
Waived `plugin/bin/lib/test-cost/log.js`: read only, the pattern Task 3 follows.
Waived `plugin/bin/lib/engine/lock.js`, `plugin/bin/lib/gh-cache/store.js`: read only, precedent for `~/.claude-tweaks/` state (Task 1).
Waived `plugin/bin/lib/file-lock.js`, `plugin/bin/lib/atomic-write.js`: consumed, not changed (Tasks 1, 2, 4).
Waived `plugin/bin/ct-test-run`, `tests/bin-lib/test-runs/ct-test-run-launcher.test.js`: copied from in Task 6, not changed.
Waived `tests/helpers/run-cli.js`: modified in Task 5 (FAIL_CLOSED_KEYS), listed there.
