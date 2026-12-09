---
files:
  - plugin/bin/queue-pull.js
  - plugin/bin/lib/dispatch/queue-pull.js
  - plugin/bin/lib/lane/state.js
  - plugin/skills/dispatch/SKILL.md
---

# Let a Drain Wait for a Congested Machine Lane

**Persona:** The developer who owns this Mac, has switched its heavy-run lane to `holding`, and lets a scheduled Routine (or their own typed `/claude-tweaks:dispatch`) drain the `auto:build` queue while other sessions are already running heavy test suites in the same repository.
**Goal:** Have the drain hold off claiming its next record for a few minutes while the machine is congested, instead of piling one more heavy build onto it, and still claim it without losing the firing.
**Entry point:** A bare `/claude-tweaks:dispatch` drain (or its `next` alias). Its first ranking runs `node "${CLAUDE_PLUGIN_ROOT}/bin/queue-pull.js" --rank [--priority <band>] --wait-lane 180` with a 300000 ms Bash time limit.
**Success state:** The pick is written to `dispatch-next-pick.json` as before. When the lane held the claim, one `pick:` line says how long it waited and one `claim-held` line is in the lane's log. When nothing held it, the call returns at once with empty stdout.

## Steps

### 1. The first ranking reads the lane
- **URL:** the drain firing's Step 3 Loop, first iteration.
- **Action:** The firing runs `queue-pull.js --rank --wait-lane 180`. The CLI asks the lane for its state in process, for the repository its working folder belongs to (a worktree and its main checkout count as one repository).
- **Should feel:** Invisible on a quiet machine. With the lane `off` or `recording`, or `CI` set, the call ranks at once and prints nothing, exactly as plain `--rank` does.
- **Should understand:**
  - `hold` is true only when the lane's mode is `holding`, the last minute was congested and this repository is heavy. The CLI reads `hold` and never works it out from the mode itself.
  - A lane that cannot be read counts as not congested. It never stops the firing.
- **Red flags:**
  - A wait on a machine whose lane is `off` or `recording`.
  - Any stdout when nothing was held (the pick is a whole group of full records and must never be printed).
  - An exit 4 caused by the lane rather than by a missing or malformed `dispatch-groups.json`.

### 2. The lane holds the claim, then clears
- **URL:** the same call, while other heavy runs keep the lane congested.
- **Action:** The CLI re-reads the lane once a second. The first read that answers `hold: false` ends the wait, and the CLI then ranks.
- **Should feel:** Patient but bounded, like being told to wait a moment. The firing waits at most 3 minutes and keeps 2 minutes of its Bash limit for ranking.
- **Should understand:**
  - One stdout line such as `pick: #6801   (waited 96 s for the machine lane to clear)`, or `… (waited 2 min …)` for a whole number of minutes, or `pick: none   (…)` when nothing is eligible.
  - One `claim-held` line in the lane's log with `waitedMs` and `cleared: true`, written before the ranking.
- **Red flags:**
  - More than one stdout line.
  - A wait that keeps going after the lane has cleared.
  - No `claim-held` line after a wait.

### 3. The lane stays congested for the whole bound
- **URL:** the same call on a machine that stays congested for 3 minutes.
- **Action:** The CLI stops waiting at the bound and claims anyway.
- **Should feel:** The firing gives up waiting but keeps its turn.
- **Should understand:**
  - `pick: #6801   (the machine lane stayed congested for 3 min; claimed anyway)` on stdout, and a `claim-held` line with `cleared: false`.
  - Later iterations of the same drain, and a continuation's first pick, rank without `--wait-lane`. A firing waits at most once.
- **Red flags:**
  - A second wait in the same firing.
  - The call outliving its 300000 ms Bash limit. A call moved to the background leaves `dispatch-next-pick.json` empty, which stops the firing as a `--rank` stop, never as a `null` pick.

## Origin
- Created during build of #6861 (Queue pull waits for the lane, part of the heavy-run lane order #6852, `docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/`).
- Related: `check-whether-the-machine-lane-is-congested-6856.md` (the state this call reads), `select-the-dispatch-queue-with-the-queue-pull-cli-5227.md` (the CLI's pull and `--rank`).
