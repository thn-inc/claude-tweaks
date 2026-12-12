"use strict";
// The score block one replay run prints: the walk-0 layout. Pure; the CLI prints the lines.

const ROUTE_ROWS = {
  small: { label: "today's small route, scored once", note: "ceilings" },
  medium: { label: "medium route: plan, one task a visit", note: "cache" },
};

const LABEL = { width: 40, gap: 4 };
const RUN = { width: 13, gap: 2 };
const POINTS = { width: 9, gap: 2 };

// Padded to the width when it fits with its gap, else followed by the gap.
function cell(text, { width, gap }) {
  return text.length + gap <= width ? text.padEnd(width) : text + " ".repeat(gap);
}

function row(label, run1, run2, points, note) {
  const tail = note ? cell(points, POINTS) + note : points;
  return (cell(label, LABEL) + cell(run1, RUN) + cell(run2, RUN) + tail).trimEnd();
}

function plural(n, one, many) {
  return n + " " + (n === 1 ? one : many);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function noteFor(kind, ran) {
  if (kind === "cache") {
    const sum = { input: 0, cacheWrite: 0, cacheRead: 0 };
    for (const l of ran) for (const k of Object.keys(sum)) sum[k] += (l.tokens && l.tokens[k]) || 0;
    const all = sum.input + sum.cacheWrite + sum.cacheRead;
    const share = all === 0 ? 0 : Math.round((100 * sum.cacheRead) / all);
    return share + "% of what visits were sent was read from another visit's cache";
  }
  const k = ran.filter((l) => l.ceilings > 0).length;
  return plural(k, "item", "items") + " ended at the ceiling";
}

function renderBlock({ date, route, size, lines, selected, weightsRead, set }) {
  const total = Array.isArray(selected) ? selected.length : selected;
  const ran = lines.filter((l) => !l.notRun);
  const notRun = lines.length - ran.length;
  const passes = ran.filter((l) => l.pass === true).length;
  const pointed = ran.filter((l) => typeof l.points === "number").map((l) => l.points);
  const cost = weightsRead && pointed.length ? pointed.reduce((a, b) => a + b, 0).toFixed(1) : "-";
  const mid = weightsRead && pointed.length ? median(pointed).toFixed(2) : "-";
  const laid = ran.filter((l) => l.mergedTests === "passed").length;
  const spec = ROUTE_ROWS[route] || { label: "the " + route + " route", note: "ceilings" };

  const run1 = passes + " of " + total + (notRun ? " (" + notRun + " not run)" : "");
  const out = [];
  out.push("replay score · " + date + " · " + total + " " + size + " items · this score cost " + cost + " points (the " + route + " route " + cost + ")");
  out.push(" ".repeat(LABEL.width) + cell("run 1", RUN) + cell("run 2", RUN) + "points per item (median)");
  out.push(row(spec.label, run1, "-", mid, noteFor(spec.note, ran)));
  out.push(row("the merged change's own tests, laid over", laid + " of " + total, "-", "printed, not part of the bar", ""));
  out.push("the set: " + set.total + " items (" + set.small + " small, " + set.medium + " medium), " + (set.underGit ? "under version control" : "not under version control"));
  return out;
}

module.exports = { renderBlock, ROUTE_ROWS };
