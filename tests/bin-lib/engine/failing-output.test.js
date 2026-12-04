'use strict';
// The engine's failing-output collector and composer (#6582): the failure blocks of a long test output (node's spec
// reporter and TAP) collected chunk by chunk within a bound, and composed failures first, then the totals, then the tail.
// Fixtures are literal strings shaped like real node 20 / node 24 output.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { createFailureCollector, composeFailingOutput, leadWithFailures } = require(path.join(LIB, 'engine', 'failing-output'));

// ---- fixtures ----

// The indented error lines node prints under a `✖` line, with a whitespace-only line inside (it belongs to the block).
const errorBody = (name, file, extra = []) => [
  `  AssertionError [ERR_ASSERTION]: ${name} expected values to be strictly equal:`,
  '  ',
  '  1 !== 2',
  ...extra,
  `      at TestContext.<anonymous> (/work/${file}:4:34)`,
];
// node 20 prints the inline `✖` line with its body; node 24 prints it bare.
const inline = (name, file, extra) => [`✖ ${name} (0.5ms)`, ...errorBody(name, file, extra)].join('\n') + '\n';
// The repeat under `✖ failing tests:`, with its `test at` line (a different duration: the dedup key drops it).
const summary = (name, file, extra) => [`test at ${file}:4:1`, `✖ ${name} (0.75ms)`, ...errorBody(name, file, extra)].join('\n');

function node20(failures, { tests = 10, pass = 8 } = {}) {
  return '✔ passes one (0.3ms)\n'
    + failures.map(([n, f, x]) => inline(n, f, x)).join('')
    + `ℹ tests ${tests}\nℹ suites 0\nℹ pass ${pass}\nℹ fail ${failures.length}\nℹ duration_ms 49.7\n\n✖ failing tests:\n\n`
    + failures.map(([n, f, x]) => summary(n, f, x)).join('\n\n') + '\n';
}

const TAP = [
  'TAP version 13',
  '# Subtest: passes one',
  'ok 1 - passes one',
  '  ---',
  '  duration_ms: 0.33',
  "  type: 'test'",
  '  ...',
  '# Subtest: fails one',
  'not ok 2 - fails one',
  '  ---',
  '  duration_ms: 0.43',
  "  location: '/work/tests/a.test.js:4:1'",
  "  failureType: 'testCodeFailure'",
  '  error: |-',
  '    Expected values to be strictly equal:',
  '    ',
  '    1 !== 2',
  '  stack: |-',
  '    TestContext.<anonymous> (/work/tests/a.test.js:4:34)',
  '  ...',
  '# Subtest: group',
  '    # Subtest: inner fails',
  '    not ok 1 - inner fails',
  '      ---',
  '      duration_ms: 0.06',
  "      location: '/work/tests/a.test.js:6:11'",
  "      failureType: 'testCodeFailure'",
  "      error: 'boom'",
  '      stack: |-',
  '        TestContext.<anonymous> (/work/tests/a.test.js:6:45)',
  '      ...',
  '    # Subtest: inner ok',
  '    ok 2 - inner ok',
  '      ---',
  '      duration_ms: 0.05',
  '      ...',
  '    1..2',
  'not ok 3 - group',
  '  ---',
  '  duration_ms: 0.29',
  "  location: '/work/tests/a.test.js:5:1'",
  "  failureType: 'subtestsFailed'",
  "  error: '1 subtest failed'",
  '  ...',
  '1..3',
  '# tests 5',
  '# suites 0',
  '# pass 2',
  '# fail 3',
  '# duration_ms 46.9',
  '',
].join('\n');

function collect(text, limit = 20000) {
  const c = createFailureCollector({ limit });
  c.feed(text);
  return c.result();
}

const stamp = (text) => text.split('\n').map((l) => `2026-12-03T10:56:40.8530039Z ${l}`).join('\n');
const twelve = () => Array.from({ length: 12 }, (_, i) => {
  const file = `tests/${'abc'[Math.floor(i / 4)]}.test.js`;
  return [`fails ${i}`, file, Array.from({ length: 11 }, (_, k) => `    detail ${i}.${k} ${'x'.repeat(66)}`)];
});
const headerCount = (text) => Number(/^\[failing tests: (\d+) failure block\(s\) from the whole output, each once\]$/m.exec(text)[1]);
const moreLine = (text) => /^\[(\d+) more failed, in: (.*)\]$/m.exec(text);

// ---- cases ----

test('AC1.1: node spec blocks are kept once each, with their test at line and assertion lines, plus the totals', () => {
  const r = collect(node20([['fails one', 'tests/a.test.js'], ['fails two', 'tests/b.test.js']]));
  assert.strictEqual(r.blocks.length, 2);
  for (const b of r.blocks) assert.ok(b.text.startsWith('test at '), b.text);
  assert.deepStrictEqual(r.blocks.map((b) => b.file), ['tests/a.test.js', 'tests/b.test.js']);
  assert.strictEqual(r.blocks[0].text, summary('fails one', 'tests/a.test.js'));
  assert.deepStrictEqual(r.totals, ['ℹ tests 10', 'ℹ pass 8', 'ℹ fail 2']);
  assert.strictEqual(r.more, 0);
});

test('AC2.1: more blocks than fit keep the first whole and name how many more and their files', () => {
  const failures = twelve();
  const text = node20(failures, { tests: 20, pass: 8 });
  const out = leadWithFailures(text, 5000);
  assert.ok(out.length <= 5000, String(out.length));
  assert.ok(out.includes(summary(...failures[0])), 'the first block is whole');
  const m = /^\[(\d+) more failed, in: .*tests\/c\.test\.js/m.exec(out);
  assert.ok(m, out);
  const kept = headerCount(out);
  assert.ok(kept >= 1);
  assert.strictEqual(Number(m[1]) + kept, 12);
  assert.ok(!moreLine(out)[0].includes('(file not named)'), moreLine(out)[0]);
});

test('a composed text collected again keeps its more-count and files', () => {
  const composed = leadWithFailures(node20(twelve(), { tests: 20, pass: 8 }), 5000);
  const again = leadWithFailures(composed, 3000);
  assert.ok(again.length <= 3000);
  const m = moreLine(again);
  assert.ok(m, again);
  assert.strictEqual(Number(m[1]) + headerCount(again), 12);
  assert.ok(m[2].split(', ').includes('tests/c.test.js'), m[0]);
});

test('a composed tail holding an overflowed block is not counted again', () => {
  const composed = composeFailingOutput(
    { blocks: [{ text: summary('fails one', 'tests/a.test.js'), file: 'tests/a.test.js' }], more: 1, moreFiles: ['tests/b.test.js'], totals: [] },
    { tail: summary('fails two', 'tests/b.test.js'), total: 9999, limit: 5000 },
  );
  assert.ok(composed.endsWith(summary('fails two', 'tests/b.test.js')), composed);
  const r = collect(composed);
  assert.deepStrictEqual(r.blocks.map((b) => b.file), ['tests/a.test.js']);
  assert.strictEqual(r.more, 1);
  assert.deepStrictEqual(r.moreFiles, ['tests/b.test.js']);
});

test('a stderr chunk inside a split stdout line does not corrupt it', () => {
  const c = createFailureCollector({ limit: 20000 });
  c.feed('✖ fa', 'stdout');
  c.feed('noise\n', 'stderr');
  c.feed('ils one (1ms)\n  Error: x\n', 'stdout');
  const r = c.result();
  assert.strictEqual(r.blocks.length, 1);
  assert.strictEqual(r.blocks[0].text.split('\n')[0], '✖ fails one (1ms)');
  assert.strictEqual(r.blocks[0].file, '(file not named)');
});

test('AC3.1: no failure block composes to null', () => {
  const passing = '✔ passes one (0.3ms)\n✔ passes two (0.1ms)\nℹ tests 2\nℹ pass 2\nℹ fail 0\n';
  assert.strictEqual(composeFailingOutput(collect(passing), { tail: passing, total: passing.length, limit: 20000 }), null);
  const heading = '✔ passes one (0.3ms)\n✖ fails one (0.4ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n\n✖ failing tests:\n';
  assert.strictEqual(composeFailingOutput(collect(heading), { tail: heading, total: heading.length, limit: 20000 }), null);
  assert.strictEqual(leadWithFailures('ok\n'.repeat(9000), 100), null);
});

test('AC4.1: TAP not ok blocks are kept with their YAML, and a subtestsFailed parent is dropped', () => {
  const r = collect(TAP);
  assert.strictEqual(r.blocks.length, 2);
  assert.deepStrictEqual(r.blocks.map((b) => b.text.split('\n')[0]), ['not ok 2 - fails one', 'not ok 1 - inner fails']);
  assert.ok(r.blocks[0].text.includes("  failureType: 'testCodeFailure'") && r.blocks[0].text.endsWith('  ...'));
  assert.ok(r.blocks[1].text.includes("  error: 'boom'"));
  assert.deepStrictEqual(r.blocks.map((b) => b.file), ['/work/tests/a.test.js', '/work/tests/a.test.js']);
  assert.deepStrictEqual(r.totals, ['# tests 5', '# pass 2', '# fail 3']);
});

test('AC4.2: a TAP not ok with a # TODO or # SKIP directive is not a failure block', () => {
  const body = ['  ---', '  duration_ms: 0.1', "  failureType: 'testCodeFailure'", '  ...'];
  const text = [
    'TAP version 13',
    'not ok 1 - real failure',
    ...body,
    'not ok 2 - a todo that fails # TODO',
    ...body,
    'not ok 3 - skipped one # SKIP because',
    ...body,
    '1..3',
    '# tests 3',
    '# fail 3',
  ].join('\n') + '\n';
  const r = collect(text);
  assert.strictEqual(r.blocks.length, 1);
  assert.strictEqual(r.blocks[0].text.split('\n')[0], 'not ok 1 - real failure');
});

test('AC5.1: GitHub Actions timestamps are stripped before matching', () => {
  const spec = node20([['fails one', 'tests/a.test.js'], ['fails two', 'tests/b.test.js']]);
  for (const text of [spec, TAP]) {
    const plain = collect(text);
    const stamped = collect(stamp(text));
    assert.ok(plain.blocks.length >= 2);
    assert.deepStrictEqual(stamped, plain);
    for (const b of stamped.blocks) assert.ok(!/^\d{4}-\d\d-\d\dT/m.test(b.text), b.text);
  }
});

test('AC6.1: 50 MB fed in 64 KB chunks keeps heldSize bounded', () => {
  const limit = 20000;
  const pass = '✔ passes a test with a fairly ordinary name here (0.123ms)\n';
  const per = Math.floor((50 * 1024 * 1024) / 4 / pass.length);
  const fail = (i) => '\n' + summary(`fails ${i}`, `tests/f${i}.test.js`) + '\n\n';
  // One 1 MB line with no newline, so a partial line is held across many chunks.
  const longLine = 'z'.repeat(1024 * 1024) + '\n';
  const text = pass.repeat(per) + fail(1) + pass.repeat(per) + longLine + fail(2) + pass.repeat(per) + fail(3) + pass.repeat(per);
  assert.ok(text.length >= 50 * 1000 * 1000);
  const c = createFailureCollector({ limit });
  let max = 0;
  for (let i = 0; i < text.length; i += 64 * 1024) {
    c.feed(text.slice(i, i + 64 * 1024));
    max = Math.max(max, c.heldSize());
  }
  assert.ok(max <= 2 * limit + 8000, String(max));
  assert.deepStrictEqual(c.result().blocks.map((b) => b.file), ['tests/f1.test.js', 'tests/f2.test.js', 'tests/f3.test.js']);
});

test('a line split across chunks is matched whole', () => {
  const text = node20([['fails one', 'tests/a.test.js'], ['fails two', 'tests/b.test.js']]) + TAP + stamp(TAP);
  const c = createFailureCollector({ limit: 20000 });
  for (const ch of text) c.feed(ch);
  const whole = collect(text);
  assert.strictEqual(whole.blocks.length, 4);
  assert.deepStrictEqual(c.result(), whole);
});

test('two failures sharing a name in different files both survive', () => {
  const text = '✖ failing tests:\n\n' + summary('fails one', 'tests/a.test.js') + '\n\n' + summary('fails one', 'tests/b.test.js') + '\n';
  const r = collect(text);
  assert.deepStrictEqual(r.blocks.map((b) => b.file), ['tests/a.test.js', 'tests/b.test.js']);
});

test('a single block longer than the limit is kept cut, within the limit', () => {
  const long = Array.from({ length: 300 }, (_, k) => `    line ${k} ${'y'.repeat(90)}`);
  const text = '✖ failing tests:\n\n' + summary('fails big', 'tests/a.test.js', long) + '\n';
  assert.ok(text.length > 30000);
  const out = leadWithFailures(text, 20000);
  assert.ok(out.length <= 20000, String(out.length));
  assert.ok(out.includes('[this block is cut]'));
  assert.ok(out.includes('test at tests/a.test.js:4:1\n✖ fails big (0.75ms)'));
  assert.strictEqual(headerCount(out), 1);
});

test('the tail is omitted when fewer than 200 characters are left', () => {
  const header = '[failing tests: 1 failure block(s) from the whole output, each once]';
  const compose = (left) => composeFailingOutput(
    { blocks: [{ text: 'x'.repeat(1000 - header.length - 1 - left), file: 'f' }], more: 0, moreFiles: [], totals: [] },
    { tail: 'y'.repeat(1000), total: 5000, limit: 1000 },
  );
  const omitted = compose(150);
  assert.strictEqual(omitted.length, 850);
  assert.ok(!omitted.includes('[the last '));
  const kept = compose(250);
  assert.ok(kept.length <= 1000);
  assert.match(kept, /\n\[the last (\d+) of 5000 characters of the output\]\ny+$/);
});

test('a block the collector cut is marked cut even when a long file name makes it fit the composed room', () => {
  const file = `/home/runner/work/claude-tweaks/claude-tweaks/tests/${'deeply-nested-fixtures/'.repeat(5)}raw-markdown-read.test.js`;
  assert.ok(file.length >= 180, String(file.length));
  const text = ['not ok 1 - huge', '  ---', `  location: '${file}:4:1'`, '  error: |-',
    ...Array.from({ length: 400 }, (_, k) => `    e${k} ${'e'.repeat(100)}`), '  ...', '1..1', '# tests 1', '# pass 0', '# fail 1', ''].join('\n');
  assert.ok(text.length > 40000);
  const r = collect(text, 20000);
  assert.strictEqual(r.blocks.length, 1);
  assert.ok(r.blocks[0].text.endsWith('\n[this block is cut]'), r.blocks[0].text.slice(-80));
  assert.ok(r.blocks[0].text.length + r.blocks[0].file.length <= 20000);
  const out = leadWithFailures(text, 20000);
  assert.ok(out.length <= 20000, String(out.length));
  assert.strictEqual(out.split('[this block is cut]').length, 2, 'one cut mark');
});

test('a cut block composed and collected again keeps its cut mark, once', () => {
  const long = Array.from({ length: 300 }, (_, k) => `    line ${k} ${'y'.repeat(90)}`);
  const text = '✖ failing tests:\n\n' + summary('fails big', 'tests/a.test.js', long) + '\n';
  const marks = (s) => s.split('[this block is cut]').length - 1;
  const first = leadWithFailures(text, 20000);
  assert.strictEqual(marks(first), 1);
  for (const limit of [20000, 8000]) {
    const again = leadWithFailures(first, limit);
    assert.ok(again.length <= limit, String(again.length));
    assert.strictEqual(headerCount(again), 1, `limit ${limit}`);
    assert.strictEqual(marks(again), 1, `limit ${limit}: one cut mark`);
    assert.ok(again.includes('test at tests/a.test.js:4:1\n✖ fails big (0.75ms)'));
  }
});

test('a tail line skips its tail only after a composed header, at most its own total and 4 * limit', () => {
  const after = 'not ok 1 - after\n';
  assert.strictEqual(collect(`[the last 999999999 of 1 characters of the output]\n${after}`, 1000).blocks.length, 1);
  assert.strictEqual(collect(`[the last 20 of 30 characters of the output]\n${after}`, 1000).blocks.length, 1, 'no header: no skip');
  const header = '[failing tests: 0 failure block(s) from the whole output, each once]\n';
  assert.strictEqual(collect(`${header}[the last 999999999 of 1 characters of the output]\n${after}`, 1000).blocks.length, 1, 'T > M: no skip');
  const filler = `${'x'.repeat(99)}\n`.repeat(41); // 4,100 characters: past 4 * limit
  const r = collect(`${header}[the last 999999999 of 999999999 characters of the output]\n${filler}${after}`, 1000);
  assert.strictEqual(r.blocks.length, 1, 'the skip stops at 4 * limit');
});

test('more-line names holding ", " read back whole, and a (file not named) read back stays named', () => {
  const names = ['tests/a, b.test.js', '"quoted".test.js', 'tests/c.test.js'];
  const composed = composeFailingOutput({ blocks: [], more: 3, moreFiles: names, totals: [] }, { tail: '', total: 0, limit: 2000 });
  const r = collect(composed, 2000);
  assert.strictEqual(r.more, 3);
  assert.deepStrictEqual(r.moreFiles, names);

  const bigA = summary('fails one', 'tests/a.test.js', Array.from({ length: 5 }, (_, k) => `    a${k} ${'a'.repeat(60)}`));
  const text = '[2 more failed, in: (file not named)]\n'
    + bigA + '\n' + inline('fails two', 'tests/b.test.js') + '\n' + summary('fails two', 'tests/b.test.js') + '\n';
  const u = collect(text, 600);
  assert.strictEqual(u.blocks.length, 1);
  assert.strictEqual(u.more, 3);
  assert.deepStrictEqual(u.moreFiles, ['(file not named)', 'tests/b.test.js']);
});

test('a partial line past its room keeps its head and drops the rest of that line', () => {
  const c = createFailureCollector({ limit: 1000 });
  c.feed(`test at ${'p'.repeat(1500)}`);
  c.feed(`${'q'.repeat(10)}/x.test.js:4:1\n✖ fails one (1ms)\n  Error: x\n`);
  const r = c.result();
  assert.strictEqual(r.blocks.length, 1);
  assert.strictEqual(r.blocks[0].file, '(file not named)', 'the head and the line end were not joined into a test at line');
  assert.ok(!r.blocks[0].text.includes('q'));
});

test('a spec parent whose only body line is N subtest(s) failed is dropped', () => {
  const text = '✖ failing tests:\n\n'
    + "test at tests/a.test.js:5:1\n✖ group (1ms)\n  '1 subtest failed'\n\n"
    + 'test at tests/a.test.js:9:1\n✖ suite (1ms)\n  2 subtests failed\n\n'
    + "test at tests/a.test.js:12:1\n✖ mixed (1ms)\n  '1 subtest failed'\n  Error: real\n\n"
    + summary('fails one', 'tests/a.test.js') + '\n';
  const r = collect(text);
  assert.deepStrictEqual(r.blocks.map((b) => b.text.split('\n')[1]), ['✖ mixed (1ms)', '✖ fails one (0.75ms)']);
});

test('a node spec todo or skipped test that fails is not a failure block, its body lines go with it', () => {
  const body = (n) => [`  AssertionError [ERR_ASSERTION]: ${n} expected values to be strictly equal:`, '  ', '  1 !== 2', `      at TestContext.<anonymous> (/work/tests/a.test.js:8:34)`];
  // node 20: the todo test prints its directive inline and again under the failing tests heading, with its body both times.
  const text = ['✔ passes one (0.3ms)', '✖ todo fails (2.649083ms) # TODO', ...body('todo'), '✖ skipped fails (1.1ms) # SKIP because', ...body('skipped'), '✖ really fails (0.5ms)', ...body('real'), 'ℹ tests 4', 'ℹ pass 1', 'ℹ fail 3', 'ℹ todo 1', '', '✖ failing tests:', '',
    'test at tests/a.test.js:8:1', '✖ todo fails (2.649083ms) # TODO', ...body('todo'), '', 'test at tests/a.test.js:12:1', '✖ skipped fails (1.1ms) # SKIP because', ...body('skipped'), '', 'test at tests/a.test.js:16:1', '✖ really fails (0.75ms)', ...body('real'), ''].join('\n');
  const r = collect(text);
  assert.strictEqual(r.blocks.length, 1);
  assert.strictEqual(r.blocks[0].text.split('\n')[1], '✖ really fails (0.75ms)');
  assert.ok(!r.blocks[0].text.includes('todo') && !r.blocks[0].text.includes('skipped'));
  assert.strictEqual(composeFailingOutput(r, { total: text.length, limit: 20000 }).includes('todo fails'), false);
});

test('a linter summary with a ✖ line is no failure block', () => {
  const lint = ['/work/a.js', '  1:1  error  x  no-undef', '', '✖ 2 problems (2 errors, 0 warnings)', '  1 error and 0 warnings potentially fixable with the `--fix` option.', ''].join('\n');
  assert.strictEqual(leadWithFailures(lint, 20000), null);
});

test('a leading byte order mark before a timestamp is stripped', () => {
  const r = collect(`\uFEFF2026-12-03T10:56:40.8530039Z ${inline('fails one', 'tests/a.test.js')}`);
  assert.strictEqual(r.blocks.length, 1);
  assert.strictEqual(r.blocks[0].text.split('\n')[0], '✖ fails one (0.5ms)');
});
