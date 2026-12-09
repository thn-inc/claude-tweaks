'use strict';
// Pure rendering helpers for ct-lane's read-only views: formatting, today's figures, the off and unavailable lines.

const OFF_REASONS = {
  ci: ' (CI is set)',
  cloud: ' (in a cloud sandbox)',
  windows: ' (on Windows)',
  unreadable: ' (the mode file is unreadable)',
  repl: ' (in a REPL-mode session)',
  linux: ' (on Linux)',
};

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '\u2014';
  const secs = Math.round(ms / 1000);
  if (secs < 60) return secs + ' s';
  const min = Math.floor(secs / 60);
  const rest = secs % 60;
  return rest === 0 ? min + ' min' : min + ' min ' + rest + ' s';
}

function formatCount(n) {
  const digits = String(Math.round(n));
  const neg = digits.startsWith('-');
  const body = neg ? digits.slice(1) : digits;
  let out = '';
  for (let i = 0; i < body.length; i++) {
    if (i > 0 && (body.length - i) % 3 === 0) out += ',';
    out += body[i];
  }
  return (neg ? '-' : '') + out;
}

function formatDemand(x) {
  return String(Math.round(x * 10) / 10);
}

// '1 call', '6 calls'; a multi-word phrase pluralizes its first word ('claim held' -> 'claims held').
function plural(n, word) {
  if (n === 1) return n + ' ' + word;
  const i = word.indexOf(' ');
  return n + ' ' + (i === -1 ? word + 's' : word.slice(0, i) + 's' + word.slice(i));
}

// Pads each column to its widest cell (right-aligned for the indices in opts.right), two spaces between columns.
function layout(rows, { indent = '', right = new Set() } = {}) {
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const widths = [];
  for (let c = 0; c < cols; c++) widths.push(rows.reduce((m, r) => Math.max(m, (r[c] || '').length), 0));
  return rows.map((r) => indent + r.map((cell, c) => (right.has(c) ? cell.padStart(widths[c]) : cell.padEnd(widths[c]))).join('  ').trimEnd());
}

function median(sorted) {
  const n = sorted.length;
  if (n === 0) return null;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

function todayFigures(lines, now) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const from = midnight.getTime();
  const within = (iso) => { const t = Date.parse(iso); return t >= from && t <= now; };
  const runs = lines.filter((l) => l.event === 'run' && !l.measuring && within(l.askedAt));
  const claims = lines.filter((l) => l.event === 'claim-held' && within(l.at));
  const waits = runs.map((l) => l.waitedMs).sort((a, b) => a - b);
  const claimWaits = claims.map((l) => l.waitedMs).sort((a, b) => a - b);
  return {
    heavyRuns: runs.length,
    medianWaitMs: median(waits),
    p90WaitMs: waits.length ? waits[Math.ceil(0.9 * waits.length) - 1] : null,
    startedWithoutRoom: runs.filter((l) => l.startedWithoutRoom === true).length,
    claimsHeld: claims.length,
    claimMedianMs: median(claimWaits),
  };
}

function todayDays(now) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return { from: midnight.toISOString().slice(0, 10), to: new Date(now).toISOString().slice(0, 10) };
}

function offLine(machine, cores, offBecause) {
  return machine + ' \u00b7 ' + cores + ' cores \u00b7 off' + (OFF_REASONS[offBecause] || '') + '. Nothing is recorded and nothing waits. To record: ct-lane mode recording';
}

function unavailableLine(machine, error) {
  return machine + ' \u00b7 the machine lane is unavailable (' + error + '). Heavy runs start without it and nothing is recorded.';
}

const HOLDER_NOTE = '(slot holder outside the lane, counted at its worker bound)';

function heavyRuns(n) {
  return formatCount(n) + (n === 1 ? ' heavy run' : ' heavy runs');
}

function summaryLine(view) {
  const { state, holders, today } = view;
  const demand = formatDemand(state.demandLastMinute) + ' of ' + state.capacity + ' over the last minute';
  const runningCount = state.entries.filter((e) => e.state === 'running').length + holders.length;
  const parts = [heavyRuns(today.heavyRuns)];
  if (today.heavyRuns > 0) {
    parts.push('p90 wait ' + formatDuration(today.p90WaitMs));
    parts.push(formatCount(today.startedWithoutRoom) + ' started without room');
  }
  parts.push(plural(today.claimsHeld, 'claim held'));
  return [
    state.machine,
    state.capacity + ' cores',
    state.mode,
    (state.congested ? 'congested' : 'not congested') + ' (demand ' + demand + ')',
    runningCount + ' running, ' + state.waiting + ' waiting',
    'today: ' + parts.join(', '),
  ].join(' \u00b7 ');
}

function entryRow(e, elapsed, note) {
  return [
    String(e.weight),
    (e.commands || []).join(' + '),
    e.repository || '\u2014',
    e.worktree || '\u2014',
    formatDuration(elapsed),
    note || '',
  ];
}

function allLists(view) {
  const { state, holders, today, now } = view;
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const running = [
    ...state.entries.filter((e) => e.state === 'running').map((e) => ({ weight: e.weight, at: Date.parse(e.startedAt), row: entryRow(e, now - Date.parse(e.startedAt)) })),
    ...holders.map((h) => ({ weight: h.weight, at: Date.parse(h.startedAt), row: entryRow({ ...h, commands: [h.command] }, now - Date.parse(h.startedAt), HOLDER_NOTE) })),
  ].sort((a, b) => b.weight - a.weight || a.at - b.at).map((x) => x.row);
  const waiting = state.entries.filter((e) => e.state === 'waiting')
    .sort((a, b) => Date.parse(a.askedAt) - Date.parse(b.askedAt) || byId(a, b))
    .map((e) => entryRow(e, now - Date.parse(e.askedAt)));
  const laid = layout([...running, ...waiting], { indent: '  ', right: new Set([0]) });
  const runLines = laid.slice(0, running.length);
  const waitLines = laid.slice(running.length);
  const none = ['  none'];
  const t = today;
  const todayParts = [heavyRuns(t.heavyRuns)];
  if (t.heavyRuns > 0) {
    todayParts.push('median wait ' + formatDuration(t.medianWaitMs));
    todayParts.push('p90 wait ' + formatDuration(t.p90WaitMs));
    todayParts.push(formatCount(t.startedWithoutRoom) + ' started without room');
  }
  todayParts.push(plural(t.claimsHeld, 'claim held') + (t.claimsHeld > 0 ? ' (median ' + formatDuration(t.claimMedianMs) + ')' : ''));
  return [
    state.machine + ' \u00b7 ' + state.capacity + ' cores \u00b7 ' + state.mode + ' \u00b7 ' + (state.congested ? 'congested' : 'not congested')
      + ' (demand ' + formatDemand(state.demandLastMinute) + ' of ' + state.capacity + ' cores over the last minute)',
    '',
    'running (' + state.running + ' of ' + state.capacity + ' cores)',
    ...(runLines.length ? runLines : none),
    '',
    'waiting for the machine (' + plural(state.waiting, 'call') + ', ' + state.waitingWeight + ' cores)',
    ...(waitLines.length ? waitLines : none),
    '',
    'today: ' + todayParts.join(' \u00b7 '),
  ].join('\n');
}

module.exports = { summaryLine, allLists, formatDuration, formatCount, formatDemand, plural, layout, todayFigures, todayDays, offLine, unavailableLine };
