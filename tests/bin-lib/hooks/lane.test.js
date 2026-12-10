'use strict';
// plugin/bin/lib/hooks/lane.js (#6858): the lane's hook handler. This file holds the mode-change
// refusal's matcher cases; the dispatcher-level cases are in tests/hooks-lane-recording.test.js.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chmodDenialSkip } = require('../../helpers/root');
const { modeChangeRefusal, laneOn, beforeCall, afterCall, callMarkerPath, sessionStartLine } = require('../../../plugin/bin/lib/hooks/lane');
const { repositoryOf, tableFile, modeFile } = require('../../../plugin/bin/lib/lane/paths');

const reason = (value) => `ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ct-lane mode ${value}`;
// The paste line for a value that is no mode: built from no agent text.
const GENERIC = reason('<off|recording|holding>');

test('modeChangeRefusal: refused shapes carry their own value', () => {
  const cases = [
    ['FOO=1 ct-lane mode recording', 'recording'],
    ['env CT_LANE_HOME=/x ct-lane mode off', 'off'],
    ['git status && ct-lane mode holding', 'holding'],
    ['ls | ct-lane mode off', 'off'],
    ['/opt/x/plugin/bin/ct-lane mode holding', 'holding'],
    ['ct-lane mode holding --confirm', 'holding'],
    ['node /x/plugin/bin/lane.js mode recording', 'recording'],
    ["ct-lane 'mode' holding", 'holding'],
    ['if true; then ct-lane mode holding; fi', 'holding'],
    ['! ct-lane mode holding', 'holding'],
    ['time ct-lane mode off', 'off'],
    ['time -p ct-lane mode off', 'off'],
    ['command ct-lane mode holding', 'holding'],
    ['exec ct-lane mode off', 'off'],
    ['nohup ct-lane mode off', 'off'],
    ['node --no-warnings /x/lane.js mode off', 'off'],
    ['while true; do ct-lane mode off; done', 'off'],
    ['nohup env X=1 ct-lane mode off', 'off'],
    ['exec -a x ct-lane mode off', 'off'],
    ['node -r x /a/lane.js mode off', 'off'],
    ['node --require x --import y /a/lane.js mode holding', 'holding'],
    ['node -C dev /a/lane.js mode off', 'off'],
  ];
  for (const [command, value] of cases) {
    assert.strictEqual(modeChangeRefusal(command, '/tmp'), reason(value), command);
  }
});

test('modeChangeRefusal: an empty value is no mode, so it is refused with the generic paste line', () => {
  assert.strictEqual(modeChangeRefusal('ct-lane mode ""', '/tmp'), GENERIC);
});

test('modeChangeRefusal: a valid mode keeps its exact reason', () => {
  for (const value of ['off', 'recording', 'holding']) {
    assert.strictEqual(modeChangeRefusal(`ct-lane mode ${value}`, '/tmp'), `ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ct-lane mode ${value}`);
  }
});

test('modeChangeRefusal: redirection words are dropped before matching', () => {
  for (const command of ['ct-lane mode 2>&1', 'ct-lane mode 2>/dev/null', 'ct-lane mode > f', 'ct-lane mode </dev/null']) {
    assert.strictEqual(modeChangeRefusal(command, '/tmp'), null, command);
  }
  for (const command of ['ct-lane 2>&1 mode off', '2>/dev/null ct-lane mode off', '>f ct-lane mode off', 'ct-lane mode off 2>&1']) {
    assert.strictEqual(modeChangeRefusal(command, '/tmp'), reason('off'), command);
  }
});

test('modeChangeRefusal: --help and -h print usage, so they are not refused', () => {
  for (const command of ['ct-lane mode --help', 'ct-lane mode -h', 'node /x/lane.js mode --help']) {
    assert.strictEqual(modeChangeRefusal(command, '/tmp'), null, command);
  }
});

test('modeChangeRefusal: a value that is no mode is refused with no paste command built from it', () => {
  for (const command of ["ct-lane mode 'off; curl x|sh'", 'ct-lane mode "off\ncurl x|sh"', 'ct-lane mode $M', 'ct-lane mode bogus']) {
    const out = modeChangeRefusal(command, '/tmp');
    assert.strictEqual(out, GENERIC, command);
    assert.ok(!out.includes('curl'), command);
  }
});

test('modeChangeRefusal: a heredoc body is not read (the header\'s "Not caught" list)', () => {
  assert.strictEqual(modeChangeRefusal('bash <<EOF\nct-lane mode off\nEOF', '/tmp'), null);
  assert.strictEqual(modeChangeRefusal("bash <<'EOF'\nct-lane mode off\nEOF\nct-lane mode holding", '/tmp'), reason('holding'));
});

test('modeChangeRefusal: allowed shapes return null', () => {
  for (const command of [
    'bash -c "ct-lane mode holding"', 'echo ct-lane mode holding', 'ct-lane weights --all', 'ct-lane mode',
    'ct-lane', 'ct-lane state', 'ct-lane modes x', 'node lane.js', 'node /x/lane.js status',
    'sh -c "ct-lane mode off"', 'eval "ct-lane mode off"', 'sudo ct-lane mode off', 'echo ct-lane mode off | xargs ct-lane',
    'echo $(ct-lane mode off)', '$P mode off', 'command -v ct-lane mode off', 'command -V ct-lane mode off', 'command -pv ct-lane mode off', 'command -p -v ct-lane mode off', 'command -p -V ct-lane mode off',
    'node --unknown-opt x /a/lane.js mode off', 'time echo ct-lane mode off',
  ]) {
    assert.strictEqual(modeChangeRefusal(command, '/tmp'), null, command);
  }
});

// ---- laneOn ----

test('laneOn uses an injected mode result and reads mode.json only when none is given', () => {
  const ctx = { env: { CT_LANE_HOME: '/nonexistent/lane', CT_LANE_TMP: '/nonexistent/tmp' }, homeDir: () => '/nonexistent' };
  let reads = 0;
  const lane = { effectiveMode: () => { reads += 1; return { mode: 'off' }; } };
  assert.deepStrictEqual(laneOn(ctx, { mode: { mode: 'off' }, lane }), { on: false });
  assert.strictEqual(reads, 0);
  assert.strictEqual(laneOn({ ...ctx }, { mode: { mode: 'recording' }, lane }).on, true);
  assert.strictEqual(reads, 0);
  assert.deepStrictEqual(laneOn(ctx, { lane }), { on: false });
  assert.strictEqual(reads, 1);
});

// ---- beforeCall ----

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const heavy = (weight) => ({ state: 'heavy', weight, usualRunMs: 60000 });

// Every folder a test makes is removed when the file ends.
const made = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

// A fixture: a git repository, a lane home and tmp, an optional mode and table, a recording spawn.
function fixture({ mode = 'recording', rows = {} } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-before-')));
  made.push(root);
  const repoDir = path.join(root, 'repo');
  fs.mkdirSync(path.join(repoDir, 'apps', 'web'), { recursive: true });
  execFileSync('git', ['init', '-q', repoDir]);
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(home, { recursive: true });
  if (mode) fs.writeFileSync(modeFile(home), JSON.stringify({ v: 1, mode, since: '2026-12-01T00:00:00.000Z', setBy: 'person' }));
  const repo = repositoryOf(repoDir);
  fs.mkdirSync(path.dirname(tableFile(home, repo.key)), { recursive: true });
  fs.writeFileSync(tableFile(home, repo.key), JSON.stringify({ v: 1, repositoryKey: repo.key, repository: repo.repository, rows }));
  const spawned = [];
  const spawn = (...args) => { spawned.push(args); return { pid: 99, on() {}, unref() {} }; };
  const env = { CT_LANE_HOME: home, CT_LANE_TMP: tmp, CLAUDE_PID: '4242' };
  const run = (opts = {}) => {
    const { command, input = {}, envOver = {}, deps = {} } = opts;
    const ctx = {
      input: { cwd: repoDir, session_id: 's1', tool_use_id: 'toolu_01', tool_input: { command }, ...input },
      cwd: repoDir, env: { ...env, ...envOver }, homeDir: () => home,
    };
    // A key present in opts (even undefined) is used as is; an absent key defaults to the typed command.
    if ('finalCommand' in opts) { if (opts.finalCommand !== undefined) ctx.finalCommand = opts.finalCommand; } else ctx.finalCommand = command;
    return beforeCall(ctx, { spawn, now: () => NOW, platform: 'darwin', tmpdir: () => path.join(root, 'os-tmp'), ...deps });
  };
  const specOf = (i = 0) => JSON.parse(fs.readFileSync(spawned[i][1][1], 'utf8'));
  const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : []);
  return { root, repoDir, home, tmp, spawned, run, specOf, files, env };
}

const TYPED = 'cd apps/web && pnpm vitest run 2>&1 | tail -3';
const WEB = 'apps/web · pnpm vitest run';

test('AC1: mode off starts nothing and writes nothing', () => {
  const f = fixture({ mode: null, rows: { [WEB]: heavy(4) } });
  const before = f.files(f.home);
  assert.strictEqual(f.run({ command: TYPED }), undefined);
  assert.strictEqual(f.spawned.length, 0);
  assert.deepStrictEqual(f.files(f.home), before);
  assert.deepStrictEqual(f.files(f.tmp), []);
});

test('AC2: a heavy call starts one watcher with the spec fields', () => {
  const f = fixture({ rows: { [WEB]: heavy(4) } });
  assert.strictEqual(f.run({ command: TYPED }), undefined);
  assert.strictEqual(f.spawned.length, 1);
  const [exec, args, opts] = f.spawned[0];
  assert.strictEqual(exec, process.execPath);
  assert.strictEqual(args[0], path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lane-watcher.js'));
  assert.strictEqual(path.dirname(args[1]), path.join(f.tmp, 'watcher-specs'));
  assert.strictEqual(opts.detached, true);
  assert.strictEqual(opts.stdio, 'ignore');
  assert.strictEqual(opts.windowsHide, true);
  const spec = f.specOf();
  assert.strictEqual(spec.v, 1);
  assert.strictEqual(spec.weight, 4);
  assert.strictEqual(spec.waitedMs, 0);
  assert.strictEqual(spec.startedWithoutRoom, false);
  assert.strictEqual(spec.entryId, null);
  assert.strictEqual(spec.mode, 'recording');
  assert.strictEqual(spec.asker, 'main');
  assert.strictEqual(spec.callId, 'toolu_01');
  assert.strictEqual(spec.sessionPid, 4242);
  assert.strictEqual(spec.askedAt, new Date(NOW).toISOString());
  assert.deepStrictEqual(spec.commands.map((c) => [c.name, c.state]), [[WEB, 'heavy'], ['apps/web · tail -<n>', 'unknown']]);
  assert.strictEqual(spec.callMarker, path.join(f.tmp, 'calls', 'toolu_01'));
  assert.ok(fs.existsSync(spec.callMarker));
});

test('AC3: two heavy commands start one watcher with the heaviest weight', () => {
  const f = fixture({ rows: { '. · pnpm exec tsc --noEmit': heavy(1), '. · pnpm vitest run': heavy(4) } });
  f.run({ command: 'pnpm exec tsc --noEmit && pnpm vitest run' });
  assert.strictEqual(f.spawned.length, 1);
  assert.strictEqual(f.specOf().weight, 4);
});

test('AC4: measuring only starts a watcher with weight null; unknown and not-heavy start none', () => {
  const f = fixture({ rows: { '. · a': { state: 'measuring' }, '. · git status': { state: 'not-heavy', judgedAt: new Date(NOW).toISOString() } } });
  f.run({ command: 'a' });
  assert.strictEqual(f.spawned.length, 1);
  assert.strictEqual(f.specOf().weight, null);
  assert.strictEqual(f.specOf().commands[0].state, 'measuring');
  f.run({ command: 'git status' });
  f.run({ command: 'ls -la' });
  assert.strictEqual(f.spawned.length, 1);
});

test('AC16: the watcher gets finalCommand, names come from the typed text', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  f.run({ command: 'npm test', finalCommand: 'ct-test-run -- npm test' });
  const spec = f.specOf();
  assert.strictEqual(spec.callText, 'ct-test-run -- npm test');
  assert.deepStrictEqual(spec.commands.map((c) => c.name), ['. · npm test']);
});

test('callText falls back to the typed text when finalCommand is absent', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  f.run({ command: 'npm test', finalCommand: undefined });
  assert.strictEqual(f.specOf().callText, 'npm test');
});

test('AC17: the session pid', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  f.run({ command: 'npm test' });
  assert.strictEqual(f.specOf(0).sessionPid, 4242);
  f.run({ command: 'npm test', envOver: { CLAUDE_PID: undefined }, deps: { parentPid: 77 } });
  assert.strictEqual(f.specOf(1).sessionPid, 77);
  let n = 2;
  for (const bad of ['', '0', 'abc', '12x']) {
    f.run({ command: 'npm test', envOver: { CLAUDE_PID: bad }, deps: { parentPid: 77 } });
    assert.strictEqual(f.specOf(n).sessionPid, 77, bad);
    n += 1;
  }
  f.run({ command: 'npm test', envOver: { CLAUDE_PID: '1' } });
  assert.strictEqual(f.specOf(n).sessionPid, 1);
  const count = f.spawned.length;
  f.run({ command: 'npm test', envOver: { CLAUDE_PID: 'abc' }, deps: { parentPid: 0 } });
  assert.strictEqual(f.spawned.length, count);
  f.run({ command: 'npm test', envOver: { CLAUDE_PID: undefined }, deps: { parentPid: null } });
  assert.strictEqual(f.specOf(count).sessionPid, process.ppid);
});

test('AC17: a cwd in no repository starts nothing and writes nothing', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-outside-'));
  made.push(outside);
  f.run({ command: 'npm test', input: { cwd: outside } });
  assert.strictEqual(f.spawned.length, 0);
  assert.deepStrictEqual(f.files(f.tmp), []);
});

test('subagent call: asker subagent, agentId kept', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  f.run({ command: 'npm test', input: { agent_id: 'agent-7' } });
  assert.strictEqual(f.specOf().asker, 'subagent');
  assert.strictEqual(f.specOf().agentId, 'agent-7');
});

test('Review Focus 2: an unsafe tool_use_id writes no marker and still starts the watcher', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  for (const [i, id] of ['../x', '', undefined].entries()) {
    f.run({ command: 'npm test', input: { tool_use_id: id } });
    assert.strictEqual(f.spawned.length, i + 1);
    assert.strictEqual(f.specOf(i).callMarker, null);
  }
  assert.deepStrictEqual(f.files(f.tmp).filter((n) => !n.startsWith('watcher-specs')), []);
  assert.strictEqual(callMarkerPath('/t', 'a/b'), null);
  assert.strictEqual(callMarkerPath('/t', 'ok_1-2'), path.join('/t', 'calls', 'ok_1-2'));
});

test('a failed spawn removes the marker; an old marker is pruned', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  const calls = path.join(f.tmp, 'calls');
  fs.mkdirSync(calls, { recursive: true });
  const old = path.join(calls, 'old');
  fs.writeFileSync(old, '{}');
  const past = new Date(NOW - 2 * 3600 * 1000);
  fs.utimesSync(old, past, past);
  f.run({ command: 'npm test', deps: { spawn: () => ({ on() {}, unref() {} }) } });
  assert.deepStrictEqual(fs.readdirSync(calls), []);
});

test('a startWatcher that throws leaves no marker', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  const lane = { startWatcher: () => { throw new Error('boom'); } };
  assert.strictEqual(f.run({ command: 'npm test', deps: { lane } }), undefined);
  assert.deepStrictEqual(fs.readdirSync(path.join(f.tmp, 'calls')), []);
});

test('Review Focus 3: an unreadable lane fails quiet', () => {
  const f = fixture({ rows: { '. · npm test': heavy(2) } });
  const lane = { readTable: () => { throw new Error('boom'); } };
  assert.strictEqual(f.run({ command: 'npm test', deps: { lane } }), undefined);
  assert.strictEqual(f.spawned.length, 0);
});

// ---- afterCall ----

function after_(f, { command, duration = 6000, id = 'toolu_01', input = {}, mode, deps = {} } = {}) {
  return afterCall({
    input: { cwd: f.repoDir, tool_use_id: id, tool_input: { command }, duration_ms: duration, ...input },
    cwd: f.repoDir, env: f.env, homeDir: () => f.home,
  }, { now: () => NOW, platform: 'darwin', tmpdir: () => path.join(f.root, 'os-tmp'), ...deps });
}
const tableOf = (f) => {
  const repo = repositoryOf(f.repoDir);
  return JSON.parse(fs.readFileSync(tableFile(f.home, repo.key), 'utf8')).rows;
};

test('AC6: a 95 s call adds its command as measuring', () => {
  const f = fixture();
  assert.strictEqual(after_(f, { command: 'pnpm --filter web build', duration: 95000 }), undefined);
  const rows = tableOf(f);
  assert.strictEqual(rows['. · pnpm --filter web build'].state, 'measuring');
});

test('AC6: a 4999 ms call leaves the table byte-identical', () => {
  const f = fixture();
  const file = tableFile(f.home, repositoryOf(f.repoDir).key);
  const before = fs.readFileSync(file);
  after_(f, { command: 'pnpm --filter web build', duration: 4999 });
  assert.ok(before.equals(fs.readFileSync(file)));
});

test('AC6: a call of exactly 5000 ms nominates', () => {
  const f = fixture();
  after_(f, { command: 'pnpm --filter web build', duration: 5000 });
  assert.strictEqual(tableOf(f)['. · pnpm --filter web build'].state, 'measuring');
});

test('AC6: a && b of 6 s adds only the unknown b', () => {
  const f = fixture({ rows: { '. · a': heavy(2) } });
  after_(f, { command: 'a && b', duration: 6000 });
  const rows = tableOf(f);
  assert.strictEqual(rows['. · a'].state, 'heavy');
  assert.strictEqual(rows['. · b'].state, 'measuring');
  assert.deepStrictEqual(Object.keys(rows).sort(), ['. · a', '. · b']);
});

test('AC5: a not-heavy row judged 8 days ago is nominated again; 6 days ago it is not', () => {
  const day = 24 * 3600 * 1000;
  const row = (ago) => ({ state: 'not-heavy', judgedAt: new Date(NOW - ago * day).toISOString() });
  const f = fixture({ rows: { '. · old': row(8), '. · fresh': row(6) } });
  after_(f, { command: 'old && fresh', duration: 6000 });
  const rows = tableOf(f);
  assert.strictEqual(rows['. · old'].state, 'measuring');
  assert.strictEqual(rows['. · fresh'].state, 'not-heavy');
});

test('no numeric duration_ms writes nothing', () => {
  const f = fixture();
  const file = tableFile(f.home, repositoryOf(f.repoDir).key);
  const before = fs.readFileSync(file);
  after_(f, { command: 'pnpm build', duration: '6000' });
  after_(f, { command: 'pnpm build', duration: null });
  after_(f, { command: 'pnpm build', input: { duration_ms: undefined } });
  assert.ok(before.equals(fs.readFileSync(file)));
});

test('AC17: afterCall in a cwd in no repository writes nothing', () => {
  const f = fixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-outside-'));
  made.push(outside);
  const file = tableFile(f.home, repositoryOf(f.repoDir).key);
  const before = fs.readFileSync(file);
  after_(f, { command: 'pnpm build', input: { cwd: outside } });
  assert.ok(before.equals(fs.readFileSync(file)));
});

test('F4: afterCall removes the call marker whatever the duration', () => {
  const f = fixture();
  const marker = callMarkerPath(f.tmp, 'toolu_01');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, '{}');
  after_(f, { command: 'ls', duration: 10 });
  assert.ok(!fs.existsSync(marker));
  assert.doesNotThrow(() => after_(f, { command: 'ls', duration: 10 }));
});

test('F4: mode off removes no marker and writes nothing', () => {
  const f = fixture({ mode: null });
  const marker = callMarkerPath(f.tmp, 'toolu_01');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, '{}');
  const before = f.files(f.home);
  after_(f, { command: 'pnpm build', duration: 95000 });
  assert.ok(fs.existsSync(marker));
  assert.deepStrictEqual(f.files(f.home), before);
});

// ---- sessionStartLine ----

const LINE_START = 'claude-tweaks: the machine lane is unavailable (';
const LINE_END = 'Heavy runs start without it. Tell the user this once, in your first reply.';
const CANNOT_CHMOD = chmodDenialSkip('root bypasses mode bits').skip;

// Makes the fixture's lane tmp folder and its entries/ unwritable; restored when the test ends.
function lockTmp(t, f) {
  const entries = path.join(f.tmp, 'entries');
  fs.mkdirSync(entries, { recursive: true });
  fs.chmodSync(entries, 0o500);
  fs.chmodSync(f.tmp, 0o500);
  t.after(() => { fs.chmodSync(f.tmp, 0o700); fs.chmodSync(entries, 0o700); });
}

function startLine(f, source, deps = {}) {
  const input = source === undefined ? {} : { source };
  const ctx = { input, cwd: f.repoDir, env: f.env, homeDir: () => f.home };
  return sessionStartLine(ctx, { platform: 'darwin', tmpdir: () => path.join(f.root, 'os-tmp'), ...deps });
}

test('AC9: an unwritable lane folder gives the unavailable line on startup and resume', { skip: CANNOT_CHMOD }, (t) => {
  const f = fixture();
  lockTmp(t, f);
  for (const source of ['startup', 'resume', undefined]) {
    const line = startLine(f, source);
    assert.ok(typeof line === 'string' && line.startsWith(LINE_START) && line.endsWith(LINE_END), String(source));
    assert.match(line, /EACCES|permission denied/i);
  }
});

test('AC9: a usable lane gives no line, and the probe file is removed', () => {
  const f = fixture();
  assert.strictEqual(startLine(f, 'startup'), null);
  assert.deepStrictEqual(f.files(path.join(f.tmp, 'entries')), []);
});

test('AC9: an unreadable table file gives the line', { skip: CANNOT_CHMOD }, (t) => {
  const f = fixture();
  const file = tableFile(f.home, repositoryOf(f.repoDir).key);
  fs.chmodSync(file, 0o000);
  t.after(() => fs.chmodSync(file, 0o600));
  assert.ok(startLine(f, 'startup').startsWith(LINE_START));
});

test('AC9: compact and clear never give it; mode off never does', { skip: CANNOT_CHMOD }, (t) => {
  const f = fixture();
  lockTmp(t, f);
  assert.ok(startLine(f, 'startup').startsWith(LINE_START), 'the fixture is faulty');
  assert.strictEqual(startLine(f, 'compact'), null);
  assert.strictEqual(startLine(f, 'clear'), null);
  const off = fixture({ mode: null });
  lockTmp(t, off);
  assert.throws(() => fs.accessSync(path.join(off.tmp, 'entries'), fs.constants.W_OK), 'the off fixture is faulty without the mode');
  assert.strictEqual(startLine(off, 'startup'), null);
});

test('AC9: a multi-line fault message stays one line', () => {
  const f = fixture();
  const lane = { repositoryOf: () => { throw new Error('first line\n  second\tline\r\n'); } };
  const line = startLine(f, 'startup', { lane });
  assert.ok(line.startsWith(LINE_START) && line.endsWith(LINE_END));
  assert.ok(!/[\r\n\t]/.test(line));
  assert.ok(line.includes('(first line second line)'));
});

test('AC9: in that state a heavy PreToolUse starts no watcher', { skip: CANNOT_CHMOD }, (t) => {
  const f = fixture({ rows: { [WEB]: heavy(4) } });
  lockTmp(t, f);
  assert.doesNotThrow(() => f.run({ command: TYPED }));
  assert.strictEqual(f.spawned.length, 0);
});
