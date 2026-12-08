'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { lstatType } = require('../../../plugin/bin/lib/path-guard');
const { readLines } = require('../../../plugin/bin/lib/lane/log');
const { modeFile, weightsDir } = require('../../../plugin/bin/lib/lane/paths');
const {
  MODES, LINUX_SWITCH_ALLOWED, REPL_MODE_OFF, ModeUnreadableError, readMode, writeMode, effectiveMode, envOffCause, platformOffCause, holdingPreview,
} = require('../../../plugin/bin/lib/lane/mode');

function paths() {
  const base = scratchDir('lane-mode-');
  return { home: path.join(base, 'home'), tmp: path.join(base, 'tmp') };
}
const T = Date.parse('2026-12-20T10:00:00Z');
function stored(home, mode) {
  writeMode(home, mode, T, { machine: 'mac', previous: 'off' });
}
function rawMode(home, text) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(modeFile(home), text);
}
const eff = (home, env = {}, platform = 'darwin', extra = {}) => effectiveMode({ home, env, platform, ...extra });

test('MODES', () => {
  assert.deepStrictEqual(MODES, ['off', 'recording', 'holding']);
});

test('AC1.1: with no mode file effectiveMode is off with offBecause null', () => {
  const { home } = paths();
  assert.deepStrictEqual(eff(home), { mode: 'off', offBecause: null });
});

test('AC1.2: reading the mode creates nothing under the home or temp lane folder', () => {
  const { home, tmp } = paths();
  assert.deepStrictEqual(readMode(home), { mode: 'off', since: null, setBy: null });
  eff(home);
  holdingPreview({ home, readLimit: () => false });
  assert.strictEqual(lstatType(home).type, 'missing');
  assert.strictEqual(lstatType(tmp).type, 'missing');
});

test('writeMode writes the record and a mode log line', () => {
  const { home } = paths();
  const out = writeMode(home, 'recording', T, { machine: 'mac', previous: 'off' });
  assert.deepStrictEqual(out.logged, { written: true });
  assert.strictEqual(fs.readFileSync(modeFile(home), 'utf8'), '{"v":1,"mode":"recording","since":"2026-12-20T10:00:00.000Z","setBy":"person"}');
  assert.deepStrictEqual(readLines(home, { from: '2026-12-20', to: '2026-12-20' }),
    [{ v: 1, event: 'mode', at: '2026-12-20T10:00:00.000Z', machine: 'mac', mode: 'recording', previous: 'off' }]);
  assert.deepStrictEqual(readMode(home), { mode: 'recording', since: '2026-12-20T10:00:00.000Z', setBy: 'person' });
});

test('AC9.1: CI non-empty reads off with offBecause ci whatever the stored mode', () => {
  const { home } = paths();
  stored(home, 'holding');
  assert.deepStrictEqual(eff(home, { CI: 'true' }), { mode: 'off', offBecause: 'ci' });
});

test('AC9.2: CLAUDE_CODE_REMOTE non-empty reads off with offBecause cloud', () => {
  const { home } = paths();
  stored(home, 'holding');
  assert.deepStrictEqual(eff(home, { CLAUDE_CODE_REMOTE: '1' }), { mode: 'off', offBecause: 'cloud' });
});

test('AC9.3: win32 reads off with offBecause windows', () => {
  const { home } = paths();
  stored(home, 'holding');
  assert.deepStrictEqual(eff(home, {}, 'win32'), { mode: 'off', offBecause: 'windows' });
});

test('AC9.4: a mode.json that is not valid JSON or has an unknown mode reads off with offBecause unreadable', () => {
  for (const text of ['{', '{"v":1,"mode":"sideways"}', '{"v":2,"mode":"recording"}']) {
    const { home } = paths();
    rawMode(home, text);
    assert.deepStrictEqual(eff(home), { mode: 'off', offBecause: 'unreadable' }, text);
  }
});

test('AC9.7: several off-causes resolve environment first', () => {
  const a = paths();
  rawMode(a.home, '{');
  assert.strictEqual(eff(a.home, { CI: 'true' }, 'win32').offBecause, 'ci');
  assert.strictEqual(eff(a.home, { CLAUDE_CODE_REMOTE: '1' }).offBecause, 'cloud');
  assert.strictEqual(eff(a.home, {}, 'win32').offBecause, 'windows');
});

test("AC9.5: CI='' does not make it off", () => {
  const { home } = paths();
  stored(home, 'recording');
  assert.deepStrictEqual(eff(home, { CI: '', CLAUDE_CODE_REMOTE: '' }), { mode: 'recording', offBecause: null });
});

test('AC8.3: linux is allowed (the probe doc records linux pass)', () => {
  const { home } = paths();
  stored(home, 'recording');
  assert.strictEqual(LINUX_SWITCH_ALLOWED, true);
  assert.deepStrictEqual(eff(home, {}, 'linux'), { mode: 'recording', offBecause: null });
});

test('AC9.6: no REPL-mode off case (the probe doc records repl-mode pass)', () => {
  const { home } = paths();
  stored(home, 'recording');
  assert.strictEqual(REPL_MODE_OFF, false);
  assert.deepStrictEqual(eff(home, {}, 'darwin', { replSession: true }), { mode: 'recording', offBecause: null });
});

test('a stored off reads off with offBecause null', () => {
  const { home } = paths();
  stored(home, 'off');
  assert.deepStrictEqual(eff(home), { mode: 'off', offBecause: null });
});

test('AC18.1: readMode throws ModeUnreadableError for invalid JSON, v other than 1 and an unknown mode', () => {
  for (const text of ['{', '', 'null', '[]', '{"v":2,"mode":"recording"}', '{"v":1,"mode":"sideways"}']) {
    const { home } = paths();
    rawMode(home, text);
    assert.throws(() => readMode(home), (e) => e instanceof ModeUnreadableError && e.code === 'MODE_UNREADABLE', text);
  }
});

test('ModeUnreadableError messages name the problem without the path', () => {
  const cases = [
    ['{', /^not valid JSON \(.+\)$/],
    ['[]', /^not a JSON object$/],
    ['{"v":2,"mode":"off"}', /^v is 2, not 1$/],
    ['{"v":1,"mode":"sideways"}', /^unknown mode "sideways"$/],
  ];
  for (const [text, re] of cases) {
    const { home } = paths();
    rawMode(home, text);
    assert.throws(() => readMode(home), (e) => e instanceof ModeUnreadableError && re.test(e.message) && !e.message.includes(home), text);
  }
});

test('readMode throws ModeUnreadableError when since is missing or not a date', () => {
  for (const since of [undefined, null, 5, '5', 'yesterday-ish', '2026-13-45T00:00:00Z']) {
    const { home } = paths();
    rawMode(home, JSON.stringify({ v: 1, mode: 'recording', since, setBy: 'person' }));
    assert.throws(() => readMode(home), (e) => e instanceof ModeUnreadableError && /is not a date$/.test(e.message), String(since));
  }
});

test('a mode.json that is a directory is rethrown by readMode and unreadable for effectiveMode', () => {
  const { home } = paths();
  fs.mkdirSync(modeFile(home), { recursive: true });
  assert.throws(() => readMode(home), (e) => !(e instanceof ModeUnreadableError) && e.code === 'EISDIR');
  assert.deepStrictEqual(eff(home), { mode: 'off', offBecause: 'unreadable' });
});

test('AC19.1: the holding preview lists repositories without a limit and leaves out keys not ending in .git', () => {
  const { home } = paths();
  fs.mkdirSync(weightsDir(home), { recursive: true });
  const put = (file, repository, key) => fs.writeFileSync(path.join(weightsDir(home), file),
    JSON.stringify({ v: 1, repositoryKey: key, repository, rows: {} }));
  put('a.json', 'claude-tweaks', '/r/claude-tweaks/.git');
  put('b.json', 'dispatch', '/r/dispatch/.git');
  put('c.json', 'terminal-config', '/r/terminal-config/.git');
  put('d.json', 'limited', '/r/limited/.git');
  put('e.json', 'bare', '/r/bare.git');
  put('f.json', 'gone', '/r/gone/.git');
  fs.writeFileSync(path.join(weightsDir(home), 'junk.json'), '{');
  fs.writeFileSync(path.join(weightsDir(home), 'v2.json'), JSON.stringify({ v: 2, repositoryKey: '/r/v2/.git', repository: 'v2' }));
  const calls = [];
  const readLimit = (dir) => {
    calls.push(dir);
    if (dir === '/r/limited') return true;
    if (dir === '/r/gone') throw new Error('no such repo');
    return false;
  };
  assert.deepStrictEqual(holdingPreview({ home, readLimit }),
    { noLimit: ['claude-tweaks', 'dispatch', 'terminal-config'], notChecked: ['bare', 'gone'] });
  assert.ok(calls.includes('/r/claude-tweaks'));
  assert.ok(!calls.some((c) => c.includes('bare')));
});

test('holdingPreview lists a repository name shared by two tables once', () => {
  const { home } = paths();
  fs.mkdirSync(weightsDir(home), { recursive: true });
  for (const [file, key] of [['a.json', '/r/one/app/.git'], ['b.json', '/r/two/app/.git']]) {
    fs.writeFileSync(path.join(weightsDir(home), file), JSON.stringify({ v: 1, repositoryKey: key, repository: 'app', rows: {} }));
  }
  assert.deepStrictEqual(holdingPreview({ home, readLimit: () => false }), { noLimit: ['app'], notChecked: [] });
});

test('holdingPreview with no weights folder is empty and creates nothing', () => {
  const { home } = paths();
  assert.deepStrictEqual(holdingPreview({ home, readLimit: () => false }), { noLimit: [], notChecked: [] });
  assert.strictEqual(lstatType(home).type, 'missing');
});

test('envOffCause: precedence order, null when nothing forces off', () => {
  assert.strictEqual(envOffCause({ env: { CI: '1' }, platform: 'win32' }), 'ci');
  assert.strictEqual(envOffCause({ env: { CLAUDE_CODE_REMOTE: '1' }, platform: 'win32' }), 'cloud');
  assert.strictEqual(envOffCause({ env: { CI: '' }, platform: 'win32' }), 'windows');
  assert.strictEqual(envOffCause({ env: {}, platform: 'darwin' }), null);
});

test('platformOffCause: windows always, linux only when not allowed, null elsewhere', () => {
  assert.strictEqual(platformOffCause('linux', { linuxAllowed: false }), 'linux');
  assert.strictEqual(platformOffCause('win32', { linuxAllowed: false }), 'windows');
  assert.strictEqual(platformOffCause('darwin', { linuxAllowed: false }), null);
  assert.strictEqual(platformOffCause('linux'), null);
});

test('envOffCause returns repl for a REPL session when the repl toggle is on, and linux when not allowed', () => {
  assert.strictEqual(envOffCause({ env: {}, platform: 'darwin', replSession: true }, { replModeOff: true }), 'repl');
  assert.strictEqual(envOffCause({ env: {}, platform: 'darwin', replSession: false }, { replModeOff: true }), null);
  assert.strictEqual(envOffCause({ env: {}, platform: 'linux' }, { linuxAllowed: false }), 'linux');
});
