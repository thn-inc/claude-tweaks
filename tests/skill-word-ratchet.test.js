'use strict';
// tests/skill-word-ratchet.test.js — tools/skill-word-ratchet.js: count, parse, check, lower (#6521).
const { test } = require('node:test');
const assert = require('node:assert');
const { countWords, parseBaseline, checkFiles, lowerBaseline, BASELINE_REL } = require('../tools/skill-word-ratchet');

test('countWords splits on ASCII whitespace only', () => {
  assert.strictEqual(countWords('a b\tc\n d'), 4);
  assert.strictEqual(countWords(''), 0);
  const lf = 'one two\nthree four\nfive\n';
  assert.strictEqual(countWords(lf.replace(/\n/g, '\r\n')), countWords(lf));
  assert.strictEqual(countWords('a b'), 1);
});

test('AC3.2: an exception line without a date or a reason fails', () => {
  const ok = parseBaseline('p 10\nq 12 exception 2026-12-03: grew for a reason\n');
  assert.deepStrictEqual(ok.errors, []);
  assert.strictEqual(ok.entries.get('p').limit, 10);
  assert.strictEqual(ok.entries.get('p').exception, null);
  assert.strictEqual(ok.entries.get('q').limit, 12);
  assert.strictEqual(ok.entries.get('q').exception.date, '2026-12-03');
  assert.strictEqual(ok.entries.get('q').exception.reason, 'grew for a reason');

  const empty = parseBaseline('# c\n\n');
  assert.strictEqual(empty.entries.size, 0);
  assert.deepStrictEqual(empty.errors, []);

  for (const bad of ['p 12 exception', 'p 12 exception 2026-12-03:', 'p 12 exception 2026-13-40: r', 'p twelve']) {
    const r = parseBaseline(`# c\n${bad}\n`);
    assert.strictEqual(r.errors.length, 1, bad);
    assert.match(r.errors[0], new RegExp(`^${BASELINE_REL.replace(/\./g, '\\.')}:2: `), bad);
  }
  const dup = parseBaseline('p 1\np 2\n');
  assert.strictEqual(dup.errors.length, 1);
  assert.match(dup.errors[0], /:2: /);

  const lf = '# c\np 10\nq 12 exception 2026-12-03: r\n';
  assert.deepStrictEqual(parseBaseline(lf.replace(/\n/g, '\r\n')), parseBaseline(lf));
  assert.deepStrictEqual(parseBaseline(lf).errors, []);

  const indented = parseBaseline(' p 10\n');
  assert.strictEqual(indented.errors.length, 1);
  assert.strictEqual(indented.entries.size, 0);
});

test('parseBaseline errors and checkFiles messages name the display path', () => {
  const r = parseBaseline('p twelve\n', 'scratch/b.txt');
  assert.match(r.errors[0], /^scratch\/b\.txt:1: /);
  const { entries } = parseBaseline('plugin/skills/x/SKILL.md 5\n');
  const c = checkFiles({ counts: new Map([['plugin/skills/x/SKILL.md', 9]]), entries, display: 'scratch/b.txt' });
  assert.ok(c.failures[0].message.includes('scratch/b.txt'));
  const n = checkFiles({ counts: new Map([['plugin/skills/y/SKILL.md', 9]]), entries, display: 'scratch/b.txt' });
  assert.ok(n.failures[0].message.includes('limit 0 (no baseline line)'));
  assert.ok(n.failures[0].message.includes('scratch/b.txt'));
  assert.ok(!n.failures[0].message.includes(BASELINE_REL));
});

test('AC1.1 AC1.2 AC1.3: a file over its limit fails naming file, limit and count', () => {
  const { entries } = parseBaseline('plugin/skills/reflect/SKILL.md 3518\n');
  const c = checkFiles({ counts: new Map([['plugin/skills/reflect/SKILL.md', 3742]]), entries });
  assert.strictEqual(c.failures.length, 1);
  const f = c.failures[0];
  assert.ok(f.message.includes('plugin/skills/reflect/SKILL.md'));
  assert.ok(f.message.includes('limit 3518'));
  assert.ok(f.message.includes('3742 words'));
  assert.ok(f.message.includes(BASELINE_REL));
  assert.ok(f.message.includes('plugin/skills/reflect/SKILL.md 3742 exception YYYY-MM-DD: reason'));
  assert.deepStrictEqual([f.path, f.limit, f.count], ['plugin/skills/reflect/SKILL.md', 3518, 3742]);
  assert.deepStrictEqual(c.stale, []);
});

test('AC3.1: a SKILL.md with no baseline line fails and names the file', () => {
  const c = checkFiles({ counts: new Map([['plugin/skills/x/SKILL.md', 120]]), entries: new Map() });
  assert.strictEqual(c.failures.length, 1);
  const m = c.failures[0].message;
  assert.ok(m.includes('plugin/skills/x/SKILL.md'));
  assert.ok(m.includes('limit 0 (no baseline line)'));
  assert.ok(m.includes('"plugin/skills/x/SKILL.md 120"'));
  assert.ok(!m.includes('exception'));
});

test('AC3.3: an exception line raises the limit', () => {
  const { entries } = parseBaseline('plugin/skills/x/SKILL.md 4100 exception 2026-12-03: needed\n');
  const c = checkFiles({ counts: new Map([['plugin/skills/x/SKILL.md', 4000]]), entries });
  assert.deepStrictEqual(c.failures, []);
  assert.strictEqual(c.stale.length, 1);
});

test('equal to the limit is neither failure nor stale', () => {
  const { entries } = parseBaseline('p 7\n');
  const c = checkFiles({ counts: new Map([['p', 7]]), entries });
  assert.deepStrictEqual(c, { failures: [], stale: [] });
});

test('AC2.1: a file under its limit passes and is stale', () => {
  const { entries } = parseBaseline('p 10\ngone 5\n');
  const c = checkFiles({ counts: new Map([['p', 8]]), entries });
  assert.deepStrictEqual(c.failures, []);
  assert.deepStrictEqual(c.stale, [
    { path: 'p', limit: 10, count: 8 },
    { path: 'gone', limit: 5, count: null },
  ]);
});

test('lowerBaseline lowers, drops exceptions and removed files, and keeps the rest byte-identical', () => {
  const text = '# header  kept\n\na 10\nb 20 exception 2026-12-03: r\nc 30\ngone 5\n# tail\n';
  const out = lowerBaseline(text, [
    { path: 'a', limit: 10, count: 8 },
    { path: 'b', limit: 20, count: 15 },
    { path: 'gone', limit: 5, count: null },
  ]);
  assert.strictEqual(out, '# header  kept\n\na 8\nb 15\nc 30\n# tail\n');
  assert.ok(!out.includes('\r'));
  assert.strictEqual(lowerBaseline(text.replace(/\n/g, '\r\n'), [
    { path: 'a', limit: 10, count: 8 },
    { path: 'b', limit: 20, count: 15 },
    { path: 'gone', limit: 5, count: null },
  ]), out);
});
