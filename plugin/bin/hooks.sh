#!/bin/sh
# bin/hooks.sh — node-resolving launcher for bin/hooks.js (#5392). The
# session-start, session-end and pre-compact registrations run
# `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>`; this script finds a node
# and execs hooks.js with the same arguments, so stdout, stderr and exit
# status are exactly hooks.js's. The per-call events run node in exec form
# (#6700) and never reach this script. A node found off the PATH (rungs 2
# and 3) runs hooks.js with CLAUDE_TWEAKS_NODE_OFF_PATH=1; the PATH rung
# leaves it unset.
#
# Never-break-a-session invariant (docs/hooks.md): every path with no node
# found drains stdin and exits 0; its only output is the session-start
# warning, a fixed literal. Nothing before the exec reads stdin or writes to
# stderr.
#
# POSIX sh only: this must run under dash (ubuntu /bin/sh) and bash 3.2
# (macOS /bin/sh). No [[, local, function, arrays, $'...', source, echo -e,
# <(...), ${v//...}, or == inside [ ]. No set -e and no set -u.
#
# Test seam: CLAUDE_TWEAKS_NODE_CANDIDATES, when set (empty included), holds
# one absolute path per line and replaces the whole well-known list. It never
# replaces `command -v node` or the saved-path rung.
#
# Windows: Claude Code runs a hook command through Git Bash on Windows (or
# PowerShell when Git Bash is not installed) — "The `command` string is passed
# to a shell: `sh -c` on macOS and Linux, Git Bash on Windows, or PowerShell
# when Git Bash isn't installed" (code.claude.com/docs/en/hooks.md, "Exec form
# and shell form"). Git Bash is a stated Windows requirement of this launcher.

case $0 in
  */*) dir=${0%/*} ;;
  *) dir=. ;;
esac
hooks_js=$dir/hooks.js

# 1. node on PATH. An inherited CLAUDE_TWEAKS_NODE_OFF_PATH never reaches it.
unset CLAUDE_TWEAKS_NODE_OFF_PATH
if command -v node >/dev/null 2>&1; then exec node "$hooks_js" "$@"; fi

# 2. The node path saved at session start. A missing trailing newline still
# counts; a missing file prints nothing.
p=
{ IFS= read -r p < "$HOME/.claude-tweaks/node-path"; } 2>/dev/null
if [ -n "$p" ] && [ -f "$p" ] && [ -x "$p" ]; then CLAUDE_TWEAKS_NODE_OFF_PATH=1 exec "$p" "$hooks_js" "$@"; fi

# 3. Well-known installs, one path per line.
default_candidates() {
  nvm=${NVM_DIR:-$HOME/.nvm}
  a=
  { IFS= read -r a < "$nvm/alias/default"; } 2>/dev/null
  # Only a literal version is used. An alias with a `/` (`lts/*`) names no
  # directory; `node` or `22` names one that does not exist, so its candidate
  # just misses. An alias can hold `22.1.0` without the `v` its
  # versions/node/v22.1.0 directory carries, so a bare version also tries
  # the `v` spelling: the same version, not a guess.
  if [ -n "$a" ]; then
    case $a in
      */*) ;;
      *)
        printf '%s\n' "$nvm/versions/node/$a/bin/node"
        case $a in
          v*) ;;
          *) printf '%s\n' "$nvm/versions/node/v$a/bin/node" ;;
        esac
        ;;
    esac
  fi
  printf '%s\n' "$HOME/.volta/bin/node"
  printf '%s\n' /opt/homebrew/bin/node
  printf '%s\n' /usr/local/bin/node
  if [ -n "${FNM_DIR:-}" ]; then
    printf '%s\n' "$FNM_DIR/aliases/default/bin/node"
  else
    printf '%s\n' "$HOME/.local/share/fnm/aliases/default/bin/node"
    printf '%s\n' "$HOME/Library/Application Support/fnm/aliases/default/bin/node"
    printf '%s\n' "$HOME/.fnm/aliases/default/bin/node"
  fi
}

if [ "${CLAUDE_TWEAKS_NODE_CANDIDATES+set}" = set ]; then cands=$CLAUDE_TWEAKS_NODE_CANDIDATES
else cands=$(default_candidates)
fi
# Split on newlines only, with globbing off: a candidate path can hold spaces
# (`Library/Application Support/fnm`) or glob characters. Both are restored
# before the exec and after the loop.
nl='
'
saved_ifs=$IFS; IFS=$nl; set -f
for c in $cands; do
  if [ -f "$c" ] && [ -x "$c" ]; then IFS=$saved_ifs; set +f; CLAUDE_TWEAKS_NODE_OFF_PATH=1 exec "$c" "$hooks_js" "$@"; fi
done
IFS=$saved_ifs; set +f

# 4. No node. session-start prints a warning; every other event prints
# nothing. Stdin is drained so the writer never sees EPIPE, and the exit is 0
# on every path. Output is a fixed literal only: no input is ever
# interpolated.
cat >/dev/null 2>&1
case $1 in
  session-start) printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"claude-tweaks: hooks cannot run in this session because no `node` was found: not on the PATH Claude Code started with, not at the path saved by an earlier session, not at a well-known install location. Every claude-tweaks guard is off for this session (the write gate, the commit and push checks, the worktree-always guard, run event logging). Tell the user this in your next reply, and if this project sets worktree-always, stop making repository edits. The fix is to quit and restart Claude Code from a shell where `node` resolves (`command -v node` prints a path)."}}' ;;
esac
exit 0
