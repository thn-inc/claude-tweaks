"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { renderBlock } = require("../../tools/engine-replay-score/block");

const SET = { total: 29, small: 17, medium: 12, underGit: true };
const ran = (i, o) => ({ item: "i" + i, ceilings: 0, mergedTests: "failed", points: 0, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, pass: false, ...o });

function walk0() {
  const lines = [];
  for (let i = 0; i < 12; i++) {
    lines.push(ran(i, { pass: i < 3, ceilings: i < 3 ? 0 : 1, mergedTests: i < 8 ? "passed" : "failed", points: [0.31, 0.31, 0.31, 0.31, 0.31, 0.31, 0.31, 0.31, 0.31, 0.31, 0.31, 0.31][i] }));
  }
  // sum 3.72 = 12 x 0.31
  return lines;
}
const base = { date: "2026-12-20", route: "small", size: "medium", selected: 12, weightsRead: true, set: SET };

test("AC12.1: the block lines in walk 0 layout", () => {
  assert.deepStrictEqual(renderBlock({ ...base, lines: walk0() }), [
    "replay score · 2026-12-20 · 12 medium items · this score cost 3.7 points (the small route 3.7)",
    " ".repeat(40) + "run 1        run 2        points per item (median)",
    "today's small route, scored once        3 of 12      -            0.31     9 items ended at the ceiling",
    "the merged change's own tests, laid over    8 of 12      -            printed, not part of the bar",
    "the set: 29 items (17 small, 12 medium), under version control",
  ]);
});

test("median and cost on unequal, unsorted points (odd and even counts)", () => {
  const mk = (ps) => ps.map((p, i) => ran(i, { points: p }));
  const odd = renderBlock({ ...base, selected: 3, lines: mk([0.1, 0.9, 0.2]) });
  assert.ok(odd[0].includes("this score cost 1.2 points"));
  assert.match(odd[2], /- {12}0\.20 {5}/);
  const even = renderBlock({ ...base, selected: 4, lines: mk([0.1, 0.9, 0.2, 0.4]) });
  assert.ok(even[0].includes("this score cost 1.6 points"));
  assert.match(even[2], /- {12}0\.30 {5}/);
});

test("AC12.2: with weights.json missing the cost reads -", () => {
  const out = renderBlock({ ...base, weightsRead: false, lines: walk0().map((l) => ({ ...l, points: null })) });
  assert.ok(out[0].includes("this score cost - points"));
  assert.match(out[2], /3 of 12 {6}- {12}- {8}9 items/);
});

test("AC12.3: a not-run item counts as not passed and is named", () => {
  const lines = [...Array.from({ length: 16 }, (_, i) => ran(i, { pass: i < 5 })), { item: "x", notRun: "size holds neither small nor medium" }];
  const out = renderBlock({ ...base, size: "small", selected: 17, lines });
  assert.ok(out[2].includes("5 of 17 (1 not run)"));
});

test("the medium route note is the cache share", () => {
  const lines = [ran(0, { tokens: { input: 80, output: 5, cacheWrite: 8, cacheRead: 12 } })];
  const out = renderBlock({ ...base, route: "medium", selected: 1, lines });
  assert.ok(out[2].startsWith("medium route: plan, one task a visit"));
  assert.ok(out[2].endsWith("12% of what visits were sent was read from another visit's cache"));
});

test("every item not run: median and cost read -", () => {
  const out = renderBlock({ ...base, selected: 1, lines: [{ item: "x", notRun: "why" }] });
  assert.ok(out[0].includes("this score cost - points"));
  assert.match(out[2], /0 of 1 \(1 not run\) +- +- +0 items ended/);
});

test("not under version control", () => {
  const out = renderBlock({ ...base, lines: walk0(), set: { ...SET, underGit: false } });
  assert.strictEqual(out[4], "the set: 29 items (17 small, 12 medium), not under version control");
});

test("1 item ended at the ceiling", () => {
  const out = renderBlock({ ...base, selected: 1, lines: [ran(0, { ceilings: 2 })] });
  assert.ok(out[2].endsWith("1 item ended at the ceiling"));
});

test("an unknown route gets the generic label and the ceilings note", () => {
  const out = renderBlock({ ...base, route: "odd", selected: 1, lines: [ran(0, {})] });
  assert.ok(out[2].startsWith("the odd route"));
  assert.ok(out[2].endsWith("0 items ended at the ceiling"));
});
