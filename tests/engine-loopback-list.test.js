'use strict';

// #6453: the engine's test sandbox closes loopback, so the card's tests.affected leaves out the suites that
// need it (`--exclude-from tests/loopback-suites.txt`). This pins the card to the list and proves every
// listed suite really reaches loopback — itself, a tests/ helper it requires, or the product module the
// entry's comment names as the one that opens the listener (the last repo-relative path in the comment).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readExcludeList } = require('../tools/run-tests.js');
const { parseProjectCard, validateProjectCard } = require('../plugin/bin/lib/engine/shapes.js');
const { AFFECTED } = require('../plugin/bin/lib/engine/admit.js');
const { stripComments, stripperVerdict } = require('./helpers/strip-comments');
const { scratchDir, removeScratchDir } = require('./helpers/tmp-dir');
const { readText } = require('./helpers/read-skill');

const ROOT = path.resolve(__dirname, '..');
const LIST = 'tests/loopback-suites.txt';
const LOOPBACK = /\.listen\(|createServer\(|net\.connect\(|createConnection\(|127\.0\.0\.1|['"]::1['"]|localhost/;

const read = (rel) => readText(path.join(ROOT, rel));
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

// [{ entry, modules }] — modules are the repo-relative plugin/ paths in the comment lines right above the entry.
function listEntries(text) {
  const out = [];
  let comments = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (line.startsWith('#')) { comments.push(line); continue; }
    if (line === '') { comments = []; continue; }
    out.push({ entry: line, modules: comments.join(' ').match(/plugin\/[A-Za-z0-9._\/-]+\.js/g) || [] });
    comments = [];
  }
  return out;
}

// Does a plugin/bin listener module's code (comments blanked) reach loopback? A comment naming `localhost`
// never counts, and a file the stripper mis-parses or cannot compile does not pass.
function listenerHasLoopback(src) {
  const stripped = stripComments(src);
  return stripperVerdict(src, stripped) === 'ok' && LOOPBACK.test(stripped);
}

// The source of `rel` plus the tests/ helpers it requires by a relative path, one level.
const sourceCache = new Map();
function suiteSources(rel) {
  if (sourceCache.has(rel)) return sourceCache.get(rel);
  const src = read(rel);
  const sources = [src];
  for (const m of src.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const base = path.resolve(path.dirname(path.join(ROOT, rel)), m[1]);
    if (!base.startsWith(path.join(ROOT, 'tests') + path.sep)) continue;
    const file = [base, `${base}.js`, path.join(base, 'index.js')].find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
    if (file) sources.push(readText(file));
  }
  sourceCache.set(rel, sources);
  return sources;
}

// The entries of `text` that neither listen themselves nor reach a named listener module. [] means all pass.
function entriesWithoutLoopback(text) {
  const entries = readExcludeList(text, { exists });
  const named = new Map(listEntries(text).map((e) => [e.entry, e.modules]));
  const bad = [];
  for (const entry of entries) {
    const sources = suiteSources(entry);
    if (sources.some((s) => LOOPBACK.test(s))) continue;
    const modules = named.get(entry) || [];
    const listener = modules[modules.length - 1];
    const own = sources.join('\n');
    // Chain semantics: the comment names a chain of modules from what the suite touches to the one that
    // listens. The LAST one must hold the loopback call; the suite must mention at least one of the chain,
    // by its repo-relative path or its file name with extension (`ports.js`), never the bare stem, which
    // `cli` would find in "client". The file name may not continue a word, `.` or `-` on its left.
    const mentioned = modules.some((m) => own.includes(m)
      || new RegExp(`(^|[^\\w.-])${path.basename(m).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(own));
    if (listener && exists(listener) && listenerHasLoopback(read(listener)) && mentioned) continue;
    bad.push(entry);
  }
  return bad;
}

test('AC5.1 AC5.2: the card names the one loopback list, in a value the engine admits', () => {
  const card = parseProjectCard(read('.claude-tweaks/project-card.yml'));
  assert.ok(card.tests.affected.includes(`--exclude-from ${LIST}`));
  assert.match(card.tests.affected, AFFECTED);
  assert.deepEqual(validateProjectCard(card), { ok: true, errors: [] });
});

test('AC6.1 AC6.2: every listed suite opens loopback', () => {
  const text = read(LIST);
  assert.ok(listEntries(text).length >= 8, 'the list names the loopback suites');
  assert.deepEqual(entriesWithoutLoopback(text), []);
});

test('AC6.2: a listed file with no loopback call fails the check', () => {
  assert.deepEqual(entriesWithoutLoopback('tests/run-tests-shard.test.js\n'), ['tests/run-tests-shard.test.js']);
});

test('AC6.2: an entry whose comment names a module with no listen call fails the check', () => {
  const text = '# listens via plugin/bin/lib/engine/shapes.js\ntests/run-tests-shard.test.js\n';
  assert.deepEqual(entriesWithoutLoopback(text), ['tests/run-tests-shard.test.js']);
});

test('AC6.2: an entry naming a listener module its suite never mentions fails the check', () => {
  const text = '# listens via plugin/bin/lib/ports/probe.js\ntests/run-tests-shard.test.js\n';
  assert.deepEqual(entriesWithoutLoopback(text), ['tests/run-tests-shard.test.js']);
});

test('AC6.2: a suite that only says "client" does not mention cli.js', () => {
  const rel = 'tests/acceptance-scan-server-filter.test.js';
  assert.ok(/client/.test(read(rel)), 'the padded suite holds the word client');
  const text = `# listens via plugin/bin/lib/visual-decide/cli.js\n${rel}\n`;
  assert.deepEqual(entriesWithoutLoopback(text), [rel]);
});

test('AC6.2: a loopback word only in a listener module comment does not count', () => {
  assert.equal(listenerHasLoopback("// binds localhost and 127.0.0.1\n/* net.connect( */\nmodule.exports = 1;\n"), false);
  assert.equal(listenerHasLoopback("// note\nconst host = '127.0.0.1';\n"), true);
  assert.equal(listenerHasLoopback('const x = ;'), false);
});

test('AC6.2: a listed file that does not exist throws', () => {
  const dir = scratchDir('ct-loopback-list-');
  try {
    assert.throws(() => readExcludeList('tests/no-such.test.js\n', { exists: (r) => fs.existsSync(path.join(dir, r)) }));
  } finally {
    removeScratchDir(dir);
  }
});
