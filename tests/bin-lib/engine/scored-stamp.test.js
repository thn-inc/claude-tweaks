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
const { chmodDenialSkip } = require('../../helpers/root');
const { readBar, readStamps } = require('../../../plugin/bin/lib/engine/stamps.js');
const {
  STAMP_PATH, ROUTE_ROWS, stampHash, routeState, checkStamp, readStampFile, writeStampFile, recordRun,
} = require('../../../tools/engine-replay-score/stamp.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const STAMP_TEST = 'tests/bin-lib/engine/scored-stamp.test.js';
const STAMP_MODULE = 'tools/engine-replay-score/stamp.js';
const BAR = readBar(readText(path.join(ROOT, 'plugin/engine/bar.json'))).bar;
const NOTE = 'Scored on the replay set, not judged acceptable: a ritual gate, not a regression check. Rewrite it only by running node tools/engine-replay-score.js <replay set>.';
const START = (route) => `  A score is the maintainer's to start:  node tools/engine-replay-score.js <the replay set> --route ${route}`;
const COMMIT = '  The tool writes plugin/engine/scored.json. Commit it to this pull request. No worker can make this test pass.';

// A temp root holding the process data, the bar, the briefs and the convention documents at the same relative paths.
function tempRoot() {
  const dir = scratchDir('scored-stamp-');
  const rels = ['plugin/engine/process.json', 'plugin/engine/bar.json'];
  for (const d of ['plugin/engine/briefs', 'docs/workers']) {
    for (const f of fs.readdirSync(path.join(ROOT, d))) rels.push(`${d}/${f}`);
  }
  for (const rel of rels) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), readText(path.join(ROOT, rel)));
  }
  return dir;
}

const smallRun = (over = {}) => ({ date: '2026-12-01', items: 'small', of: 3, passes: 3, points: 0.4, ...over });

// Writes a v 2 stamp holding one small run on the root as it is now.
function stampSmall(root, { run = smallRun(), state = routeState(root, 'small') } = {}) {
  const stamps = recordRun(null, { route: 'small', run, state, bar: BAR });
  writeStampFile(root, stamps);
  return stamps;
}

// Writes today's v 1 shape over the small route's files, hashed whole as the committed stamp is.
function legacyStamp(root, over = {}) {
  const names = routeState(root, 'small').scored;
  const stamp = { note: NOTE, hash: stampHash(root, names), scored: names, items: 17, date: '2026-12-12', ...over };
  fs.writeFileSync(path.join(root, STAMP_PATH), `${JSON.stringify(stamp, null, 2)}\n`);
  return stamp;
}

function assertStampHolds(root) {
  const { ok, errors } = checkStamp(root);
  assert.deepEqual(errors, []);
  assert.equal(ok, true);
}

// The process data stays JSON: an edit to it adds a shared top-level key.
function appendTo(root, rel) {
  const file = path.join(root, rel);
  if (rel.endsWith('.json')) fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), anEdit: true }, null, 2));
  else fs.appendFileSync(file, 'an edit\n');
}

const smallMessage = (first, third = '  This route has no bar: one run on its small items, under 1 point.') => [
  `scored-stamp · ${first}`, START('small'), third, COMMIT,
];

test('AC10.1: the committed stamp passes checkStamp', () => {
  assertStampHolds(ROOT);
});

// checkStamp skips a route with no entry, so a committed stamp that lost its small entry would pass unchecked.
test('AC10.1: the committed stamp holds a small-route entry', () => {
  const read = readStamps(readText(path.join(ROOT, STAMP_PATH)));
  assert.equal(read.ok, true);
  assert.equal(typeof read.routes.small, 'object');
  assert.notEqual(read.routes.small, null);
  assert.equal(typeof read.routes.small.hash, 'string');
});

test('AC5.1: the small route\'s stamp still holds: its files did not change', () => {
  const read = readStampFile(ROOT);
  assert.equal(read.ok, true, read.error);
  assert.ok(read.stamps, 'the stamp file reads to stamps');
  assert.equal(routeState(ROOT, 'small').hash, read.stamps.routes.small.hash);
});

test('AC2.1: a written stamp holds on an untouched copy', () => {
  const tmp = tempRoot();
  stampSmall(tmp);
  assertStampHolds(tmp);
  const stamp = JSON.parse(fs.readFileSync(path.join(tmp, STAMP_PATH), 'utf8'));
  assert.deepEqual(Object.keys(stamp), ['note', 'v', 'routes', 'history']);
  assert.equal(stamp.v, 2);
  assert.equal(stamp.note, NOTE);
  assert.deepEqual(stamp.routes.small.runs, [smallRun()]);
  assert.ok(fs.readFileSync(path.join(tmp, STAMP_PATH), 'utf8').endsWith('}\n'));
});

test('AC2.1 go-red: editing a copy of the process data, a brief or a convention document turns the check red', () => {
  for (const rel of ['plugin/engine/process.json', 'plugin/engine/briefs/review.md', 'docs/workers/hooks.md']) {
    const tmp = tempRoot();
    stampSmall(tmp);
    appendTo(tmp, rel);
    assert.throws(() => assertStampHolds(tmp));
    assert.deepEqual(checkStamp(tmp).errors, smallMessage(`${rel} changed after the last score of the small route`));
  }
});

test('AC17.1: a v1 stamp whose files changed fails with the legacy first line', () => {
  const tmp = tempRoot();
  legacyStamp(tmp);
  assertStampHolds(tmp);
  appendTo(tmp, 'docs/workers/hooks.md');
  assert.deepEqual(checkStamp(tmp).errors, [
    'scored-stamp · the scored files of the small route changed after its last score',
    "  A score is the maintainer's to start:  node tools/engine-replay-score.js <the replay set> --route small",
    '  This route has no bar: one run on its small items.',
    '  The tool writes plugin/engine/scored.json. Commit it to this pull request. No worker can make this test pass.',
  ]);
});

// The brief's example gives 0.9 points as "under 1 point"; the spec's rule rounds 0.9 to 1 ("under 1 point" below 0.5).
test('AC17.2: the small route\'s message names This route has no bar', () => {
  const cases = [
    [0.4, '  This route has no bar: one run on its small items, under 1 point.'],
    [0.9, '  This route has no bar: one run on its small items, about 1 point.'],
    [6.3, '  This route has no bar: one run on its small items, about 6 points.'],
  ];
  for (const [points, third] of cases) {
    const tmp = tempRoot();
    stampSmall(tmp, { run: smallRun({ points }) });
    appendTo(tmp, 'docs/workers/hooks.md');
    assert.equal(checkStamp(tmp).errors[2], third);
  }
});

test('the third line leaves out the points when the latest run on the route\'s own items kept none', () => {
  const tmp = tempRoot();
  const stamps = recordRun(null, { route: 'small', run: smallRun({ points: 6.3 }), state: routeState(tmp, 'small'), bar: BAR });
  writeStampFile(tmp, recordRun(stamps, { route: 'small', run: smallRun({ points: null }), state: routeState(tmp, 'small'), bar: BAR }));
  appendTo(tmp, 'docs/workers/hooks.md');
  assert.equal(checkStamp(tmp).errors[2], '  This route has no bar: one run on its small items.');
});

test('a file no row names is scored by no route', () => {
  const tmp = tempRoot();
  stampSmall(tmp);
  fs.writeFileSync(path.join(tmp, 'plugin/engine/briefs/other.md'), 'a new brief\n');
  assert.throws(() => assertStampHolds(tmp));
  assert.ok(checkStamp(tmp).errors.includes("plugin/engine/briefs/other.md is scored by no route: add it to a route's row in tools/engine-replay-score/stamp.js"));
});

test('AC2.1: rewriting the stamp after the edit makes it hold again', () => {
  const tmp = tempRoot();
  const stamps = stampSmall(tmp);
  appendTo(tmp, 'plugin/engine/briefs/review.md');
  writeStampFile(tmp, recordRun(stamps, { route: 'small', run: smallRun({ date: '2026-12-02' }), state: routeState(tmp, 'small'), bar: BAR }));
  assertStampHolds(tmp);
});

test('a bar.json that does not parse fails the stamp test with a named line', () => {
  const tmp = tempRoot();
  stampSmall(tmp);
  fs.writeFileSync(path.join(tmp, 'plugin/engine/bar.json'), '{ not json');
  assert.deepEqual(checkStamp(tmp).errors, [`scored-stamp · plugin/engine/bar.json cannot be read: ${readBar('{ not json').error}`]);
});

test('a bar.json that cannot be read fails the stamp test with the same named line and does not throw', () => {
  const tmp = tempRoot();
  stampSmall(tmp);
  const bar = path.join(tmp, 'plugin/engine/bar.json');
  fs.rmSync(bar);
  fs.mkdirSync(bar);
  let errors;
  assert.doesNotThrow(() => { ({ errors } = checkStamp(tmp)); });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^scored-stamp · plugin\/engine\/bar\.json cannot be read: E[A-Z]+$/);
});

test('AC5.1: CRLF contents hash like LF', () => {
  const lf = tempRoot();
  const crlf = tempRoot();
  const names = routeState(lf, 'small').scored;
  for (const rel of names) {
    const text = fs.readFileSync(path.join(lf, rel), 'utf8');
    fs.writeFileSync(path.join(crlf, rel), text.replace(/\n/g, '\r\n'));
  }
  assert.equal(stampHash(lf, names), stampHash(crlf, names));
  assert.deepEqual(routeState(crlf, 'small'), routeState(lf, 'small'));
  stampSmall(lf);
  fs.copyFileSync(path.join(lf, STAMP_PATH), path.join(crlf, STAMP_PATH));
  assertStampHolds(crlf);
});

test('AC5.1: the hash is fixed for fixed input', () => {
  const a = tempRoot();
  const b = tempRoot();
  const names = routeState(a, 'small').scored;
  assert.equal(stampHash(a, names), stampHash(b, names));
  assert.equal(routeState(a, 'small').hash, routeState(b, 'small').hash);
  assert.ok(names.every((n) => !n.includes('\\')));
  assert.ok(Object.keys(routeState(a, 'small').files).every((n) => !n.includes('\\')));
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
  stampSmall(tmp);
  fs.writeFileSync(path.join(tmp, 'docs/workers/.DS_Store'), 'finder');
  fs.writeFileSync(path.join(tmp, 'plugin/engine/briefs/implement.md~'), 'backup');
  fs.mkdirSync(path.join(tmp, 'docs/workers/.hidden'));
  fs.writeFileSync(path.join(tmp, 'docs/workers/.hidden/x.md'), 'hidden dir');
  assertStampHolds(tmp);
  const names = routeState(tmp, 'small').scored;
  assert.ok(!names.some((n) => n.includes('.DS_Store') || n.endsWith('~') || n.includes('.hidden')));
});

const UNPARSED = (error) => `${STAMP_PATH}: ${error}. Restore it from git (git checkout -- ${STAMP_PATH}), then run node tools/engine-replay-score.js <replay set>`;

test('AC2.1: a stamp whose scored list holds a non-string entry reports the parse error and does not throw', () => {
  const tmp = tempRoot();
  const stamp = legacyStamp(tmp);
  legacyStamp(tmp, { scored: [...stamp.scored, 7] });
  assert.deepEqual(checkStamp(tmp).errors, [UNPARSED('a v 1 stamp lacks hash, scored, items or date')]);
  assert.equal(readStampFile(tmp).ok, false);
});

test('AC2.1: a v1 stamp that lists a directory fails the legacy check and does not throw', () => {
  const tmp = tempRoot();
  const stamp = legacyStamp(tmp);
  legacyStamp(tmp, { scored: [...stamp.scored, 'docs/workers'] });
  assert.equal(checkStamp(tmp).errors[0], 'scored-stamp · the scored files of the small route changed after its last score');
});

test('a linked file among the scored files is never left out of the stamp: reading the route state throws', { skip: process.platform === 'win32' && 'a link needs a privilege on Windows' }, () => {
  const tmp = tempRoot();
  fs.symlinkSync(path.join(tmp, 'docs/workers/hooks.md'), path.join(tmp, 'docs/workers/linked.md'));
  assert.throws(() => routeState(tmp, 'small'), /docs\/workers\/linked\.md is neither a file nor a folder/);
  assert.throws(() => stampSmall(tmp));
  assert.ok(!fs.existsSync(path.join(tmp, STAMP_PATH)));
});

test('a scored folder that cannot be read throws instead of listing nothing', chmodDenialSkip('mode bits are not honored here'), () => {
  const tmp = tempRoot();
  const dir = path.join(tmp, 'docs/workers');
  fs.chmodSync(dir, 0o000);
  try {
    assert.throws(() => routeState(tmp, 'small'), (err) => err.code === 'EACCES');
  } finally {
    fs.chmodSync(dir, 0o755);
  }
});

test('recordRun given the checked state stamps that state, not a later read', () => {
  const tmp = tempRoot();
  const state = routeState(tmp, 'small');
  appendTo(tmp, 'docs/workers/hooks.md');
  const stamps = stampSmall(tmp, { state });
  assert.equal(stamps.routes.small.hash, state.hash);
  assert.deepEqual(checkStamp(tmp).errors, smallMessage('docs/workers/hooks.md changed after the last score of the small route'));
});

test('the shipped table: the small row scores its two briefs, the Needs fragment and docs/workers, the medium row the plan and task briefs', () => {
  assert.deepEqual(ROUTE_ROWS, {
    small: { files: ['plugin/engine/briefs/implement.md', 'plugin/engine/briefs/needs.md', 'plugin/engine/briefs/review.md'], dirs: ['docs/workers'] },
    medium: { files: ['plugin/engine/briefs/plan.md', 'plugin/engine/briefs/task.md'], dirs: [] },
  });
});
