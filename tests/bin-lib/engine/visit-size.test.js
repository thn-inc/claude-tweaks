'use strict';
// sizeVisit (#7014): a visit sized in tokens per part before it starts (AC2-AC4, AC6, AC13).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const { loadProcess } = require(path.join(LIB, 'shapes'));
const { routeLimits, sizeVisit, fitKeyFiles, keyFileLines } = require(path.join(LIB, 'visit-size'));

const copy = (value) => JSON.parse(JSON.stringify(value));

test('AC2.1: 63,000 characters for build.task fit', () => {
  const r = sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars: 63000 }] });
  assert.deepStrictEqual(r, { tokens: 21000, byPart: [{ kind: 'key-file', tokens: 21000 }], holds: 120000, may: 60000, fits: true });
});

test('AC3.1: 213,000 characters do not fit (walk 1, task 2)', () => {
  const r = sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars: 213000 }] });
  assert.deepStrictEqual(r, { tokens: 71000, byPart: [{ kind: 'key-file', tokens: 71000 }], holds: 120000, may: 60000, fits: false });
});

test('AC4.1: two 1-character parts size to 2 tokens', () => {
  const r = sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [{ kind: 'a', chars: 1 }, { kind: 'b', chars: 1 }] });
  assert.strictEqual(r.tokens, 2);
  assert.deepStrictEqual(r.byPart, [{ kind: 'a', tokens: 1 }, { kind: 'b', tokens: 1 }]);
});

test('AC6.1: sizeVisit throws naming the cause', () => {
  const proc = loadProcess();
  const call = (over) => () => sizeVisit({ proc, route: 'medium', step: 'build.task', parts: [], ...over });
  assert.throws(call({ step: 'build.nope' }), /unknown step build\.nope/);
  assert.throws(call({ step: 'plan.check' }), /plan\.check is a code step/);
  assert.throws(call({ step: 'build.implement' }), /build\.implement is not a step of the medium route/);
  assert.throws(call({ route: 'small', step: 'build.implement' }), /the small route has no limits block/);
  assert.throws(call({ route: 'large' }), /unknown route "large"/);
  assert.throws(call({ parts: [{ kind: 'diff', chars: -1 }] }), /part 0 \(diff\) chars must be a non-negative integer, got -1/);
  assert.throws(call({ parts: [{ kind: 'diff', chars: 1.5 }] }), /got 1\.5/);
});

test('AC13.1 (rate half): fit.charsPerToken drives sizeVisit on both routes', () => {
  const proc = copy(loadProcess());
  proc.fit.charsPerToken = 4;
  proc.limits.small = copy(proc.limits.medium);
  const parts = [{ kind: 'key-file', chars: 63000 }];
  assert.strictEqual(sizeVisit({ proc, route: 'medium', step: 'build.task', parts }).tokens, 15750);
  assert.strictEqual(sizeVisit({ proc, route: 'small', step: 'build.implement', parts }).tokens, 15750);
  assert.strictEqual(sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts }).tokens, 21000);
});

test('RF3: parts edge cases', () => {
  const proc = loadProcess();
  const base = { proc, route: 'medium', step: 'build.task' };
  assert.deepStrictEqual(sizeVisit({ ...base, parts: [] }), { tokens: 0, byPart: [], holds: 120000, may: 60000, fits: true });
  assert.throws(() => sizeVisit({ ...base, parts: 'x' }), /parts must be an array/);
  assert.throws(() => sizeVisit({ ...base, parts: [{ chars: 1 }] }), /part 0 has no kind/);
  assert.throws(() => sizeVisit({ ...base, parts: [{ kind: '', chars: 1 }] }), /part 0 has no kind/);
  assert.throws(() => sizeVisit({ ...base, parts: [null] }), /part 0 has no kind/);
  assert.throws(() => sizeVisit({ ...base, parts: [{ kind: 'brief', chars: '10' }] }), /chars must be a non-negative integer, got "10"/);
});

test('routeLimits returns the block and throws for a route with none', () => {
  const proc = loadProcess();
  assert.deepStrictEqual(routeLimits(proc, 'medium'), proc.limits.medium);
  assert.throws(() => routeLimits(proc, 'small'), /the small route has no limits block/);
  assert.throws(() => routeLimits({ ...proc, limits: undefined }, 'medium'), /the medium route has no limits block/);
});

test('the fits boundary: a visit of exactly may fits, one token more does not', () => {
  const size = (chars) => sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars }] });
  assert.deepStrictEqual(size(180000), { tokens: 60000, byPart: [{ kind: 'key-file', tokens: 60000 }], holds: 120000, may: 60000, fits: true });
  assert.deepStrictEqual(size(180003), { tokens: 60001, byPart: [{ kind: 'key-file', tokens: 60001 }], holds: 120000, may: 60000, fits: false });
});

test('may is the floor of context times sendShare (a fractional product is rounded down)', () => {
  const proc = structuredClone(loadProcess());
  proc.limits.medium.sendShare = 0.3333333; // 120000 * 0.3333333 = 39999.996
  const size = (chars) => sizeVisit({ proc, route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars }] });
  assert.strictEqual(size(0).may, 39999);
  assert.strictEqual(size(119997).fits, true); // 39999 tokens
  assert.strictEqual(size(120000).fits, false); // 40000 tokens: a Math.round or Math.ceil may of 40000 would fit it
});

test('review.read on the medium route may be sent 40,000', () => {
  const r = sizeVisit({ proc: loadProcess(), route: 'medium', step: 'review.read', parts: [] });
  assert.strictEqual(r.holds, 80000);
  assert.strictEqual(r.may, 40000);
});

const piecesOf = (whole, listed) => [
  ...whole.map((f) => ({ kind: 'key-file', chars: f.chars })),
  ...(listed.length === 0 ? [] : [{ kind: 'key-file-list', chars: keyFileLines(listed).length }]),
];
const fit = (parts, files) => fitKeyFiles({ proc: loadProcess(), route: 'medium', step: 'plan.write', parts, files, piecesOf });
const paths = (entries) => entries.map((f) => f.path);

test('keyFileLines words a line as the split visit does', () => {
  assert.strictEqual(
    keyFileLines([{ path: 'a.js', chars: 3 }, { path: 'b', chars: 1 }, { path: 'gone.js', chars: null }]),
    '- a.js: 3 characters\n- b: 1 character\n- gone.js: not in the working copy',
  );
});

test('AC1.1: fitKeyFiles lists the largest files and the visit fits', () => {
  const r = fit([], [{ path: 'small.js', chars: 300 }, { path: 'mid.js', chars: 90000 }, { path: 'big.js', chars: 600000 }]);
  assert.deepStrictEqual(paths(r.whole), ['small.js', 'mid.js']);
  assert.deepStrictEqual(paths(r.listed), ['big.js']);
  assert.strictEqual(r.size.fits, true);
});

test('AC1.2: every file whole when that fits, even a file shorter than its list line', () => {
  const r = fit([], [{ path: 'a.js', chars: 3 }, { path: 'b.js', chars: 3 }]);
  assert.deepStrictEqual(r.listed, []);
  assert.deepStrictEqual(paths(r.whole), ['a.js', 'b.js']);
});

test('AC2.1: smallest whole first, path order on ties, the same answer for any input order and on every call', () => {
  const parts = [{ kind: 'brief', chars: 60000 }];
  const files = [{ path: 'z.js', chars: 90000 }, { path: 'a.js', chars: 90000 }];
  const r = fit(parts, files);
  assert.deepStrictEqual(paths(r.whole), ['a.js']);
  assert.deepStrictEqual(paths(r.listed), ['z.js']);
  assert.deepStrictEqual(fit(parts, [...files].reverse()), r);
  assert.deepStrictEqual(fit(parts, files), r);
});

test('fitKeyFiles: over with every file listed does not fit, nothing whole', () => {
  const r = fit([{ kind: 'brief', chars: 200000 }], [{ path: 'x.js', chars: 10 }]);
  assert.deepStrictEqual(paths(r.whole), []);
  assert.deepStrictEqual(paths(r.listed), ['x.js']);
  assert.strictEqual(r.size.fits, false);
});

test('fitKeyFiles refuses a malformed file entry, naming its index', () => {
  assert.throws(() => fit([], [{ path: 'a.js', chars: 1 }, { path: 'b.js', chars: -1 }]), /file 1/);
  assert.throws(() => fit([], [{ path: '', chars: 1 }]), /file 0/);
});
