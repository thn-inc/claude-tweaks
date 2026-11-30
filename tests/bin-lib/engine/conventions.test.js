'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readText } = require('../../helpers/read-skill');
const { scratchDir } = require('../../helpers/tmp-dir');
const { chmodDenialSkip } = require('../../helpers/root');
const { parseProjectCard } = require('../../../plugin/bin/lib/engine/shapes.js');
const { checkConventions, sourceHash, SOURCE_LINE } = require('../../../plugin/bin/lib/engine/conventions.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const COPIED = [
  'docs/workers/skill-text.md',
  'docs/workers/hooks.md',
  'docs/skill-authoring.md',
  'docs/hooks.md',
  '.claude-tweaks/project-card.yml',
];

let card;

before(() => {
  card = parseProjectCard(readText(path.join(ROOT, '.claude-tweaks', 'project-card.yml')));
});

// A temp root holding the repo's short and long documents and the card at the same relative paths, written as LF
// text whatever the checkout's line endings, so a test that wants CRLF builds it from LF.
function tempRoot() {
  const dir = scratchDir('conventions-');
  for (const rel of COPIED) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), readText(path.join(ROOT, rel)));
  }
  return dir;
}

function assertConventionsPass(root, c) {
  const res = checkConventions({ root, card: c });
  assert.deepEqual(res.errors, []);
  assert.equal(res.ok, true);
  assert.equal(res.limit, 16000);
  assert.ok(res.total <= 16000, `total ${res.total} over 16000`);
  assert.ok(res.documents.length > 0);
  for (const d of res.documents) assert.equal(d.stale, false, `${d.read} is stale`);
}

test('AC3.1: each short convention document is within the convention limit and its hash test passes', () => {
  assertConventionsPass(ROOT, card);
});

test("the card's conventions name existing short documents written from the long ones", () => {
  const res = checkConventions({ root: ROOT, card });
  const sources = Object.fromEntries(res.documents.map((d) => [d.read, d.source]));
  assert.deepEqual(sources, {
    'docs/workers/skill-text.md': 'docs/skill-authoring.md',
    'docs/workers/hooks.md': 'docs/hooks.md',
  });
  for (const d of res.documents) assert.ok(fs.existsSync(path.join(ROOT, d.read)), d.read);
});

test('AC3.2: editing the long document makes the test fail', () => {
  const tmp = tempRoot();
  fs.appendFileSync(path.join(tmp, 'docs/hooks.md'), 'one more line\n');
  assert.throws(() => assertConventionsPass(tmp, card));
  const res = checkConventions({ root: tmp, card });
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0], /docs\/workers\/hooks\.md/);
  assert.ok(res.errors[0].includes('read docs/hooks.md again'), res.errors[0]);
  assert.ok(res.errors[0].includes(sourceHash(fs.readFileSync(path.join(tmp, 'docs/hooks.md'), 'utf8'))));
  assert.equal(res.documents.find((d) => d.read === 'docs/workers/hooks.md').stale, true);
});

test('CRLF long document hashes like LF', () => {
  const lf = readText(path.join(ROOT, 'docs/hooks.md'));
  assert.ok(!lf.includes('\r'), 'the LF fixture must carry no CR of its own');
  assert.equal(sourceHash(lf.replace(/\n/g, '\r\n')), sourceHash(lf));
  const tmp = tempRoot();
  for (const rel of ['docs/hooks.md', 'docs/skill-authoring.md', 'docs/workers/hooks.md', 'docs/workers/skill-text.md']) {
    const file = path.join(tmp, rel);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  }
  assertConventionsPass(tmp, card);
});

test('a leading byte-order mark is dropped before hashing', () => {
  assert.equal(sourceHash('\uFEFFSource\r\nx\n'), sourceHash('Source\nx\n'));
  assert.notEqual(sourceHash('x\uFEFF'), sourceHash('x'));
});

test('a short document with no Source line fails', () => {
  const tmp = tempRoot();
  const file = path.join(tmp, 'docs/workers/skill-text.md');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text.split(/\r?\n/)[0], SOURCE_LINE);
  fs.writeFileSync(file, text.slice(text.indexOf('\n') + 1));
  const res = checkConventions({ root: tmp, card });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('docs/workers/skill-text.md')), res.errors.join('\n'));
});

test('a short document the card names but that does not exist fails', () => {
  const tmp = tempRoot();
  fs.rmSync(path.join(tmp, 'docs/workers/hooks.md'));
  const res = checkConventions({ root: tmp, card });
  assert.equal(res.ok, false);
  assert.deepEqual(res.errors, ["docs/workers/hooks.md is named by the project card's conventions but does not exist"]);
  assert.deepEqual(res.documents.map((d) => d.read), ['docs/workers/skill-text.md']);
});

test('a short document whose Source names a long document that does not exist fails', () => {
  const tmp = tempRoot();
  const file = path.join(tmp, 'docs/workers/hooks.md');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, `Source: docs/no-such-long-document.md sha256 ${'0'.repeat(64)}\n${text.slice(text.indexOf('\n') + 1)}`);
  const res = checkConventions({ root: tmp, card });
  assert.equal(res.ok, false);
  assert.deepEqual(res.errors, ['docs/workers/hooks.md names docs/no-such-long-document.md as its source, which does not exist']);
});

test('a short document that cannot be read is an error naming the file and the code, not a throw', chmodDenialSkip('root bypasses mode bits'), () => {
  const tmp = tempRoot();
  const file = path.join(tmp, 'docs/workers/hooks.md');
  fs.chmodSync(file, 0o000);
  try {
    const res = checkConventions({ root: tmp, card });
    assert.equal(res.ok, false);
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0], /^docs\/workers\/hooks\.md .*could not be read \(EACCES\)/);
    // The other short document is still checked.
    assert.deepEqual(res.documents.map((d) => d.read), ['docs/workers/skill-text.md']);
  } finally {
    fs.chmodSync(file, 0o644);
  }
});

test('over the limit names the documents', () => {
  const res = checkConventions({ root: ROOT, card, limit: 100 });
  assert.equal(res.ok, false);
  assert.equal(res.errors.length, 1);
  for (const want of ['docs/workers/skill-text.md', 'docs/workers/hooks.md', '100']) {
    assert.ok(res.errors[0].includes(want), `${want} missing from: ${res.errors[0]}`);
  }
});
