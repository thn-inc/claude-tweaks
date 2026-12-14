'use strict';
// The failing base's verdict helpers (#7000, #7001): the test id of a failing line, the verdict key and its inverse, the count of
// failing tests and the machine's facts that differ. Pure, and a leaf: base-state.js and base-issue.js both require it, and it
// requires neither, so the two need no lazy require to reach it.

// What separates a stored failing line's test from its failure's first message line (base-test.js's failingLinesWithText):
// eight spaces, which a collapsed line never holds otherwise, so the id is everything before it.
const FAILURE_SEP = ' '.repeat(8);

// A stored failing line as { id, text }: what comes before FAILURE_SEP and what follows it ('' for a bare line), each trimmed.
function splitFailureLine(line) {
  const whole = String(line).trim();
  const sep = whole.indexOf(FAILURE_SEP);
  if (sep < 0) return { id: whole, text: '' };
  return { id: whole.slice(0, sep).trim(), text: whole.slice(sep + FAILURE_SEP.length).trim() };
}

// A failing line up to its failure text: the file and the test name, without the runner's marker, duration or directive.
// Cut at FAILURE_SEP first, so the verdict key never changes with a failure's message.
function testIdOf(line) {
  return splitFailureLine(line).id
    .replace(/^not ok \d+ - /, '').replace(/^✖ /, '')
    .replace(/\s+#\s*(?:SKIP|TODO)\b.*$/i, '').replace(/\s+\(\d+(?:\.\d+)?ms\)$/, '').trim();
}
// The failure's first message line a stored failing line carries after FAILURE_SEP, or '' for a bare line.
function failureTextOf(line) {
  return splitFailureLine(line).text;
}
const idSet = (lines) => [...new Set((lines || []).map(testIdOf))].sort();
const verdictKey = (failure, lines) => [failure, ...idSet(lines)].join('\n');
// verdictKey's inverse: retryPendingClose rebuilds the failing entry onPassed reads from a stored key. The ids come back as
// lines, and testIdOf leaves an id unchanged, so verdictKey(failure, tests) gives the key again.
function splitVerdictKey(key) {
  const [failure, ...tests] = String(key).split('\n');
  return { failure, tests };
}
const failingCount = (lines) => idSet(lines).length;

function factLines(then, now) {
  const parts = [];
  const show = (v) => (v === null || v === undefined ? 'unknown' : v);
  for (const [key, label] of [['git', 'git'], ['system', 'the system'], ['node', 'node']]) {
    const a = then ? then[key] : undefined;
    const b = now ? now[key] : undefined;
    if ((a === undefined ? null : a) !== (b === undefined ? null : b)) parts.push(`${label} ${show(a)} → ${show(b)}`);
  }
  return parts;
}

module.exports = { FAILURE_SEP, testIdOf, failureTextOf, idSet, verdictKey, splitVerdictKey, failingCount, factLines };
