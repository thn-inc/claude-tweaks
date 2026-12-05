---
files:
  - plugin/bin/lib/gh-cache/store.js
  - plugin/bin/lib/gh-cache/conditional-get.js
  - plugin/bin/lib/gh-cache/pr-state.js
  - plugin/bin/lib/gh-cache/repo-identity.js
  - plugin/bin/lib/verify/ci-source.js
  - plugin/bin/pr-checks.js
  - plugin/bin/wait-for.js
  - plugin/bin/lib/driver/merge.js
  - plugin/bin/lib/walkthrough/exposure.js
---

# Run Many Sessions Under One GitHub Rate Limit

**Persona:** A maintainer running a fleet: half a dozen `/claude-tweaks:flow` and `/claude-tweaks:dispatch` sessions on one Mac, all on one shared `gh` user token. That token allows 5,000 REST requests and 5,000 GraphQL points an hour. Before #6658 the fleet ran REST dry mid-afternoon. A 60-minute census then counted 2,942 `gh` calls, most of them CI and PR polls whose answer had not changed since the last poll.
**Goal:** Polls and lookups whose answer has not changed stop spending the shared budget, so more sessions fit under the same token.
**Entry point:** Any pipeline step that polls or looks up GitHub state. Examples are `verify.js`'s CI-source verdict, `pr-checks.js --pr`, `wait-for.js --run`, the driver's merge watch, and every `gh repo view`.
**Success state:** An unchanged poll costs a `304`, which GitHub does not count against the rate limit. Repository identity is fetched once per repository per machine per day. The maintainer should feel nothing change except that the rate limit stops running out.

## Steps

### 1. An unchanged poll answers from the cache — `plugin/bin/lib/gh-cache/conditional-get.js`
- **URL:** —
- **Action:** A polling read (CI workflow runs and jobs, the PR's check runs and statuses, a run's status) goes through `conditionalGetter`. The first read stores the body and its `ETag` under `~/.claude-tweaks/gh-cache/conditional/`. Each later poll sends `If-None-Match`. GitHub answers `304 Not Modified` while nothing has changed, and the stored body is served.
- **Should feel:** Invisible. Verdicts, waits and merge decisions come out exactly as before.
- **Should understand:**
  - A `304` costs no rate limit, so a 15-minute wait on a quiet PR now costs about one counted request per endpoint.
  - A changed answer comes back `200` with a new `ETag` and replaces the entry.
  - `/rate_limit` and GraphQL reads are never cached.
  - A non-`304` error reaches the caller in the same shape it had before the cache.
  - PR status and run lists that used to come from GraphQL (`gh pr view --json statusCheckRollup`, `gh run list`) are now REST reads (`plugin/bin/lib/gh-cache/pr-state.js`), so they can be conditional too. A rollup with more than 100 checks is read page by page, and it is never used when only part of it could be read.
- **Red flags:**
  - A verdict that lags a pushed fix. The `ETag` should make that impossible, because GitHub validates it against the resource on every request.
  - A rate-limit error while many sessions sit polling unchanged PRs.

### 2. Repository identity is fetched once a day — `plugin/bin/lib/gh-cache/repo-identity.js`
- **URL:** —
- **Action:** Every `gh repo view` in the plugin goes through `readRepoIdentity`. That covers forge detection, claims, the draft-PR opener, closing links, the wrap-up and release packs, and author association. It fetches owner, name, URL, default branch and visibility in one call and caches the answer for 24 h under `~/.claude-tweaks/gh-cache/identity/`.
- **Should feel:** Nothing visible. Session start and `/claude-tweaks:flow` preflight stop paying a `gh repo view` each.
- **Should understand:**
  - A test pins `['repo', 'view']` to that one module.
  - A read of "this checkout's repository" is reused only by a clone whose remotes match the one that stored it, so another clone with an `upstream` remote, or one after `gh repo set-default`, gets gh's own answer.
  - The walkthrough exposure check re-reads visibility once its copy is an hour old, because a stale "private" could link private content from a repository made public.
  - A partial answer is never stored.
- **Red flags:**
  - A draft PR or a claim aimed at the wrong repository after switching clones.
  - The exposure check still treating a repository as private more than an hour after it was made public.

### 3. Inspect, bypass or clear the cache
- **URL:** `~/.claude-tweaks/gh-cache/`
- **Action:**
  - To look at what is cached, list `~/.claude-tweaks/gh-cache/conditional/` and `identity/`. Each file is one JSON entry.
  - To run one command without the cache, set `CT_GH_CACHE_DIR=off`.
  - To keep the cache somewhere else, point `CT_GH_CACHE_DIR` at an absolute path.
  - To start over, delete the directory.
- **Should feel:** Safe to delete at any time. Nothing is lost but a few refetches.
- **Should understand:**
  - The cache directories are created owner-only (0700, entries 0600), because entries can hold private-repository API bodies.
  - Each kind is pruned to a fixed number of entries, the least recently used first.
  - A relative `CT_GH_CACHE_DIR` value switches the cache off rather than writing into the working directory.
  - With `CT_GH_CACHE_DIR` unset and no home directory to read (no `HOME` and no passwd entry), the cache is off too: every read goes straight to `gh`, and no poll fails because of it.
  - `tools/run-tests.js` sets `CT_GH_CACHE_DIR=off`, and suites that drive a cached read isolate themselves, so a test run never reads or writes the machine cache.
- **Red flags:**
  - Entries readable by other local accounts.
  - A `gh-cache` directory appearing inside a repository checkout.
  - A test run that changes `~/.claude-tweaks/gh-cache`.

## Origin
- Created during build of #6658 (cut the GitHub API calls each session makes: conditional requests and cached reads)
- Steps 1–3 built in this session. The before figure comes from a 60-minute fleet census (`tools/gh-census/`).
- Related: `resolve-the-integration-model-on-a-slow-gh-host-4578.md` (forge detection reads the identity cache), `take-the-full-suite-verdict-from-ci-4347.md` (the CI-source poll), `stop-a-run-on-its-own-red-pr-check-3013.md` (the PR-check gate, now read over REST)
