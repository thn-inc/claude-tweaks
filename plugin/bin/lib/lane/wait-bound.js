'use strict';
// Wait bound for the machine lane (#6855). A waiting subagent's next turn
// reads the 5-minute prompt cache, so wait plus usual run stay 30 s under it:
// FIT_LIMIT_MS = 270 s. Work in milliseconds so every result is an integer.
const { TABLE_RUNS_KEPT } = require('./paths');

const MIN_WAIT_MS = 20000;
const FIT_LIMIT_MS = 270000;
// FIT_MAX_RUN_MS = FIT_LIMIT_MS - MIN_WAIT_MS: the longest usual run that still fits with the
// minimum wait.
const FIT_MAX_RUN_MS = 250000;
// The cap for a run that cannot fit. The step from 20 s at 250 s to 240 s just above it is intended
// (spec AC 7): a run that fits gets only what keeps it inside 4 min 30 s, while one that cannot fit
// loses nothing more by waiting longer.
const NO_FIT_WAIT_MS = 240000;

function waitBoundMs(usualRunMs) {
  if (!Number.isFinite(usualRunMs)) return MIN_WAIT_MS;
  if (usualRunMs > FIT_MAX_RUN_MS) return NO_FIT_WAIT_MS;
  return Math.min(Math.max(MIN_WAIT_MS, 2 * usualRunMs), FIT_LIMIT_MS - usualRunMs);
}

// Nearest-rank 90th percentile of the last TABLE_RUNS_KEPT runs (oldest first).
function usualRunMs(runs) {
  const recent = runs.slice(-TABLE_RUNS_KEPT).map((r) => r.wallMs).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (recent.length === 0) return null;
  return recent[Math.ceil(0.9 * recent.length) - 1];
}

module.exports = { MIN_WAIT_MS, FIT_LIMIT_MS, FIT_MAX_RUN_MS, NO_FIT_WAIT_MS, waitBoundMs, usualRunMs };
