# GitHub API Call Cuts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut the GitHub API requests each session spends: polling REST reads answer from an ETag cache through conditional requests (a `304` is free), repository identity (`gh repo view`) is fetched once per repository per machine per TTL, the two in-run re-reads of the run's own record read the materialized spec, and a `gh` call census measures the mix before and after.

**Architecture:** A new `plugin/bin/lib/gh-cache/` module holds one machine-wide, per-user cache directory (`~/.claude-tweaks/gh-cache/`, overridable by `CT_GH_CACHE_DIR`, switched off for test runs by `tools/run-tests.js`), a conditional-GET helper that wraps any existing `runner(args)` seam (`gh api -i -H 'If-None-Match: …'`, a `304` served from the cache), and a repo-identity reader every former `gh repo view` site calls. A maintainer-side census tool (`tools/gh-census/`: a pass-through `gh` shim plus a report) measures calls by call site and kind.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the `gh` CLI (2.106), POSIX `sh` for the shim.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T110743-spec-6658/work/6658-spec.md`

Scope keywords: repo view, If-None-Match, run view

## Global Constraints

- Probed live on 2026-12-05 (`gh` 2.106.0): `gh api -i -H "If-None-Match: <etag>" <path>` answers `HTTP/2.0 304 Not Modified` with an empty body, **exits 1** with stderr `gh: HTTP 304`, and leaves `X-Ratelimit-Used` unchanged (792 → 792 across two conditional calls, 793 after the next plain call). The `200` answer's `Etag` header was the weak form `W/"…"`; the `304`'s was the strong form `"…"`. Send the stored ETag back exactly as received; detect the `304` from the status line in stdout, never from the exit code.
- `gh api -i` prints the status line and headers, a blank line, then the body, all on stdout. Header names arrive capitalised (`Etag:`); match them case-insensitively.
- The cache never stores a failure, a thrown call, a non-2xx answer or an unparseable answer; the next call retries (gh-api-module-pattern caching rule, quoted below).
- `/rate_limit` is never served from the cache (ci-verdict-gates, #6656, reads it fresh before a rate-limit sleep). `isCacheablePath` refuses `rate_limit`, `/rate_limit` and `graphql`.
- **Coordination, #6656 (PR #6657, session ci-verdict-gates):** it changes `ci-source.js`'s `gh()` helper (retries 3 → 5 with 1/2/5/15 s backoff, a rate-limit sleep that calls `runner(['api','rate_limit','--jq','.resources.core.reset'])`), adds a `reuseCiVerdict` export and a grace-window poll through `ghJson`. This plan changes **only** `ghJson`'s GET path and adds a `ghCache` parameter; `gh()` and the retry loop stay untouched so the two compose. Whoever lands second rebases.
- **Coordination, dispatch#3234 (session gh-app-fleet):** a hub read cache may later sit in front of the helper. The helper takes an optional `source` with `get(url) -> { status: 'hit', body, etag } | { status: 'miss' } | { status: 'unavailable' }`; anything but `hit` (and a thrown `get`) falls through to the direct conditional GET. No source is wired today (`source` defaults to `null`). The token lookup stays in one place: every call still goes through the caller's `gh` runner, which reads gh's keyring.
- Test runs never touch the machine cache: `tools/run-tests.js`'s `runnerChildEnv` sets `CT_GH_CACHE_DIR: 'off'` (a relative value switches the cache off, the `CT_HOOKS_REPO_INFO_STORE` precedent in `plugin/bin/lib/hooks/repo-info-cache.js`'s `storeBypassed`). With the cache off every migrated site sends exactly one plain call per read, as today; a test that exercises the cache passes an absolute temp dir.
- Repository identity TTL: `REPO_IDENTITY_TTL_MS = 24 * 60 * 60 * 1000`. The identity fetch is always `gh repo view [slug] --json nameWithOwner,owner,name,url,defaultBranchRef,isPrivate` (constant `IDENTITY_FIELDS`), whatever field the caller needs.
- gh-api-module-pattern (`.claude/skills/gh-api-module-pattern/SKILL.md`), quoted:
  - "The module takes `runner(args)`, invoked as if `gh ${args.join(' ')}`, returning stdout; a throw is a failed call."
  - "**Every real spawn passes `windowsHide: true` in a form `tests/windows-hide-spawn-conformance.test.js` can see.**"
  - "**Every `gh` spawn wraps its options in `plugin/bin/lib/repo-resolve.js`'s `ghOptions(args, …)`.**"
  - "Tests never touch real `gh`: fake runners branch on the `args` shape … and `throw new Error('unexpected ' + args.join(' '))` on anything unhandled — a wrong endpoint fails loudly instead of passing silently. Record values inside the runner, assert after it returns"
  - "**A fake `gh` that returns a fixed full row ignores the `--json` field list, so a test using it cannot see the list shrink.** When a module's correctness depends on a field it requests, assert the recorded argv's field list"
  - "**A `gh api` list read owes it as well, because one page of large objects passes 1 MiB by itself.**" (`maxBuffer: LARGE_MAX_BUFFER_BYTES` stays in every list-read runner's options literal)
  - "**Bound every remote-contacting call on the seam; a local-only call owes no bound.**"
  - "**Inside `plugin/bin/lib/reconcile/`, a runner spawns through `timing.js`'s `execFileSyncTimed` / `execFileAsyncTimed`, never `child_process` directly.**"
- gh-api-module-pattern `caching-and-locks.md`, quoted: "only the exact read shape is memoized … and every other call executes; a throw or an unparseable response is never cached, so the next call retries rather than replaying a failure". And: "**Starting to cache a verdict reopens the timeout check its producer chose for a retry.**" — this plan caches only a successful identity read, never `detectIntegrationModel`'s timeout or degrade verdict.
- Source-scan suites walking `plugin/bin/`: `tests/windows-hide-spawn-conformance.test.js` (literal `windowsHide` in each spawn's own options), `tests/path-guard-conformance.test.js` (no bare `fs.existsSync`/`fs.realpathSync`; use `plugin/bin/lib/path-guard`'s helpers or `json-store.readJsonFile`'s fallback), `tests/gh-host-seam-conformance.test.js` (every `gh` spawn through `ghOptions`). The new module spawns nothing itself: it only calls the runner it is given.
- Skill files edited here stay far under `RAIL_BYTES` (52,500 B): `_shared/express-lane.md` and `review/review-effort-derivation.md` each shrink or stay flat (measured in Task 11).
- Commit messages: `{Verb} {what} — refs #6658`, ending with the `Claude-Session:` trailer.

## Review Focus

1. A `304` arrives but the cached entry it was conditioned on was replaced or pruned by another process between `args` and `settle` → the helper must serve the body it sent the ETag for (captured at request time), never a newer or missing one. Test in Task 2.
2. A corrupt or half-written cache file (another process mid-rename, a truncated write) → read as a miss, a plain call, no throw. Test in Task 2.
3. The census log carries a torn record (two processes' appends interleaved, or a record cut off at the window's end) → the report skips it and counts it as `torn`, never shifts every later field. Test in Task 1.
4. `CT_GH_CACHE_DIR` relative, empty, or naming an unwritable dir → cache off (relative) or a silent best-effort write failure (unwritable); the read still returns the live answer. Test in Task 2.
5. A repository renamed or made private while a 24 h identity entry is live → callers that only compare slugs keep working (GitHub redirects); the visibility consumer is the one place a stale value widens exposure, so `readRepoIdentity` takes `maxAgeMs` and `walkthrough/exposure.js` passes `REPO_VISIBILITY_MAX_AGE_MS = 60 * 60 * 1000` (decided by the user at plan review, Reading B — the spec's `## Plan Review Clarifications`): a repository made private reads as public to the exposure check for at most one hour. Test in Task 10.

---

### Task 1: The `gh` call census (shim + report)

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tools/gh-census/gh-shim.sh` (already written in the worktree; this task adds its test)
- Create: `tools/gh-census/report.js`
- Test: `tests/gh-census/report.test.js`, `tests/gh-census/shim.test.js`

**Interfaces:**
- Produces: `parseCensus(buffer) -> { records: Array<{ ts, pid, ppid, session, cwd, parent, argv }>, torn: number }`; `classifyCall(argv) -> { api: 'rest'|'graphql'|'none', write: boolean, endpoint: string }`; `callSite(parent) -> string`; `summarize(records, { from, to, sessions }) -> { total, bySite: [{ site, endpoint, api, write, count }], bySession: [{ session, cwd, first, last, rest, graphql, writes }], totals: { restRead, restWrite, graphqlRead, graphqlWrite, none } }`; CLI `node tools/gh-census/report.js <calls.nul> [--from ISO] [--to ISO] [--session id[,id]] [--json]`, exit 0 / 2 usage.
- The record format is the shim's header comment: NUL-terminated fields `GHC1, UTC time, pid, parent pid, session id, cwd, parent command, argc, argv…`.

- [ ] **Step 1: Write the failing tests** — `report.test.js`: `parseCensus` reads two records and an empty argument (`--jq ''`) and an argument carrying a newline; a record whose argc runs past the end of the buffer, and a record whose next `GHC1` arrives before argc arguments, each count as `torn: 1` and leave the following record intact. `classifyCall` table: `['api','graphql',…]` → graphql read; `['api','graphql','-f','query=mutation …']` → graphql write; `['api','repos/{owner}/{repo}/pulls/1']` → rest read, endpoint `repos/{owner}/{repo}/pulls/N`; `['api','-X','PATCH',…]` and `['api','--method','POST',…]` and `['api', …, '-f','x=1']` (fields without `-X` imply POST) → rest write; `['pr','view',…]`, `['issue','view',…]`, `['pr','list',…]`, `['issue','list',…]`, `['repo','view',…]`, `['api','graphql']` → graphql read; `['run','list',…]`, `['run','view',…]` → rest read; `['issue','edit',…]`, `['pr','edit',…]`, `['issue','comment',…]`, `['label','create',…]` → write (`issue edit`/`pr edit`/`issue comment` graphql, `label create` rest); `['--version']`, `['auth','status']` → `api: 'none'`. `callSite`: `node /x/plugin/bin/verify.js --run …` → `bin/verify.js`; `/bin/zsh -c source …` → `agent-shell`. `summarize` with `from`/`to` keeps only records inside the window. `shim.test.js`: run `tools/gh-census/gh-shim.sh` with `GH_CENSUS_REAL_GH` pointing at a stub script that prints its argv and exits 3, `GH_CENSUS_DIR` a temp dir whose `until` holds a future epoch → stdout is the stub's, exit code 3, one record whose argv round-trips through `parseCensus`; with `until` in the past → no record and the same stdout/exit; with no `until` file → no record.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/gh-census` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `tools/gh-census/report.js` with the `run(argv, deps)` CLI seam; the text output is a per-site table sorted by count, a totals line (`REST reads N, REST writes N, GraphQL reads N (≈ points), GraphQL writes N, other N`) and a per-session table. GraphQL points are counted as one per GraphQL request and the output says so.
- [ ] **Step 4: Run** `node tools/run-tests.js tests/gh-census` — Expected: PASS.
- [ ] **Step 5: Real-input probe** — run `node tools/gh-census/report.js ~/.cache/claude-tweaks/gh-census/calls.nul` on the live fleet-window log (installed 11:18:49Z 2026-12-05) and paste its totals line and top ten sites into the task report.
- [ ] **Step 6: Commit** `git add tools/gh-census tests/gh-census` — `Add the gh call census — refs #6658`.

### Task 2: The gh cache store and conditional GET helper

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/gh-cache/store.js`, `plugin/bin/lib/gh-cache/conditional-get.js`
- Modify: `tools/run-tests.js` (`runnerChildEnv`: add `CT_GH_CACHE_DIR: 'off'`), `docs/plugin-structure.md` (one sentence in the `plugin/bin/lib/` line naming `gh-cache/`)
- Test: `tests/bin-lib/gh-cache/conditional-get.test.js`, `tests/bin-lib/gh-cache/store.test.js`

**Interfaces:**
- Produces (`store.js`): `GH_CACHE_DIR_ENV = 'CT_GH_CACHE_DIR'`; `cacheDir({ env = process.env, homeDir = os.homedir } = {}) -> string|null` (absolute override → it; any other non-empty value → `null`; unset → `path.join(homeDir(), '.claude-tweaks', 'gh-cache')`); `readEntry(dir, kind, key) -> object|null`; `writeEntry(dir, kind, key, value) -> boolean` (atomic via `json-store.writeJsonFile`, never throws, prunes `kind`'s directory to `MAX_ENTRIES[kind]` oldest-mtime-first after the write; `MAX_ENTRIES = { conditional: 1000, identity: 200 }`); `repoKey({ cwd, repo, env }) -> string|null` — `repo` given (`owner/name` or `host/owner/name`) → `host/owner/name` lower-cased with host defaulting to `github.com`; else the cwd's origin through `repo-resolve.js`'s `originUrl` + `gateOriginRepo` (a refusal, a throw or no spec → `null`). A cwd-keyed read under a non-empty `env.GH_REPO` returns `null`: gh addresses `GH_REPO`'s repository there, not the origin, so the read runs uncached (`GH_HOST` is already folded in by `gateOriginRepo`).
- Produces (`conditional-get.js`): `isCacheablePath(apiPath) -> boolean`; `isNotModified(stdout) -> boolean`; `tolerateNotModified(run) -> run` (a thrown error whose `stdout` starts with a `304` status line is returned as that stdout; works for a run that returns a value or a promise); `splitResponse(stdout) -> { status: number, headers: Map<string,string>, body: string }`; `conditionalGetter({ cwd, env, repo, dir, source = null, now = Date.now }) -> { enabled: boolean, get(apiPath, run) -> string, getAsync(apiPath, run) -> Promise<string> }`. `get`/`getAsync` return the response body text. Disabled (no cache dir, no repo key, or a path `isCacheablePath` refuses) → exactly one `run(['api', apiPath])` and its stdout returned unchanged. Enabled → `source.get(url)` first when a source is given (`hit` → its body); then `run(['api', '-i', ...(etag ? ['-H', `If-None-Match: ${etag}`] : []), apiPath])` through `tolerateNotModified`; `304` → the body of the entry whose ETag was sent; `2xx` with an `Etag` → stored `{ etag, body, storedAt }` and returned; `2xx` without one → returned, nothing stored; any other status → thrown like a failed call.
- The cache key is `repoKey + '::' + apiPath` with `{owner}`/`{repo}` expanded from the key.

- [ ] **Step 1: Write the failing tests** — `conditional-get.test.js`, each with a temp `dir` and an explicit `repo: 'o/r'`, and a counting fake `run` that throws `unexpected` on any other argv:
  - `AC1.1: a repeated read whose answer did not change is served by a 304 and the cache` — first call: fake answers `HTTP/2.0 200 OK\r\nEtag: W/"a"\r\n\r\n{"n":1}`, returns `{"n":1}`; second call: the recorded argv carries `-H`, `If-None-Match: W/"a"`; fake throws an error with `stdout: 'HTTP/2.0 304 Not Modified\r\nEtag: "a"\r\n\r\n'`, `stderr: 'gh: HTTP 304\n'`; result is `{"n":1}`.
  - `AC1.1: a changed answer replaces the cache` — third call answers `200` with `Etag: W/"b"` and `{"n":2}`; a fourth call sends `If-None-Match: W/"b"` and a `304` returns `{"n":2}`.
  - a `304` after the entry file was deleted between `args` and `settle` still returns the body of the ETag that was sent (Review Focus 1).
  - a corrupt entry file (`{"etag":`) → plain `-i` call without `-H`, no throw (Review Focus 2).
  - `rate_limit`, `/rate_limit` and `graphql` → `run(['api', path])` with no `-i`, nothing written.
  - cache off (`dir` omitted, `env: { CT_GH_CACHE_DIR: 'off' }`) → one plain `run(['api', path])`, stdout returned unchanged.
  - a `500` status in stdout is thrown and nothing is stored; a thrown non-304 error propagates unchanged (same object).
  - `getAsync` with a run returning promises behaves like `get` for the 200/304 pair.
  - `source`: `hit` → no `run` call; `miss`, `unavailable` and a throwing `get` → the conditional call runs.
  - `store.test.js`: `cacheDir` for absolute, relative (`off`), empty and unset values; `writeEntry` into an unwritable dir returns `false` without throwing (Review Focus 4); pruning keeps the newest `MAX_ENTRIES` (test with a small injected max); `repoKey` for `o/r`, `GHE.example.com/O/R`, a cwd with no origin (`null`), and a cwd with an origin under `env: { GH_REPO: 'other/repo' }` (`null`); an explicit `repo` under `GH_REPO` still keys on `repo`.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/gh-cache` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** both files. The module header of `conditional-get.js` documents the `source` seam (Global Constraints), the `304`-exits-1 fact, and that concurrent writers race last-writer-wins on one entry (both answers are valid; no lock).
- [ ] **Step 4: Run** `node tools/run-tests.js tests/bin-lib/gh-cache tests/windows-hide-spawn-conformance.test.js tests/path-guard-conformance.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Add a conditional-request cache for gh api reads — refs #6658`.

### Task 3: CI-source polling through the conditional cache

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/ci-source.js` (`fetchCiVerdict` signature and `ghJson`, lines 183-215)
- Test: `tests/bin-lib/verify/ci-source.test.js` (existing file; add cases)

**Interfaces:**
- Consumes: `conditionalGetter` from Task 2.
- Produces: `fetchCiVerdict({ …, ghCache })` — `ghCache` defaults to `conditionalGetter({ cwd: cwd || process.cwd() })`. `ghJson(args)` routes `args.length === 2 && args[0] === 'api'` through `ghCache.getAsync(args[1], (a) => gh(a))`; every other call (`--paginate`, `--jq`, the log read) keeps `gh(args)`. `gh()` itself is not edited.

- [ ] **Step 1: Write the failing test** — `AC1.1: a repeated CI-source poll whose answer did not change is served by a 304 and the cache`: a `ghCache` built with a temp `dir` and `repo: 'o/r'`, a fake runner where the first `workflows/ci.yml/runs` read answers `200` + `Etag` with an in-progress run and the second answers a thrown `304` (stdout status line only); the jobs read answers the completed job on the second poll; the verdict is `used: true`, and the second runs read's recorded argv carries `If-None-Match`. A second case: with `ghCache` disabled (`CT_GH_CACHE_DIR: 'off'`) the recorded argv list equals today's (`['api', 'repos/{owner}/{repo}/…']`, no `-i`).
- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/verify/ci-source.test.js` — Expected: the new case FAILs.
- [ ] **Step 3: Implement** the `ghCache` parameter and the `ghJson` route.
- [ ] **Step 4: Run** `node tools/run-tests.js tests/bin-lib/verify` — Expected: PASS (every existing case unchanged).
- [ ] **Step 5: Commit** — `Route CI-source polls through the conditional cache — refs #6658`.

### Task 4: The other polling reads (wait-for, pr-checks)

**Role:** integration

**Files:**
- Modify: `plugin/bin/wait-for.js` (`runner`'s `--run` branch, lines 33-38), `plugin/bin/pr-checks.js` (`readBase`'s three `gh api` GETs, lines 139-143), `plugin/bin/lib/pr-checks/ready-run.js` (its `gh api` GETs at lines 103, 115, 125, 216)
- Test: `tests/bin-lib/wait-for/` and `tests/bin-lib/pr-checks/` (existing suites; add cases)

**Interfaces:**
- Consumes: `conditionalGetter` (Task 2).
- `wait-for.js --run N`: `gh run view N --json status,conclusion` becomes `conditionalGetter({ cwd, env }).get('repos/{owner}/{repo}/actions/runs/N', run)` where `run` is the existing `execFileSync('gh', …, ghOptions(…))` call shape; the parsed REST object's `status`/`conclusion` are returned as `{ status, conclusion }` (REST and `gh run view` use the same words: `queued|in_progress|completed`, `success|failure|…|null`).
- `pr-checks.js readBase` and `ready-run.js`: each plain `deps.gh(['api', path])` GET (no `--jq`, no `--paginate`) goes through one getter per invocation. `readBase`'s `commits/{ref}` read uses `--jq .sha`; it becomes a getter read of `commits/{ref}` with `.sha` taken in JS. A GET that keeps a `--paginate` stays as it is.

- [ ] **Step 1: Write the failing tests** — `wait-for --run` with a temp cache and a fake runner: the second poll's argv carries `If-None-Match` and a `304` keeps the earlier `{ status: 'in_progress', conclusion: null }`; a later `200` with `completed`/`success` ends the wait. `pr-checks` base read: with the cache off, the recorded argv for the base tip read is `['api', 'repos/{owner}/{repo}/commits/main']` (no `--jq`) and the `.sha` is still taken.
- [ ] **Step 2: Run** the touched suites — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the touched suites — Expected: PASS.
- [ ] **Step 5: Commit** — `Route wait-for and pr-checks REST polls through the conditional cache — refs #6658`.

### Task 5: PR status and run-list polls read over REST, through the conditional cache

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/gh-cache/pr-state.js`
- Modify: `plugin/bin/pr-checks.js` (`classifyPr`'s `gh pr view` and `gh run list --commit` reads; `readBase`'s `gh run list --commit`)
- Test: `tests/bin-lib/gh-cache/pr-state.test.js`, `tests/fixtures/gh-cache/pr-state-*.json` (captured from real answers), `tests/bin-lib/pr-checks/` (existing suites)

**Interfaces:**
- Consumes: `conditionalGetter` (Task 2).
- Produces: `readPullRest({ getter, run, pr }) -> { state, mergeStateStatus, mergeable, headRefOid, baseRefName, createdAt, isDraft }` from `repos/{owner}/{repo}/pulls/{pr}`: `state` is `'MERGED'` when `merged` is true, else `state.toUpperCase()`; `mergeStateStatus` is `(mergeable_state || 'unknown').toUpperCase()`; `mergeable` is `'MERGEABLE'` for `true`, `'CONFLICTING'` for `false`, `'UNKNOWN'` for `null`; `headRefOid` `head.sha`, `baseRefName` `base.ref`, `createdAt` `created_at`, `isDraft` `draft === true`. `readRollupRest({ getter, run, sha }) -> Array<entry>|null` from `commits/{sha}/check-runs?per_page=100` and `commits/{sha}/status?per_page=100`, entries shaped as `gh pr view --json statusCheckRollup` returns them for the fields `plugin/bin/lib/pr-checks/classify.js` reads (`name`, `status`, `conclusion`, `detailsUrl`, `startedAt`, `completedAt`, `workflowName` on a CheckRun; `context`, `state`, `targetUrl`, `startedAt` on a StatusContext; `__typename` on both); a page whose `total_count` exceeds its length returns `null` (the caller treats it as a failed read, never a partial rollup). `readHeadRunsRest({ getter, run, sha }) -> Array<row>` from `actions/runs?head_sha={sha}&per_page=100`, rows shaped as `gh run list --json` `HEAD_RUN_FIELDS` returns them (`classify.js`'s constant).
- `pr-checks.js` PR mode reads `readPullRest` + `readRollupRest` in place of `gh pr view`, and `readHeadRunsRest` in place of `gh run list --commit`; the input it hands `classify` is unchanged in shape. The REST field names, case and value vocabularies (`queued`/`QUEUED`, `""` versus `null` for a pending conclusion, `name` versus `display_title`, how `workflowName` is derived) are taken from the probe in Step 1, never from memory.

- [ ] **Step 1: Real-input probe** — for one open PR with a finished CI run and one with a run in progress (`gh pr list --state open --limit 5`), capture `gh pr view N --json state,mergeStateStatus,mergeable,headRefOid,baseRefName,createdAt,isDraft,statusCheckRollup`, `gh run list --commit {head} --limit 100 --json databaseId,name,workflowName,status,conclusion,url,startedAt,event,createdAt`, and the REST `pulls/N`, `commits/{head}/check-runs?per_page=100`, `commits/{head}/status?per_page=100` and `actions/runs?head_sha={head}&per_page=100` answers, into `tests/fixtures/gh-cache/pr-state-*.json` (record numbers and URLs as captured; no tokens). Write the field mapping from what they show into the task report.
- [ ] **Step 2: Write the failing tests** — `pr-state.test.js`: for each captured pair, the REST-derived pull fields, rollup and run rows deep-equal the `gh` answers on every field `classify.js` reads (rollup and rows compared as multisets keyed by name/context and databaseId); a truncated check-runs page returns `null`; with a temp cache a second read of an unchanged answer sends `If-None-Match` and a `304` returns the same result. `pr-checks` suites: PR mode with REST fakes yields the same verdicts the existing GraphQL-fake cases yield.
- [ ] **Step 3: Run** the two suites — Expected: FAIL.
- [ ] **Step 4: Implement** `pr-state.js` and the `pr-checks.js` reads.
- [ ] **Step 5: Run** `npm test` — Expected: PASS for every selected file, plus `tests/windows-hide-spawn-conformance.test.js` and `tests/path-guard-conformance.test.js`.
- [ ] **Step 6: Commit** — `Read PR status and head runs over REST through the conditional cache — refs #6658`.

### Task 6: The driver's merge-watch poll reads over REST

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/driver/merge.js` (`gateReads`, the read `pollUntilDecided` repeats every `MERGE_WATCH_POLL_MS`)
- Test: `tests/bin-lib/driver/merge.test.js` (existing suite)

**Interfaces:**
- Consumes: `readPullRest`, `readRollupRest`, `readHeadRunsRest` (Task 5).
- `gateReads` reads `state`, `mergeStateStatus`, `mergeable`, `headRefOid`, `createdAt` and the rollup through Task 5's readers (one getter per driver run, so the watch's polls share it) and the head runs through `readHeadRunsRest`. The other `gh pr view` reads in merge.js (`CONFIRM_FIELDS`, `REREAD_FIELDS`, `isDraft`) are one-shot and stay as they are. A `null` rollup takes the existing `checks-read-failed` path.

- [ ] **Step 1: Write the failing test** — a merge watch over three polls where the PR and check answers do not change: polls two and three send `If-None-Match` on every REST read, the fake answers `304`, and the watch reaches the same decision as today's GraphQL-fake case.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/driver/merge.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement**, updating the suite's fakes keyed on the old `gh pr view --json ${GATE_FIELDS}` and `gh run list` argv.
- [ ] **Step 4: Run** `npm test` — Expected: PASS for every selected file.
- [ ] **Step 5: Commit** — `Read the driver's merge-watch poll over REST through the conditional cache — refs #6658`.

### Task 7: The repository identity reader

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/gh-cache/repo-identity.js`
- Test: `tests/bin-lib/gh-cache/repo-identity.test.js`

**Interfaces:**
- Consumes: `store.js`'s `cacheDir`, `readEntry`, `writeEntry`, `repoKey` (Task 2).
- Produces: `IDENTITY_FIELDS = 'nameWithOwner,owner,name,url,defaultBranchRef,isPrivate'`; `REPO_IDENTITY_TTL_MS`; `identityArgs(repo) -> string[]` (`['repo', 'view', ...(repo ? [repo] : []), '--json', IDENTITY_FIELDS]`); `readRepoIdentity({ run, cwd, repo = null, env = process.env, dir, now = Date.now, maxAgeMs = REPO_IDENTITY_TTL_MS }) -> { nameWithOwner, owner, name, url, defaultBranch, isPrivate }` with sync `run(args) -> stdout`; `readRepoIdentityAsync(same options; run may return a promise) -> Promise<identity>`.
- The identity maps the answer field by field, each `null` when absent: `nameWithOwner`, `owner` (`parsed.owner.login`), `name`, `url`, `defaultBranch` (`parsed.defaultBranchRef.name`), `isPrivate` (`true` only for `parsed.isPrivate === true`, else `false` when present, `null` when absent). Each caller keeps validating the one field it uses, as it does today. A thrown `run` propagates unchanged; unparseable stdout throws `Error('gh repo view: unparseable answer')`. Only a complete answer (a non-empty `nameWithOwner`) is stored; a partial one is returned and not stored.

- [ ] **Step 1: Write the failing tests** — a temp `dir` and a counting fake `run` answering the full identity JSON: `AC2.1: gh repo view runs at most once per repository per TTL — a second read is a cache hit` (two reads with `repo: 'o/r'`, one `run` call, deep-equal identities); a read past `REPO_IDENTITY_TTL_MS` (injected `now`) calls `run` again; `maxAgeMs: 0` always calls; a throwing `run` stores nothing and the next read calls again; a partial answer (`{"owner":{"login":"o"},"name":"r"}`) is returned with `nameWithOwner: null` and the next read calls again; two different repos are two calls; the recorded argv's `--json` value is exactly `IDENTITY_FIELDS`; cache off (`env: { CT_GH_CACHE_DIR: 'off' }`) → one call per read; `readRepoIdentityAsync` hits the same entry.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/gh-cache/repo-identity.test.js` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `repo-identity.js`; its header states the TTL, the stale-visibility trade-off (Review Focus 5) and the complete-answer-only rule.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `Add a cached repository identity reader — refs #6658`.

### Task 8: The integration-model probe and the claim-store slug read

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/policy-schema.js` (`detectIntegrationModel`'s probe, lines ~1112-1130), `plugin/bin/lib/issues/claim-store.js` (`resolveRepoSlugOrThrow`, line 346)
- Test: `tests/policy-schema.test.js`, `tests/bin-lib/issues/claim-store.test.js`; fakes keyed on the old argv in `tests/helpers/fake-gh.js`, `tests/forge-probe-env.test.js`, `tests/hooks-event-env.test.js`, `tests/gh-host-seam-behavior.test.js`, `tests/bin-lib/claim-targets/claim-targets.test.js`, `tests/plan-review-answer.test.js`, `tests/bin-lib/dispatch/queue-pull-fixtures.js` (update only what goes red)

**Interfaces:**
- Consumes: `readRepoIdentity` (Task 7).
- `detectIntegrationModel`'s `probe()` calls `readRepoIdentity({ run: (args) => execFileSync('gh', args, ghOptions(args, { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'], timeout: ghTimeoutMs, encoding: 'utf8', windowsHide: true, ...(env ? { env } : {}) }, ghDeps)), cwd: repoRoot, env })`. Its retry loop, timeout classification (`err.code === 'ETIMEDOUT' || err.signal` → `'timeout'`, `ENOENT` → `'absent'`, else `'exit'`) and degrade report stay as they are; an unparseable answer classifies as `'exit'` (it is a definitive non-answer, never a timeout). A cached identity answers `'ok'` with no spawn. Only success is ever cached (Global Constraints, the verdict-caching rule).
- `claim-store.resolveRepoSlugOrThrow(runGh)` returns `readRepoIdentity({ run: runGh, cwd: process.cwd() }).nameWithOwner` (`null` when absent, as the empty answer does today). This one change carries `claim-targets.js`, `dispatch-resume.js` and `plan-review-answer.js`, which reach `gh repo view` only through it.

- [ ] **Step 1: Write the failing tests** — `policy-schema.test.js`: with a temp cache dir holding a fresh identity for the fixture repo's origin, `detectIntegrationModel` returns `'pr-first'` and the `execFileSync` recorder (the one `tests/helpers/gh-timeout-probe.js` uses) sees no `gh` spawn; with an empty cache it sends `identityArgs(null)` once and a second call with the same dir sends none. `claim-store.test.js`: `resolveRepoSlugOrThrow` sends `identityArgs(null)` and returns `nameWithOwner`.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/policy-schema.test.js tests/bin-lib/issues/claim-store.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** both changes. Run `npm test` (impact selection) and update each listed fake that goes red to answer `identityArgs(…)`; a fake that answers any `repo view` with partial JSON stays as it is.
- [ ] **Step 4: Run** `npm test` — Expected: PASS for every selected file.
- [ ] **Step 5: Commit** — `Read the integration-model probe and claim slug through the identity cache — refs #6658`.

### Task 9: The CLI `gh repo view` sites

**Role:** integration

**Files:**
- Modify: `plugin/bin/learned-skills-pr.js` (`repoView` → `nameWithOwner`), `plugin/bin/activity-gather.js` (explicit `slug` → `nameWithOwner`), `plugin/bin/closing-links.js` (explicit `host/owner/repo` → `defaultBranch`), `plugin/bin/pr-early-open.js` (`nameWithOwner`, `url`, `defaultBranch`)
- Test: `tests/bin-lib/learned-skills/drain-cli.test.js`, `tests/bin-lib/activity/gather-cli.test.js`, `tests/bin-lib/flow/closing-links-cli.test.js`, `tests/pr-early-run-lifecycle.test.js` and each CLI's other suites that go red

**Interfaces:**
- Consumes: `readRepoIdentity`, `identityArgs` (Task 7). Each site passes its existing runner as `run` and its own cwd; an explicit repository argument at the old call becomes `repo`. Each site keeps its current handling of an empty or missing field.

- [ ] **Step 1: Write the failing tests** — one case per CLI asserting the recorded argv is `identityArgs(…)` (with the explicit repository where the site passes one) and that the field it uses is read from the full identity JSON.
- [ ] **Step 2: Run** the four suites — Expected: FAIL.
- [ ] **Step 3: Migrate** the four sites; update fakes keyed on the old argv.
- [ ] **Step 4: Run** `npm test` — Expected: PASS for every selected file.
- [ ] **Step 5: Commit** — `Read repo identity through the cache in four CLIs — refs #6658`.

### Task 10: The library `gh repo view` sites, and the single-site pin

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/merge-verification.js` (`defaultBranch`), `plugin/bin/lib/wrap-up/pack.js` (`defaultBranch`), `plugin/bin/lib/walkthrough/exposure.js` (`isPrivate`, `maxAgeMs: REPO_VISIBILITY_MAX_AGE_MS`), `plugin/bin/lib/release-preflight/pack.js` (async, `nameWithOwner`, `url`), `plugin/bin/lib/issues/author-association.js` (`owner`, `name`)
- Test: `tests/bin-lib/gh-cache/repo-view-single-site.test.js` (create); `tests/merge-verification.test.js`, `tests/bin-lib/wrap-up/pack.test.js`, `tests/bin-lib/walkthrough/exposure.test.js`, `tests/bin-lib/release-preflight/pack.test.js`, `tests/bin-lib/issues/author-association.test.js`, `tests/delete-ledger-verb.test.js`, `tests/bin-lib/wrap-up/ledger-write.test.js` and the other suites that go red

**Interfaces:**
- Consumes: `readRepoIdentity`, `readRepoIdentityAsync` (Task 7). `exposure.js` exports `REPO_VISIBILITY_MAX_AGE_MS = 60 * 60 * 1000`.

- [ ] **Step 1: Write the failing tests** — `repo-view-single-site.test.js`: `AC2.1: gh repo view is sent from one site across all plugin CLIs` — walk `plugin/bin/**/*.js` and assert that a `'repo'` argv element followed by `'view'` (`/['"]repo['"]\s*,\s*['"]view['"]/`) occurs only in `plugin/bin/lib/gh-cache/repo-identity.js`; a go-red case runs the checker on an inline source string carrying `['repo', 'view']`. `exposure.test.js`: an identity entry older than `REPO_VISIBILITY_MAX_AGE_MS` is re-read (Review Focus 5). One argv case per migrated module, as in Task 9. The census caught `tests/delete-ledger-verb.test.js`, `tests/bin-lib/wrap-up/pack.test.js` and `tests/bin-lib/wrap-up/ledger-write.test.js` sending real `gh repo view --json defaultBranchRef` calls from temp fixture repos through `pack.js`'s default-branch fallback: those suites inject a fake `ghSync` that answers `identityArgs(null)` (or throws), so no test reaches live GitHub; assert the fake was called where the fallback is the case under test.
- [ ] **Step 2: Run** the single-site test and the five suites — Expected: FAIL.
- [ ] **Step 3: Migrate** the five sites. Then `grep -rn "repo view" plugin/bin` and migrate any remaining `gh repo view` call.
- [ ] **Step 4: Run** `npm test` — Expected: PASS for every selected file, the single-site test included.
- [ ] **Step 5: Commit** — `Read repo identity through the cache in the library sites — refs #6658`.

### Task 11: In-run re-reads of the run's own record read the materialized spec

**Role:** integration

**Files:**
- Modify: `plugin/skills/_shared/express-lane.md`, `plugin/skills/review/review-effort-derivation.md`, `plugin/skills/flow/materialize.md` (the header-field table's `risk` row: review's effort tier is now its mechanical reader)
- Test: `tests/run-record-reread-conformance.test.js` (create)

**Interfaces:**
- `express-lane.md` step 2: the record's title and body come from the read the entry already made (on `/flow`, Step 1's Resolution; on `/dispatch`, the Task brief's record body); a fresh `gh issue view {n} --json number,title,body` is only for an entry that holds neither.
- `review-effort-derivation.md` step 2: inside a run (`$PIPELINE_RUN_DIR` set and `{run-dir}/work/{n}-spec.md` present) the `risk:`/`size:` lines of the spec's header answer; the fresh `gh issue view {n} --json labels` read stays for a standalone `/review #N`.
- Follows `.claude/skills/skill-prose-conformance-tests/SKILL.md` (read it before writing the test).

- [ ] **Step 1: Measure** both skill files with `wc -c` against `RAIL_BYTES` (52,500) and record the numbers in the task report.
- [ ] **Step 2: Write the failing test** — `AC3.1: the skill text no longer asks for a fresh gh issue view of the run's own record where the snapshot answers`: express-lane.md's step 2 (`**Edit.**` line) names the entry's own read and carries the fresh read only as the fallback for an entry that holds none; review-effort-derivation.md's step 2 names `work/{n}-spec.md` as the in-run source ahead of the `gh issue view {n} --json labels` block. Prove each assertion red against the current text.
- [ ] **Step 3: Run** `node tools/run-tests.js tests/run-record-reread-conformance.test.js` — Expected: FAIL.
- [ ] **Step 4: Edit** the three files per the Interfaces block.
- [ ] **Step 5: Run** the new test and the suites that read these files (`grep -rln "express-lane.md\|review-effort-derivation.md\|materialize.md" tests`) — Expected: PASS.
- [ ] **Step 6: Commit** — `Read the run's own record from its spec in express-lane and review — refs #6658`.

---

## After the build (orchestrator, not a dispatched task)

Waived AC4.1: the before/after figure is a PR-body statement the orchestrator writes from Task 1's report, not a test.

Waived plugin/bin/claim-targets.js: it reaches `gh repo view` only through `claim-store.resolveRepoSlugOrThrow`, changed in Task 8; its suite's fakes are updated there.

1. **Before:** `node tools/gh-census/report.js ~/.cache/claude-tweaks/gh-census/calls.nul` over the 60-minute fleet window (2026-12-05 11:18:49Z–12:18:49Z, installed plugins 6.186.0/6.187.0), per call site and per flow-run session, split by repository (claude-tweaks and dispatch flow sessions both ran in the window, so the dispatch figure is a before figure from real runs). The user chose this fleet window over launched before-runs (2026-12-05).
2. **After:** one headless flow run of the built plugin (`--plugin-dir` this worktree's `plugin/`) on a small ready record, with `PATH` and `GH_CENSUS_DIR` pointing the shim at its own log; `report.js` over that log.
3. Like-for-like limits are stated in the PR, not hidden: the before figure is a per-session mean over real, mixed workloads; the after figure is one run; so the PR also gives a per-call-site table (calls per poll or per read, before and after, from the census and from the tests' recorded argv), which compares the same operations directly.
4. The PR body names the top call sites and states REST requests and GraphQL points per flow run, before and after. Top sites outside this record's scope (the window's leader was `hooks.js reconcile-background`'s per-branch `gh pr list --head`) are routed as follow-up records with the census numbers as evidence.
