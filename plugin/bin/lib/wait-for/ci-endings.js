'use strict';

// The CI wait's endings table for `wait-for.js ci --pr`: one ending, one poll interval and one
// report line per pr-checks state. Pure — no I/O, no clock of its own (the caller passes nowMs).
//
// Closed rule, exhaustive: the rows in prVerdict are the complete set for `ci --pr`. Any other
// state is a failed read with the reason `unknown pr-checks state {state}`. Amendment, not
// escalation: a plan review that finds another state adds its row here and its test.

const { deadlineClosedWindows } = require('./marker');

const CI_PR_POLL_MS = Object.freeze({ hub: 10000, github: 60000 });
const NO_CHECKS_SECONDS = 360;
const STUCK_WINDOWS = 3;
const MERGE_TAIL = 'the merge step re-reads GitHub itself, so do not re-check by hand';

const HEX40 = /^[0-9a-f]{40}$/i;

function list(v) {
  return Array.isArray(v) ? v : [];
}

// pr-checks.js names a failing check as { name, url, inherited? }; a bare string is its name too. A nameless
// entry falls back to its url, then '?'.
function checkName(f) {
  return f && typeof f === 'object' ? (f.name ?? f.url ?? '?') : f;
}

function isNoChecks(e) {
  if (!e) return false;
  if (e.state === 'no-ci') return true;
  return e.state === 'pending' && Array.isArray(e.pending) && e.pending.length === 0 && e.headRunCount === 0;
}

function prVerdict(e) {
  const state = e && e.state;
  switch (state) {
    case 'red':
    case 'inherited-red':
      return { kind: 'end', ending: 'failed' };
    case 'green':
      return { kind: 'end', ending: 'finished' };
    case 'pending':
      return { kind: 'wait', noChecks: isNoChecks(e) };
    case 'no-ci':
      return { kind: 'wait', noChecks: true };
    case 'read-refused':
      return { kind: 'refused', resetAt: e.resetAt ?? null, reason: typeof e.reason === 'string' ? e.reason : '' };
    case 'read-failed':
    case 'gh-absent':
      return { kind: 'failed-read', reason: `the PR checks read is ${state}${typeof e.reason === 'string' ? `: ${e.reason}` : ''}` };
    default:
      return { kind: 'failed-read', reason: `unknown pr-checks state ${state}` };
  }
}

function nextPollMs(e) {
  return e && e.source && e.source.from === 'hub' ? CI_PR_POLL_MS.hub : CI_PR_POLL_MS.github;
}

function headOf(e) {
  return e && typeof e.headRefOid === 'string' && HEX40.test(e.headRefOid) ? e.headRefOid : null;
}

function sha7(e) {
  const h = headOf(e);
  return h ? h.slice(0, 7) : 'the PR head';
}

function sourcePhrase(e, nowMs) {
  const s = e && e.source;
  if (s && s.from === 'hub') {
    const at = Date.parse(s.checkedAt);
    // No clock to count from: name the time itself rather than print NaN.
    if (Number.isFinite(at) && !Number.isFinite(nowMs)) return `from the hub, checked at ${s.checkedAt}`;
    if (Number.isFinite(at)) return `from the hub, checked ${Math.max(0, Math.round((nowMs - at) / 1000))} s ago`;
  }
  return 'read from GitHub';
}

function runningCount(e) {
  const c = e.checkCounts;
  return c && Number.isFinite(c.running) ? c.running : list(e.pending).length;
}

function ciLine(ending, { envelope, nowMs, resetAt, reason } = {}) {
  const e = envelope || {};
  const sha = sha7(e);
  const src = sourcePhrase(e, nowMs);
  const c = e.checkCounts;
  switch (ending) {
    case 'finished':
      return `CI finished for ${sha}: all ${c && Number.isFinite(c.total) ? `${c.total} ` : ''}checks passed · ${src} · ${MERGE_TAIL}`;
    case 'failed': {
      const names = list(e.failing).map(checkName);
      return `CI failed for ${sha}: ${names.length ? `${names.join(', ')} failed` : 'no failing names'}, ${runningCount(e)} still running · ${src} · ${MERGE_TAIL}`;
    }
    case 'no-checks':
      return `No checks for ${sha}: nothing ran for this commit within ${NO_CHECKS_SECONDS} s · ${src} · stop waiting`;
    case 'budget-low':
      return `GitHub budget low until ${resetAt || 'the reset'}${reason ? `: ${reason}` : ''} · then run the wait again`;
    case 'deadline':
      return c && Number.isFinite(c.finished) && Number.isFinite(c.total)
        ? `CI still running for ${sha}: ${c.finished} of ${c.total} checks finished when the window closed · ${src} · decide whether to wait again`
        : `CI still running for ${sha}: ${list(e.pending).length} checks still running when the window closed · ${src} · decide whether to wait again`;
    case 'stuck':
      return `CI still running for ${sha} after ${STUCK_WINDOWS} windows on this commit · ${src} · report it and do not wait again`;
    default:
      throw new Error(`unknown CI ending ${ending}`);
  }
}

// Earlier windows (id !== window) on this key whose first close was a deadline on this head.
function stuckCount(waits, { key, head, window }) {
  return deadlineClosedWindows(waits, { target: 'ci', key })
    .filter(({ open, close }) => open.window !== window && close.head === head).length;
}

module.exports = { CI_PR_POLL_MS, NO_CHECKS_SECONDS, STUCK_WINDOWS, MERGE_TAIL, prVerdict, isNoChecks, nextPollMs, headOf, ciLine, stuckCount };
