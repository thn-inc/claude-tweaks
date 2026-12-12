# Guarded lists name the same paths (#7011) Implementation Plan

**Goal:** One test names every path factory v7 slice 4 guards and checks that each is matched by both guarded lists, the project card's `guarded` list through the engine's matcher and `merge-sensitive-paths` through the session lane's matcher.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T181635-spec-7011/work/7011-spec.md` (materialized from GitHub issue #7011)

---

### Task 1: Add the "every path this order guards is on both lists" test and guard the test file on both lists

**Files:**
- Modify: `.claude-tweaks/project-card.yml`
- Modify: `.claude-tweaks/policy.yml`
- Test: `tests/bin-lib/engine/project-card.test.js`

Design notes (decided at build; follow them):
- Require `matchesAny` from `plugin/bin/lib/engine/paths.js` beside the existing `isSensitivePath` require.
- `ORDER_GUARDED` sits right after `GUARDED`: `.claude-tweaks/policy.yml`, `.claude-tweaks/project-card.yml`, `tests/sandbox-refused-suites.txt`, `tests/loopback-suites.txt`, `tests/bin-lib/engine/project-card.test.js`, `plugin/engine/scored.json`, `plugin/engine/bar.json`, `plugin/engine/baseline-medium.json`, `plugin/engine/limits.json` (strings; the files need not exist). Give each a short comment naming the part that owns it, where one does.
- A pure helper `offLists(paths, guarded, sensitive)` returns one message per path that misses a list: `{p} is not matched by the card's guarded list`, `{p} is not matched by merge-sensitive-paths`, or, when it misses both, `{p} is on neither list: not matched by the card's guarded list nor by merge-sensitive-paths`. It uses `matchesAny(p, guarded)` and `isSensitivePath(p, sensitive)`, never string equality.
- Let `readSensitive` take the policy text as an optional argument (default: the real file) so a test can read a modified copy through `resolveBlastRadiusConfig`, exactly as it reads the real one.
- The walking case lists every file under `plugin/engine/` on disk (recursive `fs.readdirSync`, paths in git's `/` form relative to the repo root), asserts the list is non-empty, and feeds it to `offLists`.

- [ ] **Step 1: Failing test.** In `tests/bin-lib/engine/project-card.test.js` add:
  - `test('every path this order guards is on both lists', ...)`: `offLists(ORDER_GUARDED, card.guarded, out.mergeSensitivePaths)` deep-equals `[]`. Its second case, as its own test whose title starts with the same words (`every path this order guards is on both lists: every file under plugin/engine/ on disk`), runs the walking check against both lists.
  - The control: `offLists(['docs/hooks.md'], ...)` returns exactly one message, and that message names both lists ("on neither list").
  - Copy cases (they prove the test can go red): (a) the policy text with `plugin/engine/**, ` removed from `merge-sensitive-paths` makes `offLists(ORDER_GUARDED, ...)` report `plugin/engine/scored.json`, `plugin/engine/bar.json` and `plugin/engine/baseline-medium.json` as `not matched by merge-sensitive-paths`, and makes `listsAgree(card.guarded, copy)` report `plugin/engine/** is guarded but not in merge-sensitive-paths`. (b) `plugin/engine/**` narrowed to `plugin/engine/briefs/**` on both lists makes the walking check report `plugin/engine/process.json`.
  - `matchesAny('tests/bin-lib/engine/project-card.test.js', card.guarded)` and `isSensitivePath('tests/bin-lib/engine/project-card.test.js', out.mergeSensitivePaths)` are both true.
  - Add `'tests/bin-lib/engine/project-card.test.js'` to `GUARDED` right after `'tests/bin-lib/engine/scored-stamp.test.js'`, and update that test's title to name the test that keeps the lists equal.
  - Append `: the order's "the two lists differ" test` to the existing AC2.1 agreement test's title. Keep its body and the messages of `listsAgree` unchanged.
  Run `node --test tests/bin-lib/engine/project-card.test.js`. The new path is not yet on either list, so the GUARDED pin, the project-card.test.js matcher assertion and the ORDER_GUARDED test fail (red).
- [ ] **Step 2: Implement.**
  - In `.claude-tweaks/project-card.yml`, add `  - tests/bin-lib/engine/project-card.test.js` (with a short trailing comment in the file's style) right after the `scored-stamp.test.js` entry. Extend the comment on the `guarded:` line so it names the test: `tests/bin-lib/engine/project-card.test.js fails when the two differ`.
  - In `.claude-tweaks/policy.yml`, insert `tests/bin-lib/engine/project-card.test.js` into the one-line `merge-sensitive-paths` value right after `tests/bin-lib/engine/scored-stamp.test.js`. Extend the comment line above it with the same naming of the test.
  - Change nothing else in either file: no other key, value or comment.
- [ ] **Step 3: Run** `node --test tests/bin-lib/engine/project-card.test.js`. PASS, and the output names "every path this order guards is on both lists". Then run `node --test tests/bin-lib/engine/scored-stamp.test.js`. PASS.
- [ ] **Step 4: Commit.** One commit: `Add the guarded-paths test for the order's paths — both lists guard project-card.test.js (refs #7011)`.

---

## Self-review

- **Spec coverage:** Deliverables 1-5 → Steps 1-2 (`ORDER_GUARDED`, the walking case, the control, the agreement test's title, the comments, the new guarded path on both lists, `GUARDED` and `ORDER_GUARDED`). Deliverable 6 is a rule for later parts, carried by the comment on `ORDER_GUARDED`. ACs 1-8 → Step 1's assertions plus Step 3's run. AC4's grep prints two lines per file (the comment and the guarded entry): see the record correction in the PR body.
- **Placeholders:** none.
