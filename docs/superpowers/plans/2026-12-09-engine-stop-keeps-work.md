# Keep a stopped engine item's unpushed work and handoff card — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An engine end without a merge keeps the working copy's unpushed changes (`work.patch`) and the handoff card in `kept-streams/{repo}-{n}-{run}/` before it deletes the item folder, and keeps the folder when that cannot be done.

**Architecture:** A new never-throwing `workspace.keepEndedWork` beside `keepBuildStreams` stages the working copy into its own index (the folder is about to be deleted), diffs that tree against the last commit GitHub holds, and copies the card; `end.js` step 5 calls it after `keepBuildStreams` and before `workspace.remove`, returning early (folder kept) on `{ failed }`.

**Tech Stack:** Node 18+ CommonJS, `node --test`, real git through the engine's `exec` seam.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T175429-spec-6898/work/6898-spec.md`

Scope keywords: keepBuildStreams, kept-streams, endWithoutMerge

## Global Constraints

- Every git call goes through `gitIn(workDir, exec, github)` / `stageTree` in `plugin/bin/lib/engine/workspace.js` (the file header: "Every git call goes through exec (engine-exec/exec.js's run, never child_process from here) with an explicit cwd").
- No bare `fs.existsSync`/`fs.realpathSync` under `plugin/bin/` (path-guard source scan): test presence with the module's existing `lstatType`.
- Quoted from `.claude/skills/engine-output-path-scrubbing/SKILL.md`: "A line that has no event beside it, such as a failure the engine reports and carries on past, still passes its path text through `s.sayScrub`, so the home reads `~`. ... A helper that prints through a `print` callback and gets no item state takes `sayScrub` as a parameter beside `print`: `endWithoutMerge` in `plugin/bin/lib/engine/end.js` defaults it to the identity, so every caller that has an item state passes `s.sayScrub` (`endFor` does)." And: "Build the expected event text with `path.join('<engine folder>', 'allowance.json')` and the expected line with `path.join(dir, 'allowance.json')`, never a literal `/`."
- Quoted from `.claude/skills/engine-crash-and-signal-tests/SKILL.md`: "`end.js` sets `ending.commented` before the closing comment, so a repeat never posts it twice" — every step of the end must stay safe to repeat; the new keep is repeatable (a second call overwrites with the same bytes), and nothing new is written into an event or the checkpoint.
- Quoted from `.claude/skills/git-ground-truth-test-env/SKILL.md` rule 2: "A git child that supplies ground truth about refusal or trust runs hermetic. Set `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL` to the literal string `'/dev/null'`". The `git apply` ground-truth calls in the tests use the suites' existing hermetic helpers (`hermetic(home)` / `w.sh` in `workspace.test.js`).
- `.claude/skills/engine-github-call-naming`: does not apply — every new git call is local (`add`, `write-tree`, `diff`, `cat-file`), none reaches the remote, so no call name is needed.
- `.claude/skills/lib-module-split`: does not apply — `workspace.js` gains one function, no split.
- The closing comment (posted at step 2, leaves the machine) is not changed and never names a local path.

## Scope sweep (Check B) — classified

Files the `Scope keywords:` sweep matched that no task modifies, each read and classified no-change:

- `plugin/bin/lib/engine/accept.js`, `tests/bin-lib/engine/accept-keep-streams.test.js`, `tests/bin-lib/engine/accept-carry-verdict.test.js`, `docs/journeys/answer-the-acceptance-question-6387.md` — the Accept end calls `keepBuildStreams` after a merge; it is unchanged by design (spec Current State, AC9), so their text about `kept-streams/` holding the Build streams at Accept stays true.
- `plugin/bin/lib/engine/answers.js` — calls `end.endFor`; `endFor`'s signature does not change.
- `tests/bin-lib/engine/checkpoint.test.js` — mentions the item folder's files; no checkpoint field changes.
- `tests/bin-lib/engine/pause.test.js` — run in Task 2 Step 5 (default `exec`), no edit expected.
- `docs/superpowers/plans/2026-12-01-6388-engine-status-pause.md`, `docs/superpowers/plans/2026-12-01-merge-station-6386.md`, `docs/superpowers/plans/2026-12-04-engine-tests-long-tmpdir.md` — past plans, history; not edited.

## Review Focus

1. A binary file in the working copy: the patch must carry it (`--binary`), or `git apply` reproduces a text stub — pinned in Task 1's AC1 test.
2. A tracked file the worker deleted: the patch must record the deletion — pinned in Task 1's AC1 test.
3. A `work/` with no `.git` (the engine-world fixtures in `end.test.js`, or a clone that never finished) or no `work/` at all: no git runs, no patch, nothing fails, and the folder is removed as today — pinned in Task 1 and by the unchanged `end.test.js` AC9/AC2.1 tests.
4. A checkpoint with no usable base yet (`base` absent or not a 40-hex sha, `pushed: false`): no patch, not a failure — pinned in Task 1.
5. A working copy git refuses to stage (a nested repository a worker planted): `{ failed }`, and the end keeps the folder — pinned in Task 1 (unit) and Task 2 (end, via a mocked failure).

---

### Task 1: `workspace.keepEndedWork`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/workspace.js` (new function after `keepBuildStreams`, plus a header comment block in the style of `keepBuildStreams`'s; add to `module.exports`)
- Test: `tests/bin-lib/engine/workspace.test.js`

**Interfaces:**
- Produces: `keepEndedWork({ exec = defaultRun, github, dir, itemDir, slug, number, reason }) -> { kept: string[], keptDir: string | null } | { failed: string }`. `kept` lists the file names written, in the order `['work.patch', 'handoff-card.txt']` (each only when written); `keptDir` is `path.join(dir, 'kept-streams', \`${slug.split('/')[1]}-${number}-${run}\`)` when anything was kept, else `null`. Never throws; `failed` is one printable line cut with `files.collapse(…, 200)`, as `keepBuildStreams` does.

Behaviour, in order:
1. Read the checkpoint (`checkpoint.readCheckpoint(itemDir)`); `run = cp ? runOf(cp.branch) : null`; `run === null` → `{ kept: [], keptDir: null }`, no folder made.
2. `from` = `cp.commit` when `cp.pushed === true` and `cp.commit` is 40 lowercase hex, else `cp.base` when it is 40 lowercase hex, else none.
3. Patch, only when `reason !== 'take-out'` (spec Plan Review Clarifications: a take-out keeps the card only), `from` exists, and `lstatType(path.join(itemDir, 'work', '.git')).type === 'directory'` (path-guard's `lstatType` spells a directory `'directory'`) (the working copy's own `.git`; anything else means no working copy — no git call at all): `tree = stageTree({ exec, github, workDir })`; `gitIn(workDir, exec, github).call(['diff', '--binary', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--end-of-options', from, tree, '--'])`; `ENOBUFS` or a non-zero exit → `{ failed }` naming the item folder; empty stdout → no file; otherwise write `work.patch` through `files.writeAtomic`.
4. Card: `copyRegularFile(path.join(itemDir, 'handoff-card.txt'), path.join(keptDir, 'handoff-card.txt'), beforeWrite)` (no link followed; absent is skipped).
5. The kept folder is made only before the first write, `fs.mkdirSync(keptDir, { recursive: true, mode: 0o700 })`, exactly as `keepBuildStreams`'s `beforeWrite`.
6. Any throw (a `WorkspaceError` from `stageTree` — nested repository, git-failed — a checkpoint that fails to read, a write error) → `{ failed }`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/workspace.test.js`, using the existing real-git `world(t)`: `const r = w.make()` gives a working copy at base; write the item checkpoint with `checkpointLib.writeCheckpoint(w.itemDir, { ...CP_EXAMPLE, item: \`${SLUG}#7\`, branch: 'item/7-1', base: w.base(), commit: w.base(), pushed: false }, …)`; `args = { exec: w.exec, github: w.github, dir: path.join(w.root, 'engine'), itemDir: w.itemDir, slug: SLUG, number: 7, reason: 'stop' }`.
  - `test('AC1.1: an unpushed working copy (staged, unstaged, untracked, binary, deleted) is kept as work.patch', …)` — stage an edit to `a.txt` (`w.git(workDir, 'add', 'a.txt')`), leave an unstaged edit to `b.txt`, add untracked `c.txt`, add untracked binary `d.bin` (bytes `0x00..0xff`), delete tracked `.gitignore`; assert `r.kept` deep-equals `['work.patch']` and `r.keptDir` is `path.join(dir, 'kept-streams', 'widgets-7-1')`.
  - `test('AC1.2: git apply of work.patch on a fresh clone at the base reproduces every file byte for byte', …)` — clone `w.bare` with `w.sh` into a scratch dir, `checkout` the base, `apply --check` then `apply` the kept patch; assert `a.txt`, `b.txt`, `c.txt`, `d.bin` equal the working copy's bytes and `.gitignore` is absent.
  - `test('AC2.1: a commit made but never pushed is in the patch (diffed from cp.base)', …)` — commit an edit in the working copy (`w.git(workDir, 'commit', …)`), checkpoint `commit: <that sha>, pushed: false`; assert the patch, applied at base, holds the committed change.
  - `test('AC3.1: a working copy equal to its pushed commit writes no work.patch', …)` — checkpoint `pushed: true, commit: w.base()`, no edits, no card; assert `{ kept: [], keptDir: null }` and no `kept-streams` folder.
  - `test('AC4.1: handoff-card.txt is copied byte for byte', …)` and `test('AC4.2: a handoff card that is a link is not followed or copied', { skip: !POSIX }, …)`.
  - `test('AC7.1: a second keepEndedWork call overwrites with the same bytes', …)` and `test('AC7.2: kept work is private: files 0600, folder 0700', { skip: !POSIX }, …)`.
  - `test('a take-out keeps the handoff card and never a work.patch', …)` — `reason: 'take-out'` with edits in the working copy and a card; assert `r.kept` deep-equals `['handoff-card.txt']`.
  - `test('AC8.1: no checkpoint run, no working copy .git, or no usable base keeps no patch and makes no folder', …)` — three sub-cases: branch `'main'`; `work/` without `.git` (assert no git call was recorded in `w.calls` for the work dir); `base` absent with `pushed: false`.
  - `test('a working copy git refuses to stage (a nested repository) is a failure, not a throw', …)` — `fs.mkdirSync(path.join(workDir, 'sub', '.git'), { recursive: true })`; assert `'failed' in r` and `!('kept' in r)`.
- [ ] **Step 2: Run to see them fail**
  Run: `node --test --test-name-pattern "keepEndedWork|AC1.1: an unpushed|AC1.2: git apply|AC2.1: a commit made|AC3.1: a working copy equal|AC4.1: handoff|AC4.2: a handoff|AC7.1: a second keepEndedWork|AC7.2: kept work|AC8.1: no checkpoint run|nested repository\) is a failure" tests/bin-lib/engine/workspace.test.js`
  Expected: FAIL (`ws.keepEndedWork is not a function`).
- [ ] **Step 3: Implement `keepEndedWork`** as specified above in `plugin/bin/lib/engine/workspace.js`; export it.
- [ ] **Step 4: Run the whole file** — `node --test tests/bin-lib/engine/workspace.test.js` — Expected: PASS, every pre-existing test included.
- [ ] **Step 5: Commit** — `git add plugin/bin/lib/engine/workspace.js tests/bin-lib/engine/workspace.test.js`; `git commit -m "Add workspace.keepEndedWork — keep an ended item's unpushed work and handoff card (#6898)"`.

### Task 2: Keep the work at an end without a merge, and say so

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/end.js` (step 5 of `endWithoutMerge`; header comment step 5; `endFor` passes `exec: s.exec`; `endWithoutMerge` takes an optional `exec` defaulting to the workspace default)
- Test: `tests/bin-lib/engine/end.test.js`
- Modify: `docs/engine-files.md` (the `kept-streams/` row)
- Modify: `docs/journeys/merge-an-item-and-answer-its-question-6386.md` (step 5's kept-streams bullet)
- Modify: `docs/plugin-structure.md` (`workspace.js` entry: name `keepEndedWork` beside `keepBuildStreams`)
- Read only, not modified: `plugin/bin/lib/engine/accept.js` — its `finish` end comes after a merge and stays unchanged (AC9.1).
- Test: `tests/bin-lib/engine/pause.test.js` (calls `endWithoutMerge` with no `exec`; must stay green on the default)

**Interfaces:**
- Consumes: `workspace.keepEndedWork` from Task 1 (called as `workspace.keepEndedWork({ exec, github, dir, itemDir, slug, number, reason })`, through the module object, so a test can `t.mock.method` it; `reason` is `endWithoutMerge`'s own `reason`).

Failure-path table (step 5):

| Call | Failure | Next move | Log line |
|---|---|---|---|
| `keepBuildStreams` | `{ failed }` | unchanged: say it, go on | unchanged |
| `keepEndedWork` | `{ failed }` | print, `print(text)`, return `{ end: 'stopped', reason, text }` without `workspace.remove`; the next run's end repeats step 5 | terminal only: `the unpushed work could not be kept (${sayScrub(failed)}); the item's folder is kept, and the next run finishes the end` |
| `keepEndedWork` | kept ≥ 1 file | print, then remove as today | terminal only: `kept ${what} in ${sayScrub(keptDir)}`, `what` = `the unpushed work (work.patch)`, `the handoff card`, or both joined with ` and ` |
| `keepEndedWork` | kept nothing | remove as today | none |

No event and no checkpoint field changes (the existing `AC7.1: the events of an end are unchanged` test stays green).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/end.test.js`:
  - `test('AC1.1: a stop keeps the unpushed working copy as work.patch before the folder goes', …)` — in `seeded(t, { extra: { pushed: false, commit: <base>, base: <base> } })`, replace `work/` with a real repo made with the hermetic env (`git init`, commit `x.txt`, then edit it and add `y.txt`); `endFor(s, 'stop')`; assert the item folder is gone and `kept-streams/widgets-7-1/work.patch` exists and names `y.txt`.
  - `test('AC5.1: a keep that fails keeps the item folder, says so, and the next end finishes', …)` — `t.mock.method(workspace, 'keepEndedWork', () => ({ failed: 'boom' }))`; assert the folder still exists, exactly one line contains `the item's folder is kept`; restore the mock, run `endFor` again on a fresh state, assert the folder is gone and exactly one closing comment was posted in total.
  - `test('AC6.1: the kept line names the folder through sayScrub', …)` — mock `keepEndedWork` to return `{ kept: ['work.patch', 'handoff-card.txt'], keptDir: path.join(os.homedir(), 'x', 'kept-streams', 'widgets-7-1') }` (`sayScrub` shortens `os.homedir()` only — `item-state.js`); assert the printed line equals `#7  kept the unpushed work (work.patch) and the handoff card in ${path.join('~', 'x', 'kept-streams', 'widgets-7-1')}` (built with `path.join`, never a literal `/`) and does not contain `os.homedir()`.
  - `test('an end whose working copy has no .git keeps no patch and removes the folder as before', …)` — the plain `seeded(t)` world; assert the folder is gone and no `work.patch` exists.
  - AC9.1: no new test — the existing `tests/bin-lib/engine/accept-keep-streams.test.js` runs unchanged in Step 5 and must pass (the Accept end is not touched).
  - `test('a take-out end keeps the card only', …)` — `seeded(t, { extra: TAKE_OUT })` with a card file in the item folder (the existing take-out setup); assert `kept-streams/widgets-7-1/handoff-card.txt` exists and no `work.patch`.
- [ ] **Step 2: Run to see them fail** — `node --test --test-name-pattern "AC1.1: a stop keeps|AC5.1: a keep that fails|AC6.1: the kept line|an end whose working copy|a take-out end keeps" tests/bin-lib/engine/end.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** step 5 per the table; update the header comment's step 5 to say the end keeps the unpushed work and the card beside the streams, and keeps the folder when that fails.
- [ ] **Step 4: Docs** — `docs/engine-files.md` `kept-streams/` row: it also holds `work.patch` (a binary diff from the last commit GitHub holds — the pushed commit, else the item's base — to the working copy's tree) and `handoff-card.txt`, written at an end without a merge; journey step 5 bullet and `docs/plugin-structure.md`'s `workspace.js` entry name `keepEndedWork` (#6898).
- [ ] **Step 5: Run** (AC9.1: `accept-keep-streams.test.js` passes unchanged) — `node --test tests/bin-lib/engine/end.test.js tests/bin-lib/engine/accept-keep-streams.test.js tests/bin-lib/engine/pause.test.js tests/bin-lib/engine/engine-files-doc.test.js` — Expected: PASS.
- [ ] **Step 6: Commit** — `git add plugin/bin/lib/engine/end.js tests/bin-lib/engine/end.test.js docs/engine-files.md docs/journeys/merge-an-item-and-answer-its-question-6386.md docs/plugin-structure.md`; `git commit -m "Keep a stopped item's unpushed work and card before its folder goes — folder kept when the keep fails (#6898)"`.
