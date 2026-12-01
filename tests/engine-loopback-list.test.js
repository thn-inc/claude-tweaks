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
const { scratchDir, removeScratchDir } = require('./helpers/tmp-dir');

const ROOT = path.resolve(__dirname, '..');
const LIST = 'tests/loopback-suites.txt';
// Copied from plugin/bin/lib/engine/admit.js:42 (AFFECTED, not exported): what a test command may hold.
const AFFECTED = /^[A-Za-z0-9._\/:=-]+( [A-Za-z0-9._\/:=-]+)*$/;
const LOOPBACK = /\.listen\(|createServer\(|net\.connect\(|createConnection\(|127\.0\.0\.1|['"]::1['"]|localhost/;

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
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

// The source of `rel` plus the tests/ helpers it requires by a relative path, one level.
function suiteSources(rel) {
  const src = read(rel);
  const sources = [src];
  for (const m of src.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const base = path.resolve(path.dirname(path.join(ROOT, rel)), m[1]);
    if (!base.startsWith(path.join(ROOT, 'tests') + path.sep)) continue;
    const file = [base, `${base}.js`, path.join(base, 'index.js')].find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
    if (file) sources.push(fs.readFileSync(file, 'utf8'));
  }
  return sources;
}

// The entries of `text` that neither listen themselves nor reach a named listener module. [] means all pass.
function entriesWithoutLoopback(text) {
  const entries = readExcludeList(text, { exists });
  const named = new Map(listEntries(text).map((e) => [e.entry, e.modules]));
  const bad = [];
  for (const entry of entries) {
    if (suiteSources(entry).some((s) => LOOPBACK.test(s))) continue;
    const modules = named.get(entry) || [];
    const listener = modules[modules.length - 1];
    const own = suiteSources(entry).join('\n');
    const mentioned = modules.some((m) => own.includes(m) || own.includes(path.basename(m, '.js')));
    if (listener && exists(listener) && LOOPBACK.test(read(listener)) && mentioned) continue;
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

test('AC6.2: a listed file that does not exist throws', () => {
  const dir = scratchDir('ct-loopback-list-');
  try {
    assert.throws(() => readExcludeList('tests/no-such.test.js\n', { exists: (r) => fs.existsSync(path.join(dir, r)) }));
  } finally {
    removeScratchDir(dir);
  }
});
