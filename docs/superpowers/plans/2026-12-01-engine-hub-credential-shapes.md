# Engine hub-credential shapes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the four file shapes the engine, the Dispatch hub and cc-router's agent share for the engine's hub credential (`github-identity.json`, the per-repository token file, the agent's `report.json`, `repositories.json`), each with an example and a validator, the engine's six-permission set with two helpers, and two optional fields on the `waiting` event.

**Architecture:** Everything follows the existing pattern in `plugin/bin/lib/engine/shapes.js`: a frozen vocabulary, a required-fields list, a `validate…(obj) → { ok, errors }` that accepts unknown fields, a `VERSIONS` entry, an example under `plugin/engine/examples/`, a row in `tests/bin-lib/engine/example-table.js`, and the rows/lines in `docs/engine-files.md` that `engine-files-doc.test.js` pins equal to the code. Nothing reads the new files yet; no engine behaviour changes.

**Tech Stack:** Node 18+ CommonJS, `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-01T185323-spec-6456/work/6456-spec.md` (record #6456). Storyboard the examples are copied from: `docs/superpowers/specs/2026-12-01-engine-github-credential-from-the-dispatch-hub/storyboard.md` sections 1, 2, 4 and 7.

**Execution:** per-task

Scope keywords: validateEvent, EXAMPLE_TABLE, readRepositories, WAITING_REASONS

## Global Constraints

- Every validator returns `{ ok, errors }`, never throws on any input (null, array, string, number included), and accepts unknown extra fields at every level (`shapes.js` header).
- A version `v` passes for any integer ≥ 1, including one larger than known (`checkVersion`); missing, `0`, `1.5`, `'1'` fail.
- A time (`chosenAt`, `expiresAt`, `writtenAt`, `since`, `at`) is a string in ISO 8601 **with a time zone**; anything else fails, including a number and `"tomorrow"`.
- `validateGithubToken`'s errors never contain a value from the file: an error names the field and what was expected. No `JSON.stringify(obj[field])` in that validator.
- **Credential scan:** no identifier, string or comment-free text under `plugin/bin/` may contain `GITHUB_TOKEN`, `GH_TOKEN`, `KEYCHAIN_SERVICE` or `find-generic-password` (`tests/bin-lib/engine/credential-scan.test.js`'s regex has no word boundary). So the token file's required list is `TOKEN_FILE_REQUIRED` and the report's is `TOKEN_REPORT_REQUIRED` — never `GITHUB_TOKEN_REQUIRED`. Verified: `GITHUB_TOKEN_REQUIRED` matches that regex once, `TOKEN_FILE_REQUIRED` zero times.
- The example token is a plain made-up string not shaped like a GitHub token: `"example-token-not-a-real-credential"` (no `ghs_`/`ghp_` prefix).
- `tests/fixtures/engine/release-1/` is not touched, and `release-compat.test.js`'s frozen literals (`REQUIRED_1`, `EVENT_KIND_REQUIRED_1`, `PROJECT_CARD_SECTIONS_1`, `EVENT_KINDS_1`, `VALUE_SETS_1`, `FIELD_TYPES_1`) are not edited. Release 1 shipped in v6.182.0 (`git tag --contains c04c5fbe36` → `v6.182.0`).
- `plugin/bin/lib/engine/paths.js` (`readRepositories`, `addRepository`) is not changed.
- `validateGithubToken` accepts any permission names; refusing names beyond the six is the reader's rule (a later part), built from `ENGINE_PERMISSIONS` — not in the validator.
- The hub's `error` codes are any string; no list of codes is pinned.
- `WAITING_REASONS` gains nothing; no event kind is added; the event's version stays 2.
- Regexes over file text are anchored with no nested quantifier (linear): `ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/` (the same regex `plugin/bin/lib/engine/allowance.js:19` uses for `readAt`), `SLUG = /^[^/\s]+\/[^/\s]+$/`.
- Governing skill `.claude/skills/versioned-contract-release-fixture/SKILL.md`, quoted:
  - "After it ships, never edit `release-1/` or its literals. A later release adds `release-2/` beside it with its own snapshot literals."
  - "| `gained required field X` | Make X optional: add it to `FIELD_TYPES` and leave the required list alone |"
  - "Every validator accepts unknown extra fields (`shapes.js` header), which is what makes adding a field safe for a copied older validator."
  - "`tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit."
  - "| Editing `release-1/` or widening `REQUIRED_1`, `FIELD_TYPES_1` or `VALUE_SETS_1` to make the test pass | It erases the record of what other repositories already copied |"
  - "| Reading a frozen file with a raw `fs.readFileSync` | A CRLF checkout reads different bytes; use `readText` |"
- Governing skill `.claude/skills/regex-scan-linearity/SKILL.md` applies to the two regexes above (text from another repository): both are anchored single-pass shapes. No other governing skill names these files' behaviour (`engine-output-path-scrubbing`: no path enters these errors; `bin-source-scan-conformance`: no new source-scan suite).
- Each commit leaves `node --test tests/bin-lib/engine/` green: a task that changes an export pinned by `engine-files-doc.test.js` (a required list, a vocabulary, `VERSIONS`) updates `docs/engine-files.md` and that test in the same task.
- Commit messages: `{Verb} {what} — {detail}`, ending with the line `Claude-Session: https://claude.ai/code/session_01UwjosHniecxfwXNDcwf3Zc`. Stage specific files only.
- Working directory: the worktree `/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6456`; use `git -C "<worktree>"` and absolute paths, one plain command per Bash call.
- Waived `plugin/bin/lib/engine/paths.js`: read only, by Task 2's AC11.1 characterization test (it must not change).
- Waived `plugin/bin/engine.js`: read only — the spec cites `:208`/`:453` as the two `addRepository` callers that test the slug; nothing here changes it.
- Waived `tests/fixtures/engine/release-1/`: read only, by `release-compat.test.js` and Task 6's AC10.1 check.
- Waived `tests/bin-lib/engine/credential-scan.test.js`: unchanged; run in Task 3 (AC9.1).
- Check B ruling (plan audit, 22 files matching the scope keywords — `plugin/bin/engine.js`, `lib/engine/{checkpoint,events,item-state,paths,report,status}.js`, their tests, `docs/plugin-structure.md`, older plans): no change. They call `validateEvent`, `readRepositories` or read `WAITING_REASONS`; `readRepositories` and `WAITING_REASONS` do not change, and `validateEvent` only newly checks `cause`/`agent`, which no producer writes: `git grep -n -w -e cause -e agent -- plugin/bin/lib/engine plugin/bin/engine.js` finds only `pause.json`'s own record (`self-pause.js:106`), `pause.js:37` and worker internals, and both `paused` events (`self-pause.js:109`, `pause.js:179`) carry neither field.

## Review Focus

1. A non-object input to any validator (`null`, `[]`, `"x"`, `5`) — expected `{ ok: false }` with one error, never a throw. Pinned in Tasks 2, 3, 4.
2. A permission key that collides with `Object.prototype` (`"__proto__"` from `JSON.parse`, `"toString"`, `"constructor"`) — `permissionsBeyond` must name it as beyond the six and `permissionsMissing` must not count it as one of the six (own-property checks only). Pinned in Task 3.
3. A string shaped like ISO but not a date (`"2026-13-45T25:00Z"`) or without a zone (`"2026-12-09T11:39:05"`) — fails. Pinned in Task 2's `isIsoTime` test.
4. A report `repos` key that is not `owner/name`, an entry that is not an object, and `status: "404"` (a string) or `githubStatus: "x"` — each fails. Pinned in Task 4.
5. A `waiting` event with `agent` given but `cause` absent, and one with `cause` but no `agent` — the first fails, the second passes (`agent` is optional beside `cause`). Pinned in Task 5.

---

### Task 1: Let `release-compat` name the examples added after release 1

**Role:** integration

The test today requires release-1's files to *equal* the example table's, so any new example with no frozen copy fails it — and release 1 has shipped, so nothing may be copied into `release-1/`. Replace the equality with a check that keeps the guard: every example is either frozen in release 1 or named in a literal `AFTER_RELEASE_1` list.

**Files:**
- Modify: `tests/bin-lib/engine/release-compat.test.js` (the first `test(…)` and the go-red test)
- Modify: `.claude/skills/versioned-contract-release-fixture/SKILL.md` (the bullet "The test excludes the README by name and asserts the directory's other files equal `EXAMPLE_TABLE`'s file list…", and "Before release 1 ships…" bullet's tense)

**Interfaces:**
- Produces: `const AFTER_RELEASE_1 = [];` in `release-compat.test.js` (Tasks 2–4 append file names to it), and `assertReleaseFilesCovered(releaseFiles: string[], tableFiles: string[], after: string[]): void`, throwing `AssertionError` with these messages:
  - `release-1 file {f} has no validator in the example table`
  - `example {f} has no frozen copy: list it in AFTER_RELEASE_1 until a release freezes it`
  - `{f} is frozen in release 1 and also listed in AFTER_RELEASE_1`

- [ ] **Step 1: Write the failing test** — replace the first test's file-list `deepStrictEqual` with a call to `assertReleaseFilesCovered(visibleFiles(RELEASE_1).filter((f) => f !== 'README.md'), EXAMPLE_TABLE.map(([f]) => f), AFTER_RELEASE_1)`, validate only the table rows whose file is in release 1, and add to `'the compatibility pins go red …'`:

```js
const rel = ['a.json', 'b.json'];
assert.throws(() => assertReleaseFilesCovered(rel, ['a.json', 'b.json', 'c.json'], []), /example c\.json has no frozen copy/);
assert.throws(() => assertReleaseFilesCovered(rel, ['a.json'], []), /release-1 file b\.json has no validator/);
assert.throws(() => assertReleaseFilesCovered(rel, ['a.json', 'b.json'], ['b.json']), /b\.json is frozen in release 1 and also listed/);
assert.doesNotThrow(() => assertReleaseFilesCovered(rel, ['a.json', 'b.json', 'c.json'], ['c.json']));
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/release-compat.test.js`
Expected: FAIL after Step 1 with "assertReleaseFilesCovered is not defined"

- [ ] **Step 3: Implement `assertReleaseFilesCovered` and `AFTER_RELEASE_1` in `tests/bin-lib/engine/release-compat.test.js`** with a comment: examples added after release 1 have no frozen copy; the release that adds `release-2/` freezes them and empties this list. Update the skill's two bullets to say: release 1 has shipped (v6.182.0); the test asserts each release-1 file has a table row and each table row is frozen or listed in `AFTER_RELEASE_1`, so a new example still fails until it is named there.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/shapes.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Let release-compat name examples added after release 1 — release 1 shipped, so new examples are listed, not copied` (stage the two files).

---

### Task 2: The identity file and the repository list

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (helpers, a new `// ---- the hub credential ----` section after the allowance section, `VERSIONS`, `FIELD_TYPES`, exports)
- Create: `plugin/engine/examples/github-identity.json`
- Create: `plugin/engine/examples/repositories.json`
- Modify: `tests/bin-lib/engine/example-table.js` (two rows, alphabetical)
- Modify: `tests/bin-lib/engine/release-compat.test.js` (`AFTER_RELEASE_1` gains `'github-identity.json'`, `'repositories.json'`)
- Modify: `tests/bin-lib/engine/shapes.test.js`
- Modify: `tests/bin-lib/engine/paths.test.js` (AC11.1)
- Modify: `docs/engine-files.md` (Required fields row `github identity`, the line `GitHub identity sources:`, Example versions)
- Modify: `tests/bin-lib/engine/engine-files-doc.test.js` (`SHAPE_ROWS`, `assertDocMatchesCode`, go-red mutations)

**Interfaces:**
- Consumes: `AFTER_RELEASE_1` (Task 1).
- Produces (all exported from `shapes.js`):
  - `isIsoTime(v): boolean` — string, matches `ISO_TIME` (Global Constraints), and `Number.isFinite(Date.parse(v))`.
  - `isSlug(v): boolean` — string matching `SLUG`.
  - `timeErrors(obj, keys: string[], prefix = ''): string[]` — for each key present in `obj` and not `isIsoTime`, `` `${prefix}${key} must be an ISO 8601 time with a time zone` ``.
  - `GITHUB_IDENTITY_SOURCES = Object.freeze(['hub'])`, `GITHUB_IDENTITY_REQUIRED = Object.freeze(['v', 'source', 'chosenAt'])`, `FIELD_TYPES.githubIdentity = { v: ['integer'], source: ['string'], chosenAt: ['string'] }`.
  - `validateGithubIdentity(obj) → { ok, errors }`: non-object → `['github identity file must be an object']`; `` `${key} is required` ``; `checkVersion`; `typeErrors('githubIdentity', …)`; a string `source` outside the list → `source must be one of hub`; `timeErrors(obj, ['chosenAt'])`.
  - `validateRepositories(arr) → { ok, errors }`: non-array → `['repositories must be an array']`; each entry not `isSlug` → `` `repositories[${i}] must be "owner/name"` ``.
  - `VERSIONS` gains `githubIdentity: 1`, `repositories: 1`.
  - Example `github-identity.json`: `{"v":1,"source":"hub","chosenAt":"2026-12-09T11:39:05Z"}`; `repositories.json`: `["thn-inc/claude-tweaks"]`.
  - Table rows: `['github-identity.json', (t) => S.validateGithubIdentity(JSON.parse(t))]`, `['repositories.json', (t) => S.validateRepositories(JSON.parse(t))]`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/shapes.test.js`, reading the two examples with `readExample`:

```js
test('AC5.1: validateGithubIdentity fails for source keychain and for a missing chosenAt', () => {
  assert.deepStrictEqual(validateGithubIdentity(IDENTITY), { ok: true, errors: [] });
  assert.ok(validateGithubIdentity({ ...IDENTITY, source: 'keychain' }).errors.includes('source must be one of hub'));
  const c = copy(IDENTITY); delete c.chosenAt;
  assert.ok(validateGithubIdentity(c).errors.includes('chosenAt is required'));
});
test('AC6.1: validateRepositories fails for a bare name and a non-array, passes for an empty array', () => {
  assert.deepStrictEqual(validateRepositories(['claude-tweaks']).errors, ['repositories[0] must be "owner/name"']);
  for (const bad of [{}, 'thn-inc/claude-tweaks', null]) assert.deepStrictEqual(validateRepositories(bad).errors, ['repositories must be an array']);
  assert.deepStrictEqual(validateRepositories([]), { ok: true, errors: [] });
  assert.strictEqual(validateRepositories(['a/b', 'a/b/c']).ok, false);
});
test('AC12.1: identity times must be ISO with a zone; unknown fields pass; the version rule holds', () => {
  for (const t of ['tomorrow', 1765280345000, '2026-12-09T11:39:05', '2026-13-45T25:00Z']) {
    assert.ok(validateGithubIdentity({ ...IDENTITY, chosenAt: t }).errors.some((e) => e.startsWith('chosenAt')), String(t));
  }
  assert.strictEqual(validateGithubIdentity({ ...IDENTITY, extra: { a: 1 } }).ok, true);
  for (const v of [undefined, 0, 1.5, '1']) { const c = copy(IDENTITY); if (v === undefined) delete c.v; else c.v = v; assert.strictEqual(validateGithubIdentity(c).ok, false); }
  assert.strictEqual(validateGithubIdentity({ ...IDENTITY, v: 2 }).ok, true);
  assert.strictEqual(IDENTITY.v, VERSIONS.githubIdentity);
});
test('isIsoTime accepts Z and offsets, with or without seconds and fractions', () => {
  for (const t of ['2026-12-09T11:39:05Z', '2026-12-09T11:39Z', '2026-12-09T11:39:05.123+01:00']) assert.strictEqual(isIsoTime(t), true, t);
  for (const t of ['2026-12-09', '2026-12-09 11:39:05Z', '', null, 5]) assert.strictEqual(isIsoTime(t), false, String(t));
});
test('the identity and repository validators return, never throw, on a non-object', () => {
  for (const bad of [null, [], 'x', 5]) assert.strictEqual(validateGithubIdentity(bad).ok, false);
});
```

and in `tests/bin-lib/engine/paths.test.js` (a characterization test — it passes before and after; it is the AC11.1 pin that the engine's own reader stays lax):

```js
test('AC11.1: readRepositories still returns a list holding a string that is not owner/name', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'repositories.json'), '["claude-tweaks","a/b"]');
  assert.deepStrictEqual(paths.readRepositories(dir), ['claude-tweaks', 'a/b']);
});
```

Add the two rows to `example-table.js` and the two names to `AFTER_RELEASE_1` in this step, so the AC1.1 file-list test reads the new files.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 with "validateGithubIdentity is not a function" (or the examples missing)

- [ ] **Step 3: Implement** the Interfaces block in `shapes.js`, create the two example files, add the `github identity` row (`| \`github identity\` | \`v\` | \`v\`, \`source\`, \`chosenAt\` |`) and the line ``GitHub identity sources: `hub` `` under `## Required fields` in `docs/engine-files.md`, extend the `Example versions:` line with `` `githubIdentity` 1 `` and `` `repositories` 1 ``, and in `engine-files-doc.test.js` add `'github identity': { list: S.GITHUB_IDENTITY_REQUIRED, version: 'v' }` to `SHAPE_ROWS`, `assert.deepStrictEqual(lineNames(text, 'Required fields', 'GitHub identity sources:'), [...S.GITHUB_IDENTITY_SOURCES], 'github identity sources')` to `assertDocMatchesCode`, and the go-red mutation `'a github identity source added': text.replace('GitHub identity sources: `hub`', 'GitHub identity sources: `hub`, `keychain`')`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/paths.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Add the engine's identity-file and repository-list shapes — examples, validators and their doc rows`.

---

### Task 3: The token file and the engine's six permissions

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js`
- Create: `plugin/engine/examples/github-token.json`
- Modify: `tests/bin-lib/engine/example-table.js`, `tests/bin-lib/engine/release-compat.test.js` (`AFTER_RELEASE_1` += `'github-token.json'`)
- Modify: `tests/bin-lib/engine/shapes.test.js`
- Modify: `docs/engine-files.md` (Required fields row `github token file`, lines `Permission levels:` and `Engine permissions:`, Example versions)
- Modify: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Consumes: `isIsoTime`, `isSlug`, `timeErrors` (Task 2).
- Produces (exported):
  - `ENGINE_PERMISSIONS = Object.freeze({ contents: 'write', issues: 'write', pull_requests: 'write', metadata: 'read', actions: 'read', checks: 'read' })` — this key order.
  - `PERMISSION_LEVELS = Object.freeze(['read', 'write'])`.
  - `TOKEN_FILE_REQUIRED = Object.freeze(['v', 'host', 'repo', 'login', 'token', 'expiresAt', 'permissions'])`; `FIELD_TYPES.githubToken = { v: ['integer'], host: ['string'], repo: ['string'], login: ['string'], token: ['string'], expiresAt: ['string'], permissions: ['object'] }`.
  - `validateGithubToken(obj) → { ok, errors }`: non-object → `['token file must be an object']`; `` `${key} is required` ``; `checkVersion`; `typeErrors('githubToken', …)`; empty `host`/`login`/`token` string → `` `${key} must be a non-empty string` ``; a string `repo` not `isSlug` → `repo must be "owner/name"`; `timeErrors(obj, ['expiresAt'])`; for each own key of an object `permissions` whose value is not in `PERMISSION_LEVELS` → `` `permissions.${name} must be read or write` ``. Any permission name passes.
  - `permissionsBeyond(permissions) → string[]`: in the input's own-key order, each name that is not an own key of `ENGINE_PERMISSIONS`, or whose value is `'write'` where `ENGINE_PERMISSIONS[name]` is `'read'`. A non-object input reads as `{}`.
  - `permissionsMissing(permissions) → string[]`: in `ENGINE_PERMISSIONS` key order, each name that is not an own key of the input, or whose input value is not `'write'` where the set says `'write'`. A non-object input reads as `{}`.
  - `VERSIONS.githubToken = 1`. Example `github-token.json`: `{"v":1,"host":"github.com","repo":"thn-inc/claude-tweaks","login":"dispatch-hub-5098[bot]","token":"example-token-not-a-real-credential","expiresAt":"2026-12-09T12:39:30Z","permissions":{"actions":"read","checks":"read","contents":"write","issues":"write","metadata":"read","pull_requests":"write"}}`.

Proof(auth): `AC13.1`'s test builds a valid token file whose every string value carries the marker `MARKER-7f3a-secret`, breaks each of the seven fields in turn (removed, given a wrong type, `repo`/`expiresAt`/`permissions.contents` set to the bare marker) and asserts no error from `validateGithubToken` contains the marker; `credential-scan.test.js` passes (it scans `plugin/bin/` code for credential reads, not example files), and AC2.1 asserts the example token matches no GitHub token shape (`gh[pousr]_`, `github_pat_`, 40 hex).

- [ ] **Step 1: Write the failing tests** in `shapes.test.js` (`TOKEN = JSON.parse(readExample('github-token.json'))`):

```js
test('AC2.1: validateGithubToken fails with any one of its seven fields removed, and for a level not read or write', () => {
  assert.deepStrictEqual(validateGithubToken(TOKEN), { ok: true, errors: [] });
  assert.strictEqual(TOKEN_FILE_REQUIRED.length, 7);
  for (const key of TOKEN_FILE_REQUIRED) { const c = copy(TOKEN); delete c[key]; assert.ok(validateGithubToken(c).errors.includes(`${key} is required`), key); }
  assert.ok(validateGithubToken({ ...TOKEN, permissions: { ...TOKEN.permissions, checks: 'admin' } }).errors.includes('permissions.checks must be read or write'));
});
test('AC2.2: a token file with a seventh permission still passes the shape', () => {
  assert.strictEqual(validateGithubToken({ ...TOKEN, permissions: { ...TOKEN.permissions, administration: 'write' } }).ok, true);
});
test('AC3.1: permissionsBeyond names a permission outside the six and a write where the set says read', () => {
  assert.deepStrictEqual(permissionsBeyond({ ...TOKEN.permissions, administration: 'write' }), ['administration']);
  assert.deepStrictEqual(permissionsBeyond({ ...TOKEN.permissions, metadata: 'write' }), ['metadata']);
});
test('AC3.2: permissionsMissing names a lacking permission and a read where the set says write', () => {
  const p = copy(TOKEN.permissions); delete p.checks;
  assert.deepStrictEqual(permissionsMissing(p), ['checks']);
  assert.deepStrictEqual(permissionsMissing({ ...TOKEN.permissions, contents: 'read' }), ['contents']);
});
test('AC3.3: both helpers return an empty list for the example as shipped', () => {
  assert.deepStrictEqual(permissionsBeyond(TOKEN.permissions), []);
  assert.deepStrictEqual(permissionsMissing(TOKEN.permissions), []);
  assert.deepStrictEqual(Object.keys(TOKEN.permissions).sort(), Object.keys(ENGINE_PERMISSIONS).sort());
});
test('the permission helpers use own keys only', () => {
  assert.deepStrictEqual(permissionsBeyond(JSON.parse('{"__proto__":"write","toString":"read"}')), ['__proto__', 'toString']);
  assert.deepStrictEqual(permissionsMissing({ constructor: 'write' }), Object.keys(ENGINE_PERMISSIONS));
  assert.deepStrictEqual(permissionsMissing(null), Object.keys(ENGINE_PERMISSIONS));
  assert.deepStrictEqual(permissionsBeyond(null), []);
});
test('AC12.1: the token file\'s expiresAt must be ISO with a zone, unknown fields pass at every level, and the version rule holds', () => {
  for (const t of ['tomorrow', 1765280370000]) assert.ok(validateGithubToken({ ...TOKEN, expiresAt: t }).errors.some((e) => e.startsWith('expiresAt')));
  assert.strictEqual(validateGithubToken({ ...TOKEN, extra: 1, permissions: { ...TOKEN.permissions } }).ok, true);
  assert.strictEqual(validateGithubToken({ ...TOKEN, repo: 'claude-tweaks' }).ok, false);
  for (const v of [undefined, 0, 1.5, '1']) { const c = copy(TOKEN); if (v === undefined) delete c.v; else c.v = v; assert.strictEqual(validateGithubToken(c).ok, false); }
  assert.strictEqual(validateGithubToken({ ...TOKEN, v: 2 }).ok, true);
  assert.strictEqual(TOKEN.v, VERSIONS.githubToken);
  for (const bad of [null, [], 'x', 5]) assert.strictEqual(validateGithubToken(bad).ok, false);
});
test('AC13.1: no error of validateGithubToken carries a value from the file', () => {
  const M = 'MARKER-7f3a-secret';
  // A valid file whose every string value carries the marker; each variant then breaks exactly one field.
  const marked = { ...copy(TOKEN), host: M, login: M, token: M, repo: `${M}/${M}` };
  assert.deepStrictEqual(validateGithubToken(marked), { ok: true, errors: [] });
  const variants = [];
  for (const key of TOKEN_FILE_REQUIRED) { const c = copy(marked); delete c[key]; variants.push(c); }
  for (const key of TOKEN_FILE_REQUIRED) variants.push({ ...copy(marked), [key]: key === 'v' ? M : 7 });
  variants.push({ ...copy(marked), repo: M }, { ...copy(marked), expiresAt: M }, { ...copy(marked), permissions: { ...TOKEN.permissions, contents: M } });
  for (const file of variants) {
    const { ok, errors } = validateGithubToken(file);
    assert.strictEqual(ok, false, JSON.stringify(Object.keys(file)));
    for (const e of errors) assert.ok(!e.includes(M), e);
  }
});
```

Add the table row and the `AFTER_RELEASE_1` name in this step.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 with "validateGithubToken is not a function"

- [ ] **Step 3: Implement** the Interfaces block, create the example, and in `docs/engine-files.md` under `## Required fields` add the row `` | `github token file` | `v` | `v`, `host`, `repo`, `login`, `token`, `expiresAt`, `permissions` | ``, the line ``Permission levels: `read`, `write` ``, the line ``Engine permissions: `contents: write`, `issues: write`, `pull_requests: write`, `metadata: read`, `actions: read`, `checks: read` `` and `` `githubToken` 1 `` on `Example versions:`. In `engine-files-doc.test.js`: `SHAPE_ROWS['github token file'] = { list: S.TOKEN_FILE_REQUIRED, version: 'v' }`; assert `lineNames(text, 'Required fields', 'Permission levels:')` equals `S.PERMISSION_LEVELS` and `lineNames(text, 'Required fields', 'Engine permissions:')` equals `Object.entries(S.ENGINE_PERMISSIONS).map(([k, v]) => \`${k}: ${v}\`)`; go-red mutations `'checks dropped from the engine permissions': text.replace(', `checks: read`', '')` and `'metadata made write': text.replace('`metadata: read`', '`metadata: write`')`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/credential-scan.test.js`
Expected: PASS (AC9.1: the credential scan passes with the new example and code)

- [ ] **Step 5: Commit** — `Add the engine's token-file shape and its six permissions — validator never echoes a value`.

---

### Task 4: The agent's report

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js`
- Create: `plugin/engine/examples/github-token-report.json`
- Modify: `tests/bin-lib/engine/example-table.js`, `tests/bin-lib/engine/release-compat.test.js` (`AFTER_RELEASE_1` += `'github-token-report.json'`)
- Modify: `tests/bin-lib/engine/shapes.test.js`
- Modify: `docs/engine-files.md` (rows `github token report`, `report entry`, `refused report entry`; lines `Report machine:`, `Report list:`, `Report states:`; Example versions)
- Modify: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Consumes: `isIsoTime`, `isSlug`, `timeErrors` (Task 2).
- Produces (exported):
  - `REPORT_MACHINE = Object.freeze(['enrolled', 'no-hub-token'])`, `REPORT_LIST = Object.freeze(['ok', 'unreadable'])`, `REPORT_STATES = Object.freeze(['ok', 'hub-unreachable', 'no-hub-token', 'refused'])`.
  - `TOKEN_REPORT_REQUIRED = Object.freeze(['v', 'writtenAt', 'machine', 'list', 'repos'])`, `REPORT_ENTRY_REQUIRED = Object.freeze(['state', 'since', 'at'])`, `REFUSED_ENTRY_REQUIRED = Object.freeze(['status', 'error'])`; `FIELD_TYPES.githubTokenReport = { v: ['integer'], writtenAt: ['string'], machine: ['string'], list: ['string'], repos: ['object'] }`.
  - `validateGithubTokenReport(obj) → { ok, errors }`: non-object → `['report must be an object']`; required/`checkVersion`/`typeErrors`; `timeErrors(obj, ['writtenAt'])`; a string `machine`/`list` outside its list → `` `${key} must be one of ${list.join(', ')}` ``; for each own key `slug` of an object `repos`, with `at = \`repos[${JSON.stringify(slug)}]\``: not `isSlug(slug)` → `` `${at} must be keyed by "owner/name"` ``; entry not an object → `` `${at} must be an object` ``; else `` `${at}.${key} is required` `` for `REPORT_ENTRY_REQUIRED`, and also for `REFUSED_ENTRY_REQUIRED` when `state === 'refused'`; a string `state` outside `REPORT_STATES` → `` `${at}.state must be one of …` ``; `timeErrors(entry, ['since', 'at'], \`${at}.\`)`; `status` and `githubStatus`, when present, must be numbers (`` `${at}.${key} must be a number` ``); `error`, when present, a string. Any `error` string passes.
  - `VERSIONS.githubTokenReport = 1`. Example: `{"v":1,"writtenAt":"2026-12-09T12:10:02Z","machine":"enrolled","list":"ok","repos":{"thn-inc/claude-tweaks":{"state":"ok","since":"2026-12-09T11:39:31Z","at":"2026-12-09T12:10:02Z"},"thn-inc/dispatch":{"state":"refused","since":"2026-12-09T11:40:02Z","at":"2026-12-09T12:10:02Z","status":404,"error":"repo_not_enrolled"}}}`.

- [ ] **Step 1: Write the failing tests** in `shapes.test.js` (`REPORT = JSON.parse(readExample('github-token-report.json'))`, `entry = (slug) => REPORT.repos[slug]`):

```js
test('AC4.1: validateGithubTokenReport fails for a state, machine or list outside its vocabulary, and a refused entry with no error', () => {
  assert.deepStrictEqual(validateGithubTokenReport(REPORT), { ok: true, errors: [] });
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, machine: 'gone' }).ok, false);
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, list: 'empty' }).ok, false);
  const s = copy(REPORT); s.repos['thn-inc/claude-tweaks'].state = 'fine';
  assert.strictEqual(validateGithubTokenReport(s).ok, false);
  const r = copy(REPORT); delete r.repos['thn-inc/dispatch'].error;
  assert.ok(validateGithubTokenReport(r).errors.includes('repos["thn-inc/dispatch"].error is required'));
});
test('AC4.2: a report with no repositories passes', () => {
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, repos: {} }).ok, true);
});
test('AC12.2: an ok entry without since or without at fails', () => {
  for (const key of ['since', 'at']) {
    const c = copy(REPORT); delete c.repos['thn-inc/claude-tweaks'][key];
    assert.ok(validateGithubTokenReport(c).errors.includes(`repos["thn-inc/claude-tweaks"].${key} is required`), key);
  }
});
test('AC12.1: report times must be ISO with a zone, unknown fields pass at every level, and the version rule holds', () => {
  for (const t of ['tomorrow', 1765281002000]) {
    assert.strictEqual(validateGithubTokenReport({ ...REPORT, writtenAt: t }).ok, false);
    const c = copy(REPORT); c.repos['thn-inc/claude-tweaks'].at = t; assert.strictEqual(validateGithubTokenReport(c).ok, false);
  }
  const x = copy(REPORT); x.extra = 1; x.repos['thn-inc/dispatch'].extra = 1; x.repos['thn-inc/dispatch'].githubStatus = 403;
  assert.strictEqual(validateGithubTokenReport(x).ok, true);
  for (const v of [undefined, 0, 1.5, '1']) { const c = copy(REPORT); if (v === undefined) delete c.v; else c.v = v; assert.strictEqual(validateGithubTokenReport(c).ok, false); }
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, v: 2 }).ok, true);
  assert.strictEqual(REPORT.v, VERSIONS.githubTokenReport);
});
test('a report entry with a bad key, a non-object value or a non-number status fails, and any error code passes', () => {
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, repos: { 'claude-tweaks': entry('thn-inc/claude-tweaks') } }).ok, false);
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, repos: { 'a/b': 'ok' } }).ok, false);
  const s = copy(REPORT); s.repos['thn-inc/dispatch'].status = '404'; assert.strictEqual(validateGithubTokenReport(s).ok, false);
  const g = copy(REPORT); g.repos['thn-inc/dispatch'].githubStatus = 'x'; assert.strictEqual(validateGithubTokenReport(g).ok, false);
  const e = copy(REPORT); e.repos['thn-inc/dispatch'].error = 'some_new_code'; assert.strictEqual(validateGithubTokenReport(e).ok, true);
  for (const bad of [null, [], 'x', 5]) assert.strictEqual(validateGithubTokenReport(bad).ok, false);
});
```

Add the table row and the `AFTER_RELEASE_1` name in this step.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 with "validateGithubTokenReport is not a function"

- [ ] **Step 3: Implement** the Interfaces block and the example; in `docs/engine-files.md` under `## Required fields` add rows `` | `github token report` | `v` | `v`, `writtenAt`, `machine`, `list`, `repos` | ``, `` | `report entry` | — | `state`, `since`, `at` | ``, `` | `refused report entry` | — | `status`, `error` | `` and lines ``Report machine: `enrolled`, `no-hub-token` ``, ``Report list: `ok`, `unreadable` ``, ``Report states: `ok`, `hub-unreachable`, `no-hub-token`, `refused` ``, plus `` `githubTokenReport` 1 `` on `Example versions:`. In `engine-files-doc.test.js` add the three `SHAPE_ROWS` (`TOKEN_REPORT_REQUIRED`/`v`, `REPORT_ENTRY_REQUIRED`/`—`, `REFUSED_ENTRY_REQUIRED`/`—`), three `lineNames` asserts, and go-red mutations `'a report state dropped': text.replace(', `refused`\n', '\n')` (must change only the Report states line — assert the mutation changed the text) and `'a report machine added': text.replace('`enrolled`, `no-hub-token`', '`enrolled`, `no-hub-token`, `retired`')`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `Add the agent's token-report shape — states, refused entries and their doc rows`.

---

### Task 5: `cause` and `agent` on the waiting event

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`WAIT_CAUSES`, `WAIT_AGENT`, `FIELD_TYPES.event`, `EVENT_VOCABULARY.waiting`, one rule in `validateEvent`, exports)
- Modify: `plugin/engine/examples/events.jsonl` (append one line at the end)
- Modify: `tests/bin-lib/engine/shapes.test.js` (`parsed.length` 15 → 16 at line 40; new tests)
- Modify: `docs/engine-files.md` (`## Event kinds`: lines `Waiting causes:`, `Waiting agent:` and the rule sentence)
- Modify: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Produces (exported): `WAIT_CAUSES = Object.freeze(['credential'])`, `WAIT_AGENT = Object.freeze(['ok', 'hub-unreachable', 'no-hub-token', 'refused', 'no-entry', 'silent'])`. `FIELD_TYPES.event` gains `cause: ['string']`, `agent: ['string']` (new keys only; no existing key changes). `EVENT_VOCABULARY.waiting` becomes `{ reason: WAITING_REASONS, cause: WAIT_CAUSES, agent: WAIT_AGENT }`. In `validateEvent`, a `waiting` event with `agent` and no `cause` → `agent is allowed only beside cause`.
- Appended example line (`EVENTS[0]` and every `lineOf` lookup stay unchanged because it goes last): `{"v":2,"key":"c41d…","at":"2026-12-09T12:40:00.000Z","repo":"thn-inc/claude-tweaks","item":6512,"order":null,"account":"a1","kind":"waiting","reason":"setup","cause":"credential","agent":"hub-unreachable","text":"the GitHub token for thn-inc/claude-tweaks ran out at 12:39 and no new one has come: the hub could not be reached since 12:10"}`

Proof(public-contract): `release-compat.test.js` stays green with every frozen literal (`REQUIRED_1`, `FIELD_TYPES_1`, `VALUE_SETS_1`, `EVENT_KINDS_1`) untouched — no required list gains a field, `FIELD_TYPES.event` only gains `cause` and `agent`, the event kinds and `WAITING_REASONS` are unchanged — the release-1 `waiting` lines validate with the new vocabularies (AC10.1), and `git diff --stat origin/main -- tests/fixtures/engine/release-1` prints nothing (Task 6).

- [ ] **Step 1: Write the failing tests** in `shapes.test.js` (change `assert.strictEqual(parsed.length, 15)` to `16`):

```js
const WAITING_BEFORE = EVENTS.filter((e) => e.kind === 'waiting' && !('cause' in e));
test('AC7.1: a waiting event may carry cause credential and an agent state, and agent needs cause', () => {
  const base = WAITING_BEFORE[0];
  assert.deepStrictEqual(validateEvent({ ...copy(base), cause: 'credential', agent: 'hub-unreachable' }), { ok: true, errors: [] });
  assert.strictEqual(validateEvent({ ...copy(base), cause: 'other' }).ok, false);
  assert.ok(validateEvent({ ...copy(base), agent: 'ok' }).errors.includes('agent is allowed only beside cause'));
  assert.strictEqual(validateEvent({ ...copy(base), cause: 'credential' }).ok, true);
  assert.strictEqual(validateEvent({ ...copy(base), cause: 'credential', agent: 'asleep' }).ok, false);
  assert.strictEqual(validateEvent({ ...copy(base), cause: 7 }).ok, false);
  assert.strictEqual(WAITING_BEFORE.length, 3);
  for (const e of WAITING_BEFORE) assert.deepStrictEqual(validateEvent(e), { ok: true, errors: [] });
  const added = EVENTS.filter((e) => e.kind === 'waiting' && 'cause' in e);
  assert.deepStrictEqual(added.map((e) => [e.cause, e.agent]), [['credential', 'hub-unreachable']]);
});
test('AC10.1: release-1\'s waiting lines validate with the two new vocabularies in place', () => {
  const frozen = parseEventLines(readText(path.join(__dirname, '..', '..', 'fixtures', 'engine', 'release-1', 'events.jsonl'))).map((p) => p.event).filter((e) => e.kind === 'waiting');
  assert.ok(frozen.length > 0);
  for (const e of frozen) assert.deepStrictEqual(validateEvent(e), { ok: true, errors: [] });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 with the line count 15 !== 16 and `cause "other"` passing

- [ ] **Step 3: Implement** the Interfaces block and append the example line. In `docs/engine-files.md`'s `## Event kinds`, after the `Waiting reasons:` line, add ``Waiting causes: `credential` `` and ``Waiting agent: `ok`, `hub-unreachable`, `no-hub-token`, `refused`, `no-entry`, `silent` ``, and append to the paragraph that begins "A `refused` or `waiting` event's `reason` must be one of its list" the sentence: "A `waiting` event may carry `cause`, one of Waiting causes, and `agent`, one of Waiting agent; `agent` is allowed only beside `cause`, and a `waiting` event with neither validates as before." In `engine-files-doc.test.js` assert both lines against `S.WAIT_CAUSES` and `S.WAIT_AGENT`, assert the section includes "`agent` is allowed only beside `cause`", and add go-red mutations `'a waiting agent dropped': text.replace(', `no-entry`, `silent`', ', `no-entry`')` and `'a waiting cause added': text.replace('Waiting causes: `credential`', 'Waiting causes: `credential`, `quota`')`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/`
Expected: PASS (every engine suite, since `events.jsonl` is read by several)

- [ ] **Step 5: Commit** — `Let the waiting event carry cause and agent — the credential measure's two optional fields`.

---

### Task 6: The paths, field rules and versions in `docs/engine-files.md`

**Role:** integration

**Files:**
- Modify: `docs/engine-files.md` (`## Paths`, `## Required fields` prose, `## Versions and change`)
- Modify: `tests/bin-lib/engine/engine-files-doc.test.js` (pins for the new sentences)

**Interfaces:**
- Consumes: the exports of Tasks 2–5 (names only, in prose).

- [ ] **Step 1: Write the failing test** — extend `'AC5.1: the document names every decided shared-file path'`'s list with `'github-identity.json'`, `'github-tokens/{host}/{owner}/{name}.json'`, `'github-tokens/report.json'`, and add:

```js
test('AC8.1: the document states the hub-credential shapes\' change rules and field rules', () => {
  const text = docText();
  const versions = section(text, 'Versions and change').join('\n');
  for (const s of ['`githubIdentity`, `githubToken`, `githubTokenReport` and `repositories` follow these rules', 'a change of type or meaning is a new field, never the old name under a new `v`', 'The release that first carries these four examples is the named release']) assert.ok(versions.includes(s), s);
  const fields = section(text, 'Required fields').join('\n');
  for (const s of ['is a string in ISO 8601 with a time zone', '`no-entry`: a report written in the last 3 minutes that does not name the repository', '`silent`: a report that is older than that or missing', 'No error of the token file\'s validator holds a value from the file']) assert.ok(fields.includes(s), s);
  const repos = text.split(/\r?\n/).find((l) => l.startsWith('| `repositories.json` |'));
  assert.ok(repos.includes('cc-router\'s agent') && !repos.includes('the loop part'), repos);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL after Step 1 with "the Paths section names github-identity.json"

- [ ] **Step 3: Edit `docs/engine-files.md`**:
  - `## Paths`: change the `repositories.json` row's Read-by cell to "the loop; cc-router's agent, which asks the hub for a token for each listed repository". Add rows (after `repositories.json`): `` `github-identity.json` `` — "In the engine's folder; the identity the maintainer chose, `{v, source, chosenAt}`. No file means the keychain" — written by the engine, read by the engine and cc-router's agent; `` `github-tokens/{host}/{owner}/{name}.json` `` — "In the engine's folder, under the agent's own `github-tokens/` (0700); one token file per repository, the hub's answer as it came, readable by the user alone (0600)" — written by cc-router's agent, read by the engine; `` `github-tokens/report.json` `` — "Beside the token files; the agent's report, rewritten every pass" — written by cc-router's agent, read by the engine.
  - `## Required fields`, after the new lines: the field rules — "A time (`chosenAt`, `expiresAt`, `writtenAt`, `since`, `at`) is a string in ISO 8601 with a time zone; anything else fails. A report entry needs `state`, `since` and `at`, whatever its state; `refused` needs `status` and `error` besides, and `githubStatus` (a number) may stand beside them. `error` is the hub's own code, any string. `repositories.json` is an array whose every entry is `owner/name`; the engine's own reader of it is not this strict. The token file's `permissions` may name any permission: the engine refuses a file that carries one beyond Engine permissions and uses one that lacks one, a rule of the reader built from that set, not of the shape. The values of a `waiting` event's `agent` are the four report states as the report had them at the time of the wait, plus two the engine sets itself — `no-entry`: a report written in the last 3 minutes that does not name the repository; `silent`: a report that is older than that or missing. No error of the token file's validator holds a value from the file: an error names the field and what was expected."
  - `## Versions and change`, a bullet: "`githubIdentity`, `githubToken`, `githubTokenReport` and `repositories` follow these rules: a reader accepts any integer `v` of at least 1, including one larger than it knows; a shape only gains fields, and every validator accepts unknown extra fields; a known field keeps its type and meaning, so a change of type or meaning is a new field, never the old name under a new `v`. Three of the four are written by the other two repositories and decided here; a shape one of them cannot meet is changed here first, in a release, and copied from it. The release that first carries these four examples is the named release: its release note lists them, and the hub and the agent write that release's tag and each file's git blob beside their copy, as they do for the event examples. Until it exists, the storyboard's examples are the copy."

- [ ] **Step 4: Run tests and the frozen-fixture check**

Run: `node --test tests/bin-lib/engine/`
Expected: PASS

Run: `git diff --stat origin/main -- tests/fixtures/engine/release-1`
Expected: no output (AC10.1). Control, recorded at authoring: `git diff --stat c04c5fbe36~1 c04c5fbe36 -- tests/fixtures/engine/release-1` prints `8 files changed, 67 insertions(+)`, so the command can show a change.

- [ ] **Step 5: Commit** — `Document the engine's hub-credential files — paths, field rules and the change rules`.

- [ ] **Step 6 (controller, not the implementer): name the four examples in the record's release note** — the release note is composed from record #6456's `## Release Note` section, and the deliverable requires it to list the four examples. Replace that section's text with: "Added the file shapes the engine, the Dispatch hub and cc-router's agent share for the engine's hub credential, each with an example and a validator: `github-identity.json`, `github-token.json` (the token file), `github-token-report.json` (the agent's report) and `repositories.json`." Write the full body to a file and `gh issue edit 6456 --body-file {file}`, then read it back once.
