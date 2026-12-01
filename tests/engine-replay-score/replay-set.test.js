'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('../helpers/tmp-dir');
const { readReplaySet, mergedFilesOf } = require('../../tools/engine-replay-score/replay-set');

const SHA = 'a'.repeat(40);
function item(root, name, parts) {
  const d = path.join(root, name);
  fs.mkdirSync(d, { recursive: true });
  for (const [f, text] of Object.entries(parts)) fs.writeFileSync(path.join(d, f), text);
}
const good = { 'issue.md': '# Fix the thing\nbody\n', base: `${SHA}\n`, 'merged.diff': '--- a/x.js\n+++ b/x.js\n' };

test('AC1.1: a well-formed item is read with its issue, title, base and merged files', () => {
  const root = scratchDir('replay-set-');
  item(root, '12', good);
  item(root, '9', { ...good, 'issue.md': 'no heading\n' });
  fs.writeFileSync(path.join(root, 'stray.txt'), 'x');
  const { items } = readReplaySet(root);
  assert.deepStrictEqual(items.map((i) => i.name), ['9', '12']);
  assert.deepStrictEqual(items[1], { name: '12', issue: '# Fix the thing\nbody\n', title: 'Fix the thing', base: SHA, mergedFiles: ['x.js'] });
  assert.strictEqual(items[0].title, 'replay item 9');
});

test('AC4.1: each missing or malformed part is a per-item reason, and the other items are still read', () => {
  const root = scratchDir('replay-set-');
  item(root, '1', good);
  item(root, 'abc', good);
  item(root, '2', { base: good.base, 'merged.diff': '' });
  item(root, '3', { 'issue.md': 'x', 'merged.diff': '' });
  item(root, '4', { 'issue.md': 'x', base: SHA });
  item(root, '5', { ...good, base: 'abc123\n' });
  const by = Object.fromEntries(readReplaySet(root).items.map((i) => [i.name, i]));
  assert.strictEqual(by['1'].title, 'Fix the thing');
  assert.strictEqual(by.abc.notRun, 'the folder name is not an issue number');
  assert.strictEqual(by['2'].notRun, 'issue.md is missing');
  assert.strictEqual(by['3'].notRun, 'base is missing');
  assert.strictEqual(by['4'].notRun, 'merged.diff is missing');
  assert.strictEqual(by['5'].notRun, 'base does not hold one full commit id');
});

test('mergedFilesOf names added, deleted and renamed-by-pair files, and decodes a quoted path', () => {
  const diff = [
    '--- /dev/null', '+++ b/added.js', '@@ -0,0 +1 @@', '+x',
    '--- a/gone.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-x',
    '--- a/old.js', '+++ b/new.js',
    '--- a/same.js', '+++ b/same.js',
    '--- "a/sp\\303\\251c.js"', '+++ "b/sp\\303\\251c.js"\t',
  ].join('\n');
  assert.deepStrictEqual(mergedFilesOf(diff), ['added.js', 'gone.js', 'new.js', 'old.js', 'same.js', 'spéc.js']);
});

test('an unreadable replay set throws', () => {
  assert.throws(() => readReplaySet(path.join(scratchDir('replay-set-'), 'nope')), /the replay set cannot be read/);
});
