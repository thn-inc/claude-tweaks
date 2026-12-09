'use strict';
// The machine lane's hook handler (#6858). This module holds the lane's side of the PreToolUse and
// PostToolUse events; the entry points are added by the tasks of that record, one at a time.
//
// modeChangeRefusal(command, cwd): the reason text when a Bash command changes the lane's mode, else
// null. The mode is a person's choice, so an agent that types `ct-lane mode <value>` is refused in
// every mode. It is best-effort against an agent typing the command (the design guards the command,
// not the file).
//
// Caught: `ct-lane mode <value>` and `node <path>/lane.js mode <value>`, at any position in an and-or
// list, pipe, sequence or background list, behind `NAME=value` words, behind `env` with its options
// and assignments, and by any path to the program.
// Not caught, deliberately: `bash -c "…"`, `sh -c`, `eval`, a script file, `xargs`, `sudo`, a command
// substitution, a program name held in a variable, and a direct write to mode.json.
//
// A load or read fault allows: this module never breaks a call it cannot read.

const path = require('path');
const { forEachCommandSegment } = require('./git-command');

const REFUSAL_PREFIX = "ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ";
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

const base = (word) => path.basename(String(word));

// The value word of a `mode <value>` call whose `mode` word is at `t[i]`, or null.
function modeValue(t, i) {
  return t[i] === 'mode' && t.length > i + 1 ? t[i + 1] : null;
}

// The refusal text for one segment's words, or null.
function refusalOf(t) {
  let i = 0;
  while (i < t.length && ASSIGNMENT_RE.test(t[i])) i += 1;
  if (i < t.length && base(t[i]) === 'env') {
    i += 1;
    while (i < t.length && (t[i].startsWith('-') || ASSIGNMENT_RE.test(t[i]))) i += 1;
  }
  if (i >= t.length) return null;
  const program = base(t[i]);
  if (program === 'ct-lane') {
    const value = modeValue(t, i + 1);
    return value === null ? null : `${REFUSAL_PREFIX}ct-lane mode ${value}`;
  }
  if (program === 'node' && i + 1 < t.length && base(t[i + 1]) === 'lane.js') {
    const value = modeValue(t, i + 2);
    return value === null ? null : `${REFUSAL_PREFIX}ct-lane mode ${value}`;
  }
  return null;
}

function modeChangeRefusal(command, cwd) {
  try {
    let found = null;
    forEachCommandSegment(command, cwd, (t, _effCwd, _quoting, again, body) => {
      if (found !== null || again || body) return;
      found = refusalOf(t);
    });
    return found;
  } catch {
    return null;
  }
}

module.exports = { modeChangeRefusal, REFUSAL_PREFIX };
