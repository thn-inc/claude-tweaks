# Claim carries its release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every claim blob either lane writes carries the plugin release (`X.Y.Z`) of the code that wrote it, with one reader (`claimRelease`) and one comparison (`isOlderRelease`) for the engine's later status parts.

**Architecture:** `claimPayload` gains an optional `release` it writes only when it is strict `X.Y.Z`. `plugin-version.js` gains `pluginRelease()` (the running code's own `plugin.json`) and `isReleaseVersion(v)` (the one form check). The four writers pass a release; no lock decision reads it.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T174723-spec-7010/work/7010-spec.md` (record #7010)

Scope keywords: claimPayload

Sole-site proof (`grep -rn "claimPayload" plugin --include=*.js --include=*.md`, run 2026-12-12): code calls at `claim-targets/claim-targets.js:731`, `repair-claim/repair.js:71`, `engine/claim.js:729`; `node -e` calls at `_shared/issue-claims.md:75` and `:356`. Every other hit is descriptive prose or a comment and needs no change: `bin/repair-claim.js:9`, `dispatch/queue-order.js:120`, `_shared/github-write-transport.md:38,45`, `flow/claim-targets.md:166` (and its exit-3 card's holder identity list, which names identity fields, not the release).

Check B no-change classification (plan-audit, 2026-12-12): `docs/plugin-structure.md` (describes repair.js's reclaim as "claimPayload claim marker", still true), `plugin/bin/repair-claim.js` (Task 3's `repairClaim` default supplies the release, so the CLI passes nothing new), and the test files `tests/bin-lib/dispatch/{dispatch-resume-cli,resume-eligibility,shipped-releases,stuck-open-pr}.test.js`, `tests/bin-lib/engine/{coexistence,pause}.test.js`, `tests/bin-lib/reconcile/release-merged.test.js` (they call `claimPayload` without `release` to build fixtures, so their blobs are unchanged; none drives `claim-targets.js`).

## Global Constraints

- Release form is strict `/^\d+\.\d+\.\d+$/`; anything else (`unknown`, `6.2`, `6.201.0-rc.1`, null, a number, a padded string) is silently left out — never a throw in a writer or a reader.
- With no valid release, the blob's keys are exactly today's: `['runId', 'sessionId', 'claimedAt', 'ttlHours', 'host']` (plus `machine` after `host` when given). `release` goes after `host`, and after `machine` when that is given.
- `release` is advisory and diagnostic only: `classifyClaimBlob`, `isStale` (`claims.js`) and `isMine` (`engine/claim.js`) read nothing new.
- No new key names an account or a machine.
- A reclaim writes the release of the code running the reclaim, never the release copied from the claim it replaces.
- Engine load constraint, quoted from `.claude/skills/gh-api-module-pattern/SKILL.md`: "the engine may not load a module that loads `child_process`". `engine/claim.js` requires `issues/claims.js`, so `claims.js` may only add requires of modules that load no `child_process`: `plugin-version.js` (fs, path) and `changelog.js` (no requires) qualify.
- Go-red rule, quoted from `.claude/skills/skill-prose-conformance-tests/SKILL.md`: "A go-red check asserts the presence check fails on the mutated text, never that the removed token is gone."
- Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires. Don't reformat or "improve" adjacent code.
- `plugin/skills/_shared/issue-claims.md` is 50,974 B against the 52,500 B Read-limit rail (`RAIL_BYTES`): 1,526 B of headroom. Task 4 adds about 700 B; if it would cross, cut wording in the added paragraph, never existing content.
- Other governing skills checked: `engine-github-call-naming` (no new GitHub call is added — not applicable), `claim-targets-stop-addition` (no new exit or stop — not applicable).

## Review Focus

1. A release string with surrounding whitespace (`' 6.201.0'`) — `compareVersions` trims, so it would parse there; it must still be left out of the blob and read as null by `claimRelease`. Test in Task 1.
2. A non-string release (`6`, `{}`) passed to `claimPayload` — left out, no throw. Test in Task 1.
3. `claimRelease` on a tombstone, a JSON array and a JSON number — null, no throw. Test in Task 1.
4. `isOlderRelease` handed a malformed claim release (`'6.2'`) — reads as unattributable (true), never a throw; only a malformed `ownRelease` throws. Test in Task 1.
5. `plugin.json` whose `version` is missing or not a string — `pluginRelease` returns null. Test in Task 2.


---

### Task 1: `release` on the claim payload, `claimRelease`, `isOlderRelease`, and `isReleaseVersion`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/plugin-version.js` (add `isReleaseVersion` only; `pluginRelease` is Task 2)
- Modify: `plugin/bin/lib/issues/claims.js`
- Test: `tests/bin-lib/issues/claims.test.js`

**Interfaces:**
- Produces: `isReleaseVersion(v: unknown) -> boolean` in `plugin-version.js` — `typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)`. The one form check; every later task uses it.
- Produces: `claimPayload({ ..., release })` — `release` written into the marker (blob and comment) after `host`/`machine` only when `isReleaseVersion(release)`.
- Produces: `claimRelease(content: string|null|undefined) -> string|null`, exported from `claims.js`.
- Produces: `isOlderRelease(claimRelease: string|null, ownRelease: string) -> boolean`, exported from `claims.js`. Throws `Error` when `!isReleaseVersion(ownRelease)`; a claim release that fails `isReleaseVersion` counts as null (older); otherwise `compareVersions(claimRelease, ownRelease) < 0` (`changelog.js`).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/issues/claims.test.js` (keep the existing machine/keys test unchanged):
  - `AC1.1: claimPayload writes release into the blob and the comment marker` — `JSON.parse(claimPayload({ issueNumber: 1, runId: 'r', sessionId: 's', host: 'h', release: '6.201.0', now: T0 }).fileContent).release === '6.201.0'` and `commentBody` includes `"release":"6.201.0"`; with `machine: 'm'` too, the keys are `[...today's, 'machine', 'release']`.
  - `AC2.1: with no release or release unknown the blob keys are today's` — `Object.keys` equals `['runId', 'sessionId', 'claimedAt', 'ttlHours', 'host']` for each.
  - `AC3.1: a release that is not X.Y.Z is left out and nothing throws` — for each of `'6.2'`, `'6.201.0-rc.1'`, `' 6.201.0'`, `null`, `6`, `{}`: keys equal today's.
  - `AC12.1: the blob keys are today's plus release only` — with `release: '6.201.0'` and no machine, keys equal `[...today's, 'release']`.
  - `AC7.1: classifyClaimBlob gives the same state with and without release` — build live (now = T0), stale (now = T0 + 73h) and tombstone (`{released: true, ...}` with and without `release`) blobs; `state` and `reclaimable` are equal per pair.
  - `AC8.1: claimRelease reads a blob's release` — `'6.201.0'` for a blob holding it; null for a blob without it, `'{not json'`, a blob with `"release": "6.2"`, a blob with `"release": " 6.201.0"`, a tombstone, `'[]'`, `'5'`, `null`.
  - `AC9.1: isOlderRelease is true for null and lower releases` — `isOlderRelease(null, '6.201.0')`, `isOlderRelease('6.199.0', '6.201.0')`, and `isOlderRelease('6.2', '6.201.0')` are true.
  - `AC9.2: isOlderRelease is false for equal and later releases` — `('6.201.0', '6.201.0')` and `('6.202.0', '6.201.0')` are false.
  - `AC9.3: isOlderRelease throws on an own release that is not X.Y.Z` — `assert.throws(() => isOlderRelease('6.199.0', 'unknown'))`, also for `null` and `'6.2'`.
  - `AC5.1: no lock decision reads release` — source pin: `classifyClaimBlob.toString()` and `isStale.toString()` (from `require('../../../plugin/bin/lib/issues/claims')`), and the `isMine` arrow in `plugin/bin/lib/engine/claim.js` (text from `const isMine = ` to the next line equal to `};`), each match neither `/\brelease\b/` nor `/claimRelease/`. Go-red control in the same test: run the same check function over `isMineText.replace('isOwnRunId(', 'blob.release && isOwnRunId(')` and `assert.throws` it; assert the extracted `isMine` text is non-empty and contains `isOwnRunId` so the extraction cannot pass vacuously.
  Proof(public-contract): the claim blob is a cross-release contract read by older sessions; AC2.1's existing-keys pin, AC7.1's same-state test and AC5.1's source pin that classifyClaimBlob, isStale and isMine never read `release` prove an older reader sees a new blob exactly as today.
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/bin-lib/issues/claims.test.js`
  Expected: FAIL (`claimRelease is not a function`, release absent)
- [ ] **Step 3: Implement** `isReleaseVersion` in `plugin-version.js` (export it beside `resolvePluginVersion`); in `claims.js` require `{ isReleaseVersion }` from `../plugin-version` and `{ compareVersions }` from `../changelog`, add `release` to `claimPayload`'s destructured opts and its opts comment, `if (isReleaseVersion(release)) marker.release = release;` after the machine line, and add/export `claimRelease` (never throws: parse in try, non-object/array → null) and `isOlderRelease`. The `isOlderRelease` error message names the bad own release: `isOlderRelease: own release is not X.Y.Z: "${ownRelease}"`.
- [ ] **Step 4: Run to verify they pass**
  Run: `node --test tests/bin-lib/issues/claims.test.js`
  Expected: PASS
- [ ] **Step 5: Commit** `git add plugin/bin/lib/plugin-version.js plugin/bin/lib/issues/claims.js tests/bin-lib/issues/claims.test.js` then `git commit -m "Add claim release to claimPayload — claimRelease and isOlderRelease readers (#7010)"`

### Task 2: `pluginRelease()` — the running code's release

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/plugin-version.js`
- Test: `tests/bin-lib/plugin-version.test.js`

**Interfaces:**
- Consumes: `isReleaseVersion` (Task 1).
- Produces: `pluginRelease(file = PLUGIN_JSON) -> string|null`, exported; `PLUGIN_JSON = path.join(__dirname, '..', '..', '.claude-plugin', 'plugin.json')`. Reads and parses `file`; returns `version` when `isReleaseVersion(version)`, else null; never throws. `resolvePluginVersion` is unchanged.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/plugin-version.test.js`:
  - `AC4.1: pluginRelease returns this checkout's plugin.json version, equal to engineVersion` — `pluginRelease()` equals `JSON.parse(fs.readFileSync('<repo>/plugin/.claude-plugin/plugin.json')).version` and equals `require('<repo>/plugin/bin/lib/engine/files').engineVersion()`.
  - `AC4.2: pluginRelease returns null for a missing, unparseable or non-X.Y.Z file` — three tests with temp files (`fs.mkdtempSync(path.join(os.tmpdir(), ...))`): a path that does not exist; `'{not json'`; `{"version":"6.2"}`. A fourth for Review Focus 5: `{"name":"x"}` and `{"version":6}` → null.
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/bin-lib/plugin-version.test.js`
  Expected: FAIL (`pluginRelease is not a function`)
- [ ] **Step 3: Implement** `pluginRelease` as specified; update the module header comment to name both readers (the `CLAUDE_PLUGIN_ROOT` one and the beside-the-code one).
- [ ] **Step 4: Run to verify they pass**
  Run: `node --test tests/bin-lib/plugin-version.test.js`
  Expected: PASS
- [ ] **Step 5: Commit** `git add plugin/bin/lib/plugin-version.js tests/bin-lib/plugin-version.test.js` then `git commit -m "Add pluginRelease — the running plugin's release from its own plugin.json (#7010)"`

### Task 3: Every code writer passes its release

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/claim-targets/claim-targets.js` (the `claimPayload({` call near line 731, and the deps comment near line 6)
- Modify: `plugin/bin/lib/engine/claim.js` (`claimIssue`, near line 729; the `./files` require on line 44)
- Modify: `plugin/bin/lib/repair-claim/repair.js` (`repairClaim` opts and its reclaim `claimPayload` call)
- Test: `tests/bin-lib/claim-targets/claim-targets.test.js`
- Test: `tests/bin-lib/engine/claim.test.js`
- Test: `tests/bin-lib/repair-claim/repair.test.js`

**Interfaces:**
- Consumes: `claimPayload({ release })` (Task 1), `pluginRelease()` (Task 2), `engineVersion()` (`engine/files.js`).
- Produces: `claim-targets.js` reads `deps.release`: `undefined` → `pluginRelease()`; any other value (null included) is passed as is (claimPayload filters it). `claimIssue` passes `release: engineVersion()` (`'unknown'` is filtered by claimPayload). `repairClaim({ ..., release = pluginRelease() })` passes `release` to the reclaim-mode `claimPayload` only; release mode is unchanged.

- [ ] **Step 1: Write the failing tests**
  - `claim-targets.test.js`: `AC10.1: a claim written by claim-targets holds the release deps.release gave` — with the suite's existing fake `ghApi`/`gh` and `baseDeps`, set `deps.release = '6.201.0'`, claim an absent target, and assert the written blob content parses with `release === '6.201.0'`; a second case with `deps.release = null` writes no `release` key.
  - `engine/claim.test.js`: `AC10.2: an engine claim holds engineVersion()` — drive `claimIssue` with the suite's existing fake `github` (the `go` helper) on an absent claim and assert the written blob's `release === engineVersion()` (`require` of `plugin/bin/lib/engine/files`).
  - `repair.test.js`: `AC6.1: a reclaim of a claim that held release 6.100.0 writes the reclaimer's release` — the fake runner serves an unreadable blob whose text contains `"release":"6.100.0"` (e.g. `'{"runId":"old","release":"6.100.0"'`, truncated so it classifies unreadable); `repairClaim({ ...base, mode: 'reclaim', reason: 'r', release: '6.201.0', runner })` writes content whose `release === '6.201.0'`; with `release: null` the written content has no `release` key. `AC10.3: a reclaim by repair.js holds the release` — with no `release` given, the written `release` equals `pluginRelease()`.
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/bin-lib/claim-targets/claim-targets.test.js tests/bin-lib/engine/claim.test.js tests/bin-lib/repair-claim/repair.test.js`
  Expected: FAIL (the three new assertions on `release`)
- [ ] **Step 3: Implement** the three writer changes above. In `engine/claim.js` add `engineVersion` to the existing `require('./files')` destructure — no new module require.
- [ ] **Step 4: Run to verify they pass**
  Run: `node --test tests/bin-lib/claim-targets/claim-targets.test.js tests/bin-lib/engine/claim.test.js tests/bin-lib/repair-claim/repair.test.js`
  Expected: PASS
- [ ] **Step 5: Commit** `git add` the three modules and three test files, then `git commit -m "Pass the running release on every claim write — claim-targets, engine, repair reclaim (#7010)"`

### Task 4: The MCP path and the contract document

**Role:** integration

**Files:**
- Modify: `plugin/skills/_shared/issue-claims.md` (the two `node -e` `claimPayload` snippets at lines 74-77 and 355-358, the marker example at line 377, and one new paragraph after the "Marker shapes" block)
- Test: `tests/claim-mcp-projection-conformance.test.js`

Waived hub/packages/core/src/stations.ts: read during planning (code search of thn-inc/dispatch 2026-12-12, logged in decisions.md) — it names `agent-claim` only in descriptive text and reads no blob key, so the merge does not wait.
Waived plugin/bin/lib/changelog.js: read only — Task 1 calls `compareVersions` after `isReleaseVersion` has checked both operands, so its throw is never reached from a reader.

**Interfaces:**
- Consumes: `claimPayload({ release })` (Task 1).

Gap settled here (noted for the PR body): the record names "the MCP path's `node -e` line", but `issue-claims.md` builds `claimPayload` with `node -e` twice — the payload (line 74) and the mirror comment body (line 355). Both get the guarded `release`, so the comment marker stays a legible copy of the blob, as the file's own "Marker shapes" sentence requires.

- [ ] **Step 1: Write the failing test** in `tests/claim-mcp-projection-conformance.test.js`: `AC11.1: every node -e claimPayload call in issue-claims.md passes release in the guarded form` — find every occurrence of `c.claimPayload({` in `ISSUE_CLAIMS`; assert there are exactly 2, and that each call's text (from the occurrence to the end of its fenced code block, the next "\n```" — never to the next `})`, which occurs inside the guarded literal itself) contains the literal `release:(()=>{try{return require('${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json').version}catch{return undefined}})()`. Also assert the marker example line starting `<!-- agent-claim: {` contains `"release":"..."`, and that the file states the rule — match `/without (a )?`release` counts as older/` and `/advisory and diagnostic only/`. Go-red control: run the same check function over `ISSUE_CLAIMS` with the guarded literal removed from the second call only, and `assert.throws`.
- [ ] **Step 2: Run to verify it fails**
  Run: `node --test tests/claim-mcp-projection-conformance.test.js`
  Expected: FAIL
- [ ] **Step 3: Edit `issue-claims.md`**
  - In both snippets, after `host:require('os').hostname(),` insert `release:(()=>{try{return require('${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json').version}catch{return undefined}})(),` (the snippets sit in double-quoted `node -e` strings, so the shell expands `${CLAUDE_PLUGIN_ROOT}` exactly as the existing `require` on line 74 does).
  - Marker example: `<!-- agent-claim: {"runId":"...","sessionId":"...","claimedAt":"<ISO>","ttlHours":72,"host":"...","release":"..."} -->`.
  - New paragraph after the marker block, one sentence each: the `release` key is the plugin release (`X.Y.Z`) of the code that wrote the claim, read from that plugin's own `.claude-plugin/plugin.json` and left out when unreadable or not `X.Y.Z`; a claim without `release` counts as older than any release; `release` is advisory and diagnostic only — it never decides a lock, a TTL, a takeover or a release of a claim (`claimRelease`/`isOlderRelease` in `bin/lib/issues/claims.js` read and compare it).
  - In the "Reading claim state" paragraph's identity list (line 459, `claim` carries the full identity (`runId`, `sessionId`, `claimedAt`, `ttlHours`, `host`)), add "and `release` when the writer recorded one" so the prose matches the blob.
  - Check `wc -c plugin/skills/_shared/issue-claims.md` stays under 52,500.
- [ ] **Step 4: Run to verify it passes**
  Run: `node --test tests/claim-mcp-projection-conformance.test.js tests/bin-lib/issues/claims.test.js`
  Expected: PASS
- [ ] **Step 5: Commit** `git add plugin/skills/_shared/issue-claims.md tests/claim-mcp-projection-conformance.test.js` then `git commit -m "Document the claim release key and pass it on the MCP path (#7010)"`
