# New door reasons behind the setting line — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Scope keywords: no-write-path, keyFileSizes, fileSizeAtMain, removeBranch, SET_ASIDE_REPLY

(Each keyword was checked with `grep -rliF` over `plugin/`, `tests/` and `docs/` on 2026-12-13: none occurs in any file but this plan, so every file they will find is one this plan creates or changes. The searches also covered `tools/`, `perf/` and `scripts/`. `scored-file` was left out because it matches the "scored-files table" comment in `tools/engine-replay-score/stamp.js`, which this plan does not change: the scoring tool writes the stamp, and this part only reads the stamp through `readStamps`. Broader words such as `set-aside`, `engine-takes-wider`, `MARKS` and `pathReason` were left out too: they already occur in hundreds of unrelated docs, or in `plugin/bin/lib/wrap-up/packet-links.js`, which this plan does not touch.)

**Goal:** Where `engine-takes-wider: on`, the door reads an issue's marks in the storyboard's one order (`MARKS`), gives a `size:medium` item to the engine on route `medium` once the caller's release's medium stamp met its bar, leaves to the session lane the items whose key files name a path no worker may write or a scored file, or that are too large to plan, and takes an admin's `set-aside` on a held item as a stop that keeps `ready`.

**Architecture:** `door.js` replaces its `early`/`late` split with an exported `MARKS` list walked in order; `verdict(facts, release)` stays pure. A new `release.js` reads the caller's release once (the process data, `scored.json` through `readStamps`, `bar.json` through `readBar`, the sandbox's `PROTECTED_NAMES`), and every door caller hands that release on. Key-file sizes come from a new size-only contents read on both GitHub clients. The `set-aside` stop reuses `answers.stopItem` and `end.endWithoutMerge` with an `ending.setAside` flag and a new `give-back.js` `removeBranch`.

**Tech Stack:** Node 18+ (CI runs Node 20), CommonJS, `node --test`, the engine's GitHub clients (`claim.js` `createGithub`/`routeGithub`, `dispatch/door-github.js`).

**Spec:** `.claude-tweaks/pipelines/2026-12-13T170928-spec-7015/work/7015-spec.md` (record #7015). Storyboard: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md` (walk 1, walk 3a, "The marks on an issue").

## Resolved gaps

1. **`give-back.js` does not exist on main.** This part creates `plugin/bin/lib/engine/give-back.js` with `removeBranch(s, cp)` only (Task 11). `pulls.deleteBranch(github, slug, branch)` already exists (`pulls.js:228`, call name `delete a branch`) and already counts a 404, or a 422 "Reference does not exist", as deleted, so `pulls.js` is not changed. Whichever of this part and "Give-back act" merges second keeps `removeBranch` and adds or keeps `giveBack` beside it.
2. **The release argument.** New module `plugin/bin/lib/engine/release.js`: `loadRelease({ process, engineDir } = {}) -> { process, stamps, bar, protectedNames }`. It reads `scored.json` and `bar.json` from `engineDir`, which defaults to `path.join(__dirname, '..', '..', '..', 'engine')`: the module's own release, never main. A missing or unreadable `scored.json` gives `stamps: { ok: false, error }`: no medium item, never a throw. An unreadable or invalid `bar.json` gives `bar: null`, and `routeVerdict` then gives `verdict: null`, not `met`. It is its own module, not part of `door.js`, because `door.js` must keep loading neither `node:child_process` nor `admit.js` (`door.test.js` AC9.1) and `release.js` requires `sandbox.js`. Each caller builds the release once per call or pass and hands it to `gatherDoor` (a new `release` parameter) and to `verdict`: admit and `engine-small.js` in Task 5; `status.js` (both sites), `check.js` and `loop.js` `engineParts` in Task 6. Each caller takes an optional injected `release` as its test seam (for the loop, `doorWho().release`). `verdict` reads only its two arguments. An absent or not-ok `release.stamps` means no stamp, so no medium item, as the spec says for a missing file. With the line on, reaching a path mark without a `release.protectedNames` array is a `TypeError`: it fails loud, and `loadRelease` always fills the list.
3. **Key-file sizes.** `fileAtMain` cannot be used: it returns the decoded text and throws "GitHub did not return its content (too large?)" for a file over 1 MB. Probed 2026-12-13 on public repositories: for a 1–100 MB file, the contents API's default JSON answer (`plotly/plotly.js` `dist/plotly.js`) is `{ type: 'file', size: 10007358, encoding: 'none', content: '' }`, and GitHub refuses a push of any file over 100 MB.
   - New `claim.readSizeAtMain(read, defaultBranch, slug, filePath) -> { size: integer | null } | null`. It uses the same call, path checks and call name (`read a file on a branch`) as `readFileAtMain`.
   - `size: null` means GitHub answered a file with no integer `size`. That is the "over the contents API limit" case, and it counts as too large.
   - Both clients gain `fileSizeAtMain(slug, filePath)`: `createGithub`, `routeGithub` and `door-github.js` `createDoorGithub`. Both file caches (`door.cachedFiles`, `door-github.withFileCache`) cache it too.
   - In the door, a file not on main counts 0 and is no hit. So does a path of the wrong form or a directory (a GithubError with neither status nor failure): the item's own list is never the repository's setup. Any other failed read throws, as today.
4. **The plan visit's fixed part.** `fit.briefs.plan` (900) is in **tokens**: `shapes.checkFit` adds `briefs[step.brief]` beside `fixedLoad` with no `tokensFor`, and converts only material from characters. `sizeVisit` takes characters per part, so the brief part is `{ kind: 'brief', chars: proc.fit.briefs[planStep.brief] * proc.fit.charsPerToken }`, which rounds back to exactly 900 tokens, with `planStep = routeSteps(proc, 'medium').get('plan.write')`. The conventions part is `{ kind: 'convention', chars: facts.conventionChars }`. Step names checked against `plugin/engine/process.json`: `plan.write` (worker, context 120000, no `routes` tag) and `build.task` (worker, context 120000, `routes: ['medium']`) are both steps of the medium route, and `limits.medium.sendShare` is 0.5. No step name changes. Following the spec's definition of F, `fit.fixedLoad` is not counted (see Open risks in the report).
5. **`MARKS`.** `door.js` already carries the #7026 wider branch: `part-not-merged`, `part-of-an-order` for a parent only, and not-small read last.
   - Task 4 replaces `early`/`late` with an exported `MARKS` list. Each entry is `{ name, line?: 'on' | 'off', card: boolean, read(facts, release, ctx) }`.
   - `verdict` walks the list in order and skips an entry whose `line` does not match `facts.setting.wider`. With the line absent and no mark matched, the verdict is `{ verdict: 'engine', route: 'small' }`.
   - `gatherDoor` stops before the card when a `card: false` mark decides.
   - With the line absent Task 4 changes no verdict. With the line on it reads mark 8's path checks before the length checks (Plan review decision 3). It adds the MARKS-built test the spec's Gotchas describe, and the mark 8 order test. Tasks 7 and 9 add their entries and their rows to that test.
6. **`candidatesOf`.** Where the line is on:
   - Unheld `size:low` and `size:medium` single issues are handed to the door together with the parts (`engineParts`, one setting read), and asked only when the door gives them to the engine (the spec's Deliverable; Plan review decisions).
   - A `size:low` or `size:medium` single this engine holds is asked without a door read, so a counted `set-aside` on it still lands in `facts.setAside` with `taken`.
   - `size:high` and unsized issues are never asked.

   Where the line is absent the list is today's. `larger` is left unchanged.
7. **The `set-aside` stop.**
   - `handAction(s, cp)` gets a third check, after the hand merge, the hand close of the pull request and the hand close of the issue. It runs only for an item admitted with the line on (`checkpoint.readAdmit(s.itemDir).wider === true`; admit has written `wider` since #7026).
   - The check reads `issueLabelState({ github, slug, number, label: LABELS.SET_ASIDE, permissions: s.permissions })`. A state that cannot be read throws `unreadableError`, as `gatherDoor` does.
   - A non-admin's change goes through `noticeNotCounted(s.say, ...)`, which says it once per process, and changes nothing.
   - A counted put-on calls `stopItem(s, where, {}, draftUseOf(cp, 'stop', ''), { setAside: true })`. `stopItem` writes `ending: { reason: 'stop', commented: false, eventDue: true, setAside: true }` with the `decided` event (decision `stop`).
   - `endWithoutMerge` reads `cp.ending.setAside` from the checkpoint, so a rerun after a kill knows it, and keeps end.js's order. First the `stopped` move (question and hold cleared), then the pull request closed, then the closing comment, which is the reply text, under `ending.commented`. `ready` is **not** removed. Then (new) `removeBranch`, the claim released, the waits ended and the folder removed.
   - `handAction` posts no `REPLY` comment for this case: the end's closing comment is the one reply.

## Plan review decisions

The plan review (Common Step 1.6) raised three questions it could not settle. The orchestrating session of the order (thn-inc/claude-tweaks#6997, hub item 1495) answered them, and the answers are final:

1. **Length reasons stay small-only (Reading A).** With the line on, `body-too-long` and `conventions-too-long` apply only to an item on the small route (`size:low`), with the small route's limits. A `size:medium` item is limited only by "too large to plan" (`large`, the `too-large` mark). Not taken: Reading B, which gave medium items the length reasons with `plan.write`'s material limits.
2. **The line recorded at admission decides whether an admin's `set-aside` stops a held item (Reading A).** This is the plan as written: Task 12's check runs only when `checkpoint.readAdmit(s.itemDir).wider === true`, and Task 10's hold lines follow the same rule. Not taken: Reading B, the line at main on the held item's turn.
3. **Mark 8 is read in the spec's listed order behind the line (Reading B).** With the line on: screen path, no-write path, scored file (`paths`, through `pathReason`), then too long (`too-long`: the body, then the conventions), then too large to plan (`too-large`). An explicit order test pins it (Tasks 4 and 9). With the line absent, today's order is kept: `body-too-long`, `paths`, `conventions-too-long`. Not taken: Reading A, today's order with the line on as well.

The same review raised one more plan-against-spec row, settled here without a question. The spec's Deliverable says that behind the line `candidatesOf` "asks about every open, `ready`, single issue labelled `size:low` or `size:medium` and hands each to the door". The plan had kept `size:low` singles on today's grant-state path. Task 8 now hands them to the door too, so a `size:low` item the door leaves to the session lane is not listed and refused at admit on every pass.

## Global Constraints

- Never edit a scored file: `plugin/engine/process.json`, `plugin/engine/briefs/*`, `docs/workers/*`, `plugin/engine/scored.json`; leave `plugin/engine/bar.json` as it is too. Test fixtures build their own process (`structuredClone(loadProcess())`), stamp and bar objects, or write them into a temporary `engineDir`.
- Every engine file here is guarded (`plugin/bin/lib/engine/**`): the pull request stops at Merge for the maintainer.
- Where the line is absent, every door verdict, every candidate list and every hold question is byte-identical to today's.
- `REFUSED_REASONS` and `REASONS` are add-only (expand-contract).
- `verdict(facts, release)` reads only its two arguments: no file, clock, environment or network.
- Requiring `door.js` loads neither `node:child_process` nor `admit.js`. `door.js` may require the pure `./stamps` and `./visit-size`; it must not require `./release` or `./sandbox`.
- Sizes are tokens, `Math.ceil(chars / fit.charsPerToken)` per part, through `sizeVisit` only. No constant in `door.js` holds a size. Key-file sizes come from the contents API `size`, never from a file's text.
- A pinned listing changes in the same task as its source: `REFUSED_REASONS` and "Refused reasons" in `docs/engine-files.md` (Task 1); `REASON_WORDS` and the status block (Tasks 7 and 9); the hold texts (Task 10).
- Commit messages follow `{Verb} {what} — {detail}` with no conventional-commit prefix; `git add` names each file.
- Copy the spec fixes, verbatim:
  - The reply: ``Carried out: set aside by you. The item keeps `ready`.``
  - The three hold lines, printed without the storyboard's `+` marks:
    ```
    For a session instead: put the label `set-aside` on this issue. The engine takes that as a stop that keeps
    `ready`: it closes this question, removes its branch and releases its claim. The session lane's queue takes
    the item at its next pull, from main. Take the label off and the item is the engine's again, from the start.
    ```
  - The reason words: `no-write-path` → `a path no worker may write`, `scored-file` → `a scored file`, `large` → `large`.

## Review Focus

1. A key file that names a directory, ends in `/` or has a `.` segment counts 0 characters and is no hit. It is never a setup wait for the repository (test in Task 7).
2. A `scored.json` that is missing, does not parse or has an unknown `v`, or a missing `bar.json`, gives no medium item and never throws, on every caller (tests in Tasks 2 and 7).
3. Near-miss protected paths are no hit: `.claudex/a`, `a.git/b` and `docs/.claude` (a parent of `.claude/skills`, not a protected name). `sub/.git/config` and a bare `.vscode` are hits (test in Task 9).
4. If an admin puts `set-aside` on a held item and takes it off again before the item's next turn, the counted state is off and nothing is stopped (test in Task 12).
5. A held item stopped by `set-aside` whose branch was never pushed (`cp.pushed` false, no branch on GitHub): the delete counts as done and the stop completes (test in Task 11).

---

## File map

| File | Change | Tasks |
|---|---|---|
| `plugin/bin/lib/engine/shapes.js` | add `large`, `no-write-path` and `scored-file` to `REFUSED_REASONS` | 1 |
| `docs/engine-files.md` | the "Refused reasons" line and the add-only bullet | 1 |
| `plugin/bin/lib/engine/release.js` (new) | `loadRelease` | 2 |
| `plugin/bin/lib/engine/sandbox.js` | comment on `PROTECTED_NAMES` (one list, two readers) | 2 |
| `plugin/bin/lib/engine/claim.js`, `plugin/bin/lib/dispatch/door-github.js` | `readSizeAtMain`, `fileSizeAtMain` | 3 |
| `plugin/bin/lib/engine/door.js` | `MARKS`; `gatherDoor({ release })`; the medium route and `large`; `pathReason` | 4, 5, 7, 9 |
| `plugin/bin/lib/engine/admit.js`, `plugin/bin/lib/dispatch/engine-small.js` | hand on the release; the `large` refusal's text | 5, 7 |
| `plugin/bin/lib/engine/status.js`, `check.js`, `loop.js` | hand on the release; list medium singles | 6, 8 |
| `plugin/bin/lib/engine/holds.js` | the three hold lines | 10 |
| `plugin/bin/lib/engine/give-back.js` (new), `end.js` | `removeBranch`; the end that keeps `ready` | 11 |
| `plugin/bin/lib/engine/answers.js`, `docs/engine-setup.md` | the hand action; line 58 | 12 |
| `docs/plugin-structure.md` | name `release.js` and `give-back.js` in the engine module list | 2, 11 |

## Dependencies

- Independent: 1, 2, 3, 4, 10, 11.
- Tasks 5 and 6 build on Task 2; Task 6 also uses Task 5's `gatherDoor({ release })`.
- Task 7 builds on Task 4. Its fakes use Task 2's `loadRelease` and the method name from Task 3.
- Task 8 builds on Task 7.
- Task 9 builds on Task 7 and runs only after Tasks 5, 6 and 8 have landed. From Task 9 on, reaching a path mark with the line on needs `release.protectedNames`, which a caller has only once it passes `loadRelease`.
- Task 12 builds on Task 11.
- Longest chains: 4 → 7 → 9 and 4 → 7 → 8.

---

### Task 1: The three new refused reasons

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js:351-354` (`REFUSED_REASONS`)
- Modify: `docs/engine-files.md:132` (the "Refused reasons:" line) and `:434` (the add-only bullet)
- Test: `tests/bin-lib/engine/shapes.test.js`; `tests/bin-lib/engine/engine-files-doc.test.js` (unchanged, must stay green)

**Interfaces:**
- Produces: `REFUSED_REASONS` ending `..., 'failing-base', 'part-not-merged', 'large', 'no-write-path', 'scored-file'`.

- [ ] **Step 1: Write the failing test** in `shapes.test.js`, using the valid `refused` event this file's refused-reason tests already use as `refusedFixture`:

```js
test('#7015: REFUSED_REASONS gains large, no-write-path and scored-file, add-only at the end', () => {
  assert.deepStrictEqual(S.REFUSED_REASONS.slice(-3), ['large', 'no-write-path', 'scored-file']);
  for (const reason of ['large', 'no-write-path', 'scored-file']) assert.ok(S.validateEvent({ ...refusedFixture, reason }).ok, reason);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 (the last three are `'set-aside', 'failing-base', 'part-not-merged'`)

- [ ] **Step 3: Implement.** Append the three reasons to `REFUSED_REASONS` in that order, and append `` `large`, `no-write-path`, `scored-file` `` to the "Refused reasons:" line of `docs/engine-files.md`. Rewrite the bullet at line 434 so these three (#7015, behind the line: a size the door finds too large, a path no worker may write, a scored file) are the newest and `part-not-merged` (#7026) the one before. Keep the rest of the bullet's text about an older report.

- [ ] **Step 4: Run both suites**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/shapes.js docs/engine-files.md tests/bin-lib/engine/shapes.test.js
git commit -m "Add the door's three new refused reasons — large, no-write-path and scored-file, add-only"
```

### Task 2: The caller's release, read once

**Files:**
- Create: `plugin/bin/lib/engine/release.js`
- Modify: `plugin/bin/lib/engine/sandbox.js:143-148` (the comment above `PROTECTED_NAMES` only)
- Modify: `docs/plugin-structure.md` (one clause for `release.js` in the engine module sentence, beside `stamps.js`)
- Test: `tests/bin-lib/engine/release.test.js` (create), `tests/bin-lib/engine/sandbox.test.js`

**Interfaces:**
- Produces: `loadRelease({ process?, engineDir? } = {}) -> { process, stamps, bar, protectedNames }`. It never throws for the two JSON files.
  - `process`: the one given, else `shapes.loadProcess()`.
  - `stamps`: `readStamps(text)` of `{engineDir}/scored.json`, or `{ ok: false, error }` when the file cannot be read.
  - `bar`: `readBar(text).bar` of `{engineDir}/bar.json`, or `null` when the file cannot be read or is not valid.
  - `protectedNames`: `sandbox.PROTECTED_NAMES` itself (the same frozen array).

- [ ] **Step 1: Write the failing tests**

`release.test.js`:
```js
test('loadRelease reads the stamp and the bar beside the module, and the sandbox\'s protected names', () => {
  const r = loadRelease();
  assert.strictEqual(r.stamps.ok, true);
  assert.strictEqual(r.protectedNames, sandbox.PROTECTED_NAMES);
  assert.ok(r.bar && r.bar.medium);
  assert.strictEqual(r.process.process, shapes.loadProcess().process);
});
test('a missing, unparseable or unknown-version stamp file is no stamp, never a throw; a missing bar is null', (t) => {
  // three temporary engineDirs, none with bar.json: (a) no scored.json, (b) scored.json "{", (c) scored.json {"v":3}
  for (const dir of dirs) {
    const r = loadRelease({ process: proc, engineDir: dir });
    assert.strictEqual(r.stamps.ok, false);
    assert.strictEqual(r.bar, null);
    assert.strictEqual(r.process, proc);
  }
});
```
`sandbox.test.js`: a test named `PROTECTED_NAMES is the one list the Seatbelt profile and the door read`. It asserts that the profile this file's existing tests build holds the `anyDepth` deny rule naming every entry of `PROTECTED_NAMES` (read it the way the existing profile assertions do), and that `loadRelease().protectedNames === PROTECTED_NAMES`.

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/bin-lib/engine/release.test.js`
Expected: FAIL (Cannot find module `release`)

- [ ] **Step 3: Implement `loadRelease`** in `release.js`, with `fs.readFileSync` in its own try for each file. The module header says the release is the caller's (the files beside the module, never main) and that the door reads it only through its argument. Above `PROTECTED_NAMES` in `sandbox.js`, add: "One list, two readers: the Seatbelt profile (`anyDepth`) and the door's `no-write-path` reason (release.js, then door.js `pathReason`). A name added here changes door verdicts too." Add `release.js` to `docs/plugin-structure.md`.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/release.test.js tests/bin-lib/engine/sandbox.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/release.js plugin/bin/lib/engine/sandbox.js docs/plugin-structure.md tests/bin-lib/engine/release.test.js tests/bin-lib/engine/sandbox.test.js
git commit -m "Add loadRelease — the caller's stamp, bar and protected names, read once beside the module"
```

### Task 3: A size-only read of a file at main

**Files:**
- Modify: `plugin/bin/lib/engine/claim.js` (beside `readFileAtMain` at :268; `createGithub` :589-628; `routeGithub` :640-654; exports :827)
- Modify: `plugin/bin/lib/dispatch/door-github.js` (`lib()`, `createDoorGithub`, `withFileCache`)
- Test: `tests/bin-lib/engine/claim.test.js`, `tests/bin-lib/dispatch/door-github.test.js`

**Interfaces:**
- Produces: `claim.readSizeAtMain(read, defaultBranch, slug, filePath) -> { size: integer | null } | null`; a client method `fileSizeAtMain(slug, filePath)` on the `createGithub`, `routeGithub` and `createDoorGithub` clients; `withFileCache` caches it per slug and path.

- [ ] **Step 1: Write the failing tests.** In `claim.test.js`, model it on "fileAtMain returns the short blob id ... using the repository's default branch" (:597):
```js
test('fileSizeAtMain reads the contents API size, also for a file whose content GitHub leaves out', () => {
  // {type:'file', size: 10007358, encoding:'none', content:''} -> { size: 10007358 }
  // a 404 -> null; an array (a directory) -> throws /is not a file/; {type:'file'} with no size -> { size: null }
  // a path with an empty, . or .. segment -> throws /is not a path inside the repository/ and makes no call
  // the call is repos/{slug}/contents/{path}?ref={default branch}, named 'read a file on a branch'
});
```
In `door-github.test.js`: `createDoorGithub({ gh }).fileSizeAtMain` returns `{ size }` through the session's `gh`, and `withFileCache` asks `gh` once for two calls with the same slug and path.

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/claim.test.js`
Expected: FAIL after Step 1 (`fileSizeAtMain is not a function`)

- [ ] **Step 3: Implement `readSizeAtMain`** with `readFileAtMain`'s path check, read and `allow404`. `!j || Array.isArray(j) || j.type !== 'file'` throws `GithubError(what, 'is not a file')`; otherwise return `{ size: Number.isInteger(j.size) ? j.size : null }`. Wire `fileSizeAtMain` on each client exactly as `fileAtMain` is wired, and export `readSizeAtMain`.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/claim.test.js tests/bin-lib/dispatch/door-github.test.js tests/bin-lib/engine/call-permissions.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/claim.js plugin/bin/lib/dispatch/door-github.js tests/bin-lib/engine/claim.test.js tests/bin-lib/dispatch/door-github.test.js
git commit -m "Add fileSizeAtMain to both GitHub clients — the contents API size, never the text"
```

### Task 4: The door reads one list of marks

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/door.js:58-131` (`limits`, `early`, `late`, `verdict`), `:274` (where `gatherDoor` stops early), and the exports
- Test: `tests/bin-lib/engine/door.test.js`

**Interfaces:**
- Produces:
  - `MARKS`: a frozen array of frozen `{ name, line?, card, read }`, in this order: `claim`, `not-in-line`, `blocked`, `failing-base`, `not-small` (line `off`), `set-aside`, `part-of-an-order`, `body-too-long` (line `off`), `paths` (card), `conventions-too-long` (line `off`, card), `too-long` (line `on`, card), `size` (line `on`, card). With the line absent the walk is today's order. With the line on, the path checks come before the length checks (Plan review decision 3).
  - `too-long` (line `on`) checks the body, then the conventions, against `limits(release.process)` (the small route's limits), and only for an item on the small route (`size:low`); its verdicts carry today's reasons `body-too-long` and `conventions-too-long` and today's texts.
  - `read(facts, release, ctx)` returns a verdict or null, with `ctx = { where }`.

- [ ] **Step 1: Write the failing tests**
```js
// What each mark gives when it is the first present; factsWith(set, line) is base() with every named mark put on
// (claim 'foreign'; granted false; blockedBy ['#5']; a body ending in MARKER; size:medium for not-small and size;
// setAside; subIssues 2; a body of LONG; the SCREEN card; OVER conventions), the setting line as given.
const CARRY = {
  claim: ['outside', 'claimed'], 'not-in-line': ['outside', 'not-in-line'],
  blocked: { off: ['waits', 'blocked'], on: ['waits', 'part-not-merged'] },
  'failing-base': ['session', 'failing-base'], 'not-small': ['session', 'not-small'], 'set-aside': ['session', 'set-aside'],
  'part-of-an-order': ['session', 'part-of-an-order'], 'body-too-long': ['session', 'body-too-long'],
  paths: ['session', 'screen-path'], 'conventions-too-long': ['session', 'conventions-too-long'],
  'too-long': ['session', 'body-too-long'], size: ['session', 'not-small'],
};
// Behind the line a length mark and a medium-only mark cannot be on one issue (Plan review decision 1). A CARRY row may name
// only: 'small' or only: 'medium'; the line-on walk runs once on a size:low issue and once on a size:medium one, each
// skipping the other's rows. Taking the size mark off relabels the issue size:low.
test('#7015 mark 8 order: behind the line the path checks come before the length checks; with the line absent today\'s order', () => {
  assert.deepStrictEqual(door.MARKS.filter((m) => !m.line || m.line === 'on').map((m) => m.name),
    ['claim', 'not-in-line', 'blocked', 'failing-base', 'set-aside', 'part-of-an-order', 'paths', 'too-long', 'size']);
  assert.deepStrictEqual(door.MARKS.filter((m) => !m.line || m.line === 'off').map((m) => m.name),
    ['claim', 'not-in-line', 'blocked', 'failing-base', 'not-small', 'set-aside', 'part-of-an-order', 'body-too-long', 'paths', 'conventions-too-long']);
  // a size:low issue with a body of LONG and a screen-path key file: screen-path behind the line, body-too-long without it
  // a size:low issue with OVER conventions and a screen-path key file: screen-path either way (paths came first already)
});
test('MARKS: every mark has a CARRY row and every row a mark', () => {
  assert.deepStrictEqual(Object.keys(CARRY), door.MARKS.map((m) => m.name));
});
for (const line of ['off', 'on']) {
  test(`AC5.3 MARKS (line ${line}): one issue carrying every mark gives each mark's verdict as the marks are removed one by one`, () => {
    const marks = door.MARKS.filter((m) => !m.line || m.line === line).map((m) => m.name);
    const on = new Set(marks);
    for (const name of marks) {
      assert.deepStrictEqual(said(verdict(factsWith(on, line), RELEASE)), wantOf(name, line), name);
      on.delete(name);
    }
    assert.deepStrictEqual(verdict(factsWith(on, line), RELEASE), { verdict: 'engine', route: 'small' });
  });
}
test('AC2.1: with the line absent every fixture keeps the verdict the door gave before MARKS', () => {
  for (const [id, facts, want] of FIXTURES) assert.deepStrictEqual(said(verdict(facts, RELEASE)), want, id);
});
```
(`said` already maps an outside verdict to `['outside', v.outside]`. The existing PAIRS test and the "texts are admit's today" test stay unchanged and must pass.)

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/door.test.js`
Expected: FAIL after Step 1 (`door.MARKS` is undefined)

- [ ] **Step 3: Implement `MARKS`.**
  - Move each check of `early` and `late` into its entry, keeping its exact text.
  - `verdict` walks `MARKS`.
  - `gatherDoor` stops before the card when a `card: false` mark decides. As today, `body-too-long` is skipped when `release` is null, and so is `too-long`.
  - Facts with `card === null` that reach a `card: true` mark throw today's `TypeError`.
  - Rewrite the header's reading-order paragraph: the order is `MARKS`, and a sibling part adds its mark there and its row to `CARRY` in the same change.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/loop.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/door.js tests/bin-lib/engine/door.test.js
git commit -m "Read the door's marks from one MARKS list — the storyboard's order, every verdict unchanged"
```

### Task 5: Admit and the queue pull hand the door their release

Builds on Task 2.

**Files:**
- Modify: `plugin/bin/lib/engine/admit.js:110-135`
- Modify: `plugin/bin/lib/dispatch/engine-small.js:140-160` (`doorReader`, `entriesFromFiles`)
- Modify: `plugin/bin/lib/engine/door.js` (`gatherDoor`'s parameters only)
- Test: `tests/bin-lib/engine/admit.test.js`, `tests/bin-lib/dispatch/queue-pull.test.js`

**Interfaces:**
- Consumes: `loadRelease` (Task 2).
- Produces:
  - `admit({ ..., release })`: defaults to `loadRelease({ process: proc })`, built once per call.
  - `gatherDoor({ ..., release })`: uses `release` when given, else `proc === undefined ? null : { process: proc }` as today.
  - `doorReader({ gh, proc, now, release })`: defaults to `loadRelease({ process: proc })`. `release.js` is required inside `doorReader`, so requiring `engine-small.js` still loads neither `node:child_process` nor `admit.js`.

- [ ] **Step 1: Write the failing tests**
```js
// admit.test.js — tinyIssueLimit: a cloned process whose build.implement issue material is 10
test('#7015: admit hands the door the release it is given', (t) => {
  const r = admit({ ...admitArgs(w), release: loadRelease({ process: tinyIssueLimit }) });
  assert.strictEqual(r.refused, 'body-too-long');
});
```
In `queue-pull.test.js`, using the gh fake the #7013 engine-small tests already use: `doorReader({ gh, proc, now, release })` with the same tiny release gives `{ verdict: 'session', reason: 'body-too-long' }` for a body of 11 characters.

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/admit.test.js`
Expected: FAIL after Step 1 (admit does not take `release`; the shipped limit lets the body through)

- [ ] **Step 3: Implement.** Admit builds the release once and passes it to `gatherDoor` and to `verdict`; `doorReader` does the same. `gatherDoor` takes `release` as in Interfaces.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/door.test.js tests/bin-lib/dispatch/queue-pull.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/admit.js plugin/bin/lib/dispatch/engine-small.js plugin/bin/lib/engine/door.js tests/bin-lib/engine/admit.test.js tests/bin-lib/dispatch/queue-pull.test.js
git commit -m "Hand the door the caller's release at admit and in the queue pull — stamp, bar and protected names"
```

### Task 6: Status, check and the loop hand the door their release

Builds on Task 2; uses Task 5's `gatherDoor({ release })`.

**Files:**
- Modify: `plugin/bin/lib/engine/status.js:131-152` (`doorRows`), `:255` (`notTakenLines`), `:502` (`orderLines`)
- Modify: `plugin/bin/lib/engine/check.js:145`
- Modify: `plugin/bin/lib/engine/loop.js:215-236` (`engineParts`)
- Test: `tests/bin-lib/engine/status.test.js`, `tests/bin-lib/engine/loop.test.js`

**Interfaces:**
- Produces:
  - `doorRows({ ..., release })`, `notTakenLines({ ..., release })` and `orderLines`: each builds `loadRelease({ process: proc })` once when not given one.
  - `check.js`: `loadRelease({ process: asked.process })`.
  - `engineParts`: uses `who.release || loadRelease({ process: who.process || loadProcess() })`, built once per call, so `doorWho()` may return `release`.

- [ ] **Step 1: Write the failing tests**
```js
// status.test.js
test('#7015: doorRows hands the door the release it is given', (t) => {
  const rows = doorRows({ ...doorRowsArgs(w), release: loadRelease({ process: tinyIssueLimit }) });
  assert.deepStrictEqual(rows[0].items, [{ number: 7, reason: 'body-too-long' }]);
});
// loop.test.js
test('#7015: engineParts reads the door with doorWho().release', (t) => {
  const w = wideWorld(t, { issues: [PART(7)], bodies: { 'acme/widgets#7': 'x'.repeat(11) } });
  const r = w.list({ doorWho: () => ({ ...WHO(), release: loadRelease({ process: tinyIssueLimit }) }) });
  assert.deepStrictEqual(r.items, []);
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** the three callers as in Interfaces, and change nothing else.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/check.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/status.js plugin/bin/lib/engine/check.js plugin/bin/lib/engine/loop.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js
git commit -m "Hand the door the caller's release in status, check and the loop — one release per pass"
```

### Task 7: The medium route and the reason large at the door

**Review risk:** high

Builds on Task 4. Its fakes use `loadRelease` (Task 2) and the `fileSizeAtMain` name (Task 3).

**Files:**
- Modify: `plugin/bin/lib/engine/door.js`: `REASONS`; `REASON_WORDS`; the `MARKS` entries `too-long`, `too-large` (new) and `size`; `gatherDoor`'s card stage; `cachedFiles`
- Modify: `plugin/bin/lib/engine/admit.js:73-76` (`refusedEvent` carries `text` for `large`)
- Modify: `tests/bin-lib/engine/door-world.js`, adding a fake `fileSizeAtMain`: an entry of `files` answers its `size` when it has one, else `Buffer.byteLength(text)`; a `dir` entry throws GithubError `is not a file`; an absent one answers null.
- Test: `tests/bin-lib/engine/door.test.js`, `tests/bin-lib/engine/admit.test.js`

**Interfaces:**
- Consumes: `routeVerdict(stamps, bar, 'medium')` (`stamps.js`) and `sizeVisit({ proc, route, step, parts })` (`visit-size.js`).
- Produces:
  - `REASONS` gains `'large'`, and `REASON_WORDS.large = 'large'` goes right after `'screen-path'`.
  - `facts.keyFileSizes: null | [{ path, chars: integer | null }]`, read in the card stage only when `setting.wider` is on and the issue carries `size:medium`. `chars` is the file's `size`; 0 for a file not on main, or a path GitHub refuses as a path or as a file; `null` for a file GitHub gives no size for.
  - The route the size gives (internal `routeOf(facts, release)`):
    - line off: `'small'`;
    - line on, `size:low`: `'small'`;
    - line on, `size:medium` and `routeVerdict(release.stamps, release.bar, 'medium').verdict === 'met'`: `'medium'` (an absent `release.stamps` gives no medium);
    - otherwise null.
  - `too-long` reads only when `routeOf(facts, release) === 'small'`, with the small route's limits, as Task 4 wrote it. A `size:medium` item never gets a length reason, whatever its stamp: it is limited only by `too-large` (Plan review decision 1).
  - New mark `too-large` (line `on`, card), right after `too-long`. It is read only when the route is medium, and gives `session('large', text)` in two cases, checked in this order:
    - One key file alone: `chars === null`, or `sizeVisit({ proc, route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars }] }).fits === false`.
    - The plan visit: `step: 'plan.write'` with the parts brief, convention, issue (`body.length`) and each key file.

    The text names the cause:
    - `${where} names ${path}, ${tokens} tokens alone; a build visit may be sent ${may}`
    - `${where} names ${path}, a file GitHub gives no size for`
    - `${where}'s plan visit would be sent ${tokens} tokens (the brief, the conventions, the body and ${n} key file(s)); it may be sent ${may}`

    Facts with `keyFileSizes === null` that reach this mark throw `TypeError`.
  - Mark `size` (line `on`, last):
    - route small: `{ verdict: 'engine', route: 'small' }`;
    - route medium: `{ verdict: 'engine', route: 'medium' }`;
    - `size:high`: `session('large', `${where} is labelled size:high`)`;
    - `size:medium` not met: `session('not-small', `${where} is labelled size:medium; the medium route of this release has not met its bar`)`;
    - no size label: today's `not-small` text.
  - `admit.refusedEvent(item, reason, text)` adds `text` only when `reason === 'large'`; every other refused event is unchanged.

- [ ] **Step 1: Write the failing tests.**

  Set-up changes in door.test.js:
  - `RELEASE` becomes `loadRelease({ process: proc })`.
  - `MET`, `UNDER` and `NONE` are `readStamps(JSON.stringify({ v: 2, routes: {...} }))` fixtures. `MET`'s medium entry has two runs on `items: 'medium'`, `of: 12`, with passes 10 and 11, and `against: { route: 'small', hash: 'h', passes: 2 }`. `UNDER` is the same with passes 8 in one run. `NONE` has a small entry only.
  - `BAR = { v: 1, medium: { passes: 9, of: 12, fixed: '2026-12-11', beats: 'small', attempts: 2 } }`.
  - `rel(stamps, p = proc) = { process: p, stamps, bar: BAR, protectedNames: PROTECTED_NAMES }`.
  - `MED(o)`: an issue labelled `ready size:medium auto:build`, line on, `keyFileSizes: [{ path: 'src/a.js', chars: 300 }]`, overridden by `o`; `withBody(f, body)` sets the body.
```js
test('#7015 AC1.1 AC1.2: a medium item is the engine\'s on route medium only when the medium stamp met its bar', () => {
  assert.deepStrictEqual(verdict(MED(), rel(MET)), { verdict: 'engine', route: 'medium' });
  for (const s of [UNDER, NONE, { ok: false, error: 'x' }]) assert.deepStrictEqual(said(verdict(MED(), rel(s))), ['session', 'not-small']);
  assert.deepStrictEqual(said(verdict(MED(), { process: proc })), ['session', 'not-small']);
});
test('#7015 AC3.1 AC3.3 AC3.4: verdict is pure — one facts object, two releases differing only in the stamp', () => {
  // AC3.3: the releases are exactly { process, stamps, bar, protectedNames }
  const f = MED(); const before = structuredClone(f);
  assert.deepStrictEqual(verdict(f, rel(MET)), { verdict: 'engine', route: 'medium' });
  assert.strictEqual(verdict(f, rel(UNDER)).reason, 'not-small');
  assert.deepStrictEqual(verdict(f, rel(MET)), verdict(f, rel(MET)));
  assert.deepStrictEqual(f, before);
});
test('#7015 AC4.1: one token over 60000 - F is large, one token under is the engine\'s', () => {
  // F = 900 (brief) + 1000 (conventionChars 3000) = 1900; the body 'abc' is 1 token
  const at = (keyTokens) => withBody(MED({ conventionChars: 3000, keyFileSizes: [{ path: 'src/a.js', chars: keyTokens * 3 }] }), 'abc');
  const over = at(58100);  // body + key file = 58101 = 60000 - F + 1
  const under = at(58098); // body + key file = 58099 = 60000 - F - 1
  assert.deepStrictEqual(said(verdict(over, rel(MET))), ['session', 'large']);
  assert.match(verdict(over, rel(MET)).text, /plan visit would be sent 60001 tokens .*; it may be sent 60000$/);
  assert.deepStrictEqual(verdict(under, rel(MET)), { verdict: 'engine', route: 'medium' });
});
test('#7015 AC6.1 AC6.2: one key file alone over half of a build visit is large; the numbers come from the fixture', () => {
  const p = structuredClone(proc);
  p.stations.plan.find((s) => s.step === 'write').context = 400000; // the plan visit does not decide here
  const one = (chars) => MED({ keyFileSizes: [{ path: 'big.js', chars }] });
  assert.deepStrictEqual(said(verdict(one(180003), rel(MET, p))), ['session', 'large']);
  assert.match(verdict(one(180003), rel(MET, p)).text, /names big\.js, 60001 tokens alone; a build visit may be sent 60000/);
  assert.deepStrictEqual(verdict(one(179997), rel(MET, p)), { verdict: 'engine', route: 'medium' });
  p.fit.charsPerToken = 4; // 45001 tokens: fits, so door.js holds neither 3 nor 180000
  assert.strictEqual(verdict(one(180003), rel(MET, p)).verdict, 'engine');
});
test('#7015: a size:high item is large; a key file GitHub gives no size for is large', () => {
  // ['session','large'] both; the texts: "... is labelled size:high" and "... names big.js, a file GitHub gives no size for"
});
test('#7015 plan review decision 1: a medium item is never refused for length, only for size', () => {
  // a body over the small issue limit that still fits the plan visit, and conventions over the small convention limit:
  // engine/medium with rel(MET); not-small with rel(UNDER) (never body-too-long or conventions-too-long)
});
test('#7015 AC8.1: a medium item naming no key files is the engine\'s when its body fits the plan visit', () => {
  assert.deepStrictEqual(verdict(MED({ keyFiles: [], keyFileSizes: [] }), rel(MET)), { verdict: 'engine', route: 'medium' });
});
test('#7015 AC5.2: a screen path on a medium item is screen-path (mark 8 before mark 9)', () => {
  assert.deepStrictEqual(said(verdict(MED(SCREEN), rel(MET))), ['session', 'screen-path']);
});
test('#7015 AC2.1: with the line absent this task\'s fixtures keep today\'s verdicts', () => {
  const off = (f) => ({ ...f, setting: { small: true, wider: false } });
  for (const f of [MED(), MED({ keyFileSizes: [{ path: 'big.js', chars: 999999 }] }), issue({ labels: ['ready', 'size:high', 'auto:build'] })])
    assert.deepStrictEqual(said(verdict(off(f), rel(MET))), ['session', 'not-small']);
});
test('#7015 AC3.2 AC7.3: gatherDoor reads key-file sizes at main for a medium item behind the line, and only then', () => {
  // AC3.2: Object.keys(facts) are the main-derived facts only: repo, number, issue, claim, claimDetail, granted, setAside, blockedBy,
  // card, keyFiles, keyFileSizes, conventionChars, setting, settingUnread (nothing from the release)
  // world: both setting lines on; issue size:medium; Key Files src/a.js (size 300), docs/x (a dir), gone.js (absent), ./y (bad path)
  // facts.keyFileSizes deep-equals [{src/a.js,300},{docs/x,0},{gone.js,0},{./y,0}]; no DoorSetupError is thrown
  // the same issue labelled size:low, or with the line absent: keyFileSizes null, and no size read is made
});
```
  Also:
  - Extend `CARRY`: add `too-large` (line `on`, only `medium`; put on as a key file of 180003 characters) with want `['session', 'large']`, mark `too-long` only `small`, and change `size`'s line-on want to `['engine', 'medium']`, with the line-on walk using `rel(MET)`.
  - In admit.test.js: a `size:high` issue behind the line is refused `large`, and its `refused` event carries the `text` "... is labelled size:high". A `not-small` refusal's event carries no `text`.

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/door.test.js`
Expected: FAIL after Step 1 (no `route: 'medium'`; `CARRY` has a row `MARKS` lacks)

- [ ] **Step 3: Implement** as in Interfaces. `cachedFiles` also caches `fileSizeAtMain`. The card stage's size read follows `readMain`'s rule: a GithubError with neither status nor failure is the path's form, and here it counts 0.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/check.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/door.js plugin/bin/lib/engine/admit.js tests/bin-lib/engine/door-world.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js
git commit -m "Give medium items to the engine once the medium stamp met its bar — large by label or by size"
```

### Task 8: The loop lists the medium items the door gives the engine

**Review risk:** high

Builds on Task 7; uses Task 6's `doorWho().release`.

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js:147-236` (`candidatesOf`, `engineParts` and their header comments)
- Test: `tests/bin-lib/engine/loop.test.js` (its `fakeGithub` gains `fileSizeAtMain` from a `sizes` map, defaulting to `{ size: 100 }`)

**Interfaces:**
- Produces: `engineParts({ ..., parts, singles })`, where `singles` are the `size:low` and `size:medium` singles (a claimed one only when this engine holds it).
  - With the line on, a held single is taken with no door read, and an unheld one is taken when the door gives it to the engine.
  - With the line absent, or with no part and no single, nothing is read, as today.
  - With the line on, `candidatesOf` puts the taken singles into `asked` beside the taken parts. With the line absent, `asked` is today's: the `size:low` singles on the grant-state path.

- [ ] **Step 1: Write the failing tests**
```js
const MEDIUM_SINGLE = (n, extra = {}) => iss(n, ['ready', 'size:medium', 'auto:build'], extra);
const metRelease = () => ({ ...loadRelease(), stamps: MET_STAMPS, bar: BAR }); // the MET and BAR fixtures of door.test.js, copied here
test('#7015 AC10.1: behind the line with a met medium stamp, a granted size:medium single is a candidate; one the door leaves to the session lane is not', (t) => {
  // #4 is a size:low single naming a screen path: behind the line the door leaves it to the session lane, so it is not listed
  const w = wideWorld(t, { issues: [iss(1, SHAPED), MEDIUM_SINGLE(2), MEDIUM_SINGLE(3), iss(4, SHAPED)], bodies: { 'acme/widgets#3': '### Key Files\n\n- `big.js`\n', 'acme/widgets#4': '### Key Files\n\n- `src/ui/x.js`\n' }, sizes: { 'big.js': 180003 } });
  const r = w.list({ doorWho: () => ({ ...WHO(), release: metRelease() }) });
  assert.deepStrictEqual(r.items.map((i) => i.number), [1, 2]);
});
test('#7015 AC10.2: with the line absent the same repository lists exactly today\'s candidates and asks the door nothing', (t) => {
  // policies null and 'engine-takes-small: on\n': items are [1, 4]; no fileSizeAtMain call; #2 and #3 are not read
});
test('#7015: a held size:medium single whose set-aside an admin put on is in facts.setAside with taken, read with no door', (t) => { /* checkpointOf returns a checkpoint for #2 */ });
test('#7015 AC9.1: every issue the door gives the engine is among candidatesOf\'s candidates', (t) => {
  // a mixed repository: size:low; size:medium that fits; size:medium too large; size:high; unsized; set aside; ungranted; claimed; a part
  // for each issue, door.verdict(door.readDoorFacts(...), metRelease()); the issues with verdict 'engine' are a subset of the candidates
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/loop.test.js`
Expected: FAIL after Step 1 (#2 is not listed)

- [ ] **Step 3: Implement** in `candidatesOf`: behind the line, hand `single.filter((i) => (i.labels.includes(SMALL) || i.labels.includes(MEDIUM)) && (!claimed(i) || held(i)))` to `engineParts` as `singles`, in place of the grant-state path for `size:low` singles; with the line absent, keep today's grant-state path. `engineParts`'s early return changes from "no part" to "no part and no single". Update both functions' header comments (lines 147-160 and 207-214) to say small and medium singles are handed to the door behind the line.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/loop.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/loop.js tests/bin-lib/engine/loop.test.js
git commit -m "List the singles the door gives the engine — behind the line, small and medium, held ones asked without a door read"
```

### Task 9: Path reasons — a path no worker may write, and a scored file

**Review risk:** high

Builds on Task 7. Runs after Tasks 5, 6 and 8, once every caller carries `protectedNames`.

**Files:**
- Modify: `plugin/bin/lib/engine/door.js` (`REASONS`, `REASON_WORDS`, the `paths` mark, the new export `pathReason`)
- Test: `tests/bin-lib/engine/door.test.js`, `tests/bin-lib/engine/status.test.js`, `tests/bin-lib/engine/loop.test.js`

**Interfaces:**
- Produces:
  - `pathReason(paths, { card, release }) -> { path, reason } | null`. It tries the reasons in this order, and for each reason the paths in order; null when none matches:
    1. `screen-path`: `matchesAny(p, card.screens)`.
    2. `no-write-path`: a name of `release.protectedNames` whose `/`-separated segments appear as consecutive whole segments of `p` at any depth (the rule of `sandbox.js` `anyDepth`). It throws `TypeError` when `release.protectedNames` is not an array.
    3. `scored-file`: `p` appears in a `scored` list of `release.stamps.routes`, when `release.stamps.ok`.
  - `REASONS` gains `'no-write-path'` and `'scored-file'`.
  - `REASON_WORDS` order: `'screen-path'`, then `'no-write-path': 'a path no worker may write'`, `'scored-file': 'a scored file'`, `large`, then the existing words.
  - The `paths` mark: with the line absent, today's screen check and text. With the line on, `pathReason(facts.keyFiles, { card: facts.card, release })`, with the texts `${where} names ${path}, a path no worker may write` and `${where} names ${path}, a scored file of this release`. The screen text is unchanged.

- [ ] **Step 1: Write the failing tests**
```js
const STAMPED = readStamps(JSON.stringify({ v: 2, routes: { small: { hash: 'h', scored: ['plugin/engine/process.json', 'plugin/engine/briefs/implement.md'], files: {}, runs: [] } } }));
const at = (paths, screens = []) => door.pathReason(paths, { card: { screens }, release: rel(STAMPED) });
test('#7015 AC7.1 AC7.2: a protected path is no-write-path and a scored file is scored-file; near misses are no hit', () => {
  assert.deepStrictEqual(at(['.claude/skills/x/SKILL.md']), { path: '.claude/skills/x/SKILL.md', reason: 'no-write-path' });
  for (const p of ['sub/.git/config', '.vscode']) assert.strictEqual(at([p]).reason, 'no-write-path', p);
  assert.deepStrictEqual(at(['plugin/engine/briefs/implement.md']), { path: 'plugin/engine/briefs/implement.md', reason: 'scored-file' });
  for (const p of ['.claudex/a', 'a.git/b', 'docs/.claude', 'src/a.js']) assert.strictEqual(at([p]), null, p);
  assert.deepStrictEqual(at(['plugin/engine/process.json', 'src/ui/x.js', '.git/HEAD'], ['src/ui/**']), { path: 'src/ui/x.js', reason: 'screen-path' });
  assert.throws(() => door.pathReason(['.git/x'], { card: { screens: [] }, release: { process: proc } }), TypeError);
});
test('#7015 AC7.1 AC7.2: behind the line the key files give no-write-path and scored-file; with the line absent the item is the engine\'s', () => {
  const f = (k, wider = true) => base({ keyFiles: [k], setting: { small: true, wider } });
  assert.deepStrictEqual(said(verdict(f('.claude/skills/x/SKILL.md'), rel(STAMPED))), ['session', 'no-write-path']);
  assert.deepStrictEqual(said(verdict(f('plugin/engine/briefs/implement.md'), rel(STAMPED))), ['session', 'scored-file']);
  for (const k of ['.claude/skills/x/SKILL.md', 'plugin/engine/briefs/implement.md']) assert.deepStrictEqual(verdict(f(k, false), rel(STAMPED)), { verdict: 'engine', route: 'small' });
});
test('#7015 AC5.1: set-aside comes before a screen path (mark 7 before mark 8)', () => {
  assert.deepStrictEqual(said(verdict(base({ ...WIDER, ...SCREEN, setAside: true }), rel(STAMPED))), ['session', 'set-aside']);
});
test('#7015 AC7.3: a key file not on main counts 0 and is no hit', () => { /* gatherDoor world: a medium item whose Key Files name an absent gone.js: keyFileSizes [{gone.js,0}], verdict engine medium with rel(MET) */ });
test('every reason has its words, and every door reason is a refused reason', () => {
  assert.deepStrictEqual(Object.keys(REASON_WORDS).sort(), [...REASONS].sort());
  for (const r of REASONS) assert.ok(shapes.REFUSED_REASONS.includes(r), r);
});
```
In `status.test.js`:
```js
test('#7015 AC15: the count line names the new reasons as the storyboard draws them', () => {
  const items = [...rep('screen-path', 14), ...rep('no-write-path', 5), ...rep('large', 3), ...rep('body-too-long', 1), ...rep('set-aside', 1)];
  assert.deepStrictEqual(doorCountLines(items), [
    "  the session lane's, by the door's reason   a screen path 14 · a path no worker may write 5 · large 3 · too long 1",
    "                                             · set aside 1          list them: engine status --not-taken",
  ]);
});
```
Also:
- In `status.test.js`: a `notTakenLines` row for a `scored-file` item reads `a scored file`.
- In `loop.test.js` (AC10.1): behind the line with `metRelease()`, whose stamps' scored list holds `plugin/engine/process.json`, a `size:medium` single naming `plugin/engine/process.json` is not a candidate.
- In the `CARRY` line-on walk: an issue whose only mark is `paths`, carried as a protected key file, gets `['session', 'no-write-path']`.
- Extend the mark 8 order test (Plan review decision 3): behind the line, a `size:low` issue with a body of LONG and a no-write-path key file gets `no-write-path`, and one with OVER conventions and a scored key file gets `scored-file`. Within `paths` the order is screen path, no-write path, scored file, as `pathReason` tries them.

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/door.test.js`
Expected: FAIL after Step 1 (`door.pathReason is not a function`)

- [ ] **Step 3: Implement** as in Interfaces.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/check.test.js tests/bin-lib/dispatch/queue-pull.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/door.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js
git commit -m "Leave items naming a path no worker may write or a scored file to the session lane — pathReason"
```

### Task 10: The hold names the way to a session

**Files:**
- Modify: `plugin/bin/lib/engine/holds.js` (`questionText`, `ask`, a new `SET_ASIDE_LINES` constant)
- Test: `tests/bin-lib/engine/holds.test.js`

**Interfaces:**
- Produces:
  - `questionText({ ..., wider = false })`: with `wider` true, the three lines from Global Constraints become the last lines of the body. They come after "Your answer is carried out when the engine next runs on the machine. It replies here when it has.", and before the draft marker and the question marker.
  - `ask(s, cp, desc)` passes `wider: (readAdmit(s.itemDir) || {}).wider === true`; an admit file that cannot be read counts as false.
  - The exported `SET_ASIDE_LINES` holds the three lines joined by `\n`.

- [ ] **Step 1: Write the failing tests**
```js
test('#7015 AC14: behind the line every hold\'s question ends with the three set-aside lines before its marker', () => {
  for (const reason of Object.keys(HOLDS)) {
    const lines = questionText(input(reason, { wider: true })).split('\n');
    assert.deepStrictEqual(lines.slice(-4, -1), SET_ASIDE_LINES.split('\n'), reason);
    assert.match(lines.at(-1), /^<!-- engine-question /);
  }
});
test('#7015 AC14: with the line absent the question is byte-identical to today\'s', () => {
  for (const reason of Object.keys(HOLDS)) assert.strictEqual(questionText(input(reason, { wider: false })), questionText(input(reason)), reason);
});
test('#7015: ask reads the line from the admit file', (t) => { /* writeAdmit(itemDir, { ..., wider: true }): the posted text holds SET_ASIDE_LINES */ });
```
Also: with a deputy draft, the three lines sit before the draft marker. Every existing pinned question in this file stays unchanged.

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/holds.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** as in Interfaces.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/deputy.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/holds.js tests/bin-lib/engine/holds.test.js
git commit -m "Name the set-aside way to a session on every hold — behind the setting line only"
```

### Task 11: A stop that keeps ready and removes the branch

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/give-back.js`
- Modify: `plugin/bin/lib/engine/end.js` (`WHY`, `closingComment`, the steps of `endWithoutMerge` after the `ready` removal, and the header's steps 3-4)
- Modify: `docs/plugin-structure.md` (`give-back.js` in the engine module list)
- Test: `tests/bin-lib/engine/give-back.test.js` (create), `tests/bin-lib/engine/end.test.js`

**Interfaces:**
- Produces:
  - `removeBranch(s, cp) -> { ok: true, checkpoint } | { ok: false, detail }`. `s` is `{ github, slug, itemDir, ctx: { now } }`: an item state, or that subset of one.
    - A checkpoint that already records `branchRemoved: true` is returned as it is, with no call.
    - Otherwise it calls `pulls.deleteBranch(s.github, s.slug, cp.branch)` (a branch already gone counts as deleted), then `checkpoint.writeCheckpoint(s.itemDir, { ...cp, branchRemoved: true }, s.ctx.now)`.
  - `end.SET_ASIDE_REPLY` = ``'Carried out: set aside by you. The item keeps `ready`.'``, and `WHY['set-aside']` = ``'it was set aside by you, so it keeps `ready`'`` for the printed `stopped:` line.
  - `endWithoutMerge` with `cp.ending.setAside === true`:
    - The closing comment is `SET_ASIDE_REPLY`, and `ready` is not removed.
    - Then, unless the end is superseded, `removeBranch` runs. A failure prints `${detail}; the claim is kept, and the next run removes the branch again` and returns, keeping the claim and the folder.
    - Then the release, the waits and the folder, as today.
    - Every other end is unchanged.

- [ ] **Step 1: Write the failing tests**

`give-back.test.js`:
- `removeBranch` deletes `cp.branch` once and records `branchRemoved`.
- A 404, and a 422 "Reference does not exist", count as deleted.
- Any other failure returns `{ ok: false, detail }` and records nothing.
- A checkpoint that already records `branchRemoved` makes no call.

`end.test.js` (seeded with `seedItem(w, { extra: { ending: { reason: 'stop', commented: false, eventDue: true, setAside: true } } })`):
```js
test('#7015 AC11: a set-aside stop keeps ready, deletes the branch, releases the claim and posts the reply as its one closing comment', (t) => {
  // after endFor(s, 'stop'): readyRemovals(w) is []; w.remoteBranch(branch) is null; the claim is released; the comments
  // the end posted are one whose body === 'Carried out: set aside by you. The item keeps `ready`.' plus the card comment (#6955);
  // closing(w) is []; one stopped event; the item's folder is gone
});
test('#7015 AC12.1: a kill after each step of the set-aside stop, then a rerun, leaves one reply, one stopped event, the branch gone, the claim released and ready on', (t) => {
  // seed the checkpoint as each step leaves it: (1) ending with eventDue; (2) after the stopped move; (3) after the pull
  // request is closed; (4) commented: true; (5) branchRemoved: true; (6) the claim released, the folder left; rerun endFor, assert the totals
});
test('#7015: a branch delete that fails keeps the claim and the folder; the rerun finishes with one reply', (t) => { /* ... */ });
test('#7015: the set-aside stop of an item never pushed completes: a branch absent on GitHub counts as deleted', (t) => { /* ... */ });
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/end.test.js`
Expected: FAIL after Step 1 (`ready` is removed; the usual closing comment is posted)

- [ ] **Step 3: Implement** `give-back.js` and the `end.js` changes in Interfaces. `endWithoutMerge` builds `{ github, slug, itemDir, ctx: { now } }` for `removeBranch` and keeps the checkpoint it returns. Name `give-back.js` in `docs/plugin-structure.md`.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/end.test.js tests/bin-lib/engine/give-back.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/give-back.js plugin/bin/lib/engine/end.js docs/plugin-structure.md tests/bin-lib/engine/give-back.test.js tests/bin-lib/engine/end.test.js
git commit -m "Add a stop that keeps ready and removes the branch — removeBranch in give-back.js"
```

### Task 12: An admin's set-aside on a held item is taken as that stop

**Review risk:** high

Builds on Task 11.

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js:286-337` (`stopItem` takes a fifth argument `{ setAside = false } = {}`; `handAction`'s third check; the header comment)
- Modify: `docs/engine-setup.md:58`
- Test: `tests/bin-lib/engine/answers.test.js`, `tests/bin-lib/engine/engine-setup-doc.test.js`

**Interfaces:**
- Consumes: `ending.setAside` and `SET_ASIDE_REPLY` (Task 11); `issueLabelState`, `noticeNotCounted` and `unreadableError` (`admin-labels.js`).
- Produces: `stopItem(s, where, patch, extra, { setAside })`, and `handAction` as in Resolved gap 7. On a counted put-on it says `'set-aside was put on by an admin: taken as a stop that keeps ready'`.

- [ ] **Step 1: Write the failing tests** in answers.test.js, in the run-item world with both setting lines in the policy at main and a held item admitted behind the line:
```js
test('#7015 AC11: an admin\'s set-aside on a held item is a stop that keeps ready, on the item\'s own turn', async (t) => {
  // held at Test with an open pull request; an admin labels set-aside; one run:
  // kinds(w,'decided') is one, decision 'stop'; kinds(w,'stopped') is one; the pull request is closed; the branch is gone;
  // the claim is released; ready is still on; no comment holds 'engine-given-back'; the only reply is SET_ASIDE_REPLY
});
test('#7015 AC12.2: once the label is taken off, the next admission starts from main with a new checkpoint', async (t) => {
  // an admin unlabels set-aside; run again: a second 'planned' event, and the new checkpoint's branch differs from the stopped one
});
test('#7015 AC13.1: a non-admin\'s set-aside on a held item changes nothing and is said once', async (t) => {
  // two passes: the item stays held; no decided or stopped event; exactly one "... who has no admin rights: not counted" line
});
test('#7015: an item admitted with the line absent ignores set-aside while held', async (t) => { /* admit.json wider false: held as before; no label read is made */ });
test('#7015: set-aside put on and taken off by an admin before the held turn stops nothing', async (t) => { /* ... */ });
```
In `engine-setup-doc.test.js`: the setup doc says the label has no effect on a held item only where `engine-takes-wider` is absent, and that with it on, an admin's `set-aside` is a stop that keeps `ready` and removes the branch.

- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/bin-lib/engine/answers.test.js`
Expected: FAIL after Step 1 (the item stays held)

- [ ] **Step 3: Implement** `handAction` and `stopItem` as in Resolved gap 7. Rewrite the clause "once the engine holds the item the label has no effect" on line 58 to: "once the engine holds the item, the label has no effect where `engine-takes-wider` is absent; where it is on, an admin's `set-aside` on a held item is a stop that keeps `ready`: the engine closes the question and the pull request, removes the item's branch, releases its claim and replies once, and the session lane's queue takes the item at its next pull."

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/end.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/set-aside-label-scan.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/answers.js docs/engine-setup.md tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/engine-setup-doc.test.js
git commit -m "Take an admin's set-aside on a held item as a stop that keeps ready — behind the setting line"
```

---

## Acceptance criteria → assertions

| Spec acceptance criterion | Task | Test |
|---|---|---|
| Medium stamp met: `engine/medium`; no medium entry, or under its bar: `not-small` | 7 | `#7015 AC1.1 AC1.2: a medium item is the engine's on route medium only when the medium stamp met its bar` |
| With the line absent every fixture keeps its verdict | 4, 7, 9 | `AC2.1: with the line absent every fixture keeps the verdict the door gave before MARKS`; `#7015 AC2.1 ...`; the line-absent assertions of Task 9's AC7 test |
| `verdict` is pure; two releases differing only in the stamp | 7 | `#7015 AC3.1 AC3.3 AC3.4: verdict is pure — one facts object, two releases differing only in the stamp` |
| 60000 − F, one token over and one under | 7 | `#7015 AC4.1: one token over 60000 - F is large, one token under is the engine's` |
| Plan review decision 3: mark 8 behind the line reads the paths before the lengths; today's order with the line absent | 4, 9 | `#7015 mark 8 order: behind the line the path checks come before the length checks; with the line absent today's order` |
| Plan review decision 1: a medium item is never refused for length | 7 | `#7015 plan review decision 1: a medium item is never refused for length, only for size` |
| Order: set-aside before a screen path; a screen path before size; a blocker before failing-base | 9, 7, 4 | `#7015 AC5.1: set-aside comes before a screen path`; `#7015 AC5.2: a screen path on a medium item is screen-path`; the `AC5.3 MARKS (line on)` walk (blocked before failing-base) |
| 180,003 and 179,997 bytes; the numbers come from the fixture | 7 | `#7015 AC6.1 AC6.2: one key file alone over half of a build visit is large` |
| `.claude/skills/x/SKILL.md` gives no-write-path; `plugin/engine/briefs/implement.md` gives scored-file; a file not on main counts 0, no hit | 9, 7 | the `#7015 AC7.1 AC7.2` and `#7015 AC7.3` tests; `#7015 AC3.2 AC7.3: gatherDoor reads key-file sizes ...` (also AC3.2) |
| A medium item with no Key Files is the engine's | 7 | `#7015 AC8.1` |
| The candidates include every door engine verdict | 8 | `#7015 AC9.1` |
| `candidatesOf` lists a medium single, not one the door leaves to the session lane; with the line absent, today's list | 8, 9 | `#7015 AC10.1`, `#7015 AC10.2`; Task 9's scored-file loop assertion |
| An admin's set-aside on a held item: question and pull request closed, branch deleted, claim released, `ready` kept, one `decided` `stop`, one `stopped`, no given-back comment, the reply text | 12, 11 | `#7015 AC11` (answers and end) |
| A kill after each step, then a rerun; label off gives a fresh start from main | 11, 12 | `#7015 AC12.1` (end), `#7015 AC12.2` (answers) |
| A non-admin's set-aside changes nothing and is said once | 12 | `#7015 AC13.1` |
| The three hold lines with the line on; byte-identical without it | 10 | `#7015 AC14` (two tests) |
| The wording of the status count line | 9 | `#7015 AC15: the count line names the new reasons as the storyboard draws them` |
| Deliverable: `REFUSED_REASONS` and its doc line | 1 | `#7015: REFUSED_REASONS gains large, no-write-path and scored-file`; `engine-files-doc.test.js` |
| Deliverable: the comment on the protected list, and its test | 2 | `PROTECTED_NAMES is the one list the Seatbelt profile and the door read` |
| Deliverable: the `refused` event's text names the cause of `large` | 7 | admit.test.js, the `size:high` refusal's text |
| Deliverable: `pathReason` exported | 9 | `#7015 AC7: a protected path is no-write-path ...` |
