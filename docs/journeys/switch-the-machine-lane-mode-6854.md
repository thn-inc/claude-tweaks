---
files:
  - plugin/bin/ct-lane
  - plugin/bin/lane.js
  - plugin/bin/lib/lane/mode.js
  - plugin/bin/lib/lane/paths.js
  - plugin/bin/lib/lane/lock.js
  - plugin/bin/lib/lane/log.js
  - plugin/bin/lib/hooks/lane.js
---

# Switch the Machine Lane's Mode

**Persona:** The developer who owns this Mac and runs several Claude Code sessions on it at once, deciding when the machine-wide heavy-run lane should start recording and, later, holding.
**Goal:** See what mode the lane is in, switch it to recording, preview what holding would change, and switch to holding only after reading that preview — knowing no plugin update will ever flip it behind their back.
**Entry point:** `ct-lane mode` in a terminal (or `! ct-lane mode …` typed into a session), by full path `sh "{plugin}/bin/ct-lane" mode …` when the launcher is not on PATH.
**Success state:** `ct-lane mode` prints `holding since <day>, set by a person. No update changes it.`; `~/.claude-tweaks/lane/mode.json` holds `{"v":1,"mode":"holding",…,"setBy":"person"}`; and the day log `~/.claude-tweaks/lane/log/<UTC day>.jsonl` has one `mode` line per switch, each naming the mode it came from.

## Steps

### 1. Check the mode on a fresh install
- **URL:** the terminal: `ct-lane mode`.
- **Action:** Run it before anyone has switched the lane.
- **Should feel:** Reassured that installing the build changed nothing on this machine.
- **Should understand:**
  - `off (as shipped). Nothing is recorded and nothing waits. To record: ct-lane mode recording`, exit 0.
  - Reading the mode creates no folder: `~/.claude-tweaks/lane` and `<tmpdir>/ct-lane` stay absent.
- **Red flags:**
  - Any folder or file appearing under `~/.claude-tweaks/lane` after a read.
  - A mode other than off without a person having switched it.

### 2. Switch to recording
- **URL:** the terminal: `ct-lane mode recording`.
- **Action:** Switch the lane on in recording mode.
- **Should feel:** A deliberate, logged choice, with a clear warning about sessions that will not pick it up yet.
- **Should understand:**
  - First line `recording since <day>, set by a person. The lane recognises, weighs and logs heavy runs; nothing waits.`, exit 0.
  - When sessions started before this build are still running, a second line names them oldest first: `3 sessions started before this build run without the lane until they are restarted: studio-drain-1, flow-hub-830, ct-release`; a session whose folder cannot be read is named `pid <n>`.
  - Only a person switches the mode. When Claude runs `ct-lane mode …`, the hook refuses the call with `ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ct-lane mode <value>`, and the person types that line themselves (#6858).
  - If the sessions cannot be listed, `could not list the sessions started before this build (<reason>). Restart long-lived sessions so they run the lane.` — the switch still stands.
- **Red flags:**
  - The switch silently failing (exit 0 with no `mode.json`).
  - An empty sessions result on a machine with older sessions running (a locale or parse problem).

### 3. Preview holding
- **URL:** the terminal: `ct-lane mode holding` (no `--confirm`).
- **Action:** Ask what holding would change on this machine.
- **Should feel:** Informed before committing — nothing switches yet.
- **Should understand:**
  - The block starts `Not switched yet. Holding is unproven until the first machine's verdict. On this machine it changes two things:`, names dispatch's queue pull holding claims for 3 minutes at most, lists the repositories the lane has seen that set no suite limit, and ends `To switch: ct-lane mode holding --confirm`.
  - Repositories whose checkout is gone or not a plain `.git` checkout are listed under `  Not checked, because their checkout is gone or unreadable: …`.
  - `mode.json` is byte-identical afterwards.
- **Red flags:**
  - The mode changing on a preview.
  - A repository whose policy sets nothing missing from the no-limit list (the schema default of 1 read as a limit).

### 4. Switch to holding
- **URL:** the terminal: `ct-lane mode holding --confirm`.
- **Action:** Confirm the switch after reading the preview.
- **Should feel:** Final and owned: the mode is the person's, not the plugin's.
- **Should understand:** `holding since <day>, set by a person. No update changes it.`, exit 0; the day log gains a `mode` line with `previous` set to the mode before.
- **Red flags:** The sessions line printing here (it belongs to the switch to recording only); a second `mode.json` writer.

### 5. Read the mode where the lane cannot run, and recover a broken file
- **URL:** the terminal, on a shell with `CI` set, on Windows, or with a damaged `mode.json`.
- **Action:** Run `ct-lane mode`, then `ct-lane mode recording` on Windows, then `ct-lane mode off` to reset.
- **Should feel:** Told plainly why the lane is off here and how to get back to a known state.
- **Should understand:**
  - With `CI` (or `CLAUDE_CODE_REMOTE`) set and a stored recording mode, a second line says `Here the lane behaves as off: CI is set.`
  - On Windows, switching on prints `ct-lane: switching the lane on is refused on Windows in this order. Nothing changed.`, exit 2; `ct-lane mode off` still works everywhere.
  - A damaged `mode.json` prints `ct-lane: the mode file is unreadable (<message>). The lane behaves as off. To reset it: ct-lane mode off`, exit 1; the next switch replaces the file and logs `"previous":"off"`.
  - A typo prints `usage: ct-lane mode [off|recording|holding [--confirm]]` on stderr, exit 2.
- **Red flags:** A stored mode shown as active on a shell where the lane behaves as off, with no second line; a refusal that wrote anything.

## Origin
- Created during build of #6854 (Lane files and mode, part of the heavy-run lane order #6852, `docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/`).
- Updated during the build of #6858: the hook refuses a mode change Claude types (step 2). After switching to recording, see `let-sessions-record-heavy-runs-6858.md`.
- Related: `run-a-test-command-through-ct-test-run-6629.md` (the launcher pattern `ct-lane` copies) and `queue-verify-runs-behind-a-machine-wide-slot-5119.md` (the suite slot the lane sits beside).
