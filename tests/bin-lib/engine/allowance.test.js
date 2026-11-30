'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const al = require(path.join(LIB, 'engine', 'allowance'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const NOW = new Date('2026-12-01T10:00:00.000Z');
const minutesBefore = (m) => new Date(NOW.getTime() - m * 60000).toISOString();
const good = (extra = {}) => ({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, reserve: { weekly: 10, fiveHour: 10 }, readAt: minutesBefore(1), ...extra });
const ACCOUNT = { name: 'primary', source: 'default' };

function setup(obj, raw) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-allowance-'));
  dirs.push(dir);
  if (obj !== undefined || raw !== undefined) fs.writeFileSync(path.join(dir, 'allowance.json'), raw !== undefined ? raw : JSON.stringify(obj));
  return dir;
}
const read = (dir, extra = {}) => al.readAllowance({ dir, now: () => NOW, account: ACCOUNT, ...extra });

test('a fresh valid file for this account is ok', () => {
  const r = read(setup(good()));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.file.account, 'primary');
});

test('missing: no file', () => { assert.strictEqual(read(setup()).reason, 'missing'); });

test('unreadable: not JSON, invalid shape, or a readAt that is not a date', () => {
  assert.strictEqual(read(setup(undefined, '{ no')).reason, 'unreadable');
  assert.strictEqual(read(setup(good({ weeklyLeft: 'lots' }))).reason, 'unreadable');
  assert.strictEqual(read(setup(good({ readAt: 'yesterday-ish' }))).reason, 'unreadable');
});

test('unreadable: a readAt more than a minute ahead; a minute ahead exactly is accepted', () => {
  assert.strictEqual(read(setup(good({ readAt: new Date(NOW.getTime() + 61000).toISOString() }))).reason, 'unreadable');
  assert.strictEqual(read(setup(good({ readAt: new Date(NOW.getTime() + 60000).toISOString() }))).ok, true);
});

test('no-reserve: a file without reserve', () => {
  const f = good();
  delete f.reserve;
  assert.strictEqual(read(setup(f)).reason, 'no-reserve');
});

test('stale: older than ten minutes by readAt; exactly ten minutes is not older', () => {
  const r = read(setup(good({ readAt: minutesBefore(14) })));
  assert.deepStrictEqual({ ok: r.ok, reason: r.reason, minutes: r.ageMinutes }, { ok: false, reason: 'stale', minutes: 14 });
  assert.strictEqual(read(setup(good({ readAt: minutesBefore(10) }))).ok, true);
  assert.strictEqual(read(setup(good({ readAt: new Date(NOW.getTime() - 600001).toISOString() }))).reason, 'stale');
});

test('other-account: a file for a different account', () => {
  const r = read(setup(good({ account: 'a1' })));
  assert.deepStrictEqual({ reason: r.reason, file: r.fileAccount }, { reason: 'other-account', file: 'a1' });
  assert.strictEqual(read(setup(good({ account: 'a1' })), { account: 'a1' }).ok, true); // a bare name works too
});

test('readAt, not mtime, decides age', () => {
  const old = setup(good({ readAt: minutesBefore(15) }));
  fs.utimesSync(path.join(old, 'allowance.json'), NOW, NOW); // a fresh mtime
  assert.strictEqual(read(old).reason, 'stale');
  const fresh = setup(good());
  const longAgo = new Date(NOW.getTime() - 3600000);
  fs.utimesSync(path.join(fresh, 'allowance.json'), longAgo, longAgo); // an old mtime
  assert.strictEqual(read(fresh).ok, true);
});

test('room is false when weeklyLeft equals the reserve; strictly above is room', () => {
  assert.deepStrictEqual(al.roomFor(good({ weeklyLeft: 10 })), { ok: false, short: 'weekly' });
  assert.deepStrictEqual(al.roomFor(good({ weeklyLeft: 10.5 })), { ok: true, short: null });
  assert.deepStrictEqual(al.roomFor(good({ fiveHourLeft: 10 })), { ok: false, short: 'fiveHour' });
  assert.deepStrictEqual(al.roomFor(good({ weeklyLeft: 1, fiveHourLeft: 1 })), { ok: false, short: 'weekly' });
});

test('noFile is true for missing, unreadable and no-reserve only', () => {
  for (const r of ['missing', 'unreadable', 'no-reserve']) assert.strictEqual(al.noFile(r), true, r);
  for (const r of ['stale', 'other-account']) assert.strictEqual(al.noFile(r), false, r);
});

test('waitingText: one line per reason, naming where the engine account came from', () => {
  const stale = read(setup(good({ readAt: minutesBefore(14) })));
  assert.strictEqual(al.waitingText(stale, ACCOUNT), 'starting no worker: the allowance file is 14 minutes old');
  const other = read(setup(good({ account: 'a1' })), { account: { name: 'primary', source: 'config-dir' } });
  assert.strictEqual(al.waitingText(other, { name: 'primary', source: 'config-dir' }),
    'starting no worker: the allowance file names account a1, this engine runs as primary (the name came from CLAUDE_CONFIG_DIR and can differ from the launcher\'s form)');
  assert.match(al.waitingText(read(setup()), ACCOUNT), /no allowance file/);
  assert.match(al.waitingText(read(setup(undefined, '{')), ACCOUNT), /cannot be read/);
  const f = good();
  delete f.reserve;
  assert.match(al.waitingText(read(setup(f)), ACCOUNT), /no reserve/);
  assert.strictEqual(al.waitingText({ ok: true, file: good() }, ACCOUNT), '');
});
