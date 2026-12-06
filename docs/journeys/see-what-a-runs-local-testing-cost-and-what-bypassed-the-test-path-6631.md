---
files:
  - plugin/bin/lib/test-cost/totals.js
  - plugin/bin/lib/test-cost/notice.js
  - plugin/bin/lib/test-cost/log.js
  - plugin/bin/lib/timing/at-close.js
  - plugin/bin/lib/timing/run-timing.js
  - plugin/bin/phase-timing.js
  - plugin/bin/lib/hooks/session-start.js
  - plugin/skills/test/test-cost.md
---

# See What a Run's Local Testing Cost and What Bypassed the Test Path

**Persona:** The maintainer of a repository that declares `testRuns`, reading a finished pipeline run on a laptop shared with sibling sessions. The cost log already held one line per test run, but nothing added it up per run, and test commands typed around `ct-test-run` were logged as `unrouted` lines nobody read.
**Goal:** Know how much local test work one run cost, and learn, without digging through the log, which typed test commands this repository's declaration does not cover.
**Entry point:** A pipeline run closing (its `timing.json` is written or kept), the run's closing `node plugin/bin/phase-timing.js --run <run dir> --check-budgets`, and the first session start of the day.
**Success state:** The run's `timing.json` `totals` holds five test-cost sums for that run, and at most one not-routed line a day names the count and up to three spellings, telling the maintainer where to declare or ignore them.

## Steps

### 1. Read the run's test totals
- **URL:** `<run dir>/timing.json`, under `totals`.
- **Action:** Open the closed run's timing file.
- **Should feel:** Five more keys beside the existing totals, nothing else changed.
- **Should understand:**
  - `testRuns` counts the cost-log `run` lines from this run's worktree inside its time window: every `ct-test-run` and whole-suite line, and a `verify` line only when its check is a declared test suite (`.claude-tweaks/verify-scope.json`, else `tests`).
  - `testCoreSeconds` is their summed user plus system CPU, to one decimal; `testProcessStarts` is their summed process starts, or `null` when no line measured any; `unroutedTestCalls` counts the run's `unrouted` lines; `testBuilds` lists the distinct builds named.
  - No log, no repository, or any failure gives `0`, `0`, `null`, `0`, `[]`: the close never fails for this.
  - A run whose worktree was already removed at close still matches its lines, through a symlinked or differently cased path.
  - A kept `timing.json` gains the five keys once, when they are absent; the close's one SKIP line says so when they could not be written.
- **Red flags:**
  - Totals that include another worktree's runs, or a run's lines from before its start.
  - A close that fails, or a kept file rewritten when it already had the keys.

### 2. Read the not-routed line at the run's close
- **URL:** stdout of `phase-timing.js --check-budgets`, printed just before the Budget line.
- **Action:** Close a run on a day the last 14 days held test calls that did not go through the test path.
- **Should feel:** One line addressed to the maintainer, not a task for the run.
- **Should understand:**
  - `Not routed: 3 test call(s) in the last 14 days did not go through the test path (e.g. npx vitest run a.test.ts). This line is for the maintainer: add the spellings to \`testRuns\` or \`ignore\` in \`.claude-tweaks/verify-scope.json\`; do not edit the declaration in this run.`
  - The answer comes from the day's notice file, `<git-common-dir>/claude-tweaks-test-costs/notice-<UTC day>.json`, computed by the first caller of the day and frozen for the rest of it.
  - Spellings are the three most frequent, each on one line and cut at 80 characters. Spellings starting with an `ignore` entry do not count, and a declaration set to `false` gives no line.
  - No line prints when the count is 0, and none under `--json`.
- **Red flags:**
  - A run editing `verify-scope.json` because of the line.
  - A spelling breaking the line across two lines.

### 3. See the line once at session start
- **URL:** the session-start context the hook adds.
- **Action:** Start the first session of the day in the repository.
- **Should feel:** Told once a day, not every session.
- **Should understand:**
  - `claude-tweaks: test commands were typed that this repository's declaration does not cover (last 14 days: 3 call(s); e.g. npx vitest run a.test.ts). Relay this once in your first reply; do not act on it.`
  - Only the session that creates the day's notice file prints it, whatever started that session; a later session that day prints nothing. The run's closing line still shows the day's answer.
  - Notice files older than 30 days are deleted when a new one is created.
- **Red flags:**
  - The line in two sessions on the same day.
  - A session start that fails or slows because the notice could not be read or written.

## Origin
- Created during build of #6631 (run totals and the not-routed lines, part of the local-machine-cost order, `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/`).
- Related: `see-what-each-verify-check-cost-this-machine-6627.md` (the cost log these totals sum), `run-a-test-command-through-ct-test-run-6629.md` (the test path) and `read-where-a-pipeline-run-spent-its-minutes-1928.md` (the `timing.json` these totals join).
