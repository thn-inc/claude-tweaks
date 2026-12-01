---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/resume.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/allowance.js
  - plugin/bin/lib/engine/lock.js
  - plugin/engine/briefs/implement.md
  - tests/bin-lib/engine/once.test.js
  - tests/bin-lib/engine/engine-signal.test.js
---

# Run One Named Item Through Build and Test With `engine once`

**Persona:** the maintainer of a repository that has a project card on main, sitting at a terminal in a checkout of it on the machine the engine is set up on (macOS, with the engine's GitHub credential in the keychain).
**Goal:** take one small, ready, granted issue from Schedule to a passed Test without steering the work, and be able to close the lid at any moment and lose no more than the running step.
**Entry point:** `node plugin/bin/engine.js once #N --unchecked` (or `once #N` when a fresh allowance file exists).
**Success state:** the last line of the item reads `test · affected      passed`, the branch `item/{N}-{run}` is on GitHub, the issue is claimed for a year, and the exit code is 0.

## Steps

### 1. Name the item and become the engine
- **URL:** `node plugin/bin/engine.js once #N` and its first line
- **Action:** type it in the checkout. With no allowance file the command prints `refused: no allowance file.` and the exact command to run anyway, then exits 1 with nothing saved. With `--unchecked`, or with a fresh file, the first line is `no engine is running on this machine: this terminal is the engine until it exits`.
- **Should feel:** plain about who does what. The terminal either is the engine or hands the item to the one that is.
- **Should understand:**
  - An engine that already runs takes the item: one line, `handed to the running engine (since {HH:MM}) · it is next in {owner/name} · ...`, and exit 0.
  - `--unchecked` stands in for a missing, unreadable or reserve-less file only. A valid file without room still waits.
- **Red flags:**
  - More than one line when an engine already runs.
  - A refused command that left a claim, a checkpoint or a lock.

### 2. Read why an item was not admitted
- **URL:** the line `refused ({reason}): ...`
- **Action:** match the reason (`not-small`, `not-ready`, `not-granted`, `blocked`, `body-too-long`, `screen-path`, `part-of-an-order`, `conventions-too-long`, `claimed`), fix it on the issue, and name the item again.
- **Should feel:** specific. The line names the number or the path that decided it.
- **Should understand:** the project card, the convention documents and the policy are read from main on GitHub, so an edit in the checkout changes nothing until it is merged.
- **Red flags:** a second `refused` event for the same item and reason; a claim on a refused item.

### 3. Watch Build and Test
- **URL:** the lines `admitted · claimed · branch ...`, `build · implement    worker started ...`, `build · commit       pushed ...`, `test · affected      passed ...`
- **Action:** watch or walk away. A failing test prints `→ back to build (trip N of 2)` and a fresh worker starts with the failing output.
- **Should feel:** unhurried. Every line is a move that is already on disk. A line the run of an item prints starts with `#{N}` and two spaces, which the lines quoted in these steps leave out.
- **Should understand:** a visit has two tries, an item has two trips back, and a third holds it (`third-trip-back`). A held item is never run again by this command: naming it prints `held ({reason}): ...` and exits 1.
- **Red flags:**
  - A change under a card `screens` path that reached Test.
  - A local path, a token or a person's name in `events.jsonl`.

### 4. Stop it and go on
- **URL:** Ctrl-C (exit 130), a closed terminal (129), a reboot; then `engine once` with no item
- **Action:** stop it in the middle of Build. Type `engine once` again: it kills a worker that is still alive, counts its tokens once, restores the working copy and repeats only that step.
- **Should feel:** boring. Going on is the same command as starting.
- **Should understand:** a restart uses no try and no trip. A second restart in the middle of the same step stops the engine with one line naming the fault; the next `engine once` tries again.
- **Red flags:**
  - Two `planned` events, two claims or two commits for one item.
  - A worker started while an earlier one may still be alive.

## Origin
- Created during the build of #6384 (run `2026-11-30T184001-spec-6384`), which added the `engine once` command, the lock, the checkpoints and events, admit, the claim, the working copy, the Build and Test steps and the resume.
