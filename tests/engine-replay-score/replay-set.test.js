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
const good = { 'issue.md': '# Fix the thing\nbody\n', base: `${SHA}\n`, 'merged.diff': 'diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n' };

test('AC1.1: a well-formed item is read with its issue, title, base and merged files', () => {
  const root = scratchDir('replay-set-');
  item(root, '12', good);
  item(root, '9', { ...good, 'issue.md': 'no heading\n' });
  fs.writeFileSync(path.join(root, 'stray.txt'), 'x');
  const { items } = readReplaySet(root);
  assert.deepStrictEqual(items.map((i) => i.name), ['9', '12']);
  assert.deepStrictEqual(items[1], { name: '12', size: 'small', issue: '# Fix the thing\nbody\n', title: 'Fix the thing', base: SHA, mergedFiles: ['x.js'], diff: good['merged.diff'] });
  assert.strictEqual(items[0].title, 'replay item 9');
});

test('a dot-folder in the replay set is not an item', () => {
  const root = scratchDir('replay-set-');
  item(root, '7', good);
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const { items } = readReplaySet(root);
  assert.deepStrictEqual(items.map((i) => i.name), ['7']);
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

test('AC4.1: a part that is there but cannot be read is reported with its error code, not as missing', () => {
  const root = scratchDir('replay-set-');
  item(root, '6', { base: good.base, 'merged.diff': good['merged.diff'] });
  fs.mkdirSync(path.join(root, '6', 'issue.md'));
  const by = Object.fromEntries(readReplaySet(root).items.map((i) => [i.name, i]));
  assert.strictEqual(by['6'].notRun, 'issue.md cannot be read (EISDIR)');
});

test('mergedFilesOf names added, deleted and renamed-by-pair files, and decodes a quoted path', () => {
  const diff = [
    'diff --git a/added.js b/added.js', '--- /dev/null', '+++ b/added.js', '@@ -0,0 +1 @@', '+x',
    'diff --git a/gone.js b/gone.js', '--- a/gone.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-x',
    'diff --git a/old.js b/new.js', '--- a/old.js', '+++ b/new.js',
    'diff --git a/same.js b/same.js', '--- a/same.js', '+++ b/same.js',
    'diff --git "a/spéc.js" "b/spéc.js"', '--- "a/sp\\303\\251c.js"', '+++ "b/sp\\303\\251c.js"\t',
  ].join('\n');
  assert.deepStrictEqual(mergedFilesOf(diff), ['added.js', 'gone.js', 'new.js', 'old.js', 'same.js', 'spéc.js']);
});

test('mergedFilesOf ignores a removed line that looks like a header', () => {
  const diff = [
    'diff --git a/real.js b/real.js', '--- a/real.js', '+++ b/real.js',
    '@@ -1,2 +1 @@', '--- a/ghost.js', ' keep',
  ].join('\n');
  assert.deepStrictEqual(mergedFilesOf(diff), ['real.js']);
});

test('mergedFilesOf lists a pure rename, a pure copy, a binary change and a mode-only change', () => {
  assert.deepStrictEqual(mergedFilesOf([
    'diff --git a/old.js b/new.js', 'similarity index 100%', 'rename from old.js', 'rename to new.js',
  ].join('\n')), ['new.js', 'old.js']);
  assert.deepStrictEqual(mergedFilesOf([
    'diff --git a/src.js b/dup.js', 'similarity index 100%', 'copy from src.js', 'copy to dup.js',
  ].join('\n')), ['dup.js', 'src.js']);
  assert.deepStrictEqual(mergedFilesOf([
    'diff --git a/img.png b/img.png', 'index 111..222 100644', 'Binary files a/img.png and b/img.png differ',
  ].join('\n')), ['img.png']);
  assert.deepStrictEqual(mergedFilesOf([
    'diff --git a/run.sh b/run.sh', 'old mode 100644', 'new mode 100755',
  ].join('\n')), ['run.sh']);
});

test('mergedFilesOf lists a rename with spaces and quoted paths from the rename lines', () => {
  assert.deepStrictEqual(mergedFilesOf([
    'diff --git "a/sp\\303\\251c.js" "b/n\\303\\251w.js"', 'rename from "sp\\303\\251c.js"', 'rename to "n\\303\\251w.js"',
    'diff --git a/a b.js b/a b.js', 'old mode 100644', 'new mode 100755',
  ].join('\n')), ['a b.js', 'néw.js', 'spéc.js']);
});

test('mergedFilesOf decodes the quote, backslash and tab escapes of a quoted path', () => {
  assert.deepStrictEqual(mergedFilesOf([
    'diff --git "a/q\\"x\\\\y\\tz.js" "b/q\\"x\\\\y\\tz.js"', 'old mode 100644', 'new mode 100755',
  ].join('\n')), ['q"x\\y\tz.js']);
});

test('an empty issue.md and a merged.diff naming no file are per-item reasons', () => {
  const root = scratchDir('replay-set-');
  item(root, '1', { ...good, 'issue.md': ' \n\n' });
  item(root, '2', { ...good, 'merged.diff': 'not a diff\n' });
  const by = Object.fromEntries(readReplaySet(root).items.map((i) => [i.name, i]));
  assert.strictEqual(by['1'].notRun, 'issue.md is empty');
  assert.strictEqual(by['2'].notRun, 'merged.diff names no file');
});

test('a symlinked item folder is read; a dangling link or a link to a file is ignored', () => {
  const root = scratchDir('replay-set-');
  const real = scratchDir('replay-set-real-');
  item(real, '7', good);
  fs.symlinkSync(path.join(real, '7'), path.join(root, '7'), 'dir');
  fs.symlinkSync(path.join(real, 'gone'), path.join(root, '8'));
  fs.writeFileSync(path.join(real, 'f'), 'x');
  fs.symlinkSync(path.join(real, 'f'), path.join(root, '9'));
  const { items } = readReplaySet(root);
  assert.deepStrictEqual(items.map((i) => i.name), ['7']);
  assert.strictEqual(items[0].title, 'Fix the thing');
});

test('an unreadable replay set throws', () => {
  assert.throws(() => readReplaySet(path.join(scratchDir('replay-set-'), 'nope')), /the replay set cannot be read/);
});

test('size: an absent size file is small; small and medium are read, trimmed', () => {
  const root = scratchDir('replay-set-');
  item(root, '1', good);
  item(root, '2', { ...good, size: 'small\n' });
  item(root, '3', { ...good, size: 'medium\r\n' });
  const by = Object.fromEntries(readReplaySet(root).items.map((i) => [i.name, i]));
  assert.deepStrictEqual([by['1'].size, by['2'].size, by['3'].size], ['small', 'small', 'medium']);
});

test('size: any other word is not run', () => {
  const root = scratchDir('replay-set-');
  item(root, '1', { ...good, size: 'large' });
  const [it] = readReplaySet(root).items;
  assert.deepStrictEqual(it, { name: '1', notRun: 'size holds neither small nor medium' });
});

test('size: a size file that cannot be read is not run with its code', () => {
  const root = scratchDir('replay-set-');
  item(root, '1', good);
  fs.mkdirSync(path.join(root, '1', 'size'));
  const [it] = readReplaySet(root).items;
  assert.deepStrictEqual(it, { name: '1', notRun: 'size cannot be read (EISDIR)' });
});

test('size: a not-run item whose size was read still carries it', () => {
  const root = scratchDir('replay-set-');
  item(root, '1', { ...good, size: 'medium', base: 'abc\n' });
  const [it] = readReplaySet(root).items;
  assert.strictEqual(it.size, 'medium');
  assert.strictEqual(it.notRun, 'base does not hold one full commit id');
});

test('a usable item carries the merged diff text', () => {
  const root = scratchDir('replay-set-');
  item(root, '1', good);
  assert.strictEqual(readReplaySet(root).items[0].diff, good['merged.diff']);
});
