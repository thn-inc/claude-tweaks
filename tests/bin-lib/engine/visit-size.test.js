'use strict';
// sizeVisit (#7014): a visit sized in tokens per part before it starts (AC2-AC4, AC6, AC13).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const { loadProcess } = require(path.join(LIB, 'shapes'));
const { routeLimits, sizeVisit, keyFileLines, keyFileOutline, keyFileEntry, keyFileBound } = require(path.join(LIB, 'visit-size'));

const copy = (value) => JSON.parse(JSON.stringify(value));

test('AC2.1: 63,000 characters for build.task fit', () => {
  const r = sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars: 63000 }] });
  assert.deepStrictEqual(r, { tokens: 21000, byPart: [{ kind: 'key-file', tokens: 21000 }], holds: 160000, may: 60000, fits: true });
});

test('a step\'s send ceiling is what a visit may be sent', () => {
  const proc = copy(loadProcess());
  proc.stations.build.find((s) => s.step === 'task').send = 1000;
  const r = sizeVisit({ proc, route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars: 3003 }] });
  assert.deepStrictEqual(r, { tokens: 1001, byPart: [{ kind: 'key-file', tokens: 1001 }], holds: 160000, may: 1000, fits: false });
});

test('AC3.1: 213,000 characters do not fit (walk 1, task 2)', () => {
  const r = sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars: 213000 }] });
  assert.deepStrictEqual(r, { tokens: 71000, byPart: [{ kind: 'key-file', tokens: 71000 }], holds: 160000, may: 60000, fits: false });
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
  assert.deepStrictEqual(sizeVisit({ ...base, parts: [] }), { tokens: 0, byPart: [], holds: 160000, may: 60000, fits: true });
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
  assert.deepStrictEqual(size(180000), { tokens: 60000, byPart: [{ kind: 'key-file', tokens: 60000 }], holds: 160000, may: 60000, fits: true });
  assert.deepStrictEqual(size(180003), { tokens: 60001, byPart: [{ kind: 'key-file', tokens: 60001 }], holds: 160000, may: 60000, fits: false });
});

test('may is the floor of context times sendShare (a fractional product is rounded down)', () => {
  const proc = structuredClone(loadProcess());
  const step = proc.stations.build.find((s) => s.step === 'task');
  delete step.send;
  step.context = 120000;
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

test('keyFileLines words a line as the split visit does', () => {
  assert.strictEqual(
    keyFileLines([{ path: 'a.js', chars: 3 }, { path: 'b', chars: 1 }, { path: 'gone.js', chars: null }]),
    '- a.js: 3 characters\n- b: 1 character\n- gone.js: not in the working copy',
  );
});

const LIMITS = loadProcess().limits.medium;

test('keyFileOutline gives Markdown headings with line numbers and skips fenced ones', () => {
  const text = ['# One', 'prose', '```', '# not a heading', '```', '## Two  ', '#nospace'].join('\n');
  assert.deepStrictEqual(keyFileOutline('docs/a.md', text), ['L1: # One', 'L6: ## Two']);
});

test('keyFileOutline gives column-0 JS declarations, not indented ones, and [] for other files', () => {
  const text = ['function a() {', '  function inner() {}', 'class B {}', 'const c = 1;', 'module.exports = {};', "test('x', () => {});", 'async function d() {}', 'let e;', 'x = 1;'].join('\n');
  assert.deepStrictEqual(keyFileOutline('a.js', text), [
    'L1: function a() {', 'L3: class B {}', 'L4: const c = 1;', 'L5: module.exports = {};', "L6: test('x', () => {});", 'L7: async function d() {}', 'L8: let e;',
  ]);
  assert.deepStrictEqual(keyFileOutline('a.json', text), []);
  assert.strictEqual(keyFileOutline('a.md', '# ' + 'x'.repeat(300))[0].length, 'L1: '.length + 120);
});

test('keyFileEntry: whole at exactly keyFileWhole characters, outlined one over', () => {
  const at = 'a'.repeat(LIMITS.keyFileWhole);
  assert.deepStrictEqual(keyFileEntry({ limits: LIMITS, path: 'a.md', text: at }), { outlined: false, body: at });
  const over = keyFileEntry({ limits: LIMITS, path: 'a.md', text: at + '\n# H' });
  assert.strictEqual(over.outlined, true);
  assert.ok(over.body.startsWith(`${LIMITS.keyFileWhole + 4} characters, 2 lines; an outline, not the text:\n`));
  assert.ok(over.body.endsWith('L2: # H'));
});

test('keyFileEntry: a huge outline is cut at keyFileOutline with a more line, and is deterministic', () => {
  const text = Array.from({ length: 5000 }, (_, i) => `# Heading ${i}\n${'x'.repeat(110)}`).join('\n');
  assert.ok(text.length >= 600000);
  const input = { limits: LIMITS, path: 'big.md', text };
  const { body } = keyFileEntry(input);
  const part = body.slice(body.indexOf('\n'));
  assert.ok(part.length <= LIMITS.keyFileOutline, String(part.length));
  assert.ok(part.length > LIMITS.keyFileOutline - 200);
  assert.match(body, /\n\.\.\. and \d+ more outline lines$/);
  assert.strictEqual(keyFileEntry(input).body, body);
});

test('keyFileEntry: a cap too small for even the more line is still respected', () => {
  const text = Array.from({ length: 2000 }, (_, i) => `# Heading ${i}`).join('\n');
  for (const cap of [10, 1, 40]) {
    const { body } = keyFileEntry({ limits: { ...LIMITS, keyFileOutline: cap }, path: 'big.md', text });
    assert.ok(body.slice(body.indexOf('\n')).length <= cap, `cap ${cap}: ${body}`);
  }
});

test('keyFileBound is at least the entry body plus the path and 22', () => {
  for (const chars of [3001, 10000, 600000]) {
    for (const shape of ['one line', 'a line per character']) {
      const text = shape === 'one line' ? '#'.repeat(chars) : '# h\n'.repeat(Math.ceil(chars / 4)).slice(0, chars);
      const body = keyFileEntry({ limits: LIMITS, path: 'docs/a.md', text }).body;
      assert.ok(keyFileBound({ limits: LIMITS, path: 'docs/a.md', chars }) >= body.length + 'docs/a.md'.length + 22, `${chars} ${shape}`);
    }
  }
  assert.strictEqual(keyFileBound({ limits: LIMITS, path: 'a.md', chars: 100 }), 100 + 4 + 40);
});

test('keyFileEntry: a final newline does not add a line to the count', () => {
  const text = '# H\n' + 'a'.repeat(LIMITS.keyFileWhole);
  const body = (t) => keyFileEntry({ limits: LIMITS, path: 'a.md', text: t }).body;
  assert.ok(body(text + '\n').startsWith(`${text.length + 1} characters, 2 lines;`));
  assert.ok(body(text).startsWith(`${text.length} characters, 2 lines;`));
});

test('keyFileEntry: a large file with no outline gets a marker, counted toward the cap and dropped when it does not fit', () => {
  const text = '{"a":"' + 'x'.repeat(LIMITS.keyFileWhole) + '"}';
  const { body } = keyFileEntry({ limits: LIMITS, path: 'a.json', text });
  assert.ok(body.endsWith('\n(no outline lines found)'), body);
  assert.ok(body.slice(body.indexOf('\n')).length <= LIMITS.keyFileOutline);
  const tiny = keyFileEntry({ limits: { ...LIMITS, keyFileOutline: 10 }, path: 'a.json', text }).body;
  assert.ok(!tiny.includes('no outline'));
  assert.ok(tiny.slice(tiny.indexOf('\n')).length <= 10);
  assert.ok(keyFileBound({ limits: LIMITS, path: 'a.json', chars: text.length }) >= body.length + 'a.json'.length + 22);
});

test('keyFileOutline: a .markdown file is outlined as a .md one is', () => {
  const text = ['# One', '```', '# not a heading', '```', 'text', '## Two'].join('\n');
  assert.deepStrictEqual(keyFileOutline('docs/a.markdown', text), ['L1: # One', 'L6: ## Two']);
});

test('keyFileBound stays above what is sent when the size is in bytes and keyFileWhole is over keyFileOutline', () => {
  const limits = { ...LIMITS, keyFileWhole: 5000, keyFileOutline: 3000 };
  const text = 'é'.repeat(3400) + 'a'.repeat(1300); // 4700 characters, 8100 bytes: GitHub's size is over keyFileWhole, the text is not
  const bytes = Buffer.byteLength(text, 'utf8');
  assert.ok(bytes > limits.keyFileWhole && text.length <= limits.keyFileWhole, `${bytes} ${text.length}`);
  const body = keyFileEntry({ limits, path: 'docs/a.md', text }).body;
  assert.strictEqual(body, text, 'the engine sends it whole');
  assert.ok(keyFileBound({ limits, path: 'docs/a.md', chars: bytes }) >= body.length + 'docs/a.md'.length + 22);
});

test('keyFileOutline: .ts exports are outlined', () => {
  const text = ['export function a() {}', 'export default class B {}', 'export const c = 1;', 'export async function d() {}', 'const e = 1;', '  export const nested = 1;'].join('\n');
  assert.deepStrictEqual(keyFileOutline('a.ts', text), [
    'L1: export function a() {}', 'L2: export default class B {}', 'L3: export const c = 1;', 'L4: export async function d() {}', 'L5: const e = 1;',
  ]);
});
