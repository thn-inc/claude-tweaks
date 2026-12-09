---
files:
  - plugin/bin/ct-lane
  - plugin/bin/lane.js
  - plugin/bin/lib/lane/state.js
  - plugin/bin/lib/lane/queue.js
  - plugin/bin/lib/lane/weight.js
  - plugin/bin/lib/suite-slot.js
---

# Check Whether the Machine Lane Is Congested

**Persona:** The developer who owns this Mac, runs several Claude Code sessions on it at once and has switched the heavy-run lane to recording or holding, now wanting to see how loaded the machine is and whether a repository's claims would be held — or the script (dispatch's queue pull) that asks the same question on their behalf.
**Goal:** Read the lane's state as one line: how many cores it has, how much weight is running and waiting, whether the last minute was congested, whether this repository counts as heavy, and whether claims would be held right now.
**Entry point:** `ct-lane state` in a terminal inside a repository (or `! ct-lane state` typed into a session), or `ct-lane state --repository <name>` from anywhere; by full path `sh "{plugin}/bin/ct-lane" state …` when the launcher is not on PATH.
**Success state:** One JSON line on stdout, exit 0, with exactly the keys `v, machine, at, mode, capacity, running, waiting, waitingWeight, demand, demandLastMinute, congested, repositoryHeavy, hold` — and `hold` true only when the mode is holding, the last minute was congested and the repository is heavy.

## Steps

### 1. Read the state inside a repository
- **URL:** the terminal, in a checkout of the repository: `ct-lane state`.
- **Action:** Run it with no flags.
- **Should feel:** A quick, quiet read — no waiting, nothing created, nothing switched.
- **Should understand:**
  - One line such as `{"v":1,"machine":"mac","at":"…","mode":"recording","capacity":12,"running":6,"waiting":0,"waitingWeight":0,"demand":6,"demandLastMinute":6,"congested":false,"repositoryHeavy":false,"hold":false}`, exit 0.
  - `capacity` is the machine's core count; `running` counts the lane's running calls plus each test-suite slot holder outside the lane at half the cores (`floor(capacity / 2)`).
  - Without `--repository` the repository is the one the working folder belongs to, matched by its git common directory.
- **Red flags:**
  - More than one line, or any text besides the JSON, on a lane that can be read.
  - `capacity` differing from the core count.
  - A test suite running in another worktree adding nothing to `running`.

### 2. Ask about a named repository and see congestion
- **URL:** the terminal: `ct-lane state --repository dispatch`.
- **Action:** Ask by the repository's shown name while several heavy runs are waiting.
- **Should feel:** The answer matches what the machine feels like: congested when demand has stayed above the cores for the last minute, not on one momentary spike.
- **Should understand:**
  - `demand` is `running + waitingWeight` right now; `demandLastMinute` is that demand averaged over the last 60 seconds, from live entries and recent runs.
  - `congested` is true only when `demandLastMinute` is above `capacity` (exactly at capacity is not congested).
  - `repositoryHeavy` is true when that repository's worktrees held a median of 5 core-minutes or more of lane weight each over the last 7 days.
  - `hold` is true only when the mode is `holding`, `congested` is true and `repositoryHeavy` is true.
- **Red flags:**
  - `hold` true while the mode is recording, or with `CI` set.
  - Two repositories with the same folder name counted apart when asked by name (they are counted together on purpose; callers holding the key ask by key).

### 3. Read the state where the lane cannot be read, or with a typo
- **URL:** the terminal, with the lane's temp folder replaced by a file, or with a mistyped flag.
- **Action:** Run `ct-lane state`, then `ct-lane state --repo x`, then `ct-lane state --repository`.
- **Should feel:** Told plainly that the lane is unavailable — and safe: a reader that gets no answer treats the lane as not congested.
- **Should understand:**
  - An unreadable lane prints `ct-lane: the machine lane is unavailable (<CODE>: <message>).` on stdout, no JSON, exit 1.
  - An unknown flag or a missing value prints `usage: ct-lane state [--repository <name>]` on stderr, exit 2.
  - Bare `ct-lane` prints the lane's one-line summary (Lane views, #6862); `ct-lane --help` lists every subcommand; `ct-lane state --help` prints the state line alone.
  - Outside any git repository, without `--repository`, `repositoryHeavy` and `hold` are false.
- **Red flags:** A stack trace instead of the one unavailable line; JSON printed alongside the unavailable line; exit 0 on an unreadable lane.

## Origin
- Created during build of #6856 (Lane queue and state, part of the heavy-run lane order #6852, `docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/`).
- Related: `switch-the-machine-lane-mode-6854.md` (setting the mode this command reports) and `queue-verify-runs-behind-a-machine-wide-slot-5119.md` (the suite slot whose holders the lane counts).
