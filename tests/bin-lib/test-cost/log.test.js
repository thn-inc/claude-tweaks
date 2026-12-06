'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const log = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'test-cost', 'log.js'));
const { LOG_DIR, RETENTION_DAYS, MAX_LINE_BYTES, appendRunLine, runEntryFor, readLines, dayOf } = log;

const NOW = () => Date.parse('2026-12-05T10:00:00.000Z');

function entry(over) {
  return {
    tool: 'verify', event: 'run', check: 'tests', command: 'npm test',
    wallMs: 1200, cpuUserMs: 900, cpuSystemMs: 40, processStarts: null, exitCode: 0,
    ...over,
  };
}

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

function tmpCommon() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-cost-log-'));
  made.push(dir);
  return { dir, logDir: path.join(dir, LOG_DIR) };
}

test('constants', () => {
  assert.equal(LOG_DIR, 'claude-tweaks-test-costs');
  assert.equal(RETENTION_DAYS, 30);
  assert.equal(MAX_LINE_BYTES, 4096);
});

test('dayOf returns the UTC day', () => {
  assert.equal(dayOf('2026-12-05T23:59:59.999Z'), '2026-12-05');
  assert.equal(dayOf('2026-12-05T00:00:00.000Z'), '2026-12-05');
});

test('the line parses as JSON and carries v, at, tool, event, worktree', () => {
  const { dir, logDir } = tmpCommon();
  const r = appendRunLine(dir, entry(), { now: NOW, worktree: '/w/tree' });
  assert.deepEqual(r, { written: true });
  const text = fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8');
  assert.ok(text.endsWith('\n'));
  const obj = JSON.parse(text);
  assert.equal(obj.v, 1);
  assert.equal(obj.at, '2026-12-05T10:00:00.000Z');
  assert.equal(obj.tool, 'verify');
  assert.equal(obj.event, 'run');
  assert.equal(obj.worktree, '/w/tree');
  assert.equal(obj.cpuUserMs, 900);
});

test('a 10,000-char command is cut to 300 chars and the line is under 4096 bytes', () => {
  const { dir, logDir } = tmpCommon();
  appendRunLine(dir, entry({ command: 'x'.repeat(10000) }), { now: NOW, worktree: '/w' });
  const text = fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8');
  assert.equal(JSON.parse(text).command.length, 300);
  assert.ok(Buffer.byteLength(text) < 4096);
});

// Bytes of the written line (with newline) for a given entry and worktree.
function lineBytes(over, worktree) {
  const { dir, logDir } = tmpCommon();
  const r = appendRunLine(dir, entry(over), { now: NOW, worktree });
  if (!r.written) return null;
  return Buffer.byteLength(fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8'));
}

test('an over-size line drops command to null before giving up', () => {
  const nullBase = lineBytes({ command: null }, '');
  const worktree = 'w'.repeat(MAX_LINE_BYTES - nullBase - 50);
  // The full 300-char command would push this worktree over the cap...
  assert.ok(nullBase + worktree.length + 300 >= MAX_LINE_BYTES);
  const { dir, logDir } = tmpCommon();
  const r = appendRunLine(dir, entry({ command: 'x'.repeat(300) }), { now: NOW, worktree });
  assert.deepEqual(r, { written: true });
  const text = fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8');
  assert.equal(JSON.parse(text).command, null);
  assert.ok(Buffer.byteLength(text) < 4096);
});

test('a line of exactly 4096 bytes is rejected as oversize; 4095 is written', () => {
  const base = lineBytes({ command: null }, '');
  const exact = appendRunLine(tmpCommon().dir, entry({ command: null }), { now: NOW, worktree: 'w'.repeat(MAX_LINE_BYTES - base) });
  assert.deepEqual(exact, { written: false, reason: 'oversize' });
  assert.equal(lineBytes({ command: null }, 'w'.repeat(MAX_LINE_BYTES - base - 1)), 4095);
});

test('a line that would be exactly 4096 bytes with its command drops the command and is written', () => {
  const full = lineBytes({ command: 'x'.repeat(300) }, '');
  const { dir, logDir } = tmpCommon();
  const r = appendRunLine(dir, entry({ command: 'x'.repeat(300) }), { now: NOW, worktree: 'w'.repeat(MAX_LINE_BYTES - full) });
  assert.deepEqual(r, { written: true });
  const text = fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8');
  assert.equal(JSON.parse(text).command, null);
  assert.ok(Buffer.byteLength(text) < 4096);
});

test('an entry omitting check, command, wallMs, cpuUserMs, cpuSystemMs, processStarts and exitCode writes all seven keys as null', () => {
  const { dir, logDir } = tmpCommon();
  const e = entry();
  for (const k of ['check', 'command', 'wallMs', 'cpuUserMs', 'cpuSystemMs', 'processStarts', 'exitCode']) delete e[k];
  appendRunLine(dir, e, { now: NOW, worktree: '/w' });
  const obj = JSON.parse(fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8'));
  for (const k of ['check', 'command', 'wallMs', 'cpuUserMs', 'cpuSystemMs', 'processStarts', 'exitCode']) {
    assert.ok(Object.prototype.hasOwnProperty.call(obj, k), k);
    assert.equal(obj[k], null, k);
  }
});

test('readLines throws a TypeError when from or to is not a YYYY-MM-DD string', () => {
  const { dir } = tmpCommon();
  assert.throws(() => readLines(dir, { to: '2026-12-31' }), TypeError);
  assert.throws(() => readLines(dir, { from: '2026-01-01' }), TypeError);
  assert.throws(() => readLines(dir, { from: '2026-1-1', to: '2026-12-31' }), TypeError);
  assert.throws(() => readLines(dir, { from: '2026-01-01', to: 20261231 }), TypeError);
});

test('a worktree too long even with command null returns oversize and appends nothing', () => {
  const { dir, logDir } = tmpCommon();
  const r = appendRunLine(dir, entry(), { now: NOW, worktree: 'w'.repeat(5000) });
  assert.deepEqual(r, { written: false, reason: 'oversize' });
  const files = fs.existsSync(logDir) ? fs.readdirSync(logDir) : [];
  for (const f of files) assert.equal(fs.readFileSync(path.join(logDir, f), 'utf8'), '');
});

test('commonDir null writes nothing and does not throw', () => {
  assert.deepEqual(appendRunLine(null, entry(), { now: NOW, worktree: '/w' }), { written: false, reason: 'no-common-dir' });
});

test('an unwritable common dir returns written:false without throwing', () => {
  const { dir } = tmpCommon();
  const blocker = path.join(dir, 'file');
  fs.writeFileSync(blocker, 'x');
  const r = appendRunLine(blocker, entry(), { now: NOW, worktree: '/w' });
  assert.equal(r.written, false);
  assert.equal(typeof r.reason, 'string');
});

test("AC5.1: starting a new day's file deletes a day file dated 31 days earlier and keeps one dated 29 days earlier", () => {
  const { dir, logDir } = tmpCommon();
  fs.mkdirSync(logDir, { recursive: true });
  for (const n of ['2026-11-04.jsonl', '2026-11-04.notice', '2026-11-05.jsonl', '2026-11-05.notice', '2026-11-06.jsonl', 'README']) {
    fs.writeFileSync(path.join(logDir, n), 'x');
  }
  appendRunLine(dir, entry(), { now: NOW, worktree: '/w' });
  const names = fs.readdirSync(logDir).sort();
  assert.deepEqual(names, ['2026-11-05.jsonl', '2026-11-05.notice', '2026-11-06.jsonl', '2026-12-05.jsonl', 'README']);
});

test('retention deletes notice-<day>.json and notice-<day>.json.tmp-* files older than 30 days and keeps day 30', () => {
  const { dir, logDir } = tmpCommon();
  fs.mkdirSync(logDir, { recursive: true });
  const names = ['notice-2026-11-04.json', 'notice-2026-11-04.json.tmp-123-ab', 'notice-2026-11-05.json', 'notice-2026-11-05.json.tmp-123-ab', 'notice-2026-11-05.txt'];
  for (const n of names) fs.writeFileSync(path.join(logDir, n), 'x');
  appendRunLine(dir, entry(), { now: NOW, worktree: '/w' });
  assert.deepEqual(fs.readdirSync(logDir).sort(), ['2026-12-05.jsonl', 'notice-2026-11-05.json', 'notice-2026-11-05.json.tmp-123-ab', 'notice-2026-11-05.txt']);
});

test('retention does not run when the day file already existed', () => {
  const { dir, logDir } = tmpCommon();
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(path.join(logDir, '2026-12-05.jsonl'), '');
  fs.writeFileSync(path.join(logDir, '2026-10-01.jsonl'), 'old');
  appendRunLine(dir, entry(), { now: NOW, worktree: '/w' });
  assert.ok(fs.existsSync(path.join(logDir, '2026-10-01.jsonl')));
});

test('retention tolerates ENOENT from unlinkSync', () => {
  const { dir, logDir } = tmpCommon();
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(path.join(logDir, '2026-10-01.jsonl'), 'old');
  const fsImpl = {
    ...fs,
    unlinkSync() { const e = new Error('gone'); e.code = 'ENOENT'; throw e; },
  };
  const r = appendRunLine(dir, entry(), { now: NOW, worktree: '/w', fsImpl });
  assert.deepEqual(r, { written: true });
});

test('lines straddling UTC midnight land in two day files by each line at', () => {
  const { dir, logDir } = tmpCommon();
  appendRunLine(dir, entry(), { now: () => Date.parse('2026-12-05T23:59:59.999Z'), worktree: '/w' });
  appendRunLine(dir, entry(), { now: () => Date.parse('2026-12-06T00:00:00.000Z'), worktree: '/w' });
  assert.deepEqual(fs.readdirSync(logDir).sort(), ['2026-12-05.jsonl', '2026-12-06.jsonl']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8')).at, '2026-12-05T23:59:59.999Z');
  assert.equal(JSON.parse(fs.readFileSync(path.join(logDir, '2026-12-06.jsonl'), 'utf8')).at, '2026-12-06T00:00:00.000Z');
});

test('readLines returns lines in file then line order, skipping torn and v:2, passing unknown events', () => {
  const { dir, logDir } = tmpCommon();
  appendRunLine(dir, entry({ check: 'a' }), { now: () => Date.parse('2026-12-04T10:00:00Z'), worktree: '/w' });
  appendRunLine(dir, entry({ check: 'b' }), { now: () => Date.parse('2026-12-04T11:00:00Z'), worktree: '/w' });
  appendRunLine(dir, entry({ check: 'c' }), { now: () => Date.parse('2026-12-05T10:00:00Z'), worktree: '/w' });
  appendRunLine(dir, entry({ check: 'out' }), { now: () => Date.parse('2026-12-07T10:00:00Z'), worktree: '/w' });
  appendRunLine(dir, entry({ check: 'before' }), { now: () => Date.parse('2026-12-03T10:00:00Z'), worktree: '/w' });
  const f = path.join(logDir, '2026-12-04.jsonl');
  fs.appendFileSync(f, '{"v":1,"at":"torn');
  fs.appendFileSync(f, '\n{"v":2,"event":"run","check":"v2"}\n');
  fs.appendFileSync(f, '{"v":1,"event":"future","extra":7}\n');
  const out = readLines(dir, { from: '2026-12-04', to: '2026-12-05' });
  assert.deepEqual(out.map((l) => l.check || l.event), ['a', 'b', 'future', 'c']);
  assert.equal(out[2].extra, 7);
});

test('readLines orders by file date even when readdirSync returns the names reversed', () => {
  const { dir } = tmpCommon();
  appendRunLine(dir, entry({ check: 'a' }), { now: () => Date.parse('2026-12-03T10:00:00Z'), worktree: '/w' });
  appendRunLine(dir, entry({ check: 'b' }), { now: () => Date.parse('2026-12-04T10:00:00Z'), worktree: '/w' });
  appendRunLine(dir, entry({ check: 'c' }), { now: () => Date.parse('2026-12-05T10:00:00Z'), worktree: '/w' });
  const fsImpl = { ...fs, readdirSync: (d) => fs.readdirSync(d).sort().reverse() };
  const out = readLines(dir, { from: '2026-12-03', to: '2026-12-05', fsImpl });
  assert.deepEqual(out.map((l) => l.check), ['a', 'b', 'c']);
});

test('readLines on a missing dir or null commonDir returns []', () => {
  const { dir } = tmpCommon();
  assert.deepEqual(readLines(dir, { from: '2026-01-01', to: '2026-12-31' }), []);
  assert.deepEqual(readLines(null, { from: '2026-01-01', to: '2026-12-31' }), []);
});

test('readLines skips a file that vanishes mid-read', () => {
  const { dir, logDir } = tmpCommon();
  appendRunLine(dir, entry({ check: 'a' }), { now: () => Date.parse('2026-12-04T10:00:00Z'), worktree: '/w' });
  appendRunLine(dir, entry({ check: 'b' }), { now: () => Date.parse('2026-12-05T10:00:00Z'), worktree: '/w' });
  const fsImpl = {
    ...fs,
    readFileSync(p, ...rest) {
      if (String(p).endsWith('2026-12-04.jsonl')) { const e = new Error('gone'); e.code = 'ENOENT'; throw e; }
      return fs.readFileSync(p, ...rest);
    },
  };
  const out = readLines(dir, { from: '2026-12-04', to: '2026-12-05', fsImpl });
  assert.deepEqual(out.map((l) => l.check), ['b']);
  assert.ok(logDir);
});

const FIXED_KEYS = ['v', 'at', 'tool', 'event', 'worktree', 'check', 'command', 'wallMs', 'cpuUserMs', 'cpuSystemMs', 'processStarts', 'exitCode'];

test('a fixed-field entry writes exactly today\'s keys in today\'s order', () => {
  const { dir, logDir } = tmpCommon();
  appendRunLine(dir, entry(), { now: NOW, worktree: '/w' });
  const obj = JSON.parse(fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8'));
  assert.deepEqual(Object.keys(obj), FIXED_KEYS);
});

test('extra keys are written after exitCode in entry order', () => {
  const { dir, logDir } = tmpCommon();
  appendRunLine(dir, entry({ scope: 'quick', fileCount: 1, files: ['a.test.js'], lane: 'quick' }), { now: NOW, worktree: '/w' });
  const obj = JSON.parse(fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8'));
  assert.deepEqual(Object.keys(obj), [...FIXED_KEYS, 'scope', 'fileCount', 'files', 'lane']);
  assert.deepEqual(obj.files, ['a.test.js']);
});

test('an oversize line drops command, then files and perFile', () => {
  const { dir, logDir } = tmpCommon();
  const files = Array.from({ length: 60 }, (_, i) => `tests/${'d'.repeat(80)}-${i}.test.js`);
  const e = entry({ command: 'x'.repeat(300), scope: 'quick', files, perFile: { a: 1 }, lane: 'quick' });
  const r = appendRunLine(dir, e, { now: NOW, worktree: '/w' });
  assert.deepEqual(r, { written: true });
  const text = fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8');
  const obj = JSON.parse(text);
  assert.equal(obj.command, null);
  assert.ok(!('files' in obj));
  assert.ok(!('perFile' in obj));
  assert.equal(obj.scope, 'quick');
  assert.equal(obj.lane, 'quick');
  assert.ok(Buffer.byteLength(text) < 4096);
});

test('an entry still oversize without command, files and perFile is not written', () => {
  const { dir } = tmpCommon();
  const r = appendRunLine(dir, entry({ answer: 'a'.repeat(5000) }), { now: NOW, worktree: '/w' });
  assert.deepEqual(r, { written: false, reason: 'oversize' });
});

test('an oversize line that fits once command is null keeps files and perFile', () => {
  const extras = { scope: 'quick', files: ['tests/a.test.js', 'tests/b.test.js'], perFile: { a: 1 }, lane: 'quick' };
  const full = lineBytes({ command: 'x'.repeat(300), ...extras }, '');
  const { dir, logDir } = tmpCommon();
  const r = appendRunLine(dir, entry({ command: 'x'.repeat(300), ...extras }), { now: NOW, worktree: 'w'.repeat(MAX_LINE_BYTES - full) });
  assert.deepEqual(r, { written: true });
  const text = fs.readFileSync(path.join(logDir, '2026-12-05.jsonl'), 'utf8');
  const obj = JSON.parse(text);
  assert.equal(obj.command, null);
  assert.deepEqual(obj.files, extras.files);
  assert.deepEqual(obj.perFile, extras.perFile);
  assert.ok(Buffer.byteLength(text) < 4096);
});

// runEntryFor: the entry a verify check owes (#6627).
const CHECK = { name: 'tests', command: 'npm test', exitCode: 0, durationMs: 1000, cost: { cpuUserMs: 700, cpuSystemMs: 30 } };

test('runEntryFor spreads extra fields after the fixed ones; null extra changes nothing', () => {
  const base = runEntryFor(CHECK);
  assert.deepEqual(runEntryFor(CHECK, null), base);
  assert.deepEqual(runEntryFor(CHECK, undefined), base);
  const e = runEntryFor(CHECK, { scope: 'full', lane: 'full' });
  assert.deepEqual(Object.keys(e), [...Object.keys(base), 'scope', 'lane']);
  assert.equal(e.scope, 'full');
});

test('runEntryFor carries the cost\'s processStarts and perFile; omits perFile when the cost has none', () => {
  const perFile = [{ file: 'a.test.js', cpuMs: 5, processStarts: 3 }];
  const counted = runEntryFor({ ...CHECK, cost: { cpuUserMs: 700, cpuSystemMs: 30, processStarts: 9, perFile } });
  assert.equal(counted.processStarts, 9);
  assert.deepEqual(counted.perFile, perFile);
  assert.deepEqual(Object.keys(counted).slice(-2), ['exitCode', 'perFile']);
  const nulled = runEntryFor({ ...CHECK, cost: { cpuUserMs: 700, cpuSystemMs: 30, processStarts: null } });
  assert.equal(nulled.processStarts, null);
  assert.equal('perFile' in nulled, false);
  const unavailable = runEntryFor({ ...CHECK, cost: { unavailable: 'killed' } });
  assert.equal(unavailable.processStarts, null);
  assert.equal('perFile' in unavailable, false);
});

test('runEntryFor: a CI-answered check sums the attempts\' processStarts only when each has one, and drops perFile', () => {
  const att = (n) => ({ file: 'a', exitCode: 0, durationMs: 1, cost: { cpuUserMs: 1, cpuSystemMs: 1, processStarts: n, perFile: [{ file: 'a', cpuMs: 1, processStarts: n }] } });
  const e = runEntryFor({ ...CHECK, ci: { runId: 1 }, retryAttempts: [att(2), att(3)] });
  assert.equal(e.processStarts, 5);
  assert.equal('perFile' in e, false);
  assert.equal(runEntryFor({ ...CHECK, ci: { runId: 1 }, retryAttempts: [att(2), att(null)] }).processStarts, null);
});

test('runEntryFor: a non-CI check\'s wallMs is its durationMs plus every attempt\'s, exactly', () => {
  const e = runEntryFor({
    ...CHECK,
    cost: { cpuUserMs: 900, cpuSystemMs: 40 },
    retryAttempts: [{ file: 'a', exitCode: 1, durationMs: 200, cost: { cpuUserMs: 1, cpuSystemMs: 1 } }, { file: 'a', exitCode: 0, durationMs: 50, cost: { cpuUserMs: 1, cpuSystemMs: 1 } }],
  });
  assert.deepEqual(e, {
    tool: 'verify', event: 'run', check: 'tests', command: 'npm test', wallMs: 1250, cpuUserMs: 900, cpuSystemMs: 40, processStarts: null, exitCode: 0,
  });
});

test('runEntryFor: a non-CI check without retries is durationMs and its own cost', () => {
  const e = runEntryFor(CHECK);
  assert.equal(e.wallMs, 1000);
  assert.equal(e.cpuUserMs, 700);
  assert.equal(e.cpuSystemMs, 30);
});

test('runEntryFor: a CI-answered check with attempts carries the attempts\' sum, wallMs and the LAST attempt\'s exit code', () => {
  const e = runEntryFor({
    ...CHECK, ci: { runId: 41 }, exitCode: 1, durationMs: 9999, cost: { cpuUserMs: 5000, cpuSystemMs: 500 },
    retryAttempts: [
      { file: 'a', exitCode: 2, durationMs: 100, cost: { cpuUserMs: 10, cpuSystemMs: 1 } },
      { file: 'a', exitCode: 3, durationMs: 40, cost: { cpuUserMs: 20, cpuSystemMs: 2 } },
    ],
  });
  assert.equal(e.wallMs, 140);
  assert.equal(e.cpuUserMs, 30);
  assert.equal(e.cpuSystemMs, 3);
  assert.equal(e.exitCode, 3);
});

test('runEntryFor: a CI-answered check with no attempts, and a skipped check, owe no line', () => {
  assert.equal(runEntryFor({ ...CHECK, ci: { runId: 41 } }), null);
  assert.equal(runEntryFor({ ...CHECK, ci: { runId: 41 }, retryAttempts: [] }), null);
  assert.equal(runEntryFor({ name: 'tests', command: 'x', skipped: 'earlier failure' }), null);
});

test('runEntryFor: an unavailable cost writes null cpu fields', () => {
  const e = runEntryFor({ ...CHECK, cost: { unavailable: 'killed' } });
  assert.equal(e.cpuUserMs, null);
  assert.equal(e.cpuSystemMs, null);
  assert.equal(e.wallMs, 1000);
});

test('runEntryFor: a locally run check with no cost still owes its line, with null cpu fields', () => {
  const { cost, ...noCost } = CHECK;
  const e = runEntryFor(noCost);
  assert.notEqual(e, null);
  assert.equal(e.cpuUserMs, null);
  assert.equal(e.cpuSystemMs, null);
  assert.equal(e.check, 'tests');
});

test('runEntryFor: a timed-out check has exitCode null and null cpu fields', () => {
  const e = runEntryFor({ ...CHECK, exitCode: null, timedOut: true, cost: { unavailable: 'killed' } });
  assert.equal(e.exitCode, null);
  assert.equal(e.cpuUserMs, null);
  assert.equal(e.cpuSystemMs, null);
  // Even a numeric code recorded on a timed-out check is not reported.
  assert.equal(runEntryFor({ ...CHECK, exitCode: 143, timedOut: true, cost: { unavailable: 'killed' } }).exitCode, null);
});
