# Engine Review Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the engine's Review step: one read-only worker reads the item's whole diff with the review brief and the handoff card; its findings are kept in `findings.json`, each routed by code, and its three readings are recorded without holding anything.

**Architecture:** `findings.js` is pure data (parse the reviewer's reply, the diff's hunks, route a pass, read/write the file, the open-findings reader) plus one GitHub write (file an outside defect, idempotent by a body marker). `review.js` mirrors `build.js`: compose the input, check the limits, launch the read-only worker, read its reply. `run-item.js` gains two phases after Test (`review`, `route`) the way Build has `implement` and `checks`: Test passing no longer ends the run; Review passing (`reviewed: true`) does.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's own modules under `plugin/bin/lib/engine/`.

**Spec:** `.claude-tweaks/pipelines/2026-12-01T054203-spec-6385/work/6385-spec.md` (record #6385); design `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/storyboard.md` sections 6 and 7; shapes `docs/engine-files.md`.

Scope keywords: cp.tested, FINDING_STATES, STEPS.AFFECTED

Waived spec paths: `plugin/bin/resolve-profile.js` and `plugin/bin/lib/driver/roles.js` (the Gotcha's assumption, checked at build: tiers resolve through `admit.modelsFor` and `lib/model-profiles/profiles.js`, already stored as `checkpoint.models.read`); `plugin/bin/lib/engine/holds.js` (not in the tree; see Global Constraints)

## Global Constraints

- The readings are a model's and hold nothing: no merge fact, no hold and no routing keyed on `readings`.
- A filed outside defect carries no label at all (no `ready`, no grant); its body carries the reviewer's evidence and the marker.
- Event kinds stay the closed twelve; this part's `held` reasons are only `diff-too-large`, `findings-over-limit`, `ceiling`, `no-valid-card` (plus `third-trip-back` from the shared trip cap); its trip back carries `reason: finding`.
- `plugin/bin/engine.js` is edited by four sibling parts in parallel: edits to it are additive only (one added condition, no line rewritten).
- `plugin/bin/lib/engine/holds.js` does not exist at plan time: the two holds end in a `held` event whose `reason` names the kind and whose `text` is the kind's name (`diff-too-large`, `findings-over-limit`). If #6386 lands on main before this merges, the pre-merge update switches them to `holds.js` and adds the Build→Test→Review→Merge test (spec Gotcha "Built beside the part Merge…").
- Limits come from `plugin/engine/process.json`'s `review.read`: `diff` 60000, `finding` 4000, `earlier-try` 2000, tries 2, turns 30. Limits count characters of serialized text; the open-findings limit counts the open findings' `text` fields only.
- The repository is public: no local path, account name or person name in fixtures, briefs or texts.
- Every `findings.json` written passes `shapes.validateFindings`.

## Review Focus

1. A reviewer reply wrapped in prose or a ```json fence → the JSON object is still found (Task 1 `parseReply` test).
2. A `where` with no line (`src/a.js`), a Windows path, or a path the diff does not touch → routed by the reviewer's answer / forced outside exactly as the spec says (Task 1 `insideOf` tests).
3. An engine killed between creating the issue and writing `filed #N` → the next run finds the issue by its marker and files no second one (Task 2 test).
4. An engine killed after the reviewer's pass was merged into `findings.json` but before the route finished → the pass is not merged twice (Task 5 test).
5. An item tested under the previous release (`tested: true`, `last: test · affected`) → named again, it goes on into Review instead of stopping (Task 4 test).

---

### Task 1: The findings file and routing

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/findings.js`
- Modify: `plugin/bin/lib/engine/shapes.js` (`FINDING_STATES` gains `filing`; `STEPS` gains `READ: 'review.read'`)
- Modify: `docs/engine-files.md` ("Finding states:" line gains `filing`; the `findings.json` path row says the file also carries `pass` (the worker whose reply it holds))
- Modify: `tests/bin-lib/engine/shapes.test.js` (the two pinned lists, near lines 529 and 686)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js` (pins the doc line to `FINDING_STATES`; no change expected)
- Test: `tests/bin-lib/engine/release-compat.test.js` (release-1 examples still pass; no change expected)
- Test: `tests/bin-lib/engine/review.test.js` (new)

**Interfaces:**
- Produces (all in `findings.js`):
  - `FINDINGS_FILE = 'findings.json'`, `MAX_REPLY_BYTES = 64 * 1024`
  - `parseReply(text: string|null, { openIds: string[] }) -> { ok: true, reply: { readings, findings: [{ inside, ship, where, text }], verdicts: { [id]: 'fixed' | 'still open' } } } | { ok: false, why: string }`
  - `hunksOf(diff: string) -> Map<path, Array<[first, last]>>` (new-side line ranges of each hunk, `+++ b/{path}`; a hunk `+c,0` adds no range)
  - `insideOf({ inside, where }, hunks) -> boolean`
  - `mergePass(prev: doc|null, reply, { hunks, worker: string }) -> doc`
  - `openFindings(doc) -> finding[]`, `openSize(doc) -> number` (sum of open `text` lengths)
  - `findingMaterial(doc) -> Array<{ read: string, text: string }>` (`read` = `` `${id} at ${where}` ``; build.js counts `text` only and renders `read` as a heading, so the limit counts the text fields as the spec says)
  - `readFindings(itemDir) -> doc|null`, `writeFindings(itemDir, doc)` (validates with `shapes.validateFindings`, throws on an invalid doc, writes with `files.writeJsonAtomic`)
  - `noOpenFinding(itemDir) -> boolean`

- [ ] **Step 1: Write the failing tests** in `review.test.js`:

```js
test('AC1.1: inside + ship yes is listed', ...)            // mergePass(null, reply{inside:true,ship:true,where:'src/a.js:1'}, {hunks: hunk src/a.js 1-3}) -> state 'listed'
test('AC1.1: inside + ship no is open', ...)               // -> 'open'
test('AC1.1: outside + ship no is filing (filed later)', ...) // -> 'filing'
test('AC1.1: outside + ship yes is listed, inside false', ...) // -> 'listed', inside === false
test('a where outside every changed hunk is forced outside', ...) // reviewer inside:true, where 'src/a.js:40', hunk 1-3 -> inside false, state 'filing' when ship false
test('a where with no usable line is routed by the reviewer', ...) // where 'src/a.js' and where '' -> inside as the reviewer said
test('ids: new findings get f{max+1}; verdicts fixed/still open/omitted/unknown', ...)
  // prev {f1 open, f2 listed}, reply verdicts {f1:'fixed'} -> f1 fixed; {f1:'still open'} -> open; {} -> open; {f9:'fixed'} ignored; new finding id 'f3'
test('readings are replaced by the latest pass; pass.worker is recorded', ...)
test('a later pass reporting an already-filed defect at the same where takes its filed #N state, no second filing', ...)
test('AC3.1: the written file validates against the first part\'s shape, readings included', ...)
  // writeFindings then shapes.validateFindings(readFindings(dir)).ok === true, for a doc holding every state incl. 'filing' and 'filed #12'
test('AC7.1: a yes reading changes no routing', ...)
  // the same findings with readings instruction.yes/sensitive.yes true vs false -> identical states
test('noOpenFinding: false for open, true for listed/fixed/filed #N, false when missing or invalid', ...)
test('parseReply: bare JSON, a ```json fence after prose, and the last fence win; over MAX_REPLY_BYTES, bad readings, non-boolean inside/ship, empty text are invalid', ...)
test('hunksOf: two files, a pure deletion hunk (+c,0) adds no range, a new file', ...)
```

Use the storyboard's section 7 example finding texts for the fixtures. `filing` is a state of the closed vocabulary (`shapes.FINDING_STATES` becomes `['listed', 'open', 'fixed', 'filing']`): only the engine reads `findings.json` (docs/engine-files.md's Paths table), so no other repository's reader changes.

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/review.test.js` — Expected: FAIL (`Cannot find module .../findings`).

- [ ] **Step 3: Implement `findings.js`** to the Interfaces above. `parseReply`: the text inside the last ```` ```json ```` (or ```` ``` ````) fence if any, else the whole text trimmed; `JSON.parse`; `readings` must pass `shapes.validateReadings`; `findings` an array of `{inside: boolean, ship: boolean, where: string, text: non-empty string}` (extra keys ignored, the reviewer's own `id` ignored); `verdicts` optional object, only keys in `openIds` kept, values `fixed` or `still open`. `insideOf`: `where` matching `/^(.+):(\d+)$/` is usable; usable → `inside && hunks.get(canonical path)` has a range holding the line; unusable → `inside`. Paths compared with `canonicalPath` from `../issues/blast-radius` (as build.js does). `mergePass`: copy prev findings; apply verdicts to prev `open` ones; route each new finding (`listed` / `open` / `filing` / `listed`) with `inside` replaced by `insideOf`; a new outside + ship-no finding whose `where` equals the `where` of a finding already `filed #N` (or `filing`) in the doc takes that finding's state instead of `filing`, so one defect seen again on a later pass is never filed twice; `{ v: 1, readings: reply.readings, findings, pass: { worker } }`. Update `shapes.js`, the two pins in `shapes.test.js`, and `docs/engine-files.md` ("Finding states: `listed`, `open`, `fixed`, `filing`, `filed #N`"; `engine-files-doc.test.js` pins that line to `FINDING_STATES`).

- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/review.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js` — Expected: PASS.

- [ ] **Step 5: Commit** — `git add` the five files; `git commit -m "Add the engine's findings file and routing — four rows, forced-outside check, open-findings reader (refs #6385)"`.

### Task 2: Filing a defect outside the item

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/findings.js`
- Modify: `tests/bin-lib/engine/engine-world.js` (fake `gh` routes: `GET repos/{slug}/issues?…` lists `w.created`, `POST repos/{slug}/issues` appends to `w.created` and returns `{"number": N}` from 900 up; `w.createFails` makes the POST fail)
- Test: `tests/bin-lib/engine/review.test.js`

**Interfaces:**
- Consumes: Task 1's doc shape.
- Produces: `markerOf({ slug, number, id }) -> string` (`` `<!-- engine-finding: ${slug}#${number} ${id} -->` ``); `fileFinding({ github, slug, number, finding }) -> { ok: true, number: int, found: boolean } | { ok: false, detail: string }`. It first lists `repos/{slug}/issues?state=all&sort=created&direction=desc&per_page=100` through `github.api`, then (no hit there) searches `search/issues?q=` + the encoded `repo:{slug} in:body "engine-finding: {slug}#{number} {id}"`, and returns the issue whose body holds the marker (`found: true`, pull requests skipped) — the list covers a restart seconds after the create, before the search index has it; the search covers one after more than 100 newer issues; else creates it with `github.api(['repos/{slug}/issues', '--method', 'POST', '-f', 'title=…', '-f', 'body=…'])` — no `labels` field. Title: `` `Seen while reviewing #${number}: ${collapse(text, 80)}` ``. Body: one line saying the engine's reviewer of `#{number}` found it outside what that item changed, `Where: \`{where}\``, the finding's text, then the marker. A failed list or create is `{ ok: false }`, never a throw.

- [ ] **Step 1: Write the failing tests:**

```js
test('AC2.1: an outside defect becomes a new issue with the reviewer\'s evidence and no label', ...)
  // w.created[0].body includes where and text and markerOf(...); the POST carried no 'labels' field; result {ok:true, number:900}
test('AC2.2: the finding is filed, never only a digest line: its state names the issue number', ...)
  // through Task 5's route this is end-to-end; here: fileFinding returns the number the fake created
test('a second call finds the marked issue and creates none (a restart between create and write)', ...)
test('a marked issue older than the newest 100 is found by the search and none is created', ...)
test('a failed create is {ok:false} with a detail, nothing thrown', ...)
```

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/review.test.js` — Expected: FAIL (`fileFinding is not a function`).
- [ ] **Step 3: Implement** `markerOf`, `fileFinding` and the two world routes.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/review.test.js tests/bin-lib/engine/run-item.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `"Add filing of an outside defect — idempotent by a body marker, no labels (refs #6385)"`.

### Task 3: The review brief and the read-only launch

**Role:** integration

**Files:**
- Create: `plugin/engine/briefs/review.md` (at most 2,700 characters: `fit.briefs.review` is 900 at 3 characters a token)
- Create: `plugin/bin/lib/engine/review.js`
- Modify: `plugin/bin/lib/engine/workspace.js` (add and export `diffText`)
- Modify: `docs/engine-files.md:178` (`implement.md` (Build) and `review.md` (Review) are here)
- Test: `tests/bin-lib/engine/review.test.js`

**Interfaces:**
- Consumes: `findings.parseReply`, `build.checkLimits`, `build.readsFromStream`, `worker.launchWorker`, `checkpoint.bump/writeCheckpoint/readCheckpoint`.
- Produces:
  - `workspace.diffText({ exec, github, workDir, base, commit }) -> string` — every caller passes `base: cp.base, commit: cp.commit` (the diff the reviewer reads and the hunks code routes on are one text) — `git diff --no-color --no-ext-diff --no-textconv --no-renames {base} {commit} --`, through workspace.js's own git runner.
  - `review.readStep(proc) -> step` (`review.read`, throws when absent)
  - `review.reviewInput({ proc, brief, card, material }) -> { text, sizes }` — brief with `{turns}` filled (an unknown token throws, as `build.fillBrief`), then `## Task so far\n{card}`, then `## Material` with `### diff`, `### finding` (rendered `#### {read}\n{text}`), `### earlier-try` (cut to its last 2000 like build's cut kinds). Throws when a kind is over its limit.
  - `review.replyText(outputFile) -> string|null` — the `result` string of the last `type: "result"` line.
  - `review.runReview({ ctx, try, material, openIds, signal }) -> { outcome, reason, detail, block, reply, outputFile, tallyFile, name, starts } | { refused: kind[] } | { setupFault: true, detail }` — ctx as runBuild's minus `projectCard`/`title`, plus `card`. Bumps `starts` on disk first; name `review-{number}-{starts}`; launches with `step: readStep(proc)`, `testCommand: null`; `reply = findings.parseReply(replyText(outputFile), { openIds })` only for `ended`.

- [ ] **Step 1: Write the failing tests:**

```js
test('the brief fits its pin and holds only known tokens', ...)   // length <= 2700; reviewInput with turns fills; no '{' left
test('the input: brief, the card (or "#7 Do a thing"), then diff, finding, earlier-try in that order', ...)
test('Proof(auth): the reviewer is launched read-only: Read, Grep, Glob; Edit and Write denied; no Bash rule; no test command', ...)
  // capture launch opts via ctx.launchWorker; assert opts.step.tools deepEqual ['Read','Grep','Glob'], opts.testCommand === null;
  // sandbox.workerSettings({ tools: opts.step.tools, testCommand: null, denyWrite: [] }) -> allow has no 'Bash(' entry, deny includes 'Edit' and 'Write';
  // sandbox.workerArgs(...) '--tools' value is 'Read,Grep,Glob'
test('runReview bumps starts and names the worker review-7-{starts}; a reply is parsed from the result line', ...)
test('diffText is the whole branch diff against the base', ...)  // real git in a temp repo: two commits, both files in the text
```

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/review.test.js` — Expected: FAIL.
- [ ] **Step 3: Write the brief and implement.** The brief, in the voice of `briefs/implement.md`: you review one change, read-only; search a large file and read only the part you need; you have `{turns}` turns; report defects (a finding: `where` as `path:line`, one-paragraph `text` with the evidence, `inside` = in what this change touched, `ship` = would the maintainer ship with it); the three readings (instruction an agent follows changed? something sensitive — locking, auth, an outside call — touched? one line: does the diff do what the issue asks and only that); when open findings are handed over, a verdict per id (`fixed` or `still open`); reply with one JSON object and nothing else: `{"readings":{"instruction":{"yes":…,"why":…},"sensitive":{…},"asked":"…"},"findings":[…],"verdicts":{"f1":"fixed"}}`.

Proof(auth): the reviewer is launched with tools Read, Grep, Glob only, Edit and Write in its deny list, no Bash allow rule and no test command (Step 1's launch-settings test pins all four), and the one GitHub write of this part, the outside-defect issue, is made by engine code with no labels (Task 2's test asserts the POST carries no labels field).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/review.test.js tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/spawn-scan.test.js tests/bin-lib/engine/engine-files-doc.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `"Add the review brief and the read-only review launch (refs #6385)"`.

### Task 4: Review in the step machine

**Role:** judgment
**Review risk:** high

Load the project skill `engine-crash-and-signal-tests` before writing the restart test.

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (phases, `testPhase`'s pass, `drive`, `resumePrelude`, `recoverRestart`, `silenceFault`; header comment's phase table)
- Modify: `plugin/bin/lib/engine/item-state.js` (`allowanceGate(s, where = IMPLEMENT)`: the `tokens` wait at `where`)
- Modify: `plugin/bin/lib/engine/checkpoint.js` (`ADDITIVE.reviewed`: a boolean)
- Modify: `plugin/bin/lib/engine/admit.js` (the checkpoints reader near line 143 and the active filter near line 282: `others` carries `reviewed`; a reviewed item is not active)
- Modify: `plugin/bin/engine.js:289` additively: `|| cp.reviewed === true` beside `cp.tested === true`; header sentence "A held or tested item" gains "or reviewed"
- Modify: `docs/engine-files.md` (checkpoint additive keys gain `reviewed`)
- Modify: `tests/bin-lib/engine/engine-world.js` (`w.launch`: a name starting `review-` takes its behavior from `w.reviewQueue`, is recorded in `w.reviewLaunches`, not in `w.launches`/`w.launchCount`, pid from 95000; default behavior: a `result` line whose `result` is a valid reply with no findings and both readings `yes:false`; behavior `reply: string|null` overrides it)
- Modify: `tests/bin-lib/engine/run-item.test.js`
- Modify: `tests/bin-lib/engine/engine-cli.test.js`
- Modify: `tests/bin-lib/engine/once.test.js`
- Modify: `tests/bin-lib/engine/engine-signal.test.js`
- Modify: `tests/bin-lib/engine/engine-signal-child.js`
- Modify: `tests/bin-lib/engine/step-start.test.js`
- Modify: `tests/bin-lib/engine/admit.test.js`
- Modify: `tests/bin-lib/engine/checkpoint.test.js`
- In those eight: a run that reached `tested` now goes on through Review: `end: 'tested'` → `'reviewed'`, `cp.tested === true` → `cp.reviewed === true` with `last` `review · read`, and event lists gain Review's `started`/`finished`. Each edit keeps the test's own point; none is deleted.
- Test: `tests/bin-lib/engine/review.test.js`

Consumers of the end state (Consumer-enumeration): `run-item.js` `drive`/`resumePrelude` (terminal check moves to `reviewed`); `engine.js` `nextItem` (skip list, additive); `admit.js` `othersIn` (active filter); `checkpoint.js` validator; the tests above. `tested` is no longer written; a checkpoint from the previous release with `tested: true` and `last: test · affected` goes on into Review when named (Review's start writes `tested: false` before anything there can wait, so `nextItem`'s skip does not drop an item that waits).

**Interfaces:**
- Consumes: Task 3's `runReview`, `diffText`; Task 1's `readFindings`, `openFindings`, `openSize`, `findingMaterial`.
- Produces: `phaseOf(cp)`: `test·affected` → `'review'`; `review·read` → `cp.last.try > ends.length ? 'route' : 'review'`. `runItem` ends `{ end: 'reviewed' }` (and `before: true` when it already was). Task 5 fills `routePhase(s, cp)`; this task's version only covers "no findings": `put(s, { reviewed: true })`, say `review · read       passed`, return `{ end: 'reviewed' }`.

Behaviour of `reviewPhase(s, cp)`, in order: a changed process version → Build again exactly as `implementPhase` does (move that block into one helper both call); `tries.afterEnds` over `cp.ends` with `s.proc`'s `review.read` tries → `fault` (two silences: `silenceFault(s, cp, READ)`, which resets `ends: []`, `last: test·affected try 1`), `hold` (`ceiling` / `no-valid-card`, `where: READ`); `allowanceGate(s, READ)`; material `{ diff: diffText({ ...at(s), base: cp.base, commit: cp.commit }), finding: findingMaterial(doc) when open findings exist, earlier-try }`, and `openIds` = the ids of `openFindings(doc)`; `diff.length > 60000` → `hold(s, 'diff-too-large', 'diff-too-large', { where: READ })` and no worker; `openSize > 4000` → `hold(s, 'findings-over-limit', 'findings-over-limit', { where: READ })`; `accountFor(s, cp, READ)`; `ensureCopy(s, cp)`; started move `worker: { name, step: 'review.read', try, tally }` and `running(s)`; `runReview`; closing move as `afterWorker` with `READ` — a valid reply is a pass (`last: review·read try n`), its `finished` event carrying `readings`; an invalid or missing reply is an end `{ outcome: 'ended', reason: null, card: 'invalid' }` (family `no-valid-card`); a ceiling an end with `card: 'none'` and, before the last try, `account` from `tries.accountOf` (no `takeStart`: the reviewer edits nothing). `testPhase`'s pass: the same move without `tested: true`, plus `ends: []`, and returns `null`. `recoverRestart`: `where` from `cp.worker.step` (`review.read` → READ).

- [ ] **Step 1: Write the failing tests** (in `review.test.js`, through `runWith(w, runItem)`):

```js
test('after Test the reviewer runs; a clean reply ends reviewed with the readings on finished review·read', ...)
test('AC4.1: a diff over 60000 characters holds the item (diff-too-large) and starts no worker', ...)
  // act writes 61000 chars; w.reviewLaunches.length === 0; held event reason 'diff-too-large', text 'diff-too-large'
test('AC6.1: two replies with no valid JSON hold the item (no-valid-card), as the process data\'s tries say', ...)
test('a ceiling then a valid reply: the second try is handed the earlier-try account', ...)
test('AC6.2: an engine restart in the middle of Review uses no try', ...)
  // reviewQueue [{hang:true}]: kill, new engine: one interrupted engine-restart event at review·read, then a started try 1 again; cp.ends empty
test('AC7.1 (event): the readings ride on the finished event and a yes reading holds nothing', ...)
test('an item tested under the previous release goes on into Review when named', ...)
```

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/review.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** to the behaviour above; update the listed test files.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/` (every file there) — Expected: PASS, 0 failures.
- [ ] **Step 5: Commit** — `"Run Review after Test in the engine's step machine — reviewed ends the run (refs #6385)"`.

### Task 5: Routing a pass, filing, and the trip back

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`routePhase`)
- Test: `tests/bin-lib/engine/review.test.js`

**Interfaces:**
- Consumes: Tasks 1, 2, 4.
- Produces: `routePhase(s, cp)`:
  1. `doc = readFindings(itemDir)`; the passed reviewer is the last `review-{n}-{k}.out.jsonl` in `s.outDir` (highest k).
  2. Unless `doc.pass.worker` is that worker's name: parse its reply with `parseReply(replyText(stream), { openIds: openFindings(doc).map((f) => f.id) })` — the same ids `reviewPhase` handed it, read from the doc before the merge — then `doc = mergePass(doc, reply, { hunks: hunksOf(diffText({ ...at(s), base: cp.base, commit: cp.commit })), worker })` and `writeFindings` (so a rerun never merges a pass twice). No stream, or a reply that no longer parses → `faulted(s, 'incomplete-stream', …)` as `checksPhase` does.
  3. Each finding in state `filing`, in order: `fileFinding`; `ok` → state `filed #N`, `writeFindings` at once; not ok → `waitSetup(s, 'an outside defect could not be filed: …', READ)` with the state left `filing` (the next run resumes here; the marker search makes it idempotent).
  4. Open findings: `openSize(doc) > 4000` → `hold(s, 'findings-over-limit', 'findings-over-limit', { where: READ })`; else `tripBack(s, cp, { reason: 'finding', where: READ, tryNo: cp.last.try, startTree: workspace.headTree(at(s)), material: () => ({ ...materialOf(s, cp), finding: findingMaterial(doc) }), added: [] })` (the third trip holds `third-trip-back` through tripBack's own cap).
  5. None open → `put(s, { reviewed: true })`, `{ end: 'reviewed' }`.
- `reviewPhase` (Task 4) hands the next reviewer `openIds` and the open findings as material; the reviewer's verdicts are applied by `mergePass`.

- [ ] **Step 1: Write the failing tests:**

```js
test('AC1.1 end to end: one finding of each row lands in findings.json with its state; listed ones do not send the item back', ...)
test('AC2.2: an outside + ship-no finding is filed through the fake GitHub and its state is "filed #900"', ...)
test('a failed filing waits (setup) with the state left "filing"; the next run files once and goes on', ...)
test('inside + ship no sends the item back to Build with the finding as material (sent-back reason finding)', ...)
  // w.launches[1].input includes '### finding' and the finding's text; sent-back event to 'build', reason 'finding'
test('re-review: the next reviewer is handed the open findings; "fixed" closes it and the item ends reviewed', ...)
test('re-review: an omitted id stays open and sends the item back again; a third trip holds third-trip-back', ...)
test('AC5.1: open findings over 4000 characters hold the item and are not cut', ...)
  // two open findings of 2100 chars each: held findings-over-limit; findings.json texts unchanged in length
test('a kill after the pass was merged and before the route ended does not merge it twice', ...)
```

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/review.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `routePhase` to the Interfaces.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/` — Expected: PASS, 0 failures.
- [ ] **Step 5: Commit** — `"Route the reviewer's findings — file outside defects, send open ones back to Build (refs #6385)"`.
