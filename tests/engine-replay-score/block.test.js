"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { renderBlock } = require("../../tools/engine-replay-score/block");
const { runOf } = require("../../tools/engine-replay-score/stamp");

const SET = { total: 29, small: 17, medium: 12, underGit: true };
const ran = (i, o) => ({ item: "i" + i, ceilings: 0, mergedTests: "failed", points: 0, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, pass: false, ...o });

function walk0() {
  const lines = [];
  for (let i = 0; i < 12; i++) {
    lines.push(ran(i, { pass: i < 3, ceilings: i < 3 ? 0 : 1, mergedTests: i < 8 ? "passed" : "failed", points: 0.31 }));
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

// --- the stamp lines (#7009) ---
const H = (s) => s.padEnd(64, "0");
const run = (o) => ({ date: "2026-12-20", items: "medium", of: 12, passes: 10, points: 6.3, median: 0.52, merged: 8, ceilings: 0, cache: 12, ...o });
const against = { route: "small", hash: H("4c1e9a2"), passes: 3, date: "2026-12-19", of: 12, points: 3.7, median: 0.31, ceilings: 9 };
const small = { hash: H("4c1e9a2"), scored: [], files: {}, runs: [run({ items: "medium", passes: 3, points: 3.7, median: 0.31, merged: undefined, ceilings: 9, cache: undefined })] };
const stampsOf = (runs, extra = {}) => ({
  v: 2,
  routes: { small, medium: { hash: H("9d07b31"), scored: [], files: {}, runs, attempt: 1, against, ...extra } },
  history: {},
});
const bar = { v: 1, medium: { passes: 9, of: 12, fixed: "2026-12-11", beats: "small", attempts: 2 } };
const mediumBase = { ...base, route: "medium", lines: [] };
const mruns = [run({}), run({ passes: 9, points: 6.1, median: 0.52 })];

test("AC8.1: the block after a met medium score", () => {
  const out = renderBlock({ ...mediumBase, stamps: stampsOf(mruns), bar });
  assert.deepStrictEqual(out, [
    "replay score · 2026-12-20 · 12 medium items · this score cost 16.1 points (the small route 3.7 · the medium route 12.4)",
    " ".repeat(40) + "run 1        run 2        points per item (median)",
    "today's small route, scored once        3 of 12      -            0.31     9 items ended at the ceiling",
    "medium route: plan, one task a visit    10 of 12     9 of 12      0.52     12% of what visits were sent was read from another visit's cache",
    "spread between the two runs             1 item",
    "the merged change's own tests, laid over    8 of 12      8 of 12      printed, not part of the bar",
    "the bar, fixed on 2026-12-11            9 of 12 in every run kept            met",
    "beats the small route by more than the spread, in every run kept             met (by 7 and by 6)",
    "the set: 29 items (17 small, 12 medium), under version control",
    "stamps in the release: the small route 4c1e9a2 · the medium route 9d07b31 (2 runs kept)",
  ]);
});

test("AC9.1: the block after a medium score under its bar", () => {
  const out = renderBlock({ ...mediumBase, stamps: stampsOf([run({}), run({ passes: 8 })]), bar });
  assert.ok(out[3].startsWith("medium route: plan, one task a visit    10 of 12     8 of 12      0.52"));
  assert.deepStrictEqual(out.slice(6), [
    "the bar, fixed on 2026-12-11            9 of 12 in every run kept            not met (run 2)",
    "beats the small route by more than the spread, in every run kept             met (by 7 and by 5)",
    "the set: 29 items (17 small, 12 medium), under version control",
    "stamps in the release: the small route 4c1e9a2 · the medium route 9d07b31 (2 runs kept, under its bar)",
    "  The door of this release gives no medium item to the engine. A third run on the same files cannot change that.",
    "  Change the route (a brief, a limit) and score the changed route with two runs, or leave medium items",
    "  with the session lane. This was attempt 1 of 2: if the changed route misses its bar too, medium items",
    "  stay with the session lane in this order. Parts of an order and the rest of this order do not wait for it.",
  ]);
});

test("AC2.2: the under-the-bar lines say attempt 1 of 2 from bar.json", () => {
  const stamps = stampsOf([run({}), run({ passes: 8 })]);
  const three = { v: 1, medium: { ...bar.medium, attempts: 3 } };
  assert.ok(renderBlock({ ...mediumBase, stamps, bar: three }).some((l) => l.includes("attempt 1 of 3")));
  assert.ok(renderBlock({ ...mediumBase, stamps, bar }).some((l) => l.includes("attempt 1 of 2")));
});

test("the last attempt under its bar says medium items stay", () => {
  const out = renderBlock({ ...mediumBase, stamps: stampsOf([run({}), run({ passes: 8 })], { attempt: 2 }), bar });
  const i = out.findIndex((l) => l.startsWith("stamps in the release"));
  assert.deepStrictEqual(out.slice(i + 1), [
    "  The door of this release gives no medium item to the engine. A third run on the same files cannot change that.",
    "  This was attempt 2 of 2: medium items stay with the session lane in this order.",
    "  Parts of an order and the rest of this order do not wait for it.",
  ]);
});

test("an entry with no attempt prints no 'This was attempt' sentence", () => {
  const out = renderBlock({ ...mediumBase, stamps: stampsOf([run({}), run({ passes: 8 })], { attempt: undefined }), bar });
  assert.ok(!out.some((l) => l.includes("This was attempt")));
  assert.ok(out.some((l) => l.startsWith("  Change the route")));
});

test("an incomplete medium stamp", () => {
  const out = renderBlock({ ...mediumBase, stamps: stampsOf([run({})]), bar });
  assert.ok(!out.some((l) => l.startsWith("spread between")));
  assert.ok(out.some((l) => l.startsWith("the bar, fixed on 2026-12-11") && l.endsWith("not met yet (1 of 2 runs kept)")));
  assert.ok(out[out.length - 1].endsWith("(1 run kept, incomplete)"));
});

test("three runs get a third column and the spread line names the count", () => {
  const out = renderBlock({ ...mediumBase, stamps: stampsOf([run({}), run({ passes: 9 }), run({ passes: 10 })]), bar });
  assert.ok(out[1].includes("run 3"));
  assert.ok(out.some((l) => l.startsWith("spread between the 3 runs") && l.endsWith("1 item")));
  assert.ok(out.some((l) => l.endsWith("met (by 7, by 6 and by 7)")));
});

test("a bar reason is printed in place of the verdict", () => {
  const out = renderBlock({ ...mediumBase, stamps: stampsOf(mruns, { against: null }), bar });
  assert.ok(out.some((l) => l.startsWith("the bar,") && l.endsWith("not met (the small route has not been scored on the medium items)")));
});

test("a small route block adds only the stamps line", () => {
  const out = renderBlock({ ...base, lines: walk0(), stamps: stampsOf(mruns), bar });
  assert.strictEqual(out.length, 6);
  assert.strictEqual(out[5], "stamps in the release: the small route 4c1e9a2 · the medium route 9d07b31 (2 runs kept)");
  const only = renderBlock({ ...base, lines: walk0(), stamps: { v: 2, routes: { small }, history: {} }, bar });
  assert.strictEqual(only[5], "stamps in the release: the small route 4c1e9a2");
});

test("without stamps the block is unchanged", () => {
  assert.strictEqual(renderBlock({ ...base, lines: walk0() }).length, 5);
});

test("runOf counts passes, points, merged and ceilings", () => {
  const r = runOf(walk0(), { date: "2026-12-20", items: "small", of: 12, weightsRead: true });
  assert.deepStrictEqual(r, {
    date: "2026-12-20", items: "small", of: 12, passes: 3, points: 3.72, median: 0.31, merged: 8, ceilings: 9, cache: 0,
    pass: ["i0", "i1", "i2"],
  });
  const none = runOf(walk0(), { date: "2026-12-20", items: "small", of: 12, weightsRead: false });
  assert.strictEqual(none.points, null);
  assert.strictEqual(none.median, null);
});

test("runOf reads the cache share and leaves not-run lines out", () => {
  const lines = [ran(0, { pass: true, tokens: { input: 80, output: 5, cacheWrite: 8, cacheRead: 12 } }), { item: "x", notRun: "why" }];
  const r = runOf(lines, { date: "2026-12-20", items: "medium", of: 2, weightsRead: true });
  assert.strictEqual(r.cache, 12);
  assert.strictEqual(r.passes, 1);
});

test("a one-run entry after a met stamp prints the earlier spread", () => {
  const met = { hash: H("c"), scored: [], files: {}, runs: [run({}), run({ passes: 9 })], attempt: 1, against };
  const cur = { hash: H("d"), scored: [], files: {}, runs: [run({ passes: 9 })], against };
  const stamps = { v: 2, routes: { small, medium: cur }, history: { medium: [met] } };
  const out = renderBlock({ ...mediumBase, stamps, bar });
  assert.ok(out.includes("spread of the last stamp that met its bar    1 item"));
  assert.ok(out.some((l) => l.startsWith("the bar,") && l.endsWith("met")));
  assert.ok(out.some((l) => l.startsWith("beats the small route") && l.endsWith("met (by 6)")));
});

test("the bar value names two runs under it", () => {
  const out = renderBlock({ ...mediumBase, stamps: stampsOf([run({ passes: 8 }), run({ passes: 7 })]), bar });
  assert.ok(out.some((l) => l.startsWith("the bar,") && l.endsWith("not met (runs 1 and 2)")));
});

test("runOf with weights read but no numeric points gives null points and median", () => {
  const r = runOf([ran(0, { points: null }), ran(1, { points: undefined })], { date: "2026-12-20", items: "small", of: 2, weightsRead: true });
  assert.strictEqual(r.points, null);
  assert.strictEqual(r.median, null);
});
