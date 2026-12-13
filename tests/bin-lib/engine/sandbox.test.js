'use strict';
// The engine's sandbox builders (#6383): pure, so every case runs on every host with POSIX strings.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const {
  PROBED_PLATFORMS, SANDBOX_EXEC, workerSettings, workerArgs, workerEnv, testEnv,
  seatbeltProfile, assertNotHome, assertCommand, toolchainRoots, TEST_ENV,
  PNPM_TMP_FOLDERS, pnpmTmpFolders, installProfile, installEnv, PROTECTED_NAMES,
} = require(path.join(LIB, 'engine', 'sandbox'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const { loadRelease } = require(path.join(LIB, 'engine', 'release'));

const BUILD = ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash'];

// The regex of the profile line that starts with `prefix (regex `, which must come after line index `after`.
const regexIn = (lines, prefix, after = -1) => {
  const at = lines.findIndex((l) => l.startsWith(prefix + ' (regex '));
  assert.ok(at > after, prefix);
  return new RegExp(JSON.parse(lines[at].slice((prefix + ' (regex ').length, -2)));
};
const REVIEW = ['Read', 'Grep', 'Glob'];
// Not an account: a made-up home, kept off the real `/Users` tree so no test names one.
const HOME = '/home/ann';
const DENY = ['Bash(gh *)', 'Bash(git push *)', 'Bash(git commit *)', 'Bash(git add *)', 'Bash(curl *)', 'Bash(wget *)'];
const GIT = ['Bash(git status *)', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)', 'Bash(git ls-files *)'];
const ENGINE = '/home/ann/.claude-tweaks/engine';
const TOKENS = `${ENGINE}/github-tokens`;
const profileOf = (over = {}) => seatbeltProfile({
  workingCopy: '/home/ann/work/copy', tmpDir: '/home/ann/state/tmp', home: HOME, readPaths: ['/opt/tool'], tokensDirs: [TOKENS], ...over,
});
const identity = (p) => p;
const CLOSED = ['/Users', '/home', '/root', '/mnt', '/media', '/run/media', '/Volumes', '/srv', '/private/tmp', '/private/var/folders', '/Library/Keychains'];
const closedFilters = CLOSED.map((p) => `(subpath "${p}")`).join(' ');

test('the probed platforms and the sandbox program are pinned', () => {
  assert.deepStrictEqual(PROBED_PLATFORMS, ['darwin']);
  assert.ok(Object.isFrozen(PROBED_PLATFORMS));
  assert.equal(SANDBOX_EXEC, '/usr/bin/sandbox-exec');
});

const GIT_PATHS = ['/srv/copy/.git', '/srv/main/.git'];
const DENY_READ = [TOKENS];

test('workerSettings pins the exact allow, deny and sandbox block for Build', () => {
  assert.deepStrictEqual(workerSettings({ tools: BUILD, testCommand: 'npm test', readPaths: ['/opt/tool'], denyWrite: GIT_PATHS, denyRead: DENY_READ }), {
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
      filesystem: { allowRead: ['/opt/tool'], denyWrite: GIT_PATHS, denyRead: DENY_READ },
    },
  });
});

test('workerSettings with Bash and no test command allows only the git commands', () => {
  for (const testCommand of [undefined, null]) {
    const s = workerSettings({ tools: ['Read', 'Bash'], testCommand, denyWrite: GIT_PATHS, denyRead: DENY_READ });
    assert.deepStrictEqual(s.permissions.allow, ['Read', ...GIT]);
    assert.deepStrictEqual(s.sandbox.filesystem.allowRead, []);
  }
});

test('workerSettings for Review has no Bash rule and denies Edit and Write', () => {
  const { permissions } = workerSettings({ tools: REVIEW, testCommand: 'npm test', denyWrite: GIT_PATHS, denyRead: DENY_READ });
  assert.deepStrictEqual(permissions.allow, REVIEW);
  assert.deepStrictEqual(permissions.deny, [...DENY, 'Edit', 'Write']);
});

test('workerSettings refuses git directories that are left out, unsafe, or read as a pattern by the CLI', () => {
  const settings = (denyWrite) => workerSettings({ tools: BUILD, testCommand: 'npm test', denyWrite, denyRead: DENY_READ });
  assert.doesNotThrow(() => settings(GIT_PATHS));
  for (const denyWrite of [undefined, null, '/a', ['rel'], ['/a/../b'], ['/a\nb'], ['/a/*/.git'], ['/a?/.git'], ['/a[b]/.git'], ['/a{b}/.git']]) {
    assert.throws(() => settings(denyWrite), TypeError, JSON.stringify(denyWrite));
  }
});

test('workerSettings refuses a test command an allow rule cannot hold, and an unsafe read path', () => {
  for (const testCommand of ['', ' npm test', 'npm test ', 'npm  test', 'npm test; ls', 'npm test)', 'npm *', 'npm\ntest', 7]) {
    assert.throws(() => workerSettings({ tools: BUILD, testCommand, denyWrite: GIT_PATHS, denyRead: DENY_READ }), /the test command must/, JSON.stringify(testCommand));
  }
  for (const entry of ['/', 'rel', '/a/../b', '/a/', '/a\nb', 7]) {
    assert.throws(() => workerSettings({ tools: BUILD, readPaths: [entry], denyWrite: GIT_PATHS, denyRead: DENY_READ }), /readPaths entry/, JSON.stringify(entry));
  }
});

test('no settings or arguments carry a bypass, additionalDirectories or add-dir', () => {
  for (const tools of [BUILD, REVIEW]) {
    const text = JSON.stringify([
      workerSettings({ tools, testCommand: 'npm test', readPaths: ['/opt/tool'], denyWrite: GIT_PATHS, denyRead: DENY_READ }),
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

test('AC1.1 AC1.2: testEnv pins HOME and TMPDIR to the private directory, an empty git config, and no token', () => {
  const parent = {
    PATH: '/bin', HOME, USER: 'ann', TMPDIR: '/t', LANG: 'C', CLAUDE_CONFIG_DIR: '/c',
    GH_TOKEN: 'x', GITHUB_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', GIT_CONFIG_GLOBAL: '/evil',
  };
  const env = testEnv(parent, { tmpDir: '/srv/run/tmp' });
  assert.deepStrictEqual(env, {
    PATH: '/bin', HOME: path.join('/srv/run/tmp', 'home'), USER: 'ann', LANG: 'C', TMPDIR: '/srv/run/tmp',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  });
  assert.ok(!env.TMPDIR.startsWith(env.HOME), 'TMPDIR is not under HOME');
  assert.ok(env.HOME.startsWith(env.TMPDIR), 'HOME is under the private directory');
  assert.deepStrictEqual(
    Object.keys(testEnv({ ...parent, GIT_DIR: '/x', GIT_WORK_TREE: '/y' }, { tmpDir: '/t' })).filter((k) => k.startsWith('GIT_')).sort(),
    ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'],
  );
});

test('seatbeltProfile: default deny, no network rule, no SecurityServer lookup', () => {
  const text = profileOf();
  assert.ok(text.startsWith('(version 1)\n(deny default)\n'));
  assert.doesNotMatch(text, /network/);
  assert.doesNotMatch(text, /SecurityServer|securityd/);
  assert.deepStrictEqual(text.split('\n').filter((l) => l.includes('/dev/') && l.includes('tty')), ['(deny file-read* (regex "^/dev/(tty|pty|console)"))']);
  assert.ok(text.indexOf('(deny file-read* (regex "^/dev/(tty|pty|console)"))') > text.indexOf('(allow file-read*)'));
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
  const closed = at(`(deny file-read* (subpath "/home/ann") ${closedFilters})`);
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

test('seatbeltProfile: the names the CLI protects, and .git, are denied at any depth after the working copy is allowed', () => {
  const wc = '/home/ann/a.b (c) [d] "e" \\f';
  const lines = profileOf({ workingCopy: wc }).split('\n');
  const writable = lines.findIndex((l) => l.startsWith('(allow file-write*'));
  const regexOf = (prefix) => regexIn(lines, prefix, writable);
  const names = ['.gitconfig', '.gitmodules', '.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', '.ripgreprc', '.mcp.json', '.vscode', '.idea',
    '.claude/commands', '.claude/agents', '.claude/skills', '.claude/hooks', '.claude/settings.json', '.claude/settings.local.json', '.git'];
  const denied = regexOf('(deny file-write*');
  for (const n of names) for (const p of [n, 'x/y/' + n, n + '/z']) assert.match(wc + '/' + p, denied, p);
  for (const p of ['a.gitconfig', '.mcp.jsonx', '.claude', '.claude/note', '.gitignore', 'a.git', 'src/config']) assert.doesNotMatch(wc + '/' + p, denied, p);
  assert.doesNotMatch('/home/ann/aXb (c) [d] "e" \\f/.mcp.json', denied);
  // A directory that would hold a protected name cannot be renamed into place.
  const pinned = regexOf('(deny file-write-unlink file-write-create');
  for (const p of ['.claude', 'x/y/.claude']) assert.match(wc + '/' + p, pinned, p);
  for (const p of ['.claude/note', 'a.claude', 'src']) assert.doesNotMatch(wc + '/' + p, pinned, p);
});

test('PROTECTED_NAMES is the one list the Seatbelt profile and the door read', () => {
  const wc = '/home/ann/work/copy';
  const denied = regexIn(profileOf({ workingCopy: wc }).split('\n'), '(deny file-write*');
  for (const n of PROTECTED_NAMES) assert.match(wc + '/' + n, denied, n);
  assert.strictEqual(loadRelease().protectedNames, PROTECTED_NAMES);
});

// Found live: a working copy renamed into the temporary directory carried its .git out of the path rule.
test('seatbeltProfile: the working copy, the temporary directory and their ancestors cannot be renamed or replaced', () => {
  const lines = profileOf().split('\n');
  const moved = lines.indexOf('(deny file-write-unlink file-write-create (literal "/home/ann/work/copy") (literal "/home/ann/work") (literal "/home/ann") (literal "/home") (literal "/home/ann/state/tmp") (literal "/home/ann/state"))');
  assert.ok(moved > lines.findIndex((l) => l.startsWith('(allow file-write*')));
});

test('seatbeltProfile: every home of a list is denied', () => {
  assert.ok(profileOf({ home: [HOME, '/srv/ann'] }).includes(`(deny file-read* (subpath "/home/ann") (subpath "/srv/ann") ${closedFilters})`));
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
  for (const value of [HOME, '/private', '/Library', '/run', '/System', '/System/Volumes', '/HOME/Ann', '/private/TMP', ...CLOSED]) {
    for (const over of [{ workingCopy: value }, { tmpDir: value }, { readPaths: [value] }]) {
      assert.throws(() => profileOf(over), TypeError, JSON.stringify(over));
    }
  }
  assert.ok(profileOf({ workingCopy: '/private/tmp/copy', readPaths: ['/home/ann/.nvm/v'] }));
});

test('seatbeltProfile refuses a path spelled under the data volume, a home included', () => {
  for (const value of ['/System/Volumes/Data', '/System/Volumes/Data/home/ann/x', '/system/volumes/DATA/home/ann']) {
    for (const over of [{ workingCopy: value }, { tmpDir: value }, { home: value }, { home: [HOME, value] }, { readPaths: [value] }]) {
      assert.throws(() => profileOf(over), /data volume/, JSON.stringify(over));
    }
  }
  assert.ok(profileOf({ readPaths: ['/System/Library/Frameworks', '/System/Volumes/Database'] }));
});

test('a path or a home under a path-resolution prefix is refused', () => {
  const d = '/System/Volumes/Data';
  for (const value of ['/.nofollow', '/.nofollow/home/ann/x', '/.resolve/1/home/ann/x', '/.vol/1/2', '/.VOL/1/2']) {
    for (const over of [{ workingCopy: value }, { tmpDir: value }, { home: value }, { home: [HOME, value] }, { readPaths: [value] }]) {
      assert.throws(() => profileOf(over), /path-resolution prefix/, JSON.stringify(over));
    }
    for (const p of [value, d + value]) {
      assert.throws(() => assertNotHome([p], { homes: [HOME], realpath: identity }), TypeError, p);
      assert.throws(() => assertNotHome(['/opt/x'], { homes: [HOME], realpath: (q) => (q === '/opt/x' ? p : q) }), TypeError, p);
      assert.throws(() => assertNotHome(['/opt/x'], { homes: [HOME, p], realpath: identity }), /path-resolution prefix/, p);
      assert.deepStrictEqual(toolchainRoots('tool', machine({ homes: [HOME, p] })), [], p);
    }
    assert.deepStrictEqual(toolchainRoots('tool', machine({ lookup: () => value + '/bin/x', firstLine: () => '' })), [], value);
  }
  assert.ok(profileOf({ readPaths: ['/.nofollowed', '/opt/.vol'] }));
});

test('seatbeltProfile refuses a temporary directory inside the working copy, and the reverse', () => {
  const pairs = [['/home/ann/w', '/home/ann/w/tmp'], ['/home/ann/w/copy', '/home/ann/w'], ['/home/ann/w', '/home/ann/W/tmp'], ['/home/ann/w', '/home/ann/w']];
  for (const [workingCopy, tmpDir] of pairs) assert.throws(() => profileOf({ workingCopy, tmpDir }), /must not hold/, tmpDir);
  assert.ok(profileOf({ workingCopy: '/home/ann/w', tmpDir: '/home/ann/w2' }));
});

test('assertNotHome compares without the data volume prefix, and refuses the volume itself', () => {
  const seams = { homes: [HOME], realpath: identity };
  const d = '/System/Volumes/Data';
  for (const p of [d, d + '/home', d + '/home/ann', '/SYSTEM/volumes/data/home/ann', d + d + '/home', '/System', '/System/Volumes', '/system/Volumes']) {
    assert.throws(() => assertNotHome([p], seams), TypeError, p);
  }
  assert.throws(() => assertNotHome(['/home'], { homes: [d + '/home/ann'], realpath: identity }), TypeError);
  assert.doesNotThrow(() => assertNotHome([d + '/home/ann/work', '/System/Library', '/System/Volumes/Database'], seams));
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
  assert.throws(() => assertNotHome(['/a'], { homes: [HOME], realpath: () => 'rel/a' }), /cannot be resolved/);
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

test('toolchainRoots: a dot-directory directly in a home opens its bin only', () => {
  const at = (found, over) => toolchainRoots('tool', machine({ lookup: () => found, firstLine: () => '', ...over }));
  assert.deepStrictEqual(at('/home/ann/.cargo/bin/x'), ['/home/ann/.cargo/bin']);
  assert.deepStrictEqual(at('/Home/ANN/.local/bin/x'), ['/Home/ANN/.local/bin']);
  assert.deepStrictEqual(at('/data/ann/.cargo/bin/x', { realpath: (p) => (p === HOME ? '/data/ann' : p) }), ['/data/ann/.cargo/bin']);
  assert.deepStrictEqual(at('/home/ann/.cargo/bin/x', { homes: [HOME + '/'] }), ['/home/ann/.cargo/bin']);
  assert.deepStrictEqual(at('/home/ann/.nvm/versions/node/v1/bin/x'), ['/home/ann/.nvm/versions/node/v1']);
  assert.deepStrictEqual(at('/home/.x/bin/x'), ['/home/.x']);
  assert.deepStrictEqual(at('/home/ann/x/.y/bin/x'), ['/home/ann/x/.y']);
  assert.deepStrictEqual(at('/home/ann/tools/bin/x'), ['/home/ann/tools']);
  assert.deepStrictEqual(at('/opt/.cargo/bin/x'), ['/opt/.cargo']);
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

test("AC17.1: the token folder's read denial is the last rule matching a token file, even with a read path holding the engine folder", () => {
  const lines = profileOf({ readPaths: ['/home/ann/.claude-tweaks', '/opt/tool'] }).split('\n');
  const denial = `(deny file-read* (subpath "${TOKENS}"))`;
  const matching = lines.map((l, i) => [l, i]).filter(([l]) => l.includes('github-tokens'));
  assert.deepStrictEqual(matching.map(([l]) => l), [denial]);
  const at = matching[0][1];
  lines.forEach((l, i) => {
    if (l.startsWith('(allow file-read*') || l.startsWith('(allow file-read-metadata')) assert.ok(i < at, l);
  });
  assert.ok(at < lines.findIndex((l) => l.startsWith('(allow file-write*')), 'placed before the write rules');
});

test('seatbeltProfile refuses missing, empty or unsafe tokensDirs', () => {
  for (const tokensDirs of [undefined, null, '', [], 'x', ['rel'], ['/a/../b'], ['/a/'], [7]]) {
    assert.throws(() => profileOf({ tokensDirs }), TypeError, JSON.stringify(tokensDirs));
  }
});

test('workerSettings refuses an empty denyRead', () => {
  assert.throws(() => workerSettings({ tools: BUILD, testCommand: 'npm test', denyWrite: GIT_PATHS, denyRead: [] }), TypeError);
});

test('TEST_ENV is exported and names the variables a test command keeps', () => {
  assert.deepStrictEqual([...TEST_ENV], ['PATH', 'HOME', 'USER', 'LANG']);
  assert.ok(Object.isFrozen(TEST_ENV));
});

test('workerSettings emits denyRead and refuses a read path that holds a denied folder', () => {
  const s = workerSettings({ tools: BUILD, testCommand: 'npm test', denyWrite: GIT_PATHS, denyRead: DENY_READ });
  assert.deepStrictEqual(s.sandbox.filesystem.denyRead, DENY_READ);
  assert.notStrictEqual(s.sandbox.filesystem.denyRead, DENY_READ);
  for (const readPath of [ENGINE, '/home/ann/.claude-tweaks', TOKENS]) {
    assert.throws(
      () => workerSettings({ tools: BUILD, readPaths: [readPath], denyWrite: GIT_PATHS, denyRead: DENY_READ }),
      (err) => err instanceof TypeError && err.message.includes(TOKENS), readPath,
    );
  }
  assert.doesNotThrow(() => workerSettings({ tools: BUILD, readPaths: [`${ENGINE}/other`], denyWrite: GIT_PATHS, denyRead: DENY_READ }));
  for (const denyRead of [undefined, null, '/a', ['rel'], ['/a/../b'], ['/a/*/tokens'], ['/a?'], ['/a[b]'], ['/a{b}']]) {
    assert.throws(() => workerSettings({ tools: BUILD, denyWrite: GIT_PATHS, denyRead }), TypeError, JSON.stringify(denyRead));
  }
});

// The install step (#6478).
const STORE = '/home/ann/state/test-packages-0123456789abcdef/store';
const PKG_HOME = '/home/ann/state/test-packages-0123456789abcdef/home';
const installOf = (over = {}) => installProfile({
  workingCopy: '/home/ann/work/copy', tmpDir: '/home/ann/state/tmp', home: HOME, readPaths: ['/opt/tool'], tokensDirs: [TOKENS],
  writePaths: [STORE], fixedPaths: [STORE], proxyPort: 4567, ...over,
});

test('installProfile: the test profile, then the write paths, then the fixed paths\' unlink and create denial, then loopback to the proxy port, then the token denial last', () => {
  const text = installOf();
  const prefix = profileOf();
  assert.ok(text.startsWith(prefix + '\n'));
  assert.deepStrictEqual(text.slice(prefix.length + 1).split('\n'), [
    `(allow file-read* file-write* (subpath "${STORE}"))`,
    `(deny file-write-unlink file-write-create (literal "${STORE}") (literal "${path.posix.dirname(STORE)}") (literal "/home/ann/state") (literal "/home/ann") (literal "/home"))`,
    '(allow network-outbound (remote ip "localhost:4567"))',
    `(deny file-read* file-write* (subpath "${TOKENS}"))`,
  ]);
  assert.ok(!prefix.includes('network'), 'a card with no install keeps a profile with no network rule');
});

test('installProfile accepts pnpm\'s three /tmp folders and several write paths', () => {
  const folders = pnpmTmpFolders(501);
  const text = installOf({ writePaths: [STORE, PKG_HOME, ...folders] });
  for (const p of [STORE, PKG_HOME, ...folders]) assert.ok(text.includes(`(subpath "${p}")`), p);
});

test('installProfile refuses a write path that is home, holds home, holds a closed root, holds the working copy or a token folder, and an empty list or a bad port', () => {
  const bad = ['/home/ann', '/home', '/', '/private', '/home/ann/work', '/home/ann/work/copy', '/home/ann/work/copy/sub', ENGINE, 'rel', '/a/../b'];
  for (const p of bad) assert.throws(() => installOf({ writePaths: [p] }), TypeError, p);
  assert.throws(() => installOf({ writePaths: [TOKENS] }), TypeError);
  // Only the home check refuses this one: a second home outside every closed root, named as the write path.
  assert.throws(() => installOf({ home: [HOME, '/opt/h'], writePaths: ['/opt/h'] }), /home directory or holds one/);
  // Only the temporary-directory check refuses this one: the parent of the temporary directory, outside home and the working copy.
  assert.throws(() => installOf({ tmpDir: '/opt/state/tmp', writePaths: ['/opt/state'] }), /holds the temporary directory/);
  assert.throws(() => installOf({ writePaths: [] }), TypeError);
  assert.throws(() => installOf({ writePaths: undefined }), TypeError);
  for (const proxyPort of [0, 65536, -1, 1.5, '4567', undefined, NaN]) assert.throws(() => installOf({ proxyPort }), TypeError, String(proxyPort));
});

test('installProfile denies removing, renaming or creating the store and home, and leaves pnpm\'s /tmp folders creatable', () => {
  const folders = pnpmTmpFolders(501);
  const text = installOf({ writePaths: [STORE, PKG_HOME, ...folders], fixedPaths: [STORE, PKG_HOME] });
  const lines = text.split('\n');
  const deny = lines.filter((l) => l.startsWith('(deny file-write-unlink file-write-create (literal'));
  // The base profile's own line for the working copy and tmpDir, then the install's for the store and home.
  assert.equal(deny.length, 2, deny.join('\n'));
  const fixed = deny[1];
  for (const p of [STORE, PKG_HOME, path.posix.dirname(STORE)]) assert.ok(fixed.includes(`(literal "${p}")`), p);
  for (const p of folders) assert.ok(!fixed.includes(p), `${p} is not fixed: pnpm may create it`);
  // After the write allowance, so it is the rule that matches the store and home themselves.
  assert.ok(lines.indexOf(fixed) > lines.indexOf(lines.find((l) => l.startsWith('(allow file-read* file-write* (subpath'))));
});

test('installProfile refuses missing or empty fixedPaths and a fixed path that is not a write path', () => {
  assert.throws(() => installOf({ fixedPaths: undefined }), TypeError);
  assert.throws(() => installOf({ fixedPaths: [] }), /fixedPaths must name at least one folder/);
  assert.throws(() => installOf({ fixedPaths: ['rel'] }), TypeError);
  assert.throws(() => installOf({ fixedPaths: [PKG_HOME] }), /is not one of the write paths/);
});

test('pnpmTmpFolders names the three folders under /private/tmp with the uid', () => {
  assert.deepStrictEqual(PNPM_TMP_FOLDERS, ['pnpm-store-operation-locks', 'pnpm-dir-locks', 'pnpm-modules-swaps']);
  assert.ok(Object.isFrozen(PNPM_TMP_FOLDERS));
  assert.deepStrictEqual(pnpmTmpFolders(501), [
    '/private/tmp/pnpm-store-operation-locks-501', '/private/tmp/pnpm-dir-locks-501', '/private/tmp/pnpm-modules-swaps-501',
  ]);
  for (const uid of [-1, 1.5, '501', undefined, NaN]) assert.throws(() => pnpmTmpFolders(uid), TypeError, String(uid));
});

test('installEnv adds PNPM_HOME, pnpm_config_store_dir and the four proxy variables to testEnv', () => {
  const parent = { PATH: '/bin', HOME, USER: 'ann', LANG: 'C', GH_TOKEN: 'x' };
  const url = 'http://127.0.0.1:4567';
  assert.deepStrictEqual(installEnv(parent, { tmpDir: '/srv/run/tmp', packageHome: PKG_HOME, packageStore: STORE, proxyUrl: url }), {
    ...testEnv(parent, { tmpDir: '/srv/run/tmp' }), PNPM_HOME: PKG_HOME, pnpm_config_store_dir: STORE,
    HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: url, http_proxy: url,
  });
});

test('testEnv without packageHome is unchanged, and with it adds PNPM_HOME alone', () => {
  const parent = { PATH: '/bin', HOME, USER: 'ann', LANG: 'C', GH_TOKEN: 'x' };
  const today = {
    PATH: '/bin', HOME: path.join('/srv/run/tmp', 'home'), USER: 'ann', LANG: 'C', TMPDIR: '/srv/run/tmp',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  };
  assert.deepStrictEqual(testEnv(parent, { tmpDir: '/srv/run/tmp' }), today);
  assert.deepStrictEqual(testEnv(parent, { tmpDir: '/srv/run/tmp', packageHome: undefined }), today);
  assert.deepStrictEqual(testEnv(parent, { tmpDir: '/srv/run/tmp', packageHome: PKG_HOME }), { ...today, PNPM_HOME: PKG_HOME });
});

test('workerEnv sets PNPM_HOME only from packageHome, never from the parent', () => {
  const parent = { PATH: '/bin', HOME, PNPM_HOME: '/home/ann/Library/pnpm' };
  assert.deepStrictEqual(workerEnv(parent, { commandOutput: 5 }), { PATH: '/bin', HOME, BASH_MAX_OUTPUT_LENGTH: '5' });
  assert.deepStrictEqual(workerEnv(parent, { commandOutput: 5, packageHome: PKG_HOME }), { PATH: '/bin', HOME, BASH_MAX_OUTPUT_LENGTH: '5', PNPM_HOME: PKG_HOME });
});

test('paths no longer exports packageStore or packageHome: the package folders are per Test step', () => {
  assert.equal('packageStore' in paths, false);
  assert.equal('packageHome' in paths, false);
});

test('installProfile accepts a per-run package folder beside the install\'s own temporary directory', () => {
  // STORE and PKG_HOME lie in a `test-packages-<hex>` folder in the directory that holds tmpDir, as the Test step makes them.
  assert.doesNotThrow(() => installOf({ writePaths: [STORE, PKG_HOME, ...pnpmTmpFolders(501)] }));
  // The folder that holds both the per-run folder and the temporary directory is refused: it holds the temporary directory.
  assert.throws(() => installOf({ writePaths: ['/home/ann/state'] }), TypeError);
});
