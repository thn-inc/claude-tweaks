# Queue calls the door Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The session queue's `engine-small` pass stops deciding lanes by its own rule (`isSmallRoute` plus the failing-base line) and calls the door (`plugin/bin/lib/engine/door.js`, #7012) for each in-line singleton record instead.

**Architecture:** A new session-side GitHub client (`plugin/bin/lib/dispatch/door-github.js`) gives the door's reader the engine client's read surface (`issue`, `api`, `fileAtMain`) over the user's own `gh` through the queue pull's injected `run` seam. `engine-small.js` keeps its exported entry names: a gate read from the integration branch with `git show` decides whether the pass runs, then each prefiltered singleton record gets the door's verdict (engine → `detail: { route }`, waits → `detail: { waits }`, a failed read → `detail: { waits: 'unread' }`). `queue-pull.js` and the retained fence both call it, so the parity oracle compares one code path.

**Tech Stack:** Node 18+ CommonJS, `node --test`, `gh` CLI through the existing runner seams.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T194222-spec-7013/work/7013-spec.md` (record #7013)

## Global Constraints

- The exclusion reason id stays `engine-small`; `detail` gains `route` values `small` and `medium` and a `waits` field. `queue-pull-notes.md` says the id is historical.
- The engine line, printed once on stderr when at least one entry's verdict is the engine's, exactly: `left for the engine: {total} items ({small} small, {medium} medium)` — both route counts always printed, `0` included; waiting entries are not counted. Nothing printed when no entry is the engine's.
- The unread line, printed once on stderr when at least one item could not be read, exactly: `Warning: the door could not read {n} items this pull; they wait and neither lane takes them`.
- The old line `engine-small: left to the engine: #a, #b` is gone everywhere (code, tests, skills). `REPORTED_LINE` in `tests/bin-lib/dispatch/queue-pull-oracle.js` gains the prefix `left for the engine: ` (and drops `engine-small: `).
- The `PASSES` row keeps `failOpen: 'open'`; a corrupt exclusions file still stops the pull with `dispatch: queue-pull stopped -- engine-small exclusion pass hit a corrupt exclusions file: ...`.
- `engine-small.js` and `door-github.js` must not require `plugin/bin/lib/engine/admit.js` (admit.js loads some forty modules the fence does not need). No file under `plugin/bin/lib/dispatch/` requires `small-route`.
- `isSmallRoute` is removed; `small-route.js` keeps `SMALL` (imported by `plugin/bin/lib/engine/loop.js:47`).
- Do not touch the queue's other passes (`blocked`, `blocker-landing`, `open-pr`, `shipped`, `oversized`, `neighbour-in-flight`), #5318, #6340, or the fence's removal (#5231).
- Byte rail (`RAIL_BYTES` = 52,500 B): `plugin/skills/dispatch/queue-pull-script.md` is 52,416 B (84 B headroom) and `plugin/skills/dispatch/SKILL.md` is 52,407 B (93 B headroom) on the merge base. Every edit to those two files must leave each at or below its current size (measure with `wc -c`); the remedy is to shorten the sentence being rewritten, never to move content out. The other touched skill files have ample headroom (`queue-pull-notes.md` 28,785 B, `mcp-transport.md` 28,899 B, `driver-lane-report.md` 2,182 B, `_shared/policy-schema-express-driver.md` 10,141 B).
- **Record correction (Deliverable 4):** a `.claude-tweaks/policy.yml` that is *absent* at `origin/{branch}` is the defaults (key off): the pass excludes nothing and prints nothing, as the door's own `readSetting` treats an absent file and as AC3 ("off or absent at main ... prints nothing") reads. Only a policy file that exists but cannot be read, or a card that cannot be read or does not validate, prints the one Warning. Absence is told apart with `git ls-tree --name-only origin/{branch} -- .claude-tweaks/policy.yml` (empty stdout = absent), run only after `git show` of the file failed. Decided at plan review (the orchestrating session's answer for the owner, 2026-12-12): an absent policy file is a normal state, since the repository then uses the defaults, and prints no Warning; a policy file that exists but cannot be read or does not parse prints the one Warning. `parseFlatLines` never refuses text, so "does not parse" is a file whose text holds a NUL byte (not a text file); an `ls-tree` call that itself fails counts as unreadable.

Governing project skills (quoted rules, verbatim):

- `gh-api-module-pattern`: "Every `gh` spawn wraps its options in `plugin/bin/lib/repo-resolve.js`'s `ghOptions(args, …)`." — satisfied by routing every gh call through the queue pull's `deps.run('gh', …)` (its `defaultDeps().run` wraps `ghOptions`) and, in the fence's `entriesFromFiles`, an `execFileSync('gh', args, ghOptions(args, { encoding: 'utf8', … windowsHide: true }))` runner. "Every real spawn passes `windowsHide: true` in a form `tests/windows-hide-spawn-conformance.test.js` can see."
- `dispatch-queue-exclusion-addition`: "A pass change is made in the module and mirrored in the retained `queue-pull-script.md` (header bullet and pass block), so #5227's parity test stays green."
- `engine-label-reads` / `tests/ready-gate-callers-conformance.test.js`: any plugin file whose text references the `ready` label needs a `READY_PATH_ROSTER` row, and a stale row fails — so `bin/lib/dispatch/engine-small.js` gains a row (its prefilter reads `LABELS.READY`) and `bin/lib/engine/small-route.js`'s row goes (it no longer reads the label).

## Review Focus

1. A repository where `origin/{branch}` has no `.claude-tweaks/policy.yml` (most consumer repos never ran `engine period keep`): every pull must stay silent and exclude nothing — no new Warning noise. Test in Task 2.
2. The repo slug cannot be resolved (no origin, a non-GitHub origin): the pass must not crash or call `repos/null/...`; every prefiltered record is unread. Test in Task 2.
3. One record's read throws mid-loop (rate limit on record 2 of 3): records 1 and 3 still get their verdicts, record 2 is unread, and the count is 1. Test in Task 2.
4. A non-GitHub defect inside the door (a `TypeError`) must not be swallowed as "unread": it surfaces as the step's `queue-pull: engine-small: ...` line and the pull goes on with no entries from this pass. Test in Task 2.
5. Many records share one card and one policy file: each file on main is read once per pull, and each labeler's permission once per pull, not once per record. Test in Task 1 (cache) and Task 2 (shared permissions map).

---

### Task 1: The session GitHub client for the door

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/dispatch/door-github.js`
- Modify: `plugin/bin/lib/engine/claim.js` (export `ISSUE_QUERY` and a pure `shapeIssue(node)` extracted from `readIssue`'s return literal; `readIssue` calls it — a pure move)
- Test: `tests/bin-lib/dispatch/door-github.test.js`

**Interfaces:**
- Produces: `createDoorGithub({ gh }) -> { issue(slug, number), api(args, call), fileAtMain(slug, path), isEngine(actor) => false, engineMatcher() => () => false }`, where `gh(args) -> string` runs `gh ${args.join(' ')}` and returns stdout or throws the child_process error (with `.stdout`/`.stderr` when it has them). Also exports `withFileCache(client) -> client` (one read per `slug + '\0' + path` per client; a throw is not cached — the shape `plugin/bin/lib/engine/status.js:126` uses).
- Semantics the door relies on (match `claim.js`'s `createGithub` exactly, since `door.js` and the modules it lazy-loads are written against it):
  - `api(args, call)` → `gh(['api', ...args])`; success → `{ stdout, failure: null, status: null }`; a throw → `{ stdout: err.stdout ?? null, ...classifyGhApiError(err), error: ghErrorText(err) }` (both from `plugin/bin/lib/issues/claim-store.js`). `call` is accepted and ignored (session reads are not hub-token calls).
  - `issue(slug, number)` → one `gh api graphql -f query=${ISSUE_QUERY} -f owner= -f name= -F number=` call; returns `shapeIssue(data.data.repository.issue)`. A failed call whose stdout JSON holds an `errors` entry with `type === 'NOT_FOUND'` and `path` `['repository','issue']` throws `new GithubError(what, 'GitHub has no such issue', { status: 404 })` (door.js `localState` reads `err.status === 404` to try a pull request); any other failure throws `GithubError(what, detail, { status, failure })` from `classifyGhApiError`; exit 0 with no issue throws `GithubError(what, 'GitHub answered without the issue')`.
  - `fileAtMain(slug, path)` → a path with an empty, `.` or `..` segment throws `GithubError` with `status: null, failure: null`; otherwise reads the default branch once per slug (`api(['repos/'+slug, '-q', '.default_branch'])`), then `api(['repos/'+slug+'/contents/'+encodePath(path)+'?ref='+encodeURIComponent(branch)])`; status 404 → `null`; `type !== 'file'` → `GithubError(what, 'is not a file')` (null status/failure); not base64 → `GithubError(what, 'GitHub did not return its content (too large?)')`; else `{ text, sha7: sha.slice(0, 7) }`. Other failures throw `GithubError` with the classified status/failure. `encodePath` and `GithubError` come from `claim.js`.
  - `isEngine`/`engineMatcher` answer false: the session cannot know the engine's login, and the label states the door counts (`auto:build`, `set-aside`) are an admin's, never the engine's.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/dispatch/door-github.test.js`, each over a fake `gh(args)` that answers by argv and records calls:
  - `issue: shapes a GraphQL answer exactly as claim.js's readIssue does` — assert `deepStrictEqual` to `{ number: 7, title: 't', body: 'b', state: 'OPEN', author: 'a', labels: ['ready'], parent: null, subIssues: 0, blockedBy: { nodes: [], totalCount: 0 } }` and that the call's query argument equals `'query=' + require('…/engine/claim').ISSUE_QUERY`.
  - `issue: NOT_FOUND at repository.issue throws a GithubError with status 404`; `issue: a network failure throws a GithubError with failure network-failure`.
  - `fileAtMain: absent -> null, file -> { text, sha7 }, directory -> GithubError with null status and failure, ./ path refused before any call`.
  - `fileAtMain: reads the default branch once per slug` — two reads of different paths make exactly one `repos/o/r -q .default_branch` call.
  - `withFileCache: one read per path; a throw is not kept` (Review Focus 5).
  - `api: a failed call returns the classified failure and never throws` — a thrown error whose stderr says `HTTP 404` gives `{ status: 404, failure: null }`; `API rate limit exceeded` gives `failure: 'network-failure'`.
  - `door-github.js loads neither admit.js nor child_process` — fork a child (`node -e`) that requires the module and prints `Object.keys(require.cache)`; assert no path ends in `engine/admit.js`, and `process.moduleLoadList` / the cache holds no `child_process` require from this file (model on `tests/bin-lib/engine/door.test.js:150-160`).
  - `door end to end: readDoorFacts over createDoorGithub gives the engine verdict for an admissible item` — a fake `gh` answering the item's GraphQL read, its claim read (404), its events (one admin `labeled auto:build`), the labeler's permission (`admin`), the default branch, the policy file (404) and the card (`plugin/engine/examples/project-card.yml`); assert `door.verdict(facts, { process })` is `{ verdict: 'engine', route: 'small' }` with `process = require('…/engine/shapes').loadProcess()`. This is the real-input probe of the client against the reader it serves.

- [ ] **Step 2: Run to verify they fail** — `node --test tests/bin-lib/dispatch/door-github.test.js` → FAIL (module not found).

- [ ] **Step 3: Implement** `createDoorGithub` and `withFileCache` in `door-github.js`; in `claim.js` move `readIssue`'s return literal into `function shapeIssue(i)` and add `ISSUE_QUERY`, `shapeIssue` to `module.exports`. Require `claim.js` and `claim-store.js` lazily inside the functions if requiring them at top level would load `child_process` (check: `claim-store.js` requires `child_process` at top level for `defaultGhApi`), so the load test holds.

- [ ] **Step 4: Run to verify they pass** — `node --test tests/bin-lib/dispatch/door-github.test.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/call-permissions.test.js` → all pass.

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/dispatch/door-github.js plugin/bin/lib/engine/claim.js tests/bin-lib/dispatch/door-github.test.js`; message `Add the session GitHub client the door reads through — #7013`.

### Task 2: engine-small calls the door; isSmallRoute goes

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/dispatch/engine-small.js` (rewrite: drop `readEngineTakesSmall`, `isSmallRoute`, `hasBaseFailedMarker`; keep `CARD_PATH`, `readCardFromGit`, `cardEngineState`, `engineSmallExclusions`, `runFence`)
- Modify: `plugin/bin/lib/dispatch/queue-pull.js` (`runEngineSmall`, its comment, the `PASSES` row comment, `defaultDeps`: remove `readEngineTakesSmall`, add `doorClient` and `loadProcess` seams; the require line at :100)
- Modify: `plugin/bin/lib/engine/small-route.js` (remove `isSmallRoute` and the `LABELS`/`normalizeLabelNames` import; keep `SMALL`; header comment says SMALL is the loop's size label)
- Modify: `tests/bin-lib/dispatch/queue-pull.test.js` (the engine-small block from :4267, `engineSmallSweep` at :2678, the #6999 AC8/AC12 tests)
- Modify: `tests/bin-lib/dispatch/queue-pull-helpers.js:623` (the default `readEngineTakesSmall: () => false` dep becomes the new seams' quiet defaults)
- Modify: `tests/bin-lib/engine/small-route.test.js` (drop the `isSmallRoute` tests; the `candidatesOf` test computes its expected list inline: single, `size:low` + `ready` + `auto:build`, not `bot:in-progress`)
- Modify: `tests/ready-gate-callers-conformance.test.js:168` (drop the `small-route.js` row; add `'bin/lib/dispatch/engine-small.js': 'not a ready path: a prefilter so the door is asked only about records in its line (the door decides)'`)
- Modify: `tests/bin-lib/engine/grant-reads.test.js` (drop `small-route.js` from `INCLUDES_ALLOWED` and its comment at :9, and the three `small-route.js` assertions at :93, :121, :127)

**Interfaces:**
- Consumes: Task 1's `createDoorGithub`, `withFileCache`; `door.readDoorFacts`, `door.verdict` (`plugin/bin/lib/engine/door.js`); `resolveRepoSlug(runGh)` (`claim-store.js`); `parseFlatLines` (`plugin/bin/lib/policy-schema.js`); `shapes.loadProcess()`.
- Produces (engine-small.js exports):
  - `POLICY_PATH = '.claude-tweaks/policy.yml'`.
  - `readGate(run, integrationBranch) -> { on: boolean, warning: string | null }` — `run(cmd, args)` returns stdout or throws. Order: no branch → `warning` (card-unreadable text, cause `no resolvable integration branch`); `git show origin/{b}:.claude-tweaks/policy.yml` fails → `git ls-tree --name-only origin/{b} -- .claude-tweaks/policy.yml` empty → `{ on: false, warning: null }` (absent = defaults), else `warning: 'Warning: engine-small policy unreadable — no engine-small exclusions this pull: git show origin/{b}:.claude-tweaks/policy.yml failed'`; `ls-tree` itself throwing → the same Warning; the file read but its text holds a NUL byte → `warning: 'Warning: engine-small policy unreadable — no engine-small exclusions this pull: .claude-tweaks/policy.yml on origin/{b} does not parse'`; `parseFlatLines(text)['engine-takes-small'] !== 'on'` → `{ on: false, warning: null }` with no card read; then the card exactly as today (`readCardFromGit`, `cardEngineState`; its Warning text unchanged: `Warning: engine-small project card unreadable — no engine-small exclusions this pull: {cause}`); card `engine: off` → `{ on: false, warning: null }`.
  - `inLine(record) -> boolean` — `normalizeLabelNames(record.labels)` includes `LABELS.READY` and `LABELS.AUTO_BUILD` (the prefilter; the door's counted grant decides).
  - `engineLine(entries) -> string | null` and `unreadLine(n) -> string | null` — the two Global Constraints lines (null when there is nothing to print).
  - `engineSmallExclusions({ groups, gate, transport, readVerdict, stderr }) -> entries[]` — `gate: { on, warning }`; prints `gate.warning` once when set; returns `[]` when `!gate.on`. For each singleton group whose record is `inLine`, in group order: `transport === 'files'` → unread with no `readVerdict` call; else `readVerdict(number)` — engine → `{ reason: 'engine-small', records: [n], detail: { route } }`, waits → `detail: { waits: v.reason }`, session or outside → no entry; a throw whose `err.name` is `GithubError`, `NoCredentialError` or `DoorSetupError`, or a `readVerdict` that is `null` (no slug), → `detail: { waits: 'unread' }`; any other throw propagates (Review Focus 4). Then prints `engineLine` and `unreadLine`, in that order. Settled at planning: a `DoorSetupError` (the card or a convention document an item needs is at fault on main) waits as `unread` and counts in the unread Warning, like a failed read; see the spec's `## Planning Decisions`.
  - `doorReader({ gh, run, proc, now, host }) -> ((number) => verdict) | null` — resolves the slug once with `resolveRepoSlug((args) => gh(args))` (null → returns null); builds `withFileCache(createDoorGithub({ gh }))` and one `permissions` Map; returns `(n) => door.verdict(door.readDoorFacts({ github, slug, number: n, permissions, host, machine: null, now, process: proc }), { process: proc })`. `machine: null` means no engine claim is ever read as the session's own, so a claimed record is `outside: 'claimed'` and gets no entry.
  - `runFence({ groupsPath, exclusionsPath, integrationBranch, transport, stderr, deps })` — same postures as today (refused append → stop line, exit 4; any other throw → `queue-pull: engine-small: {msg}`, exit 0); `deps.run` / `deps.gh` seams, defaults `execFileSync` with `timeout: 60000, windowsHide: true` (gh wrapped in `ghOptions`).
- `queue-pull.js` `runEngineSmall(ctx)`: `gate = readGate((c, a) => deps.run(c, a, runOpts(ctx, { stdio: 'pipe' })), state.integrationBranch)`; `groups` read only when `gate.on`; `readVerdict = gate.on && transport !== 'files' ? deps.doorClient(ctx) : null` where the default `doorClient(ctx)` is `doorReader({ gh: (a) => String(deps.run('gh', a, runOpts(ctx, { stdio: 'pipe' }))), proc: deps.loadProcess(), now: deps.now, host: os.hostname() })`. A test injects `deps.doorClient` to return a reader over `tests/bin-lib/engine/door-world.js`'s `world().github`.

- [ ] **Step 1: Write the failing tests** (replace the engine-small block in `queue-pull.test.js`; keep `engineSmallPull`'s shape, with `run` answering `git show` of the policy and the card and `git ls-tree`, and `deps.doorClient` building a reader over a door-world). Names carry the AC ids:
  - `AC1.1 AC1.2 AC1.3 AC1.4 AC1.5 AC1.6: with the setting on, five singleton records split as #6481 asks` — door-world issues: #9101 admissible (small, ready, granted, Key Files `src/a.js`) → `{ route: 'small' }`; #9102 Key Files on a card screen path (a `screens` glob from the example card) → no entry; #9103 with an admin-counted `set-aside` → no entry; #9104 body `Blocked by #9200` with #9200 OPEN → `{ waits: 'blocked' }`; #9105 `size:medium` → no entry. Assert the entries `deepEqual` in that order and the stderr holds `left for the engine: 1 items (1 small, 0 medium)
` once.
  - `AC2.1: a size:medium failing-base record is the session lane's with and without the wider setting` — the marker body from `plugin/bin/lib/engine/base-failed-marker.js`, policy text with and without `engine-takes-wider: on`; no entry either way. Also `AC2.2: no failing-base check is left in the queue` — read every `plugin/bin/lib/dispatch/*.js` file and assert none matches `/hasBaseFailedMarker|base-failed-marker/` (the module-side twin of the AC's `git grep`).
  - `AC3.1: setting off or absent at main -> no issue read, no entry, nothing printed` — three runs: policy text `engine-takes-small: off
`; policy file absent (`git show` throws, `ls-tree` prints nothing); key absent from an existing file. Each: no `doorClient` call, no card read, `entriesOf(r, 'engine-small')` is `[]`, stderr empty (Review Focus 1).
  - `AC3.2: a policy file that exists but cannot be read or does not parse -> one policy Warning, nothing excluded` — three runs: `git show` throws and `ls-tree` lists the file; `git show` throws and `ls-tree` throws; `git show` returns text holding a NUL byte. Each: stderr holds exactly one `Warning: engine-small policy unreadable — no engine-small exclusions this pull: ` line, no `doorClient` call, no card read, `entriesOf(r, 'engine-small')` is `[]`, status 0.
  - `AC4.1: unread items wait, are not drained, and are counted once` — a reader that throws `GithubError` for #9102 only: #9101 and #9103 keep their verdicts, #9102 gets `{ waits: 'unread' }`, stderr holds `Warning: the door could not read 1 items this pull; they wait and neither lane takes them
` once, status 0 (Review Focus 3); then run the ranking (`next-ranking`'s `groupIsExcluded` over the exclusions, as the existing `#N still dispatches` test does) and assert #9102 is not picked by a bare drain. `AC4.2: a corrupt exclusions file still stops the pull with the existing stop line` (the existing test, renamed).
  - `AC5: the engine line counts engine verdicts by route only, both counts always printed, nothing when none` (AC5's clauses: the line once, route counts only, 0 printed, none prints nothing, REPORTED_LINE prefix) — unit tests on `engineLine`: entries with routes `small, small, medium` plus a waits entry → `left for the engine: 3 items (2 small, 1 medium)`; only `medium` → `(0 small, 1 medium)`; only waits → `null`. The `REPORTED_LINE` prefix clause is Task 3's (its Step 1 adds that test, after it edits the regex).
  - `AC6.1: the prefilter is a superset of the door's line` — over door-world, `door.verdict(door.readDoorFacts(...))` for an issue lacking `ready` and for one lacking `auto:build` both give `outside: 'not-in-line'`, and `inLine` is false for both.
  - `AC7.1 AC7.2: files transport -> no door read, three unread entries and the Warning with 3; the next gh pull reads them` — three in-line singleton records, `transport: 'files'`: `doorClient` never called, three `{ waits: 'unread' }` entries, `Warning: the door could not read 3 items this pull; ...`; then a second pull of the same records on `gh` (the `truncate` setup pass empties the file) gives their door verdicts.
  - `AC8.1: #N still dispatches a record the pass excluded` — adapt the existing test.
  - `engine-small: a slug that cannot be resolved marks every in-line record unread` (Review Focus 2) — `doorClient` returns null.
  - `engine-small: a TypeError inside the door is a step error, not unread` (Review Focus 4) — stderr holds one `queue-pull: engine-small: ` line, no entries, status 0.
  - `engine-small: one permissions map serves every record of a pull` (Review Focus 5) — two records granted by the same admin through `doorReader` over a counting fake gh: one `collaborators/{login}/permission` call.
  - Keep, adapted: card unreadable / invalid → one card Warning; card `engine: off`; omit; the `CARD_PATH` equality with admit.js; `AC4.1: the engine-small reason is registered...`; the omit sweep's `engineSmallSweep` (now: policy + card via `run`, a `doorClient` that answers `engine/small` for #9001). Delete the AC8/AC12 #6999 tests that pinned the queue's own marker check (the door's `failing-base` reason is pinned in `tests/bin-lib/engine/door.test.js`), replacing AC12.1 with `runFence calls the door: the marked record gets no entry` over `deps.gh` answering the door-world reads.
  - `no file under plugin/bin/lib/dispatch requires small-route` — in `tests/bin-lib/engine/small-route.test.js`, read every `.js` under `plugin/bin/lib/dispatch/` and assert none matches `/require([^)]*small-route/`; and `small-route exports SMALL only`: `deepStrictEqual(Object.keys(require(...small-route)), ['SMALL'])`.

- [ ] **Step 2: Run to verify they fail** — `node --test tests/bin-lib/dispatch/queue-pull.test.js tests/bin-lib/engine/small-route.test.js` → the new tests FAIL.

- [ ] **Step 3: Implement** the engine-small.js exports above, the queue-pull.js wiring, the small-route.js removal, and the conformance rows. The `PASSES` row and `runEngineSmall` comments say: the door decides the lane (#7013); the gate is read from `origin/{branch}`; on the `files` transport the pass excludes every in-line record as unread instead of excluding nothing; `failOpen` stays `open`.

- [ ] **Step 4: Run to verify they pass** — `node --test tests/bin-lib/dispatch/queue-pull.test.js tests/bin-lib/engine/small-route.test.js tests/bin-lib/engine/grant-reads.test.js tests/ready-gate-callers-conformance.test.js tests/bin-lib/engine/loop.test.js tests/windows-hide-spawn-conformance.test.js tests/gh-host-seam-conformance.test.js` → all pass. Then the AC2 grep: `git grep -n -e hasBaseFailedMarker -e base-failed-marker -- plugin/bin/lib/dispatch` prints nothing (before this task it printed engine-small.js:13 and :72 — recorded at plan time).

- [ ] **Step 5: Commit** — the files above; message `Queue's engine-small pass calls the door — #7013`.

### Task 3: The retained fence and the parity oracle

**Role:** integration

**Files:**
- Modify: `plugin/skills/dispatch/queue-pull-script.md` (line 8's header bullet; the engine-small block at :592-600 passes `transport: 'gh'` as the driver-lane block does). Net bytes ≤ 0.
- Modify: `tests/bin-lib/dispatch/queue-pull-fixtures.js` (`SEngineSmall` at :565-575 and `F-engine-small-card` at :810: the setting moves into `origin`'s main branch as `.claude-tweaks/policy.yml`, and the gh table gains the door's reads of #9013)
- Modify: `tests/bin-lib/dispatch/queue-pull-helpers.js` (:349-350 expected stderr: `F-engine-small-on` → `['left for the engine: 1 items (1 small, 0 medium)']`, `adds: ['engine-small:9013']`; `F-engine-small-card` keeps its card Warning; the :172 comment)
- Modify: `tests/bin-lib/dispatch/queue-pull-oracle.js:47` (`REPORTED_LINE`: replace `engine-small: ` with `left for the engine: `; export `REPORTED_LINE` if it is not exported)
- Modify: `tests/bin-lib/dispatch/queue-pull.test.js` (the AC5 `REPORTED_LINE` test, below)
- Modify: `tests/bin-lib/dispatch/queue-pull-parity-ac1.test.js` (the :85 comment names engine-small's old trigger; update it if the wording no longer holds)

**Interfaces:**
- Consumes: Task 2's `runFence({ …, transport })`.
- The door's reads of one record, as the fence makes them through the gh shim (capture the exact argv once from `<root>/logs/gh-argv.nul` and table them; expected set, from the code): `repo view --json nameWithOwner,…` (already tabled as `identityArgs(null)`), `api graphql -f query=<ISSUE_QUERY> -f owner=fixture-owner -f name=fixture-repo -F number=9013` (graphql goes to the fallback shim), `api repos/fixture-owner/fixture-repo/contents/claims/issue-9013.json?ref=claims-registry -q …` (404), `api repos/…/issues/9013/events --paginate -q .[]` (one admin `labeled auto:build`), `api repos/…/collaborators/<login>/permission`, `api repos/fixture-owner/fixture-repo -q .default_branch`, `api repos/…/contents/.claude-tweaks%2Fpolicy.yml?ref=main` and the card's contents path. The module side (fakeRun over the same table) must make the same calls.

- [ ] **Step 1: Update the fixtures and expectations** as listed; `F-engine-small-on`'s #9013 body gets a `### Key Files` list off every card screen path so the door answers `engine/small`. Add to `queue-pull.test.js`'s AC5 group `AC5: REPORTED_LINE carries the new prefix` — `REPORTED_LINE.test('left for the engine: 1 items (1 small, 0 medium)')` and `!REPORTED_LINE.test('engine-small: left to the engine: #1')`.
- [ ] **Step 2: Run the parity suite to see it fail before the fence edit** — `node --test tests/bin-lib/dispatch/queue-pull-parity-ac1.test.js tests/bin-lib/dispatch/queue-pull.test.js` → FAIL on `F-engine-small-on` (the fence's runFence argv lacks the transport, or the table lacks a read).
- [ ] **Step 3: Edit the fence** — the engine-small block's `runFence({ … })` call gains `transport: 'gh'`; the header bullet becomes, at no more bytes than today's line 8: `- `reason: 'engine-small'` (`detail: {route}|{waits}`, #6395, #7013) — under `engine-takes-small: on` and a card with `engine: on` on the integration branch, each in-line singleton group the door gives the engine (`route`) or makes wait (`waits`, `unread` when it cannot read it). These stay IN `dispatch-groups.json` (`#N`/`#N,#M,...` still dispatch them); only bare drain's ranking skips them.` Measure `wc -c plugin/skills/dispatch/queue-pull-script.md` ≤ 52416; shorten the bullet if it is over.
- [ ] **Step 4: Run** (AC9.1: the parity tests pass with module and fence giving the same entries for `F-engine-small-on`) `node --test tests/bin-lib/dispatch/` (the whole dispatch suite: the parity tests pin stderr byte for byte) → all pass; `wc -c` as above.
- [ ] **Step 5: Commit** — message `Fence and oracle call the door through the shared engine-small entry — #7013`.

### Task 4: Prose — the dispatch skill files and docs say what the pass does now

**Role:** integration

**Files:**
- Modify: `plugin/skills/dispatch/queue-pull-notes.md:91` — the paragraph: the door decides (`bin/lib/engine/door.js`, #7013); the gate (setting and card) is read with `git show` from `origin/{branch}`, an absent policy file being the defaults; in-line = open singleton records with `ready` and `auto:build` (a prefilter: the door's counted grant decides); engine → excluded with `detail.route`, waits → excluded with `detail.waits`, session or outside → left to the queue's other passes; a read that fails → `waits: 'unread'` and the count line; on `files` every in-line record is unread (the pass still fails open: `failOpen: 'open'`); the two printed lines verbatim; "The reason id `engine-small` is historical: it now covers every engine route and waiting item." The failing-base sentence goes (the door's `failing-base` reason gives the same result).
- Modify: `plugin/skills/dispatch/driver-lane-report.md` "## engine-small" — the printed line becomes the engine line and the unread Warning, quoted as given; the record description follows the notes paragraph; `detail: {route: 'small'}` becomes `detail: {route}` / `{waits}`.
- Modify: `plugin/skills/dispatch/mcp-transport.md:161-163` "Step 2 — engine-small" — on `--transport files` the door's GitHub reads cannot be made: every in-line record waits as unread, neither lane takes it, the pull prints the count; naming it (`/claude-tweaks:dispatch #N`) still builds it; a cloud routine drains none of these items, by the maintainer's decision. Before writing, grep `plugin/skills/_shared/` for `files transport|gh absent|gh-absent` and cite the convention that already covers a gh-absent fail-open read, if one does (Degrade-clause convention check).
- Modify: `plugin/skills/dispatch/SKILL.md:113` — "not left to the engine (`engine-small`, #6395)" becomes "not the engine's or waiting by the door (`engine-small`, #7013)" or shorter; `wc -c` ≤ 52407.
- Modify: `plugin/skills/_shared/policy-schema-express-driver.md:17` — the `engine-takes-small` row: consumer column `bin/lib/dispatch/engine-small.js` (queue pull, #6395, #7013) and the door; read from `.claude-tweaks/policy.yml` on the integration branch (`git show`) by the queue and at the head of the default branch by the door, never from a checkout; `on` with a card saying `engine: on` runs the pass, which leaves to the engine what the door gives it and holds what waits; the failing-base clause goes; `policyOnly`: its consumers read the file on the branch with no run directory.
- Modify: `plugin/bin/lib/policy-schema.js:129-130` — the comment's consumer clause ("readEngineTakesSmall, resolves with runDir: null") becomes "the queue pull's engine-small pass and the door read it from policy.yml on the branch, with no run directory"; the `summary` becomes "Lets the queue pull leave to the engine what the door gives it, where the project card says `engine: on`; `engine period keep` sets it." Re-run `tests/policy.test.js` and `tests/policy-schema.test.js` (a summary pin may need the new text).
- Modify: `docs/plugin-structure.md:126` (the engine-small.js entry: readGate, inLine, doorReader over door-github.js, engineSmallExclusions, engineLine/unreadLine, runFence; add a `door-github.js` entry) and `:166`'s small-route.js entry (`SMALL` only, the size label the loop lists by).
- Modify: `docs/skill-graph.md:331` — the #6395/#6999 sentence becomes: since #7013 the `engine-small` exclusion asks the door (`bin/lib/engine/door.js`) for each in-line singleton record through `bin/lib/dispatch/door-github.js`.
- Modify: `docs/getting-started.md:141` — the "With `engine-takes-small: on` …" sentence: a bare drain leaves to the engine what the door gives it, and holds what the door makes wait, when the card on main says `engine: on`; `dispatch #N` still builds it. The failing-base clause goes.
No change: `plugin/skills/dispatch/firing-exclusion.md` and `plugin/skills/dispatch/next-ranking.md` name only the reason id in the `groupIsExcluded` list, which does not change; Step 1's grep confirms.
Waived tests/dispatch-queue-pull-cutover-prose.test.js: pins the unchanged `groupIsExcluded` list; Task 4 Step 3 runs it.

- [ ] **Step 1: Sweep** — `git grep -n -i -e 'left to the engine' -e 'isSmallRoute' -e 'small-route' -e 'readEngineTakesSmall' -e 'small ready granted' -e 'small, ready, granted' -e 'failing-base marker' -- plugin docs tests ':!docs/superpowers' ':!CHANGELOG.md'` and list every hit; each is in a Files line above, or classified no-change here in the commit message (`plugin/bin/lib/engine/door.js` and `base-failed-marker.js` keep theirs).
- [ ] **Step 2: Edit** the files above.
- [ ] **Step 3: Verify** — `wc -c plugin/skills/dispatch/SKILL.md plugin/skills/dispatch/queue-pull-script.md` ≤ 52407 / 52416; `node --test tests/dispatch-queue-pull-cutover-prose.test.js tests/policy.test.js tests/policy-schema.test.js tests/bin-lib/dispatch/queue-pull.test.js` → pass; re-run Step 1's grep: only the classified hits remain.
- [ ] **Step 4: Commit** — message `Dispatch prose says the queue asks the door — #7013`.

Waived AC9.1: an existing suite run, not a new test — Task 3 Step 4 runs it (and Task 3 Step 2 first sees it red).

## Spec coverage

| Spec item | Task |
|---|---|
| D1 runEngineSmall from the door (prefilter, route/waits, outside → no entry) | 2 |
| D2 failing-base line removed | 2 (AC2.4 test, grep) |
| D3 one entry shared; isSmallRoute removed; conformance rows; no dispatch require of small-route | 2 |
| D4 gate read from the integration branch | 2 (readGate, AC3) |
| D5 the engine line | 2 (engineLine), 3 (oracle) |
| D6 fence calls the same code | 3 |
| D7 skill files | 4 |
| D8 files transport / per-item failure → unread | 2 (AC4, AC7), 4 (mcp-transport, notes) |
| AC9 parity | 3 |
