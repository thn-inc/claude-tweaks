'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { scratchDir } = require('../../helpers/tmp-dir');
const P = require('../../../plugin/bin/lib/lane/paths');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');

test('AC15.1: every location resolves under CT_LANE_HOME and CT_LANE_TMP when set', () => {
  const env = { CT_LANE_HOME: '/x/home', CT_LANE_TMP: '/x/tmp' };
  const home = P.laneHome(env, '/hd');
  const tmp = P.laneTmp(env, '/t');
  assert.equal(home, '/x/home');
  assert.equal(P.modeFile(home), path.join('/x/home', 'mode.json'));
  assert.equal(P.logDir(home), path.join('/x/home', 'log'));
  assert.equal(P.lockPath(home), path.join('/x/home', 'lane.lock'));
  assert.equal(P.weightsDir(home), path.join('/x/home', 'weights'));
  assert.equal(tmp, '/x/tmp');
  assert.equal(P.entriesDir(tmp), path.join('/x/tmp', 'entries'));
});

test('AC15.1: defaults are <HOME>/.claude-tweaks/lane and <tmpdir>/ct-lane, never CLAUDE_PLUGIN_ROOT', () => {
  const a = P.laneHome({ HOME: '/h', CLAUDE_PLUGIN_ROOT: '/plug' }, '/hd');
  assert.equal(a, path.join('/h', '.claude-tweaks', 'lane'));
  assert.equal(P.laneHome({ USERPROFILE: '/u' }, '/hd'), path.join('/u', '.claude-tweaks', 'lane'));
  assert.equal(P.laneHome({}, '/hd'), path.join('/hd', '.claude-tweaks', 'lane'));
  const t = P.laneTmp({ CLAUDE_PLUGIN_ROOT: '/plug' }, '/t');
  assert.equal(t, path.join('/t', 'ct-lane'));
  assert.ok(!a.includes('/plug') && !t.includes('/plug'));
});

test('Review focus 2: an empty CT_LANE_HOME or CT_LANE_TMP falls back to the default', () => {
  assert.equal(P.laneHome({ CT_LANE_HOME: '', HOME: '/h' }, '/hd'), path.join('/h', '.claude-tweaks', 'lane'));
  assert.equal(P.laneTmp({ CT_LANE_TMP: '' }, '/t'), path.join('/t', 'ct-lane'));
});

test('AC15.2: the entries folder is created through ensureOwnDir naming CT_LANE_TMP', () => {
  const bad = scratchDir('ct-lane-');
  fs.writeFileSync(path.join(bad, 'entries'), 'x');
  assert.throws(() => P.ensureEntriesDir(bad, {}), /set CT_LANE_TMP to a directory this user owns/);
  const tmp = path.join(scratchDir('ct-lane-'), 'fresh');
  const dir = P.ensureEntriesDir(tmp, {});
  assert.equal(dir, path.join(tmp, 'entries'));
  assert.ok(fs.statSync(dir).isDirectory());
  if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
});

test('AC15.2: ensureOwnDir itself names CT_LANE_TMP for a symlinked entries folder', { skip: process.platform === 'win32' }, () => {
  const tmp = scratchDir('ct-lane-');
  const real = scratchDir('ct-lane-real-');
  fs.symlinkSync(real, path.join(tmp, 'entries'));
  assert.throws(() => P.ensureEntriesDir(tmp, {}), /set CT_LANE_TMP to a directory this user owns/);
});

test('tableFile names the table by the first 16 hex characters of sha256(repositoryKey)', () => {
  const want = path.join('/h', 'weights', crypto.createHash('sha256').update('/r/.git').digest('hex').slice(0, 16) + '.json');
  assert.equal(P.tableFile('/h', '/r/.git'), want);
});

test('machine cuts only a trailing .local and reports the given core count', () => {
  assert.deepEqual(P.machine({ hostname: 'mac.local', cores: 10 }), { name: 'mac', capacity: 10 });
  assert.equal(P.machine({ hostname: 'box', cores: 2 }).name, 'box');
  assert.equal(P.machine({ hostname: 'a.local.b', cores: 2 }).name, 'a.local.b');
});

test('withLaneLock creates the home folder and runs fn under the lock', () => {
  const home = path.join(scratchDir('ct-lane-'), 'not', 'yet');
  const out = withLaneLock(home, () => {
    assert.ok(fs.statSync(P.lockPath(home)).isDirectory());
    return 42;
  });
  assert.equal(out, 42);
  assert.throws(() => fs.statSync(P.lockPath(home)), { code: 'ENOENT' });
});

test('withLaneLock throws when the home folder is a file', () => {
  const home = path.join(scratchDir('ct-lane-'), 'file');
  fs.writeFileSync(home, 'x');
  let ran = false;
  assert.throws(() => withLaneLock(home, () => { ran = true; }), (e) => typeof e.code === 'string');
  assert.equal(ran, false);
});

test('withLaneLock refuses a second holder while the first holds it', () => {
  const home = path.join(scratchDir('ct-lane-'), 'h');
  withLaneLock(home, () => {
    assert.throws(() => withLaneLock(home, () => 1, { waitMs: 0 }), { code: 'LOCK_TIMEOUT' });
  });
});
