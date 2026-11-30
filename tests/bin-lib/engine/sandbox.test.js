'use strict';
// The engine's sandbox builders (#6383): pure, so every case runs on every host with POSIX strings.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const {
  PROBED_PLATFORMS, SANDBOX_EXEC, workerSettings, workerArgs, workerEnv, testEnv,
  seatbeltProfile, assertNotHome, assertCommand, toolchainRoots,
} = require(path.join(LIB, 'engine', 'sandbox'));

const BUILD = ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash'];
const REVIEW = ['Read', 'Grep', 'Glob'];
// Not an account: a made-up home, kept off the real `/Users` tree so no test names one.
const HOME = '/home/ann';
const DENY = ['Bash(gh *)', 'Bash(git push *)', 'Bash(git commit *)', 'Bash(git add *)', 'Bash(curl *)', 'Bash(wget *)'];
const GIT = ['Bash(git status *)', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)', 'Bash(git ls-files *)'];
const profileOf = (over = {}) => seatbeltProfile({
  workingCopy: '/home/ann/work/copy', tmpDir: '/home/ann/state/tmp', home: HOME, readPaths: ['/opt/tool'], ...over,
});
const identity = (p) => p;

test('the probed platforms and the sandbox program are pinned', () => {
  assert.deepStrictEqual(PROBED_PLATFORMS, ['darwin']);
  assert.ok(Object.isFrozen(PROBED_PLATFORMS));
  assert.equal(SANDBOX_EXEC, '/usr/bin/sandbox-exec');
});

test('workerSettings pins the exact allow, deny and sandbox block for Build', () => {
  assert.deepStrictEqual(workerSettings({ tools: BUILD, testCommand: 'npm test', readPaths: ['/opt/tool'] }), {
    permissions: {
      defaultMode: 'dontAsk',
      allow: ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash(npm test)', 'Bash(npm test *)', ...GIT],
      deny: DENY,
      blockReadsOutsideWorkingDirectories: true,
    },
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: false,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
      network: { allowedDomains: [], strictAllowlist: true },
      filesystem: { allowRead: ['/opt/tool'] },
    },
  });
});

test('workerSettings with Bash and no test command allows only the git commands', () => {
  for (const testCommand of [undefined, null]) {
    const s = workerSettings({ tools: ['Read', 'Bash'], testCommand });
    assert.deepStrictEqual(s.permissions.allow, ['Read', ...GIT]);
    assert.deepStrictEqual(s.sandbox.filesystem.allowRead, []);
  }
});

test('workerSettings for Review has no Bash rule and denies Edit and Write', () => {
  const { permissions } = workerSettings({ tools: REVIEW, testCommand: 'npm test' });
  assert.deepStrictEqual(permissions.allow, REVIEW);
  assert.deepStrictEqual(permissions.deny, [...DENY, 'Edit', 'Write']);
});

test('workerSettings refuses a test command an allow rule cannot hold, and an unsafe read path', () => {
  for (const testCommand of ['', ' npm test', 'npm test ', 'npm  test', 'npm test; ls', 'npm test)', 'npm *', 'npm\ntest', 7]) {
    assert.throws(() => workerSettings({ tools: BUILD, testCommand }), TypeError, JSON.stringify(testCommand));
  }
  for (const entry of ['/', 'rel', '/a/../b', '/a/', '/a\nb', 7]) {
    assert.throws(() => workerSettings({ tools: BUILD, readPaths: [entry] }), TypeError, JSON.stringify(entry));
  }
});

test('no settings or arguments carry a bypass, additionalDirectories or add-dir', () => {
  for (const tools of [BUILD, REVIEW]) {
    const text = JSON.stringify([
      workerSettings({ tools, testCommand: 'npm test', readPaths: ['/opt/tool'] }),
      workerArgs({ tools, settingsFile: '/s.json', model: 'haiku', effort: 'low' }),
    ]);
    assert.doesNotMatch(text, /bypass|dangerously|additionalDirectories|add-dir|acceptEdits/i);
  }
});

test('workerArgs pins the exact argument list, and refuses an unknown effort', () => {
  const base = [
    '-p', '--safe-mode', '--restricted', '--tools', 'Read,Grep,Glob', '--disable-slash-commands', '--strict-mcp-config',
    '--settings', '/s.json', '--permission-prompts', 'none', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--model', 'haiku',
  ];
  const args = (effort) => workerArgs({ tools: REVIEW, settingsFile: '/s.json', model: 'haiku', effort });
  assert.deepStrictEqual(args('high'), [...base, '--effort', 'high']);
  assert.deepStrictEqual(args(null), base);
  for (const effort of ['HIGH', 'none', '', 3]) assert.throws(() => args(effort), RangeError, JSON.stringify(effort));
});

test('workerEnv copies only the allow-listed names', () => {
  const parent = {
    PATH: '/bin', HOME, USER: 'ann', TMPDIR: '/t', LANG: 'C', CLAUDE_CONFIG_DIR: '/c',
    GH_TOKEN: 'x', GITHUB_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', SSH_AUTH_SOCK: 'x', BASH_MAX_OUTPUT_LENGTH: '1',
  };
  assert.deepStrictEqual(workerEnv(parent, { commandOutput: 20000 }), {
    PATH: '/bin', HOME, USER: 'ann', TMPDIR: '/t', LANG: 'C', CLAUDE_CONFIG_DIR: '/c', BASH_MAX_OUTPUT_LENGTH: '20000',
  });
  assert.deepStrictEqual(workerEnv({ PATH: '/bin', HOME: undefined }, { commandOutput: 5 }), { PATH: '/bin', BASH_MAX_OUTPUT_LENGTH: '5' });
});

test('testEnv pins an empty git config and the private TMPDIR, and no token', () => {
  const parent = {
    PATH: '/bin', HOME, USER: 'ann', TMPDIR: '/t', LANG: 'C', CLAUDE_CONFIG_DIR: '/c',
    GH_TOKEN: 'x', GITHUB_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', GIT_CONFIG_GLOBAL: '/evil',
  };
  assert.deepStrictEqual(testEnv(parent, { tmpDir: '/srv/run/tmp' }), {
    PATH: '/bin', HOME, USER: 'ann', LANG: 'C', TMPDIR: '/srv/run/tmp',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  });
});

test('seatbeltProfile: default deny, no network rule, no SecurityServer lookup', () => {
  const text = profileOf();
  assert.ok(text.startsWith('(version 1)\n(deny default)\n'));
  assert.doesNotMatch(text, /network/);
  assert.doesNotMatch(text, /SecurityServer|securityd/);
  assert.doesNotMatch(text, /\/dev\/tty/);
  assert.equal(text.split('\n').filter((l) => /^\(allow file-write/.test(l)).length, 1);
  assert.ok(text.includes('(allow file-write* (subpath "/home/ann/work/copy") (subpath "/home/ann/state/tmp") (literal "/dev/null") (literal "/dev/zero"))'));
});

test('seatbeltProfile: home is denied before the working copy is allowed, and .git is denied after it', () => {
  const lines = profileOf().split('\n');
  const at = (line) => {
    const i = lines.indexOf(line);
    assert.notEqual(i, -1, line);
    return i;
  };
  const open = at('(allow file-read*)');
  const closed = at('(deny file-read* (subpath "/home/ann") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/Library/Keychains") (subpath "/Volumes"))');
  const reopened = at('(allow file-read* (subpath "/home/ann/work/copy") (subpath "/home/ann/state/tmp") (subpath "/opt/tool"))');
  const writable = lines.findIndex((l) => l.startsWith('(allow file-write*'));
  const gitDenied = lines.findIndex((l) => l.startsWith('(deny file-write* (subpath "/home/ann/work/copy/.git")'));
  assert.ok(open < closed && closed < reopened, 'reads');
  assert.ok(writable !== -1 && writable < gitDenied, 'writes');
});

// Default deny does not cover process-info*: without its own denial, native code reads another process's environment.
test('seatbeltProfile: process information of other processes is denied before the same sandbox is allowed', () => {
  const lines = profileOf().split('\n');
  const denied = lines.indexOf('(deny process-info*)');
  assert.equal(denied, lines.indexOf('(deny default)') + 1);
  assert.ok(lines.indexOf('(allow process-info* (target same-sandbox))') > denied);
  assert.equal(lines.filter((l) => l.includes('process-info')).length, 2);
});

test('seatbeltProfile: the files the CLI sandbox protects at any depth are denied after the working copy is allowed', () => {
  const lines = profileOf({ workingCopy: '/home/ann/a.b (c) [d] "e" \\f' }).split('\n');
  const at = lines.findIndex((l) => l.startsWith('(deny file-write* (regex '));
  assert.ok(at > lines.findIndex((l) => l.startsWith('(allow file-write*')));
  const source = JSON.parse(lines[at].slice('(deny file-write* (regex '.length, -2));
  const re = new RegExp(source);
  const wc = '/home/ann/a.b (c) [d] "e" \\f';
  const names = ['.gitconfig', '.gitmodules', '.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', '.ripgreprc', '.mcp.json',
    '.vscode', '.idea', '.claude/commands', '.claude/agents', '.git/hooks', '.git/config'];
  for (const n of names) for (const p of [n, 'x/y/' + n, n + '/z']) assert.match(wc + '/' + p, re, p);
  for (const p of ['a.gitconfig', '.mcp.jsonx', '.claude/settings.json', '.git/index', 'src/config']) assert.doesNotMatch(wc + '/' + p, re, p);
  assert.doesNotMatch('/home/ann/aXb (c) [d] "e" \\f/.mcp.json', re);
});

// Found live: a working copy renamed into the temporary directory carried its .git out of the path rule.
test('seatbeltProfile: the working copy and its ancestors cannot be renamed away from the .git rule', () => {
  const lines = profileOf().split('\n');
  const moved = lines.indexOf('(deny file-write-unlink file-write-create (literal "/home/ann/work/copy") (literal "/home/ann/work") (literal "/home/ann") (literal "/home"))');
  assert.ok(moved > lines.findIndex((l) => l.startsWith('(allow file-write*')));
});

test('seatbeltProfile: every home of a list is denied', () => {
  assert.ok(profileOf({ home: [HOME, '/srv/ann'] }).includes('(deny file-read* (subpath "/home/ann") (subpath "/srv/ann") '));
  for (const home of [undefined, '', [], ['']]) assert.throws(() => profileOf({ home }), TypeError, JSON.stringify(home));
});

test('a path with a quote or a space is escaped, a newline or a relative or root path is refused', () => {
  const odd = '/home/ann/my "copy") (allow default) \\x';
  const line = profileOf({ workingCopy: odd }).split('\n').find((l) => l.startsWith('(allow file-write*'));
  assert.ok(line.startsWith('(allow file-write* (subpath "/home/ann/my \\"copy\\") (allow default) \\\\x") '), line);
  const bad = ['/a\nb', '/a\u0000b', '/a\u007fb', '/a\u0085b', '/a\ud800b', 'rel/a', '', '/', '/a/', '/a/../b', '/a//b', undefined, 7];
  for (const value of bad) {
    for (const over of [{ workingCopy: value }, { tmpDir: value }, { home: value }, { readPaths: [value] }]) {
      assert.throws(() => profileOf(over), TypeError, JSON.stringify(over));
    }
  }
  assert.throws(() => profileOf({ readPaths: '/opt/tool' }), TypeError);
});

test('seatbeltProfile refuses a path that would re-open home or another closed root', () => {
  for (const value of [HOME, '/home', '/private', '/private/tmp', '/private/var/folders', '/Library', '/Volumes', '/HOME/Ann', '/private/TMP']) {
    for (const over of [{ workingCopy: value }, { tmpDir: value }, { readPaths: [value] }]) {
      assert.throws(() => profileOf(over), TypeError, JSON.stringify(over));
    }
  }
  assert.ok(profileOf({ workingCopy: '/private/tmp/copy', readPaths: ['/home/ann/.nvm/v'] }));
});

test('assertNotHome refuses home, an ancestor of it, / and a link to it, for a read path and for the working copy, and passes a path inside home', () => {
  const links = { '/opt/home-link': HOME, '/opt/parent-link': '/home', '/srv/ann': '/data/ann' };
  const realpath = (p) => links[p] || p;
  const seams = { homes: [HOME, '/srv/ann'], realpath };
  for (const p of [HOME, HOME + '/', '/home/ann/../ann', '/home', '/', '/opt/home-link', '/opt/parent-link', '/srv/ann', '/srv', '/data/ann', '/data', '/Home/ANN']) {
    assert.throws(() => assertNotHome([p], seams), TypeError, p);
    assert.throws(() => assertNotHome(['/home/ann/work', p], seams), TypeError, p);
  }
  assert.doesNotThrow(() => assertNotHome(['/home/ann/work', '/home/annabel', '/opt/tool', '/srv/ann/x', '/data/ann/x'], seams));
  assert.doesNotThrow(() => assertNotHome([], seams));
});

test('assertNotHome fails closed: no home, a non-string path, or a path that cannot be resolved', () => {
  for (const homes of [undefined, [], [undefined, '']]) assert.throws(() => assertNotHome(['/a'], { homes, realpath: identity }), TypeError);
  assert.throws(() => assertNotHome([undefined], { homes: [HOME], realpath: identity }), TypeError);
  assert.throws(() => assertNotHome(['/a'], { homes: [HOME], realpath: () => null }), /cannot be resolved/);
  assert.throws(() => assertNotHome(['/a'], { homes: [HOME] }), /cannot be resolved/);
  assert.throws(() => assertNotHome(['/a'], { homes: [HOME], realpath: (p) => { if (p === '/a') throw new Error('EACCES'); return p; } }), TypeError);
  // A home that cannot be resolved still guards as given.
  const homeFails = (p) => { if (p === HOME) throw new Error('ENOENT'); return p; };
  assert.throws(() => assertNotHome(['/home'], { homes: [HOME], realpath: homeFails }), TypeError);
  assert.doesNotThrow(() => assertNotHome(['/a'], { homes: [HOME], realpath: homeFails }));
});

test('assertCommand takes one non-empty line', () => {
  for (const c of ['npm test', 'FOO=1 npm test && echo "ok"']) assert.doesNotThrow(() => assertCommand(c));
  for (const c of ['', '   ', 'a\nb', 'a\rb', 'a\u0000b', undefined, null, 7, ['a']]) assert.throws(() => assertCommand(c), TypeError, JSON.stringify(c));
});

// A machine with one node under home, npm as a script inside it, and a shebang tool elsewhere.
const NODE = '/home/ann/.nvm/v22';
function machine(over = {}) {
  const found = { node: NODE + '/bin/node', npm: NODE + '/bin/npm', tool: '/opt/tool/bin/tool', inhome: '/home/ann/bin/x', top: '/home/ann/top', sh: '/bin/sh' };
  const real = { [NODE + '/bin/npm']: NODE + '/lib/npm/bin/npm-cli.js' };
  const lines = { [NODE + '/lib/npm/bin/npm-cli.js']: '#!/usr/bin/env node', '/opt/tool/bin/tool': '#!/usr/bin/env -S node --x' };
  return {
    lookup: (n) => found[n] || null,
    realpath: (p) => real[p] || p,
    firstLine: (p) => lines[p] || 'binary',
    isExecutable: () => true,
    homes: [HOME],
    ...over,
  };
}

test('toolchainRoots: the parent of bin, the shebang interpreter one level deep, and a covered root dropped', () => {
  assert.deepStrictEqual(toolchainRoots('node --test', machine()), [NODE]);
  assert.deepStrictEqual(toolchainRoots('npm test', machine()), [NODE]);
  assert.deepStrictEqual(toolchainRoots('tool run', machine()), ['/opt/tool', NODE]);
  assert.deepStrictEqual(toolchainRoots('/opt/tool/bin/tool run', machine()), ['/opt/tool', NODE]);
  assert.deepStrictEqual(toolchainRoots('sh run', machine()), ['/bin']);
});

test('toolchainRoots: home refused, as a root and as its fallback, for either home', () => {
  assert.deepStrictEqual(toolchainRoots('inhome', machine()), ['/home/ann/bin']);
  assert.deepStrictEqual(toolchainRoots('top', machine()), []);
  assert.deepStrictEqual(toolchainRoots('tool', machine({ homes: ['/nope', '/opt/tool/bin'], firstLine: () => '' })), []);
  assert.deepStrictEqual(toolchainRoots('tool', machine({ lookup: () => '/private/bin/x', firstLine: () => '' })), ['/private/bin']);
  for (const homes of [undefined, [], ['']]) assert.deepStrictEqual(toolchainRoots('node', machine({ homes })), []);
});

test('toolchainRoots: an unknown env option, a relative word or an unknown name adds nothing', () => {
  assert.deepStrictEqual(toolchainRoots('tool', machine({ firstLine: () => '#!/usr/bin/env -P /x node' })), ['/opt/tool']);
  assert.deepStrictEqual(toolchainRoots('tool', machine({ firstLine: () => '#!/usr/bin/env -u A B=1 node' })), ['/opt/tool', NODE]);
  for (const c of ['./run.sh', 'bin/run', 'absent', 'FOO=1 node']) assert.deepStrictEqual(toolchainRoots(c, machine()), [], c);
});

test('toolchainRoots: a throwing seam, a missing seam or a non-absolute answer adds nothing', () => {
  const boom = () => { throw new Error('boom'); };
  assert.deepStrictEqual(toolchainRoots('tool', machine({ lookup: boom })), []);
  assert.deepStrictEqual(toolchainRoots('tool', machine({ realpath: boom })), []);
  assert.deepStrictEqual(toolchainRoots('tool', machine({ isExecutable: boom })), []);
  assert.deepStrictEqual(toolchainRoots('tool', machine({ isExecutable: undefined })), []);
  for (const said of [false, 'yes']) assert.deepStrictEqual(toolchainRoots('tool', machine({ isExecutable: () => said })), []);
  assert.deepStrictEqual(toolchainRoots('tool', machine({ firstLine: boom })), ['/opt/tool']);
  for (const answer of ['rel/bin/x', '', null, 7, '/a/../bin/x']) {
    assert.deepStrictEqual(toolchainRoots('tool', machine({ realpath: (p) => (p === HOME ? p : answer) })), [], JSON.stringify(answer));
  }
});
