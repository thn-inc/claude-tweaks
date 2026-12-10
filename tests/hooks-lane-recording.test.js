'use strict';
// The machine lane's hook handler through the dispatcher (#6858): hooks.js's pre-tool-use event, in-process.
// The matcher's own cases are in tests/bin-lib/hooks/lane.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { runHookCli, hookEnv, HOOKS } = require('./helpers/hook-event');
const { gitRepo, harnessWorktreeOf } = require('./helpers/git-fixtures');
const ctxLib = require('../plugin/bin/lib/hooks/context');
const { fixtureHomeEnv } = require('./helpers/fixture-home');
const fs = require('fs');
const { execFileSync, spawn, spawnSync } = require('child_process');
const { writeMode } = require('../plugin/bin/lib/lane/mode');
const { repositoryOf, tableFile } = require('../plugin/bin/lib/lane/paths');
const { commandsOf } = require('../plugin/bin/lib/lane/names');
const preToolUseHook = require('../plugin/bin/lib/hooks/pre-tool-use');

// The lane is off on Windows by design, so a test that needs the mode on cannot pass there.
const NEEDS_LANE = { skip: process.platform === 'win32' && 'the lane is off on Windows by design' };

const preToolUse = (cwd, env, command) => runHookCli(['pre-tool-use'], {
  cwd, env,
  input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd, session_id: 's1' }),
});

test('AC8: the mode change is denied in every mode, exit 0', async () => {
  const cwd = scratchDir('ct-lane-cwd-');
  for (const mode of ['off', 'recording', 'holding']) {
    const laneHome = path.join(scratchDir('ct-lane-home-'), 'lane');
    writeMode(laneHome, mode, Date.now(), { machine: 'x', previous: 'off' });
    const env = hookEnv({ ...fixtureHomeEnv(cwd, {}), CT_LANE_HOME: laneHome, CI: '', CLAUDE_CODE_REMOTE: '' });

    const denied = await preToolUse(cwd, env, 'ct-lane mode holding');
    assert.strictEqual(denied.code, 0, mode);
    const out = JSON.parse(denied.stdout);
    assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny', mode);
    assert.ok(out.hookSpecificOutput.permissionDecisionReason.endsWith('! ct-lane mode holding'), mode);

    const allowed = await preToolUse(cwd, env, 'ct-lane state');
    assert.strictEqual(allowed.code, 0, mode);
    assert.ok(!allowed.stdout.includes('permissionDecision'), `${mode}: ${allowed.stdout}`);
  }
});

// ---- the lane on the full path (Task 6) ----

const bashCtx = (command, extra = {}) => ({
  input: { tool_name: 'Bash', tool_input: { command }, cwd: '/tmp', session_id: 's1', tool_use_id: 'toolu_01' },
  cwd: '/tmp', env: hookEnv({ CI: '', CLAUDE_CODE_REMOTE: '' }), homeDir: () => '/tmp', ...extra,
});

test('AC16: pre-tool-use hands the routed text as finalCommand', () => {
  const seen = [];
  const lane = { beforeCall: (ctx) => { seen.push(ctx.finalCommand); } };
  const testRoute = { routeBash: () => ({ action: 'route', command: 'ct-test-run -- npm test' }) };
  const out = preToolUseHook.run(bashCtx('npm test'), { laneHandler: lane, testRoute });
  assert.deepStrictEqual(seen, ['ct-test-run -- npm test']);
  assert.strictEqual(out.json.hookSpecificOutput.updatedInput.command, 'ct-test-run -- npm test');
});

test('pre-tool-use hands the typed text as finalCommand when nothing rewrote it', () => {
  const seen = [];
  const lane = { beforeCall: (ctx) => { seen.push(ctx.finalCommand); } };
  preToolUseHook.run(bashCtx('echo hi'), { laneHandler: lane, testRoute: { routeBash: () => null } });
  assert.deepStrictEqual(seen, ['echo hi']);
});

test('a denied call never reaches beforeCall', () => {
  const seen = [];
  const lane = { beforeCall: () => { seen.push(1); } };
  const testRoute = { routeBash: () => ({ action: 'refuse', message: 'no' }) };
  const out = preToolUseHook.run(bashCtx('npm test'), { laneHandler: lane, testRoute });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.deepStrictEqual(seen, []);
});

test('a lane fault never breaks the call', () => {
  const testRoute = { routeBash: () => null };
  const faulty = preToolUseHook.run(bashCtx('echo hi'), { laneHandler: { beforeCall: () => { throw new Error('boom'); } }, testRoute });
  const quiet = preToolUseHook.run(bashCtx('echo hi'), { laneHandler: { beforeCall: () => undefined }, testRoute });
  assert.deepStrictEqual(faulty, quiet);
});

// A recording-mode lane home, a git repository to run in, and the repository's table file path.
// `worktree` runs in a harness worktree of a main checkout (what the refusal logging needs); `rows` seeds the table.
function laneRepo({ worktree = false, rows = null } = {}) {
  let main = null;
  let cwd;
  if (worktree) {
    main = gitRepo();
    cwd = fs.realpathSync(harnessWorktreeOf(main));
  } else {
    cwd = fs.realpathSync(scratchDir('ct-lane-repo-'));
    execFileSync('git', ['init', '-q', cwd]);
  }
  const laneHome = path.join(scratchDir('ct-lane-home-'), 'lane');
  writeMode(laneHome, 'recording', Date.now(), { machine: 'x', previous: 'off' });
  const env = hookEnv({ ...fixtureHomeEnv(cwd, {}), CT_LANE_HOME: laneHome, CT_LANE_TMP: path.join(scratchDir('ct-lane-tmp-'), 'lane'), CI: '', CLAUDE_CODE_REMOTE: '' });
  const tmp = env.CT_LANE_TMP;
  if (rows) {
    const repo = repositoryOf(cwd);
    fs.mkdirSync(path.dirname(tableFile(laneHome, repo.key)), { recursive: true });
    fs.writeFileSync(tableFile(laneHome, repo.key), JSON.stringify({ v: 1, repositoryKey: repo.key, repository: repo.repository, rows: rows(cwd) }));
  }
  const rowsOf = () => {
    const file = tableFile(laneHome, repositoryOf(cwd).key);
    return fs.existsSync(file) ? Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).rows || {}) : [];
  };
  return { cwd, env, rowsOf, main, tmp, laneHome };
}

const REFUSAL = (wt) => `This session is isolated in the worktree ${wt}, but this command runs sed with a value computed at runtime (the variable d) where an option may stand in a plain command, so what it runs cannot be shown not to be git. Refusing to run it — a worktree-isolated session's git operations must target its own worktree. Run the plain command from ${wt}.`;

test('AC7: a failed 6 s call nominates; the refusal logging is unchanged', NEEDS_LANE, async () => {
  const { cwd, env, rowsOf, main } = laneRepo({ worktree: true });
  assert.deepStrictEqual(rowsOf(), []);
  const res = await runHookCli(['post-tool-use-failure'], {
    cwd, env,
    input: JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'pnpm build' }, error: REFUSAL(cwd), duration_ms: 6000, cwd, session_id: 's1', tool_use_id: 'toolu_01', is_interrupt: false }),
  });
  assert.strictEqual(res.code, 0);
  assert.strictEqual(rowsOf().length, 1);
  // The same call with the lane off prints the same: the lane adds no output.
  const off = laneRepo({ worktree: true });
  fs.rmSync(path.join(off.laneHome, 'mode.json'));
  const offRes = await runHookCli(['post-tool-use-failure'], {
    cwd: off.cwd, env: off.env,
    input: JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'pnpm build' }, error: REFUSAL(off.cwd), duration_ms: 6000, cwd: off.cwd, session_id: 's1', tool_use_id: 'toolu_01', is_interrupt: false }),
  });
  assert.strictEqual(res.stdout, offRes.stdout);
  const dirs = fs.readdirSync(path.join(main, '.claude-tweaks', 'pipelines')).filter((n) => n.endsWith('-adhoc-standalone'));
  assert.strictEqual(dirs.length, 1);
  const refusals = ctxLib.readEventLines(path.join(main, '.claude-tweaks', 'pipelines', dirs[0])).filter((e) => e.type === 'wd-guard-refusal');
  assert.strictEqual(refusals.length, 1);
});

test('post-tool-use full path nominates once', NEEDS_LANE, async () => {
  const { cwd, env, rowsOf } = laneRepo();
  assert.deepStrictEqual(rowsOf(), []);
  const res = await runHookCli(['post-tool-use'], {
    cwd, env,
    input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git status' }, tool_response: {}, duration_ms: 6000, cwd, session_id: 's1', tool_use_id: 'toolu_02' }),
  });
  assert.strictEqual(res.code, 0);
  assert.strictEqual(res.stdout, '');
  assert.strictEqual(rowsOf().length, 1);
});

test('the dispatcher hands the lane its real ctx: a measuring command reaches the watcher spawn', NEEDS_LANE, async () => {
  const typed = 'pnpm build';
  const { cwd, env, tmp } = laneRepo({ rows: (dir) => ({ [commandsOf(typed, { cwd: dir, worktreeRoot: dir })[0].name]: { state: 'measuring' } }) });
  // The dispatcher's own ctx.spawn is the seam: a fake here means no real watcher starts, so nothing needs cleaning up.
  const spawned = [];
  const spawnFake = (...args) => { spawned.push(args); return { pid: 99, on() {}, unref() {} }; };
  const res = await runHookCli(['pre-tool-use'], {
    cwd, env: { ...env, CLAUDE_PID: String(process.pid) }, deps: { spawn: spawnFake },
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: typed }, cwd, session_id: 's1', tool_use_id: 'toolu_77' }),
  });
  assert.strictEqual(res.code, 0);
  assert.strictEqual(spawned.length, 1);
  assert.strictEqual(path.basename(spawned[0][1][0]), 'lane-watcher.js');
  assert.ok(fs.existsSync(path.join(tmp, 'calls', 'toolu_77')), 'the call marker was not written');
  assert.strictEqual(fs.readdirSync(path.join(tmp, 'watcher-specs')).length, 1);
});

// ---- the skip path (Task 7): real child processes, since only a real entry takes it ----

const skipPayload = (cwd, command, extra = {}) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd, session_id: 's1', tool_use_id: 'toolu_s1', ...extra });
const failurePayload = (cwd, command, extra = {}) => skipPayload(cwd, command, { hook_event_name: 'PostToolUseFailure', error: 'boom', duration_ms: 6000, is_interrupt: false, ...extra });
const postPayload = (cwd, command, extra = {}) => skipPayload(cwd, command, { hook_event_name: 'PostToolUse', tool_response: {}, ...extra });

const child = (event, input, env, preload) => spawnSync(process.execPath, [...(preload ? ['--require', preload] : []), HOOKS, event], { input, env, encoding: 'utf8', timeout: 30000 });

// A counter preload: one line per beforeCall/afterCall of lib/hooks/lane.js (on the skip path, the call skipPathCall
// reports it made, since its own call to beforeCall/afterCall is inside the module), and one 'handler:<file>' line per
// event handler module loaded (only the full path loads one), appended to LANE_COUNTER.
function counterPreload() {
  const file = path.join(scratchDir('ct-lane-preload-'), 'count.js');
  fs.writeFileSync(file, [
    "const Module = require('module');",
    "const fs = require('fs');",
    "const nodePath = require('path');",
    'const orig = Module.prototype.require;',
    'Module.prototype.require = function (id) {',
    '  const m = orig.apply(this, arguments);',
    '  let resolved;',
    '  try { resolved = Module._resolveFilename(id, this); } catch { return m; }',
    '  const base = nodePath.basename(resolved);',
    "  if (['pre-tool-use.js', 'post-tool-use.js', 'post-tool-use-failure.js'].includes(base) && resolved.includes('hooks')) { fs.appendFileSync(process.env.LANE_COUNTER, 'handler:' + base + '\\n'); return m; }",
    '  if (resolved !== process.env.LANE_FILE) return m;',
    "  const note = (name) => fs.appendFileSync(process.env.LANE_COUNTER, name + '\\n');",
    "  return { ...m, beforeCall: (...a) => { note('before'); return m.beforeCall(...a); }, afterCall: (...a) => { note('after'); return m.afterCall(...a); }, skipPathCall: (...a) => { const made = m.skipPathCall(...a); if (made) note(made); return made; } };",
    '};',
  ].join('\n'));
  return file;
}

// A pre-tool-use call on an unrelated command fills the session's declared-words cache, so the next call that starts no test takes the skip path (#6630).
const prime = (cwd, env) => child('pre-tool-use', skipPayload(cwd, 'ls'), env);

// What the preload recorded: the lane calls, and the event handler modules the process loaded.
function readCounter(counter) {
  const lines = fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8').trim().split('\n').filter(Boolean) : [];
  return { lane: lines.filter((l) => !l.startsWith('handler:')), handlers: lines.filter((l) => l.startsWith('handler:')) };
}

// A short-lived stand-in for the session process; kill it by its captured pid.
function standIn() {
  const proc = spawn(process.execPath, ['-e', 'setTimeout(()=>{},3000)'], { stdio: 'ignore' });
  proc.on('error', () => {});
  const pid = proc.pid;
  return { pid, kill: () => { try { process.kill(pid); } catch { /* already gone */ } } };
}

// Waits up to 5 s for the real watcher to take (delete) its spec file.
async function specsConsumed(tmp) {
  const specs = path.join(tmp, 'watcher-specs');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (fs.existsSync(specs) && fs.readdirSync(specs).length === 0) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

const LANE_FILE = path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'hooks', 'lane.js');

test('AC11: one lane call per hook process', NEEDS_LANE, () => {
  const { cwd, env } = laneRepo();
  const preload = counterPreload();
  prime(cwd, env);
  const cases = [
    ['pre-tool-use', skipPayload(cwd, 'echo hi'), false],
    ['pre-tool-use', skipPayload(cwd, 'git commit -m x'), true],
    ['post-tool-use', postPayload(cwd, 'echo hi'), false],
    ['post-tool-use', postPayload(cwd, 'git commit -m x'), true],
  ];
  for (const [i, [event, input, full]] of cases.entries()) {
    const counter = path.join(scratchDir('ct-lane-count-'), 'lines');
    const res = child(event, input, { ...env, LANE_FILE, LANE_COUNTER: counter }, preload);
    assert.strictEqual(res.status, 0, `case ${i}: ${res.stderr}`);
    const { lane, handlers } = readCounter(counter);
    assert.strictEqual(lane.length, 1, `case ${i} (${event}): ${JSON.stringify(lane)}`);
    // The full path loads the event's own handler (post-tool-use also loads pre-tool-use's); the skip path loads none.
    assert.strictEqual(handlers.includes(`handler:${event}.js`), full, `case ${i} (${event}) took the wrong path (full expected: ${full}): ${JSON.stringify(handlers)}`);
    if (!full) assert.deepStrictEqual(handlers, []);
  }
});

test('skip path: a failed call reaches afterCall once', NEEDS_LANE, () => {
  const { cwd, env, rowsOf } = laneRepo();
  const counter = path.join(scratchDir('ct-lane-count-'), 'lines');
  assert.deepStrictEqual(rowsOf(), []);
  const res = child('post-tool-use-failure', failurePayload(cwd, 'pnpm build'), { ...env, LANE_FILE, LANE_COUNTER: counter }, counterPreload());
  assert.strictEqual(res.status, 0, res.stderr);
  assert.deepStrictEqual(readCounter(counter), { lane: ['after'], handlers: [] });
  assert.strictEqual(rowsOf().length, 1);
});

test('AC1: mode off prints what it prints today and writes nothing', () => {
  const heavy = { state: 'heavy', weight: 4, usualRunMs: 60000 };
  const name = (dir, command) => commandsOf(command, { cwd: dir, worktreeRoot: dir })[0].name;
  const off = laneRepo({ rows: (dir) => ({ [name(dir, 'pnpm vitest run')]: heavy, [name(dir, 'echo hi')]: heavy }) });
  fs.rmSync(path.join(off.laneHome, 'mode.json'));
  const bare = laneRepo();
  fs.rmSync(path.join(bare.laneHome, 'mode.json'));
  fs.rmSync(path.join(bare.laneHome, 'weights'), { recursive: true, force: true });
  const before = fs.readdirSync(off.laneHome, { recursive: true });
  prime(off.cwd, off.env);
  prime(bare.cwd, bare.env);
  // The full path (a test command) and the skip path (a primed echo, no handler loaded).
  for (const [command, full] of [['pnpm vitest run', true], ['echo hi', false]]) {
    const counter = path.join(scratchDir('ct-lane-count-'), 'lines');
    const a = child('pre-tool-use', skipPayload(off.cwd, command), { ...off.env, LANE_FILE, LANE_COUNTER: counter }, counterPreload());
    const b = child('pre-tool-use', skipPayload(bare.cwd, command), bare.env);
    assert.strictEqual(a.status, 0, command);
    assert.strictEqual(a.stdout, b.stdout, command);
    if (!full) assert.strictEqual(a.stdout, '', command);
    assert.strictEqual(readCounter(counter).handlers.length, full ? 1 : 0, `${command}: wrong path taken`);
    assert.ok(!fs.existsSync(off.tmp), `${command}: the lane tmp folder appeared`);
    assert.deepStrictEqual(fs.readdirSync(off.laneHome, { recursive: true }), before, command);
  }
});

test('skip path: a heavy call really spawns the watcher', NEEDS_LANE, async () => {
  const name = (dir) => commandsOf('echo hi', { cwd: dir, worktreeRoot: dir })[0].name;
  const { cwd, env, tmp } = laneRepo({ rows: (dir) => ({ [name(dir)]: { state: 'heavy', weight: 2, usualRunMs: 60000 } }) });
  prime(cwd, env);
  const session = standIn();
  try {
    const counter = path.join(scratchDir('ct-lane-count-'), 'lines');
    const res = child('pre-tool-use', skipPayload(cwd, 'echo hi'), { ...env, CLAUDE_PID: String(session.pid), LANE_FILE, LANE_COUNTER: counter }, counterPreload());
    assert.strictEqual(res.status, 0, res.stderr);
    assert.deepStrictEqual(readCounter(counter).handlers, [], 'the full path ran');
    assert.ok(await specsConsumed(tmp), 'the watcher never took its spec file');
  } finally {
    session.kill();
  }
});

test('full path: the dispatcher\'s default spawn starts a real watcher', NEEDS_LANE, async () => {
  const name = (dir) => commandsOf('git status', { cwd: dir, worktreeRoot: dir })[0].name;
  const { cwd, env, tmp } = laneRepo({ rows: (dir) => ({ [name(dir)]: { state: 'measuring' } }) });
  const session = standIn();
  try {
    const counter = path.join(scratchDir('ct-lane-count-'), 'lines');
    const res = child('pre-tool-use', skipPayload(cwd, 'git status'), { ...env, CLAUDE_PID: String(session.pid), LANE_FILE, LANE_COUNTER: counter }, counterPreload());
    assert.strictEqual(res.status, 0, res.stderr);
    assert.deepStrictEqual(readCounter(counter).handlers, ['handler:pre-tool-use.js'], 'the skip path ran');
    assert.ok(await specsConsumed(tmp), 'the watcher never took its spec file');
  } finally {
    session.kill();
  }
});

test('garbage stdin still exits 0', () => {
  const { env } = laneRepo();
  for (const event of ['pre-tool-use', 'post-tool-use', 'post-tool-use-failure']) {
    const res = child(event, '{not json', env);
    assert.strictEqual(res.status, 0, event);
    assert.strictEqual(res.stdout, '', event);
  }
});

test('the hot path loads only fs, path and paths for an off lane', () => {
  const mode = path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'lane', 'mode.js');
  const out = execFileSync(process.execPath, ['-e', `require(process.argv[1]); console.log(JSON.stringify(Object.keys(require.cache)))`, mode], { encoding: 'utf8' });
  const plugin = JSON.parse(out).filter((f) => f.includes(`${path.sep}plugin${path.sep}`)).map((f) => path.relative(path.dirname(mode), f));
  assert.deepStrictEqual(plugin.sort(), ['mode.js', 'paths.js']);
});
