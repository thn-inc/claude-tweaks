# Engine token file mode check on Windows (#6560) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop `identity.tokenFor` refusing every GitHub token file on Windows, where Node synthesizes POSIX mode bits.

**Architecture:** `tokenFor` takes a `platform` option, defaulting to `process.platform`, and runs its `stat.mode & 0o077` check only when `platform !== 'win32'`. No caller passes it. A new unit test pins both outcomes on a `0o644` file.

**Tech Stack:** Node 18+, `node:test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T170824-spec-6560/work/6560-spec.md` (record #6560)

## Global Constraints

- Do not thread `createGithub`'s injected `platform` (`plugin/bin/lib/engine/claim.js`) into `tokenFor`: `tests/bin-lib/engine/engine-world.js` injects `platform: 'darwin'` on every host.
- Keep the existing `WIN` skips on the mode rows (`AC3.5` in `tests/bin-lib/engine/identity.test.js`, `fault: other users can read it` in `tests/bin-lib/engine/status.test.js`) unchanged.
- No caller of `tokenFor` changes (`status.js`, `run-item.js`, `claim.js`, `loop.js`, `identity.js`'s own `awaitToken`).
- `docs/engine-setup.md:31` ("is readable by others") needs no change: the engine reads a token on macOS only. The behavior-change prose sweep found no other live prose.

## Review Focus

- A token file that is both world-readable and malformed on win32 must still get the parse refusal, not be accepted: the mode skip must fall through to the remaining checks, never return early.
- Off win32, an explicitly passed `platform: 'linux'` still runs the mode check (only `'win32'` skips it).
- A caller passing no options at all (`tokenFor(dir)`) keeps working, since the options object defaults to `{}`.

---

### Task 1: `tokenFor` skips the mode check on win32

**Files:**
- Modify: `plugin/bin/lib/engine/identity.js` (`tokenFor`, the `stat.mode & 0o077` line)
- Test: `tests/bin-lib/engine/identity.test.js` (new test after the `AC3.1 … AC3.8` closed-rule test)

**Interfaces:**
- Produces: `tokenFor(dir, { host, slug, now, platform = process.platform } = {})`, with the return shape unchanged.

Proof(auth): Step 1's test shows the relaxation is confined to `platform === 'win32'` (the same `0o644` file is refused with `platform: 'darwin'` and `platform: 'linux'`), and that a world-readable malformed file on win32 is still refused by the parse check. The existing `AC3.5` row keeps the POSIX refusal with no `platform` passed, and Step 4's revert turns the new test red.

- [ ] **Step 1: Write the failing test**

Add after the closed-rule test, using the file's own `hubDir`, `writeToken`, `ask`, `TOKEN` and `REPO`:

```js
test('AC2.1, AC2.2: on win32 a 0o644 token file is used, its mode bits say nothing; off win32 the same file is refused for its mode', () => {
  const dir = hubDir();
  writeToken(dir, undefined, { mode: 0o644 });
  const win = ask(dir, { platform: 'win32' });
  assert.strictEqual(win.none, undefined, win.none && win.none.text);
  assert.strictEqual(win.token, TOKEN);
  assert.strictEqual(win.login, 'example-app[bot]');
  for (const platform of ['darwin', 'linux']) {
    const r = ask(dir, { platform });
    assert.strictEqual(r.none.reason, 'mode', platform);
    assert.strictEqual(r.none.text, `the GitHub token file for ${REPO} cannot be used: other users can read it. cc-router's agent replaces it on its next pass.`);
  }
  // the skip falls through to the other checks: a world-readable file that does not parse is still refused on win32
  writeToken(dir, null, { mode: 0o644, text: '{' });
  assert.strictEqual(ask(dir, { platform: 'win32' }).none.reason, 'unparseable');
});
```

It needs no `WIN` skip: on a Windows host every writable file reads `0o666`, so the darwin and linux halves still refuse and the win32 half still accepts.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test --test-name-pattern "AC2.1, AC2.2" tests/bin-lib/engine/identity.test.js`
Expected: FAIL. The win32 half gets `none.reason === 'mode'` because `platform` is ignored.

- [ ] **Step 3: Implement**

In `plugin/bin/lib/engine/identity.js`, change the signature to `function tokenFor(dir, { host, slug, now, platform = process.platform } = {})` and guard the mode line with `platform !== 'win32' &&`. Add a one-line comment above it saying why: on win32 Node synthesizes mode bits from the read-only attribute, so they say nothing about other users. The engine uses a token on macOS only. Change nothing else.

- [ ] **Step 4: Run the tests and confirm they pass, then prove the guard by reverting**

Run: `node --test tests/bin-lib/engine/identity.test.js`
Expected: PASS (the `AC3.5 mode` row still passes with no `platform`, covering AC1.1).

Then temporarily remove `platform !== 'win32' &&` and re-run the same command. Expected: the `AC2.1, AC2.2` test FAILS (covering AC2.3). Restore the guard and re-run. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/identity.js tests/bin-lib/engine/identity.test.js
git commit -m "Skip the token file mode check on Windows — Node synthesizes mode bits there" -m "refs #6560"
```

---

## Spec coverage

| AC clause | Covered by |
|---|---|
| AC1.1 | Step 4 (existing `AC3.5 mode` row, unchanged and green) |
| AC2.1, AC2.2 | Step 1's test `AC2.1, AC2.2: …` |
| AC2.3 | Step 4's revert check |

Waived AC3.1: verified at Common Step 5 with the scratch Windows-modes preload (`SIM_WIN_LINES=status.test.js:819 node --require <preload> --test tests/bin-lib/engine/status.test.js`, 0 failures expected). The preload is a scratch check by the spec's own Technical Approach, not a committed test.
Waived AC4.1: proved after push by a `workflow_dispatch` run of `.github/workflows/windows-regression.yml` on the PR branch, not by a test step.
Waived AC5.1: covered by Common Step 5's `npm test` verification run.
