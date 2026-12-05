# Resume Line With a Repository-Relative Run Dir Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pr-first PR body's `### Resume` line names the run dir as `.claude-tweaks/pipelines/{run-id}` instead of the machine's absolute path, and the two readers resolve that relative form against the main checkout, so it resumes from any cwd.

**Architecture:** The composer normalizes, because every caller goes through it. The leak's caller is `pr-early-open.js:106`, which passes its absolute `--run` value on every pr-first run. `compose-pr-body.js:78` passes `--run-dir` through unchanged. A raw formatter (`formatResumeLine`) stays separate from the normalizing composer (`composeResumeLine`), so parser tests can still build hostile untrusted lines. `resumeVerdict` takes an injected main-checkout root and returns an absolute `runDir` plus a `resume` command built from it. The two CLIs inject the root through a new `checkoutRoot` dependency. The parser keeps accepting the absolute form (expand-contract), with a recorded removal condition.

**Tech Stack:** Node 18+ CommonJS, `node:test`, run through `tools/run-tests.js`.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T111855-record-6421/work/6421-spec.md`. Folded-in #6510 additions are in #6421's comment 7436492140.

## Global Constraints

- A composed PR body contains no part of the run dir's path above `.claude-tweaks/` (spec AC1).
- The Resume reader returns the same absolute run dir for the relative form, resolved against the main checkout, as it does today for the absolute form, including from a linked worktree (spec AC2).
- An existing body with the old absolute Resume line still parses (spec AC3).
- From #6510: `composeResumeLine` with an absolute path under the repository root yields `PIPELINE_RUN_DIR=".claude-tweaks/pipelines/<id>"`, and a test pins it. The parser keeps accepting both forms.
- The repo is public, so no real local paths go in committed text. Test fixtures use neutral paths such as `/home/someone/repo` and `/repo`.
- Commit style: `{Verb} {what} — {detail}`, ending with the line `Claude-Session: https://claude.ai/code/session_019fFofUwcjvJmuSXXKgFBTf`.
- Run tests with `node tools/run-tests.js <files>` (= `npm test -- <files>`), never a bare `node --test` from a script.

Waived plugin/bin/lib/flow/pr-early-open.js: the build only reads it. It is the traced caller that passes its absolute `--run` value, and the fix normalizes in `composeResumeLine`, which every caller goes through, so this file needs no change. Its existing suite (`tests/bin-lib/flow/pr-early-open.test.js`) runs in Task 1's affected set.

## Review Focus

1. **A root that is not paste-safe:** a main-checkout root holding a character outside `RESUME_LINE_RE`'s dir class (`$`, a backtick, `"`, `!`, or a Windows backslash). `resume` must then be the body's own line verbatim, never a command built from the unsafe root. `runDir` is still resolved. This is pinned in Task 1.
2. **Windows separators in the composer's input:** `C:\repo\.claude-tweaks\pipelines\<id>` must normalize to `.claude-tweaks/pipelines/<id>` with forward slashes. Pinned in Task 1.
3. **A sub-run dir:** `/repo/.claude-tweaks/pipelines/<parent>/spec-<n>` keeps its tail. It normalizes to `.claude-tweaks/pipelines/<parent>/spec-<n>`. Pinned in Task 1.
4. **No main checkout resolves** (the CLI runs outside a repository, so `checkoutRoot()` returns `null`): a relative line still yields `resume` verbatim and `runDir` relative, never a throw. Pinned in Task 2.
5. **A later body rewrite:** `repairPrBody` on a body whose Resume line is relative keeps that line byte-for-byte. Pinned in Task 1.
6. **An absolute dir with no `.claude-tweaks/pipelines` segment** (a caller passing some other absolute path to `compose-pr-body.js --run-dir`): it would leak. `repoRelativeRunDir` turns any absolute value lacking the segment into `undefined`, so the line carries the `{run-dir}` placeholder, never the path. Pinned in Task 1.
7. **A symlinked main checkout:** AC2.1's "same absolute run dir" means the realpath-resolved dir. A relative line joins `mainCheckoutRoot`'s realpath root, and an absolute line under a symlinked root resolves to that same realpath only when the reader realpaths it. `resumeVerdict` leaves an absolute `runDir` exactly as the body wrote it (unchanged behavior); the AC compares the relative form's resolution with what today's absolute line names on an unsymlinked checkout. Pinned in Task 2's real-process test, which realpaths both sides.

---

### Task 1: Normalize in the composer, resolve in the verdict (`pr-body.js`)

**Role:** integration
**Review risk:** high (decides whether a paste-ready shell command is built from a computed root or the untrusted body line is passed through)

**Files:**
- Modify: `plugin/bin/lib/flow/pr-body.js:54-96` (composer, regex comment, `resumeVerdict`) and its `module.exports`
- Test: `tests/bin-lib/flow/pr-body.test.js`

**Interfaces:**
- Produces:
  - `formatResumeLine({ runDir, target, nextStep }) -> string`. This is today's `composeResumeLine` body, unchanged: it writes `runDir` verbatim, and `'{run-dir}'` when the dir is falsy. It is exported.
  - `repoRelativeRunDir(runDir: string|undefined) -> string|undefined`. When the value contains a `.claude-tweaks` segment followed by a `pipelines` segment, with either separator, it returns the substring from `.claude-tweaks` onward with every `\` turned into `/`. Any other absolute value (`path.isAbsolute` on either platform's rules: a leading `/`, or a `X:` drive) returns `undefined`, so the composer writes the `{run-dir}` placeholder and never the path. Any other value, falsy ones included, comes back unchanged. It is exported.
  - `composeResumeLine({ runDir, target, nextStep })` is `formatResumeLine` with `runDir` passed through `repoRelativeRunDir`. Same name and signature.
  - `resumeVerdict(body, runId, { root } = {})`. The return shape is unchanged. When the parsed `runDir` is not absolute (`path.isAbsolute` is false) and `root` is a non-empty string, `runDir` becomes `path.join(root, runDir)`. `resume` becomes `formatResumeLine({ runDir: <joined, with every \ turned into />, target, nextStep: steps })` only when that rebuilt line passes `parseResumeLine` for `runId` (forward slashes keep a Windows root such as `C:\repo` paste-safe as `C:/repo`). Otherwise `resume` stays the body's own line. An absolute `runDir`, or no `root`, leaves both fields exactly as they are today.

- [ ] **Step 1: Write the failing tests.** In `pr-body.test.js`, change the shared `resume` helper (line ~364) to build with `formatResumeLine`. Every hostile-line parser test must keep testing an arbitrary untrusted line: today the `..`-segment, backslash, dotted-name and space cases would be rewritten by the normalizing composer. Then add:
  - `test('#6421 AC1.1: composePrEarlyBody keeps nothing above .claude-tweaks/')`: compose with `runDir: '/home/someone/repo/.claude-tweaks/pipelines/x'` and `runId: 'x'`. Assert the body does not include `/home/someone`, and does include `` `PIPELINE_RUN_DIR=".claude-tweaks/pipelines/x" ``.
  - `test('#6510: composeResumeLine writes an absolute dir under the repo root relative')`: assert equality with `` `PIPELINE_RUN_DIR=".claude-tweaks/pipelines/${RUN}" /claude-tweaks:flow "#4596" review,polish,wrap-up` ``. Add the Windows input `'C:\\repo\\.claude-tweaks\\pipelines\\' + RUN` (same output), the sub-run input `'/repo/.claude-tweaks/pipelines/P/spec-7'` (yields `.claude-tweaks/pipelines/P/spec-7`), an already-relative input (unchanged), `undefined` (still `{run-dir}`), and the absolute input `'/home/someone/elsewhere/' + RUN` with no `.claude-tweaks/pipelines` segment (yields the `{run-dir}` placeholder; the line does not include `/home/someone`).
  - `test('#6421: a Windows root rebuilds resume with forward slashes')`: `resumeVerdict` on a composed body with `{ root: 'C:\\repo' }` yields a `resume` that includes `PIPELINE_RUN_DIR="C:/repo/.claude-tweaks/pipelines/${RUN}"` and parses with `parseResumeLine`.
  - `test('#6421 AC3.1: round trip — the composed relative line parses; an absolute formatted line still parses')`: `parseResumeLine(composeResumeLine({ runDir: DIR, … }), RUN).runDir === '.claude-tweaks/pipelines/' + RUN`, and `parseResumeLine(formatResumeLine({ runDir: DIR, … }), RUN).runDir === DIR`.
  - `test('#6421 AC2: resumeVerdict resolves a relative dir against root and rebuilds resume from it')`: on a composed body with `{ root: '/repo' }`, `runDir === '/repo/.claude-tweaks/pipelines/' + RUN` and `resume === formatResumeLine({ runDir: '/repo/.claude-tweaks/pipelines/' + RUN, target, nextStep })`. On a body carrying an absolute formatted line under `/repo`, the verdict is the same with or without `root`. With no `root`, the relative verdict is unchanged from what the body says.
  - `test('#6421: an unsafe root resolves runDir but keeps resume verbatim')`: use roots `'/x/$HOME'`, ``'/x/a`b'`` and `'/x/a!b'`. For each, `runDir` is joined, and `resume` equals the body's own relative line.
  - `test('#6421: repairPrBody keeps a relative Resume line byte-for-byte')`: compose a body, run `repairPrBody` on it, and check `resumeLineUnder` before and after.
  - Update the expected values of the existing tests that compare against a composed `DIR` (`resumeLineUnder reads…`, `resumeVerdict: a composed body…`) to the relative form. Do not weaken them.

- [ ] **Step 2: Run them and see them fail.**
  Run: `node tools/run-tests.js tests/bin-lib/flow/pr-body.test.js`
  Expected: FAIL after Step 1. `formatResumeLine` and `repoRelativeRunDir` are not exported, and the composed line is still absolute.

- [ ] **Step 3: Implement** the four Interfaces in `pr-body.js`. `resumeVerdict` requires `path` (`node:path`) and uses `path.join`/`path.isAbsolute` for the platform. Above `RESUME_LINE_RE`, add a comment recording the compatibility path and its removal condition (Don'ts IL-85). It must say that the absolute dir form is still parsed for bodies composed before #6421. It must give the removal condition, which covers runs in flight in every project using the plugin, not only this repository: narrow the dir class to the relative form, in its own record, once two minor releases have shipped since the release carrying #6421 (so no run started on a pre-#6421 release can still be open and resuming) and `gh pr list --state open --search '"PIPELINE_RUN_DIR=\"/" in:body'` finds no open PR in this repository. Extend `composeResumeLine`'s header with one line saying it writes the dir repository-relative, and naming `pr-early-open.js` as the caller that passes an absolute one.

- [ ] **Step 4: Run the tests and see them pass.**
  Run: `node tools/run-tests.js tests/bin-lib/flow/pr-body.test.js`
  Expected: PASS, every test.

- [ ] **Step 5: Commit**
  `git add plugin/bin/lib/flow/pr-body.js tests/bin-lib/flow/pr-body.test.js`
  `git commit -m "Write the Resume line's run dir repository-relative — composeResumeLine normalizes, resumeVerdict resolves against the main checkout"` (plus the trailer)

### Task 2: The two readers inject the main-checkout root

**Role:** integration

**Files:**
- Modify: `plugin/bin/pr-resume-line.js` (`realDeps`, `run`, header comment's output lines)
- Modify: `plugin/bin/stale-claim-pr.js` (`realDeps`, `resumeFields`/`resumeFor`, header comment)
- Test: `tests/pr-resume-line-cli.test.js`, `tests/stale-claim-pr-cli.test.js`

**Interfaces:**
- Consumes: `resumeVerdict(body, runId, { root })` from Task 1.
- Produces: in both CLIs, a dependency `checkoutRoot: () => string|null`, with real value `mainCheckoutRoot(process.cwd())` from `./lib/hooks/worktree-detect`. A thrown error reads as `null`. `pr-resume-line.js` passes `{ root: deps.checkoutRoot() }` to `resumeVerdict`. In `stale-claim-pr.js` there is one seam, not two: `realDeps.pipelinesRoot` is rewritten to derive from `checkoutRoot` (`root ? path.join(root, '.claude-tweaks', 'pipelines') : null`), so `runDirGone` and the resume rebuild always name the same checkout. Its `resumeFields` passes `{ root: deps.checkoutRoot() }`. It is called only on the `--resume` path that reads the body, never on the archived/absent `run-dir-gone` branch.

- [ ] **Step 1: Write the failing tests.**
  - In `pr-resume-line-cli.test.js`, `fakeDeps` gains `checkoutRoot: () => '/repo'`, overridable. Then add:
    - `test('#6421 AC2: a relative Resume line yields the absolute run dir and a resume built from it')`: the verdict's `runDir === '/repo/.claude-tweaks/pipelines/' + RUN`, and `resume === formatResumeLine({ runDir: that, target: '#4659', nextStep: 'review,polish,wrap-up' })`.
    - `test('#6421 AC3.1: an absolute Resume line yields the same verdict as before')`: a body carrying `formatResumeLine({ runDir: DIR, … })` gives `runDir === DIR`.
    - `test('#6421: no main checkout keeps the relative line verbatim')`: with `checkoutRoot: () => null`, `resume` is the body's own line and `runDir` is relative.
  - Rewrite `AC2.1` (line ~46) to build its body from a `formatResumeLine` line with a `!` in the dir, set under `### Resume` by hand. The normalizing composer would now strip the `!` prefix and the test would stop testing the refusal.
  - Add `test('#6421 AC2: the real process resolves the relative line from a linked worktree')`. It creates a temporary repository with one commit and a linked worktree (`git worktree add`), using the hermetic git env from `.claude/skills/git-ground-truth-test-env`. It spawns `pr-resume-line.js` with `cwd` set to the linked worktree on a body holding the relative line. It asserts `runDir === path.join(fs.realpathSync(mainRepo), '.claude-tweaks/pipelines', RUN)`. It then spawns again with `cwd` set to the main repository and asserts the same `runDir`.
  - In `stale-claim-pr-cli.test.js`, the fake deps gain a `checkoutRoot` whose value is the same root the file's existing `pipelinesRoot: () => ROOT` fixtures sit under (`ROOT` is `<root>/.claude-tweaks/pipelines`), so the two fixtures name one checkout. Change the expected `resume` of `'--resume with the composed body yields resume equal to composeResumeLine'` (line ~265) to `formatResumeLine({ runDir: '/repo/.claude-tweaks/pipelines/' + RUN, target: '#4596', nextStep: 'review' })`, and rename the test to match. Add one test proving a body with the absolute formatted line yields that same `resume`.

- [ ] **Step 2: Run them and see them fail.**
  Run: `node tools/run-tests.js tests/pr-resume-line-cli.test.js tests/stale-claim-pr-cli.test.js`
  Expected: FAIL after Step 1. Neither CLI passes a root yet, so `runDir` stays relative.

- [ ] **Step 3: Implement** the Interfaces above in both CLIs. Update each header comment's output description to say `runDir` is absolute when a main checkout resolves.

- [ ] **Step 4: Run the tests and see them pass.**
  Run: `node tools/run-tests.js tests/pr-resume-line-cli.test.js tests/stale-claim-pr-cli.test.js tests/bin-lib/flow/pr-body.test.js`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add plugin/bin/pr-resume-line.js plugin/bin/stale-claim-pr.js tests/pr-resume-line-cli.test.js tests/stale-claim-pr-cli.test.js`
  `git commit -m "Resolve a relative Resume line against the main checkout in pr-resume-line and stale-claim-pr — the same run dir from any cwd"` (plus the trailer)

### Task 3: Adopt a pasted relative `PIPELINE_RUN_DIR` at the main checkout

**Role:** integration
**Review risk:** high (run-dir adoption: a wrong anchor silently adopts another run, IL-127)

**Files:**
- Modify: `plugin/bin/lib/hooks/run-dir-resolve.js:238-271` (Step 1 of `resolve`)
- Modify: `plugin/skills/_shared/run-dir-resolution.md` (the `## Bash snippet (resolution)` block and Resolution order step 1)
- Test: `tests/hooks-run-dir-resolve.test.js`, `tests/pipeline-run-dir-adoption-anchoring.test.js`

**Interfaces:**
- Consumes: the relative Resume line form Task 1 writes (`.claude-tweaks/pipelines/{run-id}`).
- Produces: `resolve(opts)` Step 1 treats a `PIPELINE_RUN_DIR` that is not absolute and whose first path segment is `.claude-tweaks` (either separator) as `path.join(mainRoot, envVal)` before `safeReal`. Every other value behaves exactly as today. The shell snippet does the same before its `cd`: a value matching `.claude-tweaks/*` becomes `"$RUN_ROOT/$RUN_DIR"`.

- [ ] **Step 1: Write the failing tests.**
  - In `tests/hooks-run-dir-resolve.test.js`: `test('#6421: a relative .claude-tweaks/pipelines PIPELINE_RUN_DIR adopts the main checkout run dir from a linked worktree')`. Set up a main checkout holding `.claude-tweaks/pipelines/<run-id>/` and a linked worktree with no shadow copy. Call `resolve` with `cwd` in the worktree and `env.PIPELINE_RUN_DIR = '.claude-tweaks/pipelines/<run-id>'`. Assert it returns the main checkout's run dir (realpath) and does not create or fall through to Step 2's newest match. Add a second case where the worktree does hold a same-named shadow directory: the result is still the main checkout's run dir, not `shadow-env`.
  - In `tests/pipeline-run-dir-adoption-anchoring.test.js`: one case running the extracted shared snippet from the linked worktree with the relative value. It prints the main checkout's run dir.

- [ ] **Step 2: Run them and see them fail.**
  Run: `node tools/run-tests.js tests/hooks-run-dir-resolve.test.js tests/pipeline-run-dir-adoption-anchoring.test.js`
  Expected: FAIL after Step 1. The relative value resolves against the worktree cwd today.

- [ ] **Step 3: Implement** the Interfaces above in `run-dir-resolve.js` and the snippet. Add one sentence to Resolution order step 1 in `run-dir-resolution.md`: a relative `.claude-tweaks/…` value, the form a PR body's Resume line carries since #6421, is anchored at `$RUN_ROOT` before the check, never at the cwd.
  **Size remedy, decided now:** `run-dir-resolution.md` (13,536 bytes) is a source of the composed `review-dispatch` bundle (`plugin/bin/lib/compose-context/phases.js`'s `review-lens` phase, with `subagent-dispatch-core.md`), which measures 52,317 bytes against the 52,500-byte rail. The file's net byte change in this task must be zero or negative. Pay for the new snippet case and sentence by condensing the same file's existing step 1 paragraph (it restates the anchoring rationale that `_shared/pipeline-run-dir.md` owns), never by moving text into a "read X now" split.
  Check: `node "plugin/bin/plan-audit.js" docs/superpowers/plans/2026-12-05-resume-line-relative-run-dir-6421.md --repo-root .` reports `headroom.composedNearCeiling` with `review-dispatch` `max` ≤ 52,317 and no `breaches`.

- [ ] **Step 4: Run the tests and see them pass.**
  Run: `node tools/run-tests.js tests/hooks-run-dir-resolve.test.js tests/pipeline-run-dir-adoption-anchoring.test.js tests/hooks-resolve-run-dir-cli.test.js`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add plugin/bin/lib/hooks/run-dir-resolve.js plugin/skills/_shared/run-dir-resolution.md tests/hooks-run-dir-resolve.test.js tests/pipeline-run-dir-adoption-anchoring.test.js`
  `git commit -m "Anchor a relative PIPELINE_RUN_DIR at the main checkout — a pasted Resume line adopts its own run from a worktree"` (plus the trailer)

### Task 4: Say so where the Resume line is documented

**Role:** integration

**Files:**
- Modify: `plugin/skills/_shared/pr-early-run-lifecycle.md` (the `### Resume` template, ~line 282, and the "For a future caller resolving `{run-id}`/`{target}`" paragraph, ~line 310)
- Modify: `plugin/skills/_shared/github-pr-scan-unsettled-resume.md`, only if it states the line's dir is absolute (read it; change nothing otherwise)

- [ ] **Step 1: Edit.** In the template, the Resume line becomes `` `PIPELINE_RUN_DIR=".claude-tweaks/pipelines/{run-id}" /claude-tweaks:flow "{target}" {next-step}` ``. After the template, add one sentence saying the dir is written repository-relative so a public PR never carries the machine's path (#6421), and that `bin/pr-resume-line.js`, `bin/stale-claim-pr.js --resume` and `/claude-tweaks:flow`'s run-dir adoption (`_shared/run-dir-resolution.md` step 1) resolve it against the main checkout. In the "future caller" paragraph, add that a hand reader must resolve the relative dir against the main checkout, never the cwd worktree (IL-127).

- [ ] **Step 2: Check the prose.**
  Run: `grep -rl "pr-early-run-lifecycle" tests` and save the list to a session temp file, then run `node tools/run-tests.js --files-from <that file>`.
  Expected: PASS. No test pinning this file's prose breaks. The file is 34,654 bytes against a 52,500-byte rail, so the rail is not at risk.

- [ ] **Step 3: Commit**
  `git add plugin/skills/_shared/pr-early-run-lifecycle.md` (plus the other file, if it changed)
  `git commit -m "Document the repository-relative Resume line — readers resolve it against the main checkout"` (plus the trailer)
