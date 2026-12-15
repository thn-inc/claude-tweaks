# Session door believes write-access given-back comments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The session queue's door reads a given-back record as the session lane's by believing a given-back comment whose author has write access to the repository (#7116, maintainer decision option (a)).

**Architecture:** `pulls.comments` also returns the comment's GitHub App (`performed_via_github_app`). `admin-labels.js` gains a write-access predicate over a comment, built on its own `cachedPermission` (the label-actor permission read and its shared `permissions` map). `door.js`'s `readGivenBackComment` picks its trust rule by client: a client that declares `knowsEngine: false` (the session's `door-github.js`) gets the write-access predicate; every other client (the engine's `claim.js`) keeps `engineMatcher`.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-15T054004-spec-7116/work/7116-spec.md`

Scope keywords: readGivenBackComment, knowsEngine

## Global Constraints

- Decision (spec Deliverables, verbatim): "the session's door believes a given-back comment only when its author has write access to the repository. Comments from any other author are ignored. The engine's own client keeps its `engineMatcher` rule unchanged."
- Write access for a `User`: the collaborator-permission read answers `write`, `maintain` or `admin`. `triage`, `read` and `none` do not count.
- Write access for a `Bot`: `performed_via_github_app` names an App whose `slug` is the author's login without `[bot]` and whose `permissions.contents` is `write`.
- A `User` whose permission reads null fails the read with a `GithubError` naming the login; only marker comments ask for a permission.
- `engine-door-marks` (verbatim): "A failed or unclear read throws (`GithubError`, `unreadableError`, `DoorSetupError`) or is reported as unreadable; it never counts as no size, the line off or no stamp." and "Insert it in place; never reorder the marks around it (the header calls the order a contract)." — this change adds no mark and no reason; `MARKS`, `CARRY`, `REASONS` stay untouched.
- `engine-label-reads` (verbatim): "Pass one `permissions` Map across issues in a pass so a login is asked once."
- `engine-github-call-naming` (verbatim): "a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`." and "The \"no file of the engine compares an actor with the engine's login by itself\" test fails on `=== me`, `=== viewerLogin(...)` or `=== github.login()` on either side of the operator in any engine file but claim.js." — the Bot clause compares the login with the comment's own App slug, never with the engine's login. No new GitHub call is added: the permission read is `pulls.permissionOf`'s existing `'read a commenter\'s permission'` call, so `CALL_PERMISSIONS` and the identity proof's roster are unchanged.
- `engine-output-path-scrubbing`: error and verdict text carries a login and a slug only, never a path on this machine; the repository is public.
- Scope: touch only what the tasks name (CLAUDE.md Working Approach).

## Review Focus

1. A newer marker comment from an untrusted author must not hide an older one from a trusted author — the newest *believed* comment counts (Task 2, test `a newer untrusted marker does not hide an older believed one`).
2. A `User` permission read that fails must not read as "no write access" (that would silently send the record to the engine) — it throws (Task 2, AC4.1 test).
3. A `Bot` login spelled `name[bot]` vs an App slug `name`: the comparison strips one trailing `[bot]` only (Task 2, slug-mismatch rows).
4. Non-marker comments by people (the common case on every issue) must cost no permission read (Task 2, AC5.1 test).
5. The engine's own client must be unaffected — a client with no `knowsEngine` field behaves exactly as before (Task 2, AC8.1 test plus the unchanged existing given-back tests).

---

### Task 1: `pulls.comments` returns the comment's App

**Role:** transcription

**Files:**
- Modify: `plugin/bin/lib/engine/pulls.js` (`comments`)
- Test: `tests/bin-lib/engine/pulls.test.js`

**Interfaces:**
- Produces: each `pulls.comments(github, slug, n, opts)` row is `{ id, login, type, body, createdAt, updatedAt, app }`, `app` = `{ slug: string, permissions: object }` when `performed_via_github_app` is an object with a non-empty string `slug` and an object `permissions`, else `null`.

- [ ] **Step 1: Write the failing test** — in `tests/bin-lib/engine/pulls.test.js`, update the existing `'comments returns only ids after the given one, in id order'` expectation to carry `app: null` on both rows, and add:

```js
test('AC9.1 AC9.2: comments returns the comment\'s App from performed_via_github_app, null otherwise', () => {
  const gh = fake(good(ndjson([
    { id: 1, user: { login: 'hub[bot]', type: 'Bot' }, body: 'a', performed_via_github_app: { slug: 'hub', permissions: { contents: 'write', issues: 'write' } } },
    { id: 2, user: { login: 'maint', type: 'User' }, body: 'b' },
    { id: 3, user: { login: 'x[bot]', type: 'Bot' }, body: 'c', performed_via_github_app: { slug: '', permissions: {} } },
    { id: 4, user: { login: 'y[bot]', type: 'Bot' }, body: 'd', performed_via_github_app: { slug: 'y' } },
  ])));
  assert.deepStrictEqual(pulls.comments(gh, SLUG, 7).map((c) => c.app), [
    { slug: 'hub', permissions: { contents: 'write', issues: 'write' } }, null, null, null,
  ]);
});
```

- [ ] **Step 2: Run it to verify it fails**
Run: `node --test --test-name-pattern "comments" tests/bin-lib/engine/pulls.test.js`
Expected: FAIL (rows carry no `app`)

- [ ] **Step 3: Implement** — add this module-local function above `comments`, add `app: appOf(c.performed_via_github_app),` after `updatedAt` in `comments`'s `.map`, and name `app` in the function's header comment:

```js
// The GitHub App a comment was posted through (performed_via_github_app) -> { slug, permissions } | null.
const appOf = (a) => (a && typeof a === 'object' && typeof a.slug === 'string' && a.slug !== '' && a.permissions && typeof a.permissions === 'object'
  ? { slug: a.slug, permissions: a.permissions }
  : null);
```

- [ ] **Step 4: Run the engine suites that read comments**
Run: `node --test tests/bin-lib/engine/pulls.test.js tests/bin-lib/engine/give-back.test.js tests/bin-lib/engine/end.test.js tests/bin-lib/engine/settings.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/engine/pulls.js tests/bin-lib/engine/pulls.test.js`, message `Return the comment's App from pulls.comments — the session door's Bot write-access read (#7116)`

### Task 2: The session door believes write-access given-back comments

**Role:** integration
**Review risk:** high

Proof(auth): Task 2's door tests pin the trust rule both ways — a `User` with `write`/`maintain`/`admin` and a `Bot` whose `performed_via_github_app.slug` matches its login with `permissions.contents: 'write'` are believed; `triage`/`read`/`none`, a Bot with no app, a mismatched slug or non-write contents are ignored; an unreadable User permission throws (fails closed, never believed). Task 2 also pins that the engine client (no `knowsEngine: false`) still believes only `engineMatcher`'s login.

**Files:**
- Modify: `plugin/bin/lib/engine/admin-labels.js` (new export `commentWriteAccess`)
- Modify: `plugin/bin/lib/engine/door.js` (`readGivenBackComment`, its `gatherDoor` call, the header and `lib()`)
- Modify: `plugin/bin/lib/dispatch/door-github.js` (client gains `knowsEngine: false`; header comment)
- Modify: `tests/bin-lib/engine/door-world.js` (comment rows take optional `type` and `app`)
- Test: `tests/bin-lib/engine/door.test.js`
- Test: `tests/bin-lib/dispatch/door-github.test.js`
- Test: `tests/bin-lib/engine/admin-labels.test.js`

**Interfaces:**
- Consumes: Task 1's `app` field on comment rows.
- Produces: `commentWriteAccess({ github, slug, number, permissions = new Map() }) -> (comment) => boolean` in `admin-labels.js`. Rules: `comment.type === 'Bot'` → true iff `comment.app` is non-null, `comment.login` is a string whose one trailing `[bot]` stripped equals `comment.app.slug`, and `comment.app.permissions.contents === 'write'`; `comment.type === 'User'` with a non-empty login → `cachedPermission(github, slug, permissions)(login)`: `'admin' | 'maintain' | 'write'` → true, `null` → throw `new GithubError(\`the given-back comment of ${slug}#${number}\`, \`the commenter's permission could not be read (${oneLine(String(login))})\`)`, anything else → false; any other type → false.
- Produces: `readGivenBackComment(github, slug, number, permissions = new Map())` → `{ id, body, at } | null`: keeps the marker filter first (`markerNeed(lastLine(c.body), repoName, number) !== null`), walks marker comments newest id first, returns the first the trust predicate accepts. Trust predicate: `github.knowsEngine === false` → `commentWriteAccess({ github, slug, number, permissions })`; otherwise `(c) => isMine(c.login)` with `isMine = engineMatcher(github, slug)` made once before the loop.
- Produces: `createDoorGithub(...)` returns a client with `knowsEngine: false` beside its existing fields; `isEngine` / `engineMatcher` stay `false` (they also serve edit-left and the label states).

- [ ] **Step 1: Extend door-world's comment fake** — in `tests/bin-lib/engine/door-world.js`, a comment row may carry `type` (default `'Bot'`) and `app` (default absent); the served JSON uses `user: { login, type: c.type || 'Bot' }` and adds `performed_via_github_app: c.app` when `c.app` is set. Update the row comment. Existing tests are unchanged by the defaults.

- [ ] **Step 2: Write the failing tests** in `tests/bin-lib/engine/door.test.js`, after the mark 6 block, using a session world: `const sessionWorld = (opts) => { const w = world(opts); w.github.knowsEngine = false; w.github.engineMatcher = () => () => false; w.github.isEngine = () => false; return w; };` and `note` / `seen` / `read` / `GB` as already defined. Permission reads are counted per login from `w.apiCalls` (the label-actor read of `build-admin` is always there, so never compare totals).

```js
test('AC1.1: the session door believes a marker comment by a User with write, maintain or admin', () => {
  for (const p of ['write', 'maintain', 'admin']) {
    const w = note(sessionWorld({ permissions: { 'build-admin': 'admin', maint: p } }), GB(), { login: 'maint', type: 'User' });
    assert.deepStrictEqual(seen(w), ['session', 'given-back'], p);
  }
});
test('AC2.1: a marker comment by a User with triage, read or none is ignored', () => {
  for (const p of ['triage', 'read', 'none']) {
    const w = note(sessionWorld({ permissions: { 'build-admin': 'admin', drive: p } }), GB(), { login: 'drive', type: 'User' });
    assert.strictEqual(read(w).givenBack, null, p);
    assert.deepStrictEqual(seen(w), ['engine', 'small'], p);
  }
});
test('AC3.1 AC3.2: a Bot is believed only with its own App holding contents: write', () => {
  const app = (slug, contents) => ({ slug, permissions: { contents, issues: 'write' } });
  const believed = note(sessionWorld(), GB(), { login: 'hub[bot]', type: 'Bot', app: app('hub', 'write') });
  assert.deepStrictEqual(seen(believed), ['session', 'given-back']);
  for (const [name, o] of [['no app', {}], ['another slug', { app: app('other', 'write') }], ['contents read', { app: app('hub', 'read') }], ['no contents', { app: { slug: 'hub', permissions: {} } }]]) {
    assert.strictEqual(read(note(sessionWorld(), GB(), { login: 'hub[bot]', type: 'Bot', ...o })).givenBack, null, name);
  }
  assert.strictEqual(believed.apiCalls.filter((a) => /collaborators\/hub/.test(a[0])).length, 0, 'a Bot asks for no collaborator permission');
});
test('AC4.1: a marker comment by a User whose permission cannot be read throws a GithubError naming the login', () => {
  const w = note(sessionWorld({ permissions: { 'build-admin': 'admin', ghost: 'down' } }), GB(), { login: 'ghost', type: 'User' });
  assert.throws(() => read(w), (e) => e instanceof GithubError && /given-back comment of acme\/widgets#7/.test(e.message) && /ghost/.test(e.message));
});
test('AC5.1: comments without the marker ask for no permission', () => {
  const w = sessionWorld({ permissions: { 'build-admin': 'admin', a: 'down', b: 'down', c: 'down' } });
  for (const login of ['a', 'b', 'c']) w.comments.push({ number: 7, id: 500 + w.comments.length, login, type: 'User', body: 'just a remark' });
  assert.strictEqual(read(w).givenBack, null);
  assert.strictEqual(w.apiCalls.filter((a) => /collaborators\/(a|b|c)\/permission$/.test(a[0])).length, 0);
});
test('AC6.1: one permission read serves a login that labels and comments, across records in one permissions map', () => {
  const w = note(sessionWorld(), GB(), { login: 'build-admin', type: 'User' }); // build-admin granted auto:build and wrote the marker
  w.issues.set(8, goodIssue({ number: 8 }));
  w.comments.push({ number: 8, id: 900, login: 'build-admin', type: 'User', body: \`x\n\n${GB('network', 'widgets', 8)}\` });
  const permissions = new Map();
  for (const n of [7, 8]) door.readDoorFacts({ github: w.github, slug: SLUG, number: n, permissions, host: HOST, now: NOW });
  assert.strictEqual(w.apiCalls.filter((a) => /collaborators\/build-admin\/permission$/.test(a[0])).length, 1);
});
test('a newer untrusted marker does not hide an older believed one', () => {
  const w = note(note(sessionWorld({ permissions: { 'build-admin': 'admin', maint: 'write', drive: 'read' } }), GB(), { login: 'maint', type: 'User', id: 100 }), GB(), { login: 'drive', type: 'User', id: 200 });
  assert.strictEqual(read(w).givenBack.id, 100);
});
test('AC8.1: a client without knowsEngine: false still believes only its engineMatcher', () => {
  const w = note(world({ permissions: { 'build-admin': 'admin', maint: 'admin' } }), GB(), { login: 'maint', type: 'User' });
  assert.strictEqual(read(w).givenBack, null);
  assert.deepStrictEqual(seen(note(world(), GB())), ['session', 'given-back']);
});
```

Adapt helper names to the file's own (`read`, `seen`, `note`, `world`, `goodIssue`, `door`, `SLUG`, `HOST`, `NOW`, `GithubError` are already in scope there; check `read`'s own arguments before using `door.readDoorFacts` directly). In `tests/bin-lib/dispatch/door-github.test.js`, extend the `'isEngine and engineMatcher answer false'` test to assert `c.knowsEngine === false`. In `tests/bin-lib/engine/admin-labels.test.js`, add a unit test of `commentWriteAccess` for: a `'Mannequin'` type → false; a `User` with an empty login → false and no permission read; a `Bot` login `hub[bot][bot]` against slug `hub[bot]` → true (one `[bot]` stripped).

- [ ] **Step 3: Run them to verify they fail**
Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/dispatch/door-github.test.js tests/bin-lib/engine/admin-labels.test.js`
Expected: FAIL — AC1.1, AC3.1, AC4.1 and the newer-untrusted test fail (the session client believes nothing); `commentWriteAccess` is not a function; `knowsEngine` is undefined.

- [ ] **Step 4: Implement** per Interfaces: `commentWriteAccess` in `admin-labels.js` (exported; `GithubError` and `oneLine` are already imported there or come from `./claim` / `./files`); `readGivenBackComment` and its `gatherDoor` call (`readGivenBackComment(github, slug, number, permissions)`) in `door.js`, with `commentWriteAccess` added to `lib()` and the door header's `facts` bullet naming the session rule in one clause; `knowsEngine: false` on `door-github.js`'s returned client with its comment saying why (the session cannot know the engine's login; the door then believes a given-back comment from an author with write access).

- [ ] **Step 5: Run the door, dispatch and engine-scan suites**
Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/dispatch/door-github.test.js tests/bin-lib/engine/admin-labels.test.js tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/grant-reads.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/admit.test.js`
Expected: PASS

- [ ] **Step 6: Commit** — the six files, message `Believe a write-access given-back comment at the session door — maintainer option (a) (#7116)`

### Task 3: The queue pull leaves a given-back small record to the session lane

**Role:** integration

**Files:**
- Test: `tests/bin-lib/dispatch/queue-pull.test.js` (`fakeDoorGh` takes `commentsOf` and `permissionOf`; one new test)

Waived `plugin/bin/lib/dispatch/engine-small.js`: read only — Step 1 confirms `doorReader` already hands one `permissions` Map to every record of a pull; no change.
Waived `tests/bin-lib/dispatch/queue-pull-fixtures.js`: the end-to-end door fake (`fakeDoorGh`) lives in `queue-pull.test.js`; the parity fixtures serve no given-back case.

**Interfaces:**
- Consumes: Task 2's session rule through the real `engineSmall.doorReader({ gh, proc, now })`.

- [ ] **Step 1: Read `doorReader`** in `plugin/bin/lib/dispatch/engine-small.js` and confirm the shared `permissions` Map; if it is not shared, stop and report.

- [ ] **Step 2: Write the test** — extend `fakeDoorGh` with `commentsOf = () => ''` (the `/issues/\d+/comments$` route returns `commentsOf(number)`) and `permissionOf = (login) => (login === 'build-admin' ? 'admin' : null)` (a `/collaborators/{login}/permission$` route answering `{ permission }`, or a 404 when null). Then:

```js
test('AC7.1: with engine-takes-small on, a small record given back by a write-access author gets no engine-small entry', () => {
  const marker = '<!-- engine-given-back widgets#9101 network -->';
  const { gh } = fakeDoorGh({
    commentsOf: (n) => (n === 9101 ? \`${JSON.stringify({ id: 1, user: { login: 'maint', type: 'User' }, body: \`given back\n\n${marker}\`, created_at: '2026-12-05T09:00:00Z', updated_at: '2026-12-05T09:00:00Z' })}\n\` : ''),
    permissionOf: (login) => ({ 'build-admin': 'admin', maint: 'write' })[login] || null,
  });
  const reader = withoutIdentityCache(() => engineSmall.doorReader({ gh, proc: PROC, now: () => doorWorld.NOW }));
  const r = engineSmallPull({ groups: FIVE_GROUPS.slice(0, 1), reader });
  assert.deepEqual(entriesOf(r, 'engine-small'), []);
  assert.equal(r.stderr, '');
});
```

And the unread half of AC4.1:

```js
test('AC4.1: a given-back marker whose author\'s permission cannot be read leaves the record unread', () => {
  const marker = '<!-- engine-given-back widgets#9101 network -->';
  const { gh } = fakeDoorGh({
    commentsOf: (n) => (n === 9101 ? `${JSON.stringify({ id: 1, user: { login: 'ghost', type: 'User' }, body: `given back\n\n${marker}`, created_at: '2026-12-05T09:00:00Z', updated_at: '2026-12-05T09:00:00Z' })}\n` : ''),
    permissionOf: (login) => ({ 'build-admin': 'admin' })[login] || null,
  });
  const reader = withoutIdentityCache(() => engineSmall.doorReader({ gh, proc: PROC, now: () => doorWorld.NOW }));
  const r = engineSmallPull({ groups: FIVE_GROUPS.slice(0, 1), reader });
  assert.deepEqual(entriesOf(r, 'engine-small'), [waitsEntry(9101, 'unread')]);
  assert.deepEqual(r.errs, [UNREAD_WARNING(1)]);
});
```

- [ ] **Step 3: Run it**
Run: `node --test --test-name-pattern "AC7.1: with engine-takes-small on|AC4.1: a given-back marker" tests/bin-lib/dispatch/queue-pull.test.js`
Expected: PASS with Task 2 in place. Revert `door-github.js`'s `knowsEngine: false` locally, re-run, and confirm it FAILS with an `engine-small` entry for 9101 (the discrimination check); restore it.

- [ ] **Step 4: Run the whole queue-pull and engine-small suites**
Run: `node --test tests/bin-lib/dispatch/queue-pull.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `git add tests/bin-lib/dispatch/queue-pull.test.js`, message `Pin the queue pull leaving a given-back small record to the session lane (#7116)`
