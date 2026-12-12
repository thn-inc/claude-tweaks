# Door as One Function Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One pure function, `verdict(facts, release)` in a new `plugin/bin/lib/engine/door.js`, decides whether an item in the line is the engine's (route `small`), the session lane's (with a reason) or waits; `admit()` calls it, `failing-base` joins the refused reasons, the `engine-takes-wider` key is registered, and `engine status` gains a "not with the engine" block per repository plus `engine status --not-taken`.

**Architecture:** door.js holds the pure verdict, the closed reason list (`REASONS`) and its printed words (`REASON_WORDS`), and a reader (`gatherDoor`, with `readDoorFacts` as its facts-only face) that reads GitHub at the head of main in two stages: the claim, label, blocker and setting marks first, and the project card and convention documents only when no early mark decided. admit.js's helpers (`limits`, `foreignState`, `localState`, `readMain`, `keyFilesOf`, `blockers`, `CARD_PATH`, `POLICY_PATH`) move into door.js verbatim and admit re-exports the public ones; door.js loads its GitHub-reading modules lazily (one memoised `lib()`), so requiring it loads neither admit.js nor `node:child_process`. The failing-base marker is read through a new zero-dependency `plugin/bin/lib/engine/base-failed-marker.js` carrying #6999's contract. status.js lists each listed repository's `ready` + `auto:build` issues and counts the door's session-lane reasons.

**Tech Stack:** Node CommonJS (CI runs Node 20), `node --test`, the engine's injected GitHub client (`plugin/bin/lib/engine/claim.js`'s `createGithub` shape: `issue`, `fileAtMain`, `api`, `for`).

**Spec:** /Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-7012/.claude-tweaks/pipelines/2026-12-12T140838-spec-7012/work/7012-spec.md

Scope keywords: REFUSED_REASONS, USAGE_STATUS, engine-takes-wider, readDoorFacts, hasBaseFailedMarker, REASON_WORDS

## Global Constraints

### The spec's project-wide rules (verbatim)

- "`plugin/bin/lib/engine/**`, `plugin/bin/engine.js` and `plugin/skills/**` are on the project card's guarded list and in `merge-sensitive-paths`: the pull request stops at Merge for the maintainer whichever lane builds it."
- "No scored file changes here (`plugin/engine/process.json`, `plugin/engine/briefs/*`, `docs/workers/*`); if the plan finds a need to touch one, `tests/bin-lib/engine/scored-stamp.test.js` fails and only a score the maintainer starts can clear it. Keep limits where they are and read them."
- "The new `failing-base` refused reason is add-only. The only reader that validates events is the report (`report.js`, `readEvents`): an older report counts such a line as malformed, lists it under "malformed" and leaves it out of its counts; it aborts nothing. Admit's repeat check (`alreadyRefused`), the checkpoint and resume read events without validating them, so a run in flight on the previous release is not affected. Say so in the release note of the event contract in `docs/engine-files.md`."
- "The policy key must be read at the head of main by the door, while today's `engine-takes-small` reader in the queue reads the local checkout. Do not change the queue's reader in this part; "Queue calls the door" moves it."
- "Use the `policy-key-addition` project skill for the key's registration sites; a key added in one place only fails `tests/policy-schema-metadata.test.js`."
- "Shared files: other parts of this order also change `plugin/bin/lib/engine/door.js`, `plugin/bin/lib/engine/admit.js`, `plugin/bin/lib/engine/shapes.js`, `plugin/bin/lib/engine/status.js`, `plugin/bin/engine.js`, `docs/engine-files.md`, and most of them are built side by side with this one. Bring the branch up to date with main before the merge and keep both parts' additions. Where a test or a document pins a count or a whole listing (the number of event kinds, the lines of the example file, a status block, the report's expected output), take the value on main and add this part's own to it; a count written in this record is the count before any sibling part has merged."
- "The reading order (Technical Approach) is a contract: the first match decides, and siblings add their reasons at the places the marks table gives them, never by reordering."
- "**Closed rule.** The three verdicts and the two outside states are the complete set; every reason is one of the listed strings. A state the list leaves out (for example an issue whose labels cannot be read) is refused by the reader with a thrown `GithubError` naming the issue and the read, never given a verdict by implication."

### A conflict inside the spec, settled here

AC6's sixth clause says "a parent and an open blocker give `part-of-an-order`", but the Technical Approach's reading order puts blocked before part of an order and says so outright: "A blocked item that is also set aside or a part of an order waits: today the engine refuses it and the queue's `blocked` pass skips it, so neither lane takes it, which is what waits says." The storyboard's marks table agrees ("the two waits are read before any lane's verdict"). The plan follows the reading order: a parent with an open blocker waits (`blocked`), pinned in Task 4. Resolved at plan review (orchestrator's answer, 2026-12-12): AC6.6 is corrected in the record and the materialized spec to "a parent and an open blocker wait (`blocked`)".

### Plan amendments the closed rule asks to be recorded here

1. A project card or convention document at fault (missing, not a file, not parsing, not valid) is the repository's setup, not a read failure: `gatherDoor` throws `DoorSetupError` (new, exported by door.js, `name: 'DoorSetupError'`, `text` holding today's admit setup text), never a verdict. admit maps it to `waiting: 'setup'` with today's text; `engine status` prints it as the repository's "could not be read" line.
2. `readDoorFacts` / `gatherDoor` take `now` (`readClaim` needs it to tell a stale claim; passed in, never read from a clock) and two optional seams: `issue` (an issue the caller already read, so admit reads it once) and `policy` (admit's existing test seam: a handed object is read for the two keys instead of the file).
3. `facts` also carries `claimDetail` (the claim's one-line detail when `claim` is `'foreign'`, else `null`), so admit's `claimed` text stays byte-identical; `card`, `keyFiles` and `conventionChars` are `null` when an early mark decided and the card stage was not read.
4. (Plan review, second round) `body-too-long` needs no card, so it is an early mark: `early(facts, release)` ends with check 8 (body longer than `limits(release.process).issue`), after part-of-an-order, and `late()` keeps only screen-path and conventions-too-long. `gatherDoor` / `readDoorFacts` take one more optional seam, `process` (the caller's process data, the object `verdict`'s `release.process` holds); with it, an oversized body is decided before the card is read, so a repository with no card or a bad one still gives `body-too-long` as today. Without it, the reader skips check 8 when deciding whether to read the card, and `verdict` still gives `body-too-long`. admit and `engine status` both pass `process`.
5. (Plan review, second round, settled after an answered round) The repository's setup faults outside the door's card stage (the card's `tests.*` setup waits, and the policy and models read) keep their place before screen-path and conventions-too-long: admit holds a `screen-path` or `conventions-too-long` verdict until those checks have run, so an item with a screen path in a repository with a bad `tests.affected` still waits on `setup`, as today. AC10 stands as written.
6. (Plan review, second round) `readSetting` reads any failure of the policy file (a `GithubError` or a `NoCredentialError`, by `err.name`) as `UNREAD` and rethrows nothing else of GitHub's, as AC5 says ("a file that cannot be read for another reason ... gives the wider route off and `settingUnread: true`").

### Project-skill rules (quoted verbatim; why each applies)

- policy-key-addition (Task 2): "**The key count.** `tests/policy-schema.test.js` pins `POLICY_KEYS.length`. Bump it in the same commit, and rewrite the `Last bump: {old} -> {new}, #{record}` line directly above the assertion — the test fails when that line's new value differs from the pin. The assertion beneath it, `new Set(POLICY_KEYS.map((k) => k.key)).size`, pins the unique-key count and takes the same bump; #5996 found it only after the first red run."
- policy-key-addition: "Every key needs a table row there that starts `` | `{key}` | `` (`tests/policy-key-naming.test.js`)" — and: "Measure `wc -c` on `_shared/policy-schema.md` against `RAIL_BYTES` (`plugin/bin/lib/skill-audit/budgets.js`) before writing the row".
- policy-key-addition: "**A `policyOnly` key** is also named in the `policyOnly` bullet of `_shared/policy-schema-coverage.md`'s "Canonical read path carve-outs", which lists every key carrying the flag" and "**A `policyOnly` key** is also named in the step 3 Red flags list of `docs/journeys/resolve-a-policy-key.md`, which lists every `policyOnly` flat key with its record."
- policy-key-addition: "**A factory-refused key** is named in `FACTORY_REFUSED_KEYS` (`plugin/bin/lib/policy-factory.js`) and in the Refused keys bullet of `_shared/policy-schema-read-path.md`'s "Factory layer" section, with its reason."
- policy-key-addition: "Decide from the new key's own routes, never by copying a sibling in its family." and "Say the decision in the comment above the row, as both of those do."
- lib-module-split (Tasks 4 and 5, helpers moving out of admit.js): "When the old path also defines exports of its own, the object test cannot hold: pin each re-exported function's identity instead" and "pin the property the split is for: require the caller in a fresh `node -e` process, read `Object.keys(require.cache)`, and assert the leaf is in it and the heavy module is not, beside the re-export identity check".
- lib-module-split: "Check 3 follows edges only out of the files named on its command line. [...] Before trusting check 3, list the siblings that require the facade or any new module, lazily too."
- lib-module-split (Task 8): "The `plugin/bin/lib/{family}/` line there is the single module-family entry" and, for journeys: "Each kept its `record.js` entry, because the facade still exists. Each gained the sub-module(s) whose symbols its steps exercise".
- engine-label-reads (Task 5): "| `issue.labels.includes(LABELS.AUTO_BUILD)` in an engine file | Counts a label anyone with triage rights put on; grant-reads fails it |" and "Hand it the `events` already read through `pulls.issueEvents`, and `buildGrant` the same `events`, so one read serves the grant and the other label."
- engine-label-reads (tests): "A test of an ungranted or unreadable case must therefore write its own history for the label; adding the label alone yields a granted issue."
- engine-github-call-naming (Task 5 moves calls into door.js; Task 7 adds no new call): "**The name as a string literal at the call site.** `github.api(args, 'read a pull request')` [...] A name held in a variable is an offender." Every call door.js and status.js make is an existing `CALL_PERMISSIONS` row (`read an issue`, `read the state of an issue`, `read a pull request`, `read the claim`, `read the history of an issue`, `read a commenter's permission`, `list open issues`, `read a file on a branch`), moved with their literals.
- versioned-contract-release-fixture (Task 3): "| Closed value sets (`assertValueSetsKept`) | add a value | drop a value a release-1 file may hold |" and "A dropped required field, a new value or a new event kind passes the pins but can still break such a copy (#6807's `word` kind), so a change like that needs a release note." Never edit `tests/fixtures/engine/release-1/` or `VALUE_SETS_1`.
- blocker-surface-parity (Task 5 moves `blockers()`): "1. **One predicate decides.** Every surface calls `foreignBlockerBlocks` / `openBlockerRefs` rather than restating the rule: only an exact CLOSED releases; open and unreadable both hold (fail closed)." The move is verbatim; no blocker rule changes.
- regex-scan-linearity (Task 1, the marker regex over an issue body of unbounded length): "Feed the function a long run of characters its pattern accepts, without the terminator that ends a match, and time it."
- windows-checkout-test-parity (Tasks 1 and 5): "add a CRLF case beside the LF one. Build it from the same string with `.replace(/\n/g, '\r\n')`, so the two cases differ only in line endings".
- engine-output-path-scrubbing: "A line printed with no event still goes through `sayScrub`" — does not apply: the new status lines print repository names, issue numbers, the reason words, setup texts that name repository-relative paths, and GitHub read errors (claim.js scrubs tokens from them), never a path of this machine; they follow `claimedRows`'s existing `collapse(err.message, 200)` form.
- single-source-constant-guard: does not apply — no "only X may define Y" guard is written; the limits stay in `plugin/engine/process.json` and are read through `limits(proc)`.
- gh-api-module-pattern: does not apply — door.js and status.js spawn nothing; every GitHub read goes through the engine's injected client (engine-github-call-naming: "claim.js is exempt from its host rule").
- engine-crash-and-signal-tests: does not apply — admit and the door write nothing (no move, no checkpoint or event write); `admitPath`'s stop check after `admit()` is unchanged.
- bin-source-scan-conformance: does not apply — the new load tests read `require.cache` in a child process, never a `plugin/bin` source file as text.

## Review Focus

Five input classes no existing test covers, each with its test in the owning task:

1. **The claim read now comes first.** A transport failure of the claim read throws `GithubError` `claim of ...` even for a medium item; an unparsable blob is `claimed`; an own claim falls through. Test: Task 5 "AC6.10 AC2.2: ...", Task 6 "AC10.1: a foreign claim now comes before an oversized body".
2. **Marker line shapes.** CRLF, leading spaces, the marker inside a longer line, an unknown third field, an uppercase or short sha. Tests: Task 1 (all five), Task 4 and Task 5 "AC7.1 AC7.2".
3. **The setting file.** 404, a directory, a transport failure, text that is not a string, `On`, CRLF line ends, and the handed-policy seam reading no file. Tests: Task 5 "AC5.1 AC5.2 AC5.3: the setting read by case" and "a handed policy is read instead of the file".
4. **A card fault meets an early mark.** An item a label, claim or blocker decides reads no card, so a repository with no card still gives that reason; only an item past the early marks waits for setup. Tests: Task 5 "an item an early mark decides reads no card", Task 6 "a set-aside item in a repository with no card is refused set-aside".
5. **One repository's failed read in engine status.** Its block says "could not be read" and the exit code is 1 while the next repository's block still prints; a repository with no token gets no block and no read. Tests: Task 7 "AC12: a repository whose reads fail ..." and "AC12: a repository with no token gets no block".

---

### Task 1: The failing-base marker module (#6999's contract)

**Role:** transcription

**Files:**
- Create: plugin/bin/lib/engine/base-failed-marker.js
- Test: tests/bin-lib/engine/base-failed-marker.test.js

**Interfaces:**
- Consumes: nothing (Node built-ins only; the file requires nothing at all).
- Produces: `markerLine(repoName: string, sha: string, changed: 'main' | 'machine' | 'cannot-tell') -> string` (throws `TypeError` otherwise); `hasBaseFailedMarker(body: unknown) -> boolean`; `CHANGED` (frozen `['main', 'machine', 'cannot-tell']`).

- [ ] **Step 1: Write the failing test**

```js
'use strict';
// The engine's failing-base marker (#6999's contract, carried by #7012, whose door reads it).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const MOD = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine', 'base-failed-marker.js');
const { markerLine, hasBaseFailedMarker } = require(MOD);
const SHA = 'a0f99e6c1b2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f';
const MAIN = '<!-- engine-base-failed claude-tweaks a0f99e6 main -->';
const CANNOT = '<!-- engine-base-failed claude-tweaks a0f99e6 cannot-tell -->';

test('markerLine writes the main and the cannot-tell line exactly', () => {
  assert.strictEqual(markerLine('claude-tweaks', SHA, 'main'), MAIN);
  assert.strictEqual(markerLine('claude-tweaks', SHA, 'cannot-tell'), CANNOT);
});

test('hasBaseFailedMarker finds the line among others, with CRLF line ends and with leading spaces', () => {
  const lf = `Title\n\nSome text.\n${MAIN}\nmore\n`;
  assert.strictEqual(hasBaseFailedMarker(lf), true);
  assert.strictEqual(hasBaseFailedMarker(lf.replace(/\n/g, '\r\n')), true);
  assert.strictEqual(hasBaseFailedMarker(`x\n   ${MAIN}\n`), true);
  assert.strictEqual(hasBaseFailedMarker(`x\n${CANNOT}`), true);
});

test('round trip: each value with a sha of 7, 12 and 40 characters', () => {
  for (const changed of ['main', 'machine', 'cannot-tell']) {
    for (const n of [7, 12, 40]) assert.strictEqual(hasBaseFailedMarker(markerLine('claude-tweaks', SHA.slice(0, n), changed)), true, `${changed} ${n}`);
  }
});

test('markerLine throws for a 6-character, an uppercase or a non-hex sha, an unknown value and a bad repository name', () => {
  for (const sha of ['a0f99e', 'A0F99E6', 'a0f99e6z']) assert.throws(() => markerLine('claude-tweaks', sha, 'main'), TypeError, sha);
  assert.throws(() => markerLine('claude-tweaks', SHA, 'other'), TypeError);
  for (const repo of ['owner/name', 'has space', '']) assert.throws(() => markerLine(repo, SHA, 'main'), TypeError, repo);
});

test('hasBaseFailedMarker is false inside a longer line, for another value, for a missing or non-string body and for another marker', () => {
  for (const body of [`see ${MAIN} here`, '<!-- engine-base-failed claude-tweaks a0f99e6 other -->', undefined, null, 42, '<!-- engine-question claude-tweaks#5 q1 test -->']) {
    assert.strictEqual(hasBaseFailedMarker(body), false, String(body));
  }
});

test('requiring the module loads no other file', () => {
  const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(MOD)}); process.stdout.write(JSON.stringify(Object.keys(require.cache)))`], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), [MOD]);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/bin-lib/engine/base-failed-marker.test.js`
Expected: FAIL — `Cannot find module .../base-failed-marker.js`.

- [ ] **Step 3: Check that the sibling has not landed, then implement**

The spec's Gotcha: "ASSUMPTION — verify at build: `plugin/bin/lib/engine/base-failed-marker.js` [...] is created by the sibling part "Queue takes the failing-base issue" [...] If it has not merged when this part is built, create the module with exactly that contract and its test". Run `git fetch origin main`, then `git cat-file -e origin/main:plugin/bin/lib/engine/base-failed-marker.js` (at planning it printed `fatal: path ... does not exist in 'origin/main'`) and `gh pr list --repo thn-inc/claude-tweaks --state open --search base-failed-marker`. If the file is on main: merge main into the branch, keep main's module and test, drop this task's two files and skip to Step 5. If a sibling pull request is open but unmerged: build this task as written; the part merged second keeps one module (identical contract).

Create `plugin/bin/lib/engine/base-failed-marker.js`, `'use strict'`, no `require` at all. Header comment, in this order: the module is the single definition of the marker's text (Issue for a failing base writes it with `markerLine`, the door reads it with `hasBaseFailedMarker`); the trust boundary — "The marker moves a record only out of the `engine-small` exclusion. It is never evidence of who wrote the issue or that it may be built: the queue still takes only open records that carry the grant (`auto:build`, `plugin/skills/dispatch/SKILL.md`'s queue rule) and pass its other passes, so the grant, which the maintainer gives, stays the trust boundary."; the extension rule — "the set of `changed` values is closed (`main`, `machine`, `cannot-tell`), and a reader refuses a value it does not know, so a mistyped marker is not read. A new value is added to `hasBaseFailedMarker` in a release before any writer emits it (expand, then use)."; and what `cannot-tell` means (the engine's issue filed when no base has passed on its machine yet and it cannot tell main from the machine).

Body: `CHANGED` frozen; `REPO = /^[A-Za-z0-9_.-]+$/`; `SHA = /^[0-9a-f]{7,40}$/`; `LINE = /^<!-- engine-base-failed [A-Za-z0-9_.-]+ [0-9a-f]{7,40} (main|machine|cannot-tell) -->$/`. `markerLine` throws `TypeError` naming the bad argument when `changed` is not in `CHANGED`, `repoName` is not a string matching `REPO`, or `sha` is not a string matching `SHA` (uppercase refused, never folded); it returns ``<!-- engine-base-failed ${repoName} ${sha.slice(0, 7)} ${changed} -->``. `hasBaseFailedMarker(body)`: `typeof body === 'string' && body.split(/\r?\n/).some((line) => LINE.test(line.trim()))`. Export `{ markerLine, hasBaseFailedMarker, CHANGED }`.

- [ ] **Step 4: Run it to see it pass, and probe the scan's linearity**

Run: `node --test tests/bin-lib/engine/base-failed-marker.test.js` — Expected: PASS, 6 tests.
Probe (not committed): `node -e "const {hasBaseFailedMarker}=require('./plugin/bin/lib/engine/base-failed-marker'); for (const b of ['a'.repeat(200000), '<!-- engine-base-failed '+'a'.repeat(200000), ' '.repeat(200000)+'x', '\n'.repeat(200000), '<!-- engine-base-failed claude-tweaks '+'0'.repeat(200000)]) { const t=process.hrtime.bigint(); hasBaseFailedMarker(b); console.log(Number(process.hrtime.bigint()-t)/1e6); }"` — Expected: every time under 50 ms (the regex is anchored at both ends with no nested quantifier).

- [ ] **Step 5: Commit**

`git add plugin/bin/lib/engine/base-failed-marker.js tests/bin-lib/engine/base-failed-marker.test.js`
`git commit -m "Add the failing-base marker module — #6999's markerLine and hasBaseFailedMarker, for the door (#7012)"`

---

### Task 2: Register the policy key `engine-takes-wider`

**Role:** transcription

**Files:**
- Modify: plugin/bin/lib/policy-schema.js
- Modify: plugin/bin/lib/policy-factory.js
- Modify: plugin/skills/_shared/policy-schema-express-driver.md
- Modify: plugin/skills/_shared/policy-schema.md
- Modify: plugin/skills/_shared/policy-schema-coverage.md
- Modify: plugin/skills/_shared/policy-schema-read-path.md
- Modify: docs/journeys/resolve-a-policy-key.md
- Modify: tests/bin-lib/policy-factory.test.js
- Modify: tests/resolve-policy-factory.test.js
- Test: tests/policy-schema.test.js
- Test: tests/policy-schema-metadata.test.js
- Test: tests/policy-key-naming.test.js

**Interfaces:**
- Produces: a `POLICY_KEYS` row `{ key: 'engine-takes-wider', type: 'enum', values: ['off', 'on'], default: 'off', policyOnly: true, category: 'merge-safety', tier: 'advanced', summary }`; `FACTORY_REFUSED_KEYS` gains `'engine-takes-wider'`.
- Consumes: nothing new. Its reader is the door (Task 5), which reads `policy.yml` on GitHub through `parseFlatLines`, never through `resolve-policy.js`.

- [ ] **Step 1: Write the failing test**

In `tests/policy-schema.test.js`, take the count on main and add one (129 at planning): change the pin block to `// Last bump: 129 -> 130, #7012` with both assertions at `130`. Append:

```js
test('AC13.1: engine-takes-wider is an off|on enum, default off, policyOnly, refused from the factory layer, advanced merge-safety (#7012)', () => {
  const { FACTORY_REFUSED_KEYS } = require('../plugin/bin/lib/policy-factory');
  const K = 'engine-takes-wider';
  const row = POLICY_KEYS.find((k) => k.key === K);
  assert.ok(row, 'engine-takes-wider row exists');
  assert.deepStrictEqual([row.type, row.values, row.default, row.policyOnly, row.tier, row.category], ['enum', ['off', 'on'], 'off', true, 'advanced', 'merge-safety']);
  assert.ok(FACTORY_REFUSED_KEYS.includes(K), 'refused from the factory layer, like engine-takes-small');
  const read = (policyRaw, opts = {}) => resolvePolicyKeys([K], { policyRaw, ...opts })[K];
  assert.deepStrictEqual(read(''), { value: 'off', source: 'default' });
  assert.strictEqual(read('engine-takes-wider: on\n').value, 'on');
  const bad = read('engine-takes-wider: On\n');
  assert.deepStrictEqual([bad.value, bad.invalid], ['off', true]);
  assert.strictEqual(read('', { runConfigRaw: 'engine-takes-wider: on\n' }).value, 'off', 'a run config never sets it');
  assert.strictEqual(read('', { factoryRaw: 'engine-takes-wider: on\n' }).value, 'off', 'the factory layer never sets it');
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/policy-schema.test.js`
Expected: FAIL after Step 1 — `engine-takes-wider row exists` and the count pin (`129 !== 130`).

- [ ] **Step 3: Implement the registration sites**

1. `plugin/bin/lib/policy-schema.js`: directly after the `engine-takes-small` row, this comment and row:

```js
  // #7012: the door's setting line (plugin/bin/lib/engine/door.js). The door reads it, with engine-takes-small, from .claude-tweaks/policy.yml at the head of the default branch through parseFlatLines, and the wider route is on only when both read on. policyOnly because its only consumer reads policy.yml on GitHub with no run directory, so a --run overlay would report a value nothing reads, and because the value decides what autonomous machinery takes. Factory-refused (FACTORY_REFUSED_KEYS) because it is a fact of one repository: a user-wide on would widen what the engine takes in every project.
  { key: 'engine-takes-wider', type: 'enum', values: ['off', 'on'], default: 'off', policyOnly: true, summary: "Lets the door give the engine its wider route where engine-takes-small is on too; the door reads it from the default branch.", category: 'merge-safety', tier: 'advanced' },
```

2. `plugin/bin/lib/policy-factory.js`: append `'engine-takes-wider'` to `FACTORY_REFUSED_KEYS`, and name it (#7012) in the comment above it beside `engine-takes-small` (#6395).
3. `plugin/skills/_shared/policy-schema-express-driver.md`: this row directly after the `engine-takes-small` row:

```markdown
| `engine-takes-wider` | `policy.yml` | `bin/lib/engine/door.js` (the door, #7012) | `off` | Whether the door may give the engine its wider route: `off` or `on`. The door reads it with `engine-takes-small` from `.claude-tweaks/policy.yml` at the head of the default branch, never from a checkout, and the wider route is on only when both read `on`. Unset, malformed (e.g. `On`) or a policy file the door cannot read gives `off`. In this release `on` changes no verdict; the reasons behind it land in later releases. `policyOnly`: the only consumer reads `policy.yml` on GitHub with no run directory. Refused from the factory layer: whether the engine takes wider work is a fact of one repository |
```

4. `plugin/skills/_shared/policy-schema.md`: directly after the one-cell row for `engine-takes-small`:

```markdown
| `engine-takes-wider` |
```

5. `plugin/skills/_shared/policy-schema-coverage.md`: in the `policyOnly` bullet, after the `engine-takes-small` (#6395) entry, insert:

```markdown
, `engine-takes-wider` (#7012)
```

6. `plugin/skills/_shared/policy-schema-read-path.md`, Refused keys bullet: the key list becomes "... `express-driver-runner`, `engine-takes-small` and `engine-takes-wider` are not settable here", and after the sentence part ending "unbuilt by the session drain" insert:

```markdown
; `engine-takes-wider` (#7012) is a fact of one repository as well, read by the door from that repository's default branch
```

7. `docs/journeys/resolve-a-policy-key.md`, step 3 Red flags list: after the `engine-takes-small`, #6395 entry, insert:

```markdown
; `engine-takes-wider`, #7012
```

8. Tests pinning the refused list (take main's list and add this part's key): `tests/bin-lib/policy-factory.test.js` line 26 and `tests/resolve-policy-factory.test.js` line 66 gain `'engine-takes-wider'` at the end; the `lines` map below line 66 gains `'engine-takes-wider': 'engine-takes-wider: on\n',`; the `variable` string of "AC11: refused keys warn once each" (line 517) gains `engine-takes-wider: on\n` before `model-stance: economy\n`.

- [ ] **Step 4: Record the byte check**

Run: `wc -c plugin/skills/_shared/policy-schema-express-driver.md plugin/skills/_shared/policy-schema.md` and `node -e "console.log(require('./plugin/bin/lib/skill-audit/budgets.js').RAIL_BYTES)"`.
At planning: 9342 B and 51735 B against `RAIL_BYTES` 52500. Expected after the edit: the express-driver file grows by one row (about 700 B, about 10,050 B in all) and `policy-schema.md` by 27 B (about 51,762 B): both under 52,500. Write the two measured numbers into the commit message body. If `policy-schema.md` is over 52,500 B, stop and move a section per policy-key-addition site 4 in this same task.

- [ ] **Step 5: Run it to see it pass**

Run: `node --test tests/policy-schema.test.js tests/policy-schema-metadata.test.js tests/policy-key-naming.test.js tests/policy.test.js tests/bin-lib/policy-factory.test.js tests/resolve-policy-factory.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

`git add plugin/bin/lib/policy-schema.js plugin/bin/lib/policy-factory.js plugin/skills/_shared/policy-schema-express-driver.md plugin/skills/_shared/policy-schema.md plugin/skills/_shared/policy-schema-coverage.md plugin/skills/_shared/policy-schema-read-path.md docs/journeys/resolve-a-policy-key.md tests/policy-schema.test.js tests/bin-lib/policy-factory.test.js tests/resolve-policy-factory.test.js`
`git commit -m "Register engine-takes-wider — the door's setting line, policyOnly and factory-refused (#7012)"`

---

### Task 3: `failing-base` joins the refused reasons (public contract)

**Role:** transcription

**Files:**
- Modify: plugin/bin/lib/engine/shapes.js
- Modify: docs/engine-files.md
- Test: tests/bin-lib/engine/shapes.test.js
- Test: tests/bin-lib/engine/engine-files-doc.test.js
- Test: tests/bin-lib/engine/release-compat.test.js

**Interfaces:**
- Produces: `REFUSED_REASONS` ending `..., 'set-aside', 'failing-base'` (add-only).
- Consumes: nothing.

- [ ] **Step 1: Write the failing test**

In `tests/bin-lib/engine/shapes.test.js`, "the closed reason and by vocabularies are enforced": take the list on main and add this part's value at the end, so the expected array ends `'not-ready', 'not-granted', 'set-aside', 'failing-base',`. The loop below it already validates a `refused` event for every listed reason.

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 — the deep-equal on `REFUSED_REASONS` lacks `'failing-base'`.

- [ ] **Step 3: Implement**

`plugin/bin/lib/engine/shapes.js`: append `'failing-base'` to `REFUSED_REASONS` (last). `docs/engine-files.md`: append the backticked word failing-base, after a comma, to the end of the `Refused reasons:` line (it then ends with set-aside and failing-base, each in backticks); in "Versions and change", this bullet directly after the event-kinds bullet:

```markdown
- Refused reasons are add-only. `failing-base` (#7012) is the newest: the engine's own issue for a failing base, which the door leaves to the session lane whatever its size. The one reader that validates events is the report (`report.js`, `readEvents`): a report of an older release counts a `refused` line with this reason as malformed, lists it under "malformed" and leaves it out of its counts, and aborts nothing. Admit's repeat check (`alreadyRefused`), the checkpoint and resume read events without validating them, so a run in flight on the previous release is not affected. A validator copied into another repository rejects such a line until it re-copies.
```

Do not touch `tests/fixtures/engine/release-1/` or `release-compat.test.js`'s literals.

- [ ] **Step 4: Run it to see it pass**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/report.test.js`
Expected: PASS (release-compat stays green: a value set may gain a value).

- [ ] **Step 5: Commit**

`git add plugin/bin/lib/engine/shapes.js docs/engine-files.md tests/bin-lib/engine/shapes.test.js`
`git commit -m "Add failing-base to the refused reasons — add-only, with its release note (#7012)"`

---

### Task 4: door.js — the pure verdict

**Role:** judgment
**Review risk:** high

**Files:**
- Create: plugin/bin/lib/engine/door.js
- Modify: plugin/bin/lib/engine/admit.js
- Test: tests/bin-lib/engine/door.test.js

**Interfaces:**
- Consumes: `hasBaseFailedMarker(body)` (Task 1); `workerSteps(proc)` from `./shapes`; `matchesAny(path, globs)` from `./paths`; `LABELS`, `TIERS` from `../issues/record-vocabulary`; `oneLine` from `./files`. All four load nothing that spawns (measured: `shapes.js`, `paths.js`, `files.js`, `record-vocabulary.js` load no `child_process`).
- Produces: `verdict(facts, release) -> { verdict: 'engine', route: 'small' } | { verdict: 'session', reason, text } | { verdict: 'waits', reason: 'blocked', on: string[], text } | { verdict: null, outside: 'claimed' | 'not-in-line', text }`; `REASONS` (frozen, reading order: `['blocked', 'failing-base', 'not-small', 'set-aside', 'part-of-an-order', 'body-too-long', 'screen-path', 'conventions-too-long']`); `REASON_WORDS` (frozen, in print order for ties: `{ 'screen-path': 'a screen path', 'body-too-long': 'too long', 'conventions-too-long': 'too long', 'set-aside': 'set aside', 'not-small': 'not small', 'part-of-an-order': 'a part of an order', 'failing-base': 'a failing base', blocked: 'blocked' }`); `limits(proc) -> { issue, convention }` (moved verbatim from admit.js); `SMALL` (``size:${TIERS[0]}``).
- `facts` shape (the spec's, plus amendment 3): `{ repo, number, issue: { state, labels, body, parent, subIssues }, claim: 'none' | 'own' | 'foreign', claimDetail, granted, setAside, blockedBy: string[], card: { screens, conventions } | null, keyFiles: string[] | null, conventionChars: number | null, setting: { small, wider }, settingUnread }`.

- [ ] **Step 1: Write the failing test**

Create `tests/bin-lib/engine/door.test.js`:

```js
'use strict';
// The door (#7012): one verdict per item, from facts read on GitHub at the head of main and the caller's release.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const door = require(path.join(LIB, 'engine', 'door'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { verdict, REASONS, REASON_WORDS } = door;

const proc = shapes.loadProcess();
const MATERIAL = shapes.workerSteps(proc).get('build.implement').material;
const RELEASE = { process: proc };
const MARKER = '<!-- engine-base-failed claude-tweaks a0f99e6 main -->';
const base = (o = {}) => ({
  repo: 'acme/widgets', number: 7,
  issue: { state: 'OPEN', labels: ['ready', 'size:low', 'auto:build'], body: 'A body.\n', parent: null, subIssues: 0 },
  claim: 'none', claimDetail: null, granted: true, setAside: false, blockedBy: [],
  card: { screens: [], conventions: [] }, keyFiles: ['src/a.js'], conventionChars: 0,
  setting: { small: false, wider: false }, settingUnread: false, ...o,
});
const issue = (o, rest = {}) => base({ ...rest, issue: { ...base().issue, ...o } });
const MEDIUM = ['ready', 'size:medium', 'auto:build'];
const LONG = 'x'.repeat(MATERIAL.issue + 1);
const SCREEN = { card: { screens: ['src/**'], conventions: [] } };
const OVER = { conventionChars: MATERIAL.convention + 1 };
const said = (v) => (v.verdict === null ? ['outside', v.outside] : [v.verdict, v.reason || v.route]);

const FIXTURES = [
  ['AC1.1', issue({ labels: MEDIUM }), ['session', 'not-small']],
  ['AC1.2', base({ setAside: true }), ['session', 'set-aside']],
  ['AC1.3', issue({ parent: 3 }), ['session', 'part-of-an-order']],
  ['AC1.3', issue({ subIssues: 2 }), ['session', 'part-of-an-order']],
  ['AC1.4', base(SCREEN), ['session', 'screen-path']],
  ['AC1.5', issue({ body: LONG }), ['session', 'body-too-long']],
  ['AC1.6', base(OVER), ['session', 'conventions-too-long']],
  ['AC1.7', base({ blockedBy: ['#5'] }), ['waits', 'blocked']],
  ['AC1.8', base(), ['engine', 'small']],
];

test('AC1.1 AC1.2 AC1.3 AC1.4 AC1.5 AC1.6 AC1.7 AC1.8: with the setting line absent each fixture gets the lane admit gives today', () => {
  for (const [id, facts, want] of FIXTURES) assert.deepStrictEqual(said(verdict(facts, RELEASE)), want, id);
  assert.deepStrictEqual(verdict(base({ blockedBy: ['#5'] }), RELEASE).on, ['#5']);
  assert.strictEqual(verdict(issue({ body: 'x'.repeat(MATERIAL.issue) }), RELEASE).verdict, 'engine', 'exactly the limit is the engine\'s');
});

test('AC3.1: with engine-takes-wider and engine-takes-small on, every fixture keeps its verdict', () => {
  for (const [id, facts, want] of FIXTURES) assert.deepStrictEqual(said(verdict({ ...facts, setting: { small: true, wider: true } }, RELEASE)), want, id);
});

test('AC5.4 AC5.5: settingUnread is only reported: it changes no verdict', () => {
  for (const [id, facts, want] of FIXTURES) assert.deepStrictEqual(said(verdict({ ...facts, settingUnread: true }, RELEASE)), want, id);
});

test('AC5.6: setting.small off does not gate the small route: the engine still takes a small item', () => {
  assert.deepStrictEqual(verdict(base({ setting: { small: false, wider: false } }), RELEASE), { verdict: 'engine', route: 'small' });
});

test('AC2.1 AC2.2 AC2.3: closed, not ready and ungranted are not-in-line; a foreign claim is claimed; neither is one of the three verdicts', () => {
  for (const facts of [issue({ state: 'CLOSED' }), issue({ labels: ['size:low', 'auto:build'] }), base({ granted: false })]) {
    const v = verdict(facts, RELEASE);
    assert.deepStrictEqual([v.verdict, v.outside], [null, 'not-in-line']);
  }
  const c = verdict(base({ claim: 'foreign', claimDetail: 'claimed by run r-1' }), RELEASE);
  assert.deepStrictEqual(c, { verdict: null, outside: 'claimed', text: 'acme/widgets#7 is claimed: claimed by run r-1' });
});

test('AC6.1 AC6.2 AC6.3 AC6.4 AC6.5 AC6.6 AC6.7 AC6.8 AC6.9 AC6.10: of two reasons the earlier in the reading order decides; an own claim falls through', () => {
  const PAIRS = [
    ['AC6.1', issue({ body: LONG }, { claim: 'foreign', claimDetail: 'x' }), ['outside', 'claimed']],
    ['AC6.2', issue({ body: `A body.\n${MARKER}\n` }, { blockedBy: ['#5'] }), ['waits', 'blocked']],
    ['AC6.3', issue({ labels: MEDIUM, body: `A body.\n${MARKER}\n` }), ['session', 'failing-base']],
    ['AC6.4', issue({ labels: MEDIUM }, { setAside: true }), ['session', 'not-small']],
    ['AC6.5', issue({ parent: 3 }, { setAside: true }), ['session', 'set-aside']],
    ['AC6.6', issue({ parent: 3 }, { blockedBy: ['#5'] }), ['waits', 'blocked']],
    ['parent and oversized body', issue({ parent: 3, body: LONG }), ['session', 'part-of-an-order']],
    ['AC6.7', issue({ body: LONG }, { blockedBy: ['#5'] }), ['waits', 'blocked']],
    ['AC6.8', issue({ body: LONG }, SCREEN), ['session', 'body-too-long']],
    ['AC6.9', base({ ...SCREEN, ...OVER }), ['session', 'screen-path']],
    ['AC6.10', issue({ labels: MEDIUM }, { claim: 'own' }), ['session', 'not-small']],
  ];
  for (const [id, facts, want] of PAIRS) assert.deepStrictEqual(said(verdict(facts, RELEASE)), want, id);
});

test('AC7.1 AC7.2: a medium issue whose body ends with the marker is failing-base, with the setting line absent and present; inside a longer line it is not', () => {
  for (const setting of [{ small: false, wider: false }, { small: true, wider: true }]) {
    assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, body: `Base failed.\n\n${MARKER}` }, { setting }), RELEASE)), ['session', 'failing-base']);
    assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, body: `see ${MARKER} here` }, { setting }), RELEASE)), ['session', 'not-small']);
  }
});

test('AC8.1: verdict reads only its arguments: two calls on the same facts are deep-equal and the facts are not changed', () => {
  for (const [, facts] of FIXTURES) {
    const before = structuredClone(facts);
    assert.deepStrictEqual(verdict(facts, RELEASE), verdict(facts, RELEASE));
    assert.deepStrictEqual(facts, before);
  }
});

test('the texts are admit\'s today, and every reason given is in REASONS with words in REASON_WORDS', () => {
  const texts = [
    [issue({ labels: MEDIUM }), 'acme/widgets#7 is not labelled size:low'],
    [issue({ labels: ['size:low', 'auto:build'] }), 'acme/widgets#7 is not labelled ready'],
    [base({ granted: false }), 'acme/widgets#7 has no auto:build grant from an account with admin rights'],
    [base({ setAside: true }), 'acme/widgets#7 is set aside: put it back to have it taken'],
    [issue({ parent: 3 }), 'acme/widgets#7 is a part of order #3'],
    [issue({ subIssues: 2 }), 'acme/widgets#7 is the parent of 2 part(s)'],
    [base({ blockedBy: ['#5', 'other/repo#9'] }), 'acme/widgets#7 is blocked by #5, other/repo#9'],
    [issue({ body: LONG }), `acme/widgets#7 has a body of ${LONG.length} characters; the limit is ${MATERIAL.issue}`],
    [base(SCREEN), 'acme/widgets#7 names src/a.js, a screen path of the project card'],
    [base(OVER), `acme/widgets#7's conventions total ${MATERIAL.convention + 1} characters; the limit is ${MATERIAL.convention}`],
    [issue({ labels: MEDIUM, body: MARKER }), 'acme/widgets#7 carries the engine\'s failing-base marker: it is the session lane\'s whatever its size'],
  ];
  for (const [facts, text] of texts) assert.strictEqual(verdict(facts, RELEASE).text, text);
  for (const [, facts] of FIXTURES) {
    const v = verdict(facts, RELEASE);
    if (v.reason) { assert.ok(REASONS.includes(v.reason), v.reason); assert.strictEqual(typeof REASON_WORDS[v.reason], 'string', v.reason); }
  }
  assert.deepStrictEqual(Object.keys(REASON_WORDS).sort(), [...REASONS].sort(), 'every reason has its words, and nothing else does');
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/bin-lib/engine/door.test.js`
Expected: FAIL — `Cannot find module .../engine/door`.

- [ ] **Step 3: Implement `verdict`**

Create `plugin/bin/lib/engine/door.js` (`'use strict'`). Header comment: what the door is (#7012, the design's third rule "One door, one code"); its inputs (GitHub at the head of main, the caller's release) and nothing else; the reading order as a contract that siblings extend in place, never reorder; the closed rule and the three amendments above; that this file requires nothing that spawns, and the reader's modules load lazily (Task 5).

Top-level requires: only `./shapes` (`workerSteps`), `./paths` (`matchesAny`), `./files` (`oneLine`), `./base-failed-marker` (`hasBaseFailedMarker`) and `../issues/record-vocabulary` (`LABELS`, `TIERS`). Move `limits(proc)` from admit.js byte for byte (comment line included) and have admit.js import it: `const { limits } = require('./door');` in place of its own declaration.

`verdict(facts, release)` = `early(facts, release) || late(facts, release)`, both internal. `where = `${facts.repo}#${facts.number}``, `labels = facts.issue.labels`. `early(facts)` returns the first that matches, else `null`:
1. `facts.claim === 'foreign'` → `{ verdict: null, outside: 'claimed', text: `${where} is claimed: ${facts.claimDetail}` }` (`'own'` and `'none'` fall through).
2. `facts.issue.state !== 'OPEN'` → not-in-line, ``${where} is closed``; `!labels.includes(LABELS.READY)` → not-in-line, ``${where} is not labelled ${LABELS.READY}``; `!facts.granted` → not-in-line, ``${where} has no ${LABELS.AUTO_BUILD} grant from an account with admin rights``. (Never `labels.includes(LABELS.AUTO_BUILD)`: the grant-reads scan fails it.)
3. `facts.blockedBy.length` → `{ verdict: 'waits', reason: 'blocked', on: [...facts.blockedBy], text: `${where} is blocked by ${facts.blockedBy.map(oneLine).join(', ')}` }`.
4. `hasBaseFailedMarker(facts.issue.body)` → session `failing-base`, the text in the test.
5. `!labels.includes(SMALL)` → session `not-small`; 6. `facts.setAside` → session `set-aside`; 7. `parent !== null || subIssues > 0` → session `part-of-an-order` (texts in the test); 8. when `release` is not `null`, body longer than `limits(release.process).issue` → `body-too-long` (amendment 4: it needs no card). `verdict(facts, release)` = `early(facts, release) || late(facts, release)`.

`late(facts, release)`: throws `TypeError('the facts hold no card: the reader stopped at an early mark')` when `facts.card === null`; `max = limits(release.process)`; then 9. the first of `facts.keyFiles` (in order) with `matchesAny(file, facts.card.screens)` → `screen-path`; 10. `facts.conventionChars > max.convention` → `conventions-too-long`; else `{ verdict: 'engine', route: 'small' }`. Session results are `{ verdict: 'session', reason, text }`. Export `{ verdict, REASONS, REASON_WORDS, SMALL, limits }`.

- [ ] **Step 4: Run it to see it pass**

Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/grant-reads.test.js tests/bin-lib/engine/spawn-scan.test.js`
Expected: PASS (admit unchanged in behavior; grant-reads and spawn-scan see the new file clean).

- [ ] **Step 5: Commit**

`git add plugin/bin/lib/engine/door.js plugin/bin/lib/engine/admit.js tests/bin-lib/engine/door.test.js`
`git commit -m "Add the door's pure verdict — one reading order, three verdicts and two outside states (#7012)"`

---

### Task 5: door.js — the reader, and admit's helpers moved into it

**Role:** integration
**Review risk:** high

**Files:**
- Modify: plugin/bin/lib/engine/door.js
- Modify: plugin/bin/lib/engine/admit.js
- Create: tests/bin-lib/engine/door-world.js
- Modify: tests/bin-lib/engine/admit.test.js
- Test: tests/bin-lib/engine/door.test.js

**Interfaces:**
- Consumes (lazily, through one memoised `lib()` in door.js): `GithubError`, `readClaim({ github, slug, number, host, machine, now })` (`./claim`); `buildGrant`, `issueLabelState`, `unreadableError` (`./admin-labels`); `issueEvents(github, slug, n)` (`./pulls`); `parseDependencies`, `partitionByOpenBodyBlockers` (`../issues/record-dependencies`); `parseCrossRepoDependencies`, `parseCrossRepoRef`, `GRAPHQL_INT_MAX` (`../issues/cross-repo-refs`); `bodyForeignBlockers` (`../issues/cross-repo-states`); `extractKeyFiles` (`../issues/grouping`); `parseFlatLines` (`../policy-schema`). At top level, besides Task 4's: `parseProjectCard`, `validateProjectCard` (`./shapes`), `conventionsFor` (`./paths`), `findSection` (`../markdown-blocks`, loads nothing).
- Produces: `gatherDoor({ github, slug, number, permissions = new Map(), host, machine, now, issue, policy, process }) -> { facts, issue, grant, aside, card, cardSha7, conventions }` (`card` the parsed project card or `null`, `conventions` `[{ read, text }]`); `readDoorFacts(args) -> facts` (`gatherDoor(args).facts`); `DoorSetupError`; moved verbatim and exported: `keyFilesOf(issue)`, `blockers({ github, slug, issue })`, `readMain(github, slug, p)`, `CARD_PATH`, `POLICY_PATH`. admit.js re-exports `keyFilesOf`, `CARD_PATH`, `POLICY_PATH` (identities, not copies).

- [ ] **Step 1: Write the failing test**

First the shared fake: create `tests/bin-lib/engine/door-world.js` by moving from `tests/bin-lib/engine/admit.test.js`, byte for byte, lines 22-105 at planning (`NOW`, `SLUG`, `HOST`, `CARD`, `ACCOUNT`, `dirs` with its `test.after` clean-up, `goodIssue` and `world` with its comment) and line 115 (`liveClaim`), with the requires they use (`node:test`, `fs`, `os`, `path`, `readText`, `GithubError`, `LABELS`, `TIERS`, the `ENGINE` path) and its own `const SMALL = \`size:${TIERS[0]}\`;` for `goodIssue` (admit.test.js keeps its line 18) and `module.exports = { world, goodIssue, liveClaim, NOW, SLUG, HOST, CARD, ACCOUNT }`. In admit.test.js replace the moved lines with `const { world, goodIssue, liveClaim, NOW, SLUG, HOST, CARD, ACCOUNT } = require('./door-world');` and drop requires it no longer uses. Run `node --test tests/bin-lib/engine/admit.test.js`: PASS, same test count, before writing the tests below.

Append to `tests/bin-lib/engine/door.test.js`:

```js
const { spawnSync } = require('node:child_process');
const { world, goodIssue, liveClaim, NOW, SLUG, HOST, CARD } = require('./door-world');
const { GithubError } = require(path.join(LIB, 'engine', 'claim'));
const POLICY = '.claude-tweaks/policy.yml';
const read = (w, extra = {}) => door.readDoorFacts({ github: w.github, slug: SLUG, number: 7, host: HOST, now: () => NOW, ...extra });
const withIssue = (w, extra) => { w.issues.set(7, goodIssue(extra)); return w; };
const policyFile = (w, text) => { w.files.set(POLICY, { text, sha7: 'abcdef0' }); return w; };
const asideEvent = { id: 20, number: 7, event: 'labeled', label: { name: 'set-aside' }, actor: { login: 'build-admin', type: 'User' }, created_at: '2026-12-04T09:00:00Z' };

test('AC9.1 AC9.2: requiring door.js loads neither admit.js nor node:child_process, and none of the reader\'s GitHub modules', () => {
  const DOOR = path.join(LIB, 'engine', 'door.js');
  const code = [
    "const M = require('module'); let cp = false; const load = M._load;",
    "M._load = function (r) { if (r === 'child_process' || r === 'node:child_process') cp = true; return load.apply(this, arguments); };",
    `require(${JSON.stringify(DOOR)});`,
    "process.stdout.write(JSON.stringify({ cp, loaded: Object.keys(require.cache) }));",
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const { cp, loaded } = JSON.parse(r.stdout);
  assert.strictEqual(cp, false, 'node:child_process was loaded');
  const names = loaded.map((f) => path.relative(LIB, f).split(path.sep).join('/'));
  for (const heavy of ['engine/admit.js', 'engine/claim.js', 'engine/admin-labels.js', 'engine/pulls.js', 'policy-schema.js', 'issues/grouping.js', 'issues/record-dependencies.js']) {
    assert.ok(!names.includes(heavy), `${heavy} was loaded: ${names.join(', ')}`);
  }
  assert.ok(names.includes('engine/door.js') && names.includes('engine/base-failed-marker.js'), names.join(', '));
});

test('AC9.2: the reader\'s modules, once loaded, still never load admit.js', () => {
  const mods = ['engine/door.js', 'engine/claim.js', 'engine/admin-labels.js', 'engine/pulls.js', 'issues/record-dependencies.js', 'issues/cross-repo-refs.js', 'issues/cross-repo-states.js', 'issues/grouping.js', 'policy-schema.js'];
  const code = `for (const m of ${JSON.stringify(mods.map((m) => path.join(LIB, m)))}) require(m); process.stdout.write(JSON.stringify(Object.keys(require.cache)));`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!JSON.parse(r.stdout).some((f) => f.endsWith(path.join('engine', 'admit.js'))), 'no require cycle back to admit.js');
});

test('admit re-exports door\'s keyFilesOf, CARD_PATH and POLICY_PATH: one definition each', () => {
  const admit = require(path.join(LIB, 'engine', 'admit'));
  assert.strictEqual(admit.keyFilesOf, door.keyFilesOf);
  assert.strictEqual(admit.CARD_PATH, door.CARD_PATH);
  assert.strictEqual(admit.POLICY_PATH, door.POLICY_PATH);
});

test('AC8.1: two reads of one GitHub state with the same release give deep-equal facts and verdicts', () => {
  const w = withIssue(world(), { body: 'Blocked by #5\n\n### Key Files\n\n- `src/a.js`\n' });
  w.issues.set(5, goodIssue({ number: 5, state: 'CLOSED' }));
  const a = read(w);
  const b = read(w);
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(verdict(a, RELEASE), verdict(b, RELEASE));
  assert.deepStrictEqual(verdict(a, RELEASE), { verdict: 'engine', route: 'small' });
});

test('AC4.1: engine-takes-wider on with engine-takes-small absent or off reads the wider route off; both on read it on', () => {
  for (const text of ['engine-takes-wider: on\n', 'engine-takes-wider: on\nengine-takes-small: off\n']) {
    assert.deepStrictEqual(read(policyFile(world(), text)).setting, { small: false, wider: false }, text);
  }
  assert.deepStrictEqual(read(policyFile(world(), 'engine-takes-small: on\nengine-takes-wider: on\n')).setting, { small: true, wider: true });
});

test('AC5.1 AC5.2 AC5.3: the setting read by case', () => {
  const absent = read(world());
  assert.deepStrictEqual([absent.setting, absent.settingUnread], [{ small: false, wider: false }, false], 'no policy file (a 404)');
  for (const [what, file] of [['a directory', { dir: true }], ['a failed read', { down: true }], ['text that is not a string', { text: null, sha7: 'abcdef0' }]]) {
    const w = world();
    w.files.set(POLICY, file);
    const f = read(w);
    assert.deepStrictEqual([f.setting.wider, f.settingUnread], [false, true], what);
  }
  assert.deepStrictEqual(read(policyFile(world(), 'engine-takes-small: On\nengine-takes-wider: on\n')).setting, { small: false, wider: false }, 'On reads as off');
  const crlf = 'engine-takes-small: on\nengine-takes-wider: on\n'.replace(/\n/g, '\r\n');
  assert.deepStrictEqual(read(policyFile(world(), crlf)).setting, { small: true, wider: true }, 'CRLF line ends');
});

test('a handed policy is read instead of the file, and the file is not read', () => {
  const w = policyFile(world(), 'engine-takes-small: off\n');
  const f = read(w, { policy: { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' } });
  assert.deepStrictEqual([f.setting, f.settingUnread], [{ small: true, wider: true }, false]);
  assert.ok(!w.reads.includes(`file ${POLICY}`), w.reads.join(', '));
});

test('AC7.1 AC7.2: read from GitHub, a medium issue ending in the marker is failing-base with and without the setting line; the marker inside a longer line is not', () => {
  const MEDIUM_BODY = (b) => ({ labels: ['ready', 'size:medium', 'auto:build'], body: b });
  for (const text of [null, 'engine-takes-small: on\nengine-takes-wider: on\n']) {
    const w = withIssue(world(), MEDIUM_BODY(`A failing base.\n\n${MARKER}`));
    if (text) policyFile(w, text);
    assert.deepStrictEqual(said(verdict(read(w), RELEASE)), ['session', 'failing-base'], String(text));
    const inLine = withIssue(world(), MEDIUM_BODY(`see ${MARKER} here`));
    if (text) policyFile(inLine, text);
    assert.deepStrictEqual(said(verdict(read(inLine), RELEASE)), ['session', 'not-small'], String(text));
  }
});

test('AC6.10 AC2.2: an own claim falls through; a live foreign claim and a blob that does not parse are claimed; a failed claim read throws', () => {
  let w = world();
  w.claims.set(7, liveClaim('2026-11-29T090000-engine-7', HOST));
  assert.deepStrictEqual([read(w).claim, verdict(read(w), RELEASE).verdict], ['own', 'engine']);
  w = world();
  w.claims.set(7, liveClaim());
  const f = read(w);
  assert.deepStrictEqual([f.claim, f.claimDetail], ['foreign', 'claimed by run 2026-11-30T090000-fix-engine-12']);
  w = world();
  w.claims.set(7, '{ cut');
  assert.strictEqual(read(w).claim, 'foreign', 'nobody may break a claim that cannot be read');
  w = withIssue(world(), { labels: ['ready', 'size:medium', 'auto:build'] });
  w.claims.set(7, 'down');
  assert.throws(() => read(w), (e) => e instanceof GithubError && /claim of acme\/widgets#7/.test(e.message));
});

test('AC2.1: an auto:build put on only by an account without admin rights is not counted: not-in-line', () => {
  const w = world({ events: [{ id: 10, number: 7, event: 'labeled', label: { name: 'auto:build' }, actor: { login: 'drive-by', type: 'User' }, created_at: '2026-12-02T09:00:00Z' }], permissions: { 'drive-by': 'read' } });
  const f = read(w);
  assert.strictEqual(f.granted, false);
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['outside', 'not-in-line']);
});

test('an item an early mark decides reads no card, so a repository with no card still gives its reason', () => {
  const w = world({ events: [asideEvent] });
  w.files.delete('.claude-tweaks/project-card.yml');
  const f = read(w);
  assert.deepStrictEqual([f.card, f.keyFiles, f.conventionChars], [null, null, null]);
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['session', 'set-aside']);
  assert.ok(!w.reads.includes('file .claude-tweaks/project-card.yml'), w.reads.join(', '));
});

test('a card fault for an item past the early marks throws DoorSetupError with admit\'s setup text; a failed read still throws GithubError', () => {
  const missing = world();
  missing.files.delete('.claude-tweaks/project-card.yml');
  assert.throws(() => read(missing), (e) => e instanceof door.DoorSetupError && e.text === 'there is no project card at .claude-tweaks/project-card.yml on the default branch');
  const bad = world();
  bad.files.set('.claude-tweaks/project-card.yml', { text: CARD.replace('engine: on', 'engine: maybe'), sha7: '3fa9c02' });
  assert.throws(() => read(bad), (e) => e instanceof door.DoorSetupError && /^the project card is not valid \(/.test(e.text));
  const doc = withIssue(world(), { body: '### Key Files\n\n- `plugin/skills/x/SKILL.md`\n' });
  assert.throws(() => read(doc), (e) => e instanceof door.DoorSetupError && e.text === 'the convention document docs/workers/skill-text.md is not on the default branch');
  doc.files.set('docs/workers/skill-text.md', { down: true });
  assert.throws(() => read(doc), (e) => e instanceof GithubError && e.failure === 'network-failure');
});

test('the card stage reads the card\'s screens and conventions, the key files and the conventions\' length', () => {
  const w = withIssue(world(), { body: '### Key Files\n\n- `plugin/skills/x/SKILL.md`\n' });
  w.files.set('docs/workers/skill-text.md', { text: 'a'.repeat(40), sha7: '1111111' });
  const f = read(w);
  assert.deepStrictEqual([f.keyFiles, f.conventionChars, f.card.screens], [['plugin/skills/x/SKILL.md'], 40, []]);
  assert.deepStrictEqual(f.card.conventions.map((c) => c.read), ['docs/workers/skill-text.md', 'docs/workers/hooks.md']);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/bin-lib/engine/door.test.js`
Expected: FAIL — `door.readDoorFacts is not a function` (and the load and re-export tests fail).

- [ ] **Step 3: Move admit's helpers and write the reader**

1. Move from admit.js into door.js, as top-level declarations: `CARD_PATH`, `POLICY_PATH`, `NATIVE_UNREADABLE`, `STATE_QUERY` and `foreignState` (with its comment), `localState`, `readMain`, `LIST_ITEM`, `SPAN`, `BOLD_FILE`, `BOLD_LABEL`, `barePath`, `keyFilesOf`, `blockers` (each with its comment). Each moved function gains exactly one first line that destructures what it used from module scope, e.g. `  const { GithubError, parseCrossRepoRef, GRAPHQL_INT_MAX } = lib();`, and is otherwise byte-identical. `lib()` returns one memoised flat object: `let loaded = null; function lib() { if (loaded === null) { const claim = require('./claim'); ... loaded = { GithubError: claim.GithubError, readClaim: claim.readClaim, ... }; } return loaded; }` with every name listed under Consumes.
2. admit.js: delete those declarations; `const { limits, CARD_PATH, POLICY_PATH, readMain, keyFilesOf, blockers } = require('./door');`; drop requires it no longer uses (`record-dependencies`, `cross-repo-refs`, `cross-repo-states`, `grouping`, `markdown-blocks`); keep `keyFilesOf`, `CARD_PATH`, `POLICY_PATH` in `module.exports`. admit's flow is unchanged in this task.
3. `class DoorSetupError extends Error { constructor(text) { super(text); this.name = 'DoorSetupError'; this.text = text; } }`
4. `readSetting(github, slug)` (internal): `readMain(github, slug, POLICY_PATH)` in a try; a `GithubError` or a `NoCredentialError` (by `err.name`) gives `UNREAD` (amendment 6), anything else is rethrown; `{ bad }` gives `UNREAD`; `file === null` gives `settingOf({}, false)`; `typeof file.text !== 'string'` gives `UNREAD`; else `settingOf(lib().parseFlatLines(file.text), false)`. `settingOf(flat, unread)`: `small = flat['engine-takes-small'] === 'on'`, `wider = small && flat['engine-takes-wider'] === 'on'`, returns `{ setting: { small, wider }, settingUnread: unread }`. `UNREAD = { setting: { small: false, wider: false }, settingUnread: true }` (return a fresh copy each time). A handed `policy` object goes through `settingOf(policy, false)`.
5. `gatherDoor` — the two-stage read (the non-obvious part):

```js
function gatherDoor({ github, slug, number, permissions = new Map(), host, machine, now, issue: given, policy, process: proc }) {
  const { GithubError, readClaim, issueEvents, buildGrant, issueLabelState, unreadableError } = lib();
  const where = `${slug}#${number}`;
  const issue = given || github.issue(slug, number); // a GithubError (a 404 included) propagates
  const seen = readClaim({ github, slug, number, host, machine, now });
  if (seen.state === 'unreadable' && seen.transport) throw new GithubError(`claim of ${where}`, oneLine(seen.detail));
  let claim = 'none';
  if (seen.state === 'own') claim = 'own';
  else if (seen.state === 'foreign' || seen.state === 'unreadable') claim = 'foreign'; // a blob that does not parse is nobody's to break
  const events = issueEvents(github, slug, number); // one read serves the grant and the set-aside label
  const grant = buildGrant({ github, slug, number, permissions, events }); // GithubError when a labeler's permission cannot be read
  const aside = issueLabelState({ github, slug, number, label: LABELS.SET_ASIDE, permissions, events });
  if (aside.unreadable !== null) throw unreadableError(slug, number, aside.unreadable, `${LABELS.SET_ASIDE} label`);
  const facts = {
    repo: slug, number,
    issue: { state: issue.state, labels: [...issue.labels], body: issue.body, parent: issue.parent, subIssues: issue.subIssues },
    claim, claimDetail: claim === 'foreign' ? oneLine(seen.detail) : null,
    granted: grant.on, setAside: aside.on, blockedBy: blockers({ github, slug, issue }),
    card: null, keyFiles: null, conventionChars: null,
    ...(policy === undefined ? readSetting(github, slug) : settingOf(policy, false)),
  };
  const out = { facts, issue, grant, aside, card: null, cardSha7: null, conventions: [] };
  if (early(facts, proc === undefined ? null : { process: proc }) !== null) return out; // decided before the card: nothing of the repository is read for it (amendment 4)
  // the card stage: admit's reads and setup texts, unchanged; a fault is the repository's (DoorSetupError)
  ...
  return out;
}
```

The card stage, in admit's current order and with its current texts: `readMain(github, slug, CARD_PATH)` (`bad` → `new DoorSetupError(`the project card ${read.bad}`)`; `null` → `there is no project card at ${CARD_PATH} on the default branch`); `parseProjectCard` (throw → `the project card does not parse (${oneLine(err.message)})`); `validateProjectCard` (→ `the project card is not valid (${verdict.errors.map(oneLine).join('; ')})`); `keyFiles = keyFilesOf(issue)`; for each `conventionsFor(keyFiles, card.conventions)` entry read the document (`bad` → `the convention document ${got.bad}`; `null` → `the convention document ${oneLine(c.read)} is not on the default branch`), push `{ read, text }` and sum the lengths. Then set `facts.card = { screens: [...card.screens], conventions: card.conventions.map((c) => ({ paths: c.paths, read: c.read })) }`, `facts.keyFiles`, `facts.conventionChars`, and `out.card = card`, `out.cardSha7 = found.sha7`, `out.conventions`.
6. `readDoorFacts = (args) => gatherDoor(args).facts`. Export adds `{ gatherDoor, readDoorFacts, DoorSetupError, keyFilesOf, blockers, readMain, CARD_PATH, POLICY_PATH }`.

- [ ] **Step 4: Prove the move was pure**

Save to a scratch file outside the repository (your scratchpad) and run `node <scratch>/moved.js HEAD~1` from the worktree. `HEAD~1` is the commit before Task 4's (Task 3's, unless a merge from main came between: then name the last commit whose admit.js still declared `limits`), the last admit.js that held every moved declaration:

```js
// moved.js <base-rev>: each moved declaration is the base text, once door.js's one-line lib() destructure is dropped
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const base = execFileSync('git', ['show', `${process.argv[2]}:plugin/bin/lib/engine/admit.js`], { encoding: 'utf8' }).split('\n');
const door = fs.readFileSync('plugin/bin/lib/engine/door.js', 'utf8').split('\n').filter((l) => !/^  const \{[^}]*\} = lib\(\);$/.test(l));
const block = (lines, head) => { const i = lines.findIndex((l) => l.startsWith(head)); return i < 0 ? null : lines.slice(i, lines.indexOf('}', i) + 1).join('\n'); };
const fns = ['function limits(', 'function foreignState(', 'function localState(', 'function readMain(', 'function keyFilesOf(', 'function blockers('];
const consts = ['const CARD_PATH', 'const POLICY_PATH', 'const NATIVE_UNREADABLE', 'const STATE_QUERY', 'const LIST_ITEM', 'const SPAN', 'const BOLD_FILE', 'const BOLD_LABEL', 'const barePath'];
const bad = [...fns.filter((h) => block(base, h) === null || block(base, h) !== block(door, h)), ...consts.filter((h) => base.find((l) => l.startsWith(h)) !== door.find((l) => l.startsWith(h)))];
console.log(bad.length ? `changed: ${bad.join(', ')}` : `moved verbatim: ${fns.length + consts.length} of ${fns.length + consts.length}`);
process.exitCode = bad.length ? 1 : 0;
```

Expected: `moved verbatim: 15 of 15`, exit 0. (Check 3 of the pure-move proof — no cycle — is the "AC9.2: the reader's modules ... never load admit.js" test. Siblings that require door.js after this part: admit.js now; status.js in Task 7; neither is required by door.js or its lazy modules.)

- [ ] **Step 5: Run it to see it pass**

Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/grant-reads.test.js tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/spawn-scan.test.js tests/engine-identity-proof.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

`git add plugin/bin/lib/engine/door.js plugin/bin/lib/engine/admit.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/door-world.js tests/bin-lib/engine/admit.test.js`
`git commit -m "Add the door's reader — admit's label, claim, blocker, card and convention reads move into door.js, loaded lazily (#7012)"`

---

### Task 6: admit calls the door

**Role:** integration
**Review risk:** high

**Files:**
- Modify: plugin/bin/lib/engine/admit.js
- Test: tests/bin-lib/engine/admit.test.js

**Interfaces:**
- Consumes: `gatherDoor`, `verdict`, `DoorSetupError` (Tasks 4 and 5); `noticeNotCounted` (`./admin-labels`).
- Produces: `admit(...)` with the same five result shapes and the same arguments; an admitted `plan` gains `wider: boolean` (last key, from `facts.setting.wider`); a refusal's `refused` may now be `'failing-base'`.

The two callers of `admit()` — the claim "admitPath is the one caller of admit for a turn, checkItem the other" — at planning:

```
$ git grep -nF "admit({" -- plugin tools
plugin/bin/lib/engine/admit.js:225:function admit({ github, slug, number, host, machine, dir, process: proc, account, now, policy, named = false, checkAllowance = true, say = null, permissions = new Map(), noticed }) {
plugin/bin/lib/engine/check.js:206:  const r = admit({ github, slug, number, host: machine, machine: machineId, dir, process: proc, account, now, named: true, checkAllowance });
plugin/bin/lib/engine/run-item.js:196:  const a = admitMod.admit({ github: s.github, slug: s.slug, number: s.number, host: s.machine, machine: s.machineId, dir: s.dir, process: s.proc, account: s.who, now: ctx.now, policy: ctx.policy, named: ctx.mode === 'named', checkAllowance: !s.deps.picker, say: s.sayLine, permissions: s.permissions });
```

Neither changes: `admitPath`'s `endUnheld` list (`not-granted`, `not-small`, `not-ready`) keeps its meaning, and `checkItem` prints any other reason as `refused · {reason}: {text}`.

Tests that assert admit's plan or refusals whole, found with `git grep -n "Object.keys(r.plan)\|readAdmit\|apiCalls.filter" -- tests/bin-lib/engine` (the owning edits, all in `tests/bin-lib/engine/admit.test.js`):
- "a fully admissible item is admitted with its plan" (line 121 at planning): the key list gains `'wider'` at the end.
- "a label that refuses leaves no read beyond the issue, and a repeat of a refusal writes no second event" (line 168): the door reads the claim, the issue's events and a permission for every item, so `assert.deepStrictEqual(w.apiCalls, [])` becomes `assert.deepStrictEqual(w.apiCalls.filter((a) => /--method|labels|comments/.test(a.join(' '))), [])` and the title `a label that refuses reads no file and writes nothing, and a repeat of a refusal writes no second event`; its `w.reads` assertion stays (no file is read before an early mark).
- "AC7.2: a set-aside refuses before the claim, the card or any file is read" (line 717): the claim now comes first (the spec's reading order), so the filter becomes `/--method/` with the message `'no write'`, and the title `AC7.2: a set-aside refuses before the card or any file is read, and writes nothing (the claim is read first, as the door's order says)`; its `w.reads` assertion stays.
- "AC7.4: a set-aside labeler whose permission cannot be read throws GithubError..." : its `/--method|claims\//` filter becomes `/--method/` (the claim is read before the set-aside label).
- "plan round-trips through writeAdmit and readAdmit" and "the planned event built from the plan validates" pass unchanged (`admit.json` is read whole, never validated; `plannedFields` does not copy `wider`). `tests/bin-lib/engine/run-item.test.js` line 144 reads only `admit.issue.title`.

- [ ] **Step 1: Write the failing test**

Make the four edits above, then append to `tests/bin-lib/engine/admit.test.js`:

```js
const MARKER = '<!-- engine-base-failed claude-tweaks a0f99e6 main -->';

test('AC10.1: a failing-base issue is refused failing-base with one refused event that validates', () => {
  const w = withIssue(world(), { labels: ['ready', 'size:medium', 'auto:build'], body: `The base fails on main.\n\n${MARKER}` });
  const r = run(w);
  assert.deepStrictEqual(refusedOf(r), [false, 'failing-base']);
  assert.strictEqual(r.text, 'acme/widgets#7 carries the engine\'s failing-base marker: it is the session lane\'s whatever its size');
  const ev = eventLines(w);
  assert.strictEqual(ev.length, 1);
  assert.deepStrictEqual([ev[0].kind, ev[0].reason], ['refused', 'failing-base']);
  assert.deepStrictEqual(shapes.validateEvent(ev[0]), { ok: true, errors: [] });
});

test('AC10.1: the door\'s order: a foreign claim now comes before an oversized body, a blocker before the size, the line before the size', () => {
  const w = withIssue(world(), { body: 'x'.repeat(MATERIAL.issue + 1) });
  w.claims.set(7, liveClaim());
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'claimed']);
  const blocked = withIssue(world(), { labels: ['ready', 'size:medium', 'auto:build'], body: 'Blocked by #5\n' });
  blocked.issues.set(5, goodIssue({ number: 5 }));
  assert.deepStrictEqual(refusedOf(run(blocked)), [false, 'blocked']);
  assert.deepStrictEqual(refusedOf(run(withIssue(world(), { labels: ['size:medium', 'auto:build'] }))), [false, 'not-ready']);
});

test('the plan carries wider from the setting line read at the head of main', () => {
  assert.strictEqual(run(world()).plan.wider, false);
  assert.strictEqual(run(world(), { policy: { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' } }).plan.wider, true);
  assert.strictEqual(run(world(), { policy: { 'engine-takes-wider': 'on' } }).plan.wider, false);
  const w = world();
  w.files.set(POLICY_PATH, { text: 'engine-takes-small: on\nengine-takes-wider: on\n', sha7: 'abcdef0' });
  assert.strictEqual(run(w, { policy: undefined }).plan.wider, true);
});

test('an oversized body in a repository with no card is refused body-too-long: the length needs no card', () => {
  const w = withIssue(world(), { body: 'x'.repeat(MATERIAL.issue + 1) });
  w.files.delete('.claude-tweaks/project-card.yml');
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'body-too-long']);
});

test('a screen-path item in a repository whose tests.affected is unusable waits on setup, as today (AC10)', () => {
  // Build the world so the key files match the card's screens and the card's tests.affected is one of the values admit's AFFECTED setup wait refuses today; assert [run(w).ok, run(w).waiting] deep-equals [false, 'setup'].
});

test('a set-aside item in a repository with no card is refused set-aside: a card fault waits only for an item past the early marks', () => {
  const w = world({ events: [asideEvent(20, 'labeled', 'build-admin', '2026-12-04T09:00:00Z')] });
  w.files.delete('.claude-tweaks/project-card.yml');
  assert.deepStrictEqual(refusedOf(run(w)), [false, 'set-aside']);
  const good = world();
  good.files.delete('.claude-tweaks/project-card.yml');
  assert.deepStrictEqual([run(good).ok, run(good).waiting], [false, 'setup']);
});
```

(`asideEvent` is the helper already defined above the AC7 tests; place these tests after it.)

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/bin-lib/engine/admit.test.js`
Expected: FAIL after Step 1 — `failing-base` is `not-small` today, the claim comes after the body, `plan.wider` is `undefined` and the key list lacks `'wider'`.

- [ ] **Step 3: Implement**

In `admit()` keep the issue read, `gone` (404, closed) and the Engine settings check as they are; replace everything from the `not-small` check through the `validateProjectCard` setup wait (the label, grant, set-aside, order, blocker, length, claim and card reads) with items 1-3, keep the code from the three `tests.*` setup waits through the policy and models read (item 4), and delete the screen and convention code that follows it:
1. `let door; try { door = gatherDoor({ github, slug, number, permissions, host, machine, now, issue, policy, process: proc }); } catch (err) { if (err instanceof DoorSetupError) return setup(err.text); throw err; }` (`setup` moves up, unchanged: `(text) => wait('setup', `${slug}: ${text}`)`).
2. `if (say) { noticeNotCounted(say, number, LABELS.AUTO_BUILD, door.grant, noticed); noticeNotCounted(say, number, LABELS.SET_ASIDE, door.aside, noticed); }`
3. `const v = verdict(door.facts, { process: proc });` `claimed` → `refusal(ctx, 'claimed', v.text)`; `not-in-line` → `refusal(ctx, door.facts.issue.labels.includes(LABELS.READY) ? 'not-granted' : 'not-ready', v.text)` (a closed issue never gets here); `waits` and `session` → `refusal(ctx, v.reason, v.text)`, except a `session` verdict with reason `screen-path` or `conventions-too-long`: hold it (`const late = v`) and refuse it after item 4's `tests.*` setup waits and policy and models read, at the place screen-path and conventions-too-long hold in today's admit (amendment 5), so a repository setup fault there still waits on `setup` first.
4. The engine's own checks follow, unchanged in order and text, reading `card = door.card`: the three `AFFECTED` setup waits, the policy and models read, then the held `late` refusal from item 3 when there is one, then `siblings`, queued, questions, allowance (keep today's relative place of screen-path and conventions-too-long against `siblings`). The plan takes `card: door.cardSha7`, `projectCard: door.card`, `keyFiles: door.facts.keyFiles`, `conventions: door.conventions`, and ends `mode: ..., wider: door.facts.setting.wider`.
5. Delete what moved: the label, set-aside, order, blocker, length, claim, card, screen and convention code and the `limits` import; drop now-unused requires (`readClaim`, `buildGrant`, `issueLabelState`, `unreadableError`, `pulls`, `parseProjectCard`, `validateProjectCard`, `conventionsFor`, `matchesAny`, `TIERS`, `SMALL` if unused). Rewrite the header's "Order" bullet to: gone, engine-settings, the door's verdict (its reading order lives in door.js), the card's `tests.*` setup waits, then queued, questions, allowance; point the "Blockers" and "Limits" bullets at door.js.

- [ ] **Step 4: Run the suites and record the risk proofs**

Run: `node --test tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/grant-reads.test.js` — Expected: PASS.
Run: `npm test > "<scratch>/npm-test-task6.txt" 2>&1; tail -40 "<scratch>/npm-test-task6.txt"` — Expected: PASS on the impact-selected files (they include `check.test.js`, `run-item.test.js`, `loop.test.js` and `tools/engine-replay-score`'s users of `admit.keyFilesOf`). A count that varies run to run is load: re-run the failing file alone before concluding.

Proof(auth): the grant and set-aside are still read only as an admin's last change, through admin-labels.js's buildGrant and issueLabelState over one pulls.issueEvents read inside gatherDoor (no label-presence read anywhere, so tests/bin-lib/engine/grant-reads.test.js stays green), and door.test.js "AC2.1: an auto:build put on only by an account without admin rights is not counted: not-in-line" plus admit.test.js "AC9.1" (refused not-granted with the admin-rights text) and "AC12.1" (an unreadable permission throws GithubError) pass.
Proof(public-contract): REFUSED_REASONS only gains 'failing-base' at its end (shapes.test.js pins the new list, release-compat.test.js's VALUE_SETS_1 stays green), docs/engine-files.md's "Refused reasons" line gains it with a "Versions and change" note that an older report lists such a line as malformed without aborting; admit's five result shapes are unchanged and admit.json only gains the field wider, which no reader validates; USAGE_STATUS widens to "usage: engine status [--not-taken]" (Task 7) with bare "engine status" unchanged.

- [ ] **Step 5: Commit**

`git add plugin/bin/lib/engine/admit.js tests/bin-lib/engine/admit.test.js`
`git commit -m "Make admit call the door — its own checks stay, every other reason is the door's, and the plan carries wider (#7012)"`

---

### Task 7: `engine status` — the "not with the engine" block and `--not-taken`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: plugin/bin/lib/engine/status.js
- Modify: plugin/bin/engine.js
- Test: tests/bin-lib/engine/status.test.js
- Test: tests/bin-lib/engine/engine-cli.test.js

Read, not changed: `plugin/bin/lib/engine/admin-labels.js` and `plugin/bin/lib/engine/pulls.js` — Step 3 confirms the spec's second ASSUMPTION from them.

**Interfaces:**
- Consumes: `readDoorFacts`, `verdict`, `REASON_WORDS` (door.js); `issues.listOpenIssues(github, slug, { labels, limit })`; `lock.readMachineId(dir)`; `resolveValue('backlog-fetch-limit', undefined)` (`../policy-schema`, the value loop.js's `FETCH_LIMIT` holds); `LABELS`.
- Produces (status.js): `doorRows({ github, dir, repos, now, machine, proc }) -> Array<{ repo, items: Array<{ number, reason }> } | { repo, error: string }>`; `doorCountLines(items, words = REASON_WORDS) -> string[]`; `notTakenLines({ dir, github, now, machine, proc, identity }) -> { lines, code }`; `USAGE_STATUS = 'usage: engine status [--not-taken]'`; `statusLines` appends one block per readable repository after the claimed section. (engine.js) `statusVerb` accepts exactly `['--not-taken']`.

Failure paths of the new reads (each per repository; the block, or the `--not-taken` listing, prints the line, and the exit code becomes 1; status never waits):

| Call | Failure mode | Next move | Printed line |
|---|---|---|---|
| `listOpenIssues(github, repo, { labels: ['ready', 'auto:build'], limit })` | `GithubError`: a failed call, text that is not JSON, GraphQL errors, no list | stop this repository; go on to the next | `  (could not be read: open issues of {repo}: {why})` |
| any read in `readDoorFacts` (issue, claim, events, permission, blocker states, card, convention document) | `GithubError` (a 404 for an issue deleted since the list; `claim of {repo}#{n}` for a failed claim read; an unreadable labeler's permission) | the same | `  (could not be read: {message})` |
| the card stage of `readDoorFacts` | `DoorSetupError` (no card, a card that does not parse or validate, a convention document missing) | the same | `  (could not be read: {setup text})` |
| any call | `NoCredentialError` (the token refused mid-run) | the same | `  (could not be read: {message})` |
| the policy file read in `readDoorFacts` | any failure | not a failure: `settingUnread: true`, the wider route off, no verdict changes | nothing |
| anything else thrown (a `TypeError`) | a defect | rethrown: never printed as "could not be read" | — |
| a repository with no token (`identity.noToken`) | — | no block and no read, as for the claimed section | — |

Messages pass through `collapse(err.message, 200)`, as `claimedRows` does.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/engine/status.test.js` first make room for the block (this part's own lines follow the claimed section, so the reads of that section stop at the blank line): move `const CLAIMED = ...` (line 482 at planning) up to just above `function claimed(w, ...)` (line 422) and add beside it

```js
// The claimed section: its title and rows, up to the blank line before the door's blocks (or the end).
const claimedOf = (sections) => { const i = sections.indexOf(CLAIMED); const end = sections.indexOf('', i); return sections.slice(i, end < 0 ? undefined : end); };
```

and replace each `sections.slice(-2)` / `slice(-3)` read of the claimed section with `claimedOf(...)` — lines 436, 453, 456, 466, 492, 502, 517, 527 at planning (take main's list of such reads and add any a sibling added). In "the working, waiting-for-tokens and waiting-for-you sections show each item at its step" (line 374) append to the expected sections, after `'  (none)',`: `'', 'not with the engine · acme/widgets', "  the session lane's, by the door's reason   none",` (#7, #8 and #9 are this engine's own claims and fall through to the engine's verdict). In "engine status: any argument prints the usage and returns 2" (line 689) the expected line becomes `'usage: engine status [--not-taken]\n'`. Then append:

```js
const door = require(path.join(LIB, 'engine', 'door'));
const MARKER = '<!-- engine-base-failed claude-tweaks a0f99e6 main -->';
const blockOf = (lines, repo) => { const i = lines.indexOf(`not with the engine · ${repo}`); if (i < 0) return null; const end = lines.indexOf('', i); return lines.slice(i, end < 0 ? undefined : end); };
const NONE_LINE = "  the session lane's, by the door's reason   none";

test('AC12: the count line orders reasons by count, then by REASON_WORDS, counts both too-long reasons as one and wraps at 120 characters', () => {
  const items = [...Array(14).fill('screen-path'), 'body-too-long', 'body-too-long', 'conventions-too-long', 'set-aside', 'set-aside', 'not-small', 'part-of-an-order', 'failing-base'].map((reason, i) => ({ number: i + 1, reason }));
  assert.deepStrictEqual(status.doorCountLines(items), [
    "  the session lane's, by the door's reason   a screen path 14 · too long 3 · set aside 2 · not small 1",
    '                                             · a part of an order 1 · a failing base 1          list them: engine status --not-taken',
  ]);
  assert.deepStrictEqual(status.doorCountLines([]), [NONE_LINE]);
  assert.deepStrictEqual(status.doorCountLines([{ number: 1, reason: 'screen-path' }]), ["  the session lane's, by the door's reason   a screen path 1          list them: engine status --not-taken"]);
});

test('AC12: the storyboard\'s example prints byte for byte', () => {
  const words = { 'screen-path': 'a screen path', 'no-worker-path': 'a path no worker may write', large: 'large', 'body-too-long': 'too long', 'set-aside': 'set aside' };
  const items = [...Array(14).fill('screen-path'), ...Array(5).fill('no-worker-path'), ...Array(3).fill('large'), 'body-too-long', 'set-aside'].map((reason, i) => ({ number: i + 1, reason }));
  assert.deepStrictEqual(status.doorCountLines(items, words), [
    "  the session lane's, by the door's reason   a screen path 14 · a path no worker may write 5 · large 3 · too long 1",
    '                                             · set aside 1          list them: engine status --not-taken',
  ]);
});

test('AC12: engine status prints a block per listed repository counting the session lane\'s items by the door\'s reason; the engine\'s and the waits are not in it', (t) => {
  const w = world(t);
  paths_add(w);
  w.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'size:medium', 'auto:build'] }));
  w.issues.set(9, goodIssue({ number: 9, labels: ['ready', 'size:medium', 'auto:build'], body: `A failing base.\n\n${MARKER}` }));
  w.issues.set(10, goodIssue({ number: 10, body: 'Blocked by #11\n\n### Key Files\n\n- `src/a.js`\n' }));
  w.issues.set(11, goodIssue({ number: 11, labels: [] }));
  const f = fake(w);
  const r = ask(w, { github: f.github });
  assert.deepStrictEqual(blockOf(r.lines, SLUG), ['not with the engine · acme/widgets', "  the session lane's, by the door's reason   not small 1 · a failing base 1          list them: engine status --not-taken"]);
  assert.ok(f.calls.some((a) => a[0] === 'graphql' && a.some((x) => x.includes('labels:["ready","auto:build"]'))), 'the list asks for ready and auto:build');
  assert.strictEqual(r.code, 0);
  assert.strictEqual(door.REASON_WORDS['not-small'], 'not small');
});

test('AC12: a repository whose reads fail prints could not be read in its block and the code is 1; the next repository\'s block still prints', (t) => {
  const w = world(t);
  const repos = require(path.join(LIB, 'engine', 'paths'));
  repos.addRepository(w.dir, SLUG);
  repos.addRepository(w.dir, 'acme/gadgets');
  const f = fake(w);
  const github = { ...f.github, api: (args, call) => (args[0] === 'graphql' && args.includes('name=widgets') ? { stdout: null, failure: 'network-failure', status: null, error: 'boom' } : f.github.api(args, call)) };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(blockOf(r.lines, SLUG), ['not with the engine · acme/widgets', '  (could not be read: open issues of acme/widgets: boom)']);
  assert.deepStrictEqual(blockOf(r.lines, 'acme/gadgets'), ['not with the engine · acme/gadgets', NONE_LINE]);
});

test('AC12: a repository with no token gets no block and no read', (t) => {
  const w = world(t);
  paths_add(w);
  const refusing = { api: () => { throw new Error('read'); }, issue: () => { throw new Error('read'); }, fileAtMain: () => { throw new Error('read'); } };
  const identity = { github: ['github: token from the hub'], setup: [`setup: no GitHub token for ${SLUG}: x`], noToken: new Set([SLUG]), code: 0 };
  const r = ask(w, { github: refusing, identity });
  assert.strictEqual(blockOf(r.lines, SLUG), null);
  assert.strictEqual(r.code, 0);
});
```

In `tests/bin-lib/engine/engine-cli.test.js` append:

```js
test('AC11.1: engine status --not-taken prints one line per session-lane item and exits 0', async (t) => {
  const w = world(t);
  require(path.join(LIB, 'engine', 'paths')).addRepository(w.dir, SLUG);
  w.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'size:medium', 'auto:build'] }));
  const c = cli(w);
  assert.strictEqual(await engine.run(['status', '--not-taken'], c.deps), 0, text(c.out));
  assert.deepStrictEqual(c.out, ['  acme/widgets #8   not small\n']);
});

test('AC11.2: engine status --other prints the usage and exits 2', async (t) => {
  const c = cli(world(t));
  assert.strictEqual(await engine.run(['status', '--other'], c.deps), 2);
  assert.deepStrictEqual(c.out, ['usage: engine status [--not-taken]\n']);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: FAIL after Step 1 — `status.doorCountLines is not a function`, no block in the lines, the old usage line.

- [ ] **Step 3: Confirm the token's reads, then implement**

The spec's second ASSUMPTION: "reading the counted grant and `set-aside` needs the issue's label events and the labelers' permissions (`buildGrant`); confirm that the engine's token can make these reads for `engine status` on every listed repository, as admit does today." Confirm from the code, without changing it: `git grep -n "'read the history of an issue'\|\"read a commenter's permission\"" -- plugin/bin/lib/engine/claim.js plugin/bin/lib/engine/pulls.js` shows both rows in `CALL_PERMISSIONS` (`issues: read`, `metadata: read` — two of the hub token's six) and both calls in `pulls.issueEvents` / `pulls.permissionOf`, which admin-labels.js uses; status hands `readDoorFacts` the same per-repository client `statusVerb` builds with `claim.routeGithub`, so the reads are admit's under the same token. If either row is missing, stop: that is a new call (engine-github-call-naming).

status.js:
1. Requires: `const door = require('./door');`, `const { LABELS } = require('../issues/record-vocabulary');`, `const { resolveValue } = require('../policy-schema');` and `const FETCH_LIMIT = resolveValue('backlog-fetch-limit', undefined); // the loop's own cap (loop.js FETCH_LIMIT); no further cap`. `USAGE_STATUS = 'usage: engine status [--not-taken]'`.
2. `doorRows`: `const id = lock.readMachineId(dir);` then per repository, with a fresh `permissions` Map, in a try: for each issue of `issues.listOpenIssues(github, repo, { labels: [LABELS.READY, LABELS.AUTO_BUILD], limit: FETCH_LIMIT }).issues`, `v = door.verdict(door.readDoorFacts({ github, slug: repo, number: issue.number, permissions, host: machine, machine: id, now, process: proc }), { process: proc })`, and push `{ number: issue.number, reason: v.reason }` when `v.verdict === 'session'`; return `{ repo, items }`. The catch returns `{ repo, error: collapse(err.message, 200) }` only for an `err.name` of `GithubError`, `NoCredentialError` or `DoorSetupError`, and rethrows anything else.
3. `doorCountLines(items, words = door.REASON_WORDS)` — the wrapping rule (non-obvious):

```js
const COUNT_LEAD = "  the session lane's, by the door's reason   ";
const COUNT_WIDTH = 120;
const LIST_HINT = '          list them: engine status --not-taken';
function doorCountLines(items, words = door.REASON_WORDS) {
  if (items.length === 0) return [`${COUNT_LEAD}none`];
  const order = [...new Set(Object.values(words))]; // ties keep the words' own order
  const counts = new Map();
  for (const it of items) counts.set(words[it.reason], (counts.get(words[it.reason]) || 0) + 1);
  const parts = [...counts].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0])).map(([w, n]) => `${w} ${n}`);
  const lines = [];
  let line = COUNT_LEAD + parts[0];
  for (const p of parts.slice(1)) {
    if (`${line} · ${p}`.length <= COUNT_WIDTH) line += ` · ${p}`;
    else { lines.push(line); line = `${' '.repeat(COUNT_LEAD.length)}· ${p}`; }
  }
  lines.push(line + LIST_HINT);
  return lines;
}
```

4. `statusLines`: after `claimedLines`, `const doorBlocks = doorRows({ github, dir, repos: readable, now, machine, proc });`, `if (doorBlocks.some((b) => b.error !== undefined)) code = 1;`, and append to `lines`, after the claimed section, for each block: `''`, ``not with the engine · ${b.repo}``, then ``  (could not be read: ${b.error})`` or `doorCountLines(b.items)`.
5. `notTakenLines({ dir, github, now, machine, proc, identity })`: the readable repositories (`paths.readRepositories(dir)` minus `identity.noToken`), `doorRows` over them, one `row(label({ repo, number }), door.REASON_WORDS[reason])` per item (in the list's order) or the could-not-be-read line per failed repository; `[NONE]` when there is no line; `code` 1 when a repository failed, else 0. Export `doorRows`, `doorCountLines`, `notTakenLines`.

engine.js `statusVerb`: `const notTaken = args.length === 1 && args[0] === '--not-taken'; if (args.length && !notTaken) { out(statusModule.USAGE_STATUS); return 2; }`; after `idLines`, when `notTaken`: `const r = statusModule.notTakenLines({ dir, github, now: deps.now, machine: deps.machine || os.hostname(), proc: shapes.loadProcess(), identity: idLines }); for (const line of r.lines) out(line); return r.code;`. Bare `engine status` is unchanged.

- [ ] **Step 4: Run them to see them pass**

Run: `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/account-pick-engine.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/check.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add plugin/bin/lib/engine/status.js plugin/bin/engine.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-cli.test.js`
`git commit -m "Show what the door leaves to sessions in engine status — a block per repository and engine status --not-taken (#7012)"`

---

### Task 8: The stale-location sweep and the whole-branch checks

**Role:** integration

**Files:**
- Modify: docs/plugin-structure.md
- Modify: docs/journeys/run-one-named-item-with-engine-once-6384.md
- Modify: docs/journeys/run-the-engine-loop-6393.md
- Modify: docs/journeys/set-an-item-aside-and-take-priority-first-6816.md
- Test: tests/bin-lib/engine/scored-stamp.test.js
- Waived plugin/engine/process.json: read only — Task 4's `limits(release.process)` reads `material.issue` and `material.convention`; Step 4 runs scored-stamp.test.js to show no scored file moved.

**Interfaces:**
- Consumes: nothing. Produces: documentation only.

- [ ] **Step 1: The check for this task**

A documentation task: its check is Step 2's grep (no unit test).

- [ ] **Step 2: Run it to see it fail**

Run: `grep -c "door.js" docs/plugin-structure.md`
Expected: FAIL — prints `0` and exits 1.

- [ ] **Step 3: Update the structure line and the journeys**

1. `docs/plugin-structure.md` line 165 (the `plugin/bin/lib/engine/` family entry): replace admit.js's clause, from "admit.js (" to its closing parenthesis, with the first block below, and insert the second and third blocks right after it, each separated by ", " as the line's other clauses are. In line 166's status.js clause, after "quiet floor and sections", insert the fourth block. In line 22, replace the words engine status in "and `engine status`, `engine pause [--now]`" with the fifth block.

```markdown
admit.js (`admit`: gone and the Engine settings issue, then door.js's verdict, then the engine's own waits, the card's `tests.*` setup, queued, questions and allowance; `recordRefusal` writes a refusal's one event; it re-exports `keyFilesOf`, `CARD_PATH` and `POLICY_PATH` from door.js)
```

```markdown
door.js (#7012 — the door: `verdict(facts, release)`, one reading order giving the engine's route, the session lane's reason or waits, with `REASONS` and `REASON_WORDS`, and the reader `gatherDoor`/`readDoorFacts` over GitHub at the head of main; it requires nothing that spawns, and its GitHub modules load lazily)
```

```markdown
base-failed-marker.js (#6999's contract, carried by #7012 — `markerLine` and `hasBaseFailedMarker`, the one definition of the failing-base marker; requires nothing)
```

```markdown
; #7012 — a "not with the engine" block per listed repository counting the door's session-lane reasons, and `notTakenLines` for `engine status --not-taken`
```

```markdown
`engine status [--not-taken]`
```

2. Each of the three journeys keeps `plugin/bin/lib/engine/admit.js` in its `files:` frontmatter and gains the line `  - plugin/bin/lib/engine/door.js` directly after it (their steps walk admit's refusal reasons, which now live in door.js).
3. Sweep for claims the move made false: `git grep -nE "admit\.js's (keyFilesOf|blockers|readMain|limits|foreignState|localState)|in admit\.js" -- plugin .claude docs` — repoint each hit that names a moved helper's definition to door.js; keep import-path references (`admit.keyFilesOf` still works).

- [ ] **Step 4: Run the whole-branch checks**

Run: `grep -c "door.js" docs/plugin-structure.md` — Expected: `2` or more.
Run: `node --test tests/bin-lib/engine/scored-stamp.test.js tests/bin-lib/engine/grant-reads.test.js tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/spawn-scan.test.js tests/bin-lib/engine/release-compat.test.js` — Expected: PASS (no scored file changed).
Run: `git diff --stat origin/main...HEAD -- plugin/engine docs/workers` — Expected: no output.
Run: `npm test > "<scratch>/npm-test-task8.txt" 2>&1; tail -40 "<scratch>/npm-test-task8.txt"` — Expected: PASS. The full-suite verdict comes from the pull request's CI, never from a local `--full` run.

- [ ] **Step 5: Commit**

`git add docs/plugin-structure.md docs/journeys/run-one-named-item-with-engine-once-6384.md docs/journeys/run-the-engine-loop-6393.md docs/journeys/set-an-item-aside-and-take-priority-first-6816.md`
`git commit -m "Point the structure doc and journeys at door.js — where admit's reasons and the marker now live (#7012)"`

---

## Acceptance clause coverage

Every clause id is cited in the name of the test that covers it (Tasks 2, 4, 5, 6 and 7). AC12 has a fenced example, which the auditor's splitter does not split; its tests carry `AC12` in their names (Task 7).


Waived AC7.3: "(The sha and repository name in the fixture are examples.)" states no behavior; the fixtures use `claude-tweaks a0f99e6` as the spec does.
