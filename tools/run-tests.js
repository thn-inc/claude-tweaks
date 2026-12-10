#!/usr/bin/env node
'use strict';

// Portable replacement for the shell-only test invocations this repo used to run via
// `package.json`'s "test" and "test:perf" scripts, e.g. `CT_HOOKS_GIT_TIMEOUT_MS=60000
// node --test $(find tests tools/upstream-drift/tests -name '*.test.js' | sort)`. That form
// relies on a POSIX env-prefix and `$(...)` command substitution, neither of which `npm` on
// Windows can run under `cmd.exe`. This script reproduces the same file selection and env
// default in pure Node, then runs `node --test` the same way, so both scripts work identically
// on POSIX and Windows.
//
// Roots default to the "test" script's set (`tests`, `tools/upstream-drift/tests`); pass one or
// more repo-relative root paths as CLI positional args to override — `test:perf` invokes this as
// `node tools/run-tests.js perf`. `--files-from <list>` instead runs exactly the files the list
// names, one repo-relative path per line (blank lines ignored, resolved against the repo root
// whatever the caller's cwd) — verify.js's impact-selected subset (#4024). An empty list, a
// missing file or a non-`*.test.js` entry exits 1, never handing `node --test` zero files.
//
// Test files named on the command line are the drop-in form of a direct `node --test <flags> <files>`
// (#5547): `node tools/run-tests.js [<node test flags>] <file.test.js>...` runs exactly those files as a
// subset (the same slot lanes and environment as `--files-from`), so a run never loses the safeguards
// below. A file operand is resolved against the caller's cwd, absolute or relative, compared by canonical
// path (a symlinked spelling of the checkout works), and must be an
// existing `*.test.js` file inside this checkout with no glob character in its name; it does not combine
// with directory roots, `--files-from`, `--shard`, `--record-durations` or `--full`. Node test flags
// (`--test-*`, `--experimental-test-*`, e.g. `--test-reporter=tap`, `--test-name-pattern x`) are passed
// through to `node --test`, a value flag typed in space form joined to `--flag=value`; they combine with
// roots, `--files-from` and file operands. The child's working directory is the checkout root, so a
// relative path inside a flag value (`--test-reporter-destination=out/r.tap`) is read from there.
// `--test-concurrency=<n>` (a positive integer) replaces the computed concurrency for the run, over
// CT_TEST_CONCURRENCY. A checkout from before this change reads none of this: there, write the files to
// a list and run `node tools/run-tests.js --files-from <list>`.
//
// A bare local run (no arguments, `CI` unset or empty) selects by impact (#5319): it reads the
// test-impact map for the changes since the integration base (the selection `bin/verify.js` makes
// for a scoped run) and runs only the test files that read a changed path, printing one stderr line
// that names the count and the base. Whatever keeps it from narrowing — a missing map, a path a
// full-suite rule matches, an unreadable declaration, an unresolvable base, any error — runs the
// whole suite with the one-line reason on stderr, never a smaller run and never an exception. No
// selected file exits 0 with one line. `--full` runs the whole suite here; `CI` set (any non-empty
// value), `--shard`, `--record-durations`, root arguments and `--files-from` never consult the map,
// and neither does a run that is a child of `verify.js` or of another run (CT_TEST_SUITE_SLOT_HELD=1):
// it does what its parent asked, so only a top-level plain run selects.
//
// `--exclude-from <list>` (#6453) leaves the files a list names out of whatever the run would otherwise
// run — impact-selected, whole suite, `--full`, `--files-from`, file operands or a shard (the exclusion
// comes first, so shards slice what is left). The list is the `--files-from` format (one repo-relative
// `*.test.js` path per line) plus `#` comment lines; a missing file, a non-test entry or a path outside the
// checkout exits 1. The flag may be given more than once: each list is read and checked on its own (the exit-1
// message names the broken one) and the stderr line names them joined by ", ". One stderr line names how many
// files it left out; when none is left the run exits 0
// without taking a slot. A run with a list passes the explicit file list to `node --test` on every platform,
// so on Windows an excluding run whose file list overflows the command line exits 1 rather than falling back
// to the full suite: `node --test` root globs cannot leave a file out, and the engine runs test commands only
// on darwin (plugin/bin/lib/engine/sandbox.js PROBED_PLATFORMS), so Windows is never its platform. The list
// is read and checked before impact selection, so a broken list exits 1 on every path. `--record-durations`
// cannot be combined with it: the durations file would lack the excluded suites, so the combination exits 1.
//
// A test file named `*.macos.test.js` (#6643) is macOS-only and a suite of its own: `--macos` runs exactly those
// files (off macOS it prints one line and exits 0, starting no test process; `--macos` takes node test flags but no file, root or `--files-from` operand,
// `--full`, `--shard`, `--record-durations` or `--exclude-from`). Every other run leaves them out and prints one
// stderr line with the count: `--full`, root arguments, `--files-from`, a bare run's impact selection (which names
// `macos` among the suites it did not run) and mixed file operands. The one exception is file operands that are
// all macOS-only: on macOS they run, elsewhere the run prints the nothing-to-run line and exits 0. No platform
// skips the rule: on Windows the root globs leave the files out. The platform for this decision is
// CT_RUN_TESTS_PLATFORM, else process.platform (see MACOS_PLATFORM).
//
// `--shard <i>/<n>` runs only the i-th of n disjoint slices of the root set, so CI can spread the suite
// across parallel jobs (`.github/workflows/test.yml`). Every shard computes the same partition from the
// same checkout: files are weighted by `tools/test-durations.json` (an unmeasured file weighs the median
// measured file) plus a fixed per-file startup cost, then dealt heaviest-first onto the lightest shard.
// The durations only balance the slices; a missing or unreadable file is named on stderr and every file
// weighs the same, and no file is ever dropped. `--record-durations <out>` runs the whole root set with
// an extra reporter (`tools/test-durations-reporter.js`) that writes that durations file.
//
// Elsewhere the explicit file list goes to `node --test`; on Windows (Node >= 22) the root globs
// go instead, because ~780 paths overflow the 32,767-char command line (#3316). A `--files-from`
// subset, or test files named on the command line, has no globs to fall back to, so on Windows one
// whose command line would overflow runs the full suite instead, with a named reason on stderr (#4134).
//
// The slot lock itself lives in plugin/bin/lib/suite-slot.js, shared with bin/verify.js.
//
// Running the suite also bounds its load on the machine (#3969): concurrent suites from sibling
// worktrees and fixtures leaked into the shared temp dir made the dev machine unusable. Each run
// takes a cross-process slot, runs `node --test` with a bounded `--test-concurrency` and a private
// TMPDIR under `<tmpdir>/ct-test-runs/` (removed on exit; roots orphaned by a killed run are swept
// from that directory on the next one), and forwards SIGINT/SIGTERM/SIGHUP to the child so a
// signalled runner frees its slot and root promptly instead of after the suite. Before it removes the root, it
// counts what the suite left at the root's top level and prints one stderr warning naming the biggest name prefixes
// (never a failure): the same entries a direct `node --test` run leaves in the real tmpdir, where they once piled
// up to 597,912 (2026-11-18). tests/helpers/tmp-dir.js is how a test avoids leaving any. Env knobs:
// CT_TEST_SUITE_SLOTS (simultaneous suites, default 1), CT_TEST_CONCURRENCY (files at once,
// default half the cores, or cores - 1 when CI is set), CT_TEST_SUITE_SLOT_DIR (where the slot
// locks live, default under the real tmpdir), CT_TEST_SUITE_SLOT_HELD (=1 set for the child so a
// nested run skips the slot). Waiters are served in arrival order through `ticket-<seq>.json` files
// beside the slot locks (#4333); a checkout of this file from before that change ignores tickets and
// can jump the queue until its worktree catches up. A subset takes its slot from a lane of its own, so a
// seconds-long run never queues behind a sibling's full suite (#4024, #5761). Three lanes: full
// (CT_TEST_SUITE_SLOTS, default 1) for whole-suite, root, `--full`, `--shard`, `--record-durations` and
// win32-fallback runs; subset (`<slot dir>/subset`, CT_TEST_SUBSET_SLOTS, default 1) for a subset of 5 or more
// files; quick (`<slot dir>/quick`, CT_TEST_QUICK_SLOTS, default 2) for a subset (file operands,
// `--files-from`, impact selection, `--macos`'s listing) of at most QUICK_MAX_FILES files, a name pattern not
// changing the class.
// A run that takes a slot appends `queued` and `acquired` lines to `<slot dir>/waits/` and a `released` line when
// it lets go; a nested run (CT_TEST_SUITE_SLOT_HELD=1) takes no slot and writes none. On a machine whose lane holds
// (mode `holding`) a run in a repository that set no limit takes no slot when the lane already holds the call it
// runs under, and says so in one line when it ignores a slot-count variable (#6860).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const {
  isPidAlive, ensureOwnDir, acquireSlot, releaseSlot, slotLane, resolveSlots, defaultSlotBase, SLOT_DIR_VAR,
  isQuickFileCount,
} = require('../plugin/bin/lib/suite-slot');

// The slot lane a run takes (#5761): whole-suite, root, --full, --shard, --record-durations and win32-fallback
// runs (roots !== null) take `full`; a subset of at most QUICK_MAX_FILES files takes `quick`, a larger one `subset`.
// `--macos` passes roots = null with its file listing, so it takes quick or subset by that listing's size.
function runLane({ roots, fileCount }) {
  if (roots !== null) return 'full';
  return isQuickFileCount(fileCount) ? 'quick' : 'subset';
}

// True when a Node test flag selects tests by name. It is recorded in the wait log but never changes the lane.
function hasNamePattern(nodeFlags) {
  return nodeFlags.some((flag) => flag.startsWith('--test-name-pattern'));
}

// This runner's name on the shared slot lock's log lines; the shipped module's default is neutral,
// so every call below passes it.
const LABEL = 'run-tests.js';

// The repo root every root path is relative to — both the explicit file list and the win32
// root globs resolve against it (the spawned `node --test` runs with it as cwd), so the two
// branches select the same files whatever directory the caller ran this from.
// CT_RUN_TESTS_REPO_ROOT replaces it for a test that runs this script over a fixture tree outside the checkout.
const REPO_ROOT = process.env.CT_RUN_TESTS_REPO_ROOT || path.join(__dirname, '..');
// CT_RUN_TESTS_PLATFORM replaces the platform the macOS-suite decision reads, for a test that proves the non-darwin path on any host; nothing else reads it.
const MACOS_PLATFORM = process.env.CT_RUN_TESTS_PLATFORM || process.platform;
const DEFAULT_ROOTS = ['tests', path.join('tools', 'upstream-drift', 'tests')];

// Reads `dir` directly and treats a missing directory as "no files here" — never
// `fs.existsSync(dir)` first: that shape is a check-then-act race (the directory can vanish
// between the check and the read) and, more to the point here, both `dir` values are static
// repo-relative roots, so the only realistic way this ever throws ENOENT is a genuine absence,
// which is exactly the case this function already needs to treat as empty.
function collectTestFiles(dir, results) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTestFiles(full, results);
    } else if (entry.isFile() && entry.name.endsWith('.test.js')) {
      results.push(full);
    }
  }
}

// Walks `roots` (relative to `cwd`, defaulting to this repo's root) and returns every
// `*.test.js` file, sorted — the same file set `find {roots} -name '*.test.js' | sort` would
// produce. `roots` defaults to DEFAULT_ROOTS (the "test" script's set) when omitted or empty.
// Exported so tests can exercise the selection logic directly instead of shelling out.
function listTestFiles(cwd, roots) {
  const base = cwd || REPO_ROOT;
  const useRoots = roots && roots.length ? roots : DEFAULT_ROOTS;
  const files = [];
  for (const root of useRoots) {
    collectTestFiles(path.resolve(base, root), files);
  }
  files.sort();
  return files;
}

// The entries of a `--files-from` list: one path per line, CRs stripped, blank lines and repeats
// dropped, order kept. Throws (naming the entry) on a non-`*.test.js` entry, a path that is not
// repo-relative (leading `-`, absolute, a `..` segment), or one `exists` says is not a file, and on a
// list naming nothing — so a subset run can never reach `node --test` empty.
function readFileList(text, { exists }) {
  const entries = [];
  for (const raw of String(text).split('\n')) {
    const entry = raw.replace(/\r$/, '');
    if (entry.trim() === '' || entries.includes(entry)) continue;
    if (!entry.endsWith('.test.js')) throw new Error(`listed entry ${JSON.stringify(entry)} is not a *.test.js file`);
    // A repo-relative path only: a leading `-` would reach `node --test` as an option, and an absolute
    // or `..` path would run a file from outside this checkout.
    if (entry.startsWith('-') || path.isAbsolute(entry) || /^[A-Za-z]:/.test(entry) || entry.split(/[\\/]/).includes('..')) {
      throw new Error(`listed entry ${JSON.stringify(entry)} is not a repo-relative path`);
    }
    if (!exists(entry)) throw new Error(`listed test file ${JSON.stringify(entry)} does not exist`);
    entries.push(entry);
  }
  if (entries.length === 0) throw new Error('the list names no test files');
  return entries;
}

// The entries of an `--exclude-from` list (#6453): the `--files-from` format, plus `#` comment lines
// (a list kept in the repo says why each file is in it). Same refusals and messages as readFileList.
function readExcludeList(text, { exists }) {
  const kept = String(text).split('\n').filter((raw) => !raw.replace(/\r$/, '').trim().startsWith('#'));
  return readFileList(kept.join('\n'), { exists });
}

// Drops from `files` every one `excluded` names. Both sides compare with `/` separators, so a list
// written with `\` still matches on Windows and a posix list matches a native path. Each side is also
// reduced to its repo-relative form, so a `./`-prefixed or absolute operand matches its list entry. Pure.
function applyExclusion(files, excluded) {
  const norm = (p) => path.relative(REPO_ROOT, path.resolve(REPO_ROOT, p.split(/[\\/]/).join('/'))).split(path.sep).join('/');
  const drop = new Set(excluded.map(norm));
  const kept = files.filter((f) => !drop.has(norm(f)));
  return { files: kept, left: files.length - kept.length };
}

// The one step every mode's file set passes through (#6453): a no-op without a list; otherwise the
// list is read (a throw propagates), applied, and one stderr line reports what it left out. `empty`
// is set when no file is left, so main can exit 0 before taking a slot.
function excludeRunFiles({ files, excludeFrom, readList, log }) {
  if (excludeFrom === null) return { files, empty: false };
  const result = applyExclusion(files, readList(excludeFrom));
  const empty = result.files.length === 0;
  log(`run-tests.js: --exclude-from ${excludeFrom} left out ${result.left} of ${files.length} test files${empty ? ' — nothing left to run' : ''}`);
  return { files: result.files, empty };
}

// The refusal for an excluding run whose explicit file list overflows the Windows command line, or null.
// There is no fallback: the root globs a shorter command line would use cannot leave a file out (#6453).
function excludingArgsTooLong(execPath, args, { platform, excludeFrom }) {
  const reason = subsetFallbackReason(execPath, args, { platform });
  if (!reason) return null;
  return `--exclude-from ${excludeFrom}: ${reason}; node --test cannot exclude files from root globs, and the engine runs test commands only on darwin (plugin/bin/lib/engine/sandbox.js PROBED_PLATFORMS), so Windows is never its platform — an excluding run on Windows needs a smaller set (file operands or --files-from)`;
}

// The macOS-only suite (#6643): test files named `*.macos.test.js` run only through `--macos` (or when named
// alone on the command line); every other run leaves them out.
const MACOS_SUFFIX = '.macos.test.js';
const NOTHING_TO_RUN_LINE = 'run-tests.js: the macos suite runs only on macOS — nothing to run';

const isMacosOnly = (file) => String(file).split('\\').join('/').endsWith(MACOS_SUFFIX);

const leftOutLine = (n) => `run-tests.js: left out ${n} macOS-only file${n === 1 ? '' : 's'} — \`npm run test:macos\` runs the macos suite`;

// What a run does about the macOS-only files in its file set. `named` is true only when the file operands
// were named on the command line. Pure: `platform` is a parameter.
function planMacosRule({ files, platform, named }) {
  const macos = files.filter(isMacosOnly);
  if (macos.length === 0) return { action: 'unchanged', files, left: 0 };
  if (named && macos.length === files.length) {
    return platform === 'darwin' ? { action: 'run', files, left: 0 } : { action: 'nothing', files: [], left: 0 };
  }
  return { action: 'leave-out', files: files.filter((f) => !isMacosOnly(f)), left: macos.length };
}

// The count the left-out line names: after the win32 command-line fallback the set handed to `node --test` is the
// full suite, so its macOS-only count replaces the first verdict's. Pure.
function leftOutAfterFallback({ firstLeft, fellBack, fullLeft }) {
  return fellBack ? fullLeft : firstLeft;
}

// The whole `--macos` decision: `files` is the macOS-only file listing. Pure.
function planMacosRun({ platform, files }) {
  if (platform !== 'darwin') return { action: 'nothing', files: [] };
  if (files.length === 0) return { action: 'refuse', files: [] };
  return { action: 'run', files };
}

// The roots `buildTestArgs` gets: null (an explicit file list on every platform) for a shard or an
// excluding run, whose root globs would select the whole set and re-include the excluded files.
function testArgRoots({ roots, shard, excluding }) {
  return shard || excluding ? null : roots;
}

// Matches a positive integer with no sign, fraction, or leading zero — the shape
// `CT_TEST_CONCURRENCY` accepts (the slot variables share it in suite-slot.js).
const POSITIVE_INT = /^[1-9]\d*$/;

// How many test files `node --test` runs at once. Half the cores (at least 1) by default so one
// suite leaves the machine usable for sibling worktrees (#3969), except when `CI` is set (any
// non-empty value): a CI runner is single-tenant, so halving only slows it and the default is
// node's own, cores - 1 (at least 1). `CT_TEST_CONCURRENCY` overrides either with a positive
// integer, and an invalid value is ignored rather than failing the run.
// Pure: `env` and `cpus` are parameters, never read from `process`/`os`.
function resolveConcurrency(env, cpus) {
  const raw = env.CT_TEST_CONCURRENCY;
  if (typeof raw === 'string' && POSITIVE_INT.test(raw)) return Number(raw);
  if (typeof env.CI === 'string' && env.CI !== '') return Math.max(1, cpus - 1);
  return Math.max(1, Math.floor(cpus / 2));
}

// The node test flags that take a value (`node --help`, Node 26.13.1; Node 20's list is a subset).
// A value flag typed as `--flag value` is joined to `--flag=value`, so its value is never read as a
// file operand (#5547). Sorted.
const NODE_TEST_VALUE_FLAGS = Object.freeze([
  '--experimental-test-isolation', '--experimental-test-tag-filter', '--test-concurrency', '--test-coverage-branches',
  '--test-coverage-exclude', '--test-coverage-functions', '--test-coverage-include', '--test-coverage-lines',
  '--test-global-setup', '--test-isolation', '--test-name-pattern', '--test-random-seed', '--test-reporter',
  '--test-reporter-destination', '--test-rerun-failures', '--test-shard', '--test-skip-pattern', '--test-timeout',
]);

// What a glob-aware `node --test` (Node 21+) would expand inside a file operand.
const GLOB_CHARS = /[[\]{}()!+@*?]/;

// The canonical form of `absPath` for comparing it with the checkout root: `realpathSync` of the deepest
// ancestor that exists, joined with the segments below it, so a missing file under a symlinked directory
// (`/tmp/x/missing.test.js`) keeps its canonical spelling and is reported missing, never outside. Never
// throws. Pure apart from the injected `realpathSync`; OS path rules come from `pathImpl`.
function canonicalPath(absPath, { realpathSync, pathImpl = path }) {
  const below = [];
  let current = absPath;
  for (;;) {
    try {
      return pathImpl.join(realpathSync(current), ...below);
    } catch (_) {
      const parent = pathImpl.dirname(current);
      if (parent === current) return absPath;
      below.unshift(pathImpl.basename(current));
      current = parent;
    }
  }
}

// Reads the arguments left after `extractRunFlags` (#5547): directory roots (as always), `--files-from
// <list>`, test-file operands (`*.test.js`, resolved against `cwd`, returned repo-relative) and node
// test flags (`--test-*`, `--experimental-test-*`, passed through; a value flag in space form is joined
// to `--flag=value`). `--test-concurrency` is taken out of the flags and returned as a number. Every
// refusal throws an Error whose message is the text after `run-tests.js: `. File operands refuse
// to mix with roots or `--files-from`, to hold a glob character, to leave the checkout, or to be absent;
// a non-test operand that is a file is refused (it would otherwise die in a directory walk).
// A file operand is compared by canonical path: `realpath(absPath)` (default identity) maps a symlinked
// spelling of the checkout to its real one, and the checks apply to that path, naming the operand as typed.
// Pure apart from `isFile(absPath)` and `realpath`; OS path rules come from `pathImpl`.
function parseRunnerOperands(rest, { cwd, repoRoot, isFile, realpath = (p) => p, pathImpl = path }) {
  const FILES_FROM_USAGE = '--files-from <list> takes exactly one list file and no root arguments.';
  const valueFlags = new Set(NODE_TEST_VALUE_FLAGS);
  const roots = [];
  const files = [];
  const nodeFlags = [];
  let filesFrom = null;
  let concurrency = null;
  let firstFile = null;
  const setConcurrency = (value) => {
    if (!POSITIVE_INT.test(String(value))) throw new Error('--test-concurrency needs a positive integer');
    concurrency = Number(value);
  };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--files-from') {
      if (filesFrom !== null || i + 1 >= rest.length) throw new Error(FILES_FROM_USAGE);
      filesFrom = rest[i + 1];
      i += 1;
    } else if (arg.startsWith('--test-') || arg.startsWith('--experimental-test-')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        if (arg.slice(0, eq) === '--test-concurrency') setConcurrency(arg.slice(eq + 1));
        else nodeFlags.push(arg);
      } else if (valueFlags.has(arg)) {
        const value = rest[i + 1];
        if (value === undefined && arg !== '--test-concurrency') throw new Error(`${arg} needs a value`);
        i += 1;
        if (arg === '--test-concurrency') setConcurrency(value);
        else nodeFlags.push(`${arg}=${value}`);
      } else {
        nodeFlags.push(arg);
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option ${arg}`);
    } else if (arg.endsWith('.test.js')) {
      const abs = realpath(pathImpl.resolve(cwd, arg));
      const rel = pathImpl.relative(repoRoot, abs);
      if (rel === '' || rel === '..' || rel.startsWith('..' + pathImpl.sep) || pathImpl.isAbsolute(rel)) {
        throw new Error(`${arg} is outside the checkout`);
      }
      // The glob check reads `rel`, the path `node --test` receives, not the operand as typed: a cwd or
      // symlink target holding a glob character would otherwise run a different file, and a checkout whose
      // own path holds one is harmless. When the character comes from the cwd or a symlink target, the
      // message names the path it resolves to.
      if (GLOB_CHARS.test(rel)) {
        const what = GLOB_CHARS.test(arg) ? `${arg} holds` : `${arg} resolves to ${rel}, which holds`;
        throw new Error(`${what} a glob character (one of [ ] { } ( ) ! + @ * ?), which node --test would expand`);
      }
      if (!isFile(abs)) throw new Error(`${arg} does not exist or is not a file`);
      if (firstFile === null) firstFile = arg;
      if (!files.includes(rel)) files.push(rel);
    } else if (isFile(pathImpl.resolve(cwd, arg)) || isFile(pathImpl.resolve(repoRoot, arg))) {
      throw new Error(`${arg} is not a *.test.js file`);
    } else {
      roots.push(arg);
    }
  }
  if (firstFile !== null && roots.length > 0) {
    throw new Error(`${firstFile} cannot be combined with the directory root ${roots[0]}`);
  }
  if (firstFile !== null && filesFrom !== null) throw new Error(`${firstFile} cannot be combined with --files-from`);
  return { roots, files, filesFrom, nodeFlags, concurrency };
}

// Returns the argv (after the node binary) for `node --test`. The explicit file list is the
// default — `node --test` glob args don't work on Node 20 (#407). On win32 that list overflows
// the 32,767-char command line (#3316), so there it passes the root globs, which needs Node >= 22.
// `--test-concurrency=<n>` follows `--test` on both branches (#3969), then `nodeFlags` (the caller's
// node test flags, #5547); `concurrency` must be a positive integer, checked before the
// win32/Node<22 error so that error keeps its own message.
// `roots === null` is an explicit `--files-from` subset, which has no root globs to fall back to:
// its file list is passed on every platform.
// The root globs use the extglob `!(*.macos).test.js`, not `*.test.js`: on win32 that glob is the only
// place a whole-suite run leaves the macOS-only files out (#6643), so a plain `*.test.js` here would run them.
// Pure: `platform`, `nodeMajor` and `concurrency` are parameters, never read from `process`.
function buildTestArgs(files, roots, { platform, nodeMajor, concurrency, nodeFlags = [] }) {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`buildTestArgs: concurrency must be a positive integer (got ${String(concurrency)}).`);
  }
  const head = ['--test', `--test-concurrency=${concurrency}`, ...nodeFlags];
  if (platform !== 'win32' || roots === null) return [...head, ...files];
  if (nodeMajor < 22) {
    throw new Error(
      'the Windows command line cannot hold the explicit test-file list, and `node --test` ' +
        `globs need Node >= 22 on Windows (running Node ${nodeMajor}).`,
    );
  }
  return [...head, ...roots.map((root) => `${root.split(/[\\/]/).join('/')}/**/!(*.macos).test.js`)];
}

// The Windows `CreateProcess` command-line limit, in characters (#3316).
const WIN32_COMMAND_LINE_MAX = 32767;

// Why an explicit `--files-from` subset cannot be passed to `node --test` as-is: null when it
// fits (always off win32), else a sentence naming the line length and the limit. The line is
// counted as the space-separated `execPath args...` with every argument charged its length plus
// two quotes and a separator, and the last separator does not exist. That is an upper bound, not
// the exact length: libuv quotes an argument only when it holds a space, tab or quote, so most
// arguments cost two characters less. Keep the estimate pessimistic. `args` is `--test`,
// `--test-concurrency=<n>`, any node test flags and then the files, so the file count is the
// arguments that do not start with `-`.
// Pure: `platform` is a parameter, never read from `process`.
function subsetFallbackReason(execPath, args, { platform }) {
  if (platform !== 'win32') return null;
  const len = [execPath, ...args].reduce((n, a) => n + a.length + 3, 0) - 1;
  if (len < WIN32_COMMAND_LINE_MAX) return null;
  return `a ${args.filter((a) => !a.startsWith('-')).length}-file subset needs a ${len}-character command line, over the Windows limit of ${WIN32_COMMAND_LINE_MAX}`;
}

// The per-run temp root: a pid-tagged directory under `realTmp` that the suite's children use as
// their TMPDIR, so one run's leaked temp dirs are removable together and attributable to a pid.
function createRunRoot(realTmp, pid) {
  return fs.mkdtempSync(path.join(realTmp, 'ct-testrun-' + pid + '-'));
}

// What the runner itself puts at the top of a run root (the git template and the repo-info store); every other
// top-level entry there was left by a test or by code a test ran. Sorted.
const RUN_ROOT_OWN_ENTRIES = Object.freeze(['git-template', 'repo-info-cache.json']);

// The top-level entries a finished run left in its TMPDIR `runRoot`, sorted: the same entries a direct
// `node --test` run would leave in the real tmpdir, where they pile up (597,912 entries on one dev machine,
// 2026-11-18). A missing or unreadable root has none to report.
function leftoverEntries(runRoot, { readdirSync = fs.readdirSync } = {}) {
  let names;
  try {
    names = readdirSync(runRoot);
  } catch (_) {
    return [];
  }
  return names.filter((n) => !RUN_ROOT_OWN_ENTRIES.includes(n)).sort();
}

// `names` grouped by name prefix, most entries first: `fs.mkdtemp` appends six random characters, so a name
// of seven or more characters loses its last six, and anything shorter groups under its whole name. Returns
// `[{ prefix, count }]`, ties in prefix order.
function summarizeLeftovers(names) {
  const counts = new Map();
  for (const name of names) {
    const prefix = name.length > 6 ? name.slice(0, -6) : name;
    counts.set(prefix, (counts.get(prefix) || 0) + 1);
  }
  return [...counts].map(([prefix, count]) => ({ prefix, count })).sort((a, b) => b.count - a.count || (a.prefix < b.prefix ? -1 : 1));
}

// The one stderr line a run prints when it left entries behind, or null when it left none. `limit` caps the
// prefixes named so one badly leaking suite stays a single readable line.
function leftoverWarning(names, { limit = 12 } = {}) {
  if (names.length === 0) return null;
  const groups = summarizeLeftovers(names);
  const shown = groups.slice(0, limit).map((g) => `${g.prefix}* x${g.count}`).join(', ');
  const more = groups.length > limit ? `, and ${groups.length - limit} more prefixes` : '';
  return `run-tests.js: warning: the run left ${names.length} top-level entries in its TMPDIR (removed now; a direct node --test run would leave them in the real tmpdir): ${shown}${more}`;
}

// Removes `ct-testrun-<pid>-*` roots in `dir` whose pid is no longer alive (a killed run never
// reached its own cleanup). Returns the removed paths. One unreadable or undeletable entry must
// not stop the sweep or fail the run, so per-entry errors are swallowed.
function sweepStaleRoots({ dir, isAlive }) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return [];
  }
  const removed = [];
  for (const entry of entries) {
    const match = entry.isDirectory() && /^ct-testrun-(\d+)-/.exec(entry.name);
    if (!match || isAlive(Number(match[1]))) continue;
    const full = path.resolve(dir, entry.name);
    try {
      fs.rmSync(full, { recursive: true, force: true });
      removed.push(full);
    } catch (_) {
      // leave it for the next sweep
    }
  }
  return removed;
}

// `<index>/<total>`, both positive integers with no leading zero, index <= total.
const SHARD_RE = /^([1-9]\d*)\/([1-9]\d*)$/;

function parseShard(value) {
  const m = SHARD_RE.exec(String(value));
  if (!m) throw new Error(`--shard takes <index>/<total>, both positive integers (got ${JSON.stringify(value)})`);
  const index = Number(m[1]);
  const total = Number(m[2]);
  if (index > total) throw new Error(`--shard index ${index} is above the total ${total}`);
  return { index, total };
}

// The committed per-file durations `--shard` balances by, and what `--record-durations` writes.
const DURATIONS_FILE = path.join('tools', 'test-durations.json');
// A test process's startup and require cost, which the per-test durations leave out. Without it the
// ~1,000 sub-second files weigh almost nothing and pile onto whichever shard looks lightest.
const PER_FILE_OVERHEAD_MS = 150;
// An unmeasured file's weight when nothing is measured at all.
const DEFAULT_FILE_MS = 500;

// Parses a durations file: `{ "files": { "<repo-relative posix path>": <ms> } }`. Throws on any other
// shape, so the caller can name the problem and fall back to equal weights.
function readDurations(text) {
  const parsed = JSON.parse(text);
  const files = parsed && parsed.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('it has no "files" object');
  const durations = new Map();
  for (const [file, ms] of Object.entries(files)) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
      throw new Error(`its entry ${JSON.stringify(file)} is not a non-negative number`);
    }
    durations.set(file, ms);
  }
  return durations;
}

const posixKey = (file) => file.split(/[\\/]/).join('/');
const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Deals `files` (repo-relative) into `total` shards: heaviest first, each onto the shard with the
// smallest estimated load (lowest index on a tie), so the result depends only on the inputs and every
// shard job computes the same partition. Returns one `{ files, ms, unmeasured }` per shard, its files
// sorted. Every input file lands in exactly one shard.
// Pure: `durations` is a Map from posix path to ms.
function assignShards(files, durations, total) {
  const measured = files.map((f) => durations.get(posixKey(f))).filter((ms) => ms !== undefined).sort((a, b) => a - b);
  const fallbackMs = measured.length ? measured[Math.floor(measured.length / 2)] : DEFAULT_FILE_MS;
  const weighted = files.map((file) => {
    const ms = durations.get(posixKey(file));
    return { file, measured: ms !== undefined, ms: (ms === undefined ? fallbackMs : ms) + PER_FILE_OVERHEAD_MS };
  });
  weighted.sort((a, b) => b.ms - a.ms || byPath(a.file, b.file));
  const shards = Array.from({ length: total }, () => ({ files: [], ms: 0, unmeasured: 0 }));
  for (const w of weighted) {
    let lightest = 0;
    for (let i = 1; i < total; i++) if (shards[i].ms < shards[lightest].ms) lightest = i;
    shards[lightest].files.push(w.file);
    shards[lightest].ms += w.ms;
    if (!w.measured) shards[lightest].unmeasured += 1;
  }
  for (const s of shards) s.files.sort(byPath);
  return shards;
}

// The committed durations map's guards. A test file this big with no entry is weighed as the median
// file and can sit unnoticed on one shard; an entry this slow is one the shards cannot balance around.
const DURATIONS_SIZE_FLOOR_BYTES = 102400;
const DURATIONS_CEILING_MS = 100000;

// The files at or above the size floor that `durations` has no entry for, sorted. `sizeOf(file)` returns
// a byte size, or null for a file that is gone (skipped). Looked up by posix path, like `assignShards`.
// Pure.
function durationsCoverageGaps(files, durations, sizeOf) {
  return files
    .filter((file) => {
      const size = sizeOf(file);
      return size !== null && size >= DURATIONS_SIZE_FLOOR_BYTES && !durations.has(posixKey(file));
    })
    .sort(byPath);
}

// The entries of `durations` slower than `ceilingMs`, sorted, each formatted "<path> <ms> ms". Pure.
function durationsOverCeiling(durations, ceilingMs = DURATIONS_CEILING_MS) {
  return [...durations]
    .filter(([, ms]) => ms > ceilingMs)
    .sort(([a], [b]) => byPath(a, b))
    .map(([file, ms]) => `${file} ${ms} ms`);
}

// Where a `--record-durations <out>` run's reporter writes until the run ends: beside `out`, tagged
// with the runner's pid, so the suite (which reads the committed durations file) never sees it
// truncated mid-run.
function durationsPartialPath(out, pid) {
  return `${path.resolve(out)}.partial-${pid}`;
}

// Moves a finished recording over `out`. A run killed by a signal, or a reporter that wrote nothing,
// leaves `out` as it was and the partial file removed. Returns a stderr line, never throws.
function finishRecording(out, pid, { signalled }) {
  const partial = durationsPartialPath(out, pid);
  let size = 0;
  try {
    size = fs.statSync(partial).size;
  } catch (_) {
    // no partial file: the reporter never opened it
  }
  if (!signalled && size > 0) {
    try {
      fs.renameSync(partial, path.resolve(out));
      return `run-tests.js: recorded test durations to ${out}`;
    } catch (err) {
      return `run-tests.js: could not move ${partial} to ${out}: ${err.message}`;
    }
  }
  fs.rmSync(partial, { force: true });
  return `run-tests.js: ${out} left unchanged — ${signalled ? 'the run was interrupted' : 'the durations reporter wrote nothing'}`;
}

// Pulls `--shard <v>` / `--shard=<v>`, `--record-durations <path>`, `--exclude-from <path>` (repeatable) and
// `--full` out of argv. Returns the remaining arguments with the values (null when absent; `excludeFrom` is
// an array of the lists in the order given) and `full` (a boolean). Throws on a flag with no value.
function extractRunFlags(argv) {
  const rest = [];
  let shard = null;
  let recordDurations = null;
  let excludeFrom = null;
  let full = false;
  let macos = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--full') {
      full = true;
    } else if (arg === '--macos') {
      macos = true;
    } else if (arg.startsWith('--shard=')) {
      shard = arg.slice('--shard='.length);
    } else if (arg.startsWith('--exclude-from=')) {
      const value = arg.slice('--exclude-from='.length);
      if (value === '') throw new Error('--exclude-from needs a value');
      (excludeFrom = excludeFrom || []).push(value);
    } else if (arg === '--shard' || arg === '--record-durations' || arg === '--exclude-from') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      if (arg === '--shard') shard = value;
      else if (arg === '--exclude-from') (excludeFrom = excludeFrom || []).push(value);
      else recordDurations = value;
      i += 1;
    } else {
      rest.push(arg);
    }
  }
  return { rest, shard, recordDurations, full, excludeFrom, macos };
}

// What a run does about impact selection (#5319), from the arguments and the environment alone:
// 'listed' (a `--files-from` list names the files), 'whole' (`--full`, a shard, a recording, explicit
// roots, CI set — any non-empty value, as resolveConcurrency reads it — or a held suite slot,
// CT_TEST_SUITE_SLOT_HELD=1) or 'select' (consult the impact map). `--full` and `--files-from` together
// are contradictory and throw. Pure: `env` is a parameter, never read from `process`.
function resolveRunMode({ rest, shard, recordDurations, full, macos = false, excludeFrom = null, env }) {
  if (macos) {
    if (full) throw new Error('--macos cannot be combined with --full');
    if (shard) throw new Error('--macos cannot be combined with --shard');
    if (recordDurations !== null) throw new Error('--macos cannot be combined with --record-durations');
    // Node test flags (and the value of a value flag) ride along as in every other mode (#5547); a file, a root
    // or `--files-from` is an operand `--macos` has no use for.
    const valueFlags = new Set(NODE_TEST_VALUE_FLAGS);
    const operand = (() => {
      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i];
        if (!arg.startsWith('--test-') && !arg.startsWith('--experimental-test-')) return arg;
        if (!arg.includes('=') && valueFlags.has(arg)) i += 1;
      }
      return null;
    })();
    if (operand !== null || excludeFrom !== null) throw new Error('--macos takes no other operands (node test flags are accepted)');
    return 'macos';
  }
  if (rest.includes('--files-from')) {
    if (full) throw new Error('--full cannot be combined with --files-from');
    return 'listed';
  }
  if (full || shard || recordDurations !== null || rest.length > 0 || (typeof env.CI === 'string' && env.CI !== '')) return 'whole';
  // A bare run under a held slot is a child of verify.js or of another run: it does what its parent asked.
  if (env.CT_TEST_SUITE_SLOT_HELD === '1') return 'whole';
  return 'select';
}

// The text up to the first line break, trimmed: a reason is always one stderr line.
const oneLine = (text) => String(text).split(/\r?\n/)[0].trim();

// The test files a plain local run would run, from the impact map and the changes since the
// integration base. `files === null` means "run the whole suite" and `reason` says why; otherwise
// `files` is the sorted, repo-relative, on-disk selection (possibly empty). Never throws: any error
// becomes a `selection failed: ...` reason, so a failure can only widen the run. The verify modules
// load lazily, so a checkout without them degrades to that reason instead of failing at require time.
function selectChangedTests({ repoRoot, deps = {} }) {
  const none = (reason, base = null) => ({ files: null, reason: oneLine(reason), base, total: 0, otherSuites: [] });
  try {
    const d = { ...realSelectionDeps(repoRoot), ...deps };
    const read = d.readDeclaration(path.join(repoRoot, '.claude-tweaks', 'verify-scope.json'));
    if (!read.ok) return none(read.errors[0]);
    if (!read.decl) return none('no declaration');
    const decl = read.decl;
    if (!decl.impact) return none('the declaration has no impact block');
    const execImpl = (cmd, args, options) => execFileSync(cmd, args, { ...options, cwd: repoRoot });
    const base = d.resolveBase({ integrationBranch: 'main', execImpl });
    const changed = d.changedFiles({ base, execImpl, withStatus: true });
    // The context verify.js --scope builds, from the same helper, so the two select alike.
    const impact = d.checkoutImpactContext({ decl, cwd: repoRoot, runFetch: d.runFetch, locate: d.gitLocations, load: d.loadImpactContext });
    const sel = d.selectScope({ decl, files: changed.files, stamp: null, statuses: changed.statuses || null, impact, fallbackBase: base });
    const imp = sel.impact;
    if (!imp) return none('the declaration has no impact block', base);
    if (imp.superseded) return none(`superseded by a full-suite rule (${imp.supersedingPaths.slice(0, 3).join(', ')})`, base);
    if (imp.files === null) return none(imp.fallback || 'impact selection returned no file list', base);
    // Suites besides the impact suite that the changes select (this repo's `journeys`): not run here, so named.
    // `macos` is never named here: planDefaultRun names it exactly when the selection held a macOS-only file.
    const otherSuites = Array.isArray(sel.suites) ? sel.suites.filter((s) => s !== decl.impact.suite && s !== 'macos').sort(byPath) : [];
    return { files: imp.files.filter((f) => d.exists(f)).sort(byPath), reason: null, base, total: d.countTests(), otherSuites };
  } catch (err) {
    // A ChangedFilesError (an unresolvable base or diff) already names its own problem: bare, from either call.
    if (err && err.name === 'ChangedFilesError') return none(err.message);
    return none(`selection failed: ${err.message}`);
  }
}

// The real collaborators `selectChangedTests` uses unless a test injects its own.
function realSelectionDeps(repoRoot) {
  const verifyLib = (name) => require(`../plugin/bin/lib/verify/${name}`);
  const { readDeclaration } = verifyLib('declaration');
  const { resolveBase, changedFiles } = verifyLib('changed-files');
  const { gitLocations, loadImpactContext, checkoutImpactContext, runImpactFetch } = verifyLib('impact');
  const { selectScope } = verifyLib('scope');
  return {
    readDeclaration, resolveBase, changedFiles, gitLocations, loadImpactContext, checkoutImpactContext, selectScope,
    // verify.js's bounded fetch, announced first: a fetch can take up to 120 s of a plain run.
    runFetch: (command, cwd) => {
      console.error('run-tests.js: fetching the test-impact map (up to 120 s)');
      return runImpactFetch(command, cwd);
    },
    exists: (entry) => {
      try {
        return fs.statSync(path.resolve(repoRoot, entry)).isFile();
      } catch (_) {
        return false;
      }
    },
    countTests: () => listTestFiles(repoRoot, DEFAULT_ROOTS).filter((f) => !isMacosOnly(f)).length,
  };
}

// What to do with a selection and the one stderr line that says so: 'whole' (no narrowing — run
// everything, naming why), 'none' (nothing selected — exit 0 before taking a slot) or 'subset'.
// Pure: a function of the selection result alone.
// A macOS-only file in the selection is never run here (#6643): it is dropped, and `macos` joins the suites named as not run.
function planDefaultRun({ files: selected, reason, base, total, otherSuites = [] }) {
  const base9 = base === null ? '' : String(base).slice(0, 9);
  const held = selected !== null && selected.some(isMacosOnly);
  const files = held ? selected.filter((f) => !isMacosOnly(f)) : selected;
  const named = held ? [...otherSuites, 'macos'] : otherSuites;
  const also = named.length ? ` — also selected: ${named.join(', ')} (not run here; \`node plugin/bin/verify.js --scope .claude-tweaks/verify-scope.json --integration-branch main\` runs them)` : '';
  if (files === null) {
    return { action: 'whole', files: null, line: `run-tests.js: running the whole suite — impact selection could not narrow it: ${oneLine(reason)}` };
  }
  if (files.length === 0) {
    return { action: 'none', files, line: `run-tests.js: no test file selected for changes since ${base9} — nothing to run; \`npm test -- --full\` runs the whole suite here${also}` };
  }
  return {
    action: 'subset',
    files,
    line: `run-tests.js: impact-selected ${files.length} of ${total} test files for changes since ${base9} — \`npm test -- --full\` runs the whole suite here; CI runs it on every PR${also}`,
  };
}

// The bare run's selection step (#5319): prints the plan's one line, exits 0 when nothing is selected
// (before the caller takes any slot), and returns the subset to run, or null for the whole suite.
function applyDefaultSelection({ select, log, exit }) {
  const plan = planDefaultRun(select());
  log(plan.line);
  if (plan.action === 'none') exit(0);
  return plan.action === 'subset' ? plan.files : null;
}

// Returns a new env with `pairs` ([key, value]...) appended as env-carried git config after any
// inherited GIT_CONFIG_* entries, so it never clobbers them (#5768: a test that sets its own
// GIT_CONFIG_COUNT uses this to keep the runner's entries). Never mutates `env`; a malformed
// inherited GIT_CONFIG_COUNT is left alone rather than guessed at.
function appendGitConfigEnv(env, pairs) {
  const out = { ...env };
  if (env.GIT_CONFIG_COUNT !== undefined && !/^\d+$/.test(env.GIT_CONFIG_COUNT)) return out;
  const n = env.GIT_CONFIG_COUNT === undefined ? 0 : Number(env.GIT_CONFIG_COUNT);
  out.GIT_CONFIG_COUNT = String(n + pairs.length);
  pairs.forEach(([key, value], i) => {
    out[`GIT_CONFIG_KEY_${n + i}`] = key;
    out[`GIT_CONFIG_VALUE_${n + i}`] = value;
  });
  return out;
}

// Returns a new env with git's auto-maintenance switched off, via env-carried config.
function gitFixtureConfigEnv(env) {
  return appendGitConfigEnv(env, [['maintenance.auto', 'false'], ['gc.auto', '0']]);
}

// #5768: the repository-level half of the maintenance switch-off. Env-carried config
// (gitFixtureConfigEnv) does not reach receive-pack on a local push, product code that scrubs env
// config, or a test that overwrites the count; a template's `config` is copied into every repository
// `git init`/`git clone` creates, so those repositories carry the keys themselves.
const GIT_TEMPLATE_CONFIG = '[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n[receive]\n\tautogc = false\n';

// True when `from` (a path fs.cpSync hands its filter) is a `*.sample` file directly inside `hooksDir`.
// On win32, Node 20's cpSync passes a namespaced `src` (`\\?\C:\…\hooks\x.sample`), so both sides
// are compared namespaced; toNamespacedPath is idempotent, and a no-op on POSIX.
function isTemplateSampleHook(from, hooksDir, pathImpl = path) {
  return from.endsWith('.sample') && pathImpl.toNamespacedPath(pathImpl.dirname(from)) === pathImpl.toNamespacedPath(hooksDir);
}

// Writes a git template directory at `dir` (git's built-in default template, or a usable inherited
// GIT_TEMPLATE_DIR, plus GIT_TEMPLATE_CONFIG) and returns `dir`; null when any step throws.
// `onError` is called with the caught error before null is returned.
// #5771: no `hooks/*.sample` file is kept: git's default ships 14 of them and copies every one into
// each repository a test creates. `hooks/` itself stays, empty from the default and with an
// inherited template's other hooks; `info/` (with `exclude`) and `description` stay.
function writeGitTemplateDir(dir, env, { git = (args, opts) => execFileSync('git', args, { ...opts, stdio: 'ignore', windowsHide: true }), onError = () => {} } = {}) {
  const src = `${dir}-src`;
  const emptyConfig = `${dir}-empty-gitconfig`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    let inherited = null;
    try {
      if (env.GIT_TEMPLATE_DIR && fs.statSync(env.GIT_TEMPLATE_DIR).isDirectory()) inherited = env.GIT_TEMPLATE_DIR;
    } catch (_) { /* missing or unreadable: git's built-in default stands */ }
    const initEnv = {};
    for (const [k, v] of Object.entries(env)) if (!k.startsWith('GIT_')) initEnv[k] = v;
    fs.writeFileSync(emptyConfig, '');
    if (inherited) initEnv.GIT_TEMPLATE_DIR = inherited;
    initEnv.GIT_CONFIG_NOSYSTEM = '1';
    initEnv.GIT_CONFIG_GLOBAL = emptyConfig;
    try {
      git(['init', '-q', src], { env: initEnv });
    } catch (err) {
      // git refuses a template it cannot copy (e.g. an unreadable `config`): retry with its built-in
      // default. Nothing from `src` is used once a template is inherited (its entries are copied from the
      // inherited directory below); the retry only confirms that git itself runs.
      if (!inherited) throw err;
      fs.rmSync(src, { recursive: true, force: true });
      delete initEnv.GIT_TEMPLATE_DIR;
      git(['init', '-q', src], { env: initEnv });
    }
    // `config` is never copied as a file (it holds per-repository core.* keys; the template's own is
    // rebuilt below). With an inherited template every entry of its own is copied wholesale from it, on
    // both paths, so they stay identical; otherwise git's default template files come from the init.
    fs.mkdirSync(path.join(dir, 'hooks'), { recursive: true });
    if (inherited) {
      const hooksDir = path.join(inherited, 'hooks');
      const notSample = (from) => !isTemplateSampleHook(from, hooksDir);
      for (const name of fs.readdirSync(inherited)) {
        if (name === 'config') continue;
        fs.cpSync(path.join(inherited, name), path.join(dir, name), { recursive: true, filter: notSample });
      }
    } else {
      for (const name of ['info', 'description']) {
        const from = path.join(src, '.git', name);
        if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, name), { recursive: true });
      }
    }
    let base = '';
    if (inherited) {
      try {
        base = fs.readFileSync(path.join(inherited, 'config'), 'utf8');
        if (base && !base.endsWith('\n')) base += '\n';
      } catch (_) { base = ''; }
    }
    // An outer runner's template already ends in GIT_TEMPLATE_CONFIG: appending it again would
    // duplicate the keys and make `git config gc.auto 1` fail on a multi-valued key.
    fs.writeFileSync(path.join(dir, 'config'), base.endsWith(GIT_TEMPLATE_CONFIG) ? base : base + GIT_TEMPLATE_CONFIG);
    return dir;
  } catch (err) {
    onError(err);
    return null;
  } finally {
    for (const p of [src, emptyConfig]) {
      try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) { /* best effort */ }
    }
  }
}

// The env the runner hands its `node --test` child: `env` with maintenance off, the run's template
// (when one was built), TMPDIR/TMP/TEMP and the repo-info store inside `runRoot`, the slot-held mark, and the
// factory policy file relocated to a path inside `runRoot` that is never created, the gh read cache off, and the GitHub read gate's agent socket off (CT_GITHUB_GATE).
function runnerChildEnv(env, { runRoot, templateDir }) {
  // The factory layer (#6006) is the machine's own policy: a test run never inherits its variable, and
  // CT_FACTORY_POLICY_FILE moves its file off ~/.claude-tweaks/factory-policy.yml, so a suite cannot pass or
  // fail on the developer's own factory setup.
  const { CLAUDE_TWEAKS_FACTORY_POLICY: _factory, ...inherited } = env;
  return { ...gitFixtureConfigEnv(inherited), ...(templateDir ? { GIT_TEMPLATE_DIR: templateDir } : {}), TMPDIR: runRoot, TMP: runRoot, TEMP: runRoot, CT_TEST_SUITE_SLOT_HELD: '1', CT_HOOKS_REPO_INFO_STORE: path.join(runRoot, 'repo-info-cache.json'), CT_FACTORY_POLICY_FILE: path.join(runRoot, 'factory-policy.absent.yml'), CT_GH_CACHE_DIR: 'off', CT_GITHUB_GATE: 'off' };
}

module.exports = {
  gitFixtureConfigEnv, appendGitConfigEnv, writeGitTemplateDir, isTemplateSampleHook, GIT_TEMPLATE_CONFIG, runnerChildEnv,
  listTestFiles, buildTestArgs, resolveConcurrency, resolveSlots, subsetFallbackReason, WIN32_COMMAND_LINE_MAX,
  isPidAlive, ensureOwnDir, acquireSlot, releaseSlot, createRunRoot, sweepStaleRoots, readFileList, slotLane,
  MACOS_SUFFIX, NOTHING_TO_RUN_LINE, isMacosOnly, leftOutLine, leftOutAfterFallback, planMacosRule, planMacosRun,
  runLane, hasNamePattern,
  readExcludeList, applyExclusion, excludeRunFiles, testArgRoots, excludingArgsTooLong,
  leftoverEntries, summarizeLeftovers, leftoverWarning, RUN_ROOT_OWN_ENTRIES,
  parseShard, readDurations, assignShards, extractRunFlags, durationsPartialPath, finishRecording,
  resolveRunMode, selectChangedTests, realSelectionDeps, planDefaultRun, applyDefaultSelection,
  DURATIONS_FILE, PER_FILE_OVERHEAD_MS, DEFAULT_FILE_MS, NODE_TEST_VALUE_FLAGS, parseRunnerOperands, canonicalPath,
  DURATIONS_SIZE_FLOOR_BYTES, DURATIONS_CEILING_MS, durationsCoverageGaps, durationsOverCeiling,
};

if (require.main === module) {
  let argv;
  let shard = null;
  let recordDurations = null;
  let excludeFrom = null;
  let mode;
  let parsed;
  try {
    const flags = extractRunFlags(process.argv.slice(2));
    argv = flags.rest;
    excludeFrom = flags.excludeFrom;
    shard = flags.shard === null ? null : parseShard(flags.shard);
    recordDurations = flags.recordDurations;
    mode = resolveRunMode({ ...flags, env: process.env });
    parsed = parseRunnerOperands(argv, {
      cwd: process.cwd(),
      repoRoot: REPO_ROOT,
      realpath: (abs) => canonicalPath(abs, { realpathSync: fs.realpathSync }),
      isFile: (abs) => {
        try {
          return fs.statSync(abs).isFile();
        } catch (_) {
          return false;
        }
      },
    });
    // A partial run must never overwrite the committed durations, and a subset has no shards.
    if (shard && argv.includes('--files-from')) throw new Error('--shard cannot be combined with --files-from');
    if (recordDurations !== null && (shard || argv.includes('--files-from'))) {
      throw new Error('--record-durations needs the whole root set, so it cannot be combined with --shard or --files-from');
    }
    if (recordDurations !== null && excludeFrom !== null) {
      throw new Error('--record-durations needs the whole root set, so it cannot be combined with --exclude-from');
    }
    // --record-durations puts its own reporter pairs on the command line, so a typed one cannot ride along.
    if (recordDurations !== null) {
      for (const name of ['--test-reporter-destination', '--test-reporter']) {
        if (parsed.nodeFlags.some((f) => f.startsWith(`${name}=`))) {
          throw new Error(`${name} cannot be combined with --record-durations`);
        }
      }
    }
    // Named test files are a subset too: no shards, no recording, no whole-suite run.
    if (parsed.files.length > 0) {
      const clash = flags.full ? '--full' : shard ? '--shard' : recordDurations !== null ? '--record-durations' : null;
      if (clash) throw new Error(`${clash} needs the whole root set, so it cannot be combined with test file operands`);
    }
  } catch (err) {
    console.error(`run-tests.js: ${err.message}`);
    process.exit(1);
  }
  // --exclude-from (#6453): the list is read and checked before impact selection (and before any file set is
  // built), so a broken list exits 1 on every path, including a bare run whose selection finds nothing.
  let excludedEntries = [];
  const excludeLabel = excludeFrom === null ? null : excludeFrom.join(', ');
  for (const listPath of excludeFrom || []) {
    try {
      const isListed = (entry) => {
        try {
          return fs.statSync(path.resolve(REPO_ROOT, entry)).isFile();
        } catch (_) {
          return false;
        }
      };
      excludedEntries.push(...readExcludeList(fs.readFileSync(listPath, 'utf8'), { exists: isListed })
        .map((entry) => path.relative(REPO_ROOT, path.resolve(REPO_ROOT, entry))));
    } catch (err) {
      console.error(`run-tests.js: --exclude-from ${listPath}: ${err.message}`);
      process.exit(1);
    }
  }
  let roots;
  let files;
  // A bare run selects by impact (#5319): the selection runs before any slot is taken, so a no-op
  // run never queues and the subset and whole-suite lanes are chosen after it.
  let impactSubset = null;
  if (mode === 'select') {
    impactSubset = applyDefaultSelection({
      select: () => selectChangedTests({ repoRoot: REPO_ROOT }),
      log: (line) => console.error(line),
      exit: (code) => process.exit(code),
    });
  }
  if (mode === 'macos') {
    // Decided before any glob, slot or listing off macOS: nothing is read and no test file runs there.
    const listed = MACOS_PLATFORM === 'darwin'
      ? listTestFiles(REPO_ROOT, DEFAULT_ROOTS).map((f) => path.relative(REPO_ROOT, f)).filter(isMacosOnly)
      : [];
    const plan = planMacosRun({ platform: MACOS_PLATFORM, files: listed });
    if (plan.action === 'nothing') {
      console.error(NOTHING_TO_RUN_LINE);
      process.exit(0);
    }
    if (plan.action === 'refuse') {
      console.error(
        `run-tests.js: found zero *.macos.test.js files under ${DEFAULT_ROOTS.join(', ')} — refusing to run ` +
          '`node --test` with no explicit files (it would silently discover its own defaults ' +
          'and exit 0 having run nothing). Check that these directories exist and hold macOS-only tests.',
      );
      process.exit(1);
    }
    roots = null;
    files = plan.files;
  } else if (impactSubset !== null) {
    roots = null;
    files = impactSubset;
  } else if (parsed.filesFrom !== null) {
    // A subset plus roots would be ambiguous (which wins?), so the flag stands alone.
    if (parsed.roots.length > 0) {
      console.error('run-tests.js: --files-from <list> takes exactly one list file and no root arguments.');
      process.exit(1);
    }
    try {
      const isFile = (entry) => {
        try {
          return fs.statSync(path.resolve(REPO_ROOT, entry)).isFile();
        } catch (_) {
          return false;
        }
      };
      files = readFileList(fs.readFileSync(parsed.filesFrom, 'utf8'), { exists: isFile })
        .map((entry) => path.relative(REPO_ROOT, path.resolve(REPO_ROOT, entry)));
    } catch (err) {
      console.error(`run-tests.js: --files-from ${parsed.filesFrom}: ${err.message}`);
      process.exit(1);
    }
    roots = null;
  } else if (parsed.files.length > 0) {
    roots = null;
    files = parsed.files;
  } else {
    roots = parsed.roots.length ? parsed.roots : DEFAULT_ROOTS;
    files = listTestFiles(REPO_ROOT, roots).map((f) => path.relative(REPO_ROOT, f));
  }

  // The macOS-only rule (#6643) runs on every platform, before the zero-files guard, the exclusion, the shard
  // and the slot. `named` is true only for file operands typed on the command line.
  let leftOut = 0;
  if (mode !== 'macos') {
    const named = impactSubset === null && parsed.filesFrom === null && parsed.files.length > 0;
    const rule = planMacosRule({ files, platform: MACOS_PLATFORM, named });
    if (rule.action === 'nothing') {
      console.error(NOTHING_TO_RUN_LINE);
      process.exit(0);
    }
    if (rule.action === 'leave-out') {
      files = rule.files;
      leftOut = rule.left;
      if (files.length === 0) {
        // Exit 0 on purpose: verify's `tests` check and the engine's `tests.affected` must not fail
        // when their selection held only macOS-only files (spec #6643, Planning Decisions).
        console.error(leftOutLine(leftOut));
        process.exit(0);
      }
    }
  }

  // `node --test` with zero file arguments falls back to its own default-pattern
  // auto-discovery and can exit 0 having run nothing — "the suite gets quieter, not
  // redder" (docs/incident-log.md:421). A rename/typo of a root must fail loudly here,
  // not degrade into a silently-green `npm test`/`npm run test:perf`.
  if (roots !== null && files.length === 0) {
    console.error(
      `run-tests.js: found zero *.test.js files under ${roots.join(', ')} — refusing to run ` +
        "`node --test` with no explicit files (it would silently discover its own defaults " +
        'and exit 0 having run nothing). Check that these directories exist and are non-empty.',
    );
    process.exit(1);
  }

  // The exclusion applies to whatever file set the mode above produced, before a shard slices it and
  // before any slot is taken.
  {
    const excluded = excludeRunFiles({ files, excludeFrom: excludeLabel, readList: () => excludedEntries, log: (line) => console.error(line) });
    files = excluded.files;
    if (excluded.empty) {
      if (leftOut > 0) console.error(leftOutLine(leftOut));
      process.exit(0);
    }
  }

  if (shard) {
    let durations = new Map();
    try {
      durations = readDurations(fs.readFileSync(path.join(REPO_ROOT, DURATIONS_FILE), 'utf8'));
    } catch (err) {
      console.error(`run-tests.js: ${DURATIONS_FILE} is unusable (${err.message}) — every file weighs the same, so the shards are unbalanced.`);
    }
    const shards = assignShards(files, durations, shard.total);
    const mine = shards[shard.index - 1];
    const totalMs = shards.reduce((n, s) => n + s.ms, 0);
    console.error(
      `run-tests.js: shard ${shard.index}/${shard.total} — ${mine.files.length} of ${files.length} files, ` +
        `estimated ${Math.round(mine.ms / 1000)}s of ${Math.round(totalMs / 1000)}s` +
        (mine.unmeasured ? `, ${mine.unmeasured} unmeasured in ${DURATIONS_FILE}` : ''),
    );
    // More shards than files: this slice is legitimately empty, and `node --test` with no files would
    // discover its own defaults instead of running nothing.
    if (mine.files.length === 0) {
      if (leftOut > 0) console.error(leftOutLine(leftOut));
      process.exit(0);
    }
    files = mine.files;
  }

  process.env.CT_HOOKS_GIT_TIMEOUT_MS = process.env.CT_HOOKS_GIT_TIMEOUT_MS || '60000';

  let testArgs;
  try {
    const argOptions = {
      platform: process.platform,
      nodeMajor: Number(process.versions.node.split('.')[0]),
      concurrency: parsed.concurrency === null ? resolveConcurrency(process.env, os.availableParallelism()) : parsed.concurrency,
      nodeFlags: parsed.nodeFlags,
    };
    // A shard is an explicit file list on every platform: its root globs would select the whole set.
    // An excluding run is one too: root globs would re-include the excluded files.
    testArgs = buildTestArgs(files, testArgRoots({ roots, shard, excluding: excludeFrom !== null }), argOptions);
    if (shard) {
      const tooLong = subsetFallbackReason(process.execPath, testArgs, { platform: process.platform });
      if (tooLong) throw new Error(`--shard ${shard.index}/${shard.total}: ${tooLong}; use more shards`);
    } else if (excludeFrom !== null) {
      const refusal = excludingArgsTooLong(process.execPath, testArgs, { platform: process.platform, excludeFrom: excludeLabel });
      if (refusal) throw new Error(refusal);
    }
    if (recordDurations !== null) {
      // Two reporters: the durations file, and the output this run would print anyway. node opens
      // (truncates) a reporter destination when the run starts, and the suite reads the committed
      // durations file, so the reporter writes beside it and the file is replaced only when the run
      // ends (see the exit handler below).
      testArgs.splice(
        2,
        0,
        `--test-reporter=${path.join(__dirname, 'test-durations-reporter.js')}`,
        `--test-reporter-destination=${durationsPartialPath(recordDurations, process.pid)}`,
        `--test-reporter=${process.stdout.isTTY ? 'spec' : 'tap'}`,
        '--test-reporter-destination=stdout',
      );
    }
    // A subset too long for the Windows command line has no globs of its own, so it runs the
    // full suite (and takes the full-suite slot lane below) rather than failing to spawn (#4134).
    // `--macos` runs its explicit list: a fallback to the full suite would run ordinary files and leave the macOS ones out.
    const reason = roots === null && mode !== 'macos' ? subsetFallbackReason(process.execPath, testArgs, { platform: process.platform }) : null;
    let fellBack = false;
    let fullLeft = 0;
    if (reason) {
      fellBack = true;
      const what = impactSubset !== null
        ? 'the impact-selected subset'
        : parsed.filesFrom !== null ? `--files-from ${parsed.filesFrom}` : `the ${files.length} named test files`;
      console.error(`run-tests.js: ${what}: ${reason} — running the full suite instead.`);
      roots = DEFAULT_ROOTS;
      files = listTestFiles(REPO_ROOT, roots).map((f) => path.relative(REPO_ROOT, f));
      // The full set may hold macOS-only files the first verdict never saw.
      const again = planMacosRule({ files, platform: MACOS_PLATFORM, named: false });
      fullLeft = again.left;
      files = again.files;
      testArgs = buildTestArgs(files, roots, argOptions);
    }
    // One left-out line per run, counting the set actually handed to `node --test`.
    const finalLeft = leftOutAfterFallback({ firstLeft: leftOut, fellBack, fullLeft });
    if (finalLeft > 0) console.error(leftOutLine(finalLeft));
  } catch (err) {
    console.error(`run-tests.js: ${err.message}`);
    process.exit(1);
  }

  // Run roots live under one dedicated parent, so the startup sweep reads a directory that only
  // ever holds run roots instead of scanning the whole real tmpdir.
  const runsDir = path.join(os.tmpdir(), 'ct-test-runs');
  ensureOwnDir(runsDir);
  sweepStaleRoots({ dir: runsDir, isAlive: isPidAlive });

  // A nested run (a test that itself runs this script) inherits CT_TEST_SUITE_SLOT_HELD=1 from
  // the suite that already holds the slot, and must not wait on it.
  let lockPath = null;
  let waitLog = null;
  if (process.env.CT_TEST_SUITE_SLOT_HELD !== '1') {
    // On a holding lane a repository without a limit takes no slot under a call the lane holds. The lane module
    // is required here, lazily: a copied runner without it takes its slot as today.
    let laneHeld = false;
    try {
      const { readLimitSet, laneHoldsCall } = require(path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'test-runs', 'lane'));
      laneHeld = laneHoldsCall({ pid: process.pid, env: process.env, limitSet: readLimitSet({ root: REPO_ROOT, env: process.env }) }) !== null;
    } catch {
      laneHeld = false;
    }
    if (laneHeld) {
      const ignored = ['CT_TEST_SUITE_SLOTS', 'CT_TEST_SUBSET_SLOTS', 'CT_TEST_QUICK_SLOTS'].filter((v) => process.env[v] !== undefined);
      if (ignored.length > 0) console.error(`run-tests.js: ${ignored.join(', ')} ignored: this machine's lane holds this run, so it takes no suite slot.`);
    } else {
      // The subset leaf sits under the fixed-name slot base, so the base is ownership-checked too.
      const slotBase = defaultSlotBase(process.env, os.tmpdir());
      ensureOwnDir(slotBase, SLOT_DIR_VAR);
      // `roots` and `files` are read here, after the win32 fallback above, so a fallen-back run is `full`.
      const laneName = runLane({ roots, fileCount: files.length });
      const lane = slotLane(slotBase, laneName);
      waitLog = { dir: path.join(slotBase, 'waits'), lane: laneName, files: files.length, pattern: hasNamePattern(parsed.nodeFlags), tool: LABEL };
      lockPath = acquireSlot({
        dir: lane.dir,
        slotsVar: lane.slotsVar,
        label: LABEL,
        waitLog,
        slots: resolveSlots(process.env, console.error, lane.slotsVar, LABEL, lane.defaultSlots),
        pid: process.pid,
        cwd: REPO_ROOT,
        isAlive: isPidAlive,
        now: Date.now,
        sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
        log: console.error,
      });
    }
  }

  // From here the slot is held, so a signal must forward to the child and let the cleanup below
  // run rather than kill the runner with the lock and run root left behind. (While waiting for a
  // slot nothing is held yet, so the default exit is right; it leaves only the waiter's ticket,
  // which reads as stale once the pid is gone.) A signal that lands before the child exists is
  // applied as soon as it does.
  let child = null;
  let forwarded = null;
  // `node --test` dies on SIGHUP by default, orphaning its workers, but shuts them down on SIGTERM —
  // so SIGHUP reaches the child as SIGTERM. The runner's own exit code still follows `forwarded`.
  const childSignal = (sig) => (sig === 'SIGHUP' ? 'SIGTERM' : sig);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      forwarded = sig;
      if (child) child.kill(childSignal(sig));
    });
  }

  let runRoot = null;
  const cleanup = () => {
    if (runRoot) {
      try {
        fs.rmSync(runRoot, { recursive: true, force: true });
      } catch (err) {
        console.error(`run-tests.js: could not remove ${runRoot}: ${err.message}`);
      }
      runRoot = null;
    }
    if (lockPath) {
      releaseSlot(lockPath, process.pid, { waitLog });
      lockPath = null;
    }
  };

  try {
    runRoot = createRunRoot(runsDir, process.pid);
    let templateWhy = 'unknown error';
    const templateDir = writeGitTemplateDir(path.join(runRoot, 'git-template'), process.env, { onError: (err) => { templateWhy = err.message; } });
    if (!templateDir) console.error(`run-tests.js: could not build the git template (${oneLine(templateWhy)}) — repositories tests create keep git's own defaults`);
    child = spawn(process.execPath, testArgs, {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      // Every fixture git commit/push started `git maintenance run --auto` (391 processes across six
      // heavy test files, #5297). Two layers switch it off: env-carried config reaches every git process
      // that keeps its environment; the template's config lands in each repository a test creates, which
      // reaches the processes that scrub or never inherit it (receive-pack, product code, #5768).
      env: runnerChildEnv(process.env, { runRoot, templateDir }),
    });
  } catch (err) {
    cleanup();
    throw err;
  }
  if (forwarded) child.kill(childSignal(forwarded));

  // A spawn failure emits 'error' (and no 'exit'): clean up, then surface it as an uncaught throw.
  child.on('error', (err) => {
    cleanup();
    throw err;
  });
  child.on('exit', (code, signal) => {
    // Read the run root before cleanup removes it: what the suite left at its top level is the leak a direct run
    // would put in the real tmpdir. A warning only, never a failure.
    const leftWarning = runRoot ? leftoverWarning(leftoverEntries(runRoot)) : null;
    if (leftWarning) console.error(leftWarning);
    cleanup();
    if (recordDurations !== null) {
      console.error(finishRecording(recordDurations, process.pid, { signalled: Boolean(forwarded || signal) }));
    }
    if (forwarded) process.exit(128 + os.constants.signals[forwarded]);
    if (signal) process.exit(128 + os.constants.signals[signal]);
    process.exit(code === null ? 1 : code);
  });
}
