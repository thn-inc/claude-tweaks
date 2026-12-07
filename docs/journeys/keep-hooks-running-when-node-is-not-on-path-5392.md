---
files:
  - plugin/hooks/hooks.json
  - plugin/bin/hooks.sh
  - plugin/.gitattributes
  - plugin/bin/lib/hooks/session-start.js
  - docs/hooks.md
---

# Keep claude-tweaks Hooks Running When `node` Is Not on the Session's PATH

**Persona:** a developer on macOS whose `node` comes from nvm (or fnm, asdf, Volta) loaded lazily in `~/.zshrc`. Some days they start Claude Code from an app launcher or an IDE terminal whose PATH has no `node`. Their project sets `worktree-always: true` in `.claude-tweaks/policy.yml`. Step 5 follows a teammate on the same project who runs Claude Code on Windows with Git for Windows installed.
**Goal:** every claude-tweaks hook either runs under a real `node` or says loudly that it cannot. A session never runs on with every guard silently off.
**Entry point:** any Claude Code session start with the claude-tweaks plugin enabled.
**Success state:** in the common case the hooks run exactly as before, through the node on PATH (per-call events, exec form) or the one `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh"` found (session-start, session-end, pre-compact). When the launcher found node off PATH, it exports `CLAUDE_TWEAKS_NODE_OFF_PATH=1` and `session-start` warns that every per-call guard is off; in a `worktree-always` project it also tells the model to stop making repository edits until a restart. When no node is findable anywhere, the session's first context tells the model (and so the user) that the guards are off and to restart from a shell where `command -v node` prints a path, and always adds, in its own words, "if this project sets worktree-always, stop making repository edits". Both stop-editing sentences are advisory, never a deny.

## Steps

### 1. Start a session from a normal shell — node on PATH
- **URL:** `claude` started from a terminal where `command -v node` prints a path
- **Action:** start the session and work as usual.
- **Should feel:** nothing changed. No new message, no extra latency anyone would notice: the per-call hooks start `node hooks.js <event>` directly (exec form, no shell), and only the session-start, session-end and pre-compact hooks go through the launcher, which adds one `sh` startup, about 2ms on a 2026 MacBook, before it `exec`s `node hooks.js <event>`.
- **Should understand:** `session-start` now saves that node's path to `~/.claude-tweaks/node-path`. It writes only when the stored path differs, and a failed write never changes the hook's output. On a day PATH loses `node`, this is what lets step 2's session events still run and its `session-start` raise the off-PATH warning.
- **Red flags:** any hook output or exit status that differs from what `node plugin/bin/hooks.js <event>` prints for the same input. A `~/.claude-tweaks/node-path` rewritten on every session start (its mtime should move only when the node changes).

### 2. Start a session where PATH has no `node` — saved path or a well-known install exists
- **URL:** `claude` started from an app launcher, or a shell where nvm has not loaded
- **Action:** start the session and run a covered write, for example `git commit` from the main checkout.
- **Should feel:** told once, at the start, that the guards are off. The model's first reply says `node` is not on the PATH this session started with, that every per-tool-call claude-tweaks guard (the write gate, the commit and push checks, the worktree-always guard, run event logging) is off for this session, and that the fix is to restart Claude Code from a shell where `command -v node` prints a path. In this `worktree-always` project it also says to stop making repository edits until that restart. The covered write is not gated: its hooks cannot start `node`, Claude Code shows a non-blocking `hook failed` notice, and the call goes through.
- **Should understand:** the per-call events run in exec form, which needs `node` on the PATH the session started with, so here they never run; decision 0044 accepts that loss. The session events still go through the launcher, which tries, in order: `command -v node`, then the saved `~/.claude-tweaks/node-path` when it names an executable file, then the nvm default alias when it names a literal version directory (`lts/*`, `node` and partial versions like `22` are skipped, never guessed), then `~/.volta/bin/node`, `/opt/homebrew/bin/node`, `/usr/local/bin/node`, and fnm's default alias. The first hit is `exec`ed with no probe, so a hit that cannot run `hooks.js` (an asdf shim with no version set) fails as before. A hit after the PATH rung runs with `CLAUDE_TWEAKS_NODE_OFF_PATH=1`, which `session-start.js` reads to add `NODE_OFF_PATH_WARNING`, plus `NODE_OFF_PATH_STOP_EDITS` when `resolveWorktreeAlways` finds the policy on.
- **Red flags:** no off-PATH warning in this session. The warning in a step-1 session, where `node` is on PATH. The stop-editing sentence in a project without `worktree-always`. A session-start, session-end or pre-compact hook exiting 127 (`/bin/sh: node: command not found`) while a saved path or a well-known install exists. Any stderr from the launcher itself before it hands off to node.

### 3. Start a session where no node can be found at all
- **URL:** `claude` started with PATH lacking `node`, no `~/.claude-tweaks/node-path`, and no install at a well-known location
- **Action:** start the session and send the first prompt.
- **Should feel:** loud and unambiguous, not broken. The model's first reply says claude-tweaks hooks cannot run because no `node` was found, that the guards are off, and that the fix is to quit and restart Claude Code from a shell where `node` resolves. Apart from a non-blocking `hook failed` notice on tool calls, nothing about the session errors out.
- **Should understand:** with no node, `hooks.sh` reads stdin to EOF, always exits 0, and prints only fixed JSON literals. `session-start` prints one `additionalContext` warning. Every other event prints nothing, and the per-call events never reach the launcher. A project is warned, never blocked, because the plugin is often enabled user-wide. The full per-event contract, the resolution order and the Windows requirement are `docs/hooks.md`'s "Node launcher (#5392)" bullet.
- **Red flags:** a session that runs on with no warning at all, which is the 2026-11-13 ungated build this record exists to prevent. A non-zero hook exit. Any text from the stdin payload echoed into hook output.

### 4. Try to edit in a `worktree-always` project with no node — main checkout or a linked worktree
- **URL:** a Bash, Edit, Write or NotebookEdit tool call in the step-3 session, in a repo whose main checkout's `.claude-tweaks/policy.yml` sets `worktree-always: true`
- **Action:** let the agent attempt the edit.
- **Should feel:** warned, not stopped. Nothing denies the edit: its hooks cannot start `node`, so the call goes through with a non-blocking `hook failed` notice. What holds the model back is the session's first context, which says "if this project sets worktree-always, stop making repository edits", so the model should hold the edit and tell the user why, naming the restart as the way out.
- **Should understand:** the sentence is the `hooks.sh` no-node literal. In this session no node exists, so `session-start.js` never runs and its `NODE_OFF_PATH_STOP_EDITS` cannot appear. The launcher holds no policy reader and no deny since #6700 (decision 0044), so the sentence is unconditional and scopes itself in its own words: it appears in every project, with or without the policy. It is advisory text.
- **Red flags:** any deny issued by the launcher, which has none to issue. The stop-editing sentence missing from the session's first context. The model making the edit without telling the user the guards are off.

### 5. Run the plugin on Windows
- **URL:** Claude Code on Windows with Git for Windows installed
- **Action:** start a session.
- **Should feel:** the same as step 1. The per-call hooks start `node.exe` directly in exec form, with no shell. Claude Code runs only the session-start, session-end and pre-compact commands through Git Bash, which ships `sh`.
- **Should understand:** `plugin/.gitattributes` keeps `hooks.sh` LF even on a `core.autocrlf` checkout, since `sh` cannot run a CRLF script. Without Git Bash, Claude Code falls back to PowerShell and there is no `sh`, so the session-start, session-end and pre-compact hooks fail; the per-call hooks run in exec form and are unaffected. Git Bash is therefore a stated Windows requirement for those three hooks in README's Dependencies table.
- **Red flags:** `hooks.sh` checked out with CRLF line endings. Hooks failing on a Windows machine that has Git Bash.

## Origin
- Created during build of #5392. On 2026-11-13 a whole session ran with all claude-tweaks gates failed open because the session's PATH had no `node`: each hook exited 127, which Claude Code reports only as a non-blocking error. The registrations then ran through the POSIX `sh` launcher `plugin/bin/hooks.sh` (#6700 narrowed that to the three session events), and `session-start` saves the node path for the launcher's second rung. Record #6700 later moved the per-call events to exec form and removed the deny (decision 0044). Plan review settled Git Bash as the Windows requirement, plus the deny scope (only the four write tools, matched on `tool_name`) and the cwd source (the process cwd, never the stdin `cwd`; a live probe found the two equal after a Bash `cd`), which #6700 removed along with the launcher's policy and cwd reads (decision 0044).
- Related journeys: `run-shell-loops-without-a-hook-storm-3074.md` (same registrations; `exec` keeps one process per hook), `recover-from-a-bookkeeping-stamp-deny.md` (another deny the pre-tool-use hook issues).
