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
  assert.strictEqual(countWords('a\u00a0b'), 1);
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
  const stale = [
    { path: 'a', limit: 10, count: 8 },
    { path: 'b', limit: 20, count: 15 },
    { path: 'gone', limit: 5, count: null },
  ];
  const out = lowerBaseline(text, stale);
  assert.strictEqual(out, '# header  kept\n\na 8\nb 15\nc 30\n# tail\n');
  assert.ok(!out.includes('\r'));
  assert.strictEqual(lowerBaseline(text.replace(/\n/g, '\r\n'), stale), out);
});

test('lowerBaseline leaves an indented line byte-untouched even when its path is stale', () => {
  const text = 'a 10\n a 10\n';
  assert.strictEqual(lowerBaseline(text, [{ path: 'a', limit: 10, count: 4 }]), 'a 4\n a 10\n');
  assert.strictEqual(lowerBaseline(' a 10\n', [{ path: 'a', limit: 10, count: null }]), ' a 10\n');
});

// --- real-checkout check, CLI and fixture trees (#6521 task 2) ---
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('./helpers/tmp-dir');
const { skillCounts, isCi, runRatchet, run } = require('../tools/skill-word-ratchet');

const ROOT = path.resolve(__dirname, '..');
const CI = isCi(process.env);

function fixture() {
  const root = scratchDir('ct-swr-');
  fs.mkdirSync(path.join(root, 'plugin', 'skills', 'a'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tools'), { recursive: true });
  fs.writeFileSync(path.join(root, 'plugin', 'skills', 'a', 'SKILL.md'), 'one two three four five six\n');
  return { root, baselinePath: path.join(root, 'tools', 'skill-word-baseline.txt'), skill: path.join(root, 'plugin', 'skills', 'a', 'SKILL.md') };
}

function cli(argv) {
  let out = '';
  let err = '';
  const code = run(argv, { stdout: (s) => { out += s; }, stderr: (s) => { err += s; } });
  return { code, out, err };
}

function written(f) {
  const r = cli(['--root', f.root, '--write-baseline']);
  assert.strictEqual(r.code, 0, r.err);
  return f;
}

test('skillCounts keys each SKILL.md by its repo-relative path and skips directories without one', () => {
  const f = fixture();
  fs.mkdirSync(path.join(f.root, 'plugin', 'skills', '_shared'), { recursive: true });
  fs.writeFileSync(path.join(f.root, 'plugin', 'skills', '_shared', 'x.md'), 'ignored words');
  assert.deepStrictEqual([...skillCounts(f.root)], [['plugin/skills/a/SKILL.md', 6]]);
});

test('AC1.1 AC1.3: adding a sentence to a SKILL.md fails the check on a fixture tree', () => {
  const f = written(fixture());
  assert.deepStrictEqual(runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: true }).failures, []);
  fs.appendFileSync(f.skill, 'One more sentence here.\n');
  const r = runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: true });
  assert.strictEqual(r.failures.length, 1);
  assert.ok(r.failures[0].message.includes('plugin/skills/a/SKILL.md'));
  assert.ok(r.failures[0].message.includes('tools/skill-word-baseline.txt'));
  const c = cli(['--root', f.root]);
  assert.strictEqual(c.code, 1);
  assert.ok(c.out.includes('plugin/skills/a/SKILL.md: 10 words, limit 6'), c.out);
});

test('AC2.1 AC2.2 AC2.3: removing a sentence passes and lowers the fixture baseline line locally', () => {
  const f = written(fixture());
  fs.writeFileSync(f.skill, 'one two\n');
  const r = runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: false });
  assert.deepStrictEqual(r.failures, []);
  assert.strictEqual(r.wrote, true);
  assert.match(fs.readFileSync(f.baselinePath, 'utf8'), /^plugin\/skills\/a\/SKILL\.md 2$/m);
  assert.deepStrictEqual(runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: false }).stale, []);
});

test('isCi: CI set and non-empty means CI; unset or empty means a local run', () => {
  assert.strictEqual(isCi({ CI: 'true' }), true);
  assert.strictEqual(isCi({ CI: '1' }), true);
  assert.strictEqual(isCi({ CI: '' }), false);
  assert.strictEqual(isCi({}), false);
});

test('AC2.4: with CI set nothing is written and the run passes', () => {
  const f = written(fixture());
  fs.writeFileSync(f.skill, 'one two\n');
  const before = fs.readFileSync(f.baselinePath);
  const r = runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: isCi({ CI: 'true' }) });
  assert.deepStrictEqual(r.failures, []);
  assert.strictEqual(r.wrote, false);
  assert.strictEqual(r.stale.length, 1);
  assert.ok(before.equals(fs.readFileSync(f.baselinePath)));
});

test('a lowering write that throws leaves the run green', () => {
  const f = written(fixture());
  fs.writeFileSync(f.skill, 'one two\n');
  const r = runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: false, writeFile: () => { throw new Error('EPERM: no write'); } });
  assert.deepStrictEqual(r.failures, []);
  assert.strictEqual(r.wrote, false);
  assert.match(r.writeError, /EPERM/);
});

test('a deleted skill directory removes its line locally', () => {
  const f = written(fixture());
  fs.rmSync(path.join(f.root, 'plugin', 'skills', 'a'), { recursive: true });
  const r = runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: false });
  assert.deepStrictEqual(r.failures, []);
  assert.strictEqual(r.wrote, true);
  assert.ok(!fs.readFileSync(f.baselinePath, 'utf8').includes('plugin/skills/a/SKILL.md'));
});

test('a baseline syntax error is reported and never lowered over', () => {
  const f = written(fixture());
  fs.writeFileSync(f.skill, 'one two\n');
  fs.appendFileSync(f.baselinePath, 'garbage line\n');
  const before = fs.readFileSync(f.baselinePath);
  const r = runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: false });
  assert.strictEqual(r.errors.length, 1);
  assert.match(r.errors[0], /^tools\/skill-word-baseline\.txt:\d+: /);
  assert.strictEqual(r.wrote, false);
  assert.ok(before.equals(fs.readFileSync(f.baselinePath)));
  assert.strictEqual(cli(['--root', f.root]).code, 1);
});

test('a missing baseline file is a baseline error, never a crash', () => {
  const f = fixture();
  const r = runRatchet({ root: f.root, baselinePath: f.baselinePath, ci: false });
  assert.deepStrictEqual(r.errors, ['tools/skill-word-baseline.txt: baseline file not found']);
  assert.strictEqual(r.wrote, false);
  const c = cli(['--root', f.root]);
  assert.strictEqual(c.code, 1);
  assert.ok(c.out.includes('baseline file not found'), c.out);
});

test('a baseline in a root-level directory named like ..x is displayed relative to the root', () => {
  const f = fixture();
  const inside = path.join(f.root, '..x', 'b.txt');
  const r = runRatchet({ root: f.root, baselinePath: inside, ci: true });
  assert.deepStrictEqual(r.errors, ['..x/b.txt: baseline file not found']);
});

test('a baseline outside the root is displayed as given', () => {
  const f = fixture();
  const other = path.join(scratchDir('ct-swr-b-'), 'b.txt');
  const r = runRatchet({ root: f.root, baselinePath: other, ci: true });
  assert.deepStrictEqual(r.errors, [`${other}: baseline file not found`]);
});

test('CLI: --write-baseline writes a header and sorted data lines; check mode is read-only; bad flags exit 2', () => {
  const f = fixture();
  fs.mkdirSync(path.join(f.root, 'plugin', 'skills', '0first'), { recursive: true });
  fs.writeFileSync(path.join(f.root, 'plugin', 'skills', '0first', 'SKILL.md'), 'x y\n');
  written(f);
  const text = fs.readFileSync(f.baselinePath, 'utf8');
  assert.ok(text.startsWith('#'));
  assert.ok(text.includes('#   <path> <limit> exception YYYY-MM-DD: <reason>\n'), 'the header documents the exception line format');
  const data = text.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.deepStrictEqual(data, ['plugin/skills/0first/SKILL.md 2', 'plugin/skills/a/SKILL.md 6']);
  fs.writeFileSync(f.skill, 'one\n');
  const before = fs.readFileSync(f.baselinePath);
  const c = cli(['--root', f.root]);
  assert.strictEqual(c.code, 0);
  assert.ok(before.equals(fs.readFileSync(f.baselinePath)));
  assert.ok(c.out.includes('plugin/skills/a/SKILL.md'));
  assert.strictEqual(cli(['--bogus']).code, 2);
  assert.strictEqual(cli(['--root']).code, 2);
});

test('AC5.2: every SKILL.md is within its baseline limit', (t) => {
  const r = runRatchet({ root: ROOT, baselinePath: path.join(ROOT, BASELINE_REL), ci: CI });
  for (const s of r.stale) t.diagnostic(`stale: ${s.path} limit ${s.limit} count ${s.count}`);
  if (r.writeError) t.diagnostic(`lowering write failed: ${r.writeError}`);
  const problems = [...r.errors, ...r.failures.map((f) => f.message)];
  assert.deepStrictEqual(problems, [], problems.join('\n'));
});
