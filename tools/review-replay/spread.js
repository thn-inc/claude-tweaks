'use strict';
// tools/review-replay/spread.js — the one comparison rule for replay scorers.
// A score is a run-to-run spread. Candidate beats reference ("better") only when the gap between
// their medians is wider than the wider of the two ranges (highest - lowest); the mirror is "worse";
// anything inside that range is "no difference". Either side with fewer than MIN_RUNS runs gets no verdict.

const MIN_RUNS = 3;
// Absorbs floating-point error so a gap equal to the range (e.g. 0.9 - 0.6 vs 0.3) reads "no difference".
const EPSILON = 1e-9;
const REASON = `fewer than ${MIN_RUNS} runs`;

// scores -> { runs, lowest, highest, median }, or null for no runs. Sorts a copy.
const spreadOf = (scores) => {
  if (!scores.length) return null;
  const sorted = [...scores].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { runs: sorted.length, lowest: sorted[0], highest: sorted[sorted.length - 1], median };
};

// (candidate, reference) -> { gap, verdict, reason? }. gap is candidate median - reference median, unrounded.
const compareSpreads = (candidate, reference) => {
  if (!candidate || !reference) return { gap: null, verdict: null, reason: REASON };
  const gap = candidate.median - reference.median;
  if (candidate.runs < MIN_RUNS || reference.runs < MIN_RUNS) {
    return { gap, verdict: null, reason: REASON };
  }
  const wider = Math.max(candidate.highest - candidate.lowest, reference.highest - reference.lowest);
  if (Math.abs(gap) <= wider + EPSILON) return { gap, verdict: 'no difference' };
  return { gap, verdict: gap > 0 ? 'better' : 'worse' };
};

module.exports = { spreadOf, compareSpreads, MIN_RUNS };
