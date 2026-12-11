'use strict';
// #5392 Task 1: plugin/bin/hooks.sh finds a node and execs hooks.js. Every
// test runs once per available shell (sh, dash, bash) and starts with
// `hooks.sh ` so the Windows TAP log can be grepped for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { scratchDir, isolateTmpdir } = require('./helpers/tmp-dir');
isolateTmpdir('ct-iso-hooks-launcher-');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { gitRepo } = require('./helpers/git-fixtures');
const { fixtureHomeEnv } = require('./helpers/fixture-home');
const { pathWithOnly, findOnPath } = require('./helpers/path-stub');
const { readText } = require('./helpers/read-skill');
const { chmodDenialSkip } = require('./helpers/root');
const { INTERACTION_STYLE_DIRECTIVE } = require('../plugin/bin/lib/hooks/interaction-style');
const { NODE_OFF_PATH_WARNING } = require('../plugin/bin/lib/hooks/session-start');

const { runHookCli, hookEnv } = require('./helpers/hook-event');
const { DENIED_LINE } = require('../plugin/bin/lib/hooks/permission-denied');
const { readSession, writeSession, RULE } = require('../plugin/bin/lib/hooks/test-route');

const ROOT = path.resolve(__dirname, '..');
const LAUNCHER_ARG = path.join(ROOT, 'plugin') + '/bin/hooks.sh';
const HOOKS_JS = path.join(ROOT, 'plugin', 'bin', 'hooks.js');

// win32 skips dash even when one is on PATH: the windows-latest runner has a dash
// that cannot exec a Windows-form path such as C:\...\node.exe (exit 127, measured
// in windows-regression run 43647466952). Claude Code runs Windows hooks under Git
// Bash's sh, which the [sh] variant covers.
const WIN32_DASH_SKIP = 'win32: dash cannot exec a Windows-form path (C:\\...\\node.exe), measured in windows-regression run 43647466952; Claude Code runs Windows hooks under Git Bash sh, covered by [sh]';

const SHELLS = [
  { name: 'sh', file: findOnPath('sh') },
  process.platform === 'win32'
    ? { name: 'dash', file: null, skipReason: WIN32_DASH_SKIP }
    : { name: 'dash', file: findOnPath('dash') },
  { name: 'bash', file: findOnPath('bash') },
];

const NOT_ON_PATH = (name) => `${name} not on PATH`;

// One test per shell; sh is required, dash and bash skip by name when missing.
function perShell(title, fn, extra = {}) {
  for (const sh of SHELLS) {
    const missing = !sh.file;
    if (missing && sh.name === 'sh') throw new Error('sh not found on PATH');
    test(`${title} [${sh.name}]`, { skip: (missing && (sh.skipReason || NOT_ON_PATH(sh.name))) || extra.skip }, (t) => fn(sh, t));
  }
}

function bareEnv(home) {
  const env = fixtureHomeEnv(home);
  for (const k of Object.keys(env)) {
    if (/^path$/i.test(k) || k === 'NVM_DIR' || k === 'FNM_DIR' || k === 'CLAUDE_TWEAKS_NODE_CANDIDATES') delete env[k];
  }
  return env;
}

function noNodeEnv(home, extra = {}) {
  const env = {
    ...bareEnv(home),
    PATH: pathWithOnly(['sh', 'cat'], { exclude: ['node'] }),
    CLAUDE_TWEAKS_NODE_CANDIDATES: '',
    ...extra,
  };
  const probe = spawnSync(findOnPath('sh'), ['-c', 'command -v node'], { env, encoding: 'utf8', windowsHide: true });
  if (probe.status === 0) throw new Error(`noNodeEnv: node still resolves: ${probe.stdout}`);
  return env;
}

function runLauncher(shell, args, { input = '', cwd = os.tmpdir(), env, launcher = LAUNCHER_ARG } = {}) {
  const r = spawnSync(shell.file, [launcher, ...args], { input, cwd, env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error };
}

function fakeNode(dir, marker) {
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'node');
  fs.writeFileSync(f, `#!/bin/sh\nprintf '%s\\n' '${marker}'\ncat >/dev/null\n`);
  fs.chmodSync(f, 0o755); // root-safe
  return f;
}

// Every tmp() dir is removed once the file's tests finish. Best-effort: a
// directory a test left unreadable, or a file Windows still holds open, stays.
const TMP_DIRS = [];
require('node:test').after(() => {
  for (const dir of TMP_DIRS) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // left for the OS to reap
    }
  }
});

function tmp(prefix) {
  const dir = scratchDir(prefix);
  TMP_DIRS.push(dir);
  return dir;
}

function withPathNode() {
  const env = { ...process.env };
  const key = Object.keys(env).find((k) => /^path$/i.test(k)) || 'PATH';
  const cur = env[key] || '';
  for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
  env.PATH = path.dirname(process.execPath) + path.delimiter + cur;
  env.PIPELINE_RUN_DIR = '';
  env.CT_HOOKS_TEST_MODE = '1';
  return env;
}

function bashPayload(command, cwd) {
  return JSON.stringify({ session_id: 's', cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
}

function nodeRun(args, { input, cwd, env }) {
  return spawnSync(process.execPath, [HOOKS_JS, ...args], { input, cwd, env, encoding: 'utf8', windowsHide: true });
}

perShell('hooks.sh AC2.1: with node on PATH the output is byte-identical to node hooks.js', (sh) => {
  const env = withPathNode();
  const main = gitRepo();
  fs.mkdirSync(path.join(main, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(main, '.claude-tweaks', 'policy.yml'), 'worktree-always: true\n');
  const cases = [
    { name: 'echo hi', args: ['pre-tool-use'], input: bashPayload('echo hi', os.tmpdir()), cwd: os.tmpdir(), nonEmpty: false },
    { name: 'git commit', args: ['pre-tool-use'], input: bashPayload('git commit -m x', main), cwd: main, nonEmpty: true },
    { name: 'close-run bad flag', args: ['close-run', '--no-such-flag'], input: '', cwd: os.tmpdir(), nonEmpty: false, status: 1 },
  ];
  for (const c of cases) {
    const viaSh = runLauncher(sh, c.args, { input: c.input, cwd: c.cwd, env });
    const viaNode = nodeRun(c.args, { input: c.input, cwd: c.cwd, env });
    assert.equal(viaSh.stdout, viaNode.stdout, `${c.name}: stdout`);
    assert.equal(viaSh.stderr, viaNode.stderr, `${c.name}: stderr`);
    assert.equal(viaSh.status, viaNode.status, `${c.name}: status`);
    if (c.status !== undefined) assert.equal(viaSh.status, c.status, `${c.name}: exit status`);
    if (c.nonEmpty) assert.notEqual(viaSh.stdout, '', `${c.name}: expected a deny JSON`);
  }
});

perShell('hooks.sh AC3.1: a saved node-path is used when PATH has no node', (sh) => {
  const home = path.join(tmp('hl-home-'), 'home with space');
  fs.mkdirSync(path.join(home, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-tweaks', 'node-path'), process.execPath + '\n');
  const r = runLauncher(sh, ['session-start'], { input: '{"session_id":"s","source":"startup"}', env: noNodeEnv(home) });
  assert.equal(r.status, 0, r.stderr);
  const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes(INTERACTION_STYLE_DIRECTIVE));
  assert.ok(!ctx.includes('hooks cannot run in this session'));
  assert.ok(ctx.includes(NODE_OFF_PATH_WARNING));
});

// The well-known-list rung (hooks.sh's candidate loop) must exec the node it
// finds on hooks.js with the event and stdin, as the PATH and saved-path rungs
// do: a real node through the seam, compared byte for byte with node hooks.js.
perShell('hooks.sh: a well-known-list hit runs hooks.js with the event and stdin', (sh) => {
  const main = gitRepo();
  writePolicy(main, 'worktree-always: true\n');
  const env = {
    ...noNodeEnv(tmp('hl-list-home-'), {
      CLAUDE_TWEAKS_NODE_CANDIDATES: process.execPath,
      PATH: pathWithOnly(['sh', 'cat', 'git'], { exclude: ['node'] }),
    }),
    PIPELINE_RUN_DIR: '',
    CT_HOOKS_TEST_MODE: '1',
  };
  const input = bashPayload('git commit -m x', main);
  const viaSh = runLauncher(sh, ['pre-tool-use'], { input, cwd: main, env });
  const viaNode = nodeRun(['pre-tool-use'], { input, cwd: main, env });
  assert.equal(viaSh.stdout, viaNode.stdout, 'stdout');
  assert.equal(viaSh.stderr, viaNode.stderr, 'stderr');
  assert.equal(viaSh.status, viaNode.status, 'status');
  assert.notEqual(viaSh.stdout, '', 'expected hooks.js to answer the payload');
  const start = runLauncher(sh, ['session-start'], { input: '{"session_id":"s","source":"startup"}', env });
  assert.equal(start.status, 0, start.stderr);
  assert.ok(JSON.parse(start.stdout).hookSpecificOutput.additionalContext.includes(INTERACTION_STYLE_DIRECTIVE));
});

perShell('hooks.sh: the saved node path is tried before the well-known list', (sh) => {
  const base = tmp('hl-rungs-');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude-tweaks'), { recursive: true });
  const saved = fakeNode(path.join(base, 'saved'), 'saved');
  fs.writeFileSync(path.join(home, '.claude-tweaks', 'node-path'), saved + '\n');
  const listed = fakeNode(path.join(base, 'listed'), 'listed');
  const r = runLauncher(sh, ['post-tool-use'], { env: noNodeEnv(home, { CLAUDE_TWEAKS_NODE_CANDIDATES: listed }) });
  assert.equal(r.stdout, 'saved\n');
});

perShell('hooks.sh: a saved path naming a missing file falls through', (sh) => {
  const base = tmp('hl-saved-');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-tweaks', 'node-path'), path.join(base, 'gone', 'node') + '\n');
  const hit = fakeNode(path.join(base, 'bin'), 'list-hit');
  const r = runLauncher(sh, ['post-tool-use'], { env: noNodeEnv(home, { CLAUDE_TWEAKS_NODE_CANDIDATES: hit }) });
  assert.equal(r.stdout, 'list-hit\n');
});

perShell('hooks.sh: a missing node-path file writes nothing to stderr', (sh) => {
  const base = tmp('hl-nofile-');
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const hit = fakeNode(path.join(base, 'bin'), 'list-hit');
  const r = runLauncher(sh, ['post-tool-use'], { env: noNodeEnv(home, { CLAUDE_TWEAKS_NODE_CANDIDATES: hit }) });
  assert.equal(r.stdout, 'list-hit\n');
  assert.equal(r.stderr, '');
});

perShell('hooks.sh: a missing nvm alias file writes nothing to stderr', (sh) => {
  const home = tmp('hl-noalias-');
  fakeNode(path.join(home, '.volta', 'bin'), 'volta');
  const env = noNodeEnv(home);
  delete env.CLAUDE_TWEAKS_NODE_CANDIDATES;
  const r = runLauncher(sh, ['post-tool-use'], { env });
  assert.equal(r.stdout, 'volta\n');
  assert.equal(r.stderr, '');
});

perShell('hooks.sh: the candidate seam is tried in order, first executable wins', (sh) => {
  const base = tmp('hl-order-');
  const first = fakeNode(path.join(base, 'a'), 'first');
  const second = fakeNode(path.join(base, 'b'), 'second');
  const seam = [path.join(base, 'missing'), first, second].join('\n');
  const r = runLauncher(sh, ['post-tool-use'], { env: noNodeEnv(base, { CLAUDE_TWEAKS_NODE_CANDIDATES: seam }) });
  assert.equal(r.stdout, 'first\n');
});

perShell('hooks.sh: nvm default alias naming a literal version dir wins over volta', (sh) => {
  const home = tmp('hl-nvm-');
  fakeNode(path.join(home, '.nvm', 'versions', 'node', 'v99.0.0', 'bin'), 'nvm');
  fakeNode(path.join(home, '.volta', 'bin'), 'volta');
  const env = noNodeEnv(home);
  delete env.CLAUDE_TWEAKS_NODE_CANDIDATES;
  fs.mkdirSync(path.join(home, '.nvm', 'alias'), { recursive: true });
  const alias = path.join(home, '.nvm', 'alias', 'default');
  for (const [value, want] of [['v99.0.0', 'nvm\n'], ['99.0.0', 'nvm\n'], ['lts/*', 'volta\n'], ['22', 'volta\n']]) {
    fs.writeFileSync(alias, value + '\n');
    assert.equal(runLauncher(sh, ['post-tool-use'], { env }).stdout, want, `alias ${value}`);
  }
  // NVM_DIR replaces ~/.nvm: both name v99.0.0, so only the directory differs.
  fs.writeFileSync(alias, 'v99.0.0\n');
  const nvmDir = path.join(tmp('hl-nvmdir-'), 'nvm');
  fakeNode(path.join(nvmDir, 'versions', 'node', 'v99.0.0', 'bin'), 'nvm-dir');
  fs.mkdirSync(path.join(nvmDir, 'alias'), { recursive: true });
  fs.writeFileSync(path.join(nvmDir, 'alias', 'default'), 'v99.0.0\n');
  assert.equal(runLauncher(sh, ['post-tool-use'], { env: { ...env, NVM_DIR: nvmDir } }).stdout, 'nvm-dir\n', 'NVM_DIR');
});

// The fixed /opt/homebrew and /usr/local rungs ahead of fnm are machine state
// (ubuntu CI has /usr/local/bin/node), so the fnm tests run a launcher copy
// with exactly those two lines removed: the fnm rung runs on every host. The
// fake nodes ignore the copy's missing hooks.js.
const FIXED_RUNGS = "  printf '%s\\n' /opt/homebrew/bin/node\n  printf '%s\\n' /usr/local/bin/node\n";
let noFixedRungs = null;
function launcherWithoutFixedRungs() {
  if (!noFixedRungs) noFixedRungs = launcherCopy(FIXED_RUNGS, '');
  return noFixedRungs;
}

perShell('hooks.sh: fnm default alias is tried last', (sh) => {
  const base = tmp('hl-fnm-');
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const fnmDir = path.join(base, 'fnm');
  fakeNode(path.join(fnmDir, 'aliases', 'default', 'bin'), 'fnm');
  const env = noNodeEnv(home, { FNM_DIR: fnmDir });
  delete env.CLAUDE_TWEAKS_NODE_CANDIDATES;
  assert.equal(runLauncher(sh, ['post-tool-use'], { env, launcher: launcherWithoutFixedRungs() }).stdout, 'fnm\n');
});

perShell('hooks.sh: with FNM_DIR unset, the three fnm default homes are tried in order', (sh) => {
  const home = tmp('hl-fnmhome-');
  const homes = [
    [path.join(home, '.local', 'share', 'fnm'), 'fnm-local-share'],
    [path.join(home, 'Library', 'Application Support', 'fnm'), 'fnm-library'],
    [path.join(home, '.fnm'), 'fnm-dotfnm'],
  ];
  for (const [dir, marker] of homes) fakeNode(path.join(dir, 'aliases', 'default', 'bin'), marker);
  const env = noNodeEnv(home);
  delete env.CLAUDE_TWEAKS_NODE_CANDIDATES;
  assert.equal(env.FNM_DIR, undefined, 'precondition: FNM_DIR is unset');
  const launcher = launcherWithoutFixedRungs();
  for (const [dir, marker] of homes) {
    assert.equal(runLauncher(sh, ['post-tool-use'], { env, launcher }).stdout, marker + '\n', marker);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(runLauncher(sh, ['post-tool-use'], { env, launcher }).stdout, '', 'no fnm home left');
});

perShell('hooks.sh AC8.1 (drain): the no-node branch reads stdin to EOF', (sh) => {
  const home = tmp('hl-drain-');
  const r = runLauncher(sh, ['post-tool-use'], { input: 'x'.repeat(2 * 1024 * 1024), env: noNodeEnv(home) });
  assert.equal(r.error, undefined);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('hooks.sh AC11.1: hooks.sh is checked out LF', () => {
  const r = spawnSync('git', ['-C', ROOT, 'check-attr', 'eol', '--', 'plugin/bin/hooks.sh'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.stdout.trim(), 'plugin/bin/hooks.sh: eol: lf');
  const buf = fs.readFileSync(path.join(ROOT, 'plugin', 'bin', 'hooks.sh'));
  assert.ok(!buf.includes(13), 'hooks.sh holds a CR byte');
  assert.ok(readText(path.join(ROOT, 'plugin', 'bin', 'hooks.sh')).startsWith('#!/bin/sh\n'));
});

// #5392 Task 2 / #6700: the no-node branch warns on session-start only; every
// other event is silent (the per-call events run node in exec form).
function writePolicy(root, content) {
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'policy.yml'), content);
}

function launcherCopy(from, to) {
  const text = readText(LAUNCHER_ARG);
  assert.equal(text.split(from).length - 1, 1, `the launcher holds ${JSON.stringify(from)} exactly once`);
  const copy = text.replace(from, to);
  assert.notEqual(copy, text);
  const file = path.join(tmp('hl-gored-'), 'hooks.sh');
  fs.writeFileSync(file, copy);
  return file;
}

function fakeEnvNode(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'node');
  fs.writeFileSync(f, '#!/bin/sh\nprintf \'%s\\n\' "off=\${CLAUDE_TWEAKS_NODE_OFF_PATH-unset}"\ncat >/dev/null\n');
  fs.chmodSync(f, 0o755); // root-safe
  return f;
}

perShell('hooks.sh AC4.1: the saved-path rung runs hooks.js with CLAUDE_TWEAKS_NODE_OFF_PATH=1', (sh) => {
  const base = tmp('hl-offpath-saved-');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude-tweaks'), { recursive: true });
  const fake = fakeEnvNode(path.join(base, 'saved'));
  fs.writeFileSync(path.join(home, '.claude-tweaks', 'node-path'), fake + '\n');
  const r = runLauncher(sh, ['session-start'], { env: noNodeEnv(home) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'off=1\n');
});

perShell('hooks.sh AC4.1: the well-known-list rung runs hooks.js with CLAUDE_TWEAKS_NODE_OFF_PATH=1', (sh) => {
  const base = tmp('hl-offpath-list-');
  const fake = fakeEnvNode(path.join(base, 'listed'));
  const r = runLauncher(sh, ['session-start'], { env: noNodeEnv(base, { CLAUDE_TWEAKS_NODE_CANDIDATES: fake }) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'off=1\n');
});

function pathRungEnv(base, extra = {}) {
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude-tweaks'), { recursive: true });
  const saved = fakeEnvNode(path.join(base, 'saved'));
  fs.writeFileSync(path.join(home, '.claude-tweaks', 'node-path'), saved + '\n');
  const onPath = path.join(base, 'onpath');
  fakeEnvNode(onPath);
  const env = noNodeEnv(home, extra);
  env.PATH = onPath + path.delimiter + env.PATH;
  return env;
}

perShell('hooks.sh AC4.2: an inherited CLAUDE_TWEAKS_NODE_OFF_PATH=1 does not reach the PATH rung', (sh) => {
  const r = runLauncher(sh, ['session-start'], { env: pathRungEnv(tmp('hl-offpath-inh-'), { CLAUDE_TWEAKS_NODE_OFF_PATH: '1' }) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'off=unset\n');
});

perShell('hooks.sh AC4.2 AC4.3: the PATH rung leaves CLAUDE_TWEAKS_NODE_OFF_PATH unset', (sh) => {
  const r = runLauncher(sh, ['session-start'], { env: pathRungEnv(tmp('hl-offpath-path-')) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'off=unset\n');
});

test('hooks.sh AC6.1: hooks.sh defines no policy_verdict, main_root or tool_class', () => {
  const text = readText(path.join(ROOT, 'plugin', 'bin', 'hooks.sh'));
  for (const fn of ['policy_verdict', 'main_root', 'tool_class']) {
    assert.ok(!new RegExp('\\b' + fn + '\\s*\\(\\)').test(text), 'hooks.sh still defines ' + fn + '()');
    assert.ok(!new RegExp('\\bfunction\\s+' + fn + '\\b').test(text), 'hooks.sh still defines function ' + fn);
  }
});

perShell('hooks.sh AC6.1 AC6.2: no node: user-prompt-submit and pre-tool-use are silent and exit 0', (sh) => {
  const main = gitRepo();
  writePolicy(main, 'worktree-always: true\n');
  const env = noNodeEnv(tmp('hl-home-'));
  const runs = [['user-prompt-submit', 'not json']];
  for (const name of ['Bash', 'Edit', 'Write', 'NotebookEdit']) {
    runs.push(['pre-tool-use', JSON.stringify({ tool_name: name, tool_input: {}, cwd: main })]);
  }
  for (const [event, input] of runs) {
    const r = runLauncher(sh, [event], { input, cwd: main, env });
    assert.equal(r.status, 0, event + ': ' + r.stderr);
    assert.equal(r.stdout, '', event);
    assert.equal(r.stderr, '', event);
  }
});

perShell('hooks.sh AC4.1: no node: session-start prints one warning object', (sh) => {
  const env = noNodeEnv(tmp('hl-home-'));
  const r = runLauncher(sh, ['session-start'], { input: 'not json', env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split('\n').length, 1, 'one line');
  const out = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ['hookSpecificOutput']);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  const ctx = out.hookSpecificOutput.additionalContext;
  for (const phrase of ['restart Claude Code', 'no \x60node\x60 was found', 'Every claude-tweaks guard is off', 'the worktree-always guard', 'stop making repository edits']) {
    assert.ok(ctx.includes(phrase), 'additionalContext lacks ' + JSON.stringify(phrase));
  }
  assert.ok(!ctx.includes('the launcher instead denies'), 'the launcher no longer denies');
});

perShell('hooks.sh AC8.1: no node: every event but session-start is silent', (sh) => {
  const main = gitRepo();
  const env = noNodeEnv(tmp('hl-home-'));
  for (const event of ['user-prompt-submit', 'pre-tool-use', 'session-end', 'pre-compact', 'post-tool-use', 'post-tool-use-failure', 'permission-denied', 'subagent-stop']) {
    const r = runLauncher(sh, [event], { input: JSON.stringify({ tool_name: 'Bash', tool_input: {}, cwd: main }), cwd: main, env });
    assert.equal(r.status, 0, event + ': ' + r.stderr);
    assert.equal(r.stdout, '', event);
  }
});

// Event/matcher pairs, in file order: pinned before and after the exec-form flip
// so a dropped or reordered matcher still fails.
const HOOKS_JSON_MATCHERS = [
  ['SessionStart', null],
  ['UserPromptSubmit', null],
  ['SessionEnd', null],
  ['PreCompact', null],
  ...['Bash', 'Edit', 'Write', 'NotebookEdit', 'ExitWorktree', 'AskUserQuestion', 'Agent', 'Task']
    .map((m) => ['PreToolUse', m]),
  ...['Bash', 'Write', 'Skill', 'AskUserQuestion', 'EnterWorktree', 'ExitWorktree']
    .map((m) => ['PostToolUse', m]),
  ['PostToolUseFailure', 'Bash'],
  ['PermissionDenied', 'Bash'],
  ['SubagentStop', null],
];

// Only these events keep the sh launcher; every other event, future ones included, is exec form.
const SESSION_EVENTS = ['SessionStart', 'SessionEnd', 'PreCompact'];
const verbOf = (event) => event.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();

// The one registration that carries a timeout: the PreToolUse Bash hook, which the gh read gate and the machine lane may hold (#6859).
const HOOK_TIMEOUT_S = 360;
const expectedHook = (event, matcher) => {
  if (SESSION_EVENTS.includes(event)) return { type: 'command', command: `sh "\${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" ${verbOf(event)}` };
  const hook = { type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/hooks.js', verbOf(event)] };
  if (event === 'PreToolUse' && matcher === 'Bash') hook.timeout = HOOK_TIMEOUT_S;
  return hook;
};

function assertRegistrationForm(json) {
  for (const [event, groups] of Object.entries(json.hooks)) {
    for (const group of groups) {
      assert.equal(group.hooks.length, 1, `${event}/${group.matcher}: one hook per group`);
      assert.deepEqual(group.hooks[0], expectedHook(event, group.matcher), `${event}/${group.matcher}`);
    }
  }
}

const readHooksJson = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', 'hooks', 'hooks.json'), 'utf8'));

test('AC1.1 AC1.2 AC1.3: hooks.json registration form is keyed by event', () => {
  const json = readHooksJson();
  const pairs = [];
  for (const [event, groups] of Object.entries(json.hooks)) {
    for (const group of groups) pairs.push([event, group.matcher === undefined ? null : group.matcher]);
  }
  assert.deepEqual(pairs, HOOKS_JSON_MATCHERS);
  assertRegistrationForm(json);
});

test('AC15.1 AC15.2: the PreToolUse Bash timeout covers the gh read gate hold plus the longest lane wait plus 60 s, and no other registration carries a timeout', () => {
  const { MAX_HOOK_HOLD_MS } = require('../plugin/bin/lib/hooks/gh-read-gate');
  const { NO_FIT_WAIT_MS } = require('../plugin/bin/lib/lane/wait-bound');
  const json = readHooksJson();
  let seen = 0;
  for (const [event, groups] of Object.entries(json.hooks)) {
    for (const group of groups) {
      const hook = group.hooks[0];
      if (event === 'PreToolUse' && group.matcher === 'Bash') {
        seen += 1;
        assert.ok(hook.timeout * 1000 >= MAX_HOOK_HOLD_MS + NO_FIT_WAIT_MS + 60000, 'timeout covers both holds plus 60 s');
      } else {
        assert.equal('timeout' in hook, false, `${event}/${group.matcher}: no timeout key`);
      }
    }
  }
  assert.equal(seen, 1);
});

test('AC1.4: turning one per-call registration back to shell form fails the form check', () => {
  const json = readHooksJson();
  json.hooks.PreToolUse[0].hooks[0] = { type: 'command', command: 'sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" pre-tool-use' };
  assert.throws(() => assertRegistrationForm(json), assert.AssertionError);
});

test('AC1: an event outside the three session events is held to exec form', () => {
  assertRegistrationForm({ hooks: { PermissionDenied: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/hooks.js', 'permission-denied'] }] }] } });
  assert.throws(() => assertRegistrationForm({ hooks: { PermissionDenied: [{ hooks: [{ type: 'command', command: 'sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" permission-denied' }] }] } }), assert.AssertionError);
});

test('AC9.3: a PermissionDenied payload for a routed command turns routing off end to end', async () => {
  const base = fs.realpathSync(tmp('hl-pd-'));
  const root = path.join(base, 'repo');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({
    checks: { tests: { unit: 'npm test' } },
    rules: [{ match: '**', suites: ['unit'], static: true }],
    testRuns: { commands: [{ run: 'npm test' }], files: ['tests/**/*.test.js'], ignore: [] },
  }));
  const tmpDir = path.join(base, 'tmp');
  const home = path.join(base, 'home');
  // An empty fixture CLAUDE_CONFIG_DIR, so the rule comes from the checkout's settings alone.
  const config = path.join(base, 'claude-config');
  fs.mkdirSync(tmpDir);
  fs.mkdirSync(home);
  fs.mkdirSync(config);
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: [RULE] } }));
  const env = hookEnv({ TMPDIR: tmpDir, TEMP: tmpDir, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: config });
  writeSession('s1', env, { v: 1, routing: 'on' });
  const input = JSON.stringify({ session_id: 's1', cwd: root, hook_event_name: 'PermissionDenied', tool_name: 'Bash', permission_mode: 'auto', tool_input: { command: 'npm test' } });
  const r = await runHookCli(['permission-denied'], { input, cwd: root, env });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).systemMessage, DENIED_LINE);
  assert.equal(readSession('s1', env).routing, 'off');
});

// AC10.1: session-start saves process.execPath where the launcher's second
// rung reads it. All runs use a fresh non-repo cwd and a fixture home.
const SESSION_START_INPUT = '{"session_id":"s","source":"startup"}';

function sessionStartRun(env) {
  return nodeRun(['session-start'], { input: SESSION_START_INPUT, cwd: tmp('hl-ss-cwd-'), env });
}

function nodePathFile(home) {
  return path.join(home, '.claude-tweaks', 'node-path');
}

test('hooks.sh AC10.1: session-start writes process.execPath when node-path is absent', () => {
  const home = tmp('hl-ss-home-');
  const r = sessionStartRun(fixtureHomeEnv(home));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(nodePathFile(home), 'utf8'), process.execPath + '\n');
});

test('hooks.sh AC10.1: session-start rewrites a different stored path', () => {
  const home = tmp('hl-ss-home-');
  fs.mkdirSync(path.join(home, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(nodePathFile(home), '/nonexistent/node\n');
  const r = sessionStartRun(fixtureHomeEnv(home));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(nodePathFile(home), 'utf8'), process.execPath + '\n');
});

test('hooks.sh AC10.1: session-start leaves an up-to-date node-path untouched', () => {
  const home = tmp('hl-ss-home-');
  fs.mkdirSync(path.join(home, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(nodePathFile(home), process.execPath + '\n');
  const old = new Date('2001-01-01T00:00:00Z');
  fs.utimesSync(nodePathFile(home), old, old);
  const before = fs.statSync(nodePathFile(home)).mtimeMs;
  const r = sessionStartRun(fixtureHomeEnv(home));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.statSync(nodePathFile(home)).mtimeMs, before);
  assert.equal(fs.readFileSync(nodePathFile(home), 'utf8'), process.execPath + '\n');
});

test('hooks.sh AC10.1: an unwritable ~/.claude-tweaks (a regular file) keeps stdout and exit 0', () => {
  const a = sessionStartRun(fixtureHomeEnv(tmp('hl-ss-home-')));
  const homeB = tmp('hl-ss-home-');
  fs.writeFileSync(path.join(homeB, '.claude-tweaks'), 'not a directory');
  const b = sessionStartRun(fixtureHomeEnv(homeB));
  assert.equal(a.status, 0, a.stderr);
  assert.equal(b.status, 0, b.stderr);
  assert.ok(a.stdout.length > 0);
  assert.equal(b.stdout, a.stdout);
});

test('hooks.sh AC10.1: an unwritable ~/.claude-tweaks (a 0o500 directory) keeps stdout and exit 0', chmodDenialSkip('root bypasses directory modes'), () => {
  const a = sessionStartRun(fixtureHomeEnv(tmp('hl-ss-home-')));
  const homeB = tmp('hl-ss-home-');
  const dir = path.join(homeB, '.claude-tweaks');
  fs.mkdirSync(dir);
  fs.chmodSync(dir, 0o500);
  try {
    const b = sessionStartRun(fixtureHomeEnv(homeB));
    assert.equal(a.status, 0, a.stderr);
    assert.equal(b.status, 0, b.stderr);
    assert.ok(a.stdout.length > 0);
    assert.equal(b.stdout, a.stdout);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    fs.chmodSync(dir, 0o700);
  }
});

test('hooks.sh AC10.1: session-start writes under HOME when HOME and USERPROFILE differ', () => {
  const a = tmp('hl-ss-home-');
  const b = tmp('hl-ss-other-');
  const env = { ...fixtureHomeEnv(a), USERPROFILE: b };
  const r = sessionStartRun(env);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(nodePathFile(a), 'utf8'), process.execPath + '\n');
  assert.ok(!fs.existsSync(nodePathFile(b)));
});

perShell('hooks.sh AC3.1 round trip: the path session-start saves is the one the launcher reads', (sh) => {
  const home = path.join(tmp('hl-ss-rt-'), 'home with space');
  fs.mkdirSync(home, { recursive: true });
  const saved = sessionStartRun(fixtureHomeEnv(home));
  assert.equal(saved.status, 0, saved.stderr);
  const r = runLauncher(sh, ['session-start'], { input: SESSION_START_INPUT, env: noNodeEnv(home) });
  assert.equal(r.status, 0, r.stderr);
  const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes(INTERACTION_STYLE_DIRECTIVE));
  assert.ok(!ctx.includes('hooks cannot run in this session'));
  assert.ok(ctx.includes(NODE_OFF_PATH_WARNING));
});

// #5392 Task 5 / #6700 Task 5: docs/hooks.md's Node launcher bullet and its sub-bullets.
const { missingFactsOf, assertEachPatternGoesRed } = require('./helpers/conformance-asserts');

const LAUNCHER_DOC_PATTERNS = [
  [/`sh "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/hooks\.sh" <event>` for `session-start`, `session-end` and `pre-compact` only/, 'launcher registration scope'],
  [/`"command": "node"` with `"args": \["\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/hooks\.js", "<event>"\]` \(exec form\)/, 'exec-form registration'],
  [/`exec`s it on `hooks\.js <event>` with stdin passed through/, 'exec pass-through'],
  [/`command -v node`; the path saved in `~\/\.claude-tweaks\/node-path`/, 'resolution order'],
  [/`lts\/\*`, `node` or a partial version such as `22` is skipped/, 'nvm literal only'],
  [/replaced by `CLAUDE_TWEAKS_NODE_CANDIDATES`/, 'test seam'],
  [/writes `process\.execPath` to `~\/\.claude-tweaks\/node-path`/, 'saved path'],
  [/exports `CLAUDE_TWEAKS_NODE_OFF_PATH=1` into that exec only/, 'off-PATH export'],
  [/`session-start` adds one `additionalContext` warning/, 'off-PATH warning'],
  [/reads stdin to EOF, always exits 0, and prints only a fixed JSON literal/, 'no-node invariant'],
  [/`session-start` prints one `hookSpecificOutput\.additionalContext`/, 'warn event'],
  [/A hit that cannot run `hooks\.js`/, 'unrunnable hit'],
  [/`session-end`, `pre-compact`, `post-tool-use`, `post-tool-use-failure`, `permission-denied` and `subagent-stop` print nothing/, 'silent events'],
  [/Git Bash is needed only for the three session events/, 'Windows session-only'],
  [/"`sh -c` on macOS and Linux, Git Bash on Windows, or PowerShell when Git Bash isn't installed"/, 'Windows shells'],
  [/code\.claude\.com\/docs\/en\/hooks\.md, "Exec form and shell form"/, 'Windows source'],
  [/Claude Code 2\.1\.139 is the minimum/, 'minimum version'],
  [/On 2\.1\.138 the `args` field is ignored/, 'pre-args behavior'],
  [/Source: `docs\/reference\/exec-form-hooks-probe\.md`/, 'probe source'],
];

function launcherBulletOf(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith('- **Node launcher (#5392):**'));
  assert.notEqual(start, -1, 'anchor not found: - **Node launcher (#5392):**');
  let end = lines.findIndex((l, i) => i > start && /^- /.test(l));
  if (end === -1) end = lines.length;
  return lines.slice(start, end).join('\n');
}

const HOOKS_DOC = path.join(ROOT, 'docs', 'hooks.md');
const assertLauncherFacts = (slice) => {
  const missing = missingFactsOf(LAUNCHER_DOC_PATTERNS)(slice);
  assert.deepEqual(missing, [], `missing facts: ${missing.join(', ')}`);
};

test('hooks.sh AC3.1 AC11.1: docs/hooks.md documents the launcher, the exec-form events, the off-PATH warning and Windows', () => {
  const slice = launcherBulletOf(readText(HOOKS_DOC));
  assertLauncherFacts(slice);
  assertEachPatternGoesRed(slice, LAUNCHER_DOC_PATTERNS, missingFactsOf(LAUNCHER_DOC_PATTERNS));
});

test('hooks.sh AC11.1 move-out control: the Windows sentence counts only inside the launcher bullet', () => {
  const text = readText(HOOKS_DOC);
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.startsWith('  - **Windows:**'));
  assert.notEqual(at, -1, 'anchor not found: **Windows:** sub-bullet');
  const [windowsLine] = lines.splice(at, 1);
  const moved = lines.join('\n') + '\n' + windowsLine;
  assert.notEqual(moved, text);
  assert.throws(() => assertLauncherFacts(launcherBulletOf(moved)), /Windows shells/);
});

test('hooks.sh AC3.2: README\'s Dependencies table states the minimum Claude Code version', () => {
  const rows = readText(path.join(ROOT, 'README.md')).split('\n').filter((l) => /^\|\s*Claude Code\b/.test(l));
  assert.ok(rows.length > 0, 'README Dependencies table has no Claude Code row');
  assert.ok(rows.some((r) => /^\|\s*Claude Code 2\.1\.139\+\s*\|/.test(r)), 'Claude Code row\'s first cell does not state 2.1.139+ as the minimum');
});
