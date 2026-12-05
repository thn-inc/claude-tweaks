# test-health sweep (#6638) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the sixth health sweep, `/claude-tweaks:test-health`, which files each locally expensive test file over the thresholds as a born-ready `by:test-health` issue, with no model judge and no ask-before-file gate.

**Architecture:** One script verb, `test-cost.js sweep --days <n>`, reads the cost log and wait log, builds per-file figures, asks one pure function (`thresholds.js`) which files are over, and files through an injectable `gh` runner. The same function feeds the day's notice. Issue bodies are built in code through `recordPayload` and `specShapedBody`, as `plugin/bin/lib/ci-audit/issue-payload.js` does.

**Tech Stack:** Node 18+ CommonJS, `node --test`, `gh` through an injected runner.

**Spec:** `/var/folders/3_/yhpy3n5s7lqbrwkb0t0k57pw0000gn/T/ct-session-0f670f24-7029-4240-bc3f-f8818db362f3/specify-plan-body-6638.md`; the order's design is `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md` (not in the planning checkout; it lives on the design branch and must be read at build).

## Global Constraints

- Thresholds, verbatim: "a file is over when it used at least 1 core-hour in the window together with either 60 core-seconds or 100 process starts per run at the median." Defaults 1 core-hour, 60 core-seconds, 100 process starts; policy key `test-health-thresholds` holds the three.
- Labels exactly `by:test-health`, `ready`, `risk:low`, `size:low`; Type `task`; marker `work-fingerprint: test-health:<file path>`.
- Direction text, verbatim. Process-start: "Most of the cost is processes the test starts. Start fewer, or share one fixture between the cases." Otherwise: "Most of the cost is the test's own work. Split the file, or move what needs the whole application into the CI-covered suite." A file over both gets the first.
- Release Note, verbatim: `No user-visible change — test cost finding.`
- Sweep output is exactly three lines: files over the thresholds, issues filed, where the report is.
- No model call and no question anywhere in the sweep's code. No routine template; the skill says why (the data is on the developer machine).
- Governing project skills, quoted verbatim from `.claude/skills/health-sweep-addition/SKILL.md`: "Append the origin. Never reorder: the first six keep their positions." and "Bumping 'four' to 'five' everywhere | Some counts name only the sweeps that keep `health-state` or stamp `Verified-as-of`, and the new sweep is the exception to them." From `policy-key-addition`: "Bump it in the same commit, and rewrite the `Last bump: {old} -> {new}, #{record}` line directly above the assertion" and "Every new key gets this decision [policyOnly / policySourceExcluded], even when the answer is neither flag." From `bin-source-scan-conformance` and `gh-api-module-pattern`: use the shared comment stripper for source scans; the runner seam is injectable and a fake runner throws on an unexpected argument list.
- Also from `health-sweep-addition`, quoted verbatim: "A `!hasOrigin(names, '{skill}')` clause, and an early `return []` in `extractKeyFiles` when the sweep's issue header does not lead with a file path (ci-health's leads with `**Check:**`, which the bold-header extraction would return as a path)." Applies to Task 2 Step 6: the test-health body leads Key Files with the test file path, so no early `return []` is owed unless that step's case fails; and "`ci-health` keeps none: its issue index is its only memory, so `_shared/health-filing-mechanics.md` is deliberately not applied and its Dismiss drops the finding." test-health keeps no state either (Decision 6), so that file is not applied here.
- Governing project skills with no rule that bears on a file this plan edits: `windows-checkout-test-parity` (Task 5 Step 5 states the one path-separator case), `regex-scan-linearity` (the one regex, Task 1's whole-value pattern, runs over a short policy string, not unbounded text; the cost log is read line by line as JSON).
- Evidence destination (AC-evidence persistence): every scratch probe in this plan (Task 2 Step 1's real-log count, Task 3 Step 5, Task 5 Step 1's greps) writes its full output with a plain Bash redirect to `$PIPELINE_RUN_DIR/evidence/{name}.txt` (`mkdir -p "$PIPELINE_RUN_DIR/evidence"` first), and records one line per probe — the AC it covers, the command shape, the counts, the path — through `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file {file}`. The probe code stays uncommitted.
- Commit style: `{Verb} {what} — {detail}`; end every commit with the attribution line the harness supplies.

## Decisions settled at planning

These close the spec's red-team items; every one is pinned by a test below.

1. **Figures.** Per file, over the window: `coreHours` = sum of core-seconds / 3600 across every run that attributes cost to the file (one-file runs plus `perFile` entries); `medianCoreSeconds` and `medianProcessStarts` = medians of the per-run values for that file. Process starts count only runs where the value is a number; if none are, the process-start threshold is skipped for that file.
2. **Operators.** All three comparisons are inclusive (`>=`). Over = `coreHours >= H && (medianCoreSeconds >= S || medianProcessStarts >= P)`. Boundary fixtures at exactly 1.0 h, 60 s and 100 starts.
3. **Crossed threshold.** The function returns `crossed: ['coreSeconds'?, 'processStarts'?]`. The issue's second Acceptance Criterion is a human/review check (names the mechanism: compare a before and after one-file run read from the cost log); a file over both must be under both.
4. **Repository.** The cost log is already one log per repository: the sweep reads the day files `claude-tweaks-test-costs/*.jsonl` under the current checkout's `git rev-parse --git-common-dir` and filters no line by repository (no such field exists). The repository filed into is the checkout's origin remote, resolved as `plugin/bin/ci-health.js` does. An explicit `--repo` naming a repository other than the origin remote's is a usage error before any GitHub call, since it would file this checkout's costs into the wrong repository. No repo prefix in the fingerprint (the design fixes `test-health:<path>`).
5. **Fingerprint value.** `test-health:` + the path with `%`, whitespace and `>` percent-encoded (`encodeURIComponent` of each such character), because `extractFingerprint` stops at whitespace and `>`. Probe result: `recordPayload`'s `fingerprint` argument is written verbatim into both markers (`record-payload.js` line 171-172), so no reshape is needed. Never `createFingerprint`.
6. **Suppression.** The shared `decide()` in `plugin/bin/lib/health-core/dedup.js` is not used: it returns `reopen` for a closed non-wontfix match, but this sweep files again. Corrected from the spec's assumption: `wontfix` suppression does not depend on a `health-state` slice (the `declined` slice is only the index-less fallback; `dedup.js` reads `wontfix` from the live index), and because this sweep keeps no state it files nothing when the index is unreachable. The sweep's own `filingDecision(issuesForFingerprint)` returns `skip-open` (any open issue), else `suppress-wontfix` (a closed issue labelled `wontfix`), else `file`. It reads all issues per fingerprint, because `buildIssueIndex` keeps one entry per fingerprint (last wins) and could hide an open issue behind a closed one.
7. **Cap.** `health-open-cap` counts open `by:test-health` issues in the repository plus issues filed this run. Candidates are filed in descending core-hours order; those not filed are recorded `capped`. A `health-open-cap` of `0` means no cap (the key's documented contract: `0` turns the throttle off), so nothing is `capped` then.
8. **Result file** `test-health-result.json` beside the cost log: `{ "at": ISO, "days": n, "files": [ { "file", "outcome", "issue"? } ] }`. Outcomes: `filed`, `open` (existing open issue), `wontfix`, `capped`. A file not reached because GitHub was unreachable gets no entry. The report file is `test-health-report.md` beside it.
11. **Wait log.** The sweep reads the wait log for one figure only: the window's wait count, shown in the report. `overThresholds` and the per-file figures never read it.
9. **Notice.** "Listed" means any entry in the result's `files`. The over-thresholds line prints when (a) any over file is not listed, or (b) any file is over and the result is missing, unreadable, or its `at` is more than 14 days old. 14 is the constant `NOTICE_WINDOW_DAYS`, independent of `--days`. The notice looks over the last 14 days with the same function.
10. **Policy value shape.** `test-health-thresholds` is a `string`: exactly three comma-separated positive numbers in the order core-hours, core-seconds, process-starts, no spaces (`1,60,100`). Anything else is invalid and resolves to the default with `invalid: true`; no partial override. Not `policyOnly` (the sweep is started by the user and the value is a number, not executed); not `policySourceExcluded` (a standing default is the point). Tier `advanced`, category `health-sweeps`.

## Review Focus

- A file with a 14-run history where one run has `processStarts: null`: medians ignore the null, not count it as 0.
- A path with a space, `>`, `%`, or non-ASCII characters: the fingerprint round-trips and the issue title and body stay inert.
- A cost log with no matching lines, an empty window, or a corrupt line: three lines still print, nothing files.
- A second sweep immediately after the first: no create calls (every file reads `skip-open`).
- Two issues with one fingerprint, an old closed one and an open one in either list order: the open one suppresses.

## File Structure

- `plugin/bin/lib/test-cost/thresholds.js` (new): pure, `overThresholds(figures, thresholds)`, `parseThresholds(value)`, `DEFAULT_THRESHOLDS`.
- `plugin/bin/lib/test-cost/sweep.js` (new): window read, per-file figures, `filingDecision`, filing orchestration, result and report writing.
- `plugin/bin/lib/test-cost/issue-payload.js` (new): `fingerprintOf(file)`, `toIssuePayload(finding)`.
- `plugin/bin/lib/test-cost/notice.js` (modify, from #6631): the over-thresholds answer.
- `plugin/bin/test-cost.js` (modify, from #6633): the `sweep` verb.
- Registration sites per `health-sweep-addition`, listed in Task 5.

## Prerequisites check (before Task 1)

#6631, #6633 and #6635 are blockers and their files (`plugin/bin/test-cost.js`, `plugin/bin/lib/test-cost/notice.js`) are absent from the planning checkout (verified: `ls` fails on both). Before Task 1, confirm they are merged. Read them, and the design's "The cost log", for the exact cost-log line fields (file list, core-seconds, `processStarts`, `perFile`) and the wait-log shape; Tasks 1 and 2 use those names. If a named field differs, the plan's tasks use the merged name; the interfaces below are written in terms of a normalized `RunRecord` so only `readWindow` in Task 2 touches the raw shape.

### Task 1: Over-thresholds function and policy key

**Files:**
- Create: `plugin/bin/lib/test-cost/thresholds.js`
- Test: `tests/bin-lib/test-cost/thresholds.test.js`
- Modify: `plugin/bin/lib/policy-schema.js` (row beside `health-open-cap`, line 166)
- Modify: `plugin/skills/_shared/policy-schema.md`
- Modify: `tests/policy-schema.test.js` (line 46-47, `Last bump: 126 -> 127` becomes the next value at build; "Test core-seconds budget line" also adds a key, whichever lands second rebases the count)
- Modify: `plugin/skills/_shared/policy-schema-read-path.md` (headroom move target, see Byte-pin below; another `_shared` section file may serve instead)

**Interfaces:**
- Produces: `DEFAULT_THRESHOLDS = { coreHours: 1, coreSeconds: 60, processStarts: 100 }`; `parseThresholds(value: string|null|undefined): { thresholds, invalid: boolean }`; `overThresholds(files: FileFigures[], thresholds): Over[]` where `FileFigures = { file: string, coreHours: number, medianCoreSeconds: number|null, medianProcessStarts: number|null, runs: number }` and `Over = FileFigures & { crossed: Array<'coreSeconds'|'processStarts'> }`, sorted by `coreHours` descending.

- [ ] **Step 1: Write the failing tests**, names citing clause ids: `AC1.1: file A (1.2 h, median 310 s, 40 starts) over, crossing coreSeconds`; `AC1.2: file B (0.2 h) not returned`; `AC2.1: 1.5 h, median 20 s, median 400 starts crosses processStarts`; `AC2.2: same file with processStarts null on every run is not returned`; `AC3.1: parseThresholds('2,30,50') yields those numbers`; `AC3.2: unset yields 1, 60, 100`; boundary tests at exactly 1.0 h, 60 s and 100 starts (each returned), and at just below each (not returned); malformed values (`'1,60'`, `'1,60,x'`, `'0,60,100'`) return defaults with `invalid: true`. A test builds a file over both and asserts `crossed` holds both entries.
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/thresholds.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the three exports above in `thresholds.js`; pure, no I/O (the repo asserts purity for health-core only, but keep it dependency-free).
- [ ] **Step 4: Add the policy row** `test-health-thresholds`: `type: 'string'`, `category: 'health-sweeps'`, `tier: 'advanced'`, a `summary` naming the three numbers and their order, no `default` (like `ci-health-thresholds`), and a comment above the row stating the who-may-set decision from item 10. Add a validation `pattern` for three comma-separated positive numbers (whole-value regex), and an `auditPolicy` arm only if the pattern flag needs one (policy-key-addition: "Any new validation flag gets an `auditPolicy` arm and a test that audits the same value the resolver rejects"). Bump the count and the `Last bump` line. Add the doc row to `_shared/policy-schema.md` stating unset, set and malformed outcomes from the resolver's real output (`source: 'default'`, `invalid: true`), not from intent.
- [ ] **Step 5: Byte-pin.** `wc -c plugin/skills/_shared/policy-schema.md` was 52,417 B at planning against `RAIL_BYTES` 52,500 (`plugin/bin/lib/skill-audit/budgets.js`), 83 B of headroom. A row will not fit. Move one section with no byte pins or citers to a sibling `_shared` file with a pointer stub (policy-key-addition site 4 names `policy-schema-coverage.md` and `policy-schema-read-path.md` as prior targets); re-measure and record the headroom. Grep `tests/` and `plugin/` for two or three distinctive phrases from the moved block, plus the basename of each hit, and re-point every pin (Moved-prose and Prose-held pin checks).
- [ ] **Step 6: Run** the threshold test, `node --test tests/policy-schema.test.js tests/policy-key-naming.test.js tests/policy-schema-metadata.test.js`. Expected: PASS.
- [ ] **Step 7: Commit** `Add test-health thresholds — over-thresholds function and policy key`.

### Task 2: Window read, per-file figures, issue payload

**Files:**
- Create: `plugin/bin/lib/test-cost/sweep.js` (reads and figures part)
- Create: `plugin/bin/lib/test-cost/issue-payload.js`
- Test: `tests/bin-lib/test-cost/sweep.test.js`
- Test: `tests/bin-lib/test-cost/issue-payload.test.js`
- Modify: `tests/bin-lib/issues/grouping.test.js` (test only)

Waived plugin/bin/lib/issues/grouping.js: read-only; Step 6 below runs `extractKeyFiles` against the built body and changes the file only if it returns something other than the test file path.

Waived plugin/bin/lib/issues/record-payload.js: read-only; Step 1's round-trip test is the check that `fingerprint` passes through unchanged.

Waived plugin/bin/lib/issues/record-fingerprint.js: read-only; Step 1's round-trip test is the check that `extractFingerprint` reads the encoded value.

Waived plugin/bin/lib/ci-audit/issue-payload.js: read-only pattern source; Step 3 follows its shape and its `TITLE_CAP` and does not edit it.

**Interfaces:**
- Consumes: the merged cost-log/wait-log readers from #6633 (names read at build), `recordPayload`, `specShapedBody`, `fencedBlock`, `defuse` from `plugin/bin/lib/issues/record`, `codeSpan` from `plugin/bin/lib/wrap-up/packet-render`.
- Produces: `readWindow({ commonDir, waitLogPath, days, now }): { runs: RunRecord[], skipped: number, waitCount: number }` (`commonDir` is the current checkout's `git rev-parse --git-common-dir`; the day files are `claude-tweaks-test-costs/*.jsonl` under it; `waitCount` is the only thing taken from the wait log); `fileFigures(runs): FileFigures[]` (per-file figures from one-file runs and `perFile`); `fingerprintOf(file: string): string`; `toIssuePayload(over: Over, { days }): { title, body, labels, type, fingerprint }`.

- [ ] **Step 1: Write failing tests.** In `issue-payload.test.js`: `AC11.1` round trip for `tests/a.test.js` and `tests/with space/b.test.js` and a `>`/`%` path: `extractFingerprint(toIssuePayload(...).body) === fingerprintOf(path)`; `AC4.1` labels equal `['by:test-health','ready','risk:low','size:low']` (plus whatever `recordPayload` adds for type labels under `work-types: labels`; assert against `recordPayload`'s own output for the same inputs, not a hand-list); `AC4.2` the body holds the marker for `test-health:tests/a.test.js` and the two fixed Acceptance Criteria; `AC4.3` Deliverables text is the first sentence pair for a process-start finding and the second otherwise, and the first when both crossed; Release Note equals the verbatim string; a path containing `<!-- work-fingerprint: x -->` and backticks stays inert in the body (the marker an issue carries is only the composed one). In `sweep.test.js`: figures from a fixture log written by the real writer from #6631/#6633 (Real-writer fixture check; hand JSON only for the corrupt-line case), a corrupt line counted in `skipped`, the window cutoff, and `waitCount` equal to the wait-log entries inside the window (the wait log feeds nothing else: a test changes the wait log and asserts the per-file figures and `overThresholds` output are unchanged). Real-input probe: also run `readWindow` once against this machine's real cost log if one exists, and record in the build ledger the file count, and an independent `jq`/`wc -l` count of the same lines, reconciled.
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above. `toIssuePayload` follows `ci-audit/issue-payload.js`: untrusted text (path) only in `codeSpan(defuse(...))`; title `Test cost: ` + the span, capped like `TITLE_CAP`; `keyFiles: [{ path: over.file, change: 'modify' }]` so Key Files leads with the file path; `recordPayload({ title, body, type: 'task', origin: 'test-health', risk: 'low', size: 'low', ready: true, fingerprint })`. Current State holds the window, the run count and the three figures.
- [ ] **Step 4: Source-scan lint.** Use only the path-guard-sanctioned filesystem forms (`plugin/bin/lib/path-guard`: `lstatType`, `resolveWithin`) for the log reads; no bare `fs.existsSync`/`fs.realpathSync` (tests/path-guard-conformance.test.js); any spawn sets `windowsHide: true`.
- [ ] **Step 5: Run** both test files. Expected: PASS.
- [ ] **Step 6:** In `tests/bin-lib/issues/grouping.test.js`, add a case beside the ci-health one: for an issue labelled `by:test-health` with the built body, `expectsKeyFilesSection` is true and `extractKeyFiles(issue)` equals `[the test file path]`. If it fails, change `grouping.js` and say so in the commit.
- [ ] **Step 7: Commit** `Add test-health payload and window figures — per-file reads, spec-shaped body`.

### Task 3: Filing, cap, result and report, the `sweep` verb

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/test-cost/sweep.js`
- Test: `tests/bin-lib/test-cost/sweep.test.js`

Waived plugin/bin/test-cost.js: produced by #6631/#6633 and absent from the planning checkout; Step 3 adds the `sweep` verb to it after reading the merged file (Prerequisites check), and it is a Modify at build.

Waived plugin/bin/ci-health.js: read-only; Step 3 copies the shape of its `ghRunner`, `issueCreateArgs` and slug resolution and does not edit it.

The verb's own test file from #6633 (name read at build, absent at planning) gets the `sweep` cases added in Step 1.

**Interfaces:**
- Consumes: Task 1's `overThresholds` and `parseThresholds`, Task 2's `readWindow`, `fileFigures`, `toIssuePayload`, `fingerprintOf`; from `plugin/bin/ci-health.js` the pattern of `ghRunner`, `issueCreateArgs(slug, { title, labels, type })` (export or copy the shape; do not call into the CLI), and `resolveSlug` logic (`plugin/bin/lib/repo-resolve.js`'s `ghOptions`, `pinExplicitRepoHost`).
- Produces: `filingDecision(issues: Array<{ number, state, labels }>): 'skip-open'|'suppress-wontfix'|'file'`; `runSweep({ days, repo, deps }): { over: Over[], results: Array<{file, outcome, issue?}>, reportPath, unreachable: boolean }` with `deps = { runner, now, readFile, writeFile, ... }`; the verb `test-cost.js sweep --days <n> [--repo owner/name]` printing three lines, exit codes per the "Cost readout" family (read at build).

- [ ] **Step 1: Failing tests.** `AC4.4` fake runner, an over file with no open issue: exactly one create call, argv includes `--repo`, labels and `--body-file -`. `AC5.1` an open issue with the same fingerprint: no create call. `AC5.2` at `health-open-cap` open issues: no create call, the output says so, outcomes are `capped`; files go in descending core-hours order with a cap of 1 and two candidates; a cap of `0` means no cap, so two candidates give two create calls and no `capped` outcome. An explicit `--repo` naming a repository other than the checkout's origin remote is a usage error before any `gh` call (the fake runner records zero calls). `AC6.1` the runner throws as unreachable: no create call, the output says unreachable, `AC6.2` the result file has no entry for those files. `AC7.1` three lines on stdout; `AC7.2` report file and result file exist beside the cost log; the result lists each file with its outcome and `days`. `AC12.1` closed + `wontfix` for the same fingerprint: no create call; `AC12.2` closed without `wontfix`: one create call; an open and a closed issue with one fingerprint in both list orders: no create call. A fake runner throws on any argv it does not expect. A test pins that an empty `--repo` value is refused before any `gh` call (Step 5's empty-value probe). Every test uses a non-default repository slug (`other-owner/other-repo`) so a literal `thn-inc/claude-tweaks` in the code turns a test red (consumer portability). Guard discrimination: the `AC6.1` fixture trips only the unreachable guard (the list call throws, no other condition holds), and the open-versus-closed case holds one fingerprint only, so deleting `filingDecision`'s open check turns exactly the open-issue test red.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** One list call: `issue list --repo R --label by:test-health --state all --json number,state,labels,body --limit 1000`; group by `extractFingerprint(body)`; apply `filingDecision`; count open issues for the cap; create via `issueCreateArgs`-shaped argv with the body on stdin. Any throw from the list call sets `unreachable` and files nothing. A throw from one create call records that file as no entry and continues, reporting the count on the second line. Resolve `commonDir` with `git rev-parse --git-common-dir` for `readWindow`, and the origin slug for every `gh` call; reject an explicit `--repo` that differs from that slug before the list call. Treat `health-open-cap` `0` as no cap. Write the report (markdown table: file, core-hours, median core-seconds, median starts, outcome, plus the window's wait count) and the result file with the sanctioned atomic-write helper used by #6631's notice writer. The verb wires `parseThresholds(resolve-policy value)` read through `resolvePolicyConfig` (policy-key-addition: a hand-built `resolvePolicyKeys` call sees no factory value) with `--repo` passed explicitly to every `gh` call.
- [ ] **Step 4: Run** the sweep tests and the verb's test file. Expected: PASS.
- [ ] **Step 5: Real-input probe, after this task.** Run `node plugin/bin/test-cost.js sweep --days 14 --repo <this repo>` with a fake-runner wrapper is not possible from the shell, so instead run `runSweep` through a node script in the scratchpad with a read-only runner that answers the list call from `gh issue list` for real and throws on any `create`; record the printed three lines and the file count next to an independent count over the same log (`jq` over the raw lines), reconciled. Verbatim-command run-once, done at planning (read-only, 2026-12-05): `gh issue list --repo thn-inc/claude-tweaks --label by:test-health --state all --json number,state,labels,body --limit 1000` printed `[]` (the label has no issues yet), so the argv shape executes. The slug came from `git remote get-url origin` in the planning checkout (`https://github.com/thn-inc/claude-tweaks.git`, stripped to `thn-inc/claude-tweaks`), which is what the origin-resolving verb will derive; this was a shape-only probe of the resolver's output, not of the verb's own resolver code, so re-run it at build with the slug the verb prints. Empty-value probe, same day: the same command with `--repo ""` also printed `[]` and exit 0, so `gh` silently falls back to the current directory's repository rather than failing. The verb therefore refuses an empty or unresolved `--repo` before any `gh` call, and a test pins that refusal.
Proof(irreversible-side-effect): the only irreversible act is filing a GitHub issue, and the Step 1 tests (AC4.4, AC5.1, AC5.2, AC6.1, AC12.1) drive a fake runner that throws on any unexpected argv, so the suite never reaches a real `gh issue create`; the Step 5 probe answers the list call for real and throws on `create`, so no live issue is filed before review.

- [ ] **Step 6: Commit** `Add the test-cost sweep verb — filing, cap, result and report`.

### Task 4: Over-thresholds notice

**Review risk:** high

**Files:**
- Test: #6631's notice test file (name read at build, absent at planning); add the cases below

Waived plugin/bin/lib/test-cost/notice.js: produced by #6631 and absent from the planning checkout; Step 3 modifies it at build after reading the merged file, so it is a Modify then, with the closing-lines producer #6631 built.

Dependency-caller enumeration: Step 3 adds a cost-log read and a result-file read to the notice function. At build, `git grep -n -l -e 'notice' -- tests plugin/bin` (the merged function's real name replaces the word if it differs) lists every caller; each caller test module goes in this block with the stub it needs, wrappers followed one level up.

**Interfaces:**
- Consumes: Task 1's `overThresholds`, Task 2's `readWindow`/`fileFigures`, Task 3's result file shape.
- Produces: `overThresholdsNotice({ now, resultPath, ... }): { files: string[], print: boolean }`, stored as `overThresholds: { files: [...] }` in `notice-<UTC day>.json`; `NOTICE_WINDOW_DAYS = 14`.

- [ ] **Step 1: Failing tests.** `AC8.1` result lists every over file: `print` false. `AC8.2` an over file the result does not list: the creating session prints the line once (a second read of the same day's file does not print again); `AC8.3` last sweep 15 days old and any file over: prints; no result file: prints when any file is over; a result listing a file with outcome `capped` counts as listed (any outcome). A corrupt result reads as missing.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** per Decisions 8 and 9. The line says to relay once and not to act; a pipeline run's closing lines carry the notice while `print` held (follow the not-routed line's mechanism from #6631; unverified at planning, because that mechanism lives in #6631's code, which the planning checkout lacks: name the producing code path in the build ledger before relying on it). Read how #6631 prints "once" and reuse it; do not add a second once-mechanism.
- [ ] **Step 4: Run** notice tests and `tests/bin-lib/test-cost/`. Expected: PASS.
- [ ] **Step 5: Commit** `Add the over-thresholds notice — day file answer and closing line`.

### Task 5: Skill, origin, rosters, count words

**Files:**
- Create: `plugin/skills/test-health/SKILL.md`
- Modify: `plugin/bin/lib/issues/record-vocabulary.js` (append `'test-health'` after `'ci-health'`, line 13)
- Modify: `plugin/bin/lib/record-graph/palette.js` (a hex colour)
- Modify: `plugin/skills/_shared/label-bootstrap.md` (`["by:test-health", "Origin: filed by the test-health skill", "BFD4F2"]`)
- Modify: `plugin/skills/_shared/work-record.md` (Origin row count and list, producer row, body-metadata sentence)
- Modify: `plugin/skills/_shared/work-record-permission-matrix.md`
- Modify: `plugin/skills/_shared/health-issue-index.md`
- Modify: `plugin/skills/_shared/health-filing-gate.md`
- Modify: `plugin/skills/_shared/health-verify-gate.md`
- Modify: `plugin/skills/_shared/health-filing-digest.md`
- Modify: `plugin/skills/_shared/health-finding-shapes.md`
- Modify: `plugin/skills/_shared/health-recent-commit-check.md`
- Modify: `plugin/skills/_shared/materiality-floor.md`
- Modify: `plugin/skills/_shared/learning-routing.md`
- Modify: `plugin/skills/_shared/github-pr-scan.md` (including the two severity rows `tests/sweep-backstop.test.js` pins by literal text)
- Modify: `plugin/skills/help/reference-card.md`
- Modify: `plugin/skills/help/context-flow.md`
- Modify: `docs/skill-graph.md` (a `## test-health` section, a row in each sibling's section, shared-contract rows)
- Modify: `docs/plugin-structure.md`
- Modify: `README.md`
- Modify: `docs/getting-started.md`
- Modify: `CLAUDE.md` (count words)
- Modify: `tests/health-filing-parity.test.js` (`SOURCES`)
- Modify: `tests/materiality-floor-conformance.test.js` (`ADOPTERS` and both sweep lists)
- Modify: `tests/timing-nested-parent-roster.test.js` (`ALLOWLIST` entry with reason if `_shared` cites the skill)
- Modify: `tests/gh-host-seam-conformance.test.js` (`ORIGIN_GATED` if a library file calls `gateOriginRepo`; `PIN_WIRED` at line 307 names `ci-health.js`, check whether `test-cost.js` belongs there)
- Modify: `tests/bin-lib/skill-audit/anti-patterns.test.js` (re-derive the pinned total by running against the tree and rewrite the `Last bump` line)
- Modify: `tests/bin-lib/record-graph/palette.test.js`
- Modify: `tests/bin-lib/issues/record.test.js` (AC9.1 inputs)
- Create: `tests/test-health-skill-agnostic.test.js` (pins no model call and no question in the sweep's code and SKILL.md, shape of `tests/ci-health-skill-agnostic.test.js`)

Also modified, every file in `health-sweep-addition`'s "Sibling skills and docs" paragraph; Step 1's roster derivation lists them from the tree.

Waived docs/skill-authoring.md: read-only; Step 4 applies its skill-authoring rules and the Argument-hint mirror surfaces table.

Waived tests/skill-catalog-completeness.test.js: run, not edited; Step 5's full suite runs it, and it passes once `plugin/skills/help/` lists the skill.

**Interfaces:**
- Consumes: the CLI from Task 3. `SKILL.md` runs `node "${CLAUDE_PLUGIN_ROOT}/bin/test-cost.js" sweep --days 14`, shows its three lines, and states there is no routine template and why.

- [ ] **Step 1: Derive the roster from the tree, not from memory.** Run `git grep -l -F 'by:ci-health' -- plugin docs tests` (20 files at planning) and `git grep -n -i -P '\b(three|four|five|six) (stamping )?health' -- plugin docs tests CLAUDE.md README.md` (78 hits at planning); paste both outputs into the build ledger. Classify each hit as moves, or names only state-keeping or stamping sweeps and stays (a sweep that writes no `Verified-as-of` is named as the exception, as `health-sweep-addition` Decision 3 requires). Count words moved in the same task as the file they sit in. Retirement-style sweep: the verification is the same two greps re-run after the edits, plus a third for the cardinal word `sixth`/`six` in the new rows, and every remaining hit is classified.
- [ ] **Step 2: Failing tests first.** Add the new origin to the hand-typed lists in the tests above and add the exception-entry pin: a conformance test asserts `health-filing-gate.md` and `health-verify-gate.md` each carry a test-health exception row with its reason (no judge, no ask-before-file), by literal text (AC10.1). Add a go-red control that runs the same assertion function against the text with the row removed and expects a throw. `AC9.1` (source scan, imported shared comment stripper, stripper-verdict check): the sweep's code names no model call and no question; `AC9.2` its negative control runs the same scan function over a mutated string containing a model-call token.
- [ ] **Step 3: Run** the listed suites. Expected: FAIL.
- [ ] **Step 4: Write the skill and make every edit in Step 1's roster.** Copy the Subject-check paragraph, the headless D5 exception and the Component-Skill Contract byte-identically from a sibling (`health-filing-parity`). Apply `docs/skill-authoring.md` and the new-skill suite-set: `skill-catalog-completeness`, `argument-hint-mirrors`, `skill-conventions`, and `tests/bin-lib/skill-audit/{house-structure,anti-patterns,context-cost,csc-registry}`; budget the `description` against `context-cost`'s per-skill ceiling and the corpus-wide description budget, and add the standalone-skill `PIPELINE_RUN_DIR_EXEMPT` entry `csc-registry` requires. Mirror-surface check: take the flag mirrors from the Argument-hint mirror surfaces table in `docs/skill-authoring.md`, and grep for the `--days` flag of `/claude-tweaks:ci-health` to find prose mirrors no table lists. `plugin/skills/help/` must list the skill (`tests/skill-catalog-completeness.test.js`). Measure every edited `plugin/skills/**/*.md` with `wc -c` against `RAIL_BYTES` (52,500) and record the headroom; `_shared/policy-schema.md` was handled in Task 1. Headroom at planning (`plan-audit.js` headroom check): `plugin/skills/_shared/github-pr-scan.md` 52,161 B, 339 B under the rail, so its two severity rows for the new origin must fit in 339 B or a section moves out with a pointer stub (Moved-prose and Prose-held pin checks); its composed `tidy/scan-procedures.md` pr-scan line sits at 52,308 B of 52,500, so the same edit is measured composed too.
- [ ] **Step 5: Run the full suite once**: `npm test -- --full > "$PIPELINE_RUN_DIR/evidence/full-suite.txt" 2>&1` (create the directory first with `mkdir -p`), then read the failing file list; fix; re-run the failing files in isolation with `node --test path`. AC10.1 covers filing parity, materiality-floor adopters, the skill catalog, the origin-gated seam and the policy key count. A separate Windows proof is not owed (no path-asserting output beyond POSIX-normalized display ids; the fingerprint path is repository-relative and kept as given: say so in the commit if a Windows-style separator reaches `fingerprintOf`, and normalize it to `/` there with a test).
- [ ] **Step 6: Commit** `Add the test-health skill and register the sixth sweep — origin, rosters, docs`.

## Spec coverage map

| Clause | Task and test step |
|---|---|
| AC1.1, AC2.1, AC2.2, AC3.1, AC3.2 | Task 1 Step 1 |
| AC4.1, AC11.1 | Task 2 Step 1 |
| AC4.1 (create-call labels and body, through the fake runner), AC5.1, AC5.2, AC6.1, AC7.1, AC7.2, AC12.1, AC12.2 | Task 3 Step 1 |
| AC11.1 (the open-issue lookup finds the issue for the same path, with the fake runner returning the composed body) | Task 3 Step 1 |
| AC8.1, AC8.2, AC8.3 | Task 4 Step 1 |
| AC9.1, AC9.2, AC10.1 | Task 5 Step 2 |

AC1.2 (file B not returned) rides in AC1.1's clause: the spec's AC1 is one sentence about A and B, and Task 1 Step 1 asserts both.

Waived plugin/bin/lib/health-core/dedup.js: read for the suppression premise at planning; the sweep does not call it (Decision 6), and Task 3's `filingDecision` test pins the difference.

Waived plugin/bin/lib/health-core/issue-index.js: read for the suppression premise at planning; the sweep does not call it (Decision 6), and Task 3's `filingDecision` test pins the difference.

Waived plugin/bin/lib/health-core/validate-findings-dispatch.js: read for the suppression premise at planning; the sweep does not call it (Decision 6), and Task 3's `filingDecision` test pins the difference.

Waived plugin/bin/lib/health-core/fingerprint.js: `createFingerprint` hashes its basis and is deliberately not used (Decision 5); `fingerprintOf` in Task 2 is the one composer.

## Self-review notes

- Types: `FileFigures`, `Over`, `RunRecord` are defined in Tasks 1 and 2 and used unchanged in Tasks 3 and 4. `filingDecision` returns the same three strings in tests and code.
- Open at build, not at planning: the cost-log and wait-log field names, the verb's exit-code family, the notice file's writer and the once-mechanism all come from blockers #6631/#6633 that are absent from the planning checkout; Prerequisites check names where to read each.
