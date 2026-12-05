# Engine workers on the primary account with CLAUDE_CONFIG_DIR unset — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The engine accepts cc-router's `{"account":"<name>","configDir":null}` answer as the primary account and launches that step's worker with `CLAUDE_CONFIG_DIR` removed from its env.

**Architecture:** `parsePick` (`plugin/bin/lib/engine/account-pick.js`) maps a null or absent `configDir` to `{ account, configDir: null }`. A new exported helper `launchEnvFor(env, pick)` in the same file is the one place a launch env is built from a pick; `run-item.js` `startWorker` and `old-check.js` call it instead of spreading `CLAUDE_CONFIG_DIR: pick.configDir` inline. The worker's own env is already built fresh from an allowlist (`sandbox.js` `workerEnv` → `pick()`), so a key absent from the launch env never reaches the worker.

**Tech Stack:** Node 18+ CommonJS, `node --test`, `node:assert`.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T163327-spec-6672/work/6672-spec.md`

Scope keywords: pick.configDir, picked.configDir, parsePick

Waived tests/bin-lib/engine/old-check.test.js: the old merge check's pick tests live in tests/bin-lib/engine/account-pick-engine.test.js (Task 2); old-check.test.js is only re-run as a regression check

## Global Constraints

- A null `configDir` means `CLAUDE_CONFIG_DIR` is **deleted** from the worker's launch env — never set to `null`, `undefined` or the string `null`.
- A `configDir` present but neither null nor an absolute string stays the fault `cc-router engine account printed no absolute configDir`; fault texts never quote the line.
- `launchEnvFor` never mutates the env it is given (callers pass `process.env`).
- Events, the tally, the checkpoint and the lock carry the account name only; no `configDir` field and no path for the primary.
- Public repository: tests and docs use placeholder account names (`primary-account`, `a1`) and no machine paths; `docs/engine-setup.md` names no account (`tests/bin-lib/engine/engine-setup-doc.test.js`).

## Review Focus

1. `launchEnvFor` called with `process.env` itself — must return a copy and leave `process.env.CLAUDE_CONFIG_DIR` untouched (test in Task 1).
2. Engine env with no `CLAUDE_CONFIG_DIR` at all plus a null pick — result has no such key and nothing throws (test in Task 1).
3. `configDir: ""` or `configDir: false` / a number — still the absolute-configDir fault, not the primary (test in Task 1).
4. `{"account":"","configDir":null}` — still `printed no account`, not a primary pick (test in Task 1).
5. A null pick's `started` event and `events.jsonl` carry no `configDir` key (test in Task 2, AC4).

---

### Task 1: Accept the primary answer and build launch envs from a pick

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/account-pick.js` (header contract comment lines 2-6, `parsePick` exit-0 branch ~lines 38-42, `askPicker` comment, `module.exports`)
- Test: `tests/bin-lib/engine/account-pick.test.js`

**Interfaces:**
- Produces: `parsePick(...)` → `{ account: string, configDir: string | null } | { none } | { fault }`; `launchEnvFor(env: object | undefined, pick: { account: string, configDir: string | null }) -> object` (a new object; `CLAUDE_CONFIG_DIR` set to `pick.configDir` when it is a string, key absent when it is null), exported from `account-pick.js`.

- [ ] **Step 1: Write the failing tests (AC1.1, AC1.2, AC1.3)** in `tests/bin-lib/engine/account-pick.test.js`:
  - `test('AC1: parsePick reads a null or absent configDir as the primary account', ...)`: `parsePick({ code: 0, stdout: '{"account":"primary-account","configDir":null}' })` deepEquals `{ account: 'primary-account', configDir: null }`; `parsePick({ code: 0, stdout: '{"account":"x"}' })` deepEquals `{ account: 'x', configDir: null }`.
  - `test('AC1: a configDir that is present but not null or absolute is still a fault', ...)`: for each of `"rel/dir"`, `""`, `false`, `7`, `{}`, `parsePick({ code: 0, stdout: JSON.stringify({ account: 'x', configDir: v }) })` deepEquals `{ fault: 'cc-router engine account printed no absolute configDir' }`; and `{"account":"","configDir":null}` gives `{ fault: 'cc-router engine account printed no account' }`.
  - Change the existing assertion in `'parsePick fault texts'` for `'{"account":"a"}'` (it now returns `{ account: 'a', configDir: null }`) — move it into the AC1 test above rather than leaving a contradicting line.
  - `test('launchEnvFor sets CLAUDE_CONFIG_DIR for a folder pick and removes it for the primary, never touching its input', ...)`: with `env = { PATH: '/bin', CLAUDE_CONFIG_DIR: '/some/secondary' }` and a frozen copy for comparison: `launchEnvFor(env, { account: 'a1', configDir: ABS })` deepEquals `{ PATH: '/bin', CLAUDE_CONFIG_DIR: ABS }`; `launchEnvFor(env, { account: 'p', configDir: null })` deepEquals `{ PATH: '/bin' }` and `Object.hasOwn(result, 'CLAUDE_CONFIG_DIR') === false`; `env` still deepEquals its original; `launchEnvFor({ PATH: '/bin' }, { account: 'p', configDir: null })` deepEquals `{ PATH: '/bin' }`; `launchEnvFor(undefined, { account: 'p', configDir: null })` deepEquals `{}`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/account-pick.test.js`
Expected: FAIL after Step 1 — the AC1 primary cases return the absolute-configDir fault, and `launchEnvFor` is not a function.

- [ ] **Step 3: Implement in `plugin/bin/lib/engine/account-pick.js`**
  - In `parsePick`'s exit-0 branch, before the absolute-path check: when `!Object.hasOwn(obj, 'configDir') || obj.configDir === null`, return `{ account: obj.account, configDir: null }`.
  - Add `launchEnvFor(env, pick)`: shallow copy of `env || {}`; set `CLAUDE_CONFIG_DIR` when `pick.configDir` is a string, else `delete` it from the copy.
  - Header contract comment: exit 0 prints `{"account":"<name>","configDir":"<absolute path>"}`, or `configDir` null (or absent) for the primary account, whose worker runs with `CLAUDE_CONFIG_DIR` unset (terminal-config#563). `askPicker` comment: `{ account, configDir }` where `configDir` may be null.
  - Export `launchEnvFor`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/account-pick.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/account-pick.js tests/bin-lib/engine/account-pick.test.js
git commit -m "Accept cc-router's null configDir as the primary account — parsePick and launchEnvFor"
```

### Task 2: Launch Build, Review and the old merge check through launchEnvFor; document the contract

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js:285` (`startWorker`'s `launchEnv`), and the comment above `startWorker` (~line 278-279) to say a null `configDir` runs the worker with `CLAUDE_CONFIG_DIR` unset
- Modify: `plugin/bin/lib/engine/old-check.js:219`
- Modify: `plugin/bin/lib/engine/item-state.js` (`pickGate` comment, ~line 187: `configDir` is null for the primary account)
- Modify: `docs/engine-setup.md` ("The account each worker runs under", line ~222)
- Test: `tests/bin-lib/engine/account-pick-run.test.js`
- Test: `tests/bin-lib/engine/account-pick-engine.test.js`

**Interfaces:**
- Consumes: `launchEnvFor(env, pick)` from `plugin/bin/lib/engine/account-pick.js` (Task 1).

- [ ] **Step 1: Write the failing tests (AC2.1, AC2.2, AC3.1, AC4.1)**

  Proof(auth): the AC2.1 and AC3.1 tests launch from a null pick while the engine env carries a secondary account's CLAUDE_CONFIG_DIR and assert the launch env has no such key, so the worker reads the primary's live keychain login and never inherits the engine's account.

  - In `account-pick-run.test.js`: `test('AC2, AC4: a primary pick launches with no CLAUDE_CONFIG_DIR even when the engine runs under another account, and names the account', ...)`: `fakePicker([{ account: 'primary-account', configDir: null }, { account: 'primary-account', configDir: null }])`, `w.queue.push(edit())`, `go(w, { deps: { picker, env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: '/some/secondary' } } })`; assert `r.end === 'reviewed'`; `Object.hasOwn(w.launches[0].opts.env, 'CLAUDE_CONFIG_DIR') === false` and the same for `w.reviewLaunches[0].opts.env`; `w.launches[0].opts.env.PATH === process.env.PATH`; `w.launches[0].opts.account === 'primary-account'`; every `started` event of `stepEvents(w, 'build', 'implement')` has `account === 'primary-account'` and `!Object.hasOwn(e, 'configDir')`; `readText(path.join(w.dir, 'events.jsonl'))` does not include `configDir` nor `/some/secondary`.
  - In the same file, AC4.1 worker record: `test('AC4: a primary pick's worker record names the account and holds no configDir', ...)` using the interrupted-worker pattern of the existing `a restart in Build` test (`w.queue.push({ ...edit('partial'), hang: true, onHang: () => resolve(), card: null })`, `go(w, { deps: { picker: fakePicker([{ account: 'primary-account', configDir: null }]), env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: '/some/secondary' } } })` never awaited): assert `w.cp().worker.account === 'primary-account'`, `!Object.hasOwn(w.cp().worker, 'configDir')`, and `!JSON.stringify(w.cp()).includes('/some/secondary')`.
  - In the same file: `test('AC2: a folder pick still launches with exactly that CLAUDE_CONFIG_DIR over the engine\'s own', ...)`: picker answers `account(w, 'a1')` twice, deps env carries `CLAUDE_CONFIG_DIR: '/some/secondary'`; assert both launches' `opts.env.CLAUDE_CONFIG_DIR === cfg(w, 'a1')`.
  - In `account-pick-engine.test.js`, beside `'old check: with a picker it launches on the picked account and folder...'`: `test('AC3: old check: a primary pick launches with no CLAUDE_CONFIG_DIR over the engine\'s own; a folder pick sets it', ...)`: `due(dir, { launch: l.launch, picker: fakePicker([{ account: 'primary-account', configDir: null }]), env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: '/some/secondary' } })` → `r.ran === true`, `l.launches[0].account === 'primary-account'`, `Object.hasOwn(l.launches[0].env, 'CLAUDE_CONFIG_DIR') === false`; then a fresh `dueDir()` with `{ account: 'a3', configDir: path.join(dir, 'cfg-a3') }` and the same secondary env → `l.launches[0].env.CLAUDE_CONFIG_DIR === path.join(dir, 'cfg-a3')`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/account-pick-run.test.js tests/bin-lib/engine/account-pick-engine.test.js`
Expected: FAIL after Step 1 — the primary launches carry `CLAUDE_CONFIG_DIR: null`.

- [ ] **Step 3: Implement**
  - `run-item.js`: `const launchEnv = pick ? launchEnvFor(s.deps.env || process.env, pick) : s.deps.env;` (import `launchEnvFor` from `./account-pick`).
  - `old-check.js`: `...(picked ? { env: launchEnvFor(env, picked) } : {}),` (import from `./account-pick`).
  - Comments in `run-item.js` (`startWorker` doc) and `item-state.js` (`pickGate` doc) as listed under Files.
  - `docs/engine-setup.md`: in "The account each worker runs under", after "starts the worker with `CLAUDE_CONFIG_DIR` set to the folder it prints", add: when cc-router answers with no folder (`configDir` null — the primary account, whose folder is the default `~/.claude`), the worker starts with `CLAUDE_CONFIG_DIR` unset, even when the engine itself runs with it set; on macOS a set value selects a different keychain login than the unset default. Name no account.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/account-pick-run.test.js tests/bin-lib/engine/account-pick-engine.test.js tests/bin-lib/engine/account-pick.test.js tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/old-check.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js plugin/bin/lib/engine/old-check.js plugin/bin/lib/engine/item-state.js docs/engine-setup.md tests/bin-lib/engine/account-pick-run.test.js tests/bin-lib/engine/account-pick-engine.test.js
git commit -m "Launch primary-account workers with CLAUDE_CONFIG_DIR unset — Build, Review and the old merge check"
```

### Task 3: Final verification (folded)

- [ ] **Step 1: Run the verification (AC5.1)** — `npm test` (impact-selected); 0 failures.
