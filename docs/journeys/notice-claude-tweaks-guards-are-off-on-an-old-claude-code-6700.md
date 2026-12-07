---
files:
  - plugin/bin/lib/hooks/session-start.js
  - plugin/hooks/hooks.json
---

# Notice That claude-tweaks' Guards Are Off on an Old Claude Code

**Persona:** a developer on a machine whose Claude Code has not been updated in a while (older than 2.1.139). They update claude-tweaks to a release where the per-tool-call hooks run in exec form. They do not know that their Claude Code ignores exec form's `args`, so every per-call hook fails before it does anything.
**Goal:** learn at the start of the session, before relying on the write gate, the commit and push checks or the `worktree-always` guard, that those guards are off, and what fixes it.
**Entry point:** start or resume a Claude Code session (`claude`) in any project with claude-tweaks enabled.
**Success state:**
- The model's first reply passes on the warning: this Claude Code is older than 2.1.139, every per-tool-call claude-tweaks guard is off for this session, and the fix is to upgrade Claude Code to 2.1.139 or later.
- After the upgrade, a new session carries no such warning, and the per-call guards run again.

## Steps

### 1. Open a session on the old client
- **URL:** `claude`, run from the project directory
- **Action:** Start a session the usual way.
- **Should feel:** Nothing new happens at start: no prompt, no pause. The session-start hooks still run, because SessionStart, SessionEnd and PreCompact keep the shell-form `hooks.sh` registration that every Claude Code version runs. The only change is one more paragraph in the model's context.
- **Should understand:** Claude Code exports its own version to a SessionStart hook as `AI_AGENT=claude-code_<major>-<minor>-<patch>_<role>`, measured on 2.1.138 (`docs/reference/exec-form-hooks-probe.md`, section (d)). The client sets this value itself and overwrites any value inherited from a parent process. `session-start` compares it to 2.1.139, the first version that runs exec-form `args`.
- **Red flags:** A warning on 2.1.139 or newer. A start-up error or a stop. An `AI_AGENT` that is missing or does not parse produces a warning anyway.

### 2. Read the relayed warning
- **URL:** the model's first reply
- **Action:** Read the warning the model passes on.
- **Should feel:** Told plainly, not alarmed. One paragraph names what is off (the write gate, the commit and push checks, the `worktree-always` guard, run event logging), why (the client is older than 2.1.139), and the one fix (upgrade).
- **Should understand:**
  - The session-start banner, including `claude-tweaks: worktree-always: ON`, still prints, because the session hooks run. On this client the banner describes policy, not a live guard.
  - Each tool call may show a non-blocking hook error. Claude Code ignores `args` and runs bare `node`, which reads the hook JSON on stdin as a script and exits 1 (`docs/reference/exec-form-hooks-probe.md`, section (b)). That error is the same off-guard condition, not a second problem.
  - The warning runs on every session-start firing, so a resumed, cleared or compacted session repeats it until the client is upgraded.
- **Red flags:**
  - The model treats the guards as live: it relies on a deny that never comes, or tells the user an edit was checked.
  - The model upgrades Claude Code itself instead of telling the user.

### 3. Upgrade, then confirm the warning is gone
- **URL:** the Claude Code update the user normally runs, then a new `claude` session
- **Action:** Upgrade Claude Code to 2.1.139 or later and start a new session.
- **Should feel:** Closed. The new session's context carries no too-old warning, and a covered write in a `worktree-always` project outside a worktree is denied again.
- **Should understand:** On 2.1.139 and later the per-call hooks start `node` directly with `hooks.js <event>` and no shell (`plugin/hooks/hooks.json`).
- **Red flags:** The warning persists on 2.1.139 or newer. A per-call guard still does not fire after the upgrade.

## Origin

Created during the build of #6700 (run `2026-12-06T214906-spec-6700`), which moved the per-tool-call hooks to exec form. The final whole-branch review found that a client older than 2.1.139 got no runtime signal while the session-start banner still printed. A live probe on 2.1.138 then found the `AI_AGENT` version signal this warning reads. Related journey: `keep-hooks-running-when-node-is-not-on-path-5392.md`, the other session whose per-call guards are off.
