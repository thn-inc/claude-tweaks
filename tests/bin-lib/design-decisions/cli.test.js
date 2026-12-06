// tests/bin-lib/design-decisions/cli.test.js — plugin/bin/design-decisions.js (#6749): the CLI that
// reads the two policy keys and prints one indented JSON object describing the decisions layer for a changed-file list.
// Fixture-only: every root is a scratchDir, never this repo's live files (IL-80).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { runCliSync, spawnCli } = require('../../helpers/run-cli');
const { readText } = require('../../helpers/read-skill');

const CLI = path.resolve(__dirname, '..', '..', '..', 'plugin', 'bin', 'design-decisions.js');
const DECISIONS = 'docs/design/decisions';

function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

// A project root plus an empty home, so no factory policy leaks in.
function project(files = {}) {
  const root = scratchDir('design-decisions-cli-');
  for (const [rel, content] of Object.entries(files)) write(root, rel, content);
  return { root, home: scratchDir('design-decisions-home-') };
}

function call(argv, { home, cwd } = {}) {
  const home2 = home || scratchDir('design-decisions-home-');
  return runCliSync(CLI, argv, { env: { HOME: home2 }, cwd, deps: { homeDir: () => home2 } });
}

function listFile(root, lines) {
  return write(root, '.scratch/changed.txt', lines.join('\n') + '\n');
}

function json(res) {
  assert.strictEqual(res.code, 0, res.stderr);
  assert.ok(res.stdout.endsWith('}\n'), 'stdout is one JSON object and a newline');
  return JSON.parse(res.stdout);
}

test('AC1.1: with design-decisions-dir unset the output names exactly DESIGN.md and the sidecar', () => {
  const { root, home } = project({ 'DESIGN.md': '# Design\n', '.impeccable/design.json': '{}\n', 'src/a.svelte': '' });
  const list = listFile(root, ['src/a.svelte']);
  const out = json(call(['--root', root, '--changed-files', list], { home }));
  assert.deepStrictEqual(out.parts.map((p) => p.rel), ['DESIGN.md', '.impeccable/design.json']);
  assert.strictEqual(out.root, root);
  assert.deepStrictEqual(out.decisionsDir, { value: null, status: 'unset', scanned: 0, invalid: false });
  assert.deepStrictEqual(out.remedyRoute, { value: null, invalid: false });
  assert.deepStrictEqual(out.uncovered, []);
  assert.deepStrictEqual(out.unreadable, []);
  assert.deepStrictEqual(out.changedOutsideRoot, []);
  assert.strictEqual(out.totals.files, 2);
});

test('AC2.1/AC2.2/AC2.3: design-decisions-dir from policy.yml selects the checkout file and reports loose.md uncovered', () => {
  const { root, home } = project({
    '.claude-tweaks/policy.yml': `design-decisions-dir: ${DECISIONS}\n`,
    'DESIGN.md': '# Design\n',
    [`${DECISIONS}/checkout.md`]: '---\ncovers: ["src/routes/checkout/**"]\n---\n# Checkout\n',
    [`${DECISIONS}/loose.md`]: '---\ntitle: loose\n---\n# Loose\n',
    [`${DECISIONS}/account.md`]: '---\ncovers: ["src/routes/account/**"]\n---\n# Account\n',
  });
  const list = listFile(root, ['src/routes/checkout/+page.svelte']);
  const out = json(call(['--root', root, '--changed-files', list], { home }));
  assert.deepStrictEqual(out.parts.filter((p) => p.role === 'scoped').map((p) => p.rel), [`${DECISIONS}/checkout.md`]);
  assert.deepStrictEqual(out.uncovered, [{ rel: `${DECISIONS}/loose.md`, reason: 'no covers: key' }]);
  assert.deepStrictEqual(out.decisionsDir, { value: DECISIONS, status: 'ok', scanned: 3, invalid: false });
});

test('#6749: design-decision-remedy surfaces as remedyRoute, quotes stripped', () => {
  const { root, home } = project({
    '.claude-tweaks/policy.yml': 'design-decision-remedy: "hand-edit per docs/design/README.md"\n',
  });
  const list = listFile(root, ['a.txt']);
  const out = json(call(['--root', root, '--changed-files', list], { home }));
  assert.deepStrictEqual(out.remedyRoute, { value: 'hand-edit per docs/design/README.md', invalid: false });
});

test('#6749: an invalid design-decisions-dir reports status invalid, not unset', () => {
  const { root, home } = project({
    '.claude-tweaks/policy.yml': 'design-decisions-dir: "docs/design\ndesign-decision-remedy: "oops\n',
    [`${DECISIONS}/checkout.md`]: '---\ncovers: ["**"]\n---\n# C\n',
  });
  const list = listFile(root, ['a.txt']);
  const out = json(call(['--root', root, '--changed-files', list], { home }));
  // The reason keeps every status's `CODE: detail` shape (final review M1).
  assert.deepStrictEqual(out.decisionsDir, {
    value: null, status: 'invalid', scanned: 0, invalid: true,
    reason: 'INVALID: design-decisions-dir value does not parse (unclosed quote or blank quoted value)',
  });
  assert.deepStrictEqual(out.remedyRoute, { value: null, invalid: true });
  assert.deepStrictEqual(out.parts, []);
});

test('a changed path with a space is one entry', () => {
  const { root, home } = project({
    '.claude-tweaks/policy.yml': `design-decisions-dir: ${DECISIONS}\n`,
    [`${DECISIONS}/spaced.md`]: '---\ncovers: ["src/my dir/**"]\n---\n# Spaced\n',
  });
  const list = listFile(root, ['src/my dir/a b.svelte']);
  const out = json(call(['--root', root, '--changed-files', list], { home }));
  const part = out.parts.find((p) => p.role === 'scoped');
  assert.deepStrictEqual(part.matched, ['src/my dir/a b.svelte']);
});

test('relative --root and --changed-files resolve against the injected cwd', () => {
  const { root, home } = project({ 'DESIGN.md': '# Design\n' });
  listFile(root, ['a.txt']);
  const parent = path.dirname(root);
  const out = json(call(['--root', path.basename(root), '--changed-files', `${path.basename(root)}/.scratch/changed.txt`], { home, cwd: parent }));
  assert.strictEqual(out.root, path.join(parent, path.basename(root)));
  assert.deepStrictEqual(out.parts.map((p) => p.rel), ['DESIGN.md']);
  // --root defaults to the injected cwd.
  const dflt = json(call(['--changed-files', '.scratch/changed.txt'], { home, cwd: root }));
  assert.strictEqual(dflt.root, root);
});

test('exit 1: unreadable --changed-files; exit 1: --root not a directory; exit 1: unreadable policy.yml', () => {
  const { root, home } = project({ 'DESIGN.md': '# Design\n' });
  const list = listFile(root, ['a.txt']);
  const noList = call(['--root', root, '--changed-files', path.join(root, 'nope.txt')], { home });
  assert.strictEqual(noList.code, 1);
  assert.match(noList.stderr, /design-decisions:.*nope\.txt/);
  assert.strictEqual(noList.stdout, '');
  const notDir = call(['--root', path.join(root, 'DESIGN.md'), '--changed-files', list], { home });
  assert.strictEqual(notDir.code, 1);
  assert.match(notDir.stderr, /not a directory/);
  const missing = call(['--root', path.join(root, 'absent'), '--changed-files', list], { home });
  assert.strictEqual(missing.code, 1);
  // A policy.yml that exists but cannot be read (a directory in its place) is a payload failure.
  const bad = project({ 'DESIGN.md': '# Design\n' });
  fs.mkdirSync(path.join(bad.root, '.claude-tweaks', 'policy.yml'), { recursive: true });
  const badList = listFile(bad.root, ['a.txt']);
  const unreadable = call(['--root', bad.root, '--changed-files', badList], { home: bad.home });
  assert.strictEqual(unreadable.code, 1);
  assert.match(unreadable.stderr, /cannot read policy\.yml: EISDIR/);
});

test('a throw from the resolver is a defect: it propagates, never exit 1 as a payload failure', () => {
  const { root, home } = project({ 'DESIGN.md': '# Design\n' });
  const list = listFile(root, ['a.txt']);
  assert.throws(
    () => runCliSync(CLI, ['--root', root, '--changed-files', list], {
      env: { HOME: home },
      deps: { homeDir: () => home, resolveLayer: () => { throw new Error('boom'); } },
    }),
    /boom/,
  );
});

test('exit 2: unknown flag, trailing --root, no --changed-files, repeated flag', () => {
  const { root, home } = project();
  const list = listFile(root, ['a.txt']);
  for (const argv of [
    ['--bogus', 'x', '--changed-files', list],
    ['--changed-files', list, '--root'],
    ['--root', root],
    ['--changed-files', list, '--changed-files', list],
    ['--changed-files', '--root', root],
    ['constructor', 'x', '--changed-files', list],
  ]) {
    const res = call(argv, { home });
    assert.strictEqual(res.code, 2, JSON.stringify(argv));
    assert.match(res.stderr, /usage:/);
    assert.strictEqual(res.stdout, '');
  }
});

test('--help prints usage and exits 0', () => {
  for (const flag of ['--help', '-h']) {
    const res = call([flag]);
    assert.strictEqual(res.code, 0);
    assert.match(res.stdout, /^usage: design-decisions\.js --changed-files <path> \[--root <dir>\]\n$/);
    assert.strictEqual(res.stderr, '');
  }
  assert.strictEqual(require(CLI).USAGE.startsWith('usage: design-decisions.js'), true);
});

test('spawnCli smoke: shebang, one indented JSON object on stdout, exit 0', () => {
  assert.ok(readText(CLI).startsWith('#!/usr/bin/env node\n'));
  const { root, home } = project({ 'DESIGN.md': '# Design\n' });
  const list = listFile(root, ['a.txt']);
  const res = spawnCli(CLI, ['--root', root, '--changed-files', list], { env: { ...process.env, HOME: home, USERPROFILE: home } });
  assert.strictEqual(res.code, 0, res.stderr);
  assert.strictEqual(JSON.parse(res.stdout).parts[0].rel, 'DESIGN.md');
});

test('#6749 review: a large layer prints as short lines, so a saved output still pages through Read', () => {
  // 600 headings over the byte budget: the outline alone runs past 30,000 characters.
  const body = Array.from({ length: 600 }, (_, i) => `## Section ${i}\n${'x'.repeat(100)}\n`).join('');
  const { root, home } = project({ 'DESIGN.md': `# Design\n${body}` });
  const list = listFile(root, ['a.txt']);
  const res = call(['--root', root, '--changed-files', list], { home });
  const out = json(res);
  assert.strictEqual(out.parts[0].delivery, 'excerpts');
  assert.ok(res.stdout.length > 30000);
  assert.ok(res.stdout.split('\n').every((l) => l.length <= 2000), 'no stdout line over Read\'s 2,000-character cap');
});

test('#6749 review: the injected homeDir finds a factory policy with HOME unset', () => {
  const { root } = project({ 'DESIGN.md': '# Design\n' });
  const home = scratchDir('design-decisions-home-');
  write(home, '.claude-tweaks/factory-policy.yml', `design-decisions-dir: ${DECISIONS}\n`);
  const list = listFile(root, ['a.txt']);
  const res = runCliSync(CLI, ['--root', root, '--changed-files', list], { env: {}, deps: { homeDir: () => home } });
  assert.strictEqual(json(res).decisionsDir.value, DECISIONS);
});
