'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readText } = require('../../helpers/read-skill');
const { scratchDir } = require('../../helpers/tmp-dir');
const { parseProjectCard } = require('../../../plugin/bin/lib/engine/shapes.js');
const { resolveBlastRadiusConfig } = require('../../../plugin/bin/lib/blast-radius-cli.js');
const { removeScratchDir } = require('../../helpers/tmp-dir');
const { STAMP_PATH, scoredFiles, stampHash, writeStamp, checkStamp } = require('../../../tools/engine-replay-score/stamp.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const STAMP_TEST = 'tests/bin-lib/engine/scored-stamp.test.js';
const STAMP_MODULE = 'tools/engine-replay-score/stamp.js';
const HASH_DIFFERS = 'the scored files changed since they were scored: run node tools/engine-replay-score.js <replay set>';

// A temp root holding the process data, the briefs and the convention documents at the same relative paths.
function tempRoot() {
  const dir = scratchDir('scored-stamp-');
  const rels = ['plugin/engine/process.json'];
  for (const d of ['plugin/engine/briefs', 'docs/workers']) {
    for (const f of fs.readdirSync(path.join(ROOT, d))) rels.push(`${d}/${f}`);
  }
  for (const rel of rels) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), readText(path.join(ROOT, rel)));
  }
  return dir;
}

function assertStampHolds(root) {
  const { ok, errors } = checkStamp(root);
  assert.deepEqual(errors, []);
  assert.equal(ok, true);
}

function appendTo(root, rel) {
  fs.appendFileSync(path.join(root, rel), 'an edit\n');
}

test('AC2.1: the committed stamp matches the process data, the briefs and the convention documents', () => {
  assertStampHolds(ROOT);
});

test('AC2.1: a written stamp holds on an untouched copy', () => {
  const tmp = tempRoot();
  writeStamp(tmp, { items: 3, date: '2026-12-01' });
  assertStampHolds(tmp);
  const stamp = JSON.parse(fs.readFileSync(path.join(tmp, STAMP_PATH), 'utf8'));
  assert.deepEqual(Object.keys(stamp), ['note', 'hash', 'scored', 'items', 'date']);
  assert.equal(stamp.items, 3);
});

test('AC2.1 go-red: editing a copy of the process data, a brief or a convention document turns the check red', () => {
  for (const rel of ['plugin/engine/process.json', 'plugin/engine/briefs/review.md', 'docs/workers/hooks.md']) {
    const tmp = tempRoot();
    writeStamp(tmp, { items: 3, date: '2026-12-01' });
    appendTo(tmp, rel);
    assert.throws(() => assertStampHolds(tmp));
    assert.deepEqual(checkStamp(tmp).errors, [HASH_DIFFERS]);
  }
});

test('AC2.1 go-red: a new brief the stamp does not list turns the check red', () => {
  const tmp = tempRoot();
  writeStamp(tmp, { items: 3, date: '2026-12-01' });
  fs.writeFileSync(path.join(tmp, 'plugin/engine/briefs/plan.md'), 'a new brief\n');
  assert.throws(() => assertStampHolds(tmp));
  assert.ok(checkStamp(tmp).errors.includes('plugin/engine/briefs/plan.md is not in the stamp: score it'));
});

test('AC2.1: rewriting the stamp after the edit makes it hold again', () => {
  const tmp = tempRoot();
  writeStamp(tmp, { items: 3, date: '2026-12-01' });
  appendTo(tmp, 'plugin/engine/briefs/review.md');
  writeStamp(tmp, { items: 3, date: '2026-12-02' });
  assertStampHolds(tmp);
});

test('AC5.1: CRLF contents hash like LF', () => {
  const lf = tempRoot();
  const crlf = tempRoot();
  const names = scoredFiles(lf);
  for (const rel of names) {
    const text = fs.readFileSync(path.join(lf, rel), 'utf8');
    fs.writeFileSync(path.join(crlf, rel), text.replace(/\n/g, '\r\n'));
  }
  assert.equal(stampHash(lf, names), stampHash(crlf, names));
  writeStamp(lf, { items: 3, date: '2026-12-01' });
  fs.copyFileSync(path.join(lf, STAMP_PATH), path.join(crlf, STAMP_PATH));
  assertStampHolds(crlf);
});

test('AC5.1: the hash is fixed for fixed input', () => {
  const a = tempRoot();
  const b = tempRoot();
  const names = scoredFiles(a);
  assert.equal(stampHash(a, names), stampHash(b, names));
  assert.ok(names.every((n) => !n.includes('\\')));
});

test('AC3.1: the stamp and the stamp test name no absolute path', () => {
  const ABSOLUTE = /(^|[\s"'`(])(\/Users\/|\/home\/|[A-Za-z]:\\)/m;
  assert.ok(ABSOLUTE.test('"' + '/' + 'Users/someone/replay"'));
  assert.ok(!ABSOLUTE.test(readText(path.join(ROOT, STAMP_TEST))));
  const stampFile = path.join(ROOT, STAMP_PATH);
  if (fs.existsSync(stampFile)) assert.ok(!ABSOLUTE.test(readText(stampFile)));
});

// The merge-sensitive-paths value, read through the resolver the way project-card.test.js reads it.
function readSensitive() {
  const policy = path.join(ROOT, '.claude-tweaks', 'policy.yml');
  const tmpHome = scratchDir('scored-stamp-home-');
  try {
    return resolveBlastRadiusConfig({
      git: () => ROOT + '\n',
      readFile: (p) => (p.endsWith(path.join('.claude-tweaks', 'policy.yml')) ? readText(policy) : null),
      runDir: null,
      env: { HOME: tmpHome },
      homeDir: tmpHome,
    }).mergeSensitivePaths;
  } finally {
    removeScratchDir(tmpHome);
  }
}

test('the card guards the stamp test and merge-sensitive-paths lists it', () => {
  const card = parseProjectCard(readText(path.join(ROOT, '.claude-tweaks', 'project-card.yml')));
  assert.ok(card.guarded.includes(STAMP_TEST));
  assert.ok(readSensitive().includes(STAMP_TEST));
  assert.ok(card.guarded.includes(STAMP_MODULE));
  assert.ok(readSensitive().includes(STAMP_MODULE));
});

test('AC2.1 go-red: a hidden file or an editor backup beside the scored files is not stamped and does not turn the check red', () => {
  const tmp = tempRoot();
  writeStamp(tmp, { items: 3, date: '2026-12-01' });
  fs.writeFileSync(path.join(tmp, 'docs/workers/.DS_Store'), 'finder');
  fs.writeFileSync(path.join(tmp, 'plugin/engine/briefs/implement.md~'), 'backup');
  fs.mkdirSync(path.join(tmp, 'docs/workers/.hidden'));
  fs.writeFileSync(path.join(tmp, 'docs/workers/.hidden/x.md'), 'hidden dir');
  assertStampHolds(tmp);
  const names = scoredFiles(tmp);
  assert.ok(!names.some((n) => n.includes('.DS_Store') || n.endsWith('~') || n.includes('.hidden')));
});

const UNPARSED = `${STAMP_PATH} does not parse or lacks hash/scored: run node tools/engine-replay-score.js <replay set>`;

test('AC2.1: a stamp whose scored list holds a non-string entry reports the parse error and does not throw', () => {
  const tmp = tempRoot();
  const stamp = writeStamp(tmp, { items: 3, date: '2026-12-01' });
  fs.writeFileSync(path.join(tmp, STAMP_PATH), JSON.stringify({ ...stamp, scored: [...stamp.scored, 7] }));
  assert.deepEqual(checkStamp(tmp).errors, [UNPARSED]);
});

test('AC2.1: a stamp that lists a directory reports it as not existing and does not throw', () => {
  const tmp = tempRoot();
  const stamp = writeStamp(tmp, { items: 3, date: '2026-12-01' });
  fs.writeFileSync(path.join(tmp, STAMP_PATH), JSON.stringify({ ...stamp, scored: [...stamp.scored, 'docs/workers'] }));
  assert.ok(checkStamp(tmp).errors.includes('docs/workers is in the stamp but does not exist'));
});

test('a linked file among the scored files is never left out of the stamp: listing the set throws', { skip: process.platform === 'win32' && 'a link needs a privilege on Windows' }, () => {
  const tmp = tempRoot();
  fs.symlinkSync(path.join(tmp, 'docs/workers/hooks.md'), path.join(tmp, 'docs/workers/linked.md'));
  assert.throws(() => scoredFiles(tmp), /docs\/workers\/linked\.md is neither a file nor a folder/);
  assert.throws(() => writeStamp(tmp, { items: 3, date: '2026-12-01' }));
  assert.ok(!fs.existsSync(path.join(tmp, STAMP_PATH)));
});

test('a scored folder that cannot be read throws instead of listing nothing', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'mode bits are not honored here' }, () => {
  const tmp = tempRoot();
  const dir = path.join(tmp, 'docs/workers');
  fs.chmodSync(dir, 0o000);
  try {
    assert.throws(() => scoredFiles(tmp), (err) => err.code === 'EACCES');
  } finally {
    fs.chmodSync(dir, 0o755);
  }
});

test('writeStamp given the checked state stamps that state, not a later read', () => {
  const tmp = tempRoot();
  const names = scoredFiles(tmp);
  const state = { names, hash: stampHash(tmp, names) };
  appendTo(tmp, 'docs/workers/hooks.md');
  const stamp = writeStamp(tmp, { items: 3, date: '2026-12-01', state });
  assert.equal(stamp.hash, state.hash);
  assert.deepEqual(checkStamp(tmp).errors, [HASH_DIFFERS]);
});
