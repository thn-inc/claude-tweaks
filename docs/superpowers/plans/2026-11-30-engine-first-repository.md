# Engine First Repository Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Set up claude-tweaks as the engine's first repository: its project card (`engine: off`), the guarded list copied into `merge-sensitive-paths`, two short worker convention documents tied by hash to their long sources, the v6 baseline script, and the written setup steps the maintainer carries out by hand.

**Architecture:** Two committed config files (`.claude-tweaks/project-card.yml`, one new line in `.claude-tweaks/policy.yml`) checked against each other and against v6's own glob matcher; a small `plugin/bin/lib/engine/conventions.js` check (size limit + source hash) that the test and, later, `engine status` both call; `plugin/bin/lib/engine/baseline.js`, a `run(argv, deps)` module the maintainer runs once, reading the run-directory archive, session transcripts (through `plugin/bin/lib/timing/transcript.js`) and `gh`, and writing `baseline.json` into the engine's folder (never committed); plain documents under `docs/`.

**Tech Stack:** Node 18+ CommonJS, `node --test`, `gh` CLI through an injectable runner.

**Spec:** `.claude-tweaks/pipelines/2026-11-30T183537-record-6389/work/6389-spec.md` (record #6389). Design folder: `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/` (`storyboard.md` sections 1 and 15).

Scope keywords: checkConventions, computeBaseline, validateBaseline

Waived plugin/bin/lib/policy-schema.js: read only — the `merge-sensitive-paths` key and its list type already exist there; this change adds a value in `.claude-tweaks/policy.yml`, not a key.
Waived plugin/bin/engine.js: a guarded glob only; the file does not exist yet and no task creates it.
Waived docs/skill-authoring.md: read only — the source `docs/workers/skill-text.md` is written from.
Waived docs/hooks.md: read only — the source `docs/workers/hooks.md` is written from.

## Global Constraints

- The card ships `engine: off`; `merge-grants-from: 9999-12-31` (a date later than any grant can be, so every grant to merge is asked at Merge until the loop is switched on).
- Guarded globs, exactly these nine, in this order, on both lists: `.github/**`, `.claude-tweaks/policy.yml`, `.claude-tweaks/project-card.yml`, `CLAUDE.md`, `.claude/**`, `plugin/bin/engine.js`, `plugin/bin/lib/engine/**`, `plugin/engine/**`, `docs/workers/**`.
- `merge-sensitive-paths` goes into `.claude-tweaks/policy.yml` as ONE line of comma-separated globs (the flat form the policy reader takes for a list), placed directly below `express-lane: true` with the other merge-safety keys. Change no other line of that file: the part "End the period and delete the v6 driver on keep" (#6395) edits other lines of it.
- `tests.affected: npm test`, `tests.full: ci`, `ci.workflow: test.yml`, `ci.job: test`, `ci.starts-on: pull-request`, `screens: []` (this repository has no screens).
- `conventions`: `plugin/skills/**` → `docs/workers/skill-text.md` (written from `docs/skill-authoring.md`); `plugin/bin/lib/hooks/**` → `docs/workers/hooks.md` (written from `docs/hooks.md`).
- Each short document's first line is exactly `Source: {long document path} sha256 {hex}`, the hex being the SHA-256 of the whole long file with `\r\n` normalised to `\n`.
- The `convention` limit is the process data's `material.convention` (16,000 characters, `plugin/engine/process.json`), checked as the largest sum over any combination of documents the card's `conventions` can hand to one item: one item can touch paths under every mapping, so that is the sum of all distinct `read` documents. Characters are counted on the `\n`-normalised text.
- Public repository: nothing written names a local path, an account, an e-mail address, a machine or a person. The setup steps describe roles only.
- `baseline.json` is written once, into the engine's folder on the maintainer's machine (`$CLAUDE_TWEAKS_ENGINE_DIR`, else `~/.claude-tweaks/engine`, the same override #6384's `engineDir` uses); it is never committed. Its tests build their own fixture transcripts.
- No change to `plugin/bin/lib/engine/shapes.js` or `plugin/engine/examples/`: `baseline.json` is read only by this repository's `engine report`, so its validator lives in `baseline.js`, and the shared shapes another repository copies stay untouched (`versioned-contract-release-fixture` therefore does not apply).
- No change to v6 skills, queue pull, merge check or driver.
- Governing skill `gh-api-module-pattern` (baseline.js shells out to `gh`), quoted: "The module takes `runner(args)`, invoked as if `gh ${args.join(' ')}`, returning stdout; a throw is a failed call. Export `defaultRunner` = `execFileSync('gh', args, ghOptions(args, { encoding: 'utf8', windowsHide: true }))` — always an argv array, never a shell string (no injection surface, no quoting bugs)." and "**Every real spawn passes `windowsHide: true` in a form `tests/windows-hide-spawn-conformance.test.js` can see.** The scan reads each `child_process` call's own argument text: it accepts a literal `windowsHide` key there, or a bare identifier as the whole options argument whose own `const X = { … }` literal names it". `ghOptions` is `plugin/bin/lib/repo-resolve.js`'s.
- Governing skill `windows-checkout-test-parity`: the hash and the character count normalise `\r\n` to `\n`, and a test builds the CRLF input from the LF text (Task 2).
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- Characterization (project-maturity `established`): "For any task modifying pre-existing behavior, write a full characterization test covering edge cases before changing it — published or external consumers may depend on them." The one pre-existing behavior touched is v6's reading of `merge-sensitive-paths`; Task 1's matcher test is that characterization.

## Review Focus

1. A `\r\n` checkout of a long document must hash the same as the `\n` one, or every Windows clone reads every short document as stale — Task 2 test `CRLF long document hashes like LF`.
2. A short document whose first line is missing or malformed must fail with a message naming the file, not pass as "no source" — Task 2 test `a short document with no Source line fails`.
3. A transcript message repeated over several lines (one line per content block) must count once at its largest value, or the baseline triples — Task 3 test `a message split over lines counts once`.
4. A session that served more than one run cannot be split by record, so its runs are left out rather than charged twice — Task 3 test `a session shared by two runs is left out`.
5. Adding `merge-sensitive-paths` changes what v6's express lane and driver read from the real policy file; a test that reads the real file elsewhere may now see the list — the whole suite runs in CI and Task 1's step 6 runs the express and driver suites locally.

---

### Task 1: The project card and `merge-sensitive-paths`

**Role:** integration
**Review risk:** high

**Files:**
- Create: `.claude-tweaks/project-card.yml`
- Modify: `.claude-tweaks/policy.yml` (one new line after line 11, `express-lane: true`)
- Test: `tests/bin-lib/engine/project-card.test.js`

**Interfaces:**
- Consumes: `parseProjectCard(text)`, `validateProjectCard(card) -> { ok, errors }` (`plugin/bin/lib/engine/shapes.js`); `resolveBlastRadiusConfig({ git, readFile, runDir, homeDir }) -> { mergeSensitivePaths }` (`plugin/bin/lib/blast-radius-cli.js`, v6's own reader); `isSensitivePath(path, globs)` (`plugin/bin/lib/issues/blast-radius.js`, v6's matcher).
- Produces: the card file other tasks read (`conventions` entries); a test helper inside the test file, `listsAgree(guarded, sensitive) -> string[]` (empty when the two lists hold the same globs; otherwise one message per glob on one list and not the other).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/project-card.test.js` (repo root via `path.join(__dirname, '..', '..', '..')`):
  - `AC1.1: the card validates against the project-card shape` — `validateProjectCard(parseProjectCard(cardText))` is `{ ok: true, errors: [] }`.
  - `AC6.1: the card says engine: off` — `card.engine === 'off'` and `card['merge-grants-from'] === '9999-12-31'`.
  - `the card names this repository's test command and CI job` — `card.tests` deep-equals `{ affected: 'npm test', full: 'ci' }`; `card.ci` deep-equals `{ workflow: 'test.yml', job: 'test', 'starts-on': 'pull-request' }`; `.github/workflows/test.yml` exists and has a line matching `/^  test:\s*$/m` under `jobs:`; its `on:` block names `pull_request`; `card.screens` deep-equals `[]`.
  - `the guarded list is the nine engine globs` — `card.guarded` deep-equals the nine globs of Global Constraints, in order.
  - `AC2.1: every guarded path is in merge-sensitive-paths, and the settings file and the card are on both lists` — read the real `.claude-tweaks/policy.yml` through `resolveBlastRadiusConfig({ git: () => ROOT + '\n', readFile: (p) => (p.endsWith(path.join('.claude-tweaks', 'policy.yml')) ? fs.readFileSync(POLICY, 'utf8') : null), runDir: null, env: { HOME: tmpHome }, homeDir: tmpHome })` (`tmpHome` an empty temp dir and an env with no factory-policy variables, so no machine policy layer leaks in); `listsAgree(card.guarded, out.mergeSensitivePaths)` deep-equals `[]`; both lists include `.claude-tweaks/policy.yml` and `.claude-tweaks/project-card.yml`.
  - `AC2.1 control: a list missing one glob does not agree` — `listsAgree(card.guarded, out.mergeSensitivePaths.slice(1))` returns exactly one message naming `.github/**`; and with an extra `docs/**` on the sensitive side, one message naming `docs/**`.
  - `v6's matcher reads the card's globs` — `isSensitivePath(p, out.mergeSensitivePaths)` is `true` for `.github/workflows/test.yml`, `.claude-tweaks/policy.yml`, `.claude-tweaks/project-card.yml`, `CLAUDE.md`, `.claude/settings.json`, `plugin/bin/engine.js`, `plugin/bin/lib/engine/shapes.js`, `plugin/engine/process.json`, `plugin/engine/examples/weights.json`, `docs/workers/hooks.md`; `false` for `plugin/skills/flow/SKILL.md`, `docs/hooks.md`, `plugin/bin/lib/engine.js`, `plugin/bin/engine.json`, `docs/CLAUDE.md`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/project-card.test.js` — Expected: FAIL (the card file does not exist; `ENOENT`).
- [ ] **Step 3: Write `.claude-tweaks/project-card.yml`** in the example's layout (`plugin/engine/examples/project-card.yml`), with the values of Global Constraints and one comment per section as the example has; `merge-grants-from` carries a comment saying it is set to the day the loop is switched on. Only the subset `parseProjectCard` reads: two-space indents, no flow maps, `[]` the only inline list.
- [ ] **Step 4: Add the one line** after `express-lane: true` in `.claude-tweaks/policy.yml`, preceded by one comment line in the file's style (`# merge-sensitive-paths (#6389): the project card's guarded list and the settings file itself; v6's merge check stops for a human on these. The card holds the list: change both together.`), then `merge-sensitive-paths: .github/**, .claude-tweaks/policy.yml, .claude-tweaks/project-card.yml, CLAUDE.md, .claude/**, plugin/bin/engine.js, plugin/bin/lib/engine/**, plugin/engine/**, docs/workers/**`.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/project-card.test.js` — Expected: PASS, every test.
- [ ] **Step 6: Run** `node --test tests/bin-lib/express/ tests/bin-lib/driver/ tests/bin-lib/engine/` — Expected: no failure (these suites read the same key; a failure here is a test reading the real policy file — report it, do not widen the change).
- [ ] **Step 7: Commit** `git add .claude-tweaks/project-card.yml .claude-tweaks/policy.yml tests/bin-lib/engine/project-card.test.js` then `git commit -m "Add the engine's project card for this repository — engine off, guarded list copied to merge-sensitive-paths (refs #6389)"`.

### Task 2: Short convention documents and their check

**Role:** judgment

**Files:**
- Create: `plugin/bin/lib/engine/conventions.js`
- Create: `docs/workers/skill-text.md`
- Create: `docs/workers/hooks.md`
- Test: `tests/bin-lib/engine/conventions.test.js`

**Interfaces:**
- Consumes: the card (Task 1); `parseProjectCard` and `loadProcess()` (`plugin/bin/lib/engine/shapes.js`).
- Produces (exported from `conventions.js`, for this test and for #6388's `engine status`):
  - `SOURCE_LINE = /^Source: (\S+) sha256 ([0-9a-f]{64})$/`
  - `normalise(text: string) -> string` — drops a leading `\uFEFF`, turns `\r\n` into `\n`.
  - `sourceHash(text: string) -> string` — hex SHA-256 of `normalise(text)`.
  - `conventionLimit(proc = loadProcess()) -> number` — the largest `material.convention` over the process's worker steps (16000 today).
  - `checkConventions({ root: string, card: object, limit?: number }) -> { ok: boolean, total: number, limit: number, documents: [{ read, chars, source, hash, stale }], errors: string[] }` — for each distinct `card.conventions[].read`: the file exists; `chars` = `normalise(text).length`; the first line matches `SOURCE_LINE`; the named source exists; `stale` = its `sourceHash` differs from the line's hash. Errors, one per fault, each naming the short document: missing file; no `Source:` line; missing source; stale (message: `{read} was written from {source}, which has changed since: read {source} again, update {read}, then set its Source line's hash to {current hash}`); `total` over `limit` (message names every document with its `chars`, the total and the limit).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/conventions.test.js`. Put the positive assertions in one function `assertConventionsPass(root, card)` that every control also calls:
  - `AC3.1: each short convention document is within the convention limit and its hash test passes` — `checkConventions({ root: ROOT, card })` on the real repository and card: `ok === true`, `errors` empty, `limit === 16000`, `total <= 16000`, and each `documents[].stale === false`.
  - `the card's conventions name existing short documents written from the long ones` — `docs/workers/skill-text.md`'s source is `docs/skill-authoring.md`, `docs/workers/hooks.md`'s is `docs/hooks.md`.
  - `AC3.2: editing the long document makes the test fail` — copy the repo's two short and two long documents and the card into a temp root (same relative paths), append one line to the temp `docs/hooks.md`; `assert.throws(() => assertConventionsPass(tmp, card))`, and `checkConventions` there returns one error that names `docs/workers/hooks.md` and contains `read docs/hooks.md again`.
  - `CRLF long document hashes like LF` — `sourceHash(lf.replace(/\n/g, '\r\n')) === sourceHash(lf)` for the real `docs/hooks.md` text; and the temp root with its long documents rewritten to CRLF still passes `assertConventionsPass`.
  - `a short document with no Source line fails` — temp root with the first line of `skill-text.md` removed: an error naming `docs/workers/skill-text.md`.
  - `over the limit names the documents` — `checkConventions({ root: ROOT, card, limit: 100 })` has `ok === false` and one error naming both documents and `100`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/conventions.test.js` — Expected: FAIL (`Cannot find module '.../conventions'`).
- [ ] **Step 3: Implement `plugin/bin/lib/engine/conventions.js`** with the interface above (`node:crypto` `createHash('sha256')`; a header comment saying why the short documents exist and that `engine status` reads the same check).
- [ ] **Step 4: Write `docs/workers/skill-text.md`** from `docs/skill-authoring.md` (read it whole) and **`docs/workers/hooks.md`** from `docs/hooks.md` (read it whole). Each: first line `Source: docs/{name}.md sha256 {sourceHash of the long file}`; then the rules a worker changing files under that mapping must follow and could otherwise break — imperative, one rule per line, no history or incident narrative, nothing a worker cannot act on. Budget: `skill-text.md` at most 9,000 characters, `hooks.md` at most 6,500, so the pair stays under 16,000 with room for a later edit. `skill-text.md` covers at least: SKILL.md structure and frontmatter, the fully-qualified `/claude-tweaks:{skill}` form in instruction text, the Read-limit rail (`RAIL_BYTES`), stating a skill relationship once in `docs/skill-graph.md`, and the interaction-style directive. `hooks.md` covers at least: one dispatcher (`hooks.sh` → `hooks.js <event>`, one module per event in `plugin/bin/lib/hooks/`), the never-break-a-session invariant (fail open, never throw out of a hook), run-dir resolution anchored to the main checkout, and the tiered posture. Name no local path, account or person.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/conventions.test.js` — Expected: PASS.
- [ ] **Step 6: Commit** `git add plugin/bin/lib/engine/conventions.js docs/workers/skill-text.md docs/workers/hooks.md tests/bin-lib/engine/conventions.test.js` then `git commit -m "Add the short worker convention documents and their size and hash check (refs #6389)"`.

### Task 3: The v6 baseline

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/baseline.js` (the pure logic; loads no `child_process`)
- Create: `tools/engine-baseline.js` (the maintainer's command line: `run(argv, deps)`, `defaultRunner`, the git seam, the file write)
- Test: `tests/bin-lib/engine/baseline.test.js`

Build-time ruling (split): `tests/bin-lib/engine/spawn-scan.test.js` (#6383) allows only `worker.js` under `plugin/bin/lib/engine/` to start a process, so every start goes through the sandbox guard. `baseline.js` therefore takes its `gh` and `git` runners as parameters and loads no `child_process`; the command line that supplies the real runners lives in `tools/engine-baseline.js`, beside #6383's other maintainer-run engine scripts (`tools/engine-measure.js`). `run`, `defaultRunner` and the git seam below are `tools/engine-baseline.js`'s exports; every other export stays in `baseline.js`.

**Interfaces:**
- Consumes: `readUsage(filePath) -> Promise<rows>` (rows carry `messageId`, `model`, `inputTokens`, `outputTokens`, `cacheRead`, `cacheCreate`; one row per message carries that message's largest values, later rows of the same id are zeroed), `subagentsDirFor(transcriptPath)`, `locateTranscripts({ sessionId, configDir })` (`plugin/bin/lib/timing/transcript.js`); `validateWeights(obj)`, `WEIGHT_MODELS`, `TOKEN_KINDS` (`shapes.js`); `ghOptions` (`plugin/bin/lib/repo-resolve.js`); `writeFileAtomic` or the module's equivalent export (`plugin/bin/lib/atomic-write.js` — use what it exports).
- Produces (exported): `RULE` (the counting rule as one fixed sentence: "The thirty most recently merged size:low records that v6's session lane built one record to a run, each run's session serving that run alone, ordered by their pull request's merge time; tokens by kind and model from the session transcript and its subagent transcripts, the largest value per message, weighted per million tokens with weights.json; tokens of a model weights.json has no entry for are listed but add no points; the median of the records' points."), `MAX_RECORDS = 30`, `THIN_BELOW = 10`, `selectRuns({ archiveDir, fsImpl? }) -> [{ runId, record, sessionId, pr }]`, `familyOf(modelId) -> 'opus' | 'sonnet' | null`, `tokensOf(paths: string[]) -> Promise<{ [modelKey]: { input, output, cacheWrite, cacheRead } }>` (`modelKey` is the family, or the model id itself when `familyOf` returns `null`), `pointsOf(tokens, weights) -> number`, `median(numbers) -> number | null`, `computeBaseline({ archiveDir, configDirs, weights, runner, now }) -> Promise<baseline>`, `validateBaseline(obj) -> { ok, errors }`, `run(argv, deps) -> Promise<number>`, `defaultRunner`. `baseline` is `{ v: 1, median, records: [{ record, pr, mergedAt, runId, sessionId, points, tokens, unweighted }], date, rule, weights, thin, skipped: [{ record, reason }] }`; `unweighted` lists the model keys of `tokens` that added no points (empty when none); `date` is `now` as `YYYY-MM-DD`, `weights` the weights file's `measured`.

Selection, in this order: `selectRuns` keeps archive directories named `/^\d{4}-\d{2}-\d{2}T\d{6}-record-(\d+)$/` (one record, not `-standalone`), whose `manifest.json` `lane` is not `driver` (an absent manifest passes), whose `run-state.json` names a session (`sessionId`, else `owner.sessionId`) and a `pr.number`, and whose session id appears in no other kept-shape directory of the archive (a session shared by two runs cannot be split by record). `computeBaseline` takes each of those: a transcript must exist under one of `configDirs` (`locateTranscripts`); then `gh pr view {pr} --json state,mergedAt,closingIssuesReferences` must say `MERGED` and list the record among its closing issues, and `gh issue view {record} --json labels,state` must carry `size:low` and be `CLOSED`; the qualifying records are ordered by `mergedAt`, newest first, and the first `MAX_RECORDS` are kept; tokens are read from the main transcript plus every `agent-*.jsonl` under its subagents directory, walked recursively (workflow-dispatched agents sit at `subagents/workflows/{id}/agent-*.jsonl`); `pointsOf` sums `tokens[family][kind] / 1e6 * weights[family][kind]` over the model keys the weights file has an entry for, and every other key goes to the record's `unweighted`; a failed `gh` call goes to `skipped` with reason `gh-failed`. `thin` is `records.length < THIN_BELOW`; `median` is `null` with no records.

`run` flags: `--archive <dir>` (default: the main checkout's `.claude-tweaks/pipelines/archive`, the main checkout being the parent of `git rev-parse --path-format=absolute --git-common-dir` run in the cwd through the same injectable seam, so a run from a linked worktree reads the real archive and never a shadow, `[IL-127]`), `--config-dir <dir>` (repeatable; default `$CLAUDE_CONFIG_DIR`, else `~/.claude`), `--engine-dir <dir>` (default `$CLAUDE_TWEAKS_ENGINE_DIR`, else `~/.claude-tweaks/engine`). Exit 1 with one stderr line when `{engine-dir}/weights.json` is missing (`weights.json not found in {dir}: the maintainer writes it from the token measurement (docs/engine-setup.md); run again after`) or fails `validateWeights`; exit 2 on a bad flag; else write `{engine-dir}/baseline.json` atomically, print one line `baseline: {median} over {n} records{, thin} -> {file}`, exit 0. The file ends with `if (require.main === module)` calling `run(process.argv.slice(2), {})` and setting `process.exitCode`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/baseline.test.js`. A fixture helper builds a temp archive (run dirs with `run-state.json`, optional `manifest.json`) and a temp config dir (`projects/{slug}/{sessionId}.jsonl` and `projects/{slug}/{sessionId}/subagents/agent-a.jsonl`, lines shaped like real transcript assistant lines: `{ timestamp, type: 'assistant', message: { id, role: 'assistant', model, usage: { input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens } } }`), and a fake `runner(args)` answering `pr view` and `issue view` from a table. Weights: `plugin/engine/examples/weights.json`.
  - `AC4.1: baseline.json names its records, date and counting rule, and is marked thin with fewer than ten records` — `run(['--archive', A, '--config-dir', C, '--engine-dir', E], { runner, now })` with 3 qualifying records exits 0; the written file passes `validateBaseline`, lists the 3 records, `date` equals `now`'s day, `rule === RULE`, `thin === true`.
  - `AC4.1: ten records are not thin` — 10 qualifying records: `thin === false`, `records.length === 10`; 31 qualifying: `records.length === 30`, ordered by `mergedAt` newest first, and the one left out is the earliest merged even when its run id is the newest.
  - `a message split over lines counts once` — one message id on three lines with usage growing to `{ input: 5, output: 300, cacheWrite: 1000, cacheRead: 2000 }` gives exactly those tokens, not their sum.
  - `subagent transcripts count with the session` — tokens in `agent-a.jsonl` and in a nested `subagents/workflows/w1/agent-b.jsonl` both add to the record's tokens.
  - `the default archive is the main checkout's` — with a fake git seam answering `--git-common-dir` with `{main}/.git` and no `--archive` flag, `run` reads `{main}/.claude-tweaks/pipelines/archive`.
  - `points are tokens weighted per million` — one opus message of 1,000,000 output tokens is `1.35` points with the example weights; the median of `[1, 3, 2]` is `2`, of `[1, 2, 3, 4]` is `2.5`.
  - `a session shared by two runs is left out` — two run dirs with one session id: neither is selected.
  - `a driver-lane run, a standalone run and a multi-record run are left out` — `lane: driver`, `…-record-7-standalone`, `…-spec-7-8`: none selected.
  - `a record not merged by its pull request, or not size:low, is left out` — `state: CLOSED` PR, a PR whose closing issues omit the record, an issue without `size:low`: none selected.
  - `an unweighted model's tokens are listed and add no points` — a record with one opus message and one `claude-haiku-5-5` message stays in `records`; its `tokens` hold both keys, its `unweighted` is `['claude-haiku-5-5']`, and its `points` equal the opus message's alone.
  - `no weights file stops with a message` — exit 1, stderr names `weights.json` and `docs/engine-setup.md`, no `baseline.json` written.
  - `validateBaseline rejects a thin flag that disagrees with the count` — `{ ...valid, thin: false }` with 3 records: `ok === false`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/baseline.test.js` — Expected: FAIL (`Cannot find module '.../baseline'`).
- [ ] **Step 3: Implement `plugin/bin/lib/engine/baseline.js`** per the interface and selection rules above. Header comment: what it counts, that it is run once by the maintainer, that `baseline.json` is not committed, and that its tests use fixture transcripts.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/baseline.test.js` — Expected: PASS.
- [ ] **Step 5: Real-input run (scratch, recorded).** Copy `plugin/engine/examples/weights.json` into a fresh temp engine dir, then run against the main checkout's real archive: `node tools/engine-baseline.js --archive "{main checkout}/.claude-tweaks/pipelines/archive" --engine-dir "{temp dir}"`. Expected: exit 0 and a `baseline:` line; the pre-plan probe found 11 single-record, solo-session, merged `size:low` runs with a transcript, so expect about 11 records before the `gh` filter. `mkdir -p "$PIPELINE_RUN_DIR/evidence"`, write the printed line, the file's `records`/`skipped` counts and how many records carry a non-empty `unweighted` to `$PIPELINE_RUN_DIR/evidence/baseline-real-run.txt` with a Bash redirect, and log one `AUTO` "AC evidence" line for AC4.1 with `log-decision.js --text-file`. If the counts differ from the probe by more than the `gh` filter explains, stop and report. Never commit the written `baseline.json`.
- [ ] **Step 6: Commit** `git add plugin/bin/lib/engine/baseline.js tools/engine-baseline.js tests/bin-lib/engine/baseline.test.js` then `git commit -m "Add the v6 baseline script the maintainer runs once (refs #6389)"`.

### Task 4: The setup steps, and the registries

**Role:** integration

**Files:**
- Create: `docs/engine-setup.md`
- Modify: `docs/REGISTRY.md` (two rows, after the `docs/engine-setup-measurements.md` row)
- Modify: `docs/plugin-structure.md` (the `plugin/bin/lib/engine/` entry at line 158: add `conventions.js` and `baseline.js`)
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks at run time; the document names Task 3's command and Task 1's card keys.
- Produces: `scanForPersonal(text: string) -> string[]` inside the test file — one message per hit for a local path (`/\/(?:Users|home)\/[^\s/`]+/`, `/[A-Za-z]:\\\\Users\\\\/`), an e-mail address (`/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]+/`), an `@`-account (`/(?:^|[\s(])@[A-Za-z0-9][A-Za-z0-9-]*/m`), and a `.local` host name (`/\b[\w-]+\.local\b/`).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/engine-setup-doc.test.js`:
  - `AC5.1: the setup steps name no person, account or machine` — `scanForPersonal(text of docs/engine-setup.md)` deep-equals `[]`.
  - `AC5.1 control: each personal shape is caught` — the same function, over the document's text with one line appended per shape (`/Users/someone/x`, `C:\\Users\\someone`, `name@example.com`, `@someone`, `host.local`), returns one message per appended line (five).
  - `the setup steps cover the identity, the weights file, the baseline and switching on` — the document has the four headings `## The engine's GitHub identity`, `## The weights file`, `## The baseline`, `## Switching the loop on`, and names `engine: on`, `merge-grants-from`, `weights.json`, `tools/engine-baseline.js`, `write` and `admin`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/engine-setup-doc.test.js` — Expected: FAIL (`ENOENT` on `docs/engine-setup.md`).
- [ ] **Step 3: Write `docs/engine-setup.md`**: the steps the maintainer carries out by hand, by role. The identity: a bot account or an app with write access to the repository and no admin rights, no organisation scope; its credential kept in the machine's keychain, never in a file in a repository; how to verify the permission (the collaborator permission GitHub shows for the identity reads `write`, e.g. `gh api repos/{owner}/{repo}/collaborators/{identity}/permission --jq .permission`). The weights file: the maintainer writes `weights.json` into the engine's folder from the token measurement (`docs/engine-setup-measurements.md`), in the shape of `plugin/engine/examples/weights.json`. The baseline: run `node tools/engine-baseline.js` once before the engine's first item (from the main checkout or any worktree of it; `--archive`, `--config-dir` once per account's Claude config folder, and `--engine-dir` override the defaults), what it reads and writes, that a result of fewer than ten records is thin, that `baseline.json` is not committed. Switching the loop on: set `engine: on` and `merge-grants-from` to that day in `.claude-tweaks/project-card.yml`, through a pull request a human merges (the card is guarded). Placeholders in braces only.
- [ ] **Step 4: Add the registry rows** to `docs/REGISTRY.md`: `| docs/workers/*.md | Short convention documents handed to an engine worker, each written from a long document whose hash its first line carries (#6389) | `docs/skill-authoring.md`, `docs/hooks.md`, `.claude-tweaks/project-card.yml` |` and `| docs/engine-setup.md | The setup steps the maintainer carries out by hand for the engine: its GitHub identity, the weights file, the baseline, switching the loop on (#6389) | `plugin/bin/lib/engine/baseline.js`, `tools/engine-baseline.js`, `.claude-tweaks/project-card.yml` |`. In `docs/plugin-structure.md`'s `plugin/bin/lib/engine/` entry, add `conventions.js` (the short convention documents' size and hash check, read by the test and by `engine status`) and `baseline.js` (the v6 baseline's counting, run once by the maintainer through `tools/engine-baseline.js`, which writes `baseline.json` into the engine's folder); and add `tools/engine-baseline.js` where that file lists the other `tools/engine-*.js` scripts.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/engine-setup-doc.test.js` — Expected: PASS. Then `npm test > "$PIPELINE_RUN_DIR/evidence/npm-test-task4.txt" 2>&1` — Expected: exit 0 (impact-selected suites, docs registry checks included).
- [ ] **Step 6: Commit** `git add docs/engine-setup.md docs/REGISTRY.md docs/plugin-structure.md tests/bin-lib/engine/engine-setup-doc.test.js` then `git commit -m "Write down the engine's setup steps and register the new documents (refs #6389)"`.

Proof(auth): the engine identity's credential and permission are only described, never created here: `docs/engine-setup.md` states write access with no admin and no organisation scope, keychain storage, and the `collaborators/{identity}/permission` check reading `write`; Task 4's AC5.1 test and its control prove the document carries no local path, e-mail, `@`-account or host name.

## Spec coverage

| Spec item | Task |
|---|---|
| Card with real values, `engine: off` (AC1.1, AC6.1) | 1 |
| Guarded list copied into `merge-sensitive-paths`, both lists compared (AC2.1) | 1 |
| Short convention documents, limit and hash test with proven red (AC3.1, AC3.2) | 2 |
| `baseline.js`, `baseline.json` with records, date, rule, thin (AC4.1) | 3 |
| Setup steps document, scanned (AC5.1) | 4 |
