#!/bin/sh
# tools/gh-census/gh-shim.sh — a pass-through `gh` that records each call, for the GitHub call census (#6658).
#
# Installed as `gh` in a directory that comes before the real gh on PATH (a measured run's own PATH, or ~/bin for a
# fleet window). Each call appends one record to $GH_CENSUS_DIR/calls.nul and then execs the real gh with the same
# arguments, so stdout, stderr, the exit code and the process's signals are the real gh's. Recording is best effort:
# nothing it does can fail the call, and it records only while $GH_CENSUS_DIR/until holds an epoch second still in
# the future, so a shim left behind after its window goes quiet on its own.
#
# A record is NUL-terminated fields, each cut to 300 bytes so one record stays small enough to land in one write:
#   GHC1, UTC time, pid, parent pid, session id, cwd, parent command, argc, then each argument.
# tools/gh-census/report.js reads it.

REAL_GH="${GH_CENSUS_REAL_GH:-/opt/homebrew/bin/gh}"
CENSUS_DIR="${GH_CENSUS_DIR:-$HOME/.cache/claude-tweaks/gh-census}"

{
  until_epoch=$(cat "$CENSUS_DIR/until")
  now_epoch=$(date -u +%s)
  if [ -n "$until_epoch" ] && [ "$now_epoch" -lt "$until_epoch" ]; then
    parent_cmd=$(ps -o command= -p "$PPID")
    # The log can carry private-repo text from gh's arguments, so it is created owner-only. The umask is set in a
    # subshell so the real gh below keeps the caller's umask.
    (
      umask 077
      printf '%.300s\0' GHC1 "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$$" "$PPID" "${CLAUDE_CODE_SESSION_ID:-}" "$PWD" \
        "$parent_cmd" "$#" "$@" >> "$CENSUS_DIR/calls.nul"
    )
  fi
} 2>/dev/null

exec "$REAL_GH" "$@"
