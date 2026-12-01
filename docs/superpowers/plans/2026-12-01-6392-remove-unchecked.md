# Remove the unchecked run Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delete `--unchecked` from `engine once`, so a hand run with no fresh allowance file waits through the loop's own path and says why, instead of being refused.

**Architecture:** The refusal in `engineMain` and every `unchecked` thread through the step machine (named list, hand-over request, admit, the per-step allowance gate) are deleted. With no refusal, a named item reaches `admit`, which already returns `waiting: 'no-allowance'`; `workLoop` already keeps a `no-allowance` item in its `waiting` set and re-reads once a minute (`STAY_UP`, `MINUTE`). The only new behavior is the waiting text for the three no-file reasons, which now names the allowance file's path and the account.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the `engine-world.js` test world.

**Spec:** `.claude-tweaks/pipelines/2026-12-01T054207-spec-6392/work/6392-spec.md` (record #6392); design folder `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/` (`storyboard.md` section 12, section 2).

Scope keywords: --unchecked, noFile, refused: no allowance file

## Global Constraints

- The reserve has no default and is set in the machine agent's settings only: not on a project card and not as a flag. (spec Gotchas)
- No change to what the allowance check compares: what is left must be above the reserve, for the week and for the five hours (`roomFor` unchanged).
- One copy of the ten-minute age and the account comparison: the hand run uses `readAllowance` in `plugin/bin/lib/engine/allowance.js`, the same as the loop. No second polling loop.
- A missing or old file never pauses the engine and is never a fault of the setup: no `paused` event, no `restarts`/`silences` count, `workLoop`'s `failed` stays false for a `no-allowance` wait.
- Nothing is claimed before admit: a hand run that waits on the allowance file has written no claim blob and no checkpoint.
- `plugin/bin/engine.js` is edited by four sibling parts in parallel (#6385, #6386, #6388, #6393/#6394): change only the lines this plan names, do not reorder or reformat the file, keep `VERBS` as a table.
- Storyboard 2's status line for a stale file stays byte-exact: `starting no worker: the allowance file is 14 minutes old`.
- Older engine versions may have written `unchecked` into `named-items.json` and `requests/*.json` on this machine. The new reader ignores the key (an entry or request carrying `unchecked: true` is treated as a plain one and waits for the file like any other); it never rejects such a file.
- Project skill `engine-crash-and-signal-tests` (governs `plugin/bin/lib/engine/` and `plugin/bin/engine.js`), quoted: "Every engine phase but the worker, the test command and the minute's wait is synchronous. An `await` that resolves at once runs microtasks only, so no signal handler runs and `signal.aborted` stays false. Ask `await stopped(signal)` (`plugin/bin/lib/engine/item-state.js`), which takes two whole event loop turns (`setImmediate`) first". This plan adds no move, phase or stop check; the waiting tests end the wait through the injected `sleep` calling the signal handler, as the existing waiting tests do.
- Project skill `bin-source-scan-conformance`: not applicable — no committed test reads `plugin/bin/**/*.js` as text.

## Review Focus

1. A `named-items.json` written by the previous version with `unchecked: true` on an entry: the item must wait for a file, not run (pinned in Task 2 and Task 3).
2. A hand-over request file from the previous version's `engine once #N --unchecked` taken by a new engine: taken as a plain request, not reported bad (pinned in Task 2).
3. A wait that lasts many minutes: the waiting line is printed once, not once per minute (pinned in Task 3).
4. `engine once --unchecked` with no item while an engine runs: now an unknown flag, exit 2, no request written (pinned in Task 3).
5. An unreadable or reserve-less file: waits with the path and account named, the same as a missing one (pinned in Task 1).

## Spec coverage

| Spec clause | Task / test |
|---|---|
| AC1.1 `engine once #N --unchecked` is refused as an unknown flag | Task 3, `once.test.js` `AC1.1: ...` |
| AC2.1 with no allowance file the run waits and prints why | Task 3, `allowance.test.js` `AC2.1: ...` |
| AC2.2 it starts no worker and exits no earlier than the engine rules for a waiting item say | Task 3, `allowance.test.js` `AC2.2: ...` |
| AC3.1 with a fresh file above the reserve it starts | Task 3, `allowance.test.js` `AC3.1: ...` |
| AC4.1 a missing or old file never pauses the engine and never counts as a fault of the setup | Task 3, `allowance.test.js` `AC4.1: ...` |
| AC5.1 no document names `--unchecked` as a working flag | Task 4, scratch grep with AC evidence |
| Deliverable: update the storyboard-12 refusal text and its tests to the waiting text | Task 1 (text), Task 3 (tests) |

Settled at plan review (the spec's `## Plan Review Clarifications`, comments on #6392): the hand run re-reads the file once a minute through the loop's own wait, not every 30 seconds (storyboard 12 "like the loop", storyboard 2 "looking once a minute"); the path and the account are named in the waiting text of the three no-file reasons only, and storyboard 2's stale line stays byte-exact.

---

### Task 1: The waiting text names the file and the account

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/allowance.js` (`readAllowance` failure results, `waitingText`, header comment)
- Test: `tests/bin-lib/engine/allowance.test.js`

**Interfaces:**
- Produces: `readAllowance(...)` failure results carry `path: string` (absolute path of `allowance.json`) on every reason. `waitingText(result, account)` for `missing`, `unreadable`, `no-reserve` returns the texts below. `stale` and `other-account` texts unchanged.

- [ ] **Step 1: Write the failing test** in `allowance.test.js`, `test('waitingText for no file names the allowance file and the account', ...)`:

```js
const dir = setup();
const file = path.join(dir, 'allowance.json');
assert.strictEqual(read(dir).path, file);
assert.strictEqual(al.waitingText(read(dir), ACCOUNT), `starting no worker: there is no allowance file at ${file}; the engine cannot see how much room account primary has`);
const f = good(); delete f.reserve;
const nr = setup(f);
assert.strictEqual(al.waitingText(read(nr), ACCOUNT), `starting no worker: the allowance file at ${path.join(nr, 'allowance.json')} has no reserve; the engine cannot see how much room account primary has`);
const bad = setup(undefined, '{ no');
assert.strictEqual(al.waitingText(read(bad), ACCOUNT), `starting no worker: the allowance file at ${path.join(bad, 'allowance.json')} cannot be read (allowance.json does not parse); the engine cannot see how much room account primary has`);
// storyboard 2's stale line is unchanged
assert.strictEqual(al.waitingText(read(setup(good({ readAt: minutesBefore(14) }))), ACCOUNT), 'starting no worker: the allowance file is 14 minutes old');
```

- [ ] **Step 2: Run it**: `node --test tests/bin-lib/engine/allowance.test.js` — Expected: FAIL (path undefined / old text).

- [ ] **Step 3: Implement.** In `readAllowance`, add `path: allowanceFile(dir)` to every `no(...)` result (pass it through `no`'s `extra`, or give `no` the path). In `waitingText`, the three no-file cases use the texts above; the path and the account name go through `oneLine`; the account is `account.name` when `account` is an object, else `account`. Rewrite the header comment's `noFile` bullet: missing, unreadable and no-reserve count as "no file"; with no file, as with a stale file, no worker starts and the item waits (storyboard 12) — no override exists. Leave `noFile` exported for now (Task 3 removes it once `engine.js` no longer imports it).

- [ ] **Step 4: Run it**: `node --test tests/bin-lib/engine/allowance.test.js` — Expected: PASS, including the existing `/no allowance file/`, `/cannot be read/`, `/no reserve/` and printable-text tests.

- [ ] **Step 5: Commit** `allowance.js` and `allowance.test.js`: `Name the allowance file and the account in the no-file waiting text — #6392`.

### Task 2: No `unchecked` in the step machine, the named list or a request

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/admit.js` (lines 207-208, 288-289) (drop the `unchecked` parameter and the override)
- Modify: `plugin/bin/lib/engine/item-state.js` (lines 69, 136) (drop `unchecked` from the state and the override in `allowanceGate`)
- Modify: `plugin/bin/lib/engine/run-item.js` (lines 113, 522) (stop passing `unchecked` to `admit`; drop it from the `ctx` doc comment)
- Modify: `plugin/bin/lib/engine/paths.js` (lines 6, 70, 75-79, 89-90, 99) (entries are `{ repo, number, taken, host? }`; `readNamed` ignores a stored `unchecked`; `takeNext` returns `{ repo, number }`)
- Modify: `plugin/bin/lib/engine/lock.js:229-234` (a request is `{ repo, numbers, host? }`; the `unchecked` check goes; a request carrying the key from an older command is taken, the key ignored)
- Test: `tests/bin-lib/engine/admit.test.js:302-320`, `tests/bin-lib/engine/run-item.test.js:942-966`, `tests/bin-lib/engine/paths.test.js`, `tests/bin-lib/engine/lock.test.js:478-488`, `tests/bin-lib/engine/engine-world.js:199`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `admit({...})` and `runItem({ ctx })` take no `unchecked`; `paths.readNamed`/`addNamed`/`namedFromRequest` entries have no `unchecked` key; `paths.takeNext(dir)` → `{ repo, number } | null`; `lock.takeRequests` passes requests through without validating or using `unchecked`. `engine.js` still passes `unchecked` until Task 3 — an extra ignored `ctx` key is harmless.

- [ ] **Step 1: Write the failing tests.**
  - `admit.test.js`: rename the allowance test to `'allowance: no-allowance for a missing, stale or other-account file; tokens when short of the reserve; nothing overrides a missing file'`; replace every `run(w, { unchecked: true })` assertion with `run(w)`, and keep `assert.strictEqual(run(w, { unchecked: true }).waiting, 'no-allowance')` once for the missing file (a stray key overrides nothing).
  - `run-item.test.js`: rename to `'the allowance file is read by its own readAt: nine minutes old goes on, eleven waits with reason no-allowance; a missing file waits too'`; replace the `w3` unchecked case with `assert.deepStrictEqual([(await go(w3, { ctx: { unchecked: true } })).end, ...], ['waiting', ...])` — a missing file waits even when a stray `unchecked` is in ctx, with reason `no-allowance`; drop the `w4`/`w5` unchecked variants (keep `w4`'s tokens wait and `w5`'s other-account wait without the key).
  - `paths.test.js`: expected entries lose `unchecked` (`{ repo: 'a/b', number: 1 }` from `takeNext`, `{ repo, number, taken }` from `readNamed`); add `test('a named-items.json entry with unchecked from an older engine is read without it', ...)`: write `[{ repo: 'a/b', number: 1, unchecked: true, taken: false }]`, assert `readNamed` deep-equals `[{ repo: 'a/b', number: 1, taken: false }]` and after `addNamed(dir, [{ repo: 'a/b', number: 2 }])` the file holds no `unchecked` key.
  - `lock.test.js`: drop `{ repo: 'a/b', numbers: [1], unchecked: 'yes' }` from `bads` and the `unchecked: false` keys from the requests the file writes; add `test('a request carrying unchecked from an older engine once is taken as a plain request', ...)`: write `{ repo: 'a/b', numbers: [3], unchecked: true }`, `takeRequests` saves it (numbers `[3]`), `got.bad` is empty.
  - `engine-world.js:199`: drop `unchecked: false` from the default ctx.

- [ ] **Step 2: Run them**: `node --test tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/paths.test.js tests/bin-lib/engine/lock.test.js` — Expected: FAIL on the missing-file override cases, the `paths` shapes and the legacy-entry test.

- [ ] **Step 3: Implement** the deletions listed in Files. In `admit.js` the allowance block becomes `if (!allowance.ok) return wait('no-allowance', waitingText(allowance, who));`; in `item-state.js` `else wait = ['no-allowance', waitingText(a, s.who)];`. Drop `noFile` from those two modules' imports. `addNamed` writes only `{ repo, number, taken, host? }` whatever keys the caller passes, so `engine.js`'s `unchecked` (until Task 3) never reaches the file. Update `paths.js`'s and `lock.js`'s header comments to the new entry/request shapes and add one clause to the `lock.js` request comment: an `unchecked` key written by an older `engine once` is ignored.

- [ ] **Step 4: Run them** (same command) — Expected: PASS. Then `node --test tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/once.test.js` — Expected: the `--unchecked` tests in those two files FAIL (they are Task 3's to rewrite); every other test passes. Record which ones failed in the task report.

- [ ] **Step 5: Commit** the five modules and four test files: `Drop unchecked from the step machine, the named list and requests — #6392`.

### Task 3: `engine once` has no `--unchecked`, and a hand run with no file waits

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/engine.js` — header comment (lines 6, 10-13, 27-33), `USAGE` (line 61), `parseArgs` (lines 69-79), `once` (lines 154-155 the `--unchecked was not taken` clause and `unchecked` in the request, 166-176 the `refused`/`covered` plumbing), `coveredNow` (lines 182-189, deleted), `engineMain` (lines 205-217 the refusal; the `unchecked`/`covered`/`refused` parameters), `workLoop` (`covered`, `refused` parameters; `nextItem`'s `unchecked`; `ctx.unchecked`), the `allowance` import (line 51).
- Modify: `plugin/bin/lib/engine/allowance.js` (remove `noFile` and `NO_FILE`; it has no caller left)
- Test: `tests/bin-lib/engine/once.test.js` (header AC list lines 16-17, tests at 233-251, request shape at 316)
- Test: `tests/bin-lib/engine/engine-cli.test.js` (tests at 20-56, 58-71, 74-86, 203, 405-460, 570-592, 693-702, 704-735; every `unchecked: false` in a written request or list)
- Test: `tests/bin-lib/engine/allowance.test.js` (the waiting-behaviour tests, and drop the `noFile` test)

**Interfaces:**
- Consumes: Task 1's waiting text; Task 2's `admit`/`runItem`/`paths`/`lock` without `unchecked`.
- Produces: `USAGE === 'usage: engine once [#N ...]'`; `engine once ... --unchecked` → stdout `usage: engine once [#N ...] (unknown argument: --unchecked)\n`, exit 2 (the existing `parseArgs` error path); `engineMain({ deps, out, dir, slug, host, numbers, boot, said })` → `{ code, goOn }`; `workLoop({ deps, out, dir, slug, host, boot, machineId, account, signal })`.

- [ ] **Step 1: Write the failing tests.**
  - `once.test.js`: header list replaces AC7.1/AC7.2 with `AC1.1  --unchecked is an unknown flag` and `AC7.1  no allowance file: the hand run waits and says why`. `test('AC1.1: engine once #N --unchecked is refused as an unknown flag with the usage line', ...)`: `engine.run(['once', '#7', '--unchecked'], deps)` returns 2, `text(out) === 'usage: engine once [#N ...] (unknown argument: --unchecked)\n'`, no `lock`, `named-items.json`, `requests`, `events.jsonl` in `w.dir`, `w.blobs.size === 0`; the same for `['once', '--unchecked']` while an engine runs (7777 holds the lock): exit 2, no `requests` folder. `test('AC7.1: a hand run with no allowance file waits, says why once, and starts no worker', ...)`: world `{ allowance: false }`, `sleep` calls `state.handler('SIGINT')`; exit 130; output is `no engine is running on this machine: this terminal is the engine until it exits\n` then one line starting `#7  waiting (no-allowance): starting no worker: there is no allowance file at ` and ending `; the engine cannot see how much room account primary has\n` (read the exact `s.say` prefix from `run-item.js` and pin it); no line starts with `refused`; `w.launches.length === 0`, `w.blobs.size === 0`; the AC9.1 request shape becomes `{ repo: SLUG, numbers: [7] }`.
  - `allowance.test.js` (the waiting behaviour, through `engine.run` with `require('./engine-world')`'s `world`/`cliDeps`):
    - `'AC2.1: with no allowance file a hand run waits and prints why once, however many minutes it waits'`: no file; `sleep` counts calls and after the 5th calls `state.handler('SIGINT')`; exactly one output line contains `waiting (no-allowance)`; it names `path.join(w.dir, 'allowance.json')` and `account primary`; one `waiting` event with `reason: 'no-allowance'`, `repo: null`, `item: null`.
    - `'AC2.2: waiting on the allowance file starts no worker, claims nothing and stays up until stopped'`: same setup; exit 130; `w.launches.length === 0`; `w.blobs.size === 0`; no `items` folder (nothing admitted, no checkpoint); `state.slept` holds only `60000` values (the loop's minute); the lock is released. Repeat with an unreadable file (`'{ no'`), a reserve-less file and a file 30 minutes old: each waits the same way.
    - `'AC3.1: a fresh file with room above the reserve appearing during the wait starts the item by itself'`: no file; `w.queue.push(edit())`; `sleep` writes `w.allowance()` on its first call; exit 0; `w.launches.length === 1`; `w.cp().tested === true`; the `waiting` event is followed by the machine's wait-ended event the step machine writes (read the kind from `events.js`/`item-state.js` `endWaits`, and pin it).
    - `'AC4.1: a long wait never pauses the engine and counts no fault'`: no file; `sleep` writes nothing for 200 calls then `state.handler('SIGINT')`; exit 130; no event of kind `paused` or `faulted`; no checkpoint, so no `restarts` or `silences`; one `waiting` event in all. Then a valid file with `weeklyLeft: 1` (no room) for 200 minutes: same, with reason `tokens`.
    - `'a named-items.json entry with unchecked from an older engine waits for the file like any other'`: no file; write `named-items.json` `[{ repo: SLUG, number: 7, unchecked: true, taken: false }]`; `engine.run(['once'], ...)` with `sleep` → SIGINT: exit 130, `w.launches.length === 0`.
    - Delete `test('noFile is true for missing, unreadable and no-reserve only', ...)`.
  - `engine-cli.test.js`: replace `AC7.1`/`AC7.2` (20-56) with one test `'a hand run with no usable allowance file waits instead of refusing: missing, unreadable, reserve-less or stale'` (each case exit 130 via `sleep` → SIGINT, no `refused` line, no launch, named list saved with `taken: false` — the item keeps its place); AC9.1 (58-71) runs `['once', '#7']` and expects the request `{ repo: SLUG, numbers: [7] }`; the `--unchecked with no item` test (74-86) becomes the AC1.1 case above (exit 2, no request) or is deleted if `once.test.js` already pins it; delete the tests at 405-460 and 570-592 (the override they test is gone; the legacy-entry case lives in `allowance.test.js`); the refusal-race block at 693-702 becomes: no allowance file, the lock frees while the command looks → it becomes the engine and waits (exit 130 via `sleep` → SIGINT), the request folder is empty; the test at 704-735 is deleted (no refusal exists to race with); drop `unchecked: false` from every written request and list.

- [ ] **Step 2: Run them**: `node --test tests/bin-lib/engine/once.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/allowance.test.js` — Expected: FAIL (the flag is still accepted; the refusal still prints).

- [ ] **Step 3: Implement** the `engine.js` deletions listed in Files. `parseArgs` returns `{ numbers }` and has no `--unchecked` branch, so the flag falls to the existing `unknown argument` error. In `once`: the running-engine one-liner loses its `--unchecked` clause; the request is `{ repo: slug, numbers, ...(host === HUB ? {} : { host }) }`; the loop keeps `said = true` after each turn and drops `refused`, `covered` and `coveredNow`. In `engineMain`: delete the whole `if (numbers.length && !unchecked)` refusal block; `paths.addNamed` entries are `{ repo: slug, number, host }`. In `workLoop`: `settled` starts as `new Set()`; `takeIn`'s delete loop runs over `[settled, waiting, queued]`; `nextItem` returns no `unchecked`; `runItem`'s ctx has no `unchecked`. Rewrite the header comment's allowance-gate bullet: with no fresh allowance file (missing, unreadable, with no reserve, older than ten minutes, or naming another account) a named item waits like any other (`no-allowance`), the process stays up and reads the file again once a minute, and the item goes on by itself (storyboard 12). Remove `noFile`/`NO_FILE` from `allowance.js` and its exports; fix the `allowance` import in `engine.js` to `{ readAllowance }` only if `readAllowance` is still used there, else drop the import.

- [ ] **Step 4: Run them** (same command) — Expected: PASS. Then the whole engine folder: `node --test tests/bin-lib/engine/` — Expected: PASS, 0 failures (quote the summary lines).

- [ ] **Step 5: Commit** `engine.js`, `allowance.js` and the three test files: `Remove --unchecked from engine once; a hand run with no allowance file waits — #6392`.

### Task 4: No document names `--unchecked` as a working flag

**Role:** integration

**Files:**
- Modify: `docs/plugin-structure.md` (lines 22, 332)
- Modify: `docs/journeys/run-one-named-item-with-engine-once-6384.md` (lines 18, 25, 29)
- Modify: `docs/engine-files.md:20-21`

**Interfaces:**
- Consumes: Task 3's behavior (the words the docs now state).

- [ ] **Step 1: Run the sweep grep** (the retirement sweep's file list comes from its output, not from the list above):
  `git grep -n -F -e '--unchecked' -e 'refused: no allowance file' -- plugin docs tests ':!docs/superpowers'` (the AC5.1 sweep), plus, for the docs' shape rows only, `git grep -n -F -e '{repo, numbers, unchecked}' -e 'unchecked, taken' -- docs ':!docs/superpowers'`. The legacy-key test fixtures Tasks 2 and 3 keep (`unchecked: true` in admit, run-item, paths, lock and allowance tests) are not hits of either grep and are not edited.
  Control, run on the base before any change (per the absence-grep control check): `git grep -n -F -e '--unchecked' 484b9165b7 -- plugin docs tests ':!docs/superpowers'` matched 42 lines on the base, among them `docs/plugin-structure.md:22`, `plugin/bin/engine.js:61` and `tests/bin-lib/engine/once.test.js:248`, so the search can match its target.

- [ ] **Step 2: Edit every hit outside Task 3's refusal test.** `plugin-structure.md:22` → `` `engine once [#N ...]` ``; `:332` → the command line without `[--unchecked]`, and its sentence "With items named and no usable allowance file it refuses unless `--unchecked`; a valid file without room still waits." becomes "With no fresh allowance file a named item waits, like any other, and goes on by itself when a fresh file with room appears." The journey file: the entry point is `node plugin/bin/engine.js once #N`; the action bullet says that with no allowance file the run prints that it waits, naming the file and the account, and stays up until a fresh file appears or Ctrl-C (exit 130); the `--unchecked` sub-bullet is deleted. `engine-files.md:20-21`: requests are `{repo, numbers}`, named-items entries `{repo, number, taken}`; add "an `unchecked` key written by an older `engine once` is ignored".

- [ ] **Step 3: Verify AC5.1.** Re-run Step 1's grep: Expected only the AC1.1 refusal test in `tests/bin-lib/engine/once.test.js` (and any `engine-cli.test.js` refusal case kept) naming `--unchecked`, and nothing else. Save the output: `mkdir -p "$PIPELINE_RUN_DIR/evidence"` then the grep redirected to `"$PIPELINE_RUN_DIR/evidence/ac5-unchecked-grep.txt"` (absolute run-dir path), and log one `AC evidence` entry via `log-decision.js --text-file` naming AC5.1, the command shape, the base match count (42) and the after count.

- [ ] **Step 4: Commit** the three docs: `Stop naming --unchecked in the engine docs — #6392`.
