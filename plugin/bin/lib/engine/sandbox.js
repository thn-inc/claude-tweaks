'use strict';
// The engine's sandbox builders (#6383): what a worker and a test command may do, as data. Pure: nothing here
// spawns a process or touches the file system.
//
// Source. The rights, the argument list and the toolchain derivation are copied, not imported, from
// plugin/bin/lib/driver/roles.js and worker.js, whose headers hold the fuller probe history.
//
// What the rights rest on. Probed on 2026-11-30 with Claude Code 2.1.325 on macOS (darwin, arm64), under a
// subscription login, with no TTY. Linux and Windows were not probed, so PROBED_PLATFORMS holds darwin alone. A
// change to either source file, to a rule here or to the CLI version needs a re-probe with
// tools/engine-sandbox-proof.js.
//
// - Worker. With the settings below, a command the worker ran was blocked from: `git push` over HTTPS, `gh api`,
//   `curl` (through the proxy: 403; without it: no name resolution), a raw socket, `ssh`, the keychain items of `gh`
//   and Claude Code, the gh, ssh, npm and Claude Code configuration, the keychains directory, listing home, and
//   writes to home and /tmp. The same attempts succeeded outside. `autoAllowBashIfSandboxed` defaults to true and
//   then admits any sandboxed command, so it is false. Read paths go through `allowRead`, never
//   `additionalDirectories`, which would also make them writable.
// - A worker and `.git`. The CLI's sandbox by itself protects `.git/config`, `.git/hooks` and a gitfile, and leaves the
//   rest of `.git` writable, a linked worktree's git directory and its common directory included. Measured with the
//   settings below but no `denyWrite`: an allowed `git log --output=<path>` wrote `x`, `index.x`, `HEAD.x`, `info/x`,
//   `refs/heads/x` and `objects/x` in `.git`, the last four of them in a linked worktree's common directory and the
//   first two in its own. The engine's own git later reads the index, HEAD, the refs and `info/attributes`. With
//   `denyWrite` each was refused (operation not permitted), and `git status`, `git diff` and `git log` still worked in
//   both. `denyWrite` names the working copy's own git directories; a repository in a subdirectory, which a worker's
//   test command can make, was not probed.
// - Two carve-outs of the CLI's own sandbox, which no setting here closes: `.gitconfig` in the home directory is
//   readable, and the CLI's per-user scratch root in /tmp is writable.
// - Programs a worker's read-only git starts. The probes above tried what git reads and writes, not the programs the
//   user's own git configuration names (`core.fsmonitor`, an external diff, a textconv filter). roles.js measured that
//   the bare forms start them and that each ran inside the command's sandbox; that was not measured again here.
// - Test command. The CLI has no command that runs a command in its sandbox, and `sandbox-exec` inside
//   `sandbox-exec` is refused, so a test command runs under seatbeltProfile, which reaches no more than a worker's
//   command: default deny, no network rule, no SecurityServer lookup. It blocked the same attempts, `.gitconfig`
//   included, so git dies without testEnv's empty configuration. The command's HOME is the `home` directory
//   under its private temporary directory (not that directory itself, so TMPDIR is not under HOME and the engine's
//   path scrubbing, which reads os.homedir(), leaves the temporary path alone), so `$HOME/.gitconfig` is absent: git
//   started without the GIT_* variables (a test that builds its own env) reads no global configuration instead of
//   dying on a denied read (#6453); npm's cache and logs land there too. The `home` directory is deliberately never
//   created: git needs none, and npm creates `~/.npm` itself under the writable temporary directory. The whole
//   `npm test` of this repository ran under these rules through tools/engine-sandbox-proof.js on 2026-11-30 and
//   exited 1: a setup fault of its suite, with denials of git configuration files (2108 lines), loopback listens,
//   an mkdtemp, a stat and 22 lines of other denials. The remaining failures are traced in
//   docs/engine-setup-measurements.md, "The real `npm test`".
// - Reads. The closed roots are those of the CLI's `blockReadsOutsideWorkingDirectories` (every user directory and
//   mount point, not home alone) and the probed temporary and keychain directories. Terminals are closed too: a
//   sandboxed command could open every one of the user's terminals for reading.
// - Writes. `.git` (directory or file) and PROTECTED_NAMES are unwritable at any depth of the working copy: the
//   engine's own git and other tools on the host run what they name. The rules go by path, so what a path rule
//   protects must not be renamed around it. Live probes, each now refused: the whole working copy renamed into the
//   temporary directory, its `.git/config` written there and renamed back; a directory prepared under another name
//   renamed to `.claude`; the temporary directory replaced by a link. Seatbelt matches letter case loosely on a
//   case-insensitive volume, so `.GIT` is covered. A hard link to a file outside the writable set was refused with
//   no rule of its own.
// - The data volume. `/System/Volumes/Data/...` names the same files as `/...`, realpath keeps that spelling, and
//   Seatbelt matches only the short one, so a rule written with it protects nothing. seatbeltProfile refuses it, and
//   the path-resolution prefixes (`/.nofollow`, `/.resolve`, `/.vol`), which name any file a third way.
// - Residuals. A directory built in the temporary directory that holds a nested `.git`, or a protected name, can be
//   renamed into the working copy: path rules see only the renamed directory (measured). The working copy's own
//   `.git` and `.claude` are not reachable this way. Measured: a nested `.git` or a gitlink makes a later
//   `git add -A`, `status`, `diff` or `commit -a` run that repository's `core.fsmonitor` program;
//   `--ignore-submodules=all` covers status and diff and does not cover add. So before any `git add`, engine code
//   must refuse a working copy that holds a nested `.git` or a gitlink (`git ls-files -s` mode 160000): the obligation
//   of the part that commits. A `.git` that is a link, or a one-line file, naming a directory in the working copy
//   protects only the link or file, and so does a `.claude` link the repository committed. A read path inside home is re-opened as given. A toolchain root is a whole prefix (an Intel Homebrew's `etc/` and `var/`
//   under /usr/local, a dot-directory's content when the binary is not in a `bin/`), except that a dot-directory
//   directly in a home (`~/.cargo` holds credentials) opens its `bin/` alone. Narrowing it is tracked in #5320. The
//   allow rule bounds a test command's first words, never what the command runs.
// - The token folder. The engine keeps hub tokens in `{engineDir}/github-tokens/`, and a test command or a worker must
//   not read one. The caller names the folder (paths.tokensDir), by its real form and, when it is a link, the link's
//   target too. seatbeltProfile puts `(deny file-read* (subpath "{tokens folder}"))` after every read allowance,
//   `(allow file-read-metadata ...)` included: the last matching rule wins, so a read path that holds the engine
//   folder (a toolchain root, a caller's path) cannot re-open it. Worker settings carry the folder in
//   `sandbox.filesystem.denyRead`. Measured 2026-12-03 (darwin, Claude Code 2.1.325): the CLI's settings carry
//   `denyRead`, and its precedence against `allowRead` was not probed, so workerSettings refuses a read path that
//   holds a denied folder instead of relying on one. Under seatbeltProfile `head -c 1` of a home file prints
//   `Operation not permitted` and exits 1, a missing file `No such file or directory`; the moved HOME hides the
//   keychain, so a test command's `security find-generic-password` proves nothing unless the login keychain is named
//   by its absolute path.
// - Other processes' environments. Seatbelt's default deny does not cover `process-info*`. Measured 2026-11-30 with
//   native code reading the environment of a same-user process outside (sysctl KERN_PROCARGS2, a planted token):
//   visible with no sandbox and under this profile without its `(deny process-info*)`, refused with it and under the
//   CLI's own sandbox, which carries the same denial. The kern.procargs denial alone did not stop it. The order
//   matters: the denial comes before the allowance for the same sandbox.
// - Dependencies (#6478). Measured 2026-12-04 on darwin arm64 with pnpm 9.15.0 switching to the pinned 12.21.0 and
//   Node 26. Two candidates. B: open a package store the card names, read-only, to the test sandbox. Refused: pnpm >= 12
//   writes its store's `index.db` and an operation lock (`ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK`) and three per-user
//   folders in /tmp, and a writable shared store would let a test command alter packages that every project on the
//   machine installs. A: an engine install step outside the test sandbox. Chosen. installProfile is the test profile
//   plus what that step needs: a package store and package manager home that are per Test step
//   (`<outDir>/test-packages-<hex>/{store,home}`, worker.js's `openPackages`), pnpm's three `/tmp/pnpm-*-<uid>`
//   folders, and loopback to the registry proxy's port. The host list lives in the proxy, because Seatbelt filters only
//   by address. Precedence, measured: an unfiltered allow appended after a filtered deny does not override it, so every
//   added rule is a filtered `subpath` rule, and the token folder's denial is repeated as the last line so no write
//   allowance re-opens it.
//   Why per step, not one store and home in the engine folder. Measured 2026-12-04 with pnpm 12.21.0: a build script in
//   the install sandbox can change what a later item installs or runs. (A) Altering a content-addressed file under the
//   store's `v11/files/` was detected: pnpm refetched it. (B) Altering the same package's copy under the store's
//   `v11/dir-clone-cache/` was not detected: a fresh clone's `node_modules` got the altered file. (C) Altering the
//   pinned pnpm's own files under the package manager home (`.tools/pnpm/12.21.0/`) was not detected: pnpm does not
//   verify its own copy, and every later install and test command runs it. So both are made per Test step and taken
//   away after the test command, and the shared-store residual is closed. The cost: every dependency-backed Test
//   step installs cold. Measured on Dispatch: 24 to 25 seconds per dependency-backed Test step, against 6 to 18
//   seconds with a shared store.
//   The store and home are writable to the install, and the test command later reads the home. Found at review,
//   2026-12-04: a build script could remove the home and put a link in its place, and the test command, which
//   resolved the home again after the install, would then read wherever the link pointed. So installProfile denies
//   removing, renaming or creating the store, the home and the folders above them (`fixedPaths`), and the test command
//   takes the home by the real path openPackages resolved before the install and refuses one that is no longer that
//   folder (worker.js's `fixedPackagePath`).
//   The Build worker (#6705) reads the same kind of per-step home, from Build's own install, through its `allowRead`
//   and `PNPM_HOME`, with its allow list unchanged. Measured 2026-12-06 on darwin arm64 with Claude Code 2.1.325 at
//   34494c5d30: the sandbox proof's `workerWithHome` leg had all 24 of its rows blocked
//   (docs/engine-setup-measurements.md).
//   Residuals. The three /tmp lock folders are fixed whatever TMPDIR is set to, which is why they are opened rather
//   than moved under the temporary directory. The install sandbox may create, remove and replace entries in them, links
//   included, and every pnpm the user runs, unsandboxed, uses those same folders. What that does to the user's own pnpm
//   beyond holding its locks (a denial of service) was not probed. On 2026-12-04 the folders held only empty `.lock`
//   files (`pnpm-store-operation-locks-<uid>`), and `pnpm-dir-locks-<uid>` and `pnpm-modules-swaps-<uid>` were empty
//   between operations. The registry serves whatever a lockfile names.
// - The explicit denials of the CLI's profile (its 2.1.325 source) were compared one by one. Here too: `process-info*`,
//   kern.procargs, the closed reads, the protected names at any depth, and the rename rules. Not
//   applicable: the denials on the CLI's proxy ports (the test profile has no network rule; the install profile's only
//   network rule is outbound to the proxy port on localhost, and under `(deny default)` bind stays denied), its
//   credential denials nested in a read path (no such list here), and those keeping a closed directory inside a
//   writable one in place (refused here).

const path = require('node:path');
const { isAncestorOrSelf } = require('../path-guard');
const { EFFORT_SCALE } = require('../model-profiles/profiles');

const posix = path.posix;
const PROBED_PLATFORMS = Object.freeze(['darwin']);
const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

// The data volume's own mount point: the same files under a second spelling.
const DATA_VOLUME = '/system/volumes/data';
// Closed to reads beside home; no path may re-open one of them whole.
const CLOSED_ROOTS = Object.freeze([
  '/Users', '/home', '/root', '/mnt', '/media', '/run/media', '/Volumes', '/srv',
  '/private/tmp', '/private/var/folders', '/Library/Keychains',
]);
// One list, two readers: the Seatbelt profile (`anyDepth`) and the door's `no-write-path` reason (release.js, then door.js `pathReason`).
// A name added here changes door verdicts too.
// What the CLI's sandbox keeps unwritable in its working directory (configuration other tools run), and all of `.git`.
const PROTECTED_NAMES = Object.freeze([
  '.gitconfig', '.gitmodules', '.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', '.ripgreprc', '.mcp.json',
  '.vscode', '.idea', '.claude/commands', '.claude/agents', '.claude/skills', '.claude/hooks', '.claude/settings.json',
  '.claude/settings.local.json', '.git',
]);
// Their parent directories: a prepared one must not be renamed into place.
const PROTECTED_PARENTS = Object.freeze([...new Set(PROTECTED_NAMES.map((n) => posix.dirname(n)).filter((d) => d !== '.'))]);
const GIT_RULES = Object.freeze(['Bash(git status *)', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)', 'Bash(git ls-files *)']);
// A second layer: the closed allow list already refuses these.
const DENY = Object.freeze(['Bash(gh *)', 'Bash(git push *)', 'Bash(git commit *)', 'Bash(git add *)', 'Bash(curl *)', 'Bash(wget *)']);
const WORKER_ENV = Object.freeze(['PATH', 'HOME', 'USER', 'TMPDIR', 'LANG', 'CLAUDE_CONFIG_DIR']);
const TEST_ENV = Object.freeze(['PATH', 'HOME', 'USER', 'LANG']);
const ALLOW_RULE_COMMAND = /^[A-Za-z0-9 ._\/:=-]+$/;
// A lone surrogate is refused with the control characters: JSON.stringify writes it as an escape Seatbelt reads differently.
const UNSAFE_PATH_CHARS = /[\p{Cc}\p{Cs}]/u;
// The CLI's sandbox reads a path that holds one of these as a pattern, and the rule would then not name the path.
const GLOB_CHARS = /[*?[\]{}]/;

// Paths are compared with letter case folded, as Seatbelt matches them on a case-insensitive volume.
const fold = (p) => posix.normalize(p).normalize('NFC').toLowerCase();
const onDataVolume = (p) => isAncestorOrSelf(DATA_VOLUME, fold(p), { pathImpl: posix });
function comparable(p) {
  let out = fold(p);
  while (onDataVolume(out)) out = out.slice(DATA_VOLUME.length) || '/';
  return out;
}
const prefixed = (p) => /^\/\.(nofollow|resolve|vol)(\/|$)/.test(comparable(p));
const holds = (ancestor, p) => isAncestorOrSelf(comparable(ancestor), comparable(p), { pathImpl: posix });
// True when `candidate` is the root, a guarded directory or an ancestor of one, holds the data volume, or has a prefix
// under which no comparison holds.
const reopens = (candidate, guarded) => prefixed(candidate)
  || isAncestorOrSelf(comparable(candidate), DATA_VOLUME, { pathImpl: posix })
  || guarded.some((g) => holds(candidate, g));

function assertPath(p, name) {
  const reason =
    typeof p !== 'string' || !posix.isAbsolute(p) ? 'must be an absolute path string'
    : UNSAFE_PATH_CHARS.test(p) ? 'must not hold a control character'
    : p === '/' ? 'must not be the filesystem root'
    : onDataVolume(p) ? 'must not be spelled under the data volume'
    : prefixed(p) ? 'must not have a path-resolution prefix'
    : posix.normalize(p) !== p || p.endsWith('/') ? 'must already be normalized'
    : null;
  if (reason) throw new TypeError(name + ' ' + reason + ', got ' + (typeof p === 'string' ? JSON.stringify(p) : typeof p));
}

function assertPaths(paths, name) {
  if (!Array.isArray(paths)) throw new TypeError(name + ' must be an array, got ' + typeof paths);
  for (const p of paths) assertPath(p, name + ' entry');
}

function assertCommand(command) {
  if (typeof command !== 'string' || command.trim() === '' || /[\r\n\0]/.test(command)) {
    throw new TypeError('the test command must be a non-empty string of one line');
  }
}

function assertAllowRuleCommand(command) {
  assertCommand(command);
  if (!ALLOW_RULE_COMMAND.test(command) || /^ | $| {2}/.test(command)) {
    throw new TypeError('the test command must match ' + ALLOW_RULE_COMMAND + ' with no leading, trailing or doubled space, got ' + JSON.stringify(command));
  }
}

const usableHomes = (homes) => (Array.isArray(homes) ? homes : [homes]).filter((h) => typeof h === 'string' && h !== '');

// The path's real form, or null when it cannot be resolved (the seam threw or gave no path).
function realOrNull(realpath, p) {
  try {
    const real = realpath(p);
    return typeof real === 'string' && posix.isAbsolute(real) ? real : null;
  } catch {
    return null;
  }
}

// Throws a TypeError when a path is `/`, a home or an ancestor of a home, as given or through its real path. `homes`
// lists HOME and the account's own home. Fails closed on a path that cannot be resolved and on an empty home list.
function assertNotHome(paths, { homes, realpath }) {
  const given = usableHomes(homes);
  if (given.length === 0) throw new TypeError('assertNotHome needs at least one home');
  if (given.some(prefixed)) throw new TypeError('a home must not have a path-resolution prefix');
  const guarded = [...given, ...given.map((h) => realOrNull(realpath, h)).filter((h) => h !== null)];
  for (const p of paths) {
    if (typeof p !== 'string' || p === '') throw new TypeError('a path must be a non-empty string, got ' + typeof p);
    const real = realOrNull(realpath, p);
    if (real === null) throw new TypeError('the path ' + JSON.stringify(p) + ' cannot be resolved');
    if (reopens(p, guarded) || reopens(real, guarded)) {
      throw new TypeError('the path ' + JSON.stringify(p) + ' is a home directory or holds one');
    }
  }
}

// `denyWrite` is what no command of the worker may write: the working copy's git directories, by their real form. It has
// no default, so a caller cannot leave them open by leaving it out.
// `denyRead` is what no command of the worker may read: the engine's token folder. It has no default either.
function workerSettings({ tools, testCommand, readPaths = [], denyWrite, denyRead }) {
  assertPaths(readPaths, 'readPaths');
  assertPaths(denyWrite, 'denyWrite');
  assertPaths(denyRead, 'denyRead');
  if (denyRead.length === 0) throw new TypeError('denyRead must name at least one folder');
  for (const [name, list] of [['denyWrite', denyWrite], ['denyRead', denyRead]]) {
    for (const p of list) {
      if (GLOB_CHARS.test(p)) throw new TypeError(name + ' entry must hold no pattern character, got ' + JSON.stringify(p));
    }
  }
  // The CLI's precedence of allowRead over denyRead is not probed, so no read path may hold a denied folder.
  for (const p of readPaths) {
    const held = denyRead.find((d) => holds(p, d));
    if (held !== undefined) throw new TypeError('readPaths entry ' + JSON.stringify(p) + ' holds the denied folder ' + JSON.stringify(held));
  }
  const allow = tools.filter((t) => t !== 'Bash');
  if (tools.includes('Bash')) {
    if (testCommand !== undefined && testCommand !== null) {
      assertAllowRuleCommand(testCommand);
      allow.push(`Bash(${testCommand})`, `Bash(${testCommand} *)`);
    }
    allow.push(...GIT_RULES);
  }
  return {
    permissions: {
      defaultMode: 'dontAsk',
      allow,
      deny: [...DENY, ...['Edit', 'Write'].filter((t) => !tools.includes(t))],
      blockReadsOutsideWorkingDirectories: true,
    },
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: false,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
      network: { allowedDomains: [], strictAllowlist: true },
      filesystem: { allowRead: readPaths.slice(), denyWrite: denyWrite.slice(), denyRead: denyRead.slice() },
    },
  };
}

// The CLI only warns on an unknown effort, so it is refused here.
function workerArgs({ tools, settingsFile, model, effort = null }) {
  if (effort !== null && !EFFORT_SCALE.includes(effort)) throw new RangeError('unknown effort ' + JSON.stringify(effort));
  const args = [
    '-p', '--safe-mode', '--restricted', '--tools', tools.join(','), '--disable-slash-commands', '--strict-mcp-config',
    '--settings', settingsFile, '--permission-prompts', 'none', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--model', model,
  ];
  return effort === null ? args : [...args, '--effort', effort];
}

function pick(source, names) {
  return Object.fromEntries(names.filter((n) => Object.hasOwn(source, n) && source[n] !== undefined).map((n) => [n, source[n]]));
}

function workerEnv(parentEnv, { commandOutput, packageHome }) {
  const env = { ...pick(parentEnv, WORKER_ENV), BASH_MAX_OUTPUT_LENGTH: String(commandOutput) };
  return packageHome === undefined ? env : { ...env, PNPM_HOME: packageHome };
}

function testEnv(parentEnv, { tmpDir, packageHome }) {
  const env = { ...pick(parentEnv, TEST_ENV), HOME: path.join(tmpDir, 'home'), TMPDIR: tmpDir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  return packageHome === undefined ? env : { ...env, PNPM_HOME: packageHome };
}

// The install step's environment: the test environment, the Test step's per-run package store and home, and the proxy.
function installEnv(parentEnv, { tmpDir, packageHome, packageStore, proxyUrl }) {
  return {
    ...testEnv(parentEnv, { tmpDir }), PNPM_HOME: packageHome, pnpm_config_store_dir: packageStore,
    HTTPS_PROXY: proxyUrl, https_proxy: proxyUrl, HTTP_PROXY: proxyUrl, http_proxy: proxyUrl,
  };
}

// pnpm's per-user folders in /tmp: inside a closed root, and none of them holds one.
const PNPM_TMP_FOLDERS = Object.freeze(['pnpm-store-operation-locks', 'pnpm-dir-locks', 'pnpm-modules-swaps']);
function pnpmTmpFolders(uid) {
  if (!Number.isInteger(uid) || uid < 0) throw new TypeError('uid must be a non-negative integer, got ' + String(uid));
  return PNPM_TMP_FOLDERS.map((name) => `/private/tmp/${name}-${uid}`);
}

const filters = (kind, paths) => paths.map((p) => `(${kind} ${JSON.stringify(p)})`).join(' ');

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const anyDepth = (dir, names, tail) => JSON.stringify(`^${escapeRegex(dir)}/(.*/)?(${names.map(escapeRegex).join('|')})${tail}$`);

function ancestorsOf(p) {
  const out = [];
  for (let d = posix.dirname(p); d !== '/'; d = posix.dirname(d)) out.push(d);
  return out;
}

// The Seatbelt profile of a test command. `home` is one home or a list of them. The caller passes canonical paths, the
// homes included (the real path, never under /System/Volumes/Data): Seatbelt matches real paths, and a rule with
// another spelling protects nothing. The last rule that matches wins, so the order is the meaning.
function seatbeltProfile({ workingCopy, tmpDir, home, readPaths = [], tokensDirs }) {
  const homes = Array.isArray(home) ? home : [home];
  assertPath(workingCopy, 'workingCopy');
  assertPath(tmpDir, 'tmpDir');
  assertPaths(tokensDirs, 'tokensDirs');
  if (tokensDirs.length === 0) throw new TypeError('tokensDirs must name at least one folder');
  assertPaths(readPaths, 'readPaths');
  assertPaths(homes, 'home');
  const opened = [workingCopy, tmpDir, ...readPaths];
  assertNotHome(opened, { homes, realpath: (p) => p });
  const wide = opened.find((p) => reopens(p, CLOSED_ROOTS));
  if (wide !== undefined) throw new TypeError('the path ' + JSON.stringify(wide) + ' would re-open a closed directory');
  if (holds(workingCopy, tmpDir) || holds(tmpDir, workingCopy)) throw new TypeError('the working copy and the temporary directory must not hold one another');
  return [
    '(version 1)',
    '(deny default)',
    '(deny process-info*)',
    '(allow process-exec)',
    '(allow process-fork)',
    '(allow process-info* (target same-sandbox))',
    '(allow signal (target same-sandbox))',
    '(allow user-preference-read)',
    '(allow ipc-posix-shm)',
    '(allow ipc-posix-sem)',
    '(allow iokit-get-properties)',
    '(allow mach-lookup (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center") (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.opendirectoryd.membership") (global-name "com.apple.logd") (global-name "com.apple.bsd.dirhelper"))',
    '(allow sysctl-read)',
    '(deny sysctl-read (sysctl-name-prefix "kern.procargs"))',
    '(allow sysctl-write (sysctl-name "kern.tcsm_enable"))',
    '(allow file-read*)',
    `(deny file-read* ${filters('subpath', [...homes, ...CLOSED_ROOTS])})`,
    '(deny file-read* (regex "^/dev/(tty|pty|console)"))',
    `(allow file-read* ${filters('subpath', opened)})`,
    '(allow file-read-metadata (vnode-type DIRECTORY))',
    `(deny file-read* ${filters('subpath', tokensDirs)})`,
    `(allow file-write* ${filters('subpath', [workingCopy, tmpDir])} (literal "/dev/null") (literal "/dev/zero"))`,
    '(allow file-ioctl (literal "/dev/null") (literal "/dev/dtracehelper"))',
    `(deny file-write* ${filters('subpath', [posix.join(workingCopy, '.git')])})`,
    `(deny file-write* (regex ${anyDepth(workingCopy, PROTECTED_NAMES, '(/.*)?')}))`,
    `(deny file-write-unlink file-write-create (regex ${anyDepth(workingCopy, PROTECTED_PARENTS, '')}))`,
    `(deny file-write-unlink file-write-create ${filters('literal', [...new Set([workingCopy, tmpDir].flatMap((p) => [p, ...ancestorsOf(p)]))])})`,
  ].join('\n');
}

// The Seatbelt profile of the install step (#6478): the test profile, then write access to the Test step's per-run package
// store and home and pnpm's /tmp folders, then a denial to remove, rename or create the `fixedPaths` themselves or a folder
// above them, then loopback to the registry proxy's port, then the token folder's denial again, last, so no write allowance
// re-opens it. Every rule is a filtered one: an unfiltered allow after a filtered deny does not override it (measured). The
// host list lives in the proxy, because Seatbelt filters only by address.
// `fixedPaths` are the write paths a later run reads by their path: the package store and home. Writing inside them is the
// install's job, but a build script that swapped one for a link would have the test command's profile, which allows reading
// the home by its real path, read wherever the link points; the base profile guards the working copy and tmpDir the same way.
// pnpm's /tmp folders are not fixed: pnpm may have to create them.
function installProfile({ workingCopy, tmpDir, home, readPaths = [], tokensDirs, writePaths, fixedPaths, proxyPort }) {
  const base = seatbeltProfile({ workingCopy, tmpDir, home, readPaths, tokensDirs });
  const homes = Array.isArray(home) ? home : [home];
  assertPaths(writePaths, 'writePaths');
  if (writePaths.length === 0) throw new TypeError('writePaths must name at least one folder');
  assertNotHome(writePaths, { homes, realpath: (p) => p });
  for (const p of writePaths) {
    if (reopens(p, CLOSED_ROOTS)) throw new TypeError('the write path ' + JSON.stringify(p) + ' would re-open a closed directory');
    if (holds(p, workingCopy) || holds(workingCopy, p)) throw new TypeError('the write path ' + JSON.stringify(p) + ' holds or lies in the working copy');
    if (holds(p, tmpDir)) throw new TypeError('the write path ' + JSON.stringify(p) + ' holds the temporary directory');
    const token = tokensDirs.find((t) => holds(p, t));
    if (token !== undefined) throw new TypeError('the write path ' + JSON.stringify(p) + ' holds the token folder ' + JSON.stringify(token));
  }
  assertPaths(fixedPaths, 'fixedPaths');
  if (fixedPaths.length === 0) throw new TypeError('fixedPaths must name at least one folder');
  const loose = fixedPaths.find((p) => !writePaths.includes(p));
  if (loose !== undefined) throw new TypeError('the fixed path ' + JSON.stringify(loose) + ' is not one of the write paths');
  if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) throw new TypeError('proxyPort must be an integer in 1..65535, got ' + String(proxyPort));
  return [
    base,
    `(allow file-read* file-write* ${filters('subpath', writePaths)})`,
    `(deny file-write-unlink file-write-create ${filters('literal', [...new Set(fixedPaths.flatMap((p) => [p, ...ancestorsOf(p)]))])})`,
    `(allow network-outbound (remote ip "localhost:${proxyPort}"))`,
    `(deny file-read* file-write* ${filters('subpath', tokensDirs)})`,
  ].join('\n');
}

// The first word of a command as a real path: an absolute word is the path, a relative one is refused, a bare name
// goes through the lookup seam. It must be an executable regular file; anything else, a seam throw included, is null.
function resolveWord(word, seams) {
  try {
    const found = !word.includes('/') ? seams.lookup(word) : posix.isAbsolute(word) ? word : null;
    if (typeof found !== 'string' || found === '') return null;
    const real = seams.realpath(found);
    if (typeof real !== 'string' || !posix.isAbsolute(real) || posix.normalize(real) !== real) return null;
    return seams.isExecutable(real) === true ? real : null;
  } catch {
    return null;
  }
}

// The directory above `bin/`, else the binary's own directory; never one that re-opens a guarded directory. A
// dot-directory directly in a home may hold credentials beside its `bin/`, so it opens its `bin/` alone.
function rootOf(real, homes) {
  const dir = posix.dirname(real);
  const above = posix.dirname(dir);
  const inHome = homes.some((h) => holds(h, posix.dirname(above)) && holds(posix.dirname(above), h)) && posix.basename(above).startsWith('.');
  const root = posix.basename(dir) === 'bin' && !inHome ? above : dir;
  return [root, dir].find((r) => !reopens(r, [...homes, ...CLOSED_ROOTS])) || null;
}

// The interpreter a `#!` line names. For `env` only what is positively understood is skipped; an unknown option may
// carry an argument or move the lookup off PATH, so it means no interpreter.
const ENV_FLAGS = ['-i', '-0', '-v', '-', '--ignore-environment', '--null', '--debug'];
const ENV_OPTIONS_WITH_ARGUMENT = ['-u', '-C', '--unset', '--chdir'];
const ENV_ATTACHED_ARGUMENT = /^(-[uC].|--(unset|chdir)=)/;
function shebangInterpreter(line) {
  if (typeof line !== 'string' || !line.startsWith('#!')) return null;
  const tokens = line.slice(2).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  if (posix.basename(tokens[0]) !== 'env') return tokens[0];
  const args = tokens.slice(1);
  for (let i = 0; i < args.length; i++) {
    const token = /^-S./.test(args[i]) ? args[i].slice(2) : args[i];
    if (token === '-S' || ENV_FLAGS.includes(token) || ENV_ATTACHED_ARGUMENT.test(token)) continue;
    if (ENV_OPTIONS_WITH_ARGUMENT.includes(token)) i++;
    else if (token.startsWith('-')) return null;
    else if (!token.includes('=')) return token;
  }
  return null;
}

// The read roots of a command's first word and, one level deep, of the interpreter its shebang names. A whole prefix
// is re-opened (`~/.nvm/versions/node/v…`), never a home or an ancestor of one. With no home to guard, none.
function toolchainRoots(command, { lookup, realpath, firstLine, isExecutable, homes }) {
  assertCommand(command);
  const given = usableHomes(homes);
  if (given.length === 0 || given.some(prefixed)) return [];
  const allHomes = [...given, ...given.map((h) => realOrNull(realpath, h)).filter((h) => h !== null)];
  const seams = { lookup, realpath, isExecutable };
  const real = resolveWord(command.trim().split(/\s+/)[0], seams);
  if (real === null) return [];
  const roots = [rootOf(real, allHomes)];
  let interpreter = null;
  try { interpreter = shebangInterpreter(firstLine(real)); } catch { /* adds nothing */ }
  const interpreterReal = interpreter === null ? null : resolveWord(interpreter, seams);
  if (interpreterReal !== null) roots.push(rootOf(interpreterReal, allHomes));
  const found = roots.filter((r) => r !== null);
  return found.filter((r, i) => !found.some((other, j) =>
    (other === r ? j < i : isAncestorOrSelf(other, r, { pathImpl: posix }))));
}

module.exports = {
  PROBED_PLATFORMS, SANDBOX_EXEC, TEST_ENV, pick, workerSettings, workerArgs, workerEnv, testEnv,
  seatbeltProfile, assertPath, assertNotHome, assertCommand, toolchainRoots,
  PNPM_TMP_FOLDERS, pnpmTmpFolders, installProfile, installEnv, PROTECTED_NAMES,
};
