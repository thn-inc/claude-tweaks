'use strict';
// tests/macos-only-tests-conformance.test.js — #6643: a macOS-only test lives in a
// `*.macos.test.js` file, which `node tools/run-tests.js --macos` runs and every other run leaves
// out. This scan refuses one written anywhere else: an ordinary `*.test.js` file under tests/ or
// tools/upstream-drift/tests/ (the runner's roots) that skips itself when the platform is not
// darwin, in any of the five forms in tests/helpers/macos-only-forms.js. A test that branches on
// the platform and still asserts on every platform is not flagged.
//
// The scan reads string literals as code, so no ordinary test file may hold a form inside a
// string — this file included; the fixtures are `.txt` files under tests/fixtures/macos-only-forms/.
// tests/helpers and tests/fixtures are not walked. Only files that mention `darwin` are scanned in depth.
// Recall limits are listed in the helper's header.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('./helpers/strip-comments');
const { FORMS, macosName, scanSource } = require('./helpers/macos-only-forms');
const { MACOS_SUFFIX } = require('../tools/run-tests.js');

const REPO = path.join(__dirname, '..');
const ROOTS = [path.join(REPO, 'tests'), path.join(REPO, 'tools', 'upstream-drift', 'tests')];
const SKIPPED_DIRS = new Set(['node_modules', 'helpers', 'fixtures']);
const FIXTURES = path.join(__dirname, 'fixtures', 'macos-only-forms');
const FILE_FLOOR = 1000;

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIPPED_DIRS.has(e.name)) walk(full, acc);
    } else if (e.name.endsWith('.test.js') && !e.name.endsWith(MACOS_SUFFIX)) acc.push(full);
  }
  return acc;
}

function fixture(name) {
  return readText(path.join(FIXTURES, name));
}

// Throws when the source holds a macOS-only form; the real-tree scan and the go-red control share it.
function assertNoMacosOnly(source, file = 'tests/x.test.js') {
  const hits = scanSource(source);
  assert.deepStrictEqual(
    hits,
    [],
    hits.map((h) => `${file}:${h.line}: macOS-only test (${h.form}) — move it to ${macosName(file)}`).join('\n'),
  );
}

const CASES = [
  ['inline skip option', 'inline-skip.txt', 4],
  ['skip through a constant', 'constant-skip.txt', 4],
  ['t.skip under the condition', 't-skip.txt', 6],
  ['early return under the condition', 'early-return.txt', 5],
  ['describe-level skip', 'describe-skip.txt', 4],
];

for (const [form, file, line] of CASES) {
  test(`AC7.1: ${form}`, () => {
    assert.deepStrictEqual(scanSource(fixture(file)), [{ form, line }]);
  });
}

test('AC7.1: a skip option that is not the first key of the options object is still a form', () => {
  assert.deepStrictEqual(scanSource(fixture('inline-skip-later-key.txt')), [{ form: 'inline skip option', line: 4 }]);
  assert.deepStrictEqual(scanSource(fixture('describe-skip-later-key.txt')), [{ form: 'describe-level skip', line: 4 }]);
});

test('AC7.1: a skip after a nested object, a ternary skip and a suite-level skip are still forms', () => {
  assert.deepStrictEqual(scanSource(fixture('inline-skip-nested-object.txt')), [{ form: 'inline skip option', line: 4 }]);
  assert.deepStrictEqual(scanSource(fixture('inline-skip-ternary.txt')), [{ form: 'inline skip option', line: 4 }]);
  assert.deepStrictEqual(scanSource(fixture('inline-skip-ternary-empty.txt')), [{ form: 'inline skip option', line: 4 }]);
  assert.deepStrictEqual(scanSource(fixture('skip-on-mac-only.txt')), [], 'a not-darwin condition whose true arm is falsy skips on macOS, not elsewhere');
  assert.deepStrictEqual(scanSource(fixture('constant-skip-nested-object.txt')), [{ form: 'skip through a constant', line: 4 }]);
  assert.deepStrictEqual(scanSource(fixture('suite-skip.txt')), [{ form: 'describe-level skip', line: 4 }]);
});

test('AC7.1: a test that only branches on the platform (an assertion on every platform with a darwin-conditional extra) reports nothing', () => {
  assert.deepStrictEqual(scanSource(fixture('branch-only.txt')), []);
});

test('AC7.1: every form has a fixture of its own, and each fixture holds no other form', () => {
  assert.deepStrictEqual(CASES.map((c) => c[0]), FORMS.map((f) => f.name));
  for (const [form, file] of CASES) {
    for (const f of FORMS) {
      assert.strictEqual(f.test(stripComments(fixture(file))).length > 0, f.name === form, `${file} against "${f.name}"`);
    }
  }
});

test('AC7.1: the same fixtures read the same with CRLF line endings', () => {
  for (const [form, file, line] of CASES) {
    assert.deepStrictEqual(scanSource(fixture(file).replace(/\n/g, '\r\n')), [{ form, line }]);
  }
});

test('AC7.1: a form inside a comment is not a form', () => {
  const commented = fixture('inline-skip.txt').split('\n').map((l) => (l.startsWith('test(') || l.startsWith('  assert') || l === '});' ? `// ${l}` : l)).join('\n');
  assert.deepStrictEqual(scanSource(commented), []);
  assert.deepStrictEqual(scanSource(`/*\n${fixture('describe-skip.txt')}\n*/`), []);
});

test('AC7.1: the failure names the file, the line, the form and the file to move it to', () => {
  assert.throws(
    () => assertNoMacosOnly(fixture('inline-skip.txt'), 'tests/bin-lib/engine/worker.test.js'),
    /tests\/bin-lib\/engine\/worker\.test\.js:4: macOS-only test \(inline skip option\) — move it to tests\/bin-lib\/engine\/worker\.macos\.test\.js/,
  );
});

test('AC7.1: the scan goes red on every form fixture (go-red control)', () => {
  for (const [, file] of CASES) assert.throws(() => assertNoMacosOnly(fixture(file)), /macOS-only test/, file);
  assert.doesNotThrow(() => assertNoMacosOnly(fixture('branch-only.txt')));
});

test('AC7.1: no ordinary *.test.js under tests/ or tools/upstream-drift/tests/ holds a macOS-only test', () => {
  const files = ROOTS.flatMap((r) => (fs.existsSync(r) ? walk(r) : []));
  assert.ok(files.length > FILE_FLOOR, `the scan visited ${files.length} files; at most ${FILE_FLOOR} means the walk stopped reaching the tests`);
  const offences = [];
  for (const file of files) {
    const rel = path.relative(REPO, file).split(path.sep).join('/');
    const raw = readText(file);
    // Every form names darwin in the file itself; the compile oracle is the slow part, so only those files get it.
    if (!raw.includes('darwin')) continue;
    const verdict = stripperVerdict(raw, stripComments(raw));
    if (verdict !== 'ok') {
      offences.push(`${rel}: ${STRIPPER_VERDICT_MESSAGES[verdict]}`);
      continue;
    }
    for (const h of scanSource(raw)) offences.push(`${rel}:${h.line}: macOS-only test (${h.form}) — move it to ${macosName(rel)}`);
  }
  assert.deepStrictEqual(offences, [], `\n${offences.join('\n')}`);
});
