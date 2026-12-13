# Twelve Medium Items for the Replay Set — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A maintainer-side CLI, `node tools/engine-replay-set.js <the replay set> [--before YYYY-MM-DD] [--count N]`, that writes the replay set's 12 medium item folders by the rule fixed on 2026-12-11 and prints the list, plus the setup guide's account of how the set is kept under version control.

**Architecture:** `tools/engine-replay-score/build-set.js` holds the logic (GitHub read, the four checks, `pathRowsOf`, the atomic folder writes, `rule.json`, the printed list); `tools/engine-replay-set.js` is the thin `run(argv, deps)` CLI with the real `gh`/`git` runners. Nothing is run at any base; the base check reads files with `git ls-tree`/`git show` only.

**Tech Stack:** Node 18+ CommonJS, `node:test`, `gh api graphql`, local `git`.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T193525-spec-7007/work/7007-spec.md` (record #7007)

Scope keywords: engine-replay-set, build-set, PROTECTED_NAMES, readReplaySet

## Global Constraints

- Defaults: `--before 2026-12-11`, `--count 12`. `--before` takes `YYYY-MM-DD` only, read as midnight UTC and exclusive; any other form is exit 2 with the usage line. `--count` takes a positive integer; any other value is exit 2.
- Candidates: closed issues of thn-inc/claude-tweaks labelled `size:medium` (`\`size:${TIERS[1]}\`` from `plugin/bin/lib/issues/record-vocabulary.js`), whose closing pull request in this repository merged with `mergedAt` before the cutoff; an issue closed by several is read by the latest of its closing pull requests in this repository that merged before the cutoff. Read through GraphQL `closedByPullRequestsReferences` (with `mergedAt`, `mergeCommit { oid }`), 100 a page.
- Order (decided at plan review by the orchestrator, see the PR body): GitHub cannot sort issues by merge time. The tool reads every candidate closed issue (GraphQL, 100 a page, `CREATED_AT` descending so the paging is stable, page after page until `hasNextPage` is false), takes each one's closing pull request's `mergedAt`, and sorts the candidates newest merge first itself (ties: higher issue number first). The four checks then run over that sorted list and stop at the `count`-th qualifier; no git read is made for a candidate after it. No server-side merge-time sort and no `updatedAt` bound is used: an issue closed before its pull request merged is not updated by the merge, so an `updatedAt` bound could stop before a newer merge.
- The four checks, in order: (1) path rows — no key file (`keyFilesOf` from `plugin/bin/lib/engine/door.js`) and no file of the merged change is a screen path of the card at main (`matchesAny` from `plugin/bin/lib/engine/paths.js`; screens read once per run through the contents API), matches `PROTECTED_NAMES` at any depth, or is in `scoredFiles(root)`'s set; (2) a merged file starts with `tests/` and ends with `.test.js`; (3) at the base, `.claude-tweaks/project-card.yml` parses with `parseProjectCard` and has a non-empty `tests.affected`, every path matched by `/--exclude-from\s+(\S+)/g` in it exists at the base as a file, and when the command holds `--exclude-from`, `tools/run-tests.js` at the base contains `--exclude-from`; (4) the folder is written into `.<n>.tmp` beside it and renamed into place, a failed write removing the temporary folder.
- Base = the merge commit's first parent (`git rev-parse <merge>^1`); a merge commit with no parent fails check 3 with "the merge commit has no parent". `merged.diff` = `git diff <base> <merge>`. `issue.md` = `# {title}\n` + body. `size` = `medium\n` exactly.
- An existing item folder is never rewritten or deleted; when the rule chooses it, it counts as "kept, already in the set".
- `rule.json` at the set's root: `{ "before": "2026-12-11", "count": 12, "run": "<the run's date>", "chosen": [<issue numbers>] }`.
- Exit codes: 0 when `count` items are in the set; 1 when fewer qualify, a gh or git read fails, or a folder cannot be written; 2 usage, or a replay set path inside this checkout (nothing written).
- Nothing printed holds the replay set's absolute path, the home directory or the checkout's path: everything printed passes `scrubOf` of `tools/engine-replay-score/score-item.js` (`<replay set>`, `~`, `<checkout>`).
- The tool writes nothing to GitHub and nothing into this checkout. `tools/engine-replay-score/stamp.js` is guarded: do not touch it.
- Governing skill `gh-api-module-pattern` (cli-wrapper-contract.md), quoted: "Logic lives in an exported `run(argv, deps)`; every side effect (`runner`, `ghAvailable`, `remoteUrl`, `stdout`, `stderr`) goes through `deps` so tests inject fakes. **Every** `deps` call that can throw (e.g. `remoteUrl` outside a git repo) is try/caught into the documented exit-code contract". And: "**Every real spawn passes `windowsHide: true` in a form `tests/windows-hide-spawn-conformance.test.js` can see.**" And: "**Every `gh` spawn wraps its options in `plugin/bin/lib/repo-resolve.js`'s `ghOptions(args, …)`.**" Copy `tools/engine-baseline.js`'s `defaultRunner`/`defaultGit` shapes.
- Governing skill `git-ground-truth-test-env`, quoted: "A fixture that needs a commit identity does not run `git config user.name` and `git config user.email` ... Use `initRepo(dir, { name, email })` or `writeIdentity(dir, { name, email })` from `tests/helpers/git-fixtures.js`" and "An inline `-c user.name=... -c user.email=...` or `GIT_AUTHOR_*`/`GIT_COMMITTER_*` is also free." Prove the suite under `node tools/run-tests.js`, not only a bare `node --test`.
- Governing skill `engine-replay-harness`: it governs the scoring harness's tries and trips; none of its rules apply to a set builder beyond keeping `stamp.js` and the scored files untouched.

## Files read, not changed

Waived tools/engine-baseline.js: read only — Task 5 copies its `defaultRunner`/`defaultGit` shapes.
Waived tools/engine-replay-score/stamp.js: read only — Task 4 imports `scoredFiles`; the file is guarded and stays untouched.
Waived tools/engine-replay-score/replay-set.js: read only — #7008 already reads the `size` file; Tasks 3-4 import `mergedFilesOf`/`readReplaySet`.
Waived tools/engine-replay-score.js: no change — the score tool already selects by `size` (#7008).
Waived tests/engine-replay-score/replay-set.test.js: no change — the reader is unchanged.
Waived docs/plans/2026-12-12-twelve-medium-items-replay-set-ledger.md: the run's ledger, not product code.

## Review Focus

- A key file or merged file that is a protected name at depth (`docs/x/.vscode/settings.json`, `a/.git`) — must be left out as "a path no worker may write"; tested in Task 1.
- A rename in the merged change — `mergedFiles` read back must still equal the merge's changed files; the diff is written with `--no-renames` so both names appear; tested in Task 3.
- A replay set path given relative, or through a symlink into the checkout — still exit 2 and nothing written; tested in Task 5.
- A crash left a `.<n>.tmp` folder from an earlier run — it is removed and the item written fresh, never taken for an item; tested in Task 4.
- `rule.json` of an earlier run with another `before`/`count` — exit 2 ("a rule change means a fresh replay set"), nothing written; tested in Task 5.

---

### Task 1: Path rows and tests-touched (pure checks)

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/sandbox.js` (add `PROTECTED_NAMES` to `module.exports` only)
- Create: `tools/engine-replay-score/build-set.js`
- Test: `tests/engine-replay-score/build-set.test.js`

**Interfaces:**
- Produces: `pathRowsOf({ files, card }) -> null | { row: 'screen'|'protected'|'scored', path: string }` — the spec's signature, kept so the door's own function can replace it; `files` the key files and merged files together, `card` `{ screens: string[] }`; the scored set is read inside it with `scoredFiles(CHECKOUT)` from `tools/engine-replay-score/stamp.js`, `CHECKOUT` being `path.resolve(__dirname, '..', '..')`; the first failing row in the order screen, protected, scored, files in given order. `protectedAt(p) -> boolean` (a name of `PROTECTED_NAMES` equal to `p`, a leading, inner or trailing run of whole segments). `testsTouched(files) -> string[]`. `ROW_WORDS = { screen: 'a screen path', protected: 'a path no worker may write', scored: 'a scored file' }`.

- [ ] **Step 1: Write the failing tests** in `tests/engine-replay-score/build-set.test.js`: `test('pathRowsOf: screen, protected at any depth, scored, else null')` asserting `pathRowsOf({ files: ['app/screens/a.js'], card: { screens: ['app/screens/**'] } })` deep-equals `{ row: 'screen', path: 'app/screens/a.js' }`; `.git`, `x/.git/config`, `docs/.vscode/s.json`, `.claude/settings.json` each give `row: 'protected'`; `.gitignore` and `x.claude/settings.json` give null; `plugin/engine/process.json` and `docs/workers/x.md` give `row: 'scored'` (this checkout's real scored set); and `test('testsTouched keeps tests/**/*.test.js only')` asserting `testsTouched(['tests/a.test.js','tests/helpers/x.js','src/a.test.js'])` deep-equals `['tests/a.test.js']`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/engine-replay-score/build-set.test.js`
Expected: FAIL with "Cannot find module '../../tools/engine-replay-score/build-set'"

- [ ] **Step 3: Implement** `pathRowsOf`, `protectedAt`, `testsTouched`, `ROW_WORDS` in `tools/engine-replay-score/build-set.js` (header comment naming #7007 and the removal condition: once New door reasons behind the setting line has merged, `pathRowsOf` is replaced by the door's own function in the next change to this tool; written sets stay frozen), and add `PROTECTED_NAMES` to `sandbox.js`'s export object. Grep `tests/` for a test pinning `sandbox.js`'s export list and update it if one exists.

- [ ] **Step 4: Run test to verify it passes** — `node --test tests/engine-replay-score/build-set.test.js` → PASS.

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/engine/sandbox.js tools/engine-replay-score/build-set.js tests/engine-replay-score/build-set.test.js`, message `Add the replay set's path rows — pathRowsOf and tests touched (#7007)`.

### Task 2: Read the candidates from GitHub

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/build-set.js`
- Test: `tests/engine-replay-score/build-set.test.js`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `QUERY` (the GraphQL text below, verbatim); `readPage({ gh, slug, after }) -> { issues: Issue[], hasNextPage, endCursor }`, where `gh(args) -> stdout` and the call is `gh(['api','graphql','-f',\`query=${QUERY}\`,'-f',\`owner=${o}\`,'-f',\`name=${n}\`, ...(after ? ['-f',\`after=${after}\`] : [])])`; `closingPull(issue, { slug, cutoff }) -> { number, mergedAt, oid } | null` (latest merged pull in `slug`, case-insensitive, with `mergedAt < cutoff` and a merge commit); `candidatesIn(page, { slug, cutoff }) -> Candidate[]` with `Candidate = { number, title, body, labels: string[], updatedAt, pull }` for issues carrying `size:medium` with a closing pull; `cutoffOf(before) -> string` (`\`${before}T00:00:00Z\``); `REPO = 'thn-inc/claude-tweaks'`.

The query (run once read-only against GitHub at plan time; it returned issues with their closing pulls):

```graphql
query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){issues(first:100,after:$after,states:CLOSED,labels:["size:medium"],orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{number title body updatedAt labels(first:50){nodes{name}} closedByPullRequestsReferences(first:10,includeClosedPrs:true){nodes{number mergedAt mergeCommit{oid} repository{nameWithOwner}}}}}}}
```

- [ ] **Step 1: Write the failing tests**: `test('AC2.1: a pull merged on the cutoff or later is not considered')` (`mergedAt: '2026-12-11T00:00:00Z'` → `closingPull` null); `test('AC2.2: an issue with no merged pull is not considered')` (`mergedAt: null` → null, and a pull in `other/repo` → null); `test('AC7.1: two merged pulls — the later one before the cutoff')` (pulls merged 2026-12-05 and 2026-12-08 → the 12-08 one; adding one merged 2026-12-12 changes nothing); `test('readPage passes the cursor and parses pageInfo')` with a fake `gh` recording argv.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/engine-replay-score/build-set.test.js`
Expected: FAIL with "closingPull is not a function"

- [ ] **Step 3: Implement** the Produces list. A `gh` throw or unparsable JSON propagates as an `Error` whose message starts `the GitHub read failed:` (Task 4 maps it to exit 1).

- [ ] **Step 4: Run** — same command → PASS.

- [ ] **Step 5: Commit** — message `Read the replay set's medium candidates from GitHub (#7007)`.

### Task 3: Base, diff and check 3 from git

**Role:** integration

**Files:**
- Modify: `tools/engine-replay-score/build-set.js`
- Test: `tests/engine-replay-score/build-set.test.js`

**Interfaces:**
- Produces: `gitItem({ git, oid }) -> { base: string | null, diff: string | null, files: string[] }` — `git(args) -> stdout` run in the checkout; `git cat-file -e <oid>^{commit}` failing throws (`the git read failed: …`); `git rev-parse --verify --quiet <oid>^1` empty or failing → `base: null`; else `diff` = `git diff --no-renames --no-ext-diff --no-color <base> <oid>` and `files = mergedFilesOf(diff)` (from `replay-set.js`). `baseCanRun({ git, base }) -> null | string` (the why): existence through `git ls-tree <base> -- <path>` (a `blob` line exists; empty output missing), reads through `git show <base>:<path>`. Whys, exactly: `the project card is missing at the base`, `the project card does not parse at the base`, `the project card has no tests.affected at the base`, `{path} is missing at the base`, `tools/run-tests.js has no --exclude-from at the base`; `base === null` → `the merge commit has no parent`.

- [ ] **Step 1: Write the failing tests** with a fixture repository (`scratchDir` from `tests/helpers/tmp-dir`, `initRepo` from `tests/helpers/git-fixtures.js`, commits with inline `-c` identity): `test('AC6.1: both --exclude-from files present passes; b.txt missing fails naming b.txt')` (card `tests:\n  affected: npm test -- --exclude-from a.txt --exclude-from b.txt` → null, then a base without `b.txt` → `'b.txt is missing at the base'`); `test('AC6.2: a card with no tests.affected fails')`; `test('AC6.3: a command with no --exclude-from passes')` (no `tools/run-tests.js` needed); `test('AC7.2: a squash-merged item\'s base is its only parent')` (`gitItem` base equals `git rev-parse <oid>^`); `test('the merge commit has no parent')` (root commit → base null and `baseCanRun` gives that why); `test('a rename lists both names')`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/engine-replay-score/build-set.test.js`
Expected: FAIL with "gitItem is not a function"

- [ ] **Step 3: Implement** the Produces list.

- [ ] **Step 4: Run** → PASS.

- [ ] **Step 5: Commit** — message `Read each replay item's base, diff and test-command check from git (#7007)`.

### Task 4: Build the set — selection, folder writes, rule.json and the list

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/build-set.js`
- Test: `tests/engine-replay-score/build-set.test.js`

**Interfaces:**
- Consumes: Tasks 1-3 (`pathRowsOf`, `testsTouched`, `ROW_WORDS`, `readPage`, `candidatesIn`, `cutoffOf`, `gitItem`, `baseCanRun`), `keyFilesOf` (`door.js`), `parseProjectCard` (`plugin/bin/lib/engine/shapes.js`), `scoredFiles` (`stamp.js`).
- Produces: `buildSet({ setDir, before, count, gh, git, root, now, fs }) -> { code: 0|1, chosen: Row[], leftOut: Left[], error: string|null }`, `Row = { number, mergedAt, pull: number /* candidate.pull.number */, keyFiles: number, tests: number, outcome: 'written'|'kept' }`, `Left = { number, why }`; `writeItem({ setDir, number, files: { 'issue.md', base, 'merged.diff', size }, fs }) -> 'written'|'kept'`; `renderList({ before, count, chosen, leftOut }) -> string`. `fs` defaults to `node:fs`. The screen paths come from one `gh(['api', \`repos/${REPO}/contents/.claude-tweaks/project-card.yml\`, '-H', 'Accept: application/vnd.github.raw'])` read per run, parsed with `parseProjectCard`. Any failure of that read or parse (a gh error, a 404 for a missing card, a card that does not parse — `screens` is a required key) returns `code` 1 with `error` `the project card at main could not be read: {message}` before any folder or `rule.json` is written (the spec's exit 1 for a failed gh read).

Selection loop (not determined by the signatures): read pages until `hasNextPage` is false, collecting every page's candidates (deduplicated by issue number); sort them by `pull.mergedAt` descending (ties: higher issue number first); take them in that order through the four checks until `count` qualify, and stop there (no git read for a later candidate). A failed check 4 is a left-out item (`its folder could not be written: {message}`) and sets `code` 1 even when `count` others qualify. A left-out item is listed only when processed, so with `count` found every listed one is newer than the last chosen.

The list, byte for byte (two spaces between fields; `kept, already in the set` for a kept folder):

```
the replay set's medium items, by the rule fixed on {before}: {found} of {count} found
  #{n}  merged {YYYY-MM-DD} by #{pull}  key files {k}  tests touched {t}  written
left out, merged after the {count}th item:        (with fewer than count found: "left out:")
  #{n}  {why}
Keep the set under version control: git -C <replay set> add -A, then git -C <replay set> commit
```

Whys: `{ROW_WORDS[row]}: {path}`, `touches no tests`, `its base cannot run the card's test command: {baseCanRun why}`, `its folder could not be written: {message}`. The "left out" header and lines are omitted when nothing was left out. `rule.json` is written (`writeFileAtomic`) after the selection with `run` = `now()`'s UTC date.

- [ ] **Step 1: Write the failing tests** (fake `gh` serving pages from an issue list plus the card read; the Task 3 fixture repository grown to 20 squash commits, each touching `src/x{n}.js` and `tests/x{n}.test.js`; the scored set is this checkout's own, so a fixture item touching `plugin/engine/process.json` is left out as a scored file):
  - `test('AC1.1: 20 medium issues — the 12 newest passing are written in merge order, each with issue.md, base, merged.diff and size medium')`
  - `test('AC3.1: one fixture item per left-out reason is printed with it and the next qualifier takes its place')` — a screen path, a protected path, a scored file, no tests touched, a base missing `tests/sandbox-refused-suites.txt`.
  - `test('AC4.1: readReplaySet reads every written folder with no notRun and mergedFiles equal to the merge\'s changed files')` (compare with `git diff --name-only --no-renames base oid`).
  - `test('AC5.1: each size file holds exactly medium\\n and readReplaySet reads it as medium')`
  - `test('AC9.1: a write failing half way leaves no item folder and no .<n>.tmp')` (`fs` whose `writeFileSync` throws on the third file).
  - `test('AC10.1: rule.json names before, count and the chosen numbers')`
  - `test('AC11.1: 120 issues over two pages, the 12th qualifier on the second page — both pages read, no third read, sorted by merge time across pages, and no git read after the 12th qualifier')` — the fake gh puts the newest merges on page 2 to prove the sort is the tool's own, not the server's.
  - `test('AC12.1, AC12.2: with only 9 qualifying items the code is 1 and the first line reads ... 9 of 12 found')`
  - `test('AC15.1: a second run leaves every existing folder byte-identical and lists it as kept, already in the set')`
  - `test('a stale .<n>.tmp from an earlier run is removed and the item written')`
  - `test('a failed card read (gh error, 404, unparsable card) is code 1, names the card, and writes nothing')`

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/engine-replay-score/build-set.test.js`
Expected: FAIL with "buildSet is not a function"

- [ ] **Step 3: Implement** the Produces list and the loop.

- [ ] **Step 4: Run** → PASS.

- [ ] **Step 5: Commit** — message `Build the replay set's medium items and print the list (#7007)`.

### Task 5: The CLI

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tools/engine-replay-set.js`
- Test: `tests/engine-replay-score/build-set.test.js`

**Interfaces:**
- Consumes: `buildSet`, `renderList` (Task 4), `scrubOf` (`score-item.js`).
- Produces: `run(argv, deps) -> number` and `realDeps` (`gh`, `git` (cwd `root`), `stdout`, `stderr`, `root` (the checkout: `git rev-parse --show-toplevel` of the file's own directory), `now`, `cwd`, `homeDir`); entry `if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);`. Usage line: `usage: node tools/engine-replay-set.js <the replay set> [--before YYYY-MM-DD] [--count N]`.

The set path is resolved against `deps.cwd()`, then its real path (or, when it does not exist yet, its nearest existing parent's real path joined with the rest) is compared with the checkout's real path: equal or inside → exit 2 `the replay set must be outside this checkout`, nothing created. An existing `rule.json` whose `before` or `count` differ → exit 2 `this set was built by another rule ({before}, {count}): a rule change means a fresh replay set`. Otherwise create the set folder (`mkdir -p`), call `buildSet`, print `renderList` through `scrubOf({ replayDir, home, root })` on stdout; an `error` prints scrubbed on stderr. Exit = `buildSet`'s code.

- [ ] **Step 1: Write the failing tests**: `test('AC8.1: --before 2026-12-11T10:00 is exit 2 with the usage line')`, `test('AC8.2: --count 0 is exit 2')` (also `--count 1.5`, `--count x`, an unknown flag, a missing path); `test('AC13.1: a replay set path inside this checkout is exit 2 and writes nothing')` (relative and through a symlink into the checkout); `test('AC14.1: nothing printed holds the replay set path, the home folder or the checkout')` (a gh failure message carrying all three → `<replay set>`, `~`, `<checkout>`); `test('another rule in rule.json is exit 2 and writes nothing; the same rule rewrites rule.json with this run\'s date and chosen numbers and leaves every item folder byte-identical')`; one `spawnCli` smoke test of the script entry with `--count 0` → exit 2.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/engine-replay-score/build-set.test.js`
Expected: FAIL with "Cannot find module '../../tools/engine-replay-set'"

- [ ] **Step 3: Implement** `run` and `realDeps` (runners copied from `tools/engine-baseline.js`: `ghOptions`, `windowsHide: true`, `GH_TIMEOUT_MS`).

- [ ] **Step 4: Run** — `node tools/run-tests.js tests/engine-replay-score/build-set.test.js` → PASS.

- [ ] **Step 5: Commit** — message `Add tools/engine-replay-set.js — the replay set's medium items CLI (#7007)`.

### Task 6: The setup guide, the journey, and one real run

**Role:** integration

**Files:**
- Modify: `docs/engine-setup.md` (section "Scoring the briefs on the replay set")
- Modify: `docs/journeys/score-the-briefs-on-the-replay-set-6390.md` (step 2's item-folder sentence)
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js` (run; edit only if it pins the section)

- [ ] **Step 1: Run the tool once against GitHub** (the record's build-time assumption): `node tools/engine-replay-set.js "$TMPDIR/replay-set-probe"` after `git fetch origin main`; save stdout and the exit code to `$PIPELINE_RUN_DIR/evidence/real-run.txt` and log one `AC evidence` decision with the found count. Fewer than 12 is not a code change (the maintainer decides, order of arrival step 7): record the count in the ledger as an `ops` row. Delete the probe folder afterwards.
- [ ] **Step 2: Edit `docs/engine-setup.md`**: after the paragraph's item-folder sentence, say the set is one git repository in the maintainer's own workspace, outside both repositories; the 17 small items and the 12 medium items live in it; an item folder may hold a `size` file (`medium`), and a folder without one is a small item; every change to the set is committed there; `node tools/engine-replay-set.js {replay set}` builds the medium items by the rule fixed on 2026-12-11 (its `--before`/`--count` defaults), never rewrites a folder, writes `rule.json`, and he reads its list before the first score.
- [ ] **Step 3: Edit the journey** step 2: one sentence that the medium items' folders, `size` file included, are built by `node tools/engine-replay-set.js` (`docs/engine-setup.md`).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/engine-setup-doc.test.js` → PASS.
- [ ] **Step 5: Commit** — `git add docs/engine-setup.md docs/journeys/score-the-briefs-on-the-replay-set-6390.md`, message `Document how the replay set is kept and built (#7007)`.
