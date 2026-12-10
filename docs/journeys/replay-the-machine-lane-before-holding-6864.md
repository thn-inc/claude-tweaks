---
files:
  - tools/lane-replay.js
  - tools/lane-replay-stand-in.js
  - tests/lane-replay.test.js
  - plugin/bin/lib/lane/queue.js
  - plugin/bin/lib/lane/wait-bound.js
  - plugin/bin/lib/suite-slot.js
---

# Replay the Machine Lane Before Holding

**Persona:** The claude-tweaks maintainer whose first machine has recorded 7 counted days, and who must decide — before any real work waits in the lane — whether switching the lane to holding would have made the busiest recorded 20 minutes faster or slower than today's arrangement.
**Goal:** Replay one recorded day's busiest 20 minutes twice on a quiet machine, once as today and once holding, and get one gate line that says whether to switch.
**Entry point:** A terminal (not an agent's Bash call) on the machine whose lane recorded the day: `node tools/lane-replay.js --day <YYYY-MM-DD> --pass today`, the command `node tools/lane-readout.js --coverage` prints once 7 days count.
**Success state:** Both passes have run to completion, `node tools/lane-replay.js --day <D> --compare` prints the side-by-side table ending in exactly one `gate:` line, and the machine's lane mode, weights tables and log are byte-for-byte untouched.

## Steps

### 1. Start the today pass on a quiet machine
- **URL:** `node tools/lane-replay.js --day <D> --pass today`
- **Action:** Run it from a terminal when nothing else is building. The script reads the day's run lines, picks the busiest 20 minutes, then samples CPU for 60 seconds. If no heavy run is live in the machine's lane and fewer than 2 cores are busy, it prints `quiet: no heavy run live, <x.x> of <cores> cores busy. Starting; it stops if a real heavy run starts.` and replays every heavy run as a CPU stand-in at its recorded arrival; test runs that held today's suite slot take the same slot lane again in a private slot folder.
- **Should feel:** Like starting a controlled experiment: one minute of checking, then a quiet 20-minute wait with nothing to babysit.
- **Should understand:** A busy machine refuses with `not started: the machine is not quiet (<n> heavy runs live, <x.x> of <cores> cores busy). Run it when nothing else is building.` and exit 3, creating no file; a day with no usable run lines says `no runs: the lane's log has no run lines for <day>.` (exit 3). Typed through an agent's Bash call, the replay's own CPU lands in the machine's lane and the quiet check refuses — run it by hand.
- **Red flags:** A pass that starts while a real build is running; a refusal that leaves a temp folder or a result file behind.

### 2. Let a real heavy run stop the pass
- **URL:** the `stopped:` line
- **Action:** If a real heavy run enters the machine's lane mid-pass, the script stops every stand-in and the `git status` probe, removes its temp folder and prints `stopped: a real heavy run started (<command> in <repository> · <worktree>). Nothing was kept; run the pass again when the machine is quiet.` (exit 3). Ctrl-C does the same cleanup and exits 130.
- **Should feel:** Safe to interrupt: nothing half-finished survives, and the next attempt starts clean.
- **Should understand:** The check reads the machine's lane once a second, so a run that starts and ends between two reads is not seen; load outside the lane (an IDE indexing, Docker) is not detected at all.
- **Red flags:** A stopped pass that writes a result file; stand-in workers still spinning after the stop (the next quiet check would refuse).

### 3. Run the holding pass
- **URL:** `node tools/lane-replay.js --day <D> --pass holding`
- **Action:** Run it, on the same or a later day, under the same quiet conditions. This pass drives the lane's real queue in a lane folder of its own, each stand-in waiting for room with the wait bound the lane would have given that run. It ends `pass "holding" done: <n> heavy runs, <m> min.`
- **Should feel:** Identical to step 1 from the keyboard — the difference is all inside.
- **Should understand:** The holding pass never holds weight in the machine's real lane and never takes a real suite slot; a replay lane it cannot read stops it with `stopped: the replay's own lane could not be read (<reason>).` (exit 1).
- **Red flags:** An entry appearing in the machine's own `entries/` folder during the pass; a holding pass that waited on a real test suite.

### 4. Compare and read the gate line
- **URL:** `node tools/lane-replay.js --day <D> --compare`
- **Action:** Read the table — median and p90 time from first asking to verdict, the short command's median latency, runs started without room, and how many today stand-ins waited for today's suite slot — then the gate line: `gate: holding is no worse on time to verdict and on the short command.` or `gate: holding is worse on <…>. Do not switch to holding.`
- **Should feel:** Decisive: one line answers "switch or not", with the evidence above it.
- **Should understand:** Holding passes only when both medians are within 5% of today's; the gate is one run of each pass with no noise floor, so a maintainer who doubts a close result runs both passes again. A missing pass names the exact command to run; passes that replayed different runs (different window, run count or left-out count) are refused with `no comparison: the two passes replayed different runs; run both passes again.` (exit 3).
- **Red flags:** A gate line printed from a malformed or hand-edited result file; two gate lines; `NaN` in the table.

## Origin
- Created during build of #6864 (Lane replay script), part of the heavy-run lane order #6852
- Steps 1-4 built in this session
- Related specs: #6865 (Lane readout script, which prints the replay command), #6856 (Lane queue and state), #6866 (Recording and the switch to holding)
