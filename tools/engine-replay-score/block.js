"use strict";
// The score block one replay run prints: the walk-0 layout. Pure; the CLI prints the lines.

const { median } = require("../../plugin/bin/lib/engine/baseline");
const { evaluateRoute, ordinal } = require("../../plugin/bin/lib/engine/stamps");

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

// cells: one text for each run column (at least two).
function row(label, cells, points, note) {
  const tail = note ? cell(points, POINTS) + note : points;
  return (cell(label, LABEL) + cells.map((c) => cell(c, RUN)).join("") + tail).trimEnd();
}

function cacheShare(ran) {
  const sum = { input: 0, cacheWrite: 0, cacheRead: 0 };
  for (const l of ran) for (const k of Object.keys(sum)) sum[k] += (l.tokens && l.tokens[k]) || 0;
  const all = sum.input + sum.cacheWrite + sum.cacheRead;
  return all === 0 ? 0 : Math.round((100 * sum.cacheRead) / all);
}

function plural(n, one, many) {
  return n + " " + (n === 1 ? one : many);
}

function noteFor(kind, ran) {
  if (kind === "cache") return cacheNote(cacheShare(ran));
  return ceilingNote(ran.filter((l) => l.ceilings > 0).length);
}

const cacheNote = (share) => share + "% of what visits were sent was read from another visit's cache";
const ceilingNote = (k) => plural(k, "item", "items") + " ended at the ceiling";
const round2 = (n) => Math.round(n * 100) / 100;

// One run for a stamp, counted from the printed lines (a not-run line counts as not passed and adds nothing else).
function runOf(lines, { date, items, of, weightsRead }) {
  const ran = lines.filter((l) => !l.notRun);
  const pointed = ran.filter((l) => typeof l.points === "number").map((l) => l.points);
  const read = weightsRead && pointed.length > 0;
  return {
    date, items, of,
    passes: ran.filter((l) => l.pass === true).length,
    points: read ? round2(pointed.reduce((a, b) => a + b, 0)) : null,
    median: read ? round2(median(pointed)) : null,
    merged: ran.filter((l) => l.mergedTests === "passed").length,
    ceilings: ran.filter((l) => l.ceilings > 0).length,
    cache: cacheShare(ran),
    pass: ran.filter((l) => l.pass === true).map((l) => l.item),
  };
}

const fix1 = (n) => (typeof n === "number" ? n.toFixed(1) : "-");
const fix2 = (n) => (typeof n === "number" ? n.toFixed(2) : "-");
const sum = (ns) => (ns.every((n) => typeof n === "number") ? ns.reduce((a, b) => a + b, 0) : null);

function joinAnd(parts) {
  return parts.length < 2 ? parts.join("") : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
}

function setLine(set) {
  return "the set: " + set.total + " items (" + set.small + " small, " + set.medium + " medium), " + (set.underGit ? "under version control" : "not under version control");
}

// The block of a barred route that has a stamp entry: a column for each run kept, the frozen comparison row, spread, bar, beats.
function barredLines({ date, route, size, total, set, rule, ev }) {
  const runs = ev.entry.runs;
  const cols = Math.max(2, runs.length);
  const pad = (cells) => cells.concat(Array(cols - cells.length).fill("-"));
  const against = ev.entry.against;
  const spec = ROUTE_ROWS[route] || { label: "the " + route + " route", note: "ceilings" };
  const latest = runs[runs.length - 1];
  const ofText = (r, n) => n + " of " + r.of;
  const mine = sum(runs.map((r) => r.points));
  const cost = against ? sum([against.points, mine]) : mine;
  const parts = (against ? "the " + against.route + " route " + fix1(against.points) + " · " : "") + "the " + route + " route " + fix1(mine);
  const out = [];
  out.push("replay score · " + date + " · " + total + " " + size + " items · this score cost " + fix1(cost) + " points (" + parts + ")");
  out.push(" ".repeat(LABEL.width) + Array.from({ length: cols }, (_, i) => cell("run " + (i + 1), RUN)).join("") + "points per item (median)");
  if (against) {
    const aspec = ROUTE_ROWS[against.route] || { label: "the " + against.route + " route" };
    const note = Number.isInteger(against.ceilings) ? ceilingNote(against.ceilings) : "";
    out.push(row(aspec.label, pad([ofText({ of: against.of || rule.of }, against.passes)]), fix2(against.median), note));
  }
  const noteKey = spec.note === "cache" ? "cache" : "ceilings";
  const noteMake = spec.note === "cache" ? cacheNote : ceilingNote;
  const note = Number.isInteger(latest[noteKey]) ? noteMake(latest[noteKey]) : "";
  out.push(row(spec.label, pad(runs.map((r) => ofText(r, r.passes))), fix2(latest.median), note));
  if (runs.length >= 2) {
    out.push((runs.length === 2 ? "spread between the two runs" : "spread between the " + runs.length + " runs").padEnd(LABEL.width) + plural(ev.spread, "item", "items"));
  } else if (ev.needs === 1 && ev.spread !== null) {
    out.push("spread of the last stamp that met its bar".padEnd(LABEL.width) + plural(ev.spread, "item", "items"));
  }
  out.push(row("the merged change's own tests, laid over", pad(runs.map((r) => (Number.isInteger(r.merged) ? ofText(r, r.merged) : "-"))), "printed, not part of the bar", ""));
  const incomplete = ev.verdict === "incomplete";
  const yet = "not met yet (" + runs.length + " of " + ev.needs + " runs kept)";
  let barValue = "met";
  if (ev.reason) barValue = "not met (" + ev.reason + ")";
  else if (incomplete) barValue = yet;
  else if (ev.misses.length) barValue = "not met (" + (ev.misses.length === 1 ? "run " : "runs ") + joinAnd(ev.misses) + ")";
  let beatsValue;
  if (ev.reason) beatsValue = "not met (" + ev.reason + ")";
  else if (incomplete) beatsValue = yet;
  else {
    const by = "(" + joinAnd(ev.beats.map((d) => "by " + d)) + ")";
    beatsValue = (ev.beatsMet ? "met " : "not met ") + by;
  }
  out.push(("the bar, fixed on " + rule.fixed).padEnd(LABEL.width) + (rule.passes + " of " + rule.of + " in every run kept").padEnd(37) + barValue);
  out.push(("beats the " + rule.beats + " route by more than the spread, in every run kept").padEnd(77) + beatsValue);
  out.push(setLine(set));
  return out;
}

function stampsLine(stamps, bar) {
  const names = Object.keys(stamps.routes || {});
  const bits = names.map((name) => {
    const ev = evaluateRoute(stamps, bar, name);
    let text = "the " + name + " route " + stamps.routes[name].hash.slice(0, 7);
    if (ev.verdict !== null && ev.entry) {
      const tags = { "under its bar": ", under its bar", incomplete: ", incomplete" };
      const tag = tags[ev.verdict] || "";
      text += " (" + plural(ev.entry.runs.length, "run", "runs") + " kept" + tag + ")";
    }
    return text;
  });
  return bits.length ? "stamps in the release: " + bits.join(" · ") : null;
}

function underLines(route, rule, ev) {
  const door = "  The door of this release gives no " + route + " item to the engine. A " + ordinal(ev.entry.runs.length + 1) + " run on the same files cannot change that.";
  const attempt = ev.entry.attempt;
  if (Number.isInteger(attempt) && attempt >= rule.attempts) {
    return [door, "  This was attempt " + attempt + " of " + rule.attempts + ": " + route + " items stay with the session lane in this order.", "  Parts of an order and the rest of this order do not wait for it."];
  }
  const runs = ev.needsNext === 1 ? "one run" : "two runs";
  const change = "  Change the route (a brief, a limit) and score the changed route with " + runs + ", or leave " + route + " items";
  const tail = "Parts of an order and the rest of this order do not wait for it.";
  if (!Number.isInteger(attempt)) return [door, change, "  with the session lane. " + tail];
  return [
    door, change,
    "  with the session lane. This was attempt " + attempt + " of " + rule.attempts + ": if the changed route misses its bar too, " + route + " items",
    "  stay with the session lane in this order. " + tail,
  ];
}

function renderBlock({ date, route, size, lines, selected, weightsRead, set, stamps, bar }) {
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
  const ev = stamps ? evaluateRoute(stamps, bar, route) : null;
  if (ev && ev.verdict !== null && ev.entry) {
    const rule = bar[route];
    const barred = barredLines({ date, route, size, total, set, rule, ev });
    const line = stampsLine(stamps, bar);
    if (line) barred.push(line);
    if (ev.verdict === "under its bar") barred.push(...underLines(route, rule, ev));
    return barred;
  }
  const out = [];
  out.push("replay score · " + date + " · " + total + " " + size + " items · this score cost " + cost + " points (the " + route + " route " + cost + ")");
  out.push(" ".repeat(LABEL.width) + cell("run 1", RUN) + cell("run 2", RUN) + "points per item (median)");
  out.push(row(spec.label, [run1, "-"], mid, noteFor(spec.note, ran)));
  out.push(row("the merged change's own tests, laid over", [laid + " of " + total, "-"], "printed, not part of the bar", ""));
  out.push(setLine(set));
  if (stamps) {
    const line = stampsLine(stamps, bar);
    if (line) out.push(line);
  }
  return out;
}

module.exports = { renderBlock, runOf, ROUTE_ROWS };
