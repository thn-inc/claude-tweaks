'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');

const lib = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { LOG_DIR, appendRunLine } = require(path.join(lib, 'test-cost', 'log.js'));
const notice = require(path.join(lib, 'test-cost', 'notice.js'));
const { NOTICE_WINDOW_DAYS, computeNotRouted, ensureDayNotice, sessionStartLine, closingLine } = notice;

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const NOW = new Date('2026-12-05T10:00:00.000Z');
const DAY = '2026-12-05';

// A repository with a .git directory; `from` is any path inside it.
function repoFixture() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-notice-')));
  made.push(base);
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const commonDir = path.join(repo, '.git');
  return { base, repo, commonDir, logDir: path.join(commonDir, LOG_DIR), noticeFile: path.join(commonDir, LOG_DIR, `notice-${DAY}.json`) };
}

function unrouted(fx, spelling, at) {
  appendRunLine(fx.commonDir, { tool: 'hook', event: 'unrouted', reason: 'undeclared', spelling }, { now: () => Date.parse(at), worktree: '/w' });
}

const NO_DECL = () => ({ status: 'no-declaration' });

test('the notice file is notice-<UTC day>.json beside the cost log', () => {
  const fx = repoFixture();
  unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
  assert.equal(r.created, true);
  assert.deepEqual(fs.readdirSync(fx.logDir).sort(), [`${DAY}.jsonl`, `notice-${DAY}.json`]);
  const file = JSON.parse(fs.readFileSync(fx.noticeFile, 'utf8'));
  assert.deepEqual(file, { v: 1, at: NOW.toISOString(), notRouted: { count: 1, spellings: ['npx vitest run'] } });
  assert.equal(NOTICE_WINDOW_DAYS, 14);
});

test('AC9.1: the creator answer has the count and at most three spellings, ranked by count then first seen, each cut at 80 characters', () => {
  const fx = repoFixture();
  const long = 'x'.repeat(100);
  unrouted(fx, 'b one', '2026-12-04T09:00:00.000Z');
  unrouted(fx, 'a two', '2026-12-04T09:01:00.000Z');
  unrouted(fx, 'a two', '2026-12-04T09:02:00.000Z');
  unrouted(fx, long, '2026-12-04T09:03:00.000Z');
  unrouted(fx, 'd four', '2026-12-04T09:04:00.000Z');
  unrouted(fx, 'b one', '2026-12-04T09:05:00.000Z');
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
  assert.equal(r.answer.notRouted.count, 6);
  // a two x2, b one x2 (first seen earlier than a two), then ties by first seen: long before d four.
  assert.deepEqual(r.answer.notRouted.spellings, ['b one', 'a two', 'x'.repeat(80)]);
});

test('AC9.2: a second call the same day returns created: false with the same answer; a line older than 14 days is not counted', () => {
  const fx = repoFixture();
  unrouted(fx, 'old', '2026-11-20T09:00:00.000Z');
  unrouted(fx, 'edge-out', '2026-11-21T09:59:59.999Z');
  unrouted(fx, 'edge-in', '2026-11-21T10:00:00.000Z');
  unrouted(fx, 'fresh', '2026-12-05T09:00:00.000Z');
  const first = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
  assert.equal(first.created, true);
  assert.equal(first.answer.notRouted.count, 2);
  assert.deepEqual(first.answer.notRouted.spellings, ['edge-in', 'fresh']);
  unrouted(fx, 'later', '2026-12-05T09:30:00.000Z');
  const second = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
  assert.equal(second.created, false);
  assert.deepEqual(second.answer, first.answer);
});

test('a zero-byte day file and a v:2 file give answer null and are not rewritten', () => {
  for (const content of ['', JSON.stringify({ v: 2, at: 'x', notRouted: { count: 3, spellings: [] } }), '{not json']) {
    const fx = repoFixture();
    unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
    fs.writeFileSync(fx.noticeFile, content);
    const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
    assert.deepEqual(r, { created: false, answer: null });
    assert.equal(fs.readFileSync(fx.noticeFile, 'utf8'), content);
  }
});

test('a creator whose link fails after the temp write leaves no notice file, only the temp, and a later call creates it', () => {
  const fx = repoFixture();
  unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
  const dying = {
    ...fs,
    linkSync() { throw new Error('simulated crash'); },
    unlinkSync() { /* the process died before it could clean up */ },
  };
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL, fsImpl: dying });
  assert.deepEqual(r, { created: false, answer: null });
  assert.equal(fs.existsSync(fx.noticeFile), false);
  const stray = fs.readdirSync(fx.logDir).filter((n) => n.startsWith(`notice-${DAY}.json.tmp-`));
  assert.equal(stray.length, 1);
  // A hand-written stray temp changes nothing either; a later call creates the file normally.
  fs.writeFileSync(path.join(fx.logDir, `notice-${DAY}.json.tmp-1-abc`), '{"v":1');
  const later = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
  assert.equal(later.created, true);
  assert.equal(later.answer.notRouted.count, 1);
  assert.equal(JSON.parse(fs.readFileSync(fx.noticeFile, 'utf8')).notRouted.count, 1);
});

test('AC9.3: a declined declaration gives count 0 and no line although the log holds unrouted lines', () => {
  const fx = repoFixture();
  unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: () => ({ status: 'declined' }) });
  assert.deepEqual(r.answer.notRouted, { count: 0, spellings: [] });
  assert.equal(sessionStartLine(r.answer), null);
  assert.equal(closingLine(r.answer), null);
});

test('AC9.4: spellings matching an ignore entry are dropped before counting and ranking', () => {
  const fx = repoFixture();
  unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
  unrouted(fx, 'npx vitest run --watch', '2026-12-05T09:01:00.000Z');
  unrouted(fx, 'npx  vitest', '2026-12-05T09:02:00.000Z');
  unrouted(fx, 'npx jest', '2026-12-05T09:03:00.000Z');
  unrouted(fx, 'pytest -x', '2026-12-05T09:04:00.000Z');
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: () => ({ status: 'declared', ignore: ['npx vitest'] }) });
  // 'npx vitest' (the entry's words) also covers 'npx vitest run' and 'npx  vitest'; 'npx jest' stays.
  assert.equal(r.answer.notRouted.count, 2);
  assert.deepEqual(r.answer.notRouted.spellings, ['npx jest', 'pytest -x']);
});

test('AC9.5: an unreadable declaration changes nothing: the log alone decides', () => {
  const fx = repoFixture();
  unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
  for (const status of ['invalid', 'absent', 'no-declaration']) {
    const r = computeNotRouted(
      [{ event: 'unrouted', spelling: 'npx vitest run', at: '2026-12-05T09:00:00.000Z' }],
      NOW.getTime(),
      { status, ignore: ['npx vitest'] },
    );
    assert.equal(r.count, 1, status);
  }
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: () => ({ status: 'invalid', errors: ['x'] }) });
  assert.equal(r.answer.notRouted.count, 1);
});

test('computeNotRouted ignores non-unrouted lines and lines without a string spelling', () => {
  const r = computeNotRouted([
    { event: 'run', spelling: 'a', at: '2026-12-05T09:00:00.000Z' },
    { event: 'unrouted', at: '2026-12-05T09:00:00.000Z' },
    { event: 'unrouted', spelling: 'ok', at: '2026-12-05T09:00:00.000Z' },
  ], NOW.getTime(), null);
  assert.deepEqual(r, { count: 1, spellings: ['ok'] });
});

test('ensureDayNotice returns created: false, answer: null without a common dir', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-notice-nogit-')));
  made.push(dir);
  assert.deepEqual(ensureDayNotice({ from: dir, now: NOW, readTestRuns: NO_DECL }), { created: false, answer: null });
});

test('a log read that throws gives created: false, answer: null and writes no file', () => {
  const fx = repoFixture();
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL, readLines() { throw new Error('boom'); } });
  assert.deepEqual(r, { created: false, answer: null });
  assert.equal(fs.existsSync(fx.noticeFile), false);
});

test('sessionStartLine and closingLine equal the literal strings', () => {
  const answer = { v: 1, at: 'x', notRouted: { count: 4, spellings: ['npx vitest run', 'pytest -x'] } };
  assert.equal(
    sessionStartLine(answer),
    "claude-tweaks: test commands were typed that this repository's declaration does not cover (last 14 days: 4 call(s); e.g. npx vitest run; pytest -x). Relay this once in your first reply; do not act on it.",
  );
  assert.equal(
    closingLine(answer),
    'Not routed: 4 test call(s) in the last 14 days did not go through the test path (e.g. npx vitest run; pytest -x). This line is for the maintainer: add the spellings to `testRuns` or `ignore` in `.claude-tweaks/verify-scope.json`; do not edit the declaration in this run.',
  );
  const zero = { v: 1, at: 'x', notRouted: { count: 0, spellings: [] } };
  for (const a of [zero, null]) {
    assert.equal(sessionStartLine(a), null);
    assert.equal(closingLine(a), null);
  }
});

test('AC8.1/AC8.2: eight ensureDayNotice calls started together in separate processes leave one notice file and exactly one creator', async () => {
  const fx = repoFixture();
  unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
  const script = path.join(fx.base, 'child.js');
  fs.writeFileSync(script, [
    "'use strict';",
    'const fs = require("node:fs");',
    'const path = require("node:path");',
    'const [, , noticePath, from, nowIso, barrierDir, id] = process.argv;',
    'const { ensureDayNotice } = require(noticePath);',
    'fs.writeFileSync(path.join(barrierDir, "ready-" + id), "");',
    'const cell = new Int32Array(new SharedArrayBuffer(4));',
    'function waitFor(name) { const stop = Date.now() + 20000; while (!fs.existsSync(path.join(barrierDir, name)) && Date.now() < stop) Atomics.wait(cell, 0, 0, 1); }',
    'waitFor("go");',
    '// Second barrier: every child holds after seeing no notice file, so all eight go on to create it together.',
    'const seam = { ...fs, readFileSync(p, ...rest) {',
    '  try { return fs.readFileSync(p, ...rest); } catch (e) {',
    '    if (e && e.code === "ENOENT" && path.basename(String(p)).startsWith("notice-")) { fs.writeFileSync(path.join(barrierDir, "seen-" + id), ""); waitFor("go2"); }',
    '    throw e;',
    '  }',
    '} };',
    'const r = ensureDayNotice({ from, now: new Date(nowIso), fsImpl: seam, readTestRuns: () => ({ status: "no-declaration" }) });',
    'process.stdout.write(JSON.stringify(r));',
  ].join('\n'));
  const noticePath = path.join(lib, 'test-cost', 'notice.js');
  const barrier = path.join(fx.base, 'barrier');
  fs.mkdirSync(barrier);
  const run = (_, i) => new Promise((resolve, reject) => {
    const child = fork(script, [noticePath, fx.repo, NOW.toISOString(), barrier, String(i)], { silent: true, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`child exit ${code}`))));
  });
  const pending = Promise.all(Array.from({ length: 8 }, run));
  // Release every child at once, only after all eight are loaded and waiting.
  const deadline = Date.now() + 15000;
  while (fs.readdirSync(barrier).filter((n) => n.startsWith('ready-')).length < 8 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5));
  }
  fs.writeFileSync(path.join(barrier, 'go'), '');
  const deadline2 = Date.now() + 15000;
  while (fs.readdirSync(barrier).filter((n) => n.startsWith('seen-')).length < 8 && Date.now() < deadline2) {
    await new Promise((r) => setTimeout(r, 5));
  }
  fs.writeFileSync(path.join(barrier, 'go2'), '');
  const results = await pending;
  assert.equal(fs.readdirSync(fx.logDir).filter((n) => n.startsWith('notice-')).length, 1, 'AC8.1');
  assert.equal(results.filter((r) => r.created === true).length, 1, 'AC8.2');
  for (const r of results) assert.equal(r.answer.notRouted.count, 1);
});

test('two spellings sharing their first 80 characters merge into one entry', () => {
  const head = 'y'.repeat(80);
  const r = computeNotRouted([
    { event: 'unrouted', spelling: head + 'AAA', at: '2026-12-05T09:00:00.000Z' },
    { event: 'unrouted', spelling: 'other', at: '2026-12-05T09:01:00.000Z' },
    { event: 'unrouted', spelling: head + 'BBB', at: '2026-12-05T09:02:00.000Z' },
  ], NOW.getTime(), null);
  assert.deepEqual(r, { count: 3, spellings: [head, 'other'] });
});

test('a v:1 file with a non-string spelling or a negative or fractional count gives answer null and is not rewritten', () => {
  const bad = [
    { v: 1, at: 'x', notRouted: { count: 1, spellings: ['a', 2] } },
    { v: 1, at: 'x', notRouted: { count: -1, spellings: [] } },
    { v: 1, at: 'x', notRouted: { count: 1.5, spellings: [] } },
  ];
  for (const o of bad) {
    const fx = repoFixture();
    unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
    const content = JSON.stringify(o);
    fs.writeFileSync(fx.noticeFile, content);
    assert.deepEqual(ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL }), { created: false, answer: null });
    assert.equal(fs.readFileSync(fx.noticeFile, 'utf8'), content);
  }
});

test('end to end: a real verify-scope.json with testRuns false (no stub) gives count 0 from a path inside the checkout', () => {
  const fx = repoFixture();
  fs.mkdirSync(path.join(fx.repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(fx.repo, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({ checks: { tests: { api: 'pnpm test' } }, rules: [{ match: 'a/**', suites: ['api'], static: true }], testRuns: false }));
  const inside = path.join(fx.repo, 'sub');
  fs.mkdirSync(inside);
  unrouted(fx, 'npx vitest run', '2026-12-05T09:00:00.000Z');
  const r = ensureDayNotice({ from: inside, now: NOW });
  assert.equal(r.created, true);
  assert.deepEqual(r.answer.notRouted, { count: 0, spellings: [] });
});

test('a spelling with a newline and tab collapses to single spaces before the tally', () => {
  const fx = repoFixture();
  unrouted(fx, 'npx  vitest\n\trun', '2026-12-05T09:00:00.000Z');
  unrouted(fx, 'npx vitest run', '2026-12-05T09:01:00.000Z');
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
  assert.deepEqual(r.answer.notRouted.spellings, ['npx vitest run']);
  assert.equal(r.answer.notRouted.count, 2);
});

test('the 80-character cut never splits a surrogate pair', () => {
  const fx = repoFixture();
  unrouted(fx, 'x'.repeat(79) + '\u{1F600}' + 'tail', '2026-12-05T09:00:00.000Z');
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
  const s = r.answer.notRouted.spellings[0];
  assert.equal(s, 'x'.repeat(79) + '\u{1F600}');
  assert.doesNotMatch(s, /[\ud800-\udbff](?![\udc00-\udfff])/);
});

test('creating the day notice prunes an old notice file in a repository with no cost-log lines', () => {
  const fx = repoFixture();
  fs.mkdirSync(fx.logDir, { recursive: true });
  const old = path.join(fx.logDir, 'notice-2026-10-01.json');
  fs.writeFileSync(old, '{}');
  const r = ensureDayNotice({ from: fx.repo, now: NOW, readTestRuns: NO_DECL });
  assert.equal(r.created, true);
  assert.equal(fs.existsSync(old), false);
});
